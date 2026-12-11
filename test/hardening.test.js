'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const core = require('../src/core');
const install = require('../src/install');
const state = require('../src/state');

// --- version compare (#9) ---------------------------------------------------

test('cmpVersion: prerelease numbers compare naturally (rc10 > rc2)', () => {
  assert.ok(core.cmpVersion('1.2.0-rc10', '1.2.0-rc2') > 0);
  assert.ok(core.cmpVersion('1.2.0-rc2', '1.2.0-rc10') < 0);
});

test('cmpVersion: build metadata does not affect precedence', () => {
  assert.equal(core.cmpVersion('1.2.0+build.5', '1.2.0'), 0);
  assert.equal(core.cmpVersion('1.2.0+a', '1.2.0+b'), 0);
});

// --- arch-aware asset pick (#8) ---------------------------------------------

test('pickWindowsAsset: on arm64 machine prefers the arm64 build', () => {
  const assets = [{ name: 'app-1.0-win-x64.zip' }, { name: 'app-1.0-win-arm64.zip' }];
  assert.equal(core.pickWindowsAsset(assets, 'portable', 'arm64').name, 'app-1.0-win-arm64.zip');
  assert.equal(core.pickWindowsAsset(assets, 'portable', 'x64').name, 'app-1.0-win-x64.zip');
});

// --- installer kind detection (#4) ------------------------------------------

