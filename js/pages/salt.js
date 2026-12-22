/* =========================================================
   Batch DO — Garam rakyat & pengeringan ikan asin/kerupuk
   1. Garam rakyat: petak tambak dengan status lahan (milik sendiri atau sewa bagi hasil); musim kemarau
      per petak menampung biaya geomembran, tenaga, dan lain-lain; panen per kualitas K1/K2/K3 selama
      musim; tutup musim membebankan bagi hasil pemilik lahan (% × nilai panen pada harga acuan) dan
      mengalokasikan biaya musim ke tiap kualitas menurut nilai jual relatif; persediaan per kualitas
      dengan HPP rata-rata, opname susut gudang, penjualan ke pabrik atau disimpan menunggu harga
   2. Ikan asin/kerupuk: bahan basah (ikan, adonan tapioka) dengan HPP rata-rata; batch jemur memakai
      bahan basah + garam/bumbu + upah jemur; selesai jemur mencatat berat kering & kadar air, rendemen
      dan susut air; kadar air di atas batas ditolak (jemur ulang atau dihapus sebagai produk ditolak)
   ========================================================= */
Object.assign(IND_MODS, {
  grm: ['Garam rakyat', 'Petak tambak per musim, biaya geomembran & tenaga, panen K1/K2/K3, bagi hasil pemilik lahan, susut gudang, jual ke pabrik atau simpan.', '#/salt-pond'],
  ikn: ['Ikan asin & kerupuk', 'Bahan basah ke produk kering per batch, rendemen & susut kadar air, biaya garam/bumbu & jemur, tolak di atas batas kadar air.', '#/fish-drying'],
});
Object.assign(IND_ACCTS, {
  grm: [['1-1314', 'Biaya Musim Garam dalam Proses', 'oca', 'grm_wip'], ['1-1315', 'Persediaan Garam', 'oca', 'grm_inv'], ['2-2227', 'Utang Bagi Hasil Pemilik Lahan', 'ocl', 'grm_share'], ['4-4177', 'Penjualan Garam', 'income', 'grm_sale'], ['5-5106', 'HPP Garam', 'cogs', 'grm_cogs'], ['6-6088', 'Susut Gudang Garam', 'expense', 'grm_shrink']],
  ikn: [['1-1316', 'Persediaan Bahan Basah', 'oca', 'ikn_raw'], ['1-1317', 'Produk dalam Penjemuran', 'oca', 'ikn_wip'], ['1-1318', 'Persediaan Ikan Asin & Kerupuk', 'oca', 'ikn_fg'], ['4-4178', 'Penjualan Ikan Asin & Kerupuk', 'income', 'ikn_sale'], ['5-5107', 'HPP Ikan Asin & Kerupuk', 'cogs', 'ikn_cogs'], ['6-6089', 'Produk Jemur Ditolak', 'expense', 'ikn_reject']],
});
const grmA = k => sysAcct(k)?.id || '';
const grmJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });

