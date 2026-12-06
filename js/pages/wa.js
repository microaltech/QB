'use strict';
/* =========================================================
   WhatsApp: kirim faktur/penawaran/pengingat lewat WhatsApp Business
   Cloud API (bila diatur di server), atau buka wa.me sebagai cadangan.
   ========================================================= */
const WA = { status: null };
async function waConfigured() {
  if (!isRemote()) return false;
  if (WA.status == null) { try { WA.status = (await apiFetch('GET', '/wa/status')).configured; } catch (_) { WA.status = false; } }
  return WA.status;
}
const waLink = (phone, text) => `https://wa.me/${waNumber(phone)}?text=${encodeURIComponent(text)}`;

/* Tampilkan pratinjau pesan, lalu kirim via API atau wa.me */
async function sendWhatsApp({ phone, text, coll, docId, title = 'Kirim WhatsApp' }) {
  const api = await waConfigured();
  const m = openModal({ title, size: 'sm', body: `<form class="stack-form" onsubmit="return false">${field('Nomor WhatsApp', `<input class="input" name="to" value="${esc(phone || '')}" placeholder="08xx atau +62…">`)}${field('Pesan', `<textarea class="input" name="text" rows="8">${esc(text)}</textarea>`)}<p class="muted small">${api ? 'Dikirim langsung dari nomor WhatsApp Business perusahaan.' : 'WhatsApp Business API belum diatur: pesan dibuka di WhatsApp Anda (wa.me) untuk dikirim manual.'}</p></form>`, footer: `<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>${api ? 'Kirim' : 'Buka WhatsApp'}</button>` });
  const f = $('form', m.el);
  $('[data-ok]', m.el).onclick = async () => {
    const to = f.to.value.trim(), body = f.text.value.trim();
    if (waNumber(to).length < 8) { toast('Nomor WhatsApp tidak valid', 'err'); return; }
    if (!api) { window.open(waLink(to, body), '_blank', 'noopener'); m.close(); return; }
    const b = $('[data-ok]', m.el); b.disabled = true;
    try { await apiFetch('POST', '/wa/send', { to, text: body, coll, docId }); toast('Pesan WhatsApp terkirim'); m.close(); }
    catch (e) { toast(errMsg(e), 'err'); b.disabled = false; }
  };
}

async function docShareUrl(type, id) {
  if (!isRemote() || !['invoice', 'estimate'].includes(type)) return '';
  try { return location.origin + (await apiFetch('POST', '/share', { coll: COLLECTION[type], id })).url; } catch (_) { return ''; }
}
async function waForDoc(type, id) {
  const d = getTxn(type, id); if (!d) return;
  const c = getCustomer(d.customerId) || {};
  const t = salesTotals(d), co = DB.company.name;
  const url = await docShareUrl(type, id);
  const lines = type === 'invoice'
    ? [`Yth. ${c.name || 'Bapak/Ibu'},`, '', `Berikut faktur ${d.number} dari ${co} sebesar ${moneyC(invoiceBalance(d) || t.total, curOf(d))}${d.dueDate ? `, jatuh tempo ${fmtDate(d.dueDate)}` : ''}.`, url ? `Lihat & bayar: ${url}` : '', '', 'Terima kasih.']
    : type === 'estimate'
      ? [`Yth. ${c.name || 'Bapak/Ibu'},`, '', `Berikut penawaran ${d.number} dari ${co} sebesar ${moneyC(t.total, curOf(d))}${d.expiryDate ? `, berlaku s.d. ${fmtDate(d.expiryDate)}` : ''}.`, url ? `Lihat & setujui: ${url}` : '', '', 'Terima kasih.']
      : [`Yth. ${c.name || 'Bapak/Ibu'},`, '', `Terima kasih atas pembayaran ${d.number} sebesar ${moneyC(t.total, curOf(d))}.`, '', co];
  sendWhatsApp({ phone: c.phone || '', text: lines.filter((x, i, a) => x || a[i - 1]).join('\n').trim(), coll: COLLECTION[type], docId: id, title: 'WhatsApp · ' + TXN_TYPES[type].label + ' ' + d.number });
}
/* Pengingat piutang lewat WhatsApp untuk satu pelanggan */
function waReminder(customerId) {
  const c = getCustomer(customerId); if (!c) return;
  const T = todayISO();
  const due = DB.invoices.filter(i => i.customerId === customerId && invoiceBalance(i) > 0.004).sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || ''));
  if (!due.length) { toast('Tidak ada faktur terbuka untuk pelanggan ini'); return; }
  const total = sum(due, i => invoiceBalance(i) * fx(i));
  const text = [`Yth. ${c.name},`, '', `Kami mengingatkan tagihan dari ${DB.company.name} yang masih terbuka:`, ...due.slice(0, 10).map(i => `• ${i.number} — ${moneyC(invoiceBalance(i), curOf(i))}${i.dueDate ? (i.dueDate < T ? ` (lewat jatuh tempo ${fmtDate(i.dueDate)})` : ` (jatuh tempo ${fmtDate(i.dueDate)})`) : ''}`), due.length > 10 ? `• dan ${due.length - 10} faktur lainnya` : '', '', `Total: ${money(total)}.`, 'Mohon abaikan bila sudah dibayar. Terima kasih.'].filter((x, i, a) => x || a[i - 1]).join('\n');
  sendWhatsApp({ phone: c.phone || '', text, coll: 'customers', docId: customerId, title: 'Pengingat WhatsApp · ' + c.name });
}

