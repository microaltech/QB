/* =========================================================
   Batch DE — Game center/warnet & studio foto
   1. Game center: stasiun PC/VIP/konsol dengan tarif siang & malam (22.00–06.00) per menit, dibulatkan
      ke atas Rp 500; saldo member diterima di muka (deposit) dipotong saat sesi selesai; sesi tunai;
      makanan & minuman ditambahkan ke tagihan sesi; utilisasi per stasiun per hari
   2. Studio foto: booking paket dengan DP sebagai uang muka; sesi selesai → faktur paket + cetak/album,
      DP diterapkan; honor fotografer lepas dengan PPh 21 bukan pegawai; batal → DP hangus; sewa alat
      kamera/lensa dengan deposit, denda terlambat per hari & klaim kerusakan dipotong dari deposit
   ========================================================= */
Object.assign(IND_MODS, {
  gmc: ['Game center / warnet', 'Billing per jam per PC/konsol dengan tarif siang & malam, saldo member diterima di muka, makanan & minuman, utilisasi per stasiun.', '#/game-center'],
  sfo: ['Studio foto', 'Booking paket dengan DP, cetak & album, honor fotografer lepas dengan PPh 21, sewa kamera/lensa dengan deposit, denda terlambat & kerusakan.', '#/photo-studio'],
});
Object.assign(IND_ACCTS, {
  gmc: [['2-2202', 'Saldo Member Game Center', 'ocl', 'gmc_bal'], ['4-4136', 'Pendapatan Sewa PC & Konsol', 'income', 'gmc_rent'], ['4-4137', 'Penjualan Makanan & Minuman', 'income', 'gmc_fnb']],
  sfo: [['2-2203', 'Uang Muka Pelanggan Studio', 'ocl', 'sfo_dp'], ['2-2204', 'Deposit Sewa Alat Foto', 'ocl', 'sfo_dep'], ['4-4139', 'Pendapatan Jasa Foto', 'income', 'sfo_rev'], ['4-4140', 'Pendapatan Cetak & Album', 'income', 'sfo_print'], ['4-4141', 'Pendapatan Sewa Alat Foto', 'income', 'sfo_rent'], ['5-5089', 'Honor Fotografer Lepas', 'cogs', 'sfo_fee']],
});
const gmcA = k => sysAcct(k)?.id || '';
const gmcJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });

