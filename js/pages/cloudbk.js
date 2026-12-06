'use strict';
/* Cadangan cloud terenkripsi (Google Drive / S3-kompatibel) — Batch Y */
const CB_PROV = { '': 'Belum dipilih', gdrive: 'Google Drive', s3: 'S3 / penyimpanan objek kompatibel' };
const cbSize = n => n == null ? '' : n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(2) + ' MB';
let CB_STATE = null;

function pageCloudBackup(params) {
  const head = pageHead('Cadangan Cloud', '', 'Cadangan otomatis seluruh data perusahaan, dienkripsi (AES-256-GCM) sebelum dikirim ke Google Drive atau penyimpanan S3-kompatibel milik Anda (AWS S3, Cloudflare R2, Wasabi, MinIO, IDCloudHost, dll).') + settingsTabs('#/cloud-backup');
  if (!isRemote()) return head + '<div class="card"><p class="muted">Cadangan cloud dijalankan oleh server. Aktifkan mode server/sinkronisasi untuk memakainya; dalam mode lokal gunakan menu Cadangan → unduh berkas.</p></div>';
  if (!can('admin')) return head + '<div class="card"><p class="muted">Hanya admin yang dapat mengatur cadangan cloud.</p></div>';
  if (params.ok) setTimeout(() => toast(params.ok), 50);
  if (params.err) setTimeout(() => toast(params.err, 'err'), 50);
  afterRender(root => cbLoad(root));
  return head + '<div data-cb-root><p class="muted">Memuat…</p></div>';
}

