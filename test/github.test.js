'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const github = require('../src/github');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Minimal Response-ish stub for the rate-limit branch.
function stubFetch(headers) {
  return async () => ({
    status: 403,
    ok: false,
    headers: { get: (k) => headers[k.toLowerCase()] },
    json: async () => ({}),
  });
}

test('getLatestRelease: 403 with remaining 0 -> clear rate-limit error', async () => {
  const orig = global.fetch;
  const envTok = process.env.GITHUB_TOKEN; // the token hint only appears when unauthenticated
  delete process.env.GITHUB_TOKEN;
  global.fetch = stubFetch({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '0' });
  try {
    await assert.rejects(() => github.getLatestRelease('o', 'r'), (e) => {
      assert.ok(e.rateLimited, 'should flag rateLimited');
      assert.match(e.message, /GITHUB_TOKEN/);
      return true;
    });
  } finally {
    if (envTok !== undefined) process.env.GITHUB_TOKEN = envTok;
    global.fetch = orig;
  }
});

// Secondary limit: quota left, but GitHub says slow down. Must still stop the run.
test('getLatestRelease: 403 with retry-after -> flagged rateLimited (secondary limit)', async () => {
  const orig = global.fetch;
  global.fetch = stubFetch({ 'x-ratelimit-remaining': '42', 'retry-after': '60' });
  try {
    await assert.rejects(() => github.getLatestRelease('o', 'r'), (e) => {
      assert.ok(e.rateLimited);
      assert.match(e.message, /60s/);
      return true;
    });
  } finally {
    global.fetch = orig;
  }
});

// A network-level failure (the global fetch throws "fetch failed" with the real reason in
// err.cause) must surface an actionable message — naming the host and cause — instead of
// the bare "fetch failed" the UI used to show.
test('getLatestRelease: network failure surfaces host + cause, not bare "fetch failed"', async () => {
  const orig = global.fetch;
  global.fetch = async () => {
    throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ETIMEDOUT', message: 'connect ETIMEDOUT' } });
  };
  try {
    await assert.rejects(() => github.getLatestRelease('o', 'r'), (e) => {
      assert.ok(e.networkError, 'should flag networkError');
      assert.match(e.message, /api\.github\.com/, 'names the unreachable host');
      assert.match(e.message, /ETIMEDOUT/, 'includes the underlying cause');
      assert.notStrictEqual(e.message, 'fetch failed', 'not the bare message');
      return true;
    });
  } finally {
    global.fetch = orig;
  }
});

// Transient network blips are the common case (that's why Retry works); they should be
// retried automatically so the user never sees them.
test('getLatestRelease: retries a transient network error, then succeeds', async () => {
  const orig = global.fetch;
  let calls = 0;
  global.fetch = async () => {
    calls++;
    if (calls < 2) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
    return { status: 200, ok: true, headers: { get: () => null }, json: async () => ({ tag_name: 'v1.2.3' }) };
  };
  try {
    const rel = await github.getLatestRelease('o', 'r');
    assert.equal(rel.tag_name, 'v1.2.3');
    assert.ok(calls >= 2, 'should have retried at least once');
  } finally {
    global.fetch = orig;
  }
});

// A real HTTP status (e.g. 404) is NOT a network error: it must not be retried away, and it
// keeps its own meaning rather than being reported as a connectivity problem.
test('getLatestRelease: an HTTP 404 is not treated as a retryable network error', async () => {
  const orig = global.fetch;
  let calls = 0;
  global.fetch = async () => {
    calls++;
    return { status: 404, ok: false, headers: { get: () => null }, json: async () => ({}) };
  };
  try {
    await assert.rejects(() => github.getLatestRelease('o', 'r'), (e) => {
      assert.ok(!e.networkError, 'a 404 is not a network error');
      return true;
    });
    assert.equal(calls, 2, 'one call for /releases/latest, one for the repo-exists probe — no retries');
  } finally {
    global.fetch = orig;
  }
});

