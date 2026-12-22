/* =========================================================
   Batch CU — Lembaga kursus/bimbel & daycare (penitipan anak)
   1. Bimbel: paket sesi prabayar (pendapatan diterima di muka), pengakuan per sesi yang dipakai (hadir atau
      tidak hadir tanpa izin), sisa paket hangus saat kedaluwarsa, honor pengajar per jam sebagai utang dengan
      PPh 21 bukan pegawai saat dibayar
   2. Daycare: pendaftaran dengan uang pangkal yang diakui bertahap, iuran bulanan per program, denda jemput
      terlambat per menit setelah toleransi, biaya tambahan (makan, popok), keluar (sisa uang pangkal diakui)
   ========================================================= */
Object.assign(IND_MODS, {
  bim: ['Lembaga kursus/bimbel', 'Paket sesi prabayar diakui per sesi, paket kedaluwarsa, honor pengajar per jam dengan PPh 21.', '#/tutoring'],
  dcr: ['Daycare (penitipan anak)', 'Uang pangkal diakui bertahap, iuran bulanan per program, denda jemput terlambat, biaya makan & popok.', '#/daycare'],
});
Object.assign(IND_ACCTS, {
  bim: [['2-2184', 'Pendapatan Kursus Diterima di Muka', 'ocl', 'bim_unearned'], ['2-2185', 'Utang Honor Pengajar', 'ocl', 'bim_tutor_pay'], ['4-4102', 'Pendapatan Kursus', 'income', 'bim_rev'], ['4-4103', 'Pendapatan Paket Kursus Kedaluwarsa', 'income', 'bim_forfeit'], ['5-5075', 'Honor Pengajar', 'cogs', 'bim_tutor']],
  dcr: [['2-2186', 'Uang Pangkal Daycare Diterima di Muka', 'ocl', 'dcr_unearned'], ['4-4104', 'Pendapatan Iuran Daycare', 'income', 'dcr_fee'], ['4-4105', 'Pendapatan Uang Pangkal Daycare', 'income', 'dcr_join'], ['4-4106', 'Pendapatan Tambahan & Denda Daycare', 'income', 'dcr_extra']],
});
const bimA = k => sysAcct(k)?.id || '';
const bimJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });
const bimPartyBal = (k, v) => round2(sum(DB.journals.flatMap(j => j.lines.filter(l => l.acct === bimA(k) && l.partyId === v)), l => num(l.credit) - num(l.debit)));