test('detectInstallerKind: recognizes MSI, Inno, NSIS from bytes; null when unknown', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gu-det-'));
  try {
    const msi = path.join(dir, 'a.msi');
    fs.writeFileSync(msi, Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0, 0]));
    assert.equal(install.detectInstallerKind(msi), 'msi');

    const inno = path.join(dir, 'b.exe');
    fs.writeFileSync(inno, Buffer.concat([Buffer.from('MZ junk '), Buffer.from('Inno Setup Setup Data'), Buffer.alloc(20)]));
    assert.equal(install.detectInstallerKind(inno), 'inno');

    const nsis = path.join(dir, 'c.exe');
    fs.writeFileSync(nsis, Buffer.concat([Buffer.from('MZ '), Buffer.from('Nullsoft Install System'), Buffer.alloc(20)]));
    assert.equal(install.detectInstallerKind(nsis), 'nsis');

    const unknown = path.join(dir, 'd.exe');
    fs.writeFileSync(unknown, Buffer.from('MZ nothing special here'));
    assert.equal(install.detectInstallerKind(unknown), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// The installer file is read in 1 MiB chunks, so a marker can straddle a chunk boundary.
// Ported from EstusFlask/git-updater-background (flash201524), commit 4d89769; the Inno-over-NSIS
// precedence test is ours, because chunking must not change which one wins.
test('detectInstallerKind finds a signature split across read chunks', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gu-installer-kind-'));
  try {
    const file = path.join(dir, 'large.exe');
    fs.writeFileSync(file, Buffer.concat([Buffer.alloc(1024 * 1024 - 4), Buffer.from('Inno Setup')]));
    assert.equal(install.detectInstallerKind(file), 'inno');
    const nsis = path.join(dir, 'large-nsis.exe');
    fs.writeFileSync(nsis, Buffer.concat([Buffer.alloc(1024 * 1024 - 3), Buffer.from('Nullsoft')]));
    assert.equal(install.detectInstallerKind(nsis), 'nsis');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('detectInstallerKind: Inno wins over NSIS even when NSIS appears in an earlier chunk', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gu-installer-kind-'));
  try {
    const file = path.join(dir, 'both.exe');
    fs.writeFileSync(file, Buffer.concat([Buffer.from('Nullsoft'), Buffer.alloc(2 * 1024 * 1024), Buffer.from('Inno Setup')]));
    assert.equal(install.detectInstallerKind(file), 'inno');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// --- transactional portable install (#6) -------------------------------------

const AdmZip = require('adm-zip');
function makeZip(dir, entries) {
  const z = new AdmZip();
  for (const [name, content] of Object.entries(entries)) z.addFile(name, Buffer.from(content));
  const p = path.join(dir, 'pkg.zip');
  z.writeZip(p);
  return p;
}

test('installPortable: dir-swap upgrade drops stale files, keeps user files, no leftovers', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'gu-txn-'));
  try {
    const dest = path.join(base, 'app');
    fs.mkdirSync(path.join(dest, 'settings'), { recursive: true });
    fs.writeFileSync(path.join(dest, 'keep.dll'), 'old-version');
    fs.writeFileSync(path.join(dest, 'stale.dll'), 'gone in new version');
    fs.writeFileSync(path.join(dest, 'settings', 'user.cfg'), 'my settings'); // runtime file

    const zip = makeZip(base, { 'keep.dll': 'new-version', 'extra.txt': 'new' });
    const manifest = await install.installPortable(zip, { dir: dest }, ['keep.dll', 'stale.dll']);

    assert.deepEqual(manifest.sort(), ['extra.txt', 'keep.dll']);
    assert.equal(fs.readFileSync(path.join(dest, 'keep.dll'), 'utf8'), 'new-version');
    assert.ok(!fs.existsSync(path.join(dest, 'stale.dll')), 'stale file gone with the old dir');
    assert.equal(fs.readFileSync(path.join(dest, 'settings', 'user.cfg'), 'utf8'), 'my settings');
    assert.ok(!fs.existsSync(dest + '.git-updater-old'), 'old dir removed on commit');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('installPortable: a bad archive leaves the current install completely untouched', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'gu-txn2-'));
  try {
    const dest = path.join(base, 'app');
    fs.mkdirSync(dest, { recursive: true });
    fs.writeFileSync(path.join(dest, 'app.exe'), 'v1');
    const empty = makeZip(base, {}); // extracts to zero files
    // The message differs by platform and the message is not the point: on macOS the zip
    // goes through ditto, which rejects an empty archive before our own "contained no
    // files" check is reached. Matching only one of them made this fail on macOS BEFORE
    // reaching the assertion below, which is the one that matters.
    await assert.rejects(
      () => install.installPortable(empty, { dir: dest }),
      /no files|extracting the archive failed/
    );
    assert.equal(fs.readFileSync(path.join(dest, 'app.exe'), 'utf8'), 'v1');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('installPortable: recovers a crashed swap (parked old dir, missing dest)', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'gu-txn3-'));
  try {
    const dest = path.join(base, 'app');
    // Simulate a crash after the old dir was parked but before the new one moved in.
    fs.mkdirSync(dest + '.git-updater-old', { recursive: true });
    fs.writeFileSync(path.join(dest + '.git-updater-old', 'app.exe'), 'v1');
    const zip = makeZip(base, { 'app.exe': 'v2' });
    await install.installPortable(zip, { dir: dest });
    assert.equal(fs.readFileSync(path.join(dest, 'app.exe'), 'utf8'), 'v2');
    assert.ok(!fs.existsSync(dest + '.git-updater-old'));
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('installPortable: a failed retry restores the newest parked version', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'gu-txn4-'));
  try {
    const dest = path.join(base, 'app');
    const parked = dest + install.OLD_SUFFIX;
    fs.mkdirSync(parked);
    fs.writeFileSync(path.join(parked, 'app.exe'), 'older version');
    fs.mkdirSync(parked + '-2');
    fs.writeFileSync(path.join(parked + '-2', 'app.exe'), 'current version');
    fs.mkdirSync(parked + '-10');
    fs.writeFileSync(path.join(parked + '-10', 'app.exe'), 'newest version');

    await assert.rejects(() => install.installPortable(makeZip(base, {}), { dir: dest }));

    assert.equal(fs.readFileSync(path.join(dest, 'app.exe'), 'utf8'), 'newest version');
    assert.equal(fs.readFileSync(path.join(parked, 'app.exe'), 'utf8'), 'older version');
    assert.ok(!fs.existsSync(parked + '-10'));
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

// --- swapDir: the reusable primitive self-update builds on --------------------

test('swapDir: carryOver false does not leak old files into the new dest', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'gu-swap1-'));
  try {
    const dest = path.join(base, 'app');
    fs.mkdirSync(dest, { recursive: true });
    fs.writeFileSync(path.join(dest, 'settings.cfg'), 'user settings'); // NOT in the new build

    const srcDir = fs.mkdtempSync(path.join(base, 'newbuild-'));
    fs.writeFileSync(path.join(srcDir, 'app.exe'), 'v2');

    const files = install.swapDir(dest, srcDir, { carryOver: false });
    assert.deepEqual(files, ['app.exe']);
    assert.equal(fs.readFileSync(path.join(dest, 'app.exe'), 'utf8'), 'v2');
    assert.ok(!fs.existsSync(path.join(dest, 'settings.cfg')), 'old file must NOT carry over');
    assert.ok(!fs.existsSync(dest + '.git-updater-old'), 'old dir removed by default');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('swapDir: deleteOldDir false + custom oldSuffix leaves the parked dir behind, untouched', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'gu-swap2-'));
  try {
    const dest = path.join(base, 'app');
    fs.mkdirSync(dest, { recursive: true });
    fs.writeFileSync(path.join(dest, 'app.exe'), 'v1');

    const srcDir = fs.mkdtempSync(path.join(base, 'newbuild-'));
    fs.writeFileSync(path.join(srcDir, 'app.exe'), 'v2');

    const oldSuffix = '.git-updater-old-12345';
    install.swapDir(dest, srcDir, { carryOver: false, deleteOldDir: false, oldSuffix });

    assert.equal(fs.readFileSync(path.join(dest, 'app.exe'), 'utf8'), 'v2', 'new version swapped in');
    const parked = dest + oldSuffix;
    assert.ok(fs.existsSync(parked), 'old dir left behind for later cleanup');
    assert.equal(fs.readFileSync(path.join(parked, 'app.exe'), 'utf8'), 'v1', 'old dir untouched');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('swapDir: no previous dest (fresh install) just moves srcDir into place', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'gu-swap3-'));
  try {
    const dest = path.join(base, 'app');
    const srcDir = fs.mkdtempSync(path.join(base, 'newbuild-'));
    fs.writeFileSync(path.join(srcDir, 'app.exe'), 'v1');

    const files = install.swapDir(dest, srcDir, { carryOver: false, deleteOldDir: false });
    assert.deepEqual(files, ['app.exe']);
    assert.equal(fs.readFileSync(path.join(dest, 'app.exe'), 'utf8'), 'v1');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

// --- checksum-file fallback (#2) ----------------------------------------------

test('verifyDigest: sha512 digests verify too', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gu-sum-'));
  try {
    const f = path.join(dir, 'x.bin');
    fs.writeFileSync(f, 'hello');
    const crypto = require('crypto');
    const h = crypto.createHash('sha512').update('hello').digest('hex');
    assert.deepEqual(require('../src/github').verifyDigest(f, `sha512:${h}`), { verified: true });
    assert.throws(() => require('../src/github').verifyDigest(f, `sha512:${'0'.repeat(128)}`), /mismatch/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('acquireLock: serializes update runs, steals nothing while held', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gu-lock-'));
  const sp = path.join(dir, 'state.json');
  try {
    const tok = state.acquireLock(sp);
    assert.throws(() => state.acquireLock(sp), /in progress/);
    state.releaseLock(tok);
    const tok2 = state.acquireLock(sp); // free again after release
    state.releaseLock(tok2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

