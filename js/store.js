'use strict';
/* =========================================================
   Penyimpanan data, perhitungan dokumen, dan buku besar
   ========================================================= */
const STORE_KEY = 'bukukas.data.v1';

const ACCOUNT_TYPES = [
  { key: 'bank', label: 'Bank & Kas', cls: 'asset' },
  { key: 'ar', label: 'Piutang Usaha', cls: 'asset' },
  { key: 'oca', label: 'Aset Lancar Lainnya', cls: 'asset' },
  { key: 'inventory', label: 'Persediaan', cls: 'asset' },
  { key: 'fa', label: 'Aset Tetap', cls: 'asset' },
  { key: 'oa', label: 'Aset Lainnya', cls: 'asset' },
  { key: 'ap', label: 'Utang Usaha', cls: 'liability' },
  { key: 'cc', label: 'Kartu Kredit', cls: 'liability' },
  { key: 'ocl', label: 'Liabilitas Lancar Lainnya', cls: 'liability' },
  { key: 'ltl', label: 'Liabilitas Jangka Panjang', cls: 'liability' },
  { key: 'equity', label: 'Ekuitas', cls: 'equity' },
  { key: 'income', label: 'Pendapatan', cls: 'income' },
  { key: 'oi', label: 'Pendapatan Lain-lain', cls: 'income' },
  { key: 'cogs', label: 'Harga Pokok Penjualan', cls: 'expense' },
  { key: 'expense', label: 'Beban', cls: 'expense' },
  { key: 'oe', label: 'Beban Lain-lain', cls: 'expense' },
];
const ATYPE = Object.fromEntries(ACCOUNT_TYPES.map(t => [t.key, t]));
const isDebitNormal = type => ['asset', 'expense'].includes(ATYPE[type]?.cls);

const TXN_TYPES = {
  invoice: { label: 'Faktur', prefix: 'INV-' },
  salesReceipt: { label: 'Kuitansi Penjualan', prefix: 'SR-' },
  payment: { label: 'Penerimaan Pembayaran', prefix: 'PAY-' },
  bill: { label: 'Tagihan', prefix: 'BILL-' },
  billPayment: { label: 'Pembayaran Tagihan', prefix: 'BP-' },
  expense: { label: 'Pengeluaran', prefix: 'EXP-' },
  deposit: { label: 'Setoran', prefix: 'DEP-' },
  transfer: { label: 'Transfer', prefix: 'TRF-' },
  journal: { label: 'Jurnal Umum', prefix: 'JU-' },
};
const COLLECTION = {
  invoice: 'invoices', salesReceipt: 'salesReceipts', payment: 'payments', bill: 'bills',
  billPayment: 'billPayments', expense: 'expenses', deposit: 'deposits', transfer: 'transfers', journal: 'journals'
};
const ALL_COLLECTIONS = ['accounts', 'customers', 'vendors', 'items', ...Object.values(COLLECTION), 'reconciliations', 'bankLines', 'bankRules'];
const PAY_METHODS = ['Transfer Bank', 'Tunai', 'Kartu Kredit', 'Kartu Debit', 'Cek / Giro', 'QRIS', 'E-Wallet'];

let DB = null;
let _ledger = null;

function emptyDB() {
  return {
    version: 1,
    company: { name: 'Perusahaan Saya', legalName: '', email: '', phone: '', address: '', npwp: '', taxRate: 11, taxName: 'PPN', fiscalStartMonth: 1, defaultTerms: 30, invoiceNote: 'Terima kasih atas kepercayaan Anda.', logoText: '' },
    accounts: [], customers: [], vendors: [], items: [],
    invoices: [], salesReceipts: [], payments: [], bills: [], billPayments: [],
    expenses: [], deposits: [], transfers: [], journals: [],
    reconciliations: [], bankLines: [], bankRules: [],
    seq: {},
  };
}

function loadDB() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) { DB = Object.assign(emptyDB(), JSON.parse(raw)); _ledger = null; return; }
  } catch (e) { console.error('Gagal membaca data', e); }
  DB = buildDemoData();
  saveDB();
}
function lsGet(k, def) { try { const v = localStorage.getItem(k); return v == null ? def : JSON.parse(v); } catch (e) { return def; } }
function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* abaikan */ } }
function saveDB() {
  _ledger = null;
  if (typeof API !== 'undefined' && API.mode === 'remote') return; // mode server: disimpan per catatan lewat API
  try { localStorage.setItem(STORE_KEY, JSON.stringify(DB)); } catch (e) { console.warn('Penyimpanan tidak tersedia', e); }
}