/* ---------- Garam rakyat ---------- */
const GRM_DEF = { grades: { k1: ['K1', 1200], k2: ['K2', 900], k3: ['K3', 600] } };
const GRM_COST = { geo: 'Geomembran', labor: 'Tenaga', other: 'Lain-lain' };
const grmCfg = () => { const c = DB.company.grm || {}; return { ...GRM_DEF, ...c, grades: { ...GRM_DEF.grades, ...(c.grades || {}) } }; };
function grmPondOps({ name, area, tenure, owner, sharePct }) {
  const n = (name || '').trim(), a = round2(num(area)), p = tenure === 'share' ? round2(num(sharePct)) : 0; if (!n) throw new Error('Isi nama petak'); if (DB.grmPonds.some(x => x.name.toLowerCase() === n.toLowerCase())) throw new Error(`Petak ${n} sudah ada`); if (!(a > 0)) throw new Error('Isi luas petak');
  if (tenure === 'share' && !(p > 0 && p < 100)) throw new Error('Bagi hasil 1–99%'); if (tenure === 'share' && !(owner || '').trim()) throw new Error('Isi nama pemilik lahan');
  return [{ coll: 'grmPonds', data: { id: uid(), name: n, area: a, tenure: tenure === 'share' ? 'share' : 'own', owner: tenure === 'share' ? owner.trim() : '', sharePct: p } }];
}
function grmSeasonOps({ pondId, start }) {
  const P = DB.grmPonds.find(p => p.id === pondId); if (!P) throw new Error('Pilih petak'); if (!start) throw new Error('Isi tanggal mulai'); if (DB.grmSeasons.some(s => s.pondId === pondId && s.status === 'open')) throw new Error(`Petak ${P.name} masih punya musim berjalan`);
  const last = DB.grmSeasons.filter(s => s.pondId === pondId).map(s => s.closed).sort().pop(); if (last && start <= last) throw new Error(`Musim sebelumnya ditutup ${fmtDate(last)}`);
  return [{ coll: 'grmSeasons', data: { id: uid(), number: `MSM-${String(DB.grmSeasons.length + 1).padStart(3, '0')}`, pondId, start, status: 'open' } }];
}
const grmOpen = (s, date) => { if (!s || s.status !== 'open') throw new Error('Musim sudah ditutup'); if (date < s.start) throw new Error(`Musim ${s.number} mulai ${fmtDate(s.start)}`); };
function grmCostOps(s, { date, kind, amount, memo, bank }, alloc = numberAllocator()) {
  const a = round2(num(amount)); grmOpen(s, date); if (!GRM_COST[kind]) throw new Error('Pilih jenis biaya'); if (!(a > 0)) throw new Error('Isi jumlah'); if (!bank) throw new Error('Pilih akun kas');
  const P = DB.grmPonds.find(p => p.id === s.pondId), x = { id: uid(), seasonId: s.id, date, kind, amount: a, memo: memo || '' };
  return [{ coll: 'journals', data: grmJ(date, `${GRM_COST[kind]} ${s.number} ${P?.name || ''}${memo ? ' — ' + memo : ''}`, [{ acct: grmA('grm_wip'), debit: a }, { acct: bank, credit: a }], { grmCostId: x.id }, alloc) }, { coll: 'grmCosts', data: x }];
}
function grmHarvestOps(s, { date, k1, k2, k3 }) {
  grmOpen(s, date); const Q = { k1: round2(num(k1)), k2: round2(num(k2)), k3: round2(num(k3)) }; if (Object.values(Q).some(q => q < 0)) throw new Error('Panen tidak boleh negatif'); if (!(Q.k1 + Q.k2 + Q.k3 > 0)) throw new Error('Isi kg panen');
  return [{ coll: 'grmHarvests', data: { id: uid(), seasonId: s.id, date, ...Q } }];
}
const grmSeasonSum = s => { const H = DB.grmHarvests.filter(h => h.seasonId === s.id); return { k1: round2(sum(H, h => h.k1)), k2: round2(sum(H, h => h.k2)), k3: round2(sum(H, h => h.k3)), cost: round2(sum(DB.grmCosts.filter(c => c.seasonId === s.id), c => c.amount)) }; };
function grmCloseOps(s, { date }, alloc = numberAllocator(), cfg = grmCfg()) {
  if (s.status !== 'open') throw new Error(`${s.number} sudah ditutup`); const H = DB.grmHarvests.filter(h => h.seasonId === s.id), C = DB.grmCosts.filter(c => c.seasonId === s.id);
  const lastD = [...H, ...C].map(x => x.date).sort().pop(); if (lastD && date < lastD) throw new Error(`Ada transaksi musim tanggal ${fmtDate(lastD)}`); if (date < s.start) throw new Error(`Musim mulai ${fmtDate(s.start)}`);
  const S = grmSeasonSum(s), G = Object.keys(cfg.grades).filter(g => S[g] > 0); if (!G.length) throw new Error(`Belum ada panen pada ${s.number}`);
  const P = DB.grmPonds.find(p => p.id === s.pondId), V = Object.fromEntries(G.map(g => [g, round2(S[g] * num(cfg.grades[g][1]))])), tv = round2(sum(G, g => V[g])), share = P?.tenure === 'share' ? round2(Math.round(tv * P.sharePct / 100)) : 0, total = round2(S.cost + share);
  let left = total; const A = {}; G.forEach((g, i) => { A[g] = i === G.length - 1 ? round2(left) : round2(tv ? total * V[g] / tv : total * S[g] / sum(G, x => S[x])); left = round2(left - A[g]); });
  const ops = []; if (share) ops.push({ coll: 'journals', data: grmJ(date, `Bagi hasil ${P.sharePct}% ${P.owner} — ${s.number} ${P.name}`, [{ acct: grmA('grm_wip'), debit: share }, { acct: grmA('grm_share'), credit: share }], { grmSeasonId: s.id }, alloc) });
  if (total) ops.push({ coll: 'journals', data: grmJ(date, `Tutup musim ${s.number} ${P?.name || ''}: ${G.map(g => `${cfg.grades[g][0]} ${_nf.format(S[g])} kg`).join(', ')}`, [{ acct: grmA('grm_inv'), debit: total }, { acct: grmA('grm_wip'), credit: total }], { grmSeasonId: s.id }, alloc) });
  G.forEach(g => ops.push({ coll: 'grmMoves', data: { id: uid(), date, grade: g, kind: 'in', qty: S[g], value: A[g], seasonId: s.id } }));
  return [...ops, { coll: 'grmSeasons', data: { ...s, status: 'closed', closed: date, kg: round2(S.k1 + S.k2 + S.k3), cost: S.cost, share, sharePaid: 0, total, alloc: A } }];
}
function grmPayShareOps(s, { date, bank }, alloc = numberAllocator()) {
  const P = DB.grmPonds.find(p => p.id === s.pondId), due = round2(num(s.share) - num(s.sharePaid)); if (s.status !== 'closed' || !(due > 0)) throw new Error(`Tidak ada bagi hasil terutang pada ${s.number}`); if (date < s.closed) throw new Error(`Musim ditutup ${fmtDate(s.closed)}`); if (!bank) throw new Error('Pilih akun kas');
  return [{ coll: 'journals', data: grmJ(date, `Bayar bagi hasil ${P?.owner || ''} — ${s.number}`, [{ acct: grmA('grm_share'), debit: due }, { acct: bank, credit: due }], { grmSeasonId: s.id }, alloc) }, { coll: 'grmSeasons', data: { ...s, sharePaid: round2(num(s.sharePaid) + due), sharePaidOn: date } }];
}
const grmE = g => DB.grmMoves.filter(m => m.grade === g).map(m => ({ date: m.date, t: m.qty > 0 ? 0 : 1, q: m.qty, v: m.value }));
const grmStock = (g, upto = '9999-12-31') => udgAvg(grmE(g).filter(e => e.date <= upto));
function grmShrinkOps({ date, grade, actual }, alloc = numberAllocator(), cfg = grmCfg()) {
  const G = cfg.grades[grade], a = round2(num(actual)); if (!G) throw new Error('Pilih kualitas'); if (actual === '' || actual == null || a < 0) throw new Error('Isi stok fisik');
  if (DB.grmMoves.some(m => m.grade === grade && m.date > date)) throw new Error(`Ada mutasi ${G[0]} setelah ${fmtDate(date)}`); const S = grmStock(grade, date), q = round2(S.qty - a);
  if (!(q > 0)) throw new Error(`Stok fisik harus di bawah buku ${_nf.format(S.qty)} kg`); const v = round2(a <= 0.004 ? S.value : q * S.avg), m = { id: uid(), date, grade, kind: 'shrink', qty: -q, value: -v };
  return [{ coll: 'journals', data: grmJ(date, `Susut gudang garam ${G[0]} ${_nf.format(q)} kg (${_nf.format(round2(q / S.qty * 100))}%)`, [{ acct: grmA('grm_shrink'), debit: v }, { acct: grmA('grm_inv'), credit: v }], { grmMoveId: m.id }, alloc) }, { coll: 'grmMoves', data: m }];
}
function grmSellOps({ date, customerId, grade, qty, price }, alloc = numberAllocator(), cfg = grmCfg()) {
  const G = cfg.grades[grade], q = round2(num(qty)), p = round2(num(price)); if (!G) throw new Error('Pilih kualitas'); if (!customerId) throw new Error('Pilih pembeli'); if (!(q > 0) || !(p > 0)) throw new Error('Isi kg dan harga');
  const av = atsMinQty(grmE(grade), date); if (q > av + 0.004) throw new Error(`Stok garam ${G[0]} hanya ${_nf.format(av)} kg`); const S = grmStock(grade, date), cost = round2(q >= S.qty - 0.004 ? S.value : q * S.avg);
  const inv = ind3Inv(customerId, date, [{ itemId: '', desc: `Garam ${G[0]} ${_nf.format(q)} kg`, qty: q, rate: p, taxable: false, incAcct: grmA('grm_sale') }], { taxRate: 0 }, alloc), m = { id: uid(), date, grade, kind: 'sale', qty: -q, value: -cost, customerId, price: p, invoiceId: inv.id };
  return [{ coll: 'invoices', data: inv }, { coll: 'journals', data: grmJ(date, `HPP garam ${G[0]} ${_nf.format(q)} kg`, [{ acct: grmA('grm_cogs'), debit: cost }, { acct: grmA('grm_inv'), credit: cost }], { grmMoveId: m.id }, alloc) }, { coll: 'grmMoves', data: m }];
}

