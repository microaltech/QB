'use strict';
/* =========================================================
   Batch AO — Keuangan grup, lindung nilai & pajak lanjutan
   1. Konsolidasi lanjutan (PSAK 22/65): goodwill, kepentingan nonpengendali (KNP),
      eliminasi laba antarperusahaan yang belum terealisasi dalam persediaan
   2. Kontrak forward & swap valas (PSAK 71): nilai wajar, mark-to-market, lindung nilai arus kas sederhana
   3. Restitusi PPN lebih bayar: pengajuan (normal/pengembalian pendahuluan), status, SKP, pencairan
   4. Draf SPT Tahunan PPh Orang Pribadi (1770 / 1770 S / 1770 SS) untuk pemilik, termasuk norma (NPPN)
   ========================================================= */
SYS_ACCOUNTS.push(
  ['a1260', '1-1260', 'Aset Derivatif', 'oca', 'deriv_asset'],
  ['a2350', '2-2350', 'Liabilitas Derivatif', 'ocl', 'deriv_liab'],
  ['a3610', '3-3610', 'Cadangan Lindung Nilai Arus Kas', 'equity', 'hedge_oci'],
  ['a7360', '7-7360', 'Laba (Rugi) Derivatif Valas', 'oi', 'deriv_gain'],
  ['a1597', '1-1597', 'Piutang Restitusi PPN', 'oca', 'vat_refund'],
  ['a6880', '6-6880', 'Beban Restitusi PPN Ditolak', 'oe', 'vat_refund_loss'],
);
Object.assign(FISCAL_SYS_DEFAULT, { vat_refund_loss: 'nd' });

/* ---------------------------------------------------------
   1. Konsolidasi lanjutan
   --------------------------------------------------------- */
