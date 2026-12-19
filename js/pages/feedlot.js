/* =========================================================
   Batch CZ — Penggemukan sapi (feedlot) & sarang burung walet
   1. Feedlot: batch sapi bakalan dibeli per kg bobot hidup dengan nomor eartag & bobot masuk per ekor,
      pakan/obat/vaksin dikapitalisasi ke persediaan sapi dan dibagi rata ke sapi hidup di batch,
      penimbangan berkala → ADG (pertambahan bobot harian) & biaya pakan per kg pertambahan bobot,
      kematian dibebankan sebesar nilai buku sapi, penjualan per ekor berdasarkan bobot hidup dengan HPP
   2. Walet: gedung walet sebagai aset tetap disusutkan; biaya operasional & penyusutan per gedung
      ditampung sebagai biaya produksi dan dipindah ke persediaan sarang kotor saat panen; pembersihan &
      grading (mangkok, sudut, patahan) dengan susut berat dan alokasi biaya menurut nilai jual relatif;
      penjualan lokal/ekspor per grade dengan HPP FIFO
   ========================================================= */
Object.assign(IND_MODS, {
  fdl: ['Penggemukan sapi (feedlot)', 'Batch sapi bakalan per eartag, pakan & obat dikapitalisasi, penimbangan berkala (ADG, biaya per kg pertambahan bobot), kematian, penjualan per ekor.', '#/feedlot'],
  wlt: ['Sarang burung walet', 'Gedung walet disusutkan, biaya produksi per gedung, panen, pembersihan & grading dengan susut, penjualan lokal/ekspor per grade.', '#/swiftlet'],
});
Object.assign(IND_ACCTS, {
  fdl: [['1-1267', 'Persediaan Sapi Penggemukan', 'oca', 'fdl_stock'], ['4-4121', 'Penjualan Sapi Potong', 'income', 'fdl_sale'], ['5-5079', 'HPP Sapi Potong', 'cogs', 'fdl_cogs'], ['6-6063', 'Kerugian Kematian Ternak', 'expense', 'fdl_loss']],
  wlt: [['1-1566', 'Gedung Walet', 'fa', 'wlt_bldg'], ['1-1567', 'Akumulasi Penyusutan Gedung Walet', 'fa', 'wlt_accum'], ['1-1268', 'Biaya Produksi Walet Ditangguhkan', 'oca', 'wlt_wip'], ['1-1269', 'Persediaan Sarang Walet Kotor', 'oca', 'wlt_raw'], ['1-1273', 'Persediaan Sarang Walet Bersih', 'oca', 'wlt_clean'],
    ['4-4122', 'Penjualan Sarang Walet Lokal', 'income', 'wlt_local'], ['4-4123', 'Penjualan Sarang Walet Ekspor', 'income', 'wlt_export'], ['5-5082', 'HPP Sarang Walet', 'cogs', 'wlt_cogs']],
});
const fdlA = k => sysAcct(k)?.id || '';
const fdlJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });
const fdlDays = (a, b) => Math.round((new Date(b) - new Date(a)) / 864e5);

