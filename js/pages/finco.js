/* =========================================================
   Batch BN — Lembaga keuangan non-bank
   1. Usaha pergadaian (POJK 39/2024): Surat Bukti Gadai, taksiran barang jaminan (emas per kadar & berat, barang
      lain manual), batas LTV, biaya administrasi dipotong di muka, sewa modal per 15 hari, tebus, perpanjangan/ulang
      gadai dengan cicilan pokok, lelang (uang kelebihan untuk nasabah, kerugian bila kurang), daftar jatuh tempo & lelang
   2. Perusahaan pembiayaan sebagai lessor/kreditur (PSAK 71/73 lessor): kontrak pembiayaan konsumen dengan uang muka,
      harga OTR, bunga flat → angsuran, suku bunga efektif (biaya transaksi & administrasi masuk ke EIR), tabel
      amortisasi, akru pendapatan bunga efektif, penerimaan angsuran dengan denda keterlambatan, kolektibilitas & DPD,
      cadangan kerugian (ECL) per kolektibilitas, pelunasan dipercepat, register BPKB, tarik unit & jual agunan
   ========================================================= */
Object.assign(IND_MODS, {
  pawn: ['Usaha pergadaian', 'Surat Bukti Gadai, taksiran emas & barang, sewa modal per 15 hari, tebus, perpanjangan, lelang barang jaminan dan uang kelebihan lelang.', '#/pawn'],
  mfin: ['Perusahaan pembiayaan', 'Pembiayaan konsumen/sewa pembiayaan: uang muka, angsuran, bunga efektif, denda, kolektibilitas & cadangan, BPKB, tarik unit dan penjualan agunan.', '#/multifinance'],
});
Object.assign(IND_ACCTS, {
  pawn: [['1-1442', 'Pinjaman Gadai', 'oca', 'pawn_loan'], ['4-4611', 'Pendapatan Sewa Modal Gadai', 'income', 'pawn_inc'], ['4-4612', 'Pendapatan Administrasi Gadai', 'income', 'pawn_adm'],
    ['2-2446', 'Uang Kelebihan Lelang Nasabah', 'ocl', 'pawn_surplus'], ['6-6911', 'Kerugian Lelang Barang Jaminan', 'expense', 'pawn_loss']],
  mfin: [['1-1455', 'Piutang Pembiayaan Konsumen', 'oca', 'mf_recv'], ['1-1468', 'Cadangan Kerugian Penurunan Nilai Pembiayaan', 'oca', 'mf_allow'], ['1-1478', 'Agunan yang Diambil Alih', 'oca', 'mf_ayda'],
    ['2-2448', 'Utang kepada Dealer', 'ocl', 'mf_dealer'], ['4-4613', 'Pendapatan Pembiayaan', 'income', 'mf_inc'], ['4-4614', 'Pendapatan Denda & Pelunasan Dipercepat', 'income', 'mf_fee'],
    ['6-6912', 'Beban Kerugian Penurunan Nilai Pembiayaan', 'expense', 'mf_ecl'], ['7-7420', 'Keuntungan Penjualan Agunan', 'oi', 'mf_repo_gain']],
});
const fnA = k => sysAcct(k)?.id || '';
const fnJ = (date, memo, lines, extra = {}, alloc) => ({ id: uid(), number: (alloc || numberAllocator())('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });

/* ---------- 1. Gadai ---------- */
const PAWN_DEF = { goldPrice: 1500000, ltvGold: 90, ltvOther: 70, rate: 1.2, tenor: 120, grace: 7, admPct: 0.5, admMin: 5000, auctionFee: 2 };
const pawnCfg = () => ({ ...PAWN_DEF, ...(DB.company.pawn || {}) });
const PAWN_KIND = { gold: 'Perhiasan / logam mulia', phone: 'Ponsel & elektronik', laptop: 'Laptop', vehicle: 'Kendaraan (BPKB)', other: 'Lainnya' };
const PAWN_ST = { active: ['Aktif', 'st-open'], redeemed: ['Ditebus', 'st-paid'], auctioned: ['Dilelang', 'st-void'] };
/* Taksiran emas = berat bersih × kadar/24 × harga emas 24K per gram (harga pedoman); barang lain = taksiran manual */
const pawnAppraise = (c, cfg = pawnCfg()) => c.kind === 'gold' ? Math.round(num(c.netWeight) * num(c.karat) / 24 * num(cfg.goldPrice)) : Math.round(num(c.appraisal));
const pawnMaxLoan = (c, cfg = pawnCfg()) => Math.floor(pawnAppraise(c, cfg) * num(c.kind === 'gold' ? cfg.ltvGold : cfg.ltvOther) / 100 / 1000) * 1000;
const pawnAdm = (amt, cfg = pawnCfg()) => Math.max(num(cfg.admMin), Math.round(amt * num(cfg.admPct) / 100));
/* Sewa modal: pokok × tarif per 15 hari × jumlah periode 15 hari (dibulatkan ke atas, minimal 1) sejak tanggal mulai/perpanjangan */
const pawnPeriods = (from, to) => Math.max(1, Math.ceil(Math.max(0, daysBetween(from, to)) / 15));
const pawnFee = (p, to) => Math.round(num(p.principal) * num(p.rate) / 100 * pawnPeriods(p.since || p.date, to));
const pawnState = (p, T = todayISO(), cfg = pawnCfg()) => p.status !== 'active' ? p.status : T > addDays(p.dueDate, num(cfg.grace)) ? 'auction' : T > p.dueDate ? 'overdue' : daysBetween(T, p.dueDate) <= 7 ? 'due' : 'active';
function pawnOpenOps(p, cashAcct, alloc = numberAllocator()) {
  const adm = num(p.adm), j = fnJ(p.date, `Pinjaman gadai ${p.number} — ${p.customer}`, [{ acct: fnA('pawn_loan'), debit: p.principal }, { acct: cashAcct, credit: p.principal - adm }, { acct: fnA('pawn_adm'), credit: adm }], { pawnId: p.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'pawnLoans', data: { ...p, since: p.date, status: 'active', events: [{ date: p.date, kind: 'open', amount: p.principal, adm, journalId: j.id }] } }];
}
/* Tebus: pokok + sewa modal sampai tanggal tebus */
function pawnRedeemOps(p, date, cashAcct, alloc = numberAllocator()) {
  const fee = pawnFee(p, date), j = fnJ(date, `Tebus gadai ${p.number}`, [{ acct: cashAcct, debit: num(p.principal) + fee }, { acct: fnA('pawn_loan'), credit: p.principal }, { acct: fnA('pawn_inc'), credit: fee }], { pawnId: p.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'pawnLoans', data: { ...p, status: 'redeemed', closedDate: date, events: [...p.events, { date, kind: 'redeem', amount: num(p.principal) + fee, fee, journalId: j.id }] } }];
}
/* Perpanjangan (ulang gadai): bayar sewa modal berjalan + administrasi, boleh mencicil pokok; jatuh tempo baru dari tanggal perpanjangan */
function pawnExtendOps(p, { date, pay = 0 }, cashAcct, cfg = pawnCfg(), alloc = numberAllocator()) {
  const fee = pawnFee(p, date), part = Math.min(round2(num(pay)), num(p.principal) - 1000), newP = round2(num(p.principal) - part), adm = pawnAdm(newP, cfg);
  const j = fnJ(date, `Perpanjangan gadai ${p.number}${part ? ' + cicil pokok' : ''}`, [{ acct: cashAcct, debit: fee + adm + part }, { acct: fnA('pawn_inc'), credit: fee }, { acct: fnA('pawn_adm'), credit: adm }, { acct: fnA('pawn_loan'), credit: part }], { pawnId: p.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'pawnLoans', data: { ...p, principal: newP, since: date, dueDate: addDays(date, num(p.tenor || cfg.tenor)), extensions: num(p.extensions) + 1, events: [...p.events, { date, kind: 'extend', fee, adm, part, journalId: j.id }] } }];
}
/* Lelang: hasil bersih (setelah bea lelang) dipakai melunasi pokok lalu sewa modal; kelebihan menjadi hak nasabah, kekurangan pokok = kerugian */
function pawnAuctionCalc(p, { date, proceeds }, cfg = pawnCfg()) {
  const gross = round2(num(proceeds)), cost = Math.round(gross * num(cfg.auctionFee) / 100), net = gross - cost, fee = pawnFee(p, date), P = num(p.principal);
  const toP = Math.min(P, net), toFee = Math.min(fee, Math.max(0, net - P)), surplus = Math.max(0, net - P - fee), loss = round2(P - toP);
  return { gross, cost, net, fee, toP, toFee, surplus, loss };
}
function pawnAuctionOps(p, x, cashAcct, cfg = pawnCfg(), alloc = numberAllocator()) {
  const C = pawnAuctionCalc(p, x, cfg), j = fnJ(x.date, `Lelang barang jaminan ${p.number} (hasil ${money(C.gross)}, bea ${money(C.cost)})`, [{ acct: cashAcct, debit: C.net }, { acct: fnA('pawn_loss'), debit: C.loss }, { acct: fnA('pawn_loan'), credit: p.principal }, { acct: fnA('pawn_inc'), credit: C.toFee }, { acct: fnA('pawn_surplus'), credit: C.surplus }], { pawnId: p.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'pawnLoans', data: { ...p, status: 'auctioned', closedDate: x.date, auction: { ...C, date: x.date, surplusPaid: 0 }, events: [...p.events, { date: x.date, kind: 'auction', ...C, journalId: j.id }] } }];
}
function pawnSurplusPayOps(p, date, cashAcct, alloc = numberAllocator()) {
  const amt = round2(num(p.auction?.surplus) - num(p.auction?.surplusPaid)); if (!(amt > 0)) throw new Error('Tidak ada uang kelebihan lelang');
  const j = fnJ(date, `Pembayaran uang kelebihan lelang ${p.number} — ${p.customer}`, [{ acct: fnA('pawn_surplus'), debit: amt }, { acct: cashAcct, credit: amt }], { pawnId: p.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'pawnLoans', data: { ...p, auction: { ...p.auction, surplusPaid: round2(num(p.auction.surplusPaid) + amt), surplusPaidDate: date } } }];
}
const PAWN_STATE_L = { active: ['Berjalan', 'st-open'], due: ['Jatuh tempo ≤ 7 hari', 'st-partial'], overdue: ['Lewat jatuh tempo', 'st-overdue'], auction: ['Siap lelang', 'st-overdue'], redeemed: ['Ditebus', 'st-paid'], auctioned: ['Dilelang', 'st-void'] };
function pagePawn(params) {
  const head = pageHead('Usaha Pergadaian', '', 'Surat Bukti Gadai dengan taksiran barang jaminan dan batas pinjaman (LTV), biaya administrasi di muka, sewa modal per 15 hari, tebus atau perpanjangan, serta lelang barang jaminan yang tidak ditebus beserta uang kelebihan lelang untuk nasabah.') + indTabs('#/pawn');
  if (!indOn('pawn')) return head + indGate('pawn');
  const w = can('write'), T = todayISO(), cfg = pawnCfg(), st = params.st || 'open', L = DB.pawnLoans.map(p => ({ ...p, s: pawnState(p, T, cfg) })), A = L.filter(p => p.status === 'active');
  const rows = L.filter(p => st === 'all' || (st === 'open' ? p.status === 'active' : st === 'surplus' ? p.auction && num(p.auction.surplus) > num(p.auction.surplusPaid) : p.s === st)).sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || ''));
  const accr = sum(A, p => pawnFee(p, T)), surplus = sum(L, p => num(p.auction?.surplus) - num(p.auction?.surplusPaid)), ltv = sum(A, p => num(p.appraisal)) ? sum(A, p => num(p.principal)) / sum(A, p => num(p.appraisal)) * 100 : 0;
  return head + `<div class="filters">${w ? `<button class="btn primary" data-pn-new>${icon('plus', 16)} Gadai baru</button>` : ''}${can('admin') ? `<button class="btn" data-pn-cfg>${icon('gear', 16)} Harga emas & tarif</button>` : ''}<span class="muted small">Harga emas 24K ${money(cfg.goldPrice)}/g · sewa modal ${cfg.rate}%/15 hari · LTV emas ${cfg.ltvGold}% · tenor ${cfg.tenor} hari</span></div>` +
    `<div class="kpis row"><div class="kpi"><span>Outstanding pinjaman</span><b>${money(sum(A, p => num(p.principal)))}</b><small>${A.length} SBG</small></div><div class="kpi"><span>Sewa modal berjalan</span><b>${money(accr)}</b><small>belum diakui</small></div><div class="kpi"><span>LTV rata-rata</span><b>${ltv.toFixed(1)}%</b></div>
      <div class="kpi ${L.some(p => p.s === 'overdue') ? 'warn' : ''}"><span>Lewat jatuh tempo</span><b>${L.filter(p => p.s === 'overdue').length}</b></div><div class="kpi ${L.some(p => p.s === 'auction') ? 'warn' : ''}"><span>Siap lelang</span><b>${L.filter(p => p.s === 'auction').length}</b></div><div class="kpi"><span>Uang kelebihan lelang</span><b>${money(surplus)}</b></div></div>` +
    `<nav class="seg">${[['open', 'Aktif'], ['due', 'Jatuh tempo'], ['overdue', 'Lewat jatuh tempo'], ['auction', 'Siap lelang'], ['surplus', 'Kelebihan lelang'], ['all', 'Semua']].map(([k, l]) => `<a href="#/pawn?st=${k}" class="${st === k ? 'active' : ''}">${l}</a>`).join('')}</nav>` +
    dataTable([{ h: 'SBG', f: p => `<b>${esc(p.number)}</b><div class="muted small">${fmtDate(p.date)}${p.extensions ? ` · diperpanjang ${p.extensions}×` : ''}</div>` }, { h: 'Nasabah', f: p => `${esc(p.customer)}<div class="muted small">${esc(p.idNo || '')}</div>` },
      { h: 'Barang jaminan', f: p => `${esc(p.desc)}<div class="muted small">${PAWN_KIND[p.kind]}${p.kind === 'gold' ? ` · ${num(p.karat)}K · ${num(p.netWeight)} g` : ''}</div>` }, { h: 'Taksiran', cls: 'num', f: p => money(p.appraisal) }, { h: 'Pinjaman', cls: 'num', f: p => `${money(p.principal)}<div class="muted small">${num(p.appraisal) ? (num(p.principal) / num(p.appraisal) * 100).toFixed(0) : 0}% LTV</div>` },
      { h: 'Jatuh tempo', f: p => fmtDate(p.dueDate) }, { h: 'Sewa modal s.d. hari ini', cls: 'num', f: p => p.status === 'active' ? `${money(pawnFee(p, T))}<div class="muted small">${pawnPeriods(p.since || p.date, T)} × 15 hari</div>` : '—' },
      { h: 'Status', f: p => `<span class="status ${PAWN_STATE_L[p.s][1]}">${PAWN_STATE_L[p.s][0]}</span>${p.auction ? `<div class="muted small">lelang ${money(p.auction.gross)}${num(p.auction.surplus) ? ` · kelebihan ${money(p.auction.surplus)}` : ''}${num(p.auction.loss) ? ` · rugi ${money(p.auction.loss)}` : ''}</div>` : ''}` },
      { h: '', cls: 'right', f: p => !w ? '' : p.status === 'active' ? `<button class="btn sm" data-pn-redeem="${p.id}">Tebus</button> <button class="btn sm" data-pn-extend="${p.id}">Perpanjang</button>${p.s === 'auction' ? ` <button class="btn sm" data-pn-auction="${p.id}">Lelang</button>` : ''} <button class="btn sm ghost" data-pn-print="${p.id}">SBG</button>` : p.auction && num(p.auction.surplus) > num(p.auction.surplusPaid) ? `<button class="btn sm" data-pn-surplus="${p.id}">Bayar kelebihan</button>` : '' }], rows, { empty: 'Tidak ada Surat Bukti Gadai.' }) +
    `<p class="muted small">Barang jaminan dapat dilelang setelah lewat jatuh tempo + ${cfg.grace} hari tanpa ditebus atau diperpanjang. Hasil lelang bersih bea lelang ${cfg.auctionFee}% dipakai untuk pokok lalu sewa modal; kelebihannya hak nasabah (dicatat sebagai utang sampai diambil).</p>`;
}
function openPawnNew() {
  const cfg = pawnCfg(), cash = firstBank();
  const m = openModal({ title: 'Surat Bukti Gadai baru', size: 'lg', body: `<form data-pnf class="grid g3" onsubmit="return false">${field('Nama nasabah', '<input class="input" name="customer">')}${field('No. KTP', '<input class="input" name="idNo" maxlength="16">')}${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}
    ${field('Jenis barang', `<select class="input" name="kind">${Object.entries(PAWN_KIND).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${field('Uraian barang', '<input class="input" name="desc" placeholder="mis. Cincin emas 1 buah">', 'span2')}
    ${field('Kadar (karat)', '<input class="input num" type="number" name="karat" value="22">')}${field('Berat kotor (g)', '<input class="input num" type="number" step="0.01" name="grossWeight">')}${field('Berat bersih (g)', '<input class="input num" type="number" step="0.01" name="netWeight">')}
    ${field('Taksiran (non-emas)', '<input class="input num" type="number" name="appraisal">')}${field('Uang pinjaman', '<input class="input num" type="number" name="principal">')}${field('Tenor (hari)', `<input class="input num" type="number" name="tenor" value="${cfg.tenor}">`)}
    ${field('Tarif sewa modal (% per 15 hari)', `<input class="input num" type="number" step="0.01" name="rate" value="${cfg.rate}">`)}${field('Dibayar dari', `<select class="input" name="cash">${acctOptions(cash, a => a.type === 'bank', null)}</select>`)}</form><div class="card" data-pn-info></div>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan & cetak SBG</button>' });
  const f = $('[data-pnf]', m.el);
  const read = () => { const c = { kind: f.kind.value, karat: num(f.karat.value), netWeight: num(f.netWeight.value), grossWeight: num(f.grossWeight.value), appraisal: num(f.appraisal.value) }; const ap = pawnAppraise(c, cfg), max = pawnMaxLoan(c, cfg), principal = num(f.principal.value) || max; return { ...c, appraisal: ap, max, principal, adm: pawnAdm(principal, cfg) }; };
  const info = () => { const x = read(); $('[data-pn-info]', m.el).innerHTML = `Taksiran <b>${money(x.appraisal)}</b> · pinjaman maksimum <b>${money(x.max)}</b> · biaya administrasi ${money(x.adm)} · diterima nasabah <b>${money(x.principal - x.adm)}</b> · sewa modal ${money(Math.round(x.principal * num(f.rate.value) / 100))} per 15 hari${x.principal > x.max ? ' <span class="neg">· melebihi batas LTV</span>' : ''}`; };
  f.addEventListener('input', info); info();
  $('[data-ok]', m.el).onclick = async () => {
    const x = read(), d = f.date.value, cust = f.customer.value.trim(); if (!cust || !f.desc.value.trim()) return toast('Isi nasabah dan uraian barang', 'err');
    if (!(x.appraisal > 0) || !(x.principal > 0)) return toast('Taksiran dan pinjaman harus lebih dari 0', 'err'); if (x.principal > x.max) return toast('Pinjaman melebihi batas LTV ' + money(x.max), 'err');
    if (!await closeGuard([d])) return;
    const n = DB.pawnLoans.length + 1, p = { id: uid(), number: `SBG-${d.slice(0, 4)}${d.slice(5, 7)}-${String(n).padStart(4, '0')}`, date: d, customer: cust, idNo: f.idNo.value.trim(), desc: f.desc.value.trim(), kind: x.kind, karat: x.karat, grossWeight: x.grossWeight, netWeight: x.netWeight, appraisal: x.appraisal, principal: x.principal, adm: x.adm, rate: num(f.rate.value), tenor: num(f.tenor.value), dueDate: addDays(d, num(f.tenor.value)), goldPrice: cfg.goldPrice };
    try { await commitBatch(pawnOpenOps(p, f.cash.value), 'Gadai baru'); m.close(); toast('SBG ' + p.number + ' dibuat'); refresh(); pawnPrint(p); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function pawnPrint(p) {
  printSheet('Surat Bukti Gadai ' + p.number, `<h2>SURAT BUKTI GADAI</h2><p>${esc(DB.company.name)}</p><table class="table"><tbody>
    <tr><td>Nomor</td><td><b>${esc(p.number)}</b></td><td>Tanggal</td><td>${fmtDate(p.date)}</td></tr><tr><td>Nasabah</td><td>${esc(p.customer)}</td><td>No. KTP</td><td>${esc(p.idNo || '')}</td></tr>
    <tr><td>Barang jaminan</td><td colspan="3">${esc(p.desc)} — ${PAWN_KIND[p.kind]}${p.kind === 'gold' ? `, ${p.karat}K, berat kotor ${p.grossWeight} g / bersih ${p.netWeight} g` : ''}</td></tr>
    <tr><td>Taksiran</td><td>${money(p.appraisal)}</td><td>Uang pinjaman</td><td><b>${money(p.principal)}</b></td></tr><tr><td>Biaya administrasi</td><td>${money(p.adm)}</td><td>Sewa modal</td><td>${p.rate}% per 15 hari</td></tr>
    <tr><td>Jatuh tempo</td><td><b>${fmtDate(p.dueDate)}</b></td><td>Batas lelang</td><td>${fmtDate(addDays(p.dueDate, pawnCfg().grace))}</td></tr></tbody></table>
    <p class="small">Nasabah menyetujui bahwa bila pinjaman tidak dilunasi atau diperpanjang sampai batas lelang, barang jaminan dapat dilelang. Kelebihan hasil lelang setelah dikurangi pinjaman, sewa modal, dan bea lelang menjadi hak nasabah.</p>
    <table style="width:100%;margin-top:40px"><tr><td>Nasabah<br><br><br>( ${esc(p.customer)} )</td><td style="text-align:right">Petugas<br><br><br>( ................ )</td></tr></table>`);
}

/* ---------- 2. Perusahaan pembiayaan ---------- */
const MF_DEF = { penalty: 0.2, earlyFee: 3, ecl: { 1: 1, 2: 5, 3: 25, 4: 50, 5: 100 }, nonAccrual: 90 };
const mfCfg = () => { const c = DB.company.mfin || {}; return { ...MF_DEF, ...c, ecl: { ...MF_DEF.ecl, ...(c.ecl || {}) } }; };
/* Kolektibilitas perusahaan pembiayaan menurut hari tunggakan */
const MF_COL = { 1: ['Lancar', 'st-paid'], 2: ['Dalam perhatian khusus', 'st-open'], 3: ['Kurang lancar', 'st-partial'], 4: ['Diragukan', 'st-overdue'], 5: ['Macet', 'st-overdue'] };
const mfCol = dpd => dpd <= 0 ? 1 : dpd <= 90 ? 2 : dpd <= 120 ? 3 : dpd <= 180 ? 4 : 5;
/* Angsuran dari bunga flat (cara penawaran umum di Indonesia), dibulatkan ke atas ke ribuan */
const mfInstallment = (financed, flat, tenor) => Math.ceil(num(financed) * (1 + num(flat) / 100 * num(tenor) / 12) / num(tenor) / 1000) * 1000;
/* Suku bunga efektif bulanan: Σ angsuran/(1+r)^n = investasi neto (pokok + biaya transaksi − pendapatan administrasi) */
function mfEir(ni, inst, tenor) {
  let lo = 0, hi = 0.2; const pv = r => { let s = 0; for (let n = 1; n <= tenor; n++) s += inst / Math.pow(1 + r, n); return s; };
  if (pv(0) <= ni) return 0;
  for (let i = 0; i < 200; i++) { const mid = (lo + hi) / 2; if (pv(mid) > ni) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}
function mfSchedule(c) {
  const r = mfEir(c.ni, c.inst, c.tenor), out = []; let bal = num(c.ni);
  for (let n = 1; n <= c.tenor; n++) { const int = n === c.tenor ? round2(c.inst - bal) : Math.round(bal * r); const prin = round2(c.inst - int); bal = round2(bal + int - c.inst); out.push({ n, due: addMonthsKeep(c.date, n), inst: c.inst, int, prin, bal: n === c.tenor ? 0 : bal }); }
  return { r, rows: out };
}
function mfBuild(x) {
  const financed = round2(num(x.otr) - num(x.dp)), inst = num(x.inst) || mfInstallment(financed, x.flat, x.tenor), ni = round2(financed + num(x.dealerCost) - num(x.adminFee));
  const c = { ...x, financed, inst, ni, tenor: Math.round(num(x.tenor)) }, S = mfSchedule(c);
  return { ...c, eir: S.r, eirYear: Math.round((Math.pow(1 + S.r, 12) - 1) * 10000) / 100, schedule: S.rows, paid: 0, accrued: 0, status: 'active', bpkb: { no: x.bpkbNo || '', status: x.bpkbNo ? 'vault' : 'pending' }, payments: [] };
}
/* Pencairan: Dr piutang (investasi neto) + kas administrasi; Cr utang dealer (pokok dibiayai) + kas biaya transaksi (komisi dealer/provisi) */
function mfOpenOps(c, cashAcct, alloc = numberAllocator()) {
  const j = fnJ(c.date, `Pembiayaan ${c.number} — ${c.customer} (${c.asset})`, [{ acct: fnA('mf_recv'), debit: c.ni }, { acct: cashAcct, debit: c.adminFee }, { acct: fnA('mf_dealer'), credit: c.financed }, { acct: cashAcct, credit: c.dealerCost }], { mfId: c.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'finContracts', data: { ...c, journalId: j.id } }];
}
function mfDealerPayOps(c, date, cashAcct, alloc = numberAllocator()) {
  const j = fnJ(date, `Pembayaran ke dealer ${c.dealer || ''} — ${c.number}`, [{ acct: fnA('mf_dealer'), debit: c.financed }, { acct: cashAcct, credit: c.financed }], { mfId: c.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'finContracts', data: { ...c, dealerPaid: date } }];
}
const mfDpd = (c, T = todayISO()) => { const u = c.schedule.find(s => s.n > c.paid); return u && u.due < T ? daysBetween(u.due, T) : 0; };
/* Akru pendapatan bunga efektif setiap tanggal jatuh tempo; dihentikan (non-accrual) bila tunggakan > batas hari */
function mfAccrueOps(c, upto, cfg = mfCfg(), alloc = numberAllocator()) {
  if (c.status !== 'active') return [];
  const due = c.schedule.filter(s => s.n > c.accrued && s.due <= upto), ops = []; let n = c.accrued;
  for (const s of due) { if (mfDpd(c, s.due) > cfg.nonAccrual) break; ops.push({ coll: 'journals', data: fnJ(s.due, `Pendapatan pembiayaan ${c.number} angsuran ke-${s.n}`, [{ acct: fnA('mf_recv'), debit: s.int }, { acct: fnA('mf_inc'), credit: s.int }], { mfId: c.id, mfN: s.n }, alloc) }); n = s.n; }
  return ops.length ? [...ops, { coll: 'finContracts', data: { ...c, accrued: n } }] : [];
}
/* Terima k angsuran: denda = angsuran × tarif‰ per hari × hari terlambat */
function mfPayCalc(c, k, date, cfg = mfCfg()) {
  const S = c.schedule.filter(s => s.n > c.paid).slice(0, k), pen = sum(S, s => s.due < date ? Math.round(s.inst * num(cfg.penalty) / 100 * daysBetween(s.due, date)) : 0);
  return { S, inst: sum(S, s => s.inst), pen, total: sum(S, s => s.inst) + pen };
}
function mfPayOps(c, { k, date, waive = false }, cashAcct, cfg = mfCfg(), alloc = numberAllocator()) {
  const pre = mfAccrueOps(c, date, cfg, alloc), c1 = pre.length ? pre[pre.length - 1].data : c, P = mfPayCalc(c1, k, date, cfg), pen = waive ? 0 : P.pen;
  if (!P.S.length) throw new Error('Tidak ada angsuran tersisa');
  /* Angsuran yang belum diakru (dibayar sebelum jatuh tempo) diakru saat diterima */
  const acc = P.S.filter(s => s.n > c1.accrued), accLines = acc.length ? [{ acct: fnA('mf_recv'), debit: sum(acc, s => s.int) }, { acct: fnA('mf_inc'), credit: sum(acc, s => s.int) }] : [];
  const last = P.S[P.S.length - 1].n, done = last === c1.tenor;
  const j = fnJ(date, `Angsuran ${c.number} ke-${P.S[0].n}${P.S.length > 1 ? '–' + last : ''}${pen ? ' + denda' : ''}`, [{ acct: cashAcct, debit: P.inst + pen }, { acct: fnA('mf_recv'), credit: P.inst }, { acct: fnA('mf_fee'), credit: pen }, ...accLines], { mfId: c.id }, alloc);
  return [...pre.filter(o => o.coll === 'journals'), { coll: 'journals', data: j }, { coll: 'finContracts', data: { ...c1, paid: last, accrued: Math.max(c1.accrued, last), status: done ? 'paidoff' : 'active', closedDate: done ? date : c1.closedDate, bpkb: done ? { ...c1.bpkb, status: c1.bpkb.status === 'vault' ? 'ready' : c1.bpkb.status } : c1.bpkb, payments: [...c1.payments, { date, from: P.S[0].n, to: last, amount: P.inst, penalty: pen, journalId: j.id }] } }];
}
/* Nilai tercatat per kontrak = sisa pokok setelah angsuran terakhir yang diakru, dikurangi angsuran dibayar di muka */
const mfCarrying = c => c.status !== 'active' ? 0 : round2(num(c.ni) + sum(c.schedule.filter(s => s.n <= c.accrued), s => s.int) - sum(c.schedule.filter(s => s.n <= c.paid), s => s.inst));
/* Pelunasan dipercepat: nilai tercatat + bunga berjalan sejak jatuh tempo terakhir + penalti % sisa pokok */
function mfPayoffCalc(c, date, cfg = mfCfg()) {
  const pre = mfAccrueOps(c, date, cfg), c1 = pre.length ? pre[pre.length - 1].data : c;
  const carry = mfCarrying(c1), prev = c1.schedule.find(s => s.n === c1.accrued)?.due || c1.date, next = c1.schedule.find(s => s.n === c1.accrued + 1);
  const broken = next ? Math.round(carry * c1.eir * Math.max(0, Math.min(1, daysBetween(prev, date) / Math.max(1, daysBetween(prev, next.due))))) : 0;
  const fee = Math.round(Math.max(0, carry) * num(cfg.earlyFee) / 100);
  return { c1, pre, carry, broken, fee, total: round2(carry + broken + fee) };
}
function mfPayoffOps(c, date, cashAcct, cfg = mfCfg(), alloc = numberAllocator()) {
  const P = mfPayoffCalc(c, date, cfg), pre = mfAccrueOps(c, date, cfg, alloc);
  const j = fnJ(date, `Pelunasan dipercepat ${c.number}`, [{ acct: cashAcct, debit: P.total }, { acct: fnA('mf_recv'), credit: P.carry }, { acct: fnA('mf_inc'), credit: P.broken }, { acct: fnA('mf_fee'), credit: P.fee }], { mfId: c.id }, alloc);
  return [...pre.filter(o => o.coll === 'journals'), { coll: 'journals', data: j }, { coll: 'finContracts', data: { ...P.c1, status: 'paidoff', paid: P.c1.tenor, accrued: P.c1.tenor, closedDate: date, payoff: { date, ...P, c1: undefined, pre: undefined, journalId: j.id }, bpkb: { ...P.c1.bpkb, status: P.c1.bpkb.status === 'vault' ? 'ready' : P.c1.bpkb.status } } }];
}
/* Cadangan kerugian: Σ nilai tercatat × tarif ECL per kolektibilitas; jurnal selisih terhadap saldo cadangan */
function mfEclCalc(asOf = todayISO(), cfg = mfCfg()) {
  const rows = DB.finContracts.filter(c => c.status === 'active').map(c => { const dpd = mfDpd(c, asOf), col = mfCol(dpd), carry = mfCarrying(c); return { c, dpd, col, carry, ecl: Math.round(carry * num(cfg.ecl[col]) / 100) }; });
  const need = sum(rows, r => r.ecl), have = -acctBalance(fnA('mf_allow'), null, asOf);
  return { rows, need, have: round2(have), adj: round2(need - have) };
}
function mfEclOps(asOf, cfg = mfCfg(), alloc = numberAllocator()) {
  const E = mfEclCalc(asOf, cfg); if (!E.adj) return [];
  return [{ coll: 'journals', data: fnJ(asOf, `Cadangan kerugian penurunan nilai pembiayaan per ${fmtDate(asOf)}`, E.adj > 0 ? [{ acct: fnA('mf_ecl'), debit: E.adj }, { acct: fnA('mf_allow'), credit: E.adj }] : [{ acct: fnA('mf_allow'), debit: -E.adj }, { acct: fnA('mf_ecl'), credit: -E.adj }], { mfEcl: asOf }, alloc) }];
}
/* Tarik unit: agunan dicatat pada nilai wajar dikurangi biaya jual; selisih dengan nilai tercatat dibebankan ke kerugian penurunan nilai */
function mfRepoOps(c, { date, fv }, alloc = numberAllocator()) {
  const carry = mfCarrying(c), loss = round2(carry - num(fv));
  const j = fnJ(date, `Tarik unit ${c.number} — ${c.asset}`, [{ acct: fnA('mf_ayda'), debit: fv }, { acct: fnA('mf_ecl'), debit: Math.max(0, loss) }, { acct: fnA('mf_recv'), credit: carry }, { acct: fnA('mf_ecl'), credit: Math.max(0, -loss) }], { mfId: c.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'finContracts', data: { ...c, status: 'repossessed', repo: { date, fv: num(fv), carry, loss, journalId: j.id } } }];
}
/* Jual agunan: hasil di atas utang konsumen dikembalikan ke konsumen; laba/rugi terhadap nilai agunan */
function mfRepoSellOps(c, { date, proceeds }, cashAcct, alloc = numberAllocator()) {
  const fv = num(c.repo.fv), P = round2(num(proceeds)), owed = num(c.repo.carry), refund = Math.max(0, round2(P - Math.max(owed, fv))), keep = P - refund, diff = round2(keep - fv);
  const lines = [{ acct: cashAcct, debit: keep }, { acct: fnA('mf_ayda'), credit: fv }];
  if (diff > 0) lines.push({ acct: fnA('mf_repo_gain'), credit: diff }); else if (diff < 0) lines.push({ acct: fnA('mf_ecl'), debit: -diff });
  const j = fnJ(date, `Penjualan agunan ${c.number}${refund ? ` (kelebihan ${money(refund)} dikembalikan ke konsumen)` : ''}`, lines, { mfId: c.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'finContracts', data: { ...c, status: 'closed', closedDate: date, repo: { ...c.repo, sold: { date, proceeds: P, refund, diff, journalId: j.id } } } }];
}
const MF_ST = { active: ['Aktif', 'st-open'], paidoff: ['Lunas', 'st-paid'], repossessed: ['Unit ditarik', 'st-overdue'], closed: ['Agunan terjual', 'st-void'] };
const MF_BPKB = { pending: 'Belum diterima', vault: 'Di brankas', ready: 'Siap diserahkan', released: 'Sudah diserahkan', borrowed: 'Dipinjam' };
function pageMultifinance(params) {
  const head = pageHead('Perusahaan Pembiayaan', '', 'Kontrak pembiayaan konsumen dengan uang muka dan bunga flat, diukur pada biaya perolehan diamortisasi dengan suku bunga efektif (biaya transaksi dan pendapatan administrasi masuk ke EIR). Angsuran & denda, kolektibilitas, cadangan kerugian, pelunasan dipercepat, BPKB, tarik unit dan penjualan agunan.') + indTabs('#/multifinance');
  if (!indOn('mfin')) return head + indGate('mfin');
  const w = can('write'), T = todayISO(), cfg = mfCfg(), v = params.v || 'book', C = DB.finContracts, A = C.filter(c => c.status === 'active'), E = mfEclCalc(T, cfg), byCol = {};
  for (const r of E.rows) { byCol[r.col] = byCol[r.col] || { n: 0, carry: 0, ecl: 0 }; byCol[r.col].n++; byCol[r.col].carry += r.carry; byCol[r.col].ecl += r.ecl; }
  const npf = sum(E.rows.filter(r => r.col >= 3), r => r.carry), tot = sum(E.rows, r => r.carry), pendAcc = sum(A, c => c.schedule.filter(s => s.n > c.accrued && s.due <= T).length);
  const top = head + `<div class="filters">${w ? `<button class="btn primary" data-mf-new>${icon('plus', 16)} Kontrak</button>${pendAcc ? `<button class="btn" data-mf-accrue>Akru pendapatan (${pendAcc})</button>` : ''}<button class="btn" data-mf-ecl>Hitung cadangan</button>` : ''}${can('admin') ? `<button class="btn" data-mf-cfg>${icon('gear', 16)} Denda & tarif cadangan</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Piutang pembiayaan</span><b>${money(tot)}</b><small>${A.length} kontrak aktif</small></div><div class="kpi ${npf / (tot || 1) > 0.05 ? 'warn' : ''}"><span>NPF (kol. 3–5)</span><b>${tot ? (npf / tot * 100).toFixed(2) : '0.00'}%</b><small>${money(npf)}</small></div>
      <div class="kpi"><span>Cadangan dibutuhkan</span><b>${money(E.need)}</b><small>tercatat ${money(E.have)}</small></div><div class="kpi"><span>Agunan diambil alih</span><b>${money(acctBalance(fnA('mf_ayda')))}</b></div><div class="kpi"><span>BPKB siap diserahkan</span><b>${C.filter(c => c.bpkb?.status === 'ready').length}</b></div></div>` +
    `<nav class="seg">${[['book', 'Kontrak'], ['col', 'Kolektibilitas & cadangan'], ['bpkb', 'BPKB']].map(([k, l]) => `<a href="#/multifinance?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  if (v === 'col') return top + dataTable([{ h: 'Kolektibilitas', f: ([k]) => `<span class="status ${MF_COL[k][1]}">${k} — ${MF_COL[k][0]}</span>` }, { h: 'Kontrak', cls: 'num', f: ([, x]) => x.n }, { h: 'Nilai tercatat', cls: 'num', f: ([, x]) => money(x.carry) }, { h: 'Tarif', cls: 'num', f: ([k]) => cfg.ecl[k] + '%' }, { h: 'Cadangan', cls: 'num', f: ([, x]) => money(x.ecl) }],
    Object.entries(byCol).sort(), { empty: 'Belum ada kontrak aktif.', foot: `<tr><td>Total</td><td class="num">${E.rows.length}</td><td class="num">${money(tot)}</td><td></td><td class="num">${money(E.need)}</td></tr>` }) + `<p class="muted small">Penyesuaian cadangan per hari ini: <b>${money(E.adj)}</b>. Pendapatan tidak diakru lagi untuk kontrak dengan tunggakan > ${cfg.nonAccrual} hari.</p>`;
  if (v === 'bpkb') return top + dataTable([{ h: 'Kontrak', f: c => `<b>${esc(c.number)}</b> ${esc(c.customer)}` }, { h: 'Kendaraan', f: c => esc(c.asset) }, { h: 'No. BPKB', f: c => esc(c.bpkb?.no || '—') }, { h: 'Status kontrak', f: c => MF_ST[c.status][0] }, { h: 'Status BPKB', f: c => `${MF_BPKB[c.bpkb?.status || 'pending']}${c.bpkb?.date ? `<div class="muted small">${fmtDate(c.bpkb.date)}${c.bpkb.to ? ' · ' + esc(c.bpkb.to) : ''}</div>` : ''}` },
    { h: '', cls: 'right', f: c => w ? `<select class="input" data-mf-bpkb="${c.id}">${Object.entries(MF_BPKB).map(([k, l]) => `<option value="${k}" ${c.bpkb?.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select>` : '' }], C, { empty: 'Belum ada kontrak.' });
  return top + dataTable([{ h: 'Kontrak', f: c => `<a href="#" data-mf-open="${c.id}"><b>${esc(c.number)}</b></a><div class="muted small">${fmtDate(c.date)} · ${c.tenor} bln</div>` }, { h: 'Konsumen', f: c => `${esc(c.customer)}<div class="muted small">${esc(c.asset)}</div>` },
    { h: 'Pokok dibiayai', cls: 'num', f: c => `${money(c.financed)}<div class="muted small">OTR ${money(c.otr)} − DP ${money(c.dp)}</div>` }, { h: 'Angsuran', cls: 'num', f: c => `${money(c.inst)}<div class="muted small">flat ${c.flat}% · efektif ${c.eirYear}%</div>` },
    { h: 'Dibayar', cls: 'num', f: c => `${c.paid}/${c.tenor}` }, { h: 'Nilai tercatat', cls: 'num', f: c => money(mfCarrying(c)) },
    { h: 'Tunggakan', f: c => { if (c.status !== 'active') return '—'; const d = mfDpd(c, T), k = mfCol(d); return `<span class="status ${MF_COL[k][1]}">${MF_COL[k][0]}</span>${d ? `<div class="small neg">${d} hari</div>` : ''}`; } },
    { h: 'Status', f: c => `<span class="status ${MF_ST[c.status][1]}">${MF_ST[c.status][0]}</span>${c.status === 'active' && !c.dealerPaid ? '<div class="small muted">dealer belum dibayar</div>' : ''}` },
    { h: '', cls: 'right', f: c => !w ? '' : c.status === 'active' ? `${!c.dealerPaid ? `<button class="btn sm" data-mf-dealer="${c.id}">Bayar dealer</button> ` : ''}<button class="btn sm" data-mf-pay="${c.id}">Terima angsuran</button> <button class="btn sm" data-mf-payoff="${c.id}">Pelunasan</button> <button class="btn sm ghost" data-mf-repo="${c.id}">Tarik unit</button>` : c.status === 'repossessed' && !c.repo?.sold ? `<button class="btn sm" data-mf-sell="${c.id}">Jual agunan</button>` : '' }], C.slice().sort((a, b) => b.date.localeCompare(a.date)), { empty: 'Belum ada kontrak pembiayaan.' });
}
function openMfNew() {
  const cash = firstBank();
  const m = openModal({ title: 'Kontrak pembiayaan konsumen', size: 'lg', body: `<form data-mff class="grid g3" onsubmit="return false">${field('Konsumen', `<input class="input" name="customer" list="mf-cust"><datalist id="mf-cust">${DB.customers.map(c => `<option value="${esc(c.name)}">`).join('')}</datalist>`)}${field('Tanggal kontrak', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Dealer', `<select class="input" name="dealer">${options(DB.vendors, '', { blank: '—' })}</select>`)}
    ${field('Objek pembiayaan', '<input class="input" name="asset" placeholder="mis. Honda Vario 125 2026, Nopol B 1234 XYZ">', 'span2')}${field('No. BPKB', '<input class="input" name="bpkbNo">')}
    ${field('Harga OTR', '<input class="input num" type="number" name="otr">')}${field('Uang muka (DP)', '<input class="input num" type="number" name="dp">')}${field('Tenor (bulan)', '<input class="input num" type="number" name="tenor" value="24">')}
    ${field('Bunga flat (% per tahun)', '<input class="input num" type="number" step="0.01" name="flat" value="12">')}${field('Biaya administrasi dari konsumen', '<input class="input num" type="number" name="adminFee" value="0">')}${field('Komisi dealer / biaya transaksi', '<input class="input num" type="number" name="dealerCost" value="0">')}
    ${field('Kas/bank', `<select class="input" name="cash">${acctOptions(cash, a => a.type === 'bank', null)}</select>`)}</form><div class="card" data-mf-info></div>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan kontrak</button>' });
  const f = $('[data-mff]', m.el), read = () => mfBuild({ otr: num(f.otr.value), dp: num(f.dp.value), tenor: num(f.tenor.value) || 1, flat: num(f.flat.value), adminFee: num(f.adminFee.value), dealerCost: num(f.dealerCost.value), date: f.date.value });
  const info = () => { if (!(num(f.otr.value) > num(f.dp.value)) || !(num(f.tenor.value) > 0)) return; const c = read(); $('[data-mf-info]', m.el).innerHTML = `Pokok dibiayai <b>${money(c.financed)}</b> (DP ${num(f.otr.value) ? (num(f.dp.value) / num(f.otr.value) * 100).toFixed(1) : 0}%) · angsuran <b>${money(c.inst)}</b> × ${c.tenor} · total ${money(c.inst * c.tenor)} · investasi neto ${money(c.ni)} · suku bunga efektif <b>${c.eirYear}% p.a.</b>`; };
  f.addEventListener('input', info);
  $('[data-ok]', m.el).onclick = async () => {
    if (!f.customer.value.trim() || !f.asset.value.trim() || !(num(f.otr.value) > num(f.dp.value)) || !(num(f.tenor.value) >= 1)) return toast('Isi konsumen, objek, OTR > DP, dan tenor', 'err');
    const d = f.date.value; if (!await closeGuard([d])) return;
    const c = { ...read(), id: uid(), number: `PK-${d.slice(0, 4)}-${String(DB.finContracts.length + 1).padStart(5, '0')}`, customer: f.customer.value.trim(), asset: f.asset.value.trim(), dealerId: f.dealer.value, dealer: byId('vendors', f.dealer.value)?.name || '', bpkbNo: f.bpkbNo.value.trim() };
    c.bpkb = { no: c.bpkbNo, status: c.bpkbNo ? 'vault' : 'pending' };
    try { await commitBatch(mfOpenOps(c, f.cash.value), 'Kontrak pembiayaan'); m.close(); toast('Kontrak ' + c.number + ' dibuat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openMfDetail(id) {
  const c = byId('finContracts', id);
  openModal({ title: `${c.number} — ${c.customer}`, size: 'lg', body: `<p>${esc(c.asset)} · OTR ${money(c.otr)} · DP ${money(c.dp)} · pokok ${money(c.financed)} · biaya transaksi ${money(c.dealerCost)} · administrasi ${money(c.adminFee)} · investasi neto <b>${money(c.ni)}</b> · bunga flat ${c.flat}% = efektif <b>${c.eirYear}%</b> p.a. (${(c.eir * 100).toFixed(4)}%/bln)</p>
    <table class="table compact"><thead><tr><th>Ke</th><th>Jatuh tempo</th><th class="num">Angsuran</th><th class="num">Bunga efektif</th><th class="num">Pokok</th><th class="num">Sisa</th><th>Status</th></tr></thead><tbody>${c.schedule.map(s => `<tr><td>${s.n}</td><td>${fmtDate(s.due)}</td><td class="num">${money(s.inst)}</td><td class="num">${money(s.int)}</td><td class="num">${money(s.prin)}</td><td class="num">${money(s.bal)}</td><td>${s.n <= c.paid ? '✓ dibayar' : s.due < todayISO() && c.status === 'active' ? '<span class="neg">menunggak</span>' : ''}</td></tr>`).join('')}</tbody></table>
    ${c.payments.length ? `<h4>Pembayaran</h4><table class="table compact"><tbody>${c.payments.map(p => `<tr><td>${fmtDate(p.date)}</td><td>angsuran ${p.from}${p.to > p.from ? '–' + p.to : ''}</td><td class="num">${money(p.amount)}</td><td class="num">${p.penalty ? 'denda ' + money(p.penalty) : ''}</td></tr>`).join('')}</tbody></table>` : ''}`, footer: '<button class="btn" data-close>Tutup</button>' });
}
function openMfPay(id) {
  const c = byId('finContracts', id), cfg = mfCfg(), left = c.tenor - c.paid;
  const m = openModal({ title: 'Terima angsuran ' + c.number, body: `<form data-mfp class="grid g2" onsubmit="return false">${field('Tanggal bayar', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Jumlah angsuran', `<input class="input num" type="number" min="1" max="${left}" name="k" value="1">`)}${field('Kas/bank', `<select class="input" name="cash">${acctOptions(firstBank(), a => a.type === 'bank', null)}</select>`)}<label class="check"><input type="checkbox" name="waive"> Hapuskan denda</label></form><p data-mf-calc></p>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Terima</button>' });
  const f = $('[data-mfp]', m.el), calc = () => { const P = mfPayCalc(c, Math.min(left, Math.max(1, num(f.k.value))), f.date.value, cfg); $('[data-mf-calc]', m.el).innerHTML = `Angsuran ${money(P.inst)} + denda ${money(f.waive.checked ? 0 : P.pen)} = <b>${money(P.inst + (f.waive.checked ? 0 : P.pen))}</b>`; };
  f.addEventListener('input', calc); f.addEventListener('change', calc); calc();
  $('[data-ok]', m.el).onclick = async () => { const d = f.date.value; if (!await closeGuard([d])) return; try { await commitBatch(mfPayOps(c, { k: Math.min(left, Math.max(1, Math.round(num(f.k.value)))), date: d, waive: f.waive.checked }, f.cash.value, cfg), 'Angsuran pembiayaan'); m.close(); toast('Angsuran diterima'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}

CLICK_EXT.push(
  ['[data-pn-new]', (x, e, { W }) => W(openPawnNew)],
  ['[data-pn-print]', x => pawnPrint(byId('pawnLoans', x.dataset.pnPrint))],
  ['[data-pn-cfg]', (x, e, { A }) => A(async () => { const c = pawnCfg(), v = await promptDialog('Harga emas 24K per gram (harga pedoman hari ini):', { title: 'Pengaturan gadai', type: 'number', value: String(c.goldPrice) }); if (v == null || !(num(v) > 0)) return;
    const r = await promptDialog('Tarif sewa modal (% per 15 hari):', { title: 'Pengaturan gadai', type: 'number', value: String(c.rate) }); if (r == null) return;
    try { await saveCompany({ ...DB.company, pawn: { ...(DB.company.pawn || {}), goldPrice: num(v), rate: num(r) || c.rate } }); toast('Pengaturan disimpan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-pn-redeem]', (x, e, { W }) => W(async () => { const p = byId('pawnLoans', x.dataset.pnRedeem), d = todayISO(), fee = pawnFee(p, d); if (!await confirmDialog(`Tebus ${p.number}: pokok ${money(p.principal)} + sewa modal ${money(fee)} (${pawnPeriods(p.since || p.date, d)} × 15 hari) = ${money(num(p.principal) + fee)}?`)) return; if (!await closeGuard([d])) return;
    try { await commitBatch(pawnRedeemOps(p, d, firstBank()), 'Tebus gadai'); toast('Barang jaminan ditebus'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-pn-extend]', (x, e, { W }) => W(async () => { const p = byId('pawnLoans', x.dataset.pnExtend), d = todayISO(), v = await promptDialog(`Perpanjang ${p.number}: sewa modal ${money(pawnFee(p, d))} + administrasi. Cicilan pokok (boleh 0):`, { title: 'Perpanjangan gadai', type: 'number', value: '0' }); if (v == null) return; if (!await closeGuard([d])) return;
    try { await commitBatch(pawnExtendOps(p, { date: d, pay: num(v) }, firstBank()), 'Perpanjangan gadai'); toast('Gadai diperpanjang'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-pn-auction]', (x, e, { W }) => W(async () => { const p = byId('pawnLoans', x.dataset.pnAuction), d = todayISO(), v = await promptDialog(`Hasil lelang kotor ${p.number} (taksiran ${money(p.appraisal)}):`, { title: 'Lelang barang jaminan', type: 'number', value: String(p.appraisal) }); if (v == null || !(num(v) > 0)) return;
    const C = pawnAuctionCalc(p, { date: d, proceeds: num(v) }); if (!await confirmDialog(`Bersih ${money(C.net)} → pokok ${money(C.toP)}, sewa modal ${money(C.toFee)}, kelebihan untuk nasabah ${money(C.surplus)}${C.loss ? `, kerugian ${money(C.loss)}` : ''}. Bukukan?`)) return; if (!await closeGuard([d])) return;
    try { await commitBatch(pawnAuctionOps(p, { date: d, proceeds: num(v) }, firstBank()), 'Lelang gadai'); toast('Lelang dicatat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-pn-surplus]', (x, e, { W }) => W(async () => { const p = byId('pawnLoans', x.dataset.pnSurplus), d = todayISO(); if (!await confirmDialog(`Bayar uang kelebihan lelang ${money(num(p.auction.surplus) - num(p.auction.surplusPaid))} kepada ${p.customer}?`)) return; if (!await closeGuard([d])) return;
    try { await commitBatch(pawnSurplusPayOps(p, d, firstBank()), 'Kelebihan lelang'); toast('Dibayar'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-mf-new]', (x, e, { W }) => W(openMfNew)],
  ['[data-mf-open]', (x, e) => { e.preventDefault(); openMfDetail(x.dataset.mfOpen); }],
  ['[data-mf-pay]', (x, e, { W }) => W(() => openMfPay(x.dataset.mfPay))],
  ['[data-mf-dealer]', (x, e, { W }) => W(async () => { const c = byId('finContracts', x.dataset.mfDealer), d = todayISO(); if (!await confirmDialog(`Bayar ${money(c.financed)} ke dealer ${c.dealer || ''}?`)) return; if (!await closeGuard([d])) return;
    try { await commitBatch(mfDealerPayOps(c, d, firstBank()), 'Bayar dealer'); toast('Dealer dibayar'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-mf-accrue]', (x, e, { W }) => W(async () => { const T = todayISO(), alloc = numberAllocator(), ops = DB.finContracts.flatMap(c => mfAccrueOps(c, T, mfCfg(), alloc)); if (!ops.length) return toast('Tidak ada yang perlu diakru');
    if (!await closeGuard(ops.filter(o => o.coll === 'journals').map(o => o.data.date))) return; try { await commitBatch(ops, 'Akru pendapatan pembiayaan'); toast(`${ops.filter(o => o.coll === 'journals').length} jurnal pendapatan`); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-mf-ecl]', (x, e, { W }) => W(async () => { const T = todayISO(), E = mfEclCalc(T); if (!E.adj) return toast('Cadangan sudah sesuai'); if (!await confirmDialog(`Cadangan dibutuhkan ${money(E.need)}, tercatat ${money(E.have)}. ${E.adj > 0 ? 'Tambah' : 'Pulihkan'} ${money(Math.abs(E.adj))}?`)) return; if (!await closeGuard([T])) return;
    try { await commitBatch(mfEclOps(T), 'Cadangan pembiayaan'); toast('Cadangan dibukukan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-mf-payoff]', (x, e, { W }) => W(async () => { const c = byId('finContracts', x.dataset.mfPayoff), d = todayISO(), P = mfPayoffCalc(c, d); if (!await confirmDialog(`Pelunasan ${c.number}: nilai tercatat ${money(P.carry)} + bunga berjalan ${money(P.broken)} + penalti ${money(P.fee)} = ${money(P.total)}. Terima?`)) return; if (!await closeGuard([d])) return;
    try { await commitBatch(mfPayoffOps(c, d, firstBank()), 'Pelunasan dipercepat'); toast('Kontrak lunas, BPKB siap diserahkan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-mf-repo]', (x, e, { W }) => W(async () => { const c = byId('finContracts', x.dataset.mfRepo), v = await promptDialog(`Nilai wajar unit ${c.asset} dikurangi biaya jual (nilai tercatat ${money(mfCarrying(c))}):`, { title: 'Tarik unit', type: 'number' }); if (v == null || !(num(v) > 0)) return; const d = todayISO(); if (!await closeGuard([d])) return;
    try { await commitBatch(mfRepoOps(c, { date: d, fv: num(v) }), 'Tarik unit'); toast('Unit ditarik'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-mf-sell]', (x, e, { W }) => W(async () => { const c = byId('finContracts', x.dataset.mfSell), v = await promptDialog(`Hasil penjualan agunan ${c.asset}:`, { title: 'Jual agunan', type: 'number', value: String(c.repo.fv) }); if (v == null || !(num(v) > 0)) return; const d = todayISO(); if (!await closeGuard([d])) return;
    try { await commitBatch(mfRepoSellOps(c, { date: d, proceeds: num(v) }, firstBank()), 'Jual agunan'); toast('Penjualan agunan dicatat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-mf-cfg]', (x, e, { A }) => A(async () => { const c = mfCfg(), v = await promptDialog('Denda keterlambatan (% angsuran per hari):', { title: 'Pengaturan pembiayaan', type: 'number', value: String(c.penalty) }); if (v == null) return;
    const ef = await promptDialog('Penalti pelunasan dipercepat (% sisa pokok):', { title: 'Pengaturan pembiayaan', type: 'number', value: String(c.earlyFee) }); if (ef == null) return;
    const ecl = await promptDialog('Tarif cadangan kol. 1–5 (%), pisahkan koma:', { title: 'Pengaturan pembiayaan', value: [1, 2, 3, 4, 5].map(k => c.ecl[k]).join(', ') }); if (ecl == null) return;
    const E = ecl.split(',').map(s => num(s.trim())); try { await saveCompany({ ...DB.company, mfin: { ...(DB.company.mfin || {}), penalty: num(v), earlyFee: num(ef), ecl: E.length === 5 ? Object.fromEntries(E.map((r, i) => [i + 1, r])) : c.ecl } }); toast('Pengaturan disimpan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
);
document.addEventListener('change', async e => {
  const s = e.target.closest?.('[data-mf-bpkb]'); if (!s) return;
  const c = byId('finContracts', s.dataset.mfBpkb); if (!c) return;
  let to = ''; if (['released', 'borrowed'].includes(s.value)) { to = await promptDialog('Diserahkan/dipinjamkan kepada:', { title: 'BPKB ' + c.number, value: s.value === 'released' ? c.customer : '' }); if (to == null) { refresh(); return; } }
  if (s.value === 'released' && c.status === 'active') { toast('BPKB hanya diserahkan setelah kontrak lunas', 'err'); refresh(); return; }
  try { await commitBatch([{ coll: 'finContracts', data: { ...c, bpkb: { ...c.bpkb, status: s.value, date: todayISO(), to } } }], 'BPKB'); toast('Status BPKB diperbarui'); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
});
