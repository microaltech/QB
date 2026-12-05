'use strict';
/* =========================================================
   Formulir transaksi & master data
   ========================================================= */
function openTxn(type, id, preset = {}) {
  if (type === 'invoice' || type === 'salesReceipt') return openSalesForm(type, id, preset);
  if (type === 'bill' || type === 'expense' || type === 'deposit') return openPurchaseForm(type, id, preset);
  if (type === 'payment' || type === 'billPayment') return openPaymentForm(type, id, preset);
  if (type === 'journal') return openJournalForm(id, preset);
  if (type === 'transfer') return openTransferForm(id, preset);
}
const firstBank = () => (DB.accounts.find(a => a.type === 'bank' && a.active !== false) || {}).id || '';
const TERMS = [[0, 'Bayar saat diterima'], [7, 'Net 7'], [14, 'Net 14'], [30, 'Net 30'], [45, 'Net 45'], [60, 'Net 60']];

function reconBanner(type, id) {
  if (!id) return '';
  const rec = reconciledIn(type, id);
  const fed = DB.bankLines.find(l => l.txnKey === type + ':' + id && l.status !== 'review');
  if (!rec.length && !fed) return '';
  return `<div class="alert ${rec.length ? 'warn' : 'info'} txn-banner">${rec.length ? `<b>Sudah direkonsiliasi</b> di ${rec.map(a => esc(acctName(a))).join(', ')}. Hati-hati mengubah jumlah atau tanggal.` : ''}${fed ? `${rec.length ? '<br>' : ''}Cocok dengan mutasi bank ${fmtDate(fed.date)}: <i>${esc(fed.desc)}</i>` : ''}</div>`;
}
function txnFooter(isNew, extra = '') {
  return `<div class="foot-left"><button class="btn ghost" data-close>Batal</button>${!isNew ? `<button class="btn ghost danger-text" data-act="delete">${icon('trash', 16)} Hapus</button>` : ''}${extra}</div>
    <div class="foot-right"><button class="btn" data-act="save-new">Simpan &amp; baru</button><button class="btn primary" data-act="save-close">Simpan &amp; tutup</button></div>`;
}
async function handleDelete(m, type, id) {
  const refs = txnRefs(type, id);
  if (refs.length) { toast(`Tidak bisa dihapus: ada ${refs.length} pembayaran terkait. Hapus pembayarannya dulu.`, 'err'); return; }
  const rec = reconciledIn(type, id);
  const warn = rec.length ? `<br><br><b class="neg">Transaksi ini sudah direkonsiliasi di ${rec.map(a => esc(acctName(a))).join(', ')}.</b> Menghapusnya akan membuat saldo awal rekonsiliasi berikutnya tidak cocok.` : '';
  if (!await confirmDialog(`Hapus ${TXN_TYPES[type].label.toLowerCase()} ini? Tindakan ini tidak dapat dibatalkan.${warn}`, { okText: 'Hapus', danger: true })) return;
  const key = type + ':' + id;
  const linked = DB.bankLines.filter(l => l.txnKey === key).map(l => ({ coll: 'bankLines', data: Object.assign({}, l, { status: 'review', txnKey: '', category: '' }) }));
  try { await commitBatch([{ coll: COLLECTION[type], id, delete: true }, ...linked], linked.length ? 'Menghapus transaksi & mengembalikan mutasi terkait' : undefined); } catch (e) { toast(errMsg(e), 'err'); return; }
  if (linked.length) toast(`${linked.length} mutasi bank terkait dikembalikan ke Untuk ditinjau`);
  m.close(); toast(TXN_TYPES[type].label + ' dihapus'); refresh();
}
function bindSave(m, type, collect, reopen) {
  let busy = false;
  const go = async (andNew) => {
    const doc = collect();
    if (!doc) return;
    if (busy) return;
    if (doc.id) {
      const rec = reconciledIn(type, doc.id);
      if (rec.length && !await confirmDialog(`Transaksi ini sudah direkonsiliasi di <b>${rec.map(a => esc(acctName(a))).join(', ')}</b>. Mengubah jumlah atau akunnya dapat membuat rekonsiliasi tidak seimbang. Tetap simpan?`, { okText: 'Tetap simpan' })) return;
    }
    busy = true; $$('.modal-foot .btn', m.el).forEach(b => b.disabled = true);
    let saved;
    try { saved = await saveTxn(type, doc); }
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

/* ---------- Pelanggan / pemasok: pilihan + tambah baru ---------- */
function partySelect(name, kind, sel, blank = 'Pilih ' + (kind === 'vendor' ? 'pemasok' : 'pelanggan')) {
  const list = activeOnly(kind === 'vendor' ? DB.vendors : DB.customers, sel);
  return `<select name="${name}" class="input" data-party="${kind}">${options(list, sel, { blank })}<option value="__new">+ Tambah baru</option></select>`;
}
function bindPartyNew(root, onPicked) {
  $$('select[data-party]', root).forEach(s => {
    let prev = s.value;
    s.addEventListener('change', () => {
      if (s.value === '__new') {
        s.value = prev;
        openContactForm(s.dataset.party, null, c => {
          s.insertAdjacentHTML('afterbegin', '');
          const o = document.createElement('option'); o.value = c.id; o.textContent = c.name;
          s.insertBefore(o, s.querySelector('option[value="__new"]'));
          s.value = c.id; prev = c.id; onPicked && onPicked(s);
        });
      } else { prev = s.value; onPicked && onPicked(s); }
    });
  });
}

/* =========================================================
   Faktur & Kuitansi Penjualan
   ========================================================= */
function openSalesForm(type, id, preset = {}) {
  const isNew = !id;
  const src = id ? getTxn(type, id) : null;
  const doc = src ? structuredClone(src) : {
    number: nextNumber(type), date: todayISO(), customerId: preset.customerId || '', taxRate: DB.company.taxRate,
    discountPct: 0, lines: [], note: DB.company.invoiceNote, memo: '', terms: DB.company.defaultTerms,
    method: 'Tunai', depositAcct: firstBank(), email: '', billAddr: ''
  };
  if (isNew && doc.customerId) { const c = getCustomer(doc.customerId); if (c) { doc.email = c.email; doc.billAddr = c.address; doc.terms = c.terms ?? doc.terms; } }
  if (type === 'invoice' && !doc.dueDate) doc.dueDate = addDays(doc.date, num(doc.terms));
  while (doc.lines.length < 2) doc.lines.push({ itemId: '', desc: '', qty: 1, rate: 0, taxable: true });
  const isInv = type === 'invoice';
  const paid = isInv && !isNew ? paidOn('invoice', id) : 0;
  const itemsOpt = sel => `<option value="">—</option>` + activeOnly(DB.items, sel).map(it => `<option value="${it.id}" ${it.id === sel ? 'selected' : ''}>${esc(it.name)}</option>`).join('') + `<option value="__new">+ Tambah produk/layanan</option>`;
  const lineRow = (l, i) => `<tr data-line>
      <td class="ln">${i + 1}</td>
      <td><select class="input" name="itemId">${itemsOpt(l.itemId)}</select></td>
      <td><input class="input" name="desc" value="${esc(l.desc)}"></td>
      <td class="num"><input class="input num" type="number" step="any" name="qty" value="${l.qty ?? 1}"></td>
      <td class="num"><input class="input num" type="number" step="any" name="rate" value="${l.rate ?? 0}"></td>
      <td class="num amt">${money(num(l.qty) * num(l.rate), false)}</td>
      <td class="center"><input type="checkbox" name="taxable" ${l.taxable ? 'checked' : ''} title="Kena pajak"></td>
      <td><button class="icon-btn" data-del-line title="Hapus baris">${icon('trash', 16)}</button></td>
    </tr>`;
  const body = `<form class="txn-form" onsubmit="return false">${reconBanner(type, id)}
    <div class="txn-top">
      <div class="grid g4">
        ${field('Pelanggan', partySelect('customerId', 'customer', doc.customerId))}
        ${field('Email pelanggan', `<input class="input" name="email" value="${esc(doc.email)}" placeholder="Pisahkan dengan koma">`)}
        <div></div>
      </div>
      <div class="balance-box"><span>${isInv ? 'SALDO TERUTANG' : 'JUMLAH'}</span><strong data-bigtotal>Rp 0</strong></div>
    </div>
    <div class="grid g5">
      ${field(isInv ? 'Alamat penagihan' : 'Alamat', `<textarea class="input" name="billAddr" rows="3">${esc(doc.billAddr)}</textarea>`, 'span2')}
      ${isInv ? field('Syarat', `<select class="input" name="terms">${TERMS.map(([d, l]) => `<option value="${d}" ${+doc.terms === d ? 'selected' : ''}>${l}</option>`).join('')}</select>`) :
      field('Metode pembayaran', `<select class="input" name="method">${PAY_METHODS.map(p => `<option ${p === doc.method ? 'selected' : ''}>${p}</option>`).join('')}</select>`)}
      ${field(isInv ? 'Tanggal faktur' : 'Tanggal', `<input class="input" type="date" name="date" value="${doc.date}">`)}
      ${isInv ? field('Jatuh tempo', `<input class="input" type="date" name="dueDate" value="${doc.dueDate}">`) :
      field('Setor ke', `<select class="input" name="depositAcct">${acctOptions(doc.depositAcct, isPayAcct, null)}</select>`)}
    </div>
    <div class="grid g5">
      ${field(isInv ? 'No. Faktur' : 'No. Kuitansi', `<input class="input" name="number" value="${esc(doc.number)}">`)}
    </div>
    <table class="table lines">
      <thead><tr><th class="ln">#</th><th style="width:22%">Produk/Layanan</th><th>Deskripsi</th><th class="num" style="width:90px">Kuantitas</th><th class="num" style="width:150px">Harga</th><th class="num" style="width:150px">Jumlah</th><th class="center" style="width:60px">Pajak</th><th style="width:40px"></th></tr></thead>
      <tbody data-lines>${doc.lines.map(lineRow).join('')}</tbody>
    </table>
    <div class="line-actions"><button class="btn sm" type="button" data-add-line>Tambah baris</button><button class="btn sm ghost" type="button" data-clear-lines>Hapus semua baris</button></div>
    <div class="txn-bottom">
      <div class="notes">
        ${field(isInv ? 'Pesan pada faktur' : 'Pesan pada kuitansi', `<textarea class="input" name="note" rows="3">${esc(doc.note)}</textarea>`)}
        ${field('Memo internal', `<textarea class="input" name="memo" rows="2">${esc(doc.memo)}</textarea>`)}
      </div>
      <div class="totals">
        <div><span>Subtotal</span><b data-t="subtotal"></b></div>
        <div><span>Diskon <input class="input xs num" type="number" step="any" min="0" max="100" name="discountPct" value="${num(doc.discountPct)}"> %</span><b data-t="discount"></b></div>
        <div><span>${esc(DB.company.taxName || 'Pajak')} <input class="input xs num" type="number" step="any" min="0" name="taxRate" value="${num(doc.taxRate)}"> %</span><b data-t="tax"></b></div>
        <div class="grand"><span>Total</span><b data-t="total"></b></div>
        ${isInv && paid ? `<div><span>Sudah dibayar</span><b>${money(paid)}</b></div><div class="grand"><span>Saldo terutang</span><b data-t="balance"></b></div>` : ''}
      </div>
    </div>
  </form>`;
  const extra = !isNew ? `<button class="btn ghost" data-act="print">${icon('print', 16)} Cetak / PDF</button>` +
    (isInv && invoiceBalance(src) > 0 ? `<button class="btn ghost" data-act="receive">Terima pembayaran</button>` : '') : '';
  const m = openModal({ title: (isNew ? '' : '') + TXN_TYPES[type].label + (isNew ? '' : ' ' + esc(doc.number)), size: 'full', body, footer: txnFooter(isNew, extra) });
  const f = $('form', m.el), tb = $('[data-lines]', f);
  const renumber = () => $$('tr[data-line]', tb).forEach((tr, i) => $('.ln', tr).textContent = i + 1);
  const collectLines = () => $$('tr[data-line]', tb).map(tr => ({
    itemId: $('[name=itemId]', tr).value, desc: $('[name=desc]', tr).value.trim(),
    qty: num($('[name=qty]', tr).value), rate: num($('[name=rate]', tr).value), taxable: $('[name=taxable]', tr).checked
  }));
  const recalc = () => {
    $$('tr[data-line]', tb).forEach(tr => { $('.amt', tr).textContent = money(num($('[name=qty]', tr).value) * num($('[name=rate]', tr).value), false); });
    const t = salesTotals({ lines: collectLines(), discountPct: num(f.discountPct.value), taxRate: num(f.taxRate.value) });
    for (const k of ['subtotal', 'tax', 'total']) $(`[data-t=${k}]`, f).textContent = money(t[k]);
    $('[data-t=discount]', f).textContent = t.discount ? '-' + money(t.discount) : money(0);
    const bal = round2(t.total - paid);
    if ($('[data-t=balance]', f)) $('[data-t=balance]', f).textContent = money(bal);
    $('[data-bigtotal]', f).textContent = money(isInv ? bal : t.total);
  };
  const onItem = (sel) => {
    const tr = sel.closest('tr');
    if (sel.value === '__new') {
      sel.value = '';
      openItemForm(null, it => { $$('select[name=itemId]', tb).forEach(s => { const o = document.createElement('option'); o.value = it.id; o.textContent = it.name; s.insertBefore(o, s.querySelector('option[value="__new"]')); }); sel.value = it.id; onItem(sel); });
      return;
    }
    const it = getItem(sel.value);
    if (it) { $('[name=desc]', tr).value = it.desc || it.name; $('[name=rate]', tr).value = it.price; $('[name=taxable]', tr).checked = it.taxable !== false; if (!num($('[name=qty]', tr).value)) $('[name=qty]', tr).value = 1; }
    recalc();
  };
  f.addEventListener('input', recalc);
  f.addEventListener('change', e => { if (e.target.name === 'itemId') onItem(e.target); else recalc(); });
  f.addEventListener('click', e => {
    if (e.target.closest('[data-add-line]')) { tb.insertAdjacentHTML('beforeend', lineRow({ qty: 1, rate: 0, taxable: true }, 0)); renumber(); }
    if (e.target.closest('[data-clear-lines]')) { tb.innerHTML = lineRow({ qty: 1, rate: 0, taxable: true }, 0) + lineRow({ qty: 1, rate: 0, taxable: true }, 1); recalc(); }
    const d = e.target.closest('[data-del-line]');
    if (d) { if ($$('tr[data-line]', tb).length > 1) d.closest('tr').remove(); renumber(); recalc(); }
  });
  bindPartyNew(f, s => {
    const c = getCustomer(s.value); if (!c) return;
    f.email.value = c.email || ''; f.billAddr.value = c.address || '';
    if (isInv) { f.terms.value = String(c.terms ?? DB.company.defaultTerms); f.dueDate.value = addDays(f.date.value, num(f.terms.value)); }
  });
  if (isInv) {
    f.terms.addEventListener('change', () => f.dueDate.value = addDays(f.date.value, num(f.terms.value)));
    f.date.addEventListener('change', () => f.dueDate.value = addDays(f.date.value, num(f.terms.value)));
  }
  recalc();
  if (!isNew) {
    $('[data-act=delete]', m.el).onclick = () => handleDelete(m, type, id);
    $('[data-act=print]', m.el).onclick = () => printDoc(type, id);
    const rcv = $('[data-act=receive]', m.el);
    if (rcv) rcv.onclick = () => { m.close(); openPaymentForm('payment', null, { customerId: doc.customerId, docId: id }); };
  }
  bindSave(m, type, () => {
    const d = formData(f);
    if (!d.customerId) { toast('Pilih pelanggan terlebih dahulu', 'err'); f.customerId.focus(); return null; }
    const lines = collectLines().filter(l => l.itemId || l.desc || l.rate);
    if (!lines.length) { toast('Tambahkan minimal satu baris', 'err'); return null; }
    const out = Object.assign(src ? structuredClone(src) : {}, {
      number: d.number.trim(), date: d.date, customerId: d.customerId, email: d.email, billAddr: d.billAddr,
      taxRate: num(d.taxRate), discountPct: num(d.discountPct), note: d.note, memo: d.memo, lines
    });
    if (isInv) {
      out.terms = num(d.terms); out.dueDate = d.dueDate;
      if (!isNew && round2(salesTotals(out).total) < paid) { toast('Total faktur tidak boleh lebih kecil dari pembayaran yang sudah diterima', 'err'); return null; }
    } else { out.method = d.method; out.depositAcct = d.depositAcct; }
    return out;
  }, () => openSalesForm(type, null, {}));
  return m;
}

/* =========================================================
   Tagihan, Pengeluaran, Setoran
   ========================================================= */
function openPurchaseForm(type, id, preset = {}) {
  const isNew = !id;
  const src = id ? getTxn(type, id) : null;
  const doc = src ? structuredClone(src) : {
    number: type === 'bill' ? '' : nextNumber(type), date: todayISO(), vendorId: preset.vendorId || '', payeeType: preset.payeeType || '', payeeId: preset.payeeId || '',
    payAcct: preset.payAcct || firstBank(), depositAcct: preset.depositAcct || firstBank(), method: 'Transfer Bank', memo: '', terms: DB.company.defaultTerms, lines: []
  };
  if (type === 'bill' && !doc.dueDate) doc.dueDate = addDays(doc.date, num(doc.terms));
  while (doc.lines.length < 2) doc.lines.push({ acct: '', itemId: '', desc: '', qty: 1, rate: 0 });
  const isDep = type === 'deposit';
  const refOpts = l => {
    const sel = l.itemId ? 'i:' + l.itemId : l.acct ? 'a:' + l.acct : '';
    let h = `<option value="">Pilih kategori</option>`;
    const filt = isDep ? (a => !['ar', 'ap'].includes(a.type)) : (a => !['ar', 'ap', 'bank'].includes(a.type) || 'a:' + a.id === sel);
    for (const t of ACCOUNT_TYPES) {
      const list = DB.accounts.filter(a => a.type === t.key && (a.active !== false || 'a:' + a.id === sel) && filt(a));
      if (list.length) h += `<optgroup label="${esc(t.label)}">` + list.map(a => `<option value="a:${a.id}" ${'a:' + a.id === sel ? 'selected' : ''}>${esc(acctLabel(a))}</option>`).join('') + '</optgroup>';
    }
    if (!isDep) {
      const items = activeOnly(DB.items, l.itemId).filter(i => i.type !== 'service' || 'i:' + i.id === sel);
      if (items.length) h += `<optgroup label="Produk (stok/barang)">` + items.map(i => `<option value="i:${i.id}" ${'i:' + i.id === sel ? 'selected' : ''}>${esc(i.name)}</option>`).join('') + '</optgroup>';
    }
    return h;
  };
  const lineRow = (l, i) => `<tr data-line>
      <td class="ln">${i + 1}</td>
      <td><select class="input" name="ref">${refOpts(l)}</select></td>
      <td><input class="input" name="desc" value="${esc(l.desc)}"></td>
      <td class="num"><input class="input num" type="number" step="any" name="qty" value="${l.qty ?? 1}"></td>
      <td class="num"><input class="input num" type="number" step="any" name="rate" value="${l.rate ?? 0}"></td>
      <td class="num amt"></td>
      <td><button class="icon-btn" data-del-line title="Hapus baris">${icon('trash', 16)}</button></td>
    </tr>`;
  let payeeSel = '';
  if (type === 'bill') payeeSel = field('Pemasok', partySelect('vendorId', 'vendor', doc.vendorId));
  else {
    const cur = doc.payeeId ? (doc.payeeType || (getVendor(doc.payeeId) ? 'vendor' : 'customer')) + ':' + doc.payeeId : '';
    const og = (lbl, kind, list) => list.length ? `<optgroup label="${lbl}">${list.map(p => `<option value="${kind}:${p.id}" ${kind + ':' + p.id === cur ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</optgroup>` : '';
    payeeSel = field(isDep ? 'Diterima dari (opsional)' : 'Penerima pembayaran', `<select class="input" name="payee"><option value="">—</option>${og('Pemasok', 'vendor', activeOnly(DB.vendors, doc.payeeId))}${og('Pelanggan', 'customer', activeOnly(DB.customers, doc.payeeId))}</select>`);
  }
  const headFields = type === 'bill' ? `
      ${field('Syarat', `<select class="input" name="terms">${TERMS.map(([d, l]) => `<option value="${d}" ${+doc.terms === d ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
      ${field('Tanggal tagihan', `<input class="input" type="date" name="date" value="${doc.date}">`)}
      ${field('Jatuh tempo', `<input class="input" type="date" name="dueDate" value="${doc.dueDate}">`)}
      ${field('No. Tagihan', `<input class="input" name="number" value="${esc(doc.number)}" placeholder="No. dari pemasok">`)}`
    : isDep ? `
      ${field('Setor ke akun', `<select class="input" name="depositAcct">${acctOptions(doc.depositAcct, isPayAcct, null)}</select>`)}
      ${field('Tanggal', `<input class="input" type="date" name="date" value="${doc.date}">`)}
      ${field('No. Referensi', `<input class="input" name="number" value="${esc(doc.number)}">`)}`
    : `
      ${field('Akun pembayaran', `<select class="input" name="payAcct">${acctOptions(doc.payAcct, isPayAcct, null)}</select>`)}
      ${field('Tanggal pembayaran', `<input class="input" type="date" name="date" value="${doc.date}">`)}
      ${field('Metode', `<select class="input" name="method">${PAY_METHODS.map(p => `<option ${p === doc.method ? 'selected' : ''}>${p}</option>`).join('')}</select>`)}
      ${field('No. Referensi', `<input class="input" name="number" value="${esc(doc.number)}">`)}`;
  const body = `<form class="txn-form" onsubmit="return false">${reconBanner(type, id)}
    <div class="txn-top">
      <div class="grid g4">${payeeSel}${type === 'expense' ? '<div data-acctbal class="muted small" style="align-self:end;padding-bottom:10px"></div>' : ''}</div>
      <div class="balance-box"><span>${type === 'bill' ? 'SALDO TERUTANG' : 'JUMLAH'}</span><strong data-bigtotal>Rp 0</strong></div>
    </div>
    <div class="grid g5">${headFields}</div>
    <h3 class="section-title">${isDep ? 'Rincian setoran' : 'Rincian kategori / item'}</h3>
    <table class="table lines">
      <thead><tr><th class="ln">#</th><th style="width:28%">${isDep ? 'Akun' : 'Kategori / Produk'}</th><th>Deskripsi</th><th class="num" style="width:90px">Kuantitas</th><th class="num" style="width:150px">Harga</th><th class="num" style="width:150px">Jumlah</th><th style="width:40px"></th></tr></thead>
      <tbody data-lines>${doc.lines.map(lineRow).join('')}</tbody>
    </table>
    <div class="line-actions"><button class="btn sm" type="button" data-add-line>Tambah baris</button><button class="btn sm ghost" type="button" data-clear-lines>Hapus semua baris</button></div>
    <div class="txn-bottom">
      <div class="notes">${field('Memo', `<textarea class="input" name="memo" rows="3">${esc(doc.memo)}</textarea>`)}</div>
      <div class="totals"><div class="grand"><span>Total</span><b data-t="total"></b></div></div>
    </div>
  </form>`;
  const paid = type === 'bill' && !isNew ? paidOn('bill', id) : 0;
  const extra = type === 'bill' && !isNew && billBalance(src) > 0 ? `<button class="btn ghost" data-act="pay">Bayar tagihan</button>` : '';
  const m = openModal({ title: TXN_TYPES[type].label + (isNew ? '' : ' ' + esc(doc.number || '')), size: 'full', body, footer: txnFooter(isNew, extra) });
  const f = $('form', m.el), tb = $('[data-lines]', f);
  const collectLines = () => $$('tr[data-line]', tb).map(tr => {
    const ref = $('[name=ref]', tr).value;
    return { acct: ref.startsWith('a:') ? ref.slice(2) : '', itemId: ref.startsWith('i:') ? ref.slice(2) : '', desc: $('[name=desc]', tr).value.trim(), qty: num($('[name=qty]', tr).value), rate: num($('[name=rate]', tr).value) };
  });
  const recalc = () => {
    $$('tr[data-line]', tb).forEach(tr => $('.amt', tr).textContent = money(num($('[name=qty]', tr).value) * num($('[name=rate]', tr).value), false));
    const tot = sum(collectLines(), lineAmount);
    $('[data-t=total]', f).textContent = money(tot);
    $('[data-bigtotal]', f).textContent = money(type === 'bill' ? tot - paid : tot);
    const ab = $('[data-acctbal]', f);
    if (ab) ab.textContent = 'Saldo akun: ' + money(acctBalance(f.payAcct.value));
  };
  const renumber = () => $$('tr[data-line]', tb).forEach((tr, i) => $('.ln', tr).textContent = i + 1);
  f.addEventListener('input', recalc);
  f.addEventListener('change', e => {
    if (e.target.name === 'ref' && e.target.value.startsWith('i:')) {
      const it = getItem(e.target.value.slice(2)), tr = e.target.closest('tr');
      if (it) { $('[name=desc]', tr).value = it.name; $('[name=rate]', tr).value = it.cost || 0; }
    }
    recalc();
  });
  f.addEventListener('click', e => {
    if (e.target.closest('[data-add-line]')) { tb.insertAdjacentHTML('beforeend', lineRow({ qty: 1, rate: 0 }, 0)); renumber(); recalc(); }
    if (e.target.closest('[data-clear-lines]')) { tb.innerHTML = lineRow({ qty: 1, rate: 0 }, 0) + lineRow({ qty: 1, rate: 0 }, 1); recalc(); }
    const d = e.target.closest('[data-del-line]');
    if (d) { if ($$('tr[data-line]', tb).length > 1) d.closest('tr').remove(); renumber(); recalc(); }
  });
  if (type === 'bill') {
    bindPartyNew(f, s => { const v = getVendor(s.value); if (v) { f.terms.value = String(v.terms ?? 30); f.dueDate.value = addDays(f.date.value, num(f.terms.value)); } });
    f.terms.addEventListener('change', () => f.dueDate.value = addDays(f.date.value, num(f.terms.value)));
    f.date.addEventListener('change', () => f.dueDate.value = addDays(f.date.value, num(f.terms.value)));
  }
  recalc();
  if (!isNew) {
    $('[data-act=delete]', m.el).onclick = () => handleDelete(m, type, id);
    const p = $('[data-act=pay]', m.el); if (p) p.onclick = () => { m.close(); openPaymentForm('billPayment', null, { vendorId: doc.vendorId, docId: id }); };
  }
  bindSave(m, type, () => {
    const d = formData(f);
    const lines = collectLines().filter(l => (l.acct || l.itemId) || l.rate);
    if (!lines.length) { toast('Tambahkan minimal satu baris', 'err'); return null; }
    if (lines.some(l => !l.acct && !l.itemId)) { toast('Setiap baris harus memiliki kategori/akun', 'err'); return null; }
    const out = Object.assign(src ? structuredClone(src) : {}, { number: (d.number || '').trim(), date: d.date, memo: d.memo, lines });
    if (type === 'bill') {
      if (!d.vendorId) { toast('Pilih pemasok terlebih dahulu', 'err'); return null; }
      Object.assign(out, { vendorId: d.vendorId, terms: num(d.terms), dueDate: d.dueDate });
      if (purchaseTotal(out) < paid) { toast('Total tagihan tidak boleh lebih kecil dari yang sudah dibayar', 'err'); return null; }
    } else {
      const [pt, pid] = (d.payee || ':').split(':');
      Object.assign(out, { payeeType: pt || '', payeeId: pid || '' });
      if (isDep) out.depositAcct = d.depositAcct; else { out.payAcct = d.payAcct; out.method = d.method; }
    }
    return out;
  }, () => openPurchaseForm(type, null, {}));
  return m;
}

/* =========================================================
   Penerimaan pembayaran & Pembayaran tagihan
   ========================================================= */
function openPaymentForm(type, id, preset = {}) {
  const isNew = !id;
  const isRcv = type === 'payment';
  const kind = isRcv ? 'customer' : 'vendor';
  const partyKey = isRcv ? 'customerId' : 'vendorId';
  const acctKey = isRcv ? 'depositAcct' : 'payAcct';
  const src = id ? getTxn(type, id) : null;
  const doc = src ? structuredClone(src) : { number: nextNumber(type), date: todayISO(), [partyKey]: preset[partyKey] || '', [acctKey]: firstBank(), method: 'Transfer Bank', memo: '', applied: preset.docId ? [] : [] };
  const docsFor = pid => {
    const coll = isRcv ? DB.invoices : DB.bills;
    const mine = Object.fromEntries((src?.applied || []).map(a => [a.docId, num(a.amount)]));
    return coll.filter(d => d[partyKey] === pid).map(d => {
      const total = isRcv ? salesTotals(d).total : purchaseTotal(d);
      const open = round2((isRcv ? invoiceBalance(d) : billBalance(d)) + (mine[d.id] || 0));
      return { d, total, open, cur: mine[d.id] || 0 };
    }).filter(x => x.open > 0.004).sort((a, b) => a.d.date.localeCompare(b.d.date));
  };
  const body = `<form class="txn-form" onsubmit="return false">${reconBanner(type, id)}
    <div class="txn-top">
      <div class="grid g4">
        ${field(isRcv ? 'Pelanggan' : 'Pemasok', partySelect(partyKey, kind, doc[partyKey]))}
        ${field('Jumlah ' + (isRcv ? 'diterima' : 'dibayar'), `<input class="input num" type="number" step="any" name="amount" placeholder="0">`)}
      </div>
      <div class="balance-box"><span>JUMLAH ${isRcv ? 'DITERIMA' : 'DIBAYAR'}</span><strong data-bigtotal>Rp 0</strong></div>
    </div>
    <div class="grid g5">
      ${field('Tanggal pembayaran', `<input class="input" type="date" name="date" value="${doc.date}">`)}
      ${field('Metode pembayaran', `<select class="input" name="method">${PAY_METHODS.map(p => `<option ${p === doc.method ? 'selected' : ''}>${p}</option>`).join('')}</select>`)}
      ${field(isRcv ? 'Setor ke' : 'Bayar dari', `<select class="input" name="${acctKey}">${acctOptions(doc[acctKey], isPayAcct, null)}</select>`)}
      ${field('No. Referensi', `<input class="input" name="number" value="${esc(doc.number)}">`)}
    </div>
    <h3 class="section-title">${isRcv ? 'Faktur terbuka' : 'Tagihan terbuka'}</h3>
    <div data-docs></div>
    <div class="txn-bottom"><div class="notes">${field('Memo', `<textarea class="input" name="memo" rows="2">${esc(doc.memo)}</textarea>`)}</div>
    <div class="totals"><div class="grand"><span>Total diterapkan</span><b data-t="total"></b></div></div></div>
  </form>`;
  const m = openModal({ title: TXN_TYPES[type].label + (isNew ? '' : ' ' + esc(doc.number)), size: 'full', body, footer: txnFooter(isNew) });
  const f = $('form', m.el), box = $('[data-docs]', f);
  const recalc = () => {
    const t = sum($$('input[data-pay]', box), i => num(i.value));
    $('[data-t=total]', f).textContent = money(t);
    $('[data-bigtotal]', f).textContent = money(t);
    if (document.activeElement !== f.amount) f.amount.value = t || '';
  };
  const renderDocs = (preselect) => {
    const pid = f[partyKey].value;
    if (!pid) { box.innerHTML = `<div class="empty">Pilih ${isRcv ? 'pelanggan' : 'pemasok'} untuk melihat dokumen terbuka.</div>`; recalc(); return; }
    const rows = docsFor(pid);
    if (!rows.length) { box.innerHTML = `<div class="empty">Tidak ada ${isRcv ? 'faktur' : 'tagihan'} terbuka untuk ${esc(partyName(kind, pid))}.</div>`; recalc(); return; }
    box.innerHTML = `<table class="table"><thead><tr><th style="width:40px"></th><th>Deskripsi</th><th>Jatuh tempo</th><th class="num">Jumlah asli</th><th class="num">Saldo terbuka</th><th class="num" style="width:180px">Pembayaran</th></tr></thead><tbody>
      ${rows.map(r => {
        const v = r.cur || (preselect && preselect === r.d.id ? r.open : 0);
        return `<tr><td><input type="checkbox" data-chk="${r.d.id}" ${v ? 'checked' : ''}></td>
        <td>${isRcv ? 'Faktur' : 'Tagihan'} #${esc(r.d.number)} <span class="muted">(${fmtDate(r.d.date)})</span></td>
        <td>${fmtDate(r.d.dueDate)}</td><td class="num">${money(r.total)}</td><td class="num">${money(r.open)}</td>
        <td class="num"><input class="input num" type="number" step="any" min="0" max="${r.open}" data-pay="${r.d.id}" data-open="${r.open}" value="${v || ''}"></td></tr>`;
      }).join('')}</tbody></table>`;
    recalc();
  };
  box.addEventListener('change', e => {
    const c = e.target.closest('[data-chk]');
    if (c) { const inp = $(`[data-pay="${c.dataset.chk}"]`, box); inp.value = c.checked ? inp.dataset.open : ''; recalc(); }
  });
  box.addEventListener('input', e => {
    const inp = e.target.closest('[data-pay]');
    if (inp) { if (num(inp.value) > num(inp.dataset.open)) inp.value = inp.dataset.open; $(`[data-chk="${inp.dataset.pay}"]`, box).checked = num(inp.value) > 0; recalc(); }
  });
  f.amount.addEventListener('input', () => {
    let left = num(f.amount.value);
    $$('input[data-pay]', box).forEach(inp => { const a = Math.min(left, num(inp.dataset.open)); inp.value = a > 0 ? round2(a) : ''; $(`[data-chk="${inp.dataset.pay}"]`, box).checked = a > 0; left = round2(left - Math.max(a, 0)); });
    const t = sum($$('input[data-pay]', box), i => num(i.value));
    $('[data-t=total]', f).textContent = money(t); $('[data-bigtotal]', f).textContent = money(t);
  });
  bindPartyNew(f, () => renderDocs());
  renderDocs(preset.docId);
  if (!isNew) $('[data-act=delete]', m.el).onclick = () => handleDelete(m, type, id);
  bindSave(m, type, () => {
    const d = formData(f);
    if (!d[partyKey]) { toast(`Pilih ${isRcv ? 'pelanggan' : 'pemasok'} terlebih dahulu`, 'err'); return null; }
    const applied = $$('input[data-pay]', box).map(i => ({ docId: i.dataset.pay, amount: round2(num(i.value)) })).filter(a => a.amount > 0);
    if (!applied.length) { toast('Masukkan jumlah pembayaran pada minimal satu dokumen', 'err'); return null; }
    return Object.assign(src ? structuredClone(src) : {}, { number: d.number.trim(), date: d.date, [partyKey]: d[partyKey], [acctKey]: d[acctKey], method: d.method, memo: d.memo, applied });
  }, () => openPaymentForm(type, null, {}));
  return m;
}

/* =========================================================
   Jurnal Umum
   ========================================================= */
function openJournalForm(id, preset = {}) {
  const isNew = !id;
  const src = id ? getTxn('journal', id) : null;
  const doc = src ? structuredClone(src) : { number: nextNumber('journal'), date: todayISO(), memo: '', lines: [] };
  while (doc.lines.length < 2) doc.lines.push({ acct: '', debit: 0, credit: 0, desc: '' });
  const parties = [...DB.customers.map(c => ({ ...c, k: 'Pelanggan' })), ...DB.vendors.map(v => ({ ...v, k: 'Pemasok' }))];
  const lineRow = (l, i) => `<tr data-line>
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
    </div>
    <table class="table lines"><thead><tr><th class="ln">#</th><th style="width:28%">Akun</th><th class="num" style="width:150px">Debit</th><th class="num" style="width:150px">Kredit</th><th>Deskripsi</th><th style="width:20%">Nama</th><th style="width:40px"></th></tr></thead>
    <tbody data-lines>${doc.lines.map(lineRow).join('')}</tbody>
    <tfoot><tr><td></td><td class="right"><b>Total</b></td><td class="num" data-t="dr"></td><td class="num" data-t="cr"></td><td colspan="3" data-t="diff"></td></tr></tfoot></table>
    <div class="line-actions"><button class="btn sm" type="button" data-add-line>Tambah baris</button></div>
    <div class="txn-bottom"><div class="notes">${field('Memo', `<textarea class="input" name="memo" rows="2">${esc(doc.memo)}</textarea>`)}</div></div>
  </form>`;
  const m = openModal({ title: 'Jurnal Umum' + (isNew ? '' : ' ' + esc(doc.number)), size: 'full', body, footer: txnFooter(isNew) });
  const f = $('form', m.el), tb = $('[data-lines]', f);
  const collect = () => $$('tr[data-line]', tb).map(tr => ({ acct: $('[name=acct]', tr).value, debit: round2(num($('[name=debit]', tr).value)), credit: round2(num($('[name=credit]', tr).value)), desc: $('[name=desc]', tr).value.trim(), partyId: $('[name=partyId]', tr).value }));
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
  if (!isNew) $('[data-act=delete]', m.el).onclick = () => handleDelete(m, 'journal', id);
  bindSave(m, 'journal', () => {
    const d = formData(f);
    const lines = collect().filter(l => l.acct || l.debit || l.credit);
    if (lines.length < 2) { toast('Jurnal minimal memiliki 2 baris', 'err'); return null; }
    if (lines.some(l => !l.acct)) { toast('Setiap baris harus memiliki akun', 'err'); return null; }
    const dr = sum(lines, l => l.debit), cr = sum(lines, l => l.credit);
    if (round2(dr - cr) !== 0 || !dr) { toast('Total debit dan kredit harus sama', 'err'); return null; }
    return Object.assign(src ? structuredClone(src) : {}, { number: d.number.trim(), date: d.date, memo: d.memo, lines });
  }, () => openJournalForm(null));
  return m;
}

/* =========================================================
   Transfer antar akun
   ========================================================= */
function openTransferForm(id, preset = {}) {
  const isNew = !id;
  const src = id ? getTxn('transfer', id) : null;
  const doc = src ? structuredClone(src) : { number: nextNumber('transfer'), date: todayISO(), fromAcct: preset.fromAcct || firstBank(), toAcct: '', amount: '', memo: '' };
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
  const m = openModal({ title: 'Transfer' + (isNew ? '' : ' ' + esc(doc.number)), size: 'lg', body, footer: txnFooter(isNew) });
  const f = $('form', m.el);
  if (!isNew) $('[data-act=delete]', m.el).onclick = () => handleDelete(m, 'transfer', id);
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
    ${field('NPWP', `<input class="input" name="npwp" value="${esc(c.npwp)}">`)}
    ${field('Syarat pembayaran', `<select class="input" name="terms">${TERMS.map(([d, l]) => `<option value="${d}" ${+c.terms === d ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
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
    try { out = await putRecord(coll, out); } catch (e) { toast(errMsg(e), 'err'); return; }
    toast(label + ' tersimpan'); m.close();
    if (onSaved) onSaved(out); else refresh();
  };
}

function openItemForm(id, onSaved) {
  const src = id ? getItem(id) : null;
  const it = src ? { ...src } : { name: '', sku: '', type: 'service', desc: '', price: 0, cost: 0, incomeAcct: sysAcct('income')?.id, expenseAcct: sysAcct('cogs')?.id, qtyStart: 0, taxable: true, active: true };
  const body = `<form onsubmit="return false" class="grid g2">
    ${field('Jenis', `<select class="input" name="type"><option value="inventory" ${it.type === 'inventory' ? 'selected' : ''}>Persediaan (stok dilacak)</option><option value="noninventory" ${it.type === 'noninventory' ? 'selected' : ''}>Non-persediaan</option><option value="service" ${it.type === 'service' ? 'selected' : ''}>Jasa / Layanan</option></select>`, 'span2')}
    ${field('Nama *', `<input class="input" name="name" value="${esc(it.name)}">`)}
    ${field('SKU / Kode', `<input class="input" name="sku" value="${esc(it.sku)}">`)}
    ${field('Deskripsi penjualan', `<textarea class="input" name="desc" rows="2">${esc(it.desc)}</textarea>`, 'span2')}
    ${field('Harga jual', `<input class="input num" type="number" step="any" name="price" value="${it.price}">`)}
    ${field('Akun pendapatan', `<select class="input" name="incomeAcct">${acctOptions(it.incomeAcct, a => ['income', 'oi'].includes(a.type), null)}</select>`)}
    ${field('Harga beli / HPP per unit', `<input class="input num" type="number" step="any" name="cost" value="${it.cost}">`)}
    ${field('Akun beban / HPP', `<select class="input" name="expenseAcct">${acctOptions(it.expenseAcct, a => ['cogs', 'expense', 'oe'].includes(a.type), null)}</select>`)}
    <div data-inv class="span2 grid g2" style="padding:0">${field('Stok awal', `<input class="input num" type="number" step="any" name="qtyStart" value="${it.qtyStart}" ${src && src.type === 'inventory' ? '' : ''}>`)}
      <div class="muted small" style="align-self:end;padding-bottom:10px">${src && src.type === 'inventory' ? 'Stok saat ini: <b>' + qtyOnHand(src) + '</b>' : 'Nilai stok awal sebaiknya dicatat lewat jurnal saldo awal.'}</div></div>
    <label class="check"><input type="checkbox" name="taxable" ${it.taxable !== false ? 'checked' : ''}> Kena pajak (${esc(DB.company.taxName)})</label>
    ${src ? `<label class="check"><input type="checkbox" name="active" ${it.active !== false ? 'checked' : ''}> Aktif</label>` : ''}
  </form>`;
  const m = openModal({ title: src ? 'Ubah produk/layanan' : 'Produk/layanan baru', size: 'lg', body, footer: `<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>` });
  const f = $('form', m.el);
  const sync = () => $('[data-inv]', f).style.display = f.type.value === 'inventory' ? '' : 'none';
  f.type.addEventListener('change', sync); sync();
  $('[data-ok]', m.el).onclick = async () => {
    const d = formData(f);
    if (!d.name.trim()) { toast('Nama wajib diisi', 'err'); return; }
    let out = Object.assign({}, src || { id: uid() }, { name: d.name.trim(), sku: d.sku, type: d.type, desc: d.desc, price: num(d.price), cost: num(d.cost), incomeAcct: d.incomeAcct, expenseAcct: d.expenseAcct, qtyStart: d.type === 'inventory' ? num(d.qtyStart) : 0, taxable: d.taxable, active: src ? d.active : true });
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
    ${src?.sys ? '<p class="muted small span2">Akun sistem: tipe tidak dapat diubah dan akun tidak dapat dinonaktifkan.</p>' : ''}
  </form>`;
  const m = openModal({ title: src ? 'Ubah akun' : 'Akun baru', size: 'md', body, footer: `<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>` });
  const f = $('form', m.el);
  $('[data-ok]', m.el).onclick = async () => {
    const d = formData(f);
    if (!d.name.trim()) { toast('Nama akun wajib diisi', 'err'); return; }
    if (d.code && DB.accounts.some(x => x.code === d.code.trim() && x.id !== id)) { toast('Kode akun sudah digunakan', 'err'); return; }
    const out = Object.assign({}, src || { id: uid(), sys: null }, { code: d.code.trim(), name: d.name.trim(), desc: d.desc });
    if (!(src?.sys || hasTx)) out.type = d.type;
    if (src && !src.sys) out.active = d.active; else if (!src) out.active = true;
    try { await putRecord('accounts', out); } catch (e) { toast(errMsg(e), 'err'); return; }
    toast('Akun tersimpan'); m.close(); refresh();
  };
}

/* =========================================================
   Cetak faktur / kuitansi
   ========================================================= */
function printDoc(type, id) {
  const d = getTxn(type, id); if (!d) return;
  const c = getCustomer(d.customerId) || {};
  const t = salesTotals(d), co = DB.company;
  const paid = type === 'invoice' ? paidOn('invoice', id) : t.total;
  const html = `<div class="print-doc">
    <div class="pd-head">
      <div><div class="pd-logo">${esc((co.logoText || co.name).slice(0, 2).toUpperCase())}</div><h2>${esc(co.legalName || co.name)}</h2><div class="pre">${esc(co.address)}</div><div>${esc(co.phone)} · ${esc(co.email)}</div>${co.npwp ? `<div>NPWP: ${esc(co.npwp)}</div>` : ''}</div>
      <div class="pd-title"><h1>${type === 'invoice' ? 'FAKTUR' : 'KUITANSI PENJUALAN'}</h1><table>
        <tr><td>No.</td><td><b>${esc(d.number)}</b></td></tr><tr><td>Tanggal</td><td>${fmtDateLong(d.date)}</td></tr>
        ${type === 'invoice' ? `<tr><td>Jatuh tempo</td><td>${fmtDateLong(d.dueDate)}</td></tr>` : `<tr><td>Metode</td><td>${esc(d.method)}</td></tr>`}</table></div>
    </div>
    <div class="pd-bill"><div class="muted">DITAGIHKAN KEPADA</div><b>${esc(c.company || c.name)}</b><div class="pre">${esc(d.billAddr || c.address)}</div></div>
    <table class="pd-lines"><thead><tr><th>#</th><th>Produk / Layanan</th><th class="num">Kuantitas</th><th class="num">Harga</th><th class="num">Jumlah</th></tr></thead><tbody>
      ${d.lines.map((l, i) => `<tr><td>${i + 1}</td><td><b>${esc(getItem(l.itemId)?.name || '')}</b><div>${esc(l.desc)}</div></td><td class="num">${_nf.format(l.qty)}</td><td class="num">${money(l.rate)}</td><td class="num">${money(l.qty * l.rate)}</td></tr>`).join('')}
    </tbody></table>
    <div class="pd-totals"><table>
      <tr><td>Subtotal</td><td class="num">${money(t.subtotal)}</td></tr>
      ${t.discount ? `<tr><td>Diskon (${num(d.discountPct)}%)</td><td class="num">-${money(t.discount)}</td></tr>` : ''}
      <tr><td>${esc(co.taxName)} (${num(d.taxRate)}%)</td><td class="num">${money(t.tax)}</td></tr>
      <tr class="g"><td>Total</td><td class="num">${money(t.total)}</td></tr>
      ${type === 'invoice' ? `<tr><td>Dibayar</td><td class="num">${money(paid)}</td></tr><tr class="g"><td>Saldo terutang</td><td class="num">${money(t.total - paid)}</td></tr>` : ''}
    </table></div>
    ${d.note ? `<div class="pd-note pre">${esc(d.note)}</div>` : ''}
  </div>`;
  const m = openModal({ title: 'Pratinjau cetak', size: 'xl', body: html, footer: `<button class="btn" data-close>Tutup</button><button class="btn primary" data-print>${icon('print', 16)} Cetak / Simpan PDF</button>`, cls: 'printable' });
  $('[data-print]', m.el).onclick = () => window.print();
}
