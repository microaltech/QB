'use strict';
/* =========================================================
   SDM lanjutan — Batch AB
   - Kalkulator pesangon (PP 35/2021): UP, UPMK, UPH per alasan PHK; PPh 21 final pesangon (PP 68/2009); jurnal
   - Estimasi liabilitas imbalan kerja (sederhana, bukan valuasi aktuaria PSAK 24)
   - Rekonsiliasi PPh 21 tahunan per karyawan: TER Jan–Nov vs Pasal 17 setahun, koreksi Desember/masa terakhir, ekualisasi bulanan
   Aturan pesangon & pajak wajib diverifikasi dengan konsultan/peraturan perusahaan.
   ========================================================= */
SYS_ACCOUNTS.push(
  ['a2800', '2-2800', 'Liabilitas Imbalan Kerja', 'ltl', 'emp_benefit'],
  ['a6980', '6-6980', 'Beban Pesangon & Imbalan Kerja', 'expense', 'sev_exp'],
);
/* Pengali per alasan PHK: [label, × UP, × UPMK, uang pisah?] — PP 35/2021 */
const SEV_REASONS = {
  efisiensi_rugi: ['Efisiensi karena perusahaan merugi', 0.5, 1],
  efisiensi: ['Efisiensi untuk mencegah kerugian', 1, 1],
  merger: ['Penggabungan/peleburan/pemisahan perusahaan', 1, 1],
  ambil_alih: ['Pengambilalihan, pekerja tidak bersedia (syarat berubah)', 0.5, 1],
  tutup_rugi: ['Perusahaan tutup karena rugi 2 tahun berturut-turut', 0.5, 1],
  tutup: ['Perusahaan tutup bukan karena rugi', 1, 1],
  force_tutup: ['Keadaan memaksa, perusahaan tutup', 0.5, 1],
  force: ['Keadaan memaksa, perusahaan tidak tutup', 0.75, 1],
  pkpu_rugi: ['PKPU karena perusahaan rugi', 0.5, 1],
  pkpu: ['PKPU bukan karena rugi', 1, 1],
  pailit: ['Perusahaan pailit', 0.5, 1],
  pengusaha: ['Permohonan pekerja karena pengusaha melanggar', 1, 1],
  pelanggaran: ['Pelanggaran PK/PP/PKB setelah surat peringatan', 0.5, 1],
  pelanggaran_mendesak: ['Pelanggaran bersifat mendesak', 0, 0, true],
  resign: ['Mengundurkan diri atas kemauan sendiri', 0, 0, true],
  mangkir: ['Mangkir 5 hari kerja (dianggap mengundurkan diri)', 0, 0, true],
  ditahan: ['Ditahan pihak berwajib', 0, 1],
  sakit: ['Sakit berkepanjangan/cacat > 12 bulan', 2, 1],
  pensiun: ['Memasuki usia pensiun', 1.75, 1],
  meninggal: ['Meninggal dunia', 2, 1],
};
const sevNo = () => 'PHK-' + (1001 + DB.severances.reduce((m, r) => Math.max(m, +(String(r.number || '').match(/(\d+)$/) || [0, 0])[1] - 1000), 0));
/* Masa kerja dalam tahun & bulan penuh */
function serviceLength(from, to) {
  if (!from || !to || to < from) return { years: 0, months: 0, total: 0 };
  const a = parseISO(from), b = parseISO(to);
  let m = (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth()); if (b.getDate() < a.getDate()) m--;
  m = Math.max(0, m); return { years: Math.floor(m / 12), months: m % 12, total: m };
}
const upMonths = y => Math.min(9, y + 1); // < 1 th = 1 bln … ≥ 8 th = 9 bln
const upmkMonths = y => y < 3 ? 0 : y >= 24 ? 10 : Math.floor(y / 3) + 1; // 3–<6 = 2 … 21–<24 = 8, ≥ 24 = 10
const dailyDivisor = () => (typeof hrCfg === 'function' ? hrCfg().workDays.length : 5) >= 6 ? 25 : 21;
/* PPh 21 final atas pesangon (PP 68/2009), progresif atas jumlah bruto */
function sevTax(gross) {
  const br = [[50000000, 0], [100000000, 5], [500000000, 15], [Infinity, 25]];
  let t = 0, prev = 0; for (const [cap, r] of br) { if (gross <= prev) break; t += (Math.min(gross, cap) - prev) * r / 100; prev = cap; }
  return Math.floor(t);
}
function sevCalc(emp, { date, reason, wage, leaveDays = 0, travel = 0, separation = 0, other = 0, upMult, upmkMult }) {
  const R = SEV_REASONS[reason] || SEV_REASONS.efisiensi, s = serviceLength(emp.joinDate, date);
  const w = round2(num(wage)), um = upMult ?? R[1], km = upmkMult ?? R[2];
  const up = rp0(upMonths(s.years) * w * um), upmk = rp0(upmkMonths(s.years) * w * km);
  const uph = rp0(num(leaveDays) * w / dailyDivisor()) + rp0(travel);
  const sep = R[3] ? rp0(separation) : 0;
  const taxable = up + upmk + sep, tax = sevTax(taxable);
  const total = round2(up + upmk + uph + sep + rp0(other));
  return { s, wage: w, upM: upMonths(s.years), upmkM: upmkMonths(s.years), upMult: um, upmkMult: km, up, upmk, uph, leaveDays: num(leaveDays), travel: rp0(travel), sep, other: rp0(other), taxable, tax, total, net: round2(total - tax) };
}
function sevOps(emp, c, { date, reason, payAcct, useLiab = true, note = '' }, alloc = numberAllocator()) {
  const L = sysAcct('emp_benefit').id, E = sysAcct('sev_exp').id, liabBal = useLiab ? Math.max(0, balancesMap(null, date)[L] || 0) : 0;
  const fromLiab = round2(Math.min(liabBal, c.total)), id = uid();
  const j = { id: uid(), number: alloc('journal'), date, memo: `Pesangon ${emp.name} — ${SEV_REASONS[reason]?.[0] || ''}`, severanceId: id,
    lines: [...(fromLiab ? [{ acct: L, debit: fromLiab, credit: 0, desc: 'Pemakaian liabilitas imbalan kerja' }] : []), ...(c.total - fromLiab > 0 ? [{ acct: E, debit: round2(c.total - fromLiab), credit: 0, desc: 'UP, UPMK, UPH' }] : []),
      ...(c.tax ? [{ acct: sysAcct('pph21').id, debit: 0, credit: c.tax, desc: 'PPh 21 final pesangon' }] : []), { acct: payAcct, debit: 0, credit: c.net, desc: 'Dibayar ke ' + emp.name }] };
  const rec = { id, number: sevNo(), employeeId: emp.id, date, reason, note, ...c, payAcct, journalId: j.id, created: new Date().toISOString() };
  return [{ coll: 'journals', data: j }, { coll: 'severances', data: rec }, { coll: 'employees', data: { ...emp, active: false, endDate: date, endReason: reason } }];
}
/* Estimasi liabilitas sederhana: pesangon seandainya semua karyawan aktif berhenti per tanggal (alasan pilihan) */
function sevEstimate(asOf, reason = 'pensiun') {
  const rows = DB.employees.filter(e => e.active !== false && e.joinDate && e.joinDate <= asOf).map(e => ({ e, c: sevCalc(e, { date: asOf, reason, wage: num(e.base) + num(e.allowance) }) }));
  return { rows, total: round2(sum(rows, r => r.c.up + r.c.upmk)) };
}