/* ---------- Lookup ---------- */
const byId = (coll, id) => DB[coll].find(x => x.id === id);
const getAcct = id => byId('accounts', id);
const sysAcct = key => DB.accounts.find(a => a.sys === key);
const getCustomer = id => byId('customers', id);
const getVendor = id => byId('vendors', id);
const getItem = id => byId('items', id);
const acctName = id => { const a = getAcct(id); return a ? a.name : '—'; };
const acctLabel = a => (a.code ? a.code + ' · ' : '') + a.name;
function partyName(type, id) {
  if (!id) return '';
  const p = type === 'vendor' ? getVendor(id) : type === 'customer' ? getCustomer(id) : (getCustomer(id) || getVendor(id));
  return p ? p.name : '';
}
function nextNumber(type) {
  const prefix = TXN_TYPES[type].prefix;
  let max = DB.seq[type] || 1000;
  for (const d of DB[COLLECTION[type]]) {
    const s = String(d.number || '');
    if (s.startsWith(prefix)) { const m = s.slice(prefix.length).match(/^(\d+)$/); if (m) max = Math.max(max, +m[1]); }
  }
  return prefix + (max + 1);
}
function bumpNumber(type, numStr) {
  const m = String(numStr || '').match(/(\d+)$/);
  if (m) DB.seq[type] = Math.max(DB.seq[type] || 1000, +m[1]);
}

/* ---------- Perhitungan dokumen ---------- */
function salesTotals(doc) {
  let subtotal = 0, taxable = 0;
  for (const l of doc.lines || []) {
    const amt = round2(num(l.qty) * num(l.rate));
    subtotal += amt; if (l.taxable) taxable += amt;
  }
  const discPct = num(doc.discountPct);
  const discount = Math.round(subtotal * discPct / 100);
  const tax = Math.round(taxable * (1 - discPct / 100) * num(doc.taxRate) / 100);
  subtotal = round2(subtotal);
  return { subtotal, discount, tax, total: round2(subtotal - discount + tax) };
}
const lineAmount = l => round2(num(l.qty ?? 1) * num(l.rate ?? l.amount));
const purchaseTotal = doc => sum(doc.lines || [], lineAmount);

function paidOn(kind, id) {
  const coll = kind === 'invoice' ? DB.payments : DB.billPayments;
  let s = 0;
  for (const p of coll) for (const a of p.applied || []) if (a.docId === id) s += num(a.amount);
  return round2(s);
}
function invoiceBalance(inv) { return round2(salesTotals(inv).total - paidOn('invoice', inv.id)); }
function billBalance(b) { return round2(purchaseTotal(b) - paidOn('bill', b.id)); }
function docStatus(kind, doc) {
  const total = kind === 'invoice' ? salesTotals(doc).total : purchaseTotal(doc);
  const bal = kind === 'invoice' ? invoiceBalance(doc) : billBalance(doc);
  const t = todayISO();
  if (bal <= 0.004) return { key: 'paid', label: 'Lunas', bal: 0, total };
  const overdue = doc.dueDate && doc.dueDate < t;
  if (overdue) return { key: 'overdue', label: `Jatuh tempo ${daysBetween(doc.dueDate, t)} hari`, bal, total };
  if (bal < total) return { key: 'partial', label: 'Dibayar sebagian', bal, total };
  const dd = doc.dueDate ? daysBetween(t, doc.dueDate) : null;
  return { key: 'open', label: dd === 0 ? 'Jatuh tempo hari ini' : dd != null ? `Jatuh tempo ${dd} hari lagi` : 'Belum dibayar', bal, total };
}
function partyBalance(kind, id) {
  if (kind === 'customer') return sum(DB.invoices.filter(i => i.customerId === id), invoiceBalance);
  return sum(DB.bills.filter(b => b.vendorId === id), billBalance);
}
function qtyOnHand(item) {
  let q = num(item.qtyStart);
  for (const d of [...DB.invoices, ...DB.salesReceipts]) for (const l of d.lines) if (l.itemId === item.id) q -= num(l.qty);
  for (const d of [...DB.bills, ...DB.expenses]) for (const l of d.lines) if (l.itemId === item.id) q += num(l.qty);
  return round2(q);
}

