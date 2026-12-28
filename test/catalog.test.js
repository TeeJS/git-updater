'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { CATALOG, matchInstalled } = require('../src/catalog');

test('catalog: no duplicate repos', () => {
  const repos = CATALOG.map((e) => e.repo.toLowerCase());
  assert.deepEqual([...new Set(repos)].length, repos.length);
});

// Every fixture below is a Windows uninstall-registry DisplayName, so each call pins 'win32'.
// Without it the platform defaults to the host and the Windows-only catalog entries are
// filtered out before matching, which makes these assertions vacuous anywhere else.
test('catalog: generic names stay exact-anchored (no false positives)', () => {
  const rows = matchInstalled(
    [{ DisplayName: 'Bunch of Tools' }, { DisplayName: 'uvex Driver' }, { DisplayName: 'action runner' }, { DisplayName: 'pilot' }].map((e) => ({ ...e, DisplayVersion: '1' })),
    new Set(),
    'win32'
  );
  assert.deepEqual(rows, []);
});

const I = (...names) => names.map((DisplayName) => ({ DisplayName, DisplayVersion: '1.0' }));

test('matchInstalled: finds known apps by registry DisplayName', () => {
  const rows = matchInstalled(
    I('7-Zip 26.02 (x64 edition)', 'Notepad++ (64-bit x64)', 'Git version 2.47.0', 'Some Random App'),
    new Set(),
    'win32'
  );
  assert.deepEqual(rows.map((r) => r.repo).sort(), ['git-for-windows/git', 'ip7z/7zip', 'notepad-plus-plus/notepad-plus-plus']);
});

test('matchInstalled: marks already-tracked repos', () => {
  const rows = matchInstalled(I('7-Zip 26.02 (x64 edition)'), new Set(['ip7z/7zip']), 'win32');
  assert.equal(rows[0].tracked, true);
});

test('matchInstalled: Temurin maps per major version', () => {
  const rows = matchInstalled(I('Eclipse Temurin JRE with Hotspot 21.0.5+11 (x64)'), new Set(), 'win32');
  assert.deepEqual(rows.map((r) => r.repo), ['adoptium/temurin21-binaries']);
});

test('catalog: Windows-only entries are never offered on macOS or Linux', () => {
  const winOnly = I('ShareX', 'Notepad++ (64-bit x64)', 'PowerToys (Preview)');
  assert.ok(matchInstalled(winOnly, new Set(), 'win32').length > 0);
  assert.deepEqual(matchInstalled(winOnly, new Set(), 'darwin'), []);
  assert.deepEqual(matchInstalled(winOnly, new Set(), 'linux'), []);
});

test('catalog: an entry with no platforms field is offered everywhere', () => {
  const cross = I('OBS Studio');
  for (const p of ['win32', 'darwin', 'linux']) {
    assert.deepEqual(matchInstalled(cross, new Set(), p).map((r) => r.repo), ['obsproject/obs-studio'], p);
  }
});

test('catalog: every platforms field names only real platform keys', () => {
  const valid = new Set(['win32', 'darwin', 'linux']);
  for (const e of CATALOG) {
    if (!e.platforms) continue;
    assert.ok(Array.isArray(e.platforms) && e.platforms.length, e.name);
    for (const p of e.platforms) assert.ok(valid.has(p), `${e.name}: ${p}`);
  }
});

// --- Linux matching -----------------------------------------------------------
// A Linux inventory is thousands of short machine identifiers, not a hundred human
// names. These three cases are real: they came off an ordinary Debian desktop whose
// 2825 package names were run through the catalog.

test('catalog: Linux does not match a shared library for the application', () => {
  const rows = matchInstalled(I('libtesseract5', 'libtesseract-dev'), new Set(), 'linux');
  assert.deepEqual(rows, [], 'libtesseract5 is a library, not tesseract-ocr/tesseract');
});

test('catalog: Linux does not match an unrelated package that shares a name', () => {
  // "orca" on Linux is the GNOME screen reader; the catalog entry is stablyai/orca.
  const rows = matchInstalled(I('orca'), new Set(), 'linux');
  assert.deepEqual(rows, []);
});

test('catalog: Linux matches the real package name, which the display regex misses', () => {
  // The deb is "7zip"; the Windows DisplayName pattern is /^7-Zip/i and never matches it.
  const rows = matchInstalled(I('7zip'), new Set(), 'linux');
  assert.deepEqual(rows.map((r) => r.repo), ['ip7z/7zip']);
});

test('catalog: Linux matches flatpak and snap human names as well as package names', () => {
  assert.deepEqual(matchInstalled(I('obs-studio'), new Set(), 'linux').map((r) => r.repo), ['obsproject/obs-studio']);
  assert.deepEqual(matchInstalled(I('OBS Studio'), new Set(), 'linux').map((r) => r.repo), ['obsproject/obs-studio']);
});

