/* =========================================================
   Batch CT — Rumah duka/pemakaman & perusahaan penempatan pekerja migran (P3MI)
   1. Rumah duka: paket layanan (harga dasar) + ruang semayam per hari + ambulans per km + tambahan, kavling makam
      sebagai persediaan pada biaya pengembangan per blok, penjualan kavling dengan dana perawatan makam
      (diterima di muka, diakui bulanan selama masa perawatan), pemakaman pada kavling yang sudah terjual
   2. P3MI: calon pekerja per negara & pemberi kerja dengan tahapan (daftar → pelatihan → medis → visa → berangkat),
      biaya penempatan dibayar dulu sebagai dana talangan per calon, pembebanan ke calon PMI hanya untuk jabatan
      yang tidak bebas biaya dan dibatasi plafon, keberangkatan menagih pemberi kerja (talangan + jasa penempatan),
      pembatalan menghapus talangan dan mengembalikan pembayaran calon PMI
   ========================================================= */
Object.assign(IND_MODS, {
  duka: ['Rumah duka & pemakaman', 'Paket layanan duka, ruang semayam & ambulans, kavling makam sebagai persediaan, dana perawatan makam diakui bertahap.', '#/funeral'],
  p3mi: ['Penempatan pekerja migran (P3MI)', 'Tahapan calon PMI, dana talangan biaya penempatan, batas pembebanan ke calon PMI, penagihan pemberi kerja, pembatalan.', '#/migrant-workers'],
});
Object.assign(IND_ACCTS, {
  duka: [['1-1256', 'Persediaan Kavling Makam', 'oca', 'fun_plot_stock'], ['2-2183', 'Dana Perawatan Makam Diterima di Muka', 'ocl', 'fun_care'], ['4-4097', 'Pendapatan Layanan Duka', 'income', 'fun_svc'], ['4-4098', 'Penjualan Kavling Makam', 'income', 'fun_plot'], ['4-4099', 'Pendapatan Perawatan Makam', 'income', 'fun_care_rev'], ['5-5069', 'HPP Kavling Makam', 'cogs', 'fun_plot_cogs']],
  p3mi: [['1-1257', 'Dana Talangan Biaya Penempatan PMI', 'oca', 'pmi_adv'], ['4-4101', 'Pendapatan Jasa Penempatan PMI', 'income', 'pmi_rev'], ['6-6061', 'Beban Penempatan Batal', 'expense', 'pmi_loss']],
});
const funA = k => sysAcct(k)?.id || '';
const funJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });

/* ---------- Rumah duka ---------- */
const FUN_DEF = { packages: { dasar: ['Paket dasar', 15000000], standar: ['Paket standar', 30000000], premium: ['Paket premium', 60000000] }, roomRate: 2500000, kmRate: 15000, careYears: 20, carePerYear: 600000 };
const funCfg = () => { const c = DB.company.funeral || {}; return { ...FUN_DEF, ...c, packages: { ...FUN_DEF.packages, ...(c.packages || {}) } }; };
function funCaseOps({ date, customerId, deceased, pkg, roomDays, km, extras }, alloc = numberAllocator(), cfg = funCfg()) {
  if (!customerId || !deceased) throw new Error('Isi keluarga (pelanggan) dan nama almarhum/almarhumah'); const P = cfg.packages[pkg]; if (!P) throw new Error('Pilih paket layanan');
  const rd = Math.round(num(roomDays)), k = round2(num(km)), L = [{ itemId: '', desc: `${P[0]} — alm. ${deceased}`, qty: 1, rate: num(P[1]), taxable: false, incAcct: funA('fun_svc') }];
  if (rd > 0) L.push({ itemId: '', desc: `Ruang semayam ${rd} hari`, qty: rd, rate: num(cfg.roomRate), taxable: false, incAcct: funA('fun_svc') });
  if (k > 0) L.push({ itemId: '', desc: `Ambulans/mobil jenazah ${_nf.format(k)} km`, qty: k, rate: num(cfg.kmRate), taxable: false, incAcct: funA('fun_svc') });
  for (const x of extras || []) { const a = round2(num(x.amount)); if (x.desc && a > 0) L.push({ itemId: '', desc: x.desc, qty: 1, rate: a, taxable: false, incAcct: funA('fun_svc') }); }
  const c = { id: uid(), number: `DK-${String(DB.funCases.length + 1).padStart(4, '0')}`, date, customerId, deceased, pkg, roomDays: rd, km: k };
  const inv = ind3Inv(customerId, date, L, { taxRate: 0, funCaseId: c.id, memo: `Layanan duka ${c.number}` }, alloc); c.invoiceId = inv.id;
  return [{ coll: 'invoices', data: inv }, { coll: 'funCases', data: c }];
}
/* Pengembangan kavling: biaya dibagi rata ke jumlah kavling pada blok */
function funPlotDevOps({ date, vendorId, block, count, amount }, alloc = numberAllocator()) {
  const n = Math.round(num(count)), a = round2(num(amount)), b = String(block || '').trim().toUpperCase(); if (!b || !(n > 0) || !(a > 0) || !vendorId) throw new Error('Isi blok, jumlah kavling, kontraktor, dan biaya');
  if (DB.funPlots.some(p => p.block === b)) throw new Error(`Blok ${b} sudah ada`);
  const each = Math.round(a / n), bill = { id: uid(), number: alloc('bill'), date, dueDate: addDays(date, 30), vendorId, refNo: '', taxRate: 0, currency: HOME_CUR, fxRate: 1, memo: `Pengembangan blok makam ${b}`, created: new Date().toISOString(), lines: [{ itemId: '', acct: funA('fun_plot_stock'), desc: `Pengembangan ${n} kavling blok ${b}`, qty: 1, rate: a, taxable: false }] };
  return [{ coll: 'bills', data: bill }, ...Array.from({ length: n }, (_, i) => ({ coll: 'funPlots', data: { id: uid(), number: `${b}-${String(i + 1).padStart(3, '0')}`, block: b, cost: i === n - 1 ? round2(a - each * (n - 1)) : each, status: 'avail' } }))];
}
function funPlotSellOps(p, { date, customerId, price, careYears, carePerYear }, alloc = numberAllocator(), cfg = funCfg()) {
  if (p.status !== 'avail') throw new Error(`Kavling ${p.number} tidak tersedia`); const pr = round2(num(price)); if (!customerId || !(pr > 0)) throw new Error('Isi pembeli dan harga kavling');
  const y = Math.round(careYears === '' || careYears == null ? cfg.careYears : num(careYears)), cy = round2(carePerYear === '' || carePerYear == null ? cfg.carePerYear : num(carePerYear)), care = round2(y * cy);
  const L = [{ itemId: '', desc: `Kavling makam ${p.number}`, qty: 1, rate: pr, taxable: false, incAcct: funA('fun_plot') }]; if (care > 0) L.push({ itemId: '', desc: `Dana perawatan makam ${y} tahun × ${money(cy)}`, qty: y, rate: cy, taxable: false, incAcct: funA('fun_care') });
  const inv = ind3Inv(customerId, date, L, { taxRate: 0, funPlotId: p.id }, alloc);
  const j = funJ(date, `HPP kavling ${p.number}`, [{ acct: funA('fun_plot_cogs'), debit: p.cost }, { acct: funA('fun_plot_stock'), credit: p.cost }], { funPlotId: p.id }, alloc);
  return [{ coll: 'invoices', data: inv }, { coll: 'journals', data: j }, { coll: 'funPlots', data: { ...p, status: 'sold', customerId, soldOn: date, price: pr, care: care > 0 ? { total: care, months: y * 12, done: 0, recognized: 0, start: date.slice(0, 7) } : null, invoiceId: inv.id } }];
}
function funBurialOps(p, { date, deceased }) {
  if (p.status !== 'sold') throw new Error(p.status === 'used' ? `Kavling ${p.number} sudah terpakai` : `Kavling ${p.number} belum terjual`); if (!deceased) throw new Error('Isi nama almarhum/almarhumah');
  return [{ coll: 'funPlots', data: { ...p, status: 'used', deceased, buriedOn: date } }];
}
/* Pengakuan dana perawatan bulanan */
function funCareOps(month, alloc = numberAllocator()) {
  if (DB.funCareRuns.some(r => r.month === month)) throw new Error(`Pengakuan perawatan ${periodName(month)} sudah dicatat`);
  const P = DB.funPlots.filter(p => p.care && p.care.done < p.care.months && p.care.start <= month); if (!P.length) throw new Error('Tidak ada dana perawatan untuk diakui');
  const ops = [], rows = P.map(p => { const c = p.care, a = c.done === c.months - 1 ? round2(c.total - c.recognized) : Math.round(c.total / c.months); ops.push({ coll: 'funPlots', data: { ...p, care: { ...c, done: c.done + 1, recognized: round2(c.recognized + a) } } }); return a; });
  const amt = round2(sum(rows, x => x)), date = monthEnd(month + '-01');
  return [{ coll: 'journals', data: funJ(date, `Pengakuan dana perawatan makam ${periodName(month)} — ${P.length} kavling`, [{ acct: funA('fun_care'), debit: amt }, { acct: funA('fun_care_rev'), credit: amt }], {}, alloc) }, ...ops, { coll: 'funCareRuns', data: { id: uid(), month, plots: P.length, amount: amt } }];
}
function funStats(month = todayISO().slice(0, 7)) {
  const P = DB.funPlots, C = DB.funCases.filter(c => c.date.slice(0, 7) === month);
  return { plots: P.length, avail: P.filter(p => p.status === 'avail').length, sold: P.filter(p => p.status === 'sold').length, used: P.filter(p => p.status === 'used').length, stock: acctBalance(funA('fun_plot_stock')), care: acctBalance(funA('fun_care')), cases: C.length, svc: round2(sum(C, c => salesTotals(byId('invoices', c.invoiceId) || { lines: [] }).total)) };
}

