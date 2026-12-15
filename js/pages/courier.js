/* =========================================================
   Batch BX — Ekspedisi/kurir & gudang 3PL
   1. Kurir: resi dengan tarif per zona × berat tertagih (maks. berat aktual dan volumetrik p×l×t/pembagi), asuransi
      opsional, PPN besaran tertentu jasa pengiriman, pengirim tunai atau berlangganan (tagihan bulanan), komisi
      agen/mitra dengan PPh 23, COD: dana ditagih kurir → setoran kurir → pembayaran ke pengirim dikurangi fee COD,
      rekonsiliasi per kurir, klaim hilang/rusak (nilai pertanggungan atau maks. 10× ongkir)
   2. Gudang 3PL: barang milik klien (bukan persediaan perusahaan), mutasi masuk/keluar per SKU klien dengan palet,
      tagihan bulanan: sewa palet-hari + handling masuk/keluar, tagihan minimum
   ========================================================= */
Object.assign(IND_MODS, {
  kurir: ['Ekspedisi / kurir', 'Resi tarif zona & berat volumetrik, PPN besaran tertentu, COD per kurir & pembayaran ke pengirim, komisi agen, klaim, tagihan bulanan pelanggan.', '#/courier'],
  tpl: ['Gudang 3PL', 'Stok titipan klien per SKU & palet, tagihan sewa palet-hari dan handling masuk/keluar, tagihan minimum bulanan.', '#/3pl'],
});
Object.assign(IND_ACCTS, {
  kurir: [['1-1206', 'Piutang Dana COD pada Kurir', 'oca', 'cr_cod_rec'], ['2-2471', 'Utang Dana COD kepada Pengirim', 'ocl', 'cr_cod_pay'], ['2-2472', 'Utang Komisi Agen Ekspedisi', 'ocl', 'cr_agent_pay'], ['4-4637', 'Pendapatan Jasa Pengiriman', 'income', 'cr_rev'], ['5-5199', 'Komisi Agen / Mitra Ekspedisi', 'cogs', 'cr_agent'], ['6-6837', 'Beban Klaim Kiriman Hilang/Rusak', 'expense', 'cr_claim']],
  tpl: [['4-4638', 'Pendapatan Sewa Gudang', 'income', 'tpl_storage'], ['4-4639', 'Pendapatan Jasa Handling Gudang', 'income', 'tpl_handling']],
});
const cxA = k => sysAcct(k)?.id || '';
const CR_DEF = { divisor: 6000, ppn: 1.1, insPct: 0.2, codPct: 2, agentPct: 10, agentPph: 2, claimX: 10, zones: [{ code: 'A', name: 'Dalam kota', perKg: 9000 }, { code: 'B', name: 'Satu provinsi', perKg: 14000 }, { code: 'C', name: 'Antar pulau', perKg: 32000 }] };
const crCfg = () => ({ ...CR_DEF, ...(DB.company.courier || {}) });
const CR_ST = { picked: ['Dijemput', 'st-partial'], transit: ['Dalam perjalanan', 'st-partial'], delivered: ['Terkirim', 'st-paid'], returned: ['Diretur', 'st-void'], lost: ['Hilang/rusak', 'st-overdue'] };
/* Berat tertagih: dibulatkan ke atas per kg (toleransi 0,3 kg) dari maks(aktual, volumetrik) */
function crChargeKg(kg, l, w, h, divisor = crCfg().divisor) { const vol = num(l) * num(w) * num(h) / num(divisor || 6000), b = Math.max(num(kg), vol), f = Math.floor(b); return Math.max(1, b - f > 0.3 ? f + 1 : f); }
function crQuote(s, cfg = crCfg()) {
  const z = cfg.zones.find(z => z.code === s.zone); if (!z) throw new Error('Pilih zona tujuan');
  const ck = crChargeKg(s.kg, s.l, s.w, s.h, cfg.divisor), ongkir = Math.round(ck * num(z.perKg)), ins = s.insured ? Math.round(num(s.declared) * num(cfg.insPct) / 100) : 0, base = ongkir + ins, tax = Math.round(base * num(cfg.ppn) / 100);
  return { ck, ongkir, ins, base, tax, total: base + tax, codFee: num(s.cod) ? Math.round(num(s.cod) * num(cfg.codPct) / 100) : 0, agent: s.agentId ? Math.round(ongkir * num(cfg.agentPct) / 100) : 0 };
}
const crJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });
function crBookOps(s, { bank } = {}, alloc = numberAllocator()) {
  if (!s.shipperId || !(num(s.kg) > 0)) throw new Error('Isi pengirim dan berat');
  if (!s.consignee) throw new Error('Isi nama penerima');
  if (s.payer === 'account' && getCustomer(s.shipperId)?.posDefault) throw new Error('Pengirim umum harus membayar tunai');
  const q = crQuote(s), awb = s.awb || `${(DB.company.courier?.prefix || 'BK')}${s.date.replace(/-/g, '').slice(2)}${String(DB.crShipments.filter(x => x.date === s.date).length + 1).padStart(4, '0')}`;
  if (DB.crShipments.some(x => x.awb === awb)) throw new Error(`Resi ${awb} sudah ada`);
  const x = { ...s, id: s.id || uid(), awb, ...q, status: 'picked', events: [{ date: s.date, st: 'picked' }], codIn: 0, codDep: '', codPaid: '', invoiceId: '' }, lines = [];
  if (s.payer !== 'account') lines.push({ acct: bank || firstBank(), debit: q.total, credit: 0, desc: 'Ongkir tunai' }, { acct: cxA('cr_rev'), debit: 0, credit: q.base, desc: `Ongkir ${q.ck} kg zona ${s.zone}${q.ins ? ' + asuransi' : ''}` }, { acct: sysAcct('tax').id, debit: 0, credit: q.tax, desc: `PPN besaran ${crCfg().ppn}%` });
  if (q.agent) lines.push({ acct: cxA('cr_agent'), debit: q.agent, credit: 0, desc: `Komisi agen ${partyName('vendors', s.agentId)}` }, { acct: cxA('cr_agent_pay'), debit: 0, credit: q.agent, partyId: s.agentId });
  const ops = [];
  if (lines.length) { const j = crJ(s.date, `Resi ${awb} — ${partyName('customers', s.shipperId)} → ${s.consignee}`, lines, { crId: x.id }, alloc); ops.push({ coll: 'journals', data: j }); x.journalId = j.id; }
  return [...ops, { coll: 'crShipments', data: x }];
}
/* Status kiriman; saat terkirim dana COD dipegang kurir (piutang) dan menjadi utang ke pengirim */
function crStatusOps(s, st, { date, courier = '' }, alloc = numberAllocator()) {
  if (['delivered', 'returned', 'lost'].includes(s.status)) throw new Error(`Resi ${s.awb} sudah ${CR_ST[s.status][0].toLowerCase()}`);
  const x = { ...s, status: st, events: [...(s.events || []), { date, st, courier }], ...(courier ? { courier } : {}) }, ops = [];
  if (st === 'delivered' && num(s.cod)) { if (!x.courier) throw new Error('Isi nama kurir yang menagih COD');
    const j = crJ(date, `COD resi ${s.awb} ditagih kurir ${x.courier}`, [{ acct: cxA('cr_cod_rec'), debit: num(s.cod), credit: 0, desc: 'Kurir ' + x.courier }, { acct: cxA('cr_cod_pay'), debit: 0, credit: num(s.cod), partyId: s.shipperId }], { crId: s.id, crCod: 'in' }, alloc); ops.push({ coll: 'journals', data: j }); x.codIn = num(s.cod); x.codDate = date; }
  if (st === 'lost') { const comp = s.insured ? num(s.declared) : Math.min(num(s.declared), num(crCfg().claimX) * num(s.ongkir)); x.claim = comp; x.claimPaid = false; }
  return [...ops, { coll: 'crShipments', data: x }];
}
const crCourierOpen = name => DB.crShipments.filter(s => s.courier === name && num(s.codIn) && !s.codDep);
function crDepositOps(name, { date, amount, bank }, alloc = numberAllocator()) {
  const S = crCourierOpen(name), due = round2(sum(S, s => s.codIn)); if (!S.length) throw new Error(`Tidak ada COD terbuka pada kurir ${name}`);
  const amt = round2(num(amount)); if (!(amt > 0) || amt > due + 0.004) throw new Error(`Setoran harus antara 1 dan ${money(due)}`);
  const short = round2(due - amt), j = crJ(date, `Setoran COD kurir ${name} (${S.length} resi)${short ? ` · kurang setor ${money(short)}` : ''}`, [{ acct: bank || firstBank(), debit: amt, credit: 0 }, { acct: cxA('cr_cod_rec'), debit: 0, credit: amt, desc: 'Kurir ' + name }], { crDeposit: name, crShort: short }, alloc);
  /* Kekurangan setor tetap menjadi piutang pada kurir */
  return [{ coll: 'journals', data: j }, ...S.map(s => ({ coll: 'crShipments', data: { ...s, codDep: j.id } }))];
}
const crCourierShort = name => round2(sum(DB.journals.filter(j => j.crDeposit === name), j => num(j.crShort)) - sum(DB.journals.filter(j => j.crShortSettle === name), j => sum(j.lines, l => num(l.debit))));
function crShortOps(name, { date, amount, mode, bank }, alloc = numberAllocator()) {
  const due = crCourierShort(name), amt = round2(num(amount)); if (!(due > 0)) throw new Error(`Kurir ${name} tidak punya kekurangan setor`);
  if (!(amt > 0) || amt > due + 0.004) throw new Error(`Jumlah harus antara 1 dan ${money(due)}`);
  return [{ coll: 'journals', data: crJ(date, `Kekurangan setor COD kurir ${name} — ${mode === 'writeoff' ? 'dihapuskan' : 'dilunasi'}`, [{ acct: mode === 'writeoff' ? cxA('cr_claim') : (bank || firstBank()), debit: amt, credit: 0, desc: mode === 'writeoff' ? 'Kekurangan setor kurir dibebankan' : 'Pelunasan oleh kurir' }, { acct: cxA('cr_cod_rec'), debit: 0, credit: amt, desc: 'Kurir ' + name }], { crShortSettle: name }, alloc) }];
}
/* Pembayaran COD ke pengirim: resi terkirim & sudah disetor kurir, dikurangi fee COD (+PPN besaran) */
function crRemitOps(shipperId, { date, bank }, alloc = numberAllocator()) {
  const S = DB.crShipments.filter(s => s.shipperId === shipperId && num(s.codIn) && s.codDep && !s.codPaid); if (!S.length) throw new Error('Tidak ada dana COD yang siap dibayarkan');
  const cod = round2(sum(S, s => s.codIn)), fee = round2(sum(S, s => s.codFee)), tax = Math.round(fee * num(crCfg().ppn) / 100), net = round2(cod - fee - tax);
  const j = crJ(date, `Pembayaran COD ke ${partyName('customers', shipperId)} (${S.length} resi)`, [{ acct: cxA('cr_cod_pay'), debit: cod, credit: 0, partyId: shipperId }, { acct: bank || firstBank(), debit: 0, credit: net }, { acct: cxA('cr_rev'), debit: 0, credit: fee, desc: 'Fee COD' }, { acct: sysAcct('tax').id, debit: 0, credit: tax, desc: 'PPN fee COD' }], { crRemit: shipperId }, alloc);
  return [{ coll: 'journals', data: j }, ...S.map(s => ({ coll: 'crShipments', data: { ...s, codPaid: j.id } }))];
}
function crClaimOps(s, { date, bank }, alloc = numberAllocator()) {
  if (s.status !== 'lost' || s.claimPaid) throw new Error('Tidak ada klaim terbuka'); if (!(num(s.claim) > 0)) throw new Error('Nilai klaim nol');
  const j = crJ(date, `Ganti rugi resi ${s.awb} — ${partyName('customers', s.shipperId)}`, [{ acct: cxA('cr_claim'), debit: s.claim, credit: 0 }, { acct: bank || firstBank(), debit: 0, credit: s.claim }], { crId: s.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'crShipments', data: { ...s, claimPaid: true, claimJournal: j.id } }];
}
/* Tagihan bulanan pengirim berlangganan */
function crInvoiceOps(shipperId, month, date, alloc = numberAllocator()) {
  const S = DB.crShipments.filter(s => s.shipperId === shipperId && s.payer === 'account' && !s.invoiceId && s.status !== 'lost' && s.date.slice(0, 7) <= month); if (!S.length) throw new Error('Tidak ada resi yang belum ditagih');
  const inv = ind3Inv(shipperId, date, S.map(s => ({ itemId: '', desc: `${s.awb} · ${fmtDate(s.date)} · ${s.consignee} · ${s.ck} kg zona ${s.zone}${s.ins ? ' + asuransi' : ''}`, qty: 1, rate: s.base, taxable: true, incAcct: cxA('cr_rev') })), { taxRate: num(crCfg().ppn), ppnBesaran: true, crMonth: month, dueDate: addDays(date, 14), terms: 14, memo: `Ongkos kirim ${periodName(month)} (${S.length} resi) · PPN besaran tertentu ${crCfg().ppn}%` }, alloc);
  return [{ coll: 'invoices', data: inv }, ...S.map(s => ({ coll: 'crShipments', data: { ...s, invoiceId: inv.id } }))];
}
function crAgentPayOps(agentId, { date, bank }, alloc = numberAllocator()) {
  const owed = crAgentOwed(agentId); if (!(owed > 0)) throw new Error('Tidak ada komisi terutang');
  const pph = Math.round(owed * num(crCfg().agentPph) / 100);
  return [{ coll: 'journals', data: crJ(date, `Pembayaran komisi agen ${partyName('vendors', agentId)}`, [{ acct: cxA('cr_agent_pay'), debit: owed, credit: 0 }, { acct: bank || firstBank(), debit: 0, credit: owed - pph }, { acct: sysAcct('pph23').id, debit: 0, credit: pph, desc: `PPh 23 ${crCfg().agentPph}%` }], { crAgentPay: agentId }, alloc) }];
}
const crAgentOwed = agentId => round2(sum(DB.journals.filter(j => j.crId), j => sum(j.lines.filter(l => l.acct === cxA('cr_agent_pay') && l.partyId === agentId), l => l.credit)) - sum(DB.journals.filter(j => j.crAgentPay === agentId), j => sum(j.lines.filter(l => l.acct === cxA('cr_agent_pay')), l => l.debit)));

