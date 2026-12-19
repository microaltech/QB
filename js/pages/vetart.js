/* =========================================================
   Batch CW — Klinik hewan & pet hotel, galeri seni & balai lelang
   1. Klinik hewan: hewan per pemilik, rekam medis kunjungan (keluhan, diagnosa, tindakan), obat & vaksin dari
      persediaan rata-rata dengan HPP, jadwal vaksin berikutnya & pengingat, pet hotel dengan deposit yang
      dipotong saat check-out (kelebihan dikembalikan)
   2. Galeri/balai lelang: karya titipan (konsinyasi) dengan harga cadangan & komisi per penitip, penjualan galeri,
      lelang per lot (di bawah cadangan = tidak laku), buyer's premium, hasil penjualan sebagai utang ke penitip,
      pembayaran ke penitip hanya atas faktur pembeli yang lunas dengan PPh, pengembalian karya tidak laku
   ========================================================= */
Object.assign(IND_MODS, {
  vet: ['Klinik hewan & pet hotel', 'Rekam medis per hewan, obat & vaksin dari stok, pengingat vaksin, penitipan per malam dengan deposit.', '#/vet-clinic'],
  art: ['Galeri seni & balai lelang', 'Karya titipan dengan harga cadangan, penjualan galeri & lelang dengan buyer\'s premium, komisi, pembayaran ke seniman.', '#/art-gallery'],
});
Object.assign(IND_ACCTS, {
  vet: [['1-1265', 'Persediaan Obat & Vaksin Hewan', 'oca', 'vet_stock'], ['2-2187', 'Deposit Penitipan Hewan', 'ocl', 'vet_dep'], ['4-4110', 'Pendapatan Jasa Klinik Hewan', 'income', 'vet_rev'], ['4-4111', 'Penjualan Obat & Vaksin Hewan', 'income', 'vet_drug_rev'], ['4-4112', 'Pendapatan Pet Hotel', 'income', 'vet_hotel'], ['5-5083', 'HPP Obat & Vaksin Hewan', 'cogs', 'vet_cogs']],
  art: [['2-2188', 'Utang Hasil Penjualan ke Penitip Karya', 'ocl', 'art_pay'], ['4-4113', 'Pendapatan Komisi Penjualan Karya', 'income', 'art_comm'], ['4-4114', 'Pendapatan Buyer\'s Premium', 'income', 'art_bp']],
});
const vetA = k => sysAcct(k)?.id || '';
const vetJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });

