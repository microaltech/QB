'use strict';
/* =========================================================
   Batch U (penjualan & layanan) — CRM pipeline, tanda tangan
   elektronik, impor pesanan marketplace, perintah kerja servis
   ========================================================= */
SYS_ACCOUNTS.push(['a6150', '6-6150', 'Biaya Marketplace', 'expense', 'mp_fee']);

/* =========================================================
   CRM pipeline
   ========================================================= */
const OPP_STAGES = [['lead', 'Prospek', 10], ['qualified', 'Terkualifikasi', 25], ['proposal', 'Penawaran', 50], ['negotiation', 'Negosiasi', 75], ['won', 'Menang', 100], ['lost', 'Kalah', 0]];
const OPP_OPEN = ['lead', 'qualified', 'proposal', 'negotiation'];
const OPP_SOURCES = ['Referensi', 'Website', 'Media sosial', 'Marketplace', 'Pameran', 'Telepon/WA masuk', 'Kunjungan sales', 'Lainnya'];
const OPP_ACTS = { call: 'Telepon', wa: 'WhatsApp', email: 'Email', meeting: 'Pertemuan', note: 'Catatan' };
const stageOf = k => OPP_STAGES.find(s => s[0] === k) || OPP_STAGES[0];
const oppProb = o => o.prob !== undefined && o.prob !== '' ? num(o.prob) : stageOf(o.stage)[2];
const oppParty = o => o.customerId ? partyName('customer', o.customerId) : (o.prospect?.company || o.prospect?.contact || '—');
const oppEstimate = o => o.estimateId ? getTxn('estimate', o.estimateId) : DB.estimates.find(e => e.oppId === o.id);
function oppStats(asOf = todayISO()) {
  const open = DB.opportunities.filter(o => OPP_OPEN.includes(o.stage || 'lead'));
  const since = addDays(asOf, -180), closed = DB.opportunities.filter(o => ['won', 'lost'].includes(o.stage) && (o.closedAt || o.closeDate || '') >= since);
  const won = closed.filter(o => o.stage === 'won');
  return {
    open, value: round2(sum(open, o => num(o.value))), weighted: round2(sum(open, o => num(o.value) * oppProb(o) / 100)),
    winRate: closed.length ? won.length / closed.length : null, wonValue: round2(sum(won, o => num(o.value))),
    due: open.filter(o => o.nextAt && o.nextAt <= asOf), stale: open.filter(o => o.closeDate && o.closeDate < asOf),
  };
}
function pageCRM(params) {
  const view = params.view || lsGet('bk-crm-view', 'board'), w = can('write'), q = (params.q || '').toLowerCase(), own = params.owner || '';
  lsSet('bk-crm-view', view);
  const S = oppStats();
  const match = o => (!q || [o.name, oppParty(o), o.prospect?.contact, o.owner].some(x => String(x || '').toLowerCase().includes(q))) && (!own || o.owner === own);
  const list = DB.opportunities.filter(match);
  const owners = [...new Set(DB.opportunities.map(o => o.owner).filter(Boolean))].sort();
  const card = o => {
    const est = oppEstimate(o), late = o.nextAt && o.nextAt <= todayISO();
    return `<div class="opp-card" draggable="${w}" data-opp="${o.id}"><b>${esc(o.name)}</b><div class="muted small">${esc(oppParty(o))}</div>
      <div class="opp-meta"><span class="money">${money(num(o.value))}</span><span class="muted small">${oppProb(o)}%</span></div>
      ${o.closeDate ? `<div class="small muted">Target ${fmtDate(o.closeDate)}</div>` : ''}${o.nextAt ? `<div class="small ${late ? 'neg' : 'muted'}">${icon('repeat', 12)} ${fmtDate(o.nextAt)} ${esc(o.nextNote || '')}</div>` : ''}
      ${est ? `<div class="small">${statusPill(docStatus('estimate', est))} ${esc(est.number)}</div>` : ''}${o.owner ? `<div class="small muted">${esc(o.owner)}</div>` : ''}</div>`;
  };
  const board = `<div class="kanban">${OPP_STAGES.map(([k, l]) => { const c = list.filter(o => (o.stage || 'lead') === k).sort((a, b) => (a.closeDate || '9').localeCompare(b.closeDate || '9'));
    const shown = ['won', 'lost'].includes(k) ? c.sort((a, b) => (b.closedAt || '').localeCompare(a.closedAt || '')).slice(0, 15) : c;
    return `<div class="kan-col" data-stage="${k}"><div class="kan-head"><b>${l}</b> <span class="muted small">${c.length} · ${money(sum(c, o => num(o.value)))}</span></div>${shown.map(card).join('')}${w && k === 'lead' ? `<button class="btn sm ghost" data-opp-new>${icon('plus', 14)} Peluang</button>` : ''}</div>`; }).join('')}</div>`;
  const table = dataTable([
    { h: 'Peluang', f: o => `<a href="#" data-opp="${o.id}"><b>${esc(o.name)}</b></a>` }, { h: 'Pelanggan / prospek', f: o => esc(oppParty(o)) },
    { h: 'Tahap', f: o => `<span class="pill stage-${o.stage || 'lead'}">${stageOf(o.stage)[1]}</span>` }, { h: 'Nilai', cls: 'num', f: o => money(num(o.value)) }, { h: 'Peluang %', cls: 'num', f: o => oppProb(o) + '%' },
    { h: 'Target closing', f: o => o.closeDate ? fmtDate(o.closeDate) : '' }, { h: 'Tindak lanjut', f: o => o.nextAt ? `<span class="${o.nextAt <= todayISO() ? 'neg' : ''}">${fmtDate(o.nextAt)}</span> ${esc(o.nextNote || '')}` : '' },
    { h: 'Sumber', f: o => esc(o.source || '') }, { h: 'Pemilik', f: o => esc(o.owner || '') },
  ], list.sort((a, b) => OPP_STAGES.findIndex(s => s[0] === (a.stage || 'lead')) - OPP_STAGES.findIndex(s => s[0] === (b.stage || 'lead')) || (a.closeDate || '').localeCompare(b.closeDate || '')), { empty: 'Belum ada peluang penjualan.' });
  afterRender(root => bindKanban(root));
  return pageHead('Pipeline Penjualan', w ? `<button class="btn primary" data-opp-new>${icon('plus', 16)} Peluang baru</button>` : '', 'Lacak prospek sampai menjadi penawaran dan faktur: tahap, nilai, peluang menang, dan jadwal tindak lanjut.') + tabs(SALES_TABS, '#/pipeline') +
    `<div class="kpis row"><div class="kpi"><span>Pipeline terbuka (${S.open.length})</span><b>${money(S.value)}</b></div><div class="kpi"><span>Perkiraan tertimbang</span><b>${money(S.weighted)}</b></div>
      <div class="kpi"><span>Rasio menang 180 hari</span><b>${S.winRate == null ? '—' : Math.round(S.winRate * 100) + '%'}</b></div><div class="kpi ${S.due.length ? 'warn' : ''}"><span>Tindak lanjut jatuh tempo</span><b>${S.due.length}</b></div></div>
    <div class="filters" data-filters><input class="input" name="q" placeholder="Cari peluang, pelanggan, pemilik" value="${esc(params.q || '')}">
      <select class="input" name="owner"><option value="">Semua pemilik</option>${owners.map(o => `<option ${o === own ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select><div class="grow"></div>
      <nav class="seg"><a href="#/pipeline?view=board" class="${view === 'board' ? 'active' : ''}">Papan</a><a href="#/pipeline?view=list" class="${view === 'list' ? 'active' : ''}">Daftar</a></nav></div>` +
    (view === 'list' ? table : board);
}
function bindKanban(main) {
  const root = $('.kanban', main);
  if (!root || !can('write')) return;
  let drag = null;
  root.addEventListener('dragstart', e => { const c = e.target.closest?.('.opp-card'); if (c) { drag = c.dataset.opp; e.dataTransfer.effectAllowed = 'move'; c.classList.add('dragging'); } });
  root.addEventListener('dragend', e => e.target.closest?.('.opp-card')?.classList.remove('dragging'));
  root.addEventListener('dragover', e => { const col = e.target.closest?.('.kan-col'); if (col && drag) { e.preventDefault(); col.classList.add('drop'); } });
  root.addEventListener('dragleave', e => e.target.closest?.('.kan-col')?.classList.remove('drop'));
  root.addEventListener('drop', async e => {
    const col = e.target.closest?.('.kan-col'); if (!col || !drag) return; e.preventDefault(); col.classList.remove('drop');
    const o = byId('opportunities', drag); drag = null; if (!o || (o.stage || 'lead') === col.dataset.stage) return;
    await setOppStage(o, col.dataset.stage);
  });
}
async function setOppStage(o, stage, extra = {}) {
  if (stage === 'lost' && !extra.lostReason) { const r = await promptDialog('Alasan kalah (harga, pesaing, ditunda, dll.)', { title: 'Peluang kalah' }); if (r == null) return; extra.lostReason = r; }
  const upd = { ...o, ...extra, stage, prob: '', closedAt: ['won', 'lost'].includes(stage) ? todayISO() : '', activities: [...(o.activities || []), { at: new Date().toISOString(), kind: 'note', text: `Tahap: ${stageOf(o.stage)[1]} → ${stageOf(stage)[1]}${extra.lostReason ? ' (' + extra.lostReason + ')' : ''}`, by: API.user?.name || '' }] };
  try { await putRecord('opportunities', upd); toast(`Dipindah ke ${stageOf(stage)[1]}`); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
}
function openOpp(id, preset = {}) {
  const src = id ? byId('opportunities', id) : null, w = can('write');
  const o = src ? structuredClone(src) : { name: '', stage: 'lead', value: '', closeDate: addDays(todayISO(), 30), owner: API.user?.name || '', source: '', prospect: {}, activities: [], ...preset };
  const est = src && oppEstimate(src);
  const acts = (o.activities || []).slice().reverse();
  const m = openModal({ title: src ? 'Peluang · ' + esc(o.name) : 'Peluang baru', size: 'lg', body: `<form data-opp-f class="grid g3">
      ${field('Nama peluang *', `<input class="input" name="name" required value="${esc(o.name)}" placeholder="mis. Pengadaan laptop kantor cabang">`, 'span2')}
      ${field('Tahap', `<select class="input" name="stage">${OPP_STAGES.map(([k, l, p]) => `<option value="${k}" ${k === (o.stage || 'lead') ? 'selected' : ''}>${l} (${p}%)</option>`).join('')}</select>`)}
      ${field('Pelanggan', `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false && !c.posDefault), o.customerId || '', { blank: '— Prospek baru (belum jadi pelanggan) —' })}</select>`, 'span2')}
      ${field('Nilai perkiraan', `<input class="input num" type="number" name="value" value="${o.value ?? ''}">`)}
      <div class="span3 grid g2" data-prospect ${o.customerId ? 'hidden' : ''}>${field('Perusahaan prospek', `<input class="input" name="pCompany" value="${esc(o.prospect?.company || '')}">`)}${field('Kontak', `<input class="input" name="pContact" value="${esc(o.prospect?.contact || '')}">`)}${field('Telepon/WA', `<input class="input" name="pPhone" value="${esc(o.prospect?.phone || '')}">`)}${field('Email', `<input class="input" type="email" name="pEmail" value="${esc(o.prospect?.email || '')}">`)}</div>
      ${field('Target closing', `<input class="input" type="date" name="closeDate" value="${o.closeDate || ''}">`)}
      ${field('Peluang menang % (kosong = sesuai tahap)', `<input class="input num" type="number" min="0" max="100" name="prob" value="${o.prob ?? ''}">`)}
      ${field('Sumber', `<select class="input" name="source"><option value=""></option>${OPP_SOURCES.map(s => `<option ${s === o.source ? 'selected' : ''}>${s}</option>`).join('')}</select>`)}
      ${field('Pemilik / sales', `<input class="input" name="owner" list="opp-owners" value="${esc(o.owner || '')}"><datalist id="opp-owners">${[...new Set([...DB.opportunities.map(x => x.owner), API.user?.name].filter(Boolean))].map(n => `<option value="${esc(n)}">`).join('')}</datalist>`)}
      ${field('Tindak lanjut berikutnya', `<input class="input" type="date" name="nextAt" value="${o.nextAt || ''}">`)}
      ${field('Rencana tindak lanjut', `<input class="input" name="nextNote" value="${esc(o.nextNote || '')}" placeholder="mis. kirim revisi harga">`)}
      ${field('Catatan', `<textarea class="input" name="memo" rows="2">${esc(o.memo || '')}</textarea>`, 'span3')}
      ${o.stage === 'lost' && o.lostReason ? `<div class="span3 alert warn">Alasan kalah: ${esc(o.lostReason)}</div>` : ''}
      ${src ? `<div class="span3"><div class="card-head"><h4>Aktivitas</h4>${w ? `<div class="row-gap"><select class="input sm" name="actKind">${Object.entries(OPP_ACTS).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select><input class="input" name="actText" placeholder="Hasil telepon, pertemuan, dll." style="min-width:260px"><button class="btn sm" type="button" data-act-add>Catat</button></div>` : ''}</div>
        <div class="opp-acts">${acts.length ? acts.map(a => `<div><span class="muted small">${fmtTime(a.at)} · ${OPP_ACTS[a.kind] || a.kind}${a.by ? ' · ' + esc(a.by) : ''}</span><div>${esc(a.text)}</div></div>`).join('') : '<p class="muted small">Belum ada aktivitas.</p>'}</div></div>` : ''}
    </form>`,
    footer: `<div class="foot-left"><button class="btn ghost" data-close>Batal</button>${src && w ? `<button class="btn ghost danger-text" data-opp-del>${icon('trash', 16)} Hapus</button>` : ''}</div>
      <div class="foot-right">${src && w ? (est ? `<button class="btn" data-opp-est-open>Buka ${esc(est.number)}</button>` : `<button class="btn" data-opp-est>Buat penawaran</button>`) + (OPP_OPEN.includes(o.stage || 'lead') ? `<button class="btn" data-opp-won>Menang</button><button class="btn" data-opp-lost>Kalah</button>` : '') : ''}${w ? '<button class="btn primary" data-opp-save>Simpan</button>' : ''}</div>` });
  const f = $('[data-opp-f]', m.el);
  f.customerId.onchange = () => { $('[data-prospect]', f).hidden = !!f.customerId.value; };
  const read = () => {
    const out = { ...o, id: o.id || uid(), name: f.name.value.trim(), stage: f.stage.value, customerId: f.customerId.value, value: round2(num(f.value.value)), closeDate: f.closeDate.value, prob: f.prob.value === '' ? '' : Math.min(100, Math.max(0, num(f.prob.value))),
      source: f.source.value, owner: f.owner.value.trim(), nextAt: f.nextAt.value, nextNote: f.nextNote.value.trim(), memo: f.memo.value.trim(), created: o.created || new Date().toISOString(),
      prospect: f.customerId.value ? {} : { company: f.pCompany.value.trim(), contact: f.pContact.value.trim(), phone: f.pPhone.value.trim(), email: f.pEmail.value.trim() } };
    if (!out.name) { toast('Nama peluang wajib diisi', 'err'); return null; }
    if (!out.customerId && !out.prospect.company && !out.prospect.contact) { toast('Pilih pelanggan atau isi nama prospek', 'err'); return null; }
    if (src && out.stage !== (src.stage || 'lead')) { out.activities = [...(out.activities || []), { at: new Date().toISOString(), kind: 'note', text: `Tahap: ${stageOf(src.stage)[1]} → ${stageOf(out.stage)[1]}`, by: API.user?.name || '' }]; out.closedAt = ['won', 'lost'].includes(out.stage) ? todayISO() : ''; }
    return out;
  };
  const save = async (after) => { const out = read(); if (!out) return null; try { await putRecord('opportunities', out); toast('Peluang disimpan'); m.close(); refresh(); if (after) after(out); return out; } catch (e) { toast(errMsg(e), 'err'); return null; } };
  $('[data-opp-save]', m.el)?.addEventListener('click', () => save());
  $('[data-act-add]', m.el)?.addEventListener('click', async () => {
    const text = f.actText.value.trim(); if (!text) return;
    const out = read(); if (!out) return;
    out.activities = [...(out.activities || []), { at: new Date().toISOString(), kind: f.actKind.value, text, by: API.user?.name || '' }];
    try { await putRecord('opportunities', out); m.close(); refresh(); openOpp(out.id); } catch (e) { toast(errMsg(e), 'err'); }
  });
  $('[data-opp-del]', m.el)?.addEventListener('click', async () => { if (!await confirmDialog('Hapus peluang ini?', { okText: 'Hapus', danger: true })) return; try { await commitBatch([{ coll: 'opportunities', id: o.id, delete: true }], 'Hapus peluang'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } });
  $('[data-opp-won]', m.el)?.addEventListener('click', () => { m.close(); setOppStage(src, 'won'); });
  $('[data-opp-lost]', m.el)?.addEventListener('click', () => { m.close(); setOppStage(src, 'lost'); });
  $('[data-opp-est-open]', m.el)?.addEventListener('click', () => { m.close(); openTxn('estimate', est.id); });
  $('[data-opp-est]', m.el)?.addEventListener('click', async () => {
    let out = read(); if (!out) return;
    if (!out.customerId) {
      if (!await confirmDialog(`Penawaran memerlukan pelanggan. Buat pelanggan <b>${esc(out.prospect.company || out.prospect.contact)}</b> dari data prospek?`, { okText: 'Buat pelanggan' })) return;
      const c = { id: uid(), name: out.prospect.company || out.prospect.contact, company: out.prospect.company || '', contact: out.prospect.contact || '', phone: out.prospect.phone || '', email: out.prospect.email || '', address: '', terms: 30, active: true, created: new Date().toISOString() };
      out = { ...out, customerId: c.id, prospect: {} };
      try { await commitBatch([{ coll: 'customers', data: c }, { coll: 'opportunities', data: out }], 'Prospek menjadi pelanggan'); } catch (e) { return toast(errMsg(e), 'err'); }
    } else { try { await putRecord('opportunities', out); } catch (e) { return toast(errMsg(e), 'err'); } }
    m.close();
    const c = getCustomer(out.customerId) || {};
    openTxn('estimate', null, { _doc: { customerId: out.customerId, email: c.email || '', billAddr: c.address || '', terms: c.terms ?? 30, oppId: out.id, memo: out.name, lines: [{ itemId: '', desc: out.name, qty: 1, rate: out.value || 0, taxable: !!num(DB.company.taxRate) }], taxRate: num(DB.company.taxRate) } });
  });
}
/* Penawaran dari peluang: tautkan & majukan tahap */
formExt({
  types: ['estimate'],
  after: (type, saved, isNew) => {
    const o = saved.oppId && byId('opportunities', saved.oppId); if (!o) return [];
    const ops = [];
    let stage = o.stage || 'lead';
    if (['lead', 'qualified'].includes(stage)) stage = 'proposal';
    if (saved.status === 'accepted' && OPP_OPEN.includes(stage)) stage = 'won';
    if (o.estimateId !== saved.id || stage !== (o.stage || 'lead')) ops.push({ coll: 'opportunities', data: { ...o, estimateId: saved.id, stage, prob: '', value: o.value || salesTotals(saved).dpp, closedAt: stage === 'won' ? todayISO() : o.closedAt || '',
      activities: [...(o.activities || []), { at: new Date().toISOString(), kind: 'note', text: isNew ? `Penawaran ${saved.number} dibuat` : `Penawaran ${saved.number} diperbarui${stage === 'won' ? ' (disetujui)' : ''}`, by: API.user?.name || '' }] } });
    return ops;
  },
});

/* =========================================================
   Perintah kerja servis
   ========================================================= */
const WO_ST = { open: ['Baru', 'st-open'], progress: ['Dikerjakan', 'st-partial'], waiting: ['Menunggu suku cadang', 'st-overdue'], done: ['Selesai', 'st-paid'], invoiced: ['Sudah ditagih', 'st-paid'], cancelled: ['Batal', 'st-void'] };
const woTotals = w => { const parts = round2(sum(w.parts || [], p => num(p.qty) * num(p.rate))), labor = round2(sum(w.labor || [], l => num(l.hours) * num(l.rate))); return { parts, labor, total: round2(parts + labor), hours: round2(sum(w.labor || [], l => num(l.hours))) }; };
const woTechs = () => [...new Set([...DB.workOrders.flatMap(w => [w.tech, ...(w.labor || []).map(l => l.tech)]), ...DB.employees.filter(e => e.active !== false).map(e => e.name)].filter(Boolean))].sort();
const laborAcct = () => (DB.accounts.find(a => a.type === 'income' && /jasa|servis|service/i.test(a.name) && a.active !== false) || DB.accounts.find(a => a.type === 'income') || {}).id;
function pageWorkOrders(params) {
  const st = params.status || 'active', w = can('write'), q = (params.q || '').toLowerCase();
  const all = DB.workOrders.slice().sort((a, b) => String(b.number).localeCompare(String(a.number), undefined, { numeric: true }));
  const pick = all.filter(x => (st === 'all' || (st === 'active' ? !['invoiced', 'cancelled'].includes(x.status) : x.status === st)) && (!q || [x.number, x.unit, x.serial, x.complaint, x.tech, partyName('customer', x.customerId)].some(v => String(v || '').toLowerCase().includes(q))));
  const cnt = k => all.filter(x => x.status === k).length, today = todayISO();
  return pageHead('Perintah Kerja Servis', w ? `<button class="btn primary" data-wo-new>${icon('plus', 16)} Perintah kerja baru</button>` : '', 'Terima unit servis/perbaikan, catat keluhan, teknisi, suku cadang, dan jam kerja, lalu tagihkan menjadi faktur.') + tabs(SALES_TABS, '#/work-orders') +
    `<div class="filters" data-filters><nav class="seg"><a href="#/work-orders" class="${st === 'active' ? 'active' : ''}">Aktif</a>${Object.entries(WO_ST).map(([k, [l]]) => `<a href="#/work-orders?status=${k}" class="${st === k ? 'active' : ''}">${l}${cnt(k) ? ` (${cnt(k)})` : ''}</a>`).join('')}<a href="#/work-orders?status=all" class="${st === 'all' ? 'active' : ''}">Semua</a></nav>
      <input class="input" name="q" placeholder="Cari no., unit, seri, teknisi" value="${esc(params.q || '')}"><input type="hidden" name="status" value="${esc(params.status || '')}"></div>` +
    dataTable([
      { h: 'No.', f: x => `<a href="#" data-open="workOrder" data-id="${x.id}"><b>${esc(x.number)}</b></a>` }, { h: 'Masuk', f: x => fmtDate(x.date) },
      { h: 'Pelanggan', f: x => esc(partyName('customer', x.customerId)) }, { h: 'Unit', f: x => `${esc(x.unit || '')}${x.serial ? `<div class="muted small">SN ${esc(x.serial)}</div>` : ''}` },
      { h: 'Keluhan', f: x => esc(String(x.complaint || '').slice(0, 70)) }, { h: 'Teknisi', f: x => esc(x.tech || '') },
      { h: 'Target selesai', f: x => x.dueDate ? `<span class="${x.dueDate < today && !['done', 'invoiced', 'cancelled'].includes(x.status) ? 'neg' : ''}">${fmtDate(x.dueDate)}</span>` : '' },
      { h: 'Status', f: x => `<span class="pill ${WO_ST[x.status || 'open'][1]}">${WO_ST[x.status || 'open'][0]}</span>` }, { h: 'Nilai', cls: 'num', f: x => money(woTotals(x).total) },
      { h: '', cls: 'right', f: x => w && x.status === 'done' ? `<button class="btn sm link" data-wo-inv="${x.id}">Buat faktur</button>` : x.invoiceId ? `<a href="#" data-open="invoice" data-id="${x.invoiceId}">${esc(getTxn('invoice', x.invoiceId)?.number || '')}</a>` : '' },
    ], pick, { empty: 'Belum ada perintah kerja.' });
}
function openWorkOrder(id) {
  const src = id ? byId('workOrders', id) : null, w = can('write');
  const x = src ? structuredClone(src) : { number: nextNumber('workOrder'), date: todayISO(), dueDate: addDays(todayISO(), 3), status: 'open', priority: 'normal', parts: [], labor: [{ desc: 'Jasa servis', hours: 1, rate: num(DB.company.woRate) || 0 }] };
  const items = DB.items.filter(i => i.active !== false);
  const pRow = p => `<tr><td><select class="input" name="pItem">${options(items, p.itemId || '', { blank: '— Suku cadang —' })}</select></td><td><input class="input" name="pDesc" value="${esc(p.desc || '')}"></td><td style="width:80px"><input class="input num" type="number" step="any" name="pQty" value="${p.qty ?? 1}"></td><td style="width:130px"><input class="input num" type="number" step="any" name="pRate" value="${p.rate ?? ''}"></td><td><button class="icon-btn" type="button" data-row-del>${icon('trash', 16)}</button></td></tr>`;
  const lRow = l => `<tr><td><input class="input" name="lDesc" value="${esc(l.desc || '')}"></td><td style="width:150px"><input class="input" name="lTech" list="wo-techs" value="${esc(l.tech || '')}"></td><td style="width:80px"><input class="input num" type="number" step="any" name="lHours" value="${l.hours ?? 1}"></td><td style="width:130px"><input class="input num" type="number" step="any" name="lRate" value="${l.rate ?? ''}"></td><td><button class="icon-btn" type="button" data-row-del>${icon('trash', 16)}</button></td></tr>`;
  const locked = x.status === 'invoiced';
  const m = openModal({ title: (src ? 'Perintah Kerja ' : 'Perintah kerja baru ') + esc(src ? x.number : ''), size: 'xl', body: `${x.invoiceId ? `<div class="alert info">Sudah ditagih: <a href="#" data-open="invoice" data-id="${x.invoiceId}">Faktur ${esc(getTxn('invoice', x.invoiceId)?.number || '')}</a></div>` : ''}
    <form data-wo-f class="grid g3"><datalist id="wo-techs">${woTechs().map(t => `<option value="${esc(t)}">`).join('')}</datalist>
      ${field('No.', `<input class="input" name="number" value="${esc(x.number)}">`)}${field('Tanggal masuk', `<input class="input" type="date" name="date" value="${x.date}">`)}
      ${field('Target selesai', `<input class="input" type="date" name="dueDate" value="${x.dueDate || ''}">`)}${field('Status', `<select class="input" name="status">${Object.entries(WO_ST).map(([k, [l]]) => `<option value="${k}" ${k === (x.status || 'open') ? 'selected' : ''} ${k === 'invoiced' && x.status !== 'invoiced' ? 'disabled' : ''}>${l}</option>`).join('')}</select>`)}
      ${field('Pelanggan *', `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), x.customerId || '', { blank: '— Pilih —' })}</select>`, 'span2')}
      ${field('Unit / barang', `<input class="input" name="unit" value="${esc(x.unit || '')}" placeholder="mis. Laptop Lenovo T14, AC Daikin 1 PK, B 1234 XY">`)}${field('No. seri / plat', `<input class="input" name="serial" value="${esc(x.serial || '')}">`)}
      ${field('Keluhan', `<textarea class="input" name="complaint" rows="2">${esc(x.complaint || '')}</textarea>`, 'span2')}${field('Diagnosis / pekerjaan', `<textarea class="input" name="diagnosis" rows="2">${esc(x.diagnosis || '')}</textarea>`, 'span2')}
      ${field('Teknisi utama', `<input class="input" name="tech" list="wo-techs" value="${esc(x.tech || '')}">`)}${field('Prioritas', `<select class="input" name="priority">${[['low', 'Rendah'], ['normal', 'Normal'], ['high', 'Tinggi'], ['urgent', 'Mendesak']].map(([k, l]) => `<option value="${k}" ${k === x.priority ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
      ${field('Garansi servis (hari)', `<input class="input num" type="number" min="0" name="warrantyDays" value="${x.warrantyDays ?? ''}">`)}${field('Kelengkapan diterima', `<input class="input" name="accessories" value="${esc(x.accessories || '')}" placeholder="charger, tas, kunci…">`)}
      <div class="span3"><h4>Suku cadang</h4><table class="table compact"><thead><tr><th>Produk</th><th>Keterangan</th><th class="num">Qty</th><th class="num">Harga</th><th></th></tr></thead><tbody data-parts>${(x.parts || []).map(pRow).join('')}</tbody></table><button class="btn sm" type="button" data-add-part>${icon('plus', 14)} Suku cadang</button></div>
      <div class="span3"><h4>Jasa / jam kerja</h4><table class="table compact"><thead><tr><th>Pekerjaan</th><th>Teknisi</th><th class="num">Jam</th><th class="num">Tarif/jam</th><th></th></tr></thead><tbody data-labor>${(x.labor || []).map(lRow).join('')}</tbody></table><button class="btn sm" type="button" data-add-labor>${icon('plus', 14)} Jasa</button></div>
      <div class="span3 right"><b data-wo-tot></b></div></form>`,
    footer: `<div class="foot-left"><button class="btn ghost" data-close>Batal</button>${src && w && !locked ? `<button class="btn ghost danger-text" data-wo-del>${icon('trash', 16)} Hapus</button>` : ''}${src ? `<button class="btn ghost" data-wo-print>${icon('print', 16)} Cetak tanda terima</button>` : ''}</div>
      <div class="foot-right">${w && !locked ? `${src && x.status !== 'invoiced' ? '<button class="btn" data-wo-save-inv>Simpan &amp; buat faktur</button>' : ''}<button class="btn primary" data-wo-save>Simpan</button>` : ''}</div>` });
  const f = $('[data-wo-f]', m.el);
  const read = () => ({
    parts: $$('[data-parts] tr', f).map(tr => ({ itemId: $('[name=pItem]', tr).value, desc: $('[name=pDesc]', tr).value.trim(), qty: num($('[name=pQty]', tr).value), rate: num($('[name=pRate]', tr).value) })).filter(p => p.itemId || p.desc),
    labor: $$('[data-labor] tr', f).map(tr => ({ desc: $('[name=lDesc]', tr).value.trim(), tech: $('[name=lTech]', tr).value.trim(), hours: num($('[name=lHours]', tr).value), rate: num($('[name=lRate]', tr).value) })).filter(l => l.desc),
  });
  const tot = () => { const t = woTotals(read()); $('[data-wo-tot]', f).textContent = `Suku cadang ${money(t.parts)} · Jasa ${money(t.labor)} (${t.hours} jam) · Total ${money(t.total)}`; };
  f.addEventListener('input', tot); tot();
  f.addEventListener('change', e => { const s = e.target.closest('[name=pItem]'); if (s) { const it = getItem(s.value), tr = s.closest('tr'); if (it) { $('[name=pDesc]', tr).value = it.desc || it.name; $('[name=pRate]', tr).value = it.price ?? ''; tot(); } } });
  f.addEventListener('click', e => {
    if (e.target.closest('[data-add-part]')) $('[data-parts]', f).insertAdjacentHTML('beforeend', pRow({}));
    if (e.target.closest('[data-add-labor]')) $('[data-labor]', f).insertAdjacentHTML('beforeend', lRow({ hours: 1, rate: num(DB.company.woRate) || '' }));
    const d = e.target.closest('[data-row-del]'); if (d) { d.closest('tr').remove(); tot(); }
  });
  const save = async () => {
    const r = read();
    const out = { ...x, id: x.id || uid(), number: f.number.value.trim(), date: f.date.value, dueDate: f.dueDate.value, status: f.status.value, customerId: f.customerId.value, unit: f.unit.value.trim(), serial: f.serial.value.trim(),
      complaint: f.complaint.value.trim(), diagnosis: f.diagnosis.value.trim(), tech: f.tech.value.trim(), priority: f.priority.value, warrantyDays: f.warrantyDays.value === '' ? '' : Math.round(num(f.warrantyDays.value)), accessories: f.accessories.value.trim(), ...r, created: x.created || new Date().toISOString() };
    if (!out.customerId) { toast('Pilih pelanggan', 'err'); return null; }
    if (!out.number || DB.workOrders.some(y => y.id !== out.id && y.number === out.number)) { toast('Nomor kosong atau sudah dipakai', 'err'); return null; }
    if (src && src.status !== out.status) out.history = [...(x.history || []), { at: new Date().toISOString(), from: src.status, to: out.status, by: API.user?.name || '' }];
    if (out.status === 'done' && !out.doneAt) out.doneAt = todayISO();
    try { await putRecord('workOrders', out); toast('Perintah kerja disimpan'); m.close(); refresh(); return out; } catch (e) { toast(errMsg(e), 'err'); return null; }
  };
  $('[data-wo-save]', m.el)?.addEventListener('click', save);
  $('[data-wo-save-inv]', m.el)?.addEventListener('click', async () => { const out = await save(); if (out) woToInvoice(out.id); });
  $('[data-wo-print]', m.el)?.addEventListener('click', () => printWorkOrder(x));
  $('[data-wo-del]', m.el)?.addEventListener('click', async () => { if (!await confirmDialog('Hapus perintah kerja ini?', { okText: 'Hapus', danger: true })) return; try { await commitBatch([{ coll: 'workOrders', id: x.id, delete: true }], 'Hapus perintah kerja'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } });
}
function woToInvoice(id) {
  const x = byId('workOrders', id); if (!x) return;
  if (x.invoiceId && getTxn('invoice', x.invoiceId)) return openTxn('invoice', x.invoiceId);
  const c = getCustomer(x.customerId) || {}, tax = !!num(DB.company.taxRate), inc = laborAcct();
  const lines = [...(x.parts || []).map(p => ({ itemId: p.itemId || '', desc: p.desc || getItem(p.itemId)?.name || '', qty: num(p.qty) || 1, rate: num(p.rate), taxable: tax })),
    ...(x.labor || []).map(l => ({ itemId: '', desc: `${l.desc}${l.tech ? ' — ' + l.tech : ''} (${l.hours} jam)`, qty: num(l.hours) || 1, rate: num(l.rate), taxable: tax, incAcct: inc }))];
  openTxn('invoice', null, { _doc: { customerId: x.customerId, email: c.email || '', billAddr: c.address || '', terms: c.terms ?? 0, workOrderId: x.id, taxRate: num(DB.company.taxRate), lines,
    memo: `Servis ${x.number}${x.unit ? ' · ' + x.unit : ''}`, message: [x.diagnosis, x.warrantyDays ? `Garansi servis ${x.warrantyDays} hari.` : ''].filter(Boolean).join('\n') } });
}
formExt({
  types: ['invoice'],
  after: (type, saved, isNew) => {
    const x = saved.workOrderId && byId('workOrders', saved.workOrderId);
    if (!x || (x.invoiceId === saved.id && x.status === 'invoiced')) return [];
    return [{ coll: 'workOrders', data: { ...x, status: 'invoiced', invoiceId: saved.id, history: [...(x.history || []), { at: new Date().toISOString(), from: x.status, to: 'invoiced', by: API.user?.name || '' }] } }];
  },
  unlink: (type, doc) => { const x = doc.workOrderId && byId('workOrders', doc.workOrderId); return x && x.invoiceId === doc.id ? [{ coll: 'workOrders', data: { ...x, status: 'done', invoiceId: '' } }] : []; },
});
function printWorkOrder(x) {
  const co = DB.company, c = getCustomer(x.customerId) || {}, t = woTotals(x);
  const m = openModal({ title: 'Tanda terima servis', size: 'lg', cls: 'printable', body: `<div class="print-doc"><div class="pd-head"><div>${typeof pdLogo === 'function' ? pdLogo(co) : ''}<h2>${esc(co.legalName || co.name)}</h2><div class="pre">${esc(co.address || '')}</div><div>${esc(co.phone || '')}</div></div>
      <div class="pd-title"><h1>Tanda Terima Servis</h1><table><tr><td>No.</td><td>${esc(x.number)}</td></tr><tr><td>Tanggal masuk</td><td>${fmtDate(x.date)}</td></tr>${x.dueDate ? `<tr><td>Perkiraan selesai</td><td>${fmtDate(x.dueDate)}</td></tr>` : ''}</table></div></div>
    <table class="table compact"><tr><td style="width:30%">Pelanggan</td><td><b>${esc(c.name || '')}</b> ${esc(c.phone || '')}</td></tr><tr><td>Unit</td><td>${esc(x.unit || '')}${x.serial ? ' · SN ' + esc(x.serial) : ''}</td></tr>
      <tr><td>Kelengkapan</td><td>${esc(x.accessories || '—')}</td></tr><tr><td>Keluhan</td><td>${esc(x.complaint || '')}</td></tr>${x.diagnosis ? `<tr><td>Pekerjaan</td><td>${esc(x.diagnosis)}</td></tr>` : ''}${t.total ? `<tr><td>Perkiraan biaya</td><td>${money(t.total)}</td></tr>` : ''}</table>
    <p class="small muted">Barang yang tidak diambil dalam 90 hari setelah pemberitahuan selesai di luar tanggung jawab kami. Harap bawa tanda terima ini saat pengambilan.</p>
    <div class="grid g2" style="margin-top:40px;text-align:center"><div>Pelanggan<br><br><br>( ${esc(c.name || '')} )</div><div>Penerima<br><br><br>( ${esc(x.tech || API.user?.name || '')} )</div></div></div>`,
    footer: `<button class="btn" data-close>Tutup</button><button class="btn primary" data-print>${icon('print', 16)} Cetak</button>` });
  $('[data-print]', m.el).onclick = () => window.print();
}

/* =========================================================
   Impor pesanan marketplace
   ========================================================= */
const MP_CHANNELS = { shopee: 'Shopee', tokopedia: 'Tokopedia', tiktok: 'TikTok Shop', lazada: 'Lazada', other: 'Marketplace lain' };
/* Nama kolom yang lazim di file ekspor tiap marketplace (huruf kecil, tanpa spasi berlebih) */
const MP_FIELDS = {
  order: ['no. pesanan', 'no pesanan', 'nomor pesanan', 'order id', 'order no', 'nomor invoice', 'invoice', 'no. invoice', 'order number'],
  date: ['waktu pesanan dibuat', 'tanggal pesanan', 'created time', 'order creation date', 'tanggal pembayaran', 'waktu pembayaran dilakukan', 'paid time', 'payment date', 'order date', 'tanggal'],
  status: ['status pesanan', 'order status', 'status', 'order substatus'],
  sku: ['nomor referensi sku', 'sku induk', 'seller sku', 'sku penjual', 'nomor sku', 'sku', 'seller_sku', 'sku id'],
  product: ['nama produk', 'product name', 'nama barang', 'item name', 'produk'],
  qty: ['jumlah', 'quantity', 'jumlah produk dibeli', 'qty', 'jumlah barang'],
  price: ['harga setelah diskon', 'harga jual (idr)', 'harga satuan', 'unit price', 'harga', 'sku unit original price', 'harga awal'],
  lineTotal: ['total harga produk', 'sku subtotal after discount', 'subtotal produk', 'total harga', 'subtotal'],
  buyer: ['username (pembeli)', 'nama pembeli', 'buyer username', 'buyer name', 'nama penerima', 'recipient'],
};
const MP_FEE_HINT = /biaya (admin|administrasi|layanan|komisi|transaksi|program|proses)|commission|platform fee|service fee|transaction fee|payment fee|fee/i;
const MP_CANCEL = /batal|cancel|dikembalikan|pengembalian|return|refund|gagal|failed|unpaid|belum bayar/i;
const mpCfg = () => ({ skuMap: {}, incl: !!num(DB.company.taxRate), ...(DB.company.marketplace || {}) });
function mpGuess(headers) {
  const h = headers.map(x => String(x || '').trim().toLowerCase().replace(/\s+/g, ' '));
  const map = {};
  for (const [k, names] of Object.entries(MP_FIELDS)) { let i = -1; for (const n of names) { i = h.indexOf(n); if (i >= 0) break; } if (i < 0) for (const n of names) { i = h.findIndex(x => x.includes(n)); if (i >= 0) break; } map[k] = i; }
  map.fees = h.map((x, i) => MP_FEE_HINT.test(x) && !/ongkos|ongkir|shipping|pengiriman/i.test(x) ? i : -1).filter(i => i >= 0);
  return map;
}
const mpNum = v => { if (typeof v === 'number') return v; let s = String(v ?? '').replace(/[^\d,.-]/g, ''); if (/\d\.\d{3}(\D|$)/.test(s) && !/,\d{1,2}$/.test(s)) s = s.replace(/\./g, ''); if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.'); else s = s.replace(/,/g, ''); return num(s); };
const mpDate = v => {
  if (typeof v === 'number' && v > 20000 && v < 80000) return new Date(Date.UTC(1899, 11, 30) + v * 864e5).toISOString().slice(0, 10);
  const s = String(v || '').trim(); let m;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  if ((m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/))) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return '';
};
const mpItem = (sku, name, cfg) => { const k = String(sku || '').trim(); if (k && cfg.skuMap[k]) return getItem(cfg.skuMap[k]); return (k && DB.items.find(i => i.sku === k || i.barcode === k)) || (name && DB.items.find(i => i.name.toLowerCase() === String(name).trim().toLowerCase())) || null; };
/* Kelompokkan baris → pesanan */
function mpOrders(rows, map, cfg) {
  const by = new Map(), g = (r, k) => map[k] >= 0 ? r[map[k]] : '';
  for (const r of rows) {
    const no = String(g(r, 'order') || '').trim(); if (!no) continue;
    let o = by.get(no);
    if (!o) { o = { no, date: mpDate(g(r, 'date')), status: String(g(r, 'status') || ''), buyer: String(g(r, 'buyer') || ''), lines: [], fees: 0, feeSeen: false }; by.set(no, o); }
    const qty = mpNum(g(r, 'qty')) || 1, lt = map.lineTotal >= 0 ? mpNum(g(r, 'lineTotal')) : 0, unit = map.price >= 0 ? mpNum(g(r, 'price')) : (lt ? lt / qty : 0);
    const sku = String(g(r, 'sku') || '').trim(), name = String(g(r, 'product') || '').trim();
    if (sku || name) o.lines.push({ sku, name, qty, rate: round2(unit || (lt ? lt / qty : 0)), item: mpItem(sku, name, cfg) });
    /* Biaya per pesanan sering diulang di setiap baris produk: ambil sekali per pesanan */
    if (!o.feeSeen) { o.fees = round2(sum(map.fees, i => Math.abs(mpNum(r[i])))); o.feeSeen = true; }
  }
  return [...by.values()].map(o => ({ ...o, cancelled: MP_CANCEL.test(o.status), gross: round2(sum(o.lines, l => l.qty * l.rate)) }));
}
let MP = null;
function pageMarketplace() {
  const cfg = mpCfg(), imported = DB.salesReceipts.filter(d => d.mpOrder);
  const byCh = Object.keys(MP_CHANNELS).map(k => ({ k, n: imported.filter(d => d.mpChannel === k).length, last: imported.filter(d => d.mpChannel === k).reduce((a, d) => d.date > a ? d.date : a, '') })).filter(x => x.n);
  afterRender(root => bindMarketplace(root));
  return pageHead('Impor Pesanan Marketplace', '', 'Unggah file ekspor pesanan dari Shopee, Tokopedia, TikTok Shop, atau Lazada. Setiap pesanan menjadi kuitansi penjualan ke akun saldo marketplace, stok berkurang, dan biaya admin dijurnal ke Biaya Marketplace.') + tabs(SALES_TABS, '#/marketplace') +
    `<div class="card"><form class="grid g3" data-mp-f>${field('Marketplace', `<select class="input" name="ch">${Object.entries(MP_CHANNELS).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}
      ${field('File pesanan (.xlsx / .csv)', `<input class="input" type="file" name="file" accept=".xlsx,.csv,.txt">`)}
      <label class="check"><input type="checkbox" name="incl" ${cfg.incl ? 'checked' : ''} ${num(DB.company.taxRate) ? '' : 'disabled'}> Harga sudah termasuk PPN</label></form>
      <p class="muted small">Pesanan berstatus batal/dikembalikan dilewati. Pesanan yang sudah pernah diimpor (berdasarkan nomor pesanan) tidak diimpor dua kali. Pencairan saldo ke rekening bank dicatat sebagai <a href="#" data-open="transfer">Transfer</a> dari akun saldo marketplace.</p></div>
    <div data-mp-out></div>` +
    (byCh.length ? `<h3 class="section-title">Sudah diimpor</h3>` + dataTable([{ h: 'Marketplace', f: x => MP_CHANNELS[x.k] }, { h: 'Pesanan', cls: 'num', f: x => x.n }, { h: 'Pesanan terakhir', f: x => fmtDate(x.last) },
      { h: 'Saldo akun', cls: 'num', f: x => { const a = mpAcct(x.k); return a ? money(acctBalance(a.id)) : ''; } }], byCh) : '');
}
const mpAcct = ch => DB.accounts.find(a => a.mpChannel === ch);
function bindMarketplace(root) {
  const f = $('[data-mp-f]', root), out = $('[data-mp-out]', root); if (!f) return;
  const render = () => {
    if (!MP) { out.innerHTML = ''; return; }
    const cfg = mpCfg(), ch = f.ch.value, done = new Set(DB.salesReceipts.filter(d => d.mpChannel === ch && d.mpOrder).map(d => d.mpOrder));
    const orders = mpOrders(MP.rows, MP.map, cfg).map(o => ({ ...o, dup: done.has(o.no) }));
    const ok = orders.filter(o => !o.cancelled && !o.dup && o.lines.length && o.date), unmatched = new Map();
    for (const o of ok) for (const l of o.lines) if (!l.item) unmatched.set(l.sku || l.name, l);
    MP.ok = ok;
    const colSel = (k, lbl) => field(lbl, `<select class="input" data-mp-map="${k}"><option value="-1">—</option>${MP.headers.map((h, i) => `<option value="${i}" ${MP.map[k] === i ? 'selected' : ''}>${esc(h)}</option>`).join('')}</select>`);
    out.innerHTML = `<div class="card"><h3>Pemetaan kolom</h3><div class="grid g5">${colSel('order', 'No. pesanan *')}${colSel('date', 'Tanggal *')}${colSel('status', 'Status')}${colSel('sku', 'SKU')}${colSel('product', 'Nama produk')}${colSel('qty', 'Jumlah')}${colSel('price', 'Harga satuan')}${colSel('lineTotal', 'Subtotal baris')}${colSel('buyer', 'Pembeli')}</div>
      <div class="small"><b>Kolom biaya (dipotong marketplace):</b> ${MP.headers.map((h, i) => `<label class="check inline"><input type="checkbox" data-mp-fee="${i}" ${MP.map.fees.includes(i) ? 'checked' : ''}> ${esc(h)}</label>`).join(' ')}</div></div>
      <div class="kpis row"><div class="kpi"><span>Baris file</span><b>${MP.rows.length}</b></div><div class="kpi"><span>Pesanan siap diimpor</span><b>${ok.length}</b></div><div class="kpi"><span>Dilewati (batal / sudah ada)</span><b>${orders.filter(o => o.cancelled).length} / ${orders.filter(o => o.dup).length}</b></div>
        <div class="kpi"><span>Penjualan kotor</span><b>${money(sum(ok, o => o.gross))}</b></div><div class="kpi"><span>Biaya marketplace</span><b>${money(sum(ok, o => o.fees))}</b></div></div>
      ${unmatched.size ? `<div class="card"><h3>Produk belum dikenali (${unmatched.size})</h3><p class="muted small">Pilih produk BukuKas untuk tiap SKU agar stok berkurang. Pemetaan disimpan untuk impor berikutnya. Yang dibiarkan kosong dicatat sebagai penjualan tanpa stok.</p>
        ${dataTable([{ h: 'SKU', f: l => esc(l.sku || '—') }, { h: 'Nama di marketplace', f: l => esc(l.name) }, { h: 'Produk BukuKas', f: l => `<select class="input" data-mp-sku="${esc(l.sku || l.name)}">${options(DB.items.filter(i => i.active !== false), '', { blank: '— Tanpa stok —' })}</select>` }], [...unmatched.values()])}</div>` : ''}
      ${dataTable([{ h: 'No. pesanan', f: o => esc(o.no) }, { h: 'Tanggal', f: o => o.date ? fmtDate(o.date) : '<span class="neg">?</span>' }, { h: 'Status', f: o => o.dup ? '<span class="pill st-void">Sudah diimpor</span>' : o.cancelled ? `<span class="pill st-void">${esc(o.status)}</span>` : esc(o.status) },
        { h: 'Produk', f: o => o.lines.map(l => `${esc(l.item ? l.item.name : l.name)} × ${l.qty}`).join('<br>') }, { h: 'Kotor', cls: 'num', f: o => money(o.gross) }, { h: 'Biaya', cls: 'num', f: o => money(o.fees) }, { h: 'Bersih', cls: 'num', f: o => money(o.gross - o.fees) }],
        orders.slice(0, 200))}${orders.length > 200 ? `<p class="muted small">… dan ${orders.length - 200} pesanan lain</p>` : ''}
      <div class="right">${can('write') && ok.length ? `<button class="btn primary" data-mp-go>Impor ${ok.length} pesanan</button>` : ''}</div>`;
  };
  f.addEventListener('change', async e => {
    if (e.target.name === 'file' && e.target.files[0]) {
      const file = e.target.files[0];
      try {
        const rows = /\.xlsx$/i.test(file.name) ? await readXlsx(file) : (t => parseCSV(t, detectDelim(t)))(await file.text());
        const hi = rows.findIndex(r => r.filter(x => String(x || '').trim()).length >= 3); if (hi < 0) throw new Error('File kosong');
        MP = { headers: rows[hi].map(x => String(x || '').trim()), rows: rows.slice(hi + 1).filter(r => r.some(x => String(x ?? '').trim())), map: null };
        MP.map = mpGuess(MP.headers);
        if (MP.map.order < 0) toast('Kolom nomor pesanan tidak dikenali — pilih manual', 'err');
      } catch (err) { MP = null; toast(errMsg(err), 'err'); }
    }
    render();
  });
  out.addEventListener('change', e => {
    const s = e.target.closest('[data-mp-map]'); if (s) { MP.map[s.dataset.mpMap] = +s.value; render(); }
    const c = e.target.closest('[data-mp-fee]'); if (c) { const i = +c.dataset.mpFee; MP.map.fees = c.checked ? [...MP.map.fees, i] : MP.map.fees.filter(x => x !== i); render(); }
  });
  out.addEventListener('click', e => { if (e.target.closest('[data-mp-go]')) mpImport(f, out); });
}
async function mpImport(f, out) {
  const ch = f.ch.value, cfg = mpCfg(), skuMap = { ...cfg.skuMap };
  for (const s of $$('[data-mp-sku]', out)) if (s.value) skuMap[s.dataset.mpSku] = s.value;
  const cfg2 = { ...cfg, skuMap, incl: f.incl.checked };
  const orders = mpOrders(MP.rows, MP.map, cfg2), done = new Set(DB.salesReceipts.filter(d => d.mpChannel === ch && d.mpOrder).map(d => d.mpOrder));
  const ok = orders.filter(o => !o.cancelled && !done.has(o.no) && o.lines.length && o.date);
  if (!ok.length) return toast('Tidak ada pesanan baru');
  const dates = [...new Set(ok.map(o => o.date))];
  if (!await closeGuard(dates)) return;
  const ops = [], alloc = numberAllocator(), rate = num(DB.company.taxRate), now = new Date().toISOString();
  let acct = mpAcct(ch);
  if (!acct) { const code = '1-11' + (60 + Object.keys(MP_CHANNELS).indexOf(ch)); acct = { id: uid(), code, name: 'Saldo ' + MP_CHANNELS[ch], type: 'bank', mpChannel: ch, desc: 'Saldo penjual di marketplace (belum dicairkan)', active: true }; ops.push({ coll: 'accounts', data: acct }); }
  let cust = DB.customers.find(c => c.mpChannel === ch);
  if (!cust) { cust = { id: uid(), name: 'Pembeli ' + MP_CHANNELS[ch], mpChannel: ch, terms: 0, active: true, created: now }; ops.push({ coll: 'customers', data: cust }); }
  const fee = sysAcct('mp_fee')?.id || (DB.accounts.find(a => a.type === 'expense') || {}).id;
  for (const o of ok) {
    const lines = o.lines.map(l => ({ itemId: l.item?.id || '', desc: l.item ? l.item.name : l.name + (l.sku ? ` (${l.sku})` : ''), qty: l.qty, rate: cfg2.incl && rate ? round2(l.rate / (1 + rate / 100)) : l.rate, taxable: !!rate && cfg2.incl, ...(l.item ? {} : { noStock: true }) }));
    const doc = { id: uid(), number: alloc('salesReceipt'), date: o.date, customerId: cust.id, depositAcct: acct.id, method: MP_CHANNELS[ch], refNo: o.no, mpOrder: o.no, mpChannel: ch,
      memo: `${MP_CHANNELS[ch]} ${o.no}${o.buyer ? ' · ' + o.buyer : ''}`, taxRate: cfg2.incl && rate ? rate : 0, discountPct: 0, currency: HOME_CUR, fxRate: 1, lines, created: now };
    /* Harga termasuk PPN: selisih pembulatan DPP/PPN dicatat agar total sama persis dengan marketplace */
    const diff = round2(o.gross - salesTotals(doc).total);
    if (Math.abs(diff) >= 0.005) lines.push({ itemId: '', desc: 'Pembulatan PPN', qty: 1, rate: diff, taxable: false, noStock: true });
    ops.push({ coll: 'salesReceipts', data: doc });
  }
  for (const d of dates) {
    const os = ok.filter(o => o.date === d), tot = round2(sum(os, o => o.fees)); if (!(tot > 0)) continue;
    ops.push({ coll: 'journals', data: { id: uid(), number: alloc('journal'), date: d, memo: `Biaya ${MP_CHANNELS[ch]} ${fmtDate(d)} (${os.length} pesanan)`, mpChannel: ch, mpFees: true, created: now,
      lines: [{ acct: fee, debit: tot, credit: 0, desc: `Biaya admin/layanan ${MP_CHANNELS[ch]}`, partyId: '' }, { acct: acct.id, debit: 0, credit: tot, desc: os.map(o => o.no).slice(0, 20).join(', ') + (os.length > 20 ? '…' : ''), partyId: '' }] } });
  }
  try {
    if (JSON.stringify(skuMap) !== JSON.stringify(cfg.skuMap) || cfg.incl !== cfg2.incl) await saveCompany({ ...DB.company, marketplace: { ...(DB.company.marketplace || {}), skuMap, incl: cfg2.incl } });
    await commitBatch(ops, `Impor ${ok.length} pesanan ${MP_CHANNELS[ch]}`);
    toast(`${ok.length} pesanan ${MP_CHANNELS[ch]} diimpor`); MP = null; refresh();
  } catch (e) { toast(errMsg(e), 'err'); }
}

/* =========================================================
   Tanda tangan elektronik
   ========================================================= */
const ES_COLL = { estimate: 'estimates', salesOrder: 'salesOrders' };
const ES_ST = { pending: ['Menunggu', 'st-open'], signed: ['Ditandatangani', 'st-paid'], declined: ['Ditolak', 'st-overdue'], void: ['Dibatalkan', 'st-void'], expired: ['Kedaluwarsa', 'st-void'] };
const ES_NAMES = { estimates: 'Penawaran', salesOrders: 'Pesanan', contracts: 'Kontrak' };
const esignUrl = r => location.origin + r.url;
formExt({
  types: ['estimate', 'salesOrder'],
  fields: (type, doc) => {
    if (!isRemote()) return '';
    if (doc.esign) return `<div class="span3 alert info esign-box">✍️ Ditandatangani secara elektronik oleh <b>${esc(doc.esign.name)}</b>${doc.esign.title ? ' (' + esc(doc.esign.title) + ')' : ''} pada ${fmtTime(doc.esign.at)} · <a href="#" data-es-list="${ES_COLL[type]}:${doc.id}">sertifikat</a>
      <span data-es-chk="${ES_COLL[type]}:${doc.id}"></span></div>`;
    return doc.id ? `<div class="span3 esign-box"><button type="button" class="btn sm" data-es-req="${ES_COLL[type]}:${doc.id}">✍️ Minta tanda tangan elektronik</button> <span class="muted small" data-es-st="${ES_COLL[type]}:${doc.id}"></span></div>` : '';
  },
  bind: async ({ f }) => {
    const chk = $('[data-es-chk]', f), st = $('[data-es-st]', f), key = (chk || st)?.dataset[chk ? 'esChk' : 'esSt']; if (!key) return;
    const [coll, id] = key.split(':');
    try {
      const r = await apiFetch('GET', `/esign?coll=${coll}&id=${encodeURIComponent(id)}`);
      const s = r.requests.find(x => x.status === 'signed'), p = r.requests.find(x => x.status === 'pending');
      if (chk && s?.changed) chk.innerHTML = ' · <b class="neg">dokumen telah diubah setelah ditandatangani</b>';
      if (st && p) st.innerHTML = `Menunggu tanda tangan ${esc(p.signerName)} · <a href="#" data-copy="${esc(esignUrl(p))}">salin tautan</a>`;
    } catch (e) { /* offline */ }
  },
});
async function openEsignRequest(coll, id) {
  if (!isRemote()) return toast('Tanda tangan elektronik memerlukan mode server', 'err');
  const docs = coll && id ? null : [...DB.estimates.filter(d => !['invoiced', 'rejected'].includes(d.status)).map(d => ['estimates', d, 'Penawaran ' + d.number]), ...DB.salesOrders.filter(d => d.status !== 'closed').map(d => ['salesOrders', d, 'Pesanan ' + d.number]), ...DB.contracts.map(d => ['contracts', d, 'Kontrak ' + (d.number || '') + ' ' + (d.name || '')])];
  const d = coll && id ? byId(coll, id) : null, c = d && getCustomer(d.customerId);
  const m = openModal({ title: 'Minta tanda tangan elektronik', body: `<form data-es-f class="grid g2">
      ${docs ? field('Dokumen', `<select class="input" name="doc">${docs.map(([cl, x, l]) => `<option value="${cl}:${x.id}">${esc(l)} · ${esc(partyName('customer', x.customerId))}</option>`).join('')}</select>`, 'span2') : `<p class="span2">${ES_NAMES[coll]} <b>${esc(d?.number || d?.name || '')}</b> · ${esc(c?.name || '')}</p>`}
      ${field('Nama penanda tangan *', `<input class="input" name="signerName" value="${esc(c?.contact || c?.name || '')}">`)}${field('Email', `<input class="input" type="email" name="signerEmail" value="${esc(c?.email || '')}">`)}
      ${field('Berlaku (hari)', `<input class="input num" type="number" min="1" max="90" name="days" value="14">`)}
      ${field('Pesan untuk penanda tangan', `<textarea class="input" name="message" rows="2"></textarea>`, 'span2')}</form><div data-es-out></div>`,
    footer: '<button class="btn" data-close>Tutup</button><button class="btn primary" data-es-go>Buat tautan</button>' });
  const f = $('[data-es-f]', m.el);
  if (docs) f.doc.onchange = () => { const [cl, i] = f.doc.value.split(':'), x = byId(cl, i), cc = x && getCustomer(x.customerId); f.signerName.value = cc?.contact || cc?.name || ''; f.signerEmail.value = cc?.email || ''; };
  if (docs) f.doc.onchange();
  $('[data-es-go]', m.el).onclick = async () => {
    const [cl, i] = docs ? f.doc.value.split(':') : [coll, id];
    try {
      const r = await apiFetch('POST', '/esign', { coll: cl, id: i, signerName: f.signerName.value, signerEmail: f.signerEmail.value, days: f.days.value, message: f.message.value });
      const url = esignUrl(r.request), cust = getCustomer(byId(cl, i)?.customerId) || {};
      const text = `Yth. ${f.signerName.value}, mohon tinjau dan tandatangani ${ES_NAMES[cl].toLowerCase()} ${r.request.docNumber} dari ${DB.company.name} melalui tautan berikut: ${url}`;
      $('[data-es-out]', m.el).innerHTML = `<div class="alert info">Tautan tanda tangan:<div class="mono small" style="word-break:break-all">${esc(url)}</div>
        <div class="row-gap" style="margin-top:8px"><button class="btn sm" data-copy="${esc(url)}">Salin</button><a class="btn sm" target="_blank" rel="noopener" href="https://wa.me/${esc(String(cust.phone || '').replace(/\D/g, '').replace(/^0/, '62'))}?text=${encodeURIComponent(text)}">WhatsApp</a>
        ${f.signerEmail.value ? `<a class="btn sm" href="mailto:${esc(f.signerEmail.value)}?subject=${encodeURIComponent('Tanda tangan ' + ES_NAMES[cl] + ' ' + r.request.docNumber)}&body=${encodeURIComponent(text)}">Email</a>` : ''}</div></div>`;
      $('[data-es-go]', m.el).remove();
    } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function pageEsign() {
  if (!isRemote()) return pageHead('Tanda Tangan Elektronik') + tabs(SALES_TABS, '#/esign') + '<div class="empty">Tanda tangan elektronik tersedia saat aplikasi dijalankan dengan server.</div>';
  afterRender(async root => {
    const box = $('[data-es-table]', root);
    syncNow().catch(() => {});
    try {
      const { requests } = await apiFetch('GET', '/esign');
      box.innerHTML = dataTable([
        { h: 'Dibuat', f: r => fmtTime(r.createdAt) }, { h: 'Dokumen', f: r => { const d = byId(r.coll, r.recId); return `${ES_NAMES[r.coll]} ${d && r.coll !== 'contracts' ? `<a href="#" data-open="${r.coll === 'estimates' ? 'estimate' : 'salesOrder'}" data-id="${d.id}">${esc(r.docNumber)}</a>` : esc(r.docNumber)}`; } },
        { h: 'Penanda tangan', f: r => esc(r.signedName || r.signerName) + (r.signedTitle ? `<div class="muted small">${esc(r.signedTitle)}</div>` : '') },
        { h: 'Status', f: r => `<span class="pill ${ES_ST[r.status][1]}">${ES_ST[r.status][0]}</span>${r.changed ? ' <span class="pill st-overdue" title="Isi dokumen berubah setelah ditandatangani">Berubah</span>' : ''}${r.declineReason ? `<div class="muted small">${esc(r.declineReason)}</div>` : ''}` },
        { h: 'Waktu', f: r => r.signedAt ? fmtTime(r.signedAt) : r.status === 'pending' ? `<span class="muted small">s/d ${fmtDate(r.expiresAt.slice(0, 10))}</span>` : '' },
        { h: '', cls: 'right', f: r => r.status === 'pending' ? `<button class="btn sm link" data-copy="${esc(esignUrl(r))}">Salin tautan</button>${can('write') ? `<button class="btn sm link danger-text" data-es-void="${r.id}">Batalkan</button>` : ''}` : ['signed', 'declined'].includes(r.status) ? `<a class="btn sm link" target="_blank" rel="noopener" href="${esc(r.cert)}">Sertifikat</a>` : '' },
      ], requests, { empty: 'Belum ada permintaan tanda tangan.' });
    } catch (e) { box.innerHTML = `<div class="empty">${esc(errMsg(e))}</div>`; }
  });
  return pageHead('Tanda Tangan Elektronik', can('write') ? `<button class="btn primary" data-es-req>${icon('edit', 16)} Minta tanda tangan</button>` : '', 'Kirim tautan agar pelanggan menandatangani penawaran, pesanan, atau kontrak dari ponsel. Waktu, IP, perangkat, gambar tanda tangan, dan sidik jari SHA-256 isi dokumen dicatat dalam sertifikat.') + tabs(SALES_TABS, '#/esign') +
    '<div data-es-table><div class="empty">Memuat…</div></div><p class="muted small">Tanda tangan ini termasuk tanda tangan elektronik tidak tersertifikasi (UU ITE Pasal 11 & PP 71/2019). Untuk dokumen yang mewajibkan tanda tangan elektronik tersertifikasi, gunakan penyelenggara sertifikasi elektronik (PSrE) berinduk Kominfo.</p>';
}
async function esignListFor(key) {
  const [coll, id] = key.split(':');
  try { const r = await apiFetch('GET', `/esign?coll=${coll}&id=${encodeURIComponent(id)}`); const s = r.requests.find(x => x.status === 'signed') || r.requests[0]; if (s) window.open(s.cert, '_blank', 'noopener'); } catch (e) { toast(errMsg(e), 'err'); }
}
/* Blok tanda tangan di cetakan dokumen */
function esignPrintBlock(type, d) {
  if (!d?.esign) return '';
  return `<div class="pd-esign"><div class="small">Disetujui secara elektronik oleh</div><b>${esc(d.esign.name)}</b>${d.esign.title ? `<div class="small">${esc(d.esign.title)}</div>` : ''}<div class="small muted">${fmtTime(d.esign.at)} · SHA-256 ${esc(String(d.esign.hash || '').slice(0, 16))}…</div></div>`;
}

/* ---------- Pendaftaran ---------- */
SALES_TABS.splice(SALES_TABS.findIndex(t => t[0] === '#/estimates'), 0, ['#/pipeline', 'Pipeline']);
SALES_TABS.splice(SALES_TABS.findIndex(t => t[0] === '#/contracts') + 1, 0, ['#/esign', 'Tanda tangan']);
SALES_TABS.splice(SALES_TABS.findIndex(t => t[0] === '#/deliveries') + 1, 0, ['#/work-orders', 'Servis']);
SALES_TABS.splice(SALES_TABS.findIndex(t => t[0] === '#/sales-orders') + 1, 0, ['#/marketplace', 'Marketplace']);
OPEN_EXT.workOrder = id => openWorkOrder(id);
OPEN_EXT.opportunity = id => openOpp(id);
CLICK_EXT.push(
  ['[data-opp-new]', (x, e, { W }) => W(() => openOpp(null))],
  ['[data-opp]', (x, e) => { if (x.closest('.opp-card') && x.classList.contains('dragging')) return; e.preventDefault(); openOpp(x.dataset.opp); }],
  ['[data-wo-new]', (x, e, { W }) => W(() => openWorkOrder(null))],
  ['[data-wo-inv]', (x, e, { W }) => W(() => woToInvoice(x.dataset.woInv))],
  ['[data-es-req]', (x, e) => { e.preventDefault(); const [c, i] = (x.dataset.esReq || ':').split(':'); openEsignRequest(c, i); }],
  ['[data-es-list]', (x, e) => { if (x.tagName !== 'A') return; e.preventDefault(); esignListFor(x.dataset.esList); }],
  ['[data-es-void]', async (x, e) => { if (!await confirmDialog('Batalkan permintaan tanda tangan ini? Tautan tidak dapat dipakai lagi.', { okText: 'Batalkan', danger: true })) return; try { await apiFetch('POST', `/esign/${x.dataset.esVoid}/void`, {}); toast('Permintaan dibatalkan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }],
);
{ const prev = typeof extraTodos === 'function' ? extraTodos : () => [];
  extraTodos = function () {
    const items = prev(), S = oppStats();
    if (S.due.length) items.push(`${icon('people', 16)} <span><b>${S.due.length} tindak lanjut</b> peluang penjualan jatuh tempo</span><a class="btn sm" href="#/pipeline?view=list">Lihat</a>`);
    const late = DB.workOrders.filter(w => w.dueDate && w.dueDate < todayISO() && ['open', 'progress', 'waiting'].includes(w.status || 'open')).length;
    if (late) items.push(`${icon('gear', 16)} <span><b>${late} perintah kerja servis</b> melewati target selesai</span><a class="btn sm" href="#/work-orders">Lihat</a>`);
    const done = DB.workOrders.filter(w => w.status === 'done').length;
    if (done) items.push(`${icon('sales', 16)} <span><b>${done} servis selesai</b> belum ditagih</span><a class="btn sm" href="#/work-orders?status=done">Tagih</a>`);
    return items;
  };
}
REPORTS.push({ group: 'CRM & servis', items: [
  ['crm_pipeline', 'Pipeline per Tahap & Pemilik', 'Jumlah dan nilai peluang terbuka per tahap, perkiraan tertimbang, dan hasil menang/kalah per sales.'],
  ['crm_lost', 'Analisis Peluang Kalah', 'Peluang kalah per alasan dan sumber.'],
  ['wo_tech', 'Produktivitas Teknisi', 'Jam kerja, jumlah servis, dan pendapatan jasa per teknisi.'],
  ['mp_sales', 'Penjualan Marketplace', 'Penjualan kotor, biaya, dan bersih per marketplace per bulan.'],
] });
Object.assign(REPORT_META, { crm_pipeline: { title: 'Pipeline per Tahap & Pemilik', desc: '' }, crm_lost: { title: 'Analisis Peluang Kalah', desc: '' }, wo_tech: { title: 'Produktivitas Teknisi', desc: '' }, mp_sales: { title: 'Penjualan Marketplace', desc: '' } });
Object.assign(REPORT_EXT, {
  crm_pipeline(r, { range }) {
    const rows = [];
    for (const [k, l] of OPP_STAGES) { const os = DB.opportunities.filter(o => (o.stage || 'lead') === k && (OPP_OPEN.includes(k) || ((o.closedAt || '') >= range.from && (o.closedAt || '') <= range.to))); if (os.length) rows.push({ g: l, n: os.length, v: round2(sum(os, o => num(o.value))), wv: round2(sum(os, o => num(o.value) * oppProb(o) / 100)) }); }
    const owners = [...new Set(DB.opportunities.map(o => o.owner || '—'))];
    for (const ow of owners) { const os = DB.opportunities.filter(o => (o.owner || '—') === ow), won = os.filter(o => o.stage === 'won' && (o.closedAt || '') >= range.from && (o.closedAt || '') <= range.to), lost = os.filter(o => o.stage === 'lost' && (o.closedAt || '') >= range.from && (o.closedAt || '') <= range.to), open = os.filter(o => OPP_OPEN.includes(o.stage || 'lead'));
      rows.push({ g: 'Sales: ' + ow, n: open.length, v: round2(sum(open, o => num(o.value))), wv: round2(sum(open, o => num(o.value) * oppProb(o) / 100)), won: won.length, wonV: round2(sum(won, o => num(o.value))), lost: lost.length }); }
    const cols = [{ h: 'Tahap / sales', f: x => esc(x.g), csv: x => x.g }, { h: 'Jumlah', cls: 'num', f: x => x.n, csv: x => x.n }, { h: 'Nilai', cls: 'num', f: x => money(x.v, false), csv: x => x.v }, { h: 'Tertimbang', cls: 'num', f: x => money(x.wv, false), csv: x => x.wv },
      { h: 'Menang', cls: 'num', f: x => x.won ?? '', csv: x => x.won ?? '' }, { h: 'Nilai menang', cls: 'num', f: x => x.wonV != null ? money(x.wonV, false) : '', csv: x => x.wonV ?? '' }, { h: 'Kalah', cls: 'num', f: x => x.lost ?? '', csv: x => x.lost ?? '' }];
    r.html = gridTable(cols, rows); r.csv = gridCSV(cols, rows);
  },
  crm_lost(r, { range }) {
    const os = DB.opportunities.filter(o => o.stage === 'lost' && (o.closedAt || '') >= range.from && (o.closedAt || '') <= range.to), g = {};
    for (const o of os) { const k = (o.lostReason || '(tanpa alasan)') + ' | ' + (o.source || '—'); (g[k] = g[k] || { reason: o.lostReason || '(tanpa alasan)', source: o.source || '—', n: 0, v: 0 }); g[k].n++; g[k].v += num(o.value); }
    const rows = Object.values(g).sort((a, b) => b.v - a.v);
    const cols = [{ h: 'Alasan', f: x => esc(x.reason), csv: x => x.reason }, { h: 'Sumber', f: x => esc(x.source), csv: x => x.source }, { h: 'Jumlah', cls: 'num', f: x => x.n, csv: x => x.n }, { h: 'Nilai', cls: 'num', f: x => money(x.v, false), csv: x => round2(x.v) }];
    r.html = gridTable(cols, rows); r.csv = gridCSV(cols, rows);
  },
  wo_tech(r, { range }) {
    const g = {};
    for (const w of DB.workOrders) { if (w.date < range.from || w.date > range.to || w.status === 'cancelled') continue;
      for (const l of w.labor || []) { const t = l.tech || w.tech || '—'; (g[t] = g[t] || { t, jobs: new Set(), h: 0, v: 0 }); g[t].jobs.add(w.id); g[t].h += num(l.hours); g[t].v += num(l.hours) * num(l.rate); } }
    const rows = Object.values(g).map(x => ({ ...x, jobs: x.jobs.size })).sort((a, b) => b.v - a.v);
    const cols = [{ h: 'Teknisi', f: x => esc(x.t), csv: x => x.t }, { h: 'Servis', cls: 'num', f: x => x.jobs, csv: x => x.jobs }, { h: 'Jam', cls: 'num', f: x => _nf.format(round2(x.h)), csv: x => round2(x.h) }, { h: 'Nilai jasa', cls: 'num', f: x => money(x.v, false), csv: x => round2(x.v) }];
    r.html = gridTable(cols, rows); r.csv = gridCSV(cols, rows);
  },
  mp_sales(r, { range }) {
    const g = {};
    for (const d of DB.salesReceipts) { if (!d.mpChannel || d.date < range.from || d.date > range.to) continue; const k = d.mpChannel + '|' + d.date.slice(0, 7); (g[k] = g[k] || { ch: d.mpChannel, m: d.date.slice(0, 7), n: 0, gross: 0, fee: 0 }); g[k].n++; g[k].gross += salesTotals(d).total; }
    for (const j of DB.journals) { if (!j.mpFees || j.date < range.from || j.date > range.to) continue; const k = j.mpChannel + '|' + j.date.slice(0, 7); (g[k] = g[k] || { ch: j.mpChannel, m: j.date.slice(0, 7), n: 0, gross: 0, fee: 0 }); g[k].fee += sum(j.lines, l => num(l.debit)); }
    const rows = Object.values(g).sort((a, b) => a.m.localeCompare(b.m) || a.ch.localeCompare(b.ch));
    const cols = [{ h: 'Bulan', f: x => x.m, csv: x => x.m }, { h: 'Marketplace', f: x => MP_CHANNELS[x.ch] || x.ch, csv: x => MP_CHANNELS[x.ch] || x.ch }, { h: 'Pesanan', cls: 'num', f: x => x.n, csv: x => x.n },
      { h: 'Penjualan kotor', cls: 'num', f: x => money(x.gross, false), csv: x => round2(x.gross) }, { h: 'Biaya', cls: 'num', f: x => money(x.fee, false), csv: x => round2(x.fee) }, { h: 'Bersih', cls: 'num', f: x => money(x.gross - x.fee, false), csv: x => round2(x.gross - x.fee) },
      { h: 'Biaya %', cls: 'num', f: x => x.gross ? _nf.format(Math.round(x.fee / x.gross * 1000) / 10) + '%' : '', csv: x => x.gross ? Math.round(x.fee / x.gross * 1000) / 10 : '' }];
    r.html = gridTable(cols, rows); r.csv = gridCSV(cols, rows);
  },
});