/* ---------- Gudang 3PL ---------- */
const tplRate = c => ({ palletDay: 6000, inPallet: 25000, outPallet: 25000, min: 0, ...(c?.tpl || {}) });
const tplClients = () => DB.customers.filter(c => c.tpl || DB.tplMoves.some(m => m.customerId === c.id));
function tplStock(customerId, asOf = '9999-12-31') {
  const by = {};
  for (const m of DB.tplMoves.filter(m => m.customerId === customerId && m.date <= asOf)) { const k = m.sku; const r = by[k] ||= { sku: k, desc: m.desc, qty: 0, pallets: 0 }; const s = m.kind === 'out' ? -1 : 1; r.qty = round2(r.qty + s * num(m.qty)); r.pallets = round2(r.pallets + s * num(m.pallets)); if (m.desc) r.desc = m.desc; }
  return Object.values(by);
}
function tplMoveOps(m) {
  if (!m.customerId || !m.sku || !(num(m.qty) > 0)) throw new Error('Isi klien, SKU, dan jumlah');
  if (num(m.pallets) < 0) throw new Error('Jumlah palet tidak boleh negatif');
  if (m.kind === 'out') { const s = tplStock(m.customerId).find(x => x.sku === m.sku) || { qty: 0, pallets: 0 };
    if (num(m.qty) > s.qty + 0.004) throw new Error(`Stok ${m.sku} milik klien hanya ${_nf.format(s.qty)}`); if (num(m.pallets) > s.pallets + 0.004) throw new Error(`Palet ${m.sku} hanya ${_nf.format(s.pallets)}`); }
  if (DB.invoices.some(i => i.tplClient === m.customerId && i.tplMonth >= m.date.slice(0, 7))) throw new Error(`Bulan ${m.date.slice(0, 7)} sudah ditagih untuk klien ini`);
  return [{ coll: 'tplMoves', data: { id: uid(), ...m, qty: num(m.qty), pallets: num(m.pallets) } }];
}
function tplBill(customerId, month) {
  const r = tplRate(getCustomer(customerId)), s = month + '-01', e = monthEnd(s); let pd = 0;
  for (let d = s; d <= e; d = addDays(d, 1)) pd += Math.max(0, sum(tplStock(customerId, d), x => x.pallets));
  const mv = DB.tplMoves.filter(m => m.customerId === customerId && m.date >= s && m.date <= e), pin = round2(sum(mv.filter(m => m.kind === 'in'), m => m.pallets)), pout = round2(sum(mv.filter(m => m.kind === 'out'), m => m.pallets));
  const storage = Math.round(pd * num(r.palletDay)), hin = Math.round(pin * num(r.inPallet)), hout = Math.round(pout * num(r.outPallet)), sub = storage + hin + hout, topup = Math.max(0, num(r.min) - sub);
  return { palletDays: round2(pd), pin, pout, storage, hin, hout, topup, total: sub + topup, rate: r };
}
function tplInvoiceOps(customerId, month, date, alloc = numberAllocator()) {
  if (month >= todayISO().slice(0, 7) && date < monthEnd(month + '-01')) throw new Error('Tagihan dibuat setelah akhir bulan');
  if (DB.invoices.some(i => i.tplClient === customerId && i.tplMonth === month)) throw new Error(`Bulan ${month} sudah ditagih`);
  const b = tplBill(customerId, month); if (!(b.total > 0)) throw new Error('Tidak ada tagihan');
  const L = [[`Sewa gudang ${_nf.format(b.palletDays)} palet-hari × ${money(b.rate.palletDay)}`, b.storage, 'tpl_storage'], [`Handling masuk ${_nf.format(b.pin)} palet`, b.hin, 'tpl_handling'], [`Handling keluar ${_nf.format(b.pout)} palet`, b.hout, 'tpl_handling'], ['Penyesuaian tagihan minimum', b.topup, 'tpl_storage']].filter(x => x[1] > 0);
  return [{ coll: 'invoices', data: ind3Inv(customerId, date, L.map(([desc, rate, k]) => ({ itemId: '', desc, qty: 1, rate, taxable: num(DB.company.taxRate) > 0, incAcct: cxA(k) })), { taxRate: num(DB.company.taxRate), tplClient: customerId, tplMonth: month, terms: 14, dueDate: addDays(date, 14), memo: `Jasa gudang ${periodName(month)}` }, alloc) }];
}

