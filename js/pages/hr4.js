'use strict';
/* =========================================================
   Batch AZ — Jadwal shift & roster (dicocokkan dengan absensi), kontrak PKWT & uang kompensasi
   (PP 35/2021), iuran DPLK & cadangan bonus kinerja bulanan
   ========================================================= */
PAY_TABS.push(['#/roster', 'Jadwal shift'], ['#/pkwt', 'Kontrak PKWT'], ['#/benefits', 'Pensiun & cadangan bonus']);
SYS_ACCOUNTS.push(
  ['a2335', '2-2335', 'Utang Iuran Dana Pensiun (DPLK)', 'ocl', 'dplk_pay'],
  ['a2336', '2-2336', 'Utang Bonus Karyawan', 'ocl', 'bonus_pay'],
  ['a2337', '2-2337', 'Utang Kompensasi PKWT', 'ocl', 'pkwt_pay'],
  ['a6215', '6-6215', 'Beban Iuran Dana Pensiun', 'expense', 'dplk_exp'],
  ['a6216', '6-6216', 'Beban Bonus Karyawan', 'expense', 'bonus_exp'],
  ['a6217', '6-6217', 'Beban Kompensasi PKWT', 'expense', 'pkwt_exp'],
);

/* ---------------------------------------------------------
   1. Jadwal shift & roster
   rosters: { id: ros-<emp>-<YYYY-MM>, employeeId, month, days: { '01': kode shift | 'OFF' } }
   --------------------------------------------------------- */
