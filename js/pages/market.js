/* =========================================================
   Batch CJ — Operator marketplace (escrow) & agen properti / broker
   1. Operator marketplace: pembayaran pembeli masuk rekening escrow (dana barang + ongkir ditahan sebagai titipan,
      biaya layanan pembeli termasuk PPN langsung menjadi pendapatan), pengiriman dengan nomor resi, komplain & refund
      sebagian/penuh sebelum dana diteruskan, penyelesaian setelah barang diterima: komisi platform + PPN atas komisi,
      pungutan PPh 22 0,5% omzet penjual (PMK 37/2025; penjual dengan surat pernyataan omzet ≤ Rp 500 juta dikecualikan),
      sisanya menjadi saldo penjual; penarikan saldo dengan biaya tarik
   2. Agen properti: listing jual/sewa dari pemilik (prinsipal) dengan % komisi & eksklusivitas, closing: faktur komisi
      + PPN ke prinsipal, bagi komisi co-broke ke kantor lain, komisi agen (% dari bagian kantor) diakui saat closing
      dan dibayar setelah komisi diterima dari prinsipal, dengan PPh 21 bukan pegawai (50% bruto kumulatif setahun)
   ========================================================= */
Object.assign(IND_MODS, {
  mkop: ['Operator marketplace', 'Dana pembeli di escrow, biaya layanan, komisi & PPN, pungutan PPh 22 penjual, refund/komplain, saldo & penarikan penjual.', '#/escrow'],
  propagent: ['Agen properti / broker', 'Listing jual/sewa dengan komisi & eksklusivitas, closing dengan faktur komisi, co-broke, komisi agen dengan PPh 21 dibayar setelah komisi diterima.', '#/property-agent'],
});
Object.assign(IND_ACCTS, {
  mkop: [['2-2153', 'Dana Pembeli Ditahan (Escrow)', 'ocl', 'mk_escrow'], ['2-2154', 'Saldo Penjual Marketplace', 'ocl', 'mk_seller'], ['2-2156', 'Utang PPh 22 Dipungut dari Penjual', 'ocl', 'mk_pph22'], ['4-4058', 'Pendapatan Komisi Marketplace', 'income', 'mk_comm'], ['4-4059', 'Pendapatan Biaya Layanan & Penarikan', 'income', 'mk_svc']],
  propagent: [['2-2155', 'Utang Komisi Agen Properti', 'ocl', 'pa_agent_pay'], ['4-4064', 'Pendapatan Komisi Properti', 'income', 'pa_rev'], ['5-5053', 'Bagi Komisi Co-Broke', 'cogs', 'pa_cobroke'], ['6-6052', 'Komisi Agen Properti', 'expense', 'pa_agent']],
});
const cjA = k => sysAcct(k)?.id || '';
const cjJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });
const cjSplitPpn = (gross, ppn) => { const d = Math.round(num(gross) * 100 / (100 + num(ppn))); return [d, round2(num(gross) - d)]; };

