/* =========================================================
   Batch DD — Kebun karet & pembibitan tanaman
   1. Karet: blok kebun (luas, pohon), penyadap dengan bagi hasil (% dari harga acuan × kg kering);
      hasil sadap harian per blok & penyadap dengan KKK (kadar karet kering) → kg kering; upah sadap
      menjadi biaya persediaan; kasbon penyadap dipotong saat pembayaran upah; biaya kebun; penjualan
      ke pabrik berdasarkan berat kering hasil uji KKK pabrik; produktivitas per blok & penyadap
   2. Pembibitan: batch bibit per jenis (benih, media, polybag) dan biaya perawatan dikapitalisasi;
      kematian bibit menaikkan biaya per bibit yang hidup (batch habis mati → dihapus); penjualan eceran
      atau proyek dengan HPP proporsional; kartu stok per kelompok umur
   ========================================================= */
Object.assign(IND_MODS, {
  krt: ['Kebun karet', 'Hasil sadap harian per blok dengan KKK, upah bagi hasil penyadap & kasbon, penjualan berat kering ke pabrik, produktivitas per blok/penyadap.', '#/rubber'],
  bbt: ['Pembibitan tanaman', 'Batch bibit per jenis & umur, biaya media/polybag/perawatan dikapitalisasi, kematian bibit, penjualan eceran/proyek.', '#/nursery'],
});
Object.assign(IND_ACCTS, {
  krt: [['1-1281', 'Persediaan Karet (Kering)', 'oca', 'krt_stock'], ['1-1282', 'Kasbon Penyadap', 'oca', 'krt_adv'], ['2-2201', 'Utang Upah Penyadap', 'ocl', 'krt_wage'], ['4-4134', 'Penjualan Karet', 'income', 'krt_sale'], ['5-5087', 'HPP Karet', 'cogs', 'krt_cogs']],
  bbt: [['1-1283', 'Persediaan Bibit Tanaman', 'oca', 'bbt_stock'], ['4-4135', 'Penjualan Bibit', 'income', 'bbt_sale'], ['5-5088', 'HPP Bibit', 'cogs', 'bbt_cogs'], ['6-6069', 'Beban Bibit Mati', 'expense', 'bbt_loss']],
});
const krtA = k => sysAcct(k)?.id || '';
const krtJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });

/* ---------- Karet ---------- */
const KRT_COST = { pupuk: 'Pupuk', stimulan: 'Stimulan/ethepon', alat: 'Mangkok, talang & pisau sadap', rawat: 'Penyiangan & perawatan', lain: 'Lainnya' };
const KRT_DEF = { refPrice: 20000, share: 40 };
const krtCfg = () => ({ ...KRT_DEF, ...(DB.company.krt || {}) });
function krtBlockOps({ name, ha, trees, year }) {
  const h = num(ha); if (!name || !(h > 0)) throw new Error('Isi nama blok dan luas'); if (DB.krtBlocks.some(b => b.name.toLowerCase() === name.toLowerCase())) throw new Error(`Blok ${name} sudah ada`);
  return [{ coll: 'krtBlocks', data: { id: uid(), name, ha: h, trees: Math.round(num(trees)), year: year || '' } }];
}
function krtTapperOps({ name, share }, cfg = krtCfg()) {
  if (!name) throw new Error('Isi nama penyadap'); const s = share === '' || share == null ? num(cfg.share) : num(share); if (!(s > 0 && s < 100)) throw new Error('Bagi hasil 1–99%');
  if (DB.krtTappers.some(t => t.name.toLowerCase() === name.toLowerCase())) throw new Error(`Penyadap ${name} sudah terdaftar`);
  return [{ coll: 'krtTappers', data: { id: uid(), name, share: s, active: true } }];
}
/* Hasil sadap: kg kering = kg basah × KKK; upah = kg kering × harga acuan × bagi hasil */
function krtTapOps({ date, blockId, tapperId, wetKg, drc }, alloc = numberAllocator(), cfg = krtCfg()) {
  const b = byId('krtBlocks', blockId), t = byId('krtTappers', tapperId), w = round2(num(wetKg)), d = num(drc); if (!b) throw new Error('Pilih blok'); if (!t) throw new Error('Pilih penyadap'); if (!(w > 0)) throw new Error('Isi berat basah');
  if (!(d > 0 && d <= 100)) throw new Error('KKK 1–100%'); if (DB.krtTaps.some(x => x.date === date && x.tapperId === tapperId && x.blockId === blockId)) throw new Error(`Hasil sadap ${t.name} di ${b.name} ${fmtDate(date)} sudah dicatat`);
  const dry = round2(w * d / 100), wage = round2(dry * num(cfg.refPrice) * t.share / 100), x = { id: uid(), date, blockId, tapperId, wetKg: w, drc: d, dryKg: dry, wage, paid: false };
  return [{ coll: 'journals', data: krtJ(date, `Hasil sadap ${t.name} — ${b.name} ${_nf.format(dry)} kg kering`, [{ acct: krtA('krt_stock'), debit: wage }, { acct: krtA('krt_wage'), credit: wage, memo: t.name }], { krtTapId: x.id }, alloc) }, { coll: 'krtTaps', data: x }];
}
const krtAdvLeft = tapperId => round2(sum(DB.krtAdvs.filter(a => a.tapperId === tapperId), a => a.amount) - sum(DB.krtPays.filter(p => p.tapperId === tapperId), p => p.advCut));
function krtAdvOps({ date, tapperId, amount, bank }, alloc = numberAllocator()) {
  const t = byId('krtTappers', tapperId), a = round2(num(amount)); if (!t) throw new Error('Pilih penyadap'); if (!(a > 0)) throw new Error('Isi nilai kasbon'); if (!bank) throw new Error('Pilih rekening');
  const x = { id: uid(), date, tapperId, amount: a };
  return [{ coll: 'journals', data: krtJ(date, `Kasbon penyadap ${t.name}`, [{ acct: krtA('krt_adv'), debit: a }, { acct: bank, credit: a }], { krtAdvId: x.id }, alloc) }, { coll: 'krtAdvs', data: x }];
}
/* Pembayaran upah: semua hasil sadap belum dibayar s.d. tanggal, dipotong sisa kasbon */
function krtPayOps({ date, tapperId, bank }, alloc = numberAllocator()) {
  const t = byId('krtTappers', tapperId); if (!t) throw new Error('Pilih penyadap'); const X = DB.krtTaps.filter(x => x.tapperId === tapperId && !x.paid && x.date <= date); if (!X.length) throw new Error(`Tidak ada upah terutang untuk ${t.name}`);
  const owed = round2(sum(X, x => x.wage)), cut = Math.min(krtAdvLeft(tapperId), owed), net = round2(owed - cut); if (net > 0 && !bank) throw new Error('Pilih rekening');
  const p = { id: uid(), date, tapperId, taps: X.length, dryKg: round2(sum(X, x => x.dryKg)), owed, advCut: cut, net };
  return [{ coll: 'journals', data: krtJ(date, `Upah sadap ${t.name} — ${X.length} hari, ${_nf.format(p.dryKg)} kg kering`, [{ acct: krtA('krt_wage'), debit: owed, memo: t.name }, { acct: krtA('krt_adv'), credit: cut }, { acct: bank, credit: net }], { krtPayId: p.id }, alloc) }, { coll: 'krtPays', data: p }, ...X.map(x => ({ coll: 'krtTaps', data: { ...x, paid: true, payId: p.id } }))];
}
function krtCostOps({ date, blockId, kind, amount, bank }, alloc = numberAllocator()) {
  const b = byId('krtBlocks', blockId), a = round2(num(amount)); if (!b) throw new Error('Pilih blok'); if (!KRT_COST[kind]) throw new Error('Pilih jenis biaya'); if (!(a > 0)) throw new Error('Isi nilai'); if (!bank) throw new Error('Pilih rekening');
  return [{ coll: 'journals', data: krtJ(date, `${KRT_COST[kind]} — ${b.name}`, [{ acct: krtA('krt_stock'), debit: a }, { acct: bank, credit: a }], { krtBlockId: b.id, krtKind: kind }, alloc) }];
}
function krtStock(upto = '9999-12-31') {
  const E = [...DB.krtTaps.map(x => ({ date: x.date, t: 0, q: x.dryKg, v: x.wage })), ...DB.journals.filter(j => j.krtKind).map(j => ({ date: j.date, t: 0, q: 0, v: j.lines[0].debit })), ...DB.krtSales.map(s => ({ date: s.date, t: 1, q: -s.bookKg, v: -s.cogs }))].filter(e => e.date <= upto).sort((a, b) => a.date.localeCompare(b.date) || a.t - b.t);
  let q = 0, v = 0; for (const e of E) { q = round2(q + e.q); v = round2(v + e.v); } return { qty: q, value: v, avg: q > 0 ? round2(v / q) : 0 };
}
/* Penjualan: berat kering pabrik = berat basah × KKK pabrik; persediaan berkurang menurut berat kering taksiran kebun (dipilih lot sadap), selisih KKK dicatat */
function krtSellOps({ date, customerId, wetKg, drc, price, bookKg }, alloc = numberAllocator()) {
  const w = round2(num(wetKg)), d = num(drc), p = num(price), bk = round2(num(bookKg)); if (!customerId) throw new Error('Pilih pabrik'); if (!(w > 0) || !(p > 0)) throw new Error('Isi berat basah dan harga per kg kering'); if (!(d > 0 && d <= 100)) throw new Error('KKK 1–100%');
  const S = krtStock(date); if (!(bk > 0)) throw new Error('Isi berat kering taksiran kebun yang dikirim'); if (bk > S.qty + 0.004) throw new Error(`Stok karet hanya ${_nf.format(S.qty)} kg kering`);
  const dry = round2(w * d / 100), cogs = bk === S.qty ? S.value : round2(bk * S.avg);
  const inv = ind3Inv(customerId, date, [{ itemId: '', desc: `Karet ${_nf.format(w)} kg basah × KKK ${_nf.format(d)}% = ${_nf.format(dry)} kg kering`, qty: dry, rate: p, taxable: false, incAcct: krtA('krt_sale') }], { taxRate: 0 }, alloc);
  return [{ coll: 'invoices', data: inv }, { coll: 'journals', data: krtJ(date, `HPP karet ${_nf.format(bk)} kg kering`, [{ acct: krtA('krt_cogs'), debit: cogs }, { acct: krtA('krt_stock'), credit: cogs }], { krtInvoiceId: inv.id }, alloc) }, { coll: 'krtSales', data: { id: uid(), date, customerId, wetKg: w, drc: d, dryKg: dry, bookKg: bk, diff: round2(dry - bk), price: p, amount: round2(dry * p), cogs, invoiceId: inv.id } }];
}
function krtProd(from, to) {
  const X = DB.krtTaps.filter(x => x.date >= from && x.date <= to);
  return { blocks: DB.krtBlocks.map(b => { const Y = X.filter(x => x.blockId === b.id), dry = round2(sum(Y, x => x.dryKg)); return { id: b.id, name: b.name, dry, perHa: round2(dry / b.ha), drc: sum(Y, x => x.wetKg) ? round2(dry / sum(Y, x => x.wetKg) * 100) : 0 }; }),
    tappers: DB.krtTappers.map(t => { const Y = X.filter(x => x.tapperId === t.id), days = new Set(Y.map(x => x.date)).size, dry = round2(sum(Y, x => x.dryKg)); return { id: t.id, name: t.name, days, dry, perDay: days ? round2(dry / days) : 0, wage: round2(sum(Y, x => x.wage)), owed: round2(sum(DB.krtTaps.filter(x => x.tapperId === t.id && !x.paid), x => x.wage)), adv: krtAdvLeft(t.id) }; }) };
}

