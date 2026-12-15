/* =========================================================
   Batch CH — Laboratorium klinik / radiologi & optik
   1. Laboratorium: katalog pemeriksaan (kategori, tarif, satuan, nilai rujukan, pemakaian reagen per tes), order per
      pasien dengan penjamin (umum/asuransi/perusahaan, diskon kontrak) dan dokter perujuk, faktur tanpa PPN (jasa
      kesehatan), input hasil dengan tanda H/L di luar nilai rujukan, pemakaian reagen keluar stok ke HPP, waktu tunggu
      hasil (TAT), jasa dokter perujuk bulanan, pembayaran jasa perujuk dengan PPh 21 bukan pegawai (50% bruto kumulatif)
   2. Optik: pesanan kacamata dengan resep (SPH/CYL/AXIS/ADD per mata, PD), frame dari persediaan, lensa dipesan ke
      laboratorium lensa, uang muka, penerimaan lensa (tagihan pemasok ke lensa dalam proses), penyerahan: faktur pasien,
      bagian BPJS (plafon per kelas, sekali per 2 tahun, syarat ukuran minimal) ditagihkan ke BPJS, HPP lensa, uang muka
      dipotongkan, masa garansi
   ========================================================= */
Object.assign(IND_MODS, {
  lab: ['Laboratorium klinik / radiologi', 'Katalog pemeriksaan & nilai rujukan, order per penjamin & dokter perujuk, hasil dengan tanda H/L, pemakaian reagen, TAT, jasa perujuk dengan PPh 21.', '#/lab'],
  optik: ['Optik', 'Resep kacamata, frame & lensa pesanan, uang muka, penerimaan lensa, penyerahan dengan klaim kacamata BPJS per kelas, garansi.', '#/optical'],
});
Object.assign(IND_ACCTS, {
  lab: [['2-2181', 'Utang Jasa Dokter Perujuk', 'ocl', 'lb_ref_pay'], ['4-4062', 'Pendapatan Pemeriksaan Laboratorium / Radiologi', 'income', 'lb_rev'], ['5-5080', 'HPP Reagen & BMHP Laboratorium', 'cogs', 'lb_reagent'], ['6-6080', 'Jasa Dokter Perujuk', 'expense', 'lb_ref']],
  optik: [['1-1270', 'Lensa Pesanan dalam Proses', 'oca', 'oc_wip'], ['2-2190', 'Uang Muka Pesanan Kacamata', 'ocl', 'oc_dp'], ['4-4063', 'Penjualan Lensa & Jasa Optik', 'income', 'oc_rev'], ['5-5081', 'HPP Lensa', 'cogs', 'oc_cogs']],
});
const chA = k => sysAcct(k)?.id || '';
const chJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });

