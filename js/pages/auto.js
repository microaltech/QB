/* =========================================================
   Batch CA — Dealer kendaraan & bengkel resmi (garansi ATPM)
   1. Dealer: unit per nomor rangka/mesin, pembelian dari ATPM dengan PPnBM yang tidak dapat dikreditkan masuk ke harga
      perolehan unit, tanda jadi (liabilitas), penjualan off-the-road + BBN/STNK/BPKB sebagai titipan (bukan pendapatan),
      HPP per unit, penjualan kredit melalui leasing (pokok dibiayai menjadi piutang leasing), pencairan leasing dengan
      refund/insentif dan potongan, pengurusan BBN dengan selisih biaya, status STNK/BPKB
   2. Bengkel resmi: klaim garansi, kampanye/recall, PDI dan kupon servis gratis ke ATPM — jasa (FRT × tarif) dan suku
      cadang (harga klaim), suku cadang keluar dari stok, validasi masa garansi (bulan & km), persetujuan/penolakan
      sebagian, penyelesaian dengan nota kredit ATPM atau transfer, kartu servis per nomor rangka
   ========================================================= */
Object.assign(IND_MODS, {
  dealer: ['Dealer kendaraan', 'Unit per nomor rangka, PPnBM dalam harga perolehan, tanda jadi, penjualan on-the-road dengan BBN titipan, leasing & refund, pengurusan STNK/BPKB.', '#/dealer'],
  atpm: ['Bengkel resmi (klaim ATPM)', 'Klaim garansi, kampanye/recall, PDI & kupon servis gratis ke ATPM, masa garansi, persetujuan/penolakan, nota kredit ATPM, kartu servis per kendaraan.', '#/warranty'],
});
Object.assign(IND_ACCTS, {
  dealer: [['1-1210', 'Persediaan Kendaraan (per Nomor Rangka)', 'inventory', 'vh_stock'], ['1-1211', 'Piutang Pencairan Leasing', 'oca', 'vh_lease_ar'], ['2-2110', 'Titipan BBN/STNK/BPKB Pelanggan', 'ocl', 'vh_bbn'], ['2-2111', 'Tanda Jadi Pembelian Kendaraan', 'ocl', 'vh_dp'],
    ['4-4010', 'Penjualan Kendaraan', 'income', 'vh_sales'], ['4-4011', 'Pendapatan Refund/Insentif Leasing', 'income', 'vh_lease_inc'], ['4-4012', 'Selisih Biaya Pengurusan BBN', 'income', 'vh_bbn_margin'], ['5-5010', 'Harga Pokok Penjualan Kendaraan', 'cogs', 'vh_cogs'], ['6-6010', 'Potongan & Biaya Leasing', 'expense', 'vh_lease_cost']],
  atpm: [['1-1212', 'Piutang Klaim Garansi ATPM', 'oca', 'wr_rec'], ['4-4013', 'Pendapatan Klaim Garansi & Kampanye', 'income', 'wr_income'], ['5-5011', 'HPP Suku Cadang Klaim Garansi', 'cogs', 'wr_cogs'], ['6-6011', 'Klaim Garansi Ditolak ATPM', 'expense', 'wr_reject']],
});
const caA = k => sysAcct(k)?.id || '';
const caJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });

