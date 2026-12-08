'use strict';
/* =========================================================
   Formulir transaksi & master data
   ========================================================= */
function openTxn(type, id, preset = {}) {
  if (['invoice', 'salesReceipt', 'estimate', 'creditMemo', 'salesOrder'].includes(type)) return openSalesForm(type, id, preset);
  if (['bill', 'expense', 'deposit', 'purchaseOrder', 'vendorCredit'].includes(type)) return openPurchaseForm(type, id, preset);
  if (type === 'payment' || type === 'billPayment') return openPaymentForm(type, id, preset);
  if (type === 'journal') return openJournalForm(id, preset);
  if (type === 'transfer') return openTransferForm(id, preset);
  if (OPEN_EXT[type]) return OPEN_EXT[type](id, preset);
}
const firstBank = () => (DB.accounts.find(a => a.type === 'bank' && a.active !== false) || {}).id || '';
const TERMS = [[0, 'Bayar saat diterima'], [7, 'Net 7'], [14, 'Net 14'], [30, 'Net 30'], [45, 'Net 45'], [60, 'Net 60']];

function reconBanner(type, id) {
  if (!id) return '';
  const rec = reconciledIn(type, id);
  const fed = DB.bankLines.find(l => l.txnKey === type + ':' + id && l.status !== 'review');
  const doc = getTxn(type, id);
  const parts = [];
  if (rec.length) parts.push(`<b>Sudah direkonsiliasi</b> di ${rec.map(a => esc(acctName(a))).join(', ')}. Hati-hati mengubah jumlah atau tanggal.`);
  if (fed) parts.push(`Cocok dengan mutasi bank ${fmtDate(fed.date)}: <i>${esc(fed.desc)}</i>`);
  if (doc && isClosedDate(doc.date)) parts.push(`${icon('lock', 14)} Periode ini sudah <b>ditutup</b> per ${fmtDateLong(closeDate())}.`);
  if (doc?.recurringId) { const r = byId('recurring', doc.recurringId); parts.push(`${icon('repeat', 14)} Dibuat dari transaksi berulang${r ? ` <a href="#/recurring">${esc(r.name)}</a>` : ''}.`); }
  if (doc?.soId) { const e = getTxn('salesOrder', doc.soId); if (e) parts.push(`Dari <a href="#" data-open="salesOrder" data-id="${e.id}">Pesanan Penjualan ${esc(e.number)}</a>.`); }
  if (type === 'delivery' && doc?.invoiceId) { const i = getTxn('invoice', doc.invoiceId); if (i) parts.push(`Sudah difakturkan: <a href="#" data-open="invoice" data-id="${i.id}">Faktur ${esc(i.number)}</a>.`); }
  if (doc?.estimateId) { const e = getTxn('estimate', doc.estimateId); if (e) parts.push(`Dibuat dari <a href="#" data-open="estimate" data-id="${e.id}">Penawaran ${esc(e.number)}</a>.`); }
  if (doc?.poId) { const e = getTxn('purchaseOrder', doc.poId); if (e) parts.push(`Dibuat dari <a href="#" data-open="purchaseOrder" data-id="${e.id}">Pesanan Pembelian ${esc(e.number)}</a>.`); }
  if (type === 'estimate' && doc?.invoiceId) { const i = getTxn('invoice', doc.invoiceId); if (i) parts.push(`Sudah dijadikan <a href="#" data-open="invoice" data-id="${i.id}">Faktur ${esc(i.number)}</a>.`); }
  if (type === 'purchaseOrder' && doc?.billId) { const i = getTxn('bill', doc.billId); if (i) parts.push(`Sudah dijadikan <a href="#" data-open="bill" data-id="${i.id}">Tagihan ${esc(i.number || '')}</a>.`); }
  if (!parts.length) return '';
  return `<div class="alert ${rec.length || (doc && isClosedDate(doc.date)) ? 'warn' : 'info'} txn-banner">${parts.join('<br>')}</div>`;
}
/* Menu "Lainnya" di kaki formulir */
function moreMenu(items) {
  items = items.filter(Boolean);
  if (!items.length) return '';
  return `<div class="dropdown up"><button class="btn ghost" type="button" data-dd>Lainnya ▾</button><div class="dd-menu">${items.map(([act, label]) => `<button type="button" data-act="${act}">${label}</button>`).join('')}</div></div>`;
}
function txnFooter(isNew, extra = '') {
  return `<div class="foot-left"><button class="btn ghost" data-close>Batal</button>${!isNew ? `<button class="btn ghost danger-text" data-act="delete">${icon('trash', 16)} Hapus</button>` : ''}${extra}</div>
    <div class="foot-right"><button class="btn" data-act="save-new">Simpan &amp; baru</button><button class="btn primary" data-act="save-close">Simpan &amp; tutup</button></div>`;
}
/* Operasi tambahan saat dokumen dihapus: kembalikan mutasi bank, buka kembali penawaran/PO */
function unlinkOps(type, doc) {
  const key = type + ':' + doc.id;
  const ops = DB.bankLines.filter(l => l.txnKey === key).map(l => ({ coll: 'bankLines', data: Object.assign({}, l, { status: 'review', txnKey: '', category: '' }) }));
  if (type === 'invoice' && doc.estimateId) { const e = getTxn('estimate', doc.estimateId); if (e && e.invoiceId === doc.id) ops.push({ coll: 'estimates', data: Object.assign({}, e, { status: 'accepted', invoiceId: '' }) }); }
  if (type === 'bill' && doc.poId) { const e = getTxn('purchaseOrder', doc.poId); if (e && e.billId === doc.id) ops.push({ coll: 'purchaseOrders', data: Object.assign({}, e, { status: 'open', billId: '' }) }); }
  for (const x of extFor(type)) if (x.unlink) ops.push(...(x.unlink(type, doc) || []));
  return ops;
}
async function handleDelete(m, type, id) {
  const refs = txnRefs(type, id);
  if (refs.length) { toast(`Tidak bisa dihapus: ada ${refs.length} pembayaran/kredit terkait. Hapus atau ubah dulu.`, 'err'); return; }
  const doc = getTxn(type, id);
  const rec = reconciledIn(type, id);
  const warn = rec.length ? `<br><br><b class="neg">Transaksi ini sudah direkonsiliasi di ${rec.map(a => esc(acctName(a))).join(', ')}.</b> Menghapusnya akan membuat saldo awal rekonsiliasi berikutnya tidak cocok.` : '';
  if (!await confirmDialog(`Hapus ${TXN_TYPES[type].label.toLowerCase()} ini? Tindakan ini tidak dapat dibatalkan.${warn}`, { okText: 'Hapus', danger: true })) return;
  if (!await closeGuard([doc.date])) return;
  const linked = unlinkOps(type, doc);
  try { await commitBatch([{ coll: COLLECTION[type], id, delete: true }, ...linked], linked.length ? 'Menghapus transaksi & memperbarui dokumen terkait' : undefined); } catch (e) { toast(errMsg(e), 'err'); return; }
  const nb = linked.filter(o => o.coll === 'bankLines').length;
  if (nb) toast(`${nb} mutasi bank terkait dikembalikan ke Untuk ditinjau`);
  m.close(); toast(TXN_TYPES[type].label + ' dihapus'); refresh();
}
function bindSave(m, type, collect, reopen, { after } = {}) {
  let busy = false;
  const go = async (andNew) => {
    const doc = collect();
    if (!doc) return;
    if (busy) return;
    if (m.templateCb) { m.templateCb(doc); m.close(); return; }
    if (doc.id) {
      const rec = reconciledIn(type, doc.id);
      if (rec.length && !await confirmDialog(`Transaksi ini sudah direkonsiliasi di <b>${rec.map(a => esc(acctName(a))).join(', ')}</b>. Mengubah jumlah atau akunnya dapat membuat rekonsiliasi tidak seimbang. Tetap simpan?`, { okText: 'Tetap simpan' })) return;
    }
    const old = doc.id ? getTxn(type, doc.id) : null;
    if (!NON_POSTING.has(type) && !await closeGuard([doc.date, old?.date])) return;
    busy = true; $$('.modal-foot .btn', m.el).forEach(b => b.disabled = true);
    let saved;
    try { saved = await saveTxn(type, doc); if (after) await after(saved); }
    catch (e) { toast(errMsg(e), 'err'); return; }
    finally { busy = false; $$('.modal-foot .btn', m.el).forEach(b => b.disabled = false); }
    toast(TXN_TYPES[type].label + ' ' + (saved.number || '') + ' tersimpan');
    m.close(); refresh();
    if (andNew) reopen();
  };
  $('[data-act="save-close"]', m.el).onclick = () => go(false);
  $('[data-act="save-new"]', m.el).onclick = () => go(true);
  m.el.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); go(false); } });
}
/* Aksi umum di menu "Lainnya" */
function bindMore(m, type, id, doc) {
  const on = (act, fn) => { const b = $(`[data-act="${act}"]`, m.el); if (b) b.onclick = fn; };
  on('print', () => printDoc(type, id));
  on('email', () => openEmailDialog(type, id));
  on('share', () => copyShareLink(type, id));
  on('recur', () => { m.close(); openRecurringForm(null, { type, template: templateFrom(type, getTxn(type, id)), name: `${TXN_TYPES[type].label} ${partyName(null, doc.customerId || doc.vendorId || doc.payeeId) || ''}`.trim() }); });
  on('copy', () => { m.close(); const t = templateFrom(type, getTxn(type, id)); openTxn(type, null, { _doc: t }); });
  on('history', () => openHistory(COLLECTION[type], id));
}

/* ---------- Pelanggan / pemasok: pilihan + tambah baru ---------- */
function partySelect(name, kind, sel, blank = 'Pilih ' + (kind === 'vendor' ? 'pemasok' : 'pelanggan')) {
  const list = activeOnly(kind === 'vendor' ? DB.vendors : DB.customers, sel);
  return `<select name="${name}" class="input" data-party="${kind}">${options(list, sel, { blank, label: x => x.name + (x.currency && x.currency !== HOME_CUR ? ` (${x.currency})` : '') })}<option value="__new">+ Tambah baru</option></select>`;
}
function bindPartyNew(root, onPicked) {
  $$('select[data-party]', root).forEach(s => {
    let prev = s.value;
    s.addEventListener('change', () => {
      if (s.value === '__new') {
        s.value = prev;
        openContactForm(s.dataset.party, null, c => {
          const o = document.createElement('option'); o.value = c.id; o.textContent = c.name;
          s.insertBefore(o, s.querySelector('option[value="__new"]'));
          s.value = c.id; prev = c.id; onPicked && onPicked(s);
        });
      } else { prev = s.value; onPicked && onPicked(s); }
    });
  });
}

/* ---------- Mata uang ---------- */
function companyCurrencies() { return [HOME_CUR, ...(DB.company.currencies || []).map(c => c.code)]; }
function curFields(doc) {
  const list = companyCurrencies(), cur = curOf(doc);
  if (list.length === 1 && cur === HOME_CUR) return '';
  if (!list.includes(cur)) list.push(cur);
  return field('Mata uang', `<select class="input" name="currency">${list.map(c => `<option value="${c}" ${c === cur ? 'selected' : ''}>${c}${CURRENCY_NAMES[c] ? ' · ' + CURRENCY_NAMES[c] : ''}</option>`).join('')}</select>`) +
    `<label class="field" data-fxwrap ${cur === HOME_CUR ? 'hidden' : ''}><span>Kurs (Rp per 1 <b data-curcode>${cur}</b>)</span><input class="input num" type="number" step="any" min="0" name="fxRate" value="${cur === HOME_CUR ? '' : num(doc.fxRate) || ''}"></label>`;
}
const curRate = c => num((DB.company.currencies || []).find(x => x.code === c)?.rate);
function bindCur(f, onChange) {
  if (!f.currency) return;
  f.currency.addEventListener('change', () => {
    const c = f.currency.value;
    $('[data-fxwrap]', f).hidden = c === HOME_CUR; $('[data-curcode]', f).textContent = c;
    f.fxRate.value = c === HOME_CUR ? '' : (curRate(c) || '');
    onChange && onChange(c);
  });
}
function setCur(f, cur) {
  if (!f.currency) return;
  cur = cur || HOME_CUR;
  if (f.currency.value === cur) return;
  if (![...f.currency.options].some(o => o.value === cur)) { const o = document.createElement('option'); o.value = o.textContent = cur; f.currency.appendChild(o); }
  f.currency.value = cur; f.currency.dispatchEvent(new Event('change'));
}
function readCur(f, out) {
  if (!f.currency) return true;
  out.currency = f.currency.value;
  out.fxRate = out.currency === HOME_CUR ? 1 : num(f.fxRate.value);
  if (out.currency !== HOME_CUR && !(out.fxRate > 0)) { toast('Isi kurs mata uang ' + out.currency, 'err'); f.fxRate.focus(); return false; }
  return true;
}
const formCur = f => f.currency ? f.currency.value : HOME_CUR;

