/* =========================================================
   Batch DK — Budidaya jamur tiram & peternakan lebah madu
   1. Jamur tiram: batch baglog dari serbuk gergaji, bekatul, bibit & sterilisasi dikapitalisasi ke
      baglog dalam proses; baglog kontaminasi dibebankan sebesar biaya rata-rata baglog tersisa; panen
      bertahap — biaya dipindah ke persediaan jamur sebanding kg panen terhadap sisa taksiran hasil
      (baglog baik × taksiran kg/baglog − kg sudah dipanen); afkir baglog di akhir masa produktif
      membebankan sisa biaya; penjualan & jamur busuk dengan HPP rata-rata
   2. Lebah madu: koloni (stup) per lokasi angon sebagai aset biologis pada biaya; pecah koloni
      menambah jumlah tanpa nilai; koloni mati dibebankan sebesar nilai rata-rata; pindah lokasi;
      sewa lahan & pakan gula ditampung per lokasi lalu dipindah ke persediaan madu curah saat panen;
      panen dengan kadar air (batas SNI), propolis & bee pollen sebagai produk sampingan tanpa biaya;
      pembotolan per ukuran dengan biaya botol; penjualan madu botol dengan HPP rata-rata per ukuran
   ========================================================= */
Object.assign(IND_MODS, {
  jmr: ['Jamur tiram', 'Batch baglog dengan bahan & sterilisasi dikapitalisasi, kontaminasi, panen bertahap dengan biaya per taksiran hasil, afkir baglog, penjualan jamur segar.', '#/mushroom'],
  lbh: ['Lebah madu', 'Koloni per lokasi angon, pecah koloni & koloni mati, biaya angon ke madu saat panen, kadar air, propolis & bee pollen, pembotolan per ukuran.', '#/apiary'],
});
Object.assign(IND_ACCTS, {
  jmr: [['1-1295', 'Baglog Jamur dalam Proses', 'oca', 'jmr_wip'], ['1-1296', 'Persediaan Jamur Segar', 'oca', 'jmr_fg'], ['4-4164', 'Penjualan Jamur', 'income', 'jmr_sale'], ['5-5097', 'HPP Jamur', 'cogs', 'jmr_cogs'], ['6-6078', 'Kerugian Baglog & Jamur Rusak', 'expense', 'jmr_loss']],
  lbh: [['1-1297', 'Aset Biologis Koloni Lebah', 'oca', 'lbh_col'], ['1-1301', 'Biaya Angon Belum Dipanen', 'oca', 'lbh_pool'], ['1-1298', 'Persediaan Madu Curah', 'oca', 'lbh_honey'], ['1-1299', 'Persediaan Madu Botol', 'oca', 'lbh_btl'], ['4-4165', 'Penjualan Madu', 'income', 'lbh_sale'], ['4-4166', 'Penjualan Propolis & Bee Pollen', 'income', 'lbh_by'], ['5-5098', 'HPP Madu', 'cogs', 'lbh_cogs'], ['6-6079', 'Kerugian Koloni Lebah Mati', 'expense', 'lbh_dead']],
});
const jmrA = k => sysAcct(k)?.id || '';
const jmrJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });

/* ---------- Jamur tiram ---------- */
const JMR_DEF = { yieldBag: 0.6 };
const jmrCfg = () => ({ ...JMR_DEF, ...(DB.company.jmr || {}) });
const jmrWip = b => round2(b.cost - sum(b.contams, c => c.cost) - sum(DB.jmrHarvests.filter(h => h.batchId === b.id), h => h.cost) - (b.closeCost || 0));
const jmrKg = b => round2(sum(DB.jmrHarvests.filter(h => h.batchId === b.id), h => h.kg));
const jmrGood = b => b.bags - sum(b.contams, c => c.bags);
const jmrLeft = b => round2(jmrGood(b) * b.yieldBag - jmrKg(b));
function jmrBatchOps({ date, code, bags, sawdust, bran, spawn, steril, bank }, alloc = numberAllocator(), cfg = jmrCfg()) {
  const n = Math.round(num(bags)), C = { sawdust: round2(num(sawdust)), bran: round2(num(bran)), spawn: round2(num(spawn)), steril: round2(num(steril)) }, cost = round2(sum(Object.values(C), v => v));
  if (!code) throw new Error('Isi kode batch'); if (!(n > 0)) throw new Error('Isi jumlah baglog'); if (Object.values(C).some(v => v < 0) || !(cost > 0)) throw new Error('Isi biaya bahan baglog'); if (!bank) throw new Error('Pilih akun kas');
  if (DB.jmrBatches.some(b => b.code.toLowerCase() === code.toLowerCase())) throw new Error(`Batch ${code} sudah ada`);
  const b = { id: uid(), code, date, bags: n, ...C, cost, yieldBag: num(cfg.yieldBag), contams: [], status: 'active' };
  return [{ coll: 'journals', data: jmrJ(date, `Baglog ${code}: ${n} baglog (serbuk, bekatul, bibit, sterilisasi)`, [{ acct: jmrA('jmr_wip'), debit: cost }, { acct: bank, credit: cost }], { jmrBatchId: b.id }, alloc) }, { coll: 'jmrBatches', data: b }];
}
function jmrContamOps(b, { date, bags }, alloc = numberAllocator()) {
  const n = Math.round(num(bags)), g = jmrGood(b); if (b.status !== 'active') throw new Error(`Batch ${b.code} sudah ditutup`); if (date < b.date) throw new Error('Tanggal sebelum pembuatan baglog'); if (!(n > 0 && n <= g)) throw new Error(`Baglog kontaminasi 1–${g}`);
  const cost = n === g ? jmrWip(b) : round2(jmrWip(b) * n / g);
  return [{ coll: 'journals', data: jmrJ(date, `Baglog kontaminasi ${b.code}: ${n} baglog`, [{ acct: jmrA('jmr_loss'), debit: cost }, { acct: jmrA('jmr_wip'), credit: cost }], { jmrBatchId: b.id }, alloc) }, { coll: 'jmrBatches', data: { ...b, contams: [...b.contams, { date, bags: n, cost }] } }];
}
function jmrHarvestOps(b, { date, kg }, alloc = numberAllocator()) {
  const k = round2(num(kg)); if (b.status !== 'active') throw new Error(`Batch ${b.code} sudah ditutup`); if (date < b.date) throw new Error('Tanggal sebelum pembuatan baglog'); if (!(k > 0)) throw new Error('Isi berat panen (kg)'); if (!(jmrGood(b) > 0)) throw new Error(`Batch ${b.code} tidak memiliki baglog baik`);
  const W = jmrWip(b), left = jmrLeft(b), cost = k >= left ? W : round2(W * k / left), h = { id: uid(), batchId: b.id, date, kg: k, cost };
  return [{ coll: 'journals', data: jmrJ(date, `Panen jamur ${b.code} ${_nf.format(k)} kg`, [{ acct: jmrA('jmr_fg'), debit: cost }, { acct: jmrA('jmr_wip'), credit: cost }], { jmrHarvestId: h.id }, alloc) }, { coll: 'jmrHarvests', data: h }];
}
function jmrCloseOps(b, { date }, alloc = numberAllocator()) {
  if (b.status !== 'active') throw new Error(`Batch ${b.code} sudah ditutup`); const last = DB.jmrHarvests.filter(h => h.batchId === b.id).map(h => h.date).sort().pop() || b.date; if (date < last) throw new Error(`Tanggal sebelum panen terakhir ${fmtDate(last)}`);
  const W = jmrWip(b), nb = { ...b, status: 'closed', closed: date, closeCost: W, kgTotal: jmrKg(b), kgBag: jmrGood(b) ? round2(jmrKg(b) / jmrGood(b)) : 0 };
  return [...(W ? [{ coll: 'journals', data: jmrJ(date, `Afkir baglog ${b.code} — sisa biaya`, [{ acct: jmrA('jmr_loss'), debit: W }, { acct: jmrA('jmr_wip'), credit: W }], { jmrBatchId: b.id }, alloc) }] : []), { coll: 'jmrBatches', data: nb }];
}
const jmrStock = (upto = '9999-12-31') => udgAvg([...DB.jmrHarvests.map(h => ({ date: h.date, t: 0, q: h.kg, v: h.cost })), ...DB.jmrOuts.map(o => ({ date: o.date, t: 1, q: -o.kg, v: -o.cost }))].filter(e => e.date <= upto));
const jmrOut = (kg, date) => { const S = jmrStock(date), k = round2(num(kg)); if (!(k > 0)) throw new Error('Isi berat (kg)'); if (k > S.qty + 0.004) throw new Error(`Stok jamur hanya ${_nf.format(S.qty)} kg`); return [k, round2(k >= S.qty - 0.004 ? S.value : k * S.avg)]; };
function jmrSellOps({ date, customerId, kg, price }, alloc = numberAllocator()) {
  const p = round2(num(price)); if (!customerId) throw new Error('Pilih pembeli'); if (!(p > 0)) throw new Error('Isi harga per kg'); const [k, cost] = jmrOut(kg, date);
  const inv = ind3Inv(customerId, date, [{ itemId: '', desc: `Jamur tiram segar ${_nf.format(k)} kg`, qty: k, rate: p, taxable: false, incAcct: jmrA('jmr_sale') }], { taxRate: 0 }, alloc), o = { id: uid(), date, kg: k, cost, kind: 'sale', customerId, invoiceId: inv.id };
  return [{ coll: 'invoices', data: inv }, { coll: 'journals', data: jmrJ(date, `HPP jamur ${_nf.format(k)} kg`, [{ acct: jmrA('jmr_cogs'), debit: cost }, { acct: jmrA('jmr_fg'), credit: cost }], { jmrOutId: o.id }, alloc) }, { coll: 'jmrOuts', data: o }];
}
function jmrRotOps({ date, kg }, alloc = numberAllocator()) {
  const [k, cost] = jmrOut(kg, date), o = { id: uid(), date, kg: k, cost, kind: 'rot' };
  return [{ coll: 'journals', data: jmrJ(date, `Jamur busuk ${_nf.format(k)} kg`, [{ acct: jmrA('jmr_loss'), debit: cost }, { acct: jmrA('jmr_fg'), credit: cost }], { jmrOutId: o.id }, alloc) }, { coll: 'jmrOuts', data: o }];
}

