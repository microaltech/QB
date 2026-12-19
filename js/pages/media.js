/* =========================================================
   Batch CP — Rumah produksi film & label musik
   1. Film: anggaran per judul (praproduksi, produksi, pascaproduksi, promosi & distribusi/P&A), biaya produksi
      dikapitalisasi sebagai aset film (P&A dibebankan), dana investor/co-producer dengan porsi bagi hasil,
      rilis dengan estimasi pendapatan total (ultimate), pendapatan per kanal (bioskop = porsi produser atas
      pendapatan bersih tiket, OTT, TV, lainnya), amortisasi metode perkiraan pendapatan individual
      (pendapatan periode ÷ sisa estimasi pendapatan × biaya belum diamortisasi), bagi hasil investor dari
      pendapatan bersih: lebih dulu mengembalikan modal investor, sisanya beban bagi hasil
   2. Label musik: kontrak artis dengan persentase royalti, uang muka (advance) yang di-recoup dari royalti, biaya
      rekaman/video musik dengan opsi dapat di-recoup, katalog lagu (ISRC) dengan pencipta/publisher dan porsinya,
      laporan royalti per platform streaming dari agregator (faktur), perhitungan royalti artis setelah recoupment
      dan bagi hasil pencipta/publisher dengan pemotongan PPh 23 (badan) atau PPh 21 (orang pribadi), pembayaran
   ========================================================= */
Object.assign(IND_MODS, {
  film: ['Rumah produksi film', 'Anggaran & biaya produksi per judul sebagai aset film, pendapatan bioskop/OTT/TV, amortisasi mengikuti pendapatan, bagi hasil investor/co-producer.', '#/film-production'],
  label: ['Label musik', 'Kontrak artis dengan uang muka yang di-recoup, biaya rekaman/video, laporan royalti per platform streaming, bagi hasil pencipta/publisher + PPh 23.', '#/music-label'],
});
Object.assign(IND_ACCTS, {
  film: [['1-1272', 'Aset Film (Biaya Produksi Dikapitalisasi)', 'oa', 'fp_asset'], ['2-2172', 'Dana Investor/Co-Producer Film', 'ocl', 'fp_fund'], ['2-2174', 'Utang Bagi Hasil Investor Film', 'ocl', 'fp_inv_pay'], ['4-4085', 'Pendapatan Film (Bioskop/OTT/TV)', 'income', 'fp_rev'], ['5-5061', 'Amortisasi Biaya Film', 'cogs', 'fp_amort'], ['5-5062', 'Bagi Hasil Investor Film', 'cogs', 'fp_share'], ['6-6057', 'Biaya Promosi & Distribusi Film (P&A)', 'expense', 'fp_promo']],
  label: [['1-1274', 'Uang Muka Royalti Artis (Recoupable)', 'oca', 'lb_adv'], ['2-2173', 'Utang Royalti Artis & Pencipta', 'ocl', 'lb_pay'], ['4-4086', 'Pendapatan Royalti Streaming & Lisensi Musik', 'income', 'lb_rev'], ['5-5063', 'Biaya Rekaman & Video Musik', 'cogs', 'lb_rec'], ['5-5064', 'Beban Royalti Artis & Pencipta', 'cogs', 'lb_roy']],
});
const flmA = k => sysAcct(k)?.id || '';
const flmJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });
const flmPartyBal = (k, v) => round2(sum(DB.journals.flatMap(j => j.lines.filter(l => l.acct === flmA(k) && l.partyId === v)), l => num(l.credit) - num(l.debit)));
const flmBill = (vendorId, date, acct, desc, amount, memo, extra, alloc) => ({ id: uid(), number: alloc('bill'), date, dueDate: addDays(date, 30), vendorId, refNo: '', taxRate: 0, currency: HOME_CUR, fxRate: 1, memo, created: new Date().toISOString(), ...extra, lines: [{ itemId: '', acct, desc, qty: 1, rate: round2(amount), taxable: false }] });