/* ---------- Ikan asin & kerupuk ---------- */
const IKN_DEF = { raws: { ikan: ['Ikan basah', 'kg'], adonan: ['Adonan tapioka', 'kg'] }, products: { asin: ['Ikan asin', 'ikan', 40], kerupuk: ['Kerupuk mentah', 'adonan', 12] } };
const iknCfg = () => { const c = DB.company.ikn || {}; return { ...IKN_DEF, ...c, raws: IKN_DEF.raws, products: { ...IKN_DEF.products, ...(c.products || {}) } }; };
const iknRawE = k => DB.iknRaws.filter(m => m.kind === k).map(m => ({ date: m.date, t: m.qty > 0 ? 0 : 1, q: m.qty, v: m.value }));
const iknRaw = (k, upto = '9999-12-31') => udgAvg(iknRawE(k).filter(e => e.date <= upto));
function iknBuyOps({ date, kind, qty, amount, bank }, alloc = numberAllocator()) {
  const R = IKN_DEF.raws[kind], q = round2(num(qty)), a = round2(num(amount)); if (!R) throw new Error('Pilih bahan'); if (!(q > 0) || !(a > 0)) throw new Error('Isi kg dan nilai pembelian'); if (!bank) throw new Error('Pilih akun kas');
  const m = { id: uid(), date, kind, qty: q, value: a };
  return [{ coll: 'journals', data: grmJ(date, `Beli ${R[0]} ${_nf.format(q)} kg`, [{ acct: grmA('ikn_raw'), debit: a }, { acct: bank, credit: a }], { iknRawId: m.id }, alloc) }, { coll: 'iknRaws', data: m }];
}
function iknStartOps({ date, product, wet, salt, labor, bank }, alloc = numberAllocator(), cfg = iknCfg()) {
  const P = cfg.products[product], w = round2(num(wet)), sa = round2(num(salt)), l = round2(num(labor)); if (!P) throw new Error('Pilih produk'); if (!(w > 0)) throw new Error('Isi berat bahan basah'); if (sa < 0 || l < 0) throw new Error('Biaya tidak boleh negatif'); if ((sa || l) && !bank) throw new Error('Pilih akun kas');
  const R = IKN_DEF.raws[P[1]], av = atsMinQty(iknRawE(P[1]), date); if (w > av + 0.004) throw new Error(`Stok ${R[0]} hanya ${_nf.format(av)} kg`); const S = iknRaw(P[1], date), mat = round2(w >= S.qty - 0.004 ? S.value : w * S.avg), id = uid(), cost = round2(mat + sa + l);
  const b = { id, number: `JMR-${String(DB.iknBatches.length + 1).padStart(4, '0')}`, date, product, wet: w, mat, salt: sa, labor: l, cost, status: 'drying' };
  return [{ coll: 'journals', data: grmJ(date, `Jemur ${b.number}: ${P[0]} dari ${_nf.format(w)} kg ${R[0].toLowerCase()}`, [{ acct: grmA('ikn_wip'), debit: cost }, { acct: grmA('ikn_raw'), credit: mat }, { acct: bank, credit: round2(sa + l) }], { iknBatchId: id }, alloc) }, { coll: 'iknRaws', data: { id: uid(), date, kind: P[1], qty: -w, value: -mat, batchId: id } }, { coll: 'iknBatches', data: b }];
}
function iknFinishOps(b, { date, dry, moisture }, alloc = numberAllocator(), cfg = iknCfg()) {
  const P = cfg.products[b.product], d = round2(num(dry)), mo = round2(num(moisture)); if (b.status !== 'drying') throw new Error(`${b.number} sudah selesai`); if (date < b.date) throw new Error(`Batch mulai ${fmtDate(b.date)}`);
  if (!(d > 0) || d >= b.wet) throw new Error(`Berat kering harus di atas 0 dan di bawah ${_nf.format(b.wet)} kg`); if (moisture === '' || moisture == null || !(mo >= 0 && mo < 100)) throw new Error('Isi kadar air 0–99%');
  if (mo > num(P[2])) throw new Error(`Kadar air ${_nf.format(mo)}% di atas batas ${_nf.format(P[2])}%: jemur ulang atau tolak batch`);
  const x = { ...b, status: 'done', done: date, dry: d, moisture: mo, yield: round2(d / b.wet * 100), loss: round2(b.wet - d), unitCost: round2(b.cost / d) };
  return [{ coll: 'journals', data: grmJ(date, `Selesai jemur ${b.number}: ${_nf.format(d)} kg ${P[0]} (rendemen ${_nf.format(x.yield)}%, kadar air ${_nf.format(mo)}%)`, [{ acct: grmA('ikn_fg'), debit: b.cost }, { acct: grmA('ikn_wip'), credit: b.cost }], { iknBatchId: b.id }, alloc) }, { coll: 'iknBatches', data: x }];
}
function iknRejectOps(b, { date, moisture, reason }, alloc = numberAllocator()) {
  const mo = round2(num(moisture)); if (b.status !== 'drying') throw new Error(`${b.number} sudah selesai`); if (date < b.date) throw new Error(`Batch mulai ${fmtDate(b.date)}`); if (!(reason || '').trim()) throw new Error('Isi alasan penolakan');
  return [{ coll: 'journals', data: grmJ(date, `Tolak ${b.number}: ${reason.trim()}${mo ? ` (kadar air ${_nf.format(mo)}%)` : ''}`, [{ acct: grmA('ikn_reject'), debit: b.cost }, { acct: grmA('ikn_wip'), credit: b.cost }], { iknBatchId: b.id }, alloc) }, { coll: 'iknBatches', data: { ...b, status: 'rejected', done: date, moisture: mo, reason: reason.trim() } }];
}
const iknFgE = product => [...DB.iknBatches.filter(b => b.product === product && b.status === 'done').map(b => ({ date: b.done, t: 0, q: b.dry, v: b.cost })), ...DB.iknOuts.filter(o => o.product === product).map(o => ({ date: o.date, t: 1, q: -o.qty, v: -o.cost }))];
const iknFg = (product, upto = '9999-12-31') => udgAvg(iknFgE(product).filter(e => e.date <= upto));
function iknSellOps({ date, customerId, product, qty, price }, alloc = numberAllocator(), cfg = iknCfg()) {
  const P = cfg.products[product], q = round2(num(qty)), p = round2(num(price)); if (!P) throw new Error('Pilih produk'); if (!customerId) throw new Error('Pilih pembeli'); if (!(q > 0) || !(p > 0)) throw new Error('Isi kg dan harga');
  const av = atsMinQty(iknFgE(product), date); if (q > av + 0.004) throw new Error(`Stok ${P[0]} hanya ${_nf.format(av)} kg`); const S = iknFg(product, date), cost = round2(q >= S.qty - 0.004 ? S.value : q * S.avg);
  const inv = ind3Inv(customerId, date, [{ itemId: '', desc: `${P[0]} ${_nf.format(q)} kg`, qty: q, rate: p, taxable: false, incAcct: grmA('ikn_sale') }], { taxRate: 0 }, alloc), o = { id: uid(), date, product, qty: q, cost, customerId, invoiceId: inv.id };
  return [{ coll: 'invoices', data: inv }, { coll: 'journals', data: grmJ(date, `HPP ${P[0]} ${_nf.format(q)} kg`, [{ acct: grmA('ikn_cogs'), debit: cost }, { acct: grmA('ikn_fg'), credit: cost }], { iknOutId: o.id }, alloc) }, { coll: 'iknOuts', data: o }];
}

