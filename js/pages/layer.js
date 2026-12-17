/* =========================================================
   Batch CV — Peternakan ayam petelur & roastery kopi
   1. Ayam petelur: flok per kandang sebagai aset biologis (pullet siap bertelur), deplesi bulanan garis lurus
      ke nilai afkir, kematian dihapus pada nilai buku per ekor, pakan sebagai persediaan rata-rata, produksi
      harian (butir, kg utuh & retak) dengan biaya pakan dialokasikan menurut nilai jual relatif, HD% & FCR,
      penjualan telur per grade dengan HPP rata-rata, penjualan ayam afkir dengan nilai buku
   2. Roastery: lot green bean per asal & proses, batch sangrai dengan susut berat (biaya lot pindah ke kopi
      sangrai, biaya/kg naik), skor cupping & grade, penjualan per kemasan gramasi dengan HPP per kg batch
   ========================================================= */
Object.assign(IND_MODS, {
  lay: ['Peternakan ayam petelur', 'Flok sebagai aset biologis dengan deplesi, pakan, produksi telur harian, HD% & FCR, telur utuh/retak, ayam afkir.', '#/layer-farm'],
  rst: ['Roastery kopi', 'Lot green bean, batch sangrai dengan susut berat, skor cupping & grade, penjualan per kemasan.', '#/coffee-roastery'],
});
Object.assign(IND_ACCTS, {
  lay: [['1-1258', 'Aset Biologis Ayam Petelur', 'oa', 'lay_flock'], ['1-1259', 'Persediaan Pakan Ayam', 'oca', 'lay_feed'], ['1-1261', 'Persediaan Telur', 'oca', 'lay_eggs'], ['4-4107', 'Penjualan Telur', 'income', 'lay_rev'], ['4-4108', 'Penjualan Ayam Afkir', 'income', 'lay_cull'], ['5-5076', 'HPP Telur', 'cogs', 'lay_cogs'], ['5-5077', 'Deplesi & Nilai Buku Ayam Afkir', 'cogs', 'lay_dep'], ['6-6062', 'Kematian Ayam Petelur', 'expense', 'lay_mort']],
  rst: [['1-1262', 'Persediaan Green Bean', 'oca', 'rst_green'], ['1-1263', 'Persediaan Kopi Sangrai', 'oca', 'rst_roasted'], ['4-4109', 'Penjualan Kopi Sangrai', 'income', 'rst_rev'], ['5-5078', 'HPP Kopi Sangrai', 'cogs', 'rst_cogs']],
});
const layA = k => sysAcct(k)?.id || '';
const layJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });
const layBill = (date, vendorId, memo, acct, desc, amt, alloc, extra = {}) => ({ id: uid(), number: alloc('bill'), date, dueDate: addDays(date, 30), vendorId, refNo: '', taxRate: 0, currency: HOME_CUR, fxRate: 1, memo, created: new Date().toISOString(), ...extra, lines: [{ itemId: '', acct, desc, qty: 1, rate: amt, taxable: false }] });

