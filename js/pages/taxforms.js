'use strict';
/* =========================================================
   Batch W: draf SPT Masa PPN & SPT Tahunan Badan (1771), e-Meterai,
   laporan SAK EMKM & ISAK 35 (entitas nonlaba), zakat perusahaan
   ========================================================= */
SYS_ACCOUNTS.push(
  ['a6950', '6-6950', 'Beban Zakat', 'expense', 'zakat_exp'],
  ['a6960', '6-6960', 'Beban Bea Meterai', 'expense', 'meterai_exp'],
);
TAX_VIEWS.push(['ppnmasa', 'SPT Masa PPN'], ['spt1771', 'Draf SPT 1771'], ['meterai', 'e-Meterai']);
const twYearSel = (year, view, extra = '') => `<div class="filters" data-filters><select class="input" name="y">${[2, 1, 0].map(i => +todayISO().slice(0, 4) - i).map(y => `<option ${y === year ? 'selected' : ''}>${y}</option>`).join('')}</select>${extra}<input type="hidden" name="view" value="${view}"><div class="grow"></div>`;
const twNum = v => money(v, false);

/* ---------------------------------------------------------
   SPT Masa PPN (Formulir 1111): induk + lampiran A2 / B2
   --------------------------------------------------------- */
function ppnMasaYear(year) {
  const rows = ppnByMonth(year), comp = DB.company.ppnComp || {};
  let carry = num(comp[year]);
  return rows.map((r, i) => {
    const m = i + 1, s = r.s, e = r.e;
    const sales = [...DB.invoices.map(d => ['invoice', d]), ...DB.salesReceipts.map(d => ['salesReceipt', d])].filter(([, d]) => d.date >= s && d.date <= e);
    let dppTaxed = 0, dppFree = 0;
    for (const [, d] of sales) { const t = salesTotals(d), v = round2(t.dpp * fx(d)); if (ppnTax(d)) dppTaxed += v; else dppFree += v; }
    const retur = sum(DB.creditMemos.filter(d => d.date >= s && d.date <= e), d => { const t = salesTotals(d); return ppnTax(d) ? t.dpp * fx(d) : 0; });
    const out = round2(r.out), inp = round2(r.inp), compIn = carry;
    const wapu = round2(r.wapu || 0), net = round2(out - wapu - inp - compIn);
    const res = { m, label: r.label, s, e, dppTaxed: round2(dppTaxed - retur), dppFree: round2(dppFree), out, wapu, inp, compIn, net, pay: Math.max(0, net), lb: Math.max(0, -net), paid: r.paid,
      due: monthEnd(addMonthsKeep(s, 1)), restitusi: !!(comp.restitusi || {})[`${year}-${String(m).padStart(2, '0')}`] };
    carry = res.lb && !res.restitusi ? res.lb : 0;
    return res;
  });
}
function ppnMasaLamp(s, e) {
  const a2 = fakturPajakRows(s, e).map(r => ({ npwp: r.c.npwp || '', name: r.c.company || r.c.name || '', fp: r.i.fpNumber || '', date: r.i.date, num: r.i.number, dpp: r.dpp, ppn: r.ppn, id: r.i.id, type: 'invoice' }));
  const extra = (list, type, sign) => list.filter(d => d.date >= s && d.date <= e && ppnTax(d) > 0).map(d => { const t = salesTotals(d), c = getCustomer(d.customerId) || {};
    return { npwp: c.npwp || '', name: c.company || c.name || 'Konsumen akhir', fp: d.fpNumber || '', date: d.date, num: d.number || '', dpp: round2(sign * t.dpp * fx(d)), ppn: round2(sign * t.tax * fx(d)), id: d.id, type }; });
  a2.push(...extra(DB.salesReceipts, 'salesReceipt', 1), ...extra(DB.creditMemos, 'creditMemo', -1));
  a2.sort((a, b) => a.date.localeCompare(b.date));
  const b2 = [...DB.bills.map(d => ['bill', d]), ...DB.expenses.map(d => ['expense', d])].filter(([, d]) => d.date >= s && d.date <= e && purchaseTotals(d).tax > 0).map(([type, d]) => {
    const t = purchaseTotals(d), v = getVendor(d.vendorId || d.payeeId) || {}, f = fx(d);
    return { npwp: v.npwp || d.fpIn?.npwp || '', name: v.company || v.name || d.payee || '', fp: d.fpIn?.number || d.fpNumber || '', date: d.fpIn?.date || d.date, num: d.number || '', dpp: round2((t.subtotal) * f), ppn: round2(t.tax * f), id: d.id, type };
  }).sort((a, b) => a.date.localeCompare(b.date));
  return { a2, b2 };
}
function ppnMasaView(params, head) {
  const year = +(params.y || todayISO().slice(0, 4)), rows = ppnMasaYear(year);
  const mm = +(params.m || (year === +todayISO().slice(0, 4) ? Math.max(1, +todayISO().slice(5, 7) - 1) : 12)), r = rows[mm - 1], L = ppnMasaLamp(r.s, r.e), admin = can('admin');
  const noFp = L.a2.filter(x => !x.fp && x.type === 'invoice').length, noFpIn = L.b2.filter(x => !x.fp).length, noNpwp = L.b2.filter(x => !x.npwp).length;
  afterRender(root => {
    const f = $('[data-ppnc]', root); if (f) f.onsubmit = async e => { e.preventDefault(); try { await saveCompany({ ...DB.company, ppnComp: { ...(DB.company.ppnComp || {}), [year]: num(f.open.value) } }); toast('Kompensasi awal disimpan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } };
  });
  const line = (no, l, v, cls = '') => `<tr class="${cls}"><td style="width:40px">${no}</td><td>${l}</td><td class="num">${twNum(v)}</td></tr>`;
  return head + twYearSel(year, 'ppnmasa', `<select class="input" name="m">${MONTHS_LONG.map((n, i) => `<option value="${i + 1}" ${i + 1 === mm ? 'selected' : ''}>${n}</option>`).join('')}</select>`) +
    `<button class="btn" data-ppnm-csv="${year}-${mm}">${icon('download', 16)} Lampiran CSV</button><button class="btn" onclick="window.print()">${icon('print', 16)} Cetak</button></div>
    <div class="alert info small no-print">Draf ini membantu mengisi SPT Masa PPN di Coretax. Nilai berasal dari pembukuan; Coretax mengambil data faktur dari e-Faktur yang sudah diunggah, jadi cocokkan dulu jumlahnya sebelum melapor. Batas setor & lapor: <b>${fmtDate(r.due)}</b>.</div>
    ${noFp || noFpIn || noNpwp ? `<div class="alert warn small">${noFp ? `${noFp} faktur keluaran belum ber-NSFP. ` : ''}${noFpIn ? `${noFpIn} pembelian ber-PPN belum dicocokkan dengan faktur masukan (menu <a href="#/tax?view=fpin">Faktur masukan</a>) — PPN-nya mungkin tidak dapat dikreditkan. ` : ''}${noNpwp ? `${noNpwp} pemasok belum ada NPWP.` : ''}</div>` : ''}
    <div class="grid g2"><div class="card print-doc"><h3>Induk SPT Masa PPN — ${esc(r.label)}</h3><p class="muted small">${esc(DB.company.legalName || DB.company.name || '')} · NPWP ${esc(DB.company.npwp || '—')}</p><table class="rpt">
      <tr class="k-section"><td colspan="3">I. Penyerahan barang dan jasa</td></tr>
      ${line('A.', 'Penyerahan yang PPN-nya harus dipungut sendiri (DPP)', r.dppTaxed)}${line('B.', 'Penyerahan tidak terutang / dibebaskan / tidak dipungut (DPP)', r.dppFree)}
      ${line('', '<b>Pajak Keluaran</b>', r.out, 'k-sub')}
      <tr class="k-section"><td colspan="3">II. Penghitungan PPN kurang bayar / lebih bayar</td></tr>
      ${line('A.', 'Pajak Keluaran yang harus dipungut', r.out)}${r.wapu ? line('', '− PPN yang dipungut oleh pemungut PPN (kode 02/03)', r.wapu) : ''}${line('B.', 'Pajak Masukan yang dapat diperhitungkan', r.inp)}${line('C.', 'Kompensasi kelebihan PPN masa sebelumnya', r.compIn)}
      ${line('D.', r.net >= 0 ? '<b>PPN kurang bayar</b>' : '<b>PPN lebih bayar</b>', Math.abs(r.net), 'k-grand')}
      ${r.lb ? `<tr><td></td><td colspan="2" class="muted small">Lebih bayar ${r.restitusi ? 'diminta restitusi' : 'dikompensasikan ke masa berikutnya'}.</td></tr>` : ''}
      ${line('', 'Sudah disetor / dikompensasi di buku', r.paid)}
    </table></div>
    <div class="card"><h3>Ringkasan ${year}</h3>${dataTable([{ h: 'Masa', f: x => `<a href="#/tax?view=ppnmasa&y=${year}&m=${x.m}">${esc(MONTHS_LONG[x.m - 1])}</a>` }, { h: 'Keluaran', cls: 'num', f: x => twNum(x.out) }, { h: 'Masukan', cls: 'num', f: x => twNum(x.inp) }, { h: 'Kompensasi', cls: 'num', f: x => x.compIn ? twNum(x.compIn) : '' }, { h: 'KB / (LB)', cls: 'num', f: x => x.net < 0 ? `<span class="pos">(${twNum(-x.net)})</span>` : twNum(x.net) }], rows)}
      <form class="filters no-print" data-ppnc><label class="inline-field"><span>Kompensasi lebih bayar dari Desember ${year - 1}</span><input class="input num" type="number" name="open" value="${num((DB.company.ppnComp || {})[year]) || ''}" style="width:150px" ${admin ? '' : 'disabled'}></label>${admin ? '<button class="btn sm">Simpan</button>' : ''}</form></div></div>
    <h3>Lampiran A2 — Daftar Pajak Keluaran (${L.a2.length})</h3>` +
    dataTable([{ h: 'NPWP pembeli', f: x => esc(x.npwp) || '<span class="muted">—</span>' }, { h: 'Nama', f: x => esc(x.name) }, { h: 'NSFP', f: x => x.fp ? esc(x.fp) : x.type === 'invoice' ? '<span class="pill st-overdue">Belum ada</span>' : '<span class="muted">—</span>' }, { h: 'Tanggal', f: x => fmtDate(x.date) }, { h: 'Dokumen', f: x => `<a href="#" data-open="${x.type}" data-id="${x.id}">${esc(x.num)}</a>` }, { h: 'DPP', cls: 'num', f: x => twNum(x.dpp) }, { h: 'PPN', cls: 'num', f: x => twNum(x.ppn) }], L.a2,
      { empty: 'Tidak ada faktur keluaran ber-PPN.', foot: `<tr><td colspan="5"><b>Total</b></td><td class="num"><b>${twNum(sum(L.a2, x => x.dpp))}</b></td><td class="num"><b>${twNum(sum(L.a2, x => x.ppn))}</b></td></tr>` }) +
    `<h3>Lampiran B2 — Daftar Pajak Masukan yang dapat dikreditkan (${L.b2.length})</h3>` +
    dataTable([{ h: 'NPWP penjual', f: x => esc(x.npwp) || '<span class="muted">—</span>' }, { h: 'Nama', f: x => esc(x.name) }, { h: 'No. faktur pajak', f: x => x.fp ? esc(x.fp) : '<span class="pill st-overdue">Belum dicocokkan</span>' }, { h: 'Tanggal', f: x => fmtDate(x.date) }, { h: 'Dokumen', f: x => `<a href="#" data-open="${x.type}" data-id="${x.id}">${esc(x.num)}</a>` }, { h: 'DPP', cls: 'num', f: x => twNum(x.dpp) }, { h: 'PPN', cls: 'num', f: x => twNum(x.ppn) }], L.b2,
      { empty: 'Tidak ada pembelian ber-PPN.', foot: `<tr><td colspan="5"><b>Total</b></td><td class="num"><b>${twNum(sum(L.b2, x => x.dpp))}</b></td><td class="num"><b>${twNum(sum(L.b2, x => x.ppn))}</b></td></tr>` });
}
function exportPpnMasaCSV(ym) {
  const [y, m] = ym.split('-').map(Number), r = ppnMasaYear(y)[m - 1], L = ppnMasaLamp(r.s, r.e);
  const row = (k, x) => [k, x.npwp, x.name, x.fp, x.date, x.num, x.dpp, x.ppn];
  download(`spt-masa-ppn-${y}-${String(m).padStart(2, '0')}.csv`, '﻿' + toCSV([['Lampiran', 'NPWP', 'Nama', 'Nomor Faktur Pajak', 'Tanggal', 'Dokumen', 'DPP', 'PPN'], ...L.a2.map(x => row('A2', x)), ...L.b2.map(x => row('B2', x)),
    [], ['Induk', 'Pajak Keluaran', r.out], ['Induk', 'Pajak Masukan', r.inp], ['Induk', 'Kompensasi', r.compIn], ['Induk', r.net >= 0 ? 'Kurang bayar' : 'Lebih bayar', Math.abs(r.net)]]), 'text/csv');
}

/* ---------------------------------------------------------
   SPT Tahunan PPh Badan (1771): induk & lampiran I, II, III, khusus 1A, IV, V
   --------------------------------------------------------- */
function spt1771(year) {
  const F = fiscalCalc(year), from = `${year}-01-01`, to = `${year}-12-31`, m = balancesMap(from, to);
  const by = t => DB.accounts.filter(a => a.type === t && !['tax_cur', 'tax_def'].includes(a.sys) && Math.abs(m[a.id] || 0) > 0.004).map(a => ({ a, v: m[a.id] }));
  const inc = by('income'), cogs = by('cogs'), exp = by('expense'), oi = by('oi'), oe = by('oe');
  const S = xs => round2(sum(xs, x => x.v));
  const l1 = { rev: S(inc), cogs: S(cogs), exp: S(exp) }; l1.opNet = round2(l1.rev - l1.cogs - l1.exp); l1.oi = S(oi); l1.oe = S(oe); l1.nonOp = round2(l1.oi - l1.oe); l1.commercial = round2(l1.opNet + l1.nonOp);
  l1.final = round2(sum(F.auto.filter(x => x.neg), x => x.neg)); l1.pos = round2(F.pos); l1.neg = round2(F.neg - l1.final); l1.fiscal = F.fiscal;
  // Lampiran III: PPh 23 dipotong pihak lain (kredit pajak)
  const pre = sysAcct('pph_prepaid')?.id;
  const l3 = ledger().filter(p => p.acct === pre && p.date >= from && p.date <= to && p.dr > 0).map(p => { const pay = p.type === 'payment' ? DB.payments.find(x => x.id === p.id) : null, c = pay ? getCustomer(pay.customerId) || {} : {}; return { name: c.company || c.name || p.name || '', npwp: c.npwp || '', date: p.date, num: p.num || '', amount: p.dr }; });
  // Lampiran khusus 1A: penyusutan
  const l1a = DB.assets.filter(a => (a.acquisitionDate || '') <= to).map(a => {
    const sch = assetSchedule(a), yr = sch.filter(x => x.month.startsWith(String(year))), end = sch.filter(x => x.month <= `${year}-12`).at(-1);
    const accumEnd = end ? end.accum : num(a.openingAccum);
    return { a, cost: num(a.cost), dep: round2(sum(yr, x => x.amount)), accum: accumEnd, book: round2(num(a.cost) - accumEnd), method: a.method === 'ddb' ? 'Saldo menurun' : 'Garis lurus', life: Math.round(num(a.lifeMonths) / 12 * 10) / 10 };
  }).filter(x => x.cost);
  // Lampiran IV: PPh final (PP 55/2022) bila memakai skema UMKM
  const umkm = typeof umkmYear === 'function' && DB.company.umkm?.enabled ? umkmYear(year) : [];
  const l4 = umkm.length ? { gross: round2(sum(umkm, r => r.omzet || 0)), tax: round2(sum(umkm, r => r.tax || 0)) } : null;
  return { year, F, inc, cogs, exp, oi, oe, l1, l3, l1a, l4, holders: DB.company.shareholders || [] };
}
function spt1771View(params, head) {
  const cy = +todayISO().slice(0, 4), year = +(params.y || (ledger().some(p => p.date.startsWith(String(cy - 1))) ? cy - 1 : cy)), X = spt1771(year), F = X.F, L1 = X.l1, admin = can('admin');
  afterRender(root => {
    const f = $('[data-holders]', root); if (!f) return;
    f.addEventListener('click', e => { if (e.target.closest('[data-h-add]')) $('tbody', f).insertAdjacentHTML('beforeend', holderRow({})); const d = e.target.closest('[data-row-del]'); if (d) d.closest('tr').remove(); });
    f.onsubmit = async e => { e.preventDefault();
      const list = $$('tbody tr', f).map(tr => Object.fromEntries(['name', 'npwp', 'address', 'role', 'pct'].map(k => [k, $(`[name=${k}]`, tr).value.trim()]))).filter(x => x.name).map(x => ({ ...x, pct: num(x.pct) }));
      try { await saveCompany({ ...DB.company, shareholders: list }); toast('Daftar pemegang saham & pengurus disimpan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } };
  });
  const r = (no, l, v, cls = '') => `<tr class="${cls}"><td style="width:46px">${no}</td><td>${l}</td><td class="num">${v == null ? '' : (v < 0 ? `(${twNum(-v)})` : twNum(v))}</td></tr>`;
  const detail = (title, xs) => xs.length ? `<tr class="k-section"><td colspan="3">${title}</td></tr>${xs.map(x => r('', esc(acctLabel(x.a)), x.v)).join('')}<tr class="k-sub"><td></td><td>Jumlah</td><td class="num">${twNum(sum(xs, x => x.v))}</td></tr>` : '';
  return head + twYearSel(year, 'spt1771') + `<button class="btn" data-spt-csv="${year}">${icon('download', 16)} CSV</button><button class="btn" onclick="window.print()">${icon('print', 16)} Cetak</button></div>
    <div class="alert info small no-print">Draf SPT Tahunan PPh Badan ${year} dari pembukuan dan pengaturan di <a href="#/tax?view=fiscal&y=${year}">Koreksi fiskal</a>. Ini <b>bukan</b> SPT resmi — isi formulir di Coretax dan periksa dengan konsultan pajak. Batas lapor: <b>${fmtDate(`${year + 1}-04-30`)}</b>.</div>
    <div class="grid g2 print-doc">
    <div class="card"><h3>Induk 1771</h3><p class="muted small">${esc(DB.company.legalName || DB.company.name || '')} · NPWP ${esc(DB.company.npwp || '—')} · Tahun pajak ${year}</p><table class="rpt">
      <tr class="k-section"><td colspan="3">A. Penghasilan Kena Pajak</td></tr>${r('1', 'Penghasilan neto fiskal (Lampiran I)', F.fiscal)}${r('2', 'Kompensasi kerugian', F.loss)}${r('3', 'Penghasilan Kena Pajak', F.pkp, 'k-total')}
      <tr class="k-section"><td colspan="3">B. PPh terutang</td></tr>${r('4', `PPh terutang <div class="muted small">${esc(F.method)}</div>`, F.tax, 'k-total')}
      <tr class="k-section"><td colspan="3">C. Kredit pajak</td></tr>${r('5a', 'PPh 22', F.pph22)}${r('5b', 'PPh 23 dipotong pihak lain (Lampiran III)', F.pph23)}${r('6', 'PPh 25 dibayar sendiri', num(F.man.pph25))}${r('7', 'Jumlah kredit pajak', F.credits, 'k-sub')}
      <tr class="k-section"><td colspan="3">D. PPh kurang / lebih bayar</td></tr>${r('8', F.due >= 0 ? 'PPh Pasal 29 kurang bayar' : 'PPh Pasal 28A lebih bayar', Math.abs(F.due), 'k-grand')}
      <tr class="k-section"><td colspan="3">E. Angsuran PPh 25 tahun berikutnya</td></tr>${r('9', 'Per bulan', F.man.method === 'pp55' ? 0 : Math.max(0, Math.floor((F.tax - F.pph23 - F.pph22) / 12)))}
      ${X.l4 ? `<tr class="k-section"><td colspan="3">Lampiran IV — PPh final PP 55/2022</td></tr>${r('', 'Peredaran bruto', X.l4.gross)}${r('', 'PPh final 0,5%', X.l4.tax)}` : ''}
    </table></div>
    <div class="card"><h3>Lampiran I — Penghitungan penghasilan neto fiskal</h3><table class="rpt">
      ${r('1', 'Peredaran usaha', L1.rev)}${r('2', 'Harga pokok penjualan', L1.cogs)}${r('3', 'Biaya usaha lainnya', L1.exp)}${r('4', 'Penghasilan neto dari usaha', L1.opNet, 'k-sub')}
      ${r('5', 'Penghasilan dari luar usaha', L1.oi)}${r('6', 'Biaya dari luar usaha', L1.oe)}${r('7', 'Penghasilan neto dari luar usaha', L1.nonOp, 'k-sub')}${r('8', 'Jumlah (laba/rugi komersial)', L1.commercial, 'k-total')}
      ${r('9', 'Penghasilan yang dikenakan PPh final / bukan objek', -L1.final)}${r('10', 'Penyesuaian fiskal positif', L1.pos)}${r('11', 'Penyesuaian fiskal negatif', -L1.neg)}${r('12', 'Penghasilan neto fiskal', L1.fiscal, 'k-grand')}
    </table></div></div>
    <div class="card print-doc"><h3>Lampiran II — Rincian HPP, biaya usaha, dan biaya dari luar usaha</h3><table class="rpt">${detail('Peredaran usaha', X.inc)}${detail('Harga pokok penjualan', X.cogs)}${detail('Biaya usaha', X.exp)}${detail('Penghasilan luar usaha', X.oi)}${detail('Biaya luar usaha', X.oe)}</table></div>
    <h3>Lampiran III — Kredit pajak dalam negeri (PPh 23 dipotong pemberi penghasilan)</h3>` +
    dataTable([{ h: 'Pemotong', f: x => esc(x.name) }, { h: 'NPWP', f: x => esc(x.npwp) || '—' }, { h: 'Tanggal', f: x => fmtDate(x.date) }, { h: 'Dokumen', f: x => esc(x.num) }, { h: 'PPh dipotong', cls: 'num', f: x => twNum(x.amount) }], X.l3, { empty: 'Tidak ada PPh yang dipotong pelanggan tahun ini.', foot: X.l3.length ? `<tr><td colspan="4"><b>Total</b></td><td class="num"><b>${twNum(sum(X.l3, x => x.amount))}</b></td></tr>` : '' }) +
    `<h3>Lampiran khusus 1A — Daftar penyusutan dan amortisasi</h3>` +
    dataTable([{ h: 'Aset', f: x => esc(x.a.name) }, { h: 'Perolehan', f: x => fmtDate(x.a.acquisitionDate) }, { h: 'Harga perolehan', cls: 'num', f: x => twNum(x.cost) }, { h: 'Metode', f: x => x.method }, { h: 'Umur (thn)', cls: 'num', f: x => x.life }, { h: `Penyusutan ${year}`, cls: 'num', f: x => twNum(x.dep) }, { h: 'Akumulasi', cls: 'num', f: x => twNum(x.accum) }, { h: 'Nilai sisa buku', cls: 'num', f: x => twNum(x.book) }], X.l1a,
      { empty: 'Belum ada aset tetap.', foot: X.l1a.length ? `<tr><td colspan="2"><b>Total</b></td><td class="num"><b>${twNum(sum(X.l1a, x => x.cost))}</b></td><td></td><td></td><td class="num"><b>${twNum(sum(X.l1a, x => x.dep))}</b></td><td class="num"><b>${twNum(sum(X.l1a, x => x.accum))}</b></td><td class="num"><b>${twNum(sum(X.l1a, x => x.book))}</b></td></tr>` : '' }) +
    `<p class="muted small">Penyusutan fiskal mengikuti kelompok harta PMK 72/2023; bila umur/metode komersial berbeda, catat selisihnya sebagai koreksi manual di Koreksi fiskal.</p>
    <h3>Lampiran V — Pemegang saham & pengurus</h3>
    <form class="card" data-holders><table class="table compact"><thead><tr><th>Nama</th><th>NPWP</th><th>Alamat</th><th>Jabatan</th><th class="num">Saham %</th><th></th></tr></thead><tbody>${(X.holders.length ? X.holders : [{}]).map(holderRow).join('')}</tbody></table>
      ${admin ? `<div class="filters"><button type="button" class="btn sm" data-h-add>${icon('plus', 14)} Baris</button><div class="grow"></div><button class="btn primary sm">Simpan</button></div>` : ''}</form>`;
}
const holderRow = h => `<tr>${['name', 'npwp', 'address', 'role'].map(k => `<td><input class="input" name="${k}" value="${esc(h[k] || '')}"></td>`).join('')}<td style="width:90px"><input class="input num" type="number" step="any" name="pct" value="${h.pct ?? ''}"></td><td><button type="button" class="icon-btn" data-row-del>${icon('trash', 14)}</button></td></tr>`;
function exportSpt1771CSV(year) {
  const X = spt1771(+year), F = X.F, L1 = X.l1;
  const rows = [['Bagian', 'Uraian', 'Jumlah'], ['Lampiran I', 'Peredaran usaha', L1.rev], ['Lampiran I', 'Harga pokok penjualan', L1.cogs], ['Lampiran I', 'Biaya usaha lainnya', L1.exp], ['Lampiran I', 'Penghasilan neto dari usaha', L1.opNet],
    ['Lampiran I', 'Penghasilan dari luar usaha', L1.oi], ['Lampiran I', 'Biaya dari luar usaha', L1.oe], ['Lampiran I', 'Laba komersial', L1.commercial], ['Lampiran I', 'Penghasilan final / bukan objek', L1.final], ['Lampiran I', 'Penyesuaian fiskal positif', L1.pos], ['Lampiran I', 'Penyesuaian fiskal negatif', L1.neg], ['Lampiran I', 'Penghasilan neto fiskal', L1.fiscal],
    ['Induk', 'Kompensasi kerugian', F.loss], ['Induk', 'Penghasilan Kena Pajak', F.pkp], ['Induk', 'PPh terutang', F.tax], ['Induk', 'PPh 22', num(F.man.pph22)], ['Induk', 'PPh 23', F.pph23], ['Induk', 'PPh 25', num(F.man.pph25)], ['Induk', F.due >= 0 ? 'PPh 29' : 'PPh 28A', Math.abs(F.due)],
    ...[...X.inc, ...X.cogs, ...X.exp, ...X.oi, ...X.oe].map(x => ['Lampiran II', acctLabel(x.a), x.v]), ...X.l3.map(x => ['Lampiran III', `${x.name} ${x.npwp} ${x.num}`, x.amount]),
    ...X.l1a.map(x => ['Lampiran 1A', `${x.a.name} (${x.a.acquisitionDate})`, x.dep]), ...X.holders.map(h => ['Lampiran V', `${h.name} ${h.npwp} ${h.role}`, h.pct])];
  download(`draf-spt-1771-${year}.csv`, '﻿' + toCSV(rows), 'text/csv');
}

/* ---------------------------------------------------------
   e-Meterai (UU 10/2020): dokumen penerimaan uang > Rp5 juta & perjanjian
   --------------------------------------------------------- */
const METERAI_RATE = 10000;
const meteraiCfg = () => ({ threshold: 5000000, invoices: false, ...(DB.company.meterai || {}) });
function meteraiAmount(type, d) {
  if (type === 'salesReceipt' || type === 'invoice') return round2(salesTotals(d).total * fx(d));
  if (type === 'payment') return round2(paymentAmount(d) * fx(d));
  if (type === 'contract') return num(d.value);
  return 0;
}
function meteraiNeeded(type, d) {
  const c = meteraiCfg();
  if (!d || d.void) return false;
  if (type === 'contract') return true;
  if (type === 'invoice' && !c.invoices) return false;
  if (!['salesReceipt', 'payment', 'invoice'].includes(type)) return false;
  if ((d.currency || HOME_CUR) !== HOME_CUR && type !== 'payment') return meteraiAmount(type, d) > c.threshold;
  return meteraiAmount(type, d) > c.threshold;
}
function meteraiDocs(from, to) {
  const T = { invoice: DB.invoices, salesReceipt: DB.salesReceipts, payment: DB.payments };
  const out = [];
  for (const [type, list] of Object.entries(T)) for (const d of list) if (d.date >= from && d.date <= to && meteraiNeeded(type, d)) out.push({ type, coll: COLLECTION[type] || 'payments', d, amount: meteraiAmount(type, d) });
  for (const k of DB.contracts) { const dt = k.date || k.startDate || (k.created || '').slice(0, 10); if (dt >= from && dt <= to) out.push({ type: 'contract', coll: 'contracts', d: k, amount: num(k.value), date: dt }); }
  return out.map(x => ({ ...x, date: x.date || x.d.date, st: x.d.meterai?.serial ? 'affixed' : x.d.meterai?.waived ? 'waived' : 'needed' })).sort((a, b) => a.date.localeCompare(b.date));
}
const METERAI_ST = { needed: ['Perlu e-Meterai', 'st-overdue'], affixed: ['Sudah dibubuhi', 'st-paid'], waived: ['Tidak dibubuhi', 'st-draft'] };
const METERAI_TYPE = { invoice: 'Faktur', salesReceipt: 'Kuitansi penjualan', payment: 'Tanda terima pembayaran', contract: 'Perjanjian / kontrak' };
function meteraiView(params, head) {
  const p = params.p || 'this_month', { from, to } = periodRange(p), c = meteraiCfg(), admin = can('admin'), w = can('write');
  const all = meteraiDocs(from, to), st = params.st || 'needed', rows = st === 'all' ? all : all.filter(x => x.st === st);
  afterRender(root => {
    const f = $('[data-meterai-cfg]', root); if (f) f.onsubmit = async e => { e.preventDefault(); try { await saveCompany({ ...DB.company, meterai: { threshold: num(f.threshold.value) || 5000000, invoices: f.invoices.checked } }); toast('Pengaturan e-Meterai disimpan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } };
  });
  const cnt = k => all.filter(x => x.st === k).length;
  return head + `<p class="muted small">Bea Meterai Rp10.000 (UU 10/2020) terutang atas dokumen yang menyebutkan penerimaan uang atau pelunasan utang bernilai <b>lebih dari ${money(c.threshold)}</b>, serta surat perjanjian berapa pun nilainya. BukuKas menandai dokumen yang memerlukan meterai; pembubuhan e-Meterai dilakukan di portal distributor resmi, lalu nomor serinya dicatat di sini dan tampil pada cetakan.</p>
    <div class="kpis row"><div class="kpi"><span>Perlu e-Meterai</span><b class="${cnt('needed') ? 'neg' : ''}">${cnt('needed')}</b></div><div class="kpi"><span>Sudah dibubuhi</span><b>${cnt('affixed')}</b></div><div class="kpi"><span>Biaya meterai periode ini</span><b>${money(cnt('affixed') * METERAI_RATE)}</b></div></div>
    <div class="filters" data-filters>${periodSelect('p', p, ['this_month', 'last_month', 'this_quarter', 'last_quarter', 'this_year', 'last_year'])}<select class="input" name="st">${[['needed', 'Perlu e-Meterai'], ['affixed', 'Sudah dibubuhi'], ['waived', 'Tidak dibubuhi'], ['all', 'Semua']].map(([k, l]) => `<option value="${k}" ${k === st ? 'selected' : ''}>${l}</option>`).join('')}</select><input type="hidden" name="view" value="meterai"></div>` +
    dataTable([{ h: 'Tanggal', f: x => fmtDate(x.date) }, { h: 'Jenis', f: x => METERAI_TYPE[x.type] }, { h: 'Dokumen', f: x => x.type === 'contract' ? `<a href="#/contracts">${esc(x.d.number || x.d.name || '')}</a>` : `<a href="#" data-open="${x.type}" data-id="${x.d.id}">${esc(x.d.number || '')}</a>` },
      { h: 'Pihak', f: x => esc(partyName('customer', x.d.customerId)) }, { h: 'Nilai', cls: 'num', f: x => twNum(x.amount) }, { h: 'Status', f: x => `${mtPill(...METERAI_ST[x.st])}${x.d.meterai?.serial ? `<div class="muted small mono">${esc(x.d.meterai.serial)}</div>` : ''}` },
      { h: '', f: x => w ? (x.st === 'needed' ? `<button class="btn sm" data-mt-affix="${x.coll}:${x.d.id}">Catat e-Meterai</button> <button class="btn sm ghost" data-mt-waive="${x.coll}:${x.d.id}">Abaikan</button>` : `<button class="btn sm ghost" data-mt-reset="${x.coll}:${x.d.id}">Ubah</button>`) : '' }], rows, { empty: 'Tidak ada dokumen pada filter ini.' }) +
    `<form class="card filters" data-meterai-cfg style="margin-top:16px"><label class="inline-field"><span>Batas nilai</span><input class="input num" type="number" name="threshold" value="${c.threshold}" style="width:140px" ${admin ? '' : 'disabled'}></label>
      <label class="check"><input type="checkbox" name="invoices" ${c.invoices ? 'checked' : ''} ${admin ? '' : 'disabled'}> Tandai juga faktur penjualan (bila faktur Anda juga berfungsi sebagai kuitansi)</label>${admin ? '<div class="grow"></div><button class="btn sm">Simpan</button>' : ''}</form>`;
}
const mtPill = (label, cls) => `<span class="pill ${cls}">${esc(label)}</span>`;
function meteraiAffix(key) {
  const [coll, id] = key.split(':'), d = DB[coll].find(x => x.id === id); if (!d) return;
  const m = openModal({ title: 'Catat e-Meterai', body: `<form data-mt-f class="grid g2">
      ${field('Nomor seri e-Meterai *', `<input class="input mono" name="serial" maxlength="40" placeholder="22 karakter dari distributor">`)}${field('Tanggal pembubuhan', `<input class="input" type="date" name="date" value="${todayISO()}">`)}
      <label class="check span2"><input type="checkbox" name="post" checked> Catat biaya ${money(METERAI_RATE)} ke Beban Bea Meterai</label>
      ${field('Dibayar dari', acctSel('payAcct', firstBank(), a => ['bank', 'oca'].includes(a.type)))}</form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-mt-ok>Simpan</button>' });
  const f = $('[data-mt-f]', m.el);
  $('[data-mt-ok]', m.el).onclick = async () => {
    const serial = f.serial.value.trim().toUpperCase().replace(/\s+/g, '');
    if (serial.length < 10) return toast('Isi nomor seri e-Meterai', 'err');
    if (meteraiAllSerials().has(serial)) return toast('Nomor seri ini sudah dipakai dokumen lain', 'err');
    const ops = [], jid = f.post.checked ? uid() : '';
    if (jid) { if (!await closeGuard([f.date.value])) return; ops.push({ coll: 'journals', data: { id: jid, number: nextNumber('journal'), date: f.date.value, memo: `e-Meterai ${d.number || d.name || ''} (${serial})`, meteraiFor: id, created: new Date().toISOString(), lines: [
      { acct: sysAcct('meterai_exp').id, debit: METERAI_RATE, credit: 0, desc: 'Bea meterai' }, { acct: f.payAcct.value, debit: 0, credit: METERAI_RATE, desc: 'Pembelian e-Meterai' }] } }); }
    ops.push({ coll, data: { ...d, meterai: { serial, date: f.date.value, by: API.user?.name || '', journalId: jid } } });
    try { await commitBatch(ops, 'e-Meterai dicatat'); toast('e-Meterai dicatat'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
const meteraiAllSerials = () => new Set([...DB.invoices, ...DB.salesReceipts, ...DB.payments, ...DB.contracts].map(d => d.meterai?.serial).filter(Boolean));
async function meteraiWaive(key) {
  const [coll, id] = key.split(':'), d = DB[coll].find(x => x.id === id); if (!d) return;
  const reason = await promptDialog('Alasan dokumen ini tidak dibubuhi e-Meterai (mis. dibubuhi oleh pihak lawan, dokumen tidak dicetak):', { title: 'Abaikan e-Meterai', value: 'Dibubuhi oleh pihak penerima dokumen', okText: 'Simpan' });
  if (reason == null) return;
  try { await commitBatch([{ coll, data: { ...d, meterai: { waived: true, reason, by: API.user?.name || '', date: todayISO() } } }], 'e-Meterai diabaikan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
}
async function meteraiReset(key) {
  const [coll, id] = key.split(':'), d = DB[coll].find(x => x.id === id); if (!d?.meterai) return;
  if (!await confirmDialog(d.meterai.journalId ? 'Hapus catatan e-Meterai dan jurnal biayanya?' : 'Hapus catatan e-Meterai dokumen ini?', { okText: 'Hapus', danger: true })) return;
  const { meterai, ...rest } = d, j = meterai.journalId && DB.journals.find(x => x.id === meterai.journalId);
  if (j && !await closeGuard([j.date])) return;
  try { await commitBatch([{ coll, data: rest }, ...(j ? [{ coll: 'journals', id: j.id, delete: true }] : [])], 'e-Meterai dihapus'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
}
function meteraiPrintBlock(type, d) {
  if (!meteraiNeeded(type, d)) return '';
  const s = d.meterai?.serial;
  return `<div class="pd-meterai">${s ? `<div class="mt-box">e-Meterai<br><span class="mono">${esc(s)}</span></div>` : d.meterai?.waived ? '' : '<div class="mt-box empty">Tempat e-Meterai<br>Rp10.000</div>'}</div>`;
}
formExt({ types: ['salesReceipt', 'invoice', 'payment'], fields: (type, doc) => {
  if (!doc?.id || !meteraiNeeded(type, doc)) return '';
  return `<div class="span3 alert ${doc.meterai?.serial ? 'info' : 'warn'} small">${doc.meterai?.serial ? `e-Meterai dibubuhi: <span class="mono">${esc(doc.meterai.serial)}</span>` : doc.meterai?.waived ? `e-Meterai tidak dibubuhi: ${esc(doc.meterai.reason || '')}` : `Nilai dokumen di atas ${money(meteraiCfg().threshold)} — memerlukan e-Meterai ${money(METERAI_RATE)}. <a href="#/tax?view=meterai&st=needed&p=this_year">Catat e-Meterai</a>`}</div>`;
} });

/* ---------------------------------------------------------
   Standar pelaporan: SAK EMKM, ISAK 35 (nonlaba) & zakat perusahaan
   --------------------------------------------------------- */
const FRAMEWORKS = { sak: 'SAK (umum)', emkm: 'SAK EMKM (usaha mikro, kecil, menengah)', isak35: 'ISAK 35 (entitas berorientasi nonlaba)' };
const npCfg = () => ({ restrictedIncome: [], restrictedExpense: [], restrictedEquity: [], ...(DB.company.isak35 || {}) });
const zakatCfg = () => ({ goldPrice: 1500000, rate: 2.5, haulMonth: 12, exclude: ['vat_in', 'pph_prepaid'].map(k => sysAcct(k)?.id).filter(Boolean), ...(DB.company.zakat || {}) });
/* Ringkasan SAK EMKM: pos-pos sederhana */
function emkmPosition(asOf) {
  const m = balancesMap(null, asOf), T = t => round2(sum(DB.accounts.filter(a => a.type === t), a => m[a.id] || 0));
  const fy = fiscalYearStart(asOf), cur = plSummary(fy, asOf).net, prior = plSummary(null, addDays(fy, -1)).net;
  const fa = T('fa'), eqA = round2(sum(DB.accounts.filter(a => a.type === 'equity'), a => m[a.id] || 0));
  const assets = [['Kas dan setara kas', T('bank')], ['Piutang usaha', T('ar')], ['Persediaan', T('inventory')], ['Aset lancar lainnya', T('oca')], ['Aset tetap (neto)', fa], ['Aset lainnya', T('oa')]];
  const liab = [['Utang usaha', round2(T('ap') + T('cc'))], ['Liabilitas jangka pendek lainnya', T('ocl')], ['Liabilitas jangka panjang', T('ltl')]];
  const eq = [['Modal', eqA], ['Saldo laba', round2(prior)], ['Laba tahun berjalan', round2(cur)]];
  return { assets, liab, eq, ta: round2(sum(assets, x => x[1])), tl: round2(sum(liab, x => x[1])), te: round2(sum(eq, x => x[1])) };
}
/* ISAK 35: pemisahan aset neto tanpa / dengan pembatasan */
function npSplit(from, to) {
  const c = npCfg(), m = balancesMap(from, to), rI = new Set(c.restrictedIncome), rE = new Set(c.restrictedExpense);
  const inc = DB.accounts.filter(a => ['income', 'oi'].includes(a.type) && Math.abs(m[a.id] || 0) > 0.004).map(a => ({ a, v: m[a.id] }));
  const exp = DB.accounts.filter(a => ['cogs', 'expense', 'oe'].includes(a.type) && Math.abs(m[a.id] || 0) > 0.004).map(a => ({ a, v: m[a.id] }));
  const uInc = inc.filter(x => !rI.has(x.a.id)), rInc = inc.filter(x => rI.has(x.a.id));
  const released = round2(sum(exp.filter(x => rE.has(x.a.id)), x => x.v));
  const U = round2(sum(uInc, x => x.v) + released - sum(exp, x => x.v)), R = round2(sum(rInc, x => x.v) - released);
  return { uInc, rInc, exp, released, U, R };
}
function npNetAssets(asOf) {
  const c = npCfg(), m = balancesMap(null, asOf), rq = new Set(c.restrictedEquity);
  const fy = fiscalYearStart(asOf), prior = npSplit(null, addDays(fy, -1)), cur = npSplit(fy, asOf);
  const eqU = round2(sum(DB.accounts.filter(a => a.type === 'equity' && !rq.has(a.id)), a => m[a.id] || 0)), eqR = round2(sum(DB.accounts.filter(a => a.type === 'equity' && rq.has(a.id)), a => m[a.id] || 0));
  return { openU: round2(eqU + prior.U), openR: round2(eqR + prior.R), cur, endU: round2(eqU + prior.U + cur.U), endR: round2(eqR + prior.R + cur.R) };
}
function zakatCalc(asOf) {
  const c = zakatCfg(), m = balancesMap(null, asOf), ex = new Set(c.exclude);
  const take = types => DB.accounts.filter(a => types.includes(a.type) && !ex.has(a.id) && Math.abs(m[a.id] || 0) > 0.004).map(a => ({ a, v: m[a.id] }));
  const assets = take(['bank', 'ar', 'inventory', 'oca']), liab = take(['ap', 'cc', 'ocl']);
  const ta = round2(sum(assets, x => x.v)), tl = round2(sum(liab, x => x.v)), base = round2(ta - tl), nisab = round2(85 * num(c.goldPrice));
  const zakat = base >= nisab ? Math.round(base * num(c.rate) / 100) : 0;
  const paid = round2(sum(ledger().filter(p => p.acct === sysAcct('zakat_exp')?.id && p.date > addMonthsKeep(asOf, -12) && p.date <= asOf), p => p.dr - p.cr));
  return { c, assets, liab, ta, tl, base, nisab, zakat, paid };
}
const twRow = (l, v, cls = '', ind = 0) => `<tr class="k-${cls || 'item'}"><td style="padding-left:${12 + ind * 18}px">${l}</td><td class="num">${v == null ? '' : v < 0 ? `(${twNum(-v)})` : twNum(v)}</td></tr>`;
function pageFrameworks(params) {
  const asOf = params.at || todayISO(), fw = DB.company.framework || 'sak', admin = can('admin'), Z = zakatCalc(asOf), c = npCfg();
  const incA = DB.accounts.filter(a => ['income', 'oi'].includes(a.type) && a.active !== false), expA = DB.accounts.filter(a => ['cogs', 'expense', 'oe'].includes(a.type) && a.active !== false), eqA = DB.accounts.filter(a => a.type === 'equity');
  const chk = (name, list, sel) => `<div class="chk-grid">${list.map(a => `<label class="check"><input type="checkbox" name="${name}" value="${a.id}" ${sel.includes(a.id) ? 'checked' : ''} ${admin ? '' : 'disabled'}> ${esc(acctLabel(a))}</label>`).join('')}</div>`;
  afterRender(root => {
    const fwF = $('[data-fw-f]', root); if (fwF) fwF.onsubmit = async e => { e.preventDefault(); const g = n => $$(`[name=${n}]:checked`, fwF).map(i => i.value);
      try { await saveCompany({ ...DB.company, framework: fwF.framework.value, isak35: { restrictedIncome: g('rInc'), restrictedExpense: g('rExp'), restrictedEquity: g('rEq') } }); toast('Standar pelaporan disimpan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } };
    const zF = $('[data-zk-f]', root); if (zF) zF.onsubmit = async e => { e.preventDefault();
      try { await saveCompany({ ...DB.company, zakat: { goldPrice: num(zF.goldPrice.value), rate: num(zF.rate.value) || 2.5, haulMonth: +zF.haulMonth.value, exclude: $$('[name=zEx]:checked', zF).map(i => i.value) } }); toast('Pengaturan zakat disimpan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } };
  });
  const rep = fw === 'isak35' ? [['np_fp', 'Laporan Posisi Keuangan'], ['np_ci', 'Laporan Penghasilan Komprehensif'], ['np_na', 'Laporan Perubahan Aset Neto']] : [['emkm_fp', 'Laporan Posisi Keuangan'], ['emkm_pl', 'Laporan Laba Rugi'], ['emkm_calk', 'Catatan atas Laporan Keuangan']];
  return pageHead('Standar Pelaporan & Zakat', '', 'Pilih kerangka pelaporan keuangan (SAK EMKM atau ISAK 35 untuk yayasan/lembaga nonlaba) dan hitung zakat perusahaan.') + tabs(ACCT_TABS, '#/frameworks') +
    `<div class="grid g2"><form class="card stack-form" data-fw-f><h3>Kerangka pelaporan</h3>
      ${field('Standar yang dipakai', `<select class="input" name="framework" ${admin ? '' : 'disabled'}>${Object.entries(FRAMEWORKS).map(([k, l]) => `<option value="${k}" ${k === fw ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
      <p class="small">Laporan: ${rep.map(([k, l]) => `<a href="#/report/${k}">${l}</a>`).join(' · ')}</p>
      <details ${fw === 'isak35' ? 'open' : ''}><summary><b>Pemetaan ISAK 35</b></summary>
        <p class="muted small">Tandai pendapatan yang <b>dengan pembatasan</b> dari pemberi sumber daya (mis. hibah/donasi terikat program). Beban program yang didanai sumber terikat dicatat sebagai pelepasan pembatasan. Akun ekuitas bertanda menjadi aset neto awal dengan pembatasan (mis. dana abadi).</p>
        <h4>Pendapatan dengan pembatasan</h4>${chk('rInc', incA, c.restrictedIncome)}<h4>Beban yang didanai dana terikat</h4>${chk('rExp', expA, c.restrictedExpense)}<h4>Ekuitas / aset neto dengan pembatasan</h4>${chk('rEq', eqA, c.restrictedEquity)}</details>
      ${admin ? '<button class="btn primary">Simpan</button>' : ''}</form>
    <div class="card"><h3>Zakat perusahaan</h3>
      <div class="filters" data-filters><label class="inline-field"><span>Per tanggal (haul)</span><input class="input" type="date" name="at" value="${asOf}"></label></div>
      <table class="rpt">${twRow('<b>Aset lancar wajib zakat</b>', null, 'section')}${Z.assets.map(x => twRow(esc(x.a.name), x.v, '', 1)).join('')}${twRow('Jumlah aset lancar', Z.ta, 'sub')}
        ${twRow('<b>Dikurangi kewajiban jangka pendek</b>', null, 'section')}${Z.liab.map(x => twRow(esc(x.a.name), x.v, '', 1)).join('')}${twRow('Jumlah kewajiban', Z.tl, 'sub')}
        ${twRow('Harta wajib zakat', Z.base, 'total')}${twRow(`Nisab (85 gram emas × ${money(Z.c.goldPrice)})`, Z.nisab)}${twRow(`Zakat ${_nf.format(Z.c.rate)}%${Z.base < Z.nisab ? ' — belum mencapai nisab' : ''}`, Z.zakat, 'grand')}${twRow('Sudah dibayar 12 bulan terakhir', Z.paid)}</table>
      ${can('write') && Z.zakat > Z.paid ? `<button class="btn primary" data-zk-pay="${Math.round(Z.zakat - Z.paid)}">Catat pembayaran zakat ${money(Z.zakat - Z.paid)}</button>` : ''}
      <p class="muted small">Metode aset lancar neto (BAZNAS). Zakat yang dibayarkan ke BAZNAS/LAZ resmi dapat dikurangkan dari penghasilan bruto (PP 60/2010) — simpan bukti setor. Konsultasikan perhitungan dengan amil zakat.</p>
      <form class="stack-form" data-zk-f><details><summary>Pengaturan zakat</summary><div class="grid g3">${field('Harga emas / gram', `<input class="input num" type="number" name="goldPrice" value="${Z.c.goldPrice}" ${admin ? '' : 'disabled'}>`)}${field('Tarif %', `<select class="input" name="rate" ${admin ? '' : 'disabled'}><option value="2.5" ${Z.c.rate == 2.5 ? 'selected' : ''}>2,5% (tahun hijriah)</option><option value="2.575" ${Z.c.rate == 2.575 ? 'selected' : ''}>2,575% (tahun masehi)</option></select>`)}${field('Bulan haul', `<select class="input" name="haulMonth" ${admin ? '' : 'disabled'}>${MONTHS_LONG.map((n, i) => `<option value="${i + 1}" ${i + 1 === Z.c.haulMonth ? 'selected' : ''}>${n}</option>`).join('')}</select>`)}</div>
        <h4>Akun dikecualikan (mis. piutang macet, uang muka tidak likuid)</h4>${chk('zEx', DB.accounts.filter(a => ['bank', 'ar', 'inventory', 'oca', 'ap', 'cc', 'ocl'].includes(a.type)), Z.c.exclude)}${admin ? '<button class="btn sm">Simpan</button>' : ''}</details></form></div></div>`;
}
async function payZakat(amount) {
  const m = openModal({ title: 'Pembayaran zakat', body: `<form data-zp-f class="grid g2">${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Jumlah', `<input class="input num" type="number" name="amount" value="${amount}">`)}
      ${field('Dibayar dari', acctSel('payAcct', firstBank(), a => a.type === 'bank'))}${field('Disalurkan ke', `<input class="input" name="to" value="BAZNAS">`)}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-zp-ok>Catat</button>' });
  const f = $('[data-zp-f]', m.el);
  $('[data-zp-ok]', m.el).onclick = async () => {
    const amt = rp0(f.amount.value); if (!(amt > 0)) return toast('Isi jumlah', 'err');
    if (!await closeGuard([f.date.value])) return;
    try { await commitBatch([{ coll: 'journals', data: { id: uid(), number: nextNumber('journal'), date: f.date.value, memo: `Zakat perusahaan — ${f.to.value}`, zakat: true, created: new Date().toISOString(), lines: [
      { acct: sysAcct('zakat_exp').id, debit: amt, credit: 0, desc: 'Zakat ' + f.to.value }, { acct: f.payAcct.value, debit: 0, credit: amt, desc: 'Pembayaran zakat' }] } }], 'Zakat dicatat'); toast('Pembayaran zakat dicatat'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
REPORTS.push({ group: 'SAK EMKM & ISAK 35', items: [
  ['emkm_fp', 'Posisi Keuangan (SAK EMKM)', 'Laporan posisi keuangan ringkas sesuai SAK EMKM.'],
  ['emkm_pl', 'Laba Rugi (SAK EMKM)', 'Pendapatan, beban, dan laba setelah pajak.'],
  ['emkm_calk', 'Catatan atas Laporan Keuangan (SAK EMKM)', 'Kebijakan akuntansi dan rincian pos, terisi otomatis dari pembukuan.'],
  ['np_fp', 'Posisi Keuangan (ISAK 35)', 'Aset, liabilitas, dan aset neto tanpa/dengan pembatasan.'],
  ['np_ci', 'Penghasilan Komprehensif (ISAK 35)', 'Pendapatan dan beban dipisah menurut pembatasan dari pemberi sumber daya.'],
  ['np_na', 'Perubahan Aset Neto (ISAK 35)', 'Mutasi aset neto tanpa dan dengan pembatasan.'],
] });
Object.assign(REPORT_META, Object.fromEntries([['emkm_fp', 'Laporan Posisi Keuangan'], ['emkm_pl', 'Laporan Laba Rugi'], ['emkm_calk', 'Catatan atas Laporan Keuangan'], ['np_fp', 'Laporan Posisi Keuangan'], ['np_ci', 'Laporan Penghasilan Komprehensif'], ['np_na', 'Laporan Perubahan Aset Neto']].map(([k, t]) => [k, { title: t, desc: '' }])));
ASOF_REPORTS.push('emkm_fp', 'emkm_calk', 'np_fp');
const twTable = (rows, h = 'Jumlah') => `<table class="rpt"><thead><tr><th></th><th class="num">${h}</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
const twCsv = html => toCSV([...html.matchAll(/<tr[^>]*><td[^>]*>(.*?)<\/td><td class="num">(.*?)<\/td><\/tr>/g)].map(m => [m[1].replace(/<[^>]+>/g, ''), m[2].replace(/<[^>]+>/g, '')]));
Object.assign(REPORT_EXT, {
  emkm_fp(r, { asOf }) {
    const P = emkmPosition(asOf);
    r.html = twTable([twRow('ASET', null, 'section'), ...P.assets.filter(x => x[1]).map(x => twRow(x[0], x[1], '', 1)), twRow('JUMLAH ASET', P.ta, 'grand'), twRow('LIABILITAS', null, 'section'), ...P.liab.filter(x => x[1]).map(x => twRow(x[0], x[1], '', 1)), twRow('Jumlah liabilitas', P.tl, 'total'),
      twRow('EKUITAS', null, 'section'), ...P.eq.map(x => twRow(x[0], x[1], '', 1)), twRow('Jumlah ekuitas', P.te, 'total'), twRow('JUMLAH LIABILITAS DAN EKUITAS', round2(P.tl + P.te), 'grand')]) + (Math.abs(P.ta - P.tl - P.te) > 1 ? `<p class="neg">Tidak seimbang: ${money(P.ta - P.tl - P.te)}</p>` : '');
    r.csv = twCsv(r.html);
  },
  emkm_pl(r, { range }) {
    const m = balancesMap(range.from, range.to), list = t => DB.accounts.filter(a => t.includes(a.type) && Math.abs(m[a.id] || 0) > 0.004);
    const taxRe = /pajak penghasilan|pph badan|pph final/i, inc = list(['income', 'oi']), exp = list(['cogs', 'expense', 'oe']).filter(a => !taxRe.test(a.name)), tax = list(['expense', 'oe']).filter(a => taxRe.test(a.name));
    const ti = round2(sum(inc, a => m[a.id])), te = round2(sum(exp, a => m[a.id])), tt = round2(sum(tax, a => m[a.id]));
    r.html = twTable([twRow('PENDAPATAN', null, 'section'), ...inc.map(a => twRow(esc(a.name), m[a.id], '', 1)), twRow('Jumlah pendapatan', ti, 'total'), twRow('BEBAN', null, 'section'), ...exp.map(a => twRow(esc(a.name), m[a.id], '', 1)), twRow('Jumlah beban', te, 'total'),
      twRow('LABA (RUGI) SEBELUM PAJAK PENGHASILAN', round2(ti - te), 'grand'), twRow('Beban pajak penghasilan', tt, '', 1), twRow('LABA (RUGI) SETELAH PAJAK PENGHASILAN', round2(ti - te - tt), 'grand')]);
    r.csv = twCsv(r.html);
  },
  emkm_calk(r, { asOf }) {
    const co = DB.company, P = emkmPosition(asOf), fy = fiscalYearStart(asOf), pl = plSummary(fy, asOf), assets = DB.assets.filter(a => a.active !== false);
    const n = (no, t, body) => `<h4>${no}. ${t}</h4>${body}`;
    r.html = `<div class="calk">${n(1, 'Umum', `<p>${esc(co.legalName || co.name || '')} ${co.address ? 'berkedudukan di ' + esc(co.address) : ''}${co.npwp ? ', NPWP ' + esc(co.npwp) : ''}. Laporan keuangan ini disusun untuk periode yang berakhir pada ${fmtDate(asOf)}.</p>`)}
      ${n(2, 'Ikhtisar kebijakan akuntansi', `<p><b>a. Pernyataan kepatuhan.</b> Laporan keuangan disusun menggunakan Standar Akuntansi Keuangan Entitas Mikro, Kecil, dan Menengah (SAK EMKM).</p><p><b>b. Dasar penyusunan.</b> Dasar akrual dengan konsep biaya historis; mata uang penyajian Rupiah.</p>
        <p><b>c. Piutang usaha</b> disajikan sebesar jumlah tagihan dikurangi pembayaran. <b>d. Persediaan</b> diukur sebesar biaya perolehan (metode rata-rata tertimbang). <b>e. Aset tetap</b> dicatat sebesar biaya perolehan dan disusutkan dengan metode garis lurus tanpa nilai residu, kecuali dinyatakan lain.</p>
        <p><b>f. Pengakuan pendapatan dan beban.</b> Pendapatan diakui ketika barang diserahkan atau jasa diberikan; beban diakui saat terjadi. <b>g. Pajak penghasilan</b> ${co.umkm?.enabled ? 'mengikuti PP 55/2022 (PPh final 0,5% dari peredaran bruto).' : 'mengikuti ketentuan perpajakan yang berlaku.'}</p>`)}
      ${n(3, 'Kas dan setara kas', twTable(DB.accounts.filter(a => a.type === 'bank').map(a => twRow(esc(a.name), acctBalance(a.id, null, asOf)))))}
      ${n(4, 'Piutang usaha', `<p>Saldo piutang usaha ${money(P.assets[1][1])}.</p>`)}${n(5, 'Persediaan', `<p>Saldo persediaan ${money(P.assets[2][1])}.</p>`)}
      ${n(6, 'Aset tetap', assets.length ? `<table class="rpt"><thead><tr><th>Aset</th><th class="num">Perolehan</th><th class="num">Akumulasi penyusutan</th><th class="num">Nilai buku</th></tr></thead><tbody>${assets.map(a => { const s = assetStatus(a); return `<tr><td>${esc(a.name)}</td><td class="num">${twNum(num(a.cost))}</td><td class="num">${twNum(s.accum)}</td><td class="num">${twNum(s.book)}</td></tr>`; }).join('')}</tbody></table>` : '<p>Entitas belum memiliki aset tetap.</p>')}
      ${n(7, 'Liabilitas', twTable(P.liab.map(x => twRow(x[0], x[1]))))}${n(8, 'Ekuitas', twTable(P.eq.map(x => twRow(x[0], x[1]))))}
      ${n(9, 'Pendapatan dan beban', `<p>Pendapatan tahun berjalan ${money(pl.income + pl.oi)}; harga pokok dan beban ${money(pl.cogs + pl.expense + pl.oe)}; laba bersih ${money(pl.net)}.</p>`)}</div>`;
    r.csv = toCSV([['Pos', 'Jumlah'], ...P.assets, ...P.liab, ...P.eq]);
  },
  np_fp(r, { asOf }) {
    const P = emkmPosition(asOf), N = npNetAssets(asOf);
    r.html = twTable([twRow('ASET', null, 'section'), ...P.assets.filter(x => x[1]).map(x => twRow(x[0], x[1], '', 1)), twRow('JUMLAH ASET', P.ta, 'grand'), twRow('LIABILITAS', null, 'section'), ...P.liab.filter(x => x[1]).map(x => twRow(x[0], x[1], '', 1)), twRow('Jumlah liabilitas', P.tl, 'total'),
      twRow('ASET NETO', null, 'section'), twRow('Tanpa pembatasan dari pemberi sumber daya', N.endU, '', 1), twRow('Dengan pembatasan dari pemberi sumber daya', N.endR, '', 1), twRow('Jumlah aset neto', round2(N.endU + N.endR), 'total'), twRow('JUMLAH LIABILITAS DAN ASET NETO', round2(P.tl + N.endU + N.endR), 'grand')]);
    r.csv = twCsv(r.html);
  },
  np_ci(r, { range }) {
    const S = npSplit(range.from, range.to);
    r.html = twTable([twRow('TANPA PEMBATASAN DARI PEMBERI SUMBER DAYA', null, 'section'), twRow('Pendapatan', null, 'item', 1), ...S.uInc.map(x => twRow(esc(x.a.name), x.v, '', 2)), twRow('Aset neto yang dibebaskan dari pembatasan', S.released, '', 2),
      twRow('Jumlah pendapatan', round2(sum(S.uInc, x => x.v) + S.released), 'sub', 1), twRow('Beban', null, 'item', 1), ...S.exp.map(x => twRow(esc(x.a.name), x.v, '', 2)), twRow('Jumlah beban', round2(sum(S.exp, x => x.v)), 'sub', 1), twRow('Surplus (defisit)', S.U, 'total'),
      twRow('DENGAN PEMBATASAN DARI PEMBERI SUMBER DAYA', null, 'section'), ...S.rInc.map(x => twRow(esc(x.a.name), x.v, '', 1)), twRow('Aset neto yang dibebaskan dari pembatasan', -S.released, '', 1), twRow('Surplus (defisit)', S.R, 'total'),
      twRow('TOTAL PENGHASILAN KOMPREHENSIF', round2(S.U + S.R), 'grand')]);
    r.csv = twCsv(r.html);
  },
  np_na(r, { range }) {
    const N = npNetAssets(range.to), O = npNetAssets(addDays(range.from, -1)), S = npSplit(range.from, range.to);
    r.html = `<table class="rpt"><thead><tr><th></th><th class="num">Tanpa pembatasan</th><th class="num">Dengan pembatasan</th><th class="num">Jumlah</th></tr></thead><tbody>${[['Saldo awal', O.endU, O.endR, 'item'], ['Surplus (defisit) periode berjalan', S.U, S.R, 'item'], ['Saldo akhir', N.endU, N.endR, 'grand']].map(([l, u, x, k]) => `<tr class="k-${k}"><td>${l}</td><td class="num">${twNum(u)}</td><td class="num">${twNum(x)}</td><td class="num">${twNum(round2(u + x))}</td></tr>`).join('')}</tbody></table>
      ${Math.abs(O.endU + S.U - N.endU) > 1 || Math.abs(O.endR + S.R - N.endR) > 1 ? '<p class="muted small">Selisih saldo terjadi karena mutasi ekuitas langsung (setoran modal/dana abadi) dalam periode.</p>' : ''}`;
    r.csv = toCSV([['', 'Tanpa pembatasan', 'Dengan pembatasan'], ['Saldo awal', O.endU, O.endR], ['Surplus', S.U, S.R], ['Saldo akhir', N.endU, N.endR]]);
  },
});

/* ---------- Dispatch, klik, tugas ---------- */
Object.assign(TAX_VIEW_FN, { ppnmasa: ppnMasaView, spt1771: spt1771View, meterai: meteraiView });
ACCT_TABS.push(['#/frameworks', 'Standar & zakat']);
CLICK_EXT.push(
  ['[data-ppnm-csv]', x => exportPpnMasaCSV(x.dataset.ppnmCsv)], ['[data-spt-csv]', x => exportSpt1771CSV(x.dataset.sptCsv)],
  ['[data-mt-affix]', (x, e, { W }) => W(() => meteraiAffix(x.dataset.mtAffix))], ['[data-mt-waive]', (x, e, { W }) => W(() => meteraiWaive(x.dataset.mtWaive))], ['[data-mt-reset]', (x, e, { W }) => W(() => meteraiReset(x.dataset.mtReset))],
  ['[data-zk-pay]', (x, e, { W }) => W(() => payZakat(x.dataset.zkPay))],
);
{ const prev = typeof extraTodos === 'function' ? extraTodos : () => [];
  extraTodos = function () {
    const items = prev(), T = todayISO();
    const n = meteraiDocs(addDays(T, -60), T).filter(x => x.st === 'needed').length;
    if (n) items.push(`${icon('tax', 16)} <span><b>${n} dokumen</b> perlu e-Meterai (nilai > ${money(meteraiCfg().threshold)})</span><a class="btn sm" href="#/tax?view=meterai">Lihat</a>`);
    const zc = DB.company.zakat; if (zc && +T.slice(5, 7) === +zc.haulMonth) { const Z = zakatCalc(T); if (Z.zakat > Z.paid) items.push(`${icon('bank', 16)} <span>Bulan haul: zakat perusahaan <b>${money(Z.zakat - Z.paid)}</b> belum dibayar</span><a class="btn sm" href="#/frameworks">Lihat</a>`); }
    return items;
  };
}
