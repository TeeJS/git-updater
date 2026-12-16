'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const core = require('../src/core');

const A = (...names) => names.map((name) => ({ name }));

// Every call pins the architecture. Without it the pick inherits process.arch, so these
// x64 expectations pass only on an x64 host and fail on any arm64 machine — which is a
// property of the test runner, not of the code under test. Architecture PREFERENCE has
// its own cases in hardening.test.js, where the arch is the thing being asserted.

test('portable: picks the Windows x64 zip, not arm/linux/mac', () => {
  const assets = A(
    'ShareX-21.0.0-portable-x64.zip',
    'ShareX-21.0.0-portable-arm64.zip',
    'ShareX-21.0.0-setup-x64.exe',
    'ShareX-21.0.0-linux.tar.gz'
  );
  assert.equal(core.pickWindowsAsset(assets, 'portable', 'x64').name, 'ShareX-21.0.0-portable-x64.zip');
});

test('portable: deskflow-style windows zip', () => {
  const assets = A('deskflow-1.26.0-windows-x64.zip', 'deskflow-1.26.0-linux-x64.deb', 'deskflow-1.26.0.dmg');
  assert.equal(core.pickWindowsAsset(assets, 'portable', 'x64').name, 'deskflow-1.26.0-windows-x64.zip');
});

test('portable: accepts a .7z when that is the Windows build', () => {
  const assets = A('app-2.0-win-x64.7z', 'app-2.0-linux.tar.gz');
  assert.equal(core.pickWindowsAsset(assets, 'portable', 'x64').name, 'app-2.0-win-x64.7z');
});

test('portable: picks the portable .exe over the setup .exe', () => {
  const assets = A('open-quake-0.7.1-portable.exe', 'open-quake-0.7.1-setup.exe');
  assert.equal(core.pickWindowsAsset(assets, 'portable', 'x64').name, 'open-quake-0.7.1-portable.exe');
});

// electron-builder ships the NSIS installer's internal update payload (*.nsis.7z) as its own
// release asset alongside the vendor's actual dedicated portable build. The payload has an
// arch token + archive bonus that would otherwise outscore a portable build with no arch
// token in its name (e.g. bitwarden/clients: "Bitwarden-Portable-2026.8.0.exe" vs
// "bitwarden-2026.8.0-x64.nsis.7z").
test('portable: picks the vendor Portable build over an NSIS update payload', () => {
  const assets = A(
    'bitwarden-2026.8.0-x64.nsis.7z',
    'bitwarden-2026.8.0-arm64.nsis.7z',
    'Bitwarden-Installer-2026.8.0.exe',
    'Bitwarden-Portable-2026.8.0.exe'
  );
  assert.equal(core.pickWindowsAsset(assets, 'portable', 'x64').name, 'Bitwarden-Portable-2026.8.0.exe');
});

test('installer: picks the setup .exe over the portable .exe', () => {
  const assets = A('open-quake-0.7.1-portable.exe', 'open-quake-0.7.1-setup.exe');
  assert.equal(core.pickWindowsAsset(assets, 'installer', 'x64').name, 'open-quake-0.7.1-setup.exe');
});

test('installer: prefers the x64 .msi (silent-installable) over exe/arm', () => {
  const assets = A('7z2602-x64.exe', '7z2602-arm64.exe', '7z2602-x64.msi', '7z2602.exe');
  assert.equal(core.pickWindowsAsset(assets, 'installer', 'x64').name, '7z2602-x64.msi');
});

test('installer: matches the existing install flavor (exe-installed avoids the msi)', () => {
  const assets = A('7z2602-x64.exe', '7z2602-x64.msi');
  assert.equal(core.pickWindowsAsset(assets, 'installer', 'x64', 'exe').name, '7z2602-x64.exe');
  assert.equal(core.pickWindowsAsset(assets, 'installer', 'x64', 'msi').name, '7z2602-x64.msi');
  assert.equal(core.pickWindowsAsset(assets, 'installer', 'x64', null).name, '7z2602-x64.msi'); // fresh install -> msi
});

