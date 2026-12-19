/* =========================================================
   Batch CN — Koperasi susu / sapi perah & kemitraan ayam broiler (inti-plasma)
   1. Koperasi susu: setoran susu harian per peternak & sesi (pagi/sore) dengan uji mutu (lemak, TS, TPC); harga per
      liter = harga dasar ± insentif lemak/TS per 0,1% di atas/bawah standar − potongan TPC tinggi, susu ditolak bila
      TPC di atas batas; penjualan ke industri pengolahan (susu segar bukan objek PPN) dibatasi stok susu terkumpul;
      pakan konsentrat dijual kredit ke peternak (keluar stok ke HPP), kredit sapi dengan angsuran per periode;
      tutup periode pembayaran (mis. 2 mingguan): nilai susu − simpanan wajib per liter − angsuran kredit − piutang pakan
      (dibatasi nilai susu) = utang bayar peternak; pembayaran
   2. Broiler inti-plasma: siklus per plasma dengan harga kontrak DOC, pakan, OVK dan harga beli ayam hidup;
      sapronak dikirim dari persediaan inti menjadi piutang plasma; panen dibeli inti pada harga kontrak (ayam hidup
      masuk persediaan); perhitungan deplesi, bobot rata-rata, FCR, umur panen dan Indeks Performa (IP), bonus per kg
      berdasarkan IP; hasil bersih plasma = panen + bonus − sapronak; rugi ditanggung inti atau dibawa sebagai piutang
      plasma sesuai kontrak; pembayaran hasil bersih
   ========================================================= */
Object.assign(IND_MODS, {
  susu: ['Koperasi susu / sapi perah', 'Setoran susu harian dengan uji lemak/TS/TPC, harga per mutu, penjualan ke IPS, pakan & kredit sapi, tutup periode pembayaran peternak.', '#/dairy'],
  broiler: ['Kemitraan ayam broiler (inti-plasma)', 'Siklus plasma dengan harga kontrak, sapronak sebagai piutang plasma, panen, FCR/deplesi/IP, bonus kinerja, hasil bersih plasma.', '#/broiler'],
});
Object.assign(IND_ACCTS, {
  susu: [['1-1247', 'Piutang Peternak (Pakan & Kredit Sapi)', 'oca', 'dy_rec'], ['2-2164', 'Utang Pembayaran Susu Peternak', 'ocl', 'dy_pay'], ['3-3410', 'Simpanan Wajib', 'equity', 'coop_mand'], ['4-4076', 'Penjualan Susu Segar', 'income', 'dy_rev'], ['4-4077', 'Penjualan Pakan ke Peternak', 'income', 'dy_feed_rev'], ['5-5056', 'HPP Pakan Konsentrat', 'cogs', 'dy_feed_cogs'], ['5-5057', 'Pembelian Susu dari Peternak', 'cogs', 'dy_milk_cost']],
  broiler: [['1-1248', 'Piutang Plasma (Sapronak)', 'oca', 'bro_rec'], ['2-2166', 'Hasil Panen Plasma Belum Diperhitungkan', 'ocl', 'bro_harvest'], ['2-2167', 'Utang Hasil Bersih Plasma', 'ocl', 'bro_pay'], ['4-4078', 'Penjualan Sapronak ke Plasma', 'income', 'bro_input_rev'], ['5-5058', 'HPP Sapronak', 'cogs', 'bro_cogs'], ['5-5059', 'Bonus Kinerja Plasma (FCR/IP)', 'cogs', 'bro_bonus'], ['6-6055', 'Kerugian Plasma Ditanggung Inti', 'expense', 'bro_loss']],
});
const dyA = k => sysAcct(k)?.id || '';
const dyJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });
const dyPartyBal = (k, v, sign = 1) => { const id = dyA(k); return round2(sum(DB.journals.flatMap(j => j.lines.filter(l => l.acct === id && l.partyId === v)), l => sign * (num(l.debit) - num(l.credit)))); };
const dyStockOut = (itemId, qty, date, acct, memo, extra, alloc) => ({ id: uid(), number: alloc('stockAdjustment'), date, warehouseId: defaultWh()?.id, acct, memo, created: new Date().toISOString(), ...extra, lines: [{ itemId, counted: '', diff: -qty, cost: round2(num(getItem(itemId)?.cost)) }] });

