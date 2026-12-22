'use strict';
/* =========================================================
   Batch AW — Modul usaha: toko emas & perhiasan, penyedia tenaga kerja (outsourcing), event organizer & katering
   ========================================================= */
Object.assign(IND_MODS, {
  gold: ['Toko emas & perhiasan', 'Stok per keping (kode, kadar, berat), harga emas harian per gram, harga jual = berat × harga kadar + ongkos, buyback dari pelanggan, PPN besaran tertentu 1,1% (PMK 48/2023), laba kotor per gram.', '#/gold'],
  outsource: ['Penyedia tenaga kerja', 'Kontrak klien dan penempatan karyawan, tagihan bulanan dari data penggajian (gaji + BPJS perusahaan) ditambah management fee, PPN & PPh 23 hanya atas fee, laba per kontrak.', '#/outsourcing'],
  event: ['Event organizer & katering', 'Penawaran per acara dengan anggaran biaya, DP & pelunasan (katering per pax aktual), biaya vendor bertanda proyek, anggaran vs realisasi, PBJT untuk katering dan PPN untuk jasa EO.', '#/events'],
});
Object.assign(IND_ACCTS, {
  gold: [['1-1475', 'Persediaan Emas & Perhiasan', 'inventory', 'gold_inv'], ['4-5350', 'Penjualan Emas & Perhiasan', 'income', 'gold_rev'], ['5-5620', 'Harga Pokok Emas & Perhiasan', 'cogs', 'gold_cogs']],
  outsource: [['4-5370', 'Pendapatan Penyediaan Tenaga Kerja', 'income', 'os_rev'], ['4-5375', 'Pendapatan Management Fee', 'income', 'os_fee']],
  event: [['4-5360', 'Pendapatan Event & Katering', 'income', 'event_rev']],
});
const i6S = k => sysAcct(k)?.id || '';
const i6J = (date, memo, lines, extra = {}, alloc = numberAllocator()) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.filter(l => round2(l.debit) || round2(l.credit)).map(l => ({ ...l, debit: round2(l.debit), credit: round2(l.credit) })) });

/* ---------------------------------------------------------
   1. Toko emas & perhiasan
   --------------------------------------------------------- */
