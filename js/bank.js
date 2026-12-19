'use strict';
/* =========================================================
   Logika perbankan: parser CSV mutasi, pencocokan, aturan, rekonsiliasi
   ========================================================= */

/* ---------- CSV ---------- */
function detectDelimiter(text) {
  const lines = text.split(/\r?\n/).filter(l => l.trim()).slice(0, 30);
  let best = ',', score = -1;
  for (const d of [',', ';', '\t', '|']) {
    const counts = lines.map(l => splitCSVLine(l, d).length);
    const common = counts.filter(c => c > 1);
    const s = common.length ? common.length * 10 + Math.max(...common) : 0;
    if (s > score) { score = s; best = d; }
  }
  return best;
}
function splitCSVLine(line, d) { return parseCSV(line, d)[0] || []; }
function parseCSV(text, d = ',') {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === d) { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows.map(r => r.map(c => c.trim())).filter(r => r.some(c => c !== ''));
}

/* ---------- Angka & tanggal dari mutasi bank ---------- */
function guessNumberFormat(samples) {
  let id = 0, en = 0;
  for (let s of samples) {
    s = String(s || '').replace(/[^\d.,]/g, '');
    if (/,\d{1,2}$/.test(s) || /\.\d{3}(\.\d{3})*(,|$)/.test(s) && !/,\d{3}/.test(s)) id++;
    if (/\.\d{1,2}$/.test(s) || /,\d{3}(,\d{3})*(\.|$)/.test(s)) en++;
  }
  return id > en ? 'id' : 'en';
}
/* Mengembalikan {v, sign} — sign -1 bila ada penanda negatif / DB */
function parseAmount(raw, fmt = 'id') {
  let s = String(raw ?? '').trim();
  if (!s) return null;
  let sign = 1;
  if (/^\(.*\)$/.test(s)) { sign = -1; s = s.slice(1, -1); }
  if (/(^|\s)(DB|D|DR|DEBET|DEBIT)\.?$/i.test(s)) { sign = -1; s = s.replace(/(DB|DR|DEBET|DEBIT|D)\.?$/i, ''); }
  else if (/(^|\s)(CR|K|KR|KREDIT|CREDIT)\.?$/i.test(s)) { s = s.replace(/(CR|KR|KREDIT|CREDIT|K)\.?$/i, ''); }
  if (/^-|-$/.test(s.replace(/\s/g, ''))) sign = -sign;
  s = s.replace(/[^\d.,]/g, '');
  if (!s) return null;
  s = fmt === 'id' ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  const v = parseFloat(s);
  return isNaN(v) ? null : { v: round2(v), sign };
}
const MONTH_NAMES = { jan: 1, feb: 2, mar: 3, apr: 4, mei: 5, may: 5, jun: 6, jul: 7, agu: 8, agt: 8, aug: 8, sep: 9, okt: 10, oct: 10, nov: 11, des: 12, dec: 12 };
function parseBankDate(raw, order = 'dmy') {
  let s = String(raw ?? '').trim().replace(/^'/, '');
  if (!s) return null;
  s = s.split(/[ T]\d{1,2}:\d{2}/)[0].trim();
  let y, m, d;
  let mm = s.match(/^(\d{1,2})[\s\-/.]+([A-Za-z]{3,})[\s\-/.,]+(\d{2,4})$/); // 05 Des 2026
  if (mm) { d = +mm[1]; m = MONTH_NAMES[mm[2].slice(0, 3).toLowerCase()]; y = +mm[3]; }
  else if ((mm = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/))) { y = +mm[1]; m = +mm[2]; d = +mm[3]; }
  else if ((mm = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/))) {
    const a = +mm[1], b = +mm[2]; y = +mm[3];
    if (order === 'mdy') { m = a; d = b; } else { d = a; m = b; }
  } else if ((mm = s.match(/^(\d{1,2})[-/.](\d{1,2})$/))) { // tanpa tahun (mis. ekspor BCA "05/12")
    const a = +mm[1], b = +mm[2];
    if (order === 'mdy') { m = a; d = b; } else { d = a; m = b; }
    const t = todayISO(); y = +t.slice(0, 4); if (m > +t.slice(5, 7)) y--;
  } else if ((mm = s.match(/^(\d{4})(\d{2})(\d{2})$/))) { y = +mm[1]; m = +mm[2]; d = +mm[3]; }
  else return null;
  if (y < 100) y += 2000;
  if (!m || m > 12 || !d || d > 31) return null;
  const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return isoDate(parseISO(iso)) === iso ? iso : null;
}
function guessDateOrder(samples) {
  for (const s of samples) {
    const m = String(s || '').replace(/^'/, '').match(/^(\d{1,2})[-/.](\d{1,2})/);
    if (m && +m[1] > 12) return 'dmy';
    if (m && +m[2] > 12) return 'mdy';
  }
  return 'dmy';
}

/* Tebak baris header & pemetaan kolom */
const COL_HINTS = {
  date: /^(tgl|tanggal|date|trans(action)?\s*date|posting\s*date|tgl\.?\s*transaksi|value\s*date)/i,
  desc: /(keterangan|deskripsi|description|uraian|remark|narrative|details?|berita|transaksi)$/i,
  amount: /^(jumlah|amount|nominal|mutasi|nilai)/i,
  out: /(debet|debit|keluar|withdraw|penarikan|pengeluaran|db)$/i,
  in: /(kredit|credit|masuk|deposit|setoran|penerimaan|cr)$/i,
  dbcr: /^(db\s*\/\s*cr|d\/k|dk|tipe|type|jenis|cr\/db)$/i,
  ref: /(ref|no\.?\s*ref|referensi|cheque|cek|no\.?\s*transaksi)/i,
};
function guessMapping(rows) {
  let headerIdx = -1;
  for (let i = 0; i < Math.min(rows.length, 25); i++) {
    const r = rows[i];
    if (r.some(c => COL_HINTS.date.test(c)) && r.length >= 3) { headerIdx = i; break; }
  }
  if (headerIdx < 0) { // tanpa header: baris pertama yang memuat tanggal
    const i = rows.findIndex(r => r.some(c => parseBankDate(c)));
    headerIdx = i > 0 ? i - 1 : -1;
  }
  const head = headerIdx >= 0 ? rows[headerIdx] : [];
  const find = (re, except = []) => head.findIndex((h, i) => re.test(h) && !except.includes(i));
  const map = { headerIdx, date: find(COL_HINTS.date), desc: -1, amount: -1, out: -1, in: -1, dbcr: -1, ref: -1, mode: 'single', invert: false };
  map.desc = find(COL_HINTS.desc, [map.date]);
  map.dbcr = find(COL_HINTS.dbcr);
  map.out = find(COL_HINTS.out, [map.dbcr]);
  map.in = find(COL_HINTS.in, [map.dbcr, map.out]);
  map.amount = find(COL_HINTS.amount);
  map.ref = find(COL_HINTS.ref, [map.date, map.desc]);
  const data = rows.slice(headerIdx + 1);
  const ncol = Math.max(...rows.map(r => r.length));
  if (map.date < 0) for (let c = 0; c < ncol; c++) if (data.slice(0, 5).filter(r => parseBankDate(r[c])).length >= 3) { map.date = c; break; }
  if (map.desc < 0) { let best = -1, len = 0; for (let c = 0; c < ncol; c++) { if (c === map.date) continue; const l = data.slice(0, 10).reduce((s, r) => s + (/[a-z]/i.test(r[c] || '') ? (r[c] || '').length : 0), 0); if (l > len) { len = l; best = c; } } map.desc = best; }
  if (map.dbcr < 0) { // kolom penanda DB/CR tanpa judul (mis. ekspor KlikBCA)
    for (let c = 0; c < ncol; c++) {
      if ([map.date, map.desc, map.out, map.in].includes(c)) continue;
      const vals = data.slice(0, 30).map(r => r[c] || '').filter(Boolean);
      if (vals.length >= 2 && vals.filter(v => /^(DB|CR|D|K|DR|DEBET|DEBIT|KREDIT|CREDIT)$/i.test(v)).length >= vals.length * 0.8) { map.dbcr = c; break; }
    }
  }
  if (map.out >= 0 && map.in >= 0) map.mode = 'split';
  else if (map.amount >= 0 && map.dbcr >= 0) map.mode = 'indicator';
  else if (map.amount < 0) { // kolom angka pertama selain saldo
    for (let c = 0; c < ncol; c++) { if ([map.date, map.desc, map.dbcr].includes(c) || /saldo|balance/i.test(head[c] || '')) continue; const n = Math.min(5, data.length); if (n && data.slice(0, n).filter(r => parseAmount(r[c])).length >= Math.max(1, n - 1)) { map.amount = c; break; } }
    if (map.dbcr >= 0 && map.amount >= 0) map.mode = 'indicator';
  }
  const amtSamples = data.slice(0, 30).flatMap(r => [r[map.amount], r[map.out], r[map.in]]).filter(Boolean);
  map.numFmt = guessNumberFormat(amtSamples);
  map.dateOrder = guessDateOrder(data.slice(0, 30).map(r => r[map.date]));
  return map;
}
/* Terapkan pemetaan → baris mutasi {date, desc, ref, amount(+masuk/-keluar), error} */
function applyMapping(rows, map) {
  const out = [];
  rows.slice(map.headerIdx + 1).forEach((r, i) => {
    const line = { row: map.headerIdx + 2 + i, date: parseBankDate(r[map.date], map.dateOrder), desc: (r[map.desc] || '').replace(/\s+/g, ' ').trim(), ref: map.ref >= 0 ? (r[map.ref] || '') : '', amount: null };
    if (map.mode === 'split') {
      const o = parseAmount(r[map.out], map.numFmt), n = parseAmount(r[map.in], map.numFmt);
      const ov = o ? o.v : 0, nv = n ? n.v : 0;
      if (o || n) line.amount = round2(nv - ov);
    } else {
      const a = parseAmount(r[map.amount], map.numFmt);
      if (a) {
        let sign = a.sign;
        if (map.mode === 'indicator') sign = /^(d|db|dr|debet|debit|k?eluar)/i.test(r[map.dbcr] || '') ? -1 : 1;
        line.amount = round2(a.v * sign);
      }
    }
    if (map.invert && line.amount != null) line.amount = -line.amount;
    if (!line.date && !line.amount) return; // baris kosong / ringkasan
    if (!line.date) line.error = 'Tanggal tidak terbaca';
    else if (line.amount == null || line.amount === 0) line.error = 'Jumlah tidak terbaca';
    out.push(line);
  });
  return out;
}
const bankFingerprint = (acct, l) => [acct, l.date, round2(l.amount), String(l.desc || '').toLowerCase().replace(/\s+/g, ' ').slice(0, 60)].join('|');

/* ---------- Transaksi buku per akun bank (dikelompokkan per transaksi) ---------- */
/* amt = efek kas (debit - kredit): + uang masuk / pembayaran kartu kredit */
function bankTxns(acctId) {
  const g = new Map();
  for (const p of ledger()) {
    if (p.acct !== acctId) continue;
    const k = p.type + ':' + p.id;
    const x = g.get(k) || { key: k, type: p.type, id: p.id, date: p.date, num: p.num, name: p.name, memo: p.memo, amt: 0 };
    x.amt = round2(x.amt + p.dr - p.cr);
    g.set(k, x);
  }
  return [...g.values()].filter(x => x.amt !== 0).sort((a, b) => a.date.localeCompare(b.date));
}

/* ---------- Status rekonsiliasi ---------- */
function reconciledMap(acctId) {
  const m = new Map();
  for (const r of DB.reconciliations) if (r.acct === acctId && r.status === 'done') for (const c of r.cleared) m.set(c.k, { amt: c.amt, rec: r });
  return m;
}
function lastReconciliation(acctId) {
  return DB.reconciliations.filter(r => r.acct === acctId && r.status === 'done').sort((a, b) => b.statementDate.localeCompare(a.statementDate) || String(b.completedAt).localeCompare(String(a.completedAt)))[0] || null;
}
function draftReconciliation(acctId) { return DB.reconciliations.find(r => r.acct === acctId && r.status === 'draft') || null; }
function matchedKeys(acctId) {
  const s = new Set();
  for (const l of DB.bankLines) if (l.acct === acctId && l.status !== 'review' && l.status !== 'excluded' && l.txnKey) s.add(l.txnKey);
  return s;
}
/* Akun-akun tempat transaksi ini sudah direkonsiliasi */
function reconciledIn(type, id) {
  const k = type + ':' + id, out = [];
  for (const r of DB.reconciliations) if (r.status === 'done' && r.cleared.some(c => c.k === k) && !out.includes(r.acct)) out.push(r.acct);
  return out;
}
/* Transaksi yang sudah direkonsiliasi tetapi jumlahnya berubah sejak itu */
function reconDiscrepancies(acctId) {
  const cur = new Map(bankTxns(acctId).map(t => [t.key, t]));
  const out = [];
  for (const [k, v] of reconciledMap(acctId)) {
    const now = cur.get(k);
    const nowAmt = now ? now.amt : 0;
    if (round2(nowAmt - v.amt) !== 0) out.push({ key: k, was: v.amt, now: nowAmt, txn: now, rec: v.rec });
  }
  return out;
}

/* ---------- Aturan & saran ---------- */
function ruleFor(line) {
  const d = String(line.desc || '').toLowerCase();
  return DB.bankRules.filter(r => r.active !== false && (!r.acct || r.acct === line.acct) && (r.direction === 'any' || !r.direction || (r.direction === 'in') === (line.amount > 0)) && r.contains && d.includes(r.contains.toLowerCase()))
    .sort((a, b) => (b.contains.length - a.contains.length))[0] || null;
}
function learnedCategory(line) {
  const words = String(line.desc || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 2 && !/^\d+$/.test(w)).slice(0, 3).join(' ');
  if (!words) return null;
  const prev = DB.bankLines.filter(l => l.status === 'added' && l.category && Math.sign(l.amount) === Math.sign(line.amount) && String(l.desc).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 2 && !/^\d+$/.test(w)).slice(0, 3).join(' ') === words)
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  return prev ? { acct: prev.category, payee: prev.payee || '' } : null;
}
/* Kandidat kecocokan untuk satu baris mutasi */
function matchCandidates(line, taken) {
  const out = [];
  for (const t of bankTxns(line.acct)) {
    if (taken.has(t.key) || round2(t.amt - line.amount) !== 0) continue;
    const dd = Math.abs(daysBetween(t.date, line.date));
    if (dd <= 10) out.push({ kind: 'txn', key: t.key, score: dd, label: `${TXN_TYPES[t.type].label} ${t.num || ''} · ${fmtDate(t.date)}${t.name ? ' · ' + t.name : ''}`, t });
  }
  const amt = Math.abs(line.amount);
  if (line.amount > 0) {
    for (const inv of DB.invoices) { if (curOf(inv) !== HOME_CUR) continue; const b = invoiceBalance(inv); if (b > 0 && round2(b - amt) === 0) out.push({ kind: 'invoice', id: inv.id, score: 20, label: `Terima pembayaran Faktur ${inv.number} · ${partyName('customer', inv.customerId)}` }); }
  } else {
    for (const bill of DB.bills) { if (curOf(bill) !== HOME_CUR) continue; const b = billBalance(bill); if (b > 0 && round2(b - amt) === 0) out.push({ kind: 'bill', id: bill.id, score: 20, label: `Bayar Tagihan ${bill.number || ''} · ${partyName('vendor', bill.vendorId)}` }); }
  }
  return out.sort((a, b) => a.score - b.score).slice(0, 6);
}

