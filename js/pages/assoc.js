/* =========================================================
   Batch DB — Asosiasi profesi & yayasan beasiswa
   1. Asosiasi: anggota per kelas dengan iuran tahunan diterima di muka dan diakui bulanan; status
      keanggotaan aktif / masa tenggang / lewat; seminar berbayar (tarif anggota & umum, kuota) dengan
      poin SKP bagi peserta yang hadir; uji kompetensi berbayar → sertifikat bermasa berlaku dan
      perpanjangan bersyarat SKP minimal
   2. Beasiswa: dana beasiswa terikat per program/donatur (hak pengelola dipotong saat dana diterima);
      penerima per program; pencairan per semester bersyarat IPK minimal (dihentikan bila tidak memenuhi,
      tanpa pencairan); laporan penggunaan dana per donatur
   ========================================================= */
Object.assign(IND_MODS, {
  aso: ['Asosiasi profesi', 'Iuran tahunan anggota diakui bertahap, status keanggotaan, seminar berbayar dengan poin SKP, uji kompetensi & sertifikat bermasa berlaku.', '#/association'],
  bsw: ['Yayasan beasiswa', 'Dana beasiswa terikat per donatur/program, penerima, pencairan per semester bersyarat IPK minimal, laporan penggunaan dana per donatur.', '#/scholarship'],
});
Object.assign(IND_ACCTS, {
  aso: [['2-2196', 'Iuran Anggota Diterima di Muka', 'ocl', 'aso_unearned'], ['4-4127', 'Pendapatan Iuran Anggota', 'income', 'aso_dues'], ['4-4128', 'Pendapatan Seminar & PKB', 'income', 'aso_seminar'], ['4-4129', 'Pendapatan Uji Kompetensi & Sertifikasi', 'income', 'aso_cert']],
  bsw: [['2-2197', 'Dana Beasiswa Terikat', 'ocl', 'bsw_fund'], ['4-4130', 'Pendapatan Hak Pengelola Dana Beasiswa', 'income', 'bsw_mgmt']],
});
const asoA = k => sysAcct(k)?.id || '';
const asoJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });
const asoPlusYears = (iso, y) => addDays(`${+iso.slice(0, 4) + y}${iso.slice(4)}`, -1);

