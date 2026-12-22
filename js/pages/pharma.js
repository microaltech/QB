/* =========================================================
   Batch BW — Apotek & Pedagang Besar Farmasi (PBF)
   1. Apotek: golongan obat & HET per produk, penjualan resep/non-resep (obat keras, psikotropika, narkotika wajib
      resep dokter), jasa resep (tuslah & embalase), harga tidak boleh melebihi HET, register bulanan
      psikotropika/narkotika/prekursor (saldo awal, masuk, keluar, akhir), pemantauan kedaluwarsa per lot,
      pemusnahan obat dengan berita acara
   2. PBF: izin sarana pelanggan (apotek, RS, klinik, PBF, toko obat) dengan masa berlaku, uji kepatuhan penyaluran
      (obat keras hanya ke sarana berizin, toko obat hanya obat bebas/bebas terbatas), kepatuhan HET, retur obat
      kedaluwarsa ke principal sebagai klaim (diterima sebagai kredit pemasok/tunai, sisa ditolak dibebankan)
   ========================================================= */
Object.assign(IND_MODS, {
  apotek: ['Apotek', 'Golongan obat & HET, penjualan resep dengan tuslah/embalase, register psikotropika/narkotika/prekursor, kedaluwarsa per lot, pemusnahan obat.', '#/pharmacy'],
  pbf: ['PBF (distributor farmasi)', 'Izin sarana pelanggan, kepatuhan penyaluran obat keras & HET, retur obat kedaluwarsa ke principal.', '#/pbf'],
});
Object.assign(IND_ACCTS, {
  apotek: [['4-4636', 'Pendapatan Jasa Resep (Tuslah & Embalase)', 'income', 'rx_fee'], ['6-6834', 'Beban Pemusnahan Obat Rusak/Kedaluwarsa', 'expense', 'rx_destroy']],
  pbf: [['1-1205', 'Piutang Klaim Retur Obat Kedaluwarsa ke Principal', 'oca', 'pbf_edclaim'], ['6-6836', 'Kerugian Klaim Retur Kedaluwarsa Ditolak', 'expense', 'pbf_edloss']],
});
const phA = k => sysAcct(k)?.id || '';
const DRUG_CLS = { bebas: ['Obat bebas', '#2e7d32'], terbatas: ['Obat bebas terbatas', '#1565c0'], keras: ['Obat keras', '#c62828'], psiko: ['Psikotropika', '#6a1b9a'], narko: ['Narkotika', '#4e342e'], prekursor: ['Prekursor', '#ef6c00'], alkes: ['Alat kesehatan / BMHP', '#546e7a'] };
const RX_ONLY = ['keras', 'psiko', 'narko'], REG_CLS = ['psiko', 'narko', 'prekursor'];
const drugOf = it => it?.drug || {};
const drugItems = () => DB.items.filter(i => i.active !== false && i.type === 'inventory');
const PH_LIC = { apotek: 'Apotek', rs: 'Rumah sakit / IFRS', klinik: 'Klinik / puskesmas', pbf: 'PBF', toko: 'Toko obat', lain: 'Tanpa izin farmasi' };
const phCfg = () => ({ tuslah: 1000, embalase: 1000, edDays: 180, ...(DB.company.pharma || {}) });

