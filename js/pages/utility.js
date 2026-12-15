/* =========================================================
   Batch CK — Penyedia air bersih (SPAM/PDAM desa) & pengelola parkir
   1. Air bersih: sambungan pelanggan per golongan (sosial, rumah tangga, niaga) dengan biaya sambungan baru,
      pencatatan meter bulanan, tarif blok progresif per golongan + beban tetap (abonemen), rekening jatuh tempo
      tanggal 20 bulan berikutnya, denda keterlambatan per rekening menunggak pada rekening berikutnya, pemutusan
      setelah tunggakan N bulan & penyambungan kembali setelah lunas dengan biaya, air tak berekening (NRW) =
      produksi − air terjual; air bersih bukan objek PPN
   2. Parkir: lokasi dengan kapasitas dan pemilik lahan, rekap karcis harian (mobil/motor) dengan PBJT parkir
      termasuk dalam tarif, langganan bulanan (faktur PBJT), bagi hasil ke pemilik lahan atas pendapatan bersih PBJT,
      tingkat perputaran (karcis per petak per hari), setoran PBJT
   ========================================================= */
Object.assign(IND_MODS, {
  spam: ['Penyedia air bersih (SPAM)', 'Sambungan per golongan, baca meter, tarif blok progresif + abonemen, denda, pemutusan & penyambungan kembali, air tak berekening (NRW).', '#/water-utility'],
  parkir: ['Pengelola parkir', 'Rekap karcis harian per lokasi dengan PBJT parkir, langganan bulanan, bagi hasil pemilik lahan, tingkat perputaran.', '#/parking'],
});
Object.assign(IND_ACCTS, {
  spam: [['4-4065', 'Pendapatan Penjualan Air', 'income', 'wt_rev'], ['4-4066', 'Pendapatan Beban Tetap (Abonemen)', 'income', 'wt_abon'], ['4-4067', 'Pendapatan Sambungan & Penyambungan Kembali', 'income', 'wt_conn'], ['4-4068', 'Pendapatan Denda Rekening Air', 'income', 'wt_late']],
  parkir: [['2-2260', 'Utang PBJT (Pajak Daerah)', 'ocl', 'pbjt'], ['4-4069', 'Pendapatan Parkir Harian', 'income', 'pk_rev'], ['4-4070', 'Pendapatan Parkir Langganan', 'income', 'pk_member'], ['5-5054', 'Bagi Hasil Pemilik Lahan Parkir', 'cogs', 'pk_share']],
});
const ckA = k => sysAcct(k)?.id || '';
const ckJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });

/* ---------- Air bersih ---------- */
const WTR_CLS = { sosial: 'Sosial', rt: 'Rumah tangga', niaga: 'Niaga' };
const WTR_DEF = {
  tariff: { sosial: { fixed: 5000, blocks: [[10, 1500], [20, 2000], [0, 2500]] }, rt: { fixed: 10000, blocks: [[10, 2500], [20, 4000], [0, 6000]] }, niaga: { fixed: 25000, blocks: [[10, 5000], [20, 7000], [0, 9000]] } },
  connFee: 1500000, reconnFee: 100000, lateFee: 10000, cutMonths: 2, dueDay: 20,
};
const wtrCfg = () => { const c = DB.company.water || {}; return { ...WTR_DEF, ...c, tariff: { ...WTR_DEF.tariff, ...(c.tariff || {}) } }; };
/* Blok: [batas atas kumulatif m³, tarif]; batas 0 = tak terbatas */
function wtrTier(usage, blocks) {
  let left = num(usage), from = 0; const out = [];
  for (const [upTo, rate] of blocks) { if (left <= 0) break; const cap = upTo ? Math.max(0, upTo - from) : left, q = Math.min(left, cap); if (q > 0) out.push({ from: from + 1, to: from + q, qty: q, rate }); left -= q; from += q; if (!upTo) break; }
  return out;
}
const wtrArrears = (connId, asOf) => DB.invoices.filter(i => i.wtConnId === connId && i.wtMonth && invoiceBalance(i) > 0.5 && i.dueDate < asOf);
function wtrConnectOps(d, { date, taxRate = 0 }, alloc = numberAllocator(), cfg = wtrCfg()) {
  if (!d.customerId || !WTR_CLS[d.cls]) throw new Error('Isi pelanggan dan golongan');
  if (d.meterNo && DB.wtConns.some(c => c.meterNo === d.meterNo)) throw new Error(`Meter ${d.meterNo} sudah terpasang`);
  const fee = round2(d.fee === '' || d.fee == null ? cfg.connFee : num(d.fee)), c = { id: uid(), number: `SL-${String(DB.wtConns.length + 1).padStart(5, '0')}`, customerId: d.customerId, cls: d.cls, meterNo: d.meterNo || '', address: d.address || '', connectedOn: date, status: 'active', lastReading: num(d.initial), reads: [], lateCharged: [], events: [] }, ops = [];
  if (fee > 0) { const inv = ind3Inv(d.customerId, date, [{ itemId: '', desc: `Biaya sambungan baru ${c.number} (${WTR_CLS[c.cls]})`, qty: 1, rate: fee, taxable: taxRate > 0, incAcct: ckA('wt_conn') }], { taxRate, wtConnId: c.id }, alloc); c.connInvoiceId = inv.id; ops.push({ coll: 'invoices', data: inv }); }
  return [...ops, { coll: 'wtConns', data: c }];
}
/* Rekening bulanan: semua sambungan aktif wajib dibaca; denda untuk rekening yang lewat jatuh tempo per tanggal rekening */
function wtrBillOps(month, readings, { date = monthEnd(month + '-01'), production = 0 }, alloc = numberAllocator(), cfg = wtrCfg()) {
  if (DB.wtRuns.some(r => r.month === month)) throw new Error(`Rekening ${periodName(month)} sudah diterbitkan`);
  const C = DB.wtConns.filter(c => c.status === 'active' && c.connectedOn.slice(0, 7) <= month); if (!C.length) throw new Error('Tidak ada sambungan aktif');
  const due = addMonths(month + '-01', 1).slice(0, 8) + String(cfg.dueDay).padStart(2, '0'), ops = []; let billed = 0, total = 0;
  for (const c of C) {
    const v = readings?.[c.id]; if (v === '' || v == null) throw new Error(`Isi angka meter ${c.number} ${partyName('customers', c.customerId)}`);
    const u = round2(num(v) - c.lastReading); if (u < 0) throw new Error(`Angka meter ${c.number} (${num(v)}) lebih kecil dari bacaan sebelumnya (${c.lastReading})`);
    const t = cfg.tariff[c.cls], lines = [{ itemId: '', desc: `Beban tetap ${WTR_CLS[c.cls]} ${periodName(month)}`, qty: 1, rate: num(t.fixed), taxable: false, incAcct: ckA('wt_abon') }];
    for (const b of wtrTier(u, t.blocks)) lines.push({ itemId: '', desc: `Pemakaian ${b.from}–${b.to} m³`, qty: b.qty, rate: b.rate, taxable: false, incAcct: ckA('wt_rev') });
    const late = wtrArrears(c.id, date).filter(i => !c.lateCharged.includes(i.id));
    if (late.length && num(cfg.lateFee) > 0) lines.push({ itemId: '', desc: `Denda keterlambatan rekening ${late.map(i => periodName(i.wtMonth)).join(', ')}`, qty: late.length, rate: num(cfg.lateFee), taxable: false, incAcct: ckA('wt_late') });
    const inv = ind3Inv(c.customerId, date, lines.filter(l => l.rate > 0), { taxRate: 0, dueDate: due, wtConnId: c.id, wtMonth: month, memo: `Meter ${c.lastReading} → ${num(v)} = ${_nf.format(u)} m³` }, alloc);
    ops.push({ coll: 'invoices', data: inv }, { coll: 'wtConns', data: { ...c, lastReading: num(v), reads: [...c.reads, { month, reading: num(v), usage: u, invoiceId: inv.id }], lateCharged: [...c.lateCharged, ...late.map(i => i.id)] } });
    billed += u; total += salesTotals(inv).total;
  }
  const p = num(production);
  ops.push({ coll: 'wtRuns', data: { id: uid(), month, date, conns: C.length, billed: round2(billed), production: p, nrw: p > 0 ? round2(p - billed) : null, nrwPct: p > 0 ? round2((p - billed) / p * 100) : null, total: round2(total) } });
  return ops;
}
function wtrCutOps(c, { date }, cfg = wtrCfg()) {
  if (c.status !== 'active') throw new Error('Sambungan tidak aktif');
  const A = wtrArrears(c.id, date); if (A.length < num(cfg.cutMonths)) throw new Error(`Pemutusan hanya untuk tunggakan minimal ${cfg.cutMonths} rekening (saat ini ${A.length})`);
  return [{ coll: 'wtConns', data: { ...c, status: 'cut', cutOn: date, events: [...c.events, { date, kind: 'cut', arrears: A.length }] } }];
}
function wtrReconnectOps(c, { date }, alloc = numberAllocator(), cfg = wtrCfg()) {
  if (c.status !== 'cut') throw new Error('Sambungan tidak sedang diputus');
  const open = DB.invoices.filter(i => i.wtConnId === c.id && invoiceBalance(i) > 0.5); if (open.length) throw new Error(`Lunasi tunggakan ${money(sum(open, invoiceBalance))} terlebih dahulu`);
  const ops = []; if (num(cfg.reconnFee) > 0) ops.push({ coll: 'invoices', data: ind3Inv(c.customerId, date, [{ itemId: '', desc: `Biaya penyambungan kembali ${c.number}`, qty: 1, rate: num(cfg.reconnFee), taxable: false, incAcct: ckA('wt_conn') }], { taxRate: 0, wtConnId: c.id }, alloc) });
  return [...ops, { coll: 'wtConns', data: { ...c, status: 'active', events: [...c.events, { date, kind: 'reconnect' }] } }];
}
function wtrStats(asOf = todayISO()) {
  const C = DB.wtConns, last = DB.wtRuns.slice().sort((a, b) => b.month.localeCompare(a.month))[0], I = DB.invoices.filter(i => i.wtConnId);
  return { active: C.filter(c => c.status === 'active').length, cut: C.filter(c => c.status === 'cut').length, last, ar: round2(sum(I, invoiceBalance)), arrears: C.filter(c => wtrArrears(c.id, asOf).length >= num(wtrCfg().cutMonths) && c.status === 'active').length, avgUse: last && last.conns ? round2(last.billed / last.conns) : 0 };
}

