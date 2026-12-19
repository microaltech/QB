/* =========================================================
   Batch CE — Cukai hasil tembakau & minuman mengandung etil alkohol (MMEA)
   1. Pabrik rokok: produk per jenis (SKM/SPM/SKT/…) & golongan dengan HJE dan tarif cukai per batang, pemesanan pita
      cukai (CK-1) tunai atau dengan penundaan (utang cukai jatuh tempo), pajak rokok daerah 10% dari cukai, PPN hasil
      tembakau atas HJE — semuanya dicatat sebagai persediaan pita cukai lalu dibebankan ke HPP saat pita dilekatkan,
      pita rusak dibebankan terpisah, pemantauan harga transaksi pasar (HTP) terhadap HJE, rekap pemesanan per bulan
   2. Distributor MMEA: produk per golongan A/B/C dengan volume & kadar, pengeluaran barang kena cukai dengan pelunasan
      cukai per liter (tunai/ditunda), izin pembeli (SKPL-A, hotel/restoran/bar, distributor) beserta golongan yang
      boleh dibeli & masa berlaku — penjualan ditolak bila izin tidak sah, laporan distribusi per pembeli & golongan
   ========================================================= */
Object.assign(IND_MODS, {
  rokok: ['Pabrik rokok (cukai hasil tembakau)', 'Pemesanan pita cukai CK-1 (tunai/penundaan), pajak rokok, PPN hasil tembakau, persediaan pita & pembebanan ke HPP, pita rusak, pemantauan HTP vs HJE.', '#/tobacco'],
  mmea: ['Distributor minuman beralkohol (MMEA)', 'Produk per golongan A/B/C, pelunasan cukai per liter, izin pembeli & golongan yang boleh dibeli, penolakan penjualan tanpa izin sah, laporan distribusi.', '#/alcohol'],
});
Object.assign(IND_ACCTS, {
  rokok: [['1-1240', 'Persediaan Pita Cukai (Cukai, Pajak Rokok & PPN HT)', 'oca', 'ex_stamp'], ['2-2151', 'Utang Cukai Hasil Tembakau (Penundaan)', 'ocl', 'ex_pay'], ['5-5050', 'Beban Cukai, Pajak Rokok & PPN Hasil Tembakau', 'cogs', 'ex_cogs'], ['6-6050', 'Beban Pita Cukai Rusak', 'expense', 'ex_waste']],
  mmea: [['2-2152', 'Utang Cukai MMEA (Penundaan)', 'ocl', 'mm_pay'], ['5-5051', 'Beban Cukai MMEA', 'cogs', 'mm_cukai']],
});
const ceA = k => sysAcct(k)?.id || '';
const ceJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });

/* ---------- Hasil tembakau ---------- */
const EX_DEF = { ppnHtPct: 9.9, cigTaxPct: 10, deferDays: 60, htpMinPct: 95 };
const exCfg = () => ({ ...EX_DEF, ...(DB.company.excise || {}) });
const EX_KIND = { SKM: 'Sigaret kretek mesin', SPM: 'Sigaret putih mesin', SKT: 'Sigaret kretek tangan', SKTF: 'Sigaret kretek tangan filter', TIS: 'Tembakau iris', CRT: 'Cerutu' };
function exProductOps(d) {
  if (!d.name || !EX_KIND[d.kind] || !(num(d.isi) > 0) || !(num(d.hje) > 0) || !(num(d.tarif) >= 0)) throw new Error('Isi nama, jenis, isi per kemasan, HJE, dan tarif cukai');
  if (d.itemId && DB.exProducts.some(p => p.itemId === d.itemId)) throw new Error('Produk persediaan ini sudah dipakai merek lain');
  return [{ coll: 'exProducts', data: { id: uid(), stampQty: 0, stampVal: 0, moves: [], ...d, isi: num(d.isi), hje: num(d.hje), tarif: num(d.tarif) } }];
}
const exCalc = (p, qty, cfg = exCfg()) => { const btg = num(qty) * num(p.isi), cukai = Math.round(btg * num(p.tarif)), pr = Math.round(cukai * num(cfg.cigTaxPct) / 100), ppnHt = Math.round(btg * num(p.hje) * num(cfg.ppnHtPct) / 100); return { btg, cukai, pr, ppnHt, total: cukai + pr + ppnHt }; };
/* Pemesanan pita cukai (CK-1): cukai + pajak rokok + PPN HT → persediaan pita; dibayar tunai atau ditunda */
function exOrderOps(p, { date, qty, deferred = false, bank = '' }, alloc = numberAllocator(), cfg = exCfg()) {
  const q = Math.round(num(qty)); if (!(q > 0)) throw new Error('Isi jumlah keping pita');
  if (!deferred && !bank) throw new Error('Pilih akun bank');
  const c = exCalc(p, q, cfg), no = `CK1-${date.slice(0, 4)}-${String(DB.exProducts.reduce((n, x) => n + (x.moves || []).filter(m => m.kind === 'order').length, 0) + 1).padStart(4, '0')}`, due = deferred ? addDays(date, num(cfg.deferDays)) : '';
  const j = ceJ(date, `Pemesanan pita cukai ${no} — ${p.name} ${q} keping × ${p.isi} batang (cukai ${money(c.cukai)}, pajak rokok ${money(c.pr)}, PPN HT ${money(c.ppnHt)})${deferred ? ' · ditunda s.d. ' + fmtDate(due) : ''}`, [{ acct: ceA('ex_stamp'), debit: c.total }, { acct: deferred ? ceA('ex_pay') : bank, credit: c.total }], { exProductId: p.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'exProducts', data: { ...p, stampQty: p.stampQty + q, stampVal: round2(p.stampVal + c.total), moves: [...(p.moves || []), { kind: 'order', no, date, qty: q, ...c, deferred: !!deferred, due, journalId: j.id }] } }];
}
/* Pelekatan pita (produksi dikemas) → HPP; pita rusak → beban terpisah; nilai rata-rata per keping */
function exUseOps(p, { date, qty, waste = false, note = '' }, alloc = numberAllocator()) {
  const q = Math.round(num(qty)); if (!(q > 0)) throw new Error('Isi jumlah keping pita');
  if (q > p.stampQty) throw new Error(`Stok pita ${p.name} hanya ${p.stampQty} keping`);
  const val = q === p.stampQty ? p.stampVal : Math.round(p.stampVal * q / p.stampQty);
  const j = ceJ(date, `${waste ? 'Pita cukai rusak' : 'Pelekatan pita cukai'} — ${p.name} ${q} keping${note ? ' · ' + note : ''}`, [{ acct: ceA(waste ? 'ex_waste' : 'ex_cogs'), debit: val }, { acct: ceA('ex_stamp'), credit: val }], { exProductId: p.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'exProducts', data: { ...p, stampQty: p.stampQty - q, stampVal: round2(p.stampVal - val), moves: [...(p.moves || []), { kind: waste ? 'waste' : 'use', date, qty: q, value: val, note, journalId: j.id }] } }];
}
const exPayable = () => acctBalance(ceA('ex_pay'));
/* Penundaan yang belum lunas: pelunasan dialokasikan ke pesanan tertunda terlama (FIFO) */
function exDeferred(asOf = todayISO()) {
  const out = [];
  const D = DB.exProducts.flatMap(p => (p.moves || []).filter(m => m.kind === 'order' && m.deferred).map(m => ({ ...m, product: p.name }))).sort((a, b) => a.due.localeCompare(b.due));
  let paid = round2(sum(DB.journals.filter(j => j.exPay), j => j.exPay));
  for (const m of D) { const take = Math.min(paid, m.total); paid = round2(paid - take); const open = round2(m.total - take); if (open > 0) out.push({ ...m, open, late: m.due < asOf, soon: m.due >= asOf && daysBetween(asOf, m.due) <= 7 }); }
  return out;
}
function exPayOps({ date, amount, bank, ref = '' }, alloc = numberAllocator()) {
  const a = round2(num(amount)), owed = exPayable(); if (!(a > 0)) throw new Error('Isi jumlah'); if (a > owed + 0.004) throw new Error(`Utang cukai hanya ${money(owed)}`);
  return [{ coll: 'journals', data: ceJ(date, `Pelunasan cukai hasil tembakau (penundaan)${ref ? ' · ' + ref : ''}`, [{ acct: ceA('ex_pay'), debit: a }, { acct: bank, credit: a }], { exPay: a }, alloc) }];
}
/* HTP: harga jual rata-rata per batang dari faktur produk vs HJE */
function exHtp(p, from, to, cfg = exCfg()) {
  const L = DB.invoices.filter(i => i.date >= from && i.date <= to).flatMap(i => i.lines.filter(l => p.itemId && l.itemId === p.itemId));
  const qty = sum(L, l => num(l.qty)), amt = round2(sum(L, l => num(l.qty) * num(l.rate))), perBtg = qty ? round2(amt / qty / num(p.isi)) : 0, pct = perBtg ? round2(perBtg / num(p.hje) * 100) : 0;
  return { qty, amt, perBtg, pct, low: !!qty && pct < num(cfg.htpMinPct) };
}
const exMonth = month => DB.exProducts.flatMap(p => (p.moves || []).filter(m => m.date.slice(0, 7) === month).map(m => ({ ...m, p })));

