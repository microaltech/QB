'use strict';
/* Uji Batch BA: amil zakat PSAK 109, BUMDes, emisi karbon */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (k !== 'accounts' && k !== 'warehouses' && k !== 'classes') DB[k] = [];
    var put = ops => { for (const o of ops) { const L = DB[o.coll]; const i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; };
    for (const k of ['zis', 'bumdes']) put(indAcctOps(k)); DB.company.industries = { zis: true, bumdes: true };
    var bank = DB.accounts.find(a => a.type === 'bank').id; var tb = () => round2(sum(ledger(), x => x.dr - x.cr)); 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('ZIS: penerimaan per dana, hak amil maks 1/8, penyaluran per asnaf, perubahan dana & ACR', () => {
  const run = ctx();
  const r = run(`(() => {
    const T = (o) => put(zisOps({ id: uid(), acct: bank, ...o }));
    T({ number: 'BSZ-1', date: '2026-03-01', kind: 'in', fund: 'zakat', name: 'A', amount: 10000000 });
    T({ number: 'BSZ-2', date: '2026-03-02', kind: 'in', fund: 'infak', name: 'B', amount: 2000000 });
    T({ number: 'BSZ-3', date: '2026-03-03', kind: 'in', fund: 'nonhalal', sub: 'Jasa giro', amount: 50000 });
    const amil = zisAmilOps('2026-03-01', '2026-03-31', { amilZakat: 20, amilInfak: 10 }); put(amil);
    const again = zisAmilOps('2026-03-01', '2026-03-31').length;
    T({ number: 'SLR-1', date: '2026-03-10', kind: 'out', fund: 'zakat', asnaf: 'fakir', name: 'C', program: 'Sembako', amount: 6000000 });
    T({ number: 'SLR-2', date: '2026-03-11', kind: 'out', fund: 'infak', asnaf: 'miskin', name: 'D', amount: 1000000 });
    const C = Object.fromEntries(zisChanges('2026-03-01', '2026-03-31').map(c => [c.k, [c.open, c.in, c.amil, c.out, c.close]]));
    return { amil: amil[1].data.amount, z: amil[1].data.zakat, again, C, acr: zisAcr('2026-03-01', '2026-03-31'), tb: tb() };
  })()`);
  assert.equal(r.z, 1250000); // dibatasi 12,5%
  assert.equal(r.amil, 1450000);
  assert.equal(r.again, 0);
  assert.deepEqual(r.C.zakat, [0, 10000000, 1250000, 6000000, 2750000]);
  assert.deepEqual(r.C.infak, [0, 2000000, 200000, 1000000, 800000]);
  assert.deepEqual(r.C.amil, [0, 1450000, 0, 0, 1450000]);
  assert.deepEqual(r.C.nonhalal, [0, 50000, 0, 0, 50000]);
  assert.equal(r.acr.ratio, 58.3);
  assert.equal(r.acr.label, 'Cukup efektif');
  assert.equal(r.tb, 0);
});

test('BUMDes: laba per unit lokasi, pembagian hasil usaha sesuai persentase, PADes', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.classes.push({ id: 'u1', name: 'Unit Air', kind: 'location', active: true }, { id: 'u2', name: 'Unit Wisata', kind: 'location', active: true });
    DB.company.bumdes = { units: ['u1', 'u2'], split: [['PADes', 40, 'bd_pades'], ['Cadangan', 30, 'bd_reserve'], ['Insentif', 15, 'bd_shu_other'], ['Sosial', 15, 'bd_shu_other']] };
    const inc = DB.accounts.find(a => a.type === 'income').id, exp = DB.accounts.find(a => a.type === 'expense').id;
    const J = (loc, a, b, v) => put([{ coll: 'journals', data: { id: uid(), number: uid(), date: '2026-05-01', memo: '', lines: [{ acct: a, debit: v, locationId: loc }, { acct: b, credit: v, locationId: loc }] } }]);
    J('u1', bank, inc, 5000000); J('u1', exp, bank, 2000000); J('u2', bank, inc, 1000000); J('u2', exp, bank, 1500000); J('', exp, bank, 300000);
    put([{ coll: 'journals', data: i7J('2026-01-05', 'modal', [{ acct: bank, debit: 10000000 }, { acct: i7S('bd_cap_desa'), credit: 10000000 }]) }]);
    const U = bdUnitPl('2026-01-01', '2026-12-31').map(u => [u.name, u.net]);
    const net = sum(U, u => u[1]), ops = bdShuOps('2026', net); put(ops);
    return { U, net, lines: ops[1].data.lines.map(l => l.amount), pades: acctBalance(i7S('bd_pades')), res: acctBalance(i7S('bd_reserve')), cap: acctBalance(i7S('bd_cap_desa')), tb: tb() };
  })()`);
  assert.deepEqual(r.U, [['Unit Air', 3000000], ['Unit Wisata', -500000], ['Umum / kantor pusat BUMDes', -300000]]);
  assert.equal(r.net, 2200000);
  assert.deepEqual(r.lines, [880000, 660000, 330000, 330000]);
  assert.equal(r.pades, 880000);
  assert.equal(r.res, 660000);
  assert.equal(r.cap, 10000000);
  assert.equal(r.tb, 0);
});

test('emisi: liter armada, catatan manual, estimasi belanja tanpa hitung ganda BBM armada', () => {
  const run = ctx();
  const r = run(`(() => {
    const fuel = sysAcct('fuel')?.id || DB.accounts.find(a => a.type === 'expense').id;
    const elec = DB.accounts.find(a => a.type === 'expense' && a.id !== fuel).id;
    DB.company.emission = { map: { [fuel]: 'solar', [elec]: 'listrik' }, fleetFuel: 'solar', acts: { solar: { factor: 2.68, price: 6800 }, listrik: { factor: 0.87, price: 1450 } } };
    const J = (a, v, d) => put([{ coll: 'journals', data: { id: uid(), number: uid(), date: d, memo: '', lines: [{ acct: a, debit: v }, { acct: bank, credit: v }] } }]);
    J(fuel, 1360000, '2026-04-05'); J(elec, 1450000, '2026-04-30');
    DB.vehicleLogs.push({ id: 'v1', kind: 'fuel', date: '2026-04-06', liters: 100, cost: 680000 });
    DB.emissionLogs.push({ id: 'm1', date: '2026-04-20', act: 'lpg', qty: 10 });
    const E = emissions('2026-04-01', '2026-04-30');
    return { rows: E.rows.map(r => [r.act, Math.round(r.qty * 100) / 100, Math.round(r.kg * 100) / 100, r.scope]), s1: Math.round(E.s1 * 1000) / 1000, s2: Math.round(E.s2 * 1000) / 1000 };
  })()`);
  // solar: 100 L armada + (1.360.000 − 680.000)/6.800 = 100 L estimasi
  assert.deepEqual(r.rows.find(x => x[0] === 'solar'), ['solar', 200, 536, 1]);
  assert.deepEqual(r.rows.find(x => x[0] === 'listrik'), ['listrik', 1000, 870, 2]);
  assert.deepEqual(r.rows.find(x => x[0] === 'lpg'), ['lpg', 10, 29.8, 1]);
  assert.equal(r.s1, 0.566);
  assert.equal(r.s2, 0.87);
});