/* ---------- P3MI ---------- */
const PMI_STAGES = ['daftar', 'pelatihan', 'medis', 'visa', 'berangkat'];
const PMI_STAGE_L = { daftar: 'Daftar', pelatihan: 'Pelatihan', medis: 'Medis', visa: 'Visa & dokumen', berangkat: 'Berangkat', batal: 'Batal' };
const PMI_COST = { pelatihan: 'Pelatihan & uji kompetensi', medis: 'Pemeriksaan kesehatan', visa: 'Visa & legalisasi', tiket: 'Tiket keberangkatan', lain: 'Lainnya' };
const PMI_DEF = { fee: 5000000, workerCap: 0 };
const pmiCfg = () => ({ ...PMI_DEF, ...(DB.company.p3mi || {}) });
function pmiCandOps(d) {
  if (!d.name || !d.country || !d.customerId) throw new Error('Isi nama calon PMI, negara tujuan, dan pemberi kerja');
  return [{ coll: 'pmiCands', data: { id: uid(), number: `CPMI-${String(DB.pmiCands.length + 1).padStart(4, '0')}`, name: d.name, idNo: d.idNo || '', country: d.country, job: d.job || '', customerId: d.customerId, zeroCost: !!d.zeroCost, stage: 'daftar', costs: [], charged: 0, registered: d.date || todayISO() } }];
}
const pmiAdv = c => round2(sum(c.costs, x => x.amount) - c.charged);
function pmiStageOps(c, stage) {
  const i = PMI_STAGES.indexOf(c.stage), j = PMI_STAGES.indexOf(stage); if (c.stage === 'batal' || c.stage === 'berangkat') throw new Error('Proses sudah selesai');
  if (j !== i + 1 || stage === 'berangkat') throw new Error(`Tahap berikutnya adalah ${PMI_STAGE_L[PMI_STAGES[i + 1]]}${PMI_STAGES[i + 1] === 'berangkat' ? ' (lewat tombol Berangkat)' : ''}`);
  return [{ coll: 'pmiCands', data: { ...c, stage } }];
}
function pmiCostOps(c, { date, kind, vendorId, amount }, alloc = numberAllocator()) {
  if (c.stage === 'batal' || c.stage === 'berangkat') throw new Error('Proses sudah selesai'); if (!PMI_COST[kind]) throw new Error('Pilih jenis biaya');
  const a = round2(num(amount)); if (!vendorId || !(a > 0)) throw new Error('Isi pemasok dan biaya');
  const bill = { id: uid(), number: alloc('bill'), date, dueDate: addDays(date, 14), vendorId, refNo: '', taxRate: 0, currency: HOME_CUR, fxRate: 1, memo: `${PMI_COST[kind]} — ${c.number} ${c.name}`, created: new Date().toISOString(), pmiCandId: c.id, lines: [{ itemId: '', acct: funA('pmi_adv'), desc: `${PMI_COST[kind]} ${c.name} (talangan)`, qty: 1, rate: a, taxable: false }] };
  return [{ coll: 'bills', data: bill }, { coll: 'pmiCands', data: { ...c, costs: [...c.costs, { date, kind, vendorId, amount: a, billId: bill.id }] } }];
}
/* Pembebanan ke calon PMI: dilarang untuk jabatan bebas biaya; dibatasi plafon */
function pmiChargeOps(c, { date, amount, bank }, alloc = numberAllocator(), cfg = pmiCfg()) {
  if (c.zeroCost) throw new Error('Jabatan ini bebas biaya penempatan — biaya tidak boleh dibebankan ke calon PMI');
  const a = round2(num(amount)); if (!(a > 0)) throw new Error('Isi jumlah'); if (!bank) throw new Error('Pilih akun kas');
  if (num(cfg.workerCap) > 0 && c.charged + a > num(cfg.workerCap)) throw new Error(`Melebihi plafon biaya yang boleh dibebankan ke calon PMI ${money(cfg.workerCap)} (sudah ${money(c.charged)})`);
  if (a > pmiAdv(c) + 0.004) throw new Error(`Melebihi talangan yang belum tertagih ${money(pmiAdv(c))}`);
  return [{ coll: 'journals', data: funJ(date, `Pembayaran biaya penempatan oleh ${c.name} (${c.number})`, [{ acct: bank, debit: a }, { acct: funA('pmi_adv'), credit: a }], { pmiCandId: c.id }, alloc) }, { coll: 'pmiCands', data: { ...c, charged: round2(c.charged + a) } }];
}
function pmiDeployOps(c, { date, fee }, alloc = numberAllocator(), cfg = pmiCfg()) {
  if (c.stage !== 'visa') throw new Error('Keberangkatan hanya setelah tahap visa & dokumen');
  const adv = pmiAdv(c), f = round2(fee === '' || fee == null ? cfg.fee : num(fee)), L = [];
  if (adv > 0) L.push({ itemId: '', desc: `Penggantian biaya penempatan ${c.name} (${c.number})`, qty: 1, rate: adv, taxable: false, incAcct: funA('pmi_adv') });
  if (f > 0) L.push({ itemId: '', desc: `Jasa penempatan ${c.name} — ${c.country}${c.job ? ' / ' + c.job : ''}`, qty: 1, rate: f, taxable: false, incAcct: funA('pmi_rev') });
  if (!L.length) throw new Error('Tidak ada yang ditagihkan');
  const inv = ind3Inv(c.customerId, date, L, { taxRate: 0, pmiCandId: c.id }, alloc);
  return [{ coll: 'invoices', data: inv }, { coll: 'pmiCands', data: { ...c, stage: 'berangkat', departed: date, invoiceId: inv.id, billedAdv: adv, fee: f } }];
}
/* Pembatalan: talangan dihapus sebagai beban; pembayaran calon PMI dikembalikan */
function pmiCancelOps(c, { date, reason, bank }, alloc = numberAllocator()) {
  if (c.stage === 'batal' || c.stage === 'berangkat') throw new Error('Proses sudah selesai'); if (!reason) throw new Error('Isi alasan pembatalan'); if (c.charged > 0 && !bank) throw new Error('Pilih akun kas untuk pengembalian');
  const adv = pmiAdv(c), L = [];
  if (adv > 0) L.push({ acct: funA('pmi_loss'), debit: adv }, { acct: funA('pmi_adv'), credit: adv });
  if (c.charged > 0) L.push({ acct: funA('pmi_loss'), debit: c.charged }, { acct: bank, credit: c.charged });
  const ops = L.length ? [{ coll: 'journals', data: funJ(date, `Pembatalan penempatan ${c.name} (${c.number}) — ${reason}`, L, { pmiCandId: c.id }, alloc) }] : [];
  return [...ops, { coll: 'pmiCands', data: { ...c, stage: 'batal', cancelled: date, reason, writeOff: adv, refunded: c.charged } }];
}
function pmiStats(month = todayISO().slice(0, 7)) {
  const C = DB.pmiCands, by = Object.fromEntries([...PMI_STAGES, 'batal'].map(s => [s, C.filter(c => c.stage === s).length])), D = C.filter(c => c.departed && c.departed.slice(0, 7) === month), ct = {};
  for (const c of C.filter(x => x.stage === 'berangkat')) ct[c.country] = (ct[c.country] || 0) + 1;
  return { total: C.length, by, adv: acctBalance(funA('pmi_adv')), deployed: D.length, fees: round2(sum(D, c => c.fee)), countries: Object.entries(ct).sort((a, b) => b[1] - a[1]) };
}