/* ---------- Game center ---------- */
const GMC_DEF = { tiers: { reg: ['Reguler', 6000, 4000], vip: ['VIP', 10000, 7000], ps: ['Konsol', 15000, 10000] } };
const gmcCfg = () => { const c = DB.company.gmc || {}; return { ...GMC_DEF, ...c, tiers: { ...GMC_DEF.tiers, ...(c.tiers || {}) } }; };
function gmcStationOps({ code, tier }, cfg = gmcCfg()) {
  if (!code) throw new Error('Isi kode stasiun'); if (!cfg.tiers[tier]) throw new Error('Pilih kelas stasiun'); if (DB.gmcStations.some(s => s.code.toLowerCase() === code.toLowerCase())) throw new Error(`Stasiun ${code} sudah ada`);
  return [{ coll: 'gmcStations', data: { id: uid(), code, tier } }];
}
function gmcMemberOps({ name, phone }) {
  if (!name) throw new Error('Isi nama member'); if (phone && DB.gmcMembers.some(m => m.phone === phone)) throw new Error(`Nomor ${phone} sudah terdaftar`);
  return [{ coll: 'gmcMembers', data: { id: uid(), code: `GM-${String(DB.gmcMembers.length + 1).padStart(4, '0')}`, name, phone: phone || '' } }];
}
const gmcBalance = memberId => round2(sum(DB.gmcTopups.filter(t => t.memberId === memberId), t => t.amount) - sum(DB.gmcSessions.filter(s => s.memberId === memberId && s.ended), s => s.total));
function gmcTopupOps({ date, memberId, amount, bank }, alloc = numberAllocator()) {
  const m = byId('gmcMembers', memberId), a = round2(num(amount)); if (!m) throw new Error('Pilih member'); if (!(a > 0)) throw new Error('Isi nilai isi saldo'); if (!bank) throw new Error('Pilih akun kas');
  const t = { id: uid(), date, memberId, amount: a };
  return [{ coll: 'journals', data: gmcJ(date, `Isi saldo member ${m.code} ${m.name}`, [{ acct: bank, debit: a }, { acct: gmcA('gmc_bal'), credit: a }], { gmcTopupId: t.id }, alloc) }, { coll: 'gmcTopups', data: t }];
}
const gmcMin = dt => Math.floor(new Date(dt + ':00Z').getTime() / 60000);
const gmcFmt = m => new Date(m * 60000).toISOString().slice(0, 16);
/* Menit siang & malam: malam = 22.00–06.00 */
function gmcSplit(start, end) {
  let a = gmcMin(start), b = gmcMin(end), day = 0, night = 0;
  while (a < b) { const h = Math.floor((a % 1440) / 60), isN = h >= 22 || h < 6, bound = Math.floor(a / 1440) * 1440 + (h < 6 ? 360 : h < 22 ? 1320 : 1800), nx = Math.min(b, bound); if (isN) night += nx - a; else day += nx - a; a = nx; }
  return { day, night };
}
function gmcStartOps({ stationId, start, memberId }) {
  const s = byId('gmcStations', stationId); if (!s) throw new Error('Pilih stasiun'); if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(start || '')) throw new Error('Isi jam mulai');
  if (DB.gmcSessions.some(x => x.stationId === stationId && !x.ended)) throw new Error(`Stasiun ${s.code} sedang dipakai`);
  if (memberId) { const m = byId('gmcMembers', memberId); if (!m) throw new Error('Member tidak ditemukan'); if (DB.gmcSessions.some(x => x.memberId === memberId && !x.ended)) throw new Error(`${m.name} masih memiliki sesi berjalan`); if (gmcBalance(memberId) <= 0) throw new Error(`Saldo ${m.name} habis`); }
  return [{ coll: 'gmcSessions', data: { id: uid(), stationId, tier: s.tier, start, memberId: memberId || '', fnb: [], ended: false } }];
}
function gmcFnbOps(x, { name, qty, price }) {
  if (x.ended) throw new Error('Sesi sudah selesai'); const q = Math.round(num(qty)), p = round2(num(price)); if (!name || !(q > 0) || !(p > 0)) throw new Error('Isi menu, jumlah, dan harga');
  return [{ coll: 'gmcSessions', data: { ...x, fnb: [...x.fnb, { name, qty: q, price: p }] } }];
}
function gmcCharge(x, end, cfg = gmcCfg()) {
  const T = cfg.tiers[x.tier], M = gmcSplit(x.start, end), raw = M.day / 60 * num(T[1]) + M.night / 60 * num(T[2]), rent = Math.ceil(Math.round(raw) / 500) * 500, fnb = round2(sum(x.fnb, f => f.qty * f.price));
  return { ...M, rent, fnb, total: round2(rent + fnb) };
}
function gmcEndOps(x, { end, bank }, alloc = numberAllocator(), cfg = gmcCfg()) {
  if (x.ended) throw new Error('Sesi sudah selesai'); if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(end || '') || end <= x.start) throw new Error('Jam selesai harus setelah jam mulai');
  const K = gmcCharge(x, end, cfg), s = byId('gmcStations', x.stationId), date = end.slice(0, 10), m = x.memberId ? byId('gmcMembers', x.memberId) : null;
  if (m && K.total > gmcBalance(m.id) + 0.004) throw new Error(`Saldo ${m.name} ${money(gmcBalance(m.id))} kurang dari tagihan ${money(K.total)}`); if (!m && !bank) throw new Error('Pilih akun kas');
  const memo = `Sesi ${s.code} ${x.start.slice(11)}–${end.slice(11)}${m ? ' — ' + m.code : ''}`;
  return [{ coll: 'journals', data: gmcJ(date, memo, [{ acct: m ? gmcA('gmc_bal') : bank, debit: K.total }, { acct: gmcA('gmc_rent'), credit: K.rent }, { acct: gmcA('gmc_fnb'), credit: K.fnb }], { gmcSessionId: x.id }, alloc) }, { coll: 'gmcSessions', data: { ...x, end, ended: true, ...K } }];
}
function gmcUtil(date) {
  const a = gmcMin(date + 'T00:00'), b = a + 1440;
  return DB.gmcStations.map(s => { const used = sum(DB.gmcSessions.filter(x => x.stationId === s.id && x.ended), x => Math.max(0, Math.min(b, gmcMin(x.end)) - Math.max(a, gmcMin(x.start)))); const R = DB.gmcSessions.filter(x => x.stationId === s.id && x.ended && x.end.slice(0, 10) === date);
    return { code: s.code, tier: s.tier, minutes: used, util: round2(used / 1440 * 100), rent: round2(sum(R, x => x.rent)), fnb: round2(sum(R, x => x.fnb)) }; });
}