/* ---------- Dealer ---------- */
const VH_ST = { stock: ['Stok', 'draft'], booked: ['Dipesan', 'partial'], sold: ['Terjual', 'paid'] };
const VH_BBN = { none: 'Belum diurus', process: 'Proses Samsat', stnk: 'STNK terbit', bpkb: 'BPKB diserahkan' };
const vhCost = u => round2(num(u.dpp) + num(u.ppnbm) + num(u.other));
const vhDpBal = u => round2(sum(DB.journals.filter(j => j.vhUnitId === u.id), j => sum(j.lines.filter(l => l.acct === caA('vh_dp')), l => num(l.credit) - num(l.debit))) - sum(DB.payments.filter(p => p.vhUnitId === u.id && p.depositAcct === caA('vh_dp')), p => num(p.amount)));
const vhLeaseOpen = u => u.leasing ? round2(num(u.leasing.financed) - num(u.leasing.received)) : 0;
const vhLabel = u => `${u.model}${u.variant ? ' ' + u.variant : ''}${u.color ? ' · ' + u.color : ''}`;
function vhReceiveOps(d, { vendorId, date, taxRate = num(DB.company.taxRate) }, alloc = numberAllocator()) {
  if (!d.model || !d.vin || !d.engine) throw new Error('Isi tipe, nomor rangka, dan nomor mesin');
  if (!vendorId) throw new Error('Pilih ATPM / main dealer');
  if (!(num(d.dpp) > 0)) throw new Error('Isi harga beli (DPP)');
  const vin = d.vin.toUpperCase().replace(/\s/g, ''); if (DB.vhUnits.some(u => u.vin === vin)) throw new Error(`Nomor rangka ${vin} sudah terdaftar`);
  const u = { id: uid(), status: 'stock', bbnStatus: 'none', ...d, vin, engine: d.engine.toUpperCase(), dpp: num(d.dpp), ppnbm: num(d.ppnbm), other: num(d.other), offPrice: num(d.offPrice), received: date, vendorId };
  const desc = `${vhLabel(u)} · rangka ${u.vin} · mesin ${u.engine}`;
  const bill = { id: uid(), number: d.refNo || `${alloc('bill')}`, date, dueDate: addDays(date, 30), vendorId, refNo: d.refNo || '', taxRate, currency: HOME_CUR, fxRate: 1, vhUnitId: u.id, memo: desc, created: new Date().toISOString(),
    lines: [{ itemId: '', acct: caA('vh_stock'), desc, qty: 1, rate: u.dpp, taxable: taxRate > 0 }, ...(u.ppnbm ? [{ itemId: '', acct: caA('vh_stock'), desc: 'PPnBM (tidak dapat dikreditkan)', qty: 1, rate: u.ppnbm, taxable: false }] : []), ...(u.other ? [{ itemId: '', acct: caA('vh_stock'), desc: 'Ongkos kirim / aksesori standar', qty: 1, rate: u.other, taxable: taxRate > 0 }] : [])] };
  u.billId = bill.id;
  return [{ coll: 'bills', data: bill }, { coll: 'vhUnits', data: u }];
}
function vhBookOps(u, { date, customerId, amount, bank }, alloc = numberAllocator()) {
  if (u.status === 'sold') throw new Error('Unit sudah terjual');
  if (u.status === 'booked' && u.customerId !== customerId) throw new Error(`Unit sudah dipesan ${partyName('customers', u.customerId)}`);
  if (!customerId) throw new Error('Pilih pembeli'); const a = round2(num(amount)); if (!(a > 0)) throw new Error('Isi tanda jadi');
  const j = caJ(date, `Tanda jadi ${vhLabel(u)} rangka ${u.vin} — ${partyName('customers', customerId)}`, [{ acct: bank, debit: a }, { acct: caA('vh_dp'), credit: a, partyId: customerId }], { vhUnitId: u.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'vhUnits', data: { ...u, status: 'booked', customerId, bookedOn: u.bookedOn || date } }];
}
function vhSaleOps(u, { date, customerId, price, discount = 0, bbn = 0, leasingId = '', financed = 0, refundPct = 0, taxRate = num(DB.company.taxRate) }, alloc = numberAllocator()) {
  if (u.status === 'sold') throw new Error('Unit sudah terjual');
  const cu = customerId || u.customerId; if (!cu) throw new Error('Pilih pembeli');
  if (u.status === 'booked' && u.customerId !== cu) throw new Error(`Unit sudah dipesan ${partyName('customers', u.customerId)}`);
  const p = round2(num(price)), disc = round2(num(discount)), b = round2(num(bbn)), fin = round2(num(financed)); if (!(p > 0)) throw new Error('Isi harga off-the-road (DPP)');
  if (disc < 0 || disc >= p) throw new Error('Diskon tidak wajar');
  const lines = [{ itemId: '', desc: `${vhLabel(u)} · rangka ${u.vin} · mesin ${u.engine}${u.year ? ' · ' + u.year : ''}`, qty: 1, rate: p, taxable: taxRate > 0, incAcct: caA('vh_sales') }, ...(disc ? [{ itemId: '', desc: 'Diskon / subsidi dealer', qty: 1, rate: -disc, taxable: taxRate > 0, incAcct: caA('vh_sales') }] : []), ...(b ? [{ itemId: '', desc: 'Biaya BBN-KB, STNK, TNKB & BPKB (titipan)', qty: 1, rate: b, taxable: false, incAcct: caA('vh_bbn') }] : [])];
  const inv = ind3Inv(cu, date, lines, { taxRate, vhUnitId: u.id, memo: `Penjualan ${vhLabel(u)} rangka ${u.vin}${leasingId ? ' · leasing ' + partyName('customers', leasingId) : ''}` }, alloc), T = salesTotals(inv);
  const dp = Math.min(vhDpBal(u), T.total); if (fin < 0 || fin > T.total - dp + 0.004) throw new Error(`Pokok dibiayai leasing maksimal ${money(T.total - dp)}`);
  if (fin > 0 && !leasingId) throw new Error('Pilih perusahaan leasing');
  const ops = [{ coll: 'invoices', data: inv }, { coll: 'journals', data: caJ(date, `HPP ${vhLabel(u)} rangka ${u.vin}`, [{ acct: caA('vh_cogs'), debit: vhCost(u) }, { acct: caA('vh_stock'), credit: vhCost(u) }], { vhUnitId: u.id }, alloc) }];
  const pay = (amount, acct, method, memo) => ({ coll: 'payments', data: { id: uid(), number: alloc('payment'), date, customerId: cu, amount: round2(amount), method, depositAcct: acct, currency: HOME_CUR, fxRate: 1, applied: [{ docId: inv.id, amount: round2(amount) }], memo, vhUnitId: u.id, created: new Date().toISOString() } });
  if (dp > 0) ops.push(pay(dp, caA('vh_dp'), 'Tanda jadi', `Pemakaian tanda jadi rangka ${u.vin}`));
  if (fin > 0) ops.push(pay(fin, caA('vh_lease_ar'), 'Pembiayaan leasing', `Pokok dibiayai ${partyName('customers', leasingId)} — rangka ${u.vin}`));
  ops.push({ coll: 'vhUnits', data: { ...u, status: 'sold', customerId: cu, soldOn: date, invoiceId: inv.id, price: p, discount: disc, bbn: b, leasing: fin > 0 ? { customerId: leasingId, financed: fin, refundPct: num(refundPct), received: 0 } : null } });
  return ops;
}
function vhLeaseCashOps(u, { date, refund = 0, cut = 0, bank }, alloc = numberAllocator()) {
  const open = vhLeaseOpen(u); if (!(open > 0)) throw new Error('Tidak ada pencairan leasing terbuka');
  const r = round2(num(refund)), c = round2(num(cut)), cash = round2(open + r - c); if (r < 0 || c < 0 || cash <= 0) throw new Error('Refund / potongan tidak wajar');
  const lp = u.leasing.customerId, j = caJ(date, `Pencairan leasing ${partyName('customers', lp)} — rangka ${u.vin}`, [{ acct: bank, debit: cash }, { acct: caA('vh_lease_cost'), debit: c, partyId: lp }, { acct: caA('vh_lease_ar'), credit: open, partyId: lp }, { acct: caA('vh_lease_inc'), credit: r, partyId: lp }], { vhUnitId: u.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'vhUnits', data: { ...u, leasing: { ...u.leasing, received: round2(num(u.leasing.received) + open), refund: r, cut: c, paidOn: date } } }];
}
function vhBbnOps(u, { date, cost, bank, ref = '' }, alloc = numberAllocator()) {
  if (u.status !== 'sold' || !num(u.bbn)) throw new Error('Unit belum dijual dengan titipan BBN');
  if (u.bbnPaid) throw new Error('Biaya BBN unit ini sudah dibayar');
  const c = round2(num(cost)); if (!(c > 0)) throw new Error('Isi biaya BBN aktual');
  const diff = round2(num(u.bbn) - c), lines = [{ acct: caA('vh_bbn'), debit: num(u.bbn), partyId: u.customerId }, { acct: bank, credit: c }];
  if (diff) lines.push(diff > 0 ? { acct: caA('vh_bbn_margin'), credit: diff } : { acct: caA('vh_bbn_margin'), debit: -diff });
  const j = caJ(date, `Pengurusan BBN/STNK rangka ${u.vin}${ref ? ' · ' + ref : ''}`, lines, { vhUnitId: u.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'vhUnits', data: { ...u, bbnPaid: c, bbnStatus: u.bbnStatus === 'none' ? 'process' : u.bbnStatus, bbnRef: ref } }];
}
function vhStats(from, to) {
  const U = DB.vhUnits, sold = U.filter(u => u.soldOn && u.soldOn >= from && u.soldOn <= to);
  const gp = sum(sold, u => num(u.price) - num(u.discount) - vhCost(u));
  return { stock: U.filter(u => u.status !== 'sold').length, stockVal: round2(sum(U.filter(u => u.status !== 'sold'), vhCost)), sold: sold.length, gp: round2(gp), lease: sold.filter(u => u.leasing).length,
    aged: U.filter(u => u.status !== 'sold' && daysBetween(u.received, todayISO()) > 90).length, bbnOpen: U.filter(u => u.status === 'sold' && u.bbn && u.bbnStatus !== 'bpkb').length, leaseOpen: round2(sum(U, vhLeaseOpen)) };
}