test('catalog: an entry with no linux identifiers is not offered on Linux at all', () => {
  const noIds = CATALOG.filter((e) => !e.linux && (!e.platforms || e.platforms.includes('linux')));
  assert.ok(noIds.length, 'fixture assumes some entries are still unannotated');
  // Feed every such entry its own name and confirm none of them produce a row.
  const rows = matchInstalled(I(...noIds.map((e) => e.name)), new Set(), 'linux');
  assert.deepEqual(rows, []);
});

test('catalog: every linux identifier list is a non-empty array of non-empty strings', () => {
  for (const e of CATALOG) {
    if (!e.linux) continue;
    assert.ok(Array.isArray(e.linux) && e.linux.length, e.name);
    for (const id of e.linux) assert.ok(typeof id === 'string' && id.trim(), `${e.name}: ${id}`);
  }
});

test('catalog: Windows and macOS still use the display-name regex', () => {
  assert.deepEqual(matchInstalled(I('7-Zip 26.02 (x64 edition)'), new Set(), 'win32').map((r) => r.repo), ['ip7z/7zip']);
  assert.deepEqual(matchInstalled(I('OBS Studio'), new Set(), 'darwin').map((r) => r.repo), ['obsproject/obs-studio']);
});

test('catalog: p7zip-full is not treated as 7-Zip', () => {
  // A separate POSIX fork frozen at 16.02, and a transitional stub in current Debian.
  // Matching it to ip7z/7zip (26.x) would report an update against a version line that
  // is not the installed project's, and the row could never clear.
  assert.deepEqual(matchInstalled(I('p7zip-full'), new Set(), 'linux'), []);
  assert.deepEqual(matchInstalled(I('7zip'), new Set(), 'linux').map((r) => r.repo), ['ip7z/7zip']);
});

test('catalog: no linux identifier is claimed by two different repos', () => {
  // Exact matching means a shared identifier silently offers the user two different
  // projects for one installed package.
  const owner = new Map();
  for (const e of CATALOG) {
    for (const id of e.linux || []) {
      const key = id.toLowerCase();
      const prev = owner.get(key);
      assert.ok(!prev || prev === e.repo, `"${id}" claimed by both ${prev} and ${e.repo}`);
      owner.set(key, e.repo);
    }
  }
});

// Names exactly as Windows lists them, hidden parts included (their versions are internal numbers).
test('Scan this PC finds each installed .NET version, and nothing that only looks like one', () => {
  const C = require('../src/catalog');
  const row = ([DisplayName, DisplayVersion]) => ({ DisplayName, DisplayVersion });
  const pc = [
    ['Microsoft Windows Desktop Runtime - 8.0.34 (x64)', '64.136.61676'],
    ['Microsoft Windows Desktop Runtime 10.0.16 (x64)', '10.0.16.50000'],
    ['Microsoft Windows Desktop Runtime - 10.0.11 (x64)', '80.44.56884'],
    ['Microsoft ASP.NET Core 9.0.23 - Shared Framework (x64)', '9.0.23.26523'],
    ['Microsoft ASP.NET Core Runtime - 10.0.11 (x64)', '80.44.56884'],
    ['Microsoft .NET SDK 10.0.303 (x64)', '10.3.326.37803'],
    ['Microsoft .NET SDK 8.0.428 (x64)', '8.4.2826.52802'],
    // None of these is a runtime or an SDK.
    ['Microsoft ASP.NET Core 8.0.34 Targeting Pack (x64)', '8.0.34.26523'],
    ['Microsoft ASP.NET Core Targeting Pack - 11.0.1 (x64)', '88.4.63224'],
    ['Microsoft ASP.NET Core 11.0.0-rc.1.24452.1 Targeting Pack (x64)', '11.0.0.24452'],
    ['Microsoft .NET Toolset 11.0.101 (x64)', '44.4.63224'],
    ['Microsoft .NET Runtime - 11.0.1 (x64)', '88.4.63224'],
    ['Microsoft.NET.Sdk.iOS.Manifest-9.0.100 (x64)', '18.0.9617'],
    // Not in the list, and a 32-bit one, which the row would not update.
    ['Microsoft Windows Desktop Runtime - 6.0.36 (x64)', '48.144.23186'],
    ['Microsoft Windows Desktop Runtime - 9.0.23 (x86)', '72.92.52810'],
    ['Microsoft .NET SDK 9.0.321 (x86) from Visual Studio', '9.3.2126.52810'],
  ].map(row);
  const found = Object.fromEntries(C.scanInstalled(pc, 'win32').map((h) => [h.name, h.version]));
  assert.deepEqual(found, {
    '.NET Desktop Runtime 8': '8.0.34',
    '.NET Desktop Runtime 10': '10.0.16',
    'ASP.NET Core Runtime 9': '9.0.23',
    'ASP.NET Core Runtime 10': '10.0.11',
    '.NET SDK 8': '8.0.428',
    '.NET SDK 10': '10.0.303',
  });
  assert.deepEqual(C.scanInstalled(pc, 'darwin'), []);
});

