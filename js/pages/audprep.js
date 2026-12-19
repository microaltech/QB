/* =========================================================
   Batch AD: persiapan pemeriksaan pajak (ekualisasi, uji arus uang, ekuitas fiskal, sinyal risiko),
   laporan keberlanjutan POJK 51 (emisi Scope 1–2 & indikator sosial), skor risiko kredit pelanggan,
   penggabungan data ganda (pelanggan, pemasok, produk)
   ========================================================= */
const adY = y => ({ from: `${y}-01-01`, to: `${y}-12-31` });
const adPct = (a, b) => b ? a / b * 100 : 0;
const adFmtPct = v => _nf.format(Math.round(v * 10) / 10) + '%';

/* ---------------------------------------------------------
   1. Persiapan pemeriksaan pajak
   --------------------------------------------------------- */
/* Ekualisasi omzet buku besar vs DPP SPT Masa PPN per bulan */
function eqPpn(year) {
  const P = ppnMasaYear(year), out = [];
  for (const r of P) {
    const m = balancesMap(r.s, r.e), rev = round2(sum(DB.accounts.filter(a => a.type === 'income'), a => m[a.id] || 0));
    const dpp = round2(r.dppTaxed + r.dppFree);
    out.push({ m: r.m, label: r.label, rev, dpp, diff: round2(rev - dpp), out: r.out, rate: dpp ? r.out / r.dppTaxed * 100 : 0 });
  }
  return out;
}
/* Ekualisasi biaya vs objek PPh potput: akun "jasa" = akun yang pernah dipakai pada dokumen ber-PPh 23/4(2) */
function eqWithholding(year) {
  const { from, to } = adY(year), docs = [...DB.bills.map(d => ['bill', d]), ...DB.expenses.map(d => ['expense', d])].filter(([, d]) => d.date >= from && d.date <= to);
  const svc = {}; // acct -> pph type
  for (const [, d] of docs) if (d.pphType) for (const l of d.lines || []) if (l.acct) svc[l.acct] ||= d.pphType;
  const byType = {}, missing = [];
  for (const k of Object.keys(PPH_TYPES)) byType[k] = { type: k, label: PPH_TYPES[k].label, dpp: 0, withheld: 0, expected: 0, docs: 0 };
  for (const [type, d] of docs) {
    const t = purchaseTotals(d), f = fx(d);
    if (d.pphType && byType[d.pphType]) { const b = byType[d.pphType]; b.dpp += t.subtotal * f; b.withheld += t.pph * f; b.expected += t.subtotal * f * PPH_TYPES[d.pphType].rate / 100; b.docs++; continue; }
    const amt = round2(sum((d.lines || []).filter(l => svc[l.acct]), l => lineAmount(l)) * f);
    const pt = (d.lines || []).map(l => svc[l.acct]).find(Boolean);
    if (amt > 0 && pt) missing.push({ type, d, amount: amt, pphType: pt, potential: round2(amt * PPH_TYPES[pt].rate / 100), party: type === 'bill' ? partyName('vendor', d.vendorId) : partyName(d.payeeType, d.payeeId) });
  }
  const book = {}; const L = ledger().filter(p => p.date >= from && p.date <= to);
  for (const k of Object.keys(PPH_TYPES)) { const a = sysAcct(k)?.id; book[k] = round2(sum(L.filter(p => p.acct === a && (['bill', 'expense'].includes(p.type) || p.type === 'vendorCredit')), p => p.type === 'vendorCredit' ? p.cr - p.dr : p.cr)); } // debit oleh pengeluaran = setoran pajak, bukan pembatalan potongan
  const rows = Object.values(byType).map(b => ({ ...b, dpp: round2(b.dpp), withheld: round2(b.withheld), expected: round2(b.expected), book: book[b.type], diff: round2(b.withheld - book[b.type]) }));
  return { rows, missing: missing.sort((a, b) => b.potential - a.potential), svcAccts: Object.keys(svc) };
}
/* Uji arus uang: penerimaan bank per sumber vs penjualan yang dilaporkan */
function moneyFlowTest(year) {
  const { from, to } = adY(year), banks = new Set(DB.accounts.filter(a => a.type === 'bank').map(a => a.id));
  const L = ledger().filter(p => p.date >= from && p.date <= to && banks.has(p.acct) && p.dr > 0 && p.type !== 'transfer');
  const groups = {};
  for (const p of L) { const k = p.type || 'lain'; (groups[k] ||= { type: k, label: TXN_TYPES[k]?.label || k, amount: 0, n: 0 }); groups[k].amount += p.dr; groups[k].n++; }
  const rows = Object.values(groups).map(g => ({ ...g, amount: round2(g.amount) })).sort((a, b) => b.amount - a.amount);
  const salesIn = round2(sum(rows.filter(r => ['payment', 'salesReceipt'].includes(r.type)), r => r.amount));
  const nonSales = round2(sum(rows.filter(r => !['payment', 'salesReceipt'].includes(r.type)), r => r.amount));
  const P = plSummary(from, to), ppnOut = sum(ppnByMonth(year), r => r.out);
  const arA = sysAcct('ar')?.id, ar0 = balancesMap(null, addDays(from, -1))[arA] || 0, ar1 = balancesMap(null, to)[arA] || 0;
  const expected = round2(P.income + ppnOut - (ar1 - ar0)); // penjualan + PPN − kenaikan piutang ≈ kas dari pelanggan
  return { rows, salesIn, nonSales, revenue: round2(P.income), ppnOut: round2(ppnOut), arChange: round2(ar1 - ar0), expected, gap: round2(salesIn - expected), total: round2(salesIn + nonSales) };
}
/* Ekuitas fiskal (metode pembuktian tidak langsung, kekayaan bersih) */
function fiscalEquity(year) {
  const { from, to } = adY(year), prev = addDays(from, -1);
  const nw = d => { const m = balancesMap(null, d); let a = 0, l = 0; for (const x of DB.accounts) { const c = ACCOUNT_TYPES.find(t => t.key === x.type)?.cls; if (c === 'asset') a += m[x.id] || 0; else if (c === 'liability') l += m[x.id] || 0; } return round2(a - l); };
  const eq = new Set(DB.accounts.filter(a => a.type === 'equity' && a.sys !== 'opening').map(a => a.id));
  const L = ledger().filter(p => p.date >= from && p.date <= to && eq.has(p.acct));
  const capitalIn = round2(sum(L, p => p.cr)), withdrawals = round2(sum(L, p => p.dr)); // setoran modal / prive & dividen
  const nw0 = nw(prev), nw1 = nw(to), F = fiscalCalc(year);
  const proven = round2(nw1 - nw0 + withdrawals - capitalIn); // kenaikan kekayaan bersih yang harus dijelaskan oleh penghasilan
  const finalInc = round2(sum(F.auto.filter(x => x.neg), x => x.neg));
  const reported = round2(F.fiscal + finalInc - F.pos); // penghasilan neto fiskal + penghasilan final/bukan objek − biaya yang dikoreksi (tetap keluar kas)
  return { nw0, nw1, capitalIn, withdrawals, proven, fiscal: F.fiscal, finalInc, pos: F.pos, reported, gap: round2(proven - reported), commercial: F.pl };
}
/* Sinyal risiko yang lazim memicu pemeriksaan / SP2DK */
function taxRiskFlags(year) {
  const flags = [], add = (lvl, title, detail, href = '') => flags.push({ lvl, title, detail, href });
  const { from, to } = adY(year), P = plSummary(from, to), P0 = plSummary(`${year - 1}-01-01`, `${year - 1}-12-31`);
  const E = eqPpn(year), revY = sum(E, r => r.rev), diffY = sum(E, r => r.diff);
  if (revY && Math.abs(diffY) / revY > 0.02) add('high', 'Omzet buku ≠ DPP SPT Masa PPN', `Selisih ${money(diffY)} (${adFmtPct(adPct(Math.abs(diffY), revY))} dari omzet). DJP membandingkan omzet SPT Tahunan dengan SPT Masa PPN.`, '#/tax?view=audit&y=' + year);
  const gm = P.income ? P.gross / P.income * 100 : 0, gm0 = P0.income ? P0.gross / P0.income * 100 : null;
  if (gm0 != null && P0.income && gm0 - gm > 10) add('mid', 'Margin kotor turun tajam', `Margin kotor ${adFmtPct(gm)} vs ${adFmtPct(gm0)} tahun lalu — siapkan penjelasan harga pokok & persediaan.`);
  const F = fiscalCalc(year), F0 = fiscalCalc(year - 1);
  if (F.fiscal < 0 && F0.fiscal < 0 && P0.income) add('high', 'Rugi fiskal dua tahun berturut-turut', 'Wajib pajak rugi berulang termasuk kriteria risiko tinggi pemeriksaan.');
  else if (F.fiscal < 0) add('mid', 'Rugi fiskal', `Rugi fiskal ${money(F.fiscal)}. Siapkan rincian biaya & bukti kompensasi kerugian.`);
  const gross = F.gross || P.income;
  if (gross > 0 && F.tax > 0 && F.man.method !== 'pp55' && F.tax / gross < 0.005) add('mid', 'Rasio PPh Badan terhadap omzet rendah', `CTTOR ${adFmtPct(F.tax / gross * 100)} — di bawah 0,5% sering dibandingkan dengan rata-rata sektor.`);
  const lb = ppnMasaYear(year).filter(r => r.lb > 0);
  if (lb.length >= 3) add(lb.some(r => r.restitusi) ? 'high' : 'mid', `PPN lebih bayar ${lb.length} masa`, `${lb.some(r => r.restitusi) ? 'Ada permohonan restitusi — pasti diperiksa/diteliti. ' : ''}Pastikan faktur masukan valid & dilaporkan lawan transaksi.`, '#/tax?view=ppnmasa&y=' + year);
  let noFp = 0, noFpIn = 0;
  for (const r of ppnMasaYear(year)) { const Lm = ppnMasaLamp(r.s, r.e); noFp += Lm.a2.filter(x => !x.fp && x.type === 'invoice').length; noFpIn += Lm.b2.filter(x => !x.fp).length; }
  if (noFp) add('mid', `${noFp} faktur keluaran ber-PPN belum ber-NSFP`, 'Penyerahan tanpa faktur pajak berisiko sanksi PPN & denda Pasal 14.', '#/tax?view=fp');
  if (noFpIn) add('low', `${noFpIn} pembelian ber-PPN belum dicocokkan faktur masukan`, 'Pajak masukan tanpa faktur yang valid dapat dikoreksi.', '#/tax?view=fpin');
  const W = eqWithholding(year), pot = sum(W.missing, x => x.potential);
  if (pot > 0) add(pot > 5000000 ? 'high' : 'mid', `Potensi PPh potput belum dipotong ${money(pot)}`, `${W.missing.length} dokumen membebani akun jasa/sewa tanpa pemotongan PPh. Pemeriksa menelusuri biaya jasa ke bukti potong.`, '#/tax?view=audit&y=' + year + '#wh');
  const m = balancesMap(from, to), rules = DB.company.fiscalRules || {};
  const ent = DB.accounts.filter(a => ['expense', 'oe'].includes(a.type) && /jamu|entertain|representasi|sumbangan|donasi|natura|hadiah/i.test(a.name) && Math.abs(m[a.id] || 0) > 0 && !rules[a.id]);
  if (ent.length) add('mid', 'Biaya entertainment/sumbangan belum dikoreksi', ent.map(a => `${a.name} ${money(m[a.id])}`).join(', ') + ' — wajib daftar nominatif (PMK 02/2010) atau dikoreksi positif.', '#/tax?view=fiscal&y=' + year);
  const bigCash = [...DB.expenses].filter(d => d.date >= from && d.date <= to && /\bkas\b|tunai|petty/i.test(getAcct(d.payAcct)?.name || '') && purchaseTotal(d) * fx(d) >= 100000000);
  if (bigCash.length) add('low', `${bigCash.length} pembayaran tunai ≥ Rp100 juta`, 'Transaksi tunai besar sulit dibuktikan — lampirkan kuitansi & identitas penerima.');
  const bm = balancesMap(null, to), liab = sum(DB.accounts.filter(a => ['ocl', 'ltl', 'cc'].includes(a.type) && /pinjam|utang bank|kredit|leasing|pemegang saham|afiliasi|direksi/i.test(a.name)), a => bm[a.id] || 0);
  const equity = fiscalEquity(year).nw1;
  if (equity > 0 && liab / equity > 4) add('mid', 'Rasio utang terhadap modal di atas 4:1', `DER ${_nf.format(Math.round(liab / equity * 10) / 10)}:1 — biaya bunga atas kelebihan utang tidak dapat dibebankan (PMK 169/2015).`);
  const rel = DB.accounts.filter(a => /pemegang saham|afiliasi|direksi|istimewa/i.test(a.name) && Math.abs(bm[a.id] || 0) > 0);
  if (rel.length) add('mid', 'Saldo dengan pihak afiliasi', rel.map(a => `${a.name} ${money(bm[a.id])}`).join(', ') + ' — siapkan perjanjian & dokumentasi kewajaran (TP Doc) bila disyaratkan.');
  const MF = moneyFlowTest(year);
  if (MF.revenue && MF.nonSales > MF.revenue * 0.1) add('mid', 'Setoran bank non-penjualan besar', `${money(MF.nonSales)} masuk bukan dari pelanggan — siapkan bukti sumber (pinjaman, setoran modal) agar tidak dianggap penghasilan.`, '#/tax?view=audit&y=' + year + '#mf');
  const FE = fiscalEquity(year);
  if (Math.abs(FE.gap) > Math.max(10000000, Math.abs(FE.reported) * 0.1)) add('mid', 'Ekuitas fiskal belum terjelaskan', `Kenaikan kekayaan bersih ${money(FE.proven)} vs penghasilan dilaporkan ${money(FE.reported)}.`, '#/tax?view=audit&y=' + year + '#eq');
  const npwpless = DB.vendors.filter(v => v.active !== false && !v.npwp && DB.bills.some(b => b.vendorId === v.id && b.date >= from && b.date <= to && b.pphType));
  if (npwpless.length) add('low', `${npwpless.length} pemasok kena potong tanpa NPWP`, 'Tarif PPh 23 tanpa NPWP/NIK 100% lebih tinggi — lengkapi data pemasok.');
  const order = { high: 0, mid: 1, low: 2 };
  return flags.sort((a, b) => order[a.lvl] - order[b.lvl]);
}
const AD_LVL = { high: ['Tinggi', 'overdue'], mid: ['Sedang', 'partial'], low: ['Rendah', 'open'] };
function taxAuditView(params, head) {
  const year = +(params.y || (+todayISO().slice(0, 4) - 1)), E = eqPpn(year), W = eqWithholding(year), MF = moneyFlowTest(year), FE = fiscalEquity(year), FL = taxRiskFlags(year);
  const P21 = pph21Equalize(year), F = fiscalCalc(year);
  const score = Math.max(0, 100 - sum(FL, f => f.lvl === 'high' ? 20 : f.lvl === 'mid' ? 8 : 3));
  const t = (l, v, cls = '') => `<tr class="${cls}"><td>${l}</td><td class="num">${money(v, false)}</td></tr>`;
  return head + twYearSel(year, 'audit') + `<button class="btn" data-ad-xlsx="${year}">${icon('download', 16)} Kertas kerja (Excel)</button><button class="btn" onclick="window.print()">${icon('print', 16)} Cetak</button></div>
    <div class="alert info small">Simulasi uji yang biasa dilakukan pemeriksa/AR saat SP2DK & pemeriksaan. Hasilnya alat bantu, bukan kesimpulan hukum — konsultasikan dengan konsultan pajak.</div>
    <div class="kpis row"><div class="kpi"><span>Skor kesiapan</span><b class="${score < 60 ? 'neg' : score < 80 ? '' : 'pos'}">${score}/100</b></div><div class="kpi"><span>Risiko tinggi</span><b class="${FL.some(f => f.lvl === 'high') ? 'neg' : ''}">${FL.filter(f => f.lvl === 'high').length}</b></div><div class="kpi"><span>Risiko sedang</span><b>${FL.filter(f => f.lvl === 'mid').length}</b></div><div class="kpi"><span>Penghasilan neto fiskal</span><b>${money(F.fiscal)}</b></div></div>
    <h3>Sinyal risiko koreksi</h3>${FL.length ? `<div class="card">${FL.map(f => `<div class="risk-row">${statusPill({ key: AD_LVL[f.lvl][1], label: AD_LVL[f.lvl][0] })} <b>${esc(f.title)}</b>${f.href ? ` <a class="small" href="${f.href}">Lihat</a>` : ''}<div class="muted small">${esc(f.detail)}</div></div>`).join('')}</div>` : '<div class="empty">Tidak ada sinyal risiko yang terdeteksi dari pembukuan.</div>'}
    <h3>Ekualisasi omzet vs SPT Masa PPN</h3>` +
    dataTable([{ h: 'Masa', f: r => esc(r.label) }, { h: 'Pendapatan (buku besar)', cls: 'num', f: r => twNum(r.rev) }, { h: 'DPP SPT Masa PPN', cls: 'num', f: r => twNum(r.dpp) }, { h: 'Selisih', cls: 'num', f: r => Math.abs(r.diff) > 1 ? `<b class="neg">${twNum(r.diff)}</b>` : '0' }, { h: 'PPN keluaran', cls: 'num', f: r => twNum(r.out) }], E,
      { foot: `<tr><td><b>Setahun</b></td><td class="num"><b>${twNum(sum(E, r => r.rev))}</b></td><td class="num"><b>${twNum(sum(E, r => r.dpp))}</b></td><td class="num"><b>${twNum(sum(E, r => r.diff))}</b></td><td class="num"><b>${twNum(sum(E, r => r.out))}</b></td></tr>` }) +
    `<p class="muted small">Selisih wajar bila ada pendapatan bukan objek PPN, uang muka, atau perbedaan waktu pengakuan — siapkan penjelasannya per masa.</p>
    <h3 id="wh">Ekualisasi PPh pemotongan (PPh 23 / 4(2) / 21 bukan pegawai)</h3>` +
    dataTable([{ h: 'Jenis', f: r => esc(r.label) }, { h: 'Dokumen', cls: 'num', f: r => r.docs }, { h: 'Objek (DPP)', cls: 'num', f: r => twNum(r.dpp) }, { h: 'Dipotong', cls: 'num', f: r => twNum(r.withheld) }, { h: 'Seharusnya (tarif umum)', cls: 'num', f: r => twNum(r.expected) }, { h: 'Utang PPh di buku', cls: 'num', f: r => twNum(r.book) }, { h: 'Selisih', cls: 'num', f: r => Math.abs(r.diff) > 1 ? `<b class="neg">${twNum(r.diff)}</b>` : '0' }], W.rows) +
    (W.missing.length ? `<p class="small"><b>Potensi belum dipotong</b> — dokumen yang membebani akun ${W.svcAccts.map(a => esc(getAcct(a)?.name || '')).join(', ')} tanpa PPh:</p>` + dataTable([{ h: 'Tanggal', f: x => fmtDate(x.d.date) }, { h: 'Dokumen', f: x => `<a href="#" data-open="${x.type}" data-id="${x.d.id}">${esc(x.d.number || '—')}</a>` }, { h: 'Pihak', f: x => esc(x.party) }, { h: 'Jumlah jasa', cls: 'num', f: x => twNum(x.amount) }, { h: 'Potensi ' , cls: 'num', f: x => `${esc(PPH_TYPES[x.pphType].label)} ${twNum(x.potential)}` }], W.missing.slice(0, 50)) : '') +
    `<h3>Ekualisasi PPh 21 pegawai</h3>` + dataTable([{ h: 'Masa', f: r => esc(MONTHS_LONG[+r.M.slice(5) - 1]) }, { h: 'PPh 21 penggajian', cls: 'num', f: r => twNum(r.payroll + r.refund + r.sev) }, { h: 'Kredit Utang PPh 21', cls: 'num', f: r => twNum(r.cr) }, { h: 'Disetor', cls: 'num', f: r => twNum(r.dr) }, { h: 'Selisih', cls: 'num', f: r => Math.abs(r.diff) > 1 ? `<b class="neg">${twNum(r.diff)}</b>` : '0' }], P21) +
    `<div class="grid g2 mt"><div class="card" id="mf"><h3>Uji arus uang (penerimaan bank)</h3>${dataTable([{ h: 'Sumber', f: r => esc(r.label) }, { h: 'Transaksi', cls: 'num', f: r => r.n }, { h: 'Jumlah', cls: 'num', f: r => twNum(r.amount) }], MF.rows, { empty: 'Tidak ada penerimaan bank.' })}
      <table class="rpt">${t('Pendapatan usaha', MF.revenue)}${t('+ PPN keluaran', MF.ppnOut)}${t('− Kenaikan piutang usaha', MF.arChange)}${t('= Kas yang diharapkan dari pelanggan', MF.expected, 'k-sub')}${t('Kas diterima dari pelanggan', MF.salesIn)}${t('Selisih', MF.gap, 'k-grand')}</table>
      <p class="muted small">Penerimaan non-penjualan (${money(MF.nonSales)}) harus bisa dibuktikan sumbernya; bila tidak, pemeriksa dapat menganggapnya penghasilan.</p></div>
    <div class="card" id="eq"><h3>Ekuitas fiskal (kekayaan bersih)</h3><table class="rpt">
      ${t('Kekayaan bersih akhir tahun', FE.nw1)}${t('− Kekayaan bersih awal tahun', FE.nw0)}${t('+ Prive / dividen / pengurangan modal', FE.withdrawals)}${t('− Setoran modal', FE.capitalIn)}${t('= Penghasilan yang tercermin', FE.proven, 'k-sub')}
      ${t('Penghasilan neto fiskal', FE.fiscal)}${t('+ Penghasilan final / bukan objek', FE.finalInc)}${t('− Biaya yang dikoreksi positif', FE.pos)}${t('= Penghasilan yang dilaporkan', FE.reported, 'k-sub')}${t('Selisih yang perlu dijelaskan', FE.gap, 'k-grand')}</table>
      <p class="muted small">Selisih biasanya berasal dari beda waktu (penyusutan, cadangan) — siapkan rinciannya.</p></div></div>`;
}
function taxAuditXlsx(year) {
  const E = eqPpn(year), W = eqWithholding(year), MF = moneyFlowTest(year), FE = fiscalEquity(year), FL = taxRiskFlags(year);
  const sheets = [
    { name: 'Risiko', rows: [['Tingkat', 'Sinyal', 'Keterangan'], ...FL.map(f => [AD_LVL[f.lvl][0], f.title, f.detail])] },
    { name: 'Ekualisasi PPN', rows: [['Masa', 'Pendapatan buku', 'DPP SPT Masa PPN', 'Selisih', 'PPN keluaran'], ...E.map(r => [r.label, r.rev, r.dpp, r.diff, r.out])] },
    { name: 'Ekualisasi PPh potput', rows: [['Jenis', 'Dokumen', 'DPP', 'Dipotong', 'Seharusnya', 'Buku', 'Selisih'], ...W.rows.map(r => [r.label, r.docs, r.dpp, r.withheld, r.expected, r.book, r.diff]), [], ['Potensi belum dipotong'], ['Tanggal', 'Dokumen', 'Pihak', 'Jumlah', 'Jenis', 'Potensi'], ...W.missing.map(x => [x.d.date, x.d.number || '', x.party, x.amount, PPH_TYPES[x.pphType].label, x.potential])] },
    { name: 'Arus uang', rows: [['Sumber', 'Transaksi', 'Jumlah'], ...MF.rows.map(r => [r.label, r.n, r.amount]), [], ['Pendapatan', MF.revenue], ['PPN keluaran', MF.ppnOut], ['Kenaikan piutang', MF.arChange], ['Kas diharapkan', MF.expected], ['Kas dari pelanggan', MF.salesIn], ['Selisih', MF.gap]] },
    { name: 'Ekuitas fiskal', rows: [['Kekayaan bersih akhir', FE.nw1], ['Kekayaan bersih awal', FE.nw0], ['Prive/dividen', FE.withdrawals], ['Setoran modal', FE.capitalIn], ['Penghasilan tercermin', FE.proven], ['Penghasilan neto fiskal', FE.fiscal], ['Penghasilan final', FE.finalInc], ['Koreksi positif', FE.pos], ['Penghasilan dilaporkan', FE.reported], ['Selisih', FE.gap]] },
  ];
  downloadBlob(`persiapan-pemeriksaan-${year}.xlsx`, xlsxBlob(sheets.map(x => ({ ...x, bold: [0] }))));
}
TAX_VIEWS.push(['audit', 'Persiapan pemeriksaan']);
TAX_VIEW_FN.audit = taxAuditView;