/* ---------- Operator marketplace ---------- */
const MKO_DEF = { commPct: 5, svcFee: 1000, wdFee: 2500, ppn: 11, pph22Pct: 0.5, autoDays: 3, exempt: [] };
const mkoCfg = () => ({ ...MKO_DEF, ...(DB.company.mkop || {}) });
const MKO_ST = { paid: ['Dibayar', 'partial'], shipped: ['Dikirim', 'sent'], settled: ['Selesai', 'paid'], refunded: ['Dikembalikan', 'void'] };
const mkoHeld = o => round2(o.goods + o.ship - num(o.refunded));
function mkoOrderOps(d, { date, bank }, alloc = numberAllocator(), cfg = mkoCfg()) {
  const g = round2(num(d.goods)), s = round2(num(d.ship)), fee = round2(d.fee == null || d.fee === '' ? num(cfg.svcFee) : num(d.fee));
  if (!d.sellerId || !d.buyer || !(g > 0) || s < 0) throw new Error('Isi penjual, pembeli, dan nilai barang');
  if (!bank) throw new Error('Pilih rekening escrow');
  const [fd, fp] = cjSplitPpn(fee, cfg.ppn), n = DB.mkOrders.filter(o => o.date === date).length + 1;
  const o = { id: uid(), number: `MP${date.replace(/-/g, '').slice(2)}${String(n).padStart(4, '0')}`, date, status: 'paid', sellerId: d.sellerId, buyer: d.buyer, goods: g, ship: s, fee, refunded: 0, refunds: [] };
  const j = cjJ(date, `Pembayaran pesanan ${o.number} — ${o.buyer}`, [{ acct: bank, debit: g + s + fee }, { acct: cjA('mk_escrow'), credit: g + s, partyId: d.sellerId }, { acct: cjA('mk_svc'), credit: fd }, { acct: sysAcct('tax')?.id, credit: fp }], { mkOrderId: o.id }, alloc);
  o.payJournalId = j.id; return [{ coll: 'journals', data: j }, { coll: 'mkOrders', data: o }];
}
function mkoShipOps(o, { date, awb }) { if (o.status !== 'paid') throw new Error('Pesanan tidak dalam status dibayar'); if (!awb) throw new Error('Isi nomor resi'); return [{ coll: 'mkOrders', data: { ...o, status: 'shipped', shippedOn: date, awb } }]; }
function mkoRefundOps(o, { date, amount, bank, reason = '' }, alloc = numberAllocator()) {
  if (!['paid', 'shipped'].includes(o.status)) throw new Error('Dana pesanan sudah diteruskan ke penjual atau sudah dikembalikan');
  const a = round2(num(amount)), h = mkoHeld(o); if (!(a > 0) || a > h) throw new Error(`Refund 1–${money(h)}`); if (!bank) throw new Error('Pilih rekening escrow');
  const j = cjJ(date, `Refund pesanan ${o.number} — ${o.buyer}${reason ? ': ' + reason : ''}`, [{ acct: cjA('mk_escrow'), debit: a, partyId: o.sellerId }, { acct: bank, credit: a }], { mkOrderId: o.id }, alloc);
  const left = round2(h - a);
  return [{ coll: 'journals', data: j }, { coll: 'mkOrders', data: { ...o, refunded: round2(num(o.refunded) + a), refunds: [...o.refunds, { date, amount: a, reason, journalId: j.id }], complaint: true, status: left > 0 ? o.status : 'refunded' } }];
}
/* Penyelesaian: refund mengurangi nilai barang lebih dulu, lalu ongkir */
function mkoSettleCalc(o, cfg = mkoCfg()) {
  const held = mkoHeld(o), goods = round2(Math.max(0, o.goods - num(o.refunded))), comm = Math.round(goods * num(cfg.commPct) / 100), ppn = Math.round(comm * num(cfg.ppn) / 100);
  const pph22 = (cfg.exempt || []).includes(o.sellerId) ? 0 : Math.round(goods * num(cfg.pph22Pct) / 100);
  return { held, goods, comm, ppn, pph22, net: round2(held - comm - ppn - pph22) };
}
function mkoSettleOps(o, { date }, alloc = numberAllocator(), cfg = mkoCfg()) {
  if (o.status !== 'shipped') throw new Error(o.status === 'paid' ? 'Pesanan belum dikirim' : 'Pesanan sudah diselesaikan');
  const c = mkoSettleCalc(o, cfg);
  const j = cjJ(date, `Penyelesaian pesanan ${o.number} — ${partyName('vendors', o.sellerId)}`, [{ acct: cjA('mk_escrow'), debit: c.held, partyId: o.sellerId }, { acct: cjA('mk_comm'), credit: c.comm }, { acct: sysAcct('tax')?.id, credit: c.ppn }, { acct: cjA('mk_pph22'), credit: c.pph22, partyId: o.sellerId }, { acct: cjA('mk_seller'), credit: c.net, partyId: o.sellerId }], { mkOrderId: o.id, mkPph22: c.pph22 ? { sellerId: o.sellerId, base: c.goods, amt: c.pph22 } : undefined }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'mkOrders', data: { ...o, status: 'settled', settledOn: date, settle: c } }];
}
const mkoSellerBal = v => { const id = cjA('mk_seller'); return round2(sum(DB.journals.flatMap(j => j.lines.filter(l => l.acct === id && l.partyId === v)), l => num(l.credit) - num(l.debit))); };
function mkoPayoutOps(sellerId, { date, amount, bank }, alloc = numberAllocator(), cfg = mkoCfg()) {
  const b = mkoSellerBal(sellerId), a = round2(num(amount || b)), fee = num(cfg.wdFee);
  if (!(a > fee) || a > b) throw new Error(`Penarikan harus lebih dari biaya tarik ${money(fee)} dan maks. saldo ${money(b)}`); if (!bank) throw new Error('Pilih rekening');
  const [fd, fp] = cjSplitPpn(fee, cfg.ppn);
  return [{ coll: 'journals', data: cjJ(date, `Penarikan saldo penjual — ${partyName('vendors', sellerId)}`, [{ acct: cjA('mk_seller'), debit: a, partyId: sellerId }, { acct: bank, credit: a - fee }, { acct: cjA('mk_svc'), credit: fd }, { acct: sysAcct('tax')?.id, credit: fp }], { mkPayout: sellerId }, alloc) }];
}
function mkoStats(month = todayISO().slice(0, 7), asOf = todayISO(), cfg = mkoCfg()) {
  const O = DB.mkOrders.filter(o => o.date.slice(0, 7) === month), gmv = round2(sum(O, o => o.goods));
  const S = DB.mkOrders.filter(o => o.settledOn?.slice(0, 7) === month), rev = round2(sum(S, o => o.settle.comm) + sum(O, o => cjSplitPpn(o.fee, cfg.ppn)[0]));
  return { orders: O.length, gmv, rev, take: gmv ? round2(rev / gmv * 100) : 0, escrow: acctBalance(cjA('mk_escrow')), seller: acctBalance(cjA('mk_seller')), pph22: acctBalance(cjA('mk_pph22')), complaints: O.filter(o => o.complaint).length, overdue: DB.mkOrders.filter(o => o.status === 'shipped' && daysBetween(o.shippedOn, asOf) > num(cfg.autoDays)).length };
}

