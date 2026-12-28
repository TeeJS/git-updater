'use strict';
// TEMPORARY, run only on GitHub's throwaway machines: the REAL install of the command-line
// programs through git-updater's own runner. Removed before the pull request.
const assert = require('node:assert');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
if (!process.env.GITHUB_ACTIONS) throw new Error('only runs on a GitHub machine');
const program = require('../src/program');
const runner = require('../src/runner');
const { isSigned } = require('../src/elevate');

const win = process.platform === 'win32';
const mac = process.platform === 'darwin';
console.log('SHELL was', process.env.SHELL);
if (mac) process.env.SHELL = process.env.PROBE_SHELL || '/bin/zsh';
const tmp = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP, 'real-'));
const helperPath = path.join(__dirname, '..', 'helper', 'target', 'release', 'git-updater-helper.exe');
const signed = [];
const opts = {
  statePath: path.join(tmp, 'state.json'),
  openFile: (f) => { throw new Error(`a window was opened: ${f}`); },
  isSigned: async (f) => { const r = win ? await isSigned(f, { helperPath, stageBase: tmp }) : null; signed.push(r); return r; },
};
const run = async (entry, o = {}) => {
  const r = (await runner.run({ portableRoot: '', repos: [{ ...entry }] }, { ...opts, ...o })).results[0];
  console.log(o.mode || 'update', JSON.stringify(r));
  return r;
};
const rows = [{ owner: 'google-antigravity', repo: 'antigravity-cli', type: 'installer', older: '1.6.3' }];
if (win) rows.push({ owner: 'TeeJS', repo: 'agent-room-hosted', type: 'installer', older: 'v0.22.0' });

(async () => {
  for (const { older, ...entry } of rows) {
    const spec = program.specFor(entry);
    const file = program.fileOf(spec);
    console.log(`\n##### ${spec.name} -> ${file}`);
    assert.ok(!fs.existsSync(file));
    const first = await run(entry);
    assert.strictEqual(first.status, 'updated', first.reason);
    assert.strictEqual(await program.installedVersion(spec), first.to);
    assert.strictEqual((await run(entry, { mode: 'check' })).status, 'current');

    // A real older release in its place, then a real update over it WHILE IT IS RUNNING.
    const name = spec.asset(process.platform, process.arch);
    const res = await fetch(`https://github.com/${entry.owner}/${entry.repo}/releases/download/${older}/${name}`);
    assert.ok(res.ok, `older release: HTTP ${res.status}`);
    const work = fs.mkdtempSync(path.join(tmp, 'older-'));
    const got = path.join(work, name);
    fs.writeFileSync(got, Buffer.from(await res.arrayBuffer()));
    await program.installProgram(spec, got, work, {});
    const before = await run(entry, { mode: 'check' });
    assert.deepStrictEqual([before.status, before.from], ['updated', older.replace('v', '')]);
    const r = await run(entry, { unattended: true });
    assert.deepStrictEqual([r.status, r.lastAction], ['updated', 'updated'], r.reason);
    assert.strictEqual((await run(entry, { mode: 'check' })).status, 'current');
    console.log('folder:', fs.readdirSync(path.dirname(file)));
    if (spec.backups) console.log('backups:', fs.readdirSync(spec.backups()));
  }
  if (win) assert.ok(signed.length && signed.every((s) => s === true), `signatures: ${signed}`);

  for (const n of ['.zshrc', '.zprofile', '.zshenv', '.bashrc', '.bash_profile', '.profile']) {
    try { console.log('rc:', n, JSON.stringify(fs.readFileSync(path.join(os.homedir(), n), 'utf8').split('\n').filter((l) => /antigravity|\.local\/bin/i.test(l)))); } catch (e) { console.log('rc:', n, e.code); }
  }
  // Does a NEW terminal find `agy`?
  const seen = win
    ? spawnSync('reg', ['query', 'HKCU\\Environment', '/v', 'Path'], { encoding: 'utf8' }).stdout
    : spawnSync(process.platform === 'darwin' ? 'zsh' : 'bash', ['-lic', 'command -v agy'], { encoding: 'utf8', env: { HOME: os.homedir(), PATH: '/usr/bin:/bin', TERM: 'xterm' } }).stdout;
  console.log('terminal:', seen.trim());
  assert.match(seen, win ? /agy\\bin/i : /\.local\/bin\/agy/);
  console.log('\nALL REAL INSTALLS PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
