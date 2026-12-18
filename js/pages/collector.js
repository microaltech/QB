/* =========================================================
   Batch DA — Pengepul hasil bumi & rental alat berat
   1. Pengepul: uang muka (ijon) ke petani sebelum panen dicatat sebagai piutang per petani; penimbangan
      dengan potongan kadar air (setara kadar air standar) dan kotoran; pembayaran dipotong uang muka;
      stok gudang per komoditas dengan harga rata-rata; susut simpan dari opname gudang; penjualan ke pabrik
   2. Alat berat: unit dengan hour meter (HM); kontrak sewa per jam dengan minimum jam per bulan (prorata
      hari sewa, dikurangi jam breakdown), skema operator & BBM ditanggung pemilik (wet) atau penyewa (dry);
      mobilisasi ditagih di awal & demobilisasi di akhir; laporan HM harian; tagihan bulanan; utilisasi &
      laba kotor per unit
   ========================================================= */
Object.assign(IND_MODS, {
  pgp: ['Pengepul hasil bumi', 'Uang muka petani, penimbangan dengan potongan kadar air & kotoran, pelunasan dipotong uang muka, stok rata-rata, susut simpan, jual ke pabrik.', '#/crop-collector'],
  hvy: ['Rental alat berat', 'Sewa per hour meter dengan minimum jam/bulan, operator & BBM pemilik/penyewa, mobilisasi/demobilisasi, breakdown tidak ditagih, utilisasi per unit.', '#/heavy-equipment'],
});
Object.assign(IND_ACCTS, {
  pgp: [['1-1276', 'Uang Muka Pembelian ke Petani', 'oca', 'pgp_adv'], ['1-1277', 'Persediaan Hasil Bumi', 'oca', 'pgp_stock'], ['4-4124', 'Penjualan Hasil Bumi', 'income', 'pgp_sale'], ['5-5084', 'HPP Hasil Bumi', 'cogs', 'pgp_cogs'], ['6-6064', 'Susut Simpan Hasil Bumi', 'expense', 'pgp_shrink']],
  hvy: [['4-4125', 'Pendapatan Sewa Alat Berat', 'income', 'hvy_rent'], ['4-4126', 'Pendapatan Mobilisasi/Demobilisasi', 'income', 'hvy_mob'], ['6-6065', 'Beban BBM Alat Berat', 'expense', 'hvy_fuel'], ['6-6066', 'Beban Operator & Perawatan Alat Berat', 'expense', 'hvy_op']],
});
const pgpA = k => sysAcct(k)?.id || '';
const pgpJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });

/* ---------- Pengepul ---------- */
const PGP_DEF = { crops: { jagung: ['Jagung pipil', 15], kopi: ['Kopi asalan', 14], kakao: ['Biji kakao', 7.5] } };
const pgpCfg = () => { const c = DB.company.pgp || {}; return { ...PGP_DEF, ...c, crops: { ...PGP_DEF.crops, ...(c.crops || {}) } }; };
function pgpFarmerOps({ name, village, phone }) {
  if (!name) throw new Error('Isi nama petani'); if (DB.pgpFarmers.some(f => f.name.toLowerCase() === name.toLowerCase() && (f.village || '') === (village || ''))) throw new Error(`Petani ${name} sudah terdaftar`);
  return [{ coll: 'pgpFarmers', data: { id: uid(), code: `PT-${String(DB.pgpFarmers.length + 1).padStart(3, '0')}`, name, village: village || '', phone: phone || '' } }];
}
const pgpAdvLeft = farmerId => round2(sum(DB.pgpAdvances.filter(a => a.farmerId === farmerId), a => a.amount) - sum(DB.pgpBuys.filter(b => b.farmerId === farmerId), b => b.advUsed));
function pgpAdvanceOps({ date, farmerId, amount, note, bank }, alloc = numberAllocator()) {
  const f = byId('pgpFarmers', farmerId), a = round2(num(amount)); if (!f) throw new Error('Pilih petani'); if (!(a > 0)) throw new Error('Isi nilai uang muka'); if (!bank) throw new Error('Pilih rekening');
  const x = { id: uid(), date, farmerId, amount: a, note: note || '' };
  return [{ coll: 'journals', data: pgpJ(date, `Uang muka panen ${f.name}${note ? ' — ' + note : ''}`, [{ acct: pgpA('pgp_adv'), debit: a }, { acct: bank, credit: a }], { pgpAdvId: x.id }, alloc) }, { coll: 'pgpAdvances', data: x }];
}
/* Berat bersih = bruto × (100 − KA) ÷ (100 − KA standar) bila KA di atas standar, lalu dipotong kotoran */
const pgpNet = (gross, moist, std, dirt) => round2(gross * (moist > std ? (100 - moist) / (100 - std) : 1) * (1 - dirt / 100));
function pgpBuyOps({ date, farmerId, crop, gross, moisture, dirt, price, bank }, alloc = numberAllocator(), cfg = pgpCfg()) {
  const f = byId('pgpFarmers', farmerId), C = cfg.crops[crop], g = num(gross), m = num(moisture), d = num(dirt), p = num(price);
  if (!f) throw new Error('Pilih petani'); if (!C) throw new Error('Pilih komoditas'); if (!(g > 0) || !(p > 0)) throw new Error('Isi berat bruto dan harga per kg');
  if (m < 0 || m >= 100 || d < 0 || d >= 100) throw new Error('Kadar air dan kotoran harus 0–99%');
  const net = pgpNet(g, m, num(C[1]), d), amt = round2(net * p), adv = Math.min(pgpAdvLeft(farmerId), amt), paid = round2(amt - adv); if (paid > 0 && !bank) throw new Error('Pilih rekening pembayaran');
  const b = { id: uid(), number: `TB-${String(DB.pgpBuys.length + 1).padStart(4, '0')}`, date, farmerId, crop, gross: g, moisture: m, dirt: d, net, price: p, amount: amt, advUsed: adv, paid };
  return [{ coll: 'journals', data: pgpJ(date, `Pembelian ${C[0]} ${b.number} — ${f.name}, ${_nf.format(net)} kg bersih`, [{ acct: pgpA('pgp_stock'), debit: amt }, { acct: pgpA('pgp_adv'), credit: adv }, { acct: bank, credit: paid }], { pgpBuyId: b.id }, alloc) }, { coll: 'pgpBuys', data: b }];
}
/* Stok per komoditas — harga rata-rata bergerak */
function pgpStock(crop, upto = '9999-12-31') {
  const E = [...DB.pgpBuys.filter(b => b.crop === crop).map(b => ({ date: b.date, t: 0, q: b.net, v: b.amount })), ...DB.pgpSales.filter(s => s.crop === crop).map(s => ({ date: s.date, t: 1, q: -s.qty, v: -s.cogs })), ...DB.pgpCounts.filter(c => c.crop === crop).map(c => ({ date: c.date, t: 1, q: -c.loss, v: -c.value }))].filter(e => e.date <= upto).sort((a, b) => a.date.localeCompare(b.date) || a.t - b.t);
  let q = 0, v = 0; for (const e of E) { q = round2(q + e.q); v = round2(v + e.v); } return { qty: q, value: v, avg: q > 0 ? round2(v / q) : 0 };
}
function pgpCountOps({ date, crop, actual }, alloc = numberAllocator(), cfg = pgpCfg()) {
  const C = cfg.crops[crop]; if (!C) throw new Error('Pilih komoditas'); const S = pgpStock(crop), a = num(actual); if (actual === '' || a < 0) throw new Error('Isi stok fisik');
  if (a > S.qty + 0.004) throw new Error(`Stok fisik ${_nf.format(a)} kg melebihi catatan ${_nf.format(S.qty)} kg`);
  const loss = round2(S.qty - a), v = a ? round2(loss * S.avg) : S.value; if (!(loss > 0)) throw new Error('Tidak ada susut');
  const c = { id: uid(), date, crop, book: S.qty, actual: a, loss, value: v, pct: round2(loss / S.qty * 100) };
  return [{ coll: 'journals', data: pgpJ(date, `Susut simpan ${C[0]} ${_nf.format(loss)} kg (${_nf.format(c.pct)}%)`, [{ acct: pgpA('pgp_shrink'), debit: v }, { acct: pgpA('pgp_stock'), credit: v }], { pgpCountId: c.id }, alloc) }, { coll: 'pgpCounts', data: c }];
}
function pgpSellOps({ date, customerId, crop, qty, price }, alloc = numberAllocator(), cfg = pgpCfg()) {
  const C = cfg.crops[crop], q = round2(num(qty)), p = num(price); if (!customerId) throw new Error('Pilih pabrik/pembeli'); if (!C) throw new Error('Pilih komoditas'); if (!(q > 0) || !(p > 0)) throw new Error('Isi berat dan harga per kg');
  const S = pgpStock(crop); if (q > S.qty + 0.004) throw new Error(`Stok ${C[0]} hanya ${_nf.format(S.qty)} kg`);
  const cogs = q === S.qty ? S.value : round2(q * S.avg), inv = ind3Inv(customerId, date, [{ itemId: '', desc: `${C[0]} ${_nf.format(q)} kg`, qty: q, rate: p, taxable: false, incAcct: pgpA('pgp_sale') }], { taxRate: 0 }, alloc);
  return [{ coll: 'invoices', data: inv }, { coll: 'journals', data: pgpJ(date, `HPP ${C[0]} ${_nf.format(q)} kg @ ${money(S.avg)}`, [{ acct: pgpA('pgp_cogs'), debit: cogs }, { acct: pgpA('pgp_stock'), credit: cogs }], { pgpInvoiceId: inv.id }, alloc) }, { coll: 'pgpSales', data: { id: uid(), date, customerId, crop, qty: q, price: p, amount: round2(q * p), cogs, invoiceId: inv.id } }];
}
function pgpStats(cfg = pgpCfg()) {
  const crops = Object.fromEntries(Object.keys(cfg.crops).map(k => { const S = pgpStock(k), B = DB.pgpBuys.filter(b => b.crop === k), Sa = DB.pgpSales.filter(s => s.crop === k), Cn = DB.pgpCounts.filter(c => c.crop === k), bought = round2(sum(B, b => b.net));
    return [k, { ...S, gross: round2(sum(B, b => b.gross)), bought, deduct: round2(sum(B, b => b.gross - b.net)), sold: round2(sum(Sa, s => s.qty)), shrink: round2(sum(Cn, c => c.loss)), shrinkPct: bought ? round2(sum(Cn, c => c.loss) / bought * 100) : 0, margin: round2(sum(Sa, s => s.amount - s.cogs)) }]; }));
  return { crops, adv: round2(sum(DB.pgpFarmers, f => pgpAdvLeft(f.id))), stock: acctBalance(pgpA('pgp_stock')) };
}

