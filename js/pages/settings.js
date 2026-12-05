'use strict';
/* =========================================================
   Pengaturan: perusahaan, pengguna, riwayat aktivitas, profil
   ========================================================= */
function settingsTabs(active) {
  const t = [['#/settings', 'Perusahaan']];
  if (isRemote()) {
    if (can('admin')) t.push(['#/users', 'Pengguna &amp; peran'], ['#/audit', 'Riwayat aktivitas']);
    t.push(['#/profile', 'Profil saya']);
  }
  return t.length > 1 ? tabs(t, active) : '';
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
      </fieldset>
      ${admin ? '<div class="right"><button class="btn primary" data-save-company>Simpan pengaturan</button></div>' : ''}
    </form>
    <div class="card">
      <h3>Data</h3>
      <p class="muted">${isRemote() ? 'Data tersimpan di database server dan dapat diakses oleh semua pengguna perusahaan ini.' : 'Mode lokal: semua data disimpan di browser ini (localStorage). Jalankan server untuk login multi-pengguna.'}</p>
      <p>${DB.customers.length} pelanggan · ${DB.vendors.length} pemasok · ${DB.items.length} produk · ${DB.accounts.length} akun · ${counts} transaksi</p>
      <div class="stack">
        <button class="btn" data-export>${icon('download', 16)} Ekspor cadangan (JSON)</button>
        ${admin ? `<label class="btn">Impor cadangan (JSON)<input type="file" accept="application/json,.json" data-import hidden></label>
        <button class="btn" data-reset-demo>Muat ulang data contoh</button>
        <button class="btn danger" data-reset-empty>Mulai perusahaan baru (kosong)</button>` : ''}
      </div>
    </div>
  </div>`;
}
function bindSettings(root) {
  const f = $('[data-company]', root);
  if (!f) return;
  const busyRun = async (btn, fn) => { btn.disabled = true; try { await fn(); } catch (e) { toast(errMsg(e), 'err'); } finally { btn.disabled = false; } };
  const save = $('[data-save-company]', f);
  if (save) save.onclick = () => busyRun(save, async () => {
    const d = formData(f);
    const prev = DB.company;
    DB.company = Object.assign({}, prev, d, { taxRate: num(d.taxRate), defaultTerms: num(d.defaultTerms), fiscalStartMonth: num(d.fiscalStartMonth) });
    try { await saveCompanySettings(); } catch (e) { DB.company = prev; throw e; }
    updateChrome(); toast('Pengaturan tersimpan');
  });
  $('[data-export]', root).onclick = () => download(`bukukas-${todayISO()}.json`, JSON.stringify(DB, null, 2), 'application/json');
  const imp = $('[data-import]', root);
  if (!imp) return;
  imp.onchange = async e => {
    const file = e.target.files[0]; if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!data.accounts || !data.company) throw new Error('Format tidak dikenal');
      if (!await confirmDialog('Impor akan menggantikan seluruh data perusahaan saat ini' + (isRemote() ? ' untuk semua pengguna' : '') + '. Lanjutkan?', { okText: 'Impor', danger: true })) return;
      await replaceAll(data, 'Impor cadangan'); updateChrome(); toast('Data berhasil diimpor'); refresh();
    } catch (err) { toast('Gagal impor: ' + errMsg(err), 'err'); }
    finally { e.target.value = ''; }
  };
  const demoBtn = $('[data-reset-demo]', root);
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
  standard: 'Membuat & mengubah transaksi, pelanggan, produk, akun',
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
        { h: 'Peran', f: u => `<span class="pill role-${u.role}">${ROLE_LABEL[u.role]}</span>` },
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
    ${field(isNew ? 'Password awal *' : 'Reset password (kosongkan jika tidak diubah)', `<input class="input" type="text" name="password" autocomplete="new-password" placeholder="Minimal 8 karakter">`)}
    <div class="muted small" style="align-self:end;padding-bottom:10px">${isNew ? 'Berikan password ini kepada pengguna; mereka dapat menggantinya di Profil saya.' : ''}</div>
    ${!isNew ? `<label class="check span2"><input type="checkbox" name="active" ${u.active ? 'checked' : ''}> Akun aktif (nonaktifkan untuk mencabut akses)</label>` : ''}
  </form>`;
  const m = openModal({ title: isNew ? 'Tambah pengguna' : 'Ubah pengguna', size: 'lg', body, footer: `<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>` });
  const f = $('form', m.el);
  $('[data-ok]', m.el).onclick = async e => {
    const d = formData(f);
    e.target.disabled = true;
    try {
      if (isNew) await apiFetch('POST', '/users', { name: d.name, email: d.email, role: d.role, password: d.password });
      else await apiFetch('PATCH', '/users/' + u.id, { name: d.name, role: d.role, active: d.active, password: d.password || undefined });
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
    <form class="card" data-pw onsubmit="return false"><h3>Ganti password</h3><div class="stack-form">
      ${field('Password saat ini', '<input class="input" type="password" name="current" autocomplete="current-password">')}
      ${field('Password baru', '<input class="input" type="password" name="next" minlength="8" autocomplete="new-password">')}
      ${field('Ulangi password baru', '<input class="input" type="password" name="confirm" minlength="8" autocomplete="new-password">')}
      <div><button class="btn primary" data-pw-save>Simpan password</button></div></div></form>
  </div>`;
}
