'use strict';
/* =========================================================
   Absensi, cuti, lembur → penggajian, THR otomatis, portal karyawan
   attendance: { id: att-<emp>-<date>, employeeId, date, status, in, out, otHours, otKind (workday|holiday), note }
   leaves:     { employeeId, type, from, to, days, reason, status (pending|approved|rejected) }
   ========================================================= */
const ATT_STATUS = { present: 'Hadir', absent: 'Alpa', sick: 'Sakit', permit: 'Izin', leave: 'Cuti', holiday: 'Libur' };
const LEAVE_TYPE = { annual: 'Cuti tahunan', sick: 'Sakit', unpaid: 'Cuti tanpa upah', special: 'Cuti khusus', permit: 'Izin' };
const hrCfg = () => Object.assign({ annualLeave: 12, workDays: [1, 2, 3, 4, 5], holidays: [], deductAbsent: true, thrDate: '' }, DB.company.hr || {});
const isWorkDay = (iso, h = hrCfg()) => h.workDays.includes(parseISO(iso).getDay()) && !(h.holidays || []).includes(iso);
function workDaysIn(from, to) { let n = 0; for (let d = from; d <= to; d = addDays(d, 1)) if (isWorkDay(d)) n++; return n; }
const attId = (empId, date) => `att-${empId}-${date}`;
/* Status per hari: catatan absensi, lalu cuti disetujui, lalu kosong */
function dayStatus(empId, date) {
  const a = byId('attendance', attId(empId, date));
  if (a) return a;
  const lv = DB.leaves.find(l => l.employeeId === empId && l.status === 'approved' && l.from <= date && l.to >= date);
  if (lv && isWorkDay(date)) return { status: lv.type === 'sick' ? 'sick' : lv.type === 'permit' ? 'permit' : 'leave', leaveType: lv.type, fromLeave: true };
  return null;
}
/* Upah lembur per jam = 1/173 × (gaji pokok + tunjangan tetap) — Kepmenaker 102/2004 */
const otHourly = e => (num(e.base) + num(e.allowance)) / 173;
function otMultiplier(hours, kind) {
  const h = Math.max(0, num(hours)); let m = 0;
  if (kind === 'holiday') { m += Math.min(h, 8) * 2; if (h > 8) m += Math.min(h - 8, 1) * 3; if (h > 9) m += Math.min(h - 9, 3) * 4; }
  else { m += Math.min(h, 1) * 1.5; if (h > 1) m += (h - 1) * 2; }
  return m;
}
/* Ringkasan satu karyawan dalam rentang tanggal */
function attSummary(e, from, to) {
  const out = { present: 0, absent: 0, sick: 0, permit: 0, leave: 0, unpaid: 0, holiday: 0, otHours: 0, otPay: 0, workDays: 0, unrecorded: 0 };
  const start = e.joinDate && e.joinDate > from ? e.joinDate : from;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const wd = isWorkDay(d); if (wd) out.workDays++;
    if (d < start) continue;
    const s = dayStatus(e.id, d);
    if (!s) { if (wd && d <= todayISO()) out.unrecorded++; continue; }
    out[s.status] = (out[s.status] || 0) + 1;
    if (s.leaveType === 'unpaid') out.unpaid++;
    if (num(s.otHours)) { out.otHours += num(s.otHours); out.otPay += otMultiplier(s.otHours, s.otKind || (wd ? 'workday' : 'holiday')) * otHourly(e); }
  }
  out.otPay = Math.round(out.otPay);
  // potongan: alpa + cuti tanpa upah, per hari kerja dari (pokok + tunjangan tetap)
  out.deduct = hrCfg().deductAbsent && out.workDays ? Math.round((num(e.base) + num(e.allowance)) / out.workDays * (out.absent + out.unpaid)) : 0;
  return out;
}
/* THR keagamaan (Permenaker 6/2016): masa kerja ≥ 12 bulan = 1 bulan upah; ≥ 1 bulan = masa kerja/12 × upah */
function thrFor(e, date) {
  if (!e.joinDate || e.joinDate > date) return { months: 0, amount: 0 };
  const j = parseISO(e.joinDate), d = parseISO(date);
  let months = (d.getFullYear() - j.getFullYear()) * 12 + d.getMonth() - j.getMonth();
  if (d.getDate() < j.getDate()) months--;
  const wage = num(e.base) + num(e.allowance);
  if (months < 1) return { months: Math.max(0, months), amount: 0 };
  return { months, amount: months >= 12 ? wage : Math.round(wage * months / 12) };
}
function leaveUsedDays(empId, year) { return sum(DB.leaves.filter(l => l.employeeId === empId && l.type === 'annual' && l.status === 'approved' && l.from.startsWith(year)), l => num(l.days)); }
const leaveQuota = e => num(e.leaveQuota) || hrCfg().annualLeave;

