/* =========================================================
   Batch CR — Tempat pelelangan ikan (TPI) & rumah potong hewan (RPH)
   1. TPI: lelang per lot (nelayan, jenis ikan, berat) dengan beberapa penawaran — pemenang penawar tertinggi;
      bakul ditagih harga lelang + retribusi pembeli; hasil lelang menjadi utang ke nelayan setelah dipotong
      retribusi penjual dan simpanan/dana paceklik; pembayaran nelayan; penarikan dana paceklik; rekap per jenis ikan
   2. RPH: jasa potong per ekor per jenis hewan + retribusi pemeriksaan ante/post-mortem, hewan afkir tetap
      dikenai jasa, berat hidup & karkas (rendemen), penjualan hasil sampingan milik RPH; program kurban: kelompok
      (sapi 7 peserta / kambing 1), titipan dana peserta, pembelian hewan dari titipan, penyelesaian dengan biaya
      potong per peserta dan pengembalian sisa titipan
   ========================================================= */
Object.assign(IND_MODS, {
  tpi: ['Tempat pelelangan ikan (TPI)', 'Lelang per lot dengan penawaran, retribusi penjual & pembeli, utang hasil lelang ke nelayan, dana paceklik, rekap per jenis ikan.', '#/fish-auction'],
  rph: ['Rumah potong hewan (RPH)', 'Jasa potong & pemeriksaan per ekor, rendemen karkas, hasil sampingan, program kurban dengan titipan dana peserta.', '#/abattoir'],
});
Object.assign(IND_ACCTS, {
  tpi: [['2-2177', 'Utang Hasil Lelang Nelayan', 'ocl', 'tpi_pay'], ['2-2178', 'Dana Paceklik/Simpanan Nelayan', 'ocl', 'tpi_save'], ['4-4089', 'Pendapatan Retribusi Lelang Ikan', 'income', 'tpi_fee']],
  rph: [['2-2179', 'Titipan Dana Kurban', 'ocl', 'rph_kurban'], ['4-4090', 'Pendapatan Jasa Potong & Pemeriksaan', 'income', 'rph_rev'], ['4-4091', 'Penjualan Hasil Sampingan RPH', 'income', 'rph_byprod']],
});
const tpiA = k => sysAcct(k)?.id || '';
const tpiJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });

/* ---------- TPI ---------- */
const TPI_DEF = { sellerPct: 3, buyerPct: 2, savePct: 1 };
const tpiCfg = () => ({ ...TPI_DEF, ...(DB.company.fishAuction || {}) });
function tpiLotOps({ date, vendorId, species, kg, bids }, alloc = numberAllocator(), cfg = tpiCfg()) {
  const w = round2(num(kg)); if (!vendorId || !species || !(w > 0)) throw new Error('Isi nelayan, jenis ikan, dan berat');
  const B = (bids || []).map(b => ({ customerId: b.customerId, price: round2(num(b.price)) })).filter(b => b.customerId && b.price > 0); if (!B.length) throw new Error('Isi minimal satu penawaran');
  const win = B.reduce((a, b) => b.price > a.price ? b : a), gross = round2(w * win.price), bl = Math.round(gross * num(cfg.buyerPct) / 100), sl = Math.round(gross * num(cfg.sellerPct) / 100), sv = Math.round(gross * num(cfg.savePct) / 100);
  const lot = { id: uid(), number: `LOT-${String(DB.tpiLots.length + 1).padStart(5, '0')}`, date, vendorId, species: String(species).trim(), kg: w, bids: B, customerId: win.customerId, price: win.price, gross, buyerLevy: bl, sellerLevy: sl, saving: sv, net: round2(gross - sl - sv), paid: false };
  const lines = [{ itemId: '', desc: `${lot.number} ${lot.species} ${_nf.format(w)} kg @ ${money(win.price)}`, qty: 1, rate: gross, taxable: false, incAcct: tpiA('tpi_pay') }]; if (bl) lines.push({ itemId: '', desc: `Retribusi pembeli ${_nf.format(cfg.buyerPct)}%`, qty: 1, rate: bl, taxable: false, incAcct: tpiA('tpi_fee') });
  const inv = ind3Inv(win.customerId, date, lines, { taxRate: 0, tpiLotId: lot.id }, alloc); lot.invoiceId = inv.id;
  const j = tpiJ(date, `Potongan lelang ${lot.number} — ${partyName('vendors', vendorId)}`, [{ acct: tpiA('tpi_pay'), debit: sl + sv }, { acct: tpiA('tpi_fee'), credit: sl }, { acct: tpiA('tpi_save'), credit: sv }], { tpiLotId: lot.id }, alloc);
  const ops = [{ coll: 'invoices', data: inv }]; if (sl + sv) { lot.journalId = j.id; ops.push({ coll: 'journals', data: j }); }
  return [...ops, { coll: 'tpiLots', data: lot }];
}
const tpiOwed = vendorId => round2(sum(DB.tpiLots.filter(l => l.vendorId === vendorId && !l.paid), l => l.net));
const tpiSaved = vendorId => round2(sum(DB.tpiLots.filter(l => l.vendorId === vendorId), l => l.saving) - sum(DB.tpiPays.filter(p => p.vendorId === vendorId && p.kind === 'save'), p => p.amount));
function tpiPayOps(vendorId, { date, bank }, alloc = numberAllocator()) {
  const L = DB.tpiLots.filter(l => l.vendorId === vendorId && !l.paid); if (!L.length) throw new Error('Tidak ada hasil lelang terutang'); if (!bank) throw new Error('Pilih akun kas');
  const a = round2(sum(L, l => l.net)), p = { id: uid(), kind: 'pay', vendorId, date, amount: a, lots: L.map(l => l.id) };
  const j = tpiJ(date, `Pembayaran hasil lelang — ${partyName('vendors', vendorId)} (${L.length} lot)`, [{ acct: tpiA('tpi_pay'), debit: a }, { acct: bank, credit: a }], { tpiPayId: p.id }, alloc);
  p.journalId = j.id; return [{ coll: 'journals', data: j }, ...L.map(l => ({ coll: 'tpiLots', data: { ...l, paid: true, payId: p.id } })), { coll: 'tpiPays', data: p }];
}
function tpiSaveOutOps(vendorId, { date, amount, bank }, alloc = numberAllocator()) {
  const bal = tpiSaved(vendorId), a = round2(num(amount)); if (!(a > 0)) throw new Error('Isi jumlah'); if (a > bal + 0.004) throw new Error(`Dana paceklik ${partyName('vendors', vendorId)} hanya ${money(bal)}`); if (!bank) throw new Error('Pilih akun kas');
  const p = { id: uid(), kind: 'save', vendorId, date, amount: a };
  const j = tpiJ(date, `Penarikan dana paceklik — ${partyName('vendors', vendorId)}`, [{ acct: tpiA('tpi_save'), debit: a }, { acct: bank, credit: a }], { tpiPayId: p.id }, alloc);
  p.journalId = j.id; return [{ coll: 'journals', data: j }, { coll: 'tpiPays', data: p }];
}
function tpiStats(month = todayISO().slice(0, 7)) {
  const L = DB.tpiLots.filter(l => l.date.slice(0, 7) === month), sp = {};
  for (const l of L) { const r = sp[l.species] ||= { species: l.species, lots: 0, kg: 0, value: 0 }; r.lots++; r.kg = round2(r.kg + l.kg); r.value = round2(r.value + l.gross); }
  return { lots: L.length, kg: round2(sum(L, l => l.kg)), value: round2(sum(L, l => l.gross)), levy: round2(sum(L, l => l.buyerLevy + l.sellerLevy)), owed: round2(sum(DB.tpiLots.filter(l => !l.paid), l => l.net)), saving: acctBalance(tpiA('tpi_save')), species: Object.values(sp).map(r => ({ ...r, avg: r.kg ? round2(r.value / r.kg) : 0 })).sort((a, b) => b.value - a.value) };
}