test('every .NET runtime and SDK row is one the scan can find by the name Windows gives it', () => {
  const C = require('../src/catalog');
  const rows = C.builtinApps().filter((a) => /DotNet\.(DesktopRuntime|AspNetCore|SDK)\./.test(a.winget || ''));
  assert.equal(rows.length, 12);
  for (const a of rows) {
    const [, major] = /(\d+)$/.exec(a.winget);
    const name = `${a.detect.win32.replace(/\d+$/, '')}${major}.0.7 (x64)`;
    assert.deepEqual(C.scanInstalled([{ DisplayName: name, DisplayVersion: '1.2.3' }], 'win32').map((h) => [h.id, h.version]), [[a.id, `${major}.0.7`]], name);
  }
});

// Every way Windows has written it, from 2005 to today, with the hidden parts beside them.
const VC_PC = [
  ['Microsoft Visual C++ 2005 Redistributable', '8.0.61001', 'VC++ 2005 Redistributable (x86)'],
  ['Microsoft Visual C++ 2005 Redistributable (x64)', '8.0.61000', 'VC++ 2005 Redistributable (x64)'],
  ['Microsoft Visual C++ 2008 Redistributable - x86 9.0.30729.17', '9.0.30729'],
  ['Microsoft Visual C++ 2008 Redistributable - x86 9.0.30729.6161', '9.0.30729.6161', 'VC++ 2008 Redistributable (x86)'],
  ['Microsoft Visual C++ 2010  x64 Redistributable - 10.0.40219', '10.0.40219', 'VC++ 2010 Redistributable (x64)'],
  ['Microsoft Visual C++ 2012 Redistributable (x64) - 11.0.61030', '11.0.61030.0', 'VC++ 2012 Redistributable (x64)'],
  ['Microsoft Visual C++ 2012 x86 Minimum Runtime - 11.0.61030', '11.0.61030'],
  ['Microsoft Visual C++ 2015-2019 Redistributable (x86) - 14.29.30133', '14.29.30133.0', 'VC++ 2015+ Redistributable (x86)'],
  ['Microsoft Visual C++ 2017 Redistributable (x64) - 14.16.27033', '14.16.27033.0'],
  ['Microsoft Visual C++ v14 Redistributable (x64) - 14.51.36247', '14.51.36247.0', 'VC++ 2015+ Redistributable (x64)'],
  ['Microsoft Visual C++ 2022 X64 Debug Runtime - 14.60.35719', '14.60.35719'],
  ['Microsoft Visual C++ 2022 Redistributable (Arm64) - 14.44.35211', '14.44.35211.0', 'VC++ 2015+ Redistributable (arm64)'],
];

test('Scan this PC finds each VC++ Redistributable by year and processor type', () => {
  const C = require('../src/catalog');
  const found = C.scanInstalled(VC_PC.map(([DisplayName, DisplayVersion]) => ({ DisplayName, DisplayVersion })), 'win32');
  const want = Object.fromEntries(VC_PC.filter((r) => r[2]).map(([, version, name]) => [name, version]));
  assert.deepEqual(Object.fromEntries(found.map((h) => [h.name, h.version])), want);
});

test('the list shows the same versions as the scan for VC++ and .NET rows, and none for one that is not there', async (t) => {
  const C = require('../src/catalog');
  const detect = require('../src/detect');
  const platform = require('../src/platform');
  const real = platform.installedApps;
  t.after(() => { platform.installedApps = real; detect.clearCache(); });
  platform.installedApps = async () => [...VC_PC, ['Microsoft Windows Desktop Runtime - 9.0.23 (x86)', '72.92.52810']].map(([name, version]) => ({ name, version, flavor: 'exe' }));
  detect.clearCache();
  const want = Object.fromEntries(VC_PC.filter((r) => r[2]).map(([, version, name]) => [name, version]));
  const rows = C.builtinApps().filter((a) => C.isRuntimeLine(a.detect && a.detect.win32));
  assert.equal(rows.length, 13 + 12);
  for (const a of rows) assert.equal(await detect.installedVersion(a.detect.win32), want[a.name] || null, a.name);
});