/* ---------- Klinik hewan ---------- */
const VET_SP = { kucing: 'Kucing', anjing: 'Anjing', kelinci: 'Kelinci', burung: 'Burung', lain: 'Lainnya' };
const VET_DEF = { hotelRate: { kucing: 75000, anjing: 125000, kelinci: 60000, burung: 50000, lain: 75000 } };
const vetCfg = () => { const c = DB.company.vet || {}; return { ...VET_DEF, ...c, hotelRate: { ...VET_DEF.hotelRate, ...(c.hotelRate || {}) } }; };
function vetPetOps({ customerId, name, species, breed, born }) {
  if (!customerId || !name) throw new Error('Isi pemilik dan nama hewan'); if (!VET_SP[species]) throw new Error('Pilih jenis hewan');
  return [{ coll: 'vetPets', data: { id: uid(), number: `HWN-${String(DB.vetPets.length + 1).padStart(4, '0')}`, customerId, name, species, breed: breed || '', born: born || '', vaccines: [] } }];
}
function vetDrugOps({ name, unit, price, vaccine, interval }) {
  if (!name || !(num(price) > 0)) throw new Error('Isi nama obat/vaksin dan harga jual'); if (DB.vetDrugs.some(d => d.name.toLowerCase() === name.toLowerCase())) throw new Error(`${name} sudah terdaftar`);
  const iv = Math.round(num(interval)); if (vaccine && !(iv > 0)) throw new Error('Isi interval vaksin (hari)');
  return [{ coll: 'vetDrugs', data: { id: uid(), name, unit: unit || 'dosis', price: round2(num(price)), vaccine: !!vaccine, interval: vaccine ? iv : 0, qty: 0, cost: 0 } }];
}
function vetBuyOps(d, { date, vendorId, qty, amount }, alloc = numberAllocator()) {
  const q = round2(num(qty)), a = round2(num(amount)); if (!vendorId || !(q > 0) || !(a > 0)) throw new Error('Isi pemasok, jumlah, dan nilai');
  return [{ coll: 'bills', data: { id: uid(), number: alloc('bill'), date, dueDate: addDays(date, 30), vendorId, refNo: '', taxRate: 0, currency: HOME_CUR, fxRate: 1, memo: `Pembelian ${d.name}`, created: new Date().toISOString(), lines: [{ itemId: '', acct: vetA('vet_stock'), desc: `${d.name} ${_nf.format(q)} ${d.unit}`, qty: 1, rate: a, taxable: false }] } }, { coll: 'vetDrugs', data: { ...d, qty: round2(d.qty + q), cost: round2(d.cost + a) } }];
}
function vetVisitOps(p, { date, complaint, diagnosis, services, items }, alloc = numberAllocator()) {
  const S = (services || []).filter(s => s.desc && num(s.amount) > 0), I = (items || []).map(i => ({ d: byId('vetDrugs', i.drugId), qty: round2(num(i.qty)) })).filter(i => i.d && i.qty > 0);
  if (!complaint) throw new Error('Isi keluhan/anamnesis'); if (!S.length && !I.length) throw new Error('Isi minimal satu tindakan atau obat');
  const need = {}; for (const i of I) need[i.d.id] = round2((need[i.d.id] || 0) + i.qty);
  for (const [id, q] of Object.entries(need)) { const d = byId('vetDrugs', id); if (q > d.qty + 0.004) throw new Error(`Stok ${d.name} hanya ${_nf.format(d.qty)} ${d.unit}`); }
  const L = [...S.map(s => ({ itemId: '', desc: `${s.desc} — ${p.name}`, qty: 1, rate: round2(num(s.amount)), taxable: false, incAcct: vetA('vet_rev') })), ...I.map(i => ({ itemId: '', desc: `${i.d.name} (${p.name})`, qty: i.qty, rate: i.d.price, taxable: false, incAcct: vetA('vet_drug_rev') }))];
  const v = { id: uid(), number: `RM-${String(DB.vetVisits.length + 1).padStart(5, '0')}`, date, petId: p.id, complaint, diagnosis: diagnosis || '', services: S.map(s => ({ desc: s.desc, amount: round2(num(s.amount)) })), items: I.map(i => ({ drugId: i.d.id, name: i.d.name, qty: i.qty })) };
  const inv = ind3Inv(p.customerId, date, L, { taxRate: 0, vetVisitId: v.id }, alloc); v.invoiceId = inv.id;
  const ops = [{ coll: 'invoices', data: inv }]; let cogs = 0, vac = p.vaccines.slice();
  for (const [id, q] of Object.entries(need)) { const d = byId('vetDrugs', id), c = q >= d.qty - 0.004 ? d.cost : round2(d.cost / d.qty * q); cogs = round2(cogs + c); ops.push({ coll: 'vetDrugs', data: { ...d, qty: round2(d.qty - q), cost: round2(d.cost - c) } }); if (d.vaccine) vac.push({ drugId: d.id, name: d.name, date, next: addDays(date, d.interval) }); }
  if (cogs > 0) ops.push({ coll: 'journals', data: vetJ(date, `HPP obat & vaksin ${v.number} — ${p.name}`, [{ acct: vetA('vet_cogs'), debit: cogs }, { acct: vetA('vet_stock'), credit: cogs }], { invoiceId: inv.id }, alloc) });
  return [...ops, { coll: 'vetVisits', data: { ...v, cogs } }, { coll: 'vetPets', data: { ...p, vaccines: vac } }];
}
/* Pengingat: vaksin terakhir per hewan & jenis yang jatuh tempo dalam N hari */
function vetDue(asOf = todayISO(), days = 14) {
  const out = [];
  for (const p of DB.vetPets) { const last = {}; for (const x of p.vaccines) if (!last[x.drugId] || x.date >= last[x.drugId].date) last[x.drugId] = x; for (const x of Object.values(last)) if (x.next <= addDays(asOf, days)) out.push({ pet: p, ...x, overdue: x.next < asOf }); }
  return out.sort((a, b) => a.next.localeCompare(b.next));
}
function vetStayInOps(p, { date, deposit, bank }, alloc = numberAllocator(), cfg = vetCfg()) {
  if (DB.vetStays.some(s => s.petId === p.id && !s.out)) throw new Error(`${p.name} masih dititipkan`); const dp = round2(num(deposit)); if (dp < 0) throw new Error('Deposit tidak valid'); if (dp > 0 && !bank) throw new Error('Pilih akun kas');
  const s = { id: uid(), petId: p.id, customerId: p.customerId, in: date, rate: num(cfg.hotelRate[p.species]), deposit: dp };
  return [...(dp > 0 ? [{ coll: 'journals', data: vetJ(date, `Deposit penitipan ${p.name}`, [{ acct: bank, debit: dp }, { acct: vetA('vet_dep'), credit: dp, partyId: p.customerId }], { vetStayId: s.id }, alloc) }] : []), { coll: 'vetStays', data: s }];
}
function vetStayOutOps(s, { date, bank }, alloc = numberAllocator()) {
  if (s.out) throw new Error('Sudah check-out'); if (date < s.in) throw new Error('Tanggal keluar sebelum tanggal masuk');
  const p = byId('vetPets', s.petId), n = Math.max(1, Math.round((new Date(date) - new Date(s.in)) / 864e5)), total = round2(n * s.rate), use = Math.min(s.deposit, total), back = round2(s.deposit - use);
  if (back > 0 && !bank) throw new Error('Pilih akun kas untuk pengembalian deposit');
  const inv = ind3Inv(s.customerId, date, [{ itemId: '', desc: `Pet hotel ${p.name} ${n} malam (${fmtDate(s.in)}–${fmtDate(date)})`, qty: n, rate: s.rate, taxable: false, incAcct: vetA('vet_hotel') }], { taxRate: 0, vetStayId: s.id }, alloc), ops = [{ coll: 'invoices', data: inv }];
  if (use > 0) ops.push({ coll: 'payments', data: { id: uid(), number: alloc('payment'), date, customerId: s.customerId, amount: use, method: 'Deposit', currency: HOME_CUR, fxRate: 1, depositAcct: vetA('vet_dep'), applied: [{ docId: inv.id, amount: use }] } });
  if (back > 0) ops.push({ coll: 'journals', data: vetJ(date, `Pengembalian sisa deposit ${p.name}`, [{ acct: vetA('vet_dep'), debit: back, partyId: s.customerId }, { acct: bank, credit: back }], { vetStayId: s.id }, alloc) });
  return [...ops, { coll: 'vetStays', data: { ...s, out: date, nights: n, total, used: use, refunded: back, invoiceId: inv.id } }];
}
function vetStats(month = todayISO().slice(0, 7)) {
  const V = DB.vetVisits.filter(v => v.date.slice(0, 7) === month), inv = id => byId('invoices', id);
  return { pets: DB.vetPets.length, visits: V.length, visitRev: round2(sum(V, v => salesTotals(inv(v.invoiceId) || { lines: [] }).total)), staying: DB.vetStays.filter(s => !s.out).length, dep: acctBalance(vetA('vet_dep')), stock: acctBalance(vetA('vet_stock')), due: vetDue(todayISO()).length };
}

