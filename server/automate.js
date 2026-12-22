'use strict';
/* =========================================================
   Batch X (server): aturan otomatisasi "jika–maka" dan
   dukungan kepatuhan UU PDP (pembersihan riwayat data pribadi)
   ========================================================= */
const AUTO_USER = 'automation';
const SALES = new Set(['invoices', 'salesReceipts', 'estimates', 'salesOrders', 'creditMemos']);
const PURCH = new Set(['bills', 'expenses', 'purchaseOrders', 'vendorCredits']);
const PAYS = new Set(['payments', 'billPayments', 'deposits', 'transfers']);
const TRIGGER_COLLS = ['invoices', 'salesReceipts', 'estimates', 'salesOrders', 'bills', 'expenses', 'purchaseOrders', 'payments', 'billPayments', 'customers', 'vendors', 'items', 'journals', 'expenseClaims'];
const ACTIONS = ['notify', 'email', 'setField', 'flag', 'webhook'];
const num = v => Number(v) || 0, r2 = v => Math.round(v * 100) / 100;

function docTotal(coll, d) {
  if (!d) return 0;
  if (PAYS.has(coll)) return d.amount != null && d.amount !== '' ? num(d.amount) : (d.applied || []).reduce((a, x) => a + num(x.amount), 0);
  if (coll === 'journals') return r2((d.lines || []).reduce((a, l) => a + num(l.debit), 0));
  if (!Array.isArray(d.lines)) return num(d.total ?? d.amount);
  let sub = 0, taxable = 0;
  for (const l of d.lines) { const a = r2(num(l.qty ?? 1) * num(l.rate ?? l.amount)); sub += a; if (l.taxable) taxable += a; }
  const disc = SALES.has(coll) ? num(d.discountPct) : 0;
  return r2(sub * (1 - disc / 100) + taxable * (1 - disc / 100) * num(d.taxRate) / 100);
}
const dayDiff = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000);
function fieldVal(coll, d, f, today, aux = {}) {
  if (!d) return undefined;
  if (f === '$total') return docTotal(coll, d);
  if (f === '$balance') return r2(docTotal(coll, d) - (aux.paid ? aux.paid(coll, d.id) : 0));
  if (f === '$overdueDays') return d.dueDate ? Math.max(0, dayDiff(today, d.dueDate)) : 0;
  if (f === '$party') return d.customerId || d.vendorId || d.payeeId || '';
  return String(f || '').split('.').reduce((o, k) => (o == null ? undefined : o[k]), d);
}
function testCond(c, coll, d, prev, today, aux) {
  const v = fieldVal(coll, d, c.field, today, aux), w = c.value;
  const isNum = typeof v === 'number' || (v != null && v !== '' && !isNaN(v) && !isNaN(w) && w !== '');
  const a = isNum ? num(v) : String(v ?? '').toLowerCase(), b = isNum ? num(w) : String(w ?? '').toLowerCase();
  switch (c.op) {
    case '>': return isNum && a > b; case '>=': return isNum && a >= b; case '<': return isNum && a < b; case '<=': return isNum && a <= b;
    case '=': return a === b; case '!=': return a !== b;
    case 'contains': return String(v ?? '').toLowerCase().includes(String(w ?? '').toLowerCase());
    case 'empty': return v == null || v === '' || (Array.isArray(v) && !v.length);
    case 'notEmpty': return !(v == null || v === '' || (Array.isArray(v) && !v.length));
    case 'changed': return !!prev && JSON.stringify(fieldVal(coll, prev, c.field, today)) !== JSON.stringify(v);
    default: return false;
  }
}
function matches(rule, coll, d, prev, today, aux) {
  const conds = (rule.conds || []).filter(c => c && c.field && c.op);
  if (!conds.length) return true;
  const r = conds.map(c => testCond(c, coll, d, prev, today, aux));
  return rule.match === 'any' ? r.some(Boolean) : r.every(Boolean);
}

