'use strict';
/* =========================================================
   Batch AE — Pajak lanjutan
   1. Pajak tangguhan (PSAK 46): penyusutan fiskal per kelompok harta (PMK 72/2023) vs komersial,
      provisi yang belum dapat dibiayakan, rugi fiskal; jurnal penyesuaian & rekonsiliasi tarif efektif
   2. PBJT (pajak barang & jasa tertentu, UU HKPD 1/2022): restoran, hotel, parkir, hiburan — per daerah
   3. Transaksi pihak afiliasi (PMK 172/2023): penanda pihak berelasi, ikhtisar transaksi,
      uji ambang TP Doc, perbandingan harga internal (CUP)
   Semua hasil adalah alat bantu; verifikasi dengan konsultan pajak.
   ========================================================= */
SYS_ACCOUNTS.push(
  ['a1800', '1-1800', 'Aset Pajak Tangguhan', 'oa', 'dta'],
  ['a2900', '2-2900', 'Liabilitas Pajak Tangguhan', 'ltl', 'dtl'],
  ['a2260', '2-2260', 'Utang PBJT (Pajak Daerah)', 'ocl', 'pbjt'],
  ['a2270', '2-2270', 'Utang PPh Badan (Pasal 29)', 'ocl', 'pph29'],
  ['a9000', '9-9000', 'Beban Pajak Kini', 'oe', 'tax_cur'],
  ['a9100', '9-9100', 'Beban (Manfaat) Pajak Tangguhan', 'oe', 'tax_def'],
);
TAX_KINDS.pbjt = { label: 'PBJT (pajak daerah)', sys: 'pbjt' };
const taYearSel = (year, view, extra = '') => twYearSel(year, view, extra);

/* ---------------------------------------------------------
   1. Pajak tangguhan
   --------------------------------------------------------- */