/* ---------- Bimbel ---------- */
const BIM_DEF = { packages: { reg8: ['Reguler 8 sesi', 8, 800000, 60], int24: ['Intensif 24 sesi', 24, 2160000, 120] }, tutorRate: 75000 };
const bimCfg = () => { const c = DB.company.tutoring || {}; return { ...BIM_DEF, ...c, packages: { ...BIM_DEF.packages, ...(c.packages || {}) } }; };
function bimEnrollOps({ date, customerId, student, pkg }, alloc = numberAllocator(), cfg = bimCfg()) {
  const P = cfg.packages[pkg]; if (!customerId || !student) throw new Error('Isi orang tua (pelanggan) dan nama siswa'); if (!P) throw new Error('Pilih paket kursus');
  const e = { id: uid(), number: `KRS-${String(DB.bimEnrolls.length + 1).padStart(4, '0')}`, date, customerId, student, pkg, label: P[0], sessions: num(P[1]), used: 0, price: num(P[2]), recognized: 0, expires: addDays(date, num(P[3])), status: 'active' };
  const inv = ind3Inv(customerId, date, [{ itemId: '', desc: `${P[0]} — ${student} (berlaku s.d. ${fmtDate(e.expires)})`, qty: 1, rate: e.price, taxable: false, incAcct: bimA('bim_unearned') }], { taxRate: 0, bimEnrollId: e.id }, alloc); e.invoiceId = inv.id;
  return [{ coll: 'invoices', data: inv }, { coll: 'bimEnrolls', data: e }];
}
/* Sesi kelas: peserta hadir & tidak hadir tanpa izin sama-sama memakai satu sesi paket */
function bimClassOps({ date, vendorId, subject, hours, attend, noshow }, alloc = numberAllocator(), cfg = bimCfg()) {
  const h = round2(num(hours)), A = [...new Set(attend || [])], N = [...new Set(noshow || [])].filter(x => !A.includes(x));
  if (!vendorId || !subject || !(h > 0)) throw new Error('Isi pengajar, mata pelajaran, dan durasi'); if (!A.length) throw new Error('Pilih minimal satu siswa hadir');
  const ops = [], jl = []; let rec = 0;
  for (const id of [...A, ...N]) {
    const e = byId('bimEnrolls', id); if (!e || e.status !== 'active') throw new Error(`Paket ${e?.number || ''} tidak aktif`.trim());
    if (date > e.expires) throw new Error(`Paket ${e.number} (${e.student}) kedaluwarsa ${fmtDate(e.expires)}`); if (date < e.date) throw new Error(`Paket ${e.number} belum berlaku`);
    const last = e.used + 1 === e.sessions, a = last ? round2(e.price - e.recognized) : Math.round(e.price / e.sessions); rec = round2(rec + a);
    ops.push({ coll: 'bimEnrolls', data: { ...e, used: e.used + 1, recognized: round2(e.recognized + a), status: last ? 'done' : 'active' } });
  }
  const honor = round2(h * num(cfg.tutorRate)), c = { id: uid(), date, vendorId, subject, hours: h, attend: A, noshow: N, honor, rec };
  jl.push({ acct: bimA('bim_unearned'), debit: rec }, { acct: bimA('bim_rev'), credit: rec }, { acct: bimA('bim_tutor'), debit: honor }, { acct: bimA('bim_tutor_pay'), credit: honor, partyId: vendorId });
  return [{ coll: 'journals', data: bimJ(date, `Kelas ${subject} — ${A.length} hadir${N.length ? `, ${N.length} tidak hadir` : ''} (${partyName('vendors', vendorId)})`, jl, { bimClassId: c.id }, alloc) }, ...ops, { coll: 'bimClasses', data: c }];
}
function bimExpireOps(asOf, alloc = numberAllocator()) {
  const E = DB.bimEnrolls.filter(e => e.status === 'active' && e.expires < asOf); if (!E.length) throw new Error('Tidak ada paket kedaluwarsa');
  const amt = round2(sum(E, e => e.price - e.recognized));
  return [...(amt > 0 ? [{ coll: 'journals', data: bimJ(asOf, `Sisa paket kursus kedaluwarsa — ${E.length} paket`, [{ acct: bimA('bim_unearned'), debit: amt }, { acct: bimA('bim_forfeit'), credit: amt }], {}, alloc) }] : []), ...E.map(e => ({ coll: 'bimEnrolls', data: { ...e, status: 'expired', forfeited: round2(e.price - e.recognized), recognized: e.price } }))];
}
const bimWht = g => pasal17(Math.round(g * 0.5));
function bimPayOps(vendorId, { date, bank }, alloc = numberAllocator()) {
  const g = bimPartyBal('bim_tutor_pay', vendorId); if (!(g > 0)) throw new Error('Tidak ada honor terutang'); if (!bank) throw new Error('Pilih akun kas');
  const w = bimWht(g);
  return [{ coll: 'journals', data: bimJ(date, `Pembayaran honor pengajar — ${partyName('vendors', vendorId)} (PPh 21 ${money(w)})`, [{ acct: bimA('bim_tutor_pay'), debit: g, partyId: vendorId }, { acct: bank, credit: round2(g - w) }, { acct: sysAcct('pph21')?.id, credit: w }], {}, alloc) }];
}
function bimStats(month = todayISO().slice(0, 7)) {
  const C = DB.bimClasses.filter(c => c.date.slice(0, 7) === month), seats = sum(C, c => c.attend.length + c.noshow.length);
  return { active: DB.bimEnrolls.filter(e => e.status === 'active').length, unearned: acctBalance(bimA('bim_unearned')), classes: C.length, rec: round2(sum(C, c => c.rec)), honor: round2(sum(C, c => c.honor)), attendPct: seats ? round2(sum(C, c => c.attend.length) / seats * 100) : 0, owed: acctBalance(bimA('bim_tutor_pay')) };
}

