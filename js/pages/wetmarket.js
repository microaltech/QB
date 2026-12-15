/* =========================================================
   Batch CO — Pengelola pasar tradisional & bank sampah
   1. Pasar: kios/los/lapak per blok dengan dua skema hunian — sewa bulanan atau hak pakai (dibayar di muka untuk
      N tahun, diakui sebagai pendapatan diterima di muka dan diamortisasi bulanan), tagihan bulanan berisi sewa,
      iuran kebersihan & keamanan serta sub-meter listrik (kWh) dan air (m³) per kios, jatuh tempo tanggal tertentu
      bulan berikutnya, penyegelan kios setelah tunggakan N tagihan & pembukaan segel setelah lunas, pengosongan
      kios (sisa hak pakai diakui sekaligus), retribusi harian pedagang kaki lima (PKL) per zona dengan selisih
      setoran juru pungut, tingkat hunian
   2. Bank sampah: jenis sampah dengan harga beli ke nasabah & harga jual ke pengepul, setoran nasabah per kg
      menambah tabungan (utang ke nasabah) dan persediaan sampah terpilah (rata-rata tertimbang), penarikan
      tabungan, penjualan ke pengepul (faktur) dengan selisih harga sebagai pendapatan, opname timbangan dengan
      susut sebagai beban
   ========================================================= */
Object.assign(IND_MODS, {
  pasar: ['Pengelola pasar tradisional', 'Kios/los sewa & hak pakai, tagihan bulanan dengan iuran dan sub-meter listrik/air, penyegelan, retribusi harian PKL, tingkat hunian.', '#/traditional-market'],
  bsampah: ['Bank sampah', 'Tabungan nasabah dari setoran sampah per jenis per kg, penarikan, penjualan ke pengepul dengan selisih harga, susut timbangan.', '#/waste-bank'],
});
Object.assign(IND_ACCTS, {
  pasar: [['2-2168', 'Pendapatan Hak Pakai Kios Diterima di Muka', 'ocl', 'psr_unearned'], ['4-4079', 'Pendapatan Sewa Kios/Los', 'income', 'psr_rent'], ['4-4080', 'Pendapatan Hak Pakai Kios', 'income', 'psr_right'], ['4-4081', 'Pendapatan Iuran Kebersihan & Keamanan', 'income', 'psr_fee'], ['4-4082', 'Pendapatan Listrik & Air Kios', 'income', 'psr_util'], ['4-4083', 'Pendapatan Retribusi Harian Pedagang', 'income', 'psr_retrib']],
  bsampah: [['1-1271', 'Persediaan Sampah Terpilah', 'oca', 'wb_stock'], ['2-2169', 'Tabungan Nasabah Bank Sampah', 'ocl', 'wb_save'], ['4-4084', 'Pendapatan Selisih Harga Sampah', 'income', 'wb_margin'], ['6-6056', 'Susut Timbangan Sampah', 'expense', 'wb_shrink']],
});
const psrA = k => sysAcct(k)?.id || '';
const psrJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });

/* ---------- Pasar ---------- */
const PSR_KIND = { kios: 'Kios', los: 'Los', lapak: 'Lapak' };
const PSR_ST = { vacant: 'Kosong', rented: 'Sewa', right: 'Hak pakai', sealed: 'Disegel' };
const PSR_DEF = { cleanFee: 50000, secFee: 30000, kwhRate: 1700, m3Rate: 8000, dueDay: 10, sealMonths: 3, taxRate: 0 };
const psrCfg = () => ({ ...PSR_DEF, ...(DB.company.market || {}) });
const psrOcc = u => u.status === 'rented' || u.status === 'right' || u.status === 'sealed';
function psrUnitOps(d) {
  const no = String(d.number || '').trim(); if (!no || !PSR_KIND[d.kind]) throw new Error('Isi nomor dan jenis unit');
  if (DB.psrUnits.some(u => u.number.toLowerCase() === no.toLowerCase())) throw new Error(`Unit ${no} sudah ada`);
  return [{ coll: 'psrUnits', data: { id: uid(), number: no, kind: d.kind, block: d.block || '', size: num(d.size), meter: d.kind === 'kios', status: 'vacant', customerId: '', scheme: '', rent: 0, lastKwh: num(d.kwh), lastM3: num(d.m3), right: null, events: [] } }];
}
function psrAssignOps(u, d, { date }, alloc = numberAllocator()) {
  if (u.status !== 'vacant') throw new Error(`Unit ${u.number} sedang ${PSR_ST[u.status].toLowerCase()}`);
  if (!d.customerId) throw new Error('Pilih pedagang');
  const base = { ...u, customerId: d.customerId, since: date, events: [...u.events, { date, kind: 'in', customerId: d.customerId }] };
  if (d.scheme === 'sewa') { const r = round2(num(d.rent)); if (!(r > 0)) throw new Error('Isi sewa per bulan'); return [{ coll: 'psrUnits', data: { ...base, status: 'rented', scheme: 'sewa', rent: r, right: null } }]; }
  if (d.scheme !== 'hak') throw new Error('Pilih skema hunian');
  const y = Math.round(num(d.years)), v = round2(num(d.value)); if (!(y > 0) || !(v > 0)) throw new Error('Isi nilai dan masa hak pakai');
  const start = date.slice(0, 7), inv = ind3Inv(d.customerId, date, [{ itemId: '', desc: `Hak pakai ${PSR_KIND[u.kind].toLowerCase()} ${u.number} ${y} tahun (${periodName(start)} – ${periodName(addMonths(start + '-01', y * 12 - 1).slice(0, 7))})`, qty: 1, rate: v, taxable: false, incAcct: psrA('psr_unearned') }], { taxRate: 0, psrUnitId: u.id, psrRight: true }, alloc);
  return [{ coll: 'invoices', data: inv }, { coll: 'psrUnits', data: { ...base, status: 'right', scheme: 'hak', rent: 0, right: { value: v, months: y * 12, start, done: 0, recognized: 0, invoiceId: inv.id } } }];
}
const psrAmort = (r, k) => k === r.months - 1 ? round2(r.value - r.recognized) : Math.round(r.value / r.months);
const psrArrears = (unitId, asOf) => DB.invoices.filter(i => i.psrUnitId === unitId && i.psrMonth && invoiceBalance(i) > 0.5 && i.dueDate < asOf);
/* Tagihan bulanan untuk unit berpenghuni (bukan yang disegel) + amortisasi hak pakai bulan itu */
function psrBillOps(month, readings, { date = monthEnd(month + '-01') }, alloc = numberAllocator(), cfg = psrCfg()) {
  if (DB.psrRuns.some(r => r.month === month)) throw new Error(`Tagihan ${periodName(month)} sudah diterbitkan`);
  const U = DB.psrUnits.filter(u => (u.status === 'rented' || u.status === 'right') && u.since.slice(0, 7) <= month); if (!U.length) throw new Error('Tidak ada unit berpenghuni');
  const due = addMonths(month + '-01', 1).slice(0, 8) + String(cfg.dueDay).padStart(2, '0'), tx = num(cfg.taxRate) > 0, ops = [], am = []; let total = 0, kwh = 0, m3 = 0;
  for (const u of U) {
    const lines = [], nu = { ...u }, memo = [];
    if (u.scheme === 'sewa') lines.push({ itemId: '', desc: `Sewa ${PSR_KIND[u.kind].toLowerCase()} ${u.number} ${periodName(month)}`, qty: 1, rate: u.rent, taxable: tx, incAcct: psrA('psr_rent') });
    if (num(cfg.cleanFee) > 0) lines.push({ itemId: '', desc: 'Iuran kebersihan', qty: 1, rate: num(cfg.cleanFee), taxable: tx, incAcct: psrA('psr_fee') });
    if (num(cfg.secFee) > 0) lines.push({ itemId: '', desc: 'Iuran keamanan', qty: 1, rate: num(cfg.secFee), taxable: tx, incAcct: psrA('psr_fee') });
    if (u.meter) {
      const r = readings?.[u.id] || {}; if (r.kwh === '' || r.kwh == null || r.m3 === '' || r.m3 == null) throw new Error(`Isi angka meter listrik dan air ${u.number}`);
      const k = round2(num(r.kwh) - u.lastKwh), w = round2(num(r.m3) - u.lastM3); if (k < 0 || w < 0) throw new Error(`Angka meter ${u.number} lebih kecil dari bacaan sebelumnya`);
      if (k > 0) lines.push({ itemId: '', desc: `Listrik ${u.lastKwh} → ${num(r.kwh)} = ${_nf.format(k)} kWh`, qty: k, rate: num(cfg.kwhRate), taxable: false, incAcct: psrA('psr_util') });
      if (w > 0) lines.push({ itemId: '', desc: `Air ${u.lastM3} → ${num(r.m3)} = ${_nf.format(w)} m³`, qty: w, rate: num(cfg.m3Rate), taxable: false, incAcct: psrA('psr_util') });
      nu.lastKwh = num(r.kwh); nu.lastM3 = num(r.m3); kwh += k; m3 += w; memo.push(`${_nf.format(k)} kWh · ${_nf.format(w)} m³`);
    }
    if (u.scheme === 'hak' && u.right && u.right.done < u.right.months && u.right.start <= month) { const a = psrAmort(u.right, u.right.done); am.push({ unit: u.number, amount: a }); nu.right = { ...u.right, done: u.right.done + 1, recognized: round2(u.right.recognized + a) }; }
    if (lines.length) { const inv = ind3Inv(u.customerId, date, lines, { taxRate: tx ? num(cfg.taxRate) : 0, dueDate: due, psrUnitId: u.id, psrMonth: month, memo: `${PSR_KIND[u.kind]} ${u.number}${memo.length ? ' — ' + memo.join(', ') : ''}` }, alloc); ops.push({ coll: 'invoices', data: inv }); total += salesTotals(inv).total; }
    ops.push({ coll: 'psrUnits', data: nu });
  }
  const amt = round2(sum(am, a => a.amount));
  if (amt > 0) ops.push({ coll: 'journals', data: psrJ(date, `Amortisasi hak pakai kios ${periodName(month)} — ${am.map(a => a.unit).join(', ')}`, [{ acct: psrA('psr_unearned'), debit: amt }, { acct: psrA('psr_right'), credit: amt }], { psrMonth: month }, alloc) });
  ops.push({ coll: 'psrRuns', data: { id: uid(), month, date, units: U.length, total: round2(total), kwh: round2(kwh), m3: round2(m3), amort: amt } });
  return ops;
}
function psrSealOps(u, { date }, cfg = psrCfg()) {
  if (u.status !== 'rented' && u.status !== 'right') throw new Error('Unit tidak berpenghuni');
  const A = psrArrears(u.id, date); if (A.length < num(cfg.sealMonths)) throw new Error(`Penyegelan hanya untuk tunggakan minimal ${cfg.sealMonths} tagihan (saat ini ${A.length})`);
  return [{ coll: 'psrUnits', data: { ...u, status: 'sealed', prevStatus: u.status, sealedOn: date, events: [...u.events, { date, kind: 'seal', arrears: A.length, amount: round2(sum(A, invoiceBalance)) }] } }];
}
function psrUnsealOps(u, { date }) {
  if (u.status !== 'sealed') throw new Error('Unit tidak disegel');
  const open = DB.invoices.filter(i => i.psrUnitId === u.id && invoiceBalance(i) > 0.5); if (open.length) throw new Error(`Lunasi tunggakan ${money(sum(open, invoiceBalance))} terlebih dahulu`);
  return [{ coll: 'psrUnits', data: { ...u, status: u.prevStatus || 'rented', sealedOn: '', events: [...u.events, { date, kind: 'unseal' }] } }];
}
/* Pengosongan: sisa hak pakai yang belum diamortisasi diakui sekaligus (hak pakai tidak dikembalikan) */
function psrVacateOps(u, { date }, alloc = numberAllocator()) {
  if (!psrOcc(u)) throw new Error('Unit sudah kosong');
  const open = DB.invoices.filter(i => i.psrUnitId === u.id && invoiceBalance(i) > 0.5); if (open.length) throw new Error(`Masih ada tagihan terbuka ${money(sum(open, invoiceBalance))}`);
  const ops = [], rest = u.right ? round2(u.right.value - u.right.recognized) : 0;
  if (rest > 0) ops.push({ coll: 'journals', data: psrJ(date, `Sisa hak pakai ${u.number} diakui — pengosongan sebelum masa berakhir`, [{ acct: psrA('psr_unearned'), debit: rest }, { acct: psrA('psr_right'), credit: rest }], { psrUnitId: u.id }, alloc) });
  return [...ops, { coll: 'psrUnits', data: { ...u, status: 'vacant', customerId: '', scheme: '', rent: 0, right: null, since: '', prevStatus: '', events: [...u.events, { date, kind: 'out', customerId: u.customerId, released: rest }] } }];
}
function psrRetribOps({ date, zone, count, rate, amount, bank }, alloc = numberAllocator()) {
  const z = String(zone || '').trim(), n = Math.round(num(count)), r = round2(num(rate)); if (!z || !(n > 0) || !(r > 0)) throw new Error('Isi zona, jumlah pedagang, dan tarif retribusi');
  if (DB.psrRetribs.some(x => x.zone.toLowerCase() === z.toLowerCase() && x.date === date)) throw new Error(`Retribusi zona ${z} tanggal ${fmtDate(date)} sudah dicatat`);
  if (!bank) throw new Error('Pilih akun kas');
  const exp = round2(n * r), a = round2(amount === '' || amount == null ? exp : num(amount)); if (!(a > 0)) throw new Error('Isi jumlah setoran'); if (a > exp + 0.004) throw new Error(`Setoran melebihi karcis terjual ${money(exp)}`);
  const x = { id: uid(), date, zone: z, count: n, rate: r, expected: exp, amount: a, short: round2(exp - a) };
  const j = psrJ(date, `Retribusi harian PKL zona ${z} — ${n} pedagang × ${money(r)}`, [{ acct: bank, debit: a }, { acct: psrA('psr_retrib'), credit: a }], { psrRetribId: x.id }, alloc);
  x.journalId = j.id; return [{ coll: 'journals', data: j }, { coll: 'psrRetribs', data: x }];
}
function psrStats(asOf = todayISO(), cfg = psrCfg()) {
  const U = DB.psrUnits, occ = U.filter(psrOcc).length, mo = asOf.slice(0, 7), R = DB.psrRetribs.filter(x => x.date.slice(0, 7) === mo);
  return { units: U.length, occ, occPct: U.length ? round2(occ / U.length * 100) : 0, sealed: U.filter(u => u.status === 'sealed').length, ar: round2(sum(DB.invoices.filter(i => i.psrUnitId), invoiceBalance)), unearned: acctBalance(psrA('psr_unearned')),
    retrib: round2(sum(R, x => x.amount)), short: round2(sum(R, x => x.short)), arrears: U.filter(u => (u.status === 'rented' || u.status === 'right') && psrArrears(u.id, asOf).length >= num(cfg.sealMonths)).length, last: DB.psrRuns.slice().sort((a, b) => b.month.localeCompare(a.month))[0] };
}