/* ---------- Galeri & lelang ---------- */
const ART_WHT = { pph21: 'PPh 21 bukan pegawai', pph23: 'PPh 23 (badan) 2%', none: 'Tanpa potongan' };
const artWht = (kind, g) => kind === 'pph21' ? pasal17(Math.round(g * 0.5)) : kind === 'pph23' ? Math.round(g * 2 / 100) : 0;
const ART_DEF = { commPct: 30, auctionComm: 15, bpPct: 20 };
const artCfg = () => ({ ...ART_DEF, ...(DB.company.art || {}) });
function artWorkOps({ date, vendorId, title, artist, medium, year, reserve, commPct, wht }, cfg = artCfg()) {
  const r = round2(num(reserve)); if (!vendorId || !title || !(r > 0)) throw new Error('Isi penitip, judul karya, dan harga cadangan');
  const c = commPct === '' || commPct == null ? num(cfg.commPct) : num(commPct); if (c < 0 || c >= 100) throw new Error('Komisi 0–99%');
  return [{ coll: 'artWorks', data: { id: uid(), number: `KRY-${String(DB.artWorks.length + 1).padStart(4, '0')}`, received: date, vendorId, title, artist: artist || partyName('vendors', vendorId), medium: medium || '', year: year || '', reserve: r, commPct: c, wht: ART_WHT[wht] ? wht : 'pph21', status: 'consigned', passes: 0 } }];
}
/* Penjualan: harga ke utang penitip, lalu komisi dipindah ke pendapatan; buyer's premium hanya untuk lelang */
function artSaleCore(w, { date, customerId, price, channel, commPct, bpPct, saleId }, alloc) {
  const p = round2(num(price)), bp = channel === 'lelang' ? Math.round(p * num(bpPct) / 100) : 0, comm = Math.round(p * commPct / 100);
  const L = [{ itemId: '', desc: `${w.title} — ${w.artist}${w.year ? ` (${w.year})` : ''}${channel === 'lelang' ? ' · harga palu' : ''}`, qty: 1, rate: p, taxable: false, incAcct: vetA('art_pay') }];
  if (bp > 0) L.push({ itemId: '', desc: `Buyer's premium ${_nf.format(num(bpPct))}%`, qty: 1, rate: bp, taxable: false, incAcct: vetA('art_bp') });
  const inv = ind3Inv(customerId, date, L, { taxRate: 0, artWorkId: w.id }, alloc);
  return [{ coll: 'invoices', data: inv }, { coll: 'journals', data: vetJ(date, `Komisi ${_nf.format(commPct)}% — ${w.title}`, [{ acct: vetA('art_pay'), debit: comm }, { acct: vetA('art_comm'), credit: comm }], { artWorkId: w.id }, alloc) },
    { coll: 'artWorks', data: { ...w, status: 'sold', soldOn: date, channel, customerId, price: p, bp, comm, net: round2(p - comm), invoiceId: inv.id, saleId: saleId || '' } }];
}
function artSellOps(w, { date, customerId, price }, alloc = numberAllocator()) {
  if (w.status !== 'consigned') throw new Error(`${w.title} tidak tersedia`); if (!customerId) throw new Error('Pilih pembeli');
  if (!(round2(num(price)) >= w.reserve)) throw new Error(`Harga di bawah harga cadangan ${money(w.reserve)}`);
  return artSaleCore(w, { date, customerId, price, channel: 'galeri', commPct: w.commPct }, alloc);
}
function artAuctionOps({ date, title, lots }, alloc = numberAllocator(), cfg = artCfg()) {
  if (!title) throw new Error('Isi nama lelang'); const Ls = (lots || []).filter(l => l.workId); if (!Ls.length) throw new Error('Pilih minimal satu lot');
  const a = { id: uid(), number: `LLG-${String(DB.artAuctions.length + 1).padStart(3, '0')}`, date, title, bpPct: num(cfg.bpPct), comm: num(cfg.auctionComm), lots: [] }, ops = [];
  for (const l of Ls) {
    const w = byId('artWorks', l.workId); if (!w || w.status !== 'consigned') throw new Error(`${w?.title || 'Karya'} tidak tersedia`); const h = round2(num(l.hammer));
    if (h > 0 && !l.customerId) throw new Error(`Pilih pemenang lot ${w.title}`);
    if (h >= w.reserve) { ops.push(...artSaleCore(w, { date, customerId: l.customerId, price: h, channel: 'lelang', commPct: a.comm, bpPct: a.bpPct, saleId: a.id }, alloc)); a.lots.push({ workId: w.id, hammer: h, sold: true }); }
    else { ops.push({ coll: 'artWorks', data: { ...w, passes: w.passes + 1 } }); a.lots.push({ workId: w.id, hammer: h, sold: false }); }
  }
  return [...ops, { coll: 'artAuctions', data: a }];
}
/* Hanya karya yang faktur pembelinya lunas */
const artPayable = v => DB.artWorks.filter(w => w.vendorId === v && w.status === 'sold' && !w.settled && invoiceBalance(byId('invoices', w.invoiceId)) <= 0.004);
function artPayOps(vendorId, { date, bank }, alloc = numberAllocator()) {
  const W = artPayable(vendorId); if (!W.length) throw new Error('Belum ada hasil penjualan yang dapat dibayarkan (faktur pembeli belum lunas)'); if (!bank) throw new Error('Pilih akun kas');
  const g = round2(sum(W, w => w.net)), w0 = W[0].wht, t = artWht(w0, g), L = [{ acct: vetA('art_pay'), debit: g }, { acct: bank, credit: round2(g - t) }];
  if (t) L.push({ acct: sysAcct(w0 === 'pph23' ? 'pph23' : 'pph21')?.id, credit: t });
  return [{ coll: 'journals', data: vetJ(date, `Pembayaran hasil penjualan karya — ${partyName('vendors', vendorId)} (${W.length} karya)`, L, {}, alloc) }, ...W.map(w => ({ coll: 'artWorks', data: { ...w, settled: date } }))];
}
function artReturnOps(w, { date }) { if (w.status !== 'consigned') throw new Error(`${w.title} tidak dapat dikembalikan`); return [{ coll: 'artWorks', data: { ...w, status: 'returned', returned: date } }]; }
function artStats(month = todayISO().slice(0, 7)) {
  const W = DB.artWorks, S = W.filter(w => w.status === 'sold' && w.soldOn.slice(0, 7) === month), lots = DB.artAuctions.flatMap(a => a.lots);
  return { consigned: W.filter(w => w.status === 'consigned').length, reserve: round2(sum(W.filter(w => w.status === 'consigned'), w => w.reserve)), sold: S.length, gross: round2(sum(S, w => w.price)), comm: round2(sum(S, w => w.comm + w.bp)), owed: acctBalance(vetA('art_pay')), sellThrough: lots.length ? round2(lots.filter(l => l.sold).length / lots.length * 100) : 0 };
}