/* ---------- Lebah madu ---------- */
const LBH_DEF = { maxMoist: 22, sizes: { '250 ml': 0.35, '500 ml': 0.7, '1 L': 1.4 } };
const lbhCfg = () => { const c = DB.company.lbh || {}; return { ...LBH_DEF, ...c, sizes: { ...LBH_DEF.sizes, ...(c.sizes || {}) } }; };
const lbhCount = (siteId, upto = '9999-12-31') => sum(DB.lbhCols.filter(e => e.date <= upto && (!siteId || e.siteId === siteId)), e => e.count);
const lbhColVal = (upto = '9999-12-31') => round2(sum(DB.lbhCols.filter(e => e.date <= upto), e => e.value));
function lbhSiteOps({ name, owner }) {
  if (!name) throw new Error('Isi nama lokasi angon'); if (DB.lbhSites.some(s => s.name.toLowerCase() === name.toLowerCase())) throw new Error(`Lokasi ${name} sudah ada`);
  return [{ coll: 'lbhSites', data: { id: uid(), name, owner: owner || '' } }];
}
/* jumlah koloni tidak boleh negatif pada tanggal mana pun setelah transaksi (termasuk transaksi mundur) */
const lbhMin = (siteId, date) => Math.min(lbhCount(siteId, date), ...DB.lbhCols.filter(e => e.siteId === siteId && e.date > date).map(e => lbhCount(siteId, e.date)));
function lbhColOps({ date, siteId, kind, count, cost, toSite, bank }, alloc = numberAllocator()) {
  const n = Math.round(num(count)), s = byId('lbhSites', siteId); if (!s) throw new Error('Pilih lokasi'); if (!(n > 0)) throw new Error('Isi jumlah koloni');
  if (kind === 'buy') {
    const c = round2(num(cost)); if (!(c > 0)) throw new Error('Isi harga koloni'); if (!bank) throw new Error('Pilih akun kas'); const e = { id: uid(), date, siteId, kind, count: n, value: c };
    return [{ coll: 'journals', data: jmrJ(date, `Beli ${n} koloni lebah — ${s.name}`, [{ acct: jmrA('lbh_col'), debit: c }, { acct: bank, credit: c }], { lbhColId: e.id }, alloc) }, { coll: 'lbhCols', data: e }];
  }
  if (kind === 'split') return [{ coll: 'lbhCols', data: { id: uid(), date, siteId, kind, count: n, value: 0 } }];
  const av = lbhMin(siteId, date); if (n > av) throw new Error(`Koloni di ${s.name} hanya ${av}`);
  if (kind === 'move') {
    const t = byId('lbhSites', toSite); if (!t || t.id === s.id) throw new Error('Pilih lokasi tujuan yang berbeda'); const ref = uid();
    return [{ coll: 'lbhCols', data: { id: uid(), date, siteId, kind, count: -n, value: 0, ref } }, { coll: 'lbhCols', data: { id: uid(), date, siteId: t.id, kind, count: n, value: 0, ref } }];
  }
  if (kind !== 'dead') throw new Error('Jenis mutasi tidak dikenal');
  const tot = lbhCount('', date), V = lbhColVal(date), v = n >= tot ? V : round2(V * n / tot), e = { id: uid(), date, siteId, kind, count: -n, value: -v };
  return [...(v ? [{ coll: 'journals', data: jmrJ(date, `Koloni lebah mati ${n} — ${s.name}`, [{ acct: jmrA('lbh_dead'), debit: v }, { acct: jmrA('lbh_col'), credit: v }], { lbhColId: e.id }, alloc) }] : []), { coll: 'lbhCols', data: e }];
}
const lbhPool = siteId => round2(sum(DB.lbhCosts.filter(c => c.siteId === siteId), c => c.amount) - sum(DB.lbhHarvests.filter(h => h.siteId === siteId), h => h.cost));
function lbhCostOps({ date, siteId, kind, amount, bank }, alloc = numberAllocator()) {
  const s = byId('lbhSites', siteId), a = round2(num(amount)); if (!s) throw new Error('Pilih lokasi'); if (!['rent', 'sugar', 'other'].includes(kind)) throw new Error('Pilih jenis biaya'); if (!(a > 0)) throw new Error('Isi jumlah'); if (!bank) throw new Error('Pilih akun kas');
  if (DB.lbhHarvests.some(h => h.siteId === siteId && h.date >= date)) throw new Error(`Sudah ada panen di ${s.name} pada/sesudah ${fmtDate(date)}`);
  const c = { id: uid(), date, siteId, kind, amount: a }, nm = { rent: 'Sewa lahan angon', sugar: 'Pakan gula', other: 'Biaya angon lain' }[kind];
  return [{ coll: 'journals', data: jmrJ(date, `${nm} — ${s.name}`, [{ acct: jmrA('lbh_pool'), debit: a }, { acct: bank, credit: a }], { lbhCostId: c.id }, alloc) }, { coll: 'lbhCosts', data: c }];
}
function lbhHarvestOps({ date, siteId, kg, moisture, propolis, pollen }, alloc = numberAllocator(), cfg = lbhCfg()) {
  const s = byId('lbhSites', siteId), k = round2(num(kg)), m = round2(num(moisture)), pr = round2(num(propolis)), po = round2(num(pollen)); if (!s) throw new Error('Pilih lokasi'); if (!(k > 0)) throw new Error('Isi berat madu (kg)'); if (!(m > 0 && m < 100)) throw new Error('Isi kadar air (%)'); if (pr < 0 || po < 0) throw new Error('Propolis & bee pollen tidak boleh negatif');
  if (!(lbhCount(siteId, date) > 0)) throw new Error(`Tidak ada koloni di ${s.name}`); if (DB.lbhHarvests.some(h => h.siteId === siteId && h.date > date)) throw new Error(`Sudah ada panen ${s.name} setelah ${fmtDate(date)}`);
  const cost = round2(sum(DB.lbhCosts.filter(c => c.siteId === siteId && c.date <= date), c => c.amount) - sum(DB.lbhHarvests.filter(h => h.siteId === siteId), h => h.cost)), h = { id: uid(), date, siteId, kg: k, moisture: m, sni: m <= num(cfg.maxMoist), propolis: pr, pollen: po, cost, colonies: lbhCount(siteId, date) };
  return [...(cost ? [{ coll: 'journals', data: jmrJ(date, `Panen madu ${s.name} ${_nf.format(k)} kg (kadar air ${_nf.format(m)}%)`, [{ acct: jmrA('lbh_honey'), debit: cost }, { acct: jmrA('lbh_pool'), credit: cost }], { lbhHarvestId: h.id }, alloc) }] : []), { coll: 'lbhHarvests', data: h }];
}
const lbhBulk = (upto = '9999-12-31') => udgAvg([...DB.lbhHarvests.map(h => ({ date: h.date, t: 0, q: h.kg, v: h.cost })), ...DB.lbhBottles.map(b => ({ date: b.date, t: 1, q: -b.kg, v: -b.honeyCost }))].filter(e => e.date <= upto));
const lbhBtlStock = (size, upto = '9999-12-31') => udgAvg([...DB.lbhBottles.filter(b => b.size === size).map(b => ({ date: b.date, t: 0, q: b.bottles, v: b.cost })), ...DB.lbhOuts.filter(o => o.size === size).map(o => ({ date: o.date, t: 1, q: -o.bottles, v: -o.cost }))].filter(e => e.date <= upto));
function lbhBottleOps({ date, size, bottles, pack, bank }, alloc = numberAllocator(), cfg = lbhCfg()) {
  const n = Math.round(num(bottles)), p = round2(num(pack)), per = num(cfg.sizes[size]); if (!(per > 0)) throw new Error('Pilih ukuran botol'); if (!(n > 0)) throw new Error('Isi jumlah botol'); if (p < 0) throw new Error('Biaya botol tidak boleh negatif'); if (p > 0 && !bank) throw new Error('Pilih akun kas');
  const kg = round2(n * per), S = lbhBulk(date); if (kg > S.qty + 0.004) throw new Error(`Madu curah hanya ${_nf.format(S.qty)} kg — perlu ${_nf.format(kg)} kg`);
  const hc = round2(kg >= S.qty - 0.004 ? S.value : kg * S.avg), b = { id: uid(), date, size, bottles: n, kg, honeyCost: hc, pack: p, cost: round2(hc + p) };
  return [{ coll: 'journals', data: jmrJ(date, `Pembotolan madu ${size} × ${n}`, [{ acct: jmrA('lbh_btl'), debit: b.cost }, { acct: jmrA('lbh_honey'), credit: hc }, { acct: bank, credit: p }], { lbhBottleId: b.id }, alloc) }, { coll: 'lbhBottles', data: b }];
}
function lbhSellOps({ date, customerId, size, bottles, price }, alloc = numberAllocator()) {
  const n = Math.round(num(bottles)), p = round2(num(price)); if (!customerId) throw new Error('Pilih pembeli'); if (!(n > 0) || !(p > 0)) throw new Error('Isi jumlah botol dan harga');
  const S = lbhBtlStock(size, date); if (n > S.qty) throw new Error(`Stok madu ${size} hanya ${S.qty} botol`); const cost = round2(n >= S.qty ? S.value : n * S.avg);
  const inv = ind3Inv(customerId, date, [{ itemId: '', desc: `Madu ${size} × ${n} botol`, qty: n, rate: p, taxable: false, incAcct: jmrA('lbh_sale') }], { taxRate: 0 }, alloc), o = { id: uid(), date, size, bottles: n, cost, customerId, invoiceId: inv.id };
  return [{ coll: 'invoices', data: inv }, { coll: 'journals', data: jmrJ(date, `HPP madu ${size} × ${n}`, [{ acct: jmrA('lbh_cogs'), debit: cost }, { acct: jmrA('lbh_btl'), credit: cost }], { lbhOutId: o.id }, alloc) }, { coll: 'lbhOuts', data: o }];
}
const lbhByStock = (kind, upto = '9999-12-31') => round2(sum(DB.lbhHarvests.filter(h => h.date <= upto), h => h[kind]) - sum(DB.lbhBySales.filter(s => s.kind === kind), s => s.kg));
function lbhBySellOps({ date, customerId, kind, kg, price }, alloc = numberAllocator()) {
  const k = round2(num(kg)), p = round2(num(price)), nm = { propolis: 'Propolis', pollen: 'Bee pollen' }[kind]; if (!nm) throw new Error('Pilih produk'); if (!customerId) throw new Error('Pilih pembeli'); if (!(k > 0) || !(p > 0)) throw new Error('Isi berat dan harga');
  const st = lbhByStock(kind, date); if (k > st + 0.004) throw new Error(`Stok ${nm} hanya ${_nf.format(st)} kg`);
  const inv = ind3Inv(customerId, date, [{ itemId: '', desc: `${nm} ${_nf.format(k)} kg`, qty: k, rate: p, taxable: false, incAcct: jmrA('lbh_by') }], { taxRate: 0 }, alloc);
  return [{ coll: 'invoices', data: inv }, { coll: 'lbhBySales', data: { id: uid(), date, customerId, kind, kg: k, price: p, invoiceId: inv.id } }];
}