/* ---------- Bank sampah ---------- */
function bskTypeOps(d) {
  const code = String(d.code || '').trim().toUpperCase(); if (!code || !d.name) throw new Error('Isi kode dan nama jenis sampah');
  if (DB.bskTypes.some(t => t.code === code)) throw new Error(`Jenis ${code} sudah ada`);
  const b = round2(num(d.buy)), s = round2(num(d.sell)); if (!(b > 0) || !(s > 0)) throw new Error('Isi harga beli dan harga jual per kg'); if (s < b) throw new Error('Harga jual ke pengepul lebih rendah dari harga beli nasabah');
  return [{ coll: 'bskTypes', data: { id: uid(), code, name: d.name, buy: b, sell: s, kg: 0, value: 0 } }];
}
function bskSaverOps(d) {
  if (!d.name) throw new Error('Isi nama nasabah');
  return [{ coll: 'bskSavers', data: { id: uid(), number: `NSB-${String(DB.bskSavers.length + 1).padStart(4, '0')}`, name: d.name, phone: d.phone || '', group: d.group || '', joined: d.date || todayISO() } }];
}
const bskBal = saverId => round2(sum(DB.bskTx.filter(t => t.saverId === saverId), t => t.kind === 'dep' ? t.amount : -t.amount));
const bskAvg = t => t.kg > 0 ? t.value / t.kg : t.buy;
function bskDepositOps(sv, lines, { date }, alloc = numberAllocator()) {
  const L = (lines || []).map(l => ({ typeId: l.typeId, kg: round2(num(l.kg)) })).filter(l => l.kg > 0); if (!L.length) throw new Error('Isi berat sampah minimal satu jenis');
  const ops = [], out = [];
  for (const l of L) { const t = byId('bskTypes', l.typeId); if (!t) throw new Error('Jenis sampah tidak dikenal'); const v = round2(l.kg * t.buy); out.push({ typeId: t.id, kg: l.kg, price: t.buy, value: v }); ops.push({ coll: 'bskTypes', data: { ...t, kg: round2(t.kg + l.kg), value: round2(t.value + v) } }); }
  const amt = round2(sum(out, l => l.value)), x = { id: uid(), kind: 'dep', saverId: sv.id, date, lines: out, kg: round2(sum(out, l => l.kg)), amount: amt };
  const j = psrJ(date, `Setoran sampah ${sv.number} ${sv.name} — ${_nf.format(x.kg)} kg`, [{ acct: psrA('wb_stock'), debit: amt }, { acct: psrA('wb_save'), credit: amt }], { bskTxId: x.id }, alloc);
  x.journalId = j.id; return [...ops, { coll: 'journals', data: j }, { coll: 'bskTx', data: x }];
}
function bskWithdrawOps(sv, { date, amount, bank }, alloc = numberAllocator()) {
  const bal = bskBal(sv.id), a = round2(num(amount)); if (!(a > 0)) throw new Error('Isi jumlah penarikan'); if (a > bal + 0.004) throw new Error(`Saldo tabungan ${sv.name} hanya ${money(bal)}`); if (!bank) throw new Error('Pilih akun kas');
  const x = { id: uid(), kind: 'wd', saverId: sv.id, date, amount: a };
  const j = psrJ(date, `Penarikan tabungan sampah ${sv.number} ${sv.name}`, [{ acct: psrA('wb_save'), debit: a }, { acct: bank, credit: a }], { bskTxId: x.id }, alloc);
  x.journalId = j.id; return [{ coll: 'journals', data: j }, { coll: 'bskTx', data: x }];
}
/* Jual ke pengepul: faktur penuh ke pendapatan selisih harga, lalu harga pokok rata-rata dibebankan ke akun yang sama → saldo = selisih harga */
function bskSellOps(customerId, lines, { date }, alloc = numberAllocator()) {
  if (!customerId) throw new Error('Pilih pengepul');
  const L = (lines || []).map(l => ({ typeId: l.typeId, kg: round2(num(l.kg)), price: round2(num(l.price)) })).filter(l => l.kg > 0); if (!L.length) throw new Error('Isi berat sampah yang dijual');
  const ops = [], il = []; let cost = 0;
  for (const l of L) {
    const t = byId('bskTypes', l.typeId); if (!t) throw new Error('Jenis sampah tidak dikenal'); if (l.kg > t.kg + 0.004) throw new Error(`Stok ${t.name} hanya ${_nf.format(t.kg)} kg`); if (!(l.price > 0)) throw new Error(`Isi harga jual ${t.name}`);
    const c = l.kg >= t.kg - 0.004 ? t.value : round2(l.kg * bskAvg(t)); cost += c; l.cost = c;
    il.push({ itemId: '', desc: `${t.name} ${_nf.format(l.kg)} kg`, qty: l.kg, rate: l.price, taxable: false, incAcct: psrA('wb_margin') });
    ops.push({ coll: 'bskTypes', data: { ...t, kg: round2(t.kg - l.kg), value: round2(t.value - c) } });
  }
  const inv = ind3Inv(customerId, date, il, { taxRate: 0, bskSale: L.map(l => ({ typeId: l.typeId, kg: l.kg, price: l.price, cost: l.cost })) }, alloc);
  cost = round2(cost);
  const j = psrJ(date, `Harga pokok sampah terjual ${inv.number}`, [{ acct: psrA('wb_margin'), debit: cost }, { acct: psrA('wb_stock'), credit: cost }], { bskInvoiceId: inv.id }, alloc);
  return [...ops, { coll: 'invoices', data: inv }, { coll: 'journals', data: j }];
}
function bskCountOps(counts, { date }, alloc = numberAllocator()) {
  const ops = [], rows = [];
  for (const t of DB.bskTypes) {
    const v = counts?.[t.id]; if (v === '' || v == null) continue; const kg = round2(num(v)); if (kg < 0) throw new Error('Berat tidak boleh negatif');
    const d = round2(kg - t.kg); if (Math.abs(d) < 0.005) continue;
    const val = kg <= 0 ? -t.value : round2(d * bskAvg(t)); rows.push({ name: t.name, diff: d, value: val });
    ops.push({ coll: 'bskTypes', data: { ...t, kg, value: round2(t.value + val) } });
  }
  if (!rows.length) throw new Error('Tidak ada selisih timbangan');
  const net = round2(sum(rows, r => r.value));
  const j = psrJ(date, `Opname timbangan sampah — ${rows.map(r => `${r.name} ${r.diff > 0 ? '+' : ''}${_nf.format(r.diff)} kg`).join(', ')}`, net < 0 ? [{ acct: psrA('wb_shrink'), debit: -net }, { acct: psrA('wb_stock'), credit: -net }] : [{ acct: psrA('wb_stock'), debit: net }, { acct: psrA('wb_shrink'), credit: net }], { bskCount: true }, alloc);
  return [...ops, { coll: 'journals', data: j }];
}
function bskStats(month = todayISO().slice(0, 7)) {
  const T = DB.bskTx.filter(t => t.date.slice(0, 7) === month), D = T.filter(t => t.kind === 'dep'), S = DB.invoices.filter(i => i.bskSale && i.date.slice(0, 7) === month);
  const soldKg = round2(sum(S, i => sum(i.bskSale, l => l.kg))), rev = round2(sum(S, i => sum(i.bskSale, l => l.kg * l.price))), cost = round2(sum(S, i => sum(i.bskSale, l => l.cost)));
  return { savers: DB.bskSavers.length, active: new Set(D.map(t => t.saverId)).size, savings: acctBalance(psrA('wb_save')), stockKg: round2(sum(DB.bskTypes, t => t.kg)), stockVal: round2(sum(DB.bskTypes, t => t.value)),
    inKg: round2(sum(D, t => t.kg)), inVal: round2(sum(D, t => t.amount)), out: round2(sum(T.filter(t => t.kind === 'wd'), t => t.amount)), soldKg, rev, margin: round2(rev - cost), marginPct: rev ? round2((rev - cost) / rev * 100) : 0 };
}

