'use strict';
/* =========================================================
   Batch AG — Pengendalian internal
   1. Matriks pemisahan tugas (SoD): konflik hak akses per pengguna + konflik nyata dari riwayat dokumen
   2. Kinerja pemasok (scorecard): ketepatan kirim, kelengkapan, mutu (retur/klaim), kepatuhan harga
   3. Perjanjian kerangka (pembelian & penjualan): nilai/kuota, harga sepakat, pemakaian, pengingat perpanjangan
   4. Polis asuransi: objek & nilai pertanggungan vs nilai aset, premi (dibayar di muka + amortisasi), klaim
   ========================================================= */
SYS_ACCOUNTS.push(
  ['a1360', '1-1360', 'Asuransi Dibayar di Muka', 'oca', 'prepaid_ins'],
  ['a6955', '6-6955', 'Beban Asuransi', 'expense', 'ins_exp'],
  ['a7310', '7-7310', 'Pendapatan Klaim Asuransi', 'oi', 'ins_claim'],
);
const ctPct = v => _nf.format(Math.round(v * 10) / 10) + '%';
const ctGrade = s => s >= 85 ? 'A' : s >= 70 ? 'B' : s >= 55 ? 'C' : s >= 40 ? 'D' : 'E';

/* ---------------------------------------------------------
   1. Pemisahan tugas
   --------------------------------------------------------- */