/* ---------- Feedlot ---------- */
const FDL_COST = { pakan: 'Pakan (hijauan/konsentrat)', obat: 'Obat & vitamin', vaksin: 'Vaksin', tenaga: 'Tenaga kandang', lain: 'Lainnya' };
/* "S01 320; S02 310" → [{tag, w}] */
const fdlParse = s => String(s || '').split(/[\n;]+/).map(x => x.trim()).filter(Boolean).map(x => { const m = x.match(/^(\S+)\s+([\d.,]+)$/); if (!m) throw new Error(`Format "${x}" salah — tulis eartag lalu bobot, mis. S01 320`); return { tag: m[1], w: num(m[2]) }; });
function fdlBatchOps({ date, code, vendorId, animals, pricePerKg }, alloc = numberAllocator()) {
  const A = Array.isArray(animals) ? animals : fdlParse(animals), p = num(pricePerKg);
  if (!code || !vendorId) throw new Error('Isi kode batch dan pemasok'); if (!A.length) throw new Error('Isi eartag & bobot masuk'); if (!(p > 0)) throw new Error('Isi harga per kg bobot hidup');
  if (DB.fdlBatches.some(b => b.code.toLowerCase() === code.toLowerCase())) throw new Error(`Batch ${code} sudah ada`);
  const seen = new Set(); for (const a of A) { if (!(a.w > 0)) throw new Error(`Bobot ${a.tag} harus lebih dari 0`); if (seen.has(a.tag) || DB.fdlAnimals.some(x => x.tag === a.tag && x.status === 'alive')) throw new Error(`Eartag ${a.tag} sudah dipakai`); seen.add(a.tag); }
  const b = { id: uid(), code, date, vendorId, pricePerKg: p, heads: A.length, inWeight: round2(sum(A, a => a.w)) };
  const animalsOut = A.map(a => ({ id: uid(), batchId: b.id, tag: a.tag, inWeight: a.w, cost: round2(a.w * p), feed: 0, status: 'alive' }));
  return [{ coll: 'bills', data: { id: uid(), number: alloc('bill'), date, dueDate: addDays(date, 14), vendorId, refNo: '', taxRate: 0, currency: HOME_CUR, fxRate: 1, memo: `Sapi bakalan batch ${code} — ${A.length} ekor`, created: new Date().toISOString(), lines: [{ itemId: '', acct: fdlA('fdl_stock'), desc: `${A.length} ekor sapi bakalan, ${_nf.format(b.inWeight)} kg bobot hidup`, qty: b.inWeight, rate: p, taxable: false }] } }, { coll: 'fdlBatches', data: b }, ...animalsOut.map(a => ({ coll: 'fdlAnimals', data: a }))];
}
const fdlAlive = batchId => DB.fdlAnimals.filter(a => a.batchId === batchId && a.status === 'alive');
const fdlBook = a => round2(a.cost + a.feed);
/* Pakan/obat dikapitalisasi ke persediaan sapi, dibagi rata ke sapi hidup di batch */
function fdlCostOps({ date, batchId, kind, desc, amount, vendorId, bank }, alloc = numberAllocator()) {
  const b = byId('fdlBatches', batchId), a = round2(num(amount)); if (!b) throw new Error('Pilih batch'); if (!FDL_COST[kind]) throw new Error('Pilih jenis biaya'); if (!(a > 0)) throw new Error('Isi nilai biaya');
  if (date < b.date) throw new Error(`Tanggal sebelum batch masuk ${fmtDate(b.date)}`); if (!vendorId && !bank) throw new Error('Pilih pemasok atau rekening');
  const L = fdlAlive(batchId); if (!L.length) throw new Error(`Tidak ada sapi hidup di batch ${b.code}`);
  const each = round2(a / L.length), split = Object.fromEntries(L.map((x, i) => [x.id, i === L.length - 1 ? round2(a - each * (L.length - 1)) : each]));
  const c = { id: uid(), date, batchId, kind, desc: desc || '', amount: a, split }, memo = `${FDL_COST[kind]}${desc ? ' — ' + desc : ''} batch ${b.code}`;
  const doc = vendorId ? { coll: 'bills', data: { id: uid(), number: alloc('bill'), date, dueDate: addDays(date, 14), vendorId, refNo: '', taxRate: 0, currency: HOME_CUR, fxRate: 1, memo, created: new Date().toISOString(), fdlCostId: c.id, lines: [{ itemId: '', acct: fdlA('fdl_stock'), desc: memo, qty: 1, rate: a, taxable: false }] } }
    : { coll: 'journals', data: fdlJ(date, memo, [{ acct: fdlA('fdl_stock'), debit: a }, { acct: bank, credit: a }], { fdlCostId: c.id }, alloc) };
  return [doc, { coll: 'fdlCosts', data: c }, ...L.map(x => ({ coll: 'fdlAnimals', data: { ...x, feed: round2(x.feed + split[x.id]) } }))];
}
/* Penimbangan berkala */
function fdlWeighOps({ date, batchId, weights }) {
  const b = byId('fdlBatches', batchId); if (!b) throw new Error('Pilih batch'); if (date <= b.date) throw new Error(`Tanggal harus setelah batch masuk ${fmtDate(b.date)}`);
  const W = Object.entries(weights || {}).map(([id, w]) => [id, num(w)]).filter(([, w]) => w > 0); if (!W.length) throw new Error('Isi bobot minimal satu ekor');
  if (DB.fdlWeighs.some(x => x.batchId === batchId && x.date === date)) throw new Error(`Penimbangan ${b.code} ${fmtDate(date)} sudah dicatat`);
  for (const [id] of W) { const a = byId('fdlAnimals', id); if (!a || a.batchId !== batchId || a.status !== 'alive') throw new Error('Sapi tidak ada di batch atau sudah keluar'); }
  return [{ coll: 'fdlWeighs', data: { id: uid(), date, batchId, weights: Object.fromEntries(W) } }];
}
/* Bobot terakhir: bobot jual bila terjual, timbangan terakhir bila hidup */
function fdlLast(a) {
  if (a.status === 'sold') return { w: a.saleWeight, date: a.saleDate };
  const W = DB.fdlWeighs.filter(x => x.batchId === a.batchId && x.weights[a.id] > 0).sort((x, y) => y.date.localeCompare(x.date))[0];
  return W ? { w: W.weights[a.id], date: W.date } : { w: a.inWeight, date: byId('fdlBatches', a.batchId)?.date };
}
function fdlDeathOps(a, { date, cause }, alloc = numberAllocator()) {
  if (a.status !== 'alive') throw new Error(`Sapi ${a.tag} sudah keluar`); const v = fdlBook(a);
  return [{ coll: 'journals', data: fdlJ(date, `Kematian sapi ${a.tag}${cause ? ' — ' + cause : ''}`, [{ acct: fdlA('fdl_loss'), debit: v }, { acct: fdlA('fdl_stock'), credit: v }], { fdlAnimalId: a.id }, alloc) }, { coll: 'fdlAnimals', data: { ...a, status: 'dead', outDate: date, cause: cause || '', loss: v } }];
}
function fdlSellOps({ date, customerId, items, pricePerKg }, alloc = numberAllocator()) {
  const p = num(pricePerKg); if (!customerId) throw new Error('Pilih pembeli'); if (!(p > 0)) throw new Error('Isi harga per kg bobot hidup');
  const I = (items || []).map(x => ({ a: byId('fdlAnimals', x.animalId), w: num(x.weight) })).filter(x => x.a); if (!I.length) throw new Error('Pilih sapi yang dijual');
  for (const x of I) { if (x.a.status !== 'alive') throw new Error(`Sapi ${x.a.tag} sudah keluar`); if (!(x.w > 0)) throw new Error(`Isi bobot jual ${x.a.tag}`); }
  const inv = ind3Inv(customerId, date, I.map(x => ({ itemId: '', desc: `Sapi ${x.a.tag} bobot hidup ${_nf.format(x.w)} kg`, qty: x.w, rate: p, taxable: false, incAcct: fdlA('fdl_sale') })), { taxRate: 0 }, alloc), cogs = round2(sum(I, x => fdlBook(x.a)));
  return [{ coll: 'invoices', data: inv }, { coll: 'journals', data: fdlJ(date, `HPP sapi ${I.map(x => x.a.tag).join(', ')}`, [{ acct: fdlA('fdl_cogs'), debit: cogs }, { acct: fdlA('fdl_stock'), credit: cogs }], { fdlInvoiceId: inv.id }, alloc) },
    ...I.map(x => ({ coll: 'fdlAnimals', data: { ...x.a, status: 'sold', saleDate: date, saleWeight: x.w, salePrice: round2(x.w * p), cogs: fdlBook(x.a), invoiceId: inv.id } }))];
}
function fdlReport(batchId, asOf = todayISO()) {
  const b = byId('fdlBatches', batchId), A = DB.fdlAnimals.filter(a => a.batchId === batchId), live = A.filter(a => a.status !== 'dead'), S = A.filter(a => a.status === 'sold'), D = A.filter(a => a.status === 'dead');
  let gain = 0, hd = 0; for (const a of live) { const l = fdlLast(a); gain += l.w - a.inWeight; hd += fdlDays(b.date, l.date); }
  const feed = round2(sum(DB.fdlCosts.filter(c => c.batchId === batchId), c => c.amount)), cur = sum(A.filter(a => a.status === 'alive'), a => fdlLast(a).w);
  return { code: b.code, heads: A.length, alive: A.length - S.length - D.length, sold: S.length, dead: D.length, mortality: round2(D.length / A.length * 100), inWeight: b.inWeight, curWeight: round2(cur), gain: round2(gain), adg: hd ? round2(gain / hd) : 0, feed, costPerKg: gain > 0 ? round2(feed / gain) : 0,
    book: round2(sum(A.filter(a => a.status === 'alive'), fdlBook)), revenue: round2(sum(S, a => a.salePrice)), cogs: round2(sum(S, a => a.cogs)), margin: round2(sum(S, a => a.salePrice - a.cogs)), loss: round2(sum(D, a => a.loss)), days: fdlDays(b.date, asOf) };
}

