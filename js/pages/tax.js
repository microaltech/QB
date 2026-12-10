'use strict';
/* =========================================================
   Pajak: PPN Keluaran vs Masukan, PPh dipotong, Faktur Pajak
   ========================================================= */
/* Tampilan pajak tambahan: TAX_VIEW_FN[view] = (params, head) => html */
const TAX_VIEW_FN = {};
const TAX_VIEWS = [['ppn', 'PPN'], ['pph', 'PPh dipotong'], ['fp', 'Faktur Pajak'], ['fiscal', 'Koreksi fiskal & PPh Badan']];
/* Rekap PPN per masa (bulan) untuk satu tahun */
function ppnByMonth(year) {
  const TAX = sysAcct('tax')?.id, VIN = sysAcct('vat_in')?.id;
  const rows = [];
  for (let m = 1; m <= 12; m++) {
    const s = `${year}-${String(m).padStart(2, '0')}-01`, e = monthEnd(s);
    const P = ledger().filter(p => p.date >= s && p.date <= e);
    const out = sum(P.filter(p => p.acct === TAX && ['invoice', 'salesReceipt', 'creditMemo'].includes(p.type)), p => p.cr - p.dr);
    const inp = sum(P.filter(p => p.acct === VIN && ['bill', 'expense', 'vendorCredit', 'pib'].includes(p.type)), p => p.dr - p.cr);
    const paid = sum(P.filter(p => p.acct === TAX && !['invoice', 'salesReceipt', 'creditMemo', 'payment'].includes(p.type)), p => p.dr - p.cr);
    const wapu = typeof wapuPpn === 'function' ? wapuPpn(s, e) : 0;
    const dppOut = sum([...DB.invoices, ...DB.salesReceipts].filter(d => d.date >= s && d.date <= e), d => { const t = salesTotals(d); return ppnTax(d) ? t.dpp * fx(d) : 0; }) - sum(DB.creditMemos.filter(d => d.date >= s && d.date <= e), d => { const t = salesTotals(d); return ppnTax(d) ? t.dpp * fx(d) : 0; });
    const dppIn = sum([...DB.bills, ...DB.expenses].filter(d => d.date >= s && d.date <= e && num(d.taxRate)), d => sum(d.lines.filter(l => l.taxable), lineAmount) * fx(d)) + (typeof pibCalc === 'function' ? sum(DB.customsDocs.filter(d => d.kind === 'pib' && d.paidDate >= s && d.paidDate <= e), d => pibCalc(d).ppn ? pibCalc(d).nilai : 0) : 0);
    rows.push({ label: MONTHS_LONG[m - 1] + ' ' + year, s, e, dppOut, out, dppIn, inp, wapu, net: round2(out - wapu - inp), paid });
  }
  return rows;
}
function pphByMonth(year) {
  const rows = [];
  for (let m = 1; m <= 12; m++) {
    const s = `${year}-${String(m).padStart(2, '0')}-01`, e = monthEnd(s);
    const P = ledger().filter(p => p.date >= s && p.date <= e);
    const r = { label: MONTHS_LONG[m - 1] + ' ' + year, s, e };
    for (const k of Object.keys(PPH_TYPES)) {
      const a = sysAcct(k)?.id;
      r[k] = sum(P.filter(p => p.acct === a && ['bill', 'expense', 'vendorCredit'].includes(p.type)), p => p.cr - p.dr);
      r[k + '_paid'] = sum(P.filter(p => p.acct === a && !['bill', 'expense', 'vendorCredit'].includes(p.type)), p => p.dr - p.cr);
    }
    const pre = sysAcct('pph_prepaid')?.id;
    r.prepaid = sum(P.filter(p => p.acct === pre && p.type === 'payment'), p => p.dr - p.cr);
    rows.push(r);
  }
  return rows;
}
function fakturPajakRows(from, to) {
  return DB.invoices.filter(i => i.date >= from && i.date <= to && ppnTax(i) > 0).map(i => {
    const t = salesTotals(i), c = getCustomer(i.customerId) || {};
    return { i, c, dpp: round2(t.dpp * fx(i)), ppn: round2(t.tax * fx(i)) };
  }).sort((a, b) => a.i.date.localeCompare(b.i.date) || String(a.i.number).localeCompare(String(b.i.number)));
}
function pageTax(params) {
  const view = params.view || 'ppn';
  const year = +(params.y || todayISO().slice(0, 4));
  const yearSel = `<select class="input" name="y">${[2, 1, 0].map(i => +todayISO().slice(0, 4) - i).map(y => `<option ${y === year ? 'selected' : ''}>${y}</option>`).join('')}</select>`;
  const sub = `<nav class="seg">${TAX_VIEWS.map(([k, l]) => `<a href="#/tax?view=${k}&y=${year}" class="${k === view ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  const head = pageHead('Pajak', `<button class="btn" data-new="expense">Catat setoran pajak</button>`) + tabs(ACCT_TABS, '#/tax') + sub;
  if (view === 'fiscal') return fiscalView(params, head);
  if (view === 'umkm') return umkmView(params, head);
  if (view === 'nr') return notaReturView(params, head);
  if (view === 'fpin') return fpInView(params, head);
  if (TAX_VIEW_FN[view]) return TAX_VIEW_FN[view](params, head);
  const tax = sysAcct('tax'), vin = sysAcct('vat_in');
  if (view === 'ppn') {
    const rows = ppnByMonth(year);
    const balOut = acctBalance(tax.id), balIn = vin ? acctBalance(vin.id) : 0;
    return head + `<div class="stat-row">
        <div class="card stat"><span class="muted">${esc(DB.company.taxName)} Keluaran (saldo)</span><b>${money(balOut)}</b></div>
        <div class="card stat"><span class="muted">PPN Masukan (saldo)</span><b>${money(balIn)}</b></div>
        <div class="card stat"><span class="muted">${balOut - balIn >= 0 ? 'Posisi kurang bayar' : 'Posisi lebih bayar'}</span><b class="${balOut - balIn >= 0 ? 'neg' : 'pos'}">${money(Math.abs(balOut - balIn))}</b></div>
      </div>
      <p class="muted small">PPN Keluaran dipungut dari faktur & kuitansi penjualan (dikurangi nota kredit). PPN Masukan dicatat dari tagihan/pengeluaran dengan tarif PPN dan baris bertanda PPN. Saat melapor SPT Masa, kompensasikan dengan jurnal: debit ${esc(tax.name)}, kredit ${esc(vin?.name || 'PPN Masukan')}, lalu setor sisa kurang bayar dengan <b>Pengeluaran</b> ke akun ${esc(tax.name)}.</p>
      <div class="filters" data-filters>${yearSel}<input type="hidden" name="view" value="ppn"></div>` +
      dataTable([
        { h: 'Masa pajak', f: r => r.label },
        { h: 'DPP keluaran', cls: 'num', f: r => money(r.dppOut) },
        { h: 'PPN keluaran', cls: 'num', f: r => money(r.out) },
        { h: 'DPP masukan', cls: 'num', f: r => money(r.dppIn) },
        { h: 'PPN masukan', cls: 'num', f: r => money(r.inp) },
        { h: 'Kurang (lebih) bayar', cls: 'num', f: r => `<span class="${r.net < 0 ? 'pos' : ''}">${r.net < 0 ? '(' + money(-r.net) + ')' : money(r.net)}</span>` },
        { h: 'Disetor / dikompensasi', cls: 'num', f: r => money(r.paid) },
      ], rows, { foot: `<tr><td><b>Total</b></td>${['dppOut', 'out', 'dppIn', 'inp', 'net', 'paid'].map(k => `<td class="num"><b>${money(sum(rows, r => r[k]))}</b></td>`).join('')}</tr>` });
  }
  if (view === 'pph') {
    const rows = pphByMonth(year);
    const keys = Object.keys(PPH_TYPES);
    const pre = sysAcct('pph_prepaid');
    return head + `<div class="stat-row">${keys.map(k => `<a class="card stat" href="#/account/${sysAcct(k)?.id}"><span class="muted">Utang ${PPH_TYPES[k].label}</span><b>${money(acctBalance(sysAcct(k)?.id))}</b></a>`).join('')}
        ${pre ? `<a class="card stat" href="#/account/${pre.id}"><span class="muted">${esc(pre.name)}</span><b>${money(acctBalance(pre.id))}</b></a>` : ''}</div>
      <p class="muted small">PPh yang Anda potong saat membayar pemasok (isi <b>PPh dipotong</b> di tagihan/pengeluaran) menjadi utang PPh yang wajib disetor paling lambat tanggal 15 bulan berikutnya. Setor dengan <b>Pengeluaran</b> ke akun utang PPh terkait. PPh yang dipotong pelanggan dicatat di <b>Terima pembayaran</b> (centang "Pelanggan memotong PPh") sebagai kredit pajak.</p>
      <div class="filters" data-filters>${yearSel}<input type="hidden" name="view" value="pph"></div>` +
      dataTable([
        { h: 'Masa pajak', f: r => r.label },
        ...keys.flatMap(k => [{ h: PPH_TYPES[k].label + ' dipotong', cls: 'num', f: r => r[k] ? money(r[k]) : '' }, { h: 'Disetor', cls: 'num muted', f: r => r[k + '_paid'] ? money(r[k + '_paid']) : '' }]),
        { h: 'Dipotong pelanggan', cls: 'num', f: r => r.prepaid ? money(r.prepaid) : '' },
      ], rows, { foot: `<tr><td><b>Total</b></td>${keys.flatMap(k => [k, k + '_paid']).map(k => `<td class="num"><b>${money(sum(rows, r => r[k]))}</b></td>`).join('')}<td class="num"><b>${money(sum(rows, r => r.prepaid))}</b></td></tr>` });
  }
  // Faktur pajak
  const p = params.p || 'this_month';
  const { from, to } = periodRange(p);
  const rows = fakturPajakRows(from, to);
  const missing = rows.filter(r => !r.i.fpNumber).length;
  const rem = nsfpRemaining();
  return head + `<div class="stat-row">
      <div class="card stat"><span class="muted">Faktur kena PPN</span><b>${rows.length}</b></div>
      <div class="card stat"><span class="muted">Belum ada NSFP</span><b class="${missing ? 'warn' : ''}">${missing}</b></div>
      <a class="card stat" href="#/settings"><span class="muted">Sisa jatah NSFP</span><b>${rem == null ? 'Belum diatur' : rem}</b></a>
    </div>
    <div class="filters" data-filters>${periodSelect('p', p, ['this_month', 'last_month', 'this_quarter', 'last_quarter', 'this_year', 'last_year'])}<input type="hidden" name="view" value="fp">
      <div class="grow"></div>${missing && rem ? `<button class="btn" data-nsfp-fill="${p}">Isi NSFP otomatis (${Math.min(missing, rem)})</button>` : ''}<button class="btn" data-fp-csv="${p}">${icon('download', 16)} Ekspor CSV</button><button class="btn primary" data-coretax="${p}">${icon('download', 16)} XML Coretax</button></div>` +
    dataTable([
      { h: 'Tanggal', f: r => fmtDate(r.i.date) },
      { h: 'No. Faktur', f: r => `<a href="#" data-open="invoice" data-id="${r.i.id}">${esc(r.i.number)}</a>` },
      { h: 'NSFP', f: r => r.i.fpNumber ? esc(r.i.fpNumber) : '<span class="pill st-overdue">Belum ada</span>' },
      { h: 'Pembeli', f: r => esc(r.c.company || r.c.name || '') },
      { h: 'NPWP pembeli', f: r => esc(r.c.npwp || '') || '<span class="muted">—</span>' },
      { h: 'DPP', cls: 'num', f: r => money(r.dpp) },
      { h: 'PPN', cls: 'num', f: r => money(r.ppn) },
    ], rows, { empty: 'Tidak ada faktur kena PPN pada periode ini.', foot: `<tr><td colspan="5"><b>Total</b></td><td class="num"><b>${money(sum(rows, r => r.dpp))}</b></td><td class="num"><b>${money(sum(rows, r => r.ppn))}</b></td></tr>` });
}
function exportFakturPajakCSV(p) {
  const { from, to } = periodRange(p);
  const rows = fakturPajakRows(from, to);
  const csv = toCSV([['Tanggal', 'Nomor Faktur', 'NSFP', 'Nama Pembeli', 'NPWP Pembeli', 'Alamat', 'DPP', 'PPN', 'Mata Uang', 'Kurs'], ...rows.map(r => [r.i.date, r.i.number, r.i.fpNumber || '', r.c.company || r.c.name || '', r.c.npwp || '', (r.i.billAddr || r.c.address || '').replace(/\n/g, ' '), r.dpp, r.ppn, curOf(r.i), fx(r.i)])]);
  download(`faktur-pajak-${from}-${to}.csv`, '﻿' + csv, 'text/csv');
}
async function fillNSFP(p) {
  const { from, to } = periodRange(p);
  const list = fakturPajakRows(from, to).filter(r => !r.i.fpNumber).map(r => r.i);
  const ops = [];
  const taken = new Set();
  for (const inv of list) {
    // cari nomor berikutnya yang belum dipakai (termasuk yang baru dialokasikan)
    const c = DB.company, prefix = c.nsfpPrefix;
    const used = new Set([...DB.invoices.map(i => nsfpSerial(i.fpNumber, prefix)).filter(x => x != null), ...taken]);
    let n = num(c.nsfpStart); while (n <= num(c.nsfpEnd) && used.has(n)) n++;
    if (n > num(c.nsfpEnd)) break;
    taken.add(n);
    ops.push({ coll: 'invoices', data: Object.assign({}, inv, { fpNumber: prefix + String(n).padStart(8, '0') }) });
  }
  if (!ops.length) { toast('Rentang NSFP habis atau belum diatur', 'err'); return; }
  if (!await confirmDialog(`Isi NSFP untuk ${ops.length} faktur secara berurutan sesuai tanggal?`, { okText: 'Isi NSFP' })) return;
  if (!await closeGuard(ops.map(o => o.data.date))) return;
  try { await commitBatch(ops, `Mengisi NSFP ${ops.length} faktur`); toast(`NSFP diisi untuk ${ops.length} faktur`); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
}
