'use strict';
/* =========================================================
   Batas kredit pelanggan, penagihan bertahap otomatis (dunning),
   kontrak proyek dengan termin & retensi, langganan (subscription)
   dengan prorata, dan konsinyasi (stok di lokasi mitra)
   ========================================================= */

/* ---------- Batas kredit & perilaku bayar ---------- */
const creditMode = () => DB.company.creditMode || 'warn';
const creditLimitOf = c => (c && c.creditLimit != null && c.creditLimit !== '') ? num(c.creditLimit) : null;
/* Piutang terbuka pelanggan (Rupiah), opsional tanpa satu faktur */
function custOpenAR(customerId, excludeId) {
  return round2(sum(DB.invoices.filter(i => i.customerId === customerId && i.id !== excludeId), i => Math.max(0, invoiceBalance(i)) * fx(i)));
}
/* Riwayat bayar: rata-rata hari terlambat (tertimbang nilai), % tepat waktu, faktur lewat jatuh tempo sekarang */
function payBehaviour(customerId) {
  const T = todayISO();
  let w = 0, wd = 0, n = 0, onTime = 0;
  for (const p of DB.payments) {
    if (p.customerId && p.customerId !== customerId) continue;
    for (const a of p.applied || []) {
      const inv = getTxn('invoice', a.docId);
      if (!inv || inv.customerId !== customerId || !inv.dueDate) continue;
      const late = Math.max(0, daysBetween(inv.dueDate, p.date)), amt = num(a.amount) + num(a.pph);
      w += amt; wd += amt * late; n++; if (!late) onTime++;
    }
  }
  const overdue = DB.invoices.filter(i => i.customerId === customerId && i.dueDate && i.dueDate < T && invoiceBalance(i) > 0.004);
  return { avgLate: w ? Math.round(wd / w) : null, onTimePct: n ? Math.round(onTime / n * 100) : null, payments: n, overdueCount: overdue.length, overdueAmt: round2(sum(overdue, i => invoiceBalance(i) * fx(i))), oldest: overdue.length ? Math.max(...overdue.map(i => daysBetween(i.dueDate, T))) : 0 };
}
/* Nilai piutang setelah dokumen ini disimpan dibanding batas */
function creditCheck(type, out) {
  const c = getCustomer(out.customerId), limit = creditLimitOf(c);
  if (limit == null || creditMode() === 'off') return null;
  const open = custOpenAR(out.customerId, type === 'invoice' ? out.id : null);
  const paid = type === 'invoice' && out.id ? paidOn('invoice', out.id) : 0;
  const add = round2((salesTotals(out).total - paid) * fx(out));
  return { c, limit, open, add, after: round2(open + add), over: round2(open + add - limit) };
}
function creditBanner(customerId, excludeId) {
  const c = getCustomer(customerId), limit = creditLimitOf(c);
  if (!c || limit == null || creditMode() === 'off') return '';
  const open = custOpenAR(customerId, excludeId), b = payBehaviour(customerId);
  const pct = limit ? Math.round(open / limit * 100) : 100;
  return `<div class="alert ${open >= limit || b.overdueCount ? 'warn' : 'info'} small">Batas kredit <b>${money(limit)}</b> · piutang terbuka <b>${money(open)}</b> (${pct}%) · sisa <b>${money(Math.max(0, limit - open))}</b>${b.overdueCount ? ` · <b>${b.overdueCount}</b> faktur lewat jatuh tempo (terlama ${b.oldest} hari)` : ''}${b.avgLate != null ? ` · rata-rata bayar ${b.avgLate ? b.avgLate + ' hari terlambat' : 'tepat waktu'}` : ''}</div>`;
}
formExt({
  types: ['invoice', 'salesOrder'],
  bind: ({ type, f, doc }) => {
    if (!f.customerId) return;
    const box = document.createElement('div'); box.setAttribute('data-credit', '');
    f.prepend(box);
    const upd = () => { box.innerHTML = f.customerId.value ? creditBanner(f.customerId.value, type === 'invoice' ? doc.id : null) : ''; };
    f.customerId.addEventListener('change', upd); upd();
  },
  read: (type, f, out) => {
    const r = creditCheck(type, out);
    if (!r || r.over <= 0.5) return true;
    const msg = `${r.c.name} melewati batas kredit ${money(r.limit)}: piutang menjadi ${money(r.after)} (lebih ${money(r.over)})`;
    if (creditMode() === 'block' && !can('admin')) { toast(msg + '. Hubungi admin atau terima pembayaran terlebih dahulu.', 'err'); return false; }
    toast(msg, creditMode() === 'block' ? 'err' : 'warn');
    if (creditMode() === 'block') out.creditOverride = { by: API.user?.name || 'admin', at: new Date().toISOString(), over: r.over };
    return true;
  },
});

