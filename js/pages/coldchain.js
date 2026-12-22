/* =========================================================
   Batch DJ — Desa wisata & cold storage/pabrik es
   1. Desa wisata: penjualan tiket harian dewasa/anak; retribusi daerah dipotong dari bruto sebagai
      utang retribusi; sisa dibagi ke pemilik lahan, kas desa & Pokdarwis (utang bagi hasil per pihak)
      dan pengelola (pendapatan, menerima sisa pembulatan); homestay milik warga: pengelola mengakui
      komisi, sisanya utang ke pemilik; paket wisata dengan biaya pemandu/makan/atraksi; laporan kunjungan
   2. Cold storage: penyimpanan per pallet per hari (hari masuk dihitung, hari keluar tidak) dengan
      kapasitas; pallet yang melewati rencana ambil dikenakan tarif denda; tagihan bulanan per pelanggan
      setelah bulan berakhir; pabrik es: produksi es balok dengan biaya listrik per kWh, susut leleh,
      penjualan dengan HPP rata-rata
   ========================================================= */
Object.assign(IND_MODS, {
  dwt: ['Desa wisata', 'Tiket dengan retribusi & bagi hasil pemilik lahan/desa/Pokdarwis, homestay warga dengan komisi, paket wisata, laporan kunjungan.', '#/tourism-village'],
  cst: ['Cold storage & pabrik es', 'Sewa per pallet per hari dengan kapasitas, denda lewat rencana ambil, tagihan bulanan, produksi es balok dengan biaya listrik, susut leleh.', '#/cold-storage'],
});
Object.assign(IND_ACCTS, {
  dwt: [['2-2215', 'Utang Bagi Hasil Tiket Wisata', 'ocl', 'dwt_share'], ['2-2216', 'Utang ke Pemilik Homestay', 'ocl', 'dwt_host'], ['2-2217', 'Utang Retribusi Daerah', 'ocl', 'dwt_retrib'], ['4-4159', 'Pendapatan Tiket Wisata (Pengelola)', 'income', 'dwt_ticket'], ['4-4160', 'Komisi Homestay', 'income', 'dwt_comm'], ['4-4161', 'Pendapatan Paket Wisata', 'income', 'dwt_pkg'], ['5-5095', 'Biaya Paket Wisata', 'cogs', 'dwt_pkgcost']],
  cst: [['1-1294', 'Persediaan Es Balok', 'oca', 'cst_ice'], ['4-4162', 'Pendapatan Sewa Cold Storage', 'income', 'cst_rent'], ['4-4163', 'Penjualan Es Balok', 'income', 'cst_icesale'], ['5-5096', 'HPP Es Balok', 'cogs', 'cst_icecogs'], ['6-6077', 'Susut Leleh Es Balok', 'expense', 'cst_melt']],
});
const dwtA = k => sysAcct(k)?.id || '';
const dwtJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });

/* ---------- Desa wisata ---------- */
const DWT_DEF = { adult: 15000, child: 10000, retrib: 10, shares: { lahan: ['Pemilik lahan', 30], desa: ['Kas desa', 20], pokdarwis: ['Pokdarwis', 10] }, hostComm: 20 };
const dwtCfg = () => { const c = DB.company.dwt || {}; return { ...DWT_DEF, ...c, shares: { ...DWT_DEF.shares, ...(c.shares || {}) } }; };
/* Tiket: bruto − retribusi = neto; tiap pihak menerima % neto (dibulatkan), pengelola menerima sisanya */
function dwtSplit(gross, cfg = dwtCfg()) {
  const R = Math.round(gross * num(cfg.retrib) / 100), net = gross - R, S = Object.fromEntries(Object.entries(cfg.shares).map(([k, [, p]]) => [k, Math.round(net * num(p) / 100)]));
  return { gross, retrib: R, net, shares: S, own: round2(net - sum(Object.values(S), v => v)) };
}
function dwtTicketOps({ date, adult, child, bank }, alloc = numberAllocator(), cfg = dwtCfg()) {
  const a = Math.round(num(adult)), c = Math.round(num(child)); if (a < 0 || c < 0 || !(a + c > 0)) throw new Error('Isi jumlah pengunjung'); if (!bank) throw new Error('Pilih akun kas');
  if (sum(Object.values(cfg.shares), s => num(s[1])) > 100) throw new Error('Total persen bagi hasil melebihi 100%'); if (DB.dwtTickets.some(t => t.date === date)) throw new Error(`Tiket ${fmtDate(date)} sudah dicatat`);
  const gross = round2(a * num(cfg.adult) + c * num(cfg.child)), X = dwtSplit(gross, cfg), t = { id: uid(), date, adult: a, child: c, ...X };
  return [{ coll: 'journals', data: dwtJ(date, `Tiket wisata ${fmtDate(date)}: ${a} dewasa, ${c} anak`, [{ acct: bank, debit: gross }, { acct: dwtA('dwt_retrib'), credit: X.retrib }, ...Object.entries(X.shares).map(([k, v]) => ({ acct: dwtA('dwt_share'), credit: v, memo: cfg.shares[k][0] })), { acct: dwtA('dwt_ticket'), credit: X.own }], { dwtTicketId: t.id }, alloc) }, { coll: 'dwtTickets', data: t }];
}
const dwtShareBal = k => round2(sum(DB.dwtTickets, t => t.shares[k] || 0) - sum(DB.dwtPays.filter(p => p.party === k), p => p.amount));
const dwtRetribBal = () => round2(sum(DB.dwtTickets, t => t.retrib) - sum(DB.dwtPays.filter(p => p.party === 'retrib'), p => p.amount));
function dwtPayOps({ date, party, amount, bank }, alloc = numberAllocator(), cfg = dwtCfg()) {
  const a = round2(num(amount)), isR = party === 'retrib'; if (!isR && !cfg.shares[party]) throw new Error('Pilih pihak penerima'); if (!(a > 0)) throw new Error('Isi jumlah'); if (!bank) throw new Error('Pilih akun kas');
  const b = isR ? dwtRetribBal() : dwtShareBal(party), nm = isR ? 'Retribusi daerah' : cfg.shares[party][0]; if (a > b + 0.004) throw new Error(`Saldo terutang ${nm} hanya ${money(b)}`);
  const p = { id: uid(), date, party, amount: a };
  return [{ coll: 'journals', data: dwtJ(date, `Setor ${isR ? 'retribusi daerah' : 'bagi hasil ' + nm}`, [{ acct: dwtA(isR ? 'dwt_retrib' : 'dwt_share'), debit: a }, { acct: bank, credit: a }], { dwtPayId: p.id }, alloc) }, { coll: 'dwtPays', data: p }];
}
function dwtHomeOps({ name, vendorId, rate, comm }, cfg = dwtCfg()) {
  const r = round2(num(rate)), c = comm === '' || comm == null ? num(cfg.hostComm) : num(comm); if (!name || !vendorId) throw new Error('Isi nama homestay dan pemilik'); if (!(r > 0)) throw new Error('Isi tarif per malam'); if (!(c >= 0 && c <= 100)) throw new Error('Komisi 0–100%');
  if (DB.dwtHomes.some(h => h.name.toLowerCase() === name.toLowerCase())) throw new Error(`Homestay ${name} sudah ada`);
  return [{ coll: 'dwtHomes', data: { id: uid(), name, vendorId, rate: r, comm: c } }];
}
const dwtHostBal = id => round2(sum(DB.dwtStays.filter(s => s.homeId === id), s => s.owner) - sum(DB.dwtHostPays.filter(p => p.homeId === id), p => p.amount));
function dwtStayOps({ date, homeId, customerId, nights, guests, bank }, alloc = numberAllocator()) {
  const h = byId('dwtHomes', homeId), n = Math.round(num(nights)), g = Math.round(num(guests)); if (!h) throw new Error('Pilih homestay'); if (!customerId) throw new Error('Pilih tamu'); if (!(n > 0) || !(g > 0)) throw new Error('Isi jumlah malam dan tamu'); if (!bank) throw new Error('Pilih akun kas');
  const out = addDays(date, n), clash = DB.dwtStays.find(s => s.homeId === homeId && s.date < out && s.out > date); if (clash) throw new Error(`${h.name} sudah terisi ${fmtDate(clash.date)}–${fmtDate(clash.out)}`);
  const gross = round2(n * h.rate), comm = round2(Math.round(gross * h.comm / 100)), s = { id: uid(), date, out, homeId, customerId, nights: n, guests: g, gross, comm, owner: round2(gross - comm) };
  return [{ coll: 'journals', data: dwtJ(date, `Homestay ${h.name} ${n} malam — ${partyName('customers', customerId)}`, [{ acct: bank, debit: gross }, { acct: dwtA('dwt_comm'), credit: comm }, { acct: dwtA('dwt_host'), credit: s.owner, partyId: h.vendorId }], { dwtStayId: s.id }, alloc) }, { coll: 'dwtStays', data: s }];
}
function dwtHostPayOps(h, { date, amount, bank }, alloc = numberAllocator()) {
  const a = round2(num(amount)), b = dwtHostBal(h.id); if (!(a > 0)) throw new Error('Isi jumlah'); if (a > b + 0.004) throw new Error(`Utang ke ${h.name} hanya ${money(b)}`); if (!bank) throw new Error('Pilih akun kas');
  const p = { id: uid(), date, homeId: h.id, amount: a };
  return [{ coll: 'journals', data: dwtJ(date, `Bayar pemilik homestay ${h.name}`, [{ acct: dwtA('dwt_host'), debit: a, partyId: h.vendorId }, { acct: bank, credit: a }], { dwtHostPayId: p.id }, alloc) }, { coll: 'dwtHostPays', data: p }];
}
function dwtPkgOps({ date, customerId, name, pax, pricePax, cost, bank }, alloc = numberAllocator()) {
  const n = Math.round(num(pax)), p = round2(num(pricePax)), c = round2(num(cost)); if (!customerId) throw new Error('Pilih pemesan'); if (!name) throw new Error('Isi nama paket'); if (!(n > 0) || !(p > 0)) throw new Error('Isi jumlah peserta dan harga per orang'); if (c < 0) throw new Error('Biaya tidak boleh negatif'); if (c > 0 && !bank) throw new Error('Pilih akun kas biaya');
  const inv = ind3Inv(customerId, date, [{ itemId: '', desc: `Paket wisata ${name} — ${n} orang`, qty: n, rate: p, taxable: false, incAcct: dwtA('dwt_pkg') }], { taxRate: 0 }, alloc), k = { id: uid(), date, customerId, name, pax: n, pricePax: p, revenue: round2(n * p), cost: c, margin: round2(n * p - c), invoiceId: inv.id };
  return [{ coll: 'invoices', data: inv }, ...(c > 0 ? [{ coll: 'journals', data: dwtJ(date, `Biaya paket ${name} (pemandu, makan, atraksi)`, [{ acct: dwtA('dwt_pkgcost'), debit: c }, { acct: bank, credit: c }], { dwtPkgId: k.id }, alloc) }] : []), { coll: 'dwtPkgs', data: k }];
}
function dwtVisits(month) {
  const T = DB.dwtTickets.filter(t => t.date.slice(0, 7) === month), S = DB.dwtStays.filter(s => s.date.slice(0, 7) === month), P = DB.dwtPkgs.filter(p => p.date.slice(0, 7) === month);
  return { month, days: T.length, adult: sum(T, t => t.adult), child: sum(T, t => t.child), gross: round2(sum(T, t => t.gross)), retrib: round2(sum(T, t => t.retrib)), own: round2(sum(T, t => t.own)), nights: sum(S, s => s.nights), guests: sum(S, s => s.guests), pax: sum(P, p => p.pax) };
}

