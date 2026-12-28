'use strict';

// Two things in the window: "Update all" leaves apps that are not installed alone unless the
// Settings checkbox says otherwise, and Settings is split into tabs.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'ui', 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const slice = (from, to) => {
  const a = html.indexOf(from);
  const b = html.indexOf(to, a);
  assert.ok(a > 0 && b > a, `found: ${from}`);
  return html.slice(a, b);
};

// --- Update all ------------------------------------------------------------------
function toolbar({ config = {}, st, filtered = null, detected = {} }) {
  const runs = [];
  const messages = [];
  const nodes = {};
  const ctx = {
    config, st, busy: false,
    $: (id) => (nodes[id] = nodes[id] || {}),
    targetKeys: () => filtered || Object.keys(st),
    runBatch: (keys, force, autoClose, skipped) => runs.push({ keys: [...keys], autoClose, skipped }),
    refreshInstalled: async () => { for (const k of Object.keys(detected)) st[k].present = detected[k]; },
    msg: (text, cls) => messages.push({ text, cls }),
  };
  vm.runInNewContext(slice('// --- Update all ---', '// --- end of the Update all block ---'), ctx);
  return { ctx, runs, messages };
}
const apps = () => ({
  have: { ph: 'available', present: true },
  current: { ph: 'current', present: true },
  missing: { ph: 'available', present: false },
});

test('Update all skips apps that are not installed, and passes on how many', async () => {
  const t = toolbar({ st: apps() });
  await t.ctx.updateAll();
  assert.deepEqual(t.runs, [{ keys: ['have', 'current'], autoClose: false, skipped: 1 }]);
});

test('clicked before the window knows what is installed, Update all finds out first', async () => {
  const t = toolbar({ st: { a: { ph: 'loading' }, b: { ph: 'loading' } }, detected: { a: true, b: false } });
  await t.ctx.updateAll();
  assert.deepEqual(t.runs, [{ keys: ['a'], autoClose: false, skipped: 1 }]);
});

test('with the setting on, Update all installs them too', async () => {
  const t = toolbar({ config: { updateAllInstalls: true, autoCloseReopen: true }, st: apps() });
  await t.ctx.updateAll();
  assert.deepEqual(t.runs, [{ keys: ['have', 'current', 'missing'], autoClose: true, skipped: 0 }]);
});

test('Update shown follows the same setting, and says so when there is nothing to update', async () => {
  const t = toolbar({ st: apps(), filtered: ['missing'] });
  await t.ctx.updateAll();
  assert.deepEqual(t.runs, []);
  assert.equal(t.messages.length, 1, 'the click is never silent');
  assert.match(t.messages[0].text, /not installed/);
});