/* ---------- Koperasi susu ---------- */
const DY_DEF = { basePrice: 6500, stdFat: 3.5, fatStep: 60, stdTs: 11.5, tsStep: 40, tpcLimit: 1000000, tpcPenalty: 200, tpcReject: 5000000, savingPerL: 50 };
const dyCfg = () => ({ ...DY_DEF, ...(DB.company.dairy || {}) });
function dyPrice(fat, ts, tpc, cfg = dyCfg()) {
  if (num(tpc) >= num(cfg.tpcReject)) return { price: 0, rejected: true };
  const p = num(cfg.basePrice) + Math.round((num(fat) - num(cfg.stdFat)) * 10) * num(cfg.fatStep) + Math.round((num(ts) - num(cfg.stdTs)) * 10) * num(cfg.tsStep) - (num(tpc) > num(cfg.tpcLimit) ? num(cfg.tpcPenalty) : 0);
  return { price: Math.max(0, p), rejected: false };
}
function dyDepositOps(d, { date }, cfg = dyCfg()) {
  const l = round2(num(d.liters)); if (!d.vendorId || !(l > 0)) throw new Error('Isi peternak dan jumlah liter');
  if (!(num(d.fat) > 0) || !(num(d.ts) > 0)) throw new Error('Isi hasil uji lemak dan TS');
  const s = d.session || 'pagi'; if (DB.dyDeposits.some(x => x.vendorId === d.vendorId && x.date === date && x.session === s)) throw new Error(`Setoran ${partyName('vendors', d.vendorId)} sesi ${s} tanggal ${fmtDate(date)} sudah ada`);
  const { price, rejected } = dyPrice(d.fat, d.ts, d.tpc, cfg);
  return [{ coll: 'dyDeposits', data: { id: uid(), date, session: s, vendorId: d.vendorId, liters: l, fat: num(d.fat), ts: num(d.ts), tpc: num(d.tpc), price, value: Math.round(l * price), rejected, periodId: '' } }];
}
const dyStock = () => round2(sum(DB.dyDeposits.filter(x => !x.rejected), x => x.liters) - sum(DB.invoices.filter(i => i.dyLiters), i => i.dyLiters));
function dySellOps(d, { date }, alloc = numberAllocator()) {
  const l = round2(num(d.liters)), p = round2(num(d.price)); if (!d.customerId || !(l > 0) || !(p > 0)) throw new Error('Isi pembeli (IPS), liter, dan harga');
  const st = dyStock(); if (l > st + 0.004) throw new Error(`Stok susu terkumpul hanya ${_nf.format(st)} liter`);
  return [{ coll: 'invoices', data: ind3Inv(d.customerId, date, [{ itemId: '', desc: `Susu segar ${_nf.format(l)} liter${d.memo ? ' — ' + d.memo : ''}`, qty: l, rate: p, taxable: false, incAcct: dyA('dy_rev') }], { taxRate: 0, dueDate: addDays(date, 14), dyLiters: l }, alloc) }];
}
function dyFeedOps(d, { date }, alloc = numberAllocator()) {
  const q = round2(num(d.qty)), r = round2(num(d.rate)), it = getItem(d.itemId); if (!d.vendorId || !it || !(q > 0) || !(r > 0)) throw new Error('Isi peternak, pakan, jumlah, dan harga');
  const on = qtyOnHand(it); if (q > on) throw new Error(`Stok ${it.name} hanya ${_nf.format(on)}`);
  return [{ coll: 'stockAdjustments', data: dyStockOut(it.id, q, date, dyA('dy_feed_cogs'), `Pakan ke ${partyName('vendors', d.vendorId)}`, { dyFeed: d.vendorId }, alloc) },
    { coll: 'journals', data: dyJ(date, `Pakan ${it.name} ${_nf.format(q)} × ${money(r)} — ${partyName('vendors', d.vendorId)}`, [{ acct: dyA('dy_rec'), debit: Math.round(q * r), partyId: d.vendorId }, { acct: dyA('dy_feed_rev'), credit: Math.round(q * r) }], { dyFeed: d.vendorId }, alloc) }];
}
function dyLoanOps(d, { date, bank }, alloc = numberAllocator()) {
  const a = round2(num(d.amount)), n = Math.round(num(d.periods)); if (!d.vendorId || !(a > 0) || !(n > 0)) throw new Error('Isi peternak, nilai kredit, dan jumlah periode angsuran'); if (!bank) throw new Error('Pilih akun kas');
  const L = { id: uid(), date, vendorId: d.vendorId, principal: a, per: Math.ceil(a / n), periods: n, paid: 0, memo: d.memo || 'Kredit sapi' };
  return [{ coll: 'journals', data: dyJ(date, `${L.memo} — ${partyName('vendors', d.vendorId)} (${n} periode)`, [{ acct: dyA('dy_rec'), debit: a, partyId: d.vendorId }, { acct: bank, credit: a }], { dyLoanId: L.id }, alloc) }, { coll: 'dyLoans', data: L }];
}
/* Tutup periode: potongan berurutan simpanan wajib → angsuran kredit → piutang pakan, dibatasi nilai susu */
function dyPeriodOps(from, to, { date }, alloc = numberAllocator(), cfg = dyCfg()) {
  if (!from || !to || from > to) throw new Error('Isi rentang periode');
  const D = DB.dyDeposits.filter(x => !x.periodId && x.date >= from && x.date <= to); if (!D.length) throw new Error('Tidak ada setoran yang belum diperhitungkan pada periode itu');
  const P = { id: uid(), from, to, date, farmers: [] }, ops = [], by = {};
  for (const x of D) (by[x.vendorId] = by[x.vendorId] || []).push(x);
  for (const [v, X] of Object.entries(by)) {
    const ok = X.filter(x => !x.rejected), liters = round2(sum(ok, x => x.liters)), gross = sum(ok, x => x.value);
    let room = gross; const take = a => { const t = Math.max(0, Math.min(room, Math.round(a))); room -= t; return t; };
    const saving = take(liters * num(cfg.savingPerL)); let inst = 0;
    for (const L of DB.dyLoans.filter(L => L.vendorId === v && L.paid < L.principal)) { const t = take(Math.min(L.per, L.principal - L.paid)); inst += t; if (t) ops.push({ coll: 'dyLoans', data: { ...L, paid: round2(L.paid + t) } }); }
    const loanLeft = sum(DB.dyLoans.filter(L => L.vendorId === v), L => L.principal - L.paid) - inst, feed = take(Math.max(0, dyPartyBal('dy_rec', v) - inst - loanLeft)), net = round2(gross - saving - inst - feed);
    if (gross > 0) ops.push({ coll: 'journals', data: dyJ(date, `Pembayaran susu ${fmtDate(from)}–${fmtDate(to)} — ${partyName('vendors', v)}: ${_nf.format(liters)} liter`, [{ acct: dyA('dy_milk_cost'), debit: gross }, { acct: dyA('coop_mand'), credit: saving, partyId: v }, { acct: dyA('dy_rec'), credit: inst + feed, partyId: v }, { acct: dyA('dy_pay'), credit: net, partyId: v }], { dyPeriodId: P.id }, alloc) });
    P.farmers.push({ vendorId: v, liters, rejected: round2(sum(X.filter(x => x.rejected), x => x.liters)), gross, saving, inst, feed, net, avgPrice: liters ? round2(gross / liters) : 0 });
    for (const x of X) ops.push({ coll: 'dyDeposits', data: { ...x, periodId: P.id } });
  }
  P.gross = sum(P.farmers, f => f.gross); P.net = sum(P.farmers, f => f.net);
  return [...ops, { coll: 'dyPeriods', data: P }];
}
function dyPayOps(vendorId, { date, bank }, alloc = numberAllocator()) {
  const a = dyPartyBal('dy_pay', vendorId, -1); if (!(a > 0)) throw new Error('Tidak ada pembayaran susu terutang'); if (!bank) throw new Error('Pilih akun kas');
  return [{ coll: 'journals', data: dyJ(date, `Bayar susu — ${partyName('vendors', vendorId)}`, [{ acct: dyA('dy_pay'), debit: a, partyId: vendorId }, { acct: bank, credit: a }], { dyPay: vendorId }, alloc) }];
}
function dyStats(month = todayISO().slice(0, 7)) {
  const M = DB.dyDeposits.filter(x => x.date.slice(0, 7) === month), ok = M.filter(x => !x.rejected), l = sum(ok, x => x.liters);
  return { liters: round2(l), rejected: round2(sum(M.filter(x => x.rejected), x => x.liters)), farmers: new Set(M.map(x => x.vendorId)).size, avgPrice: l ? round2(sum(ok, x => x.value) / l) : 0, fat: l ? round2(sum(ok, x => x.fat * x.liters) / l) : 0, ts: l ? round2(sum(ok, x => x.ts * x.liters) / l) : 0, stock: dyStock(), rec: acctBalance(dyA('dy_rec')), pay: acctBalance(dyA('dy_pay')), open: round2(sum(DB.dyDeposits.filter(x => !x.periodId && !x.rejected), x => x.value)) };
}