const GOLD_KARATS_DEF = [{ code: '24K', purity: 99.9, buyPct: 97 }, { code: '23K', purity: 95.8, buyPct: 95 }, { code: '22K', purity: 91.6, buyPct: 94 }, { code: '18K', purity: 75, buyPct: 90 }, { code: '17K', purity: 70, buyPct: 88 }, { code: '16K', purity: 66.6, buyPct: 85 }, { code: '9K', purity: 37.5, buyPct: 80 }];
const goldCfg = () => ({ karats: GOLD_KARATS_DEF, prices: [], ppnMode: 'besaran', ...(DB.company.gold || {}) });
const goldKarat = code => goldCfg().karats.find(k => k.code === code) || { code, purity: 100, buyPct: 90 };
/* Harga dasar emas murni per gram (24K) yang berlaku pada tanggal tertentu */
const goldBase = (date = todayISO()) => { const P = goldCfg().prices.filter(p => p.date <= date).sort((a, b) => a.date.localeCompare(b.date)); return num(P[P.length - 1]?.price); };
const goldGramPrice = (karat, date) => Math.round(goldBase(date) * goldKarat(karat).purity / 99.9);
const goldBuyGram = (karat, date) => Math.round(goldGramPrice(karat, date) * num(goldKarat(karat).buyPct) / 100);
const goldSellPrice = (p, date) => Math.round(num(p.weight) * goldGramPrice(p.karat, date) + num(p.ongkos));
const goldPpnRate = () => goldCfg().ppnMode === 'besaran' ? round2(num(DB.company.defaultTax ?? 11) * 0.1) : goldCfg().ppnMode === 'none' ? 0 : num(DB.company.defaultTax ?? 11);
function goldStock(date = todayISO()) {
  const by = {};
  for (const p of DB.goldPieces.filter(p => p.status === 'stock')) { const k = by[p.karat] || (by[p.karat] = { karat: p.karat, n: 0, gram: 0, cost: 0, market: 0 }); k.n++; k.gram = round2(k.gram + num(p.weight)); k.cost = round2(k.cost + num(p.cost)); k.market += Math.round(num(p.weight) * goldGramPrice(p.karat, date)); }
  return Object.values(by).sort((a, b) => goldKarat(b.karat).purity - goldKarat(a.karat).purity);
}
/* Penjualan: nota tunai (PPN besaran tertentu) + jurnal HPP keping yang terjual */
function goldSaleOps(pieces, { date, customerId = '', depositAcct, method = 'Tunai', prices = {}, discount = 0 }, alloc = numberAllocator()) {
  const rate = goldPpnRate(), now = new Date().toISOString(), r = { id: uid(), number: alloc('salesReceipt'), date, customerId, depositAcct, method, taxRate: rate, discountPct: 0, currency: HOME_CUR, fxRate: 1, memo: 'Penjualan emas & perhiasan', goldSale: true, created: now,
    lines: pieces.map(p => ({ itemId: '', desc: `${p.code} ${p.name} ${p.karat} ${_nf.format(num(p.weight))} g`, qty: 1, rate: round2(num(prices[p.id] ?? goldSellPrice(p, date))), taxable: rate > 0, incAcct: i6S('gold_rev'), goldId: p.id })) };
  if (num(discount)) r.lines.push({ itemId: '', desc: 'Potongan', qty: 1, rate: -round2(num(discount)), taxable: rate > 0, incAcct: i6S('gold_rev') });
  const cost = round2(sum(pieces, p => num(p.cost))), j = i6J(date, `HPP emas ${r.number}`, [{ acct: i6S('gold_cogs'), debit: cost, credit: 0 }, { acct: i6S('gold_inv'), debit: 0, credit: cost }], { goldSaleId: r.id }, alloc);
  return [{ coll: 'salesReceipts', data: r }, { coll: 'journals', data: j }, ...pieces.map(p => ({ coll: 'goldPieces', data: { ...p, status: 'sold', soldDate: date, saleId: r.id, soldPrice: r.lines.find(l => l.goldId === p.id).rate } }))];
}
/* Buyback dari pelanggan: tidak dikenai PPN, masuk persediaan sebesar harga beli kembali */
function goldBuybackOps({ date, payAcct, name = '', karat, weight, price, code, itemName = '', ongkos = 0 }, alloc = numberAllocator()) {
  const p = { id: uid(), code, name: itemName || 'Perhiasan buyback', karat, weight: round2(num(weight)), cost: round2(num(price)), ongkos: round2(num(ongkos)), status: 'stock', source: 'buyback', date, seller: name, created: new Date().toISOString() };
  const j = i6J(date, `Buyback emas ${code}${name ? ' dari ' + name : ''}`, [{ acct: i6S('gold_inv'), debit: p.cost, credit: 0, desc: `${karat} ${p.weight} g` }, { acct: payAcct, debit: 0, credit: p.cost }], { goldBuyback: p.id }, alloc);
  p.journalId = j.id;
  return [{ coll: 'journals', data: j }, { coll: 'goldPieces', data: p }];
}
/* Pembelian dari pemasok/pabrik: tagihan ke persediaan emas, keping dibuat dengan HPP masing-masing */
function goldPurchaseOps(vendorId, date, pieces, refNo = '') {
  const b = { id: uid(), number: refNo || 'EMS-' + date.replace(/-/g, '') + '-' + (DB.goldPieces.length + 1), refNo, date, dueDate: date, vendorId, taxRate: 0, currency: HOME_CUR, fxRate: 1, memo: `Pembelian emas ${pieces.length} keping`, created: new Date().toISOString(),
    lines: pieces.map(p => ({ itemId: '', acct: i6S('gold_inv'), desc: `${p.code} ${p.name} ${p.karat} ${p.weight} g`, qty: 1, rate: round2(num(p.cost)), taxable: false })) };
  return [{ coll: 'bills', data: b }, ...pieces.map(p => ({ coll: 'goldPieces', data: { id: uid(), status: 'stock', source: 'purchase', date, billId: b.id, created: b.created, ...p, weight: round2(num(p.weight)), cost: round2(num(p.cost)), ongkos: round2(num(p.ongkos)) } }))];
}
function goldMargin(from, to) {
  const S = DB.goldPieces.filter(p => p.status === 'sold' && p.soldDate >= from && p.soldDate <= to), gram = round2(sum(S, p => num(p.weight))), rev = round2(sum(S, p => num(p.soldPrice))), cost = round2(sum(S, p => num(p.cost)));
  return { n: S.length, gram, rev, cost, gp: round2(rev - cost), perGram: gram ? Math.round((rev - cost) / gram) : 0 };
}
function pageGold(params) {
  const head = pageHead('Toko Emas &amp; Perhiasan', '', 'Stok per keping dengan kadar dan berat, harga mengikuti harga emas harian, buyback dari pelanggan, serta laba kotor per gram.') + indTabs('#/gold');
  if (!indOn('gold')) return head + indGate('gold');
  const v = params.v || 'stock', w = can('write'), T = todayISO(), base = goldBase(T), K = goldStock(T), m = goldMargin(T.slice(0, 7) + '-01', T);
  const seg = `<nav class="seg">${[['stock', 'Stok'], ['sold', 'Terjual'], ['price', 'Harga harian']].map(([k, l]) => `<a href="#/gold?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  const top = head + `<div class="filters">${w ? `<button class="btn primary" data-gd-sell>Jual</button><button class="btn" data-gd-buyback>Beli kembali (buyback)</button><button class="btn" data-gd-in>Barang masuk dari pemasok</button>` : ''}${can('admin') ? `<button class="btn" data-gd-price>${icon('gear', 16)} Harga hari ini &amp; kadar</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Harga emas murni / g</span><b>${base ? money(base) : '<span class="neg">belum diisi</span>'}</b></div><div class="kpi"><span>Stok</span><b>${_nf.format(sum(K, k => k.gram))} g</b><small>${sum(K, k => k.n)} keping</small></div><div class="kpi"><span>Nilai pasar vs HPP</span><b>${money(sum(K, k => k.market))}</b><small>HPP ${money(sum(K, k => k.cost))}</small></div><div class="kpi"><span>Laba kotor bulan ini</span><b>${money(m.gp)}</b><small>${money(m.perGram)}/g · ${_nf.format(m.gram)} g</small></div></div>` + seg;
  if (v === 'price') return top + dataTable([{ h: 'Kadar', f: k => `<b>${esc(k.code)}</b>` }, { h: 'Kemurnian', cls: 'num', f: k => k.purity + '%' }, { h: 'Harga jual / g', cls: 'num', f: k => money(goldGramPrice(k.code, T)) }, { h: 'Buyback', cls: 'num', f: k => `${k.buyPct}%` }, { h: 'Harga buyback / g', cls: 'num', f: k => money(goldBuyGram(k.code, T)) }], goldCfg().karats) +
    `<h3>Riwayat harga</h3>` + dataTable([{ h: 'Tanggal', f: p => fmtDate(p.date) }, { h: 'Harga emas murni / g', cls: 'num', f: p => money(p.price) }, { h: 'Sumber', f: p => esc(p.src || '') }], goldCfg().prices.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 30), { empty: 'Belum ada harga.' });
  if (v === 'sold') { const S = DB.goldPieces.filter(p => p.status === 'sold').sort((a, b) => b.soldDate.localeCompare(a.soldDate)).slice(0, 200);
    return top + dataTable([{ h: 'Kode', f: p => esc(p.code) }, { h: 'Barang', f: p => esc(p.name) }, { h: 'Kadar', f: p => esc(p.karat) }, { h: 'Berat', cls: 'num', f: p => _nf.format(num(p.weight)) + ' g' }, { h: 'Tanggal jual', f: p => fmtDate(p.soldDate) }, { h: 'Harga jual', cls: 'num', f: p => money(p.soldPrice) }, { h: 'HPP', cls: 'num', f: p => money(p.cost) }, { h: 'Laba', cls: 'num', f: p => money(round2(num(p.soldPrice) - num(p.cost))) }], S, { empty: 'Belum ada penjualan.' }); }
  const P = DB.goldPieces.filter(p => p.status === 'stock').sort((a, b) => String(a.code).localeCompare(String(b.code)));
  return top + `<div class="grid g4">${K.map(k => `<div class="card"><b>${esc(k.karat)}</b><div>${k.n} keping · ${_nf.format(k.gram)} g</div><div class="muted small">HPP ${money(k.cost)} · pasar ${money(k.market)}</div></div>`).join('')}</div>` +
    dataTable([{ h: 'Kode', f: p => `<b>${esc(p.code)}</b>` }, { h: 'Barang', f: p => esc(p.name) + (p.source === 'buyback' ? ' <span class="pill">buyback</span>' : '') }, { h: 'Kadar', f: p => esc(p.karat) }, { h: 'Berat', cls: 'num', f: p => _nf.format(num(p.weight)) + ' g' }, { h: 'HPP', cls: 'num', f: p => money(p.cost) }, { h: 'Ongkos', cls: 'num', f: p => money(p.ongkos) }, { h: 'Harga jual hari ini', cls: 'num', f: p => base ? money(goldSellPrice(p, T)) : '—' }], P, { empty: 'Belum ada stok.' }) +
    `<p class="muted small">Harga jual = berat × harga per gram kadar (harga emas murni × kemurnian) + ongkos. Penjualan perhiasan oleh pengusaha emas perhiasan dikenai PPN besaran tertentu ${goldPpnRate()}% dari harga jual; pembelian kembali dari konsumen tidak dikenai PPN.</p>`;
}
function openGoldPrice() {
  const c = goldCfg();
  const m = openModal({ title: 'Harga emas & kadar', size: 'lg', body: `<form data-gpf2 onsubmit="return false"><div class="grid g3">${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Harga emas murni (24K) per gram', `<input class="input num" type="number" name="price" value="${goldBase() || ''}">`)}${field('Sumber', `<input class="input" name="src" placeholder="Antam / pasar">`)}</div>
    ${field('PPN penjualan', `<select class="input" name="ppnMode">${[['besaran', 'Besaran tertentu 1,1% (PMK 48/2023)'], ['normal', 'PPN normal'], ['none', 'Tanpa PPN']].map(([k, l]) => `<option value="${k}" ${c.ppnMode === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
    <table class="table compact"><thead><tr><th>Kadar</th><th>Kemurnian (%)</th><th>Buyback (% dari harga jual/g)</th></tr></thead><tbody>${c.karats.map(k => `<tr data-k><td><input class="input" name="code" value="${esc(k.code)}"></td><td><input class="input num" type="number" step="any" name="purity" value="${k.purity}"></td><td><input class="input num" type="number" step="any" name="buyPct" value="${k.buyPct}"></td></tr>`).join('')}</tbody></table></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-gpf2]', m.el);
  $('[data-ok]', m.el).onclick = async () => {
    const pr = num(f.price.value); if (!(pr > 0)) return toast('Isi harga', 'err');
    const prices = [...c.prices.filter(p => p.date !== f.date.value), { date: f.date.value, price: pr, src: f.src.value.trim() }].sort((a, b) => a.date.localeCompare(b.date)).slice(-400);
    const karats = $$('tr[data-k]', f).map(tr => ({ code: $('[name=code]', tr).value.trim(), purity: num($('[name=purity]', tr).value), buyPct: num($('[name=buyPct]', tr).value) })).filter(k => k.code && k.purity);
    try { await saveCompany({ ...DB.company, gold: { ...c, prices, karats, ppnMode: f.ppnMode.value } }); m.close(); toast('Harga disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
const goldKaratSel = (name, v = '22K') => `<select class="input" name="${name}">${goldCfg().karats.map(k => `<option ${k.code === v ? 'selected' : ''}>${esc(k.code)}</option>`).join('')}</select>`;
function openGoldIn() {
  const row = () => `<tr data-gi><td><input class="input" name="code" placeholder="Kode/tag"></td><td><input class="input" name="name" placeholder="Cincin, kalung…"></td><td>${goldKaratSel('karat')}</td><td><input class="input num" type="number" step="any" name="weight"></td><td><input class="input num" type="number" name="cost"></td><td><input class="input num" type="number" name="ongkos"></td></tr>`;
  const m = openModal({ title: 'Barang masuk dari pemasok', size: 'xl', body: `<form data-gif onsubmit="return false"><div class="grid g3">${field('Pemasok', `<select class="input" name="vendorId">${options(DB.vendors, '', { blank: '— Pilih —' })}</select>`)}${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('No. nota pemasok', `<input class="input" name="refNo">`)}</div>
    <table class="table compact"><thead><tr><th>Kode</th><th>Nama</th><th>Kadar</th><th>Berat (g)</th><th>HPP</th><th>Ongkos jual</th></tr></thead><tbody data-gis>${row()}${row()}</tbody></table><button type="button" class="btn sm" data-gi-add>${icon('plus', 14)} Keping</button></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-gif]', m.el); $('[data-gi-add]', f).onclick = () => $('[data-gis]', f).insertAdjacentHTML('beforeend', row());
  $('[data-ok]', m.el).onclick = async () => {
    const P = $$('tr[data-gi]', f).map(tr => { const q = n => $(`[name=${n}]`, tr).value; return { code: q('code').trim(), name: q('name').trim(), karat: q('karat'), weight: num(q('weight')), cost: num(q('cost')), ongkos: num(q('ongkos')) }; }).filter(p => p.code && p.weight > 0);
    if (!f.vendorId.value) return toast('Pilih pemasok', 'err'); if (!P.length) return toast('Isi keping', 'err');
    const dup = P.find(p => DB.goldPieces.some(g => g.code === p.code && g.status === 'stock')); if (dup) return toast('Kode ' + dup.code + ' sudah ada di stok', 'err'); if (!await closeGuard([f.date.value])) return;
    try { await commitBatch(goldPurchaseOps(f.vendorId.value, f.date.value, P, f.refNo.value.trim()), 'Barang masuk emas'); m.close(); toast(P.length + ' keping masuk'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openGoldSell() {
  const T = todayISO(), P = DB.goldPieces.filter(p => p.status === 'stock');
  if (!goldBase(T)) return toast('Isi harga emas hari ini dulu', 'err');
  const m = openModal({ title: 'Jual emas & perhiasan', size: 'lg', body: `<form data-gsf onsubmit="return false"><div class="grid g3">${field('Pindai / ketik kode', `<input class="input" data-gs-code list="gdcodes" placeholder="Kode tag"><datalist id="gdcodes">${P.map(p => `<option value="${esc(p.code)}">${esc(p.name)} ${p.karat} ${p.weight} g</option>`).join('')}</datalist>`)}${field('Pelanggan (opsional)', `<select class="input" name="customerId">${options(DB.customers, '', { blank: '— Umum —' })}</select>`)}${field('Bayar ke', acctSel('depositAcct', firstBank(), a => a.type === 'bank'))}</div>
    <table class="table compact"><thead><tr><th>Kode</th><th>Barang</th><th>Berat</th><th>Harga / g</th><th>Ongkos</th><th>Harga</th><th></th></tr></thead><tbody data-gss></tbody></table>${field('Potongan', `<input class="input num" type="number" name="discount" value="0">`)}<p class="small" data-gs-sum></p></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan &amp; cetak nota</button>' });
  const f = $('[data-gsf]', m.el), picked = [];
  const draw = () => { $('[data-gss]', f).innerHTML = picked.map(p => `<tr data-pid="${p.id}"><td>${esc(p.code)}</td><td>${esc(p.name)} ${esc(p.karat)}</td><td class="num">${_nf.format(p.weight)} g</td><td class="num">${money(goldGramPrice(p.karat, T))}</td><td class="num">${money(p.ongkos)}</td><td><input class="input num" type="number" name="price" value="${goldSellPrice(p, T)}" style="width:130px"></td><td><button type="button" class="btn sm" data-gs-rm="${p.id}">×</button></td></tr>`).join(''); sm(); };
  const sm = () => { const s = sum($$('[name=price]', f), i => num(i.value)) - num(f.discount.value), ppn = Math.round(s * goldPpnRate() / 100); $('[data-gs-sum]', f).innerHTML = `${picked.length} keping · ${_nf.format(sum(picked, p => num(p.weight)))} g · harga ${money(s)} + PPN ${goldPpnRate()}% ${money(ppn)} = <b>${money(s + ppn)}</b>`; };
  $('[data-gs-code]', f).addEventListener('change', e => { const code = e.target.value.trim(); if (!code) return; const p = P.find(x => x.code === code); if (!p) return toast('Kode tidak ada di stok', 'err'); if (!picked.includes(p)) picked.push(p); e.target.value = ''; draw(); });
  f.addEventListener('click', e => { const b = e.target.closest('[data-gs-rm]'); if (b) { picked.splice(picked.findIndex(p => p.id === b.dataset.gsRm), 1); draw(); } });
  f.addEventListener('input', sm); draw();
  $('[data-ok]', m.el).onclick = async () => {
    if (!picked.length) return toast('Pilih keping', 'err'); if (!await closeGuard([T])) return;
    const prices = Object.fromEntries($$('tr[data-pid]', f).map(tr => [tr.dataset.pid, num($('[name=price]', tr).value)]));
    const ops = goldSaleOps(picked, { date: T, customerId: f.customerId.value, depositAcct: f.depositAcct.value, prices, discount: num(f.discount.value) });
    try { await commitBatch(ops, 'Penjualan emas'); m.close(); toast('Nota ' + ops[0].data.number + ' dibuat'); printDoc('salesReceipt', ops[0].data.id); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openGoldBuyback() {
  const T = todayISO();
  if (!goldBase(T)) return toast('Isi harga emas hari ini dulu', 'err');
  const m = openModal({ title: 'Beli kembali dari pelanggan', body: `<form data-gbf2 onsubmit="return false"><div class="grid g2">${field('Nama penjual', `<input class="input" name="name">`)}${field('No. surat / nota asal', `<input class="input" name="ref">`)}${field('Barang', `<input class="input" name="itemName" placeholder="Gelang">`)}${field('Kadar', goldKaratSel('karat'))}${field('Berat (g)', `<input class="input num" type="number" step="any" name="weight">`)}${field('Potongan kondisi (%)', `<input class="input num" type="number" step="any" name="cut" value="0">`)}
    ${field('Harga beli kembali', `<input class="input num" type="number" name="price">`)}${field('Dibayar dari', acctSel('payAcct', firstBank(), a => a.type === 'bank'))}${field('Kode tag baru', `<input class="input" name="code" value="BB-${String(DB.goldPieces.filter(p => p.source === 'buyback').length + 1).padStart(4, '0')}">`)}</div><p class="muted small" data-gb-sum></p></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-gbf2]', m.el); let touched = false;
  const sm = () => { const g = goldBuyGram(f.karat.value, T), v = Math.round(num(f.weight.value) * g * (1 - num(f.cut.value) / 100)); if (!touched) f.price.value = v || ''; $('[data-gb-sum]', f).textContent = `Harga buyback ${f.karat.value}: ${money(g)}/g (${goldKarat(f.karat.value).buyPct}% dari harga jual ${money(goldGramPrice(f.karat.value, T))}/g).`; };
  f.addEventListener('input', e => { if (e.target.name === 'price') touched = true; sm(); }); f.addEventListener('change', sm); sm();
  $('[data-ok]', m.el).onclick = async () => {
    if (!(num(f.weight.value) > 0) || !(num(f.price.value) > 0)) return toast('Isi berat dan harga', 'err'); if (DB.goldPieces.some(g => g.code === f.code.value.trim() && g.status === 'stock')) return toast('Kode sudah dipakai', 'err'); if (!await closeGuard([T])) return;
    try { await commitBatch(goldBuybackOps({ date: T, payAcct: f.payAcct.value, name: f.name.value.trim(), karat: f.karat.value, weight: num(f.weight.value), price: num(f.price.value), code: f.code.value.trim(), itemName: f.itemName.value.trim() }), 'Buyback emas'); m.close(); toast('Buyback dicatat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

/* ---------------------------------------------------------
   2. Penyedia tenaga kerja (outsourcing)
   --------------------------------------------------------- */
const osActive = (c, per) => (c.placements || []).filter(p => (!p.from || p.from.slice(0, 7) <= per) && (!p.to || p.to.slice(0, 7) >= per));
/* Biaya tenaga kerja kontrak pada periode: gaji bruto + iuran BPJS perusahaan dari penggajian */
function osLabor(c, per) {
  const ids = new Set(osActive(c, per).map(p => p.employeeId)), rows = [];
  for (const run of DB.payruns.filter(r => r.period === per)) for (const l of run.lines || []) if (ids.has(l.employeeId)) rows.push({ employeeId: l.employeeId, name: l.name || byId('employees', l.employeeId)?.name || '', gross: num(l.gross), employer: num(l.employer) });
  return { rows, gross: round2(sum(rows, r => r.gross)), employer: round2(sum(rows, r => r.employer)), total: round2(sum(rows, r => r.gross + r.employer)), heads: ids.size };
}
function osBill(c, per) {
  const L = osLabor(c, per), extra = round2(num(c.extraPerHead) * L.heads), base = round2(L.total + extra), fee = c.feeKind === 'head' ? round2(num(c.fee) * L.heads) : Math.round(base * num(c.fee) / 100);
  const rate = num(DB.company.defaultTax ?? 11), ppn = Math.round(fee * rate / 100), pph23 = Math.round(fee * 2 / 100);
  return { ...L, extra, base, fee, ppn, pph23, total: round2(base + fee + ppn), net: round2(base + fee + ppn - pph23) };
}
/* Faktur bulanan: penggantian biaya tenaga kerja (tanpa PPN) + management fee (PPN; PPh 23 dipotong klien atas fee) */
function osBillOps(c, per, date, alloc = numberAllocator()) {
  const b = osBill(c, per), rate = num(DB.company.defaultTax ?? 11), lines = [
    { itemId: '', desc: `Biaya tenaga kerja ${periodName(per)} — gaji & tunjangan ${b.heads} orang`, qty: 1, rate: b.gross, taxable: false, incAcct: i6S('os_rev') },
    { itemId: '', desc: `Iuran BPJS bagian perusahaan ${periodName(per)}`, qty: 1, rate: b.employer, taxable: false, incAcct: i6S('os_rev') },
    ...(b.extra ? [{ itemId: '', desc: c.extraLabel || 'Biaya lain per orang (seragam, THR, kompensasi)', qty: b.heads, rate: num(c.extraPerHead), taxable: false, incAcct: i6S('os_rev') }] : []),
    { itemId: '', desc: `Management fee ${c.feeKind === 'head' ? money(c.fee) + '/orang' : num(c.fee) + '%'}`, qty: 1, rate: b.fee, taxable: true, incAcct: i6S('os_fee') }].filter(l => round2(l.rate));
  return [{ coll: 'invoices', data: indInvoice(c.customerId, date, lines, { taxRate: rate, osContractId: c.id, osPeriod: per, terms: num(c.terms) || 14, dueDate: addDays(date, num(c.terms) || 14), memo: `${c.number} · ${c.name} · ${periodName(per)}`, projectId: c.projectId || '' }, alloc) }];
}
function osProfit(c, from, to) {
  const inv = DB.invoices.filter(i => i.osContractId === c.id && i.date >= from && i.date <= to), rev = round2(sum(inv, i => salesTotals(i).dpp)), pers = [...new Set(inv.map(i => i.osPeriod))];
  const cost = round2(sum(pers, p => osLabor(c, p).total)), fee = round2(sum(inv, i => sum((i.lines || []).filter(l => l.incAcct === i6S('os_fee')), l => lineAmount(l))));
  return { rev, cost, fee, gp: round2(rev - cost), pct: rev ? (rev - cost) / rev * 100 : 0 };
}
function pageOutsourcing(params) {
  const head = pageHead('Penyedia Tenaga Kerja', '', 'Kontrak dengan klien, penempatan karyawan, dan tagihan bulanan yang diambil langsung dari penggajian: penggantian gaji & BPJS tanpa PPN, management fee dengan PPN dan PPh 23 dipotong klien.') + indTabs('#/outsourcing');
  if (!indOn('outsource')) return head + indGate('outsource');
  const w = can('write'), per = params.p || todayISO().slice(0, 7), C = DB.osContracts.filter(c => c.status !== 'ended'), Y = per.slice(0, 4);
  return head + `<div class="filters">${w ? `<button class="btn primary" data-os>${icon('plus', 16)} Kontrak baru</button>` : ''}<label>Periode <input class="input" type="month" value="${per}" data-os-per></label></div>` +
    `<div class="kpis row"><div class="kpi"><span>Tenaga kerja ditempatkan</span><b>${sum(C, c => osActive(c, per).length)}</b></div><div class="kpi"><span>Tagihan ${periodName(per)}</span><b>${money(sum(C, c => osBill(c, per).total))}</b></div><div class="kpi"><span>Management fee ${periodName(per)}</span><b>${money(sum(C, c => osBill(c, per).fee))}</b></div></div>` +
    dataTable([{ h: 'Kontrak', f: c => `<a href="#" data-os="${c.id}"><b>${esc(c.number)}</b> ${esc(c.name)}</a><div class="muted small">${esc(partyName('customer', c.customerId))} · ${fmtDate(c.from)}–${fmtDate(c.to)}</div>` }, { h: 'Orang', cls: 'num', f: c => osActive(c, per).length },
      { h: 'Biaya tenaga kerja', cls: 'num', f: c => { const b = osBill(c, per); return b.rows.length ? money(b.base) : `<span class="muted small">${b.heads ? 'penggajian belum diproses' : '—'}</span>`; } }, { h: 'Fee', cls: 'num', f: c => money(osBill(c, per).fee) }, { h: 'Total + PPN', cls: 'num', f: c => money(osBill(c, per).total) },
      { h: `Laba ${Y}`, cls: 'num', f: c => { const p = osProfit(c, Y + '-01-01', Y + '-12-31'); return p.rev ? `${money(p.gp)} <span class="muted small">(${p.pct.toFixed(1)}%)</span>` : '—'; } },
      { h: '', f: c => { const inv = DB.invoices.find(i => i.osContractId === c.id && i.osPeriod === per); return inv ? `<a href="#" data-open="invoice" data-id="${inv.id}">${esc(inv.number)}</a>` : w && osBill(c, per).rows.length ? `<button class="btn sm primary" data-os-bill="${c.id}|${per}">Tagih ${periodName(per)}</button>` : ''; } }], C, { empty: 'Belum ada kontrak.' }) +
    '<p class="muted small">PPN dan PPh 23 (2%) hanya dikenakan atas management fee bila faktur memisahkan penggantian gaji dan fee, sesuai kontrak. Biaya tenaga kerja dihitung dari penggajian periode yang sama: proses penggajian lebih dulu sebelum menagih.</p>';
}
function openOsContract(id) {
  const c = id ? structuredClone(byId('osContracts', id)) : { number: 'PKS-' + String(DB.osContracts.length + 1).padStart(3, '0'), name: '', customerId: DB.customers[0]?.id || '', from: todayISO().slice(0, 7) + '-01', to: '', feeKind: 'pct', fee: 10, extraPerHead: 0, extraLabel: '', terms: 14, placements: [], status: 'active' };
  const E = DB.employees.filter(e => e.active !== false), on = new Map((c.placements || []).map(p => [p.employeeId, p]));
  const m = openModal({ title: id ? c.number + ' · ' + c.name : 'Kontrak penyediaan tenaga kerja', size: 'lg', body: `<form data-osf onsubmit="return false"><div class="grid g3">${field('No. PKS', `<input class="input" name="number" value="${esc(c.number)}">`)}${field('Nama pekerjaan *', `<input class="input" name="name" value="${esc(c.name)}" placeholder="Satpam & cleaning service">`)}${field('Klien', `<select class="input" name="customerId">${options(DB.customers, c.customerId)}</select>`)}
    ${field('Mulai', `<input class="input" type="date" name="from" value="${c.from}">`)}${field('Berakhir', `<input class="input" type="date" name="to" value="${c.to || ''}">`)}${field('Termin (hari)', `<input class="input num" type="number" name="terms" value="${c.terms}">`)}
    ${field('Jenis fee', `<select class="input" name="feeKind"><option value="pct" ${c.feeKind === 'pct' ? 'selected' : ''}>% dari biaya tenaga kerja</option><option value="head" ${c.feeKind === 'head' ? 'selected' : ''}>Rp per orang per bulan</option></select>`)}${field('Fee', `<input class="input num" type="number" step="any" name="fee" value="${c.fee}">`)}${field('Biaya lain per orang / bulan', `<input class="input num" type="number" name="extraPerHead" value="${num(c.extraPerHead) || ''}" placeholder="seragam, cadangan THR">`)}</div>
    <h4>Penempatan</h4><table class="table compact"><thead><tr><th></th><th>Karyawan</th><th>Mulai</th><th>Selesai</th></tr></thead><tbody>${E.map(e => { const p = on.get(e.id); return `<tr data-pl="${e.id}"><td><input type="checkbox" ${p ? 'checked' : ''}></td><td>${esc(e.name)}${e.position ? ` <span class="muted small">${esc(e.position)}</span>` : ''}</td><td><input class="input" type="date" name="pf" value="${p?.from || c.from}"></td><td><input class="input" type="date" name="pt" value="${p?.to || ''}"></td></tr>`; }).join('') || '<tr><td colspan="4" class="muted">Belum ada karyawan.</td></tr>'}</tbody></table></form>`,
    footer: `${id ? `<button class="btn" data-os-end>Akhiri kontrak</button>` : ''}<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>` });
  const f = $('[data-osf]', m.el);
  const val = () => ({ ...c, id: id || uid(), number: f.number.value.trim(), name: f.name.value.trim(), customerId: f.customerId.value, from: f.from.value, to: f.to.value, terms: num(f.terms.value), feeKind: f.feeKind.value, fee: num(f.fee.value), extraPerHead: num(f.extraPerHead.value),
    placements: $$('tr[data-pl]', f).filter(tr => $('input[type=checkbox]', tr).checked).map(tr => ({ employeeId: tr.dataset.pl, from: $('[name=pf]', tr).value, to: $('[name=pt]', tr).value })) });
  $('[data-os-end]', m.el)?.addEventListener('click', async () => { if (!confirm('Akhiri kontrak ini?')) return; try { await commitBatch([{ coll: 'osContracts', data: { ...val(), status: 'ended', to: f.to.value || todayISO() } }], 'Kontrak berakhir'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } });
  $('[data-ok]', m.el).onclick = async () => {
    const x = val(); if (!x.name || !x.customerId) return toast('Isi nama pekerjaan dan klien', 'err');
    const clash = x.placements.find(p => DB.osContracts.some(o => o.id !== x.id && o.status !== 'ended' && (o.placements || []).some(q => q.employeeId === p.employeeId && (!q.to || !p.from || q.to >= p.from) && (!p.to || !q.from || p.to >= q.from))));
    if (clash && !confirm(`${byId('employees', clash.employeeId)?.name} juga ditempatkan di kontrak lain pada periode yang sama. Lanjutkan?`)) return;
    const ops = []; if (!x.projectId) { const p = newProject(`${x.number} ${x.name}`); ops.push({ coll: 'classes', data: p }); x.projectId = p.id; }
    ops.push({ coll: 'osContracts', data: x });
    try { await commitBatch(ops, 'Kontrak outsourcing'); m.close(); toast('Disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

/* ---------------------------------------------------------
   3. Event organizer & katering
   --------------------------------------------------------- */
const EV_KIND = { event: 'Event / MICE', wedding: 'Pernikahan', catering: 'Katering' };
const EV_ST = { quote: 'Penawaran', confirmed: 'Terkonfirmasi', done: 'Selesai', lost: 'Batal' };
const EV_CAT = ['Venue', 'Makanan & minuman', 'Dekorasi', 'Sound & lighting', 'Talent & MC', 'Dokumentasi', 'Transportasi', 'Tenaga kerja', 'Lain-lain'];
const evPax = e => num(e.actualPax) || num(e.pax);
/* Nilai kontrak: katering = pax × harga per pax (pax aktual bila sudah final); event = jumlah harga jual anggaran */
const evValue = e => e.kind === 'catering' ? round2(evPax(e) * num(e.perPax) + sum(e.budget || [], b => num(b.sell))) : round2(sum(e.budget || [], b => num(b.sell)));
const evBudgetCost = e => round2(sum(e.budget || [], b => num(b.qty || 1) * num(b.cost)) + (e.kind === 'catering' ? evPax(e) * num(e.costPerPax) : 0));
const evBilled = e => round2(sum(DB.invoices.filter(i => i.eventId === e.id), i => salesTotals(i).subtotal));
const evTax = e => e.kind === 'catering' && sysAcct('pbjt') ? { rate: num(e.pbjtRate ?? DB.company.pbjt?.rate ?? 10), taxKind: 'pbjt' } : { rate: num(DB.company.defaultTax ?? 11), taxKind: '' };
function evActual(e) {
  const by = {};
  for (const x of ledger().filter(x => x.proj === e.projectId && e.projectId && ['cogs', 'expense', 'oe'].includes(getAcct(x.acct)?.type))) by[x.acct] = round2((by[x.acct] || 0) + x.dr - x.cr);
  const cost = round2(sum(Object.values(by), v => v)), val = evValue(e);
  return { by, cost, margin: round2(val - cost), pct: val ? (val - cost) / val * 100 : 0, budget: evBudgetCost(e), variance: round2(cost - evBudgetCost(e)) };
}
function evBillOps(e, { date, amount, desc }, alloc = numberAllocator()) {
  const t = evTax(e);
  return [{ coll: 'invoices', data: indInvoice(e.customerId, date, [{ itemId: '', desc, qty: 1, rate: round2(num(amount)), taxable: t.rate > 0, incAcct: i6S('event_rev'), projectId: e.projectId }], { taxRate: t.rate, ...(t.taxKind ? { taxKind: t.taxKind } : {}), eventId: e.id, projectId: e.projectId, memo: `${e.number} — ${e.name} (${fmtDate(e.date)})` }, alloc) }];
}
function pageEvents(params) {
  const head = pageHead('Event Organizer &amp; Katering', '', 'Dari penawaran sampai laporan laba per acara: anggaran biaya per kategori, DP dan pelunasan (katering mengikuti pax aktual), biaya vendor yang ditandai ke acara, serta anggaran vs realisasi.') + indTabs('#/events');
  if (!indOn('event')) return head + indGate('event');
  const w = can('write'), T = todayISO(), st = params.st || 'active', E = DB.eventJobs.filter(e => st === 'all' || (st === 'active' ? ['quote', 'confirmed'].includes(e.status) : e.status === st)).sort((a, b) => a.date.localeCompare(b.date));
  const up = DB.eventJobs.filter(e => e.status === 'confirmed' && e.date >= T && e.date <= addDays(T, 30));
  return head + `<div class="filters">${w ? `<button class="btn primary" data-ev>${icon('plus', 16)} Acara baru</button>` : ''}<nav class="seg">${[['active', 'Aktif'], ['done', 'Selesai'], ['lost', 'Batal'], ['all', 'Semua']].map(([k, l]) => `<a href="#/events?st=${k}" class="${st === k ? 'active' : ''}">${l}</a>`).join('')}</nav></div>` +
    `<div class="kpis row"><div class="kpi"><span>Acara 30 hari ke depan</span><b>${up.length}</b><small>${money(sum(up, evValue))}</small></div><div class="kpi"><span>Penawaran terbuka</span><b>${DB.eventJobs.filter(e => e.status === 'quote').length}</b></div><div class="kpi"><span>Belum ditagih (terkonfirmasi)</span><b>${money(sum(DB.eventJobs.filter(e => e.status === 'confirmed'), e => Math.max(0, evValue(e) - evBilled(e))))}</b></div></div>` +
    dataTable([{ h: 'Acara', f: e => `<a href="#" data-ev="${e.id}"><b>${esc(e.number)}</b> ${esc(e.name)}</a><div class="muted small">${EV_KIND[e.kind]} · ${esc(partyName('customer', e.customerId))}${e.venue ? ' · ' + esc(e.venue) : ''}</div>` }, { h: 'Tanggal', f: e => fmtDate(e.date) + (e.status === 'confirmed' && e.date < T ? ' <span class="pill">sudah lewat</span>' : '') },
      { h: 'Pax', cls: 'num', f: e => e.pax ? (e.actualPax ? `${_nf.format(e.actualPax)} <span class="muted small">/${_nf.format(e.pax)}</span>` : _nf.format(e.pax)) : '—' }, { h: 'Nilai', cls: 'num', f: e => money(evValue(e)) }, { h: 'Ditagih', cls: 'num', f: e => money(evBilled(e)) },
      { h: 'Biaya aktual / anggaran', cls: 'num', f: e => { const a = evActual(e); return `${money(a.cost)} <span class="muted small">/ ${money(a.budget)}</span>${a.variance > 0 && a.cost ? `<div class="neg small">+${money(a.variance)}</div>` : ''}`; } },
      { h: 'Margin', cls: 'num', f: e => { const a = evActual(e); return a.cost ? `${money(a.margin)} <span class="muted small">(${a.pct.toFixed(0)}%)</span>` : `<span class="muted">est. ${money(evValue(e) - evBudgetCost(e))}</span>`; } },
      { h: '', f: e => !w ? '' : e.status === 'quote' ? `<button class="btn sm primary" data-ev-ok="${e.id}">Konfirmasi</button> <button class="btn sm" data-ev-lost="${e.id}">Batal</button>` : e.status === 'confirmed' ? `<button class="btn sm" data-ev-bill="${e.id}">${evBilled(e) ? 'Pelunasan' : 'Tagih DP'}</button> <button class="btn sm" data-ev-done="${e.id}">Selesai</button>` : `<span class="pill ${e.status === 'done' ? 'st-paid' : ''}">${EV_ST[e.status]}</span>` }], E, { empty: 'Belum ada acara.' }) +
    '<p class="muted small">Biaya aktual dibaca dari tagihan & pengeluaran yang ditandai proyek acara (dibuat otomatis saat konfirmasi). Katering dikenai PBJT makanan & minuman (pajak daerah), bukan PPN; jasa EO dikenai PPN.</p>';
}
function openEvent(id) {
  const e = id ? structuredClone(byId('eventJobs', id)) : { number: 'EV-' + String(DB.eventJobs.length + 1).padStart(4, '0'), name: '', kind: 'event', customerId: DB.customers[0]?.id || '', date: addDays(todayISO(), 30), venue: '', pax: 0, perPax: 0, costPerPax: 0, dpPct: 50, budget: EV_CAT.slice(0, 4).map(c => ({ cat: c, desc: '', qty: 1, cost: 0, sell: 0 })), status: 'quote' };
  const brow = b => `<tr data-bg><td><select class="input" name="cat">${EV_CAT.map(c => `<option ${c === b.cat ? 'selected' : ''}>${c}</option>`).join('')}</select></td><td><input class="input" name="desc" value="${esc(b.desc || '')}"></td><td><input class="input num" type="number" step="any" name="qty" value="${num(b.qty) || 1}" style="width:70px"></td><td><input class="input num" type="number" name="cost" value="${num(b.cost) || ''}"></td><td><input class="input num" type="number" name="sell" value="${num(b.sell) || ''}"></td></tr>`;
  const m = openModal({ title: id ? `${e.number} · ${e.name}` : 'Acara baru', size: 'xl', body: `<form data-evf onsubmit="return false"><div class="grid g4">${field('No.', `<input class="input" name="number" value="${esc(e.number)}">`)}${field('Nama acara *', `<input class="input" name="name" value="${esc(e.name)}" placeholder="Gathering tahunan">`)}${field('Jenis', `<select class="input" name="kind">${Object.entries(EV_KIND).map(([k, l]) => `<option value="${k}" ${e.kind === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}${field('Klien', `<select class="input" name="customerId">${options(DB.customers, e.customerId)}</select>`)}
    ${field('Tanggal acara', `<input class="input" type="date" name="date" value="${e.date}">`)}${field('Lokasi', `<input class="input" name="venue" value="${esc(e.venue || '')}">`)}${field('Pax (perkiraan)', `<input class="input num" type="number" name="pax" value="${num(e.pax) || ''}">`)}${field('Pax aktual', `<input class="input num" type="number" name="actualPax" value="${num(e.actualPax) || ''}">`)}
    ${field('Harga per pax (katering)', `<input class="input num" type="number" name="perPax" value="${num(e.perPax) || ''}">`)}${field('Biaya bahan per pax', `<input class="input num" type="number" name="costPerPax" value="${num(e.costPerPax) || ''}">`)}${field('DP (%)', `<input class="input num" type="number" name="dpPct" value="${num(e.dpPct)}">`)}</div>
    <h4>Anggaran</h4><table class="table compact"><thead><tr><th>Kategori</th><th>Keterangan / vendor</th><th>Qty</th><th>Biaya satuan</th><th>Harga jual (total)</th></tr></thead><tbody data-bgs>${(e.budget || []).map(brow).join('')}</tbody></table><button type="button" class="btn sm" data-bg-add>${icon('plus', 14)} Baris</button><p class="small" data-evs></p>
    ${id && e.projectId ? `<h4>Realisasi biaya per akun</h4>${Object.entries(evActual(e).by).map(([a, v]) => `<div class="small">${esc(acctLabel(getAcct(a)))}: ${money(v)}</div>`).join('') || '<p class="muted small">Belum ada biaya bertanda proyek acara ini.</p>'}` : ''}</form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-evf]', m.el);
  const val = () => ({ ...e, number: f.number.value.trim(), name: f.name.value.trim(), kind: f.kind.value, customerId: f.customerId.value, date: f.date.value, venue: f.venue.value.trim(), pax: num(f.pax.value), actualPax: num(f.actualPax.value), perPax: num(f.perPax.value), costPerPax: num(f.costPerPax.value), dpPct: num(f.dpPct.value),
    budget: $$('tr[data-bg]', f).map(tr => ({ cat: $('[name=cat]', tr).value, desc: $('[name=desc]', tr).value.trim(), qty: num($('[name=qty]', tr).value) || 1, cost: num($('[name=cost]', tr).value), sell: num($('[name=sell]', tr).value) })).filter(b => b.cost || b.sell || b.desc) });
  const sm = () => { const x = val(), v = evValue(x), c = evBudgetCost(x), t = evTax(x); $('[data-evs]', f).innerHTML = `Nilai ${money(v)} + ${t.taxKind ? 'PBJT' : 'PPN'} ${t.rate}% · anggaran biaya ${money(c)} · <b>margin ${money(v - c)}${v ? ` (${Math.round((v - c) / v * 100)}%)` : ''}</b> · DP ${money(Math.round(v * x.dpPct / 100))}`; };
  f.addEventListener('input', sm); f.addEventListener('change', sm); $('[data-bg-add]', f).onclick = () => { $('[data-bgs]', f).insertAdjacentHTML('beforeend', brow({ cat: 'Lain-lain' })); }; sm();
  $('[data-ok]', m.el).onclick = async () => {
    const x = val(); if (!x.name || !x.customerId) return toast('Isi nama acara dan klien', 'err');
    try { await commitBatch([{ coll: 'eventJobs', data: { ...x, id: id || uid() } }], 'Acara'); m.close(); toast('Disimpan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  };
}
async function evConfirm(id) {
  const e = byId('eventJobs', id), p = newProject(`${e.number} ${e.name}`);
  await commitBatch([{ coll: 'classes', data: p }, { coll: 'eventJobs', data: { ...e, status: 'confirmed', confirmed: todayISO(), projectId: p.id } }], 'Acara dikonfirmasi'); toast('Acara dikonfirmasi; tandai tagihan vendor dengan proyek ' + p.name); refresh();
}
function openEventBill(id) {
  const e = byId('eventJobs', id), v = evValue(e), b = evBilled(e), final = b > 0, amt = final ? round2(v - b) : Math.round(v * num(e.dpPct) / 100);
  const m = openModal({ title: (final ? 'Pelunasan · ' : 'Tagih DP · ') + e.number, body: `<form data-ebf onsubmit="return false"><div class="grid g2">${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Jumlah (DPP)', `<input class="input num" type="number" name="amount" value="${amt}">`)}</div>
    <p class="muted small">Nilai acara ${money(v)}${e.kind === 'catering' ? ` (${_nf.format(evPax(e))} pax${e.actualPax ? ' aktual' : ''} × ${money(e.perPax)})` : ''}; sudah ditagih ${money(b)}. ${final && e.kind === 'catering' && !e.actualPax ? 'Isi pax aktual di data acara sebelum pelunasan.' : ''}</p></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Buat faktur</button>' });
  const f = $('[data-ebf]', m.el);
  $('[data-ok]', m.el).onclick = async () => {
    if (!(num(f.amount.value) > 0)) return toast('Isi jumlah', 'err'); if (!await closeGuard([f.date.value])) return;
    const ops = evBillOps(e, { date: f.date.value, amount: num(f.amount.value), desc: `${final ? 'Pelunasan' : `DP ${num(e.dpPct)}%`} · ${e.name} (${fmtDate(e.date)})` });
    try { await commitBatch(ops, 'Faktur acara'); m.close(); toast('Faktur ' + ops[0].data.number + ' dibuat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  };
}

CLICK_EXT.push(
  ['[data-gd-price]', (x, e, { A }) => A(openGoldPrice)],
  ['[data-gd-in]', (x, e, { W }) => W(openGoldIn)],
  ['[data-gd-sell]', (x, e, { W }) => W(openGoldSell)],
  ['[data-gd-buyback]', (x, e, { W }) => W(openGoldBuyback)],
  ['[data-os-bill]', (x, e, { W }) => W(async () => { const [id, per] = x.dataset.osBill.split('|'), c = byId('osContracts', id), d = todayISO(); if (!await closeGuard([d])) return; const ops = osBillOps(c, per, d); try { await commitBatch(ops, 'Tagihan outsourcing'); toast('Faktur ' + ops[0].data.number + ' dibuat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-os]', (x, e, { W }) => { e.preventDefault(); return W(() => openOsContract(x.dataset.os || null)); }],
  ['[data-ev-ok]', (x, e, { W }) => W(() => evConfirm(x.dataset.evOk).catch(err => toast(errMsg(err), 'err')))],
  ['[data-ev-lost]', (x, e, { W }) => W(async () => { const ev = byId('eventJobs', x.dataset.evLost); if (!confirm('Tandai acara batal?')) return; try { await commitBatch([{ coll: 'eventJobs', data: { ...ev, status: 'lost' } }], 'Acara batal'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-ev-bill]', (x, e, { W }) => W(() => openEventBill(x.dataset.evBill))],
  ['[data-ev-done]', (x, e, { W }) => W(async () => { const ev = byId('eventJobs', x.dataset.evDone), left = round2(evValue(ev) - evBilled(ev)); if (left > 1 && !confirm(`Masih ada ${money(left)} belum ditagih. Tetap tandai selesai?`)) return; try { await commitBatch([{ coll: 'eventJobs', data: { ...ev, status: 'done', doneDate: todayISO() } }], 'Acara selesai'); toast('Acara selesai'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-ev]', (x, e, { W }) => { e.preventDefault(); return W(() => openEvent(x.dataset.ev || null)); }],
);
document.addEventListener('change', e => { const p = e.target.closest?.('[data-os-per]'); if (p) location.hash = '#/outsourcing?p=' + p.value; });