/* ---------- Lampiran ---------- */
function attachBox() {
  return `<div class="attach" data-attach><div class="attach-head"><span>${icon('clip', 15)} Lampiran</span><label class="btn sm">Tambah file<input type="file" multiple hidden accept="image/*,application/pdf,.csv,.xls,.xlsx,.doc,.docx,.txt" capture="environment"></label></div><div class="attach-list" data-attach-list></div><div class="muted small attach-hint">Seret file ke sini · foto struk, faktur pemasok, PDF (maks. ${isRemote() ? '10' : '1,5'} MB)</div></div>`;
}
function bindAttach(root, list) {
  const box = $('[data-attach]', root); if (!box) return () => list;
  const items = (list || []).slice();
  const draw = () => {
    $('[data-attach-list]', box).innerHTML = items.map((a, i) => `<span class="chip"><a href="${a.data ? '#' : fileHref(a)}" target="_blank" rel="noopener" data-att="${i}">${esc(a.name)}</a> <span class="muted small">${Math.max(1, Math.round(a.size / 1024))} KB</span><button type="button" class="chip-x" data-att-del="${i}" title="Hapus lampiran">×</button></span>`).join('') || '';
  };
  const add = async files => {
    for (const file of files) {
      try { toast('Mengunggah ' + file.name + '…'); items.push(await uploadFile(file)); draw(); }
      catch (e) { toast(errMsg(e), 'err'); }
    }
  };
  $('input[type=file]', box).addEventListener('change', e => { add([...e.target.files]); e.target.value = ''; });
  box.addEventListener('click', e => {
    const d = e.target.closest('[data-att-del]'); if (d) { items.splice(+d.dataset.attDel, 1); draw(); return; }
    const a = e.target.closest('[data-att]'); if (a && items[+a.dataset.att]?.data) { e.preventDefault(); window.open(fileHref(items[+a.dataset.att]), '_blank'); }
  });
  box.addEventListener('dragover', e => { e.preventDefault(); box.classList.add('drag'); });
  box.addEventListener('dragleave', () => box.classList.remove('drag'));
  box.addEventListener('drop', e => { e.preventDefault(); box.classList.remove('drag'); add([...e.dataTransfer.files]); });
  draw();
  return () => items;
}

/* ---------- Penerapan kredit (nota kredit / kredit pemasok) ke dokumen terbuka ---------- */
function applyTable(kind, partyId, cur, srcDoc, preselect) {
  const isC = kind === 'customer';
  const list = isC ? DB.invoices.filter(d => d.customerId === partyId) : DB.bills.filter(d => d.vendorId === partyId && (billApproved(d) || (srcDoc?.applied || []).some(a => a.docId === d.id)));
  const pending = isC ? 0 : DB.bills.filter(d => d.vendorId === partyId && !billApproved(d) && billBalance(d) > 0).length;
  const mine = Object.fromEntries((srcDoc?.applied || []).map(a => [a.docId, num(a.amount)]));
  const rows = list.filter(d => curOf(d) === cur).map(d => {
    const open = round2((isC ? invoiceBalance(d) : billBalance(d)) + (mine[d.id] || 0));
    return { d, open, cur: mine[d.id] || 0 };
  }).filter(x => x.open > 0.004).sort((a, b) => a.d.date.localeCompare(b.d.date));
  const pendNote = pending ? `<div class="alert warn">${pending} tagihan menunggu persetujuan dan belum dapat dibayar.</div>` : '';
  if (!rows.length) return pendNote + `<div class="empty sm">Tidak ada ${isC ? 'faktur' : 'tagihan'} terbuka${partyId ? '' : ' — pilih ' + (isC ? 'pelanggan' : 'pemasok')} untuk menerapkan kredit. Sisa kredit dapat diterapkan nanti.</div>`;
  return pendNote + `<table class="table"><thead><tr><th style="width:40px"></th><th>${isC ? 'Faktur' : 'Tagihan'}</th><th>Jatuh tempo</th><th class="num">Saldo terbuka</th><th class="num" style="width:180px">Terapkan</th></tr></thead><tbody>
    ${rows.map(r => { const v = r.cur || (preselect === r.d.id ? r.open : 0); return `<tr><td><input type="checkbox" data-chk="${r.d.id}" ${v ? 'checked' : ''}></td><td>#${esc(r.d.number || '—')} <span class="muted">(${fmtDate(r.d.date)})</span></td><td>${fmtDate(r.d.dueDate)}</td><td class="num">${moneyC(r.open, cur)}</td><td class="num"><input class="input num" type="number" step="any" min="0" data-pay="${r.d.id}" data-open="${r.open}" value="${v || ''}"></td></tr>`; }).join('')}</tbody></table>`;
}
function bindApplyTable(box, onChange, capFn) {
  box.addEventListener('change', e => {
    const c = e.target.closest('[data-chk]');
    if (c) { const inp = $(`[data-pay="${c.dataset.chk}"]`, box); const cap = capFn ? capFn(inp) : Infinity; inp.value = c.checked ? Math.max(0, Math.min(num(inp.dataset.open), cap)) || '' : ''; c.checked = num(inp.value) > 0; onChange(); }
  });
  box.addEventListener('input', e => {
    const inp = e.target.closest('[data-pay]');
    if (inp) { if (num(inp.value) > num(inp.dataset.open)) inp.value = inp.dataset.open; $(`[data-chk="${inp.dataset.pay}"]`, box).checked = num(inp.value) > 0; onChange(); }
  });
}
const readApplied = box => $$('input[data-pay]', box).map(i => ({ docId: i.dataset.pay, amount: round2(num(i.value)) })).filter(a => a.amount > 0);

/* =========================================================
   Faktur, Kuitansi Penjualan, Penawaran, Nota Kredit
   ========================================================= */