/* ---------- Buku Besar (posting double-entry) ---------- */
function purchaseLineAccount(l) {
  if (l.itemId) {
    const it = getItem(l.itemId);
    if (!it) return null;
    return it.type === 'inventory' ? (sysAcct('inventory') || {}).id : it.expenseAcct;
  }
  return l.acct;
}
function ledger() {
  if (_ledger) return _ledger;
  const P = [];
  const add = (date, acct, dr, cr, src) => {
    dr = round2(dr); cr = round2(cr);
    if (!acct || (!dr && !cr)) return;
    if (dr < 0) { cr -= dr; dr = 0; } if (cr < 0) { dr -= cr; cr = 0; }
    P.push({ date, acct, dr, cr, ...src });
  };
  const AR = sysAcct('ar')?.id, AP = sysAcct('ap')?.id, TAX = sysAcct('tax')?.id, INV = sysAcct('inventory')?.id;
  const DISC = sysAcct('discount')?.id;
  const salesPost = (doc, type, debitAcct) => {
    const t = salesTotals(doc);
    const src = { type, id: doc.id, num: doc.number, name: partyName('customer', doc.customerId), memo: doc.memo || '' };
    add(doc.date, debitAcct, t.total, 0, src);
    for (const l of doc.lines) {
      const it = getItem(l.itemId);
      const amt = round2(num(l.qty) * num(l.rate));
      add(doc.date, it?.incomeAcct || sysAcct('income')?.id, 0, amt, { ...src, memo: l.desc || it?.name || '' });
      if (it && it.type === 'inventory' && num(it.cost)) {
        const c = round2(num(it.cost) * num(l.qty));
        add(doc.date, it.expenseAcct || sysAcct('cogs')?.id, c, 0, { ...src, memo: 'HPP ' + it.name });
        add(doc.date, INV, 0, c, { ...src, memo: 'HPP ' + it.name });
      }
    }
    add(doc.date, DISC, t.discount, 0, { ...src, memo: 'Diskon' });
    add(doc.date, TAX, 0, t.tax, { ...src, memo: DB.company.taxName || 'Pajak' });
  };
  for (const d of DB.invoices) salesPost(d, 'invoice', AR);
  for (const d of DB.salesReceipts) salesPost(d, 'salesReceipt', d.depositAcct);
  for (const p of DB.payments) {
    const amt = sum(p.applied || [], a => a.amount);
    const src = { type: 'payment', id: p.id, num: p.number, name: partyName('customer', p.customerId), memo: p.memo || '' };
    add(p.date, p.depositAcct, amt, 0, src); add(p.date, AR, 0, amt, src);
  }
  for (const b of DB.bills) {
    const src = { type: 'bill', id: b.id, num: b.number, name: partyName('vendor', b.vendorId), memo: b.memo || '' };
    for (const l of b.lines) add(b.date, purchaseLineAccount(l), lineAmount(l), 0, { ...src, memo: l.desc || src.memo });
    add(b.date, AP, 0, purchaseTotal(b), src);
  }
  for (const p of DB.billPayments) {
    const amt = sum(p.applied || [], a => a.amount);
    const src = { type: 'billPayment', id: p.id, num: p.number, name: partyName('vendor', p.vendorId), memo: p.memo || '' };
    add(p.date, AP, amt, 0, src); add(p.date, p.payAcct, 0, amt, src);
  }
  for (const e of DB.expenses) {
    const src = { type: 'expense', id: e.id, num: e.number, name: partyName(e.payeeType, e.payeeId), memo: e.memo || '' };
    for (const l of e.lines) add(e.date, purchaseLineAccount(l), lineAmount(l), 0, { ...src, memo: l.desc || src.memo });
    add(e.date, e.payAcct, 0, purchaseTotal(e), src);
  }
  for (const d of DB.deposits) {
    const src = { type: 'deposit', id: d.id, num: d.number, name: partyName(null, d.payeeId), memo: d.memo || '' };
    add(d.date, d.depositAcct, purchaseTotal(d), 0, src);
    for (const l of d.lines) add(d.date, l.acct, 0, lineAmount(l), { ...src, memo: l.desc || src.memo });
  }
  for (const t of DB.transfers) {
    const src = { type: 'transfer', id: t.id, num: t.number, name: '', memo: t.memo || '' };
    add(t.date, t.toAcct, num(t.amount), 0, src); add(t.date, t.fromAcct, 0, num(t.amount), src);
  }
  for (const j of DB.journals) {
    for (const l of j.lines) add(j.date, l.acct, num(l.debit), num(l.credit), { type: 'journal', id: j.id, num: j.number, name: partyName(null, l.partyId), memo: l.desc || j.memo || '' });
  }
  P.sort((a, b) => a.date.localeCompare(b.date));
  _ledger = P;
  return P;
}
/* Saldo akun (dalam arah saldo normalnya) */
function acctBalance(acctId, from = null, to = null) {
  const a = getAcct(acctId); if (!a) return 0;
  let s = 0;
  for (const p of ledger()) {
    if (p.acct !== acctId) continue;
    if (from && p.date < from) continue;
    if (to && p.date > to) continue;
    s += p.dr - p.cr;
  }
  return round2(isDebitNormal(a.type) ? s : -s);
}
function balancesMap(from = null, to = null) {
  const m = {};
  for (const p of ledger()) {
    if (from && p.date < from) continue;
    if (to && p.date > to) continue;
    m[p.acct] = (m[p.acct] || 0) + p.dr - p.cr;
  }
  const out = {};
  for (const a of DB.accounts) out[a.id] = round2(isDebitNormal(a.type) ? (m[a.id] || 0) : -(m[a.id] || 0));
  return out;
}
function fiscalYearStart(asOf) {
  const fm = DB.company.fiscalStartMonth || 1;
  let y = +asOf.slice(0, 4);
  if (+asOf.slice(5, 7) < fm) y--;
  return `${y}-${String(fm).padStart(2, '0')}-01`;
}
function plSummary(from, to) {
  const b = balancesMap(from, to);
  const r = { income: 0, oi: 0, cogs: 0, expense: 0, oe: 0 };
  for (const a of DB.accounts) if (r[a.type] !== undefined) r[a.type] += b[a.id];
  r.gross = r.income - r.cogs;
  r.net = r.gross - r.expense + r.oi - r.oe;
  return r;
}

