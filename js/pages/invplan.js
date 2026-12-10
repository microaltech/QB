/* =========================================================
   Batch BI — Persediaan cerdas
   1. Peramalan permintaan bulanan per produk: rata-rata bergerak, penghalusan eksponensial (SES), Holt (tren),
      Holt-Winters aditif (musiman 12 bulan), naif musiman; metode dipilih otomatis dari uji holdout (MAPE/WAPE)
   2. Stok pengaman, EOQ, dan titik pesan ulang dari hasil peramalan & galat peramalan → draf PO
   3. Stok lambat/mati: diskon cuci gudang per umur stok, promo otomatis, dan cadangan penurunan nilai
      persediaan ke nilai realisasi bersih (PSAK 14) dengan jurnal penyesuaian/pemulihan
   ========================================================= */
SYS_ACCOUNTS.push(
  ['a1199', '1-1199', 'Cadangan Penurunan Nilai Persediaan', 'inventory', 'inv_nrv'],
  ['a5150', '5-5150', 'Rugi Penurunan Nilai Persediaan', 'cogs', 'nrv_loss'],
);
INV_TABS.push(['#/inv-plan', 'Perencanaan stok']);

/* ---------- 1. Peramalan ---------- */
/* Deret permintaan bulanan (pemakaian: penjualan + bahan produksi) hingga bulan lengkap terakhir sebelum asOf */
function ipSeries(asOf = todayISO(), months = 36, M = stockMovesAll()) {
  const end = ymAdd(ym(asOf), -1), start = ymAdd(end, -(months - 1)), by = new Map();
  for (const x of M) if (USE_KINDS.has(x.kind) && x.qty < 0) { const m = ym(x.date); if (m < start || m > end) continue; const k = x.itemId; if (!by.has(k)) by.set(k, {}); by.get(k)[m] = (by.get(k)[m] || 0) - x.qty; }
  const out = new Map();
  for (const [k, o] of by) { const first = Object.keys(o).sort()[0], ys = []; for (let m = first; m <= end; m = ymAdd(m, 1)) ys.push(round2(o[m] || 0)); out.set(k, { first, end, y: ys }); }
  return out;
}
const ipAvg = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0;
/* Satu model: ramalan satu-langkah f[t] (hanya memakai data < t) + fungsi ramalan k langkah ke depan */
function ipRun(m, y, p = {}) {
  const n = y.length, f = Array(n).fill(null); let fc = () => 0;
  if (m === 'sma') { if (n < 4) return null; for (let t = 3; t < n; t++) f[t] = ipAvg(y.slice(t - 3, t)); const v = ipAvg(y.slice(-3)); fc = () => v; }
  else if (m === 'snaive') { if (n < 13) return null; for (let t = 12; t < n; t++) f[t] = y[t - 12]; fc = k => y[n - 12 + ((k - 1) % 12)]; }
  else if (m === 'ses') { if (n < 3) return null; let l = y[0]; for (let t = 1; t < n; t++) { f[t] = l; l = p.a * y[t] + (1 - p.a) * l; } fc = () => l; }
  else if (m === 'holt') { if (n < 4) return null; let l = y[0], b = y[1] - y[0]; for (let t = 1; t < n; t++) { f[t] = l + b; const l0 = l; l = p.a * y[t] + (1 - p.a) * (l + b); b = p.b * (l - l0) + (1 - p.b) * b; } fc = k => l + k * b; }
  else if (m === 'hw') {
    if (n < 24) return null; let l = ipAvg(y.slice(0, 12)), b = (ipAvg(y.slice(12, 24)) - l) / 12; const s = y.slice(0, 12).map(v => v - l);
    for (let t = 12; t < n; t++) { const i = t % 12; f[t] = l + b + s[i]; const l0 = l; l = p.a * (y[t] - s[i]) + (1 - p.a) * (l + b); b = p.b * (l - l0) + (1 - p.b) * b; s[i] = p.g * (y[t] - l) + (1 - p.g) * s[i]; }
    fc = k => l + k * b + s[(n - 1 + k) % 12];
  }
  return { f, fc: k => Math.max(0, fc(k)) };
}
const IP_METHODS = { sma: 'Rata-rata bergerak 3 bln', ses: 'Penghalusan eksponensial', holt: 'Holt (tren)', hw: 'Holt-Winters (musiman)', snaive: 'Naif musiman' };
const IP_GRID = (() => { const g = [0.1, 0.3, 0.5, 0.7, 0.9], s = [0.1, 0.3, 0.5]; return { sma: [{}], snaive: [{}], ses: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9].map(a => ({ a })), holt: g.flatMap(a => s.map(b => ({ a, b }))), hw: s.flatMap(a => s.flatMap(b => s.map(g2 => ({ a, b, g: g2 })))) }; })();
function ipErr(y, f, from, to) {
  let ae = 0, sy = 0, se = 0, sb = 0, ap = 0, np = 0, n = 0;
  for (let t = from; t < to; t++) { if (f[t] == null) continue; const e = f[t] - y[t]; ae += Math.abs(e); se += e * e; sb += e; sy += y[t]; n++; if (y[t] > 0) { ap += Math.abs(e) / y[t]; np++; } }
  return n ? { mape: np ? ap / np : null, wape: sy > 0 ? ae / sy : null, rmse: Math.sqrt(se / n), bias: sy > 0 ? sb / sy : null, n } : null;
}
/* Pilih metode: parameter terbaik menurut SSE data latih, lalu metode dengan WAPE holdout terkecil */
function ipForecast(y, horizon = 12) {
  const n = y.length;
  if (n < 6) { const v = ipAvg(y); return { method: 'avg', label: 'Rata-rata (riwayat < 6 bln)', next: Array(horizon).fill(round2(v)), err: null, rmse: Math.sqrt(ipAvg(y.map(x => (x - v) ** 2))), n }; }
  const h = n >= 12 ? 6 : Math.max(2, Math.floor(n / 3)), cut = n - h, cands = [];
  for (const m of Object.keys(IP_GRID)) {
    let best = null;
    for (const p of IP_GRID[m]) { const R = ipRun(m, y, p); if (!R) break; let sse = 0, k = 0; for (let t = 0; t < cut; t++) if (R.f[t] != null) { sse += (R.f[t] - y[t]) ** 2; k++; } if (!k) continue; if (!best || sse < best.sse) best = { m, p, R, sse }; }
    if (best) { const E = ipErr(y, best.R.f, cut, n); if (E) cands.push({ ...best, E }); }
  }
  if (!cands.length) return ipForecast(y.slice(-5), horizon);
  const score = c => c.E.wape ?? c.E.rmse;
  cands.sort((a, b) => score(a) - score(b) || ['sma', 'ses', 'holt', 'snaive', 'hw'].indexOf(a.m) - ['sma', 'ses', 'holt', 'snaive', 'hw'].indexOf(b.m));
  const c = cands[0];
  return { method: c.m, label: IP_METHODS[c.m], params: c.p, next: Array.from({ length: horizon }, (_, k) => round2(c.R.fc(k + 1))), err: c.E, rmse: c.E.rmse, n, holdout: h, fit: c.R.f, all: cands.map(x => ({ m: x.m, wape: x.E.wape, mape: x.E.mape })) };
}
function ipForecastAll(asOf = todayISO(), M = stockMovesAll()) {
  const S = ipSeries(asOf, 36, M);
  return invItems().filter(it => S.has(it.id)).map(it => { const s = S.get(it.id); return { it, ...s, F: ipForecast(s.y) }; });
}

