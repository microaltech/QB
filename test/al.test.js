'use strict';
/* Uji Batch AL: rekrutmen, KPI & bonus, hotel, klinik, pertanian PSAK 69 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (k !== 'accounts') DB[k] = [];
    for (const k of ['hotel', 'clinic', 'agri']) for (const o of indAcctOps(k)) DB.accounts.push(o.data); _ledger = null; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('Rekrutmen: rekrut membuat karyawan + onboarding, lowongan ditutup saat kuota terpenuhi; statistik', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.jobs.push({ id: 'j1', title: 'Staf Gudang', dept: 'Logistik', openings: 1, salaryMin: 5000000, status: 'open' });
    DB.applicants.push({ id: 'a1', jobId: 'j1', name: 'Andi', date: '2026-11-01', stage: 'offer', offerSalary: 5500000, startDate: '2026-12-01', source: 'Jobstreet' },
      { id: 'a2', jobId: 'j1', name: 'Beni', date: '2026-11-02', stage: 'rejected', lastStage: 'interview', source: 'Jobstreet' }, { id: 'a3', jobId: 'j1', name: 'Cici', date: '2026-11-03', stage: 'applied', source: 'LinkedIn' });
    const ops = hireOps(DB.applicants[0], '2026-11-21'); for (const o of ops) { const L = DB[o.coll], i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); }
    const e = DB.employees[0], S = recruitStats('j1');
    return { e: [e.name, e.position, e.base, e.joinDate, e.onboarding.length], job: DB.jobs[0].status, a: DB.applicants[0].stage, funnel: S.funnel, days: S.days, src: S.sources };
  })()`);
  assert.deepEqual(r.e, ['Andi', 'Staf Gudang', 5500000, '2026-12-01', 6]);
  assert.equal(r.job, 'closed');
  assert.equal(r.a, 'hired');
  assert.deepEqual(r.funnel, [['applied', 3], ['screen', 2], ['interview', 2], ['offer', 1], ['hired', 1]]);
  assert.equal(r.days, 20);
  assert.deepEqual(r.src, [['Jobstreet', 2], ['LinkedIn', 1]]);
});

test('KPI: skor berbobot dengan arah & batas, peringkat, bonus dibagi sesuai pool & masuk gaji', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.employees.push({ id: 'e1', name: 'A', base: 10000000, active: true }, { id: 'e2', name: 'B', base: 5000000, active: true }, { id: 'e3', name: 'C', base: 8000000, active: true });
    const S1 = kpiScore([{ name: 'Penjualan', weight: 60, target: 100, actual: 150, hb: true }, { name: 'Keluhan', weight: 40, target: 2, actual: 4, hb: false }]);
    DB.kpiReviews.push({ id: 'k1', employeeId: 'e1', period: '2026', items: [{ name: 'x', weight: 100, target: 100, actual: 115, hb: true }] },
      { id: 'k2', employeeId: 'e2', period: '2026', items: [{ name: 'x', weight: 100, target: 100, actual: 95, hb: true }] },
      { id: 'k3', employeeId: 'e3', period: '2026', items: [{ name: 'x', weight: 100, target: 100, actual: 50, hb: true }] });
    const B0 = bonusSim('2026', 0, 1), B = bonusSim('2026', 20000000, 1);
    DB.kpiReviews[0].bonus = B[0].bonus; DB.kpiReviews[0].bonusPeriod = '2026-12';
    return { s1: [S1.rows.map(x => x.score), S1.total, S1.grade], g: B.map(x => x.S.grade), b0: B0.map(x => x.bonus), b: B.map(x => x.bonus), tot: B.reduce((s, x) => s + x.bonus, 0), pay: bonusFor('e1', '2026-12') };
  })()`);
  assert.deepEqual(r.s1, [[120, 50], 92, 'C']);
  assert.deepEqual(r.g, ['A', 'C', 'E']);
  assert.deepEqual(r.b0, [15000000, 5000000, 0]);
  assert.deepEqual(r.b, [15000000, 5000000, 0]);
  assert.equal(r.tot, 20000000);
  assert.equal(r.pay, 15000000);
  const r2 = run(`bonusSim('2026', 10000000, 1).map(x => x.bonus)`);
  assert.deepEqual(r2, [7500000, 2500000, 0]);
});

test('Hotel: night audit, bentrok kamar, check-out ke faktur PBJT, okupansi/ADR', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.company.hotel = { pbjt: 10 };
    DB.customers.push({ id: 'c1', name: 'Tamu' });
    DB.hotelRooms.push({ id: 'r1', name: '101', rate: 500000 }, { id: 'r2', name: '102', rate: 600000 });
    const s = { id: 's1', guest: 'Tamu', customerId: 'c1', roomId: 'r1', checkIn: '2026-11-28', checkOut: '2026-12-02', rate: 500000, status: 'in', charges: [] };
    DB.hotelStays.push(s);
    const n1 = nightAuditCharges(s, '2026-11-29').length; s.charges.push(...nightAuditCharges(s, '2026-11-29'));
    const n2 = nightAuditCharges(s, '2026-12-05').length; s.charges.push(...nightAuditCharges(s, '2026-12-05'));
    s.charges.push({ date: '2026-11-30', kind: 'fnb', desc: 'Makan malam', amount: 200000 });
    const clash = !!stayOverlap('r1', '2026-12-01', '2026-12-03'), free = !!stayOverlap('r1', '2026-12-02', '2026-12-04');
    const ops = hotelCheckoutOps(s, '2026-12-02'); for (const o of ops) { const L = DB[o.coll], i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); }
    _ledger = null;
    const inv = DB.invoices[0], t = salesTotals(inv), bm = balancesMap(null, '2026-12-31'), St = hotelStats('2026-11');
    return { n1, n2, clash, free, sub: t.subtotal, tax: t.tax, kind: inv.taxKind, room: bm[sysAcct('hotel_room').id], oth: bm[sysAcct('hotel_other').id], pbjt: bm[sysAcct('pbjt').id], rst: DB.hotelRooms[0].status, St: [St.sold, St.avail, Math.round(St.occ * 100) / 100, St.adr] };
  })()`);
  assert.equal(r.n1, 2);
  assert.equal(r.n2, 2);
  assert.equal(r.clash, true);
  assert.equal(r.free, false);
  assert.equal(r.sub, 2200000);
  assert.equal(r.tax, 220000);
  assert.equal(r.kind, 'pbjt');
  assert.equal(r.room, 2000000);
  assert.equal(r.oth, 200000);
  assert.equal(r.pbjt, 220000);
  assert.equal(r.rst, 'dirty');
  assert.deepEqual(r.St, [3, 60, 5, 500000]);
});

test('Klinik: alergi, tagihan jasa tanpa PPN + obat mengurangi stok', () => {
  const run = ctx();
  const r = run(`(() => {
    const inv0 = sysAcct('inventory')?.id || DB.accounts.find(a => /persediaan/i.test(a.name)).id;
    DB.items.push({ id: 'd1', name: 'Amoxicillin 500 mg', type: 'inventory', price: 2000, cost: 1000, unit: 'tablet', tracking: 'lot', active: true });
    DB.journals.push({ id: 'oj', number: 'OJ', date: '2026-01-01', lines: [] });
    DB.goodsReceipts.push({ id: 'g1', date: '2026-01-05', lines: [{ itemId: 'd1', qty: 100, lots: [{ lot: 'L1', exp: '2027-01-31', qty: 60 }, { lot: 'L2', exp: '2027-06-30', qty: 40 }] }] });
    _ledger = null;
    DB.patients.push({ id: 'p1', mrn: 'RM-00001', name: 'Siti', allergies: 'amoxicillin, debu', customerId: 'cp' }); DB.customers.push({ id: 'cp', name: 'Siti' });
    const hits = allergyHits(DB.patients[0], ['d1']);
    const v = { id: 'v1', patientId: 'p1', date: '2026-12-01', services: [{ desc: 'Konsultasi', rate: 75000 }], rx: [{ itemId: 'd1', qty: 15, dose: '3x1' }] };
    for (const o of visitInvoiceOps(v)) DB[o.coll].push(o.data); _ledger = null;
    const inv = DB.invoices[0], t = salesTotals(inv), bm = balancesMap(null, '2026-12-31'), exp = drugExpiry(90, '2026-12-08');
    return { hits, total: t.total, tax: t.tax, svc: bm[sysAcct('clinic_svc').id], drug: bm[sysAcct('clinic_drug').id], oh: qtyOnHand(getItem('d1')), exp: exp.map(x => [x.lot, x.left]), status: DB.visits[0].status };
  })()`);
  assert.deepEqual(r.hits, ['Amoxicillin 500 mg']);
  assert.equal(r.total, 105000);
  assert.equal(r.tax, 0);
  assert.equal(r.svc, 75000);
  assert.equal(r.drug, 30000);
  assert.equal(r.oh, 85);
  assert.deepEqual(r.exp, [['L1', 45]]);
  assert.equal(r.status, 'billed');
});

test('Pertanian PSAK 69: biaya dikapitalisasi, nilai wajar − biaya menjual, panen ke persediaan', () => {
  const run = ctx();
  const r = run(`(() => {
    const bank = firstBank(), c = { id: 'cy1', name: 'Broiler K2', kind: 'livestock', start: '2026-10-01', units: 1000, unit: 'kg', moves: [], fvs: [], harvests: [] };
    DB.agriCycles.push(c);
    DB.journals.push(cycleJournal(c, 'cost', '2026-10-01', 6000000, bank, 'DOC'), cycleJournal(c, 'cost', '2026-10-20', 14000000, bank, 'Pakan'));
    c.moves.push({ date: '2026-10-25', type: 'mati', qty: -30 }); _ledger = null;
    const put = ops => { for (const o of ops) { const L = DB[o.coll], i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; };
    put(cycleFvOps(byId('agriCycles', 'cy1'), '2026-10-31', 1900, 20000, 1000000));
    const S1 = cycleStatus(byId('agriCycles', 'cy1'));
    put(cycleHarvestOps(byId('agriCycles', 'cy1'), '2026-11-05', 1850, 0, true));
    const S2 = cycleStatus(byId('agriCycles', 'cy1')), bm = balancesMap(null, '2026-12-31');
    return { S1: [S1.cost, S1.fv, S1.carrying, S1.heads], S2: [S2.carrying, S2.hq, Math.round(S2.unitCost)], bio: bm[sysAcct('bio_asset').id] || 0, inv: bm[sysAcct('agri_inv').id], gain: bm[sysAcct('bio_fv').id], st: byId('agriCycles', 'cy1').status, fisc: fiscRule({}, sysAcct('bio_fv')) };
  })()`);
  assert.deepEqual(r.S1, [20000000, 17000000, 37000000, 970]);
  assert.deepEqual(r.S2, [0, 1850, 10811]);
  assert.equal(r.bio, 0);
  assert.equal(r.inv, 37000000);
  assert.equal(r.gain, 17000000);
  assert.equal(r.st, 'closed');
  assert.equal(r.fisc, 'final');
});