/* ---------- Film ---------- */
const FLM_COST = { pra: 'Praproduksi', prod: 'Produksi', pasca: 'Pascaproduksi', pa: 'Promosi & distribusi (P&A)' };
const FLM_CH = { bioskop: 'Bioskop', ott: 'OTT/streaming', tv: 'Televisi', lain: 'Lainnya' };
const FLM_DEF = { theatricalPct: 50 };
const flmCfg = () => ({ ...FLM_DEF, ...(DB.company.film || {}) });
function flmNewOps(d) {
  if (!d.title) throw new Error('Isi judul film');
  const b = Object.fromEntries(Object.keys(FLM_COST).map(k => [k, round2(num(d.budget?.[k]))])); if (!(sum(Object.values(b), x => x) > 0)) throw new Error('Isi anggaran');
  return [{ coll: 'flmFilms', data: { id: uid(), number: `FLM-${String(DB.flmFilms.length + 1).padStart(3, '0')}`, title: d.title, genre: d.genre || '', budget: b, spent: { pra: 0, prod: 0, pasca: 0, pa: 0 }, status: 'dev', releaseDate: '', ultimate: 0, earned: 0, amortized: 0, investors: [], revs: [] } }];
}
const flmCost = f => round2(f.spent.pra + f.spent.prod + f.spent.pasca);
function flmCostOps(f, { date, kind, vendorId, amount, desc = '' }, alloc = numberAllocator()) {
  if (!FLM_COST[kind]) throw new Error('Pilih jenis biaya'); if (!vendorId) throw new Error('Pilih pemasok'); const a = round2(num(amount)); if (!(a > 0)) throw new Error('Isi jumlah biaya');
  if (kind !== 'pa' && f.status !== 'dev') throw new Error('Film sudah dirilis — biaya produksi tidak dapat dikapitalisasi lagi');
  const bill = flmBill(vendorId, date, flmA(kind === 'pa' ? 'fp_promo' : 'fp_asset'), `${FLM_COST[kind]} "${f.title}"${desc ? ' — ' + desc : ''}`, a, `${f.number} ${f.title}`, { flmId: f.id, flmKind: kind }, alloc);
  return [{ coll: 'bills', data: bill }, { coll: 'flmFilms', data: { ...f, spent: { ...f.spent, [kind]: round2(f.spent[kind] + a) } } }];
}
function flmInvestOps(f, { date, vendorId, amount, pct, bank }, alloc = numberAllocator()) {
  const a = round2(num(amount)), p = num(pct); if (!vendorId || !(a > 0) || !(p > 0)) throw new Error('Isi investor, dana, dan porsi bagi hasil'); if (!bank) throw new Error('Pilih akun kas');
  const tot = sum(f.investors, i => i.pct) + p; if (tot > 100) throw new Error(`Total porsi investor ${_nf.format(tot)}% melebihi 100%`);
  const inv = { id: uid(), vendorId, date, amount: a, pct: p, recouped: 0, profit: 0 };
  return [{ coll: 'journals', data: flmJ(date, `Dana investor "${f.title}" — ${partyName('vendors', vendorId)} (porsi ${_nf.format(p)}%)`, [{ acct: bank, debit: a }, { acct: flmA('fp_fund'), credit: a, partyId: vendorId }], { flmId: f.id }, alloc) }, { coll: 'flmFilms', data: { ...f, investors: [...f.investors, inv] } }];
}
function flmReleaseOps(f, { date, ultimate }) {
  if (f.status !== 'dev') throw new Error('Film sudah dirilis'); if (!(flmCost(f) > 0)) throw new Error('Belum ada biaya produksi');
  const u = round2(num(ultimate)); if (!(u > 0)) throw new Error('Isi estimasi pendapatan total (ultimate)');
  return [{ coll: 'flmFilms', data: { ...f, status: 'released', releaseDate: date, ultimate: u, ultimateHist: [{ date, ultimate: u }] } }];
}
function flmUltimateOps(f, { date, ultimate }) {
  if (f.status !== 'released') throw new Error('Film belum dirilis'); const u = round2(num(ultimate)); if (!(u > f.earned)) throw new Error(`Estimasi harus lebih besar dari pendapatan yang sudah diakui ${money(f.earned)}`);
  return [{ coll: 'flmFilms', data: { ...f, ultimate: u, ultimateHist: [...(f.ultimateHist || []), { date, ultimate: u }] } }];
}
/* Amortisasi: (pendapatan periode ÷ sisa estimasi pendapatan) × biaya belum diamortisasi; sisa diamortisasi seluruhnya bila pendapatan melampaui estimasi */
function flmRevOps(f, { date, channel, customerId, gross, pct }, alloc = numberAllocator(), cfg = flmCfg()) {
  if (f.status !== 'released') throw new Error('Film belum dirilis'); if (!FLM_CH[channel]) throw new Error('Pilih kanal'); if (!customerId) throw new Error('Pilih pelanggan');
  const g = round2(num(gross)); if (!(g > 0)) throw new Error('Isi pendapatan');
  const sh = channel === 'bioskop' ? num(pct === '' || pct == null ? cfg.theatricalPct : pct) : 100; if (!(sh > 0) || sh > 100) throw new Error('Porsi produser 1–100%');
  const net = Math.round(g * sh / 100), unam = round2(flmCost(f) - f.amortized), rem = round2(f.ultimate - f.earned), am = net >= rem ? unam : Math.min(unam, Math.round(unam * net / rem));
  const inv = ind3Inv(customerId, date, [{ itemId: '', desc: channel === 'bioskop' ? `Bagi hasil bioskop "${f.title}" — ${_nf.format(sh)}% × pendapatan bersih tiket ${money(g)}` : `Lisensi ${FLM_CH[channel]} "${f.title}"`, qty: 1, rate: net, taxable: false, incAcct: flmA('fp_rev') }], { taxRate: 0, flmId: f.id }, alloc);
  const lines = [{ acct: flmA('fp_amort'), debit: am }, { acct: flmA('fp_asset'), credit: am }], I = f.investors.map(i => {
    const s = Math.round(net * i.pct / 100), cap = Math.min(s, round2(i.amount - i.recouped)), pr = round2(s - cap);
    lines.push({ acct: flmA('fp_fund'), debit: cap, partyId: i.vendorId }, { acct: flmA('fp_share'), debit: pr }, { acct: flmA('fp_inv_pay'), credit: s, partyId: i.vendorId });
    return { ...i, recouped: round2(i.recouped + cap), profit: round2(i.profit + pr), _s: s };
  });
  const ops = [{ coll: 'invoices', data: inv }];
  if (lines.some(l => l.debit || l.credit)) ops.push({ coll: 'journals', data: flmJ(date, `Amortisasi & bagi hasil investor "${f.title}" — ${FLM_CH[channel]} ${money(net)}`, lines, { flmId: f.id }, alloc) });
  const rev = { date, channel, customerId, gross: g, pct: sh, net, amort: am, invShare: round2(sum(I, i => i._s)), invoiceId: inv.id };
  return [...ops, { coll: 'flmFilms', data: { ...f, earned: round2(f.earned + net), amortized: round2(f.amortized + am), investors: I.map(({ _s, ...i }) => i), revs: [...f.revs, rev] } }];
}
function flmPayOps(vendorId, { date, bank }, alloc = numberAllocator()) {
  const a = flmPartyBal('fp_inv_pay', vendorId); if (!(a > 0)) throw new Error('Tidak ada bagi hasil terutang'); if (!bank) throw new Error('Pilih akun kas');
  return [{ coll: 'journals', data: flmJ(date, `Pembayaran bagi hasil film — ${partyName('vendors', vendorId)}`, [{ acct: flmA('fp_inv_pay'), debit: a, partyId: vendorId }, { acct: bank, credit: a }], {}, alloc) }];
}
function flmStats() {
  const F = DB.flmFilms;
  return { films: F.length, dev: F.filter(f => f.status === 'dev').length, released: F.filter(f => f.status === 'released').length, asset: acctBalance(flmA('fp_asset')), rev: round2(sum(F, f => f.earned)), amort: round2(sum(F, f => f.amortized)), fund: acctBalance(flmA('fp_fund')), owed: acctBalance(flmA('fp_inv_pay')) };
}

