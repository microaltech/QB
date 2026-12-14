/* =========================================================
   Batch BR — Aset kripto & asuransi umum
   1. Aset kripto: transaksi beli/jual per koin (biaya rata-rata), pilihan model pengukuran (nilai wajar melalui laba
      rugi, atau biaya dikurangi penurunan nilai dengan pemulihan maksimal sebesar biaya), PPh 22 final atas penjualan
      (dipungut exchange terdaftar, atau disetor sendiri untuk exchange luar negeri / dompet pribadi), PPN atas
      pembelian bila berlaku (tarif dapat diatur mengikuti PMK yang berlaku), impor riwayat transaksi exchange, setoran
      PPh final, dan rekap tahunan untuk SPT (penghasilan final, koreksi fiskal, daftar harta)
   2. Asuransi umum (pendekatan alokasi premi, disederhanakan): polis per lini usaha, liabilitas sisa cakupan (premi
      belum merupakan pendapatan) diakui pro rata harian, biaya akuisisi (komisi agen) ditangguhkan & diamortisasi,
      reasuransi proporsional dengan komisi reasuransi, klaim (cadangan, penyesuaian, pembayaran, porsi reasuradur),
      IBNR metode persentase premi diperoleh, rasio klaim / biaya / gabungan dan mutasi liabilitas
   ========================================================= */