/* ---------- Parkir ---------- */
const PRK_DEF = { pbjtPct: 10 };
const prkCfg = () => ({ ...PRK_DEF, ...(DB.company.parking || {}) });
function prkLocOps(d) {
  if (!d.name || !(num(d.capacity) > 0)) throw new Error('Isi nama lokasi dan kapasitas');
  const sh = num(d.sharePct); if (sh < 0 || sh > 100) throw new Error('Bagi hasil 0–100%'); if (sh > 0 && !d.landlordId) throw new Error('Pilih pemilik lahan');
  return [{ coll: 'pkLocs', data: { id: uid(), name: d.name, capacity: num(d.capacity), landlordId: d.landlordId || '', sharePct: sh, rateCar: num(d.rateCar), rateMotor: num(d.rateMotor), shared: [] } }];
}
const prkSplit = (gross, pct) => { const d = Math.round(num(gross) * 100 / (100 + num(pct))); return [d, round2(num(gross) - d)]; };
function prkDayOps(loc, { date, cars, motors, gross, bank }, alloc = numberAllocator(), cfg = prkCfg()) {
  if (DB.pkDays.some(x => x.locId === loc.id && x.date === date)) throw new Error(`Rekap ${loc.name} tanggal ${fmtDate(date)} sudah ada`);
  const ca = Math.round(num(cars)), mo = Math.round(num(motors)), g = round2(gross === '' || gross == null ? ca * loc.rateCar + mo * loc.rateMotor : num(gross));
  if (ca < 0 || mo < 0 || !(ca + mo > 0) || !(g > 0)) throw new Error('Isi jumlah karcis dan setoran'); if (!bank) throw new Error('Pilih akun kas');
  const [dpp, tax] = prkSplit(g, cfg.pbjtPct), x = { id: uid(), locId: loc.id, date, cars: ca, motors: mo, gross: g, dpp, tax };
  const j = ckJ(date, `Setoran parkir ${loc.name} ${fmtDate(date)} — ${ca} mobil, ${mo} motor`, [{ acct: bank, debit: g }, { acct: ckA('pk_rev'), credit: dpp }, { acct: ckA('pbjt'), credit: tax }], { pkDayId: x.id, pkLocId: loc.id }, alloc);
  x.journalId = j.id; return [{ coll: 'journals', data: j }, { coll: 'pkDays', data: x }];
}
function prkMemberOps(loc, { date, customerId, qty, rate, months = 1, plate = '' }, alloc = numberAllocator(), cfg = prkCfg()) {
  const q = Math.round(num(qty)), r = round2(num(rate)), m = Math.round(num(months)); if (!customerId || !(q > 0) || !(r > 0) || !(m > 0)) throw new Error('Isi pelanggan, jumlah kendaraan, dan tarif langganan');
  return [{ coll: 'invoices', data: ind3Inv(customerId, date, [{ itemId: '', desc: `Langganan parkir ${loc.name} ${m} bulan mulai ${periodName(date.slice(0, 7))}${plate ? ' — ' + plate : ''}`, qty: q * m, rate: r, taxable: num(cfg.pbjtPct) > 0, incAcct: ckA('pk_member') }], { taxRate: num(cfg.pbjtPct), taxKind: 'pbjt', pkLocId: loc.id, pkMember: { qty: q, months: m } }, alloc) }];
}
const prkMonthRev = (locId, month) => round2(sum(DB.pkDays.filter(x => x.locId === locId && x.date.slice(0, 7) === month), x => x.dpp) + sum(DB.invoices.filter(i => i.pkLocId === locId && i.date.slice(0, 7) === month), i => salesTotals(i).total - salesTotals(i).tax));
function prkShareOps(loc, month, { date }, alloc = numberAllocator()) {
  if (!(loc.sharePct > 0)) throw new Error('Lokasi tanpa bagi hasil'); if (loc.shared.includes(month)) throw new Error(`Bagi hasil ${periodName(month)} sudah dicatat`);
  const base = prkMonthRev(loc.id, month), amt = Math.round(base * loc.sharePct / 100); if (!(amt > 0)) throw new Error('Belum ada pendapatan bulan itu');
  const bill = { id: uid(), number: alloc('bill'), date, dueDate: addDays(date, 10), vendorId: loc.landlordId, refNo: '', taxRate: 0, currency: HOME_CUR, fxRate: 1, memo: `Bagi hasil parkir ${loc.name} ${periodName(month)}`, created: new Date().toISOString(), pkLocId: loc.id, lines: [{ itemId: '', acct: ckA('pk_share'), desc: `Bagi hasil ${loc.sharePct}% × pendapatan bersih PBJT ${money(base)}`, qty: 1, rate: amt, taxable: false }] };
  return [{ coll: 'bills', data: bill }, { coll: 'pkLocs', data: { ...loc, shared: [...loc.shared, month] } }];
}
function prkPbjtPayOps({ date, amount, bank }, alloc = numberAllocator()) {
  const owed = acctBalance(ckA('pbjt')), a = round2(num(amount || owed)); if (!(a > 0)) throw new Error('Tidak ada PBJT terutang'); if (a > owed + 0.004) throw new Error(`Utang PBJT hanya ${money(owed)}`);
  return [{ coll: 'journals', data: ckJ(date, 'Setor PBJT jasa parkir', [{ acct: ckA('pbjt'), debit: a }, { acct: bank, credit: a }], {}, alloc) }];
}
function prkStats(month = todayISO().slice(0, 7)) {
  return DB.pkLocs.map(l => { const D = DB.pkDays.filter(x => x.locId === l.id && x.date.slice(0, 7) === month), t = sum(D, x => x.cars + x.motors);
    return { loc: l, days: D.length, cars: sum(D, x => x.cars), motors: sum(D, x => x.motors), turnover: D.length ? round2(t / D.length / l.capacity) : 0, rev: prkMonthRev(l.id, month), tax: round2(sum(D, x => x.tax)), share: l.sharePct ? Math.round(prkMonthRev(l.id, month) * l.sharePct / 100) : 0 }; });
}