/* ---------- 2. EOQ, stok pengaman, titik pesan ulang ---------- */
function ipOnPO() {
  const onPO = new Map();
  for (const po of DB.purchaseOrders) {
    if (po.status === 'closed') continue; const rec = typeof poReceived === 'function' ? poReceived(po.id) : {};
    (po.lines || []).forEach((l, i) => { const left = round2(num(l.qty) - (rec[i] || 0)); if (left > 0 && l.itemId) onPO.set(l.itemId, round2((onPO.get(l.itemId) || 0) + left)); });
  }
  return onPO;
}
function ipEoqRow(it, F, { S = 150000, hPct = 25, sl = 95, oh = qtyOnHand(it), po = 0 } = {}) {
  const z = Z_SL[sl] || 1.65, D = round2(sum(F.next, v => v)), d = ipAvg(F.next.slice(0, 3)) / 30, unit = num(it.cost) || unitCost(it) || 0, H = unit * hPct / 100;
  const lt = num(it.leadTime) || measuredLeadTime(it.id) || 7, sigma = (F.rmse || 0) * Math.sqrt(lt / 30), ss = Math.ceil(z * sigma), rop = Math.ceil(d * lt + ss);
  const eoq = D > 0 && H > 0 ? Math.ceil(Math.sqrt(2 * D * num(S) / H)) : 0, moq = num(it.moq) || 1, pos = round2(oh + po);
  let need = pos <= rop && D > 0 ? Math.max(eoq, Math.ceil(rop - pos + d * lt)) : 0; if (need) need = Math.ceil(need / moq) * moq;
  const Q = eoq || 1, cost = D > 0 ? Math.round(D / Q * num(S) + Q / 2 * H + ss * H) : 0;
  return { it, D, d: round2(d), lt, ss, rop, eoq, oh, po, pos, need, unit, H: round2(H), orders: eoq ? round2(D / eoq) : 0, cost, cover: d > 0 && pos > 0 ? Math.round(pos / d) : null, vendorId: typeof prefVendor === 'function' ? prefVendor(it) : '', rate: (typeof lastPurchase === 'function' ? lastPurchase(it.id)?.rate : 0) || unit };
}