/* ---------- Ayam petelur ---------- */
const LAY_GRADE = { utuh: 'Telur utuh', retak: 'Telur retak' };
const LAY_DEF = { price: { utuh: 28000, retak: 18000 }, months: 18, salvage: 25000 };
const layCfg = () => { const c = DB.company.layer || {}; return { ...LAY_DEF, ...c, price: { ...LAY_DEF.price, ...(c.price || {}) } }; };
const layState = () => byId('layStates', 'main') || { id: 'main', feedKg: 0, feedCost: 0, utuh: { kg: 0, cost: 0 }, retak: { kg: 0, cost: 0 } };
function layFlockOps({ date, house, birds, vendorId, amount, months, salvage }, alloc = numberAllocator(), cfg = layCfg()) {
  const n = Math.round(num(birds)), a = round2(num(amount)), h = String(house || '').trim(); if (!h || !(n > 0) || !(a > 0) || !vendorId) throw new Error('Isi kandang, jumlah ayam, pemasok, dan nilai');
  if (DB.layFlocks.some(f => f.house === h && f.status === 'active')) throw new Error(`Kandang ${h} masih berisi flok aktif`);
  const m = Math.round(months === '' || months == null ? cfg.months : num(months)), sv = round2(salvage === '' || salvage == null ? cfg.salvage : num(salvage));
  if (sv * n >= a) throw new Error('Nilai afkir melebihi harga perolehan');
  const f = { id: uid(), number: `FLK-${String(DB.layFlocks.length + 1).padStart(3, '0')}`, house: h, placed: date, start: date.slice(0, 7), birds: n, alive: n, cost: a, book: a, salvage: sv, months: m, done: 0, status: 'active' };
  return [{ coll: 'bills', data: layBill(date, vendorId, `Pullet siap bertelur kandang ${h}`, layA('lay_flock'), `${_nf.format(n)} ekor pullet — kandang ${h}`, a, alloc, { layFlockId: f.id }) }, { coll: 'layFlocks', data: f }];
}
function layFeedOps({ date, vendorId, kg, amount }, alloc = numberAllocator()) {
  const k = round2(num(kg)), a = round2(num(amount)); if (!vendorId || !(k > 0) || !(a > 0)) throw new Error('Isi pemasok, berat pakan, dan nilai'); const s = layState();
  return [{ coll: 'bills', data: layBill(date, vendorId, 'Pembelian pakan layer', layA('lay_feed'), `Pakan layer ${_nf.format(k)} kg`, a, alloc) }, { coll: 'layStates', data: { ...s, feedKg: round2(s.feedKg + k), feedCost: round2(s.feedCost + a) } }];
}
/* Nilai buku per ekor dihitung dari nilai buku flok dibagi ayam hidup */
const layPerBird = f => f.alive ? f.book / f.alive : 0;
function layDayOps(f, { date, eggs, kgGood, kgCrack, feedKg, deaths }, alloc = numberAllocator(), cfg = layCfg()) {
  if (f.status !== 'active') throw new Error('Flok tidak aktif'); if (date < f.placed) throw new Error('Tanggal sebelum flok masuk');
  if (DB.layDays.some(d => d.flockId === f.id && d.date === date)) throw new Error(`Produksi ${f.house} tanggal ${fmtDate(date)} sudah dicatat`);
  const E = Math.round(num(eggs)), g = round2(num(kgGood)), c = round2(num(kgCrack)), fk = round2(num(feedKg)), d = Math.round(num(deaths)), s = layState();
  if (E < 0 || g < 0 || c < 0 || !(fk > 0)) throw new Error('Isi jumlah butir, berat telur, dan pakan'); if (E > f.alive) throw new Error(`Butir telur melebihi ayam hidup ${_nf.format(f.alive)}`);
  if (fk > s.feedKg + 0.004) throw new Error(`Stok pakan hanya ${_nf.format(s.feedKg)} kg`); if (d < 0 || d >= f.alive) throw new Error('Jumlah kematian tidak valid');
  const feedCost = fk >= s.feedKg - 0.004 ? s.feedCost : round2(s.feedCost / s.feedKg * fk), vg = g * num(cfg.price.utuh), vc = c * num(cfg.price.retak), cg = vg + vc ? round2(feedCost * vg / (vg + vc)) : 0, cc = round2(feedCost - cg);
  const mort = d ? (d === f.alive ? f.book : Math.round(layPerBird(f) * d)) : 0, L = [];
  if (g + c > 0) L.push({ acct: layA('lay_eggs'), debit: feedCost }); else L.push({ acct: layA('lay_cogs'), debit: feedCost });
  L.push({ acct: layA('lay_feed'), credit: feedCost }); if (mort) L.push({ acct: layA('lay_mort'), debit: mort }, { acct: layA('lay_flock'), credit: mort });
  const day = { id: uid(), flockId: f.id, date, eggs: E, kgGood: g, kgCrack: c, feedKg: fk, deaths: d, alive: f.alive, feedCost };
  return [{ coll: 'journals', data: layJ(date, `Produksi ${f.house} ${fmtDate(date)} — ${_nf.format(E)} butir, pakan ${_nf.format(fk)} kg${d ? `, mati ${d}` : ''}`, L, { layDayId: day.id }, alloc) }, { coll: 'layDays', data: day },
    { coll: 'layFlocks', data: { ...f, alive: f.alive - d, book: round2(f.book - mort) } }, { coll: 'layStates', data: { ...s, feedKg: round2(s.feedKg - fk), feedCost: round2(s.feedCost - feedCost), utuh: { kg: round2(s.utuh.kg + g), cost: round2(s.utuh.cost + (g + c > 0 ? cg : 0)) }, retak: { kg: round2(s.retak.kg + c), cost: round2(s.retak.cost + (g + c > 0 ? cc : 0)) } } }];
}
/* Deplesi bulanan: (nilai buku − nilai afkir ayam hidup) / sisa bulan */
function layDepOps(month, alloc = numberAllocator()) {
  if (DB.layDepRuns.some(r => r.month === month)) throw new Error(`Deplesi ${periodName(month)} sudah dicatat`);
  const F = DB.layFlocks.filter(f => f.status === 'active' && f.start <= month && f.done < f.months); if (!F.length) throw new Error('Tidak ada flok untuk dideplesi');
  const ops = [], rows = F.map(f => { const a = Math.max(0, Math.round((f.book - f.salvage * f.alive) / (f.months - f.done))); ops.push({ coll: 'layFlocks', data: { ...f, done: f.done + 1, book: round2(f.book - a) } }); return a; }), amt = round2(sum(rows, x => x));
  return [...(amt > 0 ? [{ coll: 'journals', data: layJ(monthEnd(month + '-01'), `Deplesi ayam petelur ${periodName(month)} — ${F.length} flok`, [{ acct: layA('lay_dep'), debit: amt }, { acct: layA('lay_flock'), credit: amt }], {}, alloc) }] : []), ...ops, { coll: 'layDepRuns', data: { id: uid(), month, flocks: F.length, amount: amt } }];
}
function laySellOps({ date, customerId, grade, kg, price }, alloc = numberAllocator()) {
  const s = layState(), G = s[grade], k = round2(num(kg)), p = round2(num(price)); if (!LAY_GRADE[grade]) throw new Error('Pilih grade telur'); if (!customerId || !(k > 0) || !(p > 0)) throw new Error('Isi pembeli, berat, dan harga');
  if (k > G.kg + 0.004) throw new Error(`Stok ${LAY_GRADE[grade].toLowerCase()} hanya ${_nf.format(G.kg)} kg`);
  const cost = k >= G.kg - 0.004 ? G.cost : round2(G.cost / G.kg * k), inv = ind3Inv(customerId, date, [{ itemId: '', desc: `${LAY_GRADE[grade]} ${_nf.format(k)} kg`, qty: k, rate: p, taxable: false, incAcct: layA('lay_rev') }], { taxRate: 0 }, alloc);
  return [{ coll: 'invoices', data: inv }, { coll: 'journals', data: layJ(date, `HPP ${LAY_GRADE[grade].toLowerCase()} ${_nf.format(k)} kg`, [{ acct: layA('lay_cogs'), debit: cost }, { acct: layA('lay_eggs'), credit: cost }], { invoiceId: inv.id }, alloc) }, { coll: 'layStates', data: { ...s, [grade]: { kg: round2(G.kg - k), cost: round2(G.cost - cost) } } }];
}
function layCullOps(f, { date, customerId, birds, price }, alloc = numberAllocator()) {
  if (f.status !== 'active') throw new Error('Flok tidak aktif'); const n = Math.round(num(birds)), p = round2(num(price));
  if (!customerId || !(n > 0) || !(p > 0)) throw new Error('Isi pembeli, jumlah ekor, dan harga'); if (n > f.alive) throw new Error(`Ayam hidup hanya ${_nf.format(f.alive)} ekor`);
  const bk = n === f.alive ? f.book : Math.round(layPerBird(f) * n), inv = ind3Inv(customerId, date, [{ itemId: '', desc: `Ayam afkir kandang ${f.house} ${_nf.format(n)} ekor`, qty: n, rate: p, taxable: false, incAcct: layA('lay_cull') }], { taxRate: 0, layFlockId: f.id }, alloc);
  return [{ coll: 'invoices', data: inv }, { coll: 'journals', data: layJ(date, `Nilai buku ayam afkir ${f.house} ${_nf.format(n)} ekor`, [{ acct: layA('lay_dep'), debit: bk }, { acct: layA('lay_flock'), credit: bk }], { layFlockId: f.id }, alloc) },
    { coll: 'layFlocks', data: { ...f, alive: f.alive - n, book: round2(f.book - bk), status: n === f.alive ? 'culled' : 'active', culled: n === f.alive ? date : f.culled } }];
}
function layStats(month = todayISO().slice(0, 7)) {
  const D = DB.layDays.filter(d => d.date.slice(0, 7) === month), s = layState(), kg = sum(D, d => d.kgGood + d.kgCrack), F = DB.layFlocks.filter(f => f.status === 'active');
  return { alive: sum(F, f => f.alive), book: acctBalance(layA('lay_flock')), hd: D.length ? round2(sum(D, d => d.eggs) / sum(D, d => d.alive) * 100) : 0, fcr: kg ? round2(sum(D, d => d.feedKg) / kg) : 0, crackPct: kg ? round2(sum(D, d => d.kgCrack) / kg * 100) : 0, eggs: sum(D, d => d.eggs), deaths: sum(D, d => d.deaths), feedKg: s.feedKg, stock: { utuh: s.utuh.kg, retak: s.retak.kg } };
}

