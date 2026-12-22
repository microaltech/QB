'use strict';
/* Uji Batch BM: audit internal, kartu kredit korporat */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

function ctx() {
  const c = makeContext();
  vm.runInContext(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); for (const k of ALL_COLLECTIONS) if (!['accounts', 'warehouses', 'employees'].includes(k)) DB[k] = [];
    var A = t => DB.accounts.find(a => a.type === t).id, cash = A('bank');
    var apply = ops => { for (const o of ops) { const L = DB[o.coll]; if (o.delete) { const j = L.findIndex(x => x.id === o.id); if (j >= 0) L.splice(j, 1); continue; } const i = L.findIndex(x => x.id === o.data.id); if (i >= 0) L[i] = o.data; else L.push(o.data); } _ledger = null; return ops; };
    var tb = () => round2(sum(ledger(), r => num(r.dr) - num(r.cr))); 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}

test('Audit internal: usulan rencana dari risiko, telaah berjenjang, syarat selesai, statistik', () => {
  const run = ctx();
  const r = run(`(() => {
    DB.risks.push({ id: 'r1', number: 'R-01', title: 'Kecurangan pengadaan', cat: 'fraud', L: 4, I: 4, rL: 3, rI: 4, status: 'open' },
      { id: 'r2', number: 'R-02', title: 'Salah saji persediaan', cat: 'fin', L: 3, I: 3, rL: 2, rI: 3, status: 'open' },
      { id: 'r3', number: 'R-03', title: 'Risiko kecil', cat: 'ops', L: 1, I: 2, rL: 1, rI: 2, status: 'open' },
      { id: 'r4', number: 'R-04', title: 'Sudah diaudit', cat: 'it', L: 4, I: 4, rL: 4, rI: 4, status: 'open' });
    DB.iaEngagements.push({ id: 'old', number: 'IA-2026-01', year: 2026, title: 'TI', status: 'done', riskIds: ['r4'], reportDate: '2026-06-30', workpapers: [] });
    const S = iaPlanSuggestions(2027, '2026-12-01').map(x => [x.r.id, x.s, x.cycle]);
    const e = { id: 'e1', number: 'IA-2027-01', year: 2027, title: 'Pengadaan', status: 'fieldwork', riskIds: ['r1'], workpapers: [{ id: 'w1', title: 'Uji otorisasi', preparedBy: 'Ani', hours: 6 }, { id: 'w2', title: 'Uji vendor', preparedBy: 'Budi', hours: 4 }] };
    DB.iaEngagements.push(e);
    const S2 = iaPlanSuggestions(2027, '2027-08-01').map(x => x.r.id);
    let self = ''; try { iaWpSignoff(e, 'w1', 'Ani'); } catch (x) { self = x.message; }
    const c0 = iaCloseCheck(e);
    let e2 = iaWpSignoff(e, 'w1', 'Budi'); e2 = iaWpSignoff(e2, 'w2', 'Ani'); e2.opinion = 'improve'; apply([{ coll: 'iaEngagements', data: e2 }]);
    DB.iaFindings.push({ id: 'f1', engagementId: 'e1', number: 'T-01', title: 'PO tanpa persetujuan', rating: 'high', date: '2027-02-01', dueDate: '2027-03-01', status: 'open' });
    const c1 = iaCloseCheck(e2);
    DB.iaFindings[0].response = 'Akan diperbaiki';
    const c2 = iaCloseCheck(e2);
    DB.iaFindings.push({ id: 'f2', engagementId: 'e1', number: 'T-02', title: 'Vendor ganda', rating: 'low', date: '2027-02-01', dueDate: '2027-05-01', status: 'closed', closedDate: '2027-02-21' });
    DB.iaEngagements[1] = { ...DB.iaEngagements[1], status: 'done' };
    const st = iaStats(2027, '2027-04-01');
    return { S, S2, self, c0, c1, c2, st, fs: [iaFindStatus(DB.iaFindings[0], '2027-04-01'), iaFindStatus(DB.iaFindings[0], '2027-02-15'), iaFindStatus(DB.iaFindings[1])] };
  })()`);
  // r1 residual 12 (tahunan), r2 residual 6 (dua tahunan); r3 < 5 tidak; r4 diaudit Juni 2026 (< 12 bulan)
  assert.deepEqual(r.S, [['r1', 12, 'tahunan'], ['r2', 6, 'dua tahunan']]);
  // Agustus 2027: r4 sudah > 365 hari dari audit terakhir → masuk lagi; r1 sudah direncanakan di 2027 → keluar
  assert.ok(r.S2.includes('r4') && !r.S2.includes('r1'));
  assert.match(r.self, /berbeda/);
  assert.ok(r.c0.some(x => /belum ditelaah/.test(x)) && r.c0.some(x => /Simpulan/.test(x)));
  assert.deepEqual(r.c1, ['1 temuan belum ada tanggapan manajemen']);
  assert.deepEqual(r.c2, []);
  assert.deepEqual([r.st.planned, r.st.done, r.st.findings, r.st.open, r.st.overdue, r.st.high, r.st.avgClose, r.st.hours], [1, 1, 2, 1, 1, 1, 20, 10]);
  assert.deepEqual(r.fs, ['overdue', 'open', 'closed']);
});

