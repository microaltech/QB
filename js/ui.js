'use strict';
/* =========================================================
   Komponen UI: modal, toast, tabel, helper form, router
   ========================================================= */
const ICONS = {
  spark: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
  home: '<path d="M3 11l9-8 9 8v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/>',
  sales: '<path d="M4 4h16v16H4z"/><path d="M8 9h8M8 13h8M8 17h5"/>',
  expense: '<path d="M3 7h18v12H3z"/><path d="M3 11h18"/><path d="M7 15h3"/>',
  bank: '<path d="M3 10l9-6 9 6"/><path d="M5 10v8M9 10v8M15 10v8M19 10v8M3 20h18"/>',
  people: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14.6c2.6.2 4.6 1.9 5.3 4.9"/>',
  box: '<path d="M3 7l9-4 9 4v10l-9 4-9-4z"/><path d="M3 7l9 4 9-4M12 11v10"/>',
  book: '<path d="M4 4h11a3 3 0 0 1 3 3v13H7a3 3 0 0 1-3-3z"/><path d="M4 17a3 3 0 0 1 3-3h11"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  tax: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  upload: '<path d="M12 15V3M7 8l5-5 5 5M4 21h16"/>',
  check: '<path d="M5 12l5 5L20 7"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  print: '<path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="1"/><path d="M6 14h12v7H6z"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5M4 21h16"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  clip: '<path d="M21 11.5l-8.5 8.5a5 5 0 0 1-7-7L14 4.5a3.3 3.3 0 0 1 4.7 4.7L10.2 17.7a1.7 1.7 0 0 1-2.4-2.4L15.5 7.6"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
  repeat: '<path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7M12 17h.01"/>',
};
const icon = (name, size = 18) => `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;

/* ---------- Toast ---------- */
function toast(msg, kind = 'ok') {
  const t = document.createElement('div');
  t.className = 'toast ' + kind; t.textContent = msg;
  $('#toasts').appendChild(t);
  setTimeout(() => t.classList.add('show'), 10);
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, 2800);
}

/* ---------- Modal ---------- */
function openModal({ title, body = '', footer = '', size = 'md', onClose, cls = '' }) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-wrap size-' + size;
  wrap.innerHTML = `<div class="modal ${cls}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <div class="modal-head"><h2>${title}</h2><button class="icon-btn" data-close title="Tutup (Esc)">${icon('close', 22)}</button></div>
    <div class="modal-body">${body}</div>
    ${footer ? `<div class="modal-foot">${footer}</div>` : ''}
  </div>`;
  $('#modals').appendChild(wrap);
  document.body.classList.add('modal-open');
  const m = {
    el: wrap,
    close() {
      wrap.remove();
      if (!$('#modals').children.length) document.body.classList.remove('modal-open');
      onClose && onClose();
    }
  };
  wrap.addEventListener('mousedown', e => { if (e.target === wrap && size !== 'full') m.close(); });
  $$('[data-close]', wrap).forEach(b => b.addEventListener('click', () => m.close()));
  wrap._modal = m;
  setTimeout(() => { const f = $('input:not([type=hidden]):not([readonly]),select,textarea', $('.modal-body', wrap)); f && f.focus(); }, 30);
  return m;
}
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { const all = $$('#modals .modal-wrap'); if (all.length) all[all.length - 1]._modal.close(); }
});
function confirmDialog(msg, { okText = 'Ya', danger = false, title = 'Konfirmasi', cancelText = 'Batal' } = {}) {
  return new Promise(res => {
    let done = false;
    const m = openModal({
      title, size: 'sm', body: `<p>${msg}</p>`,
      footer: `<button class="btn" data-close>${cancelText}</button><button class="btn confirm-ok ${danger ? 'danger' : 'primary'}" data-ok>${okText}</button>`,
      onClose: () => { if (!done) res(false); }
    });
    $('[data-ok]', m.el).onclick = () => { done = true; m.close(); res(true); };
  });
}

function promptDialog(msg, { title = 'Masukkan nilai', type = 'text', okText = 'OK', value = '' } = {}) {
  return new Promise(res => {
    let done = false;
    const m = openModal({
      title, size: 'sm', body: `<p>${msg}</p><form onsubmit="return false"><input class="input" type="${type}" name="v" value="${esc(value)}" style="width:100%" autocomplete="off"></form>`,
      footer: `<button class="btn" data-close>Batal</button><button class="btn primary confirm-ok" data-ok>${okText}</button>`,
      onClose: () => { if (!done) res(null); }
    });
    const ok = () => { done = true; const v = $('[name=v]', m.el).value; m.close(); res(v); };
    $('[data-ok]', m.el).onclick = ok;
    $('form', m.el).addEventListener('submit', ok);
  });
}

/* ---------- Helper HTML ---------- */
function options(list, sel, { blank = null, label = x => x.name, value = x => x.id } = {}) {
  let h = blank !== null ? `<option value="">${esc(blank)}</option>` : '';
  for (const x of list) { const v = value(x); h += `<option value="${esc(v)}" ${v === sel ? 'selected' : ''}>${esc(label(x))}</option>`; }
  return h;
}
function acctOptions(sel, filter = () => true, blank = 'Pilih akun') {
  let h = blank !== null ? `<option value="">${esc(blank)}</option>` : '';
  for (const t of ACCOUNT_TYPES) {
    const list = DB.accounts.filter(a => a.type === t.key && (a.active !== false || a.id === sel) && filter(a));
    if (!list.length) continue;
    h += `<optgroup label="${esc(t.label)}">` + list.map(a => `<option value="${a.id}" ${a.id === sel ? 'selected' : ''}>${esc(acctLabel(a))}</option>`).join('') + '</optgroup>';
  }
  return h;
}
const isPayAcct = a => ['bank', 'cc'].includes(a.type);
const activeOnly = (list, sel) => list.filter(x => x.active !== false || x.id === sel).sort((a, b) => a.name.localeCompare(b.name));

function statusPill(s) {
  return `<span class="pill st-${s.key}">${esc(s.label)}</span>`;
}
function dataTable(cols, rows, { empty = 'Belum ada data.', rowAttr = () => '', foot = '' } = {}) {
  if (!rows.length) return `<div class="empty">${empty}</div>`;
  return `<div class="table-wrap"><table class="table">
    <thead><tr>${cols.map(c => `<th class="${c.cls || ''}">${c.h}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(r => `<tr ${rowAttr(r)}>${cols.map(c => `<td class="${c.cls || ''}">${c.f(r)}</td>`).join('')}</tr>`).join('')}</tbody>
    ${foot ? `<tfoot>${foot}</tfoot>` : ''}
  </table></div>`;
}
function formData(root) {
  const o = {};
  $$('[name]', root).forEach(el => {
    if (el.closest('[data-line]')) return;
    if (el.type === 'checkbox') o[el.name] = el.checked;
    else if (el.type === 'radio') { if (el.checked) o[el.name] = el.value; }
    else o[el.name] = el.value;
  });
  return o;
}
function field(label, inner, cls = '') { return `<label class="field ${cls}"><span>${label}</span>${inner}</label>`; }

/* Tab dalam halaman */
function tabs(items, active) {
  return `<nav class="tabs">${items.map(([href, label]) => `<a href="${href}" class="${href === active ? 'active' : ''}">${label}</a>`).join('')}</nav>`;
}
function pageHead(title, actions = '', sub = '') {
  return `<div class="page-head"><div><h1>${title}</h1>${sub ? `<div class="sub">${sub}</div>` : ''}</div><div class="actions">${actions}</div></div>`;
}
function txnLink(t) {
  return `<a href="#" data-open="${t.type}" data-id="${t.id}">${esc(TXN_TYPES[t.type].label)}${t.num ? ' ' + esc(t.num) : ''}</a>`;
}

/* ---------- Router ---------- */
const ROUTES = [];
function route(pattern, handler, nav) { ROUTES.push({ re: new RegExp('^' + pattern.replace(/:\w+/g, '([^/]+)') + '$'), handler, nav }); }
let currentRoute = null;
function render() {
  const hash = location.hash.replace(/^#/, '') || '/dashboard';
  const [path, qs] = hash.split('?');
  const params = Object.fromEntries(new URLSearchParams(qs || ''));
  for (const r of ROUTES) {
    const m = path.match(r.re);
    if (m) {
      currentRoute = { path, params, args: m.slice(1).map(decodeURIComponent) };
      $$('#nav a').forEach(a => a.classList.toggle('active', a.dataset.nav === r.nav));
      const main = $('#main');
      if (typeof routeAllowed === 'function' && !routeAllowed(r.nav)) {
        if (path === '/dashboard') { location.hash = '#' + firstAllowedRoute(); return; }
        main.innerHTML = noAccessPage(); main.dataset.page = r.nav; return;
      }
      try { main.innerHTML = r.handler(...currentRoute.args, params) || ''; }
      catch (e) { console.error(e); main.innerHTML = `<div class="empty">Terjadi kesalahan: ${esc(e.message)}</div>`; }
      main.dataset.page = r.nav;
      document.body.classList.remove('nav-open');
      if (main._after) { const f = main._after; main._after = null; f(main); }
      return;
    }
  }
  location.hash = '#/dashboard';
}
function afterRender(fn) { $('#main')._after = fn; }
function refresh() { const y = window.scrollY; render(); window.scrollTo(0, y); }
function setQuery(patch) {
  const p = Object.assign({}, currentRoute.params, patch);
  Object.keys(p).forEach(k => (p[k] === '' || p[k] == null) && delete p[k]);
  const qs = new URLSearchParams(p).toString();
  location.hash = '#' + currentRoute.path + (qs ? '?' + qs : '');
}
