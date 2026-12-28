'use strict';

// One window per start: the window functions of electron/main.js, run for real in a vm with a fake
// BrowserWindow. Windows delivers a second start (a double click, most easily on a PC that is slow to
// start programs) in the middle of `new BrowserWindow`, before the app has the window in hand. That
// used to leave two windows.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const main = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.js'), 'utf8').replace(/\r\n/g, '\n');

function load() {
  const from = main.indexOf('let win;\n');
  const to = main.indexOf('// --- "Save memory while the window is closed"');
  assert.ok(from > 0 && to > from, 'the window functions are where this test looks for them');
  const windows = [];
  const during = []; // run inside the next `new BrowserWindow`, as Windows does
  class BrowserWindow {
    constructor(opts) {
      this.opts = opts; this.calls = []; this.sent = []; this.once_ = {}; this.loading = true; this.destroyed = false;
      this.webContents = { once: (e, fn) => { this.loaded = fn; }, isLoading: () => this.loading, send: (c) => this.sent.push(c) };
      windows.push(this);
      for (const fn of during.splice(0)) fn();
    }
    on() {}
    once(e, fn) { this.once_[e] = fn; }
    loadFile() {}
    isDestroyed() { return this.destroyed; }
    isMinimized() { return this.calls.at(-1) === 'minimize'; }
    finishLoading() { this.loading = false; this.loaded(); if (this.once_['ready-to-show']) this.once_['ready-to-show'](); }
  }
  for (const m of ['show', 'showInactive', 'focus', 'restore', 'minimize', 'maximize', 'hide']) BrowserWindow.prototype[m] = function () { this.calls.push(m); };
  const area = { x: 0, y: 0, width: 1920, height: 1080 };
  const ctx = vm.createContext({
    BrowserWindow, path, __dirname, WINDOW_STATE_PATH: 'state', log() {},
    screen: { getPrimaryDisplay: () => ({ workAreaSize: area, workArea: area }), getAllDisplays: () => [{ workArea: area }] },
    windowstate: { read: () => null, fit: () => null, track() {} },
    background: { shouldHideOnClose: () => false }, bg: { isQuitting: () => false, markQuitting() {} },
    agentOn: () => false, working: () => false, liveConfig: () => ({}),
  });
  vm.runInContext(main.slice(from, to) + '\nthis.fns = { showWindow, requestCheck, openAtStart };', ctx);
  return { windows, during, ...ctx.fns };
}

test('a plain start opens one window', () => {
  const { windows, openAtStart } = load();
  openAtStart({});
  assert.equal(windows.length, 1);
  assert.equal(windows[0].opts.show, true);
});

test('a second start that arrives while the window is being created leaves one window, on screen', () => {
  const { windows, during, showWindow, openAtStart } = load();
  during.push(showWindow, showWindow);
  openAtStart({});
  showWindow();
  assert.equal(windows.length, 1);
  assert.ok(windows[0].calls.includes('focus'));
});

test('a click while a sign-in window is being created opens it on screen, not minimized', () => {
  const { windows, during, showWindow, openAtStart } = load();
  during.push(showWindow);
  openAtStart({ minimized: true });
  windows[0].finishLoading();
  assert.equal(windows.length, 1);
  assert.ok(windows[0].calls.includes('show'));
  assert.ok(!windows[0].calls.includes('minimize'));
});

test('"Check now" while the window is being created checks once, in that window', () => {
  const { windows, during, requestCheck, openAtStart } = load();
  during.push(requestCheck);
  openAtStart({});
  windows[0].finishLoading();
  assert.equal(windows.length, 1);
  assert.deepEqual(windows[0].sent, ['tray:check']);
});

test('a second start handled before start-up opens its window leaves one window, not two', () => {
  const { windows, showWindow, openAtStart } = load();
  showWindow(); // the second start
  openAtStart({});
  showWindow(); // and a third click
  assert.equal(windows.length, 1);
});

test('a sign-in start does not minimize the window the user has just opened', () => {
  const { windows, showWindow, openAtStart } = load();
  showWindow();
  openAtStart({ minimized: true });
  windows[0].finishLoading();
  assert.equal(windows.length, 1);
  assert.equal(windows[0].opts.show, true);
  assert.ok(!windows[0].calls.includes('minimize'));

  const alone = load(); // with nobody clicking it still opens minimized
  alone.openAtStart({ minimized: true });
  alone.windows[0].finishLoading();
  assert.equal(alone.windows[0].opts.show, false);
  assert.ok(alone.windows[0].calls.includes('minimize'));
});

test('"Check now" checks once, whether the window is new, still loading or already loaded', () => {
  const fresh = load();
  fresh.openAtStart({ check: true });
  fresh.windows[0].finishLoading();
  assert.deepEqual(fresh.windows[0].sent, ['tray:check']);

  const loading = load();
  loading.showWindow();
  loading.openAtStart({ check: true });
  loading.windows[0].finishLoading();
  assert.equal(loading.windows.length, 1);
  assert.deepEqual(loading.windows[0].sent, ['tray:check']);

  const loaded = load();
  loaded.showWindow();
  loaded.windows[0].finishLoading();
  loaded.openAtStart({ check: true });
  assert.equal(loaded.windows.length, 1);
  assert.deepEqual(loaded.windows[0].sent, ['tray:check']);
});

test('a window that was closed again does not stop start-up from opening one', () => {
  const { windows, showWindow, openAtStart } = load();
  showWindow();
  windows[0].destroyed = true;
  openAtStart({});
  assert.equal(windows.length, 2);
});

test('start-up opens its window only through openAtStart', () => {
  const startup = main.slice(main.indexOf('app.whenReady().then('));
  assert.match(startup, /openAtStart\(/);
  assert.doesNotMatch(startup, /createWindow\(/);
});