/* Harga jual termasuk PPN per unit; HET adalah harga eceran tertinggi termasuk pajak */
const phGross = (rate, taxable, taxRate = num(DB.company.taxRate)) => round2(num(rate) * (1 + (taxable ? taxRate : 0) / 100));
function rxSaleOps(rx, { depositAcct, taxRate = num(DB.company.taxRate) }, alloc = numberAllocator()) {
  const L = (rx.lines || []).filter(l => l.itemId && num(l.qty) > 0); if (!L.length) throw new Error('Isi minimal satu obat');
  const needRx = L.filter(l => RX_ONLY.includes(drugOf(getItem(l.itemId)).cls));
  if (needRx.length && (!rx.rxNo || !rx.doctor)) throw new Error(`${needRx.map(l => getItem(l.itemId).name).join(', ')} hanya dapat diserahkan dengan resep dokter`);
  for (const l of L) { const it = getItem(l.itemId), d = drugOf(it), g = phGross(l.rate, it.taxable !== false, taxRate);
    if (num(d.het) && g > num(d.het) + 0.5) throw new Error(`Harga ${it.name} ${money(g)} melebihi HET ${money(d.het)}`);
    if (num(l.qty) > qtyOnHand(it) + 0.004) throw new Error(`Stok ${it.name} hanya ${_nf.format(qtyOnHand(it))}`); }
  const cfg = phCfg(), nR = rx.rxNo ? L.length : 0, fee = round2(nR * num(rx.tuslah ?? cfg.tuslah) + (rx.rxNo ? num(rx.embalase ?? cfg.embalase) : 0));
  let cust = rx.customerId ? getCustomer(rx.customerId) : DB.customers.find(c => c.posDefault); const ops = [];
  if (!cust) { cust = { id: uid(), name: 'Pelanggan Umum (Kasir)', posDefault: true, terms: 0, active: true }; ops.push({ coll: 'customers', data: cust }); }
  const r = { id: uid(), number: alloc('salesReceipt'), date: rx.date, customerId: cust.id, depositAcct: depositAcct || firstBank(), method: 'Tunai', taxRate, discountPct: 0, currency: HOME_CUR, fxRate: 1, warehouseId: defaultWh(), created: new Date().toISOString(),
    memo: rx.rxNo ? `Resep ${rx.rxNo} · ${rx.patient || ''} · dr. ${rx.doctor}` : 'Penjualan obat tanpa resep', lines: [...L.map(l => ({ itemId: l.itemId, desc: getItem(l.itemId).name + (l.sig ? ` (${l.sig})` : ''), qty: num(l.qty), rate: num(l.rate), taxable: getItem(l.itemId).taxable !== false && taxRate > 0 })),
      ...(fee ? [{ itemId: '', desc: `Jasa resep: tuslah ${nR} R/${rx.rxNo ? ' + embalase' : ''}`, qty: 1, rate: fee, taxable: taxRate > 0, incAcct: phA('rx_fee') }] : [])] };
  const rec = { id: uid(), number: `RX-${rx.date.slice(0, 4)}-${String(DB.rxScripts.length + 1).padStart(5, '0')}`, date: rx.date, rxNo: rx.rxNo || '', doctor: rx.doctor || '', sip: rx.sip || '', patient: rx.patient || '', patientAddr: rx.patientAddr || '', lines: L.map(l => ({ itemId: l.itemId, qty: num(l.qty), rate: num(l.rate), sig: l.sig || '', cls: drugOf(getItem(l.itemId)).cls || '' })), fee, receiptId: r.id };
  return [...ops, { coll: 'salesReceipts', data: { ...r, rxId: rec.id } }, { coll: 'rxScripts', data: rec }];
}
/* Mutasi stok per dokumen bertanggal (selain transfer gudang) untuk register bulanan */
function phMoves(itemId) {
  const out = [], push = (date, q, kind) => { if (q) out.push({ date, q: round2(q), kind }); };
  const docs = (list, sign, kind) => { for (const d of list) for (const l of d.lines || []) if (!l.noStock) for (const x of expandLine(l)) if (x.itemId === itemId) push(d.date, sign * x.qty, kind); };
  docs(DB.invoices, -1, 'out'); docs(DB.salesReceipts, -1, 'out'); docs(DB.deliveries, -1, 'out'); docs(DB.vendorCredits, -1, 'ret'); docs(DB.bills, 1, 'in'); docs(DB.expenses, 1, 'in'); docs(DB.creditMemos, 1, 'in');
  for (const a of DB.stockAdjustments) for (const l of a.lines || []) if (l.itemId === itemId) push(a.date, num(l.diff), 'adj');
  return out;
}
function phRegister(month, classes = REG_CLS) {
  const s = month + '-01', e = monthEnd(s);
  return drugItems().filter(it => classes.includes(drugOf(it).cls)).map(it => {
    const M = phMoves(it.id), after = sum(M.filter(m => m.date > e), m => m.q), close = round2(qtyOnHand(it) - after), inM = M.filter(m => m.date >= s && m.date <= e);
    const qin = round2(sum(inM.filter(m => m.kind === 'in'), m => m.q)), qout = round2(-sum(inM.filter(m => m.kind === 'out'), m => m.q)), other = round2(sum(inM.filter(m => !['in', 'out'].includes(m.kind)), m => m.q)), open = round2(close - qin + qout - other);
    const rx = DB.rxScripts.filter(r => r.date >= s && r.date <= e && r.lines.some(l => l.itemId === it.id));
    return { item: it, cls: drugOf(it).cls, open, qin, qout, other, close, rxCount: rx.length, patients: new Set(rx.map(r => r.patient)).size };
  });
}
function phExpiring(days = phCfg().edDays, asOf = todayISO()) {
  const lim = addDays(asOf, days), out = [];
  for (const it of drugItems()) if (typeof lotBalances === 'function') for (const b of lotBalances(it.id)) if (!b.untracked && b.left > 0 && b.exp && b.exp <= lim) out.push({ item: it, lot: b.lot, exp: b.exp, left: b.left, expired: b.exp < asOf, value: round2(b.left * num(it.cost)) });
  return out.sort((a, b) => a.exp.localeCompare(b.exp));
}
/* Pemusnahan (apotek) atau retur ED ke principal (PBF) = pengurangan stok bernilai HPP */
function phWriteOutOps(kind, { date, itemId, qty, lot, witnesses = '', method = '', vendorId = '', ref = '' }, alloc = numberAllocator()) {
  const it = getItem(itemId), q = round2(num(qty)); if (!it || !(q > 0)) throw new Error('Pilih obat dan jumlah');
  if (q > qtyOnHand(it) + 0.004) throw new Error(`Stok ${it.name} hanya ${_nf.format(qtyOnHand(it))}`);
  if (kind === 'destroy' && !witnesses.trim()) throw new Error('Isi saksi berita acara pemusnahan');
  if (kind === 'return' && !vendorId) throw new Error('Pilih principal');
  const cost = num(it.cost), adj = { id: uid(), number: alloc('stockAdjustment'), date, warehouseId: defaultWh(), acct: phA(kind === 'destroy' ? 'rx_destroy' : 'pbf_edclaim'), created: new Date().toISOString(),
    memo: kind === 'destroy' ? `Berita acara pemusnahan ${it.name}${lot ? ' lot ' + lot : ''} · ${method || 'dimusnahkan'} · saksi: ${witnesses}` : `Retur kedaluwarsa ke ${partyName('vendors', vendorId)} · ${it.name}${lot ? ' lot ' + lot : ''}${ref ? ' · ' + ref : ''}`,
    lines: [{ itemId, counted: '', diff: -q, cost, lot: lot || '' }] };
  if (kind === 'destroy') return [{ coll: 'stockAdjustments', data: { ...adj, rxDestroy: { lot: lot || '', witnesses, method } } }];
  const ret = { id: uid(), number: `RED-${String(DB.pbfReturns.length + 1).padStart(5, '0')}`, date, vendorId, itemId, lot: lot || '', qty: q, value: round2(q * cost), ref, adjId: adj.id, status: 'open', settled: [] };
  return [{ coll: 'stockAdjustments', data: { ...adj, pbfReturnId: ret.id } }, { coll: 'pbfReturns', data: ret }];
}
const pbfOpen = r => round2(num(r.value) - sum(r.settled || [], s => num(s.amount)));
function pbfSettleOps(r, { date, accepted, mode, bank }, alloc = numberAllocator()) {
  const open = pbfOpen(r), acc = round2(num(accepted)); if (!(acc >= 0) || acc > open + 0.004) throw new Error(`Nilai diterima maksimal ${money(open)}`);
  const rej = round2(open - acc), ops = [], set = [];
  if (acc > 0 && mode === 'credit') { const vc = { id: uid(), number: alloc('vendorCredit'), date, vendorId: r.vendorId, taxRate: 0, discountPct: 0, currency: HOME_CUR, fxRate: 1, memo: `Klaim retur kedaluwarsa ${r.number}`, pbfReturnId: r.id, applied: [], created: new Date().toISOString(), lines: [{ itemId: '', acct: phA('pbf_edclaim'), desc: `Retur ED ${getItem(r.itemId)?.name || ''} ${r.lot}`, qty: 1, rate: acc, taxable: false }] };
    ops.push({ coll: 'vendorCredits', data: vc }); set.push({ date, amount: acc, kind: 'credit', docId: vc.id }); }
  const lines = [...(acc > 0 && mode === 'cash' ? [{ acct: bank || firstBank(), debit: acc, credit: 0, desc: 'Penggantian tunai principal' }] : []), ...(rej > 0 ? [{ acct: phA('pbf_edloss'), debit: rej, credit: 0, desc: 'Klaim ditolak principal' }] : [])];
  if (lines.length) { const j = { id: uid(), number: alloc('journal'), date, memo: `Penyelesaian klaim retur ${r.number} — ${partyName('vendors', r.vendorId)}`, pbfReturnId: r.id, created: new Date().toISOString(), lines: [...lines, { acct: phA('pbf_edclaim'), debit: 0, credit: round2(sum(lines, l => l.debit)) }] };
    ops.push({ coll: 'journals', data: j }); if (acc > 0 && mode === 'cash') set.push({ date, amount: acc, kind: 'cash', docId: j.id }); if (rej > 0) set.push({ date, amount: rej, kind: 'reject', docId: j.id }); }
  return [...ops, { coll: 'pbfReturns', data: { ...r, settled: [...(r.settled || []), ...set], status: 'closed' } }];
}
/* Kepatuhan penyaluran PBF: obat wajib resep hanya ke sarana berizin aktif; toko obat hanya obat bebas/bebas terbatas */
const phLicOk = (c, date) => { const l = c?.license || {}; return l.kind && l.kind !== 'lain' && l.no && (!l.exp || l.exp >= date) ? l.kind : ''; };
function pbfAudit(from, to, taxRate = num(DB.company.taxRate)) {
  const out = [];
  for (const d of [...DB.invoices, ...DB.salesReceipts].filter(d => d.date >= from && d.date <= to && !d.rxId)) {
    const c = getCustomer(d.customerId), k = phLicOk(c, d.date);
    for (const l of d.lines || []) { const it = getItem(l.itemId); if (!it?.drug?.cls) continue; const cls = it.drug.cls;
      if ((RX_ONLY.includes(cls) || cls === 'prekursor') && (!k || k === 'toko')) out.push({ d, c, it, kind: k ? 'toko' : 'nolic', msg: k ? `${DRUG_CLS[cls][0]} ke toko obat` : `${DRUG_CLS[cls][0]} ke sarana tanpa izin aktif` });
      const g = phGross(l.rate, l.taxable, num(d.taxRate ?? taxRate)); if (num(it.drug.het) && g > num(it.drug.het) + 0.5) out.push({ d, c, it, kind: 'het', msg: `Harga ${money(g)} > HET ${money(it.drug.het)}` }); }
  }
  return out;
}

