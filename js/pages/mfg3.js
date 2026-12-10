/* =========================================================
   Batch BE — Manufaktur & budidaya lanjutan
   1. Biaya produk bersama & produk sampingan (alokasi unit fisik / nilai jual saat pisah / NRV)
   2. Recording siklus kandang/kolam: pakan, kematian, bobot sampel → FCR, deplesi, ADG, IP, HPP/kg
   3. OEE mesin: ketersediaan × kinerja × kualitas, six big losses
   ========================================================= */
INV_TABS.splice(INV_TABS.findIndex(t => t[0] === '#/mfg') + 1, 0, ['#/joint-products', 'Produk bersama'], ['#/oee', 'OEE mesin']);
const m3Next = (coll, pre) => pre + String(DB[coll].reduce((m, d) => Math.max(m, num(String(d.number || '').replace(/\D/g, ''))), 0) + 1).padStart(4, '0');

/* ---------------------------------------------------------
   1. Produk bersama
   jointRuns: { number, date, warehouseId, memo, method units|sales|nrv, inputs:[{itemId, qty, cost}], conv, convAcct,
                outputs:[{itemId, kind joint|by, qty, price, splitPrice, further, cost}] }
   --------------------------------------------------------- */
const JP_METHOD = { units: 'Unit fisik', sales: 'Nilai jual saat titik pisah', nrv: 'Nilai realisasi bersih (NRV)' };
function jpAlloc(r) {
  const mat = round2(sum(r.inputs || [], l => num(l.qty) * num(l.cost))), jc = round2(mat + num(r.conv));
  const outs = (r.outputs || []).filter(o => o.itemId && num(o.qty) > 0).map(o => ({ ...o, qty: num(o.qty), price: num(o.price), splitPrice: num(o.splitPrice), further: num(o.further) }));
  let rest = jc;
  for (const o of outs.filter(o => o.kind === 'by')) { o.nrv = Math.max(0, round2(o.qty * o.price - o.further)); o.cost = Math.min(rest, o.nrv); rest = round2(rest - o.cost); }
  const J = outs.filter(o => o.kind !== 'by'), basis = o => r.method === 'units' ? o.qty : r.method === 'sales' ? o.qty * (o.splitPrice || o.price) : Math.max(0, o.qty * o.price - o.further);
  const tb = sum(J, basis); let left = rest;
  J.forEach((o, i) => { o.basis = round2(basis(o)); o.share = tb ? o.basis / tb : 1 / J.length; o.cost = i === J.length - 1 ? round2(left) : round2(rest * o.share); left = round2(left - o.cost); });
  for (const o of outs) { o.unitCost = o.qty ? round2(o.cost / o.qty) : 0; o.margin = round2(o.qty * o.price - o.further - o.cost);
    o.incr = o.kind !== 'by' && o.splitPrice ? round2(o.qty * (o.price - o.splitPrice) - o.further) : null; }
  return { mat, jc, byNrv: round2(sum(outs.filter(o => o.kind === 'by'), o => o.cost)), net: rest, outs };
}
LEDGER_EXT.push((add, S, cls) => {
  const INV = S('inventory');
  for (const r of DB.jointRuns || []) {
    const src = { type: 'jointRun', id: r.id, num: r.number, name: 'Produk bersama', memo: r.memo || 'Proses bersama ' + r.number, ...cls(r) }, A = jpAlloc(r);
    for (const o of A.outs) if (o.cost) add(r.date, INV, o.cost, 0, { ...src, memo: (o.kind === 'by' ? 'Produk sampingan ' : 'Produk bersama ') + (getItem(o.itemId)?.name || '') });
    if (A.mat) add(r.date, INV, 0, A.mat, { ...src, memo: 'Bahan proses bersama' });
    if (num(r.conv)) add(r.date, r.convAcct || S('prod_absorb'), 0, num(r.conv), { ...src, memo: 'Biaya konversi proses bersama' });
  }
});
STOCK_EXT.push(mv => { for (const r of DB.jointRuns || []) { for (const l of r.inputs || []) mv(l.itemId, r.warehouseId, -num(l.qty)); for (const o of r.outputs || []) mv(o.itemId, r.warehouseId, num(o.qty)); } });
TXN_TYPES.jointRun = { label: 'Proses bersama', prefix: 'JP-' }; COLLECTION.jointRun = 'jointRuns'; OPEN_EXT.jointRun = id => openJointRun(id);
TXN_EXT.push(push => (DB.jointRuns || []).forEach(d => push('jointRun', d, { party: 'Proses bersama', total: jpAlloc(d).jc, status: { key: 'closed', label: 'Selesai' }, memo: d.memo })));
function jpSaveOps(r) {
  const A = jpAlloc(r), ops = [{ coll: 'jointRuns', data: { ...r, outputs: r.outputs.map(o => ({ ...o, cost: A.outs.find(x => x.itemId === o.itemId && x.kind === o.kind)?.cost || 0 })) } }];
  for (const o of A.outs) { const it = getItem(o.itemId); if (!it || it.type !== 'inventory') continue; const before = Math.max(0, qtyOnHand(it)), avg = round2((before * num(it.cost) + o.qty * o.unitCost) / ((before + o.qty) || 1));
    if (Math.abs(avg - num(it.cost)) > 0.004) ops.push({ coll: 'items', data: { ...it, cost: avg } }); }
  return ops;
}
function pageJointProducts(params) {
  const w = can('write'), Y = todayISO().slice(0, 4), L = DB.jointRuns.slice().sort((a, b) => b.date.localeCompare(a.date)).map(r => ({ r, A: jpAlloc(r) })), ytd = L.filter(x => x.r.date.startsWith(Y));
  const agg = {}; for (const x of ytd) for (const o of x.A.outs) { const k = o.itemId + '|' + o.kind, g = agg[k] || (agg[k] = { itemId: o.itemId, kind: o.kind, qty: 0, cost: 0, rev: 0, further: 0 }); g.qty += o.qty; g.cost += o.cost; g.rev += o.qty * o.price; g.further += o.further; }
  return pageHead('Biaya Produk Bersama', w ? `<button class="btn primary" data-jp-new>${icon('plus', 16)} Proses bersama</button>` : '', 'Satu proses menghasilkan beberapa produk sekaligus (CPO & inti sawit, beras & bekatul/menir, potongan karkas, minyak & bungkil). Biaya bersama sampai titik pisah dialokasikan ke produk utama; produk sampingan dinilai pada NRV sebagai pengurang biaya bersama.') + tabs(INV_TABS, '#/joint-products') +
    `<div class="kpis row"><div class="kpi"><span>Proses ${Y}</span><b>${ytd.length}</b></div><div class="kpi"><span>Biaya bersama ${Y}</span><b>${money(sum(ytd, x => x.A.jc))}</b></div><div class="kpi"><span>Nilai produk sampingan</span><b>${money(sum(ytd, x => x.A.byNrv))}</b></div></div>` +
    dataTable([{ h: 'No.', f: x => `<a href="#" data-jp="${x.r.id}"><b>${esc(x.r.number)}</b></a>` }, { h: 'Tanggal', f: x => fmtDate(x.r.date) }, { h: 'Metode', f: x => JP_METHOD[x.r.method] }, { h: 'Produk', f: x => x.A.outs.map(o => `${esc(getItem(o.itemId)?.name || '?')}${o.kind === 'by' ? ' <span class="muted">(sampingan)</span>' : ''} ${_nf.format(o.qty)} @ ${money(o.unitCost)}`).join('<br>') },
      { h: 'Biaya bersama', cls: 'num', f: x => money(x.A.jc) }, { h: '', cls: 'right', f: x => `<button class="btn sm link" data-jp="${x.r.id}">Analisis</button>` }], L, { empty: 'Belum ada proses bersama.' }) +
    `<h3>Profitabilitas produk ${Y}</h3>` + dataTable([{ h: 'Produk', f: g => esc(getItem(g.itemId)?.name || '?') + (g.kind === 'by' ? ' <span class="muted">(sampingan)</span>' : '') }, { h: 'Jumlah', cls: 'num', f: g => _nf.format(round2(g.qty)) }, { h: 'Nilai jual', cls: 'num', f: g => money(g.rev) }, { h: 'Proses lanjutan', cls: 'num', f: g => money(g.further) }, { h: 'Biaya bersama dialokasikan', cls: 'num', f: g => money(g.cost) }, { h: 'Margin', cls: 'num', f: g => `<span class="${g.rev - g.further - g.cost < 0 ? 'neg' : ''}">${money(g.rev - g.further - g.cost)}</span>` }], Object.values(agg), { empty: '—' }) +
    `<p class="muted small">Biaya bersama tidak relevan untuk keputusan "jual di titik pisah atau proses lanjut": bandingkan tambahan pendapatan dengan biaya proses lanjutan saja. Biaya proses lanjutan dicatat terpisah (tagihan/produksi) saat terjadi.</p>`;
}
function openJointRun(id) {
  const src = id ? byId('jointRuns', id) : null, r = src ? structuredClone(src) : { number: m3Next('jointRuns', 'JP-'), date: todayISO(), warehouseId: defaultWh(), method: 'nrv', memo: '', inputs: [{}], conv: 0, convAcct: sysAcct('prod_absorb')?.id, outputs: [{ kind: 'joint' }, { kind: 'joint' }, { kind: 'by' }] };
  const inv = DB.items.filter(i => i.type === 'inventory' && i.active !== false);
  const inRow = l => `<tr data-jpi><td><select class="input" name="i"><option value="">—</option>${options(inv, l.itemId || '')}</select></td><td><input class="input num" type="number" step="any" name="q" value="${l.qty || ''}"></td><td class="num" data-c>${money(num(l.cost))}</td></tr>`;
  const outRow = o => `<tr data-jpo><td><select class="input" name="i"><option value="">—</option>${options(inv, o.itemId || '')}</select></td><td><select class="input" name="k"><option value="joint">Utama</option><option value="by" ${o.kind === 'by' ? 'selected' : ''}>Sampingan</option></select></td><td><input class="input num" type="number" step="any" name="q" value="${o.qty || ''}"></td><td><input class="input num" type="number" step="any" name="sp" value="${o.splitPrice || ''}"></td><td><input class="input num" type="number" step="any" name="p" value="${o.price || ''}"></td><td><input class="input num" type="number" step="any" name="fu" value="${o.further || ''}"></td></tr>`;
  const m = openModal({ title: src ? 'Proses bersama ' + r.number : 'Proses bersama baru', size: 'xl', body: `<form data-jpf onsubmit="return false"><div class="grid g4">${field('No.', `<input class="input" name="number" value="${esc(r.number)}">`)}${field('Tanggal', `<input class="input" type="date" name="date" value="${r.date}">`)}${field('Gudang', `<select class="input" name="wh">${options(DB.warehouses, r.warehouseId)}</select>`)}${field('Metode alokasi', `<select class="input" name="method">${Object.entries(JP_METHOD).map(([k, l]) => `<option value="${k}" ${k === r.method ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}</div>
    <h4>Bahan masuk proses</h4><table class="table compact"><thead><tr><th>Bahan</th><th class="num">Jumlah</th><th class="num">Biaya/unit</th></tr></thead><tbody data-jpis>${r.inputs.map(inRow).join('')}</tbody></table><button type="button" class="btn sm" data-jpi-add>${icon('plus', 14)} Bahan</button>
    <div class="grid g3">${field('Biaya konversi (tenaga kerja & overhead)', `<input class="input num" type="number" name="conv" value="${num(r.conv) || ''}">`)}${field('Akun lawan biaya konversi', acctSel('convAcct', r.convAcct, a => ['expense', 'cogs', 'ocl', 'bank'].includes(a.type)))}${field('Keterangan', `<input class="input" name="memo" value="${esc(r.memo || '')}">`)}</div>
    <h4>Hasil di titik pisah</h4><table class="table compact"><thead><tr><th>Produk</th><th>Jenis</th><th class="num">Jumlah</th><th class="num">Harga di titik pisah</th><th class="num">Harga jual akhir</th><th class="num">Biaya proses lanjutan (total)</th></tr></thead><tbody data-jpos>${r.outputs.map(outRow).join('')}</tbody></table><button type="button" class="btn sm" data-jpo-add>${icon('plus', 14)} Produk</button>
    <div data-jp-info></div></form>`, footer: '<button class="btn" data-close>Tutup</button>' + (can('write') && !src ? '<button class="btn primary" data-ok>Simpan &amp; bukukan</button>' : '') });
  const f = $('[data-jpf]', m.el);
  const read = () => ({ ...r, number: f.number.value.trim(), date: f.date.value, warehouseId: f.wh.value, method: f.method.value, conv: num(f.conv.value), convAcct: f.convAcct.value, memo: f.memo.value.trim(),
    inputs: $$('[data-jpi]', f).map(t => ({ itemId: $('[name=i]', t).value, qty: num($('[name=q]', t).value), cost: round2(unitCost(getItem($('[name=i]', t).value) || {})) })).filter(l => l.itemId && l.qty > 0),
    outputs: $$('[data-jpo]', f).map(t => ({ itemId: $('[name=i]', t).value, kind: $('[name=k]', t).value, qty: num($('[name=q]', t).value), splitPrice: num($('[name=sp]', t).value), price: num($('[name=p]', t).value), further: num($('[name=fu]', t).value) })).filter(o => o.itemId && o.qty > 0) });
  const sync = () => { const x = src || read(); if (!src) $$('[data-jpi]', f).forEach(t => { $('[data-c]', t).textContent = money(unitCost(getItem($('[name=i]', t).value) || {})); }); const A = jpAlloc(x);
    $('[data-jp-info]', f).innerHTML = `<p>Bahan ${money(A.mat)} + konversi ${money(num(x.conv))} = biaya bersama <b>${money(A.jc)}</b>${A.byNrv ? ` − produk sampingan (NRV) ${money(A.byNrv)} = <b>${money(A.net)}</b> dialokasikan` : ''}.</p>` +
      dataTable([{ h: 'Produk', f: o => esc(getItem(o.itemId)?.name || '?') + (o.kind === 'by' ? ' (sampingan)' : '') }, { h: 'Dasar alokasi', cls: 'num', f: o => o.kind === 'by' ? 'NRV ' + money(o.nrv) : (x.method === 'units' ? _nf.format(o.basis) : money(o.basis)) }, { h: '%', cls: 'num', f: o => o.kind === 'by' ? '—' : (o.share * 100).toFixed(1) + '%' }, { h: 'Biaya', cls: 'num', f: o => money(o.cost) }, { h: 'Per unit', cls: 'num', f: o => money(o.unitCost) }, { h: 'Margin', cls: 'num', f: o => money(o.margin) },
        { h: 'Proses lanjut?', f: o => o.incr == null ? '—' : o.incr > 0 ? `<span class="pos">Ya, +${money(o.incr)}</span>` : `<span class="neg">Jual di titik pisah (${money(o.incr)})</span>` }], A.outs, { empty: 'Isi hasil produk.' }); };
  if (src) $$('input,select', f).forEach(e => { e.disabled = true; });
  f.addEventListener('input', sync); f.addEventListener('change', sync); sync();
  if (!src) {
    $('[data-jpi-add]', m.el).onclick = () => $('[data-jpis]', f).insertAdjacentHTML('beforeend', inRow({}));
    $('[data-jpo-add]', m.el).onclick = () => $('[data-jpos]', f).insertAdjacentHTML('beforeend', outRow({ kind: 'joint' }));
    $('[data-ok]', m.el).onclick = async () => { const x = read(); if (!x.inputs.length && !x.conv) return toast('Isi bahan atau biaya konversi', 'err'); if (!x.outputs.some(o => o.kind !== 'by')) return toast('Minimal satu produk utama', 'err');
      if (x.method !== 'units' && x.outputs.some(o => o.kind !== 'by' && !o.price && !o.splitPrice)) return toast('Isi harga untuk metode berbasis nilai', 'err');
      for (const l of x.inputs) { const it = getItem(l.itemId); if (l.qty > qtyOnHand(it, x.warehouseId) + 1e-9 && !await confirmDialog(`Stok ${it.name} di gudang hanya ${_nf.format(qtyOnHand(it, x.warehouseId))}. Lanjutkan?`)) return; }
      if (!await closeGuard([x.date])) return;
      try { await commitBatch(jpSaveOps({ ...x, id: uid() }), 'Proses bersama'); m.close(); toast('Proses bersama dibukukan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
  }
}

/* ---------------------------------------------------------
   2. Recording kandang/kolam (melengkapi siklus PSAK 69 di modul Pertanian)
   agriCycles.daily: [{ id, date, feedKg, feedItemId, adjId, deaths, avgWt (kg/ekor sampel), note }]; kematian juga dicatat sebagai mutasi 'mati'
   agriCycles.initWt: bobot awal per ekor (kg), target: { fcr, mort, days }
   Pakan dari gudang: stok opname (acct = aset biologis, cycleId) → biaya siklus & stok pakan berkurang
   --------------------------------------------------------- */
function growPerf(c, asOf = todayISO()) {
  const D = (c.daily || []).filter(d => d.date <= asOf).sort((a, b) => a.date.localeCompare(b.date)), S = cycleStatus(c, asOf);
  const moves = (c.moves || []).filter(m => m.date <= asOf), placed = round2(num(c.units) + sum(moves.filter(m => m.qty > 0), m => m.qty));
  const dead = round2(-sum(moves.filter(m => m.type === 'mati'), m => m.qty)), sold = round2(-sum(moves.filter(m => m.type === 'jual'), m => m.qty));
  const lastH = (c.harvests || []).filter(h => h.date <= asOf).slice(-1)[0], end = c.status === 'closed' && lastH ? lastH.date : asOf, age = Math.max(1, daysBetween(c.start, end) + num(c.startAge));
  const wtd = D.filter(d => num(d.avgWt) > 0), wt = wtd.length ? num(wtd[wtd.length - 1].avgWt) : 0, feed = round2(sum(D, d => num(d.feedKg)));
  const live = S.heads, kgHarv = /kg/i.test(c.unit || '') ? S.hq : 0, kgOut = kgHarv || round2(live * wt), gain = Math.max(0, round2(kgOut - placed * num(c.initWt)));
  const fcr = gain > 0 ? Math.round(feed / gain * 1000) / 1000 : null, livab = placed ? (placed - dead) / placed : 0;
  const ip = fcr && wt ? Math.round(livab * 100 * wt / (fcr * age) * 100) : null, adg = wt ? Math.round((wt - num(c.initWt)) / age * 1000 * 10) / 10 : null;
  return { D, placed, dead, sold, live, mort: placed ? round2(dead / placed * 100) : 0, livab: round2(livab * 100), age, wt, feed, kgOut, gain, fcr, ip, adg, cost: S.cost, hppKg: kgOut ? round2(S.cost / kgOut) : null, feedPerHead: placed ? round2(feed / placed * 1000) / 1000 : 0 };
}
function growLogOps(c, d) {
  const rec = { id: uid(), date: d.date, feedKg: num(d.feedKg), feedItemId: d.feedItemId || '', deaths: Math.max(0, Math.round(num(d.deaths))), avgWt: num(d.avgWt), note: d.note || '' }, ops = [];
  if (rec.feedItemId && rec.feedKg > 0) { const it = getItem(rec.feedItemId), adj = { id: uid(), number: nextNumber('stockAdjustment'), date: d.date, warehouseId: d.warehouseId || defaultWh(), acct: sysAcct('bio_asset').id, cycleId: c.id, memo: `Pakan ${c.name} ${fmtDate(d.date)}`,
    lines: [{ itemId: it.id, system: round2(qtyOnHand(it, d.warehouseId || defaultWh())), counted: round2(qtyOnHand(it, d.warehouseId || defaultWh()) - rec.feedKg), diff: -rec.feedKg, cost: round2(unitCost(it)) }] };
    ops.push({ coll: 'stockAdjustments', data: adj }); rec.adjId = adj.id; }
  const moves = [...(c.moves || [])]; if (rec.deaths) moves.push({ id: uid(), date: d.date, type: 'mati', qty: -rec.deaths, note: 'Recording ' + fmtDate(d.date), logId: rec.id });
  ops.push({ coll: 'agriCycles', data: { ...c, initWt: d.initWt != null ? num(d.initWt) : c.initWt, moves, daily: [...(c.daily || []), rec] } });
  return ops;
}
function pageGrow(params) {
  const head = pageHead('Recording Kandang &amp; Kolam', '', 'Catatan harian siklus ternak dan budidaya ikan/udang: pakan, kematian, dan bobot sampel. Menghitung FCR, deplesi/kelangsungan hidup (SR), pertambahan bobot harian, Indeks Performa (IP), dan HPP per kg dari biaya yang dikapitalisasi ke aset biologis.') + indTabs('#/agri');
  if (!indOn('agri')) return head + indGate('agri');
  const w = can('write'), C = DB.agriCycles.filter(c => c.kind !== 'crop').map(c => ({ c, P: growPerf(c) })).sort((a, b) => (a.c.status === 'closed') - (b.c.status === 'closed') || b.c.start.localeCompare(a.c.start)), sel = params.id ? C.find(x => x.c.id === params.id) : null;
  const tg = c => c.target || {}, flag = (v, t, hi = true) => t && v != null && (hi ? v > t : v < t) ? 'neg' : '';
  let out = head + `<p><a href="#/agri">← Siklus PSAK 69</a></p>` + dataTable([{ h: 'Siklus', f: x => `<a href="#/agri-perf?id=${x.c.id}"><b>${esc(x.c.name)}</b></a><div class="muted small">${esc(CYC_KIND[x.c.kind])} · ${x.c.status === 'closed' ? 'selesai' : 'umur ' + x.P.age + ' hari'}</div>` },
    { h: 'Populasi', cls: 'num', f: x => `${_nf.format(x.P.live)}<div class="muted small">dari ${_nf.format(x.P.placed)}</div>` }, { h: 'Deplesi', cls: 'num', f: x => `<span class="${flag(x.P.mort, tg(x.c).mort)}">${x.P.mort.toFixed(2)}%</span>` }, { h: 'Bobot rata²', cls: 'num', f: x => x.P.wt ? x.P.wt.toFixed(3) + ' kg' : '—' },
    { h: 'Pakan', cls: 'num', f: x => _nf.format(x.P.feed) + ' kg' }, { h: 'FCR', cls: 'num', f: x => x.P.fcr == null ? '—' : `<b class="${flag(x.P.fcr, tg(x.c).fcr)}">${x.P.fcr.toFixed(3)}</b>` }, { h: 'IP', cls: 'num', f: x => x.P.ip ?? '—' }, { h: 'HPP / kg', cls: 'num', f: x => x.P.hppKg == null ? '—' : money(Math.round(x.P.hppKg)) },
    { h: '', cls: 'right', f: x => w && x.c.status !== 'closed' ? `<button class="btn sm" data-grow-log="${x.c.id}">Recording</button><button class="btn sm link" data-grow-tgt="${x.c.id}">Target</button>` : '' }], C, { empty: 'Belum ada siklus ternak/perikanan. Buat di halaman Pertanian & Peternakan.' });
  if (sel) { const P = sel.P; let cum = 0, dd = 0;
    const rows = P.D.map(d => { cum = round2(cum + num(d.feedKg)); dd += num(d.deaths); return { d, cum, dd, age: daysBetween(sel.c.start, d.date) + num(sel.c.startAge) }; });
    out += `<h3>${esc(sel.c.name)}</h3><div class="kpis row"><div class="kpi"><span>Kelangsungan hidup</span><b>${P.livab.toFixed(2)}%</b></div><div class="kpi"><span>Pertambahan bobot harian</span><b>${P.adg == null ? '—' : P.adg + ' g'}</b></div><div class="kpi"><span>Bobot keluar / biomassa</span><b>${_nf.format(P.kgOut)} kg</b></div><div class="kpi"><span>Pakan per ekor</span><b>${P.feedPerHead} kg</b></div><div class="kpi"><span>Biaya dikapitalisasi</span><b>${money(P.cost)}</b></div></div>` +
      dataTable([{ h: 'Tanggal', f: x => fmtDate(x.d.date) }, { h: 'Umur', cls: 'num', f: x => x.age }, { h: 'Pakan (kg)', cls: 'num', f: x => _nf.format(num(x.d.feedKg)) + (x.d.adjId ? ' <span class="muted small">gudang</span>' : '') }, { h: 'Kumulatif', cls: 'num', f: x => _nf.format(x.cum) }, { h: 'Mati', cls: 'num', f: x => num(x.d.deaths) || '' }, { h: 'Deplesi kum.', cls: 'num', f: x => P.placed ? (x.dd / P.placed * 100).toFixed(2) + '%' : '' }, { h: 'Bobot sampel', cls: 'num', f: x => num(x.d.avgWt) ? num(x.d.avgWt).toFixed(3) + ' kg' : '' }, { h: 'Catatan', f: x => esc(x.d.note || '') }], rows.reverse(), { empty: 'Belum ada recording.' });
  }
  return out + `<p class="muted small">FCR = pakan ÷ pertambahan bobot (bobot keluar − bobot awal; sebelum panen memakai biomassa hidup × bobot sampel). IP (broiler) = kelangsungan hidup % × bobot kg ÷ (FCR × umur hari) × 100. HPP per kg memakai biaya yang dikapitalisasi (tanpa penyesuaian nilai wajar). Pakan yang diambil dari gudang otomatis mengurangi stok dan masuk biaya siklus.</p>`;
}
function openGrowLog(id) {
  const c = byId('agriCycles', id), P = growPerf(c), feeds = DB.items.filter(i => i.type === 'inventory' && i.active !== false);
  const m = openModal({ title: 'Recording · ' + c.name, body: `<form data-grf onsubmit="return false"><div class="grid g2">${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Mati / afkir (ekor)', '<input class="input num" type="number" name="deaths" value="0">')}
    ${field('Pakan (kg)', '<input class="input num" type="number" step="any" name="feedKg">')}${field('Ambil pakan dari gudang', `<select class="input" name="feedItemId"><option value="">— tidak (biaya dicatat terpisah)</option>${options(feeds, c.feedItemId || '')}</select>`)}
    ${field('Bobot rata-rata sampel (kg/ekor)', '<input class="input num" type="number" step="any" name="avgWt">')}${c.initWt == null ? field('Bobot awal per ekor (kg)', '<input class="input num" type="number" step="any" name="initWt" placeholder="DOC ±0,04 · benih udang ±0,00001">') : '<div></div>'}
    ${field('Catatan', '<input class="input" name="note" placeholder="vaksin, suhu, kualitas air…">', 'span2')}</div><p class="small muted">Populasi ${_nf.format(P.live)} · umur ${P.age} hari · pakan kumulatif ${_nf.format(P.feed)} kg</p></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-grf]', m.el);
  $('[data-ok]', m.el).onclick = async () => { const d = { date: f.date.value, deaths: num(f.deaths.value), feedKg: num(f.feedKg.value), feedItemId: f.feedItemId.value, avgWt: num(f.avgWt.value), note: f.note.value.trim(), initWt: f.initWt ? num(f.initWt.value) : undefined };
    if (!d.deaths && !d.feedKg && !d.avgWt && !d.note) return toast('Isi minimal satu data', 'err'); if (d.deaths > P.live) return toast('Melebihi populasi', 'err');
    if (d.feedItemId && d.feedKg > qtyOnHand(getItem(d.feedItemId)) + 1e-9) return toast('Stok pakan tidak cukup', 'err'); if (d.feedItemId && !await closeGuard([d.date])) return;
    try { await commitBatch(growLogOps({ ...c, feedItemId: d.feedItemId || c.feedItemId }, d), 'Recording'); m.close(); toast('Recording disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}

/* ---------------------------------------------------------
   3. OEE mesin
   oeeLogs: { date, wcId, shift, plannedMin, idealSec (detik/unit), total, rejStart, rejProd, stops:[{ cat breakdown|setup|minor, reason, min }], note }
   --------------------------------------------------------- */
const OEE_STOP = { breakdown: 'Kerusakan mesin', setup: 'Setup & penyesuaian', minor: 'Henti singkat / idle' };
function oeeCalc(l) {
  const plan = num(l.plannedMin), st = l.stops || [], down = round2(sum(st.filter(s => s.cat !== 'minor'), s => num(s.min))), minor = round2(sum(st.filter(s => s.cat === 'minor'), s => num(s.min)));
  const run = Math.max(0, round2(plan - down)), total = num(l.total), rej = num(l.rejStart) + num(l.rejProd), good = Math.max(0, total - rej), ideal = round2(num(l.idealSec) * total / 60);
  const A = plan ? run / plan : 0, P = run ? Math.min(1, ideal / run) : 0, Q = total ? good / total : 0;
  const loss = { breakdown: round2(sum(st.filter(s => s.cat === 'breakdown'), s => num(s.min))), setup: round2(sum(st.filter(s => s.cat === 'setup'), s => num(s.min))), minor, speed: Math.max(0, round2(run - ideal - minor)), rejStart: round2(num(l.rejStart) * num(l.idealSec) / 60), rejProd: round2(num(l.rejProd) * num(l.idealSec) / 60) };
  return { plan, down, run, total, good, ideal, A, P, Q, oee: A * P * Q, loss, valuable: round2(good * num(l.idealSec) / 60) };
}
function oeeAgg(list) {
  const C = list.map(oeeCalc), plan = sum(C, c => c.plan), run = sum(C, c => c.run), ideal = sum(C, c => c.ideal), total = sum(C, c => c.total), good = sum(C, c => c.good);
  const A = plan ? run / plan : 0, P = run ? Math.min(1, ideal / run) : 0, Q = total ? good / total : 0, loss = {};
  for (const c of C) for (const k in c.loss) loss[k] = round2((loss[k] || 0) + c.loss[k]);
  return { n: list.length, plan, run, ideal, total, good, A, P, Q, oee: A * P * Q, loss };
}
const OEE_LOSS = { breakdown: 'Kerusakan mesin', setup: 'Setup & penyesuaian', minor: 'Henti singkat', speed: 'Kecepatan turun', rejStart: 'Cacat saat mulai', rejProd: 'Cacat produksi' };
const pct1 = x => (x * 100).toFixed(1) + '%';
function pageOee(params) {
  const w = can('write'), to = params.to || todayISO(), from = params.from || addDays(to, -29), L = DB.oeeLogs.filter(l => l.date >= from && l.date <= to).sort((a, b) => b.date.localeCompare(a.date) || String(a.shift).localeCompare(String(b.shift)));
  const T = oeeAgg(L), wcs = [...new Set(L.map(l => l.wcId))].map(id => ({ id, name: wcOf(id)?.name || id || '—', G: oeeAgg(L.filter(l => l.wcId === id)) })).sort((a, b) => a.G.oee - b.G.oee);
  const lossRows = Object.entries(T.loss).map(([k, v]) => ({ k, v })).sort((a, b) => b.v - a.v), lt = sum(lossRows, x => x.v) || 1, cls = x => x >= 0.85 ? 'pos' : x < 0.6 ? 'neg' : '';
  const reasons = {}; for (const l of L) for (const s of l.stops || []) { const k = (s.reason || OEE_STOP[s.cat]).trim(); reasons[k] = round2((reasons[k] || 0) + num(s.min)); }
  return pageHead('OEE Mesin', w ? `<button class="btn primary" data-oee-new>${icon('plus', 16)} Catat shift</button>` : '', 'Overall Equipment Effectiveness per mesin/pusat kerja: ketersediaan (waktu jalan ÷ waktu terencana) × kinerja (waktu ideal ÷ waktu jalan) × kualitas (produk baik ÷ total). Kelas dunia ≥ 85%.') + tabs(INV_TABS, '#/oee') +
    `<form class="filters" data-oee-f><input class="input" type="date" name="from" value="${from}"><input class="input" type="date" name="to" value="${to}"><button class="btn">Terapkan</button></form>
    <div class="kpis row"><div class="kpi"><span>OEE</span><b class="${cls(T.oee)}">${L.length ? pct1(T.oee) : '—'}</b></div><div class="kpi"><span>Ketersediaan</span><b>${L.length ? pct1(T.A) : '—'}</b></div><div class="kpi"><span>Kinerja</span><b>${L.length ? pct1(T.P) : '—'}</b></div><div class="kpi"><span>Kualitas</span><b>${L.length ? pct1(T.Q) : '—'}</b></div><div class="kpi"><span>Produk baik / total</span><b>${_nf.format(T.good)} / ${_nf.format(T.total)}</b></div></div>` +
    `<div class="grid g2"><div class="card"><h3>Per mesin</h3>${dataTable([{ h: 'Mesin', f: x => esc(x.name) }, { h: 'Shift', cls: 'num', f: x => x.G.n }, { h: 'A', cls: 'num', f: x => pct1(x.G.A) }, { h: 'P', cls: 'num', f: x => pct1(x.G.P) }, { h: 'Q', cls: 'num', f: x => pct1(x.G.Q) }, { h: 'OEE', cls: 'num', f: x => `<b class="${cls(x.G.oee)}">${pct1(x.G.oee)}</b>` }], wcs, { empty: 'Belum ada data.' })}</div>
    <div class="card"><h3>Six big losses (menit)</h3>${dataTable([{ h: 'Kerugian', f: x => OEE_LOSS[x.k] }, { h: 'Menit', cls: 'num', f: x => _nf.format(x.v) }, { h: 'Porsi', f: x => `<div class="bar-cell"><div class="bar-fill" style="width:${Math.round(x.v / lt * 100)}%"></div><span>${Math.round(x.v / lt * 100)}%</span></div>` }], lossRows.filter(x => x.v > 0), { empty: '—' })}
    <h4>Penyebab henti terbesar</h4>${dataTable([{ h: 'Penyebab', f: x => esc(x[0]) }, { h: 'Menit', cls: 'num', f: x => _nf.format(x[1]) }], Object.entries(reasons).sort((a, b) => b[1] - a[1]).slice(0, 8), { empty: '—' })}</div></div>` +
    dataTable([{ h: 'Tanggal', f: l => fmtDate(l.date) }, { h: 'Mesin', f: l => esc(wcOf(l.wcId)?.name || '—') + (l.shift ? ` · shift ${esc(l.shift)}` : '') }, { h: 'Terencana', cls: 'num', f: l => l.plannedMin + ' mnt' }, { h: 'Henti', cls: 'num', f: l => oeeCalc(l).down + ' mnt' }, { h: 'Baik / total', cls: 'num', f: l => `${_nf.format(oeeCalc(l).good)} / ${_nf.format(num(l.total))}` }, { h: 'OEE', cls: 'num', f: l => { const c = oeeCalc(l); return `<b class="${cls(c.oee)}">${pct1(c.oee)}</b><div class="muted small">${pct1(c.A)} × ${pct1(c.P)} × ${pct1(c.Q)}</div>`; } }, { h: '', cls: 'right', f: l => w ? `<button class="btn sm link" data-oee-edit="${l.id}">Ubah</button>` : '' }], L, { empty: 'Belum ada catatan shift pada periode ini.' });
}
function openOee(id) {
  const src = id ? byId('oeeLogs', id) : null, last = DB.oeeLogs.slice().sort((a, b) => b.date.localeCompare(a.date))[0] || {};
  const l = src ? structuredClone(src) : { date: todayISO(), wcId: last.wcId || DB.workCenters[0]?.id || '', shift: '1', plannedMin: last.plannedMin || 420, idealSec: last.idealSec || '', total: '', rejStart: 0, rejProd: 0, stops: [{ cat: 'breakdown' }], note: '' };
  const st = s => `<tr data-oes><td><select class="input" name="c">${Object.entries(OEE_STOP).map(([k, v]) => `<option value="${k}" ${k === s.cat ? 'selected' : ''}>${v}</option>`).join('')}</select></td><td><input class="input" name="r" value="${esc(s.reason || '')}"></td><td><input class="input num" type="number" name="m" value="${s.min || ''}"></td></tr>`;
  const m = openModal({ title: src ? 'Ubah catatan OEE' : 'Catat shift (OEE)', size: 'lg', body: `<form data-oef onsubmit="return false"><div class="grid g3">${field('Tanggal', `<input class="input" type="date" name="date" value="${l.date}">`)}${field('Mesin / pusat kerja', DB.workCenters.length ? `<select class="input" name="wcId">${options(DB.workCenters, l.wcId)}</select>` : '<input class="input" disabled value="Buat pusat kerja di Manufaktur dahulu"><input type="hidden" name="wcId" value="">')}${field('Shift', `<input class="input" name="shift" value="${esc(l.shift || '')}">`)}
    ${field('Waktu produksi terencana (menit)', `<input class="input num" type="number" name="plan" value="${l.plannedMin}">`)}${field('Waktu siklus ideal (detik/unit)', `<input class="input num" type="number" step="any" name="ideal" value="${l.idealSec}">`)}${field('Total diproduksi', `<input class="input num" type="number" name="total" value="${l.total}">`)}
    ${field('Cacat saat mulai/setup', `<input class="input num" type="number" name="rs" value="${l.rejStart || 0}">`)}${field('Cacat produksi', `<input class="input num" type="number" name="rp" value="${l.rejProd || 0}">`)}${field('Catatan', `<input class="input" name="note" value="${esc(l.note || '')}">`)}</div>
    <h4>Waktu henti</h4><table class="table compact"><thead><tr><th>Kategori</th><th>Penyebab</th><th class="num">Menit</th></tr></thead><tbody data-oess>${(l.stops.length ? l.stops : [{ cat: 'breakdown' }]).map(st).join('')}</tbody></table><button type="button" class="btn sm" data-oes-add>${icon('plus', 14)} Henti</button><p data-oee-info class="small"></p></form>`,
    footer: (src ? '<button class="btn danger" data-del>Hapus</button>' : '') + '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-oef]', m.el);
  const read = () => ({ ...l, id: l.id || uid(), date: f.date.value, wcId: f.wcId.value, shift: f.shift.value.trim(), plannedMin: num(f.plan.value), idealSec: num(f.ideal.value), total: num(f.total.value), rejStart: num(f.rs.value), rejProd: num(f.rp.value), note: f.note.value.trim(),
    stops: $$('[data-oes]', f).map(r => ({ cat: $('[name=c]', r).value, reason: $('[name=r]', r).value.trim(), min: num($('[name=m]', r).value) })).filter(s => s.min > 0) });
  const sync = () => { const c = oeeCalc(read()); $('[data-oee-info]', f).innerHTML = `Waktu jalan ${c.run} mnt · ketersediaan ${pct1(c.A)} × kinerja ${pct1(c.P)} × kualitas ${pct1(c.Q)} = <b>OEE ${pct1(c.oee)}</b>${c.ideal > c.run && c.run ? ' · <span class="neg">waktu ideal melebihi waktu jalan — periksa waktu siklus ideal</span>' : ''}`; };
  f.addEventListener('input', sync); f.addEventListener('change', sync); sync();
  $('[data-oes-add]', m.el).onclick = () => $('[data-oess]', f).insertAdjacentHTML('beforeend', st({ cat: 'minor' }));
  $('[data-ok]', m.el).onclick = async () => { const x = read(); if (!x.wcId) return toast('Pilih mesin', 'err'); if (!(x.plannedMin > 0) || !(x.idealSec > 0) || !(x.total > 0)) return toast('Isi waktu terencana, waktu siklus ideal, dan total produksi', 'err');
    if (x.rejStart + x.rejProd > x.total) return toast('Cacat melebihi total', 'err'); if (sum(x.stops.filter(s => s.cat !== 'minor'), s => s.min) > x.plannedMin) return toast('Waktu henti melebihi waktu terencana', 'err');
    try { await commitBatch([{ coll: 'oeeLogs', data: x }], 'OEE'); m.close(); toast('Disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
  if (src) $('[data-del]', m.el).onclick = async () => { if (!await confirmDialog('Hapus catatan ini?', { danger: true })) return; try { await commitBatch([{ coll: 'oeeLogs', id: src.id, delete: true }], 'OEE'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}

CLICK_EXT.push(
  ['[data-jp-new]', (x, e, { W }) => W(() => openJointRun())],
  ['[data-jp]', (x, e) => { e.preventDefault(); openJointRun(x.dataset.jp); }],
  ['[data-grow-log]', (x, e, { W }) => W(() => openGrowLog(x.dataset.growLog))],
  ['[data-grow-tgt]', (x, e, { W }) => W(async () => { const c = byId('agriCycles', x.dataset.growTgt), t = c.target || {};
    const v = await promptDialog('Target: FCR; deplesi maks (%); umur panen (hari) — pisahkan dengan titik koma', { title: 'Target ' + c.name, value: [t.fcr || '', t.mort || '', t.days || ''].join(';') }); if (v == null) return;
    const [fcr, mort, days] = v.split(';').map(s => num(String(s).replace(',', '.')));
    try { await commitBatch([{ coll: 'agriCycles', data: { ...c, target: { fcr, mort, days } } }], 'Target'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-oee-new]', (x, e, { W }) => W(() => openOee())],
  ['[data-oee-edit]', (x, e, { W }) => W(() => openOee(x.dataset.oeeEdit))],
);
document.addEventListener('submit', e => { const f = e.target; if (!f.matches?.('[data-oee-f]')) return; e.preventDefault(); location.hash = `#/oee?from=${f.from.value}&to=${f.to.value}`; });