/* ---------- Halaman ---------- */
function pageFuneral() {
  const head = pageHead('Rumah Duka & Pemakaman', '', 'Paket layanan duka dengan ruang semayam dan ambulans, kavling makam sebagai persediaan, penjualan kavling dengan dana perawatan yang diakui bertahap, dan pencatatan pemakaman.') + indTabs('#/funeral');
  if (!indOn('duka')) return head + indGate('duka');
  const w = can('write'), c = funCfg(), mo = todayISO().slice(0, 7), K = funStats(mo), C = DB.funCases.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 20), P = DB.funPlots.slice().sort((a, b) => a.number.localeCompare(b.number));
  const ST = { avail: ['Tersedia', 'st-draft'], sold: ['Terjual', 'st-sent'], used: ['Terpakai', 'st-paid'] };
  return head + `<div class="filters">${w ? `<button class="btn primary" data-fun-case>${icon('plus', 16)} Layanan duka</button><button class="btn" data-fun-dev>Pengembangan blok</button>${K.care > 0 ? '<button class="btn" data-fun-care>Akui dana perawatan</button>' : ''}` : ''}${can('admin') ? `<button class="btn" data-fun-cfg>${icon('gear', 16)} Paket & tarif</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Layanan ${periodName(mo)}</span><b>${K.cases}</b><small>${money(K.svc)}</small></div><div class="kpi"><span>Kavling</span><b>${K.plots}</b><small>${K.avail} tersedia · ${K.sold} terjual · ${K.used} terpakai</small></div><div class="kpi"><span>Persediaan kavling</span><b>${money(K.stock)}</b></div><div class="kpi"><span>Dana perawatan diterima di muka</span><b>${money(K.care)}</b></div></div>` +
    (C.length ? '<h3>Layanan duka</h3>' + dataTable([{ h: 'No.', f: x => `<b>${esc(x.number)}</b> ${fmtDate(x.date)}` }, { h: 'Almarhum/ah', f: x => esc(x.deceased) }, { h: 'Keluarga', f: x => esc(partyName('customers', x.customerId)) }, { h: 'Paket', f: x => `${esc(c.packages[x.pkg]?.[0] || x.pkg)}<div class="muted small">${x.roomDays ? x.roomDays + ' hari semayam' : ''}${x.km ? ` · ${_nf.format(x.km)} km` : ''}</div>` }, { h: 'Nilai', cls: 'num', f: x => money(salesTotals(byId('invoices', x.invoiceId) || { lines: [] }).total) }], C) : '') +
    '<h3>Kavling makam</h3>' + dataTable([{ h: 'Kavling', f: p => `<b>${esc(p.number)}</b><div class="muted small">biaya ${money(p.cost)}</div>` }, { h: 'Status', f: p => `<span class="pill ${ST[p.status][1]}">${ST[p.status][0]}</span>` }, { h: 'Pemilik', f: p => p.customerId ? esc(partyName('customers', p.customerId)) : '—' }, { h: 'Dimakamkan', f: p => p.deceased ? `${esc(p.deceased)}<div class="muted small">${fmtDate(p.buriedOn)}</div>` : '—' },
      { h: 'Perawatan', cls: 'num', f: p => p.care ? `${money(p.care.total)}<div class="muted small">${p.care.done}/${p.care.months} bln diakui</div>` : '—' },
      { h: '', cls: 'right', f: p => !w ? '' : p.status === 'avail' ? `<button class="btn sm" data-fun-sell="${p.id}">Jual</button>` : p.status === 'sold' ? `<button class="btn sm" data-fun-bury="${p.id}">Pemakaman</button>` : '' }], P, { empty: 'Belum ada kavling.' }) +
    `<p class="muted small">Paket: ${Object.values(c.packages).map(([l, p]) => `${l} ${money(p)}`).join(' · ')}; ruang semayam ${money(c.roomRate)}/hari; mobil jenazah ${money(c.kmRate)}/km. Biaya pengembangan blok dibagi rata ke kavling sebagai persediaan dan menjadi HPP saat terjual. Dana perawatan makam (bawaan ${c.careYears} tahun × ${money(c.carePerYear)}) dicatat sebagai pendapatan diterima di muka dan diakui bulanan.</p>`;
}
function pageMigrantWorkers() {
  const head = pageHead('Penempatan Pekerja Migran (P3MI)', '', 'Tahapan calon PMI, dana talangan biaya penempatan per calon, batas pembebanan biaya ke calon PMI, penagihan pemberi kerja saat berangkat, dan pembatalan.') + indTabs('#/migrant-workers');
  if (!indOn('p3mi')) return head + indGate('p3mi');
  const w = can('write'), c = pmiCfg(), mo = todayISO().slice(0, 7), K = pmiStats(mo), C = DB.pmiCands.slice().sort((a, b) => b.number.localeCompare(a.number));
  return head + `<div class="filters">${w ? `<button class="btn primary" data-pmi-new>${icon('plus', 16)} Calon PMI</button>` : ''}${can('admin') ? `<button class="btn" data-pmi-cfg>${icon('gear', 16)} Pengaturan</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Calon PMI</span><b>${K.total}</b><small>${['daftar', 'pelatihan', 'medis', 'visa'].map(s => `${PMI_STAGE_L[s]} ${K.by[s]}`).join(' · ')}</small></div><div class="kpi"><span>Berangkat ${periodName(mo)}</span><b>${K.deployed}</b><small>jasa ${money(K.fees)} · total ${K.by.berangkat} · batal ${K.by.batal}</small></div><div class="kpi"><span>Dana talangan</span><b>${money(K.adv)}</b></div></div>` +
    dataTable([{ h: 'Calon PMI', f: x => `<b>${esc(x.number)}</b> ${esc(x.name)}<div class="muted small">${esc(x.country)}${x.job ? ' · ' + esc(x.job) : ''}${x.zeroCost ? ' · bebas biaya' : ''}</div>` }, { h: 'Pemberi kerja', f: x => esc(partyName('customers', x.customerId)) },
      { h: 'Tahap', f: x => `<span class="pill ${x.stage === 'berangkat' ? 'st-paid' : x.stage === 'batal' ? 'st-void' : 'st-draft'}">${PMI_STAGE_L[x.stage]}</span>` },
      { h: 'Talangan', cls: 'num', f: x => `${money(sum(x.costs, y => y.amount))}${x.charged ? `<div class="muted small">dibayar calon ${money(x.charged)}</div>` : ''}` },
      { h: '', cls: 'right', f: x => !w || x.stage === 'batal' || x.stage === 'berangkat' ? '' : `${x.stage !== 'visa' ? `<button class="btn sm" data-pmi-next="${x.id}">${PMI_STAGE_L[PMI_STAGES[PMI_STAGES.indexOf(x.stage) + 1]]}</button>` : `<button class="btn sm primary" data-pmi-go="${x.id}">Berangkat</button>`}<button class="btn sm" data-pmi-cost="${x.id}">Biaya</button>${x.zeroCost ? '' : `<button class="btn sm" data-pmi-chg="${x.id}">Bayar calon</button>`}<button class="btn sm danger" data-pmi-cancel="${x.id}">Batal</button>` }], C, { empty: 'Belum ada calon PMI.' }) +
    (K.countries.length ? `<p class="small">Penempatan per negara: ${K.countries.map(([k, v]) => `${esc(k)} ${v}`).join(' · ')}</p>` : '') +
    `<p class="muted small">Biaya pelatihan, medis, visa, dan tiket dibayar dulu sebagai dana talangan per calon PMI. Untuk jabatan bebas biaya penempatan, biaya tidak dapat dibebankan ke calon PMI${num(c.workerCap) ? `; jabatan lain dibatasi plafon ${money(c.workerCap)}` : ''}. Saat berangkat, pemberi kerja ditagih sisa talangan + jasa penempatan (bawaan ${money(c.fee)}). Pembatalan menghapus talangan sebagai beban dan mengembalikan pembayaran calon PMI.</p>`;
}