function pagePharmacy(params) {
  const head = pageHead('Apotek', '', 'Penyerahan obat dengan atau tanpa resep. Obat keras, psikotropika, dan narkotika hanya dengan resep dokter; harga jual tidak boleh melebihi HET. Register bulanan untuk pelaporan psikotropika, narkotika, dan prekursor.') + indTabs('#/pharmacy');
  if (!indOn('apotek')) return head + indGate('apotek');
  const w = can('write'), v = params.v || 'rx', T = todayISO(), cfg = phCfg(), ex = phExpiring(), m0 = T.slice(0, 7);
  const top = head + `<div class="filters">${w ? `<button class="btn primary" data-ph-sale>${icon('plus', 16)} Penyerahan obat</button><button class="btn" data-ph-wo="destroy">Pemusnahan</button>` : ''}${can('admin') ? `<button class="btn" data-ph-cfg>${icon('gear', 16)} Pengaturan</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Resep bulan ini</span><b>${DB.rxScripts.filter(r => r.rxNo && r.date.slice(0, 7) === m0).length}</b></div><div class="kpi"><span>Jasa resep bulan ini</span><b>${money(sum(DB.rxScripts.filter(r => r.date.slice(0, 7) === m0), r => r.fee))}</b></div>
      <div class="kpi ${ex.some(x => x.expired) ? 'warn' : ''}"><span>Lot kedaluwarsa / ≤ ${cfg.edDays} hari</span><b>${ex.filter(x => x.expired).length} / ${ex.filter(x => !x.expired).length}</b><small>${money(sum(ex, x => x.value))}</small></div><div class="kpi"><span>Obat tanpa golongan</span><b>${drugItems().filter(i => !drugOf(i).cls).length}</b></div></div>` +
    `<nav class="seg">${[['rx', 'Penyerahan'], ['drugs', 'Golongan & HET'], ['reg', 'Register psikotropika/narkotika'], ['ed', 'Kedaluwarsa']].map(([k, l]) => `<a href="#/pharmacy?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  if (v === 'drugs') return top + `<form data-ph-drugs onsubmit="return false">` + dataTable([{ h: 'Produk', f: i => `<b>${esc(i.name)}</b><div class="muted small">${esc(i.sku || '')} · stok ${_nf.format(qtyOnHand(i))}</div>` },
      { h: 'Golongan', f: i => `<select class="input" name="cls_${i.id}" ${w ? '' : 'disabled'}><option value="">—</option>${Object.entries(DRUG_CLS).map(([k, [l]]) => `<option value="${k}" ${drugOf(i).cls === k ? 'selected' : ''}>${l}</option>`).join('')}</select>` },
      { h: 'NIE / izin edar', f: i => `<input class="input" name="nie_${i.id}" value="${esc(drugOf(i).nie || '')}" ${w ? '' : 'disabled'}>` }, { h: 'Harga jual (DPP)', cls: 'num', f: i => money(i.price) },
      { h: 'HET (termasuk PPN)', cls: 'num', f: i => `<input class="input num" type="number" name="het_${i.id}" value="${num(drugOf(i).het) || ''}" ${w ? '' : 'disabled'}>${num(drugOf(i).het) && phGross(i.price, i.taxable !== false) > num(drugOf(i).het) ? '<div class="small neg">harga jual > HET</div>' : ''}` }], drugItems(), { empty: 'Belum ada produk persediaan.' }) +
      (w ? '<div class="right"><button class="btn primary" data-ph-dsave>Simpan golongan & HET</button></div>' : '') + '</form>';
  if (v === 'reg') { const mo = params.m || addMonthsKeep(T, -1).slice(0, 7), R = phRegister(mo);
    return top + `<div class="filters" data-filters><input class="input" type="month" name="m" value="${mo}"><input type="hidden" name="v" value="reg"></div>` + dataTable([{ h: 'Obat', f: r => `<b>${esc(r.item.name)}</b><div class="muted small">${DRUG_CLS[r.cls][0]} · ${esc(drugOf(r.item).nie || '')}</div>` }, { h: 'Saldo awal', cls: 'num', f: r => _nf.format(r.open) }, { h: 'Pemasukan', cls: 'num', f: r => _nf.format(r.qin) },
      { h: 'Pengeluaran', cls: 'num', f: r => _nf.format(r.qout) }, { h: 'Lain-lain (retur/opname/musnah)', cls: 'num', f: r => _nf.format(r.other) }, { h: 'Saldo akhir', cls: 'num', f: r => `<b>${_nf.format(r.close)}</b>` }, { h: 'Resep / pasien', cls: 'num', f: r => `${r.rxCount} / ${r.patients}` }], R, { empty: 'Belum ada obat golongan psikotropika, narkotika, atau prekursor.' }) +
      `<p class="muted small">Laporan bulanan ${periodName(mo)} untuk pelaporan elektronik psikotropika & narkotika. Saldo akhir dihitung mundur dari stok saat ini dikurangi mutasi sesudah akhir bulan.</p>`; }
  if (v === 'ed') return top + dataTable([{ h: 'Obat', f: x => esc(x.item.name) }, { h: 'Lot', f: x => esc(x.lot) }, { h: 'Kedaluwarsa', f: x => `${fmtDate(x.exp)}${x.expired ? ' <span class="pill st-overdue">Lewat</span>' : ` <span class="muted small">${daysBetween(T, x.exp)} hari</span>`}` }, { h: 'Sisa', cls: 'num', f: x => _nf.format(x.left) }, { h: 'Nilai HPP', cls: 'num', f: x => money(x.value) },
    { h: '', cls: 'right', f: x => w ? `<button class="btn sm" data-ph-wo="destroy" data-it="${x.item.id}" data-lot="${esc(x.lot)}" data-q="${x.left}">Musnahkan</button>${indOn('pbf') ? ` <button class="btn sm" data-ph-wo="return" data-it="${x.item.id}" data-lot="${esc(x.lot)}" data-q="${x.left}">Retur ke principal</button>` : ''}` : '' }], ex, { empty: `Tidak ada lot yang kedaluwarsa dalam ${cfg.edDays} hari.` }) +
    `<p class="muted small">Berdasarkan lot & tanggal kedaluwarsa pada penerimaan barang (aktifkan pelacakan per lot di produk).</p>`;
  const R = DB.rxScripts.slice().sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number)).slice(0, 200);
  return top + dataTable([{ h: 'No.', f: r => `<b>${esc(r.number)}</b><div class="muted small">${fmtDate(r.date)}</div>` }, { h: 'Resep', f: r => r.rxNo ? `${esc(r.rxNo)}<div class="muted small">dr. ${esc(r.doctor)}${r.sip ? ' · SIP ' + esc(r.sip) : ''}</div>` : '<span class="muted">Tanpa resep</span>' }, { h: 'Pasien', f: r => esc(r.patient || '—') },
    { h: 'Obat', f: r => r.lines.map(l => `${esc(getItem(l.itemId)?.name || '')} × ${_nf.format(l.qty)}${l.cls && DRUG_CLS[l.cls] ? ` <span class="small" style="color:${DRUG_CLS[l.cls][1]}">●</span>` : ''}`).join('<br>') }, { h: 'Jasa resep', cls: 'num', f: r => money(r.fee) }, { h: 'Total', cls: 'num', f: r => (d => d ? money(salesTotals(d).total) : '')(byId('salesReceipts', r.receiptId)) }], R, { empty: 'Belum ada penyerahan obat.' });
}
function pagePbf(params) {
  const head = pageHead('PBF', '', 'Penyaluran obat oleh pedagang besar farmasi: izin sarana pelanggan, kepatuhan penyaluran obat keras/prekursor dan HET, serta retur obat kedaluwarsa ke principal.') + indTabs('#/pbf');
  if (!indOn('pbf')) return head + indGate('pbf');
  const w = can('write'), v = params.v || 'lic', T = todayISO(), from = params.from || T.slice(0, 7) + '-01', to = params.to || T, A = pbfAudit(from, to), C = DB.customers.filter(c => c.active !== false && !c.posDefault);
  const exp = C.filter(c => c.license?.exp && c.license.exp < addDays(T, 60));
  const top = head + `<div class="filters">${w ? `<button class="btn" data-ph-wo="return">${icon('plus', 16)} Retur kedaluwarsa</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Pelanggan berizin aktif</span><b>${C.filter(c => phLicOk(c, T)).length} / ${C.length}</b></div><div class="kpi ${exp.length ? 'warn' : ''}"><span>Izin habis / ≤ 60 hari</span><b>${exp.length}</b></div><div class="kpi ${A.length ? 'warn' : ''}"><span>Temuan penyaluran</span><b>${A.length}</b></div>
      <div class="kpi"><span>Klaim retur terbuka</span><b>${money(sum(DB.pbfReturns.filter(r => r.status === 'open'), pbfOpen))}</b></div></div>` +
    `<nav class="seg">${[['lic', 'Izin pelanggan'], ['audit', 'Kepatuhan penyaluran'], ['ret', 'Retur ke principal']].map(([k, l]) => `<a href="#/pbf?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  if (v === 'audit') return top + `<div class="filters" data-filters><input class="input" type="date" name="from" value="${from}"><input class="input" type="date" name="to" value="${to}"><input type="hidden" name="v" value="audit"></div>` + dataTable([{ h: 'Dokumen', f: x => `${esc(x.d.number)}<div class="muted small">${fmtDate(x.d.date)}</div>` }, { h: 'Pelanggan', f: x => `${esc(x.c?.name || '')}<div class="muted small">${PH_LIC[x.c?.license?.kind] || 'Izin belum diisi'}</div>` }, { h: 'Obat', f: x => esc(x.it.name) }, { h: 'Temuan', f: x => `<span class="neg">${esc(x.msg)}</span>` }], A, { empty: 'Tidak ada temuan pada periode ini.' });
  if (v === 'ret') return top + dataTable([{ h: 'Retur', f: r => `<b>${esc(r.number)}</b><div class="muted small">${fmtDate(r.date)}${r.ref ? ' · ' + esc(r.ref) : ''}</div>` }, { h: 'Principal', f: r => esc(partyName('vendors', r.vendorId)) }, { h: 'Obat / lot', f: r => `${esc(getItem(r.itemId)?.name || '')}<div class="muted small">${esc(r.lot)} · ${_nf.format(r.qty)}</div>` }, { h: 'Nilai klaim', cls: 'num', f: r => money(r.value) },
    { h: 'Diterima', cls: 'num', f: r => money(sum((r.settled || []).filter(s => s.kind !== 'reject'), s => s.amount)) }, { h: 'Ditolak', cls: 'num', f: r => money(sum((r.settled || []).filter(s => s.kind === 'reject'), s => s.amount)) }, { h: '', cls: 'right', f: r => r.status === 'open' && w ? `<button class="btn sm" data-pbf-set="${r.id}">Selesaikan</button>` : '<span class="pill st-paid">Selesai</span>' }],
    DB.pbfReturns.slice().sort((a, b) => b.date.localeCompare(a.date)), { empty: 'Belum ada retur.' });
  return top + dataTable([{ h: 'Pelanggan', f: c => esc(c.name) }, { h: 'Jenis sarana', f: c => PH_LIC[c.license?.kind] || '<span class="muted">—</span>' }, { h: 'No. izin', f: c => esc(c.license?.no || '') }, { h: 'Apoteker penanggung jawab', f: c => esc(c.license?.apj || '') },
    { h: 'Berlaku s.d.', f: c => c.license?.exp ? `${fmtDate(c.license.exp)}${c.license.exp < T ? ' <span class="pill st-overdue">Habis</span>' : c.license.exp < addDays(T, 60) ? ' <span class="pill st-partial">Segera</span>' : ''}` : '' }, { h: '', cls: 'right', f: c => w ? `<button class="btn sm" data-pbf-lic="${c.id}">Ubah</button>` : '' }], C, { empty: 'Belum ada pelanggan.' });
}
CLICK_EXT.push(
  ['[data-ph-dsave]', (x, e, { W }) => W(async () => { const f = x.closest('form'), ops = [];
    for (const it of drugItems()) { const cls = f[`cls_${it.id}`]?.value || '', nie = (f[`nie_${it.id}`]?.value || '').trim(), het = num(f[`het_${it.id}`]?.value), d = drugOf(it);
      if (cls !== (d.cls || '') || nie !== (d.nie || '') || het !== num(d.het)) ops.push({ coll: 'items', data: { ...it, drug: { cls, nie, het } } }); }
    if (!ops.length) return toast('Tidak ada perubahan'); try { await commitBatch(ops, 'Golongan obat'); toast(`${ops.length} produk diperbarui`); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-ph-sale]', (x, e, { W }) => W(() => { const d = todayISO(), cfg = phCfg(), its = drugItems(), banks = DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
    const row = i => `<tr><td><select class="input" name="it${i}"><option value="">—</option>${its.map(it => `<option value="${it.id}" data-p="${num(it.price)}">${esc(it.name)}${drugOf(it).cls ? ' · ' + DRUG_CLS[drugOf(it).cls][0] : ''}</option>`).join('')}</select></td><td><input class="input num" type="number" name="q${i}"></td><td><input class="input num" type="number" name="r${i}"></td><td><input class="input" name="s${i}" placeholder="3 dd 1"></td></tr>`;
    const m = openModal({ title: 'Penyerahan obat', size: 'lg', body: `<form data-phs class="grid g3" onsubmit="return false">${field('Tanggal', `<input class="input" type="date" name="date" value="${d}">`)}${field('No. resep', '<input class="input" name="rxNo" placeholder="kosongkan bila tanpa resep">')}${field('Dokter penulis resep', '<input class="input" name="doctor">')}${field('SIP dokter', '<input class="input" name="sip">')}${field('Nama pasien', '<input class="input" name="patient">')}${field('Alamat pasien', '<input class="input" name="addr">')}
      ${field('Tuslah per R/', `<input class="input num" type="number" name="tuslah" value="${cfg.tuslah}">`)}${field('Embalase', `<input class="input num" type="number" name="embalase" value="${cfg.embalase}">`)}${field('Masuk ke akun', `<select class="input" name="acct">${options(banks, banks[0]?.id, { label: acctLabel })}</select>`)}
      <table class="table compact span3"><thead><tr><th>Obat</th><th>Jumlah</th><th>Harga (DPP)</th><th>Aturan pakai</th></tr></thead><tbody>${[0, 1, 2, 3, 4].map(row).join('')}</tbody></table></form><p class="small" data-ph-prev></p>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan & cetak struk</button>' });
    const f = $('[data-phs]', m.el), val = () => ({ date: f.date.value, rxNo: f.rxNo.value.trim(), doctor: f.doctor.value.trim(), sip: f.sip.value.trim(), patient: f.patient.value.trim(), patientAddr: f.addr.value.trim(), tuslah: num(f.tuslah.value), embalase: num(f.embalase.value), lines: [0, 1, 2, 3, 4].map(i => ({ itemId: f['it' + i].value, qty: num(f['q' + i].value), rate: num(f['r' + i].value), sig: f['s' + i].value.trim() })) });
    f.addEventListener('change', e => { const s = e.target; if (/^it\d$/.test(s.name)) { const i = s.name.slice(2), o = s.selectedOptions[0]; if (o?.dataset.p && !f['r' + i].value) f['r' + i].value = o.dataset.p; if (s.value && !f['q' + i].value) f['q' + i].value = 1; } });
    f.addEventListener('input', () => { try { const r = rxSaleOps(val(), { depositAcct: f.acct.value }).find(o => o.coll === 'salesReceipts').data; $('[data-ph-prev]', m.el).textContent = `Total ${money(salesTotals(r).total)}`; } catch (err) { $('[data-ph-prev]', m.el).textContent = errMsg(err); } });
    $('[data-ok]', m.el).onclick = async () => { try { const v = val(), ops = rxSaleOps(v, { depositAcct: f.acct.value }); if (!await closeGuard([v.date])) return; await commitBatch(ops, 'Penyerahan obat'); m.close(); toast('Penyerahan ' + ops.at(-1).data.number + ' tersimpan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
  ['[data-ph-wo]', (x, e, { W }) => W(() => { const kind = x.dataset.phWo, d = todayISO(), its = drugItems();
    const m = openModal({ title: kind === 'destroy' ? 'Berita acara pemusnahan obat' : 'Retur obat kedaluwarsa ke principal', body: `<form data-phw class="grid g3" onsubmit="return false">${field('Tanggal', `<input class="input" type="date" name="date" value="${d}">`)}${field('Obat *', `<select class="input" name="itemId">${options(its, x.dataset.it || '', { blank: 'Pilih obat' })}</select>`)}${field('Lot', `<input class="input" name="lot" value="${esc(x.dataset.lot || '')}">`)}${field('Jumlah *', `<input class="input num" type="number" name="qty" value="${x.dataset.q || ''}">`)}
      ${kind === 'destroy' ? `${field('Cara pemusnahan', '<input class="input" name="how" placeholder="dibakar / ditanam / pihak ketiga berizin">')}${field('Saksi *', '<input class="input" name="wit" placeholder="Apoteker, petugas dinas kesehatan">', 'span2')}` : `${field('Principal *', `<select class="input" name="vendorId">${options(DB.vendors.filter(v => v.active !== false), '', { blank: 'Pilih principal' })}</select>`)}${field('No. surat retur', '<input class="input" name="ref">', 'span2')}`}</form>
      <p class="muted small">${kind === 'destroy' ? 'Nilai HPP dibebankan ke Beban Pemusnahan Obat; stok berkurang.' : 'Nilai HPP dipindahkan ke Piutang Klaim Retur sampai principal menerbitkan nota kredit atau penggantian.'}</p>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
    $('[data-ok]', m.el).onclick = async () => { const f = $('[data-phw]', m.el);
      try { const ops = phWriteOutOps(kind, { date: f.date.value, itemId: f.itemId.value, qty: f.qty.value, lot: f.lot.value.trim(), witnesses: f.wit ? f.wit.value : '', method: f.how ? f.how.value.trim() : '', vendorId: f.vendorId ? f.vendorId.value : '', ref: f.ref ? f.ref.value.trim() : '' }); if (!await closeGuard([f.date.value])) return; await commitBatch(ops, kind === 'destroy' ? 'Pemusnahan obat' : 'Retur kedaluwarsa'); m.close(); toast(kind === 'destroy' ? 'Pemusnahan dicatat' : 'Retur ' + ops.at(-1).data.number + ' dicatat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
  ['[data-pbf-set]', (x, e, { W }) => W(() => { const r = byId('pbfReturns', x.dataset.pbfSet), d = todayISO(), banks = DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
    const m = openModal({ title: `Penyelesaian klaim ${r.number}`, body: `<form data-pbfs class="grid g3" onsubmit="return false">${field('Tanggal', `<input class="input" type="date" name="date" value="${d}">`)}${field('Nilai diterima principal', `<input class="input num" type="number" name="acc" value="${pbfOpen(r)}">`)}${field('Bentuk penggantian', '<select class="input" name="mode"><option value="credit">Nota kredit (mengurangi utang)</option><option value="cash">Transfer / tunai</option></select>')}${field('Akun bank (bila tunai)', `<select class="input" name="bank">${options(banks, banks[0]?.id, { label: acctLabel })}</select>`)}</form><p class="muted small">Sisa klaim yang tidak diterima (${money(pbfOpen(r))} − nilai diterima) dibebankan sebagai kerugian klaim ditolak.</p>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
    $('[data-ok]', m.el).onclick = async () => { const f = $('[data-pbfs]', m.el); try { const ops = pbfSettleOps(r, { date: f.date.value, accepted: f.acc.value, mode: f.mode.value, bank: f.bank.value }); if (!await closeGuard([f.date.value])) return; await commitBatch(ops, 'Klaim retur'); m.close(); toast('Klaim diselesaikan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
  ['[data-pbf-lic]', (x, e, { W }) => W(() => { const c = getCustomer(x.dataset.pbfLic), l = c.license || {};
    const m = openModal({ title: `Izin sarana — ${c.name}`, body: `<form data-pbfl class="grid g2" onsubmit="return false">${field('Jenis sarana', `<select class="input" name="kind">${Object.entries(PH_LIC).map(([k, v]) => `<option value="${k}" ${l.kind === k ? 'selected' : ''}>${v}</option>`).join('')}</select>`)}${field('No. izin (SIA / izin RS / izin PBF)', `<input class="input" name="no" value="${esc(l.no || '')}">`)}${field('Berlaku s.d.', `<input class="input" type="date" name="exp" value="${esc(l.exp || '')}">`)}${field('Apoteker penanggung jawab & SIPA', `<input class="input" name="apj" value="${esc(l.apj || '')}">`)}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
    $('[data-ok]', m.el).onclick = async () => { const f = $('[data-pbfl]', m.el); try { await commitBatch([{ coll: 'customers', data: { ...c, license: { kind: f.kind.value, no: f.no.value.trim(), exp: f.exp.value, apj: f.apj.value.trim() } } }], 'Izin sarana'); m.close(); toast('Izin disimpan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
  ['[data-ph-cfg]', (x, e, { A }) => A(async () => { const c = phCfg(), v = await promptDialog('Tuslah per R/ ; embalase ; batas pantau kedaluwarsa (hari):', { title: 'Pengaturan apotek', value: `${c.tuslah};${c.embalase};${c.edDays}` }); if (!v) return; const [t, em, dd] = v.split(';').map(num); if (!(dd > 0)) return toast('Format: 1000;1000;180', 'err');
    await saveCompany({ ...DB.company, pharma: { tuslah: t, embalase: em, edDays: dd } }); toast('Disimpan'); refresh(); })],
);
