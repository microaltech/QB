/* =========================================================
   Batch CG — PO bus / angkutan penumpang & perikanan tangkap
   1. PO bus: trayek (asal–tujuan, jarak, tarif, komisi agen), perjalanan per armada dengan uang jalan kru, penjualan
      tiket di loket atau lewat agen (dibatasi jumlah kursi), penutupan perjalanan: pendapatan tiket (agen menyetor neto
      setelah komisi), biaya BBM/tol/retribusi/makan kru dan premi kru dipertanggungjawabkan dari uang jalan (sisa
      dikembalikan / kekurangan dibayar), setoran agen, load factor & laba per perjalanan, armada, dan trayek
   2. Perikanan tangkap: trip kapal dengan daftar ABK berbobot bagian (nakhoda/KKM/ABK), perbekalan melaut (es, BBM,
      ransum, umpan) sebagai biaya bersama, lelang hasil tangkapan di TPI per jenis ikan dengan retribusi, penutupan trip
      dengan bagi hasil bersih (hasil lelang − biaya bersama) antara pemilik kapal dan ABK, pembagian per ABK menurut
      bobot, pembayaran bagi hasil ABK
   ========================================================= */
Object.assign(IND_MODS, {
  bus: ['PO bus / angkutan penumpang', 'Trayek & perjalanan per armada, tiket loket/agen, uang jalan & pertanggungjawaban kru, premi kru, komisi agen, load factor & laba per trayek.', '#/bus'],
  perikanan: ['Perikanan tangkap', 'Trip kapal & perbekalan melaut, lelang TPI per jenis ikan dengan retribusi, bagi hasil bersih pemilik kapal & ABK menurut bobot bagian.', '#/fishing'],
});
Object.assign(IND_ACCTS, {
  bus: [['1-1241', 'Uang Jalan Kru (Belum Dipertanggungjawabkan)', 'oca', 'bu_adv'], ['1-1242', 'Piutang Setoran Agen Tiket', 'oca', 'bu_agent_ar'], ['4-4060', 'Pendapatan Tiket Penumpang', 'income', 'bu_rev'], ['5-5070', 'BBM & Tol Armada', 'cogs', 'bu_fuel'], ['5-5071', 'Biaya Perjalanan (Retribusi, Premi & Makan Kru)', 'cogs', 'bu_trip'], ['6-6070', 'Komisi Agen Tiket', 'expense', 'bu_comm']],
  perikanan: [['1-1243', 'Perbekalan Trip Melaut Berjalan', 'oca', 'fh_prov'], ['2-2171', 'Utang Bagi Hasil ABK', 'ocl', 'fh_crew_pay'], ['4-4061', 'Pendapatan Hasil Tangkapan (Lelang TPI)', 'income', 'fh_rev'], ['5-5072', 'Biaya Perbekalan Melaut', 'cogs', 'fh_prov_cost'], ['5-5073', 'Retribusi Lelang TPI', 'cogs', 'fh_retrib'], ['5-5074', 'Bagi Hasil ABK', 'cogs', 'fh_share']],
});
const cgA = k => sysAcct(k)?.id || '';
const cgJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });

/* ---------- PO bus ---------- */
const BU_DEF = { premiPct: 10 };
const buCfg = () => ({ ...BU_DEF, ...(DB.company.bus || {}) });
const BU_COST = { fuel: ['BBM', 'bu_fuel'], toll: ['Tol', 'bu_fuel'], retrib: ['Retribusi terminal', 'bu_trip'], meal: ['Makan kru', 'bu_trip'], other: ['Lain-lain', 'bu_trip'] };
function buRouteOps(d) {
  if (!d.code || !d.from || !d.to || !(num(d.fare) > 0)) throw new Error('Isi kode trayek, asal, tujuan, dan tarif');
  if (DB.busRoutes.some(r => r.code === d.code && r.id !== d.id)) throw new Error(`Kode trayek ${d.code} sudah dipakai`);
  return [{ coll: 'busRoutes', data: { id: uid(), ...d, km: num(d.km), fare: num(d.fare), agentPct: num(d.agentPct) } }];
}
function buTripOps(d, { bank = '' }, alloc = numberAllocator()) {
  const r = byId('busRoutes', d.routeId); if (!r || !d.bus || !d.date) throw new Error('Isi trayek, armada, dan tanggal');
  const seats = Math.round(num(d.seats)); if (!(seats > 0)) throw new Error('Isi jumlah kursi');
  if (DB.busTrips.some(t => t.bus === d.bus && t.date === d.date && t.status === 'open')) throw new Error(`Armada ${d.bus} sudah berangkat pada tanggal ini`);
  const adv = round2(num(d.advance)); if (adv > 0 && !bank) throw new Error('Pilih akun kas untuk uang jalan');
  const t = { id: uid(), number: `TRP-${d.date.slice(2).replace(/-/g, '')}-${String(DB.busTrips.filter(x => x.date === d.date).length + 1).padStart(2, '0')}`, status: 'open', tickets: [], ...d, seats, advance: adv }, ops = [];
  if (adv > 0) { const j = cgJ(d.date, `Uang jalan ${t.number} ${r.code} ${d.bus} — ${d.driver || 'kru'}`, [{ acct: cgA('bu_adv'), debit: adv }, { acct: bank, credit: adv }], { busTripId: t.id }, alloc); t.advJournalId = j.id; ops.push({ coll: 'journals', data: j }); }
  return [...ops, { coll: 'busTrips', data: t }];
}
const buSold = t => sum(t.tickets || [], x => x.qty);
function buTicketOps(t, { qty, fare, agentId = '' }) {
  if (t.status !== 'open') throw new Error('Perjalanan sudah ditutup');
  const q = Math.round(num(qty)); if (!(q > 0)) throw new Error('Isi jumlah tiket');
  if (buSold(t) + q > t.seats) throw new Error(`Kursi tersisa hanya ${t.seats - buSold(t)}`);
  const r = byId('busRoutes', t.routeId);
  return [{ coll: 'busTrips', data: { ...t, tickets: [...(t.tickets || []), { qty: q, fare: num(fare) || r.fare, agentId }] } }];
}
/* Penutupan: tiket loket → kas, tiket agen → piutang agen (neto) + komisi; biaya kru dari uang jalan, sisa/kurang diselesaikan tunai */
function buCloseOps(t, { date, bank, costs = {} }, alloc = numberAllocator(), cfg = buCfg()) {
  if (t.status !== 'open') throw new Error('Perjalanan sudah ditutup'); if (!bank) throw new Error('Pilih akun kas');
  const r = byId('busRoutes', t.routeId), lines = [], C = (t.tickets || []);
  const counter = round2(sum(C.filter(x => !x.agentId), x => x.qty * x.fare)), byAgent = {};
  for (const x of C.filter(x => x.agentId)) byAgent[x.agentId] = round2((byAgent[x.agentId] || 0) + x.qty * x.fare);
  const rev = round2(counter + sum(Object.values(byAgent), v => v)); if (!(rev > 0)) throw new Error('Belum ada tiket terjual');
  let comm = 0;
  for (const [a, g] of Object.entries(byAgent)) { const c = Math.round(g * num(r.agentPct) / 100); comm += c; lines.push({ acct: cgA('bu_agent_ar'), debit: g - c, partyId: a }); }
  lines.push({ acct: cgA('bu_comm'), debit: comm }, { acct: cgA('bu_rev'), credit: rev });
  const premi = Math.round(rev * num(cfg.premiPct) / 100), cost = { ...Object.fromEntries(Object.keys(BU_COST).map(k => [k, round2(num(costs[k]))])), premi };
  const fuel = cost.fuel + cost.toll, trip = cost.retrib + cost.meal + cost.other + premi, spent = round2(fuel + trip), diff = round2(t.advance - spent);
  lines.push({ acct: cgA('bu_fuel'), debit: fuel }, { acct: cgA('bu_trip'), debit: trip }, { acct: cgA('bu_adv'), credit: t.advance }, { acct: bank, debit: counter + Math.max(0, diff) }, { acct: bank, credit: Math.max(0, -diff) });
  const j = cgJ(date, `Penutupan ${t.number} ${r.code} ${r.from}–${r.to} ${t.bus}: ${buSold(t)}/${t.seats} kursi, tiket ${money(rev)}, biaya kru ${money(spent)}${diff ? diff > 0 ? `, sisa uang jalan ${money(diff)} dikembalikan` : `, kekurangan ${money(-diff)} dibayar` : ''}`, lines, { busTripId: t.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'busTrips', data: { ...t, status: 'closed', closed: date, rev, comm, cost, spent, profit: round2(rev - comm - spent), journalId: j.id } }];
}
const buAgentOwed = a => { const id = cgA('bu_agent_ar'); return round2(sum(DB.journals.flatMap(j => j.lines.filter(l => l.acct === id && l.partyId === a)), l => num(l.debit) - num(l.credit))); };
function buAgentPayOps(agentId, { date, amount, bank }, alloc = numberAllocator()) {
  const a = round2(num(amount)), owed = buAgentOwed(agentId); if (!(a > 0)) throw new Error('Isi jumlah'); if (a > owed + 0.004) throw new Error(`Setoran terutang agen ini hanya ${money(owed)}`);
  return [{ coll: 'journals', data: cgJ(date, `Setoran tiket agen — ${partyName('customers', agentId)}`, [{ acct: bank, debit: a }, { acct: cgA('bu_agent_ar'), credit: a, partyId: agentId }], {}, alloc) }];
}
function buStats(from, to) {
  const T = DB.busTrips.filter(t => t.status === 'closed' && t.date >= from && t.date <= to), agg = key => { const o = {}; for (const t of T) { const k = key(t), x = o[k] || (o[k] = { key: k, trips: 0, seats: 0, sold: 0, rev: 0, profit: 0, km: 0 }); x.trips++; x.seats += t.seats; x.sold += buSold(t); x.rev = round2(x.rev + t.rev); x.profit = round2(x.profit + t.profit); x.km += num(byId('busRoutes', t.routeId)?.km); } return Object.values(o).map(x => ({ ...x, lf: x.seats ? round2(x.sold / x.seats * 100) : 0, perKm: x.km ? Math.round(x.rev / x.km) : 0 })); };
  const seats = sum(T, t => t.seats);
  return { trips: T.length, lf: seats ? round2(sum(T, t => buSold(t)) / seats * 100) : 0, rev: round2(sum(T, t => t.rev)), profit: round2(sum(T, t => t.profit)), byBus: agg(t => t.bus), byRoute: agg(t => t.routeId) };
}