/* ---------- Halaman penagihan (collections) ---------- */
const DUN = { cfg: null, log: null };
function pageCollections() {
  const T = todayISO();
  const rows = DB.invoices.filter(i => invoiceBalance(i) > 0.004 && i.dueDate).map(i => ({ i, c: getCustomer(i.customerId), days: daysBetween(i.dueDate, T), bal: invoiceBalance(i) * fx(i) }))
    .filter(x => x.days >= -7).sort((a, b) => b.days - a.days);
  const bucket = (lo, hi) => sum(rows.filter(x => x.days >= lo && x.days <= hi), x => x.bal);
  if (isRemote()) afterRender(bindCollections);
  return pageHead('Penagihan', isRemote() && can('admin') ? `<button class="btn" data-dun-run>${icon('mail', 16)} Jalankan penagihan sekarang</button>` : '') + tabs(SALES_TABS, '#/collections') + `
    <div class="stat-row">${[['Jatuh tempo 7 hari ke depan', bucket(-7, -1)], ['1–30 hari lewat', bucket(0, 30)], ['31–60 hari', bucket(31, 60)], ['> 60 hari', bucket(61, 1e9)]].map(([l, v]) => `<div class="stat"><span class="muted small">${l}</span><b>${money(v)}</b></div>`).join('')}</div>
    ${isRemote() ? '<div data-dun-box></div>' : '<div class="alert info">Penagihan otomatis via email/WhatsApp memerlukan mode server. Di mode lokal gunakan tombol pengingat per pelanggan.</div>'}
    <h3 class="section-title">Faktur jatuh tempo &amp; lewat jatuh tempo</h3>` +
    dataTable([
      { h: 'Faktur', f: x => `<a href="#" data-open="invoice" data-id="${x.i.id}">${esc(x.i.number)}</a>` },
      { h: 'Pelanggan', f: x => `<a href="#/customer/${x.i.customerId}">${esc(x.c?.name || '')}</a>${x.c?.dunningOff || x.i.dunningOff ? ' <span class="pill">tanpa penagihan otomatis</span>' : ''}` },
      { h: 'Jatuh tempo', f: x => fmtDate(x.i.dueDate) },
      { h: 'Hari', cls: 'num', f: x => x.days < 0 ? `<span class="muted">${-x.days} lagi</span>` : `<b class="${x.days > 30 ? 'neg' : ''}">${x.days}</b>` },
      { h: 'Sisa', cls: 'num', f: x => money(x.bal) },
      { h: 'Terakhir dikirim', f: x => `<span data-dun-last="${x.i.id}" class="muted small"></span>` },
      { h: '', cls: 'right', f: x => `<button class="btn sm" data-wa-remind="${x.i.customerId}">WhatsApp</button>` },
    ], rows, { empty: 'Tidak ada faktur yang jatuh tempo. 🎉' });
}
async function bindCollections(root) {
  const box = $('[data-dun-box]', root);
  try { DUN.log = (await apiFetch('GET', '/dunning/log')).log; } catch (_) { DUN.log = []; }
  for (const el of $$('[data-dun-last]', root)) {
    const l = DUN.log.find(x => x.doc_id === el.dataset.dunLast);
    if (l) el.innerHTML = `${fmtDate(l.at.slice(0, 10))} · ${l.kind === 'whatsapp' ? 'WA' : 'email'} ${esc(dunLabel(+l.tag.slice(4)))}${l.status !== 'sent' ? ' <span class="neg">gagal</span>' : ''}`;
  }
  if (!box || !can('admin')) return;
  try { DUN.cfg = (await apiFetch('GET', '/dunning')).config; } catch (e) { box.innerHTML = `<div class="alert warn">${esc(errMsg(e))}</div>`; return; }
  renderDunning(box);
}
const dunLabel = d => d < 0 ? `H${d}` : d === 0 ? 'hari H' : `H+${d}`;
function renderDunning(box) {
  const c = DUN.cfg;
  const row = s => `<tr data-step><td><input class="input num" type="number" name="days" value="${s.days}" style="width:80px"></td><td class="center"><input type="checkbox" name="email" ${s.email ? 'checked' : ''}></td><td class="center"><input type="checkbox" name="wa" ${s.wa ? 'checked' : ''}></td><td><textarea class="input" name="text" rows="2">${esc(s.text)}</textarea></td><td><button class="icon-btn" type="button" data-del>${icon('trash', 16)}</button></td></tr>`;
  box.innerHTML = `<div class="card"><h3>Penagihan bertahap otomatis</h3>
    <p class="muted small">Setiap jam server memeriksa faktur terbuka dan mengirim pengingat sesuai tahap (hari relatif terhadap jatuh tempo; negatif = sebelum jatuh tempo). Setiap tahap dikirim sekali per faktur per saluran. Isian: <code>{pelanggan} {nomor} {jumlah} {jatuh_tempo} {hari} {tautan} {perusahaan}</code>. Email memerlukan SMTP; WhatsApp memerlukan WhatsApp Business di halaman Integrasi.</p>
    <form onsubmit="return false"><label class="check"><input type="checkbox" name="enabled" ${c.enabled ? 'checked' : ''}> Aktifkan penagihan otomatis</label>
    <table class="table compact"><thead><tr><th>Hari</th><th>Email</th><th>WA</th><th>Pesan</th><th></th></tr></thead><tbody data-steps>${c.steps.map(row).join('')}</tbody></table>
    <div class="filters"><button class="btn sm" type="button" data-add>${icon('plus', 14)} Tambah tahap</button><div class="grow"></div><button class="btn primary sm" data-save>Simpan pengaturan</button></div></form></div>`;
  const f = $('form', box), tb = $('[data-steps]', box);
  f.addEventListener('click', e => { if (e.target.closest('[data-add]')) tb.insertAdjacentHTML('beforeend', row({ days: 14, email: true, wa: false, text: 'Yth. {pelanggan}, faktur {nomor} sebesar {jumlah} telah lewat jatuh tempo {hari} hari. {tautan}' })); const d = e.target.closest('[data-del]'); if (d) d.closest('tr').remove(); });
  $('[data-save]', box).onclick = async () => {
    const steps = $$('tr[data-step]', tb).map(tr => ({ days: num($('[name=days]', tr).value), email: $('[name=email]', tr).checked, wa: $('[name=wa]', tr).checked, text: $('[name=text]', tr).value }));
    try { DUN.cfg = (await apiFetch('PUT', '/dunning', { enabled: f.enabled.checked, steps })).config; toast('Pengaturan penagihan disimpan'); renderDunning(box); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
async function runDunningNow() {
  try { const r = await apiFetch('POST', '/dunning/run'); toast(`Penagihan: ${r.sent} terkirim${r.failed ? `, ${r.failed} gagal` : ''}${r.skipped ? `, ${r.skipped} dilewati (tanpa email/telepon/saluran)` : ''}`); refresh(); }
  catch (e) { toast(errMsg(e), 'err'); }
}

/* ---------- Pembuat faktur terprogram ---------- */
function newInvoiceDoc(customerId, date, lines, extra = {}, alloc = numberAllocator()) {
  const c = getCustomer(customerId) || {};
  const terms = c.terms ?? DB.company.defaultTerms ?? 0;
  return Object.assign({ id: uid(), number: alloc('invoice'), date, terms: num(terms), dueDate: addDays(date, num(terms)), customerId, email: c.email || '', billAddr: c.address || '', taxRate: num(DB.company.taxRate), discountPct: 0, note: DB.company.invoiceNote || '', memo: '', lines, created: new Date().toISOString() }, c.currency && c.currency !== HOME_CUR ? { currency: c.currency, fxRate: num((DB.company.currencies || []).find(x => x.code === c.currency)?.rate) || 1 } : {}, extra);
}

/* ---------- Kontrak proyek: termin & retensi ----------
   contract: { number, name, customerId, projectId, value, taxable, retentionPct, retentionDue, milestones:[{name, pct}], status } */
const retAcct = () => sysAcct('retention_ar')?.id;
function contractInvoices(id) { return DB.invoices.filter(i => i.contractId === id).sort((a, b) => a.date.localeCompare(b.date)); }
function contractStatus(k) {
  const invs = contractInvoices(k.id), ra = retAcct();
  let billed = 0, retained = 0, released = 0;
  for (const i of invs) for (const l of i.lines || []) {
    const v = num(l.qty) * num(l.rate);
    if (l.incAcct === ra && i.retentionRelease) released += v;
    else if (l.incAcct === ra) retained += -v;
    else if (l.termIdx != null || l.contractLine) billed += v;
  }
  const paid = sum(invs, i => salesTotals(i).total - invoiceBalance(i));
  return { invs, billed: round2(billed), billedPct: num(k.value) ? round2(billed / num(k.value) * 100) : 0, retained: round2(retained), released: round2(released), retHeld: round2(retained - released), paid: round2(paid), open: round2(sum(invs, i => invoiceBalance(i))) };
}
/* Baris faktur termin: nilai termin (pct% × kontrak) dikurangi retensi */
function terminLines(k, idx, pct, label) {
  const amt = round2(num(k.value) * num(pct) / 100);
  const lines = [{ desc: `${label || ('Termin ' + (idx + 1))} — ${num(pct)}% × nilai kontrak ${k.number} ${k.name}`, qty: 1, rate: amt, taxable: k.taxable !== false, termIdx: idx, contractLine: true }];
  if (num(k.retentionPct) > 0) lines.push({ desc: `Retensi ${num(k.retentionPct)}% (ditahan hingga masa pemeliharaan selesai)`, qty: 1, rate: -round2(amt * num(k.retentionPct) / 100), taxable: false, incAcct: retAcct() });
  return lines;
}
if (!LINE_META.includes('termIdx')) LINE_META.push('termIdx', 'contractLine');
function pageContracts() {
  const list = DB.contracts.slice().sort((a, b) => (b.created || '').localeCompare(a.created || ''));
  return pageHead('Kontrak &amp; Termin', `<button class="btn primary" data-ktr-new>${icon('plus', 16)} Kontrak baru</button>`) + tabs(SALES_TABS, '#/contracts') +
    '<p class="muted small">Tagih proyek bertahap (termin/progres) dengan potongan retensi. Retensi dicatat sebagai <b>Piutang Retensi</b> dan ditagih lewat faktur pelepasan setelah masa pemeliharaan.</p>' +
    dataTable([
      { h: 'No.', f: k => `<a href="#" data-ktr="${k.id}"><b>${esc(k.number)}</b></a>` },
      { h: 'Nama', f: k => esc(k.name) },
      { h: 'Pelanggan', f: k => esc(getCustomer(k.customerId)?.name || '') },
      { h: 'Nilai', cls: 'num', f: k => money(k.value) },
      { h: 'Ditagih', cls: 'num', f: k => { const s = contractStatus(k); return `${money(s.billed)} <span class="muted small">(${s.billedPct}%)</span>`; } },
      { h: 'Retensi ditahan', cls: 'num', f: k => money(contractStatus(k).retHeld) },
      { h: 'Status', f: k => statusPill(k.status === 'closed' ? { key: 'closed', label: 'Selesai' } : { key: 'open', label: 'Berjalan' }) },
    ], list, { empty: 'Belum ada kontrak.' });
}
function openContractForm(id) {
  const src = id ? byId('contracts', id) : null;
  const k = src ? structuredClone(src) : { number: 'KTR-' + String(DB.contracts.length + 1).padStart(3, '0'), name: '', customerId: '', projectId: '', value: '', taxable: true, retentionPct: 5, retentionDue: '', milestones: [{ name: 'Uang muka', pct: 20 }, { name: 'Progres 50%', pct: 30 }, { name: 'Progres 100%', pct: 50 }], status: 'active' };
  const st = src ? contractStatus(src) : null;
  const row = (ms, i) => `<tr data-ms><td><input class="input" name="msName" value="${esc(ms.name)}"></td><td><input class="input num" type="number" step="any" name="msPct" value="${num(ms.pct)}" style="width:90px"></td><td class="small">${st ? (st.invs.some(x => (x.lines || []).some(l => l.termIdx === i)) ? statusPill({ key: 'paid', label: 'Ditagih' }) : `<button class="btn sm" type="button" data-bill="${i}">Buat faktur</button>`) : ''}</td><td><button class="icon-btn" type="button" data-del>${icon('trash', 16)}</button></td></tr>`;
  const projects = classesOf('project', k.projectId);
  const m = openModal({ title: src ? 'Kontrak ' + esc(k.number) : 'Kontrak baru', size: 'lg', body: `<form onsubmit="return false"><div class="grid g3">
      ${field('No. kontrak *', `<input class="input" name="number" value="${esc(k.number)}">`)}${field('Nama pekerjaan *', `<input class="input" name="name" value="${esc(k.name)}">`, 'span2')}
      ${field('Pelanggan *', `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false || c.id === k.customerId), k.customerId, { blank: 'Pilih pelanggan' })}</select>`)}
      ${field('Nilai kontrak (sebelum pajak) *', `<input class="input num" type="number" step="any" min="0" name="value" value="${esc(k.value)}">`)}
      ${projects.length ? field('Proyek', `<select class="input" name="projectId"><option value="">—</option>${options(projects, k.projectId || '')}</select>`) : '<div></div>'}
      ${field('Retensi %', `<input class="input num" type="number" step="any" min="0" max="50" name="retentionPct" value="${num(k.retentionPct)}">`)}
      ${field('Retensi jatuh tempo (akhir pemeliharaan)', `<input class="input" type="date" name="retentionDue" value="${esc(k.retentionDue || '')}">`)}
      <label class="check" style="align-self:end"><input type="checkbox" name="taxable" ${k.taxable !== false ? 'checked' : ''}> Kena PPN</label></div>
    <h4>Termin</h4><table class="table compact"><thead><tr><th>Termin</th><th class="num">%</th><th></th><th></th></tr></thead><tbody data-rows>${k.milestones.map(row).join('')}</tbody></table>
    <div class="filters"><button class="btn sm" type="button" data-add>${icon('plus', 14)} Tambah termin</button>${src ? `<button class="btn sm" type="button" data-bill-custom>Tagih progres (% bebas)</button>` : ''}<span class="muted small" data-sum></span></div>
    ${st ? `<div class="stat-row">${[['Ditagih', `${money(st.billed)} (${st.billedPct}%)`], ['Diterima', money(st.paid)], ['Sisa piutang', money(st.open)], ['Retensi ditahan', money(st.retHeld)]].map(([l, v]) => `<div class="stat"><span class="muted small">${l}</span><b>${v}</b></div>`).join('')}</div>
      ${st.invs.length ? `<p class="small">Faktur: ${st.invs.map(i => `<a href="#" data-open="invoice" data-id="${i.id}">${esc(i.number)}</a>`).join(', ')}</p>` : ''}` : ''}
    ${src ? `<label class="check"><input type="checkbox" name="closed" ${k.status === 'closed' ? 'checked' : ''}> Kontrak selesai</label>` : ''}</form>`,
    footer: `${src && st.retHeld > 0.004 ? '<button class="btn" data-release>Tagih pelepasan retensi</button>' : ''}<div class="grow"></div><button class="btn" data-close>Tutup</button><button class="btn primary" data-ok>Simpan</button>` });
  const f = $('form', m.el), tb = $('[data-rows]', f);
  const total = () => { const t = sum($$('[name=msPct]', tb), x => num(x.value)); $('[data-sum]', f).innerHTML = `Total termin: <b class="${Math.abs(t - 100) > 0.01 ? 'neg' : ''}">${round2(t)}%</b>`; return t; };
  total(); f.addEventListener('input', total);
  const read = () => {
    const d = formData(f);
    if (!d.number.trim() || !d.name.trim() || !d.customerId || !(num(d.value) > 0)) { toast('Lengkapi nomor, nama, pelanggan, dan nilai kontrak', 'err'); return null; }
    const milestones = $$('tr[data-ms]', tb).map(tr => ({ name: $('[name=msName]', tr).value.trim(), pct: num($('[name=msPct]', tr).value) })).filter(x => x.name && x.pct > 0);
    if (sum(milestones, x => x.pct) > 100.001) { toast('Total termin melebihi 100%', 'err'); return null; }
    return Object.assign(src ? structuredClone(src) : { id: uid(), created: new Date().toISOString() }, { number: d.number.trim(), name: d.name.trim(), customerId: d.customerId, projectId: d.projectId || '', value: num(d.value), taxable: d.taxable, retentionPct: Math.max(0, num(d.retentionPct)), retentionDue: d.retentionDue, milestones, status: d.closed ? 'closed' : 'active' });
  };
  const save = async () => { const out = read(); if (!out) return null; try { const r = await putRecord('contracts', out); toast('Kontrak tersimpan'); return r; } catch (e) { toast(errMsg(e), 'err'); return null; } };
  f.addEventListener('click', async e => {
    if (e.target.closest('[data-add]')) { tb.insertAdjacentHTML('beforeend', row({ name: '', pct: 0 }, 99)); total(); }
    const d = e.target.closest('[data-del]'); if (d) { d.closest('tr').remove(); total(); }
    const b = e.target.closest('[data-bill]');
    if (b) { const k2 = await save(); if (!k2) return; const i = +b.dataset.bill, ms = k2.milestones[i]; if (!ms) return; m.close(); billContract(k2, i, ms.pct, ms.name); }
    if (e.target.closest('[data-bill-custom]')) {
      const k2 = await save(); if (!k2) return;
      const v = await promptDialog(`Sudah ditagih ${contractStatus(k2).billedPct}%. Persen progres yang ditagihkan sekarang:`, { title: 'Tagih progres', value: '10' });
      if (!v) return; const pct = num(String(v).replace('%', '').replace(',', '.'));
      if (!(pct > 0) || contractStatus(k2).billedPct + pct > 100.001) { toast('Persen tidak valid atau melebihi 100%', 'err'); return; }
      m.close(); billContract(k2, k2.milestones.length + contractInvoices(k2.id).length, pct, `Progres ${pct}%`);
    }
  });
  const rel = $('[data-release]', m.el);
  if (rel) rel.onclick = () => { m.close(); releaseRetention(src.id); };
  $('[data-ok]', m.el).onclick = async () => { if (await save()) { m.close(); refresh(); } };
}
function billContract(k, idx, pct, label) {
  if (!retAcct() && num(k.retentionPct) > 0) { toast('Akun Piutang Retensi belum ada', 'err'); return; }
  const c = getCustomer(k.customerId) || {};
  openSalesForm('invoice', null, { _doc: { customerId: k.customerId, email: c.email || '', billAddr: c.address || '', terms: c.terms ?? DB.company.defaultTerms, taxRate: num(DB.company.taxRate), discountPct: 0, projectId: k.projectId || '', contractId: k.id, memo: `Kontrak ${k.number} · ${label}`, note: DB.company.invoiceNote, lines: terminLines(k, idx, pct, label) } });
}
function releaseRetention(id) {
  const k = byId('contracts', id); if (!k) return;
  const st = contractStatus(k);
  if (!(st.retHeld > 0.004)) { toast('Tidak ada retensi yang ditahan'); return; }
  const c = getCustomer(k.customerId) || {};
  openSalesForm('invoice', null, { _doc: { customerId: k.customerId, email: c.email || '', billAddr: c.address || '', terms: c.terms ?? DB.company.defaultTerms, taxRate: num(DB.company.taxRate), discountPct: 0, projectId: k.projectId || '', contractId: k.id, retentionRelease: true, memo: `Pelepasan retensi kontrak ${k.number}`, note: DB.company.invoiceNote, lines: [{ desc: `Pelepasan retensi ${num(k.retentionPct)}% kontrak ${k.number} ${k.name}`, qty: 1, rate: st.retHeld, taxable: false, incAcct: retAcct() }] } });
}

