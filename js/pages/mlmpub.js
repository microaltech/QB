/* =========================================================
   Batch CC — Penjualan langsung berjenjang (MLM) & penerbit buku
   1. MLM: pohon jaringan (sponsor), pendaftaran dengan starter kit, PV pribadi dari faktur bulan berjalan (DPP ÷ nilai
      per PV), tutup poin (PV minimum), bonus sponsor & bonus level (generasi 1–3) atas BV downline, peringkat dari PV
      grup dengan bonus kepemimpinan, akrual bonus bulanan, PPh 21 bukan pegawai (50% × bruto × tarif Pasal 17 kumulatif
      setahun), pembayaran bonus neto, rasio pembayaran bonus terhadap BV
   2. Penerbit: judul buku per penulis dengan royalti (% harga katalog atau % penjualan neto), oplah cetak (biaya per
      eksemplar), uang muka royalti dengan PPh 23 yang dikompensasikan dengan royalti, titip jual ke toko buku (persediaan
      dipindah ke akun konsinyasi, laporan penjualan toko → faktur & HPP, retur dari toko), laporan royalti per periode,
      cadangan retur atas penjualan putus ke toko
   ========================================================= */
Object.assign(IND_MODS, {
  mlm: ['Penjualan langsung (MLM)', 'Jaringan distributor & sponsor, PV/BV, tutup poin, bonus sponsor, level & peringkat, PPh 21 bukan pegawai, pembayaran bonus.', '#/mlm'],
  penerbit: ['Penerbit buku', 'Royalti penulis & uang muka royalti, oplah cetak, titip jual ke toko buku dengan retur, laporan royalti, cadangan retur.', '#/publisher'],
});
Object.assign(IND_ACCTS, {
  mlm: [['2-2130', 'Utang Bonus Distributor', 'ocl', 'mlm_pay'], ['4-4030', 'Pendapatan Pendaftaran / Starter Kit', 'income', 'mlm_reg'], ['6-6030', 'Beban Bonus Jaringan Distributor', 'expense', 'mlm_bonus']],
  penerbit: [['1-1230', 'Uang Muka Royalti Penulis', 'oca', 'ry_adv'], ['1-1231', 'Persediaan Buku Titip Jual di Toko', 'inventory', 'ry_consign'], ['2-2131', 'Utang Royalti Penulis', 'ocl', 'ry_pay'], ['2-2132', 'Liabilitas Retur Penjualan Buku', 'ocl', 'ry_refund'],
    ['4-4031', 'Penjualan Buku Titip Jual', 'income', 'ry_sales'], ['4-4032', 'Cadangan Retur Penjualan Buku', 'income', 'ry_retres'], ['5-5030', 'Beban Royalti Penulis', 'cogs', 'ry_exp'], ['5-5031', 'HPP Buku Titip Jual', 'cogs', 'ry_cogs']],
});
const ccA = k => sysAcct(k)?.id || '';
const ccJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });

/* ---------- MLM ---------- */
const MLM_DEF = { pvValue: 1000, ppvMin: 100, sponsorPct: 10, levels: [5, 3, 2], ranks: [['Silver', 1000, 1], ['Gold', 5000, 2], ['Diamond', 20000, 3]], regFee: 150000, noNpwpPct: 0 };
const mlmCfg = () => ({ ...MLM_DEF, ...(DB.company.mlm || {}) });
const mlmKids = id => DB.mlmMembers.filter(m => m.sponsorId === id);
/* PV pribadi: DPP faktur anggota bulan itu (tanpa baris pendaftaran) ÷ nilai per PV */
function mlmBV(m, month) {
  if (!m.customerId) return 0;
  return round2(sum(DB.invoices.filter(i => i.customerId === m.customerId && i.date.slice(0, 7) === month && !i.void), i => sum((i.lines || []).filter(l => l.incAcct !== ccA('mlm_reg')), l => num(l.qty) * num(l.rate)) * (1 - num(i.discountPct) / 100)));
}
function mlmJoinOps(d, { date, starter = true, bank, taxRate = num(DB.company.taxRate) }, alloc = numberAllocator(), cfg = mlmCfg()) {
  if (!d.name || !d.customerId) throw new Error('Isi nama dan akun pelanggan distributor');
  if (DB.mlmMembers.some(m => m.customerId === d.customerId)) throw new Error('Pelanggan ini sudah terdaftar sebagai distributor');
  if (d.sponsorId && !byId('mlmMembers', d.sponsorId)) throw new Error('Sponsor tidak ditemukan');
  if (!d.sponsorId && DB.mlmMembers.length) throw new Error('Pilih sponsor');
  const m = { id: uid(), code: `D${String(DB.mlmMembers.length + 1).padStart(5, '0')}`, joined: date, active: true, ...d }, ops = [{ coll: 'mlmMembers', data: m }];
  if (starter && num(cfg.regFee) > 0) { const inv = ind3Inv(d.customerId, date, [{ itemId: '', desc: `Pendaftaran & starter kit distributor ${m.code}`, qty: 1, rate: num(cfg.regFee), taxable: taxRate > 0, incAcct: ccA('mlm_reg') }], { taxRate, mlmMemberId: m.id }, alloc); ops.unshift({ coll: 'invoices', data: inv }); m.regInvoiceId = inv.id; }
  return ops;
}
/* Hitung bonus bulanan seluruh jaringan */
function mlmCalc(month, cfg = mlmCfg()) {
  const M = DB.mlmMembers, bv = Object.fromEntries(M.map(m => [m.id, mlmBV(m, month)])), pv = id => round2(bv[id] / num(cfg.pvValue));
  const group = {}; const grp = id => group[id] ?? (group[id] = round2(bv[id] + sum(mlmKids(id), k => grp(k.id))));
  M.forEach(m => grp(m.id));
  const rows = M.map(m => {
    const q = pv(m.id) >= num(cfg.ppvMin), gpv = round2(group[m.id] / num(cfg.pvValue)), rank = [...cfg.ranks].reverse().find(r => gpv >= num(r[1])) || null;
    let sponsor = 0, level = 0; const lv = [];
    let gen = mlmKids(m.id);
    for (let i = 0; i < cfg.levels.length && gen.length; i++) { const b = sum(gen, k => bv[k.id]); lv.push(b); level += b * num(cfg.levels[i]) / 100; gen = gen.flatMap(k => mlmKids(k.id)); }
    sponsor = lv[0] ? lv[0] * num(cfg.sponsorPct) / 100 : 0;
    const lead = rank ? group[m.id] * num(rank[2]) / 100 : 0;
    const gross = q ? Math.round(sponsor + level + lead) : 0;
    return { m, bv: bv[m.id], pv: pv(m.id), gpv, q, rank: rank ? rank[0] : '', sponsor: Math.round(sponsor), level: Math.round(level), lead: Math.round(lead), gross, lost: q ? 0 : Math.round(sponsor + level + lead) };
  });
  const tbv = round2(sum(rows, r => r.bv)), tg = sum(rows, r => r.gross);
  return { rows, bv: tbv, gross: tg, ratio: tbv ? round2(tg / tbv * 100) : 0 };
}
/* PPh 21 bukan pegawai berkesinambungan: 50% bruto kumulatif setahun × tarif Pasal 17, dikurangi yang sudah dipotong */
function mlmPph(m, gross, month, cfg = mlmCfg()) {
  const y = month.slice(0, 4), prev = DB.mlmRuns.filter(r => r.month.slice(0, 4) === y && r.month < month).flatMap(r => r.rows.filter(x => x.memberId === m.id));
  const cumG = round2(sum(prev, x => x.gross) + gross), cumP = sum(prev, x => x.pph);
  let tax = pasal17(Math.floor(cumG * 0.5)) - cumP; if (!m.npwp && num(cfg.noNpwpPct)) tax = Math.round(tax * (1 + num(cfg.noNpwpPct) / 100));
  return Math.max(0, Math.round(tax));
}
function mlmRunOps(month, { date }, alloc = numberAllocator(), cfg = mlmCfg()) {
  if (DB.mlmRuns.some(r => r.month === month)) throw new Error(`Bonus ${periodName(month)} sudah dihitung`);
  if (DB.mlmRuns.some(r => r.month > month)) throw new Error('Sudah ada perhitungan bonus bulan berikutnya');
  const C = mlmCalc(month, cfg), rows = C.rows.filter(r => r.gross > 0).map(r => { const pph = mlmPph(r.m, r.gross, month, cfg); return { memberId: r.m.id, gross: r.gross, sponsor: r.sponsor, level: r.level, lead: r.lead, rank: r.rank, pph, net: r.gross - pph }; });
  if (!rows.length) throw new Error('Tidak ada distributor yang memenuhi syarat bonus');
  const g = sum(rows, r => r.gross), j = ccJ(date, `Akrual bonus jaringan ${periodName(month)}`, [{ acct: ccA('mlm_bonus'), debit: g }, { acct: ccA('mlm_pay'), credit: g }], { mlmMonth: month }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'mlmRuns', data: { id: uid(), month, date, bv: C.bv, gross: g, pph: sum(rows, r => r.pph), rows, journalId: j.id, paid: false } }];
}
function mlmPayOps(run, { date, bank }, alloc = numberAllocator()) {
  if (run.paid) throw new Error('Bonus periode ini sudah dibayar');
  const g = run.gross, p = run.pph, j = ccJ(date, `Pembayaran bonus jaringan ${periodName(run.month)} (${run.rows.length} distributor)`, [{ acct: ccA('mlm_pay'), debit: g }, { acct: bank, credit: g - p }, { acct: sysAcct('pph21')?.id, credit: p }], { mlmMonth: run.month }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'mlmRuns', data: { ...run, paid: true, paidOn: date, payJournalId: j.id } }];
}