/* ---------- Pembibitan ---------- */
const bbtAge = (b, asOf = todayISO()) => Math.max(0, (+asOf.slice(0, 4) - +b.date.slice(0, 4)) * 12 + (+asOf.slice(5, 7) - +b.date.slice(5, 7)) - (+asOf.slice(8) < +b.date.slice(8) ? 1 : 0));
const BBT_AGE = [['0–3 bulan', 0, 3], ['3–6 bulan', 3, 6], ['6–12 bulan', 6, 12], ['> 12 bulan', 12, 1e9]];
function bbtBatchOps({ date, species, qty, cost, bank }, alloc = numberAllocator()) {
  const q = Math.round(num(qty)), c = round2(num(cost)); if (!species) throw new Error('Isi jenis bibit'); if (!(q > 0)) throw new Error('Isi jumlah bibit'); if (!(c > 0)) throw new Error('Isi biaya benih, media & polybag'); if (!bank) throw new Error('Pilih rekening');
  const b = { id: uid(), number: `BBT-${String(DB.bbtBatches.length + 1).padStart(3, '0')}`, date, species, qty: q, alive: q, dead: 0, sold: 0, cost: c, costIn: c };
  return [{ coll: 'journals', data: krtJ(date, `Semai ${species} ${b.number} — ${_nf.format(q)} bibit`, [{ acct: krtA('bbt_stock'), debit: c }, { acct: bank, credit: c }], { bbtBatchId: b.id }, alloc) }, { coll: 'bbtBatches', data: b }];
}
function bbtCareOps({ date, batchId, desc, amount, bank }, alloc = numberAllocator()) {
  const b = byId('bbtBatches', batchId), a = round2(num(amount)); if (!b) throw new Error('Pilih batch'); if (!(b.alive > 0)) throw new Error(`Batch ${b.number} tidak memiliki bibit hidup`); if (!(a > 0)) throw new Error('Isi nilai'); if (!bank) throw new Error('Pilih rekening');
  return [{ coll: 'journals', data: krtJ(date, `Perawatan bibit ${b.number}${desc ? ' — ' + desc : ''}`, [{ acct: krtA('bbt_stock'), debit: a }, { acct: bank, credit: a }], { bbtBatchId: b.id }, alloc) }, { coll: 'bbtBatches', data: { ...b, cost: round2(b.cost + a), costIn: round2(b.costIn + a) } }];
}
/* Kematian: biaya tetap melekat pada bibit hidup; bila semua mati, sisa biaya dihapus */
function bbtDeathOps({ date, batchId, qty, cause }, alloc = numberAllocator()) {
  const b = byId('bbtBatches', batchId), q = Math.round(num(qty)); if (!b) throw new Error('Pilih batch'); if (!(q > 0) || q > b.alive) throw new Error(`Jumlah mati 1–${b.alive}`);
  const alive = b.alive - q, wo = alive === 0 ? b.cost : 0;
  return [...(wo > 0 ? [{ coll: 'journals', data: krtJ(date, `Bibit ${b.number} mati seluruhnya${cause ? ' — ' + cause : ''}`, [{ acct: krtA('bbt_loss'), debit: wo }, { acct: krtA('bbt_stock'), credit: wo }], { bbtBatchId: b.id }, alloc) }] : []), { coll: 'bbtBatches', data: { ...b, alive, dead: b.dead + q, cost: round2(b.cost - wo), written: round2((b.written || 0) + wo) } }];
}
function bbtSellOps({ date, customerId, channel, items }, alloc = numberAllocator()) {
  if (!customerId) throw new Error('Pilih pembeli'); if (!['retail', 'project'].includes(channel)) throw new Error('Pilih jenis penjualan');
  const I = (items || []).map(i => ({ b: byId('bbtBatches', i.batchId), qty: Math.round(num(i.qty)), price: num(i.price) })).filter(i => i.b && i.qty > 0); if (!I.length) throw new Error('Isi jumlah bibit yang dijual');
  for (const i of I) { if (i.qty > i.b.alive) throw new Error(`Bibit ${i.b.number} hanya ${i.b.alive}`); if (!(i.price > 0)) throw new Error(`Isi harga ${i.b.species}`); i.cogs = i.qty === i.b.alive ? i.b.cost : round2(i.b.cost * i.qty / i.b.alive); }
  const inv = ind3Inv(customerId, date, I.map(i => ({ itemId: '', desc: `Bibit ${i.b.species} umur ${bbtAge(i.b, date)} bulan (${i.b.number})`, qty: i.qty, rate: i.price, taxable: false, incAcct: krtA('bbt_sale') })), { taxRate: 0 }, alloc), cogs = round2(sum(I, i => i.cogs));
  return [{ coll: 'invoices', data: inv }, { coll: 'journals', data: krtJ(date, `HPP bibit ${inv.number}`, [{ acct: krtA('bbt_cogs'), debit: cogs }, { acct: krtA('bbt_stock'), credit: cogs }], { bbtInvoiceId: inv.id }, alloc) },
    ...I.map(i => ({ coll: 'bbtBatches', data: { ...i.b, alive: i.b.alive - i.qty, sold: i.b.sold + i.qty, cost: round2(i.b.cost - i.cogs) } })), { coll: 'bbtSales', data: { id: uid(), date, customerId, channel, items: I.map(i => ({ batchId: i.b.id, qty: i.qty, price: i.price, cogs: i.cogs })), amount: round2(sum(I, i => i.qty * i.price)), cogs, invoiceId: inv.id } }];
}
function bbtAgeCard(asOf = todayISO()) {
  const L = DB.bbtBatches.filter(b => b.alive > 0);
  return BBT_AGE.map(([l, lo, hi]) => { const X = L.filter(b => { const a = bbtAge(b, asOf); return a >= lo && a < hi; }); return { label: l, batches: X.length, qty: sum(X, b => b.alive), value: round2(sum(X, b => b.cost)) }; });
}
function bbtStats() {
  const B = DB.bbtBatches, S = DB.bbtSales;
  return { alive: sum(B, b => b.alive), mort: sum(B, b => b.qty) ? round2(sum(B, b => b.dead) / sum(B, b => b.qty) * 100) : 0, value: acctBalance(krtA('bbt_stock')), retail: round2(sum(S.filter(s => s.channel === 'retail'), s => s.amount)), project: round2(sum(S.filter(s => s.channel === 'project'), s => s.amount)), margin: round2(sum(S, s => s.amount - s.cogs)) };
}