test('the "N updates available" count matches what Update all would take', () => {
  assert.equal(toolbar({ st: apps() }).ctx.countedStatus(), 'update');
  assert.equal(toolbar({ config: { updateAllInstalls: true }, st: apps() }).ctx.countedStatus(), 'available');
  assert.match(html, /matchesStatus\(st\[keyOf\(r\)\], countedStatus\(\)\)/, 'the count uses it');
  assert.match(html, /\$\('count'\)\.onclick = \(\) => \{ filter\.status = countedStatus\(\);/, 'and clicking the count shows those apps');
});

test('the buttons: Update all goes through the setting; Install and Update selected do not', () => {
  assert.match(html, /\$\('updateAll'\)\.onclick = updateAll;/);
  assert.match(html, /\$\('updateSel'\)\.onclick = \(\) => runBatch\(selectedTargets\(\)\)/);
});

test('the checkbox is in the Updating tab, off unless saved on, and is kept as a yes or no', () => {
  const updating = slice('aria-labelledby="sg-updating"', '</section>');
  assert.match(updating, /<input type="checkbox" id="updateAllInstalls">/, 'not ticked in the markup');
  assert.match(html, /\$\('updateAllInstalls'\)\.checked = !!config\.updateAllInstalls;/);
  assert.match(html, /config\.updateAllInstalls = \$\('updateAllInstalls'\)\.checked;/);
  const main = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.js'), 'utf8');
  assert.match(main, /if \(cfg\.updateAllInstalls != null\) cfg\.updateAllInstalls = !!cfg\.updateAllInstalls;/);
});

// --- the Settings tabs -----------------------------------------------------------
const TABS = ['apps', 'updating', 'schedule', 'background', 'github', 'advanced'];
const settings = slice('<div id="settingsScreen"', '<dialog id="chooser"');

test('every Settings section has a tab, in the same order, and only the first shows at the start', () => {
  const tabs = [...settings.matchAll(/<button type="button" role="tab" id="tab-([a-z]+)" aria-controls="panel-([a-z]+)" aria-selected="(true|false)"( tabindex="-1")?>/g)];
  assert.deepEqual(tabs.map((m) => m[1]), TABS);
  assert.deepEqual(tabs.map((m) => m[2]), TABS);
  assert.deepEqual(tabs.map((m) => m[3]), ['true', 'false', 'false', 'false', 'false', 'false']);
  const panels = [...settings.matchAll(/<section class="panel settings-group" role="tabpanel" id="panel-([a-z]+)" aria-labelledby="sg-([a-z]+)"( hidden)?>/g)];
  assert.deepEqual(panels.map((m) => m[1]), TABS);
  assert.deepEqual(panels.map((m) => !!m[3]), [false, true, true, true, true, true]);
  assert.equal((settings.match(/<section/g) || []).length, TABS.length, 'no section is left without a tab');
  assert.ok(settings.indexOf('role="tablist"') < settings.indexOf('</header>'), 'the tabs are in the bar that stays at the top');
});

function tabPage() {
  const els = {};
  const log = [];
  for (const name of TABS) {
    const attrs = { 'aria-selected': name === 'apps' ? 'true' : 'false' };
    els[`tab-${name}`] = { attrs, tabIndex: name === 'apps' ? 0 : -1, setAttribute: (k, v) => { attrs[k] = v; }, focus: () => log.push(`focus ${name}`) };
    els[`panel-${name}`] = { hidden: name !== 'apps' };
  }
  const ctx = { $: (id) => els[id], window: { scrollY: 300, scrollTo: (x, y) => log.push(`scrollTo ${y}`) } };
  vm.runInNewContext(slice('// --- screens:', '// --- end of the screens block ---'), ctx);
  const shown = () => TABS.filter((n) => !els[`panel-${n}`].hidden);
  const selected = () => TABS.filter((n) => els[`tab-${n}`].attrs['aria-selected'] === 'true');
  return { ctx, els, log, shown, selected };
}

test('choosing a tab shows only its section, from the top', () => {
  const p = tabPage();
  p.ctx.showSettingsTab('advanced');
  assert.deepEqual(p.shown(), ['advanced']);
  assert.deepEqual(p.selected(), ['advanced']);
  assert.equal(p.els['tab-advanced'].tabIndex, 0);
  assert.equal(p.els['tab-apps'].tabIndex, -1);
  assert.ok(p.log.includes('scrollTo 0'));
});

test('the arrow keys, Home and End move between tabs and wrap around', () => {
  const p = tabPage();
  const press = (key) => { let stopped = false; p.ctx.settingsTabKey({ key, preventDefault: () => { stopped = true; } }); return stopped; };
  press('ArrowLeft');
  assert.deepEqual(p.shown(), ['advanced']);
  press('ArrowRight');
  assert.deepEqual(p.shown(), ['apps']);
  press('End');
  assert.deepEqual(p.shown(), ['advanced']);
  press('Home');
  assert.deepEqual(p.shown(), ['apps']);
  assert.equal(p.log.filter((x) => x.startsWith('focus')).at(-1), 'focus apps');
  assert.equal(press('a'), false, 'other keys are left alone');
});

test('being sent to the portable folder setting opens the tab it is on', () => {
  const jumps = html.match(/showScreen\('settings'\); showSettingsTab\('apps'\); \$\('portableRoot'\)\.focus\(\)/g) || [];
  assert.equal(jumps.length, 2);
  assert.ok(!/showScreen\('settings'\); \$\('portableRoot'\)/.test(html));
});