/* ---------- Halaman ---------- */
function pageVetClinic() {
  const head = pageHead('Klinik Hewan & Pet Hotel', '', 'Rekam medis per hewan, obat dan vaksin dari persediaan, pengingat vaksin berikutnya, serta penitipan per malam dengan deposit.') + indTabs('#/vet-clinic');
  if (!indOn('vet')) return head + indGate('vet');
  const w = can('write'), c = vetCfg(), K = vetStats(), P = DB.vetPets.slice().sort((a, b) => a.number.localeCompare(b.number)), D = DB.vetDrugs, Due = vetDue(), St = DB.vetStays.filter(s => !s.out), V = DB.vetVisits.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 15);
  return head + `<div class="filters">${w ? `<button class="btn primary" data-vet-pet>${icon('plus', 16)} Hewan</button><button class="btn" data-vet-drug>Obat/vaksin</button>` : ''}${can('admin') ? `<button class="btn" data-vet-cfg>${icon('gear', 16)} Tarif pet hotel</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Hewan terdaftar</span><b>${K.pets}</b><small>${K.visits} kunjungan bulan ini · ${money(K.visitRev)}</small></div><div class="kpi"><span>Dititipkan</span><b>${K.staying}</b><small>deposit ${money(K.dep)}</small></div><div class="kpi"><span>Vaksin jatuh tempo ≤ 14 hari</span><b>${K.due}</b></div><div class="kpi"><span>Persediaan obat</span><b>${money(K.stock)}</b></div></div>` +
    (Due.length ? '<h3>Pengingat vaksin</h3>' + dataTable([{ h: 'Hewan', f: x => `${esc(x.pet.name)}<div class="muted small">${esc(partyName('customers', x.pet.customerId))}</div>` }, { h: 'Vaksin', f: x => esc(x.name) }, { h: 'Terakhir', f: x => fmtDate(x.date) }, { h: 'Berikutnya', f: x => `<span class="pill ${x.overdue ? 'st-overdue' : 'st-draft'}">${fmtDate(x.next)}</span>` }], Due) : '') +
    dataTable([{ h: 'Hewan', f: p => `<b>${esc(p.number)}</b> ${esc(p.name)}<div class="muted small">${VET_SP[p.species]}${p.breed ? ' · ' + esc(p.breed) : ''}</div>` }, { h: 'Pemilik', f: p => esc(partyName('customers', p.customerId)) }, { h: 'Kunjungan', cls: 'num', f: p => DB.vetVisits.filter(v => v.petId === p.id).length },
      { h: '', cls: 'right', f: p => { const s = St.find(x => x.petId === p.id); return !w ? '' : `<button class="btn sm" data-vet-visit="${p.id}">Periksa</button>${s ? `<button class="btn sm primary" data-vet-out="${s.id}">Check-out</button>` : `<button class="btn sm" data-vet-in="${p.id}">Titip</button>`}`; } }], P, { empty: 'Belum ada hewan.' }) +
    (D.length ? '<h3>Obat & vaksin</h3>' + dataTable([{ h: 'Nama', f: d => `${esc(d.name)}${d.vaccine ? `<div class="muted small">vaksin · ulang ${d.interval} hari</div>` : ''}` }, { h: 'Stok', cls: 'num', f: d => `${_nf.format(d.qty)} ${esc(d.unit)}` }, { h: 'Biaya rata-rata', cls: 'num', f: d => money(d.qty ? d.cost / d.qty : 0) }, { h: 'Harga jual', cls: 'num', f: d => money(d.price) }, { h: '', cls: 'right', f: d => w ? `<button class="btn sm" data-vet-buy="${d.id}">Beli</button>` : '' }], D) : '') +
    (V.length ? '<h3>Rekam medis</h3>' + dataTable([{ h: 'No.', f: v => `<b>${esc(v.number)}</b> ${fmtDate(v.date)}` }, { h: 'Hewan', f: v => esc(byId('vetPets', v.petId)?.name || '') }, { h: 'Keluhan / diagnosa', f: v => `${esc(v.complaint)}${v.diagnosis ? `<div class="muted small">${esc(v.diagnosis)}</div>` : ''}` }, { h: 'Tindakan & obat', f: v => esc([...v.services.map(s => s.desc), ...v.items.map(i => `${i.name} ×${_nf.format(i.qty)}`)].join(', ')) }], V) : '') +
    `<p class="muted small">Tarif pet hotel per malam: ${Object.entries(c.hotelRate).map(([k, r]) => `${VET_SP[k]} ${money(r)}`).join(' · ')}. Deposit penitipan dicatat sebagai kewajiban ke pemilik, dipotong saat check-out, dan sisanya dikembalikan.</p>`;
}
function pageArtGallery() {
  const head = pageHead('Galeri Seni & Balai Lelang', '', 'Karya titipan dengan harga cadangan, penjualan galeri, lelang dengan buyer\'s premium, komisi, dan pembayaran hasil penjualan ke seniman atau penitip.') + indTabs('#/art-gallery');
  if (!indOn('art')) return head + indGate('art');
  const w = can('write'), c = artCfg(), mo = todayISO().slice(0, 7), K = artStats(mo), W = DB.artWorks.slice().sort((a, b) => b.number.localeCompare(a.number)), ST = { consigned: ['Titipan', 'st-draft'], sold: ['Terjual', 'st-paid'], returned: ['Dikembalikan', 'st-void'] };
  const PV = [...new Set(DB.artWorks.filter(x => x.status === 'sold' && !x.settled).map(x => x.vendorId))].map(v => ({ v, ready: artPayable(v), all: DB.artWorks.filter(x => x.vendorId === v && x.status === 'sold' && !x.settled) }));
  return head + `<div class="filters">${w ? `<button class="btn primary" data-art-work>${icon('plus', 16)} Karya titipan</button>${K.consigned ? '<button class="btn" data-art-auction>Lelang</button>' : ''}` : ''}${can('admin') ? `<button class="btn" data-art-cfg>${icon('gear', 16)} Komisi & premium</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Karya titipan</span><b>${K.consigned}</b><small>cadangan ${money(K.reserve)}</small></div><div class="kpi"><span>Terjual ${periodName(mo)}</span><b>${K.sold}</b><small>${money(K.gross)} · pendapatan ${money(K.comm)}</small></div><div class="kpi"><span>Utang ke penitip</span><b>${money(K.owed)}</b></div><div class="kpi"><span>Sell-through lelang</span><b>${_nf.format(K.sellThrough)}%</b></div></div>` +
    dataTable([{ h: 'Karya', f: x => `<b>${esc(x.number)}</b> ${esc(x.title)}<div class="muted small">${esc([x.artist !== partyName('vendors', x.vendorId) ? x.artist : '', x.medium, x.year].filter(Boolean).join(' · '))}</div>` }, { h: 'Penitip', f: x => `${esc(partyName('vendors', x.vendorId))}<div class="muted small">komisi galeri ${_nf.format(x.commPct)}%</div>` }, { h: 'Cadangan', cls: 'num', f: x => `${money(x.reserve)}${x.passes ? `<div class="muted small">tidak laku ${x.passes}×</div>` : ''}` },
      { h: 'Status', f: x => `<span class="pill ${ST[x.status][1]}">${ST[x.status][0]}</span>${x.status === 'sold' ? `<div class="muted small">${x.channel} ${money(x.price)} · neto ${money(x.net)}${x.settled ? ' · dibayar' : ''}</div>` : ''}` },
      { h: '', cls: 'right', f: x => w && x.status === 'consigned' ? `<button class="btn sm" data-art-sell="${x.id}">Jual</button><button class="btn sm" data-art-return="${x.id}">Kembalikan</button>` : '' }], W, { empty: 'Belum ada karya.' }) +
    (PV.length ? '<h3>Hasil penjualan ke penitip</h3>' + dataTable([{ h: 'Penitip', f: x => esc(partyName('vendors', x.v)) }, { h: 'Belum dibayar', cls: 'num', f: x => `${money(sum(x.all, y => y.net))}<div class="muted small">${x.all.length} karya</div>` }, { h: 'Siap dibayar', cls: 'num', f: x => money(sum(x.ready, y => y.net)) }, { h: '', cls: 'right', f: x => w && x.ready.length ? `<button class="btn sm" data-art-pay="${x.v}">Bayar</button>` : '<span class="muted small">menunggu pembeli lunas</span>' }], PV) : '') +
    `<p class="muted small">Penjualan galeri tidak boleh di bawah harga cadangan; komisi sesuai perjanjian titipan. Lelang: lot di bawah cadangan tidak laku dan tetap dititipkan; komisi penjual ${_nf.format(c.auctionComm)}% dan buyer's premium ${_nf.format(c.bpPct)}% ditagih ke pemenang. Hasil penjualan dibayarkan ke penitip setelah faktur pembeli lunas, dipotong PPh sesuai status penitip.</p>`;
}