/* Bangun operasi untuk menerapkan keputusan atas satu baris mutasi */
function buildLineOps(line, decision, payee) {
  const acct = getAcct(line.acct), amt = Math.abs(line.amount), ops = [];
  const upd = Object.assign({}, line, { payee: payee || '' });
  const memo = line.desc.slice(0, 120);
  if (decision.startsWith('match:')) {
    upd.status = 'matched'; upd.txnKey = decision.slice(6);
  } else if (decision.startsWith('invoice:')) {
    const inv = getTxn('invoice', decision.slice(8));
    const doc = { id: uid(), number: nextNumber('payment'), date: line.date, customerId: inv.customerId, depositAcct: acct.id, method: 'Transfer Bank', memo, amount: amt, applied: [{ docId: inv.id, amount: amt }], created: new Date().toISOString(), fromBank: line.id };
    bumpNumber('payment', doc.number); ops.push({ coll: 'payments', data: doc });
    upd.status = 'added'; upd.txnKey = 'payment:' + doc.id;
  } else if (decision.startsWith('bill:')) {
    const bill = getTxn('bill', decision.slice(5));
    const doc = { id: uid(), number: nextNumber('billPayment'), date: line.date, vendorId: bill.vendorId, payAcct: acct.id, method: 'Transfer Bank', memo, amount: amt, applied: [{ docId: bill.id, amount: amt }], created: new Date().toISOString(), fromBank: line.id };
    bumpNumber('billPayment', doc.number); ops.push({ coll: 'billPayments', data: doc });
    upd.status = 'added'; upd.txnKey = 'billPayment:' + doc.id;
  } else if (decision.startsWith('cat:')) {
    const cat = getAcct(decision.slice(4));
    if (!cat) throw new Error('Kategori tidak ditemukan');
    const [pt, pid] = (payee || ':').split(':');
    let type, doc;
    if (isPayAcct(cat)) {
      type = 'transfer';
      doc = { id: uid(), number: nextNumber('transfer'), date: line.date, fromAcct: line.amount < 0 ? acct.id : cat.id, toAcct: line.amount < 0 ? cat.id : acct.id, amount: amt, memo };
    } else if (line.amount < 0) {
      type = 'expense';
      doc = { id: uid(), number: nextNumber('expense'), date: line.date, payeeType: pt || '', payeeId: pid || '', payAcct: acct.id, method: 'Transfer Bank', memo, lines: [{ acct: cat.id, desc: memo, qty: 1, rate: amt }] };
    } else {
      type = 'deposit';
      doc = { id: uid(), number: nextNumber('deposit'), date: line.date, depositAcct: acct.id, payeeId: pid || '', memo, lines: [{ acct: cat.id, desc: memo, qty: 1, rate: amt }] };
    }
    doc.created = new Date().toISOString(); doc.fromBank = line.id;
    bumpNumber(type, doc.number);
    ops.push({ coll: COLLECTION[type], data: doc });
    upd.status = 'added'; upd.txnKey = type + ':' + doc.id; upd.category = cat.id;
  } else throw new Error('Pilih kategori atau kecocokan');
  upd.decidedAt = new Date().toISOString();
  upd.decidedBy = API.user?.name || '';
  ops.push({ coll: 'bankLines', data: upd });
  return ops;
}