/* ---------- 3. Cuci gudang & NRV ---------- */
/* Diskon per kelompok umur (0–30, 31–90, 91–180, 181–365, > 365 hari); barang mati (tak pernah keluar) memakai tarif tertinggi */
const IP_DISC = [0, 0, 15, 30, 50];
function ipNrvRows(asOf = todayISO(), { disc = IP_DISC, sellPct = 5 } = {}, M = stockMovesAll()) {
  const A = stockAging(asOf, M), SL = new Map(slowMoving(asOf, 90, M).map(r => [r.it.id, r]));
  return A.map(r => {
    const s = SL.get(r.it.id), dead = s?.status === 'dead' && (!r.oldest || daysBetween(r.oldest, asOf) > 90), cost = num(r.it.cost) || unitCost(r.it) || 0, price = num(r.it.price);
    const parts = r.b.map((q, i) => { const d = dead ? disc[disc.length - 1] : disc[i]; const nrv = round2(price * (1 - d / 100) * (1 - sellPct / 100)); return { q, d, nrv, wd: q > 0 ? round2(Math.max(0, cost - nrv) * q) : 0 }; }).filter(p => p.q > 0);
    const tier = Math.max(0, ...parts.map(p => p.d)), wd = round2(sum(parts, p => p.wd)), nrvTot = round2(sum(parts, p => p.nrv * p.q));
    return { it: r.it, qty: r.qty, cost, price, value: round2(r.qty * cost), parts, tier, wd, nrv: nrvTot, status: s?.status === 'dead' && !dead ? 'new' : s?.status || 'ok', idle: s?.idle ?? null };
  });
}
function ipNrvOps(asOf, rows, alloc = numberAllocator()) {
  const req = round2(sum(rows, r => r.wd)), prev = round2(-acctBalance(sysAcct('inv_nrv').id, null, asOf)), adj = round2(req - prev), run = { id: uid(), date: asOf, required: req, prev, adj, rows: rows.filter(r => r.wd).map(r => ({ itemId: r.it.id, qty: r.qty, cost: r.cost, nrv: r.nrv, wd: r.wd })), created: new Date().toISOString() };
  const ops = [];
  if (adj) { const L = sysAcct('nrv_loss').id, C = sysAcct('inv_nrv').id; const j = { id: uid(), number: alloc('journal'), date: asOf, memo: adj > 0 ? 'Penurunan nilai persediaan ke NRV (PSAK 14)' : 'Pemulihan penurunan nilai persediaan (PSAK 14)', nrvRunId: run.id, created: run.created,
    lines: adj > 0 ? [{ acct: L, debit: adj, credit: 0 }, { acct: C, debit: 0, credit: adj }] : [{ acct: C, debit: -adj, credit: 0 }, { acct: L, debit: 0, credit: -adj }] }; ops.push({ coll: 'journals', data: j }); run.journalId = j.id; }
  ops.push({ coll: 'nrvRuns', data: run });
  return ops;
}
function ipPromoOps(rows, from, days = 30) {
  const by = {}; for (const r of rows) if (r.tier > 0 && !['ok', 'new'].includes(r.status)) (by[r.tier] || (by[r.tier] = [])).push(r.it.id);
  return Object.entries(by).map(([pct, ids]) => ({ coll: 'promos', data: { id: uid(), name: `Cuci gudang ${pct}%`, pct: +pct, itemIds: ids, from, to: addDays(from, days - 1), minQty: 1, active: true, clearance: true } }));
}