/* ---------- Roastery ---------- */
const RST_PACK = [100, 250, 500, 1000];
const rstGrade = sc => !sc ? '—' : sc >= 85 ? 'Specialty premium' : sc >= 80 ? 'Specialty' : 'Komersial';
function rstLotOps({ date, vendorId, origin, process, kg, amount }, alloc = numberAllocator()) {
  const k = round2(num(kg)), a = round2(num(amount)); if (!vendorId || !origin || !(k > 0) || !(a > 0)) throw new Error('Isi pemasok, asal, berat, dan nilai');
  const l = { id: uid(), number: `GB-${String(DB.rstLots.length + 1).padStart(3, '0')}`, date, vendorId, origin, process: process || '', kg: k, cost: a, left: k, leftCost: a };
  return [{ coll: 'bills', data: layBill(date, vendorId, `Green bean ${origin}`, layA('rst_green'), `Green bean ${origin}${process ? ' ' + process : ''} ${_nf.format(k)} kg`, a, alloc, { rstLotId: l.id }) }, { coll: 'rstLots', data: l }];
}
function rstRoastOps(l, { date, greenKg, roastedKg, profile, score }, alloc = numberAllocator()) {
  const g = round2(num(greenKg)), r = round2(num(roastedKg)), sc = score === '' || score == null ? 0 : round2(num(score));
  if (!(g > 0) || !(r > 0)) throw new Error('Isi berat green bean dan hasil sangrai'); if (g > l.left + 0.004) throw new Error(`Sisa green bean ${l.number} hanya ${_nf.format(l.left)} kg`);
  const shrink = round2((1 - r / g) * 100); if (r >= g) throw new Error('Hasil sangrai harus lebih ringan dari green bean'); if (shrink > 30) throw new Error(`Susut ${_nf.format(shrink)}% tidak wajar (maks 30%)`);
  if (sc && (sc < 60 || sc > 100)) throw new Error('Skor cupping 60–100');
  const cost = g >= l.left - 0.004 ? l.leftCost : round2(l.leftCost / l.left * g), b = { id: uid(), number: `RB-${String(DB.rstBatches.length + 1).padStart(4, '0')}`, date, lotId: l.id, origin: l.origin, profile: profile || '', greenKg: g, kg: r, left: r, cost, leftCost: cost, shrink, score: sc };
  return [{ coll: 'journals', data: layJ(date, `Sangrai ${b.number} — ${l.origin} ${_nf.format(g)} → ${_nf.format(r)} kg (susut ${_nf.format(shrink)}%)`, [{ acct: layA('rst_roasted'), debit: cost }, { acct: layA('rst_green'), credit: cost }], { rstBatchId: b.id }, alloc) },
    { coll: 'rstLots', data: { ...l, left: round2(l.left - g), leftCost: round2(l.leftCost - cost) } }, { coll: 'rstBatches', data: b }];
}
function rstSellOps(b, { date, customerId, packs }, alloc = numberAllocator()) {
  const P = (packs || []).map(p => ({ g: num(p.g), qty: Math.round(num(p.qty)), price: round2(num(p.price)) })).filter(p => p.qty > 0);
  if (!customerId || !P.length) throw new Error('Isi pembeli dan minimal satu kemasan'); if (P.some(p => !RST_PACK.includes(p.g) || !(p.price > 0))) throw new Error('Isi harga untuk setiap kemasan');
  const kg = round2(sum(P, p => p.g * p.qty / 1000)); if (kg > b.left + 0.004) throw new Error(`Sisa kopi sangrai ${b.number} hanya ${_nf.format(b.left)} kg`);
  const cost = kg >= b.left - 0.004 ? b.leftCost : round2(b.leftCost / b.left * kg), inv = ind3Inv(customerId, date, P.map(p => ({ itemId: '', desc: `${b.origin} ${b.profile ? b.profile + ' ' : ''}${p.g >= 1000 ? p.g / 1000 + ' kg' : p.g + ' g'} (${b.number})`, qty: p.qty, rate: p.price, taxable: false, incAcct: layA('rst_rev') })), { taxRate: 0, rstBatchId: b.id }, alloc);
  return [{ coll: 'invoices', data: inv }, { coll: 'journals', data: layJ(date, `HPP kopi sangrai ${b.number} ${_nf.format(kg)} kg`, [{ acct: layA('rst_cogs'), debit: cost }, { acct: layA('rst_roasted'), credit: cost }], { invoiceId: inv.id }, alloc) }, { coll: 'rstBatches', data: { ...b, left: round2(b.left - kg), leftCost: round2(b.leftCost - cost) } }];
}
function rstStats(month = todayISO().slice(0, 7)) {
  const B = DB.rstBatches, BM = B.filter(b => b.date.slice(0, 7) === month), g = sum(B, b => b.greenKg);
  return { greenKg: round2(sum(DB.rstLots, l => l.left)), green: acctBalance(layA('rst_green')), roastedKg: round2(sum(B, b => b.left)), roasted: acctBalance(layA('rst_roasted')), shrink: g ? round2((1 - sum(B, b => b.kg) / g) * 100) : 0, batches: BM.length, roastedMonth: round2(sum(BM, b => b.kg)) };
}