// A TLS trust failure is the corporate-VPN case: it must be explained (not shown as a bare
// code), flagged, and — since it never recovers — NOT retried.
test('getLatestRelease: a TLS certificate error is explained and not retried', async () => {
  const orig = global.fetch;
  let calls = 0;
  global.fetch = async () => {
    calls++;
    throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY' } });
  };
  try {
    await assert.rejects(() => github.getLatestRelease('o', 'r'), (e) => {
      assert.ok(e.networkError, 'flagged as networkError');
      assert.match(e.message, /UNABLE_TO_GET_ISSUER_CERT_LOCALLY/);
      assert.match(e.message, /certificate|VPN|proxy/i, 'explains the likely cause');
      return true;
    });
    assert.equal(calls, 1, 'a cert error must not be retried');
  } finally {
    global.fetch = orig;
  }
});

// The GUI injects Electron's net.fetch (which trusts the Windows cert store) via setFetch;
// when set, it must be used in place of the global fetch. Restoring null falls back again.
test('setFetch: an injected fetch is used instead of the global fetch', async () => {
  let usedInjected = false;
  github.setFetch(async () => {
    usedInjected = true;
    return { status: 200, ok: true, headers: { get: () => null }, json: async () => ({ tag_name: 'v2.0.0' }) };
  });
  try {
    const rel = await github.getLatestRelease('o', 'r');
    assert.equal(rel.tag_name, 'v2.0.0');
    assert.ok(usedInjected, 'the injected fetch should be called');
  } finally {
    github.setFetch(null); // restore default so later tests use their global.fetch stubs
  }
});

// bitwarden/clients-style repo: several release trains interleaved, newest overall is NOT
// the one we want. tagPrefix must skip past it to the first matching tag.
test('getLatestRelease: tagPrefix picks the first matching release, skipping other trains', async () => {
  const orig = global.fetch;
  const calls = [];
  global.fetch = async (url) => {
    calls.push(url);
    return {
      status: 200,
      ok: true,
      headers: { get: () => null },
      json: async () => [
        { tag_name: 'web-v2026.8.1', draft: false, prerelease: false },
        { tag_name: 'cli-v2026.8.0', draft: false, prerelease: false },
        { tag_name: 'desktop-v2026.8.0', draft: false, prerelease: false },
        { tag_name: 'browser-v2026.8.0', draft: false, prerelease: false },
      ],
    };
  };
  try {
    const rel = await github.getLatestRelease('bitwarden', 'clients', { tagPrefix: 'desktop-v' });
    assert.equal(rel.tag_name, 'desktop-v2026.8.0');
    assert.ok(!calls.some((u) => /releases\/latest/.test(u)), 'must use the list endpoint, not /releases/latest');
  } finally {
    global.fetch = orig;
  }
});

test('getLatestRelease: tagPrefix skips drafts and prereleases by default', async () => {
  const orig = global.fetch;
  global.fetch = async () => ({
    status: 200,
    ok: true,
    headers: { get: () => null },
    json: async () => [
      { tag_name: 'desktop-v2026.9.0', draft: true, prerelease: false },
      { tag_name: 'desktop-v2026.8.1', draft: false, prerelease: true },
      { tag_name: 'desktop-v2026.8.0', draft: false, prerelease: false },
    ],
  });
  try {
    const rel = await github.getLatestRelease('bitwarden', 'clients', { tagPrefix: 'desktop-v' });
    assert.equal(rel.tag_name, 'desktop-v2026.8.0');
  } finally {
    global.fetch = orig;
  }
});

test('getLatestRelease: tagPrefix + prerelease includes prereleases', async () => {
  const orig = global.fetch;
  global.fetch = async () => ({
    status: 200,
    ok: true,
    headers: { get: () => null },
    json: async () => [
      { tag_name: 'desktop-v2026.8.1-beta1', draft: false, prerelease: true },
      { tag_name: 'desktop-v2026.8.0', draft: false, prerelease: false },
    ],
  });
  try {
    const rel = await github.getLatestRelease('bitwarden', 'clients', { tagPrefix: 'desktop-v', prerelease: true });
    assert.equal(rel.tag_name, 'desktop-v2026.8.1-beta1');
  } finally {
    global.fetch = orig;
  }
});

