/* =========================================================
   Batch BQ — Fintech
   1. Penyelenggara P2P lending / LPBBTI (POJK 10/2022): pemberi dana dengan saldo escrow (top-up, tarik), pinjaman
      yang didanai beberapa pemberi dana, pencairan dengan biaya platform dipotong di muka, jadwal anuitas, angsuran
      dibagi pro rata ke pemberi dana setelah biaya layanan dan PPh 23 (dalam negeri) / PPh 26 (luar negeri) atas
      bunga, denda, gagal bayar, TKB90 & TWP90, pemindahan pendapatan platform dari escrow ke rekening operasional
   2. Penerbit uang elektronik / dompet digital: ringkasan transaksi harian (top-up, tarik tunai, pembayaran merchant,
      transfer antarpengguna) → liabilitas dana float, pendapatan biaya & MDR, utang & penyelesaian merchant,
      penempatan dana float (porsi minimum giro bank KBMI 4) dan rekonsiliasi saldo pengguna dengan buku besar
   ========================================================= */
Object.assign(IND_MODS, {
  p2p: ['P2P lending (LPBBTI)', 'Pemberi dana & escrow, pendanaan pinjaman, biaya platform, pembagian angsuran dengan PPh 23/26 atas bunga, denda, TKB90, pemindahan pendapatan dari escrow.', '#/p2p'],
  emoney: ['Uang elektronik', 'Dana float pengguna, top-up & tarik tunai, pembayaran merchant dengan MDR, penyelesaian merchant, penempatan dana float, rekonsiliasi saldo pengguna.', '#/emoney'],
});
Object.assign(IND_ACCTS, {
  p2p: [['1-1106', 'Rekening Escrow P2P Lending', 'bank', 'p2p_escrow'], ['2-2451', 'Dana Pemberi Dana di Escrow', 'ocl', 'p2p_funds'], ['4-4615', 'Pendapatan Biaya Platform', 'income', 'p2p_fee'], ['4-4616', 'Pendapatan Jasa Layanan Pemberi Dana', 'income', 'p2p_svc']],
  emoney: [['1-1107', 'Rekening Penempatan Dana Float', 'bank', 'em_bank'], ['2-2453', 'Liabilitas Uang Elektronik (Dana Float)', 'ocl', 'em_float'], ['2-2454', 'Utang kepada Merchant', 'ocl', 'em_merchant'], ['4-4617', 'Pendapatan MDR', 'income', 'em_mdr'], ['4-4618', 'Pendapatan Biaya Layanan Uang Elektronik', 'income', 'em_fee']],
});
const ftA = k => sysAcct(k)?.id || '';
const ftJ = (date, memo, lines, extra = {}, alloc) => ({ id: uid(), number: (alloc || numberAllocator())('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });

/* ---------- 1. P2P lending ---------- */
const P2P_DEF = { feePct: 5, svcPct: 20, pph23: 15, pph26: 20, penalty: 0.1, maxRateDay: 0.3 };
const p2pCfg = () => ({ ...P2P_DEF, ...(DB.company.p2p || {}) });
const P2P_ST = { listing: ['Penggalangan dana', 'st-open'], disbursed: ['Berjalan', 'st-partial'], repaid: ['Lunas', 'st-paid'], default: ['Gagal bayar', 'st-overdue'] };
/* Saldo escrow pemberi dana: top-up − tarik − pendanaan yang dicairkan + bagian angsuran neto */
function p2pLenderBal(l) {
  let b = sum(l.moves || [], m => m.kind === 'withdraw' ? -num(m.amount) : num(m.amount));
  for (const x of DB.p2pLoans) { b -= sum((x.fundings || []).filter(f => f.lenderId === l.id), f => num(f.amount)); for (const p of x.payments || []) b += num((p.split || []).find(s => s.lenderId === l.id)?.net); }
  return round2(b);
}
/* Angsuran anuitas bulanan pada bunga pinjaman p.a. */
function p2pSchedule(x) {
  const r = num(x.rate) / 1200, n = Math.round(num(x.tenor)), P = num(x.amount), inst = r ? Math.round(P * r / (1 - Math.pow(1 + r, -n))) : Math.round(P / n), out = []; let bal = P;
  for (let i = 1; i <= n; i++) { const int = Math.round(bal * r), prin = i === n ? bal : inst - int; bal = round2(bal - prin); out.push({ n: i, due: addMonthsKeep(x.disbursedDate || x.date, i), inst: i === n ? round2(prin + int) : inst, int, prin, bal }); }
  return out;
}
const p2pFunded = x => round2(sum(x.fundings || [], f => num(f.amount)));
function p2pTopupOps(l, { date, amount, kind = 'topup' }, alloc = numberAllocator()) {
  if (kind === 'withdraw' && num(amount) > p2pLenderBal(l)) throw new Error('Saldo escrow pemberi dana tidak cukup');
  const lines = kind === 'withdraw' ? [{ acct: ftA('p2p_funds'), debit: amount }, { acct: ftA('p2p_escrow'), credit: amount }] : [{ acct: ftA('p2p_escrow'), debit: amount }, { acct: ftA('p2p_funds'), credit: amount }];
  const j = ftJ(date, `${kind === 'withdraw' ? 'Penarikan' : 'Top-up'} dana pemberi dana ${l.name}`, lines, { p2pLenderId: l.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'p2pLenders', data: { ...l, moves: [...(l.moves || []), { date, kind, amount: num(amount), journalId: j.id }] } }];
}
function p2pFund(x, lenderId, amount) {
  const l = byId('p2pLenders', lenderId), left = round2(num(x.amount) - p2pFunded(x));
  if (num(amount) > left) throw new Error('Melebihi sisa kebutuhan dana ' + money(left)); if (num(amount) > p2pLenderBal(l)) throw new Error('Saldo escrow pemberi dana tidak cukup');
  return { ...x, fundings: [...(x.fundings || []), { lenderId, amount: num(amount) }] };
}
/* Pencairan: dana pemberi dana keluar dari escrow ke peminjam dikurangi biaya platform (pendapatan, tetap di escrow sampai dipindahkan) */
function p2pDisburseOps(x, date, cfg = p2pCfg(), alloc = numberAllocator()) {
  if (p2pFunded(x) < num(x.amount)) throw new Error('Pinjaman belum terdanai penuh');
  const fee = Math.round(num(x.amount) * num(x.feePct ?? cfg.feePct) / 100);
  const j = ftJ(date, `Pencairan pinjaman ${x.number} — ${x.borrower}`, [{ acct: ftA('p2p_funds'), debit: x.amount }, { acct: ftA('p2p_escrow'), credit: num(x.amount) - fee }, { acct: ftA('p2p_fee'), credit: fee }], { p2pLoanId: x.id }, alloc);
  const y = { ...x, disbursedDate: date, status: 'disbursed', fee, platformInEscrow: round2(num(x.platformInEscrow) + fee), payments: [], journalId: j.id };
  return [{ coll: 'journals', data: j }, { coll: 'p2pLoans', data: { ...y, schedule: p2pSchedule(y) } }];
}
/* Satu angsuran: pokok & bunga (+ denda) dibagi pro rata; biaya layanan % bunga untuk platform; PPh 23/26 atas bunga neto layanan */
function p2pPayCalc(x, date, cfg = p2pCfg()) {
  const s = x.schedule.find(s => s.n === (x.payments || []).length + 1); if (!s) throw new Error('Pinjaman sudah lunas');
  const late = Math.max(0, daysBetween(s.due, date)), pen = Math.round(s.inst * num(cfg.penalty) / 100 * late), tot = num(x.amount), F = x.fundings, split = [];
  let svc = 0, t23 = 0, t26 = 0;
  F.forEach((f, i) => { const sh = num(f.amount) / tot, last = i === F.length - 1, l = byId('p2pLenders', f.lenderId) || {};
    const prin = last ? round2(s.prin - sum(split, z => z.prin)) : Math.round(s.prin * sh), int = last ? round2(s.int + pen - sum(split, z => z.int)) : Math.round((s.int + pen) * sh);
    const fee = Math.round(int * num(cfg.svcPct) / 100), foreign = l.resident === false, rate = foreign ? (num(l.treaty) || num(cfg.pph26)) : (l.exempt ? 0 : num(cfg.pph23)), tax = Math.round((int - fee) * rate / 100);
    svc += fee; if (foreign) t26 += tax; else t23 += tax; split.push({ lenderId: f.lenderId, prin, int, fee, tax, taxKind: foreign ? 'pph26' : 'pph23', net: round2(prin + int - fee - tax) }); });
  return { s, late, pen, total: round2(s.inst + pen), split, svc, t23, t26 };
}
function p2pPayOps(x, date, cfg = p2pCfg(), alloc = numberAllocator()) {
  const C = p2pPayCalc(x, date, cfg), net = round2(sum(C.split, z => z.net));
  const j = ftJ(date, `Angsuran ${x.number} ke-${C.s.n}${C.pen ? ' + denda' : ''} — ${x.borrower}`, [{ acct: ftA('p2p_escrow'), debit: C.total }, { acct: ftA('p2p_funds'), credit: net }, { acct: ftA('p2p_svc'), credit: C.svc }, { acct: sysAcct('pph23').id, credit: C.t23, desc: 'PPh 23 bunga pemberi dana' }, { acct: sysAcct('pph26')?.id || sysAcct('pph23').id, credit: C.t26, desc: 'PPh 26 bunga pemberi dana' }], { p2pLoanId: x.id }, alloc);
  const pays = [...(x.payments || []), { n: C.s.n, date, amount: C.total, pen: C.pen, late: C.late, split: C.split, svc: C.svc, journalId: j.id }];
  return [{ coll: 'journals', data: j }, { coll: 'p2pLoans', data: { ...x, payments: pays, platformInEscrow: round2(num(x.platformInEscrow) + C.svc + C.t23 + C.t26), status: pays.length === x.schedule.length ? 'repaid' : x.status } }];
}
/* Pendapatan platform & pajak dipotong yang masih di escrow dipindahkan ke rekening operasional */
function p2pSweepOps(date, opAcct, alloc = numberAllocator()) {
  const L = DB.p2pLoans.filter(x => num(x.platformInEscrow) > 0), amt = round2(sum(L, x => num(x.platformInEscrow))); if (!(amt > 0)) return [];
  const j = ftJ(date, 'Pemindahan pendapatan platform & PPh dipotong dari escrow ke rekening operasional', [{ acct: opAcct, debit: amt }, { acct: ftA('p2p_escrow'), credit: amt }], { p2pSweep: true }, alloc);
  return [{ coll: 'journals', data: j }, ...L.map(x => ({ coll: 'p2pLoans', data: { ...x, platformInEscrow: 0 } }))];
}
const p2pDpd = (x, T = todayISO()) => { if (x.status !== 'disbursed') return 0; const s = x.schedule.find(s => s.n === (x.payments || []).length + 1); return s && s.due < T ? daysBetween(s.due, T) : 0; };
const p2pOutstanding = x => x.status === 'disbursed' || x.status === 'default' ? round2(num(x.amount) - sum(x.payments || [], p => sum(p.split, z => z.prin))) : 0;
/* TKB90 = 100% − TWP90 (outstanding wanprestasi > 90 hari ÷ total outstanding) */
function p2pTkb(T = todayISO()) {
  const L = DB.p2pLoans.filter(x => ['disbursed', 'default'].includes(x.status)), tot = sum(L, p2pOutstanding), bad = sum(L.filter(x => x.status === 'default' || p2pDpd(x, T) > 90), p2pOutstanding);
  const twp = tot ? Math.round(bad / tot * 10000) / 100 : 0; return { tot: round2(tot), bad: round2(bad), twp, tkb: round2(100 - twp) };
}
function pageP2p(params) {
  const head = pageHead('P2P Lending (LPBBTI)', '', 'Penyelenggara layanan pendanaan bersama berbasis teknologi: dana pemberi dana disimpan di rekening escrow, disalurkan ke peminjam, dan angsuran dikembalikan pro rata setelah biaya layanan dan pemotongan PPh atas bunga. Risiko gagal bayar ditanggung pemberi dana.') + indTabs('#/p2p');
  if (!indOn('p2p')) return head + indGate('p2p');
  const w = can('write'), T = todayISO(), cfg = p2pCfg(), v = params.v || 'loans', K = p2pTkb(T), plat = sum(DB.p2pLoans, x => num(x.platformInEscrow));
  const top = head + `<div class="filters">${w ? `<button class="btn primary" data-fnd-loan>${icon('plus', 16)} Pinjaman</button><button class="btn" data-fnd-lender>${icon('plus', 16)} Pemberi dana</button>${plat > 0 ? `<button class="btn" data-fnd-sweep>Pindahkan pendapatan dari escrow (${money(plat)})</button>` : ''}` : ''}${can('admin') ? `<button class="btn" data-fnd-cfg>${icon('gear', 16)} Biaya & pajak</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Outstanding pinjaman</span><b>${money(K.tot)}</b></div><div class="kpi ${K.tkb < 95 ? 'warn' : ''}"><span>TKB90</span><b>${K.tkb.toFixed(2)}%</b><small>TWP90 ${K.twp.toFixed(2)}%</small></div><div class="kpi"><span>Saldo escrow</span><b>${money(acctBalance(ftA('p2p_escrow')))}</b><small>dana pemberi dana ${money(acctBalance(ftA('p2p_funds')))}</small></div>
      <div class="kpi"><span>Pendapatan di escrow</span><b>${money(plat)}</b></div><div class="kpi"><span>Pendapatan ${T.slice(0, 4)}</span><b>${money(acctBalance(ftA('p2p_fee'), T.slice(0, 4) + '-01-01', T) + acctBalance(ftA('p2p_svc'), T.slice(0, 4) + '-01-01', T))}</b></div></div>` +
    `<nav class="seg">${[['loans', 'Pinjaman'], ['lenders', 'Pemberi dana']].map(([k, l]) => `<a href="#/p2p?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  if (v === 'lenders') return top + dataTable([{ h: 'Pemberi dana', f: l => `<b>${esc(l.name)}</b><div class="muted small">${l.resident === false ? 'Luar negeri · PPh 26 ' + (num(l.treaty) || cfg.pph26) + '%' : l.exempt ? 'Dalam negeri · dikecualikan' : 'Dalam negeri · PPh 23 ' + cfg.pph23 + '%'}${l.npwp ? ' · ' + esc(l.npwp) : ''}</div>` },
    { h: 'Saldo escrow', cls: 'num', f: l => money(p2pLenderBal(l)) }, { h: 'Dana tersalurkan aktif', cls: 'num', f: l => money(sum(DB.p2pLoans.filter(x => x.status === 'disbursed'), x => { const f = (x.fundings || []).filter(f => f.lenderId === l.id); return f.length ? sum(f, f => num(f.amount)) / num(x.amount) * p2pOutstanding(x) : 0; })) },
    { h: 'Bunga diterima neto', cls: 'num', f: l => money(sum(DB.p2pLoans.flatMap(x => (x.payments || []).flatMap(p => p.split.filter(z => z.lenderId === l.id))), z => z.int - z.fee - z.tax)) }, { h: 'PPh dipotong', cls: 'num', f: l => money(sum(DB.p2pLoans.flatMap(x => (x.payments || []).flatMap(p => p.split.filter(z => z.lenderId === l.id))), z => z.tax)) },
    { h: '', cls: 'right', f: l => w ? `<button class="btn sm" data-fnd-topup="${l.id}">Top-up</button> <button class="btn sm" data-fnd-wd="${l.id}">Tarik</button>` : '' }], DB.p2pLenders, { empty: 'Belum ada pemberi dana.' });
  return top + dataTable([{ h: 'Pinjaman', f: x => `<b>${esc(x.number)}</b> ${esc(x.borrower)}<div class="muted small">${esc(x.purpose || '')} · ${x.tenor} bln · ${x.rate}% p.a. (${(num(x.rate) / 365).toFixed(3)}%/hari)</div>` }, { h: 'Jumlah', cls: 'num', f: x => money(x.amount) },
    { h: 'Terdanai', f: x => `<div class="small">${money(p2pFunded(x))} (${Math.round(p2pFunded(x) / num(x.amount) * 100)}%)</div><div class="muted small">${(x.fundings || []).length} pemberi dana</div>` }, { h: 'Angsuran', cls: 'num', f: x => x.schedule ? `${(x.payments || []).length}/${x.schedule.length}<div class="muted small">${money(x.schedule[0].inst)}/bln</div>` : '—' },
    { h: 'Outstanding', cls: 'num', f: x => money(p2pOutstanding(x)) }, { h: 'Tunggakan', f: x => { const d = p2pDpd(x, T); return d ? `<span class="${d > 90 ? 'neg' : ''}">${d} hari</span>` : '—'; } }, { h: 'Status', f: x => `<span class="status ${P2P_ST[x.status][1]}">${P2P_ST[x.status][0]}</span>` },
    { h: '', cls: 'right', f: x => !w ? '' : x.status === 'listing' ? `<button class="btn sm" data-fnd-fund="${x.id}">Danai</button>${p2pFunded(x) >= num(x.amount) ? ` <button class="btn sm primary" data-fnd-disb="${x.id}">Cairkan</button>` : ''}` : x.status === 'disbursed' ? `<button class="btn sm" data-fnd-pay="${x.id}">Terima angsuran</button>${p2pDpd(x, T) > 90 ? ` <button class="btn sm ghost" data-fnd-default="${x.id}">Gagal bayar</button>` : ''}` : '' }], DB.p2pLoans.slice().sort((a, b) => b.date.localeCompare(a.date)), { empty: 'Belum ada pinjaman.' }) +
    `<p class="muted small">Batas manfaat ekonomi (bunga + biaya) mengikuti ketentuan OJK per hari; pinjaman dengan bunga di atas ${cfg.maxRateDay}% per hari ditolak. Dana pemberi dana di escrow bukan milik penyelenggara dan disajikan bersama liabilitas yang sama besar.</p>`;
}

/* ---------- 2. Uang elektronik ---------- */
const UE_KIND = { topup: 'Top-up', cashout: 'Tarik tunai / transfer keluar', merchant: 'Pembayaran merchant', transfer: 'Transfer antarpengguna', settle: 'Penyelesaian ke merchant' };
const ueCfg = () => ({ mdr: 0.3, cashoutFee: 2500, minGiro: 30, placements: [], ...(DB.company.emoney || {}) });
/* Satu baris ringkasan harian: {date, kind, amount, count, fee} */
function ueDayOps(rows, cfg = ueCfg(), alloc = numberAllocator()) {
  const ops = [], by = {};
  for (const r of rows) (by[r.date] = by[r.date] || []).push(r);
  for (const [date, R] of Object.entries(by).sort()) {
    const lines = [], g = k => R.filter(r => r.kind === k), s = (k, f = 'amount') => round2(sum(g(k), r => num(r[f])));
    if (s('topup')) lines.push({ acct: ftA('em_bank'), debit: s('topup') + s('topup', 'fee') }, { acct: ftA('em_float'), credit: s('topup') }, { acct: ftA('em_fee'), credit: s('topup', 'fee') });
    if (s('cashout')) { const fee = s('cashout', 'fee') || round2(sum(g('cashout'), r => num(r.count) * num(cfg.cashoutFee))); lines.push({ acct: ftA('em_float'), debit: s('cashout') + fee }, { acct: ftA('em_bank'), credit: s('cashout') }, { acct: ftA('em_fee'), credit: fee }); }
    if (s('merchant')) lines.push({ acct: ftA('em_float'), debit: s('merchant') }, { acct: ftA('em_merchant'), credit: s('merchant') });
    if (s('settle')) { const mdr = s('settle', 'fee') || Math.round(s('settle') * num(cfg.mdr) / 100); lines.push({ acct: ftA('em_merchant'), debit: s('settle') }, { acct: ftA('em_bank'), credit: s('settle') - mdr }, { acct: ftA('em_mdr'), credit: mdr }); }
    const id = uid();
    if (lines.length) ops.push({ coll: 'journals', data: ftJ(date, `Uang elektronik ${fmtDate(date)}: ${R.map(r => `${UE_KIND[r.kind]} ${_nf.format(num(r.count) || 0)}×`).join(', ')}`, lines, { ueDayId: id }, alloc) });
    ops.push({ coll: 'ueDays', data: { id, date, rows: R, journalId: ops.at(-1)?.coll === 'journals' ? ops.at(-1).data.id : null } });
  }
  return ops;
}
/* CSV: tanggal, jenis (topup/cashout/merchant/transfer/settle), jumlah, jumlah transaksi, biaya */
function ueParse(text) {
  const rows = parseCSV(text, text.includes(';') ? ';' : ','), out = [], alias = { 'top-up': 'topup', topup: 'topup', isi: 'topup', tarik: 'cashout', cashout: 'cashout', withdraw: 'cashout', merchant: 'merchant', bayar: 'merchant', payment: 'merchant', transfer: 'transfer', p2p: 'transfer', settle: 'settle', settlement: 'settle', penyelesaian: 'settle' };
  for (const r of rows) { let [d, k, a, c, f] = [0, 1, 2, 3, 4].map(i => String(r[i] ?? '').trim()); const m = d.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/); if (m) d = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; const kind = alias[k.toLowerCase()];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !kind) continue; const n = x => num(String(x || '').replace(/\./g, '').replace(',', '.')); out.push({ date: d, kind, amount: n(a), count: n(c), fee: n(f) }); }
  const seen = new Set(DB.ueDays.flatMap(x => x.rows.map(r => `${x.date}|${r.kind}`)));
  return out.filter(r => !seen.has(`${r.date}|${r.kind}`));
}
/* Penempatan dana float: total penempatan ≥ liabilitas float; porsi giro bank KBMI 4 ≥ batas minimum */
function uePlacement(asOf = todayISO(), cfg = ueCfg()) {
  const float = acctBalance(ftA('em_float'), null, asOf), P = (cfg.placements.length ? cfg.placements : [{ acct: ftA('em_bank'), cat: 'giro4' }]).map(p => ({ ...p, bal: round2(acctBalance(p.acct, null, asOf)) }));
  const tot = sum(P, p => p.bal), giro = sum(P.filter(p => p.cat === 'giro4'), p => p.bal);
  return { float: round2(float), P, tot: round2(tot), giro: round2(giro), cover: float ? Math.round(tot / float * 1000) / 10 : 0, giroPct: float ? Math.round(giro / float * 1000) / 10 : 0, ok: tot >= float && (!float || giro / float * 100 >= num(cfg.minGiro)) };
}
const UE_CAT = { giro4: 'Giro bank KBMI 4', sbn: 'SBN / instrumen BI', other: 'Lainnya' };
function pageEmoney(params) {
  const head = pageHead('Uang Elektronik', '', 'Penerbit uang elektronik atau dompet digital: saldo pengguna adalah liabilitas (dana float) yang wajib ditempatkan pada bank/instrumen yang diizinkan. Ringkasan transaksi harian dibukukan ke dana float, utang merchant, dan pendapatan biaya serta MDR.') + indTabs('#/emoney');
  if (!indOn('emoney')) return head + indGate('emoney');
  const w = can('write'), T = todayISO(), cfg = ueCfg(), P = uePlacement(T, cfg), D = DB.ueDays.slice().sort((a, b) => b.date.localeCompare(a.date)), rec = DB.company.emoney?.recon;
  const mo = T.slice(0, 7), M = DB.ueDays.filter(d => d.date.startsWith(mo)).flatMap(d => d.rows);
  return head + `<div class="filters">${w ? `<button class="btn primary" data-ue-import>${icon('upload', 16)} Impor ringkasan harian</button><button class="btn" data-ue-recon>Rekonsiliasi saldo pengguna</button>` : ''}${can('admin') ? `<button class="btn" data-ue-cfg>${icon('gear', 16)} MDR & penempatan</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Dana float (liabilitas)</span><b>${money(P.float)}</b></div><div class="kpi ${P.tot < P.float ? 'warn' : ''}"><span>Penempatan</span><b>${money(P.tot)}</b><small>${P.cover}% dari float</small></div><div class="kpi ${P.giroPct < cfg.minGiro && P.float ? 'warn' : ''}"><span>Giro KBMI 4</span><b>${P.giroPct}%</b><small>minimum ${cfg.minGiro}%</small></div>
      <div class="kpi"><span>Utang merchant</span><b>${money(acctBalance(ftA('em_merchant')))}</b></div><div class="kpi"><span>Volume ${mo}</span><b>${money(sum(M.filter(r => r.kind !== 'settle'), r => num(r.amount)))}</b><small>${_nf.format(sum(M.filter(r => r.kind !== 'settle'), r => num(r.count)))} transaksi</small></div><div class="kpi"><span>Pendapatan ${mo}</span><b>${money(acctBalance(ftA('em_mdr'), mo + '-01', T) + acctBalance(ftA('em_fee'), mo + '-01', T))}</b></div></div>` +
    (rec ? `<div class="card ${Math.abs(rec.diff) >= 1 ? 'warn' : ''}"><b>Rekonsiliasi ${fmtDate(rec.date)}</b>: saldo pengguna menurut sistem ${money(rec.users)} · buku besar ${money(rec.gl)} · selisih <b class="${Math.abs(rec.diff) >= 1 ? 'neg' : ''}">${money(rec.diff)}</b></div>` : '') +
    `<h3>Penempatan dana float</h3>` + dataTable([{ h: 'Rekening', f: p => esc(byId('accounts', p.acct)?.name || '') }, { h: 'Kategori', f: p => UE_CAT[p.cat] }, { h: 'Saldo', cls: 'num', f: p => money(p.bal) }, { h: '% float', cls: 'num', f: p => P.float ? (p.bal / P.float * 100).toFixed(1) + '%' : '—' }], P.P) +
    `<h3>Ringkasan harian</h3>` + dataTable([{ h: 'Tanggal', f: d => fmtDate(d.date) }, ...Object.entries(UE_KIND).map(([k, l]) => ({ h: l, cls: 'num', f: d => { const r = d.rows.filter(r => r.kind === k); return r.length ? `${money(sum(r, r => num(r.amount)))}<div class="muted small">${_nf.format(sum(r, r => num(r.count)))}×</div>` : ''; } }))], D.slice(0, 60), { empty: 'Belum ada ringkasan transaksi.' }) +
    `<p class="muted small">Transfer antarpengguna tidak mengubah total dana float sehingga hanya dicatat sebagai statistik. Pembayaran merchant memindahkan saldo pengguna menjadi utang merchant; saat penyelesaian, MDR ${cfg.mdr}% (bila tidak diisi) diakui sebagai pendapatan.</p>`;
}

CLICK_EXT.push(
  ['[data-fnd-lender]', (x, e, { W }) => W(async () => { const n = await promptDialog('Nama pemberi dana:', { title: 'Pemberi dana' }); if (!n || !n.trim()) return; const res = await confirmDialog('Pemberi dana subjek pajak dalam negeri? (Batal = luar negeri, PPh 26)');
    try { await commitBatch([{ coll: 'p2pLenders', data: { id: uid(), name: n.trim(), resident: res, moves: [] } }], 'Pemberi dana'); toast('Pemberi dana ditambahkan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-fnd-topup]', (x, e, { W }) => W(async () => { const l = byId('p2pLenders', x.dataset.fndTopup), v = await promptDialog(`Top-up dana ${l.name} ke escrow:`, { title: 'Top-up', type: 'number' }); if (v == null || !(num(v) > 0)) return; const d = todayISO(); if (!await closeGuard([d])) return;
    try { await commitBatch(p2pTopupOps(l, { date: d, amount: num(v) }), 'Top-up escrow'); toast('Top-up dicatat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-fnd-wd]', (x, e, { W }) => W(async () => { const l = byId('p2pLenders', x.dataset.fndWd), v = await promptDialog(`Tarik dana ${l.name} (saldo ${money(p2pLenderBal(l))}):`, { title: 'Penarikan', type: 'number' }); if (v == null || !(num(v) > 0)) return; const d = todayISO(); if (!await closeGuard([d])) return;
    try { await commitBatch(p2pTopupOps(l, { date: d, amount: num(v), kind: 'withdraw' }), 'Penarikan escrow'); toast('Penarikan dicatat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-fnd-loan]', (x, e, { W }) => W(() => { const cfg = p2pCfg();
    const m = openModal({ title: 'Pinjaman baru', body: `<form data-fndf class="grid g2" onsubmit="return false">${field('Peminjam', '<input class="input" name="borrower">')}${field('Tujuan', '<input class="input" name="purpose" placeholder="mis. modal kerja warung">')}${field('Jumlah', '<input class="input num" type="number" name="amount">')}${field('Tenor (bulan)', '<input class="input num" type="number" name="tenor" value="6">')}${field('Bunga (% per tahun)', '<input class="input num" type="number" step="0.01" name="rate" value="24">')}${field('Biaya platform (% dipotong saat pencairan)', `<input class="input num" type="number" step="0.01" name="feePct" value="${cfg.feePct}">`)}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Tayangkan</button>' });
    const f = $('[data-fndf]', m.el);
    $('[data-ok]', m.el).onclick = async () => { const d = todayISO(), y = { id: uid(), number: `PJ-${d.slice(0, 4)}-${String(DB.p2pLoans.length + 1).padStart(5, '0')}`, date: d, borrower: f.borrower.value.trim(), purpose: f.purpose.value.trim(), amount: num(f.amount.value), tenor: Math.round(num(f.tenor.value)), rate: num(f.rate.value), feePct: num(f.feePct.value), fundings: [], status: 'listing' };
      if (!y.borrower || !(y.amount > 0) || !(y.tenor > 0)) return toast('Isi peminjam, jumlah, dan tenor', 'err');
      const perDay = (y.rate + y.feePct * 12 / y.tenor) / 365; if (perDay > cfg.maxRateDay) return toast(`Manfaat ekonomi ${perDay.toFixed(3)}%/hari melebihi batas ${cfg.maxRateDay}%/hari`, 'err');
      try { await commitBatch([{ coll: 'p2pLoans', data: y }], 'Pinjaman P2P'); m.close(); toast('Pinjaman ditayangkan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
  ['[data-fnd-fund]', (x, e, { W }) => W(async () => { const y = byId('p2pLoans', x.dataset.fndFund), L = DB.p2pLenders.filter(l => p2pLenderBal(l) > 0); if (!L.length) return toast('Tidak ada pemberi dana dengan saldo escrow', 'err');
    const n = await promptDialog(`Pemberi dana (ketik nama): ${L.map(l => `${l.name} [${money(p2pLenderBal(l))}]`).join(', ')}`, { title: 'Danai ' + y.number }); if (!n) return; const l = L.find(l => l.name.toLowerCase() === n.trim().toLowerCase()); if (!l) return toast('Pemberi dana tidak ditemukan', 'err');
    const v = await promptDialog(`Jumlah pendanaan (sisa kebutuhan ${money(num(y.amount) - p2pFunded(y))}):`, { title: 'Danai ' + y.number, type: 'number', value: String(Math.min(num(y.amount) - p2pFunded(y), p2pLenderBal(l))) }); if (v == null || !(num(v) > 0)) return;
    try { await commitBatch([{ coll: 'p2pLoans', data: p2pFund(y, l.id, num(v)) }], 'Pendanaan'); toast('Pendanaan dicatat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-fnd-disb]', (x, e, { W }) => W(async () => { const y = byId('p2pLoans', x.dataset.fndDisb), d = todayISO(), fee = Math.round(num(y.amount) * num(y.feePct) / 100); if (!await confirmDialog(`Cairkan ${money(y.amount)} ke ${y.borrower}? Biaya platform ${money(fee)} dipotong; diterima ${money(num(y.amount) - fee)}.`)) return; if (!await closeGuard([d])) return;
    try { await commitBatch(p2pDisburseOps(y, d), 'Pencairan P2P'); toast('Pinjaman dicairkan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-fnd-pay]', (x, e, { W }) => W(async () => { const y = byId('p2pLoans', x.dataset.fndPay), d = todayISO(), C = p2pPayCalc(y, d); if (!await confirmDialog(`Angsuran ke-${C.s.n}: ${money(C.s.inst)}${C.pen ? ` + denda ${money(C.pen)} (${C.late} hari)` : ''}. Biaya layanan ${money(C.svc)}, PPh 23 ${money(C.t23)}, PPh 26 ${money(C.t26)}; ke pemberi dana ${money(sum(C.split, z => z.net))}. Terima?`)) return; if (!await closeGuard([d])) return;
    try { await commitBatch(p2pPayOps(y, d), 'Angsuran P2P'); toast('Angsuran diterima & dibagi'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-fnd-default]', (x, e, { W }) => W(async () => { const y = byId('p2pLoans', x.dataset.fndDefault); if (!await confirmDialog(`Tandai ${y.number} gagal bayar? Kerugian ${money(p2pOutstanding(y))} ditanggung pemberi dana; penagihan tetap berjalan.`)) return;
    try { await commitBatch([{ coll: 'p2pLoans', data: { ...y, status: 'default', defaultDate: todayISO() } }], 'Gagal bayar'); toast('Ditandai gagal bayar'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-fnd-sweep]', (x, e, { W }) => W(async () => { const d = todayISO(), ops = p2pSweepOps(d, firstBank()); if (!ops.length) return; if (!await confirmDialog(`Pindahkan ${money(ops[0].data.lines[0].debit)} (pendapatan platform & PPh dipotong) dari escrow ke ${byId('accounts', firstBank())?.name}?`)) return; if (!await closeGuard([d])) return;
    try { await commitBatch(ops, 'Sapu escrow'); toast('Dana dipindahkan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-fnd-cfg]', (x, e, { A }) => A(async () => { const c = p2pCfg(), a = await promptDialog('Biaya platform bawaan (% pinjaman):', { title: 'Pengaturan P2P', type: 'number', value: String(c.feePct) }); if (a == null) return; const b = await promptDialog('Biaya layanan pemberi dana (% dari bunga):', { title: 'Pengaturan P2P', type: 'number', value: String(c.svcPct) }); if (b == null) return;
    const p = await promptDialog('Denda keterlambatan (% angsuran per hari):', { title: 'Pengaturan P2P', type: 'number', value: String(c.penalty) }); if (p == null) return;
    try { await saveCompany({ ...DB.company, p2p: { ...(DB.company.p2p || {}), feePct: num(a), svcPct: num(b), penalty: num(p) } }); toast('Disimpan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-ue-import]', (x, e, { W }) => W(() => {
    const m = openModal({ title: 'Impor ringkasan transaksi harian', body: `<p class="small">CSV: <code>tanggal; jenis; jumlah; jumlah transaksi; biaya</code>. Jenis: topup, cashout, merchant, transfer, settle. Biaya kosong: tarik tunai memakai biaya per transaksi, penyelesaian merchant memakai MDR. Tanggal + jenis yang sudah diimpor dilewati.</p><textarea class="input" rows="8" data-ue-text placeholder="01/12/2026;topup;250.000.000;1200;0"></textarea><p class="small" data-ue-info></p>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Impor & bukukan</button>' });
    const ta = $('[data-ue-text]', m.el); ta.addEventListener('input', () => { const R = ueParse(ta.value); $('[data-ue-info]', m.el).textContent = R.length ? `${R.length} baris baru, ${new Set(R.map(r => r.date)).size} hari` : ''; });
    $('[data-ok]', m.el).onclick = async () => { const R = ueParse(ta.value); if (!R.length) return toast('Tidak ada baris baru', 'err'); if (!await closeGuard([...new Set(R.map(r => r.date))])) return;
      try { await commitBatch(ueDayOps(R), 'Uang elektronik'); m.close(); toast(`${R.length} baris dibukukan`); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
  ['[data-ue-recon]', (x, e, { W }) => W(async () => { const d = todayISO(), gl = acctBalance(ftA('em_float'), null, d), v = await promptDialog(`Total saldo seluruh pengguna menurut sistem uang elektronik per ${fmtDate(d)} (buku besar ${money(gl)}):`, { title: 'Rekonsiliasi dana float', type: 'number' }); if (v == null || v === '') return;
    try { await saveCompany({ ...DB.company, emoney: { ...(DB.company.emoney || {}), recon: { date: d, users: num(v), gl: round2(gl), diff: round2(num(v) - gl) } } }); toast(Math.abs(num(v) - gl) < 1 ? 'Saldo cocok' : 'Ada selisih ' + money(num(v) - gl), Math.abs(num(v) - gl) < 1 ? '' : 'err'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-ue-cfg]', (x, e, { A }) => A(() => { const c = ueCfg(), banks = DB.accounts.filter(a => a.type === 'bank'), pl = Object.fromEntries((c.placements || []).map(p => [p.acct, p.cat]));
    const m = openModal({ title: 'MDR & penempatan dana float', body: `<form data-uef class="grid g3" onsubmit="return false">${field('MDR (%)', `<input class="input num" type="number" step="0.01" name="mdr" value="${c.mdr}">`)}${field('Biaya tarik tunai / transaksi', `<input class="input num" type="number" name="fee" value="${c.cashoutFee}">`)}${field('Minimum giro KBMI 4 (% float)', `<input class="input num" type="number" name="minGiro" value="${c.minGiro}">`)}</form>
      <h4>Rekening penempatan</h4><table class="table compact"><tbody>${banks.map(b => `<tr><td>${esc(b.code)} ${esc(b.name)}</td><td><select class="input" data-ue-pl="${b.id}"><option value="">Bukan penempatan</option>${Object.entries(UE_CAT).map(([k, l]) => `<option value="${k}" ${pl[b.id] === k ? 'selected' : ''}>${l}</option>`).join('')}</select></td></tr>`).join('')}</tbody></table>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
    $('[data-ok]', m.el).onclick = async () => { const f = $('[data-uef]', m.el), placements = $$('[data-ue-pl]', m.el).filter(s => s.value).map(s => ({ acct: s.dataset.uePl, cat: s.value }));
      try { await saveCompany({ ...DB.company, emoney: { ...(DB.company.emoney || {}), mdr: num(f.mdr.value), cashoutFee: num(f.fee.value), minGiro: num(f.minGiro.value), placements } }); m.close(); toast('Disimpan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
);