/* ---------- Penggajian: isi lembur, potongan absen, THR ---------- */
PAYRUN_EXT.push({
  tools: () => `<button class="btn sm" type="button" data-fill-att>${icon('repeat', 14)} Isi lembur &amp; potongan dari absensi</button><button class="btn sm" type="button" data-fill-thr>Hitung THR</button>`,
  bind: (f, { recalc, period }) => {
    const ba = $('[data-fill-att]', f), bt = $('[data-fill-thr]', f);
    if (ba) ba.onclick = () => {
      const p = period(), from = p + '-01', to = monthEnd(from); let n = 0;
      for (const tr of $$('tr[data-emp]', f)) {
        const e = byId('employees', tr.dataset.emp); if (!e) continue;
        const s = attSummary(e, from, to);
        if (!s.otPay && !s.deduct) continue;
        $('[name=overtime]', tr).value = s.otPay || ''; $('[name=deduct]', tr).value = s.deduct || '';
        $('[data-inc]', tr).checked = true; n++;
      }
      recalc(); toast(n ? `Lembur/potongan ${n} karyawan diisi dari absensi ${periodLabel(p)}` : 'Tidak ada lembur atau ketidakhadiran tercatat');
    };
    if (bt) bt.onclick = async () => {
      const v = await promptDialog('Tanggal hari raya (THR dihitung dari masa kerja s/d tanggal ini):', { title: 'Hitung THR', type: 'date', value: hrCfg().thrDate || todayISO() });
      if (!v) return; let n = 0, tot = 0;
      for (const tr of $$('tr[data-emp]', f)) {
        const e = byId('employees', tr.dataset.emp); if (!e) continue;
        const t = thrFor(e, v); if (!t.amount) continue;
        $('[name=bonus]', tr).value = num($('[name=bonus]', tr).value) + t.amount; $('[data-inc]', tr).checked = true; n++; tot += t.amount;
      }
      recalc(); toast(n ? `THR ${n} karyawan (${money(tot)}) ditambahkan ke kolom Bonus/THR` : 'Tidak ada karyawan yang berhak THR (masa kerja < 1 bulan)');
    };
  },
});