const funBanks = () => DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
const funModal = (title, body, run) => { const m = openModal({ title, body: `<form data-funf class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-funf]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const funDate = () => field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`);
const funBank = () => field('Akun kas / bank', `<select class="input" name="bank">${options(funBanks(), funBanks()[0]?.id, { label: acctLabel })}</select>`);
const funNum = (label, name, val = '') => field(label, `<input class="input num" type="number" step="any" name="${name}" value="${val}">`);
const funCust = label => field(label, `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih' })}</select>`);
const funVend = label => field(label, `<select class="input" name="vendorId">${options(DB.vendors.filter(v => v.active !== false), '', { blank: 'Pilih' })}</select>`);
CLICK_EXT.push(
  ['[data-fun-case]', (x, e, { W }) => W(() => { const c = funCfg(); funModal('Layanan duka', `${funDate()}${funCust('Keluarga (pelanggan) *')}${field('Almarhum/almarhumah *', '<input class="input" name="deceased">')}${field('Paket *', `<select class="input" name="pkg">${Object.entries(c.packages).map(([k, [l, p]]) => `<option value="${k}">${l} — ${money(p)}</option>`).join('')}</select>`)}${funNum('Ruang semayam (hari)', 'days', 0)}${funNum('Mobil jenazah (km)', 'km', 0)}${field('Tambahan', '<input class="input" name="xdesc" placeholder="mis. peti jati">', 'span2')}${funNum('Nilai tambahan', 'xamt')}`,
    f => [funCaseOps({ date: f.date.value, customerId: f.customerId.value, deceased: f.deceased.value.trim(), pkg: f.pkg.value, roomDays: f.days.value, km: f.km.value, extras: [{ desc: f.xdesc.value.trim(), amount: f.xamt.value }] }), 'Layanan duka', 'Faktur layanan duka dibuat', f.date.value]); })],
  ['[data-fun-dev]', (x, e, { W }) => W(() => funModal('Pengembangan blok makam', `${funDate()}${field('Blok *', '<input class="input" name="block">')}${funNum('Jumlah kavling *', 'count')}${funVend('Kontraktor *')}${funNum('Biaya pengembangan *', 'amount')}`,
    f => [funPlotDevOps({ date: f.date.value, block: f.block.value, count: f.count.value, vendorId: f.vendorId.value, amount: f.amount.value }), 'Kavling makam', 'Kavling ditambahkan', f.date.value]))],
  ['[data-fun-sell]', (x, e, { W }) => W(() => { const p = byId('funPlots', x.dataset.funSell), c = funCfg(); funModal(`Jual kavling ${p.number}`, `${funDate()}${funCust('Pembeli *')}${funNum('Harga kavling *', 'price')}${funNum('Masa perawatan (tahun)', 'years', c.careYears)}${funNum('Perawatan per tahun', 'per', c.carePerYear)}`,
    f => [funPlotSellOps(p, { date: f.date.value, customerId: f.customerId.value, price: f.price.value, careYears: f.years.value, carePerYear: f.per.value }), 'Kavling makam', 'Faktur kavling dibuat', f.date.value]); })],
  ['[data-fun-bury]', (x, e, { W }) => W(() => { const p = byId('funPlots', x.dataset.funBury); funModal(`Pemakaman di ${p.number}`, `${funDate()}${field('Almarhum/almarhumah *', '<input class="input" name="deceased">', 'span2')}`, f => [funBurialOps(p, { date: f.date.value, deceased: f.deceased.value.trim() }), 'Pemakaman', 'Pemakaman dicatat']); })],
  ['[data-fun-care]', (x, e, { W }) => W(() => funModal('Akui dana perawatan', field('Bulan', `<input class="input" type="month" name="month" value="${todayISO().slice(0, 7)}">`), f => [funCareOps(f.month.value), 'Perawatan makam', 'Pengakuan dicatat', monthEnd(f.month.value + '-01')]))],
  ['[data-fun-cfg]', (x, e, { A }) => A(() => { const c = funCfg(); funModal('Paket & tarif', `${Object.entries(c.packages).map(([k, [l, p]]) => funNum(l, 'p_' + k, p)).join('')}${funNum('Ruang semayam/hari', 'room', c.roomRate)}${funNum('Mobil jenazah/km', 'km', c.kmRate)}${funNum('Masa perawatan (tahun)', 'years', c.careYears)}${funNum('Perawatan per tahun', 'per', c.carePerYear)}`,
    f => { saveCompany({ ...DB.company, funeral: { packages: Object.fromEntries(Object.entries(c.packages).map(([k, [l]]) => [k, [l, num(f['p_' + k].value)]])), roomRate: num(f.room.value), kmRate: num(f.km.value), careYears: num(f.years.value), carePerYear: num(f.per.value) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
  ['[data-pmi-new]', (x, e, { W }) => W(() => funModal('Calon PMI', `${funDate()}${field('Nama *', '<input class="input" name="name">')}${field('NIK', '<input class="input" name="idNo">')}${field('Negara tujuan *', '<input class="input" name="country">')}${field('Jabatan', '<input class="input" name="job">')}${funCust('Pemberi kerja *')}${field('Bebas biaya penempatan', '<select class="input" name="zero"><option value="">Tidak</option><option value="1">Ya</option></select>')}`,
    f => [pmiCandOps({ date: f.date.value, name: f.name.value.trim(), idNo: f.idNo.value.trim(), country: f.country.value.trim(), job: f.job.value.trim(), customerId: f.customerId.value, zeroCost: !!f.zero.value }), 'Calon PMI', 'Calon PMI didaftarkan']))],
  ['[data-pmi-next]', (x, e, { W }) => W(async () => { const c = byId('pmiCands', x.dataset.pmiNext); try { await commitBatch(pmiStageOps(c, PMI_STAGES[PMI_STAGES.indexOf(c.stage) + 1]), 'Calon PMI'); toast('Tahap diperbarui'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-pmi-cost]', (x, e, { W }) => W(() => { const c = byId('pmiCands', x.dataset.pmiCost); funModal(`Biaya — ${c.name}`, `${funDate()}${field('Jenis *', `<select class="input" name="kind">${Object.entries(PMI_COST).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${funVend('Pemasok *')}${funNum('Biaya *', 'amount')}`,
    f => [pmiCostOps(c, { date: f.date.value, kind: f.kind.value, vendorId: f.vendorId.value, amount: f.amount.value }), 'Biaya penempatan', 'Biaya talangan dicatat', f.date.value]); })],
  ['[data-pmi-chg]', (x, e, { W }) => W(() => { const c = byId('pmiCands', x.dataset.pmiChg); funModal(`Pembayaran oleh ${c.name}`, `${funDate()}${funNum(`Jumlah (talangan ${money(pmiAdv(c))}) *`, 'amount')}${funBank()}`,
    f => [pmiChargeOps(c, { date: f.date.value, amount: f.amount.value, bank: f.bank.value }), 'Biaya penempatan', 'Pembayaran calon PMI dicatat', f.date.value]); })],
  ['[data-pmi-go]', (x, e, { W }) => W(() => { const c = byId('pmiCands', x.dataset.pmiGo); funModal(`Keberangkatan ${c.name}`, `${funDate()}${funNum('Jasa penempatan', 'fee', pmiCfg().fee)}<p class="small span3">Sisa talangan ${money(pmiAdv(c))} ditagihkan ke ${esc(partyName('customers', c.customerId))}.</p>`,
    f => [pmiDeployOps(c, { date: f.date.value, fee: f.fee.value }), 'Penempatan PMI', 'Faktur pemberi kerja dibuat', f.date.value]); })],
  ['[data-pmi-cancel]', (x, e, { W }) => W(() => { const c = byId('pmiCands', x.dataset.pmiCancel); funModal(`Batalkan ${c.name}`, `${funDate()}${field('Alasan *', '<input class="input" name="reason">', 'span2')}${funBank()}<p class="small span3">Talangan ${money(pmiAdv(c))} dihapus sebagai beban${c.charged ? `; pembayaran calon ${money(c.charged)} dikembalikan` : ''}.</p>`,
    f => [pmiCancelOps(c, { date: f.date.value, reason: f.reason.value.trim(), bank: f.bank.value }), 'Penempatan PMI', 'Penempatan dibatalkan', f.date.value]); })],
  ['[data-pmi-cfg]', (x, e, { A }) => A(() => { const c = pmiCfg(); funModal('Pengaturan P3MI', `${funNum('Jasa penempatan bawaan', 'fee', c.fee)}${funNum('Plafon biaya ke calon PMI (0 = tanpa)', 'cap', c.workerCap)}`,
    f => { saveCompany({ ...DB.company, p3mi: { fee: num(f.fee.value), workerCap: num(f.cap.value) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
);