/* ---------- MMEA ---------- */
const MM_GOL = { A: ['Golongan A', 'kadar ≤ 5%', 15000], B: ['Golongan B', 'kadar > 5–20%', 33000], C: ['Golongan C', 'kadar > 20–55%', 139000] };
const MM_LIC = { skpla: ['SKPL-A (pengecer golongan A)', 'A'], hrb: ['Hotel / restoran / bar', 'ABC'], dist: ['Distributor / sub-distributor', 'ABC'], other: ['Lainnya', ''] };
const mmGolOf = abv => num(abv) <= 5 ? 'A' : num(abv) <= 20 ? 'B' : 'C';
function mmProductOps(d) {
  if (!d.name || !d.itemId || !(num(d.vol) > 0) || !(num(d.abv) > 0)) throw new Error('Isi nama, produk persediaan, volume, dan kadar alkohol');
  if (num(d.abv) > 55) throw new Error('Kadar di atas 55% tidak termasuk MMEA golongan C');
  if (DB.mmProducts.some(p => p.itemId === d.itemId)) throw new Error('Produk persediaan ini sudah terdaftar');
  const gol = mmGolOf(d.abv);
  return [{ coll: 'mmProducts', data: { id: uid(), released: 0, ...d, vol: num(d.vol), abv: num(d.abv), gol, tarif: num(d.tarif) || MM_GOL[gol][2] } }];
}
/* Pengeluaran barang kena cukai: cukai = unit × liter × tarif per liter */
function mmReleaseOps(p, { date, qty, deferred = false, bank = '', ref = '' }, alloc = numberAllocator()) {
  const q = Math.round(num(qty)); if (!(q > 0)) throw new Error('Isi jumlah unit');
  if (!deferred && !bank) throw new Error('Pilih akun bank');
  const liters = round2(q * p.vol), cukai = Math.round(liters * p.tarif);
  const j = ceJ(date, `Cukai MMEA ${MM_GOL[p.gol][0]} — ${p.name} ${q} unit (${_nf.format(liters)} L × ${money(p.tarif)})${ref ? ' · ' + ref : ''}${deferred ? ' · ditunda' : ''}`, [{ acct: ceA('mm_cukai'), debit: cukai }, { acct: deferred ? ceA('mm_pay') : bank, credit: cukai }], { mmProductId: p.id, mmQty: q }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'mmProducts', data: { ...p, released: p.released + q } }];
}
function mmPayOps({ date, amount, bank }, alloc = numberAllocator()) {
  const a = round2(num(amount)), owed = acctBalance(ceA('mm_pay')); if (!(a > 0)) throw new Error('Isi jumlah'); if (a > owed + 0.004) throw new Error(`Utang cukai MMEA hanya ${money(owed)}`);
  return [{ coll: 'journals', data: ceJ(date, 'Pelunasan cukai MMEA (penundaan)', [{ acct: ceA('mm_pay'), debit: a }, { acct: bank, credit: a }], {}, alloc) }];
}
function mmLicenseOps(d) {
  if (!d.customerId || !MM_LIC[d.type] || !d.number || !d.expires) throw new Error('Isi pembeli, jenis izin, nomor, dan masa berlaku');
  const gols = String(d.gols || MM_LIC[d.type][1]).toUpperCase().replace(/[^ABC]/g, ''); if (!gols) throw new Error('Pilih golongan yang boleh dibeli');
  const old = DB.mmLicenses.find(l => l.customerId === d.customerId);
  return [{ coll: 'mmLicenses', data: { ...(old || { id: uid() }), ...d, gols } }];
}
const mmLicOf = (customerId, date = todayISO()) => { const l = DB.mmLicenses.find(x => x.customerId === customerId); return l ? { ...l, valid: l.expires >= date } : null; };
const mmLicAlerts = (asOf = todayISO()) => DB.mmLicenses.filter(l => daysBetween(asOf, l.expires) <= 30);
/* Penjualan MMEA: wajib izin sah yang mencakup golongan setiap baris */
function mmSellOps(customerId, { date, lines, taxRate = num(DB.company.taxRate) }, alloc = numberAllocator()) {
  const L = (lines || []).filter(l => l.productId && num(l.qty) > 0); if (!customerId || !L.length) throw new Error('Pilih pembeli dan isi barang');
  const lic = mmLicOf(customerId, date); if (!lic) throw new Error('Pembeli belum memiliki izin MMEA');
  if (!lic.valid) throw new Error(`Izin ${lic.number} berakhir ${fmtDate(lic.expires)}`);
  for (const l of L) { const p = byId('mmProducts', l.productId); if (!lic.gols.includes(p.gol)) throw new Error(`Izin ${lic.number} tidak mencakup ${MM_GOL[p.gol][0]} (${p.name})`);
    const on = qtyOnHand(getItem(p.itemId)); if (num(l.qty) > on) throw new Error(`Stok ${p.name} hanya ${on}`); }
  const inv = ind3Inv(customerId, date, L.map(l => { const p = byId('mmProducts', l.productId), it = getItem(p.itemId) || {}; return { itemId: p.itemId, desc: `${p.name} ${p.vol} L · ${p.abv}% (${MM_GOL[p.gol][0]})`, qty: num(l.qty), rate: num(l.rate) || num(it.price), taxable: taxRate > 0 }; }), { taxRate, mmLicense: lic.number }, alloc);
  return [{ coll: 'invoices', data: inv }];
}
function mmReport(from, to) {
  const out = {};
  for (const i of DB.invoices.filter(i => i.mmLicense && i.date >= from && i.date <= to)) for (const l of i.lines) { const p = DB.mmProducts.find(x => x.itemId && x.itemId === l.itemId); if (!p) continue;
    const k = i.customerId + '|' + p.gol, r = out[k] || (out[k] = { customerId: i.customerId, gol: p.gol, qty: 0, liters: 0, amount: 0 }); r.qty += num(l.qty); r.liters = round2(r.liters + num(l.qty) * p.vol); r.amount = round2(r.amount + num(l.qty) * num(l.rate)); }
  return Object.values(out).sort((a, b) => partyName('customers', a.customerId).localeCompare(partyName('customers', b.customerId)) || a.gol.localeCompare(b.gol));
}