/* ---------- Studio foto ---------- */
const SFO_DEF = { packages: { prewed: ['Prewedding', 5000000], wisuda: ['Wisuda/keluarga', 1500000], produk: ['Foto produk (20 foto)', 2500000] }, lateMult: 1.5 };
const sfoCfg = () => { const c = DB.company.sfo || {}; return { ...SFO_DEF, ...c, packages: { ...SFO_DEF.packages, ...(c.packages || {}) } }; };
function sfoBookOps({ date, customerId, pkg, shootDate, dp, bank, note }, alloc = numberAllocator(), cfg = sfoCfg()) {
  const P = cfg.packages[pkg], d = round2(num(dp)); if (!customerId) throw new Error('Pilih pelanggan'); if (!P) throw new Error('Pilih paket'); if (!shootDate) throw new Error('Isi tanggal pemotretan');
  if (d < 0 || d > num(P[1])) throw new Error(`DP 0–${money(P[1])}`); if (d > 0 && !bank) throw new Error('Pilih akun kas');
  const b = { id: uid(), number: `SF-${String(DB.sfoBookings.length + 1).padStart(4, '0')}`, date, customerId, pkg, price: num(P[1]), shootDate, dp: d, note: note || '', status: 'booked' };
  return [...(d > 0 ? [{ coll: 'journals', data: gmcJ(date, `DP ${P[0]} ${b.number}`, [{ acct: bank, debit: d }, { acct: gmcA('sfo_dp'), credit: d, partyId: customerId }], { sfoBookingId: b.id }, alloc) }] : []), { coll: 'sfoBookings', data: b }];
}
function sfoDoneOps(b, { date, extras, vendorId, fee, bank }, alloc = numberAllocator(), cfg = sfoCfg()) {
  if (b.status !== 'booked') throw new Error(`Booking ${b.number} sudah ${b.status === 'done' ? 'selesai' : 'dibatalkan'}`); if (date < b.shootDate) throw new Error(`Pemotretan dijadwalkan ${fmtDate(b.shootDate)}`);
  const X = (extras || []).map(e => ({ desc: e.desc, qty: num(e.qty), price: num(e.price) })).filter(e => e.desc && e.qty > 0 && e.price > 0), g = round2(num(fee)); if (g > 0 && (!vendorId || !bank)) throw new Error('Pilih fotografer dan rekening honor');
  const inv = ind3Inv(b.customerId, date, [{ itemId: '', desc: `${cfg.packages[b.pkg]?.[0] || b.pkg} (${b.number})`, qty: 1, rate: b.price, taxable: false, incAcct: gmcA('sfo_rev') }, ...X.map(e => ({ itemId: '', desc: e.desc, qty: e.qty, rate: e.price, taxable: false, incAcct: gmcA('sfo_print') }))], { taxRate: 0, sfoBookingId: b.id }, alloc);
  const pph = g > 0 ? pasal17(Math.round(g * 0.5)) : 0, ops = [{ coll: 'invoices', data: inv }];
  if (b.dp > 0) ops.push({ coll: 'payments', data: { id: uid(), number: alloc('payment'), date, customerId: b.customerId, amount: b.dp, method: 'Uang muka', currency: HOME_CUR, fxRate: 1, depositAcct: gmcA('sfo_dp'), applied: [{ docId: inv.id, amount: b.dp }] } });
  if (g > 0) ops.push({ coll: 'journals', data: gmcJ(date, `Honor fotografer ${partyName('vendors', vendorId)} — ${b.number}`, [{ acct: gmcA('sfo_fee'), debit: g, partyId: vendorId }, { acct: sysAcct('pph21')?.id, credit: pph }, { acct: bank, credit: round2(g - pph) }], { sfoBookingId: b.id, pph21: pph }, alloc) });
  return [...ops, { coll: 'sfoBookings', data: { ...b, status: 'done', doneOn: date, invoiceId: inv.id, extras: round2(sum(X, e => e.qty * e.price)), vendorId: vendorId || '', fee: g, pph } }];
}
function sfoCancelOps(b, { date }, alloc = numberAllocator()) {
  if (b.status !== 'booked') throw new Error(`Booking ${b.number} sudah ${b.status === 'done' ? 'selesai' : 'dibatalkan'}`);
  return [...(b.dp > 0 ? [{ coll: 'journals', data: gmcJ(date, `DP hangus — pembatalan ${b.number}`, [{ acct: gmcA('sfo_dp'), debit: b.dp, partyId: b.customerId }, { acct: gmcA('sfo_rev'), credit: b.dp }], { sfoBookingId: b.id }, alloc) }] : []), { coll: 'sfoBookings', data: { ...b, status: 'cancelled', cancelledOn: date } }];
}
function sfoGearOps({ code, name, rate }) {
  const r = round2(num(rate)); if (!code || !name || !(r > 0)) throw new Error('Isi kode, nama, dan tarif harian'); if (DB.sfoGear.some(g => g.code.toLowerCase() === code.toLowerCase())) throw new Error(`Alat ${code} sudah ada`);
  return [{ coll: 'sfoGear', data: { id: uid(), code, name, rate: r } }];
}
const sfoOut = gearId => DB.sfoRents.find(r => r.status === 'out' && r.gearIds.includes(gearId));
function sfoRentOps({ date, customerId, gearIds, days, deposit, bank }, alloc = numberAllocator()) {
  const G = (gearIds || []).map(id => byId('sfoGear', id)).filter(Boolean), d = Math.round(num(days)), dp = round2(num(deposit)); if (!customerId) throw new Error('Pilih penyewa'); if (!G.length) throw new Error('Pilih alat'); if (!(d > 0)) throw new Error('Isi lama sewa (hari)');
  for (const g of G) { const o = sfoOut(g.id); if (o) throw new Error(`${g.code} ${g.name} sedang disewa (${o.number})`); } if (dp > 0 && !bank) throw new Error('Pilih akun kas');
  const r = { id: uid(), number: `SW-${String(DB.sfoRents.length + 1).padStart(4, '0')}`, date, customerId, gearIds: G.map(g => g.id), rates: G.map(g => g.rate), days: d, due: addDays(date, d), deposit: dp, status: 'out' };
  return [...(dp > 0 ? [{ coll: 'journals', data: gmcJ(date, `Deposit sewa alat ${r.number}`, [{ acct: bank, debit: dp }, { acct: gmcA('sfo_dep'), credit: dp, partyId: customerId }], { sfoRentId: r.id }, alloc) }] : []), { coll: 'sfoRents', data: r }];
}
/* Pengembalian: sewa sesuai kontrak + terlambat × tarif × kelipatan denda + kerusakan; deposit dipakai, sisa dikembalikan */
function sfoReturnOps(r, { date, damage, damageNote, bank }, alloc = numberAllocator(), cfg = sfoCfg()) {
  if (r.status !== 'out') throw new Error(`Sewa ${r.number} sudah dikembalikan`); if (date < r.date) throw new Error('Tanggal sebelum sewa');
  const late = Math.max(0, Math.round((new Date(date) - new Date(r.due)) / 864e5)), perDay = sum(r.rates, x => x), dmg = round2(num(damage)), G = r.gearIds.map(id => byId('sfoGear', id));
  const L = [{ itemId: '', desc: `Sewa ${G.map(g => g.code).join(', ')} ${r.days} hari (${r.number})`, qty: r.days, rate: perDay, taxable: false, incAcct: gmcA('sfo_rent') }];
  if (late > 0) L.push({ itemId: '', desc: `Denda terlambat ${late} hari`, qty: late, rate: round2(perDay * num(cfg.lateMult)), taxable: false, incAcct: gmcA('sfo_rent') });
  if (dmg > 0) L.push({ itemId: '', desc: `Klaim kerusakan${damageNote ? ' — ' + damageNote : ''}`, qty: 1, rate: dmg, taxable: false, incAcct: gmcA('sfo_rent') });
  const inv = ind3Inv(r.customerId, date, L, { taxRate: 0, sfoRentId: r.id }, alloc), total = round2(sum(L, l => l.qty * l.rate)), use = Math.min(r.deposit, total), refund = round2(r.deposit - use); if (refund > 0 && !bank) throw new Error('Pilih akun kas untuk pengembalian deposit');
  return [{ coll: 'invoices', data: inv }, ...(use > 0 ? [{ coll: 'payments', data: { id: uid(), number: alloc('payment'), date, customerId: r.customerId, amount: use, method: 'Deposit', currency: HOME_CUR, fxRate: 1, depositAcct: gmcA('sfo_dep'), applied: [{ docId: inv.id, amount: use }] } }] : []),
    ...(refund > 0 ? [{ coll: 'journals', data: gmcJ(date, `Pengembalian sisa deposit ${r.number}`, [{ acct: gmcA('sfo_dep'), debit: refund, partyId: r.customerId }, { acct: bank, credit: refund }], { sfoRentId: r.id }, alloc) }] : []),
    { coll: 'sfoRents', data: { ...r, status: 'returned', returned: date, late, damage: dmg, total, depUsed: use, refund, invoiceId: inv.id } }];
}

