'use strict';
/* Uji Batch AG: pemisahan tugas, kinerja pemasok, perjanjian kerangka, polis asuransi */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (k !== 'accounts') DB[k] = []; _ledger = null; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('SoD: konflik hak akses per peran dan konflik nyata dari riwayat pembuat dokumen', () => {
  const run = ctx();
  const r = run(`(() => {
    const users = [
      { id: 'a', name: 'Admin', role: 'admin' },
      { id: 'b', name: 'Budi', role: 'staff', perms: { purchases: 'edit', banking: 'edit' } },
      { id: 'c', name: 'Citra', role: 'viewer' },
    ];
    const rc = sodRoleConflicts(users).map(x => [x.u.id, x.hits.map(h => h.k)]);
    DB.vendors.push({ id: 'v', name: 'PT Baru', created: '2026-03-01T08:00:00Z' });
    DB.bills.push({ id: 'b1', number: 'B1', date: '2026-03-02', vendorId: 'v', lines: [{ desc: 'x', qty: 1, rate: 100 }], approvals: [{ byId: 'b' }] });
    DB.billPayments.push({ id: 'p1', number: 'P1', date: '2026-03-05', vendorId: 'v', amount: 100, applied: [{ docId: 'b1', amount: 100 }] });
    DB.employees.push({ id: 'e', name: 'Hantu' });
    DB.payruns.push({ id: 'r1', number: 'PR1', date: '2026-03-25', lines: [{ employeeId: 'e' }] });
    const actors = { 'vendors:v': { c: 'b' }, 'bills:b1': { c: 'b' }, 'billPayments:p1': { c: 'b' }, 'employees:e': { c: 'b' }, 'payruns:r1': { c: 'b' } };
    const act = sodActual(actors).map(x => x.kind + ':' + x.uid).sort();
    const none = sodActual({ 'bills:b1': { c: 'b' }, 'billPayments:p1': { c: 'c' } }).map(x => x.kind);
    return { rc, act, none };
  })()`);
  const m = Object.fromEntries(r.rc);
  assert.deepEqual(m.a, []);
  assert.ok(m.b.includes('p2p'));
  assert.deepEqual(m.c, []);
  assert.deepEqual(r.act, ['ghost:b', 'newvendor:b', 'selfappr:b', 'selfpay:b']);
  assert.deepEqual(r.none, ['selfappr']);
});

