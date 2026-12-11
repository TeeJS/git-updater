'use strict';

// The running-app check around a portable install.
//
// This is the ONLY protection on macOS and Linux. On Windows the directory swap itself
// fails with EBUSY or EPERM when files are open, and install.js turns that into "close
// the app and Retry". A POSIX rename of a running application's directory SUCCEEDS, so
// that backstop does not exist there: measured on macOS, the process stays alive on the
// old inode while its bundle path now resolves to a different version, and everything it
// lazy-loads afterwards comes from the new one. It does not crash at the swap. It
// crosses versions silently.
//
// The check therefore has to run immediately before the swap, not only before the
// download — a download takes seconds to minutes, and that is ample time for the user to
// launch the app.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const AdmZip = require('adm-zip');

const github = require('../src/github');
const detect = require('../src/detect');
const { OLD_SUFFIX } = require('../src/install');
const runner = require('../src/runner');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gu-runner-'));
let seenMaxBytes; // the size cap the runner handed to the (stubbed) download

// `running` is consulted per call, so a test can say "idle at download time, launched by
// install time" — which is the race the second check exists for.
async function withStubs({ running, closeApp }, fn) {
  const real = {
    getLatestRelease: github.getLatestRelease,
    downloadAsset: github.downloadAsset,
    verifyDigest: github.verifyDigest,
    fetchChecksumFromRelease: github.fetchChecksumFromRelease,
    isRunning: detect.isRunning,
    closeApp: detect.closeApp,
    clearCache: detect.clearCache,
  };
  let call = 0;
  github.getLatestRelease = async () => ({
    tag_name: 'v2.0.0',
    assets: [{ name: 'payload.zip', browser_download_url: 'https://example.invalid/payload.zip' }],
  });
  github.downloadAsset = async (_url, file, _onProgress, maxBytes) => {
    seenMaxBytes = maxBytes;
    const zip = new AdmZip();
    zip.addFile('app.txt', Buffer.from('v2'));
    zip.writeZip(file);
  };
  github.verifyDigest = () => ({ skipped: true, note: 'no digest in test' });
  github.fetchChecksumFromRelease = async () => null;
  detect.clearCache = () => {};
  detect.isRunning = async () => running[Math.min(call++, running.length - 1)];
  if (closeApp) detect.closeApp = closeApp;
  try {
    return await fn(() => call);
  } finally {
    Object.assign(github, {
      getLatestRelease: real.getLatestRelease,
      downloadAsset: real.downloadAsset,
      verifyDigest: real.verifyDigest,
      fetchChecksumFromRelease: real.fetchChecksumFromRelease,
    });
    detect.isRunning = real.isRunning;
    detect.closeApp = real.closeApp;
    detect.clearCache = real.clearCache;
  }
}

const configFor = (dir) => ({
  portableRoot: dir,
  // `asset` is pinned so the test exercises the runner rather than the per-platform
  // asset table, which has its own suites.
  repos: [{ owner: 'acme', repo: 'widget', type: 'portable', asset: 'payload.zip', install: { dir: path.join(dir, 'widget') } }],
});

