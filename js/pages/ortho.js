/* =========================================================
   Batch DF — Klinik gigi ortodonti & kos-kosan
   1. Ortodonti: paket behel dicatat sebagai piutang paket & pendapatan diterima di muka; DP + cicilan
      bulanan mengurangi piutang; pendapatan diakui per kunjungan kontrol (harga ÷ jumlah kunjungan);
      tunggakan cicilan; tambahan bracket lepas & retainer; pasien berhenti → piutang yang belum
      dibayar dibatalkan, bagian yang sudah dibayar tetapi belum dikerjakan dikembalikan sesuai
      persentase kebijakan dan sisanya hangus menjadi pendapatan
   2. Kos-kosan: kamar per tipe; sewa bulanan (bulan pertama prorata) atau tahunan (ditagih di muka,
      diakui per bulan); deposit; meteran listrik per kamar ditagihkan sebagai pemulihan beban listrik;
      denda keterlambatan per hari dengan batas; check-out: sisa sewa tahunan hangus, deposit dipakai
      untuk kerusakan & tagihan terbuka lalu sisanya dikembalikan; tingkat hunian per tipe
   ========================================================= */
Object.assign(IND_MODS, {
  ort: ['Klinik ortodonti', 'Paket behel dengan DP & cicilan, pendapatan diakui per kunjungan kontrol, tunggakan, bracket & retainer, pasien berhenti dengan refund sesuai kebijakan.', '#/orthodontic'],
  kos: ['Kos-kosan', 'Kamar per tipe, sewa bulanan/tahunan, deposit, meteran listrik per kamar, denda terlambat, check-out dengan potongan kerusakan, tingkat hunian.', '#/boarding-house'],
});
Object.assign(IND_ACCTS, {
  ort: [['1-1284', 'Piutang Paket Ortodonti', 'oca', 'ort_ar'], ['2-2206', 'Pendapatan Ortodonti Diterima di Muka', 'ocl', 'ort_unearned'], ['4-4142', 'Pendapatan Perawatan Ortodonti', 'income', 'ort_rev'], ['4-4143', 'Pendapatan Bracket & Retainer', 'income', 'ort_extra'], ['4-4144', 'Pendapatan Paket Ortodonti Hangus', 'income', 'ort_forfeit']],
  kos: [['2-2207', 'Deposit Penghuni Kos', 'ocl', 'kos_dep'], ['2-2208', 'Sewa Kos Diterima di Muka', 'ocl', 'kos_unearned'], ['4-4145', 'Pendapatan Sewa Kamar Kos', 'income', 'kos_rent'], ['4-4146', 'Pendapatan Denda & Kerusakan Kos', 'income', 'kos_other'], ['6-6071', 'Beban Listrik Kos (neto tagihan ulang)', 'expense', 'kos_util']],
});
const ortA = k => sysAcct(k)?.id || '';
const ortJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });

/* ---------- Ortodonti ---------- */
const ORT_DEF = { price: 15000000, visits: 24, refundPct: 50, extras: { bracket: ['Ganti bracket lepas', 250000], retainer: ['Retainer', 1500000] } };
const ortCfg = () => { const c = DB.company.ort || {}; return { ...ORT_DEF, ...c, extras: { ...ORT_DEF.extras, ...(c.extras || {}) } }; };
const ortRecog = id => round2(sum(DB.ortVisits.filter(v => v.contractId === id), v => v.amount));
const ortPaid = id => round2(sum(DB.ortPays.filter(p => p.contractId === id), p => p.amount));
const ortDone = id => DB.ortVisits.filter(v => v.contractId === id).length;
/* Jadwal cicilan: (harga − DP) dibagi rata, jatuh tempo tanggal 10 tiap bulan mulai bulan berikutnya */
function ortSchedule(c) {
  const rest = round2(c.price - c.dp), n = c.installments, m = n ? Math.round(rest / n) : 0;
  return Array.from({ length: n }, (_, i) => ({ k: i + 1, due: addMonths(c.date, i + 1).slice(0, 8) + '10', amount: i === n - 1 ? round2(rest - m * (n - 1)) : m }));
}
const ortArrears = (c, asOf = todayISO()) => c.status !== 'active' ? 0 : Math.max(0, round2(c.dp + sum(ortSchedule(c).filter(s => s.due <= asOf), s => s.amount) - ortPaid(c.id)));
function ortStartOps({ date, customerId, price, visits, dp, installments, bank, note }, alloc = numberAllocator()) {
  const p = round2(num(price)), n = Math.round(num(visits)), d = round2(num(dp)), k = Math.round(num(installments));
  if (!customerId) throw new Error('Pilih pasien'); if (DB.ortContracts.some(c => c.customerId === customerId && c.status === 'active')) throw new Error(`${partyName('customers', customerId)} masih memiliki paket aktif`);
  if (!(p > 0) || !(n > 0)) throw new Error('Isi harga paket dan jumlah kunjungan'); if (d < 0 || d > p) throw new Error(`DP 0–${money(p)}`); if (k < 0 || (d < p && !(k > 0))) throw new Error('Isi jumlah cicilan untuk sisa harga'); if (d > 0 && !bank) throw new Error('Pilih akun kas');
  const c = { id: uid(), number: `ORT-${String(DB.ortContracts.length + 1).padStart(4, '0')}`, date, customerId, price: p, visits: n, dp: d, installments: d < p ? k : 0, note: note || '', status: 'active' };
  const ops = [{ coll: 'journals', data: ortJ(date, `Paket ortodonti ${c.number} — ${partyName('customers', customerId)}`, [{ acct: ortA('ort_ar'), debit: p, partyId: customerId }, { acct: ortA('ort_unearned'), credit: p }], { ortContractId: c.id }, alloc) }, { coll: 'ortContracts', data: c }];
  if (d > 0) { const pay = { id: uid(), contractId: c.id, date, amount: d, kind: 'dp' }; ops.push({ coll: 'journals', data: ortJ(date, `DP paket ortodonti ${c.number}`, [{ acct: bank, debit: d }, { acct: ortA('ort_ar'), credit: d, partyId: customerId }], { ortPayId: pay.id }, alloc) }, { coll: 'ortPays', data: pay }); }
  return ops;
}
function ortPayOps(c, { date, amount, bank }, alloc = numberAllocator()) {
  const a = round2(num(amount)), out = round2(c.price - ortPaid(c.id)); if (c.status !== 'active') throw new Error(`Paket ${c.number} tidak aktif`);
  if (!(a > 0)) throw new Error('Isi nilai cicilan'); if (a > out + 0.004) throw new Error(`Sisa harga paket ${money(out)}`); if (!bank) throw new Error('Pilih akun kas');
  const pay = { id: uid(), contractId: c.id, date, amount: a, kind: 'inst' };
  return [{ coll: 'journals', data: ortJ(date, `Cicilan paket ortodonti ${c.number}`, [{ acct: bank, debit: a }, { acct: ortA('ort_ar'), credit: a, partyId: c.customerId }], { ortPayId: pay.id }, alloc) }, { coll: 'ortPays', data: pay }];
}
/* Kunjungan kontrol ke-k mengakui harga ÷ jumlah kunjungan; kunjungan terakhir mengambil sisa pembulatan */
function ortVisitOps(c, { date, note }, alloc = numberAllocator()) {
  if (c.status !== 'active') throw new Error(`Paket ${c.number} tidak aktif`); if (date < c.date) throw new Error('Tanggal sebelum paket dimulai');
  const k = ortDone(c.id) + 1; if (k > c.visits) throw new Error('Semua kunjungan paket sudah selesai');
  const amt = k === c.visits ? round2(c.price - ortRecog(c.id)) : round2(Math.round(c.price / c.visits)), v = { id: uid(), contractId: c.id, date, k, amount: amt, note: note || '' };
  return [{ coll: 'journals', data: ortJ(date, `Kontrol ortodonti ${c.number} ke-${k}/${c.visits}`, [{ acct: ortA('ort_unearned'), debit: amt }, { acct: ortA('ort_rev'), credit: amt }], { ortVisitId: v.id }, alloc) }, { coll: 'ortVisits', data: v }, ...(k === c.visits ? [{ coll: 'ortContracts', data: { ...c, status: 'done', doneOn: date } }] : [])];
}
function ortExtraOps(c, { date, kind, qty, bank }, alloc = numberAllocator(), cfg = ortCfg()) {
  const X = cfg.extras[kind], q = Math.round(num(qty)); if (!X) throw new Error('Pilih jenis tambahan'); if (!(q > 0)) throw new Error('Isi jumlah'); if (!bank) throw new Error('Pilih akun kas');
  const a = round2(q * num(X[1])), e = { id: uid(), contractId: c.id, date, kind, qty: q, amount: a };
  return [{ coll: 'journals', data: ortJ(date, `${X[0]} × ${q} — ${c.number}`, [{ acct: bank, debit: a }, { acct: ortA('ort_extra'), credit: a, partyId: c.customerId }], { ortExtraId: e.id }, alloc) }, { coll: 'ortExtras', data: e }];
}
/* Berhenti: sisa diterima di muka = harga − diakui. Piutang yang belum dibayar dibatalkan terhadapnya;
   kelebihan bayar atas pekerjaan (dibayar − diakui) dikembalikan refundPct %, sisanya hangus */
function ortStopCalc(c, pct = ortCfg().refundPct) {
  const rec = ortRecog(c.id), paid = ortPaid(c.id), left = round2(c.price - rec), out = round2(c.price - paid), cancel = Math.min(out, left), over = round2(left - cancel), refund = round2(Math.round(over * num(pct) / 100));
  return { rec, paid, left, out, cancel, over, refund, forfeit: round2(over - refund), owed: round2(out - cancel) };
}
function ortStopOps(c, { date, bank, reason }, alloc = numberAllocator(), cfg = ortCfg()) {
  if (c.status !== 'active') throw new Error(`Paket ${c.number} tidak aktif`); const S = ortStopCalc(c, cfg.refundPct); if (S.refund > 0 && !bank) throw new Error('Pilih akun kas untuk refund');
  return [{ coll: 'journals', data: ortJ(date, `Pasien berhenti — ${c.number}${reason ? ' (' + reason + ')' : ''}`, [{ acct: ortA('ort_unearned'), debit: S.left }, { acct: ortA('ort_ar'), credit: S.cancel, partyId: c.customerId }, { acct: bank, credit: S.refund }, { acct: ortA('ort_forfeit'), credit: S.forfeit }], { ortContractId: c.id }, alloc) },
    { coll: 'ortContracts', data: { ...c, status: 'stopped', stoppedOn: date, reason: reason || '', ...S } }];
}

