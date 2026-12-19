'use strict';
/* =========================================================
   Perawatan & verifikasi aset tetap — Batch AB
   - Rencana perawatan per aset (berbasis waktu dan/atau meteran km/jam), jatuh tempo & terlambat
   - Riwayat perawatan + biaya (jurnal ke beban pemeliharaan)
   - Lokasi & penanggung jawab aset, label QR untuk ditempel
   - Verifikasi fisik (opname aset) dengan memindai QR lewat kamera: ditemukan, hilang, lokasi berbeda, kondisi
   ========================================================= */
SYS_ACCOUNTS.push(['a6990', '6-6990', 'Beban Pemeliharaan & Perbaikan Aset', 'expense', 'maint_exp']);
const ASSET_COND = { good: ['Baik', 'st-paid'], fair: ['Perlu perbaikan', 'st-partial'], broken: ['Rusak', 'st-overdue'] };
const liveAssets = () => DB.assets.filter(a => !a.disposed && a.active !== false);
const assetQrText = a => 'BKA:' + (a.code || a.id);
const assetByQr = code => { const c = String(code || '').trim(); const k = c.startsWith('BKA:') ? c.slice(4) : c; return liveAssets().find(a => a.code === k || a.id === k) || null; };
const locName = id => DB.classes.find(c => c.id === id)?.name || '';
const assetMeter = a => { const L = DB.assetMaint.filter(x => x.assetId === a.id && num(x.meter) > 0).sort((x, y) => y.date.localeCompare(x.date)); return Math.max(num(a.meter), num(L[0]?.meter)); };
/* Status setiap rencana: jatuh tempo berdasarkan tanggal (bulan) atau meteran, mana yang lebih dulu */
function maintDue(T = todayISO()) {
  const out = [];
  for (const a of liveAssets()) for (const p of a.maint || []) {
    const last = p.lastDate || a.acquisitionDate, byDate = num(p.months) ? addMonthsKeep(last, num(p.months)) : null;
    const meter = assetMeter(a), nextMeter = num(p.every) ? num(p.lastMeter) + num(p.every) : null;
    const dueDays = byDate ? daysBetween(T, byDate) : null, meterLeft = nextMeter != null ? round2(nextMeter - meter) : null;
    const over = (dueDays != null && dueDays < 0) || (meterLeft != null && meterLeft <= 0), soon = !over && ((dueDays != null && dueDays <= 14) || (meterLeft != null && meterLeft <= num(p.every) * 0.1));
    out.push({ a, p, last, byDate, dueDays, meter, nextMeter, meterLeft, status: over ? 'over' : soon ? 'soon' : 'ok' });
  }
  return out.sort((x, y) => ({ over: 0, soon: 1, ok: 2 }[x.status] - { over: 0, soon: 1, ok: 2 }[y.status]) || (x.byDate || '9999').localeCompare(y.byDate || '9999'));
}
function maintLogOps(a, { planId, date, task, cost = 0, payAcct, expAcct, meter, vendorId, note, cond }, alloc = numberAllocator()) {
  const id = uid(), ops = [], c = rp0(cost);
  let journalId = '';
  if (c > 0 && payAcct) {
    const j = { id: uid(), number: alloc('journal'), date, memo: `Perawatan ${a.name}: ${task}`, assetMaintId: id, ...(a.locationId ? { locationId: a.locationId } : {}),
      lines: [{ acct: expAcct || sysAcct('maint_exp').id, debit: c, credit: 0, desc: task, ...(vendorId ? { partyId: vendorId } : {}) }, { acct: payAcct, debit: 0, credit: c }] };
    ops.push({ coll: 'journals', data: j }); journalId = j.id;
  }
  ops.push({ coll: 'assetMaint', data: { id, assetId: a.id, planId: planId || '', date, task, cost: c, meter: num(meter) || '', vendorId: vendorId || '', note: note || '', cond: cond || '', journalId, by: (typeof API !== 'undefined' && API.user?.name) || '' } });
  const maint = (a.maint || []).map(p => p.id === planId ? { ...p, lastDate: date, lastMeter: num(meter) || p.lastMeter || 0 } : p);
  ops.push({ coll: 'assets', data: { ...a, maint, ...(num(meter) > num(a.meter) ? { meter: num(meter) } : {}), ...(cond ? { cond } : {}) } });
  return ops;
}
/* Ringkasan sesi verifikasi */
function auditSummary(s) {
  const scope = liveAssets().filter(a => !s.locationId || a.locationId === s.locationId), found = s.found || {};
  const rows = scope.map(a => ({ a, f: found[a.id] || null }));
  const extra = Object.keys(found).filter(id => !scope.some(a => a.id === id)).map(id => ({ a: byId('assets', id), f: found[id], extra: true })).filter(r => r.a);
  const all = [...rows, ...extra];
  return { rows: all, found: all.filter(r => r.f).length, missing: rows.filter(r => !r.f), moved: all.filter(r => r.f && s.locationId && r.a.locationId !== s.locationId), bad: all.filter(r => r.f && r.f.cond && r.f.cond !== 'good'), scope: scope.length };
}
function auditMark(s, a, patch = {}) {
  const found = { ...(s.found || {}) };
  found[a.id] = { at: new Date().toISOString(), cond: found[a.id]?.cond || 'good', ...patch };
  return { ...s, found };
}
function auditFinishOps(s, { updateLoc = true } = {}) {
  const S = auditSummary(s), ops = [];
  for (const r of S.rows) {
    if (!r.a) continue;
    const patch = {};
    if (r.f) { patch.lastSeen = s.date; if (r.a.missing) patch.missing = ''; if (r.f.cond) patch.cond = r.f.cond; if (updateLoc && s.locationId && r.a.locationId !== s.locationId) patch.locationId = s.locationId; }
    else if (!r.extra) patch.missing = s.date;
    if (Object.keys(patch).length) ops.push({ coll: 'assets', data: { ...r.a, ...patch } });
  }
  ops.push({ coll: 'assetAudits', data: { ...s, status: 'done', doneAt: new Date().toISOString(), result: { scope: S.scope, found: S.found, missing: S.missing.length, moved: S.moved.length, bad: S.bad.length } } });
  return ops;
}

