'use strict';
/* =========================================================
   Batch AL (SDM) — Rekrutmen & KPI
   1. Lowongan, pipeline pelamar per tahap, rekrut → data karyawan + checklist onboarding
   2. KPI per karyawan (bobot, target, realisasi), peringkat, simulasi bonus dari pool → masuk penggajian
   ========================================================= */
const RC_STAGE = { applied: 'Melamar', screen: 'Seleksi berkas', interview: 'Wawancara', offer: 'Penawaran', hired: 'Diterima', rejected: 'Ditolak' };
const RC_FLOW = ['applied', 'screen', 'interview', 'offer', 'hired'];
const ONBOARD_DEFAULT = ['Kontrak kerja (PKWT/PKWTT) ditandatangani', 'Fotokopi KTP, NPWP & KK diterima', 'Didaftarkan BPJS Kesehatan & Ketenagakerjaan', 'Rekening bank untuk gaji', 'Perangkat kerja & akun sistem', 'Orientasi & pengenalan tim'];

/* Statistik rekrutmen per lowongan: jumlah per tahap, konversi, rata-rata hari sampai diterima */
function recruitStats(jobId) {
  const A = DB.applicants.filter(a => !jobId || a.jobId === jobId), reached = k => A.filter(a => a.stage === k || (RC_FLOW.indexOf(a.stage) >= RC_FLOW.indexOf(k) && a.stage !== 'rejected') || (a.stage === 'rejected' && RC_FLOW.indexOf(a.lastStage || 'applied') >= RC_FLOW.indexOf(k))).length;
  const hired = A.filter(a => a.stage === 'hired' && a.hiredDate && a.date);
  return { total: A.length, funnel: RC_FLOW.map(k => [k, reached(k)]), hired: hired.length, days: hired.length ? Math.round(sum(hired, a => daysBetween(a.date, a.hiredDate)) / hired.length) : null,
    sources: Object.entries(A.reduce((m, a) => (m[a.source || 'Lainnya'] = (m[a.source || 'Lainnya'] || 0) + 1, m), {})).sort((a, b) => b[1] - a[1]) };
}
function pageRecruit(params) {
  const w = can('write'), jobs = DB.jobs.slice().sort((a, b) => (a.status === 'closed') - (b.status === 'closed') || String(b.opened).localeCompare(String(a.opened)));
  const job = params.job ? byId('jobs', params.job) : null, head = pageHead('Rekrutmen', w ? `<button class="btn" data-vac>${icon('plus', 16)} Lowongan</button><button class="btn primary" data-appl>${icon('plus', 16)} Pelamar</button>` : '', 'Lowongan kerja, pelamar per tahap seleksi, penawaran, dan penerimaan karyawan baru lengkap dengan checklist onboarding.') + tabs(PAY_TABS, '#/recruit');
  const St = recruitStats(job?.id);
  const jobSel = `<div class="filters"><select class="input" data-rc-job><option value="">Semua lowongan</option>${jobs.map(j => `<option value="${j.id}" ${j.id === job?.id ? 'selected' : ''}>${esc(j.title)}${j.status === 'closed' ? ' (ditutup)' : ''}</option>`).join('')}</select>${job && w ? `<button class="btn ghost" data-vac="${job.id}">Ubah lowongan</button>` : ''}</div>`;
  const A = DB.applicants.filter(a => !job || a.jobId === job.id);
  const card = a => `<div class="opp-card" data-appl="${a.id}"><b>${esc(a.name)}</b><div class="muted small">${esc(byId('jobs', a.jobId)?.title || '')}</div><div class="small">${'★'.repeat(num(a.rating))}${'☆'.repeat(5 - num(a.rating))} · ${fmtDate(a.date)}</div>${w && !['hired', 'rejected'].includes(a.stage) ? `<div class="row" style="gap:4px">${a.stage === 'offer' ? `<button class="btn sm primary" data-hire="${a.id}">Rekrut</button>` : `<button class="btn sm" data-rc-mv="${a.id}|next">Lanjut ›</button>`}<button class="btn sm ghost" data-rc-mv="${a.id}|rejected">Tolak</button></div>` : ''}${a.employeeId ? `<div class="small"><a href="#/employees">→ karyawan</a></div>` : ''}</div>`;
  return head + jobSel + `<div class="kpis row"><div class="kpi"><span>Lowongan terbuka</span><b>${DB.jobs.filter(j => j.status !== 'closed').length}</b></div><div class="kpi"><span>Pelamar</span><b>${St.total}</b></div><div class="kpi"><span>Diterima</span><b>${St.hired}</b></div><div class="kpi"><span>Rata-rata waktu rekrut</span><b>${St.days == null ? '—' : St.days + ' hari'}</b></div></div>` +
    `<div class="kanban">${Object.entries(RC_STAGE).map(([k, l]) => { const L = A.filter(a => a.stage === k); return `<div class="kan-col"><div class="kan-head"><b>${l} </b><span class="muted">${L.length}</span></div>${L.map(card).join('') || '<div class="muted small">—</div>'}</div>`; }).join('')}</div>` +
    `<div class="grid g2"><div class="card"><h3>Corong seleksi</h3><table class="rpt"><tbody>${St.funnel.map(([k, n]) => `<tr><td>${RC_STAGE[k]}</td><td class="num">${n}</td><td style="width:50%"><div class="ag-bar"><i style="width:${St.total ? n / St.total * 100 : 0}%;background:var(--brand)"></i></div></td></tr>`).join('')}</tbody></table></div>
      <div class="card"><h3>Sumber pelamar</h3><table class="rpt"><tbody>${St.sources.map(([s, n]) => `<tr><td>${esc(s)}</td><td class="num">${n}</td></tr>`).join('') || '<tr><td class="muted">—</td></tr>'}</tbody></table></div></div>` +
    `<div class="card"><h3>Onboarding berjalan</h3>${dataTable([{ h: 'Karyawan', f: e => esc(e.name) }, { h: 'Mulai', f: e => fmtDate(e.joinDate) }, { h: 'Progres', f: e => { const d = e.onboarding.filter(x => x.done).length; return `${d}/${e.onboarding.length}<div class="ag-bar"><i style="width:${d / e.onboarding.length * 100}%;background:var(--brand)"></i></div>`; } }, { h: '', cls: 'right', f: e => `<button class="btn sm link" data-onb="${e.id}">Checklist</button>` }],
      DB.employees.filter(e => (e.onboarding || []).length && e.onboarding.some(x => !x.done)), { empty: 'Tidak ada onboarding yang belum selesai.' })}</div>
    <p class="muted small">Data pelamar adalah data pribadi (UU PDP): simpan hanya selama diperlukan untuk seleksi dan hapus data pelamar yang ditolak sesuai kebijakan retensi.</p>`;
}
function openJob(id) {
  const j = id ? structuredClone(byId('jobs', id)) : { title: '', dept: '', openings: 1, salaryMin: '', salaryMax: '', status: 'open', opened: todayISO(), desc: '' };
  const m = openModal({ title: id ? j.title : 'Lowongan baru', body: `<form data-jf onsubmit="return false"><div class="grid g2">${field('Posisi *', `<input class="input" name="title" value="${esc(j.title)}">`)}${field('Departemen', `<input class="input" name="dept" value="${esc(j.dept || '')}">`)}
    ${field('Kebutuhan (orang)', `<input class="input num" type="number" name="openings" value="${j.openings}">`)}${field('Status', `<select class="input" name="status"><option value="open">Terbuka</option><option value="closed" ${j.status === 'closed' ? 'selected' : ''}>Ditutup</option></select>`)}
    ${field('Gaji minimum', `<input class="input num" type="number" name="salaryMin" value="${j.salaryMin}">`)}${field('Gaji maksimum', `<input class="input num" type="number" name="salaryMax" value="${j.salaryMax}">`)}</div>${field('Deskripsi & kualifikasi', `<textarea class="input" rows="4" name="desc">${esc(j.desc || '')}</textarea>`)}</form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => {
    const f = $('[data-jf]', m.el); if (!f.title.value.trim()) return toast('Isi nama posisi', 'err');
    try { await commitBatch([{ coll: 'jobs', data: { ...j, id: id || uid(), title: f.title.value.trim(), dept: f.dept.value.trim(), openings: num(f.openings.value) || 1, status: f.status.value, salaryMin: num(f.salaryMin.value), salaryMax: num(f.salaryMax.value), desc: f.desc.value } }], 'Lowongan'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openApplicant(id) {
  const jobs = DB.jobs.filter(j => j.status !== 'closed' || (id && byId('applicants', id).jobId === j.id)); if (!jobs.length) return toast('Buat lowongan dulu', 'err');
  const a = id ? structuredClone(byId('applicants', id)) : { jobId: currentRoute.params.job || jobs[0].id, name: '', email: '', phone: '', source: '', date: todayISO(), stage: 'applied', rating: 0, notes: '', offerSalary: '', startDate: '' };
  const m = openModal({ title: id ? a.name : 'Pelamar baru', body: `<form data-af onsubmit="return false"><div class="grid g2">${field('Nama *', `<input class="input" name="name" value="${esc(a.name)}">`)}${field('Lowongan', `<select class="input" name="jobId">${jobs.map(j => `<option value="${j.id}" ${j.id === a.jobId ? 'selected' : ''}>${esc(j.title)}</option>`).join('')}</select>`)}
    ${field('Email', `<input class="input" name="email" value="${esc(a.email || '')}">`)}${field('Telepon', `<input class="input" name="phone" value="${esc(a.phone || '')}">`)}${field('Sumber', `<input class="input" name="source" list="rc-src" value="${esc(a.source || '')}"><datalist id="rc-src"><option>Jobstreet</option><option>LinkedIn</option><option>Referensi karyawan</option><option>Media sosial</option><option>Walk-in</option></datalist>`)}${field('Tanggal melamar', `<input class="input" type="date" name="date" value="${a.date}">`)}
    ${field('Tahap', `<select class="input" name="stage">${Object.entries(RC_STAGE).map(([k, l]) => `<option value="${k}" ${k === a.stage ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}${field('Penilaian (0–5)', `<input class="input num" type="number" min="0" max="5" name="rating" value="${a.rating || 0}">`)}
    ${field('Gaji ditawarkan', `<input class="input num" type="number" name="offerSalary" value="${a.offerSalary || ''}">`)}${field('Rencana mulai kerja', `<input class="input" type="date" name="startDate" value="${a.startDate || ''}">`)}</div>${field('Catatan wawancara', `<textarea class="input" rows="3" name="notes">${esc(a.notes || '')}</textarea>`)}</form>`,
    footer: `${id ? '<button class="btn ghost danger" data-del>Hapus data pelamar</button>' : ''}<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>` });
  const f = $('[data-af]', m.el);
  $('[data-ok]', m.el).onclick = async () => {
    if (!f.name.value.trim()) return toast('Isi nama', 'err');
    const v = { ...a, id: id || uid(), name: f.name.value.trim(), jobId: f.jobId.value, email: f.email.value.trim(), phone: f.phone.value.trim(), source: f.source.value.trim(), date: f.date.value, stage: f.stage.value, rating: Math.max(0, Math.min(5, Math.round(num(f.rating.value)))), offerSalary: num(f.offerSalary.value), startDate: f.startDate.value, notes: f.notes.value };
    if (v.stage !== 'rejected') v.lastStage = v.stage;
    try { await commitBatch([{ coll: 'applicants', data: v }], 'Pelamar'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
  const del = $('[data-del]', m.el); if (del) del.onclick = async () => { if (!confirm('Hapus data pelamar ini?')) return; try { await commitBatch([{ coll: 'applicants', id, delete: true }], 'Hapus pelamar'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}
/* Karyawan baru dari pelamar: data dasar + checklist onboarding */
function hireOps(a, date = todayISO()) {
  const j = byId('jobs', a.jobId) || {}, e = { id: uid(), name: a.name, employeeNo: 'K-' + String(DB.employees.length + 1).padStart(3, '0'), nik: '', npwp: '', email: a.email || '', phone: a.phone || '', position: j.title || '', dept: j.dept || '', joinDate: a.startDate || date, ptkp: 'TK/0', base: num(a.offerSalary) || num(j.salaryMin), allowance: 0, bank: '', bankAcct: '', bpjsKes: true, bpjsTk: true, jp: true, active: true,
    onboarding: ONBOARD_DEFAULT.map(t => ({ task: t, done: false })), applicantId: a.id };
  const ops = [{ coll: 'employees', data: e }, { coll: 'applicants', data: { ...a, stage: 'hired', lastStage: 'hired', hiredDate: date, employeeId: e.id } }];
  const filled = DB.applicants.filter(x => x.jobId === a.jobId && x.stage === 'hired').length + 1;
  if (j.id && filled >= num(j.openings || 1)) ops.push({ coll: 'jobs', data: { ...j, status: 'closed', closedDate: date } });
  return ops;
}
function openOnboard(id) {
  const e = byId('employees', id), L = structuredClone(e.onboarding || []);
  const m = openModal({ title: 'Onboarding · ' + e.name, body: `<form data-ob onsubmit="return false">${L.map((x, i) => `<label class="check"><input type="checkbox" name="t${i}" ${x.done ? 'checked' : ''}> ${esc(x.task)}</label>`).join('')}${field('Tugas tambahan', '<input class="input" name="add" placeholder="mis. Pelatihan K3">')}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => {
    const f = $('[data-ob]', m.el), out = L.map((x, i) => ({ ...x, done: f['t' + i].checked, doneAt: f['t' + i].checked ? (x.doneAt || todayISO()) : '' })); if (f.add.value.trim()) out.push({ task: f.add.value.trim(), done: false });
    try { await commitBatch([{ coll: 'employees', data: { ...e, onboarding: out } }], 'Onboarding ' + e.name); m.close(); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  };
}

/* ---------------------------------------------------------
   2. KPI & bonus
   --------------------------------------------------------- */
const KPI_BANDS = [[110, 'A', 'Istimewa'], [100, 'B', 'Melebihi target'], [90, 'C', 'Sesuai harapan'], [75, 'D', 'Perlu perbaikan'], [-Infinity, 'E', 'Tidak memenuhi']];
const kpiCfg = () => ({ cap: 120, mult: { A: 1.5, B: 1.2, C: 1, D: 0.5, E: 0 }, tpl: [{ name: 'Target penjualan / output', weight: 50, target: 100, hb: true }, { name: 'Kehadiran (%)', weight: 20, target: 98, hb: true }, { name: 'Keluhan pelanggan', weight: 15, target: 2, hb: false }, { name: 'Penilaian perilaku (1–5)', weight: 15, target: 4, hb: true }], ...(DB.company.kpi || {}) });
/* Skor item: realisasi ÷ target (atau target ÷ realisasi bila semakin kecil semakin baik), dibatasi cap; total berbobot */
function kpiScore(items, cap = kpiCfg().cap) {
  const W = sum(items, i => num(i.weight)) || 1;
  const rows = items.map(i => { const t = num(i.target), a = num(i.actual); let s = i.hb === false ? (a <= 0 ? cap : t / a * 100) : (t ? a / t * 100 : 0); s = Math.max(0, Math.min(cap, s)); return { ...i, score: Math.round(s * 10) / 10, weighted: s * num(i.weight) / W }; });
  const total = Math.round(sum(rows, r => r.weighted) * 10) / 10, band = KPI_BANDS.find(b => total >= b[0]);
  return { rows, total, grade: band[1], label: band[2] };
}
/* Simulasi bonus: bobot = pengali peringkat × gaji pokok × bulan; dibagi proporsional agar total = pool (bila pool diisi) */
function bonusSim(period, pool, months = 1) {
  const c = kpiCfg(), R = DB.kpiReviews.filter(r => r.period === period).map(r => { const e = byId('employees', r.employeeId) || {}, S = kpiScore(r.items || [], c.cap); return { r, e, S, raw: num(c.mult[S.grade]) * num(e.base) * months }; });
  const tot = sum(R, x => x.raw), k = num(pool) > 0 && tot > 0 ? num(pool) / tot : 1; let acc = 0;
  const pos = R.filter(x => x.raw > 0);
  return R.map(x => { const last = pos.length && x === pos[pos.length - 1]; const b = x.raw ? (num(pool) > 0 && last ? round2(num(pool) - acc) : Math.round(x.raw * k)) : 0; acc += b; return { ...x, bonus: b }; });
}
function pageKpi(params) {
  const w = can('write'), periods = [...new Set(DB.kpiReviews.map(r => r.period))].sort().reverse(), per = params.p || periods[0] || todayISO().slice(0, 4);
  const pool = num(params.pool), months = num(params.m) || 1, B = bonusSim(per, pool, months), c = kpiCfg();
  const dist = KPI_BANDS.map(b => [b[1], B.filter(x => x.S.grade === b[1]).length]);
  return pageHead('KPI & Bonus', w ? `<button class="btn primary" data-kpi>${icon('plus', 16)} Penilaian KPI</button>${can('admin') ? `<button class="btn ghost" data-kpi-cfg>${icon('gear', 16)} Templat & pengali</button>` : ''}` : '', 'Penilaian kinerja per karyawan dengan bobot, target, dan realisasi; peringkat A–E; simulasi pembagian bonus dari anggaran dan pengiriman ke proses gaji.') + tabs(PAY_TABS, '#/kpi') +
    `<form class="filters" data-kpi-f onsubmit="return false"><select class="input" name="p">${[...new Set([per, ...periods])].map(p => `<option ${p === per ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select>
      <label class="inline">Anggaran bonus <input class="input num" type="number" name="pool" value="${pool || ''}" placeholder="kosong = tanpa batas"></label><label class="inline">× gaji pokok <input class="input num" type="number" step="any" name="m" value="${months}" style="width:70px"></label><button class="btn">Hitung</button></form>
    <div class="kpis row"><div class="kpi"><span>Dinilai</span><b>${B.length}</b></div><div class="kpi"><span>Rata-rata skor</span><b>${B.length ? _nf.format(Math.round(sum(B, x => x.S.total) / B.length * 10) / 10) : '—'}</b></div><div class="kpi"><span>Sebaran</span><b class="small">${dist.map(([g, n]) => `${g}:${n}`).join(' ')}</b></div><div class="kpi"><span>Total bonus</span><b>${money(sum(B, x => x.bonus))}</b></div></div>` +
    dataTable([{ h: 'Karyawan', f: x => `<a href="#" data-kpi="${x.r.id}">${esc(x.e.name || '?')}</a><div class="muted small">${esc(x.e.position || '')}</div>` }, { h: 'Skor', cls: 'num', f: x => _nf.format(x.S.total) }, { h: 'Peringkat', f: x => `<b>${x.S.grade}</b> <span class="muted small">${x.S.label}</span>` }, { h: 'Pengali', cls: 'num', f: x => '×' + num(c.mult[x.S.grade]) },
      { h: 'Gaji pokok', cls: 'num', f: x => money(num(x.e.base)) }, { h: 'Bonus', cls: 'num', f: x => `<b>${money(x.bonus)}</b>` }, { h: 'Ke gaji', f: x => x.r.bonusPeriod ? `${periodName(x.r.bonusPeriod)} · ${money(num(x.r.bonus))}` : '—' }], B, { empty: 'Belum ada penilaian pada periode ini.' }) +
    (w && B.some(x => x.bonus > 0) ? `<div class="filters"><label class="inline">Bayar bersama gaji bulan <input class="input" type="month" data-kpi-month value="${todayISO().slice(0, 7)}"></label><button class="btn primary" data-kpi-pay="${esc(per)}|${pool}|${months}">Kirim bonus ke penggajian</button></div>` : '') +
    `<p class="muted small">Bonus yang dikirim ke penggajian otomatis terisi di kolom Bonus/THR saat proses gaji bulan tersebut dan ikut dihitung PPh 21 (TER atas penghasilan bruto bulan itu). Pengali per peringkat dan templat KPI dapat diubah admin.</p>`;
}
function openKpi(id) {
  const emps = DB.employees.filter(e => e.active !== false); if (!emps.length) return toast('Belum ada karyawan', 'err');
  const c = kpiCfg(), r = id ? structuredClone(byId('kpiReviews', id)) : { employeeId: emps[0].id, period: todayISO().slice(0, 4), items: c.tpl.map(t => ({ ...t, actual: '' })), notes: '' };
  const row = (i, k) => `<tr data-ki><td><input class="input" name="name" value="${esc(i.name)}"></td><td><input class="input num" type="number" name="weight" value="${i.weight}" style="width:70px"></td><td><select class="input" name="hb"><option value="1">↑ lebih besar lebih baik</option><option value="0" ${i.hb === false ? 'selected' : ''}>↓ lebih kecil lebih baik</option></select></td><td><input class="input num" type="number" step="any" name="target" value="${i.target}"></td><td><input class="input num" type="number" step="any" name="actual" value="${i.actual}"></td><td class="num" data-ks="${k}"></td><td><button type="button" class="icon-btn" data-kdel>${icon('trash', 16)}</button></td></tr>`;
  const m = openModal({ title: 'Penilaian KPI', size: 'lg', body: `<form data-kf onsubmit="return false"><div class="grid g2">${field('Karyawan', `<select class="input" name="emp">${options(emps, r.employeeId)}</select>`)}${field('Periode (mis. 2026 atau 2026-S2)', `<input class="input" name="period" value="${esc(r.period)}">`)}</div>
    <table class="table compact"><thead><tr><th>Indikator</th><th class="num">Bobot</th><th>Arah</th><th class="num">Target</th><th class="num">Realisasi</th><th class="num">Skor</th><th></th></tr></thead><tbody data-krows>${r.items.map(row).join('')}</tbody></table><button type="button" class="btn sm" data-kadd>${icon('plus', 14)} Indikator</button>
    <p data-ktot></p>${field('Catatan atasan', `<textarea class="input" rows="2" name="notes">${esc(r.notes || '')}</textarea>`)}</form>`, footer: `${id ? '<button class="btn ghost danger" data-del>Hapus</button>' : ''}<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>` });
  const f = $('[data-kf]', m.el), tb = $('[data-krows]', f);
  const items = () => $$('tr[data-ki]', tb).map(tr => ({ name: $('[name=name]', tr).value.trim(), weight: num($('[name=weight]', tr).value), hb: $('[name=hb]', tr).value === '1', target: num($('[name=target]', tr).value), actual: $('[name=actual]', tr).value === '' ? '' : num($('[name=actual]', tr).value) })).filter(i => i.name);
  const calc = () => { const I = items(), S = kpiScore(I.map(i => ({ ...i, actual: num(i.actual) }))); $$('tr[data-ki]', tb).forEach((tr, k) => { const x = S.rows[k]; $('[data-ks]', tr).textContent = x ? _nf.format(x.score) : ''; }); $('[data-ktot]', f).innerHTML = `Total bobot ${sum(I, i => i.weight)}% · skor <b>${_nf.format(S.total)}</b> · peringkat <b>${S.grade}</b> (${S.label})`; };
  f.addEventListener('input', calc); calc();
  m.el.addEventListener('click', e => { if (e.target.closest('[data-kadd]')) { tb.insertAdjacentHTML('beforeend', row({ name: '', weight: 10, target: '', actual: '', hb: true }, 0)); calc(); } const d = e.target.closest('[data-kdel]'); if (d) { d.closest('tr').remove(); calc(); } });
  $('[data-ok]', m.el).onclick = async () => {
    const I = items(); if (!I.length) return toast('Isi indikator', 'err'); if (Math.abs(sum(I, i => i.weight) - 100) > 0.01) return toast('Total bobot harus 100%', 'err');
    const per = f.period.value.trim(); if (!per) return toast('Isi periode', 'err');
    if (DB.kpiReviews.some(x => x.id !== id && x.employeeId === f.emp.value && x.period === per)) return toast('Karyawan ini sudah dinilai untuk periode tersebut', 'err');
    const S = kpiScore(I.map(i => ({ ...i, actual: num(i.actual) })));
    try { await commitBatch([{ coll: 'kpiReviews', data: { ...r, id: id || uid(), employeeId: f.emp.value, period: per, items: I, notes: f.notes.value, score: S.total, grade: S.grade } }], 'KPI'); m.close(); setQuery({ p: per }); } catch (e) { toast(errMsg(e), 'err'); }
  };
  const del = $('[data-del]', m.el); if (del) del.onclick = async () => { if (!confirm('Hapus penilaian?')) return; try { await commitBatch([{ coll: 'kpiReviews', id, delete: true }], 'Hapus KPI'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}
function openKpiCfg() {
  const c = kpiCfg();
  const m = openModal({ title: 'Templat KPI & pengali bonus', body: `<form data-kc onsubmit="return false"><div class="grid g3">${KPI_BANDS.map(b => field(`Pengali ${b[1]} (${b[2]})`, `<input class="input num" type="number" step="any" name="m${b[1]}" value="${c.mult[b[1]]}">`)).join('')}${field('Batas skor per indikator (%)', `<input class="input num" type="number" name="cap" value="${c.cap}">`)}</div>
    ${field('Templat indikator (satu per baris: nama;bobot;target;naik/turun)', `<textarea class="input" rows="6" name="tpl">${esc(c.tpl.map(t => `${t.name};${t.weight};${t.target};${t.hb === false ? 'turun' : 'naik'}`).join('\n'))}</textarea>`)}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => {
    const f = $('[data-kc]', m.el), tpl = f.tpl.value.split('\n').map(s => s.split(';').map(x => x.trim())).filter(p => p[0]).map(([name, w, t, d]) => ({ name, weight: num(w), target: num(t), hb: !/turun|kecil|down/i.test(d || '') }));
    try { await saveCompany({ ...DB.company, kpi: { cap: num(f.cap.value) || 120, mult: Object.fromEntries(KPI_BANDS.map(b => [b[1], num(f['m' + b[1]].value)])), tpl } }); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
/* Bonus yang dijadwalkan ke bulan gaji tertentu */
const bonusFor = (empId, period) => round2(sum(DB.kpiReviews.filter(r => r.employeeId === empId && r.bonusPeriod === period), r => num(r.bonus)));
PAYRUN_EXT.push({
  bind: (f, { src, recalc, period }) => {
    if (src) return; const per = period();
    let n = 0; for (const tr of $$('tr[data-emp]', f)) { const b = bonusFor(tr.dataset.emp, per), inp = $('[name=bonus]', tr); if (b && inp && !num(inp.value)) { inp.value = b; inp.title = 'Bonus KPI'; n++; } }
    if (n) { recalc(); toast(`Bonus KPI terisi untuk ${n} karyawan`); }
  },
});

PAY_TABS.push(['#/recruit', 'Rekrutmen'], ['#/kpi', 'KPI & bonus']);
CLICK_EXT.push(
  ['[data-vac]', (x, e, { W }) => W(() => openJob(x.dataset.vac || null))],
  ['[data-rc-mv]', (x, e, { W }) => W(async () => {
    const [id, to] = x.dataset.rcMv.split('|'), a = byId('applicants', id), nx = to === 'next' ? RC_FLOW[RC_FLOW.indexOf(a.stage) + 1] : to;
    if (nx === 'hired') return;
    try { await commitBatch([{ coll: 'applicants', data: { ...a, stage: nx, lastStage: nx === 'rejected' ? a.stage : nx, [nx + 'Date']: todayISO() } }], 'Tahap pelamar'); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  })],
  ['[data-hire]', (x, e, { W }) => W(async () => {
    const a = byId('applicants', x.dataset.hire); if (!confirm(`Rekrut ${a.name} sebagai karyawan?`)) return;
    try { await commitBatch(hireOps(a), 'Rekrut ' + a.name); toast(a.name + ' ditambahkan ke data karyawan — lengkapi NIK, NPWP, PTKP & rekening'); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  })],
  ['[data-onb]', (x, e, { W }) => W(() => openOnboard(x.dataset.onb))],
  ['[data-kpi]', (x, e, { W }) => { e.preventDefault(); return W(() => openKpi(x.dataset.kpi || null)); }],
  ['[data-kpi-cfg]', (x, e, { A }) => A(() => openKpiCfg())],
  ['[data-appl]', (x, e, { W }) => W(() => openApplicant(x.dataset.appl || null))],
  ['[data-kpi-pay]', (x, e, { W }) => W(async () => {
    const [per, pool, months] = x.dataset.kpiPay.split('|'), mon = $('[data-kpi-month]')?.value; if (!mon) return toast('Pilih bulan gaji', 'err');
    const B = bonusSim(per, num(pool), num(months) || 1).filter(b => b.bonus > 0 || b.r.bonus);
    try { await commitBatch(B.map(b => ({ coll: 'kpiReviews', data: { ...b.r, bonus: b.bonus, bonusPeriod: b.bonus ? mon : '' } })), 'Bonus KPI'); toast(`Bonus ${B.filter(b => b.bonus).length} karyawan dijadwalkan ke gaji ${periodName(mon)}`); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  })],
);
document.addEventListener('change', e => { if (e.target.matches?.('[data-rc-job]')) setQuery({ job: e.target.value }); });
document.addEventListener('submit', e => { const f = e.target; if (f.matches?.('[data-kpi-f]')) { e.preventDefault(); setQuery({ p: f.p.value, pool: f.pool.value, m: f.m.value }); } });