/* ---------- Kos-kosan ---------- */
const KOS_DEF = { types: { std: ['Standar', 1200000, 13200000], ac: ['AC + KM dalam', 1800000, 19800000] }, kwh: 1500, dueDay: 10, lateDay: 10000, lateMax: 300000 };
const kosCfg = () => { const c = DB.company.kos || {}; return { ...KOS_DEF, ...c, types: { ...KOS_DEF.types, ...(c.types || {}) } }; };
const kosDim = m => Number(monthEnd(m + '-01').slice(8));
const kosStayOf = roomId => DB.kosStays.find(s => s.roomId === roomId && s.status === 'active');
function kosRoomOps({ code, type }, cfg = kosCfg()) {
  if (!code) throw new Error('Isi nomor kamar'); if (!cfg.types[type]) throw new Error('Pilih tipe kamar'); if (DB.kosRooms.some(r => r.code.toLowerCase() === code.toLowerCase())) throw new Error(`Kamar ${code} sudah ada`);
  return [{ coll: 'kosRooms', data: { id: uid(), code, type } }];
}
function kosInOps({ date, roomId, customerId, term, deposit, kwh0, bank }, alloc = numberAllocator(), cfg = kosCfg()) {
  const r = byId('kosRooms', roomId), d = round2(num(deposit)); if (!r) throw new Error('Pilih kamar'); if (!customerId) throw new Error('Pilih penghuni'); if (!['m', 'y'].includes(term)) throw new Error('Pilih jangka sewa');
  const o = kosStayOf(roomId); if (o) throw new Error(`Kamar ${r.code} masih dihuni (${o.number})`); if (d < 0) throw new Error('Deposit tidak boleh negatif'); if (d > 0 && !bank) throw new Error('Pilih akun kas');
  const T = cfg.types[r.type], rate = num(term === 'y' ? T[2] : T[1]), s = { id: uid(), number: `KS-${String(DB.kosStays.length + 1).padStart(4, '0')}`, date, roomId, customerId, term, rate, deposit: d, kwh0: round2(num(kwh0)), status: 'active' }, ops = [];
  if (d > 0) ops.push({ coll: 'journals', data: ortJ(date, `Deposit kos ${s.number} kamar ${r.code}`, [{ acct: bank, debit: d }, { acct: ortA('kos_dep'), credit: d, partyId: customerId }], { kosStayId: s.id }, alloc) });
  if (term === 'y') { const inv = ind3Inv(customerId, date, [{ itemId: '', desc: `Sewa tahunan kamar ${r.code} ${fmtDate(monthStart(date))} – ${fmtDate(monthEnd(addMonths(date, 11)))}`, qty: 1, rate, taxable: false, incAcct: ortA('kos_unearned') }], { taxRate: 0, kosStayId: s.id }, alloc); ops.push({ coll: 'invoices', data: inv }); s.yearInvId = inv.id; }
  return [...ops, { coll: 'kosStays', data: s }];
}
const kosPrevRead = (s, month) => { const R = DB.kosReads.filter(x => x.stayId === s.id && x.month < month).sort((a, b) => b.month.localeCompare(a.month)); return R.length ? R[0].reading : s.kwh0; };
function kosReadOps(s, { month, reading }) {
  const v = round2(num(reading)), p = kosPrevRead(s, month); if (s.status !== 'active') throw new Error('Penghuni sudah keluar'); if (!/^\d{4}-\d{2}$/.test(month || '')) throw new Error('Isi bulan');
  if (DB.kosReads.some(x => x.stayId === s.id && x.month === month)) throw new Error(`Meteran ${month} sudah dicatat`); if (DB.kosReads.some(x => x.stayId === s.id && x.month > month)) throw new Error('Sudah ada catatan bulan berikutnya');
  if (!(v >= p)) throw new Error(`Angka meteran tidak boleh kurang dari ${_nf.format(p)}`);
  return [{ coll: 'kosReads', data: { id: uid(), stayId: s.id, month, reading: v, kwh: round2(v - p) } }];
}
/* Penagihan bulan m: penghuni bulanan → faktur sewa (bulan pertama prorata) + listrik;
   penghuni tahunan → pengakuan 1/12 sewa diterima di muka + faktur listrik */