function init(X) {
  const { db, on, needRole, bad, HttpError, now, audit, listRecs, getRec, writeRecord, fireHooks, getCompany, kvGet, kvSet, notify, sendMail, smtpCfg, publicUrl } = X;
  const fetchImpl = X.fetch || globalThis.fetch;
  db.exec(`CREATE TABLE IF NOT EXISTS automation_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT, company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      rule_id TEXT, rule_name TEXT, coll TEXT, rec_id TEXT, at TEXT NOT NULL, status TEXT, detail TEXT);
    CREATE INDEX IF NOT EXISTS automation_log_company ON automation_log(company_id, id);`);
  const today = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
  /* Pelunasan per dokumen (pembayaran + PPh dipotong), dihitung sekali per putaran */
  function auxFor(cid) {
    const cache = {};
    const paid = (coll, id) => {
      const src = coll === 'invoices' ? 'payments' : coll === 'bills' ? 'billPayments' : null; if (!src) return 0;
      if (!cache[src]) { const m = cache[src] = new Map(); for (const p of listRecs(cid, src)) for (const a of p.applied || []) m.set(a.docId, (m.get(a.docId) || 0) + num(a.amount) + num(a.pph)); }
      return cache[src].get(id) || 0;
    };
    return { paid };
  }
  const sysUser = cid => ({ id: AUTO_USER, company_id: cid, name: 'Otomatisasi', email: '', role: 'admin', active: 1 });
  const log = (cid, rule, coll, id, status, detail) => db.prepare('INSERT INTO automation_log (company_id, rule_id, rule_name, coll, rec_id, at, status, detail) VALUES (?,?,?,?,?,?,?,?)')
    .run(cid, rule.id, String(rule.name || '').slice(0, 120), coll, id, now(), status, String(detail || '').slice(0, 500));
  function partyName(cid, d) {
    const p = d.customerId ? getRec(cid, 'customers', d.customerId) : d.vendorId ? getRec(cid, 'vendors', d.vendorId) : null;
    return p ? (p.company || p.name || '') : (d.name || d.payee || '');
  }
  function render(cid, tpl, coll, d) {
    const money = v => 'Rp ' + Math.round(num(v)).toLocaleString('id-ID');
    const vals = { number: d.number || d.name || d.id, total: money(docTotal(coll, d)), date: d.date || '', due: d.dueDate || '', memo: d.memo || '', party: partyName(cid, d), status: d.status || '' };
    return String(tpl || '').replace(/\{(\w+)\}/g, (m, k) => (k in vals ? vals[k] : m)).slice(0, 1000);
  }
  const link = (coll, d) => `${publicUrl || ''}/#/${coll === 'customers' ? 'customer/' + d.id : coll === 'vendors' ? 'vendor/' + d.id : ''}`;
  function patchRecord(cid, coll, id, fn) {
    const row = db.prepare('SELECT data, rev FROM records WHERE company_id = ? AND coll = ? AND id = ? AND deleted = 0').get(cid, coll, id);
    if (!row) throw new Error('dokumen tidak ditemukan');
    const cur = JSON.parse(row.data), next = fn(structuredClone(cur));
    if (JSON.stringify(next) === JSON.stringify(cur)) return false;
    const ctx = { changes: [] };
    X.tx(() => writeRecord(sysUser(cid), coll, id, next, row.rev, ctx));
    fireHooks(cid, ctx.changes);
    return true;
  }
  async function runAction(cid, rule, a, coll, d) {
    const text = render(cid, a.text || a.body || `${rule.name}: {number} {party} {total}`, coll, d);
    switch (a.type) {
      case 'notify': return `push ke ${await notify(cid, 'automation', { title: String(rule.name || 'Otomatisasi').slice(0, 80), body: text, url: link(coll, d), tag: 'auto-' + rule.id + '-' + d.id }, { roles: a.roles?.length ? a.roles : null })} perangkat`;
      case 'email': {
        const to = String(a.to || '').split(/[,;\s]+/).filter(x => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)).slice(0, 10);
        if (!to.length) throw new Error('alamat email tidak valid');
        await sendMail(smtpCfg(cid), { to: to.join(', '), subject: render(cid, a.subject || rule.name, coll, d), text });
        return 'email ke ' + to.join(', ');
      }
      case 'setField': {
        const f = String(a.field || ''); if (!/^[A-Za-z][\w]{0,40}$/.test(f) || ['id', 'number', 'lines', 'date', 'applied', 'customerId', 'vendorId'].includes(f)) throw new Error('kolom tidak boleh diubah: ' + f);
        const val = a.value === 'true' ? true : a.value === 'false' ? false : a.value;
        return patchRecord(cid, coll, d.id, x => { x[f] = val; return x; }) ? `${f} = ${a.value}` : 'tidak berubah';
      }
      case 'flag': return patchRecord(cid, coll, d.id, x => { const fl = (x.autoFlags || []).filter(z => z.rule !== rule.id); fl.push({ rule: rule.id, text, at: now() }); x.autoFlags = fl.slice(-10); return x; }) ? 'ditandai' : 'sudah ditandai';
      case 'webhook': {
        const url = String(a.url || ''); if (!/^https:\/\//.test(url)) throw new Error('URL webhook harus https');
        const ac = new AbortController(), t = setTimeout(() => ac.abort(), 10000);
        try { const r = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'BukuKas-Automation' }, body: JSON.stringify({ rule: { id: rule.id, name: rule.name }, coll, id: d.id, data: d, text, at: now() }), signal: ac.signal }); return 'webhook ' + r.status; }
        finally { clearTimeout(t); }
      }
      default: throw new Error('aksi tidak dikenal');
    }
  }
  async function fire(cid, rule, coll, d) {
    const out = [];
    let ok = true;
    for (const a of (rule.actions || []).filter(a => ACTIONS.includes(a?.type)).slice(0, 5)) {
      try { out.push(await runAction(cid, rule, a, coll, d)); } catch (e) { ok = false; out.push(`${a.type}: gagal (${e.message})`); }
    }
    log(cid, rule, coll, d.id, ok ? 'ok' : 'error', out.join('; '));
  }
  const rulesOf = (cid, kind) => listRecs(cid, 'automations').filter(r => r.active !== false && r.trigger && TRIGGER_COLLS.includes(r.trigger.coll) && (kind === 'daily' ? r.trigger.on === 'daily' : r.trigger.on !== 'daily'));
  /* Dipanggil setelah data tersimpan; edge-triggered: hanya saat kondisi baru terpenuhi */
  function onChanges(cid, changes) {
    const list = (changes || []).filter(c => c.action !== 'delete' && c.by !== AUTO_USER && TRIGGER_COLLS.includes(c.coll));
    if (!list.length) return;
    let rules; try { rules = rulesOf(cid, 'event'); } catch (_) { return; }
    if (!rules.length) return;
    const T = today(), jobs = [], aux = auxFor(cid);
    for (const c of list) for (const r of rules) {
      if (r.trigger.coll !== c.coll) continue;
      const act = c.prev ? 'update' : 'create';
      if (r.trigger.on && r.trigger.on !== 'any' && r.trigger.on !== act) continue;
      if (!matches(r, c.coll, c.data, c.prev, T, aux)) continue;
      if (c.prev && !(r.conds || []).some(x => x.op === 'changed') && matches(r, c.coll, c.prev, null, T, aux)) continue;
      jobs.push([r, c]);
    }
    (async () => { for (const [r, c] of jobs.slice(0, 50)) await fire(cid, r, c.coll, c.data); })().catch(e => console.error(e));
  }
  /* Aturan harian (mis. faktur lewat jatuh tempo > N hari): sekali per dokumen per aturan */
  async function runDaily(onlyCid) {
    const cids = onlyCid ? [onlyCid] : db.prepare('SELECT id FROM companies').all().map(r => r.id);
    let fired = 0;
    for (const cid of cids) {
      const rules = rulesOf(cid, 'daily'); if (!rules.length) continue;
      const done = new Set(kvGet(cid, 'autoFired') || []), T = today(), aux = auxFor(cid);
      for (const r of rules) for (const d of listRecs(cid, r.trigger.coll)) {
        const k = r.id + ':' + d.id; if (done.has(k) || !matches(r, r.trigger.coll, d, null, T, aux)) continue;
        done.add(k); await fire(cid, r, r.trigger.coll, d); fired++;
        if (fired > 500) break;
      }
      kvSet(cid, 'autoFired', [...done].slice(-5000));
    }
    return fired;
  }
  on('GET', '/api/automations/log', true, ({ user, query }) => {
    needRole(user, 'admin', 'standard');
    const lim = Math.min(500, Math.max(1, +query.get('limit') || 100));
    const rows = query.get('rule') ? db.prepare('SELECT * FROM automation_log WHERE company_id = ? AND rule_id = ? ORDER BY id DESC LIMIT ?').all(user.company_id, String(query.get('rule')), lim)
      : db.prepare('SELECT * FROM automation_log WHERE company_id = ? ORDER BY id DESC LIMIT ?').all(user.company_id, lim);
    return { log: rows.map(({ company_id, ...r }) => r) };
  });
  /* Uji coba: dokumen yang saat ini memenuhi kondisi (tanpa menjalankan aksi) */
  on('POST', '/api/automations/test', true, ({ user, body }) => {
    needRole(user, 'admin', 'standard');
    const rule = body.rule || {}; if (!TRIGGER_COLLS.includes(rule.trigger?.coll)) throw bad('Pemicu tidak valid');
    const T = today(), aux = auxFor(user.company_id), recs = listRecs(user.company_id, rule.trigger.coll).filter(d => matches(rule, rule.trigger.coll, d, null, T, aux));
    return { count: recs.length, sample: recs.slice(0, 20).map(d => ({ id: d.id, number: d.number || d.name || d.id, total: docTotal(rule.trigger.coll, d), date: d.date || '' })) };
  });
  on('POST', '/api/automations/run-daily', true, async ({ user }) => { needRole(user, 'admin'); return { fired: await runDaily(user.company_id) }; });

  /* ---------- UU PDP: hapus jejak data pribadi di riwayat & log ---------- */
  const PDP_COLLS = new Set(['customers', 'vendors', 'employees']);
  on('GET', '/api/pdp/traces', true, ({ user, query }) => {
    needRole(user, 'admin');
    const coll = String(query.get('coll') || ''), id = String(query.get('id') || ''), email = String(query.get('email') || '').trim().toLowerCase();
    if (!PDP_COLLS.has(coll)) throw bad('Jenis subjek tidak valid');
    const cid = user.company_id;
    return {
      history: db.prepare('SELECT COUNT(*) n FROM record_history WHERE company_id = ? AND coll = ? AND rec_id = ?').get(cid, coll, id).n,
      audit: db.prepare('SELECT COUNT(*) n FROM audit WHERE company_id = ? AND coll = ? AND rec_id = ?').get(cid, coll, id).n,
      emails: email ? db.prepare('SELECT COUNT(*) n FROM email_log WHERE company_id = ? AND lower(to_addr) LIKE ?').get(cid, '%' + email.replace(/[%_]/g, '') + '%').n : 0,
    };
  });
  on('POST', '/api/pdp/purge', true, ({ user, body }) => {
    needRole(user, 'admin');
    const coll = String(body.coll || ''), id = String(body.id || ''), email = String(body.email || '').trim().toLowerCase(), cid = user.company_id;
    if (!PDP_COLLS.has(coll) || !id) throw bad('Subjek tidak valid');
    const rec = db.prepare('SELECT rev, data FROM records WHERE company_id = ? AND coll = ? AND id = ?').get(cid, coll, id);
    if (!rec) throw new HttpError(404, 'Subjek tidak ditemukan');
    const d = JSON.parse(rec.data);
    if (!d.pdpErased && !rec.deleted) throw bad('Anonimkan data subjek terlebih dahulu');
    const res = X.tx(() => ({
      history: db.prepare('DELETE FROM record_history WHERE company_id = ? AND coll = ? AND rec_id = ? AND rev < ?').run(cid, coll, id, rec.rev).changes,
      audit: db.prepare("UPDATE audit SET summary = '[data pribadi dihapus]' WHERE company_id = ? AND coll = ? AND rec_id = ?").run(cid, coll, id).changes,
      emails: email ? db.prepare("UPDATE email_log SET to_addr = '[dihapus]' WHERE company_id = ? AND lower(to_addr) LIKE ?").run(cid, '%' + email.replace(/[%_]/g, '') + '%').changes : 0,
    }));
    audit(user, 'pdp.purge', coll, id, `Pembersihan jejak data pribadi: ${res.history} versi riwayat, ${res.audit} log audit, ${res.emails} log email`);
    return res;
  });
  return { onChanges, runDaily, docTotal, matches };
}
module.exports = { init, docTotal, matches, testCond, TRIGGER_COLLS, AUTO_USER };