/* Tombol WhatsApp pada formulir faktur/penawaran/kuitansi yang sudah tersimpan */
formExt({
  types: ['invoice', 'estimate', 'salesReceipt'],
  bind: ({ type, m, doc, isNew }) => {
    if (isNew || !doc.id || !m) return;
    const foot = $('.modal-foot', m.el); if (!foot || $('[data-wa-doc]', foot)) return;
    foot.insertAdjacentHTML('afterbegin', `<button class="btn ghost" type="button" data-wa-doc>WhatsApp</button>`);
    $('[data-wa-doc]', foot).onclick = () => waForDoc(type, doc.id);
  },
});
CLICK_EXT.push(['[data-wa-remind]', el => waReminder(el.dataset.waRemind)]);

/* Kartu pengaturan di halaman Integrasi */
function waSettingsCard() {
  if (!isRemote() || !can('admin')) return '';
  afterRender(bindWaSettings);
  return `<div class="card" data-wa-card><h3>WhatsApp Business</h3>
    <p class="muted small">Kirim faktur, penawaran, dan pengingat langsung dari nomor WhatsApp Business perusahaan melalui WhatsApp Cloud API (Meta). Tanpa pengaturan ini, tombol WhatsApp membuka wa.me untuk dikirim manual.</p>
    <form class="stack-form" onsubmit="return false">
      ${field('Phone number ID', '<input class="input" name="phoneNumberId" inputmode="numeric" placeholder="dari Meta Business › WhatsApp › API Setup">')}
      ${field('Access token (permanen)', '<input class="input" name="token" type="password" autocomplete="off" placeholder="EAAG…">')}
      ${field('Template pesan (opsional)', '<input class="input" name="template" placeholder="mis. tagihan_pelanggan — wajib untuk chat di luar jendela 24 jam">')}
      ${field('Bahasa template', '<input class="input" name="lang" value="id">')}
      <div class="filters"><button class="btn primary sm" data-wa-save>Simpan</button><button class="btn sm danger" data-wa-clear>Hapus</button><span class="muted small" data-wa-state></span></div>
    </form></div>`;
}
async function bindWaSettings(root) {
  const card = $('[data-wa-card]', root); if (!card) return;
  const f = $('form', card), st = $('[data-wa-state]', card);
  const fill = c => { f.phoneNumberId.value = c.phoneNumberId; f.template.value = c.template; f.lang.value = c.lang || 'id'; f.token.value = ''; f.token.placeholder = c.tokenSet ? '•••••• (tersimpan — isi untuk mengganti)' : 'EAAG…'; st.textContent = c.configured ? 'Aktif' : 'Belum aktif'; WA.status = c.configured; };
  try { fill(await apiFetch('GET', '/wa/settings')); } catch (e) { st.textContent = errMsg(e); }
  $('[data-wa-save]', card).onclick = async () => { try { fill(await apiFetch('PUT', '/wa/settings', formData(f))); toast('Pengaturan WhatsApp disimpan'); } catch (e) { toast(errMsg(e), 'err'); } };
  $('[data-wa-clear]', card).onclick = async () => { if (!await confirmDialog('Hapus pengaturan WhatsApp Business?', { okText: 'Hapus', danger: true })) return; try { fill(await apiFetch('PUT', '/wa/settings', { clear: true })); } catch (e) { toast(errMsg(e), 'err'); } };
}
