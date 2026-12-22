'use strict';
/* =========================================================
   Rolling forecast 12 bulan — Batch Y
   Jendela selalu bergerak: bulan yang sudah lewat otomatis menjadi aktual,
   12 bulan ke depan diproyeksikan dari tren / rata-rata / musiman, dan sel dapat diubah manual.
   ========================================================= */
const FC_METHODS = { avg3: 'Rata-rata 3 bulan', avg6: 'Rata-rata 6 bulan', trend: 'Tren linear 12 bulan', yoy: 'Bulan sama tahun lalu', zero: 'Nol' };
const FC_TYPES = ['income', 'oi', 'cogs', 'expense', 'oe'];
const FC_GROUPS = [['Pendapatan', ['income', 'oi']], ['Harga pokok penjualan', ['cogs']], ['Beban', ['expense', 'oe']]];
const fcYm = (base, n) => ym(addMonths(base + '-01', n));
const fcMonths = (start, n) => Array.from({ length: n }, (_, i) => fcYm(start, i));
const fcAccounts = () => DB.accounts.filter(a => FC_TYPES.includes(a.type)).sort((a, b) => String(a.code).localeCompare(String(b.code)));
const fcSign = a => ATYPE[a.type].cls === 'income' ? 1 : -1; // kontribusi ke laba

/* Aktual P&L per akun per bulan: {acctId: {ym: nilai normal}} */
function fcActuals() {
  const out = {}, acc = Object.fromEntries(fcAccounts().map(a => [a.id, a]));
  for (const p of ledger()) {
    const a = acc[p.acct]; if (!a) continue;
    const m = p.date.slice(0, 7), v = isDebitNormal(a.type) ? p.dr - p.cr : p.cr - p.dr;
    (out[a.id] ||= {})[m] = ((out[a.id] || {})[m] || 0) + v;
  }
  return out;
}
/* Proyeksi satu akun untuk bulan target, dari aktual hingga bulan `lastActual` */
function fcProject(series, method, target, lastActual, growth = 0) {
  const hist = n => fcMonths(fcYm(lastActual, -(n - 1)), n).map(m => num(series?.[m]));
  const g = 1 + num(growth) / 100;
  if (method === 'zero') return 0;
  if (method === 'avg3' || method === 'avg6') { const h = hist(method === 'avg3' ? 3 : 6); return round2(sum(h, x => x) / h.length * g); }
  if (method === 'yoy') return round2(num(series?.[fcYm(target, -12)]) * g);
  // tren linear (kuadrat terkecil) atas 12 bulan terakhir
  const h = hist(12), n = h.length, xm = (n - 1) / 2, ymn = sum(h, x => x) / n;
  let sxy = 0, sxx = 0; h.forEach((y, i) => { sxy += (i - xm) * (y - ymn); sxx += (i - xm) ** 2; });
  const slope = sxx ? sxy / sxx : 0, k = (n - 1) + monthDiff(lastActual, target);
  return round2(Math.max(0, ymn + slope * (k - xm)) * g);
}
const monthDiff = (a, b) => (+b.slice(0, 4) - +a.slice(0, 4)) * 12 + (+b.slice(5, 7) - +a.slice(5, 7));