/* ---------- Langganan ----------
   subscription: { customerId, itemId, desc, qty, price, interval (monthly|quarterly|yearly), start, nextDate, endDate, autoRenew, status, count, anchorDay, taxable } */
const SUB_INT = { monthly: 'Bulanan', quarterly: 'Triwulanan', yearly: 'Tahunan' };
const subAmount = s => round2(num(s.qty || 1) * num(s.price));
function subPeriodStart(s) {
  const ms = addMonths(s.nextDate, -({ yearly: 12, quarterly: 3 }[s.interval] || 1)), last = +monthEnd(ms).slice(8);
  return ms.slice(0, 8) + String(Math.min(s.anchorDay || +s.nextDate.slice(8), last)).padStart(2, '0');
}
function subLines(s, from, to) {
  const it = getItem(s.itemId);
  return [{ itemId: s.itemId || '', desc: `${s.desc || it?.name || 'Langganan'} · periode ${fmtDate(from)} – ${fmtDate(to)}`, qty: num(s.qty || 1), rate: num(s.price), taxable: s.taxable !== false }];
}
/* Operasi untuk menagih semua periode yang jatuh s/d `upto` */
function subscriptionOps(s, upto, alloc = numberAllocator()) {
  const ops = [], created = [];
  if (s.status !== 'active' || !s.nextDate) return { ops, created };
  const upd = structuredClone(s);
  let guard = 0;
  while (upd.nextDate <= upto && guard++ < 36) {
    if (upd.endDate && upd.nextDate > upd.endDate) {
      if (!upd.autoRenew) { upd.status = 'ended'; break; }
      upd.endDate = recurAdvance(upd.endDate, upd.interval, 1, +upd.endDate.slice(8));
    }
    const from = upd.nextDate, next = recurAdvance(from, upd.interval, 1, upd.anchorDay);
    if (!isClosedDate(from)) {
      const doc = newInvoiceDoc(upd.customerId, from, subLines(upd, from, addDays(next, -1)), { subscriptionId: s.id, memo: 'Langganan ' + (upd.desc || getItem(upd.itemId)?.name || '') }, alloc);
      ops.push({ coll: 'invoices', data: doc }); created.push(doc);
      upd.lastInvoiceId = doc.id;
    }
    upd.nextDate = next; upd.count = num(upd.count) + 1;
  }
  if (upd.endDate && upd.nextDate > upd.endDate && !upd.autoRenew && upd.status === 'active') upd.status = 'ended';
  if (created.length || upd.status !== s.status || upd.endDate !== s.endDate) ops.push({ coll: 'subscriptions', data: upd });
  return { ops, created };
}
let _subBusy = false;
async function runSubscriptions({ silent = false } = {}) {
  if (_subBusy || !DB || !can('write') || !DB.subscriptions.length || !canMod('sales', 'edit')) return 0;
  const T = todayISO(), alloc = numberAllocator(), ops = [];
  let n = 0;
  for (const s of DB.subscriptions) { const x = subscriptionOps(s, T, alloc); ops.push(...x.ops); n += x.created.length; }
  if (!ops.length) return 0;
  _subBusy = true;
  try { await commitBatch(ops, `Langganan: ${n} faktur dibuat otomatis`); if (n && !silent) toast(`${n} faktur langganan dibuat`); refresh(); }
  catch (_) { n = 0; }
  finally { _subBusy = false; }
  return n;
}
/* Prorata perubahan paket di tengah periode: selisih × sisa hari / hari periode */
function prorate(s, eff, newAmt) {
  const start = subPeriodStart(s), end = s.nextDate;
  const total = Math.max(1, daysBetween(start, end)), left = Math.max(0, Math.min(total, daysBetween(eff, end)));
  return { start, end, total, left, diff: round2((newAmt - subAmount(s)) * left / total) };
}
function pageSubscriptions() {
  const list = DB.subscriptions.slice().sort((a, b) => (a.nextDate || '').localeCompare(b.nextDate || ''));
  const active = list.filter(s => s.status === 'active');
  const mrr = sum(active, s => subAmount(s) / (s.interval === 'yearly' ? 12 : s.interval === 'quarterly' ? 3 : 1));
  return pageHead('Langganan', `<button class="btn" data-sub-run>Tagih yang jatuh tempo</button><button class="btn primary" data-sub-new>${icon('plus', 16)} Langganan baru</button>`) + tabs(SALES_TABS, '#/subscriptions') +
    `<div class="stat-row"><div class="stat"><span class="muted small">Langganan aktif</span><b>${active.length}</b></div><div class="stat"><span class="muted small">Pendapatan berulang / bulan (MRR)</span><b>${money(mrr)}</b></div><div class="stat"><span class="muted small">Per tahun (ARR)</span><b>${money(mrr * 12)}</b></div></div>
    <p class="muted small">Faktur langganan dibuat otomatis pada tanggal tagih berikutnya. Ubah paket di tengah periode untuk menagih/mengkredit selisih secara prorata.</p>` +
    dataTable([
      { h: 'Pelanggan', f: s => `<a href="#" data-sub="${s.id}"><b>${esc(getCustomer(s.customerId)?.name || '?')}</b></a>` },
      { h: 'Paket', f: s => esc(s.desc || getItem(s.itemId)?.name || '') + (num(s.qty) > 1 ? ` × ${_nf.format(num(s.qty))}` : '') },
      { h: 'Siklus', f: s => SUB_INT[s.interval] || s.interval },
      { h: 'Nilai', cls: 'num', f: s => money(subAmount(s)) },
      { h: 'Tagih berikutnya', f: s => s.status === 'active' ? fmtDate(s.nextDate) : '—' },
      { h: 'Berakhir', f: s => s.endDate ? fmtDate(s.endDate) + (s.autoRenew ? ' <span class="muted small">(perpanjang otomatis)</span>' : '') : '—' },
      { h: 'Status', f: s => statusPill({ active: { key: 'paid', label: 'Aktif' }, paused: { key: 'open', label: 'Dijeda' }, cancelled: { key: 'void', label: 'Dibatalkan' }, ended: { key: 'closed', label: 'Berakhir' } }[s.status] || { key: 'open', label: s.status }) },
      { h: '', cls: 'right', f: s => s.status === 'active' ? `<button class="btn sm" data-sub-change="${s.id}">Ubah paket</button>` : '' },
    ], list, { empty: 'Belum ada langganan.' });
}
function openSubscriptionForm(id) {
  const src = id ? byId('subscriptions', id) : null;
  const s = src ? structuredClone(src) : { customerId: '', itemId: '', desc: '', qty: 1, price: '', interval: 'monthly', start: todayISO(), endDate: '', autoRenew: true, status: 'active', taxable: true };
  const items = DB.items.filter(i => i.active !== false && i.type !== 'inventory');
  const m = openModal({ title: src ? 'Ubah langganan' : 'Langganan baru', size: 'md', body: `<form class="grid g2" onsubmit="return false">
      ${field('Pelanggan *', `<select class="input" name="customerId" ${src ? 'disabled' : ''}>${options(DB.customers.filter(c => c.active !== false || c.id === s.customerId), s.customerId, { blank: 'Pilih pelanggan' })}</select>`, 'span2')}
      ${field('Produk/layanan', `<select class="input" name="itemId">${options(items, s.itemId || '', { blank: '— Tanpa produk —', label: i => `${i.name} · ${money(i.price)}` })}</select>`)}${field('Deskripsi', `<input class="input" name="desc" value="${esc(s.desc || '')}" placeholder="mis. Paket Pro">`)}
      ${field('Jumlah', `<input class="input num" type="number" step="any" min="0" name="qty" value="${num(s.qty) || 1}">`)}${field('Harga per siklus *', `<input class="input num" type="number" step="any" min="0" name="price" value="${esc(s.price)}">`)}
      ${field('Siklus', `<select class="input" name="interval" ${src ? 'disabled' : ''}>${Object.entries(SUB_INT).map(([v, l]) => `<option value="${v}" ${s.interval === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}${field('Mulai (tagihan pertama)', `<input class="input" type="date" name="start" value="${esc(s.start)}" ${src ? 'disabled' : ''}>`)}
      ${field('Berakhir (kosong = tanpa batas)', `<input class="input" type="date" name="endDate" value="${esc(s.endDate || '')}">`)}
      <label class="check" style="align-self:end"><input type="checkbox" name="autoRenew" ${s.autoRenew ? 'checked' : ''}> Perpanjang otomatis saat berakhir</label>
      <label class="check"><input type="checkbox" name="taxable" ${s.taxable !== false ? 'checked' : ''}> Kena PPN</label>
      ${src ? field('Status', `<select class="input" name="status">${[['active', 'Aktif'], ['paused', 'Dijeda'], ['cancelled', 'Dibatalkan']].map(([v, l]) => `<option value="${v}" ${s.status === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`) : ''}</form>`,
    footer: `${src ? '<button class="btn danger" data-delsub>Hapus</button><div class="grow"></div>' : ''}<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>` });
  const f = $('form', m.el);
  f.itemId.onchange = () => { const it = getItem(f.itemId.value); if (it) { if (!f.price.value) f.price.value = num(it.price); if (!f.desc.value) f.desc.value = it.name; } };
  const del = $('[data-delsub]', m.el);
  if (del) del.onclick = async () => { if (!await confirmDialog('Hapus langganan ini? Faktur yang sudah dibuat tetap ada.', { okText: 'Hapus', danger: true })) return; try { await delRecord('subscriptions', id); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
  $('[data-ok]', m.el).onclick = async () => {
    const d = formData(f);
    if (!src && !d.customerId) { toast('Pilih pelanggan', 'err'); return; }
    if (!(num(d.price) > 0)) { toast('Harga wajib diisi', 'err'); return; }
    const out = Object.assign(src ? structuredClone(src) : { id: uid(), customerId: d.customerId, interval: d.interval, start: d.start, nextDate: d.start, anchorDay: +d.start.slice(8), count: 0, status: 'active', created: new Date().toISOString() },
      { itemId: d.itemId, desc: d.desc.trim(), qty: num(d.qty) || 1, price: num(d.price), endDate: d.endDate, autoRenew: d.autoRenew, taxable: d.taxable });
    if (src && d.status) { out.status = d.status; if (d.status === 'active' && src.status !== 'active' && out.nextDate < todayISO()) out.nextDate = todayISO(); }
    try { await putRecord('subscriptions', out); toast('Langganan tersimpan'); m.close(); await runSubscriptions(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
/* Ubah paket di tengah periode: faktur/nota kredit prorata + paket baru untuk periode berikutnya */
function openPlanChange(id) {
  const s = byId('subscriptions', id); if (!s) return;
  const items = DB.items.filter(i => i.active !== false && i.type !== 'inventory');
  const m = openModal({ title: 'Ubah paket langganan', size: 'md', body: `<form class="grid g2" onsubmit="return false">
      <p class="span2 small">Paket sekarang: <b>${esc(s.desc || getItem(s.itemId)?.name || '')}</b> × ${num(s.qty)} = ${money(subAmount(s))} / ${(SUB_INT[s.interval] || '').toLowerCase()}. Periode berjalan s/d ${fmtDate(addDays(s.nextDate, -1))}.</p>
      ${field('Produk/layanan baru', `<select class="input" name="itemId">${options(items, s.itemId || '', { blank: '— Tanpa produk —', label: i => `${i.name} · ${money(i.price)}` })}</select>`)}${field('Deskripsi', `<input class="input" name="desc" value="${esc(s.desc || '')}">`)}
      ${field('Jumlah', `<input class="input num" type="number" step="any" min="0" name="qty" value="${num(s.qty)}">`)}${field('Harga per siklus', `<input class="input num" type="number" step="any" min="0" name="price" value="${num(s.price)}">`)}
      ${field('Berlaku mulai', `<input class="input" type="date" name="eff" value="${todayISO()}">`)}<div class="small" data-pr style="align-self:end"></div></form>`,
    footer: `<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Terapkan</button>` });
  const f = $('form', m.el);
  const calc = () => { const p = prorate(s, f.eff.value || todayISO(), round2(num(f.qty.value) * num(f.price.value))); $('[data-pr]', f).innerHTML = `Sisa ${p.left}/${p.total} hari → ${p.diff > 0 ? 'tagih tambahan' : p.diff < 0 ? 'kredit' : 'tanpa selisih'} <b>${money(Math.abs(p.diff))}</b>`; return p; };
  f.addEventListener('input', calc); f.itemId.addEventListener('change', () => { const it = getItem(f.itemId.value); if (it) { f.price.value = num(it.price); f.desc.value = it.name; } calc(); }); calc();
  $('[data-ok]', m.el).onclick = async () => {
    const eff = f.eff.value || todayISO();
    if (eff >= s.nextDate || eff < subPeriodStart(s)) { toast('Tanggal berlaku harus di dalam periode berjalan', 'err'); return; }
    const p = calc(), alloc = numberAllocator();
    const upd = Object.assign(structuredClone(s), { itemId: f.itemId.value, desc: f.desc.value.trim(), qty: num(f.qty.value) || 1, price: num(f.price.value), history: [...(s.history || []), { at: eff, from: { itemId: s.itemId, desc: s.desc, qty: s.qty, price: s.price }, prorate: p.diff }] });
    const ops = [{ coll: 'subscriptions', data: upd }];
    const desc = `Penyesuaian prorata ubah paket ${s.desc || ''} → ${upd.desc || ''} (${p.left}/${p.total} hari, ${fmtDate(eff)} – ${fmtDate(addDays(s.nextDate, -1))})`;
    if (p.diff > 0.004) ops.push({ coll: 'invoices', data: newInvoiceDoc(s.customerId, eff, [{ itemId: upd.itemId, desc, qty: 1, rate: p.diff, taxable: s.taxable !== false }], { subscriptionId: s.id, memo: 'Prorata ubah paket' }, alloc) });
    else if (p.diff < -0.004) { const c = getCustomer(s.customerId) || {}; ops.push({ coll: 'creditMemos', data: { id: uid(), number: alloc('creditMemo'), date: eff, customerId: s.customerId, email: c.email || '', billAddr: c.address || '', taxRate: num(DB.company.taxRate), discountPct: 0, memo: 'Prorata turun paket', lines: [{ itemId: s.itemId, desc, qty: 1, rate: -p.diff, taxable: s.taxable !== false }], applied: [], subscriptionId: s.id, created: new Date().toISOString() } }); }
    try { await commitBatch(ops, 'Ubah paket langganan'); toast(p.diff ? `Paket diubah; ${p.diff > 0 ? 'faktur' : 'nota kredit'} prorata ${money(Math.abs(p.diff))} dibuat` : 'Paket diubah'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

/* ---------- Konsinyasi ----------
   Gudang dengan consigneeId = stok titipan di lokasi mitra (masih milik kita).
   Kirim lewat transfer stok; saat mitra melapor penjualan, buat faktur dari gudang itu dengan diskon/komisi mitra. */
const consignWh = () => DB.warehouses.filter(w => w.consigneeId && w.active !== false);
function pageConsignment() {
  const whs = consignWh();
  const body = !whs.length ? `<div class="alert info">Belum ada lokasi konsinyasi. Buka <a href="#/warehouses">Gudang</a>, buat gudang baru (mis. "Konsinyasi Toko ABC"), lalu pilih <b>Mitra konsinyasi</b>. Kirim barang dengan transfer stok dari gudang utama.</div>` :
    whs.map(w => {
      const items = stockItems().filter(i => qtyOnHand(i, w.id) > 0.004);
      const sold = consignSales(w.id);
      return `<div class="card"><div class="filters"><h3 style="margin:0">${esc(w.name)}</h3><span class="muted small">Mitra: ${esc(getCustomer(w.consigneeId)?.name || '?')} · komisi ${num(w.consignPct)}%</span><div class="grow"></div>
        <button class="btn sm" data-new="stockTransfer">Kirim stok</button><button class="btn sm primary" data-consign-sale="${w.id}" ${items.length ? '' : 'disabled'}>Catat penjualan mitra</button></div>` +
        dataTable([
          { h: 'Produk', f: i => esc(i.name) }, { h: 'Stok di mitra', cls: 'num', f: i => _nf.format(qtyOnHand(i, w.id)) },
          { h: 'Nilai jual', cls: 'num', f: i => money(qtyOnHand(i, w.id) * num(i.price)) }, { h: 'Nilai pokok', cls: 'num', f: i => money(qtyOnHand(i, w.id) * num(i.cost)) },
          { h: 'Terjual (90 hari)', cls: 'num', f: i => _nf.format(sold[i.id] || 0) },
        ], items, { empty: 'Tidak ada stok di lokasi ini.' }) + '</div>';
    }).join('');
  return pageHead('Konsinyasi') + tabs(INV_TABS, '#/consignment') + '<p class="muted small">Barang titipan di toko mitra tetap tercatat sebagai persediaan Anda sampai mitra melaporkan penjualannya. Faktur dibuat sesuai jumlah terjual, dengan potongan komisi mitra.</p>' + body;
}
function consignSales(whId, days = 90) {
  const from = addDays(todayISO(), -days), out = {};
  for (const d of DB.invoices) if (d.warehouseId === whId && d.date >= from) for (const l of d.lines || []) if (l.itemId) out[l.itemId] = (out[l.itemId] || 0) + num(l.qty);
  return out;
}
function openConsignSale(whId) {
  const w = byId('warehouses', whId); if (!w) return;
  const items = stockItems().filter(i => qtyOnHand(i, w.id) > 0.004);
  const m = openModal({ title: 'Penjualan mitra · ' + esc(w.name), size: 'md', body: `<p class="small">Masukkan jumlah yang dilaporkan terjual oleh mitra. Sisa stok tetap di lokasi konsinyasi.</p>
    <form onsubmit="return false"><table class="table compact"><thead><tr><th>Produk</th><th class="num">Stok</th><th class="num">Terjual</th></tr></thead><tbody>${items.map(i => `<tr><td>${esc(i.name)}</td><td class="num">${_nf.format(qtyOnHand(i, w.id))}</td><td><input class="input num" type="number" min="0" step="any" max="${qtyOnHand(i, w.id)}" data-sold="${i.id}" style="width:100px"></td></tr>`).join('')}</tbody></table></form>`,
    footer: `<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Buat faktur</button>` });
  $('[data-ok]', m.el).onclick = () => {
    const lines = []; let bad = false;
    for (const el of $$('[data-sold]', m.el)) { const q = num(el.value), it = getItem(el.dataset.sold); if (!(q > 0)) continue; if (q > qtyOnHand(it, w.id) + 0.0001) bad = true; lines.push({ itemId: it.id, desc: it.name, qty: q, rate: num(it.price), taxable: it.taxable !== false }); }
    if (bad) { toast('Jumlah terjual melebihi stok di mitra', 'err'); return; }
    if (!lines.length) { toast('Isi minimal satu jumlah terjual', 'err'); return; }
    const c = getCustomer(w.consigneeId) || {};
    m.close();
    openSalesForm('invoice', null, { _doc: { customerId: w.consigneeId, email: c.email || '', billAddr: c.address || '', terms: c.terms ?? DB.company.defaultTerms, taxRate: num(DB.company.taxRate), discountPct: num(w.consignPct), warehouseId: w.id, consignment: true, memo: `Penjualan konsinyasi ${w.name}`, note: DB.company.invoiceNote, lines } });
  };
}

/* ---------- Laporan ---------- */
REPORTS.push({ group: 'Penagihan & kontrak', items: [
  ['credit', 'Batas Kredit & Perilaku Bayar', 'Batas kredit, piutang terbuka, pemakaian, rata-rata hari terlambat per pelanggan.'],
  ['contracts', 'Status Kontrak & Retensi', 'Nilai kontrak, termin ditagih, pembayaran, dan retensi yang masih ditahan.'],
  ['subscriptions', 'Langganan (MRR)', 'Langganan aktif, nilai per bulan, dan tanggal tagih berikutnya.'],
  ['consignment', 'Stok & Penjualan Konsinyasi', 'Stok di lokasi mitra dan penjualan yang dilaporkan dalam periode.'],
] });
Object.assign(REPORT_META, { credit: { title: 'Batas Kredit & Perilaku Bayar', desc: '' }, contracts: { title: 'Status Kontrak & Retensi', desc: '' }, subscriptions: { title: 'Langganan (MRR)', desc: '' }, consignment: { title: 'Stok & Penjualan Konsinyasi', desc: '' } });
Object.assign(REPORT_EXT, {
  credit(r) {
    const rows = DB.customers.filter(c => c.active !== false).map(c => { const b = payBehaviour(c.id), lim = creditLimitOf(c), open = custOpenAR(c.id); return { name: c.name, lim, open, use: lim ? Math.round(open / lim * 100) : null, ...b }; })
      .filter(x => x.lim != null || x.open > 0.004).sort((a, b) => (b.use ?? -1) - (a.use ?? -1) || b.open - a.open);
    const cols = [{ h: 'Pelanggan', f: x => esc(x.name) }, { h: 'Batas kredit', cls: 'num', f: x => x.lim == null ? '—' : money(x.lim, false) }, { h: 'Piutang terbuka', cls: 'num', f: x => money(x.open, false) }, { h: 'Pemakaian', cls: 'num', f: x => x.use == null ? '—' : `<span class="${x.use >= 100 ? 'neg' : ''}">${x.use}%</span>` }, { h: 'Lewat jatuh tempo', cls: 'num', f: x => x.overdueCount ? `${money(x.overdueAmt, false)} (${x.overdueCount})` : '—' }, { h: 'Terlama (hari)', cls: 'num', f: x => x.oldest || '—' }, { h: 'Rata-rata terlambat (hari)', cls: 'num', f: x => x.avgLate ?? '—' }, { h: 'Tepat waktu', cls: 'num', f: x => x.onTimePct == null ? '—' : x.onTimePct + '%' }];
    r.html = gridTable(cols, rows); r.csv = gridCSV(cols, rows);
  },
  contracts(r) {
    const rows = DB.contracts.map(k => ({ k, ...contractStatus(k) }));
    const cols = [{ h: 'Kontrak', f: x => esc(x.k.number + ' ' + x.k.name) }, { h: 'Pelanggan', f: x => esc(getCustomer(x.k.customerId)?.name || '') }, { h: 'Nilai', cls: 'num', f: x => money(x.k.value, false) }, { h: 'Ditagih', cls: 'num', f: x => money(x.billed, false) }, { h: '%', cls: 'num', f: x => x.billedPct + '%' }, { h: 'Sisa ditagih', cls: 'num', f: x => money(num(x.k.value) - x.billed, false) }, { h: 'Diterima', cls: 'num', f: x => money(x.paid, false) }, { h: 'Piutang', cls: 'num', f: x => money(x.open, false) }, { h: 'Retensi ditahan', cls: 'num', f: x => money(x.retHeld, false) }, { h: 'Retensi jatuh tempo', f: x => x.k.retentionDue ? fmtDate(x.k.retentionDue) : '' }];
    r.html = gridTable(cols, rows, `<tr class="k-grand"><td>Total</td><td></td><td class="num">${money(sum(rows, x => num(x.k.value)), false)}</td><td class="num">${money(sum(rows, x => x.billed), false)}</td><td></td><td class="num">${money(sum(rows, x => num(x.k.value) - x.billed), false)}</td><td class="num">${money(sum(rows, x => x.paid), false)}</td><td class="num">${money(sum(rows, x => x.open), false)}</td><td class="num">${money(sum(rows, x => x.retHeld), false)}</td><td></td></tr>`);
    r.csv = gridCSV(cols, rows);
  },
  subscriptions(r) {
    const rows = DB.subscriptions.map(s => ({ s, mrr: s.status === 'active' ? round2(subAmount(s) / (s.interval === 'yearly' ? 12 : s.interval === 'quarterly' ? 3 : 1)) : 0 }));
    const cols = [{ h: 'Pelanggan', f: x => esc(getCustomer(x.s.customerId)?.name || '') }, { h: 'Paket', f: x => esc(x.s.desc || getItem(x.s.itemId)?.name || '') }, { h: 'Siklus', f: x => SUB_INT[x.s.interval] || '' }, { h: 'Nilai', cls: 'num', f: x => money(subAmount(x.s), false) }, { h: 'MRR', cls: 'num', f: x => money(x.mrr, false) }, { h: 'Status', f: x => x.s.status }, { h: 'Tagih berikutnya', f: x => x.s.status === 'active' ? fmtDate(x.s.nextDate) : '' }, { h: 'Faktur dibuat', cls: 'num', f: x => DB.invoices.filter(i => i.subscriptionId === x.s.id).length }];
    r.html = gridTable(cols, rows, `<tr class="k-grand"><td>Total MRR</td><td></td><td></td><td></td><td class="num">${money(sum(rows, x => x.mrr), false)}</td><td colspan="3"></td></tr>`); r.csv = gridCSV(cols, rows);
  },
  consignment(r, { range }) {
    const rows = [];
    for (const w of consignWh()) for (const i of stockItems()) {
      const sold = sum(DB.invoices.filter(d => d.warehouseId === w.id && d.date >= range.from && d.date <= range.to).flatMap(d => d.lines || []).filter(l => l.itemId === i.id), l => num(l.qty));
      const q = qtyOnHand(i, w.id); if (q > 0.004 || sold) rows.push({ w: w.name, i: i.name, q, val: q * num(i.cost), sold });
    }
    const cols = [{ h: 'Lokasi', f: x => esc(x.w) }, { h: 'Produk', f: x => esc(x.i) }, { h: 'Stok', cls: 'num', f: x => _nf.format(x.q) }, { h: 'Nilai pokok', cls: 'num', f: x => money(x.val, false) }, { h: 'Terjual periode', cls: 'num', f: x => _nf.format(x.sold) }];
    r.html = gridTable(cols, rows); r.csv = gridCSV(cols, rows);
  },
});

CLICK_EXT.push(
  ['[data-dun-run]', (x, e, { W }) => W(() => runDunningNow())],
  ['[data-ktr-new]', (x, e, { W }) => W(() => openContractForm(null))],
  ['[data-ktr]', (x, e, { W }) => { e.preventDefault(); return W(() => openContractForm(x.dataset.ktr)); }],
  ['[data-sub-new]', (x, e, { W }) => W(() => openSubscriptionForm(null))],
  ['[data-sub]', (x, e, { W }) => { e.preventDefault(); return W(() => openSubscriptionForm(x.dataset.sub)); }],
  ['[data-sub-change]', (x, e, { W }) => W(() => openPlanChange(x.dataset.subChange))],
  ['[data-sub-run]', (x, e, { W }) => W(async () => { const n = await runSubscriptions({ silent: true }); toast(n ? `${n} faktur langganan dibuat` : 'Tidak ada langganan yang jatuh tempo'); })],
  ['[data-consign-sale]', (x, e, { W }) => W(() => openConsignSale(x.dataset.consignSale))],
);
