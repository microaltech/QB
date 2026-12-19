/* =========================================================
   Batch CF — Pusat kebugaran (gym) & bioskop / taman rekreasi
   1. Gym: kontrak member per paket (bulan) dengan biaya pendaftaran, iuran dibayar di muka yang diakui per bulan aktif,
      cuti (freeze) yang menggeser masa aktif, check-in hanya saat aktif, paket personal trainer per sesi (diakui per
      sesi dipakai, sisa sesi hangus saat kedaluwarsa), komisi trainer per sesi, PBJT jasa hiburan (pusat kebugaran)
   2. Bioskop / rekreasi: judul film (bagi hasil distributor bertingkat per minggu tayang) atau wahana, jadwal
      pertunjukan per studio dengan kapasitas, rekap penjualan harian (harga termasuk PBJT) tiket & makanan-minuman,
      okupansi per judul, tagihan bagi hasil film ke distributor, setoran PBJT
   ========================================================= */
Object.assign(IND_MODS, {
  gym: ['Pusat kebugaran (gym)', 'Kontrak member dibayar di muka & diakui bulanan, cuti/freeze, check-in, paket personal trainer per sesi, komisi trainer, PBJT.', '#/gym'],
  hiburan: ['Bioskop / taman rekreasi', 'Jadwal pertunjukan/wahana, rekap tiket & F&B harian termasuk PBJT, okupansi, bagi hasil film bertingkat ke distributor.', '#/cinema'],
});
const LF_PBJT = ['2-2260', 'Utang PBJT (Pajak Daerah)', 'ocl', 'pbjt'];
Object.assign(IND_ACCTS, {
  gym: [['2-2161', 'Iuran Member Diterima di Muka', 'ocl', 'gy_unearned'], ['2-2162', 'Paket Personal Trainer Diterima di Muka', 'ocl', 'gy_pt_unearned'], ['2-2163', 'Utang Komisi Personal Trainer', 'ocl', 'gy_comm_pay'], LF_PBJT, ['4-4050', 'Pendapatan Iuran Member', 'income', 'gy_rev'], ['4-4051', 'Pendapatan Personal Trainer', 'income', 'gy_pt_rev'], ['4-4052', 'Pendapatan Pendaftaran Member', 'income', 'gy_join'], ['6-6060', 'Komisi Personal Trainer', 'expense', 'gy_comm']],
  hiburan: [LF_PBJT, ['4-4053', 'Pendapatan Tiket Pertunjukan / Wahana', 'income', 'hb_ticket'], ['4-4054', 'Pendapatan Makanan & Minuman', 'income', 'hb_fnb'], ['5-5060', 'Bagi Hasil Film (Film Rental)', 'cogs', 'hb_film']],
});
const lfA = k => sysAcct(k)?.id || '';
const lfJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });
const lfNextM = m => addMonths(m + '-01', 1).slice(0, 7);
function lfPbjtPayOps({ date, amount, bank, ref = '' }, alloc = numberAllocator()) {
  const a = round2(num(amount)), owed = acctBalance(lfA('pbjt')); if (!(a > 0)) throw new Error('Isi jumlah'); if (a > owed + 0.004) throw new Error(`Utang PBJT hanya ${money(owed)}`);
  return [{ coll: 'journals', data: lfJ(date, `Setor PBJT jasa hiburan${ref ? ' · ' + ref : ''}`, [{ acct: lfA('pbjt'), debit: a }, { acct: bank, credit: a }], {}, alloc) }];
}