/* ---------- Perikanan tangkap ---------- */
const FH_DEF = { crewPct: 50, retribPct: 2.5 };
const fhCfg = () => ({ ...FH_DEF, ...(DB.company.fishing || {}) });
const FH_PROV = { ice: 'Es balok', fuel: 'BBM', food: 'Ransum', bait: 'Umpan', other: 'Lain-lain' };
const fhParseCrew = s => String(s || '').split(/[\n;]+/).map(x => x.trim()).filter(Boolean).map(x => { const [name, p] = x.split(':'); return { name: name.trim(), pts: num(p) || 1 }; });
function fhTripOps(d, cfg = fhCfg()) {
  if (!d.vessel || !d.start) throw new Error('Isi nama kapal dan tanggal berangkat');
  const crew = Array.isArray(d.crew) ? d.crew : fhParseCrew(d.crew); if (!crew.length) throw new Error('Isi daftar ABK');
  if (DB.fhTrips.some(t => t.vessel === d.vessel && t.status === 'open')) throw new Error(`Kapal ${d.vessel} masih dalam trip berjalan`);
  return [{ coll: 'fhTrips', data: { id: uid(), number: `TRIP-${d.start.slice(0, 4)}-${String(DB.fhTrips.length + 1).padStart(4, '0')}`, status: 'open', provisions: [], auctions: [], ...d, crew, crewPct: num(d.crewPct) > 0 ? num(d.crewPct) : num(cfg.crewPct) } }];
}
function fhProvOps(t, { date, kind, amount, vendorId = '', bank = '' }, alloc = numberAllocator()) {
  if (t.status !== 'open') throw new Error('Trip sudah ditutup');
  const a = round2(num(amount)); if (!(a > 0)) throw new Error('Isi jumlah perbekalan');
  const memo = `Perbekalan ${FH_PROV[kind] || kind} ${t.number} ${t.vessel}`; let doc;
  if (vendorId) doc = { coll: 'bills', data: { id: uid(), number: `${t.number}/P${(t.provisions || []).length + 1}`, date, dueDate: addDays(date, 14), vendorId, refNo: '', taxRate: 0, currency: HOME_CUR, fxRate: 1, memo, created: new Date().toISOString(), fhTripId: t.id, lines: [{ itemId: '', acct: cgA('fh_prov'), desc: memo, qty: 1, rate: a, taxable: false }] } };
  else { if (!bank) throw new Error('Pilih pemasok atau akun kas'); doc = { coll: 'journals', data: cgJ(date, memo, [{ acct: cgA('fh_prov'), debit: a }, { acct: bank, credit: a }], { fhTripId: t.id }, alloc) }; }
  return [doc, { coll: 'fhTrips', data: { ...t, provisions: [...(t.provisions || []), { date, kind, amount: a, docId: doc.data.id }] } }];
}
/* Lelang TPI: bruto per jenis ikan; retribusi bagian nelayan dipotong; neto diterima */
function fhAuctionOps(t, { date, bank, rows, retribPct = fhCfg().retribPct, tpi = '' }, alloc = numberAllocator()) {
  if (t.status !== 'open') throw new Error('Trip sudah ditutup'); if (!bank) throw new Error('Pilih akun kas');
  const R = (rows || []).filter(r => r.species && num(r.kg) > 0 && num(r.price) > 0).map(r => ({ species: r.species, kg: num(r.kg), price: num(r.price), amount: Math.round(num(r.kg) * num(r.price)) })); if (!R.length) throw new Error('Isi hasil lelang (jenis, kg, harga)');
  const gross = sum(R, r => r.amount), retrib = Math.round(gross * num(retribPct) / 100);
  const j = cgJ(date, `Lelang ${tpi ? 'TPI ' + tpi : 'TPI'} ${t.number} ${t.vessel}: ${R.map(r => `${r.species} ${_nf.format(r.kg)} kg`).join(', ')}`, [{ acct: bank, debit: gross - retrib }, { acct: cgA('fh_retrib'), debit: retrib }, { acct: cgA('fh_rev'), credit: gross }], { fhTripId: t.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'fhTrips', data: { ...t, auctions: [...(t.auctions || []), { date, tpi, rows: R, gross, retrib, journalId: j.id }] } }];
}
/* Bagi hasil bersih: (lelang − perbekalan − retribusi) × bagian ABK; dibagi menurut bobot; rugi → ABK tidak menerima bagian */
function fhCalc(t) {
  const gross = sum(t.auctions || [], a => a.gross), retrib = sum(t.auctions || [], a => a.retrib), prov = round2(sum(t.provisions || [], p => p.amount)), net = round2(gross - retrib - prov);
  const crewShare = net > 0 ? Math.round(net * num(t.crewPct) / 100) : 0, pts = sum(t.crew, c => c.pts), per = pts ? crewShare / pts : 0;
  let left = crewShare; const crew = t.crew.map((c, i) => { const amt = i === t.crew.length - 1 ? left : Math.round(per * c.pts); left -= amt; return { ...c, amount: amt }; });
  return { gross, retrib, prov, net, crewShare, owner: round2(net - crewShare), crew, kg: round2(sum((t.auctions || []).flatMap(a => a.rows), r => r.kg)) };
}
function fhCloseOps(t, { date }, alloc = numberAllocator()) {
  if (t.status !== 'open') throw new Error('Trip sudah ditutup'); if (!(t.auctions || []).length) throw new Error('Belum ada hasil lelang');
  const c = fhCalc(t);
  const j = cgJ(date, `Penutupan ${t.number} ${t.vessel}: hasil bersih ${money(c.net)}, bagian ABK ${t.crewPct}% = ${money(c.crewShare)}`, [{ acct: cgA('fh_prov_cost'), debit: c.prov }, { acct: cgA('fh_prov'), credit: c.prov }, { acct: cgA('fh_share'), debit: c.crewShare }, { acct: cgA('fh_crew_pay'), credit: c.crewShare }], { fhTripId: t.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'fhTrips', data: { ...t, status: 'closed', end: date, calc: c, paid: 0, journalId: j.id } }];
}
function fhCrewPayOps(t, { date, bank }, alloc = numberAllocator()) {
  if (t.status !== 'closed') throw new Error('Tutup trip terlebih dahulu');
  const a = round2(t.calc.crewShare - num(t.paid)); if (!(a > 0)) throw new Error('Bagi hasil ABK trip ini sudah dibayar');
  const j = cgJ(date, `Pembayaran bagi hasil ABK ${t.number} ${t.vessel}: ${t.calc.crew.map(c => `${c.name} ${money(c.amount)}`).join(', ')}`, [{ acct: cgA('fh_crew_pay'), debit: a }, { acct: bank, credit: a }], { fhTripId: t.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'fhTrips', data: { ...t, paid: round2(num(t.paid) + a) } }];
}

