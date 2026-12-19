'use strict';
/* =========================================================
   Pengaturan: perusahaan, pengguna, riwayat aktivitas, profil
   ========================================================= */
function settingsTabs(active) {
  const t = [['#/settings', 'Perusahaan'], ['#/doc-settings', 'Tampilan dokumen'], ['#/import', 'Impor data'], ['#/migrate', 'Migrasi'], ['#/backups', 'Cadangan']];
  if (can('admin')) t.push(['#/dedupe', 'Data ganda']);
  if (isRemote()) {
    if (can('admin')) t.push(['#/email-settings', 'Email'], ['#/owner-summary', 'Ringkasan bulanan'], ['#/integrations', 'Integrasi &amp; pembayaran'], ['#/users', 'Pengguna &amp; peran'], ['#/group', 'Grup &amp; konsolidasi'], ['#/audit', 'Riwayat aktivitas']);
    if (can('admin')) t.push(['#/data-feeds', 'Feed data'], ['#/snap', 'Bank SNAP BI'], ['#/sso', 'SSO &amp; SCIM'], ['#/sod', 'Pemisahan tugas']);
    t.push(['#/whistleblowing', 'Saluran pelaporan']);
    t.push(['#/developer', 'Developer API']);
    t.push(['#/profile', 'Profil saya'], ['#/security', 'Keamanan &amp; perangkat'], ['#/accountant', 'Portal akuntan']);
  }
  return tabs(t, active);
}
function pageSettings() {
  const c = DB.company;
  const counts = Object.values(COLLECTION).reduce((s, k) => s + DB[k].length, 0);
  const admin = can('admin');
  const dis = admin ? '' : 'disabled';
  return pageHead('Pengaturan') + settingsTabs('#/settings') + `
  <div class="settings-grid">
    <form class="card" data-company onsubmit="return false">
      <h3>Profil perusahaan</h3>
      ${admin ? '' : '<p class="muted small">Hanya admin yang dapat mengubah pengaturan perusahaan.</p>'}
      <fieldset ${dis} class="plain">
      <div class="grid g2">
        ${field('Nama perusahaan', `<input class="input" name="name" value="${esc(c.name)}">`)}
        ${field('Nama resmi (untuk faktur)', `<input class="input" name="legalName" value="${esc(c.legalName)}">`)}
        ${field('Email', `<input class="input" name="email" value="${esc(c.email)}">`)}
        ${field('Telepon', `<input class="input" name="phone" value="${esc(c.phone)}">`)}
        ${field('Alamat', `<textarea class="input" name="address" rows="3">${esc(c.address)}</textarea>`, 'span2')}
        ${field('NPWP', `<input class="input" name="npwp" value="${esc(c.npwp)}">`)}
        ${field('NITKU / ID TKU penjual (Coretax)', `<input class="input" name="idtku" value="${esc(c.idtku || '')}" placeholder="NPWP 16 digit + 000000">`)}
        ${field('Inisial logo', `<input class="input" name="logoText" maxlength="3" value="${esc(c.logoText)}" placeholder="mis. RD">`)}
      </div>
      <h3>Penjualan &amp; pajak</h3>
      <div class="grid g2">
        ${field('Nama pajak', `<input class="input" name="taxName" value="${esc(c.taxName)}">`)}
        ${field('Tarif pajak default (%)', `<input class="input num" type="number" step="any" name="taxRate" value="${num(c.taxRate)}">`)}
        ${field('Syarat pembayaran default', `<select class="input" name="defaultTerms">${TERMS.map(([d, l]) => `<option value="${d}" ${+c.defaultTerms === d ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
        ${field('Awal tahun buku', `<select class="input" name="fiscalStartMonth">${MONTHS_LONG.map((m, i) => `<option value="${i + 1}" ${+c.fiscalStartMonth === i + 1 ? 'selected' : ''}>${m}</option>`).join('')}</select>`)}
        ${field('Masa berlaku penawaran (hari)', `<input class="input num" type="number" min="1" name="estimateDays" value="${num(c.estimateDays) || 14}">`)}
        ${field('Tagihan perlu persetujuan admin mulai (Rp, 0 = nonaktif; atau atur tingkat di Pengeluaran › Persetujuan)', `<input class="input num" type="number" min="0" step="any" name="billApprovalLimit" value="${num(c.billApprovalLimit) || ''}">`)}
        ${field('Pembelian melewati anggaran', `<select class="input" name="budgetMode">${[['warn', 'Peringatkan saja'], ['block', 'Blokir (kecuali admin)'], ['off', 'Abaikan anggaran']].map(([v, l]) => `<option value="${v}" ${(c.budgetMode || 'warn') === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
        ${field('Pelanggan melewati batas kredit', `<select class="input" name="creditMode">${[['warn', 'Peringatkan saja'], ['block', 'Blokir faktur/pesanan baru'], ['off', 'Abaikan batas kredit']].map(([v, l]) => `<option value="${v}" ${(c.creditMode || 'warn') === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
        ${field('Pesan default pada faktur', `<textarea class="input" name="invoiceNote" rows="2">${esc(c.invoiceNote)}</textarea>`, 'span2')}
        ${field('Cara pembayaran (dicetak di faktur & halaman bayar online)', `<textarea class="input" name="payInstructions" rows="3" placeholder="Transfer ke BCA 123-456-7890 a.n. ...&#10;QRIS tersedia">${esc(c.payInstructions || '')}</textarea>`, 'span2')}
      </div>
      <h3>Faktur Pajak (NSFP)</h3>
      <p class="muted small">Rentang Nomor Seri Faktur Pajak dari DJP. Nomor diambil berurutan saat menekan <b>Ambil</b> di faktur atau <b>Isi NSFP otomatis</b> di Pajak › Faktur Pajak.</p>
      <div class="grid g3">
        ${field('Awalan (kode & tahun)', `<input class="input" name="nsfpPrefix" value="${esc(c.nsfpPrefix || '')}" placeholder="010.000-26.">`)}
        ${field('Nomor awal', `<input class="input num" type="number" min="0" name="nsfpStart" value="${num(c.nsfpStart) || ''}">`)}
        ${field('Nomor akhir', `<input class="input num" type="number" min="0" name="nsfpEnd" value="${num(c.nsfpEnd) || ''}">`)}
      </div>
      <h3>Mata uang asing</h3>
      <p class="muted small">Mata uang dasar: <b>IDR</b>. Tambahkan mata uang untuk pelanggan/pemasok luar negeri; kurs di sini menjadi kurs default pada transaksi baru. Selisih kurs saat pelunasan dicatat otomatis ke akun <i>Laba (Rugi) Selisih Kurs</i>.</p>
      <div data-curs>${(c.currencies || []).map(x => curRow(x)).join('')}</div>
      <button class="btn sm" type="button" data-cur-add>${icon('plus', 14)} Tambah mata uang</button>
      </fieldset>
      ${admin ? '<div class="right"><button class="btn primary" data-save-company>Simpan pengaturan</button></div>' : ''}
    </form>
    <div class="stack">
    ${closingCard(admin)}
    <div class="card">
      <h3>Data</h3>
      <p class="muted">${isRemote() ? 'Data tersimpan di database server dan dapat diakses oleh semua pengguna perusahaan ini.' : 'Mode lokal: semua data disimpan di browser ini (localStorage). Jalankan server untuk login multi-pengguna.'}</p>
      <p>${DB.customers.length} pelanggan · ${DB.vendors.length} pemasok · ${DB.items.length} produk · ${DB.accounts.length} akun · ${counts} transaksi</p>
      <div class="stack">
        <button class="btn" data-export-now>${icon('download', 16)} Ekspor cadangan (JSON)</button>
        ${admin ? `<label class="btn">Impor cadangan (JSON)<input type="file" accept="application/json,.json" data-import hidden></label>
        <button class="btn" data-reset-demo>Muat ulang data contoh</button>
        <button class="btn danger" data-reset-empty>Mulai perusahaan baru (kosong)</button>` : ''}
      </div>
    </div>
    </div>
  </div>`;
}
function curRow(x = { code: '', rate: '' }) {
  const opts = Object.keys(CURRENCY_NAMES).filter(k => k !== HOME_CUR);
  return `<div class="cur-row"><select class="input" data-cur-code>${opts.map(k => `<option value="${k}" ${k === x.code ? 'selected' : ''}>${k} · ${CURRENCY_NAMES[k]}</option>`).join('')}</select><span class="muted">1 = Rp</span><input class="input num" type="number" step="any" min="0" data-cur-rate value="${x.rate || ''}" placeholder="Kurs"><button class="icon-btn" type="button" data-cur-del title="Hapus">${icon('trash', 16)}</button></div>`;
}
function closingCard(admin) {
  const c = DB.company, cd = c.closeDate || '';
  const hasPass = isRemote() ? !!API.company?.hasClosePass : !!c.closeHash;
  return `<form class="card" data-closing onsubmit="return false">
    <h3>${icon('lock', 18)} Tutup buku</h3>
    <p class="muted small">Kunci transaksi sampai tanggal tertentu agar laporan yang sudah final tidak berubah. Pengguna non-admin tidak dapat mengubah transaksi di periode tertutup; admin harus mengonfirmasi${hasPass ? ' dengan password tutup buku' : ''}.</p>
    ${cd ? `<p>Status: <b>ditutup per ${fmtDateLong(cd)}</b>${hasPass ? ' · dilindungi password' : ''}</p>` : '<p>Status: <b>terbuka</b></p>'}
    ${admin ? `<div class="grid g2">
      ${field('Tutup buku per tanggal', `<input class="input" type="date" name="closeDate" value="${cd}">`)}
      ${field(hasPass ? 'Ganti password (kosongkan jika tetap)' : 'Password tutup buku (opsional)', `<input class="input" type="password" name="closePass" autocomplete="new-password">`)}
    </div>
    ${hasPass ? '<label class="check"><input type="checkbox" name="clearPass"> Hapus password tutup buku</label>' : ''}
    <div class="right"><button class="btn primary" data-save-closing>Simpan tutup buku</button></div>` : ''}
  </form>`;
}
function exportBackup() { download(`bukukas-${todayISO()}.json`, JSON.stringify(DB, null, 2), 'application/json'); }
async function importBackupFile(input) {
  const file = input.files[0]; if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!data.accounts || !data.company) throw new Error('Format tidak dikenal');
    if (!await confirmDialog('Impor akan menggantikan seluruh data perusahaan saat ini' + (isRemote() ? ' untuk semua pengguna (cadangan otomatis dibuat lebih dulu)' : '') + '. Lanjutkan?', { okText: 'Impor', danger: true })) return;
    await replaceAll(normalizeDB(data), 'Impor cadangan'); updateChrome(); toast('Data berhasil diimpor'); refresh();
  } catch (err) { toast('Gagal impor: ' + errMsg(err), 'err'); }
  finally { input.value = ''; }
}
function bindSettings(root) {
  const f = $('[data-company]', root);
  if (!f) return;
  const busyRun = async (btn, fn) => { btn.disabled = true; try { await fn(); } catch (e) { toast(errMsg(e), 'err'); } finally { btn.disabled = false; } };
  f.addEventListener('click', e => {
    if (e.target.closest('[data-cur-add]')) $('[data-curs]', f).insertAdjacentHTML('beforeend', curRow());
    const del = e.target.closest('[data-cur-del]'); if (del) del.closest('.cur-row').remove();
  });
  const cl = $('[data-closing]', root), clBtn = cl && $('[data-save-closing]', cl);
  if (clBtn) clBtn.onclick = () => busyRun(clBtn, async () => {
    const d = formData(cl);
    if (isRemote()) {
      const r = await apiFetch('PUT', '/company/closing', { closeDate: d.closeDate || '', password: d.closePass || undefined, clearPassword: !!d.clearPass });
      applyCompany(r.company);
    } else {
      const prev = DB.company;
      DB.company = Object.assign({}, prev, { closeDate: d.closeDate || '' });
      if (d.closePass) DB.company.closeHash = await sha256Hex(d.closePass);
      if (d.clearPass) delete DB.company.closeHash;
      try { await saveCompanySettings(); } catch (e) { DB.company = prev; throw e; }
    }
    toast(d.closeDate ? 'Buku ditutup per ' + fmtDateLong(d.closeDate) : 'Tutup buku dinonaktifkan'); refresh();
  });
  const save = $('[data-save-company]', f);
  if (save) save.onclick = () => busyRun(save, async () => {
    const d = formData(f);
    const prev = DB.company;
    const currencies = [];
    for (const row of $$('.cur-row', f)) { const code = $('[data-cur-code]', row).value, rate = num($('[data-cur-rate]', row).value); if (!(rate > 0)) throw new Error('Isi kurs untuk ' + code); if (currencies.some(c => c.code === code)) throw new Error('Mata uang ' + code + ' tercantum dua kali'); currencies.push({ code, rate }); }
    if (d.nsfpPrefix && (num(d.nsfpEnd) < num(d.nsfpStart))) throw new Error('Nomor akhir NSFP harus ≥ nomor awal');
    DB.company = Object.assign({}, prev, d, { taxRate: num(d.taxRate), defaultTerms: num(d.defaultTerms), fiscalStartMonth: num(d.fiscalStartMonth), estimateDays: num(d.estimateDays) || 14, billApprovalLimit: num(d.billApprovalLimit), nsfpStart: num(d.nsfpStart), nsfpEnd: num(d.nsfpEnd), currencies });
    try { await saveCompanySettings(); } catch (e) { DB.company = prev; throw e; }
    updateChrome(); toast('Pengaturan tersimpan');
  });
  const demoBtn = $('[data-reset-demo]', root);
  if (!demoBtn) return;
  demoBtn.onclick = async () => {
    if (!await confirmDialog('Ganti semua data dengan data contoh?', { okText: 'Muat data contoh', danger: true })) return;
    busyRun(demoBtn, async () => { const d = buildDemoData(); if (isRemote()) d.company.name = DB.company.name; await replaceAll(d, 'Memuat data contoh'); updateChrome(); toast('Data contoh dimuat'); refresh(); });
  };
  const emptyBtn = $('[data-reset-empty]', root);
  emptyBtn.onclick = async () => {
    if (!await confirmDialog('Hapus semua data dan mulai dengan perusahaan kosong? Pastikan Anda sudah mengekspor cadangan.', { okText: 'Hapus & mulai baru', danger: true })) return;
    busyRun(emptyBtn, async () => { const d = freshCompany(); d.company.name = DB.company.name; await replaceAll(d, 'Memulai perusahaan baru (kosong)'); updateChrome(); toast('Perusahaan baru dibuat'); refresh(); });
  };
}

/* ---------- Pengguna & peran ---------- */
const ROLE_DESC = {
  admin: 'Akses penuh, termasuk pengguna, pengaturan, impor data',
  standard: 'Membuat & mengubah data sesuai hak akses modul (mis. kasir, gudang, sales, gaji)',
  viewer: 'Hanya melihat data & laporan',
};
function pageUsers() {
  if (!isRemote()) return pageHead('Pengguna') + `<div class="empty">Manajemen pengguna tersedia saat aplikasi dijalankan dengan server (<code>npm start</code>).</div>`;
  if (!can('admin')) return pageHead('Pengguna') + `<div class="empty">Hanya admin yang dapat mengelola pengguna.</div>`;
  afterRender(async root => {
    const box = $('[data-users]', root);
    try {
      const { users } = await apiFetch('GET', '/users');
      box.innerHTML = dataTable([
        { h: 'Nama', f: u => `<b>${esc(u.name)}</b>${u.id === API.user.id ? ' <span class="pill">Anda</span>' : ''}` },
        { h: 'Email', f: u => esc(u.email) },
        { h: 'Peran', f: u => `<span class="pill role-${u.role}">${ROLE_LABEL[u.role]}</span>${u.role === 'standard' ? ` <span class="muted small">${esc(PERMS.presetLabel(u))}</span>` : ''}${u.totp ? ` <span class="pill" title="Verifikasi dua langkah aktif">2FA</span>` : ''}` },
        { h: 'Status', f: u => u.active ? '<span class="pill st-paid">Aktif</span>' : '<span class="pill st-overdue">Nonaktif</span>' },
        { h: 'Login terakhir', f: u => u.last_login ? new Date(u.last_login).toLocaleString('id-ID') : '<span class="muted">Belum pernah</span>' },
        { h: 'Tindakan', cls: 'right', f: u => `<button class="btn sm link" data-user-edit="${u.id}">Ubah</button>` },
      ], users);
      box._users = users;
    } catch (e) { box.innerHTML = `<div class="empty">${esc(errMsg(e))}</div>`; }
  });
  return pageHead('Pengaturan', `<button class="btn primary" data-user-new>${icon('plus', 16)} Tambah pengguna</button>`) + settingsTabs('#/users') +
    `<div class="role-legend">${Object.keys(ROLE_LABEL).map(r => `<div class="card"><span class="pill role-${r}">${ROLE_LABEL[r]}</span><span class="muted small">${ROLE_DESC[r]}</span></div>`).join('')}</div>
    <div data-users><div class="empty">Memuat…</div></div>`;
}
function openUserForm(u) {
  const isNew = !u;
  const body = `<form onsubmit="return false" class="grid g2">
    ${field('Nama *', `<input class="input" name="name" value="${esc(u?.name || '')}">`)}
    ${field('Email *', `<input class="input" type="email" name="email" value="${esc(u?.email || '')}" ${isNew ? '' : 'disabled'}>`)}
    ${field('Peran', `<select class="input" name="role">${Object.entries(ROLE_LABEL).map(([k, v]) => `<option value="${k}" ${(u?.role || 'standard') === k ? 'selected' : ''}>${v} — ${ROLE_DESC[k]}</option>`).join('')}</select>`, 'span2')}
    ${permsEditor(u)}
    ${field(isNew ? 'Password awal *' : 'Reset password (kosongkan jika tidak diubah)', `<input class="input" type="text" name="password" autocomplete="new-password" placeholder="Minimal 8 karakter">`)}
    <div class="muted small" style="align-self:end;padding-bottom:10px">${isNew ? 'Berikan password ini kepada pengguna; mereka dapat menggantinya di Profil saya.' : ''}</div>
    ${!isNew ? `<label class="check span2"><input type="checkbox" name="active" ${u.active ? 'checked' : ''}> Akun aktif (nonaktifkan untuk mencabut akses)</label>` : ''}
  </form>`;
  const m = openModal({ title: isNew ? 'Tambah pengguna' : 'Ubah pengguna', size: 'lg', body, footer: `<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>` });
  const f = $('form', m.el);
  bindPermsEditor(f);
  $('[data-ok]', m.el).onclick = async e => {
    const d = formData(f);
    const perms = readPerms(f);
    e.target.disabled = true;
    try {
      if (isNew) await apiFetch('POST', '/users', { name: d.name, email: d.email, role: d.role, password: d.password, perms });
      else await apiFetch('PATCH', '/users/' + u.id, { name: d.name, role: d.role, active: d.active, password: d.password || undefined, perms });
      toast('Pengguna tersimpan'); m.close();
      if (!isNew && u.id === API.user.id) { const me = await apiFetch('GET', '/me'); API.user = me.user; enterApp(); }
      else refresh();
    } catch (err) { toast(errMsg(err), 'err'); }
    finally { e.target.disabled = false; }
  };
}

/* ---------- Riwayat aktivitas (audit log) ---------- */
const AUDIT_ACTIONS = { create: 'Membuat', update: 'Mengubah', delete: 'Menghapus', login: 'Masuk', register: 'Mendaftar', settings: 'Pengaturan', import: 'Mengganti data', user_create: 'Menambah pengguna', user_update: 'Mengubah pengguna', password: 'Ganti password', bulk: 'Proses massal' };
const COLL_LABEL = Object.fromEntries(Object.entries(COLLECTION).map(([t, c]) => [c, TXN_TYPES[t].label]));
Object.assign(COLL_LABEL, { reconciliations: 'Rekonsiliasi', bankLines: 'Mutasi bank', bankRules: 'Aturan bank', accounts: 'Akun', customers: 'Pelanggan', vendors: 'Pemasok', items: 'Produk/Layanan', users: 'Pengguna' });
function pageAudit(params) {
  if (!isRemote() || !can('admin')) return pageHead('Riwayat aktivitas') + `<div class="empty">Riwayat aktivitas tersedia untuk admin saat aplikasi dijalankan dengan server.</div>`;
  afterRender(async root => {
    const box = $('[data-audit]', root);
    try {
      const { entries } = await apiFetch('GET', '/audit?limit=500');
      const q = (params.q || '').toLowerCase();
      const list = entries.filter(e => !q || [e.user_name, e.summary, COLL_LABEL[e.coll], AUDIT_ACTIONS[e.action]].some(x => String(x || '').toLowerCase().includes(q)));
      box.innerHTML = dataTable([
        { h: 'Waktu', f: e => new Date(e.at).toLocaleString('id-ID') },
        { h: 'Pengguna', f: e => esc(e.user_name) },
        { h: 'Aktivitas', f: e => `<span class="pill act-${e.action}">${AUDIT_ACTIONS[e.action] || esc(e.action)}</span>` },
        { h: 'Jenis', f: e => esc(COLL_LABEL[e.coll] || '') },
        { h: 'Rincian', f: e => { const t = Object.keys(COLLECTION).find(k => COLLECTION[k] === e.coll); return t && e.action !== 'delete' && getTxn(t, e.rec_id) ? `<a href="#" data-open="${t}" data-id="${e.rec_id}">${esc(e.summary)}</a>` : esc(e.summary || ''); } },
      ], list, { empty: 'Belum ada aktivitas.' });
    } catch (e) { box.innerHTML = `<div class="empty">${esc(errMsg(e))}</div>`; }
  });
  return pageHead('Pengaturan') + settingsTabs('#/audit') +
    `<div class="filters" data-filters><input class="input search" name="q" placeholder="Cari pengguna atau rincian" value="${esc(params.q || '')}"></div><div data-audit><div class="empty">Memuat…</div></div>`;
}

/* ---------- Profil saya ---------- */
function pageProfile() {
  if (!isRemote()) return pageHead('Profil') + `<div class="empty">Profil pengguna tersedia saat aplikasi dijalankan dengan server.</div>`;
  const u = API.user;
  afterRender(root => {
    bind2FA(root);
    const f = $('[data-pw]', root);
    $('[data-pw-save]', f).onclick = async e => {
      const d = formData(f);
      if (d.next !== d.confirm) { toast('Konfirmasi password tidak cocok', 'err'); return; }
      e.target.disabled = true;
      try { await apiFetch('POST', '/me/password', { current: d.current, next: d.next }); toast('Password berhasil diubah'); f.reset(); }
      catch (err) { toast(errMsg(err), 'err'); }
      finally { e.target.disabled = false; }
    };
  });
  return pageHead('Pengaturan') + settingsTabs('#/profile') + `<div class="settings-grid">
    <div class="card"><h3>Akun saya</h3><dl class="dl"><dt>Nama</dt><dd>${esc(u.name)}</dd><dt>Email</dt><dd>${esc(u.email)}</dd><dt>Peran</dt><dd><span class="pill role-${u.role}">${ROLE_LABEL[u.role]}</span> <span class="muted small">${ROLE_DESC[u.role]}</span></dd><dt>Perusahaan</dt><dd>${esc(DB.company.name)}</dd></dl>
      <div style="margin-top:18px"><button class="btn" data-logout>Keluar</button></div></div>
    ${twoFACard()}
    <form class="card" data-pw onsubmit="return false"><h3>Ganti password</h3><div class="stack-form">
      ${field('Password saat ini', '<input class="input" type="password" name="current" autocomplete="current-password">')}
      ${field('Password baru', '<input class="input" type="password" name="next" minlength="8" autocomplete="new-password">')}
      ${field('Ulangi password baru', '<input class="input" type="password" name="confirm" minlength="8" autocomplete="new-password">')}
      <div><button class="btn primary" data-pw-save>Simpan password</button></div></div></form>
  </div>`;
}

/* ---------- Email (SMTP) & pengingat otomatis ---------- */
function pageEmailSettings() {
  if (!isRemote() || !can('admin')) return pageHead('Email') + settingsTabs('#/email-settings') + `<div class="empty">Pengiriman email tersedia untuk admin saat aplikasi dijalankan dengan server.</div>`;
  afterRender(async root => {
    const f = $('[data-smtp]', root), log = $('[data-maillog]', root);
    try {
      const { settings } = await apiFetch('GET', '/email/settings');
      for (const [k, v] of Object.entries(settings)) { const el = f.elements[k]; if (!el) continue; if (el.type === 'checkbox') el.checked = !!v; else el.value = Array.isArray(v) ? v.join(', ') : v ?? ''; }
      $('[data-passhint]', f).textContent = settings.hasPass ? 'Password tersimpan; kosongkan jika tidak diubah.' : '';
    } catch (e) { toast(errMsg(e), 'err'); }
    const collect = () => { const d = formData(f); return { host: d.host, port: num(d.port), secure: d.secure, user: d.user, pass: d.pass || undefined, fromName: d.fromName, fromEmail: d.fromEmail, autoRemind: d.autoRemind, remindDays: String(d.remindDays || '').split(/[,\s]+/).map(Number).filter(n => n > 0), replyTo: d.replyTo }; };
    $('[data-smtp-save]', root).onclick = async e => { e.target.disabled = true; try { await apiFetch('PUT', '/email/settings', collect()); toast('Pengaturan email tersimpan'); f.pass.value = ''; } catch (err) { toast(errMsg(err), 'err'); } finally { e.target.disabled = false; } };
    $('[data-smtp-test]', root).onclick = async e => {
      const to = await promptDialog('Kirim email uji ke alamat:', { title: 'Uji pengiriman', value: API.user.email }); if (!to) return;
      e.target.disabled = true;
      try { await apiFetch('PUT', '/email/settings', collect()); await apiFetch('POST', '/email/test', { to }); toast('Email uji terkirim ke ' + to); } catch (err) { toast(errMsg(err), 'err'); } finally { e.target.disabled = false; }
    };
    try {
      const { entries } = await apiFetch('GET', '/email/log');
      log.innerHTML = dataTable([
        { h: 'Waktu', f: x => new Date(x.at).toLocaleString('id-ID') },
        { h: 'Jenis', f: x => ({ send: 'Kirim dokumen', reminder: 'Pengingat', auto: 'Pengingat otomatis', test: 'Uji' }[x.kind] || esc(x.kind)) },
        { h: 'Kepada', f: x => esc(x.to_addr) },
        { h: 'Subjek', f: x => esc(x.subject || '') },
        { h: 'Status', f: x => x.status === 'sent' ? '<span class="pill st-paid">Terkirim</span>' : `<span class="pill st-overdue" title="${esc(x.error || '')}">Gagal</span>` },
      ], entries, { empty: 'Belum ada email terkirim.' });
    } catch (_) { log.innerHTML = ''; }
  });
  return pageHead('Pengaturan') + settingsTabs('#/email-settings') + `<div class="settings-grid">
    <form class="card" data-smtp onsubmit="return false"><h3>${icon('mail', 18)} Server email (SMTP)</h3>
      <p class="muted small">Gunakan SMTP penyedia email Anda (mis. Gmail dengan <i>App Password</i>, Microsoft 365, Zoho, atau layanan transaksional). Password disimpan di server dan tidak pernah dikirim ke browser.</p>
      <div class="grid g2">
        ${field('Host SMTP', '<input class="input" name="host" placeholder="smtp.gmail.com">')}
        ${field('Port', '<input class="input num" type="number" name="port" placeholder="587">')}
        ${field('Keamanan', '<select class="input" name="secure"><option value="starttls">STARTTLS (port 587)</option><option value="ssl">SSL/TLS (port 465)</option><option value="none">Tanpa enkripsi</option></select>')}
        ${field('Username', '<input class="input" name="user" autocomplete="off">')}
        ${field('Password', '<input class="input" type="password" name="pass" autocomplete="new-password">')}
        <div class="muted small" data-passhint style="align-self:end;padding-bottom:10px"></div>
        ${field('Nama pengirim', `<input class="input" name="fromName" placeholder="${esc(DB.company.name)}">`)}
        ${field('Email pengirim', '<input class="input" name="fromEmail" placeholder="faktur@perusahaan.co.id">')}
        ${field('Balas ke (opsional)', '<input class="input" name="replyTo">', 'span2')}
      </div>
      <h3>Pengingat otomatis</h3>
      <label class="check"><input type="checkbox" name="autoRemind"> Kirim pengingat otomatis untuk faktur yang jatuh tempo</label>
      ${field('Kirim pada hari ke- setelah jatuh tempo', '<input class="input" name="remindDays" placeholder="1, 7, 14">')}
      <div class="right"><button class="btn" data-smtp-test>Kirim email uji</button> <button class="btn primary" data-smtp-save>Simpan</button></div>
    </form>
    <div class="card"><h3>Riwayat email</h3><div data-maillog><div class="empty">Memuat…</div></div></div>
  </div>`;
}

/* ---------- Cadangan & pemulihan ---------- */
function pageBackups() {
  const head = pageHead('Pengaturan') + settingsTabs('#/backups');
  if (!isRemote()) return head + `<div class="settings-grid"><div class="card"><h3>Cadangan (mode lokal)</h3>
    <p class="muted">Data tersimpan di browser ini. Ekspor cadangan JSON secara berkala dan simpan di tempat aman; impor untuk memulihkan.</p>
    <div class="stack"><button class="btn" data-export-now>${icon('download', 16)} Ekspor cadangan (JSON)</button><label class="btn">Pulihkan dari file JSON<input type="file" accept="application/json,.json" data-import hidden></label></div></div></div>`;
  afterRender(async root => {
    const box = $('[data-snaps]', root);
    const load = async () => {
      try {
        const { snapshots } = await apiFetch('GET', '/backups');
        box.innerHTML = dataTable([
          { h: 'Waktu', f: x => new Date(x.created_at).toLocaleString('id-ID') },
          { h: 'Jenis', f: x => ({ auto: 'Otomatis harian', manual: 'Manual', pre_restore: 'Sebelum pemulihan', pre_import: 'Sebelum impor' }[x.kind] || esc(x.kind)) },
          { h: 'Oleh', f: x => esc(x.created_by || '') },
          { h: 'Catatan', f: x => esc(x.note || '') },
          { h: 'Jumlah data', cls: 'num', f: x => _nf.format(x.records) },
          { h: 'Ukuran', cls: 'num', f: x => Math.max(1, Math.round(x.size / 1024)) + ' KB' },
          { h: 'Tindakan', cls: 'right', f: x => `<a class="btn sm link" href="/api/backups/${x.id}/download">Unduh</a>${can('admin') ? `<button class="btn sm link" data-snap-restore="${x.id}">Pulihkan</button><button class="btn sm link danger-text" data-snap-del="${x.id}">Hapus</button>` : ''}` },
        ], snapshots, { empty: 'Belum ada cadangan.' });
      } catch (e) { box.innerHTML = `<div class="empty">${esc(errMsg(e))}</div>`; }
    };
    await load();
    const mk = $('[data-snap-new]', root);
    if (mk) mk.onclick = async () => { const note = await promptDialog('Catatan cadangan (opsional):', { title: 'Buat cadangan', okText: 'Buat cadangan' }); if (note == null) return; mk.disabled = true; try { await apiFetch('POST', '/backups', { note }); toast('Cadangan dibuat'); await load(); } catch (e) { toast(errMsg(e), 'err'); } finally { mk.disabled = false; } };
    box.addEventListener('click', async e => {
      const r = e.target.closest('[data-snap-restore]'), d = e.target.closest('[data-snap-del]');
      if (r) {
        if (!await confirmDialog('Pulihkan seluruh data perusahaan ke titik cadangan ini? Data saat ini akan diganti untuk <b>semua pengguna</b>. Cadangan otomatis dari kondisi sekarang dibuat lebih dulu.', { okText: 'Pulihkan', danger: true })) return;
        try { await apiFetch('POST', `/backups/${r.dataset.snapRestore}/restore`, {}); await loadRemote(); updateChrome(); toast('Data dipulihkan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
      }
      if (d) { if (!await confirmDialog('Hapus cadangan ini?', { okText: 'Hapus', danger: true })) return; try { await apiFetch('DELETE', '/backups/' + d.dataset.snapDel); await load(); } catch (err) { toast(errMsg(err), 'err'); } }
    });
  });
  return head + `<p class="muted small">Server membuat cadangan otomatis setiap hari bila ada perubahan (14 terakhir disimpan), serta sebelum impor atau pemulihan. Cadangan berisi seluruh data perusahaan (transaksi, kontak, akun, pengaturan); file lampiran disimpan terpisah dan tetap tersedia.</p>
    <div class="filters">${can('admin') ? `<button class="btn primary" data-snap-new>${icon('plus', 16)} Buat cadangan sekarang</button>` : ''}<button class="btn" data-export-now>${icon('download', 16)} Ekspor JSON saat ini</button></div>
    <div data-snaps><div class="empty">Memuat…</div></div>`;
}