/* ---------- Walet ---------- */
const WLT_GRADE = { mangkok: 'Mangkok', sudut: 'Sudut', patahan: 'Patahan' };
const WLT_COST = { listrik: 'Listrik', suara: 'Audio pemanggil & perawatan', jaga: 'Penjaga gedung', lain: 'Lainnya' };
const WLT_DEF = { prices: { mangkok: 15000000, sudut: 12000000, patahan: 8000000 } };
const wltCfg = () => { const c = DB.company.walet || {}; return { ...WLT_DEF, ...c, prices: { ...WLT_DEF.prices, ...(c.prices || {}) } }; };
function wltHouseOps({ date, name, cost, life, bank }, alloc = numberAllocator()) {
  const a = round2(num(cost)), y = num(life); if (!name || !(a > 0) || !(y > 0)) throw new Error('Isi nama, nilai gedung, dan umur ekonomis'); if (!bank) throw new Error('Pilih rekening');
  if (DB.wltHouses.some(h => h.name.toLowerCase() === name.toLowerCase())) throw new Error(`Gedung ${name} sudah ada`);
  const h = { id: uid(), name, date, cost: a, life: y, start: date.slice(0, 7) };
  return [{ coll: 'journals', data: fdlJ(date, `Pembangunan gedung walet ${name}`, [{ acct: fdlA('wlt_bldg'), debit: a }, { acct: bank, credit: a }], { wltHouseId: h.id }, alloc) }, { coll: 'wltHouses', data: h }];
}
function wltCostOps({ date, houseId, kind, amount, bank }, alloc = numberAllocator()) {
  const h = byId('wltHouses', houseId), a = round2(num(amount)); if (!h) throw new Error('Pilih gedung'); if (!WLT_COST[kind]) throw new Error('Pilih jenis biaya'); if (!(a > 0)) throw new Error('Isi nilai biaya'); if (!bank) throw new Error('Pilih rekening');
  return [{ coll: 'journals', data: fdlJ(date, `${WLT_COST[kind]} gedung ${h.name}`, [{ acct: fdlA('wlt_wip'), debit: a }, { acct: bank, credit: a }], { wltHouseId: h.id, wltKind: 'cost' }, alloc) }];
}
const wltAccum = h => round2(sum(DB.wltDeps.flatMap(d => d.rows).filter(r => r.houseId === h.id), r => r.amount));
function wltDepOps(month, alloc = numberAllocator()) {
  if (DB.wltDeps.some(d => d.month === month)) throw new Error(`Penyusutan gedung walet ${periodName(month)} sudah dicatat`);
  const rows = DB.wltHouses.filter(h => h.start <= month).map(h => ({ houseId: h.id, amount: round2(Math.min(h.cost / (h.life * 12), h.cost - wltAccum(h))) })).filter(r => r.amount > 0); if (!rows.length) throw new Error('Tidak ada gedung yang disusutkan');
  const t = round2(sum(rows, r => r.amount)), date = monthEnd(month + '-01');
  return [{ coll: 'journals', data: fdlJ(date, `Penyusutan gedung walet ${periodName(month)} (biaya produksi)`, [{ acct: fdlA('wlt_wip'), debit: t }, { acct: fdlA('wlt_accum'), credit: t }], { wltDepMonth: month }, alloc) }, { coll: 'wltDeps', data: { id: uid(), month, rows } }];
}
/* Biaya produksi tertampung per gedung = biaya operasional + penyusutan − yang sudah dipindah ke panen */
const wltPool = (houseId, upto = '9999-12-31') => round2(sum(DB.journals.filter(j => j.wltHouseId === houseId && j.wltKind === 'cost' && j.date <= upto), j => j.lines[0].debit) + sum(DB.wltDeps.filter(d => monthEnd(d.month + '-01') <= upto).flatMap(d => d.rows).filter(r => r.houseId === houseId), r => r.amount) - sum(DB.wltHarvests.filter(x => x.houseId === houseId), x => x.cost));
function wltHarvestOps({ date, houseId, grams }, alloc = numberAllocator()) {
  const h = byId('wltHouses', houseId), g = round2(num(grams)); if (!h) throw new Error('Pilih gedung'); if (!(g > 0)) throw new Error('Isi berat panen (gram)');
  const c = wltPool(houseId, date); if (!(c > 0)) throw new Error(`Belum ada biaya produksi gedung ${h.name}`);
  const x = { id: uid(), number: `PW-${String(DB.wltHarvests.length + 1).padStart(3, '0')}`, date, houseId, grams: g, cost: c, graded: false };
  return [{ coll: 'journals', data: fdlJ(date, `Panen sarang walet ${x.number} gedung ${h.name} — ${_nf.format(g)} gram`, [{ acct: fdlA('wlt_raw'), debit: c }, { acct: fdlA('wlt_wip'), credit: c }], { wltHarvestId: x.id }, alloc) }, { coll: 'wltHarvests', data: x }];
}
/* Pembersihan & grading: susut = berat kotor − berat bersih; biaya dialokasikan menurut nilai jual relatif */
function wltGradeOps({ date, harvestId, grades, labor, bank }, alloc = numberAllocator(), cfg = wltCfg()) {
  const x = byId('wltHarvests', harvestId); if (!x) throw new Error('Pilih panen'); if (x.graded) throw new Error(`Panen ${x.number} sudah digrading`);
  const G = Object.entries(grades || {}).map(([k, g]) => [k, round2(num(g))]).filter(([k, g]) => WLT_GRADE[k] && g > 0); if (!G.length) throw new Error('Isi berat bersih per grade');
  const net = round2(sum(G, ([, g]) => g)); if (net > x.grams) throw new Error(`Berat bersih ${_nf.format(net)} g melebihi berat kotor ${_nf.format(x.grams)} g`);
  const lab = round2(num(labor)); if (lab > 0 && !bank) throw new Error('Pilih rekening upah pembersihan');
  const total = round2(x.cost + lab), V = G.map(([k, g]) => g * num(cfg.prices[k])), vt = sum(V, v => v); let left = total;
  const lots = G.map(([k, g], i) => { const c = i === G.length - 1 ? round2(left) : round2(total * V[i] / vt); left -= c; return { id: uid(), harvestId: x.id, date, grade: k, grams: g, cost: c, left: g, costLeft: c }; });
  return [{ coll: 'journals', data: fdlJ(date, `Pembersihan & grading ${x.number} — susut ${_nf.format(round2(x.grams - net))} g`, [{ acct: fdlA('wlt_clean'), debit: total }, { acct: fdlA('wlt_raw'), credit: x.cost }, ...(lab > 0 ? [{ acct: bank, credit: lab }] : [])], { wltHarvestId: x.id }, alloc) },
    { coll: 'wltHarvests', data: { ...x, graded: true, gradeDate: date, net, shrink: round2((x.grams - net) / x.grams * 100), labor: lab } }, ...lots.map(l => ({ coll: 'wltLots', data: l }))];
}
const wltStock = grade => DB.wltLots.filter(l => l.grade === grade && l.left > 0).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
function wltSellOps({ date, customerId, market, grade, grams, pricePerKg }, alloc = numberAllocator()) {
  const g = round2(num(grams)), p = num(pricePerKg); if (!customerId) throw new Error('Pilih pembeli'); if (!['local', 'export'].includes(market)) throw new Error('Pilih pasar'); if (!WLT_GRADE[grade]) throw new Error('Pilih grade'); if (!(g > 0) || !(p > 0)) throw new Error('Isi berat dan harga per kg');
  const L = wltStock(grade), have = round2(sum(L, l => l.left)); if (g > have + 0.004) throw new Error(`Stok ${WLT_GRADE[grade]} hanya ${_nf.format(have)} gram`);
  let need = g, cogs = 0; const upd = [];
  for (const l of L) { if (need <= 0) break; const t = Math.min(need, l.left), c = t === l.left ? l.costLeft : round2(l.costLeft * t / l.left); cogs += c; need = round2(need - t); upd.push({ coll: 'wltLots', data: { ...l, left: round2(l.left - t), costLeft: round2(l.costLeft - c) } }); }
  cogs = round2(cogs);
  const inv = ind3Inv(customerId, date, [{ itemId: '', desc: `Sarang walet ${WLT_GRADE[grade]} ${_nf.format(g)} gram${market === 'export' ? ' (ekspor)' : ''}`, qty: round2(g / 1000), rate: p, taxable: false, incAcct: fdlA(market === 'export' ? 'wlt_export' : 'wlt_local') }], { taxRate: 0 }, alloc);
  return [{ coll: 'invoices', data: inv }, { coll: 'journals', data: fdlJ(date, `HPP sarang walet ${WLT_GRADE[grade]} ${_nf.format(g)} gram`, [{ acct: fdlA('wlt_cogs'), debit: cogs }, { acct: fdlA('wlt_clean'), credit: cogs }], { wltInvoiceId: inv.id }, alloc) }, ...upd,
    { coll: 'wltSales', data: { id: uid(), date, customerId, market, grade, grams: g, amount: round2(g / 1000 * p), cogs, invoiceId: inv.id } }];
}
function wltStats() {
  const H = DB.wltHarvests, Gd = H.filter(x => x.graded);
  return { houses: DB.wltHouses.length, harvested: round2(sum(H, x => x.grams)), shrink: Gd.length ? round2((sum(Gd, x => x.grams) - sum(Gd, x => x.net)) / sum(Gd, x => x.grams) * 100) : 0,
    stock: Object.fromEntries(Object.keys(WLT_GRADE).map(k => [k, round2(sum(wltStock(k), l => l.left))])), clean: acctBalance(fdlA('wlt_clean')), local: round2(sum(DB.wltSales.filter(s => s.market === 'local'), s => s.amount)), export: round2(sum(DB.wltSales.filter(s => s.market === 'export'), s => s.amount)) };
}