/* ---------- Broiler inti-plasma ---------- */
const BRO_DEF = { ipTiers: [[350, 300], [300, 150]], lossBorne: 'inti' };
const broCfg = () => ({ ...BRO_DEF, ...(DB.company.broiler || {}) });
const BRO_KIND = { doc: 'DOC', feed: 'Pakan', ovk: 'Obat, vaksin & kimia' };
function broCycleOps(d, { date }) {
  if (!d.vendorId || !(num(d.liveBuy) > 0) || !(num(d.capacity) > 0)) throw new Error('Isi plasma, kapasitas kandang, dan harga kontrak ayam hidup');
  if (DB.broCycles.some(c => c.vendorId === d.vendorId && c.status === 'open')) throw new Error(`${partyName('vendors', d.vendorId)} masih memiliki siklus berjalan`);
  const n = DB.broCycles.filter(c => c.vendorId === d.vendorId).length + 1;
  return [{ coll: 'broCycles', data: { id: uid(), number: `SKL-${String(DB.broCycles.length + 1).padStart(4, '0')}`, seq: n, vendorId: d.vendorId, start: date, capacity: num(d.capacity), liveBuy: num(d.liveBuy), status: 'open', inputs: [], harvests: [] } }];
}
function broSupplyOps(c, d, { date }, alloc = numberAllocator()) {
  if (c.status !== 'open') throw new Error('Siklus sudah ditutup'); if (!BRO_KIND[d.kind]) throw new Error('Pilih jenis sapronak');
  const it = getItem(d.itemId), q = round2(num(d.qty)), p = round2(num(d.price)); if (!it || !(q > 0) || !(p > 0)) throw new Error('Isi barang, jumlah, dan harga kontrak');
  const on = qtyOnHand(it); if (q > on) throw new Error(`Stok ${it.name} hanya ${_nf.format(on)}`);
  if (d.kind === 'doc' && sum(c.inputs.filter(i => i.kind === 'doc'), i => i.qty) + q > c.capacity * 1.05) throw new Error(`DOC melebihi kapasitas kandang ${_nf.format(c.capacity)} ekor (+5%)`);
  const v = Math.round(q * p), adj = dyStockOut(it.id, q, date, dyA('bro_cogs'), `${BRO_KIND[d.kind]} ke ${partyName('vendors', c.vendorId)} — ${c.number}`, { broCycleId: c.id }, alloc);
  return [{ coll: 'stockAdjustments', data: adj }, { coll: 'journals', data: dyJ(date, `${BRO_KIND[d.kind]} ${it.name} ${_nf.format(q)} × ${money(p)} — ${c.number}`, [{ acct: dyA('bro_rec'), debit: v, partyId: c.vendorId }, { acct: dyA('bro_input_rev'), credit: v }], { broCycleId: c.id }, alloc) },
    { coll: 'broCycles', data: { ...c, inputs: [...c.inputs, { date, kind: d.kind, itemId: it.id, qty: q, price: p, value: v }] } }];
}
function broHarvestOps(c, d, { date }, alloc = numberAllocator()) {
  if (c.status !== 'open') throw new Error('Siklus sudah ditutup'); const h = Math.round(num(d.heads)), kg = round2(num(d.kg)), it = getItem(d.itemId);
  if (!it || !(h > 0) || !(kg > 0)) throw new Error('Isi barang ayam hidup, jumlah ekor, dan berat panen');
  const doc = sum(c.inputs.filter(i => i.kind === 'doc'), i => i.qty), got = sum(c.harvests, x => x.heads); if (!doc) throw new Error('Belum ada DOC pada siklus ini'); if (got + h > doc) throw new Error(`Panen ${_nf.format(got + h)} ekor melebihi DOC ${_nf.format(doc)} ekor`);
  const v = Math.round(kg * c.liveBuy), adj = { id: uid(), number: alloc('stockAdjustment'), date, warehouseId: defaultWh()?.id, acct: dyA('bro_harvest'), memo: `Panen ${c.number} ${partyName('vendors', c.vendorId)}: ${_nf.format(h)} ekor ${_nf.format(kg)} kg`, broCycleId: c.id, created: new Date().toISOString(), lines: [{ itemId: it.id, counted: '', diff: kg, cost: c.liveBuy }] };
  const o = Math.max(0, qtyOnHand(it));
  return [{ coll: 'stockAdjustments', data: adj }, { coll: 'items', data: { ...it, cost: round2((o * num(it.cost) + kg * c.liveBuy) / (o + kg)) } }, { coll: 'broCycles', data: { ...c, harvests: [...c.harvests, { date, heads: h, kg, value: v, age: daysBetween(c.start, date) }] } }];
}
function broCalc(c, cfg = broCfg()) {
  const doc = sum(c.inputs.filter(i => i.kind === 'doc'), i => i.qty), feed = sum(c.inputs.filter(i => i.kind === 'feed'), i => i.qty), heads = sum(c.harvests, x => x.heads), kg = round2(sum(c.harvests, x => x.kg));
  const mort = doc ? round2((doc - heads) / doc * 100) : 0, bw = heads ? round2(kg / heads) : 0, fcr = kg ? round2(feed / kg) : 0;
  const age = heads ? round2(sum(c.harvests, x => x.age * x.heads) / heads) : 0, ip = fcr && age ? Math.round((100 - mort) * bw / (fcr * age) * 100) : 0;
  const tier = (cfg.ipTiers || []).slice().sort((a, b) => b[0] - a[0]).find(t => ip >= t[0]), bonus = Math.round(kg * (tier ? tier[1] : 0));
  const harvest = sum(c.harvests, x => x.value), inputs = sum(c.inputs, i => i.value);
  return { doc, feed, heads, kg, mort, bw, fcr, age, ip, bonusPerKg: tier ? tier[1] : 0, bonus, harvest, inputs, net: harvest + bonus - inputs };
}
function broSettleOps(c, { date }, alloc = numberAllocator(), cfg = broCfg()) {
  if (c.status !== 'open') throw new Error('Siklus sudah ditutup'); if (!c.harvests.length) throw new Error('Belum ada panen');
  const k = broCalc(c, cfg), loss = k.net < 0 ? -k.net : 0, inti = cfg.lossBorne !== 'plasma';
  const lines = [{ acct: dyA('bro_harvest'), debit: k.harvest }, { acct: dyA('bro_bonus'), debit: k.bonus }, { acct: dyA('bro_rec'), credit: loss && !inti ? k.harvest + k.bonus : k.inputs, partyId: c.vendorId }];
  if (k.net > 0) lines.push({ acct: dyA('bro_pay'), credit: k.net, partyId: c.vendorId }); if (loss && inti) lines.push({ acct: dyA('bro_loss'), debit: loss });
  return [{ coll: 'journals', data: dyJ(date, `Rekapitulasi ${c.number} ${partyName('vendors', c.vendorId)}: FCR ${_nf.format(k.fcr)}, IP ${k.ip}, ${k.net >= 0 ? 'hasil bersih ' + money(k.net) : 'rugi ' + money(loss) + (inti ? ' ditanggung inti' : ' dibawa sebagai piutang plasma')}`, lines, { broCycleId: c.id }, alloc) },
    { coll: 'broCycles', data: { ...c, status: 'settled', settledOn: date, result: { ...k, lossBorne: loss ? (inti ? 'inti' : 'plasma') : '' } } }];
}
function broPayOps(vendorId, { date, bank }, alloc = numberAllocator()) {
  const a = dyPartyBal('bro_pay', vendorId, -1); if (!(a > 0)) throw new Error('Tidak ada hasil bersih plasma terutang'); if (!bank) throw new Error('Pilih akun kas');
  return [{ coll: 'journals', data: dyJ(date, `Pembayaran hasil bersih plasma — ${partyName('vendors', vendorId)}`, [{ acct: dyA('bro_pay'), debit: a, partyId: vendorId }, { acct: bank, credit: a }], { broPay: vendorId }, alloc) }];
}
function broStats() {
  const O = DB.broCycles.filter(c => c.status === 'open'), S = DB.broCycles.filter(c => c.result), kg = sum(S, c => c.result.kg);
  return { open: O.length, pop: sum(O, c => sum(c.inputs.filter(i => i.kind === 'doc'), i => i.qty) - sum(c.harvests, x => x.heads)), settled: S.length, fcr: kg ? round2(sum(S, c => c.result.feed) / kg) : 0, ip: S.length ? Math.round(sum(S, c => c.result.ip) / S.length) : 0, rec: acctBalance(dyA('bro_rec')), pay: acctBalance(dyA('bro_pay')) };
}