/* ---------- CRUD transaksi ---------- */
async function saveTxn(type, doc) {
  if (!doc.id) { doc.id = uid(); doc.created = new Date().toISOString(); }
  const saved = await putRecord(COLLECTION[type], doc);
  if (saved.number) bumpNumber(type, saved.number);
  return saved;
}
async function deleteTxn(type, id) {
  await delRecord(COLLECTION[type], id);
}
function txnRefs(type, id) {
  if (type === 'invoice') return DB.payments.filter(p => (p.applied || []).some(a => a.docId === id));
  if (type === 'bill') return DB.billPayments.filter(p => (p.applied || []).some(a => a.docId === id));
  return [];
}
function getTxn(type, id) { return byId(COLLECTION[type], id); }
function allTxns() {
  const out = [];
  const push = (type, d, extra) => out.push({ type, id: d.id, date: d.date, num: d.number, ...extra });
  DB.invoices.forEach(d => { const s = docStatus('invoice', d); push('invoice', d, { party: partyName('customer', d.customerId), partyId: d.customerId, total: s.total, balance: s.bal, status: s, due: d.dueDate, memo: d.memo }); });
  DB.salesReceipts.forEach(d => push('salesReceipt', d, { party: partyName('customer', d.customerId), partyId: d.customerId, total: salesTotals(d).total, balance: 0, status: { key: 'paid', label: 'Lunas' }, memo: d.memo }));
  DB.payments.forEach(d => push('payment', d, { party: partyName('customer', d.customerId), partyId: d.customerId, total: sum(d.applied || [], a => a.amount), balance: 0, status: { key: 'closed', label: 'Selesai' }, memo: d.memo }));
  DB.bills.forEach(d => { const s = docStatus('bill', d); push('bill', d, { party: partyName('vendor', d.vendorId), partyId: d.vendorId, total: s.total, balance: s.bal, status: s, due: d.dueDate, memo: d.memo }); });
  DB.billPayments.forEach(d => push('billPayment', d, { party: partyName('vendor', d.vendorId), partyId: d.vendorId, total: sum(d.applied || [], a => a.amount), balance: 0, status: { key: 'closed', label: 'Selesai' }, memo: d.memo }));
  DB.expenses.forEach(d => push('expense', d, { party: partyName(d.payeeType, d.payeeId), partyId: d.payeeId, total: purchaseTotal(d), balance: 0, status: { key: 'paid', label: 'Dibayar' }, memo: d.memo, acct: d.payAcct }));
  DB.deposits.forEach(d => push('deposit', d, { party: partyName(null, d.payeeId), partyId: d.payeeId, total: purchaseTotal(d), balance: 0, status: { key: 'closed', label: 'Selesai' }, memo: d.memo }));
  DB.transfers.forEach(d => push('transfer', d, { party: `${acctName(d.fromAcct)} → ${acctName(d.toAcct)}`, total: num(d.amount), balance: 0, status: { key: 'closed', label: 'Selesai' }, memo: d.memo }));
  DB.journals.forEach(d => push('journal', d, { party: '', total: sum(d.lines, l => l.debit), balance: 0, status: { key: 'closed', label: 'Selesai' }, memo: d.memo }));
  return out.sort((a, b) => b.date.localeCompare(a.date) || String(b.num).localeCompare(String(a.num)));
}