/* ---------- Halaman ---------- */
function pageTobacco() {
  const head = pageHead('Pabrik Rokok — Cukai Hasil Tembakau', '', 'Pemesanan pita cukai (CK-1) tunai atau penundaan, pajak rokok & PPN hasil tembakau sebagai persediaan pita, pembebanan ke HPP saat pelekatan, pita rusak, dan pemantauan HTP terhadap HJE.') + indTabs('#/tobacco');
  if (!indOn('rokok')) return head + indGate('rokok');
  const w = can('write'), cfg = exCfg(), mo = todayISO().slice(0, 7), M = exMonth(mo), D = exDeferred(), from = addMonths(todayISO(), -2), P = DB.exProducts.slice().sort((a, b) => a.name.localeCompare(b.name));
  return head + `<div class="filters">${w ? `<button class="btn primary" data-ex-new>${icon('plus', 16)} Merek / produk</button>${exPayable() > 0 ? '<button class="btn" data-ex-pay>Lunasi cukai ditunda</button>' : ''}` : ''}${can('admin') ? `<button class="btn" data-ex-cfg>${icon('gear', 16)} Pengaturan</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Persediaan pita</span><b>${money(acctBalance(ceA('ex_stamp')))}</b><small>${_nf.format(sum(P, p => p.stampQty))} keping</small></div><div class="kpi"><span>Pemesanan ${periodName(mo)}</span><b>${money(sum(M.filter(m => m.kind === 'order'), m => m.total))}</b><small>cukai ${money(sum(M.filter(m => m.kind === 'order'), m => m.cukai))}</small></div>
      <div class="kpi"><span>Pita dilekatkan ${periodName(mo)}</span><b>${_nf.format(sum(M.filter(m => m.kind === 'use'), m => m.qty))}</b><small>${_nf.format(sum(M.filter(m => m.kind === 'waste'), m => m.qty))} rusak</small></div><div class="kpi ${D.some(d => d.late || d.soon) ? 'warn' : ''}"><span>Utang cukai ditunda</span><b>${money(exPayable())}</b><small>${D.length ? 'jatuh tempo ' + fmtDate(D[0].due) : 'tidak ada'}</small></div></div>` +
    dataTable([{ h: 'Merek', f: p => `<b>${esc(p.name)}</b><div class="muted small">${esc(EX_KIND[p.kind])}${p.tier ? ' · gol. ' + esc(p.tier) : ''} · isi ${p.isi} batang</div>` }, { h: 'HJE / batang', cls: 'num', f: p => money(p.hje) }, { h: 'Cukai / batang', cls: 'num', f: p => money(p.tarif) },
      { h: 'Pita tersedia', cls: 'num', f: p => `${_nf.format(p.stampQty)}<div class="muted small">${money(p.stampVal)}</div>` },
      { h: 'HTP 3 bulan', cls: 'num', f: p => { const h = exHtp(p, from, todayISO()); return h.qty ? `<span class="${h.low ? 'neg' : ''}">${money(h.perBtg)} · ${_nf.format(h.pct)}%</span><div class="muted small">${_nf.format(h.qty)} kemasan</div>` : '<span class="muted">—</span>'; } },
      { h: '', cls: 'right', f: p => w ? `<button class="btn sm primary" data-ex-ord="${p.id}">Pesan pita</button> <button class="btn sm" data-ex-use="${p.id}|use">Lekatkan</button> <button class="btn sm ghost" data-ex-use="${p.id}|waste">Rusak</button>` : '' }], P, { empty: 'Belum ada merek.' }) +
    (D.length ? `<h3>Penundaan cukai belum lunas</h3>` + dataTable([{ h: 'CK-1', f: d => `<b>${esc(d.no)}</b> ${esc(d.product)}` }, { h: 'Tanggal', f: d => fmtDate(d.date) }, { h: 'Jatuh tempo', f: d => `<span class="${d.late ? 'neg' : d.soon ? 'warn' : ''}">${fmtDate(d.due)}</span>` }, { h: 'Nilai', cls: 'num', f: d => money(d.total) }, { h: 'Sisa', cls: 'num', f: d => money(d.open) }], D) : '') +
    `<p class="muted small">Pita cukai dicatat sebagai persediaan sebesar cukai + pajak rokok ${cfg.cigTaxPct}% dari cukai + PPN hasil tembakau ${cfg.ppnHtPct}% × HJE, lalu dibebankan ke HPP saat pita dilekatkan (nilai rata-rata per keping). Penundaan pembayaran ${cfg.deferDays} hari sejak pemesanan. HTP rata-rata di bawah ${cfg.htpMinPct}% HJE ditandai merah.</p>`;
}
function pageAlcohol() {
  const head = pageHead('Distributor Minuman Beralkohol (MMEA)', '', 'Produk per golongan A/B/C, pelunasan cukai per liter, izin pembeli dan golongan yang boleh dibeli, penjualan hanya ke pembeli berizin sah, serta laporan distribusi.') + indTabs('#/alcohol');
  if (!indOn('mmea')) return head + indGate('mmea');
  const w = can('write'), from = todayISO().slice(0, 7) + '-01', R = mmReport(addMonths(todayISO(), -2), todayISO()), A = mmLicAlerts();
  return head + `<div class="filters">${w ? `<button class="btn primary" data-mm-sell>${icon('plus', 16)} Penjualan</button><button class="btn" data-mm-new>Produk MMEA</button><button class="btn" data-mm-lic>Izin pembeli</button>${acctBalance(ceA('mm_pay')) > 0 ? '<button class="btn" data-mm-pay>Lunasi cukai ditunda</button>' : ''}` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Cukai ${periodName(from.slice(0, 7))}</span><b>${money(acctBalance(ceA('mm_cukai'), from))}</b></div><div class="kpi"><span>Utang cukai ditunda</span><b>${money(acctBalance(ceA('mm_pay')))}</b></div><div class="kpi"><span>Pembeli berizin</span><b>${DB.mmLicenses.filter(l => l.expires >= todayISO()).length}</b><small>dari ${DB.mmLicenses.length}</small></div><div class="kpi ${A.length ? 'warn' : ''}"><span>Izin habis / ≤ 30 hari</span><b>${A.length}</b></div></div>` +
    dataTable([{ h: 'Produk', f: p => `<b>${esc(p.name)}</b><div class="muted small">${esc(getItem(p.itemId)?.name || '')}</div>` }, { h: 'Golongan', f: p => `${MM_GOL[p.gol][0]}<div class="muted small">${p.abv}% · ${p.vol} L</div>` }, { h: 'Tarif / liter', cls: 'num', f: p => money(p.tarif) }, { h: 'Stok', cls: 'num', f: p => _nf.format(qtyOnHand(getItem(p.itemId))) }, { h: 'Dikeluarkan', cls: 'num', f: p => _nf.format(p.released) },
      { h: '', cls: 'right', f: p => w ? `<button class="btn sm" data-mm-rel="${p.id}">Lunasi cukai & keluarkan</button>` : '' }], DB.mmProducts, { empty: 'Belum ada produk MMEA.' }) +
    `<h3>Izin pembeli</h3>` + dataTable([{ h: 'Pembeli', f: l => esc(partyName('customers', l.customerId)) }, { h: 'Izin', f: l => `${esc(MM_LIC[l.type][0])}<div class="muted small">${esc(l.number)}</div>` }, { h: 'Golongan', f: l => l.gols.split('').join(', ') }, { h: 'Berlaku s.d.', f: l => `<span class="${l.expires < todayISO() ? 'neg' : A.includes(l) ? 'warn' : ''}">${fmtDate(l.expires)}</span>` }], DB.mmLicenses, { empty: 'Belum ada izin.' }) +
    (R.length ? `<h3>Distribusi 3 bulan terakhir</h3>` + dataTable([{ h: 'Pembeli', f: r => esc(partyName('customers', r.customerId)) }, { h: 'Golongan', f: r => MM_GOL[r.gol][0] }, { h: 'Unit', cls: 'num', f: r => _nf.format(r.qty) }, { h: 'Liter', cls: 'num', f: r => _nf.format(r.liters) }, { h: 'Nilai', cls: 'num', f: r => money(r.amount) }], R) : '') +
    `<p class="muted small">Tarif bawaan per liter: golongan A ${money(MM_GOL.A[2])}, B ${money(MM_GOL.B[2])}, C ${money(MM_GOL.C[2])} (dapat diubah per produk sesuai PMK terbaru). Penjualan ditolak bila pembeli tidak memiliki izin yang masih berlaku atau izinnya tidak mencakup golongan barang.</p>`;
}

const ceBanks = () => DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
const ceModal = (title, body, run) => { const m = openModal({ title, body: `<form data-cef class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-cef]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const ceDate = (n = 'date', l = 'Tanggal', v = todayISO()) => field(l, `<input class="input" type="date" name="${n}" value="${v}">`);
const ceBank = (blank) => field('Akun bank', `<select class="input" name="bank">${options(ceBanks(), blank ? '' : ceBanks()[0]?.id, { label: acctLabel, ...(blank ? { blank } : {}) })}</select>`);
const ceNum = (label, name, val = '', step = 'any') => field(label, `<input class="input num" type="number" step="${step}" name="${name}" value="${val}">`);
const ceItems = () => DB.items.filter(i => i.type === 'inventory' && i.active !== false);
CLICK_EXT.push(
  ['[data-ex-new]', (x, e, { W }) => W(() => ceModal('Merek / produk hasil tembakau', `${field('Nama merek *', '<input class="input" name="name">', 'span2')}${field('Jenis *', `<select class="input" name="kind">${Object.entries(EX_KIND).map(([k, l]) => `<option value="${k}">${k} — ${l}</option>`).join('')}</select>`)}${field('Golongan', '<input class="input" name="tier" placeholder="I / II / III">')}${ceNum('Isi per kemasan (batang) *', 'isi', 12)}
      ${ceNum('HJE per batang *', 'hje')}${ceNum('Tarif cukai per batang *', 'tarif')}${field('Produk persediaan', `<select class="input" name="itemId">${options(ceItems(), '', { blank: '— tanpa —' })}</select>`, 'span2')}`,
    f => [exProductOps({ name: f.name.value.trim(), kind: f.kind.value, tier: f.tier.value.trim(), isi: f.isi.value, hje: f.hje.value, tarif: f.tarif.value, itemId: f.itemId.value }), 'Merek rokok', 'Merek ditambahkan']))],
  ['[data-ex-ord]', (x, e, { W }) => W(() => { const p = byId('exProducts', x.dataset.exOrd), m = ceModal(`Pemesanan pita cukai (CK-1) — ${p.name}`, `${ceDate()}${ceNum('Jumlah keping pita *', 'qty')}${field('Pembayaran', '<select class="input" name="pay"><option value="cash">Tunai</option><option value="defer">Penundaan</option></select>')}${ceBank()}<p class="small span3" data-ex-est></p>`,
      f => [exOrderOps(p, { date: f.date.value, qty: f.qty.value, deferred: f.pay.value === 'defer', bank: f.bank.value }), 'Pita cukai', 'Pemesanan pita dicatat', f.date.value]);
    const f = $('[data-cef]', m.el), upd = () => { const c = exCalc(p, f.qty.value); $('[data-ex-est]', m.el).textContent = `${_nf.format(c.btg)} batang · cukai ${money(c.cukai)} + pajak rokok ${money(c.pr)} + PPN HT ${money(c.ppnHt)} = ${money(c.total)}`; }; f.addEventListener('input', upd); upd(); })],
  ['[data-ex-use]', (x, e, { W }) => W(() => { const [id, k] = x.dataset.exUse.split('|'), p = byId('exProducts', id); ceModal(`${k === 'waste' ? 'Pita cukai rusak' : 'Pelekatan pita cukai'} — ${p.name}`, `${ceDate()}${ceNum('Jumlah keping *', 'qty')}${field('Keterangan', '<input class="input" name="note">')}<p class="small span3">Tersedia ${_nf.format(p.stampQty)} keping senilai ${money(p.stampVal)}.</p>`,
    f => [exUseOps(p, { date: f.date.value, qty: f.qty.value, waste: k === 'waste', note: f.note.value.trim() }), 'Pita cukai', k === 'waste' ? 'Pita rusak dicatat' : 'Pelekatan pita dicatat', f.date.value]); })],
  ['[data-ex-pay]', (x, e, { W }) => W(() => ceModal('Pelunasan cukai ditunda', `${ceDate()}${ceNum('Jumlah', 'amount', exPayable())}${ceBank()}${field('No. billing / NTPN', '<input class="input" name="ref">')}`,
    f => [exPayOps({ date: f.date.value, amount: f.amount.value, bank: f.bank.value, ref: f.ref.value.trim() }), 'Cukai', 'Pelunasan dicatat', f.date.value]))],
  ['[data-ex-cfg]', (x, e, { A }) => A(() => { const c = exCfg(); ceModal('Pengaturan cukai hasil tembakau', `${ceNum('PPN hasil tembakau (% HJE)', 'ppn', c.ppnHtPct)}${ceNum('Pajak rokok (% cukai)', 'pr', c.cigTaxPct)}${ceNum('Penundaan (hari)', 'days', c.deferDays)}${ceNum('Batas HTP (% HJE)', 'htp', c.htpMinPct)}`,
    f => { saveCompany({ ...DB.company, excise: { ppnHtPct: num(f.ppn.value), cigTaxPct: num(f.pr.value), deferDays: num(f.days.value), htpMinPct: num(f.htp.value) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
  ['[data-mm-new]', (x, e, { W }) => W(() => ceModal('Produk MMEA', `${field('Nama *', '<input class="input" name="name">', 'span2')}${field('Produk persediaan *', `<select class="input" name="itemId">${options(ceItems(), '', { blank: 'Pilih' })}</select>`)}${ceNum('Volume per unit (liter) *', 'vol', 0.62)}${ceNum('Kadar alkohol (%) *', 'abv')}${ceNum('Tarif cukai per liter (kosong = bawaan golongan)', 'tarif')}`,
    f => [mmProductOps({ name: f.name.value.trim(), itemId: f.itemId.value, vol: f.vol.value, abv: f.abv.value, tarif: f.tarif.value }), 'Produk MMEA', 'Produk ditambahkan']))],
  ['[data-mm-rel]', (x, e, { W }) => W(() => { const p = byId('mmProducts', x.dataset.mmRel); ceModal(`Pelunasan cukai & pengeluaran — ${p.name}`, `${ceDate()}${ceNum('Jumlah unit *', 'qty')}${field('Pembayaran', '<select class="input" name="pay"><option value="cash">Tunai</option><option value="defer">Penundaan</option></select>')}${ceBank()}${field('No. CK / dokumen', '<input class="input" name="ref">')}<p class="small span3">${MM_GOL[p.gol][0]} · ${p.vol} L × ${money(p.tarif)} per liter.</p>`,
    f => [mmReleaseOps(p, { date: f.date.value, qty: f.qty.value, deferred: f.pay.value === 'defer', bank: f.bank.value, ref: f.ref.value.trim() }), 'Cukai MMEA', 'Cukai MMEA dicatat', f.date.value]); })],
  ['[data-mm-pay]', (x, e, { W }) => W(() => ceModal('Pelunasan cukai MMEA ditunda', `${ceDate()}${ceNum('Jumlah', 'amount', acctBalance(ceA('mm_pay')))}${ceBank()}`,
    f => [mmPayOps({ date: f.date.value, amount: f.amount.value, bank: f.bank.value }), 'Cukai MMEA', 'Pelunasan dicatat', f.date.value]))],
  ['[data-mm-lic]', (x, e, { W }) => W(() => ceModal('Izin pembeli MMEA', `${field('Pembeli *', `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih' })}</select>`, 'span2')}${field('Jenis izin *', `<select class="input" name="type">${Object.entries(MM_LIC).map(([k, l]) => `<option value="${k}">${l[0]}</option>`).join('')}</select>`)}${field('Nomor izin *', '<input class="input" name="number">')}${field('Golongan (kosong = sesuai jenis)', '<input class="input" name="gols" placeholder="A / ABC">')}${ceDate('expires', 'Berlaku s.d. *', '')}`,
    f => [mmLicenseOps({ customerId: f.customerId.value, type: f.type.value, number: f.number.value.trim(), gols: f.gols.value.trim(), expires: f.expires.value }), 'Izin MMEA', 'Izin disimpan']))],
  ['[data-mm-sell]', (x, e, { W }) => W(() => ceModal('Penjualan MMEA', `${ceDate()}${field('Pembeli *', `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih' })}</select>`, 'span2')}${field('Produk *', `<select class="input" name="productId">${options(DB.mmProducts, '', { blank: 'Pilih' })}</select>`)}${ceNum('Jumlah *', 'qty')}${ceNum('Harga (kosong = harga produk)', 'rate')}${ceNum('PPN (%)', 'tax', num(DB.company.taxRate))}`,
    f => [mmSellOps(f.customerId.value, { date: f.date.value, lines: [{ productId: f.productId.value, qty: f.qty.value, rate: f.rate.value }], taxRate: num(f.tax.value) }), 'Penjualan MMEA', 'Faktur dibuat', f.date.value]))],
);