/* ---------- Daycare ---------- */
const DCR_DEF = { plans: { full: ['Penuh (07.00–17.00)', 3500000], half: ['Setengah hari', 2000000] }, joinFee: 6000000, joinMonths: 12, grace: 15, lateRate: 10000, extras: { makan: ['Makan siang', 25000], popok: ['Popok', 5000] } };
const dcrCfg = () => { const c = DB.company.daycare || {}; return { ...DCR_DEF, ...c, plans: { ...DCR_DEF.plans, ...(c.plans || {}) }, extras: { ...DCR_DEF.extras, ...(c.extras || {}) } }; };
function dcrChildOps({ date, customerId, name, plan, joinFee }, alloc = numberAllocator(), cfg = dcrCfg()) {
  if (!customerId || !name) throw new Error('Isi orang tua (pelanggan) dan nama anak'); if (!cfg.plans[plan]) throw new Error('Pilih program');
  const jf = round2(joinFee === '' || joinFee == null ? cfg.joinFee : num(joinFee)), k = { id: uid(), number: `ANK-${String(DB.dcrKids.length + 1).padStart(3, '0')}`, customerId, name, plan, joined: date, start: date.slice(0, 7), joinFee: jf, months: num(cfg.joinMonths), done: 0, recognized: 0, status: 'active' };
  const ops = [];
  if (jf > 0) { const inv = ind3Inv(customerId, date, [{ itemId: '', desc: `Uang pangkal daycare — ${name}`, qty: 1, rate: jf, taxable: false, incAcct: bimA('dcr_unearned') }], { taxRate: 0, dcrKidId: k.id }, alloc); k.invoiceId = inv.id; ops.push({ coll: 'invoices', data: inv }); }
  return [...ops, { coll: 'dcrKids', data: k }];
}
function dcrLogOps({ date, kidId, kind, qty, minutes }, cfg = dcrCfg()) {
  const k = byId('dcrKids', kidId); if (!k || k.status !== 'active') throw new Error('Pilih anak yang aktif');
  if (kind === 'late') { const m = Math.round(num(minutes)); if (!(m > 0)) throw new Error('Isi menit keterlambatan'); const ch = Math.max(0, m - num(cfg.grace)); return [{ coll: 'dcrLogs', data: { id: uid(), date, kidId, kind, minutes: m, qty: ch, rate: num(cfg.lateRate) } }]; }
  const X = cfg.extras[kind]; if (!X) throw new Error('Pilih jenis biaya'); const q = round2(num(qty)); if (!(q > 0)) throw new Error('Isi jumlah');
  return [{ coll: 'dcrLogs', data: { id: uid(), date, kidId, kind, qty: q, rate: num(X[1]) } }];
}
const dcrLogAmt = l => round2(l.qty * l.rate);
function dcrBillOps(month, alloc = numberAllocator(), cfg = dcrCfg()) {
  if (DB.dcrRuns.some(r => r.month === month)) throw new Error(`Tagihan daycare ${periodName(month)} sudah diterbitkan`);
  const K = DB.dcrKids.filter(k => k.status === 'active' && k.start <= month); if (!K.length) throw new Error('Tidak ada anak aktif');
  const ops = [], date = month + '-01', due = addDays(date, 10); let jAmt = 0;
  for (const k of K) {
    const L = [{ itemId: '', desc: `Iuran ${cfg.plans[k.plan][0]} ${periodName(month)} — ${k.name}`, qty: 1, rate: num(cfg.plans[k.plan][1]), taxable: false, incAcct: bimA('dcr_fee') }];
    const prev = addMonths(date, -1).slice(0, 7), G = {};
    for (const l of DB.dcrLogs.filter(l => l.kidId === k.id && l.date.slice(0, 7) === prev && !l.billed && dcrLogAmt(l) > 0)) { const g = G[l.kind] ||= { qty: 0, rate: l.rate, min: 0 }; g.qty += l.qty; g.min += l.minutes || 0; ops.push({ coll: 'dcrLogs', data: { ...l, billed: month } }); }
    for (const [kd, g] of Object.entries(G)) L.push({ itemId: '', desc: kd === 'late' ? `Denda jemput terlambat ${periodName(prev)} — ${_nf.format(g.qty)} menit` : `${cfg.extras[kd]?.[0] || kd} ${periodName(prev)}`, qty: g.qty, rate: g.rate, taxable: false, incAcct: bimA('dcr_extra') });
    ops.push({ coll: 'invoices', data: ind3Inv(k.customerId, date, L, { taxRate: 0, dueDate: due, dcrKidId: k.id, dcrMonth: month }, alloc) });
    if (k.joinFee > 0 && k.done < k.months) { const a = k.done === k.months - 1 ? round2(k.joinFee - k.recognized) : Math.round(k.joinFee / k.months); jAmt = round2(jAmt + a); ops.push({ coll: 'dcrKids', data: { ...k, done: k.done + 1, recognized: round2(k.recognized + a) } }); }
  }
  if (jAmt > 0) ops.push({ coll: 'journals', data: bimJ(monthEnd(date), `Pengakuan uang pangkal daycare ${periodName(month)}`, [{ acct: bimA('dcr_unearned'), debit: jAmt }, { acct: bimA('dcr_join'), credit: jAmt }], {}, alloc) });
  return [...ops, { coll: 'dcrRuns', data: { id: uid(), month, kids: K.length, joinRec: jAmt } }];
}
/* Keluar: uang pangkal tidak dikembalikan, sisanya langsung diakui */
function dcrLeaveOps(k, { date }, alloc = numberAllocator()) {
  if (k.status !== 'active') throw new Error('Anak sudah keluar'); const rest = round2(k.joinFee - k.recognized), cfg = dcrCfg(), ops = [];
  const P = DB.dcrLogs.filter(l => l.kidId === k.id && !l.billed && dcrLogAmt(l) > 0);
  if (P.length) { ops.push({ coll: 'invoices', data: ind3Inv(k.customerId, date, P.map(l => ({ itemId: '', desc: `${l.kind === 'late' ? `Denda jemput terlambat (${l.minutes} menit)` : cfg.extras[l.kind]?.[0] || l.kind} ${fmtDate(l.date)} — ${k.name}`, qty: l.qty, rate: l.rate, taxable: false, incAcct: bimA('dcr_extra') })), { taxRate: 0, dcrKidId: k.id, memo: `Tagihan akhir daycare ${k.name}` }, alloc) }, ...P.map(l => ({ coll: 'dcrLogs', data: { ...l, billed: 'final' } }))); }
  return [...ops, ...(rest > 0 ? [{ coll: 'journals', data: bimJ(date, `Sisa uang pangkal ${k.name} diakui (keluar)`, [{ acct: bimA('dcr_unearned'), debit: rest }, { acct: bimA('dcr_join'), credit: rest }], { dcrKidId: k.id }, alloc) }] : []), { coll: 'dcrKids', data: { ...k, status: 'left', left: date, recognized: k.joinFee } }];
}
function dcrStats(month = todayISO().slice(0, 7)) {
  const A = DB.dcrKids.filter(k => k.status === 'active'), L = DB.dcrLogs.filter(l => l.date.slice(0, 7) === month);
  return { active: A.length, byPlan: Object.fromEntries(Object.keys(dcrCfg().plans).map(p => [p, A.filter(k => k.plan === p).length])), unearned: acctBalance(bimA('dcr_unearned')), lateCount: L.filter(l => l.kind === 'late' && l.qty > 0).length, pending: round2(sum(DB.dcrLogs.filter(l => !l.billed), dcrLogAmt)) };
}