/* ---------- Halaman ---------- */
function pageBus() {
  const head = pageHead('PO Bus / Angkutan Penumpang', '', 'Trayek dan perjalanan per armada, tiket loket & agen, uang jalan kru dan pertanggungjawabannya, premi kru, komisi agen, serta load factor & laba per armada dan trayek.') + indTabs('#/bus');
  if (!indOn('bus')) return head + indGate('bus');
  const w = can('write'), from = todayISO().slice(0, 7) + '-01', K = buStats(from, todayISO()), open = DB.busTrips.filter(t => t.status === 'open').sort((a, b) => a.date.localeCompare(b.date)), done = DB.busTrips.filter(t => t.status === 'closed').sort((a, b) => b.date.localeCompare(a.date)).slice(0, 20);
  const agents = [...new Set(DB.busTrips.flatMap(t => (t.tickets || []).map(x => x.agentId)).filter(Boolean))].filter(a => buAgentOwed(a) > 0), rt = id => byId('busRoutes', id) || {};
  return head + `<div class="filters">${w ? `<button class="btn primary" data-bus-trip>${icon('plus', 16)} Perjalanan</button><button class="btn" data-bus-route>Trayek</button>${agents.length ? '<button class="btn" data-bus-agent>Setoran agen</button>' : ''}` : ''}${can('admin') ? `<button class="btn" data-bus-cfg>${icon('gear', 16)} Pengaturan</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Perjalanan ${periodName(from.slice(0, 7))}</span><b>${K.trips}</b><small>${open.length} berjalan</small></div><div class="kpi ${K.trips && K.lf < 60 ? 'warn' : ''}"><span>Load factor</span><b>${_nf.format(K.lf)}%</b></div><div class="kpi"><span>Pendapatan tiket</span><b>${money(K.rev)}</b></div><div class="kpi"><span>Laba perjalanan</span><b class="${K.profit < 0 ? 'neg' : ''}">${money(K.profit)}</b></div><div class="kpi"><span>Uang jalan beredar</span><b>${money(acctBalance(cgA('bu_adv')))}</b><small>piutang agen ${money(acctBalance(cgA('bu_agent_ar')))}</small></div></div>` +
    (open.length ? `<h3>Perjalanan berjalan</h3>` + dataTable([{ h: 'Perjalanan', f: t => `<b>${esc(t.number)}</b> ${esc(rt(t.routeId).code || '')}<div class="muted small">${esc(rt(t.routeId).from || '')} – ${esc(rt(t.routeId).to || '')}</div>` }, { h: 'Armada / kru', f: t => `${esc(t.bus)}<div class="muted small">${esc(t.driver || '')}</div>` }, { h: 'Tanggal', f: t => fmtDate(t.date) }, { h: 'Kursi terjual', cls: 'num', f: t => `${buSold(t)}/${t.seats}` }, { h: 'Uang jalan', cls: 'num', f: t => money(t.advance) },
      { h: '', cls: 'right', f: t => w ? `<button class="btn sm" data-bus-tix="${t.id}">Tiket</button> <button class="btn sm primary" data-bus-close="${t.id}">Tutup</button>` : '' }], open) : '') +
    (done.length ? `<h3>Perjalanan selesai</h3>` + dataTable([{ h: 'Perjalanan', f: t => `<b>${esc(t.number)}</b> ${esc(rt(t.routeId).code || '')} · ${esc(t.bus)}` }, { h: 'Tanggal', f: t => fmtDate(t.date) }, { h: 'LF', cls: 'num', f: t => `${_nf.format(round2(buSold(t) / t.seats * 100))}%` }, { h: 'Tiket', cls: 'num', f: t => money(t.rev) }, { h: 'Komisi + biaya kru', cls: 'num', f: t => money(round2(t.comm + t.spent)) }, { h: 'Laba', cls: 'num', f: t => `<span class="${t.profit < 0 ? 'neg' : ''}">${money(t.profit)}</span>` }], done) : '') +
    (K.byRoute.length ? `<h3>Per trayek bulan ini</h3>` + dataTable([{ h: 'Trayek', f: x => esc(`${rt(x.key).code} ${rt(x.key).from}–${rt(x.key).to}`) }, { h: 'Perjalanan', cls: 'num', f: x => x.trips }, { h: 'LF', cls: 'num', f: x => `${_nf.format(x.lf)}%` }, { h: 'Pendapatan / km', cls: 'num', f: x => money(x.perKm) }, { h: 'Laba', cls: 'num', f: x => money(x.profit) }], K.byRoute) +
      `<h3>Per armada bulan ini</h3>` + dataTable([{ h: 'Armada', f: x => esc(x.key) }, { h: 'Perjalanan', cls: 'num', f: x => x.trips }, { h: 'LF', cls: 'num', f: x => `${_nf.format(x.lf)}%` }, { h: 'Pendapatan', cls: 'num', f: x => money(x.rev) }, { h: 'Laba', cls: 'num', f: x => money(x.profit) }], K.byBus) : '') +
    `<p class="muted small">Tiket agen dicatat sebagai piutang setoran agen sebesar harga tiket dikurangi komisi trayek. Biaya perjalanan dipertanggungjawabkan dari uang jalan; premi kru ${buCfg().premiPct}% dari pendapatan tiket. Jasa angkutan umum penumpang tidak dikenai PPN.</p>`;
}
function pageFishing() {
  const head = pageHead('Perikanan Tangkap', '', 'Trip kapal dengan perbekalan melaut, lelang hasil tangkapan di TPI dengan retribusi, dan bagi hasil bersih antara pemilik kapal dan ABK menurut bobot bagian.') + indTabs('#/fishing');
  if (!indOn('perikanan')) return head + indGate('perikanan');
  const w = can('write'), T = DB.fhTrips.slice().sort((a, b) => b.start.localeCompare(a.start)), yr = todayISO().slice(0, 4) + '-01-01', C = T.filter(t => t.status === 'closed' && t.end >= yr);
  return head + `<div class="filters">${w ? `<button class="btn primary" data-fish-trip>${icon('plus', 16)} Trip baru</button>` : ''}${can('admin') ? `<button class="btn" data-fish-cfg>${icon('gear', 16)} Pengaturan</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Trip berjalan</span><b>${T.filter(t => t.status === 'open').length}</b><small>perbekalan ${money(acctBalance(cgA('fh_prov')))}</small></div><div class="kpi"><span>Tangkapan ${yr.slice(0, 4)}</span><b>${_nf.format(sum(C, t => t.calc.kg))} kg</b><small>${C.length} trip selesai</small></div><div class="kpi"><span>Hasil lelang ${yr.slice(0, 4)}</span><b>${money(sum(C, t => t.calc.gross))}</b></div><div class="kpi"><span>Bagian pemilik</span><b>${money(sum(C, t => t.calc.owner))}</b></div><div class="kpi"><span>Utang bagi hasil ABK</span><b>${money(acctBalance(cgA('fh_crew_pay')))}</b></div></div>` +
    dataTable([{ h: 'Trip', f: t => `<b>${esc(t.number)}</b> ${esc(t.vessel)}<div class="muted small">${esc(t.captain || '')} · ${t.crew.length} ABK · bagian ABK ${t.crewPct}%</div>` }, { h: 'Berangkat', f: t => fmtDate(t.start) + (t.end ? `<div class="muted small">s.d. ${fmtDate(t.end)} (${daysBetween(t.start, t.end)} hari)</div>` : '') },
      { h: 'Perbekalan', cls: 'num', f: t => money(sum(t.provisions || [], p => p.amount)) }, { h: 'Lelang', cls: 'num', f: t => `${money(sum(t.auctions || [], a => a.gross))}<div class="muted small">${_nf.format(sum((t.auctions || []).flatMap(a => a.rows), r => r.kg))} kg</div>` },
      { h: 'Hasil bersih', cls: 'num', f: t => { const c = t.calc || fhCalc(t); return `<span class="${c.net < 0 ? 'neg' : ''}">${money(c.net)}</span>`; } },
      { h: 'Bagi hasil ABK', f: t => t.calc ? `${money(t.calc.crewShare)}<div class="muted small">${t.calc.crew.map(c => `${esc(c.name)} ${money(c.amount)}`).join(' · ')}</div>${t.paid >= t.calc.crewShare ? '<span class="pill st-paid">Dibayar</span>' : ''}` : '<span class="muted">—</span>' },
      { h: '', cls: 'right', f: t => !w ? '' : t.status === 'open' ? `<button class="btn sm" data-fish-prov="${t.id}">Perbekalan</button> <button class="btn sm" data-fish-auc="${t.id}">Lelang</button> <button class="btn sm primary" data-fish-close="${t.id}">Tutup trip</button>` : t.paid < t.calc.crewShare ? `<button class="btn sm primary" data-fish-pay="${t.id}">Bayar ABK</button>` : '' }], T, { empty: 'Belum ada trip.' }) +
    `<p class="muted small">Hasil bersih = hasil lelang − retribusi TPI − perbekalan (biaya bersama). Bagian ABK dibagi menurut bobot (mis. nakhoda 2, KKM 1,5, ABK 1); bila trip merugi ABK tidak menerima bagian dan kerugian ditanggung pemilik kapal.</p>`;
}

const cgBanks = () => DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
const cgModal = (title, body, run) => { const m = openModal({ title, body: `<form data-cgf class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-cgf]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const cgDate = (n = 'date', l = 'Tanggal', v = todayISO()) => field(l, `<input class="input" type="date" name="${n}" value="${v}">`);
const cgBank = () => field('Akun kas / bank', `<select class="input" name="bank">${options(cgBanks(), cgBanks()[0]?.id, { label: acctLabel })}</select>`);
const cgNum = (label, name, val = '', step = 'any') => field(label, `<input class="input num" type="number" step="${step}" name="${name}" value="${val}">`);
CLICK_EXT.push(
  ['[data-bus-route]', (x, e, { W }) => W(() => cgModal('Trayek', `${field('Kode *', '<input class="input" name="code" placeholder="JKT-SMG">')}${field('Asal *', '<input class="input" name="from">')}${field('Tujuan *', '<input class="input" name="to">')}${cgNum('Jarak (km)', 'km')}${cgNum('Tarif *', 'fare')}${cgNum('Komisi agen (%)', 'agentPct', 10)}`,
    f => [buRouteOps({ code: f.code.value.trim().toUpperCase(), from: f.from.value.trim(), to: f.to.value.trim(), km: f.km.value, fare: f.fare.value, agentPct: f.agentPct.value }), 'Trayek', 'Trayek ditambahkan']))],
  ['[data-bus-trip]', (x, e, { W }) => W(() => cgModal('Perjalanan baru', `${field('Trayek *', `<select class="input" name="routeId">${options(DB.busRoutes, '', { blank: 'Pilih', label: r => `${r.code} ${r.from}–${r.to}` })}</select>`, 'span2')}${cgDate()}${field('Armada (no. polisi) *', '<input class="input" name="bus">')}${field('Pengemudi / kru', '<input class="input" name="driver">')}${cgNum('Jumlah kursi *', 'seats', 40, 1)}${cgNum('Uang jalan', 'advance')}${cgBank()}`,
    f => [buTripOps({ routeId: f.routeId.value, date: f.date.value, bus: f.bus.value.trim().toUpperCase(), driver: f.driver.value.trim(), seats: f.seats.value, advance: f.advance.value }, { bank: f.bank.value }), 'Perjalanan', 'Perjalanan dibuka', f.date.value]))],
  ['[data-bus-tix]', (x, e, { W }) => W(() => { const t = byId('busTrips', x.dataset.busTix), r = byId('busRoutes', t.routeId); cgModal(`Penjualan tiket — ${t.number}`, `${cgNum('Jumlah tiket *', 'qty', '', 1)}${cgNum('Tarif', 'fare', r.fare)}${field('Saluran', `<select class="input" name="agentId"><option value="">Loket</option>${options(DB.customers.filter(c => c.active !== false), '')}</select>`)}<p class="small span3">Terjual ${buSold(t)} dari ${t.seats} kursi.</p>`,
    f => [buTicketOps(t, { qty: f.qty.value, fare: f.fare.value, agentId: f.agentId.value }), 'Tiket bus', 'Tiket dicatat']); })],
  ['[data-bus-close]', (x, e, { W }) => W(() => { const t = byId('busTrips', x.dataset.busClose); cgModal(`Tutup perjalanan — ${t.number}`, `${cgDate()}${cgBank()}${Object.entries(BU_COST).map(([k, l]) => cgNum(l[0], 'c_' + k)).join('')}<p class="small span3">Uang jalan ${money(t.advance)}; premi kru ${buCfg().premiPct}% dihitung otomatis.</p>`,
    f => [buCloseOps(t, { date: f.date.value, bank: f.bank.value, costs: Object.fromEntries(Object.keys(BU_COST).map(k => [k, f['c_' + k].value])) }), 'Penutupan perjalanan', 'Perjalanan ditutup', f.date.value]); })],
  ['[data-bus-agent]', (x, e, { W }) => W(() => { const A = [...new Set(DB.busTrips.flatMap(t => (t.tickets || []).map(x => x.agentId)).filter(Boolean))].filter(a => buAgentOwed(a) > 0);
    cgModal('Setoran agen tiket', `${cgDate()}${field('Agen', `<select class="input" name="agentId">${A.map(a => `<option value="${a}">${esc(partyName('customers', a))} — ${money(buAgentOwed(a))}</option>`).join('')}</select>`, 'span2')}${cgNum('Jumlah', 'amount', buAgentOwed(A[0]))}${cgBank()}`,
      f => [buAgentPayOps(f.agentId.value, { date: f.date.value, amount: f.amount.value, bank: f.bank.value }), 'Setoran agen', 'Setoran diterima', f.date.value]); })],
  ['[data-bus-cfg]', (x, e, { A }) => A(() => cgModal('Pengaturan PO bus', cgNum('Premi kru (% pendapatan tiket)', 'premi', buCfg().premiPct), f => { saveCompany({ ...DB.company, bus: { premiPct: num(f.premi.value) } }).then(refresh); return [[], '', 'Disimpan']; }))],
  ['[data-fish-trip]', (x, e, { W }) => W(() => cgModal('Trip melaut baru', `${field('Kapal *', '<input class="input" name="vessel">')}${field('Nakhoda', '<input class="input" name="captain">')}${cgDate('start', 'Berangkat')}${cgNum('Bagian ABK (% hasil bersih)', 'crewPct', fhCfg().crewPct)}${field('ABK (nama:bobot, satu per baris) *', '<textarea class="input" name="crew" rows="4" placeholder="Pak Darto:2\nSugeng:1.5\nAndi:1"></textarea>', 'span2')}`,
    f => [fhTripOps({ vessel: f.vessel.value.trim(), captain: f.captain.value.trim(), start: f.start.value, crewPct: num(f.crewPct.value), crew: f.crew.value }), 'Trip melaut', 'Trip dibuka', f.start.value]))],
  ['[data-fish-prov]', (x, e, { W }) => W(() => { const t = byId('fhTrips', x.dataset.fishProv); cgModal(`Perbekalan — ${t.number}`, `${cgDate()}${field('Jenis', `<select class="input" name="kind">${Object.entries(FH_PROV).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${cgNum('Jumlah *', 'amount')}${field('Pemasok (kosong = tunai)', `<select class="input" name="vendorId">${options(DB.vendors.filter(v => v.active !== false), '', { blank: '— tunai —' })}</select>`)}${cgBank()}`,
    f => [fhProvOps(t, { date: f.date.value, kind: f.kind.value, amount: f.amount.value, vendorId: f.vendorId.value, bank: f.bank.value }), 'Perbekalan', 'Perbekalan dicatat', f.date.value]); })],
  ['[data-fish-auc]', (x, e, { W }) => W(() => { const t = byId('fhTrips', x.dataset.fishAuc); cgModal(`Lelang TPI — ${t.number}`, `${cgDate()}${field('TPI', '<input class="input" name="tpi">')}${cgNum('Retribusi (%)', 'retrib', fhCfg().retribPct)}${cgBank()}<div class="span3">${[0, 1, 2, 3].map(i => `<div class="grid g3"><input class="input" name="sp${i}" placeholder="Jenis ikan"><input class="input num" type="number" step="any" name="kg${i}" placeholder="kg"><input class="input num" type="number" step="any" name="pr${i}" placeholder="Harga / kg"></div>`).join('')}</div>`,
    f => [fhAuctionOps(t, { date: f.date.value, tpi: f.tpi.value.trim(), retribPct: num(f.retrib.value), bank: f.bank.value, rows: [0, 1, 2, 3].map(i => ({ species: f['sp' + i].value.trim(), kg: f['kg' + i].value, price: f['pr' + i].value })) }), 'Lelang TPI', 'Hasil lelang dicatat', f.date.value]); })],
  ['[data-fish-close]', (x, e, { W }) => W(() => { const t = byId('fhTrips', x.dataset.fishClose), c = fhCalc(t); cgModal(`Tutup trip — ${t.number}`, `${cgDate('date', 'Tanggal kembali')}<p class="small span3">Lelang ${money(c.gross)} − retribusi ${money(c.retrib)} − perbekalan ${money(c.prov)} = hasil bersih ${money(c.net)}; bagian ABK ${t.crewPct}% = ${money(c.crewShare)}.</p>`,
    f => [fhCloseOps(t, { date: f.date.value }), 'Penutupan trip', 'Trip ditutup', f.date.value]); })],
  ['[data-fish-pay]', (x, e, { W }) => W(() => { const t = byId('fhTrips', x.dataset.fishPay); cgModal(`Bayar bagi hasil ABK — ${t.number}`, `${cgDate()}${cgBank()}<p class="small span3">${t.calc.crew.map(c => `${esc(c.name)} (${c.pts}) ${money(c.amount)}`).join(' · ')}</p>`,
    f => [fhCrewPayOps(t, { date: f.date.value, bank: f.bank.value }), 'Bagi hasil ABK', 'Bagi hasil dibayar', f.date.value]); })],
  ['[data-fish-cfg]', (x, e, { A }) => A(() => { const c = fhCfg(); cgModal('Pengaturan perikanan tangkap', `${cgNum('Bagian ABK bawaan (%)', 'crew', c.crewPct)}${cgNum('Retribusi lelang bagian nelayan (%)', 'ret', c.retribPct)}`,
    f => { saveCompany({ ...DB.company, fishing: { crewPct: num(f.crew.value), retribPct: num(f.ret.value) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
);