async function cbLoad(root) {
  const box = $('[data-cb-root]', root || document); if (!box) return;
  try { CB_STATE = await apiFetch('GET', '/cloud-backup'); } catch (e) { box.innerHTML = `<p class="neg">${esc(errMsg(e))}</p>`; return; }
  const c = CB_STATE.config, s3 = c.s3 || {};
  const status = c.lastError ? `<span class="pill st-overdue">Gagal: ${esc(c.lastError)}</span>` : c.lastOk ? `<span class="pill st-paid">Terakhir berhasil ${esc(fmtTime(c.lastOk))}</span>` : '<span class="pill st-open">Belum pernah</span>';
  box.innerHTML = `
  <div class="kpis">
    <div class="kpi"><span>Penyedia</span><b>${esc(CB_PROV[c.provider] || c.provider)}</b></div>
    <div class="kpi"><span>Jadwal</span><b>${c.enabled ? (c.schedule === 'weekly' ? 'Mingguan' : 'Harian') : 'Nonaktif'}</b></div>
    <div class="kpi"><span>Simpan</span><b>${c.keep} salinan terakhir</b></div>
    <div class="kpi"><span>Status</span><b>${status}</b></div>
  </div>
  <div class="settings-grid">
    <form class="card" data-cb-f onsubmit="return false">
      <h3>Tujuan penyimpanan</h3>
      ${field('Penyedia', `<select class="input" name="provider">${Object.entries(CB_PROV).map(([k, v]) => `<option value="${k}" ${c.provider === k ? 'selected' : ''}>${v}</option>`).join('')}</select>`)}
      <div data-cb-gd ${c.provider === 'gdrive' ? '' : 'hidden'}>
        ${c.gdrive.connected ? `<p>Terhubung sebagai <b>${esc(c.gdrive.email || 'akun Google')}</b>. Berkas disimpan di folder <i>BukuKas Backup</i> (akses terbatas pada berkas yang dibuat aplikasi ini).</p><button type="button" class="btn sm" data-cb-gdoff>Putuskan</button>`
          : c.gdrive.available ? `<p class="muted small">Hubungkan akun Google; aplikasi hanya dapat mengakses berkas yang dibuatnya sendiri.</p><button type="button" class="btn primary" data-cb-gdon>Hubungkan Google Drive</button>`
          : '<p class="muted small">Server belum dikonfigurasi untuk Google (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET). Gunakan S3 atau minta pengelola server mengaturnya.</p>'}
      </div>
      <div data-cb-s3 ${c.provider === 's3' ? '' : 'hidden'}>
        <div class="grid g2">
          ${field('Endpoint', `<input class="input" name="endpoint" placeholder="https://s3.ap-southeast-3.amazonaws.com" value="${esc(s3.endpoint || '')}">`, 'span2')}
          ${field('Region', `<input class="input" name="region" placeholder="ap-southeast-3" value="${esc(s3.region || '')}">`)}
          ${field('Bucket', `<input class="input" name="bucket" value="${esc(s3.bucket || '')}">`)}
          ${field('Prefiks folder (opsional)', `<input class="input" name="prefix" placeholder="bukukas/" value="${esc(s3.prefix || '')}">`)}
          ${field('Access key ID', `<input class="input" name="accessKeyId" autocomplete="off" value="${esc(s3.accessKeyId || '')}">`)}
          ${field('Secret access key', `<input class="input" type="password" name="secretAccessKey" autocomplete="new-password" placeholder="${s3.hasSecret ? '•••••• (tersimpan; kosongkan bila tidak diubah)' : ''}">`, 'span2')}
        </div>
        <p class="muted small">Gunakan kunci dengan izin terbatas pada bucket ini saja (PutObject, GetObject, ListBucket, DeleteObject).</p>
      </div>
      <h3>Enkripsi</h3>
      <div class="grid g2">
        ${field(c.hasPassphrase ? 'Frasa sandi baru (kosongkan bila tetap)' : 'Frasa sandi enkripsi (min. 12 karakter)', `<input class="input" type="password" name="passphrase" autocomplete="new-password">`)}
        ${field('Petunjuk frasa sandi (opsional)', `<input class="input" name="passHint" maxlength="80" value="${esc(c.passHint || '')}">`)}
      </div>
      ${c.hasPassphrase ? '<label class="chk"><input type="checkbox" name="confirmChange"> Saya paham cadangan lama tetap memakai frasa sandi lama</label>' : ''}
      <p class="muted small">Simpan frasa sandi di tempat aman (mis. pengelola kata sandi). Tanpa frasa sandi, cadangan <b>tidak dapat</b> dipulihkan — termasuk oleh kami.</p>
      <h3>Jadwal</h3>
      <div class="grid g2">
        ${field('Frekuensi', `<select class="input" name="schedule"><option value="daily" ${c.schedule !== 'weekly' ? 'selected' : ''}>Harian</option><option value="weekly" ${c.schedule === 'weekly' ? 'selected' : ''}>Mingguan</option></select>`)}
        ${field('Jumlah salinan disimpan', `<input class="input" type="number" min="1" max="365" name="keep" value="${c.keep}">`)}
      </div>
      <label class="chk"><input type="checkbox" name="enabled" ${c.enabled ? 'checked' : ''}> Aktifkan cadangan terjadwal</label>
      <div class="actions"><button class="btn primary" data-cb-save>Simpan pengaturan</button><button type="button" class="btn" data-cb-run ${c.provider && c.hasPassphrase ? '' : 'disabled'}>${icon('upload', 16)} Cadangkan sekarang</button></div>
    </form>
    <div class="card">
      <div class="row-between"><h3>Berkas di cloud</h3><button class="btn sm ghost" data-cb-list ${c.provider ? '' : 'disabled'}>Muat daftar</button></div>
      <div data-cb-files><p class="muted small">${c.provider ? 'Klik "Muat daftar" untuk melihat berkas cadangan.' : 'Pilih penyedia terlebih dahulu.'}</p></div>
      <h3>Riwayat</h3>
      ${dataTable([{ h: 'Waktu', f: x => fmtTime(x.at) }, { h: 'Aksi', f: x => ({ backup: 'Cadangkan', restore: 'Pulihkan', retention: 'Hapus lama', connect: 'Hubungkan' }[x.action] || esc(x.action)) }, { h: 'Berkas', f: x => `<span class="small">${esc(x.name || '')}</span>` }, { h: 'Ukuran', cls: 'right', f: x => cbSize(x.size) },
        { h: 'Hasil', f: x => x.status === 'ok' ? '<span class="pill st-paid">OK</span>' : `<span class="neg small">${esc(x.error || 'gagal')}</span>` }], CB_STATE.log, { empty: 'Belum ada aktivitas.' })}
    </div>
  </div>`;
  const f = $('[data-cb-f]', box);
  f.provider.addEventListener('change', () => { $('[data-cb-gd]', box).hidden = f.provider.value !== 'gdrive'; $('[data-cb-s3]', box).hidden = f.provider.value !== 's3'; });
}

async function cbSave() {
  const f = $('[data-cb-f]'); if (!f) return;
  const body = { provider: f.provider.value, schedule: f.schedule.value, keep: +f.keep.value || 30, enabled: f.enabled.checked };
  if (f.passphrase.value) { body.passphrase = f.passphrase.value; body.passHint = f.passHint.value; body.confirmChange = !!f.confirmChange?.checked; }
  if (body.provider === 's3') body.s3 = { endpoint: f.endpoint.value, region: f.region.value, bucket: f.bucket.value, prefix: f.prefix.value, accessKeyId: f.accessKeyId.value, secretAccessKey: f.secretAccessKey.value };
  try { await apiFetch('PUT', '/cloud-backup', body); toast('Pengaturan cadangan cloud disimpan'); cbLoad(); } catch (e) { toast(errMsg(e), 'err'); }
}