/* ---------- Alat berat ---------- */
const HVY_DEF = { hoursPerDay: 8 };
const hvyCfg = () => ({ ...HVY_DEF, ...(DB.company.hvy || {}) });
function hvyUnitOps({ code, type, hm }) {
  if (!code || !type) throw new Error('Isi kode unit dan jenis alat'); if (DB.hvyUnits.some(u => u.code.toLowerCase() === code.toLowerCase())) throw new Error(`Unit ${code} sudah ada`);
  return [{ coll: 'hvyUnits', data: { id: uid(), code, type, hm: round2(num(hm)) } }];
}
const hvyHm = unitId => { const u = byId('hvyUnits', unitId), L = DB.hvyLogs.filter(l => l.unitId === unitId).sort((a, b) => b.hm - a.hm)[0]; return L ? L.hm : u.hm; };
const hvyActive = unitId => DB.hvyContracts.find(c => c.unitId === unitId && c.status === 'active');
function hvyContractOps({ date, customerId, unitId, rate, minHours, scope, mob, demob, site }, alloc = numberAllocator()) {
  const u = byId('hvyUnits', unitId), r = num(rate), mh = num(minHours), mo = round2(num(mob)); if (!customerId) throw new Error('Pilih penyewa'); if (!u) throw new Error('Pilih unit'); if (!(r > 0)) throw new Error('Isi tarif per jam'); if (!['wet', 'dry'].includes(scope)) throw new Error('Pilih skema operator & BBM');
  if (hvyActive(unitId)) throw new Error(`Unit ${u.code} sedang disewa ${partyName('customers', hvyActive(unitId).customerId)}`);
  const c = { id: uid(), number: `SWA-${String(DB.hvyContracts.length + 1).padStart(3, '0')}`, date, customerId, unitId, rate: r, minHours: mh, scope, mob: mo, demob: round2(num(demob)), site: site || '', hmStart: hvyHm(unitId), status: 'active' };
  const inv = mo > 0 ? ind3Inv(customerId, date, [{ itemId: '', desc: `Mobilisasi ${u.code} ${u.type}${site ? ' ke ' + site : ''}`, qty: 1, rate: mo, taxable: false, incAcct: pgpA('hvy_mob') }], { taxRate: 0, hvyContractId: c.id }, alloc) : null;
  return [...(inv ? [{ coll: 'invoices', data: inv }] : []), { coll: 'hvyContracts', data: c }];
}
/* Laporan HM: jam kerja = HM akhir − HM sebelumnya; jam breakdown dicatat terpisah (tidak ditagih) */
function hvyLogOps({ date, contractId, hm, breakdown, note }) {
  const c = byId('hvyContracts', contractId); if (!c || c.status !== 'active') throw new Error('Pilih kontrak aktif'); if (date < c.date) throw new Error(`Tanggal sebelum kontrak ${fmtDate(c.date)}`);
  const h = round2(num(hm)), prev = hvyHm(c.unitId), bd = round2(num(breakdown)); if (!(h >= prev)) throw new Error(`HM ${_nf.format(h)} lebih kecil dari HM terakhir ${_nf.format(prev)}`); if (bd < 0) throw new Error('Jam breakdown tidak boleh negatif');
  if (DB.hvyLogs.some(l => l.contractId === contractId && l.date === date)) throw new Error(`Laporan HM ${fmtDate(date)} sudah dicatat`);
  if (DB.hvyBills.some(b => b.contractId === contractId && b.month === date.slice(0, 7))) throw new Error(`Tagihan ${periodName(date.slice(0, 7))} sudah diterbitkan`);
  return [{ coll: 'hvyLogs', data: { id: uid(), date, contractId, unitId: c.unitId, hm: h, hours: round2(h - prev), breakdown: bd, note: note || '' } }];
}
const hvyDim = m => new Date(+m.slice(0, 4), +m.slice(5, 7), 0).getDate();
/* Minimum jam prorata hari sewa dalam bulan, dikurangi jam breakdown */
function hvyCalc(c, month) {
  const L = DB.hvyLogs.filter(l => l.contractId === c.id && l.date.slice(0, 7) === month), dim = hvyDim(month), from = c.date > month + '-01' ? +c.date.slice(8) : 1, to = c.ended && c.ended.slice(0, 7) === month ? +c.ended.slice(8) : dim;
  const worked = round2(sum(L, l => l.hours)), bd = round2(sum(L, l => l.breakdown)), minPro = round2(c.minHours * (to - from + 1) / dim), min = round2(Math.max(0, minPro - bd));
  return { worked, breakdown: bd, minPro, min, short: round2(Math.max(0, min - worked)), days: to - from + 1 };
}
function hvyBillOps(contractId, month, alloc = numberAllocator()) {
  const c = byId('hvyContracts', contractId); if (!c) throw new Error('Pilih kontrak'); if (month < c.date.slice(0, 7) || (c.ended && month > c.ended.slice(0, 7))) throw new Error(`Kontrak ${c.number} tidak berjalan pada ${periodName(month)}`);
  if (DB.hvyBills.some(b => b.contractId === contractId && b.month === month)) throw new Error(`Tagihan ${c.number} ${periodName(month)} sudah diterbitkan`);
  if (c.status === 'active' && monthEnd(month + '-01') > todayISO()) throw new Error(`${periodName(month)} belum berakhir — terbitkan setelah akhir bulan atau setelah kontrak selesai`);
  const u = byId('hvyUnits', c.unitId), K = hvyCalc(c, month), L = [];
  if (K.worked > 0) L.push({ itemId: '', desc: `Sewa ${u.code} ${u.type} ${periodName(month)} — ${_nf.format(K.worked)} jam HM${c.scope === 'wet' ? ' (termasuk operator & BBM)' : ''}`, qty: K.worked, rate: c.rate, taxable: false, incAcct: pgpA('hvy_rent') });
  if (K.short > 0) L.push({ itemId: '', desc: `Kekurangan jam minimum (${_nf.format(K.min)} jam${K.breakdown ? `, setelah breakdown ${_nf.format(K.breakdown)} jam` : ''})`, qty: K.short, rate: c.rate, taxable: false, incAcct: pgpA('hvy_rent') });
  if (!L.length) throw new Error('Tidak ada jam yang ditagih');
  const inv = ind3Inv(c.customerId, monthEnd(month + '-01'), L, { taxRate: 0, hvyContractId: c.id, hvyMonth: month }, alloc);
  return [{ coll: 'invoices', data: inv }, { coll: 'hvyBills', data: { id: uid(), contractId, unitId: c.unitId, month, ...K, amount: round2((K.worked + K.short) * c.rate), invoiceId: inv.id } }];
}
function hvyEndOps(c, { date }, alloc = numberAllocator()) {
  if (c.status !== 'active') throw new Error(`Kontrak ${c.number} sudah selesai`); if (date < c.date) throw new Error('Tanggal sebelum kontrak');
  const billed = DB.hvyBills.find(b => b.contractId === c.id && b.month >= date.slice(0, 7)); if (billed) throw new Error(`Tagihan ${periodName(billed.month)} sudah diterbitkan — tanggal selesai harus setelah bulan yang sudah ditagih`);
  const u = byId('hvyUnits', c.unitId), inv = c.demob > 0 ? ind3Inv(c.customerId, date, [{ itemId: '', desc: `Demobilisasi ${u.code} ${u.type}${c.site ? ' dari ' + c.site : ''}`, qty: 1, rate: c.demob, taxable: false, incAcct: pgpA('hvy_mob') }], { taxRate: 0, hvyContractId: c.id }, alloc) : null;
  return [...(inv ? [{ coll: 'invoices', data: inv }] : []), { coll: 'hvyContracts', data: { ...c, status: 'ended', ended: date } }];
}
/* Biaya unit: BBM & operator. Skema dry → biaya tersebut ditanggung penyewa, tidak dicatat */
function hvyCostOps({ date, unitId, kind, amount, desc, bank }, alloc = numberAllocator()) {
  const u = byId('hvyUnits', unitId), a = round2(num(amount)); if (!u) throw new Error('Pilih unit'); if (!['fuel', 'op'].includes(kind)) throw new Error('Pilih jenis biaya'); if (!(a > 0)) throw new Error('Isi nilai'); if (!bank) throw new Error('Pilih rekening');
  const c = hvyActive(unitId); if (c && c.scope === 'dry' && kind === 'fuel') throw new Error(`BBM ${u.code} ditanggung penyewa (kontrak ${c.number})`);
  return [{ coll: 'journals', data: pgpJ(date, `${kind === 'fuel' ? 'BBM' : 'Operator & perawatan'} ${u.code}${desc ? ' — ' + desc : ''}`, [{ acct: pgpA(kind === 'fuel' ? 'hvy_fuel' : 'hvy_op'), debit: a }, { acct: bank, credit: a }], { hvyUnitId: u.id, hvyKind: kind }, alloc) }];
}
function hvyUnitStats(unitId, month, cfg = hvyCfg()) {
  const L = DB.hvyLogs.filter(l => l.unitId === unitId && l.date.slice(0, 7) === month), cap = hvyDim(month) * num(cfg.hoursPerDay), worked = round2(sum(L, l => l.hours)), bd = round2(sum(L, l => l.breakdown));
  const rev = round2(sum(DB.hvyBills.filter(b => b.unitId === unitId && b.month === month), b => b.amount)), cost = round2(sum(DB.journals.filter(j => j.hvyUnitId === unitId && j.date.slice(0, 7) === month), j => j.lines[0].debit));
  return { worked, breakdown: bd, util: round2(worked / cap * 100), avail: round2((cap - bd) / cap * 100), rev, cost, gross: round2(rev - cost) };
}