/* ---------- Asosiasi ---------- */
const ASO_DEF = { classes: { biasa: ['Anggota biasa', 1200000], muda: ['Anggota muda', 600000], luar_biasa: ['Anggota luar biasa', 2400000] }, grace: 3, certYears: 3, renewSkp: 30, renewFee: 750000 };
const asoCfg = () => { const c = DB.company.aso || {}; return { ...ASO_DEF, ...c, classes: { ...ASO_DEF.classes, ...(c.classes || {}) } }; };
function asoMemberOps({ date, customerId, cls, profession }, cfg = asoCfg()) {
  if (!customerId) throw new Error('Pilih anggota (kontak pelanggan)'); if (!cfg.classes[cls]) throw new Error('Pilih kelas anggota');
  if (DB.asoMembers.some(m => m.customerId === customerId)) throw new Error(`${partyName('customers', customerId)} sudah terdaftar sebagai anggota`);
  return [{ coll: 'asoMembers', data: { id: uid(), number: `NA-${String(DB.asoMembers.length + 1).padStart(4, '0')}`, customerId, cls, profession: profession || '', joined: date } }];
}
const asoPaidYears = memberId => DB.asoDues.filter(d => d.memberId === memberId).map(d => d.year).sort();
/* Aktif bila iuran tahun berjalan lunas; masa tenggang s.d. bulan ke-N bila iuran tahun lalu lunas */
function asoStatus(m, asOf = todayISO(), cfg = asoCfg()) {
  const y = +asOf.slice(0, 4), P = asoPaidYears(m.id);
  if (P.includes(y)) return 'active'; if (P.includes(y - 1) && +asOf.slice(5, 7) <= num(cfg.grace)) return 'grace'; return 'lapsed';
}
const ASO_ST = { active: ['Aktif', 'st-sent'], grace: ['Masa tenggang', 'st-draft'], lapsed: ['Lewat', 'st-void'] };
function asoDuesOps({ date, memberId, year, bank }, alloc = numberAllocator(), cfg = asoCfg()) {
  const m = byId('asoMembers', memberId), y = +year; if (!m) throw new Error('Pilih anggota'); if (!(y >= 2000)) throw new Error('Isi tahun iuran'); if (!bank) throw new Error('Pilih rekening');
  if (asoPaidYears(memberId).includes(y)) throw new Error(`Iuran ${y} ${partyName('customers', m.customerId)} sudah dibayar`);
  /* Iuran yang dibayar setelah pengakuan bulanan berjalan: bagian bulan yang sudah lewat langsung diakui */
  const a = round2(num(cfg.classes[m.cls][1])), k = DB.asoRecog.filter(r => r.month.slice(0, 4) === String(y)).length, catchUp = k >= 12 ? a : round2(round2(a / 12) * k), d = { id: uid(), date, memberId, year: y, amount: a, catchUp };
  return [{ coll: 'journals', data: asoJ(date, `Iuran ${cfg.classes[m.cls][0].toLowerCase()} ${y} — ${m.number} ${partyName('customers', m.customerId)}`, [{ acct: bank, debit: a }, { acct: asoA('aso_unearned'), credit: round2(a - catchUp), partyId: m.customerId }, { acct: asoA('aso_dues'), credit: catchUp }], { asoDuesId: d.id }, alloc) }, { coll: 'asoDues', data: d }];
}
/* Pengakuan bulanan: 1/12 iuran tahun berjalan, sisa pembulatan di Desember */
function asoRecogOps(month, alloc = numberAllocator()) {
  if (DB.asoRecog.some(r => r.month === month)) throw new Error(`Pengakuan iuran ${periodName(month)} sudah dicatat`);
  const y = +month.slice(0, 4), mm = +month.slice(5, 7), D = DB.asoDues.filter(d => d.year === y); if (!D.length) throw new Error(`Tidak ada iuran tahun ${y}`);
  const amt = round2(sum(D, d => mm === 12 ? round2(d.amount - round2(d.amount / 12) * 11) : round2(d.amount / 12))); if (!(amt > 0)) throw new Error('Tidak ada yang diakui');
  return [{ coll: 'journals', data: asoJ(monthEnd(month + '-01'), `Pengakuan iuran anggota ${periodName(month)} — ${D.length} anggota`, [{ acct: asoA('aso_unearned'), debit: amt }, { acct: asoA('aso_dues'), credit: amt }], { asoRecogMonth: month }, alloc) }, { coll: 'asoRecog', data: { id: uid(), month, members: D.length, amount: amt } }];
}
function asoEventOps({ name, date, feeMember, feePublic, skp, capacity }) {
  if (!name || !date) throw new Error('Isi nama dan tanggal seminar'); const k = Math.round(num(capacity)); if (!(k > 0)) throw new Error('Isi kuota peserta');
  return [{ coll: 'asoEvents', data: { id: uid(), name, date, feeMember: round2(num(feeMember)), feePublic: round2(num(feePublic)), skp: num(skp), capacity: k, closed: false } }];
}
function asoRegOps({ date, eventId, customerId }, alloc = numberAllocator()) {
  const ev = byId('asoEvents', eventId); if (!ev) throw new Error('Pilih seminar'); if (!customerId) throw new Error('Pilih peserta'); if (ev.closed) throw new Error(`Presensi ${ev.name} sudah ditutup`);
  const R = DB.asoRegs.filter(r => r.eventId === eventId); if (R.some(r => r.customerId === customerId)) throw new Error(`${partyName('customers', customerId)} sudah terdaftar di ${ev.name}`); if (R.length >= ev.capacity) throw new Error(`Kuota ${ev.name} (${ev.capacity} peserta) penuh`);
  const m = DB.asoMembers.find(x => x.customerId === customerId), member = !!m && asoStatus(m, ev.date) !== 'lapsed', fee = member ? ev.feeMember : ev.feePublic;
  const reg = { id: uid(), eventId, customerId, memberId: m?.id || '', member, fee, attended: false };
  const inv = fee > 0 ? ind3Inv(customerId, date, [{ itemId: '', desc: `${ev.name} ${fmtDate(ev.date)} — tarif ${member ? 'anggota' : 'umum'} (${_nf.format(ev.skp)} SKP)`, qty: 1, rate: fee, taxable: false, incAcct: asoA('aso_seminar') }], { taxRate: 0 }, alloc) : null;
  return [...(inv ? [{ coll: 'invoices', data: inv }] : []), { coll: 'asoRegs', data: { ...reg, invoiceId: inv?.id || '' } }];
}
/* Presensi: hanya peserta hadir yang memperoleh SKP; presensi ditutup sekali */
function asoAttendOps(eventId, attendedIds) {
  const ev = byId('asoEvents', eventId); if (!ev) throw new Error('Pilih seminar'); if (ev.closed) throw new Error(`Presensi ${ev.name} sudah ditutup`); if (ev.date > todayISO()) throw new Error(`Seminar ${ev.name} belum berlangsung`);
  const S = new Set(attendedIds || []);
  return [...DB.asoRegs.filter(r => r.eventId === eventId).map(r => ({ coll: 'asoRegs', data: { ...r, attended: S.has(r.id) } })), { coll: 'asoEvents', data: { ...ev, closed: true } }];
}
const asoSkp = (customerId, from = '0000-01-01', to = '9999-12-31') => round2(sum(DB.asoRegs.filter(r => r.customerId === customerId && r.attended), r => { const ev = byId('asoEvents', r.eventId); return ev && ev.date >= from && ev.date <= to ? ev.skp : 0; }));
function asoExamOps({ date, memberId, scheme, fee, passed }, alloc = numberAllocator(), cfg = asoCfg()) {
  const m = byId('asoMembers', memberId), f = round2(num(fee)); if (!m) throw new Error('Pilih anggota'); if (!scheme) throw new Error('Isi skema kompetensi');
  if (asoStatus(m, date) === 'lapsed') throw new Error(`Keanggotaan ${m.number} sudah lewat — lunasi iuran terlebih dahulu`);
  if (DB.asoCerts.some(c => c.memberId === memberId && c.scheme.toLowerCase() === scheme.toLowerCase() && c.validUntil >= date)) throw new Error(`${partyName('customers', m.customerId)} masih memegang sertifikat ${scheme} yang berlaku`);
  const inv = f > 0 ? ind3Inv(m.customerId, date, [{ itemId: '', desc: `Uji kompetensi ${scheme}`, qty: 1, rate: f, taxable: false, incAcct: asoA('aso_cert') }], { taxRate: 0 }, alloc) : null;
  const ex = { id: uid(), date, memberId, scheme, fee: f, passed: !!passed, invoiceId: inv?.id || '' };
  const cert = passed ? { id: uid(), number: `SK-${date.slice(0, 4)}-${String(DB.asoCerts.length + 1).padStart(4, '0')}`, memberId, scheme, issued: date, validUntil: asoPlusYears(date, num(cfg.certYears)), renewals: 0 } : null;
  return [...(inv ? [{ coll: 'invoices', data: inv }] : []), { coll: 'asoExams', data: { ...ex, certId: cert?.id || '' } }, ...(cert ? [{ coll: 'asoCerts', data: cert }] : [])];
}
const asoCertSt = (c, asOf = todayISO()) => c.validUntil < asOf ? 'expired' : c.validUntil <= addDays(asOf, 90) ? 'soon' : 'valid';
/* Perpanjangan: SKP sejak sertifikat terbit (atau perpanjangan terakhir) ≥ syarat */
function asoRenewOps(c, { date }, alloc = numberAllocator(), cfg = asoCfg()) {
  const m = byId('asoMembers', c.memberId); if (asoStatus(m, date) === 'lapsed') throw new Error(`Keanggotaan ${m.number} sudah lewat — lunasi iuran terlebih dahulu`);
  if (date < addDays(c.validUntil, -180)) throw new Error(`Perpanjangan dibuka 6 bulan sebelum ${fmtDate(c.validUntil)}`);
  const since = c.renewedOn || c.issued, skp = asoSkp(m.customerId, since, date); if (skp < num(cfg.renewSkp)) throw new Error(`SKP ${_nf.format(skp)} belum memenuhi syarat perpanjangan ${cfg.renewSkp}`);
  const base = c.validUntil < date ? addDays(date, -1) : c.validUntil, f = round2(num(cfg.renewFee));
  const inv = f > 0 ? ind3Inv(m.customerId, date, [{ itemId: '', desc: `Perpanjangan sertifikat ${c.number} ${c.scheme}`, qty: 1, rate: f, taxable: false, incAcct: asoA('aso_cert') }], { taxRate: 0 }, alloc) : null;
  return [...(inv ? [{ coll: 'invoices', data: inv }] : []), { coll: 'asoCerts', data: { ...c, validUntil: asoPlusYears(addDays(base, 1), num(cfg.certYears)), renewedOn: date, renewals: c.renewals + 1, skpUsed: skp } }];
}
function asoStats(asOf = todayISO()) {
  const M = DB.asoMembers, st = Object.fromEntries(Object.keys(ASO_ST).map(k => [k, M.filter(m => asoStatus(m, asOf) === k).length]));
  return { members: M.length, ...st, unearned: acctBalance(asoA('aso_unearned')), certs: { valid: DB.asoCerts.filter(c => asoCertSt(c, asOf) === 'valid').length, soon: DB.asoCerts.filter(c => asoCertSt(c, asOf) === 'soon').length, expired: DB.asoCerts.filter(c => asoCertSt(c, asOf) === 'expired').length } };
}