/* ---------- Laboratorium ---------- */
const LB_DEF = { refPct: 10 };
const lbCfg = () => ({ ...LB_DEF, ...(DB.company.lab || {}) });
const LB_CAT = { hema: 'Hematologi', kimia: 'Kimia klinik', imun: 'Imunologi / serologi', urin: 'Urinalisis', mikro: 'Mikrobiologi', rad: 'Radiologi' };
function lbTestOps(d) {
  if (!d.code || !d.name || !(num(d.price) > 0)) throw new Error('Isi kode, nama, dan tarif pemeriksaan');
  if (DB.labTests.some(t => t.code === d.code && t.id !== d.id)) throw new Error(`Kode ${d.code} sudah dipakai`);
  const reagents = (d.reagents || []).filter(r => r.itemId && num(r.qty) > 0).map(r => ({ itemId: r.itemId, qty: num(r.qty) }));
  return [{ coll: 'labTests', data: { id: uid(), cat: 'kimia', ...d, price: num(d.price), lo: d.lo === '' || d.lo == null ? null : num(d.lo), hi: d.hi === '' || d.hi == null ? null : num(d.hi), reagents } }];
}
const lbTest = code => DB.labTests.find(t => t.code === code);
function lbOrderOps(d, { date }, alloc = numberAllocator()) {
  const codes = [...new Set(d.tests || [])]; if (!d.patient || !d.payerId || !codes.length) throw new Error('Isi pasien, penjamin, dan pemeriksaan');
  for (const c of codes) if (!lbTest(c)) throw new Error(`Pemeriksaan ${c} tidak ada di katalog`);
  const disc = num(d.disc); if (disc < 0 || disc > 100) throw new Error('Diskon 0–100%');
  const o = { id: uid(), number: `LAB-${date.slice(2, 7).replace('-', '')}-${String(DB.labOrders.filter(x => x.date.slice(0, 7) === date.slice(0, 7)).length + 1).padStart(4, '0')}`, date, status: 'ordered', results: [], ...d, tests: codes, disc };
  const inv = ind3Inv(d.payerId, date, codes.map(c => { const t = lbTest(c); return { itemId: '', desc: `${t.code} ${t.name} — ${d.patient}${disc ? ` (diskon ${disc}%)` : ''}`, qty: 1, rate: Math.round(t.price * (100 - disc) / 100), taxable: false, incAcct: chA('lb_rev') }; }), { taxRate: 0, labOrderId: o.id }, alloc);
  o.invoiceId = inv.id; o.amount = salesTotals(inv).total;
  return [{ coll: 'invoices', data: inv }, { coll: 'labOrders', data: o }];
}
const lbFlag = (t, v) => { const x = num(v); if (v === '' || v == null || isNaN(Number(v))) return ''; return t.lo != null && x < t.lo ? 'L' : t.hi != null && x > t.hi ? 'H' : ''; };
/* Hasil: semua pemeriksaan wajib diisi; reagen keluar stok ke HPP reagen */
function lbResultOps(o, { date, values, warehouseId = defaultWh()?.id }, alloc = numberAllocator()) {
  if (o.status !== 'ordered') throw new Error('Hasil sudah diinput');
  const res = o.tests.map(c => { const v = values?.[c]; if (v === '' || v == null) throw new Error(`Isi hasil ${c}`); const t = lbTest(c); return { code: c, value: v, unit: t.unit || '', flag: lbFlag(t, v) }; });
  const need = {}; for (const c of o.tests) for (const r of lbTest(c).reagents || []) need[r.itemId] = round2((need[r.itemId] || 0) + r.qty);
  for (const [id, q] of Object.entries(need)) { const on = qtyOnHand(getItem(id)); if (q > on) throw new Error(`Stok reagen ${getItem(id)?.name} hanya ${on}`); }
  const ops = [], upd = { ...o, status: 'done', resultDate: date, results: res };
  if (Object.keys(need).length) { const adj = { id: uid(), number: alloc('stockAdjustment'), date, warehouseId, acct: chA('lb_reagent'), memo: `Reagen ${o.number} — ${o.patient}`, labOrderId: o.id, lines: Object.entries(need).map(([itemId, q]) => ({ itemId, counted: '', diff: -q, cost: round2(num(getItem(itemId)?.cost)) })), created: new Date().toISOString() }; ops.push({ coll: 'stockAdjustments', data: adj }); upd.adjId = adj.id; upd.reagentCost = round2(sum(adj.lines, l => -l.diff * l.cost)); }
  return [...ops, { coll: 'labOrders', data: upd }];
}
/* Jasa dokter perujuk: % dari nilai order bulan itu, per dokter */
function lbRefCalc(month, cfg = lbCfg()) {
  const out = {}; for (const o of DB.labOrders.filter(o => o.referrerId && o.date.slice(0, 7) === month && !o.refMonth)) { const x = out[o.referrerId] || (out[o.referrerId] = { vendorId: o.referrerId, orders: [], base: 0 }); x.orders.push(o.id); x.base = round2(x.base + o.amount); }
  return Object.values(out).map(x => ({ ...x, fee: Math.round(x.base * num(cfg.refPct) / 100) }));
}
function lbRefOps(month, { date }, alloc = numberAllocator()) {
  const R = lbRefCalc(month).filter(x => x.fee > 0); if (!R.length) throw new Error(`Tidak ada rujukan yang perlu dihitung untuk ${periodName(month)}`);
  const ops = [];
  for (const x of R) { ops.push({ coll: 'journals', data: chJ(date, `Jasa dokter perujuk ${periodName(month)} — ${partyName('vendors', x.vendorId)}: ${x.orders.length} order × ${lbCfg().refPct}% dari ${money(x.base)}`, [{ acct: chA('lb_ref'), debit: x.fee }, { acct: chA('lb_ref_pay'), credit: x.fee, partyId: x.vendorId }], {}, alloc) });
    for (const id of x.orders) ops.push({ coll: 'labOrders', data: { ...byId('labOrders', id), refMonth: month } }); }
  return ops;
}
const lbRefOwed = v => { const id = chA('lb_ref_pay'); return round2(sum(DB.journals.flatMap(j => j.lines.filter(l => l.acct === id && l.partyId === v)), l => num(l.credit) - num(l.debit))); };
/* PPh 21 bukan pegawai: tarif Pasal 17 × 50% bruto kumulatif setahun, dikurangi PPh yang sudah dipotong */
function lbRefPph(vendorId, gross, date) {
  const prev = DB.journals.filter(j => j.lbRefPay?.vendorId === vendorId && j.date.slice(0, 4) === date.slice(0, 4));
  return Math.max(0, Math.round(pasal17(Math.floor((sum(prev, j => j.lbRefPay.gross) + gross) * 0.5)) - sum(prev, j => j.lbRefPay.pph)));
}
function lbRefPayOps(vendorId, { date, bank }, alloc = numberAllocator()) {
  const g = lbRefOwed(vendorId); if (!(g > 0)) throw new Error('Tidak ada jasa perujuk terutang');
  const pph = lbRefPph(vendorId, g, date);
  return [{ coll: 'journals', data: chJ(date, `Pembayaran jasa dokter perujuk — ${partyName('vendors', vendorId)} (PPh 21 ${money(pph)})`, [{ acct: chA('lb_ref_pay'), debit: g, partyId: vendorId }, { acct: sysAcct('pph21')?.id, credit: pph }, { acct: bank, credit: g - pph }], { lbRefPay: { vendorId, gross: g, pph } }, alloc) }];
}
function lbStats(month = todayISO().slice(0, 7)) {
  const O = DB.labOrders.filter(o => o.date.slice(0, 7) === month), D = O.filter(o => o.resultDate);
  return { orders: O.length, tests: sum(O, o => o.tests.length), pending: DB.labOrders.filter(o => o.status === 'ordered').length, abnormal: sum(D, o => o.results.filter(r => r.flag).length), tat: D.length ? round2(sum(D, o => daysBetween(o.date, o.resultDate)) / D.length) : 0, rev: round2(sum(O, o => o.amount)), reagent: round2(sum(D, o => num(o.reagentCost))) };
}