test('installer: falls back to .exe when there is no .msi', () => {
  const assets = A('ShareX-21.0.0-setup-x64.exe', 'ShareX-21.0.0-portable-x64.zip');
  assert.equal(core.pickWindowsAsset(assets, 'installer', 'x64').name, 'ShareX-21.0.0-setup-x64.exe');
});

test('normTag strips word prefixes so such tags compare correctly', () => {
  assert.equal(core.normTag('Audacity-3.7.8'), '3.7.8');
  assert.equal(core.normTag('release/v2.6.3'), '2.6.3');
  assert.ok(core.cmpVersion('release/v2.6.3', '2.6.2') > 0); // was parsed as version 0 before
  assert.equal(core.cmpVersion('Audacity-3.7.8', '3.7.8'), 0);
  assert.equal(core.normTag('ODP'), 'ODP'); // digit-less tags untouched
});

test('brave-style version schemes align (registry 152.1.94.117 vs tag 1.94.117)', () => {
  assert.equal(core.alignInstalledVersion('152.1.94.117', '1.94.117'), '1.94.117');
  // same scheme -> no alignment
  assert.equal(core.alignInstalledVersion('1.94.117', '1.94.118'), null);
  // aligned compare: up to date now, update detected for the next Brave release
  assert.equal(core.cmpVersion('1.94.117', '1.94.117'), 0);
  assert.ok(core.cmpVersion('1.95.20', '1.94.117') > 0);
  // next Brave release: neither slice matches exactly; trailing shares "1" with the tag
  assert.equal(core.alignInstalledVersion('152.1.94.117', '1.95.20'), '1.94.117');
});

// Tesseract pads the OTHER end: registry "5.5.3.20260724" (build date suffix) vs tag "5.5.3".
// Taking the trailing parts gave "5.3.20260724" -> "older" than 5.5.3 -> a perpetual update.
test('tesseract-style build-date suffix aligns to the leading parts', () => {
  assert.equal(core.alignInstalledVersion('5.5.3.20260724', '5.5.3'), '5.5.3');
  assert.equal(core.cmpVersion('5.5.3', '5.5.3'), 0); // up to date
  // next Tesseract release still registers as an update
  assert.equal(core.alignInstalledVersion('5.5.3.20260724', '5.5.4'), '5.5.3');
  assert.ok(core.cmpVersion('5.5.4', '5.5.3') > 0);
});

test('godot-style release: portable picks the win64 exe.zip; installer suggests Portable', () => {
  const assets = A(
    'Godot_v4.7.2-stable_win64.exe.zip',
    'Godot_v4.7.2-stable_mono_win64.zip',
    'Godot_v4.7.2-stable_x11.64.zip',
    'Godot_v4.7.2-stable_osx.universal.zip',
    'Godot_v4.7.2-stable_web_editor.zip'
  );
  assert.equal(core.pickWindowsAsset(assets, 'portable', 'x64').name, 'Godot_v4.7.2-stable_win64.exe.zip');
  assert.throws(() => core.pickWindowsAsset(assets, 'installer', 'x64'), /change its type to Portable/);
});

test('throws when no Windows asset of the requested type exists', () => {
  const assets = A('tool-linux.tar.gz', 'tool-macos.dmg');
  assert.throws(() => core.pickWindowsAsset(assets, 'portable', 'x64'), /no Windows portable asset/);
});

test('guessKind: msi vs exe', () => {
  assert.equal(core.guessKind('setup-x64.msi'), 'msi');
  assert.equal(core.guessKind('setup-x64.exe'), 'nsis');
});

// --- a bare "w64" / "w32" names an architecture (Ghostscript, AIMP) ---------------------------

test('w64 and w32 are read as x64 and x86, but only as their own token', () => {
  const { archTokens } = require('../src/platform/assets').TABLES.win32;
  assert.deepEqual(archTokens('gs10080w64.exe'), { isX64: true, isArm: false, isX86: false, isUniversal: false });
  assert.deepEqual(archTokens('gs10080w32.exe'), { isX64: false, isArm: false, isX86: true, isUniversal: false });
  assert.equal(archTokens('aimp_5.10.2418_w64.exe').isX64, true);
  // The tail of a word is not an architecture, and neither is a longer number.
  for (const name of ['tool-mingw32-setup.exe', 'glfw64.zip', 'app-w640.exe', 'review32.exe']) {
    const t = archTokens(name);
    assert.equal(t.isX64 || t.isX86, false, name);
  }
});

