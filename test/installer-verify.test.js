'use strict';

// An installer can report success without installing anything. foobar2000's did, started
// without the administrator rights WinGet says it needs, and git-updater said "updated" ten
// times while the old version stayed. Two guards: such an installer goes straight to the
// administrator prompt, and after every installer the version on the machine is read again.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const detect = require('../src/detect');
const elevate = require('../src/elevate');
const github = require('../src/github');
const install = require('../src/install');
const mac = require('../src/platform/mac');
const runner = require('../src/runner');
const sources = require('../src/sources');
const state = require('../src/state');

const KEY = 'source.winget/acme.player#installer';
const windowsOnly = process.platform !== 'win32' && 'the administrator helper is Windows only';

// Runs one update of an installer app. `shown` is what the machine shows at each reading: the
// first before the install, the rest after it (the last one repeats).
// `full` is the same for the app's own full version, which only macOS has.
async function update({ shown, full = [null], asset = {}, opts = {}, status = 0, latest = '2.26.5', recorded = null }) {
  const real = {
    getLatestRelease: sources.getLatestRelease, downloadAsset: github.downloadAsset, verifyDigest: github.verifyDigest,
    isRunning: detect.isRunning, clearCache: detect.clearCache, installedVersion: detect.installedVersion, installedFlavor: detect.installedFlavor, fullVersion: detect.fullVersion,
    installInstaller: install.installInstaller,
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gu-verify-'));
  const statePath = path.join(dir, 'state.json');
  if (recorded) fs.writeFileSync(statePath, JSON.stringify({ [KEY]: { tag: recorded, version: recorded } }));
  const seen = { started: 0, reads: 0, fulls: 0, cleared: 0, opened: [], aside: [] };
  sources.getLatestRelease = async () => ({
    tag_name: latest,
    assets: [{ name: 'player.exe', browser_download_url: 'https://files.example/player.exe', type: 'installer', kind: 'nsis', redirects: 'none', ...asset }],
  });
  github.downloadAsset = async (_url, file) => { fs.writeFileSync(file, 'MZ setup'); };
  github.verifyDigest = () => ({ skipped: true, note: 'no digest in test' });
  detect.isRunning = async () => false;
  detect.installedFlavor = async () => null;
  detect.clearCache = () => { seen.cleared++; };
  detect.installedVersion = async () => shown[Math.min(seen.reads++, shown.length - 1)];
  detect.fullVersion = async () => full[Math.min(seen.fulls++, full.length - 1)];
  install.installInstaller = () => { seen.started++; return { status }; };
  try {
    const cfg = { repos: [{ type: 'installer', name: 'Player', source: { type: 'winget', packageId: 'Acme.Player' } }] };
    const { results } = await runner.run(cfg, {
      statePath, recheckWaits: [1, 1, 1], openFile: (f) => seen.opened.push(f),
      ...(opts.aside ? { setAside: (e) => seen.aside.push(e) } : {}), ...opts,
    });
    const admin = opts.aside && seen.aside[0] ? await seen.aside[0].succeed(opts.adminCode || 0) : null;
    return { result: results[0], admin, seen, saved: fs.existsSync(statePath) ? state.load(statePath)[KEY] : undefined };
  } finally {
    for (const e of seen.aside) elevate.discard(e);
    sources.getLatestRelease = real.getLatestRelease;
    Object.assign(github, { downloadAsset: real.downloadAsset, verifyDigest: real.verifyDigest });
    Object.assign(detect, { isRunning: real.isRunning, clearCache: real.clearCache, installedVersion: real.installedVersion, installedFlavor: real.installedFlavor, fullVersion: real.fullVersion });
    install.installInstaller = real.installInstaller;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('an installer that reports success but changes nothing is not called updated', async () => {
  const { result, seen, saved } = await update({ shown: ['2.25.9'] });
  assert.equal(result.status, 'failed');
  assert.equal(result.reason, 'the installer finished, but Player is still 2.25.9 — wait a moment, then Check');
  assert.equal(saved, undefined, 'the new version is not recorded');
  assert.equal(seen.reads, 1 + 4, 'read again until the waits ran out');
  assert.ok(seen.cleared >= 4, 'each reading is a fresh one');
});

test('an installer that finishes in the background is waited for', async () => {
  const { result, saved, seen } = await update({ shown: ['2.25.9', '2.25.9', '2.25.9', '2.26.5'] });
  assert.equal(result.status, 'updated');
  assert.equal(saved.version, '2.26.5');
  assert.equal(seen.reads, 4, 'no more waiting once it changed');
});

test('what cannot be compared is not called a failure', async () => {
  assert.equal((await update({ shown: [null] })).result.status, 'updated', 'a first install, and the machine shows no version afterwards');
  assert.equal((await update({ shown: ['2.25.9', null] })).result.status, 'updated', 'no version shown any more');
  // Its own numbering: changed, though not to the number of the release.
  assert.equal((await update({ shown: ['152.1.94.117', '152.1.95.10'], latest: '1.95.10' })).result.status, 'updated');
  // Any change in the text is a change, also one that does not count as a newer version.
  for (const [before, after] of [['1.2.3+5', '1.2.3+6'], ['2.0 (100)', '2.0 (101)'], ['3.1a', '3.1b'], ['1.26', '1.26.0']]) {
    assert.equal((await update({ shown: [before, after], latest: '9.0' })).result.status, 'updated', `${before} -> ${after}`);
  }
  // A release named by a word is followed by its recorded name: the version cannot tell, and
  // without the record the same update would come back at every Check.
  const word = await update({ shown: ['1.0'], latest: 'release-b', recorded: 'release-a' });
  assert.equal(word.result.status, 'updated');
  assert.equal(word.saved.tag, 'release-b');
  // The same version on purpose.
  assert.equal((await update({ shown: ['2.26.5'], opts: { force: true } })).result.status, 'updated');
});

// Both found on a real Mac: reinstalled at every update, and then called failed.
for (const [app, shown, full] of [['Google Drive', '135.0', '135.0.1'], ['Zoom', '7.3.0 (93366)', '7.3.0.93366']]) {
  test(`${app}: the version shown is not the full one, and the full one is up to date`, async () => {
    const { result, seen } = await update({ shown: [shown], full: [full], latest: full });
    assert.deepEqual([result.status, result.from, seen.started], ['current', full, 0]);
  });
  test(`${app}: a real update is offered, installed and recognised`, async () => {
    // The version shown need not change: every Google Drive 135.0.x shows "135.0".
    const { result, seen, saved } = await update({ shown: [shown], full: ['1.0', full], latest: full });
    assert.deepEqual([result.status, seen.started, saved.version], ['updated', 1, full]);
    const nothing = await update({ shown: [shown], full: ['1.0'], latest: full });
    assert.deepEqual([nothing.result.status, nothing.saved], ['failed', undefined]);
  });
}

test('macOS: the version shown and the full version are read from the app itself', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gu-plist-'));
  const app = path.join(dir, 'Google Drive.app');
  try {
    fs.mkdirSync(path.join(app, 'Contents'), { recursive: true });
    fs.writeFileSync(path.join(app, 'Contents', 'Info.plist'), '<plist><dict><key>CFBundleShortVersionString</key><string>135.0</string><key>CFBundleVersion</key>\n<string>135.0.1</string></dict></plist>');
    assert.deepEqual([await mac.bundleVersion(app), await mac.fullVersion(app)], ['135.0', '135.0.1']);
    assert.equal(await mac.fullVersion(path.join(dir, 'Gone.app')), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a build number that runs on its own never hides an update', async () => {
  const { result, seen } = await update({ shown: ['2.25.9', '2.26.5'], full: ['99999'] });
  assert.deepEqual([result.status, seen.started], ['updated', 1]);
  // It changed, though to nothing like the release: something was installed.
  assert.equal((await update({ shown: ['2.25'], full: ['4100', '4200'] })).result.status, 'updated');
});

test('an app missing from the list right after the install is looked for again', async () => {
  const failed = await update({ shown: ['2.25.9', null, null, '2.25.9'] });
  assert.equal(failed.result.status, 'failed');
  assert.equal(failed.saved, undefined);
  assert.equal((await update({ shown: ['2.25.9', null, '2.26.5'] })).result.status, 'updated');
});

test('Windows finishes some installs at the next restart (3010)', { skip: windowsOnly }, async () => {
  assert.equal((await update({ shown: ['2.25.9'], status: 3010 })).result.status, 'updated');
});

test('an installer listed as needing administrator rights is not started without them', { skip: windowsOnly }, async () => {
  const asset = { needsAdmin: true };
  // "Ask once per update run" on: set aside for the prompt, then checked like any other.
  const ok = await update({ shown: ['2.25.9', '2.26.5'], asset, opts: { aside: true } });
  assert.equal(ok.result.needsAdmin, true);
  assert.equal(ok.seen.started, 0);
  assert.deepEqual(ok.seen.opened, []);
  assert.equal(ok.admin.status, 'updated');
  assert.equal(ok.saved.version, '2.26.5');
  const nothing = await update({ shown: ['2.25.9'], asset, opts: { aside: true } });
  assert.equal(nothing.admin.status, 'failed');
  assert.match(nothing.admin.reason, /still 2\.25\.9/);
  assert.equal(nothing.saved, undefined);
  // Off: its own window, where Windows asks.
  const off = await update({ shown: ['2.25.9'], asset });
  assert.match(off.result.reason, /^installer window opened/);
  assert.deepEqual([off.seen.started, off.seen.opened.length], [0, 1]);
});

test('a scheduled run shows no prompt and no window, and says when it needs you', { skip: windowsOnly }, async () => {
  const asset = { needsAdmin: true };
  const no = await update({ shown: ['2.25.9'], asset, opts: { unattended: true } });
  assert.equal(no.result.reason, "needs you: Player's installer needs administrator permission, so nothing was installed. Update it from the window.");
  assert.deepEqual(no.seen.opened, []);
  // git-updater itself started as administrator: it works, as before.
  assert.equal((await update({ shown: ['2.25.9', '2.26.5'], asset, opts: { unattended: true } })).result.status, 'updated');
});
