/* =========================================================
   Batch DC — Pabrik tahu/tempe & bakery titip jual
   1. Tahu/tempe: pembelian kedelai per kg dengan harga rata-rata; produksi per masakan (kedelai + biaya
      bahan bakar/cuka/ragi/tenaga) → papan tahu/tempe dengan rendemen dibanding standar; ampas sebagai
      produk sampingan (tanpa alokasi biaya, hasil jual sebagai pendapatan lain); afkir; penjualan
   2. Bakery: produksi roti per jenis dengan biaya rata-rata; roti dititipkan ke toko/warung (persediaan
      titipan); rekap laku/sisa → faktur hanya untuk yang laku dengan harga titip, roti basi yang kembali
      dibebankan sebagai BS; tingkat retur per toko dan titipan yang melewati umur simpan
   ========================================================= */
Object.assign(IND_MODS, {
  thu: ['Pabrik tahu & tempe', 'Kedelai harga rata-rata, produksi per masakan dengan rendemen, ampas sebagai produk sampingan, afkir, penjualan per papan.', '#/tofu-factory'],
  bak: ['Bakery titip jual', 'Produksi roti per jenis, titipan ke toko/warung, rekap laku & sisa, roti basi sebagai BS, tingkat retur per toko.', '#/bakery-consign'],
});
Object.assign(IND_ACCTS, {
  thu: [['1-1275', 'Persediaan Kedelai', 'oca', 'thu_soy'], ['1-1278', 'Persediaan Tahu & Tempe', 'oca', 'thu_fg'], ['4-4131', 'Penjualan Tahu & Tempe', 'income', 'thu_sale'], ['4-4132', 'Penjualan Ampas (Produk Sampingan)', 'income', 'thu_okara'], ['5-5085', 'HPP Tahu & Tempe', 'cogs', 'thu_cogs'], ['6-6067', 'Beban Afkir Tahu & Tempe', 'expense', 'thu_waste']],
  bak: [['1-1279', 'Persediaan Roti', 'oca', 'bak_fg'], ['1-1280', 'Roti Dititipkan di Toko', 'oca', 'bak_consign'], ['4-4133', 'Penjualan Roti Titipan', 'income', 'bak_sale'], ['5-5086', 'HPP Roti', 'cogs', 'bak_cogs'], ['6-6068', 'Beban Roti Basi (BS)', 'expense', 'bak_bs']],
});
const thuA = k => sysAcct(k)?.id || '';
const thuJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });

/* ---------- Tahu & tempe ---------- */
const THU_PROD = { tahu: 'Tahu', tempe: 'Tempe' };
const THU_DEF = { yield: { tahu: 0.5, tempe: 0.25 } };
const thuCfg = () => { const c = DB.company.thu || {}; return { ...THU_DEF, ...c, yield: { ...THU_DEF.yield, ...(c.yield || {}) } }; };
function thuBuyOps({ date, vendorId, kg, price }, alloc = numberAllocator()) {
  const q = round2(num(kg)), p = num(price); if (!vendorId) throw new Error('Pilih pemasok'); if (!(q > 0) || !(p > 0)) throw new Error('Isi berat dan harga per kg');
  const b = { id: uid(), date, vendorId, kg: q, price: p, amount: round2(q * p) };
  return [{ coll: 'bills', data: { id: uid(), number: alloc('bill'), date, dueDate: addDays(date, 14), vendorId, refNo: '', taxRate: 0, currency: HOME_CUR, fxRate: 1, memo: `Kedelai ${_nf.format(q)} kg`, created: new Date().toISOString(), thuBuyId: b.id, lines: [{ itemId: '', acct: thuA('thu_soy'), desc: `Kedelai ${_nf.format(q)} kg`, qty: q, rate: p, taxable: false }] } }, { coll: 'thuBuys', data: b }];
}
/* Kartu stok rata-rata: kedelai (kg) & produk (papan) */
function thuSoy(upto = '9999-12-31') {
  const E = [...DB.thuBuys.map(b => ({ date: b.date, t: 0, q: b.kg, v: b.amount })), ...DB.thuRuns.map(r => ({ date: r.date, t: 1, q: -r.soyKg, v: -r.soyCost }))].filter(e => e.date <= upto).sort((a, b) => a.date.localeCompare(b.date) || a.t - b.t);
  let q = 0, v = 0; for (const e of E) { q = round2(q + e.q); v = round2(v + e.v); } return { qty: q, value: v, avg: q > 0 ? round2(v / q) : 0 };
}
function thuStock(product, upto = '9999-12-31') {
  const E = [...DB.thuRuns.filter(r => r.product === product).map(r => ({ date: r.date, t: 0, q: r.output, v: r.cost })), ...DB.thuSales.flatMap(s => s.items.filter(i => i.product === product).map(i => ({ date: s.date, t: 1, q: -i.qty, v: -i.cost }))), ...DB.thuWaste.filter(w => w.product === product).map(w => ({ date: w.date, t: 1, q: -w.qty, v: -w.cost }))].filter(e => e.date <= upto).sort((a, b) => a.date.localeCompare(b.date) || a.t - b.t);
  let q = 0, v = 0; for (const e of E) { q = round2(q + e.q); v = round2(v + e.v); } return { qty: q, value: v, avg: q > 0 ? round2(v / q) : 0 };
}
const thuOkara = () => round2(sum(DB.thuRuns, r => r.okara) - sum(DB.thuSales, s => s.okara || 0));
function thuRunOps({ date, product, soyKg, output, otherCost, okara, bank }, alloc = numberAllocator(), cfg = thuCfg()) {
  const k = round2(num(soyKg)), o = round2(num(output)), oc = round2(num(otherCost)), ok = round2(num(okara)); if (!THU_PROD[product]) throw new Error('Pilih produk'); if (!(k > 0) || !(o > 0)) throw new Error('Isi kedelai terpakai dan hasil produksi');
  if (oc > 0 && !bank) throw new Error('Pilih rekening biaya produksi'); if (ok < 0) throw new Error('Ampas tidak boleh negatif');
  const S = thuSoy(date); if (k > S.qty + 0.004) throw new Error(`Stok kedelai hanya ${_nf.format(S.qty)} kg`);
  const soyCost = k === S.qty ? S.value : round2(k * S.avg), cost = round2(soyCost + oc), y = round2(o / k), std = num(cfg.yield[product]);
  const r = { id: uid(), number: `MSK-${String(DB.thuRuns.length + 1).padStart(4, '0')}`, date, product, soyKg: k, soyCost, otherCost: oc, output: o, cost, unit: round2(cost / o), yield: y, yieldPct: std ? round2(y / std * 100) : 0, okara: ok };
  return [{ coll: 'journals', data: thuJ(date, `Produksi ${THU_PROD[product]} ${r.number} — ${_nf.format(k)} kg kedelai → ${_nf.format(o)} papan`, [{ acct: thuA('thu_fg'), debit: cost }, { acct: thuA('thu_soy'), credit: soyCost }, { acct: bank, credit: oc }], { thuRunId: r.id }, alloc) }, { coll: 'thuRuns', data: r }];
}
function thuSellOps({ date, customerId, items, okara, okaraPrice }, alloc = numberAllocator()) {
  if (!customerId) throw new Error('Pilih pembeli');
  const I = (items || []).map(i => ({ product: i.product, qty: round2(num(i.qty)), price: num(i.price) })).filter(i => i.qty > 0), ok = round2(num(okara)), op = num(okaraPrice);
  if (!I.length && !(ok > 0)) throw new Error('Isi jumlah yang dijual');
  for (const i of I) { if (!THU_PROD[i.product]) throw new Error('Pilih produk'); if (!(i.price > 0)) throw new Error(`Isi harga ${THU_PROD[i.product]}`); const S = thuStock(i.product, date); if (i.qty > S.qty + 0.004) throw new Error(`Stok ${THU_PROD[i.product]} hanya ${_nf.format(S.qty)} papan`); i.cost = i.qty === S.qty ? S.value : round2(i.qty * S.avg); }
  if (ok > 0) { if (!(op > 0)) throw new Error('Isi harga ampas per kg'); if (ok > thuOkara() + 0.004) throw new Error(`Stok ampas hanya ${_nf.format(thuOkara())} kg`); }
  const L = [...I.map(i => ({ itemId: '', desc: `${THU_PROD[i.product]} ${_nf.format(i.qty)} papan`, qty: i.qty, rate: i.price, taxable: false, incAcct: thuA('thu_sale') })), ...(ok > 0 ? [{ itemId: '', desc: `Ampas ${_nf.format(ok)} kg`, qty: ok, rate: op, taxable: false, incAcct: thuA('thu_okara') }] : [])];
  const inv = ind3Inv(customerId, date, L, { taxRate: 0 }, alloc), cogs = round2(sum(I, i => i.cost));
  return [{ coll: 'invoices', data: inv }, ...(cogs > 0 ? [{ coll: 'journals', data: thuJ(date, `HPP tahu/tempe ${inv.number}`, [{ acct: thuA('thu_cogs'), debit: cogs }, { acct: thuA('thu_fg'), credit: cogs }], { thuInvoiceId: inv.id }, alloc) }] : []), { coll: 'thuSales', data: { id: uid(), date, customerId, items: I, okara: ok, invoiceId: inv.id } }];
}
function thuWasteOps({ date, product, qty, reason }, alloc = numberAllocator()) {
  const q = round2(num(qty)); if (!THU_PROD[product]) throw new Error('Pilih produk'); if (!(q > 0)) throw new Error('Isi jumlah afkir');
  const S = thuStock(product, date); if (q > S.qty + 0.004) throw new Error(`Stok ${THU_PROD[product]} hanya ${_nf.format(S.qty)} papan`); const c = q === S.qty ? S.value : round2(q * S.avg);
  const w = { id: uid(), date, product, qty: q, cost: c, reason: reason || '' };
  return [{ coll: 'journals', data: thuJ(date, `Afkir ${THU_PROD[product]} ${_nf.format(q)} papan${reason ? ' — ' + reason : ''}`, [{ acct: thuA('thu_waste'), debit: c }, { acct: thuA('thu_fg'), credit: c }], { thuWasteId: w.id }, alloc) }, { coll: 'thuWaste', data: w }];
}
function thuStats(from = '0000-01-01', to = '9999-12-31') {
  const R = DB.thuRuns.filter(r => r.date >= from && r.date <= to);
  return Object.fromEntries(Object.keys(THU_PROD).map(p => { const X = R.filter(r => r.product === p), k = sum(X, r => r.soyKg), o = sum(X, r => r.output), c = sum(X, r => r.cost);
    return [p, { runs: X.length, soy: round2(k), output: round2(o), yield: k ? round2(o / k) : 0, unit: o ? round2(c / o) : 0, waste: round2(sum(DB.thuWaste.filter(w => w.product === p && w.date >= from && w.date <= to), w => w.qty)), stock: thuStock(p) }]; }));
}

