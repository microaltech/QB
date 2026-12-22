/* =========================================================
   Batch CL — Pengelolaan limbah B3 & biro tiket perjalanan
   1. Limbah B3 (pengangkut/pengolah berizin): daftar kode limbah dengan kategori, tipping fee per kg, nomor & masa
      berlaku izin, batas lama simpan di TPS; manifes per pengangkutan dari penghasil (hanya kode dengan izin berlaku),
      faktur tipping fee + PPN, stok TPS per lot (FIFO) dengan peringatan lewat batas simpan, cadangan pemulihan
      fungsi lingkungan per kg diterima, pemusnahan/pengolahan lanjutan ke pihak ketiga (tagihan, FIFO lot),
      penggunaan cadangan, izin yang segera habis
   2. Biro tiket: deposit ke maskapai/KAI (top-up), penerbitan tiket dari deposit (NTA) dengan markup/biaya layanan
      sebagai pendapatan agen + PPN atas imbalan, reschedule (selisih tarif + biaya maskapai dari deposit, biaya agen),
      refund (deposit dikembalikan maskapai dikurangi penalti, biaya refund agen, utang refund ke pelanggan),
      rekonsiliasi saldo deposit per maskapai terhadap laporan maskapai dengan jurnal selisih
   ========================================================= */
Object.assign(IND_MODS, {
  limbah: ['Pengelolaan limbah B3', 'Kode limbah & izin, manifes per pengangkutan, tipping fee per kg, stok TPS & batas simpan, pemusnahan, cadangan pemulihan.', '#/waste-b3'],
  tiket: ['Biro tiket perjalanan', 'Deposit maskapai/KAI, penerbitan tiket dengan markup, reschedule, refund, rekonsiliasi deposit.', '#/ticketing'],
});
Object.assign(IND_ACCTS, {
  limbah: [['2-2157', 'Cadangan Pemulihan Fungsi Lingkungan', 'ltl', 'ws_res'], ['4-4071', 'Pendapatan Jasa Pengelolaan Limbah B3', 'income', 'ws_rev'], ['5-5055', 'Biaya Pemusnahan / Pengolahan Lanjutan Limbah', 'cogs', 'ws_disp'], ['6-6053', 'Beban Cadangan Pemulihan Lingkungan', 'expense', 'ws_res_exp']],
  tiket: [['1-1244', 'Deposit Maskapai / KAI', 'oca', 'tx_dep'], ['2-2158', 'Utang Refund Tiket Pelanggan', 'ocl', 'tx_refund_pay'], ['4-4072', 'Pendapatan Jasa Tiket (Markup & Biaya Layanan)', 'income', 'tx_rev'], ['6-6054', 'Selisih Rekonsiliasi Deposit Maskapai', 'expense', 'tx_diff']],
});
const clA = k => sysAcct(k)?.id || '';
const clJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });

/* ---------- Limbah B3 ---------- */
const WST_DEF = { reservePerKg: 50 };
const wstCfg = () => ({ ...WST_DEF, ...(DB.company.waste || {}) });
const WST_CAT = { 1: 'Kategori 1', 2: 'Kategori 2' };
function wstCodeOps(d) {
  if (!d.code || !d.name || !(num(d.fee) > 0)) throw new Error('Isi kode limbah, nama, dan tipping fee per kg');
  if (DB.wsCodes.some(c => c.code === d.code && c.id !== d.id)) throw new Error(`Kode ${d.code} sudah ada`);
  return [{ coll: 'wsCodes', data: { id: uid(), cat: 1, maxDays: 90, ...d, fee: num(d.fee), maxDays: Math.round(num(d.maxDays || 90)), cat: Math.round(num(d.cat || 1)) } }];
}
const wstCode = code => DB.wsCodes.find(c => c.code === code);
const wstPermitOk = (c, date) => !!c.permitNo && !!c.permitUntil && c.permitUntil >= date;
/* Lot TPS: satu lot per baris manifes, sisa = diterima − dimusnahkan (FIFO) */
const wstLots = code => DB.wsManifests.flatMap(m => m.lines.filter(l => l.code === code).map(l => ({ manifestId: m.id, number: m.number, date: m.date, kg: l.kg, left: round2(l.kg - num(l.out)) }))).filter(l => l.left > 0).sort((a, b) => a.date.localeCompare(b.date));
const wstStock = code => round2(sum(wstLots(code), l => l.left));
function wstManifestOps(d, { date, taxRate = num(DB.company.taxRate) }, alloc = numberAllocator(), cfg = wstCfg()) {
  const lines = (d.lines || []).filter(l => l.code && num(l.kg) > 0).map(l => ({ code: l.code, kg: round2(num(l.kg)), out: 0 }));
  if (!d.generatorId || !d.manifestNo || !lines.length) throw new Error('Isi penghasil limbah, nomor manifes, dan minimal satu kode limbah');
  if (DB.wsManifests.some(m => m.manifestNo === d.manifestNo)) throw new Error(`Manifes ${d.manifestNo} sudah dicatat`);
  for (const l of lines) { const c = wstCode(l.code); if (!c) throw new Error(`Kode ${l.code} tidak terdaftar`); if (!wstPermitOk(c, date)) throw new Error(`Izin pengelolaan ${l.code} ${c.permitUntil ? 'habis ' + fmtDate(c.permitUntil) : 'belum diisi'} — limbah tidak boleh diterima`); }
  const m = { id: uid(), number: `MNF-${date.slice(2, 7).replace('-', '')}-${String(DB.wsManifests.filter(x => x.date.slice(0, 7) === date.slice(0, 7)).length + 1).padStart(3, '0')}`, date, manifestNo: d.manifestNo, generatorId: d.generatorId, vehicle: d.vehicle || '', lines };
  const inv = ind3Inv(d.generatorId, date, lines.map(l => { const c = wstCode(l.code); return { itemId: '', desc: `${l.code} ${c.name} — manifes ${d.manifestNo}`, qty: l.kg, rate: c.fee, taxable: taxRate > 0, incAcct: clA('ws_rev') }; }), { taxRate, dueDate: addDays(date, 30), wsManifestId: m.id }, alloc);
  m.invoiceId = inv.id; const kg = sum(lines, l => l.kg), res = Math.round(kg * num(cfg.reservePerKg)), ops = [{ coll: 'invoices', data: inv }];
  if (res > 0) { const j = clJ(date, `Cadangan pemulihan ${m.number}: ${_nf.format(kg)} kg × ${money(cfg.reservePerKg)}`, [{ acct: clA('ws_res_exp'), debit: res }, { acct: clA('ws_res'), credit: res }], { wsManifestId: m.id }, alloc); m.reserveJournalId = j.id; m.reserve = res; ops.push({ coll: 'journals', data: j }); }
  return [...ops, { coll: 'wsManifests', data: m }];
}
function wstDisposeOps(d, { date }, alloc = numberAllocator()) {
  const kg = round2(num(d.kg)), rate = round2(num(d.rate)), c = wstCode(d.code); if (!c || !d.vendorId || !(kg > 0) || !(rate > 0)) throw new Error('Isi kode limbah, pemusnah/pengolah, berat, dan biaya per kg');
  const st = wstStock(d.code); if (kg > st) throw new Error(`Stok TPS ${d.code} hanya ${_nf.format(st)} kg`);
  let left = kg; const upd = {}, used = [];
  for (const l of wstLots(d.code)) { if (left <= 0) break; const q = Math.min(left, l.left); left = round2(left - q); used.push({ manifestId: l.manifestId, kg: q }); upd[l.manifestId] = round2((upd[l.manifestId] || 0) + q); }
  const x = { id: uid(), number: `DSP-${date.slice(2, 7).replace('-', '')}-${String(DB.wsDisposals.length + 1).padStart(3, '0')}`, date, code: d.code, kg, rate, vendorId: d.vendorId, method: d.method || '', lots: used };
  const bill = { id: uid(), number: alloc('bill'), date, dueDate: addDays(date, 30), vendorId: d.vendorId, refNo: '', taxRate: 0, currency: HOME_CUR, fxRate: 1, memo: `Pemusnahan ${d.code} ${x.number}`, created: new Date().toISOString(), wsDisposalId: x.id, lines: [{ itemId: '', acct: clA('ws_disp'), desc: `${d.method || 'Pemusnahan'} ${d.code} ${c.name} ${_nf.format(kg)} kg`, qty: kg, rate, taxable: false }] };
  x.billId = bill.id;
  const ops = [{ coll: 'bills', data: bill }, { coll: 'wsDisposals', data: x }];
  for (const [mid, q] of Object.entries(upd)) { const m = byId('wsManifests', mid); let r = q; ops.push({ coll: 'wsManifests', data: { ...m, lines: m.lines.map(l => { if (l.code !== d.code || r <= 0) return l; const take = Math.min(r, round2(l.kg - num(l.out))); r = round2(r - take); return { ...l, out: round2(num(l.out) + take) }; }) } }); }
  return ops;
}
function wstReserveUseOps({ date, amount, bank, memo = '' }, alloc = numberAllocator()) {
  const bal = acctBalance(clA('ws_res')), a = round2(num(amount)); if (!(a > 0) || a > bal) throw new Error(`Penggunaan cadangan 1–${money(bal)}`); if (!bank) throw new Error('Pilih akun kas');
  return [{ coll: 'journals', data: clJ(date, `Penggunaan cadangan pemulihan lingkungan${memo ? ' — ' + memo : ''}`, [{ acct: clA('ws_res'), debit: a }, { acct: bank, credit: a }], {}, alloc) }];
}
function wstStats(asOf = todayISO()) {
  const mo = asOf.slice(0, 7), M = DB.wsManifests.filter(m => m.date.slice(0, 7) === mo), Dm = DB.wsDisposals.filter(x => x.date.slice(0, 7) === mo);
  const overdue = DB.wsCodes.flatMap(c => wstLots(c.code).filter(l => daysBetween(l.date, asOf) > c.maxDays).map(l => ({ ...l, code: c.code, days: daysBetween(l.date, asOf), max: c.maxDays })));
  const inKg = sum(M.flatMap(m => m.lines), l => l.kg), rev = round2(sum(M, m => { const i = byId('invoices', m.invoiceId); return i ? salesTotals(i).total - salesTotals(i).tax : 0; }));
  return { manifests: M.length, inKg, rev, outKg: sum(Dm, x => x.kg), cost: round2(sum(Dm, x => x.kg * x.rate)), stock: round2(sum(DB.wsCodes, c => wstStock(c.code))), overdue, expiring: DB.wsCodes.filter(c => c.permitUntil && daysBetween(asOf, c.permitUntil) <= 60), reserve: acctBalance(clA('ws_res')) };
}