const SOD_RULES = [
  { k: 'p2p', l: 'Pembelian & kas/bank', d: 'Dapat mencatat tagihan/pembayaran pemasok sekaligus mengubah data bank dan rekonsiliasi — pembayaran fiktif bisa disembunyikan.', t: e => e.purchases === 'edit' && e.banking === 'edit' },
  { k: 'o2c', l: 'Penjualan & kas/bank', d: 'Dapat mencatat penerimaan pelanggan sekaligus mengelola bank — risiko lapping (penerimaan ditutup dengan penerimaan berikutnya).', t: e => e.sales === 'edit' && e.banking === 'edit' },
  { k: 'pay', l: 'Penggajian & kas/bank', d: 'Dapat menambah karyawan/proses gaji sekaligus mengelola bank — risiko karyawan fiktif.', t: e => e.payroll === 'edit' && e.banking === 'edit' },
  { k: 'inv', l: 'Persediaan & penjualan/pembelian', d: 'Dapat membuat stok opname/penyesuaian sekaligus transaksi barang — selisih stok bisa ditutupi.', t: e => e.inventory === 'edit' && (e.sales === 'edit' || e.purchases === 'edit') },
  { k: 'gl', l: 'Jurnal umum & kas/bank', d: 'Dapat membuat jurnal manual sekaligus transaksi bank — pengeluaran bisa direklasifikasi.', t: e => e.accounting === 'edit' && e.banking === 'edit' },
  { k: 'appr', l: 'Pembuat & penyetuju pembelian', d: 'Termasuk penyetuju tingkat persetujuan sekaligus dapat membuat tagihan/PO/pengeluaran.', t: (e, u) => e.purchases === 'edit' && (DB.company.approvalLevels || []).some(l => (l.approvers || []).includes(u.id)) },
];
const SOD_ACT = {
  selfpay: ['Membuat tagihan & membayarnya sendiri', 'high'], newvendor: ['Membuat pemasok baru lalu membayarnya sendiri (≤ 30 hari)', 'high'],
  selfappr: ['Menyetujui dokumen buatannya sendiri', 'high'], writeoff: ['Mencatat penerimaan & nota kredit pelanggan yang sama', 'mid'],
  ghost: ['Menambah karyawan lalu memproses gajinya sendiri', 'high'], adjsell: ['Membuat penyesuaian stok & penjualan barang yang sama (≤ 7 hari)', 'mid'],
};
const SOD = { data: null, loading: false, err: '' };
async function sodLoad(force) {
  if (!isRemote() || SOD.loading || (SOD.data && !force)) return;
  SOD.loading = true; SOD.err = '';
  try { SOD.data = await apiFetch('GET', '/sod/actors?since=' + addMonths(todayISO(), -12)); } catch (e) { SOD.err = errMsg(e); }
  SOD.loading = false; if (currentRoute?.path === '/sod') refresh();
}
function sodRoleConflicts(users) {
  return users.filter(u => u.active !== false && u.active !== 0).map(u => {
    const e = PERMS.effective(u), hits = u.role === 'admin' ? [] : SOD_RULES.filter(r => r.t(e, u));
    return { u, e, hits };
  });
}
/* Konflik nyata dari riwayat: actors = { 'coll:id': { c: pembuat, e: [pengubah] } } */
function sodActual(actors) {
  const by = (coll, id) => actors[coll + ':' + id]?.c, out = [];
  const add = (kind, uid, docs) => out.push({ kind, uid, docs });
  for (const p of DB.billPayments) {
    const u = by('billPayments', p.id); if (!u) continue;
    for (const a of p.applied || []) { const b = DB.bills.find(x => x.id === a.docId); if (b && by('bills', b.id) === u) add('selfpay', u, [['billPayment', p], ['bill', b]]); }
    const v = getVendor(p.vendorId), vc = v && by('vendors', v.id);
    if (vc === u && v.created && daysBetween(v.created.slice(0, 10), p.date) <= 30) add('newvendor', u, [['billPayment', p]]);
  }
  for (const [type, coll] of [['bill', 'bills'], ['expense', 'expenses'], ['purchaseOrder', 'purchaseOrders']])
    for (const d of DB[coll]) { const c = by(coll, d.id); if (c && (d.approvals || []).some(a => a.byId === c)) add('selfappr', c, [[type, d]]); }
  for (const cm of DB.creditMemos) {
    const u = by('creditMemos', cm.id); if (!u) continue;
    const pay = DB.payments.find(p => p.customerId === cm.customerId && by('payments', p.id) === u && Math.abs(daysBetween(p.date, cm.date)) <= 30);
    if (pay) add('writeoff', u, [['creditMemo', cm], ['payment', pay]]);
  }
  for (const pr of DB.payruns) {
    const u = by('payruns', pr.id); if (!u) continue;
    for (const l of pr.lines || []) { const e = DB.employees.find(x => x.id === l.employeeId); if (e && by('employees', e.id) === u) { add('ghost', u, [['payrun', pr]]); break; } }
  }
  for (const a of DB.stockAdjustments) {
    const u = by('stockAdjustments', a.id); if (!u) continue;
    const items = new Set((a.lines || []).map(l => l.itemId));
    const s = DB.invoices.find(i => by('invoices', i.id) === u && Math.abs(daysBetween(a.date, i.date)) <= 7 && (i.lines || []).some(l => items.has(l.itemId)));
    if (s) add('adjsell', u, [['stockAdjustment', a], ['invoice', s]]);
  }
  return out;
}
function pageSod() {
  const head = pageHead('Pemisahan Tugas (SoD)', isRemote() ? `<button class="btn" data-sod-reload>${icon('repeat', 16)} Muat ulang</button>` : '', 'Temukan pengguna yang hak aksesnya memungkinkan satu orang menjalankan seluruh transaksi dari awal sampai akhir, dan transaksi nyata yang dibuat & diselesaikan oleh orang yang sama.') + settingsTabs('#/sod');
  if (!isRemote()) return head + '<div class="empty">Analisis pemisahan tugas memerlukan mode server dengan beberapa pengguna.</div>';
  if (!can('admin')) return head + '<div class="empty">Hanya admin.</div>';
  if (!SOD.data) { sodLoad(); return head + `<div class="empty">${SOD.err ? esc(SOD.err) : 'Memuat riwayat…'}</div>`; }
  const users = SOD.data.users, R = sodRoleConflicts(users), act = sodActual(SOD.data.actors), uname = id => users.find(u => u.id === id)?.name || '?';
  const admins = users.filter(u => u.role === 'admin' && u.active !== false && u.active !== 0);
  const mods = Object.keys(PERMS.MODULES), lv = { edit: '●', view: '○', none: '' };
  const byKind = {}; for (const a of act) (byKind[a.kind + ':' + a.uid] ||= { ...a, n: 0, ex: [] }).n++, byKind[a.kind + ':' + a.uid].ex.push(a.docs);
  return head + `<div class="kpis row"><div class="kpi ${admins.length > 2 ? 'warn' : ''}"><span>Admin (akses penuh)</span><b>${admins.length}</b></div><div class="kpi ${R.some(x => x.hits.length) ? 'warn' : ''}"><span>Pengguna dengan konflik akses</span><b>${R.filter(x => x.hits.length).length}</b></div>
    <div class="kpi ${act.length ? 'warn' : ''}"><span>Transaksi konflik (12 bulan)</span><b>${act.length}</b></div><div class="kpi"><span>Pengguna aktif</span><b>${R.length}</b></div></div>
    <div class="card"><h3>Matriks hak akses</h3><div class="table-wrap"><table class="table compact"><thead><tr><th>Pengguna</th><th>Peran</th>${mods.map(m => `<th title="${esc(PERMS.MODULES[m])}">${esc(PERMS.MODULES[m].split(/[ &(]/)[0])}</th>`).join('')}<th>Konflik</th></tr></thead><tbody>
      ${R.map(x => `<tr><td><b>${esc(x.u.name)}</b><div class="muted small">${esc(x.u.email || '')}</div></td><td>${esc(x.u.role === 'admin' ? 'Admin' : x.u.role === 'viewer' ? 'Hanya lihat' : PERMS.presetLabel(x.u))}</td>${mods.map(m => `<td class="center">${lv[x.e[m]]}</td>`).join('')}
        <td>${x.u.role === 'admin' ? '<span class="pill st-partial">Akses penuh</span>' : x.hits.length ? x.hits.map(h => `<span class="pill st-overdue" title="${esc(h.d)}">${esc(h.l)}</span>`).join(' ') : '<span class="pill st-paid">Tidak ada</span>'}</td></tr>`).join('')}</tbody></table></div>
      <p class="muted small">● ubah · ○ lihat. Admin selalu memiliki semua hak — batasi jumlahnya, wajibkan 2FA, dan tinjau riwayat aktivitasnya secara berkala. Usaha kecil yang tidak bisa memisahkan tugas dapat memakai kontrol pengganti: persetujuan bertingkat, rekonsiliasi bank oleh pemilik, dan tinjauan riwayat.</p></div>
    <div class="card"><h3>Transaksi dengan konflik pemisahan tugas</h3>` +
    dataTable([{ h: 'Pola', f: x => `<span class="pill st-${SOD_ACT[x.kind][1] === 'high' ? 'overdue' : 'partial'}">${SOD_ACT[x.kind][1] === 'high' ? 'Tinggi' : 'Sedang'}</span> ${esc(SOD_ACT[x.kind][0])}` }, { h: 'Pengguna', f: x => esc(uname(x.uid)) }, { h: 'Jumlah', cls: 'num', f: x => x.n },
      { h: 'Contoh', f: x => x.ex.slice(0, 3).map(ds => ds.map(([t, d]) => `<a href="#" data-open="${t}" data-id="${d.id}">${esc(d.number || TXN_TYPES[t]?.label || t)}</a>`).join(' → ')).join('<br>') }],
      Object.values(byKind).sort((a, b) => (SOD_ACT[a.kind][1] === 'high' ? 0 : 1) - (SOD_ACT[b.kind][1] === 'high' ? 0 : 1) || b.n - a.n), { empty: 'Tidak ada transaksi yang dibuat & diselesaikan oleh orang yang sama dalam 12 bulan terakhir.' }) +
    `<p class="muted small">Dihitung dari riwayat perubahan dokumen di server (pembuat pertama). Konflik bukan bukti kecurangan — tinjau dokumennya dan pertimbangkan persetujuan oleh orang kedua.</p></div>` +
    `<div class="card"><h3>Aturan konflik akses</h3><table class="rpt">${SOD_RULES.map(r => `<tr><td><b>${esc(r.l)}</b></td><td class="small">${esc(r.d)}</td></tr>`).join('')}</table></div>`;
}

/* ---------------------------------------------------------
   2. Kinerja pemasok
   --------------------------------------------------------- */
function vendorScores(from, to) {
  const inR = d => d.date >= from && d.date <= to, V = new Map();
  const get = id => { if (!V.has(id)) V.set(id, { v: getVendor(id), spend: 0, grn: 0, ontime: 0, lead: [], ordered: 0, received: 0, returns: 0, claims: 0, pv: 0, pvBase: 0, pos: 0 }); return V.get(id); };
  for (const b of DB.bills.filter(inR)) if (b.vendorId) get(b.vendorId).spend += purchaseTotals(b).subtotal * fx(b);
  for (const c of DB.vendorCredits.filter(inR)) if (c.vendorId) get(c.vendorId).returns += purchaseTotals(c).subtotal * fx(c);
  for (const r of DB.rmas) if (r.vendorId && (r.date || '') >= from && (r.date || '') <= to) get(r.vendorId).claims++;
  for (const po of DB.purchaseOrders.filter(inR)) {
    if (!po.vendorId) continue; const o = get(po.vendorId); o.pos++;
    const grns = DB.goodsReceipts.filter(g => g.poId === po.id).sort((a, b) => a.date.localeCompare(b.date));
    const due = po.dueDate || addDays(po.date, 7);
    for (const g of grns) { o.grn++; if (g.date <= due) o.ontime++; o.lead.push(daysBetween(po.date, g.date)); }
    if (due < todayISO() || grns.length) {
      const rec = typeof poReceived === 'function' ? poReceived(po.id) : {};
      (po.lines || []).forEach((l, i) => { if (!l.itemId) return; o.ordered += num(l.qty); o.received += Math.min(num(l.qty), num(rec[i])); });
    }
    /* kepatuhan harga: tagihan dari PO ini vs harga PO */
    for (const b of DB.bills.filter(x => x.poId === po.id)) for (const l of b.lines || []) {
      const pl = (po.lines || []).find(x => x.itemId && x.itemId === l.itemId); if (!pl || !num(pl.rate)) continue;
      o.pv += (num(l.rate) - num(pl.rate)) * num(l.qty); o.pvBase += num(pl.rate) * num(l.qty);
    }
  }
  return [...V.values()].filter(o => o.v).map(o => {
    const ot = o.grn ? o.ontime / o.grn * 100 : null, fill = o.ordered ? o.received / o.ordered * 100 : null, ret = o.spend ? o.returns / o.spend * 100 : 0, pv = o.pvBase ? o.pv / o.pvBase * 100 : 0;
    const parts = { ot: ot == null ? null : ot, fill: fill == null ? null : fill, q: Math.max(0, 100 - ret * 5 - o.claims * 5), p: Math.max(0, 100 - Math.max(0, pv) * 5) };
    const W = { ot: 40, fill: 20, q: 25, p: 15 }, used = Object.keys(W).filter(k => parts[k] != null), wsum = sum(used, k => W[k]);
    const score = Math.round(sum(used, k => parts[k] * W[k]) / wsum);
    return { ...o, spend: round2(o.spend), returns: round2(o.returns), ot, fill, ret, pv, lead: o.lead.length ? sum(o.lead, x => x) / o.lead.length : null, parts, score, grade: ctGrade(score) };
  }).sort((a, b) => b.spend - a.spend);
}
function pageVendorScore(params) {
  const to = params.to || todayISO(), from = params.from || addMonths(to, -12), S = vendorScores(from, to);
  const fmt = v => v == null ? '—' : ctPct(v);
  return pageHead('Kinerja Pemasok', '', 'Nilai pemasok dari ketepatan kirim terhadap tanggal PO, kelengkapan pesanan, mutu (retur & klaim garansi), dan kepatuhan harga tagihan terhadap PO.') + tabs(EXP_TABS, '#/vendor-score') +
    `<div class="filters" data-filters><input class="input" type="date" name="from" value="${from}"><input class="input" type="date" name="to" value="${to}"></div>` +
    `<div class="kpis row"><div class="kpi"><span>Pemasok dinilai</span><b>${S.length}</b></div><div class="kpi"><span>Rata-rata tepat waktu</span><b>${fmt(S.filter(x => x.ot != null).length ? sum(S.filter(x => x.ot != null), x => x.ot) / S.filter(x => x.ot != null).length : null)}</b></div>
      <div class="kpi ${S.some(x => x.grade >= 'D') ? 'warn' : ''}"><span>Nilai D/E</span><b>${S.filter(x => x.grade >= 'D').length}</b></div><div class="kpi"><span>Belanja</span><b>${money(sum(S, x => x.spend))}</b></div></div>` +
    dataTable([{ h: 'Pemasok', f: x => `<b>${esc(x.v.name)}</b><div class="muted small">${x.pos} PO · ${x.grn} penerimaan</div>` }, { h: 'Nilai', f: x => `<span class="pill st-${GRADE_PILL[x.grade]}">${x.grade}</span> <b>${x.score}</b>` },
      { h: 'Tepat waktu', cls: 'num', f: x => fmt(x.ot) }, { h: 'Kelengkapan', cls: 'num', f: x => fmt(x.fill) }, { h: 'Lead time', cls: 'num', f: x => x.lead == null ? '—' : _nf.format(Math.round(x.lead * 10) / 10) + ' hari' },
      { h: 'Retur / klaim', cls: 'num', f: x => `${ctPct(x.ret)}${x.claims ? ` · ${x.claims} klaim` : ''}` }, { h: 'Selisih harga vs PO', cls: 'num', f: x => x.pvBase ? `<span class="${x.pv > 0.5 ? 'neg' : ''}">${x.pv >= 0 ? '+' : ''}${ctPct(x.pv)}</span>` : '—' },
      { h: 'Belanja', cls: 'num', f: x => money(x.spend) }], S, { empty: 'Belum ada pembelian pada periode ini.' }) +
    `<p class="muted small">Bobot: tepat waktu 40%, kelengkapan 20%, mutu 25% (−5 poin per 1% retur dan per klaim), harga 15% (−5 poin per 1% di atas harga PO). Komponen tanpa data diabaikan. Tanggal kirim yang dijanjikan = "Tanggal kirim/jatuh tempo" di PO.</p>`;
}

/* ---------------------------------------------------------
   3. Perjanjian kerangka
   --------------------------------------------------------- */
const AG_KIND = { purchase: 'Pembelian (dengan pemasok)', sales: 'Penjualan (dengan pelanggan)' };
const agDocs = a => a.kind === 'purchase'
  ? [...DB.bills.filter(b => b.agreementId === a.id || (a.allDocs && b.vendorId === a.partyId && b.date >= a.start && b.date <= a.end)).map(d => ['bill', d, purchaseTotals(d).subtotal * fx(d)]),
     ...DB.purchaseOrders.filter(p => p.status !== 'closed' && p.agreementId === a.id && !DB.bills.some(b => b.poId === p.id)).map(d => ['purchaseOrder', d, purchaseTotals(d).subtotal * fx(d)])]
  : [...DB.invoices, ...DB.salesReceipts].filter(i => i.agreementId === a.id || (a.allDocs && i.customerId === a.partyId && i.date >= a.start && i.date <= a.end)).map(d => [DB.invoices.includes(d) ? 'invoice' : 'salesReceipt', d, salesTotals(d).dpp * fx(d)]);
function agStatus(a, today = todayISO()) {
  const docs = agDocs(a), used = round2(sum(docs, x => x[2])), cap = num(a.cap), pct = cap ? used / cap * 100 : null, left = daysBetween(today, a.end);
  const qty = {}; for (const [, d] of docs) for (const l of d.lines || []) if (l.itemId) qty[l.itemId] = (qty[l.itemId] || 0) + num(l.qty);
  const priceOff = []; for (const [t, d] of docs) for (const l of d.lines || []) { const al = (a.lines || []).find(x => x.itemId === l.itemId); if (al && num(al.price) && Math.abs(num(l.rate) - num(al.price)) > 0.5) priceOff.push({ t, d, l, agreed: num(al.price) }); }
  const st = a.end < today ? { key: 'closed', label: 'Berakhir' } : a.start > today ? { key: 'draft', label: 'Belum berlaku' } : pct != null && pct >= 100 ? { key: 'overdue', label: 'Nilai habis' } : left <= num(a.notice ?? 30) ? { key: 'partial', label: `Berakhir ${left} hari lagi` } : pct != null && pct >= 90 ? { key: 'partial', label: 'Hampir habis' } : { key: 'open', label: 'Berlaku' };
  return { docs, used, cap, pct, left, qty, priceOff, st, remain: cap ? round2(cap - used) : null };
}
function pageAgreements(params) {
  const k = AG_KIND[params.k] ? params.k : 'purchase', w = can('write');
  const L = DB.agreements.filter(a => a.kind === k).map(a => ({ a, s: agStatus(a) })).sort((x, y) => (x.s.st.key === 'closed') - (y.s.st.key === 'closed') || x.a.end.localeCompare(y.a.end));
  const party = a => partyName(a.kind === 'purchase' ? 'vendor' : 'customer', a.partyId);
  return pageHead('Perjanjian Kerangka', w ? `<button class="btn primary" data-ag-new="${k}">${icon('plus', 16)} Perjanjian baru</button>` : '', 'Kontrak harga & nilai dengan pemasok atau pelanggan (blanket order / payung): pantau pemakaian nilai dan kuota, kepatuhan harga sepakat, dan tanggal perpanjangan.') + tabs(EXP_TABS, '#/agreements') +
    tabs(Object.entries(AG_KIND).map(([x, l]) => ['#/agreements?k=' + x, l]), '#/agreements?k=' + k) +
    `<div class="kpis row"><div class="kpi"><span>Berlaku</span><b>${L.filter(x => ['open', 'partial', 'overdue'].includes(x.s.st.key)).length}</b></div><div class="kpi ${L.some(x => x.s.st.key === 'partial') ? 'warn' : ''}"><span>Perlu perhatian</span><b>${L.filter(x => x.s.st.key === 'partial' || x.s.st.key === 'overdue').length}</b></div>
      <div class="kpi"><span>Nilai terpakai</span><b>${money(sum(L, x => x.s.used))}</b></div><div class="kpi ${L.some(x => x.s.priceOff.length) ? 'warn' : ''}"><span>Baris beda harga sepakat</span><b>${sum(L, x => x.s.priceOff.length)}</b></div></div>` +
    dataTable([{ h: 'No.', f: x => `<a href="#" data-ag="${x.a.id}"><b>${esc(x.a.number)}</b></a><div class="muted small">${esc(x.a.title || '')}</div>` }, { h: k === 'purchase' ? 'Pemasok' : 'Pelanggan', f: x => esc(party(x.a)) },
      { h: 'Masa berlaku', f: x => `${fmtDate(x.a.start)} – ${fmtDate(x.a.end)}${x.a.autoRenew ? '<div class="muted small">perpanjang otomatis</div>' : ''}` },
      { h: 'Nilai / terpakai', cls: 'num', f: x => `${x.s.cap ? money(x.s.cap) : '<span class="muted">tanpa batas</span>'}<div class="muted small">${money(x.s.used)}${x.s.pct != null ? ' · ' + ctPct(x.s.pct) : ''}</div>` },
      { h: 'Pemakaian', f: x => x.s.pct == null ? '' : `<div class="ag-bar"><i style="width:${Math.min(100, x.s.pct)}%;background:${x.s.pct >= 100 ? 'var(--neg, #c0392b)' : x.s.pct >= 90 ? '#d68910' : 'var(--brand)'}"></i></div>` },
      { h: 'Status', f: x => statusPill(x.s.st) + (x.s.priceOff.length ? ` <span class="pill st-overdue">${x.s.priceOff.length} beda harga</span>` : '') },
      { h: '', cls: 'right', f: x => `<button class="btn sm link" data-ag-view="${x.a.id}">Rincian</button>${w && x.s.st.key !== 'draft' && x.s.left <= num(x.a.notice ?? 30) ? `<button class="btn sm link" data-ag-renew="${x.a.id}">Perpanjang</button>` : ''}` }],
      L, { empty: 'Belum ada perjanjian.' }) +
    `<p class="muted small">Tautkan ${k === 'purchase' ? 'PO/tagihan' : 'faktur/kuitansi'} ke perjanjian di formulirnya, atau aktifkan "hitung semua dokumen pihak ini" di perjanjian. Saat dokumen disimpan, BukuKas memperingatkan bila nilai perjanjian terlampaui atau harga berbeda dari harga sepakat.</p>`;
}
function openAgreement(id, kind) {
  const src = id ? byId('agreements', id) : null;
  const a = src ? structuredClone(src) : { kind: kind || 'purchase', number: '', title: '', partyId: '', start: todayISO(), end: addMonthsKeep(todayISO(), 12), cap: '', notice: 30, autoRenew: false, allDocs: false, lines: [], notes: '' };
  const isP = a.kind === 'purchase', parties = isP ? DB.vendors : DB.customers;
  const row = (l = {}) => `<tr data-l><td><select class="input" name="itemId">${options(DB.items.filter(i => i.active !== false), l.itemId || '', { blank: '—' })}</select></td><td><input class="input num" type="number" step="any" name="price" value="${l.price ?? ''}"></td><td><input class="input num" type="number" step="any" name="qtyMax" value="${l.qtyMax ?? ''}"></td><td><button type="button" class="icon-btn" data-row-del>${icon('trash', 14)}</button></td></tr>`;
  const m = openModal({ title: src ? 'Perjanjian ' + src.number : 'Perjanjian kerangka baru', size: 'lg', body: `<form data-agf onsubmit="return false"><div class="grid g3">
    ${field('Jenis', `<select class="input" name="kind" ${src ? 'disabled' : ''}>${Object.entries(AG_KIND).map(([k, l]) => `<option value="${k}" ${k === a.kind ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`)}${field('Nomor *', `<input class="input" name="number" value="${esc(a.number)}">`)}${field('Judul', `<input class="input" name="title" value="${esc(a.title || '')}">`)}
    ${field(isP ? 'Pemasok *' : 'Pelanggan *', `<select class="input" name="partyId">${options(parties.filter(p => p.active !== false || p.id === a.partyId), a.partyId, { blank: '—' })}</select>`)}${field('Mulai', `<input class="input" type="date" name="start" value="${a.start}">`)}${field('Berakhir *', `<input class="input" type="date" name="end" value="${a.end}">`)}
    ${field('Nilai maksimum (sebelum pajak)', `<input class="input num" type="number" step="any" name="cap" value="${a.cap || ''}">`)}${field('Ingatkan sebelum berakhir (hari)', `<input class="input num" type="number" name="notice" value="${a.notice ?? 30}">`)}
    <div><label class="check"><input type="checkbox" name="autoRenew" ${a.autoRenew ? 'checked' : ''}> Perpanjang otomatis</label><label class="check"><input type="checkbox" name="allDocs" ${a.allDocs ? 'checked' : ''}> Hitung semua dokumen pihak ini dalam masa berlaku</label></div></div>
    <h4>Harga sepakat & kuota per produk</h4><table class="table compact"><thead><tr><th>Produk</th><th>Harga sepakat</th><th>Kuota qty</th><th></th></tr></thead><tbody data-lines>${(a.lines.length ? a.lines : [{}]).map(row).join('')}</tbody></table><button type="button" class="btn sm" data-l-add>${icon('plus', 14)} Baris</button>
    ${field('Catatan / ketentuan', `<textarea class="input" name="notes" rows="2">${esc(a.notes || '')}</textarea>`)}</form>`,
    footer: `${src && can('write') ? '<button class="btn danger-text" data-del>Hapus</button>' : ''}<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>` });
  const f = $('[data-agf]', m.el);
  f.addEventListener('click', e => { if (e.target.closest('[data-l-add]')) $('[data-lines]', f).insertAdjacentHTML('beforeend', row()); const x = e.target.closest('[data-row-del]'); if (x) x.closest('tr').remove(); });
  $('[data-del]', m.el)?.addEventListener('click', async () => { if (!await confirmDialog('Hapus perjanjian ini? Tautan di dokumen tetap tersimpan.')) return; try { await commitBatch([{ coll: 'agreements', id: src.id, delete: true }], 'Hapus perjanjian'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } });
  $('[data-ok]', m.el).onclick = async () => {
    const v = { ...a, kind: src ? a.kind : f.kind.value, number: f.number.value.trim(), title: f.title.value.trim(), partyId: f.partyId.value, start: f.start.value, end: f.end.value, cap: num(f.cap.value), notice: num(f.notice.value), autoRenew: f.autoRenew.checked, allDocs: f.allDocs.checked, notes: f.notes.value.trim(),
      lines: $$('[data-l]', f).map(tr => ({ itemId: $('[name=itemId]', tr).value, price: num($('[name=price]', tr).value), qtyMax: num($('[name=qtyMax]', tr).value) })).filter(l => l.itemId) };
    v.date = v.start;
    if (!v.number || !v.partyId || !v.end) return toast('Isi nomor, pihak, dan tanggal berakhir', 'err');
    if (v.end < v.start) return toast('Tanggal berakhir sebelum tanggal mulai', 'err');
    try { await commitBatch([{ coll: 'agreements', data: { ...v, id: src?.id || uid(), created: src?.created || new Date().toISOString() } }], 'Perjanjian ' + v.number); m.close(); toast('Perjanjian disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openAgreementView(id) {
  const a = byId('agreements', id), s = agStatus(a);
  openModal({ title: `Perjanjian ${a.number}`, size: 'lg', body: `<p>${esc(partyName(a.kind === 'purchase' ? 'vendor' : 'customer', a.partyId))} · ${fmtDate(a.start)} – ${fmtDate(a.end)} · ${statusPill(s.st)}</p>
    <div class="kpis row"><div class="kpi"><span>Nilai</span><b>${s.cap ? money(s.cap) : '—'}</b></div><div class="kpi"><span>Terpakai</span><b>${money(s.used)}</b></div><div class="kpi"><span>Sisa</span><b>${s.remain == null ? '—' : money(s.remain)}</b></div></div>
    <h4>Kuota per produk</h4>` + dataTable([{ h: 'Produk', f: l => esc(getItem(l.itemId)?.name || '?') }, { h: 'Harga sepakat', cls: 'num', f: l => l.price ? money(l.price) : '—' }, { h: 'Kuota', cls: 'num', f: l => l.qtyMax ? _nf.format(l.qtyMax) : '—' }, { h: 'Terpakai', cls: 'num', f: l => `<span class="${l.qtyMax && (s.qty[l.itemId] || 0) > l.qtyMax ? 'neg' : ''}">${_nf.format(s.qty[l.itemId] || 0)}</span>` }], a.lines || [], { empty: 'Tanpa rincian produk.' }) +
    `<h4>Dokumen</h4>` + dataTable([{ h: 'Dokumen', f: ([t, d]) => `<a href="#" data-open="${t}" data-id="${d.id}">${esc(TXN_TYPES[t]?.label || t)} ${esc(d.number || '')}</a>` }, { h: 'Tanggal', f: ([, d]) => fmtDate(d.date) }, { h: 'Nilai', cls: 'num', f: ([, , v]) => money(v) }], s.docs, { empty: 'Belum ada dokumen.' }) +
    (s.priceOff.length ? `<h4>Beda harga sepakat</h4>` + dataTable([{ h: 'Dokumen', f: x => esc(x.d.number || '') }, { h: 'Produk', f: x => esc(getItem(x.l.itemId)?.name || '') }, { h: 'Harga sepakat', cls: 'num', f: x => money(x.agreed) }, { h: 'Harga dokumen', cls: 'num', f: x => money(num(x.l.rate)) }], s.priceOff) : '') +
    (a.notes ? `<p class="muted small">${esc(a.notes)}</p>` : ''), footer: '<button class="btn primary" data-close>Tutup</button>' });
}
async function agRenew(id) {
  const a = byId('agreements', id), months = Math.max(1, Math.round(daysBetween(a.start, a.end) / 30.4));
  const ok = await confirmDialog(`Perpanjang ${esc(a.number)} selama ${months} bulan (sampai ${fmtDate(addMonthsKeep(a.end, months))})?`, { okText: 'Perpanjang' }); if (!ok) return;
  try { await commitBatch([{ coll: 'agreements', data: { ...a, end: addMonthsKeep(a.end, months), renewals: [...(a.renewals || []), { at: todayISO(), prevEnd: a.end }] } }], 'Perpanjang ' + a.number); toast('Perjanjian diperpanjang'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
}
formExt({
  types: ['bill', 'purchaseOrder', 'invoice', 'salesReceipt'],
  fields: (type, doc) => {
    const kind = ['bill', 'purchaseOrder'].includes(type) ? 'purchase' : 'sales', T = todayISO();
    const L = DB.agreements.filter(a => a.kind === kind && ((a.start <= (doc.date || T) && a.end >= (doc.date || T)) || a.id === doc.agreementId));
    return L.length ? field('Perjanjian kerangka', `<select class="input" name="agreementId"><option value="">—</option>${L.map(a => `<option value="${a.id}" ${a.id === doc.agreementId ? 'selected' : ''}>${esc(a.number)} · ${esc(partyName(kind === 'purchase' ? 'vendor' : 'customer', a.partyId))}</option>`).join('')}</select>`) : '';
  },
  read: (type, f, out) => {
    if (!f.agreementId) return true;
    if (!f.agreementId.value) { delete out.agreementId; return true; }
    out.agreementId = f.agreementId.value;
    const a = byId('agreements', out.agreementId), pk = a?.kind === 'purchase' ? 'vendorId' : 'customerId';
    if (a && out[pk] && out[pk] !== a.partyId) { toast('Perjanjian ' + a.number + ' milik pihak lain', 'err'); return false; }
    if (a && num(a.cap)) {
      const s = agStatus({ ...a, allDocs: false }), cur = (a.kind === 'purchase' ? purchaseTotals(out).subtotal : salesTotals(out).dpp) * fx(out);
      const prev = s.docs.find(([, d]) => d.id === out.id); const after = round2(s.used - (prev ? prev[2] : 0) + cur);
      if (after > num(a.cap) + 0.5) toast(`Peringatan: nilai perjanjian ${a.number} terlampaui (${money(after)} dari ${money(a.cap)})`, 'err');
    }
    const off = (out.lines || []).filter(l => { const al = (a?.lines || []).find(x => x.itemId === l.itemId); return al && num(al.price) && Math.abs(num(l.rate) - num(al.price)) > 0.5; });
    if (off.length) toast(`${off.length} baris berbeda dari harga sepakat ${a.number}`, 'err');
    return true;
  },
});

/* ---------------------------------------------------------
   4. Polis asuransi
   --------------------------------------------------------- */
const INS_KIND = { par: 'Property All Risk / kebakaran', mv: 'Kendaraan bermotor', cargo: 'Pengangkutan (cargo)', heavy: 'Alat berat', cgl: 'Tanggung gugat umum (CGL)', money: 'Uang (cash in safe/transit)', health: 'Kesehatan karyawan', other: 'Lainnya' };
function insStatus(p, today = todayISO()) {
  if (p.end < today) return { key: 'closed', label: 'Berakhir' };
  const d = daysBetween(today, p.end);
  return !p.expenseId && !p.paid ? { key: 'overdue', label: 'Premi belum dibayar' } : d <= 30 ? { key: 'partial', label: `Berakhir ${d} hari lagi` } : { key: 'open', label: 'Aktif' };
}
/* Nilai pertanggungan vs nilai aset (dibagi proporsional harga perolehan bila satu polis menutup beberapa aset) */
function insCoverage(today = todayISO()) {
  const act = DB.policies.filter(p => p.start <= today && p.end >= today), cov = {};
  for (const p of act) {
    const as = (p.assetIds || []).map(id => byId('assets', id)).filter(Boolean), base = sum(as, a => num(a.cost)) || 1;
    for (const a of as) (cov[a.id] ||= []).push({ p, si: round2(num(p.sumInsured) * num(a.cost) / base) });
  }
  return DB.assets.filter(a => a.active !== false && !a.disposed && !/tanah/i.test(a.name)).map(a => {
    const st = assetStatus(a), si = round2(sum(cov[a.id] || [], x => x.si)), ratio = num(a.cost) ? si / num(a.cost) : 0;
    return { a, book: st.book, cost: num(a.cost), si, ratio, pols: (cov[a.id] || []).map(x => x.p), flag: !si ? 'none' : ratio < 0.8 ? 'under' : ratio > 1.3 ? 'over' : 'ok' };
  });
}
function pageInsurance(params) {
  const v = params.v === 'cov' ? 'cov' : 'pol', w = can('write'), P = DB.policies.slice().sort((a, b) => a.end.localeCompare(b.end)), C = insCoverage();
  const act = P.filter(p => insStatus(p).key !== 'closed');
  const head = pageHead('Polis Asuransi', w ? `<button class="btn primary" data-ins>${icon('plus', 16)} Polis baru</button>` : '', 'Daftar polis, objek & nilai pertanggungan dibanding nilai aset, premi dibayar di muka yang diamortisasi, dan klaim.') + tabs(ACCT_TABS, '#/insurance') +
    `<nav class="seg">${[['pol', 'Polis'], ['cov', 'Kecukupan pertanggungan']].map(([k, l]) => `<a href="#/insurance?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>` +
    `<div class="kpis row"><div class="kpi"><span>Polis aktif</span><b>${act.length}</b></div><div class="kpi"><span>Premi setahun</span><b>${money(sum(act, p => num(p.premium)))}</b></div>
      <div class="kpi ${C.some(x => x.flag === 'none' || x.flag === 'under') ? 'warn' : ''}"><span>Aset tanpa/kurang asuransi</span><b>${C.filter(x => x.flag === 'none' || x.flag === 'under').length}</b></div><div class="kpi ${act.some(p => insStatus(p).key !== 'open') ? 'warn' : ''}"><span>Perlu tindakan</span><b>${act.filter(p => insStatus(p).key !== 'open').length}</b></div></div>`;
  if (v === 'cov') return head + dataTable([{ h: 'Aset', f: x => esc(x.a.name) }, { h: 'Harga perolehan', cls: 'num', f: x => money(x.cost) }, { h: 'Nilai buku', cls: 'num', f: x => money(x.book) }, { h: 'Nilai pertanggungan', cls: 'num', f: x => money(x.si) },
    { h: 'Rasio', cls: 'num', f: x => x.si ? ctPct(x.ratio * 100) : '—' }, { h: 'Polis', f: x => x.pols.map(p => esc(p.number)).join(', ') || '—' },
    { h: 'Status', f: x => x.flag === 'none' ? '<span class="pill st-overdue">Tidak diasuransikan</span>' : x.flag === 'under' ? '<span class="pill st-partial">Di bawah nilai (underinsured)</span>' : x.flag === 'over' ? '<span class="pill st-open">Di atas nilai</span>' : '<span class="pill st-paid">Memadai</span>' }], C, { empty: 'Belum ada aset tetap.' }) +
    `<p class="muted small">Underinsured bila nilai pertanggungan &lt; 80% harga perolehan (pendekatan nilai pengganti). Pada kerugian sebagian, penanggung umumnya menerapkan prinsip rata-rata (average clause): ganti rugi dikurangi sebanding kekurangan nilai pertanggungan.</p>`;
  return head + dataTable([{ h: 'No. polis', f: p => `<a href="#" data-ins="${p.id}"><b>${esc(p.number)}</b></a><div class="muted small">${esc(INS_KIND[p.kind] || '')}</div>` }, { h: 'Penanggung', f: p => esc(partyName('vendor', p.insurerId) || p.insurer || '') },
    { h: 'Periode', f: p => `${fmtDate(p.start)} – ${fmtDate(p.end)}` }, { h: 'Objek', f: p => (p.assetIds || []).map(id => esc(byId('assets', id)?.name || '?')).join(', ') || esc(p.object || '—') },
    { h: 'Nilai pertanggungan', cls: 'num', f: p => money(num(p.sumInsured)) }, { h: 'Premi', cls: 'num', f: p => money(num(p.premium)) },
    { h: 'Klaim', cls: 'num', f: p => (p.claims || []).length ? `${(p.claims || []).length} · ${money(sum(p.claims, c => num(c.received)))}` : '—' }, { h: 'Status', f: p => statusPill(insStatus(p)) },
    { h: '', cls: 'right', f: p => w ? `${!p.expenseId && !p.paid ? `<button class="btn sm link" data-ins-pay="${p.id}">Bayar premi</button>` : ''}<button class="btn sm link" data-ins-claim="${p.id}">Klaim</button>${insStatus(p).key === 'partial' ? `<button class="btn sm link" data-ins-renew="${p.id}">Perpanjang</button>` : ''}` : '' }],
    P, { empty: 'Belum ada polis.' });
}
function openPolicy(id) {
  const src = id ? byId('policies', id) : null;
  const p = src ? structuredClone(src) : { number: '', kind: 'par', insurerId: '', insurer: '', start: todayISO(), end: addMonthsKeep(todayISO(), 12), sumInsured: '', premium: '', deductible: '', assetIds: [], object: '', notes: '' };
  const m = openModal({ title: src ? 'Polis ' + src.number : 'Polis asuransi baru', size: 'lg', body: `<form data-pf onsubmit="return false"><div class="grid g3">
    ${field('No. polis *', `<input class="input" name="number" value="${esc(p.number)}">`)}${field('Jenis', `<select class="input" name="kind">${Object.entries(INS_KIND).map(([k, l]) => `<option value="${k}" ${k === p.kind ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`)}${field('Perusahaan asuransi (pemasok)', `<select class="input" name="insurerId">${options(DB.vendors, p.insurerId || '', { blank: '—' })}</select>`)}
    ${field('Mulai', `<input class="input" type="date" name="start" value="${p.start}">`)}${field('Berakhir *', `<input class="input" type="date" name="end" value="${p.end}">`)}${field('Nilai pertanggungan', `<input class="input num" type="number" step="any" name="sumInsured" value="${p.sumInsured || ''}">`)}
    ${field('Premi (total periode)', `<input class="input num" type="number" step="any" name="premium" value="${p.premium || ''}">`)}${field('Risiko sendiri (deductible)', `<input class="input num" type="number" step="any" name="deductible" value="${p.deductible || ''}">`)}${field('Objek lain', `<input class="input" name="object" value="${esc(p.object || '')}" placeholder="mis. persediaan gudang Cikarang">`)}</div>
    ${field('Aset yang diasuransikan', `<select class="input" name="assetIds" multiple size="5">${DB.assets.filter(a => a.active !== false || (p.assetIds || []).includes(a.id)).map(a => `<option value="${a.id}" ${(p.assetIds || []).includes(a.id) ? 'selected' : ''}>${esc(a.name)} · ${money(num(a.cost))}</option>`).join('')}</select>`)}
    ${field('Catatan', `<textarea class="input" name="notes" rows="2">${esc(p.notes || '')}</textarea>`)}</form>`,
    footer: `${src && can('write') ? '<button class="btn danger-text" data-del>Hapus</button>' : ''}<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>` });
  const f = $('[data-pf]', m.el);
  $('[data-del]', m.el)?.addEventListener('click', async () => { if (!await confirmDialog('Hapus polis ini? Pengeluaran premi & jadwal amortisasi tidak ikut terhapus.')) return; try { await commitBatch([{ coll: 'policies', id: src.id, delete: true }], 'Hapus polis'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } });
  $('[data-ok]', m.el).onclick = async () => {
    const v = { ...p, number: f.number.value.trim(), kind: f.kind.value, insurerId: f.insurerId.value, start: f.start.value, end: f.end.value, sumInsured: num(f.sumInsured.value), premium: num(f.premium.value), deductible: num(f.deductible.value), object: f.object.value.trim(), notes: f.notes.value.trim(), assetIds: [...f.assetIds.selectedOptions].map(o => o.value) };
    v.date = v.start;
    if (!v.number || !v.end || v.end < v.start) return toast('Isi nomor dan periode polis dengan benar', 'err');
    try { await commitBatch([{ coll: 'policies', data: { ...v, id: src?.id || uid(), created: src?.created || new Date().toISOString() } }], 'Polis ' + v.number); m.close(); toast('Polis disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
/* Bayar premi: pengeluaran ke "Asuransi Dibayar di Muka" + jadwal amortisasi bulanan ke "Beban Asuransi" */
function openInsPay(id) {
  const p = byId('policies', id), months = Math.max(1, Math.round(daysBetween(p.start, p.end) / 30.4));
  const m = openModal({ title: 'Bayar premi · ' + p.number, body: `<form data-ip onsubmit="return false"><div class="grid g2">${field('Tanggal bayar', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Jumlah premi', `<input class="input num" type="number" step="any" name="amount" value="${num(p.premium)}">`)}
    ${field('Dibayar dari', acctSel('acct', firstBank(), a => a.type === 'bank'))}${field('Diamortisasi (bulan)', `<input class="input num" type="number" name="months" value="${months}">`)}</div>
    <p class="muted small">Premi dicatat sebagai Asuransi Dibayar di Muka dan dibebankan tiap bulan lewat jadwal <a href="#/amortization">Amortisasi</a> mulai ${periodName(p.start.slice(0, 7))}.</p></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Catat</button>' });
  $('[data-ok]', m.el).onclick = async () => {
    const f = $('[data-ip]', m.el), amt = num(f.amount.value); if (!(amt > 0)) return toast('Isi jumlah', 'err');
    if (!await closeGuard([f.date.value])) return;
    const pre = sysAcct('prepaid_ins').id, ex = { id: uid(), number: nextNumber('expense'), date: f.date.value, payAcct: f.acct.value, payeeType: p.insurerId ? 'vendor' : '', payeeId: p.insurerId || '', method: 'Transfer Bank', memo: 'Premi asuransi polis ' + p.number, taxRate: 0, lines: [{ acct: pre, desc: 'Premi ' + (INS_KIND[p.kind] || '') + ' ' + p.number, qty: 1, rate: amt }], created: new Date().toISOString() };
    const am = { id: uid(), kind: 'prepaid', name: 'Asuransi ' + p.number, amount: amt, months: Math.max(1, num(f.months.value)), start: p.start.slice(0, 7), balAcct: pre, plAcct: sysAcct('ins_exp').id, partyId: p.insurerId || '', active: true, policyId: p.id };
    try { await commitBatch([{ coll: 'expenses', data: ex }, { coll: 'amortizations', data: am }, { coll: 'policies', data: { ...p, expenseId: ex.id, amortId: am.id, paid: true } }], 'Premi asuransi ' + p.number); m.close(); toast('Premi dicatat & dijadwalkan amortisasinya'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openInsClaim(id) {
  const p = byId('policies', id), CL = p.claims || [];
  const m = openModal({ title: 'Klaim · polis ' + p.number, size: 'lg', body: dataTable([{ h: 'Tanggal kejadian', f: c => fmtDate(c.date) }, { h: 'Uraian', f: c => esc(c.desc) }, { h: 'Kerugian', cls: 'num', f: c => money(num(c.loss)) }, { h: 'Diterima', cls: 'num', f: c => c.received ? `${money(num(c.received))}<div class="muted small">${fmtDate(c.receivedDate)}</div>` : '—' },
      { h: '', cls: 'right', f: (c, i) => !c.received && can('write') ? `<button class="btn sm link" data-cl-recv="${CL.indexOf(c)}">Terima penggantian</button>` : '' }], CL, { empty: 'Belum ada klaim.' }) +
    `<h4>Klaim baru</h4><form data-cf onsubmit="return false"><div class="grid g3">${field('Tanggal kejadian', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Taksiran kerugian', `<input class="input num" type="number" step="any" name="loss">`)}${field('Uraian', '<input class="input" name="desc">')}</div></form>
    <div data-rv hidden><h4>Penggantian diterima</h4><form data-rf onsubmit="return false"><div class="grid g3">${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Jumlah', '<input class="input num" type="number" step="any" name="amount">')}${field('Diterima di', acctSel('acct', firstBank(), a => a.type === 'bank'))}</div><button class="btn primary sm" data-rv-ok>Catat penerimaan</button></form></div>`,
    footer: '<button class="btn" data-close>Tutup</button><button class="btn primary" data-ok>Tambah klaim</button>' });
  let idx = -1;
  m.el.addEventListener('click', e => { const b = e.target.closest('[data-cl-recv]'); if (b) { idx = +b.dataset.clRecv; $('[data-rv]', m.el).hidden = false; $('[data-rf] [name=amount]', m.el).value = Math.max(0, num(CL[idx].loss) - num(p.deductible)); } });
  $('[data-rv-ok]', m.el).onclick = async () => {
    const f = $('[data-rf]', m.el), amt = num(f.amount.value); if (!(amt > 0) || idx < 0) return toast('Isi jumlah', 'err');
    if (!await closeGuard([f.date.value])) return;
    const claims = CL.map((c, i) => i === idx ? { ...c, received: amt, receivedDate: f.date.value } : c);
    const j = { id: uid(), number: nextNumber('journal'), date: f.date.value, memo: `Penggantian klaim asuransi ${p.number}: ${CL[idx].desc}`, policyId: p.id, lines: [{ acct: f.acct.value, debit: amt, credit: 0, desc: 'Klaim asuransi' }, { acct: sysAcct('ins_claim').id, debit: 0, credit: amt, desc: 'Pendapatan klaim asuransi' }], created: new Date().toISOString() };
    try { await commitBatch([{ coll: 'journals', data: j }, { coll: 'policies', data: { ...p, claims } }], 'Klaim asuransi ' + p.number); m.close(); toast('Penggantian klaim dicatat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
  $('[data-ok]', m.el).onclick = async () => {
    const f = $('[data-cf]', m.el); if (!f.desc.value.trim()) return toast('Isi uraian', 'err');
    try { await commitBatch([{ coll: 'policies', data: { ...p, claims: [...CL, { date: f.date.value, desc: f.desc.value.trim(), loss: num(f.loss.value) }] } }], 'Klaim asuransi ' + p.number); m.close(); toast('Klaim dicatat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
async function insRenew(id) {
  const p = byId('policies', id), months = Math.max(1, Math.round(daysBetween(p.start, p.end) / 30.4));
  const n = { ...structuredClone(p), id: uid(), number: p.number + '-R', start: addDays(p.end, 1), end: addMonthsKeep(p.end, months), claims: [], expenseId: '', amortId: '', paid: false, renewedFrom: p.id, created: new Date().toISOString() };
  n.date = n.start;
  try { await commitBatch([{ coll: 'policies', data: n }], 'Perpanjang polis ' + p.number); toast('Polis perpanjangan dibuat — perbarui nomor & premi'); refresh(); openPolicy(n.id); } catch (e) { toast(errMsg(e), 'err'); }
}

EXP_TABS.push(['#/vendor-score', 'Kinerja pemasok'], ['#/agreements', 'Perjanjian kerangka']);
ACCT_TABS.push(['#/insurance', 'Asuransi']);
CLICK_EXT.push(
  ['[data-sod-reload]', (x, e, { A }) => A(() => sodLoad(true))],
  ['[data-ag-new]', (x, e, { W }) => W(() => openAgreement(null, x.dataset.agNew))],
  ['[data-ag]', (x, e, { W }) => { e.preventDefault(); return W(() => openAgreement(x.dataset.ag)); }],
  ['[data-ag-view]', x => { openAgreementView(x.dataset.agView); return true; }],
  ['[data-ag-renew]', (x, e, { W }) => W(() => agRenew(x.dataset.agRenew))],
  ['[data-ins]', (x, e, { W }) => { e.preventDefault(); return W(() => openPolicy(x.dataset.ins || null)); }],
  ['[data-ins-pay]', (x, e, { W }) => W(() => openInsPay(x.dataset.insPay))],
  ['[data-ins-claim]', (x, e, { W }) => W(() => openInsClaim(x.dataset.insClaim))],
  ['[data-ins-renew]', (x, e, { W }) => W(() => insRenew(x.dataset.insRenew))],
);