/* ---------- Halaman ---------- */
function pageLayerFarm() {
  const head = pageHead('Peternakan Ayam Petelur', '', 'Flok per kandang sebagai aset biologis dengan deplesi, pakan, produksi telur harian dengan HD% dan FCR, telur utuh dan retak, serta penjualan ayam afkir.') + indTabs('#/layer-farm');
  if (!indOn('lay')) return head + indGate('lay');
  const w = can('write'), c = layCfg(), mo = todayISO().slice(0, 7), K = layStats(mo), F = DB.layFlocks.slice().sort((a, b) => b.number.localeCompare(a.number)), D = DB.layDays.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 15);
  return head + `<div class="filters">${w ? `<button class="btn primary" data-lay-flock>${icon('plus', 16)} Flok baru</button><button class="btn" data-lay-feed>Beli pakan</button><button class="btn" data-lay-sell>Jual telur</button><button class="btn" data-lay-dep>Deplesi bulanan</button>` : ''}${can('admin') ? `<button class="btn" data-lay-cfg>${icon('gear', 16)} Harga & deplesi</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Ayam hidup</span><b>${_nf.format(K.alive)}</b><small>nilai buku ${money(K.book)}</small></div><div class="kpi"><span>HD% ${periodName(mo)}</span><b>${_nf.format(K.hd)}%</b><small>${_nf.format(K.eggs)} butir · mati ${K.deaths}</small></div><div class="kpi"><span>FCR</span><b>${_nf.format(K.fcr)}</b><small>retak ${_nf.format(K.crackPct)}%</small></div><div class="kpi"><span>Stok</span><b>${_nf.format(K.stock.utuh)} kg</b><small>retak ${_nf.format(K.stock.retak)} kg · pakan ${_nf.format(K.feedKg)} kg</small></div></div>` +
    dataTable([{ h: 'Flok', f: f => `<b>${esc(f.number)}</b> kandang ${esc(f.house)}<div class="muted small">masuk ${fmtDate(f.placed)}</div>` }, { h: 'Ayam', cls: 'num', f: f => `${_nf.format(f.alive)}<div class="muted small">dari ${_nf.format(f.birds)}</div>` }, { h: 'Nilai buku', cls: 'num', f: f => `${money(f.book)}<div class="muted small">deplesi ${f.done}/${f.months} bln</div>` }, { h: 'Status', f: f => f.status === 'active' ? '<span class="pill st-sent">Produksi</span>' : `<span class="pill st-paid">Afkir ${fmtDate(f.culled)}</span>` },
      { h: '', cls: 'right', f: f => w && f.status === 'active' ? `<button class="btn sm" data-lay-day="${f.id}">Produksi</button><button class="btn sm" data-lay-cull="${f.id}">Afkir</button>` : '' }], F, { empty: 'Belum ada flok.' }) +
    (D.length ? '<h3>Produksi harian</h3>' + dataTable([{ h: 'Tanggal', f: d => fmtDate(d.date) }, { h: 'Kandang', f: d => esc(byId('layFlocks', d.flockId)?.house || '') }, { h: 'Butir', cls: 'num', f: d => `${_nf.format(d.eggs)}<div class="muted small">HD ${_nf.format(round2(d.eggs / d.alive * 100))}%</div>` }, { h: 'Kg utuh/retak', cls: 'num', f: d => `${_nf.format(d.kgGood)} / ${_nf.format(d.kgCrack)}` }, { h: 'Pakan', cls: 'num', f: d => `${_nf.format(d.feedKg)} kg<div class="muted small">${money(d.feedCost)}</div>` }, { h: 'Mati', cls: 'num', f: d => d.deaths || '—' }], D) : '') +
    `<p class="muted small">Pullet siap bertelur dicatat sebagai aset biologis dan dideplesi garis lurus ${c.months} bulan ke nilai afkir ${money(c.salvage)}/ekor. Kematian dihapus pada nilai buku per ekor. Biaya pakan produksi dialokasikan ke telur utuh dan retak menurut nilai jual relatif (${money(c.price.utuh)} dan ${money(c.price.retak)} per kg). HD% = butir ÷ ayam hidup; FCR = kg pakan ÷ kg telur.</p>`;
}
function pageCoffeeRoastery() {
  const head = pageHead('Roastery Kopi', '', 'Lot green bean per asal dan proses, batch sangrai dengan susut berat, skor cupping dan grade, serta penjualan per kemasan dengan HPP per kg batch.') + indTabs('#/coffee-roastery');
  if (!indOn('rst')) return head + indGate('rst');
  const w = can('write'), mo = todayISO().slice(0, 7), K = rstStats(mo), L = DB.rstLots.slice().sort((a, b) => b.number.localeCompare(a.number)), B = DB.rstBatches.slice().sort((a, b) => b.number.localeCompare(a.number));
  return head + `<div class="filters">${w ? `<button class="btn primary" data-rst-lot>${icon('plus', 16)} Lot green bean</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Green bean</span><b>${_nf.format(K.greenKg)} kg</b><small>${money(K.green)}</small></div><div class="kpi"><span>Kopi sangrai</span><b>${_nf.format(K.roastedKg)} kg</b><small>${money(K.roasted)}</small></div><div class="kpi"><span>Susut rata-rata</span><b>${_nf.format(K.shrink)}%</b></div><div class="kpi"><span>Sangrai ${periodName(mo)}</span><b>${K.batches} batch</b><small>${_nf.format(K.roastedMonth)} kg</small></div></div>` +
    '<h3>Lot green bean</h3>' + dataTable([{ h: 'Lot', f: l => `<b>${esc(l.number)}</b> ${esc(l.origin)}<div class="muted small">${esc(l.process)} · ${esc(partyName('vendors', l.vendorId))}</div>` }, { h: 'Sisa', cls: 'num', f: l => `${_nf.format(l.left)} kg<div class="muted small">dari ${_nf.format(l.kg)} kg · ${money(l.kg ? l.cost / l.kg : 0)}/kg</div>` }, { h: '', cls: 'right', f: l => w && l.left > 0 ? `<button class="btn sm" data-rst-roast="${l.id}">Sangrai</button>` : '' }], L, { empty: 'Belum ada lot.' }) +
    (B.length ? '<h3>Batch sangrai</h3>' + dataTable([{ h: 'Batch', f: b => `<b>${esc(b.number)}</b> ${esc(b.origin)}<div class="muted small">${fmtDate(b.date)}${b.profile ? ' · ' + esc(b.profile) : ''}</div>` }, { h: 'Susut', cls: 'num', f: b => `${_nf.format(b.shrink)}%<div class="muted small">${_nf.format(b.greenKg)} → ${_nf.format(b.kg)} kg</div>` }, { h: 'Cupping', f: b => b.score ? `${_nf.format(b.score)} · ${rstGrade(b.score)}` : '—' }, { h: 'Sisa', cls: 'num', f: b => `${_nf.format(b.left)} kg<div class="muted small">${money(b.kg ? b.cost / b.kg : 0)}/kg</div>` }, { h: '', cls: 'right', f: b => w && b.left > 0 ? `<button class="btn sm" data-rst-sell="${b.id}">Jual</button>` : '' }], B) : '') +
    `<p class="muted small">Biaya green bean pindah utuh ke kopi sangrai, sehingga biaya per kg naik sebesar susut. Grade: skor cupping ≥ 85 specialty premium, ≥ 80 specialty, di bawahnya komersial. Kemasan ${RST_PACK.map(g => g >= 1000 ? g / 1000 + ' kg' : g + ' g').join(', ')}.</p>`;
}