/* ---------- Halaman ---------- */
const ipSpark = (y, next = []) => { const all = [...y, ...next], mx = Math.max(1, ...all), W = 160, Hh = 32, n = all.length, X = i => (i / Math.max(1, n - 1) * W).toFixed(1), Y = v => (Hh - v / mx * (Hh - 2) - 1).toFixed(1);
  const pa = y.map((v, i) => `${i ? 'L' : 'M'}${X(i)},${Y(v)}`).join(''), pf = next.length ? `M${X(y.length - 1)},${Y(y[y.length - 1] || 0)}` + next.map((v, i) => `L${X(y.length + i)},${Y(v)}`).join('') : '';
  return `<svg width="${W}" height="${Hh}" viewBox="0 0 ${W} ${Hh}"><path d="${pa}" fill="none" stroke="currentColor" stroke-width="1.5" opacity=".7"/>${pf ? `<path d="${pf}" fill="none" stroke="#107a57" stroke-width="2" stroke-dasharray="3 2"/>` : ''}</svg>`; };
const ipPct = v => v == null ? '—' : (v * 100).toFixed(1) + '%';
function pageInvPlan(params) {
  const v = params.v || 'forecast', T = params.asOf || todayISO(), w = can('write'), M = stockMovesAll(), cfg = DB.company.invPlan || {};
  const head = pageHead('Perencanaan Persediaan', '', 'Ramalkan permintaan dari riwayat pemakaian, tetapkan stok pengaman, jumlah pesan ekonomis (EOQ), dan titik pesan ulang dari ramalan tersebut, lalu bersihkan stok lambat dengan diskon cuci gudang dan cadangan penurunan nilai ke nilai realisasi bersih.') + tabs(INV_TABS, '#/inv-plan') +
    `<nav class="seg">${[['forecast', 'Peramalan'], ['eoq', 'EOQ & titik pesan'], ['nrv', 'Cuci gudang & NRV']].map(([k, l]) => `<a href="#/inv-plan?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  if (v === 'forecast') {
    const rows = ipForecastAll(T, M).sort((a, b) => sum(b.F.next.slice(0, 3), x => x) * num(b.it.cost) - sum(a.F.next.slice(0, 3), x => x) * num(a.it.cost)), wm = rows.filter(r => r.F.err?.wape != null);
    const mos = Array.from({ length: 3 }, (_, k) => ymAdd(ym(T), k));
    return head + `<div class="kpis row"><div class="kpi"><span>Produk diramalkan</span><b>${rows.length}</b></div><div class="kpi"><span>WAPE rata-rata tertimbang</span><b>${wm.length ? ipPct(sum(wm, r => r.F.err.wape * sum(r.y, x => x)) / Math.max(1, sum(wm, r => sum(r.y, x => x)))) : '—'}</b></div>
      ${Object.keys(IP_METHODS).map(k => `<div class="kpi"><span>${IP_METHODS[k]}</span><b>${rows.filter(r => r.F.method === k).length}</b></div>`).join('')}</div>` +
      dataTable([{ h: 'Produk', f: r => `<b>${esc(r.it.name)}</b><div class="muted small">${r.y.length} bln riwayat sejak ${r.first}</div>` }, { h: 'Riwayat & ramalan', f: r => ipSpark(r.y.slice(-24), r.F.next.slice(0, 6)) },
        { h: 'Metode terpilih', f: r => `${esc(r.F.label)}${r.F.params ? `<div class="muted small">${Object.entries(r.F.params).map(([k, x]) => ({ a: 'α', b: 'β', g: 'γ' }[k] + '=' + x)).join(' ')}</div>` : ''}` },
        { h: 'MAPE', cls: 'num', f: r => ipPct(r.F.err?.mape) }, { h: 'WAPE · bias', cls: 'num', f: r => r.F.err ? `${ipPct(r.F.err.wape)}<div class="muted small">bias ${ipPct(r.F.err.bias)}</div>` : '—' },
        ...mos.map((m, k) => ({ h: m, cls: 'num', f: r => _nf.format(Math.round(r.F.next[k])) })), { h: '12 bln ke depan', cls: 'num', f: r => `<b>${_nf.format(Math.round(sum(r.F.next, x => x)))}</b><div class="muted small">${money(sum(r.F.next, x => x) * num(r.it.cost))}</div>` }],
      rows, { empty: 'Belum ada riwayat pemakaian barang persediaan.' }) +
      '<p class="muted small">Setiap metode diuji pada 6 bulan terakhir (holdout) memakai ramalan satu langkah ke depan; parameter (α tingkat, β tren, γ musiman) dipilih dari data sebelumnya. Metode dengan WAPE (galat absolut ÷ total aktual) terkecil dipakai. MAPE dihitung dari bulan dengan permintaan &gt; 0. Holt-Winters butuh ≥ 24 bulan riwayat.</p>';
  }
  if (v === 'eoq') {
    const S = num(params.S ?? cfg.orderCost ?? 150000), hPct = num(params.H ?? cfg.holdPct ?? 25), sl = +(params.sl || cfg.sl || 95), onPO = ipOnPO();
    const rows = ipForecastAll(T, M).map(r => ipEoqRow(r.it, r.F, { S, hPct, sl, po: onPO.get(r.it.id) || 0 })).filter(r => r.D > 0).sort((a, b) => (b.need > 0) - (a.need > 0) || b.D * b.unit - a.D * a.unit), need = rows.filter(r => r.need > 0);
    return head + `<form class="filters" data-filters><label class="inline-field"><span>Biaya per pesanan</span><input class="input num" type="number" name="S" value="${S}"></label><label class="inline-field"><span>Biaya simpan % / tahun</span><input class="input num" type="number" name="H" value="${hPct}"></label>
      <label class="inline-field"><span>Tingkat layanan</span><select class="input" name="sl">${Object.keys(Z_SL).map(k => `<option value="${k}" ${+k === sl ? 'selected' : ''}>${k}%</option>`).join('')}</select></label><div class="grow"></div>
      ${w ? `<button class="btn" type="button" data-ip-apply="${S}|${hPct}|${sl}">Terapkan ROP &amp; EOQ ke produk</button><button class="btn primary" type="button" data-ip-po="${S}|${hPct}|${sl}" ${need.length ? '' : 'disabled'}>Buat draf PO (${need.length})</button>` : ''}</form>
      <div class="kpis row"><div class="kpi"><span>Perlu dipesan</span><b>${need.length}</b></div><div class="kpi"><span>Nilai saran pesan</span><b>${money(sum(need, r => r.need * r.rate))}</b></div><div class="kpi"><span>Nilai stok pengaman</span><b>${money(sum(rows, r => r.ss * r.unit))}</b></div><div class="kpi"><span>Biaya persediaan tahunan (pesan + simpan)</span><b>${money(sum(rows, r => r.cost))}</b></div></div>` +
      dataTable([{ h: 'Produk', f: r => `<b>${esc(r.it.name)}</b><div class="muted small">${esc(r.vendorId ? partyName('vendor', r.vendorId) : 'pemasok belum diketahui')}</div>` }, { h: 'Ramalan 12 bln', cls: 'num', f: r => `${_nf.format(Math.round(r.D))}<div class="muted small">${_nf.format(r.d)}/hari</div>` },
        { h: 'Lead time', cls: 'num', f: r => r.lt + ' hr' }, { h: 'Stok pengaman', cls: 'num', f: r => _nf.format(r.ss) }, { h: 'Titik pesan ulang', cls: 'num', f: r => `<b>${_nf.format(r.rop)}</b>${num(r.it.reorder) && num(r.it.reorder) !== r.rop ? `<div class="muted small">saat ini ${_nf.format(num(r.it.reorder))}</div>` : ''}` },
        { h: 'EOQ', cls: 'num', f: r => `<b>${_nf.format(r.eoq)}</b><div class="muted small">${_nf.format(r.orders)}× / thn</div>` }, { h: 'Stok + dipesan', cls: 'num', f: r => `<span class="${r.pos <= r.rop ? 'neg' : ''}">${_nf.format(r.pos)}</span><div class="muted small">${r.cover == null ? '' : r.cover + ' hari'}</div>` },
        { h: 'Saran pesan', cls: 'num', f: r => r.need ? `<b>${_nf.format(r.need)}</b><div class="muted small">${money(r.need * r.rate)}</div>` : '' }], rows, { empty: 'Belum ada ramalan permintaan.' }) +
      '<p class="muted small">Stok pengaman = z × RMSE ramalan bulanan × √(lead time ÷ 30). Titik pesan ulang = permintaan harian ramalan × lead time + stok pengaman. EOQ = √(2 × permintaan tahunan × biaya pesan ÷ biaya simpan per unit). Saran pesan = maks(EOQ, kekurangan terhadap titik pesan ulang + kebutuhan selama lead time), dibulatkan ke kelipatan MOQ produk.</p>';
  }
  const sellPct = num(params.sp ?? cfg.sellPct ?? 5), disc = IP_DISC.map((d, i) => params['d' + i] != null ? num(params['d' + i]) : (cfg.disc?.[i] ?? d));
  const rows = ipNrvRows(T, { disc, sellPct }, M).sort((a, b) => b.wd - a.wd || b.tier - a.tier), req = round2(sum(rows, r => r.wd)), prev = round2(-acctBalance(sysAcct('inv_nrv').id, null, T));
  const runs = (DB.nrvRuns || []).slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6);
  return head + `<form class="filters" data-filters>${AGE_BUCKETS.map((b, i) => `<label class="inline-field"><span>Diskon ${b[1]} hr</span><input class="input num" type="number" name="d${i}" value="${disc[i]}" style="max-width:70px"></label>`).join('')}<label class="inline-field"><span>Biaya jual %</span><input class="input num" type="number" name="sp" value="${sellPct}" style="max-width:70px"></label></form>
    <div class="kpis row"><div class="kpi"><span>Nilai persediaan (biaya)</span><b>${money(sum(rows, r => r.value))}</b></div><div class="kpi"><span>Nilai realisasi bersih</span><b>${money(sum(rows, r => Math.min(r.value, r.nrv)))}</b></div><div class="kpi ${req ? 'warn' : ''}"><span>Cadangan diperlukan</span><b>${money(req)}</b></div><div class="kpi"><span>Cadangan tercatat</span><b>${money(prev)}</b></div>
      <div class="kpi"><span>Penyesuaian</span><b class="${req - prev > 0 ? 'neg' : ''}">${money(round2(req - prev))}</b></div></div>
    <div class="actions">${w ? `<button class="btn primary" data-ip-nrv="${T}" ${Math.abs(req - prev) >= 0.01 ? '' : 'disabled'}>Bukukan penyesuaian cadangan per ${fmtDate(T)}</button><button class="btn" data-ip-promo ${rows.some(r => r.tier > 0 && !['ok', 'new'].includes(r.status)) ? '' : 'disabled'}>Buat promo cuci gudang 30 hari</button>` : ''}</div>` +
    dataTable([{ h: 'Produk', f: r => `<b>${esc(r.it.name)}</b><div class="muted small">${r.status === 'dead' ? 'mati — belum pernah keluar' : r.status === 'slow' ? `lambat — ${r.idle} hari tanpa keluar` : r.status === 'over' ? 'stok berlebih' : r.status === 'new' ? 'baru masuk, belum terjual' : 'normal'}</div>` },
      { h: 'Stok', cls: 'num', f: r => _nf.format(r.qty) }, { h: 'Biaya / harga jual', cls: 'num', f: r => `${money(r.cost)}<div class="muted small">jual ${money(r.price)}</div>` },
      { h: 'Umur stok & diskon', f: r => r.parts.map(p => `<span class="pill ${p.d >= 30 ? 'st-overdue' : p.d ? 'st-partial' : ''}" title="NRV/unit ${money(p.nrv)}">${_nf.format(p.q)} @ −${p.d}%</span>`).join(' ') },
      { h: 'Nilai biaya', cls: 'num', f: r => money(r.value) }, { h: 'NRV', cls: 'num', f: r => money(r.nrv) }, { h: 'Penurunan nilai', cls: 'num', f: r => r.wd ? `<b class="neg">${money(r.wd)}</b>` : '' }], rows.filter(r => r.wd || r.tier), { empty: 'Tidak ada stok lambat atau di bawah NRV.' }) +
    (runs.length ? `<h3 class="section-title">Riwayat penyesuaian</h3>` + dataTable([{ h: 'Tanggal', f: x => fmtDate(x.date) }, { h: 'Diperlukan', cls: 'num', f: x => money(x.required) }, { h: 'Sebelumnya', cls: 'num', f: x => money(x.prev) }, { h: 'Jurnal', cls: 'num', f: x => x.journalId ? `<a href="#" data-open="journal" data-id="${x.journalId}">${money(x.adj)}</a>` : '—' }], runs) : '') +
    '<p class="muted small">PSAK 14: persediaan diukur pada nilai terendah antara biaya dan nilai realisasi bersih (harga jual estimasian setelah diskon cuci gudang dikurangi biaya penjualan). Cadangan disesuaikan setiap periode; bila NRV naik atau barang terjual, kelebihan cadangan dipulihkan dan mengurangi beban pokok penjualan.</p>';
}
CLICK_EXT.push(
  ['[data-ip-apply]', (x, e, { W }) => W(async () => { const [S, H, sl] = x.dataset.ipApply.split('|').map(Number), onPO = ipOnPO(), rows = ipForecastAll().map(r => ipEoqRow(r.it, r.F, { S, hPct: H, sl, po: onPO.get(r.it.id) || 0 })).filter(r => r.D > 0);
    if (!await confirmDialog(`Simpan titik pesan ulang dan EOQ ke ${rows.length} produk?`)) return;
    try { await commitBatch(rows.map(r => ({ coll: 'items', data: { ...r.it, reorder: r.rop, eoq: r.eoq, safetyStock: r.ss } })), 'Titik pesan ulang & EOQ'); await saveCompany({ ...DB.company, invPlan: { ...(DB.company.invPlan || {}), orderCost: S, holdPct: H, sl } }).catch(() => {}); toast('Disimpan ke produk'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-ip-po]', (x, e, { W }) => W(async () => { const [S, H, sl] = x.dataset.ipPo.split('|').map(Number), onPO = ipOnPO(), rows = ipForecastAll().map(r => ipEoqRow(r.it, r.F, { S, hPct: H, sl, po: onPO.get(r.it.id) || 0 })).filter(r => r.need > 0);
    const { ops, skipped } = reorderPOOps(rows); if (!ops.length) return toast(skipped.length ? 'Tentukan pemasok utama untuk: ' + skipped.join(', ') : 'Tidak ada saran pesan', 'err');
    try { await commitBatch(ops, 'Draf PO dari peramalan'); toast(`${ops.length} draf PO dibuat${skipped.length ? ` · ${skipped.length} produk tanpa pemasok dilewati` : ''}`); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-ip-nrv]', (x, e, { W }) => W(async () => { const T = x.dataset.ipNrv, P = currentRoute?.params || {}, cfg = DB.company.invPlan || {}, disc = IP_DISC.map((d, i) => P['d' + i] != null ? num(P['d' + i]) : (cfg.disc?.[i] ?? d)), sellPct = num(P.sp ?? cfg.sellPct ?? 5);
    if (!await closeGuard([T])) return; const ops = ipNrvOps(T, ipNrvRows(T, { disc, sellPct }));
    try { await commitBatch(ops, 'Cadangan penurunan nilai persediaan'); await saveCompany({ ...DB.company, invPlan: { ...cfg, disc, sellPct } }).catch(() => {}); toast('Cadangan disesuaikan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-ip-promo]', (x, e, { W }) => W(async () => { const P = currentRoute?.params || {}, cfg = DB.company.invPlan || {}, disc = IP_DISC.map((d, i) => P['d' + i] != null ? num(P['d' + i]) : (cfg.disc?.[i] ?? d)), ops = ipPromoOps(ipNrvRows(todayISO(), { disc, sellPct: num(P.sp ?? cfg.sellPct ?? 5) }), todayISO());
    if (!ops.length) return; if (!await confirmDialog(`Buat ${ops.length} promo cuci gudang (${ops.map(o => o.data.pct + '%: ' + o.data.itemIds.length + ' produk').join(', ')}) berlaku 30 hari?`)) return;
    try { await commitBatch(ops, 'Promo cuci gudang'); toast('Promo dibuat — berlaku otomatis di faktur & kasir'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
);
