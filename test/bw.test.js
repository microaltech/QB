'use strict';
/* Uji Batch BW: apotek & PBF */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (!['accounts', 'warehouses', 'customers', 'vendors'].includes(k)) DB[k] = [];
    var cash = DB.accounts.find(a => a.type === 'bank').id;
    var apply = ops => { for (const o of ops) { const L = DB[o.coll]; if (o.delete) { const j = L.findIndex(x => x.id === o.id); if (j >= 0) L.splice(j, 1); continue; } const i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; _stock = null; return ops; };
    var tb = () => round2(sum(ledger(), r => num(r.dr) - num(r.cr)));
    var bal = k => acctBalance(sysAcct(k).id);
    var err = f => { try { f(); return ''; } catch (e) { return e.message; } };
    apply(indAcctOps('apotek')); apply(indAcctOps('pbf')); 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('Apotek & PBF: resep wajib untuk obat keras, HET, stok, jasa resep, register psikotropika, kedaluwarsa per lot, pemusnahan, retur ED, kepatuhan penyaluran', () => {
  const run = ctx();
  const r = run(`(() => { const C = DB.customers, V = DB.vendors; DB.company.taxRate = 11;
  const mk = (id, name, cost, price, cls, het) => ({ coll: 'items', data: { id, name, type: 'inventory', cost, price, taxable: true, active: true, tracking: 'lot', drug: { cls, het, nie: 'DKL' + id } } });
  apply([mk('PCT', 'Parasetamol 500 mg', 300, 450, 'bebas', 600), mk('AMX', 'Amoksisilin 500 mg', 800, 1200, 'keras', 1500), mk('DZP', 'Diazepam 5 mg', 500, 900, 'psiko', 1100), mk('PSE', 'Pseudoefedrin 60 mg', 400, 700, 'prekursor', 900)]);
  const bill = (id, date, lines) => ({ coll: 'bills', data: { id, number: id, date, dueDate: date, vendorId: V[0].id, taxRate: 0, currency: HOME_CUR, fxRate: 1, lines: lines.map(([itemId, qty]) => ({ itemId, qty, rate: getItem(itemId).cost, taxable: false })) } });
  apply([bill('B1', '2026-10-05', [['PCT', 1000], ['DZP', 200], ['PSE', 300]]), bill('B2', '2026-11-10', [['DZP', 100]])]);
  DB.goodsReceipts.push({ id: 'G1', number: 'G1', date: '2026-10-05', lines: [{ itemId: 'AMX', qty: 500, lots: [{ lot: 'A1', exp: '2026-12-01', qty: 200 }, { lot: 'A2', exp: '2027-09-01', qty: 300 }] }] });
  const q0 = qtyOnHand(getItem('AMX'));
  const eNoRx = err(() => rxSaleOps({ date: '2026-11-12', lines: [{ itemId: 'AMX', qty: 10, rate: 1200 }] }, { depositAcct: cash }));
  const eHet = err(() => rxSaleOps({ date: '2026-11-12', lines: [{ itemId: 'PCT', qty: 10, rate: 560 }] }, { depositAcct: cash }));
  const eStock = err(() => rxSaleOps({ date: '2026-11-12', rxNo: 'R1', doctor: 'Ani', lines: [{ itemId: 'DZP', qty: 9999, rate: 900 }] }, { depositAcct: cash }));
  const s1 = apply(rxSaleOps({ date: '2026-11-12', rxNo: '0012/XI', doctor: 'Ani', sip: 'SIP-1', patient: 'Budi', tuslah: 1000, embalase: 1500, lines: [{ itemId: 'AMX', qty: 15, rate: 1200, sig: '3 dd 1' }, { itemId: 'DZP', qty: 10, rate: 900, sig: '1 dd 1' }] }, { depositAcct: cash }));
  const rc = s1.find(o => o.coll === 'salesReceipts').data;
  apply(rxSaleOps({ date: '2026-11-20', lines: [{ itemId: 'PCT', qty: 20, rate: 450 }, { itemId: 'PSE', qty: 5, rate: 700 }] }, { depositAcct: cash }));
  apply(rxSaleOps({ date: '2026-11-25', rxNo: '0040/XI', doctor: 'Ani', patient: 'Citra', lines: [{ itemId: 'DZP', qty: 6, rate: 900 }] }, { depositAcct: cash }));
  apply(rxSaleOps({ date: '2026-12-02', rxNo: '0003/XII', doctor: 'Ani', patient: 'Budi', lines: [{ itemId: 'DZP', qty: 4, rate: 900 }] }, { depositAcct: cash }));
  const eWit = err(() => phWriteOutOps('destroy', { date: '2026-11-28', itemId: 'DZP', qty: 2 }));
  apply(phWriteOutOps('destroy', { date: '2026-11-28', itemId: 'DZP', qty: 2, witnesses: 'Apt. Rina, Dinkes', method: 'dibakar' }));
  const reg = phRegister('2026-11').map(r => [r.item.id, r.open, r.qin, r.qout, r.other, r.close, r.rxCount, r.patients]);
  const ed = phExpiring(180, '2026-12-14').map(x => [x.item.id, x.lot, x.left, x.expired, x.value]);
  const ret = apply(phWriteOutOps('return', { date: '2026-12-10', itemId: 'AMX', qty: 185, lot: 'A1', vendorId: V[0].id, ref: 'SR-1' })).at(-1).data;
  const st = apply(pbfSettleOps(byId('pbfReturns', ret.id), { date: '2026-12-14', accepted: 120000, mode: 'credit' }));
  const eSet = err(() => pbfSettleOps(byId('pbfReturns', ret.id), { date: '2026-12-14', accepted: 999999999 }));
  /* PBF audit */
  apply([{ coll: 'customers', data: { ...C[0], license: { kind: 'apotek', no: 'SIA-1', exp: '2027-12-31' } } }, { coll: 'customers', data: { ...C[1], license: { kind: 'toko', no: 'TO-1', exp: '2027-12-31' } } }, { coll: 'customers', data: { ...C[2], license: { kind: 'apotek', no: 'SIA-2', exp: '2026-06-30' } } }]);
  const inv = (id, cu, lines) => ({ coll: 'invoices', data: ind3Inv(cu, '2026-12-05', lines.map(([itemId, qty, rate]) => ({ itemId, desc: getItem(itemId).name, qty, rate, taxable: true })), { taxRate: 11, id }) });
  apply([inv('I1', C[0].id, [['AMX', 50, 1100]]), inv('I2', C[1].id, [['AMX', 10, 1100], ['PCT', 10, 400]]), inv('I3', C[2].id, [['PSE', 10, 700]]), inv('I4', C[0].id, [['PCT', 10, 560]])]);
  const audit = pbfAudit('2026-12-01', '2026-12-31').map(x => [x.d.id, x.it.id, x.kind]);
  return { q0, eNoRx, eHet, eStock, eWit, eSet, rc: [rc.lines.map(l => [l.desc, l.qty, l.rate]), salesTotals(rc)], reg, ed, ret: [ret.value, ret.qty], st: st.map(o => [o.coll, o.coll === 'pbfReturns' ? o.data.settled : (o.data.lines || []).map(l => [l.debit ?? l.rate, l.credit ?? 0])]),
    audit, bals: ['rx_fee', 'rx_destroy', 'pbf_edclaim', 'pbf_edloss'].map(k => [k, bal(k)]), tb: tb() }; })()`);
  assert.equal(r.q0, 500);
  assert.match(r.eNoRx, /resep dokter/); assert.match(r.eHet, /melebihi HET/); assert.match(r.eStock, /hanya 300/); assert.match(r.eWit, /saksi/); assert.match(r.eSet, /maksimal/);
  assert.deepEqual(r.rc[0], [['Amoksisilin 500 mg (3 dd 1)', 15, 1200], ['Diazepam 5 mg (1 dd 1)', 10, 900], ['Jasa resep: tuslah 2 R/ + embalase', 1, 3500]]);
  assert.deepEqual([r.rc[1].dpp, r.rc[1].tax, r.rc[1].total], [30500, 3355, 33855]);
  assert.deepEqual(r.reg, [['DZP', 200, 100, 16, -2, 282, 2, 2], ['PSE', 300, 0, 5, 0, 295, 1, 1]]);
  assert.deepEqual(r.ed, [['AMX', 'A1', 185, true, 148000]]);
  assert.deepEqual(r.ret, [148000, 185]);
  assert.deepEqual(r.st[0], ['vendorCredits', [[120000, 0]]]); assert.deepEqual(r.st[1], ['journals', [[28000, 0], [0, 28000]]]);
  assert.deepEqual(r.audit, [['I2', 'AMX', 'toko'], ['I3', 'PSE', 'nolic'], ['I4', 'PCT', 'het']]);
  assert.deepEqual(Object.fromEntries(r.bals), { rx_fee: 7500, rx_destroy: 1000, pbf_edclaim: 0, pbf_edloss: 28000 });
  assert.equal(r.tb, 0);
});
