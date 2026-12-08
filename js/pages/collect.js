'use strict';
/* =========================================================
   Batch AU — Penagihan & distribusi: tukar faktur & tanda terima, kolektor lapangan,
   rebate volume pelanggan/pemasok, klaim program principal
   ========================================================= */
SYS_ACCOUNTS.push(
  ['a1160', '1-1160', 'Piutang Rebate Pemasok', 'oca', 'rebate_rcv'],
  ['a1165', '1-1165', 'Piutang Klaim Program Principal', 'oca', 'claim_rcv'],
  ['a1445', '1-1445', 'Piutang Selisih Setoran Kolektor', 'oca', 'coll_short'],
  ['a2798', '2-2798', 'Utang Komisi Penagihan', 'ocl', 'coll_comm_pay'],
  ['a2799', '2-2799', 'Utang Rebate Pelanggan', 'ocl', 'rebate_liab'],
  ['a4920', '4-4920', 'Rebate Penjualan', 'income', 'rebate_sales'],
  ['a4930', '4-4930', 'Pendapatan Klaim Program Principal', 'income', 'claim_inc'],
  ['a5110', '5-5110', 'Rebate Pembelian', 'cogs', 'rebate_pur'],
  ['a6760', '6-6760', 'Beban Komisi Penagihan', 'expense', 'coll_comm'],
  ['a6770', '6-6770', 'Beban Klaim Principal Ditolak', 'expense', 'claim_loss'],
);
SALES_TABS.push(['#/invoice-exchange', 'Tukar faktur'], ['#/field-collect', 'Kolektor'], ['#/rebates', 'Rebate']);
EXP_TABS.push(['#/principal-claims', 'Klaim principal']);
const auS = k => sysAcct(k)?.id || '';
const auJournal = (date, memo, lines, extra = {}, alloc = numberAllocator()) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.filter(l => round2(l.debit) || round2(l.credit)).map(l => ({ ...l, debit: round2(l.debit), credit: round2(l.credit) })) });
const auSeq = (coll, prefix) => prefix + String((DB[coll] || []).length + 1).padStart(4, '0');
/* Cetak lembar sederhana lewat iframe tersembunyi */
function printSheet(title, html) {
  const fr = document.createElement('iframe'); fr.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'; document.body.appendChild(fr);
  const d = fr.contentDocument; d.open();
  d.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>body{font:12px system-ui,sans-serif;margin:24px;color:#000}table{border-collapse:collapse;width:100%;margin-top:8px}th,td{border:1px solid #888;padding:4px 6px;text-align:left;vertical-align:top}.num{text-align:right}h2{margin:0 0 2px}.muted{color:#555}.sig{display:flex;justify-content:space-between;margin-top:56px}.sig div{width:28%;text-align:center;border-top:1px solid #000;padding-top:4px}</style></head><body>${html}</body></html>`);
  d.close(); setTimeout(() => { try { fr.contentWindow.print(); } catch (_) { /* abaikan */ } setTimeout(() => fr.remove(), 1500); }, 60);
}
const coHead = () => `<div class="muted">${esc(DB.company.name || '')}${DB.company.address ? ' · ' + esc(DB.company.address) : ''}</div>`;

/* ---------------------------------------------------------
   1. Tukar faktur & tanda terima
   --------------------------------------------------------- */
const DAY_NAMES = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const tfCfg = c => c?.tf && (c.tf.days || []).length ? c.tf : null;
const tfCustomers = () => DB.customers.filter(c => tfCfg(c));
/* Jadwal tukar faktur berikutnya pada atau setelah tanggal `from` */
function tfNext(c, from = todayISO()) {
  const t = tfCfg(c); if (!t) return '';
  for (let i = 0; i < 14; i++) { const d = addDays(from, i); if (t.days.includes(parseISO(d).getDay())) return d; }
  return '';
}
const tfOpenTT = () => new Set(DB.tfReceipts.filter(t => t.status === 'draft').flatMap(t => t.invoiceIds));
/* Faktur terbuka yang belum diserahkan lewat tukar faktur */
const tfPending = custId => { const busy = tfOpenTT(); return DB.invoices.filter(i => i.customerId === custId && !i.tfDate && !busy.has(i.id) && invoiceBalance(i) > 0.004).sort((a, b) => a.date.localeCompare(b.date)); };
const tfTotal = t => round2(sum(t.invoiceIds, id => { const i = getTxn('invoice', id); return i ? salesTotals(i).total : 0; }));
function tfMakeTT(custId, date, invoiceIds) {
  return { id: uid(), number: auSeq('tfReceipts', 'TT-'), customerId: custId, date, invoiceIds, status: 'draft', created: new Date().toISOString() };
}
/* Diterima pelanggan: tanggal tukar faktur dicatat dan jatuh tempo dihitung ulang dari tanggal tersebut */
function tfReceiveOps(tt, { date, by = '', no = '' }) {
  const c = getCustomer(tt.customerId), fromTf = tfCfg(c)?.fromTf !== false, ops = [];
  for (const id of tt.invoiceIds) {
    const i = getTxn('invoice', id); if (!i) continue;
    const terms = num(i.terms ?? c?.terms ?? 30);
    ops.push({ coll: 'invoices', data: { ...i, tfId: tt.id, tfDate: date, ...(fromTf ? { dueDateOrig: i.dueDateOrig || i.dueDate, dueDate: addDays(date, terms) } : {}) } });
  }
  ops.push({ coll: 'tfReceipts', data: { ...tt, status: 'received', recvDate: date, recvBy: by, recvNo: no } });
  return ops;
}
function tfPrint(tt) {
  const c = getCustomer(tt.customerId) || {}, I = tt.invoiceIds.map(id => getTxn('invoice', id)).filter(Boolean);
  printSheet(tt.number, `<h2>TANDA TERIMA FAKTUR</h2>${coHead()}<p>No. ${esc(tt.number)} · Tanggal ${fmtDate(tt.date)}<br>Kepada: <b>${esc(c.name || '')}</b>${c.address ? '<br>' + esc(c.address) : ''}</p>
    <table><thead><tr><th>#</th><th>No. faktur</th><th>Tanggal</th><th>No. PO / referensi</th><th>Kelengkapan</th><th class="num">Jumlah</th></tr></thead><tbody>${I.map((i, n) => `<tr><td>${n + 1}</td><td>${esc(i.number)}</td><td>${fmtDate(i.date)}</td><td>${esc(i.poNumber || i.refNo || '')}</td><td>Faktur, faktur pajak, surat jalan${i.poNumber ? ', PO' : ''}</td><td class="num">${money(salesTotals(i).total)}</td></tr>`).join('')}
    <tr><td colspan="5"><b>Jumlah</b></td><td class="num"><b>${money(tfTotal(tt))}</b></td></tr></tbody></table>
    <p class="muted">Jatuh tempo pembayaran dihitung sejak tanggal tanda terima ini ditandatangani.</p><div class="sig"><div>Diserahkan oleh</div><div>Diterima oleh<br>(nama, tanggal, stempel)</div></div>`);
}
function pageInvoiceExchange(params) {
  const v = params.v || 'sched', w = can('write'), T = todayISO();
  const seg = `<nav class="seg">${[['sched', 'Jadwal & faktur menunggu'], ['tt', 'Tanda terima']].map(([k, l]) => `<a href="#/invoice-exchange?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  const C = tfCustomers(), pend = C.flatMap(c => tfPending(c.id)), draft = DB.tfReceipts.filter(t => t.status === 'draft');
  const head = pageHead('Tukar Faktur', can('admin') || w ? `<button class="btn" data-tf-cfg>Atur jadwal pelanggan</button>` : '', 'Pelanggan modern trade, BUMN, dan korporasi menerima faktur hanya pada hari tertentu. Buat tanda terima, cetak, lalu catat tanggal diterima: jatuh tempo dihitung ulang dari tanggal tukar faktur.') + tabs(SALES_TABS, '#/invoice-exchange') + seg +
    `<div class="kpis row"><div class="kpi"><span>Faktur menunggu tukar</span><b>${pend.length}</b><small>${money(sum(pend, invoiceBalance))}</small></div><div class="kpi"><span>Tanda terima belum kembali</span><b>${draft.length}</b><small>${money(sum(draft, tfTotal))}</small></div><div class="kpi"><span>Pelanggan berjadwal</span><b>${C.length}</b></div></div>`;
  if (v === 'tt') {
    const L = DB.tfReceipts.slice().sort((a, b) => (a.status === 'draft' ? 0 : 1) - (b.status === 'draft' ? 0 : 1) || b.date.localeCompare(a.date));
    return head + dataTable([{ h: 'No.', f: t => `<b>${esc(t.number)}</b>` }, { h: 'Pelanggan', f: t => esc(partyName('customer', t.customerId)) }, { h: 'Jadwal', f: t => fmtDate(t.date) + (t.status === 'draft' && t.date < T ? ' <span class="pill st-overdue">lewat</span>' : '') },
      { h: 'Faktur', cls: 'num', f: t => t.invoiceIds.length }, { h: 'Jumlah', cls: 'num', f: t => money(tfTotal(t)) },
      { h: 'Status', f: t => t.status === 'received' ? `<span class="pill st-paid">Diterima ${fmtDate(t.recvDate)}</span>${t.recvBy ? `<div class="muted small">${esc(t.recvBy)}${t.recvNo ? ' · ' + esc(t.recvNo) : ''}</div>` : ''}` : t.status === 'rejected' ? '<span class="pill st-overdue">Ditolak</span>' : '<span class="pill">Belum diterima</span>' },
      { h: '', f: t => `<button class="btn sm" data-tf-print="${t.id}">Cetak</button>${w && t.status === 'draft' ? ` <button class="btn sm primary" data-tf-recv="${t.id}">Diterima</button> <button class="btn sm" data-tf-rej="${t.id}">Ditolak</button>` : ''}` }], L, { empty: 'Belum ada tanda terima.' });
  }
  return head + dataTable([{ h: 'Pelanggan', f: c => `<b>${esc(c.name)}</b><div class="muted small">${c.tf.days.map(d => DAY_NAMES[d]).join(', ')}${c.tf.fromTf !== false ? ' · jatuh tempo dari tanggal tukar faktur' : ''}${c.tf.note ? ' · ' + esc(c.tf.note) : ''}</div>` },
    { h: 'Jadwal berikutnya', f: c => fmtDate(tfNext(c)) }, { h: 'Faktur menunggu', cls: 'num', f: c => tfPending(c.id).length }, { h: 'Nilai', cls: 'num', f: c => money(sum(tfPending(c.id), invoiceBalance)) },
    { h: '', f: c => w && tfPending(c.id).length ? `<button class="btn sm primary" data-tf-new="${c.id}">Buat tanda terima</button>` : '' }], C, { empty: 'Belum ada pelanggan dengan jadwal tukar faktur. Klik "Atur jadwal pelanggan".' });
}
function openTfCfg() {
  const C = DB.customers.filter(c => c.active !== false);
  const m = openModal({ title: 'Jadwal tukar faktur per pelanggan', size: 'lg', body: `<form data-tfc onsubmit="return false"><table class="table compact"><thead><tr><th>Pelanggan</th>${DAY_NAMES.slice(1, 6).map(d => `<th>${d}</th>`).join('')}<th>Jatuh tempo dari tukar faktur</th><th>Catatan</th></tr></thead><tbody>${C.map(c => { const t = c.tf || {}; return `<tr data-c="${c.id}"><td>${esc(c.name)}</td>${[1, 2, 3, 4, 5].map(d => `<td><input type="checkbox" data-d="${d}" ${(t.days || []).includes(d) ? 'checked' : ''}></td>`).join('')}<td><input type="checkbox" data-from ${t.fromTf !== false ? 'checked' : ''}></td><td><input class="input" data-note value="${esc(t.note || '')}" placeholder="mis. loket AP lt. 2, jam 09–12"></td></tr>`; }).join('')}</tbody></table></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => {
    const ops = [];
    for (const tr of $$('tr[data-c]', m.el)) {
      const c = getCustomer(tr.dataset.c), days = $$('[data-d]', tr).filter(x => x.checked).map(x => +x.dataset.d), tf = days.length ? { days, fromTf: $('[data-from]', tr).checked, note: $('[data-note]', tr).value.trim() } : null;
      if (JSON.stringify(c.tf || null) !== JSON.stringify(tf)) ops.push({ coll: 'customers', data: { ...c, tf } });
    }
    if (!ops.length) return m.close();
    try { await commitBatch(ops, 'Jadwal tukar faktur'); m.close(); toast('Jadwal disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openTfNew(custId) {
  const c = getCustomer(custId), P = tfPending(custId);
  const m = openModal({ title: 'Tanda terima · ' + c.name, size: 'lg', body: `<form data-tfn onsubmit="return false">${field('Tanggal tukar faktur', `<input class="input" type="date" name="date" value="${tfNext(c) || todayISO()}">`)}
    <table class="table compact"><thead><tr><th></th><th>Faktur</th><th>Tanggal</th><th>Jatuh tempo kini</th><th class="num">Sisa</th></tr></thead><tbody>${P.map(i => `<tr><td><input type="checkbox" data-i="${i.id}" checked></td><td>${esc(i.number)}</td><td>${fmtDate(i.date)}</td><td>${fmtDate(i.dueDate)}</td><td class="num">${money(invoiceBalance(i))}</td></tr>`).join('')}</tbody></table></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Buat &amp; cetak</button>' });
  const f = $('[data-tfn]', m.el);
  $('[data-ok]', m.el).onclick = async () => {
    const ids = $$('[data-i]', f).filter(x => x.checked).map(x => x.dataset.i); if (!ids.length) return toast('Pilih faktur', 'err');
    const tt = tfMakeTT(custId, f.date.value, ids);
    try { await commitBatch([{ coll: 'tfReceipts', data: tt }], 'Tanda terima'); m.close(); toast('Tanda terima ' + tt.number + ' dibuat'); tfPrint(tt); location.hash = '#/invoice-exchange?v=tt'; } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openTfRecv(id) {
  const tt = byId('tfReceipts', id);
  const m = openModal({ title: 'Diterima pelanggan · ' + tt.number, body: `<form data-tfr onsubmit="return false"><div class="grid g3">${field('Tanggal diterima', `<input class="input" type="date" name="date" value="${tt.date}">`)}${field('Diterima oleh', `<input class="input" name="by">`)}${field('No. tanda terima pelanggan', `<input class="input" name="no">`)}</div>
    <p class="muted small">${tfCfg(getCustomer(tt.customerId))?.fromTf !== false ? 'Jatuh tempo setiap faktur akan dihitung ulang: tanggal diterima + termin faktur.' : 'Jatuh tempo faktur tidak diubah.'}</p></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-tfr]', m.el);
  $('[data-ok]', m.el).onclick = async () => {
    if (!f.date.value) return toast('Isi tanggal', 'err');
    try { await commitBatch(tfReceiveOps(tt, { date: f.date.value, by: f.by.value.trim(), no: f.no.value.trim() }), 'Tukar faktur'); m.close(); toast('Tukar faktur dicatat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

/* ---------------------------------------------------------
   2. Kolektor lapangan (daftar tagih)
   --------------------------------------------------------- */
const CR_RESULT = { paid: 'Lunas', partial: 'Bayar sebagian', promise: 'Janji bayar', none: 'Tidak bertemu / ditolak' };
const CR_METHOD = ['Tunai', 'Transfer Bank', 'Cek / Giro'];
const collectCfg = () => ({ commPct: 1, ...(DB.company.collectCfg || {}) });
const crBusy = () => new Set(DB.collectRuns.filter(r => r.status === 'open').flatMap(r => r.items.map(i => i.invoiceId)));
function collectCalc(r) {
  const it = r.items || [], by = m => round2(sum(it.filter(i => (i.method || 'Tunai') === m), i => num(i.got)));
  const exp = round2(sum(it, i => num(i.due))), got = round2(sum(it, i => num(i.got))), cash = by('Tunai');
  return { exp, got, cash, transfer: by('Transfer Bank'), giro: by('Cek / Giro'), rate: exp ? got / exp * 100 : 0, short: r.status === 'closed' ? round2(cash - num(r.cashIn)) : 0, visits: it.length, hit: it.filter(i => num(i.got) > 0).length };
}
/* Tutup daftar tagih: pembayaran per faktur (tunai/transfer ke rekening, giro lewat Giro Diterima), selisih setoran tunai ke piutang kolektor */
function collectCloseOps(r, { date, depositAcct, bankAcct, cashIn, items }, alloc = numberAllocator()) {
  const ops = [], now = new Date().toISOString(), run = { ...r, items };
  for (const x of items) {
    const g = round2(num(x.got)); if (!(g > 0)) continue;
    const inv = getTxn('invoice', x.invoiceId), m = x.method || 'Tunai', pay = { id: uid(), number: alloc('payment'), date, customerId: inv.customerId, amount: g, method: m, currency: HOME_CUR, fxRate: 1, applied: [{ docId: inv.id, amount: Math.min(g, invoiceBalance(inv)) }], memo: `${r.number} · kolektor ${byId('employees', r.collectorId)?.name || ''}`, collectRunId: r.id, created: now };
    if (m === 'Cek / Giro') {
      const gi = { id: uid(), kind: 'giro_in', partyId: inv.customerId, number: x.giroNo || '', bankName: x.giroBank || '', date, dueDate: x.giroDue || date, amount: g, bankAcct: bankAcct || depositAcct, status: 'held', docs: [inv.number], payId: pay.id, created: now };
      Object.assign(pay, { depositAcct: auS('giro_in'), refNo: gi.number, giroId: gi.id }); ops.push({ coll: 'instruments', data: gi });
    } else pay.depositAcct = m === 'Tunai' ? depositAcct : (bankAcct || depositAcct);
    ops.push({ coll: 'payments', data: pay });
  }
  const c = collectCalc({ ...run, status: 'closed', cashIn }), short = c.short;
  let jid = '';
  if (Math.abs(short) >= 1) { const j = auJournal(date, `${short > 0 ? 'Kurang' : 'Lebih'} setor kolektor · ${r.number}`, short > 0 ? [{ acct: auS('coll_short'), debit: short, credit: 0, desc: byId('employees', r.collectorId)?.name || '' }, { acct: depositAcct, debit: 0, credit: short }] : [{ acct: depositAcct, debit: -short, credit: 0 }, { acct: auS('coll_short'), debit: 0, credit: -short, desc: byId('employees', r.collectorId)?.name || '' }], { collectRunId: r.id }, alloc); ops.push({ coll: 'journals', data: j }); jid = j.id; }
  ops.push({ coll: 'collectRuns', data: { ...run, status: 'closed', closeDate: date, depositAcct, cashIn: round2(num(cashIn)), shortJournalId: jid } });
  return ops;
}
function collectPerf(from, to) {
  const out = {}, pct = collectCfg().commPct;
  for (const r of DB.collectRuns.filter(r => r.status === 'closed' && r.closeDate >= from && r.closeDate <= to)) {
    const c = collectCalc(r), o = out[r.collectorId] || (out[r.collectorId] = { collectorId: r.collectorId, runs: 0, visits: 0, hit: 0, exp: 0, got: 0, short: 0, comm: 0 });
    o.runs++; o.visits += c.visits; o.hit += c.hit; o.exp = round2(o.exp + c.exp); o.got = round2(o.got + c.got); o.short = round2(o.short + c.short); o.comm += Math.round(c.got * num(r.commPct ?? pct) / 100);
  }
  return Object.values(out).map(o => ({ ...o, rate: o.exp ? o.got / o.exp * 100 : 0 })).sort((a, b) => b.got - a.got);
}
function collectCommJournal(period, alloc = numberAllocator()) {
  const s = period + '-01', e = monthEnd(s), P = collectPerf(s, e), tot = sum(P, p => p.comm);
  if (!tot) return null;
  return auJournal(e, `Komisi penagihan ${periodName(period)}`, [...P.filter(p => p.comm).map(p => ({ acct: auS('coll_comm'), debit: p.comm, credit: 0, desc: byId('employees', p.collectorId)?.name || '' })), { acct: auS('coll_comm_pay'), debit: 0, credit: tot }], { collCommPeriod: period }, alloc);
}
function crPrint(r) {
  const emp = byId('employees', r.collectorId) || {};
  printSheet(r.number, `<h2>DAFTAR TAGIH</h2>${coHead()}<p>No. ${esc(r.number)} · ${fmtDate(r.date)} · Kolektor: <b>${esc(emp.name || '')}</b></p>
    <table><thead><tr><th>#</th><th>Pelanggan / alamat</th><th>Faktur</th><th>Jatuh tempo</th><th class="num">Ditagih</th><th>Dibayar</th><th>Tunai/TF/Giro</th><th>Paraf pelanggan</th></tr></thead><tbody>${r.items.map((x, n) => { const i = getTxn('invoice', x.invoiceId) || {}, c = getCustomer(i.customerId) || {}; return `<tr><td>${n + 1}</td><td><b>${esc(c.name || '')}</b><br><span class="muted">${esc(c.address || '')}${c.phone ? ' · ' + esc(c.phone) : ''}</span></td><td>${esc(i.number || '')}${i.tfDate ? '<br><span class="muted">TT ' + fmtDate(i.tfDate) + '</span>' : ''}</td><td>${fmtDate(i.dueDate)}</td><td class="num">${money(x.due)}</td><td></td><td></td><td></td></tr>`; }).join('')}
    <tr><td colspan="4"><b>Jumlah</b></td><td class="num"><b>${money(collectCalc(r).exp)}</b></td><td colspan="3"></td></tr></tbody></table><div class="sig"><div>Kolektor</div><div>Kasir (setoran)</div><div>Disetujui</div></div>`);
}
function pageFieldCollect(params) {
  const v = params.v || 'runs', w = can('write'), P = params.p || todayISO().slice(0, 7);
  const seg = `<nav class="seg">${[['runs', 'Daftar tagih'], ['perf', 'Kinerja kolektor']].map(([k, l]) => `<a href="#/field-collect?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  const open = DB.collectRuns.filter(r => r.status === 'open');
  const head = pageHead('Kolektor Lapangan', w ? `<button class="btn primary" data-fc-new>${icon('plus', 16)} Daftar tagih baru</button>` : '', 'Susun daftar tagih per kolektor dari faktur jatuh tempo, cetak untuk dibawa ke lapangan, lalu catat hasil kunjungan: pembayaran tunai, transfer, atau giro langsung melunasi faktur, dan selisih setoran tercatat sebagai piutang kolektor.') + tabs(SALES_TABS, '#/field-collect') + seg;
  if (v === 'perf') {
    const s = P + '-01', e = monthEnd(s), L = collectPerf(s, e), posted = DB.journals.some(j => j.collCommPeriod === P);
    return head + `<div class="filters"><label>Bulan <input class="input" type="month" value="${P}" data-fc-period></label>${w && L.some(x => x.comm) ? (posted ? `<span class="pill st-paid">Komisi ${periodName(P)} sudah dibukukan</span>` : `<button class="btn" data-fc-comm="${P}">Bukukan komisi ${periodName(P)}</button>`) : ''}</div>` +
      dataTable([{ h: 'Kolektor', f: x => esc(byId('employees', x.collectorId)?.name || '—') }, { h: 'Daftar tagih', cls: 'num', f: x => x.runs }, { h: 'Kunjungan', cls: 'num', f: x => `${x.hit}/${x.visits}` },
        { h: 'Ditagih', cls: 'num', f: x => money(x.exp) }, { h: 'Tertagih', cls: 'num', f: x => money(x.got) }, { h: 'Rasio', cls: 'num', f: x => x.rate.toFixed(1) + '%' }, { h: 'Selisih setoran', cls: 'num', f: x => x.short ? `<span class="${x.short > 0 ? 'neg' : ''}">${money(x.short)}</span>` : '—' }, { h: 'Komisi', cls: 'num', f: x => money(x.comm) }], L, { empty: 'Belum ada daftar tagih yang ditutup pada bulan ini.' }) +
      `<p class="muted small">Komisi ${collectCfg().commPct}% dari jumlah tertagih (dapat diubah per daftar tagih). Saldo Piutang Selisih Setoran Kolektor: ${money(round2(sum(ledger().filter(x => x.acct === auS('coll_short')), x => x.dr - x.cr)))}.</p>`;
  }
  const L = DB.collectRuns.slice().sort((a, b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1) || b.date.localeCompare(a.date));
  return head + `<div class="kpis row"><div class="kpi"><span>Daftar tagih terbuka</span><b>${open.length}</b><small>${money(sum(open, r => collectCalc(r).exp))}</small></div><div class="kpi"><span>Piutang jatuh tempo belum dijadwalkan</span><b>${money(sum(DB.invoices.filter(i => invoiceBalance(i) > 0.004 && (i.dueDate || i.date) <= todayISO() && !crBusy().has(i.id)), invoiceBalance))}</b></div></div>` +
    dataTable([{ h: 'No.', f: r => `<b>${esc(r.number)}</b>` }, { h: 'Tanggal', f: r => fmtDate(r.date) }, { h: 'Kolektor', f: r => esc(byId('employees', r.collectorId)?.name || '—') }, { h: 'Faktur', cls: 'num', f: r => r.items.length },
      { h: 'Ditagih', cls: 'num', f: r => money(collectCalc(r).exp) }, { h: 'Tertagih', cls: 'num', f: r => r.status === 'closed' ? `${money(collectCalc(r).got)} <span class="muted small">(${collectCalc(r).rate.toFixed(0)}%)</span>` : '—' },
      { h: 'Selisih setoran', cls: 'num', f: r => { const s = collectCalc(r).short; return r.status === 'closed' && s ? `<span class="${s > 0 ? 'neg' : ''}">${money(s)}</span>` : '—'; } },
      { h: '', f: r => `<button class="btn sm" data-fc-print="${r.id}">Cetak</button>${w && r.status === 'open' ? ` <button class="btn sm primary" data-fc-close="${r.id}">Catat hasil</button>` : r.status === 'closed' ? ' <span class="pill st-paid">Ditutup</span>' : ''}` }], L, { empty: 'Belum ada daftar tagih.' });
}
function openCollectNew() {
  const E = DB.employees.filter(e => e.active !== false), busy = crBusy(), T = todayISO();
  const I = DB.invoices.filter(i => invoiceBalance(i) > 0.004 && !busy.has(i.id) && curOf(i) === HOME_CUR).sort((a, b) => (a.dueDate || a.date).localeCompare(b.dueDate || b.date));
  const m = openModal({ title: 'Daftar tagih baru', size: 'lg', body: `<form data-crn onsubmit="return false"><div class="grid g3">${field('Kolektor *', `<select class="input" name="collectorId">${options(E, '', { blank: '— Pilih —' })}</select>`)}${field('Tanggal', `<input class="input" type="date" name="date" value="${T}">`)}${field('Komisi (%)', `<input class="input num" type="number" step="any" name="commPct" value="${collectCfg().commPct}">`)}</div>
    <div class="filters"><input class="input" data-crq placeholder="Cari pelanggan / alamat"><label class="check"><input type="checkbox" data-crdue checked> Hanya jatuh tempo s.d. tanggal tagih</label></div>
    <table class="table compact"><thead><tr><th></th><th>Pelanggan</th><th>Faktur</th><th>Jatuh tempo</th><th class="num">Sisa</th></tr></thead><tbody>${I.map(i => { const c = getCustomer(i.customerId) || {}; return `<tr data-row data-due="${i.dueDate || i.date}" data-q="${esc((c.name + ' ' + (c.address || '')).toLowerCase())}"><td><input type="checkbox" data-i="${i.id}"></td><td>${esc(c.name || '')}<div class="muted small">${esc(c.address || '')}</div></td><td>${esc(i.number)}${i.tfDate ? ' <span class="muted small">TT</span>' : ''}</td><td>${fmtDate(i.dueDate)}${(i.dueDate || i.date) < T ? ' <span class="pill st-overdue">lewat</span>' : ''}</td><td class="num">${money(invoiceBalance(i))}</td></tr>`; }).join('') || '<tr><td colspan="5" class="muted">Tidak ada faktur terbuka.</td></tr>'}</tbody></table><p class="small" data-crs></p></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan &amp; cetak</button>' });
  const f = $('[data-crn]', m.el);
  const flt = () => { const q = $('[data-crq]', f).value.trim().toLowerCase(), d = $('[data-crdue]', f).checked; for (const tr of $$('tr[data-row]', f)) tr.hidden = (q && !tr.dataset.q.includes(q)) || (d && tr.dataset.due > f.date.value); };
  const sm = () => { const ids = $$('[data-i]', f).filter(x => x.checked).map(x => x.dataset.i); $('[data-crs]', f).textContent = `${ids.length} faktur · ${money(sum(ids, id => invoiceBalance(getTxn('invoice', id))))}`; };
  f.addEventListener('input', () => { flt(); sm(); }); flt(); sm();
  $('[data-ok]', m.el).onclick = async () => {
    const ids = $$('[data-i]', f).filter(x => x.checked).map(x => x.dataset.i);
    if (!f.collectorId.value) return toast('Pilih kolektor', 'err'); if (!ids.length) return toast('Pilih faktur', 'err');
    const r = { id: uid(), number: auSeq('collectRuns', 'DT-'), date: f.date.value, collectorId: f.collectorId.value, commPct: num(f.commPct.value), status: 'open', items: ids.map(id => ({ invoiceId: id, due: invoiceBalance(getTxn('invoice', id)) })), created: new Date().toISOString() };
    try { await commitBatch([{ coll: 'collectRuns', data: r }], 'Daftar tagih'); m.close(); toast('Daftar tagih ' + r.number + ' dibuat'); crPrint(r); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openCollectClose(id) {
  const r = byId('collectRuns', id);
  const row = (x, n) => { const i = getTxn('invoice', x.invoiceId) || {}; return `<tr data-n="${n}"><td>${esc(partyName('customer', i.customerId))}<div class="muted small">${esc(i.number || '')} · ${money(x.due)}</div></td>
    <td><select class="input" name="result">${Object.entries(CR_RESULT).map(([k, l]) => `<option value="${k}" ${(x.result || 'paid') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></td><td><input class="input num" type="number" name="got" value="${x.got ?? x.due}" style="width:120px"></td>
    <td><select class="input" name="method">${CR_METHOD.map(k => `<option ${(x.method || 'Tunai') === k ? 'selected' : ''}>${k}</option>`).join('')}</select></td><td><input class="input" name="giroNo" placeholder="No. giro" value="${esc(x.giroNo || '')}" style="width:100px"><input class="input" type="date" name="giroDue" value="${x.giroDue || ''}"></td><td><input class="input" name="note" placeholder="Catatan / tgl janji" value="${esc(x.note || '')}"></td></tr>`; };
  const m = openModal({ title: 'Hasil penagihan · ' + r.number, size: 'xl', body: `<form data-crc onsubmit="return false"><table class="table compact"><thead><tr><th>Pelanggan / faktur</th><th>Hasil</th><th>Dibayar</th><th>Metode</th><th>Giro</th><th>Catatan</th></tr></thead><tbody>${r.items.map(row).join('')}</tbody></table>
    <div class="grid g3">${field('Tanggal setor', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Kas disetor ke', acctSel('depositAcct', firstBank(), a => a.type === 'bank'))}${field('Transfer pelanggan masuk ke', acctSel('bankAcct', firstBank(), a => a.type === 'bank'))}${field('Uang tunai disetor kolektor', `<input class="input num" type="number" name="cashIn">`)}</div><p class="small" data-crcs></p></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Tutup daftar tagih</button>' });
  const f = $('[data-crc]', m.el);
  const items = () => $$('tr[data-n]', f).map(tr => { const x = r.items[+tr.dataset.n], q = n => $(`[name=${n}]`, tr).value; const res = q('result'); return { ...x, result: res, got: ['promise', 'none'].includes(res) ? 0 : round2(num(q('got'))), method: q('method'), giroNo: q('giroNo').trim(), giroDue: q('giroDue'), note: q('note').trim() }; });
  let touched = false;
  const sm = () => { const c = collectCalc({ items: items() }); if (!touched) f.cashIn.value = c.cash; $('[data-crcs]', f).innerHTML = `Tertagih ${money(c.got)} dari ${money(c.exp)} (${c.rate.toFixed(0)}%) · tunai ${money(c.cash)} · transfer ${money(c.transfer)} · giro ${money(c.giro)}${round2(c.cash - num(f.cashIn.value)) ? ` · <b class="neg">selisih setoran ${money(round2(c.cash - num(f.cashIn.value)))}</b>` : ''}`; };
  f.addEventListener('input', e => { if (e.target.name === 'cashIn') touched = true; sm(); }); f.addEventListener('change', sm); sm();
  $('[data-ok]', m.el).onclick = async () => {
    const X = items();
    for (const x of X) { if (x.got > x.due + 0.004) return toast('Pembayaran melebihi sisa faktur', 'err'); if (x.got > 0 && x.method === 'Cek / Giro' && !x.giroNo) return toast('Isi nomor giro', 'err'); }
    if (!await closeGuard([f.date.value])) return;
    try { await commitBatch(collectCloseOps(r, { date: f.date.value, depositAcct: f.depositAcct.value, bankAcct: f.bankAcct.value, cashIn: num(f.cashIn.value), items: X }), 'Hasil penagihan'); m.close(); toast('Daftar tagih ditutup'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

/* ---------------------------------------------------------
   3. Rebate volume (pelanggan & pemasok)
   --------------------------------------------------------- */
const RB_SIDE = { customer: 'Rebate ke pelanggan', vendor: 'Rebate dari pemasok' };
const rbTiers = p => (p.tiers || []).filter(t => num(t.pct) > 0).sort((a, b) => num(a.min) - num(b.min));
/* Volume (kuantitas & nilai DPP dalam Rupiah) dalam periode program s.d. tanggal `to` */
function rebateVolume(p, to = p.to) {
  const end = to < p.to ? to : p.to, inP = d => d.date >= p.from && d.date <= end && !d.rebateId, okItem = l => !(p.itemIds || []).length || p.itemIds.includes(l.itemId);
  const take = (docs, sign, discOf) => { let q = 0, v = 0; for (const d of docs.filter(inP)) { const r = fx(d), disc = discOf(d); for (const l of (d.lines || []).filter(okItem)) { q += sign * num(l.qty ?? 1); v += sign * lineAmount(l) * (1 - disc / 100) * r; } } return [q, v]; };
  const parts = p.side === 'vendor' ? [take(DB.bills.filter(b => b.vendorId === p.partyId), 1, () => 0), take(DB.vendorCredits.filter(b => b.vendorId === p.partyId), -1, () => 0)]
    : [take(DB.invoices.filter(i => i.customerId === p.partyId), 1, d => num(d.discountPct)), take(DB.salesReceipts.filter(i => i.customerId === p.partyId), 1, d => num(d.discountPct)), take(DB.creditMemos.filter(i => i.customerId === p.partyId), -1, d => num(d.discountPct))];
  return { qty: round2(sum(parts, x => x[0])), value: round2(sum(parts, x => x[1])) };
}
function rebateEarned(p, to = p.to) {
  const vol = rebateVolume(p, to), meas = p.basis === 'qty' ? vol.qty : vol.value, T = rbTiers(p);
  let tier = null; for (const t of T) if (meas >= num(t.min)) tier = t;
  const next = T.find(t => num(t.min) > meas);
  return { ...vol, meas, pct: tier ? num(tier.pct) : 0, amount: tier ? Math.round(vol.value * num(tier.pct) / 100) : 0, next: next ? { min: num(next.min), pct: num(next.pct), gap: round2(num(next.min) - meas) } : null };
}
const rbAcct = p => p.side === 'vendor' ? auS('rebate_rcv') : auS('rebate_liab');
function rebateAccrued(p, upto = '9999-12-31') {
  const a = rbAcct(p), s = p.side === 'vendor' ? 1 : -1;
  return round2(sum(DB.journals.filter(j => j.rebateId === p.id && j.date <= upto), j => sum(j.lines.filter(l => l.acct === a), l => s * (num(l.debit) - num(l.credit)))));
}
/* Cadangan bulanan: rebate yang sudah terhutang/terpiutang s.d. akhir bulan dikurangi cadangan sebelumnya */
function rebateAccrualJournal(p, period, alloc = numberAllocator()) {
  let e = monthEnd(period + '-01'); if (e > p.to) e = p.to; if (e < p.from) return null;
  const diff = round2(rebateEarned(p, e).amount - rebateAccrued(p, e)); if (Math.abs(diff) < 1) return null;
  const pos = diff > 0, d = Math.abs(diff), [dr, cr] = p.side === 'vendor' ? [auS('rebate_rcv'), auS('rebate_pur')] : [auS('rebate_sales'), auS('rebate_liab')];
  return auJournal(e, `Cadangan rebate ${p.name} · ${periodName(period)}`, [{ acct: pos ? dr : cr, debit: d, credit: 0 }, { acct: pos ? cr : dr, debit: 0, credit: d }], { rebateId: p.id, rebatePeriod: period }, alloc);
}
/* Penyelesaian akhir periode: nota kredit (pelanggan) / kredit pemasok sebesar rebate final, menghapus cadangan dan selisihnya */
function rebateSettleOps(p, { date }, alloc = numberAllocator()) {
  const fin = rebateEarned(p).amount, acc = rebateAccrued(p), diff = round2(fin - acc), now = new Date().toISOString();
  if (!(fin > 0) && !(acc > 0)) return null;
  let doc;
  if (p.side === 'vendor') doc = { coll: 'vendorCredits', data: { id: uid(), number: alloc('vendorCredit'), date, vendorId: p.partyId, taxRate: 0, discountPct: 0, currency: HOME_CUR, fxRate: 1, memo: `Rebate ${p.name} (${fmtDate(p.from)}–${fmtDate(p.to)})`, rebateId: p.id, applied: [], created: now,
    lines: [{ itemId: '', acct: auS('rebate_rcv'), desc: 'Rebate dicadangkan', qty: 1, rate: acc, taxable: false }, { itemId: '', acct: auS('rebate_pur'), desc: 'Penyesuaian rebate final', qty: 1, rate: diff, taxable: false }].filter(l => round2(l.rate)) } };
  else { const c = getCustomer(p.partyId) || {}; doc = { coll: 'creditMemos', data: { id: uid(), number: alloc('creditMemo'), date, customerId: p.partyId, email: c.email || '', billAddr: c.address || '', taxRate: 0, discountPct: 0, currency: HOME_CUR, fxRate: 1, memo: `Rebate ${p.name} (${fmtDate(p.from)}–${fmtDate(p.to)})`, rebateId: p.id, applied: [], created: now,
    lines: [{ itemId: '', incAcct: auS('rebate_liab'), desc: 'Rebate dicadangkan', qty: 1, rate: acc, taxable: false }, { itemId: '', incAcct: auS('rebate_sales'), desc: 'Penyesuaian rebate final', qty: 1, rate: diff, taxable: false }].filter(l => round2(l.rate)) } }; }
  return [doc, { coll: 'rebatePrograms', data: { ...p, status: 'settled', settleDate: date, settleDocId: doc.data.id, finalAmount: fin } }];
}
function pageRebates() {
  const w = can('write'), P = DB.rebatePrograms.slice().sort((a, b) => (a.status === 'settled') - (b.status === 'settled') || b.to.localeCompare(a.to)), T = todayISO(), per = T.slice(0, 7);
  const act = P.filter(p => p.status !== 'settled');
  const head = pageHead('Rebate Volume', w ? `<button class="btn primary" data-rb>${icon('plus', 16)} Program baru</button>` : '', 'Rebate bertingkat berdasarkan target kuantitas atau nilai: dicadangkan setiap bulan sesuai pencapaian (PSAK 72 imbalan variabel), lalu diselesaikan di akhir periode dengan nota kredit ke pelanggan atau kredit dari pemasok.') + tabs(SALES_TABS, '#/rebates') +
    `<div class="kpis row"><div class="kpi"><span>Utang rebate pelanggan</span><b>${money(sum(act.filter(p => p.side !== 'vendor'), p => rebateAccrued(p)))}</b></div><div class="kpi"><span>Piutang rebate pemasok</span><b>${money(sum(act.filter(p => p.side === 'vendor'), p => rebateAccrued(p)))}</b></div><div class="kpi"><span>Program aktif</span><b>${act.length}</b></div></div>`;
  return head + dataTable([{ h: 'Program', f: p => `<a href="#" data-rb="${p.id}"><b>${esc(p.name)}</b></a><div class="muted small">${RB_SIDE[p.side]} · ${esc(partyName(p.side === 'vendor' ? 'vendor' : 'customer', p.partyId))} · ${fmtDate(p.from)}–${fmtDate(p.to)}</div>` },
    { h: 'Pencapaian', f: p => { const e = rebateEarned(p, T), T2 = rbTiers(p), top = num(T2[T2.length - 1]?.min) || 1; return `${p.basis === 'qty' ? _nf.format(e.meas) + ' unit' : money(e.meas)} · tier ${e.pct}%<div class="ag-bar"><i style="width:${Math.min(100, e.meas / top * 100)}%"></i></div>${e.next ? `<div class="muted small">kurang ${p.basis === 'qty' ? _nf.format(e.next.gap) + ' unit' : money(e.next.gap)} untuk tier ${e.next.pct}%</div>` : ''}`; } },
    { h: 'Rebate s.d. hari ini', cls: 'num', f: p => money(p.status === 'settled' ? p.finalAmount : rebateEarned(p, T).amount) }, { h: 'Dicadangkan', cls: 'num', f: p => money(rebateAccrued(p)) },
    { h: '', f: p => p.status === 'settled' ? `<span class="pill st-paid">Selesai ${fmtDate(p.settleDate)}</span>` : w ? `<button class="btn sm" data-rb-acc="${p.id}|${per < p.to.slice(0, 7) ? per : p.to.slice(0, 7)}">Cadangkan ${periodName(per < p.to.slice(0, 7) ? per : p.to.slice(0, 7))}</button>${T >= p.to ? ` <button class="btn sm primary" data-rb-settle="${p.id}">Selesaikan</button>` : ''}` : '' }], P, { empty: 'Belum ada program rebate.' }) +
    '<p class="muted small">Rebate dihitung dari DPP faktur/tagihan dalam periode program (dikurangi retur). Rebate yang diberikan setelah faktur terbit tidak mengurangi PPN kecuali dibuatkan nota retur/pembatalan; nota kredit rebate dibuat tanpa PPN.</p>';
}
function openRebate(id) {
  const p = id ? structuredClone(byId('rebatePrograms', id)) : { name: '', side: 'customer', partyId: '', from: todayISO().slice(0, 4) + '-01-01', to: todayISO().slice(0, 4) + '-12-31', basis: 'value', itemIds: [], tiers: [{ min: 0, pct: 0 }, { min: 0, pct: 0 }, { min: 0, pct: 0 }], status: 'active' };
  while (p.tiers.length < 4) p.tiers.push({ min: 0, pct: 0 });
  const parties = s => s === 'vendor' ? DB.vendors : DB.customers;
  const m = openModal({ title: id ? p.name : 'Program rebate baru', size: 'lg', body: `<form data-rbf onsubmit="return false"><div class="grid g3">${field('Nama program *', `<input class="input" name="name" value="${esc(p.name)}" placeholder="Target tahunan 2026">`)}${field('Jenis', `<select class="input" name="side">${Object.entries(RB_SIDE).map(([k, l]) => `<option value="${k}" ${p.side === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}${field('Pelanggan / pemasok *', `<select class="input" name="partyId">${options(parties(p.side), p.partyId, { blank: '— Pilih —' })}</select>`)}
    ${field('Mulai', `<input class="input" type="date" name="from" value="${p.from}">`)}${field('Sampai', `<input class="input" type="date" name="to" value="${p.to}">`)}${field('Target berdasarkan', `<select class="input" name="basis"><option value="value" ${p.basis === 'value' ? 'selected' : ''}>Nilai (DPP)</option><option value="qty" ${p.basis === 'qty' ? 'selected' : ''}>Kuantitas</option></select>`)}</div>
    ${field('Produk (kosongkan = semua)', `<select class="input" name="itemIds" multiple size="4">${DB.items.map(i => `<option value="${i.id}" ${(p.itemIds || []).includes(i.id) ? 'selected' : ''}>${esc(i.name)}</option>`).join('')}</select>`)}
    <h4>Tier (berlaku retroaktif atas seluruh volume)</h4><table class="table compact"><thead><tr><th>Mulai dari (nilai/kuantitas)</th><th>Rebate % dari nilai</th></tr></thead><tbody>${p.tiers.map((t, n) => `<tr><td><input class="input num" type="number" name="min${n}" value="${num(t.min) || ''}"></td><td><input class="input num" type="number" step="any" name="pct${n}" value="${num(t.pct) || ''}"></td></tr>`).join('')}</tbody></table></form>`,
    footer: `${id && can('write') && !DB.journals.some(j => j.rebateId === id) ? '<button class="btn danger" data-del>Hapus</button>' : ''}<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>` });
  const f = $('[data-rbf]', m.el);
  f.side.onchange = () => { f.partyId.innerHTML = options(parties(f.side.value), '', { blank: '— Pilih —' }); };
  $('[data-del]', m.el)?.addEventListener('click', async () => { if (!confirm('Hapus program ini?')) return; try { await commitBatch([{ coll: 'rebatePrograms', id, delete: true }], 'Hapus rebate'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } });
  $('[data-ok]', m.el).onclick = async () => {
    const x = { ...p, id: id || uid(), number: p.number || auSeq('rebatePrograms', 'RB-'), name: f.name.value.trim(), side: f.side.value, partyId: f.partyId.value, from: f.from.value, to: f.to.value, basis: f.basis.value, itemIds: [...f.itemIds.selectedOptions].map(o => o.value), tiers: p.tiers.map((_, n) => ({ min: num(f['min' + n].value), pct: num(f['pct' + n].value) })).filter(t => t.pct > 0) };
    if (!x.name || !x.partyId) return toast('Isi nama dan pihak', 'err'); if (!x.tiers.length) return toast('Isi minimal satu tier', 'err'); if (x.to < x.from) return toast('Periode tidak valid', 'err');
    try { await commitBatch([{ coll: 'rebatePrograms', data: x }], 'Program rebate'); m.close(); toast('Disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

/* ---------------------------------------------------------
   4. Klaim program principal
   --------------------------------------------------------- */
const PC_ST = { draft: 'Draf', submitted: 'Diajukan', paid: 'Dibayar', rejected: 'Ditolak' };
const PC_KIND = { pct: '% dari nilai jual', unit: 'Rp per unit terjual', fixed: 'Nilai tetap (display, listing, event)' };
function claimCalc(c) {
  if (c.kind === 'fixed') return { qty: 0, value: 0, amount: round2(num(c.value)) };
  const ok = l => (c.itemIds || []).includes(l.itemId); let qty = 0, value = 0;
  for (const d of [...DB.invoices, ...DB.salesReceipts].filter(d => d.date >= c.from && d.date <= c.to)) { const r = fx(d), disc = num(d.discountPct); for (const l of (d.lines || []).filter(ok)) { qty += num(l.qty); value += lineAmount(l) * (1 - disc / 100) * r; } }
  for (const d of DB.creditMemos.filter(d => d.date >= c.from && d.date <= c.to && !d.rebateId)) for (const l of (d.lines || []).filter(ok)) { qty -= num(l.qty); value -= lineAmount(l) * fx(d); }
  qty = round2(qty); value = round2(value);
  return { qty, value, amount: Math.round(c.kind === 'unit' ? qty * num(c.value) : value * num(c.value) / 100) };
}
const pcOpen = c => c.status === 'submitted' ? round2(num(c.amount) - num(c.paid)) : 0;
function claimSubmitOps(c, date, alloc = numberAllocator()) {
  const j = auJournal(date, `Klaim principal ${c.number} · ${c.program}`, [{ acct: auS('claim_rcv'), debit: c.amount, credit: 0, desc: partyName('vendor', c.vendorId) }, { acct: auS('claim_inc'), debit: 0, credit: c.amount }], { claimId: c.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'principalClaims', data: { ...c, status: 'submitted', submitDate: date, journalId: j.id } }];
}
/* Pencairan: tunai/transfer (setoran) atau potong tagihan principal (kredit pemasok); sisa yang ditolak dibebankan */
function claimSettleOps(c, { date, mode, amount, depositAcct, closeRest = true }, alloc = numberAllocator()) {
  const amt = round2(num(amount)), ops = [], now = new Date().toISOString();
  if (amt > 0) {
    if (mode === 'offset') ops.push({ coll: 'vendorCredits', data: { id: uid(), number: alloc('vendorCredit'), date, vendorId: c.vendorId, taxRate: 0, discountPct: 0, currency: HOME_CUR, fxRate: 1, memo: `Pencairan klaim ${c.number} · ${c.program}`, claimId: c.id, applied: [], created: now, lines: [{ itemId: '', acct: auS('claim_rcv'), desc: c.program, qty: 1, rate: amt, taxable: false }] } });
    else ops.push({ coll: 'deposits', data: { id: uid(), number: alloc('deposit'), date, depositAcct, payeeId: c.vendorId, currency: HOME_CUR, fxRate: 1, memo: `Pencairan klaim ${c.number} · ${c.program}`, claimId: c.id, created: now, lines: [{ acct: auS('claim_rcv'), amount: amt, desc: c.program }] } });
  }
  const paid = round2(num(c.paid) + amt), rest = round2(num(c.amount) - paid);
  if (closeRest && rest >= 1) ops.push({ coll: 'journals', data: auJournal(date, `Klaim ${c.number} tidak disetujui principal`, [{ acct: auS('claim_loss'), debit: rest, credit: 0 }, { acct: auS('claim_rcv'), debit: 0, credit: rest }], { claimId: c.id }, alloc) });
  ops.push({ coll: 'principalClaims', data: { ...c, paid, status: closeRest || rest < 1 ? (paid > 0 ? 'paid' : 'rejected') : 'submitted', settleDate: date, rejected: closeRest ? Math.max(0, rest) : 0 } });
  return ops;
}
function claimAging(asOf = todayISO()) {
  const B = [['0–30', 0, 30], ['31–60', 31, 60], ['61–90', 61, 90], ['> 90', 91, 1e9]], out = B.map(b => ({ label: b[0], n: 0, amount: 0 }));
  for (const c of DB.principalClaims.filter(c => c.status === 'submitted')) { const d = daysBetween(c.submitDate, asOf), i = B.findIndex(b => d >= b[1] && d <= b[2]); out[i].n++; out[i].amount = round2(out[i].amount + pcOpen(c)); }
  return out;
}
function pagePrincipalClaims() {
  const w = can('write'), T = todayISO(), L = DB.principalClaims.slice().sort((a, b) => Object.keys(PC_ST).indexOf(a.status) - Object.keys(PC_ST).indexOf(b.status) || b.to.localeCompare(a.to)), A = claimAging(T);
  const head = pageHead('Klaim Program Principal', w ? `<button class="btn primary" data-pc>${icon('plus', 16)} Klaim baru</button>` : '', 'Distributor menalangi potongan harga, bonus, atau biaya display program principal. Hitung klaim dari penjualan produk program, ajukan, lalu catat pencairannya (transfer atau potong tagihan) dan pantau umur klaim yang belum cair.') + tabs(EXP_TABS, '#/principal-claims') +
    `<div class="kpis row">${A.map(a => `<div class="kpi"><span>Umur ${a.label} hari</span><b>${money(a.amount)}</b><small>${a.n} klaim</small></div>`).join('')}</div>`;
  return head + dataTable([{ h: 'Klaim', f: c => `<a href="#" data-pc="${c.id}"><b>${esc(c.number)}</b> ${esc(c.program)}</a><div class="muted small">${esc(partyName('vendor', c.vendorId))} · ${fmtDate(c.from)}–${fmtDate(c.to)} · ${PC_KIND[c.kind]}</div>` },
    { h: 'Dasar', cls: 'num', f: c => c.kind === 'fixed' ? '—' : `${_nf.format(num(c.base?.qty))} unit<div class="muted small">${money(c.base?.value)}</div>` }, { h: 'Diklaim', cls: 'num', f: c => money(c.amount) }, { h: 'Cair', cls: 'num', f: c => num(c.paid) ? money(c.paid) : '—' },
    { h: 'Status', f: c => `<span class="pill ${c.status === 'paid' ? 'st-paid' : c.status === 'rejected' ? 'st-overdue' : ''}">${PC_ST[c.status]}</span>${c.status === 'submitted' ? `<div class="muted small">${daysBetween(c.submitDate, T)} hari sejak diajukan</div>` : ''}${num(c.rejected) ? `<div class="muted small">ditolak ${money(c.rejected)}</div>` : ''}` },
    { h: '', f: c => w ? (c.status === 'draft' ? `<button class="btn sm primary" data-pc-sub="${c.id}">Ajukan</button>` : c.status === 'submitted' ? `<button class="btn sm primary" data-pc-pay="${c.id}">Catat pencairan</button>` : '') : '' }], L, { empty: 'Belum ada klaim.' }) +
    '<p class="muted small">Saat diajukan, klaim dicatat sebagai piutang principal dan mengurangi beban promosi melalui akun Pendapatan Klaim Program Principal. Bagian yang tidak disetujui principal dibebankan saat klaim ditutup.</p>';
}
function openClaim(id) {
  const c = id ? structuredClone(byId('principalClaims', id)) : { number: auSeq('principalClaims', 'KP-'), vendorId: '', program: '', from: monthStart(todayISO()), to: monthEnd(todayISO()), kind: 'pct', value: 0, itemIds: [], status: 'draft' };
  const ro = c.status !== 'draft';
  const m = openModal({ title: id ? `${c.number} · ${c.program}` : 'Klaim principal baru', size: 'lg', body: `<form data-pcf onsubmit="return false"><fieldset ${ro ? 'disabled' : ''}><div class="grid g3">${field('Principal *', `<select class="input" name="vendorId">${options(DB.vendors, c.vendorId, { blank: '— Pilih —' })}</select>`)}${field('Nama program *', `<input class="input" name="program" value="${esc(c.program)}" placeholder="Diskon 5% Ramadan">`)}${field('No. surat program', `<input class="input" name="ref" value="${esc(c.ref || '')}">`)}
    ${field('Periode dari', `<input class="input" type="date" name="from" value="${c.from}">`)}${field('Sampai', `<input class="input" type="date" name="to" value="${c.to}">`)}${field('Jenis subsidi', `<select class="input" name="kind">${Object.entries(PC_KIND).map(([k, l]) => `<option value="${k}" ${c.kind === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
    ${field('Nilai (% / Rp per unit / Rp)', `<input class="input num" type="number" step="any" name="value" value="${num(c.value) || ''}">`)}</div>
    ${field('Produk program', `<select class="input" name="itemIds" multiple size="5">${DB.items.map(i => `<option value="${i.id}" ${(c.itemIds || []).includes(i.id) ? 'selected' : ''}>${esc(i.name)}</option>`).join('')}</select>`)}</fieldset><p class="small" data-pcs></p></form>`,
    footer: `${id && !ro && can('write') ? '<button class="btn danger" data-del>Hapus</button>' : ''}<button class="btn" data-close>Tutup</button>${ro ? '' : '<button class="btn primary" data-ok>Simpan</button>'}` });
  const f = $('[data-pcf]', m.el);
  const val = () => ({ ...c, vendorId: f.vendorId.value, program: f.program.value.trim(), ref: f.ref.value.trim(), from: f.from.value, to: f.to.value, kind: f.kind.value, value: num(f.value.value), itemIds: [...f.itemIds.selectedOptions].map(o => o.value) });
  const sm = () => { const x = ro ? c : val(), k = ro ? { ...c.base, amount: c.amount } : claimCalc(x); $('[data-pcs]', f).innerHTML = x.kind === 'fixed' ? `Klaim <b>${money(k.amount)}</b>` : `Terjual ${_nf.format(num(k.qty))} unit senilai ${money(k.value)} → klaim <b>${money(k.amount)}</b>`; };
  f.addEventListener('input', sm); f.addEventListener('change', sm); sm();
  $('[data-del]', m.el)?.addEventListener('click', async () => { if (!confirm('Hapus klaim ini?')) return; try { await commitBatch([{ coll: 'principalClaims', id, delete: true }], 'Hapus klaim'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } });
  $('[data-ok]', m.el)?.addEventListener('click', async () => {
    const x = val(), k = claimCalc(x); if (!x.vendorId || !x.program) return toast('Isi principal dan nama program', 'err'); if (x.kind !== 'fixed' && !x.itemIds.length) return toast('Pilih produk program', 'err'); if (!(k.amount > 0)) return toast('Nilai klaim masih nol', 'err');
    try { await commitBatch([{ coll: 'principalClaims', data: { ...x, id: id || uid(), amount: k.amount, base: { qty: k.qty, value: k.value } } }], 'Klaim principal'); m.close(); toast('Disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  });
}
function openClaimPay(id) {
  const c = byId('principalClaims', id), open = pcOpen(c);
  const m = openModal({ title: 'Pencairan klaim · ' + c.number, body: `<form data-pcp onsubmit="return false"><div class="grid g2">${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Cara pencairan', `<select class="input" name="mode"><option value="cash">Transfer / tunai dari principal</option><option value="offset">Potong tagihan principal (kredit pemasok)</option></select>`)}
    ${field('Jumlah disetujui / dicairkan', `<input class="input num" type="number" name="amount" value="${open}">`)}${field('Masuk ke rekening', acctSel('depositAcct', firstBank(), a => a.type === 'bank'))}</div>
    <label class="check"><input type="checkbox" name="closeRest" checked> Tutup klaim (sisa yang tidak dicairkan dibebankan)</label><p class="muted small">Sisa klaim ${money(open)}.</p></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-pcp]', m.el);
  $('[data-ok]', m.el).onclick = async () => {
    const a = num(f.amount.value); if (a < 0 || a > open + 0.004) return toast('Jumlah tidak valid', 'err'); if (!a && !f.closeRest.checked) return toast('Isi jumlah', 'err'); if (!await closeGuard([f.date.value])) return;
    try { await commitBatch(claimSettleOps(c, { date: f.date.value, mode: f.mode.value, amount: a, depositAcct: f.depositAcct.value, closeRest: f.closeRest.checked }), 'Pencairan klaim'); m.close(); toast('Pencairan dicatat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

CLICK_EXT.push(
  ['[data-tf-cfg]', (x, e, { W }) => W(openTfCfg)],
  ['[data-tf-new]', (x, e, { W }) => W(() => openTfNew(x.dataset.tfNew))],
  ['[data-tf-print]', x => tfPrint(byId('tfReceipts', x.dataset.tfPrint))],
  ['[data-tf-recv]', (x, e, { W }) => W(() => openTfRecv(x.dataset.tfRecv))],
  ['[data-tf-rej]', (x, e, { W }) => W(async () => { const t = byId('tfReceipts', x.dataset.tfRej), why = prompt('Alasan ditolak (mis. faktur pajak salah, PO tidak lengkap)'); if (why == null) return; try { await commitBatch([{ coll: 'tfReceipts', data: { ...t, status: 'rejected', rejectReason: why, rejectDate: todayISO() } }], 'Tanda terima ditolak'); toast('Faktur kembali ke daftar menunggu'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-fc-new]', (x, e, { W }) => W(openCollectNew)],
  ['[data-fc-print]', x => crPrint(byId('collectRuns', x.dataset.fcPrint))],
  ['[data-fc-close]', (x, e, { W }) => W(() => openCollectClose(x.dataset.fcClose))],
  ['[data-fc-comm]', (x, e, { W }) => W(async () => { const j = collectCommJournal(x.dataset.fcComm); if (!j) return toast('Tidak ada komisi', 'err'); if (!await closeGuard([j.date])) return; try { await commitBatch([{ coll: 'journals', data: j }], 'Komisi penagihan'); toast('Komisi dibukukan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-rb-acc]', (x, e, { W }) => W(async () => { const [id, per] = x.dataset.rbAcc.split('|'), j = rebateAccrualJournal(byId('rebatePrograms', id), per); if (!j) return toast('Cadangan sudah sesuai', 'err'); if (!await closeGuard([j.date])) return; try { await commitBatch([{ coll: 'journals', data: j }], 'Cadangan rebate'); toast('Cadangan rebate dibukukan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-rb-settle]', (x, e, { W }) => W(async () => { const p = byId('rebatePrograms', x.dataset.rbSettle), d = todayISO(), ops = rebateSettleOps(p, { date: d }); if (!ops) return toast('Tidak ada rebate yang dicapai', 'err'); if (!confirm(`Rebate final ${money(rebateEarned(p).amount)}. Buat ${p.side === 'vendor' ? 'kredit pemasok' : 'nota kredit'}?`)) return; if (!await closeGuard([d])) return; try { await commitBatch(ops, 'Penyelesaian rebate'); toast(ops[0].data.number + ' dibuat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-rb]', (x, e, { W }) => { e.preventDefault(); return W(() => openRebate(x.dataset.rb || null)); }],
  ['[data-pc-sub]', (x, e, { W }) => W(async () => { const c = byId('principalClaims', x.dataset.pcSub), d = todayISO(); if (!await closeGuard([d])) return; try { await commitBatch(claimSubmitOps(c, d), 'Klaim diajukan'); toast('Klaim diajukan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-pc-pay]', (x, e, { W }) => W(() => openClaimPay(x.dataset.pcPay))],
  ['[data-pc]', (x, e, { W }) => { e.preventDefault(); return W(() => openClaim(x.dataset.pc || null)); }],
);
document.addEventListener('change', e => { const p = e.target.closest?.('[data-fc-period]'); if (p) location.hash = `#/field-collect?v=perf&p=${p.value}`; });