/* ---------- Gym ---------- */
const GY_DEF = { pbjtPct: 10, maxFreeze: 3, ptValidDays: 90 };
const gyCfg = () => ({ ...GY_DEF, ...(DB.company.gym || {}) });
const gyInv = (m, date, lines, extra, alloc, cfg) => ({ ...ind3Inv(m.customerId, date, lines.map(l => ({ itemId: '', qty: 1, taxable: num(cfg.pbjtPct) > 0, ...l })), { taxRate: num(cfg.pbjtPct), taxKind: 'pbjt', gyMemberId: m.id, ...extra }, alloc) });
/* Bulan aktif kontrak: mulai bulan start, melompati bulan cuti, sampai jumlah bulan paket terpenuhi */
function gyMonths(m) {
  const frozen = new Set((m.freezes || []).flatMap(f => { const o = []; let x = f.from; for (let i = 0; i < f.n; i++) { o.push(x); x = lfNextM(x); } return o; }));
  const out = []; let x = m.start.slice(0, 7), guard = 0;
  while (out.length < m.months && guard++ < 120) { if (!frozen.has(x)) out.push(x); x = lfNextM(x); }
  return out;
}
const gyEnd = m => { const M = gyMonths(m); return monthEnd(M[M.length - 1] + '-01'); };
const gyFrozenOn = (m, date) => (m.freezes || []).some(f => { let x = f.from; for (let i = 0; i < f.n; i++) { if (x === date.slice(0, 7)) return true; x = lfNextM(x); } return false; });
const gyActiveOn = (m, date) => m.status !== 'cancelled' && date >= m.start && gyMonths(m).includes(date.slice(0, 7));
function gyJoinOps(d, { date }, alloc = numberAllocator(), cfg = gyCfg()) {
  if (!d.customerId || !d.plan || !(num(d.fee) > 0)) throw new Error('Isi member, paket, dan iuran');
  const months = Math.round(num(d.months)); if (months < 1 || months > 36) throw new Error('Lama paket 1–36 bulan');
  const start = d.start || date;
  if (DB.gyMembers.some(x => x.customerId === d.customerId && x.status !== 'cancelled' && gyEnd(x) >= start)) throw new Error('Member masih memiliki kontrak aktif — perpanjang setelah kontrak berakhir');
  const m = { id: uid(), number: `GYM-${String(DB.gyMembers.length + 1).padStart(5, '0')}`, status: 'active', freezes: [], recog: [], pts: [], checkins: [], ...d, start, months, fee: num(d.fee), joinFee: num(d.joinFee) };
  const lines = [{ desc: `Iuran member ${m.plan} ${months} bulan mulai ${fmtDate(start)} — ${m.number}`, rate: m.fee, incAcct: lfA('gy_unearned') }]; if (m.joinFee > 0) lines.unshift({ desc: `Biaya pendaftaran member ${m.number}`, rate: m.joinFee, incAcct: lfA('gy_join') });
  const inv = gyInv(m, date, lines, {}, alloc, cfg); m.invoiceId = inv.id;
  return [{ coll: 'invoices', data: inv }, { coll: 'gyMembers', data: m }];
}
function gyFreezeOps(m, { from, n }, cfg = gyCfg()) {
  const k = Math.round(num(n)); if (!from || k < 1) throw new Error('Isi bulan mulai dan lama cuti');
  const used = sum(m.freezes || [], f => f.n); if (used + k > num(cfg.maxFreeze)) throw new Error(`Cuti maksimal ${cfg.maxFreeze} bulan per kontrak (sudah ${used})`);
  const M = gyMonths(m); if (!M.includes(from)) throw new Error('Bulan cuti di luar masa aktif kontrak');
  if ((m.recog || []).some(r => r.month >= from)) throw new Error('Iuran bulan tersebut sudah diakui');
  return [{ coll: 'gyMembers', data: { ...m, freezes: [...(m.freezes || []), { from, n: k }] } }];
}
/* Pengakuan iuran: iuran ÷ jumlah bulan paket per bulan aktif; bulan terakhir mengambil sisa */
function gyRecognizeOps(month, { date }, alloc = numberAllocator()) {
  const ops = [];
  for (const m of DB.gyMembers.filter(m => m.status !== 'cancelled' && gyMonths(m).includes(month) && !(m.recog || []).some(r => r.month === month))) {
    const M = gyMonths(m), done = round2(sum(m.recog || [], r => r.amount)), last = M[M.length - 1] === month, amt = last ? round2(m.fee - done) : Math.round(m.fee / m.months);
    if (!(amt > 0)) continue;
    const j = lfJ(date, `Pengakuan iuran member ${m.number} ${periodName(month)} (${M.indexOf(month) + 1}/${M.length})`, [{ acct: lfA('gy_unearned'), debit: amt }, { acct: lfA('gy_rev'), credit: amt }], { gyMemberId: m.id }, alloc);
    ops.push({ coll: 'journals', data: j }, { coll: 'gyMembers', data: { ...m, recog: [...(m.recog || []), { month, amount: amt, journalId: j.id }] } });
  }
  if (!ops.length) throw new Error(`Tidak ada iuran yang perlu diakui untuk ${periodName(month)}`);
  return ops;
}
function gyCheckinOps(m, date) {
  if (gyFrozenOn(m, date)) throw new Error('Member sedang cuti pada tanggal ini');
  if (!gyActiveOn(m, date)) throw new Error('Kontrak member tidak aktif pada tanggal ini');
  if ((m.checkins || []).includes(date)) throw new Error('Sudah check-in hari ini');
  return [{ coll: 'gyMembers', data: { ...m, checkins: [...(m.checkins || []), date] } }];
}
function gyPtSellOps(m, { date, sessions, price, trainerId, commPerSession = 0 }, alloc = numberAllocator(), cfg = gyCfg()) {
  const s = Math.round(num(sessions)); if (!(s > 0) || !(num(price) > 0) || !trainerId) throw new Error('Isi jumlah sesi, harga paket, dan trainer');
  const pt = { id: uid(), date, sessions: s, price: num(price), used: 0, recog: 0, trainerId, commPerSession: num(commPerSession), expires: addDays(date, num(cfg.ptValidDays)) };
  const inv = gyInv(m, date, [{ desc: `Paket personal trainer ${s} sesi (${partyName('vendors', trainerId)}) s.d. ${fmtDate(pt.expires)} — ${m.number}`, rate: pt.price, incAcct: lfA('gy_pt_unearned') }], { gyPtId: pt.id }, alloc, cfg); pt.invoiceId = inv.id;
  return [{ coll: 'invoices', data: inv }, { coll: 'gyMembers', data: { ...m, pts: [...(m.pts || []), pt] } }];
}
function gyPtUseOps(m, ptId, { date }, alloc = numberAllocator()) {
  const pt = (m.pts || []).find(p => p.id === ptId); if (!pt) throw new Error('Paket tidak ditemukan');
  if (pt.expired || date > pt.expires) throw new Error(`Paket kedaluwarsa ${fmtDate(pt.expires)}`);
  if (pt.used >= pt.sessions) throw new Error('Sesi paket sudah habis');
  const last = pt.used + 1 === pt.sessions, amt = last ? round2(pt.price - pt.recog) : Math.round(pt.price / pt.sessions);
  const j = lfJ(date, `Sesi personal trainer ${pt.used + 1}/${pt.sessions} — ${m.number} · ${partyName('vendors', pt.trainerId)}`, [{ acct: lfA('gy_pt_unearned'), debit: amt }, { acct: lfA('gy_pt_rev'), credit: amt }, { acct: lfA('gy_comm'), debit: pt.commPerSession }, { acct: lfA('gy_comm_pay'), credit: pt.commPerSession, partyId: pt.trainerId }], { gyMemberId: m.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'gyMembers', data: { ...m, pts: m.pts.map(p => p.id === ptId ? { ...p, used: p.used + 1, recog: round2(p.recog + amt) } : p) } }];
}
/* Paket kedaluwarsa: sisa sesi hangus → sisa diterima di muka diakui sebagai pendapatan */
function gyPtExpireOps(asOf, { date }, alloc = numberAllocator()) {
  const ops = [];
  for (const m of DB.gyMembers) { const X = (m.pts || []).filter(p => !p.expired && p.expires < asOf && p.recog < p.price); if (!X.length) continue;
    let mm = m;
    for (const p of X) { const amt = round2(p.price - p.recog), j = lfJ(date, `Sisa ${p.sessions - p.used} sesi personal trainer hangus — ${m.number}`, [{ acct: lfA('gy_pt_unearned'), debit: amt }, { acct: lfA('gy_pt_rev'), credit: amt }], { gyMemberId: m.id }, alloc);
      ops.push({ coll: 'journals', data: j }); mm = { ...mm, pts: mm.pts.map(x => x.id === p.id ? { ...x, expired: true, recog: x.price } : x) }; }
    ops.push({ coll: 'gyMembers', data: mm }); }
  if (!ops.length) throw new Error('Tidak ada paket kedaluwarsa dengan sisa sesi');
  return ops;
}
const gyCommOwed = trainerId => { const id = lfA('gy_comm_pay'); return round2(sum(DB.journals.flatMap(j => j.lines.filter(l => l.acct === id && l.partyId === trainerId)), l => num(l.credit) - num(l.debit))); };
function gyCommPayOps(trainerId, { date, amount, bank }, alloc = numberAllocator()) {
  const a = round2(num(amount)), owed = gyCommOwed(trainerId); if (!(a > 0)) throw new Error('Isi jumlah'); if (a > owed + 0.004) throw new Error(`Komisi terutang ke trainer ini hanya ${money(owed)}`);
  return [{ coll: 'journals', data: lfJ(date, `Pembayaran komisi personal trainer — ${partyName('vendors', trainerId)}`, [{ acct: lfA('gy_comm_pay'), debit: a, partyId: trainerId }, { acct: bank, credit: a }], {}, alloc) }];
}
function gyStats(month = todayISO().slice(0, 7)) {
  const act = DB.gyMembers.filter(m => m.status !== 'cancelled' && gyMonths(m).includes(month)), frozen = act.filter(m => gyFrozenOn(m, month + '-15'));
  const visits = sum(DB.gyMembers, m => (m.checkins || []).filter(d => d.slice(0, 7) === month).length), expiring = DB.gyMembers.filter(m => m.status !== 'cancelled' && gyEnd(m).slice(0, 7) === month);
  return { active: act.length - frozen.length, frozen: frozen.length, visits, perMember: act.length ? round2(visits / act.length) : 0, expiring: expiring.length, ptLeft: sum(DB.gyMembers.flatMap(m => m.pts || []).filter(p => !p.expired), p => p.sessions - p.used) };
}