/* ---------------------------------------------------------
   2. Laporan keberlanjutan POJK 51/2017
   --------------------------------------------------------- */
const ESG_SRC = {
  diesel: { label: 'Solar / biodiesel', unit: 'liter', scope: 1, price: 6800, ef: 2.68, re: /solar|diesel|dexlite|biosolar/i },
  gasoline: { label: 'Bensin', unit: 'liter', scope: 1, price: 10000, ef: 2.31, re: /bbm|bensin|bahan bakar|pertalite|pertamax|fuel/i },
  lpg: { label: 'LPG', unit: 'kg', scope: 1, price: 16000, ef: 2.98, re: /lpg|elpiji|gas masak/i },
  electricity: { label: 'Listrik PLN', unit: 'kWh', scope: 2, price: 1444.7, ef: 0.87, re: /listrik|pln\b|electric/i },
};
const esgCfg = () => { const c = DB.company.esg || {}; const src = {}; for (const [k, d] of Object.entries(ESG_SRC)) src[k] = { ...d, price: num(c.price?.[k]) || d.price, ef: num(c.ef?.[k]) || d.ef }; return { map: c.map || null, src, minWage: num(c.minWage) || 0, training: c.training || {} }; };
/* Peta akun → sumber energi: pengaturan, atau tebakan dari nama akun */
function esgAcctMap() {
  const c = esgCfg(); if (c.map) return c.map;
  const m = {};
  for (const a of DB.accounts) if (['expense', 'cogs', 'oe'].includes(a.type)) for (const [k, d] of Object.entries(ESG_SRC)) if (d.re.test(a.name)) { m[a.id] = k; break; }
  return m;
}
function esgEnergy(year) {
  const c = esgCfg(), map = esgAcctMap(), { from, to } = adY(year), rows = {};
  for (const k of Object.keys(ESG_SRC)) rows[k] = { key: k, ...c.src[k], spend: 0, qty: 0, co2: 0, months: Array(12).fill(0) };
  for (const p of ledger()) {
    if (p.date < from || p.date > to || !map[p.acct]) continue;
    const r = rows[map[p.acct]], v = p.dr - p.cr; r.spend += v; r.months[+p.date.slice(5, 7) - 1] += v;
  }
  for (const r of Object.values(rows)) { r.spend = round2(r.spend); r.qty = r.price ? r.spend / r.price : 0; r.co2 = r.qty * r.ef / 1000; r.months = r.months.map(v => r.price ? v / r.price * r.ef / 1000 : 0); }
  const list = Object.values(rows), s1 = sum(list.filter(r => r.scope === 1), r => r.co2), s2 = sum(list.filter(r => r.scope === 2), r => r.co2);
  const gj = sum(list, r => r.key === 'electricity' ? r.qty * 0.0036 : r.key === 'lpg' ? r.qty * 0.0473 : r.qty * (r.key === 'diesel' ? 0.0359 : 0.0330));
  const rev = plSummary(from, to).income;
  return { rows: list, s1, s2, total: s1 + s2, gj, rev, intensity: rev ? (s1 + s2) / (rev / 1e9) : 0, months: Array.from({ length: 12 }, (_, i) => sum(list, r => r.months[i])) };
}
function esgSocial(year) {
  const { from, to } = adY(year), c = esgCfg();
  const emps = DB.employees.filter(e => (e.joinDate || '0000') <= to && (!e.endDate || e.endDate >= from));
  const active = emps.filter(e => !e.endDate || e.endDate > to), hires = emps.filter(e => e.joinDate && e.joinDate >= from), leavers = emps.filter(e => e.endDate && e.endDate <= to);
  const g = k => active.filter(e => (e.gender || '') === k).length;
  const lines = DB.payruns.filter(r => String(r.period).startsWith(String(year))).flatMap(r => r.lines || []);
  const wages = round2(sum(lines, l => num(l.gross) || num(l.base) + num(l.allowance))), bpjs = round2(sum(lines, l => num(l.employer)));
  const baseMin = active.length ? Math.min(...active.map(e => num(e.base) || Infinity)) : 0;
  const avgHead = (emps.length + active.length) / 2 || 1;
  const leaveDays = round2(sum(DB.leaves.filter(l => l.status === 'approved' && (l.from || '') >= from && (l.from || '') <= to), l => num(l.days)));
  const tr = c.training[year] || {};
  return { headcount: active.length, male: g('M'), female: g('F'), unknownGender: active.length - g('M') - g('F'), hires: hires.length, leavers: leavers.length, turnover: leavers.length / avgHead * 100,
    wages, bpjs, minWage: c.minWage, baseMin: isFinite(baseMin) ? baseMin : 0, minRatio: c.minWage && isFinite(baseMin) ? baseMin / c.minWage : null, leaveDays, trainingHours: num(tr.hours), trainingCost: num(tr.cost), csr: num(tr.csr), complaints: num(tr.complaints) };
}
function esgEconomic(year) {
  const { from, to } = adY(year), P = plSummary(from, to), F = fiscalCalc(year);
  const purch = [...DB.bills, ...DB.expenses].filter(d => d.date >= from && d.date <= to), loc = purch.filter(d => { const v = getVendor(d.vendorId || (d.payeeType === 'vendor' ? d.payeeId : '')); return !v || !v.country || /indonesia|^id$/i.test(v.country); });
  const tot = sum(purch, d => purchaseTotal(d) * fx(d));
  const taxPaid = round2(sum(ledger().filter(p => p.date >= from && p.date <= to && ['pph21', 'pph23', 'pph42', 'tax', 'pph25', 'pph29'].some(k => sysAcct(k)?.id === p.acct)), p => p.dr));
  return { revenue: P.income + P.oi, net: P.net, taxPaid, tax: F.tax, localPct: tot ? sum(loc, d => purchaseTotal(d) * fx(d)) / tot * 100 : 100, purchases: round2(tot) };
}
function pageSustainability(params) {
  const year = +(params.y || (+todayISO().slice(0, 4) - 1)), N = esgEnergy(year), N0 = esgEnergy(year - 1), S = esgSocial(year), Ec = esgEconomic(year), map = esgAcctMap();
  const t = v => _nf.format(Math.round(v * 100) / 100);
  const max = Math.max(...N.months, 0.0001);
  const bars = `<div class="esg-bars">${N.months.map((v, i) => `<div title="${MONTHS_LONG[i]}: ${t(v)} tCO₂e"><i style="height:${Math.max(2, v / max * 100)}%"></i><span>${MONTHS_LONG[i].slice(0, 3)}</span></div>`).join('')}</div>`;
  return pageHead('Laporan Keberlanjutan (POJK 51)', `<button class="btn" data-esg-cfg>${icon('gear', 16)} Asumsi &amp; data sosial</button><button class="btn" onclick="window.print()">${icon('print', 16)} Cetak</button>`,
    'Ringkasan kinerja ekonomi, lingkungan, dan sosial sesuai lampiran II POJK 51/POJK.03/2017. Emisi dihitung dari belanja BBM & listrik di buku besar.') +
    `<div class="filters" data-filters><select class="input" name="y">${[3, 2, 1, 0].map(i => +todayISO().slice(0, 4) - i).map(y => `<option ${y === year ? 'selected' : ''}>${y}</option>`).join('')}</select></div>
    <div class="kpis row"><div class="kpi"><span>Emisi Scope 1</span><b>${t(N.s1)} tCO₂e</b></div><div class="kpi"><span>Emisi Scope 2</span><b>${t(N.s2)} tCO₂e</b></div><div class="kpi"><span>Intensitas</span><b>${t(N.intensity)} <small>tCO₂e / Rp1 M</small></b></div><div class="kpi"><span>Perubahan vs ${year - 1}</span><b class="${N.total > N0.total ? 'neg' : 'pos'}">${N0.total ? (N.total >= N0.total ? '+' : '') + adFmtPct(adPct(N.total - N0.total, N0.total)) : '—'}</b></div></div>
    <div class="card print-doc"><h3>1. Kinerja ekonomi</h3><table class="rpt">
      <tr><td>Pendapatan</td><td class="num">${money(Ec.revenue)}</td></tr><tr><td>Laba (rugi) bersih</td><td class="num">${money(Ec.net)}</td></tr>
      <tr><td>Pajak yang disetor (PPh & PPN)</td><td class="num">${money(Ec.taxPaid)}</td></tr><tr><td>Pembelian dari pemasok dalam negeri</td><td class="num">${adFmtPct(Ec.localPct)} dari ${money(Ec.purchases)}</td></tr></table></div>
    <div class="card print-doc"><h3>2. Kinerja lingkungan — energi &amp; emisi</h3>` +
    dataTable([{ h: 'Sumber', f: r => `${esc(r.label)} <span class="muted small">Scope ${r.scope}</span>` }, { h: 'Belanja', cls: 'num', f: r => money(r.spend) }, { h: 'Harga asumsi', cls: 'num', f: r => money(r.price) + '/' + r.unit }, { h: 'Konsumsi', cls: 'num', f: r => `${_nf.format(Math.round(r.qty))} ${r.unit}` }, { h: 'Faktor emisi', cls: 'num', f: r => `${r.ef} kgCO₂e/${r.unit}` }, { h: 'Emisi', cls: 'num', f: r => `<b>${t(r.co2)}</b> tCO₂e` }], N.rows,
      { foot: `<tr><td colspan="5"><b>Total (energi ${t(N.gj)} GJ)</b></td><td class="num"><b>${t(N.total)} tCO₂e</b></td></tr>` }) + bars +
    `<p class="muted small">Akun yang dihitung: ${Object.keys(map).map(id => `${esc(getAcct(id)?.name || '?')} → ${esc(ESG_SRC[map[id]].label)}`).join('; ') || '<b>belum ada</b> — atur di <i>Asumsi &amp; data sosial</i>'}. Konsumsi diperkirakan dari belanja ÷ harga rata-rata; ganti dengan data meter/struk bila tersedia. Faktor emisi: IPCC 2006 (BBM) dan faktor grid PLN (dapat diubah).</p></div>
    <div class="card print-doc"><h3>3. Kinerja sosial — ketenagakerjaan</h3><table class="rpt">
      <tr><td>Jumlah karyawan akhir tahun</td><td class="num">${S.headcount}${S.headcount ? ` <span class="muted small">(L ${S.male} · P ${S.female}${S.unknownGender ? ` · belum diisi ${S.unknownGender}` : ''})</span>` : ''}</td></tr>
      <tr><td>Karyawan baru / keluar</td><td class="num">${S.hires} / ${S.leavers}</td></tr><tr><td>Tingkat perputaran (turnover)</td><td class="num">${adFmtPct(S.turnover)}</td></tr>
      <tr><td>Total gaji & tunjangan</td><td class="num">${money(S.wages)}</td></tr><tr><td>Iuran BPJS ditanggung perusahaan</td><td class="num">${money(S.bpjs)}</td></tr>
      <tr><td>Gaji pokok terendah vs upah minimum</td><td class="num">${S.minRatio != null ? `${money(S.baseMin)} / ${money(S.minWage)} = <b class="${S.minRatio < 1 ? 'neg' : 'pos'}">${_nf.format(Math.round(S.minRatio * 100) / 100)}×</b>` : '<span class="muted">isi upah minimum</span>'}</td></tr>
      <tr><td>Hari cuti yang diambil</td><td class="num">${_nf.format(S.leaveDays)}</td></tr><tr><td>Jam pelatihan / biaya pelatihan</td><td class="num">${_nf.format(S.trainingHours)} jam / ${money(S.trainingCost)}</td></tr>
      <tr><td>Dana tanggung jawab sosial & lingkungan (TJSL)</td><td class="num">${money(S.csr)}</td></tr><tr><td>Pengaduan pelanggan</td><td class="num">${_nf.format(S.complaints)}</td></tr></table>
      <p class="muted small">Laporan ini adalah data kuantitatif pendukung. Laporan keberlanjutan POJK 51 juga memuat strategi, tata kelola, dan narasi yang perlu disusun manajemen.</p></div>`;
}
function openEsgCfg() {
  const c = esgCfg(), map = esgAcctMap(), year = +(currentRoute.params.y || (+todayISO().slice(0, 4) - 1)), tr = c.training[year] || {};
  const accts = DB.accounts.filter(a => ['expense', 'cogs', 'oe'].includes(a.type) && a.active !== false);
  const m = openModal({ title: 'Asumsi emisi & data sosial', size: 'lg', body: `<form data-esg onsubmit="return false">
    <h4>Harga rata-rata & faktor emisi</h4><table class="table small"><thead><tr><th>Sumber</th><th>Harga per satuan</th><th>kgCO₂e per satuan</th></tr></thead><tbody>${Object.entries(c.src).map(([k, d]) => `<tr><td>${esc(d.label)} (${d.unit})</td><td><input class="input num" type="number" step="any" name="price_${k}" value="${d.price}"></td><td><input class="input num" type="number" step="any" name="ef_${k}" value="${d.ef}"></td></tr>`).join('')}</tbody></table>
    <h4>Akun beban energi</h4><div class="grid g2">${accts.map(a => field(esc(a.code + ' ' + a.name), `<select class="input" name="map_${a.id}"><option value="">—</option>${Object.entries(ESG_SRC).map(([k, d]) => `<option value="${k}" ${map[a.id] === k ? 'selected' : ''}>${esc(d.label)}</option>`).join('')}</select>`)).join('')}</div>
    <h4>Data sosial ${year}</h4><div class="grid g3">${field('Upah minimum (UMK) acuan', `<input class="input num" type="number" name="minWage" value="${c.minWage || ''}">`)}${field('Jam pelatihan', `<input class="input num" type="number" name="hours" value="${tr.hours || ''}">`)}${field('Biaya pelatihan', `<input class="input num" type="number" name="cost" value="${tr.cost || ''}">`)}${field('Dana TJSL', `<input class="input num" type="number" name="csr" value="${tr.csr || ''}">`)}${field('Pengaduan pelanggan', `<input class="input num" type="number" name="complaints" value="${tr.complaints || ''}">`)}</div>
    <h4>Jenis kelamin karyawan aktif</h4><div class="grid g3">${DB.employees.filter(e => e.active !== false).map(e => field(esc(e.name), `<select class="input" name="g_${e.id}"><option value="">—</option><option value="M" ${e.gender === 'M' ? 'selected' : ''}>Laki-laki</option><option value="F" ${e.gender === 'F' ? 'selected' : ''}>Perempuan</option></select>`)).join('') || '<p class="muted small">Belum ada karyawan.</p>'}</div></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => {
    const v = formData($('[data-esg]', m.el)), price = {}, ef = {}, mp = {};
    for (const k of Object.keys(ESG_SRC)) { if (num(v['price_' + k]) && num(v['price_' + k]) !== ESG_SRC[k].price) price[k] = num(v['price_' + k]); if (num(v['ef_' + k]) && num(v['ef_' + k]) !== ESG_SRC[k].ef) ef[k] = num(v['ef_' + k]); }
    for (const a of accts) if (v['map_' + a.id]) mp[a.id] = v['map_' + a.id];
    const emps = DB.employees.filter(e => e.active !== false && (v['g_' + e.id] || '') !== (e.gender || '')).map(e => ({ coll: 'employees', data: { ...e, gender: v['g_' + e.id] || '' } }));
    try {
      await saveCompany({ ...DB.company, esg: { ...(DB.company.esg || {}), price, ef, map: mp, minWage: num(v.minWage), training: { ...c.training, [year]: { hours: num(v.hours), cost: num(v.cost), csr: num(v.csr), complaints: num(v.complaints) } } } });
      if (emps.length) await commitBatch(emps, 'Data jenis kelamin karyawan');
      m.close(); toast('Asumsi disimpan'); refresh();
    } catch (e) { toast(errMsg(e), 'err'); }
  };
}

/* ---------------------------------------------------------
   3. Skor risiko kredit pelanggan
   --------------------------------------------------------- */
/* Tanggal lunas tiap faktur dari urutan pembayaran & nota kredit yang diterapkan */
function invoicePaidDates() {
  const ev = {};
  for (const p of DB.payments) for (const a of p.applied || []) (ev[a.docId] ||= []).push([p.date, num(a.amount) + num(a.pph)]);
  for (const c of DB.creditMemos) for (const a of c.applied || []) (ev[a.docId] ||= []).push([c.date, num(a.amount)]);
  const out = {};
  for (const inv of DB.invoices) {
    const total = salesTotals(inv).total; let s = 0;
    for (const [d, v] of (ev[inv.id] || []).sort((a, b) => a[0].localeCompare(b[0]))) { s += v; if (s >= total - 0.01) { out[inv.id] = d; break; } }
  }
  return out;
}
function creditScores(asOf = todayISO()) {
  const paid = invoicePaidDates(), from = addDays(asOf, -730), y1 = addDays(asOf, -365), h1 = addDays(asOf, -182);
  const out = [];
  for (const c of DB.customers.filter(x => x.active !== false)) {
    const invs = DB.invoices.filter(i => i.customerId === c.id && i.date <= asOf && i.date >= from && i.status !== 'void');
    if (!invs.length) continue;
    const r = fx;
    let lateW = 0, amtW = 0, onTime = 0, nPaid = 0, maxDpd = 0, overdue = 0, open = 0, s12 = 0, sRecent = 0, sPrior = 0;
    for (const i of invs) {
      const tot = salesTotals(i).total * r(i), due = i.dueDate || i.date;
      if (i.date >= y1) s12 += tot;
      if (i.date >= h1) sRecent += tot; else if (i.date >= y1) sPrior += tot;
      const pd = paid[i.id];
      if (pd && pd <= asOf) { const late = Math.max(0, daysBetween(due, pd)); lateW += late * tot; amtW += tot; nPaid++; if (late <= 0) onTime++; }
      else { const bal = invoiceBalance(i) * r(i); if (bal > 0.01) { open += bal; const dpd = daysBetween(due, asOf); if (dpd > 0) { overdue += bal; maxDpd = Math.max(maxDpd, dpd); } } }
    }
    const first = invs.reduce((m, i) => i.date < m ? i.date : m, asOf), tenure = Math.max(0, daysBetween(first, asOf) / 30.4);
    const cm = sum(DB.creditMemos.filter(x => x.customerId === c.id && x.date >= y1 && x.date <= asOf), x => salesTotals(x).total * fx(x));
    const avgLate = amtW ? lateW / amtW : 0;
    const pen = { late: Math.min(35, avgLate * 0.8), dpd: maxDpd > 90 ? 25 : maxDpd > 60 ? 18 : maxDpd > 30 ? 10 : maxDpd > 0 ? 4 : 0, ovd: open ? overdue / open * 15 : 0, tenure: tenure < 6 ? 8 : tenure < 12 ? 4 : 0, cm: s12 && cm / s12 > 0.1 ? 5 : 0, trend: sPrior && sRecent < sPrior * 0.5 ? 5 : 0, thin: nPaid < 3 ? 5 : 0 };
    const score = Math.max(0, Math.round(100 - sum(Object.values(pen), v => v)));
    const grade = score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 55 ? 'C' : score >= 40 ? 'D' : 'E';
    const monthly = s12 / 12, termsM = Math.max(1, (num(c.terms) || 30) / 30);
    const mult = { A: 1.5, B: 1, C: 0.5, D: 0.25, E: 0 }[grade];
    const suggested = Math.round(monthly * (termsM + 0.5) * mult / 1e6) * 1e6;
    out.push({ c, score, grade, avgLate: Math.round(avgLate * 10) / 10, onTimePct: nPaid ? onTime / nPaid * 100 : null, maxDpd, overdue: round2(overdue), open: round2(open), tenure: Math.round(tenure), s12: round2(s12), pen, suggested, limit: creditLimitOf(c), nPaid });
  }
  return out.sort((a, b) => a.score - b.score);
}
const GRADE_PILL = { A: 'paid', B: 'paid', C: 'partial', D: 'overdue', E: 'overdue' };
function pageCreditRisk(params) {
  const R = creditScores(), g = params.g || '';
  const list = R.filter(r => !g || r.grade === g);
  const diff = r => r.limit == null ? 'Belum ada' : r.suggested > r.limit ? 'Bisa dinaikkan' : r.suggested < r.limit ? 'Sebaiknya diturunkan' : 'Sesuai';
  return pageHead('Skor Risiko Kredit Pelanggan', can('admin') ? `<button class="btn" data-cr-apply-all>${icon('check', 16)} Terapkan batas saran (yang berubah)</button>` : '', 'Skor 0–100 dari kebiasaan bayar (rata-rata keterlambatan, tunggakan saat ini), lama berlangganan, tren pembelian, dan retur. Batas kredit disarankan dari rata-rata penjualan bulanan × termin × faktor nilai.') + tabs(SALES_TABS, '#/credit-risk') +
    `<div class="kpis row">${['A', 'B', 'C', 'D', 'E'].map(k => `<a class="kpi" href="#/credit-risk?g=${k === g ? '' : k}"><span>Nilai ${k}</span><b>${R.filter(r => r.grade === k).length}</b></a>`).join('')}<div class="kpi"><span>Piutang menunggak</span><b class="neg">${money(sum(R, r => r.overdue))}</b></div></div>` +
    dataTable([
      { h: 'Pelanggan', f: r => `<a href="#/customer/${r.c.id}">${esc(r.c.name)}</a>` },
      { h: 'Skor', cls: 'num', f: r => `<b>${r.score}</b> ${statusPill({ key: GRADE_PILL[r.grade], label: r.grade })}` },
      { h: 'Rata-rata telat', cls: 'num', f: r => r.nPaid ? `${_nf.format(r.avgLate)} hari` : '<span class="muted">—</span>' },
      { h: 'Tepat waktu', cls: 'num', f: r => r.onTimePct != null ? adFmtPct(r.onTimePct) : '' },
      { h: 'Tunggakan (maks. hari)', cls: 'num', f: r => r.overdue ? `<span class="neg">${money(r.overdue)}</span> <span class="muted small">${r.maxDpd} hr</span>` : '' },
      { h: 'Penjualan 12 bln', cls: 'num', f: r => money(r.s12) },
      { h: 'Lama (bln)', cls: 'num', f: r => r.tenure },
      { h: 'Batas saat ini', cls: 'num', f: r => r.limit == null ? '<span class="muted">—</span>' : money(r.limit) },
      { h: 'Batas saran', cls: 'num', f: r => `<b>${r.grade === 'E' ? 'Tunai' : money(r.suggested)}</b><div class="muted small">${diff(r)}</div>` },
      { h: '', cls: 'right', f: r => `<button class="btn sm link" data-cr-why="${r.c.id}">Rincian</button>${can('admin') && r.limit !== r.suggested ? `<button class="btn sm link" data-cr-apply="${r.c.id}">Terapkan</button>` : ''}` },
    ], list, { empty: 'Belum ada pelanggan dengan faktur dalam 24 bulan terakhir.' });
}
function creditWhy(id) {
  const r = creditScores().find(x => x.c.id === id); if (!r) return;
  const P = [['Rata-rata keterlambatan bayar', r.pen.late], ['Tunggakan terlama saat ini', r.pen.dpd], ['Porsi piutang yang lewat jatuh tempo', r.pen.ovd], ['Pelanggan baru (< 12 bulan)', r.pen.tenure], ['Retur/nota kredit > 10% penjualan', r.pen.cm], ['Pembelian 6 bulan terakhir turun > 50%', r.pen.trend], ['Riwayat pembayaran masih sedikit', r.pen.thin]];
  openModal({ title: 'Rincian skor ' + esc(r.c.name), body: `<p>Skor <b>${r.score}</b> — nilai ${statusPill({ key: GRADE_PILL[r.grade], label: r.grade })}</p><table class="rpt"><tr><td>Nilai awal</td><td class="num">100</td></tr>${P.map(([l, v]) => `<tr><td>${l}</td><td class="num ${v ? 'neg' : 'muted'}">${v ? '−' + _nf.format(Math.round(v * 10) / 10) : '0'}</td></tr>`).join('')}<tr class="k-grand"><td>Skor</td><td class="num">${r.score}</td></tr></table>
    <p class="muted small">Batas saran = rata-rata penjualan bulanan ${money(r.s12 / 12)} × (termin ${num(r.c.terms) || 30} hari ÷ 30 + 0,5) × faktor nilai ${{ A: '1,5', B: '1', C: '0,5', D: '0,25', E: '0 (tunai)' }[r.grade]}, dibulatkan ke juta.</p>`, footer: '<button class="btn" data-close>Tutup</button>' });
}
async function creditApply(ids) {
  const R = creditScores().filter(r => ids.includes(r.c.id) && r.limit !== r.suggested);
  if (!R.length) return toast('Tidak ada batas yang berubah');
  if (!await confirmDialog(`Ubah batas kredit ${R.length} pelanggan sesuai saran? Nilai E menjadi batas 0 (wajib tunai/uang muka).`, { okText: 'Terapkan' })) return;
  try { await commitBatch(R.map(r => ({ coll: 'customers', data: { ...r.c, creditLimit: r.suggested } })), 'Batas kredit dari skor risiko'); toast(`${R.length} batas kredit diperbarui`); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
}

/* ---------------------------------------------------------
   4. Gabung data ganda
   --------------------------------------------------------- */
const DD_KIND = { customer: { coll: 'customers', label: 'Pelanggan' }, vendor: { coll: 'vendors', label: 'Pemasok' }, item: { coll: 'items', label: 'Produk' } };
const ddNorm = s => String(s || '').toLowerCase().replace(/\b(pt|cv|ud|tbk|toko|persero|perum|koperasi|kop|yayasan|bpk|ibu|bapak)\b\.?/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
const digitsOf = s => String(s || '').replace(/\D/g, '');
function lev(a, b) {
  if (a === b) return 0; const m = a.length, n = b.length; if (!m || !n) return m || n;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) { const cur = [i]; for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; }
  return prev[n];
}
function dupKeys(kind, r) {
  const k = [], n = ddNorm(r.name);
  if (kind === 'item') { if (r.sku) k.push('sku:' + String(r.sku).trim().toLowerCase()); if (r.barcode) k.push('bc:' + String(r.barcode).trim()); }
  else { const np = digitsOf(r.npwp); if (np.length >= 15 && !/^0+$/.test(np)) k.push('npwp:' + np); const em = String(r.email || '').split(',')[0].trim().toLowerCase(); if (/@/.test(em)) k.push('email:' + em); const ph = digitsOf(r.phone).replace(/^62/, '0'); if (ph.length >= 9) k.push('tel:' + ph); }
  if (n) k.push('name:' + n);
  return k;
}
const DD_WHY = { sku: 'SKU sama', bc: 'Barcode sama', npwp: 'NPWP sama', email: 'Email sama', tel: 'Telepon sama', name: 'Nama sama', fuzzy: 'Nama mirip' };
function findDuplicates(kind) {
  const list = DB[DD_KIND[kind].coll].filter(r => r.active !== false), parent = new Map(list.map(r => [r.id, r.id])), why = new Map();
  const find = x => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
  const union = (a, b, w) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(rb, ra); for (const id of [a, b]) { const s = why.get(id) || new Set(); s.add(w); why.set(id, s); } };
  const idx = new Map();
  for (const r of list) for (const k of dupKeys(kind, r)) { const p = idx.get(k); if (p) union(p, r.id, k.split(':')[0]); else idx.set(k, r.id); }
  const names = list.map(r => [r.id, ddNorm(r.name)]).filter(x => x[1].length >= 6);
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
    const [ia, a] = names[i], [ib, b] = names[j]; if (Math.abs(a.length - b.length) > 3 || find(ia) === find(ib)) continue;
    if (lev(a, b) <= Math.max(1, Math.floor(Math.max(a.length, b.length) * 0.12))) union(ia, ib, 'fuzzy');
  }
  const groups = new Map();
  for (const r of list) { const g = find(r.id); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(r); }
  return [...groups.values()].filter(g => g.length > 1).map(g => ({ recs: g, why: [...new Set(g.flatMap(r => [...(why.get(r.id) || [])]))] }));
}
const refKeyMatch = { customer: (k, o) => /customer/i.test(k) || (['payeeId', 'partyId'].includes(k) && (o.payeeType || o.partyType) === 'customer'),
  vendor: (k, o) => /vendor/i.test(k) || (['payeeId', 'partyId'].includes(k) && (o.payeeType || o.partyType) === 'vendor'),
  item: k => /^(item|product|component|parentItem)(Id|Ids)?$|ItemId$/i.test(k) };
/* Ganti semua rujukan dupId → masterId di seluruh koleksi; kembalikan record yang berubah */
function rewriteRefs(kind, dupIds, masterId) {
  const set = new Set(dupIds), match = refKeyMatch[kind], changed = [];
  const walk = o => {
    let ch = false;
    if (Array.isArray(o)) { for (const x of o) if (x && typeof x === 'object' && walk(x)) ch = true; return ch; }
    for (const [k, v] of Object.entries(o)) {
      if (k === 'id') continue;
      if (typeof v === 'string' && set.has(v) && match(k, o)) { o[k] = masterId; ch = true; }
      else if (Array.isArray(v) && v.some(x => typeof x === 'string' && set.has(x)) && match(k, o)) { o[k] = [...new Set(v.map(x => set.has(x) ? masterId : x))]; ch = true; }
      else if (v && typeof v === 'object' && walk(v)) ch = true;
    }
    return ch;
  };
  for (const coll of ALL_COLLECTIONS) for (const r of DB[coll] || []) {
    if (coll === DD_KIND[kind].coll && set.has(r.id)) continue;
    const c = structuredClone(r); if (walk(c)) changed.push({ coll, data: c });
  }
  return changed;
}
function mergeOps(kind, masterId, dupIds) {
  const coll = DD_KIND[kind].coll, L = DB[coll], master = structuredClone(L.find(r => r.id === masterId));
  for (const id of dupIds) {
    const d = L.find(r => r.id === id); if (!d) continue;
    for (const [k, v] of Object.entries(d)) if (k !== 'id' && (master[k] === undefined || master[k] === '' || master[k] === null) && v !== '' && v != null) master[k] = v;
    if (kind === 'customer' || kind === 'vendor') { const n = [master.notes, d.notes].filter(Boolean); master.notes = [...new Set(n)].join('\n'); }
    if (kind === 'item' && num(d.qtyStart)) master.qtyStart = num(master.qtyStart) + num(d.qtyStart);
  }
  master.mergedFrom = [...(master.mergedFrom || []), ...dupIds.map(id => ({ id, name: L.find(r => r.id === id)?.name || '', at: todayISO() }))];
  const refs = rewriteRefs(kind, dupIds, masterId).filter(o => !(o.coll === coll && o.data.id === masterId));
  const mRef = rewriteRefs(kind, dupIds, masterId).find(o => o.coll === coll && o.data.id === masterId);
  if (mRef) Object.assign(master, mRef.data, { mergedFrom: master.mergedFrom });
  return [{ coll, data: master }, ...refs, ...dupIds.map(id => ({ coll, id, delete: true }))];
}
function usageCount(kind, id) { return rewriteRefs(kind, [id], '__x__').length; }
function pageDedupe(params) {
  const kind = DD_KIND[params.k] ? params.k : 'customer', G = findDuplicates(kind);
  return pageHead('Gabung Data Ganda', '', 'Temukan pelanggan, pemasok, atau produk yang tercatat lebih dari sekali (nama mirip, NPWP/email/telepon/SKU sama), lalu gabungkan: semua transaksi dipindahkan ke data utama.') + settingsTabs('#/dedupe') +
    tabs(Object.entries(DD_KIND).map(([k, d]) => ['#/dedupe?k=' + k, `${d.label} (${findDuplicates(k).length})`]), '#/dedupe?k=' + kind) +
    (G.length ? G.map((g, gi) => `<div class="card" data-dd-group="${gi}"><div class="row-between"><b>${g.why.map(w => DD_WHY[w] || w).join(' · ')}</b>${can('admin') ? `<button class="btn sm primary" data-dd-merge="${kind}:${g.recs.map(r => r.id).join(',')}">Gabungkan…</button>` : ''}</div>` +
      dataTable([{ h: 'Nama', f: r => esc(r.name) + (r.company && r.company !== r.name ? `<div class="muted small">${esc(r.company)}</div>` : '') }, ...(kind === 'item' ? [{ h: 'SKU', f: r => esc(r.sku || '') }, { h: 'Harga', cls: 'num', f: r => money(num(r.price)) }] : [{ h: 'NPWP', f: r => esc(r.npwp || '') }, { h: 'Email / telepon', f: r => esc([r.email, r.phone].filter(Boolean).join(' · ')) }]), { h: 'Dipakai di', cls: 'num', f: r => usageCount(kind, r.id) + ' data' }], g.recs) + '</div>').join('')
      : `<div class="empty">Tidak ditemukan ${DD_KIND[kind].label.toLowerCase()} ganda.</div>`);
}
function openMerge(kind, ids) {
  const recs = ids.map(id => DB[DD_KIND[kind].coll].find(r => r.id === id)).filter(Boolean);
  const best = recs.slice().sort((a, b) => usageCount(kind, b.id) - usageCount(kind, a.id))[0];
  const m = openModal({ title: 'Gabungkan ' + DD_KIND[kind].label.toLowerCase(), body: `<p>Pilih data <b>utama</b> yang dipertahankan. Data lain dihapus setelah semua transaksinya dipindahkan; kolom kosong di data utama diisi dari data lain.</p>
    ${recs.map(r => `<label class="check"><input type="radio" name="master" value="${r.id}" ${r.id === best.id ? 'checked' : ''}> <b>${esc(r.name)}</b> <span class="muted small">${usageCount(kind, r.id)} data terkait${r.npwp ? ' · NPWP ' + esc(r.npwp) : ''}${r.sku ? ' · SKU ' + esc(r.sku) : ''}</span></label>`).join('')}
    <p class="muted small">Tindakan ini tercatat di riwayat aktivitas dan tidak dapat dibatalkan otomatis — buat cadangan lebih dulu bila ragu.</p>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Gabungkan</button>' });
  $('[data-ok]', m.el).onclick = async () => {
    const master = $('[name=master]:checked', m.el).value, dups = ids.filter(i => i !== master), ops = mergeOps(kind, master, dups);
    const dates = ops.filter(o => o.data && o.data.date).map(o => o.data.date);
    if (dates.length && !await closeGuard(dates)) return;
    try { await commitBatch(ops, `Gabung ${DD_KIND[kind].label.toLowerCase()}: ${recs.map(r => r.name).join(' + ')}`); m.close(); toast(`${dups.length} data digabung, ${ops.length - dups.length - 1} transaksi dipindahkan`); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

CLICK_EXT.push(
  ['[data-ad-xlsx]', x => { taxAuditXlsx(+x.dataset.adXlsx); return true; }],
  ['[data-esg-cfg]', (x, e, { A }) => A(openEsgCfg)],
  ['[data-cr-why]', x => { creditWhy(x.dataset.crWhy); return true; }],
  ['[data-cr-apply]', (x, e, { A }) => A(() => creditApply([x.dataset.crApply]))],
  ['[data-cr-apply-all]', (x, e, { A }) => A(() => creditApply(creditScores().map(r => r.c.id)))],
  ['[data-dd-merge]', (x, e, { A }) => { const [k, ids] = x.dataset.ddMerge.split(':'); return A(() => openMerge(k, ids.split(','))); }],
);
SALES_TABS.splice(SALES_TABS.findIndex(t => t[0] === '#/collections') + 1, 0, ['#/credit-risk', 'Skor kredit']);