/* ---------- Halaman ---------- */
function pageTraditionalMarket() {
  const head = pageHead('Pengelola Pasar', '', 'Kios, los, dan lapak dengan skema sewa bulanan atau hak pakai, tagihan bulanan berisi iuran dan sub-meter listrik/air, penyegelan karena tunggakan, serta retribusi harian pedagang kaki lima.') + indTabs('#/traditional-market');
  if (!indOn('pasar')) return head + indGate('pasar');
  const w = can('write'), c = psrCfg(), K = psrStats(), today = todayISO(), U = DB.psrUnits.slice().sort((a, b) => (a.block + a.number).localeCompare(b.block + b.number)), R = DB.psrRetribs.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 20);
  return head + `<div class="filters">${w ? `<button class="btn primary" data-psr-unit>${icon('plus', 16)} Unit baru</button>${U.length ? '<button class="btn" data-psr-bill>Baca meter & terbitkan tagihan</button>' : ''}<button class="btn" data-psr-ret>Retribusi harian</button>` : ''}${can('admin') ? `<button class="btn" data-psr-cfg>${icon('gear', 16)} Tarif & iuran</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Tingkat hunian</span><b>${_nf.format(K.occPct)}%</b><small>${K.occ} dari ${K.units} unit · ${K.sealed} disegel</small></div><div class="kpi ${K.arrears ? 'warn' : ''}"><span>Piutang pedagang</span><b>${money(K.ar)}</b><small>${K.arrears} unit layak disegel</small></div><div class="kpi"><span>Hak pakai diterima di muka</span><b>${money(K.unearned)}</b></div><div class="kpi"><span>Retribusi ${periodName(today.slice(0, 7))}</span><b>${money(K.retrib)}</b><small>${K.short ? 'kurang setor ' + money(K.short) : ''}</small></div></div>` +
    dataTable([{ h: 'Unit', f: u => `<b>${esc(u.number)}</b> ${PSR_KIND[u.kind]}<div class="muted small">${[u.block ? 'Blok ' + esc(u.block) : '', u.size ? _nf.format(u.size) + ' m²' : '', u.meter ? `meter ${_nf.format(u.lastKwh)} kWh / ${_nf.format(u.lastM3)} m³` : ''].filter(Boolean).join(' · ')}</div>` },
      { h: 'Pedagang', f: u => u.customerId ? `${esc(partyName('customers', u.customerId))}<div class="muted small">sejak ${fmtDate(u.since)}</div>` : '—' },
      { h: 'Skema', f: u => u.scheme === 'sewa' ? `Sewa ${money(u.rent)}/bln` : u.right ? `Hak pakai ${money(u.right.value)}<div class="muted small">${u.right.done}/${u.right.months} bln diakui · sisa ${money(u.right.value - u.right.recognized)}</div>` : '—' },
      { h: 'Tunggakan', cls: 'num', f: u => { const A = psrArrears(u.id, today); return A.length ? `<span class="neg">${A.length} tagihan</span><div class="muted small">${money(sum(A, invoiceBalance))}</div>` : '—'; } },
      { h: 'Status', f: u => `<span class="pill ${u.status === 'vacant' ? 'st-draft' : u.status === 'sealed' ? 'st-void' : 'st-paid'}">${PSR_ST[u.status]}</span>${u.sealedOn ? `<div class="muted small">${fmtDate(u.sealedOn)}</div>` : ''}` },
      { h: '', cls: 'right', f: u => !w ? '' : u.status === 'vacant' ? `<button class="btn sm primary" data-psr-in="${u.id}">Isi pedagang</button>` : `${u.status === 'sealed' ? `<button class="btn sm" data-psr-open="${u.id}">Buka segel</button>` : psrArrears(u.id, today).length >= num(c.sealMonths) ? `<button class="btn sm danger" data-psr-seal="${u.id}">Segel</button>` : ''}<button class="btn sm" data-psr-out="${u.id}">Kosongkan</button>` }], U, { empty: 'Belum ada kios/los.' }) +
    (DB.psrRuns.length ? '<h3>Tagihan bulanan</h3>' + dataTable([{ h: 'Bulan', f: r => periodName(r.month) }, { h: 'Unit', cls: 'num', f: r => r.units }, { h: 'Listrik', cls: 'num', f: r => _nf.format(r.kwh) + ' kWh' }, { h: 'Air', cls: 'num', f: r => _nf.format(r.m3) + ' m³' }, { h: 'Nilai tagihan', cls: 'num', f: r => money(r.total) }, { h: 'Amortisasi hak pakai', cls: 'num', f: r => money(r.amort) }], DB.psrRuns.slice().sort((a, b) => b.month.localeCompare(a.month)).slice(0, 12)) : '') +
    (R.length ? '<h3>Retribusi harian</h3>' + dataTable([{ h: 'Tanggal', f: x => fmtDate(x.date) }, { h: 'Zona', f: x => esc(x.zone) }, { h: 'Pedagang', cls: 'num', f: x => x.count }, { h: 'Karcis', cls: 'num', f: x => money(x.expected) }, { h: 'Disetor', cls: 'num', f: x => money(x.amount) }, { h: 'Kurang setor', cls: 'num', f: x => x.short ? `<span class="neg">${money(x.short)}</span>` : '—' }], R) : '') +
    `<p class="muted small">Tagihan bulanan: sewa (skema sewa), iuran kebersihan ${money(c.cleanFee)} dan keamanan ${money(c.secFee)} per unit, listrik ${money(c.kwhRate)}/kWh dan air ${money(c.m3Rate)}/m³ dari sub-meter kios; jatuh tempo tanggal ${c.dueDay} bulan berikutnya${num(c.taxRate) ? `; PPN ${_nf.format(c.taxRate)}% atas sewa dan iuran` : ''}. Hak pakai ditagih sekali di muka sebagai pendapatan diterima di muka dan diakui bulanan selama masanya; saat pengosongan lebih awal sisanya diakui sekaligus. Unit disegel setelah ${c.sealMonths} tagihan menunggak dan tidak ditagih selama disegel. Penyewa badan dapat memotong PPh 4(2) 10% atas sewa bangunan.</p>`;
}
function pageWasteBank() {
  const head = pageHead('Bank Sampah', '', 'Tabungan nasabah dari setoran sampah terpilah per jenis per kg, penarikan tabungan, penjualan ke pengepul dengan selisih harga, dan opname timbangan.') + indTabs('#/waste-bank');
  if (!indOn('bsampah')) return head + indGate('bsampah');
  const w = can('write'), mo = todayISO().slice(0, 7), K = bskStats(mo), T = DB.bskTypes.slice().sort((a, b) => a.code.localeCompare(b.code)), S = DB.bskSavers.slice().sort((a, b) => a.number.localeCompare(b.number));
  return head + `<div class="filters">${w ? `<button class="btn primary" data-bsk-dep>${icon('plus', 16)} Setoran sampah</button><button class="btn" data-bsk-wd>Penarikan</button><button class="btn" data-bsk-sell>Jual ke pengepul</button><button class="btn" data-bsk-cnt>Opname timbangan</button><button class="btn" data-bsk-sv>Nasabah baru</button><button class="btn" data-bsk-type>Jenis sampah</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Nasabah</span><b>${K.savers}</b><small>${K.active} menyetor bulan ini</small></div><div class="kpi"><span>Tabungan nasabah</span><b>${money(K.savings)}</b><small>ditarik bulan ini ${money(K.out)}</small></div><div class="kpi"><span>Sampah masuk ${periodName(mo)}</span><b>${_nf.format(K.inKg)} kg</b><small>${money(K.inVal)}</small></div><div class="kpi"><span>Selisih harga bulan ini</span><b>${money(K.margin)}</b><small>${_nf.format(K.soldKg)} kg terjual · ${_nf.format(K.marginPct)}%</small></div></div>` +
    '<h3>Stok per jenis</h3>' + dataTable([{ h: 'Jenis', f: t => `<b>${esc(t.code)}</b> ${esc(t.name)}` }, { h: 'Harga beli', cls: 'num', f: t => money(t.buy) + '/kg' }, { h: 'Harga jual', cls: 'num', f: t => money(t.sell) + '/kg' }, { h: 'Stok', cls: 'num', f: t => _nf.format(t.kg) + ' kg' }, { h: 'Nilai', cls: 'num', f: t => money(t.value) }], T, { empty: 'Belum ada jenis sampah.' }) +
    '<h3>Nasabah</h3>' + dataTable([{ h: 'Nasabah', f: s => `<b>${esc(s.number)}</b> ${esc(s.name)}<div class="muted small">${esc([s.group, s.phone].filter(Boolean).join(' · '))}</div>` }, { h: 'Total setor', cls: 'num', f: s => _nf.format(sum(DB.bskTx.filter(t => t.saverId === s.id && t.kind === 'dep'), t => t.kg)) + ' kg' }, { h: 'Saldo', cls: 'num', f: s => money(bskBal(s.id)) }], S, { empty: 'Belum ada nasabah.' }) +
    `<p class="muted small">Setoran nasabah dinilai dengan harga beli per kg dan dicatat sebagai persediaan sampah terpilah sekaligus tabungan nasabah (utang). Penjualan ke pengepul ditagih dengan faktur; harga pokok rata-rata tertimbang dibebankan ke akun yang sama sehingga saldonya adalah selisih harga. Opname timbangan: kekurangan berat dibebankan sebagai susut.</p>`;
}