function fcWorking() { return (DB.forecasts || []).find(f => !f.snapshot) || null; }
function fcDefaultMethod(a, act, lastActual) {
  const s = act[a.id] || {}, months = fcMonths(fcYm(lastActual, -11), 12), nz = months.filter(m => num(s[m])).length;
  if (!nz) return 'zero';
  return nz >= 12 && num(s[fcYm(lastActual, -11)]) ? 'trend' : 'avg3';
}
/* Hitung seluruh jendela: back bulan aktual + horizon bulan proyeksi */
function fcBuild(fc, { asOf = todayISO(), back = 3, horizon = 12 } = {}) {
  const cur = ym(asOf), lastActual = fcYm(cur, -1), act = fcActuals();
  const past = fcMonths(fcYm(cur, -back), back), fut = fcMonths(cur, horizon);
  const rows = fcAccounts().map(a => {
    const method = fc?.acctMethod?.[a.id] || fc?.method || fcDefaultMethod(a, act, lastActual), ov = fc?.overrides?.[a.id] || {}, s = act[a.id] || {};
    const vals = {}, src = {};
    for (const m of past) { vals[m] = round2(num(s[m])); src[m] = 'act'; }
    for (const m of fut) {
      if (ov[m] != null && ov[m] !== '') { vals[m] = num(ov[m]); src[m] = 'ov'; }
      else { vals[m] = fcProject(s, method, m, lastActual, fc?.growth?.[a.id] ?? fc?.growthAll ?? 0); src[m] = 'fc'; }
    }
    return { a, method, vals, src, total: round2(sum(fut, m => vals[m])), hist: round2(sum(fcMonths(fcYm(lastActual, -11), 12), m => num(s[m]))) };
  }).filter(r => r.hist || r.total || past.some(m => r.vals[m]) || fc?.acctMethod?.[r.a.id]);
  const tot = (types, m) => round2(sum(rows.filter(r => types.includes(r.a.type)), r => r.vals[m]));
  const months = [...past, ...fut], net = Object.fromEntries(months.map(m => [m, round2(sum(rows, r => fcSign(r.a) * r.vals[m]))]));
  return { cur, lastActual, past, fut, months, rows, tot, net };
}