/* ---------- Halaman ---------- */
function pageCropCollector() {
  const head = pageHead('Pengepul Hasil Bumi', '', 'Uang muka panen ke petani, penimbangan dengan potongan kadar air dan kotoran, pelunasan dipotong uang muka, stok gudang harga rata-rata, susut simpan, dan penjualan ke pabrik.') + indTabs('#/crop-collector');
  if (!indOn('pgp')) return head + indGate('pgp');
  const w = can('write'), c = pgpCfg(), K = pgpStats(), F = DB.pgpFarmers, B = DB.pgpBuys.slice().sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number)).slice(0, 15);
  return head + `<div class="filters">${w ? `<button class="btn primary" data-pgp-buy>${icon('plus', 16)} Timbang & beli</button><button class="btn" data-pgp-adv>Uang muka petani</button><button class="btn" data-pgp-sell>Jual ke pabrik</button><button class="btn" data-pgp-count>Opname gudang</button><button class="btn" data-pgp-farmer>Petani</button>` : ''}${can('admin') ? `<button class="btn" data-pgp-cfg>${icon('gear', 16)} Kadar air standar</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Uang muka petani</span><b>${money(K.adv)}</b></div><div class="kpi"><span>Nilai stok gudang</span><b>${money(K.stock)}</b></div><div class="kpi"><span>Margin penjualan</span><b>${money(sum(Object.values(K.crops), x => x.margin))}</b></div></div>` +
    '<h3>Stok per komoditas</h3>' + dataTable([{ h: 'Komoditas', f: ([k]) => `${esc(c.crops[k][0])}<div class="muted small">KA standar ${_nf.format(c.crops[k][1])}%</div>` }, { h: 'Dibeli', cls: 'num', f: ([, x]) => `${_nf.format(x.bought)} kg<div class="muted small">bruto ${_nf.format(x.gross)} · potongan ${_nf.format(x.deduct)}</div>` }, { h: 'Dijual', cls: 'num', f: ([, x]) => `${_nf.format(x.sold)} kg` }, { h: 'Susut simpan', cls: 'num', f: ([, x]) => `${_nf.format(x.shrink)} kg<div class="muted small">${_nf.format(x.shrinkPct)}%</div>` }, { h: 'Stok', cls: 'num', f: ([, x]) => `${_nf.format(x.qty)} kg<div class="muted small">@ ${money(x.avg)}</div>` }, { h: 'Nilai', cls: 'num', f: ([, x]) => money(x.value) }], Object.entries(K.crops)) +
    (F.length ? '<h3>Petani</h3>' + dataTable([{ h: 'Petani', f: f => `<b>${esc(f.code)}</b> ${esc(f.name)}<div class="muted small">${esc(f.village)}</div>` }, { h: 'Setoran', cls: 'num', f: f => `${_nf.format(round2(sum(DB.pgpBuys.filter(b => b.farmerId === f.id), b => b.net)))} kg` }, { h: 'Sisa uang muka', cls: 'num', f: f => money(pgpAdvLeft(f.id)) }], F) : '') +
    (B.length ? '<h3>Penimbangan</h3>' + dataTable([{ h: 'Nota', f: b => `<b>${esc(b.number)}</b> ${fmtDate(b.date)}<div class="muted small">${esc(byId('pgpFarmers', b.farmerId)?.name || '')} · ${esc(c.crops[b.crop]?.[0] || b.crop)}</div>` }, { h: 'Bruto → bersih', cls: 'num', f: b => `${_nf.format(b.gross)} → ${_nf.format(b.net)} kg<div class="muted small">KA ${_nf.format(b.moisture)}% · kotoran ${_nf.format(b.dirt)}%</div>` }, { h: 'Nilai', cls: 'num', f: b => `${money(b.amount)}<div class="muted small">@ ${money(b.price)}</div>` }, { h: 'Potong uang muka', cls: 'num', f: b => money(b.advUsed) }, { h: 'Dibayar', cls: 'num', f: b => money(b.paid) }], B) : '') +
    `<p class="muted small">Berat bersih = bruto × (100 − kadar air) ÷ (100 − kadar air standar) bila kadar air di atas standar, lalu dikurangi persentase kotoran. Pembayaran ke petani otomatis dipotong sisa uang muka panen. Stok dinilai dengan harga rata-rata; selisih opname gudang dicatat sebagai susut simpan.</p>`;
}
function pageHeavyEquipment() {
  const head = pageHead('Rental Alat Berat', '', 'Kontrak sewa per hour meter dengan minimum jam per bulan, skema operator dan BBM, mobilisasi/demobilisasi, breakdown tidak ditagih, serta utilisasi dan laba kotor per unit.') + indTabs('#/heavy-equipment');
  if (!indOn('hvy')) return head + indGate('hvy');
  const w = can('write'), c = hvyCfg(), mo = todayISO().slice(0, 7), U = DB.hvyUnits, C = DB.hvyContracts.slice().sort((a, b) => b.date.localeCompare(a.date));
  return head + `<div class="filters">${w ? `<button class="btn primary" data-hvy-log>${icon('plus', 16)} Laporan HM</button><button class="btn" data-hvy-contract>Kontrak sewa</button><button class="btn" data-hvy-bill>Tagihan bulanan</button><button class="btn" data-hvy-cost>BBM & operator</button><button class="btn" data-hvy-unit>Unit</button>` : ''}${can('admin') ? `<button class="btn" data-hvy-cfg>${icon('gear', 16)} Jam kerja/hari</button>` : ''}</div>` +
    (U.length ? `<h3>Unit — ${periodName(mo)}</h3>` + dataTable([{ h: 'Unit', f: u => `<b>${esc(u.code)}</b> ${esc(u.type)}<div class="muted small">HM ${_nf.format(hvyHm(u.id))}${hvyActive(u.id) ? ' · disewa ' + esc(partyName('customers', hvyActive(u.id).customerId)) : ' · siaga'}</div>` }, { h: 'Jam kerja', cls: 'num', f: u => { const s = hvyUnitStats(u.id, mo); return `${_nf.format(s.worked)}<div class="muted small">utilisasi ${_nf.format(s.util)}%</div>`; } }, { h: 'Breakdown', cls: 'num', f: u => { const s = hvyUnitStats(u.id, mo); return `${_nf.format(s.breakdown)} jam<div class="muted small">ketersediaan ${_nf.format(s.avail)}%</div>`; } }, { h: 'Pendapatan', cls: 'num', f: u => money(hvyUnitStats(u.id, mo).rev) }, { h: 'BBM & operator', cls: 'num', f: u => money(hvyUnitStats(u.id, mo).cost) }, { h: 'Laba kotor', cls: 'num', f: u => money(hvyUnitStats(u.id, mo).gross) }], U) : '') +
    (C.length ? '<h3>Kontrak</h3>' + dataTable([{ h: 'Kontrak', f: k => `<b>${esc(k.number)}</b> ${esc(partyName('customers', k.customerId))}<div class="muted small">${esc(byId('hvyUnits', k.unitId)?.code || '')} · ${fmtDate(k.date)}${k.site ? ' · ' + esc(k.site) : ''}</div>` }, { h: 'Tarif', cls: 'num', f: k => `${money(k.rate)}/jam<div class="muted small">min ${_nf.format(k.minHours)} jam/bulan · ${k.scope === 'wet' ? 'operator & BBM pemilik' : 'operator & BBM penyewa'}</div>` }, { h: periodName(mo), cls: 'num', f: k => { const x = hvyCalc(k, mo); return `${_nf.format(x.worked)} jam<div class="muted small">minimum ${_nf.format(x.min)}</div>`; } }, { h: 'Status', f: k => k.status === 'active' ? '<span class="pill st-sent">Berjalan</span>' : `<span class="pill st-void">Selesai ${fmtDate(k.ended)}</span>` }, { h: '', cls: 'right', f: k => w && k.status === 'active' ? `<button class="btn sm" data-hvy-end="${k.id}">Selesai & demob</button>` : '' }], C) : '') +
    `<p class="muted small">Jam ditagih = jam HM bulan berjalan, minimal sebesar jam minimum kontrak yang diprorata menurut hari sewa dan dikurangi jam breakdown (kerusakan unit tidak ditagih). Skema wet: operator dan BBM ditanggung pemilik dan dicatat sebagai biaya unit; skema dry: ditanggung penyewa. Mobilisasi ditagih saat kontrak dimulai, demobilisasi saat selesai. Utilisasi = jam kerja ÷ (hari × ${c.hoursPerDay} jam).</p>`;
}
const pgpModal = (title, body, run) => { const m = openModal({ title, body: `<form data-pgpf class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-pgpf]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const pgpDate = () => field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`);
const pgpNum = (label, name, val = '') => field(label, `<input class="input num" type="number" step="any" name="${name}" value="${val}">`);
const pgpBanks = () => DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
const pgpBank = (label = 'Rekening') => field(label, `<select class="input" name="bank">${options(pgpBanks(), pgpBanks()[0]?.id, { label: acctLabel })}</select>`);
const pgpFarmerSel = () => field('Petani *', `<select class="input" name="farmerId">${options(DB.pgpFarmers, '', { label: f => `${f.code} ${f.name}${f.village ? ' — ' + f.village : ''}` })}</select>`);
const pgpCropSel = () => field('Komoditas *', `<select class="input" name="crop">${Object.entries(pgpCfg().crops).map(([k, [l]]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select>`);
const hvyUnitSel = (filter = () => true) => field('Unit *', `<select class="input" name="unitId">${options(DB.hvyUnits.filter(filter), '', { label: u => `${u.code} ${u.type}` })}</select>`);
const hvyContractSel = () => field('Kontrak *', `<select class="input" name="contractId">${options(DB.hvyContracts.filter(c => c.status === 'active'), '', { label: c => `${c.number} ${byId('hvyUnits', c.unitId)?.code} — ${partyName('customers', c.customerId)} (HM ${_nf.format(hvyHm(c.unitId))})` })}</select>`);
CLICK_EXT.push(
  ['[data-pgp-farmer]', (x, e, { W }) => W(() => pgpModal('Petani', `${field('Nama *', '<input class="input" name="name">')}${field('Desa', '<input class="input" name="village">')}${field('Telepon', '<input class="input" name="phone">')}`, f => [pgpFarmerOps({ name: f.name.value.trim(), village: f.village.value.trim(), phone: f.phone.value.trim() }), 'Pengepul', 'Petani ditambahkan']))],
  ['[data-pgp-adv]', (x, e, { W }) => W(() => { if (!DB.pgpFarmers.length) return toast('Tambahkan petani terlebih dahulu', 'err'); pgpModal('Uang muka panen', `${pgpDate()}${pgpFarmerSel()}${pgpNum('Nilai *', 'amount')}${field('Catatan', '<input class="input" name="note" placeholder="mis. musim tanam Okt">')}${pgpBank()}`, f => [pgpAdvanceOps({ date: f.date.value, farmerId: f.farmerId.value, amount: f.amount.value, note: f.note.value.trim(), bank: f.bank.value }), 'Pengepul', 'Uang muka dicatat', f.date.value]); })],
  ['[data-pgp-buy]', (x, e, { W }) => W(() => { if (!DB.pgpFarmers.length) return toast('Tambahkan petani terlebih dahulu', 'err'); pgpModal('Timbang & beli', `${pgpDate()}${pgpFarmerSel()}${pgpCropSel()}${pgpNum('Berat bruto (kg) *', 'gross')}${pgpNum('Kadar air (%)', 'moist', 0)}${pgpNum('Kotoran (%)', 'dirt', 0)}${pgpNum('Harga per kg bersih *', 'price')}${pgpBank('Rekening pembayaran')}`,
    f => [pgpBuyOps({ date: f.date.value, farmerId: f.farmerId.value, crop: f.crop.value, gross: f.gross.value, moisture: f.moist.value, dirt: f.dirt.value, price: f.price.value, bank: f.bank.value }), 'Pengepul', 'Pembelian dicatat', f.date.value]); })],
  ['[data-pgp-sell]', (x, e, { W }) => W(() => pgpModal('Jual ke pabrik', `${pgpDate()}${field('Pembeli *', `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih' })}</select>`)}${pgpCropSel()}${pgpNum('Berat (kg) *', 'qty')}${pgpNum('Harga per kg *', 'price')}`, f => [pgpSellOps({ date: f.date.value, customerId: f.customerId.value, crop: f.crop.value, qty: f.qty.value, price: f.price.value }), 'Pengepul', 'Penjualan dicatat', f.date.value]))],
  ['[data-pgp-count]', (x, e, { W }) => W(() => pgpModal('Opname gudang', `${pgpDate()}${pgpCropSel()}${pgpNum('Stok fisik (kg) *', 'actual')}<p class="small span3">Stok tercatat: ${Object.entries(pgpCfg().crops).map(([k, [l]]) => `${esc(l)} ${_nf.format(pgpStock(k).qty)} kg`).join(' · ')}</p>`, f => [pgpCountOps({ date: f.date.value, crop: f.crop.value, actual: f.actual.value }), 'Pengepul', 'Susut dicatat', f.date.value]))],
  ['[data-pgp-cfg]', (x, e, { A }) => A(() => { const c = pgpCfg(); pgpModal('Kadar air standar (%)', Object.entries(c.crops).map(([k, [l, s]]) => pgpNum(l, 'c_' + k, s)).join(''), f => { saveCompany({ ...DB.company, pgp: { crops: Object.fromEntries(Object.entries(c.crops).map(([k, [l]]) => [k, [l, num(f['c_' + k].value)]])) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
  ['[data-hvy-unit]', (x, e, { W }) => W(() => pgpModal('Unit alat berat', `${field('Kode unit *', '<input class="input" name="code" placeholder="mis. EX-01">')}${field('Jenis *', '<input class="input" name="type" placeholder="mis. Excavator 20 ton">')}${pgpNum('HM awal', 'hm', 0)}`, f => [hvyUnitOps({ code: f.code.value.trim(), type: f.type.value.trim(), hm: f.hm.value }), 'Alat berat', 'Unit ditambahkan']))],
  ['[data-hvy-contract]', (x, e, { W }) => W(() => { const U = DB.hvyUnits.filter(u => !hvyActive(u.id)); if (!U.length) return toast('Tidak ada unit siaga', 'err'); pgpModal('Kontrak sewa alat berat', `${pgpDate()}${field('Penyewa *', `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih' })}</select>`)}${hvyUnitSel(u => !hvyActive(u.id))}${pgpNum('Tarif per jam *', 'rate')}${pgpNum('Minimum jam/bulan', 'min', 200)}${field('Operator & BBM', '<select class="input" name="scope"><option value="wet">Ditanggung pemilik (wet)</option><option value="dry">Ditanggung penyewa (dry)</option></select>')}${pgpNum('Mobilisasi', 'mob', 0)}${pgpNum('Demobilisasi', 'demob', 0)}${field('Lokasi proyek', '<input class="input" name="site">')}`,
    f => [hvyContractOps({ date: f.date.value, customerId: f.customerId.value, unitId: f.unitId.value, rate: f.rate.value, minHours: f.min.value, scope: f.scope.value, mob: f.mob.value, demob: f.demob.value, site: f.site.value.trim() }), 'Alat berat', 'Kontrak dicatat', f.date.value]); })],
  ['[data-hvy-log]', (x, e, { W }) => W(() => { if (!DB.hvyContracts.some(c => c.status === 'active')) return toast('Belum ada kontrak berjalan', 'err'); pgpModal('Laporan hour meter', `${pgpDate()}${hvyContractSel()}${pgpNum('HM akhir *', 'hm')}${pgpNum('Jam breakdown', 'bd', 0)}${field('Catatan', '<input class="input" name="note">')}`, f => [hvyLogOps({ date: f.date.value, contractId: f.contractId.value, hm: f.hm.value, breakdown: f.bd.value, note: f.note.value.trim() }), 'Alat berat', 'HM dicatat']); })],
  ['[data-hvy-bill]', (x, e, { W }) => W(() => { if (!DB.hvyContracts.length) return toast('Belum ada kontrak', 'err'); pgpModal('Tagihan sewa bulanan', `${field('Kontrak *', `<select class="input" name="contractId">${options(DB.hvyContracts, '', { label: c => `${c.number} ${byId('hvyUnits', c.unitId)?.code} — ${partyName('customers', c.customerId)}` })}</select>`)}${field('Bulan', `<input class="input" type="month" name="month" value="${todayISO().slice(0, 7)}">`)}`, f => [hvyBillOps(f.contractId.value, f.month.value), 'Alat berat', 'Tagihan diterbitkan', monthEnd(f.month.value + '-01')]); })],
  ['[data-hvy-end]', (x, e, { W }) => W(() => { const c = byId('hvyContracts', x.dataset.hvyEnd); pgpModal(`Selesai ${c.number}`, `${pgpDate()}<p class="small span3">Demobilisasi ${money(c.demob)} ditagihkan. Terbitkan tagihan sewa bulan terakhir setelah kontrak selesai.</p>`, f => [hvyEndOps(c, { date: f.date.value }), 'Alat berat', 'Kontrak selesai', f.date.value]); })],
  ['[data-hvy-cost]', (x, e, { W }) => W(() => { if (!DB.hvyUnits.length) return toast('Tambahkan unit terlebih dahulu', 'err'); pgpModal('BBM & operator', `${pgpDate()}${hvyUnitSel()}${field('Jenis *', '<select class="input" name="kind"><option value="fuel">BBM</option><option value="op">Operator & perawatan</option></select>')}${pgpNum('Nilai *', 'amount')}${field('Uraian', '<input class="input" name="desc">')}${pgpBank()}`,
    f => [hvyCostOps({ date: f.date.value, unitId: f.unitId.value, kind: f.kind.value, amount: f.amount.value, desc: f.desc.value.trim(), bank: f.bank.value }), 'Alat berat', 'Biaya dicatat', f.date.value]); })],
  ['[data-hvy-cfg]', (x, e, { A }) => A(() => pgpModal('Jam kerja per hari', pgpNum('Jam', 'h', hvyCfg().hoursPerDay), f => { saveCompany({ ...DB.company, hvy: { hoursPerDay: num(f.h.value) } }).then(refresh); return [[], '', 'Disimpan']; }))],
);
