'use strict';
/* =========================================================
   Batch AP — Layanan & operasional
   1. Helpdesk: tiket pelanggan dengan SLA tanggapan & penyelesaian per prioritas, eskalasi bertingkat,
      tautan ke faktur/perintah kerja/RMA, buat perintah kerja dari tiket
   2. Kontrol kualitas (QC): inspeksi penerimaan barang & hasil produksi, karantina, retur ke pemasok,
      pemusnahan, laporan cacat per pemasok
   3. Arsip dokumen: semua lampiran transaksi + dokumen legal/perizinan, retensi 10 tahun (UU KUP Ps. 28),
      pencarian, dokumen tanpa bukti, izin yang akan berakhir
   ========================================================= */
SALES_TABS.push(['#/helpdesk', 'Helpdesk']);
INV_TABS.push(['#/qc', 'Kontrol kualitas']);
ACCT_TABS.push(['#/archive', 'Arsip dokumen']);

/* ---------------------------------------------------------
   1. Helpdesk
   --------------------------------------------------------- */
const HD_PRI = { P1: ['P1 — Kritis', 'overdue'], P2: ['P2 — Tinggi', 'partial'], P3: ['P3 — Normal', 'open'], P4: ['P4 — Rendah', 'draft'] };
const HD_ST = { open: ['Terbuka', 'open'], progress: ['Dikerjakan', 'partial'], pending: ['Menunggu pelanggan', 'draft'], resolved: ['Selesai', 'paid'], closed: ['Ditutup', 'closed'] };
const hdCfg = () => { const c = DB.company.helpdesk || {}; return { sla: { P1: { resp: 1, resolve: 8 }, P2: { resp: 4, resolve: 24 }, P3: { resp: 8, resolve: 72 }, P4: { resp: 24, resolve: 168 }, ...(c.sla || {}) }, esc1: c.esc1 || 'Supervisor layanan', esc2: c.esc2 || 'Manajer operasional', cats: c.cats || ['Pertanyaan tagihan', 'Keluhan produk', 'Pengiriman', 'Garansi & servis', 'Permintaan', 'Lainnya'] }; };
const HR = 3600e3;
/* SLA dalam jam kalender; waktu "menunggu pelanggan" tidak dihitung */
function ticketSla(t, now = Date.now()) {
  const S = hdCfg().sla[t.priority || 'P3'], c = Date.parse(t.created), pause = num(t.pauseMs) + (t.status === 'pending' && t.pendingSince ? now - Date.parse(t.pendingSince) : 0);
  const respDue = c + S.resp * HR, resolveDue = c + S.resolve * HR, fr = t.firstResp ? Date.parse(t.firstResp) : null, end = t.resolved ? Date.parse(t.resolved) : now;
  const used = (end - c - pause) / (S.resolve * HR), respBreach = fr ? fr > respDue : now > respDue, resolveBreach = end - pause > resolveDue;
  const open = !['resolved', 'closed'].includes(t.status);
  return { respDue: new Date(respDue).toISOString(), resolveDue: new Date(resolveDue + pause).toISOString(), respBreach, resolveBreach, used, warn: open && used >= 0.75 && used < 1, level: open ? (used >= 1.5 ? 2 : used >= 1 ? 1 : 0) : 0, respH: fr ? (fr - c) / HR : null, resolveH: t.resolved ? (end - c - pause) / HR : null };
}
function hdStats(from, to) {
  const T = DB.tickets.filter(t => t.created.slice(0, 10) >= from && t.created.slice(0, 10) <= to), R = T.filter(t => t.resolved).map(t => ({ t, s: ticketSla(t) }));
  const by = k => Object.entries(T.reduce((m, t) => { const v = t[k] || '—'; m[v] = (m[v] || 0) + 1; return m; }, {})).sort((a, b) => b[1] - a[1]);
  return { n: T.length, resolved: R.length, met: R.length ? R.filter(x => !x.s.resolveBreach).length / R.length * 100 : 0, respMet: T.filter(t => t.firstResp).length ? T.filter(t => t.firstResp && !ticketSla(t).respBreach).length / T.filter(t => t.firstResp).length * 100 : 0,
    avgResp: T.filter(t => t.firstResp).length ? sum(T.filter(t => t.firstResp), t => ticketSla(t).respH) / T.filter(t => t.firstResp).length : 0, avgResolve: R.length ? sum(R, x => x.s.resolveH) / R.length : 0, byCat: by('category'), byAgent: by('assignee') };
}
const hdH = h => h == null ? '—' : h < 1 ? Math.round(h * 60) + ' mnt' : _nf.format(Math.round(h * 10) / 10) + ' jam';
function pageHelpdesk(params) {
  const w = can('write'), st = params.st || 'active', now = Date.now(), cfg = hdCfg();
  const L = DB.tickets.filter(t => st === 'all' || (st === 'active' ? !['resolved', 'closed'].includes(t.status) : st === 'breach' ? !['resolved', 'closed'].includes(t.status) && ticketSla(t, now).level > 0 : t.status === st))
    .filter(t => !params.q || [t.number, t.subject, getCustomer(t.customerId)?.name, t.contact].some(x => String(x || '').toLowerCase().includes(params.q.toLowerCase())))
    .map(t => ({ t, s: ticketSla(t, now) })).sort((a, b) => (b.s.level - a.s.level) || (a.t.priority || 'P3').localeCompare(b.t.priority || 'P3') || a.s.resolveDue.localeCompare(b.s.resolveDue));
  const act = DB.tickets.filter(t => !['resolved', 'closed'].includes(t.status)), M = hdStats(addDays(todayISO(), -30), todayISO());
  return pageHead('Helpdesk', w ? `<button class="btn primary" data-tk-new>${icon('plus', 16)} Tiket baru</button>${can('admin') ? `<button class="btn ghost" data-tk-cfg>${icon('gear', 16)} SLA</button>` : ''}` : '', 'Tiket keluhan & permintaan pelanggan dengan target waktu tanggapan dan penyelesaian per prioritas, eskalasi otomatis, dan tautan ke faktur atau perintah kerja.') + tabs(SALES_TABS, '#/helpdesk') +
    `<div class="kpis row"><div class="kpi"><span>Tiket aktif</span><b>${act.length}</b></div><div class="kpi ${act.some(t => ticketSla(t, now).level) ? 'warn' : ''}"><span>Melewati SLA</span><b>${act.filter(t => ticketSla(t, now).level).length}</b></div><div class="kpi"><span>Hampir lewat (≥75%)</span><b>${act.filter(t => ticketSla(t, now).warn).length}</b></div><div class="kpi"><span>Kepatuhan SLA 30 hari</span><b>${M.resolved ? _nf.format(Math.round(M.met)) + '%' : '—'}</b></div><div class="kpi"><span>Rata-rata tanggapan</span><b>${hdH(M.avgResp || null)}</b></div><div class="kpi"><span>Rata-rata penyelesaian</span><b>${hdH(M.avgResolve || null)}</b></div></div>
    <form class="filters" data-filters><input class="input" name="q" placeholder="Cari tiket, pelanggan…" value="${esc(params.q || '')}"><select class="input" name="st">${[['active', 'Aktif'], ['breach', 'Melewati SLA'], ...Object.entries(HD_ST).map(([k, [l]]) => [k, l]), ['all', 'Semua']].map(([k, l]) => `<option value="${k}" ${k === st ? 'selected' : ''}>${l}</option>`).join('')}</select><button class="btn">Terapkan</button></form>` +
    dataTable([{ h: 'Tiket', f: x => `<a href="#" data-tk="${x.t.id}"><b>${esc(x.t.number)}</b></a> ${esc(x.t.subject)}<div class="muted small">${esc(getCustomer(x.t.customerId)?.name || x.t.contact || '')} · ${esc(x.t.category || '')} · ${esc(x.t.channel || '')}</div>` }, { h: 'Prioritas', f: x => `<span class="pill st-${HD_PRI[x.t.priority]?.[1]}">${x.t.priority}</span>` }, { h: 'Status', f: x => `<span class="pill st-${HD_ST[x.t.status]?.[1]}">${HD_ST[x.t.status]?.[0]}</span>` }, { h: 'Petugas', f: x => esc(x.t.assignee || '—') },
      { h: 'Tanggapan', f: x => x.t.firstResp ? `<span class="${x.s.respBreach ? 'neg' : 'pos'}">${hdH(x.s.respH)}</span>` : `<span class="${x.s.respBreach ? 'neg' : ''}">batas ${fmtDateTime(x.s.respDue)}</span>` }, { h: 'Penyelesaian', f: x => x.t.resolved ? `<span class="${x.s.resolveBreach ? 'neg' : 'pos'}">${hdH(x.s.resolveH)}</span>` : `<span class="${x.s.level ? 'neg' : x.s.warn ? 'warn-text' : ''}">batas ${fmtDateTime(x.s.resolveDue)}</span><div class="ag-bar"><i style="width:${Math.min(100, x.s.used * 100)}%;background:${x.s.level ? 'var(--neg, #dc2626)' : x.s.warn ? '#d97706' : 'var(--brand)'}"></i></div>` },
      { h: 'Eskalasi', f: x => x.s.level ? `<span class="pill st-overdue">${x.s.level === 2 ? esc(cfg.esc2) : esc(cfg.esc1)}</span>` : '' }], L, { empty: 'Tidak ada tiket.' }) +
    `<div class="grid g2"><div class="card"><h3>Kategori (30 hari)</h3>${dataTable([{ h: 'Kategori', f: ([k]) => esc(k) }, { h: 'Tiket', cls: 'num', f: ([, n]) => n }], M.byCat, { empty: '—' })}</div><div class="card"><h3>Petugas (30 hari)</h3>${dataTable([{ h: 'Petugas', f: ([k]) => esc(k) }, { h: 'Tiket', cls: 'num', f: ([, n]) => n }], M.byAgent, { empty: '—' })}</div></div>`;
}
const fmtDateTime = iso => { const d = new Date(iso); return isNaN(d) ? '' : `${fmtDate(iso.slice(0, 10))} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const hdUser = () => (typeof API !== 'undefined' && API.user?.name) || 'Admin';
/* Perubahan status mencatat waktu tanggapan pertama, jeda menunggu pelanggan, dan waktu selesai */
function ticketApply(t, ch, at = new Date().toISOString(), by = hdUser()) {
  const x = structuredClone(t), log = x.log || (x.log = []);
  if (ch.status && ch.status !== x.status) {
    if (x.status === 'pending' && x.pendingSince) { x.pauseMs = num(x.pauseMs) + Math.max(0, Date.parse(at) - Date.parse(x.pendingSince)); x.pendingSince = ''; }
    if (ch.status === 'pending') x.pendingSince = at;
    if (['resolved', 'closed'].includes(ch.status) && !x.resolved) x.resolved = at;
    if (!['resolved', 'closed'].includes(ch.status)) x.resolved = '';
    log.push({ at, by, kind: 'status', text: `${HD_ST[x.status]?.[0]} → ${HD_ST[ch.status]?.[0]}` }); x.status = ch.status;
  }
  if (ch.reply) { log.push({ at, by, kind: 'reply', text: ch.reply }); if (!x.firstResp) x.firstResp = at; if (x.status === 'open') { log.push({ at, by, kind: 'status', text: 'Terbuka → Dikerjakan' }); x.status = 'progress'; } }
  if (ch.note) log.push({ at, by, kind: 'note', text: ch.note });
  for (const k of ['priority', 'assignee', 'category']) if (ch[k] != null && ch[k] !== x[k]) { log.push({ at, by, kind: 'note', text: `${k === 'priority' ? 'Prioritas' : k === 'assignee' ? 'Petugas' : 'Kategori'}: ${x[k] || '—'} → ${ch[k] || '—'}` }); x[k] = ch[k]; }
  return x;
}
function openTicket(id) {
  const cfg = hdCfg(), t = id ? byId('tickets', id) : null, w = can('write');
  const users = [...new Set([...(DB.employees || []).filter(e => e.active !== false).map(e => e.name), hdUser()])];
  if (!t) {
    const m = openModal({ title: 'Tiket baru', size: 'lg', body: `<form data-tkf onsubmit="return false"><div class="grid g3">${field('Pelanggan', `<select class="input" name="cust"><option value="">— Bukan pelanggan terdaftar —</option>${options(DB.customers, '')}</select>`)}${field('Kontak (nama/telepon/email)', '<input class="input" name="contact">')}${field('Saluran', '<select class="input" name="channel"><option>WhatsApp</option><option>Telepon</option><option>Email</option><option>Portal</option><option>Datang langsung</option></select>')}
      ${field('Kategori', `<select class="input" name="category">${cfg.cats.map(c => `<option>${esc(c)}</option>`).join('')}</select>`)}${field('Prioritas', `<select class="input" name="priority">${Object.entries(HD_PRI).map(([k, [l]]) => `<option value="${k}" ${k === 'P3' ? 'selected' : ''}>${l} (${cfg.sla[k].resp}j / ${cfg.sla[k].resolve}j)</option>`).join('')}</select>`)}${field('Petugas', `<input class="input" name="assignee" list="tk-users"><datalist id="tk-users">${users.map(u => `<option>${esc(u)}</option>`).join('')}</datalist>`)}</div>
      ${field('Subjek *', '<input class="input" name="subject">')}${field('Uraian', '<textarea class="input" name="desc" rows="4"></textarea>')}${field('Terkait dokumen (no. faktur / perintah kerja / RMA)', '<input class="input" name="ref" placeholder="INV-1023">')}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Buat tiket</button>' });
    $('[data-ok]', m.el).onclick = async () => {
      const f = $('[data-tkf]', m.el); if (!f.subject.value.trim()) return toast('Isi subjek', 'err');
      const now = new Date().toISOString(), link = hdFindDoc(f.ref.value.trim());
      const x = { id: uid(), number: 'TK-' + String(Math.max(0, ...DB.tickets.map(t => +(String(t.number).match(/(\d+)$/) || [0, 0])[1])) + 1).padStart(5, '0'), created: now, customerId: f.cust.value || link?.doc?.customerId || '', contact: f.contact.value.trim(), channel: f.channel.value, category: f.category.value, priority: f.priority.value, assignee: f.assignee.value.trim(), subject: f.subject.value.trim(), desc: f.desc.value.trim(), status: 'open', links: link ? [{ type: link.type, id: link.doc.id }] : [], log: [{ at: now, by: hdUser(), kind: 'status', text: 'Tiket dibuat' }] };
      try { await commitBatch([{ coll: 'tickets', data: x }], 'Tiket'); m.close(); toast(`Tiket ${x.number} dibuat`); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
    };
    return;
  }
  const s = ticketSla(t), cu = getCustomer(t.customerId);
  const m = openModal({ title: `${t.number} · ${t.subject}`, size: 'lg', body: `<div class="kpis row"><div class="kpi"><span>Pelanggan</span><b>${esc(cu?.name || t.contact || '—')}</b></div><div class="kpi"><span>Batas tanggapan</span><b class="${s.respBreach ? 'neg' : ''}">${t.firstResp ? hdH(s.respH) : fmtDateTime(s.respDue)}</b></div><div class="kpi"><span>Batas penyelesaian</span><b class="${s.resolveBreach ? 'neg' : ''}">${t.resolved ? hdH(s.resolveH) : fmtDateTime(s.resolveDue)}</b></div>${s.level ? `<div class="kpi warn"><span>Eskalasi</span><b>${esc(s.level === 2 ? cfg.esc2 : cfg.esc1)}</b></div>` : ''}</div>
    ${t.desc ? `<p>${esc(t.desc)}</p>` : ''}${(t.links || []).length ? `<p class="small">Terkait: ${t.links.map(l => { const d = getTxn(l.type, l.id); return d ? `<a href="#" data-open="${l.type}" data-id="${l.id}">${esc(TXN_TYPES[l.type]?.label || l.type)} ${esc(d.number || '')}</a>` : ''; }).join(', ')}</p>` : ''}
    <div class="tk-log">${(t.log || []).map(l => `<div class="tk-${l.kind}"><span class="muted small">${fmtDateTime(l.at)} · ${esc(l.by || '')}</span><div>${esc(l.text)}</div></div>`).join('')}</div>
    ${w ? `<form data-tku onsubmit="return false"><div class="grid g4">${field('Status', `<select class="input" name="status">${Object.entries(HD_ST).map(([k, [l]]) => `<option value="${k}" ${k === t.status ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}${field('Prioritas', `<select class="input" name="priority">${Object.keys(HD_PRI).map(k => `<option ${k === t.priority ? 'selected' : ''}>${k}</option>`).join('')}</select>`)}${field('Petugas', `<input class="input" name="assignee" value="${esc(t.assignee || '')}" list="tk-users2"><datalist id="tk-users2">${users.map(u => `<option>${esc(u)}</option>`).join('')}</datalist>`)}${field('Kategori', `<select class="input" name="category">${cfg.cats.map(c => `<option ${c === t.category ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>`)}</div>
      ${field('Balasan ke pelanggan', '<textarea class="input" name="reply" rows="2"></textarea>')}${field('Catatan internal', '<input class="input" name="note">')}</form>` : ''}`,
    footer: `<button class="btn" data-close>Tutup</button>${w && t.customerId && !(t.links || []).some(l => l.type === 'workOrder') ? '<button class="btn" data-tkwo>Buat perintah kerja</button>' : ''}${w ? '<button class="btn primary" data-ok>Simpan</button>' : ''}` });
  const ok = $('[data-ok]', m.el); if (ok) ok.onclick = async () => {
    const f = $('[data-tku]', m.el), x = ticketApply(t, { status: f.status.value, priority: f.priority.value, assignee: f.assignee.value.trim(), category: f.category.value, reply: f.reply.value.trim(), note: f.note.value.trim() });
    try { await commitBatch([{ coll: 'tickets', data: x }], 'Tiket'); m.close(); toast('Tiket diperbarui'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
  const wo = $('[data-tkwo]', m.el); if (wo) wo.onclick = async () => {
    const o = { id: uid(), number: numberAllocator()('workOrder'), date: todayISO(), dueDate: addDays(todayISO(), 3), customerId: t.customerId, status: 'open', priority: ['P1', 'P2'].includes(t.priority) ? 'high' : 'normal', complaint: `${t.subject}${t.desc ? ' — ' + t.desc : ''}`, ticketId: t.id, parts: [], labor: [], created: new Date().toISOString() };
    const x = ticketApply(t, { note: `Perintah kerja ${o.number} dibuat` }); x.links = [...(x.links || []), { type: 'workOrder', id: o.id }];
    try { await commitBatch([{ coll: 'workOrders', data: o }, { coll: 'tickets', data: x }], 'Perintah kerja'); m.close(); toast(`Perintah kerja ${o.number} dibuat`); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function hdFindDoc(ref) {
  if (!ref) return null; const q = ref.toLowerCase();
  for (const type of ['invoice', 'workOrder', 'salesReceipt', 'delivery', 'salesOrder']) { const d = (DB[COLLECTION[type]] || []).find(x => String(x.number || '').toLowerCase() === q); if (d) return { type, doc: d }; }
  return null;
}
function openHdCfg() {
  const c = hdCfg();
  const m = openModal({ title: 'Pengaturan SLA helpdesk', body: `<form data-hcf onsubmit="return false"><table class="table compact"><thead><tr><th>Prioritas</th><th class="num">Tanggapan (jam)</th><th class="num">Penyelesaian (jam)</th></tr></thead><tbody>${Object.entries(HD_PRI).map(([k, [l]]) => `<tr><td>${l}</td><td><input class="input num" type="number" step="any" name="r_${k}" value="${c.sla[k].resp}"></td><td><input class="input num" type="number" step="any" name="s_${k}" value="${c.sla[k].resolve}"></td></tr>`).join('')}</tbody></table>
    <div class="grid g2">${field('Eskalasi tingkat 1 (lewat 100%)', `<input class="input" name="esc1" value="${esc(c.esc1)}">`)}${field('Eskalasi tingkat 2 (lewat 150%)', `<input class="input" name="esc2" value="${esc(c.esc2)}">`)}</div>${field('Kategori (satu per baris)', `<textarea class="input" name="cats" rows="4">${esc(c.cats.join('\n'))}</textarea>`)}<p class="muted small">SLA dihitung dalam jam kalender; waktu berstatus "menunggu pelanggan" tidak dihitung.</p></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => {
    const f = $('[data-hcf]', m.el), sla = Object.fromEntries(Object.keys(HD_PRI).map(k => [k, { resp: num(f['r_' + k].value) || 1, resolve: num(f['s_' + k].value) || 1 }]));
    try { await saveCompany({ ...DB.company, helpdesk: { sla, esc1: f.esc1.value.trim(), esc2: f.esc2.value.trim(), cats: f.cats.value.split('\n').map(s => s.trim()).filter(Boolean) } }); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

/* ---------------------------------------------------------
   2. Kontrol kualitas
   --------------------------------------------------------- */
const QC_DISP = { accept: 'Terima semua', partial: 'Terima sebagian, sisanya ditolak', quarantine: 'Karantina (menunggu keputusan)', reject: 'Tolak semua' };
const QC_REJ = { return: 'Retur ke pemasok', scrap: 'Musnahkan / hapus buku', quarantine: 'Tahan di gudang karantina' };
const qcCfg = () => ({ all: false, defects: ['Rusak fisik', 'Ukuran/spesifikasi tidak sesuai', 'Kemasan rusak', 'Kedaluwarsa/dekat kedaluwarsa', 'Salah barang', 'Kualitas di bawah standar'], ...(DB.company.qc || {}) });
const qcNeeds = it => !!it && it.type === 'inventory' && (qcCfg().all || it.qc);
function qcWh() { let w = DB.warehouses.find(x => x.kind === 'qc'); return w ? [w, null] : (w = { id: uid(), name: 'Gudang Karantina QC', kind: 'qc', active: true, isDefault: false }, [w, { coll: 'warehouses', data: w }]); }
/* Daftar menunggu inspeksi: baris penerimaan barang & produksi untuk barang ber-QC yang belum diinspeksi */
function qcPending() {
  const done = new Set(DB.qcInspections.map(q => q.srcId + ':' + q.line)), out = [];
  for (const g of DB.goodsReceipts) (g.lines || []).forEach((l, i) => { const it = getItem(l.itemId); if (qcNeeds(it) && !done.has(g.id + ':' + i)) out.push({ source: 'grn', srcId: g.id, line: i, date: g.date, number: g.number, vendorId: g.vendorId, itemId: l.itemId, qty: num(l.qty), cost: num(l.cost) || num(it.cost), wh: g.warehouseId || defaultWh(), lot: (l.lots || [])[0]?.lot || '' }); });
  for (const p of DB.productions) { const it = getItem(p.itemId); if (qcNeeds(it) && !done.has(p.id + ':0')) out.push({ source: 'prod', srcId: p.id, line: 0, date: p.date, number: p.number, vendorId: '', itemId: p.itemId, qty: num(p.qty), cost: num(p.unitCost) || num(it.cost), wh: p.warehouseId || defaultWh(), lot: p.lot || '' }); }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
/* q: {source, srcId, line, itemId, vendorId, qty, cost, wh, sample, defects[{code,qty}], disp, rejQty, rejAct} */
function qcOps(q, date, alloc = numberAllocator()) {
  const ops = [], it = getItem(q.itemId), rej = q.disp === 'accept' ? 0 : q.disp === 'reject' || q.disp === 'quarantine' ? num(q.qty) : Math.min(num(q.qty), num(q.rejQty));
  const act = q.disp === 'quarantine' ? 'quarantine' : q.rejAct || 'quarantine', x = { ...q, id: q.id || uid(), number: q.number || 'QC-' + String(DB.qcInspections.length + 1).padStart(5, '0'), date, rejected: rej, accepted: round2(num(q.qty) - rej), status: rej && act === 'quarantine' ? 'hold' : 'done', held: rej && act === 'quarantine' ? rej : 0, created: new Date().toISOString() };
  if (rej) Object.assign(x, qcActOps(x, act, rej, q.wh, date, alloc, ops));
  ops.push({ coll: 'qcInspections', data: x });
  return ops;
}
function qcActOps(x, act, qty, fromWh, date, alloc, ops) {
  const it = getItem(x.itemId), out = {};
  if (act === 'quarantine') { const [w, op] = qcWh(); if (op) ops.push(op); const t = { id: uid(), number: alloc('stockTransfer'), date, fromWh, toWh: w.id, memo: `Karantina QC ${x.number} — ${it.name}`, qcId: x.id, lines: [{ itemId: x.itemId, qty }] }; ops.push({ coll: 'stockTransfers', data: t }); out.qWh = w.id; out.holdTransferId = t.id; }
  if (act === 'return') { if (!x.vendorId) throw new Error('Retur hanya untuk barang dari pemasok'); const vc = { id: uid(), number: alloc('vendorCredit'), date, vendorId: x.vendorId, warehouseId: fromWh, taxRate: num(DB.company.taxRate), discountPct: 0, currency: HOME_CUR, fxRate: 1, memo: `Retur QC ${x.number}: ${(x.defects || []).map(d => d.code).join(', ')}`, qcId: x.id, lines: [{ itemId: x.itemId, desc: 'Retur ' + it.name, qty, rate: num(x.cost), taxable: it.taxable !== false }], applied: [] }; ops.push({ coll: 'vendorCredits', data: vc }); out.returnId = vc.id; }
  if (act === 'scrap') { const a = { id: uid(), number: alloc('stockAdjustment'), date, warehouseId: fromWh, acct: sysAcct('stock_adj').id, memo: `Pemusnahan QC ${x.number} — ${it.name}`, qcId: x.id, lines: [{ itemId: x.itemId, system: qty, counted: 0, diff: -qty, cost: num(x.cost) }] }; ops.push({ coll: 'stockAdjustments', data: a }); out.scrapId = a.id; }
  return out;
}
/* Keputusan atas barang karantina: lepas ke gudang asal, retur, atau musnahkan */
function qcReleaseOps(x, act, date, alloc = numberAllocator()) {
  const ops = [], qty = num(x.held), it = getItem(x.itemId); if (!qty) return ops;
  if (act === 'release') { const t = { id: uid(), number: alloc('stockTransfer'), date, fromWh: x.qWh, toWh: x.wh, memo: `Lepas karantina QC ${x.number} — ${it.name}`, qcId: x.id, lines: [{ itemId: x.itemId, qty }] }; ops.push({ coll: 'stockTransfers', data: t }); }
  const extra = act === 'release' ? {} : qcActOps(x, act, qty, x.qWh, date, alloc, ops);
  ops.push({ coll: 'qcInspections', data: { ...x, ...extra, held: 0, status: 'done', decision: act, decided: date, accepted: act === 'release' ? round2(num(x.accepted) + qty) : x.accepted, rejected: act === 'release' ? round2(num(x.rejected) - qty) : x.rejected } });
  return ops;
}
function qcVendorReport(from, to) {
  const m = {};
  for (const q of DB.qcInspections.filter(q => q.source === 'grn' && q.date >= from && q.date <= to)) {
    const r = m[q.vendorId] || (m[q.vendorId] = { vendorId: q.vendorId, lots: 0, qty: 0, rej: 0, failed: 0, defects: {} });
    r.lots++; r.qty += num(q.qty); r.rej += num(q.rejected) + num(q.held); if (num(q.rejected) + num(q.held) > 0) r.failed++;
    for (const d of q.defects || []) r.defects[d.code] = (r.defects[d.code] || 0) + num(d.qty);
  }
  return Object.values(m).map(r => ({ ...r, rate: r.qty ? r.rej / r.qty * 100 : 0, ppm: r.qty ? Math.round(r.rej / r.qty * 1e6) : 0, lar: r.lots ? (r.lots - r.failed) / r.lots * 100 : 0, top: Object.entries(r.defects).sort((a, b) => b[1] - a[1])[0]?.[0] || '' })).sort((a, b) => b.rate - a.rate);
}
function pageQc(params) {
  const v = ['pending', 'hold', 'log', 'vendor'].includes(params.v) ? params.v : 'pending', w = can('write'), P = qcPending(), H = DB.qcInspections.filter(q => q.status === 'hold');
  const head = pageHead('Kontrol Kualitas', can('admin') ? `<button class="btn ghost" data-qc-cfg>${icon('gear', 16)} Pengaturan QC</button>` : '', 'Inspeksi barang masuk dan hasil produksi sebelum dipakai: terima, karantina, retur ke pemasok, atau musnahkan; pantau tingkat cacat per pemasok.') + tabs(INV_TABS, '#/qc') +
    `<nav class="seg">${[['pending', `Menunggu inspeksi (${P.length})`], ['hold', `Karantina (${H.length})`], ['log', 'Riwayat'], ['vendor', 'Cacat per pemasok']].map(([k, l]) => `<a href="#/qc?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  if (v === 'vendor') {
    const from = params.from || addDays(todayISO(), -365), to = params.to || todayISO(), R = qcVendorReport(from, to);
    return head + dataTable([{ h: 'Pemasok', f: r => esc(getVendor(r.vendorId)?.name || '—') }, { h: 'Lot diinspeksi', cls: 'num', f: r => r.lots }, { h: 'Lot lolos', cls: 'num', f: r => _nf.format(Math.round(r.lar)) + '%' }, { h: 'Qty diinspeksi', cls: 'num', f: r => _nf.format(r.qty) }, { h: 'Qty ditolak', cls: 'num', f: r => _nf.format(r.rej) }, { h: 'Tingkat cacat', cls: 'num', f: r => `<span class="${r.rate > 2 ? 'neg' : ''}">${_nf.format(Math.round(r.rate * 100) / 100)}%</span>` }, { h: 'PPM', cls: 'num', f: r => _nf.format(r.ppm) }, { h: 'Cacat terbanyak', f: r => esc(r.top) }], R, { empty: 'Belum ada inspeksi penerimaan barang.' }) + '<p class="muted small">12 bulan terakhir. Tingkat cacat ikut masuk ke scorecard pemasok sebagai bahan evaluasi.</p>';
  }
  if (v === 'log') return head + dataTable([{ h: 'No.', f: q => `<b>${esc(q.number)}</b>` }, { h: 'Tanggal', f: q => fmtDate(q.date) }, { h: 'Sumber', f: q => `${q.source === 'grn' ? 'Penerimaan' : 'Produksi'} ${esc(getTxn(q.source === 'grn' ? 'goodsReceipt' : 'production', q.srcId)?.number || '')}` }, { h: 'Barang', f: q => esc(getItem(q.itemId)?.name || '') + (q.lot ? `<div class="muted small">lot ${esc(q.lot)}</div>` : '') }, { h: 'Diterima', cls: 'num', f: q => _nf.format(num(q.accepted)) }, { h: 'Ditolak', cls: 'num', f: q => num(q.rejected) ? `<span class="neg">${_nf.format(num(q.rejected))}</span>` : '' }, { h: 'Cacat', f: q => (q.defects || []).map(d => `${esc(d.code)} (${_nf.format(num(d.qty))})`).join(', ') }, { h: 'Hasil', f: q => q.status === 'hold' ? '<span class="pill st-partial">Karantina</span>' : num(q.rejected) ? `<span class="pill st-overdue">${esc(QC_REJ[q.decision || q.rejAct] || 'Ditolak')}</span>` : '<span class="pill st-paid">Lolos</span>' }], DB.qcInspections.slice().sort((a, b) => b.date.localeCompare(a.date)), { empty: 'Belum ada inspeksi.' });
  if (v === 'hold') return head + dataTable([{ h: 'No.', f: q => `<b>${esc(q.number)}</b>` }, { h: 'Tanggal', f: q => fmtDate(q.date) }, { h: 'Barang', f: q => esc(getItem(q.itemId)?.name || '') }, { h: 'Pemasok', f: q => esc(getVendor(q.vendorId)?.name || '—') }, { h: 'Qty ditahan', cls: 'num', f: q => _nf.format(num(q.held)) }, { h: 'Cacat', f: q => (q.defects || []).map(d => esc(d.code)).join(', ') },
    { h: '', cls: 'right', f: q => w ? `<button class="btn sm" data-qc-rel="${q.id}|release">Lepas</button>${q.vendorId ? `<button class="btn sm" data-qc-rel="${q.id}|return">Retur</button>` : ''}<button class="btn sm" data-qc-rel="${q.id}|scrap">Musnahkan</button>` : '' }], H, { empty: 'Tidak ada barang di karantina.' });
  return head + (P.length || DB.items.some(qcNeeds) ? '' : '<div class="alert">Tandai barang yang wajib QC di Pengaturan QC (atau aktifkan QC untuk semua barang masuk).</div>') +
    dataTable([{ h: 'Tanggal', f: p => fmtDate(p.date) }, { h: 'Sumber', f: p => `${p.source === 'grn' ? 'Penerimaan' : 'Produksi'} <b>${esc(p.number)}</b>` }, { h: 'Pemasok', f: p => esc(getVendor(p.vendorId)?.name || '—') }, { h: 'Barang', f: p => esc(getItem(p.itemId)?.name || '') }, { h: 'Qty', cls: 'num', f: p => _nf.format(p.qty) }, { h: '', cls: 'right', f: p => w ? `<button class="btn sm primary" data-qc-insp="${p.srcId}|${p.line}">Inspeksi</button>` : '' }], P, { empty: 'Tidak ada barang menunggu inspeksi.' });
}
function openQcInspect(srcId, line) {
  const p = qcPending().find(x => x.srcId === srcId && x.line === +line); if (!p) return;
  const cfg = qcCfg(), it = getItem(p.itemId), smp = Math.min(p.qty, Math.max(1, Math.ceil(p.qty * 0.1)));
  const m = openModal({ title: `Inspeksi ${it.name}`, size: 'lg', body: `<form data-qf onsubmit="return false"><p>${p.source === 'grn' ? 'Penerimaan' : 'Produksi'} <b>${esc(p.number)}</b> · ${esc(getVendor(p.vendorId)?.name || '')} · ${_nf.format(p.qty)} ${esc(it.unit || '')}</p>
    <div class="grid g3">${field('Tanggal inspeksi', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Jumlah sampel', `<input class="input num" type="number" name="sample" value="${smp}">`)}${field('Lot/batch', `<input class="input" name="lot" value="${esc(p.lot)}">`)}</div>
    <h4>Temuan cacat (pada sampel/lot)</h4><table class="table compact"><tbody>${cfg.defects.map((d, i) => `<tr><td>${esc(d)}</td><td style="width:120px"><input class="input num" type="number" min="0" name="d${i}" placeholder="0"></td></tr>`).join('')}</tbody></table>
    <div class="grid g3">${field('Keputusan', `<select class="input" name="disp">${Object.entries(QC_DISP).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${field('Qty ditolak (sebagian)', '<input class="input num" type="number" name="rejQty" min="0">')}${field('Tindakan atas yang ditolak', `<select class="input" name="rejAct">${Object.entries(QC_REJ).filter(([k]) => k !== 'return' || p.vendorId).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}</div>${field('Catatan', '<input class="input" name="note">')}</form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan hasil inspeksi</button>' });
  $('[data-ok]', m.el).onclick = async () => {
    const f = $('[data-qf]', m.el), defects = cfg.defects.map((d, i) => ({ code: d, qty: num(f['d' + i].value) })).filter(d => d.qty > 0);
    if (f.disp.value === 'partial' && !(num(f.rejQty.value) > 0)) return toast('Isi qty ditolak', 'err'); if (f.disp.value !== 'accept' && !defects.length && !confirm('Belum ada temuan cacat dicatat. Lanjutkan?')) return;
    if (!await closeGuard([f.date.value])) return;
    try { await commitBatch(qcOps({ ...p, sample: num(f.sample.value), lot: f.lot.value.trim(), defects, disp: f.disp.value, rejQty: num(f.rejQty.value), rejAct: f.rejAct.value, note: f.note.value.trim(), inspector: hdUser() }, f.date.value), 'QC'); m.close(); toast('Hasil inspeksi disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openQcCfg() {
  const c = qcCfg(), I = DB.items.filter(i => i.type === 'inventory' && i.active !== false);
  const m = openModal({ title: 'Pengaturan QC', size: 'lg', body: `<form data-qcf onsubmit="return false"><label class="check"><input type="checkbox" name="all" ${c.all ? 'checked' : ''}> Semua barang persediaan wajib diinspeksi saat masuk</label>${field('Kode cacat (satu per baris)', `<textarea class="input" name="defects" rows="5">${esc(c.defects.join('\n'))}</textarea>`)}
    <h4>Barang wajib QC</h4><div class="grid g3">${I.map(i => `<label class="check"><input type="checkbox" name="i_${i.id}" ${i.qc ? 'checked' : ''}> ${esc(i.name)}</label>`).join('')}</div></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => {
    const f = $('[data-qcf]', m.el), ops = I.filter(i => !!i.qc !== f['i_' + i.id].checked).map(i => ({ coll: 'items', data: { ...i, qc: f['i_' + i.id].checked } }));
    try { if (ops.length) await commitBatch(ops, 'QC'); await saveCompany({ ...DB.company, qc: { all: f.all.checked, defects: f.defects.value.split('\n').map(s => s.trim()).filter(Boolean) } }); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

/* ---------------------------------------------------------
   3. Arsip dokumen
   --------------------------------------------------------- */
const ARC_CAT = ['Akta & legalitas', 'Perizinan (NIB, izin usaha)', 'Kontrak & perjanjian', 'Pajak (SPT, SKP, bukti potong)', 'Aset & sertifikat', 'Asuransi', 'Ketenagakerjaan', 'Lainnya'];
const arcKeepUntil = (date, years = 10) => `${+String(date || todayISO()).slice(0, 4) + num(years || 10)}-12-31`;
const arcParty = d => getCustomer(d.customerId)?.name || getVendor(d.vendorId)?.name || (d.payeeId ? (getVendor(d.payeeId) || getCustomer(d.payeeId) || {}).name : '') || d.payee || '';
/* Indeks: dokumen arsip + semua transaksi yang punya lampiran */
function arcIndex() {
  const out = [];
  for (const d of DB.archiveDocs) out.push({ kind: 'doc', type: '', id: d.id, number: d.ref || '', title: d.title, cat: d.category, date: d.date, party: d.party || '', files: d.attachments || [], keep: d.permanent ? '' : arcKeepUntil(d.date, d.retention), expiry: d.expiry || '' });
  for (const [type, coll] of Object.entries(COLLECTION)) for (const d of DB[coll] || []) if ((d.attachments || []).length) out.push({ kind: 'txn', type, id: d.id, number: d.number || '', title: TXN_TYPES[type]?.label || type, cat: 'Bukti transaksi', date: d.date || '', party: arcParty(d), files: d.attachments, keep: arcKeepUntil(d.date) });
  return out.sort((a, b) => String(b.date).localeCompare(String(a.date)));
}
/* Transaksi tanpa bukti di atas ambang (default Rp1 juta) */
function arcMissing(min = 1000000, from = addDays(todayISO(), -365)) {
  const out = [];
  for (const [type, fn] of [['bill', d => purchaseTotals(d).total], ['expense', d => purchaseTotals(d).total], ['journal', d => sum(d.lines || [], l => num(l.debit))], ['billPayment', d => paymentAmount(d)]]) for (const d of DB[COLLECTION[type]] || []) if (d.date >= from && !(d.attachments || []).length && !(type === 'journal' && /saldo awal|opening/i.test(d.memo || ''))) { const v = round2(fn(d) * (num(d.fxRate) || 1)); if (v >= min) out.push({ type, d, v }); }
  return out.sort((a, b) => b.v - a.v);
}
function pageArchive(params) {
  const v = ['all', 'missing', 'expiring'].includes(params.v) ? params.v : 'all', w = can('write'), q = (params.q || '').toLowerCase(), T = todayISO();
  const I = arcIndex(), exp = I.filter(x => x.expiry && x.expiry <= addDays(T, 60)), miss = arcMissing();
  const head = pageHead('Arsip Dokumen', w ? `<button class="btn primary" data-arc>${icon('plus', 16)} Dokumen</button>` : '', 'Semua lampiran transaksi dan dokumen perusahaan dalam satu tempat: pencarian, masa simpan 10 tahun sesuai UU KUP, bukti yang belum dilampirkan, dan izin yang akan berakhir.') + tabs(ACCT_TABS, '#/archive') +
    `<div class="kpis row"><div class="kpi"><span>Dokumen</span><b>${I.length}</b></div><div class="kpi"><span>Berkas</span><b>${sum(I, x => x.files.length)}</b></div><div class="kpi"><span>Ukuran</span><b>${_nf.format(Math.round(sum(I, x => sum(x.files, f => num(f.size))) / 1048576 * 10) / 10)} MB</b></div><div class="kpi ${miss.length ? 'warn' : ''}"><span>Transaksi tanpa bukti</span><b>${miss.length}</b></div><div class="kpi ${exp.length ? 'warn' : ''}"><span>Izin/kontrak berakhir ≤ 60 hari</span><b>${exp.length}</b></div></div>
    <nav class="seg">${[['all', 'Semua'], ['missing', 'Tanpa bukti'], ['expiring', 'Akan berakhir']].map(([k, l]) => `<a href="#/archive?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  if (v === 'missing') return head + dataTable([{ h: 'Dokumen', f: x => `<a href="#" data-open="${x.type}" data-id="${x.d.id}">${esc(TXN_TYPES[x.type].label)} ${esc(x.d.number || '')}</a>` }, { h: 'Tanggal', f: x => fmtDate(x.d.date) }, { h: 'Pihak', f: x => esc(arcParty(x.d)) }, { h: 'Nilai', cls: 'num', f: x => money(x.v) }, { h: 'Keterangan', f: x => esc(x.d.memo || '') }], miss, { empty: 'Semua transaksi ≥ Rp1 juta dalam 12 bulan terakhir sudah berlampiran.' }) + '<p class="muted small">Buka transaksi lalu tambahkan foto/PDF bukti di bagian Lampiran. Bukti yang lengkap mempercepat audit dan pemeriksaan pajak.</p>';
  const L = (v === 'expiring' ? exp : I).filter(x => !q || [x.title, x.number, x.party, x.cat, ...x.files.map(f => f.name)].some(s => String(s || '').toLowerCase().includes(q))).filter(x => !params.cat || x.cat === params.cat).filter(x => !params.y || String(x.date).startsWith(params.y));
  const years = [...new Set(I.map(x => String(x.date).slice(0, 4)).filter(Boolean))].sort().reverse();
  return head + `<form class="filters" data-filters><input type="hidden" name="v" value="${v}"><input class="input" name="q" value="${esc(params.q || '')}" placeholder="Cari judul, nomor, pihak, nama berkas…"><select class="input" name="cat"><option value="">Semua kategori</option>${['Bukti transaksi', ...ARC_CAT].map(c => `<option ${c === params.cat ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select><select class="input" name="y"><option value="">Semua tahun</option>${years.map(y => `<option ${y === params.y ? 'selected' : ''}>${y}</option>`).join('')}</select><button class="btn">Cari</button></form>` +
    dataTable([{ h: 'Dokumen', f: x => x.kind === 'txn' ? `<a href="#" data-open="${x.type}" data-id="${x.id}">${esc(x.title)} ${esc(x.number)}</a>` : `<a href="#" data-arc="${x.id}"><b>${esc(x.title)}</b></a>${x.number ? ` <span class="muted small">${esc(x.number)}</span>` : ''}` }, { h: 'Kategori', f: x => esc(x.cat || '') }, { h: 'Tanggal', f: x => x.date ? fmtDate(x.date) : '' }, { h: 'Pihak', f: x => esc(x.party) },
      { h: 'Berkas', f: x => x.files.map(f => `<a href="${f.data ? '#' : fileHref(f)}" target="_blank" rel="noopener" class="chip" ${f.data ? `data-arc-f="${x.kind}|${x.type}|${x.id}|${x.files.indexOf(f)}"` : ''}>${icon('clip', 12)} ${esc(f.name)}</a>`).join(' ') }, { h: 'Berlaku s.d.', f: x => x.expiry ? `<span class="${x.expiry < T ? 'neg' : x.expiry <= addDays(T, 60) ? 'warn-text' : ''}">${fmtDate(x.expiry)}</span>` : '' }, { h: 'Simpan s.d.', f: x => x.keep ? fmtDate(x.keep) : 'Permanen' }], L, { empty: 'Tidak ada dokumen.' }) +
    '<p class="muted small">UU KUP Pasal 28 ayat (11): buku, catatan, dan dokumen dasar pembukuan wajib disimpan 10 tahun. Akta, sertifikat, dan dokumen legal sebaiknya disimpan permanen.</p>';
}
function openArchiveDoc(id) {
  const d = id ? structuredClone(byId('archiveDocs', id)) : { title: '', category: ARC_CAT[0], date: todayISO(), ref: '', party: '', expiry: '', retention: 10, permanent: false, notes: '', attachments: [] };
  const m = openModal({ title: id ? d.title : 'Dokumen arsip', size: 'lg', body: `<form data-af onsubmit="return false"><div class="grid g3">${field('Judul *', `<input class="input" name="title" value="${esc(d.title)}" placeholder="Akta pendirian">`)}${field('Kategori', `<select class="input" name="category">${ARC_CAT.map(c => `<option ${c === d.category ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>`)}${field('Nomor', `<input class="input" name="ref" value="${esc(d.ref || '')}">`)}
    ${field('Tanggal dokumen', `<input class="input" type="date" name="date" value="${d.date || ''}">`)}${field('Pihak / penerbit', `<input class="input" name="party" value="${esc(d.party || '')}">`)}${field('Berlaku sampai (bila ada)', `<input class="input" type="date" name="expiry" value="${d.expiry || ''}">`)}
    ${field('Masa simpan (tahun)', `<input class="input num" type="number" name="retention" value="${d.retention || 10}">`)}<label class="check" style="align-self:end"><input type="checkbox" name="permanent" ${d.permanent ? 'checked' : ''}> Simpan permanen</label></div>${field('Catatan', `<textarea class="input" name="notes" rows="2">${esc(d.notes || '')}</textarea>`)}${attachBox()}</form>`,
    footer: `<button class="btn" data-close>Batal</button>${id && can('admin') ? '<button class="btn danger" data-del>Hapus</button>' : ''}<button class="btn primary" data-ok>Simpan</button>` });
  const f = $('[data-af]', m.el), getAtt = bindAttach(f, d.attachments);
  $('[data-ok]', m.el).onclick = async () => {
    if (!f.title.value.trim()) return toast('Isi judul', 'err');
    const x = { ...d, id: id || uid(), title: f.title.value.trim(), category: f.category.value, ref: f.ref.value.trim(), date: f.date.value, party: f.party.value.trim(), expiry: f.expiry.value, retention: num(f.retention.value) || 10, permanent: f.permanent.checked, notes: f.notes.value.trim(), attachments: getAtt() };
    try { await commitBatch([{ coll: 'archiveDocs', data: x }], 'Arsip'); m.close(); toast('Dokumen disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
  const del = $('[data-del]', m.el); if (del) del.onclick = async () => { if (arcKeepUntil(d.date, d.retention) > todayISO() || d.permanent) { if (!confirm('Masa simpan dokumen ini belum berakhir. Tetap hapus?')) return; } try { await commitBatch([{ coll: 'archiveDocs', id, delete: true }], 'Arsip'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}

CLICK_EXT.push(
  ['[data-tk-new]', (x, e, { W }) => W(() => openTicket(null))],
  ['[data-tk-cfg]', (x, e, { A }) => A(openHdCfg)],
  ['[data-tk]', (x, e) => { e.preventDefault(); openTicket(x.dataset.tk); }],
  ['[data-qc-cfg]', (x, e, { A }) => A(openQcCfg)],
  ['[data-qc-insp]', (x, e, { W }) => W(() => { const [s, l] = x.dataset.qcInsp.split('|'); openQcInspect(s, l); })],
  ['[data-qc-rel]', (x, e, { W }) => W(async () => {
    const [id, act] = x.dataset.qcRel.split('|'), q = byId('qcInspections', id), d = todayISO(); if (!confirm({ release: 'Lepas barang dari karantina ke gudang asal?', return: 'Buat kredit pemasok (retur) untuk barang ini?', scrap: 'Musnahkan dan hapus buku barang ini?' }[act])) return; if (!await closeGuard([d])) return;
    try { await commitBatch(qcReleaseOps(q, act, d), 'QC'); toast('Keputusan karantina dicatat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  })],
  ['[data-arc-f]', (x, e) => { e.preventDefault(); const [k, t, id, i] = x.dataset.arcF.split('|'), d = k === 'doc' ? byId('archiveDocs', id) : getTxn(t, id); const f = d?.attachments?.[+i]; if (f) window.open(fileHref(f), '_blank'); }],
  ['[data-arc]', (x, e, { W }) => { e.preventDefault(); return W(() => openArchiveDoc(x.dataset.arc || null)); }],
);