/* ---------- Halaman ---------- */
function pageDairy() {
  const head = pageHead('Koperasi Susu', '', 'Setoran susu harian peternak dengan uji mutu, harga per liter menurut lemak/TS/TPC, penjualan ke industri pengolahan, pakan dan kredit sapi, serta tutup periode pembayaran peternak.') + indTabs('#/dairy');
  if (!indOn('susu')) return head + indGate('susu');
  const w = can('write'), mo = todayISO().slice(0, 7), K = dyStats(mo), c = dyCfg(), D = DB.dyDeposits.slice().sort((a, b) => b.date.localeCompare(a.date) || a.session.localeCompare(b.session)).slice(0, 40), P = DB.dyPeriods.slice().sort((a, b) => b.to.localeCompare(a.to)).slice(0, 4);
  const owed = [...new Set(DB.dyDeposits.map(x => x.vendorId))].filter(v => dyPartyBal('dy_pay', v, -1) > 0);
  return head + `<div class="filters">${w ? `<button class="btn primary" data-dy-dep>${icon('plus', 16)} Setoran susu</button><button class="btn" data-dy-sell>Jual ke IPS</button><button class="btn" data-dy-feed>Pakan ke peternak</button><button class="btn" data-dy-loan>Kredit sapi</button><button class="btn" data-dy-period>Tutup periode</button>${owed.length ? '<button class="btn" data-dy-pay>Bayar peternak</button>' : ''}` : ''}${can('admin') ? `<button class="btn" data-dy-cfg>${icon('gear', 16)} Harga & mutu</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Susu diterima ${periodName(mo)}</span><b>${_nf.format(K.liters)} L</b><small>${K.farmers} peternak · ditolak ${_nf.format(K.rejected)} L</small></div><div class="kpi"><span>Harga rata-rata</span><b>${money(K.avgPrice)}/L</b><small>lemak ${_nf.format(K.fat)}% · TS ${_nf.format(K.ts)}%</small></div><div class="kpi"><span>Stok susu belum dijual</span><b>${_nf.format(K.stock)} L</b></div><div class="kpi"><span>Setoran belum diperhitungkan</span><b>${money(K.open)}</b></div><div class="kpi"><span>Piutang peternak</span><b>${money(K.rec)}</b><small>utang bayar ${money(acctBalance(dyA('dy_pay')))}</small></div></div>` +
    dataTable([{ h: 'Tanggal', f: x => `${fmtDate(x.date)} <span class="muted small">${esc(x.session)}</span>` }, { h: 'Peternak', f: x => esc(partyName('vendors', x.vendorId)) }, { h: 'Liter', cls: 'num', f: x => _nf.format(x.liters) }, { h: 'Lemak / TS', f: x => `${_nf.format(x.fat)}% / ${_nf.format(x.ts)}%` }, { h: 'TPC', cls: 'num', f: x => x.tpc ? _nf.format(x.tpc) : '—' }, { h: 'Harga/L', cls: 'num', f: x => x.rejected ? '<span class="neg">Ditolak</span>' : money(x.price) }, { h: 'Nilai', cls: 'num', f: x => money(x.value) }, { h: '', f: x => x.periodId ? '<span class="muted small">diperhitungkan</span>' : '' }], D, { empty: 'Belum ada setoran.' }) +
    (P.length ? `<h3>Periode pembayaran</h3>` + P.map(p => `<p class="small"><b>${fmtDate(p.from)}–${fmtDate(p.to)}</b> · nilai susu ${money(p.gross)} · dibayar bersih ${money(p.net)}</p>` + dataTable([{ h: 'Peternak', f: f => esc(partyName('vendors', f.vendorId)) }, { h: 'Liter', cls: 'num', f: f => _nf.format(f.liters) }, { h: 'Rata-rata/L', cls: 'num', f: f => money(f.avgPrice) }, { h: 'Nilai susu', cls: 'num', f: f => money(f.gross) }, { h: 'Simpanan wajib', cls: 'num', f: f => money(f.saving) }, { h: 'Angsuran', cls: 'num', f: f => money(f.inst) }, { h: 'Pakan', cls: 'num', f: f => money(f.feed) }, { h: 'Bersih', cls: 'num', f: f => `<b>${money(f.net)}</b>` }], p.farmers)).join('') : '') +
    `<p class="muted small">Harga dasar ${money(c.basePrice)}/L pada lemak ${_nf.format(c.stdFat)}% dan TS ${_nf.format(c.stdTs)}%; ± ${money(c.fatStep)} per 0,1% lemak dan ± ${money(c.tsStep)} per 0,1% TS; potongan ${money(c.tpcPenalty)}/L bila TPC di atas ${_nf.format(c.tpcLimit)}, ditolak bila ≥ ${_nf.format(c.tpcReject)}. Simpanan wajib ${money(c.savingPerL)}/L dipotong saat tutup periode, lalu angsuran kredit dan piutang pakan (maksimal sebesar nilai susu). Susu segar bukan objek PPN.</p>`;
}
function pageBroiler() {
  const head = pageHead('Kemitraan Ayam Broiler', '', 'Siklus pemeliharaan per plasma dengan harga kontrak, pengiriman sapronak sebagai piutang plasma, panen yang dibeli inti, FCR, deplesi, Indeks Performa, bonus kinerja, dan hasil bersih plasma.') + indTabs('#/broiler');
  if (!indOn('broiler')) return head + indGate('broiler');
  const w = can('write'), K = broStats(), c = broCfg(), C = DB.broCycles.slice().sort((a, b) => b.number.localeCompare(a.number)).slice(0, 40), owed = [...new Set(DB.broCycles.map(x => x.vendorId))].filter(v => dyPartyBal('bro_pay', v, -1) > 0);
  return head + `<div class="filters">${w ? `<button class="btn primary" data-bro-new>${icon('plus', 16)} Siklus baru</button>${owed.length ? '<button class="btn" data-bro-pay>Bayar plasma</button>' : ''}` : ''}${can('admin') ? `<button class="btn" data-bro-cfg>${icon('gear', 16)} Kontrak</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Siklus berjalan</span><b>${K.open}</b><small>populasi ${_nf.format(K.pop)} ekor</small></div><div class="kpi"><span>Siklus selesai</span><b>${K.settled}</b></div><div class="kpi"><span>FCR rata-rata</span><b>${_nf.format(K.fcr)}</b></div><div class="kpi"><span>IP rata-rata</span><b>${K.ip}</b></div><div class="kpi"><span>Piutang plasma</span><b>${money(K.rec)}</b><small>utang hasil bersih ${money(acctBalance(dyA('bro_pay')))}</small></div></div>` +
    dataTable([{ h: 'Siklus', f: x => `<b>${esc(x.number)}</b> ${esc(partyName('vendors', x.vendorId))}<div class="muted small">mulai ${fmtDate(x.start)} · kapasitas ${_nf.format(x.capacity)} · ayam hidup ${money(x.liveBuy)}/kg</div>` },
      { h: 'Sapronak', f: x => Object.keys(BRO_KIND).map(k => { const I = x.inputs.filter(i => i.kind === k); return I.length ? `${BRO_KIND[k]} ${_nf.format(sum(I, i => i.qty))}` : ''; }).filter(Boolean).join(' · ') + `<div class="muted small">${money(sum(x.inputs, i => i.value))}</div>` },
      { h: 'Panen', f: x => x.harvests.length ? `${_nf.format(sum(x.harvests, h => h.heads))} ekor · ${_nf.format(sum(x.harvests, h => h.kg))} kg<div class="muted small">${money(sum(x.harvests, h => h.value))}</div>` : '—' },
      { h: 'Kinerja', f: x => { const k = x.result || broCalc(x); return k.kg ? `FCR ${_nf.format(k.fcr)} · deplesi ${_nf.format(k.mort)}% · BW ${_nf.format(k.bw)} kg · umur ${_nf.format(k.age)} hr<div class="small"><b>IP ${k.ip}</b>${k.bonusPerKg ? ` · bonus ${money(k.bonusPerKg)}/kg` : ''}</div>` : '—'; } },
      { h: 'Hasil bersih', cls: 'num', f: x => x.result ? `<span class="${x.result.net < 0 ? 'neg' : ''}">${money(x.result.net)}</span>${x.result.lossBorne ? `<div class="muted small">rugi ditanggung ${x.result.lossBorne}</div>` : ''}` : '' },
      { h: '', cls: 'right', f: x => w && x.status === 'open' ? `<button class="btn sm" data-bro-sup="${x.id}">Kirim sapronak</button><button class="btn sm" data-bro-hv="${x.id}">Panen</button>${x.harvests.length ? `<button class="btn sm primary" data-bro-set="${x.id}">Rekapitulasi</button>` : ''}` : '' }], C, { empty: 'Belum ada siklus.' }) +
    `<p class="muted small">IP = (100 − deplesi%) × bobot rata-rata (kg) ÷ (FCR × umur panen) × 100. Bonus per kg: ${(c.ipTiers || []).map(t => `IP ≥ ${t[0]} → ${money(t[1])}`).join(', ')}. Hasil bersih plasma = nilai panen + bonus − sapronak; rugi ${c.lossBorne === 'plasma' ? 'dibawa sebagai piutang plasma ke siklus berikutnya' : 'ditanggung inti'}. Sapronak keluar dari persediaan inti; ayam hidup hasil panen masuk persediaan pada harga kontrak.</p>`;
}

const cnBanks = () => DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
const cnModal = (title, body, run) => { const m = openModal({ title, body: `<form data-cnf class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-cnf]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const cnDate = (n = 'date', l = 'Tanggal', v = todayISO()) => field(l, `<input class="input" type="date" name="${n}" value="${v}">`);
const cnBank = () => field('Akun kas / bank', `<select class="input" name="bank">${options(cnBanks(), cnBanks()[0]?.id, { label: acctLabel })}</select>`);
const cnNum = (label, name, val = '', step = 'any') => field(label, `<input class="input num" type="number" step="${step}" name="${name}" value="${val}">`);
const cnVend = (name, label, list = DB.vendors.filter(v => v.active !== false)) => field(label, `<select class="input" name="${name}">${options(list, '', { blank: 'Pilih' })}</select>`);
const cnItem = (name, label) => field(label, `<select class="input" name="${name}">${options(DB.items.filter(i => i.type === 'inventory' && i.active !== false), '', { blank: 'Pilih' })}</select>`);
CLICK_EXT.push(
  ['[data-dy-dep]', (x, e, { W }) => W(() => cnModal('Setoran susu', `${cnDate()}${field('Sesi', '<select class="input" name="session"><option value="pagi">Pagi</option><option value="sore">Sore</option></select>')}${cnVend('vendorId', 'Peternak *')}${cnNum('Liter *', 'liters')}${cnNum('Lemak (%) *', 'fat')}${cnNum('TS (%) *', 'ts')}${cnNum('TPC (cfu/ml)', 'tpc')}`,
    f => { const ops = dyDepositOps({ vendorId: f.vendorId.value, session: f.session.value, liters: f.liters.value, fat: f.fat.value, ts: f.ts.value, tpc: f.tpc.value }, { date: f.date.value }), x2 = ops[0].data; return [ops, 'Setoran susu', x2.rejected ? 'Susu ditolak (TPC di atas batas) — tetap dicatat' : `Setoran dicatat — ${money(x2.price)}/L`, f.date.value]; }))],
  ['[data-dy-sell]', (x, e, { W }) => W(() => cnModal('Penjualan susu ke IPS', `${cnDate()}${field('Pembeli (IPS) *', `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih' })}</select>`)}${cnNum(`Liter (stok ${_nf.format(dyStock())}) *`, 'liters')}${cnNum('Harga per liter *', 'price')}${field('Keterangan', '<input class="input" name="memo">', 'span2')}`,
    f => [dySellOps({ customerId: f.customerId.value, liters: f.liters.value, price: f.price.value, memo: f.memo.value.trim() }, { date: f.date.value }), 'Penjualan susu', 'Faktur penjualan susu dibuat', f.date.value]))],
  ['[data-dy-feed]', (x, e, { W }) => W(() => cnModal('Pakan ke peternak', `${cnDate()}${cnVend('vendorId', 'Peternak *')}${cnItem('itemId', 'Pakan *')}${cnNum('Jumlah *', 'qty')}${cnNum('Harga jual *', 'rate')}`,
    f => [dyFeedOps({ vendorId: f.vendorId.value, itemId: f.itemId.value, qty: f.qty.value, rate: f.rate.value }, { date: f.date.value }), 'Pakan peternak', 'Pakan dicatat sebagai piutang peternak', f.date.value]))],
  ['[data-dy-loan]', (x, e, { W }) => W(() => cnModal('Kredit sapi', `${cnDate()}${cnVend('vendorId', 'Peternak *')}${cnNum('Nilai kredit *', 'amount')}${cnNum('Jumlah periode angsuran *', 'periods', 24)}${field('Keterangan', '<input class="input" name="memo" value="Kredit sapi">')}${cnBank()}`,
    f => [dyLoanOps({ vendorId: f.vendorId.value, amount: f.amount.value, periods: f.periods.value, memo: f.memo.value.trim() }, { date: f.date.value, bank: f.bank.value }), 'Kredit sapi', 'Kredit sapi dicatat', f.date.value]))],
  ['[data-dy-period]', (x, e, { W }) => W(() => { const open = DB.dyDeposits.filter(d => !d.periodId).map(d => d.date).sort(); cnModal('Tutup periode pembayaran susu', `${cnDate('from', 'Dari', open[0] || todayISO())}${cnDate('to', 'Sampai', open[open.length - 1] || todayISO())}${cnDate('date', 'Tanggal jurnal')}`,
    f => [dyPeriodOps(f.from.value, f.to.value, { date: f.date.value }), 'Periode susu', 'Periode pembayaran ditutup', f.date.value]); })],
  ['[data-dy-pay]', (x, e, { W }) => W(() => { const V = [...new Set(DB.dyDeposits.map(d => d.vendorId))].filter(v => dyPartyBal('dy_pay', v, -1) > 0);
    cnModal('Bayar peternak', `${cnDate()}${field('Peternak', `<select class="input" name="vendorId">${V.map(v => `<option value="${v}">${esc(partyName('vendors', v))} — ${money(dyPartyBal('dy_pay', v, -1))}</option>`).join('')}</select>`, 'span2')}${cnBank()}`, f => [dyPayOps(f.vendorId.value, { date: f.date.value, bank: f.bank.value }), 'Bayar peternak', 'Pembayaran susu dicatat', f.date.value]); })],
  ['[data-dy-cfg]', (x, e, { A }) => A(() => { const c = dyCfg(); cnModal('Harga & mutu susu', `${cnNum('Harga dasar/L', 'base', c.basePrice)}${cnNum('Lemak standar (%)', 'sf', c.stdFat)}${cnNum('Insentif per 0,1% lemak', 'fs', c.fatStep)}${cnNum('TS standar (%)', 'st', c.stdTs)}${cnNum('Insentif per 0,1% TS', 'ts', c.tsStep)}${cnNum('Batas TPC potongan', 'tl', c.tpcLimit)}${cnNum('Potongan TPC per L', 'tp', c.tpcPenalty)}${cnNum('Batas TPC ditolak', 'tr', c.tpcReject)}${cnNum('Simpanan wajib per L', 'sv', c.savingPerL)}`,
    f => { saveCompany({ ...DB.company, dairy: { basePrice: num(f.base.value), stdFat: num(f.sf.value), fatStep: num(f.fs.value), stdTs: num(f.st.value), tsStep: num(f.ts.value), tpcLimit: num(f.tl.value), tpcPenalty: num(f.tp.value), tpcReject: num(f.tr.value), savingPerL: num(f.sv.value) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
  ['[data-bro-new]', (x, e, { W }) => W(() => cnModal('Siklus baru', `${cnDate()}${cnVend('vendorId', 'Plasma *')}${cnNum('Kapasitas kandang (ekor) *', 'cap')}${cnNum('Harga kontrak ayam hidup per kg *', 'live')}`,
    f => [broCycleOps({ vendorId: f.vendorId.value, capacity: f.cap.value, liveBuy: f.live.value }, { date: f.date.value }), 'Siklus broiler', 'Siklus dibuat']))],
  ['[data-bro-sup]', (x, e, { W }) => W(() => { const c = byId('broCycles', x.dataset.broSup); cnModal(`Kirim sapronak — ${c.number}`, `${cnDate()}${field('Jenis *', `<select class="input" name="kind">${Object.entries(BRO_KIND).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${cnItem('itemId', 'Barang *')}${cnNum('Jumlah *', 'qty')}${cnNum('Harga kontrak *', 'price')}`,
    f => [broSupplyOps(c, { kind: f.kind.value, itemId: f.itemId.value, qty: f.qty.value, price: f.price.value }, { date: f.date.value }), 'Sapronak', 'Sapronak dikirim', f.date.value]); })],
  ['[data-bro-hv]', (x, e, { W }) => W(() => { const c = byId('broCycles', x.dataset.broHv); cnModal(`Panen — ${c.number}`, `${cnDate()}${cnItem('itemId', 'Barang ayam hidup *')}${cnNum('Jumlah ekor *', 'heads')}${cnNum('Berat total (kg) *', 'kg')}`,
    f => [broHarvestOps(c, { itemId: f.itemId.value, heads: f.heads.value, kg: f.kg.value }, { date: f.date.value }), 'Panen broiler', 'Panen dicatat', f.date.value]); })],
  ['[data-bro-set]', (x, e, { W }) => W(() => { const c = byId('broCycles', x.dataset.broSet), k = broCalc(c); cnModal(`Rekapitulasi — ${c.number}`, `${cnDate()}<p class="small span3">Deplesi ${_nf.format(k.mort)}% · FCR ${_nf.format(k.fcr)} · BW ${_nf.format(k.bw)} kg · umur ${_nf.format(k.age)} hari · <b>IP ${k.ip}</b><br>Panen ${money(k.harvest)} + bonus ${money(k.bonus)} − sapronak ${money(k.inputs)} = <b>${money(k.net)}</b></p>`,
    f => [broSettleOps(c, { date: f.date.value }), 'Rekapitulasi plasma', 'Siklus direkapitulasi', f.date.value]); })],
  ['[data-bro-pay]', (x, e, { W }) => W(() => { const V = [...new Set(DB.broCycles.map(c => c.vendorId))].filter(v => dyPartyBal('bro_pay', v, -1) > 0);
    cnModal('Bayar hasil bersih plasma', `${cnDate()}${field('Plasma', `<select class="input" name="vendorId">${V.map(v => `<option value="${v}">${esc(partyName('vendors', v))} — ${money(dyPartyBal('bro_pay', v, -1))}</option>`).join('')}</select>`, 'span2')}${cnBank()}`, f => [broPayOps(f.vendorId.value, { date: f.date.value, bank: f.bank.value }), 'Bayar plasma', 'Hasil bersih dibayar', f.date.value]); })],
  ['[data-bro-cfg]', (x, e, { A }) => A(() => { const c = broCfg(); cnModal('Kontrak kemitraan', `${field('Tingkat bonus (IP:Rp/kg, …)', `<input class="input" name="tiers" value="${(c.ipTiers || []).map(t => t.join(':')).join(', ')}">`, 'span2')}${field('Rugi ditanggung', `<select class="input" name="loss"><option value="inti" ${c.lossBorne !== 'plasma' ? 'selected' : ''}>Inti</option><option value="plasma" ${c.lossBorne === 'plasma' ? 'selected' : ''}>Plasma (dibawa sebagai piutang)</option></select>`)}`,
    f => { const tiers = f.tiers.value.split(',').map(s => s.trim()).filter(Boolean).map(s => { const [a, b] = s.split(':').map(Number); if (isNaN(a) || isNaN(b)) throw new Error(`Format "${s}" salah — gunakan IP:Rp`); return [a, b]; }); saveCompany({ ...DB.company, broiler: { ipTiers: tiers, lossBorne: f.loss.value } }).then(refresh); return [[], '', 'Disimpan']; }); })],
);
