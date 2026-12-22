/* =========================================================
   Batch BS — Perkebunan kelapa sawit & pabrik kelapa sawit (PKS)
   1. Kebun inti & plasma per blok: biaya tanaman belum menghasilkan (TBM) dikapitalisasi (blok plasma → piutang
      kredit plasma), reklasifikasi TBM → tanaman menghasilkan (TM, tanaman produktif PSAK 16) dengan penyusutan garis
      lurus, tutup bulan kebun (penyusutan + biaya panen & pemeliharaan dikapitalisasi ke persediaan TBS)
   2. Penerimaan TBS: panen sendiri (kg), pembelian dari plasma/petani dengan harga penetapan Disbun, potongan sortasi,
      potongan angsuran kredit plasma, PPh 22, utang & pembayaran TBS
   3. Olah PKS: TBS diolah → CPO & inti sawit (PK), rendemen (OER/KER), biaya olah diserap, alokasi biaya bersama
      menurut nilai jual, penjualan CPO/PK (faktur + HPP rata-rata), biaya per ton CPO & produktivitas ton/ha
   ========================================================= */
Object.assign(IND_MODS, {
  sawit: ['Perkebunan sawit & PKS', 'Blok inti & plasma, TBM → TM dan penyusutan, pembelian TBS harga Disbun dengan potongan kredit plasma & PPh 22, olah PKS (rendemen CPO/PK), penjualan, biaya per ton.', '#/plantation'],
});
Object.assign(IND_ACCTS, {
  sawit: [['1-1561', 'Tanaman Belum Menghasilkan (TBM)', 'fa', 'plt_tbm'], ['1-1562', 'Tanaman Menghasilkan (TM)', 'fa', 'plt_tm'], ['1-1563', 'Akumulasi Penyusutan Tanaman Menghasilkan', 'fa', 'plt_tm_dep'], ['1-1196', 'Piutang Kredit Plasma', 'oca', 'plt_plasma'],
    ['1-1381', 'Persediaan TBS', 'inventory', 'plt_tbs'], ['1-1382', 'Persediaan CPO', 'inventory', 'plt_cpo'], ['1-1383', 'Persediaan Inti Sawit (PK)', 'inventory', 'plt_pko'], ['2-2461', 'Utang Pembelian TBS', 'ocl', 'plt_pay'], ['2-2462', 'Utang PPh 22 Pembelian TBS', 'ocl', 'plt_pph22'],
    ['4-4625', 'Penjualan CPO & Inti Sawit', 'income', 'plt_sales'], ['5-5193', 'Harga Pokok Penjualan CPO & Inti Sawit', 'cogs', 'plt_cogs'], ['5-5195', 'Biaya Pengolahan PKS', 'cogs', 'plt_mill'], ['5-5196', 'Biaya Panen & Pemeliharaan TM', 'cogs', 'plt_estate']],
});
const ptA = k => sysAcct(k)?.id || '';
const ptJ = (date, memo, lines, extra = {}, alloc) => ({ id: uid(), number: (alloc || numberAllocator())('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });
const PT_DEF = { life: 20, pph22: 0.25, plasmaCut: 30, cpoPrice: 12000, pkoPrice: 7000 };
const ptCfg = () => ({ ...PT_DEF, ...(DB.company.plantation || {}) });
const PT_SRC = { own: 'Panen sendiri', plasma: 'Plasma', farmer: 'Petani / pedagang' };

/* ---------- Blok kebun ---------- */
const ptBlockCost = b => round2(sum(b.moves || [], m => m.kind === 'cap' ? num(m.amount) : 0));
const ptPlasmaBal = b => round2(sum(b.moves || [], m => m.kind === 'cap' ? num(m.amount) : -num(m.amount)) - sum(DB.pltTbs.filter(t => t.blockId === b.id), t => num(t.credit)));
const ptAccDep = b => round2(sum(b.moves || [], m => m.kind === 'dep' ? num(m.amount) : 0));
/* Kapitalisasi biaya TBM: blok inti → TBM, blok plasma → piutang kredit plasma */
function ptCapOps(b, { date, amount, acct, memo }, alloc = numberAllocator()) {
  amount = round2(num(amount)); if (!(amount > 0) || !acct) throw new Error('Isi jumlah dan akun sumber');
  if (b.kind === 'inti' && b.status !== 'tbm') throw new Error('Blok sudah TM; biaya pemeliharaan TM dibebankan ke biaya panen & pemeliharaan');
  const dr = b.kind === 'plasma' ? ptA('plt_plasma') : ptA('plt_tbm');
  const j = ptJ(date, `Kapitalisasi ${b.kind === 'plasma' ? 'pembangunan kebun plasma' : 'TBM'} blok ${b.code}${memo ? ' — ' + memo : ''}`, [{ acct: dr, debit: amount, credit: 0 }, { acct, debit: 0, credit: amount }], { pltBlockId: b.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'pltBlocks', data: { ...b, moves: [...(b.moves || []), { date, kind: 'cap', amount, journalId: j.id }] } }];
}
/* Reklasifikasi TBM → TM */
function ptMatureOps(b, date, alloc = numberAllocator()) {
  if (b.kind !== 'inti' || b.status !== 'tbm') throw new Error('Hanya blok inti berstatus TBM');
  const c = ptBlockCost(b); if (!(c > 0)) throw new Error('Belum ada biaya TBM');
  const j = ptJ(date, `Reklasifikasi TBM → TM blok ${b.code} (${b.ha} ha)`, [{ acct: ptA('plt_tm'), debit: c, credit: 0 }, { acct: ptA('plt_tbm'), debit: 0, credit: c }], { pltBlockId: b.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'pltBlocks', data: { ...b, status: 'tm', tmDate: date, tmCost: c } }];
}
/* Tutup bulan kebun: penyusutan TM bulan itu, lalu biaya panen & pemeliharaan s.d. akhir bulan diserap ke persediaan TBS */
function ptCloseOps(month, alloc = numberAllocator()) {
  if (DB.journals.some(j => j.pltClose === month)) throw new Error(`Bulan ${month} sudah ditutup`);
  if (month > todayISO().slice(0, 7)) throw new Error('Bulan belum berjalan');
  /* bulan berjalan ditutup per hari ini agar biaya ikut terserap ke pengolahan berikutnya */
  const me = monthEnd(month + '-01'), end = me < todayISO() ? me : todayISO(), cfg = ptCfg(), ops = [], lines = [];
  for (const b of DB.pltBlocks.filter(b => b.kind === 'inti' && b.status === 'tm' && b.tmDate <= me)) {
    if ((b.moves || []).some(m => m.kind === 'dep' && m.month === month)) continue;
    const life = num(b.life) || cfg.life, base = num(b.tmCost), left = round2(base - ptAccDep(b)); if (!(left > 0)) continue;
    const d = Math.min(left, Math.round(base / (life * 12))); lines.push({ acct: ptA('plt_estate'), debit: d, credit: 0, desc: 'Penyusutan TM ' + b.code }, { acct: ptA('plt_tm_dep'), debit: 0, credit: d, desc: 'Penyusutan TM ' + b.code });
    ops.push({ coll: 'pltBlocks', data: { ...b, moves: [...(b.moves || []), { date: end, kind: 'dep', month, amount: d }] } });
  }
  const dep = sum(lines.filter(l => l.debit), l => l.debit), est = round2(acctBalance(ptA('plt_estate'), null, end) + dep);
  if (est > 0) lines.push({ acct: ptA('plt_tbs'), debit: est, credit: 0, desc: 'Biaya panen & pemeliharaan ke TBS' }, { acct: ptA('plt_estate'), debit: 0, credit: est, desc: 'Diserap ke persediaan TBS' });
  if (!lines.length) return [];
  return [{ coll: 'journals', data: ptJ(end, `Tutup bulan kebun ${periodName(month)}`, lines, { pltClose: month }, alloc) }, ...ops];
}

/* ---------- TBS ---------- */
function ptStock(asOf = '9999-12-31') {
  const tbs = round2(sum(DB.pltTbs.filter(t => t.date <= asOf), t => num(t.netKg)) - sum(DB.pltMills.filter(m => m.date <= asOf), m => num(m.tbsKg)));
  const cpo = round2(sum(DB.pltMills.filter(m => m.date <= asOf), m => num(m.cpoKg)) - sum(DB.pltSales.filter(s => s.product === 'cpo' && s.date <= asOf), s => num(s.kg)));
  const pko = round2(sum(DB.pltMills.filter(m => m.date <= asOf), m => num(m.pkoKg)) - sum(DB.pltSales.filter(s => s.product === 'pko' && s.date <= asOf), s => num(s.kg)));
  return { tbs, cpo, pko };
}
/* Penerimaan TBS: panen sendiri tanpa jurnal (biaya masuk saat tutup bulan); pembelian dijurnal ke persediaan */
function ptTbsOps({ date, source, blockId, supplier, grossKg, sortPct = 0, price = 0 }, alloc = numberAllocator()) {
  grossKg = num(grossKg); if (!(grossKg > 0)) throw new Error('Isi berat bruto');
  const b = blockId ? byId('pltBlocks', blockId) : null;
  if (source !== 'farmer' && !b) throw new Error('Pilih blok'); if (source === 'own' && (b.kind !== 'inti' || b.status !== 'tm')) throw new Error('Panen sendiri hanya dari blok inti berstatus TM');
  if (source === 'plasma' && b.kind !== 'plasma') throw new Error('Blok bukan plasma');
  const netKg = Math.round(grossKg * (1 - num(sortPct) / 100)), id = uid(), base = { id, date, source, blockId: blockId || '', supplier: source === 'farmer' ? String(supplier || '').trim() : b.farmer || b.name || '', grossKg, sortPct: num(sortPct), netKg };
  if (source === 'own') return [{ coll: 'pltTbs', data: { ...base, value: 0 } }];
  price = num(price); if (!(price > 0)) throw new Error('Isi harga TBS per kg');
  const cfg = ptCfg(), value = Math.round(netKg * price), pph = Math.round(value * num(cfg.pph22) / 100), credit = source === 'plasma' ? Math.min(Math.round(value * num(cfg.plasmaCut) / 100), Math.max(0, ptPlasmaBal(b))) : 0, pay = round2(value - pph - credit);
  const j = ptJ(date, `Pembelian TBS ${_nf.format(netKg)} kg @ ${_nf.format(price)} — ${base.supplier}`, [{ acct: ptA('plt_tbs'), debit: value, credit: 0 }, { acct: ptA('plt_plasma'), debit: 0, credit: credit, desc: 'Potongan angsuran kredit plasma' }, { acct: ptA('plt_pph22'), debit: 0, credit: pph, desc: `PPh 22 ${cfg.pph22}%` }, { acct: ptA('plt_pay'), debit: 0, credit: pay }], { pltTbsId: id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'pltTbs', data: { ...base, price, value, pph, credit, pay, paid: 0, journalId: j.id } }];
}
function ptPayOps(date, bank, alloc = numberAllocator()) {
  const T = DB.pltTbs.filter(t => num(t.pay) > num(t.paid)), amt = round2(sum(T, t => num(t.pay) - num(t.paid))); if (!(amt > 0)) return [];
  const j = ptJ(date, `Pembayaran TBS ${T.length} penerimaan`, [{ acct: ptA('plt_pay'), debit: amt, credit: 0 }, { acct: bank || firstBank(), debit: 0, credit: amt }], {}, alloc);
  return [{ coll: 'journals', data: j }, ...T.map(t => ({ coll: 'pltTbs', data: { ...t, paid: num(t.pay), paidJournal: j.id } }))];
}

/* ---------- Olah PKS ---------- */
function ptMillOps({ date, tbsKg, cpoKg, pkoKg, ffa = 0, millCost }, alloc = numberAllocator()) {
  tbsKg = num(tbsKg); cpoKg = num(cpoKg); pkoKg = num(pkoKg); if (!(tbsKg > 0) || !(cpoKg > 0)) throw new Error('Isi TBS diolah dan CPO dihasilkan');
  const st = ptStock(date); if (tbsKg > st.tbs + 0.5) throw new Error(`Stok TBS hanya ${_nf.format(st.tbs)} kg`);
  if (cpoKg + pkoKg > tbsKg) throw new Error('Hasil melebihi TBS diolah');
  const tbsVal = acctBalance(ptA('plt_tbs'), null, date), tbsCost = Math.abs(tbsKg - st.tbs) < 0.5 ? tbsVal : Math.round(tbsVal / st.tbs * tbsKg);
  const mc = millCost == null || millCost === '' ? Math.max(0, acctBalance(ptA('plt_mill'), null, date)) : round2(num(millCost)), cfg = ptCfg(), tot = round2(tbsCost + mc);
  const vC = cpoKg * num(cfg.cpoPrice), vP = pkoKg * num(cfg.pkoPrice), cpoCost = vC + vP ? Math.round(tot * vC / (vC + vP)) : tot, pkoCost = round2(tot - cpoCost), id = uid();
  const j = ptJ(date, `Olah PKS ${_nf.format(tbsKg)} kg TBS → CPO ${_nf.format(cpoKg)} kg, PK ${_nf.format(pkoKg)} kg`, [{ acct: ptA('plt_cpo'), debit: cpoCost, credit: 0 }, { acct: ptA('plt_pko'), debit: pkoCost, credit: 0 }, { acct: ptA('plt_tbs'), debit: 0, credit: tbsCost, desc: 'TBS diolah' }, { acct: ptA('plt_mill'), debit: 0, credit: mc, desc: 'Biaya olah diserap' }], { pltMillId: id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'pltMills', data: { id, date, tbsKg, cpoKg, pkoKg, ffa: num(ffa), tbsCost: round2(tbsCost), millCost: mc, cpoCost, pkoCost, oer: Math.round(cpoKg / tbsKg * 10000) / 100, ker: Math.round(pkoKg / tbsKg * 10000) / 100, journalId: j.id } }];
}
/* Penjualan CPO / PK: faktur (PPN) + HPP rata-rata */
function ptSaleOps({ date, product, kg, price, customerId, taxRate = 11 }, alloc = numberAllocator()) {
  kg = num(kg); price = num(price); if (!customerId || !(kg > 0) || !(price > 0)) throw new Error('Isi pembeli, berat, dan harga');
  const st = ptStock(date)[product]; if (kg > st + 0.5) throw new Error(`Stok ${product === 'cpo' ? 'CPO' : 'PK'} hanya ${_nf.format(st)} kg`);
  const acct = ptA(product === 'cpo' ? 'plt_cpo' : 'plt_pko'), bal = acctBalance(acct, null, date), cost = Math.abs(kg - st) < 0.5 ? bal : Math.round(bal / st * kg), id = uid(), nm = product === 'cpo' ? 'CPO' : 'Inti sawit (PK)';
  const inv = ind3Inv(customerId, date, [{ itemId: '', desc: `${nm} ${_nf.format(kg)} kg`, qty: kg, rate: price, taxable: num(taxRate) > 0, incAcct: ptA('plt_sales') }], { taxRate: num(taxRate), pltSaleId: id }, alloc);
  const j = ptJ(date, `HPP ${nm} ${_nf.format(kg)} kg — ${inv.number}`, [{ acct: ptA('plt_cogs'), debit: cost, credit: 0 }, { acct, debit: 0, credit: cost }], { pltSaleId: id }, alloc);
  return [{ coll: 'invoices', data: inv }, { coll: 'journals', data: j }, { coll: 'pltSales', data: { id, date, product, kg, price, customerId, invoiceId: inv.id, cost, journalId: j.id } }];
}
/* Ringkasan periode: rendemen, biaya per ton, produktivitas */
function ptStats(from, to) {
  const M = DB.pltMills.filter(m => m.date >= from && m.date <= to), tbs = sum(M, m => num(m.tbsKg)), cpo = sum(M, m => num(m.cpoKg)), pko = sum(M, m => num(m.pkoKg)), cost = sum(M, m => num(m.tbsCost) + num(m.millCost));
  const own = sum(DB.pltTbs.filter(t => t.source === 'own' && t.date >= from && t.date <= to), t => num(t.netKg)), buy = DB.pltTbs.filter(t => t.source !== 'own' && t.date >= from && t.date <= to);
  const ha = sum(DB.pltBlocks.filter(b => b.kind === 'inti' && b.status === 'tm'), b => num(b.ha)), days = Math.max(1, daysBetween(from, to) + 1);
  return { tbs, cpo, pko, oer: tbs ? Math.round(cpo / tbs * 10000) / 100 : 0, ker: tbs ? Math.round(pko / tbs * 10000) / 100 : 0, costPerTon: cpo ? Math.round(cost / (cpo / 1000)) : 0,
    own, bought: sum(buy, t => num(t.netKg)), buyAvg: sum(buy, t => num(t.netKg)) ? Math.round(sum(buy, t => num(t.value)) / sum(buy, t => num(t.netKg))) : 0, ha, yieldHa: ha ? Math.round(own / 1000 / ha * 365 / days * 100) / 100 : 0 };
}
function pagePlantation(params) {
  const head = pageHead('Perkebunan Sawit & PKS', '', 'Kebun inti dan plasma per blok, pembelian TBS dari plasma dan petani, pengolahan di pabrik kelapa sawit, serta penjualan CPO dan inti sawit. Tanaman menghasilkan diperlakukan sebagai tanaman produktif (PSAK 16); TBS di pohon tidak dinilai sebagai aset biologis.') + indTabs('#/plantation');
  if (!indOn('sawit')) return head + indGate('sawit');
  const w = can('write'), T = todayISO(), v = params.v || 'mill', st = ptStock(T), mo = T.slice(0, 7), S = ptStats(mo + '-01', T), Y = ptStats(T.slice(0, 4) + '-01-01', T), cfg = ptCfg(), unpaid = round2(sum(DB.pltTbs, t => num(t.pay) - num(t.paid)));
  const top = head + `<div class="filters">${w ? `<button class="btn primary" data-plt-tbs>${icon('plus', 16)} Penerimaan TBS</button><button class="btn" data-plt-mill>Olah PKS</button><button class="btn" data-plt-sale>Jual CPO / PK</button>${unpaid > 0 ? `<button class="btn" data-plt-pay>Bayar TBS (${money(unpaid)})</button>` : ''}<button class="btn" data-plt-close>Tutup bulan kebun</button>` : ''}${can('admin') ? `<button class="btn" data-plt-cfg>${icon('gear', 16)} Pengaturan</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Stok TBS</span><b>${_nf.format(st.tbs)} kg</b><small>${money(acctBalance(ptA('plt_tbs')))}</small></div><div class="kpi"><span>Stok CPO</span><b>${_nf.format(st.cpo)} kg</b><small>${money(acctBalance(ptA('plt_cpo')))}</small></div><div class="kpi"><span>Stok PK</span><b>${_nf.format(st.pko)} kg</b><small>${money(acctBalance(ptA('plt_pko')))}</small></div>
      <div class="kpi ${S.tbs && S.oer < 20 ? 'warn' : ''}"><span>OER ${mo}</span><b>${S.oer}%</b><small>KER ${S.ker}%</small></div><div class="kpi"><span>Biaya per ton CPO</span><b>${money(S.costPerTon)}</b><small>termasuk PK, ${mo}</small></div><div class="kpi"><span>Produktivitas TM</span><b>${Y.yieldHa} ton/ha/thn</b><small>${_nf.format(Y.ha)} ha TM</small></div></div>` +
    `<nav class="seg">${[['mill', 'Pabrik'], ['tbs', 'Penerimaan TBS'], ['blocks', 'Blok kebun'], ['sales', 'Penjualan']].map(([k, l]) => `<a href="#/plantation?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  if (v === 'tbs') return top + dataTable([{ h: 'Tanggal', f: t => fmtDate(t.date) }, { h: 'Sumber', f: t => `${PT_SRC[t.source]}<div class="muted small">${esc(t.supplier || byId('pltBlocks', t.blockId)?.code || '')}</div>` }, { h: 'Bruto', cls: 'num', f: t => _nf.format(t.grossKg) + ' kg' }, { h: 'Sortasi', cls: 'num', f: t => t.sortPct ? t.sortPct + '%' : '' }, { h: 'Neto', cls: 'num', f: t => _nf.format(t.netKg) + ' kg' },
    { h: 'Harga', cls: 'num', f: t => t.price ? money(t.price) : '' }, { h: 'Nilai', cls: 'num', f: t => t.value ? money(t.value) : '' }, { h: 'Pot. plasma', cls: 'num', f: t => t.credit ? money(t.credit) : '' }, { h: 'PPh 22', cls: 'num', f: t => t.pph ? money(t.pph) : '' }, { h: 'Dibayar', cls: 'num', f: t => t.pay ? (num(t.paid) >= num(t.pay) ? '<span class="status st-paid">Lunas</span>' : money(t.pay)) : '' }], DB.pltTbs.slice().sort((a, b) => b.date.localeCompare(a.date)), { empty: 'Belum ada penerimaan TBS.' }) +
    `<p class="muted small">Pembelian ${mo}: ${_nf.format(S.bought)} kg, harga rata-rata ${money(S.buyAvg)}/kg. Potongan angsuran plasma ${cfg.plasmaCut}% dari nilai TBS sampai kredit lunas.</p>`;
  if (v === 'blocks') return top + (w ? `<div class="filters"><button class="btn" data-plt-block>${icon('plus', 16)} Blok</button></div>` : '') + dataTable([{ h: 'Blok', f: b => `<b>${esc(b.code)}</b><div class="muted small">${esc(b.name || '')}${b.farmer ? ' · ' + esc(b.farmer) : ''}</div>` }, { h: 'Jenis', f: b => b.kind === 'plasma' ? 'Plasma' : 'Inti' }, { h: 'Luas', cls: 'num', f: b => _nf.format(b.ha) + ' ha' }, { h: 'Tahun tanam', f: b => esc(String(b.plantYear || '')) },
    { h: 'Status', f: b => b.kind === 'plasma' ? '' : b.status === 'tm' ? `<span class="status st-paid">TM</span><div class="muted small">sejak ${fmtDate(b.tmDate)}</div>` : '<span class="status st-open">TBM</span>' }, { h: 'Biaya / kredit', cls: 'num', f: b => b.kind === 'plasma' ? `${money(ptPlasmaBal(b))}<div class="muted small">sisa kredit</div>` : money(ptBlockCost(b)) }, { h: 'Nilai buku', cls: 'num', f: b => b.status === 'tm' ? money(round2(num(b.tmCost) - ptAccDep(b))) : '' },
    { h: '', cls: 'right', f: b => w ? `${b.kind === 'plasma' || b.status === 'tbm' ? `<button class="btn sm" data-plt-cap="${b.id}">Kapitalisasi biaya</button> ` : ''}${b.kind === 'inti' && b.status === 'tbm' ? `<button class="btn sm primary" data-plt-mature="${b.id}">Jadi TM</button>` : ''}` : '' }], DB.pltBlocks.slice().sort((a, b) => a.code.localeCompare(b.code)), { empty: 'Belum ada blok.' }) +
    `<p class="muted small">Penyusutan TM garis lurus ${cfg.life} tahun mulai bulan reklasifikasi, dihitung saat tutup bulan kebun bersama biaya panen & pemeliharaan (akun ${esc(sysAcct('plt_estate')?.code || '')}) yang diserap ke persediaan TBS.</p>`;
  if (v === 'sales') return top + dataTable([{ h: 'Tanggal', f: s => fmtDate(s.date) }, { h: 'Produk', f: s => s.product === 'cpo' ? 'CPO' : 'Inti sawit' }, { h: 'Pembeli', f: s => esc(partyName('customers', s.customerId)) }, { h: 'Berat', cls: 'num', f: s => _nf.format(s.kg) + ' kg' }, { h: 'Harga', cls: 'num', f: s => money(s.price) }, { h: 'Penjualan', cls: 'num', f: s => money(round2(s.kg * s.price)) }, { h: 'HPP', cls: 'num', f: s => money(s.cost) }, { h: 'Margin', cls: 'num', f: s => money(round2(s.kg * s.price - s.cost)) }], DB.pltSales.slice().sort((a, b) => b.date.localeCompare(a.date)), { empty: 'Belum ada penjualan.' });
  return top + dataTable([{ h: 'Tanggal', f: m => fmtDate(m.date) }, { h: 'TBS diolah', cls: 'num', f: m => _nf.format(m.tbsKg) + ' kg' }, { h: 'CPO', cls: 'num', f: m => _nf.format(m.cpoKg) + ' kg' }, { h: 'OER', cls: 'num', f: m => m.oer + '%' }, { h: 'PK', cls: 'num', f: m => _nf.format(m.pkoKg) + ' kg' }, { h: 'KER', cls: 'num', f: m => m.ker + '%' }, { h: 'ALB', cls: 'num', f: m => m.ffa ? m.ffa + '%' : '' },
    { h: 'Biaya TBS', cls: 'num', f: m => money(m.tbsCost) }, { h: 'Biaya olah', cls: 'num', f: m => money(m.millCost) }, { h: 'Per kg CPO', cls: 'num', f: m => money(Math.round(m.cpoCost / m.cpoKg)) }], DB.pltMills.slice().sort((a, b) => b.date.localeCompare(a.date)), { empty: 'Belum ada pengolahan.' }) +
    `<p class="muted small">Biaya olah (akun ${esc(sysAcct('plt_mill')?.code || '')}) yang belum diserap ikut dikapitalisasi saat pengolahan. Biaya bersama dialokasikan ke CPO dan PK menurut nilai jual acuan (CPO ${money(cfg.cpoPrice)}/kg, PK ${money(cfg.pkoPrice)}/kg).</p>`;
}
const ptBankSel = () => `<select class="input" name="bank">${acctOptions(firstBank(), a => a.type === 'bank', null)}</select>`;
CLICK_EXT.push(
  ['[data-plt-block]', (x, e, { W }) => W(() => {
    const m = openModal({ title: 'Blok kebun', body: `<form data-pltb class="grid g3" onsubmit="return false">${field('Kode blok *', '<input class="input" name="code" placeholder="A-01">')}${field('Nama / afdeling', '<input class="input" name="name">')}${field('Jenis', '<select class="input" name="kind"><option value="inti">Inti</option><option value="plasma">Plasma</option></select>')}${field('Luas (ha) *', '<input class="input num" type="number" step="0.01" name="ha">')}${field('Tahun tanam', `<input class="input num" type="number" name="plantYear" value="${todayISO().slice(0, 4)}">`)}${field('Petani / koperasi (plasma)', '<input class="input" name="farmer">')}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
    $('[data-ok]', m.el).onclick = async () => { const f = $('[data-pltb]', m.el), b = { id: uid(), code: f.code.value.trim(), name: f.name.value.trim(), kind: f.kind.value, ha: num(f.ha.value), plantYear: num(f.plantYear.value), farmer: f.farmer.value.trim(), status: 'tbm', moves: [] };
      if (!b.code || !(b.ha > 0)) return toast('Isi kode dan luas', 'err'); if (DB.pltBlocks.some(x => x.code.toLowerCase() === b.code.toLowerCase())) return toast('Kode blok sudah dipakai', 'err');
      try { await commitBatch([{ coll: 'pltBlocks', data: b }], 'Blok kebun'); m.close(); toast('Blok disimpan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
  ['[data-plt-cap]', (x, e, { W }) => W(() => { const b = byId('pltBlocks', x.dataset.pltCap), d = todayISO();
    const m = openModal({ title: 'Kapitalisasi biaya blok ' + b.code, body: `<form data-pltc class="grid g2" onsubmit="return false">${field('Tanggal', `<input class="input" type="date" name="date" value="${d}">`)}${field('Jumlah *', '<input class="input num" type="number" name="amount">')}${field('Dibebankan dari akun', `<select class="input" name="acct">${acctOptions(firstBank(), a => ['bank', 'expense', 'cogs', 'ocl', 'ap'].includes(a.type), null)}</select>`)}${field('Keterangan', '<input class="input" name="memo" placeholder="mis. pembukaan lahan, bibit, pupuk">')}</form><p class="muted small">${b.kind === 'plasma' ? 'Biaya pembangunan kebun plasma menjadi piutang kredit plasma yang dipotong dari pembelian TBS.' : 'Biaya TBM (pembukaan lahan, bibit, tanam, pemeliharaan sebelum menghasilkan) dikapitalisasi sampai blok menjadi TM.'}</p>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Bukukan</button>' });
    $('[data-ok]', m.el).onclick = async () => { const f = $('[data-pltc]', m.el); try { const ops = ptCapOps(b, { date: f.date.value, amount: f.amount.value, acct: f.acct.value, memo: f.memo.value.trim() }); if (!await closeGuard([f.date.value])) return; await commitBatch(ops, 'Kapitalisasi blok'); m.close(); toast('Biaya dikapitalisasi'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
  ['[data-plt-mature]', (x, e, { W }) => W(async () => { const b = byId('pltBlocks', x.dataset.pltMature), d = todayISO(); if (!await confirmDialog(`Reklasifikasi blok ${b.code} menjadi tanaman menghasilkan sebesar ${money(ptBlockCost(b))}? Penyusutan dimulai bulan ini.`)) return; if (!await closeGuard([d])) return;
    try { await commitBatch(ptMatureOps(b, d), 'TBM ke TM'); toast('Blok menjadi TM'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-plt-close]', (x, e, { W }) => W(async () => { const mo = await promptDialog('Bulan yang ditutup (YYYY-MM):', { title: 'Tutup bulan kebun', value: todayISO().slice(0, 7) }); if (!mo) return; if (!/^\d{4}-\d{2}$/.test(mo.trim())) return toast('Format YYYY-MM', 'err');
    try { const ops = ptCloseOps(mo.trim()); if (!ops.length) return toast('Tidak ada penyusutan atau biaya kebun'); if (!await closeGuard([ops[0].data.date])) return; await commitBatch(ops, 'Tutup bulan kebun'); toast(`Biaya kebun ${money(ops[0].data.lines.find(l => l.acct === ptA('plt_tbs'))?.debit || 0)} ke persediaan TBS`); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-plt-tbs]', (x, e, { W }) => W(() => { const d = todayISO(), B = DB.pltBlocks.filter(b => b.kind === 'plasma' || b.status === 'tm');
    const m = openModal({ title: 'Penerimaan TBS', body: `<form data-pltt class="grid g3" onsubmit="return false">${field('Tanggal', `<input class="input" type="date" name="date" value="${d}">`)}${field('Sumber', `<select class="input" name="source">${Object.entries(PT_SRC).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${field('Blok', `<select class="input" name="blockId"><option value="">—</option>${B.map(b => `<option value="${b.id}">${esc(b.code)} · ${b.kind === 'plasma' ? 'plasma ' + esc(b.farmer || '') : 'inti'}</option>`).join('')}</select>`)}
      ${field('Petani / pedagang', '<input class="input" name="supplier">')}${field('Berat bruto (kg) *', '<input class="input num" type="number" name="grossKg">')}${field('Potongan sortasi (%)', '<input class="input num" type="number" step="0.01" name="sortPct" value="0">')}${field('Harga per kg (Disbun / kesepakatan)', '<input class="input num" type="number" name="price">')}</form><p class="small" data-plt-prev></p>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
    const f = $('[data-pltt]', m.el), val = () => ({ date: f.date.value, source: f.source.value, blockId: f.blockId.value, supplier: f.supplier.value, grossKg: f.grossKg.value, sortPct: f.sortPct.value, price: f.price.value });
    const prev = () => { try { const o = ptTbsOps(val()).find(z => z.coll === 'pltTbs').data; $('[data-plt-prev]', m.el).textContent = o.value ? `Neto ${_nf.format(o.netKg)} kg · nilai ${money(o.value)} · potongan plasma ${money(o.credit)} · PPh 22 ${money(o.pph)} · dibayar ${money(o.pay)}` : `Neto ${_nf.format(o.netKg)} kg (biaya dihitung saat tutup bulan kebun)`; } catch (err) { $('[data-plt-prev]', m.el).textContent = f.grossKg.value ? err.message : ''; } };
    f.addEventListener('input', prev); f.addEventListener('change', prev);
    $('[data-ok]', m.el).onclick = async () => { try { const ops = ptTbsOps(val()); if (!await closeGuard([f.date.value])) return; await commitBatch(ops, 'TBS'); m.close(); toast('Penerimaan TBS dicatat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
  ['[data-plt-pay]', (x, e, { W }) => W(async () => { const d = todayISO(), ops = ptPayOps(d, firstBank()); if (!ops.length) return; if (!await confirmDialog(`Bayar utang TBS ${money(ops[0].data.lines[0].debit)} dari ${byId('accounts', firstBank())?.name}?`)) return; if (!await closeGuard([d])) return;
    try { await commitBatch(ops, 'Pembayaran TBS'); toast('TBS dibayar'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-plt-mill]', (x, e, { W }) => W(() => { const d = todayISO(), st = ptStock(d);
    const m = openModal({ title: 'Olah PKS', body: `<form data-pltm class="grid g3" onsubmit="return false">${field('Tanggal', `<input class="input" type="date" name="date" value="${d}">`)}${field(`TBS diolah (kg, stok ${_nf.format(st.tbs)})`, `<input class="input num" type="number" name="tbsKg" value="${st.tbs > 0 ? st.tbs : ''}">`)}${field('CPO dihasilkan (kg)', '<input class="input num" type="number" name="cpoKg">')}${field('Inti sawit dihasilkan (kg)', '<input class="input num" type="number" name="pkoKg">')}${field('ALB / FFA (%)', '<input class="input num" type="number" step="0.01" name="ffa">')}${field('Biaya olah diserap (kosong = saldo akun)', `<input class="input num" type="number" name="millCost" placeholder="${Math.max(0, acctBalance(ptA('plt_mill'), null, d))}">`)}</form><p class="small" data-plt-mprev></p>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Bukukan</button>' });
    const f = $('[data-pltm]', m.el), val = () => ({ date: f.date.value, tbsKg: f.tbsKg.value, cpoKg: f.cpoKg.value, pkoKg: f.pkoKg.value, ffa: f.ffa.value, millCost: f.millCost.value });
    f.addEventListener('input', () => { try { const o = ptMillOps(val()).at(-1).data; $('[data-plt-mprev]', m.el).textContent = `OER ${o.oer}% · KER ${o.ker}% · biaya CPO ${money(o.cpoCost)} (${money(Math.round(o.cpoCost / o.cpoKg))}/kg)`; } catch (err) { $('[data-plt-mprev]', m.el).textContent = f.cpoKg.value ? err.message : ''; } });
    $('[data-ok]', m.el).onclick = async () => { try { const ops = ptMillOps(val()); if (!await closeGuard([f.date.value])) return; await commitBatch(ops, 'Olah PKS'); m.close(); toast(`Olah dibukukan · OER ${ops.at(-1).data.oer}%`); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
  ['[data-plt-sale]', (x, e, { W }) => W(() => { const d = todayISO(), st = ptStock(d), cfg = ptCfg();
    const m = openModal({ title: 'Penjualan CPO / inti sawit', body: `<form data-plts class="grid g3" onsubmit="return false">${field('Tanggal', `<input class="input" type="date" name="date" value="${d}">`)}${field('Produk', `<select class="input" name="product"><option value="cpo">CPO (stok ${_nf.format(st.cpo)} kg)</option><option value="pko">Inti sawit (stok ${_nf.format(st.pko)} kg)</option></select>`)}${field('Pembeli *', `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih pelanggan' })}</select>`)}${field('Berat (kg) *', '<input class="input num" type="number" name="kg">')}${field('Harga per kg *', `<input class="input num" type="number" name="price" value="${cfg.cpoPrice}">`)}${field('PPN (%)', '<input class="input num" type="number" step="0.01" name="taxRate" value="11">')}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Buat faktur</button>' });
    const f = $('[data-plts]', m.el); f.product.onchange = () => { f.price.value = f.product.value === 'cpo' ? cfg.cpoPrice : cfg.pkoPrice; };
    $('[data-ok]', m.el).onclick = async () => { try { const ops = ptSaleOps({ date: f.date.value, product: f.product.value, kg: f.kg.value, price: f.price.value, customerId: f.customerId.value, taxRate: f.taxRate.value }); if (!await closeGuard([f.date.value])) return; await commitBatch(ops, 'Penjualan CPO'); m.close(); toast('Faktur ' + ops[0].data.number + ' dibuat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
  ['[data-plt-cfg]', (x, e, { A }) => A(() => { const c = ptCfg();
    const m = openModal({ title: 'Pengaturan perkebunan', body: `<form data-pltg class="grid g2" onsubmit="return false">${field('Umur manfaat TM (tahun)', `<input class="input num" type="number" name="life" value="${c.life}">`)}${field('PPh 22 pembelian TBS (%)', `<input class="input num" type="number" step="0.01" name="pph22" value="${c.pph22}">`)}${field('Potongan angsuran plasma (% nilai TBS)', `<input class="input num" type="number" step="0.01" name="plasmaCut" value="${c.plasmaCut}">`)}${field('Harga acuan CPO / kg', `<input class="input num" type="number" name="cpoPrice" value="${c.cpoPrice}">`)}${field('Harga acuan inti sawit / kg', `<input class="input num" type="number" name="pkoPrice" value="${c.pkoPrice}">`)}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
    $('[data-ok]', m.el).onclick = async () => { const f = $('[data-pltg]', m.el); try { await saveCompany({ ...DB.company, plantation: { ...(DB.company.plantation || {}), life: num(f.life.value) || 20, pph22: num(f.pph22.value), plasmaCut: num(f.plasmaCut.value), cpoPrice: num(f.cpoPrice.value), pkoPrice: num(f.pkoPrice.value) } }); m.close(); toast('Disimpan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
);
