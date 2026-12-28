'use strict';

// Apps whose setup refuses a silent run it did not expect (`ownWindow` in shortcuts.json).
// NVM for Windows 2.1.0 stops with NVM4116 when a program it does not know starts it silently, so
// its own setup window is opened instead. Every network and install step here is a stub.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const catalog = require('../src/catalog');
const detect = require('../src/detect');
const github = require('../src/github');
const install = require('../src/install');
const runner = require('../src/runner');

const windowsOnly = process.platform === 'win32' ? false : 'a Windows installer';
const NVM = { owner: 'coreybutler', repo: 'nvm-windows', type: 'installer' };
const FILE = 'nvm-2.1.0-x64-setup.exe';

test('catalog: the own-window rule follows the source, so a row already in the list gets it', () => {
  assert.strictEqual(catalog.opensOwnWindow({ type: 'github', owner: 'CoreyButler', repo: 'NVM-Windows' }, 'win32'), true);
  assert.strictEqual(catalog.opensOwnWindow({ type: 'winget', packageId: 'CoreyButler.NVMforWindows' }, 'win32'), true);
  assert.strictEqual(catalog.opensOwnWindow({ type: 'github', owner: 'git-for-windows', repo: 'git' }, 'win32'), false);
  assert.strictEqual(catalog.opensOwnWindow({ type: 'github', owner: 'someone', repo: 'nvm-windows' }, 'win32'), false, 'a fork is not the listed app');
  assert.strictEqual(catalog.opensOwnWindow(null, 'win32'), false);
});

async function withNvm(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gu-ownwindow-'));
  const seen = { downloads: 0, silent: 0, opened: [] };
  const real = [[github, { ...github }], [detect, { ...detect }], [install, { ...install }]];
  Object.assign(github, {
    getLatestRelease: async () => ({ tag_name: 'v2.1.0', assets: [{ name: FILE, browser_download_url: `https://example.invalid/${FILE}` }] }),
    downloadAsset: async (_url, file) => { seen.downloads++; fs.writeFileSync(file, 'MZ Inno Setup'); },
    verifyDigest: () => ({ skipped: true, note: 'no digest in test' }),
    fetchChecksumFromRelease: async () => null,
  });
  Object.assign(detect, { clearCache: () => {}, isRunning: async () => false, installedVersion: async () => '2.0.1', installedFlavor: async () => null, installedCopies: async () => [] });
  install.installInstaller = () => { seen.silent++; };
  const run = (opts = {}, entry = {}) =>
    runner.run({ portableRoot: '', repos: [{ ...NVM, ...entry }] }, { statePath: path.join(dir, 'state.json'), openFile: (f) => seen.opened.push(f), ...opts });
  try {
    await fn(run, seen, dir);
  } finally {
    for (const [mod, was] of real) Object.assign(mod, was);
    for (const f of seen.opened) fs.rmSync(f, { force: true });
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('runner: NVM is opened in its own setup window, never run silently', { skip: windowsOnly }, async () => {
  await withNvm(async (run, seen, dir) => {
    const { results } = await run();
    assert.strictEqual(seen.silent, 0, 'no silent run');
    assert.deepStrictEqual(seen.opened.map((f) => path.basename(f)), [FILE]);
    assert.ok(fs.existsSync(seen.opened[0]), 'the setup file outlives the download folder');
    assert.strictEqual(results[0].reason, 'installer window opened — finish it, then Check');
    assert.ok(!fs.existsSync(path.join(dir, 'state.json')), 'not recorded as installed: the user has not finished it');
  });
});

test('runner: a scheduled run leaves NVM for the user, without downloading it', { skip: windowsOnly }, async () => {
  await withNvm(async (run, seen) => {
    const { results } = await run({ unattended: true });
    assert.match(results[0].reason, /^needs you: nvm-windows's setup only runs in its own window/);
    assert.deepStrictEqual([seen.downloads, seen.silent, seen.opened.length], [0, 0, 0]);
  });
});

test('runner: the dry run says a window opens, and switches the user pinned are still used', { skip: windowsOnly }, async () => {
  await withNvm(async (run, seen) => {
    const dry = await run({ dryRun: true });
    assert.strictEqual(dry.results[0].note, `open ${FILE} in its own setup window`);
    await run({}, { install: { kind: 'inno', args: ['/VERYSILENT'] } });
    assert.deepStrictEqual([seen.silent, seen.opened.length], [1, 0]);
  });
});