/* ---------- Halaman ---------- */
function pageTutoring() {
  const head = pageHead('Lembaga Kursus / Bimbel', '', 'Paket sesi prabayar yang diakui per sesi, paket kedaluwarsa, kelas dengan kehadiran siswa, dan honor pengajar per jam dengan PPh 21 bukan pegawai.') + indTabs('#/tutoring');
  if (!indOn('bim')) return head + indGate('bim');
  const w = can('write'), c = bimCfg(), mo = todayISO().slice(0, 7), K = bimStats(mo), E = DB.bimEnrolls.slice().sort((a, b) => b.number.localeCompare(a.number)), C = DB.bimClasses.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 15);
  const T = [...new Set(DB.bimClasses.map(x => x.vendorId))].map(v => ({ v, owed: bimPartyBal('bim_tutor_pay', v) })).filter(x => x.owed > 0), ST = { active: ['Aktif', 'st-sent'], done: ['Habis', 'st-paid'], expired: ['Kedaluwarsa', 'st-void'] };
  return head + `<div class="filters">${w ? `<button class="btn primary" data-bim-enroll>${icon('plus', 16)} Daftar paket</button><button class="btn" data-bim-class>Catat kelas</button><button class="btn" data-bim-expire>Proses kedaluwarsa</button>` : ''}${can('admin') ? `<button class="btn" data-bim-cfg>${icon('gear', 16)} Paket & honor</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Paket aktif</span><b>${K.active}</b><small>diterima di muka ${money(K.unearned)}</small></div><div class="kpi"><span>Kelas ${periodName(mo)}</span><b>${K.classes}</b><small>diakui ${money(K.rec)} · kehadiran ${_nf.format(K.attendPct)}%</small></div><div class="kpi"><span>Honor pengajar terutang</span><b>${money(K.owed)}</b><small>bulan ini ${money(K.honor)}</small></div></div>` +
    dataTable([{ h: 'Paket', f: e => `<b>${esc(e.number)}</b> ${esc(e.student)}<div class="muted small">${esc(e.label)} · ${esc(partyName('customers', e.customerId))}</div>` }, { h: 'Sesi', cls: 'num', f: e => `${e.used}/${e.sessions}` }, { h: 'Berlaku s.d.', f: e => fmtDate(e.expires) }, { h: 'Diakui', cls: 'num', f: e => `${money(e.recognized)}<div class="muted small">dari ${money(e.price)}</div>` }, { h: 'Status', f: e => `<span class="pill ${ST[e.status][1]}">${ST[e.status][0]}</span>` }], E, { empty: 'Belum ada siswa.' }) +
    (C.length ? '<h3>Kelas</h3>' + dataTable([{ h: 'Tanggal', f: x => fmtDate(x.date) }, { h: 'Kelas', f: x => `${esc(x.subject)}<div class="muted small">${esc(partyName('vendors', x.vendorId))} · ${_nf.format(x.hours)} jam</div>` }, { h: 'Siswa', f: x => `${x.attend.length} hadir${x.noshow.length ? ` · ${x.noshow.length} tidak hadir` : ''}` }, { h: 'Diakui', cls: 'num', f: x => money(x.rec) }, { h: 'Honor', cls: 'num', f: x => money(x.honor) }], C) : '') +
    (T.length ? '<h3>Honor terutang</h3>' + dataTable([{ h: 'Pengajar', f: x => esc(partyName('vendors', x.v)) }, { h: 'Bruto', cls: 'num', f: x => money(x.owed) }, { h: 'PPh 21', cls: 'num', f: x => money(bimWht(x.owed)) }, { h: '', cls: 'right', f: x => w ? `<button class="btn sm" data-bim-pay="${x.v}">Bayar</button>` : '' }], T) : '') +
    `<p class="muted small">Paket: ${Object.values(c.packages).map(([l, s, p, d]) => `${l} ${money(p)} (${s} sesi, ${d} hari)`).join(' · ')}. Pembayaran paket dicatat sebagai pendapatan diterima di muka dan diakui per sesi; siswa tidak hadir tanpa izin tetap memakai sesi. Sisa paket yang kedaluwarsa diakui sebagai pendapatan. Honor ${money(c.tutorRate)}/jam; PPh 21 bukan pegawai = tarif Pasal 17 × 50% bruto saat dibayar.</p>`;
}
function pageDaycare() {
  const head = pageHead('Daycare / Penitipan Anak', '', 'Pendaftaran dengan uang pangkal yang diakui bertahap, iuran bulanan per program, denda jemput terlambat, biaya makan & popok, dan anak keluar.') + indTabs('#/daycare');
  if (!indOn('dcr')) return head + indGate('dcr');
  const w = can('write'), c = dcrCfg(), mo = todayISO().slice(0, 7), K = dcrStats(mo), A = DB.dcrKids.slice().sort((a, b) => a.number.localeCompare(b.number)), L = DB.dcrLogs.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 15);
  const KL = { late: 'Terlambat jemput', ...Object.fromEntries(Object.entries(c.extras).map(([k, [l]]) => [k, l])) };
  return head + `<div class="filters">${w ? `<button class="btn primary" data-dcr-kid>${icon('plus', 16)} Pendaftaran</button><button class="btn" data-dcr-log>Catat harian</button><button class="btn" data-dcr-bill>Terbitkan tagihan</button>` : ''}${can('admin') ? `<button class="btn" data-dcr-cfg>${icon('gear', 16)} Tarif</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Anak aktif</span><b>${K.active}</b><small>${Object.entries(K.byPlan).map(([p, n]) => `${esc(c.plans[p][0])} ${n}`).join(' · ')}</small></div><div class="kpi"><span>Uang pangkal diterima di muka</span><b>${money(K.unearned)}</b></div><div class="kpi"><span>Terlambat jemput ${periodName(mo)}</span><b>${K.lateCount}</b><small>belum ditagih ${money(K.pending)}</small></div></div>` +
    dataTable([{ h: 'Anak', f: k => `<b>${esc(k.number)}</b> ${esc(k.name)}<div class="muted small">${esc(partyName('customers', k.customerId))}</div>` }, { h: 'Program', f: k => esc(c.plans[k.plan]?.[0] || k.plan) }, { h: 'Uang pangkal', cls: 'num', f: k => `${money(k.joinFee)}<div class="muted small">${k.done}/${k.months} bln diakui</div>` }, { h: 'Status', f: k => k.status === 'active' ? '<span class="pill st-sent">Aktif</span>' : `<span class="pill st-void">Keluar ${fmtDate(k.left)}</span>` }, { h: '', cls: 'right', f: k => w && k.status === 'active' ? `<button class="btn sm danger" data-dcr-leave="${k.id}">Keluar</button>` : '' }], A, { empty: 'Belum ada anak.' }) +
    (L.length ? '<h3>Catatan harian</h3>' + dataTable([{ h: 'Tanggal', f: l => fmtDate(l.date) }, { h: 'Anak', f: l => esc(byId('dcrKids', l.kidId)?.name || '') }, { h: 'Jenis', f: l => `${esc(KL[l.kind] || l.kind)}${l.kind === 'late' ? `<div class="muted small">${l.minutes} menit, ditagih ${l.qty}</div>` : ''}` }, { h: 'Nilai', cls: 'num', f: l => money(dcrLogAmt(l)) }, { h: 'Ditagih', f: l => l.billed === 'final' ? 'Tagihan akhir' : l.billed ? periodName(l.billed) : '—' }], L) : '') +
    `<p class="muted small">Iuran: ${Object.values(c.plans).map(([l, p]) => `${l} ${money(p)}`).join(' · ')}. Uang pangkal ${money(c.joinFee)} diakui rata ${c.joinMonths} bulan dan tidak dikembalikan saat keluar. Denda jemput terlambat ${money(c.lateRate)}/menit setelah toleransi ${c.grace} menit. Tagihan bulan ini memuat iuran bulan berjalan dan biaya tambahan bulan sebelumnya.</p>`;
}