const psrBanks = () => DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
const psrModal = (title, body, run) => { const m = openModal({ title, body: `<form data-cof class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-cof]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const psrDate = (n = 'date', l = 'Tanggal', v = todayISO()) => field(l, `<input class="input" type="date" name="${n}" value="${v}">`);
const psrBank = () => field('Akun kas / bank', `<select class="input" name="bank">${options(psrBanks(), psrBanks()[0]?.id, { label: acctLabel })}</select>`);
const psrNum = (label, name, val = '', step = 'any') => field(label, `<input class="input num" type="number" step="${step}" name="${name}" value="${val}">`);
const bskSaverSel = () => field('Nasabah *', `<select class="input" name="saver">${DB.bskSavers.map(s => `<option value="${s.id}">${esc(s.number)} ${esc(s.name)} — ${money(bskBal(s.id))}</option>`).join('')}</select>`, 'span2');
CLICK_EXT.push(
  ['[data-psr-unit]', (x, e, { W }) => W(() => psrModal('Unit pasar', `${field('Nomor *', '<input class="input" name="number">')}${field('Jenis *', `<select class="input" name="kind">${Object.entries(PSR_KIND).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${field('Blok', '<input class="input" name="block">')}${psrNum('Luas (m²)', 'size')}${psrNum('Meter listrik awal (kios)', 'kwh', 0)}${psrNum('Meter air awal (kios)', 'm3', 0)}`,
    f => [psrUnitOps({ number: f.number.value, kind: f.kind.value, block: f.block.value.trim(), size: f.size.value, kwh: f.kwh.value, m3: f.m3.value }), 'Unit pasar', 'Unit ditambahkan']))],
  ['[data-psr-in]', (x, e, { W }) => W(() => { const u = byId('psrUnits', x.dataset.psrIn); psrModal(`Isi pedagang — ${u.number}`, `${psrDate()}${field('Pedagang *', `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih' })}</select>`)}${field('Skema *', '<select class="input" name="scheme"><option value="sewa">Sewa bulanan</option><option value="hak">Hak pakai</option></select>')}${psrNum('Sewa per bulan (skema sewa)', 'rent')}${psrNum('Nilai hak pakai (skema hak)', 'value')}${psrNum('Masa hak pakai (tahun)', 'years', 5)}`,
    f => [psrAssignOps(u, { customerId: f.customerId.value, scheme: f.scheme.value, rent: f.rent.value, value: f.value.value, years: f.years.value }, { date: f.date.value }), 'Hunian pasar', f.scheme.value === 'hak' ? 'Faktur hak pakai dibuat' : 'Penyewa dicatat', f.date.value]); })],
  ['[data-psr-bill]', (x, e, { W }) => W(() => { const U = DB.psrUnits.filter(u => (u.status === 'rented' || u.status === 'right') && u.meter); psrModal('Baca meter & terbitkan tagihan', `${field('Bulan', `<input class="input" type="month" name="month" value="${todayISO().slice(0, 7)}">`)}<div class="span2"></div>${U.map(u => `${psrNum(`${u.number} listrik (lalu ${u.lastKwh})`, 'k_' + u.id)}${psrNum(`${u.number} air (lalu ${u.lastM3})`, 'w_' + u.id)}<div></div>`).join('')}`,
    f => { const d = monthEnd(f.month.value + '-01'); return [psrBillOps(f.month.value, Object.fromEntries(U.map(u => [u.id, { kwh: f['k_' + u.id].value, m3: f['w_' + u.id].value }])), { date: d }), 'Tagihan pasar', 'Tagihan bulanan diterbitkan', d]; }); })],
  ['[data-psr-seal]', (x, e, { W }) => W(() => { const u = byId('psrUnits', x.dataset.psrSeal); psrModal(`Segel ${u.number}`, `${psrDate()}<p class="small span3">${esc(partyName('customers', u.customerId))} menunggak ${psrArrears(u.id, todayISO()).length} tagihan.</p>`, f => [psrSealOps(u, { date: f.date.value }), 'Segel kios', 'Unit disegel']); })],
  ['[data-psr-open]', (x, e, { W }) => W(() => { const u = byId('psrUnits', x.dataset.psrOpen); psrModal(`Buka segel ${u.number}`, psrDate(), f => [psrUnsealOps(u, { date: f.date.value }), 'Segel kios', 'Segel dibuka']); })],
  ['[data-psr-out]', (x, e, { W }) => W(() => { const u = byId('psrUnits', x.dataset.psrOut), rest = u.right ? u.right.value - u.right.recognized : 0; psrModal(`Kosongkan ${u.number}`, `${psrDate()}<p class="small span3">${esc(partyName('customers', u.customerId))} keluar.${rest > 0 ? ` Sisa hak pakai ${money(rest)} diakui sebagai pendapatan.` : ''}</p>`, f => [psrVacateOps(u, { date: f.date.value }), 'Hunian pasar', 'Unit dikosongkan', f.date.value]); })],
  ['[data-psr-ret]', (x, e, { W }) => W(() => psrModal('Retribusi harian PKL', `${psrDate()}${field('Zona *', '<input class="input" name="zone">')}${psrNum('Jumlah pedagang *', 'count')}${psrNum('Tarif per pedagang *', 'rate', 5000)}${psrNum('Disetor juru pungut (kosong = penuh)', 'amount')}${psrBank()}`,
    f => [psrRetribOps({ date: f.date.value, zone: f.zone.value, count: f.count.value, rate: f.rate.value, amount: f.amount.value, bank: f.bank.value }), 'Retribusi pasar', 'Retribusi dicatat', f.date.value]))],
  ['[data-psr-cfg]', (x, e, { A }) => A(() => { const c = psrCfg(); psrModal('Tarif & iuran pasar', `${psrNum('Iuran kebersihan/unit', 'clean', c.cleanFee)}${psrNum('Iuran keamanan/unit', 'sec', c.secFee)}${psrNum('Tarif listrik/kWh', 'kwh', c.kwhRate)}${psrNum('Tarif air/m³', 'm3', c.m3Rate)}${psrNum('Tanggal jatuh tempo', 'due', c.dueDay)}${psrNum('Segel setelah (tagihan)', 'seal', c.sealMonths)}${psrNum('PPN atas sewa & iuran (%)', 'tax', c.taxRate)}`,
    f => { saveCompany({ ...DB.company, market: { cleanFee: num(f.clean.value), secFee: num(f.sec.value), kwhRate: num(f.kwh.value), m3Rate: num(f.m3.value), dueDay: Math.min(28, Math.max(1, num(f.due.value))), sealMonths: Math.max(1, num(f.seal.value)), taxRate: num(f.tax.value) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
  ['[data-bsk-type]', (x, e, { W }) => W(() => psrModal('Jenis sampah', `${field('Kode *', '<input class="input" name="code">')}${field('Nama *', '<input class="input" name="name">', 'span2')}${psrNum('Harga beli nasabah/kg *', 'buy')}${psrNum('Harga jual pengepul/kg *', 'sell')}`,
    f => [bskTypeOps({ code: f.code.value, name: f.name.value.trim(), buy: f.buy.value, sell: f.sell.value }), 'Jenis sampah', 'Jenis sampah ditambahkan']))],
  ['[data-bsk-sv]', (x, e, { W }) => W(() => psrModal('Nasabah baru', `${psrDate()}${field('Nama *', '<input class="input" name="name">', 'span2')}${field('Telepon', '<input class="input" name="phone">')}${field('Kelompok/RT', '<input class="input" name="group">')}`,
    f => [bskSaverOps({ date: f.date.value, name: f.name.value.trim(), phone: f.phone.value.trim(), group: f.group.value.trim() }), 'Nasabah bank sampah', 'Nasabah ditambahkan']))],
  ['[data-bsk-dep]', (x, e, { W }) => W(() => { if (!DB.bskSavers.length || !DB.bskTypes.length) return toast('Tambahkan jenis sampah dan nasabah terlebih dahulu', 'err'); psrModal('Setoran sampah', `${psrDate()}${bskSaverSel()}${DB.bskTypes.map(t => psrNum(`${t.name} (kg) @ ${money(t.buy)}`, 'kg_' + t.id)).join('')}`,
    f => [bskDepositOps(byId('bskSavers', f.saver.value), DB.bskTypes.map(t => ({ typeId: t.id, kg: f['kg_' + t.id].value })), { date: f.date.value }), 'Setoran sampah', 'Setoran dicatat ke tabungan', f.date.value]); })],
  ['[data-bsk-wd]', (x, e, { W }) => W(() => { if (!DB.bskSavers.length) return toast('Belum ada nasabah', 'err'); psrModal('Penarikan tabungan', `${psrDate()}${bskSaverSel()}${psrNum('Jumlah *', 'amount')}${psrBank()}`,
    f => [bskWithdrawOps(byId('bskSavers', f.saver.value), { date: f.date.value, amount: f.amount.value, bank: f.bank.value }), 'Penarikan tabungan sampah', 'Penarikan dicatat', f.date.value]); })],
  ['[data-bsk-sell]', (x, e, { W }) => W(() => { const T = DB.bskTypes.filter(t => t.kg > 0); if (!T.length) return toast('Belum ada stok sampah', 'err'); psrModal('Jual ke pengepul', `${psrDate()}${field('Pengepul *', `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih' })}</select>`, 'span2')}${T.map(t => `${psrNum(`${t.name} (stok ${_nf.format(t.kg)} kg)`, 'kg_' + t.id)}${psrNum(`Harga ${t.name}/kg`, 'pr_' + t.id, t.sell)}<div></div>`).join('')}`,
    f => [bskSellOps(f.customerId.value, T.map(t => ({ typeId: t.id, kg: f['kg_' + t.id].value, price: f['pr_' + t.id].value })), { date: f.date.value }), 'Penjualan sampah', 'Faktur penjualan sampah dibuat', f.date.value]); })],
  ['[data-bsk-cnt]', (x, e, { W }) => W(() => { if (!DB.bskTypes.length) return toast('Belum ada jenis sampah', 'err'); psrModal('Opname timbangan', `${psrDate()}<div class="span2"></div>${DB.bskTypes.map(t => psrNum(`${t.name} — buku ${_nf.format(t.kg)} kg`, 'n_' + t.id)).join('')}`,
    f => [bskCountOps(Object.fromEntries(DB.bskTypes.map(t => [t.id, f['n_' + t.id].value])), { date: f.date.value }), 'Opname sampah', 'Hasil opname dicatat', f.date.value]); })],
);
