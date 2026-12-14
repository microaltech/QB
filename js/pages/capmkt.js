/* =========================================================
   Batch BT — Pasar modal
   1. Manajer investasi: reksa dana kelolaan dengan NAB harian (aset bruto − imbalan MI & bank kustodian terutang),
      NAB per unit, pembelian & penjualan kembali unit penyertaan pada NAB/UP hari itu, imbalan pengelolaan diakru
      harian sebagai pendapatan MI, penagihan bulanan dengan PPN, trailer fee agen penjual (APERD) dengan PPh 23,
      kinerja reksa dana per periode
   2. Perusahaan efek (broker): transaksi beli/jual nasabah per lot, komisi + PPN, pungutan bursa, PPh final 0,1% atas
      penjualan saham, posisi piutang/utang nasabah & lembaga kliring, penyelesaian T+2 (hari kerja), setoran pungutan &
      PPh final, portofolio per nasabah
   ========================================================= */
Object.assign(IND_MODS, {
  mi: ['Manajer investasi', 'Reksa dana kelolaan: NAB harian, unit penyertaan, pembelian & penjualan kembali, imbalan pengelolaan & kustodian, penagihan imbalan dengan PPN, trailer fee agen penjual.', '#/mi'],
  broker: ['Perusahaan efek (broker)', 'Transaksi saham nasabah: komisi, PPN, pungutan bursa, PPh final 0,1% penjualan, piutang/utang nasabah & KPEI, penyelesaian T+2, portofolio nasabah.', '#/broker'],
});
Object.assign(IND_ACCTS, {
  mi: [['1-1197', 'Piutang Imbalan Pengelolaan Reksa Dana', 'oca', 'mif_rec'], ['4-4630', 'Pendapatan Imbalan Jasa Pengelolaan Investasi', 'income', 'mif_fee'], ['6-6829', 'Beban Imbalan Agen Penjual Efek Reksa Dana', 'expense', 'mif_agent']],
  broker: [['1-1198', 'Piutang Nasabah', 'oca', 'bkr_crec'], ['2-2463', 'Utang Nasabah', 'ocl', 'bkr_cpay'], ['1-1191', 'Piutang (Utang) Lembaga Kliring dan Penjaminan', 'oca', 'bkr_kpei'], ['4-4631', 'Pendapatan Komisi Perantara Perdagangan Efek', 'income', 'bkr_comm'], ['2-2464', 'Utang Pungutan Bursa', 'ocl', 'bkr_levy'], ['2-2465', 'Utang PPh Final Penjualan Saham', 'ocl', 'bkr_pph']],
});
const cmA = k => sysAcct(k)?.id || '';
const cmJ = (date, memo, lines, extra = {}, alloc) => ({ id: uid(), number: (alloc || numberAllocator())('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });
const cmR4 = x => Math.round(x * 10000) / 10000;

/* ---------- 1. Manajer investasi ---------- */
const MIF_TYPE = { saham: 'Reksa dana saham', campuran: 'Reksa dana campuran', tetap: 'Reksa dana pendapatan tetap', pu: 'Reksa dana pasar uang' };
const MIF_DEF = { ppn: 11, agentPph: 2 };
const mifCfg = () => ({ ...MIF_DEF, ...(DB.company.mi || {}) });
const mifNavs = (f, asOf = '9999-12-31') => DB.miNavs.filter(n => n.fundId === f.id && n.date <= asOf).sort((a, b) => a.date.localeCompare(b.date));
const mifLast = (f, asOf) => mifNavs(f, asOf).at(-1) || null;
/* Imbalan terutang reksa dana kepada MI / bank kustodian = akru − dibayar */
const mifUnpaid = (f, k, asOf = '9999-12-31') => round2(sum(mifNavs(f, asOf), n => num(n[k])) - sum((f.payments || []).filter(p => p.date <= asOf), p => num(p[k])));
/* Peluncuran: pembelian awal pada NAB/UP awal */
function mifLaunchOps(f, { date, amount, investor = 'Pemodal awal', nabUp = 1000 }) {
  amount = round2(num(amount)); if (!f.code || !f.name || !(amount > 0)) throw new Error('Isi kode, nama, dan dana awal');
  const units = cmR4(amount / num(nabUp));
  return [{ coll: 'miFunds', data: { ...f, launch: date, payments: [] } }, { coll: 'miNavs', data: { id: uid(), fundId: f.id, date, gross: amount, mgmt: 0, cust: 0, nabPre: amount, nabUp: num(nabUp), flows: [{ investor, kind: 'sub', amount, units }], units, nab: amount } }];
}
/* NAB harian: akru imbalan atas NAB sebelumnya, NAB/UP sebelum arus kas, lalu pembelian & penjualan kembali */
function mifNavOps(f, { date, gross, flows = [] }, alloc = numberAllocator()) {
  const prev = mifLast(f, addDays(date, -1)); if (!prev) throw new Error('Reksa dana belum diluncurkan sebelum tanggal ini');
  if (DB.miNavs.some(n => n.fundId === f.id && n.date >= date)) throw new Error('NAB tanggal ini atau sesudahnya sudah ada');
  gross = round2(num(gross)); if (!(gross > 0)) throw new Error('Isi nilai aset bruto');
  const d = daysBetween(prev.date, date), mgmt = Math.round(num(prev.nab) * num(f.mgmtPct) / 100 * d / 365), cust = Math.round(num(prev.nab) * num(f.custPct) / 100 * d / 365);
  const nabPre = round2(gross - mifUnpaid(f, 'mgmt') - mgmt - mifUnpaid(f, 'cust') - cust); if (!(nabPre > 0)) throw new Error('NAB tidak boleh negatif');
  const nabUp = cmR4(nabPre / num(prev.units)); let units = num(prev.units), nab = nabPre;
  const F = flows.filter(x => num(x.amount) > 0).map(x => ({ investor: String(x.investor || '').trim() || 'Pemodal', kind: x.kind === 'red' ? 'red' : 'sub', amount: round2(num(x.amount)), units: cmR4(num(x.amount) / nabUp) }));
  for (const x of F) { if (x.kind === 'sub') { units += x.units; nab += x.amount; } else { units -= x.units; nab -= x.amount; } }
  if (units < -1e-6) throw new Error('Penjualan kembali melebihi unit beredar');
  const id = uid(), ops = [];
  if (mgmt > 0) ops.push({ coll: 'journals', data: cmJ(date, `Imbalan pengelolaan ${f.code} ${d} hari (${f.mgmtPct}% p.a. × NAB ${money(prev.nab)})`, [{ acct: cmA('mif_rec'), debit: mgmt, credit: 0 }, { acct: cmA('mif_fee'), debit: 0, credit: mgmt }], { miNavId: id }, alloc) });
  ops.push({ coll: 'miNavs', data: { id, fundId: f.id, date, gross, mgmt, cust, nabPre, nabUp, flows: F, units: cmR4(units), nab: round2(nab), journalId: ops[0]?.data.id || null } });
  return ops;
}
/* Penagihan imbalan: reksa dana membayar imbalan MI + PPN (dan kustodian); MI membayar trailer fee agen penjual dipotong PPh 23 */
function mifPayOps(f, date, bank, alloc = numberAllocator()) {
  const last = mifLast(f, date); if (!last) throw new Error('Belum ada NAB');
  const m = mifUnpaid(f, 'mgmt', date), c = mifUnpaid(f, 'cust', date); if (!(m > 0)) throw new Error('Tidak ada imbalan terutang');
  const cfg = mifCfg(), ppn = Math.round(m * num(cfg.ppn) / 100), ag = Math.round(m * num(f.agentPct) / 100), pph = Math.round(ag * num(cfg.agentPph) / 100), bk = bank || firstBank();
  const lines = [{ acct: bk, debit: m + ppn, credit: 0, desc: 'Imbalan + PPN dari reksa dana' }, { acct: cmA('mif_rec'), debit: 0, credit: m }, { acct: sysAcct('tax').id, debit: 0, credit: ppn, desc: `PPN ${cfg.ppn}%` }];
  if (ag > 0) lines.push({ acct: cmA('mif_agent'), debit: ag, credit: 0, desc: `Trailer fee agen penjual ${f.agentPct}%` }, { acct: sysAcct('pph23').id, debit: 0, credit: pph, desc: 'PPh 23 agen penjual' }, { acct: bk, debit: 0, credit: ag - pph });
  const j = cmJ(date, `Penagihan imbalan pengelolaan ${f.code} s.d. ${fmtDate(last.date)}`, lines, { miFundId: f.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'miFunds', data: { ...f, payments: [...(f.payments || []), { date, mgmt: m, cust: c, ppn, agent: ag, journalId: j.id }] } }];
}
function mifPerf(f, from, to) {
  const N = mifNavs(f, to), a = N.filter(n => n.date < from).at(-1) || N[0], b = N.at(-1); if (!a || !b) return null;
  return { from: a.date, to: b.date, up0: a.nabUp, up1: b.nabUp, ret: Math.round((b.nabUp / a.nabUp - 1) * 10000) / 100 };
}
function pageMi(params) {
  const head = pageHead('Manajer Investasi', '', 'Reksa dana adalah entitas terpisah (KIK); buku besar perusahaan hanya mencatat imbalan pengelolaan sebagai pendapatan MI. NAB dihitung dari aset bruto yang diisi setiap hari bursa dikurangi imbalan MI & bank kustodian yang terutang.') + indTabs('#/mi');
  if (!indOn('mi')) return head + indGate('mi');
  const w = can('write'), T = todayISO(), Y = T.slice(0, 4), F = DB.miFunds, aum = sum(F, f => num(mifLast(f, T)?.nab)), sel = F.find(f => f.id === params.f) || F[0];
  let out = head + `<div class="filters">${w ? `<button class="btn primary" data-mif-new>${icon('plus', 16)} Reksa dana</button>${sel ? `<button class="btn" data-mif-nav="${sel.id}">NAB harian ${esc(sel.code)}</button><button class="btn" data-mif-pay="${sel.id}">Tagih imbalan ${esc(sel.code)}</button>` : ''}` : ''}${can('admin') ? `<button class="btn" data-mif-cfg>${icon('gear', 16)} Pengaturan</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Dana kelolaan (AUM)</span><b>${money(aum)}</b><small>${F.length} reksa dana</small></div><div class="kpi"><span>Imbalan ${Y}</span><b>${money(acctBalance(cmA('mif_fee'), Y + '-01-01', T))}</b></div><div class="kpi"><span>Piutang imbalan</span><b>${money(acctBalance(cmA('mif_rec')))}</b></div><div class="kpi"><span>Trailer fee ${Y}</span><b>${money(acctBalance(cmA('mif_agent'), Y + '-01-01', T))}</b></div></div>` +
    dataTable([{ h: 'Reksa dana', f: f => `<a href="#/mi?f=${f.id}"><b>${esc(f.code)}</b></a> ${esc(f.name)}<div class="muted small">${MIF_TYPE[f.type] || ''} · imbalan MI ${f.mgmtPct}% · kustodian ${f.custPct}%</div>` }, { h: 'NAB', cls: 'num', f: f => money(mifLast(f, T)?.nab || 0) }, { h: 'Unit beredar', cls: 'num', f: f => _nf.format(mifLast(f, T)?.units || 0) },
      { h: 'NAB/UP', cls: 'num', f: f => { const l = mifLast(f, T); return l ? `${_nf.format(round2(l.nab / l.units))}<div class="muted small">${fmtDate(l.date)}</div>` : ''; } }, { h: `Kinerja ${Y}`, cls: 'num', f: f => { const p = mifPerf(f, Y + '-01-01', T); return p ? `<span class="${p.ret < 0 ? 'neg' : ''}">${p.ret}%</span>` : ''; } }, { h: 'Imbalan terutang', cls: 'num', f: f => money(mifUnpaid(f, 'mgmt', T)) }], F, { empty: 'Belum ada reksa dana kelolaan.' });
  if (sel) out += `<h3>NAB harian ${esc(sel.code)}</h3>` + dataTable([{ h: 'Tanggal', f: n => fmtDate(n.date) }, { h: 'Aset bruto', cls: 'num', f: n => money(n.gross) }, { h: 'Imbalan MI', cls: 'num', f: n => n.mgmt ? money(n.mgmt) : '' }, { h: 'Kustodian', cls: 'num', f: n => n.cust ? money(n.cust) : '' }, { h: 'NAB/UP', cls: 'num', f: n => _nf.format(n.nabUp) },
    { h: 'Pembelian', cls: 'num', f: n => money(sum(n.flows.filter(x => x.kind === 'sub'), x => x.amount)) }, { h: 'Penjualan kembali', cls: 'num', f: n => money(sum(n.flows.filter(x => x.kind === 'red'), x => x.amount)) }, { h: 'Unit', cls: 'num', f: n => _nf.format(n.units) }, { h: 'NAB akhir', cls: 'num', f: n => money(n.nab) }], mifNavs(sel).reverse().slice(0, 60));
  return out + '<p class="muted small">Pembelian dan penjualan kembali dihitung pada NAB/UP hari itu (sebelum arus kas). Imbalan diakru per hari kalender atas NAB hari bursa sebelumnya.</p>';
}

/* ---------- 2. Perusahaan efek ---------- */
const BKR_DEF = { commBuy: 0.15, commSell: 0.25, levy: 0.043, ppn: 11, pph: 0.1 };
const bkrCfg = () => ({ ...BKR_DEF, ...(DB.company.broker || {}) });
const bkrAddBiz = (d, n) => { let x = d; while (n > 0) { x = addDays(x, 1); const w = new Date(x + 'T00:00:00Z').getUTCDay(); if (w !== 0 && w !== 6) n--; } return x; };
function bkrPositions(clientId, asOf = '9999-12-31', extra = []) {
  const P = {};
  for (const t of DB.bkTrades.concat(extra).filter(t => (!clientId || t.clientId === clientId) && t.date <= asOf).sort((a, b) => a.date.localeCompare(b.date))) {
    const k = t.clientId + '|' + t.code, p = P[k] || (P[k] = { clientId: t.clientId, code: t.code, qty: 0, cost: 0 });
    if (t.side === 'buy') { p.qty += num(t.qty); p.cost += num(t.net); } else { const avg = p.qty ? p.cost / p.qty : 0; p.qty -= num(t.qty); p.cost = p.qty ? p.cost - avg * num(t.qty) : 0; }
  }
  return Object.values(P).filter(p => p.qty > 0).map(p => ({ ...p, cost: Math.round(p.cost), avg: round2(p.cost / p.qty) }));
}
function bkrTradeOps({ date, clientId, side, code, lots, price }, alloc = numberAllocator()) {
  code = String(code || '').trim().toUpperCase(); const qty = Math.round(num(lots)) * 100; price = num(price);
  if (!clientId || !code || !(qty > 0) || !(price > 0)) throw new Error('Isi nasabah, kode saham, lot, dan harga');
  if ([0, 6].includes(new Date(date + 'T00:00:00Z').getUTCDay())) throw new Error('Tanggal transaksi jatuh pada akhir pekan (bursa tutup)');
  if (side === 'sell') { const p = bkrPositions(clientId, date).find(p => p.code === code); if (!p || p.qty < qty) throw new Error(`Saldo ${code} nasabah ${p ? p.qty / 100 : 0} lot`); }
  const cfg = bkrCfg(), value = round2(qty * price), comm = Math.round(value * num(side === 'buy' ? cfg.commBuy : cfg.commSell) / 100), ppn = Math.round(comm * num(cfg.ppn) / 100), levy = Math.round(value * num(cfg.levy) / 100), pph = side === 'sell' ? Math.round(value * num(cfg.pph) / 100) : 0;
  const net = side === 'buy' ? round2(value + comm + ppn + levy) : round2(value - comm - ppn - levy - pph), id = uid(), number = `TRX-${date.replace(/-/g, '')}-${String(DB.bkTrades.filter(t => t.date === date).length + 1).padStart(4, '0')}`;
  const common = [{ acct: cmA('bkr_comm'), debit: 0, credit: comm, desc: 'Komisi' }, { acct: sysAcct('tax').id, debit: 0, credit: ppn, desc: 'PPN komisi' }, { acct: cmA('bkr_levy'), debit: 0, credit: levy, desc: 'Pungutan bursa' }];
  const lines = side === 'buy' ? [{ acct: cmA('bkr_crec'), debit: net, credit: 0, desc: 'Tagihan nasabah' }, { acct: cmA('bkr_kpei'), debit: 0, credit: value, desc: 'Kewajiban ke lembaga kliring' }, ...common]
    : [{ acct: cmA('bkr_kpei'), debit: value, credit: 0, desc: 'Tagihan ke lembaga kliring' }, { acct: cmA('bkr_cpay'), debit: 0, credit: net, desc: 'Hasil jual nasabah' }, ...common, { acct: cmA('bkr_pph'), debit: 0, credit: pph, desc: 'PPh final 0,1% penjualan saham' }];
  const j = cmJ(date, `${side === 'buy' ? 'Beli' : 'Jual'} ${code} ${qty / 100} lot @ ${_nf.format(price)} — ${partyName('customers', clientId)}`, lines, { bkTradeId: id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'bkTrades', data: { id, number, date, settle: bkrAddBiz(date, 2), clientId, side, code, qty, price, value, comm, ppn, levy, pph, net, settled: false, journalId: j.id } }];
}
/* Penyelesaian T+2: terima dana nasabah beli, bayar nasabah jual, selesaikan neto dengan lembaga kliring */
function bkrSettleOps(date, bank, alloc = numberAllocator()) {
  const D = DB.bkTrades.filter(t => !t.settled && t.settle <= date); if (!D.length) return [];
  const bk = bank || firstBank(), B = D.filter(t => t.side === 'buy'), S = D.filter(t => t.side === 'sell'), kp = round2(sum(S, t => t.value) - sum(B, t => t.value));
  const lines = [{ acct: bk, debit: round2(sum(B, t => t.net)), credit: 0, desc: 'Dana nasabah beli (RDN)' }, { acct: cmA('bkr_crec'), debit: 0, credit: round2(sum(B, t => t.net)) }, { acct: cmA('bkr_cpay'), debit: round2(sum(S, t => t.net)), credit: 0 }, { acct: bk, debit: 0, credit: round2(sum(S, t => t.net)), desc: 'Pembayaran ke RDN nasabah jual' },
    kp >= 0 ? { acct: bk, debit: kp, credit: 0, desc: 'Neto dari lembaga kliring' } : { acct: bk, debit: 0, credit: -kp, desc: 'Neto ke lembaga kliring' }, kp >= 0 ? { acct: cmA('bkr_kpei'), debit: 0, credit: kp } : { acct: cmA('bkr_kpei'), debit: -kp, credit: 0 }];
  const j = cmJ(date, `Penyelesaian T+2 ${D.length} transaksi`, lines, {}, alloc);
  return [{ coll: 'journals', data: j }, ...D.map(t => ({ coll: 'bkTrades', data: { ...t, settled: true, settledOn: date, settleJournal: j.id } }))];
}
function bkrRemitOps(date, bank, alloc = numberAllocator()) {
  const l = acctBalance(cmA('bkr_levy'), null, date), p = acctBalance(cmA('bkr_pph'), null, date); if (!(l > 0) && !(p > 0)) return [];
  return [{ coll: 'journals', data: cmJ(date, 'Setoran pungutan bursa & PPh final penjualan saham', [{ acct: cmA('bkr_levy'), debit: l, credit: 0 }, { acct: cmA('bkr_pph'), debit: p, credit: 0 }, { acct: bank || firstBank(), debit: 0, credit: round2(l + p) }], {}, alloc) }];
}
function pageBroker(params) {
  const head = pageHead('Perusahaan Efek', '', 'Perantara pedagang efek: transaksi nasabah dicatat pada tanggal transaksi dengan komisi, PPN, pungutan bursa, dan PPh final penjualan saham; dana nasabah di RDN tidak termasuk aset perusahaan. Penyelesaian dengan nasabah dan lembaga kliring pada T+2.') + indTabs('#/broker');
  if (!indOn('broker')) return head + indGate('broker');
  const w = can('write'), T = todayISO(), mo = T.slice(0, 7), v = params.v || 'trades', M = DB.bkTrades.filter(t => t.date.startsWith(mo)), due = DB.bkTrades.filter(t => !t.settled && t.settle <= T), late = DB.bkTrades.filter(t => !t.settled && t.settle < T && t.side === 'buy');
  const top = head + `<div class="filters">${w ? `<button class="btn primary" data-bkr-trade>${icon('plus', 16)} Transaksi</button>${due.length ? `<button class="btn" data-bkr-settle>Selesaikan T+2 (${due.length})</button>` : ''}${acctBalance(cmA('bkr_levy')) + acctBalance(cmA('bkr_pph')) > 0 ? '<button class="btn" data-bkr-remit>Setor pungutan & PPh final</button>' : ''}` : ''}${can('admin') ? `<button class="btn" data-bkr-cfg>${icon('gear', 16)} Tarif</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Nilai transaksi ${mo}</span><b>${money(sum(M, t => t.value))}</b><small>${M.length} transaksi</small></div><div class="kpi"><span>Komisi ${mo}</span><b>${money(sum(M, t => t.comm))}</b></div><div class="kpi ${late.length ? 'warn' : ''}"><span>Piutang nasabah</span><b>${money(acctBalance(cmA('bkr_crec')))}</b><small>${late.length ? late.length + ' lewat T+2' : 'belum jatuh tempo'}</small></div>
      <div class="kpi"><span>Utang nasabah</span><b>${money(acctBalance(cmA('bkr_cpay')))}</b></div><div class="kpi"><span>Posisi kliring</span><b>${money(acctBalance(cmA('bkr_kpei')))}</b></div><div class="kpi"><span>PPh final terutang</span><b>${money(acctBalance(cmA('bkr_pph')))}</b></div></div>` +
    `<nav class="seg">${[['trades', 'Transaksi'], ['port', 'Portofolio nasabah']].map(([k, l]) => `<a href="#/broker?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  if (v === 'port') return top + dataTable([{ h: 'Nasabah', f: p => esc(partyName('customers', p.clientId)) }, { h: 'Saham', f: p => `<b>${esc(p.code)}</b>` }, { h: 'Lot', cls: 'num', f: p => _nf.format(p.qty / 100) }, { h: 'Harga rata-rata', cls: 'num', f: p => money(p.avg) }, { h: 'Nilai perolehan', cls: 'num', f: p => money(p.cost) }], bkrPositions(null, T).sort((a, b) => partyName('customers', a.clientId).localeCompare(partyName('customers', b.clientId))), { empty: 'Belum ada portofolio.' }) + '<p class="muted small">Harga rata-rata termasuk komisi, PPN, dan pungutan (biaya perolehan nasabah).</p>';
  return top + dataTable([{ h: 'Transaksi', f: t => `<b>${esc(t.number)}</b><div class="muted small">${fmtDate(t.date)} · T+2 ${fmtDate(t.settle)}</div>` }, { h: 'Nasabah', f: t => esc(partyName('customers', t.clientId)) }, { h: 'B/J', f: t => t.side === 'buy' ? 'Beli' : 'Jual' }, { h: 'Saham', f: t => `<b>${esc(t.code)}</b> ${t.qty / 100} lot` }, { h: 'Harga', cls: 'num', f: t => _nf.format(t.price) },
    { h: 'Nilai', cls: 'num', f: t => money(t.value) }, { h: 'Komisi + PPN', cls: 'num', f: t => money(t.comm + t.ppn) }, { h: 'Pungutan', cls: 'num', f: t => money(t.levy) }, { h: 'PPh final', cls: 'num', f: t => t.pph ? money(t.pph) : '' }, { h: 'Neto nasabah', cls: 'num', f: t => money(t.net) },
    { h: 'Status', f: t => t.settled ? '<span class="status st-paid">Selesai</span>' : t.settle < T ? '<span class="status st-overdue">Lewat T+2</span>' : '<span class="status st-open">Menunggu</span>' }], DB.bkTrades.slice().sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number)), { empty: 'Belum ada transaksi.' });
}
CLICK_EXT.push(
  ['[data-mif-new]', (x, e, { W }) => W(() => { const d = todayISO();
    const m = openModal({ title: 'Reksa dana baru', body: `<form data-miff class="grid g3" onsubmit="return false">${field('Kode *', '<input class="input" name="code" placeholder="RDS-01">')}${field('Nama *', '<input class="input" name="name">', 'span2')}${field('Jenis', `<select class="input" name="type">${Object.entries(MIF_TYPE).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${field('Imbalan MI (% p.a.)', '<input class="input num" type="number" step="0.01" name="mgmtPct" value="2">')}${field('Imbalan kustodian (% p.a.)', '<input class="input num" type="number" step="0.01" name="custPct" value="0.2">')}
      ${field('Trailer fee agen penjual (% imbalan MI)', '<input class="input num" type="number" step="0.01" name="agentPct" value="40">')}${field('Tanggal peluncuran', `<input class="input" type="date" name="date" value="${d}">`)}${field('Dana awal *', '<input class="input num" type="number" name="amount">')}${field('NAB/UP awal', '<input class="input num" type="number" name="nabUp" value="1000">')}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Luncurkan</button>' });
    $('[data-ok]', m.el).onclick = async () => { const f = $('[data-miff]', m.el), fd = { id: uid(), code: f.code.value.trim().toUpperCase(), name: f.name.value.trim(), type: f.type.value, mgmtPct: num(f.mgmtPct.value), custPct: num(f.custPct.value), agentPct: num(f.agentPct.value) };
      if (DB.miFunds.some(z => z.code === fd.code)) return toast('Kode sudah dipakai', 'err');
      try { await commitBatch(mifLaunchOps(fd, { date: f.date.value, amount: f.amount.value, nabUp: num(f.nabUp.value) || 1000 }), 'Reksa dana'); m.close(); toast('Reksa dana diluncurkan'); location.hash = '#/mi?f=' + fd.id; refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
  ['[data-mif-nav]', (x, e, { W }) => W(() => { const f = byId('miFunds', x.dataset.mifNav), l = mifLast(f), d = todayISO();
    const row = i => `<tr><td><select class="input" name="k${i}"><option value="sub">Pembelian</option><option value="red">Penjualan kembali</option></select></td><td><input class="input" name="i${i}" placeholder="Nama pemodal"></td><td><input class="input num" type="number" name="a${i}" placeholder="Jumlah Rp"></td></tr>`;
    const m = openModal({ title: `NAB harian ${f.code}`, size: 'lg', body: `<form data-mifn onsubmit="return false"><div class="grid g2">${field('Tanggal', `<input class="input" type="date" name="date" value="${d}">`)}${field(`Nilai aset bruto (portofolio + kas), sebelumnya ${money(l?.gross || 0)}`, `<input class="input num" type="number" name="gross" value="${l?.nab || ''}">`)}</div><table class="table compact"><thead><tr><th>Jenis</th><th>Pemodal</th><th class="num">Jumlah</th></tr></thead><tbody>${[0, 1, 2, 3].map(row).join('')}</tbody></table></form><p class="small" data-mif-prev></p>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Bukukan NAB</button>' });
    const fm = $('[data-mifn]', m.el), val = () => ({ date: fm.date.value, gross: fm.gross.value, flows: [0, 1, 2, 3].map(i => ({ kind: fm['k' + i].value, investor: fm['i' + i].value, amount: fm['a' + i].value })) });
    fm.addEventListener('input', () => { try { const n = mifNavOps(f, val()).at(-1).data; $('[data-mif-prev]', m.el).textContent = `Imbalan MI ${money(n.mgmt)} · kustodian ${money(n.cust)} · NAB/UP ${_nf.format(n.nabUp)} · unit ${_nf.format(n.units)} · NAB ${money(n.nab)}`; } catch (err) { $('[data-mif-prev]', m.el).textContent = err.message; } });
    $('[data-ok]', m.el).onclick = async () => { try { const ops = mifNavOps(f, val()); if (!await closeGuard([fm.date.value])) return; await commitBatch(ops, 'NAB ' + f.code); m.close(); toast(`NAB/UP ${_nf.format(ops.at(-1).data.nabUp)}`); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
  ['[data-mif-pay]', (x, e, { W }) => W(async () => { const f = byId('miFunds', x.dataset.mifPay), d = todayISO(), m = mifUnpaid(f, 'mgmt', d); if (!(m > 0)) return toast('Tidak ada imbalan terutang', 'err');
    if (!await confirmDialog(`Tagih imbalan pengelolaan ${f.code} ${money(m)} + PPN; trailer fee agen penjual ${f.agentPct}% dibayar dari penerimaan?`)) return; if (!await closeGuard([d])) return;
    try { await commitBatch(mifPayOps(f, d, firstBank()), 'Imbalan MI'); toast('Imbalan ditagih & diterima'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-mif-cfg]', (x, e, { A }) => A(async () => { const c = mifCfg(), a = await promptDialog('PPN atas imbalan MI (% efektif):', { title: 'Pengaturan MI', type: 'number', value: String(c.ppn) }); if (a == null) return; const b = await promptDialog('PPh 23 atas trailer fee agen penjual (%):', { title: 'Pengaturan MI', type: 'number', value: String(c.agentPph) }); if (b == null) return;
    try { await saveCompany({ ...DB.company, mi: { ...(DB.company.mi || {}), ppn: num(a), agentPph: num(b) } }); toast('Disimpan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-bkr-trade]', (x, e, { W }) => W(() => { const d = todayISO();
    const m = openModal({ title: 'Transaksi efek nasabah', body: `<form data-bkrf class="grid g3" onsubmit="return false">${field('Tanggal', `<input class="input" type="date" name="date" value="${d}">`)}${field('Nasabah *', `<select class="input" name="clientId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih nasabah' })}</select>`)}${field('Beli / jual', '<select class="input" name="side"><option value="buy">Beli</option><option value="sell">Jual</option></select>')}${field('Kode saham *', '<input class="input" name="code" placeholder="BBCA">')}${field('Lot (100 lembar) *', '<input class="input num" type="number" name="lots">')}${field('Harga per lembar *', '<input class="input num" type="number" name="price">')}</form><p class="small" data-bkr-prev></p>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
    const f = $('[data-bkrf]', m.el), val = () => ({ date: f.date.value, clientId: f.clientId.value, side: f.side.value, code: f.code.value, lots: f.lots.value, price: f.price.value });
    const prev = () => { try { const t = bkrTradeOps(val()).at(-1).data; $('[data-bkr-prev]', m.el).textContent = `Nilai ${money(t.value)} · komisi ${money(t.comm)} · PPN ${money(t.ppn)} · pungutan ${money(t.levy)}${t.pph ? ` · PPh final ${money(t.pph)}` : ''} · ${t.side === 'buy' ? 'ditagih' : 'diterima'} nasabah ${money(t.net)} pada ${fmtDate(t.settle)}`; } catch (err) { $('[data-bkr-prev]', m.el).textContent = f.price.value ? err.message : ''; } };
    f.addEventListener('input', prev); f.addEventListener('change', prev);
    $('[data-ok]', m.el).onclick = async () => { try { const ops = bkrTradeOps(val()); if (!await closeGuard([f.date.value])) return; await commitBatch(ops, 'Transaksi efek'); m.close(); toast('Transaksi ' + ops.at(-1).data.number + ' dicatat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
  ['[data-bkr-settle]', (x, e, { W }) => W(async () => { const d = todayISO(), ops = bkrSettleOps(d, firstBank()); if (!ops.length) return; if (!await confirmDialog(`Selesaikan ${ops.length - 1} transaksi jatuh tempo T+2?`)) return; if (!await closeGuard([d])) return;
    try { await commitBatch(ops, 'Penyelesaian T+2'); toast('Transaksi diselesaikan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-bkr-remit]', (x, e, { W }) => W(async () => { const d = todayISO(), ops = bkrRemitOps(d, firstBank()); if (!ops.length) return; if (!await confirmDialog(`Setor pungutan bursa & PPh final ${money(ops[0].data.lines.at(-1).credit)}?`)) return; if (!await closeGuard([d])) return;
    try { await commitBatch(ops, 'Setoran broker'); toast('Setoran dicatat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-bkr-cfg]', (x, e, { A }) => A(() => { const c = bkrCfg();
    const m = openModal({ title: 'Tarif transaksi efek', body: `<form data-bkrc class="grid g2" onsubmit="return false">${field('Komisi beli (%)', `<input class="input num" type="number" step="0.001" name="commBuy" value="${c.commBuy}">`)}${field('Komisi jual (%)', `<input class="input num" type="number" step="0.001" name="commSell" value="${c.commSell}">`)}${field('Pungutan bursa, kliring & kustodian (%)', `<input class="input num" type="number" step="0.001" name="levy" value="${c.levy}">`)}${field('PPN atas komisi (% efektif)', `<input class="input num" type="number" step="0.01" name="ppn" value="${c.ppn}">`)}${field('PPh final penjualan saham (%)', `<input class="input num" type="number" step="0.001" name="pph" value="${c.pph}">`)}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
    $('[data-ok]', m.el).onclick = async () => { const f = $('[data-bkrc]', m.el); try { await saveCompany({ ...DB.company, broker: { commBuy: num(f.commBuy.value), commSell: num(f.commSell.value), levy: num(f.levy.value), ppn: num(f.ppn.value), pph: num(f.pph.value) } }); m.close(); toast('Disimpan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
);