function openSalesForm(type, id, preset = {}) {
  const isNew = !id;
  const src = id ? getTxn(type, id) : null;
  if (id && !src) { toast('Transaksi tidak ditemukan', 'err'); return; }
  const isInv = type === 'invoice', isEst = type === 'estimate', isCM = type === 'creditMemo', isSR = type === 'salesReceipt', isSO = type === 'salesOrder';
  const defaults = {
    number: nextNumber(type), date: todayISO(), customerId: preset.customerId || '', taxRate: DB.company.taxRate,
    discountPct: 0, lines: [], note: isEst ? 'Penawaran ini berlaku sampai tanggal yang tercantum.' : isCM ? '' : DB.company.invoiceNote, memo: '', terms: DB.company.defaultTerms,
    method: 'Tunai', depositAcct: firstBank(), email: '', billAddr: '', status: 'pending', currency: HOME_CUR, fxRate: 1
  };
  const doc = src ? structuredClone(src) : Object.assign(defaults, preset._doc ? structuredClone(preset._doc) : {}, { number: defaults.number, date: defaults.date });
  if (isNew && preset.estimateId) doc.estimateId = preset.estimateId;
  if (isNew && doc.customerId && !preset._doc) { const c = getCustomer(doc.customerId); if (c) { doc.email = c.email; doc.billAddr = c.address; doc.terms = c.terms ?? doc.terms; doc.currency = c.currency || HOME_CUR; if (doc.currency !== HOME_CUR) doc.fxRate = curRate(doc.currency); } }
  if (isInv && !doc.dueDate) doc.dueDate = addDays(doc.date, num(doc.terms));
  if (isEst && !doc.expiryDate) doc.expiryDate = addDays(doc.date, num(DB.company.estimateDays) || 14);
  if (isSO && !doc.shipDate) doc.shipDate = addDays(doc.date, 3);
  if (isNew && preset.soId) doc.soId = preset.soId;
  if (isNew && preset.deliveryIds) doc.deliveryIds = preset.deliveryIds;
  const soProg = isSO && src ? soProgress(src) : null;
  while (doc.lines.length < 2) doc.lines.push({ itemId: '', desc: '', qty: 1, rate: 0, taxable: true });
  const paid = isInv && !isNew ? paidOn('invoice', id) : 0;
  const itemsOpt = sel => `<option value="">—</option>` + activeOnly(DB.items, sel).map(it => `<option value="${it.id}" ${it.id === sel ? 'selected' : ''}>${esc(it.name)}</option>`).join('') + `<option value="__new">+ Tambah produk/layanan</option>`;
  const lineRow = (l, i) => `<tr data-line>
      <td class="ln">${i + 1}${lineMeta(l)}</td>
      <td><select class="input" name="itemId">${itemsOpt(l.itemId)}</select></td>
      <td><input class="input" name="desc" value="${esc(l.desc)}"></td>
      <td class="num"><input class="input num" type="number" step="any" name="qty" value="${l.qty ?? 1}">${soProg && soProg[i] ? `<div class="muted small" title="Dikirim / difakturkan">${_nf.format(soProg[i].delivered)} / ${_nf.format(soProg[i].invoiced)}</div>` : l.noStock ? '<div class="muted small" title="Stok sudah dikurangi lewat surat jalan">sudah dikirim</div>' : ''}</td>
      <td class="num"><input class="input num" type="number" step="any" name="rate" value="${l.rate ?? 0}"></td>
      <td class="num amt">${money(num(l.qty) * num(l.rate), false)}</td>
      <td class="center"><input type="checkbox" name="taxable" ${l.taxable ? 'checked' : ''} title="Kena pajak"></td>
      <td><button class="icon-btn" type="button" data-del-line title="Hapus baris">${icon('trash', 16)}</button></td>
    </tr>`;
  const L = {
    invoice: { date: 'Tanggal faktur', no: 'No. Faktur', big: 'SALDO TERUTANG', note: 'Pesan pada faktur' },
    salesReceipt: { date: 'Tanggal', no: 'No. Kuitansi', big: 'JUMLAH', note: 'Pesan pada kuitansi' },
    estimate: { date: 'Tanggal penawaran', no: 'No. Penawaran', big: 'TOTAL PENAWARAN', note: 'Pesan pada penawaran' },
    creditMemo: { date: 'Tanggal nota kredit', no: 'No. Nota Kredit', big: 'SISA KREDIT', note: 'Pesan pada nota kredit' },
    salesOrder: { date: 'Tanggal pesanan', no: 'No. Pesanan', big: 'TOTAL PESANAN', note: 'Pesan pada pesanan' },
  }[type];
  const fpField = isInv ? field('No. Faktur Pajak (NSFP)', `<div class="input-group"><input class="input" name="fpNumber" value="${esc(doc.fpNumber || '')}" placeholder="010.000-26.00000001"><button class="btn sm" type="button" data-nsfp title="Ambil nomor berikutnya dari rentang NSFP">Ambil</button></div>`) : '';
  const body = `<form class="txn-form" onsubmit="return false">${reconBanner(type, id)}
    <div class="txn-top">
      <div class="grid g4">
        ${field('Pelanggan', partySelect('customerId', 'customer', doc.customerId))}
        ${field('Email pelanggan', `<input class="input" name="email" value="${esc(doc.email)}" placeholder="Pisahkan dengan koma">`)}
        ${isEst ? field('Status', `<select class="input" name="status">${Object.entries(ESTIMATE_STATUS).map(([k, v]) => `<option value="${k}" ${doc.status === k ? 'selected' : ''} ${k === 'invoiced' && !doc.invoiceId ? 'disabled' : ''}>${v}</option>`).join('')}</select>`) :
        isSO ? field('Status', `<div class="input-group">${src ? statusPill(soStatus(src)) : statusPill({ key: 'open', label: SO_STATUS.open })}<label class="check"><input type="checkbox" name="soClosed" ${doc.status === 'closed' ? 'checked' : ''}> Tutup pesanan</label></div>`) : '<div></div>'}
      </div>
      <div class="balance-box"><span>${L.big}</span><strong data-bigtotal>Rp 0</strong></div>
    </div>
    <div class="grid g5">
      ${field(isInv || isEst ? 'Alamat penagihan' : 'Alamat', `<textarea class="input" name="billAddr" rows="3">${esc(doc.billAddr)}</textarea>`, 'span2')}
      ${isInv ? field('Syarat', `<select class="input" name="terms">${TERMS.map(([d, l]) => `<option value="${d}" ${+doc.terms === d ? 'selected' : ''}>${l}</option>`).join('')}</select>`) :
      isSR ? field('Metode pembayaran', `<select class="input" name="method">${PAY_METHODS.map(p => `<option ${p === doc.method ? 'selected' : ''}>${p}</option>`).join('')}</select>`) : '<div></div>'}
      ${field(L.date, `<input class="input" type="date" name="date" value="${doc.date}">`)}
      ${isInv ? field('Jatuh tempo', `<input class="input" type="date" name="dueDate" value="${doc.dueDate}">`) :
      isEst ? field('Berlaku sampai', `<input class="input" type="date" name="expiryDate" value="${doc.expiryDate}">`) :
      isSO ? field('Tanggal kirim', `<input class="input" type="date" name="shipDate" value="${doc.shipDate}">`) :
      isSR ? field('Setor ke', `<select class="input" name="depositAcct">${acctOptions(doc.depositAcct, isPayAcct, null)}</select>`) : '<div></div>'}
    </div>
    <div class="grid g5">
      ${field(L.no, `<input class="input" name="number" value="${esc(doc.number)}">`)}
      ${fpField}${curFields(doc)}${classFields(doc)}${formExtFields(type, doc)}
    </div>
    <table class="table lines">
      <thead><tr><th class="ln">#</th><th style="width:22%">Produk/Layanan</th><th>Deskripsi</th><th class="num" style="width:90px">Kuantitas</th><th class="num" style="width:150px">Harga</th><th class="num" style="width:150px">Jumlah</th><th class="center" style="width:60px">Pajak</th><th style="width:40px"></th></tr></thead>
      <tbody data-lines>${doc.lines.map(lineRow).join('')}</tbody>
    </table>
    <div class="line-actions"><button class="btn sm" type="button" data-add-line>Tambah baris</button><button class="btn sm ghost" type="button" data-clear-lines>Hapus semua baris</button></div>
    <div class="txn-bottom">
      <div class="notes">
        ${field(L.note, `<textarea class="input" name="note" rows="3">${esc(doc.note)}</textarea>`)}
        ${field('Memo internal', `<textarea class="input" name="memo" rows="2">${esc(doc.memo)}</textarea>`)}
        ${attachBox()}
      </div>
      <div class="totals">
        <div><span>Subtotal</span><b data-t="subtotal"></b></div>
        <div><span>Diskon <input class="input xs num" type="number" step="any" min="0" max="100" name="discountPct" value="${num(doc.discountPct)}"> %</span><b data-t="discount"></b></div>
        <div><span>${DB.company.pbjt?.enabled ? `<select class="input xs" name="taxKind" data-taxkind><option value="">${esc(DB.company.taxName || 'PPN')}</option><option value="pbjt" ${doc.taxKind === 'pbjt' ? 'selected' : ''}>PBJT</option></select>` : esc(DB.company.taxName || 'Pajak')} <input class="input xs num" type="number" step="any" min="0" name="taxRate" value="${num(doc.taxRate)}"> %</span><b data-t="tax"></b></div>
        <div class="grand"><span>Total</span><b data-t="total"></b></div>
        <div class="muted small" data-t="home"></div>
        ${isInv && paid ? `<div><span>Sudah dibayar/dikreditkan</span><b data-t="paid"></b></div><div class="grand"><span>Saldo terutang</span><b data-t="balance"></b></div>` : ''}
        ${isCM ? `<div><span>Diterapkan</span><b data-t="applied"></b></div><div class="grand"><span>Sisa kredit</span><b data-t="left"></b></div>` : ''}
      </div>
    </div>
    ${isCM ? `<h3 class="section-title">Terapkan ke faktur</h3><div data-apply></div>` : ''}
  </form>`;
  const canEmail = isInv || isEst || isCM || isSR || isSO;
  const extra = !isNew ? (isInv && invoiceBalance(src) > 0 ? `<button class="btn ghost" data-act="receive">Terima pembayaran</button>` : '') +
    (isEst && doc.status !== 'invoiced' ? `<button class="btn ghost" data-act="to-invoice">Buat faktur</button>` : '') +
    (isSO && doc.status !== 'closed' && soProg.some(x => x.delivered < x.ordered) ? `<button class="btn ghost" data-act="to-delivery">Buat surat jalan</button>` : '') +
    (isSO && doc.status !== 'closed' && soProg.some(x => x.invoiced < x.ordered) ? `<button class="btn ghost" data-act="so-invoice">Buat faktur</button>` : '') +
    moreMenu([['print', 'Cetak / PDF'], canEmail && ['email', 'Kirim lewat email'], isInv && isRemote() && ['share', 'Salin tautan pembayaran'], (isInv || isSR) && ['recur', 'Jadikan berulang'], ['copy', 'Duplikat'], ['history', 'Riwayat perubahan']]) : '';
  const m = openModal({ title: TXN_TYPES[type].label + (isNew ? '' : ' ' + esc(doc.number)), size: 'full', body, footer: txnFooter(isNew, extra) });
  const f = $('form', m.el), tb = $('[data-lines]', f), applyBox = $('[data-apply]', f);
  const getAtt = bindAttach(f, doc.attachments);
  const renumber = () => $$('tr[data-line]', tb).forEach((tr, i) => $('.ln', tr).textContent = i + 1);
  const collectLines = () => $$('tr[data-line]', tb).map(tr => ({
    itemId: $('[name=itemId]', tr).value, desc: $('[name=desc]', tr).value.trim(),
    qty: num($('[name=qty]', tr).value), rate: num($('[name=rate]', tr).value), taxable: $('[name=taxable]', tr).checked, ...readLineMeta(tr)
  }));
  const recalc = () => {
    const cur = formCur(f), M = v => moneyC(v, cur);
    $$('tr[data-line]', tb).forEach(tr => { $('.amt', tr).textContent = moneyC(num($('[name=qty]', tr).value) * num($('[name=rate]', tr).value), cur, false); });
    const t = salesTotals({ lines: collectLines(), discountPct: num(f.discountPct.value), taxRate: num(f.taxRate.value), currency: cur });
    for (const k of ['subtotal', 'tax', 'total']) $(`[data-t=${k}]`, f).textContent = M(t[k]);
    $('[data-t=discount]', f).textContent = t.discount ? '-' + M(t.discount) : M(0);
    $('[data-t=home]', f).textContent = cur !== HOME_CUR && num(f.fxRate.value) ? '≈ ' + money(t.total * num(f.fxRate.value)) : '';
    const bal = round2(t.total - paid);
    if ($('[data-t=balance]', f)) { $('[data-t=paid]', f).textContent = M(paid); $('[data-t=balance]', f).textContent = M(bal); }
    let big = isInv ? bal : t.total;
    if (isCM) { const ap = sum(readApplied(applyBox), a => a.amount); $('[data-t=applied]', f).textContent = M(ap); $('[data-t=left]', f).textContent = M(t.total - ap); big = t.total - ap; }
    $('[data-bigtotal]', f).textContent = M(big);
  };
  const drawApply = pre => { if (applyBox) { applyBox.innerHTML = applyTable('customer', f.customerId.value, formCur(f), src, pre); recalc(); } };
  if (applyBox) bindApplyTable(applyBox, recalc, inp => {
    const total = salesTotals({ lines: collectLines(), discountPct: num(f.discountPct.value), taxRate: num(f.taxRate.value), currency: formCur(f) }).total;
    return round2(total - sum(readApplied(applyBox).filter(a => a.docId !== inp.dataset.pay), a => a.amount));
  });
  const onItem = (sel) => {
    const tr = sel.closest('tr');
    if (sel.value === '__new') {
      sel.value = '';
      openItemForm(null, it => { $$('select[name=itemId]', tb).forEach(s => { const o = document.createElement('option'); o.value = it.id; o.textContent = it.name; s.insertBefore(o, s.querySelector('option[value="__new"]')); }); sel.value = it.id; onItem(sel); });
      return;
    }
    const it = getItem(sel.value);
    if (it) {
      const pr = typeof priceFor === 'function' ? priceFor(it, f.customerId.value, num($('[name=qty]', tr).value) || 1, f.date?.value) : { price: it.price };
      const r = formCur(f) !== HOME_CUR && num(f.fxRate.value) ? round2(pr.price / num(f.fxRate.value)) : pr.price;
      tr.dataset.autoRate = r; tr.title = pr.note || '';
      $('[name=desc]', tr).value = it.desc || it.name; $('[name=rate]', tr).value = r; $('[name=taxable]', tr).checked = it.taxable !== false; if (!num($('[name=qty]', tr).value)) $('[name=qty]', tr).value = 1;
    }
    recalc();
  };
  f.addEventListener('input', e => {
    if (e.target.name === 'taxKind') f.taxRate.value = e.target.value === 'pbjt' ? (num(DB.company.pbjt?.rate) || 10) : num(DB.company.taxRate);
    /* Harga bertingkat: jumlah berubah → harga otomatis disesuaikan (kecuali harga diubah manual) */
    const tr = e.target.name === 'qty' && e.target.closest('tr[data-line]');
    if (tr && tr.dataset.autoRate != null && typeof priceFor === 'function') {
      const it = getItem($('[name=itemId]', tr).value), rate = $('[name=rate]', tr);
      if (it && num(rate.value) === num(tr.dataset.autoRate)) { const pr = priceFor(it, f.customerId.value, num(e.target.value) || 1, f.date?.value); const r = formCur(f) !== HOME_CUR && num(f.fxRate.value) ? round2(pr.price / num(f.fxRate.value)) : pr.price; rate.value = r; tr.dataset.autoRate = r; tr.title = pr.note || ''; }
    }
    if (!e.target.closest('[data-apply]')) recalc();
  });
  f.addEventListener('change', e => { if (e.target.name === 'itemId') onItem(e.target); else if (!e.target.closest('[data-apply]')) recalc(); });
  f.addEventListener('click', e => {
    if (e.target.closest('[data-add-line]')) { tb.insertAdjacentHTML('beforeend', lineRow({ qty: 1, rate: 0, taxable: true }, 0)); renumber(); }
    if (e.target.closest('[data-clear-lines]')) { tb.innerHTML = lineRow({ qty: 1, rate: 0, taxable: true }, 0) + lineRow({ qty: 1, rate: 0, taxable: true }, 1); recalc(); }
    const d = e.target.closest('[data-del-line]');
    if (d) { if ($$('tr[data-line]', tb).length > 1) d.closest('tr').remove(); renumber(); recalc(); }
    if (e.target.closest('[data-nsfp]')) { const n = nextNSFP(id); if (n) f.fpNumber.value = n; else toast('Rentang NSFP belum diatur atau sudah habis (Pengaturan › Pajak)', 'err'); }
  });
  bindCur(f, () => { drawApply(); recalc(); });
  formExtBind(type, { f, m, doc, isNew, recalc, addLine: l => { const empty = $$('tr[data-line]', tb).find(tr => !$('[name=itemId]', tr).value && !$('[name=desc]', tr).value && !num($('[name=rate]', tr).value)); const html = lineRow(Object.assign({ qty: 1, rate: 0, taxable: true }, l), 0); if (empty) empty.outerHTML = html; else tb.insertAdjacentHTML('beforeend', html); renumber(); recalc(); } });
  bindPartyNew(f, s => {
    const c = getCustomer(s.value); if (!c) return;
    f.email.value = c.email || ''; f.billAddr.value = c.address || '';
    setCur(f, c.currency);
    if (isInv) { f.terms.value = String(c.terms ?? DB.company.defaultTerms); f.dueDate.value = addDays(f.date.value, num(f.terms.value)); }
    drawApply();
  });
  if (isInv) {
    f.terms.addEventListener('change', () => f.dueDate.value = addDays(f.date.value, num(f.terms.value)));
    f.date.addEventListener('change', () => f.dueDate.value = addDays(f.date.value, num(f.terms.value)));
  }
  if (isEst) f.date.addEventListener('change', () => f.expiryDate.value = addDays(f.date.value, num(DB.company.estimateDays) || 14));
  drawApply(preset.docId);
  recalc();
  if (!isNew) {
    $('[data-act=delete]', m.el).onclick = () => handleDelete(m, type, id);
    bindMore(m, type, id, doc);
    const rcv = $('[data-act=receive]', m.el);
    if (rcv) rcv.onclick = () => { m.close(); openPaymentForm('payment', null, { customerId: doc.customerId, docId: id }); };
    const ti = $('[data-act=to-invoice]', m.el);
    if (ti) ti.onclick = () => { m.close(); convertEstimate(id); };
    const td = $('[data-act=to-delivery]', m.el); if (td) td.onclick = () => { m.close(); openDeliveryForm(null, { soId: id }); };
    const si = $('[data-act=so-invoice]', m.el); if (si) si.onclick = () => { m.close(); convertSO(id); };
  }
  bindSave(m, type, () => {
    const d = formData(f);
    if (!d.customerId) { toast('Pilih pelanggan terlebih dahulu', 'err'); f.customerId.focus(); return null; }
    const lines = collectLines().filter(l => l.itemId || l.desc || l.rate);
    if (!lines.length) { toast('Tambahkan minimal satu baris', 'err'); return null; }
    const out = Object.assign(src ? structuredClone(src) : (preset._doc ? structuredClone(doc) : {}), {
      number: d.number.trim(), date: d.date, customerId: d.customerId, email: d.email, billAddr: d.billAddr,
      taxRate: num(d.taxRate), discountPct: num(d.discountPct), note: d.note, memo: d.memo, lines, attachments: getAtt()
    });
    if (d.taxKind === 'pbjt') out.taxKind = 'pbjt'; else delete out.taxKind;
    if (!src && preset._doc) { delete out.id; delete out.dueDate; delete out.expiryDate; }
    if (isNew && doc.estimateId) out.estimateId = doc.estimateId;
    if (isNew && doc.soId) out.soId = doc.soId;
    if (isNew && doc.deliveryIds) out.deliveryIds = doc.deliveryIds;
    if (!readCur(f, out)) return null;
    readClassFields(f, out);
    if (isInv) {
      out.terms = num(d.terms); out.dueDate = d.dueDate; out.fpNumber = (d.fpNumber || '').trim();
      if (out.fpNumber && DB.invoices.some(i => i.id !== id && i.fpNumber === out.fpNumber)) { toast('No. Faktur Pajak sudah dipakai faktur lain', 'err'); return null; }
      if (!isNew && round2(salesTotals(out).total) < paid) { toast('Total faktur tidak boleh lebih kecil dari pembayaran yang sudah diterima', 'err'); return null; }
    } else if (isSR) { out.method = d.method; out.depositAcct = d.depositAcct; }
    else if (isEst) { out.expiryDate = d.expiryDate; out.status = d.status || 'pending'; }
    else if (isSO) { out.shipDate = d.shipDate; out.status = d.soClosed ? 'closed' : 'open'; }
    else if (isCM) {
      out.applied = readApplied(applyBox);
      if (sum(out.applied, a => a.amount) > salesTotals(out).total + 0.004) { toast('Jumlah yang diterapkan melebihi total nota kredit', 'err'); return null; }
    }
    if (!formExtRead(type, f, out, doc)) return null;
    return out;
  }, () => openSalesForm(type, null, {}), {
    after: async saved => {
      await formExtAfter(type, saved, isNew, src);
      if (type === 'invoice' && isNew && saved.estimateId) {
        const e = getTxn('estimate', saved.estimateId);
        if (e) await putRecord('estimates', Object.assign({}, e, { status: 'invoiced', invoiceId: saved.id }));
      }
    }
  });
  return m;
}
/* Penawaran → faktur */
function convertEstimate(estId) {
  const e = getTxn('estimate', estId);
  const t = templateFrom('estimate', e);
  delete t.status; delete t.expiryDate; delete t.invoiceId;
  t.note = DB.company.invoiceNote;
  const c = getCustomer(e.customerId);
  t.terms = c?.terms ?? DB.company.defaultTerms;
  return openSalesForm('invoice', null, { _doc: t, estimateId: estId });
}
/* Pesanan pembelian → tagihan */
function convertPO(poId) {
  const po = getTxn('purchaseOrder', poId);
  if (typeof apState === 'function' && apState('purchaseOrder', po).status === 'pending') { toast('PO ini belum disetujui penuh', 'err'); return; }
  const t = templateFrom('purchaseOrder', po);
  delete t.status; delete t.billId; delete t.shipTo;
  const v = getVendor(po.vendorId);
  t.terms = v?.terms ?? DB.company.defaultTerms;
  return openPurchaseForm('bill', null, { _doc: t, poId });
}