/* ---------- Optik ---------- */
const OC_DEF = { bpjs: { 1: 330000, 2: 220000, 3: 165000 }, warrantyMonths: 6 };
const ocCfg = () => { const c = DB.company.optical || {}; return { ...OC_DEF, ...c, bpjs: { ...OC_DEF.bpjs, ...(c.bpjs || {}) } }; };
const OC_ST = { ordered: ['Lensa dipesan', 'partial'], ready: ['Siap diambil', 'sent'], delivered: ['Diserahkan', 'paid'] };
const ocPlusM = (date, n) => { const d = addMonths(date, n), x = d.slice(0, 8) + date.slice(8), e = monthEnd(d); return x > e ? e : x; };
const ocRxStr = e => e ? `${num(e.sph) >= 0 ? '+' : ''}${num(e.sph).toFixed(2)} / ${num(e.cyl).toFixed(2)} × ${num(e.axis)}${num(e.add) ? ` add +${num(e.add).toFixed(2)}` : ''}` : '';
const ocRxMin = rx => ['od', 'os'].some(k => Math.abs(num(rx?.[k]?.sph)) >= 0.5 || Math.abs(num(rx?.[k]?.cyl)) >= 0.25);
function ocOrderOps(d, { date, bank = '' }, alloc = numberAllocator()) {
  if (!d.customerId || !(num(d.lensPrice) > 0) || !d.lensVendorId) throw new Error('Isi pasien, harga lensa, dan laboratorium lensa');
  if (d.frameItemId) { const on = qtyOnHand(getItem(d.frameItemId)); if (on < 1) throw new Error(`Stok frame ${getItem(d.frameItemId)?.name} habis`); }
  if (d.bpjsClass) {
    if (!d.bpjsCustomerId) throw new Error('Pilih akun penagihan BPJS');
    if (!ocRxMin(d.rx)) throw new Error('Resep tidak memenuhi syarat kacamata BPJS (minimal sferis 0,5 D atau silinder 0,25 D)');
    const last = DB.ocOrders.filter(o => o.customerId === d.customerId && o.bpjsClass).map(o => o.date).sort().pop();
    if (last && last > ocPlusM(date, -24)) throw new Error(`Klaim kacamata BPJS terakhir ${fmtDate(last)} — hanya sekali per 2 tahun`);
  }
  const dp = round2(num(d.dp)); if (dp > 0 && !bank) throw new Error('Pilih akun kas untuk uang muka');
  const o = { id: uid(), number: `OPT-${date.slice(2, 7).replace('-', '')}-${String(DB.ocOrders.length + 1).padStart(4, '0')}`, date, status: 'ordered', ...d, framePrice: num(d.framePrice), lensPrice: num(d.lensPrice), lensCost: num(d.lensCost), dp, bpjsClass: d.bpjsClass ? Math.round(num(d.bpjsClass)) : 0 }, ops = [];
  if (dp > 0) { const j = chJ(date, `Uang muka kacamata ${o.number} — ${partyName('customers', o.customerId)}`, [{ acct: bank, debit: dp }, { acct: chA('oc_dp'), credit: dp, partyId: o.customerId }], { ocOrderId: o.id }, alloc); o.dpJournalId = j.id; ops.push({ coll: 'journals', data: j }); }
  return [...ops, { coll: 'ocOrders', data: o }];
}
function ocLensReceiveOps(o, { date, cost }) {
  if (o.status !== 'ordered') throw new Error('Lensa sudah diterima');
  const c = round2(num(cost ?? o.lensCost)); if (!(c > 0)) throw new Error('Isi harga beli lensa');
  const bill = { id: uid(), number: `LNS-${o.number}`, date, dueDate: addDays(date, 30), vendorId: o.lensVendorId, refNo: '', taxRate: 0, currency: HOME_CUR, fxRate: 1, memo: `Lensa ${o.number}`, created: new Date().toISOString(), ocOrderId: o.id, lines: [{ itemId: '', acct: chA('oc_wip'), desc: `Lensa ${o.lensDesc || ''} — ${o.number} ${partyName('customers', o.customerId)}`, qty: 1, rate: c, taxable: false }] };
  return [{ coll: 'bills', data: bill }, { coll: 'ocOrders', data: { ...o, status: 'ready', lensCost: c, readyOn: date, billId: bill.id } }];
}
/* Penyerahan: faktur pasien (frame + lensa − bagian BPJS), faktur BPJS, HPP lensa, uang muka dipotongkan */
function ocDeliverOps(o, { date, taxRate = 0 }, alloc = numberAllocator(), cfg = ocCfg()) {
  if (o.status !== 'ready') throw new Error(o.status === 'delivered' ? 'Kacamata sudah diserahkan' : 'Lensa belum diterima');
  const total = round2(o.framePrice + o.lensPrice), bp = o.bpjsClass ? Math.min(num(cfg.bpjs[o.bpjsClass]), total) : 0, ops = [];
  const lines = []; if (o.frameItemId) lines.push({ itemId: o.frameItemId, desc: `Frame ${getItem(o.frameItemId)?.name || ''}`, qty: 1, rate: o.framePrice, taxable: taxRate > 0 });
  lines.push({ itemId: '', desc: `Lensa ${o.lensDesc || ''} — OD ${ocRxStr(o.rx?.od)} · OS ${ocRxStr(o.rx?.os)}${o.rx?.pd ? ` · PD ${o.rx.pd}` : ''}`, qty: 1, rate: o.lensPrice, taxable: taxRate > 0, incAcct: chA('oc_rev') });
  if (bp) lines.push({ itemId: '', desc: `Ditanggung BPJS Kesehatan kelas ${o.bpjsClass}`, qty: 1, rate: -bp, taxable: taxRate > 0, incAcct: chA('oc_rev') });
  const inv = ind3Inv(o.customerId, date, lines, { taxRate, ocOrderId: o.id }, alloc); ops.push({ coll: 'invoices', data: inv });
  let bInv = null; if (bp) { bInv = ind3Inv(o.bpjsCustomerId, date, [{ itemId: '', desc: `Klaim kacamata kelas ${o.bpjsClass} — ${partyName('customers', o.customerId)} ${o.number}`, qty: 1, rate: bp, taxable: false, incAcct: chA('oc_rev') }], { taxRate: 0, ocOrderId: o.id, ocBpjs: true }, alloc); ops.push({ coll: 'invoices', data: bInv }); }
  ops.push({ coll: 'journals', data: chJ(date, `HPP lensa ${o.number}`, [{ acct: chA('oc_cogs'), debit: o.lensCost }, { acct: chA('oc_wip'), credit: o.lensCost }], { ocOrderId: o.id }, alloc) });
  const due = salesTotals(inv).total, use = Math.min(o.dp, due);
  if (use > 0) ops.push({ coll: 'payments', data: { id: uid(), number: alloc('payment'), date, customerId: o.customerId, amount: use, method: 'Uang muka', depositAcct: chA('oc_dp'), currency: HOME_CUR, fxRate: 1, memo: `Uang muka ${o.number}`, applied: [{ docId: inv.id, amount: use }] } });
  ops.push({ coll: 'ocOrders', data: { ...o, status: 'delivered', deliveredOn: date, invoiceId: inv.id, bpjsInvoiceId: bInv?.id || '', bpjsAmount: bp, warrantyUntil: ocPlusM(date, num(cfg.warrantyMonths)) } });
  return ops;
}
function ocStats(asOf = todayISO()) {
  const O = DB.ocOrders;
  return { waiting: O.filter(o => o.status === 'ordered').length, ready: O.filter(o => o.status === 'ready').length, stale: O.filter(o => o.status === 'ready' && daysBetween(o.readyOn, asOf) > 14).length, dp: acctBalance(chA('oc_dp')), bpjsAr: round2(sum(DB.invoices.filter(i => i.ocBpjs), invoiceBalance)), month: O.filter(o => o.deliveredOn?.slice(0, 7) === asOf.slice(0, 7)).length };
}