test('runner: an app launched DURING the download is not overwritten', async () => {
  const dir = tmp();
  try {
    const dest = path.join(dir, 'widget');
    fs.mkdirSync(dest, { recursive: true });
    fs.writeFileSync(path.join(dest, 'app.txt'), 'v1'); // the version being used right now

    // Idle when we checked before downloading, running by the time we would swap.
    await withStubs({ running: [false, true] }, async (calls) => {
      const { results } = await runner.run(configFor(dir), { statePath: path.join(dir, 'state.json') });
      assert.equal(results[0].status, 'failed');
      assert.match(results[0].reason, /is running — close it, then Retry/);
      assert.equal(calls(), 2, 'checked again immediately before the swap, not just once');
    });

    // The running app still has the version it was launched from.
    assert.equal(fs.readFileSync(path.join(dest, 'app.txt'), 'utf8'), 'v1');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('runner: records a portable install when backup removal fails and can retry with that backup still there', async (t) => {
  const dir = tmp();
  const dest = path.join(dir, 'widget');
  const parked = dest + OLD_SUFFIX;
  const statePath = path.join(dir, 'state.json');
  const rmSync = fs.rmSync;
  const mock = t.mock.method(fs, 'rmSync', (p, options) => {
    if (p === parked && fs.existsSync(parked)) {
      throw Object.assign(new Error('backup cleanup denied'), { code: 'EPERM' });
    }
    return rmSync(p, options);
  });
  try {
    fs.mkdirSync(dest);
    fs.writeFileSync(path.join(dest, 'app.txt'), 'v1');
    fs.writeFileSync(path.join(dest, 'settings.ini'), 'mine');

    await withStubs({ running: [false] }, async () => {
      const { results } = await runner.run(configFor(dir), { statePath });
      assert.equal(results[0].status, 'updated');
      assert.equal(JSON.parse(fs.readFileSync(statePath, 'utf8'))['acme/widget#portable'].version, '2.0.0');
      assert.equal(fs.readFileSync(path.join(parked, 'app.txt'), 'utf8'), 'v1');

      fs.writeFileSync(path.join(dest, 'app.txt'), 'locally replaced');
      const retry = await runner.run(configFor(dir), { statePath, force: true });
      assert.equal(retry.results[0].status, 'updated');
      assert.equal(fs.readFileSync(path.join(dest, 'app.txt'), 'utf8'), 'v2');
      assert.equal(fs.readFileSync(path.join(dest, 'settings.ini'), 'utf8'), 'mine');
      assert.equal(fs.readFileSync(path.join(parked, 'app.txt'), 'utf8'), 'v1');
      assert.ok(!fs.existsSync(parked + '-1'));
    });
  } finally {
    mock.mock.restore();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('runner: each download is held to the configured size limit (default 500 MiB, none when off)', async () => {
  const cases = [
    [{}, 500 * 1024 * 1024],
    [{ downloadLimitMiB: 2048 }, 2048 * 1024 * 1024],
    [{ downloadLimitEnabled: false }, null],
  ];
  for (const [limits, expected] of cases) {
    const dir = tmp();
    try {
      seenMaxBytes = undefined;
      await withStubs({ running: [false, false] }, async () => {
        const { results } = await runner.run({ ...configFor(dir), ...limits }, { statePath: path.join(dir, 'state.json') });
        assert.equal(results[0].status, 'updated', results[0].reason);
      });
      assert.strictEqual(seenMaxBytes, expected, JSON.stringify(limits));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

// An unattended (scheduled) run never opens an installer window or an authorization prompt: nobody
// is there to answer it. An installer that needs one is reported as "needs you", not run.
test('runner: an unattended run reports an installer that needs permission as "needs you" and opens nothing', async () => {
  const install = require('../src/install');
  const real = install.installInstaller;
  const dir = tmp();
  try {
    install.installInstaller = () => { throw Object.assign(new Error('requires elevation'), { elevation: true }); };
    const cfg = { portableRoot: dir, repos: [{ owner: 'acme', repo: 'widget', type: 'installer', asset: 'payload.zip', install: { kind: 'nsis' } }] };
    const opened = [];
    await withStubs({ running: [false, false] }, async () => {
      const { results } = await runner.run(cfg, { statePath: path.join(dir, 'state.json'), unattended: true, openFile: (f) => opened.push(f) });
      assert.equal(results[0].status, 'failed');
      assert.match(results[0].reason, /^needs you: widget's installer needs administrator permission/);
    });
    assert.deepEqual(opened, [], 'no installer window was opened');
    // The same failure in an interactive run still falls back to the installer's own window (unchanged).
    await withStubs({ running: [false, false] }, async () => {
      const { results } = await runner.run(cfg, { statePath: path.join(dir, 'state2.json'), openFile: (f) => opened.push(f) });
      assert.match(results[0].reason, /installer window opened/);
    });
    assert.equal(opened.length, 1);
  } finally {
    install.installInstaller = real;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('runner: an app that stays closed throughout is updated normally', async () => {
  const dir = tmp();
  try {
    const dest = path.join(dir, 'widget');
    fs.mkdirSync(dest, { recursive: true });
    fs.writeFileSync(path.join(dest, 'app.txt'), 'v1');

    await withStubs({ running: [false, false] }, async () => {
      const { results } = await runner.run(configFor(dir), { statePath: path.join(dir, 'state.json') });
      assert.equal(results[0].status, 'updated', results[0].reason);
    });

    assert.equal(fs.readFileSync(path.join(dest, 'app.txt'), 'utf8'), 'v2');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('runner: state records distinguish initial install from later update', async () => {
  const dir = tmp();
  const statePath = path.join(dir, 'state.json');
  try {
    await withStubs({ running: [false, false] }, async () => {
      const { results } = await runner.run(configFor(dir), { statePath });
      assert.equal(results[0].lastAction, 'installed');
      assert.equal(JSON.parse(fs.readFileSync(statePath, 'utf8'))['acme/widget#portable'].lastAction, 'installed');
    });
    const previous = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    previous['acme/widget#portable'].version = '1.0.0';
    previous['acme/widget#portable'].tag = 'v1.0.0';
    fs.writeFileSync(statePath, JSON.stringify(previous));
    await withStubs({ running: [false, false] }, async () => {
      const { results } = await runner.run(configFor(dir), { statePath });
      assert.equal(results[0].lastAction, 'updated');
      assert.equal(JSON.parse(fs.readFileSync(statePath, 'utf8'))['acme/widget#portable'].lastAction, 'updated');
    });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('runner: failed staging cleanup does not replace a successful install', async () => {
  const dir = tmp();
  const statePath = path.join(dir, 'state.json');
  const realRm = fs.promises.rm;
  fs.promises.rm = async (_path, options) => {
    assert.equal(options.maxRetries, 5);
    assert.equal(options.retryDelay, 200);
    const e = new Error('locked'); e.code = 'EPERM'; throw e;
  };
  try {
    await withStubs({ running: [false, false] }, async () => {
      const { results } = await runner.run(configFor(dir), { statePath });
      assert.equal(results[0].status, 'updated', results[0].reason);
      assert.equal(JSON.parse(fs.readFileSync(statePath, 'utf8'))['acme/widget#portable'].version, '2.0.0');
    });
  } finally {
    fs.promises.rm = realRm;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('runner: failed staging cleanup preserves the original install error', async () => {
  const dir = tmp();
  const realRm = fs.promises.rm;
  fs.promises.rm = async () => { const e = new Error('locked'); e.code = 'EPERM'; throw e; };
  try {
    await withStubs({ running: [false] }, async () => {
      github.downloadAsset = async () => { throw new Error('original download failure'); };
      const { results } = await runner.run(configFor(dir), { statePath: path.join(dir, 'state.json') });
      assert.equal(results[0].status, 'failed');
      assert.match(results[0].reason, /original download failure/);
      assert.doesNotMatch(results[0].reason, /locked|EPERM/);
    });
  } finally {
    fs.promises.rm = realRm;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('runner: an app already running is refused before anything is downloaded', async () => {
  const dir = tmp();
  try {
    await withStubs({ running: [true] }, async (calls) => {
      const { results } = await runner.run(configFor(dir), { statePath: path.join(dir, 'state.json') });
      assert.equal(results[0].status, 'failed');
      assert.equal(calls(), 1, 'no point downloading what cannot be installed');
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('runner: auto-close closes a running app only when an update exists', async () => {
  const dir = tmp();
  try {
    const statePath = path.join(dir, 'state.json');
    const dest = path.join(dir, 'widget');
    fs.mkdirSync(dest, { recursive: true });
    fs.writeFileSync(path.join(dest, 'app.txt'), 'v2');
    fs.writeFileSync(statePath, JSON.stringify({ 'acme/widget#portable': { version: '2.0.0', tag: 'v2.0.0', files: ['app.txt'] } }));
    await withStubs({ running: [true], closeApp: async () => { throw new Error('closed an up-to-date app'); } }, async (calls) => {
      const { results } = await runner.run(configFor(dir), { statePath, autoClose: true });
      assert.equal(results[0].status, 'current');
      assert.equal(results[0].closed, undefined);
      assert.equal(calls(), 0);
    });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('runner: auto-close marks an app closed before installing an update', async () => {
  const dir = tmp();
  try {
    let closes = 0;
    await withStubs({ running: [true, false], closeApp: async () => { closes++; return { closed: 1, stillRunning: false }; } }, async () => {
      const { results } = await runner.run(configFor(dir), { statePath: path.join(dir, 'state.json'), autoClose: true });
      assert.equal(results[0].status, 'updated', results[0].reason);
      assert.equal(results[0].closed, true);
      assert.equal(closes, 1);
    });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('runner: app exiting before close does not block update or trigger reopen', async () => {
  const dir = tmp();
  try {
    await withStubs({ running: [true, false], closeApp: async () => ({ closed: 0, stillRunning: false }) }, async () => {
      const { results } = await runner.run(configFor(dir), { statePath: path.join(dir, 'state.json'), autoClose: true });
      assert.equal(results[0].status, 'updated', results[0].reason);
      assert.equal(results[0].closed, undefined);
    });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('runner: an app that will not close is skipped, and is force-closed only with the force close setting on', async () => {
  const dir = tmp();
  try {
    // Off (the default): asked once, never forced, and the app is left alone.
    let asked = [];
    await withStubs({ running: [true], closeApp: async (_n, o) => { asked.push(!!(o && o.force)); return { closed: 1, stillRunning: true }; } }, async () => {
      const { results } = await runner.run(configFor(dir), { statePath: path.join(dir, 'state.json'), autoClose: true });
      assert.equal(results[0].status, 'failed');
      assert.match(results[0].reason, /did not close gracefully/);
      assert.deepEqual(asked, [false], 'never forced');
    });
    // On: asked first, forced second, then the update runs and the app is marked for re-opening.
    asked = [];
    await withStubs({ running: [true, false], closeApp: async (_n, o) => { const force = !!(o && o.force); asked.push(force); return { closed: 1, stillRunning: !force }; } }, async () => {
      const { results } = await runner.run(configFor(dir), { statePath: path.join(dir, 'state.json'), autoClose: true, forceClose: true });
      assert.equal(results[0].status, 'updated', results[0].reason);
      assert.equal(results[0].closed, true);
      assert.deepEqual(asked, [false, true], 'asked to close before it is forced');
    });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('runner: force close never applies to an app that closes when asked, and says so when even force fails', async () => {
  const dir = tmp();
  try {
    let asked = [];
    await withStubs({ running: [true, false], closeApp: async (_n, o) => { asked.push(!!(o && o.force)); return { closed: 1, stillRunning: false }; } }, async () => {
      const { results } = await runner.run(configFor(dir), { statePath: path.join(dir, 'state.json'), autoClose: true, forceClose: true });
      assert.equal(results[0].status, 'updated', results[0].reason);
      assert.deepEqual(asked, [false]);
    });
    const dir2 = tmp();
    await withStubs({ running: [true], closeApp: async () => ({ closed: 1, stillRunning: true }) }, async () => {
      const { results } = await runner.run(configFor(dir2), { statePath: path.join(dir2, 'state.json'), autoClose: true, forceClose: true });
      assert.equal(results[0].status, 'failed');
      assert.match(results[0].reason, /did not close even when forced/);
      assert.equal(require('../src/autoupdate').classify(results[0]), 'running', 'a scheduled run reports it as needing you, not as broken');
    });
    fs.rmSync(dir2, { recursive: true, force: true });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// A .dmg guarded by a click-through licence agreement can't be unpacked unattended.
// Rather than dead-end, the runner hands the image to macOS (opts.openFile) so its own
// dialog shows the licence for the user to accept, then they install by hand. The licence
// error is identified by the `licenceAgreement` flag extractDmg sets, so this drives the
// runner branch without needing a real hdiutil-mounted image.
const install = require('../src/install');

test('runner: a licence-agreement dmg is opened for the user to accept, not dead-ended', async () => {
  const dir = tmp();
  const realInstallPortable = install.installPortable;
  install.installPortable = async () => {
    const e = new Error('this disk image requires agreeing to a licence agreement before it can be opened');
    e.licenceAgreement = true;
    throw e;
  };
  try {
    const opened = [];
    await withStubs({ running: [false, false] }, async () => {
      const { results } = await runner.run(configFor(dir), {
        statePath: path.join(dir, 'state.json'),
        openFile: (f) => opened.push(f),
      });
      assert.equal(results[0].status, 'failed');
      assert.match(results[0].reason, /disk image opened — accept the licence/);
      assert.equal(opened.length, 1, 'the image was handed to macOS to open');
      assert.match(opened[0], /payload\.zip$/, 'opened the downloaded image, from a stable path');
    });
  } finally {
    install.installPortable = realInstallPortable;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('runner: a licence-agreement dmg still dead-ends cleanly when there is no way to open it', async () => {
  const dir = tmp();
  const realInstallPortable = install.installPortable;
  install.installPortable = async () => {
    const e = new Error('this disk image requires agreeing to a licence agreement before it can be opened');
    e.licenceAgreement = true;
    throw e;
  };
  try {
    await withStubs({ running: [false, false] }, async () => {
      // No openFile in opts (e.g. a headless run): the original licence error stands.
      const { results } = await runner.run(configFor(dir), { statePath: path.join(dir, 'state.json') });
      assert.equal(results[0].status, 'failed');
      assert.match(results[0].reason, /requires agreeing to a licence agreement/);
    });
  } finally {
    install.installPortable = realInstallPortable;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// A portable entry for an app the user installed by hand (found in the OS inventory, not in
// git-updater's folder). At the latest version it must read as CURRENT — not as "not
// installed", and not as a broken managed install to redo, which the empty folder would
// otherwise trigger. This is the Deskflow case: a dmg with a licence gate can only be
// installed by hand, so it never lands in the portable folder.
test('runner: a hand-installed portable (OS inventory) at latest reads as current, not a reinstall', async () => {
  const dir = tmp();
  const realInstalledVersion = detect.installedVersion;
  detect.installedVersion = async () => '2.0.0'; // present in the OS inventory, matches latest
  try {
    // Deliberately DO NOT create dir/widget: git-updater manages no copy, its folder is empty.
    await withStubs({ running: [false] }, async () => {
      const { results } = await runner.run(configFor(dir), { statePath: path.join(dir, 'state.json') });
      assert.equal(results[0].status, 'current', results[0].reason);
      assert.match(String(results[0].from), /2\.0\.0/, 'reports the OS-detected version as installed');
    });
  } finally {
    detect.installedVersion = realInstalledVersion;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