/* ---------- Halaman ---------- */
function pageSaltPond() {
  const head = pageHead('Garam Rakyat', '', 'Petak tambak garam per musim kemarau, biaya geomembran dan tenaga, panen per kualitas K1/K2/K3, bagi hasil pemilik lahan sewa, susut gudang, serta penjualan ke pabrik atau disimpan menunggu harga.') + indTabs('#/salt-pond');
  if (!indOn('grm')) return head + indGate('grm');
  const w = can('write'), c = grmCfg(), S = DB.grmSeasons.slice().reverse(), pn = id => DB.grmPonds.find(p => p.id === id);
  const stockVal = round2(sum(Object.keys(c.grades), g => grmStock(g).value)), mkt = round2(sum(Object.entries(c.grades), ([g, [, p]]) => grmStock(g).qty * num(p)));
  return head + `<div class="filters">${w ? `<button class="btn primary" data-grm-season>${icon('plus', 16)} Musim baru</button><button class="btn" data-grm-pond>Petak</button><button class="btn" data-grm-sell>Jual</button><button class="btn" data-grm-shrink>Opname susut</button>` : ''}${can('admin') ? `<button class="btn" data-grm-cfg>${icon('gear', 16)} Harga acuan</button>` : ''}</div>` +
    `<div class="kpis row">${Object.entries(c.grades).map(([g, [n, p]]) => { const X = grmStock(g); return `<div class="kpi"><span>Stok garam ${esc(n)}</span><b>${_nf.format(X.qty)} kg</b><small>HPP ${money(X.avg)}/kg · acuan ${money(p)}</small></div>`; }).join('')}<div class="kpi"><span>Nilai simpan vs acuan</span><b>${money(round2(mkt - stockVal))}</b><small>buku ${money(stockVal)} · pasar ${money(mkt)}</small></div><div class="kpi"><span>Utang bagi hasil</span><b>${money(acctBalance(grmA('grm_share')))}</b><small>${DB.grmPonds.filter(p => p.tenure === 'share').length} petak sewa</small></div></div>` +
    (DB.grmPonds.length ? '<h3>Petak</h3>' + dataTable([{ h: 'Petak', f: p => `<b>${esc(p.name)}</b><div class="muted small">${_nf.format(p.area)} m²</div>` }, { h: 'Lahan', f: p => p.tenure === 'share' ? `Bagi hasil ${_nf.format(p.sharePct)}%<div class="muted small">${esc(p.owner)}</div>` : 'Milik sendiri' }, { h: 'Musim berjalan', f: p => { const s = DB.grmSeasons.find(x => x.pondId === p.id && x.status === 'open'); return s ? `<span class="pill st-open">${esc(s.number)} sejak ${fmtDate(s.start)}</span>` : '<span class="muted">—</span>'; } }], DB.grmPonds) : '<p class="muted">Belum ada petak.</p>') +
    (S.length ? '<h3>Musim</h3>' + dataTable([{ h: 'Musim', f: s => `<b>${esc(s.number)}</b> ${esc(pn(s.pondId)?.name || '')}<div class="muted small">${fmtDate(s.start)}${s.closed ? ' – ' + fmtDate(s.closed) : ''}</div>` }, { h: 'Panen', cls: 'num', f: s => { const X = grmSeasonSum(s); return `${_nf.format(round2(X.k1 + X.k2 + X.k3))} kg<div class="muted small">${Object.entries(c.grades).map(([g, [n]]) => `${n} ${_nf.format(X[g])}`).join(' · ')}</div>`; } }, { h: 'Biaya', cls: 'num', f: s => { const X = grmSeasonSum(s); return `${money(X.cost)}${s.share ? `<div class="muted small">bagi hasil ${money(s.share)}${s.sharePaid >= s.share ? ' · lunas' : ''}</div>` : ''}`; } }, { h: 'Status', f: s => s.status === 'open' ? '<span class="pill st-open">berjalan</span>' : `<span class="pill st-paid">ditutup</span>${s.kg ? `<div class="muted small">${money(round2(s.total / s.kg))}/kg</div>` : ''}` },
      { h: '', cls: 'right', f: s => !w ? '' : s.status === 'open' ? `<button class="btn sm" data-grm-cost="${s.id}">Biaya</button> <button class="btn sm" data-grm-harv="${s.id}">Panen</button> <button class="btn sm" data-grm-close="${s.id}">Tutup musim</button>` : num(s.share) > num(s.sharePaid) ? `<button class="btn sm" data-grm-pay="${s.id}">Bayar bagi hasil</button>` : '' }], S) : '') +
    `<p class="muted small">Biaya musim ditampung sampai musim ditutup. Saat tutup musim, bagi hasil pemilik lahan sewa = % × nilai panen pada harga acuan, lalu seluruh biaya (termasuk bagi hasil) dialokasikan ke ${Object.values(c.grades).map(g => g[0]).join('/')} menurut nilai jual relatif. Garam boleh disimpan menunggu harga; selisih harga acuan terhadap nilai buku hanya informasi. Opname mencatat susut gudang dengan HPP rata-rata.</p>`;
}
function pageFishDrying() {
  const head = pageHead('Ikan Asin & Kerupuk', '', 'Bahan basah diproses menjadi produk kering per batch: susut kadar air, rendemen, biaya garam/bumbu dan penjemuran, serta penolakan produk yang kadar airnya di atas batas.') + indTabs('#/fish-drying');
  if (!indOn('ikn')) return head + indGate('ikn');
  const w = can('write'), c = iknCfg(), B = DB.iknBatches.slice().reverse(), D = B.filter(b => b.status === 'done');
  return head + `<div class="filters">${w ? `<button class="btn primary" data-ikn-start>${icon('plus', 16)} Batch jemur</button><button class="btn" data-ikn-buy>Beli bahan basah</button><button class="btn" data-ikn-sell>Jual</button>` : ''}${can('admin') ? `<button class="btn" data-ikn-cfg>${icon('gear', 16)} Batas kadar air</button>` : ''}</div>` +
    `<div class="kpis row">${Object.entries(c.raws).map(([k, [n]]) => { const X = iknRaw(k); return `<div class="kpi"><span>${esc(n)}</span><b>${_nf.format(X.qty)} kg</b><small>${money(X.value)}</small></div>`; }).join('')}${Object.entries(c.products).map(([k, [n]]) => { const X = iknFg(k), Dk = D.filter(b => b.product === k); return `<div class="kpi"><span>${esc(n)}</span><b>${_nf.format(X.qty)} kg</b><small>${money(X.avg)}/kg · rendemen ${Dk.length ? _nf.format(round2(sum(Dk, b => b.dry) / sum(Dk, b => b.wet) * 100)) + '%' : '—'}</small></div>`; }).join('')}</div>` +
    (B.length ? dataTable([{ h: 'Batch', f: b => `<b>${esc(b.number)}</b> ${esc(c.products[b.product]?.[0] || b.product)}<div class="muted small">${fmtDate(b.date)}${b.done ? ' – ' + fmtDate(b.done) : ''}</div>` }, { h: 'Basah → kering', cls: 'num', f: b => `${_nf.format(b.wet)} kg${b.status === 'done' ? ` → ${_nf.format(b.dry)} kg<div class="muted small">rendemen ${_nf.format(b.yield)}% · susut ${_nf.format(b.loss)} kg</div>` : ''}` }, { h: 'Kadar air', cls: 'num', f: b => b.status === 'drying' ? '—' : `${_nf.format(b.moisture)}%` }, { h: 'Biaya', cls: 'num', f: b => `${money(b.cost)}<div class="muted small">bahan ${money(b.mat)} · garam/bumbu ${money(b.salt)} · jemur ${money(b.labor)}</div>${b.unitCost ? `<div class="muted small">${money(b.unitCost)}/kg</div>` : ''}` },
      { h: 'Status', f: b => b.status === 'drying' ? '<span class="pill st-open">dijemur</span>' : b.status === 'done' ? '<span class="pill st-paid">selesai</span>' : `<span class="pill st-overdue">ditolak</span><div class="muted small">${esc(b.reason)}</div>` }, { h: '', cls: 'right', f: b => w && b.status === 'drying' ? `<button class="btn sm" data-ikn-fin="${b.id}">Selesai</button> <button class="btn sm" data-ikn-rej="${b.id}">Tolak</button>` : '' }], B) : '<p class="muted">Belum ada batch.</p>') +
    `<p class="muted small">Biaya batch = bahan basah (HPP rata-rata) + garam/bumbu + upah jemur. Rendemen = berat kering ÷ berat basah. Batas kadar air: ${Object.values(c.products).map(([n, , m]) => `${n} ${m}%`).join(', ')}; batch di atas batas tidak bisa diselesaikan, jadi jemur ulang lalu selesaikan, atau tolak dan bebankan sebagai produk ditolak.</p>`;
}
const grmModal = (title, body, run) => { const m = openModal({ title, body: `<form data-grmf class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-grmf]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const grmDate = (name = 'date', label = 'Tanggal', v = todayISO()) => field(label, `<input class="input" type="date" name="${name}" value="${v}">`);
const grmNum = (label, name, val = '') => field(label, `<input class="input num" type="number" step="any" name="${name}" value="${val}">`);
const grmBank = () => { const B = DB.accounts.filter(a => a.type === 'bank' && a.active !== false); return field('Akun kas', `<select class="input" name="bank">${options(B, B[0]?.id, { label: acctLabel })}</select>`); };
const grmCust = (label = 'Pembeli *') => field(label, `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih' })}</select>`);
const grmSel = (label, name, O) => field(label, `<select class="input" name="${name}">${Object.entries(O).map(([k, v]) => `<option value="${k}">${esc(Array.isArray(v) ? v[0] : v)}</option>`).join('')}</select>`);
CLICK_EXT.push(
  ['[data-grm-pond]', (x, e, { W }) => W(() => grmModal('Petak tambak garam', `${field('Nama petak *', '<input class="input" name="name">')}${grmNum('Luas (m²) *', 'area')}${field('Status lahan', '<select class="input" name="tenure"><option value="own">Milik sendiri</option><option value="share">Sewa bagi hasil</option></select>')}${field('Pemilik lahan', '<input class="input" name="owner">')}${grmNum('Bagi hasil pemilik (%)', 'sharePct', 0)}`, f => [grmPondOps({ name: f.name.value, area: f.area.value, tenure: f.tenure.value, owner: f.owner.value, sharePct: f.sharePct.value }), 'Garam rakyat', 'Petak disimpan']))],
  ['[data-grm-season]', (x, e, { W }) => W(() => { const P = DB.grmPonds.filter(p => !DB.grmSeasons.some(s => s.pondId === p.id && s.status === 'open')); if (!P.length) return toast(DB.grmPonds.length ? 'Semua petak sedang dalam musim' : 'Tambah petak dulu', 'err'); grmModal('Musim baru', `${field('Petak *', `<select class="input" name="pondId">${P.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select>`)}${grmDate('start', 'Mulai')}`, f => [grmSeasonOps({ pondId: f.pondId.value, start: f.start.value }), 'Garam rakyat', 'Musim dibuka']); })],
  ['[data-grm-cost]', (x, e, { W }) => W(() => { const s = byId('grmSeasons', x.dataset.grmCost); grmModal(`Biaya ${s.number}`, `${grmDate()}${grmSel('Jenis *', 'kind', GRM_COST)}${grmNum('Jumlah *', 'amount')}${field('Keterangan', '<input class="input" name="memo">')}${grmBank()}`, f => [grmCostOps(s, { date: f.date.value, kind: f.kind.value, amount: f.amount.value, memo: f.memo.value.trim(), bank: f.bank.value }), 'Garam rakyat', 'Biaya dicatat', f.date.value]); })],
  ['[data-grm-harv]', (x, e, { W }) => W(() => { const s = byId('grmSeasons', x.dataset.grmHarv), c = grmCfg(); grmModal(`Panen ${s.number}`, `${grmDate()}${Object.entries(c.grades).map(([g, [n]]) => grmNum(`${n} (kg)`, g, 0)).join('')}`, f => [grmHarvestOps(s, { date: f.date.value, k1: f.k1.value, k2: f.k2.value, k3: f.k3.value }), 'Garam rakyat', 'Panen dicatat']); })],
  ['[data-grm-close]', (x, e, { W }) => W(() => { const s = byId('grmSeasons', x.dataset.grmClose), X = grmSeasonSum(s); grmModal(`Tutup musim ${s.number}`, `${grmDate()}<p class="muted small">Panen ${_nf.format(round2(X.k1 + X.k2 + X.k3))} kg · biaya ${money(X.cost)}</p>`, f => [grmCloseOps(s, { date: f.date.value }), 'Garam rakyat', 'Musim ditutup', f.date.value]); })],
  ['[data-grm-pay]', (x, e, { W }) => W(() => { const s = byId('grmSeasons', x.dataset.grmPay); grmModal(`Bayar bagi hasil ${s.number}`, `${grmDate()}${grmBank()}<p class="muted small">Terutang ${money(round2(s.share - num(s.sharePaid)))}</p>`, f => [grmPayShareOps(s, { date: f.date.value, bank: f.bank.value }), 'Garam rakyat', 'Bagi hasil dibayar', f.date.value]); })],
  ['[data-grm-sell]', (x, e, { W }) => W(() => grmModal('Jual garam', `${grmDate()}${grmCust()}${grmSel('Kualitas *', 'grade', grmCfg().grades)}${grmNum('Kg *', 'qty')}${grmNum('Harga per kg *', 'price')}`, f => [grmSellOps({ date: f.date.value, customerId: f.customerId.value, grade: f.grade.value, qty: f.qty.value, price: f.price.value }), 'Garam rakyat', 'Penjualan dicatat', f.date.value]))],
  ['[data-grm-shrink]', (x, e, { W }) => W(() => grmModal('Opname susut gudang', `${grmDate()}${grmSel('Kualitas *', 'grade', grmCfg().grades)}${grmNum('Stok fisik (kg) *', 'actual')}`, f => [grmShrinkOps({ date: f.date.value, grade: f.grade.value, actual: f.actual.value }), 'Garam rakyat', 'Susut dicatat', f.date.value]))],
  ['[data-grm-cfg]', (x, e, { A }) => A(() => { const c = grmCfg(); grmModal('Harga acuan garam', Object.entries(c.grades).map(([g, [n, p]]) => grmNum(`${n}: harga acuan/kg`, 'p_' + g, p)).join(''), f => { saveCompany({ ...DB.company, grm: { grades: Object.fromEntries(Object.entries(c.grades).map(([g, [n]]) => [g, [n, num(f['p_' + g].value)]])) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
  ['[data-ikn-buy]', (x, e, { W }) => W(() => grmModal('Beli bahan basah', `${grmDate()}${grmSel('Bahan *', 'kind', IKN_DEF.raws)}${grmNum('Kg *', 'qty')}${grmNum('Nilai *', 'amount')}${grmBank()}`, f => [iknBuyOps({ date: f.date.value, kind: f.kind.value, qty: f.qty.value, amount: f.amount.value, bank: f.bank.value }), 'Ikan asin & kerupuk', 'Pembelian dicatat', f.date.value]))],
  ['[data-ikn-start]', (x, e, { W }) => W(() => grmModal('Batch jemur', `${grmDate()}${grmSel('Produk *', 'product', iknCfg().products)}${grmNum('Bahan basah (kg) *', 'wet')}${grmNum('Garam & bumbu', 'salt', 0)}${grmNum('Upah jemur', 'labor', 0)}${grmBank()}`, f => [iknStartOps({ date: f.date.value, product: f.product.value, wet: f.wet.value, salt: f.salt.value, labor: f.labor.value, bank: f.bank.value }), 'Ikan asin & kerupuk', 'Batch dimulai', f.date.value]))],
  ['[data-ikn-fin]', (x, e, { W }) => W(() => { const b = byId('iknBatches', x.dataset.iknFin); grmModal(`Selesai ${b.number}`, `${grmDate()}${grmNum('Berat kering (kg) *', 'dry')}${grmNum('Kadar air (%) *', 'moisture')}<p class="muted small">Bahan basah ${_nf.format(b.wet)} kg · batas kadar air ${_nf.format(iknCfg().products[b.product]?.[2])}%</p>`, f => [iknFinishOps(b, { date: f.date.value, dry: f.dry.value, moisture: f.moisture.value }), 'Ikan asin & kerupuk', 'Batch selesai', f.date.value]); })],
  ['[data-ikn-rej]', (x, e, { W }) => W(() => { const b = byId('iknBatches', x.dataset.iknRej); grmModal(`Tolak ${b.number}`, `${grmDate()}${grmNum('Kadar air (%)', 'moisture', 0)}${field('Alasan *', '<input class="input" name="reason" placeholder="mis. kadar air tinggi & berjamur">')}`, f => [iknRejectOps(b, { date: f.date.value, moisture: f.moisture.value, reason: f.reason.value }), 'Ikan asin & kerupuk', 'Batch ditolak', f.date.value]); })],
  ['[data-ikn-sell]', (x, e, { W }) => W(() => grmModal('Jual ikan asin / kerupuk', `${grmDate()}${grmCust()}${grmSel('Produk *', 'product', iknCfg().products)}${grmNum('Kg *', 'qty')}${grmNum('Harga per kg *', 'price')}`, f => [iknSellOps({ date: f.date.value, customerId: f.customerId.value, product: f.product.value, qty: f.qty.value, price: f.price.value }), 'Ikan asin & kerupuk', 'Penjualan dicatat', f.date.value]))],
  ['[data-ikn-cfg]', (x, e, { A }) => A(() => { const c = iknCfg(); grmModal('Batas kadar air', Object.entries(c.products).map(([k, [n, , m]]) => grmNum(`${n}: batas kadar air (%)`, 'm_' + k, m)).join(''), f => { saveCompany({ ...DB.company, ikn: { products: Object.fromEntries(Object.entries(c.products).map(([k, [n, r]]) => [k, [n, r, num(f['m_' + k].value)]])) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
);