/* ---------- Penerbit ---------- */
const RY_DEF = { pph23: 15, returnPct: 20 };
const ryCfg = () => ({ ...RY_DEF, ...(DB.company.publisher || {}) });
const ryAdvBal = t => round2(sum(t.advances || [], a => a.amount) - sum(t.statements || [], s => s.recoup));
const ryConsBal = (t, storeId) => { const S = (t.consign || []).filter(c => !storeId || c.storeId === storeId); return round2(sum(S, c => c.kind === 'ship' ? c.qty : -c.qty)); };
const ryUnitCost = t => unitCost(getItem(t.itemId));
function ryTitleOps(d) {
  if (!d.title || !d.authorId || !d.itemId) throw new Error('Isi judul, penulis, dan produk buku');
  if (DB.ryTitles.some(t => t.itemId === d.itemId)) throw new Error('Produk ini sudah dipakai judul lain');
  if (!(num(d.royaltyPct) > 0 && num(d.royaltyPct) < 50)) throw new Error('Royalti 0–50%');
  return [{ coll: 'ryTitles', data: { id: uid(), advances: [], printRuns: [], consign: [], statements: [], ...d, royaltyPct: num(d.royaltyPct), listPrice: num(d.listPrice || getItem(d.itemId)?.price) } }];
}
function ryPrintOps(t, { date, vendorId, qty, unitCost, taxRate = num(DB.company.taxRate) }, alloc = numberAllocator()) {
  const q = num(qty), c = round2(num(unitCost)); if (!vendorId || !(q > 0) || !(c > 0)) throw new Error('Isi percetakan, oplah, dan biaya per eksemplar');
  const ed = (t.printRuns || []).length + 1, bill = { id: uid(), number: `${alloc('bill')}`, date, dueDate: addDays(date, 30), vendorId, refNo: '', taxRate, currency: HOME_CUR, fxRate: 1, ryTitleId: t.id, memo: `Cetak ${t.title} cetakan ke-${ed}`, created: new Date().toISOString(), lines: [{ itemId: t.itemId, desc: `${t.title} — cetakan ke-${ed}`, qty: q, rate: c, taxable: taxRate > 0 }] };
  const it = getItem(t.itemId), on = Math.max(0, qtyOnHand(it)), avg = round2((on * num(it.cost) + q * c) / (on + q));
  return [{ coll: 'bills', data: bill }, { coll: 'items', data: { ...it, cost: avg } }, { coll: 'ryTitles', data: { ...t, printRuns: [...(t.printRuns || []), { date, qty: q, unitCost: c, vendorId, billId: bill.id }] } }];
}
function ryAdvanceOps(t, { date, amount, bank }, alloc = numberAllocator(), cfg = ryCfg()) {
  const a = round2(num(amount)); if (!(a > 0)) throw new Error('Isi uang muka royalti');
  const p = Math.round(a * num(cfg.pph23) / 100), j = ccJ(date, `Uang muka royalti ${t.title} — ${partyName('vendors', t.authorId)}`, [{ acct: ccA('ry_adv'), debit: a, partyId: t.authorId }, { acct: bank, credit: a - p }, { acct: sysAcct('pph23')?.id, credit: p }], { ryTitleId: t.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'ryTitles', data: { ...t, advances: [...(t.advances || []), { date, amount: a, pph: p, journalId: j.id }] } }];
}
/* Titip jual: kirim (persediaan → akun konsinyasi), laporan laku (faktur + HPP), retur (kembali ke persediaan) */
function ryConsignOps(t, { date, storeId, kind, qty, discPct = 0, taxRate = num(DB.company.taxRate), warehouseId = defaultWh()?.id }, alloc = numberAllocator()) {
  const q = num(qty); if (!storeId || !(q > 0)) throw new Error('Isi toko dan jumlah');
  const cost = round2(ryUnitCost(t)), ops = [], rec = { date, storeId, kind, qty: q };
  if (kind === 'ship') { const on = qtyOnHand(getItem(t.itemId)); if (q > on) throw new Error(`Stok ${t.title} hanya ${on}`);
    const adj = { id: uid(), number: alloc('stockAdjustment'), date, warehouseId, acct: ccA('ry_consign'), memo: `Titip jual ${t.title} ke ${partyName('customers', storeId)}`, ryTitleId: t.id, lines: [{ itemId: t.itemId, counted: '', diff: -q, cost }], created: new Date().toISOString() }; ops.push({ coll: 'stockAdjustments', data: adj }); rec.cost = cost; rec.docId = adj.id; }
  else { const bal = ryConsBal(t, storeId); if (q > bal) throw new Error(`Buku ${t.title} di ${partyName('customers', storeId)} hanya ${bal}`);
    const avg = ryConsCost(t, storeId);
    if (kind === 'return') { const adj = { id: uid(), number: alloc('stockAdjustment'), date, warehouseId, acct: ccA('ry_consign'), memo: `Retur titip jual ${t.title} dari ${partyName('customers', storeId)}`, ryTitleId: t.id, lines: [{ itemId: t.itemId, counted: '', diff: q, cost: avg }], created: new Date().toISOString() }; ops.push({ coll: 'stockAdjustments', data: adj }); rec.cost = avg; rec.docId = adj.id; }
    else { const inv = ind3Inv(storeId, date, [{ itemId: '', desc: `${t.title} (laporan laku titip jual) ${q} eks × ${money(t.listPrice)}${num(discPct) ? ` diskon toko ${discPct}%` : ''}`, qty: q, rate: round2(num(t.listPrice) * (1 - num(discPct) / 100)), taxable: taxRate > 0, incAcct: ccA('ry_sales') }], { taxRate, ryTitleId: t.id }, alloc);
      const j = ccJ(date, `HPP titip jual ${t.title} ${q} eks`, [{ acct: ccA('ry_cogs'), debit: round2(q * avg) }, { acct: ccA('ry_consign'), credit: round2(q * avg) }], { ryTitleId: t.id }, alloc);
      ops.push({ coll: 'invoices', data: inv }, { coll: 'journals', data: j }); rec.cost = avg; rec.docId = inv.id; rec.net = round2(q * num(t.listPrice) * (1 - num(discPct) / 100)); }
  }
  ops.push({ coll: 'ryTitles', data: { ...t, consign: [...(t.consign || []), rec] } });
  return ops;
}
const ryConsCost = (t, storeId) => { const C = (t.consign || []).filter(c => c.storeId === storeId), q = ryConsBal(t, storeId), v = sum(C, c => (c.kind === 'ship' ? 1 : -1) * c.qty * num(c.cost)); return q ? round2(v / q) : ryUnitCost(t); };
/* Penjualan dalam periode: faktur langsung (baris produk buku) + laporan laku titip jual */
function rySales(t, from, to) {
  const inv = DB.invoices.filter(i => i.date >= from && i.date <= to && !i.void), cn = (DB.creditMemos || []).filter(c => c.date >= from && c.date <= to);
  const dl = inv.flatMap(i => (i.lines || []).filter(l => l.itemId === t.itemId).map(l => ({ qty: num(l.qty), net: num(l.qty) * num(l.rate) * (1 - num(i.discountPct) / 100) })));
  const rl = cn.flatMap(c => (c.lines || []).filter(l => l.itemId === t.itemId).map(l => ({ qty: -num(l.qty), net: -num(l.qty) * num(l.rate) })));
  const cs = (t.consign || []).filter(c => c.kind === 'sold' && c.date >= from && c.date <= to).map(c => ({ qty: c.qty, net: num(c.net) }));
  const all = [...dl, ...rl, ...cs];
  return { qty: round2(sum(all, x => x.qty)), net: round2(sum(all, x => x.net)), direct: round2(sum(dl, x => x.qty) + sum(rl, x => x.qty)), consign: round2(sum(cs, x => x.qty)) };
}
function ryStatementOps(t, { from, to, date }, alloc = numberAllocator()) {
  if ((t.statements || []).some(s => s.to >= from)) throw new Error('Periode royalti tumpang tindih dengan laporan sebelumnya');
  const S = rySales(t, from, to), base = t.basis === 'net' ? S.net : round2(S.qty * num(t.listPrice)), roy = Math.round(base * num(t.royaltyPct) / 100);
  if (!(roy > 0)) throw new Error('Tidak ada penjualan dalam periode ini');
  const recoup = Math.min(ryAdvBal(t), roy), pay = roy - recoup;
  const j = ccJ(date, `Royalti ${t.title} ${fmtDate(from)}–${fmtDate(to)}: ${S.qty} eks`, [{ acct: ccA('ry_exp'), debit: roy }, { acct: ccA('ry_adv'), credit: recoup, partyId: t.authorId }, { acct: ccA('ry_pay'), credit: pay, partyId: t.authorId }], { ryTitleId: t.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'ryTitles', data: { ...t, statements: [...(t.statements || []), { from, to, date, qty: S.qty, base, royalty: roy, recoup, payable: pay, paid: 0, journalId: j.id }] } }];
}
function ryPayOps(t, { date, bank }, alloc = numberAllocator(), cfg = ryCfg()) {
  const open = round2(sum(t.statements || [], s => s.payable - num(s.paid))); if (!(open > 0)) throw new Error('Tidak ada royalti terutang');
  const p = Math.round(open * num(cfg.pph23) / 100), j = ccJ(date, `Pembayaran royalti ${t.title} — ${partyName('vendors', t.authorId)}`, [{ acct: ccA('ry_pay'), debit: open, partyId: t.authorId }, { acct: bank, credit: open - p }, { acct: sysAcct('pph23')?.id, credit: p }], { ryTitleId: t.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'ryTitles', data: { ...t, statements: (t.statements || []).map(s => ({ ...s, paid: s.payable })) } }];
}
/* Cadangan retur: % × penjualan putus (faktur langsung) bulan itu, liabilitas pengembalian dana */
function ryReserveOps(month, { date, pct = ryCfg().returnPct }, alloc = numberAllocator()) {
  if (DB.journals.some(j => j.ryReserveMonth === month)) throw new Error(`Cadangan retur ${periodName(month)} sudah dicatat`);
  const from = month + '-01', to = monthEnd(from), base = round2(sum(DB.ryTitles, t => { const inv = DB.invoices.filter(i => i.date >= from && i.date <= to && !i.void); return sum(inv, i => sum((i.lines || []).filter(l => l.itemId === t.itemId), l => num(l.qty) * num(l.rate) * (1 - num(i.discountPct) / 100))); }));
  const r = Math.round(base * num(pct) / 100); if (!(r > 0)) throw new Error('Tidak ada penjualan putus bulan ini');
  return [{ coll: 'journals', data: ccJ(date, `Cadangan retur penjualan buku ${periodName(month)}: ${pct}% × ${money(base)}`, [{ acct: ccA('ry_retres'), debit: r }, { acct: ccA('ry_refund'), credit: r }], { ryReserveMonth: month }, alloc) }];
}