test('getLatestRelease: tagPrefix with no match gives a clear error, not a generic 404', async () => {
  const orig = global.fetch;
  global.fetch = async (url) => {
    if (/\/releases\?/.test(url)) return { status: 200, ok: true, headers: { get: () => null }, json: async () => [] };
    return { status: 200, ok: true, headers: { get: () => null }, json: async () => ({}) }; // repo-exists probe: repo IS there
  };
  try {
    await assert.rejects(() => github.getLatestRelease('bitwarden', 'clients', { tagPrefix: 'nope-v' }), (e) => {
      assert.match(e.message, /no releases found with tag prefix "nope-v"/);
      return true;
    });
  } finally {
    global.fetch = orig;
  }
});

test('verifyDigest: skips with a note when no digest', () => {
  const r = github.verifyDigest('/any/path', undefined);
  assert.ok(r.skipped);
  assert.match(r.note, /skipped/);
});

// The file is hashed in 1 MiB chunks. A file that is not a whole number of chunks, and spans
// several, must hash exactly as the one-shot digest does, and a wrong digest must still fail.
test('verifyDigest: hashes a multi-chunk file in pieces and gets the same answer', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gu-digest-'));
  try {
    const file = path.join(dir, 'big.bin');
    const data = Buffer.alloc(3 * 1024 * 1024 + 17, 0xab);
    data[1024 * 1024] = 1; // make the chunks differ
    fs.writeFileSync(file, data);
    const sha256 = crypto.createHash('sha256').update(data).digest('hex');
    assert.deepEqual(github.verifyDigest(file, `sha256:${sha256}`), { verified: true });
    assert.throws(() => github.verifyDigest(file, `sha256:${'0'.repeat(64)}`), /checksum mismatch/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Ported from EstusFlask/git-updater-background (flash201524), commit 4d89769.
test('downloadAsset enforces the configured cap while streaming and accepts unlimited mode', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gu-download-limit-'));
  const realFetch = global.fetch;
  global.fetch = async () => ({
    ok: true,
    headers: { get: () => null },
    body: new ReadableStream({ start(controller) {
      controller.enqueue(Uint8Array.from([1, 2, 3, 4]));
      controller.close();
    } }),
  });
  try {
    const file = path.join(dir, 'asset.bin');
    await assert.rejects(() => github.downloadAsset('https://example.invalid/asset', file, null, 3), (e) => {
      assert.match(e.message, /size cap 3/);
      assert.match(e.message, /downloadLimitMiB/, 'the message says where to raise it');
      return true;
    });
    await github.downloadAsset('https://example.invalid/asset', file, null, null);
    assert.deepEqual([...fs.readFileSync(file)], [1, 2, 3, 4]);
  } finally {
    global.fetch = realFetch;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Reported on Inkscape, 2026-11-23: the row showed a bare "net::ERR_CONTENT_LENGTH_MISMATCH".
// media.inkscape.org declared 170323968 bytes, sent 118489088 and closed the connection.
test('downloadAsset says in plain words when the server cut the download short', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gu-download-short-'));
  const realFetch = global.fetch;
  let requests = 0;
  // What Electron's net.fetch does: the response arrives, then the body fails part-way with
  // a plain Error that carries no code and no cause.
  const cutShort = (failure, url = '') => async () => {
    requests++;
    return {
      ok: true,
      url,
      headers: { get: (h) => (h === 'content-length' ? '170323968' : null) },
      body: new ReadableStream({
        start(controller) { controller.enqueue(Uint8Array.from([1, 2, 3, 4])); },
        pull(controller) { controller.error(failure); },
      }),
    };
  };
  try {
    const file = path.join(dir, 'inkscape.msi');
    const address = 'https://media.inkscape.org/dl/resources/file/inkscape-1.4.4_x64.msi?sig=secret';
    global.fetch = cutShort(new Error('net::ERR_CONTENT_LENGTH_MISMATCH'));
    await assert.rejects(() => github.downloadAsset(address, file, null, null), (e) => {
      assert.equal(e.message, 'media.inkscape.org cut the download short — try again later');
      assert.ok(!/net::|ERR_|sig=|secret/.test(e.message), 'no browser error code, and nothing from the address but its host');
      return true;
    });
    assert.equal(requests, 1, 'not retried: the same server would send the same short file');

    // After a redirect, the host named is the one the file actually came from.
    global.fetch = cutShort(new Error('net::ERR_CONTENT_LENGTH_MISMATCH'), 'https://cdn.example.net/files/inkscape.msi');
    await assert.rejects(() => github.downloadAsset(address, file, null, null), /^Error: cdn\.example\.net cut the download short — try again later$/);

    // Any other failure while reading is passed on exactly as it was.
    global.fetch = cutShort(new Error('net::ERR_INTERNET_DISCONNECTED'));
    await assert.rejects(() => github.downloadAsset(address, file, null, null), /^Error: net::ERR_INTERNET_DISCONNECTED$/);
    global.fetch = async () => ({
      ok: true,
      headers: { get: () => null },
      body: new ReadableStream({ start(controller) { controller.enqueue(Uint8Array.from([1, 2, 3, 4])); controller.close(); } }),
    });
    await assert.rejects(() => github.downloadAsset(address, file, null, 3), /asset exceeded size cap 3 bytes/);
  } finally {
    global.fetch = realFetch;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('downloadAsset refuses a download whose declared size is over the cap before reading it', async () => {
  const realFetch = global.fetch;
  global.fetch = async () => ({ ok: true, headers: { get: (h) => (h === 'content-length' ? '1000' : null) }, body: null });
  try {
    await assert.rejects(() => github.downloadAsset('https://example.invalid/asset', 'unused', null, 999), /asset too large: 1000 bytes \(cap 999\)/);
  } finally {
    global.fetch = realFetch;
  }
});

// A token set from Settings is sent to the API (and only to the API).
test('setToken: token is sent as a Bearer header on API calls', async () => {
  const orig = global.fetch;
  let seen;
  global.fetch = async (_url, init) => {
    seen = init.headers;
    return { status: 200, ok: true, headers: { get: () => null }, json: async () => ({ tag_name: 'v1' }) };
  };
  github.setToken('  tok123  ');
  try {
    await github.getLatestRelease('o', 'r');
    assert.strictEqual(seen.Authorization, 'Bearer tok123');
  } finally {
    github.setToken(null);
    global.fetch = orig;
  }
});

test('getLatestRelease: 401 with a token -> clear bad-token error, flagged to stop the run', async () => {
  const orig = global.fetch;
  global.fetch = async () => ({ status: 401, ok: false, headers: { get: () => null }, json: async () => ({}) });
  github.setToken('expired');
  try {
    await assert.rejects(() => github.getLatestRelease('o', 'r'), (e) => {
      assert.ok(e.badToken);
      assert.match(e.message, /Settings/);
      return true;
    });
  } finally {
    github.setToken(null);
    global.fetch = orig;
  }
});

// Settings tests a pasted token before saving it, without making it the active one.
test('rateLimit: tests a candidate token and reports the core quota', async () => {
  const orig = global.fetch;
  let seen;
  global.fetch = async (url, init) => {
    seen = { url, auth: init.headers.Authorization };
    return { status: 200, ok: true, headers: { get: () => null }, json: async () => ({ resources: { core: { limit: 5000, remaining: 4999, reset: 1 } } }) };
  };
  try {
    const q = await github.rateLimit('candidate');
    assert.match(seen.url, /\/rate_limit$/);
    assert.strictEqual(seen.auth, 'Bearer candidate');
    assert.deepStrictEqual(q, { limit: 5000, remaining: 4999, reset: 1 });
  } finally {
    global.fetch = orig;
  }
});

// GitHub lists releases of one day sorted by tag as text, not by time.
async function withReleases(pages, run) {
  const orig = global.fetch;
  const calls = [];
  global.fetch = async (url) => {
    calls.push(String(url));
    const page = Number((/[?&]page=(\d+)/.exec(url) || [])[1] || 1);
    return { status: 200, ok: true, headers: { get: () => null }, json: async () => pages[page - 1] || [] };
  };
  try { return await run(calls); } finally { global.fetch = orig; }
}
const rel = (tag_name, created_at, more = {}) => ({ tag_name, created_at, published_at: created_at, draft: false, prerelease: true, assets: [], ...more });

test('the newest beta is found when GitHub lists beta.10 below beta.9 of the same day', async () => {
  const g = require('../src/github');
  // The real list of 28 December 2026, in the order GitHub gave it.
  const list = [
    rel('v0.3.2-beta.9', '2026-12-28T21:13:34Z'), rel('v0.3.2-beta.8', '2026-12-28T18:27:14Z'), rel('v0.3.2-beta.7', '2026-12-28T16:48:56Z'),
    rel('v0.3.2-beta.6', '2026-12-28T05:50:49Z'), rel('v0.3.2-beta.10', '2026-12-28T22:52:46Z'), rel('v0.3.2-beta.5', '2026-12-17T01:44:13Z'),
  ];
  await withReleases([list], async () => {
    assert.equal((await g.getLatestRelease('o', 'r', { prerelease: true })).tag_name, 'v0.3.2-beta.10');
    const found = await require('../src/selfupdate').checkForUpdate('0.3.2-beta.9', { prerelease: true });
    assert.equal(found && found.version, '0.3.2-beta.10', 'git-updater offers itself the update');
  });
  // The fallback to a release that has a file for this machine follows the same order.
  await withReleases([[rel('v0.3.2-beta.11', '2026-12-29T01:00:00Z'), ...list]], async () => {
    const r = await g.getLatestRelease('o', 'r', { prerelease: true, usable: (x) => x.tag_name !== 'v0.3.2-beta.11' });
    assert.equal(r.tag_name, 'v0.3.2-beta.10');
  });
});

test('newest means newest by time: a draft is skipped, a tie goes to the later publish, no times keep the order', async () => {
  const g = require('../src/github');
  const newest = (list) => withReleases([list], async () => (await g.getLatestRelease('o', 'r', { prerelease: true })).tag_name);
  assert.equal(await newest([rel('v1', '2026-01-01T00:00:00Z'), rel('v3', '2026-01-01T09:00:00Z', { draft: true, published_at: null }), rel('v2', '2026-01-01T05:00:00Z')]), 'v2');
  assert.equal(await newest([rel('web-v1', '2026-01-01T00:00:00Z'), rel('app-v1', '2026-01-01T00:00:00Z', { published_at: '2026-01-01T01:00:00Z' })]), 'app-v1');
  assert.equal(await newest([{ tag_name: 'b', assets: [] }, { tag_name: 'a', assets: [] }]), 'b');
  // An older line patched later is still the newest release, as before: time decides, not the number.
  assert.equal(await newest([rel('v1.9.5', '2026-02-02T00:00:00Z'), rel('v2.0.0', '2026-01-01T00:00:00Z')]), 'v1.9.5');
});

test('a tag prefix finds the newest of its day, also when that day continues on the next page', async () => {
  const g = require('../src/github');
  const day = '2026-05-05T';
  const filler = Array.from({ length: 98 }, (_, i) => rel(`web-v${i}`, '2026-05-06T00:00:00Z'));
  const first = [...filler, rel('desktop-v9', day + '01:00:00Z'), rel('desktop-v8', day + '00:30:00Z')];
  const second = [rel('desktop-v10', day + '02:00:00Z'), rel('desktop-v7', '2026-05-01T00:00:00Z')];
  await withReleases([first, second], async (calls) => {
    assert.equal((await g.getLatestRelease('o', 'r', { prerelease: true, tagPrefix: 'desktop-' })).tag_name, 'desktop-v10');
    assert.equal(calls.length, 2);
  });
  // The second page was only a second look: when it fails, the first page's hit stands.
  await withReleases([first], async () => {
    const ok = global.fetch;
    global.fetch = async (url) => (/[?&]page=2/.test(url) ? { status: 500, ok: false, headers: { get: () => null }, json: async () => ({}), text: async () => '' } : ok(url));
    assert.equal((await g.getLatestRelease('o', 'r', { prerelease: true, tagPrefix: 'desktop-' })).tag_name, 'desktop-v9');
  });
  // No second request when the day is complete on the first page.
  await withReleases([[...first.slice(0, 99), rel('desktop-v8', '2026-05-04T00:00:00Z')], second], async (calls) => {
    assert.equal((await g.getLatestRelease('o', 'r', { prerelease: true, tagPrefix: 'desktop-' })).tag_name, 'desktop-v9');
    assert.equal(calls.length, 1);
  });
});