/* ---------- Agen properti ---------- */
const PRP_DEF = { salePct: 2.5, rentPct: 5, agentPct: 50, cobrokePct: 50 };
const prpCfg = () => ({ ...PRP_DEF, ...(DB.company.propagent || {}) });
function prpListingOps(d, { date }, cfg = prpCfg()) {
  if (!d.ownerId || !d.title || !(num(d.price) > 0) || !['sale', 'rent'].includes(d.kind)) throw new Error('Isi pemilik, properti, jenis, dan harga');
  const pct = num(d.commPct || (d.kind === 'sale' ? cfg.salePct : cfg.rentPct)); if (!(pct > 0) || pct > 20) throw new Error('Komisi 0–20%');
  const n = DB.prpListings.length + 1;
  return [{ coll: 'prpListings', data: { id: uid(), number: `LST-${String(n).padStart(4, '0')}`, listedOn: date, status: 'active', ownerId: d.ownerId, title: d.title, kind: d.kind, price: num(d.price), commPct: pct, exclusive: !!d.exclusive, exclUntil: d.exclusive ? ocPlusM(date, 3) : '', agentId: d.agentId || '' } }];
}
function prpCloseOps(l, { date, price, buyer = '', cobrokeId = '', cobrokePct, taxRate = num(DB.company.taxRate) }, alloc = numberAllocator(), cfg = prpCfg()) {
  if (l.status !== 'active') throw new Error('Listing sudah ditutup');
  const p = round2(num(price || l.price)); if (!(p > 0)) throw new Error('Isi harga transaksi');
  const comm = Math.round(p * l.commPct / 100), cbPct = cobrokeId ? num(cobrokePct ?? cfg.cobrokePct) : 0, cb = Math.round(comm * cbPct / 100), office = comm - cb, agentFee = l.agentId ? Math.round(office * num(cfg.agentPct) / 100) : 0, ops = [];
  const inv = ind3Inv(l.ownerId, date, [{ itemId: '', desc: `Komisi ${l.kind === 'sale' ? 'penjualan' : 'sewa'} ${l.title} — ${_nf.format(l.commPct)}% × ${money(p)}${buyer ? ` (${buyer})` : ''}`, qty: 1, rate: comm, taxable: taxRate > 0, incAcct: cjA('pa_rev') }], { taxRate, dueDate: addDays(date, 14), prpListingId: l.id }, alloc);
  ops.push({ coll: 'invoices', data: inv });
  let bill = null; if (cb > 0) { bill = { id: uid(), number: alloc('bill'), date, dueDate: addDays(date, 14), vendorId: cobrokeId, refNo: '', taxRate: 0, currency: HOME_CUR, fxRate: 1, memo: `Co-broke ${l.number} ${l.title}`, created: new Date().toISOString(), prpListingId: l.id, lines: [{ itemId: '', acct: cjA('pa_cobroke'), desc: `Bagi komisi co-broke ${cbPct}% — ${l.title}`, qty: 1, rate: cb, taxable: false }] }; ops.push({ coll: 'bills', data: bill }); }
  let aj = null; if (agentFee > 0) { aj = cjJ(date, `Komisi agen ${partyName('vendors', l.agentId)} — ${l.number} ${l.title}`, [{ acct: cjA('pa_agent'), debit: agentFee }, { acct: cjA('pa_agent_pay'), credit: agentFee, partyId: l.agentId }], { prpListingId: l.id }, alloc); ops.push({ coll: 'journals', data: aj }); }
  ops.push({ coll: 'prpListings', data: { ...l, status: 'closed', deal: { date, price: p, buyer, comm, cobrokeId, cobroke: cb, office, agentFee, invoiceId: inv.id, billId: bill?.id || '', agentPaid: !agentFee } } });
  return ops;
}
const prpDue = agentId => DB.prpListings.filter(l => l.agentId === agentId && l.deal && !l.deal.agentPaid && invoiceBalance(byId('invoices', l.deal.invoiceId)) <= 0.5);
function prpPph(agentId, gross, date) {
  const prev = DB.journals.filter(j => j.prpPay?.agentId === agentId && j.date.slice(0, 4) === date.slice(0, 4));
  return Math.max(0, Math.round(pasal17(Math.floor((sum(prev, j => j.prpPay.gross) + gross) * 0.5)) - sum(prev, j => j.prpPay.pph)));
}
function prpAgentPayOps(agentId, { date, bank }, alloc = numberAllocator()) {
  const L = prpDue(agentId); if (!L.length) throw new Error('Belum ada komisi agen yang komisinya sudah diterima dari prinsipal');
  const g = round2(sum(L, l => l.deal.agentFee)), pph = prpPph(agentId, g, date);
  return [{ coll: 'journals', data: cjJ(date, `Pembayaran komisi agen — ${partyName('vendors', agentId)}: ${L.map(l => l.number).join(', ')} (PPh 21 ${money(pph)})`, [{ acct: cjA('pa_agent_pay'), debit: g, partyId: agentId }, { acct: sysAcct('pph21')?.id, credit: pph }, { acct: bank, credit: g - pph }], { prpPay: { agentId, gross: g, pph } }, alloc) },
    ...L.map(l => ({ coll: 'prpListings', data: { ...l, deal: { ...l.deal, agentPaid: date } } }))];
}
function prpStats(month = todayISO().slice(0, 7)) {
  const A = DB.prpListings.filter(l => l.status === 'active'), C = DB.prpListings.filter(l => l.deal?.date.slice(0, 7) === month);
  const unpaid = DB.prpListings.filter(l => l.deal && invoiceBalance(byId('invoices', l.deal.invoiceId)) > 0.5);
  return { active: A.length, excl: A.filter(l => l.exclusive).length, stock: round2(sum(A.filter(l => l.kind === 'sale'), l => l.price)), closings: C.length, volume: round2(sum(C, l => l.deal.price)), comm: round2(sum(C, l => l.deal.office)), owed: acctBalance(cjA('pa_agent_pay')), awaiting: unpaid.length, awaitingAmt: round2(sum(unpaid, l => invoiceBalance(byId('invoices', l.deal.invoiceId)))) };
}

