/* =========================================================
   Batch CQ — Agen LPG & depot air minum isi ulang (galon)
   Satu mesin "kemasan isi ulang" untuk dua jenis usaha:
   - Kemasan (tabung/galon) milik usaha dicatat sebagai aset pada harga perolehan rata-rata; kemasan yang
     dipinjamkan ke pelanggan disertai uang jaminan (utang ke pelanggan) dan jumlahnya dilacak per pelanggan
   - Pengembalian kemasan → jaminan dikembalikan; kemasan rusak/hilang → jaminan hangus, aset dihapus,
     selisihnya rugi/laba kemasan
   - Isi (gas/air) dibeli/diproduksi ke persediaan dengan biaya rata-rata; penjualan isi ulang ditagih dengan
     faktur dan HPP rata-rata. LPG: batas HET per tabung & kuota alokasi bulanan dari SPBE
   ========================================================= */
Object.assign(IND_MODS, {
  lpg: ['Agen LPG', 'Jaminan tabung per pelanggan, tabung beredar, isi ulang dengan batas HET, kuota alokasi bulanan, tabung rusak/hilang.', '#/lpg-agent'],
  galon: ['Depot air minum isi ulang', 'Jaminan galon per pelanggan, galon beredar, produksi & penjualan isi ulang, galon rusak/hilang.', '#/water-depot'],
});
Object.assign(IND_ACCTS, {
  lpg: [['1-1251', 'Aset Tabung LPG', 'oa', 'lpg_pkg'], ['1-1253', 'Persediaan Isi LPG', 'oca', 'lpg_stock'], ['2-2165', 'Jaminan Tabung LPG Pelanggan', 'ocl', 'lpg_dep'], ['4-4087', 'Penjualan Isi Ulang LPG', 'income', 'lpg_rev'], ['5-5065', 'HPP Isi Ulang LPG', 'cogs', 'lpg_cogs'], ['6-6058', 'Rugi (Laba) Tabung Rusak/Hilang', 'expense', 'lpg_loss']],
  galon: [['1-1252', 'Aset Galon', 'oa', 'galon_pkg'], ['1-1254', 'Persediaan Air Minum Siap Jual', 'oca', 'galon_stock'], ['2-2176', 'Jaminan Galon Pelanggan', 'ocl', 'galon_dep'], ['4-4088', 'Penjualan Air Minum Isi Ulang', 'income', 'galon_rev'], ['5-5066', 'HPP Air Minum Isi Ulang', 'cogs', 'galon_cogs'], ['6-6059', 'Rugi (Laba) Galon Rusak/Hilang', 'expense', 'galon_loss']],
});
const rflA = (kind, k) => sysAcct(kind + '_' + k)?.id || '';
const rflJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });
const RFL_KIND = { lpg: { pkg: 'tabung', fill: 'isi gas', title: 'Agen LPG', route: '#/lpg-agent' }, galon: { pkg: 'galon', fill: 'isi air', title: 'Depot Air Minum', route: '#/water-depot' } };
const RFL_DEF = { lpg: { deposit: 150000, price: 18000, het: 19000, quota: 0, taxRate: 0 }, galon: { deposit: 50000, price: 6000, het: 0, quota: 0, taxRate: 0 } };
const rflCfg = kind => ({ ...RFL_DEF[kind], ...((DB.company.refill || {})[kind] || {}) });
const rflState = kind => byId('rflStates', kind) || { id: kind, owned: 0, pkgValue: 0, stock: 0, stockValue: 0 };
const rflHeld = (kind, customerId) => sum(DB.rflMoves.filter(m => m.kind === kind && (!customerId || m.customerId === customerId)), m => m.type === 'lend' ? m.qty : m.type === 'return' || m.type === 'lost' ? -m.qty : 0);
const rflDepBal = (kind, customerId) => round2(sum(DB.journals.flatMap(j => j.lines.filter(l => l.acct === rflA(kind, 'dep') && l.partyId === customerId)), l => num(l.credit) - num(l.debit)));
const rflQ = (q, what) => { const n = Math.round(num(q)); if (!(n > 0)) throw new Error(`Isi jumlah ${what}`); return n; };