/* ---------- Bioskop / rekreasi ---------- */
const HB_DEF = { pbjtPct: 10 };
const hbCfg = () => ({ ...HB_DEF, ...(DB.company.cinema || {}) });
function hbTitleOps(d) {
  if (!d.name || !['film', 'ride'].includes(d.kind)) throw new Error('Isi nama judul / wahana');
  const shares = String(d.shares || '').split(/[,;\s]+/).map(num).filter(x => x > 0);
  if (d.kind === 'film' && (!d.vendorId || !shares.length)) throw new Error('Film wajib distributor dan bagi hasil per minggu');
  if (shares.some(x => x > 100)) throw new Error('Bagi hasil maksimal 100%');
  return [{ coll: 'hbTitles', data: { id: uid(), release: d.release || todayISO(), ...d, shares } }];
}
function hbShowOps(d) {
  if (!d.titleId || !d.date || !(num(d.capacity) > 0) || !(num(d.price) > 0)) throw new Error('Isi judul, tanggal, kapasitas, dan harga tiket');
  if (DB.hbShows.some(s => s.date === d.date && s.time === d.time && s.studio === d.studio)) throw new Error('Studio sudah terjadwal pada jam tersebut');
  return [{ coll: 'hbShows', data: { id: uid(), sold: 0, comp: 0, ...d, capacity: Math.round(num(d.capacity)), price: num(d.price) } }];
}
const hbNet = (gross, cfg = hbCfg()) => Math.round(num(gross) * 100 / (100 + num(cfg.pbjtPct)));
/* Rekap harian: harga tiket & F&B sudah termasuk PBJT → pendapatan neto + utang PBJT */
function hbSalesOps({ date, bank, rows, fnb = 0 }, alloc = numberAllocator(), cfg = hbCfg()) {
  if (!bank) throw new Error('Pilih akun kas/bank');
  const R = (rows || []).filter(r => r.showId && (num(r.sold) > 0 || num(r.comp) > 0)); if (!R.length && !(num(fnb) > 0)) throw new Error('Isi penjualan tiket atau F&B');
  const ops = []; let gross = 0, net = 0;
  for (const r of R) { const s = byId('hbShows', r.showId); if (s.journalId) throw new Error(`Pertunjukan ${s.date} ${s.time || ''} sudah direkap`);
    if (num(r.sold) + num(r.comp) > s.capacity) throw new Error(`Tiket melebihi kapasitas ${s.capacity} (${byId('hbTitles', s.titleId)?.name})`);
    const g = round2(num(r.sold) * s.price), n = hbNet(g, cfg); gross += g; net += n; ops.push({ coll: 'hbShows', data: { ...s, sold: Math.round(num(r.sold)), comp: Math.round(num(r.comp)), gross: g, net: n } }); }
  const fg = round2(num(fnb)), fn = hbNet(fg, cfg), tax = round2(gross + fg - net - fn);
  const j = lfJ(date, `Rekap penjualan ${fmtDate(date)} — ${R.length} pertunjukan, tiket ${money(gross)}, F&B ${money(fg)}`, [{ acct: bank, debit: gross + fg }, { acct: lfA('hb_ticket'), credit: net }, { acct: lfA('hb_fnb'), credit: fn }, { acct: lfA('pbjt'), credit: tax }], { hbDay: date }, alloc);
  ops.forEach(o => { o.data.journalId = j.id; });
  return [{ coll: 'journals', data: j }, ...ops];
}
const hbSharePct = (t, date) => { const w = Math.max(0, Math.floor(daysBetween(t.release, date) / 7)); return t.shares[Math.min(w, t.shares.length - 1)] || 0; };
/* Bagi hasil film: % neto tiket (setelah PBJT) sesuai minggu tayang → tagihan dari distributor */
function hbFilmSettleOps(vendorId, { from, to, date }, alloc = numberAllocator()) {
  const T = DB.hbTitles.filter(t => t.kind === 'film' && t.vendorId === vendorId), S = DB.hbShows.filter(s => T.some(t => t.id === s.titleId) && s.journalId && !s.filmBillId && s.date >= from && s.date <= to);
  if (!S.length) throw new Error('Tidak ada pertunjukan yang perlu dibagihasilkan');
  const lines = T.map(t => { const X = S.filter(s => s.titleId === t.id); if (!X.length) return null; const amt = Math.round(sum(X, s => s.net * hbSharePct(t, s.date) / 100));
    return { itemId: '', acct: lfA('hb_film'), desc: `Bagi hasil ${t.name} ${fmtDate(from)}–${fmtDate(to)}: ${X.length} pertunjukan, ${_nf.format(sum(X, s => s.sold))} penonton, neto ${money(sum(X, s => s.net))}`, qty: 1, rate: amt, taxable: false }; }).filter(Boolean);
  const bill = { id: uid(), number: `FR-${to.replace(/-/g, '').slice(0, 6)}-${String(DB.bills.length + 1).padStart(3, '0')}`, date, dueDate: addDays(date, 14), vendorId, refNo: '', taxRate: 0, currency: HOME_CUR, fxRate: 1, memo: `Bagi hasil film ${fmtDate(from)}–${fmtDate(to)}`, created: new Date().toISOString(), lines };
  return [{ coll: 'bills', data: bill }, ...S.map(s => ({ coll: 'hbShows', data: { ...s, filmBillId: bill.id } }))];
}
function hbStats(from, to) {
  const S = DB.hbShows.filter(s => s.journalId && s.date >= from && s.date <= to);
  const by = DB.hbTitles.map(t => { const X = S.filter(s => s.titleId === t.id), cap = sum(X, s => s.capacity), aud = sum(X, s => s.sold + s.comp); return { t, shows: X.length, sold: sum(X, s => s.sold), comp: sum(X, s => s.comp), occ: cap ? round2(aud / cap * 100) : 0, gross: round2(sum(X, s => s.gross)), net: round2(sum(X, s => s.net)) }; }).filter(r => r.shows);
  const cap = sum(S, s => s.capacity);
  return { by, shows: S.length, sold: sum(S, s => s.sold), occ: cap ? round2(sum(S, s => s.sold + s.comp) / cap * 100) : 0, gross: round2(sum(S, s => s.gross)) };
}