const layModal = (title, body, run) => { const m = openModal({ title, body: `<form data-layf class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-layf]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const layDate = () => field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`);
const layNum = (label, name, val = '') => field(label, `<input class="input num" type="number" step="any" name="${name}" value="${val}">`);
const layVend = label => field(label, `<select class="input" name="vendorId">${options(DB.vendors.filter(v => v.active !== false), '', { blank: 'Pilih' })}</select>`);
const layCust = label => field(label, `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih' })}</select>`);
CLICK_EXT.push(
  ['[data-lay-flock]', (x, e, { W }) => W(() => { const c = layCfg(); layModal('Flok baru', `${layDate()}${field('Kandang *', '<input class="input" name="house">')}${layNum('Jumlah ayam *', 'birds')}${layVend('Pemasok pullet *')}${layNum('Nilai perolehan *', 'amount')}${layNum('Masa produksi (bulan)', 'months', c.months)}${layNum('Nilai afkir per ekor', 'salvage', c.salvage)}`,
    f => [layFlockOps({ date: f.date.value, house: f.house.value, birds: f.birds.value, vendorId: f.vendorId.value, amount: f.amount.value, months: f.months.value, salvage: f.salvage.value }), 'Ayam petelur', 'Flok dicatat', f.date.value]); })],
  ['[data-lay-feed]', (x, e, { W }) => W(() => layModal('Beli pakan', `${layDate()}${layVend('Pemasok *')}${layNum('Berat (kg) *', 'kg')}${layNum('Nilai *', 'amount')}`, f => [layFeedOps({ date: f.date.value, vendorId: f.vendorId.value, kg: f.kg.value, amount: f.amount.value }), 'Ayam petelur', 'Pakan dicatat', f.date.value]))],
  ['[data-lay-day]', (x, e, { W }) => W(() => { const fl = byId('layFlocks', x.dataset.layDay); layModal(`Produksi kandang ${fl.house}`, `${layDate()}${layNum('Butir telur *', 'eggs')}${layNum('Kg telur utuh *', 'good')}${layNum('Kg telur retak', 'crack', 0)}${layNum('Pakan (kg) *', 'feed')}${layNum('Mati (ekor)', 'deaths', 0)}`,
    f => [layDayOps(fl, { date: f.date.value, eggs: f.eggs.value, kgGood: f.good.value, kgCrack: f.crack.value, feedKg: f.feed.value, deaths: f.deaths.value }), 'Ayam petelur', 'Produksi dicatat', f.date.value]); })],
  ['[data-lay-sell]', (x, e, { W }) => W(() => { const c = layCfg(); layModal('Jual telur', `${layDate()}${layCust('Pembeli *')}${field('Grade *', `<select class="input" name="grade">${Object.entries(LAY_GRADE).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${layNum('Berat (kg) *', 'kg')}${layNum('Harga per kg *', 'price', c.price.utuh)}`,
    f => [laySellOps({ date: f.date.value, customerId: f.customerId.value, grade: f.grade.value, kg: f.kg.value, price: f.price.value }), 'Ayam petelur', 'Faktur telur dibuat', f.date.value]); })],
  ['[data-lay-cull]', (x, e, { W }) => W(() => { const fl = byId('layFlocks', x.dataset.layCull); layModal(`Afkir kandang ${fl.house}`, `${layDate()}${layCust('Pembeli *')}${layNum('Jumlah ekor *', 'birds', fl.alive)}${layNum('Harga per ekor *', 'price', layCfg().salvage)}`,
    f => [layCullOps(fl, { date: f.date.value, customerId: f.customerId.value, birds: f.birds.value, price: f.price.value }), 'Ayam petelur', 'Penjualan afkir dicatat', f.date.value]); })],
  ['[data-lay-dep]', (x, e, { W }) => W(() => layModal('Deplesi bulanan', field('Bulan', `<input class="input" type="month" name="month" value="${todayISO().slice(0, 7)}">`), f => [layDepOps(f.month.value), 'Ayam petelur', 'Deplesi dicatat', monthEnd(f.month.value + '-01')]))],
  ['[data-lay-cfg]', (x, e, { A }) => A(() => { const c = layCfg(); layModal('Harga & deplesi', `${layNum('Harga telur utuh/kg', 'pu', c.price.utuh)}${layNum('Harga telur retak/kg', 'pr', c.price.retak)}${layNum('Masa produksi (bulan)', 'months', c.months)}${layNum('Nilai afkir per ekor', 'salvage', c.salvage)}`,
    f => { saveCompany({ ...DB.company, layer: { price: { utuh: num(f.pu.value), retak: num(f.pr.value) }, months: Math.max(1, Math.round(num(f.months.value))), salvage: num(f.salvage.value) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
  ['[data-rst-lot]', (x, e, { W }) => W(() => layModal('Lot green bean', `${layDate()}${layVend('Pemasok *')}${field('Asal *', '<input class="input" name="origin" placeholder="mis. Gayo">')}${field('Proses', '<input class="input" name="process" placeholder="mis. full wash">')}${layNum('Berat (kg) *', 'kg')}${layNum('Nilai *', 'amount')}`,
    f => [rstLotOps({ date: f.date.value, vendorId: f.vendorId.value, origin: f.origin.value.trim(), process: f.process.value.trim(), kg: f.kg.value, amount: f.amount.value }), 'Roastery', 'Lot dicatat', f.date.value]))],
  ['[data-rst-roast]', (x, e, { W }) => W(() => { const l = byId('rstLots', x.dataset.rstRoast); layModal(`Sangrai ${l.number} — ${l.origin}`, `${layDate()}${layNum(`Green bean (kg, sisa ${_nf.format(l.left)}) *`, 'green')}${layNum('Hasil sangrai (kg) *', 'roasted')}${field('Profil', '<input class="input" name="profile" placeholder="mis. medium">')}${layNum('Skor cupping', 'score')}`,
    f => [rstRoastOps(l, { date: f.date.value, greenKg: f.green.value, roastedKg: f.roasted.value, profile: f.profile.value.trim(), score: f.score.value }), 'Roastery', 'Batch sangrai dicatat', f.date.value]); })],
  ['[data-rst-sell]', (x, e, { W }) => W(() => { const b = byId('rstBatches', x.dataset.rstSell); layModal(`Jual ${b.number} — ${b.origin}`, `${layDate()}${layCust('Pembeli *')}<div class="span3"><table class="table"><tr><th>Kemasan</th><th>Jumlah</th><th>Harga</th></tr>${RST_PACK.map(g => `<tr><td>${g >= 1000 ? g / 1000 + ' kg' : g + ' g'}</td><td><input class="input num" type="number" name="q_${g}"></td><td><input class="input num" type="number" name="p_${g}"></td></tr>`).join('')}</table></div>`,
    f => [rstSellOps(b, { date: f.date.value, customerId: f.customerId.value, packs: RST_PACK.map(g => ({ g, qty: f['q_' + g].value, price: f['p_' + g].value })) }), 'Roastery', 'Faktur kopi dibuat', f.date.value]); })],
);