/* =========================================================
   Tagihan, Pengeluaran, Setoran, Pesanan Pembelian, Kredit Pemasok
   ========================================================= */
function openPurchaseForm(type, id, preset = {}) {
  const isNew = !id;
  const src = id ? getTxn(type, id) : null;
  if (id && !src) { toast('Transaksi tidak ditemukan', 'err'); return; }
  const isBill = type === 'bill', isDep = type === 'deposit', isPO = type === 'purchaseOrder', isVC = type === 'vendorCredit', isExp = type === 'expense';
  const vendorDoc = isBill || isPO || isVC;
  const defaults = {
    number: isBill ? '' : nextNumber(type), date: todayISO(), vendorId: preset.vendorId || '', payeeType: preset.payeeType || '', payeeId: preset.payeeId || '',
    payAcct: preset.payAcct || firstBank(), depositAcct: preset.depositAcct || firstBank(), method: 'Transfer Bank', memo: '', terms: DB.company.defaultTerms, lines: [],
    taxRate: 0, pphType: '', pphRate: 0, currency: HOME_CUR, fxRate: 1, status: 'open'
  };
  const doc = src ? structuredClone(src) : Object.assign(defaults, preset._doc ? structuredClone(preset._doc) : {}, preset.keepNumDate ? {} : { number: defaults.number, date: defaults.date });
  if (isNew && preset.poId) doc.poId = preset.poId;
  if (isNew && doc.vendorId && !preset._doc) { const v = getVendor(doc.vendorId); if (v) { doc.terms = v.terms ?? doc.terms; doc.currency = v.currency || HOME_CUR; if (doc.currency !== HOME_CUR) doc.fxRate = curRate(doc.currency); } }
  if ((isBill || isPO) && !doc.dueDate) doc.dueDate = addDays(doc.date, isPO ? 7 : num(doc.terms));
  while (doc.lines.length < 2) doc.lines.push({ acct: '', itemId: '', desc: '', qty: 1, rate: 0 });
  const refOpts = l => {
    const sel = l.itemId ? 'i:' + l.itemId : l.acct ? 'a:' + l.acct : '';
    let h = `<option value="">Pilih kategori</option>`;
    const filt = isDep ? (a => !['ar', 'ap'].includes(a.type)) : (a => !['ar', 'ap', 'bank'].includes(a.type) || 'a:' + a.id === sel);
    for (const t of ACCOUNT_TYPES) {
      const list = DB.accounts.filter(a => a.type === t.key && (a.active !== false || 'a:' + a.id === sel) && filt(a));
      if (list.length) h += `<optgroup label="${esc(t.label)}">` + list.map(a => `<option value="a:${a.id}" ${'a:' + a.id === sel ? 'selected' : ''}>${esc(acctLabel(a))}</option>`).join('') + '</optgroup>';
    }
    if (!isDep) {
      const items = activeOnly(DB.items, l.itemId).filter(i => !['service', 'bundle'].includes(i.type) || 'i:' + i.id === sel);
      if (items.length) h += `<optgroup label="Produk (stok/barang)">` + items.map(i => `<option value="i:${i.id}" ${'i:' + i.id === sel ? 'selected' : ''}>${esc(i.name)}</option>`).join('') + '</optgroup>';
    }
    return h;
  };
  const showTax = !isDep;
  const lineRow = (l, i) => `<tr data-line>
      <td class="ln">${i + 1}${lineMeta(l)}</td>
      <td><select class="input" name="ref">${refOpts(l)}</select></td>
      <td><input class="input" name="desc" value="${esc(l.desc)}"></td>
      <td class="num"><input class="input num" type="number" step="any" name="qty" value="${l.qty ?? 1}"></td>
      <td class="num"><input class="input num" type="number" step="any" name="rate" value="${l.rate ?? 0}"></td>
      <td class="num amt"></td>
      ${showTax ? `<td class="center"><input type="checkbox" name="taxable" ${l.taxable ? 'checked' : ''} title="Kena PPN Masukan"></td>` : ''}
      <td><button class="icon-btn" type="button" data-del-line title="Hapus baris">${icon('trash', 16)}</button></td>
    </tr>`;
  let payeeSel = '';
  if (vendorDoc) payeeSel = field('Pemasok', partySelect('vendorId', 'vendor', doc.vendorId));
  else {
    const cur = doc.payeeId ? (doc.payeeType || (getVendor(doc.payeeId) ? 'vendor' : 'customer')) + ':' + doc.payeeId : '';
    const og = (lbl, kind, list) => list.length ? `<optgroup label="${lbl}">${list.map(p => `<option value="${kind}:${p.id}" ${kind + ':' + p.id === cur ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</optgroup>` : '';
    payeeSel = field(isDep ? 'Diterima dari (opsional)' : 'Penerima pembayaran', `<select class="input" name="payee"><option value="">—</option>${og('Pemasok', 'vendor', activeOnly(DB.vendors, doc.payeeId))}${og('Pelanggan', 'customer', activeOnly(DB.customers, doc.payeeId))}</select>`);
  }
  const termsSel = field('Syarat', `<select class="input" name="terms">${TERMS.map(([d, l]) => `<option value="${d}" ${+doc.terms === d ? 'selected' : ''}>${l}</option>`).join('')}</select>`);
  const headFields = isBill ? `${termsSel}
      ${field('Tanggal tagihan', `<input class="input" type="date" name="date" value="${doc.date}">`)}
      ${field('Jatuh tempo', `<input class="input" type="date" name="dueDate" value="${doc.dueDate}">`)}
      ${field('No. Tagihan', `<input class="input" name="number" value="${esc(doc.number)}" placeholder="No. dari pemasok">`)}`
    : isPO ? `
      ${field('Tanggal PO', `<input class="input" type="date" name="date" value="${doc.date}">`)}
      ${field('Tanggal kirim diharapkan', `<input class="input" type="date" name="dueDate" value="${doc.dueDate}">`)}
      ${field('No. PO', `<input class="input" name="number" value="${esc(doc.number)}">`)}
      ${field('Status', `<select class="input" name="status"><option value="open" ${doc.status !== 'closed' ? 'selected' : ''}>Terbuka</option><option value="closed" ${doc.status === 'closed' ? 'selected' : ''}>Ditutup</option></select>`)}`
    : isVC ? `
      ${field('Tanggal', `<input class="input" type="date" name="date" value="${doc.date}">`)}
      ${field('No. Kredit', `<input class="input" name="number" value="${esc(doc.number)}">`)}`
    : isDep ? `
      ${field('Setor ke akun', `<select class="input" name="depositAcct">${acctOptions(doc.depositAcct, isPayAcct, null)}</select>`)}
      ${field('Tanggal', `<input class="input" type="date" name="date" value="${doc.date}">`)}
      ${field('No. Referensi', `<input class="input" name="number" value="${esc(doc.number)}">`)}`
    : `
      ${field('Akun pembayaran', `<select class="input" name="payAcct">${acctOptions(doc.payAcct, isPayAcct, null)}</select>`)}
      ${field('Tanggal pembayaran', `<input class="input" type="date" name="date" value="${doc.date}">`)}
      ${field('Metode', `<select class="input" name="method">${PAY_METHODS.map(p => `<option ${p === doc.method ? 'selected' : ''}>${p}</option>`).join('')}</select>`)}
      ${field('No. Referensi', `<input class="input" name="number" value="${esc(doc.number)}">`)}`;
  const pphSel = (isBill || isExp || isVC) ? field('PPh dipotong', `<select class="input" name="pphType"><option value="">Tidak ada</option>${Object.entries(PPH_TYPES).map(([k, v]) => `<option value="${k}" ${doc.pphType === k ? 'selected' : ''}>${v.label}</option>`).join('')}</select>`) +
    `<label class="field" data-pphrate ${doc.pphType ? '' : 'hidden'}><span>Tarif PPh (%)</span><input class="input num" type="number" step="any" min="0" name="pphRate" value="${num(doc.pphRate) || ''}"></label>` : '';
  const bigLabel = isBill ? 'SALDO TERUTANG' : isPO ? 'TOTAL PO' : isVC ? 'SISA KREDIT' : 'JUMLAH';
  const body = `<form class="txn-form" onsubmit="return false">${reconBanner(type, id)}
    <div class="txn-top">
      <div class="grid g4">${payeeSel}${isExp ? '<div data-acctbal class="muted small" style="align-self:end;padding-bottom:10px"></div>' : ''}${isPO ? field('Alamat kirim', `<input class="input" name="shipTo" value="${esc(doc.shipTo ?? DB.company.address.split('\n')[0] ?? '')}">`) : ''}</div>
      <div class="balance-box"><span>${bigLabel}</span><strong data-bigtotal>Rp 0</strong></div>
    </div>
    <div class="grid g5">${headFields}</div>
    <div class="grid g5">${curFields(doc)}${classFields(doc)}${pphSel}${formExtFields(type, doc)}</div>
    <h3 class="section-title">${isDep ? 'Rincian setoran' : 'Rincian kategori / item'}</h3>
    <table class="table lines">
      <thead><tr><th class="ln">#</th><th style="width:28%">${isDep ? 'Akun' : 'Kategori / Produk'}</th><th>Deskripsi</th><th class="num" style="width:90px">Kuantitas</th><th class="num" style="width:150px">Harga</th><th class="num" style="width:150px">Jumlah</th>${showTax ? '<th class="center" style="width:60px" title="Kena PPN Masukan">PPN</th>' : ''}<th style="width:40px"></th></tr></thead>
      <tbody data-lines>${doc.lines.map(lineRow).join('')}</tbody>
    </table>
    <div class="line-actions"><button class="btn sm" type="button" data-add-line>Tambah baris</button><button class="btn sm ghost" type="button" data-clear-lines>Hapus semua baris</button></div>
    <div class="txn-bottom">
      <div class="notes">${field(isPO ? 'Pesan untuk pemasok' : 'Memo', `<textarea class="input" name="memo" rows="3">${esc(doc.memo)}</textarea>`)}${attachBox()}</div>
      <div class="totals">
        ${showTax ? `<div><span>Subtotal</span><b data-t="subtotal"></b></div><div><span>PPN Masukan <input class="input xs num" type="number" step="any" min="0" name="taxRate" value="${num(doc.taxRate)}"> %</span><b data-t="tax"></b></div>` : ''}
        <div class="grand"><span>Total</span><b data-t="total"></b></div>
        <div data-pphrow ${doc.pphType ? '' : 'hidden'}><span data-pphlbl>PPh dipotong</span><b data-t="pph"></b></div>
        <div class="grand" data-pphrow ${doc.pphType ? '' : 'hidden'}><span>${isExp ? 'Dibayar' : 'Terutang ke pemasok'}</span><b data-t="payable"></b></div>
        <div class="muted small" data-t="home"></div>
        ${isVC ? `<div><span>Diterapkan</span><b data-t="applied"></b></div><div class="grand"><span>Sisa kredit</span><b data-t="left"></b></div>` : ''}
      </div>
    </div>
    ${isVC ? `<h3 class="section-title">Terapkan ke tagihan</h3><div data-apply></div>` : ''}
  </form>`;
  const paid = isBill && !isNew ? paidOn('bill', id) : 0;
  const extra = !isNew ? (isBill && billBalance(src) > 0 ? `<button class="btn ghost" data-act="pay">Bayar tagihan</button>` : '') +
    (isPO && doc.status !== 'closed' ? `<button class="btn ghost" data-act="to-bill">Buat tagihan</button>` : '') +
    moreMenu([isPO && ['print', 'Cetak / PDF'], isPO && ['email', 'Kirim ke pemasok'], ['bill', 'expense', 'deposit'].includes(type) && ['recur', 'Jadikan berulang'], ['copy', 'Duplikat'], ['history', 'Riwayat perubahan']]) : '';
  const m = openModal({ title: TXN_TYPES[type].label + (isNew ? '' : ' ' + esc(doc.number || '')), size: 'full', body, footer: txnFooter(isNew, extra) });
  const f = $('form', m.el), tb = $('[data-lines]', f), applyBox = $('[data-apply]', f);
  const getAtt = bindAttach(f, doc.attachments);
  const collectLines = () => $$('tr[data-line]', tb).map(tr => {
    const ref = $('[name=ref]', tr).value;
    const l = { acct: ref.startsWith('a:') ? ref.slice(2) : '', itemId: ref.startsWith('i:') ? ref.slice(2) : '', desc: $('[name=desc]', tr).value.trim(), qty: num($('[name=qty]', tr).value), rate: num($('[name=rate]', tr).value), ...readLineMeta(tr) };
    const tx = $('[name=taxable]', tr); if (tx && tx.checked) l.taxable = true;
    return l;
  });
  const curDoc = () => ({ lines: collectLines(), taxRate: f.taxRate ? num(f.taxRate.value) : 0, pphType: f.pphType?.value || '', pphRate: f.pphRate ? num(f.pphRate.value) : 0, currency: formCur(f) });
  const recalc = () => {
    const cur = formCur(f), M = v => moneyC(v, cur);
    $$('tr[data-line]', tb).forEach(tr => $('.amt', tr).textContent = moneyC(num($('[name=qty]', tr).value) * num($('[name=rate]', tr).value), cur, false));
    const t = purchaseTotals(curDoc());
    if ($('[data-t=subtotal]', f)) { $('[data-t=subtotal]', f).textContent = M(t.subtotal); $('[data-t=tax]', f).textContent = M(t.tax); }
    $('[data-t=total]', f).textContent = M(t.total);
    $('[data-t=pph]', f).textContent = '-' + M(t.pph); $('[data-t=payable]', f).textContent = M(t.payable);
    if (f.pphType) { $$('[data-pphrow]', f).forEach(x => x.hidden = !f.pphType.value); $('[data-pphlbl]', f).textContent = (PPH_TYPES[f.pphType.value]?.label || 'PPh') + ' dipotong'; }
    $('[data-t=home]', f).textContent = cur !== HOME_CUR && f.fxRate && num(f.fxRate.value) ? '≈ ' + money(t.payable * num(f.fxRate.value)) : '';
    let big = isBill ? t.payable - paid : isPO ? t.total : t.payable;
    if (isVC) { const ap = sum(readApplied(applyBox), a => a.amount); $('[data-t=applied]', f).textContent = M(ap); $('[data-t=left]', f).textContent = M(t.payable - ap); big = t.payable - ap; }
    $('[data-bigtotal]', f).textContent = M(big);
    const ab = $('[data-acctbal]', f);
    if (ab) ab.textContent = 'Saldo akun: ' + money(acctBalance(f.payAcct.value));
  };
  const drawApply = pre => { if (applyBox) { applyBox.innerHTML = applyTable('vendor', f.vendorId.value, formCur(f), src, pre); recalc(); } };
  if (applyBox) bindApplyTable(applyBox, recalc, inp => round2(purchaseTotals(curDoc()).payable - sum(readApplied(applyBox).filter(a => a.docId !== inp.dataset.pay), a => a.amount)));
  const renumber = () => $$('tr[data-line]', tb).forEach((tr, i) => $('.ln', tr).textContent = i + 1);
  f.addEventListener('input', e => { if (!e.target.closest('[data-apply]')) recalc(); });
  f.addEventListener('change', e => {
    if (e.target.closest('[data-apply]')) return;
    if (e.target.name === 'ref' && e.target.value.startsWith('i:')) {
      const it = getItem(e.target.value.slice(2)), tr = e.target.closest('tr');
      if (it) { $('[name=desc]', tr).value = it.name; $('[name=rate]', tr).value = formCur(f) !== HOME_CUR && num(f.fxRate.value) ? round2((it.cost || 0) / num(f.fxRate.value)) : it.cost || 0; }
    }
    if (e.target.name === 'pphType') { $('[data-pphrate]', f).hidden = !e.target.value; f.pphRate.value = e.target.value ? PPH_TYPES[e.target.value].rate : ''; }
    recalc();
  });
  f.addEventListener('click', e => {
    if (e.target.closest('[data-add-line]')) { tb.insertAdjacentHTML('beforeend', lineRow({ qty: 1, rate: 0 }, 0)); renumber(); recalc(); }
    if (e.target.closest('[data-clear-lines]')) { tb.innerHTML = lineRow({ qty: 1, rate: 0 }, 0) + lineRow({ qty: 1, rate: 0 }, 1); recalc(); }
    const d = e.target.closest('[data-del-line]');
    if (d) { if ($$('tr[data-line]', tb).length > 1) d.closest('tr').remove(); renumber(); recalc(); }
  });
  bindCur(f, () => { drawApply(); recalc(); });
  formExtBind(type, { f, m, doc, isNew, recalc });
  if (vendorDoc) {
    bindPartyNew(f, s => {
      const v = getVendor(s.value); if (!v) return;
      setCur(f, v.currency);
      if (isBill) { f.terms.value = String(v.terms ?? 30); f.dueDate.value = addDays(f.date.value, num(f.terms.value)); }
      drawApply();
    });
    if (isBill) {
      f.terms.addEventListener('change', () => f.dueDate.value = addDays(f.date.value, num(f.terms.value)));
      f.date.addEventListener('change', () => f.dueDate.value = addDays(f.date.value, num(f.terms.value)));
    }
  }
  drawApply(preset.docId);
  recalc();
  if (!isNew) {
    $('[data-act=delete]', m.el).onclick = () => handleDelete(m, type, id);
    bindMore(m, type, id, doc);
    const p = $('[data-act=pay]', m.el); if (p) p.onclick = () => { m.close(); openPaymentForm('billPayment', null, { vendorId: doc.vendorId, docId: id }); };
    const tb2 = $('[data-act=to-bill]', m.el); if (tb2) tb2.onclick = () => { m.close(); convertPO(id); };
  }
  bindSave(m, type, () => {
    const d = formData(f);
    const lines = collectLines().filter(l => (l.acct || l.itemId) || l.rate);
    if (!lines.length) { toast('Tambahkan minimal satu baris', 'err'); return null; }
    if (lines.some(l => !l.acct && !l.itemId)) { toast('Setiap baris harus memiliki kategori/akun', 'err'); return null; }
    const out = Object.assign(src ? structuredClone(src) : (preset._doc ? structuredClone(doc) : {}), { number: (d.number || '').trim(), date: d.date, memo: d.memo, lines, attachments: getAtt() });
    if (!src && preset._doc) { delete out.id; delete out.dueDate; }
    if (isNew && doc.poId) out.poId = doc.poId;
    if (!readCur(f, out)) return null;
    readClassFields(f, out);
    if (showTax) out.taxRate = num(d.taxRate);
    if (f.pphType) { out.pphType = d.pphType; out.pphRate = d.pphType ? num(d.pphRate) : 0; }
    if (vendorDoc) {
      if (!d.vendorId) { toast('Pilih pemasok terlebih dahulu', 'err'); return null; }
      out.vendorId = d.vendorId;
      if (isBill) {
        Object.assign(out, { terms: num(d.terms), dueDate: d.dueDate });
        if (purchaseTotal(out) < paid) { toast('Total tagihan tidak boleh lebih kecil dari yang sudah dibayar', 'err'); return null; }
      }
      if (isPO) Object.assign(out, { dueDate: d.dueDate, status: d.status, shipTo: d.shipTo });
      if (isVC) {
        out.applied = readApplied(applyBox);
        if (sum(out.applied, a => a.amount) > purchaseTotals(out).payable + 0.004) { toast('Jumlah yang diterapkan melebihi total kredit', 'err'); return null; }
      }
    } else {
      const [pt, pid] = (d.payee || ':').split(':');
      Object.assign(out, { payeeType: pt || '', payeeId: pid || '' });
      if (isDep) out.depositAcct = d.depositAcct; else { out.payAcct = d.payAcct; out.method = d.method; }
    }
    if (!formExtRead(type, f, out, doc)) return null;
    return out;
  }, () => openPurchaseForm(type, null, {}), {
    after: async saved => {
      await formExtAfter(type, saved, isNew, src);
      if (isBill && isNew && saved.poId) {
        const po = getTxn('purchaseOrder', saved.poId);
        if (po) await putRecord('purchaseOrders', Object.assign({}, po, { status: 'closed', billId: saved.id }));
      }
    }
  });
  return m;
}

/* =========================================================
   Penerimaan pembayaran & Pembayaran tagihan
   (jumlah melebihi yang diterapkan → kredit/uang muka)
   ========================================================= */
function openPaymentForm(type, id, preset = {}) {
  const isNew = !id;
  const isRcv = type === 'payment';
  const kind = isRcv ? 'customer' : 'vendor';
  const partyKey = isRcv ? 'customerId' : 'vendorId';
  const acctKey = isRcv ? 'depositAcct' : 'payAcct';
  const src = id ? getTxn(type, id) : null;
  if (id && !src) { toast('Transaksi tidak ditemukan', 'err'); return; }
  const doc = src ? structuredClone(src) : { number: nextNumber(type), date: todayISO(), [partyKey]: preset[partyKey] || '', [acctKey]: firstBank(), method: 'Transfer Bank', memo: '', applied: [], currency: HOME_CUR, fxRate: 1 };
  if (isNew && doc[partyKey]) { const p = isRcv ? getCustomer(doc[partyKey]) : getVendor(doc[partyKey]); if (p?.currency && p.currency !== HOME_CUR) { doc.currency = p.currency; doc.fxRate = curRate(p.currency); } }
  const hasPph = isRcv && (doc.applied || []).some(a => num(a.pph));
  const body = `<form class="txn-form" onsubmit="return false">${reconBanner(type, id)}
    <div class="txn-top">
      <div class="grid g4">
        ${field(isRcv ? 'Pelanggan' : 'Pemasok', partySelect(partyKey, kind, doc[partyKey]))}
        ${field('Jumlah ' + (isRcv ? 'diterima' : 'dibayar'), `<input class="input num" type="number" step="any" min="0" name="amount" placeholder="0" value="${src ? paymentAmount(src) : ''}">`)}
        ${isRcv ? `<label class="check" style="align-self:end;padding-bottom:10px"><input type="checkbox" name="withPph" ${hasPph ? 'checked' : ''}> Pelanggan memotong PPh</label>` : ''}
      </div>
      <div class="balance-box"><span>JUMLAH ${isRcv ? 'DITERIMA' : 'DIBAYAR'}</span><strong data-bigtotal>Rp 0</strong></div>
    </div>
    <div class="grid g5">
      ${field('Tanggal pembayaran', `<input class="input" type="date" name="date" value="${doc.date}">`)}
      ${field('Metode pembayaran', `<select class="input" name="method">${PAY_METHODS.map(p => `<option ${p === doc.method ? 'selected' : ''}>${p}</option>`).join('')}</select>`)}
      ${field(isRcv ? 'Setor ke' : 'Bayar dari', `<select class="input" name="${acctKey}">${acctOptions(doc[acctKey], isPayAcct, null)}</select>`)}
      ${field('No. Referensi', `<input class="input" name="number" value="${esc(doc.number)}">`)}
    </div>
    <div class="grid g5">${curFields(doc)}${classFields(doc)}</div>
    <h3 class="section-title">${isRcv ? 'Faktur terbuka' : 'Tagihan terbuka'}</h3>
    <div data-docs></div>
    <div data-credits class="muted small"></div>
    <div class="txn-bottom"><div class="notes">${field('Memo', `<textarea class="input" name="memo" rows="2">${esc(doc.memo)}</textarea>`)}${attachBox()}</div>
    <div class="totals"><div><span>Diterapkan</span><b data-t="applied"></b></div>${isRcv ? '<div data-pphtot hidden><span>PPh dipotong</span><b data-t="pph"></b></div>' : ''}<div class="grand"><span>${isRcv ? 'Kredit untuk pelanggan' : 'Uang muka ke pemasok'}</span><b data-t="unapplied"></b></div><div class="muted small" data-t="home"></div></div></div>
  </form>`;
  const m = openModal({ title: TXN_TYPES[type].label + (isNew ? '' : ' ' + esc(doc.number)), size: 'full', body, footer: txnFooter(isNew) });
  const f = $('form', m.el), box = $('[data-docs]', f);
  const getAtt = bindAttach(f, doc.attachments);
  let amountTouched = !!src && paymentAmount(src) > sum(src.applied || [], a => a.amount) + 0.004;
  const withPph = () => isRcv && f.withPph.checked;
  const recalc = () => {
    const cur = formCur(f), M = v => moneyC(v, cur);
    const ap = sum($$('input[data-pay]', box), i => num(i.value));
    const pph = sum($$('input[data-pph]', box), i => num(i.value));
    if (!amountTouched && document.activeElement !== f.amount) f.amount.value = ap || '';
    const amt = num(f.amount.value);
    $('[data-t=applied]', f).textContent = M(ap);
    if (isRcv) { $('[data-pphtot]', f).hidden = !withPph(); $('[data-t=pph]', f).textContent = M(pph); }
    const un = round2(amt - ap);
    $('[data-t=unapplied]', f).innerHTML = un < -0.004 ? `<span class="neg">${M(un)}</span>` : M(Math.max(0, un));
    $('[data-bigtotal]', f).textContent = M(amt);
    $('[data-t=home]', f).textContent = cur !== HOME_CUR && num(f.fxRate.value) ? '≈ ' + money(amt * num(f.fxRate.value)) : '';
  };
  const renderDocs = (preselect) => {
    const pid = f[partyKey].value, cur = formCur(f);
    const cr = pid ? availableCredits(kind, pid).filter(c => !src || c.d.id !== src.id) : [];
    $('[data-credits]', f).innerHTML = cr.length ? `${icon('help', 14)} ${isRcv ? 'Pelanggan' : 'Pemasok'} ini memiliki kredit ${cr.map(c => `<a href="#" data-open="${c.type}" data-id="${c.d.id}">${moneyC(c.amount, curOf(c.d))}</a>`).join(', ')} — terapkan dengan membuka dokumen kredit tersebut.` : '';
    if (!pid) { box.innerHTML = `<div class="empty">Pilih ${isRcv ? 'pelanggan' : 'pemasok'} untuk melihat dokumen terbuka.</div>`; recalc(); return; }
    const coll = isRcv ? DB.invoices : DB.bills;
    const mine = Object.fromEntries((src?.applied || []).map(a => [a.docId, a]));
    const rows = coll.filter(d => d[partyKey] === pid && curOf(d) === cur).map(d => {
      const total = isRcv ? salesTotals(d).total : purchaseTotal(d);
      const mineAmt = mine[d.id] ? num(mine[d.id].amount) + num(mine[d.id].pph) + num(mine[d.id].ppn) : 0;
      const open = round2((isRcv ? invoiceBalance(d) : billBalance(d)) + mineAmt);
      return { d, total, open, cur: mine[d.id] ? num(mine[d.id].amount) : 0, pph: mine[d.id] ? num(mine[d.id].pph) : 0 };
    }).filter(x => x.open > 0.004).sort((a, b) => a.d.date.localeCompare(b.d.date));
    if (!rows.length) { box.innerHTML = `<div class="empty">Tidak ada ${isRcv ? 'faktur' : 'tagihan'} terbuka${cur !== HOME_CUR ? ' dalam ' + cur : ''} untuk ${esc(partyName(kind, pid))}. Jumlah yang dimasukkan akan dicatat sebagai ${isRcv ? 'kredit/uang muka pelanggan' : 'uang muka ke pemasok'}.</div>`; recalc(); return; }
    box.innerHTML = `<table class="table"><thead><tr><th style="width:40px"></th><th>Deskripsi</th><th>Jatuh tempo</th><th class="num">Jumlah asli</th><th class="num">Saldo terbuka</th>${isRcv ? '<th class="num pphcol" style="width:150px">PPh dipotong</th>' : ''}<th class="num" style="width:180px">Pembayaran</th></tr></thead><tbody>
      ${rows.map(r => {
        const v = r.cur || (preselect && preselect === r.d.id ? r.open : 0);
        return `<tr><td><input type="checkbox" data-chk="${r.d.id}" ${v ? 'checked' : ''}></td>
        <td>${isRcv ? 'Faktur' : 'Tagihan'} #${esc(r.d.number)} <span class="muted">(${fmtDate(r.d.date)})</span></td>
        <td>${fmtDate(r.d.dueDate)}</td><td class="num">${moneyC(r.total, cur)}</td><td class="num">${moneyC(r.open, cur)}</td>
        ${isRcv ? `<td class="num pphcol"><input class="input num" type="number" step="any" min="0" data-pph="${r.d.id}" value="${r.pph || ''}"></td>` : ''}
        <td class="num"><input class="input num" type="number" step="any" min="0" data-pay="${r.d.id}" data-open="${r.open}" value="${v || ''}"></td></tr>`;
      }).join('')}</tbody></table>`;
    box.classList.toggle('show-pph', withPph());
    recalc();
  };
  const capOf = inp => { const p = $(`[data-pph="${inp.dataset.pay}"]`, box); return round2(num(inp.dataset.open) - (p ? num(p.value) : 0)); };
  box.addEventListener('change', e => {
    const c = e.target.closest('[data-chk]');
    if (c) { const inp = $(`[data-pay="${c.dataset.chk}"]`, box); inp.value = c.checked ? capOf(inp) : ''; if (!c.checked) { const p = $(`[data-pph="${c.dataset.chk}"]`, box); if (p) p.value = ''; } recalc(); }
  });
  box.addEventListener('input', e => {
    const inp = e.target.closest('[data-pay]'), pp = e.target.closest('[data-pph]');
    if (pp) { const pay = $(`[data-pay="${pp.dataset.pph}"]`, box); if (num(pp.value) > num(pay.dataset.open)) pp.value = pay.dataset.open; if (num(pay.value) > capOf(pay)) pay.value = capOf(pay); recalc(); }
    if (inp) { if (num(inp.value) > capOf(inp)) inp.value = capOf(inp); $(`[data-chk="${inp.dataset.pay}"]`, box).checked = num(inp.value) > 0; recalc(); }
  });
  f.amount.addEventListener('input', () => {
    amountTouched = true;
    let left = num(f.amount.value);
    $$('input[data-pay]', box).forEach(inp => { const a = Math.min(left, capOf(inp)); inp.value = a > 0 ? round2(a) : ''; $(`[data-chk="${inp.dataset.pay}"]`, box).checked = a > 0; left = round2(left - Math.max(a, 0)); });
    recalc();
  });
  if (isRcv) f.withPph.addEventListener('change', () => { box.classList.toggle('show-pph', withPph()); if (!withPph()) $$('input[data-pph]', box).forEach(i => i.value = ''); recalc(); });
  bindCur(f, () => renderDocs());
  bindPartyNew(f, s => { const p = isRcv ? getCustomer(s.value) : getVendor(s.value); setCur(f, p?.currency); renderDocs(); });
  renderDocs(preset.docId);
  if (!isNew) $('[data-act=delete]', m.el).onclick = () => handleDelete(m, type, id);
  bindSave(m, type, () => {
    const d = formData(f);
    if (!d[partyKey]) { toast(`Pilih ${isRcv ? 'pelanggan' : 'pemasok'} terlebih dahulu`, 'err'); return null; }
    const applied = $$('input[data-pay]', box).map(i => { const a = { docId: i.dataset.pay, amount: round2(num(i.value)) }; const p = $(`[data-pph="${i.dataset.pay}"]`, box); if (p && withPph() && num(p.value)) a.pph = round2(num(p.value)); const was = (doc.applied || []).find(x => x.docId === a.docId); if (was?.ppn) a.ppn = was.ppn; if (was?.pphAcct && a.pph) a.pphAcct = was.pphAcct; return a; }).filter(a => a.amount > 0 || a.pph || a.ppn);
    const amount = round2(num(d.amount));
    if (!(amount > 0) && !applied.length) { toast('Masukkan jumlah pembayaran', 'err'); return null; }
    if (amount < sum(applied, a => a.amount) - 0.004) { toast('Jumlah pembayaran lebih kecil dari total yang diterapkan', 'err'); return null; }
    const out = Object.assign(src ? structuredClone(src) : {}, { number: d.number.trim(), date: d.date, [partyKey]: d[partyKey], [acctKey]: d[acctKey], method: d.method, memo: d.memo, applied, amount, attachments: getAtt() });
    if (!readCur(f, out)) return null;
    readClassFields(f, out);
    return out;
  }, () => openPaymentForm(type, null, {}));
  return m;
}

/* =========================================================
   Jurnal Umum
   ========================================================= */
function openJournalForm(id, preset = {}) {
  const isNew = !id;
  const src = id ? getTxn('journal', id) : null;
  const doc = src ? structuredClone(src) : Object.assign({ memo: '', lines: [] }, preset._doc ? structuredClone(preset._doc) : {}, { number: nextNumber('journal'), date: todayISO() });
  while (doc.lines.length < 2) doc.lines.push({ acct: '', debit: 0, credit: 0, desc: '' });
  const parties = [...DB.customers.map(c => ({ ...c, k: 'Pelanggan' })), ...DB.vendors.map(v => ({ ...v, k: 'Pemasok' }))];
  const lineRow = (l, i) => `<tr data-line ${l.assetId ? `data-asset="${esc(l.assetId)}"` : ''}>
    <td class="ln">${i + 1}</td>
    <td><select class="input" name="acct">${acctOptions(l.acct, () => true, 'Pilih akun')}</select></td>
    <td class="num"><input class="input num" type="number" step="any" min="0" name="debit" value="${num(l.debit) || ''}"></td>
    <td class="num"><input class="input num" type="number" step="any" min="0" name="credit" value="${num(l.credit) || ''}"></td>
    <td><input class="input" name="desc" value="${esc(l.desc)}"></td>
    <td><select class="input" name="partyId"><option value="">—</option>${parties.map(p => `<option value="${p.id}" ${p.id === l.partyId ? 'selected' : ''}>${esc(p.name)} (${p.k})</option>`).join('')}</select></td>
    <td><button class="icon-btn" data-del-line>${icon('trash', 16)}</button></td></tr>`;
  const body = `<form class="txn-form" onsubmit="return false">${reconBanner('journal', id)}
    <div class="grid g5">
      ${field('Tanggal jurnal', `<input class="input" type="date" name="date" value="${doc.date}">`)}
      ${field('No. Jurnal', `<input class="input" name="number" value="${esc(doc.number)}">`)}
      ${classFields(doc)}
    </div>
    ${doc.depMonth ? `<div class="alert info">Jurnal penyusutan otomatis untuk ${esc(doc.depMonth)} — dikelola dari <a href="#/assets">Aset Tetap</a>.</div>` : ''}
    <table class="table lines"><thead><tr><th class="ln">#</th><th style="width:28%">Akun</th><th class="num" style="width:150px">Debit</th><th class="num" style="width:150px">Kredit</th><th>Deskripsi</th><th style="width:20%">Nama</th><th style="width:40px"></th></tr></thead>
    <tbody data-lines>${doc.lines.map(lineRow).join('')}</tbody>
    <tfoot><tr><td></td><td class="right"><b>Total</b></td><td class="num" data-t="dr"></td><td class="num" data-t="cr"></td><td colspan="3" data-t="diff"></td></tr></tfoot></table>
    <div class="line-actions"><button class="btn sm" type="button" data-add-line>Tambah baris</button></div>
    <div class="txn-bottom"><div class="notes">${field('Memo', `<textarea class="input" name="memo" rows="2">${esc(doc.memo)}</textarea>`)}${attachBox()}</div></div>
  </form>`;
  const m = openModal({ title: 'Jurnal Umum' + (isNew ? '' : ' ' + esc(doc.number)), size: 'full', body, footer: txnFooter(isNew, !isNew ? moreMenu([['recur', 'Jadikan berulang'], ['copy', 'Duplikat'], ['history', 'Riwayat perubahan']]) : '') });
  const f = $('form', m.el), tb = $('[data-lines]', f);
  const getAtt = bindAttach(f, doc.attachments);
  const srcLines = doc.lines;
  const collect = () => $$('tr[data-line]', tb).map((tr, i) => { const l = { acct: $('[name=acct]', tr).value, debit: round2(num($('[name=debit]', tr).value)), credit: round2(num($('[name=credit]', tr).value)), desc: $('[name=desc]', tr).value.trim(), partyId: $('[name=partyId]', tr).value }; if (tr.dataset.asset) l.assetId = tr.dataset.asset; return l; });
  const recalc = () => {
    const L = collect(), dr = sum(L, l => l.debit), cr = sum(L, l => l.credit);
    $('[data-t=dr]', f).textContent = money(dr); $('[data-t=cr]', f).textContent = money(cr);
    $('[data-t=diff]', f).innerHTML = round2(dr - cr) ? `<span class="neg">Selisih ${money(dr - cr)}</span>` : '<span class="pos">Seimbang ✓</span>';
  };
  f.addEventListener('input', e => {
    const tr = e.target.closest('tr[data-line]');
    if (tr && e.target.name === 'debit' && num(e.target.value)) $('[name=credit]', tr).value = '';
    if (tr && e.target.name === 'credit' && num(e.target.value)) $('[name=debit]', tr).value = '';
    recalc();
  });
  f.addEventListener('click', e => {
    if (e.target.closest('[data-add-line]')) {
      const L = collect(), diff = round2(sum(L, l => l.debit) - sum(L, l => l.credit));
      tb.insertAdjacentHTML('beforeend', lineRow({ debit: diff < 0 ? -diff : 0, credit: diff > 0 ? diff : 0 }, $$('tr[data-line]', tb).length)); recalc();
    }
    const d = e.target.closest('[data-del-line]');
    if (d) { if ($$('tr[data-line]', tb).length > 2) d.closest('tr').remove(); $$('tr[data-line]', tb).forEach((tr, i) => $('.ln', tr).textContent = i + 1); recalc(); }
  });
  recalc();
  if (!isNew) { $('[data-act=delete]', m.el).onclick = () => handleDelete(m, 'journal', id); bindMore(m, 'journal', id, doc); }
  bindSave(m, 'journal', () => {
    const d = formData(f);
    const lines = collect().filter(l => l.acct || l.debit || l.credit);
    if (lines.length < 2) { toast('Jurnal minimal memiliki 2 baris', 'err'); return null; }
    if (lines.some(l => !l.acct)) { toast('Setiap baris harus memiliki akun', 'err'); return null; }
    const dr = sum(lines, l => l.debit), cr = sum(lines, l => l.credit);
    if (round2(dr - cr) !== 0 || !dr) { toast('Total debit dan kredit harus sama', 'err'); return null; }
    return readClassFields(f, Object.assign(src ? structuredClone(src) : {}, { number: d.number.trim(), date: d.date, memo: d.memo, lines, attachments: getAtt() }));
  }, () => openJournalForm(null));
  return m;
}

/* =========================================================
   Transfer antar akun
   ========================================================= */
function openTransferForm(id, preset = {}) {
  const isNew = !id;
  const src = id ? getTxn('transfer', id) : null;
  const doc = src ? structuredClone(src) : Object.assign({ fromAcct: preset.fromAcct || firstBank(), toAcct: '', amount: '', memo: '' }, preset._doc ? structuredClone(preset._doc) : {}, { number: nextNumber('transfer'), date: todayISO() });
  const body = `<form class="txn-form narrow" onsubmit="return false">${reconBanner('transfer', id)}
    <div class="grid g2">
      ${field('Transfer dari akun', `<select class="input" name="fromAcct">${acctOptions(doc.fromAcct, isPayAcct)}</select>`)}
      ${field('Transfer ke akun', `<select class="input" name="toAcct">${acctOptions(doc.toAcct, a => isPayAcct(a) || ['oca', 'ocl', 'ltl', 'equity'].includes(a.type))}</select>`)}
      ${field('Jumlah transfer', `<input class="input num" type="number" step="any" min="0" name="amount" value="${doc.amount}">`)}
      ${field('Tanggal', `<input class="input" type="date" name="date" value="${doc.date}">`)}
      ${field('No. Referensi', `<input class="input" name="number" value="${esc(doc.number)}">`)}
    </div>
    ${field('Memo', `<textarea class="input" name="memo" rows="2">${esc(doc.memo)}</textarea>`)}
  </form>`;
  const m = openModal({ title: 'Transfer' + (isNew ? '' : ' ' + esc(doc.number)), size: 'lg', body, footer: txnFooter(isNew, !isNew ? moreMenu([['recur', 'Jadikan berulang']]) : '') });
  const f = $('form', m.el);
  if (!isNew) { $('[data-act=delete]', m.el).onclick = () => handleDelete(m, 'transfer', id); bindMore(m, 'transfer', id, doc); }
  bindSave(m, 'transfer', () => {
    const d = formData(f);
    if (!d.fromAcct || !d.toAcct) { toast('Pilih akun asal dan tujuan', 'err'); return null; }
    if (d.fromAcct === d.toAcct) { toast('Akun asal dan tujuan tidak boleh sama', 'err'); return null; }
    if (!(num(d.amount) > 0)) { toast('Masukkan jumlah transfer', 'err'); return null; }
    return Object.assign(src ? structuredClone(src) : {}, { number: d.number.trim(), date: d.date, fromAcct: d.fromAcct, toAcct: d.toAcct, amount: round2(num(d.amount)), memo: d.memo });
  }, () => openTransferForm(null));
  return m;
}

/* =========================================================
   Master data: pelanggan/pemasok, produk, akun
   ========================================================= */
const CONTACT_EXT = [];
function openContactForm(kind, id, onSaved) {
  const coll = kind === 'vendor' ? 'vendors' : 'customers';
  const label = kind === 'vendor' ? 'Pemasok' : 'Pelanggan';
  const src = id ? byId(coll, id) : null;
  const c = src ? { ...src } : { name: '', company: '', email: '', phone: '', address: '', npwp: '', terms: DB.company.defaultTerms, notes: '', active: true };
  const body = `<form onsubmit="return false" class="grid g2">
    ${field('Nama tampilan *', `<input class="input" name="name" value="${esc(c.name)}" required>`)}
    ${field('Nama perusahaan', `<input class="input" name="company" value="${esc(c.company)}">`)}
    ${field('Email', `<input class="input" type="email" name="email" value="${esc(c.email)}">`)}
    ${field('Telepon', `<input class="input" name="phone" value="${esc(c.phone)}">`)}
    ${field('Alamat', `<textarea class="input" name="address" rows="3">${esc(c.address)}</textarea>`, 'span2')}
    ${field('NPWP (16 digit)', `<input class="input" name="npwp" value="${esc(c.npwp)}">`)}
    ${kind === 'customer' ? field('NIK (bila tanpa NPWP)', `<input class="input" name="nik" value="${esc(c.nik || '')}">`) + field('NITKU (opsional)', `<input class="input" name="nitku" value="${esc(c.nitku || '')}" placeholder="NPWP + 6 digit kode tempat usaha">`) : ''}
    ${field('Syarat pembayaran', `<select class="input" name="terms">${TERMS.map(([d, l]) => `<option value="${d}" ${+c.terms === d ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
    ${companyCurrencies().length > 1 || (c.currency && c.currency !== HOME_CUR) ? field('Mata uang', `<select class="input" name="currency">${[...new Set([...companyCurrencies(), c.currency || HOME_CUR])].map(x => `<option ${x === (c.currency || HOME_CUR) ? 'selected' : ''}>${x}</option>`).join('')}</select>`) : ''}
    ${kind === 'customer' && DB.priceLists.length ? field('Daftar harga', `<select class="input" name="priceListId">${options(DB.priceLists, c.priceListId || '', { blank: 'Harga jual standar' })}</select>`) : ''}
    ${kind === 'customer' && DB.employees.some(e => e.commissionPct != null && e.commissionPct !== '') ? field('Sales penanggung jawab', `<select class="input" name="repId">${options(salesReps(c.repId), c.repId || '', { blank: '— Tidak ada —' })}</select>`) : ''}
    ${kind === 'vendor' ? field('Bank', `<input class="input" name="bankName" value="${esc(c.bankName || '')}" placeholder="BCA / Mandiri / BNI …">`) + field('No. rekening', `<input class="input" name="bankAcct" value="${esc(c.bankAcct || '')}" inputmode="numeric">`) + field('Atas nama rekening', `<input class="input" name="bankHolder" value="${esc(c.bankHolder || '')}">`) + field('Kode bank (untuk transfer antarbank)', `<input class="input" name="bankCode" value="${esc(c.bankCode || '')}" placeholder="mis. 014 BCA, 008 Mandiri">`) : ''}
    ${kind === 'customer' ? field('Batas kredit (Rp, kosong = tanpa batas)', `<input class="input num" type="number" min="0" step="any" name="creditLimit" value="${esc(c.creditLimit ?? '')}">`) + `<label class="check"><input type="checkbox" name="dunningOff" ${c.dunningOff ? 'checked' : ''}> Jangan kirim penagihan otomatis</label>` : ''}
    ${typeof GROUP_PEERS !== 'undefined' && (GROUP_PEERS.length || c.intercoCompanyId) ? field('Perusahaan dalam grup (antar-perusahaan)', `<select class="input" name="intercoCompanyId"><option value="">— Bukan perusahaan grup —</option>${[...GROUP_PEERS, ...(c.intercoCompanyId && !GROUP_PEERS.some(p => p.id === c.intercoCompanyId) ? [{ id: c.intercoCompanyId, name: '(tidak lagi dalam grup)' }] : [])].map(p => `<option value="${esc(p.id)}" ${p.id === c.intercoCompanyId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>`, 'span2') + `<p class="muted small span2">${kind === 'customer' ? 'Faktur ke pelanggan ini otomatis menjadi tagihan di perusahaan grup tersebut, dan pembayarannya di sana tercatat sebagai penerimaan di sini.' : 'Tagihan dari perusahaan grup dibuat otomatis saat mereka menerbitkan faktur.'}</p>` : ''}
    ${CONTACT_EXT.filter(x => x.kinds.includes(kind)).map(x => x.fields(c)).join('')}
    ${field('Catatan', `<textarea class="input" name="notes" rows="2">${esc(c.notes)}</textarea>`, 'span2')}
    ${src ? `<label class="check span2"><input type="checkbox" name="active" ${c.active !== false ? 'checked' : ''}> Aktif</label>` : ''}
  </form>`;
  const m = openModal({ title: (src ? 'Ubah ' : 'Tambah ') + label.toLowerCase(), size: 'lg', body, footer: `<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>` });
  const f = $('form', m.el);
  $('[data-ok]', m.el).onclick = async () => {
    const d = formData(f);
    if (!d.name.trim()) { toast('Nama wajib diisi', 'err'); f.name.focus(); return; }
    if (DB[coll].some(x => x.name.toLowerCase() === d.name.trim().toLowerCase() && x.id !== id)) { toast('Nama sudah digunakan', 'err'); return; }
    let out = Object.assign({}, src || { id: uid() }, { name: d.name.trim(), company: d.company, email: d.email, phone: d.phone, address: d.address, npwp: d.npwp, terms: num(d.terms), notes: d.notes, active: src ? d.active : true });
    if (kind === 'customer') Object.assign(out, { nik: (d.nik || '').trim(), nitku: (d.nitku || '').trim() });
    if (kind === 'customer' && 'priceListId' in d) out.priceListId = d.priceListId;
    if (kind === 'customer' && 'repId' in d) out.repId = d.repId;
    if (kind === 'vendor') Object.assign(out, { bankName: (d.bankName || '').trim(), bankAcct: (d.bankAcct || '').replace(/[^\d]/g, ''), bankHolder: (d.bankHolder || '').trim(), bankCode: (d.bankCode || '').trim() });
    if (kind === 'customer') { out.creditLimit = d.creditLimit === '' || d.creditLimit == null ? null : Math.max(0, num(d.creditLimit)); out.dunningOff = !!d.dunningOff; }
    for (const x of CONTACT_EXT) if (x.kinds.includes(kind)) x.read(f, out);
    if (d.currency) out.currency = d.currency;
    if ('intercoCompanyId' in d) out.intercoCompanyId = d.intercoCompanyId || '';
    try { out = await putRecord(coll, out); } catch (e) { toast(errMsg(e), 'err'); return; }
    toast(label + ' tersimpan'); m.close();
    if (onSaved) onSaved(out); else refresh();
  };
}

function openItemForm(id, onSaved) {
  const src = id ? getItem(id) : null;
  const it = src ? { ...src } : { name: '', sku: '', type: 'service', desc: '', price: 0, cost: 0, incomeAcct: sysAcct('income')?.id, expenseAcct: sysAcct('cogs')?.id, qtyStart: 0, taxable: true, active: true };
  const body = `<form onsubmit="return false" class="grid g2">
    ${field('Jenis', `<select class="input" name="type"><option value="inventory" ${it.type === 'inventory' ? 'selected' : ''}>Persediaan (stok dilacak)</option><option value="noninventory" ${it.type === 'noninventory' ? 'selected' : ''}>Non-persediaan</option><option value="service" ${it.type === 'service' ? 'selected' : ''}>Jasa / Layanan</option><option value="bundle" ${it.type === 'bundle' ? 'selected' : ''}>Paket / rakitan (terdiri dari beberapa produk)</option></select>`, 'span2')}
    ${field('Nama *', `<input class="input" name="name" value="${esc(it.name)}">`)}
    ${field('SKU / Kode', `<input class="input" name="sku" value="${esc(it.sku)}">`)}
    ${field('Deskripsi penjualan', `<textarea class="input" name="desc" rows="2">${esc(it.desc)}</textarea>`, 'span2')}
    ${field('Harga jual', `<input class="input num" type="number" step="any" name="price" value="${it.price}">`)}
    ${field('Akun pendapatan', `<select class="input" name="incomeAcct">${acctOptions(it.incomeAcct, a => ['income', 'oi'].includes(a.type), null)}</select>`)}
    ${field('Harga beli / HPP per unit', `<input class="input num" type="number" step="any" name="cost" value="${it.cost}">`)}
    ${field('Akun beban / HPP', `<select class="input" name="expenseAcct">${acctOptions(it.expenseAcct, a => ['cogs', 'expense', 'oe'].includes(a.type), null)}</select>`)}
    <div data-inv class="span2 grid g2" style="padding:0">${field('Stok awal', `<input class="input num" type="number" step="any" name="qtyStart" value="${it.qtyStart}" ${src && src.type === 'inventory' ? '' : ''}>`)}
      <div class="muted small" style="align-self:end;padding-bottom:10px">${src && src.type === 'inventory' ? 'Stok saat ini: <b>' + qtyOnHand(src) + '</b>' + (DB.warehouses.length > 1 ? ' (stok awal masuk ke ' + esc(whName(defaultWh())) + ')' : '') : 'Nilai stok awal sebaiknya dicatat lewat jurnal saldo awal.'}</div>
      ${field('Stok minimum (titik pesan ulang)', `<input class="input num" type="number" step="any" min="0" name="reorder" value="${num(it.reorder) || ''}" placeholder="5">`)}<div></div></div>
    <div data-bundle class="span2">${bundleEditor(it)}</div>
    ${ITEM_EXT.map(x => x.fields ? x.fields(it, src) : '').join('')}
    ${field('Kode barang/jasa Coretax', `<input class="input" name="coretaxCode" value="${esc(it.coretaxCode || '')}" placeholder="mis. 000000">`)}
    ${field('Satuan (Coretax)', `<input class="input" name="unit" value="${esc(it.unit || '')}" placeholder="UM.0018 (Pcs)">`)}
    <label class="check"><input type="checkbox" name="taxable" ${it.taxable !== false ? 'checked' : ''}> Kena pajak (${esc(DB.company.taxName)})</label>
    ${src ? `<label class="check"><input type="checkbox" name="active" ${it.active !== false ? 'checked' : ''}> Aktif</label>` : ''}
  </form>`;
  const m = openModal({ title: src ? 'Ubah produk/layanan' : 'Produk/layanan baru', size: 'lg', body, footer: `<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>` });
  const f = $('form', m.el);
  const sync = () => { $('[data-inv]', f).style.display = f.type.value === 'inventory' ? '' : 'none'; $('[data-bundle]', f).style.display = f.type.value === 'bundle' ? '' : 'none'; f.cost.closest('.field').style.display = f.type.value === 'bundle' ? 'none' : ''; };
  bindBundleEditor(f, id);
  f.type.addEventListener('change', sync); sync();
  for (const x of ITEM_EXT) if (x.bind) x.bind(f, src);
  $('[data-ok]', m.el).onclick = async () => {
    const d = formData(f);
    if (!d.name.trim()) { toast('Nama wajib diisi', 'err'); return; }
    let out = Object.assign({}, src || { id: uid() }, { name: d.name.trim(), sku: d.sku, type: d.type, desc: d.desc, price: num(d.price), cost: num(d.cost), incomeAcct: d.incomeAcct, expenseAcct: d.expenseAcct, qtyStart: d.type === 'inventory' ? num(d.qtyStart) : 0, reorder: d.type === 'inventory' ? num(d.reorder) : 0, coretaxCode: d.coretaxCode.trim(), unit: d.unit.trim(), taxable: d.taxable, active: src ? d.active : true });
    if (d.type === 'bundle') {
      out.components = readBundle(f);
      if (!out.components.length) { toast('Paket harus memiliki minimal satu komponen', 'err'); return; }
      out.cost = unitCost(out);
    } else delete out.components;
    for (const x of ITEM_EXT) if (x.read && x.read(f, out, d) === false) return;
    try { out = await putRecord('items', out); } catch (e) { toast(errMsg(e), 'err'); return; }
    toast('Produk/layanan tersimpan'); m.close();
    if (onSaved) onSaved(out); else refresh();
  };
}

function openAccountForm(id) {
  const src = id ? getAcct(id) : null;
  const a = src ? { ...src } : { code: '', name: '', type: 'expense', desc: '', active: true };
  const hasTx = src && ledger().some(p => p.acct === src.id);
  const body = `<form onsubmit="return false" class="grid g2">
    ${field('Tipe akun', `<select class="input" name="type" ${src?.sys || hasTx ? 'disabled' : ''}>${ACCOUNT_TYPES.map(t => `<option value="${t.key}" ${t.key === a.type ? 'selected' : ''}>${t.label}</option>`).join('')}</select>`)}
    ${field('Kode akun', `<input class="input" name="code" value="${esc(a.code)}" placeholder="mis. 6-6950">`)}
    ${field('Nama akun *', `<input class="input" name="name" value="${esc(a.name)}">`, 'span2')}
    ${field('Deskripsi', `<textarea class="input" name="desc" rows="2">${esc(a.desc)}</textarea>`, 'span2')}
    ${src && !src.sys ? `<label class="check"><input type="checkbox" name="active" ${a.active !== false ? 'checked' : ''}> Aktif</label>` : ''}
    <label class="check span2"><input type="checkbox" name="interco" ${a.interco ? 'checked' : ''}> Akun antar-perusahaan grup (dieliminasi pada laporan konsolidasi)</label>
    ${src?.sys ? '<p class="muted small span2">Akun sistem: tipe tidak dapat diubah dan akun tidak dapat dinonaktifkan.</p>' : ''}
  </form>`;
  const m = openModal({ title: src ? 'Ubah akun' : 'Akun baru', size: 'md', body, footer: `<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>` });
  const f = $('form', m.el);
  $('[data-ok]', m.el).onclick = async () => {
    const d = formData(f);
    if (!d.name.trim()) { toast('Nama akun wajib diisi', 'err'); return; }
    if (d.code && DB.accounts.some(x => x.code === d.code.trim() && x.id !== id)) { toast('Kode akun sudah digunakan', 'err'); return; }
    const out = Object.assign({}, src || { id: uid(), sys: null }, { code: d.code.trim(), name: d.name.trim(), desc: d.desc, interco: !!d.interco });
    if (!(src?.sys || hasTx)) out.type = d.type;
    if (src && !src.sys) out.active = d.active; else if (!src) out.active = true;
    try { await putRecord('accounts', out); } catch (e) { toast(errMsg(e), 'err'); return; }
    toast('Akun tersimpan'); m.close(); refresh();
  };
}

/* =========================================================
   Cetak: faktur, kuitansi, penawaran, nota kredit, pesanan pembelian
   ========================================================= */
function printDocHTML(type, d) {
  const isPO = type === 'purchaseOrder';
  const party = isPO ? (getVendor(d.vendorId) || {}) : (getCustomer(d.customerId) || {});
  const co = DB.company, cur = curOf(d), M = v => moneyC(v, cur);
  const title = dl({ invoice: 'FAKTUR', salesReceipt: 'KUITANSI PENJUALAN', estimate: 'PENAWARAN HARGA', creditMemo: 'NOTA KREDIT', purchaseOrder: 'PESANAN PEMBELIAN', salesOrder: 'PESANAN PENJUALAN', delivery: 'SURAT JALAN' }[type]);
  const DD = docDate;
  const isDN = type === 'delivery';
  let totalsHTML, linesHTML;
  if (isDN) {
    linesHTML = d.lines.map((l, i) => `<tr><td>${i + 1}</td><td><b>${esc(getItem(l.itemId)?.name || '')}</b><div>${esc(l.desc || '')}</div></td><td>${esc(getItem(l.itemId)?.sku || '')}</td><td class="num">${_nf.format(l.qty)}</td><td>${esc(l.uom || getItem(l.itemId)?.unit || '')}</td></tr>`).join('');
    totalsHTML = '';
  } else if (isPO) {
    const t = purchaseTotals(d);
    linesHTML = d.lines.map((l, i) => `<tr><td>${i + 1}</td><td><b>${esc(getItem(l.itemId)?.name || acctName(l.acct) || '')}</b><div>${esc(l.desc)}</div></td><td class="num">${_nf.format(l.qty)}${l.uom ? ' ' + esc(l.uom) : ''}</td><td class="num">${M(l.rate)}</td><td class="num">${M(l.qty * l.rate)}</td></tr>`).join('');
    totalsHTML = `<tr><td>${dl('Subtotal')}</td><td class="num">${M(t.subtotal)}</td></tr>${t.tax ? `<tr><td>${dl('PPN')} (${num(d.taxRate)}%)</td><td class="num">${M(t.tax)}</td></tr>` : ''}<tr class="g"><td>${dl('Total')}</td><td class="num">${M(t.total)}</td></tr>`;
  } else {
    const t = salesTotals(d);
    const paid = type === 'invoice' ? paidOn('invoice', d.id) : type === 'creditMemo' ? sum(d.applied || [], a => a.amount) : t.total;
    linesHTML = d.lines.map((l, i) => `<tr><td>${i + 1}</td><td><b>${esc(getItem(l.itemId)?.name || '')}</b><div>${esc(l.desc)}</div></td><td class="num">${_nf.format(l.qty)}${l.uom ? ' ' + esc(l.uom) : ''}</td><td class="num">${M(l.rate)}</td><td class="num">${M(l.qty * l.rate)}</td></tr>`).join('');
    totalsHTML = `<tr><td>${dl('Subtotal')}</td><td class="num">${M(t.subtotal)}</td></tr>
      ${t.discount ? `<tr><td>${dl('Diskon')} (${num(d.discountPct)}%)</td><td class="num">-${M(t.discount)}</td></tr>` : ''}
      <tr><td>${esc(d.taxKind === 'pbjt' ? 'PBJT' : co.taxName)} (${num(d.taxRate)}%)</td><td class="num">${M(t.tax)}</td></tr>
      <tr class="g"><td>${dl('Total')}</td><td class="num">${M(t.total)}</td></tr>
      ${type === 'invoice' ? `<tr><td>${dl('Dibayar')}</td><td class="num">${M(paid)}</td></tr><tr class="g"><td>${dl('Saldo terutang')}</td><td class="num">${M(t.total - paid)}</td></tr>` : ''}
      ${type === 'creditMemo' ? `<tr><td>${dl('Diterapkan')}</td><td class="num">${M(paid)}</td></tr><tr class="g"><td>${dl('Sisa kredit')}</td><td class="num">${M(t.total - paid)}</td></tr>` : ''}
      ${cur !== HOME_CUR ? `<tr><td class="muted">${dl('Kurs')} ${cur}</td><td class="num muted">${money(fx(d))}</td></tr>` : ''}`;
  }
  const meta = [[dl('No.'), `<b>${esc(d.number || '')}</b>`], [dl('Tanggal'), DD(d.date)]];
  if (type === 'invoice') { meta.push([dl('Jatuh tempo'), DD(d.dueDate)]); if (d.fpNumber) meta.push([dl('No. Faktur Pajak'), esc(d.fpNumber)]); }
  if (type === 'estimate') meta.push([dl('Berlaku sampai'), DD(d.expiryDate)]);
  if (type === 'salesReceipt') meta.push([dl('Metode'), esc(d.method)]);
  if (isPO) meta.push([dl('Dikirim paling lambat'), DD(d.dueDate)]);
  if (type === 'salesOrder' && d.shipDate) meta.push([dl('Tanggal kirim'), DD(d.shipDate)]);
  if (isDN && d.soId) meta.push([dl('No. Pesanan'), esc(getTxn('salesOrder', d.soId)?.number || '')]);
  if (isDN && DB.warehouses.length > 1) meta.push([dl('Gudang'), esc(whName(d.warehouseId))]);
  if (d.projectId) meta.push([dl('Proyek'), esc(className(d.projectId))]);
  const tpl = co.invoiceTemplate || {};
  return `<div class="print-doc tpl-${esc(tpl.layout || 'classic')}" style="--pd:${/^#[0-9a-f]{6}$/i.test(tpl.color || '') ? tpl.color : '#0e7a4f'}">
    <div class="pd-head">
      <div>${pdLogo(co)}<h2>${esc(co.legalName || co.name)}</h2><div class="pre">${esc(co.address)}</div><div>${esc(co.phone)} · ${esc(co.email)}</div>${co.npwp ? `<div>NPWP: ${esc(co.npwp)}</div>` : ''}</div>
      <div class="pd-title"><h1>${title}</h1><table>${meta.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('')}</table></div>
    </div>
    <div class="pd-bill"><div class="muted">${dl(isPO ? 'KEPADA PEMASOK' : isDN ? 'KIRIM KEPADA' : ['estimate', 'salesOrder'].includes(type) ? 'DITUJUKAN KEPADA' : 'DITAGIHKAN KEPADA')}</div><b>${esc(party.company || party.name || '')}</b><div class="pre">${esc(isPO ? party.address : (d.shipAddr || d.billAddr || party.address))}</div>${party.npwp ? `<div>NPWP: ${esc(party.npwp)}</div>` : ''}${isPO && d.shipTo ? `<div class="muted" style="margin-top:8px">KIRIM KE</div><div>${esc(d.shipTo)}</div>` : ''}</div>
    <table class="pd-lines"><thead><tr><th>#</th>${isDN ? `<th>${dl('Barang')}</th><th>SKU</th><th class="num">${dl('Kuantitas')}</th><th>${dl('Satuan')}</th>` : `<th>${dl(isPO ? 'Barang / Jasa' : 'Produk / Layanan')}</th><th class="num">${dl('Kuantitas')}</th><th class="num">${dl('Harga')}</th><th class="num">${dl('Jumlah')}</th>`}</tr></thead><tbody>${linesHTML}</tbody></table>
    ${isDN ? '' : `<div class="pd-totals"><table>${totalsHTML}</table></div>`}
    ${d.note || (isPO && d.memo) ? `<div class="pd-note pre">${esc(d.note || d.memo)}</div>` : ''}
    ${type === 'invoice' && co.payInstructions ? `<div class="pd-note pre"><b>${dl('Cara pembayaran')}</b>\n${esc(co.payInstructions)}</div>` : ''}
    ${typeof esignPrintBlock === 'function' ? esignPrintBlock(type, d) : ''}${typeof meteraiPrintBlock === 'function' ? meteraiPrintBlock(type, d) : ''}
    ${isDN ? `<div class="pd-signs"><div>${dl('Penerima')}<br><br><br>(________________)</div><div>${dl('Pengirim / sopir')}<br><br><br>(________________)</div><div>${dl('Hormat kami')}<br><br><br>(${esc(tpl.signerName || '________________')})</div></div>` : pdSign(co, dl('Hormat kami,'))}${tpl.footer ? `<div class="pd-foot">${esc(tpl.footer)}</div>` : ''}
  </div>`;
}
/* Logo & tanda tangan dari Pengaturan › Tampilan dokumen */
const safeImg = s => /^data:image\/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(String(s || '')) ? s : '';
function pdLogo(co) {
  const img = safeImg(co.invoiceTemplate?.logo);
  return img ? `<img class="pd-logo-img" src="${img}" alt="">` : `<div class="pd-logo">${esc((co.logoText || co.name).slice(0, 2).toUpperCase())}</div>`;
}
function pdSign(co, label = 'Hormat kami,') {
  const t = co.invoiceTemplate || {};
  if (!t.signerName && !safeImg(t.signature)) return '';
  return `<div class="pd-sign"><div><div>${esc(label)}</div>${safeImg(t.signature) ? `<img src="${safeImg(t.signature)}" alt="">` : '<div class="pd-sign-space"></div>'}<b>${esc(t.signerName || '')}</b><div class="muted">${esc(t.signerTitle || '')}</div></div></div>`;
}
function printDoc(type, id) {
  const d = getTxn(type, id); if (!d) return;
  const m = openModal({ title: 'Pratinjau cetak', size: 'xl', body: printDocHTML(type, d), footer: `<button class="btn" data-close>Tutup</button><button class="btn primary" data-print>${icon('print', 16)} Cetak / Simpan PDF</button>`, cls: 'printable' });
  $('[data-print]', m.el).onclick = () => window.print();
}