/* ---------- Label musik ---------- */
const LBR_WHT = { pph23: 'PPh 23 (badan) 15%', pph21: 'PPh 21 bukan pegawai', none: 'Tanpa potongan' };
const lbrWht = (kind, gross) => kind === 'pph23' ? Math.round(gross * 15 / 100) : kind === 'pph21' ? pasal17(Math.round(gross * 0.5)) : 0;
const lbrWhtAcct = kind => sysAcct(kind === 'pph23' ? 'pph23' : 'pph21')?.id;
function lbrArtistOps(d) {
  if (!d.vendorId) throw new Error('Pilih artis (pemasok)'); const p = num(d.pct); if (!(p > 0) || p > 100) throw new Error('Royalti artis 1–100%');
  if (DB.lbrArtists.some(a => a.vendorId === d.vendorId && a.status !== 'ended')) throw new Error(`${partyName('vendors', d.vendorId)} sudah memiliki kontrak aktif`);
  return [{ coll: 'lbrArtists', data: { id: uid(), number: `KTR-${String(DB.lbrArtists.length + 1).padStart(3, '0')}`, vendorId: d.vendorId, stage: d.stage || partyName('vendors', d.vendorId), pct: p, wht: LBR_WHT[d.wht] ? d.wht : 'pph21', start: d.date || todayISO(), status: 'active', adv: 0, advRec: 0, rec: 0, recRec: 0, earned: 0 } }];
}
function lbrAdvanceOps(a, { date, amount, bank }, alloc = numberAllocator()) {
  const g = round2(num(amount)); if (!(g > 0)) throw new Error('Isi uang muka'); if (!bank) throw new Error('Pilih akun kas');
  const w = lbrWht(a.wht, g), lines = [{ acct: flmA('lb_adv'), debit: g, partyId: a.vendorId }, { acct: bank, credit: round2(g - w) }]; if (w) lines.push({ acct: lbrWhtAcct(a.wht), credit: w });
  return [{ coll: 'journals', data: flmJ(date, `Uang muka royalti ${a.stage} (${a.number})${w ? ` — dipotong ${a.wht === 'pph23' ? 'PPh 23' : 'PPh 21'} ${money(w)}` : ''}`, lines, { lbrArtistId: a.id }, alloc) }, { coll: 'lbrArtists', data: { ...a, adv: round2(a.adv + g) } }];
}
function lbrTrackOps(d) {
  const isrc = String(d.isrc || '').trim().toUpperCase(); if (!isrc || !d.title || !d.artistId) throw new Error('Isi ISRC, judul, dan artis');
  if (DB.lbrTracks.some(t => t.isrc === isrc)) throw new Error(`ISRC ${isrc} sudah terdaftar`);
  const pp = num(d.pubPct); if (pp < 0 || pp >= 100) throw new Error('Porsi pencipta/publisher 0–99%'); if (pp > 0 && !d.pubVendorId) throw new Error('Pilih pencipta/publisher');
  return [{ coll: 'lbrTracks', data: { id: uid(), isrc, title: d.title, artistId: d.artistId, release: d.release || '', pubVendorId: d.pubVendorId || '', pubPct: pp, pubWht: LBR_WHT[d.pubWht] ? d.pubWht : 'pph23' } }];
}
function lbrRecordOps(a, { date, vendorId, amount, kind = 'rekaman', recoup = false }, alloc = numberAllocator()) {
  const g = round2(num(amount)); if (!vendorId || !(g > 0)) throw new Error('Isi studio/vendor dan biaya');
  const bill = flmBill(vendorId, date, flmA('lb_rec'), `${kind === 'video' ? 'Produksi video musik' : 'Biaya rekaman'} ${a.stage}${recoup ? ' (dapat di-recoup)' : ''}`, g, `${a.number} ${a.stage}`, { lbrArtistId: a.id }, alloc);
  return [{ coll: 'bills', data: bill }, { coll: 'lbrArtists', data: { ...a, rec: round2(a.rec + (recoup ? g : 0)) } }];
}
/* Laporan royalti agregator: royalti artis lebih dulu me-recoup uang muka (kredit aset), lalu biaya rekaman yang dapat di-recoup
   (tanpa jurnal — sudah dibebankan), sisanya utang royalti setelah PPh; porsi pencipta/publisher per lagu dipotong PPh */