const consolAdvCfg = () => ({ subs: [], urp: [], ...(DB.company.consolAdv || {}) });
/* res = hasil consolidate(); cfg.subs: [{name, pct, cost, eqAcq, fvAdj, impair}], cfg.urp: [{seller, buyer, inv, gm}] */
function consolAdvanced(res, cfg = consolAdvCfg()) {
  const names = res.companies.map(c => c.name), col = n => names.indexOf(n);
  const eqOf = i => round2(sum(res.bs.equity, r => r.v[i] || 0));
  const entries = [], subs = [];
  /* Laba antarperusahaan belum terealisasi: persediaan pembeli × margin kotor penjual */
  const urp = (cfg.urp || []).filter(u => num(u.inv) > 0).map(u => ({ ...u, amt: Math.round(num(u.inv) * num(u.gm) / 100) }));
  for (const u of urp) entries.push({ desc: `Laba belum terealisasi: persediaan ${u.buyer} dari ${u.seller} (${num(u.gm)}% × ${money(num(u.inv))})`, lines: [['Harga pokok penjualan', u.amt, 0], ['Persediaan', 0, u.amt]] });
  for (const s of cfg.subs || []) {
    const i = col(s.name); if (i < 0 || !(num(s.pct) > 0)) continue;
    const p = Math.min(100, num(s.pct)) / 100, fvna = num(s.eqAcq) + num(s.fvAdj), gw = round2(num(s.cost) - p * fvna), nciAcq = round2((1 - p) * fvna);
    const upUrp = sum(urp.filter(u => u.seller === s.name), u => u.amt), eqNow = eqOf(i) + num(s.fvAdj), post = round2(eqNow - fvna - upUrp);
    const netI = round2((res.net[i] || 0) - upUrp), nci = round2(nciAcq + (1 - p) * post), nciPL = round2((1 - p) * netI);
    subs.push({ name: s.name, pct: p * 100, fvna, gw, goodwill: Math.max(0, gw - num(s.impair)), bargain: gw < 0 ? -gw : 0, nciAcq, post, nci, nciPL, eqNow, cost: num(s.cost), impair: num(s.impair) });
    entries.push({ desc: `Eliminasi investasi pada ${s.name} (${round2(p * 100)}%)`, lines: [['Ekuitas entitas anak saat akuisisi', num(s.eqAcq), 0], ...(num(s.fvAdj) ? [['Penyesuaian nilai wajar aset neto', num(s.fvAdj), 0]] : []), ...(gw > 0 ? [['Goodwill', gw, 0]] : []), ['Investasi pada entitas anak', 0, num(s.cost)], ['Kepentingan nonpengendali', 0, nciAcq], ...(gw < 0 ? [['Keuntungan pembelian dengan diskon', 0, -gw]] : [])] });
    if (round2((1 - p) * post)) entries.push({ desc: `Bagian KNP atas perubahan ekuitas ${s.name} sejak akuisisi`, lines: [['Saldo laba konsolidasian', round2((1 - p) * post), 0], ['Kepentingan nonpengendali', 0, round2((1 - p) * post)]] });
    if (num(s.impair)) entries.push({ desc: `Penurunan nilai goodwill ${s.name}`, lines: [['Rugi penurunan nilai goodwill', num(s.impair), 0], ['Goodwill', 0, num(s.impair)]] });
  }
  const T = list => sum(list, r => r.total), urpT = sum(urp, u => u.amt), invT = sum(subs, s => s.cost), gwT = sum(subs, s => s.goodwill), fvT = sum(subs, s => num((cfg.subs || []).find(x => x.name === s.name)?.fvAdj));
  const assets = round2(T(res.bs.asset) - invT + gwT + fvT - urpT), liab = round2(T(res.bs.liability)), nciT = round2(sum(subs, s => s.nci)), equity = round2(assets - liab);
  const net = round2(res.netTotal - urpT - sum(subs, s => s.impair) + sum(subs, s => s.bargain)), nciPLT = round2(sum(subs, s => s.nciPL));
  return { subs, urp, entries, urpT, assets, liab, equity, nci: nciT, parentEquity: round2(equity - nciT), net, nciPL: nciPLT, parentNet: round2(net - nciPLT) };
}
function consolAdvHTML(res) {
  const cfg = consolAdvCfg(), A = consolAdvanced(res, cfg), adm = can('admin');
  return `<div class="card"><div class="row" style="justify-content:space-between"><h3>Konsolidasi lanjutan — goodwill, KNP & laba antarperusahaan</h3>${adm ? '<button class="btn sm" data-cadv>Atur kepemilikan & persediaan antarperusahaan</button>' : ''}</div>
    ${A.subs.length || A.urp.length ? `<div class="kpis row"><div class="kpi"><span>Total aset konsolidasian</span><b>${money(A.assets)}</b></div><div class="kpi"><span>Ekuitas pemilik entitas induk</span><b>${money(A.parentEquity)}</b></div><div class="kpi"><span>Kepentingan nonpengendali</span><b>${money(A.nci)}</b></div><div class="kpi"><span>Laba bersih — induk</span><b>${money(A.parentNet)}</b></div><div class="kpi"><span>Laba bersih — KNP</span><b>${money(A.nciPL)}</b></div><div class="kpi"><span>Laba belum terealisasi</span><b>${money(A.urpT)}</b></div></div>` +
    dataTable([{ h: 'Entitas anak', f: s => esc(s.name) }, { h: 'Kepemilikan', cls: 'num', f: s => _nf.format(s.pct) + '%' }, { h: 'Harga perolehan', cls: 'num', f: s => money(s.cost) }, { h: 'Nilai wajar aset neto', cls: 'num', f: s => money(s.fvna) }, { h: 'Goodwill', cls: 'num', f: s => s.bargain ? `<span class="pos">diskon ${money(s.bargain)}</span>` : money(s.goodwill) }, { h: 'KNP awal', cls: 'num', f: s => money(s.nciAcq) }, { h: 'Perubahan sejak akuisisi', cls: 'num', f: s => money(s.post) }, { h: 'KNP akhir', cls: 'num', f: s => money(s.nci) }, { h: 'Laba KNP periode', cls: 'num', f: s => money(s.nciPL) }], A.subs, { empty: 'Belum ada entitas anak yang diatur.' }) +
    `<h4>Jurnal eliminasi (kertas kerja)</h4>${A.entries.map(e => `<table class="table compact"><thead><tr><th>${esc(e.desc)}</th><th class="num">Debit</th><th class="num">Kredit</th></tr></thead><tbody>${e.lines.map(([a, d, c]) => `<tr><td>${c ? '&nbsp;&nbsp;&nbsp;&nbsp;' : ''}${esc(a)}</td><td class="num">${d ? money(d) : ''}</td><td class="num">${c ? money(c) : ''}</td></tr>`).join('')}</tbody></table>`).join('')}` : '<p class="muted">Isi persentase kepemilikan, harga perolehan, dan ekuitas entitas anak saat akuisisi untuk menghitung goodwill dan KNP; isi persediaan antarperusahaan yang masih dipegang pembeli untuk mengeliminasi laba belum terealisasi.</p>'}
    <p class="muted small">KNP diukur dengan metode proporsional atas aset neto teridentifikasi. Laba belum terealisasi dari penjualan ke atas (entitas anak → induk) ikut mengurangi bagian KNP. Ekuitas entitas anak saat ini diambil dari kolom entitas tersebut di laporan konsolidasi di atas; investasi di laporan induk dianggap dicatat dengan metode biaya.</p></div>`;
}
function openConsolAdv() {
  const cfg = consolAdvCfg(), names = (GROUP.data || []).map(c => c.name), others = names.slice(1);
  const srow = s => `<tr data-cs><td><select class="input" name="name">${names.map(n => `<option ${n === s.name ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></td><td><input class="input num" type="number" step="any" name="pct" value="${s.pct ?? 80}"></td><td><input class="input num" type="number" name="cost" value="${s.cost || ''}"></td><td><input class="input num" type="number" name="eqAcq" value="${s.eqAcq || ''}"></td><td><input class="input num" type="number" name="fvAdj" value="${s.fvAdj || ''}"></td><td><input class="input num" type="number" name="impair" value="${s.impair || ''}"></td><td><button type="button" class="icon-btn" data-rdel>${icon('trash', 16)}</button></td></tr>`;
  const urow = u => `<tr data-cu><td><select class="input" name="seller">${names.map(n => `<option ${n === u.seller ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></td><td><select class="input" name="buyer">${names.map(n => `<option ${n === u.buyer ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></td><td><input class="input num" type="number" name="inv" value="${u.inv || ''}"></td><td><input class="input num" type="number" step="any" name="gm" value="${u.gm ?? 25}"></td><td><button type="button" class="icon-btn" data-rdel>${icon('trash', 16)}</button></td></tr>`;
  const m = openModal({ title: 'Konsolidasi lanjutan', size: 'xl', body: `<form data-caf onsubmit="return false"><h4>Entitas anak</h4><table class="table compact"><thead><tr><th>Entitas</th><th class="num">Kepemilikan %</th><th class="num">Harga perolehan investasi</th><th class="num">Ekuitas saat akuisisi</th><th class="num">Penyesuaian nilai wajar</th><th class="num">Penurunan nilai goodwill (akumulasi)</th><th></th></tr></thead><tbody data-csb>${(cfg.subs.length ? cfg.subs : others.map(n => ({ name: n }))).map(srow).join('')}</tbody></table><button type="button" class="btn sm" data-sadd>${icon('plus', 14)} Entitas anak</button>
    <h4>Persediaan antarperusahaan yang masih dipegang pembeli</h4><table class="table compact"><thead><tr><th>Penjual</th><th>Pembeli</th><th class="num">Nilai persediaan (harga transfer)</th><th class="num">Margin kotor penjual %</th><th></th></tr></thead><tbody data-cub>${cfg.urp.map(urow).join('')}</tbody></table><button type="button" class="btn sm" data-uadd>${icon('plus', 14)} Baris</button></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-caf]', m.el);
  m.el.addEventListener('click', e => { if (e.target.closest('[data-sadd]')) $('[data-csb]', f).insertAdjacentHTML('beforeend', srow({ name: others[0] })); if (e.target.closest('[data-uadd]')) $('[data-cub]', f).insertAdjacentHTML('beforeend', urow({ seller: others[0], buyer: names[0] })); const d = e.target.closest('[data-rdel]'); if (d) d.closest('tr').remove(); });
  $('[data-ok]', m.el).onclick = async () => {
    const g = (tr, k) => $(`[name=${k}]`, tr).value, subs = $$('tr[data-cs]', f).map(tr => ({ name: g(tr, 'name'), pct: num(g(tr, 'pct')), cost: num(g(tr, 'cost')), eqAcq: num(g(tr, 'eqAcq')), fvAdj: num(g(tr, 'fvAdj')), impair: num(g(tr, 'impair')) })).filter(s => s.pct > 0);
    const urp = $$('tr[data-cu]', f).map(tr => ({ seller: g(tr, 'seller'), buyer: g(tr, 'buyer'), inv: num(g(tr, 'inv')), gm: num(g(tr, 'gm')) })).filter(u => u.inv > 0 && u.seller !== u.buyer);
    try { await saveCompany({ ...DB.company, consolAdv: { subs, urp } }); m.close(); toast('Disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
if (typeof drawConsolidation === 'function') {
  const _drawConsol = drawConsolidation;
  drawConsolidation = async function (box) {
    await _drawConsol(box);
    if (!GROUP.data || !box.querySelector('.rpt')) return;
    const r = periodRange(GROUP.period); box.insertAdjacentHTML('beforeend', consolAdvHTML(consolidate(GROUP.data, r.from, r.to)));
  };
}

/* ---------------------------------------------------------
   2. Forward & swap valas
   --------------------------------------------------------- */
/* Nilai wajar (sederhana, tanpa diskonto): beli valas = nosional × (kurs forward pasar − kurs kontrak); jual = kebalikannya */
const fxdFV = (d, mkt) => round2(num(d.notional) * (num(mkt) - num(d.rate)) * (d.dir === 'sell' ? -1 : 1));
const fxdLast = d => (d.marks || []).slice().sort((a, b) => a.date.localeCompare(b.date)).pop() || null;
const fxdCarry = d => d.settled ? 0 : num(fxdLast(d)?.fv);
const fxdHedge = d => d.hedge === 'cf';
/* Jurnal: balik posisi nilai wajar sebelumnya, catat yang baru; selisih ke laba rugi (atau OCI bila lindung nilai arus kas) */
function fxdPosLines(fv, desc) { return fv > 0 ? [{ acct: sysAcct('deriv_asset').id, debit: fv, credit: 0, desc }] : fv < 0 ? [{ acct: sysAcct('deriv_liab').id, debit: 0, credit: -fv, desc }] : []; }
const fxdNeg = L => L.map(l => ({ ...l, debit: l.credit, credit: l.debit }));
function fxdMarkJournal(d, date, mkt, alloc = numberAllocator()) {
  const prev = fxdCarry(d), fv = fxdFV(d, mkt), delta = round2(fv - prev), pl = sysAcct(fxdHedge(d) ? 'hedge_oci' : 'deriv_gain').id;
  const lines = [...fxdNeg(fxdPosLines(prev, 'Balik nilai wajar sebelumnya')), ...fxdPosLines(fv, `Nilai wajar ${d.number} @ ${mkt}`)];
  if (delta) lines.push({ acct: pl, debit: delta < 0 ? -delta : 0, credit: delta > 0 ? delta : 0, desc: fxdHedge(d) ? 'Perubahan nilai wajar — bagian efektif (OCI)' : 'Laba/rugi nilai wajar derivatif' });
  return { j: { id: uid(), number: alloc('journal'), date, memo: `Mark-to-market ${d.kind === 'swap' ? 'swap' : 'forward'} ${d.currency} ${d.number}`, fxdId: d.id, created: new Date().toISOString(), lines }, mark: { date, mkt: num(mkt), fv, delta } };
}
/* Penyelesaian neto (NDF): kas = nosional × (spot − kurs kontrak); OCI direklasifikasi ke laba rugi */
function fxdSettleJournal(d, date, spot, bank, alloc = numberAllocator()) {
  const cash = fxdFV(d, spot), prev = fxdCarry(d), lines = [...fxdNeg(fxdPosLines(prev, 'Penghentian posisi nilai wajar'))];
  if (cash) lines.push({ acct: bank, debit: cash > 0 ? cash : 0, credit: cash < 0 ? -cash : 0, desc: `Penyelesaian neto ${d.number} @ ${spot}` });
  const diff = round2(cash - prev), oci = fxdHedge(d) ? round2(sum((d.marks || []), mk => mk.delta)) : 0, G = sysAcct('deriv_gain').id;
  if (diff) lines.push({ acct: fxdHedge(d) ? sysAcct('hedge_oci').id : G, debit: diff < 0 ? -diff : 0, credit: diff > 0 ? diff : 0, desc: 'Selisih penyelesaian' });
  const reclass = round2(oci + (fxdHedge(d) ? diff : 0));
  if (reclass) lines.push({ acct: sysAcct('hedge_oci').id, debit: reclass > 0 ? reclass : 0, credit: reclass < 0 ? -reclass : 0, desc: 'Reklasifikasi cadangan lindung nilai' }, { acct: G, debit: reclass < 0 ? -reclass : 0, credit: reclass > 0 ? reclass : 0, desc: 'Reklasifikasi ke laba rugi' });
  return { id: uid(), number: alloc('journal'), date, memo: `Penyelesaian ${d.kind === 'swap' ? 'swap (kaki jauh)' : 'forward'} ${d.currency} ${d.number}`, fxdId: d.id, created: new Date().toISOString(), lines: lines.filter(l => l.debit || l.credit) };
}
/* Swap: kaki dekat = pertukaran tunai valas (jurnal antar rekening) pada kurs spot */
function fxdNearJournal(d, idrBank, fxBank, alloc = numberAllocator()) {
  const idr = round2(num(d.notional) * num(d.nearRate)), buyFx = d.dir === 'sell';
  return { id: uid(), number: alloc('journal'), date: d.tradeDate, memo: `Swap ${d.number} kaki dekat: ${d.dir === 'sell' ? 'beli' : 'jual'} ${d.currency} ${_nf.format(num(d.notional))} @ ${d.nearRate}`, fxdId: d.id, created: new Date().toISOString(),
    lines: buyFx ? [{ acct: fxBank, debit: idr, credit: 0, desc: 'Valas diterima' }, { acct: idrBank, debit: 0, credit: idr, desc: 'Rupiah dibayar' }] : [{ acct: idrBank, debit: idr, credit: 0, desc: 'Rupiah diterima' }, { acct: fxBank, debit: 0, credit: idr, desc: 'Valas diserahkan' }] };
}
function pageFxDeriv(params) {
  const w = can('write'), L = DB.fxDerivs.slice().sort((a, b) => a.maturity.localeCompare(b.maturity));
  const open = L.filter(d => !d.settled), fvA = sum(open, d => Math.max(0, fxdCarry(d))), fvL = sum(open, d => Math.min(0, fxdCarry(d)));
  return pageHead('Forward & Swap Valas', w ? `<button class="btn primary" data-fxd>${icon('plus', 16)} Kontrak baru</button>` : '', 'Kontrak forward dan swap valuta asing: nilai wajar per tanggal pelaporan, jurnal mark-to-market, penetapan lindung nilai arus kas, dan penyelesaian.') + tabs(ACCT_TABS, '#/fx-deriv') +
    `<div class="kpis row"><div class="kpi"><span>Kontrak terbuka</span><b>${open.length}</b></div><div class="kpi"><span>Aset derivatif</span><b>${money(fvA)}</b></div><div class="kpi"><span>Liabilitas derivatif</span><b>${money(-fvL)}</b></div><div class="kpi ${open.some(d => d.maturity <= addDays(todayISO(), 14)) ? 'warn' : ''}"><span>Jatuh tempo ≤ 14 hari</span><b>${open.filter(d => d.maturity <= addDays(todayISO(), 14)).length}</b></div></div>` +
    dataTable([{ h: 'No.', f: d => `<b>${esc(d.number)}</b><div class="muted small">${esc(d.bank || '')}</div>` }, { h: 'Jenis', f: d => (d.kind === 'swap' ? 'Swap' : 'Forward') + (fxdHedge(d) ? ' <span class="pill">lindung nilai</span>' : '') }, { h: 'Posisi', f: d => `${d.dir === 'sell' ? 'Jual' : 'Beli'} ${esc(d.currency)} ${_nf.format(num(d.notional))}` }, { h: 'Kurs kontrak', cls: 'num', f: d => _nf.format(num(d.rate)) }, { h: 'Transaksi', f: d => fmtDate(d.tradeDate) }, { h: 'Jatuh tempo', f: d => fmtDate(d.maturity) },
      { h: 'Kurs pasar terakhir', cls: 'num', f: d => fxdLast(d) ? `${_nf.format(fxdLast(d).mkt)}<div class="muted small">${fmtDate(fxdLast(d).date)}</div>` : '—' }, { h: 'Nilai wajar', cls: 'num', f: d => d.settled ? `<span class="pill st-paid">Selesai ${fmtDate(d.settled.date)}</span>` : `<span class="${fxdCarry(d) < 0 ? 'neg' : ''}">${money(fxdCarry(d))}</span>` },
      { h: '', cls: 'right', f: d => w && !d.settled ? `<button class="btn sm" data-fxd-mark="${d.id}">Nilai wajar</button><button class="btn sm" data-fxd-settle="${d.id}">Selesaikan</button>` : '' }], L, { empty: 'Belum ada kontrak derivatif.' }) +
    '<p class="muted small">Nilai wajar dihitung tanpa diskonto: nosional × (kurs forward pasar untuk sisa jangka waktu − kurs kontrak). Untuk lindung nilai arus kas, perubahan nilai wajar dianggap efektif seluruhnya dan dicatat di penghasilan komprehensif lain, lalu direklasifikasi ke laba rugi saat penyelesaian; dokumentasikan hubungan lindung nilai dan uji efektivitas sesuai PSAK 71. Penyelesaian dicatat neto (seperti NDF); untuk penyerahan penuh, catat pertukaran valas sebagai transfer bank dan gunakan penyelesaian untuk membalik nilai wajar.</p>';
}
function openFxDeriv() {
  const cur = (DB.company.currencies || []).map(c => c.code || c).filter(Boolean), banks = DB.accounts.filter(a => a.type === 'bank');
  const m = openModal({ title: 'Kontrak derivatif valas', size: 'lg', body: `<form data-xf onsubmit="return false"><div class="grid g3">${field('No. kontrak', `<input class="input" name="number" value="FX-${String(DB.fxDerivs.length + 1).padStart(3, '0')}">`)}${field('Bank lawan', '<input class="input" name="bank">')}${field('Jenis', '<select class="input" name="kind"><option value="forward">Forward</option><option value="swap">Swap (kaki dekat + kaki jauh)</option></select>')}
    ${field('Posisi (kaki jauh)', '<select class="input" name="dir"><option value="buy">Beli valas (lindungi utang impor)</option><option value="sell">Jual valas (lindungi piutang ekspor)</option></select>')}${field('Mata uang', `<input class="input" name="currency" value="${esc(cur[0] || 'USD')}" list="fxd-cur"><datalist id="fxd-cur">${cur.map(c => `<option>${esc(c)}</option>`).join('')}</datalist>`)}${field('Nosional (valas)', '<input class="input num" type="number" step="any" name="notional">')}
    ${field('Tanggal transaksi', `<input class="input" type="date" name="tradeDate" value="${todayISO()}">`)}${field('Jatuh tempo', `<input class="input" type="date" name="maturity" value="${addDays(todayISO(), 90)}">`)}${field('Kurs kontrak (kaki jauh)', '<input class="input num" type="number" step="any" name="rate">')}
    <div data-near hidden>${field('Kurs kaki dekat (spot)', '<input class="input num" type="number" step="any" name="nearRate">')}</div><div data-near hidden>${field('Rekening rupiah', `<select class="input" name="idrBank">${options(banks, firstBank(), { label: acctLabel })}</select>`)}</div><div data-near hidden>${field('Rekening valas', `<select class="input" name="fxBank">${options(banks, (banks.find(a => a.currency && a.currency !== HOME_CUR) || banks[0] || {}).id, { label: acctLabel })}</select>`)}</div>
    ${field('Akuntansi lindung nilai', '<select class="input" name="hedge"><option value="">Tidak ditetapkan — nilai wajar ke laba rugi</option><option value="cf">Lindung nilai arus kas (OCI)</option></select>')}${field('Item yang dilindungi', '<input class="input" name="hedged" placeholder="Utang impor PO-1023 jatuh tempo Maret">')}</div></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-xf]', m.el); f.kind.onchange = () => $$('[data-near]', f).forEach(x => { x.hidden = f.kind.value !== 'swap'; });
  $('[data-ok]', m.el).onclick = async () => {
    const d = { id: uid(), number: f.number.value.trim(), bank: f.bank.value.trim(), kind: f.kind.value, dir: f.dir.value, currency: f.currency.value.trim().toUpperCase(), notional: num(f.notional.value), tradeDate: f.tradeDate.value, maturity: f.maturity.value, rate: num(f.rate.value), nearRate: num(f.nearRate.value), hedge: f.hedge.value, hedged: f.hedged.value.trim(), marks: [] };
    if (!(d.notional > 0 && d.rate > 0)) return toast('Isi nosional dan kurs kontrak', 'err'); if (d.maturity <= d.tradeDate) return toast('Jatuh tempo harus setelah tanggal transaksi', 'err');
    const ops = [{ coll: 'fxDerivs', data: d }];
    if (d.kind === 'swap') { if (!(d.nearRate > 0)) return toast('Isi kurs kaki dekat', 'err'); if (!await closeGuard([d.tradeDate])) return; const j = fxdNearJournal(d, f.idrBank.value, f.fxBank.value); d.nearJournalId = j.id; ops.unshift({ coll: 'journals', data: j }); }
    try { await commitBatch(ops, 'Derivatif ' + d.number); m.close(); toast('Kontrak disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

/* ---------------------------------------------------------
   3. Restitusi PPN
   --------------------------------------------------------- */
const VR_ST = { filed: ['Diajukan', 'open'], audit: ['Pemeriksaan/penelitian', 'partial'], skp: ['SKP/SKPPKP terbit', 'draft'], paid: ['Dicairkan', 'paid'], rejected: ['Ditolak', 'overdue'] };
const VR_ROUTE = { normal: ['Restitusi normal (pemeriksaan, SKPLB ≤ 12 bulan)', 365], pkrr: ['Pengembalian pendahuluan — PKP berisiko rendah (SKPPKP ≤ 1 bulan)', 30], small: ['Pengembalian pendahuluan — lebih bayar ≤ Rp5 miliar (≤ 1 bulan)', 30], wptt: ['Pengembalian pendahuluan — WP kriteria tertentu (≤ 1 bulan)', 30] };
const VR_DOCS = ['SPT Masa PPN lebih bayar (pilihan restitusi)', 'Rekening koran 12 bulan terakhir', 'Faktur pajak masukan & bukti pembayaran', 'Dokumen ekspor (PEB) / bukti penyerahan', 'Buku besar & neraca percobaan', 'Kontrak penjualan & pembelian utama', 'Bukti PPN dibayar atas impor (PIB)'];
const vrDue = r => addDays(r.complete || r.filed, VR_ROUTE[r.route]?.[1] || 365);
/* Masa lebih bayar yang belum diajukan restitusi (hasil SPT Masa PPN) */
function vrCandidates(year) { return ppnMasaYear(year).filter(m => m.lb > 0 && !DB.vatRefunds.some(r => r.period === `${year}-${String(m.m).padStart(2, '0')}`)).map(m => ({ period: `${year}-${String(m.m).padStart(2, '0')}`, label: m.label, lb: m.lb })); }
function vrFileOps(r, alloc = numberAllocator()) {
  const j = { id: uid(), number: alloc('journal'), date: r.filed, memo: `Pengajuan restitusi PPN masa ${periodName(r.period)}`, vatRefundId: r.id, created: new Date().toISOString(),
    lines: [{ acct: sysAcct('vat_refund').id, debit: num(r.amount), credit: 0, desc: 'Piutang restitusi PPN' }, { acct: r.fromAcct || sysAcct('vat_in').id, debit: 0, credit: num(r.amount), desc: 'PPN lebih bayar dimohonkan restitusi' }] };
  const comp = { ...(DB.company.ppnComp || {}) }; comp.restitusi = { ...(comp.restitusi || {}), [r.period]: true };
  return { ops: [{ coll: 'journals', data: j }, { coll: 'vatRefunds', data: { ...r, fileJournalId: j.id } }], comp };
}
/* SKP: jumlah yang disetujui; selisih ditolak dibebankan. Pencairan: Dr bank, Cr piutang restitusi */
function vrSkpJournal(r, date, approved, alloc = numberAllocator()) {
  const rej = round2(num(r.amount) - num(approved));
  return rej > 0 ? { id: uid(), number: alloc('journal'), date, memo: `SKP restitusi PPN ${periodName(r.period)}: ditolak ${money(rej)}`, vatRefundId: r.id, created: new Date().toISOString(),
    lines: [{ acct: sysAcct('vat_refund_loss').id, debit: rej, credit: 0, desc: 'Koreksi pemeriksaan' }, { acct: sysAcct('vat_refund').id, debit: 0, credit: rej, desc: 'Koreksi pemeriksaan' }] } : null;
}
function vrPaidJournal(r, date, amt, bank, alloc = numberAllocator()) {
  return { id: uid(), number: alloc('journal'), date, memo: `Pencairan restitusi PPN ${periodName(r.period)}`, vatRefundId: r.id, created: new Date().toISOString(), lines: [{ acct: bank, debit: amt, credit: 0, desc: 'SP2D restitusi' }, { acct: sysAcct('vat_refund').id, debit: 0, credit: amt, desc: 'Pelunasan piutang restitusi' }] };
}
function vatRefundView(params, head) {
  const y = +(params.y || todayISO().slice(0, 4)), C = vrCandidates(y), L = DB.vatRefunds.slice().sort((a, b) => b.period.localeCompare(a.period)), w = can('write'), T = todayISO();
  const recv = round2(sum(L.filter(r => r.status !== 'paid' && r.status !== 'rejected'), r => num(r.approved || r.amount) - num(r.paidAmt)));
  return head + twYearSel(y, 'vatrefund') + '</div>' + `<div class="kpis row"><div class="kpi"><span>Permohonan berjalan</span><b>${L.filter(r => !['paid', 'rejected'].includes(r.status)).length}</b></div><div class="kpi"><span>Piutang restitusi</span><b>${money(recv)}</b></div><div class="kpi ${L.some(r => !['paid', 'rejected'].includes(r.status) && vrDue(r) < T) ? 'warn' : ''}"><span>Lewat batas waktu DJP</span><b>${L.filter(r => !['paid', 'rejected'].includes(r.status) && vrDue(r) < T).length}</b></div></div>` +
    (C.length ? `<div class="card"><h3>Masa lebih bayar ${y} yang belum diajukan</h3>${dataTable([{ h: 'Masa', f: c => c.label }, { h: 'Lebih bayar', cls: 'num', f: c => money(c.lb) }, { h: '', cls: 'right', f: c => w ? `<button class="btn sm" data-vr-file="${c.period}|${c.lb}">Ajukan restitusi</button>` : '' }], C)}<p class="muted small">Lebih bayar yang tidak diajukan restitusi dikompensasikan ke masa berikutnya (SPT Masa PPN). Restitusi hanya dapat diajukan dengan SPT Masa PPN lebih bayar yang memilih "dikembalikan".</p></div>` : '') +
    `<div class="card"><h3>Permohonan restitusi</h3>` + dataTable([{ h: 'Masa', f: r => periodName(r.period) }, { h: 'Jalur', f: r => esc(VR_ROUTE[r.route]?.[0] || '') }, { h: 'Diajukan', f: r => fmtDate(r.filed) }, { h: 'Jumlah', cls: 'num', f: r => money(num(r.amount)) }, { h: 'Disetujui', cls: 'num', f: r => r.approved != null && r.approved !== '' ? money(num(r.approved)) : '—' }, { h: 'Cair', cls: 'num', f: r => r.paidAmt ? money(num(r.paidAmt)) : '—' },
      { h: 'Batas DJP', f: r => ['paid', 'rejected'].includes(r.status) ? '' : `<span class="${vrDue(r) < T ? 'neg' : ''}">${fmtDate(vrDue(r))}</span>` }, { h: 'Dokumen', cls: 'num', f: r => `${(r.docs || []).length}/${VR_DOCS.length}` }, { h: 'Status', f: r => `<span class="pill st-${VR_ST[r.status]?.[1]}">${VR_ST[r.status]?.[0]}</span>` }, { h: '', cls: 'right', f: r => w ? `<button class="btn sm" data-vr="${r.id}">Perbarui</button>` : '' }], L, { empty: 'Belum ada permohonan restitusi.' }) +
    '<p class="muted small">Batas waktu: SKPLB paling lama 12 bulan sejak permohonan lengkap (UU KUP Pasal 17B); pengembalian pendahuluan paling lama 1 bulan sejak permohonan diterima untuk PPN (PMK 39/2018 jo. PMK 209/2021). Bila DJP melewati batas waktu, permohonan dianggap dikabulkan. Setelah SKPPKP, DJP dapat tetap melakukan pemeriksaan dalam 10 tahun.</p></div>';
}
function openVatRefund(id, period, lb) {
  const r = id ? structuredClone(byId('vatRefunds', id)) : { id: uid(), period, amount: num(lb), route: num(lb) <= 5e9 ? 'small' : 'normal', filed: todayISO(), complete: '', status: 'filed', docs: [], fromAcct: sysAcct('vat_in').id, notes: '' };
  const m = openModal({ title: `Restitusi PPN · ${periodName(r.period)}`, size: 'lg', body: `<form data-vrf onsubmit="return false"><div class="grid g3">${field('Jumlah dimohonkan', `<input class="input num" type="number" name="amount" value="${r.amount}" ${id ? 'disabled' : ''}>`)}${field('Jalur', `<select class="input" name="route">${Object.entries(VR_ROUTE).map(([k, [l]]) => `<option value="${k}" ${k === r.route ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}${field('Tanggal permohonan', `<input class="input" type="date" name="filed" value="${r.filed}" ${id ? 'disabled' : ''}>`)}
    ${field('Tanggal dinyatakan lengkap', `<input class="input" type="date" name="complete" value="${r.complete || ''}">`)}${field('Status', `<select class="input" name="status" ${id ? '' : 'disabled'}>${Object.entries(VR_ST).map(([k, [l]]) => `<option value="${k}" ${k === r.status ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}${id ? '' : field('Dikreditkan dari akun', acctSel('fromAcct', r.fromAcct, a => ['oca', 'ocl'].includes(a.type)))}
    ${id ? field('No. SKP/SKPPKP', `<input class="input" name="skpNo" value="${esc(r.skpNo || '')}">`) + field('Jumlah disetujui', `<input class="input num" type="number" name="approved" value="${r.approved ?? ''}">`) + field('Tanggal SKP', `<input class="input" type="date" name="skpDate" value="${r.skpDate || ''}">`) + field('Dana cair', `<input class="input num" type="number" name="paidAmt" value="${r.paidAmt || ''}">`) + field('Tanggal cair', `<input class="input" type="date" name="paidDate" value="${r.paidDate || ''}">`) + field('Masuk ke rekening', acctSel('bank', r.bank || firstBank(), a => a.type === 'bank')) : ''}</div>
    <h4>Kelengkapan dokumen</h4>${VR_DOCS.map((d, i) => `<label class="check"><input type="checkbox" name="d${i}" ${(r.docs || []).includes(i) ? 'checked' : ''}> ${d}</label>`).join('')}${field('Catatan / korespondensi', `<textarea class="input" name="notes" rows="2">${esc(r.notes || '')}</textarea>`)}</form>`, footer: `<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>${id ? 'Simpan' : 'Ajukan & bukukan piutang restitusi'}</button>` });
  $('[data-ok]', m.el).onclick = async () => {
    const f = $('[data-vrf]', m.el), x = { ...r, route: f.route.value, complete: f.complete.value, docs: VR_DOCS.map((_, i) => i).filter(i => f['d' + i].checked), notes: f.notes.value.trim() };
    try {
      if (!id) { x.amount = num(f.amount.value); x.filed = f.filed.value; x.fromAcct = f.fromAcct.value; if (!(x.amount > 0)) return toast('Isi jumlah', 'err'); if (!await closeGuard([x.filed])) return; const F = vrFileOps(x); await commitBatch(F.ops, 'Restitusi PPN'); await saveCompany({ ...DB.company, ppnComp: F.comp }); }
      else {
        Object.assign(x, { status: f.status.value, skpNo: f.skpNo.value.trim(), approved: f.approved.value === '' ? '' : num(f.approved.value), skpDate: f.skpDate.value, paidAmt: num(f.paidAmt.value), paidDate: f.paidDate.value, bank: f.bank.value });
        const ops = [];
        if (x.approved !== '' && !r.skpJournalId && x.skpDate) { if (!await closeGuard([x.skpDate])) return; const j = vrSkpJournal(x, x.skpDate, x.approved); x.skpJournalId = j ? j.id : 'none'; if (j) ops.push({ coll: 'journals', data: j }); if (x.status === 'filed' || x.status === 'audit') x.status = 'skp'; }
        if (x.paidAmt > 0 && x.paidDate && !r.paidJournalId) { if (!await closeGuard([x.paidDate])) return; const j = vrPaidJournal(x, x.paidDate, x.paidAmt, x.bank); x.paidJournalId = j.id; ops.push({ coll: 'journals', data: j }); x.status = 'paid'; }
        ops.push({ coll: 'vatRefunds', data: x }); await commitBatch(ops, 'Restitusi PPN');
      }
      m.close(); toast('Disimpan'); refresh();
    } catch (e) { toast(errMsg(e), 'err'); }
  };
}

/* ---------------------------------------------------------
   4. SPT Tahunan PPh Orang Pribadi
   --------------------------------------------------------- */
const opCfg = year => ({ name: DB.company.ownerName || '', npwp: DB.company.ownerNpwp || '', status: 'K/0', method: 'norma', nppn: 30, bruto: null, netBooks: null, employ: { bruto: 0, neto: 0, pph21: 0 }, other: 0, finalInc: [], zakat: 0, pph22: 0, pph23: 0, pph25: 0, assets: [], debts: [], ...((DB.company.spt1770 || {})[year] || {}) });
/* Peredaran bruto & laba usaha dari pembukuan (bila usaha perorangan memakai BukuKas) */
function opBooks(year) {
  const s = year + '-01-01', e = year + '-12-31'; let inc = 0, exp = 0;
  for (const p of ledger()) { if (p.date < s || p.date > e) continue; const t = getAcct(p.acct)?.type; if (t === 'income') inc += p.cr - p.dr; else if (t === 'oi') exp -= p.cr - p.dr; else if (['cogs', 'expense', 'oe'].includes(t)) exp += p.dr - p.cr; }
  return { bruto: round2(inc), net: round2(inc - exp) };
}
function opCompute(year, c = opCfg(year)) {
  const B = opBooks(year), bruto = c.bruto == null || c.bruto === '' ? B.bruto : num(c.bruto), netBooks = c.netBooks == null || c.netBooks === '' ? B.net : num(c.netBooks);
  const bizNet = c.method === 'norma' ? Math.round(bruto * num(c.nppn) / 100) : c.method === 'books' ? netBooks : 0;
  const finalBiz = c.method === 'final' ? { desc: 'Usaha — PPh final 0,5% (PP 55/2022)', bruto, tax: Math.round(Math.max(0, bruto - 500000000) * 0.005) } : null;
  const finals = [...(finalBiz ? [finalBiz] : []), ...(c.finalInc || [])];
  const employ = num(c.employ?.neto), neto = round2(bizNet + employ + num(c.other)), afterZakat = Math.max(0, round2(neto - num(c.zakat))), ptkp = ptkpAmount(c.status);
  const pkp = Math.max(0, Math.floor((afterZakat - ptkp) / 1000) * 1000), tax = pasal17(pkp), credits = round2(num(c.employ?.pph21) + num(c.pph22) + num(c.pph23)), due = round2(tax - credits - num(c.pph25));
  const hasBiz = c.method !== 'none' && (bizNet || finalBiz), form = hasBiz || num(c.other) ? '1770' : num(c.employ?.bruto) <= 60000000 && !finals.length ? '1770 SS' : '1770 S';
  const pph25Next = form === '1770' ? Math.max(0, Math.floor((tax - credits) / 12)) : 0;
  const warn = [...(c.method === 'norma' && bruto >= 4800000000 ? ['Peredaran bruto ≥ Rp4,8 miliar: norma tidak boleh dipakai, wajib pembukuan.'] : []), ...(c.method === 'final' && bruto > 4800000000 ? ['Peredaran bruto > Rp4,8 miliar: tidak memenuhi syarat PP 55/2022 tahun berikutnya.'] : []), ...(c.method === 'norma' ? ['Pemakaian norma wajib diberitahukan ke DJP paling lambat 3 bulan pertama tahun pajak.'] : [])];
  return { c, bruto, netBooks, bizNet, finals, employ, neto, afterZakat, ptkp, pkp, tax, credits, due, form, pph25Next, warn, finalTax: round2(sum(finals, f => num(f.tax))), harta: round2(sum(c.assets || [], a => num(a.value))), utang: round2(sum(c.debts || [], d => num(d.value))) };
}
function spt1770View(params, head) {
  const y = +(params.y || +todayISO().slice(0, 4) - 1), R = opCompute(y), c = R.c, ok = can('admin');
  const row = (l, v, b) => `<tr${b ? ' class="total"' : ''}><td>${l}</td><td class="num">${typeof v === 'number' ? money(v) : v}</td></tr>`;
  return head + twYearSel(y, 'spt1770', ok ? `<button type="button" class="btn" data-op-cfg="${y}">${icon('edit', 16)} Isi data</button><button type="button" class="btn" data-op-xlsx="${y}">${icon('download', 16)} Excel</button>` : '') + '</div>' +
    `<div class="kpis row"><div class="kpi"><span>Formulir</span><b>${R.form}</b></div><div class="kpi"><span>PKP</span><b>${money(R.pkp)}</b></div><div class="kpi"><span>PPh terutang (Ps. 17)</span><b>${money(R.tax)}</b></div><div class="kpi ${R.due > 0 ? 'warn' : ''}"><span>${R.due > 0 ? 'Kurang bayar (PPh 29)' : R.due < 0 ? 'Lebih bayar' : 'Nihil'}</span><b>${money(Math.abs(R.due))}</b></div><div class="kpi"><span>Angsuran PPh 25 tahun depan</span><b>${money(R.pph25Next)}</b></div></div>` +
    R.warn.map(x => `<div class="alert warn">${esc(x)}</div>`).join('') +
    `<div class="grid g2"><div class="card"><h3>Induk — ${esc(c.name || 'Wajib pajak')} ${c.npwp ? `<span class="muted small">${esc(c.npwp)}</span>` : ''}</h3><table class="table compact"><tbody>
      ${row(`Penghasilan neto usaha/pekerjaan bebas ${c.method === 'norma' ? `(norma ${num(c.nppn)}% × ${money(R.bruto)})` : c.method === 'books' ? '(pembukuan)' : c.method === 'final' ? '(dikenai PPh final — lihat lampiran)' : ''}`, R.bizNet)}${row('Penghasilan neto dari pekerjaan (1721-A1)', R.employ)}${row('Penghasilan neto lainnya', num(c.other))}${row('Jumlah penghasilan neto', R.neto, 1)}
      ${row('Zakat/sumbangan keagamaan wajib', -num(c.zakat))}${row(`PTKP (${esc(c.status)})`, -R.ptkp)}${row('Penghasilan kena pajak (dibulatkan ribuan)', R.pkp, 1)}${row('PPh terutang (tarif Pasal 17 UU HPP)', R.tax, 1)}
      ${row('Kredit: PPh 21 dipotong pemberi kerja', -num(c.employ?.pph21))}${row('Kredit: PPh 22', -num(c.pph22))}${row('Kredit: PPh 23', -num(c.pph23))}${row('PPh 25 yang telah dibayar', -num(c.pph25))}${row(R.due >= 0 ? 'PPh kurang bayar (PPh 29)' : 'PPh lebih bayar', Math.abs(R.due), 1)}</tbody></table>
      <p class="muted small">PPh 29 disetor sebelum SPT dilaporkan, paling lambat 31 Maret ${y + 1}.</p></div>
    <div class="card"><h3>Lampiran</h3><h4>Penghasilan final & tidak termasuk objek</h4>${dataTable([{ h: 'Jenis', f: x => esc(x.desc) }, { h: 'Bruto', cls: 'num', f: x => money(num(x.bruto)) }, { h: 'PPh final', cls: 'num', f: x => money(num(x.tax)) }], R.finals, { empty: 'Tidak ada.' })}
      <h4>Harta pada akhir tahun</h4>${dataTable([{ h: 'Harta', f: x => esc(x.desc) }, { h: 'Tahun perolehan', f: x => esc(String(x.year || '')) }, { h: 'Nilai', cls: 'num', f: x => money(num(x.value)) }], c.assets || [], { empty: 'Belum diisi.' })}
      <h4>Utang pada akhir tahun</h4>${dataTable([{ h: 'Kreditur/uraian', f: x => esc(x.desc) }, { h: 'Saldo', cls: 'num', f: x => money(num(x.value)) }], c.debts || [], { empty: 'Belum diisi.' })}
      <p class="small">Harta ${money(R.harta)} · utang ${money(R.utang)} · <b>kekayaan bersih ${money(R.harta - R.utang)}</b></p></div></div>
    <p class="muted small">Draf ini membantu menyiapkan angka; pelaporan dilakukan di Coretax. Penghasilan usaha yang dikenai PPh final PP 55/2022 tidak digabung ke penghasilan neto; WP OP mendapat bagian peredaran bruto tidak kena pajak Rp500 juta per tahun. Norma (NPPN) sesuai PER-17/PJ/2015 menurut jenis usaha dan kota.</p>`;
}
function openOpCfg(year) {
  const c = opCfg(year), B = opBooks(year), list = (arr, k, cols) => `<table class="table compact" data-ol="${k}"><tbody>${[...(arr || []), {}].map(x => `<tr>${cols.map(([n, ph, t]) => `<td><input class="input ${t ? 'num' : ''}" ${t ? 'type="number"' : ''} name="${n}" value="${esc(String(x[n] ?? ''))}" placeholder="${ph}"></td>`).join('')}</tr>`).join('')}</tbody></table><button type="button" class="btn sm" data-oadd="${k}">${icon('plus', 14)} Baris</button>`;
  const AC = [['desc', 'Uraian'], ['year', 'Tahun', 1], ['value', 'Nilai', 1]], DC = [['desc', 'Kreditur'], ['value', 'Saldo', 1]], FC = [['desc', 'Jenis (bunga deposito, sewa tanah/bangunan, dividen…)'], ['bruto', 'Bruto', 1], ['tax', 'PPh final', 1]];
  const m = openModal({ title: `Data SPT OP ${year}`, size: 'xl', body: `<form data-opf onsubmit="return false"><div class="grid g4">${field('Nama wajib pajak', `<input class="input" name="name" value="${esc(c.name)}">`)}${field('NPWP/NIK', `<input class="input" name="npwp" value="${esc(c.npwp)}">`)}${field('Status PTKP', `<select class="input" name="status">${PTKP_STATUS.map(s => `<option ${s === c.status ? 'selected' : ''}>${s}</option>`).join('')}</select>`)}${field('Penghasilan usaha', `<select class="input" name="method">${[['norma', 'Norma penghitungan (NPPN)'], ['books', 'Pembukuan (laba fiskal)'], ['final', 'PPh final 0,5% PP 55/2022'], ['none', 'Tidak ada usaha']].map(([k, l]) => `<option value="${k}" ${k === c.method ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
    ${field('NPPN %', `<input class="input num" type="number" step="any" name="nppn" value="${c.nppn}">`)}${field(`Peredaran bruto (pembukuan: ${money(B.bruto)})`, `<input class="input num" type="number" name="pbruto" value="${c.bruto ?? ''}" placeholder="kosong = dari pembukuan">`)}${field(`Laba usaha fiskal (pembukuan: ${money(B.net)})`, `<input class="input num" type="number" name="netBooks" value="${c.netBooks ?? ''}" placeholder="kosong = dari pembukuan">`)}${field('Penghasilan neto lainnya', `<input class="input num" type="number" name="other" value="${c.other || ''}">`)}
    ${field('Gaji: bruto (1721-A1)', `<input class="input num" type="number" name="eb" value="${c.employ.bruto || ''}">`)}${field('Gaji: neto', `<input class="input num" type="number" name="en" value="${c.employ.neto || ''}">`)}${field('PPh 21 dipotong', `<input class="input num" type="number" name="ep" value="${c.employ.pph21 || ''}">`)}${field('Zakat (lembaga resmi)', `<input class="input num" type="number" name="zakat" value="${c.zakat || ''}">`)}
    ${field('Kredit PPh 22', `<input class="input num" type="number" name="pph22" value="${c.pph22 || ''}">`)}${field('Kredit PPh 23', `<input class="input num" type="number" name="pph23" value="${c.pph23 || ''}">`)}${field('PPh 25 dibayar', `<input class="input num" type="number" name="pph25" value="${c.pph25 || ''}">`)}</div>
    <h4>Penghasilan final lainnya</h4>${list(c.finalInc, 'finalInc', FC)}<div class="grid g2"><div><h4>Harta</h4>${list(c.assets, 'assets', AC)}</div><div><h4>Utang</h4>${list(c.debts, 'debts', DC)}</div></div></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-opf]', m.el), COLS = { finalInc: FC, assets: AC, debts: DC };
  m.el.addEventListener('click', e => { const b = e.target.closest('[data-oadd]'); if (b) { const k = b.dataset.oadd; $(`[data-ol="${k}"] tbody`, f).insertAdjacentHTML('beforeend', `<tr>${COLS[k].map(([n, ph, t]) => `<td><input class="input ${t ? 'num' : ''}" ${t ? 'type="number"' : ''} name="${n}" placeholder="${ph}"></td>`).join('')}</tr>`); } });
  const rows = k => $$(`[data-ol="${k}"] tbody tr`, f).map(tr => Object.fromEntries(COLS[k].map(([n, , t]) => [n, t ? num($(`[name=${n}]`, tr).value) : $(`[name=${n}]`, tr).value.trim()]))).filter(x => x.desc);
  const opt = v => v === '' ? null : num(v);
  $('[data-ok]', m.el).onclick = async () => {
    const d = { name: f.name.value.trim(), npwp: f.npwp.value.trim(), status: f.status.value, method: f.method.value, nppn: num(f.nppn.value), bruto: opt(f.pbruto.value), netBooks: opt(f.netBooks.value), other: num(f.other.value), employ: { bruto: num(f.eb.value), neto: num(f.en.value), pph21: num(f.ep.value) }, zakat: num(f.zakat.value), pph22: num(f.pph22.value), pph23: num(f.pph23.value), pph25: num(f.pph25.value), finalInc: rows('finalInc'), assets: rows('assets'), debts: rows('debts') };
    try { await saveCompany({ ...DB.company, spt1770: { ...(DB.company.spt1770 || {}), [year]: d } }); m.close(); toast('Disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

TAX_VIEWS.push(['vatrefund', 'Restitusi PPN'], ['spt1770', 'Draf SPT OP']);
TAX_VIEW_FN.vatrefund = vatRefundView; TAX_VIEW_FN.spt1770 = spt1770View;
ACCT_TABS.push(['#/fx-deriv', 'Forward & swap']);
CLICK_EXT.push(
  ['[data-cadv]', (x, e, { A }) => A(openConsolAdv)],
  ['[data-fxd-mark]', (x, e, { W }) => W(async () => {
    const d = byId('fxDerivs', x.dataset.fxdMark), v = prompt(`Kurs forward pasar ${d.currency} untuk sisa jangka waktu (per ${fmtDate(todayISO())})`, String(fxdLast(d)?.mkt || d.rate)); if (!v) return;
    const date = todayISO() < d.maturity ? todayISO() : d.maturity; if (!await closeGuard([date])) return;
    const { j, mark } = fxdMarkJournal(d, date, num(v));
    try { await commitBatch([{ coll: 'journals', data: j }, { coll: 'fxDerivs', data: { ...d, marks: [...(d.marks || []), { ...mark, journalId: j.id }] } }], 'Nilai wajar'); toast(`Nilai wajar ${money(mark.fv)} dibukukan`); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  })],
  ['[data-fxd-settle]', (x, e, { W }) => W(async () => {
    const d = byId('fxDerivs', x.dataset.fxdSettle), v = prompt(`Kurs spot ${d.currency} saat jatuh tempo`, String(fxdLast(d)?.mkt || d.rate)); if (!v) return; const date = todayISO(); if (!await closeGuard([date])) return;
    const j = fxdSettleJournal(d, date, num(v), firstBank());
    try { await commitBatch([{ coll: 'journals', data: j }, { coll: 'fxDerivs', data: { ...d, settled: { date, spot: num(v), cash: fxdFV(d, v), journalId: j.id } } }], 'Penyelesaian'); toast('Kontrak diselesaikan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  })],
  ['[data-fxd]', (x, e, { W }) => W(openFxDeriv)],
  ['[data-vr-file]', (x, e, { W }) => W(() => { const [p, lb] = x.dataset.vrFile.split('|'); openVatRefund(null, p, lb); })],
  ['[data-vr]', (x, e, { W }) => W(() => openVatRefund(x.dataset.vr))],
  ['[data-op-cfg]', (x, e, { A }) => A(() => openOpCfg(+x.dataset.opCfg))],
  ['[data-op-xlsx]', x => { const y = +x.dataset.opXlsx, R = opCompute(y); downloadBlob(xlsxBlob([{ name: 'Induk ' + R.form, rows: [['Uraian', 'Jumlah'], ['Penghasilan neto usaha', R.bizNet], ['Penghasilan neto pekerjaan', R.employ], ['Penghasilan neto lainnya', num(R.c.other)], ['Jumlah penghasilan neto', R.neto], ['Zakat', num(R.c.zakat)], ['PTKP ' + R.c.status, R.ptkp], ['PKP', R.pkp], ['PPh terutang', R.tax], ['Kredit pajak', R.credits], ['PPh 25 dibayar', num(R.c.pph25)], ['Kurang (lebih) bayar', R.due], ['PPh 25 tahun berikutnya', R.pph25Next]] },
    { name: 'Penghasilan final', rows: [['Jenis', 'Bruto', 'PPh final'], ...R.finals.map(f => [f.desc, num(f.bruto), num(f.tax)])] }, { name: 'Harta', rows: [['Harta', 'Tahun', 'Nilai'], ...(R.c.assets || []).map(a => [a.desc, a.year, num(a.value)])] }, { name: 'Utang', rows: [['Kreditur', 'Saldo'], ...(R.c.debts || []).map(a => [a.desc, num(a.value)])] }]), `SPT-${R.form.replace(/\s/g, '')}-${y}.xlsx`); }],
);
