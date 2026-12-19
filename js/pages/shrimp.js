/* =========================================================
   Batch DG — Tambak udang vaname & hidroponik
   1. Tambak udang: kolam & siklus budidaya; tebar benur, pakan (persediaan rata-rata), obat/listrik/
      tenaga dikapitalisasi ke persediaan udang dalam kolam; sampling ABW & SR → taksiran biomassa dan
      FCR; panen parsial (HPP = biaya siklus × kg panen ÷ (kg panen + taksiran biomassa tersisa)) dan
      panen total (seluruh sisa biaya); harga menurut size (ekor/kg); gagal panen → sisa biaya dihapus
   2. Hidroponik: rak dengan lubang tanam; siklus tanam per rak (benih, rockwool, nutrisi AB mix &
      biaya lain dikapitalisasi); panen → persediaan sayur per kg (rata-rata per jenis); penjualan B2B;
      langganan sayur mingguan dibayar di muka dan diakui per pengiriman; afkir; berhenti → refund sisa minggu
   ========================================================= */
Object.assign(IND_MODS, {
  udg: ['Tambak udang', 'Siklus per kolam: benur, pakan & obat dikapitalisasi, sampling ABW/SR, biomassa & FCR, panen parsial/total per size, gagal panen.', '#/shrimp-pond'],
  hdp: ['Hidroponik', 'Siklus tanam per rak dengan benih, rockwool & nutrisi, panen per kg, penjualan B2B, langganan sayur mingguan dibayar di muka, afkir.', '#/hydroponics'],
});
Object.assign(IND_ACCTS, {
  udg: [['1-1285', 'Persediaan Udang dalam Kolam', 'oca', 'udg_bio'], ['1-1286', 'Persediaan Pakan Udang', 'oca', 'udg_feed'], ['4-4147', 'Penjualan Udang', 'income', 'udg_sale'], ['5-5090', 'HPP Udang', 'cogs', 'udg_cogs'], ['6-6072', 'Kerugian Gagal Panen Udang', 'expense', 'udg_loss']],
  hdp: [['1-1287', 'Tanaman Hidroponik dalam Proses', 'oca', 'hdp_wip'], ['1-1288', 'Persediaan Sayur Hidroponik', 'oca', 'hdp_fg'], ['2-2205', 'Langganan Sayur Diterima di Muka', 'ocl', 'hdp_sub'], ['4-4148', 'Penjualan Sayur Hidroponik', 'income', 'hdp_sale'], ['5-5091', 'HPP Sayur Hidroponik', 'cogs', 'hdp_cogs'], ['6-6073', 'Beban Sayur Afkir', 'expense', 'hdp_waste']],
});
const udgA = k => sysAcct(k)?.id || '';
const udgJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });
/* Rata-rata bergerak dari peristiwa masuk (t 0) & keluar (t 1) */
const udgAvg = E => { let q = 0, v = 0; for (const e of E.sort((a, b) => a.date.localeCompare(b.date) || a.t - b.t)) { q = round2(q + e.q); v = round2(v + e.v); } return { qty: q, value: v, avg: q > 0 ? round2(v / q) : 0 }; };

