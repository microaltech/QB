'use strict';
/* =========================================================
   Lapisan penyimpanan: mode "remote" (server + login multi-pengguna)
   atau "local" (localStorage, bila dibuka tanpa server)
   ========================================================= */
const API = { mode: 'local', user: null, company: null, rev: 0, epoch: 0, revs: new Map(), syncing: false, timer: null, override: null };
const ROLE_LABEL = { admin: 'Admin', standard: 'Standar', viewer: 'Hanya lihat' };

async function apiFetch(method, path, body) {
  if (body === undefined && ['POST', 'PUT', 'PATCH'].includes(method)) body = {};
  let r;
  try {
    const headers = body !== undefined ? { 'Content-Type': 'application/json' } : {};
    if (API.override && method !== 'GET') headers['X-Close-Override'] = encodeURIComponent(API.override);
    r = await fetch('/api' + path, { method, credentials: 'same-origin', headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  } catch (e) { const err = new Error('Tidak dapat terhubung ke server'); err.status = 0; throw err; }
  let j = null;
  try { j = await r.json(); } catch (_) { /* bukan JSON */ }
  if (!r.ok) { const err = new Error(j?.error || 'Kesalahan server (' + r.status + ')'); err.status = r.status; err.data = j; throw err; }
  return j;
}
async function detectMode() {
  if (location.protocol === 'file:') return 'local';
  try {
    const r = await fetch('/api/health', { credentials: 'same-origin' });
    if (r.ok && (await r.json()).app === 'bukukas') return 'remote';
  } catch (_) { /* tanpa server */ }
  return 'local';
}
const isRemote = () => API.mode === 'remote';
const can = action => {
  if (!isRemote()) return true;
  const r = API.user?.role;
  if (action === 'admin') return r === 'admin';
  if (action === 'write') return r === 'admin' || r === 'standard';
  return true;
};
const recKey = (coll, id) => coll + ':' + id;

/* ---------- Muat & sinkronisasi ---------- */
async function loadRemote() {
  const d = await apiFetch('GET', '/data');
  const db = emptyDB();
  db.company = Object.assign(db.company, d.company.settings, { name: d.company.name });
  for (const k of ALL_COLLECTIONS) if (!d.collections[k]) d.collections[k] = [];
  for (const k of Object.keys(d.collections)) db[k] = d.collections[k];
  db.accounts.sort((x, y) => String(x.code).localeCompare(String(y.code)));
  DB = db; _ledger = null;
  API.company = d.company; API.rev = d.company.rev; API.epoch = d.company.epoch;
  API.revs = new Map(Object.entries(d.revs));
  // Perusahaan baru tanpa bagan akun: siapkan bagan akun standar
  if (!DB.accounts.length && can('admin')) {
    const fresh = freshCompany();
    fresh.company.name = d.company.name;
    await replaceAll(fresh, 'Menyiapkan bagan akun standar');
    return;
  }
  // Data dari versi lama: tambahkan akun sistem baru (PPN Masukan, PPh, selisih kurs, ...)
  const probe = { accounts: DB.accounts.slice() };
  const added = ensureSysAccounts(probe);
  if (added.length && can('write')) { try { await commitBatch(added.map(a => ({ coll: 'accounts', data: a })), 'Menambahkan akun sistem baru'); } catch (_) { /* pengguna lain mungkin sudah menambahkan */ } }
  offlineSaveSoon();
}
function applyCompany(c) {
  API.company = c;
  DB.company = Object.assign(emptyDB().company, c.settings, { name: c.name });
  _ledger = null;
}
async function syncNow() {
  if (!isRemote() || API.syncing || !API.user) return;
  API.syncing = true;
  try {
    if (OFFLINE.box.length && !(await offlineFlush())) return;
    let more = true, changed = false;
    while (more) {
      const s = await apiFetch('GET', '/sync?since=' + API.rev);
      if (s.company.epoch !== API.epoch) { await loadRemote(); changed = true; toast('Data perusahaan dimuat ulang (diganti oleh admin)'); break; }
      const settingsChanged = JSON.stringify(s.company.settings) !== JSON.stringify(API.company.settings);
      if (settingsChanged) { applyCompany(s.company); updateChrome(); changed = true; }
      for (const ch of s.changes) {
        if (ch.deleted) removeLocal(ch.coll, ch.id);
        else upsertLocal(ch.coll, ch.data);
        API.revs.set(recKey(ch.coll, ch.id), ch.rev);
        changed = true;
      }
      more = s.changes.length >= 5000;
      API.rev = more ? s.changes[s.changes.length - 1].rev : s.company.rev;
    }
    if (API.offline) setOffline(false);
    if (changed) { _ledger = null; refresh(); }
  } catch (e) {
    if (e.status === 0) setOffline(true);
    if (e.status === 401) showAuth('Sesi Anda berakhir. Silakan masuk lagi.');
  } finally { API.syncing = false; }
}
function startSync() {
  clearInterval(API.timer);
  API.timer = setInterval(syncNow, 10000);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow(); });

/* ---------- Operasi data (dipakai seluruh aplikasi) ---------- */
function upsertLocal(coll, rec) {
  const arr = DB[coll];
  const i = arr.findIndex(x => x.id === rec.id);
  if (i >= 0) arr[i] = rec; else arr.push(rec);
  if (coll === 'accounts') arr.sort((x, y) => String(x.code).localeCompare(String(y.code)));
  _ledger = null; offlineSaveSoon();
}
function removeLocal(coll, id) {
  const i = DB[coll].findIndex(x => x.id === id);
  if (i >= 0) DB[coll].splice(i, 1);
  _ledger = null; offlineSaveSoon();
}
/* Simpan satu catatan; mengembalikan catatan final (nomor bisa disesuaikan server) */
async function putRecord(coll, rec) {
  if (isRemote()) {
    if (API.offline) { API.override = null; return offlineQueue([{ coll, data: rec }])[0]; }
    try {
      const r = await apiFetch('PUT', `/records/${coll}/${encodeURIComponent(rec.id)}`, { data: rec, baseRev: API.revs.get(recKey(coll, rec.id)) || 0 });
      upsertLocal(coll, r.record);
      API.revs.set(recKey(coll, rec.id), r.rev);
      if (r.renumberedFrom) toast(`Nomor ${r.renumberedFrom} sudah dipakai; disimpan sebagai ${r.record.number}`);
      return r.record;
    } catch (e) { if (e.status === 0) return offlineQueue([{ coll, data: rec }])[0]; await onWriteError(e, coll, rec.id); throw e; }
    finally { API.override = null; }
  }
  API.override = null;
  upsertLocal(coll, rec); saveDB();
  return rec;
}
async function delRecord(coll, id) {
  if (isRemote()) {
    if (API.offline) { API.override = null; offlineQueue([{ coll, id, delete: true }]); return; }
    try {
      await apiFetch('DELETE', `/records/${coll}/${encodeURIComponent(id)}?baseRev=${API.revs.get(recKey(coll, id)) || 0}`);
      removeLocal(coll, id); API.revs.delete(recKey(coll, id));
      return;
    } catch (e) { if (e.status === 0) { offlineQueue([{ coll, id, delete: true }]); return; } await onWriteError(e, coll, id); throw e; }
    finally { API.override = null; }
  }
  API.override = null;
  removeLocal(coll, id); saveDB();
}
/* Beberapa perubahan sekaligus, atomik di server.
   ops: [{ coll, data }] untuk simpan, [{ coll, id, delete: true }] untuk hapus.
   Mengembalikan catatan final (urutan sama dengan ops). */
async function commitBatch(ops, summary) {
  if (!ops.length) return [];
  if (isRemote()) {
    if (API.offline) { API.override = null; return offlineQueue(ops, summary); }
    const payload = ops.map(o => o.delete ? { coll: o.coll, id: o.id, delete: true, baseRev: API.revs.get(recKey(o.coll, o.id)) || 0 }
      : { coll: o.coll, data: o.data, baseRev: API.revs.get(recKey(o.coll, o.data.id)) || 0 });
    let r;
    try { r = await apiFetch('POST', '/records/bulk', { ops: payload, summary }); }
    catch (e) { if (e.status === 0) { API.override = null; return offlineQueue(ops, summary); } if (e.data?.coll) await onWriteError(e, e.data.coll, e.data.id); else if (e.status === 401) showAuth('Sesi Anda berakhir. Silakan masuk lagi.'); throw e; }
    finally { API.override = null; }
    return r.results.map(res => {
      if (res.deleted || res.ok) { removeLocal(res.coll, res.id); API.revs.delete(recKey(res.coll, res.id)); return null; }
      upsertLocal(res.coll, res.record); API.revs.set(recKey(res.coll, res.record.id), res.rev);
      return res.record;
    });
  }
  API.override = null;
  const out = ops.map(o => { if (o.delete) { removeLocal(o.coll, o.id); return null; } upsertLocal(o.coll, o.data); return o.data; });
  saveDB();
  return out;
}
async function saveCompanySettings() {
  if (isRemote()) {
    const r = await apiFetch('PUT', '/company', { settings: DB.company });
    applyCompany(r.company);
    return;
  }
  saveDB();
}
/* Ganti seluruh data (impor / data contoh / mulai baru) */
async function replaceAll(newDB, reason) {
  if (isRemote()) {
    const collections = Object.fromEntries(ALL_COLLECTIONS.map(k => [k, newDB[k] || []]));
    await apiFetch('POST', '/company/import', { company: newDB.company, collections, reason });
    await loadRemote();
    return;
  }
  DB = normalizeDB(newDB); _ledger = null; saveDB();
}
/* ---------- Lampiran ---------- */
const MAX_FILE_REMOTE = 10 * 1024 * 1024, MAX_FILE_LOCAL = 1.5 * 1024 * 1024;
function readAsDataURL(file) { return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(new Error('Gagal membaca file')); r.readAsDataURL(file); }); }
async function uploadFile(file) {
  const max = isRemote() ? MAX_FILE_REMOTE : MAX_FILE_LOCAL;
  if (file.size > max) throw new Error(`Ukuran ${file.name} melebihi ${Math.round(max / 1048576 * 10) / 10} MB${isRemote() ? '' : ' (mode lokal)'}`);
  const dataUrl = await readAsDataURL(file);
  const meta = { name: file.name, size: file.size, mime: file.type || 'application/octet-stream' };
  if (isRemote()) { const r = await apiFetch('POST', '/files', { ...meta, data: dataUrl.split(',')[1] || '' }); return r.file; }
  return { id: uid(), ...meta, data: dataUrl };
}
function fileHref(att) {
  if (att.data) { try { const [h, b] = att.data.split(','); const bin = atob(b); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return URL.createObjectURL(new Blob([u], { type: h.slice(5).split(';')[0] })); } catch (_) { return '#'; } }
  return '/api/files/' + encodeURIComponent(att.id);
}