/* ---------- Halaman ---------- */
function pageLab() {
  const head = pageHead('Laboratorium Klinik / Radiologi', '', 'Katalog pemeriksaan & nilai rujukan, order per penjamin dan dokter perujuk, hasil dengan tanda H/L, pemakaian reagen, waktu tunggu hasil, serta jasa dokter perujuk dengan PPh 21.') + indTabs('#/lab');
  if (!indOn('lab')) return head + indGate('lab');
  const w = can('write'), mo = todayISO().slice(0, 7), K = lbStats(mo), O = DB.labOrders.slice().sort((a, b) => b.number.localeCompare(a.number)).slice(0, 40), refs = [...new Set(DB.labOrders.map(o => o.referrerId).filter(Boolean))].filter(v => lbRefOwed(v) > 0);
  return head + `<div class="filters">${w ? `<button class="btn primary" data-lb-order>${icon('plus', 16)} Order pemeriksaan</button><button class="btn" data-lb-test>Katalog pemeriksaan</button><button class="btn" data-lb-ref>Jasa perujuk</button>${refs.length ? '<button class="btn" data-lb-refpay>Bayar jasa perujuk</button>' : ''}` : ''}${can('admin') ? `<button class="btn" data-lb-cfg>${icon('gear', 16)} Pengaturan</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Order ${periodName(mo)}</span><b>${K.orders}</b><small>${K.tests} pemeriksaan</small></div><div class="kpi ${K.pending ? 'warn' : ''}"><span>Menunggu hasil</span><b>${K.pending}</b><small>TAT rata-rata ${_nf.format(K.tat)} hari</small></div><div class="kpi"><span>Hasil abnormal</span><b>${K.abnormal}</b></div><div class="kpi"><span>Pendapatan</span><b>${money(K.rev)}</b><small>reagen ${money(K.reagent)}</small></div><div class="kpi"><span>Utang jasa perujuk</span><b>${money(acctBalance(chA('lb_ref_pay')))}</b></div></div>` +
    dataTable([{ h: 'Order', f: o => `<b>${esc(o.number)}</b> ${esc(o.patient)}<div class="muted small">${esc(partyName('customers', o.payerId))}${o.disc ? ` · diskon ${o.disc}%` : ''}${o.referrerId ? ' · perujuk ' + esc(partyName('vendors', o.referrerId)) : ''}</div>` }, { h: 'Tanggal', f: o => fmtDate(o.date) },
      { h: 'Pemeriksaan / hasil', f: o => o.results.length ? o.results.map(r => `${esc(r.code)} <b class="${r.flag ? 'neg' : ''}">${esc(String(r.value))}${r.flag ? ' ' + r.flag : ''}</b> <span class="muted small">${esc(r.unit)}</span>`).join(' · ') : o.tests.map(esc).join(', ') }, { h: 'Nilai', cls: 'num', f: o => money(o.amount) },
      { h: 'Status', f: o => o.status === 'done' ? '<span class="pill st-paid">Selesai</span>' : '<span class="pill st-partial">Menunggu hasil</span>' }, { h: '', cls: 'right', f: o => w && o.status === 'ordered' ? `<button class="btn sm primary" data-lb-res="${o.id}">Input hasil</button>` : '' }], O, { empty: 'Belum ada order.' }) +
    (DB.labTests.length ? `<h3>Katalog pemeriksaan</h3>` + dataTable([{ h: 'Kode', f: t => `<b>${esc(t.code)}</b> ${esc(t.name)}` }, { h: 'Kategori', f: t => LB_CAT[t.cat] || t.cat }, { h: 'Tarif', cls: 'num', f: t => money(t.price) }, { h: 'Nilai rujukan', f: t => t.lo != null || t.hi != null ? `${t.lo ?? ''}–${t.hi ?? ''} ${esc(t.unit || '')}` : '' }, { h: 'Reagen / tes', f: t => (t.reagents || []).map(r => `${esc(getItem(r.itemId)?.name || '')} × ${r.qty}`).join(', ') }], DB.labTests) : '') +
    `<p class="muted small">Jasa pemeriksaan kesehatan tidak dikenai PPN. Jasa dokter perujuk ${lbCfg().refPct}% dari nilai order dan dibayar dengan PPh 21 bukan pegawai (tarif Pasal 17 atas 50% bruto kumulatif setahun).</p>`;
}
function pageOptical() {
  const head = pageHead('Optik', '', 'Pesanan kacamata dengan resep, frame dari persediaan dan lensa pesanan, uang muka, penerimaan lensa, penyerahan dengan klaim kacamata BPJS per kelas, dan masa garansi.') + indTabs('#/optical');
  if (!indOn('optik')) return head + indGate('optik');
  const w = can('write'), K = ocStats(), O = DB.ocOrders.slice().sort((a, b) => b.number.localeCompare(a.number)).slice(0, 40), cfg = ocCfg();
  return head + `<div class="filters">${w ? `<button class="btn primary" data-oc-new>${icon('plus', 16)} Pesanan kacamata</button>` : ''}${can('admin') ? `<button class="btn" data-oc-cfg>${icon('gear', 16)} Pengaturan</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Menunggu lensa</span><b>${K.waiting}</b></div><div class="kpi ${K.stale ? 'warn' : ''}"><span>Siap diambil</span><b>${K.ready}</b><small>${K.stale} lebih dari 14 hari</small></div><div class="kpi"><span>Uang muka ditahan</span><b>${money(K.dp)}</b></div><div class="kpi"><span>Piutang klaim BPJS</span><b>${money(K.bpjsAr)}</b></div><div class="kpi"><span>Diserahkan bulan ini</span><b>${K.month}</b></div></div>` +
    dataTable([{ h: 'Pesanan', f: o => `<b>${esc(o.number)}</b> ${esc(partyName('customers', o.customerId))}<div class="muted small">${fmtDate(o.date)}${o.bpjsClass ? ` · BPJS kelas ${o.bpjsClass}` : ''}</div>` }, { h: 'Resep', f: o => `<span class="small">OD ${esc(ocRxStr(o.rx?.od))}<br>OS ${esc(ocRxStr(o.rx?.os))}${o.rx?.pd ? ` · PD ${esc(String(o.rx.pd))}` : ''}</span>` },
      { h: 'Frame / lensa', f: o => `${esc(getItem(o.frameItemId)?.name || '—')}<div class="muted small">${esc(o.lensDesc || '')} · ${esc(partyName('vendors', o.lensVendorId))}</div>` }, { h: 'Harga', cls: 'num', f: o => `${money(o.framePrice + o.lensPrice)}${o.dp ? `<div class="muted small">DP ${money(o.dp)}</div>` : ''}` },
      { h: 'Status', f: o => `<span class="pill st-${OC_ST[o.status][1]}">${OC_ST[o.status][0]}</span>${o.warrantyUntil ? `<div class="muted small">garansi s.d. ${fmtDate(o.warrantyUntil)}</div>` : ''}` },
      { h: '', cls: 'right', f: o => !w ? '' : o.status === 'ordered' ? `<button class="btn sm" data-oc-lens="${o.id}">Lensa diterima</button>` : o.status === 'ready' ? `<button class="btn sm primary" data-oc-dlv="${o.id}">Serahkan</button>` : '' }], O, { empty: 'Belum ada pesanan.' }) +
    `<p class="muted small">Plafon kacamata BPJS: kelas 1 ${money(cfg.bpjs[1])}, kelas 2 ${money(cfg.bpjs[2])}, kelas 3 ${money(cfg.bpjs[3])}; sekali per 2 tahun dengan ukuran minimal sferis 0,5 D atau silinder 0,25 D. Bagian BPJS ditagihkan ke akun BPJS, selisihnya dibayar pasien. Lensa dicatat sebagai persediaan dalam proses sampai diserahkan.</p>`;
}

const chBanks = () => DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
const chModal = (title, body, run) => { const m = openModal({ title, body: `<form data-chf class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-chf]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const chDate = (n = 'date', l = 'Tanggal', v = todayISO()) => field(l, `<input class="input" type="date" name="${n}" value="${v}">`);
const chBank = () => field('Akun kas / bank', `<select class="input" name="bank">${options(chBanks(), chBanks()[0]?.id, { label: acctLabel })}</select>`);
const chNum = (label, name, val = '', step = 'any') => field(label, `<input class="input num" type="number" step="${step}" name="${name}" value="${val}">`);
const chCust = (name, label, blank = 'Pilih') => field(label, `<select class="input" name="${name}">${options(DB.customers.filter(c => c.active !== false), '', { blank })}</select>`);
const chVend = (name, label, blank = 'Pilih') => field(label, `<select class="input" name="${name}">${options(DB.vendors.filter(v => v.active !== false), '', { blank })}</select>`);
const chEye = k => `<div class="span3 grid g3"><b class="small">${k.toUpperCase()}</b>${['sph', 'cyl', 'axis', 'add'].map(x => `<input class="input num" type="number" step="0.25" name="${k}_${x}" placeholder="${x.toUpperCase()}">`).join('')}</div>`;
CLICK_EXT.push(
  ['[data-lb-test]', (x, e, { W }) => W(() => chModal('Pemeriksaan baru', `${field('Kode *', '<input class="input" name="code">')}${field('Nama *', '<input class="input" name="name">', 'span2')}${field('Kategori', `<select class="input" name="cat">${Object.entries(LB_CAT).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${chNum('Tarif *', 'price')}${field('Satuan', '<input class="input" name="unit">')}${chNum('Rujukan bawah', 'lo')}${chNum('Rujukan atas', 'hi')}
      ${field('Reagen', `<select class="input" name="rItem">${options(DB.items.filter(i => i.type === 'inventory' && i.active !== false), '', { blank: '— tanpa —' })}</select>`)}${chNum('Pemakaian reagen per tes', 'rQty')}`,
    f => [lbTestOps({ code: f.code.value.trim().toUpperCase(), name: f.name.value.trim(), cat: f.cat.value, price: f.price.value, unit: f.unit.value.trim(), lo: f.lo.value, hi: f.hi.value, reagents: [{ itemId: f.rItem.value, qty: f.rQty.value }] }), 'Katalog lab', 'Pemeriksaan ditambahkan']))],
  ['[data-lb-order]', (x, e, { W }) => W(() => chModal('Order pemeriksaan', `${chDate()}${field('Nama pasien *', '<input class="input" name="patient">', 'span2')}${chCust('payerId', 'Penjamin / pembayar *')}${chNum('Diskon kontrak (%)', 'disc', 0)}${chVend('referrerId', 'Dokter perujuk', '— tanpa —')}
      <div class="span3">${DB.labTests.map(t => `<label class="small" style="margin-right:12px"><input type="checkbox" name="t_${esc(t.code)}"> ${esc(t.code)} ${esc(t.name)} (${money(t.price)})</label>`).join('') || '<span class="muted">Isi katalog pemeriksaan terlebih dahulu.</span>'}</div>`,
    f => [lbOrderOps({ patient: f.patient.value.trim(), payerId: f.payerId.value, disc: f.disc.value, referrerId: f.referrerId.value, tests: DB.labTests.filter(t => f['t_' + t.code]?.checked).map(t => t.code) }, { date: f.date.value }), 'Order lab', 'Order dibuat', f.date.value]))],
  ['[data-lb-res]', (x, e, { W }) => W(() => { const o = byId('labOrders', x.dataset.lbRes); chModal(`Hasil — ${o.number} ${o.patient}`, `${chDate()}${o.tests.map(c => { const t = lbTest(c); return field(`${c} ${t.name}${t.lo != null || t.hi != null ? ` (${t.lo ?? ''}–${t.hi ?? ''} ${t.unit || ''})` : ''}`, `<input class="input" name="v_${esc(c)}">`); }).join('')}`,
    f => [lbResultOps(o, { date: f.date.value, values: Object.fromEntries(o.tests.map(c => [c, f['v_' + c].value.trim()])) }), 'Hasil lab', 'Hasil disimpan', f.date.value]); })],
  ['[data-lb-ref]', (x, e, { W }) => W(() => chModal('Jasa dokter perujuk', field('Bulan', `<input class="input" type="month" name="month" value="${todayISO().slice(0, 7)}">`), f => { const d = monthEnd(f.month.value + '-01'); return [lbRefOps(f.month.value, { date: d }), 'Jasa perujuk', 'Jasa perujuk dicatat', d]; }))],
  ['[data-lb-refpay]', (x, e, { W }) => W(() => { const R = [...new Set(DB.labOrders.map(o => o.referrerId).filter(Boolean))].filter(v => lbRefOwed(v) > 0);
    chModal('Bayar jasa dokter perujuk', `${chDate()}${field('Dokter', `<select class="input" name="vendorId">${R.map(v => `<option value="${v}">${esc(partyName('vendors', v))} — ${money(lbRefOwed(v))}</option>`).join('')}</select>`, 'span2')}${chBank()}`,
      f => [lbRefPayOps(f.vendorId.value, { date: f.date.value, bank: f.bank.value }), 'Jasa perujuk', 'Jasa perujuk dibayar', f.date.value]); })],
  ['[data-lb-cfg]', (x, e, { A }) => A(() => chModal('Pengaturan laboratorium', chNum('Jasa dokter perujuk (% nilai order)', 'ref', lbCfg().refPct), f => { saveCompany({ ...DB.company, lab: { refPct: num(f.ref.value) } }).then(refresh); return [[], '', 'Disimpan']; }))],
  ['[data-oc-new]', (x, e, { W }) => W(() => chModal('Pesanan kacamata', `${chDate()}${chCust('customerId', 'Pasien *')}${chNum('PD (mm)', 'pd')}${chEye('od')}${chEye('os')}
      ${field('Frame', `<select class="input" name="frame">${options(DB.items.filter(i => i.type === 'inventory' && i.active !== false), '', { blank: '— bawa sendiri —' })}</select>`)}${chNum('Harga frame', 'framePrice')}${field('Jenis lensa', '<input class="input" name="lensDesc" placeholder="Progresif 1.56">')}${chNum('Harga lensa *', 'lensPrice')}${chVend('lensVendorId', 'Laboratorium lensa *')}${chNum('Harga beli lensa', 'lensCost')}
      ${field('BPJS', '<select class="input" name="bpjs"><option value="">— umum —</option><option value="1">Kelas 1</option><option value="2">Kelas 2</option><option value="3">Kelas 3</option></select>')}${chCust('bpjsCustomerId', 'Akun penagihan BPJS', '—')}${chNum('Uang muka', 'dp')}${chBank()}`,
    f => { const eye = k => ({ sph: num(f[k + '_sph'].value), cyl: num(f[k + '_cyl'].value), axis: num(f[k + '_axis'].value), add: num(f[k + '_add'].value) });
      return [ocOrderOps({ customerId: f.customerId.value, rx: { od: eye('od'), os: eye('os'), pd: f.pd.value }, frameItemId: f.frame.value, framePrice: f.framePrice.value, lensDesc: f.lensDesc.value.trim(), lensPrice: f.lensPrice.value, lensVendorId: f.lensVendorId.value, lensCost: f.lensCost.value, bpjsClass: f.bpjs.value, bpjsCustomerId: f.bpjsCustomerId.value, dp: f.dp.value }, { date: f.date.value, bank: f.bank.value }), 'Pesanan kacamata', 'Pesanan dibuat', f.date.value]; }))],
  ['[data-oc-lens]', (x, e, { W }) => W(() => { const o = byId('ocOrders', x.dataset.ocLens); chModal(`Lensa diterima — ${o.number}`, `${chDate()}${chNum('Harga beli lensa *', 'cost', o.lensCost || '')}`, f => [ocLensReceiveOps(o, { date: f.date.value, cost: f.cost.value }), 'Lensa', 'Lensa diterima', f.date.value]); })],
  ['[data-oc-dlv]', (x, e, { W }) => W(() => { const o = byId('ocOrders', x.dataset.ocDlv), c = ocCfg(); chModal(`Serahkan kacamata — ${o.number}`, `${chDate()}${chNum('PPN (%)', 'tax', 0)}<p class="small span3">Total ${money(o.framePrice + o.lensPrice)}${o.bpjsClass ? `; ditanggung BPJS kelas ${o.bpjsClass} maks. ${money(c.bpjs[o.bpjsClass])}` : ''}${o.dp ? `; uang muka ${money(o.dp)} dipotongkan` : ''}. Garansi ${c.warrantyMonths} bulan.</p>`,
    f => [ocDeliverOps(o, { date: f.date.value, taxRate: num(f.tax.value) }), 'Penyerahan kacamata', 'Kacamata diserahkan', f.date.value]); })],
  ['[data-oc-cfg]', (x, e, { A }) => A(() => { const c = ocCfg(); chModal('Pengaturan optik', `${chNum('Plafon BPJS kelas 1', 'b1', c.bpjs[1])}${chNum('Plafon BPJS kelas 2', 'b2', c.bpjs[2])}${chNum('Plafon BPJS kelas 3', 'b3', c.bpjs[3])}${chNum('Garansi (bulan)', 'wm', c.warrantyMonths)}`,
    f => { saveCompany({ ...DB.company, optical: { bpjs: { 1: num(f.b1.value), 2: num(f.b2.value), 3: num(f.b3.value) }, warrantyMonths: num(f.wm.value) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
);
