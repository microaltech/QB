'use strict';
/* ---------- Utilitas umum ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const round2 = n => Math.round((+n || 0) * 100) / 100;
const num = v => { const n = parseFloat(v); return isNaN(n) ? 0 : n; };
const sum = (arr, f = x => x) => round2(arr.reduce((a, x) => a + (+f(x) || 0), 0));

const _nf = new Intl.NumberFormat('id-ID', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
function money(n, symbol = true) {
  n = round2(n);
  const s = _nf.format(Math.abs(n));
  return (n < 0 ? '-' : '') + (symbol ? 'Rp ' : '') + s;
}
const _nf2 = new Intl.NumberFormat('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/* Jumlah dalam mata uang tertentu (IDR → "Rp") */
function moneyC(n, cur, symbol = true) {
  if (!cur || cur === 'IDR') return money(n, symbol);
  n = round2(n);
  return (n < 0 ? '-' : '') + (symbol ? cur + ' ' : '') + (cur === 'JPY' ? _nf : _nf2).format(Math.abs(n));
}
function moneyShort(n) {
  const a = Math.abs(n), sign = n < 0 ? '-' : '';
  if (a >= 1e9) return sign + 'Rp ' + _nf.format(round2(a / 1e9)) + ' M';
  if (a >= 1e6) return sign + 'Rp ' + _nf.format(Math.round(a / 1e5) / 10) + ' jt';
  if (a >= 1e3) return sign + 'Rp ' + _nf.format(Math.round(a / 1e3)) + ' rb';
  return sign + 'Rp ' + _nf.format(a);
}
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* Tanggal disimpan sebagai string ISO 'YYYY-MM-DD' */
function isoDate(d) { const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000); return z.toISOString().slice(0, 10); }
const todayISO = () => isoDate(new Date());
function parseISO(iso) { return new Date(iso + 'T00:00:00'); }
function addDays(iso, n) { const d = parseISO(iso); d.setDate(d.getDate() + n); return isoDate(d); }
function daysBetween(a, b) { return Math.round((parseISO(b) - parseISO(a)) / 86400000); }
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const MONTHS_LONG = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
function fmtDate(iso) { if (!iso) return ''; const [y, m, d] = iso.split('-'); return `${d}/${m}/${y}`; }
function fmtDateLong(iso) { if (!iso) return ''; const [y, m, d] = iso.split('-'); return `${+d} ${MONTHS_LONG[+m - 1]} ${y}`; }
function monthStart(iso) { return iso.slice(0, 8) + '01'; }
function monthEnd(iso) { const d = parseISO(monthStart(iso)); d.setMonth(d.getMonth() + 1); d.setDate(0); return isoDate(d); }
function addMonths(iso, n) { const d = parseISO(monthStart(iso)); d.setMonth(d.getMonth() + n); return isoDate(d); }

/* Rentang periode standar */
const PERIODS = {
  today: 'Hari ini', this_week: 'Minggu ini', this_month: 'Bulan ini', last_month: 'Bulan lalu',
  last30: '30 hari terakhir', this_quarter: 'Kuartal ini', last_quarter: 'Kuartal lalu',
  this_year: 'Tahun ini', last_year: 'Tahun lalu', last12: '12 bulan terakhir', all: 'Semua tanggal', custom: 'Kustom'
};
function periodRange(key) {
  const t = todayISO(), y = +t.slice(0, 4), m = +t.slice(5, 7);
  const q = Math.floor((m - 1) / 3);
  switch (key) {
    case 'today': return { from: t, to: t };
    case 'this_week': { const d = parseISO(t); const dow = (d.getDay() + 6) % 7; return { from: addDays(t, -dow), to: addDays(t, 6 - dow) }; }
    case 'this_month': return { from: monthStart(t), to: monthEnd(t) };
    case 'last_month': { const s = addMonths(t, -1); return { from: s, to: monthEnd(s) }; }
    case 'last30': return { from: addDays(t, -29), to: t };
    case 'this_quarter': { const s = `${y}-${String(q * 3 + 1).padStart(2, '0')}-01`; return { from: s, to: monthEnd(addMonths(s, 2)) }; }
    case 'last_quarter': { const s = addMonths(`${y}-${String(q * 3 + 1).padStart(2, '0')}-01`, -3); return { from: s, to: monthEnd(addMonths(s, 2)) }; }
    case 'this_year': return { from: `${y}-01-01`, to: `${y}-12-31` };
    case 'last_year': return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31` };
    case 'last12': return { from: addMonths(t, -11), to: monthEnd(t) };
    default: return { from: '1900-01-01', to: '2999-12-31' };
  }
}
function periodSelect(name, sel, keys = Object.keys(PERIODS)) {
  return `<select name="${name}" class="input">${keys.map(k => `<option value="${k}" ${k === sel ? 'selected' : ''}>${PERIODS[k]}</option>`).join('')}</select>`;
}

function download(filename, text, mime = 'text/plain') {
  const blob = new Blob([text], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function toCSV(rows, d = ',') {
  return rows.map(r => r.map(c => {
    const s = String(c ?? '');
    return /[",\n;\t]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }).join(d)).join('\n');
}
/* RNG deterministik untuk data contoh */
function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