async function cbFiles() {
  const box = $('[data-cb-files]'); if (!box) return;
  box.innerHTML = '<p class="muted small">Memuat…</p>';
  try {
    const r = await apiFetch('GET', '/cloud-backup/files');
    box.innerHTML = dataTable([{ h: 'Berkas', f: x => `<span class="small">${esc(x.name)}</span>` }, { h: 'Ukuran', cls: 'right', f: x => cbSize(x.size) }, { h: 'Dibuat', f: x => x.at ? fmtTime(x.at) : '' },
      { h: '', cls: 'right', f: x => `<button class="btn sm link" data-cb-check="${esc(x.name)}">Periksa</button><button class="btn sm link" data-cb-restore="${esc(x.name)}">Pulihkan</button>` }], r.files, { empty: 'Belum ada berkas cadangan.' });
  } catch (e) { box.innerHTML = `<p class="neg small">${esc(errMsg(e))}</p>`; }
}

async function cbAskPass(title) {
  const hint = CB_STATE?.config?.passHint;
  return promptDialog('Frasa sandi enkripsi cadangan' + (hint ? ` (petunjuk: ${esc(hint)})` : '') + ':', { title, okText: 'Lanjut', type: 'password' });
}
async function cbCheck(name) {
  const pass = await cbAskPass('Periksa cadangan'); if (!pass) return;
  try { const r = await apiFetch('POST', '/cloud-backup/decrypt-check', { name, passphrase: pass }); toast(`Cadangan valid: ${r.company}, ${r.records.toLocaleString('id-ID')} catatan, dibuat ${fmtTime(r.exportedAt)}`); } catch (e) { toast(errMsg(e), 'err'); }
}
async function cbRestore(name) {
  if (!await confirmDialog(`Pulihkan data dari <b>${esc(name)}</b>? Semua data perusahaan saat ini akan diganti. Cuplikan otomatis dibuat terlebih dahulu sehingga dapat dibatalkan dari menu Cadangan.`, { okText: 'Pulihkan', danger: true })) return;
  const pass = await cbAskPass('Pulihkan cadangan'); if (!pass) return;
  const go = async otherCompany => {
    await apiFetch('POST', '/cloud-backup/restore', { name, passphrase: pass, otherCompany });
    await loadRemote(); updateChrome(); toast('Data dipulihkan dari cadangan cloud'); refresh();
  };
  try { await go(false); } catch (e) {
    if (/perusahaan lain/.test(errMsg(e)) && await confirmDialog(esc(errMsg(e)), { okText: 'Tetap pulihkan', danger: true })) { try { await go(true); } catch (e2) { toast(errMsg(e2), 'err'); } }
    else toast(errMsg(e), 'err');
  }
}

{ const prevTabs = settingsTabs;
  settingsTabs = function (active) {
    const html = prevTabs(active);
    if (!isRemote() || !can('admin')) return html;
    return html.replace(/(<a href="#\/backups"[^>]*>[^<]*<\/a>)/, `$1<a href="#/cloud-backup" class="${active === '#/cloud-backup' ? 'active' : ''}">Cadangan cloud</a>`);
  };
}
CLICK_EXT.push(
  ['[data-cb-save]', (x, e, { W }) => W(() => cbSave())],
  ['[data-cb-run]', (x, e, { W }) => W(async () => { try { const r = await apiFetch('POST', '/cloud-backup/run', {}); toast(`Cadangan terkirim: ${r.name} (${cbSize(r.size)})${r.removed ? `, ${r.removed} salinan lama dihapus` : ''}`); cbLoad(); } catch (err) { toast(errMsg(err), 'err'); cbLoad(); } })],
  ['[data-cb-list]', (x, e, { W }) => W(() => cbFiles())],
  ['[data-cb-check]', (x, e, { W }) => W(() => cbCheck(x.dataset.cbCheck))],
  ['[data-cb-restore]', (x, e, { W }) => W(() => cbRestore(x.dataset.cbRestore))],
  ['[data-cb-gdon]', (x, e, { W }) => W(async () => { try { const f = $('[data-cb-f]'); if (f && f.provider.value !== 'gdrive') await apiFetch('PUT', '/cloud-backup', { provider: 'gdrive' }); const r = await apiFetch('POST', '/cloud-backup/gdrive/start', {}); location.href = r.path; } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-cb-gdoff]', (x, e, { W }) => W(async () => { if (!await confirmDialog('Putuskan Google Drive? Berkas yang sudah ada tetap tersimpan di Drive Anda.', { okText: 'Putuskan' })) return; try { await apiFetch('POST', '/cloud-backup/gdrive/disconnect', {}); cbLoad(); } catch (err) { toast(errMsg(err), 'err'); } })],
);