/* ---------- Tambak udang ---------- */
const UDG_DEF = { prices: { 30: 95000, 40: 85000, 50: 75000, 60: 68000, 70: 62000, 80: 57000, 100: 50000 } };
const udgCfg = () => { const c = DB.company.udg || {}; return { ...UDG_DEF, ...c, prices: { ...UDG_DEF.prices, ...(c.prices || {}) } }; };
/* Harga size: size kecil = udang besar; pakai kelas size terkecil yang ≥ size panen, di atas kelas terbesar pakai harga kelas terbesar */
const udgPrice = (size, cfg = udgCfg()) => { const K = Object.keys(cfg.prices).map(Number).sort((a, b) => a - b), k = K.find(x => x >= size) ?? K[K.length - 1]; return num(cfg.prices[k]); };
function udgPondOps({ code, area }) {
  const a = round2(num(area)); if (!code || !(a > 0)) throw new Error('Isi kode kolam dan luas'); if (DB.udgPonds.some(p => p.code.toLowerCase() === code.toLowerCase())) throw new Error(`Kolam ${code} sudah ada`);
  return [{ coll: 'udgPonds', data: { id: uid(), code, area: a } }];
}
const udgFeedStock = (upto = '9999-12-31') => udgAvg([...DB.udgBuys.map(b => ({ date: b.date, t: 0, q: b.kg, v: b.amount })), ...DB.udgFeeds.map(f => ({ date: f.date, t: 1, q: -f.kg, v: -f.cost }))].filter(e => e.date <= upto));
function udgBuyOps({ date, kg, amount, bank, vendorId }, alloc = numberAllocator()) {
  const k = round2(num(kg)), a = round2(num(amount)); if (!(k > 0) || !(a > 0)) throw new Error('Isi berat dan nilai pakan'); if (!bank) throw new Error('Pilih akun kas');
  const b = { id: uid(), date, kg: k, amount: a, vendorId: vendorId || '' };
  return [{ coll: 'journals', data: udgJ(date, `Beli pakan udang ${_nf.format(k)} kg`, [{ acct: udgA('udg_feed'), debit: a }, { acct: bank, credit: a, ...(vendorId ? { partyId: vendorId } : {}) }], { udgBuyId: b.id }, alloc) }, { coll: 'udgBuys', data: b }];
}
const udgActive = pondId => DB.udgCycles.find(c => c.pondId === pondId && c.status === 'active');
function udgStartOps({ date, pondId, fry, fryCost, bank }, alloc = numberAllocator()) {
  const p = byId('udgPonds', pondId), n = Math.round(num(fry)), c0 = round2(num(fryCost)); if (!p) throw new Error('Pilih kolam'); const o = udgActive(pondId); if (o) throw new Error(`Kolam ${p.code} masih dalam siklus ${o.number}`);
  if (!(n > 0) || !(c0 > 0)) throw new Error('Isi jumlah dan biaya benur'); if (!bank) throw new Error('Pilih akun kas');
  const c = { id: uid(), number: `SK-${String(DB.udgCycles.length + 1).padStart(4, '0')}`, date, pondId, fry: n, fryCost: c0, status: 'active' };
  return [{ coll: 'journals', data: udgJ(date, `Tebar benur ${_nf.format(n)} ekor — kolam ${p.code} ${c.number}`, [{ acct: udgA('udg_bio'), debit: c0 }, { acct: bank, credit: c0 }], { udgCycleId: c.id }, alloc) }, { coll: 'udgCycles', data: c }];
}
const udgCost = id => { const c = byId('udgCycles', id); return round2((c?.fryCost || 0) + sum(DB.udgFeeds.filter(f => f.cycleId === id), f => f.cost) + sum(DB.udgCosts.filter(x => x.cycleId === id), x => x.amount) - sum(DB.udgHarvests.filter(h => h.cycleId === id), h => h.cogs)); };
const udgFeedKg = id => round2(sum(DB.udgFeeds.filter(f => f.cycleId === id), f => f.kg));
const udgHarvKg = id => round2(sum(DB.udgHarvests.filter(h => h.cycleId === id), h => h.kg));
const udgHarvTail = id => Math.round(sum(DB.udgHarvests.filter(h => h.cycleId === id), h => h.kg * h.size));
function udgFeedOps(c, { date, kg }, alloc = numberAllocator()) {
  if (c.status !== 'active') throw new Error(`Siklus ${c.number} sudah ditutup`); if (date < c.date) throw new Error('Tanggal sebelum tebar benur');
  const k = round2(num(kg)), S = udgFeedStock(date); if (!(k > 0)) throw new Error('Isi pakan terpakai (kg)'); if (k > S.qty + 0.004) throw new Error(`Stok pakan hanya ${_nf.format(S.qty)} kg`);
  const cost = round2(k >= S.qty - 0.004 ? S.value : k * S.avg), f = { id: uid(), cycleId: c.id, date, kg: k, cost };
  return [{ coll: 'journals', data: udgJ(date, `Pakan ${_nf.format(k)} kg — ${c.number}`, [{ acct: udgA('udg_bio'), debit: cost }, { acct: udgA('udg_feed'), credit: cost }], { udgFeedId: f.id }, alloc) }, { coll: 'udgFeeds', data: f }];
}
function udgCostOps(c, { date, desc, amount, bank }, alloc = numberAllocator()) {
  const a = round2(num(amount)); if (c.status !== 'active') throw new Error(`Siklus ${c.number} sudah ditutup`); if (!desc || !(a > 0)) throw new Error('Isi keterangan dan nilai biaya'); if (!bank) throw new Error('Pilih akun kas');
  const x = { id: uid(), cycleId: c.id, date, desc, amount: a };
  return [{ coll: 'journals', data: udgJ(date, `${desc} — ${c.number}`, [{ acct: udgA('udg_bio'), debit: a }, { acct: bank, credit: a }], { udgCostId: x.id }, alloc) }, { coll: 'udgCosts', data: x }];
}
/* Sampling: ABW (gram/ekor) & SR (%) → taksiran biomassa tersisa = benur × SR − ekor yang sudah dipanen, × ABW */
function udgSampleOps(c, { date, abw, sr }) {
  const w = round2(num(abw)), s = round2(num(sr)); if (c.status !== 'active') throw new Error(`Siklus ${c.number} sudah ditutup`); if (!(w > 0)) throw new Error('Isi ABW (gram)'); if (!(s > 0 && s <= 100)) throw new Error('SR 1–100%');
  const alive = Math.max(0, Math.round(c.fry * s / 100) - udgHarvTail(c.id)), bio = round2(alive * w / 1000), fcr = bio + udgHarvKg(c.id) > 0 ? round2(udgFeedKg(c.id) / (bio + udgHarvKg(c.id))) : 0;
  return [{ coll: 'udgSamples', data: { id: uid(), cycleId: c.id, date, abw: w, sr: s, alive, bio, fcr, doc: Math.round((new Date(date) - new Date(c.date)) / 864e5) } }];
}
const udgLastSample = id => DB.udgSamples.filter(s => s.cycleId === id).sort((a, b) => b.date.localeCompare(a.date))[0];
/* Taksiran biomassa saat ini = biomassa sampling terakhir − panen yang dicatat sesudah sampling itu */
const udgBioNow = id => { const S = udgLastSample(id); return S ? round2(S.bio - sum(DB.udgHarvests.filter(h => h.sampleId === S.id), h => h.kg)) : 0; };
function udgHarvestOps(c, { date, kg, size, price, customerId, final }, alloc = numberAllocator(), cfg = udgCfg()) {
  if (c.status !== 'active') throw new Error(`Siklus ${c.number} sudah ditutup`); const k = round2(num(kg)), z = round2(num(size)); if (!customerId) throw new Error('Pilih pembeli'); if (!(k > 0) || !(z > 0)) throw new Error('Isi berat panen dan size (ekor/kg)');
  const p = round2(num(price) || udgPrice(z, cfg)), cost = udgCost(c.id); let cogs;
  if (final) cogs = cost;
  else { const S = udgLastSample(c.id); if (!S) throw new Error('Catat sampling sebelum panen parsial'); const bio = udgBioNow(c.id); if (!(bio - k > 0)) throw new Error(`Panen ${_nf.format(k)} kg melebihi taksiran biomassa ${_nf.format(bio)} kg — catat sebagai panen total`); cogs = round2(cost * k / bio); }
  const inv = ind3Inv(customerId, date, [{ itemId: '', desc: `Udang vaname size ${_nf.format(z)} — ${_nf.format(k)} kg (${c.number})`, qty: k, rate: p, taxable: false, incAcct: udgA('udg_sale') }], { taxRate: 0, udgCycleId: c.id }, alloc);
  const h = { id: uid(), cycleId: c.id, date, kg: k, size: z, price: p, amount: round2(k * p), cogs, final: !!final, invoiceId: inv.id, sampleId: udgLastSample(c.id)?.id || '' }, ops = [{ coll: 'invoices', data: inv }, { coll: 'journals', data: udgJ(date, `HPP panen ${c.number} ${_nf.format(k)} kg`, [{ acct: udgA('udg_cogs'), debit: cogs }, { acct: udgA('udg_bio'), credit: cogs }], { udgHarvestId: h.id }, alloc) }, { coll: 'udgHarvests', data: h }];
  if (final) { const kgT = round2(udgHarvKg(c.id) + k), tail = udgHarvTail(c.id) + Math.round(k * z); ops.push({ coll: 'udgCycles', data: { ...c, status: 'done', closed: date, kg: kgT, srAct: round2(tail / c.fry * 100), fcr: round2(udgFeedKg(c.id) / kgT), doc: Math.round((new Date(date) - new Date(c.date)) / 864e5) } }); }
  return ops;
}
/* Gagal panen (penyakit): seluruh sisa biaya siklus dihapus sebagai kerugian */
function udgFailOps(c, { date, reason }, alloc = numberAllocator()) {
  if (c.status !== 'active') throw new Error(`Siklus ${c.number} sudah ditutup`); if (!reason) throw new Error('Isi penyebab gagal panen'); const cost = udgCost(c.id);
  return [{ coll: 'journals', data: udgJ(date, `Gagal panen ${c.number} — ${reason}`, [{ acct: udgA('udg_loss'), debit: cost }, { acct: udgA('udg_bio'), credit: cost }], { udgCycleId: c.id }, alloc) }, { coll: 'udgCycles', data: { ...c, status: 'failed', closed: date, reason, loss: cost } }];
}