function kosBillOps(month, date, alloc = numberAllocator(), cfg = kosCfg()) {
  if (!/^\d{4}-\d{2}$/.test(month || '')) throw new Error('Isi bulan'); if (month > date.slice(0, 7)) throw new Error('Bulan belum berjalan');
  const ops = [], dim = kosDim(month), due0 = `${month}-${String(Math.min(cfg.dueDay, dim)).padStart(2, '0')}`;
  for (const s of DB.kosStays.filter(s => s.status === 'active' && s.date.slice(0, 7) <= month && !DB.kosBills.some(b => b.stayId === s.id && b.month === month))) {
    const r = byId('kosRooms', s.roomId), rd = DB.kosReads.find(x => x.stayId === s.id && x.month === month), kwh = rd ? rd.kwh : 0, elec = round2(kwh * num(cfg.kwh)), L = [];
    let rent = 0, recog = 0;
    if (s.term === 'm') { rent = s.date.slice(0, 7) === month ? round2(Math.round(s.rate * (dim - Number(s.date.slice(8)) + 1) / dim)) : s.rate; L.push({ itemId: '', desc: `Sewa kamar ${r.code} ${month}${rent !== s.rate ? ' (prorata)' : ''}`, qty: 1, rate: rent, taxable: false, incAcct: ortA('kos_rent') }); }
    else { const idx = DB.kosBills.filter(b => b.stayId === s.id && b.recog > 0).length; if (idx < 12) { recog = idx === 11 ? round2(s.rate - sum(DB.kosBills.filter(b => b.stayId === s.id), b => b.recog)) : round2(Math.round(s.rate / 12)); ops.push({ coll: 'journals', data: ortJ(date, `Pengakuan sewa tahunan ${s.number} kamar ${r.code} ${month} (${idx + 1}/12)`, [{ acct: ortA('kos_unearned'), debit: recog }, { acct: ortA('kos_rent'), credit: recog }], { kosStayId: s.id }, alloc) }); } }
    if (elec > 0) L.push({ itemId: '', desc: `Listrik kamar ${r.code} ${month}: ${_nf.format(kwh)} kWh × ${money(cfg.kwh)}`, qty: 1, rate: elec, taxable: false, incAcct: ortA('kos_util') });
    let invoiceId = '', dueDate = '';
    if (L.length) { dueDate = due0 < s.date ? s.date : due0; const inv = ind3Inv(s.customerId, date, L, { taxRate: 0, dueDate, kosStayId: s.id }, alloc); ops.push({ coll: 'invoices', data: inv }); invoiceId = inv.id; }
    if (L.length || recog) ops.push({ coll: 'kosBills', data: { id: uid(), stayId: s.id, month, invoiceId, dueDate, rent, kwh, elec, recog, feeInvId: '' } });
  }
  if (!ops.length) throw new Error(`Tidak ada tagihan baru untuk ${month}`);
  return ops;
}
/* Denda: tagihan sewa bulanan yang lewat jatuh tempo & belum lunas → hari terlambat × denda harian, maksimal lateMax, sekali per tagihan */
function kosLateList(date, cfg = kosCfg()) {
  return DB.kosBills.filter(b => b.rent > 0 && !b.feeInvId && b.invoiceId && date > b.dueDate).map(b => { const inv = byId('invoices', b.invoiceId); return { b, inv, bal: inv ? invoiceBalance(inv) : 0, days: Math.round((new Date(date) - new Date(b.dueDate)) / 864e5) }; })
    .filter(x => x.bal > 0.004).map(x => ({ ...x, fee: Math.min(num(cfg.lateMax), x.days * num(cfg.lateDay)) }));
}
function kosLateOps(date, alloc = numberAllocator(), cfg = kosCfg()) {
  const X = kosLateList(date, cfg); if (!X.length) throw new Error('Tidak ada tagihan terlambat'); const ops = [];
  for (const x of X) { const s = byId('kosStays', x.b.stayId), inv = ind3Inv(s.customerId, date, [{ itemId: '', desc: `Denda keterlambatan sewa ${x.b.month} — ${x.days} hari`, qty: 1, rate: x.fee, taxable: false, incAcct: ortA('kos_other') }], { taxRate: 0, kosStayId: s.id }, alloc); ops.push({ coll: 'invoices', data: inv }, { coll: 'kosBills', data: { ...x.b, feeInvId: inv.id, fee: x.fee } }); }
  return ops;
}
const kosOpenInv = s => DB.invoices.filter(i => i.kosStayId === s.id && invoiceBalance(i) > 0.004).sort((a, b) => a.date.localeCompare(b.date) || String(a.number).localeCompare(String(b.number)));
/* Check-out: sisa sewa tahunan yang belum diakui hangus menjadi pendapatan; deposit dipakai untuk
   klaim kerusakan dan tagihan terbuka (terlama dulu), sisanya dikembalikan */