/* ---------- Bengkel resmi / klaim ATPM ---------- */
const WR_TYPE = { warranty: 'Garansi', campaign: 'Kampanye / recall', pdi: 'PDI', ksg: 'Kupon servis gratis' };
const WR_ST = { submitted: ['Diajukan', 'sent'], approved: ['Disetujui', 'partial'], settled: ['Selesai', 'paid'], rejected: ['Ditolak', 'overdue'] };
const WR_DEF = { laborRate: 150000, months: 36, km: 100000, partsMarkup: 0 };
const wrCfg = () => ({ ...WR_DEF, ...(DB.company.atpm || {}) });
/* Masa garansi: dari tanggal penyerahan unit (penjualan dealer bila ada) */
function wrCheck(vin, { date, km, type, delivered }, cfg = wrCfg()) {
  const u = DB.vhUnits.find(x => x.vin === vin), dl = delivered || u?.soldOn || '';
  if (type !== 'warranty') return { ok: true, dl };
  if (!dl) throw new Error('Isi tanggal penyerahan kendaraan untuk klaim garansi');
  const end = addMonths(dl, num(cfg.months)).slice(0, 7) + dl.slice(7);
  if (date > end) throw new Error(`Masa garansi berakhir ${fmtDate(end)} (${cfg.months} bulan)`);
  if (num(km) > num(cfg.km)) throw new Error(`Kilometer ${_nf.format(num(km))} melebihi batas garansi ${_nf.format(cfg.km)} km`);
  return { ok: true, dl, end };
}
function wrClaimOps(d, { vendorId, warehouseId = defaultWh()?.id }, alloc = numberAllocator(), cfg = wrCfg()) {
  const vin = String(d.vin || '').toUpperCase().replace(/\s/g, ''); if (!vin || !d.date) throw new Error('Isi nomor rangka dan tanggal');
  if (!vendorId) throw new Error('Pilih ATPM');
  const chk = wrCheck(vin, d, cfg), parts = (d.parts || []).filter(p => p.itemId && num(p.qty) > 0), frt = num(d.frt);
  if (!parts.length && !(frt > 0)) throw new Error('Isi jam kerja (FRT) atau suku cadang');
  if (d.type === 'ksg' && parts.length) throw new Error('Kupon servis gratis hanya menagih jasa — suku cadang ditagih ke pelanggan');
  for (const p of parts) { const on = qtyOnHand(getItem(p.itemId)); if (num(p.qty) > on) throw new Error(`Stok ${getItem(p.itemId)?.name} hanya ${on}`); }
  const pl = parts.map(p => { const it = getItem(p.itemId) || {}; return { itemId: p.itemId, qty: num(p.qty), cost: round2(num(it.cost)), claim: round2(num(p.claimPrice || it.price) * (1 + num(cfg.partsMarkup) / 100)) }; });
  const labor = Math.round(frt * num(d.laborRate || cfg.laborRate)), partsVal = round2(sum(pl, p => p.qty * p.claim)), partsCost = round2(sum(pl, p => p.qty * p.cost)), total = round2(labor + partsVal);
  const c = { id: uid(), number: `CLM-${d.date.slice(0, 4)}-${String(DB.wrClaims.length + 1).padStart(4, '0')}`, status: 'submitted', vendorId, ...d, vin, delivered: chk.dl, frt, labor, parts: pl, partsVal, partsCost, total, km: num(d.km) };
  const ops = [];
  if (pl.length) { const adj = { id: uid(), number: alloc('stockAdjustment'), date: d.date, warehouseId, acct: caA('wr_cogs'), memo: `Suku cadang klaim ${c.number} — rangka ${vin}`, wrClaimId: c.id, lines: pl.map(p => ({ itemId: p.itemId, counted: '', diff: -p.qty, cost: p.cost })), created: new Date().toISOString() }; ops.push({ coll: 'stockAdjustments', data: adj }); c.adjId = adj.id; }
  const j = caJ(d.date, `Klaim ${WR_TYPE[c.type]} ${c.number} ke ${partyName('vendors', vendorId)} — rangka ${vin}`, [{ acct: caA('wr_rec'), debit: total, partyId: vendorId }, { acct: caA('wr_income'), credit: total }], { wrClaimId: c.id }, alloc);
  c.journalId = j.id; ops.push({ coll: 'journals', data: j }, { coll: 'wrClaims', data: c });
  return ops;
}
const wrOpen = c => round2(num(c.total) - num(c.rejected) - sum(c.settled || [], s => num(s.amount)));
function wrDecideOps(c, { date, approved, reason = '' }, alloc = numberAllocator()) {
  if (c.status !== 'submitted') throw new Error('Klaim sudah diputuskan');
  const a = round2(num(approved)); if (!(a >= 0) || a > num(c.total) + 0.004) throw new Error(`Nilai disetujui maksimal ${money(c.total)}`);
  const rej = round2(num(c.total) - a), ops = [];
  if (rej > 0) ops.push({ coll: 'journals', data: caJ(date, `Klaim ${c.number} ditolak ATPM${a ? ' sebagian' : ''}${reason ? ': ' + reason : ''}`, [{ acct: caA('wr_reject'), debit: rej }, { acct: caA('wr_rec'), credit: rej, partyId: c.vendorId }], { wrClaimId: c.id }, alloc) });
  ops.push({ coll: 'wrClaims', data: { ...c, status: a > 0 ? 'approved' : 'rejected', approved: a, rejected: rej, reason, decidedOn: date } });
  return ops;
}
function wrSettleOps(claims, { date, mode, bank, ref = '' }, alloc = numberAllocator()) {
  const C = claims.filter(c => c.status === 'approved' && wrOpen(c) > 0); if (!C.length) throw new Error('Tidak ada klaim disetujui yang belum diselesaikan');
  const vendorId = C[0].vendorId; if (C.some(c => c.vendorId !== vendorId)) throw new Error('Klaim harus dari ATPM yang sama');
  const amt = round2(sum(C, wrOpen)), ops = []; let docId = '';
  if (mode === 'credit') { const vc = { id: uid(), number: alloc('vendorCredit'), date, vendorId, refNo: ref, taxRate: 0, discountPct: 0, currency: HOME_CUR, fxRate: 1, memo: `Nota kredit klaim garansi ${C.map(c => c.number).join(', ')}`, applied: [], created: new Date().toISOString(), lines: C.map(c => ({ itemId: '', acct: caA('wr_rec'), desc: `${c.number} ${WR_TYPE[c.type]} rangka ${c.vin}`, qty: 1, rate: wrOpen(c), taxable: false })) };
    ops.push({ coll: 'vendorCredits', data: vc }); docId = vc.id; }
  else { const j = caJ(date, `Pembayaran klaim garansi ${partyName('vendors', vendorId)}${ref ? ' · ' + ref : ''}`, [{ acct: bank, debit: amt }, { acct: caA('wr_rec'), credit: amt, partyId: vendorId }], {}, alloc); ops.push({ coll: 'journals', data: j }); docId = j.id; }
  for (const c of C) ops.push({ coll: 'wrClaims', data: { ...c, status: 'settled', settled: [...(c.settled || []), { date, amount: wrOpen(c), mode, docId }] } });
  return ops;
}
const wrHistory = vin => DB.wrClaims.filter(c => c.vin === vin).sort((a, b) => a.date.localeCompare(b.date));