/* [label, umur bulan, tarif saldo menurun %/thn] */
const FISC_GROUPS = {
  g1: ['Kelompok 1 (4 tahun)', 48, 50], g2: ['Kelompok 2 (8 tahun)', 96, 25], g3: ['Kelompok 3 (16 tahun)', 192, 12.5], g4: ['Kelompok 4 (20 tahun)', 240, 10],
  bperm: ['Bangunan permanen (20 tahun)', 240, 0], bnon: ['Bangunan tidak permanen (10 tahun)', 120, 0], land: ['Tanah (tidak disusutkan)', 0, 0],
};
const dtCfg = () => ({ rate: 22, lossDta: false, prov: null, ...(DB.company.defTax || {}) });
function fiscGroupOf(a) {
  if (FISC_GROUPS[a.fiscalGroup]) return a.fiscalGroup;
  const n = (a.name || '') + ' ' + (getAcct(a.assetAcct)?.name || '');
  if (/tanah/i.test(n)) return 'land';
  if (/gedung|bangunan|ruko|gudang/i.test(n)) return 'bperm';
  const L = num(a.lifeMonths);
  return L <= 48 ? 'g1' : L <= 96 ? 'g2' : L <= 192 ? 'g3' : 'g4';
}
/* Penyusutan fiskal: dimulai bulan perolehan; saldo menurun hanya untuk kelompok 1–4 */
function fiscalDep(a, year) {
  const g = fiscGroupOf(a), [, life, ddb] = FISC_GROUPS[g], cost = num(a.cost), acq = a.acquisitionDate || '';
  const out = { g, dep: 0, accum: 0, book: cost };
  if (!acq || +acq.slice(0, 4) > year || !life) return out;
  const method = a.fiscalMethod === 'ddb' && ddb ? 'ddb' : 'sl';
  let accum = 0, dep = 0, used = 0;
  for (let y = +acq.slice(0, 4); y <= year; y++) {
    const months = y === +acq.slice(0, 4) ? 13 - +acq.slice(5, 7) : 12, left = life - used;
    if (left <= 0) { dep = 0; break; }
    const m = Math.min(months, left), book = cost - accum;
    let d = method === 'ddb' ? book * ddb / 100 * m / 12 : cost / life * m;
    if (used + m >= life) d = book; // tahun terakhir: sisa nilai buku dibebankan
    d = Math.round(Math.min(d, book)); accum += d; used += m; dep = d;
  }
  return { g, method, dep, accum: round2(accum), book: round2(cost - accum) };
}
function commercialAt(a, year) {
  const to = `${year}-12`, sch = assetSchedule(a), end = sch.filter(x => x.month <= to).at(-1);
  const accum = end ? end.accum : num(a.openingAccum);
  return { dep: round2(sum(sch.filter(x => x.month.startsWith(String(year))), x => x.amount)), accum, book: round2(num(a.cost) - accum) };
}
function dtProvAccts() {
  const c = dtCfg();
  if (Array.isArray(c.prov)) return c.prov.map(getAcct).filter(Boolean);
  return DB.accounts.filter(a => ['warranty_prov', 'emp_benefit'].includes(a.sys) || /cadangan kerugian piutang|penyisihan piutang|penyisihan penurunan nilai|cadangan persediaan usang/i.test(a.name));
}
/* Posisi pajak tangguhan per 31 Desember */
function deferredTax(year) {
  const c = dtCfg(), rate = num(c.rate) / 100, to = `${year}-12-31`, bm = balancesMap(null, to);
  const assets = DB.assets.filter(a => (a.acquisitionDate || '') <= to && num(a.cost) && !(a.disposed?.date && a.disposed.date <= to)).map(a => {
    const C = commercialAt(a, year), F = fiscalDep(a, year), diff = round2(F.book - C.book);
    return { a, C, F, diff, dt: round2(diff * rate) };
  });
  const prov = dtProvAccts().map(a => {
    const isAsset = isDebitNormal(a.type), bal = bm[a.id] || 0, diff = round2(isAsset ? -bal : bal);
    return { a, bal, diff, dt: round2(diff * rate) };
  }).filter(x => Math.abs(x.diff) > 0.5);
  const F = fiscalCalc(year), lossLeft = Math.max(0, round2(num(F.loss) - Math.max(0, F.fiscal)) + Math.max(0, -F.fiscal));
  const loss = c.lossDta && lossLeft ? { diff: lossLeft, dt: round2(lossLeft * rate) } : null;
  const items = [...assets.map(x => x.dt), ...prov.map(x => x.dt), loss ? loss.dt : 0];
  const dta = round2(sum(items.filter(v => v > 0), v => v)), dtl = round2(-sum(items.filter(v => v < 0), v => v));
  const A = sysAcct('dta')?.id, L = sysAcct('dtl')?.id;
  const bookDta = round2(bm[A] || 0), bookDtl = round2(bm[L] || 0);
  return { year, rate: num(c.rate), assets, prov, loss, lossLeft, dta, dtl, net: round2(dta - dtl), bookDta, bookDtl, adjDta: round2(dta - bookDta), adjDtl: round2(dtl - bookDtl), F,
    depDiff: round2(sum(assets, x => x.C.dep - x.F.dep)) };
}
/* Rekonsiliasi tarif efektif: beban pajak teoretis vs beban pajak (kini + tangguhan) */
function taxRateRecon(year) {
  const D = deferredTax(year), P = deferredTax(year - 1), F = D.F, r = D.rate / 100;
  const pbt = F.pl, theo = Math.round(pbt * r);
  const nd = Math.round(sum(F.auto.filter(x => x.pos), x => x.pos) * r), fin = Math.round(-sum(F.auto.filter(x => x.neg), x => x.neg) * r);
  const fac = round2(F.tax - Math.floor(F.pkp * r));
  const defExp = round2(-(D.net - P.net)), total = round2(F.tax + defExp);
  const other = round2(total - theo - nd - fin - fac);
  return { pbt, theo, nd, fin, fac, other, cur: F.tax, defExp, total, eff: pbt ? total / pbt * 100 : 0, D };
}
function deferredTaxView(params, head) {
  const cy = +todayISO().slice(0, 4), year = +(params.y || cy - 1), R = taxRateRecon(year), D = R.D, w = can('write'), admin = can('admin');
  const posted = DB.journals.filter(j => j.defTaxYear === year), curPosted = DB.journals.find(j => j.curTaxYear === year);
  const sgn = v => v < 0 ? `(${twNum(-v)})` : twNum(v);
  const needAdj = Math.abs(D.adjDta) > 0.5 || Math.abs(D.adjDtl) > 0.5;
  return head + taYearSel(year, 'deftax', `<button type="button" class="btn" data-dt-cfg>${icon('gear', 16)} Pengaturan</button>${w && needAdj ? `<button type="button" class="btn primary" data-dt-post="${year}">Bukukan penyesuaian</button>` : ''}${w && !curPosted && R.cur > 0 ? `<button type="button" class="btn" data-dt-cur="${year}">Bukukan beban pajak kini</button>` : ''}`) + `</div>
    <div class="kpis row"><div class="kpi"><span>Aset pajak tangguhan</span><b>${money(D.dta)}</b></div><div class="kpi"><span>Liabilitas pajak tangguhan</span><b>${money(D.dtl)}</b></div>
      <div class="kpi ${needAdj ? 'warn' : ''}"><span>Penyesuaian yang belum dibukukan</span><b>${money(round2(D.adjDta - D.adjDtl))}</b></div><div class="kpi"><span>Tarif pajak efektif</span><b>${R.pbt ? adFmtPct(R.eff) : '—'}</b></div></div>
    ${posted.length ? `<p class="muted small">Sudah dibukukan: ${posted.map(j => `<a href="#" data-open="journal" data-id="${j.id}">${esc(j.number)}</a>`).join(', ')}${curPosted ? ` · Beban pajak kini <a href="#" data-open="journal" data-id="${curPosted.id}">${esc(curPosted.number)}</a>` : ''}</p>` : ''}
    <div class="card"><h3>Beda temporer aset tetap (${D.rate}%)</h3>` +
    dataTable([{ h: 'Aset', f: x => esc(x.a.name) }, { h: 'Kelompok fiskal', f: x => `${esc(FISC_GROUPS[x.F.g][0])}${x.F.method === 'ddb' ? ' · saldo menurun' : ''}${admin ? ` <a href="#" class="small" data-dt-grp="${x.a.id}">ubah</a>` : ''}` },
      { h: 'Nilai buku komersial', cls: 'num', f: x => twNum(x.C.book) }, { h: 'Nilai sisa fiskal', cls: 'num', f: x => twNum(x.F.book) },
      { h: `Penyusutan ${year} kom. / fiskal`, cls: 'num', f: x => `${twNum(x.C.dep)} / ${twNum(x.F.dep)}` }, { h: 'Beda temporer', cls: 'num', f: x => sgn(x.diff) }, { h: 'Pajak tangguhan', cls: 'num', f: x => `<span class="${x.dt < 0 ? 'neg' : ''}">${sgn(x.dt)}</span>` }], D.assets,
      { empty: 'Belum ada aset tetap.', foot: D.assets.length ? `<tr><td colspan="4"><b>Total</b></td><td class="num"><b>${twNum(sum(D.assets, x => x.C.dep))} / ${twNum(sum(D.assets, x => x.F.dep))}</b></td><td class="num"><b>${sgn(sum(D.assets, x => x.diff))}</b></td><td class="num"><b>${sgn(sum(D.assets, x => x.dt))}</b></td></tr>` : '' }) +
    `<p class="muted small">Selisih penyusutan komersial − fiskal ${year}: <b>${sgn(D.depDiff)}</b> (koreksi fiskal ${D.depDiff >= 0 ? 'positif' : 'negatif'}).${admin && Math.abs(D.depDiff) > 0.5 ? ` <a href="#" data-dt-fisc="${year}">Masukkan ke koreksi fiskal ${year}</a>` : ''}</p></div>
    <div class="card"><h3>Provisi &amp; cadangan yang belum dapat dibiayakan</h3>` +
    dataTable([{ h: 'Akun', f: x => esc(acctLabel(x.a)) }, { h: 'Saldo', cls: 'num', f: x => twNum(Math.abs(x.bal)) }, { h: 'Beda temporer', cls: 'num', f: x => sgn(x.diff) }, { h: 'Pajak tangguhan', cls: 'num', f: x => sgn(x.dt) }], D.prov, { empty: 'Tidak ada saldo provisi. Atur akunnya di Pengaturan.' }) +
    (D.lossLeft ? `<p class="small">Sisa rugi fiskal yang dapat dikompensasi: <b>${money(D.lossLeft)}</b> — ${D.loss ? `diakui sebagai aset pajak tangguhan ${money(D.loss.dt)}` : 'tidak diakui (aktifkan di Pengaturan bila laba fiskal masa depan kemungkinan besar tersedia)'}.</p>` : '') + `</div>
    <div class="grid g2"><div class="card"><h3>Penyesuaian per 31 Desember ${year}</h3><table class="rpt">
      ${twRow('Aset pajak tangguhan — seharusnya', D.dta)}${twRow('Saldo buku', D.bookDta)}${twRow('Penyesuaian', D.adjDta, 'sub')}
      ${twRow('Liabilitas pajak tangguhan — seharusnya', D.dtl)}${twRow('Saldo buku', D.bookDtl)}${twRow('Penyesuaian', D.adjDtl, 'sub')}
      ${twRow(D.adjDta - D.adjDtl >= 0 ? 'Manfaat pajak tangguhan' : 'Beban pajak tangguhan', Math.abs(round2(D.adjDta - D.adjDtl)), 'total')}</table></div>
    <div class="card"><h3>Rekonsiliasi tarif pajak efektif</h3><table class="rpt">
      ${twRow('Laba sebelum pajak', R.pbt, 'sub')}${twRow(`Pajak dengan tarif ${D.rate}%`, R.theo)}${twRow('Pengaruh beban yang tidak dapat dikurangkan', R.nd)}
      ${twRow('Pengaruh penghasilan final / bukan objek', R.fin)}${twRow('Fasilitas tarif (Pasal 31E / PP 55)', R.fac)}${twRow('Lain-lain (rugi fiskal, koreksi manual, perubahan)', R.other)}
      ${twRow('Beban pajak penghasilan', R.total, 'total')}${twRow('— pajak kini', R.cur, '', 1)}${twRow('— pajak tangguhan', R.defExp, '', 1)}</table>
      <p class="muted small">Tarif efektif ${R.pbt ? adFmtPct(R.eff) : '—'}. Pajak kini dari <a href="#/tax?view=fiscal&y=${year}">Koreksi fiskal</a>.</p></div></div>
    <p class="muted small">Estimasi berdasarkan kelompok harta PMK 72/2023 (penyusutan fiskal dimulai bulan perolehan; tahun terakhir membebankan sisa nilai buku). Entitas SAK EMKM tidak menerapkan pajak tangguhan. Periksa dengan auditor/konsultan pajak.</p>`;
}
function openDtCfg() {
  const c = dtCfg(), cur = new Set(dtProvAccts().map(a => a.id));
  const cand = DB.accounts.filter(a => a.active !== false && ['ocl', 'ltl', 'ar', 'oca', 'inventory'].includes(a.type));
  const m = openModal({ title: 'Pengaturan pajak tangguhan', body: `<form data-dtf onsubmit="return false"><div class="grid g2">${field('Tarif PPh badan (%)', `<input class="input num" type="number" step="any" name="rate" value="${c.rate}">`)}
    <label class="check" style="align-self:end"><input type="checkbox" name="lossDta" ${c.lossDta ? 'checked' : ''}> Akui aset pajak atas sisa rugi fiskal</label></div>
    <h4>Akun provisi/cadangan (beda temporer)</h4><div class="check-list">${cand.map(a => `<label class="check"><input type="checkbox" name="p_${a.id}" ${cur.has(a.id) ? 'checked' : ''}> ${esc(acctLabel(a))}</label>`).join('')}</div></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => {
    const f = $('[data-dtf]', m.el);
    try { await saveCompany({ ...DB.company, defTax: { rate: num(f.rate.value) || 22, lossDta: f.lossDta.checked, prov: cand.filter(a => f['p_' + a.id].checked).map(a => a.id) } }); m.close(); toast('Pengaturan disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openDtGroup(id) {
  const a = byId('assets', id), g = fiscGroupOf(a);
  const m = openModal({ title: 'Kelompok fiskal · ' + a.name, body: `<form data-dg onsubmit="return false">${field('Kelompok harta', `<select class="input" name="g">${Object.entries(FISC_GROUPS).map(([k, [l]]) => `<option value="${k}" ${k === g ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`)}
    ${field('Metode fiskal', `<select class="input" name="m"><option value="sl">Garis lurus</option><option value="ddb" ${a.fiscalMethod === 'ddb' ? 'selected' : ''}>Saldo menurun (kelompok 1–4)</option></select>`)}</form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => {
    const f = $('[data-dg]', m.el);
    try { await commitBatch([{ coll: 'assets', data: { ...a, fiscalGroup: f.g.value, fiscalMethod: f.m.value } }], 'Kelompok fiskal ' + a.name); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
async function dtPost(year) {
  const D = deferredTax(year), date = `${year}-12-31`, A = sysAcct('dta').id, L = sysAcct('dtl').id, E = sysAcct('tax_def').id;
  const lines = [];
  if (Math.abs(D.adjDta) > 0.5) lines.push({ acct: A, debit: Math.max(0, D.adjDta), credit: Math.max(0, -D.adjDta), desc: 'Penyesuaian aset pajak tangguhan' });
  if (Math.abs(D.adjDtl) > 0.5) lines.push({ acct: L, debit: Math.max(0, -D.adjDtl), credit: Math.max(0, D.adjDtl), desc: 'Penyesuaian liabilitas pajak tangguhan' });
  const net = round2(sum(lines, l => l.debit - l.credit));
  if (!lines.length) return toast('Tidak ada penyesuaian');
  lines.push({ acct: E, debit: Math.max(0, -net), credit: Math.max(0, net), desc: net > 0 ? 'Manfaat pajak tangguhan' : 'Beban pajak tangguhan' });
  if (!await closeGuard([date])) return;
  await commitBatch([{ coll: 'journals', data: { id: uid(), number: nextNumber('journal'), date, memo: `Pajak tangguhan ${year} (PSAK 46)`, defTaxYear: year, lines, created: new Date().toISOString() } }], 'Pajak tangguhan ' + year);
  toast('Jurnal pajak tangguhan dibukukan'); refresh();
}
async function dtPostCurrent(year) {
  const F = fiscalCalc(year), date = `${year}-12-31`, pre = sysAcct('pph_prepaid')?.id;
  const preBal = Math.max(0, balancesMap(null, date)[pre] || 0), useCredit = Math.min(F.pph23, preBal), rest = round2(F.tax - useCredit);
  if (!(F.tax > 0)) return toast('Tidak ada PPh terutang');
  if (!await closeGuard([date])) return;
  const lines = [{ acct: sysAcct('tax_cur').id, debit: F.tax, credit: 0, desc: 'Beban pajak kini ' + year },
    ...(useCredit ? [{ acct: pre, debit: 0, credit: useCredit, desc: 'Kredit PPh 23 dipotong pihak lain' }] : []),
    ...(rest > 0 ? [{ acct: sysAcct('pph29').id, debit: 0, credit: rest, desc: 'PPh badan terutang (sebelum PPh 22/25)' }] : [])];
  await commitBatch([{ coll: 'journals', data: { id: uid(), number: nextNumber('journal'), date, memo: `Beban pajak kini ${year}`, curTaxYear: year, lines, created: new Date().toISOString() } }], 'Beban pajak kini ' + year);
  toast('Beban pajak kini dibukukan'); refresh();
}
async function dtToFiscal(year) {
  const D = deferredTax(year), tag = '[Pajak tangguhan] ', man = { ...((DB.company.fiscalManual || {})[year] || {}) };
  const provMove = round2(sum(D.prov, x => x.diff) - sum(deferredTax(year - 1).prov, x => x.diff));
  man.items = [...(man.items || []).filter(x => !String(x.desc).startsWith(tag)), { desc: tag + 'Selisih penyusutan komersial − fiskal', amount: D.depDiff },
    ...(Math.abs(provMove) > 0.5 ? [{ desc: tag + 'Kenaikan (penurunan) provisi yang belum dapat dibiayakan', amount: provMove }] : [])].filter(x => Math.abs(num(x.amount)) > 0.5);
  await saveCompany({ ...DB.company, fiscalManual: { ...(DB.company.fiscalManual || {}), [year]: man } });
  toast('Koreksi fiskal diperbarui'); refresh();
}

/* ---------------------------------------------------------
   2. PBJT — pajak daerah atas makanan/minuman, perhotelan, parkir, hiburan
   --------------------------------------------------------- */
const PBJT_KINDS = { food: 'Makanan dan/atau minuman (restoran)', hotel: 'Jasa perhotelan', parking: 'Jasa parkir', art: 'Jasa kesenian & hiburan', power: 'Tenaga listrik' };
const pbjtCfg = () => ({ enabled: false, rate: 10, kind: 'food', dueDay: 15, pos: false, regions: [], ...(DB.company.pbjt || {}) });
const pbjtRegions = () => { const c = pbjtCfg(); return c.regions.length ? c.regions : [{ id: 'main', name: DB.company.city || 'Daerah utama', npwpd: '', locIds: [] }]; };
const pbjtRegionOf = d => { const R = pbjtRegions(); return (R.find(r => (r.locIds || []).includes(d.locationId)) || R[0]).id; };
function pbjtDocs(from, to) {
  const out = [];
  for (const [type, list, sign] of [['invoice', DB.invoices, 1], ['salesReceipt', DB.salesReceipts, 1], ['creditMemo', DB.creditMemos, -1]])
    for (const d of list) if (d.taxKind === 'pbjt' && d.date >= from && d.date <= to) { const t = salesTotals(d), r = fx(d); out.push({ type, d, region: pbjtRegionOf(d), dpp: round2(sign * t.dpp * r), tax: round2(sign * t.tax * r) }); }
  return out.sort((a, b) => a.d.date.localeCompare(b.d.date));
}
function pbjtYear(year) {
  const R = pbjtRegions(), rows = [], A = sysAcct('pbjt')?.id, done = DB.company.taxDone || {};
  for (let m = 1; m <= 12; m++) {
    const per = `${year}-${String(m).padStart(2, '0')}`, s = per + '-01', e = monthEnd(s), docs = pbjtDocs(s, e);
    for (const r of R) {
      const ds = docs.filter(x => x.region === r.id), paidJ = DB.journals.filter(j => j.pbjtPeriod === per && (j.pbjtRegion || R[0].id) === r.id);
      const paid = round2(sum(paidJ, j => sum(j.lines.filter(l => l.acct === A), l => num(l.debit) - num(l.credit))));
      const row = { per, m, region: r, n: ds.length, dpp: round2(sum(ds, x => x.dpp)), tax: round2(sum(ds, x => x.tax)), paid, journals: paidJ, due: dayOfNext(per, num(pbjtCfg().dueDay) || 15) };
      if (row.n || row.paid) rows.push(row);
    }
  }
  void done;
  return rows;
}
function pbjtView(params, head) {
  const c = pbjtCfg(), year = +(params.y || todayISO().slice(0, 4)), admin = can('admin'), w = can('write');
  if (!c.enabled) return head + `<div class="empty">PBJT (pajak daerah restoran, hotel, parkir, hiburan) belum diaktifkan. ${admin ? '<button class="btn primary" data-pbjt-cfg>Atur PBJT</button>' : 'Minta admin mengaktifkannya.'}</div>
    <p class="muted small">Sejak UU 1/2022 (HKPD), pajak restoran/hotel/parkir/hiburan menjadi Pajak Barang dan Jasa Tertentu (PBJT) dengan tarif maksimal 10% (hiburan tertentu 40–75%). Penjualan dengan PBJT tidak dikenai PPN.</p>`;
  const rows = pbjtYear(year), T = todayISO(), A = sysAcct('pbjt');
  return head + taYearSel(year, 'pbjt', `${admin ? `<button type="button" class="btn" data-pbjt-cfg>${icon('gear', 16)} Pengaturan</button>` : ''}`) + `</div>
    <div class="kpis row"><div class="kpi"><span>DPP PBJT ${year}</span><b>${money(sum(rows, r => r.dpp))}</b></div><div class="kpi"><span>PBJT terutang</span><b>${money(sum(rows, r => r.tax))}</b></div>
      <div class="kpi"><span>Disetor</span><b>${money(sum(rows, r => r.paid))}</b></div><div class="kpi ${A && acctBalance(A.id) > 0.5 ? 'warn' : ''}"><span>Saldo utang PBJT</span><b>${money(A ? acctBalance(A.id) : 0)}</b></div></div>
    <p class="muted small">${esc(PBJT_KINDS[c.kind] || '')} · tarif ${num(c.rate)}% · lapor &amp; setor paling lambat tanggal ${num(c.dueDay) || 15} bulan berikutnya${c.pos ? ' · kasir (POS) memakai PBJT' : ''}. Pilih <b>PBJT</b> di samping tarif pajak pada faktur/kuitansi untuk penjualan yang dikenai PBJT.</p>` +
    dataTable([{ h: 'Masa', f: r => periodName(r.per) }, { h: 'Daerah', f: r => `${esc(r.region.name)}${r.region.npwpd ? `<div class="muted small">NPWPD ${esc(r.region.npwpd)}</div>` : ''}` }, { h: 'Transaksi', cls: 'num', f: r => r.n },
      { h: 'DPP', cls: 'num', f: r => money(r.dpp) }, { h: 'PBJT', cls: 'num', f: r => money(r.tax) }, { h: 'Disetor', cls: 'num', f: r => money(r.paid) },
      { h: 'Status', f: r => r.paid >= r.tax - 0.5 && r.tax > 0 ? '<span class="pill st-paid">Lunas</span>' : r.due < T ? `<span class="pill st-overdue">Lewat ${fmtDate(r.due)}</span>` : `<span class="pill st-open">Tenggat ${fmtDate(r.due)}</span>` },
      { h: '', cls: 'right', f: r => `<button class="btn sm link" data-pbjt-sptpd="${r.per}:${r.region.id}">SPTPD</button>${w && r.tax - r.paid > 0.5 ? `<button class="btn sm link" data-pbjt-pay="${r.per}:${r.region.id}">Catat setoran</button>` : ''}` }],
      rows, { empty: 'Belum ada penjualan dengan PBJT tahun ini.' });
}
function openPbjtCfg() {
  const c = pbjtCfg(), locs = DB.classes.filter(x => x.kind === 'location'), R = c.regions.length ? c.regions : [{ id: 'main', name: DB.company.city || '', npwpd: '', locIds: [] }];
  const regRow = (r = { id: uid(), name: '', npwpd: '', locIds: [] }) => `<tr data-rid="${r.id}"><td><input class="input" name="rn" value="${esc(r.name)}" placeholder="mis. Kota Bandung"></td><td><input class="input" name="rp" value="${esc(r.npwpd || '')}"></td>
    <td>${locs.length ? `<select class="input" name="rl" multiple size="2">${locs.map(l => `<option value="${l.id}" ${(r.locIds || []).includes(l.id) ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select>` : '<span class="muted small">—</span>'}</td><td><button type="button" class="icon-btn" data-row-del>${icon('trash', 14)}</button></td></tr>`;
  const m = openModal({ title: 'Pengaturan PBJT', size: 'lg', body: `<form data-pf onsubmit="return false"><label class="check"><input type="checkbox" name="enabled" ${c.enabled ? 'checked' : ''}> Aktifkan PBJT</label>
    <div class="grid g3">${field('Jenis', `<select class="input" name="kind">${Object.entries(PBJT_KINDS).map(([k, l]) => `<option value="${k}" ${k === c.kind ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`)}${field('Tarif (%)', `<input class="input num" type="number" step="any" name="rate" value="${c.rate}">`)}${field('Tenggat (tanggal bulan berikutnya)', `<input class="input num" type="number" min="1" max="31" name="dueDay" value="${c.dueDay}">`)}</div>
    <label class="check"><input type="checkbox" name="pos" ${c.pos ? 'checked' : ''}> Penjualan kasir (POS) memakai PBJT, bukan PPN</label>
    <h4>Daerah (pemerintah kabupaten/kota)</h4><p class="muted small">Penjualan dikelompokkan ke daerah menurut lokasi dokumen; tanpa lokasi masuk ke daerah pertama.</p>
    <table class="table compact"><thead><tr><th>Daerah</th><th>NPWPD</th><th>Lokasi</th><th></th></tr></thead><tbody data-regs>${R.map(regRow).join('')}</tbody></table><button type="button" class="btn sm" data-reg-add>${icon('plus', 14)} Daerah</button></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-pf]', m.el);
  f.addEventListener('click', e => { if (e.target.closest('[data-reg-add]')) $('[data-regs]', f).insertAdjacentHTML('beforeend', regRow()); const d = e.target.closest('[data-row-del]'); if (d && $$('[data-regs] tr', f).length > 1) d.closest('tr').remove(); });
  $('[data-ok]', m.el).onclick = async () => {
    const regions = $$('[data-regs] tr', f).map(tr => ({ id: tr.dataset.rid, name: $('[name=rn]', tr).value.trim(), npwpd: $('[name=rp]', tr).value.trim(), locIds: $('[name=rl]', tr) ? [...$('[name=rl]', tr).selectedOptions].map(o => o.value) : [] })).filter(r => r.name);
    if (f.enabled.checked && !regions.length) return toast('Isi minimal satu daerah', 'err');
    try { await saveCompany({ ...DB.company, pbjt: { enabled: f.enabled.checked, since: c.since || (f.enabled.checked ? ym(addMonths(todayISO(), -1)) : ''), kind: f.kind.value, rate: num(f.rate.value) || 10, dueDay: num(f.dueDay.value) || 15, pos: f.pos.checked, regions } }); m.close(); toast('Pengaturan PBJT disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openPbjtPay(key) {
  const [per, rid] = key.split(':'), row = pbjtYear(+per.slice(0, 4)).find(r => r.per === per && r.region.id === rid); if (!row) return;
  const m = openModal({ title: `Setoran PBJT ${periodName(per)} · ${row.region.name}`, body: `<form data-pp onsubmit="return false"><div class="grid g2">${field('Tanggal setor', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Jumlah', `<input class="input num" type="number" step="any" name="amount" value="${round2(row.tax - row.paid)}">`)}
    ${field('Dibayar dari', acctSel('acct', firstBank(), a => a.type === 'bank'))}${field('Kode billing / no. SSPD', '<input class="input" name="ref">')}</div></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => {
    const f = $('[data-pp]', m.el), amt = num(f.amount.value); if (!(amt > 0)) return toast('Isi jumlah', 'err');
    if (!await closeGuard([f.date.value])) return;
    const j = { id: uid(), number: nextNumber('journal'), date: f.date.value, memo: `Setor PBJT ${periodName(per)} ${row.region.name}${f.ref.value ? ' · ' + f.ref.value.trim() : ''}`, pbjtPeriod: per, pbjtRegion: rid,
      lines: [{ acct: sysAcct('pbjt').id, debit: amt, credit: 0, desc: 'PBJT ' + periodName(per) }, { acct: f.acct.value, debit: 0, credit: amt, desc: 'Setor PBJT' }], created: new Date().toISOString() };
    try {
      await commitBatch([{ coll: 'journals', data: j }], 'Setor PBJT ' + per);
      if (amt >= row.tax - row.paid - 0.5) await saveCompany({ ...DB.company, taxDone: { ...(DB.company.taxDone || {}), [`pbjt:setor:${per}`]: { at: f.date.value, by: API.user?.name || '', ref: f.ref.value.trim() }, [`pbjt:lapor:${per}`]: { at: f.date.value, by: API.user?.name || '', ref: f.ref.value.trim() } } });
      m.close(); toast('Setoran PBJT dicatat'); refresh();
    } catch (e) { toast(errMsg(e), 'err'); }
  };
}
/* SPTPD: rekap harian per masa & daerah untuk dilaporkan ke Bapenda */
function openSptpd(key) {
  const [per, rid] = key.split(':'), c = pbjtCfg(), reg = pbjtRegions().find(r => r.id === rid), docs = pbjtDocs(per + '-01', monthEnd(per + '-01')).filter(x => x.region === rid);
  const days = {}; for (const x of docs) { const o = days[x.d.date] ||= { n: 0, dpp: 0, tax: 0 }; o.n++; o.dpp += x.dpp; o.tax += x.tax; }
  const rows = Object.entries(days).sort();
  const csv = () => downloadBlob(`sptpd-${per}-${rid}.csv`, new Blob([toCSV([['Tanggal', 'Jumlah transaksi', 'DPP', 'PBJT'], ...rows.map(([d, o]) => [d, o.n, round2(o.dpp), round2(o.tax)]), ['Total', docs.length, round2(sum(docs, x => x.dpp)), round2(sum(docs, x => x.tax))]])], { type: 'text/csv' }));
  const m = openModal({ title: 'SPTPD ' + periodName(per), size: 'lg', body: `<div class="print-doc"><h3>Surat Pemberitahuan Pajak Daerah — PBJT</h3><p>${esc(DB.company.legalName || DB.company.name || '')} · NPWPD ${esc(reg?.npwpd || '—')} · ${esc(reg?.name || '')}<br>${esc(PBJT_KINDS[c.kind] || '')} · Masa ${periodName(per)} · Tarif ${num(c.rate)}%</p>` +
    dataTable([{ h: 'Tanggal', f: ([d]) => fmtDate(d) }, { h: 'Transaksi', cls: 'num', f: ([, o]) => o.n }, { h: 'DPP', cls: 'num', f: ([, o]) => money(o.dpp) }, { h: 'PBJT', cls: 'num', f: ([, o]) => money(o.tax) }], rows,
      { empty: 'Tidak ada transaksi.', foot: `<tr><td><b>Total</b></td><td class="num"><b>${docs.length}</b></td><td class="num"><b>${money(sum(docs, x => x.dpp))}</b></td><td class="num"><b>${money(sum(docs, x => x.tax))}</b></td></tr>` }) +
    `<p class="muted small">Rekap ini membantu pengisian SPTPD di aplikasi pajak daerah (e-SPTPD/Bapenda). Format resmi berbeda per daerah.</p></div>`,
    footer: `<button class="btn" data-csv>${icon('download', 14)} CSV</button><button class="btn" onclick="window.print()">${icon('print', 14)} Cetak</button><button class="btn primary" data-close>Tutup</button>` });
  $('[data-csv]', m.el).onclick = csv;
}

/* ---------------------------------------------------------
   3. Transaksi pihak afiliasi (transfer pricing)
   --------------------------------------------------------- */
const TP_REL = { parent: 'Induk perusahaan', sub: 'Anak perusahaan', sister: 'Perusahaan sekelompok (sister)', holder: 'Pemegang saham ≥ 25%', director: 'Direksi/komisaris & keluarga', control: 'Penguasaan (manajemen/teknologi)', other: 'Hubungan istimewa lainnya' };
const TP_METHOD = { CUP: 'Perbandingan harga (CUP)', RPM: 'Harga penjualan kembali (RPM)', CPM: 'Biaya-plus (CPM)', PSM: 'Pembagian laba (PSM)', TNMM: 'Laba bersih transaksional (TNMM)', TT: 'Perbandingan transaksi independen', OTHER: 'Lainnya' };
const TP_CAT = { goods: 'Barang berwujud', svc: 'Jasa', intang: 'Harta tidak berwujud / royalti', fin: 'Bunga / pembiayaan' };
const tpParties = () => [...DB.customers.filter(c => c.related).map(p => ({ kind: 'customer', p })), ...DB.vendors.filter(v => v.related).map(p => ({ kind: 'vendor', p }))];
const tpCat = (it, acct) => it && ['inventory', 'bundle', 'noninventory'].includes(it.type) ? 'goods' : /royalti|lisensi|merek|paten|waralaba/i.test(acct?.name || '') ? 'intang' : /bunga|pinjaman/i.test(acct?.name || '') ? 'fin' : 'svc';
function tpTransactions(year) {
  const from = `${year}-01-01`, to = `${year}-12-31`, out = new Map();
  const get = (kind, p) => { const k = kind + ':' + p.id; if (!out.has(k)) out.set(k, { kind, p, sales: { goods: 0, svc: 0, intang: 0, fin: 0 }, purch: { goods: 0, svc: 0, intang: 0, fin: 0 }, n: 0, ar: 0, ap: 0 }); return out.get(k); };
  const inY = d => d.date >= from && d.date <= to;
  for (const [list, sign] of [[DB.invoices, 1], [DB.salesReceipts, 1], [DB.creditMemos, -1]]) for (const d of list.filter(inY)) {
    const c = getCustomer(d.customerId); if (!c?.related) continue;
    const r = get('customer', c), f = fx(d), disc = 1 - num(d.discountPct) / 100; r.n++;
    for (const l of d.lines || []) { const it = getItem(l.itemId); r.sales[tpCat(it, getAcct(l.incAcct || it?.incomeAcct))] += round2(sign * num(l.qty) * num(l.rate) * disc * f); }
  }
  for (const [list, sign, key] of [[DB.bills, 1, 'vendorId'], [DB.vendorCredits, -1, 'vendorId'], [DB.expenses, 1, 'payeeId']]) for (const d of list.filter(inY)) {
    if (key === 'payeeId' && d.payeeType !== 'vendor') continue;
    const v = getVendor(d[key]); if (!v?.related) continue;
    const r = get('vendor', v), f = fx(d); r.n++;
    for (const l of d.lines || []) { const it = getItem(l.itemId); r.purch[tpCat(it, getAcct(purchaseLineAccount(l)))] += round2(sign * lineAmount(l) * f); }
  }
  for (const { kind, p } of tpParties()) {
    const r = get(kind, p);
    if (kind === 'customer') r.ar = round2(sum(DB.invoices.filter(i => i.customerId === p.id && i.date <= to), i => invoiceBalance(i) * fx(i)));
    else r.ap = round2(sum(DB.bills.filter(b => b.vendorId === p.id && b.date <= to), b => billBalance(b) * fx(b)));
  }
  return [...out.values()].map(r => ({ ...r, goods: round2(r.sales.goods + r.purch.goods), other: round2(r.sales.svc + r.sales.intang + r.sales.fin + r.purch.svc + r.purch.intang + r.purch.fin), total: round2(sum(Object.values(r.sales), v => v) + sum(Object.values(r.purch), v => v)) }));
}
/* Uji ambang TP Doc (PMK 172/2023 Ps. 16): berdasarkan data tahun pajak sebelumnya */
function tpThresholds(year) {
  const rows = tpTransactions(year), from = `${year}-01-01`, to = `${year}-12-31`, m = balancesMap(from, to);
  const gross = round2(sum(DB.accounts.filter(a => ['income', 'oi'].includes(a.type)), a => m[a.id] || 0));
  const goods = round2(sum(rows, r => Math.abs(r.goods))), other = round2(sum(rows, r => Math.abs(r.other))), low = rows.filter(r => r.p.related?.lowTax && r.total);
  const tests = [{ k: 'gross', l: 'Peredaran bruto > Rp50 miliar', v: gross, lim: 50e9 }, { k: 'goods', l: 'Transaksi afiliasi barang berwujud > Rp20 miliar', v: goods, lim: 20e9 },
    { k: 'other', l: 'Transaksi afiliasi lainnya (jasa, bunga, royalti) > Rp5 miliar', v: other, lim: 5e9 }, { k: 'low', l: 'Ada transaksi dengan afiliasi di yurisdiksi bertarif < 22%', v: low.length, lim: 0, count: true }];
  for (const t of tests) t.hit = t.v > t.lim;
  return { year, gross, goods, other, tests, required: rows.length > 0 && tests.some(t => t.hit) };
}
/* Perbandingan harga internal (CUP): barang yang dijual ke afiliasi dan pihak independen */
function tpCup(year) {
  const from = `${year}-01-01`, to = `${year}-12-31`, agg = {};
  for (const d of [...DB.invoices, ...DB.salesReceipts].filter(x => x.date >= from && x.date <= to)) {
    const c = getCustomer(d.customerId), rel = !!c?.related, f = fx(d), disc = 1 - num(d.discountPct) / 100;
    for (const l of d.lines || []) { if (!l.itemId || !(num(l.qty) > 0)) continue; const o = agg[l.itemId] ||= { r: [0, 0], u: [0, 0] }; const b = rel ? o.r : o.u; b[0] += num(l.qty); b[1] += num(l.qty) * num(l.rate) * disc * f; }
  }
  return Object.entries(agg).filter(([, o]) => o.r[0] && o.u[0]).map(([id, o]) => { const it = getItem(id), pr = o.r[1] / o.r[0], pu = o.u[1] / o.u[0], cost = num(it?.cost);
    return { it, qr: o.r[0], qu: o.u[0], pr: Math.round(pr), pu: Math.round(pu), diff: pu ? (pr - pu) / pu * 100 : 0, gmR: pr && cost ? (pr - cost) / pr * 100 : null, gmU: pu && cost ? (pu - cost) / pu * 100 : null, adj: round2(Math.max(0, pu - pr) * o.r[0]) }; })
    .sort((a, b) => a.diff - b.diff);
}
function tpView(params, head) {
  const year = +(params.y || (+todayISO().slice(0, 4) - 1)), rows = tpTransactions(year), Th = tpThresholds(year - 1), Tn = tpThresholds(year), cup = tpCup(year), w = can('write');
  const relLabel = p => TP_REL[p.related?.rel] || 'Pihak berelasi';
  return head + taYearSel(year, 'tp', `${w ? `<button type="button" class="btn" data-tp-mark>${icon('people', 16)} Tandai pihak berelasi</button>` : ''}<button type="button" class="btn" data-tp-xlsx="${year}">${icon('download', 16)} Ikhtisar (Excel)</button>`) + `</div>
    <div class="kpis row"><div class="kpi"><span>Pihak berelasi</span><b>${tpParties().length}</b></div><div class="kpi"><span>Transaksi afiliasi ${year}</span><b>${money(sum(rows, r => Math.abs(r.total)))}</b></div>
      <div class="kpi ${Th.required ? 'warn' : ''}"><span>Wajib TP Doc ${year}</span><b>${Th.required ? 'Ya' : 'Tidak'}</b></div><div class="kpi ${cup.some(x => x.diff < -10) ? 'warn' : ''}"><span>Harga afiliasi &lt; −10% pasar</span><b>${cup.filter(x => x.diff < -10).length}</b></div></div>
    <div class="card"><h3>Ikhtisar transaksi pihak afiliasi ${year}</h3>` +
    dataTable([{ h: 'Pihak', f: r => `<b>${esc(r.p.company || r.p.name)}</b><div class="muted small">${esc(relLabel(r.p))}${r.p.related?.country ? ' · ' + esc(r.p.related.country) : ''}${r.p.related?.lowTax ? ' · <span class="neg">tarif rendah</span>' : ''}</div>` },
      { h: 'NPWP / TIN', f: r => esc(r.p.npwp || r.p.related?.tin || '—') }, { h: 'Penjualan', cls: 'num', f: r => money(sum(Object.values(r.sales), v => v)) }, { h: 'Pembelian', cls: 'num', f: r => money(sum(Object.values(r.purch), v => v)) },
      { h: 'Barang / lainnya', cls: 'num', f: r => `${money(r.goods)}<div class="muted small">${money(r.other)}</div>` }, { h: 'Saldo piutang / utang', cls: 'num', f: r => money(r.ar || r.ap) },
      { h: 'Metode TP', f: r => esc(TP_METHOD[r.p.related?.method] || '—') }], rows, { empty: 'Belum ada pihak berelasi. Klik "Tandai pihak berelasi".' }) + `</div>
    <div class="grid g2"><div class="card"><h3>Kewajiban dokumentasi ${year} <span class="muted small">(data ${year - 1})</span></h3><table class="rpt">${Th.tests.map(t => `<tr><td>${t.l}</td><td class="num">${t.count ? t.v : money(t.v)}</td><td>${t.hit ? '<span class="pill st-overdue">Ya</span>' : '<span class="pill st-paid">Tidak</span>'}</td></tr>`).join('')}</table>
      <p class="small">${Th.required ? `<b>Wajib menyelenggarakan Ikhtisar, Dokumen Induk (Master File) dan Dokumen Lokal (Local File)</b> untuk tahun pajak ${year}; tersedia paling lambat 4 bulan setelah akhir tahun pajak dan diserahkan dalam 1 bulan bila diminta.` : `Belum memenuhi ambang TP Doc untuk ${year}. Prinsip kewajaran (arm's length) tetap berlaku dan transaksi afiliasi tetap dilaporkan di lampiran SPT.`}</p></div>
    <div class="card"><h3>Indikasi ${year + 1} <span class="muted small">(data ${year})</span></h3><table class="rpt">${Tn.tests.map(t => `<tr><td>${t.l}</td><td class="num">${t.count ? t.v : money(t.v)}</td><td>${t.hit ? '<span class="pill st-overdue">Ya</span>' : '<span class="pill st-paid">Tidak</span>'}</td></tr>`).join('')}</table>
      <p class="muted small">Laporan per negara (CbCR) hanya bagi grup dengan peredaran konsolidasi ≥ Rp11 triliun.</p></div></div>
    <div class="card"><h3>Perbandingan harga internal (CUP)</h3>` +
    dataTable([{ h: 'Produk', f: x => esc(x.it?.name || '?') }, { h: 'Qty afiliasi / independen', cls: 'num', f: x => `${_nf.format(x.qr)} / ${_nf.format(x.qu)}` }, { h: 'Harga rata-rata afiliasi', cls: 'num', f: x => money(x.pr) }, { h: 'Harga rata-rata independen', cls: 'num', f: x => money(x.pu) },
      { h: 'Selisih', cls: 'num', f: x => `<span class="${x.diff < -10 ? 'neg' : ''}">${x.diff >= 0 ? '+' : ''}${adFmtPct(x.diff)}</span>` }, { h: 'Margin kotor afiliasi / independen', cls: 'num', f: x => x.gmR == null ? '—' : `${adFmtPct(x.gmR)} / ${adFmtPct(x.gmU)}` }, { h: 'Potensi koreksi', cls: 'num', f: x => x.adj ? money(x.adj) : '—' }],
      cup, { empty: 'Tidak ada produk yang dijual ke afiliasi dan pihak independen sekaligus.' }) +
    `<p class="muted small">Selisih harga bukan otomatis tidak wajar — perbedaan volume, syarat pembayaran, atau pasar dapat menjelaskannya (analisis kesebandingan). Potensi koreksi = (harga independen − harga afiliasi) × qty afiliasi.</p></div>`;
}
function openTpMark() {
  const list = [...DB.customers.filter(c => c.active !== false).map(p => ['customers', p]), ...DB.vendors.filter(v => v.active !== false).map(p => ['vendors', p])].sort((a, b) => (b[1].related ? 1 : 0) - (a[1].related ? 1 : 0) || a[1].name.localeCompare(b[1].name));
  const row = ([coll, p]) => { const r = p.related || {}; return `<tr data-k="${coll}:${p.id}"><td><label class="check"><input type="checkbox" name="on" ${p.related ? 'checked' : ''}> ${esc(p.company || p.name)}</label><div class="muted small">${coll === 'customers' ? 'Pelanggan' : 'Pemasok'}</div></td>
    <td><select class="input" name="rel">${Object.entries(TP_REL).map(([k, l]) => `<option value="${k}" ${r.rel === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></td>
    <td><input class="input" name="country" value="${esc(r.country || 'Indonesia')}" style="width:110px"></td><td><label class="check"><input type="checkbox" name="lowTax" ${r.lowTax ? 'checked' : ''}> &lt;22%</label></td>
    <td><select class="input" name="method"><option value="">—</option>${Object.entries(TP_METHOD).map(([k, l]) => `<option value="${k}" ${r.method === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></td></tr>`; };
  const m = openModal({ title: 'Pihak berelasi', size: 'lg', body: `<p class="muted small">Hubungan istimewa (UU PPh Ps. 18 ayat 4): kepemilikan ≥ 25% langsung/tidak langsung, penguasaan melalui manajemen atau teknologi, atau hubungan keluarga sedarah/semenda.</p>
    <input class="input" placeholder="Cari" data-tpq style="max-width:260px"><div class="table-wrap" style="max-height:55vh"><table class="table compact"><thead><tr><th>Pihak</th><th>Hubungan</th><th>Negara</th><th>Tarif</th><th>Metode TP</th></tr></thead><tbody>${list.map(row).join('')}</tbody></table></div>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-tpq]', m.el).oninput = e => { const q = e.target.value.toLowerCase(); for (const tr of $$('tbody tr', m.el)) tr.hidden = q && !tr.textContent.toLowerCase().includes(q); };
  $('[data-ok]', m.el).onclick = async () => {
    const ops = [];
    for (const tr of $$('tbody tr', m.el)) {
      const [coll, id] = tr.dataset.k.split(':'), p = byId(coll, id), on = $('[name=on]', tr).checked;
      const rel = on ? { rel: $('[name=rel]', tr).value, country: $('[name=country]', tr).value.trim(), lowTax: $('[name=lowTax]', tr).checked, method: $('[name=method]', tr).value } : null;
      if (JSON.stringify(p.related || null) === JSON.stringify(rel)) continue;
      const d = { ...p }; if (rel) d.related = rel; else delete d.related; ops.push({ coll, data: d });
    }
    if (!ops.length) return m.close();
    try { await commitBatch(ops, 'Penandaan pihak berelasi'); m.close(); toast(`${ops.length} pihak diperbarui`); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function tpXlsx(year) {
  const rows = tpTransactions(year), Th = tpThresholds(year - 1), cup = tpCup(year);
  const cat = (r, side) => Object.keys(TP_CAT).map(k => r[side][k]);
  downloadBlob(`transaksi-afiliasi-${year}.xlsx`, xlsxBlob([
    { name: 'Ikhtisar', bold: [0], rows: [['Pihak', 'Hubungan', 'Negara', 'NPWP/TIN', ...Object.values(TP_CAT).map(l => 'Penjualan ' + l), ...Object.values(TP_CAT).map(l => 'Pembelian ' + l), 'Saldo piutang', 'Saldo utang', 'Metode TP'],
      ...rows.map(r => [r.p.company || r.p.name, TP_REL[r.p.related?.rel] || '', r.p.related?.country || '', r.p.npwp || r.p.related?.tin || '', ...cat(r, 'sales'), ...cat(r, 'purch'), r.ar, r.ap, TP_METHOD[r.p.related?.method] || ''])] },
    { name: 'Ambang TP Doc', bold: [0], rows: [['Uji (data ' + (year - 1) + ')', 'Nilai', 'Terpenuhi'], ...Th.tests.map(t => [t.l, t.v, t.hit ? 'Ya' : 'Tidak']), [], ['Wajib TP Doc ' + year, Th.required ? 'Ya' : 'Tidak']] },
    { name: 'CUP internal', bold: [0], rows: [['Produk', 'Qty afiliasi', 'Qty independen', 'Harga afiliasi', 'Harga independen', 'Selisih %', 'Potensi koreksi'], ...cup.map(x => [x.it?.name || '', x.qr, x.qu, x.pr, x.pu, Math.round(x.diff * 10) / 10, x.adj])] },
  ]));
}

TAX_VIEWS.push(['deftax', 'Pajak tangguhan'], ['pbjt', 'PBJT'], ['tp', 'Transaksi afiliasi']);
Object.assign(TAX_VIEW_FN, { deftax: deferredTaxView, pbjt: pbjtView, tp: tpView });
CLICK_EXT.push(
  ['[data-dt-cfg]', (x, e, { A }) => A(openDtCfg)],
  ['[data-dt-grp]', (x, e, { A }) => { e.preventDefault(); return A(() => openDtGroup(x.dataset.dtGrp)); }],
  ['[data-dt-post]', (x, e, { W }) => W(() => dtPost(+x.dataset.dtPost).catch(err => toast(errMsg(err), 'err')))],
  ['[data-dt-cur]', (x, e, { W }) => W(() => dtPostCurrent(+x.dataset.dtCur).catch(err => toast(errMsg(err), 'err')))],
  ['[data-dt-fisc]', (x, e, { A }) => { e.preventDefault(); return A(() => dtToFiscal(+x.dataset.dtFisc).catch(err => toast(errMsg(err), 'err'))); }],
  ['[data-pbjt-cfg]', (x, e, { A }) => A(openPbjtCfg)],
  ['[data-pbjt-pay]', (x, e, { W }) => W(() => openPbjtPay(x.dataset.pbjtPay))],
  ['[data-pbjt-sptpd]', x => { openSptpd(x.dataset.pbjtSptpd); return true; }],
  ['[data-tp-mark]', (x, e, { W }) => W(openTpMark)],
  ['[data-tp-xlsx]', x => { tpXlsx(+x.dataset.tpXlsx); return true; }],
);
