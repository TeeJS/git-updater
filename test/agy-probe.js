'use strict';
// TEMPORARY probe, run only on GitHub's throwaway machines: what does `agy install` change, how
// does agy report its version, and does it replace itself? Removed before the pull request.
const { spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

if (!process.env.GITHUB_ACTIONS) throw new Error('only runs on a GitHub machine');
const win = process.platform === 'win32';
const mac = process.platform === 'darwin';
const HOME = os.homedir();
const TMP = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP, 'agy-'));
const TARGET = win ? path.join(process.env.LOCALAPPDATA, 'agy', 'bin') : path.join(HOME, '.local', 'bin');
const EXE = win ? 'agy.exe' : 'agy';
const OFF = { ...process.env, AGY_CLI_DISABLE_AUTO_UPDATE: 'true' };
const say = (t) => console.log(`\n##### ${t}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (f) => { try { return crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex').slice(0, 16); } catch (e) { return e.code; } };
function run(exe, args, env = process.env, timeout = 40000) {
  const r = spawnSync(exe, args, { env, timeout, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  console.log(`$ ${path.basename(exe)} ${args.join(' ')} -> exit ${r.status}${r.error ? ` ${r.error.code}` : ''}`);
  for (const s of [r.stdout, r.stderr]) if (s && s.trim()) console.log(s.trim().slice(0, 3500));
  return r;
}
async function get(version) {
  const name = `agy_cli_${win ? 'windows' : mac ? 'mac' : 'linux'}_${process.arch}.${win ? 'zip' : 'tar.gz'}`;
  const res = await fetch(`https://github.com/google-antigravity/antigravity-cli/releases/download/${version}/${name}`);
  if (!res.ok) throw new Error(`${name} ${version}: HTTP ${res.status}`);
  const file = path.join(TMP, `${version}-${name}`);
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  const dir = path.join(TMP, version);
  fs.mkdirSync(dir);
  run(win ? 'C:\\Windows\\System32\\tar.exe' : 'tar', ['-xf', file, '-C', dir]);
  const files = fs.readdirSync(dir, { recursive: true });
  console.log(version, name, files.map((f) => `${f} (${fs.statSync(path.join(dir, f)).size})`));
  const program = files.find((f) => /^(agy|antigravity)(\.exe)?$/i.test(path.basename(f)));
  return path.join(dir, program);
}
const SKIP = new Set(['work', 'runners', 'actions-runner', '.rustup', '.cargo', 'Temp', 'node_modules', '.nvm', 'Caches', 'INetCache', 'WebCache']);
function snapshot() {
  const files = new Map();
  (function walk(dir, depth) {
    let list;
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      if (SKIP.has(e.name)) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (depth < 6) walk(p, depth + 1); continue; }
      try { const s = fs.statSync(p); files.set(p, `${s.size}:${s.mtimeMs}`); } catch {}
    }
  })(HOME, 0);
  const rc = new Map();
  for (const n of ['.bashrc', '.bash_profile', '.profile', '.zshrc', '.zprofile', '.zshenv', '.config/fish/config.fish', 'Documents/PowerShell/Microsoft.PowerShell_profile.ps1', 'Documents/PowerShell/profile.ps1', 'Documents/WindowsPowerShell/Microsoft.PowerShell_profile.ps1', 'Documents/WindowsPowerShell/profile.ps1']) {
    try { rc.set(n, fs.readFileSync(path.join(HOME, n), 'utf8')); } catch {}
  }
  let reg = [];
  let envKey = '';
  if (win) {
    const f = path.join(TMP, `hkcu-${Date.now()}.reg`);
    spawnSync('reg', ['export', 'HKCU', f, '/y']);
    let key = '';
    for (const l of fs.readFileSync(f, 'utf16le').split(/\r?\n/)) { if (l.startsWith('[')) key = l; reg.push(l.startsWith('[') ? l : `${key} ${l}`); }
    envKey = spawnSync('reg', ['query', 'HKCU\\Environment'], { encoding: 'utf8' }).stdout;
  }
  return { files, rc, reg, envKey };
}
function diff(a, b) {
  for (const [p, v] of b.files) if (a.files.get(p) !== v) console.log(`  ${a.files.has(p) ? 'changed' : 'new    '} ${p}`);
  for (const p of a.files.keys()) if (!b.files.has(p)) console.log(`  removed ${p}`);
  for (const [n, t] of b.rc) {
    if (a.rc.get(n) === t) continue;
    const had = new Set((a.rc.get(n) || '').split('\n'));
    console.log(`  ${n}, added lines:`, t.split('\n').filter((l) => !had.has(l)));
    const has = new Set(t.split('\n'));
    console.log(`  ${n}, removed lines:`, (a.rc.get(n) || '').split('\n').filter((l) => !has.has(l)));
  }
  if (win) {
    const had = new Set(a.reg);
    const added = b.reg.filter((l) => l.trim() && !had.has(l));
    console.log('  HKCU added or changed:', added.slice(0, 40).map((l) => l.slice(0, 260)));
    if (a.envKey !== b.envKey) console.log('  HKCU\\Environment before:', a.envKey, '\n  after:', b.envKey);
    else console.log('  HKCU\\Environment unchanged');
  }
}
function place(from, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const to = path.join(dir, EXE);
  fs.copyFileSync(from, to);
  if (!win) fs.chmodSync(to, 0o755);
  return to;
}
async function selfUpdate(label, from, dir) {
  say(`does ${label} replace itself? (${dir})`);
  fs.rmSync(path.join(HOME, '.gemini', 'antigravity-cli', 'last_check.timestamp'), { force: true });
  const exe = place(from, dir);
  const before = sha(exe);
  run(exe, ['--version']);
  await wait(15000);
  console.log('after --version alone:', before === sha(exe) ? 'same file' : 'REPLACED');
  run(exe, ['models'], process.env, 30000);
  const t = Date.now();
  while (Date.now() - t < 75000 && sha(exe) === before) await wait(3000);
  await wait(3000);
  console.log('after a real command:', before === sha(exe) ? 'same file' : `REPLACED after ${Math.round((Date.now() - t) / 1000)} s`);
  run(exe, ['--version'], OFF);
  console.log('folder:', fs.readdirSync(dir).filter((n) => /agy|antigravity/i.test(n)));
  try { console.log('update_status:', fs.readFileSync(path.join(HOME, '.gemini', 'antigravity-cli', 'updater', 'update_status.json'), 'utf8').slice(0, 600)); } catch (e) { console.log('update_status:', e.code); }
}
(async () => {
  say('download');
  const latest = await get('1.6.4');
  const older = await get('1.6.3');
  say('signature');
  if (win) run('pwsh', ['-NoProfile', '-Command', `Get-AuthenticodeSignature '${latest}' | Format-List Status,@{n='Signer';e={$_.SignerCertificate.Subject}}`]);
  if (mac) { run('codesign', ['-dv', '--verbose=2', latest]); run('spctl', ['-a', '-vv', '-t', 'install', latest]); }
  const exe = place(latest, TARGET);
  say('version and help');
  run(exe, ['--version'], OFF);
  run(exe, ['install', '--help'], OFF);
  await wait(3000);
  say('agy install, first run');
  let a = snapshot();
  await wait(1500);
  run(exe, ['install'], OFF);
  await wait(3000);
  let b = snapshot();
  diff(a, b);
  say('agy install, second run');
  a = b;
  run(exe, ['install'], OFF);
  await wait(3000);
  diff(a, snapshot());
  await selfUpdate('the installed copy', older, TARGET);
  await selfUpdate('a portable copy', older, path.join(TMP, 'portable', 'antigravity-cli'));
})().catch((e) => { console.error(e); process.exit(1); });
