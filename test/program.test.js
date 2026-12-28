'use strict';

// Command-line programs that git-updater puts in place itself (src/program.js): Google's
// Antigravity CLI and Agent Room. The home folder is a temporary one, nothing is downloaded,
// and the "programs" are text files whose answers are scripted.

const { test } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const AdmZip = require('adm-zip');

const catalog = require('../src/catalog');
const detect = require('../src/detect');
const elevate = require('../src/elevate');
const github = require('../src/github');
const program = require('../src/program');
const runner = require('../src/runner');
const sources = require('../src/sources');

const WIN = process.platform === 'win32';
const windowsOnly = WIN ? false : 'Agent Room is a Windows program';
const ROOM = { owner: 'TeeJS', repo: 'agent-room-hosted', type: 'installer' };
const AGY = { owner: 'google-antigravity', repo: 'antigravity-cli', type: 'installer' };
const AGY_FILES = ['linux_arm64.tar.gz', 'linux_x64.tar.gz', 'mac_arm64.tar.gz', 'mac_x64.tar.gz', 'windows_arm64.zip', 'windows_x64.zip'].map((n) => `agy_cli_${n}`);
const asset = (name) => ({ name, browser_download_url: `https://example.invalid/${name}` });

test('only an Installer row from the listed source is a command-line program', () => {
  assert.strictEqual(program.specFor(ROOM, 'win32').command, 'agent-room');
  assert.strictEqual(program.specFor({ ...ROOM, owner: 'teejs', repo: 'Agent-Room-Hosted' }, 'win32').command, 'agent-room');
  assert.strictEqual(program.specFor(ROOM, 'linux'), null, 'Agent Room is for Windows only');
  for (const p of ['win32', 'darwin', 'linux']) assert.strictEqual(program.specFor(AGY, p).command, 'agy');
  assert.strictEqual(program.specFor({ ...AGY, type: 'portable' }, 'win32'), null, 'Portable works as it always did');
  assert.strictEqual(program.specFor({ ...ROOM, owner: 'someone' }, 'win32'), null);
  assert.strictEqual(program.specFor({ source: { type: 'gitlab', owner: 'TeeJS', repo: 'agent-room-hosted' }, type: 'installer' }, 'win32'), null);
});

test('the Antigravity CLI is offered as Installer everywhere, and as Portable on Windows and Linux', () => {
  const rel = { tag_name: '1.6.4', assets: AGY_FILES.map(asset) };
  const pick = (type, platform, arch) => sources.selectAsset({ ...AGY, type }, rel, { platform, arch }).name;
  for (const [platform, word, ext] of [['win32', 'windows', 'zip'], ['darwin', 'mac', 'tar.gz'], ['linux', 'linux', 'tar.gz']]) {
    for (const arch of ['x64', 'arm64']) assert.strictEqual(pick('installer', platform, arch), `agy_cli_${word}_${arch}.${ext}`);
  }
  assert.strictEqual(pick('portable', 'win32', 'x64'), 'agy_cli_windows_x64.zip');
  assert.throws(() => pick('portable', 'darwin', 'arm64'));
  assert.throws(() => pick('installer', 'win32', 'ia32'), /no agy_cli_windows_ia32\.zip in this release/);
  const app = catalog.appById('googleantigravitycli');
  assert.strictEqual(app.only, undefined);
  for (const p of ['win32', 'darwin', 'linux']) assert.deepStrictEqual(catalog.sourcesFor(app, p).map((s) => s.type), ['github']);
});

test('an Installer row for the CLI is not switched to Portable by a check', () => {
  const rel = { assets: AGY_FILES.map(asset) };
  const repo = { ...AGY };
  assert.strictEqual(runner.retypeIfUnavailable(repo, rel, os.tmpdir(), 'win32'), null);
  assert.strictEqual(repo.type, 'installer');
});