test('kinerja pemasok: tepat waktu, kelengkapan, retur & selisih harga membentuk nilai', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.vendors.push({ id: 'v', name: 'Pemasok A' }, { id: 'w', name: 'Pemasok B' });
    DB.items.push({ id: 'i', name: 'Barang', type: 'inventory', cost: 100 });
    DB.purchaseOrders.push({ id: 'po1', number: 'PO1', date: '2026-02-01', dueDate: '2026-02-05', vendorId: 'v', lines: [{ itemId: 'i', qty: 10, rate: 100 }] });
    DB.goodsReceipts.push({ id: 'g1', number: 'G1', date: '2026-02-04', poId: 'po1', vendorId: 'v', lines: [{ itemId: 'i', qty: 10, cost: 100, poLine: 0 }] });
    DB.bills.push({ id: 'b1', number: 'B1', date: '2026-02-04', vendorId: 'v', poId: 'po1', lines: [{ itemId: 'i', qty: 10, rate: 100 }] });
    DB.purchaseOrders.push({ id: 'po2', number: 'PO2', date: '2026-02-01', dueDate: '2026-02-05', vendorId: 'w', lines: [{ itemId: 'i', qty: 10, rate: 100 }] });
    DB.goodsReceipts.push({ id: 'g2', number: 'G2', date: '2026-02-20', poId: 'po2', vendorId: 'w', lines: [{ itemId: 'i', qty: 5, cost: 110, poLine: 0 }] });
    DB.bills.push({ id: 'b2', number: 'B2', date: '2026-02-20', vendorId: 'w', poId: 'po2', lines: [{ itemId: 'i', qty: 5, rate: 110 }] });
    DB.vendorCredits.push({ id: 'vc', number: 'VC', date: '2026-02-25', vendorId: 'w', lines: [{ itemId: 'i', qty: 1, rate: 55 }] });
    const S = vendorScores('2026-01-01', '2026-12-31');
    return S.map(x => ({ n: x.v.name, ot: x.ot, fill: x.fill, ret: x.ret, pv: x.pv, score: x.score, grade: x.grade, lead: x.lead }));
  })()`);
  const a = r.find(x => x.n === 'Pemasok A'), b = r.find(x => x.n === 'Pemasok B');
  assert.deepEqual([a.ot, a.fill, a.ret, a.pv, a.score, a.grade, a.lead], [100, 100, 0, 0, 100, 'A', 3]);
  assert.equal(b.ot, 0);
  assert.equal(b.fill, 50);
  assert.equal(b.ret, 10);
  assert.equal(b.pv, 10);
  // 0×40 + 50×20 + 50×25 + 50×15 = 3000 / 100
  assert.equal(b.score, 30);
  assert.equal(b.grade, 'E');
});

test('perjanjian kerangka: pemakaian nilai, kuantitas, harga menyimpang, status', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.vendors.push({ id: 'v', name: 'Pemasok' });
    DB.items.push({ id: 'i', name: 'Semen', type: 'inventory' });
    const a = { id: 'ag', number: 'PK-1', kind: 'purchase', partyId: 'v', start: '2026-01-01', end: '2026-12-31', cap: 10000, notice: 30, lines: [{ itemId: 'i', price: 100 }] };
    DB.agreements.push(a);
    DB.bills.push({ id: 'b1', number: 'B1', date: '2026-03-01', vendorId: 'v', agreementId: 'ag', lines: [{ itemId: 'i', qty: 50, rate: 100 }] });
    DB.bills.push({ id: 'b2', number: 'B2', date: '2026-04-01', vendorId: 'v', agreementId: 'ag', lines: [{ itemId: 'i', qty: 42, rate: 105 }] });
    const s1 = agStatus(a, '2026-06-01');
    const s2 = agStatus(a, '2026-12-15');
    DB.bills.push({ id: 'b3', number: 'B3', date: '2026-05-01', vendorId: 'v', agreementId: 'ag', lines: [{ itemId: 'i', qty: 10, rate: 100 }] });
    const s3 = agStatus(a, '2026-06-01');
    return { s1: [s1.used, s1.pct, s1.remain, s1.qty.i, s1.priceOff.length, s1.st.key], s2: s2.st.key, s3: s3.st.key, s4: agStatus(a, '2027-01-02').st.key };
  })()`);
  assert.deepEqual(r.s1, [9410, 94.1, 590, 92, 1, 'partial']);
  assert.equal(r.s2, 'partial');
  assert.equal(r.s3, 'overdue');
  assert.equal(r.s4, 'closed');
});

test('asuransi: nilai pertanggungan dibagi proporsional ke aset, under-insurance, status polis', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.assets.push({ id: 'x', name: 'Gedung', cost: 600, date: '2026-01-01', life: 20 }, { id: 'y', name: 'Mesin', cost: 400, date: '2026-01-01', life: 8 }, { id: 'z', name: 'Mobil', cost: 300, date: '2026-01-01', life: 8 }, { id: 't', name: 'Tanah', cost: 900, date: '2026-01-01' });
    DB.policies.push({ id: 'p', number: 'POL-1', kind: 'par', start: '2026-01-01', end: '2026-12-31', sumInsured: 700, assetIds: ['x', 'y'], paid: true });
    DB.policies.push({ id: 'q', number: 'POL-2', kind: 'mv', start: '2026-01-01', end: '2026-12-20', sumInsured: 300, assetIds: ['z'] });
    const c = insCoverage('2026-12-07');
    return { cov: c.map(x => [x.a.id, x.si, x.flag]), st: [insStatus(DB.policies[0], '2026-06-01').key, insStatus(DB.policies[0], '2026-12-07').key, insStatus(DB.policies[1], '2026-06-01').key, insStatus(DB.policies[0], '2027-01-05').key] };
  })()`);
  assert.deepEqual(r.cov, [['x', 420, 'under'], ['y', 280, 'under'], ['z', 300, 'ok']]);
  assert.deepEqual(r.st, ['open', 'partial', 'overdue', 'closed']);
});