function lbrStatementOps({ date, period, customerId, lines }, alloc = numberAllocator()) {
  if (!customerId) throw new Error('Pilih agregator/platform'); if (!/^\d{4}-\d{2}$/.test(period || '')) throw new Error('Isi periode laporan');
  if (DB.lbrStatements.some(s => s.customerId === customerId && s.period === period)) throw new Error(`Laporan ${partyName('customers', customerId)} ${periodName(period)} sudah dicatat`);
  const L = (lines || []).map(l => ({ trackId: l.trackId, platform: String(l.platform || '').trim(), streams: Math.round(num(l.streams)), amount: round2(num(l.amount)) })).filter(l => l.amount > 0); if (!L.length) throw new Error('Isi pendapatan minimal satu lagu');
  for (const l of L) { if (!byId('lbrTracks', l.trackId)) throw new Error('Lagu tidak dikenal'); if (!l.platform) throw new Error('Isi nama platform'); }
  const inv = ind3Inv(customerId, date, L.map(l => { const t = byId('lbrTracks', l.trackId); return { itemId: '', desc: `${l.platform} — ${t.title} (${t.isrc})${l.streams ? ` · ${_nf.format(l.streams)} stream` : ''}`, qty: 1, rate: l.amount, taxable: false, incAcct: flmA('lb_rev') }; }), { taxRate: 0, lbrPeriod: period, memo: `Laporan royalti ${periodName(period)}` }, alloc);
  const jl = [], ops = [], AR = [], PB = [], byArt = {}, byPub = {};
  for (const l of L) { const t = byId('lbrTracks', l.trackId); byArt[t.artistId] = round2((byArt[t.artistId] || 0) + l.amount); if (t.pubPct > 0) { const k = t.pubVendorId + '|' + t.pubWht; byPub[k] = round2((byPub[k] || 0) + Math.round(l.amount * t.pubPct / 100)); } }
  for (const [id, base] of Object.entries(byArt)) {
    const a = byId('lbrArtists', id), R = Math.round(base * a.pct / 100), x1 = Math.min(R, round2(a.adv - a.advRec)), x2 = Math.min(round2(R - x1), round2(a.rec - a.recRec)), p = round2(R - x1 - x2), w = lbrWht(a.wht, p);
    if (x1) jl.push({ acct: flmA('lb_roy'), debit: x1 }, { acct: flmA('lb_adv'), credit: x1, partyId: a.vendorId });
    if (p) { jl.push({ acct: flmA('lb_roy'), debit: p }, { acct: flmA('lb_pay'), credit: round2(p - w), partyId: a.vendorId }); if (w) jl.push({ acct: lbrWhtAcct(a.wht), credit: w }); }
    AR.push({ artistId: id, base, royalty: R, advRec: x1, recRec: x2, payable: p, wht: w });
    ops.push({ coll: 'lbrArtists', data: { ...a, advRec: round2(a.advRec + x1), recRec: round2(a.recRec + x2), earned: round2(a.earned + R) } });
  }
  for (const [k, g] of Object.entries(byPub)) { const [v, kind] = k.split('|'), w = lbrWht(kind, g); jl.push({ acct: flmA('lb_roy'), debit: g }, { acct: flmA('lb_pay'), credit: round2(g - w), partyId: v }); if (w) jl.push({ acct: lbrWhtAcct(kind), credit: w }); PB.push({ vendorId: v, gross: g, wht: w }); }
  const st = { id: uid(), date, period, customerId, invoiceId: inv.id, lines: L, total: round2(sum(L, l => l.amount)), streams: sum(L, l => l.streams), artists: AR, pubs: PB };
  if (jl.length) { const j = flmJ(date, `Royalti artis & pencipta ${periodName(period)} — ${partyName('customers', customerId)}`, jl, { lbrStatementId: st.id }, alloc); st.journalId = j.id; ops.push({ coll: 'journals', data: j }); }
  return [{ coll: 'invoices', data: inv }, ...ops, { coll: 'lbrStatements', data: st }];
}
function lbrPayOps(vendorId, { date, bank }, alloc = numberAllocator()) {
  const a = flmPartyBal('lb_pay', vendorId); if (!(a > 0)) throw new Error('Tidak ada royalti terutang'); if (!bank) throw new Error('Pilih akun kas');
  return [{ coll: 'journals', data: flmJ(date, `Pembayaran royalti — ${partyName('vendors', vendorId)}`, [{ acct: flmA('lb_pay'), debit: a, partyId: vendorId }, { acct: bank, credit: a }], {}, alloc) }];
}
function lbrPlatforms(period) {
  const m = {}; for (const s of DB.lbrStatements.filter(x => !period || x.period === period)) for (const l of s.lines) { const r = m[l.platform] ||= { platform: l.platform, streams: 0, amount: 0 }; r.streams += l.streams; r.amount = round2(r.amount + l.amount); }
  return Object.values(m).map(r => ({ ...r, perK: r.streams ? round2(r.amount / r.streams * 1000) : 0 })).sort((a, b) => b.amount - a.amount);
}
function lbrStats() {
  const A = DB.lbrArtists;
  return { artists: A.filter(a => a.status === 'active').length, tracks: DB.lbrTracks.length, rev: round2(sum(DB.lbrStatements, s => s.total)), streams: sum(DB.lbrStatements, s => s.streams), unrecAdv: acctBalance(flmA('lb_adv')), unrecRec: round2(sum(A, a => a.rec - a.recRec)), owed: acctBalance(flmA('lb_pay')) };
}

