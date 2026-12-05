'use strict';
/* =========================================================
   Pengaturan
   ========================================================= */
function pageSettings() {
  const c = DB.company;
  const counts = Object.values(COLLECTION).reduce((s, k) => s + DB[k].length, 0);
  return pageHead('Pengaturan') + `
  <div class="settings-grid">
    <form class="card" data-company onsubmit="return false">
      <h3>Profil perusahaan</h3>
      <div class="grid g2">
        ${field('Nama perusahaan', `<input class="input" name="name" value="${esc(c.name)}">`)}
        ${field('Nama resmi (untuk faktur)', `<input class="input" name="legalName" value="${esc(c.legalName)}">`)}
        ${field('Email', `<input class="input" name="email" value="${esc(c.email)}">`)}
        ${field('Telepon', `<input class="input" name="phone" value="${esc(c.phone)}">`)}
        ${field('Alamat', `<textarea class="input" name="address" rows="3">${esc(c.address)}</textarea>`, 'span2')}
        ${field('NPWP', `<input class="input" name="npwp" value="${esc(c.npwp)}">`)}
        ${field('Inisial logo', `<input class="input" name="logoText" maxlength="3" value="${esc(c.logoText)}" placeholder="mis. RD">`)}
      </div>
      <h3>Penjualan &amp; pajak</h3>
      <div class="grid g2">
        ${field('Nama pajak', `<input class="input" name="taxName" value="${esc(c.taxName)}">`)}
        ${field('Tarif pajak default (%)', `<input class="input num" type="number" step="any" name="taxRate" value="${num(c.taxRate)}">`)}
        ${field('Syarat pembayaran default', `<select class="input" name="defaultTerms">${TERMS.map(([d, l]) => `<option value="${d}" ${+c.defaultTerms === d ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
        ${field('Awal tahun buku', `<select class="input" name="fiscalStartMonth">${MONTHS_LONG.map((m, i) => `<option value="${i + 1}" ${+c.fiscalStartMonth === i + 1 ? 'selected' : ''}>${m}</option>`).join('')}</select>`)}
        ${field('Pesan default pada faktur', `<textarea class="input" name="invoiceNote" rows="2">${esc(c.invoiceNote)}</textarea>`, 'span2')}
      </div>
      <div class="right"><button class="btn primary" data-save-company>Simpan pengaturan</button></div>
    </form>
    <div class="card">
      <h3>Data</h3>
      <p class="muted">Semua data disimpan di browser ini (localStorage). Ekspor secara berkala sebagai cadangan.</p>
      <p>${DB.customers.length} pelanggan · ${DB.vendors.length} pemasok · ${DB.items.length} produk · ${DB.accounts.length} akun · ${counts} transaksi</p>
      <div class="stack">
        <button class="btn" data-export>${icon('download', 16)} Ekspor cadangan (JSON)</button>
        <label class="btn">Impor cadangan (JSON)<input type="file" accept="application/json,.json" data-import hidden></label>
        <button class="btn" data-reset-demo>Muat ulang data contoh</button>
        <button class="btn danger" data-reset-empty>Mulai perusahaan baru (kosong)</button>
      </div>
    </div>
  </div>`;
}
function bindSettings(root) {
  const f = $('[data-company]', root);
  if (!f) return;
  $('[data-save-company]', f).onclick = () => {
    const d = formData(f);
    Object.assign(DB.company, d, { taxRate: num(d.taxRate), defaultTerms: num(d.defaultTerms), fiscalStartMonth: num(d.fiscalStartMonth) });
    saveDB(); updateChrome(); toast('Pengaturan tersimpan');
  };
  $('[data-export]', root).onclick = () => download(`bukukas-${todayISO()}.json`, JSON.stringify(DB, null, 2), 'application/json');
  $('[data-import]', root).onchange = async e => {
    const file = e.target.files[0]; if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!data.accounts || !data.company) throw new Error('Format tidak dikenal');
      if (!await confirmDialog('Impor akan menggantikan seluruh data saat ini. Lanjutkan?', { okText: 'Impor', danger: true })) return;
      DB = Object.assign(emptyDB(), data); saveDB(); updateChrome(); toast('Data berhasil diimpor'); refresh();
    } catch (err) { toast('Gagal impor: ' + err.message, 'err'); }
  };
  $('[data-reset-demo]', root).onclick = async () => { if (await confirmDialog('Ganti semua data dengan data contoh?', { okText: 'Muat data contoh', danger: true })) { resetDB(true); updateChrome(); toast('Data contoh dimuat'); refresh(); } };
  $('[data-reset-empty]', root).onclick = async () => { if (await confirmDialog('Hapus semua data dan mulai dengan perusahaan kosong? Pastikan Anda sudah mengekspor cadangan.', { okText: 'Hapus & mulai baru', danger: true })) { resetDB(false); updateChrome(); toast('Perusahaan baru dibuat'); location.hash = '#/settings'; refresh(); } };
}