/* ---------- Halaman ---------- */
function pageWaterUtility() {
  const head = pageHead('Penyedia Air Bersih', '', 'Sambungan pelanggan per golongan, pembacaan meter bulanan, tarif blok progresif dan beban tetap, denda keterlambatan, pemutusan dan penyambungan kembali, serta air tak berekening (NRW).') + indTabs('#/water-utility');
  if (!indOn('spam')) return head + indGate('spam');
  const w = can('write'), K = wtrStats(), c = wtrCfg(), C = DB.wtConns.slice().sort((a, b) => a.number.localeCompare(b.number)), R = DB.wtRuns.slice().sort((a, b) => b.month.localeCompare(a.month)).slice(0, 12), today = todayISO();
  const blk = t => t.blocks.map(([u, r], i) => `${i ? (t.blocks[i - 1][0] + 1) : 0}${u ? '–' + u : '+'} m³ ${money(r)}`).join(' · ');
  return head + `<div class="filters">${w ? `<button class="btn primary" data-wtr-conn>${icon('plus', 16)} Sambungan baru</button><button class="btn" data-wtr-bill>Baca meter & terbitkan rekening</button>` : ''}${can('admin') ? `<button class="btn" data-wtr-cfg>${icon('gear', 16)} Tarif</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Sambungan aktif</span><b>${K.active}</b><small>${K.cut} diputus</small></div><div class="kpi"><span>Rekening terakhir</span><b>${K.last ? periodName(K.last.month) : '—'}</b><small>${K.last ? `${_nf.format(K.last.billed)} m³ · ${money(K.last.total)}` : ''}</small></div><div class="kpi ${K.last?.nrwPct > 25 ? 'warn' : ''}"><span>Air tak berekening</span><b>${K.last?.nrwPct != null ? _nf.format(K.last.nrwPct) + '%' : '—'}</b><small>${K.last?.nrw != null ? _nf.format(K.last.nrw) + ' m³' : 'isi produksi saat baca meter'}</small></div><div class="kpi"><span>Rata-rata pemakaian</span><b>${_nf.format(K.avgUse)} m³</b></div><div class="kpi ${K.arrears ? 'warn' : ''}"><span>Piutang rekening</span><b>${money(K.ar)}</b><small>${K.arrears} layak diputus</small></div></div>` +
    dataTable([{ h: 'Sambungan', f: x => `<b>${esc(x.number)}</b> ${esc(partyName('customers', x.customerId))}<div class="muted small">${WTR_CLS[x.cls]}${x.meterNo ? ' · meter ' + esc(x.meterNo) : ''}${x.address ? ' · ' + esc(x.address) : ''}</div>` }, { h: 'Bacaan terakhir', cls: 'num', f: x => `${_nf.format(x.lastReading)}${x.reads.length ? `<div class="muted small">${_nf.format(x.reads[x.reads.length - 1].usage)} m³ ${periodName(x.reads[x.reads.length - 1].month)}</div>` : ''}` },
      { h: 'Tunggakan', cls: 'num', f: x => { const A = wtrArrears(x.id, today); return A.length ? `<span class="neg">${A.length} rekening</span><div class="muted small">${money(sum(A, invoiceBalance))}</div>` : '—'; } },
      { h: 'Status', f: x => x.status === 'active' ? '<span class="pill st-paid">Aktif</span>' : `<span class="pill st-void">Diputus</span><div class="muted small">${fmtDate(x.cutOn)}</div>` },
      { h: '', cls: 'right', f: x => !w ? '' : x.status === 'cut' ? `<button class="btn sm" data-wtr-on="${x.id}">Sambung kembali</button>` : wtrArrears(x.id, today).length >= num(c.cutMonths) ? `<button class="btn sm danger" data-wtr-cut="${x.id}">Putus</button>` : '' }], C, { empty: 'Belum ada sambungan.' }) +
    (R.length ? `<h3>Rekening & NRW</h3>` + dataTable([{ h: 'Bulan', f: r => periodName(r.month) }, { h: 'Sambungan', cls: 'num', f: r => r.conns }, { h: 'Produksi', cls: 'num', f: r => r.production ? _nf.format(r.production) + ' m³' : '—' }, { h: 'Terjual', cls: 'num', f: r => _nf.format(r.billed) + ' m³' }, { h: 'NRW', cls: 'num', f: r => r.nrw != null ? `${_nf.format(r.nrw)} m³ (${_nf.format(r.nrwPct)}%)` : '—' }, { h: 'Nilai rekening', cls: 'num', f: r => money(r.total) }], R) : '') +
    `<p class="muted small">Tarif: ${Object.entries(WTR_CLS).map(([k, l]) => `<b>${l}</b> beban tetap ${money(c.tariff[k].fixed)}; ${blk(c.tariff[k])}`).join('<br>')}<br>Jatuh tempo tanggal ${c.dueDay} bulan berikutnya; denda ${money(c.lateFee)} per rekening menunggak ditambahkan pada rekening berikutnya. Pemutusan setelah ${c.cutMonths} rekening menunggak; penyambungan kembali setelah lunas dengan biaya ${money(c.reconnFee)}. Air bersih bukan objek PPN.</p>`;
}
function pageParking() {
  const head = pageHead('Pengelola Parkir', '', 'Rekap karcis harian per lokasi dengan PBJT parkir, langganan bulanan, bagi hasil ke pemilik lahan, dan tingkat perputaran kendaraan per petak.') + indTabs('#/parking');
  if (!indOn('parkir')) return head + indGate('parkir');
  const w = can('write'), mo = todayISO().slice(0, 7), c = prkCfg(), S = prkStats(mo), D = DB.pkDays.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 30), owed = acctBalance(ckA('pbjt'));
  return head + `<div class="filters">${w ? `<button class="btn primary" data-prk-day>${icon('plus', 16)} Rekap harian</button><button class="btn" data-prk-loc>Lokasi baru</button>${DB.pkLocs.length ? '<button class="btn" data-prk-mem>Langganan</button><button class="btn" data-prk-share>Bagi hasil lahan</button>' : ''}${owed > 0 ? '<button class="btn" data-prk-tax>Setor PBJT</button>' : ''}` : ''}${can('admin') ? `<button class="btn" data-prk-cfg>${icon('gear', 16)} Pengaturan</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Pendapatan bersih ${periodName(mo)}</span><b>${money(sum(S, s => s.rev))}</b></div><div class="kpi"><span>Karcis</span><b>${_nf.format(sum(S, s => s.cars + s.motors))}</b><small>${_nf.format(sum(S, s => s.cars))} mobil · ${_nf.format(sum(S, s => s.motors))} motor</small></div><div class="kpi"><span>PBJT terutang</span><b>${money(owed)}</b></div><div class="kpi"><span>Bagi hasil lahan</span><b>${money(sum(S, s => s.share))}</b></div></div>` +
    dataTable([{ h: 'Lokasi', f: s => `<b>${esc(s.loc.name)}</b><div class="muted small">${s.loc.capacity} petak${s.loc.sharePct ? ` · bagi hasil ${_nf.format(s.loc.sharePct)}% ke ${esc(partyName('vendors', s.loc.landlordId))}` : ''}</div>` }, { h: 'Hari', cls: 'num', f: s => s.days }, { h: 'Mobil / motor', cls: 'num', f: s => `${_nf.format(s.cars)} / ${_nf.format(s.motors)}` }, { h: 'Perputaran', cls: 'num', f: s => `${_nf.format(s.turnover)}×/petak/hari` }, { h: 'Pendapatan bersih', cls: 'num', f: s => money(s.rev) }, { h: 'Bagi hasil', cls: 'num', f: s => `${money(s.share)}${s.loc.shared.includes(mo) ? '<div class="muted small">sudah dicatat</div>' : ''}` }], S, { empty: 'Belum ada lokasi.' }) +
    (D.length ? `<h3>Rekap harian</h3>` + dataTable([{ h: 'Tanggal', f: x => fmtDate(x.date) }, { h: 'Lokasi', f: x => esc(byId('pkLocs', x.locId)?.name || '') }, { h: 'Mobil', cls: 'num', f: x => x.cars }, { h: 'Motor', cls: 'num', f: x => x.motors }, { h: 'Setoran', cls: 'num', f: x => money(x.gross) }, { h: 'PBJT', cls: 'num', f: x => money(x.tax) }, { h: 'Bersih', cls: 'num', f: x => money(x.dpp) }], D) : '') +
    `<p class="muted small">Tarif karcis sudah termasuk PBJT jasa parkir ${_nf.format(c.pbjtPct)}%: setoran dipisah menjadi pendapatan dan utang PBJT. Langganan bulanan ditagih dengan faktur PBJT. Bagi hasil pemilik lahan dihitung dari pendapatan bersih PBJT (harian + langganan) per lokasi per bulan.</p>`;
}

const ckBanks = () => DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
const ckModal = (title, body, run) => { const m = openModal({ title, body: `<form data-ckf class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-ckf]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const ckDate = (n = 'date', l = 'Tanggal', v = todayISO()) => field(l, `<input class="input" type="date" name="${n}" value="${v}">`);
const ckBank = () => field('Akun kas / bank', `<select class="input" name="bank">${options(ckBanks(), ckBanks()[0]?.id, { label: acctLabel })}</select>`);
const ckNum = (label, name, val = '', step = 'any') => field(label, `<input class="input num" type="number" step="${step}" name="${name}" value="${val}">`);
const ckLoc = () => field('Lokasi', `<select class="input" name="loc">${DB.pkLocs.map(l => `<option value="${l.id}">${esc(l.name)}</option>`).join('')}</select>`);
const ckBlk = b => b.map(([u, r]) => `${u || 0}:${r}`).join(', ');
const ckParseBlk = s => { const B = s.split(',').map(x => x.trim()).filter(Boolean).map(x => { const [u, r] = x.split(':').map(Number); if (isNaN(u) || isNaN(r)) throw new Error(`Format blok "${x}" salah — gunakan batas:tarif`); return [u, r]; }); if (!B.length || B[B.length - 1][0] !== 0) throw new Error('Blok terakhir harus 0:tarif (tak terbatas)'); return B; };
CLICK_EXT.push(
  ['[data-wtr-conn]', (x, e, { W }) => W(() => ckModal('Sambungan baru', `${ckDate()}${field('Pelanggan *', `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih' })}</select>`)}${field('Golongan *', `<select class="input" name="cls">${Object.entries(WTR_CLS).map(([k, l]) => `<option value="${k}" ${k === 'rt' ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}${field('Nomor meter', '<input class="input" name="meterNo">')}${ckNum('Angka meter awal', 'initial', 0)}${ckNum('Biaya sambungan', 'fee', wtrCfg().connFee)}${field('Alamat', '<input class="input" name="address">', 'span3')}`,
    f => [wtrConnectOps({ customerId: f.customerId.value, cls: f.cls.value, meterNo: f.meterNo.value.trim(), initial: f.initial.value, fee: f.fee.value, address: f.address.value.trim() }, { date: f.date.value }), 'Sambungan air', 'Sambungan dibuat', f.date.value]))],
  ['[data-wtr-bill]', (x, e, { W }) => W(() => { const C = DB.wtConns.filter(c => c.status === 'active'); ckModal('Baca meter & terbitkan rekening', `${field('Bulan', `<input class="input" type="month" name="month" value="${todayISO().slice(0, 7)}">`)}${ckNum('Produksi air bulan ini (m³)', 'prod')}<div class="span3"></div>${C.map(c => ckNum(`${c.number} ${partyName('customers', c.customerId)} (lalu ${c.lastReading})`, 'r_' + c.id)).join('')}`,
    f => { const d = monthEnd(f.month.value + '-01'); return [wtrBillOps(f.month.value, Object.fromEntries(C.map(c => [c.id, f['r_' + c.id].value])), { date: d, production: f.prod.value }), 'Rekening air', 'Rekening air diterbitkan', d]; }); })],
  ['[data-wtr-cut]', (x, e, { W }) => W(() => { const c = byId('wtConns', x.dataset.wtrCut); ckModal(`Putus sambungan ${c.number}`, `${ckDate()}<p class="small span3">${esc(partyName('customers', c.customerId))} menunggak ${wtrArrears(c.id, todayISO()).length} rekening.</p>`, f => [wtrCutOps(c, { date: f.date.value }), 'Sambungan air', 'Sambungan diputus']); })],
  ['[data-wtr-on]', (x, e, { W }) => W(() => { const c = byId('wtConns', x.dataset.wtrOn); ckModal(`Sambung kembali ${c.number}`, `${ckDate()}<p class="small span3">Biaya penyambungan kembali ${money(wtrCfg().reconnFee)}.</p>`, f => [wtrReconnectOps(c, { date: f.date.value }), 'Sambungan air', 'Sambungan aktif kembali', f.date.value]); })],
  ['[data-wtr-cfg]', (x, e, { A }) => A(() => { const c = wtrCfg(); ckModal('Tarif air', `${Object.entries(WTR_CLS).map(([k, l]) => `${ckNum(`Beban tetap ${l}`, 'f_' + k, c.tariff[k].fixed)}${field(`Blok ${l} (batas m³:tarif, …, 0:tarif)`, `<input class="input" name="b_${k}" value="${ckBlk(c.tariff[k].blocks)}">`, 'span2')}`).join('')}${ckNum('Biaya sambungan baru', 'conn', c.connFee)}${ckNum('Biaya sambung kembali', 'reconn', c.reconnFee)}${ckNum('Denda per rekening', 'late', c.lateFee)}${ckNum('Putus setelah (rekening)', 'cut', c.cutMonths)}${ckNum('Tanggal jatuh tempo', 'due', c.dueDay)}`,
    f => { const tariff = Object.fromEntries(Object.keys(WTR_CLS).map(k => [k, { fixed: num(f['f_' + k].value), blocks: ckParseBlk(f['b_' + k].value) }])); saveCompany({ ...DB.company, water: { tariff, connFee: num(f.conn.value), reconnFee: num(f.reconn.value), lateFee: num(f.late.value), cutMonths: num(f.cut.value), dueDay: Math.min(28, Math.max(1, num(f.due.value))) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
  ['[data-prk-loc]', (x, e, { W }) => W(() => ckModal('Lokasi parkir', `${field('Nama lokasi *', '<input class="input" name="name">', 'span2')}${ckNum('Kapasitas (petak) *', 'cap')}${ckNum('Tarif mobil', 'car', 5000)}${ckNum('Tarif motor', 'motor', 2000)}${ckNum('Bagi hasil lahan (%)', 'share', 0)}${field('Pemilik lahan', `<select class="input" name="landlordId">${options(DB.vendors.filter(v => v.active !== false), '', { blank: '— milik sendiri —' })}</select>`)}`,
    f => [prkLocOps({ name: f.name.value.trim(), capacity: f.cap.value, rateCar: f.car.value, rateMotor: f.motor.value, sharePct: f.share.value, landlordId: f.landlordId.value }), 'Lokasi parkir', 'Lokasi ditambahkan']))],
  ['[data-prk-day]', (x, e, { W }) => W(() => { if (!DB.pkLocs.length) return toast('Tambahkan lokasi parkir terlebih dahulu', 'err'); ckModal('Rekap karcis harian', `${ckDate()}${ckLoc()}${ckNum('Karcis mobil', 'cars', 0)}${ckNum('Karcis motor', 'motors', 0)}${ckNum('Setoran (kosong = karcis × tarif)', 'gross')}${ckBank()}`,
    f => [prkDayOps(byId('pkLocs', f.loc.value), { date: f.date.value, cars: f.cars.value, motors: f.motors.value, gross: f.gross.value, bank: f.bank.value }), 'Parkir harian', 'Setoran parkir dicatat', f.date.value]); })],
  ['[data-prk-mem]', (x, e, { W }) => W(() => ckModal('Langganan parkir', `${ckDate()}${ckLoc()}${field('Pelanggan *', `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih' })}</select>`)}${ckNum('Jumlah kendaraan', 'qty', 1)}${ckNum('Tarif per kendaraan/bulan (sebelum PBJT)', 'rate')}${ckNum('Bulan', 'months', 1)}${field('Nomor polisi', '<input class="input" name="plate">')}`,
    f => [prkMemberOps(byId('pkLocs', f.loc.value), { date: f.date.value, customerId: f.customerId.value, qty: f.qty.value, rate: f.rate.value, months: f.months.value, plate: f.plate.value.trim() }), 'Langganan parkir', 'Faktur langganan dibuat', f.date.value]))],
  ['[data-prk-share]', (x, e, { W }) => W(() => ckModal('Bagi hasil pemilik lahan', `${field('Lokasi', `<select class="input" name="loc">${DB.pkLocs.filter(l => l.sharePct > 0).map(l => `<option value="${l.id}">${esc(l.name)} — ${_nf.format(l.sharePct)}%</option>`).join('')}</select>`)}${field('Bulan', `<input class="input" type="month" name="month" value="${todayISO().slice(0, 7)}">`)}`,
    f => { const d = monthEnd(f.month.value + '-01'); return [prkShareOps(byId('pkLocs', f.loc.value), f.month.value, { date: d }), 'Bagi hasil parkir', 'Tagihan bagi hasil dicatat', d]; }))],
  ['[data-prk-tax]', (x, e, { W }) => W(() => ckModal('Setor PBJT parkir', `${ckDate()}${ckNum('Jumlah', 'amount', acctBalance(ckA('pbjt')))}${ckBank()}`, f => [prkPbjtPayOps({ date: f.date.value, amount: f.amount.value, bank: f.bank.value }), 'PBJT', 'PBJT disetor', f.date.value]))],
  ['[data-prk-cfg]', (x, e, { A }) => A(() => ckModal('Pengaturan parkir', ckNum('PBJT jasa parkir (%)', 'pbjt', prkCfg().pbjtPct), f => { saveCompany({ ...DB.company, parking: { pbjtPct: num(f.pbjt.value) } }).then(refresh); return [[], '', 'Disimpan']; }))],
);
