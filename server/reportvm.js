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
    if (typeof syncCustomReports === 'function') syncCustomReports();
    const meta = REPORT_META[__key];
    if (!meta) throw new Error('Laporan tidak dikenal: ' + __key);
    const r = buildReport(__key, __params);
    return { title: meta.title, sub: r.sub, html: r.html, csv: r.csv };
  })()`, ctx, { timeout: 20000 });
}
/* Alat baca-saja untuk asisten AI: dijalankan atas data perusahaan dengan mesin yang sama */
function runQuery(data, name, args = {}) {
  if (!cached) cached = makeContext();
  const ctx = cached;
  ctx.__data = data; ctx.__name = name; ctx.__args = JSON.parse(JSON.stringify(args || {}));
  return JSON.parse(vm.runInContext(`(() => {
    DB = normalizeDB(__data); _ledger = null; if (typeof _stock !== 'undefined') _stock = null;
    ensureSysAccounts(DB);
    const a = __args, lim = Math.max(1, Math.min(200, +a.limit || 50));
    let out;
    switch (__name) {
      case 'list_reports':
        if (typeof syncCustomReports === 'function') syncCustomReports();
        out = REPORTS.map(g => ({ group: g.group, reports: g.items.map(x => Array.isArray(x) ? { key: x[0], title: x[1], desc: x[2] || '' } : { key: x, title: (REPORT_META[x] || {}).title || x }) }));
        out.push({ periods: PERIODS, note: 'Gunakan period=custom dengan from/to (YYYY-MM-DD) untuk rentang lain.' });
        break;
      case 'account_balances':
        out = DB.accounts.filter(x => !x.inactive).map(x => ({ code: x.code || '', name: x.name, type: x.type, balance: acctBalance(x.id, null, a.asOf || todayISO()) })).filter(x => a.includeZero || Math.abs(x.balance) > 0.004);
        break;
      case 'search_transactions': {
        const q = String(a.text || '').toLowerCase();
        out = allTxns().filter(t => (!a.type || t.type === a.type) && (!a.from || t.date >= a.from) && (!a.to || t.date <= a.to) && (!a.partyId || t.partyId === a.partyId)
          && (!q || [t.num, t.party, t.memo].some(v => String(v || '').toLowerCase().includes(q))) && (!a.openOnly || Math.abs(t.balance || 0) > 0.004))
          .sort((x, y) => y.date.localeCompare(x.date));
        const total = out.length, sumTotal = round2(sum(out, t => t.total)), sumBalance = round2(sum(out, t => t.balance || 0));
        out = { count: total, sumTotal, sumBalance, shown: Math.min(total, lim), rows: out.slice(0, lim).map(t => ({ type: t.type, typeLabel: (TXN_TYPES[t.type] || {}).label, number: t.num, date: t.date, due: t.due || '', party: t.party || '', total: t.total, balance: t.balance || 0, status: t.status && t.status.label, memo: t.memo || '' })) };
        break;
      }
      case 'contact_balances': {
        const kind = a.kind === 'vendor' ? 'vendor' : 'customer';
        const types = kind === 'vendor' ? ['bill', 'vendorCredit', 'billPayment'] : ['invoice', 'creditMemo', 'payment'];
        const map = new Map();
        for (const t of allTxns()) if (types.includes(t.type) && t.partyId) map.set(t.partyId, round2((map.get(t.partyId) || 0) + (t.type === 'invoice' || t.type === 'bill' ? (t.balance || 0) : 0)));
        out = (kind === 'vendor' ? DB.vendors : DB.customers).map(c => ({ id: c.id, name: c.name, balance: map.get(c.id) || 0 })).filter(c => a.includeZero || Math.abs(c.balance) > 0.004).sort((x, y) => y.balance - x.balance).slice(0, lim);
        break;
      }
      case 'items':
        out = DB.items.filter(i => !i.inactive && (!a.text || (i.name + ' ' + (i.sku || '')).toLowerCase().includes(String(a.text).toLowerCase()))).slice(0, lim)
          .map(i => ({ name: i.name, sku: i.sku || '', type: i.type, price: num(i.price), cost: num(i.cost), onHand: i.type === 'inventory' ? qtyOnHand(i) : null, reorderPoint: i.type === 'inventory' ? reorderOf(i) : null }));
        break;
      case 'company':
        out = { name: DB.company.name, currency: 'IDR', today: todayISO(), fiscalStartMonth: DB.company.fiscalStartMonth || 1, counts: { invoices: DB.invoices.length, bills: DB.bills.length, customers: DB.customers.length, vendors: DB.vendors.length, items: DB.items.length } };
        break;
      default: throw new Error('Alat tidak dikenal: ' + __name);
    }
    return JSON.stringify(out);
  })()`, ctx, { timeout: 20000 }));
}
function listAccounts(data, types) {
  if (!cached) cached = makeContext();
  cached.__data = data; cached.__types = types;
  return JSON.parse(vm.runInContext(`(() => { DB = normalizeDB(__data); ensureSysAccounts(DB); return JSON.stringify(DB.accounts.filter(a => !a.inactive && __types.includes(a.type)).map(a => ({ id: a.id, code: a.code || '', name: a.name, type: a.type }))); })()`, cached, { timeout: 5000 }));
}
function txnCollections() { if (!cached) cached = makeContext(); return JSON.parse(vm.runInContext('JSON.stringify(COLLECTION)', cached)); }
/* Jalankan satu ekspresi klien atas data perusahaan (hasil harus bisa di-JSON-kan) */
function runExpr(data, expr, args = {}) {
  if (!cached) cached = makeContext();
  const ctx = cached;
  ctx.__data = data; ctx.__args = JSON.parse(JSON.stringify(args || {}));
  return JSON.parse(vm.runInContext(`(() => {
    DB = normalizeDB(__data); _ledger = null; if (typeof _stock !== 'undefined') _stock = null;
    ensureSysAccounts(DB);
    const a = __args;
    return JSON.stringify(${expr});
  })()`, ctx, { timeout: 20000 }));
}
module.exports = { txnCollections, runReport, runQuery, runExpr, listAccounts, makeContext };