/* ---------- Halaman ---------- */
function pageFeedlot() {
  const head = pageHead('Penggemukan Sapi (Feedlot)', '', 'Batch sapi bakalan per eartag dengan bobot masuk, pakan dan obat dikapitalisasi ke persediaan sapi, penimbangan berkala untuk ADG dan biaya per kg pertambahan bobot, kematian, dan penjualan per ekor berdasarkan bobot hidup.') + indTabs('#/feedlot');
  if (!indOn('fdl')) return head + indGate('fdl');
  const w = can('write'), B = DB.fdlBatches.slice().sort((a, b) => b.date.localeCompare(a.date)), R = B.map(b => fdlReport(b.id)), live = DB.fdlAnimals.filter(a => a.status === 'alive');
  return head + `<div class="filters">${w ? `<button class="btn primary" data-fdl-batch>${icon('plus', 16)} Batch bakalan</button><button class="btn" data-fdl-cost>Pakan & obat</button><button class="btn" data-fdl-weigh>Penimbangan</button><button class="btn" data-fdl-sell>Jual sapi</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Sapi di kandang</span><b>${live.length} ekor</b><small>${_nf.format(round2(sum(live, a => fdlLast(a).w)))} kg bobot hidup</small></div><div class="kpi"><span>Nilai persediaan sapi</span><b>${money(acctBalance(fdlA('fdl_stock')))}</b></div><div class="kpi"><span>Margin penjualan</span><b>${money(sum(R, r => r.margin))}</b><small>${sum(R, r => r.sold)} ekor terjual</small></div><div class="kpi"><span>Kematian</span><b>${sum(R, r => r.dead)} ekor</b><small>${money(sum(R, r => r.loss))}</small></div></div>` +
    dataTable([{ h: 'Batch', f: (b, i) => `<b>${esc(b.code)}</b><div class="muted small">${fmtDate(b.date)} · ${esc(partyName('vendors', b.vendorId))} · hari ke-${R[B.indexOf(b)].days}</div>` }, { h: 'Ekor', cls: 'num', f: b => { const r = R[B.indexOf(b)]; return `${r.alive} / ${r.heads}<div class="muted small">jual ${r.sold} · mati ${r.dead} (${_nf.format(r.mortality)}%)</div>`; } },
      { h: 'Pertambahan bobot', cls: 'num', f: b => { const r = R[B.indexOf(b)]; return `${_nf.format(r.gain)} kg<div class="muted small">ADG ${_nf.format(r.adg)} kg/ekor/hari</div>`; } }, { h: 'Pakan & obat', cls: 'num', f: b => { const r = R[B.indexOf(b)]; return `${money(r.feed)}<div class="muted small">${r.costPerKg ? money(r.costPerKg) + '/kg PBB' : '—'}</div>`; } }, { h: 'Nilai buku', cls: 'num', f: b => money(R[B.indexOf(b)].book) }, { h: 'Margin', cls: 'num', f: b => money(R[B.indexOf(b)].margin) }], B, { empty: 'Belum ada batch.' }) +
    (live.length ? '<h3>Sapi di kandang</h3>' + dataTable([{ h: 'Eartag', f: a => `<b>${esc(a.tag)}</b> <span class="muted small">${esc(byId('fdlBatches', a.batchId)?.code || '')}</span>` }, { h: 'Bobot', cls: 'num', f: a => { const l = fdlLast(a); return `${_nf.format(a.inWeight)} → ${_nf.format(l.w)} kg<div class="muted small">${fmtDate(l.date)}</div>`; } }, { h: 'Nilai buku', cls: 'num', f: a => `${money(fdlBook(a))}<div class="muted small">beli ${money(a.cost)} + pakan ${money(a.feed)}</div>` }, { h: '', cls: 'right', f: a => w ? `<button class="btn sm danger" data-fdl-dead="${a.id}">Mati</button>` : '' }], live) : '') +
    `<p class="muted small">Sapi bakalan dicatat per kg bobot hidup. Biaya pakan, obat, vaksin, dan tenaga kandang dikapitalisasi ke persediaan sapi dan dibagi rata ke sapi yang masih hidup di batch. ADG = pertambahan bobot ÷ hari pemeliharaan; biaya per kg PBB = biaya pakan & obat ÷ pertambahan bobot. Sapi mati dibebankan sebesar nilai bukunya.</p>`;
}
function pageSwiftlet() {
  const head = pageHead('Sarang Burung Walet', '', 'Gedung walet sebagai aset tetap yang disusutkan, biaya produksi per gedung, panen, pembersihan dan grading dengan susut berat, serta penjualan lokal dan ekspor per grade.') + indTabs('#/swiftlet');
  if (!indOn('wlt')) return head + indGate('wlt');
  const w = can('write'), c = wltCfg(), K = wltStats(), H = DB.wltHouses, X = DB.wltHarvests.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 12);
  return head + `<div class="filters">${w ? `<button class="btn primary" data-wlt-harvest>${icon('plus', 16)} Panen</button><button class="btn" data-wlt-cost>Biaya gedung</button><button class="btn" data-wlt-dep>Penyusutan bulanan</button><button class="btn" data-wlt-sell>Jual sarang</button><button class="btn" data-wlt-house>Gedung</button>` : ''}${can('admin') ? `<button class="btn" data-wlt-cfg>${icon('gear', 16)} Harga acuan grade</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Total panen</span><b>${_nf.format(K.harvested)} g</b><small>susut pembersihan ${_nf.format(K.shrink)}%</small></div><div class="kpi"><span>Stok sarang bersih</span><b>${money(K.clean)}</b><small>${Object.entries(K.stock).map(([k, g]) => `${WLT_GRADE[k]} ${_nf.format(g)} g`).join(' · ')}</small></div><div class="kpi"><span>Penjualan</span><b>${money(K.local + K.export)}</b><small>lokal ${money(K.local)} · ekspor ${money(K.export)}</small></div></div>` +
    (H.length ? '<h3>Gedung walet</h3>' + dataTable([{ h: 'Gedung', f: h => `<b>${esc(h.name)}</b><div class="muted small">sejak ${fmtDate(h.date)} · ${h.life} tahun</div>` }, { h: 'Nilai buku', cls: 'num', f: h => `${money(h.cost - wltAccum(h))}<div class="muted small">perolehan ${money(h.cost)}</div>` }, { h: 'Biaya produksi tertampung', cls: 'num', f: h => money(wltPool(h.id)) }, { h: 'Panen', cls: 'num', f: h => `${_nf.format(sum(DB.wltHarvests.filter(x => x.houseId === h.id), x => x.grams))} g` }], H) : '') +
    (X.length ? '<h3>Panen</h3>' + dataTable([{ h: 'Panen', f: x => `<b>${esc(x.number)}</b> ${fmtDate(x.date)}<div class="muted small">${esc(byId('wltHouses', x.houseId)?.name || '')}</div>` }, { h: 'Kotor', cls: 'num', f: x => `${_nf.format(x.grams)} g` }, { h: 'Bersih', cls: 'num', f: x => x.graded ? `${_nf.format(x.net)} g<div class="muted small">susut ${_nf.format(x.shrink)}%</div>` : '—' }, { h: 'Biaya', cls: 'num', f: x => `${money(x.cost + (x.labor || 0))}<div class="muted small">${money(Math.round((x.cost + (x.labor || 0)) / (x.net || x.grams)))}/g</div>` }, { h: '', cls: 'right', f: x => w && !x.graded ? `<button class="btn sm" data-wlt-grade="${x.id}">Bersihkan & grading</button>` : '' }], X) : '') +
    `<p class="muted small">Penyusutan gedung dan biaya operasional (listrik, audio pemanggil, penjaga) ditampung sebagai biaya produksi per gedung dan dipindah ke persediaan sarang kotor saat panen. Biaya sarang kotor ditambah upah pembersihan dialokasikan ke grade menurut nilai jual acuan (${Object.entries(c.prices).map(([k, p]) => `${WLT_GRADE[k]} ${money(p)}/kg`).join(', ')}). Penjualan ekspor dan lokal dicatat di akun pendapatan terpisah dengan HPP FIFO per grade.</p>`;
}
const fdlModal = (title, body, run) => { const m = openModal({ title, body: `<form data-fdlf class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-fdlf]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const fdlDate = () => field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`);
const fdlNum = (label, name, val = '') => field(label, `<input class="input num" type="number" step="any" name="${name}" value="${val}">`);
const fdlBanks = () => DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
const fdlBank = (label = 'Rekening', blank) => field(label, `<select class="input" name="bank">${options(fdlBanks(), blank ? '' : fdlBanks()[0]?.id, { label: acctLabel, ...(blank ? { blank } : {}) })}</select>`);
const fdlBatchSel = () => field('Batch *', `<select class="input" name="batchId">${options(DB.fdlBatches.filter(b => fdlAlive(b.id).length), '', { label: b => `${b.code} (${fdlAlive(b.id).length} ekor)` })}</select>`);
const fdlCust = () => field('Pembeli *', `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih' })}</select>`);
CLICK_EXT.push(
  ['[data-fdl-batch]', (x, e, { W }) => W(() => fdlModal('Batch sapi bakalan', `${fdlDate()}${field('Kode batch *', '<input class="input" name="code" placeholder="mis. B-2612">')}${field('Pemasok *', `<select class="input" name="vendorId">${options(DB.vendors.filter(v => v.active !== false), '', { blank: 'Pilih' })}</select>`)}${fdlNum('Harga per kg bobot hidup *', 'price')}${field('Eartag & bobot masuk (kg) *', '<textarea class="input" name="animals" rows="4" placeholder="S01 320&#10;S02 305"></textarea>', 'span3')}`,
    f => [fdlBatchOps({ date: f.date.value, code: f.code.value.trim(), vendorId: f.vendorId.value, animals: f.animals.value, pricePerKg: f.price.value }), 'Feedlot', 'Batch dicatat', f.date.value]))],
  ['[data-fdl-cost]', (x, e, { W }) => W(() => { if (!DB.fdlBatches.some(b => fdlAlive(b.id).length)) return toast('Belum ada sapi di kandang', 'err'); fdlModal('Pakan, obat & biaya kandang', `${fdlDate()}${fdlBatchSel()}${field('Jenis *', `<select class="input" name="kind">${Object.entries(FDL_COST).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${field('Uraian', '<input class="input" name="desc">')}${fdlNum('Nilai *', 'amount')}${field('Pemasok (kredit)', `<select class="input" name="vendorId">${options(DB.vendors.filter(v => v.active !== false), '', { blank: '— bayar tunai —' })}</select>`)}${fdlBank('Rekening (tunai)')}`,
    f => [fdlCostOps({ date: f.date.value, batchId: f.batchId.value, kind: f.kind.value, desc: f.desc.value.trim(), amount: f.amount.value, vendorId: f.vendorId.value, bank: f.vendorId.value ? '' : f.bank.value }), 'Feedlot', 'Biaya dicatat', f.date.value]); })],
  ['[data-fdl-weigh]', (x, e, { W }) => W(() => { const B = DB.fdlBatches.filter(b => fdlAlive(b.id).length); if (!B.length) return toast('Belum ada sapi di kandang', 'err'); const L = B.flatMap(b => fdlAlive(b.id));
    fdlModal('Penimbangan', `${fdlDate()}${fdlBatchSel()}<div class="span3"><table class="table"><tr><th>Eartag</th><th>Bobot terakhir</th><th>Bobot sekarang (kg)</th></tr>${L.map(a => `<tr data-b="${a.batchId}"><td>${esc(a.tag)} <span class="muted small">${esc(byId('fdlBatches', a.batchId).code)}</span></td><td>${_nf.format(fdlLast(a).w)}</td><td><input class="input num" type="number" step="any" name="w_${a.id}"></td></tr>`).join('')}</table></div>`,
      f => [fdlWeighOps({ date: f.date.value, batchId: f.batchId.value, weights: Object.fromEntries(L.filter(a => a.batchId === f.batchId.value).map(a => [a.id, f['w_' + a.id].value])) }), 'Feedlot', 'Penimbangan dicatat']); })],
  ['[data-fdl-sell]', (x, e, { W }) => W(() => { const L = DB.fdlAnimals.filter(a => a.status === 'alive'); if (!L.length) return toast('Belum ada sapi di kandang', 'err');
    fdlModal('Jual sapi', `${fdlDate()}${fdlCust()}${fdlNum('Harga per kg bobot hidup *', 'price')}<div class="span3"><table class="table"><tr><th>Eartag</th><th>Nilai buku</th><th>Bobot jual (kg) — kosongkan bila tidak dijual</th></tr>${L.map(a => `<tr><td>${esc(a.tag)}</td><td>${money(fdlBook(a))}</td><td><input class="input num" type="number" step="any" name="s_${a.id}"></td></tr>`).join('')}</table></div>`,
      f => [fdlSellOps({ date: f.date.value, customerId: f.customerId.value, pricePerKg: f.price.value, items: L.filter(a => num(f['s_' + a.id].value) > 0).map(a => ({ animalId: a.id, weight: f['s_' + a.id].value })) }), 'Feedlot', 'Penjualan dicatat', f.date.value]); })],
  ['[data-fdl-dead]', (x, e, { W }) => W(() => { const a = byId('fdlAnimals', x.dataset.fdlDead); fdlModal(`Kematian sapi ${a.tag}`, `${fdlDate()}${field('Penyebab', '<input class="input" name="cause">')}<p class="small span3">Nilai buku ${money(fdlBook(a))} dibebankan sebagai kerugian kematian ternak.</p>`, f => [fdlDeathOps(a, { date: f.date.value, cause: f.cause.value.trim() }), 'Feedlot', 'Kematian dicatat', f.date.value]); })],
  ['[data-wlt-house]', (x, e, { W }) => W(() => fdlModal('Gedung walet', `${fdlDate()}${field('Nama gedung *', '<input class="input" name="name">')}${fdlNum('Nilai pembangunan *', 'cost')}${fdlNum('Umur ekonomis (tahun) *', 'life', 20)}${fdlBank()}`, f => [wltHouseOps({ date: f.date.value, name: f.name.value.trim(), cost: f.cost.value, life: f.life.value, bank: f.bank.value }), 'Walet', 'Gedung dicatat', f.date.value]))],
  ['[data-wlt-cost]', (x, e, { W }) => W(() => { if (!DB.wltHouses.length) return toast('Tambahkan gedung walet terlebih dahulu', 'err'); fdlModal('Biaya gedung walet', `${fdlDate()}${field('Gedung *', `<select class="input" name="houseId">${options(DB.wltHouses, '', { label: h => h.name })}</select>`)}${field('Jenis *', `<select class="input" name="kind">${Object.entries(WLT_COST).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${fdlNum('Nilai *', 'amount')}${fdlBank()}`,
    f => [wltCostOps({ date: f.date.value, houseId: f.houseId.value, kind: f.kind.value, amount: f.amount.value, bank: f.bank.value }), 'Walet', 'Biaya dicatat', f.date.value]); })],
  ['[data-wlt-dep]', (x, e, { W }) => W(() => fdlModal('Penyusutan gedung walet', field('Bulan', `<input class="input" type="month" name="month" value="${todayISO().slice(0, 7)}">`), f => [wltDepOps(f.month.value), 'Walet', 'Penyusutan dicatat', monthEnd(f.month.value + '-01')]))],
  ['[data-wlt-harvest]', (x, e, { W }) => W(() => { if (!DB.wltHouses.length) return toast('Tambahkan gedung walet terlebih dahulu', 'err'); fdlModal('Panen sarang walet', `${fdlDate()}${field('Gedung *', `<select class="input" name="houseId">${options(DB.wltHouses, '', { label: h => `${h.name} — biaya tertampung ${money(wltPool(h.id))}` })}</select>`)}${fdlNum('Berat kotor (gram) *', 'grams')}`,
    f => [wltHarvestOps({ date: f.date.value, houseId: f.houseId.value, grams: f.grams.value }), 'Walet', 'Panen dicatat', f.date.value]); })],
  ['[data-wlt-grade]', (x, e, { W }) => W(() => { const h = byId('wltHarvests', x.dataset.wltGrade); fdlModal(`Pembersihan & grading ${h.number}`, `${fdlDate()}<p class="small span3">Berat kotor ${_nf.format(h.grams)} g, biaya ${money(h.cost)}.</p>${Object.entries(WLT_GRADE).map(([k, l]) => fdlNum(`${l} (gram)`, 'g_' + k)).join('')}${fdlNum('Upah pembersihan', 'labor', 0)}${fdlBank('Rekening upah')}`,
    f => [wltGradeOps({ date: f.date.value, harvestId: h.id, labor: f.labor.value, bank: f.bank.value, grades: Object.fromEntries(Object.keys(WLT_GRADE).map(k => [k, f['g_' + k].value])) }), 'Walet', 'Grading dicatat', f.date.value]); })],
  ['[data-wlt-sell]', (x, e, { W }) => W(() => { const c = wltCfg(); fdlModal('Jual sarang walet', `${fdlDate()}${fdlCust()}${field('Pasar *', '<select class="input" name="market"><option value="local">Lokal</option><option value="export">Ekspor</option></select>')}${field('Grade *', `<select class="input" name="grade">${Object.entries(WLT_GRADE).map(([k, l]) => `<option value="${k}">${l} — stok ${_nf.format(round2(sum(wltStock(k), x => x.left)))} g</option>`).join('')}</select>`)}${fdlNum('Berat (gram) *', 'grams')}${fdlNum('Harga per kg *', 'price', c.prices.mangkok)}`,
    f => [wltSellOps({ date: f.date.value, customerId: f.customerId.value, market: f.market.value, grade: f.grade.value, grams: f.grams.value, pricePerKg: f.price.value }), 'Walet', 'Penjualan dicatat', f.date.value]); })],
  ['[data-wlt-cfg]', (x, e, { A }) => A(() => { const c = wltCfg(); fdlModal('Harga acuan grade (per kg)', Object.entries(WLT_GRADE).map(([k, l]) => fdlNum(l, 'p_' + k, c.prices[k])).join(''), f => { saveCompany({ ...DB.company, walet: { prices: Object.fromEntries(Object.keys(WLT_GRADE).map(k => [k, num(f['p_' + k].value)])) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
);