// A program file here is the text "program <version>"; `answers` can override what it does.
async function withHome(fn) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gu-program-'));
  const env = {};
  for (const k of ['USERPROFILE', 'HOME', 'LOCALAPPDATA']) env[k] = process.env[k];
  process.env.USERPROFILE = home;
  process.env.HOME = home;
  process.env.LOCALAPPDATA = path.join(home, 'AppData', 'Local');
  const world = { home, ran: [], opened: [], closedCheck: 0, latest: '0.22.1', files: {}, digest: true, answers: {} };
  const real = [[github, { ...github }], [detect, { ...detect }], [program, { ...program }]];
  program.start = async (file, args) => {
    const text = fs.readFileSync(file, 'utf8');
    world.ran.push(`${path.basename(file)} ${args.join(' ')}`);
    const scripted = world.answers[args.join(' ')];
    if (scripted) return scripted(file, text);
    return { code: 0, out: text.replace(/^program/, 'Agent Room') };
  };
  Object.assign(github, {
    getLatestRelease: async () => ({
      tag_name: `v${world.latest}`,
      assets: Object.entries(world.files).map(([name, body]) => ({ ...asset(name), ...(world.digest ? { digest: `sha256:${crypto.createHash('sha256').update(body).digest('hex')}` } : {}) })),
    }),
    downloadAsset: async (url, file) => fs.writeFileSync(file, world.files[path.basename(file)]),
    fetchChecksumFromRelease: async () => null,
  });
  Object.assign(detect, { clearCache: () => {}, isRunning: async () => { world.closedCheck++; return true; }, installedVersion: async () => null, installedFlavor: async () => null, installedCopies: async () => [] });
  world.run = async (entry, opts = {}) =>
    (await runner.run({ portableRoot: '', repos: [{ ...entry }] }, { statePath: path.join(home, 'state.json'), openFile: (f) => world.opened.push(f), isSigned: async () => true, ...opts })).results[0];
  world.read = (...p) => fs.readFileSync(path.join(home, ...p), 'utf8');
  world.write = (body, ...p) => {
    const f = path.join(home, ...p);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, body);
  };
  try {
    await fn(world);
  } finally {
    for (const [mod, was] of real) Object.assign(mod, was);
    for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    fs.rmSync(home, { recursive: true, force: true });
  }
}

const BIN = ['.agent-room', 'bin', 'agent-room.exe'];
const withRoom = (fn) => withHome(async (w) => {
  w.files = { 'agent-room.exe': 'program 0.22.1 (compiled)' };
  w.write('program 0.22.0 (compiled)', ...BIN);
  await fn(w);
});

test('Agent Room: an update replaces the program, keeps the old one, and opens no window', { skip: windowsOnly }, async () => {
  await withRoom(async (w) => {
    const before = await w.run(ROOM, { mode: 'check' });
    assert.deepStrictEqual([before.status, before.from, before.to], ['updated', '0.22.0', '0.22.1']);
    const r = await w.run(ROOM);
    assert.strictEqual(r.status, 'updated', r.reason);
    assert.strictEqual(r.lastAction, 'updated');
    assert.strictEqual(w.read(...BIN), 'program 0.22.1 (compiled)');
    const kept = fs.readdirSync(path.join(w.home, '.agent-room', 'bin-backups'));
    assert.strictEqual(kept.length, 1);
    assert.match(kept[0], /^agent-room\.exe\.\d{8}-\d{6}$/);
    assert.strictEqual(w.read('.agent-room', 'bin-backups', kept[0]), 'program 0.22.0 (compiled)');
    assert.deepStrictEqual(fs.readdirSync(path.join(w.home, '.agent-room', 'bin')), ['agent-room.exe']);
    assert.deepStrictEqual(w.opened, []);
    assert.strictEqual(w.closedCheck, 0, 'a running agent-room does not block it');
    assert.strictEqual((await w.run(ROOM, { mode: 'check' })).status, 'current');
  });
});

