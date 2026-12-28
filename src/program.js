'use strict';

// Command-line programs that are "installed" by putting one file in a folder of their own.
//
// Neither has a setup program. Google's Antigravity CLI is one file its install script puts in
// a fixed folder before running `agy install`; Agent Room is one signed .exe its install.ps1
// copies into place. git-updater used to take agent-room.exe for a setup it did not recognise
// and open it: a terminal flashed by, and nothing was ever updated.
//
// So for the apps in this list, and no others, "Installer" means:
//   - download the one file for this computer, which must have a checksum that matches;
//   - start it once to ask its version, before the copy in use is touched;
//   - move the copy in use aside, put the new one in its place, run the app's own setup command;
//   - put the previous copy back if any of that fails.
//
// No operating system lists these programs as installed, so the version is asked of the program
// itself, every time. That also keeps the row right when the app has updated itself.
//
// A running program is not closed: Windows, macOS and Linux all let a running program's file be
// renamed, and what is running carries on from the old copy.

const childProcess = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const install = require('./install');
const { log } = require('./log');

const OS_WORD = { win32: 'windows', darwin: 'mac', linux: 'linux' };

//   source   where the app comes from; any row from that source set to Installer is this app
//   command  what the user types in a terminal
//   folder   { <platform>: () => the folder the app's own installer uses }. No entry: not offered there
//   asset    the exact name of the release file for a computer
//   member   the program's file name inside the archive (absent: the download is the program)
//   version  arguments that make it print its version
//   setup    arguments of the app's own setup command, run once the file is in place
//   shellFiles  true: the setup command adds the folder to the user's terminal startup files, but
//            only to files that already exist (see withShellFile)
//   signed   true: on Windows it must carry a valid publisher signature
//   backups  () => the folder the replaced copy is kept in (absent: removed once all went well)
const PROGRAMS = [
  {
    name: 'Google Antigravity CLI',
    source: { owner: 'google-antigravity', repo: 'antigravity-cli' },
    command: 'agy',
    folder: {
      win32: () => path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'agy', 'bin'),
      darwin: () => path.join(os.homedir(), '.local', 'bin'),
      linux: () => path.join(os.homedir(), '.local', 'bin'),
    },
    asset: (platform, arch) => `agy_cli_${OS_WORD[platform]}_${arch}.${platform === 'win32' ? 'zip' : 'tar.gz'}`,
    member: 'antigravity',
    version: ['--version'],
    setup: ['install'],
    shellFiles: true,
    signed: true,
  },
  {
    name: 'Agent Room',
    source: { owner: 'TeeJS', repo: 'agent-room-hosted' },
    command: 'agent-room',
    folder: { win32: () => path.join(os.homedir(), '.agent-room', 'bin') },
    asset: () => 'agent-room.exe',
    version: ['version'],
    signed: true,
    backups: () => path.join(os.homedir(), '.agent-room', 'bin-backups'),
  },
];

const lower = (s) => String(s || '').toLowerCase();

// The program a config entry stands for on this platform, or null for every ordinary app.
function specFor(entry, platform = process.platform) {
  if (!entry || entry.type !== 'installer') return null;
  if (entry.source && entry.source.type !== 'github') return null;
  const { owner, repo } = entry.source || entry;
  return PROGRAMS.find((p) => p.folder[platform] && lower(p.source.owner) === lower(owner) && lower(p.source.repo) === lower(repo)) || null;
}

const exeName = (name) => (process.platform === 'win32' ? `${name}.exe` : name);
const folderOf = (spec) => spec.folder[process.platform]();
const fileOf = (spec) => path.join(folderOf(spec), exeName(spec.command));

// The release file for a computer. Exact names only: a near miss here would be a program for
// another system, put where a working one was.
function pickAsset(spec, assets, platform, arch) {
  const want = spec.asset(platform, arch);
  const hit = (assets || []).find((a) => a && a.name === want);
  if (!hit) throw new Error(`no ${want} in this release`);
  return hit;
}

// Start a program and collect what it prints. Never through a shell, and with no window.
// -> { code, out }; code is null when it could not start or was stopped for taking too long.
function start(file, args, timeout) {
  return new Promise((resolve) => {
    const child = childProcess.execFile(file, args, { timeout, windowsHide: true, encoding: 'utf8', maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      const code = !err ? 0 : typeof err.code === 'number' ? err.code : null;
      resolve({ code, out: `${stdout || ''}\n${stderr || ''}`.trim() });
    });
    if (child.stdin) child.stdin.on('error', () => {}).end();
  });
}

// "1.6.4", or "Agent Room 0.22.1 (compiled)" -> the number. null when it did not say.
async function versionOf(spec, file) {
  const { code, out } = await module.exports.start(file, spec.version, 30000);
  const m = code === 0 ? /(?:^|\s)v?(\d+\.\d+\.\d+(?:-[0-9a-z.-]+)?)(?=\s|$)/i.exec(out) : null;
  return m ? m[1] : null;
}

async function installedVersion(spec) {
  const file = fileOf(spec);
  return fs.existsSync(file) ? versionOf(spec, file) : null;
}

