'use strict';

// ChatGPT's Windows app is the package "OpenAI.Codex". Looked up as "ChatGPT" it was never found,
// so its row read "Not installed" and the same update was offered every time.

const { test } = require('node:test');
const assert = require('node:assert');

const catalog = require('../src/catalog');
const core = require('../src/core');
const detect = require('../src/detect');
const platform = require('../src/platform');

const windowsOnly = process.platform === 'win32' ? false : 'packaged Windows apps';
const APP = { name: 'OpenAI.Codex', version: '26.1218.6710.0', flavor: 'msix', packaged: true };
const CLI = { name: 'OpenAI Codex', version: '99.0.0', flavor: 'exe' };
// A row exactly as it was saved before the list knew the package's name: no `detect`.
const SAVED = { owner: 'source.winget', repo: 'openai.chatgpt', type: 'installer', name: 'ChatGPT', source: { type: 'winget', packageId: 'OpenAI.ChatGPT' } };
const CODEX = { owner: 'source.winget', repo: 'openai.codex', type: 'installer', name: 'OpenAI Codex', source: { type: 'winget', packageId: 'OpenAI.Codex' } };

async function versions(rows, ...entries) {
  const real = platform.installedApps;
  platform.installedApps = async () => rows;
  detect.clearCache();
  try {
    const out = [];
    for (const e of entries) out.push(await detect.installedVersion(...core.lookupNames(e)));
    return out;
  } finally {
    platform.installedApps = real;
    detect.clearCache();
  }
}

test('ChatGPT is looked for under its package name', () => {
  assert.strictEqual(catalog.detectFor({ type: 'winget', packageId: 'OpenAI.ChatGPT' }, 'win32'), 'OpenAI.Codex');
  assert.strictEqual(catalog.detectFor({ type: 'brew', token: 'chatgpt' }, 'darwin'), undefined, 'on a Mac its own name finds it');
});

test('a ChatGPT row saved before this finds the installed app', { skip: windowsOnly }, async () => {
  assert.deepStrictEqual(await versions([APP], SAVED), ['26.1218.6710.0']);
});

test('ChatGPT and the Codex command line tool are never read as each other', { skip: windowsOnly }, async () => {
  assert.deepStrictEqual(await versions([APP, CLI], SAVED, CODEX), ['26.1218.6710.0', '99.0.0']);
  assert.deepStrictEqual(await versions([CLI], SAVED), [null], 'only the CLI is installed');
  assert.deepStrictEqual(await versions([APP], CODEX), [null], 'only ChatGPT is installed');
});

test('a name the user set on the row still wins', () => {
  assert.deepStrictEqual(core.lookupNames({ ...SAVED, detect: 'Something Else' }), ['Something Else', null]);
});