/* ---------- Halaman ---------- */
function pageGameCenter() {
  const head = pageHead('Game Center / Warnet', '', 'Billing per jam per PC dan konsol dengan tarif siang dan malam, saldo member diterima di muka, makanan dan minuman pada tagihan sesi, serta utilisasi per stasiun.') + indTabs('#/game-center');
  if (!indOn('gmc')) return head + indGate('gmc');
  const w = can('write'), c = gmcCfg(), today = todayISO(), U = gmcUtil(today), run = DB.gmcSessions.filter(x => !x.ended), M = DB.gmcMembers;
  return head + `<div class="filters">${w ? `<button class="btn primary" data-gmc-start>${icon('plus', 16)} Mulai sesi</button><button class="btn" data-gmc-topup>Isi saldo</button><button class="btn" data-gmc-member>Member</button><button class="btn" data-gmc-station>Stasiun</button>` : ''}${can('admin') ? `<button class="btn" data-gmc-cfg>${icon('gear', 16)} Tarif</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Sedang dipakai</span><b>${run.length} / ${DB.gmcStations.length}</b></div><div class="kpi"><span>Pendapatan hari ini</span><b>${money(sum(U, u => u.rent + u.fnb))}</b><small>sewa ${money(sum(U, u => u.rent))} · F&B ${money(sum(U, u => u.fnb))}</small></div><div class="kpi"><span>Saldo member</span><b>${money(acctBalance(gmcA('gmc_bal')))}</b><small>${M.length} member</small></div></div>` +
    (run.length ? '<h3>Sesi berjalan</h3>' + dataTable([{ h: 'Stasiun', f: x => `<b>${esc(byId('gmcStations', x.stationId)?.code)}</b> <span class="muted small">${esc(c.tiers[x.tier]?.[0] || x.tier)}</span>` }, { h: 'Mulai', f: x => `${fmtDate(x.start.slice(0, 10))} ${x.start.slice(11)}` }, { h: 'Pemain', f: x => x.memberId ? `${esc(byId('gmcMembers', x.memberId)?.name)}<div class="muted small">saldo ${money(gmcBalance(x.memberId))}</div>` : 'Tunai' }, { h: 'F&B', cls: 'num', f: x => money(sum(x.fnb, f => f.qty * f.price)) }, { h: '', cls: 'right', f: x => w ? `<button class="btn sm" data-gmc-fnb="${x.id}">+ F&B</button> <button class="btn sm primary" data-gmc-end="${x.id}">Selesai</button>` : '' }], run) : '') +
    (U.length ? `<h3>Utilisasi ${fmtDate(today)}</h3>` + dataTable([{ h: 'Stasiun', f: u => `${esc(u.code)} <span class="muted small">${esc(c.tiers[u.tier]?.[0] || u.tier)}</span>` }, { h: 'Menit', cls: 'num', f: u => _nf.format(u.minutes) }, { h: 'Utilisasi', cls: 'num', f: u => `${_nf.format(u.util)}%` }, { h: 'Sewa', cls: 'num', f: u => money(u.rent) }, { h: 'F&B', cls: 'num', f: u => money(u.fnb) }], U) : '') +
    (M.length ? '<h3>Member</h3>' + dataTable([{ h: 'Member', f: m => `<b>${esc(m.code)}</b> ${esc(m.name)}<div class="muted small">${esc(m.phone)}</div>` }, { h: 'Saldo', cls: 'num', f: m => money(gmcBalance(m.id)) }], M) : '') +
    `<p class="muted small">Tarif per jam (siang / malam 22.00–06.00): ${Object.values(c.tiers).map(([l, d, n]) => `${l} ${money(d)} / ${money(n)}`).join(' · ')}. Tagihan dihitung per menit dan dibulatkan ke atas Rp 500. Saldo member adalah uang diterima di muka dan baru menjadi pendapatan saat sesi selesai.</p>`;
}
function pagePhotoStudio() {
  const head = pageHead('Studio Foto', '', 'Booking paket dengan DP, tambahan cetak dan album, honor fotografer lepas dengan PPh 21, serta sewa kamera dan lensa dengan deposit, denda terlambat, dan klaim kerusakan.') + indTabs('#/photo-studio');
  if (!indOn('sfo')) return head + indGate('sfo');
  const w = can('write'), c = sfoCfg(), B = DB.sfoBookings.slice().sort((a, b) => b.shootDate.localeCompare(a.shootDate)).slice(0, 20), R = DB.sfoRents.slice().sort((a, b) => (a.status === 'out' ? 0 : 1) - (b.status === 'out' ? 0 : 1) || b.date.localeCompare(a.date)).slice(0, 15);
  const ST = { booked: ['Terjadwal', 'st-sent'], done: ['Selesai', 'st-paid'], cancelled: ['Batal', 'st-void'] };
  return head + `<div class="filters">${w ? `<button class="btn primary" data-sfo-book>${icon('plus', 16)} Booking</button><button class="btn" data-sfo-rent>Sewa alat</button><button class="btn" data-sfo-gear>Alat</button>` : ''}${can('admin') ? `<button class="btn" data-sfo-cfg>${icon('gear', 16)} Paket & denda</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Booking terjadwal</span><b>${DB.sfoBookings.filter(b => b.status === 'booked').length}</b><small>DP ${money(acctBalance(gmcA('sfo_dp')))}</small></div><div class="kpi"><span>Alat disewa</span><b>${DB.sfoRents.filter(r => r.status === 'out').reduce((a, r) => a + r.gearIds.length, 0)} / ${DB.sfoGear.length}</b><small>deposit ${money(acctBalance(gmcA('sfo_dep')))}</small></div><div class="kpi"><span>Pendapatan</span><b>${money(acctBalance(gmcA('sfo_rev')) + acctBalance(gmcA('sfo_print')) + acctBalance(gmcA('sfo_rent')))}</b><small>honor fotografer ${money(acctBalance(gmcA('sfo_fee')))}</small></div></div>` +
    (B.length ? '<h3>Booking</h3>' + dataTable([{ h: 'Booking', f: b => `<b>${esc(b.number)}</b> ${esc(partyName('customers', b.customerId))}<div class="muted small">${esc(c.packages[b.pkg]?.[0] || b.pkg)} · ${fmtDate(b.shootDate)}</div>` }, { h: 'Harga', cls: 'num', f: b => `${money(b.price)}<div class="muted small">DP ${money(b.dp)}${b.extras ? ' · cetak ' + money(b.extras) : ''}</div>` }, { h: 'Status', f: b => `<span class="pill ${ST[b.status][1]}">${ST[b.status][0]}</span>` }, { h: '', cls: 'right', f: b => w && b.status === 'booked' ? `<button class="btn sm primary" data-sfo-done="${b.id}">Selesai</button> <button class="btn sm danger" data-sfo-cancel="${b.id}">Batal</button>` : '' }], B) : '') +
    (R.length ? '<h3>Sewa alat</h3>' + dataTable([{ h: 'Sewa', f: r => `<b>${esc(r.number)}</b> ${esc(partyName('customers', r.customerId))}<div class="muted small">${r.gearIds.map(id => esc(byId('sfoGear', id)?.code)).join(', ')}</div>` }, { h: 'Periode', f: r => `${fmtDate(r.date)} – ${fmtDate(r.due)}${r.status === 'out' && r.due < todayISO() ? ' <span class="pill st-void">terlambat</span>' : ''}` }, { h: 'Deposit', cls: 'num', f: r => `${money(r.deposit)}${r.status === 'returned' ? `<div class="muted small">dipakai ${money(r.depUsed)} · kembali ${money(r.refund)}</div>` : ''}` }, { h: 'Tagihan', cls: 'num', f: r => r.status === 'returned' ? `${money(r.total)}${r.late ? `<div class="muted small">terlambat ${r.late} hari</div>` : ''}` : '—' }, { h: '', cls: 'right', f: r => w && r.status === 'out' ? `<button class="btn sm" data-sfo-return="${r.id}">Kembali</button>` : '' }], R) : '') +
    `<p class="muted small">DP booking dicatat sebagai uang muka dan diterapkan ke faktur saat sesi selesai; booking yang dibatalkan membuat DP hangus menjadi pendapatan. Honor fotografer lepas dipotong PPh 21 bukan pegawai (50% × tarif Pasal 17). Sewa alat: keterlambatan dikenakan ${_nf.format(c.lateMult)}× tarif harian per hari, klaim kerusakan ditagihkan, dan deposit dipakai untuk melunasi tagihan sebelum sisanya dikembalikan.</p>`;
}
const gmcModal = (title, body, run) => { const m = openModal({ title, body: `<form data-gmcf class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-gmcf]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const gmcDate = (name = 'date', label = 'Tanggal') => field(label, `<input class="input" type="date" name="${name}" value="${todayISO()}">`);
const gmcNow = name => field(name === 'start' ? 'Mulai *' : 'Selesai *', `<input class="input" type="datetime-local" name="${name}" value="${todayISO()}T${new Date().toTimeString().slice(0, 5)}">`);
const gmcNum = (label, name, val = '') => field(label, `<input class="input num" type="number" step="any" name="${name}" value="${val}">`);
const gmcBanks = () => DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
const gmcBank = (label = 'Akun kas') => field(label, `<select class="input" name="bank">${options(gmcBanks(), gmcBanks()[0]?.id, { label: acctLabel })}</select>`);
const gmcCust = (label = 'Pelanggan *') => field(label, `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih' })}</select>`);
CLICK_EXT.push(
  ['[data-gmc-station]', (x, e, { W }) => W(() => { const c = gmcCfg(); gmcModal('Stasiun', `${field('Kode *', '<input class="input" name="code" placeholder="mis. PC-01">')}${field('Kelas *', `<select class="input" name="tier">${Object.entries(c.tiers).map(([k, [l]]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}`, f => [gmcStationOps({ code: f.code.value.trim(), tier: f.tier.value }), 'Game center', 'Stasiun ditambahkan']); })],
  ['[data-gmc-member]', (x, e, { W }) => W(() => gmcModal('Member', `${field('Nama *', '<input class="input" name="name">')}${field('Telepon', '<input class="input" name="phone">')}`, f => [gmcMemberOps({ name: f.name.value.trim(), phone: f.phone.value.trim() }), 'Game center', 'Member ditambahkan']))],
  ['[data-gmc-topup]', (x, e, { W }) => W(() => { if (!DB.gmcMembers.length) return toast('Belum ada member', 'err'); gmcModal('Isi saldo member', `${gmcDate()}${field('Member *', `<select class="input" name="memberId">${options(DB.gmcMembers, '', { label: m => `${m.code} ${m.name} — saldo ${money(gmcBalance(m.id))}` })}</select>`)}${gmcNum('Nilai *', 'amount')}${gmcBank()}`, f => [gmcTopupOps({ date: f.date.value, memberId: f.memberId.value, amount: f.amount.value, bank: f.bank.value }), 'Game center', 'Saldo diisi', f.date.value]); })],
  ['[data-gmc-start]', (x, e, { W }) => W(() => { const S = DB.gmcStations.filter(s => !DB.gmcSessions.some(x => x.stationId === s.id && !x.ended)); if (!S.length) return toast('Tidak ada stasiun kosong', 'err'); gmcModal('Mulai sesi', `${field('Stasiun *', `<select class="input" name="stationId">${options(S, '', { label: s => `${s.code} — ${gmcCfg().tiers[s.tier]?.[0]}` })}</select>`)}${gmcNow('start')}${field('Member', `<select class="input" name="memberId">${options(DB.gmcMembers, '', { blank: '— tunai —', label: m => `${m.code} ${m.name} (${money(gmcBalance(m.id))})` })}</select>`)}`,
    f => [gmcStartOps({ stationId: f.stationId.value, start: f.start.value, memberId: f.memberId.value }), 'Game center', 'Sesi dimulai']); })],
  ['[data-gmc-fnb]', (x, e, { W }) => W(() => { const s = byId('gmcSessions', x.dataset.gmcFnb); gmcModal('Tambah makanan & minuman', `${field('Menu *', '<input class="input" name="name">')}${gmcNum('Jumlah *', 'qty', 1)}${gmcNum('Harga *', 'price')}`, f => [gmcFnbOps(s, { name: f.name.value.trim(), qty: f.qty.value, price: f.price.value }), 'Game center', 'Pesanan ditambahkan']); })],
  ['[data-gmc-end]', (x, e, { W }) => W(() => { const s = byId('gmcSessions', x.dataset.gmcEnd); gmcModal(`Selesai — ${byId('gmcStations', s.stationId)?.code}`, `${gmcNow('end')}${s.memberId ? `<p class="small span3">Dibayar dari saldo ${esc(byId('gmcMembers', s.memberId)?.name)} (${money(gmcBalance(s.memberId))}).</p>` : gmcBank()}`,
    f => [gmcEndOps(s, { end: f.end.value, bank: f.bank?.value }), 'Game center', 'Sesi selesai', f.end.value.slice(0, 10)]); })],
  ['[data-gmc-cfg]', (x, e, { A }) => A(() => { const c = gmcCfg(); gmcModal('Tarif per jam', Object.entries(c.tiers).map(([k, [l, d, n]]) => `${gmcNum(`${l} siang`, 'd_' + k, d)}${gmcNum(`${l} malam`, 'n_' + k, n)}`).join(''), f => { saveCompany({ ...DB.company, gmc: { tiers: Object.fromEntries(Object.entries(c.tiers).map(([k, [l]]) => [k, [l, num(f['d_' + k].value), num(f['n_' + k].value)]])) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
  ['[data-sfo-book]', (x, e, { W }) => W(() => { const c = sfoCfg(); gmcModal('Booking studio', `${gmcDate()}${gmcCust()}${field('Paket *', `<select class="input" name="pkg">${Object.entries(c.packages).map(([k, [l, p]]) => `<option value="${k}">${l} — ${money(p)}</option>`).join('')}</select>`)}${gmcDate('shoot', 'Tanggal pemotretan *')}${gmcNum('DP', 'dp', 0)}${gmcBank()}${field('Catatan', '<input class="input" name="note">')}`,
    f => [sfoBookOps({ date: f.date.value, customerId: f.customerId.value, pkg: f.pkg.value, shootDate: f.shoot.value, dp: f.dp.value, bank: f.bank.value, note: f.note.value.trim() }), 'Studio foto', 'Booking dicatat', f.date.value]); })],
  ['[data-sfo-done]', (x, e, { W }) => W(() => { const b = byId('sfoBookings', x.dataset.sfoDone); gmcModal(`Sesi selesai — ${b.number}`, `${gmcDate()}<div class="span3"><table class="table"><tr><th>Tambahan (cetak/album)</th><th>Jumlah</th><th>Harga</th></tr>${[0, 1, 2].map(i => `<tr><td><input class="input" name="xd_${i}"></td><td><input class="input num" type="number" name="xq_${i}"></td><td><input class="input num" type="number" step="any" name="xp_${i}"></td></tr>`).join('')}</table></div>${field('Fotografer lepas', `<select class="input" name="vendorId">${options(DB.vendors.filter(v => v.active !== false), '', { blank: '— tidak ada —' })}</select>`)}${gmcNum('Honor bruto', 'fee', 0)}${gmcBank('Rekening honor')}<p class="small span3">DP ${money(b.dp)} diterapkan ke faktur.</p>`,
    f => [sfoDoneOps(b, { date: f.date.value, vendorId: f.vendorId.value, fee: f.fee.value, bank: f.bank.value, extras: [0, 1, 2].map(i => ({ desc: f['xd_' + i].value.trim(), qty: f['xq_' + i].value, price: f['xp_' + i].value })) }), 'Studio foto', 'Faktur diterbitkan', f.date.value]); })],
  ['[data-sfo-cancel]', (x, e, { W }) => W(() => { const b = byId('sfoBookings', x.dataset.sfoCancel); gmcModal(`Batalkan ${b.number}`, `${gmcDate()}<p class="small span3">DP ${money(b.dp)} hangus dan diakui sebagai pendapatan.</p>`, f => [sfoCancelOps(b, { date: f.date.value }), 'Studio foto', 'Booking dibatalkan', f.date.value]); })],
  ['[data-sfo-gear]', (x, e, { W }) => W(() => gmcModal('Alat sewa', `${field('Kode *', '<input class="input" name="code">')}${field('Nama *', '<input class="input" name="name" placeholder="mis. Kamera mirrorless full frame">')}${gmcNum('Tarif per hari *', 'rate')}`, f => [sfoGearOps({ code: f.code.value.trim(), name: f.name.value.trim(), rate: f.rate.value }), 'Studio foto', 'Alat ditambahkan']))],
  ['[data-sfo-rent]', (x, e, { W }) => W(() => { const G = DB.sfoGear.filter(g => !sfoOut(g.id)); if (!G.length) return toast('Tidak ada alat tersedia', 'err'); gmcModal('Sewa alat', `${gmcDate()}${gmcCust('Penyewa *')}${gmcNum('Lama sewa (hari) *', 'days', 1)}${gmcNum('Deposit', 'dep', 0)}${gmcBank()}<div class="span3">${G.map(g => `<label class="check"><input type="checkbox" name="g_${g.id}"> ${esc(g.code)} ${esc(g.name)} — ${money(g.rate)}/hari</label>`).join('')}</div>`,
    f => [sfoRentOps({ date: f.date.value, customerId: f.customerId.value, days: f.days.value, deposit: f.dep.value, bank: f.bank.value, gearIds: G.filter(g => f['g_' + g.id].checked).map(g => g.id) }), 'Studio foto', 'Sewa dicatat', f.date.value]); })],
  ['[data-sfo-return]', (x, e, { W }) => W(() => { const r = byId('sfoRents', x.dataset.sfoReturn); gmcModal(`Pengembalian ${r.number}`, `${gmcDate()}<p class="small span3">Jatuh tempo ${fmtDate(r.due)} · deposit ${money(r.deposit)}.</p>${gmcNum('Klaim kerusakan', 'dmg', 0)}${field('Keterangan kerusakan', '<input class="input" name="dn">')}${gmcBank()}`,
    f => [sfoReturnOps(r, { date: f.date.value, damage: f.dmg.value, damageNote: f.dn.value.trim(), bank: f.bank.value }), 'Studio foto', 'Pengembalian dicatat', f.date.value]); })],
  ['[data-sfo-cfg]', (x, e, { A }) => A(() => { const c = sfoCfg(); gmcModal('Paket & denda', `${Object.entries(c.packages).map(([k, [l, p]]) => gmcNum(l, 'p_' + k, p)).join('')}${gmcNum('Kelipatan denda terlambat (× tarif harian)', 'late', c.lateMult)}`, f => { saveCompany({ ...DB.company, sfo: { packages: Object.fromEntries(Object.entries(c.packages).map(([k, [l]]) => [k, [l, num(f['p_' + k].value)]])), lateMult: num(f.late.value) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
);
