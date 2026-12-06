'use strict';
/* =========================================================
   Persetujuan bertingkat (tagihan, PO, pengeluaran), kontrol anggaran,
   pembayaran massal via file bank, portal pemasok & kotak masuk faktur
   ========================================================= */

/* ---------- Persetujuan bertingkat ----------
   DB.company.approvalLevels = [{ name, min, types:['bill','purchaseOrder','expense'], approvers:[userId] }]
   (approvers kosong = hanya admin). Tanpa tingkat → batas lama "billApprovalLimit" (admin, tagihan saja).
   doc.approvals = [{ level, by, byId, at, amount }] — hanya berlaku bila amount = total dokumen saat ini. */
/* Simpan perubahan pengaturan perusahaan; kembalikan bila gagal */
async function saveCompany(next) { const prev = DB.company; DB.company = next; try { await saveCompanySettings(); } catch (e) { DB.company = prev; throw e; } }
const AP_TYPES = { bill: 'Tagihan', purchaseOrder: 'Pesanan pembelian', expense: 'Pengeluaran' };
const apMe = () => API.user?.id || 'local';
function apLevels() {
  const lv = DB.company.approvalLevels;
  if (Array.isArray(lv) && lv.length) return lv;
  const lim = num(DB.company.billApprovalLimit);
  return lim > 0 ? [{ name: 'Admin', min: lim, types: ['bill'], approvers: [], legacy: true }] : [];
}
const apAmount = (type, d) => round2((type === 'purchaseOrder' ? purchaseTotals(d).total : purchaseTotal(d)) * fx(d));
function apRequired(type, d) {
  if (!d || !AP_TYPES[type]) return [];
  const amt = apAmount(type, d), since = DB.company.approvalSince || '';
  // tingkat baru tidak berlaku surut untuk dokumen yang dibuat sebelum aturan dibuat
  const old = since && d.id && (d.created || (d.date + 'T23:59:59')) < since;
  return apLevels().map((l, i) => ({ ...l, idx: i })).filter(l => (l.types || ['bill']).includes(type) && amt >= num(l.min) && (l.legacy || !old));
}
function apState(type, d) {
  const req = apRequired(type, d);
  if (!req.length) return { status: 'none', req, done: [], pending: [] };
  if (d.approval?.status === 'rejected') return { status: 'rejected', req, done: [], pending: req, reason: d.approval.reason || '', by: d.approval.by };
  // dokumen lama yang disetujui sebelum persetujuan bertingkat ada
  if (d.approval?.status === 'approved' && !(d.approvals || []).length) return { status: 'approved', req, done: req, pending: [] };
  const amt = apAmount(type, d);
  const valid = (d.approvals || []).filter(a => Math.abs(num(a.amount) - amt) < 0.01);
  const done = req.filter(l => valid.some(a => a.level === l.idx));
  const pending = req.filter(l => !done.includes(l));
  return { status: pending.length ? 'pending' : 'approved', req, done, pending, next: pending[0], valid };
}
const apCanLevel = l => can('admin') || (l.approvers || []).includes(apMe());
const apWho = l => (l.approvers || []).length ? l.approvers.map(id => AP_USERS.map[id] || '?').join(' / ') : 'Admin';
const AP_USERS = { list: [], map: {}, loaded: false };
async function apLoadUsers() {
  if (AP_USERS.loaded || !isRemote()) return;
  try { AP_USERS.list = (await apiFetch('GET', '/users/brief')).users; AP_USERS.map = Object.fromEntries(AP_USERS.list.map(u => [u.id, u.name])); AP_USERS.loaded = true; } catch (_) { /* abaikan */ }
}
/* Tingkat berurutan yang dapat disetujui pengguna ini sekarang */
function apMyLevels(type, d) {
  const st = apState(type, d); if (st.status !== 'pending') return [];
  const out = [];
  for (const l of st.pending) { if (!apCanLevel(l)) break; out.push(l); }
  return out;
}
/* Sinkronkan d.approval (ringkasan, untuk kompatibilitas & server) dari d.approvals */
function apSummarize(type, d) {
  const st = apState(type, d);
  if (st.status === 'none') { delete d.approval; return d; }
  if (st.status === 'rejected') return d;
  if (st.status === 'approved' && !(d.approvals || []).length) return d;
  const last = (st.valid || []).slice(-1)[0];
  d.approval = st.status === 'approved' ? { status: 'approved', by: last?.by || '', at: last?.at || '' } : { status: 'pending', next: st.next?.name || '' };
  return d;
}
async function approveDoc(type, id, levels) {
  const d0 = getTxn(type, id); if (!d0) return;
  const mine = levels || apMyLevels(type, d0);
  if (!mine.length) { toast('Anda tidak berwenang menyetujui tingkat berikutnya', 'err'); return; }
  const d = structuredClone(d0), amt = apAmount(type, d), at = new Date().toISOString();
  d.approvals = (apState(type, d0).valid || []).concat(mine.map(l => ({ level: l.idx, name: l.name, by: API.user?.name || 'Saya', byId: apMe(), at, amount: amt })));
  apSummarize(type, d);
  try { await saveTxn(type, d); toast(`${AP_TYPES[type]} disetujui (${mine.map(l => l.name).join(', ')})`); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
}
async function rejectDoc(type, id) {
  const d0 = getTxn(type, id); if (!d0) return;
  if (!apMyLevels(type, d0).length) { toast('Anda tidak berwenang menolak dokumen ini', 'err'); return; }
  const reason = await promptDialog('Alasan penolakan:', { title: 'Tolak ' + AP_TYPES[type].toLowerCase() });
  if (reason == null) return;
  const d = Object.assign(structuredClone(d0), { approval: { status: 'rejected', reason: reason.trim(), by: API.user?.name || 'Saya', at: new Date().toISOString() } });
  try { await saveTxn(type, d); toast('Ditolak'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
}
formExt({
  types: Object.keys(AP_TYPES),
  fields: (type, doc) => {
    if (!apLevels().some(l => (l.types || ['bill']).includes(type))) return '';
    const st = doc.id ? apState(type, doc) : null;
    const lab = !st || st.status === 'none' ? '<span class="muted small" data-ap-hint>Sesuai nilai dokumen</span>'
      : st.status === 'approved' ? statusPill({ key: 'paid', label: 'Disetujui' }) : st.status === 'rejected' ? statusPill({ key: 'overdue', label: 'Ditolak' }) + ` <span class="small">${esc(st.reason)}</span>`
      : statusPill({ key: 'open', label: `Menunggu ${st.next.name}` }) + (st.done.length ? ` <span class="muted small">✓ ${st.done.map(l => esc(l.name)).join(', ')}</span>` : '');
    return `<div class="field" data-approval><span>Persetujuan</span><div>${lab}${can('write') ? `<label class="check small"><input type="checkbox" name="approveNow"> Setujui tingkat saya sekarang</label>` : ''}</div></div>`;
  },
  read: (type, f, out, doc) => {
    const old = doc.id ? getTxn(type, doc.id) : null;
    out.approvals = old ? (old.approvals || []) : [];
    if (old?.approval?.status === 'rejected' && apAmount(type, old) === apAmount(type, out) && !f.approveNow?.checked) out.approval = old.approval;
    else if (old?.approval?.status === 'approved' && !(old.approvals || []).length && apAmount(type, old) === apAmount(type, out)) out.approval = old.approval;
    else delete out.approval;
    if (f.approveNow?.checked) {
      if (out.approval?.status === 'rejected') delete out.approval;
      const mine = apMyLevels(type, out);
      if (!mine.length && apState(type, out).status === 'pending') { toast('Anda tidak berwenang menyetujui tingkat berikutnya', 'err'); return false; }
      const amt = apAmount(type, out), at = new Date().toISOString();
      out.approvals = (apState(type, out).valid || []).concat(mine.map(l => ({ level: l.idx, name: l.name, by: API.user?.name || 'Saya', byId: apMe(), at, amount: amt })));
    }
    if (!out.approvals.length) delete out.approvals;
    apSummarize(type, out);
    return true;
  },
});
const apPendingAll = () => Object.keys(AP_TYPES).flatMap(t => DB[COLLECTION[t]].map(d => ({ t, d, st: apState(t, d) }))).filter(x => x.st.status === 'pending' && !(x.t === 'bill' && billBalance(x.d) <= 0.004) && !(x.t === 'purchaseOrder' && (x.d.status === 'closed' || x.d.billId)));
function pageApprovals() {
  if (isRemote() && !AP_USERS.loaded) apLoadUsers().then(() => { if (currentRoute?.path === '/approvals') refresh(); });
  const all = apPendingAll(), mine = all.filter(x => apMyLevels(x.t, x.d).length);
  const rows = list => dataTable([
    { h: 'Jenis', f: x => AP_TYPES[x.t] },
    { h: 'No.', f: x => `<a href="#" data-open="${x.t}" data-id="${x.d.id}">${esc(x.d.number || '—')}</a>` },
    { h: 'Tanggal', f: x => fmtDate(x.d.date) },
    { h: 'Pemasok / penerima', f: x => esc(partyName(x.t === 'expense' ? x.d.payeeType : 'vendor', x.d.vendorId || x.d.payeeId)) },
    { h: 'Jumlah', cls: 'num', f: x => money(apAmount(x.t, x.d)) },
    { h: 'Tahap', f: x => x.st.req.map(l => `<span class="pill ${x.st.done.includes(l) ? 'st-paid' : l === x.st.next ? 'st-open' : ''}">${esc(l.name)}</span>`).join(' ') },
    { h: 'Menunggu', f: x => esc(apWho(x.st.next)) },
    { h: '', cls: 'right', f: x => apMyLevels(x.t, x.d).length ? `<button class="btn sm primary" data-ap-ok="${x.t}:${x.d.id}">Setujui</button> <button class="btn sm" data-ap-no="${x.t}:${x.d.id}">Tolak</button>` : '' },
  ], list, { empty: 'Tidak ada dokumen yang menunggu.' });
  const rejected = Object.keys(AP_TYPES).flatMap(t => DB[COLLECTION[t]].filter(d => d.approval?.status === 'rejected').map(d => ({ t, d }))).slice(0, 20);
  return pageHead('Persetujuan', can('admin') ? `<button class="btn" data-ap-settings>${icon('gear', 16)} Atur tingkat persetujuan</button>` : '') + tabs(EXP_TABS, '#/approvals') +
    `<p class="muted small">Tingkat: ${apLevels().length ? apLevels().map(l => `<b>${esc(l.name)}</b> ≥ ${money(l.min)} (${(l.types || ['bill']).map(t => AP_TYPES[t]).join(', ')}; ${esc(apWho(l))})`).join(' → ') : 'belum diatur — semua dokumen langsung berlaku.'}</p>
    <h3 class="section-title">Menunggu persetujuan saya (${mine.length})</h3>${rows(mine)}
    <h3 class="section-title">Semua yang menunggu (${all.length})</h3>${rows(all)}` +
    (rejected.length ? `<h3 class="section-title">Ditolak</h3>` + dataTable([{ h: 'Jenis', f: x => AP_TYPES[x.t] }, { h: 'No.', f: x => `<a href="#" data-open="${x.t}" data-id="${x.d.id}">${esc(x.d.number || '—')}</a>` }, { h: 'Oleh', f: x => esc(x.d.approval.by || '') }, { h: 'Alasan', f: x => esc(x.d.approval.reason || '') }], rejected) : '');
}
async function openApprovalSettings() {
  await apLoadUsers();
  const lv = structuredClone(DB.company.approvalLevels || []);
  const users = AP_USERS.list;
  const row = l => `<tr data-lv><td><input class="input" name="name" value="${esc(l.name || '')}" placeholder="mis. Manajer"></td><td><input class="input num" type="number" min="0" step="any" name="min" value="${num(l.min) || ''}"></td>
    <td>${Object.entries(AP_TYPES).map(([t, n]) => `<label class="check small"><input type="checkbox" name="t_${t}" ${(l.types || ['bill', 'purchaseOrder', 'expense']).includes(t) ? 'checked' : ''}> ${n}</label>`).join('')}</td>
    <td>${users.length ? `<select class="input" name="approvers" multiple size="3">${users.map(u => `<option value="${u.id}" ${(l.approvers || []).includes(u.id) ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select>` : '<span class="muted small">Admin</span>'}</td><td><button class="icon-btn" type="button" data-del>${icon('trash', 16)}</button></td></tr>`;
  const m = openModal({ title: 'Tingkat persetujuan', size: 'lg', body: `<p class="muted small">Dokumen dengan nilai ≥ batas suatu tingkat harus disetujui oleh salah satu penyetuju tingkat itu, berurutan dari atas. Mis. Manajer ≥ Rp 5 juta, lalu Direktur ≥ Rp 50 juta. Tanpa penyetuju = admin. Admin selalu dapat menyetujui. Mengubah nilai dokumen membatalkan persetujuan sebelumnya.</p>
    <form onsubmit="return false"><table class="table compact"><thead><tr><th>Tingkat</th><th class="num">Mulai (Rp)</th><th>Berlaku untuk</th><th>Penyetuju</th><th></th></tr></thead><tbody data-rows>${(lv.length ? lv : [{ name: 'Manajer', min: 5000000 }]).map(row).join('')}</tbody></table>
    <button class="btn sm" type="button" data-add>${icon('plus', 14)} Tambah tingkat</button></form>`,
    footer: `<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>` });
  const tb = $('[data-rows]', m.el);
  m.el.addEventListener('click', e => { if (e.target.closest('[data-add]')) tb.insertAdjacentHTML('beforeend', row({ name: '', min: '' })); const d = e.target.closest('[data-del]'); if (d) d.closest('tr').remove(); });
  $('[data-ok]', m.el).onclick = async () => {
    const out = $$('tr[data-lv]', tb).map(tr => ({ name: $('[name=name]', tr).value.trim(), min: num($('[name=min]', tr).value), types: Object.keys(AP_TYPES).filter(t => $(`[name=t_${t}]`, tr).checked), approvers: $('[name=approvers]', tr) ? [...$('[name=approvers]', tr).selectedOptions].map(o => o.value) : [] })).filter(l => l.name && l.types.length);
    out.sort((a, b) => a.min - b.min);
    try { await saveCompany(Object.assign({}, DB.company, { approvalLevels: out, approvalSince: DB.company.approvalSince || new Date().toISOString() })); toast('Tingkat persetujuan disimpan'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

/* ---------- Kontrol anggaran ----------
   Anggaran dapat dibatasi ke satu proyek/lokasi (budget.classId). Saat tagihan, PO, atau pengeluaran
   disimpan, realisasi + komitmen PO terbuka + dokumen ini dibandingkan anggaran s/d bulan berjalan. */
const budgetMode = () => DB.company.budgetMode || 'warn';
function budgetFor(date, d) {
  return DB.budgets.filter(b => date >= b.fyStart && date < addMonths(b.fyStart, 12) && (!b.classId || b.classId === d.projectId || b.classId === d.locationId))
    .sort((a, b) => (b.classId ? 1 : 0) - (a.classId ? 1 : 0));
}
const openPOs = () => DB.purchaseOrders.filter(p => p.status !== 'closed' && !p.billId);
function budgetIssues(type, d) {
  if (budgetMode() === 'off' || !d.date) return [];
  const out = [];
  for (const b of budgetFor(d.date, d)) {
    const mi = Math.max(0, Math.min(11, ymDiff(b.fyStart.slice(0, 7), d.date.slice(0, 7))));
    const inScope = x => !b.classId || x.projectId === b.classId || x.locationId === b.classId;
    const per = {};
    for (const l of d.lines || []) { const a = purchaseLineAccount(l); if (a && b.amounts?.[a]) per[a] = (per[a] || 0) + lineAmount(l) * fx(d); }
    if (!Object.keys(per).length) continue;
    const to = monthEnd(addMonths(b.fyStart, mi));
    const act = balancesMap(b.fyStart, to, p => p.id !== d.id && (!b.classId || p.proj === b.classId || p.loc === b.classId));
    for (const [a, amt] of Object.entries(per)) {
      const ytd = sum((b.amounts[a] || []).slice(0, mi + 1), v => num(v)), year = budgetTotal(b, a);
      const committed = sum(openPOs().filter(p => p.id !== d.id && p.date >= b.fyStart && p.date <= to && inScope(p)).flatMap(p => (p.lines || []).filter(l => purchaseLineAccount(l) === a).map(l => lineAmount(l) * fx(p))), v => v);
      const after = round2((act[a] || 0) + committed + amt);
      if (after > ytd + 0.5) out.push({ budget: b.name + (b.classId ? ' · ' + className(b.classId) : ''), acct: a, name: acctName(a), ytd, year, actual: round2(act[a] || 0), committed: round2(committed), doc: round2(amt), after, over: round2(after - ytd) });
    }
  }
  return out;
}
formExt({
  types: ['bill', 'expense', 'purchaseOrder'],
  read: (type, f, out) => {
    const iss = budgetIssues(type, out);
    if (!iss.length) return true;
    const msg = 'Melebihi anggaran: ' + iss.map(x => `${x.name} (${x.budget}) lebih ${money(x.over)}`).join('; ');
    if (budgetMode() === 'block' && !can('admin')) { toast(msg + '. Minta admin menyetujui atau ubah anggaran.', 'err'); return false; }
    toast(msg, 'warn');
    out.overBudget = iss.map(x => ({ acct: x.acct, over: x.over }));
    return true;
  },
});
REPORTS.push({ group: 'Pembelian lanjutan', items: [
  ['budget_control', 'Kontrol Anggaran (Realisasi + Komitmen)', 'Anggaran s/d bulan ini, realisasi, komitmen PO terbuka, dan sisa anggaran per akun.'],
  ['approval_log', 'Riwayat Persetujuan', 'Persetujuan dan penolakan tagihan, PO, dan pengeluaran dalam periode.'],
] });
Object.assign(REPORT_META, { budget_control: { title: 'Kontrol Anggaran (Realisasi + Komitmen)', desc: '' }, approval_log: { title: 'Riwayat Persetujuan', desc: '' } });
Object.assign(REPORT_EXT, {
  budget_control(r, { range }) {
    const rows = [];
    for (const b of DB.budgets.filter(b => b.fyStart <= range.to && addMonths(b.fyStart, 12) > range.from)) {
      const to = range.to < addMonths(b.fyStart, 12) ? range.to : monthEnd(addMonths(b.fyStart, 11));
      const mi = Math.max(0, Math.min(11, ymDiff(b.fyStart.slice(0, 7), to.slice(0, 7))));
      const act = balancesMap(b.fyStart, to, p => !b.classId || p.proj === b.classId || p.loc === b.classId);
      for (const a of Object.keys(b.amounts || {})) {
        const acc = byId('accounts', a); if (!acc || !['cogs', 'expense', 'oe'].includes(acc.type)) continue;
        const ytd = sum(b.amounts[a].slice(0, mi + 1), v => num(v));
        const committed = sum(openPOs().filter(p => p.date >= b.fyStart && p.date <= to && (!b.classId || p.projectId === b.classId || p.locationId === b.classId)).flatMap(p => (p.lines || []).filter(l => purchaseLineAccount(l) === a).map(l => lineAmount(l) * fx(p))), v => v);
        const actual = round2(act[a] || 0);
        rows.push({ b: b.name + (b.classId ? ' · ' + className(b.classId) : ''), a: acctLabel(acc), ytd, actual, committed: round2(committed), left: round2(ytd - actual - committed), year: budgetTotal(b, a) });
      }
    }
    const cols = [{ h: 'Anggaran', f: x => esc(x.b) }, { h: 'Akun', f: x => esc(x.a) }, { h: 'Anggaran s/d periode', cls: 'num', f: x => money(x.ytd, false) }, { h: 'Realisasi', cls: 'num', f: x => money(x.actual, false) }, { h: 'Komitmen PO', cls: 'num', f: x => money(x.committed, false) }, { h: 'Sisa', cls: 'num', f: x => `<span class="${x.left < 0 ? 'neg' : ''}">${money(x.left, false)}</span>` }, { h: 'Pemakaian', cls: 'num', f: x => x.ytd ? Math.round((x.actual + x.committed) / x.ytd * 100) + '%' : '—' }, { h: 'Anggaran setahun', cls: 'num', f: x => money(x.year, false) }];
    r.html = gridTable(cols, rows); r.csv = gridCSV(cols, rows);
  },
  approval_log(r, { range }) {
    const rows = [];
    for (const t of Object.keys(AP_TYPES)) for (const d of DB[COLLECTION[t]]) {
      for (const a of d.approvals || []) if (a.at.slice(0, 10) >= range.from && a.at.slice(0, 10) <= range.to) rows.push({ at: a.at, t, d, act: 'Disetujui · ' + (a.name || ''), by: a.by, amt: a.amount });
      if (d.approval?.status === 'rejected' && (d.approval.at || '').slice(0, 10) >= range.from && (d.approval.at || '').slice(0, 10) <= range.to) rows.push({ at: d.approval.at, t, d, act: 'Ditolak: ' + (d.approval.reason || ''), by: d.approval.by, amt: apAmount(t, d) });
    }
    rows.sort((a, b) => b.at.localeCompare(a.at));
    const cols = [{ h: 'Waktu', f: x => fmtDate(x.at.slice(0, 10)) + ' ' + x.at.slice(11, 16) }, { h: 'Jenis', f: x => AP_TYPES[x.t] }, { h: 'No.', f: x => esc(x.d.number || '') }, { h: 'Tindakan', f: x => esc(x.act) }, { h: 'Oleh', f: x => esc(x.by || '') }, { h: 'Jumlah', cls: 'num', f: x => money(x.amt, false) }];
    r.html = gridTable(cols, rows); r.csv = gridCSV(cols, rows);
  },
});

/* ---------- Pembayaran massal via file transfer bank ---------- */
const BANK_FORMATS = {
  bca: { name: 'BCA — KlikBCA Bisnis (transfer massal, CSV)', ext: 'csv' },
  mandiri: { name: 'Mandiri — MCM (bulk payment, CSV)', ext: 'csv' },
  generic: { name: 'CSV umum (rekening, nama, jumlah, berita)', ext: 'csv' },
};
const vendorBankOk = v => v && /^\d{5,20}$/.test(v.bankAcct || '');
const clip = (s, n) => String(s || '').replace(/[,;\r\n"]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
/* rows: [{ v, amount, ref }] — satu baris per pemasok */
function bankFile(fmt, rows, { date, source, ref }) {
  const ymd = date.replace(/-/g, ''), total = Math.round(sum(rows, x => x.amount));
  if (fmt === 'bca') {
    const lines = [['No', 'Rekening Tujuan', 'Nama Penerima', 'Kode Bank', 'Jumlah', 'Berita 1', 'Berita 2', 'Email'].join(',')];
    rows.forEach((x, i) => lines.push([i + 1, x.v.bankAcct, clip(x.v.bankHolder || x.v.name, 35), clip(x.v.bankCode || '014', 3), Math.round(x.amount), clip(x.ref, 18), clip(ref, 18), clip(x.v.email, 50)].join(',')));
    return lines.join('\r\n');
  }
  if (fmt === 'mandiri') {
    const lines = [['P', ymd, source, rows.length, total].join(',')];
    for (const x of rows) lines.push([x.v.bankAcct, clip(x.v.bankHolder || x.v.name, 40), '', '', '', 'IDR', Math.round(x.amount), clip(x.ref, 40), clip(ref, 16), x.v.bankCode && x.v.bankCode !== '008' ? 'IBU' : 'IBU', clip(x.v.bankCode || '', 7), '', '', '', 'N', clip(x.v.email, 50), '', '', '', '', '', '', '', '', '', '', 'OUR', '1', 'E'].join(','));
    return lines.join('\r\n');
  }
  const lines = [['rekening_tujuan', 'nama_penerima', 'bank', 'kode_bank', 'jumlah', 'berita', 'referensi'].join(',')];
  for (const x of rows) lines.push([x.v.bankAcct, clip(x.v.bankHolder || x.v.name, 60), clip(x.v.bankName, 30), clip(x.v.bankCode, 7), Math.round(x.amount), clip(x.ref, 60), clip(ref, 30)].join(','));
  return lines.join('\r\n');
}
function payableBills() {
  return DB.bills.filter(b => billBalance(b) > 0.004 && billApproved(b) && curOf(b) === HOME_CUR).sort((a, b) => (a.dueDate || a.date).localeCompare(b.dueDate || b.date));
}
function pageBulkPay(params) {
  const T = todayISO(), upto = params.upto || addDays(T, 7);
  const list = payableBills().filter(b => (b.dueDate || b.date) <= upto);
  return pageHead('Bayar Massal', '') + tabs(EXP_TABS, '#/bulk-pay') + `
    <p class="muted small">Pilih tagihan yang disetujui, buat file transfer massal untuk internet banking bisnis, lalu tagihan langsung dicatat lunas (satu pembayaran per pemasok). Unggah file ke bank Anda dan periksa ringkasannya sebelum otorisasi. Isi data rekening pada formulir pemasok.</p>
    <form class="filters" data-bp-form onsubmit="return false">
      ${field('Jatuh tempo s/d', `<input class="input" type="date" name="upto" value="${upto}">`)}
      ${field('Tanggal bayar', `<input class="input" type="date" name="date" value="${T}">`)}
      ${field('Dibayar dari', `<select class="input" name="payAcct">${acctOptions(firstBank(), a => a.type === 'bank', null)}</select>`)}
      ${field('No. rekening sumber', `<input class="input" name="source" inputmode="numeric" value="${esc(DB.company.bulkSourceAcct || '')}">`)}
      ${field('Format file', `<select class="input" name="fmt">${Object.entries(BANK_FORMATS).map(([k, f]) => `<option value="${k}" ${DB.company.bulkFormat === k ? 'selected' : ''}>${f.name}</option>`).join('')}</select>`)}
    </form>` +
    dataTable([
      { h: `<input type="checkbox" data-bp-all>`, f: b => `<input type="checkbox" data-bp="${b.id}" ${vendorBankOk(getVendor(b.vendorId)) ? '' : 'disabled'}>` },
      { h: 'Pemasok', f: b => { const v = getVendor(b.vendorId); return esc(v?.name || '') + (vendorBankOk(v) ? `<div class="muted small">${esc(v.bankName || '')} ${esc(v.bankAcct)}</div>` : `<div class="neg small">Rekening belum diisi · <a href="#" data-contact="vendor" data-id="${b.vendorId}">isi</a></div>`); } },
      { h: 'Tagihan', f: b => `<a href="#" data-open="bill" data-id="${b.id}">${esc(b.number || '—')}</a>` },
      { h: 'Jatuh tempo', f: b => b.dueDate ? `<span class="${b.dueDate < T ? 'neg' : ''}">${fmtDate(b.dueDate)}</span>` : '' },
      { h: 'Sisa', cls: 'num', f: b => money(billBalance(b)) },
    ], list, { empty: 'Tidak ada tagihan disetujui yang jatuh tempo pada rentang ini.' }) +
    `<div class="filters" style="margin-top:12px"><span data-bp-sum class="muted">Pilih tagihan</span><div class="grow"></div><button class="btn primary" data-bp-go>${icon('download', 16)} Buat file &amp; catat pembayaran</button></div>`;
}
function bindBulkPay(root) {
  const f = $('[data-bp-form]', root); if (!f) return;
  f.upto.onchange = () => { location.hash = '#/bulk-pay?upto=' + f.upto.value; };
  const upd = () => { const sel = $$('[data-bp]:checked', root).map(x => getTxn('bill', x.dataset.bp)); $('[data-bp-sum]', root).innerHTML = sel.length ? `<b>${sel.length}</b> tagihan · <b>${money(sum(sel, b => billBalance(b)))}</b> ke ${new Set(sel.map(b => b.vendorId)).size} pemasok` : 'Pilih tagihan'; };
  root.addEventListener('change', e => { if (e.target.matches('[data-bp-all]')) $$('[data-bp]:not(:disabled)', root).forEach(x => x.checked = e.target.checked); if (e.target.matches('[data-bp], [data-bp-all]')) upd(); });
  $('[data-bp-go]', root).onclick = () => runBulkPay(root, f);
}
async function runBulkPay(root, f) {
  const bills = $$('[data-bp]:checked', root).map(x => getTxn('bill', x.dataset.bp)).filter(Boolean);
  if (!bills.length) { toast('Pilih minimal satu tagihan', 'err'); return; }
  const d = formData(f);
  if (d.fmt === 'mandiri' && !/^\d{5,20}$/.test(d.source)) { toast('Isi nomor rekening sumber', 'err'); return; }
  if (!await closeGuard([d.date])) return;
  const by = {};
  for (const b of bills) (by[b.vendorId] = by[b.vendorId] || []).push(b);
  const ref = 'BM' + d.date.replace(/-/g, '').slice(2) + String(Math.floor(Math.random() * 900) + 100);
  const alloc = numberAllocator(), ops = [], rows = [];
  for (const [vid, list] of Object.entries(by)) {
    const amount = round2(sum(list, b => billBalance(b)));
    const doc = { id: uid(), number: alloc('billPayment'), date: d.date, vendorId: vid, payAcct: d.payAcct, method: 'Transfer Bank', memo: `Bayar massal ${ref}: ${list.map(b => b.number).filter(Boolean).join(', ')}`, amount, applied: list.map(b => ({ docId: b.id, amount: billBalance(b) })), bulkRef: ref, created: new Date().toISOString() };
    ops.push({ coll: 'billPayments', data: doc });
    rows.push({ v: getVendor(vid), amount, ref: list.length === 1 ? (list[0].number || ref) : ref });
  }
  const total = sum(rows, x => x.amount);
  if (!await confirmDialog(`Buat file transfer <b>${BANK_FORMATS[d.fmt].name}</b> untuk ${rows.length} pemasok, total <b>${money(total)}</b>, dan catat ${bills.length} tagihan sebagai lunas per ${fmtDate(d.date)}?`, { okText: 'Buat & catat' })) return;
  try { await commitBatch(ops, `Pembayaran massal ${ref}: ${rows.length} pemasok, ${money(total)}`); } catch (e) { toast(errMsg(e), 'err'); return; }
  download(`transfer-${ref}.${BANK_FORMATS[d.fmt].ext}`, bankFile(d.fmt, rows, { date: d.date, source: d.source, ref }), 'text/csv');
  if (DB.company.bulkSourceAcct !== d.source || DB.company.bulkFormat !== d.fmt) saveCompany(Object.assign({}, DB.company, { bulkSourceAcct: d.source, bulkFormat: d.fmt })).catch(() => {});
  toast(`File ${ref} dibuat; ${bills.length} tagihan dicatat lunas`); refresh();
}

/* ---------- Portal pemasok & faktur masuk ---------- */
async function openVendorPortalLink(vendorId) {
  if (!isRemote()) { toast('Portal pemasok memerlukan mode server (login)', 'err'); return; }
  const v = getVendor(vendorId); if (!v) return;
  let r; try { r = await apiFetch('POST', '/vportal', { vendorId }); } catch (e) { toast(errMsg(e), 'err'); return; }
  const url = location.origin + r.url, msg = `Halo ${v.name}, silakan kirim faktur dan pantau status pembayaran dari ${DB.company.name} di: ${url}`;
  const m = openModal({ title: 'Portal pemasok · ' + esc(v.name), size: 'md', body: `<p class="small">Pemasok dapat mengunggah faktur (PDF/foto), melihat status tagihan &amp; pembayaran, dan PO terbuka — tanpa akun. Faktur yang dikirim masuk ke <a href="#/vendor-inbox">Faktur masuk</a> untuk diperiksa.</p>
    <div class="input-group"><input class="input" readonly value="${esc(url)}"><button class="btn" data-copy>Salin</button></div>
    <p class="muted small">Dibuka ${r.views || 0} kali${r.lastView ? ', terakhir ' + fmtDate(r.lastView.slice(0, 10)) : ''}.</p>`,
    footer: `<button class="btn danger" data-rotate>Buat tautan baru</button><div class="grow"></div>${v.phone ? `<a class="btn" target="_blank" rel="noopener" href="https://wa.me/${waNumber(v.phone)}?text=${encodeURIComponent(msg)}">WhatsApp</a>` : ''}${v.email ? `<a class="btn" href="mailto:${esc(v.email)}?subject=${encodeURIComponent('Portal pemasok ' + DB.company.name)}&body=${encodeURIComponent(msg)}">Email</a>` : ''}<button class="btn primary" data-close>Selesai</button>` });
  $('[data-copy]', m.el).onclick = () => navigator.clipboard?.writeText(url).then(() => toast('Tautan disalin'));
  $('[data-rotate]', m.el).onclick = async () => { if (!await confirmDialog('Tautan lama tidak akan berlaku lagi. Lanjutkan?', { okText: 'Buat baru' })) return; try { await apiFetch('POST', '/vportal', { vendorId, rotate: true }); m.close(); openVendorPortalLink(vendorId); } catch (e) { toast(errMsg(e), 'err'); } };
}
const VINBOX = { list: null };
function pageVendorInbox() {
  if (!isRemote()) return pageHead('Faktur Masuk') + tabs(EXP_TABS, '#/vendor-inbox') + '<div class="alert info">Portal pemasok memerlukan mode server (login).</div>';
  afterRender(async root => {
    try { VINBOX.list = (await apiFetch('GET', '/vendor-inbox')).inbox; } catch (e) { $('[data-vin]', root).innerHTML = `<div class="alert warn">${esc(errMsg(e))}</div>`; return; }
    const st = { new: { key: 'open', label: 'Baru' }, processed: { key: 'paid', label: 'Dicatat' }, rejected: { key: 'overdue', label: 'Ditolak' } };
    $('[data-vin]', root).innerHTML = dataTable([
      { h: 'Diterima', f: x => fmtDate(x.at.slice(0, 10)) },
      { h: 'Pemasok', f: x => esc(getVendor(x.vendorId)?.name || '?') },
      { h: 'No. faktur', f: x => esc(x.number) + (x.po ? `<div class="muted small">PO ${esc(x.po)}</div>` : '') },
      { h: 'Tanggal', f: x => fmtDate(x.date) },
      { h: 'Jumlah', cls: 'num', f: x => money(x.amount) },
      { h: 'File', f: x => `<a href="/api/files/${encodeURIComponent(x.file.id)}" target="_blank" rel="noopener">${esc(x.file.name)}</a>${x.note ? `<div class="muted small">${esc(x.note)}</div>` : ''}` },
      { h: 'Status', f: x => statusPill(st[x.status] || st.new) + (x.billId && getTxn('bill', x.billId) ? ` <a href="#" data-open="bill" data-id="${x.billId}">${esc(getTxn('bill', x.billId).number || 'tagihan')}</a>` : '') },
      { h: '', cls: 'right', f: x => x.status === 'new' ? `<button class="btn sm primary" data-vin-bill="${x.id}">Buat tagihan</button> <button class="btn sm" data-vin-no="${x.id}">Tolak</button>` : '' },
    ], VINBOX.list, { empty: 'Belum ada faktur dari portal pemasok. Bagikan tautan portal dari halaman pemasok.' });
  });
  return pageHead('Faktur Masuk') + tabs(EXP_TABS, '#/vendor-inbox') + '<p class="muted small">Faktur yang diunggah pemasok lewat portal. Buat tagihan dari kiriman (file terlampir otomatis), atau tolak dengan alasan yang terlihat oleh pemasok.</p><div data-vin><p class="muted">Memuat…</p></div>';
}
function vinBill(id) {
  const x = VINBOX.list?.find(i => i.id === id); if (!x) return;
  const v = getVendor(x.vendorId) || {};
  const po = x.po ? DB.purchaseOrders.find(p => p.vendorId === x.vendorId && p.number === x.po) : null;
  const doc = po ? Object.assign(templateFrom('purchaseOrder', po), { poId: po.id }) : { vendorId: x.vendorId, lines: [{ acct: '', desc: `Faktur ${x.number}`, qty: 1, rate: x.amount }] };
  delete doc.status; delete doc.billId; delete doc.shipTo;
  Object.assign(doc, { vendorId: x.vendorId, number: x.number, date: x.date, terms: v.terms ?? DB.company.defaultTerms, attachments: [x.file], vinId: x.id, memo: (x.note || '').slice(0, 200) });
  delete doc.dueDate;
  openPurchaseForm('bill', null, Object.assign({ _doc: doc, keepNumDate: true }, po ? { poId: po.id } : {}));
}
formExt({
  types: ['bill'],
  after: (type, saved, isNew) => {
    if (isNew && saved.vinId && isRemote()) apiFetch('PUT', '/vendor-inbox/' + encodeURIComponent(saved.vinId), { status: 'processed', billId: saved.id }).catch(() => {});
    return [];
  },
});
async function vinReject(id) {
  const reason = await promptDialog('Alasan penolakan (terlihat oleh pemasok):', { title: 'Tolak faktur' });
  if (reason == null) return;
  try { await apiFetch('PUT', '/vendor-inbox/' + encodeURIComponent(id), { status: 'rejected', reason }); toast('Faktur ditolak'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
}

CLICK_EXT.push(
  ['[data-ap-ok]', (x, e, { W }) => { const [t, id] = x.dataset.apOk.split(':'); return W(() => approveDoc(t, id)); }],
  ['[data-ap-no]', (x, e, { W }) => { const [t, id] = x.dataset.apNo.split(':'); return W(() => rejectDoc(t, id)); }],
  ['[data-ap-settings]', (x, e, { A }) => A(() => openApprovalSettings())],
  ['[data-vportal]', x => { openVendorPortalLink(x.dataset.vportal); return true; }],
  ['[data-vin-bill]', (x, e, { W }) => W(() => vinBill(x.dataset.vinBill))],
  ['[data-vin-no]', (x, e, { W }) => W(() => vinReject(x.dataset.vinNo))],
);