/* ---------- Bakery titip jual ---------- */
const BAK_DEF = { products: { tawar: ['Roti tawar', 14000], manis: ['Roti manis', 4500], donat: ['Donat', 3500] }, shelf: 3 };
const bakCfg = () => { const c = DB.company.bak || {}; return { ...BAK_DEF, ...c, products: { ...BAK_DEF.products, ...(c.products || {}) } }; };
function bakStock(p, upto = '9999-12-31') {
  const E = [...DB.bakProds.flatMap(x => x.items.filter(i => i.product === p).map(i => ({ date: x.date, t: 0, q: i.qty, v: i.cost }))), ...DB.bakDrops.flatMap(d => d.items.filter(i => i.product === p).map(i => ({ date: d.date, t: 1, q: -i.qty, v: -i.cost })))].filter(e => e.date <= upto).sort((a, b) => a.date.localeCompare(b.date) || a.t - b.t);
  let q = 0, v = 0; for (const e of E) { q += e.q; v = round2(v + e.v); } return { qty: q, value: v, avg: q > 0 ? round2(v / q) : 0 };
}
function bakProdOps({ date, items, bank }, alloc = numberAllocator(), cfg = bakCfg()) {
  const I = (items || []).map(i => ({ product: i.product, qty: Math.round(num(i.qty)), cost: round2(num(i.cost)) })).filter(i => i.qty > 0); if (!I.length) throw new Error('Isi jumlah produksi');
  for (const i of I) { if (!cfg.products[i.product]) throw new Error('Pilih jenis roti'); if (!(i.cost > 0)) throw new Error(`Isi biaya produksi ${cfg.products[i.product][0]}`); } if (!bank) throw new Error('Pilih rekening biaya produksi');
  const t = round2(sum(I, i => i.cost)), x = { id: uid(), date, items: I, cost: t };
  return [{ coll: 'journals', data: thuJ(date, `Produksi roti ${I.map(i => `${cfg.products[i.product][0]} ${i.qty}`).join(', ')}`, [{ acct: thuA('bak_fg'), debit: t }, { acct: bank, credit: t }], { bakProdId: x.id }, alloc) }, { coll: 'bakProds', data: x }];
}
function bakDropOps({ date, customerId, items }, alloc = numberAllocator(), cfg = bakCfg()) {
  if (!customerId) throw new Error('Pilih toko'); const I = (items || []).map(i => ({ product: i.product, qty: Math.round(num(i.qty)) })).filter(i => i.qty > 0); if (!I.length) throw new Error('Isi jumlah titipan');
  for (const i of I) { const P = cfg.products[i.product]; if (!P) throw new Error('Pilih jenis roti'); const S = bakStock(i.product, date); if (i.qty > S.qty) throw new Error(`Stok ${P[0]} hanya ${S.qty} pcs`); i.cost = i.qty === S.qty ? S.value : round2(i.qty * S.avg); i.price = num(P[1]); }
  const d = { id: uid(), number: `TTP-${String(DB.bakDrops.length + 1).padStart(4, '0')}`, date, customerId, items: I, cost: round2(sum(I, i => i.cost)), settled: false };
  return [{ coll: 'journals', data: thuJ(date, `Titip roti ${d.number} — ${partyName('customers', customerId)}`, [{ acct: thuA('bak_consign'), debit: d.cost }, { acct: thuA('bak_fg'), credit: d.cost }], { bakDropId: d.id }, alloc) }, { coll: 'bakDrops', data: d }];
}
/* Rekap: laku = titip − sisa; sisa (basi) dibebankan BS; faktur hanya yang laku */
function bakSettleOps(d, { date, returned }, alloc = numberAllocator(), cfg = bakCfg()) {
  if (d.settled) throw new Error(`Titipan ${d.number} sudah direkap`); if (date < d.date) throw new Error(`Tanggal sebelum titip ${fmtDate(d.date)}`);
  const I = d.items.map(i => { const r = Math.round(num((returned || {})[i.product])); if (r < 0 || r > i.qty) throw new Error(`Sisa ${cfg.products[i.product][0]} 0–${i.qty}`); const sold = i.qty - r, sc = sold === i.qty ? i.cost : round2(i.cost * sold / i.qty); return { ...i, returned: r, sold, soldCost: sc, retCost: round2(i.cost - sc) }; });
  const S = I.filter(i => i.sold > 0), cogs = round2(sum(I, i => i.soldCost)), bs = round2(sum(I, i => i.retCost));
  const inv = S.length ? ind3Inv(d.customerId, date, S.map(i => ({ itemId: '', desc: `${cfg.products[i.product][0]} laku ${i.sold} dari ${i.qty} (${d.number})`, qty: i.sold, rate: i.price, taxable: false, incAcct: thuA('bak_sale') })), { taxRate: 0, bakDropId: d.id }, alloc) : null;
  return [...(inv ? [{ coll: 'invoices', data: inv }] : []), { coll: 'journals', data: thuJ(date, `Rekap titipan ${d.number} — laku ${sum(I, i => i.sold)}, basi ${sum(I, i => i.returned)}`, [{ acct: thuA('bak_cogs'), debit: cogs }, { acct: thuA('bak_bs'), debit: bs }, { acct: thuA('bak_consign'), credit: d.cost }], { bakDropId: d.id }, alloc) },
    { coll: 'bakDrops', data: { ...d, items: I, settled: true, settledOn: date, revenue: round2(sum(I, i => i.sold * i.price)), cogs, bs, invoiceId: inv?.id || '' } }];
}
function bakStoreStats() {
  const by = {}; for (const d of DB.bakDrops.filter(d => d.settled)) { const x = by[d.customerId] ||= { customerId: d.customerId, drops: 0, qty: 0, sold: 0, returned: 0, revenue: 0, bs: 0 }; x.drops++; x.qty += sum(d.items, i => i.qty); x.sold += sum(d.items, i => i.sold); x.returned += sum(d.items, i => i.returned); x.revenue = round2(x.revenue + d.revenue); x.bs = round2(x.bs + d.bs); }
  return Object.values(by).map(x => ({ ...x, retPct: x.qty ? round2(x.returned / x.qty * 100) : 0 })).sort((a, b) => b.retPct - a.retPct);
}
const bakOverdue = (asOf = todayISO(), cfg = bakCfg()) => DB.bakDrops.filter(d => !d.settled && addDays(d.date, num(cfg.shelf)) < asOf);