test('Ghostscript: each Windows machine gets the installer built for it', () => {
  const assets = ['ghostpcl-10.08.0-win32.zip', 'ghostpcl-10.08.0-win64.zip', 'gs10080w32.exe', 'gs10080w64.exe', 'ghostscript-10.08.0.tar.gz', 'SHA512SUMS']
    .map((name) => ({ name, browser_download_url: `https://github.invalid/${name}` }));
  assert.equal(core.pickAsset(assets, 'installer', 'x64', null, 'win32').name, 'gs10080w64.exe');
  assert.equal(core.pickAsset(assets, 'installer', 'ia32', null, 'win32').name, 'gs10080w32.exe');
});

// --- the setup of one of an app's parts is not the app's installer (openai/codex) -------------

// Names from openai/codex rust-v0.178.0, cut down to what Windows could pick from.
const CODEX = A(
  'argument-comment-lint-x86_64-pc-windows-msvc.zip',
  ...['codex', 'codex-app-server', 'codex-command-runner', 'codex-windows-sandbox-service', 'codex-windows-sandbox-setup'].flatMap((app) =>
    ['x86_64', 'aarch64'].flatMap((cpu) => ['exe', 'exe.tar.gz', 'exe.zip', 'exe.zst'].map((ext) => `${app}-${cpu}-pc-windows-msvc.${ext}`))
  ),
  'codex-x86_64-apple-darwin.dmg',
  'codex-x86_64-unknown-linux-musl.tar.gz',
  'install.ps1'
);

test('Codex: its sandbox setup is not its installer, so the release only ships portable builds', () => {
  for (const arch of ['x64', 'arm64']) {
    for (const flavor of [null, 'exe', 'msi']) {
      assert.throws(() => core.pickAsset(CODEX, 'installer', arch, flavor, 'win32'), /only ships portable builds/, `${arch} ${flavor}`);
    }
  }
  assert.equal(core.pickAsset(CODEX, 'portable', 'x64', null, 'win32').name, 'codex-x86_64-pc-windows-msvc.exe.zip');
  assert.equal(core.pickAsset(CODEX, 'portable', 'arm64', null, 'win32').name, 'codex-aarch64-pc-windows-msvc.exe.zip');
});

test('Codex: an entry added as an installer is switched to Portable, and says so', () => {
  const { retypeIfUnavailable } = require('../src/runner');
  const repo = { owner: 'openai', repo: 'codex', type: 'installer' };
  assert.ok(retypeIfUnavailable(repo, { assets: CODEX }, require('node:os').tmpdir(), 'win32'));
  assert.equal(repo.type, 'portable');
});

test('a real installer is kept when a part has a setup too, and other setups are untouched', () => {
  const pick = (...names) => core.pickAsset(A(...names), 'installer', 'x64', null, 'win32').name;
  assert.equal(pick('tool-x64.exe', 'tool-helper-setup-x64.exe', 'tool-setup-x64.exe'), 'tool-setup-x64.exe');
  assert.equal(pick('tool-x64.exe', 'tool-helper-setup-x64.exe', 'tool-x64.msi'), 'tool-x64.msi');
  assert.equal(pick('my-tool-x64.exe', 'my-tool-helper-setup-x64.exe', 'my-tool-setup-x64.exe'), 'my-tool-setup-x64.exe');
  assert.throws(() => pick('my-tool-x64.exe', 'my-tool-helper-setup-x64.exe'), /only ships portable builds/, 'an app name of two words');
  // Not a part: the extra word is the edition people install.
  assert.equal(pick('tool-x64.exe', 'tool-gui-setup-x64.exe'), 'tool-gui-setup-x64.exe');
  // No program by the plain name: nothing says this setup is for a part of something else.
  assert.equal(pick('github-runner-setup-x64.exe', 'notes-x64.exe'), 'github-runner-setup-x64.exe');
});