/* ---------- Halaman ---------- */
function pageMlm(params) {
  const head = pageHead('Penjualan Langsung (MLM)', '', 'Jaringan distributor, PV pribadi & grup, tutup poin, bonus sponsor, level & peringkat, akrual dan pembayaran bonus dengan PPh 21 bukan pegawai.') + indTabs('#/mlm');
  if (!indOn('mlm')) return head + indGate('mlm');
  const w = can('write'), cfg = mlmCfg(), mo = params.m || todayISO().slice(0, 7), C = mlmCalc(mo, cfg), run = DB.mlmRuns.find(r => r.month === mo), unpaid = DB.mlmRuns.filter(r => !r.paid);
  const depth = m => { let d = 0, x = m; while (x?.sponsorId && d < 50) { d++; x = byId('mlmMembers', x.sponsorId); } return d; };
  return head + `<div class="filters">${w ? `<button class="btn primary" data-mlm-join>${icon('plus', 16)} Daftarkan distributor</button>${!run && C.gross ? `<button class="btn" data-mlm-run="${mo}">Hitung bonus ${periodName(mo)}</button>` : ''}${unpaid.map(r => `<button class="btn" data-mlm-pay="${r.id}">Bayar bonus ${periodName(r.month)}</button>`).join('')}` : ''}${can('admin') ? `<button class="btn" data-mlm-cfg>${icon('gear', 16)} Rencana bonus</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Distributor</span><b>${DB.mlmMembers.length}</b><small>${C.rows.filter(r => r.q).length} tutup poin ${periodName(mo)}</small></div><div class="kpi"><span>BV ${periodName(mo)}</span><b>${money(C.bv)}</b><small>${_nf.format(round2(C.bv / num(cfg.pvValue)))} PV</small></div>
      <div class="kpi"><span>Bonus ${run ? 'diakrual' : 'perkiraan'}</span><b>${money(run ? run.gross : C.gross)}</b></div><div class="kpi ${C.ratio > 45 ? 'warn' : ''}"><span>Rasio bonus / BV</span><b>${_nf.format(C.ratio)}%</b></div><div class="kpi"><span>Utang bonus</span><b>${money(acctBalance(ccA('mlm_pay')))}</b></div></div>` +
    `<div class="filters" data-filters><input class="input" type="month" name="m" value="${mo}"></div>` +
    dataTable([{ h: 'Distributor', f: r => `<span style="padding-left:${depth(r.m) * 14}px"><b>${esc(r.m.code)}</b> ${esc(r.m.name)}</span><div class="muted small" style="padding-left:${depth(r.m) * 14}px">sponsor ${r.m.sponsorId ? esc(byId('mlmMembers', r.m.sponsorId)?.code || '') : '—'}${r.m.npwp ? '' : ' · tanpa NPWP'}</div>` },
      { h: 'PV pribadi', cls: 'num', f: r => `${_nf.format(r.pv)}<div class="small ${r.q ? 'muted' : 'neg'}">${r.q ? 'tutup poin' : `kurang ${_nf.format(round2(num(cfg.ppvMin) - r.pv))} PV`}</div>` }, { h: 'PV grup', cls: 'num', f: r => `${_nf.format(r.gpv)}${r.rank ? `<div><span class="pill st-paid">${esc(r.rank)}</span></div>` : ''}` },
      { h: 'Sponsor', cls: 'num', f: r => money(r.sponsor) }, { h: 'Level', cls: 'num', f: r => money(r.level) }, { h: 'Kepemimpinan', cls: 'num', f: r => money(r.lead) },
      { h: 'Bonus', cls: 'num', f: r => { const x = run?.rows.find(y => y.memberId === r.m.id); return `<b>${money(r.gross)}</b>${x ? `<div class="muted small">PPh 21 ${money(x.pph)} · neto ${money(x.net)}</div>` : r.lost ? `<div class="small neg">hangus ${money(r.lost)}</div>` : ''}`; } }],
      C.rows.slice().sort((a, b) => (a.m.code).localeCompare(b.m.code)), { empty: 'Belum ada distributor.' }) +
    `<p class="muted small">1 PV = ${money(cfg.pvValue)} BV (DPP). Tutup poin ${cfg.ppvMin} PV pribadi per bulan; distributor yang tidak tutup poin kehilangan bonus bulan itu. Bonus sponsor ${cfg.sponsorPct}% BV generasi 1, bonus level ${cfg.levels.join('/')}% generasi 1–${cfg.levels.length}, bonus kepemimpinan dari PV grup (${cfg.ranks.map(r => `${r[0]} ${_nf.format(r[1])} PV: ${r[2]}%`).join(', ')}). PPh 21 bukan pegawai = tarif Pasal 17 × 50% bruto kumulatif setahun.</p>`;
}
function pagePublisher() {
  const head = pageHead('Penerbit', '', 'Judul buku & royalti penulis, oplah cetak, uang muka royalti, titip jual ke toko buku, laporan royalti, dan cadangan retur.') + indTabs('#/publisher');
  if (!indOn('penerbit')) return head + indGate('penerbit');
  const w = can('write'), T = DB.ryTitles, y = todayISO().slice(0, 4), cfg = ryCfg();
  return head + `<div class="filters">${w ? `<button class="btn primary" data-ry-new>${icon('plus', 16)} Judul baru</button><button class="btn" data-ry-res>Cadangan retur bulan ini</button>` : ''}${can('admin') ? `<button class="btn" data-ry-cfg>${icon('gear', 16)} Pengaturan</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Judul</span><b>${T.length}</b></div><div class="kpi"><span>Buku di toko (titip jual)</span><b>${_nf.format(sum(T, t => ryConsBal(t)))} eks</b><small>${money(acctBalance(ccA('ry_consign')))}</small></div>
      <div class="kpi"><span>Uang muka royalti</span><b>${money(acctBalance(ccA('ry_adv')))}</b></div><div class="kpi"><span>Utang royalti</span><b>${money(acctBalance(ccA('ry_pay')))}</b></div><div class="kpi"><span>Liabilitas retur</span><b>${money(acctBalance(ccA('ry_refund')))}</b></div></div>` +
    dataTable([{ h: 'Judul', f: t => `<b>${esc(t.title)}</b><div class="muted small">${esc(partyName('vendors', t.authorId))}${t.isbn ? ' · ISBN ' + esc(t.isbn) : ''} · ${money(t.listPrice)}</div>` }, { h: 'Royalti', f: t => `${t.royaltyPct}% ${t.basis === 'net' ? 'penjualan neto' : 'harga katalog'}` },
      { h: 'Oplah', cls: 'num', f: t => `${_nf.format(sum(t.printRuns || [], p => p.qty))}<div class="muted small">${(t.printRuns || []).map((p, i) => `ke-${i + 1}: ${money(p.unitCost)}/eks`).join(' · ')}</div>` },
      { h: 'Stok gudang / di toko', cls: 'num', f: t => `${_nf.format(qtyOnHand(getItem(t.itemId)))} / ${_nf.format(ryConsBal(t))}` }, { h: `Terjual ${y}`, cls: 'num', f: t => { const S = rySales(t, y + '-01-01', y + '-12-31'); return `${_nf.format(S.qty)}<div class="muted small">titip jual ${_nf.format(S.consign)}</div>`; } },
      { h: 'Uang muka belum kembali', cls: 'num', f: t => money(ryAdvBal(t)) }, { h: 'Royalti terutang', cls: 'num', f: t => money(sum(t.statements || [], s => s.payable - num(s.paid))) },
      { h: '', cls: 'right', f: t => w ? `<button class="btn sm" data-ry-print="${t.id}">Cetak</button> <button class="btn sm" data-ry-adv="${t.id}">Uang muka</button> <button class="btn sm" data-ry-cons="${t.id}">Titip jual</button> <button class="btn sm primary" data-ry-stmt="${t.id}">Laporan royalti</button>${sum(t.statements || [], s => s.payable - num(s.paid)) > 0 ? ` <button class="btn sm" data-ry-pay="${t.id}">Bayar royalti</button>` : ''}` : '' }], T, { empty: 'Belum ada judul.' }) +
    `<p class="muted small">Buku titip jual tetap milik penerbit: dipindahkan ke akun persediaan di toko dan baru menjadi penjualan saat toko melaporkan buku laku. Royalti dipotong PPh 23 ${cfg.pph23}%; uang muka royalti dikompensasikan lebih dulu dengan royalti yang diperoleh. Cadangan retur ${cfg.returnPct}% dibentuk atas penjualan putus yang dapat diretur.</p>`;
}

const ccBanks = () => DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
const ccModal = (title, body, run) => { const m = openModal({ title, body: `<form data-ccf class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-ccf]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const ccDate = (n = 'date', l = 'Tanggal', v = todayISO()) => field(l, `<input class="input" type="date" name="${n}" value="${v}">`);
const ccBank = () => field('Akun bank', `<select class="input" name="bank">${options(ccBanks(), ccBanks()[0]?.id, { label: acctLabel })}</select>`);
const ccNum = (label, name, val = '', step = 'any') => field(label, `<input class="input num" type="number" step="${step}" name="${name}" value="${val}">`);
CLICK_EXT.push(
  ['[data-mlm-join]', (x, e, { W }) => W(() => { const used = new Set(DB.mlmMembers.map(m => m.customerId));
    ccModal('Daftarkan distributor', `${ccDate()}${field('Nama *', '<input class="input" name="name">')}${field('Akun pelanggan *', `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false && !used.has(c.id)), '', { blank: 'Pilih' })}</select>`)}
      ${field('Sponsor', `<select class="input" name="sponsorId"><option value="">${DB.mlmMembers.length ? 'Pilih sponsor' : '— distributor pertama —'}</option>${DB.mlmMembers.map(m => `<option value="${m.id}">${esc(m.code)} ${esc(m.name)}</option>`).join('')}</select>`)}${field('NIK / NPWP', '<input class="input" name="npwp">')}<label class="check"><input type="checkbox" name="starter" checked> Tagih pendaftaran & starter kit (${money(mlmCfg().regFee)})</label>`,
      f => [mlmJoinOps({ name: f.name.value.trim(), customerId: f.customerId.value, sponsorId: f.sponsorId.value, npwp: f.npwp.value.trim() }, { date: f.date.value, starter: f.starter.checked }), 'Distributor', 'Distributor terdaftar', f.date.value]); })],
  ['[data-mlm-run]', (x, e, { W }) => W(() => { const mo = x.dataset.mlmRun; ccModal(`Hitung bonus ${periodName(mo)}`, `${ccDate('date', 'Tanggal akrual', monthEnd(mo + '-01'))}<p class="small span2">Bonus bruto ${money(mlmCalc(mo).gross)} diakrual sebagai beban & utang bonus; PPh 21 dihitung per distributor.</p>`,
    f => [mlmRunOps(mo, { date: f.date.value }), 'Bonus jaringan', 'Bonus ' + periodName(mo) + ' diakrual', f.date.value]); })],
  ['[data-mlm-pay]', (x, e, { W }) => W(() => { const r = byId('mlmRuns', x.dataset.mlmPay); ccModal(`Bayar bonus ${periodName(r.month)}`, `${ccDate()}<p class="small span2">Bruto ${money(r.gross)} · PPh 21 ${money(r.pph)} · transfer ${money(r.gross - r.pph)}</p>${ccBank()}`,
    f => [mlmPayOps(r, { date: f.date.value, bank: f.bank.value }), 'Pembayaran bonus', 'Bonus dibayar', f.date.value]); })],
  ['[data-mlm-cfg]', (x, e, { A }) => A(() => { const c = mlmCfg(); ccModal('Rencana bonus', `${ccNum('Nilai 1 PV (Rp BV)', 'pv', c.pvValue)}${ccNum('Tutup poin (PV)', 'ppv', c.ppvMin)}${ccNum('Bonus sponsor (%)', 'sp', c.sponsorPct)}${field('Bonus level (% per generasi)', `<input class="input" name="lv" value="${c.levels.join(',')}">`)}${field('Peringkat (nama:PV grup:%; …)', `<input class="input" name="rk" value="${c.ranks.map(r => r.join(':')).join('; ')}">`, 'span2')}${ccNum('Biaya pendaftaran', 'reg', c.regFee)}`,
    f => { saveCompany({ ...DB.company, mlm: { pvValue: num(f.pv.value) || 1, ppvMin: num(f.ppv.value), sponsorPct: num(f.sp.value), levels: f.lv.value.split(',').map(num).filter(v => v > 0), ranks: f.rk.value.split(';').map(s => s.split(':').map(x => x.trim())).filter(r => r[0]).map(r => [r[0], num(r[1]), num(r[2])]), regFee: num(f.reg.value), noNpwpPct: c.noNpwpPct } }).then(refresh); return [[], '', 'Disimpan']; }); })],
  ['[data-ry-new]', (x, e, { W }) => W(() => ccModal('Judul buku baru', `${field('Judul *', '<input class="input" name="title">', 'span2')}${field('ISBN', '<input class="input" name="isbn">')}${field('Penulis (pemasok) *', `<select class="input" name="authorId">${options(DB.vendors.filter(v => v.active !== false), '', { blank: 'Pilih' })}</select>`)}
      ${field('Produk buku (persediaan) *', `<select class="input" name="itemId">${options(DB.items.filter(i => i.type === 'inventory' && i.active !== false && !DB.ryTitles.some(t => t.itemId === i.id)), '', { blank: 'Pilih' })}</select>`)}${ccNum('Harga katalog', 'listPrice')}${ccNum('Royalti (%) *', 'pct', 10)}${field('Dasar royalti', '<select class="input" name="basis"><option value="list">Harga katalog × eksemplar terjual</option><option value="net">Penjualan neto</option></select>')}`,
    f => [ryTitleOps({ title: f.title.value.trim(), isbn: f.isbn.value.trim(), authorId: f.authorId.value, itemId: f.itemId.value, listPrice: f.listPrice.value, royaltyPct: f.pct.value, basis: f.basis.value }), 'Judul buku', 'Judul ditambahkan']))],
  ['[data-ry-print]', (x, e, { W }) => W(() => { const t = byId('ryTitles', x.dataset.ryPrint); ccModal(`Cetak — ${t.title}`, `${ccDate()}${field('Percetakan *', `<select class="input" name="vendorId">${options(DB.vendors.filter(v => v.active !== false && v.id !== t.authorId), '', { blank: 'Pilih' })}</select>`)}${ccNum('Oplah (eksemplar) *', 'qty')}${ccNum('Biaya per eksemplar *', 'cost')}${ccNum('PPN (%)', 'tax', num(DB.company.taxRate))}`,
    f => [ryPrintOps(t, { date: f.date.value, vendorId: f.vendorId.value, qty: f.qty.value, unitCost: f.cost.value, taxRate: num(f.tax.value) }), 'Cetak buku', 'Oplah dicatat', f.date.value]); })],
  ['[data-ry-adv]', (x, e, { W }) => W(() => { const t = byId('ryTitles', x.dataset.ryAdv); ccModal(`Uang muka royalti — ${t.title}`, `${ccDate()}${ccNum('Uang muka (bruto) *', 'amount')}${ccBank()}<p class="small span3">Dipotong PPh 23 ${ryCfg().pph23}%.</p>`,
    f => [ryAdvanceOps(t, { date: f.date.value, amount: f.amount.value, bank: f.bank.value }), 'Uang muka royalti', 'Uang muka royalti dibayar', f.date.value]); })],
  ['[data-ry-cons]', (x, e, { W }) => W(() => { const t = byId('ryTitles', x.dataset.ryCons); ccModal(`Titip jual — ${t.title}`, `${ccDate()}${field('Toko buku *', `<select class="input" name="storeId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih' })}</select>`)}${field('Transaksi', '<select class="input" name="kind"><option value="ship">Kirim ke toko</option><option value="sold">Laporan laku dari toko</option><option value="return">Retur dari toko</option></select>')}${ccNum('Jumlah (eks) *', 'qty')}${ccNum('Diskon toko (%)', 'disc', 35)}${ccNum('PPN (%)', 'tax', 0)}`,
    f => [ryConsignOps(t, { date: f.date.value, storeId: f.storeId.value, kind: f.kind.value, qty: f.qty.value, discPct: f.disc.value, taxRate: num(f.tax.value) }), 'Titip jual', 'Titip jual dicatat', f.date.value]); })],
  ['[data-ry-stmt]', (x, e, { W }) => W(() => { const t = byId('ryTitles', x.dataset.ryStmt), last = (t.statements || []).slice(-1)[0], from = last ? addDays(last.to, 1) : todayISO().slice(0, 4) + '-01-01', to = todayISO();
    const m = ccModal(`Laporan royalti — ${t.title}`, `${ccDate('from', 'Dari', from)}${ccDate('to', 'Sampai', to)}${ccDate()}<p class="small span3" data-ry-est></p>`,
      f => [ryStatementOps(t, { from: f.from.value, to: f.to.value, date: f.date.value }), 'Royalti', 'Laporan royalti dicatat', f.date.value]);
    const f = $('[data-ccf]', m.el), upd = () => { const S = rySales(t, f.from.value, f.to.value), base = t.basis === 'net' ? S.net : S.qty * num(t.listPrice), roy = Math.round(base * t.royaltyPct / 100); $('[data-ry-est]', m.el).textContent = `${_nf.format(S.qty)} eks terjual · royalti ${money(roy)} · dikompensasi uang muka ${money(Math.min(ryAdvBal(t), roy))}`; };
    f.addEventListener('input', upd); upd(); })],
  ['[data-ry-pay]', (x, e, { W }) => W(() => { const t = byId('ryTitles', x.dataset.ryPay); ccModal(`Bayar royalti — ${t.title}`, `${ccDate()}${ccBank()}<p class="small span3">Terutang ${money(sum(t.statements || [], s => s.payable - num(s.paid)))}, dipotong PPh 23 ${ryCfg().pph23}%.</p>`,
    f => [ryPayOps(t, { date: f.date.value, bank: f.bank.value }), 'Royalti', 'Royalti dibayar', f.date.value]); })],
  ['[data-ry-res]', (x, e, { W }) => W(() => ccModal('Cadangan retur penjualan buku', `${field('Bulan', `<input class="input" type="month" name="month" value="${todayISO().slice(0, 7)}">`)}${ccNum('Persentase retur (%)', 'pct', ryCfg().returnPct)}`,
    f => { const d = monthEnd(f.month.value + '-01'); return [ryReserveOps(f.month.value, { date: d, pct: num(f.pct.value) }), 'Cadangan retur', 'Cadangan retur dicatat', d]; }))],
  ['[data-ry-cfg]', (x, e, { A }) => A(() => { const c = ryCfg(); ccModal('Pengaturan penerbit', `${ccNum('PPh 23 royalti (%)', 'pph', c.pph23)}${ccNum('Cadangan retur (%)', 'ret', c.returnPct)}`,
    f => { saveCompany({ ...DB.company, publisher: { pph23: num(f.pph.value), returnPct: num(f.ret.value) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
);
