'use strict';

// A portable app that is an Electron app ships resources/app.asar. Inside Electron, `fs`
// treats that name as an archive, so unpacking one failed with ENOENT on chmod (Bedrock
// Panel 1.0.2-beta.1, win-x64.zip). Plain Node has no asar patch, so this runs the real
// install inside the Electron binary (as Node), where the patch is on. And the asset choice
// for the same release: an added zip must not take over from the portable exe.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const AdmZip = require('adm-zip');
const core = require('../src/core');
const sources = require('../src/sources');

let electron = null;
try {
  electron = require('electron'); // under Node this is the path to the binary
} catch {}

const SRC = path.join(__dirname, '..', 'src');
const SCRIPT = `
const [src, archive, dest] = process.argv.slice(1);
const install = require(src + '/install');
const prev = [require('path').join('resources', 'app.asar'), 'App.exe'];
(async () => {
  await install.installPortable(archive, { dir: dest });
  const files = await install.installPortable(archive, { dir: dest }, prev); // over an installed copy
  process.stdout.write('RESULT ' + JSON.stringify(files.map((f) => f.split(require('path').sep).join('/')).sort()));
})().catch((e) => { process.stdout.write('FAIL ' + e.stack); process.exitCode = 1; });
`;

async function makeArchive(file) {
  if (file.endsWith('.zip')) {
    const zip = new AdmZip();
    zip.addFile('App.exe', Buffer.from('MZ'));
    zip.addFile('resources/app.asar', Buffer.from('not a real asar'));
    fs.writeFileSync(file, zip.toBuffer());
    return;
  }
  const seven = await require('7z-wasm')({ print() {}, printErr() {} });
  seven.FS.mkdir('/s');
  seven.FS.mkdir('/s/resources');
  seven.FS.writeFile('/s/App.exe', 'MZ');
  seven.FS.writeFile('/s/resources/app.asar', 'not a real asar');
  seven.FS.chdir('/s');
  seven.callMain(['a', '/a.7z', '.']);
  fs.writeFileSync(file, seven.FS.readFile('/a.7z'));
}

for (const ext of ['zip', '7z']) {
  test(`inside Electron, a ${ext} holding app.asar installs and updates`, { skip: !electron || !fs.existsSync(electron) }, async () => {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'gu-asar-'));
    try {
      const archive = path.join(work, `app.${ext}`);
      await makeArchive(archive);
      const r = spawnSync(electron, ['-e', SCRIPT, SRC, archive, path.join(work, 'portable', 'App')], {
        encoding: 'utf8',
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', APPDATA: work, LOCALAPPDATA: work, HOME: work, XDG_CONFIG_HOME: work, XDG_DATA_HOME: work },
        timeout: 60000,
      });
      assert.match(r.stdout, /RESULT \["App\.exe","resources\/app\.asar"\]/, r.stdout + r.stderr);
    } finally {
      // original-fs is not available here, and plain Node needs no help with the name.
      fs.rmSync(work, { recursive: true, force: true });
    }
  });
}

const A = (names) => names.map((name) => ({ name, size: 1, browser_download_url: `https://files.example/${name}` }));
const BEDROCK = A([
  'bedrock-panel-mac-arm64.dmg',
  'bedrock-panel-portable.exe',
  'bedrock-panel-setup.exe',
  'bedrock-panel-setup.exe.blockmap',
  'bedrock-panel-win-x64.zip',
  'bedrock-panel-linux-x86_64.AppImage',
  'latest.yml',
]);
const entry = { owner: 'TeeJS', repo: 'bedrock-panel', type: 'portable' };
const pick = (host, rel = { tag_name: 'v1.0.2', assets: BEDROCK }, e = entry) =>
  sources.selectAsset(e, rel, { platform: 'win32', arch: 'x64', ...host }).name;

test('an installed app stays on the file it was installed from', () => {
  assert.equal(pick({ previousAsset: 'bedrock-panel-portable.exe' }), 'bedrock-panel-portable.exe');
  assert.equal(pick({ previousAsset: 'bedrock-panel-win-x64.zip' }), 'bedrock-panel-win-x64.zip');
});

test('first install: the file named portable beats a plain zip of the app', () => {
  assert.equal(pick({}), 'bedrock-panel-portable.exe');
});

test('a previous file the release no longer has, or one for another type, is ignored', () => {
  assert.equal(pick({ previousAsset: 'gone.zip' }), 'bedrock-panel-portable.exe');
  assert.equal(pick({ previousAsset: 'bedrock-panel-mac-arm64.dmg' }), 'bedrock-panel-portable.exe');
});

test('a saved choice still wins over the previous file', () => {
  const chosen = { ...entry, asset: 'bedrock-panel-win-x64.zip' };
  assert.equal(pick({ previousAsset: 'bedrock-panel-portable.exe' }, undefined, chosen), 'bedrock-panel-win-x64.zip');
});

test('a portable file for another processor is not preferred for its name', () => {
  const names = A(['App-x86-portable.exe', 'App-x64.zip']);
  assert.equal(core.pickAsset(names, 'portable', 'x64', null, 'win32').name, 'App-x64.zip');
  const arm = A(['App-portable.exe', 'App-arm64.zip']);
  assert.equal(core.pickAsset(arm, 'portable', 'arm64', null, 'win32').name, 'App-arm64.zip');
});

test('a self-extractor called portable gets no preference: placed as-is it is not an app', () => {
  const names = A(['PortableGit-2.56.1-64-bit.7z.exe', 'MinGit-2.56.1-32-bit.zip']);
  assert.equal(core.pickAsset(names, 'portable', 'x64', null, 'win32').name, 'MinGit-2.56.1-32-bit.zip');
});