/* ---------- RPH ---------- */
const RPH_SP = { sapi: 'Sapi/kerbau', kambing: 'Kambing/domba', babi: 'Babi', unggas: 'Unggas' };
const RPH_DEF = { rate: { sapi: 150000, kambing: 40000, babi: 100000, unggas: 2000 }, inspect: { sapi: 25000, kambing: 10000, babi: 20000, unggas: 0 }, kurbanFee: { sapi: 150000, kambing: 50000 } };
const rphCfg = () => { const c = DB.company.abattoir || {}; return { rate: { ...RPH_DEF.rate, ...(c.rate || {}) }, inspect: { ...RPH_DEF.inspect, ...(c.inspect || {}) }, kurbanFee: { ...RPH_DEF.kurbanFee, ...(c.kurbanFee || {}) } }; };
function rphJobOps({ date, customerId, lines }, alloc = numberAllocator(), cfg = rphCfg()) {
  if (!customerId) throw new Error('Pilih pemilik hewan');
  const L = (lines || []).map(l => ({ species: l.species, heads: Math.round(num(l.heads)), condemned: Math.round(num(l.condemned)), liveKg: round2(num(l.liveKg)), carcassKg: round2(num(l.carcassKg)) })).filter(l => l.heads > 0); if (!L.length) throw new Error('Isi jumlah hewan');
  const il = [];
  for (const l of L) {
    if (!RPH_SP[l.species]) throw new Error('Jenis hewan tidak dikenal'); if (l.condemned < 0 || l.condemned > l.heads) throw new Error(`Hewan afkir ${RPH_SP[l.species]} 0–${l.heads}`); if (l.carcassKg > l.liveKg && l.liveKg > 0) throw new Error('Berat karkas melebihi berat hidup');
    l.yield = l.liveKg > 0 ? round2(l.carcassKg / l.liveKg * 100) : null;
    il.push({ itemId: '', desc: `Jasa potong ${RPH_SP[l.species]}`, qty: l.heads, rate: num(cfg.rate[l.species]), taxable: false, incAcct: tpiA('rph_rev') });
    if (num(cfg.inspect[l.species])) il.push({ itemId: '', desc: `Retribusi pemeriksaan ante/post-mortem ${RPH_SP[l.species]}${l.condemned ? ` (${l.condemned} afkir)` : ''}`, qty: l.heads, rate: num(cfg.inspect[l.species]), taxable: false, incAcct: tpiA('rph_rev') });
  }
  const inv = ind3Inv(customerId, date, il.filter(x => x.rate > 0), { taxRate: 0 }, alloc), job = { id: uid(), date, customerId, lines: L, invoiceId: inv.id };
  inv.rphJobId = job.id;
  return [{ coll: 'invoices', data: inv }, { coll: 'rphJobs', data: job }];
}
function rphByprodOps({ date, customerId, desc, qty, price }, alloc = numberAllocator()) {
  const q = round2(num(qty)), p = round2(num(price)); if (!customerId || !desc || !(q > 0) || !(p > 0)) throw new Error('Isi pembeli, hasil sampingan, jumlah, dan harga');
  return [{ coll: 'invoices', data: ind3Inv(customerId, date, [{ itemId: '', desc, qty: q, rate: p, taxable: false, incAcct: tpiA('rph_byprod') }], { taxRate: 0, rphByprod: true }, alloc) }];
}
const RPH_SLOTS = { sapi: 7, kambing: 1 };
function rphKurbanOps({ date, type, est }) {
  if (!RPH_SLOTS[type]) throw new Error('Pilih jenis hewan kurban');
  return [{ coll: 'rphKurban', data: { id: uid(), number: `KRB-${String(DB.rphKurban.length + 1).padStart(3, '0')}`, date, type, est: round2(num(est)), members: [], status: 'open', price: 0 } }];
}
function rphJoinOps(g, { date, name, amount, bank }, alloc = numberAllocator()) {
  if (g.status !== 'open') throw new Error('Kelompok sudah ditutup'); if (g.members.length >= RPH_SLOTS[g.type]) throw new Error(`Kelompok ${g.number} sudah penuh (${RPH_SLOTS[g.type]} peserta)`);
  const a = round2(num(amount)); if (!name || !(a > 0)) throw new Error('Isi nama peserta dan titipan'); if (!bank) throw new Error('Pilih akun kas');
  const m = { id: uid(), name, date, paid: a };
  const j = tpiJ(date, `Titipan kurban ${g.number} — ${name}`, [{ acct: bank, debit: a }, { acct: tpiA('rph_kurban'), credit: a }], { rphKurbanId: g.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'rphKurban', data: { ...g, members: [...g.members, m] } }];
}
function rphBuyOps(g, { date, vendorId, price }, alloc = numberAllocator()) {
  if (g.price) throw new Error('Hewan kelompok ini sudah dibeli'); const p = round2(num(price)); if (!vendorId || !(p > 0)) throw new Error('Isi pemasok dan harga hewan');
  if (g.members.length < RPH_SLOTS[g.type]) throw new Error(`Peserta baru ${g.members.length} dari ${RPH_SLOTS[g.type]}`);
  const paid = round2(sum(g.members, m => m.paid)); if (p > paid + 0.004) throw new Error(`Harga hewan melebihi total titipan ${money(paid)}`);
  const bill = { id: uid(), number: alloc('bill'), date, dueDate: date, vendorId, refNo: '', taxRate: 0, currency: HOME_CUR, fxRate: 1, memo: `Hewan kurban ${g.number}`, created: new Date().toISOString(), rphKurbanId: g.id, lines: [{ itemId: '', acct: tpiA('rph_kurban'), desc: `${g.type === 'sapi' ? 'Sapi' : 'Kambing'} kurban ${g.number} (dibeli dari titipan peserta)`, qty: 1, rate: p, taxable: false }] };
  return [{ coll: 'bills', data: bill }, { coll: 'rphKurban', data: { ...g, price: p, vendorId, billId: bill.id } }];
}
/* Penyelesaian: biaya potong per peserta menjadi pendapatan, sisa titipan dikembalikan */
function rphSettleOps(g, { date, bank }, alloc = numberAllocator(), cfg = rphCfg()) {
  if (g.status !== 'open') throw new Error('Kelompok sudah diselesaikan'); if (!g.price) throw new Error('Hewan belum dibeli'); if (!bank) throw new Error('Pilih akun kas');
  const n = g.members.length, share = Math.round(g.price / n), fee = num(cfg.kurbanFee[g.type]), M = g.members.map((m, i) => { const sh = i === n - 1 ? round2(g.price - share * (n - 1)) : share; return { ...m, share: sh, fee, refund: round2(m.paid - sh - fee) }; });
  const short = M.filter(m => m.refund < 0); if (short.length) throw new Error(`Titipan kurang: ${short.map(m => `${m.name} ${money(-m.refund)}`).join(', ')}`);
  const tf = round2(fee * n), rf = round2(sum(M, m => m.refund));
  const j = tpiJ(date, `Penyelesaian kurban ${g.number} — ${n} peserta`, [{ acct: tpiA('rph_kurban'), debit: round2(tf + rf) }, { acct: tpiA('rph_rev'), credit: tf }, { acct: bank, credit: rf }], { rphKurbanId: g.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'rphKurban', data: { ...g, members: M, status: 'done', settled: date, fee: tf, refund: rf } }];
}
function rphStats(month = todayISO().slice(0, 7)) {
  const J = DB.rphJobs.filter(j => j.date.slice(0, 7) === month), L = J.flatMap(j => j.lines), sp = {};
  for (const l of L) { const r = sp[l.species] ||= { species: l.species, heads: 0, condemned: 0, liveKg: 0, carcassKg: 0 }; r.heads += l.heads; r.condemned += l.condemned; r.liveKg = round2(r.liveKg + l.liveKg); r.carcassKg = round2(r.carcassKg + l.carcassKg); }
  return { heads: sum(L, l => l.heads), condemned: sum(L, l => l.condemned), rev: round2(sum(DB.invoices.filter(i => i.rphJobId && i.date.slice(0, 7) === month), i => salesTotals(i).total)), byprod: round2(sum(DB.invoices.filter(i => i.rphByprod && i.date.slice(0, 7) === month), i => salesTotals(i).total)), kurban: acctBalance(tpiA('rph_kurban')), groups: DB.rphKurban.filter(g => g.status === 'open').length,
    species: Object.values(sp).map(r => ({ ...r, yield: r.liveKg ? round2(r.carcassKg / r.liveKg * 100) : null })) };
}