/* Pembelian kemasan kosong → aset kemasan */
function rflPkgBuyOps(kind, { date, vendorId, qty, price }, alloc = numberAllocator()) {
  const K = RFL_KIND[kind], n = rflQ(qty, K.pkg), p = round2(num(price)); if (!vendorId || !(p > 0)) throw new Error('Isi pemasok dan harga');
  const st = rflState(kind), v = round2(n * p);
  const bill = { id: uid(), number: alloc('bill'), date, dueDate: addDays(date, 30), vendorId, refNo: '', taxRate: 0, currency: HOME_CUR, fxRate: 1, memo: `Pembelian ${n} ${K.pkg} kosong`, created: new Date().toISOString(), rflKind: kind, lines: [{ itemId: '', acct: rflA(kind, 'pkg'), desc: `${K.pkg} kosong`, qty: n, rate: p, taxable: false }] };
  return [{ coll: 'bills', data: bill }, { coll: 'rflStates', data: { ...st, owned: st.owned + n, pkgValue: round2(st.pkgValue + v) } }];
}
/* Pembelian isi dari SPBE / produksi air → persediaan; LPG dibatasi kuota alokasi bulanan */
function rflRestockOps(kind, { date, vendorId, qty, price }, alloc = numberAllocator(), cfg = rflCfg(kind)) {
  const K = RFL_KIND[kind], n = rflQ(qty, K.fill), p = round2(num(price)); if (!vendorId || !(p > 0)) throw new Error('Isi pemasok dan harga');
  const mo = date.slice(0, 7), used = sum(DB.rflMoves.filter(m => m.kind === kind && m.type === 'restock' && m.date.slice(0, 7) === mo), m => m.qty);
  if (num(cfg.quota) > 0 && used + n > num(cfg.quota)) throw new Error(`Melebihi kuota alokasi ${periodName(mo)}: ${_nf.format(cfg.quota)} (terpakai ${_nf.format(used)})`);
  const st = rflState(kind), v = round2(n * p);
  const bill = { id: uid(), number: alloc('bill'), date, dueDate: addDays(date, 7), vendorId, refNo: '', taxRate: 0, currency: HOME_CUR, fxRate: 1, memo: `Pengisian ${n} ${K.fill}`, created: new Date().toISOString(), rflKind: kind, lines: [{ itemId: '', acct: rflA(kind, 'stock'), desc: `${K.fill} @ ${money(p)}`, qty: n, rate: p, taxable: false }] };
  return [{ coll: 'bills', data: bill }, { coll: 'rflStates', data: { ...st, stock: st.stock + n, stockValue: round2(st.stockValue + v) } }, { coll: 'rflMoves', data: { id: uid(), kind, type: 'restock', date, vendorId, qty: n, price: p, billId: bill.id } }];
}
/* Pinjamkan kemasan dengan uang jaminan */
function rflLendOps(kind, { date, customerId, qty, deposit, bank }, alloc = numberAllocator(), cfg = rflCfg(kind)) {
  const K = RFL_KIND[kind], n = rflQ(qty, K.pkg), d = round2(deposit === '' || deposit == null ? cfg.deposit : num(deposit)); if (!customerId) throw new Error('Pilih pelanggan'); if (!bank) throw new Error('Pilih akun kas');
  const st = rflState(kind), free = st.owned - rflHeld(kind); if (n > free) throw new Error(`${K.pkg[0].toUpperCase() + K.pkg.slice(1)} di gudang hanya ${free}`);
  const m = { id: uid(), kind, type: 'lend', date, customerId, qty: n, deposit: d, amount: round2(n * d) }, ops = [];
  if (m.amount > 0) { const j = rflJ(date, `Jaminan ${n} ${K.pkg} — ${partyName('customers', customerId)}`, [{ acct: bank, debit: m.amount }, { acct: rflA(kind, 'dep'), credit: m.amount, partyId: customerId }], { rflMoveId: m.id }, alloc); m.journalId = j.id; ops.push({ coll: 'journals', data: j }); }
  return [...ops, { coll: 'rflMoves', data: m }];
}
const rflUnitDep = (kind, customerId) => { const h = rflHeld(kind, customerId); return h > 0 ? round2(rflDepBal(kind, customerId) / h) : 0; };
function rflReturnOps(kind, { date, customerId, qty, bank }, alloc = numberAllocator()) {
  const K = RFL_KIND[kind], n = rflQ(qty, K.pkg), h = rflHeld(kind, customerId); if (n > h) throw new Error(`${partyName('customers', customerId)} hanya memegang ${h} ${K.pkg}`); if (!bank) throw new Error('Pilih akun kas');
  const amt = n === h ? rflDepBal(kind, customerId) : round2(n * rflUnitDep(kind, customerId)), m = { id: uid(), kind, type: 'return', date, customerId, qty: n, amount: amt }, ops = [];
  if (amt > 0) { const j = rflJ(date, `Pengembalian jaminan ${n} ${K.pkg} — ${partyName('customers', customerId)}`, [{ acct: rflA(kind, 'dep'), debit: amt, partyId: customerId }, { acct: bank, credit: amt }], { rflMoveId: m.id }, alloc); m.journalId = j.id; ops.push({ coll: 'journals', data: j }); }
  return [...ops, { coll: 'rflMoves', data: m }];
}
/* Rusak/hilang di pelanggan: jaminan hangus, aset kemasan dihapus pada biaya rata-rata */
function rflLostOps(kind, { date, customerId, qty }, alloc = numberAllocator()) {
  const K = RFL_KIND[kind], n = rflQ(qty, K.pkg), h = rflHeld(kind, customerId); if (n > h) throw new Error(`${partyName('customers', customerId)} hanya memegang ${h} ${K.pkg}`);
  const st = rflState(kind), cost = n >= st.owned ? st.pkgValue : round2(n * st.pkgValue / st.owned), dep = n === h ? rflDepBal(kind, customerId) : round2(n * rflUnitDep(kind, customerId)), diff = round2(cost - dep);
  const m = { id: uid(), kind, type: 'lost', date, customerId, qty: n, amount: dep, cost };
  const j = rflJ(date, `${n} ${K.pkg} rusak/hilang — ${partyName('customers', customerId)} (jaminan hangus)`, [{ acct: rflA(kind, 'dep'), debit: dep, partyId: customerId }, { acct: rflA(kind, 'loss'), debit: diff > 0 ? diff : 0, credit: diff < 0 ? -diff : 0 }, { acct: rflA(kind, 'pkg'), credit: cost }], { rflMoveId: m.id }, alloc);
  m.journalId = j.id;
  return [{ coll: 'journals', data: j }, { coll: 'rflStates', data: { ...st, owned: st.owned - n, pkgValue: round2(st.pkgValue - cost) } }, { coll: 'rflMoves', data: m }];
}
/* Penjualan isi ulang (tukar kemasan kosong dengan isi) */
function rflSellOps(kind, { date, customerId, qty, price }, alloc = numberAllocator(), cfg = rflCfg(kind)) {
  const K = RFL_KIND[kind], n = rflQ(qty, K.fill), p = round2(price === '' || price == null ? cfg.price : num(price)); if (!customerId) throw new Error('Pilih pelanggan'); if (!(p > 0)) throw new Error('Isi harga');
  if (num(cfg.het) > 0 && p > num(cfg.het)) throw new Error(`Harga ${money(p)} melebihi HET ${money(cfg.het)}`);
  const st = rflState(kind); if (n > st.stock) throw new Error(`Stok ${K.fill} hanya ${st.stock}`);
  const cost = n === st.stock ? st.stockValue : round2(n * st.stockValue / st.stock);
  const inv = ind3Inv(customerId, date, [{ itemId: '', desc: `Isi ulang ${K.pkg} (${K.fill})`, qty: n, rate: p, taxable: num(cfg.taxRate) > 0, incAcct: rflA(kind, 'rev') }], { taxRate: num(cfg.taxRate), rflKind: kind }, alloc);
  const j = rflJ(date, `HPP isi ulang ${inv.number}`, [{ acct: rflA(kind, 'cogs'), debit: cost }, { acct: rflA(kind, 'stock'), credit: cost }], { rflInvoiceId: inv.id }, alloc);
  return [{ coll: 'invoices', data: inv }, { coll: 'journals', data: j }, { coll: 'rflStates', data: { ...st, stock: st.stock - n, stockValue: round2(st.stockValue - cost) } }, { coll: 'rflMoves', data: { id: uid(), kind, type: 'sale', date, customerId, qty: n, price: p, cost, invoiceId: inv.id } }];
}
function rflStats(kind, month = todayISO().slice(0, 7), cfg = rflCfg(kind)) {
  const st = rflState(kind), M = DB.rflMoves.filter(m => m.kind === kind && m.date.slice(0, 7) === month), S = M.filter(m => m.type === 'sale'), out = rflHeld(kind), R = M.filter(m => m.type === 'restock');
  return { owned: st.owned, out, home: st.owned - out, pkgValue: st.pkgValue, stock: st.stock, stockValue: st.stockValue, deposits: acctBalance(rflA(kind, 'dep')), soldQty: sum(S, m => m.qty), sales: round2(sum(S, m => m.qty * m.price)), margin: round2(sum(S, m => m.qty * m.price - m.cost)), restocked: sum(R, m => m.qty), quota: num(cfg.quota), lost: sum(M.filter(m => m.type === 'lost'), m => m.qty) };
}