/* ---------- Hidroponik ---------- */
const HDP_DEF = { crops: { selada: 'Selada', pakcoy: 'Pakcoy', kangkung: 'Kangkung', bayam: 'Bayam' } };
const hdpCfg = () => { const c = DB.company.hdp || {}; return { ...HDP_DEF, ...c, crops: { ...HDP_DEF.crops, ...(c.crops || {}) } }; };
function hdpRackOps({ code, holes }) {
  const h = Math.round(num(holes)); if (!code || !(h > 0)) throw new Error('Isi kode rak dan jumlah lubang tanam'); if (DB.hdpRacks.some(r => r.code.toLowerCase() === code.toLowerCase())) throw new Error(`Rak ${code} sudah ada`);
  return [{ coll: 'hdpRacks', data: { id: uid(), code, holes: h } }];
}
const hdpActive = rackId => DB.hdpPlants.find(p => p.rackId === rackId && p.status === 'growing');
function hdpPlantOps({ date, rackId, crop, holes, seedCost, bank }, alloc = numberAllocator(), cfg = hdpCfg()) {
  const r = byId('hdpRacks', rackId), h = Math.round(num(holes)), c0 = round2(num(seedCost)); if (!r) throw new Error('Pilih rak'); if (!cfg.crops[crop]) throw new Error('Pilih jenis sayur');
  const o = hdpActive(rackId); if (o) throw new Error(`Rak ${r.code} masih ditanami (${o.number})`); if (!(h > 0 && h <= r.holes)) throw new Error(`Lubang tanam 1–${r.holes}`); if (!(c0 > 0)) throw new Error('Isi biaya benih & rockwool'); if (!bank) throw new Error('Pilih akun kas');
  const p = { id: uid(), number: `HT-${String(DB.hdpPlants.length + 1).padStart(4, '0')}`, date, rackId, crop, holes: h, seedCost: c0, costs: [], status: 'growing' };
  return [{ coll: 'journals', data: udgJ(date, `Tanam ${cfg.crops[crop]} ${h} lubang — rak ${r.code} ${p.number}`, [{ acct: udgA('hdp_wip'), debit: c0 }, { acct: bank, credit: c0 }], { hdpPlantId: p.id }, alloc) }, { coll: 'hdpPlants', data: p }];
}
const hdpWip = p => round2(p.seedCost + sum(p.costs, c => c.amount));
function hdpCostOps(p, { date, kind, amount, bank }, alloc = numberAllocator()) {
  const a = round2(num(amount)); if (p.status !== 'growing') throw new Error(`${p.number} sudah dipanen`); if (!kind || !(a > 0)) throw new Error('Isi jenis dan nilai biaya'); if (!bank) throw new Error('Pilih akun kas');
  return [{ coll: 'journals', data: udgJ(date, `${kind} — ${p.number}`, [{ acct: udgA('hdp_wip'), debit: a }, { acct: bank, credit: a }], { hdpPlantId: p.id }, alloc) }, { coll: 'hdpPlants', data: { ...p, costs: [...p.costs, { date, kind, amount: a }] } }];
}
function hdpHarvestOps(p, { date, kg }, alloc = numberAllocator()) {
  const k = round2(num(kg)); if (p.status !== 'growing') throw new Error(`${p.number} sudah dipanen`); if (date < p.date) throw new Error('Tanggal sebelum tanam'); if (!(k > 0)) throw new Error('Isi hasil panen (kg)');
  const cost = hdpWip(p);
  return [{ coll: 'journals', data: udgJ(date, `Panen ${p.number} ${_nf.format(k)} kg`, [{ acct: udgA('hdp_fg'), debit: cost }, { acct: udgA('hdp_wip'), credit: cost }], { hdpPlantId: p.id }, alloc) },
    { coll: 'hdpPlants', data: { ...p, status: 'harvested', harvested: date, kg: k, cost, perKg: round2(cost / k), perHole: round2(k * 1000 / p.holes), days: Math.round((new Date(date) - new Date(p.date)) / 864e5) } }];
}
const hdpStock = (crop, upto = '9999-12-31') => udgAvg([...DB.hdpPlants.filter(p => p.crop === crop && p.status === 'harvested').map(p => ({ date: p.harvested, t: 0, q: p.kg, v: p.cost })), ...DB.hdpOuts.filter(o => o.crop === crop).map(o => ({ date: o.date, t: 1, q: -o.kg, v: -o.cost }))].filter(e => e.date <= upto));
const hdpOut = (crop, kg, date) => { const S = hdpStock(crop, date), k = round2(num(kg)); if (k > S.qty + 0.004) throw new Error(`Stok ${hdpCfg().crops[crop] || crop} hanya ${_nf.format(S.qty)} kg`); return round2(k >= S.qty - 0.004 ? S.value : k * S.avg); };
function hdpSellOps({ date, customerId, crop, kg, price }, alloc = numberAllocator(), cfg = hdpCfg()) {
  const k = round2(num(kg)), p = round2(num(price)); if (!customerId) throw new Error('Pilih pembeli'); if (!cfg.crops[crop]) throw new Error('Pilih jenis sayur'); if (!(k > 0) || !(p > 0)) throw new Error('Isi berat dan harga per kg');
  const cost = hdpOut(crop, k, date), inv = ind3Inv(customerId, date, [{ itemId: '', desc: `${cfg.crops[crop]} hidroponik ${_nf.format(k)} kg`, qty: k, rate: p, taxable: false, incAcct: udgA('hdp_sale') }], { taxRate: 0 }, alloc), o = { id: uid(), date, crop, kg: k, cost, kind: 'sale', invoiceId: inv.id, customerId };
  return [{ coll: 'invoices', data: inv }, { coll: 'journals', data: udgJ(date, `HPP ${cfg.crops[crop]} ${_nf.format(k)} kg`, [{ acct: udgA('hdp_cogs'), debit: cost }, { acct: udgA('hdp_fg'), credit: cost }], { hdpOutId: o.id }, alloc) }, { coll: 'hdpOuts', data: o }];
}
function hdpWasteOps({ date, crop, kg, reason }, alloc = numberAllocator(), cfg = hdpCfg()) {
  const k = round2(num(kg)); if (!cfg.crops[crop]) throw new Error('Pilih jenis sayur'); if (!(k > 0)) throw new Error('Isi berat afkir'); const cost = hdpOut(crop, k, date), o = { id: uid(), date, crop, kg: k, cost, kind: 'waste', reason: reason || '' };
  return [{ coll: 'journals', data: udgJ(date, `Afkir ${cfg.crops[crop]} ${_nf.format(k)} kg${reason ? ' — ' + reason : ''}`, [{ acct: udgA('hdp_waste'), debit: cost }, { acct: udgA('hdp_fg'), credit: cost }], { hdpOutId: o.id }, alloc) }, { coll: 'hdpOuts', data: o }];
}
/* Langganan: N minggu × harga per minggu dibayar di muka; tiap pengiriman mengakui 1 minggu & HPP kg per minggu */
function hdpSubOps({ date, customerId, weeks, kgWeek, priceWeek, bank }, alloc = numberAllocator()) {
  const n = Math.round(num(weeks)), k = round2(num(kgWeek)), p = round2(num(priceWeek)); if (!customerId) throw new Error('Pilih pelanggan'); if (!(n > 0) || !(k > 0) || !(p > 0)) throw new Error('Isi jumlah minggu, kg per minggu, dan harga per minggu'); if (!bank) throw new Error('Pilih akun kas');
  const s = { id: uid(), number: `LG-${String(DB.hdpSubs.length + 1).padStart(4, '0')}`, date, customerId, weeks: n, kgWeek: k, priceWeek: p, total: round2(n * p), sent: 0, status: 'active' };
  return [{ coll: 'journals', data: udgJ(date, `Langganan sayur ${s.number} ${n} minggu`, [{ acct: bank, debit: s.total }, { acct: udgA('hdp_sub'), credit: s.total, partyId: customerId }], { hdpSubId: s.id }, alloc) }, { coll: 'hdpSubs', data: s }];
}
function hdpDeliverOps(s, { date, crop }, alloc = numberAllocator(), cfg = hdpCfg()) {
  if (s.status !== 'active') throw new Error(`Langganan ${s.number} tidak aktif`); if (!cfg.crops[crop]) throw new Error('Pilih jenis sayur');
  if (DB.hdpOuts.some(o => o.subId === s.id && o.date === date)) throw new Error(`Pengiriman ${s.number} tanggal ${fmtDate(date)} sudah dicatat`);
  const cost = hdpOut(crop, s.kgWeek, date), k = s.sent + 1, o = { id: uid(), date, crop, kg: s.kgWeek, cost, kind: 'sub', subId: s.id, customerId: s.customerId };
  return [{ coll: 'journals', data: udgJ(date, `Kirim langganan ${s.number} minggu ${k}/${s.weeks} — ${cfg.crops[crop]} ${_nf.format(s.kgWeek)} kg`, [{ acct: udgA('hdp_sub'), debit: s.priceWeek, partyId: s.customerId }, { acct: udgA('hdp_sale'), credit: s.priceWeek }, { acct: udgA('hdp_cogs'), debit: cost }, { acct: udgA('hdp_fg'), credit: cost }], { hdpOutId: o.id }, alloc) },
    { coll: 'hdpOuts', data: o }, { coll: 'hdpSubs', data: { ...s, sent: k, ...(k === s.weeks ? { status: 'done', doneOn: date } : {}) } }];
}
function hdpStopOps(s, { date, bank }, alloc = numberAllocator()) {
  if (s.status !== 'active') throw new Error(`Langganan ${s.number} tidak aktif`); const left = round2((s.weeks - s.sent) * s.priceWeek); if (left > 0 && !bank) throw new Error('Pilih akun kas');
  return [{ coll: 'journals', data: udgJ(date, `Refund langganan ${s.number} — ${s.weeks - s.sent} minggu`, [{ acct: udgA('hdp_sub'), debit: left, partyId: s.customerId }, { acct: bank, credit: left }], { hdpSubId: s.id }, alloc) }, { coll: 'hdpSubs', data: { ...s, status: 'stopped', stoppedOn: date, refund: left } }];
}