/* ---------- Beasiswa ---------- */
const BSW_DEF = { mgmtPct: 5 };
const bswCfg = () => ({ ...BSW_DEF, ...(DB.company.bsw || {}) });
function bswProgramOps({ name, donorId, minGpa, perTerm }) {
  const g = num(minGpa), a = round2(num(perTerm)); if (!name || !donorId) throw new Error('Isi nama program dan donatur'); if (!(g > 0 && g <= 4)) throw new Error('IPK minimal 0–4'); if (!(a > 0)) throw new Error('Isi nilai beasiswa per semester');
  if (DB.bswPrograms.some(p => p.name.toLowerCase() === name.toLowerCase())) throw new Error(`Program ${name} sudah ada`);
  return [{ coll: 'bswPrograms', data: { id: uid(), name, donorId, minGpa: g, perTerm: a } }];
}
function bswDonateOps({ date, programId, amount, bank }, alloc = numberAllocator(), cfg = bswCfg()) {
  const p = byId('bswPrograms', programId), a = round2(num(amount)); if (!p) throw new Error('Pilih program'); if (!(a > 0)) throw new Error('Isi nilai dana'); if (!bank) throw new Error('Pilih rekening');
  const fee = round2(a * num(cfg.mgmtPct) / 100), d = { id: uid(), date, programId, amount: a, fee, net: round2(a - fee) };
  return [{ coll: 'journals', data: asoJ(date, `Dana beasiswa ${p.name} dari ${partyName('customers', p.donorId)}`, [{ acct: bank, debit: a }, { acct: asoA('bsw_fund'), credit: d.net, partyId: p.donorId }, { acct: asoA('bsw_mgmt'), credit: fee }], { bswDonationId: d.id }, alloc) }, { coll: 'bswDonations', data: d }];
}
const bswLeft = programId => round2(sum(DB.bswDonations.filter(d => d.programId === programId), d => d.net) - sum(DB.bswTerms.filter(t => t.programId === programId), t => t.amount));
function bswStudentOps({ name, nim, campus, programId }) {
  const p = byId('bswPrograms', programId); if (!name || !campus) throw new Error('Isi nama penerima dan kampus'); if (!p) throw new Error('Pilih program');
  if (nim && DB.bswStudents.some(s => s.nim === nim && s.campus.toLowerCase() === campus.toLowerCase())) throw new Error(`NIM ${nim} sudah terdaftar`);
  return [{ coll: 'bswStudents', data: { id: uid(), name, nim: nim || '', campus, programId, status: 'active' } }];
}
/* Pencairan per semester: semester pertama tanpa IPK; berikutnya IPK ≥ minimal, bila tidak → dihentikan */
function bswDisburseOps({ date, studentId, term, gpa, bank }, alloc = numberAllocator()) {
  const s = byId('bswStudents', studentId); if (!s) throw new Error('Pilih penerima'); if (s.status !== 'active') throw new Error(`Beasiswa ${s.name} sudah dihentikan`); if (!/^\d{4}\/\d{4}-[12]$/.test(term || '')) throw new Error('Semester ditulis 2026/2027-1');
  const p = byId('bswPrograms', s.programId), T = DB.bswTerms.filter(t => t.studentId === studentId); if (T.some(t => t.term === term)) throw new Error(`Semester ${term} ${s.name} sudah diproses`);
  const g = gpa === '' || gpa == null ? null : num(gpa); if (T.length && g == null) throw new Error('Isi IPK semester sebelumnya'); if (g != null && !(g >= 0 && g <= 4)) throw new Error('IPK 0–4');
  if (g != null && g < p.minGpa) return [{ coll: 'bswTerms', data: { id: uid(), date, studentId, programId: p.id, term, gpa: g, amount: 0, stopped: true } }, { coll: 'bswStudents', data: { ...s, status: 'stopped', stoppedOn: date, reason: `IPK ${_nf.format(g)} di bawah minimal ${_nf.format(p.minGpa)}` } }];
  if (!bank) throw new Error('Pilih rekening'); if (p.perTerm > bswLeft(p.id) + 0.004) throw new Error(`Dana ${p.name} hanya ${money(bswLeft(p.id))}`);
  const t = { id: uid(), date, studentId, programId: p.id, term, gpa: g, amount: p.perTerm, stopped: false };
  return [{ coll: 'journals', data: asoJ(date, `Pencairan beasiswa ${p.name} ${term} — ${s.name}`, [{ acct: asoA('bsw_fund'), debit: p.perTerm, partyId: p.donorId }, { acct: bank, credit: p.perTerm }], { bswTermId: t.id }, alloc) }, { coll: 'bswTerms', data: t }];
}
function bswGraduateOps(s, { date }) { if (s.status !== 'active') throw new Error(`Beasiswa ${s.name} sudah berakhir`); return [{ coll: 'bswStudents', data: { ...s, status: 'graduated', stoppedOn: date } }]; }
/* Laporan penggunaan dana per donatur */
function bswDonorReport(donorId, from = '0000-01-01', to = '9999-12-31') {
  const P = DB.bswPrograms.filter(p => p.donorId === donorId), ids = new Set(P.map(p => p.id)), D = DB.bswDonations.filter(d => ids.has(d.programId) && d.date >= from && d.date <= to), T = DB.bswTerms.filter(t => ids.has(t.programId) && t.date >= from && t.date <= to), S = DB.bswStudents.filter(s => ids.has(s.programId));
  return { donor: partyName('customers', donorId), programs: P.map(p => p.name), received: round2(sum(D, d => d.amount)), fee: round2(sum(D, d => d.fee)), disbursed: round2(sum(T, t => t.amount)), left: round2(sum(P, p => bswLeft(p.id))), students: { active: S.filter(s => s.status === 'active').length, stopped: S.filter(s => s.status === 'stopped').length, graduated: S.filter(s => s.status === 'graduated').length },
    rows: S.map(s => ({ name: s.name, campus: s.campus, terms: T.filter(t => t.studentId === s.id && !t.stopped).length, amount: round2(sum(T.filter(t => t.studentId === s.id), t => t.amount)), lastGpa: T.filter(t => t.studentId === s.id && t.gpa != null).slice(-1)[0]?.gpa ?? null, status: s.status })) };
}