/* ---------- Biro tiket ---------- */
const TIX_DEF = { ppn: 11, refundFee: 50000 };
const tixCfg = () => ({ ...TIX_DEF, ...(DB.company.ticketing || {}) });
const TIX_ST = { issued: ['Terbit', 'sent'], rescheduled: ['Reschedule', 'partial'], refunded: ['Refund', 'void'] };
/* Saldo deposit per maskapai: top-up/refund/selisih (jurnal ber-partyId) − pemakaian tiket & reschedule */
const tixDepBal = v => { const id = clA('tx_dep'); return round2(sum(DB.journals.flatMap(j => j.lines.filter(l => l.acct === id && l.partyId === v)), l => num(l.debit) - num(l.credit)) - sum(DB.txTickets.filter(t => t.vendorId === v), t => t.nta + sum(t.changes || [], c => c.deposit))); };
function tixTopupOps(vendorId, { date, amount, bank }, alloc = numberAllocator()) {
  const a = round2(num(amount)); if (!vendorId || !(a > 0)) throw new Error('Isi maskapai/KAI dan jumlah top-up'); if (!bank) throw new Error('Pilih akun kas');
  return [{ coll: 'journals', data: clJ(date, `Top-up deposit ${partyName('vendors', vendorId)}`, [{ acct: clA('tx_dep'), debit: a, partyId: vendorId }, { acct: bank, credit: a }], { txTopup: vendorId }, alloc) }];
}
const tixInv = (customerId, date, depAmt, depDesc, fee, feeDesc, extra, alloc, cfg) => ind3Inv(customerId, date, [{ itemId: '', desc: depDesc, qty: 1, rate: depAmt, taxable: false, incAcct: clA('tx_dep') }, ...(fee > 0 ? [{ itemId: '', desc: feeDesc, qty: 1, rate: fee, taxable: num(cfg.ppn) > 0, incAcct: clA('tx_rev') }] : [])].filter(l => l.rate > 0), { taxRate: num(cfg.ppn), ...extra }, alloc);
function tixIssueOps(d, { date }, alloc = numberAllocator(), cfg = tixCfg()) {
  const nta = round2(num(d.nta)), sell = round2(num(d.sell)), pax = Math.max(1, Math.round(num(d.pax || 1)));
  if (!d.customerId || !d.vendorId || !d.pnr || !d.route || !(nta > 0)) throw new Error('Isi pelanggan, maskapai/KAI, kode booking, rute, dan NTA');
  if (sell < nta) throw new Error('Harga jual di bawah NTA');
  if (DB.txTickets.some(t => t.pnr === d.pnr && t.vendorId === d.vendorId && t.status !== 'refunded')) throw new Error(`Kode booking ${d.pnr} sudah diterbitkan`);
  const bal = tixDepBal(d.vendorId); if (nta > bal + 0.004) throw new Error(`Saldo deposit ${partyName('vendors', d.vendorId)} hanya ${money(bal)} — top-up terlebih dahulu`);
  const t = { id: uid(), number: `TKT-${date.slice(2, 7).replace('-', '')}-${String(DB.txTickets.filter(x => x.date.slice(0, 7) === date.slice(0, 7)).length + 1).padStart(4, '0')}`, date, status: 'issued', customerId: d.customerId, vendorId: d.vendorId, pnr: d.pnr, route: d.route, travelDate: d.travelDate || '', pax, nta, sell, markup: round2(sell - nta), changes: [] };
  const inv = tixInv(d.customerId, date, nta, `Tiket ${partyName('vendors', d.vendorId)} ${t.route} ${t.travelDate ? fmtDate(t.travelDate) : ''} — PNR ${t.pnr}, ${pax} penumpang`, t.markup, `Biaya layanan tiket ${t.pnr}`, { txTicketId: t.id }, alloc, cfg);
  t.invoiceId = inv.id; return [{ coll: 'invoices', data: inv }, { coll: 'txTickets', data: t }];
}
function tixReschedOps(t, { date, newDate = '', fareDiff = 0, airlineFee = 0, agentFee = 0 }, alloc = numberAllocator(), cfg = tixCfg()) {
  if (t.status === 'refunded') throw new Error('Tiket sudah direfund');
  const dep = round2(num(fareDiff) + num(airlineFee)), fee = round2(num(agentFee)); if (dep < 0 || fee < 0 || !(dep + fee > 0)) throw new Error('Isi selisih tarif/biaya perubahan');
  const bal = tixDepBal(t.vendorId); if (dep > bal + 0.004) throw new Error(`Saldo deposit hanya ${money(bal)}`);
  const inv = tixInv(t.customerId, date, dep, `Reschedule PNR ${t.pnr}${newDate ? ' ke ' + fmtDate(newDate) : ''}: selisih tarif ${money(num(fareDiff))} + biaya maskapai ${money(num(airlineFee))}`, fee, `Biaya layanan reschedule ${t.pnr}`, { txTicketId: t.id }, alloc, cfg);
  return [{ coll: 'invoices', data: inv }, { coll: 'txTickets', data: { ...t, status: 'rescheduled', travelDate: newDate || t.travelDate, changes: [...t.changes, { date, newDate, deposit: dep, fee, invoiceId: inv.id }] } }];
}
/* Refund: maskapai mengembalikan (tarif dari deposit − penalti) ke deposit; biaya layanan & biaya refund agen tidak dikembalikan */
function tixRefundOps(t, { date, penalty = 0, fee }, alloc = numberAllocator(), cfg = tixCfg()) {
  if (t.status === 'refunded') throw new Error('Tiket sudah direfund');
  const paidDep = round2(t.nta + sum(t.changes, c => c.deposit)), pen = round2(num(penalty)), f = round2(fee === '' || fee == null ? num(cfg.refundFee) : num(fee));
  if (pen < 0 || pen > paidDep) throw new Error(`Penalti maskapai 0–${money(paidDep)}`);
  const back = round2(paidDep - pen), fd = Math.round(f * 100 / (100 + num(cfg.ppn))), ft = round2(f - fd), cust = round2(back - f);
  if (cust < 0) throw new Error('Biaya refund melebihi dana yang dikembalikan maskapai');
  const j = clJ(date, `Refund PNR ${t.pnr} ${t.route}: maskapai mengembalikan ${money(back)} (penalti ${money(pen)}), biaya refund ${money(f)}`, [{ acct: clA('tx_dep'), debit: back, partyId: t.vendorId }, { acct: clA('tx_rev'), credit: fd }, { acct: sysAcct('tax')?.id, credit: ft }, { acct: clA('tx_refund_pay'), credit: cust, partyId: t.customerId }], { txTicketId: t.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'txTickets', data: { ...t, status: 'refunded', refund: { date, penalty: pen, back, fee: f, cust, journalId: j.id } } }];
}
const tixRefundOwed = c => { const id = clA('tx_refund_pay'); return round2(sum(DB.journals.flatMap(j => j.lines.filter(l => l.acct === id && l.partyId === c)), l => num(l.credit) - num(l.debit))); };
function tixRefundPayOps(customerId, { date, bank }, alloc = numberAllocator()) {
  const a = tixRefundOwed(customerId); if (!(a > 0)) throw new Error('Tidak ada refund terutang'); if (!bank) throw new Error('Pilih akun kas');
  return [{ coll: 'journals', data: clJ(date, `Pembayaran refund tiket — ${partyName('customers', customerId)}`, [{ acct: clA('tx_refund_pay'), debit: a, partyId: customerId }, { acct: bank, credit: a }], {}, alloc) }];
}
/* Rekonsiliasi: saldo menurut laporan maskapai vs buku; selisih dijurnal ke akun selisih */
function tixReconOps(vendorId, { date, stmt, memo = '' }, alloc = numberAllocator()) {
  if (stmt === '' || stmt == null) throw new Error('Isi saldo menurut laporan maskapai');
  const book = tixDepBal(vendorId), diff = round2(num(stmt) - book); if (!diff) throw new Error(`Saldo cocok (${money(book)}) — tidak ada selisih`);
  return [{ coll: 'journals', data: clJ(date, `Selisih rekonsiliasi deposit ${partyName('vendors', vendorId)}: laporan ${money(num(stmt))}, buku ${money(book)}${memo ? ' — ' + memo : ''}`, diff > 0 ? [{ acct: clA('tx_dep'), debit: diff, partyId: vendorId }, { acct: clA('tx_diff'), credit: diff }] : [{ acct: clA('tx_diff'), debit: -diff }, { acct: clA('tx_dep'), credit: -diff, partyId: vendorId }], { txRecon: { vendorId, stmt: num(stmt), book } }, alloc) }];
}
function tixStats(month = todayISO().slice(0, 7)) {
  const T = DB.txTickets.filter(t => t.date.slice(0, 7) === month), V = [...new Set([...DB.txTickets.map(t => t.vendorId), ...DB.journals.filter(j => j.txTopup).map(j => j.txTopup)])];
  return { tickets: T.length, pax: sum(T, t => t.pax), sales: round2(sum(T, t => t.sell)), markup: round2(sum(T, t => t.markup)), refunds: DB.txTickets.filter(t => t.refund?.date.slice(0, 7) === month).length, deposits: V.map(v => [v, tixDepBal(v)]), refundOwed: acctBalance(clA('tx_refund_pay')) };
}

