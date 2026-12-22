'use strict';
/* =========================================================
   Mode offline untuk mode server:
   - salinan data terakhir disimpan di IndexedDB perangkat ini
   - bila server tak terjangkau, aplikasi tetap terbuka dari salinan itu
   - perubahan dicatat lokal dan masuk antrean (outbox), lalu dikirim
     berurutan saat koneksi kembali; konflik disimpan untuk ditinjau
   ========================================================= */
const OFFLINE = { box: [], conflicts: [], flushing: false, timer: null, probe: null };
const LAST_KEY = 'bukukas-last-remote';
const idb = (() => {
  let p = null;
  const open = () => p || (p = new Promise((res, rej) => {
    if (typeof indexedDB === 'undefined') { rej(new Error('IndexedDB tidak tersedia')); return; }
    const r = indexedDB.open('bukukas', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const run = (mode, fn) => open().then(db => new Promise((res, rej) => { const t = db.transaction('kv', mode); const q = fn(t.objectStore('kv')); t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error); }));
  return { get: k => run('readonly', s => s.get(k)), set: (k, v) => run('readwrite', s => s.put(v, k)), del: k => run('readwrite', s => s.delete(k)) };
})();
const offKey = () => API.user ? `cache:${API.company?.id || ''}:${API.user.id}` : null;
const boxKey = () => API.user ? `bukukas-outbox:${API.user.id}` : null;

function offlineLoadBox() {
  try { const j = JSON.parse(localStorage.getItem(boxKey()) || '{}'); OFFLINE.box = j.box || []; OFFLINE.conflicts = j.conflicts || []; } catch (_) { OFFLINE.box = []; OFFLINE.conflicts = []; }
}
function offlineSaveBox() { const k = boxKey(); if (k) localStorage.setItem(k, JSON.stringify({ box: OFFLINE.box, conflicts: OFFLINE.conflicts })); offlineIndicator(); }

/* Simpan salinan data (ditunda agar tidak terlalu sering) */
function offlineSaveSoon() {
  if (!isRemote() || !API.user) return;
  clearTimeout(OFFLINE.timer);
  OFFLINE.timer = setTimeout(offlineSaveNow, 1500);
}
async function offlineSaveNow() {
  const k = offKey(); if (!k) return;
  try {
    await idb.set(k, { db: JSON.parse(JSON.stringify(DB)), rev: API.rev, epoch: API.epoch, revs: [...API.revs], company: API.company, user: API.user, at: new Date().toISOString() });
    localStorage.setItem(LAST_KEY, JSON.stringify({ key: k, userId: API.user.id, name: API.user.name, company: DB.company.name }));
  } catch (_) { /* penyimpanan perangkat penuh / mode privat */ }
}
async function offlineLoadCache() {
  let last; try { last = JSON.parse(localStorage.getItem(LAST_KEY) || 'null'); } catch (_) { last = null; }
  if (!last) return false;
  let c; try { c = await idb.get(last.key); } catch (_) { return false; }
  if (!c || !c.db) return false;
  DB = normalizeDB(c.db); _ledger = null;
  API.rev = c.rev; API.epoch = c.epoch; API.revs = new Map(c.revs); API.company = c.company; API.user = c.user;
  offlineLoadBox();
  for (const g of OFFLINE.box) offlineApply(g.ops);
  return c.at;
}
async function offlineClear() {
  const k = offKey();
  clearTimeout(OFFLINE.timer);
  try { if (k) await idb.del(k); } catch (_) { /* abaikan */ }
  localStorage.removeItem(LAST_KEY);
  const b = boxKey(); if (b) localStorage.removeItem(b);
  OFFLINE.box = []; OFFLINE.conflicts = [];
}

function offlineApply(ops) { for (const o of ops) { if (o.delete) removeLocal(o.coll, o.id); else upsertLocal(o.coll, o.data); } }
/* Antrekan satu kelompok perubahan (atomik saat dikirim) dan terapkan lokal */
function offlineQueue(ops, summary) {
  const pending = new Set(OFFLINE.box.flatMap(g => g.ops.map(o => recKey(o.coll, o.delete ? o.id : o.data.id))));
  const payload = ops.map(o => {
    const id = o.delete ? o.id : o.data.id, key = recKey(o.coll, id);
    return Object.assign({}, o.delete ? { coll: o.coll, id, delete: true } : { coll: o.coll, data: o.data }, { baseRev: API.revs.get(key) || 0, chained: pending.has(key) });
  });
  OFFLINE.box.push({ id: uid(), at: new Date().toISOString(), summary: summary || '', ops: payload, by: API.user?.name || '' });
  offlineApply(ops);
  offlineSaveBox(); offlineSaveSoon();
  setOffline(true);
  return ops.map(o => o.delete ? null : o.data);
}
/* Kirim antrean berurutan. true = antrean kosong */
async function offlineFlush() {
  if (OFFLINE.flushing || !OFFLINE.box.length) return !OFFLINE.box.length;
  OFFLINE.flushing = true; offlineIndicator();
  let sent = 0;
  try {
    while (OFFLINE.box.length) {
      const g = OFFLINE.box[0];
      const ops = g.ops.map(o => { const { chained, ...rest } = o; if (chained) rest.baseRev = API.revs.get(recKey(o.coll, o.delete ? o.id : o.data.id)) || 0; return rest; });
      let r;
      try { r = await apiFetch('POST', '/records/bulk', { ops, summary: (g.summary ? g.summary + ' ' : '') + '(dikirim dari antrean offline)' }); }
      catch (e) {
        if (e.status === 0) { setOffline(true); return false; }
        if (e.status === 401) { showAuth('Sesi Anda berakhir. Masuk lagi untuk mengirim perubahan offline.'); return false; }
        // ditolak server (konflik / validasi / hak akses): simpan untuk ditinjau, ambil versi server
        OFFLINE.conflicts.push(Object.assign({}, g, { error: e.message, status: e.status }));
        OFFLINE.box.shift(); offlineSaveBox();
        if (e.data?.coll) await onWriteError(e, e.data.coll, e.data.id);
        continue;
      }
      for (const res of r.results) {
        if (res.deleted || res.ok) { removeLocal(res.coll, res.id); API.revs.delete(recKey(res.coll, res.id)); }
        else { upsertLocal(res.coll, res.record); API.revs.set(recKey(res.coll, res.record.id), res.rev); }
      }
      OFFLINE.box.shift(); offlineSaveBox(); sent++;
    }
  } finally {
    OFFLINE.flushing = false; offlineIndicator();
    if (sent) { toast(`${sent} perubahan offline terkirim ke server`); offlineSaveSoon(); refresh(); }
    if (OFFLINE.conflicts.length && sent >= 0) offlineIndicator();
  }
  return true;
}

function setOffline(v) {
  if (!!API.offline === !!v) { offlineIndicator(); return; }
  API.offline = !!v; offlineIndicator();
  if (v) { clearInterval(OFFLINE.probe); OFFLINE.probe = setInterval(offlineProbe, 8000); }
  else clearInterval(OFFLINE.probe);
}
async function offlineProbe() {
  try { const r = await fetch('/api/health', { credentials: 'same-origin', cache: 'no-store' }); if (!r.ok) return; } catch (_) { return; }
  try { const me = await apiFetch('GET', '/me'); API.user = me.user; }
  catch (e) { if (e.status === 401) { clearInterval(OFFLINE.probe); showAuth('Koneksi kembali. Masuk lagi untuk mengirim perubahan offline.'); } return; }
  setOffline(false);
  if (await offlineFlush()) syncNow();
}
window.addEventListener('online', () => { if (isRemote() && API.offline) offlineProbe(); });

function offlineIndicator() {
  const el = document.getElementById('net-state'); if (!el) return;
  const n = OFFLINE.box.length, c = OFFLINE.conflicts.length;
  if (!isRemote() || (!API.offline && !n && !c && !OFFLINE.flushing)) { el.hidden = true; return; }
  el.hidden = false;
  el.className = 'net-state ' + (API.offline ? 'off' : c ? 'warn' : 'sync');
  el.innerHTML = API.offline ? `${icon('lock', 14)} Offline${n ? ` · ${n} perubahan menunggu` : ''}` : OFFLINE.flushing ? 'Mengirim perubahan…' : c ? `${c} perubahan offline ditolak` : `${n} perubahan menunggu`;
}
function openOfflinePanel() {
  const row = (g, i, kind) => `<tr><td>${fmtDate(g.at.slice(0, 10))} ${g.at.slice(11, 16)}</td><td>${esc(g.summary || g.ops.map(o => o.coll).join(', '))}<div class="muted small">${g.ops.map(o => esc(o.delete ? 'hapus ' + o.coll : (o.data.number || o.data.name || o.coll))).join(', ')}</div>${g.error ? `<div class="neg small">${esc(g.error)}</div>` : ''}</td><td class="right">${kind === 'c' ? `<button class="btn sm" data-off-copy="${i}">Salin data</button> <button class="btn sm link danger-text" data-off-drop="${i}">Buang</button>` : ''}</td></tr>`;
  const m = openModal({ title: 'Perubahan offline', body: `<p class="muted small">${API.offline ? 'Server tidak terjangkau. Perubahan disimpan di perangkat ini dan dikirim otomatis saat koneksi kembali.' : 'Terhubung ke server.'}</p>
    <h4>Menunggu dikirim (${OFFLINE.box.length})</h4>${OFFLINE.box.length ? `<table class="table compact"><tbody>${OFFLINE.box.map((g, i) => row(g, i, 'b')).join('')}</tbody></table>` : '<p class="muted">Tidak ada.</p>'}
    ${OFFLINE.conflicts.length ? `<h4>Ditolak server (${OFFLINE.conflicts.length})</h4><p class="muted small">Data ini diubah pengguna lain atau tidak lolos validasi. Versi server dipakai; salin data Anda bila perlu dimasukkan ulang.</p><table class="table compact"><tbody>${OFFLINE.conflicts.map((g, i) => row(g, i, 'c')).join('')}</tbody></table>` : ''}`,
  footer: `${!API.offline && OFFLINE.box.length ? '<button class="btn" data-off-send>Kirim sekarang</button>' : ''}<button class="btn primary" data-close>Tutup</button>` });
  m.el.addEventListener('click', async e => {
    const d = e.target.closest('[data-off-drop]'), cp = e.target.closest('[data-off-copy]');
    if (d) { OFFLINE.conflicts.splice(+d.dataset.offDrop, 1); offlineSaveBox(); m.close(); openOfflinePanel(); }
    else if (cp) { const g = OFFLINE.conflicts[+cp.dataset.offCopy]; try { await navigator.clipboard.writeText(JSON.stringify(g.ops.map(o => o.data || o), null, 2)); toast('Data disalin'); } catch (_) { toast('Gagal menyalin', 'err'); } }
    else if (e.target.closest('[data-off-send]')) { m.close(); offlineProbe(); }
  });
}
document.addEventListener('click', e => { if (e.target.closest('#net-state')) openOfflinePanel(); });