const bimModal = (title, body, run) => { const m = openModal({ title, body: `<form data-bimf class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-bimf]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const bimDate = () => field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`);
const bimNum = (label, name, val = '') => field(label, `<input class="input num" type="number" step="any" name="${name}" value="${val}">`);
const bimBanks = () => DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
const bimCust = label => field(label, `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih' })}</select>`);
CLICK_EXT.push(
  ['[data-bim-enroll]', (x, e, { W }) => W(() => bimModal('Daftar paket kursus', `${bimDate()}${bimCust('Orang tua (pelanggan) *')}${field('Nama siswa *', '<input class="input" name="student">')}${field('Paket *', `<select class="input" name="pkg">${Object.entries(bimCfg().packages).map(([k, [l, s, p]]) => `<option value="${k}">${l} — ${money(p)}</option>`).join('')}</select>`)}`,
    f => [bimEnrollOps({ date: f.date.value, customerId: f.customerId.value, student: f.student.value.trim(), pkg: f.pkg.value }), 'Paket kursus', 'Faktur paket dibuat', f.date.value]))],
  ['[data-bim-class]', (x, e, { W }) => W(() => { const E = DB.bimEnrolls.filter(e => e.status === 'active'); if (!E.length) return toast('Belum ada paket aktif', 'err');
    bimModal('Catat kelas', `${bimDate()}${field('Pengajar *', `<select class="input" name="vendorId">${options(DB.vendors.filter(v => v.active !== false), '', { blank: 'Pilih' })}</select>`)}${field('Mata pelajaran *', '<input class="input" name="subject">')}${bimNum('Durasi (jam) *', 'hours', 1.5)}<div class="span3"><table class="table"><tr><th>Siswa</th><th>Sisa</th><th>Kehadiran</th></tr>${E.map(e => `<tr><td>${esc(e.student)} <span class="muted small">${esc(e.number)}</span></td><td>${e.sessions - e.used}</td><td><select class="input" name="a_${e.id}"><option value="">—</option><option value="h">Hadir</option><option value="n">Tidak hadir</option></select></td></tr>`).join('')}</table></div>`,
      f => [bimClassOps({ date: f.date.value, vendorId: f.vendorId.value, subject: f.subject.value.trim(), hours: f.hours.value, attend: E.filter(e => f['a_' + e.id].value === 'h').map(e => e.id), noshow: E.filter(e => f['a_' + e.id].value === 'n').map(e => e.id) }), 'Kelas kursus', 'Kelas dicatat', f.date.value]); })],
  ['[data-bim-expire]', (x, e, { W }) => W(() => bimModal('Proses paket kedaluwarsa', bimDate(), f => [bimExpireOps(f.date.value), 'Paket kursus', 'Paket kedaluwarsa diproses', f.date.value]))],
  ['[data-bim-pay]', (x, e, { W }) => W(() => { const v = x.dataset.bimPay, g = bimPartyBal('bim_tutor_pay', v); bimModal(`Bayar honor — ${partyName('vendors', v)}`, `${bimDate()}${field('Akun kas / bank', `<select class="input" name="bank">${options(bimBanks(), bimBanks()[0]?.id, { label: acctLabel })}</select>`)}<p class="small span3">Bruto ${money(g)} − PPh 21 ${money(bimWht(g))} = ${money(g - bimWht(g))}</p>`,
    f => [bimPayOps(v, { date: f.date.value, bank: f.bank.value }), 'Honor pengajar', 'Honor dibayar', f.date.value]); })],
  ['[data-bim-cfg]', (x, e, { A }) => A(() => { const c = bimCfg(); bimModal('Paket & honor', `${Object.entries(c.packages).map(([k, [l, s, p, d]]) => `${field(l + ' — sesi', `<input class="input num" type="number" name="s_${k}" value="${s}">`)}${bimNum('Harga', 'p_' + k, p)}${bimNum('Masa berlaku (hari)', 'd_' + k, d)}`).join('')}${bimNum('Honor per jam', 'rate', c.tutorRate)}`,
    f => { saveCompany({ ...DB.company, tutoring: { packages: Object.fromEntries(Object.entries(c.packages).map(([k, [l]]) => [k, [l, num(f['s_' + k].value), num(f['p_' + k].value), num(f['d_' + k].value)]])), tutorRate: num(f.rate.value) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
  ['[data-dcr-kid]', (x, e, { W }) => W(() => { const c = dcrCfg(); bimModal('Pendaftaran daycare', `${bimDate()}${bimCust('Orang tua (pelanggan) *')}${field('Nama anak *', '<input class="input" name="name">')}${field('Program *', `<select class="input" name="plan">${Object.entries(c.plans).map(([k, [l, p]]) => `<option value="${k}">${l} — ${money(p)}</option>`).join('')}</select>`)}${bimNum('Uang pangkal', 'join', c.joinFee)}`,
    f => [dcrChildOps({ date: f.date.value, customerId: f.customerId.value, name: f.name.value.trim(), plan: f.plan.value, joinFee: f.join.value }), 'Daycare', 'Anak didaftarkan', f.date.value]); })],
  ['[data-dcr-log]', (x, e, { W }) => W(() => { const c = dcrCfg(), A = DB.dcrKids.filter(k => k.status === 'active'); if (!A.length) return toast('Belum ada anak aktif', 'err');
    bimModal('Catatan harian', `${bimDate()}${field('Anak *', `<select class="input" name="kidId">${options(A, '', { label: k => k.name })}</select>`)}${field('Jenis *', `<select class="input" name="kind"><option value="late">Terlambat jemput</option>${Object.entries(c.extras).map(([k, [l, p]]) => `<option value="${k}">${l} — ${money(p)}</option>`).join('')}</select>`)}${bimNum('Jumlah', 'qty', 1)}${bimNum('Menit terlambat', 'minutes')}`,
      f => [dcrLogOps({ date: f.date.value, kidId: f.kidId.value, kind: f.kind.value, qty: f.qty.value, minutes: f.minutes.value }), 'Daycare', 'Dicatat']); })],
  ['[data-dcr-bill]', (x, e, { W }) => W(() => bimModal('Terbitkan tagihan daycare', field('Bulan', `<input class="input" type="month" name="month" value="${todayISO().slice(0, 7)}">`), f => [dcrBillOps(f.month.value), 'Daycare', 'Tagihan diterbitkan', f.month.value + '-01']))],
  ['[data-dcr-leave]', (x, e, { W }) => W(() => { const k = byId('dcrKids', x.dataset.dcrLeave); bimModal(`${k.name} keluar`, `${bimDate()}<p class="small span3">Sisa uang pangkal ${money(k.joinFee - k.recognized)} langsung diakui sebagai pendapatan (tidak dikembalikan); biaya tambahan yang belum ditagih dibuatkan tagihan akhir.</p>`, f => [dcrLeaveOps(k, { date: f.date.value }), 'Daycare', 'Anak keluar dicatat', f.date.value]); })],
  ['[data-dcr-cfg]', (x, e, { A }) => A(() => { const c = dcrCfg(); bimModal('Tarif daycare', `${Object.entries(c.plans).map(([k, [l, p]]) => bimNum(l, 'p_' + k, p)).join('')}${bimNum('Uang pangkal', 'join', c.joinFee)}${bimNum('Diakui selama (bulan)', 'months', c.joinMonths)}${bimNum('Toleransi jemput (menit)', 'grace', c.grace)}${bimNum('Denda per menit', 'late', c.lateRate)}${Object.entries(c.extras).map(([k, [l, p]]) => bimNum(l, 'x_' + k, p)).join('')}`,
    f => { saveCompany({ ...DB.company, daycare: { plans: Object.fromEntries(Object.entries(c.plans).map(([k, [l]]) => [k, [l, num(f['p_' + k].value)]])), joinFee: num(f.join.value), joinMonths: Math.max(1, Math.round(num(f.months.value))), grace: num(f.grace.value), lateRate: num(f.late.value), extras: Object.fromEntries(Object.entries(c.extras).map(([k, [l]]) => [k, [l, num(f['x_' + k].value)]])) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
);