function pageForecast(params) {
  const w = can('write'), fc = fcWorking(), back = Math.max(0, Math.min(12, +(params.back ?? 3))), B = fcBuild(fc, { back });
  const snaps = (DB.forecasts || []).filter(f => f.snapshot).sort((a, b) => b.created.localeCompare(a.created));
  const sum12 = types => sum(B.fut, m => B.tot(types, m)), rev = sum12(['income', 'oi']), net = sum(B.fut, m => B.net[m]);
  const last12 = fcMonths(fcYm(B.lastActual, -11), 12), act = fcActuals(), revL = sum(fcAccounts().filter(a => ['income', 'oi'].includes(a.type)), a => sum(last12, m => num(act[a.id]?.[m])));
  const netL = sum(fcAccounts(), a => fcSign(a) * sum(last12, m => num(act[a.id]?.[m])));
  const growthPct = revL ? (rev / revL - 1) * 100 : 0;
  const head = pageHead('Rolling Forecast', `${w ? `<button class="btn" data-fc-snap>Simpan versi</button>` : ''}<button class="btn" data-fc-xlsx>${icon('download', 16)} Excel</button>`,
    'Proyeksi laba rugi 12 bulan ke depan yang selalu bergulir: setiap bulan berganti, bulan lalu menjadi aktual dan satu bulan baru ditambahkan. Pilih metode per akun atau ketik angka sendiri.') + tabs(ACCT_TABS, '#/rolling-forecast');
  const kpis = `<div class="kpis row"><div class="kpi"><span>Pendapatan 12 bln ke depan</span><b>${money(Math.round(rev))}</b><small class="${growthPct >= 0 ? 'pos' : 'neg'}">${growthPct >= 0 ? '+' : ''}${_nf.format(Math.round(growthPct * 10) / 10)}% vs 12 bln terakhir</small></div>
    <div class="kpi"><span>Laba bersih 12 bln ke depan</span><b class="${net < 0 ? 'neg' : ''}">${money(Math.round(net))}</b><small>12 bln terakhir: ${money(Math.round(netL))}</small></div>
    <div class="kpi"><span>Marjin bersih proyeksi</span><b>${rev ? _nf.format(Math.round(net / rev * 1000) / 10) + '%' : '—'}</b></div>
    <div class="kpi"><span>Sel diubah manual</span><b>${sum(B.rows, r => B.fut.filter(m => r.src[m] === 'ov').length)}</b></div></div>`;
  const ctl = `<form class="actions" data-fc-ctl onsubmit="return false">
    <label class="field"><span>Bulan aktual ditampilkan</span><select class="input" name="back">${[0, 3, 6, 12].map(n => `<option value="${n}" ${n === back ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
    ${w ? `<label class="field"><span>Metode semua akun</span><select class="input" name="method"><option value="">— per akun —</option>${Object.entries(FC_METHODS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
    <label class="field"><span>Pertumbuhan semua akun %</span><input class="input num" type="number" step="any" name="growth" value="${num(fc?.growthAll)}" style="width:90px"></label>
    <button class="btn sm" data-fc-apply>Terapkan</button><button class="btn sm ghost" data-fc-reset ${fc ? '' : 'disabled'}>Hapus semua ubahan</button>` : ''}</form>`;
  const mh = m => `${MONTHS[+m.slice(5) - 1].slice(0, 3)} ${m.slice(2, 4)}`;
  const cell = (r, m) => {
    const v = r.vals[m], src = r.src[m];
    if (src === 'act' || !w) return `<td class="num fc-${src}">${v ? _nf.format(Math.round(v)) : '–'}</td>`;
    return `<td class="num fc-${src}"><input class="fc-in" data-fc-cell="${r.a.id}:${m}" value="${_nf.format(Math.round(v))}" inputmode="numeric" title="${src === 'ov' ? 'Diubah manual — kosongkan untuk kembali ke proyeksi' : FC_METHODS[r.method]}"></td>`;
  };
  let body = '';
  for (const [label, types] of FC_GROUPS) {
    const rs = B.rows.filter(r => types.includes(r.a.type)); if (!rs.length) continue;
    body += `<tr class="fc-grp"><th colspan="${B.months.length + 3}">${label}</th></tr>` + rs.map(r => `<tr><th class="fc-acct">${esc(acctLabel(r.a))}${w ? `<select class="input sm" data-fc-meth="${r.a.id}">${Object.entries(FC_METHODS).map(([k, v]) => `<option value="${k}" ${r.method === k ? 'selected' : ''}>${v}</option>`).join('')}</select>` : `<div class="muted small">${FC_METHODS[r.method]}</div>`}</th>${B.months.map(m => cell(r, m)).join('')}<td class="num"><b>${_nf.format(Math.round(r.total))}</b></td><td class="num muted">${_nf.format(Math.round(r.hist))}</td></tr>`).join('') +
      `<tr class="fc-sub"><th>Total ${label.toLowerCase()}</th>${B.months.map(m => `<td class="num">${_nf.format(Math.round(B.tot(types, m)))}</td>`).join('')}<td class="num">${_nf.format(Math.round(sum(B.fut, m => B.tot(types, m))))}</td><td></td></tr>`;
  }
  body += `<tr class="fc-net"><th>Laba (rugi) bersih</th>${B.months.map(m => `<td class="num ${B.net[m] < 0 ? 'neg' : ''}">${_nf.format(Math.round(B.net[m]))}</td>`).join('')}<td class="num ${net < 0 ? 'neg' : ''}">${_nf.format(Math.round(net))}</td><td class="num muted">${_nf.format(Math.round(netL))}</td></tr>`;
  const table = `<div class="table-wrap fc-wrap"><table class="fc-table"><thead><tr><th>Akun</th>${B.months.map(m => `<th class="num ${B.past.includes(m) ? 'fc-acthead' : ''}">${mh(m)}<div class="small muted">${B.past.includes(m) ? 'aktual' : 'proyeksi'}</div></th>`).join('')}<th class="num">12 bln ke depan</th><th class="num">12 bln lalu</th></tr></thead><tbody>${body}</tbody></table></div>
    <p class="muted small"><span class="fc-key fc-act"></span> aktual <span class="fc-key fc-fc"></span> proyeksi otomatis <span class="fc-key fc-ov"></span> diubah manual. Bulan berjalan (${mh(B.cur)}) tetap proyeksi sampai bulan berakhir.</p>`;
  const acc = snaps.length ? fcAccuracy(snaps.find(s => s.id === params.cmp) || snaps[0], snaps) : '<p class="muted small">Simpan versi forecast setiap bulan untuk membandingkan proyeksi dengan aktual (akurasi forecast).</p>';
  return head + kpis + ctl + (B.rows.length ? table : '<div class="empty">Belum ada transaksi laba rugi untuk dijadikan dasar proyeksi.</div>') + `<div class="card"><h3>Versi tersimpan &amp; akurasi</h3>${acc}</div>`;
}

function fcAccuracy(s, snaps) {
  const cur = ym(todayISO()), act = fcActuals(), months = (s.months || []).filter(m => m < cur);
  const sel = `<select class="input" data-fc-cmp>${snaps.map(x => `<option value="${x.id}" ${x.id === s.id ? 'selected' : ''}>${esc(x.name)} (${fmtDate(x.created.slice(0, 10))})</option>`).join('')}</select>`;
  if (!months.length) return `<div class="actions">${sel}</div><p class="muted small">Belum ada bulan dari versi ini yang sudah menjadi aktual.</p>`;
  const accs = fcAccounts(), line = (types, m, src) => sum(accs.filter(a => types.includes(a.type)), a => num(src === 'act' ? act[a.id]?.[m] : s.values?.[a.id]?.[m]));
  const netOf = (m, src) => sum(accs, a => fcSign(a) * num(src === 'act' ? act[a.id]?.[m] : s.values?.[a.id]?.[m]));
  const rows = months.map(m => ({ m, fr: line(['income', 'oi'], m, 'fc'), ar: line(['income', 'oi'], m, 'act'), fn: netOf(m, 'fc'), an: netOf(m, 'act') }));
  const mape = rows.filter(r => r.ar).length ? sum(rows.filter(r => r.ar), r => Math.abs(r.fr - r.ar) / Math.abs(r.ar)) / rows.filter(r => r.ar).length * 100 : null;
  return `<div class="actions">${sel}${mape != null ? `<span>Rata-rata kesalahan pendapatan (MAPE): <b>${_nf.format(Math.round(mape * 10) / 10)}%</b></span>` : ''}${can('write') ? `<button class="btn sm link danger-text" data-fc-snapdel="${s.id}">Hapus versi</button>` : ''}</div>` +
    dataTable([{ h: 'Bulan', f: r => `${MONTHS[+r.m.slice(5) - 1]} ${r.m.slice(0, 4)}` }, { h: 'Pendapatan proyeksi', cls: 'num', f: r => money(r.fr) }, { h: 'Pendapatan aktual', cls: 'num', f: r => money(r.ar) },
      { h: 'Selisih', cls: 'num', f: r => `<span class="${r.ar - r.fr < 0 ? 'neg' : 'pos'}">${money(r.ar - r.fr)}</span>` }, { h: 'Laba proyeksi', cls: 'num', f: r => money(r.fn) }, { h: 'Laba aktual', cls: 'num', f: r => money(r.an) }], rows);
}

async function fcSave(patch, msg) {
  const cur = fcWorking() || { id: uid(), name: 'Rolling forecast', created: new Date().toISOString(), acctMethod: {}, overrides: {}, growth: {} };
  try { await putRecord('forecasts', { ...cur, ...patch(cur), updated: new Date().toISOString() }); if (msg) toast(msg); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
}
function fcSetCell(acctId, m, raw) {
  const v = String(raw).replace(/[^\d,.-]/g, '').replace(/\./g, '').replace(',', '.');
  return fcSave(c => { const ov = structuredClone(c.overrides || {}); ov[acctId] = { ...(ov[acctId] || {}) }; if (v === '') delete ov[acctId][m]; else ov[acctId][m] = rp0(v); return { overrides: ov }; });
}
async function fcSnapshot() {
  const B = fcBuild(fcWorking(), { back: 0 }), name = await promptDialog('Nama versi:', { title: 'Simpan versi forecast', value: `Forecast ${MONTHS[+B.cur.slice(5) - 1]} ${B.cur.slice(0, 4)}`, okText: 'Simpan' });
  if (!name) return;
  const values = Object.fromEntries(B.rows.map(r => [r.a.id, Object.fromEntries(B.fut.map(m => [m, r.vals[m]]))]));
  try { await putRecord('forecasts', { id: uid(), snapshot: true, name, created: new Date().toISOString(), months: B.fut, values }); toast('Versi disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
}
function fcXlsx() {
  const B = fcBuild(fcWorking(), { back: 12 }), rows = [['Akun', 'Metode', ...B.months.map(m => m + (B.past.includes(m) ? ' (aktual)' : '')), '12 bln ke depan']], bold = [0];
  for (const [label, types] of FC_GROUPS) {
    const rs = B.rows.filter(r => types.includes(r.a.type)); if (!rs.length) continue;
    rows.push([label]); bold.push(rows.length - 1);
    for (const r of rs) rows.push([acctLabel(r.a), FC_METHODS[r.method], ...B.months.map(m => Math.round(r.vals[m])), Math.round(r.total)]);
    rows.push(['Total ' + label.toLowerCase(), '', ...B.months.map(m => Math.round(B.tot(types, m))), Math.round(sum(B.fut, m => B.tot(types, m)))]); bold.push(rows.length - 1);
  }
  rows.push(['Laba (rugi) bersih', '', ...B.months.map(m => Math.round(B.net[m])), Math.round(sum(B.fut, m => B.net[m]))]); bold.push(rows.length - 1);
  downloadBlob(`rolling-forecast-${B.cur}.xlsx`, xlsxBlob([{ name: 'Rolling forecast', rows, bold, widths: [34, 20, ...B.months.map(() => 14), 16] }]));
}

ACCT_TABS.splice(ACCT_TABS.findIndex(t => t[0] === '#/budgets') + 1, 0, ['#/rolling-forecast', 'Rolling forecast']);
CLICK_EXT.push(
  ['[data-fc-snap]', (x, e, { W }) => W(() => fcSnapshot())], ['[data-fc-xlsx]', () => fcXlsx()],
  ['[data-fc-apply]', (x, e, { W }) => W(() => { const f = $('[data-fc-ctl]'); return fcSave(c => ({ ...(f.method.value ? { acctMethod: {}, method: f.method.value } : {}), growthAll: num(f.growth.value) }), 'Diterapkan'); })],
  ['[data-fc-reset]', (x, e, { W }) => W(async () => { if (!await confirmDialog('Hapus semua angka yang diubah manual dan pilihan metode per akun?', { okText: 'Hapus', danger: true })) return; return fcSave(() => ({ overrides: {}, acctMethod: {}, method: '', growthAll: 0, growth: {} }), 'Forecast dikembalikan ke proyeksi otomatis'); })],
  ['[data-fc-snapdel]', (x, e, { W }) => W(async () => { if (!await confirmDialog('Hapus versi forecast ini?', { okText: 'Hapus', danger: true })) return; try { await delRecord('forecasts', x.dataset.fcSnapdel); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
);
document.addEventListener('change', e => {
  const t = e.target; if (!t.closest || !t.closest('.fc-table, [data-fc-ctl], [data-fc-cmp]') && !t.matches('[data-fc-cmp]')) return;
  if (t.matches('[data-fc-cell]')) { const [a, m] = t.dataset.fcCell.split(':'); fcSetCell(a, m, t.value); }
  else if (t.matches('[data-fc-meth]')) fcSave(c => ({ acctMethod: { ...(c.acctMethod || {}), [t.dataset.fcMeth]: t.value } }));
  else if (t.matches('[data-fc-ctl] [name=back]')) setQuery({ back: t.value });
  else if (t.matches('[data-fc-cmp]')) setQuery({ cmp: t.value });
});