/* ---------- Halaman ---------- */
function pageDealer(params) {
  const head = pageHead('Dealer Kendaraan', '', 'Unit per nomor rangka dari ATPM (PPnBM masuk harga perolehan), tanda jadi, penjualan on-the-road dengan BBN sebagai titipan, pembiayaan leasing, dan pengurusan STNK/BPKB.') + indTabs('#/dealer');
  if (!indOn('dealer')) return head + indGate('dealer');
  const w = can('write'), T = todayISO(), st = params.st || 'open', K = vhStats(T.slice(0, 7) + '-01', T);
  const U = DB.vhUnits.filter(u => st === 'all' ? true : st === 'open' ? u.status !== 'sold' : st === 'sold' ? u.status === 'sold' : st === 'bbn' ? u.status === 'sold' && u.bbn && u.bbnStatus !== 'bpkb' : st === 'lease' ? vhLeaseOpen(u) > 0 : true).sort((a, b) => (b.soldOn || b.received).localeCompare(a.soldOn || a.received));
  return head + `<div class="filters">${w ? `<button class="btn primary" data-vh-new>${icon('plus', 16)} Terima unit</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Unit di stok</span><b>${K.stock}</b><small>${money(K.stockVal)}</small></div><div class="kpi ${K.aged ? 'warn' : ''}"><span>Stok &gt; 90 hari</span><b>${K.aged}</b></div><div class="kpi"><span>Terjual bulan ini</span><b>${K.sold}</b><small>${K.lease} via leasing · laba kotor ${money(K.gp)}</small></div>
      <div class="kpi"><span>Pencairan leasing tertunda</span><b>${money(K.leaseOpen)}</b></div><div class="kpi"><span>Titipan BBN</span><b>${money(acctBalance(caA('vh_bbn')))}</b><small>${K.bbnOpen} unit BPKB belum diserahkan</small></div></div>` +
    `<div class="filters" data-filters><select class="input" name="st">${[['open', 'Stok & dipesan'], ['sold', 'Terjual'], ['bbn', 'STNK/BPKB belum selesai'], ['lease', 'Leasing belum cair'], ['all', 'Semua']].map(([k, l]) => `<option value="${k}" ${st === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>` +
    dataTable([{ h: 'Unit', f: u => `<b>${esc(vhLabel(u))}</b>${u.year ? ` <span class="muted">${esc(u.year)}</span>` : ''}<div class="muted small">rangka ${esc(u.vin)} · mesin ${esc(u.engine)}</div>` }, { h: 'Status', f: u => `<span class="pill st-${VH_ST[u.status][1]}">${VH_ST[u.status][0]}</span>${u.status === 'stock' ? `<div class="muted small">${daysBetween(u.received, T)} hari</div>` : ''}` },
      { h: 'Pembeli', f: u => u.customerId ? esc(partyName('customers', u.customerId)) + (u.leasing ? `<div class="muted small">leasing ${esc(partyName('customers', u.leasing.customerId))}</div>` : '') : '' }, { h: 'Harga perolehan', cls: 'num', f: u => `${money(vhCost(u))}${u.ppnbm ? `<div class="muted small">PPnBM ${money(u.ppnbm)}</div>` : ''}` },
      { h: 'Harga jual', cls: 'num', f: u => u.status === 'sold' ? `${money(num(u.price) - num(u.discount))}<div class="muted small">laba kotor ${money(num(u.price) - num(u.discount) - vhCost(u))}</div>` : u.offPrice ? `<span class="muted">${money(u.offPrice)}</span>` : '' },
      { h: 'Tanda jadi', cls: 'num', f: u => u.status === 'booked' ? money(vhDpBal(u)) : '' }, { h: 'STNK/BPKB', f: u => u.status === 'sold' && u.bbn ? `${VH_BBN[u.bbnStatus]}${u.bbnPaid ? '' : '<div class="small neg">biaya belum dibayar</div>'}` : '' },
      { h: '', cls: 'right', f: u => !w ? '' : u.status !== 'sold' ? `<button class="btn sm" data-vh-book="${u.id}">Tanda jadi</button> <button class="btn sm primary" data-vh-sell="${u.id}">Jual</button>` : `${vhLeaseOpen(u) > 0 ? `<button class="btn sm primary" data-vh-lease="${u.id}">Pencairan leasing</button> ` : ''}${u.bbn && !u.bbnPaid ? `<button class="btn sm" data-vh-bbn="${u.id}">Bayar BBN</button> ` : ''}${u.bbn && u.bbnStatus !== 'bpkb' ? `<button class="btn sm ghost" data-vh-doc="${u.id}">Status dokumen</button>` : ''}` }],
      U, { empty: 'Tidak ada unit.' }) +
    `<p class="muted small">PPnBM dipungut ATPM/importir sekali dan tidak dapat dikreditkan, sehingga menjadi bagian harga perolehan unit; dealer menjual dengan PPN atas harga off-the-road. Biaya BBN-KB, STNK, dan BPKB yang ditagih kepada pembeli adalah titipan dan bukan pendapatan; selisih dengan biaya aktual dicatat sebagai selisih pengurusan BBN. Pada penjualan leasing, pokok yang dibiayai menjadi piutang kepada perusahaan leasing sampai dicairkan.</p>`;
}
function pageWarranty(params) {
  const head = pageHead('Bengkel Resmi — Klaim ATPM', '', 'Klaim garansi, kampanye/recall, PDI, dan kupon servis gratis kepada ATPM: jasa (FRT × tarif) dan suku cadang, validasi masa garansi, persetujuan, nota kredit ATPM, kartu servis per kendaraan.') + indTabs('#/warranty');
  if (!indOn('atpm')) return head + indGate('atpm');
  const w = can('write'), C = DB.wrClaims.slice().sort((a, b) => b.date.localeCompare(a.date)), vin = (params.vin || '').toUpperCase(), cfg = wrCfg();
  const appr = C.filter(c => c.status === 'approved' && wrOpen(c) > 0), dec = C.filter(c => c.decidedOn), rate = sum(dec, c => num(c.total)) ? round2(sum(dec, c => num(c.approved)) / sum(dec, c => num(c.total)) * 100) : 0;
  let out = head + `<div class="filters">${w ? `<button class="btn primary" data-wr-new>${icon('plus', 16)} Klaim baru</button>${appr.length ? `<button class="btn" data-wr-settle>Selesaikan klaim disetujui (${appr.length})</button>` : ''}` : ''}${can('admin') ? `<button class="btn" data-wr-cfg>${icon('gear', 16)} Pengaturan</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Klaim diajukan</span><b>${C.filter(c => c.status === 'submitted').length}</b><small>${money(sum(C.filter(c => c.status === 'submitted'), c => c.total))}</small></div><div class="kpi"><span>Disetujui belum dibayar</span><b>${money(sum(appr, wrOpen))}</b></div>
      <div class="kpi"><span>Piutang klaim ATPM</span><b>${money(acctBalance(caA('wr_rec')))}</b></div><div class="kpi ${rate && rate < 90 ? 'warn' : ''}"><span>Tingkat persetujuan</span><b>${_nf.format(rate)}%</b><small>ditolak ${money(acctBalance(caA('wr_reject')))}</small></div></div>` +
    `<div class="filters" data-filters><input class="input" name="vin" placeholder="Kartu servis: nomor rangka" value="${esc(vin)}"></div>`;
  if (vin) { const H = wrHistory(vin), u = DB.vhUnits.find(x => x.vin === vin);
    out += `<div class="card"><b>Kartu servis ${esc(vin)}</b>${u ? ` — ${esc(vhLabel(u))}${u.soldOn ? ` · diserahkan ${fmtDate(u.soldOn)} kepada ${esc(partyName('customers', u.customerId))} · garansi s.d. ${fmtDate(addMonths(u.soldOn, num(cfg.months)).slice(0, 7) + u.soldOn.slice(7))}` : ''}` : ''}` +
      (H.length ? `<ul>${H.map(c => `<li>${fmtDate(c.date)} · ${_nf.format(c.km)} km · ${WR_TYPE[c.type]} ${esc(c.number)}: ${esc(c.complaint || '')} — ${money(c.total)} (${WR_ST[c.status][0]})</li>`).join('')}</ul>` : '<p class="muted">Belum ada riwayat klaim.</p>') + '</div>'; }
  return out + dataTable([{ h: 'Klaim', f: c => `<b>${esc(c.number)}</b><div class="muted small">${fmtDate(c.date)} · ${WR_TYPE[c.type]}</div>` }, { h: 'Kendaraan', f: c => `<a href="#/warranty?vin=${encodeURIComponent(c.vin)}">${esc(c.vin)}</a><div class="muted small">${_nf.format(c.km)} km${c.complaint ? ' · ' + esc(c.complaint) : ''}</div>` },
    { h: 'Jasa', cls: 'num', f: c => `${money(c.labor)}<div class="muted small">${_nf.format(c.frt)} jam FRT</div>` }, { h: 'Suku cadang', cls: 'num', f: c => c.partsVal ? `${money(c.partsVal)}<div class="muted small">HPP ${money(c.partsCost)}</div>` : '' }, { h: 'Nilai klaim', cls: 'num', f: c => money(c.total) },
    { h: 'Status', f: c => `<span class="pill st-${WR_ST[c.status][1]}">${WR_ST[c.status][0]}</span>${c.rejected ? `<div class="small neg">ditolak ${money(c.rejected)}${c.reason ? ' · ' + esc(c.reason) : ''}</div>` : ''}` },
    { h: '', cls: 'right', f: c => w && c.status === 'submitted' ? `<button class="btn sm" data-wr-dec="${c.id}">Keputusan ATPM</button>` : '' }], C, { empty: 'Belum ada klaim.' }) +
    `<p class="muted small">Masa garansi ${cfg.months} bulan / ${_nf.format(cfg.km)} km sejak penyerahan unit. Nilai klaim diakui sebagai piutang kepada ATPM saat diajukan; bagian yang ditolak dibebankan. Suku cadang klaim dikeluarkan dari stok ke HPP suku cadang garansi.</p>`;
}

const caBanks = () => DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
const caModal = (title, body, run) => { const m = openModal({ title, body: `<form data-caf class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-caf]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const caDate = () => field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`);
const caBank = (n = 'bank', l = 'Akun bank') => field(l, `<select class="input" name="${n}">${options(caBanks(), caBanks()[0]?.id, { label: acctLabel })}</select>`);
const caNum = (label, name, val = '', step = 'any') => field(label, `<input class="input num" type="number" step="${step}" name="${name}" value="${val}">`);
const caCust = (name = 'customerId', label = 'Pembeli *', sel = '') => field(label, `<select class="input" name="${name}">${options(DB.customers.filter(c => c.active !== false), sel, { blank: 'Pilih' })}</select>`);
CLICK_EXT.push(
  ['[data-vh-new]', (x, e, { W }) => W(() => caModal('Terima unit dari ATPM', `${caDate()}${field('ATPM / main dealer *', `<select class="input" name="vendorId">${options(DB.vendors.filter(v => v.active !== false), '', { blank: 'Pilih' })}</select>`)}${field('No. faktur pembelian', '<input class="input" name="refNo">')}
      ${field('Tipe / model *', '<input class="input" name="model">')}${field('Varian', '<input class="input" name="variant">')}${field('Warna', '<input class="input" name="color">')}${field('Nomor rangka *', '<input class="input" name="vin">')}${field('Nomor mesin *', '<input class="input" name="engine">')}${field('Tahun', `<input class="input" name="year" value="${todayISO().slice(0, 4)}">`)}
      ${caNum('Harga beli (DPP) *', 'dpp')}${caNum('PPnBM', 'ppnbm')}${caNum('Ongkos kirim / lainnya (DPP)', 'other')}${caNum('Harga jual off-the-road (rencana)', 'offPrice')}${caNum('PPN (%)', 'tax', num(DB.company.taxRate))}`,
    f => [vhReceiveOps({ model: f.model.value.trim(), variant: f.variant.value.trim(), color: f.color.value.trim(), vin: f.vin.value.trim(), engine: f.engine.value.trim(), year: f.year.value.trim(), dpp: f.dpp.value, ppnbm: f.ppnbm.value, other: f.other.value, offPrice: f.offPrice.value, refNo: f.refNo.value.trim() }, { vendorId: f.vendorId.value, date: f.date.value, taxRate: num(f.tax.value) }), 'Unit kendaraan', 'Unit diterima', f.date.value]))],
  ['[data-vh-book]', (x, e, { W }) => W(() => { const u = byId('vhUnits', x.dataset.vhBook); caModal(`Tanda jadi — ${vhLabel(u)} ${u.vin}`, `${caDate()}${caCust('customerId', 'Pembeli *', u.customerId || '')}${caNum('Tanda jadi *', 'amount')}${caBank()}`,
    f => [vhBookOps(u, { date: f.date.value, customerId: f.customerId.value, amount: f.amount.value, bank: f.bank.value }), 'Tanda jadi', 'Tanda jadi diterima', f.date.value]); })],
  ['[data-vh-sell]', (x, e, { W }) => W(() => { const u = byId('vhUnits', x.dataset.vhSell), dp = vhDpBal(u);
    const m = caModal(`Jual — ${vhLabel(u)} ${u.vin}`, `${caDate()}${caCust('customerId', 'Pembeli *', u.customerId || '')}${caNum('Harga off-the-road (DPP) *', 'price', u.offPrice || '')}${caNum('Diskon / subsidi (DPP)', 'discount')}${caNum('Biaya BBN/STNK/BPKB (titipan)', 'bbn')}${caNum('PPN (%)', 'tax', num(DB.company.taxRate))}
      ${field('Perusahaan leasing', `<select class="input" name="leasingId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Tunai (tanpa leasing)' })}</select>`)}${caNum('Pokok dibiayai leasing', 'financed')}${caNum('Refund leasing (%)', 'refundPct')}<p class="small span3" data-vh-est></p>`,
      f => { const ops = vhSaleOps(u, { date: f.date.value, customerId: f.customerId.value, price: f.price.value, discount: f.discount.value, bbn: f.bbn.value, leasingId: f.leasingId.value, financed: f.financed.value, refundPct: f.refundPct.value, taxRate: num(f.tax.value) }); return [ops, 'Penjualan kendaraan', 'Faktur ' + ops[0].data.number + ' dibuat', f.date.value]; });
    const f = $('[data-caf]', m.el), upd = () => { const dpp = num(f.price.value) - num(f.discount.value), otr = round2(dpp * (1 + num(f.tax.value) / 100) + num(f.bbn.value));
      $('[data-vh-est]', m.el).textContent = num(f.price.value) ? `On-the-road ${money(otr)}${dp ? ` · tanda jadi ${money(dp)}` : ''} · sisa ${money(otr - dp - num(f.financed.value))} dibayar pembeli · laba kotor ${money(dpp - vhCost(u))}` : ''; };
    f.addEventListener('input', upd); upd(); })],
  ['[data-vh-lease]', (x, e, { W }) => W(() => { const u = byId('vhUnits', x.dataset.vhLease), open = vhLeaseOpen(u);
    caModal(`Pencairan ${partyName('customers', u.leasing.customerId)} — ${u.vin}`, `${caDate()}<p class="small span2">Pokok dibiayai ${money(open)}</p>${caNum('Refund / insentif leasing', 'refund', Math.round(open * num(u.leasing.refundPct) / 100) || '')}${caNum('Potongan (admin, asuransi, dll.)', 'cut')}${caBank()}`,
      f => [vhLeaseCashOps(u, { date: f.date.value, refund: f.refund.value, cut: f.cut.value, bank: f.bank.value }), 'Pencairan leasing', 'Pencairan leasing dicatat', f.date.value]); })],
  ['[data-vh-bbn]', (x, e, { W }) => W(() => { const u = byId('vhUnits', x.dataset.vhBbn); caModal(`Biaya BBN/STNK — ${u.vin}`, `${caDate()}<p class="small span2">Titipan dari pembeli ${money(u.bbn)}</p>${caNum('Biaya aktual (Samsat + biro jasa) *', 'cost', u.bbn)}${field('No. bukti / SKPD', '<input class="input" name="ref">')}${caBank()}`,
    f => [vhBbnOps(u, { date: f.date.value, cost: f.cost.value, bank: f.bank.value, ref: f.ref.value.trim() }), 'BBN', 'Biaya BBN dicatat', f.date.value]); })],
  ['[data-vh-doc]', (x, e, { W }) => W(() => { const u = byId('vhUnits', x.dataset.vhDoc); caModal(`Status STNK/BPKB — ${u.vin}`, `${field('Status', `<select class="input" name="st">${Object.entries(VH_BBN).map(([k, l]) => `<option value="${k}" ${u.bbnStatus === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}${field('Nomor polisi', `<input class="input" name="plate" value="${esc(u.plate || '')}">`)}${field('Nomor BPKB', `<input class="input" name="bpkb" value="${esc(u.bpkbNo || '')}">`)}`,
    f => [[{ coll: 'vhUnits', data: { ...u, bbnStatus: f.st.value, plate: f.plate.value.trim(), bpkbNo: f.bpkb.value.trim() } }], 'Status dokumen', 'Status dokumen diperbarui']); })],
  ['[data-wr-new]', (x, e, { W }) => W(() => { const items = DB.items.filter(i => i.type !== 'service' && i.active !== false), it = options(items, '', { blank: '—' });
    caModal('Klaim ke ATPM', `${caDate()}${field('ATPM *', `<select class="input" name="vendorId">${options(DB.vendors.filter(v => v.active !== false), DB.vhUnits[0]?.vendorId || '', { blank: 'Pilih' })}</select>`)}${field('Jenis', `<select class="input" name="type">${Object.entries(WR_TYPE).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}
      ${field('Nomor rangka *', '<input class="input" name="vin" list="wr-vins">')}<datalist id="wr-vins">${DB.vhUnits.map(u => `<option value="${esc(u.vin)}">${esc(vhLabel(u))}</option>`).join('')}</datalist>${caNum('Kilometer', 'km')}${field('Tgl penyerahan (bila unit bukan dari dealer ini)', '<input class="input" type="date" name="delivered">')}
      ${field('Keluhan / kode kerusakan', '<input class="input" name="complaint">', 'span2')}${caNum('FRT (jam)', 'frt', '', '0.1')}${[0, 1].map(i => field(`Suku cadang ${i + 1}`, `<select class="input" name="p${i}">${it}</select>`) + caNum('Jumlah', 'q' + i)).join('')}`,
      f => [wrClaimOps({ date: f.date.value, type: f.type.value, vin: f.vin.value, km: f.km.value, delivered: f.delivered.value, complaint: f.complaint.value.trim(), frt: f.frt.value, parts: [0, 1].map(i => ({ itemId: f['p' + i].value, qty: f['q' + i].value })) }, { vendorId: f.vendorId.value }), 'Klaim ATPM', 'Klaim diajukan', f.date.value]); })],
  ['[data-wr-dec]', (x, e, { W }) => W(() => { const c = byId('wrClaims', x.dataset.wrDec); caModal(`Keputusan ATPM — ${c.number}`, `${caDate()}${caNum('Nilai disetujui', 'approved', c.total)}${field('Alasan penolakan', '<input class="input" name="reason">')}`,
    f => [wrDecideOps(c, { date: f.date.value, approved: f.approved.value, reason: f.reason.value.trim() }), 'Keputusan klaim', 'Keputusan dicatat', f.date.value]); })],
  ['[data-wr-settle]', (x, e, { W }) => W(() => { const A = DB.wrClaims.filter(c => c.status === 'approved' && wrOpen(c) > 0), V = [...new Set(A.map(c => c.vendorId))];
    caModal('Penyelesaian klaim disetujui', `${caDate()}${field('ATPM', `<select class="input" name="vendorId">${V.map(v => `<option value="${v}">${esc(partyName('vendors', v))} — ${money(sum(A.filter(c => c.vendorId === v), wrOpen))}</option>`).join('')}</select>`)}${field('Bentuk', '<select class="input" name="mode"><option value="credit">Nota kredit (mengurangi utang ke ATPM)</option><option value="cash">Transfer</option></select>')}${caBank()}${field('No. nota / referensi', '<input class="input" name="ref">')}`,
      f => [wrSettleOps(A.filter(c => c.vendorId === f.vendorId.value), { date: f.date.value, mode: f.mode.value, bank: f.bank.value, ref: f.ref.value.trim() }), 'Penyelesaian klaim', 'Klaim diselesaikan', f.date.value]); })],
  ['[data-wr-cfg]', (x, e, { A }) => A(() => { const c = wrCfg(); caModal('Pengaturan klaim ATPM', `${caNum('Tarif jasa per jam FRT', 'rate', c.laborRate)}${caNum('Masa garansi (bulan)', 'months', c.months)}${caNum('Batas garansi (km)', 'km', c.km)}${caNum('Handling suku cadang (%)', 'markup', c.partsMarkup)}`,
    f => { saveCompany({ ...DB.company, atpm: { laborRate: num(f.rate.value), months: num(f.months.value), km: num(f.km.value), partsMarkup: num(f.markup.value) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
);
