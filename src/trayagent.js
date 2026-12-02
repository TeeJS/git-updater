'use strict';

// "Save memory while the window is closed" (Windows): the app side of the small tray program
// (tray/, a Rust program shipped in resources/helper/). With the setting on, that program holds
// the tray icon and git-updater exits when its window is closed; it starts git-updater again for
// a click, for "Check now", at sign-in and when a scheduled run is due.
//
// The two share one small text file (tray.txt, next to config.json), written here and read there,
// and the start-up flags below. No socket, no scheduled task, no shell.
//
// No Electron import: decisions are pure functions and the file work takes its pieces as
// arguments, so tests drive them directly.

const fs = require('fs');
const path = require('path');
const cron = require('./cron');

// What the tray program starts git-updater with.
const TRAY_RUN_ARG = '--tray-run'; // a scheduled run is due: no window
const TRAY_CHECK_ARG = '--tray-check'; // "Check now" in the tray menu
const QUIT_ARG = '--quit'; // "Quit" in the tray menu
const LOGIN_ARG = '--login'; // the tray program's own flag, in the sign-in entry
const FLAGS = [TRAY_RUN_ARG, TRAY_CHECK_ARG, QUIT_ARG];

const EXE = 'git-updater-tray.exe';
const STATE_FILE = 'tray.txt';

// The settings that ask for it. "Save memory" only means something with "Keep running in the tray".
function wanted(cfg, platform = process.platform) {
  return platform === 'win32' && !!(cfg && cfg.keepRunning && cfg.saveMemory);
}

// With the tray program in charge the app behaves as if "keep running" were off: no Electron tray
// icon of its own, and closing the window ends it. Everything else reads the settings as saved.
function effectiveConfig(cfg, on) {
  return on ? { ...cfg, keepRunning: false } : cfg;
}

// When the next scheduled run is due (Unix ms, 0 for none), from the same state the scheduler
// keeps: the first time after the last run. A job the scheduler has not seen yet counts from now.
function nextDue(cfg, scheduleState, now = new Date()) {
  let first = 0;
  for (const job of ['check', 'install']) {
    const cap = job[0].toUpperCase() + job.slice(1);
    if (!cfg || !cfg[`schedule${cap}Enabled`]) continue;
    try {
      const parsed = cron.parse(cfg[`schedule${cap}Cron`]);
      const st = scheduleState || {};
      const fresh = !st[`${job}LastRun`] || st[`${job}Cron`] !== parsed.expr;
      const at = cron.next(parsed, fresh ? now : new Date(st[`${job}LastRun`]));
      if (at && (!first || at.getTime() < first)) first = at.getTime();
    } catch {} // an invalid schedule never runs; the scheduler logs it
  }
  return first;
}

// One key=value per line. A value never spans lines.
function formatState(state) {
  const line = (v) => String(v == null ? '' : v).replace(/[\r\n]+/g, ' ');
  return ['app', 'launcher', 'version', 'pid', 'due', 'tooltip'].map((k) => `${k}=${line(state[k])}\n`).join('');
}

// Written whole, through a rename, so the tray program never reads half a file. Unchanged text is
// not written again.
function writeState(file, state, fsx = fs) {
  const text = formatState(state);
  try { if (fsx.readFileSync(file, 'utf8') === text) return false; } catch {}
  fsx.mkdirSync(path.dirname(file), { recursive: true });
  fsx.writeFileSync(`${file}.tmp`, text);
  fsx.renameSync(`${file}.tmp`, file);
  return true;
}

// The arguments that point the tray program at this settings folder. None when it is the default
// one, which the program finds by itself.
function stateArgs(file, defaultFile) {
  return path.resolve(file).toLowerCase() === path.resolve(defaultFile).toLowerCase() ? [] : ['--state', file];
}

// Put the tray program where it stays across updates (<install folder>\git-updater-tray.exe,
// never a versioned app-x.y.z folder) and replace it when this version ships a different one.
// `stop` asks a running copy to exit first: Windows will not overwrite a running program.
// -> true when the file was written.
async function installExe(source, target, { stop, fsx = fs } = {}) {
  const wantedBytes = fsx.readFileSync(source);
  let current = null;
  try { current = fsx.readFileSync(target); } catch {}
  if (current && current.equals(wantedBytes)) return false;
  if (current && stop) await stop(target);
  fsx.writeFileSync(target, wantedBytes);
  return true;
}

module.exports = {
  TRAY_RUN_ARG,
  TRAY_CHECK_ARG,
  QUIT_ARG,
  LOGIN_ARG,
  FLAGS,
  EXE,
  STATE_FILE,
  wanted,
  effectiveConfig,
  nextDue,
  formatState,
  writeState,
  stateArgs,
  installExe,
};