/* ---------- Cold storage & pabrik es ---------- */
const CST_DEF = { capacity: 200, rate: 25000, lateMult: 1.5, kwhRate: 1450 };
const cstCfg = () => ({ ...CST_DEF, ...(DB.company.cst || {}) });
/* Pallet yang tersimpan pada hari d: hari masuk dihitung, hari keluar tidak */
const cstHeld = (lot, d) => d < lot.date ? 0 : lot.pallets - sum(lot.outs.filter(o => o.date <= d), o => o.pallets);
const cstOcc = d => sum(DB.cstLots, l => cstHeld(l, d));
function cstInOps({ date, customerId, pallets, goods, planOut }, cfg = cstCfg()) {
  const p = Math.round(num(pallets)); if (!customerId) throw new Error('Pilih pemilik barang'); if (!(p > 0)) throw new Error('Isi jumlah pallet'); if (!goods) throw new Error('Isi jenis barang'); if (!planOut || planOut <= date) throw new Error('Isi rencana ambil setelah tanggal masuk');
  const occ = Math.max(cstOcc(date), ...DB.cstLots.flatMap(l => [l.date, ...l.outs.map(o => o.date)]).filter(d => d > date).map(cstOcc)); if (occ + p > num(cfg.capacity)) throw new Error(`Kapasitas ${cfg.capacity} pallet — terisi ${occ}`);
  return [{ coll: 'cstLots', data: { id: uid(), number: `CS-${String(DB.cstLots.length + 1).padStart(4, '0')}`, date, customerId, pallets: p, goods, planOut, outs: [] } }];
}
function cstOutOps(l, { date, pallets }) {
  const p = Math.round(num(pallets)), left = cstHeld(l, '9999-12-31'); if (date <= l.date) throw new Error('Tanggal ambil harus setelah tanggal masuk'); if (!(p > 0 && p <= left)) throw new Error(`Pallet diambil 1–${left}`);
  if (DB.cstBills.some(b => b.customerId === l.customerId && b.month >= date.slice(0, 7))) throw new Error(`Tagihan ${date.slice(0, 7)} sudah diterbitkan`);
  return [{ coll: 'cstLots', data: { ...l, outs: [...l.outs, { date, pallets: p }] } }];
}
/* Pallet-hari bulan m per pelanggan: normal s.d. rencana ambil, sesudahnya terlambat */
function cstUsage(month, customerId) {
  const days = Number(monthEnd(month + '-01').slice(8)); let normal = 0, late = 0;
  for (const l of DB.cstLots.filter(l => l.customerId === customerId)) for (let i = 1; i <= days; i++) { const d = `${month}-${String(i).padStart(2, '0')}`, h = cstHeld(l, d); if (h > 0) { if (d > l.planOut) late += h; else normal += h; } }
  return { normal, late };
}
function cstBillOps(month, date, alloc = numberAllocator(), cfg = cstCfg()) {
  if (!/^\d{4}-\d{2}$/.test(month || '')) throw new Error('Isi bulan'); if (date < monthEnd(month + '-01')) throw new Error(`Tagihan ${month} diterbitkan setelah akhir bulan`); const ops = [];
  for (const cid of [...new Set(DB.cstLots.map(l => l.customerId))]) {
    if (DB.cstBills.some(b => b.customerId === cid && b.month === month)) continue; const U = cstUsage(month, cid); if (!(U.normal + U.late)) continue;
    const L = [...(U.normal ? [{ itemId: '', desc: `Sewa cold storage ${month}: ${U.normal} pallet-hari`, qty: U.normal, rate: num(cfg.rate), taxable: false, incAcct: dwtA('cst_rent') }] : []), ...(U.late ? [{ itemId: '', desc: `Lewat rencana ambil ${month}: ${U.late} pallet-hari × ${_nf.format(cfg.lateMult)}`, qty: U.late, rate: round2(num(cfg.rate) * num(cfg.lateMult)), taxable: false, incAcct: dwtA('cst_rent') }] : [])];
    const inv = ind3Inv(cid, date, L, { taxRate: 0 }, alloc); ops.push({ coll: 'invoices', data: inv }, { coll: 'cstBills', data: { id: uid(), customerId: cid, month, invoiceId: inv.id, ...U, amount: round2(sum(L, l => l.qty * l.rate)) } });
  }
  if (!ops.length) throw new Error(`Tidak ada tagihan baru untuk ${month}`);
  return ops;
}
const cstIceStock = (upto = '9999-12-31') => { let q = 0, v = 0; for (const e of [...DB.cstIceRuns.map(r => ({ date: r.date, t: 0, q: r.blocks, v: r.cost })), ...DB.cstIceOuts.map(o => ({ date: o.date, t: 1, q: -o.blocks, v: -o.cost }))].filter(e => e.date <= upto).sort((a, b) => a.date.localeCompare(b.date) || a.t - b.t)) { q += e.q; v = round2(v + e.v); } return { qty: q, value: v, avg: q > 0 ? round2(v / q) : 0 }; };
function cstIceRunOps({ date, blocks, kwh, other, bank }, alloc = numberAllocator(), cfg = cstCfg()) {
  const b = Math.round(num(blocks)), k = round2(num(kwh)), o = round2(num(other)); if (!(b > 0) || !(k > 0)) throw new Error('Isi jumlah balok dan pemakaian listrik (kWh)'); if (o < 0) throw new Error('Biaya lain tidak boleh negatif'); if (!bank) throw new Error('Pilih akun kas');
  const power = round2(k * num(cfg.kwhRate)), r = { id: uid(), date, blocks: b, kwh: k, power, other: o, cost: round2(power + o), kwhBlock: round2(k / b) };
  return [{ coll: 'journals', data: dwtJ(date, `Produksi es balok ${b} balok — listrik ${_nf.format(k)} kWh`, [{ acct: dwtA('cst_ice'), debit: r.cost }, { acct: bank, credit: r.cost }], { cstIceRunId: r.id }, alloc) }, { coll: 'cstIceRuns', data: r }];
}
const cstIceOut = (b, date) => { const S = cstIceStock(date); if (b > S.qty) throw new Error(`Stok es balok hanya ${S.qty} balok`); return round2(b >= S.qty ? S.value : b * S.avg); };
function cstMeltOps({ date, blocks }, alloc = numberAllocator()) {
  const b = Math.round(num(blocks)); if (!(b > 0)) throw new Error('Isi jumlah balok susut'); const cost = cstIceOut(b, date), o = { id: uid(), date, blocks: b, cost, kind: 'melt' };
  return [{ coll: 'journals', data: dwtJ(date, `Susut leleh es ${b} balok`, [{ acct: dwtA('cst_melt'), debit: cost }, { acct: dwtA('cst_ice'), credit: cost }], { cstIceOutId: o.id }, alloc) }, { coll: 'cstIceOuts', data: o }];
}
function cstIceSellOps({ date, customerId, blocks, price }, alloc = numberAllocator()) {
  const b = Math.round(num(blocks)), p = round2(num(price)); if (!customerId) throw new Error('Pilih pembeli'); if (!(b > 0) || !(p > 0)) throw new Error('Isi jumlah balok dan harga');
  const cost = cstIceOut(b, date), inv = ind3Inv(customerId, date, [{ itemId: '', desc: `Es balok ${b} balok`, qty: b, rate: p, taxable: false, incAcct: dwtA('cst_icesale') }], { taxRate: 0 }, alloc), o = { id: uid(), date, blocks: b, cost, kind: 'sale', customerId, invoiceId: inv.id };
  return [{ coll: 'invoices', data: inv }, { coll: 'journals', data: dwtJ(date, `HPP es balok ${b} balok`, [{ acct: dwtA('cst_icecogs'), debit: cost }, { acct: dwtA('cst_ice'), credit: cost }], { cstIceOutId: o.id }, alloc) }, { coll: 'cstIceOuts', data: o }];
}

