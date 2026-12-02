'use strict';

// A check of many apps is one runner call per app, and reading the installed programs costs
// about 1.5 s of CPU. A series reads it once (about 70 s of one core before, with 51 apps).
// Anything that installs always reads afresh.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const detect = require('../src/detect');
const platform = require('../src/platform');
const runner = require('../src/runner');

const statePath = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gu-inv-')), 'state.json');

async function readsFor(calls) {
  const real = platform.installedApps;
  let reads = 0;
  platform.installedApps = async () => {
    reads++;
    return [{ name: 'Tool', version: '1.0.0' }];
  };
  detect.clearCache();
  try {
    for (const opts of calls) {
      await runner.run({ repos: [] }, { ...opts, statePath: statePath() });
      await detect.installedVersion('Tool'); // what each app's check looks up
    }
    return reads;
  } finally {
    platform.installedApps = real;
    detect.clearCache();
  }
}

const check = { mode: 'check' };
const next = { mode: 'check', keepInventory: true };

test('a check series reads the installed programs once', async () => {
  assert.equal(await readsFor([check, next, next, next]), 1);
});

test('each separate check reads them afresh', async () => {
  assert.equal(await readsFor([check, check]), 2);
});

test('an update never reuses an earlier reading, whatever it is asked', async () => {
  assert.equal(await readsFor([check, { keepInventory: true }, { keepInventory: true }]), 3);
});