/* ---------- Halaman ---------- */
function pageMushroom() {
  const head = pageHead('Jamur Tiram', '', 'Batch baglog dengan bahan dan sterilisasi dikapitalisasi, baglog kontaminasi, panen bertahap dengan biaya menurut taksiran hasil, afkir baglog di akhir masa produktif, serta penjualan jamur segar.') + indTabs('#/mushroom');
  if (!indOn('jmr')) return head + indGate('jmr');
  const w = can('write'), c = jmrCfg(), B = DB.jmrBatches.slice().reverse(), A = B.filter(b => b.status === 'active'), S = jmrStock();
  return head + `<div class="filters">${w ? `<button class="btn primary" data-jmr-batch>${icon('plus', 16)} Batch baglog</button><button class="btn" data-jmr-sell>Jual jamur</button><button class="btn" data-jmr-rot>Jamur busuk</button>` : ''}${can('admin') ? `<button class="btn" data-jmr-cfg>${icon('gear', 16)} Taksiran hasil</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Baglog produktif</span><b>${_nf.format(sum(A, jmrGood))}</b><small>${A.length} batch · ${money(acctBalance(jmrA('jmr_wip')))}</small></div><div class="kpi"><span>Sisa taksiran panen</span><b>${_nf.format(round2(sum(A, b => Math.max(0, jmrLeft(b)))))} kg</b><small>${_nf.format(c.yieldBag)} kg/baglog</small></div><div class="kpi"><span>Stok jamur</span><b>${_nf.format(S.qty)} kg</b><small>${money(S.value)} · ${money(S.avg)}/kg</small></div><div class="kpi"><span>Penjualan</span><b>${money(acctBalance(jmrA('jmr_sale')))}</b><small>kerugian ${money(acctBalance(jmrA('jmr_loss')))}</small></div></div>` +
    (B.length ? dataTable([{ h: 'Batch', f: b => `<b>${esc(b.code)}</b><div class="muted small">${fmtDate(b.date)} · ${b.bags} baglog</div>` }, { h: 'Baik / kontaminasi', cls: 'num', f: b => `${jmrGood(b)} / ${b.bags - jmrGood(b)}<div class="muted small">${_nf.format(round2((b.bags - jmrGood(b)) / b.bags * 100))}% kontaminasi</div>` }, { h: 'Panen', cls: 'num', f: b => `${_nf.format(jmrKg(b))} kg<div class="muted small">${jmrGood(b) ? _nf.format(round2(jmrKg(b) / jmrGood(b))) : 0} kg/baglog</div>` }, { h: 'Sisa biaya', cls: 'num', f: b => money(jmrWip(b)) }, { h: 'Status', f: b => b.status === 'active' ? '<span class="pill st-open">produktif</span>' : `<span class="pill st-paid">afkir ${fmtDate(b.closed)}</span>` }, { h: '', cls: 'right', f: b => w && b.status === 'active' ? `<button class="btn sm" data-jmr-harvest="${b.id}">Panen</button><button class="btn sm" data-jmr-contam="${b.id}">Kontaminasi</button><button class="btn sm" data-jmr-close="${b.id}">Afkir</button>` : '' }], B) : '<p class="muted">Belum ada batch baglog.</p>') +
    `<p class="muted small">Biaya baglog = serbuk + bekatul + bibit + sterilisasi. Baglog kontaminasi dibebankan sebesar biaya rata-rata baglog tersisa. Tiap panen memindahkan biaya sebanding kg panen terhadap sisa taksiran hasil (baglog baik × ${_nf.format(c.yieldBag)} kg − kg sudah dipanen); panen yang melampaui taksiran mengambil seluruh sisa biaya. Saat afkir, sisa biaya dibebankan.</p>`;
}
function pageApiary() {
  const head = pageHead('Peternakan Lebah Madu', '', 'Koloni lebah per lokasi angon, pecah koloni dan koloni mati, sewa lahan dan pakan gula yang dipindah ke madu saat panen, kadar air, propolis dan bee pollen, serta pembotolan dan penjualan per ukuran.') + indTabs('#/apiary');
  if (!indOn('lbh')) return head + indGate('lbh');
  const w = can('write'), c = lbhCfg(), St = DB.lbhSites, Hv = DB.lbhHarvests.slice(-10).reverse(), Bk = lbhBulk();
  return head + `<div class="filters">${w ? `<button class="btn primary" data-lbh-col>${icon('plus', 16)} Mutasi koloni</button><button class="btn" data-lbh-cost>Biaya angon</button><button class="btn" data-lbh-harvest>Panen madu</button><button class="btn" data-lbh-bottle>Botolkan</button><button class="btn" data-lbh-sell>Jual madu</button><button class="btn" data-lbh-by>Jual propolis/pollen</button><button class="btn" data-lbh-site>Lokasi angon</button>` : ''}${can('admin') ? `<button class="btn" data-lbh-cfg>${icon('gear', 16)} Ukuran & kadar air</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Koloni</span><b>${lbhCount('')}</b><small>${money(acctBalance(jmrA('lbh_col')))} · ${St.length} lokasi</small></div><div class="kpi"><span>Madu curah</span><b>${_nf.format(Bk.qty)} kg</b><small>${money(Bk.value)} · ${money(Bk.avg)}/kg</small></div><div class="kpi"><span>Madu botol</span><b>${Object.keys(c.sizes).map(s => `${lbhBtlStock(s).qty}`).join(' / ')}</b><small>${Object.keys(c.sizes).join(' / ')}</small></div><div class="kpi"><span>Propolis · pollen</span><b>${_nf.format(lbhByStock('propolis'))} · ${_nf.format(lbhByStock('pollen'))} kg</b><small>penjualan madu ${money(acctBalance(jmrA('lbh_sale')))}</small></div></div>` +
    (St.length ? '<h3>Lokasi angon</h3>' + dataTable([{ h: 'Lokasi', f: s => `<b>${esc(s.name)}</b><div class="muted small">${esc(s.owner)}</div>` }, { h: 'Koloni', cls: 'num', f: s => lbhCount(s.id) }, { h: 'Biaya belum dipanen', cls: 'num', f: s => money(lbhPool(s.id)) }, { h: 'Panen', cls: 'num', f: s => `${_nf.format(round2(sum(DB.lbhHarvests.filter(h => h.siteId === s.id), h => h.kg)))} kg` }], St) : '<p class="muted">Belum ada lokasi angon.</p>') +
    (Hv.length ? '<h3>Panen madu</h3>' + dataTable([{ h: 'Tanggal', f: h => `${fmtDate(h.date)}<div class="muted small">${esc(byId('lbhSites', h.siteId)?.name || '')}</div>` }, { h: 'Madu', cls: 'num', f: h => `${_nf.format(h.kg)} kg<div class="muted small">${h.colonies ? _nf.format(round2(h.kg / h.colonies)) : 0} kg/koloni</div>` }, { h: 'Kadar air', cls: 'num', f: h => `${_nf.format(h.moisture)}% ${h.sni ? '' : '<span class="pill st-void">di atas batas</span>'}` }, { h: 'Propolis · pollen', cls: 'num', f: h => `${_nf.format(h.propolis)} · ${_nf.format(h.pollen)} kg` }, { h: 'Biaya', cls: 'num', f: h => money(h.cost) }], Hv) : '') +
    `<p class="muted small">Koloni dicatat pada biaya perolehan; pecah koloni menambah jumlah tanpa nilai, koloni mati dibebankan sebesar nilai rata-rata koloni. Sewa lahan dan pakan gula ditampung per lokasi dan dipindah ke persediaan madu curah saat panen. Batas kadar air ${_nf.format(c.maxMoist)}%. Propolis dan bee pollen dicatat sebagai produk sampingan tanpa biaya.</p>`;
}
const jmrModal = (title, body, run) => { const m = openModal({ title, body: `<form data-jmrf class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-jmrf]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const jmrDate = (name = 'date', label = 'Tanggal', v = todayISO()) => field(label, `<input class="input" type="date" name="${name}" value="${v}">`);
const jmrNum = (label, name, val = '') => field(label, `<input class="input num" type="number" step="any" name="${name}" value="${val}">`);
const jmrBank = () => { const B = DB.accounts.filter(a => a.type === 'bank' && a.active !== false); return field('Akun kas', `<select class="input" name="bank">${options(B, B[0]?.id, { label: acctLabel })}</select>`); };
const jmrCust = (label = 'Pembeli *') => field(label, `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih' })}</select>`);
const lbhSiteSel = (name = 'siteId', label = 'Lokasi *') => field(label, `<select class="input" name="${name}">${options(DB.lbhSites, DB.lbhSites[0]?.id, { label: s => `${s.name} — ${lbhCount(s.id)} koloni` })}</select>`);
const lbhSizeSel = () => field('Ukuran *', `<select class="input" name="size">${Object.keys(lbhCfg().sizes).map(s => `<option>${s}</option>`).join('')}</select>`);
CLICK_EXT.push(
  ['[data-jmr-batch]', (x, e, { W }) => W(() => jmrModal('Batch baglog', `${jmrDate()}${field('Kode batch *', '<input class="input" name="code">')}${jmrNum('Baglog *', 'bags')}${jmrNum('Serbuk gergaji', 'sawdust', 0)}${jmrNum('Bekatul & kapur', 'bran', 0)}${jmrNum('Bibit (F2)', 'spawn', 0)}${jmrNum('Sterilisasi (bahan bakar)', 'steril', 0)}${jmrBank()}`, f => [jmrBatchOps({ date: f.date.value, code: f.code.value.trim(), bags: f.bags.value, sawdust: f.sawdust.value, bran: f.bran.value, spawn: f.spawn.value, steril: f.steril.value, bank: f.bank.value }), 'Jamur tiram', 'Batch dicatat', f.date.value]))],
  ['[data-jmr-contam]', (x, e, { W }) => W(() => { const b = byId('jmrBatches', x.dataset.jmrContam); jmrModal(`Kontaminasi ${b.code}`, `${jmrDate()}${jmrNum('Baglog kontaminasi *', 'bags')}`, f => [jmrContamOps(b, { date: f.date.value, bags: f.bags.value }), 'Jamur tiram', 'Kontaminasi dicatat', f.date.value]); })],
  ['[data-jmr-harvest]', (x, e, { W }) => W(() => { const b = byId('jmrBatches', x.dataset.jmrHarvest); jmrModal(`Panen ${b.code}`, `${jmrDate()}${jmrNum('Berat (kg) *', 'kg')}<p class="muted small">Sisa taksiran ${_nf.format(jmrLeft(b))} kg · sisa biaya ${money(jmrWip(b))}</p>`, f => [jmrHarvestOps(b, { date: f.date.value, kg: f.kg.value }), 'Jamur tiram', 'Panen dicatat', f.date.value]); })],
  ['[data-jmr-close]', (x, e, { W }) => W(() => { const b = byId('jmrBatches', x.dataset.jmrClose); jmrModal(`Afkir ${b.code}`, `${jmrDate()}<p class="muted small">Sisa biaya ${money(jmrWip(b))} dibebankan sebagai kerugian.</p>`, f => [jmrCloseOps(b, { date: f.date.value }), 'Jamur tiram', 'Batch diafkir', f.date.value]); })],
  ['[data-jmr-sell]', (x, e, { W }) => W(() => jmrModal('Jual jamur', `${jmrDate()}${jmrCust()}${jmrNum('Berat (kg) *', 'kg')}${jmrNum('Harga per kg *', 'price')}`, f => [jmrSellOps({ date: f.date.value, customerId: f.customerId.value, kg: f.kg.value, price: f.price.value }), 'Jamur tiram', 'Penjualan dicatat', f.date.value]))],
  ['[data-jmr-rot]', (x, e, { W }) => W(() => jmrModal('Jamur busuk', `${jmrDate()}${jmrNum('Berat (kg) *', 'kg')}`, f => [jmrRotOps({ date: f.date.value, kg: f.kg.value }), 'Jamur tiram', 'Jamur busuk dicatat', f.date.value]))],
  ['[data-jmr-cfg]', (x, e, { A }) => A(() => jmrModal('Taksiran hasil', `${jmrNum('Taksiran kg per baglog (batch baru)', 'y', jmrCfg().yieldBag)}`, f => { if (!(num(f.y.value) > 0)) throw new Error('Isi taksiran kg per baglog'); saveCompany({ ...DB.company, jmr: { yieldBag: num(f.y.value) } }).then(refresh); return [[], '', 'Disimpan']; }))],
  ['[data-lbh-site]', (x, e, { W }) => W(() => jmrModal('Lokasi angon', `${field('Nama lokasi *', '<input class="input" name="name" placeholder="mis. Kebun kopi Temanggung">')}${field('Pemilik lahan', '<input class="input" name="owner">')}`, f => [lbhSiteOps({ name: f.name.value.trim(), owner: f.owner.value.trim() }), 'Lebah madu', 'Lokasi ditambahkan']))],
  ['[data-lbh-col]', (x, e, { W }) => W(() => { if (!DB.lbhSites.length) return toast('Belum ada lokasi angon', 'err'); jmrModal('Mutasi koloni', `${jmrDate()}${lbhSiteSel()}${field('Jenis *', '<select class="input" name="kind"><option value="buy">Beli koloni</option><option value="split">Pecah koloni</option><option value="move">Pindah lokasi</option><option value="dead">Koloni mati</option></select>')}${jmrNum('Jumlah koloni *', 'count')}${jmrNum('Harga total (beli)', 'cost', 0)}${lbhSiteSel('toSite', 'Lokasi tujuan (pindah)')}${jmrBank()}`, f => [lbhColOps({ date: f.date.value, siteId: f.siteId.value, kind: f.kind.value, count: f.count.value, cost: f.cost.value, toSite: f.toSite.value, bank: f.bank.value }), 'Lebah madu', 'Mutasi dicatat', f.date.value]); })],
  ['[data-lbh-cost]', (x, e, { W }) => W(() => { if (!DB.lbhSites.length) return toast('Belum ada lokasi angon', 'err'); jmrModal('Biaya angon', `${jmrDate()}${lbhSiteSel()}${field('Jenis *', '<select class="input" name="kind"><option value="rent">Sewa lahan</option><option value="sugar">Pakan gula</option><option value="other">Lainnya</option></select>')}${jmrNum('Jumlah *', 'amount')}${jmrBank()}`, f => [lbhCostOps({ date: f.date.value, siteId: f.siteId.value, kind: f.kind.value, amount: f.amount.value, bank: f.bank.value }), 'Lebah madu', 'Biaya dicatat', f.date.value]); })],
  ['[data-lbh-harvest]', (x, e, { W }) => W(() => { if (!DB.lbhSites.length) return toast('Belum ada lokasi angon', 'err'); jmrModal('Panen madu', `${jmrDate()}${lbhSiteSel()}${jmrNum('Madu (kg) *', 'kg')}${jmrNum('Kadar air (%) *', 'moist')}${jmrNum('Propolis (kg)', 'propolis', 0)}${jmrNum('Bee pollen (kg)', 'pollen', 0)}`, f => [lbhHarvestOps({ date: f.date.value, siteId: f.siteId.value, kg: f.kg.value, moisture: f.moist.value, propolis: f.propolis.value, pollen: f.pollen.value }), 'Lebah madu', 'Panen dicatat', f.date.value]); })],
  ['[data-lbh-bottle]', (x, e, { W }) => W(() => jmrModal('Botolkan madu', `${jmrDate()}${lbhSizeSel()}${jmrNum('Jumlah botol *', 'bottles')}${jmrNum('Biaya botol & label', 'pack', 0)}${jmrBank()}<p class="muted small">Madu curah ${_nf.format(lbhBulk().qty)} kg</p>`, f => [lbhBottleOps({ date: f.date.value, size: f.size.value, bottles: f.bottles.value, pack: f.pack.value, bank: f.bank.value }), 'Lebah madu', 'Pembotolan dicatat', f.date.value]))],
  ['[data-lbh-sell]', (x, e, { W }) => W(() => jmrModal('Jual madu botol', `${jmrDate()}${jmrCust()}${lbhSizeSel()}${jmrNum('Jumlah botol *', 'bottles')}${jmrNum('Harga per botol *', 'price')}`, f => [lbhSellOps({ date: f.date.value, customerId: f.customerId.value, size: f.size.value, bottles: f.bottles.value, price: f.price.value }), 'Lebah madu', 'Penjualan dicatat', f.date.value]))],
  ['[data-lbh-by]', (x, e, { W }) => W(() => jmrModal('Jual propolis / bee pollen', `${jmrDate()}${jmrCust()}${field('Produk *', '<select class="input" name="kind"><option value="propolis">Propolis</option><option value="pollen">Bee pollen</option></select>')}${jmrNum('Berat (kg) *', 'kg')}${jmrNum('Harga per kg *', 'price')}`, f => [lbhBySellOps({ date: f.date.value, customerId: f.customerId.value, kind: f.kind.value, kg: f.kg.value, price: f.price.value }), 'Lebah madu', 'Penjualan dicatat', f.date.value]))],
  ['[data-lbh-cfg]', (x, e, { A }) => A(() => { const c = lbhCfg(); jmrModal('Ukuran & kadar air', `${jmrNum('Batas kadar air (%)', 'mm', c.maxMoist)}${Object.entries(c.sizes).map(([s, k], i) => jmrNum(`Isi ${s} (kg)`, 's' + i, k)).join('')}`, f => { const S = Object.fromEntries(Object.keys(c.sizes).map((s, i) => [s, num(f['s' + i].value)])); if (Object.values(S).some(v => !(v > 0))) throw new Error('Isi berat per botol'); saveCompany({ ...DB.company, lbh: { maxMoist: num(f.mm.value), sizes: S } }).then(refresh); return [[], '', 'Disimpan']; }); })],
);
