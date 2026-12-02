'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const tray = require('../src/trayagent');
const bg = require('../src/background');
const { createListCache } = require('../src/listcache');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gu-tray-'));

test('the tray program is wanted only on Windows, with keep running AND save memory', () => {
  const both = { keepRunning: true, saveMemory: true };
  assert.equal(tray.wanted(both, 'win32'), true);
  assert.equal(tray.wanted(both, 'darwin'), false);
  assert.equal(tray.wanted(both, 'linux'), false);
  assert.equal(tray.wanted({ keepRunning: true }, 'win32'), false, 'off by default');
  assert.equal(tray.wanted({ saveMemory: true }, 'win32'), false, 'means nothing without keep running');
  assert.equal(tray.wanted(undefined, 'win32'), false);
});

test('with it on, closing the window ends the app and Electron shows no tray icon of its own', () => {
  const cfg = { keepRunning: true, saveMemory: true };
  const live = tray.effectiveConfig(cfg, true);
  assert.equal(bg.shouldHideOnClose(live, false), false);
  assert.equal(bg.keepAliveWithoutWindows(live, false), false);
  assert.equal(cfg.keepRunning, true, 'the saved setting is untouched');
  assert.equal(tray.effectiveConfig(cfg, false), cfg);
});

test('the flags the tray program sends survive the launcher hand-off', () => {
  assert.deepEqual(bg.forwardArgs(['x', '--tray-run', '--wait-pid', '1']), ['--tray-run']);
  assert.deepEqual(bg.forwardArgs(['x', '--tray-check']), ['--tray-check']);
  assert.deepEqual(bg.forwardArgs(['x', '--quit']), ['--quit']);
});

test('next due: the earliest enabled schedule, counted from its last run', () => {
  const now = new Date(2026, 11, 2, 15, 0);
  const cfg = { scheduleCheckEnabled: true, scheduleCheckCron: '0 12 * * *', scheduleInstallEnabled: true, scheduleInstallCron: '0 18 * * *' };
  const ran = { checkLastRun: new Date(2026, 11, 2, 12, 0).toISOString(), checkCron: '0 12 * * *', installLastRun: new Date(2026, 11, 1, 18, 0).toISOString(), installCron: '0 18 * * *' };
  assert.equal(tray.nextDue(cfg, ran, now), new Date(2026, 11, 2, 18, 0).getTime());
  // A run that was missed is in the past: the tray program starts the app, which decides.
  const missed = { ...ran, checkLastRun: new Date(2026, 10, 30, 12, 0).toISOString() };
  assert.equal(tray.nextDue(cfg, missed, now), new Date(2026, 11, 1, 12, 0).getTime());
  // A new or edited schedule counts from now.
  assert.equal(tray.nextDue({ scheduleCheckEnabled: true, scheduleCheckCron: '0 12 * * *' }, {}, now), new Date(2026, 11, 3, 12, 0).getTime());
  assert.equal(tray.nextDue({}, ran, now), 0);
  assert.equal(tray.nextDue({ scheduleCheckEnabled: true, scheduleCheckCron: 'nonsense' }, {}, now), 0);
});

test('the state file is the key=value text the tray program reads, written only when it changes', () => {
  const file = path.join(tmp(), 'deeper', 'tray.txt');
  const state = { app: 'C:\\a b\\git-updater.exe', launcher: 'C:\\l.exe', version: '1.0.0', pid: 7, due: 123, tooltip: 'two\nlines' };
  assert.equal(tray.writeState(file, state), true);
  assert.equal(fs.readFileSync(file, 'utf8'), 'app=C:\\a b\\git-updater.exe\nlauncher=C:\\l.exe\nversion=1.0.0\npid=7\ndue=123\ntooltip=two lines\n');
  assert.equal(tray.writeState(file, state), false);
});

