'use strict';
/* =========================================================
   Batch T (klien): portal akuntan, keamanan & perangkat
   (sesi, Google, notifikasi push, pembatasan IP), kotak masuk
   dokumen via email, feed data, dan simulasi arus kas what-if
   ========================================================= */
const needServer = title => pageHead(title) + '<div class="empty">Fitur ini tersedia saat aplikasi dijalankan dengan server.</div>';
const fmtTime = iso => { if (!iso) return '—'; const d = new Date(iso); return isNaN(d) ? '—' : `${fmtDate(iso.slice(0, 10))} ${String(d.getHours()).padStart(2, '0')}.${String(d.getMinutes()).padStart(2, '0')}`; };
function uaLabel(ua) {
  ua = String(ua || ''); if (!ua) return 'Perangkat tidak dikenal';
  const b = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : ua.split(/[\s/]/)[0];
  const o = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return o ? `${b} · ${o}` : b;
}

/* ---------- Portal akuntan ---------- */
async function switchCompany(cid) {
  if (typeof OFFLINE !== 'undefined' && OFFLINE.box.length) return toast('Kirim dulu perubahan offline sebelum berpindah perusahaan', 'err');
  try { await apiFetch('POST', '/me/switch', { companyId: cid }); location.hash = '#/'; location.reload(); }
  catch (e) { toast(errMsg(e), 'err'); }
}
function clientCard(c, active) {
  const s = c.stats || {}, chip = (v, label, cls = '') => `<div class="acc-stat ${cls}"><b>${v}</b><span>${label}</span></div>`;
  const stats = c.stats && !s.error ? `<div class="acc-stats">
      ${chip(money(s.cash), 'Saldo kas & bank')}
      ${chip(s.overdueCount ? money(s.overdueAR) : '—', `Piutang lewat tempo${s.overdueCount ? ` (${s.overdueCount})` : ''}`, s.overdueCount ? 'neg' : '')}
      ${chip(s.billsDue ? money(s.billsDue) : '—', 'Tagihan jatuh tempo 7 hari', s.billsDue ? 'warn' : '')}
      ${chip(s.review || 0, 'Mutasi bank perlu ditinjau', s.review ? 'warn' : '')}
      ${chip(s.pending || 0, 'Menunggu persetujuan', s.pending ? 'warn' : '')}
      ${chip(s.taxSoon == null ? '—' : s.taxSoon, 'Kewajiban pajak 14 hari', s.taxSoon ? 'warn' : '')}
    </div>` : c.stats?.error ? '<p class="muted small">Ringkasan tidak dapat dihitung.</p>' : '';
  return `<div class="card acc-card ${c.id === active ? 'active' : ''}">
    <div class="card-head"><div><h3>${esc(c.name)} ${c.home ? '<span class="pill">Perusahaan saya</span>' : ''} <span class="pill role-${c.role}">${ROLE_LABEL[c.role] || c.role}</span></h3>
      <div class="muted small">${s.closeDate ? `Buku ditutup s/d ${fmtDate(s.closeDate)} · ` : 'Belum tutup buku · '}${c.lastActivity ? `aktivitas terakhir ${fmtTime(c.lastActivity.at)} oleh ${esc(c.lastActivity.by || '—')}` : 'belum ada aktivitas'}</div></div>
      ${c.id === active ? '<span class="pill st-paid">Sedang dibuka</span>' : `<button class="btn primary sm" data-acc-open="${c.id}">Buka</button>`}</div>${stats}</div>`;
}
function pageAccountant() {
  if (!isRemote()) return needServer('Portal Akuntan');
  afterRender(async root => {
    const box = $('[data-acc-clients]', root);
    try {
      const r = await apiFetch('GET', '/accountant/clients?stats=1');
      const others = r.clients.filter(c => !c.home);
      box.innerHTML = (others.length ? '' : '<div class="card"><p class="muted">Anda belum memiliki akses ke perusahaan klien. Minta admin klien membuat <b>kode undangan akuntan</b> di menu Pengaturan › Portal akuntan, lalu masukkan di bawah.</p></div>') + r.clients.map(c => clientCard(c, r.active)).join('');
    } catch (e) { box.innerHTML = `<div class="empty">${esc(errMsg(e))}</div>`; }
    if (can('admin')) drawAccountantAdmin($('[data-acc-admin]', root));
  });
  return pageHead('Portal Akuntan', '', 'Satu login untuk semua klien: ringkasan pekerjaan tiap perusahaan dan perpindahan cepat antarbuku. Akuntan hanya melihat perusahaan yang mengundangnya.') + settingsTabs('#/accountant') +
    `<div data-acc-clients class="acc-list"><div class="empty">Memuat…</div></div>
    <form class="card filters" data-acc-join onsubmit="return false"><b>Gabung ke klien baru</b><input class="input mono" name="code" placeholder="AK-XXXXXXXX" style="width:180px" autocomplete="off"><button class="btn" data-acc-join-btn>Gabung</button><span class="muted small">Kode diberikan oleh admin perusahaan klien, berlaku 7 hari dan sekali pakai.</span></form>
    <div data-acc-admin></div>`;
}
async function drawAccountantAdmin(box) {
  if (!box) return;
  if (API.user.accountant) { box.innerHTML = ''; return; }
  let r; try { r = await apiFetch('GET', '/accountants'); } catch (e) { box.innerHTML = ''; return; }
  box.innerHTML = `<div class="card"><div class="card-head"><h3>Akuntan / konsultan pajak yang diberi akses ke ${esc(DB.company.name)}</h3>
      <div class="filters"><select class="input" data-acc-role><option value="standard">Peran Standar</option><option value="viewer">Hanya lihat</option><option value="admin">Admin</option></select><button class="btn primary sm" data-acc-invite>Buat kode undangan</button></div></div>
    <div data-acc-code>${r.invite ? `<p class="muted small">Kode undangan aktif (${ROLE_LABEL[r.invite.role]}) berlaku s/d ${fmtTime(new Date(r.invite.exp).toISOString())}. Kode hanya ditampilkan sekali; buat ulang bila hilang.</p>` : ''}</div>
    ${dataTable([
      { h: 'Nama', f: a => `<b>${esc(a.name)}</b><div class="muted small">${esc(a.email)}</div>` }, { h: 'Kantor akuntan', f: a => esc(a.firm) }, { h: 'Sejak', f: a => fmtDate(String(a.since).slice(0, 10)) },
      { h: 'Peran', f: a => `<select class="input" data-acc-setrole="${a.id}">${['admin', 'standard', 'viewer'].map(x => `<option value="${x}" ${x === a.role ? 'selected' : ''}>${ROLE_LABEL[x]}</option>`).join('')}</select>` },
      { h: '', cls: 'right', f: a => `<button class="btn sm danger" data-acc-revoke="${a.id}">Cabut akses</button>` },
    ], r.accountants, { empty: 'Belum ada akuntan yang diberi akses.' })}
    <p class="muted small">Akuntan masuk dengan akunnya sendiri (bukan akun karyawan Anda) sehingga setiap perubahan tercatat atas namanya di Riwayat aktivitas. Akses dapat dicabut kapan saja.</p></div>`;
}
CLICK_EXT.push(
  ['[data-acc-open]', (x, e, { W }) => W(() => switchCompany(x.dataset.accOpen))],
  ['[data-acc-join-btn]', async x => {
    const f = x.closest('form'), code = f.code.value.trim(); if (!code) return toast('Masukkan kode undangan', 'err');
    try { const r = await apiFetch('POST', '/accountant/join', { code }); toast(`Akses ke ${r.company.name} ditambahkan`); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  }],
  ['[data-acc-invite]', async x => {
    try {
      const r = await apiFetch('POST', '/accountants/invite', { role: $('[data-acc-role]').value });
      $('[data-acc-code]').innerHTML = `<div class="code-reveal"><span>Kode undangan akuntan:</span> <b class="mono">${esc(r.code)}</b> <button class="btn sm" type="button" data-copy="${esc(r.code)}">Salin</button><div class="muted small">Berikan kode ini ke akuntan Anda. Berlaku 7 hari, sekali pakai, peran ${ROLE_LABEL[r.role]}.</div></div>`;
    } catch (e) { toast(errMsg(e), 'err'); }
  }],
  ['[data-acc-revoke]', async x => {
    if (!await confirmDialog('Cabut akses akuntan ini? Sesi yang sedang membuka perusahaan ini akan dikembalikan ke perusahaannya sendiri.', { okText: 'Cabut', danger: true })) return;
    try { await apiFetch('DELETE', '/accountants/' + x.dataset.accRevoke); toast('Akses dicabut'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  }],
  ['[data-copy]', async x => { try { await navigator.clipboard.writeText(x.dataset.copy); toast('Disalin'); } catch (_) { toast('Salin manual: ' + x.dataset.copy); } }],
);
document.addEventListener('change', async e => {
  const s = e.target.closest?.('[data-acc-setrole]'); if (!s) return;
  try { await apiFetch('PATCH', '/accountants/' + s.dataset.accSetrole, { role: s.value }); toast('Peran akuntan diubah'); } catch (err) { toast(errMsg(err), 'err'); }
});

/* ---------- Keamanan & perangkat ---------- */
const PUSH_TOPICS = [['approvals', 'Persetujuan (tagihan, klaim, permintaan pembelian, cuti)'], ['payments', 'Pembayaran pelanggan diterima'], ['inbox', 'Dokumen baru di kotak masuk email'], ['automation', 'Aturan otomatisasi'], ['system', 'Pemberitahuan sistem']];
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const b64uToU8 = s => { const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)); return Uint8Array.from(b, c => c.charCodeAt(0)); };
async function currentPushSub() { if (!pushSupported()) return null; const reg = await navigator.serviceWorker.getRegistration(); return reg ? reg.pushManager.getSubscription() : null; }
function pageSecurity() {
  if (!isRemote()) return needServer('Keamanan & Perangkat');
  afterRender(root => drawSecurity(root));
  return pageHead('Keamanan &amp; Perangkat') + settingsTabs('#/security') + `<div class="settings-grid">
    <div class="card span2" data-sec-sessions><h3>Perangkat yang sedang masuk</h3><div class="empty">Memuat…</div></div>
    <div class="card" data-sec-push><h3>Notifikasi push</h3><div class="empty">Memuat…</div></div>
    <div class="card" data-sec-google><h3>Login dengan Google</h3><div class="empty">Memuat…</div></div>
    ${can('admin') && !API.user.accountant ? '<div class="card span2" data-sec-ip><h3>Batasi akses berdasarkan alamat IP</h3><div class="empty">Memuat…</div></div>' : ''}</div>`;
}
async function drawSecurity(root) {
  const sb = $('[data-sec-sessions]', root);
  try {
    const r = await apiFetch('GET', '/me/sessions');
    sb.innerHTML = `<div class="card-head"><h3>Perangkat yang sedang masuk (${r.sessions.length})</h3>${r.sessions.length > 1 ? '<button class="btn sm danger" data-sess-others>Keluarkan semua perangkat lain</button>' : ''}</div>` + dataTable([
      { h: 'Perangkat', f: s => `<b>${esc(uaLabel(s.ua))}</b>${s.current ? ' <span class="pill st-paid">Perangkat ini</span>' : ''}<div class="muted small">${esc(String(s.ua).slice(0, 90))}</div>` },
      { h: 'Alamat IP', f: s => `<span class="mono">${esc(s.ip || '—')}</span>` }, { h: 'Masuk via', f: s => s.via === 'google' ? 'Google' : 'Password' },
      { h: 'Masuk', f: s => fmtTime(s.created_at) }, { h: 'Aktif terakhir', f: s => fmtTime(s.last_seen) }, { h: 'Perusahaan dibuka', f: s => esc(s.company || '') },
      { h: '', cls: 'right', f: s => s.current ? '' : `<button class="btn sm" data-sess-del="${s.id}">Keluarkan</button>` },
    ], r.sessions) + '<p class="muted small">Tidak mengenali sebuah perangkat? Keluarkan perangkat itu lalu ganti password Anda dan aktifkan verifikasi dua langkah.</p>';
  } catch (e) { sb.innerHTML = `<h3>Perangkat</h3><div class="empty">${esc(errMsg(e))}</div>`; }
  drawPushCard($('[data-sec-push]', root));
  const gb = $('[data-sec-google]', root);
  try {
    const p = await apiFetch('GET', '/auth/providers');
    gb.innerHTML = `<h3>Login dengan Google</h3>` + (!p.google ? '<p class="muted">Login Google belum diaktifkan di server. Admin server perlu mengisi <code>GOOGLE_CLIENT_ID</code> dan <code>GOOGLE_CLIENT_SECRET</code> (OAuth client tipe Web di Google Cloud Console, redirect URI <code>' + esc(location.origin) + '/auth/google/callback</code>).</p>'
      : API.user.google ? `<p>Akun Google tertaut untuk <b>${esc(API.user.email)}</b>. Anda bisa masuk dengan tombol "Masuk dengan Google".</p><button class="btn" data-google-unlink>Putuskan tautan</button>`
        : `<p class="muted">Masuk tanpa mengetik password memakai akun Google dengan email yang sama (<b>${esc(API.user.email)}</b>). Verifikasi dua langkah tetap diminta bila aktif.</p><a class="btn" href="/auth/google">${googleIcon()} Hubungkan akun Google</a>`);
  } catch (_) { gb.innerHTML = '<h3>Login dengan Google</h3><div class="empty">Tidak tersedia.</div>'; }
  const ib = $('[data-sec-ip]', root);
  if (ib) {
    try {
      const s = await apiFetch('GET', '/security');
      ib.innerHTML = `<h3>Batasi akses berdasarkan alamat IP</h3><p class="muted small">Bila diisi, semua pengguna (termasuk akuntan dan feed data) hanya bisa mengakses perusahaan ini dari alamat berikut. Satu entri per baris: IP tunggal (<code>203.0.113.7</code>) atau rentang CIDR (<code>203.0.113.0/24</code>, IPv6 <code>2001:db8::/32</code>). Kosongkan untuk mengizinkan dari mana saja.</p>
        <form data-ip-form onsubmit="return false"><textarea class="input mono" name="ipAllow" rows="5" placeholder="203.0.113.0/24">${esc(s.ipAllow.join('\n'))}</textarea>
        <div class="filters"><span class="muted small">Alamat IP Anda saat ini: <b class="mono">${esc(s.yourIp)}</b>${s.trustProxy ? '' : ' (bila server di belakang proxy/CDN, set <code>TRUST_PROXY=1</code>)'}</span><div class="grow"></div><button class="btn sm" type="button" data-ip-add="${esc(s.yourIp)}">Tambahkan IP saya</button><button class="btn primary sm" data-ip-save>Simpan</button></div></form>`;
    } catch (e) { ib.innerHTML = `<h3>Pembatasan IP</h3><div class="empty">${esc(errMsg(e))}</div>`; }
  }
}
const googleIcon = () => '<svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true" style="vertical-align:-3px"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';
async function drawPushCard(box) {
  if (!box) return;
  if (!pushSupported()) { box.innerHTML = '<h3>Notifikasi push</h3><p class="muted">Browser ini tidak mendukung notifikasi push. Di iPhone/iPad, tambahkan BukuKas ke Layar Utama terlebih dahulu (iOS 16.4+).</p>'; return; }
  let cfg; try { cfg = await apiFetch('GET', '/push/config'); } catch (e) { box.innerHTML = `<h3>Notifikasi push</h3><div class="empty">${esc(errMsg(e))}</div>`; return; }
  const sub = await currentPushSub().catch(() => null), mine = sub && cfg.subs.length ? cfg.subs.find(() => true) : null;
  const on = !!sub, topics = mine?.topics || ['approvals', 'payments', 'inbox'];
  box.innerHTML = `<h3>Notifikasi push</h3><p class="muted small">Pemberitahuan langsung ke perangkat ini, termasuk saat BukuKas tidak sedang dibuka.${Notification.permission === 'denied' ? ' <b class="neg">Izin notifikasi diblokir di browser — buka pengaturan situs untuk mengizinkan.</b>' : ''}</p>
    <form data-push-form onsubmit="return false" class="stack-form">${PUSH_TOPICS.map(([k, l]) => `<label class="check"><input type="checkbox" name="t_${k}" ${topics.includes(k) ? 'checked' : ''}> ${l}</label>`).join('')}
    <div class="filters">${on ? '<button class="btn primary sm" data-push-on>Simpan pilihan</button><button class="btn sm" data-push-test>Kirim tes</button><button class="btn sm" data-push-off>Matikan di perangkat ini</button>' : '<button class="btn primary sm" data-push-on>Aktifkan di perangkat ini</button>'}</div></form>
    <p class="muted small">${cfg.subs.length} perangkat Anda berlangganan.</p>`;
}
async function pushEnable(form) {
  try {
    const perm = await Notification.requestPermission(); if (perm !== 'granted') return toast('Izin notifikasi tidak diberikan', 'err');
    const reg = await navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready);
    const cfg = await apiFetch('GET', '/push/config');
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToU8(cfg.publicKey) });
    const topics = PUSH_TOPICS.map(([k]) => k).filter(k => form[`t_${k}`]?.checked);
    await apiFetch('POST', '/push/subscribe', { subscription: sub.toJSON(), topics });
    toast('Notifikasi push aktif'); refresh();
  } catch (e) { toast(errMsg(e) || 'Gagal mengaktifkan notifikasi', 'err'); }
}
CLICK_EXT.push(
  ['[data-sess-del]', async x => { try { await apiFetch('DELETE', '/me/sessions/' + x.dataset.sessDel); toast('Perangkat dikeluarkan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } }],
  ['[data-sess-others]', async () => {
    if (!await confirmDialog('Keluarkan semua perangkat lain? Anda tetap masuk di perangkat ini.', { okText: 'Keluarkan', danger: true })) return;
    try { const r = await apiFetch('POST', '/me/sessions/logout-others', {}); toast(`${r.count} perangkat dikeluarkan`); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  }],
  ['[data-google-unlink]', async () => { try { await apiFetch('POST', '/me/google/unlink', {}); API.user.google = false; toast('Tautan Google diputus'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } }],
  ['[data-push-on]', x => pushEnable(x.closest('form'))],
  ['[data-push-test]', async () => { try { const r = await apiFetch('POST', '/push/test', {}); toast(`Tes dikirim ke ${r.sent} dari ${r.total} perangkat`); } catch (e) { toast(errMsg(e), 'err'); } }],
  ['[data-push-off]', async () => {
    try { const sub = await currentPushSub(); if (sub) { await apiFetch('POST', '/push/unsubscribe', { endpoint: sub.endpoint }); await sub.unsubscribe(); } toast('Notifikasi dimatikan di perangkat ini'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  }],
  ['[data-ip-add]', x => { const t = x.closest('form').ipAllow; const v = x.dataset.ipAdd; if (!t.value.split(/\s+/).includes(v)) t.value = (t.value.trim() ? t.value.trim() + '\n' : '') + v; }],
  ['[data-ip-save]', async x => {
    const list = x.closest('form').ipAllow.value.split(/[\s,;]+/).filter(Boolean);
    try { await apiFetch('PUT', '/security', { ipAllow: list }); toast(list.length ? `Akses dibatasi ke ${list.length} alamat` : 'Pembatasan IP dihapus'); } catch (e) { toast(errMsg(e), 'err'); }
  }],
);

/* ---------- Layar masuk: tombol Google & lanjutan 2FA setelah Google ---------- */
function authExtras(el) {
  const q = new URLSearchParams((location.hash.split('?')[1] || ''));
  const err = q.get('err'), ticket = q.get('gticket');
  if (err) { const box = $('[data-err]', el); if (box) box.textContent = err; }
  const f = $('form[data-auth]', el); if (!f || f.companyName) return;
  f.insertAdjacentHTML('afterend', '<div data-google-box hidden><div class="auth-or"><span>atau</span></div><a class="btn block" href="/auth/google">' + googleIcon() + ' Masuk dengan Google</a></div>');
  apiFetch('GET', '/auth/providers').then(p => { if (p.google) $('[data-google-box]', el).hidden = false; }).catch(() => {});
  if (typeof ssoLoginBox === 'function') ssoLoginBox(el);
  if (ticket) {
    f.innerHTML = `<p>Akun Google terverifikasi. Masukkan kode verifikasi dua langkah untuk melanjutkan.</p>${field('Kode verifikasi atau kode cadangan', '<input class="input" name="totp" autocomplete="one-time-code" inputmode="numeric" required>')}<div class="auth-err neg" data-err></div><button class="btn primary block" type="button" data-gtotp>Lanjutkan</button>`;
    $('[data-gtotp]', f).onclick = async () => {
      try { const r = await apiFetch('POST', '/auth/google/totp', { ticket, totp: f.totp.value }); API.user = r.user; history.replaceState(null, '', '#/'); await loadRemote(); offlineLoadBox(); enterApp(); toast(`Selamat datang, ${r.user.name}`); }
      catch (e) { $('[data-err]', f).textContent = e.message; }
    };
    setTimeout(() => f.totp.focus(), 50);
  }
}

/* ---------- Kotak masuk dokumen (email) ---------- */
let _inbox = null;
function pageDocInbox() {
  if (!isRemote()) return needServer('Kotak Masuk Dokumen');
  afterRender(root => drawDocInbox(root));
  return pageHead('Kotak Masuk Dokumen', '', 'Teruskan email berisi tagihan, faktur pemasok, atau struk ke alamat khusus perusahaan Anda; lampirannya masuk ke sini untuk dicatat.') + tabs(EXP_TABS, '#/doc-inbox') +
    '<div class="card" data-inb-cfg><div class="empty">Memuat…</div></div><div data-inb-list></div>';
}
async function drawDocInbox(root) {
  const cb = $('[data-inb-cfg]', root);
  try {
    const c = await apiFetch('GET', '/inbox/config');
    cb.innerHTML = `<h3>Alamat kotak masuk</h3>${c.address ? `<p>Kirim atau teruskan email ke <b class="mono">${esc(c.address)}</b> <button class="btn sm" data-copy="${esc(c.address)}">Salin</button></p>` : '<p class="muted small">Domain email masuk belum diatur di server (<code>INBOUND_EMAIL_DOMAIN</code>). Anda tetap dapat memakai URL webhook di bawah dengan layanan email masuk (Postmark, Mailgun Routes, SendGrid Inbound Parse via relay JSON, Cloudflare Email Workers, dll.).</p>'}
      <p class="small">URL webhook (POST JSON): <span class="mono">${esc(c.webhook)}</span> <button class="btn sm" data-copy="${esc(c.webhook)}">Salin</button>${can('admin') ? ' <button class="btn sm ghost" data-inb-rotate>Ganti alamat</button>' : ''}</p>
      <p class="muted small">Format yang diterima: JSON dengan <code>from</code>, <code>subject</code>, <code>text</code>, <code>attachments[{filename, contentType, content(base64)}]</code> — atau format webhook Postmark. Lampiran PDF, gambar, CSV, dan Excel hingga 10 MB disimpan. Rahasiakan alamat ini; siapa pun yang mengetahuinya bisa mengirim dokumen.</p>`;
  } catch (e) { cb.innerHTML = `<div class="empty">${esc(errMsg(e))}</div>`; }
  let items = [];
  try { items = (await apiFetch('GET', '/inbox')).items; } catch (e) { toast(errMsg(e), 'err'); }
  _inbox = items;
  /* Tautkan otomatis ke transaksi yang dibuat dari dokumen ini */
  const linked = new Map();
  for (const t of ['bill', 'expense']) for (const d of DB[COLLECTION[t]]) if (d.inboxId) linked.set(d.inboxId, { type: t, id: d.id, number: d.number || TXN_TYPES[t].label });
  for (const it of items) if (it.status === 'new' && linked.has(it.id)) { it.status = 'done'; it.ref = linked.get(it.id); apiFetch('PATCH', '/inbox/' + it.id, { status: 'done', ref: it.ref }).catch(() => {}); }
  const view = currentRoute.params?.view || 'new';
  const shown = items.filter(it => view === 'all' || it.status === view);
  const w = can('write');
  $('[data-inb-list]', root).innerHTML = `<nav class="seg">${[['new', 'Perlu dicatat'], ['done', 'Sudah dicatat'], ['ignored', 'Diabaikan'], ['all', 'Semua']].map(([k, l]) => `<a href="#/doc-inbox?view=${k}" class="${k === view ? 'active' : ''}">${l} (${k === 'all' ? items.length : items.filter(i => i.status === k).length})</a>`).join('')}</nav>` +
    dataTable([
      { h: 'Diterima', f: it => fmtTime(it.at) }, { h: 'Dari', f: it => esc(it.from) },
      { h: 'Subjek & lampiran', f: it => `<b>${esc(it.subject)}</b>${it.text ? `<div class="muted small">${esc(it.text.slice(0, 140))}</div>` : ''}<div>${it.files.map(fl => `<a class="chip" href="${fileHref(fl)}" target="_blank" rel="noopener">${icon('clip', 13)} ${esc(fl.name)}</a>`).join(' ') || '<span class="muted small">tanpa lampiran</span>'}</div>` },
      { h: 'Status', f: it => it.status === 'done' ? `<span class="pill st-paid">Dicatat</span>${it.ref ? ` <a href="#" data-open="${esc(it.ref.type)}" data-id="${esc(it.ref.id)}">${esc(it.ref.number)}</a>` : ''}` : it.status === 'ignored' ? '<span class="pill">Diabaikan</span>' : '<span class="pill st-open">Baru</span>' },
      { h: '', cls: 'right nowrap', f: it => !w ? '' : it.status === 'new' ? `<button class="btn sm primary" data-inb-make="bill" data-id="${it.id}">Tagihan</button> <button class="btn sm" data-inb-make="expense" data-id="${it.id}">Pengeluaran</button>${it.files.length ? ` <button class="btn sm ghost" data-inb-ai="${it.id}" title="Baca isi struk/faktur dengan AI">AI</button>` : ''} <button class="btn sm ghost" data-inb-st="ignored" data-id="${it.id}">Abaikan</button>` : `<button class="btn sm ghost" data-inb-st="new" data-id="${it.id}">Kembalikan</button>` },
    ], shown, { empty: view === 'new' ? 'Tidak ada dokumen baru. 🎉' : 'Kosong.' });
}
function inboxDoc(it, type) {
  const vend = DB.vendors.find(v => v.email && it.from.toLowerCase().includes(String(v.email).toLowerCase()));
  const base = { date: todayISO(), memo: it.subject, attachments: it.files.map(f => ({ id: f.id, name: f.name, size: f.size, mime: f.mime })), inboxId: it.id, lines: [] };
  return type === 'bill' ? { ...base, vendorId: vend?.id || '' } : { ...base, payeeType: vend ? 'vendor' : '', payeeId: vend?.id || '', payAcct: firstBank() };
}
CLICK_EXT.push(
  ['[data-inb-make]', x => { const it = (_inbox || []).find(i => i.id === x.dataset.id); if (it) openTxn(x.dataset.inbMake, null, { _doc: inboxDoc(it, x.dataset.inbMake) }); }],
  ['[data-inb-st]', async x => { try { await apiFetch('PATCH', '/inbox/' + x.dataset.id, { status: x.dataset.inbSt }); refresh(); } catch (e) { toast(errMsg(e), 'err'); } }],
  ['[data-inb-rotate]', async () => {
    if (!await confirmDialog('Ganti alamat kotak masuk? Alamat lama langsung tidak berlaku; perbarui aturan penerusan email Anda.', { okText: 'Ganti', danger: true })) return;
    try { await apiFetch('POST', '/inbox/rotate', {}); toast('Alamat baru dibuat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  }],
  ['[data-inb-ai]', async x => {
    const it = (_inbox || []).find(i => i.id === x.dataset.inbAi); if (!it) return;
    const st = typeof aiStatus === 'function' ? await aiStatus() : { enabled: false };
    if (!st.enabled) return toast('Asisten AI belum diaktifkan di server', 'err');
    const f = it.files.find(fl => /pdf|image/.test(fl.mime)) || it.files[0];
    try {
      toast('AI sedang membaca dokumen…');
      const r = await apiFetch('POST', '/ai/receipt', { fileId: f.id });
      const { doc } = receiptToExpense(r.receipt, { id: f.id, name: f.name, size: f.size, mime: f.mime });
      doc.attachments = inboxDoc(it, 'expense').attachments; doc.inboxId = it.id; doc.memo = doc.memo || it.subject;
      openTxn('expense', null, { _doc: doc });
    } catch (e) { toast(errMsg(e), 'err'); }
  }],
);
EXP_TABS.push(['#/doc-inbox', 'Kotak masuk dokumen']);

/* ---------- Feed data (Excel / Google Sheets / Power BI) ---------- */
const FEED_TABLES = [['transactions', 'Semua transaksi (jenis, nomor, tanggal, pihak, total, saldo, status)'], ['ledger', 'Buku besar per baris jurnal (akun, debit, kredit, proyek, lokasi)'], ['sales_lines', 'Baris penjualan per produk'], ['purchase_lines', 'Baris pembelian per produk/akun'], ['trial_balance', 'Neraca saldo (?asOf=YYYY-MM-DD)'], ['invoices', 'Faktur (kolom utama)'], ['customers', 'Pelanggan'], ['vendors', 'Pemasok'], ['items', 'Produk & layanan'], ['accounts', 'Bagan akun'], ['report/pl', 'Laporan laba rugi (?p=this_year)'], ['report/bs', 'Neraca'], ['report/ar_aging', 'Umur piutang']];
function pageDataFeeds() {
  if (!isRemote() || !can('admin')) return pageHead('Feed Data') + settingsTabs('#/data-feeds') + '<div class="empty">Feed data tersedia untuk admin saat aplikasi dijalankan dengan server.</div>';
  afterRender(async root => {
    const box = $('[data-feeds]', root);
    try {
      const r = await apiFetch('GET', '/feeds');
      box.innerHTML = dataTable([
        { h: 'Nama', f: f => `<b>${esc(f.name)}</b><div class="muted small mono">${esc(f.prefix)}…</div>` }, { h: 'Dibuat', f: f => fmtTime(f.created) },
        { h: 'Terakhir dipakai', f: f => f.lastUsed ? `${fmtTime(f.lastUsed)} · ${f.uses}×` : 'belum' }, { h: '', cls: 'right', f: f => `<button class="btn sm danger" data-feed-del="${f.id}">Cabut</button>` },
      ], r.feeds, { empty: 'Belum ada feed.' });
    } catch (e) { box.innerHTML = `<div class="empty">${esc(errMsg(e))}</div>`; }
  });
  return pageHead('Feed Data', '', 'Hubungkan data BukuKas ke Excel, Google Sheets, atau Power BI dengan URL baca-saja. Data diperbarui setiap kali file/lembar disegarkan.') + settingsTabs('#/data-feeds') +
    `<div class="card"><div class="card-head"><h3>Feed aktif</h3><div class="filters"><input class="input" data-feed-name placeholder="Nama, mis. Power BI direksi" style="width:220px"><button class="btn primary sm" data-feed-new>Buat feed</button></div></div><div data-feed-new-out></div><div data-feeds><div class="empty">Memuat…</div></div></div>
    <div class="settings-grid"><div class="card"><h3>Tabel yang tersedia</h3><table class="table compact">${FEED_TABLES.map(([k, l]) => `<tr><td class="mono">${k}.csv</td><td>${l}</td></tr>`).join('')}</table>
      <p class="muted small">Tambahkan <code>.json</code> untuk format JSON. Filter tanggal: <code>?from=2025-01-01&amp;to=2025-12-31</code>. Laporan lain: <code>report/&lt;kunci&gt;</code> sesuai kunci di halaman Laporan. Data gaji karyawan tidak pernah disertakan.</p></div>
    <div class="card"><h3>Cara memakai</h3><ol class="steps">
      <li><b>Excel</b>: Data › Get Data › From Web (Dari Web) › tempel URL <code>…/transactions.csv</code> › Load. Segarkan dengan Data › Refresh All.</li>
      <li><b>Google Sheets</b>: ketik <code>=IMPORTDATA("URL/transactions.csv")</code> di sel A1. Google menyegarkan otomatis sekitar tiap jam.</li>
      <li><b>Power BI</b>: Get data › Web › URL <code>…/ledger.csv</code> (atau .json) › akses Anonim. Atur jadwal refresh di Power BI Service.</li></ol>
      <p class="muted small">URL feed berisi token rahasia setara kata sandi baca-saja. Jangan dibagikan; cabut bila bocor. Pembatasan IP perusahaan juga berlaku untuk feed.</p></div></div>`;
}
CLICK_EXT.push(
  ['[data-feed-new]', async () => {
    try {
      const r = await apiFetch('POST', '/feeds', { name: $('[data-feed-name]').value });
      $('[data-feed-new-out]').innerHTML = `<div class="code-reveal"><span>URL dasar feed (hanya ditampilkan sekali):</span><div class="mono small" style="word-break:break-all">${esc(r.url)}</div><button class="btn sm" data-copy="${esc(r.url + 'transactions.csv')}">Salin URL transaksi</button> <button class="btn sm" data-copy="${esc(r.url + 'ledger.csv')}">Salin URL buku besar</button> <button class="btn sm" data-copy="${esc(`=IMPORTDATA("${r.url}transactions.csv")`)}">Salin rumus Google Sheets</button></div>`;
      const box = $('[data-feeds]'); if (box) { const list = (await apiFetch('GET', '/feeds')).feeds; box.innerHTML = dataTable([{ h: 'Nama', f: f => `<b>${esc(f.name)}</b>` }, { h: 'Dibuat', f: f => fmtTime(f.created) }, { h: '', cls: 'right', f: f => `<button class="btn sm danger" data-feed-del="${f.id}">Cabut</button>` }], list); }
    } catch (e) { toast(errMsg(e), 'err'); }
  }],
  ['[data-feed-del]', async x => {
    if (!await confirmDialog('Cabut feed ini? Lembar kerja yang memakainya tidak akan bisa disegarkan lagi.', { okText: 'Cabut', danger: true })) return;
    try { await apiFetch('DELETE', '/feeds/' + x.dataset.feedDel); toast('Feed dicabut'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  }],
);

/* ---------- Simulasi arus kas (what-if) ---------- */
const SIM_DEFAULT = { name: 'Skenario', weeks: 13, collectDelay: 0, collectPct: 100, payDelay: 0, runRate: true, rrStart: 5, salesChg: 0, costChg: 0, minCash: 0, items: [] };
/* Rata-rata kas masuk dari pelanggan & keluar ke pemasok/biaya per minggu (90 hari terakhir) */
function cashRunRate(T = todayISO()) {
  const from = addDays(T, -90), bank = new Set(DB.accounts.filter(a => a.type === 'bank').map(a => a.id));
  let inn = 0, out = 0;
  for (const x of ledger()) {
    if (!bank.has(x.acct) || x.date < from || x.date > T) continue;
    if (['payment', 'salesReceipt'].includes(x.type)) inn += x.dr - x.cr;
    if (['billPayment', 'expense'].includes(x.type)) out += x.cr - x.dr;
  }
  return { inW: Math.round(Math.max(0, inn) / 90 * 7), outW: Math.round(Math.max(0, out) / 90 * 7) };
}
function cashSim(sc, base = null, rr = null) {
  const s = { ...SIM_DEFAULT, ...sc }, W = Math.min(52, Math.max(4, Math.round(num(s.weeks) || 13)));
  const fc = base || cashForecast(W * 7), T = fc.T, R = rr || cashRunRate(T);
  const weeks = Array.from({ length: W }, (_, i) => ({ i, start: addDays(T, i * 7), end: addDays(T, i * 7 + 6), inn: 0, out: 0, rows: [] }));
  const put = (date, kind, amt, label) => { if (!(amt > 0.004)) return; const i = Math.floor(daysBetween(T, date < T ? T : date) / 7); if (i >= 0 && i < W) { weeks[i][kind === 'in' ? 'inn' : 'out'] += amt; weeks[i].rows.push({ date, kind, amt, label }); } };
  for (const e of fc.ev) {
    if (e.kind === 'in' && e.src === 'Piutang') put(addDays(e.date, num(s.collectDelay)), 'in', e.amt * num(s.collectPct) / 100, e.label);
    else if (e.kind === 'out' && e.src === 'Utang usaha') put(addDays(e.date, num(s.payDelay)), 'out', e.amt, e.label);
    else put(e.date, e.kind, e.amt * (e.kind === 'in' ? 1 + num(s.salesChg) / 100 : 1), e.label);
  }
  if (s.runRate) for (const w of weeks) if (w.i + 1 >= num(s.rrStart)) {
    w.inn += Math.round(R.inW * (1 + num(s.salesChg) / 100)); w.out += Math.round(R.outW * (1 + num(s.costChg) / 100));
  }
  for (const it of s.items || []) {
    const amt = num(it.amount); if (!amt || !it.date) continue;
    const n = it.kind === 'monthly' ? Math.max(1, Math.round(num(it.months) || 1)) : 1;
    for (let k = 0; k < n; k++) put(it.kind === 'monthly' ? addMonthsKeep(it.date, k) : it.date, amt > 0 ? 'in' : 'out', Math.abs(amt), it.desc || 'Item skenario');
  }
  let bal = fc.start, min = Infinity, minWeek = null, below = null;
  for (const w of weeks) { w.inn = round2(w.inn); w.out = round2(w.out); bal = round2(bal + w.inn - w.out); w.bal = bal; if (bal < min) { min = bal; minWeek = w; } if (below == null && bal < num(s.minCash)) below = w; }
  const burn = (weeks.at(-1).bal - fc.start) / W;
  return { s, W, start: fc.start, weeks, min, minWeek, below, end: weeks.at(-1).bal, runwayWeeks: burn < 0 ? Math.max(0, Math.floor(weeks.at(-1).bal / -burn)) + W : null, R };
}
function simChart(a, b, minCash) {
  const Wd = 720, H = 260, pl = 70, pr = 12, pt = 14, pb = 30, iw = Wd - pl - pr, ih = H - pt - pb, n = a.weeks.length;
  const vals = [a.start, ...a.weeks.map(w => w.bal), ...b.weeks.map(w => w.bal), num(minCash)];
  let lo = Math.min(0, ...vals), hi = Math.max(...vals, 1);
  const step = niceStep((hi - lo) / 4 || 1); lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
  const x = i => pl + iw * i / n, y = v => pt + ih * (1 - (v - lo) / (hi - lo || 1));
  const line = r => [r.start, ...r.weeks.map(w => w.bal)].map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const grid = []; for (let v = lo; v <= hi + step / 2; v += step) grid.push(`<line x1="${pl}" x2="${Wd - pr}" y1="${y(v)}" y2="${y(v)}" class="grid${Math.abs(v) < step / 2 ? ' zero' : ''}"/><text x="${pl - 8}" y="${y(v) + 4}" class="ax" text-anchor="end">${fmtShort(v)}</text>`);
  const ticks = a.weeks.filter((w, i) => i % Math.ceil(n / 7) === 0).map(w => `<text x="${x(w.i + 1)}" y="${H - 10}" class="ax" text-anchor="middle">${fmtDate(w.end).slice(0, 5)}</text>`).join('');
  const hits = a.weeks.map(w => { const bw = b.weeks[w.i]; return `<rect x="${x(w.i + 0.5)}" y="${pt}" width="${iw / n}" height="${ih}" fill="transparent" data-tip="${esc(`Minggu ${w.i + 1} (s/d ${fmtDate(w.end)})\nDasar: ${money(w.bal)}\nSkenario: ${money(bw.bal)}\nMasuk ${money(bw.inn)} · Keluar ${money(bw.out)}`)}"/>`; }).join('');
  const dots = b.weeks.map(w => `<circle cx="${x(w.i + 1)}" cy="${y(w.bal)}" r="3" class="sim-dot${w.bal < num(minCash) ? ' low' : ''}"/>`).join('');
  return `<svg class="sim-chart" viewBox="0 0 ${Wd} ${H}" role="img" aria-label="Grafik saldo kas mingguan: dasar dan skenario">${grid.join('')}${ticks}
    ${num(minCash) ? `<line x1="${pl}" x2="${Wd - pr}" y1="${y(num(minCash))}" y2="${y(num(minCash))}" class="sim-min"/><text x="${Wd - pr}" y="${y(num(minCash)) - 5}" class="ax" text-anchor="end">Kas minimum</text>` : ''}
    <path d="${line(a)}" class="sim-base"/><path d="${line(b)}" class="sim-scn"/>${dots}${hits}</svg>
    <div class="legend"><span><i class="sw sim-base-sw"></i>Dasar (kondisi saat ini)</span><span><i class="sw sim-scn-sw"></i>Skenario</span></div>`;
}
const fmtShort = v => { const a = Math.abs(v), s = v < 0 ? '−' : ''; return a >= 1e9 ? s + _nf.format(Math.round(a / 1e8) / 10) + ' M' : a >= 1e6 ? s + _nf.format(Math.round(a / 1e5) / 10) + ' jt' : a >= 1e3 ? s + _nf.format(Math.round(a / 1e3)) + ' rb' : s + _nf.format(Math.round(a)); };
const simKey = () => 'cash-sim:' + (API.company?.id || DB.company.name);
function simList() { return (DB.company.cashScenarios || []).length ? DB.company.cashScenarios : lsGet(simKey(), []); }
function simRead(f) {
  const items = $$('[data-sim-item]', f).map(tr => ({ kind: $('[name=ik]', tr).value, date: $('[name=id]', tr).value, months: num($('[name=im]', tr).value) || 1, amount: num($('[name=ia]', tr).value) * ($('[name=is]', tr).value === 'out' ? -1 : 1), desc: $('[name=ix]', tr).value })).filter(i => i.date && i.amount);
  return { name: f.name.value.trim() || 'Skenario', weeks: num(f.weeks.value), collectDelay: num(f.collectDelay.value), collectPct: num(f.collectPct.value), payDelay: num(f.payDelay.value), runRate: f.runRate.checked, rrStart: num(f.rrStart.value) || 1, salesChg: num(f.salesChg.value), costChg: num(f.costChg.value), minCash: num(f.minCash.value), items };
}
function simItemRow(it = {}) {
  const out = num(it.amount) < 0 || it.amount === undefined;
  return `<div class="sim-item" data-sim-item>
    <select class="input" name="is"><option value="out" ${out ? 'selected' : ''}>Kas keluar</option><option value="in" ${!out ? 'selected' : ''}>Kas masuk</option></select>
    <input class="input num" type="number" step="any" name="ia" value="${it.amount ? Math.abs(num(it.amount)) : ''}" placeholder="Jumlah">
    <button class="icon-btn" type="button" data-sim-del title="Hapus">${icon('trash', 16)}</button>
    <select class="input" name="ik"><option value="once" ${it.kind !== 'monthly' ? 'selected' : ''}>Sekali</option><option value="monthly" ${it.kind === 'monthly' ? 'selected' : ''}>Bulanan</option></select>
    <input class="input" type="date" name="id" value="${esc(it.date || addDays(todayISO(), 14))}" title="Tanggal (pertama)">
    <label class="sim-months"><input class="input num" type="number" min="1" name="im" value="${it.months || 1}" title="Berapa bulan"> bln</label>
    <input class="input sim-desc" name="ix" value="${esc(it.desc || '')}" placeholder="Keterangan, mis. gaji 2 staf baru"></div>`;
}
function pageCashSim(params) {
  const list = simList(), cur = { ...SIM_DEFAULT, ...(list.find(x => x.id === params.s) || {}) };
  afterRender(root => {
    const f = $('[data-sim]', root), out = $('[data-sim-out]', root);
    let base = null, rr = null, t = 0;
    const draw = () => {
      const sc = simRead(f), W = Math.min(52, Math.max(4, Math.round(sc.weeks || 13)));
      if (!base || base._w !== W) { base = cashForecast(W * 7); base._w = W; }
      rr = rr || cashRunRate(base.T);
      const a = cashSim({ weeks: W, runRate: sc.runRate, rrStart: sc.rrStart, minCash: sc.minCash }, base, rr), b = cashSim(sc, base, rr);
      const kpi = (label, v, sub = '', cls = '') => `<div class="kpi ${cls}"><span>${label}</span><b>${v}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;
      const d = round2(b.end - a.end);
      out.innerHTML = `<div class="kpi-row">${kpi('Saldo kas hari ini', money(b.start))}${kpi(`Saldo akhir minggu ke-${W}`, money(b.end), `${d >= 0 ? '+' : '−'}${money(Math.abs(d))} vs dasar`, b.end < 0 ? 'neg' : '')}
          ${kpi('Saldo terendah', money(b.min), b.minWeek ? `minggu ke-${b.minWeek.i + 1} (s/d ${fmtDate(b.minWeek.end)})` : '', b.min < 0 ? 'neg' : b.min < sc.minCash ? 'warn' : '')}
          ${kpi('Di bawah kas minimum', b.below ? `Minggu ke-${b.below.i + 1}` : 'Tidak', b.below ? `mulai ${fmtDate(b.below.start)}` : sc.minCash ? `batas ${money(sc.minCash)}` : 'atur batas di kiri', b.below ? 'neg' : '')}</div>
        <div class="card">${simChart(a, b, sc.minCash)}</div>
        <div class="card"><h3>Rincian mingguan (skenario)</h3><div class="table-wrap"><table class="table compact"><thead><tr><th>Minggu</th><th>Periode</th><th class="num">Kas masuk</th><th class="num">Kas keluar</th><th class="num">Saldo akhir</th><th class="num">Dasar</th><th class="num">Selisih</th></tr></thead><tbody>
          ${b.weeks.map(w => `<tr class="${w.bal < sc.minCash ? 'row-warn' : ''}"><td>${w.i + 1}</td><td class="nowrap">${fmtDate(w.start).slice(0, 5)} – ${fmtDate(w.end).slice(0, 5)}</td><td class="num pos">${money(w.inn)}</td><td class="num neg">${money(w.out)}</td><td class="num"><b class="${w.bal < 0 ? 'neg' : ''}">${money(w.bal)}</b></td><td class="num muted">${money(a.weeks[w.i].bal)}</td><td class="num">${money(round2(w.bal - a.weeks[w.i].bal))}</td></tr>`).join('')}
          </tbody></table></div>
          <p class="muted small">Dasar = piutang & utang menurut jatuh tempo, transaksi berulang, dan estimasi gaji${sc.runRate ? `, ditambah rata-rata kas masuk ${money(rr.inW)}/minggu dan keluar ${money(rr.outW)}/minggu dari 90 hari terakhir mulai minggu ke-${sc.rrStart}` : ''}. Skenario menerapkan asumsi di kiri. Ini alat perencanaan, bukan jaminan.</p></div>`;
    };
    const later = () => { clearTimeout(t); t = setTimeout(draw, 120); };
    f.addEventListener('input', later); f.addEventListener('change', later);
    f.addEventListener('click', e => {
      if (e.target.closest('[data-sim-add]')) { $('[data-sim-items]', f).insertAdjacentHTML('beforeend', simItemRow()); }
      const del = e.target.closest('[data-sim-del]'); if (del) { del.closest('[data-sim-item]').remove(); later(); }
    });
    draw();
  });
  const preset = [['', '— Muat skenario —'], ...list.map(s => [s.id, s.name])];
  return pageHead('Simulasi Arus Kas', `<select class="input" data-sim-load>${preset.map(([v, l]) => `<option value="${esc(v)}" ${v === (params.s || '') ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`, 'Uji "bagaimana jika": pelanggan membayar lebih lambat, penjualan turun, biaya naik, merekrut karyawan, atau mengambil pinjaman — lihat dampaknya pada saldo kas mingguan.') + tabs(ACCT_TABS, '#/cash-sim') +
    `<div class="sim-layout"><form class="card sim-form" data-sim onsubmit="return false">
      ${field('Nama skenario', `<input class="input" name="name" value="${esc(cur.name)}">`)}
      ${field('Horizon', `<select class="input" name="weeks">${[13, 26, 52].map(w => `<option value="${w}" ${+cur.weeks === w ? 'selected' : ''}>${w} minggu</option>`).join('')}</select>`)}
      <h4>Piutang &amp; utang</h4>
      ${field('Pelanggan membayar lebih lambat (hari)', `<input class="input num" type="number" name="collectDelay" value="${cur.collectDelay}">`)}
      ${field('Piutang yang tertagih (%)', `<input class="input num" type="number" min="0" max="100" name="collectPct" value="${cur.collectPct}">`)}
      ${field('Tunda pembayaran ke pemasok (hari)', `<input class="input num" type="number" name="payDelay" value="${cur.payDelay}">`)}
      <h4>Penjualan &amp; biaya rutin</h4>
      <label class="check"><input type="checkbox" name="runRate" ${cur.runRate ? 'checked' : ''}> Sertakan rata-rata 90 hari terakhir</label>
      ${field('Mulai minggu ke-', `<input class="input num" type="number" min="1" name="rrStart" value="${cur.rrStart}">`)}
      ${field('Perubahan penjualan (%)', `<input class="input num" type="number" step="any" name="salesChg" value="${cur.salesChg}">`)}
      ${field('Perubahan biaya (%)', `<input class="input num" type="number" step="any" name="costChg" value="${cur.costChg}">`)}
      ${field('Kas minimum yang aman', `<input class="input num" type="number" step="any" name="minCash" value="${cur.minCash || ''}" placeholder="0">`)}
      <h4>Item tambahan</h4>
      <div data-sim-items>${(cur.items || []).map(simItemRow).join('')}</div>
      <button class="btn sm" type="button" data-sim-add>${icon('plus', 14)} Tambah item</button><div class="muted small">Pinjaman, rekrutmen, belanja modal, dividen…</div>
      <div class="filters" style="margin-top:12px"><button class="btn primary sm" type="button" data-sim-save="${esc(params.s || '')}">Simpan skenario</button>${params.s ? `<button class="btn sm" type="button" data-sim-save="">Simpan sebagai baru</button><button class="btn sm danger" type="button" data-sim-remove="${esc(params.s)}">Hapus</button>` : ''}</div>
    </form><div data-sim-out></div></div>`;
}
async function simPersist(list) {
  if (can('admin')) { await saveCompany({ ...DB.company, cashScenarios: list }); }
  else lsSet(simKey(), list);
}
CLICK_EXT.push(
  ['[data-sim-save]', async x => {
    const sc = simRead(x.closest('form')), list = simList().slice(), id = x.dataset.simSave || uid();
    const i = list.findIndex(s => s.id === id); if (i >= 0) list[i] = { ...sc, id }; else list.push({ ...sc, id });
    try { await simPersist(list); toast(can('admin') ? 'Skenario disimpan untuk perusahaan' : 'Skenario disimpan di perangkat ini'); location.hash = '#/cash-sim?s=' + id; } catch (e) { toast(errMsg(e), 'err'); }
  }],
  ['[data-sim-remove]', async x => {
    if (!await confirmDialog('Hapus skenario ini?', { okText: 'Hapus', danger: true })) return;
    try { await simPersist(simList().filter(s => s.id !== x.dataset.simRemove)); location.hash = '#/cash-sim'; } catch (e) { toast(errMsg(e), 'err'); }
  }],
);
document.addEventListener('change', e => { const s = e.target.closest?.('[data-sim-load]'); if (s) location.hash = '#/cash-sim' + (s.value ? '?s=' + s.value : ''); });
ACCT_TABS.push(['#/cash-sim', 'Simulasi arus kas']);