test('Kartu korporat: impor CSV, pelanggaran kebijakan, klaim ganda, jurnal & pembayaran', () => {
  const run = ctx();
  const r = run(`(() => {
    const emp = DB.employees[0], exp = A('expense'), ccA = DB.accounts.find(a => a.type === 'cc').id;
    DB.company.cardCatMap = { hotel: exp };
    const card = { id: 'k1', holder: emp.name, employeeId: emp.id, last4: '1234', limitTxn: 2000000, limitMonth: 5000000, blocked: 'hiburan', acct: ccA };
    DB.corpCards.push(card);
    const csv = 'Tanggal;Merchant;Jumlah;Kategori\\n02/11/2026;Hotel Santika;1.250.000;Hotel\\n2026-11-03;Toko ABC;1.500.000;ATK\\n2026-11-03;Toko ABC;1.500.000,00;ATK\\n03/11/2026;toko abc;900.000;ATK\\n07/11/2026;Karaoke X;800.000;Hiburan\\n10/11/2026;Maskapai;2.500.000;Tiket';
    const L = kkParseStatement(csv, 'k1');
    apply(L.map(t => ({ coll: 'cardTxns', data: t })));
    const again = kkParseStatement(csv, 'k1').length;
    DB.expenseClaims.push({ id: 'c1', number: 'KB-1', date: '2026-11-04', employeeId: emp.id, status: 'paid', lines: [{ acct: exp, desc: 'Hotel', amount: 1250000 }] });
    const T = DB.cardTxns, by = m => T.find(t => t.merchant === m);
    by('Hotel Santika').receipt = 'S-1';
    const V = kkViolations(card, '2026-11-20');
    const vv = Object.fromEntries(T.map(t => [t.merchant + ' ' + t.amount, (V[t.id] || []).sort()]));
    // bukukan: hotel (akun dari peta kategori) + karaoke sebagai pribadi
    by('Karaoke X').status = 'personal';
    const post = T.filter(t => t.merchant === 'Hotel Santika' || t.status === 'personal');
    apply(kkPostOps(card, post, '2026-11-30'));
    const bal = acctBalance(ccA), empR = acctBalance(sysAcct('emp_loan').id), st = DB.cardTxns.map(t => t.status).sort();
    let noAcct = ''; try { kkPostOps(card, [T.find(t => t.merchant === 'Toko ABC')], '2026-11-30'); } catch (x) { noAcct = x.message; }
    apply(kkPayOps(card, { date: '2026-12-05', amount: 2050000, acct: cash }));
    return { n: L.length, again, acct: L.map(t => !!t.acct), amts: L.map(t => t.amount), vv, bal, empR, st, noAcct, bal2: acctBalance(ccA), pays: DB.corpCards[0].payments.length, tb: tb() };
  })()`);
  // baris ke-3 duplikat persis (tanggal|jumlah|merchant) dilewati; 1.500.000,00 → 1500000
  assert.equal(r.n, 5);
  assert.equal(r.again, 0);
  assert.deepEqual(r.amts, [1250000, 1500000, 900000, 800000, 2500000]);
  assert.deepEqual(r.acct, [true, false, false, false, false]);
  assert.deepEqual(r.vv['Hotel Santika 1250000'], ['dup_claim']);
  assert.deepEqual(r.vv['Toko ABC 1500000'], ['limit_month', 'no_receipt', 'split'].filter(k => k !== 'limit_month'));
  assert.deepEqual(r.vv['toko abc 900000'], ['no_receipt', 'split']);
  assert.deepEqual(r.vv['Karaoke X 800000'], ['blocked', 'no_receipt', 'weekend']);
  assert.deepEqual(r.vv['Maskapai 2500000'], ['limit_month', 'limit_txn', 'no_receipt']);
  assert.equal(r.bal, 2050000);
  assert.equal(r.empR, 800000);
  assert.deepEqual(r.st, ['new', 'new', 'new', 'personal-posted', 'posted']);
  assert.match(r.noAcct, /Akun belum dipilih/);
  assert.equal(r.bal2, 0);
  assert.equal(r.pays, 1);
  assert.equal(r.tb, 0);
});