test('Agent Room: a copy that is running is replaced, and carries on', { skip: windowsOnly }, async () => {
  await withRoom(async (w) => {
    const file = path.join(w.home, ...BIN);
    fs.copyFileSync(process.execPath, file);
    w.answers.version = (f, text) => ({ code: 0, out: text.startsWith('program') ? 'Agent Room 0.22.1 (compiled)' : 'Agent Room 0.22.0 (compiled)' });
    const child = require('child_process').spawn(file, ['-e', 'setInterval(() => {}, 1000); console.log("up")'], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    const ended = new Promise((resolve) => child.on('exit', resolve));
    try {
      await new Promise((resolve) => child.stdout.once('data', resolve));
      const r = await w.run(ROOM);
      assert.strictEqual(r.status, 'updated', r.reason);
      assert.strictEqual(w.read(...BIN), 'program 0.22.1 (compiled)');
      assert.strictEqual(child.exitCode, null, 'the running copy was not stopped');
    } finally {
      child.kill();
      await ended;
    }
  });
});

test('Agent Room: a scheduled run updates it too, and an update made elsewhere shows as up to date', { skip: windowsOnly }, async () => {
  await withRoom(async (w) => {
    assert.strictEqual((await w.run(ROOM, { unattended: true })).status, 'updated');
    w.write('program 0.23.0 (compiled)', ...BIN);
    const r = await w.run(ROOM, { mode: 'check' });
    assert.deepStrictEqual([r.status, r.from], ['current', '0.23.0']);
  });
});

test('Agent Room: a bad signature, a missing checksum or a program that does not start changes nothing', { skip: windowsOnly }, async () => {
  await withRoom(async (w) => {
    const untouched = (r, why) => {
      assert.strictEqual(r.status, 'failed');
      assert.match(r.reason, why);
      assert.strictEqual(w.read(...BIN), 'program 0.22.0 (compiled)');
    };
    untouched(await w.run(ROOM, { isSigned: async () => false }), /no valid publisher signature/);
    w.digest = false;
    untouched(await w.run(ROOM), /no checksum is published/);
    w.digest = true;
    w.answers.version = (_f, text) => (/0\.22\.1/.test(text) ? { code: 3, out: 'boom' } : { code: 0, out: 'Agent Room 0.22.0 (compiled)' });
    untouched(await w.run(ROOM), /did not start/);
  });
});

test('Agent Room: where the signature cannot be asked, a matching checksum is enough', { skip: windowsOnly }, async () => {
  await withRoom(async (w) => {
    assert.strictEqual((await w.run(ROOM, { isSigned: async () => null })).status, 'updated');
  });
});

test('a program removed by hand reads as not installed, whatever was recorded', { skip: windowsOnly }, async () => {
  await withRoom(async (w) => {
    await w.run(ROOM);
    fs.rmSync(path.join(w.home, ...BIN));
    const r = await w.run(ROOM, { mode: 'check' });
    assert.deepStrictEqual([r.status, r.from || null], ['updated', null]);
  });
});

// The CLI's archive for this computer, holding one program. Built here so Windows gets a zip
// and the others get the tarball the release really carries.
function agyArchive(text) {
  const name = program.specFor(AGY).asset(process.platform, process.arch);
  if (WIN) {
    const zip = new AdmZip();
    zip.addFile('antigravity.exe', Buffer.from(text));
    return { [name]: zip.toBuffer() };
  }
  const body = Buffer.from(text);
  const head = Buffer.alloc(512);
  head.write('antigravity', 0);
  head.write('0000644\0', 100);
  head.write('0000000\0', 108);
  head.write('0000000\0', 116);
  head.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124);
  head.write('00000000000\0', 136);
  head.write('        ', 148);
  head.write('0', 156);
  head.write('ustar\0' + '00', 257);
  head.write(`${[...head].reduce((a, b) => a + b, 0).toString(8).padStart(6, '0')}\0 `, 148);
  const padded = Buffer.concat([body, Buffer.alloc((512 - (body.length % 512)) % 512)]);
  return { [name]: require('zlib').gzipSync(Buffer.concat([head, padded, Buffer.alloc(1024)])) };
}