/* ---------- Halaman ---------- */
function pageFishAuction() {
  const head = pageHead('Tempat Pelelangan Ikan', '', 'Lelang per lot dengan penawaran bakul, retribusi penjual dan pembeli, utang hasil lelang ke nelayan, dana paceklik, dan rekap per jenis ikan.') + indTabs('#/fish-auction');
  if (!indOn('tpi')) return head + indGate('tpi');
  const w = can('write'), c = tpiCfg(), mo = todayISO().slice(0, 7), K = tpiStats(mo), L = DB.tpiLots.slice().sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number)).slice(0, 30);
  const V = [...new Set(DB.tpiLots.map(l => l.vendorId))].map(v => ({ v, owed: tpiOwed(v), saved: tpiSaved(v), kg: round2(sum(DB.tpiLots.filter(l => l.vendorId === v), l => l.kg)) }));
  return head + `<div class="filters">${w ? `<button class="btn primary" data-tpi-lot>${icon('plus', 16)} Lot lelang</button>${K.owed > 0 ? '<button class="btn" data-tpi-pay>Bayar nelayan</button>' : ''}${K.saving > 0 ? '<button class="btn" data-tpi-save>Tarik dana paceklik</button>' : ''}` : ''}${can('admin') ? `<button class="btn" data-tpi-cfg>${icon('gear', 16)} Retribusi</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Lelang ${periodName(mo)}</span><b>${money(K.value)}</b><small>${K.lots} lot · ${_nf.format(K.kg)} kg</small></div><div class="kpi"><span>Retribusi</span><b>${money(K.levy)}</b></div><div class="kpi"><span>Utang ke nelayan</span><b>${money(K.owed)}</b></div><div class="kpi"><span>Dana paceklik</span><b>${money(K.saving)}</b></div></div>` +
    (K.species.length ? '<h3>Per jenis ikan</h3>' + dataTable([{ h: 'Jenis', f: r => esc(r.species) }, { h: 'Lot', cls: 'num', f: r => r.lots }, { h: 'Berat', cls: 'num', f: r => _nf.format(r.kg) + ' kg' }, { h: 'Nilai', cls: 'num', f: r => money(r.value) }, { h: 'Harga rata-rata', cls: 'num', f: r => money(r.avg) + '/kg' }], K.species) : '') +
    '<h3>Lot lelang</h3>' + dataTable([{ h: 'Lot', f: l => `<b>${esc(l.number)}</b> ${fmtDate(l.date)}<div class="muted small">${esc(l.species)} · ${_nf.format(l.kg)} kg · ${l.bids.length} penawaran</div>` }, { h: 'Nelayan', f: l => esc(partyName('vendors', l.vendorId)) }, { h: 'Pemenang', f: l => `${esc(partyName('customers', l.customerId))}<div class="muted small">${money(l.price)}/kg</div>` }, { h: 'Nilai', cls: 'num', f: l => money(l.gross) }, { h: 'Bersih nelayan', cls: 'num', f: l => `${money(l.net)}<div class="muted small">${l.paid ? 'dibayar' : 'belum dibayar'}</div>` }], L, { empty: 'Belum ada lelang.' }) +
    (V.length ? '<h3>Nelayan</h3>' + dataTable([{ h: 'Nelayan', f: x => esc(partyName('vendors', x.v)) }, { h: 'Total ikan', cls: 'num', f: x => _nf.format(x.kg) + ' kg' }, { h: 'Belum dibayar', cls: 'num', f: x => money(x.owed) }, { h: 'Dana paceklik', cls: 'num', f: x => money(x.saved) }], V) : '') +
    `<p class="muted small">Pemenang lot adalah penawar tertinggi. Bakul ditagih harga lelang + retribusi pembeli ${_nf.format(c.buyerPct)}%; nelayan menerima harga lelang dikurangi retribusi penjual ${_nf.format(c.sellerPct)}% dan dana paceklik ${_nf.format(c.savePct)}%. Hasil lelang dicatat sebagai utang ke nelayan sampai dibayar.</p>`;
}
function pageAbattoir() {
  const head = pageHead('Rumah Potong Hewan', '', 'Jasa potong dan retribusi pemeriksaan per ekor, rendemen karkas, hasil sampingan, serta program kurban dengan titipan dana peserta.') + indTabs('#/abattoir');
  if (!indOn('rph')) return head + indGate('rph');
  const w = can('write'), c = rphCfg(), mo = todayISO().slice(0, 7), K = rphStats(mo), G = DB.rphKurban.slice().sort((a, b) => b.number.localeCompare(a.number));
  return head + `<div class="filters">${w ? `<button class="btn primary" data-rph-job>${icon('plus', 16)} Pemotongan</button><button class="btn" data-rph-by>Jual hasil sampingan</button><button class="btn" data-rph-krb>Kelompok kurban</button>` : ''}${can('admin') ? `<button class="btn" data-rph-cfg>${icon('gear', 16)} Tarif</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Dipotong ${periodName(mo)}</span><b>${_nf.format(K.heads)} ekor</b><small>${K.condemned} afkir</small></div><div class="kpi"><span>Pendapatan jasa</span><b>${money(K.rev)}</b><small>hasil sampingan ${money(K.byprod)}</small></div><div class="kpi"><span>Titipan kurban</span><b>${money(K.kurban)}</b><small>${K.groups} kelompok berjalan</small></div></div>` +
    (K.species.length ? dataTable([{ h: 'Jenis', f: r => RPH_SP[r.species] }, { h: 'Ekor', cls: 'num', f: r => r.heads }, { h: 'Afkir', cls: 'num', f: r => r.condemned }, { h: 'Berat hidup', cls: 'num', f: r => _nf.format(r.liveKg) + ' kg' }, { h: 'Karkas', cls: 'num', f: r => _nf.format(r.carcassKg) + ' kg' }, { h: 'Rendemen', cls: 'num', f: r => r.yield != null ? _nf.format(r.yield) + '%' : '—' }], K.species) : '') +
    '<h3>Kurban</h3>' + dataTable([{ h: 'Kelompok', f: g => `<b>${esc(g.number)}</b> ${g.type === 'sapi' ? 'Sapi' : 'Kambing'}<div class="muted small">${g.members.length}/${RPH_SLOTS[g.type]} peserta</div>` }, { h: 'Peserta', f: g => g.members.map(m => `${esc(m.name)} ${money(m.paid)}`).join('<br>') }, { h: 'Harga hewan', cls: 'num', f: g => g.price ? money(g.price) : g.est ? `<span class="muted">±${money(g.est)}</span>` : '—' },
      { h: 'Status', f: g => g.status === 'done' ? `<span class="pill st-paid">Selesai</span><div class="muted small">kembali ${money(g.refund)}</div>` : '<span class="pill st-draft">Berjalan</span>' },
      { h: '', cls: 'right', f: g => !w || g.status !== 'open' ? '' : g.members.length < RPH_SLOTS[g.type] ? `<button class="btn sm" data-rph-join="${g.id}">Tambah peserta</button>` : !g.price ? `<button class="btn sm" data-rph-buy="${g.id}">Beli hewan</button>` : `<button class="btn sm primary" data-rph-set="${g.id}">Selesaikan</button>` }], G, { empty: 'Belum ada kelompok kurban.' }) +
    `<p class="muted small">Tarif jasa potong per ekor: ${Object.entries(RPH_SP).map(([k, l]) => `${l} ${money(c.rate[k])}${c.inspect[k] ? ` + pemeriksaan ${money(c.inspect[k])}` : ''}`).join('; ')}. Hewan afkir tetap dikenai jasa dan retribusi. Kurban: titipan peserta dicatat sebagai utang, hewan dibeli dari titipan, saat penyelesaian biaya potong ${money(c.kurbanFee.sapi)} (sapi) / ${money(c.kurbanFee.kambing)} (kambing) per peserta menjadi pendapatan dan sisa titipan dikembalikan.</p>`;
}