function kosOutOps(s, { date, damage, note, bank }, alloc = numberAllocator()) {
  if (s.status !== 'active') throw new Error(`${s.number} sudah check-out`); if (date < s.date) throw new Error('Tanggal sebelum check-in');
  const r = byId('kosRooms', s.roomId), dmg = round2(num(damage)), ops = [], left = s.term === 'y' ? round2(s.rate - sum(DB.kosBills.filter(b => b.stayId === s.id), b => b.recog)) : 0;
  if (left > 0) ops.push({ coll: 'journals', data: ortJ(date, `Sisa sewa tahunan hangus — ${s.number} kamar ${r.code}`, [{ acct: ortA('kos_unearned'), debit: left }, { acct: ortA('kos_rent'), credit: left }], { kosStayId: s.id }, alloc) });
  const open = kosOpenInv(s).map(i => ({ id: i.id, bal: invoiceBalance(i) }));
  if (dmg > 0) { const inv = ind3Inv(s.customerId, date, [{ itemId: '', desc: `Klaim kerusakan kamar ${r.code}${note ? ' — ' + note : ''}`, qty: 1, rate: dmg, taxable: false, incAcct: ortA('kos_other') }], { taxRate: 0, kosStayId: s.id }, alloc); ops.push({ coll: 'invoices', data: inv }); open.unshift({ id: inv.id, bal: dmg }); }
  let dep = s.deposit; const applied = [];
  for (const o of open) { if (dep <= 0.004) break; const a = round2(Math.min(dep, o.bal)); applied.push({ docId: o.id, amount: a }); dep = round2(dep - a); }
  const used = round2(s.deposit - dep); if (dep > 0 && !bank) throw new Error('Pilih akun kas untuk pengembalian deposit');
  if (used > 0) ops.push({ coll: 'payments', data: { id: uid(), number: alloc('payment'), date, customerId: s.customerId, amount: used, method: 'Deposit', currency: HOME_CUR, fxRate: 1, depositAcct: ortA('kos_dep'), applied } });
  if (dep > 0) ops.push({ coll: 'journals', data: ortJ(date, `Pengembalian deposit ${s.number} kamar ${r.code}`, [{ acct: ortA('kos_dep'), debit: dep, partyId: s.customerId }, { acct: bank, credit: dep }], { kosStayId: s.id }, alloc) });
  const owed = round2(sum(open, o => o.bal) - used);
  return [...ops, { coll: 'kosStays', data: { ...s, status: 'out', out: date, damage: dmg, forfeit: left, depUsed: used, refund: dep, owed } }];
}
function kosOcc(cfg = kosCfg()) {
  const T = Object.entries(cfg.types).map(([k, [l, m, y]]) => { const R = DB.kosRooms.filter(r => r.type === k), occ = R.filter(r => kosStayOf(r.id)).length; return { k, label: l, monthly: m, yearly: y, rooms: R.length, occ, pct: R.length ? round2(occ / R.length * 100) : 0 }; });
  const n = sum(T, t => t.rooms), o = sum(T, t => t.occ); return { types: T, rooms: n, occ: o, pct: n ? round2(o / n * 100) : 0 };
}