Object.assign(IND_MODS, {
  crypto: ['Aset kripto', 'Portofolio kripto per koin dengan biaya rata-rata, nilai wajar atau biaya-dikurangi-penurunan-nilai, PPh 22 final atas penjualan, impor riwayat exchange, rekap SPT tahunan.', '#/crypto'],
  insurer: ['Asuransi umum', 'Polis & premi, premi belum merupakan pendapatan, komisi agen ditangguhkan, reasuransi proporsional, klaim & IBNR, rasio klaim dan rasio gabungan.', '#/insurer'],
});
Object.assign(IND_ACCTS, {
  crypto: [['1-1790', 'Aset Kripto', 'oa', 'kr_asset'], ['7-7450', 'Laba (Rugi) Realisasi Aset Kripto', 'oi', 'kr_gain'], ['7-7460', 'Laba (Rugi) Nilai Wajar Aset Kripto', 'oi', 'kr_fv'], ['6-6826', 'Rugi Penurunan Nilai Aset Kripto', 'expense', 'kr_imp'], ['6-6827', 'Beban PPh Final Aset Kripto', 'expense', 'kr_tax'], ['2-2456', 'Utang PPh 22 Final Aset Kripto', 'ocl', 'kr_taxpay']],
  insurer: [['1-1192', 'Piutang Premi', 'oca', 'gi_rec'], ['1-1193', 'Biaya Akuisisi Asuransi Ditangguhkan', 'oca', 'gi_dac'], ['1-1194', 'Aset Reasuransi', 'oca', 'gi_ri'], ['2-2457', 'Liabilitas Sisa Cakupan (Premi Belum Merupakan Pendapatan)', 'ocl', 'gi_upr'], ['2-2458', 'Liabilitas Klaim Terjadi (termasuk IBNR)', 'ocl', 'gi_lic'], ['2-2459', 'Utang Reasuransi', 'ocl', 'gi_ri_pay'], ['2-2460', 'Utang Komisi Agen', 'ocl', 'gi_comm_pay'], ['4-4620', 'Pendapatan Asuransi (Premi Diperoleh)', 'income', 'gi_rev'], ['5-5190', 'Beban Klaim', 'cogs', 'gi_claim'], ['5-5191', 'Beban Akuisisi Asuransi', 'cogs', 'gi_acq'], ['5-5192', 'Beban Neto Reasuransi', 'cogs', 'gi_ri_exp']],
});
const ciA = k => sysAcct(k)?.id || '';
const ciJ = (date, memo, lines, extra = {}, alloc) => ({ id: uid(), number: (alloc || numberAllocator())('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });
/* Pasangan debit/kredit; jumlah negatif membalik sisi */
const ciPair = (dr, cr, amt, desc = '') => { amt = round2(amt); if (!amt) return []; return amt > 0 ? [{ acct: dr, debit: amt, credit: 0, desc }, { acct: cr, debit: 0, credit: amt, desc }] : [{ acct: cr, debit: -amt, credit: 0, desc }, { acct: dr, debit: 0, credit: -amt, desc }]; };

/* ---------- 1. Aset kripto ---------- */
/* Tarif bawaan mengikuti ketentuan terakhir (dapat diubah bila peraturan berubah): PPh 22 final 0,21% melalui exchange
   dalam negeri, 1% melalui exchange luar negeri / disetor sendiri; PPN atas pembelian 0% (aset kripto setara surat berharga). */
const KR_DEF = { model: 'fv', pphDn: 0.21, pphLn: 1, ppnBuy: 0 };
const krCfg = () => ({ ...KR_DEF, ...(DB.company.crypto || {}) });
const KR_VENUE = { dn: 'Exchange terdaftar dalam negeri', ln: 'Exchange luar negeri / dompet pribadi' };
const KR_MODEL = { fv: 'Nilai wajar melalui laba rugi', cost: 'Biaya dikurangi penurunan nilai' };
const krSort = L => L.slice().sort((a, b) => a.date.localeCompare(b.date) || String(a.created || '').localeCompare(String(b.created || '')));
/* Posisi per koin s.d. tanggal: jumlah, biaya perolehan (rata-rata), nilai tercatat */
function krPositions(asOf = '9999-12-31', pending = []) {
  const P = {};
  for (const t of krSort(DB.cryptoTxns.concat(pending))) {
    if (t.date > asOf) continue;
    if (t.kind === 'reval') { for (const [c, a] of Object.entries(t.adj || {})) if (P[c]) P[c].carry = round2(P[c].carry + num(a)); continue; }
    const p = P[t.coin] || (P[t.coin] = { coin: t.coin, qty: 0, cost: 0, carry: 0 });
    if (t.kind === 'buy') { p.qty += num(t.qty); p.cost = round2(p.cost + num(t.total)); p.carry = round2(p.carry + num(t.total)); }
    else if (t.kind === 'sell') { p.qty -= num(t.qty); p.cost = round2(p.cost - num(t.costOut)); p.carry = round2(p.carry - num(t.carryOut)); }
    p.qty = Math.round(p.qty * 1e8) / 1e8; if (!p.qty) { p.cost = 0; p.carry = 0; }
  }
  return P;
}
/* Harga terakhir dari penilaian atau transaksi */
function krLastPrice(coin, asOf = '9999-12-31') {
  let best = null;
  for (const t of krSort(DB.cryptoTxns)) { if (t.date > asOf) continue; const px = t.kind === 'reval' ? num(t.prices?.[coin]) : t.coin === coin ? num(t.price) : 0; if (px) best = { date: t.date, price: px }; }
  return best;
}
function krTradeOps({ date, coin, side, qty, price, fee = 0, venue = 'dn', bank }, alloc = numberAllocator(), pending = []) {
  coin = String(coin || '').trim().toUpperCase(); qty = num(qty); price = num(price); fee = num(fee);
  if (!coin || !(qty > 0) || !(price > 0)) throw new Error('Isi koin, jumlah, dan harga');
  const all = DB.cryptoTxns.concat(pending);
  if (all.some(t => t.date > date && (t.coin === coin || t.kind === 'reval'))) throw new Error(`Ada transaksi ${coin} atau penilaian setelah ${fmtDate(date)}; catat secara kronologis`);
  const cfg = krCfg(), gross = round2(qty * price), bk = bank || firstBank(), id = uid();
  if (side === 'buy') {
    const ppn = Math.round(gross * num(cfg.ppnBuy) / 100), total = round2(gross + fee + ppn);
    const j = ciJ(date, `Beli ${qty} ${coin} @ ${_nf.format(price)}`, [{ acct: ciA('kr_asset'), debit: total, credit: 0, desc: `${coin} ${qty}` }, { acct: bk, debit: 0, credit: total }], { cryptoId: id }, alloc);
    return [{ coll: 'journals', data: j }, { coll: 'cryptoTxns', data: { id, date, coin, kind: 'buy', qty, price, fee, ppn, gross, total, venue, journalId: j.id, created: new Date().toISOString() } }];
  }
  const P = krPositions(date, pending)[coin];
  if (!P || qty > P.qty + 1e-9) throw new Error(`Saldo ${coin} tidak cukup (${P ? P.qty : 0})`);
  const full = Math.abs(qty - P.qty) < 1e-9, carryOut = full ? P.carry : round2(P.carry / P.qty * qty), costOut = full ? P.cost : round2(P.cost / P.qty * qty);
  const rate = venue === 'dn' ? num(cfg.pphDn) : num(cfg.pphLn), pph = Math.round(gross * rate / 100), gain = round2(gross - fee - carryOut);
  const lines = [{ acct: bk, debit: round2(gross - fee - (venue === 'dn' ? pph : 0)), credit: 0, desc: 'Hasil penjualan neto' }, { acct: ciA('kr_tax'), debit: pph, credit: 0, desc: `PPh 22 final ${rate}%` },
    ...(venue === 'dn' ? [] : [{ acct: ciA('kr_taxpay'), debit: 0, credit: pph, desc: 'PPh final disetor sendiri' }]), { acct: ciA('kr_asset'), debit: 0, credit: carryOut, desc: `${coin} ${qty}` },
    gain >= 0 ? { acct: ciA('kr_gain'), debit: 0, credit: gain, desc: 'Laba realisasi' } : { acct: ciA('kr_gain'), debit: -gain, credit: 0, desc: 'Rugi realisasi' }];
  const j = ciJ(date, `Jual ${qty} ${coin} @ ${_nf.format(price)}`, lines, { cryptoId: id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'cryptoTxns', data: { id, date, coin, kind: 'sell', qty, price, fee, gross, venue, pph, pphRate: rate, carryOut, costOut, gain, fiscalGain: round2(gross - fee - costOut), journalId: j.id, created: new Date().toISOString() } }];
}
/* Penilaian akhir periode: model nilai wajar → selisih ke laba rugi; model biaya → turunkan ke nilai wajar bila lebih rendah, pulihkan maksimal sampai biaya */
function krRevalOps(date, prices, alloc = numberAllocator()) {
  if (DB.cryptoTxns.some(t => t.date > date)) throw new Error('Ada transaksi setelah tanggal penilaian');
  const cfg = krCfg(), P = krPositions(date), adj = {}, lines = [], px = {};
  for (const p of Object.values(P)) {
    const pr = num(prices[p.coin]); if (!(p.qty > 0) || !(pr > 0)) continue; px[p.coin] = pr;
    const fv = round2(p.qty * pr), target = cfg.model === 'fv' ? fv : Math.min(p.cost, fv), a = round2(target - p.carry); if (!a) continue; adj[p.coin] = a;
    lines.push(...ciPair(ciA('kr_asset'), cfg.model === 'fv' ? ciA('kr_fv') : ciA('kr_imp'), a, `${p.coin}: ${p.qty} @ ${_nf.format(pr)}`));
  }
  const id = uid(), ops = [];
  if (lines.length) ops.push({ coll: 'journals', data: ciJ(date, `Penilaian aset kripto ${fmtDate(date)} (${KR_MODEL[cfg.model].toLowerCase()})`, lines, { cryptoId: id }, alloc) });
  if (!Object.keys(px).length) return [];
  ops.push({ coll: 'cryptoTxns', data: { id, date, kind: 'reval', model: cfg.model, prices: px, adj, journalId: ops[0]?.data.id || null, created: new Date().toISOString() } });
  return ops;
}
function krPayTaxOps(date, bank, alloc = numberAllocator()) {
  const b = acctBalance(ciA('kr_taxpay'), null, date); if (!(b > 0)) return [];
  return [{ coll: 'journals', data: ciJ(date, 'Setoran PPh 22 final aset kripto (disetor sendiri)', ciPair(ciA('kr_taxpay'), bank || firstBank(), b), {}, alloc) }];
}
/* CSV riwayat exchange: tanggal; koin; beli/jual; jumlah; harga; biaya; dn/ln */
function krParse(text) {
  const rows = parseCSV(text, text.includes(';') ? ';' : ','), out = [], side = { beli: 'buy', buy: 'buy', b: 'buy', jual: 'sell', sell: 'sell', s: 'sell' };
  const n = x => { x = String(x || '').trim(); if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(x)) x = x.replace(/\./g, '').replace(',', '.'); else x = x.replace(',', '.'); return num(x); };
  for (const r of rows) { let [d, c, s, q, p, f, v] = [0, 1, 2, 3, 4, 5, 6].map(i => String(r[i] ?? '').trim()); const m = d.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/); if (m) d = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    const sd = side[s.toLowerCase()]; if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !sd || !c) continue; out.push({ date: d, coin: c.toUpperCase(), side: sd, qty: n(q), price: n(p), fee: n(f), venue: /^l/i.test(v) ? 'ln' : 'dn' }); }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
function krImportOps(rows, bank) {
  const alloc = numberAllocator(), pending = [], ops = [];
  for (const r of rows) { const o = krTradeOps({ ...r, bank }, alloc, pending); ops.push(...o); pending.push(o.find(x => x.coll === 'cryptoTxns').data); }
  return ops;
}
/* Rekap tahunan untuk SPT: penjualan & PPh final, koreksi fiskal, daftar harta akhir tahun */
function krRecap(year) {
  const from = year + '-01-01', to = year + '-12-31', T = DB.cryptoTxns.filter(t => t.date >= from && t.date <= to), S = T.filter(t => t.kind === 'sell');
  const by = {}; for (const t of S) { const b = by[t.coin] || (by[t.coin] = { coin: t.coin, gross: 0, pphDn: 0, pphLn: 0, gain: 0, fiscal: 0 }); b.gross += num(t.gross); b[t.venue === 'dn' ? 'pphDn' : 'pphLn'] += num(t.pph); b.gain += num(t.gain); b.fiscal += num(t.fiscalGain); }
  const fv = acctBalance(ciA('kr_fv'), from, to), imp = acctBalance(ciA('kr_imp'), from, to), gain = acctBalance(ciA('kr_gain'), from, to), tax = acctBalance(ciA('kr_tax'), from, to);
  const P = krPositions(to), hold = Object.values(P).filter(p => p.qty > 0).map(p => { const lp = krLastPrice(p.coin, to); return { ...p, price: lp?.price || 0, fv: lp ? round2(p.qty * lp.price) : 0 }; });
  return { rows: Object.values(by).map(b => ({ ...b, gross: round2(b.gross), gain: round2(b.gain), fiscal: round2(b.fiscal) })), gross: round2(sum(S, t => num(t.gross))), pph: round2(tax), gainBook: round2(gain), fv: round2(fv), imp: round2(imp),
    /* koreksi fiskal: laba realisasi & nilai wajar dikeluarkan (sudah final / belum direalisasi), PPh final & penurunan nilai bukan pengurang */
    corr: [['Laba (rugi) realisasi — penghasilan final', -gain], ['Laba (rugi) nilai wajar belum direalisasi', -fv], ['Beban PPh final aset kripto', tax], ['Rugi penurunan nilai aset kripto', imp]].map(([l, v]) => [l, round2(v)]), hold };
}
function pageCrypto(params) {
  const head = pageHead('Aset Kripto', '', 'Portofolio aset kripto perusahaan: biaya perolehan rata-rata per koin, penilaian akhir periode, PPh 22 final atas penjualan, dan rekap untuk SPT Tahunan. Aset kripto bukan kas atau setara kas.') + indTabs('#/crypto');
  if (!indOn('crypto')) return head + indGate('crypto');
  const w = can('write'), T = todayISO(), Y = T.slice(0, 4), cfg = krCfg(), v = params.v || 'pos', P = Object.values(krPositions(T)).filter(p => p.qty > 0);
  const rows = P.map(p => { const lp = krLastPrice(p.coin, T); return { ...p, lp, fv: lp ? round2(p.qty * lp.price) : null }; }), fvTot = sum(rows, r => num(r.fv)), carry = sum(rows, r => r.carry), cost = sum(rows, r => r.cost);
  const top = head + `<div class="filters">${w ? `<button class="btn primary" data-kr-trade>${icon('plus', 16)} Transaksi</button><button class="btn" data-kr-import>${icon('upload', 16)} Impor riwayat exchange</button>${rows.length ? '<button class="btn" data-kr-reval>Penilaian akhir periode</button>' : ''}${acctBalance(ciA('kr_taxpay')) > 0 ? `<button class="btn" data-kr-paytax>Setor PPh final (${money(acctBalance(ciA('kr_taxpay')))})</button>` : ''}` : ''}${can('admin') ? `<button class="btn" data-kr-cfg>${icon('gear', 16)} Model & tarif</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Nilai tercatat</span><b>${money(carry)}</b><small>${KR_MODEL[cfg.model]}</small></div><div class="kpi"><span>Biaya perolehan</span><b>${money(cost)}</b></div><div class="kpi"><span>Nilai wajar (harga terakhir)</span><b>${money(fvTot)}</b><small class="${fvTot - carry < 0 ? 'neg' : ''}">${money(round2(fvTot - carry))} vs tercatat</small></div>
      <div class="kpi"><span>Laba realisasi ${Y}</span><b>${money(acctBalance(ciA('kr_gain'), Y + '-01-01', T))}</b></div><div class="kpi"><span>PPh final ${Y}</span><b>${money(acctBalance(ciA('kr_tax'), Y + '-01-01', T))}</b></div></div>` +
    `<nav class="seg">${[['pos', 'Posisi'], ['tx', 'Transaksi'], ['spt', 'Rekap SPT']].map(([k, l]) => `<a href="#/crypto?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  if (v === 'tx') return top + dataTable([{ h: 'Tanggal', f: t => fmtDate(t.date) }, { h: 'Jenis', f: t => t.kind === 'buy' ? 'Beli' : t.kind === 'sell' ? 'Jual' : 'Penilaian' }, { h: 'Koin', f: t => t.kind === 'reval' ? Object.keys(t.prices).join(', ') : `<b>${esc(t.coin)}</b>` }, { h: 'Jumlah', cls: 'num', f: t => t.qty ? String(t.qty) : '' },
    { h: 'Harga', cls: 'num', f: t => t.kind === 'reval' ? Object.entries(t.prices).map(([c, p]) => `${esc(c)} ${money(p)}`).join('<br>') : money(t.price) }, { h: 'Nilai', cls: 'num', f: t => t.kind === 'buy' ? money(t.total) : t.kind === 'sell' ? money(t.gross) : money(sum(Object.values(t.adj || {}), num)) },
    { h: 'PPh final', cls: 'num', f: t => t.pph ? `${money(t.pph)}<div class="muted small">${t.venue === 'dn' ? 'dipungut exchange' : 'setor sendiri'}</div>` : '' }, { h: 'Laba (rugi)', cls: 'num', f: t => t.kind === 'sell' ? `<span class="${t.gain < 0 ? 'neg' : ''}">${money(t.gain)}</span>` : '' }], krSort(DB.cryptoTxns).reverse(), { empty: 'Belum ada transaksi.' });
  if (v === 'spt') { const yr = params.y || String(+Y - (T.slice(5) < '04-01' ? 1 : 0)), R = krRecap(yr);
    return top + `<div class="filters"><label>Tahun <select class="input" onchange="location.hash='#/crypto?v=spt&y='+this.value">${[0, 1, 2, 3].map(i => String(+Y - i)).map(y => `<option ${y === yr ? 'selected' : ''}>${y}</option>`).join('')}</select></label></div>` +
      `<h3>Penjualan & PPh final ${yr}</h3>` + dataTable([{ h: 'Koin', f: r => `<b>${esc(r.coin)}</b>` }, { h: 'Nilai penjualan', cls: 'num', f: r => money(r.gross) }, { h: 'PPh dipungut exchange', cls: 'num', f: r => money(r.pphDn) }, { h: 'PPh setor sendiri', cls: 'num', f: r => money(r.pphLn) }, { h: 'Laba komersial', cls: 'num', f: r => money(r.gain) }, { h: 'Laba atas biaya perolehan', cls: 'num', f: r => money(r.fiscal) }], R.rows, { empty: 'Tidak ada penjualan.' }) +
      `<h3>Koreksi fiskal (SPT Tahunan Badan)</h3>` + dataTable([{ h: 'Pos', f: r => r[0] }, { h: 'Koreksi', cls: 'num', f: r => `<span class="${r[1] < 0 ? 'neg' : ''}">${money(r[1])}</span>` }], R.corr, { foot: `<tr><td><b>Jumlah koreksi</b></td><td class="num"><b>${money(round2(sum(R.corr, r => r[1])))}</b></td></tr>` }) +
      `<h3>Daftar harta 31/12/${yr}</h3>` + dataTable([{ h: 'Koin', f: p => `<b>${esc(p.coin)}</b>` }, { h: 'Jumlah', cls: 'num', f: p => String(p.qty) }, { h: 'Harga perolehan', cls: 'num', f: p => money(p.cost) }, { h: 'Nilai tercatat', cls: 'num', f: p => money(p.carry) }, { h: 'Nilai wajar', cls: 'num', f: p => money(p.fv) }], R.hold, { empty: 'Tidak ada saldo akhir tahun.' }) +
      '<p class="muted small">Penghasilan dari penjualan aset kripto dikenai PPh final sehingga dikeluarkan dari penghasilan kena pajak; daftar harta SPT memakai harga perolehan. Periksa tarif terhadap PMK terbaru sebelum pelaporan.</p>'; }
  return top + dataTable([{ h: 'Koin', f: r => `<b>${esc(r.coin)}</b>` }, { h: 'Jumlah', cls: 'num', f: r => String(r.qty) }, { h: 'Biaya rata-rata', cls: 'num', f: r => money(round2(r.cost / r.qty)) }, { h: 'Biaya perolehan', cls: 'num', f: r => money(r.cost) }, { h: 'Nilai tercatat', cls: 'num', f: r => money(r.carry) },
    { h: 'Harga terakhir', cls: 'num', f: r => r.lp ? `${money(r.lp.price)}<div class="muted small">${fmtDate(r.lp.date)}</div>` : '—' }, { h: 'Nilai wajar', cls: 'num', f: r => r.fv == null ? '—' : money(r.fv) }, { h: 'Selisih', cls: 'num', f: r => r.fv == null ? '' : `<span class="${r.fv - r.carry < 0 ? 'neg' : ''}">${money(round2(r.fv - r.carry))}</span>` }], rows, { empty: 'Belum ada aset kripto.', foot: rows.length ? `<tr><td colspan="3"><b>Jumlah</b></td><td class="num"><b>${money(cost)}</b></td><td class="num"><b>${money(carry)}</b></td><td></td><td class="num"><b>${money(fvTot)}</b></td><td></td></tr>` : '' }) +
    `<p class="muted small">PPh 22 final ${cfg.pphDn}% (exchange dalam negeri, dipungut exchange) / ${cfg.pphLn}% (luar negeri atau dompet pribadi, disetor sendiri paling lambat tanggal 15 bulan berikutnya); PPN atas pembelian ${cfg.ppnBuy}%. ${cfg.model === 'fv' ? 'Model nilai wajar: selisih penilaian diakui di laba rugi.' : 'Model biaya: penurunan nilai diakui bila nilai wajar di bawah nilai tercatat dan dipulihkan maksimal sampai biaya perolehan.'}</p>`;
}

/* ---------- 2. Asuransi umum ---------- */
const GI_DEF = { ibnrPct: 5, commPct: 15, riPct: 0, riCommPct: 25 };
const giCfg = () => ({ ...GI_DEF, ...(DB.company.insurer || {}) });
const GI_LINE = { fire: 'Harta benda / kebakaran', motor: 'Kendaraan bermotor', marine: 'Pengangkutan', health: 'Kesehatan', liability: 'Tanggung gugat', engineering: 'Rekayasa', other: 'Lainnya' };
const giDays = p => Math.max(1, daysBetween(p.start, p.end) + 1);
/* Porsi masa pertanggungan yang telah lewat s.d. akhir hari asOf */
const giFrac = (p, asOf) => asOf < p.start ? 0 : asOf >= p.end ? 1 : (daysBetween(p.start, asOf) + 1) / giDays(p);
const giCeded = p => round2(num(p.ceded));
function giIssueOps(p, date, alloc = numberAllocator()) {
  if (!p.customerId || !(num(p.premium) > 0) || !p.start || !p.end || p.end < p.start) throw new Error('Isi tertanggung, premi, dan masa pertanggungan');
  const P = round2(p.premium), C = Math.round(P * num(p.commPct) / 100), R = Math.round(P * num(p.riPct) / 100), RC = Math.round(R * num(p.riCommPct) / 100);
  const j = ciJ(date, `Penerbitan polis ${p.number} — ${partyName('customers', p.customerId)}`, [...ciPair(ciA('gi_rec'), ciA('gi_upr'), P, 'Premi bruto'), ...ciPair(ciA('gi_dac'), ciA('gi_comm_pay'), C, 'Komisi agen ' + (p.agent || '')), ...ciPair(ciA('gi_ri'), ciA('gi_ri_pay'), R - RC, `Premi reasuransi ${p.riPct}% neto komisi ${p.riCommPct}%`)], { giPolicyId: p.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'insPolicies', data: { ...p, premium: P, comm: C, ceded: round2(R - RC), riPrem: R, riComm: RC, issueDate: date, journalId: j.id, earned: { rev: 0, acq: 0, ri: 0 }, collected: 0, commPaid: 0, status: 'active' } }];
}
/* Pengakuan pendapatan asuransi, amortisasi komisi, dan beban reasuransi pro rata harian s.d. asOf */
function giEarnOps(asOf, alloc = numberAllocator()) {
  let rev = 0, acq = 0, ri = 0; const ups = [];
  for (const p of DB.insPolicies) {
    if (p.status === 'cancelled' || p.start > asOf) continue; const f = giFrac(p, asOf), e = p.earned || {};
    const t = { rev: f === 1 ? num(p.premium) : Math.round(num(p.premium) * f), acq: f === 1 ? num(p.comm) : Math.round(num(p.comm) * f), ri: f === 1 ? giCeded(p) : Math.round(giCeded(p) * f) };
    const d = { rev: round2(t.rev - num(e.rev)), acq: round2(t.acq - num(e.acq)), ri: round2(t.ri - num(e.ri)) }; if (!d.rev && !d.acq && !d.ri) continue;
    rev += d.rev; acq += d.acq; ri += d.ri; ups.push({ coll: 'insPolicies', data: { ...p, earned: t, earnedTo: asOf, status: f === 1 ? 'expired' : 'active' } });
  }
  if (!ups.length) return [];
  const j = ciJ(asOf, `Pengakuan premi diperoleh s.d. ${fmtDate(asOf)} (${ups.length} polis)`, [...ciPair(ciA('gi_upr'), ciA('gi_rev'), rev, 'Premi diperoleh'), ...ciPair(ciA('gi_acq'), ciA('gi_dac'), acq, 'Amortisasi biaya akuisisi'), ...ciPair(ciA('gi_ri_exp'), ciA('gi_ri'), ri, 'Premi reasuransi dibebankan')], { giEarn: asOf }, alloc);
  return [{ coll: 'journals', data: j }, ...ups];
}
function giCollectOps(p, date, amount, bank, alloc = numberAllocator()) {
  const out = round2(num(p.premium) - num(p.collected)); amount = round2(num(amount)); if (!(amount > 0) || amount > out + 0.01) throw new Error(`Jumlah melebihi sisa premi ${money(out)}`);
  const j = ciJ(date, `Penerimaan premi ${p.number}`, ciPair(bank || firstBank(), ciA('gi_rec'), amount), { giPolicyId: p.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'insPolicies', data: { ...p, collected: round2(num(p.collected) + amount) } }];
}
/* Komisi agen perorangan: PPh 21 bukan pegawai (50% × tarif Pasal 17) */
const giPph21 = gross => pasal17(Math.floor(num(gross) * 0.5));
function giCommPayOps(p, date, bank, alloc = numberAllocator()) {
  const g = round2(num(p.comm) - num(p.commPaid)); if (!(g > 0)) throw new Error('Komisi sudah dibayar');
  const tax = Math.round(giPph21(g)), j = ciJ(date, `Pembayaran komisi agen ${p.agent || ''} polis ${p.number}`, [{ acct: ciA('gi_comm_pay'), debit: g, credit: 0 }, { acct: sysAcct('pph21').id, debit: 0, credit: tax, desc: 'PPh 21 agen' }, { acct: bank || firstBank(), debit: 0, credit: round2(g - tax) }], { giPolicyId: p.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'insPolicies', data: { ...p, commPaid: round2(num(p.commPaid) + g), commTax: tax } }];
}
/* Penyelesaian rekening koran reasuransi: saldo utang (premi − klaim dipulihkan) dibayar / diterima */
function giRiSettleOps(date, bank, alloc = numberAllocator()) {
  const b = acctBalance(ciA('gi_ri_pay'), null, date); if (!b) return [];
  return [{ coll: 'journals', data: ciJ(date, `Penyelesaian rekening koran reasuransi ${fmtDate(date)}`, ciPair(ciA('gi_ri_pay'), bank || firstBank(), b), {}, alloc) }];
}
/* Klaim: lapor (cadangan), sesuaikan (cadangan baru), bayar, tutup. Porsi reasuradur = % reasuransi polis */
function giClaimOps(c, { date, kind, amount = 0, bank }, alloc = numberAllocator()) {
  const p = byId('insPolicies', c.policyId); if (!p) throw new Error('Polis tidak ditemukan');
  if (kind === 'report' && (c.lossDate < p.start || c.lossDate > p.end)) throw new Error('Tanggal kejadian di luar masa pertanggungan');
  const share = num(p.riPct) / 100, cur = num(c.reserve), lines = []; let reserve = cur, paid = num(c.paid), status = c.status || 'open', memo;
  if (kind === 'report' || kind === 'adjust' || kind === 'close') {
    const to = kind === 'close' ? 0 : round2(num(amount)); if (to < 0) throw new Error('Cadangan tidak boleh negatif');
    const dlt = round2(to - cur); lines.push(...ciPair(ciA('gi_claim'), ciA('gi_lic'), dlt, 'Cadangan klaim'), ...ciPair(ciA('gi_ri'), ciA('gi_ri_exp'), Math.round(dlt * share), 'Porsi reasuradur'));
    reserve = to; if (kind === 'close') status = 'closed'; memo = { report: 'Klaim dilaporkan', adjust: 'Penyesuaian cadangan klaim', close: 'Klaim ditutup' }[kind];
  } else if (kind === 'pay') {
    const a = round2(num(amount)); if (!(a > 0) || a > cur + 0.01) throw new Error(`Pembayaran melebihi cadangan ${money(cur)}; sesuaikan cadangan dulu`);
    lines.push(...ciPair(ciA('gi_lic'), bank || firstBank(), a, 'Pembayaran klaim'), ...ciPair(ciA('gi_ri_pay'), ciA('gi_ri'), Math.round(a * share), 'Pemulihan reasuransi')); reserve = round2(cur - a); paid = round2(paid + a); memo = 'Pembayaran klaim';
  } else throw new Error('Jenis tidak dikenal');
  const j = lines.length ? ciJ(date, `${memo} ${c.number} (polis ${p.number})`, lines, { giClaimId: c.id }, alloc) : null;
  return [...(j ? [{ coll: 'journals', data: j }] : []), { coll: 'insClaims', data: { ...c, reserve, paid, status, moves: [...(c.moves || []), { date, kind, amount: round2(num(amount)), journalId: j?.id || null }] } }];
}
/* IBNR = % × premi diperoleh 12 bulan terakhir; jurnal penyesuaian bertanda giIbnr */
const giIbnrNow = (asOf = '9999-12-31') => round2(sum(DB.journals.filter(j => j.giIbnr != null && j.date <= asOf), j => num(j.giIbnr)));
function giIbnrOps(asOf, alloc = numberAllocator()) {
  const earned = acctBalance(ciA('gi_rev'), addDays(asOf, -364), asOf), target = Math.round(earned * num(giCfg().ibnrPct) / 100), d = round2(target - giIbnrNow(asOf));
  if (!d) return [];
  return [{ coll: 'journals', data: ciJ(asOf, `Cadangan IBNR ${giCfg().ibnrPct}% × premi diperoleh 12 bulan ${money(earned)}`, ciPair(ciA('gi_claim'), ciA('gi_lic'), d, 'IBNR'), { giIbnr: d }, alloc) }];
}
/* Rasio & per lini usaha untuk periode */
function giRatios(from, to) {
  const m = k => acctBalance(ciA(k), from, to), earned = m('gi_rev'), claims = m('gi_claim'), acq = m('gi_acq'), riNet = m('gi_ri_exp'), pct = x => earned ? Math.round(x / earned * 1000) / 10 : 0;
  const lines = {};
  for (const p of DB.insPolicies) { const L = lines[p.line] || (lines[p.line] = { line: p.line, gwp: 0, earned: 0, claims: 0, n: 0 }); if (p.issueDate >= from && p.issueDate <= to) { L.gwp += num(p.premium); L.n++; } L.earned += Math.round(num(p.premium) * (giFrac(p, to) - giFrac(p, addDays(from, -1)))); }
  /* klaim terjadi = dibayar + cadangan; mutasinya dalam periode */
  for (const c of DB.insClaims) { const p = byId('insPolicies', c.policyId); if (!p) continue; let r = 0, pd = 0;
    for (const mv of c.moves || []) { const prev = r + pd; if (mv.kind === 'pay') { r -= num(mv.amount); pd += num(mv.amount); } else r = mv.kind === 'close' ? 0 : num(mv.amount); if (mv.date >= from && mv.date <= to) lines[p.line].claims += r + pd - prev; } }
  return { earned, claims, acq, riNet, loss: pct(claims), exp: pct(acq), combined: pct(claims + acq), netCombined: pct(claims + acq + riNet), gwp: round2(sum(DB.insPolicies.filter(p => p.issueDate >= from && p.issueDate <= to), p => num(p.premium))),
    lines: Object.values(lines).map(L => ({ ...L, gwp: round2(L.gwp), claims: round2(L.claims), loss: L.earned ? Math.round(L.claims / L.earned * 1000) / 10 : 0 })) };
}
/* Mutasi liabilitas untuk CALK */
function giRollforward(from, to) {
  const mv = (k, side) => round2(sum(ledger().filter(r => r.acct === ciA(k) && r.date >= from && r.date <= to), r => num(r[side])));
  const open = k => acctBalance(ciA(k), null, addDays(from, -1)), close = k => acctBalance(ciA(k), null, to);
  return { upr: { open: open('gi_upr'), add: mv('gi_upr', 'cr'), less: mv('gi_upr', 'dr'), close: close('gi_upr') }, lic: { open: open('gi_lic'), add: mv('gi_lic', 'cr'), less: mv('gi_lic', 'dr'), close: close('gi_lic') } };
}
function pageInsurer(params) {
  const head = pageHead('Asuransi Umum', '', 'Perusahaan asuransi umum dengan pendekatan alokasi premi (kontrak ≤ 1 tahun): premi diakui sepanjang masa pertanggungan, komisi agen ditangguhkan, reasuransi proporsional, dan liabilitas klaim termasuk IBNR. Premi asuransi bukan objek PPN.') + indTabs('#/insurer');
  if (!indOn('insurer')) return head + indGate('insurer');
  const w = can('write'), T = todayISO(), Y = T.slice(0, 4), v = params.v || 'pol', R = giRatios(Y + '-01-01', T), cfg = giCfg();
  const top = head + `<div class="filters">${w ? `<button class="btn primary" data-gi-new>${icon('plus', 16)} Polis</button><button class="btn" data-gi-earn>Akui premi s.d. hari ini</button><button class="btn" data-gi-ibnr>Hitung IBNR</button>${acctBalance(ciA('gi_ri_pay')) ? `<button class="btn" data-gi-ri>Selesaikan reasuransi (${money(acctBalance(ciA('gi_ri_pay')))})</button>` : ''}` : ''}${can('admin') ? `<button class="btn" data-gi-cfg>${icon('gear', 16)} Pengaturan</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Premi bruto ${Y}</span><b>${money(R.gwp)}</b></div><div class="kpi"><span>Premi diperoleh ${Y}</span><b>${money(R.earned)}</b></div><div class="kpi ${R.loss > 70 ? 'warn' : ''}"><span>Rasio klaim</span><b>${R.loss}%</b></div><div class="kpi"><span>Rasio biaya akuisisi</span><b>${R.exp}%</b></div>
      <div class="kpi ${R.netCombined > 100 ? 'warn' : ''}"><span>Rasio gabungan</span><b>${R.combined}%</b><small>neto reasuransi ${R.netCombined}%</small></div><div class="kpi"><span>Premi belum diperoleh</span><b>${money(acctBalance(ciA('gi_upr')))}</b></div><div class="kpi"><span>Liabilitas klaim</span><b>${money(acctBalance(ciA('gi_lic')))}</b><small>IBNR ${money(giIbnrNow())}</small></div></div>` +
    `<nav class="seg">${[['pol', 'Polis'], ['clm', 'Klaim'], ['rep', 'Laporan']].map(([k, l]) => `<a href="#/insurer?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  if (v === 'clm') return top + dataTable([{ h: 'Klaim', f: c => `<b>${esc(c.number)}</b><div class="muted small">${esc(c.desc || '')}</div>` }, { h: 'Polis', f: c => { const p = byId('insPolicies', c.policyId); return p ? `${esc(p.number)}<div class="muted small">${esc(partyName('customers', p.customerId))}</div>` : ''; } }, { h: 'Kejadian', f: c => fmtDate(c.lossDate) },
    { h: 'Cadangan', cls: 'num', f: c => money(c.reserve) }, { h: 'Dibayar', cls: 'num', f: c => money(c.paid) }, { h: 'Status', f: c => c.status === 'closed' ? '<span class="status st-paid">Ditutup</span>' : '<span class="status st-open">Terbuka</span>' },
    { h: '', cls: 'right', f: c => w && c.status !== 'closed' ? `<button class="btn sm" data-gi-cadj="${c.id}">Sesuaikan</button> <button class="btn sm primary" data-gi-cpay="${c.id}">Bayar</button> <button class="btn sm ghost" data-gi-cclose="${c.id}">Tutup</button>` : '' }], DB.insClaims.slice().sort((a, b) => b.reportDate.localeCompare(a.reportDate)), { empty: 'Belum ada klaim.' });
  if (v === 'rep') { const F = giRollforward(Y + '-01-01', T), row = (l, x) => [l, x.open, x.add, x.less, x.close];
    return top + `<h3>Per lini usaha ${Y}</h3>` + dataTable([{ h: 'Lini', f: L => GI_LINE[L.line] || L.line }, { h: 'Polis baru', cls: 'num', f: L => String(L.n) }, { h: 'Premi bruto', cls: 'num', f: L => money(L.gwp) }, { h: 'Premi diperoleh', cls: 'num', f: L => money(L.earned) }, { h: 'Klaim terjadi', cls: 'num', f: L => money(L.claims) }, { h: 'Rasio klaim', cls: 'num', f: L => L.loss + '%' }], R.lines, { empty: 'Belum ada polis.' }) +
      `<p class="muted small">Klaim per lini tidak termasuk IBNR (${money(giIbnrNow())}), yang dihitung untuk portofolio.</p><h3>Mutasi liabilitas ${Y}</h3>` + dataTable([{ h: '', f: r => r[0] }, { h: 'Saldo awal', cls: 'num', f: r => money(r[1]) }, { h: 'Penambahan', cls: 'num', f: r => money(r[2]) }, { h: 'Pengurangan', cls: 'num', f: r => money(r[3]) }, { h: 'Saldo akhir', cls: 'num', f: r => money(r[4]) }], [row('Liabilitas sisa cakupan (premi ditulis / diperoleh)', F.upr), row('Liabilitas klaim terjadi (klaim terjadi / dibayar)', F.lic)]) +
      `<h3>Laba rugi jasa asuransi ${Y}</h3>` + dataTable([{ h: '', f: r => r[0] }, { h: '', cls: 'num', f: r => money(r[1]) }], [['Pendapatan asuransi', R.earned], ['Beban klaim', -R.claims], ['Beban akuisisi', -R.acq], ['Hasil jasa asuransi bruto', round2(R.earned - R.claims - R.acq)], ['Beban neto reasuransi', -R.riNet], ['Hasil jasa asuransi neto', round2(R.earned - R.claims - R.acq - R.riNet)]]); }
  return top + dataTable([{ h: 'Polis', f: p => `<b>${esc(p.number)}</b><div class="muted small">${GI_LINE[p.line] || ''}${p.object ? ' · ' + esc(p.object) : ''}</div>` }, { h: 'Tertanggung', f: p => esc(partyName('customers', p.customerId)) }, { h: 'Masa', f: p => `${fmtDate(p.start)} – ${fmtDate(p.end)}` },
    { h: 'Premi', cls: 'num', f: p => `${money(p.premium)}${num(p.sumInsured) ? `<div class="muted small">TSI ${money(p.sumInsured)}</div>` : ''}` }, { h: 'Diperoleh', cls: 'num', f: p => money(p.earned?.rev || 0) }, { h: 'Sisa premi', cls: 'num', f: p => money(round2(num(p.premium) - num(p.collected))) },
    { h: 'Status', f: p => p.status === 'expired' ? '<span class="status st-paid">Berakhir</span>' : '<span class="status st-partial">Aktif</span>' },
    { h: '', cls: 'right', f: p => w ? `${num(p.premium) > num(p.collected) ? `<button class="btn sm" data-gi-coll="${p.id}">Terima premi</button> ` : ''}${num(p.comm) > num(p.commPaid) ? `<button class="btn sm" data-gi-comm="${p.id}">Bayar komisi</button> ` : ''}<button class="btn sm ghost" data-gi-claim="${p.id}">Klaim</button>` : '' }], DB.insPolicies.slice().sort((a, b) => b.start.localeCompare(a.start)), { empty: 'Belum ada polis.' });
}
function openGiPolicy() {
  const cfg = giCfg(), d = todayISO();
  const m = openModal({ title: 'Polis baru', size: 'lg', body: `<form data-gif class="grid g3" onsubmit="return false">${field('Tertanggung *', `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih pelanggan' })}</select>`)}${field('Lini usaha', `<select class="input" name="line">${Object.entries(GI_LINE).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${field('Objek pertanggungan', '<input class="input" name="object">')}
    ${field('Mulai', `<input class="input" type="date" name="start" value="${d}">`)}${field('Berakhir', `<input class="input" type="date" name="end" value="${addDays(addMonthsKeep(d, 12), -1)}">`)}${field('Harga pertanggungan', '<input class="input num" type="number" name="sumInsured">')}
    ${field('Premi bruto *', '<input class="input num" type="number" name="premium">')}${field('Agen', '<input class="input" name="agent">')}${field('Komisi agen (%)', `<input class="input num" type="number" step="0.01" name="commPct" value="${cfg.commPct}">`)}
    ${field('Reasuransi proporsional (% dicessi)', `<input class="input num" type="number" step="0.01" name="riPct" value="${cfg.riPct}">`)}${field('Komisi reasuransi (% premi dicessi)', `<input class="input num" type="number" step="0.01" name="riCommPct" value="${cfg.riCommPct}">`)}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Terbitkan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-gif]', m.el), y = f.start.value.slice(0, 4) || d.slice(0, 4);
    const p = { id: uid(), number: `POL-${y}-${String(DB.insPolicies.filter(x => x.number.includes('-' + y + '-')).length + 1).padStart(5, '0')}`, customerId: f.customerId.value, line: f.line.value, object: f.object.value.trim(), start: f.start.value, end: f.end.value, sumInsured: num(f.sumInsured.value), premium: num(f.premium.value), agent: f.agent.value.trim(), commPct: num(f.commPct.value), riPct: num(f.riPct.value), riCommPct: num(f.riCommPct.value) };
    try { const ops = giIssueOps(p, d); if (!await closeGuard([d])) return; await commitBatch(ops, 'Polis ' + p.number); m.close(); toast('Polis diterbitkan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } };
}
function openKrTrade() {
  const d = todayISO(), coins = [...new Set(DB.cryptoTxns.filter(t => t.coin).map(t => t.coin))];
  const m = openModal({ title: 'Transaksi aset kripto', body: `<form data-krf class="grid g3" onsubmit="return false">${field('Tanggal', `<input class="input" type="date" name="date" value="${d}">`)}${field('Jenis', '<select class="input" name="side"><option value="buy">Beli</option><option value="sell">Jual</option></select>')}${field('Koin', `<input class="input" name="coin" list="kr-coins" placeholder="BTC"><datalist id="kr-coins">${coins.map(c => `<option value="${esc(c)}">`).join('')}</datalist>`)}
    ${field('Jumlah koin', '<input class="input num" type="number" step="any" name="qty">')}${field('Harga per koin (Rp)', '<input class="input num" type="number" step="any" name="price">')}${field('Biaya exchange (Rp)', '<input class="input num" type="number" name="fee" value="0">')}
    ${field('Tempat transaksi', `<select class="input" name="venue">${Object.entries(KR_VENUE).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${field('Rekening', `<select class="input" name="bank">${acctOptions(firstBank(), a => a.type === 'bank', null)}</select>`)}</form><p class="small" data-kr-prev></p>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-krf]', m.el), prev = () => { try { const o = krTradeOps({ date: f.date.value, coin: f.coin.value, side: f.side.value, qty: f.qty.value, price: f.price.value, fee: f.fee.value, venue: f.venue.value, bank: f.bank.value }).find(x => x.coll === 'cryptoTxns').data;
    $('[data-kr-prev]', m.el).textContent = o.kind === 'buy' ? `Biaya perolehan ${money(o.total)}${o.ppn ? ` (PPN ${money(o.ppn)})` : ''}` : `Penjualan ${money(o.gross)} · PPh final ${money(o.pph)} · laba (rugi) ${money(o.gain)}`; } catch (err) { $('[data-kr-prev]', m.el).textContent = f.qty.value && f.price.value ? err.message : ''; } };
  f.addEventListener('input', prev); f.addEventListener('change', prev);
  $('[data-ok]', m.el).onclick = async () => { try { const ops = krTradeOps({ date: f.date.value, coin: f.coin.value, side: f.side.value, qty: f.qty.value, price: f.price.value, fee: f.fee.value, venue: f.venue.value, bank: f.bank.value }); if (!await closeGuard([f.date.value])) return; await commitBatch(ops, 'Aset kripto'); m.close(); toast('Transaksi dicatat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } };
}
CLICK_EXT.push(
  ['[data-kr-trade]', (x, e, { W }) => W(openKrTrade)],
  ['[data-kr-import]', (x, e, { W }) => W(() => {
    const m = openModal({ title: 'Impor riwayat transaksi exchange', body: `<p class="small">CSV: <code>tanggal; koin; beli/jual; jumlah; harga; biaya; dn/ln</code>. Baris diurutkan menurut tanggal dan harus setelah transaksi yang sudah ada.</p><textarea class="input" rows="8" data-kr-text placeholder="02/01/2026;BTC;beli;0,05;1.500.000.000;75000;dn"></textarea>${field('Rekening', `<select class="input" data-kr-bank>${acctOptions(firstBank(), a => a.type === 'bank', null)}</select>`)}<p class="small" data-kr-info></p>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Impor & bukukan</button>' });
    const ta = $('[data-kr-text]', m.el); ta.addEventListener('input', () => { const R = krParse(ta.value); $('[data-kr-info]', m.el).textContent = R.length ? `${R.length} transaksi (${R.filter(r => r.side === 'buy').length} beli, ${R.filter(r => r.side === 'sell').length} jual)` : ''; });
    $('[data-ok]', m.el).onclick = async () => { const R = krParse(ta.value); if (!R.length) return toast('Tidak ada baris valid', 'err');
      try { const ops = krImportOps(R, $('[data-kr-bank]', m.el).value); if (!await closeGuard(R.map(r => r.date))) return; await commitBatch(ops, 'Impor aset kripto'); m.close(); toast(`${R.length} transaksi dibukukan`); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
  ['[data-kr-reval]', (x, e, { W }) => W(() => { const d = todayISO(), P = Object.values(krPositions(d)).filter(p => p.qty > 0);
    const m = openModal({ title: 'Penilaian akhir periode', body: `<form data-krv class="grid g3" onsubmit="return false">${field('Tanggal', `<input class="input" type="date" name="date" value="${d}">`)}</form><table class="table compact"><thead><tr><th>Koin</th><th class="num">Jumlah</th><th class="num">Nilai tercatat</th><th>Harga penutupan (Rp)</th></tr></thead><tbody>${P.map(p => `<tr><td><b>${esc(p.coin)}</b></td><td class="num">${p.qty}</td><td class="num">${money(p.carry)}</td><td><input class="input num" type="number" step="any" data-kr-px="${esc(p.coin)}" value="${krLastPrice(p.coin, d)?.price || ''}"></td></tr>`).join('')}</tbody></table>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Bukukan</button>' });
    $('[data-ok]', m.el).onclick = async () => { const dt = $('[data-krv]', m.el).date.value, px = Object.fromEntries($$('[data-kr-px]', m.el).map(i => [i.dataset.krPx, num(i.value)]));
      try { const ops = krRevalOps(dt, px); if (!ops.length) return toast('Tidak ada harga diisi', 'err'); if (!await closeGuard([dt])) return; await commitBatch(ops, 'Penilaian aset kripto'); m.close(); const a = sum(Object.values(ops.at(-1).data.adj), num); toast(a ? `Penyesuaian ${money(a)}` : 'Harga dicatat, tanpa penyesuaian'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
  ['[data-kr-paytax]', (x, e, { W }) => W(async () => { const d = todayISO(), ops = krPayTaxOps(d, firstBank()); if (!ops.length) return; if (!await confirmDialog(`Setor PPh 22 final ${money(ops[0].data.lines[0].debit)} dari ${byId('accounts', firstBank())?.name}?`)) return; if (!await closeGuard([d])) return;
    try { await commitBatch(ops, 'Setoran PPh final kripto'); toast('Setoran dicatat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-kr-cfg]', (x, e, { A }) => A(() => { const c = krCfg(), locked = DB.cryptoTxns.some(t => t.kind === 'reval');
    const m = openModal({ title: 'Model pengukuran & tarif pajak', body: `<form data-krc class="grid g2" onsubmit="return false">${field('Model pengukuran', `<select class="input" name="model" ${locked ? 'disabled' : ''}>${Object.entries(KR_MODEL).map(([k, l]) => `<option value="${k}" ${c.model === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}${field('PPh 22 final exchange dalam negeri (%)', `<input class="input num" type="number" step="0.001" name="pphDn" value="${c.pphDn}">`)}${field('PPh 22 final luar negeri / setor sendiri (%)', `<input class="input num" type="number" step="0.001" name="pphLn" value="${c.pphLn}">`)}${field('PPN atas pembelian (% nilai transaksi)', `<input class="input num" type="number" step="0.001" name="ppnBuy" value="${c.ppnBuy}">`)}</form>${locked ? '<p class="muted small">Model tidak dapat diubah setelah ada penilaian.</p>' : ''}`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
    $('[data-ok]', m.el).onclick = async () => { const f = $('[data-krc]', m.el); try { await saveCompany({ ...DB.company, crypto: { ...(DB.company.crypto || {}), model: locked ? c.model : f.model.value, pphDn: num(f.pphDn.value), pphLn: num(f.pphLn.value), ppnBuy: num(f.ppnBuy.value) } }); m.close(); toast('Disimpan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
  ['[data-gi-new]', (x, e, { W }) => W(openGiPolicy)],
  ['[data-gi-earn]', (x, e, { W }) => W(async () => { const d = todayISO(), ops = giEarnOps(d); if (!ops.length) return toast('Tidak ada premi yang perlu diakui'); if (!await closeGuard([d])) return;
    try { await commitBatch(ops, 'Premi diperoleh'); toast(`Premi diperoleh ${money(ops[0].data.lines.find(l => l.acct === ciA('gi_rev'))?.credit || 0)}`); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-gi-ibnr]', (x, e, { W }) => W(async () => { const d = todayISO(), ops = giIbnrOps(d); if (!ops.length) return toast('IBNR sudah sesuai'); if (!await closeGuard([d])) return;
    try { await commitBatch(ops, 'IBNR'); toast(`IBNR disesuaikan ${money(ops[0].data.giIbnr)}`); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-gi-ri]', (x, e, { W }) => W(async () => { const d = todayISO(), ops = giRiSettleOps(d, firstBank()); if (!ops.length) return; const b = acctBalance(ciA('gi_ri_pay'));
    if (!await confirmDialog(b > 0 ? `Bayar saldo reasuransi ${money(b)}?` : `Terima saldo dari reasuradur ${money(-b)}?`)) return; if (!await closeGuard([d])) return;
    try { await commitBatch(ops, 'Reasuransi'); toast('Reasuransi diselesaikan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-gi-coll]', (x, e, { W }) => W(async () => { const p = byId('insPolicies', x.dataset.giColl), d = todayISO(), v = await promptDialog(`Premi diterima untuk ${p.number}:`, { title: 'Penerimaan premi', type: 'number', value: String(round2(num(p.premium) - num(p.collected))) }); if (v == null) return;
    try { const ops = giCollectOps(p, d, v, firstBank()); if (!await closeGuard([d])) return; await commitBatch(ops, 'Premi'); toast('Premi diterima'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-gi-comm]', (x, e, { W }) => W(async () => { const p = byId('insPolicies', x.dataset.giComm), d = todayISO(), g = round2(num(p.comm) - num(p.commPaid)), t = Math.round(giPph21(g));
    if (!await confirmDialog(`Bayar komisi ${money(g)} ke ${p.agent || 'agen'}? PPh 21 ${money(t)}, dibayar ${money(g - t)}.`)) return; if (!await closeGuard([d])) return;
    try { await commitBatch(giCommPayOps(p, d, firstBank()), 'Komisi agen'); toast('Komisi dibayar'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-gi-claim]', (x, e, { W }) => W(() => { const p = byId('insPolicies', x.dataset.giClaim), d = todayISO();
    const m = openModal({ title: 'Klaim polis ' + p.number, body: `<form data-gcf class="grid g2" onsubmit="return false">${field('Tanggal kejadian', `<input class="input" type="date" name="lossDate" value="${d}">`)}${field('Cadangan awal (estimasi)', '<input class="input num" type="number" name="reserve">')}${field('Uraian', '<input class="input" name="desc">', 'span2')}</form><p class="muted small">Porsi reasuradur ${p.riPct || 0}% dicatat sebagai aset reasuransi.</p>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Catat klaim</button>' });
    $('[data-ok]', m.el).onclick = async () => { const f = $('[data-gcf]', m.el); if (!(num(f.reserve.value) > 0)) return toast('Isi cadangan klaim', 'err');
      const c = { id: uid(), number: `KLM-${d.slice(0, 4)}-${String(DB.insClaims.length + 1).padStart(5, '0')}`, policyId: p.id, lossDate: f.lossDate.value, reportDate: d, desc: f.desc.value.trim(), reserve: 0, paid: 0, status: 'open', moves: [] };
      try { const ops = giClaimOps(c, { date: d, kind: 'report', amount: f.reserve.value }); if (!await closeGuard([d])) return; await commitBatch(ops, 'Klaim ' + c.number); m.close(); toast('Klaim dicatat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
  ['[data-gi-cadj]', (x, e, { W }) => W(async () => { const c = byId('insClaims', x.dataset.giCadj), d = todayISO(), v = await promptDialog(`Cadangan klaim ${c.number} yang baru (saat ini ${money(c.reserve)}):`, { title: 'Penyesuaian cadangan', type: 'number', value: String(c.reserve) }); if (v == null || v === '') return;
    try { const ops = giClaimOps(c, { date: d, kind: 'adjust', amount: v }); if (!await closeGuard([d])) return; await commitBatch(ops, 'Klaim'); toast('Cadangan disesuaikan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-gi-cpay]', (x, e, { W }) => W(async () => { const c = byId('insClaims', x.dataset.giCpay), d = todayISO(), v = await promptDialog(`Bayar klaim ${c.number} (cadangan ${money(c.reserve)}):`, { title: 'Pembayaran klaim', type: 'number', value: String(c.reserve) }); if (v == null) return;
    try { const ops = giClaimOps(c, { date: d, kind: 'pay', amount: v, bank: firstBank() }); if (!await closeGuard([d])) return; await commitBatch(ops, 'Klaim'); toast('Klaim dibayar'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-gi-cclose]', (x, e, { W }) => W(async () => { const c = byId('insClaims', x.dataset.giCclose), d = todayISO(); if (!await confirmDialog(`Tutup klaim ${c.number}?${c.reserve ? ` Sisa cadangan ${money(c.reserve)} dibalik.` : ''}`)) return; if (!await closeGuard([d])) return;
    try { await commitBatch(giClaimOps(c, { date: d, kind: 'close' }), 'Klaim'); toast('Klaim ditutup'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-gi-cfg]', (x, e, { A }) => A(() => { const c = giCfg();
    const m = openModal({ title: 'Pengaturan asuransi umum', body: `<form data-gic class="grid g2" onsubmit="return false">${field('IBNR (% premi diperoleh 12 bulan)', `<input class="input num" type="number" step="0.01" name="ibnrPct" value="${c.ibnrPct}">`)}${field('Komisi agen bawaan (%)', `<input class="input num" type="number" step="0.01" name="commPct" value="${c.commPct}">`)}${field('Reasuransi proporsional bawaan (%)', `<input class="input num" type="number" step="0.01" name="riPct" value="${c.riPct}">`)}${field('Komisi reasuransi bawaan (%)', `<input class="input num" type="number" step="0.01" name="riCommPct" value="${c.riCommPct}">`)}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
    $('[data-ok]', m.el).onclick = async () => { const f = $('[data-gic]', m.el); try { await saveCompany({ ...DB.company, insurer: { ...(DB.company.insurer || {}), ibnrPct: num(f.ibnrPct.value), commPct: num(f.commPct.value), riPct: num(f.riPct.value), riCommPct: num(f.riCommPct.value) } }); m.close(); toast('Disimpan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
);