/* ---------- Halaman ---------- */
function pageTofuFactory() {
  const head = pageHead('Pabrik Tahu & Tempe', '', 'Pembelian kedelai dengan harga rata-rata, produksi per masakan dengan rendemen dibanding standar, ampas sebagai produk sampingan, afkir, dan penjualan per papan.') + indTabs('#/tofu-factory');
  if (!indOn('thu')) return head + indGate('thu');
  const w = can('write'), c = thuCfg(), mo = todayISO().slice(0, 7), K = thuStats(mo + '-01', monthEnd(mo + '-01')), soy = thuSoy(), R = DB.thuRuns.slice().sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number)).slice(0, 15);
  return head + `<div class="filters">${w ? `<button class="btn primary" data-thu-run>${icon('plus', 16)} Produksi</button><button class="btn" data-thu-buy>Beli kedelai</button><button class="btn" data-thu-sell>Jual</button><button class="btn" data-thu-waste>Afkir</button>` : ''}${can('admin') ? `<button class="btn" data-thu-cfg>${icon('gear', 16)} Rendemen standar</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Stok kedelai</span><b>${_nf.format(soy.qty)} kg</b><small>@ ${money(soy.avg)}</small></div>${Object.entries(K).map(([p, x]) => `<div class="kpi"><span>${THU_PROD[p]} ${periodName(mo)}</span><b>${_nf.format(x.output)} papan</b><small>rendemen ${_nf.format(x.yield)} papan/kg · ${money(x.unit)}/papan · stok ${_nf.format(x.stock.qty)}</small></div>`).join('')}<div class="kpi"><span>Stok ampas</span><b>${_nf.format(thuOkara())} kg</b></div></div>` +
    (R.length ? '<h3>Masakan</h3>' + dataTable([{ h: 'Masakan', f: r => `<b>${esc(r.number)}</b> ${fmtDate(r.date)}<div class="muted small">${THU_PROD[r.product]}</div>` }, { h: 'Kedelai', cls: 'num', f: r => `${_nf.format(r.soyKg)} kg<div class="muted small">${money(r.soyCost)}</div>` }, { h: 'Hasil', cls: 'num', f: r => `${_nf.format(r.output)} papan<div class="muted small">ampas ${_nf.format(r.okara)} kg</div>` }, { h: 'Rendemen', cls: 'num', f: r => `${_nf.format(r.yield)}<div class="muted small ${r.yieldPct < 90 ? 'neg' : ''}">${_nf.format(r.yieldPct)}% standar</div>` }, { h: 'Biaya/papan', cls: 'num', f: r => money(r.unit) }], R) : '') +
    `<p class="muted small">Biaya produksi = kedelai terpakai (harga rata-rata) + biaya lain per masakan. Rendemen standar: ${Object.entries(c.yield).map(([p, y]) => `${THU_PROD[p]} ${_nf.format(y)} papan/kg`).join(', ')}; masakan di bawah 90% standar ditandai. Ampas adalah produk sampingan: tidak menanggung biaya, hasil penjualannya dicatat sebagai pendapatan tersendiri.</p>`;
}
function pageBakeryConsign() {
  const head = pageHead('Bakery Titip Jual', '', 'Produksi roti per jenis, titipan ke toko dan warung, rekap laku dan sisa, roti basi sebagai BS, serta tingkat retur per toko.') + indTabs('#/bakery-consign');
  if (!indOn('bak')) return head + indGate('bak');
  const w = can('write'), c = bakCfg(), open = DB.bakDrops.filter(d => !d.settled).sort((a, b) => a.date.localeCompare(b.date)), late = new Set(bakOverdue().map(d => d.id)), St = bakStoreStats();
  return head + `<div class="filters">${w ? `<button class="btn primary" data-bak-drop>${icon('plus', 16)} Titip ke toko</button><button class="btn" data-bak-prod>Produksi</button>` : ''}${can('admin') ? `<button class="btn" data-bak-cfg>${icon('gear', 16)} Harga titip & umur simpan</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Stok roti</span><b>${Object.keys(c.products).map(p => bakStock(p).qty).reduce((a, b) => a + b, 0)} pcs</b><small>${Object.entries(c.products).map(([p, [l]]) => `${l} ${bakStock(p).qty}`).join(' · ')}</small></div><div class="kpi"><span>Di toko</span><b>${money(acctBalance(thuA('bak_consign')))}</b><small>${open.length} titipan · ${late.size} lewat ${c.shelf} hari</small></div><div class="kpi"><span>Roti basi (BS)</span><b>${money(acctBalance(thuA('bak_bs')))}</b></div></div>` +
    (open.length ? '<h3>Titipan belum direkap</h3>' + dataTable([{ h: 'Titipan', f: d => `<b>${esc(d.number)}</b> ${fmtDate(d.date)}${late.has(d.id) ? ' <span class="pill st-void">lewat umur simpan</span>' : ''}<div class="muted small">${esc(partyName('customers', d.customerId))}</div>` }, { h: 'Isi', f: d => d.items.map(i => `${esc(c.products[i.product]?.[0] || i.product)} ${i.qty}`).join(', ') }, { h: 'Nilai titip', cls: 'num', f: d => money(sum(d.items, i => i.qty * i.price)) }, { h: '', cls: 'right', f: d => w ? `<button class="btn sm" data-bak-settle="${d.id}">Rekap</button>` : '' }], open) : '') +
    (St.length ? '<h3>Retur per toko</h3>' + dataTable([{ h: 'Toko', f: x => esc(partyName('customers', x.customerId)) }, { h: 'Titip', cls: 'num', f: x => `${x.qty} pcs<div class="muted small">${x.drops}×</div>` }, { h: 'Laku', cls: 'num', f: x => x.sold }, { h: 'Basi', cls: 'num', f: x => `${x.returned}<div class="muted small ${x.retPct > 20 ? 'neg' : ''}">${_nf.format(x.retPct)}%</div>` }, { h: 'Penjualan', cls: 'num', f: x => money(x.revenue) }, { h: 'BS', cls: 'num', f: x => money(x.bs) }], St) : '') +
    `<p class="muted small">Roti yang dititipkan tetap menjadi persediaan sampai direkap. Toko hanya ditagih untuk roti yang laku dengan harga titip (${Object.values(c.products).map(([l, p]) => `${l} ${money(p)}`).join(', ')}); roti basi yang kembali dibebankan sebagai BS sebesar biayanya. Titipan lebih dari ${c.shelf} hari belum direkap ditandai.</p>`;
}
const thuModal = (title, body, run) => { const m = openModal({ title, body: `<form data-thuf class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-thuf]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const thuDate = () => field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`);
const thuNum = (label, name, val = '') => field(label, `<input class="input num" type="number" step="any" name="${name}" value="${val}">`);
const thuBanks = () => DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
const thuBank = (label = 'Rekening') => field(label, `<select class="input" name="bank">${options(thuBanks(), thuBanks()[0]?.id, { label: acctLabel })}</select>`);
const thuCust = (label = 'Pembeli *') => field(label, `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih' })}</select>`);
const thuProdSel = () => field('Produk *', `<select class="input" name="product">${Object.entries(THU_PROD).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`);
CLICK_EXT.push(
  ['[data-thu-buy]', (x, e, { W }) => W(() => thuModal('Beli kedelai', `${thuDate()}${field('Pemasok *', `<select class="input" name="vendorId">${options(DB.vendors.filter(v => v.active !== false), '', { blank: 'Pilih' })}</select>`)}${thuNum('Berat (kg) *', 'kg')}${thuNum('Harga per kg *', 'price')}`, f => [thuBuyOps({ date: f.date.value, vendorId: f.vendorId.value, kg: f.kg.value, price: f.price.value }), 'Tahu & tempe', 'Pembelian dicatat', f.date.value]))],
  ['[data-thu-run]', (x, e, { W }) => W(() => thuModal('Produksi (masakan)', `${thuDate()}${thuProdSel()}${thuNum('Kedelai terpakai (kg) *', 'soy')}${thuNum('Hasil (papan) *', 'out')}${thuNum('Ampas (kg)', 'okara', 0)}${thuNum('Biaya lain (bahan bakar, cuka/ragi, tenaga)', 'other', 0)}${thuBank()}<p class="small span3">Stok kedelai ${_nf.format(thuSoy().qty)} kg @ ${money(thuSoy().avg)}.</p>`,
    f => [thuRunOps({ date: f.date.value, product: f.product.value, soyKg: f.soy.value, output: f.out.value, okara: f.okara.value, otherCost: f.other.value, bank: f.bank.value }), 'Tahu & tempe', 'Produksi dicatat', f.date.value]))],
  ['[data-thu-sell]', (x, e, { W }) => W(() => thuModal('Penjualan tahu & tempe', `${thuDate()}${thuCust()}${Object.entries(THU_PROD).map(([k, l]) => `${thuNum(`${l} (papan) — stok ${_nf.format(thuStock(k).qty)}`, 'q_' + k)}${thuNum(`Harga ${l.toLowerCase()} per papan`, 'p_' + k)}`).join('')}${thuNum(`Ampas (kg) — stok ${_nf.format(thuOkara())}`, 'okara')}${thuNum('Harga ampas per kg', 'okp')}`,
    f => [thuSellOps({ date: f.date.value, customerId: f.customerId.value, items: Object.keys(THU_PROD).map(k => ({ product: k, qty: f['q_' + k].value, price: f['p_' + k].value })), okara: f.okara.value, okaraPrice: f.okp.value }), 'Tahu & tempe', 'Penjualan dicatat', f.date.value]))],
  ['[data-thu-waste]', (x, e, { W }) => W(() => thuModal('Afkir', `${thuDate()}${thuProdSel()}${thuNum('Jumlah (papan) *', 'qty')}${field('Alasan', '<input class="input" name="reason" placeholder="mis. asam/berlendir">')}`, f => [thuWasteOps({ date: f.date.value, product: f.product.value, qty: f.qty.value, reason: f.reason.value.trim() }), 'Tahu & tempe', 'Afkir dicatat', f.date.value]))],
  ['[data-thu-cfg]', (x, e, { A }) => A(() => { const c = thuCfg(); thuModal('Rendemen standar (papan per kg kedelai)', Object.entries(THU_PROD).map(([k, l]) => thuNum(l, 'y_' + k, c.yield[k])).join(''), f => { saveCompany({ ...DB.company, thu: { yield: Object.fromEntries(Object.keys(THU_PROD).map(k => [k, num(f['y_' + k].value)])) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
  ['[data-bak-prod]', (x, e, { W }) => W(() => { const c = bakCfg(); thuModal('Produksi roti', `${thuDate()}${Object.entries(c.products).map(([k, [l]]) => `${thuNum(`${l} (pcs)`, 'q_' + k)}${thuNum(`Biaya ${l.toLowerCase()}`, 'c_' + k)}`).join('')}${thuBank()}`,
    f => [bakProdOps({ date: f.date.value, bank: f.bank.value, items: Object.keys(c.products).map(k => ({ product: k, qty: f['q_' + k].value, cost: f['c_' + k].value })) }), 'Bakery', 'Produksi dicatat', f.date.value]); })],
  ['[data-bak-drop]', (x, e, { W }) => W(() => { const c = bakCfg(); thuModal('Titip roti ke toko', `${thuDate()}${thuCust('Toko/warung *')}${Object.entries(c.products).map(([k, [l, p]]) => thuNum(`${l} (pcs) — stok ${bakStock(k).qty}, titip ${money(p)}`, 'q_' + k)).join('')}`,
    f => [bakDropOps({ date: f.date.value, customerId: f.customerId.value, items: Object.keys(c.products).map(k => ({ product: k, qty: f['q_' + k].value })) }), 'Bakery', 'Titipan dicatat', f.date.value]); })],
  ['[data-bak-settle]', (x, e, { W }) => W(() => { const d = byId('bakDrops', x.dataset.bakSettle), c = bakCfg(); thuModal(`Rekap ${d.number} — ${partyName('customers', d.customerId)}`, `${thuDate()}${d.items.map(i => thuNum(`Sisa/basi ${c.products[i.product][0]} (dari ${i.qty})`, 'r_' + i.product, 0)).join('')}`,
    f => [bakSettleOps(d, { date: f.date.value, returned: Object.fromEntries(d.items.map(i => [i.product, f['r_' + i.product].value])) }), 'Bakery', 'Rekap dicatat', f.date.value]); })],
  ['[data-bak-cfg]', (x, e, { A }) => A(() => { const c = bakCfg(); thuModal('Harga titip & umur simpan', `${Object.entries(c.products).map(([k, [l, p]]) => thuNum(`Harga titip ${l}`, 'p_' + k, p)).join('')}${thuNum('Umur simpan (hari)', 'shelf', c.shelf)}`,
    f => { saveCompany({ ...DB.company, bak: { products: Object.fromEntries(Object.entries(c.products).map(([k, [l]]) => [k, [l, num(f['p_' + k].value)]])), shelf: num(f.shelf.value) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
);