/* ---------- Halaman ---------- */
function pageOrthodontic() {
  const head = pageHead('Klinik Ortodonti', '', 'Paket behel dengan DP dan cicilan, pendapatan diakui per kunjungan kontrol, tunggakan cicilan, bracket dan retainer, serta pasien berhenti dengan refund sesuai kebijakan.') + indTabs('#/orthodontic');
  if (!indOn('ort')) return head + indGate('ort');
  const w = can('write'), c = ortCfg(), C = DB.ortContracts.slice().sort((a, b) => (a.status === 'active' ? 0 : 1) - (b.status === 'active' ? 0 : 1) || b.date.localeCompare(a.date)).slice(0, 30), act = DB.ortContracts.filter(x => x.status === 'active');
  const ST = { active: ['Berjalan', 'st-sent'], done: ['Selesai', 'st-paid'], stopped: ['Berhenti', 'st-void'] };
  return head + `<div class="filters">${w ? `<button class="btn primary" data-ort-new>${icon('plus', 16)} Paket baru</button>` : ''}${can('admin') ? `<button class="btn" data-ort-cfg>${icon('gear', 16)} Kebijakan</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Pasien aktif</span><b>${act.length}</b></div><div class="kpi"><span>Diterima di muka</span><b>${money(acctBalance(ortA('ort_unearned')))}</b><small>piutang paket ${money(acctBalance(ortA('ort_ar')))}</small></div><div class="kpi"><span>Tunggakan cicilan</span><b>${money(sum(act, x => ortArrears(x)))}</b><small>${act.filter(x => ortArrears(x) > 0).length} pasien</small></div><div class="kpi"><span>Pendapatan</span><b>${money(acctBalance(ortA('ort_rev')) + acctBalance(ortA('ort_extra')) + acctBalance(ortA('ort_forfeit')))}</b><small>bracket/retainer ${money(acctBalance(ortA('ort_extra')))}</small></div></div>` +
    (C.length ? dataTable([{ h: 'Paket', f: x => `<b>${esc(x.number)}</b> ${esc(partyName('customers', x.customerId))}<div class="muted small">${fmtDate(x.date)} · ${money(x.price)}</div>` }, { h: 'Kunjungan', cls: 'num', f: x => `${ortDone(x.id)} / ${x.visits}<div class="muted small">diakui ${money(ortRecog(x.id))}</div>` }, { h: 'Dibayar', cls: 'num', f: x => `${money(ortPaid(x.id))}<div class="muted small">DP ${money(x.dp)}${x.installments ? ` · ${x.installments}× cicilan` : ''}</div>` },
      { h: 'Tunggakan', cls: 'num', f: x => { const a = ortArrears(x); return a > 0 ? `<span class="neg">${money(a)}</span>` : '—'; } }, { h: 'Status', f: x => `<span class="pill ${ST[x.status][1]}">${ST[x.status][0]}</span>${x.status === 'stopped' ? `<div class="muted small">refund ${money(x.refund)} · hangus ${money(x.forfeit)}</div>` : ''}` },
      { h: '', cls: 'right', f: x => w && x.status === 'active' ? `<button class="btn sm primary" data-ort-visit="${x.id}">Kontrol</button> <button class="btn sm" data-ort-pay="${x.id}">Cicilan</button> <button class="btn sm" data-ort-extra="${x.id}">Tambahan</button> <button class="btn sm danger" data-ort-stop="${x.id}">Berhenti</button>` : '' }], C) : '<p class="muted">Belum ada paket ortodonti.</p>') +
    `<p class="muted small">Harga paket dicatat sebagai piutang paket dan pendapatan diterima di muka; DP dan cicilan (jatuh tempo tanggal 10 tiap bulan) mengurangi piutang. Setiap kunjungan kontrol mengakui harga ÷ jumlah kunjungan sebagai pendapatan. Bila pasien berhenti, piutang yang belum dibayar dibatalkan, bagian yang sudah dibayar tetapi belum dikerjakan dikembalikan ${_nf.format(c.refundPct)}% dan sisanya hangus menjadi pendapatan. Tambahan: ${Object.values(c.extras).map(([l, p]) => `${l} ${money(p)}`).join(' · ')}.</p>`;
}
function pageBoardingHouse() {
  const head = pageHead('Kos-kosan', '', 'Kamar per tipe, sewa bulanan atau tahunan, deposit, meteran listrik per kamar, denda keterlambatan, check-out dengan potongan kerusakan, dan tingkat hunian.') + indTabs('#/boarding-house');
  if (!indOn('kos')) return head + indGate('kos');
  const w = can('write'), c = kosCfg(), O = kosOcc(c), today = todayISO(), late = kosLateList(today, c), month = today.slice(0, 7);
  const ar = sum(DB.invoices.filter(i => i.kosStayId), i => invoiceBalance(i));
  return head + `<div class="filters">${w ? `<button class="btn primary" data-kos-in>${icon('plus', 16)} Check-in</button><button class="btn" data-kos-bill>Tagih bulan</button><button class="btn" data-kos-late>Denda${late.length ? ` (${late.length})` : ''}</button><button class="btn" data-kos-room>Kamar</button>` : ''}${can('admin') ? `<button class="btn" data-kos-cfg>${icon('gear', 16)} Tarif</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Tingkat hunian</span><b>${_nf.format(O.pct)}%</b><small>${O.occ} / ${O.rooms} kamar</small></div><div class="kpi"><span>Piutang sewa</span><b>${money(ar)}</b><small>${late.length} tagihan terlambat</small></div><div class="kpi"><span>Deposit penghuni</span><b>${money(acctBalance(ortA('kos_dep')))}</b><small>sewa di muka ${money(acctBalance(ortA('kos_unearned')))}</small></div><div class="kpi"><span>Pendapatan sewa</span><b>${money(acctBalance(ortA('kos_rent')))}</b><small>denda & kerusakan ${money(acctBalance(ortA('kos_other')))}</small></div></div>` +
    (O.types.some(t => t.rooms) ? '<h3>Hunian per tipe</h3>' + dataTable([{ h: 'Tipe', f: t => esc(t.label) }, { h: 'Tarif', cls: 'num', f: t => `${money(t.monthly)}/bln<div class="muted small">${money(t.yearly)}/thn</div>` }, { h: 'Terisi', cls: 'num', f: t => `${t.occ} / ${t.rooms}` }, { h: 'Hunian', cls: 'num', f: t => `${_nf.format(t.pct)}%` }], O.types.filter(t => t.rooms)) : '') +
    (DB.kosRooms.length ? '<h3>Kamar</h3>' + dataTable([{ h: 'Kamar', f: r => `<b>${esc(r.code)}</b> <span class="muted small">${esc(c.types[r.type]?.[0] || r.type)}</span>` }, { h: 'Penghuni', f: r => { const s = kosStayOf(r.id); return s ? `${esc(partyName('customers', s.customerId))}<div class="muted small">${esc(s.number)} · ${s.term === 'y' ? 'tahunan' : 'bulanan'} sejak ${fmtDate(s.date)}</div>` : '<span class="muted">kosong</span>'; } },
      { h: 'Meteran', cls: 'num', f: r => { const s = kosStayOf(r.id); if (!s) return ''; const rd = DB.kosReads.find(x => x.stayId === s.id && x.month === month); return rd ? `${_nf.format(rd.reading)}<div class="muted small">${_nf.format(rd.kwh)} kWh</div>` : `<span class="muted small">${month} belum</span>`; } }, { h: 'Tagihan terbuka', cls: 'num', f: r => { const s = kosStayOf(r.id); return s ? money(sum(kosOpenInv(s), i => invoiceBalance(i))) : ''; } },
      { h: '', cls: 'right', f: r => { const s = kosStayOf(r.id); return w && s ? `<button class="btn sm" data-kos-read="${s.id}">Meteran</button> <button class="btn sm danger" data-kos-out="${s.id}">Check-out</button>` : ''; } }], DB.kosRooms.slice().sort((a, b) => a.code.localeCompare(b.code))) : '') +
    `<p class="muted small">Sewa bulanan ditagih tiap bulan dengan jatuh tempo tanggal ${c.dueDay} (bulan pertama prorata per hari). Sewa tahunan ditagih di muka sebagai pendapatan diterima di muka dan diakui 1/12 tiap bulan. Listrik ${money(c.kwh)}/kWh ditagihkan ulang dan mengurangi beban listrik. Denda ${money(c.lateDay)}/hari setelah jatuh tempo, maksimal ${money(c.lateMax)} per tagihan. Saat check-out, sisa sewa tahunan hangus, deposit dipakai untuk kerusakan dan tagihan terbuka, lalu sisanya dikembalikan.</p>`;
}
const ortModal = (title, body, run) => { const m = openModal({ title, body: `<form data-ortf class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-ortf]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const ortDate = () => field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`);
const ortNum = (label, name, val = '') => field(label, `<input class="input num" type="number" step="any" name="${name}" value="${val}">`);
const ortBank = (label = 'Akun kas') => { const B = DB.accounts.filter(a => a.type === 'bank' && a.active !== false); return field(label, `<select class="input" name="bank">${options(B, B[0]?.id, { label: acctLabel })}</select>`); };
const ortCust = (label = 'Pasien *') => field(label, `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih' })}</select>`);
CLICK_EXT.push(
  ['[data-ort-new]', (x, e, { W }) => W(() => { const c = ortCfg(); ortModal('Paket ortodonti', `${ortDate()}${ortCust()}${ortNum('Harga paket *', 'price', c.price)}${ortNum('Jumlah kunjungan kontrol *', 'visits', c.visits)}${ortNum('DP', 'dp', 0)}${ortNum('Jumlah cicilan bulanan', 'inst', 12)}${ortBank()}${field('Catatan', '<input class="input" name="note" placeholder="mis. behel metal atas-bawah">')}`,
    f => [ortStartOps({ date: f.date.value, customerId: f.customerId.value, price: f.price.value, visits: f.visits.value, dp: f.dp.value, installments: f.inst.value, bank: f.bank.value, note: f.note.value.trim() }), 'Ortodonti', 'Paket dicatat', f.date.value]); })],
  ['[data-ort-pay]', (x, e, { W }) => W(() => { const c = byId('ortContracts', x.dataset.ortPay), nx = ortSchedule(c).find(s => s.due >= todayISO()); ortModal(`Cicilan ${c.number}`, `${ortDate()}${ortNum('Nilai *', 'amount', ortArrears(c) || nx?.amount || '')}${ortBank()}<p class="small span3">Sisa harga ${money(c.price - ortPaid(c.id))} · tunggakan ${money(ortArrears(c))}.</p>`, f => [ortPayOps(c, { date: f.date.value, amount: f.amount.value, bank: f.bank.value }), 'Ortodonti', 'Cicilan diterima', f.date.value]); })],
  ['[data-ort-visit]', (x, e, { W }) => W(() => { const c = byId('ortContracts', x.dataset.ortVisit); ortModal(`Kontrol ${c.number} ke-${ortDone(c.id) + 1}/${c.visits}`, `${ortDate()}${field('Tindakan', '<input class="input" name="note" placeholder="mis. ganti karet, aktivasi kawat">')}`, f => [ortVisitOps(c, { date: f.date.value, note: f.note.value.trim() }), 'Ortodonti', 'Kunjungan dicatat', f.date.value]); })],
  ['[data-ort-extra]', (x, e, { W }) => W(() => { const c = byId('ortContracts', x.dataset.ortExtra), C = ortCfg(); ortModal(`Tambahan ${c.number}`, `${ortDate()}${field('Jenis *', `<select class="input" name="kind">${Object.entries(C.extras).map(([k, [l, p]]) => `<option value="${k}">${l} — ${money(p)}</option>`).join('')}</select>`)}${ortNum('Jumlah *', 'qty', 1)}${ortBank()}`, f => [ortExtraOps(c, { date: f.date.value, kind: f.kind.value, qty: f.qty.value, bank: f.bank.value }), 'Ortodonti', 'Tambahan dicatat', f.date.value]); })],
  ['[data-ort-stop]', (x, e, { W }) => W(() => { const c = byId('ortContracts', x.dataset.ortStop), S = ortStopCalc(c); ortModal(`Pasien berhenti — ${c.number}`, `${ortDate()}${field('Alasan', '<input class="input" name="reason">')}${ortBank()}<p class="small span3">Diakui ${money(S.rec)} · dibayar ${money(S.paid)} · piutang dibatalkan ${money(S.cancel)} · refund ${money(S.refund)} · hangus ${money(S.forfeit)}${S.owed > 0 ? ` · masih terutang ${money(S.owed)}` : ''}.</p>`, f => [ortStopOps(c, { date: f.date.value, reason: f.reason.value.trim(), bank: f.bank.value }), 'Ortodonti', 'Paket dihentikan', f.date.value]); })],
  ['[data-ort-cfg]', (x, e, { A }) => A(() => { const c = ortCfg(); ortModal('Kebijakan ortodonti', `${ortNum('Harga paket standar', 'price', c.price)}${ortNum('Jumlah kunjungan standar', 'visits', c.visits)}${ortNum('Refund pasien berhenti (%)', 'pct', c.refundPct)}${Object.entries(c.extras).map(([k, [l, p]]) => ortNum(l, 'x_' + k, p)).join('')}`, f => { saveCompany({ ...DB.company, ort: { price: num(f.price.value), visits: num(f.visits.value), refundPct: num(f.pct.value), extras: Object.fromEntries(Object.entries(c.extras).map(([k, [l]]) => [k, [l, num(f['x_' + k].value)]])) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
  ['[data-kos-room]', (x, e, { W }) => W(() => { const c = kosCfg(); ortModal('Kamar', `${field('Nomor kamar *', '<input class="input" name="code" placeholder="mis. A-01">')}${field('Tipe *', `<select class="input" name="type">${Object.entries(c.types).map(([k, [l]]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}`, f => [kosRoomOps({ code: f.code.value.trim(), type: f.type.value }), 'Kos-kosan', 'Kamar ditambahkan']); })],
  ['[data-kos-in]', (x, e, { W }) => W(() => { const R = DB.kosRooms.filter(r => !kosStayOf(r.id)), c = kosCfg(); if (!R.length) return toast('Tidak ada kamar kosong', 'err'); ortModal('Check-in', `${ortDate()}${field('Kamar *', `<select class="input" name="roomId">${options(R, '', { label: r => `${r.code} — ${c.types[r.type]?.[0]}` })}</select>`)}${ortCust('Penghuni *')}${field('Jangka sewa *', '<select class="input" name="term"><option value="m">Bulanan</option><option value="y">Tahunan</option></select>')}${ortNum('Deposit', 'dep', 0)}${ortNum('Meteran awal (kWh)', 'kwh0', 0)}${ortBank()}`,
    f => [kosInOps({ date: f.date.value, roomId: f.roomId.value, customerId: f.customerId.value, term: f.term.value, deposit: f.dep.value, kwh0: f.kwh0.value, bank: f.bank.value }), 'Kos-kosan', 'Check-in dicatat', f.date.value]); })],
  ['[data-kos-read]', (x, e, { W }) => W(() => { const s = byId('kosStays', x.dataset.kosRead), m = todayISO().slice(0, 7); ortModal(`Meteran ${byId('kosRooms', s.roomId)?.code}`, `${field('Bulan *', `<input class="input" type="month" name="month" value="${m}">`)}${ortNum('Angka meteran (kWh) *', 'reading')}<p class="small span3">Angka sebelumnya ${_nf.format(kosPrevRead(s, m))}.</p>`, f => [kosReadOps(s, { month: f.month.value, reading: f.reading.value }), 'Kos-kosan', 'Meteran dicatat']); })],
  ['[data-kos-bill]', (x, e, { W }) => W(() => ortModal('Tagih bulan', `${ortDate()}${field('Bulan *', `<input class="input" type="month" name="month" value="${todayISO().slice(0, 7)}">`)}<p class="small span3">Catat meteran listrik bulan ini sebelum menagih; meteran yang dicatat setelah penagihan tidak ikut ditagih.</p>`, f => [kosBillOps(f.month.value, f.date.value), 'Kos-kosan', 'Tagihan diterbitkan', f.date.value]))],
  ['[data-kos-late]', (x, e, { W }) => W(() => { const L = kosLateList(todayISO()); ortModal('Denda keterlambatan', `${ortDate()}<div class="span3">${L.length ? L.map(l => `<div class="small">${esc(partyName('customers', byId('kosStays', l.b.stayId)?.customerId))} · ${l.b.month} · ${l.days} hari · ${money(l.fee)}</div>`).join('') : '<p class="muted small">Tidak ada tagihan terlambat per hari ini.</p>'}</div>`, f => [kosLateOps(f.date.value), 'Kos-kosan', 'Denda ditagihkan', f.date.value]); })],
  ['[data-kos-out]', (x, e, { W }) => W(() => { const s = byId('kosStays', x.dataset.kosOut), open = sum(kosOpenInv(s), i => invoiceBalance(i)); ortModal(`Check-out ${byId('kosRooms', s.roomId)?.code} — ${s.number}`, `${ortDate()}${ortNum('Klaim kerusakan', 'dmg', 0)}${field('Keterangan', '<input class="input" name="note">')}${ortBank()}<p class="small span3">Deposit ${money(s.deposit)} · tagihan terbuka ${money(open)}.</p>`, f => [kosOutOps(s, { date: f.date.value, damage: f.dmg.value, note: f.note.value.trim(), bank: f.bank.value }), 'Kos-kosan', 'Check-out dicatat', f.date.value]); })],
  ['[data-kos-cfg]', (x, e, { A }) => A(() => { const c = kosCfg(); ortModal('Tarif kos', `${Object.entries(c.types).map(([k, [l, m, y]]) => `${ortNum(`${l} / bulan`, 'm_' + k, m)}${ortNum(`${l} / tahun`, 'y_' + k, y)}`).join('')}${ortNum('Listrik per kWh', 'kwh', c.kwh)}${ortNum('Jatuh tempo (tanggal)', 'due', c.dueDay)}${ortNum('Denda per hari', 'ld', c.lateDay)}${ortNum('Denda maksimal per tagihan', 'lm', c.lateMax)}`,
    f => { saveCompany({ ...DB.company, kos: { types: Object.fromEntries(Object.entries(c.types).map(([k, [l]]) => [k, [l, num(f['m_' + k].value), num(f['y_' + k].value)]])), kwh: num(f.kwh.value), dueDay: num(f.due.value), lateDay: num(f.ld.value), lateMax: num(f.lm.value) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
);
