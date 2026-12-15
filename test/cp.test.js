'use strict';
/* Uji Batch CP: rumah produksi film & label musik */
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
    apply(indAcctOps('film')); apply(indAcctOps('label')); DB.company.taxRate = 11; 0`, c);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, c)) ?? 'null');
}


test('Film: biaya dikapitalisasi vs P&A, investor, rilis, amortisasi metode pendapatan, revisi estimasi, bagi hasil (recoup modal lalu laba); label: uang muka + PPh, rekaman recoupable, laporan royalti per platform, pencipta + PPh 23', () => {
  const run = ctx();
  const r = run(`(() => { const C = DB.customers, V = DB.vendors, F = () => byId('flmFilms', fid);
  const fid = apply(flmNewOps({ title: 'Langit Senja', budget: { pra: 100e6, prod: 800e6, pasca: 100e6, pa: 200e6 } }))[0].data.id;
  for (const [k, a] of [['pra', 100e6], ['prod', 850e6], ['pasca', 50e6], ['pa', 120e6]]) apply(flmCostOps(F(), { date: '2026-06-01', kind: k, vendorId: V[0].id, amount: a }));
  apply(flmInvestOps(F(), { date: '2026-05-01', vendorId: V[0].id, amount: 400e6, pct: 30, bank: cash }));
  apply(flmInvestOps(F(), { date: '2026-05-01', vendorId: V[1].id, amount: 100e6, pct: 10, bank: cash }));
  const eInv = err(() => flmInvestOps(F(), { date: '2026-05-01', vendorId: V[2].id, amount: 1, pct: 70, bank: cash }));
  const eRev0 = err(() => flmRevOps(F(), { date: '2026-08-01', channel: 'bioskop', customerId: C[0].id, gross: 1 })), eRel = err(() => flmReleaseOps(F(), { date: '2026-08-01', ultimate: '' }));
  apply(flmReleaseOps(F(), { date: '2026-08-01', ultimate: 2.5e9 }));
  const eCost = err(() => flmCostOps(F(), { date: '2026-08-02', kind: 'prod', vendorId: V[0].id, amount: 1 }));
  const r1 = apply(flmRevOps(F(), { date: '2026-09-30', channel: 'bioskop', customerId: C[0].id, gross: 3e9, pct: '' })); const inv1 = salesTotals(r1[0].data).total;
  apply(flmRevOps(F(), { date: '2026-11-01', channel: 'ott', customerId: C[1].id, gross: 500e6 }));
  const eUlt = err(() => flmUltimateOps(F(), { date: '2026-11-15', ultimate: 1.9e9 }));
  apply(flmUltimateOps(F(), { date: '2026-11-15', ultimate: 2.2e9 }));
  apply(flmRevOps(F(), { date: '2026-12-01', channel: 'tv', customerId: C[2].id, gross: 300e6 }));
  const revs = F().revs.map(x => [x.net, x.amort, x.invShare]), invs = F().investors.map(i => [i.recouped, i.profit]);
  apply(flmPayOps(V[0].id, { date: '2026-12-10', bank: cash })); const ePayF = err(() => flmPayOps(V[0].id, { date: '2026-12-10', bank: cash }));
  const fs = flmStats(), film = ['fp_asset', 'fp_fund', 'fp_inv_pay', 'fp_rev', 'fp_amort', 'fp_share', 'fp_promo'].map(bal);
  /* Label */
  const aA = apply(lbrArtistOps({ vendorId: V[2].id, stage: 'Rara', pct: 20, wht: 'pph21' }))[0].data.id, aB = apply(lbrArtistOps({ vendorId: V[3].id, stage: 'Band Lima', pct: 25, wht: 'pph23' }))[0].data.id;
  const eArt = err(() => lbrArtistOps({ vendorId: V[2].id, pct: 10 })), A = id => byId('lbrArtists', id);
  const adv = apply(lbrAdvanceOps(A(aA), { date: '2026-10-01', amount: 10e6, bank: cash }))[0].data.lines.map(l => round2(l.debit - l.credit));
  apply(lbrRecordOps(A(aA), { date: '2026-10-05', vendorId: V[4].id, amount: 6e6, recoup: true }));
  apply(lbrRecordOps(A(aA), { date: '2026-10-05', vendorId: V[4].id, amount: 4e6, kind: 'video' }));
  apply(lbrRecordOps(A(aB), { date: '2026-10-05', vendorId: V[4].id, amount: 2e6, recoup: true }));
  const t1 = apply(lbrTrackOps({ isrc: 'idabc2600001', title: 'Pelangi', artistId: aA, pubVendorId: V[5].id, pubPct: 10, pubWht: 'pph23' }))[0].data.id;
  const t2 = apply(lbrTrackOps({ isrc: 'IDABC2600002', title: 'Hujan', artistId: aA }))[0].data.id;
  const t3 = apply(lbrTrackOps({ isrc: 'IDABC2600003', title: 'Jalan', artistId: aB, pubVendorId: V[5].id, pubPct: 10, pubWht: 'pph23' }))[0].data.id;
  const eIsrc = err(() => lbrTrackOps({ isrc: 'IDABC2600001', title: 'X', artistId: aA }));
  const s1 = apply(lbrStatementOps({ date: '2026-12-05', period: '2026-11', customerId: C[0].id, lines: [{ trackId: t1, platform: 'Spotify', streams: 1e6, amount: 30e6 }, { trackId: t1, platform: 'YouTube Music', streams: 5e5, amount: 10e6 }, { trackId: t2, platform: 'Spotify', streams: 2e5, amount: 10e6 }, { trackId: t3, platform: 'Spotify', streams: 4e5, amount: 12e6 }, { trackId: t3, platform: 'Apple Music', streams: '', amount: '' }] })).pop().data;
  const eSt = err(() => lbrStatementOps({ date: '2026-12-05', period: '2026-11', customerId: C[0].id, lines: [{ trackId: t1, platform: 'Spotify', amount: 1 }] }));
  const s2 = apply(lbrStatementOps({ date: '2026-12-14', period: '2026-12', customerId: C[0].id, lines: [{ trackId: t1, platform: 'Spotify', streams: 6e5, amount: 18e6 }] })).pop().data;
  apply(lbrPayOps(V[5].id, { date: '2026-12-15', bank: cash }));
  const pph = DB.journals.filter(j => j.lbrStatementId || j.lbrArtistId).flatMap(j => j.lines).reduce((m, l) => { const k = l.acct === sysAcct('pph23').id ? 'pph23' : l.acct === sysAcct('pph21').id ? 'pph21' : ''; if (k) m[k] = round2((m[k] || 0) + l.credit - l.debit); return m; }, {});
  const ls = lbrStats();
  return { eInv, eRev0, eRel, eCost, inv1, revs, invs, eUlt, ePayF, fs: [fs.films, fs.released, fs.asset, fs.rev, fs.amort, fs.fund, fs.owed], film, eArt, adv, eIsrc,
    s1: [s1.total, s1.streams, s1.lines.length, s1.artists.map(a => [a.royalty, a.advRec, a.recRec, a.payable, a.wht]), s1.pubs.map(p => [p.gross, p.wht])], eSt, s2: s2.artists.map(a => [a.royalty, a.advRec, a.recRec, a.payable]),
    plat: lbrPlatforms('2026-11').map(p => [p.platform, p.streams, p.amount, p.perK]), pph, ls: [ls.artists, ls.tracks, ls.rev, ls.streams, ls.unrecAdv, ls.unrecRec, ls.owed],
    label: ['lb_adv', 'lb_pay', 'lb_rev', 'lb_rec', 'lb_roy'].map(bal), isrc: DB.lbrTracks[0].isrc, tb: tb() }; })()`);
  assert.match(r.eInv, /110% melebihi/); assert.match(r.eRev0, /belum dirilis/); assert.match(r.eRel, /ultimate/); assert.match(r.eCost, /sudah dirilis/);
  assert.equal(r.inv1, 1500000000);
  assert.deepEqual(r.revs, [[1500000000, 600000000, 600000000], [500000000, 200000000, 200000000], [300000000, 200000000, 120000000]]);
  assert.deepEqual(r.invs, [[400000000, 290000000], [100000000, 130000000]]); assert.match(r.eUlt, /lebih besar/); assert.match(r.ePayF, /Tidak ada/);
  assert.deepEqual(r.fs, [1, 1, 0, 2300000000, 1000000000, 0, 230000000]);
  assert.deepEqual(r.film, [0, 0, 230000000, 2300000000, 1000000000, 420000000, 120000000]);
  assert.match(r.eArt, /kontrak aktif/); assert.deepEqual(r.adv, [10000000, -9750000, -250000]); assert.match(r.eIsrc, /sudah terdaftar/);
  assert.deepEqual(r.s1, [62000000, 2100000, 4, [[10000000, 10000000, 0, 0, 0], [3000000, 0, 2000000, 1000000, 150000]], [[5200000, 780000]]]);
  assert.match(r.eSt, /sudah dicatat/); assert.deepEqual(r.s2, [[3600000, 0, 3600000, 0]]);
  assert.deepEqual(r.plat, [['Spotify', 1600000, 52000000, 32500], ['YouTube Music', 500000, 10000000, 20000]]);
  assert.deepEqual(r.pph, { pph21: 250000, pph23: 1200000 }); assert.deepEqual(r.ls, [2, 3, 80000000, 2700000, 0, 2400000, 850000]);
  assert.deepEqual(r.label, [0, 850000, 80000000, 12000000, 18000000]); assert.equal(r.isrc, 'IDABC2600001'); assert.equal(r.tb, 0);
});