/* ---------- Halaman ---------- */
function pageEscrow() {
  const head = pageHead('Operator Marketplace', '', 'Dana pembeli ditahan di escrow sampai barang diterima, biaya layanan pembeli, komisi platform + PPN, pungutan PPh 22 penjual, refund/komplain, serta saldo dan penarikan penjual.') + indTabs('#/escrow');
  if (!indOn('mkop')) return head + indGate('mkop');
  const w = can('write'), mo = todayISO().slice(0, 7), K = mkoStats(mo), c = mkoCfg(), O = DB.mkOrders.slice().sort((a, b) => b.number.localeCompare(a.number)).slice(0, 50);
  const sellers = [...new Set(DB.mkOrders.map(o => o.sellerId))].map(v => [v, mkoSellerBal(v)]).filter(x => x[1] > 0);
  return head + `<div class="filters">${w ? `<button class="btn primary" data-mko-new>${icon('plus', 16)} Pesanan dibayar</button>${sellers.length ? '<button class="btn" data-mko-wd>Penarikan saldo penjual</button>' : ''}` : ''}${can('admin') ? `<button class="btn" data-mko-cfg>${icon('gear', 16)} Pengaturan</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>GMV ${periodName(mo)}</span><b>${money(K.gmv)}</b><small>${K.orders} pesanan</small></div><div class="kpi"><span>Pendapatan platform</span><b>${money(K.rev)}</b><small>take rate ${_nf.format(K.take)}%</small></div><div class="kpi"><span>Dana escrow</span><b>${money(K.escrow)}</b><small class="${K.overdue ? 'neg' : ''}">${K.overdue} lewat ${c.autoDays} hari sejak kirim</small></div><div class="kpi"><span>Saldo penjual</span><b>${money(K.seller)}</b><small>PPh 22 terutang ${money(K.pph22)}</small></div><div class="kpi ${K.complaints ? 'warn' : ''}"><span>Komplain bulan ini</span><b>${K.complaints}</b></div></div>` +
    dataTable([{ h: 'Pesanan', f: o => `<b>${esc(o.number)}</b> ${esc(o.buyer)}<div class="muted small">${fmtDate(o.date)} · ${esc(partyName('vendors', o.sellerId))}</div>` }, { h: 'Barang', cls: 'num', f: o => money(o.goods) }, { h: 'Ongkir', cls: 'num', f: o => money(o.ship) }, { h: 'Biaya layanan', cls: 'num', f: o => money(o.fee) },
      { h: 'Ditahan / diteruskan', cls: 'num', f: o => o.settle ? `${money(o.settle.net)}<div class="muted small">komisi ${money(o.settle.comm)}${o.settle.pph22 ? ` · PPh 22 ${money(o.settle.pph22)}` : ''}</div>` : `${money(mkoHeld(o))}${o.refunded ? `<div class="muted small">refund ${money(o.refunded)}</div>` : ''}` },
      { h: 'Status', f: o => `<span class="pill st-${MKO_ST[o.status][1]}">${MKO_ST[o.status][0]}</span>${o.awb ? `<div class="muted small">${esc(o.awb)}</div>` : ''}` },
      { h: '', cls: 'right', f: o => !w ? '' : o.status === 'paid' ? `<button class="btn sm" data-mko-ship="${o.id}">Kirim</button><button class="btn sm" data-mko-ref="${o.id}">Refund</button>` : o.status === 'shipped' ? `<button class="btn sm primary" data-mko-set="${o.id}">Diterima</button><button class="btn sm" data-mko-ref="${o.id}">Refund</button>` : '' }], O, { empty: 'Belum ada pesanan.' }) +
    (sellers.length ? `<h3>Saldo penjual</h3>` + dataTable([{ h: 'Penjual', f: x => esc(partyName('vendors', x[0])) }, { h: 'PPh 22', f: x => (c.exempt || []).includes(x[0]) ? 'dikecualikan (SP omzet ≤ Rp 500 juta)' : `${_nf.format(c.pph22Pct)}%` }, { h: 'Saldo', cls: 'num', f: x => money(x[1]) }], sellers) : '') +
    `<p class="muted small">Dana barang + ongkir adalah titipan pembeli, bukan pendapatan, sampai pesanan dinyatakan diterima. Komisi ${c.commPct}% atas nilai barang + PPN ${c.ppn}% dipotong dari dana penjual; biaya layanan pembeli ${money(c.svcFee)} dan biaya tarik ${money(c.wdFee)} sudah termasuk PPN. PPh 22 ${_nf.format(c.pph22Pct)}% atas omzet penjual dipungut saat penyelesaian kecuali penjual menyerahkan surat pernyataan omzet ≤ Rp 500 juta.</p>`;
}
function pagePropAgent() {
  const head = pageHead('Agen Properti', '', 'Listing jual/sewa dari pemilik dengan komisi & eksklusivitas, closing dengan faktur komisi ke prinsipal, bagi komisi co-broke, dan komisi agen yang dibayar setelah komisi diterima, dengan PPh 21 bukan pegawai.') + indTabs('#/property-agent');
  if (!indOn('propagent')) return head + indGate('propagent');
  const w = can('write'), mo = todayISO().slice(0, 7), K = prpStats(mo), c = prpCfg(), L = DB.prpListings.slice().sort((a, b) => b.number.localeCompare(a.number)).slice(0, 50), agents = [...new Set(DB.prpListings.map(l => l.agentId).filter(Boolean))].filter(a => prpDue(a).length);
  return head + `<div class="filters">${w ? `<button class="btn primary" data-prp-new>${icon('plus', 16)} Listing baru</button>${agents.length ? '<button class="btn" data-prp-pay>Bayar komisi agen</button>' : ''}` : ''}${can('admin') ? `<button class="btn" data-prp-cfg>${icon('gear', 16)} Pengaturan</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Listing aktif</span><b>${K.active}</b><small>${K.excl} eksklusif · stok jual ${money(K.stock)}</small></div><div class="kpi"><span>Closing ${periodName(mo)}</span><b>${K.closings}</b><small>nilai ${money(K.volume)}</small></div><div class="kpi"><span>Komisi kantor</span><b>${money(K.comm)}</b></div><div class="kpi ${K.awaiting ? 'warn' : ''}"><span>Komisi belum diterima</span><b>${money(K.awaitingAmt)}</b><small>${K.awaiting} closing</small></div><div class="kpi"><span>Utang komisi agen</span><b>${money(K.owed)}</b></div></div>` +
    dataTable([{ h: 'Listing', f: l => `<b>${esc(l.number)}</b> ${esc(l.title)}<div class="muted small">${l.kind === 'sale' ? 'Dijual' : 'Disewakan'} · ${esc(partyName('customers', l.ownerId))}${l.exclusive ? ` · eksklusif s.d. ${fmtDate(l.exclUntil)}` : ''}</div>` }, { h: 'Harga', cls: 'num', f: l => money(l.deal?.price || l.price) }, { h: 'Komisi', cls: 'num', f: l => l.deal ? `${money(l.deal.comm)}<div class="muted small">${l.deal.cobroke ? `co-broke ${money(l.deal.cobroke)} · ` : ''}agen ${money(l.deal.agentFee)}</div>` : `${_nf.format(l.commPct)}%` },
      { h: 'Agen', f: l => esc(l.agentId ? partyName('vendors', l.agentId) : '—') }, { h: 'Status', f: l => l.status === 'active' ? '<span class="pill st-sent">Aktif</span>' : `<span class="pill st-${invoiceBalance(byId('invoices', l.deal.invoiceId)) > 0.5 ? 'partial">Closing — komisi belum diterima' : 'paid">Closing — komisi diterima'}</span>${l.deal.agentPaid && l.deal.agentFee ? '<div class="muted small">komisi agen dibayar</div>' : ''}` },
      { h: '', cls: 'right', f: l => w && l.status === 'active' ? `<button class="btn sm primary" data-prp-close="${l.id}">Closing</button>` : '' }], L, { empty: 'Belum ada listing.' }) +
    `<p class="muted small">Komisi standar jual ${_nf.format(c.salePct)}% dan sewa ${_nf.format(c.rentPct)}% dari nilai transaksi, ditagih ke prinsipal dengan PPN. Co-broke mendapat ${c.cobrokePct}% komisi; agen mendapat ${c.agentPct}% dari bagian kantor, dibayar setelah prinsipal melunasi komisi dengan PPh 21 bukan pegawai (tarif Pasal 17 atas 50% bruto kumulatif setahun).</p>`;
}

const cjBanks = () => DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
const cjModal = (title, body, run) => { const m = openModal({ title, body: `<form data-cjf class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-cjf]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const cjDate = (n = 'date', l = 'Tanggal', v = todayISO()) => field(l, `<input class="input" type="date" name="${n}" value="${v}">`);
const cjBank = (l = 'Akun kas / bank') => field(l, `<select class="input" name="bank">${options(cjBanks(), cjBanks()[0]?.id, { label: acctLabel })}</select>`);
const cjNum = (label, name, val = '', step = 'any') => field(label, `<input class="input num" type="number" step="${step}" name="${name}" value="${val}">`);
const cjVend = (name, label, blank = 'Pilih') => field(label, `<select class="input" name="${name}">${options(DB.vendors.filter(v => v.active !== false), '', { blank })}</select>`);
CLICK_EXT.push(
  ['[data-mko-new]', (x, e, { W }) => W(() => cjModal('Pesanan dibayar pembeli', `${cjDate()}${cjVend('sellerId', 'Penjual *')}${field('Pembeli *', '<input class="input" name="buyer">')}${cjNum('Nilai barang *', 'goods')}${cjNum('Ongkir', 'ship', 0)}${cjNum('Biaya layanan (termasuk PPN)', 'fee', mkoCfg().svcFee)}${cjBank('Rekening escrow')}`,
    f => [mkoOrderOps({ sellerId: f.sellerId.value, buyer: f.buyer.value.trim(), goods: f.goods.value, ship: f.ship.value, fee: f.fee.value }, { date: f.date.value, bank: f.bank.value }), 'Pesanan marketplace', 'Pembayaran pesanan dicatat di escrow', f.date.value]))],
  ['[data-mko-ship]', (x, e, { W }) => W(() => { const o = byId('mkOrders', x.dataset.mkoShip); cjModal(`Kirim ${o.number}`, `${cjDate()}${field('Nomor resi *', '<input class="input" name="awb">', 'span2')}`, f => [mkoShipOps(o, { date: f.date.value, awb: f.awb.value.trim() }), 'Pesanan marketplace', 'Pesanan dikirim']); })],
  ['[data-mko-ref]', (x, e, { W }) => W(() => { const o = byId('mkOrders', x.dataset.mkoRef); cjModal(`Refund ${o.number}`, `${cjDate()}${cjNum(`Jumlah refund (maks. ${money(mkoHeld(o))})`, 'amount', mkoHeld(o))}${field('Alasan komplain', '<input class="input" name="reason">')}${cjBank('Rekening escrow')}`,
    f => [mkoRefundOps(o, { date: f.date.value, amount: f.amount.value, reason: f.reason.value.trim(), bank: f.bank.value }), 'Refund marketplace', 'Refund dicatat', f.date.value]); })],
  ['[data-mko-set]', (x, e, { W }) => W(() => { const o = byId('mkOrders', x.dataset.mkoSet), c = mkoSettleCalc(o); cjModal(`Pesanan diterima — ${o.number}`, `${cjDate()}<p class="small span3">Dana ditahan ${money(c.held)} − komisi ${money(c.comm)} − PPN komisi ${money(c.ppn)} − PPh 22 ${money(c.pph22)} = saldo penjual <b>${money(c.net)}</b>.</p>`,
    f => [mkoSettleOps(o, { date: f.date.value }), 'Penyelesaian marketplace', 'Dana diteruskan ke saldo penjual', f.date.value]); })],
  ['[data-mko-wd]', (x, e, { W }) => W(() => { const S = [...new Set(DB.mkOrders.map(o => o.sellerId))].filter(v => mkoSellerBal(v) > 0);
    cjModal('Penarikan saldo penjual', `${cjDate()}${field('Penjual', `<select class="input" name="sellerId">${S.map(v => `<option value="${v}">${esc(partyName('vendors', v))} — ${money(mkoSellerBal(v))}</option>`).join('')}</select>`, 'span2')}${cjNum('Jumlah (kosong = seluruh saldo)', 'amount')}${cjBank()}`,
      f => [mkoPayoutOps(f.sellerId.value, { date: f.date.value, amount: f.amount.value, bank: f.bank.value }), 'Penarikan saldo', 'Saldo penjual ditransfer', f.date.value]); })],
  ['[data-mko-cfg]', (x, e, { A }) => A(() => { const c = mkoCfg(); cjModal('Pengaturan marketplace', `${cjNum('Komisi (% nilai barang)', 'comm', c.commPct)}${cjNum('Biaya layanan pembeli (termasuk PPN)', 'svc', c.svcFee)}${cjNum('Biaya tarik saldo (termasuk PPN)', 'wd', c.wdFee)}${cjNum('PPN (%)', 'ppn', c.ppn)}${cjNum('PPh 22 (% omzet)', 'p22', c.pph22Pct)}${cjNum('Selesai otomatis (hari setelah kirim)', 'auto', c.autoDays)}
      <div class="span3 small"><b>Penjual dengan surat pernyataan omzet ≤ Rp 500 juta (tidak dipungut PPh 22):</b><br>${DB.vendors.filter(v => v.active !== false).map(v => `<label style="margin-right:12px"><input type="checkbox" name="ex_${v.id}" ${(c.exempt || []).includes(v.id) ? 'checked' : ''}> ${esc(v.name)}</label>`).join('')}</div>`,
    f => { saveCompany({ ...DB.company, mkop: { commPct: num(f.comm.value), svcFee: num(f.svc.value), wdFee: num(f.wd.value), ppn: num(f.ppn.value), pph22Pct: num(f.p22.value), autoDays: num(f.auto.value), exempt: DB.vendors.filter(v => f['ex_' + v.id]?.checked).map(v => v.id) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
  ['[data-prp-new]', (x, e, { W }) => W(() => cjModal('Listing baru', `${cjDate()}${field('Pemilik (prinsipal) *', `<select class="input" name="ownerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih' })}</select>`)}${field('Jenis *', '<select class="input" name="kind"><option value="sale">Dijual</option><option value="rent">Disewakan</option></select>')}${field('Properti *', '<input class="input" name="title" placeholder="Rumah 2 lantai, Jl. ...">', 'span3')}${cjNum('Harga / nilai sewa *', 'price')}${cjNum('Komisi (%) — kosong = standar', 'pct')}${cjVend('agentId', 'Agen', '— tanpa agen —')}${field('Eksklusif', '<label><input type="checkbox" name="excl"> Eksklusif 3 bulan</label>')}`,
    f => [prpListingOps({ ownerId: f.ownerId.value, kind: f.kind.value, title: f.title.value.trim(), price: f.price.value, commPct: f.pct.value, agentId: f.agentId.value, exclusive: f.excl.checked }, { date: f.date.value }), 'Listing properti', 'Listing ditambahkan']))],
  ['[data-prp-close]', (x, e, { W }) => W(() => { const l = byId('prpListings', x.dataset.prpClose); cjModal(`Closing — ${l.title}`, `${cjDate()}${cjNum('Harga transaksi *', 'price', l.price)}${field('Pembeli / penyewa', '<input class="input" name="buyer">')}${cjVend('cobrokeId', 'Kantor co-broke', '— tanpa —')}${cjNum('Bagian co-broke (%)', 'cbPct', prpCfg().cobrokePct)}${cjNum('PPN (%)', 'tax', DB.company.taxRate)}`,
    f => [prpCloseOps(l, { date: f.date.value, price: f.price.value, buyer: f.buyer.value.trim(), cobrokeId: f.cobrokeId.value, cobrokePct: f.cbPct.value, taxRate: num(f.tax.value) }), 'Closing properti', 'Closing dicatat — faktur komisi dibuat', f.date.value]); })],
  ['[data-prp-pay]', (x, e, { W }) => W(() => { const A = [...new Set(DB.prpListings.map(l => l.agentId).filter(Boolean))].filter(a => prpDue(a).length);
    cjModal('Bayar komisi agen', `${cjDate()}${field('Agen', `<select class="input" name="agentId">${A.map(a => `<option value="${a}">${esc(partyName('vendors', a))} — ${money(sum(prpDue(a), l => l.deal.agentFee))}</option>`).join('')}</select>`, 'span2')}${cjBank()}`,
      f => [prpAgentPayOps(f.agentId.value, { date: f.date.value, bank: f.bank.value }), 'Komisi agen', 'Komisi agen dibayar', f.date.value]); })],
  ['[data-prp-cfg]', (x, e, { A }) => A(() => { const c = prpCfg(); cjModal('Pengaturan agen properti', `${cjNum('Komisi jual standar (%)', 'sale', c.salePct)}${cjNum('Komisi sewa standar (%)', 'rent', c.rentPct)}${cjNum('Bagian agen (% bagian kantor)', 'agent', c.agentPct)}${cjNum('Bagian co-broke (%)', 'cb', c.cobrokePct)}`,
    f => { saveCompany({ ...DB.company, propagent: { salePct: num(f.sale.value), rentPct: num(f.rent.value), agentPct: num(f.agent.value), cobrokePct: num(f.cb.value) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
);