/* ---------- Halaman ---------- */
function pageGym() {
  const head = pageHead('Pusat Kebugaran (Gym)', '', 'Kontrak member dengan iuran dibayar di muka yang diakui per bulan aktif, cuti (freeze), check-in, paket personal trainer per sesi, komisi trainer, dan PBJT.') + indTabs('#/gym');
  if (!indOn('gym')) return head + indGate('gym');
  const w = can('write'), mo = todayISO().slice(0, 7), K = gyStats(mo), cfg = gyCfg(), today = todayISO();
  const M = DB.gyMembers.slice().sort((a, b) => b.number.localeCompare(a.number)), trainers = [...new Set(DB.gyMembers.flatMap(m => (m.pts || []).map(p => p.trainerId)))].filter(t => gyCommOwed(t) > 0);
  return head + `<div class="filters">${w ? `<button class="btn primary" data-gy-new>${icon('plus', 16)} Member baru</button><button class="btn" data-gy-rec>Akui iuran ${periodName(mo)}</button><button class="btn" data-gy-exp>Paket PT kedaluwarsa</button>${trainers.length ? '<button class="btn" data-gy-comm>Bayar komisi trainer</button>' : ''}${acctBalance(lfA('pbjt')) > 0 ? '<button class="btn" data-gy-pbjt>Setor PBJT</button>' : ''}` : ''}${can('admin') ? `<button class="btn" data-gy-cfg>${icon('gear', 16)} Pengaturan</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Member aktif</span><b>${K.active}</b><small>${K.frozen} cuti</small></div><div class="kpi"><span>Kunjungan ${periodName(mo)}</span><b>${K.visits}</b><small>${_nf.format(K.perMember)} per member</small></div><div class="kpi ${K.expiring ? 'warn' : ''}"><span>Kontrak berakhir bulan ini</span><b>${K.expiring}</b></div>
      <div class="kpi"><span>Iuran diterima di muka</span><b>${money(acctBalance(lfA('gy_unearned')))}</b></div><div class="kpi"><span>Sesi PT tersisa</span><b>${K.ptLeft}</b><small>${money(acctBalance(lfA('gy_pt_unearned')))}</small></div></div>` +
    dataTable([{ h: 'Member', f: m => `<b>${esc(m.number)}</b> ${esc(partyName('customers', m.customerId))}<div class="muted small">${esc(m.plan)} · ${m.months} bulan</div>` }, { h: 'Masa aktif', f: m => `${fmtDate(m.start)} – ${fmtDate(gyEnd(m))}${(m.freezes || []).length ? `<div class="muted small">cuti ${(m.freezes || []).map(f => `${periodName(f.from)}${f.n > 1 ? ' +' + (f.n - 1) : ''}`).join(', ')}</div>` : ''}` },
      { h: 'Iuran', cls: 'num', f: m => `${money(m.fee)}<div class="muted small">diakui ${money(sum(m.recog || [], r => r.amount))}</div>` }, { h: 'Personal trainer', f: m => (m.pts || []).filter(p => !p.expired).map(p => `${p.sessions - p.used}/${p.sessions} sesi <span class="muted small">s.d. ${fmtDate(p.expires)}</span>${w && p.used < p.sessions && p.expires >= today ? ` <button class="btn sm" data-gy-pt="${m.id}|${p.id}">Sesi</button>` : ''}`).join('<br>') },
      { h: 'Status', f: m => gyFrozenOn(m, today) ? '<span class="pill st-partial">Cuti</span>' : gyActiveOn(m, today) ? '<span class="pill st-paid">Aktif</span>' : '<span class="pill st-draft">Tidak aktif</span>' },
      { h: '', cls: 'right', f: m => w ? `<button class="btn sm primary" data-gy-in="${m.id}">Check-in</button> <button class="btn sm" data-gy-ptnew="${m.id}">Paket PT</button> <button class="btn sm ghost" data-gy-fz="${m.id}">Cuti</button>` : '' }], M, { empty: 'Belum ada member.' }) +
    `<p class="muted small">Iuran ditagih di muka (PBJT ${cfg.pbjtPct}%) sebagai pendapatan diterima di muka dan diakui per bulan aktif; bulan cuti (maks. ${cfg.maxFreeze} bulan per kontrak) tidak diakui dan memperpanjang masa aktif. Paket personal trainer diakui per sesi; sisa sesi hangus setelah ${cfg.ptValidDays} hari dan diakui sebagai pendapatan.</p>`;
}
function pageCinema() {
  const head = pageHead('Bioskop / Taman Rekreasi', '', 'Jadwal pertunjukan atau wahana, rekap penjualan tiket & makanan-minuman harian (termasuk PBJT), okupansi per judul, dan bagi hasil film ke distributor.') + indTabs('#/cinema');
  if (!indOn('hiburan')) return head + indGate('hiburan');
  const w = can('write'), from = todayISO().slice(0, 7) + '-01', K = hbStats(from, todayISO()), cfg = hbCfg(), open = DB.hbShows.filter(s => !s.journalId).sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
  const unsettled = [...new Set(DB.hbShows.filter(s => s.journalId && !s.filmBillId).map(s => byId('hbTitles', s.titleId)).filter(t => t?.kind === 'film').map(t => t.vendorId))];
  return head + `<div class="filters">${w ? `<button class="btn primary" data-hb-show>${icon('plus', 16)} Jadwal</button><button class="btn" data-hb-title>Judul / wahana</button>${open.length ? '<button class="btn" data-hb-sales>Rekap penjualan harian</button>' : ''}${unsettled.length ? '<button class="btn" data-hb-film>Bagi hasil film</button>' : ''}${acctBalance(lfA('pbjt')) > 0 ? '<button class="btn" data-hb-pbjt>Setor PBJT</button>' : ''}` : ''}${can('admin') ? `<button class="btn" data-hb-cfg>${icon('gear', 16)} Pengaturan</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Pertunjukan ${periodName(from.slice(0, 7))}</span><b>${K.shows}</b></div><div class="kpi"><span>Penonton berbayar</span><b>${_nf.format(K.sold)}</b></div><div class="kpi ${K.shows && K.occ < 30 ? 'warn' : ''}"><span>Okupansi</span><b>${_nf.format(K.occ)}%</b></div><div class="kpi"><span>Tiket bruto</span><b>${money(K.gross)}</b></div><div class="kpi"><span>Utang PBJT</span><b>${money(acctBalance(lfA('pbjt')))}</b></div></div>` +
    (open.length ? `<h3>Jadwal belum direkap</h3>` + dataTable([{ h: 'Tanggal', f: s => `${fmtDate(s.date)} ${esc(s.time || '')}` }, { h: 'Judul', f: s => esc(byId('hbTitles', s.titleId)?.name || '') }, { h: 'Studio / area', f: s => esc(s.studio || '') }, { h: 'Kapasitas', cls: 'num', f: s => s.capacity }, { h: 'Harga', cls: 'num', f: s => money(s.price) }], open) : '') +
    (K.by.length ? `<h3>Kinerja per judul bulan ini</h3>` + dataTable([{ h: 'Judul', f: r => `<b>${esc(r.t.name)}</b><div class="muted small">${r.t.kind === 'film' ? `${esc(partyName('vendors', r.t.vendorId))} · bagi hasil ${r.t.shares.join('/')}%` : 'wahana'}</div>` }, { h: 'Pertunjukan', cls: 'num', f: r => r.shows }, { h: 'Penonton', cls: 'num', f: r => `${_nf.format(r.sold)}${r.comp ? `<div class="muted small">+${r.comp} undangan</div>` : ''}` }, { h: 'Okupansi', cls: 'num', f: r => `${_nf.format(r.occ)}%` }, { h: 'Bruto', cls: 'num', f: r => money(r.gross) }, { h: 'Neto (tanpa PBJT)', cls: 'num', f: r => money(r.net) }], K.by) : '') +
    `<p class="muted small">Harga tiket dan F&B sudah termasuk PBJT ${cfg.pbjtPct}%. Bagi hasil film dihitung dari tiket neto sesuai persentase minggu tayang sejak tanggal rilis (mis. 50/45/40%) dan dicatat sebagai tagihan dari distributor.</p>`;
}

const lfBanks = () => DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
const lfModal = (title, body, run) => { const m = openModal({ title, body: `<form data-cfm class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-cfm]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const lfDate = (n = 'date', l = 'Tanggal', v = todayISO()) => field(l, `<input class="input" type="date" name="${n}" value="${v}">`);
const lfBank = () => field('Akun kas / bank', `<select class="input" name="bank">${options(lfBanks(), lfBanks()[0]?.id, { label: acctLabel })}</select>`);
const lfNum = (label, name, val = '', step = 'any') => field(label, `<input class="input num" type="number" step="${step}" name="${name}" value="${val}">`);
const lfMonth = (n = 'month', l = 'Bulan') => field(l, `<input class="input" type="month" name="${n}" value="${todayISO().slice(0, 7)}">`);
const lfVend = (name, label) => field(label, `<select class="input" name="${name}">${options(DB.vendors.filter(v => v.active !== false), '', { blank: 'Pilih' })}</select>`);
const lfPbjtModal = () => lfModal('Setor PBJT', `${lfDate()}${lfNum('Jumlah', 'amount', acctBalance(lfA('pbjt')))}${lfBank()}${field('No. SSPD / billing', '<input class="input" name="ref">')}`, f => [lfPbjtPayOps({ date: f.date.value, amount: f.amount.value, bank: f.bank.value, ref: f.ref.value.trim() }), 'PBJT', 'Setoran PBJT dicatat', f.date.value]);
CLICK_EXT.push(
  ['[data-gy-new]', (x, e, { W }) => W(() => lfModal('Member baru', `${lfDate('date', 'Tanggal tagihan')}${field('Member (pelanggan) *', `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih' })}</select>`, 'span2')}${field('Paket *', '<input class="input" name="plan" placeholder="Gold">')}${lfNum('Lama (bulan) *', 'months', 12, 1)}${lfDate('start', 'Mulai aktif')}${lfNum('Iuran paket (DPP) *', 'fee')}${lfNum('Biaya pendaftaran', 'joinFee')}`,
    f => [gyJoinOps({ customerId: f.customerId.value, plan: f.plan.value.trim(), months: f.months.value, start: f.start.value, fee: f.fee.value, joinFee: f.joinFee.value }, { date: f.date.value }), 'Member gym', 'Member terdaftar', f.date.value]))],
  ['[data-gy-fz]', (x, e, { W }) => W(() => { const m = byId('gyMembers', x.dataset.gyFz); lfModal(`Cuti member — ${m.number}`, `${lfMonth('from', 'Mulai cuti')}${lfNum('Lama (bulan)', 'n', 1, 1)}<p class="small span3">Masa aktif saat ini s.d. ${fmtDate(gyEnd(m))}; cuti terpakai ${sum(m.freezes || [], f => f.n)} dari ${gyCfg().maxFreeze} bulan.</p>`,
    f => [gyFreezeOps(m, { from: f.from.value, n: f.n.value }), 'Cuti member', 'Cuti dicatat']); })],
  ['[data-gy-in]', (x, e, { W }) => W(async () => { try { await commitBatch(gyCheckinOps(byId('gyMembers', x.dataset.gyIn), todayISO()), 'Check-in'); toast('Check-in dicatat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-gy-rec]', (x, e, { W }) => W(() => lfModal('Pengakuan iuran member', lfMonth(), f => { const d = monthEnd(f.month.value + '-01'); return [gyRecognizeOps(f.month.value, { date: d }), 'Iuran member', 'Iuran diakui', d]; }))],
  ['[data-gy-ptnew]', (x, e, { W }) => W(() => { const m = byId('gyMembers', x.dataset.gyPtnew); lfModal(`Paket personal trainer — ${m.number}`, `${lfDate()}${lfVend('trainerId', 'Trainer *')}${lfNum('Jumlah sesi *', 'sessions', 10, 1)}${lfNum('Harga paket (DPP) *', 'price')}${lfNum('Komisi trainer per sesi', 'comm')}`,
    f => [gyPtSellOps(m, { date: f.date.value, sessions: f.sessions.value, price: f.price.value, trainerId: f.trainerId.value, commPerSession: f.comm.value }), 'Paket PT', 'Paket PT dijual', f.date.value]); })],
  ['[data-gy-pt]', (x, e, { W }) => W(() => { const [id, pid] = x.dataset.gyPt.split('|'), m = byId('gyMembers', id); lfModal(`Sesi personal trainer — ${m.number}`, lfDate(), f => [gyPtUseOps(m, pid, { date: f.date.value }), 'Sesi PT', 'Sesi dicatat', f.date.value]); })],
  ['[data-gy-exp]', (x, e, { W }) => W(() => lfModal('Paket personal trainer kedaluwarsa', lfDate(), f => [gyPtExpireOps(f.date.value, { date: f.date.value }), 'Paket PT', 'Sisa sesi hangus diakui', f.date.value]))],
  ['[data-gy-comm]', (x, e, { W }) => W(() => { const T = [...new Set(DB.gyMembers.flatMap(m => (m.pts || []).map(p => p.trainerId)))].filter(t => gyCommOwed(t) > 0);
    lfModal('Bayar komisi trainer', `${lfDate()}${field('Trainer', `<select class="input" name="trainerId">${T.map(t => `<option value="${t}">${esc(partyName('vendors', t))} — ${money(gyCommOwed(t))}</option>`).join('')}</select>`, 'span2')}${lfNum('Jumlah', 'amount', gyCommOwed(T[0]))}${lfBank()}`,
      f => [gyCommPayOps(f.trainerId.value, { date: f.date.value, amount: f.amount.value, bank: f.bank.value }), 'Komisi trainer', 'Komisi dibayar', f.date.value]); })],
  ['[data-gy-pbjt]', (x, e, { W }) => W(lfPbjtModal)],
  ['[data-gy-cfg]', (x, e, { A }) => A(() => { const c = gyCfg(); lfModal('Pengaturan gym', `${lfNum('PBJT (%)', 'pbjt', c.pbjtPct)}${lfNum('Cuti maksimal per kontrak (bulan)', 'fz', c.maxFreeze)}${lfNum('Masa berlaku paket PT (hari)', 'pt', c.ptValidDays)}`,
    f => { saveCompany({ ...DB.company, gym: { pbjtPct: num(f.pbjt.value), maxFreeze: num(f.fz.value), ptValidDays: num(f.pt.value) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
  ['[data-hb-title]', (x, e, { W }) => W(() => lfModal('Judul film / wahana', `${field('Nama *', '<input class="input" name="name">', 'span2')}${field('Jenis', '<select class="input" name="kind"><option value="film">Film</option><option value="ride">Wahana / atraksi</option></select>')}${lfVend('vendorId', 'Distributor film')}${field('Bagi hasil per minggu (%)', '<input class="input" name="shares" value="50,45,40">')}${lfDate('release', 'Mulai tayang')}`,
    f => [hbTitleOps({ name: f.name.value.trim(), kind: f.kind.value, vendorId: f.kind.value === 'film' ? f.vendorId.value : '', shares: f.shares.value, release: f.release.value }), 'Judul', 'Judul ditambahkan']))],
  ['[data-hb-show]', (x, e, { W }) => W(() => lfModal('Jadwal pertunjukan', `${field('Judul / wahana *', `<select class="input" name="titleId">${options(DB.hbTitles, '', { blank: 'Pilih' })}</select>`, 'span2')}${lfDate()}${field('Jam', '<input class="input" type="time" name="time" value="19:00">')}${field('Studio / area', '<input class="input" name="studio" value="Studio 1">')}${lfNum('Kapasitas *', 'capacity', 150, 1)}${lfNum('Harga tiket (termasuk PBJT) *', 'price', 50000)}`,
    f => [hbShowOps({ titleId: f.titleId.value, date: f.date.value, time: f.time.value, studio: f.studio.value.trim(), capacity: f.capacity.value, price: f.price.value }), 'Jadwal', 'Jadwal ditambahkan']))],
  ['[data-hb-sales]', (x, e, { W }) => W(() => { const open = DB.hbShows.filter(s => !s.journalId).sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
    lfModal('Rekap penjualan harian', `${lfDate()}${lfBank()}${lfNum('Penjualan F&B (termasuk PBJT)', 'fnb', 0)}<div class="span3">${open.map(s => `<div class="grid g3"><span class="small">${fmtDate(s.date)} ${esc(s.time || '')} · ${esc(byId('hbTitles', s.titleId)?.name || '')} · ${esc(s.studio || '')} (${s.capacity})</span><input class="input num" type="number" name="sold_${s.id}" placeholder="Tiket terjual"><input class="input num" type="number" name="comp_${s.id}" placeholder="Undangan"></div>`).join('')}</div>`,
      f => [hbSalesOps({ date: f.date.value, bank: f.bank.value, fnb: f.fnb.value, rows: open.filter(s => f.date.value >= s.date).map(s => ({ showId: s.id, sold: f['sold_' + s.id].value, comp: f['comp_' + s.id].value })) }), 'Rekap penjualan', 'Penjualan direkap', f.date.value]); })],
  ['[data-hb-film]', (x, e, { W }) => W(() => { const V = [...new Set(DB.hbShows.filter(s => s.journalId && !s.filmBillId).map(s => byId('hbTitles', s.titleId)).filter(t => t?.kind === 'film').map(t => t.vendorId))];
    lfModal('Bagi hasil film', `${field('Distributor', `<select class="input" name="vendorId">${V.map(v => `<option value="${v}">${esc(partyName('vendors', v))}</option>`).join('')}</select>`, 'span2')}${lfDate('from', 'Dari', todayISO().slice(0, 7) + '-01')}${lfDate('to', 'Sampai')}${lfDate('date', 'Tanggal tagihan')}`,
      f => [hbFilmSettleOps(f.vendorId.value, { from: f.from.value, to: f.to.value, date: f.date.value }), 'Bagi hasil film', 'Tagihan bagi hasil dibuat', f.date.value]); })],
  ['[data-hb-pbjt]', (x, e, { W }) => W(lfPbjtModal)],
  ['[data-hb-cfg]', (x, e, { A }) => A(() => lfModal('Pengaturan bioskop / rekreasi', lfNum('PBJT (%)', 'pbjt', hbCfg().pbjtPct), f => { saveCompany({ ...DB.company, cinema: { pbjtPct: num(f.pbjt.value) } }).then(refresh); return [[], '', 'Disimpan']; }))],
);