async function onWriteError(e, coll, id) {
  if (e.status === 401) { showAuth('Sesi Anda berakhir. Silakan masuk lagi.'); return; }
  if (e.status === 409 && e.data) {
    if (e.data.record) { upsertLocal(coll, e.data.record); API.revs.set(recKey(coll, id), e.data.rev); }
    else if (e.data.deleted) removeLocal(coll, id);
    refresh();
  }
}
function errMsg(e) { return e.status === 403 && !e.data?.error ? 'Anda tidak memiliki izin untuk tindakan ini' : e.message; }

/* =========================================================
   Layar masuk / daftar
   ========================================================= */
function showAuth(msg = '', mode = 'login') {
  clearInterval(API.timer);
  API.user = null;
  $$('#modals .modal-wrap').forEach(w => w.remove());
  document.body.classList.remove('modal-open');
  document.body.classList.add('auth-mode');
  const el = $('#auth');
  const isReg = mode === 'register';
  el.innerHTML = `<div class="auth-card">
    <div class="auth-brand"><span class="logo">BK</span><span>BukuKas</span></div>
    <h1>${isReg ? 'Daftarkan perusahaan Anda' : 'Masuk ke akun Anda'}</h1>
    <p class="muted">${isReg ? 'Akun pertama otomatis menjadi Admin. Anda bisa mengundang tim setelahnya.' : 'Akuntansi online untuk usaha Anda.'}</p>
    ${msg ? `<div class="auth-msg">${esc(msg)}</div>` : ''}
    <form data-auth onsubmit="return false" class="stack-form">
      ${isReg ? field('Nama perusahaan', '<input class="input" name="companyName" required autocomplete="organization">') + field('Nama Anda', '<input class="input" name="name" required autocomplete="name">') : ''}
      ${field('Email', '<input class="input" type="email" name="email" required autocomplete="email">')}
      ${field('Password', `<input class="input" type="password" name="password" required minlength="8" autocomplete="${isReg ? 'new-password' : 'current-password'}">`)}
      ${isReg ? '<label class="check"><input type="checkbox" name="demo" checked> Isi dengan data contoh untuk mencoba</label>' : `<div data-totp hidden>${field('Kode verifikasi (aplikasi autentikator) atau kode cadangan', '<input class="input" name="totp" maxlength="9" autocomplete="one-time-code" placeholder="123456 atau abcd-efgh">')}</div>`}
      <div class="auth-err neg" data-err></div>
      <button class="btn primary block" type="submit">${isReg ? 'Daftar &amp; masuk' : 'Masuk'}</button>
    </form>
    <p class="auth-switch">${isReg ? 'Sudah punya akun? <a href="#" data-auth-mode="login">Masuk</a>' : 'Belum punya akun? <a href="#" data-auth-mode="register">Daftarkan perusahaan</a>'}</p>
  </div>`;
  const f = $('form', el);
  $('[data-auth-mode]', el).onclick = e => { e.preventDefault(); showAuth('', e.target.dataset.authMode); };
  f.addEventListener('submit', async () => {
    const d = formData(f), btn = $('button[type=submit]', f), err = $('[data-err]', f);
    err.textContent = ''; btn.disabled = true;
    try {
      const r = await apiFetch('POST', isReg ? '/auth/register' : '/auth/login', d);
      API.user = r.user;
      await loadRemote();
      offlineLoadBox(); if (OFFLINE.box.length) offlineFlush();
      if (isReg && d.demo) {
        const demo = buildDemoData();
        demo.company.name = d.companyName.trim(); demo.company.legalName = d.companyName.trim(); demo.company.email = d.email;
        await replaceAll(demo, 'Memuat data contoh');
      }
      enterApp();
      toast(isReg ? 'Selamat datang di BukuKas!' : `Selamat datang, ${r.user.name}`);
    } catch (e) {
      err.textContent = e.message;
      if (e.data?.totpRequired) { const t = $('[data-totp]', f); t.hidden = false; $('input', t).focus(); }
    }
    finally { btn.disabled = false; }
  });
  setTimeout(() => $('input', f)?.focus(), 30);
  if (typeof authExtras === 'function') authExtras(el);
}
function enterApp() {
  document.body.classList.remove('auth-mode');
  $('#auth').innerHTML = '';
  document.body.classList.toggle('role-viewer', !can('write'));
  updateChrome();
  if (isRemote()) startSync();
  if (isRemote() && typeof loadGroupPeers === 'function') loadGroupPeers();
  render();
  clearInterval(API.recurTimer);
  const auto = async () => { await runRecurring(); if (typeof runSubscriptions === 'function') await runSubscriptions(); if (typeof runLateFees === 'function' && lateCfg().auto) await runLateFees(); };
  setTimeout(auto, 300);
  API.recurTimer = setInterval(auto, 15 * 60 * 1000);
}
async function logout() {
  if (OFFLINE.box.length && !await confirmDialog(`${OFFLINE.box.length} perubahan offline belum terkirim ke server dan akan hilang bila Anda keluar. Tetap keluar?`, { okText: 'Keluar', danger: true })) return;
  await offlineClear(); setOffline(false);
  try { await apiFetch('POST', '/auth/logout', {}); } catch (_) { /* abaikan */ }
  DB = emptyDB(); _ledger = null; API.revs = new Map();
  showAuth('Anda telah keluar.');
}