/* ---------- Halaman ---------- */
function rflPage(kind, key, sub) {
  const K = RFL_KIND[kind], head = pageHead(K.title, '', sub) + indTabs(K.route);
  if (!indOn(key)) return head + indGate(key);
  const w = can('write'), c = rflCfg(kind), mo = todayISO().slice(0, 7), S = rflStats(kind, mo), P = K.pkg[0].toUpperCase() + K.pkg.slice(1);
  const C = [...new Set(DB.rflMoves.filter(m => m.kind === kind && m.customerId).map(m => m.customerId))].map(id => ({ id, held: rflHeld(kind, id), dep: rflDepBal(kind, id), bought: sum(DB.rflMoves.filter(m => m.kind === kind && m.type === 'sale' && m.customerId === id), m => m.qty) })).filter(x => x.held || x.bought).sort((a, b) => b.held - a.held);
  const M = DB.rflMoves.filter(m => m.kind === kind).slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 25), T = { restock: 'Pengisian', lend: 'Pinjam + jaminan', return: 'Kembali', lost: 'Rusak/hilang', sale: 'Penjualan' };
  return head + `<div class="filters">${w ? `<button class="btn primary" data-rfl-sell="${kind}">${icon('plus', 16)} Jual isi ulang</button><button class="btn" data-rfl-lend="${kind}">Pinjam ${K.pkg}</button><button class="btn" data-rfl-ret="${kind}">${P} kembali</button><button class="btn" data-rfl-lost="${kind}">Rusak/hilang</button><button class="btn" data-rfl-stock="${kind}">Pengisian ${K.fill}</button><button class="btn" data-rfl-pkg="${kind}">Beli ${K.pkg} kosong</button>` : ''}${can('admin') ? `<button class="btn" data-rfl-cfg="${kind}">${icon('gear', 16)} Harga & jaminan</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>${P} milik</span><b>${_nf.format(S.owned)}</b><small>${_nf.format(S.out)} di pelanggan · ${_nf.format(S.home)} di gudang</small></div><div class="kpi"><span>Jaminan pelanggan</span><b>${money(S.deposits)}</b></div><div class="kpi"><span>Stok ${K.fill}</span><b>${_nf.format(S.stock)}</b><small>${money(S.stockValue)}</small></div><div class="kpi"><span>Penjualan ${periodName(mo)}</span><b>${money(S.sales)}</b><small>${_nf.format(S.soldQty)} ${K.pkg} · margin ${money(S.margin)}${S.quota ? ` · kuota ${_nf.format(S.restocked)}/${_nf.format(S.quota)}` : ''}</small></div></div>` +
    '<h3>Per pelanggan</h3>' + dataTable([{ h: 'Pelanggan', f: x => esc(partyName('customers', x.id)) }, { h: `${P} dipegang`, cls: 'num', f: x => _nf.format(x.held) }, { h: 'Jaminan', cls: 'num', f: x => money(x.dep) }, { h: 'Total isi ulang', cls: 'num', f: x => _nf.format(x.bought) }], C, { empty: 'Belum ada transaksi pelanggan.' }) +
    (M.length ? '<h3>Mutasi terakhir</h3>' + dataTable([{ h: 'Tanggal', f: m => fmtDate(m.date) }, { h: 'Jenis', f: m => T[m.type] }, { h: 'Pihak', f: m => esc(m.customerId ? partyName('customers', m.customerId) : partyName('vendors', m.vendorId)) }, { h: 'Jumlah', cls: 'num', f: m => _nf.format(m.qty) }, { h: 'Nilai', cls: 'num', f: m => money(m.type === 'sale' || m.type === 'restock' ? m.qty * m.price : m.amount) }], M) : '') +
    `<p class="muted small">${P} milik usaha adalah aset pada biaya rata-rata; ${K.pkg} yang dipinjamkan disertai jaminan ${money(c.deposit)} per ${K.pkg} yang dicatat sebagai utang ke pelanggan dan dikembalikan saat ${K.pkg} kembali. ${P} rusak/hilang: jaminan hangus dan aset dihapus, selisihnya rugi/laba kemasan. Penjualan isi ulang ${money(c.price)} per ${K.pkg}${num(c.het) ? `, maksimal HET ${money(c.het)}` : ''}${num(c.quota) ? `; kuota alokasi ${_nf.format(c.quota)} per bulan` : ''}; HPP memakai biaya rata-rata persediaan ${K.fill}.</p>`;
}
const pageLpgAgent = () => rflPage('lpg', 'lpg', 'Jaminan tabung per pelanggan, tabung beredar, penjualan isi ulang dengan batas HET, pengisian dari SPBE dalam kuota alokasi bulanan, serta tabung rusak/hilang.');
const pageWaterDepot = () => rflPage('galon', 'galon', 'Jaminan galon per pelanggan, galon beredar, produksi air siap jual, penjualan isi ulang, serta galon rusak/hilang.');

const rflBanks = () => DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
const rflModal = (title, body, run) => { const m = openModal({ title, body: `<form data-rflf class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-rflf]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const rflDate = () => field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`);
const rflBank = () => field('Akun kas / bank', `<select class="input" name="bank">${options(rflBanks(), rflBanks()[0]?.id, { label: acctLabel })}</select>`);
const rflNum = (label, name, val = '') => field(label, `<input class="input num" type="number" step="any" name="${name}" value="${val}">`);
const rflCust = () => field('Pelanggan *', `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih' })}</select>`);
const rflVend = label => field(label, `<select class="input" name="vendorId">${options(DB.vendors.filter(v => v.active !== false), '', { blank: 'Pilih' })}</select>`);
const rflHolders = kind => field('Pelanggan *', `<select class="input" name="customerId">${[...new Set(DB.rflMoves.filter(m => m.kind === kind && m.customerId).map(m => m.customerId))].filter(id => rflHeld(kind, id) > 0).map(id => `<option value="${id}">${esc(partyName('customers', id))} — ${rflHeld(kind, id)}</option>`).join('')}</select>`, 'span2');
CLICK_EXT.push(
  ['[data-rfl-sell]', (x, e, { W }) => W(() => { const k = x.dataset.rflSell, K = RFL_KIND[k]; rflModal(`Jual isi ulang ${K.pkg}`, `${rflDate()}${rflCust()}${rflNum(`Jumlah (stok ${rflState(k).stock}) *`, 'qty', 1)}${rflNum('Harga per ' + K.pkg, 'price', rflCfg(k).price)}`,
    f => [rflSellOps(k, { date: f.date.value, customerId: f.customerId.value, qty: f.qty.value, price: f.price.value }), 'Isi ulang', 'Faktur isi ulang dibuat', f.date.value]); })],
  ['[data-rfl-lend]', (x, e, { W }) => W(() => { const k = x.dataset.rflLend, K = RFL_KIND[k]; rflModal(`Pinjam ${K.pkg} + jaminan`, `${rflDate()}${rflCust()}${rflNum('Jumlah *', 'qty', 1)}${rflNum('Jaminan per ' + K.pkg, 'deposit', rflCfg(k).deposit)}${rflBank()}`,
    f => [rflLendOps(k, { date: f.date.value, customerId: f.customerId.value, qty: f.qty.value, deposit: f.deposit.value, bank: f.bank.value }), 'Jaminan kemasan', 'Jaminan diterima', f.date.value]); })],
  ['[data-rfl-ret]', (x, e, { W }) => W(() => { const k = x.dataset.rflRet, K = RFL_KIND[k]; if (!rflHeld(k)) return toast(`Tidak ada ${K.pkg} di pelanggan`, 'err'); rflModal(`${K.pkg} kembali`, `${rflDate()}${rflHolders(k)}${rflNum('Jumlah *', 'qty', 1)}${rflBank()}`,
    f => [rflReturnOps(k, { date: f.date.value, customerId: f.customerId.value, qty: f.qty.value, bank: f.bank.value }), 'Jaminan kemasan', 'Jaminan dikembalikan', f.date.value]); })],
  ['[data-rfl-lost]', (x, e, { W }) => W(() => { const k = x.dataset.rflLost, K = RFL_KIND[k]; if (!rflHeld(k)) return toast(`Tidak ada ${K.pkg} di pelanggan`, 'err'); rflModal(`${K.pkg} rusak/hilang`, `${rflDate()}${rflHolders(k)}${rflNum('Jumlah *', 'qty', 1)}`,
    f => [rflLostOps(k, { date: f.date.value, customerId: f.customerId.value, qty: f.qty.value }), 'Kemasan hilang', 'Jaminan hangus dicatat', f.date.value]); })],
  ['[data-rfl-stock]', (x, e, { W }) => W(() => { const k = x.dataset.rflStock, K = RFL_KIND[k]; rflModal(`Pengisian ${K.fill}`, `${rflDate()}${rflVend(k === 'lpg' ? 'SPBE/pemasok *' : 'Pemasok air baku *')}${rflNum('Jumlah *', 'qty')}${rflNum('Harga per ' + K.pkg + ' *', 'price')}`,
    f => [rflRestockOps(k, { date: f.date.value, vendorId: f.vendorId.value, qty: f.qty.value, price: f.price.value }), 'Pengisian', 'Pengisian dicatat', f.date.value]); })],
  ['[data-rfl-pkg]', (x, e, { W }) => W(() => { const k = x.dataset.rflPkg, K = RFL_KIND[k]; rflModal(`Beli ${K.pkg} kosong`, `${rflDate()}${rflVend('Pemasok *')}${rflNum('Jumlah *', 'qty')}${rflNum('Harga per ' + K.pkg + ' *', 'price')}`,
    f => [rflPkgBuyOps(k, { date: f.date.value, vendorId: f.vendorId.value, qty: f.qty.value, price: f.price.value }), 'Kemasan', 'Pembelian kemasan dicatat', f.date.value]); })],
  ['[data-rfl-cfg]', (x, e, { A }) => A(() => { const k = x.dataset.rflCfg, c = rflCfg(k); rflModal('Harga & jaminan', `${rflNum('Jaminan per kemasan', 'deposit', c.deposit)}${rflNum('Harga isi ulang', 'price', c.price)}${rflNum('HET (0 = tanpa batas)', 'het', c.het)}${rflNum('Kuota alokasi/bulan (0 = tanpa)', 'quota', c.quota)}${rflNum('PPN (%)', 'tax', c.taxRate)}`,
    f => { saveCompany({ ...DB.company, refill: { ...(DB.company.refill || {}), [k]: { deposit: num(f.deposit.value), price: num(f.price.value), het: num(f.het.value), quota: num(f.quota.value), taxRate: num(f.tax.value) } } }).then(refresh); return [[], '', 'Disimpan']; }); })],
);