function pageCourier(params) {
  const head = pageHead('Ekspedisi / Kurir', '', 'Resi pengiriman dengan tarif zona dan berat tertagih (aktual atau volumetrik), COD yang ditagih kurir lalu dibayarkan ke pengirim, komisi agen, klaim, dan tagihan bulanan pengirim berlangganan. PPN jasa pengiriman memakai besaran tertentu.') + indTabs('#/courier');
  if (!indOn('kurir')) return head + indGate('kurir');
  const w = can('write'), v = params.v || 'awb', cfg = crCfg(), S = DB.crShipments, T = todayISO(), couriers = [...new Set(S.filter(s => s.courier).map(s => s.courier))];
  const top = head + `<div class="filters">${w ? `<button class="btn primary" data-xp-new>${icon('plus', 16)} Resi baru</button>` : ''}${can('admin') ? `<button class="btn" data-xp-cfg>${icon('gear', 16)} Tarif & pengaturan</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Resi bulan ini</span><b>${S.filter(s => s.date.slice(0, 7) === T.slice(0, 7)).length}</b><small>${money(sum(S.filter(s => s.date.slice(0, 7) === T.slice(0, 7)), s => s.base))}</small></div><div class="kpi"><span>Dalam proses</span><b>${S.filter(s => ['picked', 'transit'].includes(s.status)).length}</b></div>
      <div class="kpi ${acctBalance(cxA('cr_cod_rec')) > 0 ? 'warn' : ''}"><span>COD di tangan kurir</span><b>${money(acctBalance(cxA('cr_cod_rec')))}</b></div><div class="kpi"><span>Utang COD ke pengirim</span><b>${money(acctBalance(cxA('cr_cod_pay')))}</b></div><div class="kpi"><span>Belum ditagih (langganan)</span><b>${money(sum(S.filter(s => s.payer === 'account' && !s.invoiceId && s.status !== 'lost'), s => s.base))}</b></div></div>` +
    `<nav class="seg">${[['awb', 'Resi'], ['cod', 'COD per kurir'], ['ship', 'Per pengirim'], ['agent', 'Agen & klaim']].map(([k, l]) => `<a href="#/courier?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  if (v === 'cod') return top + dataTable([{ h: 'Kurir', f: n => esc(n) }, { h: 'Resi COD belum disetor', cls: 'num', f: n => crCourierOpen(n).length }, { h: 'COD belum disetor', cls: 'num', f: n => money(sum(crCourierOpen(n), s => s.codIn)) }, { h: 'Kurang setor (piutang kurir)', cls: 'num', f: n => crCourierShort(n) ? `<span class="neg">${money(crCourierShort(n))}</span>` : '—' },
    { h: '', cls: 'right', f: n => w ? `${crCourierOpen(n).length ? `<button class="btn sm" data-xp-dep="${esc(n)}">Terima setoran</button>` : ''}${crCourierShort(n) > 0 ? ` <button class="btn sm ghost" data-xp-short="${esc(n)}">Selesaikan kekurangan</button>` : ''}` : '' }], couriers, { empty: 'Belum ada COD.' });
  if (v === 'ship') { const ids = [...new Set(S.map(s => s.shipperId))];
    return top + dataTable([{ h: 'Pengirim', f: id => esc(partyName('customers', id)) }, { h: 'Resi', cls: 'num', f: id => S.filter(s => s.shipperId === id).length }, { h: 'Ongkir belum ditagih', cls: 'num', f: id => money(sum(S.filter(s => s.shipperId === id && s.payer === 'account' && !s.invoiceId && s.status !== 'lost'), s => s.base)) },
      { h: 'COD siap dibayar', cls: 'num', f: id => money(sum(S.filter(s => s.shipperId === id && s.codDep && !s.codPaid), s => s.codIn)) }, { h: 'COD masih di kurir', cls: 'num', f: id => money(sum(S.filter(s => s.shipperId === id && num(s.codIn) && !s.codDep), s => s.codIn)) },
      { h: '', cls: 'right', f: id => w ? `${S.some(s => s.shipperId === id && s.payer === 'account' && !s.invoiceId && s.status !== 'lost') ? `<button class="btn sm" data-xp-inv="${id}">Tagih</button> ` : ''}${S.some(s => s.shipperId === id && s.codDep && !s.codPaid) ? `<button class="btn sm" data-xp-remit="${id}">Bayar COD</button>` : ''}` : '' }], ids, { empty: 'Belum ada pengirim.' }); }
  if (v === 'agent') { const ag = [...new Set(S.filter(s => s.agentId).map(s => s.agentId))], lost = S.filter(s => s.status === 'lost');
    return top + `<h3 class="section-title">Komisi agen / mitra</h3>` + dataTable([{ h: 'Agen', f: id => esc(partyName('vendors', id)) }, { h: 'Resi', cls: 'num', f: id => S.filter(s => s.agentId === id).length }, { h: 'Komisi terutang', cls: 'num', f: id => money(crAgentOwed(id)) }, { h: '', cls: 'right', f: id => w && crAgentOwed(id) > 0 ? `<button class="btn sm" data-xp-agpay="${id}">Bayar komisi</button>` : '' }], ag, { empty: 'Belum ada agen.' }) +
      `<h3 class="section-title">Klaim hilang / rusak</h3>` + dataTable([{ h: 'Resi', f: s => esc(s.awb) }, { h: 'Pengirim', f: s => esc(partyName('customers', s.shipperId)) }, { h: 'Nilai barang', cls: 'num', f: s => money(s.declared) }, { h: 'Asuransi', f: s => s.insured ? 'Ya' : `Tidak (maks. ${cfg.claimX}× ongkir)` }, { h: 'Ganti rugi', cls: 'num', f: s => money(s.claim) }, { h: '', cls: 'right', f: s => s.claimPaid ? '<span class="pill st-paid">Dibayar</span>' : w ? `<button class="btn sm" data-xp-claim="${s.id}">Bayar</button>` : '' }], lost, { empty: 'Tidak ada klaim.' }); }
  return top + dataTable([{ h: 'Resi', f: s => `<b>${esc(s.awb)}</b><div class="muted small">${fmtDate(s.date)} · ${s.payer === 'account' ? 'langganan' : 'tunai'}</div>` }, { h: 'Pengirim → penerima', f: s => `${esc(partyName('customers', s.shipperId))} → ${esc(s.consignee)}<div class="muted small">${esc(s.city || '')} · zona ${esc(s.zone)}</div>` },
    { h: 'Berat tertagih', cls: 'num', f: s => `${s.ck} kg${s.ck > num(s.kg) ? '<div class="muted small">volumetrik</div>' : ''}` }, { h: 'Ongkir + PPN', cls: 'num', f: s => money(s.total) }, { h: 'COD', cls: 'num', f: s => num(s.cod) ? money(s.cod) : '' }, { h: 'Status', f: s => `<span class="status ${CR_ST[s.status][1]}">${CR_ST[s.status][0]}</span>${s.courier ? `<div class="muted small">${esc(s.courier)}</div>` : ''}` },
    { h: '', cls: 'right', f: s => w && ['picked', 'transit'].includes(s.status) ? `<button class="btn sm" data-xp-st="${s.id}">Perbarui status</button>` : '' }], S.slice().sort((a, b) => b.date.localeCompare(a.date) || b.awb.localeCompare(a.awb)).slice(0, 300), { empty: 'Belum ada resi.' });
}
function pageTpl(params) {
  const head = pageHead('Gudang 3PL', '', 'Barang titipan klien dicatat terpisah dari persediaan perusahaan. Tagihan bulanan dihitung dari palet tersimpan per hari ditambah handling masuk/keluar per palet.') + indTabs('#/3pl');
  if (!indOn('tpl')) return head + indGate('tpl');
  const w = can('write'), C = tplClients(), cid = params.c || C[0]?.id || '', T = todayISO(), mo = params.m || addMonthsKeep(T, -1).slice(0, 7);
  const top = head + `<div class="filters">${w ? `<button class="btn primary" data-tpl-mv="in">${icon('plus', 16)} Barang masuk</button><button class="btn" data-tpl-mv="out">Barang keluar</button>` : ''}${can('admin') ? `<button class="btn" data-tpl-rate>${icon('gear', 16)} Tarif klien</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Klien</span><b>${C.length}</b></div><div class="kpi"><span>Palet tersimpan</span><b>${_nf.format(sum(C, c => sum(tplStock(c.id), x => x.pallets)))}</b></div><div class="kpi"><span>Tagihan ${periodName(mo)}</span><b>${money(sum(C, c => tplBill(c.id, mo).total))}</b></div></div>`;
  return top + `<h3 class="section-title">Tagihan ${periodName(mo)}</h3><div class="filters" data-filters><input class="input" type="month" name="m" value="${mo}"></div>` + dataTable([{ h: 'Klien', f: c => `<a href="#/3pl?c=${c.id}&m=${mo}">${esc(c.name)}</a>` }, { h: 'Palet-hari', cls: 'num', f: c => _nf.format(tplBill(c.id, mo).palletDays) }, { h: 'Sewa', cls: 'num', f: c => money(tplBill(c.id, mo).storage) }, { h: 'Handling', cls: 'num', f: c => (b => money(b.hin + b.hout))(tplBill(c.id, mo)) },
      { h: 'Minimum', cls: 'num', f: c => (b => b.topup ? money(b.topup) : '')(tplBill(c.id, mo)) }, { h: 'Total (DPP)', cls: 'num', f: c => `<b>${money(tplBill(c.id, mo).total)}</b>` }, { h: '', cls: 'right', f: c => DB.invoices.find(i => i.tplClient === c.id && i.tplMonth === mo) ? '<span class="pill st-paid">Ditagih</span>' : w && tplBill(c.id, mo).total > 0 ? `<button class="btn sm" data-tpl-inv="${c.id}|${mo}">Buat faktur</button>` : '' }], C, { empty: 'Belum ada klien gudang.' }) +
    (cid ? `<h3 class="section-title">Stok titipan — ${esc(partyName('customers', cid))}</h3>` + dataTable([{ h: 'SKU klien', f: x => esc(x.sku) }, { h: 'Uraian', f: x => esc(x.desc || '') }, { h: 'Jumlah', cls: 'num', f: x => _nf.format(x.qty) }, { h: 'Palet', cls: 'num', f: x => _nf.format(x.pallets) }], tplStock(cid).filter(x => x.qty || x.pallets), { empty: 'Tidak ada stok.' }) +
      `<h3 class="section-title">Mutasi terakhir</h3>` + dataTable([{ h: 'Tanggal', f: m => fmtDate(m.date) }, { h: 'Jenis', f: m => m.kind === 'in' ? 'Masuk' : 'Keluar' }, { h: 'SKU', f: m => esc(m.sku) }, { h: 'Jumlah', cls: 'num', f: m => _nf.format(m.qty) }, { h: 'Palet', cls: 'num', f: m => _nf.format(m.pallets) }, { h: 'Dokumen', f: m => esc(m.ref || '') }], DB.tplMoves.filter(m => m.customerId === cid).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 50)) : '') +
    `<p class="muted small">Barang titipan bukan aset perusahaan sehingga tidak masuk neraca; yang dicatat hanya pendapatan sewa dan handling.</p>`;
}
const cxBanks = () => DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
const cxDateBank = (title, extra = '') => openModal({ title, body: `<form data-xpd class="grid g2" onsubmit="return false">${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Akun bank', `<select class="input" name="bank">${options(cxBanks(), cxBanks()[0]?.id, { label: acctLabel })}</select>`)}${extra}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
const cxRun = async (m, build, label, msg) => { const f = $('[data-xpd]', m.el); try { const ops = build(f); if (!await closeGuard([f.date.value])) return; await commitBatch(ops, label); m.close(); toast(typeof msg === 'function' ? msg(ops) : msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } };
CLICK_EXT.push(
  ['[data-xp-new]', (x, e, { W }) => W(() => { const cfg = crCfg(), d = todayISO();
    const m = openModal({ title: 'Resi baru', size: 'lg', body: `<form data-xpn class="grid g4" onsubmit="return false">${field('Tanggal', `<input class="input" type="date" name="date" value="${d}">`)}${field('Pengirim *', `<select class="input" name="shipperId">${options(DB.customers.filter(c => c.active !== false), DB.customers.find(c => c.posDefault)?.id || '', { blank: 'Pilih pengirim' })}</select>`)}${field('Pembayaran', '<select class="input" name="payer"><option value="cash">Tunai</option><option value="account">Langganan (ditagih bulanan)</option></select>')}${field('Agen / mitra', `<select class="input" name="agentId">${options(DB.vendors.filter(v => v.active !== false), '', { blank: '— Langsung —' })}</select>`)}
      ${field('Penerima *', '<input class="input" name="consignee">')}${field('Kota tujuan', '<input class="input" name="city">')}${field('Zona *', `<select class="input" name="zone">${cfg.zones.map(z => `<option value="${esc(z.code)}">${esc(z.code)} · ${esc(z.name)} (${money(z.perKg)}/kg)</option>`).join('')}</select>`)}${field('Isi kiriman', '<input class="input" name="content">')}
      ${field('Berat aktual (kg) *', '<input class="input num" type="number" step="0.1" name="kg">')}${field('P × L × T (cm)', '<div class="row"><input class="input num" type="number" name="l" placeholder="P"><input class="input num" type="number" name="w" placeholder="L"><input class="input num" type="number" name="h" placeholder="T"></div>')}${field('Nilai barang', '<input class="input num" type="number" name="declared">')}<label class="check"><input type="checkbox" name="insured"> Asuransi ${cfg.insPct}%</label>
      ${field('Tagihan COD', '<input class="input num" type="number" name="cod">')}</form><p class="small" data-xp-prev></p>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Terbitkan resi</button>' });
    const f = $('[data-xpn]', m.el), val = () => ({ date: f.date.value, shipperId: f.shipperId.value, payer: f.payer.value, agentId: f.agentId.value, consignee: f.consignee.value.trim(), city: f.city.value.trim(), zone: f.zone.value, content: f.content.value.trim(), kg: num(f.kg.value), l: num(f.l.value), w: num(f.w.value), h: num(f.h.value), declared: num(f.declared.value), insured: f.insured.checked, cod: num(f.cod.value) });
    const prev = () => { try { const q = crQuote(val()); $('[data-xp-prev]', m.el).textContent = `Berat tertagih ${q.ck} kg · ongkir ${money(q.ongkir)}${q.ins ? ` + asuransi ${money(q.ins)}` : ''} + PPN ${money(q.tax)} = ${money(q.total)}${q.codFee ? ` · fee COD ${money(q.codFee)}` : ''}`; } catch (err) { $('[data-xp-prev]', m.el).textContent = ''; } };
    f.addEventListener('input', prev); f.addEventListener('change', prev); prev();
    $('[data-ok]', m.el).onclick = async () => { try { const v = val(), ops = crBookOps(v); if (!await closeGuard([v.date])) return; await commitBatch(ops, 'Resi'); m.close(); toast('Resi ' + ops.at(-1).data.awb + ' terbit'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
  ['[data-xp-st]', (x, e, { W }) => W(() => { const s = byId('crShipments', x.dataset.xpSt);
    const m = openModal({ title: `Status resi ${s.awb}`, body: `<form data-xps class="grid g3" onsubmit="return false">${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Status', `<select class="input" name="st">${['transit', 'delivered', 'returned', 'lost'].map(k => `<option value="${k}">${CR_ST[k][0]}</option>`).join('')}</select>`)}${field('Kurir', `<input class="input" name="courier" value="${esc(s.courier || '')}" list="xp-couriers"><datalist id="xp-couriers">${[...new Set(DB.crShipments.map(s => s.courier).filter(Boolean))].map(c => `<option value="${esc(c)}">`).join('')}</datalist>`)}</form>${num(s.cod) ? `<p class="small">COD ${money(s.cod)} — saat terkirim dicatat sebagai dana yang dipegang kurir.</p>` : ''}`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
    $('[data-ok]', m.el).onclick = async () => { const f = $('[data-xps]', m.el); try { const ops = crStatusOps(s, f.st.value, { date: f.date.value, courier: f.courier.value.trim() }); if (!await closeGuard([f.date.value])) return; await commitBatch(ops, 'Status resi'); m.close(); toast('Status ' + CR_ST[f.st.value][0].toLowerCase()); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
  ['[data-xp-dep]', (x, e, { W }) => W(() => { const n = x.dataset.xpDep, due = sum(crCourierOpen(n), s => s.codIn), m = cxDateBank(`Setoran COD kurir ${n}`, field('Jumlah disetor', `<input class="input num" type="number" name="amount" value="${due}">`));
    $('[data-ok]', m.el).onclick = () => cxRun(m, f => crDepositOps(n, { date: f.date.value, amount: f.amount.value, bank: f.bank.value }), 'Setoran COD', ops => ops[0].data.crShort ? `Setoran dicatat · kurang setor ${money(ops[0].data.crShort)}` : 'Setoran dicatat'); })],
  ['[data-xp-short]', (x, e, { W }) => W(() => { const n = x.dataset.xpShort, m = cxDateBank(`Kekurangan setor kurir ${n}`, `${field('Jumlah', `<input class="input num" type="number" name="amount" value="${crCourierShort(n)}">`)}${field('Penyelesaian', '<select class="input" name="mode"><option value="cash">Dibayar kurir / potong gaji</option><option value="writeoff">Dihapuskan (beban)</option></select>')}`);
    $('[data-ok]', m.el).onclick = () => cxRun(m, f => crShortOps(n, { date: f.date.value, amount: f.amount.value, mode: f.mode.value, bank: f.bank.value }), 'Kekurangan setor', 'Kekurangan setor diselesaikan'); })],
  ['[data-xp-remit]', (x, e, { W }) => W(() => { const id = x.dataset.xpRemit, m = cxDateBank(`Bayar COD ke ${partyName('customers', id)}`); $('[data-ok]', m.el).onclick = () => cxRun(m, f => crRemitOps(id, { date: f.date.value, bank: f.bank.value }), 'Pembayaran COD', ops => `Dibayar ${money(ops[0].data.lines[1].credit)}`); })],
  ['[data-xp-claim]', (x, e, { W }) => W(() => { const s = byId('crShipments', x.dataset.xpClaim), m = cxDateBank(`Ganti rugi resi ${s.awb} (${money(s.claim)})`); $('[data-ok]', m.el).onclick = () => cxRun(m, f => crClaimOps(s, { date: f.date.value, bank: f.bank.value }), 'Klaim', 'Ganti rugi dibayar'); })],
  ['[data-xp-agpay]', (x, e, { W }) => W(() => { const id = x.dataset.xpAgpay, m = cxDateBank(`Bayar komisi ${partyName('vendors', id)} (${money(crAgentOwed(id))})`); $('[data-ok]', m.el).onclick = () => cxRun(m, f => crAgentPayOps(id, { date: f.date.value, bank: f.bank.value }), 'Komisi agen', 'Komisi dibayar'); })],
  ['[data-xp-inv]', (x, e, { W }) => W(async () => { const id = x.dataset.xpInv, d = todayISO(); try { const ops = crInvoiceOps(id, d.slice(0, 7), d); if (!await closeGuard([d])) return; await commitBatch(ops, 'Tagihan ongkir'); toast(`Faktur ${ops[0].data.number} (${ops.length - 1} resi)`); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-xp-cfg]', (x, e, { A }) => A(() => { const c = crCfg();
    const m = openModal({ title: 'Tarif & pengaturan ekspedisi', body: `<form data-xpc class="grid g3" onsubmit="return false">${field('Zona (kode;nama;tarif/kg per baris)', `<textarea class="input" name="zones" rows="5">${c.zones.map(z => `${z.code};${z.name};${z.perKg}`).join('\n')}</textarea>`, 'span3')}${field('Pembagi volumetrik', `<input class="input num" type="number" name="divisor" value="${c.divisor}">`)}${field('PPN besaran (%)', `<input class="input num" type="number" step="0.01" name="ppn" value="${c.ppn}">`)}${field('Premi asuransi (%)', `<input class="input num" type="number" step="0.01" name="insPct" value="${c.insPct}">`)}${field('Fee COD (%)', `<input class="input num" type="number" step="0.01" name="codPct" value="${c.codPct}">`)}${field('Komisi agen (% ongkir)', `<input class="input num" type="number" step="0.01" name="agentPct" value="${c.agentPct}">`)}${field('Batas ganti rugi (× ongkir)', `<input class="input num" type="number" name="claimX" value="${c.claimX}">`)}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
    $('[data-ok]', m.el).onclick = async () => { const f = $('[data-xpc]', m.el), zones = f.zones.value.split('\n').map(l => l.split(';').map(s => s.trim())).filter(z => z[0]).map(([code, name, p]) => ({ code, name: name || code, perKg: num(p) }));
      if (!zones.length || zones.some(z => !(z.perKg > 0))) return toast('Setiap zona perlu tarif per kg', 'err');
      try { await saveCompany({ ...DB.company, courier: { ...(DB.company.courier || {}), zones, divisor: num(f.divisor.value) || 6000, ppn: num(f.ppn.value), insPct: num(f.insPct.value), codPct: num(f.codPct.value), agentPct: num(f.agentPct.value), claimX: num(f.claimX.value) } }); m.close(); toast('Disimpan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
  ['[data-tpl-mv]', (x, e, { W }) => W(() => { const k = x.dataset.tplMv;
    const m = openModal({ title: k === 'in' ? 'Barang masuk gudang' : 'Barang keluar gudang', body: `<form data-tplf class="grid g3" onsubmit="return false">${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Klien *', `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false && !c.posDefault), '', { blank: 'Pilih klien' })}</select>`)}${field('No. dokumen (DO / GRN)', '<input class="input" name="ref">')}${field('SKU klien *', '<input class="input" name="sku">')}${field('Uraian', '<input class="input" name="desc">')}${field('Jumlah *', '<input class="input num" type="number" name="qty">')}${field('Palet', '<input class="input num" type="number" step="0.5" name="pallets">')}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
    $('[data-ok]', m.el).onclick = async () => { const f = $('[data-tplf]', m.el); try { const ops = tplMoveOps({ date: f.date.value, customerId: f.customerId.value, kind: k, ref: f.ref.value.trim(), sku: f.sku.value.trim().toUpperCase(), desc: f.desc.value.trim(), qty: f.qty.value, pallets: f.pallets.value }); await commitBatch(ops, 'Mutasi gudang'); m.close(); toast('Mutasi dicatat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
  ['[data-tpl-inv]', (x, e, { W }) => W(async () => { const [cid, mo] = x.dataset.tplInv.split('|'), d = todayISO(); try { const ops = tplInvoiceOps(cid, mo, d); if (!await closeGuard([d])) return; await commitBatch(ops, 'Tagihan gudang'); toast('Faktur ' + ops[0].data.number + ' dibuat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-tpl-rate]', (x, e, { A }) => A(() => { const C = DB.customers.filter(c => c.active !== false && !c.posDefault);
    const m = openModal({ title: 'Tarif gudang per klien', body: `<form data-tplr class="grid g3" onsubmit="return false">${field('Klien', `<select class="input" name="c">${options(C, C[0]?.id)}</select>`)}${field('Sewa per palet per hari', '<input class="input num" type="number" name="palletDay" value="6000">')}${field('Handling masuk per palet', '<input class="input num" type="number" name="inPallet" value="25000">')}${field('Handling keluar per palet', '<input class="input num" type="number" name="outPallet" value="25000">')}${field('Tagihan minimum per bulan', '<input class="input num" type="number" name="min" value="0">')}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
    const f = $('[data-tplr]', m.el), fill = () => { const r = tplRate(getCustomer(f.c.value)); for (const k of ['palletDay', 'inPallet', 'outPallet', 'min']) f[k].value = r[k]; }; f.c.addEventListener('change', fill); fill();
    $('[data-ok]', m.el).onclick = async () => { const c = getCustomer(f.c.value); try { await commitBatch([{ coll: 'customers', data: { ...c, tpl: { palletDay: num(f.palletDay.value), inPallet: num(f.inPallet.value), outPallet: num(f.outPallet.value), min: num(f.min.value) } } }], 'Tarif gudang'); m.close(); toast('Tarif disimpan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
);