/* ---------- Halaman ---------- */
function pageRubber() {
  const head = pageHead('Kebun Karet', '', 'Hasil sadap harian per blok dengan KKK, upah bagi hasil penyadap dan kasbon, biaya kebun, penjualan berat kering ke pabrik, serta produktivitas per blok dan penyadap.') + indTabs('#/rubber');
  if (!indOn('krt')) return head + indGate('krt');
  const w = can('write'), c = krtCfg(), mo = todayISO().slice(0, 7), P = krtProd(mo + '-01', monthEnd(mo + '-01')), S = krtStock(), Sl = DB.krtSales.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 10);
  return head + `<div class="filters">${w ? `<button class="btn primary" data-krt-tap>${icon('plus', 16)} Hasil sadap</button><button class="btn" data-krt-pay>Bayar upah</button><button class="btn" data-krt-adv>Kasbon</button><button class="btn" data-krt-sell>Jual ke pabrik</button><button class="btn" data-krt-cost>Biaya kebun</button><button class="btn" data-krt-block>Blok</button><button class="btn" data-krt-tapper>Penyadap</button>` : ''}${can('admin') ? `<button class="btn" data-krt-cfg>${icon('gear', 16)} Harga acuan & bagi hasil</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Stok karet</span><b>${_nf.format(S.qty)} kg kering</b><small>${money(S.value)} · @ ${money(S.avg)}</small></div><div class="kpi"><span>Produksi ${periodName(mo)}</span><b>${_nf.format(round2(sum(P.blocks, b => b.dry)))} kg</b></div><div class="kpi"><span>Upah terutang</span><b>${money(acctBalance(krtA('krt_wage')))}</b><small>kasbon ${money(acctBalance(krtA('krt_adv')))}</small></div></div>` +
    (P.blocks.length ? `<h3>Blok — ${periodName(mo)}</h3>` + dataTable([{ h: 'Blok', f: b => { const x = byId('krtBlocks', b.id); return `<b>${esc(b.name)}</b><div class="muted small">${_nf.format(x.ha)} ha${x.trees ? ` · ${_nf.format(x.trees)} pohon` : ''}${x.year ? ` · tanam ${esc(x.year)}` : ''}</div>`; } }, { h: 'Kg kering', cls: 'num', f: b => _nf.format(b.dry) }, { h: 'Kg/ha', cls: 'num', f: b => _nf.format(b.perHa) }, { h: 'KKK rata-rata', cls: 'num', f: b => `${_nf.format(b.drc)}%` }], P.blocks) : '') +
    (P.tappers.length ? `<h3>Penyadap — ${periodName(mo)}</h3>` + dataTable([{ h: 'Penyadap', f: t => `<b>${esc(t.name)}</b><div class="muted small">bagi hasil ${_nf.format(byId('krtTappers', t.id).share)}%</div>` }, { h: 'Hari sadap', cls: 'num', f: t => t.days }, { h: 'Kg kering', cls: 'num', f: t => `${_nf.format(t.dry)}<div class="muted small">${_nf.format(t.perDay)} kg/hari</div>` }, { h: 'Upah terutang', cls: 'num', f: t => money(t.owed) }, { h: 'Kasbon', cls: 'num', f: t => money(t.adv) }], P.tappers) : '') +
    (Sl.length ? '<h3>Penjualan</h3>' + dataTable([{ h: 'Tanggal', f: s => `${fmtDate(s.date)}<div class="muted small">${esc(partyName('customers', s.customerId))}</div>` }, { h: 'Basah × KKK pabrik', cls: 'num', f: s => `${_nf.format(s.wetKg)} kg × ${_nf.format(s.drc)}%<div class="muted small">${_nf.format(s.dryKg)} kg kering</div>` }, { h: 'Taksiran kebun', cls: 'num', f: s => `${_nf.format(s.bookKg)} kg<div class="muted small ${s.diff < 0 ? 'neg' : ''}">selisih ${_nf.format(s.diff)} kg</div>` }, { h: 'Nilai', cls: 'num', f: s => `${money(s.amount)}<div class="muted small">margin ${money(s.amount - s.cogs)}</div>` }], Sl) : '') +
    `<p class="muted small">Kg kering = kg basah × KKK. Upah penyadap = kg kering × harga acuan ${money(c.refPrice)}/kg × persentase bagi hasil, dicatat sebagai biaya persediaan karet bersama biaya kebun. Kasbon dipotong otomatis saat upah dibayar. Pabrik menagih berdasarkan KKK hasil ujinya sendiri; selisih dengan taksiran kebun ditampilkan per penjualan.</p>`;
}
function pageNursery() {
  const head = pageHead('Pembibitan Tanaman', '', 'Batch bibit per jenis dan umur, biaya benih, media, polybag, dan perawatan dikapitalisasi, kematian bibit, serta penjualan eceran dan proyek.') + indTabs('#/nursery');
  if (!indOn('bbt')) return head + indGate('bbt');
  const w = can('write'), K = bbtStats(), A = bbtAgeCard(), B = DB.bbtBatches.slice().sort((a, b) => a.date.localeCompare(b.date));
  return head + `<div class="filters">${w ? `<button class="btn primary" data-bbt-sell>${icon('plus', 16)} Jual bibit</button><button class="btn" data-bbt-batch>Semai batch</button><button class="btn" data-bbt-care>Biaya perawatan</button><button class="btn" data-bbt-dead>Bibit mati</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Bibit hidup</span><b>${_nf.format(K.alive)}</b><small>mortalitas ${_nf.format(K.mort)}%</small></div><div class="kpi"><span>Nilai persediaan</span><b>${money(K.value)}</b></div><div class="kpi"><span>Penjualan</span><b>${money(K.retail + K.project)}</b><small>eceran ${money(K.retail)} · proyek ${money(K.project)} · margin ${money(K.margin)}</small></div></div>` +
    '<h3>Kartu stok per umur</h3>' + dataTable([{ h: 'Umur', f: a => a.label }, { h: 'Batch', cls: 'num', f: a => a.batches }, { h: 'Bibit', cls: 'num', f: a => _nf.format(a.qty) }, { h: 'Nilai', cls: 'num', f: a => money(a.value) }], A) +
    (B.length ? '<h3>Batch</h3>' + dataTable([{ h: 'Batch', f: b => `<b>${esc(b.number)}</b> ${esc(b.species)}<div class="muted small">semai ${fmtDate(b.date)} · umur ${bbtAge(b)} bulan</div>` }, { h: 'Hidup', cls: 'num', f: b => `${_nf.format(b.alive)} / ${_nf.format(b.qty)}<div class="muted small">mati ${_nf.format(b.dead)} · terjual ${_nf.format(b.sold)}</div>` }, { h: 'Biaya tertanam', cls: 'num', f: b => `${money(b.cost)}<div class="muted small">${b.alive ? money(round2(b.cost / b.alive)) + '/bibit' : '—'}</div>` }], B) : '') +
    `<p class="muted small">Biaya benih, media, polybag, dan perawatan melekat pada batch. Kematian bibit tidak dibebankan langsung: biayanya ditanggung bibit yang masih hidup sehingga biaya per bibit naik; bila seluruh bibit batch mati, sisa biaya dibebankan sebagai beban bibit mati. HPP penjualan = biaya tertanam × jumlah dijual ÷ bibit hidup.</p>`;
}
const krtModal = (title, body, run) => { const m = openModal({ title, body: `<form data-krtf class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-krtf]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const krtDate = () => field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`);
const krtNum = (label, name, val = '') => field(label, `<input class="input num" type="number" step="any" name="${name}" value="${val}">`);
const krtBanks = () => DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
const krtBank = (label = 'Rekening') => field(label, `<select class="input" name="bank">${options(krtBanks(), krtBanks()[0]?.id, { label: acctLabel })}</select>`);
const krtCust = (label = 'Pembeli *') => field(label, `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih' })}</select>`);
const krtBlockSel = () => field('Blok *', `<select class="input" name="blockId">${options(DB.krtBlocks, '', { label: b => b.name })}</select>`);
const krtTapperSel = () => field('Penyadap *', `<select class="input" name="tapperId">${options(DB.krtTappers.filter(t => t.active), '', { label: t => `${t.name} (${t.share}%)` })}</select>`);
const bbtBatchSel = () => field('Batch *', `<select class="input" name="batchId">${options(DB.bbtBatches.filter(b => b.alive > 0), '', { label: b => `${b.number} ${b.species} — ${b.alive} hidup` })}</select>`);
CLICK_EXT.push(
  ['[data-krt-block]', (x, e, { W }) => W(() => krtModal('Blok kebun', `${field('Nama blok *', '<input class="input" name="name">')}${krtNum('Luas (ha) *', 'ha')}${krtNum('Jumlah pohon', 'trees')}${field('Tahun tanam', '<input class="input" name="year">')}`, f => [krtBlockOps({ name: f.name.value.trim(), ha: f.ha.value, trees: f.trees.value, year: f.year.value.trim() }), 'Karet', 'Blok ditambahkan']))],
  ['[data-krt-tapper]', (x, e, { W }) => W(() => krtModal('Penyadap', `${field('Nama *', '<input class="input" name="name">')}${krtNum('Bagi hasil (%)', 'share', krtCfg().share)}`, f => [krtTapperOps({ name: f.name.value.trim(), share: f.share.value }), 'Karet', 'Penyadap ditambahkan']))],
  ['[data-krt-tap]', (x, e, { W }) => W(() => { if (!DB.krtBlocks.length || !DB.krtTappers.length) return toast('Tambahkan blok dan penyadap terlebih dahulu', 'err'); krtModal('Hasil sadap', `${krtDate()}${krtBlockSel()}${krtTapperSel()}${krtNum('Berat basah (kg) *', 'wet')}${krtNum('KKK (%) *', 'drc', 55)}`, f => [krtTapOps({ date: f.date.value, blockId: f.blockId.value, tapperId: f.tapperId.value, wetKg: f.wet.value, drc: f.drc.value }), 'Karet', 'Hasil sadap dicatat', f.date.value]); })],
  ['[data-krt-adv]', (x, e, { W }) => W(() => { if (!DB.krtTappers.length) return toast('Tambahkan penyadap terlebih dahulu', 'err'); krtModal('Kasbon penyadap', `${krtDate()}${krtTapperSel()}${krtNum('Nilai *', 'amount')}${krtBank()}`, f => [krtAdvOps({ date: f.date.value, tapperId: f.tapperId.value, amount: f.amount.value, bank: f.bank.value }), 'Karet', 'Kasbon dicatat', f.date.value]); })],
  ['[data-krt-pay]', (x, e, { W }) => W(() => { if (!DB.krtTappers.length) return toast('Tambahkan penyadap terlebih dahulu', 'err'); krtModal('Bayar upah sadap', `${krtDate()}${krtTapperSel()}${krtBank()}<p class="small span3">${DB.krtTappers.map(t => `${esc(t.name)}: upah ${money(round2(sum(DB.krtTaps.filter(x => x.tapperId === t.id && !x.paid), x => x.wage)))}, kasbon ${money(krtAdvLeft(t.id))}`).join(' · ')}</p>`, f => [krtPayOps({ date: f.date.value, tapperId: f.tapperId.value, bank: f.bank.value }), 'Karet', 'Upah dibayar', f.date.value]); })],
  ['[data-krt-cost]', (x, e, { W }) => W(() => { if (!DB.krtBlocks.length) return toast('Tambahkan blok terlebih dahulu', 'err'); krtModal('Biaya kebun', `${krtDate()}${krtBlockSel()}${field('Jenis *', `<select class="input" name="kind">${Object.entries(KRT_COST).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${krtNum('Nilai *', 'amount')}${krtBank()}`, f => [krtCostOps({ date: f.date.value, blockId: f.blockId.value, kind: f.kind.value, amount: f.amount.value, bank: f.bank.value }), 'Karet', 'Biaya dicatat', f.date.value]); })],
  ['[data-krt-sell]', (x, e, { W }) => W(() => krtModal('Jual karet ke pabrik', `${krtDate()}${krtCust('Pabrik *')}${krtNum('Berat basah ditimbang pabrik (kg) *', 'wet')}${krtNum('KKK pabrik (%) *', 'drc')}${krtNum('Harga per kg kering *', 'price')}${krtNum(`Taksiran kg kering kebun yang dikirim * (stok ${_nf.format(krtStock().qty)})`, 'book')}`, f => [krtSellOps({ date: f.date.value, customerId: f.customerId.value, wetKg: f.wet.value, drc: f.drc.value, price: f.price.value, bookKg: f.book.value }), 'Karet', 'Penjualan dicatat', f.date.value]))],
  ['[data-krt-cfg]', (x, e, { A }) => A(() => { const c = krtCfg(); krtModal('Harga acuan & bagi hasil', `${krtNum('Harga acuan per kg kering', 'ref', c.refPrice)}${krtNum('Bagi hasil default (%)', 'share', c.share)}`, f => { saveCompany({ ...DB.company, krt: { refPrice: num(f.ref.value), share: num(f.share.value) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
  ['[data-bbt-batch]', (x, e, { W }) => W(() => krtModal('Semai batch bibit', `${krtDate()}${field('Jenis bibit *', '<input class="input" name="species" placeholder="mis. Durian Musang King">')}${krtNum('Jumlah bibit *', 'qty')}${krtNum('Biaya benih, media & polybag *', 'cost')}${krtBank()}`, f => [bbtBatchOps({ date: f.date.value, species: f.species.value.trim(), qty: f.qty.value, cost: f.cost.value, bank: f.bank.value }), 'Pembibitan', 'Batch dicatat', f.date.value]))],
  ['[data-bbt-care]', (x, e, { W }) => W(() => { if (!DB.bbtBatches.some(b => b.alive > 0)) return toast('Belum ada bibit hidup', 'err'); krtModal('Biaya perawatan bibit', `${krtDate()}${bbtBatchSel()}${field('Uraian', '<input class="input" name="desc" placeholder="mis. pupuk daun, fungisida">')}${krtNum('Nilai *', 'amount')}${krtBank()}`, f => [bbtCareOps({ date: f.date.value, batchId: f.batchId.value, desc: f.desc.value.trim(), amount: f.amount.value, bank: f.bank.value }), 'Pembibitan', 'Biaya dicatat', f.date.value]); })],
  ['[data-bbt-dead]', (x, e, { W }) => W(() => { if (!DB.bbtBatches.some(b => b.alive > 0)) return toast('Belum ada bibit hidup', 'err'); krtModal('Bibit mati', `${krtDate()}${bbtBatchSel()}${krtNum('Jumlah *', 'qty')}${field('Penyebab', '<input class="input" name="cause">')}`, f => [bbtDeathOps({ date: f.date.value, batchId: f.batchId.value, qty: f.qty.value, cause: f.cause.value.trim() }), 'Pembibitan', 'Kematian dicatat', f.date.value]); })],
  ['[data-bbt-sell]', (x, e, { W }) => W(() => { const B = DB.bbtBatches.filter(b => b.alive > 0); if (!B.length) return toast('Belum ada bibit hidup', 'err'); krtModal('Jual bibit', `${krtDate()}${krtCust()}${field('Jenis penjualan', '<select class="input" name="channel"><option value="retail">Eceran</option><option value="project">Proyek</option></select>')}<div class="span3"><table class="table"><tr><th>Batch</th><th>Hidup</th><th>Jumlah</th><th>Harga/bibit</th></tr>${B.map(b => `<tr><td>${esc(b.number)} ${esc(b.species)} <span class="muted small">${bbtAge(b)} bln · ${money(round2(b.cost / b.alive))}/bibit</span></td><td>${b.alive}</td><td><input class="input num" type="number" name="q_${b.id}"></td><td><input class="input num" type="number" step="any" name="p_${b.id}"></td></tr>`).join('')}</table></div>`,
    f => [bbtSellOps({ date: f.date.value, customerId: f.customerId.value, channel: f.channel.value, items: B.map(b => ({ batchId: b.id, qty: f['q_' + b.id].value, price: f['p_' + b.id].value })) }), 'Pembibitan', 'Penjualan dicatat', f.date.value]); })],
);