/* ---------- Halaman ---------- */
function pageShrimpPond() {
  const head = pageHead('Tambak Udang', '', 'Siklus budidaya per kolam dengan benur, pakan, obat, dan listrik dikapitalisasi, sampling ABW dan SR untuk taksiran biomassa dan FCR, panen parsial dan total menurut size, serta gagal panen.') + indTabs('#/shrimp-pond');
  if (!indOn('udg')) return head + indGate('udg');
  const w = can('write'), c = udgCfg(), F = udgFeedStock(), act = DB.udgCycles.filter(x => x.status === 'active'), C = DB.udgCycles.slice().sort((a, b) => (a.status === 'active' ? 0 : 1) - (b.status === 'active' ? 0 : 1) || b.date.localeCompare(a.date)).slice(0, 20);
  const ST = { active: ['Berjalan', 'st-sent'], done: ['Panen', 'st-paid'], failed: ['Gagal', 'st-void'] };
  return head + `<div class="filters">${w ? `<button class="btn primary" data-udg-start>${icon('plus', 16)} Tebar benur</button><button class="btn" data-udg-buy>Beli pakan</button><button class="btn" data-udg-pond>Kolam</button>` : ''}${can('admin') ? `<button class="btn" data-udg-cfg>${icon('gear', 16)} Harga size</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Kolam aktif</span><b>${act.length} / ${DB.udgPonds.length}</b></div><div class="kpi"><span>Udang dalam kolam</span><b>${money(acctBalance(udgA('udg_bio')))}</b><small>taksiran ${_nf.format(sum(act, x => udgBioNow(x.id)))} kg</small></div><div class="kpi"><span>Stok pakan</span><b>${_nf.format(F.qty)} kg</b><small>${money(F.value)} · ${money(F.avg)}/kg</small></div><div class="kpi"><span>Penjualan</span><b>${money(acctBalance(udgA('udg_sale')))}</b><small>gagal panen ${money(acctBalance(udgA('udg_loss')))}</small></div></div>` +
    (C.length ? dataTable([{ h: 'Siklus', f: x => `<b>${esc(x.number)}</b> kolam ${esc(byId('udgPonds', x.pondId)?.code)}<div class="muted small">tebar ${fmtDate(x.date)} · ${_nf.format(x.fry)} ekor</div>` },
      { h: 'Biaya', cls: 'num', f: x => x.status === 'active' ? `${money(udgCost(x.id))}<div class="muted small">pakan ${_nf.format(udgFeedKg(x.id))} kg</div>` : x.status === 'failed' ? `<span class="neg">${money(x.loss)}</span>` : '—' },
      { h: 'Sampling', cls: 'num', f: x => { if (x.status === 'done') return `SR ${_nf.format(x.srAct)}%<div class="muted small">FCR ${_nf.format(x.fcr)} · DOC ${x.doc}</div>`; const s = udgLastSample(x.id); return s ? `ABW ${_nf.format(s.abw)} g · SR ${_nf.format(s.sr)}%<div class="muted small">${_nf.format(s.bio)} kg · FCR ${_nf.format(s.fcr)} · DOC ${s.doc}</div>` : '—'; } },
      { h: 'Panen', cls: 'num', f: x => { const H = DB.udgHarvests.filter(h => h.cycleId === x.id); return H.length ? `${_nf.format(sum(H, h => h.kg))} kg<div class="muted small">${money(sum(H, h => h.amount))}</div>` : '—'; } }, { h: 'Status', f: x => `<span class="pill ${ST[x.status][1]}">${ST[x.status][0]}</span>` },
      { h: '', cls: 'right', f: x => w && x.status === 'active' ? `<button class="btn sm" data-udg-feed="${x.id}">Pakan</button> <button class="btn sm" data-udg-cost="${x.id}">Biaya</button> <button class="btn sm" data-udg-sample="${x.id}">Sampling</button> <button class="btn sm primary" data-udg-harvest="${x.id}">Panen</button> <button class="btn sm danger" data-udg-fail="${x.id}">Gagal</button>` : '' }], C) : '<p class="muted">Belum ada siklus budidaya.</p>') +
    `<p class="muted small">Benur, pakan (harga rata-rata), obat, listrik kincir, dan tenaga dikapitalisasi ke persediaan udang dalam kolam. Taksiran biomassa = benur × SR − ekor yang sudah dipanen, × ABW; FCR = pakan ÷ (biomassa + panen). HPP panen parsial = sisa biaya × kg panen ÷ taksiran biomassa sampling terakhir; panen total mengambil seluruh sisa biaya. Harga per kg menurut size: ${Object.entries(c.prices).map(([k, v]) => `${k} ${money(v)}`).join(' · ')}.</p>`;
}
function pageHydroponics() {
  const head = pageHead('Hidroponik', '', 'Siklus tanam per rak dengan benih, rockwool, dan nutrisi dikapitalisasi, panen per kg, penjualan B2B, langganan sayur mingguan dibayar di muka, dan sayur afkir.') + indTabs('#/hydroponics');
  if (!indOn('hdp')) return head + indGate('hdp');
  const w = can('write'), c = hdpCfg(), K = Object.entries(c.crops).map(([k, l]) => ({ k, l, ...hdpStock(k) })), P = DB.hdpPlants.slice().sort((a, b) => (a.status === 'growing' ? 0 : 1) - (b.status === 'growing' ? 0 : 1) || b.date.localeCompare(a.date)).slice(0, 20), S = DB.hdpSubs.filter(s => s.status === 'active');
  return head + `<div class="filters">${w ? `<button class="btn primary" data-hdp-plant>${icon('plus', 16)} Tanam</button><button class="btn" data-hdp-sell>Jual</button><button class="btn" data-hdp-sub>Langganan</button><button class="btn" data-hdp-waste>Afkir</button><button class="btn" data-hdp-rack>Rak</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Rak ditanami</span><b>${DB.hdpPlants.filter(p => p.status === 'growing').length} / ${DB.hdpRacks.length}</b><small>tanaman ${money(acctBalance(udgA('hdp_wip')))}</small></div><div class="kpi"><span>Stok sayur</span><b>${_nf.format(sum(K, x => x.qty))} kg</b><small>${money(acctBalance(udgA('hdp_fg')))}</small></div><div class="kpi"><span>Langganan aktif</span><b>${S.length}</b><small>di muka ${money(acctBalance(udgA('hdp_sub')))}</small></div><div class="kpi"><span>Penjualan</span><b>${money(acctBalance(udgA('hdp_sale')))}</b><small>afkir ${money(acctBalance(udgA('hdp_waste')))}</small></div></div>` +
    (P.length ? '<h3>Siklus tanam</h3>' + dataTable([{ h: 'Tanam', f: p => `<b>${esc(p.number)}</b> rak ${esc(byId('hdpRacks', p.rackId)?.code)}<div class="muted small">${esc(c.crops[p.crop] || p.crop)} · ${p.holes} lubang · ${fmtDate(p.date)}</div>` }, { h: 'Biaya', cls: 'num', f: p => money(hdpWip(p)) },
      { h: 'Hasil', cls: 'num', f: p => p.status === 'harvested' ? `${_nf.format(p.kg)} kg<div class="muted small">${money(p.perKg)}/kg · ${_nf.format(p.perHole)} g/lubang · ${p.days} hari</div>` : '—' }, { h: '', cls: 'right', f: p => w && p.status === 'growing' ? `<button class="btn sm" data-hdp-cost="${p.id}">Biaya</button> <button class="btn sm primary" data-hdp-harvest="${p.id}">Panen</button>` : '' }], P) : '') +
    (K.some(x => x.qty) ? '<h3>Stok sayur</h3>' + dataTable([{ h: 'Sayur', f: x => esc(x.l) }, { h: 'Kg', cls: 'num', f: x => _nf.format(x.qty) }, { h: 'Rata-rata/kg', cls: 'num', f: x => money(x.avg) }, { h: 'Nilai', cls: 'num', f: x => money(x.value) }], K.filter(x => x.qty)) : '') +
    (DB.hdpSubs.length ? '<h3>Langganan</h3>' + dataTable([{ h: 'Langganan', f: s => `<b>${esc(s.number)}</b> ${esc(partyName('customers', s.customerId))}<div class="muted small">${_nf.format(s.kgWeek)} kg/minggu · ${money(s.priceWeek)}/minggu</div>` }, { h: 'Terkirim', cls: 'num', f: s => `${s.sent} / ${s.weeks}<div class="muted small">sisa ${money((s.weeks - s.sent) * s.priceWeek)}</div>` },
      { h: '', cls: 'right', f: s => w && s.status === 'active' ? `<button class="btn sm primary" data-hdp-deliver="${s.id}">Kirim</button> <button class="btn sm danger" data-hdp-stop="${s.id}">Berhenti</button>` : `<span class="muted small">${s.status === 'done' ? 'selesai' : 'berhenti · refund ' + money(s.refund)}</span>` }], DB.hdpSubs.slice(-15).reverse()) : '') +
    `<p class="muted small">Benih, rockwool, nutrisi AB mix, dan biaya lain dikapitalisasi ke tanaman dalam proses lalu dipindah ke persediaan sayur saat panen (biaya rata-rata per jenis). Langganan dibayar di muka sebagai pendapatan diterima di muka dan diakui satu minggu setiap pengiriman; langganan yang dihentikan mengembalikan sisa minggu.</p>`;
}
const udgModal = (title, body, run) => { const m = openModal({ title, body: `<form data-udgf class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-udgf]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const udgDate = () => field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`);
const udgNum = (label, name, val = '') => field(label, `<input class="input num" type="number" step="any" name="${name}" value="${val}">`);
const udgBank = () => { const B = DB.accounts.filter(a => a.type === 'bank' && a.active !== false); return field('Akun kas', `<select class="input" name="bank">${options(B, B[0]?.id, { label: acctLabel })}</select>`); };
const udgCust = (label = 'Pembeli *') => field(label, `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih' })}</select>`);
const hdpCrop = () => field('Sayur *', `<select class="input" name="crop">${Object.entries(hdpCfg().crops).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`);
CLICK_EXT.push(
  ['[data-udg-pond]', (x, e, { W }) => W(() => udgModal('Kolam', `${field('Kode kolam *', '<input class="input" name="code" placeholder="mis. K-01">')}${udgNum('Luas (m²) *', 'area')}`, f => [udgPondOps({ code: f.code.value.trim(), area: f.area.value }), 'Tambak udang', 'Kolam ditambahkan']))],
  ['[data-udg-buy]', (x, e, { W }) => W(() => udgModal('Beli pakan', `${udgDate()}${udgNum('Berat (kg) *', 'kg')}${udgNum('Nilai *', 'amount')}${field('Pemasok', `<select class="input" name="vendorId">${options(DB.vendors.filter(v => v.active !== false), '', { blank: '—' })}</select>`)}${udgBank()}`, f => [udgBuyOps({ date: f.date.value, kg: f.kg.value, amount: f.amount.value, vendorId: f.vendorId.value, bank: f.bank.value }), 'Tambak udang', 'Pakan dibeli', f.date.value]))],
  ['[data-udg-start]', (x, e, { W }) => W(() => { const P = DB.udgPonds.filter(p => !udgActive(p.id)); if (!P.length) return toast('Tidak ada kolam kosong', 'err'); udgModal('Tebar benur', `${udgDate()}${field('Kolam *', `<select class="input" name="pondId">${options(P, '', { label: p => `${p.code} — ${_nf.format(p.area)} m²` })}</select>`)}${udgNum('Jumlah benur (ekor) *', 'fry')}${udgNum('Biaya benur *', 'cost')}${udgBank()}`, f => [udgStartOps({ date: f.date.value, pondId: f.pondId.value, fry: f.fry.value, fryCost: f.cost.value, bank: f.bank.value }), 'Tambak udang', 'Siklus dimulai', f.date.value]); })],
  ['[data-udg-feed]', (x, e, { W }) => W(() => { const c = byId('udgCycles', x.dataset.udgFeed); udgModal(`Pakan ${c.number}`, `${udgDate()}${udgNum('Pakan terpakai (kg) *', 'kg')}<p class="small span3">Stok pakan ${_nf.format(udgFeedStock().qty)} kg.</p>`, f => [udgFeedOps(c, { date: f.date.value, kg: f.kg.value }), 'Tambak udang', 'Pakan dicatat', f.date.value]); })],
  ['[data-udg-cost]', (x, e, { W }) => W(() => { const c = byId('udgCycles', x.dataset.udgCost); udgModal(`Biaya ${c.number}`, `${udgDate()}${field('Keterangan *', '<input class="input" name="desc" placeholder="mis. probiotik, listrik kincir, upah teknisi">')}${udgNum('Nilai *', 'amount')}${udgBank()}`, f => [udgCostOps(c, { date: f.date.value, desc: f.desc.value.trim(), amount: f.amount.value, bank: f.bank.value }), 'Tambak udang', 'Biaya dicatat', f.date.value]); })],
  ['[data-udg-sample]', (x, e, { W }) => W(() => { const c = byId('udgCycles', x.dataset.udgSample); udgModal(`Sampling ${c.number}`, `${udgDate()}${udgNum('ABW (gram/ekor) *', 'abw')}${udgNum('SR taksiran (%) *', 'sr', 80)}`, f => [udgSampleOps(c, { date: f.date.value, abw: f.abw.value, sr: f.sr.value }), 'Tambak udang', 'Sampling dicatat']); })],
  ['[data-udg-harvest]', (x, e, { W }) => W(() => { const c = byId('udgCycles', x.dataset.udgHarvest), s = udgLastSample(c.id); udgModal(`Panen ${c.number}`, `${udgDate()}${udgCust()}${udgNum('Berat (kg) *', 'kg')}${udgNum('Size (ekor/kg) *', 'size', s ? Math.round(1000 / s.abw) : '')}${udgNum('Harga per kg (kosong = menurut size)', 'price')}${field('Jenis panen', '<select class="input" name="final"><option value="">Parsial</option><option value="1">Total (tutup siklus)</option></select>')}<p class="small span3">Sisa biaya ${money(udgCost(c.id))}${s ? ` · taksiran biomassa ${_nf.format(udgBioNow(c.id))} kg` : ' · belum ada sampling'}.</p>`,
    f => [udgHarvestOps(c, { date: f.date.value, customerId: f.customerId.value, kg: f.kg.value, size: f.size.value, price: f.price.value, final: !!f.final.value }), 'Tambak udang', 'Panen dicatat', f.date.value]); })],
  ['[data-udg-fail]', (x, e, { W }) => W(() => { const c = byId('udgCycles', x.dataset.udgFail); udgModal(`Gagal panen ${c.number}`, `${udgDate()}${field('Penyebab *', '<input class="input" name="reason" placeholder="mis. WSSV, AHPND">')}<p class="small span3">Sisa biaya ${money(udgCost(c.id))} dihapus sebagai kerugian.</p>`, f => [udgFailOps(c, { date: f.date.value, reason: f.reason.value.trim() }), 'Tambak udang', 'Gagal panen dicatat', f.date.value]); })],
  ['[data-udg-cfg]', (x, e, { A }) => A(() => { const c = udgCfg(); udgModal('Harga per kg menurut size', Object.entries(c.prices).map(([k, v]) => udgNum(`Size ${k}`, 'p_' + k, v)).join(''), f => { saveCompany({ ...DB.company, udg: { prices: Object.fromEntries(Object.keys(c.prices).map(k => [k, num(f['p_' + k].value)])) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
  ['[data-hdp-rack]', (x, e, { W }) => W(() => udgModal('Rak', `${field('Kode rak *', '<input class="input" name="code" placeholder="mis. R-01">')}${udgNum('Lubang tanam *', 'holes', 200)}`, f => [hdpRackOps({ code: f.code.value.trim(), holes: f.holes.value }), 'Hidroponik', 'Rak ditambahkan']))],
  ['[data-hdp-plant]', (x, e, { W }) => W(() => { const R = DB.hdpRacks.filter(r => !hdpActive(r.id)); if (!R.length) return toast('Tidak ada rak kosong', 'err'); udgModal('Tanam', `${udgDate()}${field('Rak *', `<select class="input" name="rackId">${options(R, '', { label: r => `${r.code} — ${r.holes} lubang` })}</select>`)}${hdpCrop()}${udgNum('Lubang ditanami *', 'holes', R[0].holes)}${udgNum('Biaya benih & rockwool *', 'cost')}${udgBank()}`,
    f => [hdpPlantOps({ date: f.date.value, rackId: f.rackId.value, crop: f.crop.value, holes: f.holes.value, seedCost: f.cost.value, bank: f.bank.value }), 'Hidroponik', 'Tanam dicatat', f.date.value]); })],
  ['[data-hdp-cost]', (x, e, { W }) => W(() => { const p = byId('hdpPlants', x.dataset.hdpCost); udgModal(`Biaya ${p.number}`, `${udgDate()}${field('Jenis *', '<select class="input" name="kind"><option>Nutrisi AB mix</option><option>Listrik pompa</option><option>Pestisida nabati</option><option>Tenaga kerja</option></select>')}${udgNum('Nilai *', 'amount')}${udgBank()}`, f => [hdpCostOps(p, { date: f.date.value, kind: f.kind.value, amount: f.amount.value, bank: f.bank.value }), 'Hidroponik', 'Biaya dicatat', f.date.value]); })],
  ['[data-hdp-harvest]', (x, e, { W }) => W(() => { const p = byId('hdpPlants', x.dataset.hdpHarvest); udgModal(`Panen ${p.number}`, `${udgDate()}${udgNum('Hasil (kg) *', 'kg')}<p class="small span3">Biaya ${money(hdpWip(p))} dipindah ke persediaan sayur.</p>`, f => [hdpHarvestOps(p, { date: f.date.value, kg: f.kg.value }), 'Hidroponik', 'Panen dicatat', f.date.value]); })],
  ['[data-hdp-sell]', (x, e, { W }) => W(() => udgModal('Jual sayur', `${udgDate()}${udgCust()}${hdpCrop()}${udgNum('Berat (kg) *', 'kg')}${udgNum('Harga per kg *', 'price')}`, f => [hdpSellOps({ date: f.date.value, customerId: f.customerId.value, crop: f.crop.value, kg: f.kg.value, price: f.price.value }), 'Hidroponik', 'Penjualan dicatat', f.date.value]))],
  ['[data-hdp-waste]', (x, e, { W }) => W(() => udgModal('Sayur afkir', `${udgDate()}${hdpCrop()}${udgNum('Berat (kg) *', 'kg')}${field('Alasan', '<input class="input" name="reason" placeholder="mis. layu, busuk akar">')}`, f => [hdpWasteOps({ date: f.date.value, crop: f.crop.value, kg: f.kg.value, reason: f.reason.value.trim() }), 'Hidroponik', 'Afkir dicatat', f.date.value]))],
  ['[data-hdp-sub]', (x, e, { W }) => W(() => udgModal('Langganan sayur', `${udgDate()}${udgCust('Pelanggan *')}${udgNum('Jumlah minggu *', 'weeks', 4)}${udgNum('Kg per minggu *', 'kgw', 1)}${udgNum('Harga per minggu *', 'pw')}${udgBank()}`, f => [hdpSubOps({ date: f.date.value, customerId: f.customerId.value, weeks: f.weeks.value, kgWeek: f.kgw.value, priceWeek: f.pw.value, bank: f.bank.value }), 'Hidroponik', 'Langganan dicatat', f.date.value]))],
  ['[data-hdp-deliver]', (x, e, { W }) => W(() => { const s = byId('hdpSubs', x.dataset.hdpDeliver); udgModal(`Kirim ${s.number} minggu ${s.sent + 1}/${s.weeks}`, `${udgDate()}${hdpCrop()}<p class="small span3">${_nf.format(s.kgWeek)} kg diakui ${money(s.priceWeek)}.</p>`, f => [hdpDeliverOps(s, { date: f.date.value, crop: f.crop.value }), 'Hidroponik', 'Pengiriman dicatat', f.date.value]); })],
  ['[data-hdp-stop]', (x, e, { W }) => W(() => { const s = byId('hdpSubs', x.dataset.hdpStop); udgModal(`Hentikan ${s.number}`, `${udgDate()}${udgBank()}<p class="small span3">Refund ${s.weeks - s.sent} minggu = ${money((s.weeks - s.sent) * s.priceWeek)}.</p>`, f => [hdpStopOps(s, { date: f.date.value, bank: f.bank.value }), 'Hidroponik', 'Langganan dihentikan', f.date.value]); })],
);