/* ---------- Halaman ---------- */
function pageFilmProduction() {
  const head = pageHead('Rumah Produksi Film', '', 'Anggaran dan biaya produksi per judul sebagai aset film, dana investor/co-producer, pendapatan bioskop/OTT/TV, amortisasi mengikuti pendapatan, dan bagi hasil investor.') + indTabs('#/film-production');
  if (!indOn('film')) return head + indGate('film');
  const w = can('write'), c = flmCfg(), K = flmStats(), F = DB.flmFilms.slice().sort((a, b) => b.number.localeCompare(a.number)), owed = [...new Set(DB.flmFilms.flatMap(f => f.investors.map(i => i.vendorId)))].filter(v => flmPartyBal('fp_inv_pay', v) > 0);
  return head + `<div class="filters">${w ? `<button class="btn primary" data-flm-new>${icon('plus', 16)} Judul baru</button>${owed.length ? '<button class="btn" data-flm-pay>Bayar bagi hasil investor</button>' : ''}` : ''}${can('admin') ? `<button class="btn" data-flm-cfg>${icon('gear', 16)} Pengaturan</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Judul</span><b>${K.films}</b><small>${K.dev} dalam produksi · ${K.released} dirilis</small></div><div class="kpi"><span>Aset film</span><b>${money(K.asset)}</b><small>diamortisasi ${money(K.amort)}</small></div><div class="kpi"><span>Pendapatan film</span><b>${money(K.rev)}</b></div><div class="kpi"><span>Dana investor</span><b>${money(K.fund)}</b><small>bagi hasil terutang ${money(K.owed)}</small></div></div>` +
    dataTable([{ h: 'Judul', f: f => `<b>${esc(f.number)}</b> ${esc(f.title)}<div class="muted small">${f.status === 'dev' ? 'Dalam produksi' : 'Rilis ' + fmtDate(f.releaseDate)}${f.investors.length ? ` · ${f.investors.length} investor (${_nf.format(sum(f.investors, i => i.pct))}%)` : ''}</div>` },
      { h: 'Anggaran vs realisasi', f: f => Object.entries(FLM_COST).filter(([k]) => f.budget[k] || f.spent[k]).map(([k, l]) => `<div class="small">${l}: ${money(f.spent[k])} / ${money(f.budget[k])}${f.spent[k] > f.budget[k] ? ' <span class="neg">lewat ' + money(f.spent[k] - f.budget[k]) + '</span>' : ''}</div>`).join('') },
      { h: 'Biaya dikapitalisasi', cls: 'num', f: f => `${money(flmCost(f))}<div class="muted small">sisa ${money(flmCost(f) - f.amortized)}</div>` },
      { h: 'Pendapatan', cls: 'num', f: f => f.status === 'dev' ? '—' : `${money(f.earned)}<div class="muted small">${_nf.format(f.ultimate ? round2(f.earned / f.ultimate * 100) : 0)}% dari estimasi ${money(f.ultimate)}</div>` },
      { h: '', cls: 'right', f: f => !w ? '' : `<button class="btn sm" data-flm-cost="${f.id}">Biaya</button><button class="btn sm" data-flm-inv="${f.id}">Investor</button>${f.status === 'dev' ? `<button class="btn sm primary" data-flm-rel="${f.id}">Rilis</button>` : `<button class="btn sm primary" data-flm-rev="${f.id}">Pendapatan</button><button class="btn sm" data-flm-ult="${f.id}">Estimasi</button>`}` }], F, { empty: 'Belum ada judul film.' }) +
    (F.some(f => f.investors.length) ? '<h3>Investor & co-producer</h3>' + dataTable([{ h: 'Film', f: x => esc(x.f.title) }, { h: 'Investor', f: x => esc(partyName('vendors', x.i.vendorId)) }, { h: 'Dana', cls: 'num', f: x => money(x.i.amount) }, { h: 'Porsi', cls: 'num', f: x => _nf.format(x.i.pct) + '%' }, { h: 'Modal kembali', cls: 'num', f: x => money(x.i.recouped) }, { h: 'Bagi hasil laba', cls: 'num', f: x => money(x.i.profit) }], F.flatMap(f => f.investors.map(i => ({ f, i })))) : '') +
    `<p class="muted small">Biaya praproduksi, produksi, dan pascaproduksi dikapitalisasi sebagai aset film sampai rilis; biaya promosi & distribusi (P&A) dibebankan. Amortisasi setiap pendapatan = pendapatan bersih ÷ sisa estimasi pendapatan total × biaya belum diamortisasi. Pendapatan bioskop dicatat sebesar porsi produser (bawaan ${_nf.format(c.theatricalPct)}%) atas pendapatan bersih tiket setelah pajak hiburan. Bagi hasil investor dihitung dari pendapatan bersih: lebih dulu mengembalikan dana investor, sisanya beban bagi hasil.</p>`;
}
function pageMusicLabel() {
  const head = pageHead('Label Musik', '', 'Kontrak artis dengan uang muka yang di-recoup, biaya rekaman/video, katalog lagu, laporan royalti per platform streaming, dan bagi hasil pencipta/publisher dengan PPh.') + indTabs('#/music-label');
  if (!indOn('label')) return head + indGate('label');
  const w = can('write'), K = lbrStats(), A = DB.lbrArtists.slice().sort((a, b) => a.number.localeCompare(b.number)), last = DB.lbrStatements.map(s => s.period).sort().pop(), P = lbrPlatforms(last), owed = [...new Set(DB.journals.flatMap(j => j.lines.filter(l => l.acct === flmA('lb_pay') && l.partyId).map(l => l.partyId)))].filter(v => flmPartyBal('lb_pay', v) > 0);
  return head + `<div class="filters">${w ? `<button class="btn primary" data-lbr-st>${icon('plus', 16)} Laporan royalti</button><button class="btn" data-lbr-art>Kontrak artis</button>${A.length ? '<button class="btn" data-lbr-trk>Lagu</button><button class="btn" data-lbr-adv>Uang muka</button><button class="btn" data-lbr-rec>Biaya rekaman/video</button>' : ''}${owed.length ? '<button class="btn" data-lbr-pay>Bayar royalti</button>' : ''}` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Artis aktif</span><b>${K.artists}</b><small>${K.tracks} lagu</small></div><div class="kpi"><span>Pendapatan royalti</span><b>${money(K.rev)}</b><small>${_nf.format(K.streams)} stream</small></div><div class="kpi"><span>Belum di-recoup</span><b>${money(K.unrecAdv)}</b><small>uang muka · rekaman ${money(K.unrecRec)}</small></div><div class="kpi"><span>Royalti terutang</span><b>${money(K.owed)}</b></div></div>` +
    dataTable([{ h: 'Kontrak', f: a => `<b>${esc(a.number)}</b> ${esc(a.stage)}<div class="muted small">royalti ${_nf.format(a.pct)}% · ${LBR_WHT[a.wht]}</div>` }, { h: 'Lagu', cls: 'num', f: a => DB.lbrTracks.filter(t => t.artistId === a.id).length },
      { h: 'Uang muka', cls: 'num', f: a => a.adv ? `${money(a.adv)}<div class="muted small">sisa ${money(a.adv - a.advRec)}</div>` : '—' }, { h: 'Rekaman recoupable', cls: 'num', f: a => a.rec ? `${money(a.rec)}<div class="muted small">sisa ${money(a.rec - a.recRec)}</div>` : '—' },
      { h: 'Royalti diperoleh', cls: 'num', f: a => money(a.earned) }, { h: 'Status', f: a => a.adv - a.advRec + a.rec - a.recRec > 0.5 ? '<span class="pill st-draft">Belum recoup</span>' : '<span class="pill st-paid">Recouped</span>' }], A, { empty: 'Belum ada kontrak artis.' }) +
    (P.length ? `<h3>Royalti per platform — ${periodName(last)}</h3>` + dataTable([{ h: 'Platform', f: r => esc(r.platform) }, { h: 'Stream', cls: 'num', f: r => _nf.format(r.streams) }, { h: 'Pendapatan', cls: 'num', f: r => money(r.amount) }, { h: 'Per 1.000 stream', cls: 'num', f: r => r.perK ? money(r.perK) : '—' }], P) : '') +
    (DB.lbrTracks.length ? '<h3>Katalog</h3>' + dataTable([{ h: 'ISRC', f: t => esc(t.isrc) }, { h: 'Judul', f: t => esc(t.title) }, { h: 'Artis', f: t => esc(byId('lbrArtists', t.artistId)?.stage || '') }, { h: 'Pencipta/publisher', f: t => t.pubPct ? `${esc(partyName('vendors', t.pubVendorId))} ${_nf.format(t.pubPct)}%` : '—' }, { h: 'Pendapatan', cls: 'num', f: t => money(sum(DB.lbrStatements.flatMap(s => s.lines.filter(l => l.trackId === t.id)), l => l.amount)) }], DB.lbrTracks) : '') +
    `<p class="muted small">Royalti artis = pendapatan bersih lagu × persentase kontrak. Royalti lebih dulu me-recoup uang muka, lalu biaya rekaman/video yang dapat di-recoup; hanya sisanya yang terutang ke artis. Porsi pencipta/publisher dihitung dari pendapatan bersih per lagu. PPh 23 15% untuk badan; PPh 21 bukan pegawai (tarif Pasal 17 atas 50% bruto) untuk orang pribadi; PPh atas uang muka dipotong saat uang muka dibayar.</p>`;
}

const flmBanks = () => DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
const flmModal = (title, body, run) => { const m = openModal({ title, body: `<form data-cqf class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-cqf]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const flmDate = (n = 'date', l = 'Tanggal', v = todayISO()) => field(l, `<input class="input" type="date" name="${n}" value="${v}">`);
const flmBank = () => field('Akun kas / bank', `<select class="input" name="bank">${options(flmBanks(), flmBanks()[0]?.id, { label: acctLabel })}</select>`);
const flmNum = (label, name, val = '', step = 'any') => field(label, `<input class="input num" type="number" step="${step}" name="${name}" value="${val}">`);
const flmVend = (name, label, blank = 'Pilih') => field(label, `<select class="input" name="${name}">${options(DB.vendors.filter(v => v.active !== false), '', { blank })}</select>`);
const flmCust = (label = 'Pelanggan *') => field(label, `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih' })}</select>`);
const flmOwed = (k, title, pay, label) => { const V = [...new Set(DB.journals.flatMap(j => j.lines.filter(l => l.acct === flmA(k) && l.partyId).map(l => l.partyId)))].filter(v => flmPartyBal(k, v) > 0);
  flmModal(title, `${flmDate()}${field('Penerima', `<select class="input" name="vendorId">${V.map(v => `<option value="${v}">${esc(partyName('vendors', v))} — ${money(flmPartyBal(k, v))}</option>`).join('')}</select>`, 'span2')}${flmBank()}`, f => [pay(f.vendorId.value, { date: f.date.value, bank: f.bank.value }), label, 'Pembayaran dicatat', f.date.value]); };
CLICK_EXT.push(
  ['[data-flm-new]', (x, e, { W }) => W(() => flmModal('Judul film baru', `${field('Judul *', '<input class="input" name="title">', 'span2')}${field('Genre', '<input class="input" name="genre">')}${Object.entries(FLM_COST).map(([k, l]) => flmNum(`Anggaran ${l.toLowerCase()}`, 'b_' + k)).join('')}`,
    f => [flmNewOps({ title: f.title.value.trim(), genre: f.genre.value.trim(), budget: Object.fromEntries(Object.keys(FLM_COST).map(k => [k, f['b_' + k].value])) }), 'Film', 'Judul film dibuat']))],
  ['[data-flm-cost]', (x, e, { W }) => W(() => { const fl = byId('flmFilms', x.dataset.flmCost); flmModal(`Biaya — ${fl.title}`, `${flmDate()}${field('Jenis *', `<select class="input" name="kind">${Object.entries(FLM_COST).filter(([k]) => fl.status === 'dev' || k === 'pa').map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${flmVend('vendorId', 'Pemasok *')}${flmNum('Jumlah *', 'amount')}${field('Keterangan', '<input class="input" name="desc">', 'span2')}`,
    f => [flmCostOps(fl, { date: f.date.value, kind: f.kind.value, vendorId: f.vendorId.value, amount: f.amount.value, desc: f.desc.value.trim() }), 'Biaya film', 'Tagihan biaya film dicatat', f.date.value]); })],
  ['[data-flm-inv]', (x, e, { W }) => W(() => { const fl = byId('flmFilms', x.dataset.flmInv); flmModal(`Investor — ${fl.title}`, `${flmDate()}${flmVend('vendorId', 'Investor/co-producer *')}${flmNum('Dana *', 'amount')}${flmNum('Porsi bagi hasil (%) *', 'pct')}${flmBank()}`,
    f => [flmInvestOps(fl, { date: f.date.value, vendorId: f.vendorId.value, amount: f.amount.value, pct: f.pct.value, bank: f.bank.value }), 'Investor film', 'Dana investor dicatat', f.date.value]); })],
  ['[data-flm-rel]', (x, e, { W }) => W(() => { const fl = byId('flmFilms', x.dataset.flmRel); flmModal(`Rilis — ${fl.title}`, `${flmDate()}${flmNum('Estimasi pendapatan total (ultimate) *', 'ult')}<p class="small span3">Biaya dikapitalisasi ${money(flmCost(fl))}.</p>`,
    f => [flmReleaseOps(fl, { date: f.date.value, ultimate: f.ult.value }), 'Rilis film', 'Film dirilis']); })],
  ['[data-flm-ult]', (x, e, { W }) => W(() => { const fl = byId('flmFilms', x.dataset.flmUlt); flmModal(`Revisi estimasi — ${fl.title}`, `${flmDate()}${flmNum('Estimasi pendapatan total baru *', 'ult', fl.ultimate)}<p class="small span3">Sudah diakui ${money(fl.earned)}.</p>`,
    f => [flmUltimateOps(fl, { date: f.date.value, ultimate: f.ult.value }), 'Estimasi film', 'Estimasi diperbarui']); })],
  ['[data-flm-rev]', (x, e, { W }) => W(() => { const fl = byId('flmFilms', x.dataset.flmRev); flmModal(`Pendapatan — ${fl.title}`, `${flmDate()}${field('Kanal *', `<select class="input" name="channel">${Object.entries(FLM_CH).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${flmCust('Bioskop/platform/stasiun *')}${flmNum('Pendapatan bersih tiket / nilai lisensi *', 'gross')}${flmNum('Porsi produser bioskop (%)', 'pct', flmCfg().theatricalPct)}`,
    f => [flmRevOps(fl, { date: f.date.value, channel: f.channel.value, customerId: f.customerId.value, gross: f.gross.value, pct: f.pct.value }), 'Pendapatan film', 'Faktur pendapatan film dibuat', f.date.value]); })],
  ['[data-flm-pay]', (x, e, { W }) => W(() => flmOwed('fp_inv_pay', 'Bayar bagi hasil investor', flmPayOps, 'Bagi hasil film'))],
  ['[data-flm-cfg]', (x, e, { A }) => A(() => flmModal('Pengaturan film', flmNum('Porsi produser bioskop bawaan (%)', 'pct', flmCfg().theatricalPct), f => { saveCompany({ ...DB.company, film: { theatricalPct: num(f.pct.value) } }).then(refresh); return [[], '', 'Disimpan']; }))],
  ['[data-lbr-art]', (x, e, { W }) => W(() => flmModal('Kontrak artis', `${flmDate()}${flmVend('vendorId', 'Artis *')}${field('Nama panggung', '<input class="input" name="stage">')}${flmNum('Royalti artis (%) *', 'pct', 20)}${field('Pemotongan', `<select class="input" name="wht">${Object.entries(LBR_WHT).map(([k, l]) => `<option value="${k}" ${k === 'pph21' ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}`,
    f => [lbrArtistOps({ date: f.date.value, vendorId: f.vendorId.value, stage: f.stage.value.trim(), pct: f.pct.value, wht: f.wht.value }), 'Kontrak artis', 'Kontrak artis dibuat']))],
  ['[data-lbr-trk]', (x, e, { W }) => W(() => flmModal('Lagu', `${field('ISRC *', '<input class="input" name="isrc">')}${field('Judul *', '<input class="input" name="title">', 'span2')}${field('Artis *', `<select class="input" name="artistId">${DB.lbrArtists.filter(a => a.status === 'active').map(a => `<option value="${a.id}">${esc(a.stage)}</option>`).join('')}</select>`)}${flmVend('pubVendorId', 'Pencipta/publisher', '— tidak ada —')}${flmNum('Porsi pencipta (%)', 'pubPct', 0)}${field('Pemotongan pencipta', `<select class="input" name="pubWht">${Object.entries(LBR_WHT).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}`,
    f => [lbrTrackOps({ isrc: f.isrc.value, title: f.title.value.trim(), artistId: f.artistId.value, pubVendorId: f.pubVendorId.value, pubPct: f.pubPct.value, pubWht: f.pubWht.value }), 'Lagu', 'Lagu ditambahkan']))],
  ['[data-lbr-adv]', (x, e, { W }) => W(() => flmModal('Uang muka royalti', `${flmDate()}${field('Artis *', `<select class="input" name="artistId">${DB.lbrArtists.filter(a => a.status === 'active').map(a => `<option value="${a.id}">${esc(a.stage)}</option>`).join('')}</select>`)}${flmNum('Jumlah bruto *', 'amount')}${flmBank()}`,
    f => [lbrAdvanceOps(byId('lbrArtists', f.artistId.value), { date: f.date.value, amount: f.amount.value, bank: f.bank.value }), 'Uang muka artis', 'Uang muka dibayar', f.date.value]))],
  ['[data-lbr-rec]', (x, e, { W }) => W(() => flmModal('Biaya rekaman/video', `${flmDate()}${field('Artis *', `<select class="input" name="artistId">${DB.lbrArtists.filter(a => a.status === 'active').map(a => `<option value="${a.id}">${esc(a.stage)}</option>`).join('')}</select>`)}${field('Jenis', '<select class="input" name="kind"><option value="rekaman">Rekaman</option><option value="video">Video musik</option></select>')}${flmVend('vendorId', 'Studio/vendor *')}${flmNum('Biaya *', 'amount')}${field('Dapat di-recoup', '<select class="input" name="recoup"><option value="1">Ya</option><option value="">Tidak</option></select>')}`,
    f => [lbrRecordOps(byId('lbrArtists', f.artistId.value), { date: f.date.value, vendorId: f.vendorId.value, amount: f.amount.value, kind: f.kind.value, recoup: !!f.recoup.value }), 'Biaya rekaman', 'Tagihan biaya dicatat', f.date.value]))],
  ['[data-lbr-st]', (x, e, { W }) => W(() => { if (!DB.lbrTracks.length) return toast('Tambahkan lagu terlebih dahulu', 'err'); const T = DB.lbrTracks, plat = ['Spotify', 'YouTube Music', 'Apple Music'];
    flmModal('Laporan royalti agregator', `${flmDate()}${field('Periode', `<input class="input" type="month" name="period" value="${addMonths(todayISO(), -1).slice(0, 7)}">`)}${flmCust('Agregator/platform *')}${T.flatMap(t => plat.map((p, i) => `${field(i ? '' : `${esc(t.title)}`, `<input class="input" name="p_${t.id}_${i}" value="${p}">`)}${flmNum('Stream', `s_${t.id}_${i}`)}${flmNum('Pendapatan', `a_${t.id}_${i}`)}`)).join('')}`,
      f => [lbrStatementOps({ date: f.date.value, period: f.period.value, customerId: f.customerId.value, lines: T.flatMap(t => plat.map((p, i) => ({ trackId: t.id, platform: f[`p_${t.id}_${i}`].value, streams: f[`s_${t.id}_${i}`].value, amount: f[`a_${t.id}_${i}`].value }))) }), 'Royalti musik', 'Laporan royalti dicatat', f.date.value]); })],
  ['[data-lbr-pay]', (x, e, { W }) => W(() => flmOwed('lb_pay', 'Bayar royalti', lbrPayOps, 'Royalti musik'))],
);