const vetModal = (title, body, run) => { const m = openModal({ title, body: `<form data-vetf class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-vetf]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const vetDate = (name = 'date') => field('Tanggal', `<input class="input" type="date" name="${name}" value="${todayISO()}">`);
const vetNum = (label, name, val = '') => field(label, `<input class="input num" type="number" step="any" name="${name}" value="${val}">`);
const vetBanks = () => DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
const vetBank = () => field('Akun kas / bank', `<select class="input" name="bank">${options(vetBanks(), vetBanks()[0]?.id, { label: acctLabel })}</select>`);
const vetCust = (label, name = 'customerId') => field(label, `<select class="input" name="${name}">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih' })}</select>`);
CLICK_EXT.push(
  ['[data-vet-pet]', (x, e, { W }) => W(() => vetModal('Hewan', `${vetCust('Pemilik *')}${field('Nama *', '<input class="input" name="name">')}${field('Jenis *', `<select class="input" name="species">${Object.entries(VET_SP).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${field('Ras', '<input class="input" name="breed">')}${field('Tanggal lahir', '<input class="input" type="date" name="born">')}`,
    f => [vetPetOps({ customerId: f.customerId.value, name: f.name.value.trim(), species: f.species.value, breed: f.breed.value.trim(), born: f.born.value }), 'Klinik hewan', 'Hewan didaftarkan']))],
  ['[data-vet-drug]', (x, e, { W }) => W(() => vetModal('Obat/vaksin', `${field('Nama *', '<input class="input" name="name">')}${field('Satuan', '<input class="input" name="unit" value="dosis">')}${vetNum('Harga jual *', 'price')}${field('Vaksin', '<select class="input" name="vaccine"><option value="">Tidak</option><option value="1">Ya</option></select>')}${vetNum('Interval ulang (hari)', 'interval', 365)}`,
    f => [vetDrugOps({ name: f.name.value.trim(), unit: f.unit.value.trim(), price: f.price.value, vaccine: !!f.vaccine.value, interval: f.interval.value }), 'Klinik hewan', 'Obat/vaksin ditambahkan']))],
  ['[data-vet-buy]', (x, e, { W }) => W(() => { const d = byId('vetDrugs', x.dataset.vetBuy); vetModal(`Beli ${d.name}`, `${vetDate()}${field('Pemasok *', `<select class="input" name="vendorId">${options(DB.vendors.filter(v => v.active !== false), '', { blank: 'Pilih' })}</select>`)}${vetNum(`Jumlah (${d.unit}) *`, 'qty')}${vetNum('Nilai *', 'amount')}`,
    f => [vetBuyOps(d, { date: f.date.value, vendorId: f.vendorId.value, qty: f.qty.value, amount: f.amount.value }), 'Klinik hewan', 'Pembelian dicatat', f.date.value]); })],
  ['[data-vet-visit]', (x, e, { W }) => W(() => { const p = byId('vetPets', x.dataset.vetVisit), D = DB.vetDrugs.filter(d => d.qty > 0); vetModal(`Pemeriksaan ${p.name}`, `${vetDate()}${field('Keluhan *', '<input class="input" name="complaint">', 'span2')}${field('Diagnosa', '<input class="input" name="diagnosis">', 'span3')}${field('Tindakan', '<input class="input" name="s1" placeholder="mis. Konsultasi">')}${vetNum('Biaya', 'a1')}${field('Tindakan 2', '<input class="input" name="s2">')}${vetNum('Biaya 2', 'a2')}${field('Obat/vaksin', `<select class="input" name="d1">${options(D, '', { blank: '—', label: d => `${d.name} (${_nf.format(d.qty)})` })}</select>`)}${vetNum('Jumlah', 'q1', 1)}`,
    f => [vetVisitOps(p, { date: f.date.value, complaint: f.complaint.value.trim(), diagnosis: f.diagnosis.value.trim(), services: [{ desc: f.s1.value.trim(), amount: f.a1.value }, { desc: f.s2.value.trim(), amount: f.a2.value }], items: f.d1.value ? [{ drugId: f.d1.value, qty: f.q1.value }] : [] }), 'Klinik hewan', 'Pemeriksaan dicatat', f.date.value]); })],
  ['[data-vet-in]', (x, e, { W }) => W(() => { const p = byId('vetPets', x.dataset.vetIn); vetModal(`Titip ${p.name}`, `${vetDate()}${vetNum(`Deposit (tarif ${money(vetCfg().hotelRate[p.species])}/malam)`, 'deposit', vetCfg().hotelRate[p.species] * 3)}${vetBank()}`, f => [vetStayInOps(p, { date: f.date.value, deposit: f.deposit.value, bank: f.bank.value }), 'Pet hotel', 'Check-in dicatat', f.date.value]); })],
  ['[data-vet-out]', (x, e, { W }) => W(() => { const s = byId('vetStays', x.dataset.vetOut); vetModal(`Check-out ${byId('vetPets', s.petId).name}`, `${vetDate()}${vetBank()}<p class="small span3">Masuk ${fmtDate(s.in)} · deposit ${money(s.deposit)} · ${money(s.rate)}/malam</p>`, f => [vetStayOutOps(s, { date: f.date.value, bank: f.bank.value }), 'Pet hotel', 'Check-out dicatat', f.date.value]); })],
  ['[data-vet-cfg]', (x, e, { A }) => A(() => { const c = vetCfg(); vetModal('Tarif pet hotel per malam', Object.entries(c.hotelRate).map(([k, r]) => vetNum(VET_SP[k], 'r_' + k, r)).join(''), f => { saveCompany({ ...DB.company, vet: { hotelRate: Object.fromEntries(Object.keys(c.hotelRate).map(k => [k, num(f['r_' + k].value)])) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
  ['[data-art-work]', (x, e, { W }) => W(() => vetModal('Karya titipan', `${vetDate()}${field('Penitip *', `<select class="input" name="vendorId">${options(DB.vendors.filter(v => v.active !== false), '', { blank: 'Pilih' })}</select>`)}${field('Judul *', '<input class="input" name="title">')}${field('Seniman', '<input class="input" name="artist">')}${field('Media', '<input class="input" name="medium" placeholder="mis. cat minyak di kanvas">')}${field('Tahun', '<input class="input" name="year">')}${vetNum('Harga cadangan *', 'reserve')}${vetNum('Komisi galeri (%)', 'comm', artCfg().commPct)}${field('Pemotongan', `<select class="input" name="wht">${Object.entries(ART_WHT).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}`,
    f => [artWorkOps({ date: f.date.value, vendorId: f.vendorId.value, title: f.title.value.trim(), artist: f.artist.value.trim(), medium: f.medium.value.trim(), year: f.year.value.trim(), reserve: f.reserve.value, commPct: f.comm.value, wht: f.wht.value }), 'Galeri', 'Karya dicatat']))],
  ['[data-art-sell]', (x, e, { W }) => W(() => { const a = byId('artWorks', x.dataset.artSell); vetModal(`Jual ${a.title}`, `${vetDate()}${vetCust('Pembeli *')}${vetNum('Harga *', 'price', a.reserve)}`, f => [artSellOps(a, { date: f.date.value, customerId: f.customerId.value, price: f.price.value }), 'Galeri', 'Faktur karya dibuat', f.date.value]); })],
  ['[data-art-return]', (x, e, { W }) => W(() => { const a = byId('artWorks', x.dataset.artReturn); vetModal(`Kembalikan ${a.title}`, vetDate(), f => [artReturnOps(a, { date: f.date.value }), 'Galeri', 'Karya dikembalikan']); })],
  ['[data-art-auction]', (x, e, { W }) => W(() => { const A = DB.artWorks.filter(a => a.status === 'consigned'); vetModal('Lelang', `${vetDate()}${field('Nama lelang *', '<input class="input" name="title">', 'span2')}<div class="span3"><table class="table"><tr><th>Lot</th><th>Cadangan</th><th>Harga palu</th><th>Pemenang</th></tr>${A.map(a => `<tr><td><label><input type="checkbox" name="l_${a.id}" checked> ${esc(a.title)}</label></td><td>${money(a.reserve)}</td><td><input class="input num" type="number" name="h_${a.id}"></td><td><select class="input" name="c_${a.id}">${options(DB.customers.filter(c => c.active !== false), '', { blank: '—' })}</select></td></tr>`).join('')}</table></div>`,
    f => [artAuctionOps({ date: f.date.value, title: f.title.value.trim(), lots: A.filter(a => f['l_' + a.id].checked).map(a => ({ workId: a.id, hammer: f['h_' + a.id].value, customerId: f['c_' + a.id].value })) }), 'Lelang', 'Hasil lelang dicatat', f.date.value]); })],
  ['[data-art-pay]', (x, e, { W }) => W(() => { const v = x.dataset.artPay, R = artPayable(v), g = sum(R, y => y.net), t = artWht(R[0]?.wht, g); vetModal(`Bayar ${partyName('vendors', v)}`, `${vetDate()}${vetBank()}<p class="small span3">${R.length} karya · neto ${money(g)} − PPh ${money(t)} = ${money(g - t)}</p>`, f => [artPayOps(v, { date: f.date.value, bank: f.bank.value }), 'Galeri', 'Pembayaran ke penitip dicatat', f.date.value]); })],
  ['[data-art-cfg]', (x, e, { A }) => A(() => { const c = artCfg(); vetModal('Komisi & premium', `${vetNum('Komisi galeri bawaan (%)', 'comm', c.commPct)}${vetNum('Komisi penjual lelang (%)', 'ac', c.auctionComm)}${vetNum("Buyer's premium (%)", 'bp', c.bpPct)}`, f => { saveCompany({ ...DB.company, art: { commPct: num(f.comm.value), auctionComm: num(f.ac.value), bpPct: num(f.bp.value) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
);