const pad = (n) => String(n).padStart(2, '0');
const stampOf = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;

const removeQuietly = (file) => {
  try {
    fs.rmSync(file, { force: true });
  } catch {}
};

// Copies an earlier update moved aside and could not delete, because they were still running.
const ASIDE = /\.git-updater-\d{8}-\d{6}\.old$/;
function sweep(dir, base) {
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {}
  for (const n of names) if (n.startsWith(base) && ASIDE.test(n)) removeQuietly(path.join(dir, n));
}

// Run an app's setup command so that a new Mac terminal finds the program afterwards.
// `agy install` adds its folder only to startup files that exist, and says it succeeded either
// way. A new Mac account has neither of the files below, so the command was never found. An empty
// .zshrc gives it one to write to; if it stays empty, it is removed again.
async function withShellFile(run, { platform = process.platform, home = os.homedir() } = {}) {
  const zshrc = path.join(home, '.zshrc');
  const needed = platform === 'darwin' && !['.zshrc', '.zprofile'].some((n) => fs.existsSync(path.join(home, n)));
  if (needed) fs.writeFileSync(zshrc, '', { flag: 'a' });
  try {
    return await run();
  } finally {
    try {
      if (needed && fs.statSync(zshrc).size === 0) fs.rmSync(zshrc);
    } catch {}
  }
}

// The program inside the download: the download itself, or the one named file of the archive.
async function unpack(spec, download, workDir) {
  if (!spec.member) return download;
  const out = path.join(workDir, 'unpacked');
  fs.mkdirSync(out);
  const { files, srcDir } = await install.extractArchive(download, out);
  const hits = files.filter((f) => path.basename(f) === exeName(spec.member));
  if (hits.length !== 1) throw new Error(`the download does not contain ${exeName(spec.member)}`);
  return path.join(srcDir, hits[0]);
}

// download: the file, already checked against its checksum. workDir: a scratch folder.
// isSigned(file) -> true | false | null (could not be asked).
// -> the version now in place.
async function installProgram(spec, download, workDir, { isSigned } = {}) {
  const fresh = await unpack(spec, download, workDir);
  if (process.platform !== 'win32') fs.chmodSync(fresh, 0o755);

  if (spec.signed && process.platform === 'win32') {
    const signed = isSigned ? await isSigned(fresh) : null;
    if (signed === false) throw new Error(`${spec.name} was not installed: the download has no valid publisher signature`);
    if (signed === null) log(`  ${spec.name}: its signature could not be checked here; its checksum matched`);
  }
  const version = await versionOf(spec, fresh);
  if (!version) throw new Error(`${spec.name} was not installed: the downloaded program did not start`);

  const dest = fileOf(spec);
  const dir = path.dirname(dest);
  const base = path.basename(dest);
  const stamp = stampOf(new Date());
  fs.mkdirSync(dir, { recursive: true });
  sweep(dir, base);
  const kept = spec.backups ? spec.backups() : null;
  if (kept) fs.mkdirSync(kept, { recursive: true });
  const aside = kept ? path.join(kept, `${base}.${stamp}`) : path.join(dir, `${base}.git-updater-${stamp}.old`);

  // Copied beside its final place first, so the change itself is two renames on one disk.
  const incoming = path.join(dir, `${base}.git-updater-${stamp}.new`);
  let moved = false;
  let placed = false;
  try {
    fs.copyFileSync(fresh, incoming);
    if (process.platform !== 'win32') fs.chmodSync(incoming, 0o755);
    if (fs.existsSync(dest)) {
      fs.renameSync(dest, aside);
      moved = true;
    }
    fs.renameSync(incoming, dest);
    placed = true;
    if (spec.setup) {
      const run = () => module.exports.start(dest, spec.setup, 120000);
      const { code, out } = await (spec.shellFiles ? withShellFile(run) : run());
      if (code !== 0) {
        log(`  ${spec.name}: "${spec.command} ${spec.setup.join(' ')}" said: ${out.slice(0, 500)}`);
        throw new Error(`${spec.name}'s own setup step failed${code === null ? '' : ` (exit ${code})`}`);
      }
    }
  } catch (e) {
    let restored = !moved;
    try {
      if (placed) {
        // Renamed, not deleted: the setup step may still be running from it.
        const failed = path.join(dir, `${base}.git-updater-${stamp}.old`);
        const away = failed === aside ? path.join(workDir, 'failed') : failed;
        fs.renameSync(dest, away);
        removeQuietly(away);
      }
      if (moved) {
        fs.renameSync(aside, dest);
        restored = true;
      }
    } catch (back) {
      log(`  ${spec.name}: could not put the previous copy back (${back.message}); it is at ${aside}`);
    }
    removeQuietly(incoming);
    if (moved) e.message += restored ? '. The previous version was put back' : `. The previous version is at ${aside}`;
    throw e;
  }
  if (moved && !kept) removeQuietly(aside);
  return version;
}

module.exports = { PROGRAMS, specFor, folderOf, fileOf, pickAsset, installedVersion, installProgram, withShellFile, versionOf, start };