function pageAssetCare(params) {
  const v = params.v || 'due', w = can('write'), T = todayISO(), D = maintDue(T);
  const seg = `<nav class="seg">${[['due', 'Jadwal perawatan'], ['log', 'Riwayat'], ['reg', 'Lokasi & penanggung jawab'], ['labels', 'Label QR'], ['verify', 'Verifikasi fisik']].map(([k, l]) => `<a href="#/asset-care?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  const yr = T.slice(0, 4), missing = liveAssets().filter(a => a.missing);
  const head = pageHead('Perawatan &amp; Verifikasi Aset', w ? `<button class="btn" data-am-log>${icon('plus', 16)} Catat perawatan</button>` : '', 'Jadwal servis berkala (waktu atau km/jam), riwayat dan biaya perawatan, label QR, serta opname fisik aset dengan kamera.') + tabs(ACCT_TABS, '#/asset-care') + seg +
    `<div class="kpis row"><div class="kpi ${D.some(x => x.status === 'over') ? 'warn' : ''}"><span>Perawatan terlambat</span><b>${D.filter(x => x.status === 'over').length}</b></div><div class="kpi"><span>Jatuh tempo ≤ 14 hari</span><b>${D.filter(x => x.status === 'soon').length}</b></div>
     <div class="kpi"><span>Biaya perawatan ${yr}</span><b>${money(sum(DB.assetMaint.filter(x => x.date.startsWith(yr)), x => num(x.cost)))}</b></div><div class="kpi ${missing.length ? 'warn' : ''}"><span>Aset tidak ditemukan</span><b>${missing.length}</b></div></div>`;
  if (!DB.assets.length) return head + '<div class="empty">Belum ada aset tetap. Tambahkan di <a href="#/assets">Aset Tetap</a>.</div>';
  if (v === 'log') {
    const list = DB.assetMaint.filter(x => !params.a || x.assetId === params.a).sort((a, b) => b.date.localeCompare(a.date));
    return head + dataTable([{ h: 'Tanggal', f: x => fmtDate(x.date) }, { h: 'Aset', f: x => esc(byId('assets', x.assetId)?.name || '?') }, { h: 'Pekerjaan', f: x => esc(x.task) + (x.note ? `<div class="muted small">${esc(x.note)}</div>` : '') },
      { h: 'Meteran', cls: 'num', f: x => x.meter ? _nf.format(x.meter) : '' }, { h: 'Bengkel/pemasok', f: x => esc(x.vendorId ? partyName('vendor', x.vendorId) : '') }, { h: 'Kondisi', f: x => x.cond ? `<span class="pill ${ASSET_COND[x.cond][1]}">${ASSET_COND[x.cond][0]}</span>` : '' },
      { h: 'Biaya', cls: 'num', f: x => x.cost ? money(x.cost) : '' }, { h: 'Oleh', f: x => esc(x.by || '') }], list, { empty: 'Belum ada riwayat perawatan.' });
  }
  if (v === 'reg') {
    return head + dataTable([{ h: 'Aset', f: a => `<b>${esc(a.name)}</b><div class="muted small">${esc(a.code || '')}</div>` }, { h: 'Lokasi', f: a => esc(locName(a.locationId)) || '<span class="muted">—</span>' },
      { h: 'Penanggung jawab', f: a => esc(employeeName(a.custodianId)) || '<span class="muted">—</span>' }, { h: 'Kondisi', f: a => a.cond ? `<span class="pill ${ASSET_COND[a.cond][1]}">${ASSET_COND[a.cond][0]}</span>` : '' },
      { h: 'Terakhir terlihat', f: a => a.missing ? `<span class="neg">tidak ditemukan ${fmtDate(a.missing)}</span>` : a.lastSeen ? fmtDate(a.lastSeen) : '—' }, { h: 'Rencana perawatan', f: a => (a.maint || []).map(p => esc(p.task)).join(', ') },
      { h: '', cls: 'right', f: a => w ? `<button class="btn sm link" data-am-setup="${a.id}">Atur</button>` : '' }], liveAssets());
  }
  if (v === 'labels') {
    const sel = liveAssets().filter(a => !params.loc || a.locationId === params.loc);
    return head + `<div class="actions"><select class="input" data-am-locf style="max-width:240px">${options(DB.classes.filter(c => c.kind === 'location'), params.loc || '', { blank: 'Semua lokasi' })}</select><button class="btn primary" data-am-print>${icon('print', 16)} Cetak label (${sel.length})</button></div>
      <p class="muted small">Tempel label pada aset. Kode QR berisi kode inventaris aset dan dipindai saat verifikasi fisik. Aset tanpa kode memakai ID internal — sebaiknya isi kode inventaris lebih dulu.</p>
      <div class="qr-labels">${sel.map(a => `<div class="qr-label">${QR.svg(assetQrText(a), 2, 2)}<div><b>${esc(a.name)}</b><div class="small">${esc(a.code || a.id)}</div><div class="muted small">${esc(DB.company.name || '')}${a.locationId ? ' · ' + esc(locName(a.locationId)) : ''}</div></div></div>`).join('')}</div>`;
  }
  if (v === 'verify') {
    const s = params.s ? byId('assetAudits', params.s) : null;
    if (!s) return head + `${w ? `<div class="actions"><button class="btn primary" data-av-new>${icon('camera', 16)} Mulai verifikasi fisik</button></div>` : ''}` + dataTable([
      { h: 'No.', f: x => `<a href="#/asset-care?v=verify&s=${x.id}"><b>${esc(x.number)}</b></a>` }, { h: 'Tanggal', f: x => fmtDate(x.date) }, { h: 'Lokasi', f: x => esc(locName(x.locationId)) || 'Semua' },
      { h: 'Hasil', f: x => { const r = x.result || (() => { const S = auditSummary(x); return { scope: S.scope, found: S.found, missing: S.missing.length }; })(); return `${r.found}/${r.scope} ditemukan${r.missing ? ` · <span class="neg">${r.missing} hilang</span>` : ''}`; } },
      { h: 'Status', f: x => x.status === 'done' ? '<span class="pill st-paid">Selesai</span>' : '<span class="pill st-open">Berjalan</span>' }], DB.assetAudits.slice().sort((a, b) => b.date.localeCompare(a.date)), { empty: 'Belum ada verifikasi fisik.' });
    const S = auditSummary(s), open = s.status !== 'done' && w;
    return head + `<div class="card"><div class="row-between"><h3>${esc(s.number)} · ${fmtDate(s.date)} · ${esc(locName(s.locationId)) || 'Semua lokasi'}</h3><a class="btn sm link" href="#/asset-care?v=verify">Kembali</a></div>
      <div class="kpis row"><div class="kpi"><span>Ditemukan</span><b>${S.found} / ${S.scope}</b></div><div class="kpi ${S.missing.length ? 'warn' : ''}"><span>Belum ditemukan</span><b>${S.missing.length}</b></div><div class="kpi"><span>Lokasi berbeda</span><b>${S.moved.length}</b></div><div class="kpi"><span>Kondisi tidak baik</span><b>${S.bad.length}</b></div></div>
      ${open ? `<div class="actions"><button class="btn primary" data-av-scan="${s.id}">${icon('camera', 16)} Pindai QR</button><input class="input" data-av-code="${s.id}" placeholder="atau ketik kode lalu Enter" style="max-width:260px"><button class="btn" data-av-finish="${s.id}">Selesaikan verifikasi</button></div>` : ''}</div>` + dataTable([
      { h: 'Aset', f: r => `<b>${esc(r.a.name)}</b><div class="muted small">${esc(r.a.code || '')}</div>` }, { h: 'Lokasi tercatat', f: r => esc(locName(r.a.locationId)) || '—' },
      { h: 'Status', f: r => r.f ? `<span class="pill st-paid">Ditemukan</span><div class="muted small">${fmtTime(r.f.at)}</div>${r.extra || (s.locationId && r.a.locationId !== s.locationId) ? '<div class="warn small">lokasi berbeda</div>' : ''}` : '<span class="pill st-overdue">Belum ditemukan</span>' },
      { h: 'Kondisi', f: r => r.f && open ? `<select class="input" data-av-cond="${s.id}:${r.a.id}">${Object.entries(ASSET_COND).map(([k, c]) => `<option value="${k}" ${r.f.cond === k ? 'selected' : ''}>${c[0]}</option>`).join('')}</select>` : r.f?.cond ? ASSET_COND[r.f.cond][0] : '' },
      { h: '', cls: 'right', f: r => open && !r.f ? `<button class="btn sm link" data-av-manual="${s.id}:${r.a.id}">Tandai ditemukan</button>` : '' },
    ], S.rows.sort((a, b) => !!a.f - !!b.f));
  }
  return head + dataTable([
    { h: 'Aset', f: x => `<b>${esc(x.a.name)}</b><div class="muted small">${esc(x.a.code || '')}${x.a.locationId ? ' · ' + esc(locName(x.a.locationId)) : ''}</div>` }, { h: 'Perawatan', f: x => esc(x.p.task) },
    { h: 'Interval', f: x => [num(x.p.months) ? `${x.p.months} bln` : '', num(x.p.every) ? `${_nf.format(x.p.every)} ${esc(x.p.unit || 'km')}` : ''].filter(Boolean).join(' / ') },
    { h: 'Terakhir', f: x => x.p.lastDate ? fmtDate(x.p.lastDate) + (x.p.lastMeter ? `<div class="muted small">${_nf.format(x.p.lastMeter)} ${esc(x.p.unit || 'km')}</div>` : '') : '<span class="muted">belum pernah</span>' },
    { h: 'Jatuh tempo', f: x => [x.byDate ? `${fmtDate(x.byDate)} <span class="muted small">(${x.dueDays < 0 ? `lewat ${-x.dueDays} hari` : `${x.dueDays} hari lagi`})</span>` : '', x.nextMeter != null ? `${_nf.format(x.nextMeter)} ${esc(x.p.unit || 'km')} <span class="muted small">(sisa ${_nf.format(x.meterLeft)})</span>` : ''].filter(Boolean).join('<br>') },
    { h: 'Status', f: x => `<span class="pill ${x.status === 'over' ? 'st-overdue' : x.status === 'soon' ? 'st-partial' : 'st-paid'}">${x.status === 'over' ? 'Terlambat' : x.status === 'soon' ? 'Segera' : 'Terjadwal'}</span>` },
    { h: 'Perkiraan biaya', cls: 'num', f: x => num(x.p.estCost) ? money(num(x.p.estCost)) : '' },
    { h: '', cls: 'right', f: x => w ? `<button class="btn sm link" data-am-log="${x.a.id}:${x.p.id}">Catat selesai</button>` : '' },
  ], D, { empty: 'Belum ada rencana perawatan. Buka tab Lokasi & penanggung jawab lalu klik Atur pada aset.' });
}
function openAssetSetup(id) {
  const a = byId('assets', id); if (!a) return;
  const row = p => `<tr data-r data-id="${p.id || ''}" data-last="${p.lastDate || ''}" data-lm="${p.lastMeter || ''}"><td><input class="input" name="task" value="${esc(p.task || '')}" placeholder="Ganti oli, servis AC…"></td><td style="width:90px"><input class="input num" type="number" name="months" value="${p.months || ''}"></td>
    <td style="width:110px"><input class="input num" type="number" name="every" value="${p.every || ''}"></td><td style="width:80px"><input class="input" name="unit" value="${esc(p.unit || 'km')}"></td><td style="width:130px"><input class="input num" type="number" name="estCost" value="${p.estCost || ''}"></td><td><button class="icon-btn" type="button" data-del>${icon('trash', 16)}</button></td></tr>`;
  const m = openModal({ title: 'Atur aset · ' + esc(a.name), size: 'lg', body: `<form data-as-f><div class="grid g3">
      ${field('Lokasi', `<select class="input" name="loc">${options(DB.classes.filter(c => c.kind === 'location'), a.locationId || '', { blank: '—' })}</select>`)}${field('Penanggung jawab', `<select class="input" name="cust">${options(DB.employees.filter(e => e.active !== false), a.custodianId || '', { blank: '—' })}</select>`)}
      ${field('Meteran saat ini (km/jam)', `<input class="input num" type="number" name="meter" value="${assetMeter(a) || ''}">`)}</div>
      <h4>Rencana perawatan berkala</h4><p class="muted small">Isi interval bulan, interval meteran, atau keduanya (mana yang tercapai lebih dulu).</p>
      <table class="table compact"><thead><tr><th>Pekerjaan</th><th class="num">Tiap (bulan)</th><th class="num">Tiap (meteran)</th><th>Satuan</th><th class="num">Perkiraan biaya</th><th></th></tr></thead><tbody data-rows>${(a.maint?.length ? a.maint : [{}]).map(row).join('')}</tbody></table>
      <button class="btn sm" type="button" data-add>${icon('plus', 14)} Tambah rencana</button></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const tb = $('[data-rows]', m.el), f = $('[data-as-f]', m.el);
  m.el.addEventListener('click', e => { if (e.target.closest('[data-add]')) tb.insertAdjacentHTML('beforeend', row({})); const d = e.target.closest('[data-del]'); if (d) d.closest('tr').remove(); });
  $('[data-ok]', m.el).onclick = async () => {
    const maint = $$('tr[data-r]', tb).map(tr => ({ id: tr.dataset.id || uid(), task: $('[name=task]', tr).value.trim(), months: num($('[name=months]', tr).value), every: num($('[name=every]', tr).value), unit: $('[name=unit]', tr).value.trim() || 'km', estCost: num($('[name=estCost]', tr).value), lastDate: tr.dataset.last || '', lastMeter: tr.dataset.lm ? num(tr.dataset.lm) : num(f.meter.value) })).filter(p => p.task && (p.months || p.every));
    try { await putRecord('assets', { ...a, maint, locationId: f.loc.value, custodianId: f.cust.value, meter: num(f.meter.value) }); toast('Aset disimpan'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openMaintLog(assetId, planId) {
  const list = liveAssets(); if (!list.length) return toast('Belum ada aset', 'err');
  const m = openModal({ title: 'Catat perawatan aset', size: 'md', body: `<form data-ml-f class="grid g2">
    ${field('Aset *', `<select class="input" name="asset">${options(list, assetId || '', { blank: 'Pilih aset' })}</select>`)}${field('Rencana', `<select class="input" name="plan"></select>`)}
    ${field('Pekerjaan *', `<input class="input" name="task">`, 'span2')}${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Meteran (km/jam)', `<input class="input num" type="number" name="meter">`)}
    ${field('Biaya', `<input class="input num" type="number" name="cost">`)}${field('Dibayar dari', `<select class="input" name="pay"><option value="">— sudah dicatat lewat tagihan/pengeluaran —</option>${options(DB.accounts.filter(x => ['bank', 'cc', 'ocl'].includes(x.type) && x.active !== false), '', { label: acctLabel })}</select>`)}
    ${field('Akun beban', acctSel('exp', sysAcct('maint_exp')?.id, x => ['expense', 'cogs', 'oe'].includes(x.type)))}${field('Bengkel/pemasok', `<select class="input" name="vendor">${options(DB.vendors, '', { blank: '—' })}</select>`)}
    ${field('Kondisi setelah perawatan', `<select class="input" name="cond"><option value="">—</option>${Object.entries(ASSET_COND).map(([k, c]) => `<option value="${k}">${c[0]}</option>`).join('')}</select>`)}${field('Catatan', `<input class="input" name="note">`)}</form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-ml-f]', m.el);
  const fill = () => { const a = byId('assets', f.asset.value); f.plan.innerHTML = '<option value="">— di luar rencana —</option>' + (a?.maint || []).map(p => `<option value="${p.id}" ${p.id === planId ? 'selected' : ''}>${esc(p.task)}</option>`).join(''); setTask(); };
  const setTask = () => { const a = byId('assets', f.asset.value), p = (a?.maint || []).find(x => x.id === f.plan.value); if (p) { f.task.value = p.task; if (!f.cost.value && p.estCost) f.cost.value = p.estCost; } };
  f.addEventListener('change', e => { if (e.target.name === 'asset') fill(); if (e.target.name === 'plan') setTask(); }); fill();
  $('[data-ok]', m.el).onclick = async () => {
    const a = byId('assets', f.asset.value); if (!a || !f.task.value.trim()) return toast('Pilih aset dan isi pekerjaan', 'err');
    if (num(f.cost.value) > 0 && f.pay.value && !await closeGuard([f.date.value])) return;
    const ops = maintLogOps(a, { planId: f.plan.value, date: f.date.value, task: f.task.value.trim(), cost: num(f.cost.value), payAcct: f.pay.value, expAcct: f.exp.value, meter: f.meter.value, vendorId: f.vendor.value, note: f.note.value.trim(), cond: f.cond.value });
    try { await commitBatch(ops, 'Perawatan ' + a.name); toast('Perawatan dicatat'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
async function auditScan(sid, code) {
  const s = byId('assetAudits', sid), a = assetByQr(code);
  if (!s) return;
  if (!a) { toast('Kode tidak dikenali: ' + code, 'err'); return; }
  if (s.found?.[a.id]) { toast(`${a.name} sudah tercatat`); return; }
  try { await putRecord('assetAudits', auditMark(s, a)); toast(`✓ ${a.name}${s.locationId && a.locationId !== s.locationId ? ' (lokasi berbeda)' : ''}`); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
}

ACCT_TABS.splice(ACCT_TABS.findIndex(t => t[0] === '#/assets') + 1, 0, ['#/asset-care', 'Perawatan aset']);
CLICK_EXT.push(
  ['[data-am-log]', (x, e, { W }) => W(() => { const [a, p] = (x.dataset.amLog || '').split(':'); openMaintLog(a, p); })],
  ['[data-am-setup]', (x, e, { W }) => W(() => openAssetSetup(x.dataset.amSetup))],
  ['[data-am-print]', () => { document.body.classList.add('print-qr'); window.print(); setTimeout(() => document.body.classList.remove('print-qr'), 500); }],
  ['[data-av-new]', (x, e, { W }) => W(async () => {
    const locs = DB.classes.filter(c => c.kind === 'location');
    const m = openModal({ title: 'Mulai verifikasi fisik aset', body: `<form data-avn class="grid g2">${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Lokasi yang diperiksa', `<select class="input" name="loc">${options(locs, '', { blank: 'Semua lokasi' })}</select>`)}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Mulai</button>' });
    const f = $('[data-avn]', m.el);
    $('[data-ok]', m.el).onclick = async () => { const s = { id: uid(), number: 'VA-' + (1001 + DB.assetAudits.length), date: f.date.value, locationId: f.loc.value, status: 'open', found: {} };
      try { await putRecord('assetAudits', s); m.close(); location.hash = '#/asset-care?v=verify&s=' + s.id; } catch (err) { toast(errMsg(err), 'err'); } };
  })],
  ['[data-av-scan]', x => openScanner(code => auditScan(x.dataset.avScan, code), { title: 'Pindai label QR aset', continuous: true })],
  ['[data-av-manual]', (x, e, { W }) => W(async () => { const [sid, aid] = x.dataset.avManual.split(':'); const s = byId('assetAudits', sid), a = byId('assets', aid); try { await putRecord('assetAudits', auditMark(s, a, { manual: true })); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-av-finish]', (x, e, { W }) => W(async () => {
    const s = byId('assetAudits', x.dataset.avFinish), S = auditSummary(s);
    if (!await confirmDialog(`Selesaikan verifikasi? ${S.found} dari ${S.scope} aset ditemukan; ${S.missing.length} aset akan ditandai tidak ditemukan${s.locationId ? ' dan lokasi aset yang ditemukan diperbarui' : ''}.`, { okText: 'Selesaikan' })) return;
    try { await commitBatch(auditFinishOps(s), 'Verifikasi aset ' + s.number); toast('Verifikasi selesai'); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  })],
);
document.addEventListener('change', async e => {
  const c = e.target.closest?.('[data-av-cond]');
  if (c) { const [sid, aid] = c.dataset.avCond.split(':'), s = byId('assetAudits', sid); try { await putRecord('assetAudits', { ...s, found: { ...s.found, [aid]: { ...s.found[aid], cond: c.value } } }); } catch (err) { toast(errMsg(err), 'err'); } return; }
  const l = e.target.closest?.('[data-am-locf]'); if (l) setQuery({ loc: l.value });
});
document.addEventListener('keydown', e => {
  const i = e.target.closest?.('[data-av-code]'); if (!i || e.key !== 'Enter') return; e.preventDefault();
  const v = i.value.trim(); i.value = ''; if (v) auditScan(i.dataset.avCode, v);
});
{ const prev = typeof extraTodos === 'function' ? extraTodos : () => [];
  extraTodos = function () {
    const items = prev(); if (!DB.assets.some(a => (a.maint || []).length)) return items;
    const over = maintDue().filter(x => x.status === 'over');
    if (over.length) items.push(`${icon('gear', 16)} <span><b>${over.length} perawatan aset</b> sudah lewat jadwal</span><a class="btn sm" href="#/asset-care">Lihat</a>`);
    return items;
  };
}
