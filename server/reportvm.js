'use strict';
/* =========================================================
   Menjalankan mesin laporan aplikasi (js/*.js) di server
   untuk laporan terjadwal via email — tanpa duplikasi logika.
   Skrip klien dimuat ke konteks vm dengan stub DOM minimal.
   ========================================================= */
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
let cached = null;
function scriptList() {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  return [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]).filter(s => !/\bapp\.js$/.test(s));
}
function makeContext() {
  const noop = () => {};
  const el = new Proxy(function () {}, { get: (t, k) => k === Symbol.toPrimitive ? () => '' : el, apply: () => el, set: () => true });
  const store = new Map();
  const sandbox = {
    console, Intl, Math, Date, JSON, Promise, Map, Set, WeakMap, Symbol, Array, Object, String, Number, Boolean, RegExp, Error, TextEncoder, TextDecoder, Uint8Array, Uint32Array, DataView, Blob, URL, structuredClone, setTimeout, clearTimeout,
    document: { addEventListener: noop, querySelector: () => null, querySelectorAll: () => [], createElement: () => el, body: el, documentElement: el },
    localStorage: { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
    navigator: {}, location: { hash: '', origin: '', protocol: 'file:' }, history: { replaceState: noop },
    addEventListener: noop, matchMedia: () => ({ matches: false, addEventListener: noop }), fetch: () => Promise.reject(new Error('offline')),
  };
  sandbox.window = sandbox; sandbox.self = sandbox; sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  for (const s of scriptList()) vm.runInContext(fs.readFileSync(path.join(ROOT, s), 'utf8'), ctx, { filename: s });
  return ctx;
}
/* Jalankan buildReport(key, params) atas data perusahaan (format ekspor) */
function runReport(data, key, params = {}) {
  if (!cached) cached = makeContext();
  const ctx = cached;
  ctx.__data = data; ctx.__key = key; ctx.__params = params;
  return vm.runInContext(`(() => {
    DB = normalizeDB(__data); _ledger = null; if (typeof _stock !== 'undefined') _stock = null;
    ensureSysAccounts(DB);
    const meta = REPORT_META[__key];
    if (!meta) throw new Error('Laporan tidak dikenal: ' + __key);
    const r = buildReport(__key, __params);
    return { title: meta.title, sub: r.sub, html: r.html, csv: r.csv };
  })()`, ctx, { timeout: 20000 });
}
module.exports = { runReport, makeContext };
