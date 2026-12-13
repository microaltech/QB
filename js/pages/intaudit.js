/* =========================================================
   Batch BM — Kontrol internal
   1. Audit internal: rencana audit tahunan berbasis register risiko, penugasan dengan kertas kerja (disusun & ditelaah
      oleh orang berbeda), temuan (kondisi-kriteria-sebab-akibat-rekomendasi), tanggapan manajemen, tindak lanjut
      bertenggat, verifikasi penutupan, laporan ke komite audit
   2. Kartu kredit korporat: pemegang kartu & batas, impor tagihan (CSV), kategori → akun, struk, pencocokan dengan
      klaim biaya (deteksi penggantian ganda), pelanggaran kebijakan, jurnal ke utang kartu, transaksi pribadi ke
      piutang karyawan, pembayaran tagihan
   ========================================================= */
GOV_TABS.push(['#/internal-audit', 'Audit internal']);
EXP_TABS.push(['#/corp-cards', 'Kartu korporat']);
const bmJ = (date, memo, lines, extra = {}, alloc) => ({ id: uid(), number: (alloc || numberAllocator())('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });
const bmMe = () => API.user?.name || 'Pengguna';

/* ---------- 1. Audit internal ---------- */
const IA_ST = { planned: ['Direncanakan', 'st-open'], fieldwork: ['Pekerjaan lapangan', 'st-partial'], reporting: ['Pelaporan', 'st-partial'], done: ['Selesai', 'st-paid'], cancelled: ['Dibatalkan', 'st-void'] };
const IA_RATE = { high: ['Tinggi', 'st-overdue', 30], medium: ['Sedang', 'st-partial', 60], low: ['Rendah', 'st-open', 90] };
const IA_OPINION = { adequate: 'Memadai', improve: 'Perlu perbaikan', inadequate: 'Tidak memadai' };
const iaFindStatus = (f, T = todayISO()) => f.status === 'closed' ? 'closed' : f.dueDate && f.dueDate < T ? 'overdue' : f.status || 'open';
const IA_FST = { open: ['Terbuka', 'st-open'], progress: ['Dalam perbaikan', 'st-partial'], overdue: ['Lewat tenggat', 'st-overdue'], closed: ['Ditutup', 'st-paid'] };
/* Usulan rencana: risiko residual tinggi/ekstrem yang belum diaudit dalam 12 bulan; sedang dalam 24 bulan */
function iaPlanSuggestions(year, T = todayISO()) {
  const last = {}; for (const e of DB.iaEngagements.filter(e => e.status !== 'cancelled')) for (const r of e.riskIds || []) { const d = e.reportDate || e.plannedEnd || `${e.year}-12-31`; if (!last[r] || d > last[r]) last[r] = d; }
  const planned = new Set(DB.iaEngagements.filter(e => +e.year === +year && e.status !== 'cancelled').flatMap(e => e.riskIds || []));
  return DB.risks.filter(r => r.status !== 'closed').map(r => ({ r, s: riskRes(r), last: last[r.id] })).filter(x => x.s >= 5 && !planned.has(x.r.id) && (!x.last || daysBetween(x.last, T) > (x.s >= 10 ? 365 : 730)))
    .sort((a, b) => b.s - a.s).map(x => ({ ...x, cycle: x.s >= 10 ? 'tahunan' : 'dua tahunan' }));
}
function iaStats(year, T = todayISO()) {
  const E = DB.iaEngagements.filter(e => +e.year === +year && e.status !== 'cancelled'), F = DB.iaFindings.filter(f => E.some(e => e.id === f.engagementId)), all = DB.iaFindings.map(f => ({ ...f, st: iaFindStatus(f, T) }));
  const closed = all.filter(f => f.st === 'closed' && f.closedDate);
  return { planned: E.length, done: E.filter(e => e.status === 'done').length, findings: F.length, open: all.filter(f => f.st !== 'closed').length, overdue: all.filter(f => f.st === 'overdue').length, high: all.filter(f => f.st !== 'closed' && f.rating === 'high').length,
    avgClose: closed.length ? Math.round(sum(closed, f => daysBetween(f.date, f.closedDate)) / closed.length) : null, hours: sum(E, e => sum(e.workpapers || [], w => num(w.hours))) };
}
function iaWpSignoff(e, wpId, user) {
  const w = (e.workpapers || []).find(x => x.id === wpId); if (!w) throw new Error('Kertas kerja tidak ditemukan');
  if (w.preparedBy === user) throw new Error('Penelaah harus berbeda dari penyusun kertas kerja');
  return { ...e, workpapers: e.workpapers.map(x => x.id === wpId ? { ...x, reviewedBy: user, reviewedAt: new Date().toISOString() } : x) };
}
/* Penyelesaian: semua kertas kerja sudah ditelaah dan semua temuan sudah punya tanggapan manajemen */
function iaCloseCheck(e) {
  const out = [], W = e.workpapers || [], F = DB.iaFindings.filter(f => f.engagementId === e.id);
  if (!W.length) out.push('Belum ada kertas kerja');
  if (W.some(w => !w.reviewedBy)) out.push(`${W.filter(w => !w.reviewedBy).length} kertas kerja belum ditelaah`);
  if (F.some(f => !f.response)) out.push(`${F.filter(f => !f.response).length} temuan belum ada tanggapan manajemen`);
  if (!e.opinion) out.push('Simpulan audit belum diisi');
  return out;
}
function pageInternalAudit(params) {
  const w = can('write'), T = todayISO(), y = +(params.y || T.slice(0, 4)), v = params.v || 'plan', S = iaStats(y, T), E = DB.iaEngagements.filter(e => +e.year === y).sort((a, b) => (a.plannedStart || '').localeCompare(b.plannedStart || ''));
  const head = pageHead('Audit Internal', w ? `<button class="btn primary" data-ia-new>${icon('plus', 16)} Penugasan</button><button class="btn" data-ia-report="${y}">Laporan komite audit</button>` : `<button class="btn" data-ia-report="${y}">Laporan komite audit</button>`, 'Rencana audit berbasis risiko dari register risiko, kertas kerja dengan telaah berjenjang, temuan dan rekomendasi, serta pemantauan tindak lanjut sampai diverifikasi ditutup.') + tabs(GOV_TABS, '#/internal-audit') +
    `<nav class="seg">${[y - 1, y, y + 1].map(k => `<a href="#/internal-audit?y=${k}&v=${v}" class="${k === y ? 'active' : ''}">${k}</a>`).join('')}<div class="grow"></div>${[['plan', 'Rencana & penugasan'], ['findings', 'Temuan & tindak lanjut']].map(([k, l]) => `<a href="#/internal-audit?y=${y}&v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>` +
    `<div class="kpis row"><div class="kpi"><span>Realisasi rencana ${y}</span><b>${S.done}/${S.planned}</b><small>${S.planned ? Math.round(S.done / S.planned * 100) : 0}%</small></div><div class="kpi"><span>Temuan ${y}</span><b>${S.findings}</b></div><div class="kpi"><span>Temuan terbuka</span><b>${S.open}</b><small>${S.high} risiko tinggi</small></div><div class="kpi ${S.overdue ? 'warn' : ''}"><span>Lewat tenggat</span><b>${S.overdue}</b></div><div class="kpi"><span>Rata-rata waktu tutup</span><b>${S.avgClose == null ? '—' : S.avgClose + ' hari'}</b></div><div class="kpi"><span>Jam audit</span><b>${_nf.format(S.hours)}</b></div></div>`;
  if (v === 'findings') {
    const st = params.st || 'active', L = DB.iaFindings.map(f => ({ ...f, st: iaFindStatus(f, T) })).filter(f => st === 'all' || (st === 'active' ? f.st !== 'closed' : f.st === st)).sort((a, b) => (a.dueDate || '9').localeCompare(b.dueDate || '9'));
    return head + `<nav class="seg">${[['active', 'Belum ditutup'], ['overdue', 'Lewat tenggat'], ['closed', 'Ditutup'], ['all', 'Semua']].map(([k, l]) => `<a href="#/internal-audit?y=${y}&v=findings&st=${k}" class="${st === k ? 'active' : ''}">${l}</a>`).join('')}</nav>` +
      dataTable([{ h: 'Temuan', f: f => `<b>${esc(f.number)}</b> ${esc(f.title)}<div class="muted small">${esc(byId('iaEngagements', f.engagementId)?.title || '')}</div>` }, { h: 'Peringkat', f: f => `<span class="pill ${IA_RATE[f.rating][1]}">${IA_RATE[f.rating][0]}</span>` }, { h: 'Pemilik', f: f => esc(f.owner || '—') },
        { h: 'Tanggapan manajemen', f: f => f.response ? `<span class="small">${esc(f.response)}</span>` : '<span class="muted small">belum ada</span>' }, { h: 'Tenggat', f: f => f.dueDate ? `<span class="${f.st === 'overdue' ? 'neg' : ''}">${fmtDate(f.dueDate)}</span>${f.st === 'overdue' ? `<div class="small neg">${daysBetween(f.dueDate, T)} hari</div>` : ''}` : '—' },
        { h: 'Status', f: f => `<span class="status ${IA_FST[f.st][1]}">${IA_FST[f.st][0]}</span>${(f.followups || []).length ? `<div class="muted small">${f.followups.length} tindak lanjut · terakhir ${fmtDate(f.followups[f.followups.length - 1].date)}</div>` : ''}${f.closedDate ? `<div class="muted small">diverifikasi ${esc(f.verifiedBy || '')}</div>` : ''}` },
        { h: '', cls: 'right', f: f => w && f.st !== 'closed' ? `<button class="btn sm" data-ia-fu="${f.id}">Tindak lanjut</button> <button class="btn sm" data-ia-fclose="${f.id}">Verifikasi & tutup</button>` : '' }], L, { empty: 'Tidak ada temuan.' });
  }
  const sug = iaPlanSuggestions(y, T);
  return head + (sug.length ? `<div class="card"><h3>Usulan rencana dari register risiko</h3>${dataTable([{ h: 'Risiko', f: x => `<b>${esc(x.r.number || '')}</b> ${esc(x.r.title)}<div class="muted small">${esc(RISK_CAT[x.r.cat] || '')} · pemilik ${esc(x.r.owner || '—')}</div>` }, { h: 'Residual', f: x => `<span class="pill ${riskLevel(x.s)[1]}">${x.s} ${riskLevel(x.s)[0]}</span>` }, { h: 'Audit terakhir', f: x => x.last ? fmtDate(x.last) : 'belum pernah' }, { h: 'Siklus', f: x => x.cycle }, { h: '', cls: 'right', f: x => w ? `<button class="btn sm" data-ia-fromrisk="${x.r.id}|${y}">Masukkan ke rencana</button>` : '' }], sug)}</div>` : '') +
    dataTable([{ h: 'Penugasan', f: e => `<a href="#" data-ia-open="${e.id}"><b>${esc(e.number)}</b> ${esc(e.title)}</a><div class="muted small">${esc(e.area || '')} · ${esc(e.lead || '')}</div>` }, { h: 'Jadwal', f: e => `${e.plannedStart ? fmtDate(e.plannedStart) : '—'} – ${e.plannedEnd ? fmtDate(e.plannedEnd) : '—'}${e.status !== 'done' && e.plannedEnd && e.plannedEnd < T ? '<div class="small neg">terlambat</div>' : ''}` },
      { h: 'Risiko', f: e => (e.riskIds || []).map(id => { const r = byId('risks', id); return r ? `<span class="pill ${riskLevel(riskRes(r))[1]}">${esc(r.number || r.title)}</span>` : ''; }).join(' ') }, { h: 'Kertas kerja', cls: 'num', f: e => `${(e.workpapers || []).filter(x => x.reviewedBy).length}/${(e.workpapers || []).length}` },
      { h: 'Temuan', cls: 'num', f: e => DB.iaFindings.filter(f => f.engagementId === e.id).length }, { h: 'Simpulan', f: e => e.opinion ? esc(IA_OPINION[e.opinion]) : '—' }, { h: 'Status', f: e => `<span class="status ${IA_ST[e.status][1]}">${IA_ST[e.status][0]}</span>` }], E, { empty: `Belum ada penugasan untuk ${y}.` });
}
function iaNextNo(y) { const n = DB.iaEngagements.filter(e => +e.year === +y).length + 1; return `IA-${y}-${String(n).padStart(2, '0')}`; }
function openIaEngagement(id, preset = {}) {
  const src = id ? byId('iaEngagements', id) : null, e = src ? structuredClone(src) : { year: +todayISO().slice(0, 4), title: '', area: '', lead: bmMe(), plannedStart: '', plannedEnd: '', riskIds: [], status: 'planned', workpapers: [], objective: '', ...preset };
  const F = id ? DB.iaFindings.filter(f => f.engagementId === id) : [], me = bmMe(), w = can('write');
  const wpRows = (e.workpapers || []).map(x => `<tr><td><b>${esc(x.ref)}</b> ${esc(x.title)}<div class="muted small">${esc(x.procedure || '')}</div></td><td class="small">${esc(x.result || '')}</td><td>${x.conclusion === 'exception' ? '<span class="pill st-overdue">Pengecualian</span>' : '<span class="pill st-paid">Sesuai</span>'}</td><td class="num">${num(x.hours)}</td><td class="small">${esc(x.preparedBy)}</td><td class="small">${x.reviewedBy ? '✓ ' + esc(x.reviewedBy) : w && id ? `<button type="button" class="btn sm" data-ia-review="${x.id}" ${x.preparedBy === me ? 'disabled title="Penelaah harus berbeda dari penyusun"' : ''}>Telaah</button>` : '—'}</td></tr>`).join('');
  const m = openModal({ title: id ? `${e.number} — ${e.title}` : 'Penugasan audit internal', size: 'lg', body: `<form data-iaf onsubmit="return false"><div class="grid g3">${field('Judul penugasan', `<input class="input" name="title" value="${esc(e.title)}">`, 'span2')}${field('Tahun rencana', `<input class="input num" type="number" name="year" value="${e.year}">`)}
    ${field('Area / proses', `<input class="input" name="area" value="${esc(e.area || '')}" placeholder="mis. Pengadaan, Persediaan, Penggajian">`)}${field('Ketua tim', `<input class="input" name="lead" value="${esc(e.lead || '')}">`)}${field('Status', `<select class="input" name="status">${Object.entries(IA_ST).map(([k, [l]]) => `<option value="${k}" ${e.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
    ${field('Mulai', `<input class="input" type="date" name="plannedStart" value="${e.plannedStart || ''}">`)}${field('Selesai', `<input class="input" type="date" name="plannedEnd" value="${e.plannedEnd || ''}">`)}${field('Simpulan audit', `<select class="input" name="opinion"><option value="">—</option>${Object.entries(IA_OPINION).map(([k, l]) => `<option value="${k}" ${e.opinion === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}</div>
    ${field('Tujuan & ruang lingkup', `<textarea class="input" name="objective" rows="2">${esc(e.objective || '')}</textarea>`)}
    ${field('Risiko yang dicakup', `<div class="chips">${DB.risks.map(r => `<label class="check"><input type="checkbox" name="risk" value="${r.id}" ${(e.riskIds || []).includes(r.id) ? 'checked' : ''}> ${esc(r.number || '')} ${esc(r.title)}</label>`).join('') || '<span class="muted small">Register risiko kosong</span>'}</div>`)}</form>
    ${id ? `<h4>Kertas kerja</h4><table class="table compact"><thead><tr><th>Prosedur</th><th>Hasil</th><th>Simpulan</th><th class="num">Jam</th><th>Disusun</th><th>Ditelaah</th></tr></thead><tbody>${wpRows || '<tr><td colspan="6" class="muted">Belum ada kertas kerja.</td></tr>'}</tbody></table>${w ? '<button type="button" class="btn sm" data-ia-wpadd>+ Kertas kerja</button>' : ''}
    <h4>Temuan</h4>${F.length ? `<table class="table compact"><tbody>${F.map(f => `<tr><td><b>${esc(f.number)}</b> ${esc(f.title)}</td><td><span class="pill ${IA_RATE[f.rating][1]}">${IA_RATE[f.rating][0]}</span></td><td>${f.response ? '✓ tanggapan' : '<span class="muted small">tanpa tanggapan</span>'}</td><td>${w ? `<button type="button" class="btn sm" data-ia-fedit="${f.id}">Ubah</button>` : ''}</td></tr>`).join('')}</tbody></table>` : '<p class="muted small">Belum ada temuan.</p>'}${w ? '<button type="button" class="btn sm" data-ia-fnew>+ Temuan</button>' : ''}` : '<p class="muted small">Simpan penugasan untuk menambahkan kertas kerja dan temuan.</p>'}`,
    footer: `<button class="btn" data-close>Tutup</button>${w ? '<button class="btn primary" data-ok>Simpan</button>' : ''}` });
  const f = $('[data-iaf]', m.el);
  const read = () => ({ ...e, id: id || uid(), number: e.number || iaNextNo(+f.year.value), title: f.title.value.trim(), year: Math.round(num(f.year.value)), area: f.area.value.trim(), lead: f.lead.value.trim(), status: f.status.value, plannedStart: f.plannedStart.value, plannedEnd: f.plannedEnd.value, opinion: f.opinion.value, objective: f.objective.value.trim(), riskIds: $$('[name=risk]:checked', f).map(c => c.value) });
  const save = async (x, msg) => { await commitBatch([{ coll: 'iaEngagements', data: x }], 'Audit internal'); toast(msg || 'Disimpan'); };
  m.el.addEventListener('click', async ev => {
    const t = ev.target;
    if (t.closest('[data-ia-wpadd]')) { m.close(); openIaWorkpaper(id); }
    if (t.closest('[data-ia-fnew]')) { m.close(); openIaFinding(null, id); }
    const fe = t.closest('[data-ia-fedit]'); if (fe) { m.close(); openIaFinding(fe.dataset.iaFedit, id); }
    const rv = t.closest('[data-ia-review]'); if (rv) { try { await save(iaWpSignoff(byId('iaEngagements', id), rv.dataset.iaReview, me), 'Kertas kerja ditelaah'); m.close(); openIaEngagement(id); } catch (err) { toast(errMsg(err), 'err'); } }
  });
  const ok = $('[data-ok]', m.el); if (ok) ok.onclick = async () => { const x = read(); if (!x.title) return toast('Isi judul penugasan', 'err');
    if (x.status === 'done' && src?.status !== 'done') { const C = iaCloseCheck(x); if (C.length) return toast('Belum dapat diselesaikan: ' + C.join('; '), 'err'); x.reportDate = x.reportDate || todayISO(); }
    try { await save(x); m.close(); refresh(); } catch (err) { toast(errMsg(err), 'err'); } };
}
function openIaWorkpaper(engId) {
  const e = byId('iaEngagements', engId), n = (e.workpapers || []).length + 1;
  const m = openModal({ title: 'Kertas kerja — ' + e.number, body: `<form data-iwf class="grid g2" onsubmit="return false">${field('Referensi', `<input class="input" name="ref" value="${esc(e.number)}/KK-${String(n).padStart(2, '0')}">`)}${field('Judul', '<input class="input" name="title" placeholder="mis. Uji otorisasi PO">')}${field('Prosedur & sampel', '<textarea class="input" name="procedure" rows="2" placeholder="mis. 25 PO dipilih acak dari populasi 410"></textarea>', 'span2')}
    ${field('Hasil pengujian', '<textarea class="input" name="result" rows="2"></textarea>', 'span2')}${field('Simpulan', '<select class="input" name="conclusion"><option value="ok">Sesuai</option><option value="exception">Ada pengecualian</option></select>')}${field('Jam kerja', '<input class="input num" type="number" step="0.5" name="hours">')}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-iwf]', m.el);
  $('[data-ok]', m.el).onclick = async () => { const x = { id: uid(), ref: f.ref.value.trim(), title: f.title.value.trim(), procedure: f.procedure.value.trim(), result: f.result.value.trim(), conclusion: f.conclusion.value, hours: num(f.hours.value), preparedBy: bmMe(), preparedAt: new Date().toISOString() };
    if (!x.title) return toast('Isi judul', 'err'); try { await commitBatch([{ coll: 'iaEngagements', data: { ...e, status: e.status === 'planned' ? 'fieldwork' : e.status, workpapers: [...(e.workpapers || []), x] } }], 'Kertas kerja'); m.close(); openIaEngagement(engId); } catch (err) { toast(errMsg(err), 'err'); } };
}
function openIaFinding(fid, engId) {
  const src = fid ? byId('iaFindings', fid) : null, e = byId('iaEngagements', engId), x = src ? structuredClone(src) : { rating: 'medium', date: todayISO() };
  const fld = (k, l, rows = 2) => field(l, `<textarea class="input" name="${k}" rows="${rows}">${esc(x[k] || '')}</textarea>`, 'span2');
  const m = openModal({ title: (src ? src.number : 'Temuan baru') + ' — ' + e.number, size: 'lg', body: `<form data-iff class="grid g2" onsubmit="return false">${field('Judul temuan', `<input class="input" name="title" value="${esc(x.title || '')}">`, 'span2')}${fld('condition', 'Kondisi (yang ditemukan)')}${fld('criteria', 'Kriteria (seharusnya)')}${fld('cause', 'Sebab', 1)}${fld('effect', 'Akibat / risiko', 1)}${fld('recommendation', 'Rekomendasi')}
    ${field('Peringkat', `<select class="input" name="rating">${Object.entries(IA_RATE).map(([k, [l, , d]]) => `<option value="${k}" ${x.rating === k ? 'selected' : ''}>${l} (tenggat standar ${d} hari)</option>`).join('')}</select>`)}${field('Pemilik tindakan (manajemen)', `<input class="input" name="owner" value="${esc(x.owner || '')}">`)}
    ${fld('response', 'Tanggapan & rencana tindakan manajemen')}${field('Tenggat perbaikan', `<input class="input" type="date" name="dueDate" value="${x.dueDate || ''}">`)}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-iff]', m.el);
  $('[data-ok]', m.el).onclick = async () => {
    const out = { ...x, id: fid || uid(), engagementId: engId, number: x.number || `${e.number}/T-${String(DB.iaFindings.filter(z => z.engagementId === engId).length + 1).padStart(2, '0')}`, status: x.status || 'open', followups: x.followups || [], createdBy: x.createdBy || bmMe(), ...Object.fromEntries(['title', 'condition', 'criteria', 'cause', 'effect', 'recommendation', 'owner', 'response'].map(k => [k, f[k].value.trim()])), rating: f.rating.value };
    out.dueDate = f.dueDate.value || addDays(out.date, IA_RATE[out.rating][2]);
    if (!out.title || !out.condition) return toast('Isi judul dan kondisi', 'err');
    try { await commitBatch([{ coll: 'iaFindings', data: out }], 'Temuan audit'); m.close(); openIaEngagement(engId); } catch (err) { toast(errMsg(err), 'err'); }
  };
}
function iaCommitteeReport(y) {
  const S = iaStats(y), E = DB.iaEngagements.filter(e => +e.year === +y && e.status !== 'cancelled'), T = todayISO(), F = DB.iaFindings.map(f => ({ ...f, st: iaFindStatus(f, T) })).filter(f => f.st !== 'closed');
  printSheet('Laporan Audit Internal ' + y, `<h2>Laporan Audit Internal kepada Komite Audit — ${y}</h2><p>${esc(DB.company.name)} · per ${fmtDate(T)}</p>
    <p>Realisasi rencana: <b>${S.done} dari ${S.planned}</b> penugasan (${S.planned ? Math.round(S.done / S.planned * 100) : 0}%). Temuan tahun ${y}: ${S.findings}. Temuan belum ditutup: ${S.open} (${S.high} peringkat tinggi), lewat tenggat: <b>${S.overdue}</b>. Rata-rata waktu penutupan: ${S.avgClose == null ? '—' : S.avgClose + ' hari'}.</p>
    <h3>Penugasan</h3><table class="table"><thead><tr><th>No.</th><th>Penugasan</th><th>Area</th><th>Status</th><th>Simpulan</th><th class="num">Temuan</th></tr></thead><tbody>${E.map(e => `<tr><td>${esc(e.number)}</td><td>${esc(e.title)}</td><td>${esc(e.area || '')}</td><td>${IA_ST[e.status][0]}</td><td>${e.opinion ? IA_OPINION[e.opinion] : '—'}</td><td class="num">${DB.iaFindings.filter(f => f.engagementId === e.id).length}</td></tr>`).join('')}</tbody></table>
    <h3>Temuan belum ditutup</h3><table class="table"><thead><tr><th>No.</th><th>Temuan</th><th>Peringkat</th><th>Pemilik</th><th>Tenggat</th><th>Status</th></tr></thead><tbody>${F.sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || '')).map(f => `<tr><td>${esc(f.number)}</td><td>${esc(f.title)}</td><td>${IA_RATE[f.rating][0]}</td><td>${esc(f.owner || '')}</td><td>${f.dueDate ? fmtDate(f.dueDate) : '—'}</td><td>${IA_FST[f.st][0]}</td></tr>`).join('') || '<tr><td colspan="6">Tidak ada.</td></tr>'}</tbody></table>
    <p style="margin-top:40px">Kepala Unit Audit Internal<br><br><br>( ................................ )</p>`);
}

/* ---------- 2. Kartu kredit korporat ---------- */
const KK_VIOL = { limit_txn: 'Melebihi batas per transaksi', limit_month: 'Melebihi batas bulanan', blocked: 'Kategori/merchant dilarang', weekend: 'Transaksi akhir pekan', split: 'Indikasi pemecahan transaksi', no_receipt: 'Struk belum ada > 7 hari', dup_claim: 'Juga diklaim sebagai penggantian' };
const kkCatAcct = cat => (DB.company.cardCatMap || {})[String(cat || '').toLowerCase()] || '';
/* Parse CSV tagihan: tanggal, merchant, jumlah, [kategori]; tanggal dd/mm/yyyy atau yyyy-mm-dd; jumlah boleh "1.250.000" */
function kkParseStatement(text, cardId) {
  const rows = parseCSV(text, text.split('\n')[0].includes(';') ? ';' : ','), out = [];
  for (const r of rows) {
    const [d0, merchant, a0, cat = ''] = r; let d = String(d0 || '').trim(); const m = d.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/); if (m) d = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
    let a = String(a0 || '').replace(/[^\d,.-]/g, ''); if (/,\d{1,2}$/.test(a)) a = a.replace(/\./g, '').replace(',', '.'); else a = a.replace(/[.,](?=\d{3}\b)/g, '');
    const amount = round2(num(a)); if (!amount) continue;
    out.push({ id: uid(), cardId, date: d, merchant: String(merchant || '').trim(), category: cat.trim(), amount, acct: kkCatAcct(cat), status: 'new', receipt: '', imported: new Date().toISOString() });
  }
  const seen = new Set(DB.cardTxns.filter(t => t.cardId === cardId).map(t => `${t.date}|${t.amount}|${t.merchant}`));
  return out.filter(t => { const k = `${t.date}|${t.amount}|${t.merchant}`; if (seen.has(k)) return false; seen.add(k); return true; });
}
/* Klaim biaya pemegang kartu dengan jumlah sama (±1) dan tanggal ±3 hari */
function kkClaimMatch(t, card) {
  if (!card.employeeId) return null;
  for (const c of DB.expenseClaims.filter(c => c.employeeId === card.employeeId && Math.abs(daysBetween(c.date, t.date)) <= 3)) { const l = (c.lines || []).find(l => Math.abs(num(l.amount) - num(t.amount)) <= 1); if (l) return { claim: c, line: l }; }
  return null;
}
function kkViolations(card, T = todayISO()) {
  const L = DB.cardTxns.filter(t => t.cardId === card.id && t.status !== 'personal').sort((a, b) => a.date.localeCompare(b.date) || a.amount - b.amount), out = {}, add = (t, k) => (out[t.id] = out[t.id] || []).push(k);
  const blocked = String(card.blocked || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean), month = {};
  for (const t of L) {
    if (num(card.limitTxn) && t.amount > num(card.limitTxn)) add(t, 'limit_txn');
    const mk = t.date.slice(0, 7); month[mk] = (month[mk] || 0) + t.amount; if (num(card.limitMonth) && month[mk] > num(card.limitMonth)) add(t, 'limit_month');
    if (blocked.some(b => String(t.category).toLowerCase().includes(b) || String(t.merchant).toLowerCase().includes(b))) add(t, 'blocked');
    const dow = new Date(t.date + 'T00:00:00').getDay(); if (dow === 0 || dow === 6) add(t, 'weekend');
    if (!t.receipt && daysBetween(t.date, T) > 7 && t.status !== 'posted') add(t, 'no_receipt');
    const mc = kkClaimMatch(t, card); if (mc && ['approved', 'paid'].includes(mc.claim.status)) add(t, 'dup_claim');
  }
  if (num(card.limitTxn)) { const g = {}; for (const t of L) (g[`${t.date}|${t.merchant.toLowerCase()}`] = g[`${t.date}|${t.merchant.toLowerCase()}`] || []).push(t);
    for (const grp of Object.values(g)) if (grp.length > 1 && grp.every(t => t.amount <= num(card.limitTxn)) && sum(grp, t => t.amount) > num(card.limitTxn)) grp.forEach(t => add(t, 'split')); }
  return out;
}
function kkPostOps(card, txns, date, alloc = numberAllocator()) {
  const lines = [], emp = sysAcct('emp_loan')?.id, upd = [];
  for (const t of txns) {
    const personal = t.status === 'personal', acct = personal ? emp : t.acct; if (!acct) throw new Error(`Akun belum dipilih untuk ${t.merchant} ${fmtDate(t.date)}`);
    lines.push({ acct, debit: t.amount, desc: `${personal ? 'Transaksi pribadi' : t.merchant} ${fmtDate(t.date)}${t.desc ? ' — ' + t.desc : ''}`, partyId: personal ? (card.employeeId || '') : '' });
    upd.push(t);
  }
  const tot = round2(sum(txns, t => t.amount)), j = bmJ(date, `Tagihan kartu korporat ${card.holder} •••• ${card.last4}`, [...lines, { acct: card.acct, credit: tot }], { cardId: card.id }, alloc);
  return [{ coll: 'journals', data: j }, ...upd.map(t => ({ coll: 'cardTxns', data: { ...t, status: t.status === 'personal' ? 'personal-posted' : 'posted', journalId: j.id } }))];
}
function kkPayOps(card, { date, amount, acct }, alloc = numberAllocator()) {
  const j = bmJ(date, `Pembayaran tagihan kartu ${card.holder} •••• ${card.last4}`, [{ acct: card.acct, debit: amount }, { acct, credit: amount }], { cardId: card.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'corpCards', data: { ...card, payments: [...(card.payments || []), { date, amount, journalId: j.id }] } }];
}
function pageCorpCards(params) {
  const w = can('write'), T = todayISO(), C = DB.corpCards.filter(c => c.active !== false), card = byId('corpCards', params.card) || C[0];
  const head = pageHead('Kartu Kredit Korporat', w ? `<button class="btn primary" data-kk-new>${icon('plus', 16)} Kartu</button>` : '', 'Impor tagihan kartu per pemegang, lengkapi struk dan kategori biaya, cocokkan dengan klaim biaya untuk mencegah penggantian ganda, periksa kebijakan (batas, kategori terlarang, pemecahan transaksi), lalu bukukan ke utang kartu.') + tabs(EXP_TABS, '#/corp-cards');
  if (!card) return head + '<div class="empty">Belum ada kartu korporat. Tambahkan kartu dan batas penggunaannya.</div>';
  const V = kkViolations(card, T), L = DB.cardTxns.filter(t => t.cardId === card.id).sort((a, b) => b.date.localeCompare(a.date)), open = L.filter(t => ['new', 'personal'].includes(t.status)), mo = (L[0]?.date || T).slice(0, 7);
  const allV = C.reduce((a, c) => a + Object.keys(kkViolations(c, T)).length, 0);
  return head + `<nav class="seg">${C.map(c => `<a href="#/corp-cards?card=${c.id}" class="${c.id === card.id ? 'active' : ''}">${esc(c.holder)} •••• ${esc(c.last4)}</a>`).join('')}<div class="grow"></div>${w ? `<button class="btn sm" data-kk-edit="${card.id}">Ubah kartu</button><button class="btn sm" data-kk-import="${card.id}">${icon('upload', 14)} Impor tagihan</button>` : ''}</nav>` +
    `<div class="kpis row"><div class="kpi"><span>Pemakaian ${mo}</span><b>${money(sum(L.filter(t => t.date.startsWith(mo) && !t.status.startsWith('personal')), t => t.amount))}</b><small>batas ${money(card.limitMonth)}</small></div><div class="kpi"><span>Belum dibukukan</span><b>${open.length}</b><small>${money(sum(open, t => t.amount))}</small></div><div class="kpi ${open.some(t => !t.receipt) ? 'warn' : ''}"><span>Tanpa struk</span><b>${open.filter(t => !t.receipt && t.status === 'new').length}</b></div>
      <div class="kpi ${Object.keys(V).length ? 'warn' : ''}"><span>Pelanggaran kebijakan</span><b>${Object.keys(V).length}</b><small>semua kartu ${allV}</small></div><div class="kpi"><span>Saldo utang kartu</span><b>${money(acctBalance(card.acct))}</b></div></div>` +
    `<div class="actions">${w && open.length ? `<button class="btn primary" data-kk-post="${card.id}">Bukukan transaksi siap (${open.filter(t => (t.acct || t.status === 'personal') && (t.receipt || t.status === 'personal')).length})</button>` : ''}${w && acctBalance(card.acct) > 0 ? `<button class="btn" data-kk-pay="${card.id}">Bayar tagihan</button>` : ''}</div>` +
    dataTable([{ h: 'Tanggal', f: t => fmtDate(t.date) }, { h: 'Merchant', f: t => `<b>${esc(t.merchant)}</b><div class="muted small">${esc(t.category || '')}</div>` }, { h: 'Jumlah', cls: 'num', f: t => money(t.amount) },
      { h: 'Akun biaya', f: t => t.status === 'new' && w ? `<select class="input" data-kk-acct="${t.id}">${acctOptions(t.acct, a => ['expense', 'cogs', 'oe', 'fa', 'oca', 'inventory'].includes(a.type), 'Pilih akun')}</select>` : t.status.startsWith('personal') ? '<span class="pill">Pribadi → piutang karyawan</span>' : esc(byId('accounts', t.acct)?.name || '') },
      { h: 'Struk', f: t => t.receipt ? `✓ <span class="small">${esc(t.receipt)}</span>` : t.status === 'new' && w ? `<button class="btn sm" data-kk-rcpt="${t.id}">Lampirkan</button>` : '—' },
      { h: 'Klaim biaya', f: t => { const mc = kkClaimMatch(t, card); return mc ? `<span class="small ${['approved', 'paid'].includes(mc.claim.status) ? 'neg' : ''}">${esc(mc.claim.number)} (${esc(mc.claim.status)})</span>` : '—'; } },
      { h: 'Kebijakan', f: t => (V[t.id] || []).map(k => `<div class="small neg">⚠ ${KK_VIOL[k]}</div>`).join('') || '<span class="muted small">sesuai</span>' },
      { h: '', cls: 'right', f: t => t.status === 'new' && w ? `<button class="btn sm" data-kk-personal="${t.id}">Pribadi</button>` : t.status === 'personal' && w ? `<button class="btn sm" data-kk-unpersonal="${t.id}">Bukan pribadi</button>` : `<span class="status st-paid">Dibukukan</span>` }], L, { empty: 'Belum ada transaksi. Impor tagihan kartu (CSV: tanggal, merchant, jumlah, kategori).' }) +
    '<p class="muted small">Transaksi siap dibukukan bila akun biaya dan struk sudah ada. Transaksi pribadi dibebankan ke piutang karyawan (dapat dipotong dari gaji). Klaim biaya pemegang kartu dengan jumlah sama dalam ±3 hari ditandai; bila klaim itu sudah disetujui/dibayar, biaya tersebut berisiko diganti dua kali.</p>';
}
function openCorpCard(id) {
  const c = id ? structuredClone(byId('corpCards', id)) : { holder: '', employeeId: '', last4: '', bank: '', limitTxn: 5000000, limitMonth: 25000000, blocked: 'hiburan, perhiasan, kasino', acct: DB.accounts.find(a => a.type === 'cc')?.id || '', active: true };
  const m = openModal({ title: id ? 'Ubah kartu' : 'Kartu kredit korporat', body: `<form data-kkf class="grid g2" onsubmit="return false">${field('Pemegang kartu', `<select class="input" name="employeeId">${options(DB.employees.filter(e => e.active !== false), c.employeeId, { blank: '— bukan karyawan / pilih —' })}</select>`)}${field('Nama pada kartu', `<input class="input" name="holder" value="${esc(c.holder)}">`)}
    ${field('4 digit terakhir', `<input class="input" name="last4" maxlength="4" value="${esc(c.last4)}">`)}${field('Bank penerbit', `<input class="input" name="bank" value="${esc(c.bank || '')}">`)}${field('Batas per transaksi', `<input class="input num" type="number" name="limitTxn" value="${c.limitTxn}">`)}${field('Batas per bulan', `<input class="input num" type="number" name="limitMonth" value="${c.limitMonth}">`)}
    ${field('Kategori / merchant dilarang (pisahkan koma)', `<input class="input" name="blocked" value="${esc(c.blocked || '')}">`, 'span2')}${field('Akun utang kartu', `<select class="input" name="acct">${acctOptions(c.acct, a => a.type === 'cc' || a.type === 'ocl', null)}</select>`)}</form>`,
    footer: `${id ? `<label class="check"><input type="checkbox" data-kk-off ${c.active === false ? 'checked' : ''}> Nonaktif</label><div class="grow"></div>` : ''}<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>` });
  const f = $('[data-kkf]', m.el); f.employeeId.onchange = () => { const e = byId('employees', f.employeeId.value); if (e && !f.holder.value) f.holder.value = e.name; };
  $('[data-ok]', m.el).onclick = async () => { const out = { ...c, id: id || uid(), employeeId: f.employeeId.value, holder: f.holder.value.trim() || byId('employees', f.employeeId.value)?.name || '', last4: f.last4.value.trim(), bank: f.bank.value.trim(), limitTxn: num(f.limitTxn.value), limitMonth: num(f.limitMonth.value), blocked: f.blocked.value.trim(), acct: f.acct.value, active: !$('[data-kk-off]', m.el)?.checked };
    if (!out.holder || !/^\d{4}$/.test(out.last4) || !out.acct) return toast('Isi pemegang, 4 digit terakhir, dan akun utang kartu', 'err');
    try { await commitBatch([{ coll: 'corpCards', data: out }], 'Kartu korporat'); m.close(); location.hash = '#/corp-cards?card=' + out.id; refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}
function openKkImport(cardId) {
  const card = byId('corpCards', cardId);
  const m = openModal({ title: `Impor tagihan ${card.holder} •••• ${card.last4}`, body: `<p class="small">Format CSV: <code>tanggal, merchant, jumlah, kategori</code> (tanggal dd/mm/yyyy atau yyyy-mm-dd; pemisah koma atau titik koma). Transaksi yang sudah pernah diimpor dilewati.</p><input type="file" accept=".csv,text/csv" data-kk-file><textarea class="input" data-kk-text rows="8" placeholder="05/11/2026;Hotel Santika;1.250.000;Hotel"></textarea><p class="small" data-kk-info></p>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Impor</button>' });
  const ta = $('[data-kk-text]', m.el), info = () => { const L = kkParseStatement(ta.value, cardId); $('[data-kk-info]', m.el).textContent = L.length ? `${L.length} transaksi baru · ${money(sum(L, t => t.amount))}` : ''; };
  ta.addEventListener('input', info);
  $('[data-kk-file]', m.el).onchange = async ev => { const fl = ev.target.files[0]; if (fl) { ta.value = await fl.text(); info(); } };
  $('[data-ok]', m.el).onclick = async () => { const L = kkParseStatement(ta.value, cardId); if (!L.length) return toast('Tidak ada transaksi baru', 'err');
    try { await commitBatch(L.map(t => ({ coll: 'cardTxns', data: t })), 'Impor tagihan kartu'); m.close(); toast(`${L.length} transaksi diimpor`); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}

CLICK_EXT.push(
  ['[data-ia-new]', (x, e, { W }) => W(() => openIaEngagement(null, { year: +(currentRoute?.params?.y || todayISO().slice(0, 4)) }))],
  ['[data-ia-open]', (x, e, { W }) => { e.preventDefault(); openIaEngagement(x.dataset.iaOpen); }],
  ['[data-ia-fromrisk]', (x, e, { W }) => W(() => { const [rid, y] = x.dataset.iaFromrisk.split('|'), r = byId('risks', rid); openIaEngagement(null, { year: +y, title: 'Audit ' + r.title, area: RISK_CAT[r.cat] || '', riskIds: [rid] }); })],
  ['[data-ia-report]', x => iaCommitteeReport(+x.dataset.iaReport)],
  ['[data-ia-fu]', (x, e, { W }) => W(async () => { const f = byId('iaFindings', x.dataset.iaFu), v = await promptDialog(`Perkembangan tindak lanjut "${f.title}":`, { title: 'Tindak lanjut temuan' }); if (!v || !v.trim()) return;
    try { await commitBatch([{ coll: 'iaFindings', data: { ...f, status: 'progress', followups: [...(f.followups || []), { date: todayISO(), note: v.trim(), by: bmMe() }] } }], 'Tindak lanjut'); toast('Tindak lanjut dicatat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-ia-fclose]', (x, e, { W }) => W(async () => { const f = byId('iaFindings', x.dataset.iaFclose); if (f.owner && f.owner === bmMe()) return toast('Penutupan harus diverifikasi oleh auditor, bukan pemilik tindakan', 'err');
    const v = await promptDialog('Bukti verifikasi (dokumen/uji ulang yang dilakukan):', { title: 'Verifikasi penutupan ' + f.number }); if (!v || !v.trim()) return;
    try { await commitBatch([{ coll: 'iaFindings', data: { ...f, status: 'closed', closedDate: todayISO(), verifiedBy: bmMe(), verification: v.trim() } }], 'Tutup temuan'); toast('Temuan ditutup'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-kk-new]', (x, e, { W }) => W(() => openCorpCard(null))],
  ['[data-kk-edit]', (x, e, { W }) => W(() => openCorpCard(x.dataset.kkEdit))],
  ['[data-kk-import]', (x, e, { W }) => W(() => openKkImport(x.dataset.kkImport))],
  ['[data-kk-rcpt]', (x, e, { W }) => W(async () => { const t = byId('cardTxns', x.dataset.kkRcpt), v = await promptDialog(`Nomor/keterangan struk ${t.merchant} ${money(t.amount)}:`, { title: 'Struk' }); if (!v || !v.trim()) return;
    try { await commitBatch([{ coll: 'cardTxns', data: { ...t, receipt: v.trim() } }], 'Struk kartu'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-kk-personal]', (x, e, { W }) => W(async () => { const t = byId('cardTxns', x.dataset.kkPersonal); try { await commitBatch([{ coll: 'cardTxns', data: { ...t, status: 'personal' } }], 'Transaksi pribadi'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-kk-unpersonal]', (x, e, { W }) => W(async () => { const t = byId('cardTxns', x.dataset.kkUnpersonal); try { await commitBatch([{ coll: 'cardTxns', data: { ...t, status: 'new' } }], 'Transaksi kartu'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-kk-post]', (x, e, { W }) => W(async () => { const card = byId('corpCards', x.dataset.kkPost), L = DB.cardTxns.filter(t => t.cardId === card.id && (t.status === 'personal' || (t.status === 'new' && t.acct && t.receipt)));
    if (!L.length) return toast('Belum ada transaksi yang lengkap (akun & struk)', 'err'); const d = L.map(t => t.date).sort().pop(); if (!await confirmDialog(`Bukukan ${L.length} transaksi (${money(sum(L, t => t.amount))}) ke utang kartu per ${fmtDate(d)}?`)) return; if (!await closeGuard([d])) return;
    try { await commitBatch(kkPostOps(card, L, d), 'Tagihan kartu korporat'); toast('Transaksi dibukukan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-kk-pay]', (x, e, { W }) => W(async () => { const card = byId('corpCards', x.dataset.kkPay), bal = acctBalance(card.acct), v = await promptDialog(`Jumlah dibayar ke ${card.bank || 'bank'} (saldo ${money(bal)}):`, { title: 'Bayar tagihan kartu', type: 'number', value: String(bal) }); if (v == null || !(num(v) > 0)) return;
    const d = todayISO(); if (!await closeGuard([d])) return; try { await commitBatch(kkPayOps(card, { date: d, amount: num(v), acct: firstBank() }), 'Bayar kartu'); toast('Pembayaran dicatat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
);
document.addEventListener('change', async e => {
  const s = e.target.closest?.('[data-kk-acct]'); if (!s) return;
  const t = byId('cardTxns', s.dataset.kkAcct); if (!t) return;
  const ops = [{ coll: 'cardTxns', data: { ...t, acct: s.value } }];
  try { await commitBatch(ops, 'Akun transaksi kartu'); if (t.category && s.value) await saveCompany({ ...DB.company, cardCatMap: { ...(DB.company.cardCatMap || {}), [t.category.toLowerCase()]: s.value } }).catch(() => {}); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
});