/* ---------- Halaman ---------- */
function pageWasteB3() {
  const head = pageHead('Pengelolaan Limbah B3', '', 'Kode limbah & izin, manifes per pengangkutan dari penghasil, tipping fee per kg, stok TPS dan batas lama simpan, pemusnahan ke pihak ketiga, serta cadangan pemulihan fungsi lingkungan.') + indTabs('#/waste-b3');
  if (!indOn('limbah')) return head + indGate('limbah');
  const w = can('write'), K = wstStats(), c = wstCfg(), M = DB.wsManifests.slice().sort((a, b) => b.number.localeCompare(a.number)).slice(0, 30), today = todayISO();
  return head + `<div class="filters">${w ? `<button class="btn primary" data-wst-mnf>${icon('plus', 16)} Manifes masuk</button><button class="btn" data-wst-code>Kode limbah & izin</button>${K.stock > 0 ? '<button class="btn" data-wst-disp>Pemusnahan</button>' : ''}${K.reserve > 0 ? '<button class="btn" data-wst-res>Pakai cadangan</button>' : ''}` : ''}${can('admin') ? `<button class="btn" data-wst-cfg>${icon('gear', 16)} Pengaturan</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Diterima bulan ini</span><b>${_nf.format(K.inKg)} kg</b><small>${K.manifests} manifes · ${money(K.rev)}</small></div><div class="kpi"><span>Dimusnahkan</span><b>${_nf.format(K.outKg)} kg</b><small>biaya ${money(K.cost)}</small></div><div class="kpi ${K.overdue.length ? 'warn' : ''}"><span>Stok TPS</span><b>${_nf.format(K.stock)} kg</b><small class="${K.overdue.length ? 'neg' : ''}">${K.overdue.length} lot lewat batas simpan</small></div><div class="kpi ${K.expiring.length ? 'warn' : ''}"><span>Izin ≤ 60 hari</span><b>${K.expiring.length}</b><small>${K.expiring.map(x => esc(x.code)).join(', ')}</small></div><div class="kpi"><span>Cadangan pemulihan</span><b>${money(K.reserve)}</b></div></div>` +
    (K.overdue.length ? `<div class="alert warn small">Lewat batas simpan TPS: ${K.overdue.map(l => `${esc(l.code)} ${esc(l.number)} ${_nf.format(l.left)} kg (${l.days}/${l.max} hari)`).join('; ')}</div>` : '') +
    `<h3>Kode limbah</h3>` + dataTable([{ h: 'Kode', f: x => `<b>${esc(x.code)}</b> ${esc(x.name)}<div class="muted small">${WST_CAT[x.cat] || ''} · simpan maks. ${x.maxDays} hari</div>` }, { h: 'Tipping fee', cls: 'num', f: x => money(x.fee) + '/kg' }, { h: 'Izin', f: x => x.permitNo ? `${esc(x.permitNo)}<div class="small ${wstPermitOk(x, today) ? 'muted' : 'neg'}">s.d. ${fmtDate(x.permitUntil)}</div>` : '<span class="neg">belum ada</span>' }, { h: 'Stok TPS', cls: 'num', f: x => _nf.format(wstStock(x.code)) + ' kg' }], DB.wsCodes, { empty: 'Belum ada kode limbah.' }) +
    `<h3>Manifes</h3>` + dataTable([{ h: 'Manifes', f: m => `<b>${esc(m.number)}</b> ${esc(m.manifestNo)}<div class="muted small">${fmtDate(m.date)}${m.vehicle ? ' · ' + esc(m.vehicle) : ''}</div>` }, { h: 'Penghasil', f: m => esc(partyName('customers', m.generatorId)) }, { h: 'Limbah', f: m => m.lines.map(l => `${esc(l.code)} ${_nf.format(l.kg)} kg${l.out ? ` <span class="muted small">(musnah ${_nf.format(l.out)})</span>` : ''}`).join('<br>') }, { h: 'Faktur', cls: 'num', f: m => { const i = byId('invoices', m.invoiceId); return i ? money(salesTotals(i).total) : ''; } }], M, { empty: 'Belum ada manifes.' }) +
    `<p class="muted small">Limbah hanya diterima untuk kode dengan izin yang masih berlaku. Stok TPS dicatat per lot manifes dan dikeluarkan FIFO saat pemusnahan. Cadangan pemulihan ${money(c.reservePerKg)} per kg diterima dibentuk saat manifes dicatat. Limbah titipan bukan persediaan; biaya pemusnahan diakui saat ditagih pihak pengolah.</p>`;
}
function pageTicketing() {
  const head = pageHead('Biro Tiket Perjalanan', '', 'Deposit ke maskapai/KAI, penerbitan tiket dari deposit dengan markup, reschedule, refund dengan penalti, dan rekonsiliasi saldo deposit per maskapai.') + indTabs('#/ticketing');
  if (!indOn('tiket')) return head + indGate('tiket');
  const w = can('write'), mo = todayISO().slice(0, 7), K = tixStats(mo), c = tixCfg(), T = DB.txTickets.slice().sort((a, b) => b.number.localeCompare(a.number)).slice(0, 50), owedC = [...new Set(DB.txTickets.map(t => t.customerId))].filter(x => tixRefundOwed(x) > 0);
  return head + `<div class="filters">${w ? `<button class="btn primary" data-tix-new>${icon('plus', 16)} Terbitkan tiket</button><button class="btn" data-tix-top>Top-up deposit</button>${K.deposits.length ? '<button class="btn" data-tix-rec>Rekonsiliasi deposit</button>' : ''}${owedC.length ? '<button class="btn" data-tix-rpay>Bayar refund</button>' : ''}` : ''}${can('admin') ? `<button class="btn" data-tix-cfg>${icon('gear', 16)} Pengaturan</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Tiket ${periodName(mo)}</span><b>${K.tickets}</b><small>${K.pax} penumpang</small></div><div class="kpi"><span>Penjualan</span><b>${money(K.sales)}</b></div><div class="kpi"><span>Markup</span><b>${money(K.markup)}</b><small>${K.sales ? _nf.format(round2(K.markup / K.sales * 100)) : 0}% dari penjualan</small></div><div class="kpi"><span>Refund bulan ini</span><b>${K.refunds}</b><small>utang refund ${money(K.refundOwed)}</small></div>${K.deposits.map(([v, b]) => `<div class="kpi ${b < 1000000 ? 'warn' : ''}"><span>Deposit ${esc(partyName('vendors', v))}</span><b>${money(b)}</b></div>`).join('')}</div>` +
    dataTable([{ h: 'Tiket', f: t => `<b>${esc(t.number)}</b> PNR ${esc(t.pnr)}<div class="muted small">${fmtDate(t.date)} · ${esc(partyName('customers', t.customerId))}</div>` }, { h: 'Rute', f: t => `${esc(t.route)}<div class="muted small">${esc(partyName('vendors', t.vendorId))}${t.travelDate ? ' · ' + fmtDate(t.travelDate) : ''} · ${t.pax} pax</div>` }, { h: 'NTA', cls: 'num', f: t => money(t.nta) }, { h: 'Jual', cls: 'num', f: t => `${money(t.sell)}<div class="muted small">markup ${money(t.markup)}</div>` },
      { h: 'Status', f: t => `<span class="pill st-${TIX_ST[t.status][1]}">${TIX_ST[t.status][0]}</span>${t.refund ? `<div class="muted small">kembali ke pelanggan ${money(t.refund.cust)}</div>` : t.changes.length ? `<div class="muted small">${t.changes.length}× perubahan</div>` : ''}` },
      { h: '', cls: 'right', f: t => w && t.status !== 'refunded' ? `<button class="btn sm" data-tix-rs="${t.id}">Reschedule</button><button class="btn sm" data-tix-rf="${t.id}">Refund</button>` : '' }], T, { empty: 'Belum ada tiket.' }) +
    `<p class="muted small">Tiket diterbitkan dari deposit maskapai sebesar NTA; harga tiket ke pelanggan sebesar NTA adalah penerusan (bukan pendapatan) dan hanya markup/biaya layanan yang menjadi pendapatan dengan PPN ${_nf.format(c.ppn)}%. Refund: maskapai mengembalikan tarif dikurangi penalti ke deposit, biaya refund agen ${money(c.refundFee)} (termasuk PPN) dipotong, sisanya menjadi utang refund kepada pelanggan.</p>`;
}

const clBanks = () => DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
const clModal = (title, body, run) => { const m = openModal({ title, body: `<form data-clf class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-clf]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const clDate = (n = 'date', l = 'Tanggal', v = todayISO()) => field(l, `<input class="input" type="date" name="${n}" value="${v}">`);
const clBank = () => field('Akun kas / bank', `<select class="input" name="bank">${options(clBanks(), clBanks()[0]?.id, { label: acctLabel })}</select>`);
const clNum = (label, name, val = '', step = 'any') => field(label, `<input class="input num" type="number" step="${step}" name="${name}" value="${val}">`);
const clVend = (name, label, list = DB.vendors.filter(v => v.active !== false)) => field(label, `<select class="input" name="${name}">${options(list, '', { blank: 'Pilih' })}</select>`);
const clCust = (name, label) => field(label, `<select class="input" name="${name}">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih' })}</select>`);
const clCodes = (name, blank = 'Pilih') => `<select class="input" name="${name}"><option value="">${blank}</option>${DB.wsCodes.map(c => `<option value="${esc(c.code)}">${esc(c.code)} ${esc(c.name)}</option>`).join('')}</select>`;
CLICK_EXT.push(
  ['[data-wst-code]', (x, e, { W }) => W(() => clModal('Kode limbah & izin', `${field('Kode limbah *', '<input class="input" name="code" placeholder="B105d">')}${field('Nama *', '<input class="input" name="name">', 'span2')}${field('Kategori', '<select class="input" name="cat"><option value="1">Kategori 1</option><option value="2">Kategori 2</option></select>')}${clNum('Tipping fee per kg *', 'fee')}${clNum('Batas simpan TPS (hari)', 'maxDays', 90)}${field('Nomor izin', '<input class="input" name="permitNo">')}${field('Izin berlaku s.d.', '<input class="input" type="date" name="permitUntil">')}`,
    f => [wstCodeOps({ code: f.code.value.trim(), name: f.name.value.trim(), cat: f.cat.value, fee: f.fee.value, maxDays: f.maxDays.value, permitNo: f.permitNo.value.trim(), permitUntil: f.permitUntil.value }), 'Kode limbah', 'Kode limbah ditambahkan']))],
  ['[data-wst-mnf]', (x, e, { W }) => W(() => clModal('Manifes limbah masuk', `${clDate()}${clCust('generatorId', 'Penghasil limbah *')}${field('Nomor manifes (Festronik) *', '<input class="input" name="manifestNo">')}${field('Kendaraan', '<input class="input" name="vehicle">')}${clNum('PPN (%)', 'tax', DB.company.taxRate)}<div></div>${[1, 2, 3].map(i => `${field(`Kode limbah ${i}`, clCodes('c' + i, i === 1 ? 'Pilih' : '— tanpa —'), 'span2')}${clNum('Berat (kg)', 'k' + i)}`).join('')}`,
    f => [wstManifestOps({ generatorId: f.generatorId.value, manifestNo: f.manifestNo.value.trim(), vehicle: f.vehicle.value.trim(), lines: [1, 2, 3].map(i => ({ code: f['c' + i].value, kg: f['k' + i].value })) }, { date: f.date.value, taxRate: num(f.tax.value) }), 'Manifes limbah', 'Manifes dicatat — faktur tipping fee dibuat', f.date.value]))],
  ['[data-wst-disp]', (x, e, { W }) => W(() => clModal('Pemusnahan / pengolahan lanjutan', `${clDate()}${field('Kode limbah *', clCodes('code'), 'span2')}${clNum('Berat (kg) *', 'kg')}${clVend('vendorId', 'Pemusnah / pengolah *')}${clNum('Biaya per kg *', 'rate')}${field('Metode', '<select class="input" name="method"><option>Insinerasi</option><option>Landfill</option><option>Co-processing</option><option>Stabilisasi/solidifikasi</option></select>')}`,
    f => [wstDisposeOps({ code: f.code.value, kg: f.kg.value, vendorId: f.vendorId.value, rate: f.rate.value, method: f.method.value }, { date: f.date.value }), 'Pemusnahan limbah', 'Pemusnahan dicatat', f.date.value]))],
  ['[data-wst-res]', (x, e, { W }) => W(() => clModal('Penggunaan cadangan pemulihan', `${clDate()}${clNum('Jumlah *', 'amount')}${clBank()}${field('Keterangan', '<input class="input" name="memo">', 'span3')}`, f => [wstReserveUseOps({ date: f.date.value, amount: f.amount.value, bank: f.bank.value, memo: f.memo.value.trim() }), 'Cadangan pemulihan', 'Penggunaan cadangan dicatat', f.date.value]))],
  ['[data-wst-cfg]', (x, e, { A }) => A(() => clModal('Pengaturan limbah B3', clNum('Cadangan pemulihan per kg', 'res', wstCfg().reservePerKg), f => { saveCompany({ ...DB.company, waste: { reservePerKg: num(f.res.value) } }).then(refresh); return [[], '', 'Disimpan']; }))],
  ['[data-tix-top]', (x, e, { W }) => W(() => clModal('Top-up deposit', `${clDate()}${clVend('vendorId', 'Maskapai / KAI *')}${clNum('Jumlah *', 'amount')}${clBank()}`, f => [tixTopupOps(f.vendorId.value, { date: f.date.value, amount: f.amount.value, bank: f.bank.value }), 'Deposit maskapai', 'Deposit ditambahkan', f.date.value]))],
  ['[data-tix-new]', (x, e, { W }) => W(() => clModal('Terbitkan tiket', `${clDate()}${clCust('customerId', 'Pelanggan *')}${clVend('vendorId', 'Maskapai / KAI *')}${field('Kode booking (PNR) *', '<input class="input" name="pnr">')}${field('Rute *', '<input class="input" name="route" placeholder="CGK–DPS">')}${field('Tanggal berangkat', '<input class="input" type="date" name="travelDate">')}${clNum('Penumpang', 'pax', 1)}${clNum('NTA (dari deposit) *', 'nta')}${clNum('Harga jual (sebelum PPN atas markup) *', 'sell')}`,
    f => [tixIssueOps({ customerId: f.customerId.value, vendorId: f.vendorId.value, pnr: f.pnr.value.trim().toUpperCase(), route: f.route.value.trim(), travelDate: f.travelDate.value, pax: f.pax.value, nta: f.nta.value, sell: f.sell.value }, { date: f.date.value }), 'Tiket', 'Tiket diterbitkan', f.date.value]))],
  ['[data-tix-rs]', (x, e, { W }) => W(() => { const t = byId('txTickets', x.dataset.tixRs); clModal(`Reschedule PNR ${t.pnr}`, `${clDate()}${field('Tanggal berangkat baru', '<input class="input" type="date" name="newDate">')}${clNum('Selisih tarif', 'fareDiff', 0)}${clNum('Biaya perubahan maskapai', 'airlineFee', 0)}${clNum('Biaya layanan agen', 'agentFee', 0)}`,
    f => [tixReschedOps(t, { date: f.date.value, newDate: f.newDate.value, fareDiff: f.fareDiff.value, airlineFee: f.airlineFee.value, agentFee: f.agentFee.value }), 'Reschedule tiket', 'Reschedule dicatat', f.date.value]); })],
  ['[data-tix-rf]', (x, e, { W }) => W(() => { const t = byId('txTickets', x.dataset.tixRf); clModal(`Refund PNR ${t.pnr}`, `${clDate()}${clNum('Penalti maskapai', 'penalty', 0)}${clNum('Biaya refund agen (termasuk PPN)', 'fee', tixCfg().refundFee)}<p class="small span3">Tarif dari deposit ${money(t.nta + sum(t.changes, c => c.deposit))}; markup ${money(t.markup)} tidak dikembalikan.</p>`,
    f => [tixRefundOps(t, { date: f.date.value, penalty: f.penalty.value, fee: f.fee.value }), 'Refund tiket', 'Refund dicatat', f.date.value]); })],
  ['[data-tix-rpay]', (x, e, { W }) => W(() => { const C = [...new Set(DB.txTickets.map(t => t.customerId))].filter(c => tixRefundOwed(c) > 0);
    clModal('Bayar refund pelanggan', `${clDate()}${field('Pelanggan', `<select class="input" name="customerId">${C.map(c => `<option value="${c}">${esc(partyName('customers', c))} — ${money(tixRefundOwed(c))}</option>`).join('')}</select>`, 'span2')}${clBank()}`, f => [tixRefundPayOps(f.customerId.value, { date: f.date.value, bank: f.bank.value }), 'Refund tiket', 'Refund dibayar', f.date.value]); })],
  ['[data-tix-rec]', (x, e, { W }) => W(() => { const V = tixStats().deposits;
    clModal('Rekonsiliasi deposit', `${clDate()}${field('Maskapai / KAI', `<select class="input" name="vendorId">${V.map(([v, b]) => `<option value="${v}">${esc(partyName('vendors', v))} — buku ${money(b)}</option>`).join('')}</select>`, 'span2')}${clNum('Saldo menurut laporan maskapai *', 'stmt')}${field('Keterangan', '<input class="input" name="memo">', 'span2')}`,
      f => [tixReconOps(f.vendorId.value, { date: f.date.value, stmt: f.stmt.value, memo: f.memo.value.trim() }), 'Rekonsiliasi deposit', 'Selisih deposit dijurnal', f.date.value]); })],
  ['[data-tix-cfg]', (x, e, { A }) => A(() => { const c = tixCfg(); clModal('Pengaturan biro tiket', `${clNum('PPN atas markup/biaya layanan (%)', 'ppn', c.ppn)}${clNum('Biaya refund agen (termasuk PPN)', 'rf', c.refundFee)}`, f => { saveCompany({ ...DB.company, ticketing: { ppn: num(f.ppn.value), refundFee: num(f.rf.value) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
);