/* ---------- Rekonsiliasi PPh 21 tahunan ---------- */
function pph21Recon(year, asOf = todayISO()) {
  const y = String(year), emps = DB.employees.filter(e => DB.payruns.some(r => String(r.period).startsWith(y) && (r.lines || []).some(l => l.employeeId === e.id)));
  const corr = new Map();
  for (const j of DB.journals) if (j.pph21Recon && String(j.pph21Recon.year) === y) corr.set(j.pph21Recon.empId, round2((corr.get(j.pph21Recon.empId) || 0) + num(j.pph21Recon.amount)));
  return emps.map(e => {
    const d = a1Data(e.id, y), lines = DB.payruns.filter(r => String(r.period).startsWith(y)).flatMap(r => (r.lines || []).filter(l => l.employeeId === e.id).map(l => ({ ...l, period: r.period }))).sort((a, b) => a.period.localeCompare(b.period));
    const last = lines.at(-1), final = !!last?.annual, left = !!(e.endDate && e.endDate.startsWith(y)) || (e.active === false && last && last.period < y + '-12');
    const yearOver = y + '-12-31' < asOf || final;
    let status, proj = null;
    if (e.noTax) status = 'notax';
    else if (final) status = 'final';
    else if (left || yearOver) status = 'missing';
    else {
      // proyeksi: sisa bulan diasumsikan sama dengan bulan terakhir
      const rem = 12 - +last.period.slice(5), bruto = d.bruto + num(last.bruto) * rem, iuran = d.iuran + (num(last.jhtE) + num(last.jpE)) * rem;
      const neto = bruto - Math.min(bruto * 0.05, 6000000) - iuran, pkp = Math.max(0, Math.floor((neto - d.ptkp) / 1000) * 1000), tax = pasal17(pkp);
      const terRest = (rem - 1) * Math.floor(num(last.bruto) * terRate(e.ptkp, num(last.bruto)) / 100);
      proj = { bruto: round2(bruto), tax, dec: Math.round(tax - d.dipotong - terRest) };
      status = 'running';
    }
    const diff = round2(d.terutang - d.dipotong), booked = corr.get(e.id) || 0, open = status === 'missing' ? round2(diff - booked) : status === 'final' ? round2(diff - booked) : 0;
    return { e, d, months: lines.length, status, proj, diff, booked, open: Math.abs(open) < 1 ? 0 : open, left };
  });
}
/* Koreksi: kurang potong → ditagih ke karyawan (piutang) atau ditanggung perusahaan (beban); lebih potong → dikembalikan ke karyawan */
function pph21CorrOp(r, { date, mode = 'company', acct }, alloc = numberAllocator()) {
  const amt = r.open, P = sysAcct('pph21').id; if (!amt) return null;
  const lines = amt > 0 ? [{ acct, debit: amt, credit: 0, desc: mode === 'company' ? 'PPh 21 kurang potong ditanggung perusahaan (nondeductible)' : 'PPh 21 kurang potong ditagih ke karyawan' }, { acct: P, debit: 0, credit: amt }]
    : [{ acct: P, debit: -amt, credit: 0 }, { acct, debit: 0, credit: -amt, desc: 'PPh 21 lebih potong dikembalikan ke karyawan' }];
  return { coll: 'journals', data: { id: uid(), number: alloc('journal'), date, memo: `Koreksi PPh 21 ${r.d.year} — ${r.e.name}`, pph21Recon: { year: String(r.d.year), empId: r.e.id, amount: amt }, lines: lines.map(l => ({ ...l, ...(acct === l.acct ? { employeeId: r.e.id } : {}) })) } };
}
/* Ekualisasi bulanan: PPh 21 menurut penggajian/pesangon vs dicatat di akun Utang PPh 21 vs disetor */
function pph21Equalize(year) {
  const y = String(year), P = sysAcct('pph21').id, rows = [];
  for (let m = 1; m <= 12; m++) {
    const M = `${y}-${String(m).padStart(2, '0')}`;
    const pl = DB.payruns.filter(r => r.period === M).flatMap(r => r.lines || []), payroll = round2(sum(pl, l => num(l.pph21))), refund = round2(-sum(pl, l => Math.min(0, num(l.pph21))));
    const sev = round2(sum(DB.severances.filter(s => s.date.startsWith(M)), s => num(s.tax)));
    const L = ledger().filter(p => p.acct === P && p.date.startsWith(M)), cr = round2(sum(L, p => p.cr)), dr = round2(sum(L, p => p.dr));
    rows.push({ M, payroll, sev, cr, dr, refund, diff: round2(cr - payroll - refund - sev) }); // PPh 21 negatif (lebih potong Desember) diposting sebagai debit
  }
  return rows;
}