/* ---------- Halaman ---------- */
function pageAssociation() {
  const head = pageHead('Asosiasi Profesi', '', 'Iuran tahunan anggota diterima di muka dan diakui bulanan, status keanggotaan, seminar berbayar dengan poin SKP, serta uji kompetensi dan sertifikat bermasa berlaku.') + indTabs('#/association');
  if (!indOn('aso')) return head + indGate('aso');
  const w = can('write'), c = asoCfg(), K = asoStats(), y = +todayISO().slice(0, 4), M = DB.asoMembers.slice().sort((a, b) => a.number.localeCompare(b.number)), E = DB.asoEvents.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 10), C = DB.asoCerts.slice().sort((a, b) => a.validUntil.localeCompare(b.validUntil));
  return head + `<div class="filters">${w ? `<button class="btn primary" data-aso-dues>${icon('plus', 16)} Bayar iuran</button><button class="btn" data-aso-member>Anggota</button><button class="btn" data-aso-event>Seminar</button><button class="btn" data-aso-reg>Daftar seminar</button><button class="btn" data-aso-exam>Uji kompetensi</button><button class="btn" data-aso-recog>Pengakuan iuran</button>` : ''}${can('admin') ? `<button class="btn" data-aso-cfg>${icon('gear', 16)} Iuran & sertifikasi</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Anggota</span><b>${K.members}</b><small>aktif ${K.active} · tenggang ${K.grace} · lewat ${K.lapsed}</small></div><div class="kpi"><span>Iuran diterima di muka</span><b>${money(K.unearned)}</b></div><div class="kpi"><span>Sertifikat</span><b>${K.certs.valid + K.certs.soon}</b><small>akan habis ${K.certs.soon} · kedaluwarsa ${K.certs.expired}</small></div></div>` +
    dataTable([{ h: 'Anggota', f: m => `<b>${esc(m.number)}</b> ${esc(partyName('customers', m.customerId))}<div class="muted small">${esc(c.classes[m.cls]?.[0] || m.cls)}${m.profession ? ' · ' + esc(m.profession) : ''}</div>` }, { h: 'Iuran lunas', f: m => asoPaidYears(m.id).join(', ') || '—' }, { h: `SKP ${y}`, cls: 'num', f: m => _nf.format(asoSkp(m.customerId, y + '-01-01', y + '-12-31')) }, { h: 'Status', f: m => { const s = ASO_ST[asoStatus(m)]; return `<span class="pill ${s[1]}">${s[0]}</span>`; } }], M, { empty: 'Belum ada anggota.' }) +
    (E.length ? '<h3>Seminar</h3>' + dataTable([{ h: 'Seminar', f: e => `<b>${esc(e.name)}</b><div class="muted small">${fmtDate(e.date)} · ${_nf.format(e.skp)} SKP</div>` }, { h: 'Tarif', cls: 'num', f: e => `${money(e.feeMember)}<div class="muted small">umum ${money(e.feePublic)}</div>` }, { h: 'Peserta', cls: 'num', f: e => { const R = DB.asoRegs.filter(r => r.eventId === e.id); return `${R.length} / ${e.capacity}${e.closed ? `<div class="muted small">hadir ${R.filter(r => r.attended).length}</div>` : ''}`; } }, { h: '', cls: 'right', f: e => w && !e.closed && e.date <= todayISO() ? `<button class="btn sm" data-aso-attend="${e.id}">Presensi & SKP</button>` : e.closed ? '<span class="muted small">ditutup</span>' : '' }], E) : '') +
    (C.length ? '<h3>Sertifikat kompetensi</h3>' + dataTable([{ h: 'Sertifikat', f: x => `<b>${esc(x.number)}</b> ${esc(x.scheme)}<div class="muted small">${esc(partyName('customers', byId('asoMembers', x.memberId)?.customerId))}</div>` }, { h: 'Berlaku s.d.', f: x => `${fmtDate(x.validUntil)}${x.renewals ? `<div class="muted small">diperpanjang ${x.renewals}×</div>` : ''}` }, { h: 'Status', f: x => ({ valid: '<span class="pill st-sent">Berlaku</span>', soon: '<span class="pill st-draft">Akan habis</span>', expired: '<span class="pill st-void">Kedaluwarsa</span>' })[asoCertSt(x)] }, { h: '', cls: 'right', f: x => w ? `<button class="btn sm" data-aso-renew="${x.id}">Perpanjang</button>` : '' }], C) : '') +
    `<p class="muted small">Iuran tahunan (${Object.values(c.classes).map(([l, a]) => `${l} ${money(a)}`).join(', ')}) diterima di muka dan diakui 1/12 setiap bulan. Anggota yang belum melunasi iuran tahun berjalan berstatus masa tenggang sampai bulan ke-${c.grace}, setelah itu lewat dan dikenakan tarif umum. SKP hanya diberikan kepada peserta yang hadir. Sertifikat berlaku ${c.certYears} tahun dan dapat diperpanjang 6 bulan sebelum habis dengan minimal ${c.renewSkp} SKP sejak terbit/perpanjangan terakhir.</p>`;
}
function pageScholarship() {
  const head = pageHead('Yayasan Beasiswa', '', 'Dana beasiswa terikat per program dan donatur, penerima, pencairan per semester bersyarat IPK minimal, dan laporan penggunaan dana per donatur.') + indTabs('#/scholarship');
  if (!indOn('bsw')) return head + indGate('bsw');
  const w = can('write'), c = bswCfg(), P = DB.bswPrograms, S = DB.bswStudents, donors = [...new Set(P.map(p => p.donorId))];
  return head + `<div class="filters">${w ? `<button class="btn primary" data-bsw-pay>${icon('plus', 16)} Pencairan semester</button><button class="btn" data-bsw-donate>Dana masuk</button><button class="btn" data-bsw-student>Penerima</button><button class="btn" data-bsw-program>Program</button>` : ''}${can('admin') ? `<button class="btn" data-bsw-cfg>${icon('gear', 16)} Hak pengelola</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Dana terikat</span><b>${money(acctBalance(asoA('bsw_fund')))}</b></div><div class="kpi"><span>Penerima aktif</span><b>${S.filter(s => s.status === 'active').length}</b><small>dihentikan ${S.filter(s => s.status === 'stopped').length} · lulus ${S.filter(s => s.status === 'graduated').length}</small></div><div class="kpi"><span>Tersalurkan</span><b>${money(sum(DB.bswTerms, t => t.amount))}</b></div></div>` +
    (donors.length ? '<h3>Penggunaan dana per donatur</h3>' + dataTable([{ h: 'Donatur', f: d => `<b>${esc(partyName('customers', d))}</b><div class="muted small">${P.filter(p => p.donorId === d).map(p => esc(p.name)).join(', ')}</div>` }, { h: 'Diterima', cls: 'num', f: d => { const r = bswDonorReport(d); return `${money(r.received)}<div class="muted small">hak pengelola ${money(r.fee)}</div>`; } }, { h: 'Disalurkan', cls: 'num', f: d => money(bswDonorReport(d).disbursed) }, { h: 'Sisa', cls: 'num', f: d => money(bswDonorReport(d).left) }, { h: 'Penerima', cls: 'num', f: d => { const x = bswDonorReport(d).students; return `${x.active} aktif<div class="muted small">${x.stopped} dihentikan · ${x.graduated} lulus</div>`; } }], donors) : '') +
    (S.length ? '<h3>Penerima</h3>' + dataTable([{ h: 'Penerima', f: s => `<b>${esc(s.name)}</b>${s.nim ? ` <span class="muted small">${esc(s.nim)}</span>` : ''}<div class="muted small">${esc(s.campus)} · ${esc(byId('bswPrograms', s.programId)?.name || '')}</div>` }, { h: 'Semester', cls: 'num', f: s => { const T = DB.bswTerms.filter(t => t.studentId === s.id); return `${T.filter(t => !t.stopped).length}<div class="muted small">${T.length ? 'IPK terakhir ' + (T.filter(t => t.gpa != null).length ? _nf.format(T.filter(t => t.gpa != null).slice(-1)[0].gpa) : '—') : ''}</div>`; } }, { h: 'Diterima', cls: 'num', f: s => money(sum(DB.bswTerms.filter(t => t.studentId === s.id), t => t.amount)) }, { h: 'Status', f: s => s.status === 'active' ? '<span class="pill st-sent">Aktif</span>' : s.status === 'graduated' ? '<span class="pill st-paid">Lulus</span>' : `<span class="pill st-void">Dihentikan</span><div class="muted small">${esc(s.reason || '')}</div>` }, { h: '', cls: 'right', f: s => w && s.status === 'active' ? `<button class="btn sm" data-bsw-grad="${s.id}">Lulus</button>` : '' }], S) : '') +
    `<p class="muted small">Dana dari donatur dicatat sebagai dana terikat per program setelah dipotong hak pengelola ${_nf.format(c.mgmtPct)}%. Pencairan semester pertama tanpa syarat IPK; semester berikutnya mensyaratkan IPK semester sebelumnya minimal sesuai program — bila tidak terpenuhi, beasiswa dihentikan tanpa pencairan. Pencairan tidak boleh melebihi sisa dana program.</p>`;
}
const asoModal = (title, body, run) => { const m = openModal({ title, body: `<form data-asof class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-asof]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const asoDate = (name = 'date', label = 'Tanggal') => field(label, `<input class="input" type="date" name="${name}" value="${todayISO()}">`);
const asoNum = (label, name, val = '') => field(label, `<input class="input num" type="number" step="any" name="${name}" value="${val}">`);
const asoBanks = () => DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
const asoBank = (label = 'Rekening') => field(label, `<select class="input" name="bank">${options(asoBanks(), asoBanks()[0]?.id, { label: acctLabel })}</select>`);
const asoCust = (label = 'Pelanggan *') => field(label, `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih' })}</select>`);
const asoMemSel = () => field('Anggota *', `<select class="input" name="memberId">${options(DB.asoMembers, '', { label: m => `${m.number} ${partyName('customers', m.customerId)}` })}</select>`);
CLICK_EXT.push(
  ['[data-aso-member]', (x, e, { W }) => W(() => { const c = asoCfg(); asoModal('Anggota baru', `${asoDate()}${asoCust('Kontak anggota *')}${field('Kelas *', `<select class="input" name="cls">${Object.entries(c.classes).map(([k, [l, a]]) => `<option value="${k}">${l} — ${money(a)}/tahun</option>`).join('')}</select>`)}${field('Profesi/keahlian', '<input class="input" name="prof">')}`, f => [asoMemberOps({ date: f.date.value, customerId: f.customerId.value, cls: f.cls.value, profession: f.prof.value.trim() }), 'Asosiasi', 'Anggota didaftarkan']); })],
  ['[data-aso-dues]', (x, e, { W }) => W(() => { if (!DB.asoMembers.length) return toast('Belum ada anggota', 'err'); asoModal('Pembayaran iuran tahunan', `${asoDate()}${asoMemSel()}${asoNum('Tahun iuran *', 'year', todayISO().slice(0, 4))}${asoBank()}`, f => [asoDuesOps({ date: f.date.value, memberId: f.memberId.value, year: f.year.value, bank: f.bank.value }), 'Asosiasi', 'Iuran dicatat', f.date.value]); })],
  ['[data-aso-recog]', (x, e, { W }) => W(() => asoModal('Pengakuan iuran bulanan', field('Bulan', `<input class="input" type="month" name="month" value="${todayISO().slice(0, 7)}">`), f => [asoRecogOps(f.month.value), 'Asosiasi', 'Pengakuan iuran dicatat', monthEnd(f.month.value + '-01')]))],
  ['[data-aso-event]', (x, e, { W }) => W(() => asoModal('Seminar / PKB', `${field('Nama *', '<input class="input" name="name">')}${asoDate()}${asoNum('Tarif anggota', 'fm', 0)}${asoNum('Tarif umum', 'fp', 0)}${asoNum('Poin SKP', 'skp', 0)}${asoNum('Kuota peserta *', 'cap', 100)}`, f => [asoEventOps({ name: f.name.value.trim(), date: f.date.value, feeMember: f.fm.value, feePublic: f.fp.value, skp: f.skp.value, capacity: f.cap.value }), 'Asosiasi', 'Seminar dibuat']))],
  ['[data-aso-reg]', (x, e, { W }) => W(() => { const E = DB.asoEvents.filter(e => !e.closed); if (!E.length) return toast('Belum ada seminar terbuka', 'err'); asoModal('Pendaftaran seminar', `${asoDate()}${field('Seminar *', `<select class="input" name="eventId">${options(E, '', { label: e => `${e.name} — ${fmtDate(e.date)}` })}</select>`)}${asoCust('Peserta *')}`, f => [asoRegOps({ date: f.date.value, eventId: f.eventId.value, customerId: f.customerId.value }), 'Asosiasi', 'Peserta didaftarkan', f.date.value]); })],
  ['[data-aso-attend]', (x, e, { W }) => W(() => { const ev = byId('asoEvents', x.dataset.asoAttend), R = DB.asoRegs.filter(r => r.eventId === ev.id); asoModal(`Presensi ${ev.name}`, `<div class="span3"><table class="table"><tr><th>Peserta</th><th>Hadir</th></tr>${R.map(r => `<tr><td>${esc(partyName('customers', r.customerId))}${r.member ? ' <span class="muted small">anggota</span>' : ''}</td><td><input type="checkbox" name="a_${r.id}" checked></td></tr>`).join('')}</table><p class="small">Peserta hadir memperoleh ${_nf.format(ev.skp)} SKP. Presensi hanya dapat ditutup sekali.</p></div>`,
    f => [asoAttendOps(ev.id, R.filter(r => f['a_' + r.id].checked).map(r => r.id)), 'Asosiasi', 'Presensi ditutup']); })],
  ['[data-aso-exam]', (x, e, { W }) => W(() => { if (!DB.asoMembers.length) return toast('Belum ada anggota', 'err'); asoModal('Uji kompetensi', `${asoDate()}${asoMemSel()}${field('Skema kompetensi *', '<input class="input" name="scheme">')}${asoNum('Biaya uji', 'fee', 0)}${field('Hasil', '<select class="input" name="passed"><option value="1">Kompeten — terbitkan sertifikat</option><option value="">Belum kompeten</option></select>')}`,
    f => [asoExamOps({ date: f.date.value, memberId: f.memberId.value, scheme: f.scheme.value.trim(), fee: f.fee.value, passed: !!f.passed.value }), 'Asosiasi', f.passed.value ? 'Sertifikat diterbitkan' : 'Hasil uji dicatat', f.date.value]); })],
  ['[data-aso-renew]', (x, e, { W }) => W(() => { const c = byId('asoCerts', x.dataset.asoRenew), m = byId('asoMembers', c.memberId); asoModal(`Perpanjang ${c.number}`, `${asoDate()}<p class="small span3">Berlaku s.d. ${fmtDate(c.validUntil)}. SKP sejak ${fmtDate(c.renewedOn || c.issued)}: ${_nf.format(asoSkp(m.customerId, c.renewedOn || c.issued))} (syarat ${asoCfg().renewSkp}). Biaya ${money(asoCfg().renewFee)}.</p>`, f => [asoRenewOps(c, { date: f.date.value }), 'Asosiasi', 'Sertifikat diperpanjang', f.date.value]); })],
  ['[data-aso-cfg]', (x, e, { A }) => A(() => { const c = asoCfg(); asoModal('Iuran & sertifikasi', `${Object.entries(c.classes).map(([k, [l, a]]) => asoNum(l + ' / tahun', 'c_' + k, a)).join('')}${asoNum('Masa tenggang (bulan)', 'grace', c.grace)}${asoNum('Masa berlaku sertifikat (tahun)', 'yrs', c.certYears)}${asoNum('SKP syarat perpanjangan', 'skp', c.renewSkp)}${asoNum('Biaya perpanjangan', 'rf', c.renewFee)}`,
    f => { saveCompany({ ...DB.company, aso: { classes: Object.fromEntries(Object.entries(c.classes).map(([k, [l]]) => [k, [l, num(f['c_' + k].value)]])), grace: num(f.grace.value), certYears: num(f.yrs.value), renewSkp: num(f.skp.value), renewFee: num(f.rf.value) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
  ['[data-bsw-program]', (x, e, { W }) => W(() => asoModal('Program beasiswa', `${field('Nama program *', '<input class="input" name="name">')}${asoCust('Donatur *')}${asoNum('IPK minimal *', 'gpa', 3)}${asoNum('Nilai per semester *', 'per')}`, f => [bswProgramOps({ name: f.name.value.trim(), donorId: f.customerId.value, minGpa: f.gpa.value, perTerm: f.per.value }), 'Beasiswa', 'Program dibuat']))],
  ['[data-bsw-donate]', (x, e, { W }) => W(() => { if (!DB.bswPrograms.length) return toast('Buat program beasiswa terlebih dahulu', 'err'); asoModal('Dana beasiswa masuk', `${asoDate()}${field('Program *', `<select class="input" name="programId">${options(DB.bswPrograms, '', { label: p => `${p.name} — ${partyName('customers', p.donorId)}` })}</select>`)}${asoNum('Nilai *', 'amount')}${asoBank()}`, f => [bswDonateOps({ date: f.date.value, programId: f.programId.value, amount: f.amount.value, bank: f.bank.value }), 'Beasiswa', 'Dana dicatat', f.date.value]); })],
  ['[data-bsw-student]', (x, e, { W }) => W(() => { if (!DB.bswPrograms.length) return toast('Buat program beasiswa terlebih dahulu', 'err'); asoModal('Penerima beasiswa', `${field('Nama *', '<input class="input" name="name">')}${field('NIM', '<input class="input" name="nim">')}${field('Kampus *', '<input class="input" name="campus">')}${field('Program *', `<select class="input" name="programId">${options(DB.bswPrograms, '', { label: p => p.name })}</select>`)}`, f => [bswStudentOps({ name: f.name.value.trim(), nim: f.nim.value.trim(), campus: f.campus.value.trim(), programId: f.programId.value }), 'Beasiswa', 'Penerima ditambahkan']); })],
  ['[data-bsw-pay]', (x, e, { W }) => W(() => { const S = DB.bswStudents.filter(s => s.status === 'active'); if (!S.length) return toast('Belum ada penerima aktif', 'err'); const y = +todayISO().slice(0, 4), mo = +todayISO().slice(5, 7), def = mo >= 8 ? `${y}/${y + 1}-1` : `${y - 1}/${y}-2`;
    asoModal('Pencairan semester', `${asoDate()}${field('Penerima *', `<select class="input" name="studentId">${options(S, '', { label: s => `${s.name} — ${byId('bswPrograms', s.programId)?.name}` })}</select>`)}${field('Semester *', `<input class="input" name="term" value="${def}">`)}${asoNum('IPK semester lalu (kosongkan untuk semester pertama)', 'gpa')}${asoBank()}`,
      f => { const ops = bswDisburseOps({ date: f.date.value, studentId: f.studentId.value, term: f.term.value.trim(), gpa: f.gpa.value, bank: f.bank.value }); return [ops, 'Beasiswa', ops.some(o => o.data.stopped) ? 'IPK di bawah syarat — beasiswa dihentikan' : 'Pencairan dicatat', f.date.value]; }); })],
  ['[data-bsw-grad]', (x, e, { W }) => W(() => { const s = byId('bswStudents', x.dataset.bswGrad); asoModal(`Lulus — ${s.name}`, asoDate(), f => [bswGraduateOps(s, { date: f.date.value }), 'Beasiswa', 'Penerima lulus']); })],
  ['[data-bsw-cfg]', (x, e, { A }) => A(() => asoModal('Hak pengelola dana', asoNum('Persentase dari dana masuk', 'pct', bswCfg().mgmtPct), f => { saveCompany({ ...DB.company, bsw: { mgmtPct: num(f.pct.value) } }).then(refresh); return [[], '', 'Disimpan']; }))],
);