test('Antigravity CLI: installed in its own folder, then its own setup runs', async () => {
  await withHome(async (w) => {
    w.latest = '1.6.4';
    w.files = agyArchive('program 1.6.4');
    w.answers['--version'] = (_f, text) => ({ code: 0, out: text.replace('program ', '') });
    const file = program.fileOf(program.specFor(AGY));
    assert.ok(file.startsWith(w.home), 'the test never touches the real home folder');
    const first = await w.run(AGY);
    assert.deepStrictEqual([first.status, first.lastAction], ['updated', 'installed'], first.reason);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), 'program 1.6.4');
    if (!WIN) assert.ok(fs.statSync(file).mode & 0o100, 'it can be run');
    assert.strictEqual(w.ran.at(-1), `${path.basename(file)} install`);

    w.latest = '1.6.5';
    w.files = agyArchive('program 1.6.5');
    const next = await w.run(AGY);
    assert.deepStrictEqual([next.status, next.from, next.to], ['updated', '1.6.4', '1.6.5'], next.reason);
    assert.deepStrictEqual(fs.readdirSync(path.dirname(file)), [path.basename(file)], 'nothing is left beside it');
  });
});

test('Antigravity CLI: when its own setup fails, the previous version is put back', async () => {
  await withHome(async (w) => {
    w.latest = '1.6.5';
    w.files = agyArchive('program 1.6.5');
    w.answers['--version'] = (_f, text) => ({ code: 0, out: text.replace('program ', '') });
    w.answers.install = () => ({ code: 7, out: 'no' });
    const file = program.fileOf(program.specFor(AGY));
    const fresh = await w.run(AGY);
    assert.match(fresh.reason, /own setup step failed \(exit 7\)$/);
    assert.ok(!fs.existsSync(file), 'a failed first install leaves nothing behind');
    fs.writeFileSync(file, 'program 1.6.4');
    const r = await w.run(AGY);
    assert.match(r.reason, /The previous version was put back/);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), 'program 1.6.4');
    assert.deepStrictEqual(fs.readdirSync(path.dirname(file)), [path.basename(file)]);
  });
});

test('the signature question: yes, no, and no helper to ask', { skip: windowsOnly }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gu-signed-'));
  try {
    const file = path.join(dir, 'x.exe');
    fs.writeFileSync(file, 'MZ');
    const { EventEmitter } = require('events');
    const answering = (code) => () => {
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      setImmediate(() => { child.stdout.emit('data', `git-updater-helper-results 1\n0 ${code}\n`); child.emit('close', 0); });
      return child;
    };
    const ask = (code) => elevate.isSigned(file, { helperPath: 'helper.exe', stageBase: dir, spawn: answering(code) });
    assert.strictEqual(await ask(0), true);
    assert.strictEqual(await ask(64007), false);
    assert.strictEqual(await elevate.isSigned(file, { helperPath: null, stageBase: dir }), null);
    assert.deepStrictEqual(fs.readdirSync(dir), ['x.exe']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a Mac with no terminal startup file gets a .zshrc for the setup command to write to', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gu-shell-'));
  const rc = path.join(home, '.zshrc');
  const has = () => fs.existsSync(rc);
  try {
    // Like `agy install`: it writes only to a file that exists.
    const setup = async () => { if (has()) fs.appendFileSync(rc, 'export PATH\n'); return 'done'; };
    assert.equal(await program.withShellFile(setup, { platform: 'darwin', home }), 'done');
    assert.equal(fs.readFileSync(rc, 'utf8'), 'export PATH\n');

    // One that is there already is left to the setup command, and never removed.
    fs.writeFileSync(rc, '');
    await program.withShellFile(async () => {}, { platform: 'darwin', home });
    assert.ok(has(), 'the user\'s own empty file stays');
    fs.rmSync(rc);

    // Nothing written, or a failed setup: the file does not stay behind.
    await program.withShellFile(async () => assert.ok(has()), { platform: 'darwin', home });
    assert.equal(has(), false);
    await assert.rejects(program.withShellFile(async () => { throw new Error('no'); }, { platform: 'darwin', home }), /no/);
    assert.equal(has(), false);

    // Not needed with a .zprofile, nor on the other systems.
    for (const platform of ['win32', 'linux']) await program.withShellFile(async () => assert.equal(has(), false), { platform, home });
    fs.writeFileSync(path.join(home, '.zprofile'), '');
    await program.withShellFile(async () => assert.equal(has(), false), { platform: 'darwin', home });
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
