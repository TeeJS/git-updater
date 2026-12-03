'use strict';

// The list as it was (Windows): what is installed and what the last checks found, saved next to
// config.json. A start shows this at once instead of "Loading..." and then reads the computer
// again; what is read fresh always replaces what was saved. It is only ever for showing: an
// update or install looks everything up again itself.

const fs = require('fs');
const path = require('path');

const KEEP = ['id', 'status', 'from', 'to', 'updatesItself', 'selfFound', 'newerWithoutFile'];

function createListCache(file, { fsx = fs } = {}) {
  let data = null;

  function load() {
    if (data) return data;
    let read = null;
    try { read = JSON.parse(fsx.readFileSync(file, 'utf8')); } catch {}
    data = {
      installed: read && typeof read.installed === 'object' && read.installed ? read.installed : {},
      results: read && typeof read.results === 'object' && read.results ? read.results : {},
      at: (read && read.at) || null,
    };
    return data;
  }

  function save() {
    try {
      fsx.mkdirSync(path.dirname(file), { recursive: true });
      fsx.writeFileSync(`${file}.tmp`, JSON.stringify(data));
      fsx.renameSync(`${file}.tmp`, file);
    } catch {} // a list that could not be saved is only read again next time
  }

  return {
    installed: () => load().installed,
    setInstalled(installed) {
      load().installed = installed;
      save();
    },
    // What a check found. A failed lookup says nothing new about the app, so the old answer goes.
    addResults(results, at = new Date()) {
      const d = load();
      for (const r of results || []) {
        if (!r || !r.id) continue;
        if (r.status === 'failed') delete d.results[r.id];
        else {
          const here = d.installed[r.id];
          d.results[r.id] = { ...Object.fromEntries(KEEP.filter((k) => r[k] != null).map((k) => [k, r[k]])), ...(here ? { seen: here.current || null } : {}) };
        }
      }
      d.at = at.toISOString();
      save();
    },
    // An app that was just updated: whatever the last check said about it is over.
    forget(ids) {
      const d = load();
      for (const id of ids) delete d.results[id];
      save();
    },
    // The saved findings that still fit what is installed. When the installed version has
    // changed since the check (the app was updated elsewhere), the finding is left out.
    results() {
      const d = load();
      return Object.values(d.results).filter((r) => {
        const here = d.installed[r.id];
        return r.seen === undefined || !here || (here.current || null) === r.seen;
      });
    },
    updateCount() {
      return this.results().filter((r) => r.status !== 'current' && r.status !== 'self').length;
    },
    at: () => load().at,
  };
}

module.exports = { createListCache };