function pageSeverance(params) {
  const v = params.v || 'list', w = can('write'), T = todayISO();
  const seg = `<nav class="seg">${[['list', 'Riwayat PHK'], ['est', 'Estimasi liabilitas']].map(([k, l]) => `<a href="#/severance?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  const liab = balancesMap(null, T)[sysAcct('emp_benefit')?.id] || 0;
  const head = pageHead('Pesangon (PHK)', w ? `<button class="btn primary" data-sev-new>${icon('plus', 16)} Hitung pesangon</button>` : '', 'Uang pesangon (UP), uang penghargaan masa kerja (UPMK), dan uang penggantian hak (UPH) sesuai PP 35/2021, lengkap dengan PPh 21 final dan jurnal pembayaran.') + tabs(PAY_TABS, '#/severance') + seg +
    `<div class="kpis row"><div class="kpi"><span>Karyawan aktif</span><b>${DB.employees.filter(e => e.active !== false).length}</b></div><div class="kpi"><span>PHK tahun ini</span><b>${DB.severances.filter(s => s.date.startsWith(T.slice(0, 4))).length}</b></div>
     <div class="kpi"><span>Pesangon dibayar tahun ini</span><b>${money(sum(DB.severances.filter(s => s.date.startsWith(T.slice(0, 4))), s => s.total))}</b></div><div class="kpi"><span>Liabilitas imbalan kerja</span><b>${money(liab)}</b></div></div>`;
  if (v === 'est') {
    const reason = params.r || 'pensiun', E = sevEstimate(T, reason), diff = round2(E.total - liab);
    return head + `<form class="actions" data-sev-est><label class="small">Skenario <select class="input" name="r">${Object.entries(SEV_REASONS).filter(([, r]) => r[1] || r[2]).map(([k, r]) => `<option value="${k}" ${k === reason ? 'selected' : ''}>${r[0]}</option>`).join('')}</select></label>
      ${w && Math.abs(diff) >= 1 ? `<button class="btn sm primary" type="button" data-sev-adj="${reason}">Sesuaikan liabilitas ${diff > 0 ? '+' : '−'}${money(Math.abs(diff))}</button>` : ''}</form>
      <p class="muted small">Estimasi sederhana (UP + UPMK seandainya semua karyawan aktif berhenti hari ini). Untuk laporan keuangan berbasis SAK/PSAK 24, gunakan valuasi aktuaria; untuk SAK EMKM, liabilitas imbalan kerja umumnya diakui saat terutang.</p>` + dataTable([
      { h: 'Karyawan', f: r => `<b>${esc(r.e.name)}</b><div class="muted small">masuk ${fmtDate(r.e.joinDate)}</div>` }, { h: 'Masa kerja', f: r => `${r.c.s.years} th ${r.c.s.months} bln` },
      { h: 'Upah', cls: 'num', f: r => money(r.c.wage) }, { h: 'UP', cls: 'num', f: r => `${money(r.c.up)}<div class="muted small">${r.c.upM} × ${_nf.format(r.c.upMult)}</div>` },
      { h: 'UPMK', cls: 'num', f: r => `${money(r.c.upmk)}<div class="muted small">${r.c.upmkM} × ${_nf.format(r.c.upmkMult)}</div>` }, { h: 'Total', cls: 'num', f: r => `<b>${money(r.c.up + r.c.upmk)}</b>` },
    ], E.rows, { empty: 'Belum ada karyawan aktif dengan tanggal masuk.', foot: E.rows.length ? `<tr><td colspan="5"><b>Total</b></td><td class="num"><b>${money(E.total)}</b></td></tr>` : '' });
  }
  return head + dataTable([
    { h: 'No.', f: s => `<b>${esc(s.number)}</b><div class="muted small">${fmtDate(s.date)}</div>` }, { h: 'Karyawan', f: s => esc(employeeName(s.employeeId)) }, { h: 'Alasan', f: s => esc(SEV_REASONS[s.reason]?.[0] || s.reason) },
    { h: 'Masa kerja', f: s => `${s.s.years} th ${s.s.months} bln` }, { h: 'UP + UPMK', cls: 'num', f: s => money(s.up + s.upmk) }, { h: 'UPH', cls: 'num', f: s => money(s.uph) }, { h: 'Uang pisah', cls: 'num', f: s => s.sep ? money(s.sep) : '' },
    { h: 'PPh 21 final', cls: 'num', f: s => money(s.tax) }, { h: 'Dibayar', cls: 'num', f: s => `<b>${money(s.net)}</b>` }, { h: '', cls: 'right', f: s => `<button class="btn sm link" data-sev-print="${s.id}">Rincian</button>` },
  ], DB.severances.slice().sort((a, b) => b.date.localeCompare(a.date)), { empty: 'Belum ada PHK tercatat.' });
}
function openSeverance() {
  const emps = DB.employees.filter(e => e.active !== false);
  if (!emps.length) return toast('Tidak ada karyawan aktif', 'err');
  const m = openModal({ title: 'Hitung pesangon (PP 35/2021)', size: 'lg', body: `<form data-sv-f class="grid g2">
    ${field('Karyawan *', `<select class="input" name="emp">${options(emps, '', { blank: 'Pilih karyawan' })}</select>`)}${field('Tanggal berakhir hubungan kerja', `<input class="input" type="date" name="date" value="${todayISO()}">`)}
    ${field('Alasan PHK', `<select class="input" name="reason">${Object.entries(SEV_REASONS).map(([k, r]) => `<option value="${k}" ${k === 'efisiensi' ? 'selected' : ''}>${r[0]}</option>`).join('')}</select>`, 'span2')}
    ${field('Upah sebulan (gaji pokok + tunjangan tetap)', `<input class="input num" type="number" name="wage">`)}${field('Sisa cuti tahunan belum diambil (hari)', `<input class="input num" type="number" step="any" name="leave">`)}
    ${field('Pengali UP', `<input class="input num" type="number" step="any" name="upMult">`)}${field('Pengali UPMK', `<input class="input num" type="number" step="any" name="upmkMult">`)}
    ${field('Biaya pulang ke tempat diterima kerja', `<input class="input num" type="number" name="travel">`)}${field('Uang pisah (sesuai PK/PP/PKB)', `<input class="input num" type="number" name="sep">`)}
    ${field('Komponen lain (mis. sisa gaji)', `<input class="input num" type="number" name="other">`)}${field('Dibayar dari', acctSel('payAcct', firstBank(), a => ['bank', 'ocl'].includes(a.type)))}
    <label class="chk span2"><input type="checkbox" name="useLiab" checked> Bebankan lebih dulu ke Liabilitas Imbalan Kerja (bila ada saldo)</label>
    ${field('Catatan', `<input class="input" name="note">`, 'span2')}<div class="span2" data-sv-out></div></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Catat PHK &amp; bayar</button>' });
  const f = $('[data-sv-f]', m.el);
  const calc = () => { const e = byId('employees', f.emp.value); if (!e) return null; return { e, c: sevCalc(e, { date: f.date.value, reason: f.reason.value, wage: num(f.wage.value), leaveDays: num(f.leave.value), travel: num(f.travel.value), separation: num(f.sep.value), other: num(f.other.value), upMult: f.upMult.value === '' ? undefined : num(f.upMult.value), upmkMult: f.upmkMult.value === '' ? undefined : num(f.upmkMult.value) }) }; };
  const draw = ev => {
    const e = byId('employees', f.emp.value), R = SEV_REASONS[f.reason.value];
    if (ev?.target?.name === 'emp' && e) { f.wage.value = num(e.base) + num(e.allowance); const yr = f.date.value.slice(0, 4); if (typeof leaveUsedDays === 'function') f.leave.value = Math.max(0, leaveQuota(e) - leaveUsedDays(e.id, yr)); }
    if (ev?.target?.name === 'reason' || ev?.target?.name === 'emp') { f.upMult.value = R[1]; f.upmkMult.value = R[2]; }
    f.sep.disabled = !R[3]; const x = calc();
    $('[data-sv-out]', m.el).innerHTML = !x ? '' : !x.e.joinDate ? '<p class="neg">Isi tanggal masuk karyawan terlebih dahulu.</p>' : `<table class="table compact"><tbody>
      <tr><td>Masa kerja</td><td class="num">${x.c.s.years} tahun ${x.c.s.months} bulan</td></tr>
      <tr><td>Uang pesangon (UP): ${x.c.upM} bulan upah × ${_nf.format(x.c.upMult)}</td><td class="num">${money(x.c.up)}</td></tr>
      <tr><td>Uang penghargaan masa kerja (UPMK): ${x.c.upmkM} bulan upah × ${_nf.format(x.c.upmkMult)}</td><td class="num">${money(x.c.upmk)}</td></tr>
      <tr><td>Uang penggantian hak (UPH): ${_nf.format(x.c.leaveDays)} hari cuti × upah/${dailyDivisor()} + biaya pulang</td><td class="num">${money(x.c.uph)}</td></tr>
      ${x.c.sep ? `<tr><td>Uang pisah</td><td class="num">${money(x.c.sep)}</td></tr>` : ''}${x.c.other ? `<tr><td>Komponen lain</td><td class="num">${money(x.c.other)}</td></tr>` : ''}
      <tr><td><b>Total bruto</b></td><td class="num"><b>${money(x.c.total)}</b></td></tr>
      <tr><td>PPh 21 final pesangon atas ${money(x.c.taxable)} (0% s.d. 50 jt, 5% s.d. 100 jt, 15% s.d. 500 jt, 25% di atasnya)</td><td class="num">−${money(x.c.tax)}</td></tr>
      <tr><td><b>Diterima karyawan</b></td><td class="num"><b>${money(x.c.net)}</b></td></tr></tbody></table>
      <p class="muted small">UPH (cuti, biaya pulang) dan komponen lain merupakan penghasilan tidak final — perhitungkan pada PPh 21 masa terakhir di penggajian. Pastikan alasan & pengali sesuai perjanjian bersama/putusan PHI.</p>`;
  };
  f.addEventListener('input', draw); f.addEventListener('change', draw); draw();
  $('[data-ok]', m.el).onclick = async () => {
    const x = calc(); if (!x || !x.e.joinDate) return toast('Pilih karyawan dengan tanggal masuk', 'err');
    if (!(x.c.wage > 0) && x.c.total <= 0) return toast('Isi upah', 'err');
    if (!await closeGuard([f.date.value])) return;
    if (!await confirmDialog(`Catat PHK ${esc(x.e.name)} dan pembayaran ${money(x.c.net)}? Karyawan akan dinonaktifkan.`, { okText: 'Catat' })) return;
    try { await commitBatch(sevOps(x.e, x.c, { date: f.date.value, reason: f.reason.value, payAcct: f.payAcct.value, useLiab: f.useLiab.checked, note: f.note.value.trim() }), 'Pesangon ' + x.e.name); toast('Pesangon dicatat'); m.close(); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  };
}
function sevPrint(id) {
  const s = byId('severances', id); if (!s) return;
  const e = byId('employees', s.employeeId) || {}, C = DB.company;
  openModal({ title: 'Rincian pesangon ' + esc(s.number), size: 'md', cls: 'printable', body: `<div class="don-rcpt"><h2>${esc(C.name || '')}</h2><h3>PERHITUNGAN HAK AKHIR HUBUNGAN KERJA</h3>
    <table class="mini"><tr><td>Nama</td><td><b>${esc(e.name || '')}</b></td></tr><tr><td>NIK / NPWP</td><td>${esc(e.nik || '')} / ${esc(e.npwp || '—')}</td></tr><tr><td>Jabatan</td><td>${esc(e.position || '')}</td></tr>
    <tr><td>Masa kerja</td><td>${fmtDate(e.joinDate)} – ${fmtDate(s.date)} (${s.s.years} th ${s.s.months} bln)</td></tr><tr><td>Alasan</td><td>${esc(SEV_REASONS[s.reason]?.[0] || '')}</td></tr><tr><td>Upah sebulan</td><td>${money(s.wage)}</td></tr>
    <tr><td>UP (${s.upM} × ${_nf.format(s.upMult)})</td><td>${money(s.up)}</td></tr><tr><td>UPMK (${s.upmkM} × ${_nf.format(s.upmkMult)})</td><td>${money(s.upmk)}</td></tr><tr><td>UPH</td><td>${money(s.uph)}</td></tr>
    ${s.sep ? `<tr><td>Uang pisah</td><td>${money(s.sep)}</td></tr>` : ''}${s.other ? `<tr><td>Lain-lain</td><td>${money(s.other)}</td></tr>` : ''}<tr><td><b>Jumlah bruto</b></td><td><b>${money(s.total)}</b></td></tr>
    <tr><td>PPh 21 final</td><td>(${money(s.tax)})</td></tr><tr><td><b>Diterima</b></td><td><b>${money(s.net)}</b></td></tr></table>${s.note ? `<p>${esc(s.note)}</p>` : ''}
    <div class="row-between" style="margin-top:40px"><span>Perusahaan,<br><br><br>(________________)</span><span>Karyawan,<br><br><br>(${esc(e.name || '')})</span></div></div>`,
    footer: `<button class="btn" data-close>Tutup</button><button class="btn primary" onclick="window.print()">${icon('print', 16)} Cetak</button>` });
}

function pagePph21Recon(params) {
  const y = params.y || String(new Date().getFullYear() - (todayISO().slice(5, 7) < '03' ? 1 : 0)), w = can('write');
  const R = pph21Recon(y), EQ = pph21Equalize(y), ST = { final: ['Sudah dihitung Pasal 17', 'st-paid'], running: ['Tahun berjalan', 'st-open'], missing: ['Masa terakhir belum dihitung', 'st-overdue'], notax: ['Tidak dipotong', 'st-closed'] };
  const years = [...new Set(DB.payruns.map(r => String(r.period).slice(0, 4)))].sort().reverse(); if (!years.includes(y)) years.unshift(y);
  return pageHead('Rekonsiliasi PPh 21 Tahunan', `<button class="btn" data-p21-xlsx="${y}">${icon('download', 16)} Excel</button>`, 'Bandingkan PPh 21 yang dipotong (TER Januari–November) dengan PPh 21 terutang setahun (Pasal 17) per karyawan, temukan kurang/lebih potong, dan cocokkan dengan akun Utang PPh 21.') + tabs(PAY_TABS, '#/pph21-recon') +
    `<nav class="seg">${years.map(x => `<a href="#/pph21-recon?y=${x}" class="${x === y ? 'active' : ''}">${x}</a>`).join('')}</nav>
    <div class="kpis row"><div class="kpi"><span>Karyawan</span><b>${R.length}</b></div><div class="kpi"><span>PPh 21 terutang setahun</span><b>${money(sum(R, r => r.d.terutang))}</b></div><div class="kpi"><span>Sudah dipotong</span><b>${money(sum(R, r => r.d.dipotong))}</b></div>
    <div class="kpi ${R.some(r => r.open) ? 'warn' : ''}"><span>Perlu koreksi</span><b>${R.filter(r => r.open).length}</b><small>${money(sum(R, r => r.open))}</small></div></div>` + dataTable([
      { h: 'Karyawan', f: r => `<b>${esc(r.e.name)}</b><div class="muted small">${esc(r.e.ptkp || 'TK/0')} · ${r.months} bln${r.left ? ' · berhenti ' + (r.e.endDate ? fmtDate(r.e.endDate) : '') : ''}</div>` },
      { h: 'Bruto', cls: 'num', f: r => money(r.d.bruto) }, { h: 'Neto', cls: 'num', f: r => money(r.d.neto) }, { h: 'PKP', cls: 'num', f: r => money(r.d.pkp) },
      { h: 'Terutang (Ps. 17)', cls: 'num', f: r => money(r.d.terutang) }, { h: 'Dipotong', cls: 'num', f: r => money(r.d.dipotong) },
      { h: 'Selisih', cls: 'num', f: r => r.status === 'running' ? `<span class="muted">perkiraan PPh 21 Desember</span><br><b>${money(r.proj.dec)}</b>` : `<span class="${r.diff > 0.5 ? 'neg' : ''}">${money(r.diff)}</span>${r.booked ? `<div class="muted small">dikoreksi ${money(r.booked)}</div>` : ''}` },
      { h: 'Status', f: r => r.booked && !r.open ? '<span class="pill st-paid">Sudah dikoreksi</span>' : `<span class="pill ${ST[r.status][1]}">${ST[r.status][0]}</span>${r.open ? `<div class="small ${r.open > 0 ? 'neg' : ''}">${r.open > 0 ? 'kurang' : 'lebih'} potong ${money(Math.abs(r.open))}</div>` : ''}` },
      { h: '', cls: 'right', f: r => w && r.open ? `<button class="btn sm link" data-p21-fix="${r.e.id}" data-y="${y}">Koreksi</button>` : '' },
    ], R, { empty: 'Tidak ada penggajian pada tahun ini.' }) +
    `<p class="muted small">Masa pajak terakhir (Desember, atau bulan berhenti bekerja) harus memakai tarif Pasal 17 atas penghasilan setahun dikurangi PPh 21 yang telah dipotong (PP 58/2023, PMK 168/2023). Penggajian Desember di BukuKas menghitungnya otomatis; karyawan yang berhenti di tengah tahun ditandai bila belum dihitung.</p>
    <h3 class="section-title">Ekualisasi bulanan: penggajian vs akun Utang PPh 21</h3>` + dataTable([
      { h: 'Masa', f: x => periodLabel(x.M) }, { h: 'PPh 21 penggajian', cls: 'num', f: x => money(x.payroll) }, { h: 'PPh 21 pesangon', cls: 'num', f: x => x.sev ? money(x.sev) : '' },
      { h: 'Dikredit ke Utang PPh 21', cls: 'num', f: x => money(x.cr) }, { h: 'Selisih', cls: 'num', f: x => `<span class="${Math.abs(x.diff) > 0.5 ? 'warn' : 'muted'}">${money(x.diff)}</span>` }, { h: 'Disetor/didebit', cls: 'num', f: x => money(x.dr) },
    ], EQ.filter(x => x.payroll || x.cr || x.dr || x.sev)) + '<p class="muted small">Selisih kredit biasanya berasal dari PPh 21 non-karyawan (honorarium), koreksi, atau jurnal manual. Pastikan setoran sesuai SPT Masa PPh 21/26.</p>';
}
function pph21Fix(empId, y) {
  const r = pph21Recon(y).find(x => x.e.id === empId); if (!r?.open) return;
  const under = r.open > 0;
  const m = openModal({ title: `Koreksi PPh 21 ${y} · ${esc(r.e.name)}`, body: `<form data-pf-f class="grid g2"><p class="span2">${under ? `<b>Kurang potong ${money(r.open)}</b> — tambah Utang PPh 21 yang harus disetor.` : `<b>Lebih potong ${money(-r.open)}</b> — kurangi Utang PPh 21 dan kembalikan ke karyawan.`}</p>
    ${under ? field('Ditanggung oleh', `<select class="input" name="mode"><option value="company">Perusahaan (beban, koreksi fiskal positif)</option><option value="employee">Karyawan (piutang, dipotong dari gaji berikutnya)</option></select>`, 'span2') : ''}
    ${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO() < y + '-12-31' ? todayISO() : y + '-12-31'}">`)}${field(under ? 'Akun debit' : 'Dikembalikan dari', `<select class="input" name="acct"></select>`)}</form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Catat koreksi</button>' });
  const f = $('[data-pf-f]', m.el);
  const fill = () => { const mode = f.mode?.value || 'refund', list = DB.accounts.filter(a => a.active !== false && (under ? (mode === 'company' ? ['expense', 'oe'].includes(a.type) : a.type === 'oca') : ['bank', 'ocl'].includes(a.type)));
    const def = under ? (mode === 'company' ? (list.find(a => /pph|pajak/i.test(a.name)) || list.find(a => a.type === 'oe') || list[0]) : (list.find(a => /karyawan|kasbon/i.test(a.name)) || list[0])) : list.find(a => a.type === 'bank');
    f.acct.innerHTML = options(list, def?.id || '', { label: acctLabel }); };
  fill(); f.addEventListener('change', e => { if (e.target.name === 'mode') fill(); });
  $('[data-ok]', m.el).onclick = async () => {
    if (!f.acct.value) return toast('Pilih akun', 'err');
    const op = pph21CorrOp(r, { date: f.date.value, mode: f.mode?.value, acct: f.acct.value });
    try { await commitBatch([op], 'Koreksi PPh 21'); toast('Koreksi dicatat'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

PAY_TABS.push(['#/severance', 'Pesangon'], ['#/pph21-recon', 'Rekon PPh 21']);
CLICK_EXT.push(
  ['[data-sev-new]', (x, e, { W }) => W(() => openSeverance())], ['[data-sev-print]', x => sevPrint(x.dataset.sevPrint)],
  ['[data-sev-adj]', (x, e, { W }) => W(async () => {
    const T = todayISO(), E = sevEstimate(T, x.dataset.sevAdj), L = sysAcct('emp_benefit').id, X = sysAcct('sev_exp').id, diff = round2(E.total - (balancesMap(null, T)[L] || 0));
    if (!await confirmDialog(`Catat penyesuaian liabilitas imbalan kerja sebesar ${money(diff)}?`, { okText: 'Catat' })) return;
    const j = { id: uid(), number: nextNumber('journal'), date: T, memo: 'Penyesuaian estimasi liabilitas imbalan kerja (' + SEV_REASONS[x.dataset.sevAdj][0] + ')', empBenefitAdj: true,
      lines: diff > 0 ? [{ acct: X, debit: diff, credit: 0 }, { acct: L, debit: 0, credit: diff }] : [{ acct: L, debit: -diff, credit: 0 }, { acct: X, debit: 0, credit: -diff }] };
    try { await commitBatch([{ coll: 'journals', data: j }], 'Liabilitas imbalan kerja'); toast('Liabilitas disesuaikan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  })],
  ['[data-p21-fix]', (x, e, { W }) => W(() => pph21Fix(x.dataset.p21Fix, x.dataset.y))],
  ['[data-p21-xlsx]', x => { const y = x.dataset.p21Xlsx; downloadBlob(`rekon-pph21-${y}.xlsx`, xlsxBlob([
    { name: 'Per karyawan', bold: [0], rows: [['Karyawan', 'PTKP', 'Bulan', 'Bruto', 'Biaya jabatan', 'Iuran', 'Neto', 'PTKP (Rp)', 'PKP', 'Terutang', 'Dipotong', 'Selisih', 'Status'], ...pph21Recon(y).map(r => [r.e.name, r.e.ptkp || 'TK/0', r.months, r.d.bruto, r.d.bj, r.d.iuran, r.d.neto, r.d.ptkp, r.d.pkp, r.d.terutang, r.d.dipotong, r.diff, r.status])] },
    { name: 'Ekualisasi', bold: [0], rows: [['Masa', 'Penggajian', 'Pesangon', 'Kredit Utang PPh 21', 'Selisih', 'Debit'], ...pph21Equalize(y).map(q => [q.M, q.payroll, q.sev, q.cr, q.diff, q.dr])] }])); }],
);
document.addEventListener('change', e => { const f = e.target.closest?.('[data-sev-est]'); if (f) setQuery({ r: f.r.value }); });
{ const prev = typeof extraTodos === 'function' ? extraTodos : () => [];
  extraTodos = function () {
    const items = prev(), T = todayISO(); if (!DB.payruns.length || T.slice(5, 7) > '03') return items;
    const y = String(+T.slice(0, 4) - 1), n = pph21Recon(y).filter(r => r.open).length;
    if (n) items.push(`${icon('tax', 16)} <span><b>${n} karyawan</b> perlu koreksi PPh 21 tahun ${y}</span><a class="btn sm" href="#/pph21-recon?y=${y}">Lihat</a>`);
    return items;
  };
}