/* ---------- Halaman Absensi ---------- */
function pageAttendance(params) {
  const month = params.m || todayISO().slice(0, 7), from = month + '-01', to = monthEnd(from);
  const emps = DB.employees.filter(e => e.active !== false).sort((a, b) => a.name.localeCompare(b.name));
  const rows = emps.map(e => ({ e, s: attSummary(e, from, to) }));
  return pageHead('Absensi', `${can('admin') ? `<button class="btn" data-hr-settings>${icon('gear', 16)} Pengaturan HR</button><button class="btn" data-att-import>${icon('upload', 16)} Impor mesin absen</button>` : ''}<button class="btn primary" data-att-day>${icon('plus', 16)} Input absensi harian</button>`) + tabs(PAY_TABS, '#/attendance') +
    `<div class="filters" data-filters>${field('Bulan', `<input class="input" type="month" name="m" value="${month}">`)}<p class="muted small" style="align-self:end">Hari kerja: ${workDaysIn(from, to)} · lembur dihitung 1/173 × (gaji pokok + tunjangan tetap) sesuai Kepmenaker 102/2004 · karyawan dapat absen sendiri lewat portal karyawan.</p></div>` +
    dataTable([
      { h: 'Karyawan', f: x => `<b>${esc(x.e.name)}</b><div class="muted small">${esc(x.e.dept || x.e.position || '')}</div>` },
      ...['present', 'sick', 'permit', 'leave', 'absent'].map(k => ({ h: ATT_STATUS[k], cls: 'num', f: x => x.s[k] || '' })),
      { h: 'Belum dicatat', cls: 'num', f: x => x.s.unrecorded ? `<span class="muted">${x.s.unrecorded}</span>` : '' },
      { h: 'Lembur (jam)', cls: 'num', f: x => x.s.otHours ? _nf.format(x.s.otHours) : '' },
      { h: 'Upah lembur', cls: 'num', f: x => x.s.otPay ? money(x.s.otPay) : '' },
      { h: 'Potongan absen', cls: 'num', f: x => x.s.deduct ? money(x.s.deduct) : '' },
      { h: '', cls: 'right', f: x => `<button class="btn sm link" data-att-emp="${x.e.id}" data-m="${month}">Rincian</button>` },
    ], rows, { empty: 'Belum ada karyawan aktif.' });
}
function openAttendanceDay(date = todayISO()) {
  const emps = DB.employees.filter(e => e.active !== false).sort((a, b) => a.name.localeCompare(b.name));
  const row = e => { const a = dayStatus(e.id, date) || {}; return `<tr data-e="${e.id}"><td>${esc(e.name)}${a.fromLeave ? ' <span class="pill">dari cuti</span>' : ''}</td><td><select class="input" name="status"><option value="">—</option>${Object.entries(ATT_STATUS).map(([k, l]) => `<option value="${k}" ${(a.status || '') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
    <td><input class="input" type="time" name="in" value="${esc(a.in || '')}"></td><td><input class="input" type="time" name="out" value="${esc(a.out || '')}"></td>
    <td><input class="input num" type="number" step="0.5" min="0" max="12" name="otHours" value="${num(a.otHours) || ''}" style="width:80px"></td><td><select class="input" name="otKind"><option value="workday" ${a.otKind !== 'holiday' ? 'selected' : ''}>Hari kerja</option><option value="holiday" ${a.otKind === 'holiday' ? 'selected' : ''}>Libur/istirahat</option></select></td><td><input class="input" name="note" value="${esc(a.note || '')}"></td></tr>`; };
  const m = openModal({ title: 'Absensi harian', size: 'xl', body: `<form onsubmit="return false"><div class="filters">${field('Tanggal', `<input class="input" type="date" name="date" value="${date}">`)}<button class="btn sm" type="button" data-all-present>Semua hadir</button><span class="muted small" style="align-self:end">${isWorkDay(date) ? 'Hari kerja' : 'Bukan hari kerja (lembur dihitung tarif libur)'}</span></div>
    <table class="table compact"><thead><tr><th>Karyawan</th><th>Status</th><th>Masuk</th><th>Pulang</th><th>Lembur (jam)</th><th>Jenis lembur</th><th>Catatan</th></tr></thead><tbody>${emps.map(row).join('')}</tbody></table></form>`,
    footer: `<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>` });
  const f = $('form', m.el);
  f.date.onchange = () => { m.close(); openAttendanceDay(f.date.value); };
  $('[data-all-present]', f).onclick = () => $$('[name=status]', f).forEach(s => { if (!s.value) s.value = 'present'; });
  $('[data-ok]', m.el).onclick = async () => {
    const ops = [];
    for (const tr of $$('tr[data-e]', f)) {
      const eid = tr.dataset.e, id = attId(eid, date), old = byId('attendance', id), v = n => $(`[name=${n}]`, tr).value;
      if (!v('status') && !v('in') && !num(v('otHours'))) { if (old) ops.push({ coll: 'attendance', id, delete: true }); continue; }
      const rec = Object.assign({}, old || { id, employeeId: eid, date }, { status: v('status') || 'present', in: v('in'), out: v('out'), otHours: num(v('otHours')), otKind: v('otKind'), note: v('note').trim() });
      if (!old || JSON.stringify(old) !== JSON.stringify(rec)) ops.push({ coll: 'attendance', data: rec });
    }
    if (!ops.length) { m.close(); return; }
    try { await commitBatch(ops, `Absensi ${fmtDate(date)}`); toast('Absensi tersimpan'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openAttendanceEmp(empId, month) {
  const e = byId('employees', empId); if (!e) return;
  const from = month + '-01', to = monthEnd(from), days = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  openModal({ title: `Absensi ${esc(e.name)} · ${periodLabel(month)}`, size: 'lg', body: `<table class="table compact"><thead><tr><th>Tanggal</th><th>Status</th><th>Masuk</th><th>Pulang</th><th class="num">Lembur</th><th>Catatan</th></tr></thead><tbody>${days.map(d => { const a = dayStatus(e.id, d) || {}; return `<tr class="${isWorkDay(d) ? '' : 'muted'}"><td>${fmtDate(d)} <span class="muted small">${DAYS_SHORT[parseISO(d).getDay()]}</span></td><td>${a.status ? esc(ATT_STATUS[a.status]) + (a.fromLeave ? ' <span class="muted small">(pengajuan)</span>' : '') : ''}</td><td>${esc(a.in || '')}</td><td>${esc(a.out || '')}</td><td class="num">${num(a.otHours) || ''}</td><td>${esc(a.note || '')}</td></tr>`; }).join('')}</tbody></table>`, footer: '<button class="btn primary" data-close>Tutup</button>' });
}
const DAYS_SHORT = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
/* Impor CSV mesin absen: NIP/nama, tanggal, jam masuk, jam pulang (kolom dikenali dari judul) */
function parseAttendanceCSV(text) {
  const rows = parseCSV(text).filter(r => r.some(c => String(c).trim()));
  if (rows.length < 2) return { recs: [], errors: ['File kosong'] };
  const head = rows[0].map(h => String(h).toLowerCase());
  const col = re => head.findIndex(h => re.test(h));
  const ci = { who: col(/nip|no\.? ?(karyawan|pegawai)|id|nama|name/), date: col(/tanggal|date|tgl/), in: col(/masuk|in\b|check ?in|datang/), out: col(/pulang|out\b|check ?out/) };
  if (ci.who < 0 || ci.date < 0) return { recs: [], errors: ['Kolom NIP/nama dan tanggal wajib ada'] };
  const recs = [], errors = [];
  const normD = s => { s = String(s).trim(); let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`; m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : ''; };
  const normT = s => { const m = String(s || '').match(/(\d{1,2})[:.](\d{2})/); return m ? `${m[1].padStart(2, '0')}:${m[2]}` : ''; };
  rows.slice(1).forEach((r, i) => {
    const who = String(r[ci.who] || '').trim().toLowerCase();
    const e = DB.employees.find(x => String(x.employeeNo || '').toLowerCase() === who) || DB.employees.find(x => x.name.toLowerCase() === who);
    const date = normD(r[ci.date]);
    if (!e || !date) { errors.push(`Baris ${i + 2}: ${!e ? 'karyawan "' + r[ci.who] + '" tidak dikenal' : 'tanggal tidak valid'}`); return; }
    recs.push({ e, date, in: ci.in >= 0 ? normT(r[ci.in]) : '', out: ci.out >= 0 ? normT(r[ci.out]) : '' });
  });
  return { recs, errors };
}
function openAttendanceImport() {
  const m = openModal({ title: 'Impor absensi dari mesin', size: 'md', body: `<p class="small">CSV dari mesin fingerprint/aplikasi absen dengan kolom <b>NIP</b> (atau nama), <b>tanggal</b>, <b>jam masuk</b>, <b>jam pulang</b>. Beberapa ketukan pada hari yang sama digabung (masuk paling awal, pulang paling akhir).</p><input type="file" class="input" accept=".csv,.txt" data-file><div data-prev></div>`, footer: `<button class="btn" data-close>Batal</button><button class="btn primary" data-ok disabled>Impor</button>` });
  let parsed = null;
  $('[data-file]', m.el).onchange = async ev => {
    const file = ev.target.files[0]; if (!file) return;
    parsed = parseAttendanceCSV(await file.text());
    $('[data-prev]', m.el).innerHTML = `<p><b>${parsed.recs.length}</b> catatan siap diimpor.</p>${parsed.errors.length ? `<div class="alert warn small">${parsed.errors.slice(0, 8).map(esc).join('<br>')}${parsed.errors.length > 8 ? '<br>…' : ''}</div>` : ''}`;
    $('[data-ok]', m.el).disabled = !parsed.recs.length;
  };
  $('[data-ok]', m.el).onclick = async () => {
    const by = new Map();
    for (const r of parsed.recs) {
      const id = attId(r.e.id, r.date), cur = by.get(id) || Object.assign({}, byId('attendance', id) || { id, employeeId: r.e.id, date: r.date, status: 'present' }, { source: 'import' });
      for (const t of [r.in, r.out].filter(Boolean)) { if (!cur.in || t < cur.in) cur.in = t; if (!cur.out || t > cur.out) cur.out = t; }
      if (cur.out && cur.out === cur.in && !r.out) cur.out = '';
      by.set(id, cur);
    }
    try { await commitBatch([...by.values()].map(data => ({ coll: 'attendance', data })), `Impor absensi: ${by.size} catatan`); toast(`${by.size} catatan absensi diimpor`); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openHRSettings() {
  const h = hrCfg();
  const m = openModal({ title: 'Pengaturan HR', size: 'md', body: `<form class="stack-form" onsubmit="return false">
    ${field('Jatah cuti tahunan (hari)', `<input class="input num" type="number" min="0" name="annualLeave" value="${h.annualLeave}">`)}
    <div class="field"><span>Hari kerja</span><div>${DAYS_SHORT.map((d, i) => `<label class="check"><input type="checkbox" name="wd${i}" ${h.workDays.includes(i) ? 'checked' : ''}> ${d}</label>`).join(' ')}</div></div>
    ${field('Hari libur nasional / cuti bersama (satu tanggal per baris, YYYY-MM-DD)', `<textarea class="input" name="holidays" rows="5">${esc((h.holidays || []).join('\n'))}</textarea>`)}
    ${field('Tanggal hari raya untuk THR (default)', `<input class="input" type="date" name="thrDate" value="${esc(h.thrDate || '')}">`)}
    <label class="check"><input type="checkbox" name="deductAbsent" ${h.deductAbsent ? 'checked' : ''}> Potong gaji untuk alpa &amp; cuti tanpa upah (per hari kerja)</label></form>`,
    footer: `<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>` });
  $('[data-ok]', m.el).onclick = async () => {
    const d = formData($('form', m.el));
    const holidays = d.holidays.split(/[\s,;]+/).map(x => x.trim()).filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x)).sort();
    const hr = { annualLeave: num(d.annualLeave), workDays: DAYS_SHORT.map((_, i) => i).filter(i => d['wd' + i]), holidays, thrDate: d.thrDate, deductAbsent: d.deductAbsent };
    try { await saveCompany(Object.assign({}, DB.company, { hr })); toast('Pengaturan HR disimpan'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

/* ---------- Cuti ---------- */
function pageLeaves() {
  const yr = todayISO().slice(0, 4);
  const pend = DB.leaves.filter(l => l.status === 'pending').sort((a, b) => a.from.localeCompare(b.from));
  const all = DB.leaves.slice().sort((a, b) => b.from.localeCompare(a.from)).slice(0, 100);
  const cols = [
    { h: 'Karyawan', f: l => esc(employeeName(l.employeeId)) },
    { h: 'Jenis', f: l => LEAVE_TYPE[l.type] || l.type },
    { h: 'Tanggal', f: l => fmtDate(l.from) + (l.to !== l.from ? ' – ' + fmtDate(l.to) : '') },
    { h: 'Hari kerja', cls: 'num', f: l => num(l.days) },
    { h: 'Alasan', f: l => esc(l.reason || '') + (l.via === 'portal' ? ' <span class="pill">portal</span>' : '') },
    { h: 'Status', f: l => statusPill({ pending: { key: 'open', label: 'Menunggu' }, approved: { key: 'paid', label: 'Disetujui' }, rejected: { key: 'overdue', label: 'Ditolak' } }[l.status] || { key: 'open', label: l.status }) + (l.rejectReason ? ` <span class="muted small">${esc(l.rejectReason)}</span>` : '') },
    { h: '', cls: 'right', f: l => l.status === 'pending' && can('admin') ? `<button class="btn sm primary" data-lv-ok="${l.id}">Setujui</button> <button class="btn sm" data-lv-no="${l.id}">Tolak</button>` : can('write') ? `<button class="btn sm link" data-lv-edit="${l.id}">Ubah</button>` : '' },
  ];
  if (isRemote() && can('admin')) afterRender(bindLoanRequests);
  return pageHead('Cuti &amp; Izin', `<button class="btn primary" data-lv-new>${icon('plus', 16)} Catat cuti</button>`) + tabs(PAY_TABS, '#/leaves') +
    `<h3 class="section-title">Menunggu persetujuan (${pend.length})</h3>` + dataTable(cols, pend, { empty: 'Tidak ada pengajuan yang menunggu.' }) +
    `<h3 class="section-title">Sisa cuti tahunan ${yr}</h3>` + dataTable([
      { h: 'Karyawan', f: e => esc(e.name) }, { h: 'Jatah', cls: 'num', f: e => leaveQuota(e) }, { h: 'Terpakai', cls: 'num', f: e => leaveUsedDays(e.id, yr) }, { h: 'Sisa', cls: 'num', f: e => `<b>${leaveQuota(e) - leaveUsedDays(e.id, yr)}</b>` },
    ], DB.employees.filter(e => e.active !== false)) +
    '<div data-loanreq></div>' +
    `<h3 class="section-title">Riwayat</h3>` + dataTable(cols, all, { empty: 'Belum ada catatan cuti.' });
}
function openLeaveForm(id) {
  const src = id ? byId('leaves', id) : null;
  const l = src ? structuredClone(src) : { employeeId: '', type: 'annual', from: todayISO(), to: todayISO(), reason: '', status: 'approved' };
  const m = openModal({ title: src ? 'Ubah cuti' : 'Catat cuti / izin', size: 'md', body: `<form class="grid g2" onsubmit="return false">
    ${field('Karyawan *', `<select class="input" name="employeeId">${options(activeOnly(DB.employees, l.employeeId), l.employeeId, { blank: 'Pilih karyawan' })}</select>`)}${field('Jenis', `<select class="input" name="type">${Object.entries(LEAVE_TYPE).map(([k, v]) => `<option value="${k}" ${l.type === k ? 'selected' : ''}>${v}</option>`).join('')}</select>`)}
    ${field('Dari', `<input class="input" type="date" name="from" value="${l.from}">`)}${field('Sampai', `<input class="input" type="date" name="to" value="${l.to}">`)}
    ${field('Alasan', `<input class="input" name="reason" value="${esc(l.reason || '')}">`, 'span2')}<p class="muted small span2" data-days></p></form>`,
    footer: `${src ? '<button class="btn danger" data-dellv>Hapus</button><div class="grow"></div>' : ''}<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>` });
  const f = $('form', m.el);
  const days = () => { const n = f.from.value && f.to.value >= f.from.value ? workDaysIn(f.from.value, f.to.value) : 0; $('[data-days]', f).textContent = `${n} hari kerja`; return n; };
  f.addEventListener('input', days); days();
  const del = $('[data-dellv]', m.el); if (del) del.onclick = async () => { try { await delRecord('leaves', id); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
  $('[data-ok]', m.el).onclick = async () => {
    const d = formData(f), n = days();
    if (!d.employeeId || !n) { toast('Pilih karyawan dan rentang tanggal berisi hari kerja', 'err'); return; }
    const e = byId('employees', d.employeeId);
    if (d.type === 'annual' && leaveUsedDays(e.id, d.from.slice(0, 4)) - (src?.status === 'approved' && src.type === 'annual' ? num(src.days) : 0) + n > leaveQuota(e) && !await confirmDialog(`Cuti tahunan ${esc(e.name)} melebihi jatah (${leaveQuota(e)} hari). Tetap simpan?`, { okText: 'Simpan' })) return;
    const out = Object.assign(src || { id: uid(), status: can('admin') ? 'approved' : 'pending', requestedAt: new Date().toISOString() }, { employeeId: d.employeeId, type: d.type, from: d.from, to: d.to, days: n, reason: d.reason });
    if (out.status === 'approved' && !out.approvedBy) out.approvedBy = API.user?.name || 'Admin';
    try { await putRecord('leaves', out); toast('Cuti tersimpan'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
async function decideLeave(id, ok) {
  const l = byId('leaves', id); if (!l) return;
  let reason = '';
  if (!ok) { reason = await promptDialog('Alasan penolakan (terlihat di portal karyawan):', { title: 'Tolak cuti' }); if (reason == null) return; }
  try { await putRecord('leaves', Object.assign({}, l, { status: ok ? 'approved' : 'rejected', approvedBy: API.user?.name || 'Admin', decidedAt: new Date().toISOString(), rejectReason: reason })); toast(ok ? 'Cuti disetujui' : 'Cuti ditolak'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
}
/* Pengajuan kasbon dari portal karyawan */
async function bindLoanRequests(root) {
  const box = $('[data-loanreq]', root); if (!box) return;
  let list; try { list = (await apiFetch('GET', '/loan-requests')).requests.filter(x => x.status === 'new'); } catch (_) { return; }
  if (!list.length) return;
  box.innerHTML = `<h3 class="section-title">Pengajuan kasbon dari portal (${list.length})</h3>` + dataTable([
    { h: 'Tanggal', f: x => fmtDate(x.date) }, { h: 'Karyawan', f: x => esc(employeeName(x.employeeId)) }, { h: 'Keperluan', f: x => esc(x.memo) },
    { h: 'Jumlah', cls: 'num', f: x => money(x.amount) }, { h: 'Cicilan', cls: 'num', f: x => x.installment ? money(x.installment) : 'sekaligus' }, { h: 'Sisa kasbon saat ini', cls: 'num', f: x => money(empLoanLeft(x.employeeId)) },
    { h: '', cls: 'right', f: x => `<button class="btn sm primary" data-lr-ok="${x.id}">Cairkan</button> <button class="btn sm" data-lr-no="${x.id}">Tolak</button>` },
  ], list);
  box.onclick = async e => {
    const ok = e.target.closest('[data-lr-ok]'), no = e.target.closest('[data-lr-no]');
    const x = list.find(i => i.id === (ok || no)?.dataset[ok ? 'lrOk' : 'lrNo']); if (!x) return;
    if (ok) {
      if (!await confirmDialog(`Cairkan kasbon ${money(x.amount)} untuk ${esc(employeeName(x.employeeId))} dari ${esc(acctName(firstBank()))} hari ini?`, { okText: 'Cairkan' })) return;
      const loan = { id: uid(), number: nextNumber('employeeLoan'), date: todayISO(), employeeId: x.employeeId, amount: x.amount, installment: x.installment || '', payAcct: firstBank(), memo: x.memo, repayments: [], created: new Date().toISOString() };
      try { await saveTxn('employeeLoan', loan); await apiFetch('PUT', '/loan-requests/' + x.id, { status: 'processed', loanId: loan.id }); toast('Kasbon dicairkan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
    } else {
      const reason = await promptDialog('Alasan penolakan:', { title: 'Tolak kasbon' }); if (reason == null) return;
      try { await apiFetch('PUT', '/loan-requests/' + x.id, { status: 'rejected', reason }); toast('Pengajuan ditolak'); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
    }
  };
}

/* ---------- Portal karyawan (tautan + PIN) ---------- */
async function openEmployeePortal(empId, pin) {
  const e = byId('employees', empId); if (!e) return;
  let r; try { r = await apiFetch('POST', '/eportal', pin ? { employeeId: empId, pin } : { employeeId: empId }); } catch (err) { toast(errMsg(err), 'err'); return; }
  const url = location.origin + r.url;
  const m = openModal({ title: 'Portal karyawan · ' + esc(e.name), size: 'md', body: `<p class="small">Karyawan dapat absen masuk/pulang, melihat slip gaji, mengajukan cuti, klaim biaya (dengan foto bukti), dan kasbon. Akses memakai tautan ini <b>dan</b> PIN 6 digit.</p>
    <div class="input-group"><input class="input" readonly value="${esc(url)}"><button class="btn" data-copy>Salin</button></div>
    <form class="filters" onsubmit="return false" style="margin-top:12px">${field(r.pinSet ? 'PIN baru (kosong = tetap)' : 'Atur PIN 6 digit *', '<input class="input" name="pin" inputmode="numeric" maxlength="6" pattern="\\d{6}" autocomplete="off">')}<button class="btn" data-pin>Simpan PIN</button><button class="btn sm link" type="button" data-gen>Buat acak</button></form>
    <p class="muted small">PIN ${r.pinSet ? 'sudah diatur' : '<b>belum diatur</b>'} · dibuka ${r.views || 0} kali. Sampaikan PIN terpisah dari tautan.</p>`,
    footer: `<button class="btn danger" data-rotate>Buat tautan baru</button><div class="grow"></div>${e.phone ? `<a class="btn" target="_blank" rel="noopener" href="https://wa.me/${waNumber(e.phone)}?text=${encodeURIComponent('Portal karyawan ' + DB.company.name + ': ' + url)}">WhatsApp</a>` : ''}<button class="btn primary" data-close>Selesai</button>` });
  $('[data-copy]', m.el).onclick = () => navigator.clipboard?.writeText(url).then(() => toast('Tautan disalin'));
  $('[data-gen]', m.el).onclick = () => { $('[name=pin]', m.el).value = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0'); };
  $('[data-pin]', m.el).onclick = async () => { const p = $('[name=pin]', m.el).value; if (!/^\d{6}$/.test(p)) { toast('PIN harus 6 digit', 'err'); return; } m.close(); await openEmployeePortal(empId, p); toast('PIN disimpan: ' + p); };
  $('[data-rotate]', m.el).onclick = async () => { if (!await confirmDialog('Tautan lama tidak berlaku dan semua sesi keluar. Lanjutkan?', { okText: 'Buat baru' })) return; try { await apiFetch('POST', '/eportal', { employeeId: empId, rotate: true }); m.close(); openEmployeePortal(empId); } catch (err) { toast(errMsg(err), 'err'); } };
}

/* ---------- Laporan ---------- */
REPORTS.push({ group: 'SDM', items: [
  ['attendance', 'Rekap Absensi & Lembur', 'Kehadiran, sakit, izin, cuti, alpa, jam & upah lembur, potongan absen per karyawan.'],
  ['leave_balance', 'Saldo Cuti Tahunan', 'Jatah, terpakai, dan sisa cuti tahunan per karyawan.'],
  ['thr', 'Perhitungan THR', 'THR keagamaan per karyawan berdasarkan masa kerja s/d tanggal hari raya.'],
] });
Object.assign(REPORT_META, { attendance: { title: 'Rekap Absensi & Lembur', desc: '' }, leave_balance: { title: 'Saldo Cuti Tahunan', desc: '' }, thr: { title: 'Perhitungan THR', desc: '' } });
Object.assign(REPORT_EXT, {
  attendance(r, { range }) {
    const rows = DB.employees.filter(e => e.active !== false).map(e => ({ e, s: attSummary(e, range.from, range.to) }));
    const cols = [{ h: 'Karyawan', f: x => esc(x.e.name) }, ...['present', 'sick', 'permit', 'leave', 'absent'].map(k => ({ h: ATT_STATUS[k], cls: 'num', f: x => x.s[k] || 0 })), { h: 'Lembur (jam)', cls: 'num', f: x => x.s.otHours }, { h: 'Upah lembur', cls: 'num', f: x => money(x.s.otPay, false) }, { h: 'Potongan absen', cls: 'num', f: x => money(x.s.deduct, false) }];
    r.html = gridTable(cols, rows); r.csv = gridCSV(cols, rows);
  },
  leave_balance(r, { range }) {
    const yr = range.to.slice(0, 4);
    const rows = DB.employees.filter(e => e.active !== false).map(e => ({ e, q: leaveQuota(e), u: leaveUsedDays(e.id, yr) }));
    const cols = [{ h: 'Karyawan', f: x => esc(x.e.name) }, { h: 'Jatah ' + yr, cls: 'num', f: x => x.q }, { h: 'Terpakai', cls: 'num', f: x => x.u }, { h: 'Sisa', cls: 'num', f: x => x.q - x.u }];
    r.html = gridTable(cols, rows); r.csv = gridCSV(cols, rows);
  },
  thr(r, { range }) {
    const date = hrCfg().thrDate || range.to;
    const rows = DB.employees.filter(e => e.active !== false).map(e => ({ e, ...thrFor(e, date) }));
    const cols = [{ h: 'Karyawan', f: x => esc(x.e.name) }, { h: 'Mulai bekerja', f: x => x.e.joinDate ? fmtDate(x.e.joinDate) : '—' }, { h: 'Masa kerja (bulan)', cls: 'num', f: x => x.months }, { h: 'Upah sebulan', cls: 'num', f: x => money(num(x.e.base) + num(x.e.allowance), false) }, { h: 'THR', cls: 'num', f: x => money(x.amount, false) }];
    r.html = `<p class="muted small">Per tanggal hari raya ${fmtDateLong(date)} (ubah di Pengaturan HR). Masa kerja ≥ 12 bulan: 1 bulan upah; 1–12 bulan: proporsional.</p>` + gridTable(cols, rows, `<tr class="k-grand"><td>Total</td><td></td><td></td><td></td><td class="num">${money(sum(rows, x => x.amount), false)}</td></tr>`);
    r.csv = gridCSV(cols, rows);
  },
});

CLICK_EXT.push(
  ['[data-att-day]', (x, e, { W }) => W(() => openAttendanceDay())],
  ['[data-att-emp]', x => { openAttendanceEmp(x.dataset.attEmp, x.dataset.m); return true; }],
  ['[data-att-import]', (x, e, { A }) => A(() => openAttendanceImport())],
  ['[data-hr-settings]', (x, e, { A }) => A(() => openHRSettings())],
  ['[data-lv-new]', (x, e, { W }) => W(() => openLeaveForm(null))],
  ['[data-lv-edit]', (x, e, { W }) => W(() => openLeaveForm(x.dataset.lvEdit))],
  ['[data-lv-ok]', (x, e, { A }) => A(() => decideLeave(x.dataset.lvOk, true))],
  ['[data-lv-no]', (x, e, { A }) => A(() => decideLeave(x.dataset.lvNo, false))],
  ['[data-eportal]', (x, e, { A }) => A(() => openEmployeePortal(x.dataset.eportal))],
);