const tpiBanks = () => DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
const tpiModal = (title, body, run) => { const m = openModal({ title, body: `<form data-tpif class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-tpif]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const tpiDate = () => field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`);
const tpiBank = () => field('Akun kas / bank', `<select class="input" name="bank">${options(tpiBanks(), tpiBanks()[0]?.id, { label: acctLabel })}</select>`);
const tpiNum = (label, name, val = '') => field(label, `<input class="input num" type="number" step="any" name="${name}" value="${val}">`);
const tpiCustSel = (name, label) => field(label, `<select class="input" name="${name}">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih' })}</select>`);
const tpiVendSel = (label, list) => field(label, `<select class="input" name="vendorId">${list ? list.map(v => `<option value="${v[0]}">${esc(v[1])}</option>`).join('') : options(DB.vendors.filter(v => v.active !== false), '', { blank: 'Pilih' })}</select>`, list ? 'span2' : '');
CLICK_EXT.push(
  ['[data-tpi-lot]', (x, e, { W }) => W(() => tpiModal('Lot lelang', `${tpiDate()}${tpiVendSel('Nelayan *')}${field('Jenis ikan *', '<input class="input" name="species">')}${tpiNum('Berat (kg) *', 'kg')}<div class="span2"></div>${[0, 1, 2].map(i => `${tpiCustSel('c' + i, `Bakul ${i + 1}`)}${tpiNum(`Penawaran ${i + 1} (Rp/kg)`, 'p' + i)}<div></div>`).join('')}`,
    f => [tpiLotOps({ date: f.date.value, vendorId: f.vendorId.value, species: f.species.value, kg: f.kg.value, bids: [0, 1, 2].map(i => ({ customerId: f['c' + i].value, price: f['p' + i].value })) }), 'Lelang ikan', 'Lot lelang dicatat', f.date.value]))],
  ['[data-tpi-pay]', (x, e, { W }) => W(() => tpiModal('Bayar nelayan', `${tpiDate()}${tpiVendSel('Nelayan', [...new Set(DB.tpiLots.filter(l => !l.paid).map(l => l.vendorId))].map(v => [v, `${partyName('vendors', v)} — ${money(tpiOwed(v))}`]))}${tpiBank()}`,
    f => [tpiPayOps(f.vendorId.value, { date: f.date.value, bank: f.bank.value }), 'Lelang ikan', 'Pembayaran nelayan dicatat', f.date.value]))],
  ['[data-tpi-save]', (x, e, { W }) => W(() => tpiModal('Tarik dana paceklik', `${tpiDate()}${tpiVendSel('Nelayan', [...new Set(DB.tpiLots.map(l => l.vendorId))].filter(v => tpiSaved(v) > 0).map(v => [v, `${partyName('vendors', v)} — ${money(tpiSaved(v))}`]))}${tpiNum('Jumlah *', 'amount')}${tpiBank()}`,
    f => [tpiSaveOutOps(f.vendorId.value, { date: f.date.value, amount: f.amount.value, bank: f.bank.value }), 'Dana paceklik', 'Penarikan dicatat', f.date.value]))],
  ['[data-tpi-cfg]', (x, e, { A }) => A(() => { const c = tpiCfg(); tpiModal('Retribusi lelang', `${tpiNum('Retribusi penjual (%)', 's', c.sellerPct)}${tpiNum('Retribusi pembeli (%)', 'b', c.buyerPct)}${tpiNum('Dana paceklik (%)', 'v', c.savePct)}`,
    f => { saveCompany({ ...DB.company, fishAuction: { sellerPct: num(f.s.value), buyerPct: num(f.b.value), savePct: num(f.v.value) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
  ['[data-rph-job]', (x, e, { W }) => W(() => tpiModal('Pemotongan hewan', `${tpiDate()}${tpiCustSel('customerId', 'Pemilik hewan *')}<div></div>${Object.entries(RPH_SP).map(([k, l]) => `${tpiNum(`${l} (ekor)`, 'h_' + k)}${tpiNum('Afkir', 'x_' + k)}${tpiNum('Berat hidup / karkas (kg)', 'l_' + k)}${tpiNum('', 'k_' + k)}`).join('')}`,
    f => [rphJobOps({ date: f.date.value, customerId: f.customerId.value, lines: Object.keys(RPH_SP).map(k => ({ species: k, heads: f['h_' + k].value, condemned: f['x_' + k].value, liveKg: f['l_' + k].value, carcassKg: f['k_' + k].value })) }), 'Pemotongan', 'Faktur jasa potong dibuat', f.date.value]))],
  ['[data-rph-by]', (x, e, { W }) => W(() => tpiModal('Jual hasil sampingan', `${tpiDate()}${tpiCustSel('customerId', 'Pembeli *')}${field('Hasil sampingan *', '<input class="input" name="desc" value="Darah & isi rumen">')}${tpiNum('Jumlah *', 'qty')}${tpiNum('Harga *', 'price')}`,
    f => [rphByprodOps({ date: f.date.value, customerId: f.customerId.value, desc: f.desc.value.trim(), qty: f.qty.value, price: f.price.value }), 'Hasil sampingan', 'Faktur hasil sampingan dibuat', f.date.value]))],
  ['[data-rph-krb]', (x, e, { W }) => W(() => tpiModal('Kelompok kurban', `${tpiDate()}${field('Hewan', '<select class="input" name="type"><option value="sapi">Sapi (7 peserta)</option><option value="kambing">Kambing (1 peserta)</option></select>')}${tpiNum('Perkiraan harga', 'est')}`,
    f => [rphKurbanOps({ date: f.date.value, type: f.type.value, est: f.est.value }), 'Kurban', 'Kelompok kurban dibuat']))],
  ['[data-rph-join]', (x, e, { W }) => W(() => { const g = byId('rphKurban', x.dataset.rphJoin), c = rphCfg(); tpiModal(`Peserta ${g.number}`, `${tpiDate()}${field('Nama peserta *', '<input class="input" name="name">')}${tpiNum('Titipan *', 'amount', g.est ? Math.ceil(g.est / RPH_SLOTS[g.type] + num(c.kurbanFee[g.type])) : '')}${tpiBank()}`,
    f => [rphJoinOps(g, { date: f.date.value, name: f.name.value.trim(), amount: f.amount.value, bank: f.bank.value }), 'Kurban', 'Titipan peserta dicatat', f.date.value]); })],
  ['[data-rph-buy]', (x, e, { W }) => W(() => { const g = byId('rphKurban', x.dataset.rphBuy); tpiModal(`Beli hewan ${g.number}`, `${tpiDate()}${tpiVendSel('Pemasok hewan *')}${tpiNum('Harga *', 'price', g.est || '')}`,
    f => [rphBuyOps(g, { date: f.date.value, vendorId: f.vendorId.value, price: f.price.value }), 'Kurban', 'Pembelian hewan dicatat', f.date.value]); })],
  ['[data-rph-set]', (x, e, { W }) => W(() => { const g = byId('rphKurban', x.dataset.rphSet); tpiModal(`Selesaikan ${g.number}`, `${tpiDate()}${tpiBank()}<p class="small span3">Harga hewan ${money(g.price)} dibagi ${g.members.length} peserta + biaya potong ${money(rphCfg().kurbanFee[g.type])} per peserta; sisa titipan dikembalikan.</p>`,
    f => [rphSettleOps(g, { date: f.date.value, bank: f.bank.value }), 'Kurban', 'Kurban diselesaikan', f.date.value]); })],
  ['[data-rph-cfg]', (x, e, { A }) => A(() => { const c = rphCfg(); tpiModal('Tarif RPH', `${Object.entries(RPH_SP).map(([k, l]) => `${tpiNum(`Jasa potong ${l}`, 'r_' + k, c.rate[k])}${tpiNum(`Pemeriksaan ${l}`, 'i_' + k, c.inspect[k])}<div></div>`).join('')}${tpiNum('Biaya kurban sapi/peserta', 'ks', c.kurbanFee.sapi)}${tpiNum('Biaya kurban kambing', 'kk', c.kurbanFee.kambing)}`,
    f => { saveCompany({ ...DB.company, abattoir: { rate: Object.fromEntries(Object.keys(RPH_SP).map(k => [k, num(f['r_' + k].value)])), inspect: Object.fromEntries(Object.keys(RPH_SP).map(k => [k, num(f['i_' + k].value)])), kurbanFee: { sapi: num(f.ks.value), kambing: num(f.kk.value) } } }).then(refresh); return [[], '', 'Disimpan']; }); })],
);