const rosterCfg = () => ({ grace: 10, shifts: [{ code: 'P', name: 'Pagi', start: '07:00', end: '15:00' }, { code: 'S', name: 'Siang', start: '15:00', end: '23:00' }, { code: 'M', name: 'Malam', start: '23:00', end: '07:00' }, { code: 'N', name: 'Kantor', start: '08:00', end: '17:00' }], ...(DB.company.roster || {}) });
const rosId = (emp, month) => `ros-${emp}-${month}`;
const hm = t => { const [h, m] = String(t || '').split(':').map(Number); return Number.isFinite(h) ? h * 60 + (m || 0) : null; };
const daysInMonth = month => +monthEnd(month + '-01').slice(8, 10);
function rosterShift(empId, date, cfg = rosterCfg()) { const r = byId('rosters', rosId(empId, date.slice(0, 7))), c = r?.days?.[date.slice(8, 10)]; return !c || c === 'OFF' ? (c === 'OFF' ? 'OFF' : null) : cfg.shifts.find(s => s.code === c) || null; }
/* Isi pola bergulir, mis. ['P','P','S','S','M','M','OFF','OFF'], mulai dari indeks offset pada tanggal 1 */
function rosterFill(month, pattern, offset = 0) { const n = daysInMonth(month), days = {}; for (let d = 1; d <= n; d++) days[String(d).padStart(2, '0')] = pattern[(d - 1 + offset) % pattern.length]; return days; }
/* Bandingkan satu hari terjadwal dengan absensi: terlambat, pulang cepat, lembur di luar jam shift (shift malam melewati tengah malam) */
function rosterDay(empId, date, cfg = rosterCfg()) {
  const s = rosterShift(empId, date, cfg), a = byId('attendance', attId(empId, date)) || dayStatus(empId, date);
  if (!s || s === 'OFF') return { shift: s, att: a, status: a && a.status === 'present' ? 'offwork' : 'off' };
  const st = hm(s.start), en0 = hm(s.end), en = en0 <= st ? en0 + 1440 : en0;
  if (!a || a.status === 'absent') return { shift: s, att: a, status: 'absent' };
  if (a.status !== 'present') return { shift: s, att: a, status: a.status };
  let i = hm(a.in), o = hm(a.out); if (i == null) return { shift: s, att: a, status: 'present', noTime: true };
  if (st >= 720 && i < st - 720) i += 1440; // masuk lewat tengah malam untuk shift malam
  if (o != null && o < i) o += 1440;
  const late = Math.max(0, i - st - num(cfg.grace)) ? i - st : 0, early = o != null ? Math.max(0, en - o) : 0, ot = o != null ? Math.max(0, o - en) : 0;
  return { shift: s, att: a, status: 'present', late, early, otMin: ot, otHours: Math.floor(ot / 30) / 2 };
}
function rosterSummary(month, cfg = rosterCfg()) {
  const n = daysInMonth(month), emps = DB.employees.filter(e => e.active !== false && DB.rosters.some(r => r.id === rosId(e.id, month)));
  return emps.map(e => { const o = { e, sched: 0, present: 0, absent: 0, leave: 0, lateN: 0, lateMin: 0, earlyN: 0, otHours: 0, offwork: 0 };
    for (let d = 1; d <= n; d++) { const date = `${month}-${String(d).padStart(2, '0')}`, x = rosterDay(e.id, date, cfg);
      if (x.status === 'off') continue; if (x.status === 'offwork') { o.offwork++; continue; }
      o.sched++; if (x.status === 'present') { o.present++; if (x.late) { o.lateN++; o.lateMin += x.late; } if (x.early) o.earlyN++; o.otHours += x.otHours || 0; } else if (x.status === 'absent') o.absent++; else o.leave++; }
    return o; });
}
function pageRoster(params) {
  const w = can('write'), month = params.m || todayISO().slice(0, 7), cfg = rosterCfg(), n = daysInMonth(month), emps = DB.employees.filter(e => e.active !== false).sort((a, b) => a.name.localeCompare(b.name));
  const view = params.v || 'grid', S = rosterSummary(month, cfg), opts = ['', ...cfg.shifts.map(s => s.code), 'OFF'];
  const head = pageHead('Jadwal Shift', `${w ? `<button class="btn" data-ros-fill="${month}">${icon('repeat', 16)} Isi pola</button><button class="btn" data-ros-swap="${month}">Tukar shift</button>` : ''}${can('admin') ? `<button class="btn" data-ros-cfg>${icon('gear', 16)} Jenis shift</button>` : ''}`, 'Susun roster bulanan per karyawan dengan pola bergulir, tukar shift antarkaryawan, lalu cocokkan dengan absensi: keterlambatan, pulang cepat, lembur di luar jam shift, dan alpa pada hari terjadwal.') + tabs(PAY_TABS, '#/roster') +
    `<form class="filters" data-ros-f><input class="input" type="month" name="m" value="${month}"><button class="btn">Tampilkan</button></form><nav class="seg">${[['grid', 'Roster'], ['cmp', 'Kehadiran vs jadwal']].map(([k, l]) => `<a href="#/roster?m=${month}&v=${k}" class="${view === k ? 'active' : ''}">${l}</a>`).join('')}</nav>` +
    `<div class="kpis row">${cfg.shifts.map(s => `<div class="kpi"><span>${esc(s.code)} · ${esc(s.name)}</span><b class="small">${esc(s.start)}–${esc(s.end)}</b></div>`).join('')}<div class="kpi"><span>Terlambat (kali)</span><b>${sum(S, o => o.lateN)}</b></div><div class="kpi"><span>Alpa hari terjadwal</span><b class="${sum(S, o => o.absent) ? 'neg' : ''}">${sum(S, o => o.absent)}</b></div></div>`;
  if (view === 'cmp') return head + dataTable([{ h: 'Karyawan', f: o => esc(o.e.name) }, { h: 'Terjadwal', cls: 'num', f: o => o.sched }, { h: 'Hadir', cls: 'num', f: o => o.present }, { h: 'Cuti/izin/sakit', cls: 'num', f: o => o.leave }, { h: 'Alpa', cls: 'num', f: o => `<span class="${o.absent ? 'neg' : ''}">${o.absent}</span>` },
    { h: 'Terlambat', cls: 'num', f: o => o.lateN ? `${o.lateN}× · ${o.lateMin} mnt` : '—' }, { h: 'Pulang cepat', cls: 'num', f: o => o.earlyN || '—' }, { h: 'Lembur (jam)', cls: 'num', f: o => _nf.format(o.otHours) }, { h: 'Masuk saat libur', cls: 'num', f: o => o.offwork || '—' }], S, { empty: 'Belum ada roster bulan ini.' }) +
    (w && S.some(o => o.otHours) ? `<p><button class="btn primary" data-ros-ot="${month}">Isi jam lembur ke absensi</button></p>` : '') + `<p class="muted small">Toleransi keterlambatan ${cfg.grace} menit. Lembur dihitung per 30 menit penuh setelah jam selesai shift; shift yang melewati tengah malam dihitung sampai hari berikutnya. Hari libur pada roster dengan absensi "Hadir" dicatat sebagai masuk saat libur.</p>`;
  const dows = Array.from({ length: n }, (_, i) => parseISO(`${month}-${String(i + 1).padStart(2, '0')}`).getDay());
  return head + `<div class="table-wrap"><table class="table compact roster" data-ros-grid="${month}"><thead><tr><th>Karyawan</th>${dows.map((d, i) => `<th class="${d === 0 ? 'neg' : ''}" style="text-align:center">${i + 1}<div class="muted small">${'MSSRKJS'[d]}</div></th>`).join('')}<th>Hari kerja</th></tr></thead><tbody>${emps.map(e => { const r = byId('rosters', rosId(e.id, month)); return `<tr data-re="${e.id}"><td><b>${esc(e.name)}</b></td>${Array.from({ length: n }, (_, i) => { const k = String(i + 1).padStart(2, '0'), v = r?.days?.[k] || ''; return `<td style="padding:2px">${w ? `<select class="input xs" data-rd="${k}" style="padding:2px 0;width:54px;min-width:0">${opts.map(o => `<option ${o === v ? 'selected' : ''}>${o}</option>`).join('')}</select>` : esc(v)}</td>`; }).join('')}<td class="num">${Object.values(r?.days || {}).filter(v => v && v !== 'OFF').length}</td></tr>`; }).join('') || `<tr><td class="empty">Belum ada karyawan aktif.</td></tr>`}</tbody></table></div>` +
    (w && emps.length ? '<p><button class="btn primary" data-ros-save>Simpan roster</button></p>' : '');
}
function openRosterFill(month) {
  const emps = DB.employees.filter(e => e.active !== false), cfg = rosterCfg();
  const m = openModal({ title: 'Isi pola shift · ' + periodName(month), body: `<form data-rff onsubmit="return false">${field('Pola bergulir (pisahkan koma)', `<input class="input" name="pat" value="P,P,S,S,M,M,OFF,OFF">`)}<p class="muted small">Kode: ${cfg.shifts.map(s => `${esc(s.code)} = ${esc(s.name)}`).join(', ')}, OFF = libur. Karyawan berbeda diberi geser pola agar shift tertutup bergantian.</p>
    <label class="check"><input type="checkbox" name="stagger" checked> Geser pola per karyawan (rotasi regu)</label><div class="grid g2">${emps.map(e => `<label class="check"><input type="checkbox" name="e_${e.id}" checked> ${esc(e.name)}</label>`).join('')}</div></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Isi</button>' });
  const f = $('[data-rff]', m.el);
  $('[data-ok]', m.el).onclick = async () => { const pat = f.pat.value.split(',').map(s => s.trim().toUpperCase()).filter(Boolean), codes = new Set([...cfg.shifts.map(s => s.code), 'OFF']);
    if (!pat.length || pat.some(p => !codes.has(p))) return toast('Pola berisi kode shift yang tidak dikenal', 'err');
    const sel = emps.filter(e => f['e_' + e.id].checked), step = Math.max(1, Math.round(pat.length / Math.max(1, Math.min(sel.length, 4))));
    const ops = sel.map((e, i) => ({ coll: 'rosters', data: { id: rosId(e.id, month), employeeId: e.id, month, days: rosterFill(month, pat, f.stagger.checked ? (i * step) % pat.length : 0) } }));
    try { await commitBatch(ops, 'Isi roster'); m.close(); toast(`Roster ${sel.length} karyawan terisi`); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}
function openRosterSwap(month) {
  const emps = DB.employees.filter(e => DB.rosters.some(r => r.id === rosId(e.id, month)));
  if (emps.length < 2) return toast('Minimal dua karyawan memiliki roster bulan ini', 'err');
  const m = openModal({ title: 'Tukar shift', body: `<form data-rsw onsubmit="return false"><div class="grid g2">${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO().slice(0, 7) === month ? todayISO() : month + '-01'}" min="${month}-01" max="${monthEnd(month + '-01')}">`)}<div></div>${field('Karyawan A', `<select class="input" name="a">${options(emps, emps[0].id)}</select>`)}${field('Karyawan B', `<select class="input" name="b">${options(emps, emps[1].id)}</select>`)}</div>${field('Alasan', '<input class="input" name="why">')}<p data-rsw-info class="small"></p></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Tukar</button>' });
  const f = $('[data-rsw]', m.el), info = () => { const k = f.date.value.slice(8, 10), ra = byId('rosters', rosId(f.a.value, month)), rb = byId('rosters', rosId(f.b.value, month)); $('[data-rsw-info]', f).textContent = `${employeeName(f.a.value)}: ${ra?.days?.[k] || '—'} ⇄ ${employeeName(f.b.value)}: ${rb?.days?.[k] || '—'}`; };
  f.addEventListener('change', info); info();
  $('[data-ok]', m.el).onclick = async () => { if (f.a.value === f.b.value) return toast('Pilih dua karyawan berbeda', 'err'); const k = f.date.value.slice(8, 10), ra = structuredClone(byId('rosters', rosId(f.a.value, month))), rb = structuredClone(byId('rosters', rosId(f.b.value, month)));
    const va = ra.days[k] || '', vb = rb.days[k] || ''; if (va === vb) return toast('Shift kedua karyawan sama', 'err');
    ra.days[k] = vb; rb.days[k] = va; const log = { date: f.date.value, a: f.a.value, b: f.b.value, from: va, to: vb, why: f.why.value.trim(), by: API.user?.name || '', at: new Date().toISOString() };
    ra.swaps = [...(ra.swaps || []), log]; rb.swaps = [...(rb.swaps || []), log];
    try { await commitBatch([{ coll: 'rosters', data: ra }, { coll: 'rosters', data: rb }], 'Tukar shift'); m.close(); toast('Shift ditukar'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}
function openRosterCfg() {
  const c = rosterCfg();
  const m = openModal({ title: 'Jenis shift', body: `<form data-rcf onsubmit="return false">${field('Jenis shift (satu per baris: kode;nama;mulai;selesai)', `<textarea class="input" name="s" rows="6">${esc(c.shifts.map(s => `${s.code};${s.name};${s.start};${s.end}`).join('\n'))}</textarea>`)}${field('Toleransi terlambat (menit)', `<input class="input num" type="number" name="grace" value="${c.grace}">`)}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-rcf]', m.el);
  $('[data-ok]', m.el).onclick = async () => { const shifts = f.s.value.split('\n').map(l => l.split(';').map(x => x.trim())).filter(p => p[0] && p[0].toUpperCase() !== 'OFF').map(([code, name, start, end]) => ({ code: code.toUpperCase().slice(0, 3), name: name || code, start: start || '08:00', end: end || '17:00' }));
    if (shifts.some(s => hm(s.start) == null || hm(s.end) == null)) return toast('Format jam HH:MM', 'err');
    try { await saveCompany({ ...DB.company, roster: { shifts, grace: num(f.grace.value) } }); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}

/* ---------------------------------------------------------
   2. Kontrak PKWT & uang kompensasi (PP 35/2021 Ps. 15–17)
   pkwtContracts: { number, employeeId, start, end, wage, position, status active|ended|extended|converted|early, prevId,
                    endDate, comp, penalty, compPeriod } — dibayar lewat penggajian periode compPeriod
   --------------------------------------------------------- */
/* Masa kerja dalam bulan (pecahan): bulan penuh + sisa hari / jumlah hari bulan berikutnya */
function monthsWorked(from, to) {
  let n = 0, d = from; while (addMonthsKeep(from, n + 1) <= addDays(to, 1)) { n++; d = addMonthsKeep(from, n); }
  const rest = daysBetween(d, addDays(to, 1)); return n + rest / daysInMonth(d.slice(0, 7));
}
/* Kompensasi = masa kerja / 12 × upah sebulan (minimal masa kerja 1 bulan); pengakhiran dini oleh perusahaan: + ganti rugi upah sisa kontrak */
function pkwtComp(c, endDate = c.endDate || c.end, by = '') {
  const mw = monthsWorked(c.start, endDate), comp = mw >= 1 ? Math.round(mw / 12 * num(c.wage)) : 0;
  const early = endDate < c.end, rest = early ? monthsWorked(addDays(endDate, 1), c.end) : 0;
  return { months: Math.round(mw * 100) / 100, comp: by === 'employee' && early ? 0 : comp, penalty: early && by === 'company' ? Math.round(rest * num(c.wage)) : 0, owed: early && by === 'employee' ? Math.round(rest * num(c.wage)) : 0, early };
}
/* Total jangka PKWT berturut-turut (maks. 5 tahun) */
function pkwtChain(c) { const ch = [c]; let p = c; while (p.prevId && (p = byId('pkwtContracts', p.prevId))) ch.unshift(p); return { chain: ch, months: sum(ch, x => monthsWorked(x.start, x.end)) }; }
const PKWT_ST = { active: 'Berjalan', extended: 'Diperpanjang', ended: 'Berakhir', converted: 'Diangkat PKWTT', early: 'Berakhir dini' };
function pageEmpContracts() {
  const w = can('write'), T = todayISO(), L = DB.pkwtContracts.slice().sort((a, b) => a.end.localeCompare(b.end)), act = L.filter(c => c.status === 'active');
  const soon = act.filter(c => c.end <= addDays(T, 30)), unpaid = L.filter(c => c.comp + num(c.penalty) > 0 && !pkwtPaid(c));
  return pageHead('Kontrak PKWT', w ? `<button class="btn primary" data-pk>${icon('plus', 16)} Kontrak baru</button>` : '', 'Pantau kontrak kerja waktu tertentu: pengingat berakhir, perpanjangan dengan batas total 5 tahun, uang kompensasi saat kontrak berakhir sesuai PP 35/2021 (masa kerja ÷ 12 × upah sebulan), pengakhiran dini, dan pengangkatan menjadi karyawan tetap.') + tabs(PAY_TABS, '#/pkwt') +
    `<div class="kpis row"><div class="kpi"><span>Kontrak berjalan</span><b>${act.length}</b></div><div class="kpi ${soon.length ? 'warn' : ''}"><span>Berakhir ≤ 30 hari</span><b>${soon.length}</b></div><div class="kpi"><span>Cadangan kompensasi berjalan</span><b>${money(sum(act, c => pkwtComp(c, T < c.end ? T : c.end).comp))}</b><small>bila berakhir hari ini</small></div><div class="kpi"><span>Kompensasi belum dibayar</span><b>${money(sum(unpaid, c => c.comp + num(c.penalty)))}</b></div></div>` +
    dataTable([{ h: 'Karyawan', f: c => `<a href="#" data-pk="${c.id}"><b>${esc(employeeName(c.employeeId))}</b></a><div class="muted small">${esc(c.number)}${c.position ? ' · ' + esc(c.position) : ''}${c.prevId ? ' · perpanjangan' : ''}</div>` }, { h: 'Jangka', f: c => `${fmtDate(c.start)} – ${fmtDate(c.end)}<div class="muted small">${_nf.format(Math.round(monthsWorked(c.start, c.end) * 10) / 10)} bln · total ${_nf.format(Math.round(pkwtChain(c).months * 10) / 10)} bln</div>` },
      { h: 'Upah', cls: 'num', f: c => money(c.wage) }, { h: 'Sisa', f: c => c.status !== 'active' ? '—' : c.end < T ? '<span class="neg">lewat</span>' : `${daysBetween(T, c.end)} hari` },
      { h: 'Kompensasi', cls: 'num', f: c => c.comp != null && c.status !== 'active' ? `${money(c.comp)}${c.penalty ? `<div class="small">+ ganti rugi ${money(c.penalty)}</div>` : ''}<div class="muted small">${pkwtPaid(c) ? 'dibayar ' + periodName(c.compPeriod) : c.compPeriod ? 'gaji ' + periodName(c.compPeriod) : 'belum dibayar'}</div>` : `<span class="muted">${money(pkwtComp(c, c.end).comp)}</span>` },
      { h: 'Status', f: c => `<span class="pill ${c.status === 'active' ? (c.end <= addDays(T, 30) ? 'st-overdue' : 'st-paid') : ''}">${PKWT_ST[c.status]}</span>` },
      { h: '', f: c => c.status === 'active' && w ? `<button class="btn sm" data-pk-end="${c.id}">Akhiri / perpanjang</button>` : '' }], L, { empty: 'Belum ada kontrak PKWT.' }) +
    '<p class="muted small">Kompensasi dibayarkan saat kontrak berakhir, termasuk sebelum perpanjangan; masa kerja kurang dari 1 bulan tidak berhak kompensasi. Bila perusahaan mengakhiri lebih awal, kompensasi dihitung sampai tanggal berakhir ditambah ganti rugi upah sisa kontrak; bila pekerja yang mengakhiri lebih awal, pekerja tidak berhak kompensasi dan wajib membayar ganti rugi. Kompensasi dibayar bersama gaji (kolom Bonus/THR) sehingga ikut dipotong PPh 21.</p>';
}
function openPkwt(id) {
  const emps = DB.employees.filter(e => e.active !== false); if (!emps.length) return toast('Belum ada karyawan', 'err');
  const c = id ? structuredClone(byId('pkwtContracts', id)) : { number: 'PKWT-' + String(DB.pkwtContracts.length + 1).padStart(3, '0'), employeeId: emps[0].id, start: todayISO(), end: addDays(addMonthsKeep(todayISO(), 12), -1), wage: num(emps[0].base) + num(emps[0].allowance), position: emps[0].position || '', status: 'active' };
  const m = openModal({ title: id ? c.number : 'Kontrak PKWT baru', body: `<form data-pkf onsubmit="return false"><div class="grid g2">${field('No. kontrak', `<input class="input" name="number" value="${esc(c.number)}">`)}${field('Karyawan', `<select class="input" name="employeeId">${options(emps, c.employeeId)}</select>`)}${field('Mulai', `<input class="input" type="date" name="start" value="${c.start}">`)}${field('Berakhir', `<input class="input" type="date" name="end" value="${c.end}">`)}${field('Upah sebulan (pokok + tunjangan tetap)', `<input class="input num" type="number" name="wage" value="${c.wage}">`)}${field('Jabatan', `<input class="input" name="position" value="${esc(c.position || '')}">`)}</div><p data-pk-info class="small"></p></form>`,
    footer: `${id && can('write') ? '<button class="btn danger" data-del>Hapus</button>' : ''}<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>` });
  const f = $('[data-pkf]', m.el), val = () => ({ ...c, number: f.number.value.trim(), employeeId: f.employeeId.value, start: f.start.value, end: f.end.value, wage: num(f.wage.value), position: f.position.value.trim() });
  const info = () => { const v = val(); if (!v.start || !v.end || v.end < v.start) return; const ch = pkwtChain({ ...v, id: v.id || 'new' }); $('[data-pk-info]', f).innerHTML = `Jangka ${_nf.format(Math.round(monthsWorked(v.start, v.end) * 10) / 10)} bulan · total berturut-turut ${_nf.format(Math.round(ch.months * 10) / 10)} bulan${ch.months > 60.01 ? ' <b class="neg">melebihi 5 tahun</b>' : ''} · kompensasi di akhir kontrak ${money(pkwtComp(v, v.end).comp)}`; };
  f.addEventListener('input', info); f.employeeId.addEventListener('change', () => { const e = byId('employees', f.employeeId.value); if (!id) { f.wage.value = num(e.base) + num(e.allowance); f.position.value = e.position || ''; } info(); }); info();
  $('[data-del]', m.el)?.addEventListener('click', async () => { if (!confirm('Hapus kontrak ini?')) return; try { await commitBatch([{ coll: 'pkwtContracts', id, delete: true }], 'Hapus PKWT'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } });
  $('[data-ok]', m.el).onclick = async () => { const v = val(); if (!v.start || !v.end || v.end <= v.start) return toast('Periksa tanggal kontrak', 'err'); if (!(v.wage > 0)) return toast('Isi upah', 'err');
    if (pkwtChain({ ...v, id: v.id || 'new' }).months > 60.01 && !confirm('Total PKWT berturut-turut melebihi 5 tahun (PP 35/2021). Tetap simpan?')) return;
    try { await commitBatch([{ coll: 'pkwtContracts', data: { ...v, id: id || uid() } }], 'Kontrak PKWT'); m.close(); toast('Disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}
/* Pengakhiran: berakhir normal / dini (perusahaan atau pekerja) / diperpanjang / diangkat PKWTT */
function pkwtEndOps(c, { mode, date, by = '', extEnd = '', wage = 0, period = '' }) {
  const ops = [];
  if (mode === 'convert') { ops.push({ coll: 'pkwtContracts', data: { ...c, status: 'converted', endDate: date, comp: 0 } }); const e = byId('employees', c.employeeId); if (e) ops.push({ coll: 'employees', data: { ...e, contract: 'PKWTT', permanentDate: addDays(date, 1) } }); return ops; }
  const endDate = mode === 'early' ? date : c.end, x = pkwtComp(c, endDate, mode === 'early' ? by : ''), st = mode === 'extend' ? 'extended' : mode === 'early' ? 'early' : 'ended';
  ops.push({ coll: 'pkwtContracts', data: { ...c, status: st, endDate, comp: x.comp, penalty: x.penalty, owed: x.owed, endBy: by, compPeriod: x.comp + x.penalty > 0 ? period || endDate.slice(0, 7) : '' } });
  if (mode === 'extend') ops.push({ coll: 'pkwtContracts', data: { id: uid(), number: c.number + '-P', employeeId: c.employeeId, start: addDays(c.end, 1), end: extEnd, wage: wage || c.wage, position: c.position, status: 'active', prevId: c.id } });
  return ops;
}
function openPkwtEnd(id) {
  const c = byId('pkwtContracts', id);
  const m = openModal({ title: 'Akhiri / perpanjang · ' + employeeName(c.employeeId), body: `<form data-pke onsubmit="return false">${field('Tindakan', `<select class="input" name="mode"><option value="end">Berakhir sesuai jangka</option><option value="extend">Diperpanjang</option><option value="early">Diakhiri lebih awal</option><option value="convert">Diangkat menjadi karyawan tetap (PKWTT)</option></select>`)}
    <div class="grid g2">${field('Tanggal berakhir / pengangkatan', `<input class="input" type="date" name="date" value="${c.end}">`)}${field('Diakhiri oleh', '<select class="input" name="by"><option value="company">Perusahaan</option><option value="employee">Pekerja</option></select>')}${field('Perpanjangan sampai', `<input class="input" type="date" name="extEnd" value="${addDays(addMonthsKeep(addDays(c.end, 1), 12), -1)}">`)}${field('Upah perpanjangan', `<input class="input num" type="number" name="wage" value="${c.wage}">`)}${field('Bayar kompensasi bersama gaji bulan', `<input class="input" type="month" name="period" value="${c.end.slice(0, 7)}">`)}</div><div data-pke-info class="card"></div></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Proses</button>' });
  const f = $('[data-pke]', m.el);
  const info = () => { const mode = f.mode.value; for (const [n, show] of [['by', mode === 'early'], ['extEnd', mode === 'extend'], ['wage', mode === 'extend'], ['period', mode !== 'convert']]) f[n].closest('.field').style.display = show ? '' : 'none';
    if (mode === 'convert') { $('[data-pke-info]', f).innerHTML = 'Masa kerja PKWT tidak memberi hak kompensasi bila diangkat menjadi karyawan tetap; masa kerja dihitung sejak awal PKWT untuk pesangon kelak.'; return; }
    const x = pkwtComp(c, mode === 'early' ? f.date.value : c.end, mode === 'early' ? f.by.value : ''), ch = mode === 'extend' ? pkwtChain(c).months + monthsWorked(addDays(c.end, 1), f.extEnd.value) : 0;
    $('[data-pke-info]', f).innerHTML = `Masa kerja ${_nf.format(x.months)} bulan · kompensasi <b>${money(x.comp)}</b>${x.penalty ? ` · ganti rugi sisa kontrak <b>${money(x.penalty)}</b>` : ''}${x.owed ? ` · <span class="neg">pekerja wajib ganti rugi ${money(x.owed)}</span>` : ''}${ch ? `<br>Total PKWT setelah perpanjangan ${_nf.format(Math.round(ch * 10) / 10)} bulan${ch > 60.01 ? ' <b class="neg">melebihi 5 tahun</b>' : ''}` : ''}`; };
  f.addEventListener('input', info); f.addEventListener('change', info); info();
  $('[data-ok]', m.el).onclick = async () => { const mode = f.mode.value;
    if (mode === 'extend' && !(f.extEnd.value > c.end)) return toast('Tanggal perpanjangan tidak valid', 'err');
    if (mode === 'early' && !(f.date.value >= c.start && f.date.value < c.end)) return toast('Tanggal pengakhiran dini harus sebelum akhir kontrak', 'err');
    try { await commitBatch(pkwtEndOps(c, { mode, date: f.date.value, by: f.by.value, extEnd: f.extEnd.value, wage: num(f.wage.value), period: f.period.value }), 'Pengakhiran PKWT'); m.close(); toast('Diproses'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}
/* Kompensasi PKWT ikut gaji bulan yang dipilih (kolom Bonus/THR → objek PPh 21) */
/* Dibayar bila sudah ada penggajian periode kompensasi yang memuat karyawan tsb. */
const pkwtPaid = c => !!c.compPeriod && DB.payruns.some(p => p.period === c.compPeriod && (p.lines || []).some(l => l.employeeId === c.employeeId));
const pkwtDue = (empId, period) => round2(sum(DB.pkwtContracts.filter(c => c.employeeId === empId && c.compPeriod === period && !pkwtPaid(c)), c => num(c.comp) + num(c.penalty)));
PAYRUN_EXT.push({
  bind: (f, { src, recalc, period }) => { if (src) return; const per = period(); let n = 0;
    for (const tr of $$('tr[data-emp]', f)) { const b = pkwtDue(tr.dataset.emp, per), inp = $('[name=bonus]', tr); if (b && inp) { inp.value = round2(num(inp.value) + b); inp.title = (inp.title ? inp.title + ' + ' : '') + 'Kompensasi PKWT'; n++; } }
    if (n) { recalc(); toast(`Kompensasi PKWT terisi untuk ${n} karyawan`); } },
});

/* ---------------------------------------------------------
   3. Iuran DPLK & cadangan bonus kinerja
   --------------------------------------------------------- */
function dplkSummary(year) {
  const rows = DB.payruns.filter(r => String(r.period).startsWith(String(year))).sort((a, b) => a.period.localeCompare(b.period)).map(r => ({ period: r.period, n: (r.lines || []).filter(l => l.dplkC || l.dplkE).length, c: round2(sum(r.lines || [], l => num(l.dplkC))), e: round2(sum(r.lines || [], l => num(l.dplkE))) })).filter(x => x.n);
  const pay = sysAcct('dplk_pay')?.id, bal = pay ? -acctBalance(pay) : 0;
  return { rows, c: round2(sum(rows, x => x.c)), e: round2(sum(rows, x => x.e)), payable: round2(Math.abs(bal)) };
}
const bonusPlan = y => ({ pool: 0, ...((DB.company.bonusPlan || {})[y] || {}) });
const bonusAccrued = y => round2(sum(DB.journals.filter(j => j.bonusAccrual && j.bonusAccrual.startsWith(y + '-')), j => num(j.lines[0].debit)));
const bonusUsed = y => round2(sum(DB.journals.filter(j => j.bonusUse === String(y)), j => num(j.lines[0].debit)));
/* Cadangan bulanan = (pool setahun − cadangan sebelumnya) ÷ sisa bulan, untuk setiap bulan s.d. bulan berjalan yang belum dicadangkan */
function bonusAccrualOps(y, upTo, plan = bonusPlan(y)) {
  const ops = [], exp = sysAcct('bonus_exp').id, pay = sysAcct('bonus_pay').id; let acc = bonusAccrued(y);
  for (let mth = 1; mth <= +upTo.slice(5, 7); mth++) { const per = `${y}-${String(mth).padStart(2, '0')}`; if (DB.journals.some(j => j.bonusAccrual === per)) continue;
    const amt = Math.round((num(plan.pool) - acc) / (13 - mth)); if (amt <= 0) continue; acc += amt;
    ops.push({ coll: 'journals', data: { id: uid(), number: 'CB-' + per, date: monthEnd(per + '-01'), memo: `Cadangan bonus kinerja ${periodName(per)}`, bonusAccrual: per, lines: [{ acct: exp, debit: amt, desc: 'Cadangan bonus' }, { acct: pay, credit: amt }] } }); }
  return ops;
}
/* Bonus KPI yang sudah dibayar lewat gaji (tahun kinerja y) mengurangi cadangan: Dr Utang Bonus / Cr Beban Gaji */
function bonusUseOps(y) {
  const paid = round2(sum(DB.kpiReviews.filter(r => String(r.period).startsWith(String(y)) && r.bonusPeriod && DB.payruns.some(p => p.period === r.bonusPeriod && (p.lines || []).some(l => l.employeeId === r.employeeId))), r => num(r.bonus)));
  const avail = round2(bonusAccrued(y) - bonusUsed(y)), amt = Math.min(paid - bonusUsed(y), avail);
  if (amt <= 0) return [];
  return [{ coll: 'journals', data: { id: uid(), number: 'CB-' + y + '-PAKAI-' + (DB.journals.filter(j => j.bonusUse === String(y)).length + 1), date: todayISO(), memo: `Pemakaian cadangan bonus ${y}`, bonusUse: String(y), lines: [{ acct: sysAcct('bonus_pay').id, debit: amt, desc: 'Bonus dibayar lewat gaji' }, { acct: salaryAcctId(), credit: amt }] } }];
}
function pageBenefits(params) {
  const y = params.y || todayISO().slice(0, 4), D = dplkSummary(y), P = bonusPlan(y), acc = bonusAccrued(y), used = bonusUsed(y), parts = DB.employees.filter(e => e.active !== false && e.dplk), c = payrollCfg(), w = can('write');
  return pageHead('Pensiun & Cadangan Bonus', '', 'Iuran DPLK dipotong dan dicadangkan otomatis di penggajian untuk karyawan peserta; setor ke DPLK dari sini. Cadangan bonus kinerja dibukukan bulanan dari anggaran setahun sehingga laba bulanan tidak melonjak saat bonus dibayar.') + tabs(PAY_TABS, '#/benefits') +
    `<form class="filters" data-bn-f><input class="input" type="number" name="y" value="${y}" style="width:100px"><button class="btn">Tampilkan</button></form>
    <h3>Iuran dana pensiun (DPLK)</h3><div class="kpis row"><div class="kpi"><span>Peserta aktif</span><b>${parts.length}</b><small>tarif ${c.dplkC}% / ${c.dplkE}%</small></div><div class="kpi"><span>Iuran perusahaan ${y}</span><b>${money(D.c)}</b></div><div class="kpi"><span>Iuran karyawan ${y}</span><b>${money(D.e)}</b></div><div class="kpi ${D.payable ? 'warn' : ''}"><span>Belum disetor</span><b>${money(D.payable)}</b></div></div>` +
    dataTable([{ h: 'Periode', f: x => periodName(x.period) }, { h: 'Peserta', cls: 'num', f: x => x.n }, { h: 'Perusahaan', cls: 'num', f: x => money(x.c) }, { h: 'Karyawan', cls: 'num', f: x => money(x.e) }, { h: 'Total', cls: 'num', f: x => money(x.c + x.e) }], D.rows, { empty: `Belum ada iuran. Tandai karyawan sebagai peserta DPLK dan isi tarif di Pengaturan gaji (saat ini ${c.dplkC}% / ${c.dplkE}%).` }) +
    (w && D.payable ? `<p><button class="btn primary" data-dplk-pay>Setor iuran DPLK ${money(D.payable)}</button></p>` : '') +
    `<h3>Cadangan bonus kinerja ${y}</h3><div class="kpis row"><div class="kpi"><span>Anggaran bonus setahun</span><b>${money(P.pool)}</b></div><div class="kpi"><span>Sudah dicadangkan</span><b>${money(acc)}</b><small>${DB.journals.filter(j => j.bonusAccrual?.startsWith(y + '-')).length} bulan</small></div><div class="kpi"><span>Dipakai (dibayar lewat gaji)</span><b>${money(used)}</b></div><div class="kpi"><span>Saldo cadangan</span><b>${money(acc - used)}</b></div></div>
    ${w ? `<div class="filters"><label class="inline">Anggaran bonus ${y} <input class="input num" type="number" data-bn-pool value="${P.pool || ''}"></label><button class="btn" data-bn-save="${y}">Simpan anggaran</button><button class="btn primary" data-bn-accrue="${y}">Bukukan cadangan s.d. bulan ini</button><button class="btn" data-bn-use="${y}">Pakai cadangan untuk bonus yang dibayar</button></div>` : ''}
    <p class="muted small">Cadangan bulan berjalan = (anggaran − cadangan sebelumnya) ÷ sisa bulan, sehingga perubahan anggaran di tengah tahun tersebar ke bulan-bulan tersisa. Bonus KPI yang dikirim ke penggajian dibebankan sebagai gaji; tombol "Pakai cadangan" memindahkan beban tersebut ke cadangan (Dr Utang Bonus, Cr Beban Gaji) agar tidak terbebankan dua kali. Iuran DPLK perusahaan bukan objek PPh 21 karyawan; iuran karyawan mengurangi penghasilan neto pada perhitungan setahun.</p>`;
}

CLICK_EXT.push(
  ['[data-ros-fill]', (x, e, { W }) => W(() => openRosterFill(x.dataset.rosFill))],
  ['[data-ros-swap]', (x, e, { W }) => W(() => openRosterSwap(x.dataset.rosSwap))],
  ['[data-ros-cfg]', (x, e, { A }) => A(openRosterCfg)],
  ['[data-ros-save]', (x, e, { W }) => W(async () => { const g = $('[data-ros-grid]'), month = g.dataset.rosGrid, ops = [];
    for (const tr of $$('tr[data-re]', g)) { const days = Object.fromEntries($$('[data-rd]', tr).map(s => [s.dataset.rd, s.value]).filter(([, v]) => v)), id = rosId(tr.dataset.re, month), old = byId('rosters', id);
      if (!Object.keys(days).length && !old) continue; if (old && JSON.stringify(old.days) === JSON.stringify(days)) continue; ops.push({ coll: 'rosters', data: { ...(old || {}), id, employeeId: tr.dataset.re, month, days } }); }
    if (!ops.length) return toast('Tidak ada perubahan'); try { await commitBatch(ops, 'Roster'); toast('Roster disimpan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-ros-ot]', (x, e, { W }) => W(async () => { const month = x.dataset.rosOt, ops = [], n = daysInMonth(month);
    for (const o of rosterSummary(month)) for (let d = 1; d <= n; d++) { const date = `${month}-${String(d).padStart(2, '0')}`, r = rosterDay(o.e.id, date); const a = byId('attendance', attId(o.e.id, date)); if (r.otHours && a && num(a.otHours) !== r.otHours) ops.push({ coll: 'attendance', data: { ...a, otHours: r.otHours, otKind: a.otKind || 'workday', note: (a.note ? a.note + '; ' : '') + 'lembur dari roster' } }); }
    if (!ops.length) return toast('Jam lembur absensi sudah sesuai'); if (!confirm(`Perbarui jam lembur pada ${ops.length} catatan absensi?`)) return;
    try { await commitBatch(ops, 'Lembur dari roster'); toast(`${ops.length} catatan absensi diperbarui`); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-pk-end]', (x, e, { W }) => W(() => openPkwtEnd(x.dataset.pkEnd))],
  ['[data-pk]', (x, e, { W }) => { e.preventDefault(); return W(() => openPkwt(x.dataset.pk || null)); }],
  ['[data-dplk-pay]', (x, e, { W }) => W(async () => { const D = dplkSummary(todayISO().slice(0, 4)), bank = firstBank(); if (!confirm(`Setor ${money(D.payable)} ke DPLK dari ${acctName(bank)}?`)) return;
    const exp = { id: uid(), number: 'DPLK-' + todayISO().slice(0, 7), date: todayISO(), payeeType: '', payeeId: '', payAcct: bank, method: 'Transfer', memo: 'Setoran iuran DPLK', lines: [{ acct: sysAcct('dplk_pay').id, desc: 'Iuran DPLK perusahaan & karyawan', qty: 1, rate: D.payable }] };
    try { await commitBatch([{ coll: 'expenses', data: exp }], 'Setoran DPLK'); toast('Setoran DPLK dicatat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-bn-save]', (x, e, { W }) => W(async () => { const y = x.dataset.bnSave; try { await saveCompany({ ...DB.company, bonusPlan: { ...(DB.company.bonusPlan || {}), [y]: { pool: num($('[data-bn-pool]').value) } } }); toast('Anggaran bonus disimpan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-bn-accrue]', (x, e, { W }) => W(async () => { const y = x.dataset.bnAccrue, upTo = y === todayISO().slice(0, 4) ? todayISO() : `${y}-12-31`, ops = bonusAccrualOps(y, upTo); if (!ops.length) return toast('Cadangan sudah lengkap s.d. bulan ini');
    if (!await closeGuard(ops.map(o => o.data.date))) return; try { await commitBatch(ops, 'Cadangan bonus'); toast(`Cadangan ${ops.length} bulan dibukukan`); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-bn-use]', (x, e, { W }) => W(async () => { const ops = bonusUseOps(x.dataset.bnUse); if (!ops.length) return toast('Belum ada bonus KPI yang dibayar melebihi pemakaian cadangan');
    try { await commitBatch(ops, 'Pakai cadangan bonus'); toast(`Cadangan dipakai ${money(ops[0].data.lines[0].debit)}`); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
);
document.addEventListener('submit', e => {
  const f = e.target; if (!f.matches?.('[data-ros-f],[data-bn-f]')) return; e.preventDefault();
  location.hash = f.matches('[data-ros-f]') ? `#/roster?m=${f.m.value}` : `#/benefits?y=${f.y.value}`;
});