test('--state is passed only for a settings folder that is not the usual one', () => {
  const usual = path.join('base', 'git-updater', 'tray.txt');
  assert.deepEqual(tray.stateArgs(usual, usual), []);
  assert.deepEqual(tray.stateArgs(path.join('other', 'tray.txt'), usual), ['--state', path.join('other', 'tray.txt')]);
});

test('the program is copied when missing or different, after stopping a running copy', async () => {
  const dir = tmp();
  const source = path.join(dir, 'new.exe');
  const target = path.join(dir, 'git-updater-tray.exe');
  const stopped = [];
  const stop = async (exe) => stopped.push(exe);
  fs.writeFileSync(source, 'v1');
  assert.equal(await tray.installExe(source, target, { stop }), true);
  assert.deepEqual(stopped, [], 'nothing to stop the first time');
  assert.equal(await tray.installExe(source, target, { stop }), false, 'same program: left alone');
  fs.writeFileSync(source, 'v2');
  assert.equal(await tray.installExe(source, target, { stop }), true);
  assert.deepEqual(stopped, [target]);
  assert.equal(fs.readFileSync(target, 'utf8'), 'v2');
});

test('sign-in entry: the tray program with --login, else the launcher with --auto-start', () => {
  assert.deepEqual(bg.loginItemSettings(true, 'C:\\gu\\git-updater-tray.exe', 'win32', ['--login']), { openAtLogin: true, path: 'C:\\gu\\git-updater-tray.exe', args: ['--login'] });
  assert.deepEqual(bg.loginItemSettings(true, 'C:\\gu\\git-updater.exe', 'win32').args, ['--auto-start']);
});

test('the saved list survives a restart and drops findings that no longer fit', () => {
  const file = path.join(tmp(), 'list-cache.json');
  const a = createListCache(file);
  a.setInstalled({ one: { current: '1.0', present: true }, two: { current: '2.0', present: true }, three: { current: null, present: false } });
  a.addResults([
    { id: 'one', status: 'updated', from: '1.0', to: '1.1', secret: 'not kept' },
    { id: 'two', status: 'current', from: '2', to: '2' }, // a check may spell the version shorter than the computer does
    { id: 'three', status: 'updated', to: '3.0' },
  ]);
  const b = createListCache(file);
  assert.equal(b.installed().one.current, '1.0');
  assert.deepEqual(b.results().map((r) => r.id).sort(), ['one', 'three', 'two']);
  assert.equal(b.results().find((r) => r.id === 'one').secret, undefined);
  assert.equal(b.updateCount(), 2);
  // "one" was updated outside git-updater: what the check said no longer applies.
  b.setInstalled({ ...b.installed(), one: { current: '1.1', present: true } });
  assert.equal(b.updateCount(), 1);
  b.forget(['three']);
  b.addResults([{ id: 'two', status: 'failed' }]);
  assert.deepEqual(createListCache(file).results(), []);
});

test('a broken saved list is read as empty', () => {
  const file = path.join(tmp(), 'list-cache.json');
  fs.writeFileSync(file, '{ not json');
  const c = createListCache(file);
  assert.deepEqual(c.installed(), {});
  assert.deepEqual(c.results(), []);
});

test('the Save memory box shows only on Windows with keep running on', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'ui', 'index.html'), 'utf8').replace(/\r\n/g, '\n');
  const code = html.slice(html.indexOf('let onWindows = false;'), html.indexOf('if (window.api.getPlatform) {'));
  const row = { hidden: true };
  const ctx = { $: () => row, config: { keepRunning: true } };
  vm.runInNewContext(`${code}; this.sync = (win) => { onWindows = win; syncSaveMemory(); };`, ctx);
  ctx.sync(true);
  assert.equal(row.hidden, false);
  ctx.sync(false);
  assert.equal(row.hidden, true);
  ctx.config.keepRunning = false;
  ctx.sync(true);
  assert.equal(row.hidden, true);
  assert.match(html, /<input type="checkbox" id="saveMemory"> Save memory while the window is closed/);
});