/* ---------- Halaman ---------- */
function pageTourismVillage() {
  const head = pageHead('Desa Wisata', '', 'Tiket masuk dengan retribusi dan bagi hasil ke pemilik lahan, kas desa, dan Pokdarwis, homestay milik warga dengan komisi, paket wisata, serta laporan kunjungan.') + indTabs('#/tourism-village');
  if (!indOn('dwt')) return head + indGate('dwt');
  const w = can('write'), c = dwtCfg(), m = todayISO().slice(0, 7), V = dwtVisits(m), H = DB.dwtHomes, K = DB.dwtPkgs.slice(-10).reverse();
  return head + `<div class="filters">${w ? `<button class="btn primary" data-dwt-ticket>${icon('plus', 16)} Tiket harian</button><button class="btn" data-dwt-stay>Homestay</button><button class="btn" data-dwt-pkg>Paket wisata</button><button class="btn" data-dwt-pay>Setor bagi hasil</button><button class="btn" data-dwt-home>Daftar homestay</button>` : ''}${can('admin') ? `<button class="btn" data-dwt-cfg>${icon('gear', 16)} Tiket & bagi hasil</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Pengunjung ${m}</span><b>${_nf.format(V.adult + V.child)}</b><small>${V.adult} dewasa · ${V.child} anak · ${V.days} hari</small></div><div class="kpi"><span>Tiket bruto</span><b>${money(V.gross)}</b><small>retribusi ${money(V.retrib)} · pengelola ${money(V.own)}</small></div><div class="kpi"><span>Utang bagi hasil</span><b>${money(acctBalance(dwtA('dwt_share')))}</b><small>retribusi ${money(acctBalance(dwtA('dwt_retrib')))}</small></div><div class="kpi"><span>Homestay</span><b>${V.nights} malam</b><small>utang ke pemilik ${money(acctBalance(dwtA('dwt_host')))}</small></div></div>` +
    '<h3>Bagi hasil terutang</h3>' + dataTable([{ h: 'Pihak', f: r => esc(r.n) }, { h: 'Porsi', cls: 'num', f: r => r.p }, { h: 'Terutang', cls: 'num', f: r => money(r.b) }], [...Object.entries(c.shares).map(([k, [n, p]]) => ({ n, p: `${_nf.format(p)}% neto`, b: dwtShareBal(k) })), { n: 'Retribusi daerah', p: `${_nf.format(c.retrib)}% bruto`, b: dwtRetribBal() }]) +
    (H.length ? '<h3>Homestay</h3>' + dataTable([{ h: 'Homestay', f: h => `<b>${esc(h.name)}</b><div class="muted small">${esc(partyName('vendors', h.vendorId))}</div>` }, { h: 'Tarif', cls: 'num', f: h => `${money(h.rate)}/malam<div class="muted small">komisi ${_nf.format(h.comm)}%</div>` }, { h: 'Malam', cls: 'num', f: h => sum(DB.dwtStays.filter(s => s.homeId === h.id), s => s.nights) }, { h: 'Utang ke pemilik', cls: 'num', f: h => money(dwtHostBal(h.id)) }, { h: '', cls: 'right', f: h => w && dwtHostBal(h.id) > 0 ? `<button class="btn sm" data-dwt-hostpay="${h.id}">Bayar pemilik</button>` : '' }], H) : '') +
    (K.length ? '<h3>Paket wisata</h3>' + dataTable([{ h: 'Paket', f: k => `<b>${esc(k.name)}</b> ${esc(partyName('customers', k.customerId))}<div class="muted small">${fmtDate(k.date)} · ${k.pax} orang</div>` }, { h: 'Pendapatan', cls: 'num', f: k => money(k.revenue) }, { h: 'Biaya', cls: 'num', f: k => money(k.cost) }, { h: 'Margin', cls: 'num', f: k => money(k.margin) }], K) : '') +
    `<p class="muted small">Tiket dewasa ${money(c.adult)}, anak ${money(c.child)}. Retribusi daerah ${_nf.format(c.retrib)}% dari bruto dicatat sebagai utang; sisanya dibagi ke ${Object.values(c.shares).map(([n, p]) => `${n} ${_nf.format(p)}%`).join(', ')} sebagai utang bagi hasil, dan pengelola menerima sisanya sebagai pendapatan. Homestay milik warga: pengelola hanya mengakui komisi, sisanya utang ke pemilik homestay.</p>`;
}
function pageColdStorage() {
  const head = pageHead('Cold Storage & Pabrik Es', '', 'Sewa ruang per pallet per hari dengan kapasitas, denda pallet lewat rencana ambil, tagihan bulanan, serta produksi es balok dengan biaya listrik, susut leleh, dan penjualan.') + indTabs('#/cold-storage');
  if (!indOn('cst')) return head + indGate('cst');
  const w = can('write'), c = cstCfg(), today = todayISO(), occ = cstOcc(today), L = DB.cstLots.filter(l => cstHeld(l, '9999-12-31') > 0), I = cstIceStock(), R = DB.cstIceRuns.slice(-10).reverse();
  return head + `<div class="filters">${w ? `<button class="btn primary" data-cst-in>${icon('plus', 16)} Barang masuk</button><button class="btn" data-cst-bill>Tagih bulan</button><button class="btn" data-cst-run>Produksi es</button><button class="btn" data-cst-sell>Jual es</button><button class="btn" data-cst-melt>Susut leleh</button>` : ''}${can('admin') ? `<button class="btn" data-cst-cfg>${icon('gear', 16)} Tarif & kapasitas</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Hunian ruang</span><b>${_nf.format(round2(occ / num(c.capacity) * 100))}%</b><small>${occ} / ${c.capacity} pallet</small></div><div class="kpi"><span>Lewat rencana ambil</span><b>${sum(L.filter(l => l.planOut < today), l => cstHeld(l, today))} pallet</b><small>${L.filter(l => l.planOut < today).length} lot</small></div><div class="kpi"><span>Stok es balok</span><b>${_nf.format(I.qty)} balok</b><small>${money(I.value)} · ${money(I.avg)}/balok</small></div><div class="kpi"><span>Pendapatan</span><b>${money(acctBalance(dwtA('cst_rent')) + acctBalance(dwtA('cst_icesale')))}</b><small>sewa ${money(acctBalance(dwtA('cst_rent')))} · susut ${money(acctBalance(dwtA('cst_melt')))}</small></div></div>` +
    (L.length ? '<h3>Barang tersimpan</h3>' + dataTable([{ h: 'Lot', f: l => `<b>${esc(l.number)}</b> ${esc(partyName('customers', l.customerId))}<div class="muted small">${esc(l.goods)}</div>` }, { h: 'Masuk', f: l => fmtDate(l.date) }, { h: 'Rencana ambil', f: l => `${fmtDate(l.planOut)}${l.planOut < today ? ' <span class="pill st-void">lewat</span>' : ''}` }, { h: 'Pallet', cls: 'num', f: l => `${cstHeld(l, '9999-12-31')} / ${l.pallets}` }, { h: '', cls: 'right', f: l => w ? `<button class="btn sm" data-cst-out="${l.id}">Ambil</button>` : '' }], L) : '') +
    (R.length ? '<h3>Produksi es</h3>' + dataTable([{ h: 'Tanggal', f: r => fmtDate(r.date) }, { h: 'Balok', cls: 'num', f: r => r.blocks }, { h: 'Listrik', cls: 'num', f: r => `${_nf.format(r.kwh)} kWh<div class="muted small">${_nf.format(r.kwhBlock)} kWh/balok</div>` }, { h: 'Biaya', cls: 'num', f: r => `${money(r.cost)}<div class="muted small">${money(round2(r.cost / r.blocks))}/balok</div>` }], R) : '') +
    `<p class="muted small">Sewa ${money(c.rate)} per pallet per hari: hari masuk dihitung, hari pengambilan tidak. Pallet yang masih tersimpan setelah rencana ambil dikenakan ${_nf.format(c.lateMult)}× tarif. Tagihan bulanan diterbitkan per pelanggan setelah bulan berakhir. Biaya es balok = pemakaian listrik × ${money(c.kwhRate)}/kWh + biaya lain, dengan HPP rata-rata; susut leleh dibebankan.</p>`;
}
const dwtModal = (title, body, run) => { const m = openModal({ title, body: `<form data-dwtf class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-dwtf]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const dwtDate = (name = 'date', label = 'Tanggal', v = todayISO()) => field(label, `<input class="input" type="date" name="${name}" value="${v}">`);
const dwtNum = (label, name, val = '') => field(label, `<input class="input num" type="number" step="any" name="${name}" value="${val}">`);
const dwtBank = () => { const B = DB.accounts.filter(a => a.type === 'bank' && a.active !== false); return field('Akun kas', `<select class="input" name="bank">${options(B, B[0]?.id, { label: acctLabel })}</select>`); };
const dwtCust = (label = 'Pelanggan *') => field(label, `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih' })}</select>`);
CLICK_EXT.push(
  ['[data-dwt-ticket]', (x, e, { W }) => W(() => dwtModal('Tiket harian', `${dwtDate()}${dwtNum('Dewasa', 'adult', 0)}${dwtNum('Anak', 'child', 0)}${dwtBank()}`, f => [dwtTicketOps({ date: f.date.value, adult: f.adult.value, child: f.child.value, bank: f.bank.value }), 'Desa wisata', 'Tiket dicatat', f.date.value]))],
  ['[data-dwt-pay]', (x, e, { W }) => W(() => { const c = dwtCfg(); dwtModal('Setor bagi hasil / retribusi', `${dwtDate()}${field('Pihak *', `<select class="input" name="party">${Object.entries(c.shares).map(([k, [n]]) => `<option value="${k}">${n} — ${money(dwtShareBal(k))}</option>`).join('')}<option value="retrib">Retribusi daerah — ${money(dwtRetribBal())}</option></select>`)}${dwtNum('Jumlah *', 'amount')}${dwtBank()}`, f => [dwtPayOps({ date: f.date.value, party: f.party.value, amount: f.amount.value, bank: f.bank.value }), 'Desa wisata', 'Setoran dicatat', f.date.value]); })],
  ['[data-dwt-home]', (x, e, { W }) => W(() => dwtModal('Daftar homestay', `${field('Nama *', '<input class="input" name="name">')}${field('Pemilik *', `<select class="input" name="vendorId">${options(DB.vendors.filter(v => v.active !== false), '', { blank: 'Pilih' })}</select>`)}${dwtNum('Tarif per malam *', 'rate')}${dwtNum('Komisi pengelola (%)', 'comm', dwtCfg().hostComm)}`, f => [dwtHomeOps({ name: f.name.value.trim(), vendorId: f.vendorId.value, rate: f.rate.value, comm: f.comm.value }), 'Desa wisata', 'Homestay ditambahkan']))],
  ['[data-dwt-stay]', (x, e, { W }) => W(() => { if (!DB.dwtHomes.length) return toast('Belum ada homestay', 'err'); dwtModal('Menginap di homestay', `${dwtDate('date', 'Check-in')}${field('Homestay *', `<select class="input" name="homeId">${options(DB.dwtHomes, '', { label: h => `${h.name} — ${money(h.rate)}/malam` })}</select>`)}${dwtCust('Tamu *')}${dwtNum('Malam *', 'nights', 1)}${dwtNum('Tamu (orang) *', 'guests', 2)}${dwtBank()}`, f => [dwtStayOps({ date: f.date.value, homeId: f.homeId.value, customerId: f.customerId.value, nights: f.nights.value, guests: f.guests.value, bank: f.bank.value }), 'Desa wisata', 'Homestay dicatat', f.date.value]); })],
  ['[data-dwt-hostpay]', (x, e, { W }) => W(() => { const h = byId('dwtHomes', x.dataset.dwtHostpay); dwtModal(`Bayar pemilik ${h.name}`, `${dwtDate()}${dwtNum('Jumlah *', 'amount', dwtHostBal(h.id))}${dwtBank()}`, f => [dwtHostPayOps(h, { date: f.date.value, amount: f.amount.value, bank: f.bank.value }), 'Desa wisata', 'Pemilik dibayar', f.date.value]); })],
  ['[data-dwt-pkg]', (x, e, { W }) => W(() => dwtModal('Paket wisata', `${dwtDate()}${dwtCust('Pemesan *')}${field('Nama paket *', '<input class="input" name="name" placeholder="mis. Tracking sawah & kuliner">')}${dwtNum('Peserta *', 'pax')}${dwtNum('Harga per orang *', 'price')}${dwtNum('Biaya (pemandu, makan, atraksi)', 'cost', 0)}${dwtBank()}`, f => [dwtPkgOps({ date: f.date.value, customerId: f.customerId.value, name: f.name.value.trim(), pax: f.pax.value, pricePax: f.price.value, cost: f.cost.value, bank: f.bank.value }), 'Desa wisata', 'Paket dicatat', f.date.value]))],
  ['[data-dwt-cfg]', (x, e, { A }) => A(() => { const c = dwtCfg(); dwtModal('Tiket & bagi hasil', `${dwtNum('Tiket dewasa', 'adult', c.adult)}${dwtNum('Tiket anak', 'child', c.child)}${dwtNum('Retribusi (% bruto)', 'retrib', c.retrib)}${Object.entries(c.shares).map(([k, [n, p]]) => dwtNum(`${n} (% neto)`, 's_' + k, p)).join('')}${dwtNum('Komisi homestay default (%)', 'hc', c.hostComm)}`,
    f => { const S = Object.fromEntries(Object.entries(c.shares).map(([k, [n]]) => [k, [n, num(f['s_' + k].value)]])); if (sum(Object.values(S), s => s[1]) > 100) throw new Error('Total persen bagi hasil melebihi 100%'); saveCompany({ ...DB.company, dwt: { adult: num(f.adult.value), child: num(f.child.value), retrib: num(f.retrib.value), shares: S, hostComm: num(f.hc.value) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
  ['[data-cst-in]', (x, e, { W }) => W(() => dwtModal('Barang masuk cold storage', `${dwtDate()}${dwtCust('Pemilik barang *')}${field('Barang *', '<input class="input" name="goods" placeholder="mis. ikan tuna beku">')}${dwtNum('Pallet *', 'pallets')}${dwtDate('plan', 'Rencana ambil *', addDays(todayISO(), 14))}`, f => [cstInOps({ date: f.date.value, customerId: f.customerId.value, goods: f.goods.value.trim(), pallets: f.pallets.value, planOut: f.plan.value }), 'Cold storage', 'Barang masuk dicatat']))],
  ['[data-cst-out]', (x, e, { W }) => W(() => { const l = byId('cstLots', x.dataset.cstOut); dwtModal(`Ambil ${l.number}`, `${dwtDate()}${dwtNum('Pallet diambil *', 'pallets', cstHeld(l, '9999-12-31'))}`, f => [cstOutOps(l, { date: f.date.value, pallets: f.pallets.value }), 'Cold storage', 'Pengambilan dicatat']); })],
  ['[data-cst-bill]', (x, e, { W }) => W(() => dwtModal('Tagih sewa bulanan', `${dwtDate()}${field('Bulan *', `<input class="input" type="month" name="month" value="${addMonths(todayISO(), -1).slice(0, 7)}">`)}`, f => [cstBillOps(f.month.value, f.date.value), 'Cold storage', 'Tagihan diterbitkan', f.date.value]))],
  ['[data-cst-run]', (x, e, { W }) => W(() => dwtModal('Produksi es balok', `${dwtDate()}${dwtNum('Balok *', 'blocks')}${dwtNum('Listrik (kWh) *', 'kwh')}${dwtNum('Biaya lain (air, tenaga)', 'other', 0)}${dwtBank()}`, f => [cstIceRunOps({ date: f.date.value, blocks: f.blocks.value, kwh: f.kwh.value, other: f.other.value, bank: f.bank.value }), 'Pabrik es', 'Produksi dicatat', f.date.value]))],
  ['[data-cst-sell]', (x, e, { W }) => W(() => dwtModal('Jual es balok', `${dwtDate()}${dwtCust('Pembeli *')}${dwtNum('Balok *', 'blocks')}${dwtNum('Harga per balok *', 'price')}`, f => [cstIceSellOps({ date: f.date.value, customerId: f.customerId.value, blocks: f.blocks.value, price: f.price.value }), 'Pabrik es', 'Penjualan dicatat', f.date.value]))],
  ['[data-cst-melt]', (x, e, { W }) => W(() => dwtModal('Susut leleh', `${dwtDate()}${dwtNum('Balok *', 'blocks')}`, f => [cstMeltOps({ date: f.date.value, blocks: f.blocks.value }), 'Pabrik es', 'Susut dicatat', f.date.value]))],
  ['[data-cst-cfg]', (x, e, { A }) => A(() => { const c = cstCfg(); dwtModal('Tarif & kapasitas', `${dwtNum('Kapasitas (pallet)', 'cap', c.capacity)}${dwtNum('Tarif per pallet per hari', 'rate', c.rate)}${dwtNum('Kelipatan tarif lewat rencana ambil', 'lm', c.lateMult)}${dwtNum('Tarif listrik per kWh', 'kwh', c.kwhRate)}`, f => { saveCompany({ ...DB.company, cst: { capacity: num(f.cap.value), rate: num(f.rate.value), lateMult: num(f.lm.value), kwhRate: num(f.kwh.value) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
);
