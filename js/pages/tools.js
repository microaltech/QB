'use strict';
/* =========================================================
   Alat: e-Faktur Coretax (XML), koreksi fiskal & PPh Badan,
   proyeksi arus kas, impor Excel/CSV, integrasi (pembayaran
   online, API key, webhook), laporan terjadwal, riwayat
   perubahan dokumen, 2FA, PWA & foto struk
   ========================================================= */

/* ---------- e-Faktur Coretax (XML impor) ---------- */
const digits = s => String(s || '').replace(/\D/g, '');
const tin16 = s => { const d = digits(s); return d.length === 15 ? '0' + d : d; };
function coretaxXML(from, to) {
  const co = DB.company;
  const sellerTin = tin16(co.npwp);
  const sellerIdtku = digits(co.idtku) || (sellerTin ? sellerTin + '000000' : '');
  const rows = fakturPajakRows(from, to);
  const X = (tag, v) => `<${tag}>${xmlEsc(v)}</${tag}>`;
  const amt = v => round2(v).toFixed(2);
  const inv = rows.map(({ i, c }) => {
    const r = fx(i), rate = num(i.taxRate), disc = num(i.discountPct) / 100;
    const buyerTin = tin16(c.npwp), nik = digits(c.nik);
    const goods = i.lines.filter(l => l.taxable && num(l.qty) * num(l.rate)).map(l => {
      const it = getItem(l.itemId) || {};
      const gross = round2(num(l.qty) * num(l.rate) * r), d = round2(gross * disc), base = round2(gross - d);
      // PPN 12% dengan DPP nilai lain 11/12 (PMK 131/2024) untuk tarif efektif 11%; barang mewah memakai DPP penuh
      const other = rate >= 12 ? base : round2(base * 11 / 12);
      const vatRate = rate >= 11 ? 12 : rate;
      return `<GoodService>${X('Opt', it.type === 'service' ? 'B' : 'A')}${X('Code', it.coretaxCode || '000000')}${X('Name', l.desc || it.name || 'Barang/Jasa')}${X('Unit', it.unit || (it.type === 'service' ? 'UM.0030' : 'UM.0018'))}${X('Price', amt(num(l.rate) * r))}${X('Qty', num(l.qty))}${X('TotalDiscount', amt(d))}${X('TaxBase', amt(base))}${X('OtherTaxBase', amt(other))}${X('VATRate', vatRate)}${X('VAT', amt(other * vatRate / 100))}${X('STLGRate', 0)}${X('STLG', amt(0))}</GoodService>`;
    }).join('');
    return `<TaxInvoice>${X('TaxInvoiceDate', i.date)}${X('TaxInvoiceOpt', 'Normal')}${X('TrxCode', c.wapu === 'gov' ? '02' : c.wapu === 'bumn' ? '03' : rate >= 12 ? '01' : '04')}<AddInfo/><CustomDoc/>${X('RefDesc', i.number)}<FacilityStamp/>${X('SellerIDTKU', sellerIdtku)}${X('BuyerTin', buyerTin || '0000000000000000')}${X('BuyerDocument', buyerTin ? 'TIN' : nik ? 'National ID' : 'Other ID')}${X('BuyerCountry', 'IDN')}${X('BuyerDocumentNumber', buyerTin ? '-' : nik || '-')}${X('BuyerName', c.company || c.name || '')}${X('BuyerAdress', (i.billAddr || c.address || '').replace(/\s*\n\s*/g, ', '))}${X('BuyerEmail', (c.email || '').split(',')[0].trim())}${X('BuyerIDTKU', digits(c.nitku) || (buyerTin ? buyerTin + '000000' : '000000'))}<ListOfGoodService>${goods}</ListOfGoodService></TaxInvoice>`;
  }).join('');
  return { xml: `<?xml version="1.0" encoding="utf-8"?>\n<TaxInvoiceBulk xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="TaxInvoice.xsd">${X('TIN', sellerTin)}<ListOfTaxInvoice>${inv}</ListOfTaxInvoice></TaxInvoiceBulk>`, count: rows.length, missingTin: !sellerTin };
}
function exportCoretax(p) {
  const { from, to } = periodRange(p);
  const r = coretaxXML(from, to);
  if (!r.count) { toast('Tidak ada faktur kena PPN pada periode ini', 'err'); return; }
  if (r.missingTin) toast('NPWP perusahaan belum diisi di Pengaturan — isi sebelum mengunggah ke Coretax', 'err');
  download(`coretax-efaktur-${from}-${to}.xml`, r.xml, 'application/xml');
  toast(`${r.count} faktur diekspor ke XML Coretax`);
}

/* ---------- Koreksi fiskal & PPh Badan ---------- */
/* Aturan fiskal bawaan untuk akun sistem tertentu (dapat diganti per akun) */
const FISCAL_SYS_DEFAULT = {};
const fiscRule = (rules, a) => rules[a.id] ?? FISCAL_SYS_DEFAULT[a.sys] ?? '';
const FISCAL_RULES = { '': '—', nd: 'Koreksi positif 100% (tidak dapat dikurangkan)', nd50: 'Koreksi positif 50%', final: 'Koreksi negatif (penghasilan final / bukan objek)' };
function fiscalCalc(year) {
  const from = `${year}-01-01`, to = `${year}-12-31`;
  const m = balancesMap(from, to);
  const rules = DB.company.fiscalRules || {}, man = (DB.company.fiscalManual || {})[year] || {};
  const accts = DB.accounts.filter(a => ['income', 'oi', 'cogs', 'expense', 'oe'].includes(a.type) && Math.abs(m[a.id] || 0) > 0.004);
  const income = sum(DB.accounts.filter(a => a.type === 'income'), a => m[a.id] || 0);
  /* laba sebelum pajak: beban pajak kini/tangguhan bukan biaya fiskal */
  const pl = round2(plSummary(from, to).net + incomeTaxExp(from, to));
  const auto = [];
  for (const a of accts) {
    const r = fiscRule(rules, a); if (!r) continue;
    const v = m[a.id];
    if (r === 'nd') auto.push({ a, rule: r, pos: Math.abs(v) });
    else if (r === 'nd50') auto.push({ a, rule: r, pos: round2(Math.abs(v) / 2) });
    else if (r === 'final') auto.push({ a, rule: r, neg: ['income', 'oi'].includes(a.type) ? v : -v });
  }
  const manual = man.items || [];
  const pos = round2(sum(auto, x => x.pos || 0) + sum(manual.filter(x => num(x.amount) > 0), x => num(x.amount)));
  const neg = round2(sum(auto, x => x.neg || 0) + sum(manual.filter(x => num(x.amount) < 0), x => -num(x.amount)));
  const fiscal = round2(pl + pos - neg);
  const loss = num(man.lossCF);
  const pkp = Math.max(0, Math.floor((fiscal - loss) / 1000) * 1000);
  const gross = num(man.gross) || income;
  let tax, method;
  if (man.method === 'pp55') { tax = Math.floor(gross * 0.005); method = 'PP 55/2022 — 0,5% × peredaran bruto'; }
  else if (gross <= 4800000000) { tax = Math.floor(pkp * 0.22 * 0.5); method = 'Pasal 31E — seluruh PKP mendapat fasilitas 50% (peredaran ≤ Rp4,8 M)'; }
  else if (gross <= 50000000000) { const fac = Math.floor(pkp * 4800000000 / gross); tax = Math.floor(fac * 0.11 + (pkp - fac) * 0.22); method = 'Pasal 31E — fasilitas 50% atas PKP bagian peredaran Rp4,8 M'; }
  else { tax = Math.floor(pkp * 0.22); method = 'Tarif umum 22%'; }
  const pph23 = sumMovement(sysAcct('pph_prepaid')?.id, from, to);
  const pph22 = num(man.pph22) || sumMovement(sysAcct('pph22_prepaid')?.id, from, to);
  const credits = round2(pph23 + pph22 + num(man.pph25));
  return { year, pl, income, gross, auto, manual, pos, neg, fiscal, loss, pkp, tax, method, pph23, pph22, credits, due: round2(tax - credits), man };
}
function incomeTaxExp(from, to) { const ids = ['tax_cur', 'tax_def'].map(k => sysAcct(k)?.id).filter(Boolean); if (!ids.length) return 0; const m = balancesMap(from, to); return round2(sum(ids, id => m[id] || 0)); }
function sumMovement(acctId, from, to) { return acctId ? round2(sum(ledger().filter(p => p.acct === acctId && p.date >= from && p.date <= to), p => p.dr)) : 0; }
function fiscalView(params, head) {
  // Bawaan: tahun pajak lalu (untuk SPT); bila belum ada transaksi di tahun itu, tahun berjalan
  const cy = +todayISO().slice(0, 4);
  const year = +(params.y || (ledger().some(p => p.date.startsWith(String(cy - 1))) ? cy - 1 : cy));
  const F = fiscalCalc(year);
  const rules = DB.company.fiscalRules || {};
  const m = balancesMap(`${year}-01-01`, `${year}-12-31`);
  const accts = DB.accounts.filter(a => ['income', 'oi', 'cogs', 'expense', 'oe'].includes(a.type) && Math.abs(m[a.id] || 0) > 0.004);
  const admin = can('admin');
  afterRender(bindFiscal);
  return head + `<div class="filters" data-filters><select class="input" name="y">${[0, 1, 2].map(i => +todayISO().slice(0, 4) - i).map(y => `<option ${y === year ? 'selected' : ''}>${y}</option>`).join('')}</select><input type="hidden" name="view" value="fiscal"><div class="grow"></div><button class="btn" onclick="window.print()">${icon('print', 16)} Cetak</button></div>
    <div class="fiscal-grid" data-fiscal="${year}">
    <div class="card"><h3>Rekonsiliasi fiskal ${year}</h3><table class="rpt">
      <tr><td>Laba (rugi) komersial</td><td class="num">${money(F.pl, false)}</td></tr>
      ${F.auto.filter(x => x.pos).map(x => `<tr><td style="padding-left:24px">+ ${esc(x.a.name)} <span class="muted small">(${FISCAL_RULES[x.rule]})</span></td><td class="num">${money(x.pos, false)}</td></tr>`).join('')}
      ${F.manual.filter(x => num(x.amount) > 0).map(x => `<tr><td style="padding-left:24px">+ ${esc(x.desc)}</td><td class="num">${money(x.amount, false)}</td></tr>`).join('')}
      <tr class="k-sub"><td>Jumlah koreksi positif</td><td class="num">${money(F.pos, false)}</td></tr>
      ${F.auto.filter(x => x.neg).map(x => `<tr><td style="padding-left:24px">− ${esc(x.a.name)}</td><td class="num">(${money(x.neg, false)})</td></tr>`).join('')}
      ${F.manual.filter(x => num(x.amount) < 0).map(x => `<tr><td style="padding-left:24px">− ${esc(x.desc)}</td><td class="num">(${money(-x.amount, false)})</td></tr>`).join('')}
      <tr class="k-sub"><td>Jumlah koreksi negatif</td><td class="num">(${money(F.neg, false)})</td></tr>
      <tr class="k-total"><td>Penghasilan neto fiskal</td><td class="num">${money(F.fiscal, false)}</td></tr>
      <tr><td>Kompensasi kerugian</td><td class="num">(${money(F.loss, false)})</td></tr>
      <tr class="k-total"><td>Penghasilan Kena Pajak (dibulatkan ribuan)</td><td class="num">${money(F.pkp, false)}</td></tr>
      <tr><td>Peredaran bruto</td><td class="num">${money(F.gross, false)}</td></tr>
      <tr class="k-grand"><td>PPh Badan terutang<div class="muted small">${F.method}</div></td><td class="num">${money(F.tax, false)}</td></tr>
      <tr><td>Kredit pajak: PPh 23 dipotong pihak lain</td><td class="num">(${money(F.pph23, false)})</td></tr>
      <tr><td>Kredit pajak: PPh 22</td><td class="num">(${money(num(F.man.pph22), false)})</td></tr>
      <tr><td>Kredit pajak: angsuran PPh 25</td><td class="num">(${money(num(F.man.pph25), false)})</td></tr>
      <tr class="k-grand"><td>${F.due >= 0 ? 'PPh 29 kurang bayar' : 'Lebih bayar'}</td><td class="num">${money(Math.abs(F.due), false)}</td></tr>
      <tr><td class="muted">Estimasi angsuran PPh 25 tahun berikutnya / bulan</td><td class="num muted">${money(F.man.method === 'pp55' ? 0 : Math.max(0, Math.floor((F.tax - F.pph23 - num(F.man.pph22)) / 12)), false)}</td></tr>
    </table><p class="muted small">Hitungan ini membantu menyiapkan lampiran SPT Tahunan Badan (1771). Periksa kembali dengan konsultan pajak; tarif dan fasilitas mengikuti UU PPh Pasal 17, 31E, dan PP 55/2022.</p></div>
    <form class="card stack-form no-print" data-fiscal-form onsubmit="return false"><h3>Pengaturan koreksi</h3>
      <fieldset class="plain" ${admin ? '' : 'disabled'}>
      <div class="grid g2">
        ${field('Skema PPh', `<select class="input" name="method"><option value="">Tarif umum / Pasal 31E</option><option value="pp55" ${F.man.method === 'pp55' ? 'selected' : ''}>PP 55/2022 (0,5% omzet, UMKM)</option></select>`)}
        ${field('Peredaran bruto (kosong = pendapatan usaha)', `<input class="input num" type="number" step="any" name="gross" value="${num(F.man.gross) || ''}" placeholder="${round2(F.income)}">`)}
        ${field('Kompensasi kerugian tahun lalu', `<input class="input num" type="number" step="any" name="lossCF" value="${num(F.man.lossCF) || ''}">`)}
        ${field('Kredit PPh 22', `<input class="input num" type="number" step="any" name="pph22" value="${num(F.man.pph22) || ''}">`)}
        ${field('Angsuran PPh 25 dibayar', `<input class="input num" type="number" step="any" name="pph25" value="${num(F.man.pph25) || ''}">`)}
      </div>
      <h4>Aturan per akun</h4>
      ${accts.length ? '' : `<p class="muted small">Belum ada akun pendapatan/beban yang bersaldo di ${year}.</p>`}
      <table class="table compact">${accts.map(a => `<tr><td>${esc(acctLabel(a))}</td><td class="num">${money(m[a.id], false)}</td><td><select class="input" data-rule="${a.id}">${Object.entries(FISCAL_RULES).map(([k, v]) => `<option value="${k}" ${(fiscRule(rules, a)) === k ? 'selected' : ''}>${v}</option>`).join('')}</select></td></tr>`).join('')}</table>
      <h4>Koreksi manual</h4><p class="muted small">Isi positif untuk koreksi positif, negatif untuk koreksi negatif (mis. selisih penyusutan fiskal).</p>
      <div data-man>${(F.man.items || []).map(manRow).join('')}</div><button class="btn sm" type="button" data-man-add>Tambah koreksi</button>
      ${admin ? '<div class="right"><button class="btn primary" data-fiscal-save>Simpan &amp; hitung ulang</button></div>' : ''}
      </fieldset></form></div>`;
}
const manRow = (x = { desc: '', amount: '' }) => `<div class="cur-row"><input class="input" data-mdesc value="${esc(x.desc)}" placeholder="Keterangan"><input class="input num" type="number" step="any" data-mamt value="${x.amount}"><button class="icon-btn" type="button" data-man-del>${icon('trash', 15)}</button></div>`;
function bindFiscal(root) {
  const f = $('[data-fiscal-form]', root); if (!f) return;
  const year = $('[data-fiscal]', root).dataset.fiscal;
  f.addEventListener('click', async e => {
    if (e.target.closest('[data-man-add]')) $('[data-man]', f).insertAdjacentHTML('beforeend', manRow());
    const d = e.target.closest('[data-man-del]'); if (d) d.closest('.cur-row').remove();
    if (!e.target.closest('[data-fiscal-save]')) return;
    const v = formData(f), prev = DB.company;
    const rules = Object.assign({}, prev.fiscalRules || {});
    for (const s of $$('[data-rule]', f)) { if (s.value) rules[s.dataset.rule] = s.value; else delete rules[s.dataset.rule]; }
    const items = $$('.cur-row', $('[data-man]', f)).map(r => ({ desc: $('[data-mdesc]', r).value.trim(), amount: num($('[data-mamt]', r).value) })).filter(x => x.desc && x.amount);
    const manual = Object.assign({}, prev.fiscalManual || {}, { [year]: { method: v.method, gross: num(v.gross), lossCF: num(v.lossCF), pph22: num(v.pph22), pph25: num(v.pph25), items } });
    DB.company = Object.assign({}, prev, { fiscalRules: rules, fiscalManual: manual });
    try { await saveCompanySettings(); toast('Koreksi fiskal tersimpan'); refresh(); } catch (err) { DB.company = prev; toast(errMsg(err), 'err'); }
  });
}

/* ---------- Proyeksi arus kas 30/60/90 hari ---------- */
function cashForecast(days = 90) {
  const T = todayISO(), end = addDays(T, days);
  const cashAccts = DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
  const start = round2(sum(cashAccts, a => acctBalance(a.id)));
  const ev = [];
  const at = d => d < T ? T : d;
  for (const i of DB.invoices) { const b = invoiceBalance(i) * fx(i); if (b > 0.5) ev.push({ date: at(i.dueDate || i.date), kind: 'in', src: 'Piutang', label: `Faktur ${i.number} · ${partyName('customer', i.customerId)}`, amt: b, late: (i.dueDate || i.date) < T }); }
  for (const b of DB.bills) { const v = billBalance(b) * fx(b); if (v > 0.5) ev.push({ date: at(b.dueDate || b.date), kind: 'out', src: 'Utang usaha', label: `Tagihan ${b.number || ''} · ${partyName('vendor', b.vendorId)}`, amt: v, late: (b.dueDate || b.date) < T }); }
  for (const c of DB.expenseClaims) if (c.status === 'approved') ev.push({ date: T, kind: 'out', src: 'Klaim karyawan', label: `Klaim ${c.number || ''} · ${employeeName(c.employeeId)}`, amt: sum(c.lines, l => l.amount) });
  for (const r of DB.recurring) {
    if (!['invoice', 'salesReceipt', 'bill', 'expense'].includes(r.type)) continue;
    const t = r.template || {}; const isIn = ['invoice', 'salesReceipt'].includes(r.type);
    const amt = isIn ? salesTotals(t).total * fx(t) : purchaseTotals(t).payable * fx(t);
    for (const d of recurDueDates(r, end)) { const pd = ['invoice', 'bill'].includes(r.type) ? addDays(d, num(t.terms)) : d; if (pd <= end) ev.push({ date: at(pd), kind: isIn ? 'in' : 'out', src: 'Berulang', label: `${r.name || TXN_TYPES[r.type].label} (berulang)`, amt }); }
  }
  const last = DB.payruns.slice().sort((a, b) => b.period.localeCompare(a.period))[0];
  if (last) {
    const t = payrunTotals(last);
    let ym = addMonths(last.period + '-01', 1);
    while (ym <= end) {
      const pay = ym.slice(0, 8) + last.date.slice(8), dep = addMonths(ym, 1).slice(0, 8) + '10';
      if (pay >= T && pay <= end) ev.push({ date: pay, kind: 'out', src: 'Gaji', label: `Gaji ${periodLabel(ym.slice(0, 7))} (estimasi)`, amt: t.net });
      if (dep >= T && dep <= end) ev.push({ date: dep, kind: 'out', src: 'Gaji', label: `Setor BPJS & PPh 21 ${periodLabel(ym.slice(0, 7))} (estimasi)`, amt: t.employee + t.employer + t.pph21 });
      ym = addMonths(ym, 1);
    }
    const bpjs = acctBalance(sysAcct('bpjs')?.id) + acctBalance(sysAcct('pph21')?.id);
    if (bpjs > 0.5) ev.push({ date: at(addMonths(T, 1).slice(0, 8) + '10'), kind: 'out', src: 'Gaji', label: 'Setor utang BPJS & PPh 21 saat ini', amt: bpjs });
  }
  ev.sort((a, b) => a.date.localeCompare(b.date));
  return { start, ev, T, end, cashAccts };
}
REPORTS.push({ group: 'Perencanaan', items: [['cash_fc', 'Proyeksi Arus Kas', 'Perkiraan saldo kas 30/60/90 hari dari piutang, utang, transaksi berulang, dan gaji.'], ['fiscal', 'Rekonsiliasi Fiskal', 'Koreksi fiskal dan estimasi PPh Badan (buka di Pajak).']] });
Object.assign(REPORT_META, { cash_fc: { title: 'Proyeksi Arus Kas', desc: '' }, fiscal: { title: 'Rekonsiliasi Fiskal', desc: '' } });
ASOF_REPORTS.push('cash_fc');
Object.assign(REPORT_EXT, {
  cash_fc(r, { params }) {
    const days = [30, 60, 90].includes(+params.d) ? +params.d : 90;
    const F = cashForecast(days);
    const weeks = [];
    let bal = F.start;
    for (let w = 0; w < Math.ceil(days / 7); w++) {
      const from = addDays(F.T, w * 7), to = addDays(F.T, w * 7 + 6);
      const e = F.ev.filter(x => x.date >= from && x.date <= to && x.date <= F.end);
      const inn = sum(e.filter(x => x.kind === 'in'), x => x.amt), out = sum(e.filter(x => x.kind === 'out'), x => x.amt);
      bal = round2(bal + inn - out);
      weeks.push({ from, to, inn, out, bal });
    }
    const max = Math.max(1, ...weeks.map(w => Math.abs(w.bal)), Math.abs(F.start));
    const low = weeks.reduce((a, w) => w.bal < a.bal ? w : a, weeks[0] || { bal: F.start });
    const chart = `<div class="fc-chart" role="img" aria-label="Saldo kas proyeksi per minggu">${weeks.map(w => `<div class="fc-col" data-tip="${fmtDate(w.from)}–${fmtDate(w.to)}: ${money(w.bal)}"><i class="${w.bal < 0 ? 'neg' : ''}" style="height:${Math.max(2, Math.round(Math.abs(w.bal) / max * 100))}%"></i><span>${fmtDate(w.from).slice(0, 5)}</span></div>`).join('')}</div>`;
    const pick = `<div class="filters no-print" data-filters><select class="input" name="d">${[30, 60, 90].map(d => `<option value="${d}" ${d === days ? 'selected' : ''}>${d} hari</option>`).join('')}</select></div>`;
    const cols = [{ h: 'Minggu', f: w => `${fmtDate(w.from)} – ${fmtDate(w.to)}` }, { h: 'Kas masuk', cls: 'num', f: w => money(w.inn, false) }, { h: 'Kas keluar', cls: 'num', f: w => money(w.out, false) }, { h: 'Saldo akhir', cls: 'num', f: w => `<b class="${w.bal < 0 ? 'neg' : ''}">${money(w.bal, false)}</b>`, csv: w => w.bal }];
    const ecols = [{ h: 'Tanggal', f: x => fmtDate(x.date) + (x.late ? ' <span class="pill st-overdue">lewat jatuh tempo</span>' : ''), csv: x => x.date }, { h: 'Sumber', f: x => x.src }, { h: 'Keterangan', f: x => esc(x.label) }, { h: 'Masuk', cls: 'num', f: x => x.kind === 'in' ? money(x.amt, false) : '' }, { h: 'Keluar', cls: 'num', f: x => x.kind === 'out' ? money(x.amt, false) : '' }];
    r.html = pick + `<div class="stat-row"><div class="card stat"><span class="muted">Saldo kas & bank hari ini</span><b>${money(F.start)}</b></div>${[30, 60, 90].filter(d => d <= days).map(d => { const w = weeks[Math.ceil(d / 7) - 1]; return `<div class="card stat"><span class="muted">Perkiraan ${d} hari</span><b class="${w?.bal < 0 ? 'neg' : ''}">${money(w?.bal ?? F.start)}</b></div>`; }).join('')}<div class="card stat"><span class="muted">Titik terendah</span><b class="${low.bal < 0 ? 'neg' : ''}">${money(low.bal)}</b></div></div>`
      + chart + gridTable(cols, weeks) + `<h3 class="section-title">Rincian arus kas</h3>` + gridTable(ecols, F.ev.filter(x => x.date <= F.end))
      + `<p class="muted small">Piutang & utang yang sudah lewat jatuh tempo diasumsikan dibayar hari ini. Gaji diperkirakan dari penggajian terakhir.</p>`;
    r.csv = gridCSV(cols, weeks); r.sub = `${fmtDateLong(F.T)} – ${fmtDateLong(addDays(F.T, days))}`;
  },
  fiscal(r) { r.html = `<p>Rekonsiliasi fiskal tersedia di <a href="#/tax?view=fiscal">Akuntansi › Pajak › Koreksi fiskal</a>.</p>`; },
});

/* ---------- Impor data (Excel/CSV) ---------- */
const IMPORT_KINDS = {
  accounts: { label: 'Bagan akun', cols: [['code', 'Kode akun'], ['name', 'Nama akun', 1], ['type', 'Tipe / kategori akun', 1], ['desc', 'Deskripsi']] },
  customers: { label: 'Pelanggan', cols: [['name', 'Nama', 1], ['company', 'Perusahaan'], ['email', 'Email'], ['phone', 'Telepon'], ['address', 'Alamat'], ['npwp', 'NPWP'], ['nik', 'NIK'], ['terms', 'Syarat (hari)']] },
  vendors: { label: 'Pemasok', cols: [['name', 'Nama', 1], ['company', 'Perusahaan'], ['email', 'Email'], ['phone', 'Telepon'], ['address', 'Alamat'], ['npwp', 'NPWP'], ['terms', 'Syarat (hari)']] },
  items: { label: 'Produk & layanan', cols: [['name', 'Nama', 1], ['sku', 'SKU'], ['type', 'Jenis (persediaan/jasa/non)'], ['price', 'Harga jual'], ['cost', 'Harga beli'], ['qtyStart', 'Stok awal'], ['reorder', 'Stok minimum'], ['desc', 'Deskripsi'], ['coretaxCode', 'Kode Coretax'], ['unit', 'Satuan']] },
  opening: { label: 'Saldo awal akun (neraca / neraca saldo)', cols: [['acct', 'Kode atau nama akun', 1], ['debit', 'Debit'], ['credit', 'Kredit']] },
  openInvoices: { label: 'Faktur belum lunas (saldo awal piutang)', cols: [['customer', 'Pelanggan', 1], ['number', 'No. faktur'], ['date', 'Tanggal', 1], ['dueDate', 'Jatuh tempo'], ['amount', 'Sisa tagihan', 1]] },
  openBills: { label: 'Tagihan belum lunas (saldo awal utang)', cols: [['vendor', 'Pemasok', 1], ['number', 'No. tagihan'], ['date', 'Tanggal', 1], ['dueDate', 'Jatuh tempo'], ['amount', 'Sisa tagihan', 1]] },
};
let IMPORT = null, IMPORT_SRC = 'auto';
const IMPORT_SOURCES = { auto: 'Excel / lainnya', accurate: 'Accurate', jurnal: 'Jurnal.id (Mekari)', qbo: 'QuickBooks Online' };
function pageImport(params) {
  const kind = IMPORT_KINDS[params.kind] ? params.kind : 'customers';
  if (params.src && IMPORT_SOURCES[params.src]) IMPORT_SRC = params.src;
  afterRender(bindImport);
  const K = IMPORT_KINDS[kind];
  return pageHead('Impor Data') + settingsTabs('#/import') + `<div class="card import-card" data-import-kind="${kind}">
    <p class="muted">Pindahkan data dari aplikasi lain (Excel, Accurate, Jurnal, Zahir, dll.). Unggah <b>.xlsx</b> atau <b>.csv</b>; kolom dicocokkan otomatis berdasarkan judul kolom dan dapat Anda ubah sebelum diimpor.</p>
    <div class="filters" data-filters><select class="input" name="kind">${Object.entries(IMPORT_KINDS).map(([k, v]) => `<option value="${k}" ${k === kind ? 'selected' : ''}>${v.label}</option>`).join('')}</select>
      <select class="input" name="src" title="Aplikasi asal: menentukan format tanggal/angka dan pencocokan kolom">${Object.entries(IMPORT_SOURCES).map(([k, v]) => `<option value="${k}" ${k === IMPORT_SRC ? 'selected' : ''}>Dari: ${v}</option>`).join('')}</select>
      <a class="btn link" href="#/migrate">Panduan migrasi</a>
      <label class="btn primary">${icon('upload', 16)} Pilih file<input type="file" accept=".xlsx,.csv,text/csv" data-imp-file hidden></label>
      <button class="btn" data-imp-tpl>${icon('download', 16)} Unduh templat</button></div>
    ${kind === 'opening' ? `<div class="grid g3">${field('Tanggal saldo awal', `<input class="input" type="date" data-imp-date value="${addDays(todayISO().slice(0, 4) + '-01-01', -1)}">`)}</div><p class="muted small">Selisih debit/kredit dicatat ke akun <b>Ekuitas Saldo Awal</b>. Baris akun Piutang/Utang Usaha <b>dilewati</b> otomatis — impor faktur/tagihan belum lunas secara terpisah agar rincian per pelanggan/pemasok tersedia; setelah keduanya diimpor, saldo Ekuitas Saldo Awal kembali nol bila data lengkap.</p>` : ''}
    <div data-imp-map></div></div>`;
}
function importTemplate(kind) {
  const K = IMPORT_KINDS[kind];
  const sample = { accounts: ['1-1100', 'Kas Kecil', 'Kas & Bank', ''], customers: ['PT Contoh Jaya', 'PT Contoh Jaya', 'finance@contoh.co.id', '021-555123', 'Jl. Sudirman 1, Jakarta', '01.234.567.8-901.000', '', 30], vendors: ['CV Pemasok', 'CV Pemasok', 'ap@pemasok.id', '', 'Bandung', '', 30], items: ['Kursi kantor', 'KRS-01', 'persediaan', 750000, 500000, 20, 5, 'Kursi ergonomis', '000000', 'UM.0018'], opening: ['1-1100', 25000000, ''], openInvoices: ['PT Contoh Jaya', 'INV-LAMA-01', '2025-12-15', '2026-01-14', 5550000], openBills: ['CV Pemasok', 'B-77', '2025-12-20', '2026-01-19', 3300000] }[kind];
  downloadBlob(`templat-impor-${kind}.xlsx`, xlsxBlob([{ name: K.label.slice(0, 31), rows: [K.cols.map(c => c[1]), sample], bold: [0], widths: K.cols.map(() => 22) }]));
}
function bindImport(root) {
  const box = $('[data-import-kind]', root); if (!box) return;
  const kind = box.dataset.importKind, K = IMPORT_KINDS[kind];
  $('[data-imp-tpl]', box).onclick = () => importTemplate(kind);
  $('[data-imp-file]', box).addEventListener('change', async e => {
    const file = e.target.files[0]; if (!file) return;
    try {
      let rows = /\.xlsx$/i.test(file.name) ? await readXlsx(file) : (t => parseCSV(t, detectDelim(t)))(await file.text());
      rows = rows.filter(r => r.some(c => String(c).trim() !== ''));
      if (rows.length < 2) throw new Error('File kosong atau hanya berisi judul kolom');
      IMPORT = { kind, head: rows[0].map(String), rows: rows.slice(1) };
      drawImportMap(box);
    } catch (err) { toast('Gagal membaca file: ' + err.message, 'err'); }
    e.target.value = '';
  });
  if (IMPORT?.kind === kind) drawImportMap(box);
}
const detectDelim = t => { const l = t.split(/\r?\n/)[0] || ''; return (l.match(/;/g) || []).length > (l.match(/,/g) || []).length ? ';' : (l.includes('\t') ? '\t' : ','); };
const normH = s => String(s).toLowerCase().replace(/#/g, 'no').replace(/[^a-z0-9]/g, '');
/* Judul kolom ekspor Accurate, Jurnal.id, QuickBooks Online (dinormalisasi) */
const IMPORT_ALIASES = {
  name: ['nama', 'namapelanggan', 'namapemasok', 'customer', 'vendor', 'supplier', 'produk', 'item', 'namatampilan', 'displayname', 'name', 'namabarang', 'namabarangjasa', 'namaproduk', 'productservicename', 'productservice', 'namaakun', 'account', 'accountname', 'fullname'],
  company: ['perusahaan', 'namaperusahaan', 'companyname', 'company'],
  email: ['surel', 'email', 'emailaddress'],
  phone: ['telp', 'hp', 'nohp', 'telepon', 'notelepon', 'phone', 'phonenumbers', 'mobile', 'handphone', 'nohandphone'],
  address: ['alamat', 'alamatpenagihan', 'billingaddress', 'alamattagihan', 'billingstreet', 'address'],
  npwp: ['npwp', 'nonpwp', 'taxid', 'taxregistrationnumber'],
  terms: ['syaratpembayaran', 'termin', 'terms', 'paymentterms'],
  price: ['hargajual', 'harga', 'salespricerate', 'salesprice', 'price', 'rate', 'hargajualsatuan', 'unitprice'],
  cost: ['hargabeli', 'hpp', 'purchasecost', 'cost', 'hargabelisatuan', 'biaya'],
  qtyStart: ['stok', 'qty', 'stokawal', 'quantityonhand', 'qtyonhand', 'kuantitas', 'kuantitasawal'],
  sku: ['sku', 'kodebarang', 'kodeproduk', 'nobarang', 'kode', 'itemcode'],
  type: ['tipe', 'jenis', 'type', 'tipeakun', 'kategori', 'kategoriakun', 'accounttype', 'jenisbarang', 'tipebarang', 'tipepersediaan'],
  unit: ['satuan', 'unit', 'unitofmeasure'],
  desc: ['deskripsi', 'keterangan', 'description', 'salesdescription'],
  code: ['kodeakun', 'noakun', 'nomorakun', 'accountnumber', 'number', 'accountno', 'kode'],
  acct: ['kodeakun', 'akun', 'account', 'noakun', 'namaakun', 'accountnumber'],
  debit: ['debet', 'dr', 'debit', 'saldodebit', 'saldodebet'],
  credit: ['kredit', 'cr', 'credit', 'saldokredit'],
  amount: ['sisa', 'saldo', 'jumlah', 'total', 'openbalance', 'balance', 'sisatagihan', 'amountdue', 'saldoterutang', 'sisapiutang', 'sisahutang', 'sisautang'],
  number: ['nofaktur', 'nomor', 'no', 'num', 'nomortransaksi', 'notransaksi', 'invoiceno', 'billno', 'refno'],
  date: ['tanggal', 'tgl', 'date', 'tanggaltransaksi', 'transactiondate', 'tglfaktur'],
  dueDate: ['jatuhtempo', 'duedate', 'tanggaljatuhtempo', 'tgljatuhtempo'],
  customer: ['pelanggan', 'customer', 'namapelanggan', 'customername'],
  vendor: ['pemasok', 'supplier', 'vendor', 'namapemasok', 'vendorname', 'namasupplier'],
};
/* Tipe akun dari kosakata Accurate / Jurnal.id / QuickBooks → tipe BukuKas */
function mapAcctType(raw) {
  const t = normH(raw);
  if (!t) return null;
  if (ATYPE[raw]) return raw;
  const R = [
    [/^(kasbank|kasdanbank|bank|kas|cash)/, 'bank'], [/(creditcard|kartukredit)/, 'cc'],
    [/(accountsreceivable|^piutangusaha|^akunpiutang|^piutangdagang|^ar$)/, 'ar'], [/(accountspayable|^utangusaha|^hutangusaha|^akunhutang|^akunutang|^utangdagang|^hutangdagang|^ap$)/, 'ap'],
    [/(persediaan|inventory)/, 'inventory'], [/^(akumulasi|depresiasiamortisasi|depresiasidanamortisasi|accumulateddep)/, 'fa'], [/(asettetap|aktivatetap|hartatetap|fixedasset)/, 'fa'],
    [/(asetlancarlain|aktivalancarlain|othercurrentasset|piutanglain|uangmuka|biayadibayardimuka)/, 'oca'], [/(asetlain|aktivalain|otherasset)/, 'oa'],
    [/(liabilitasjangkapanjang|kewajibanjangkapanjang|utangjangkapanjang|hutangjangkapanjang|longterm)/, 'ltl'],
    [/(liabilitaslancar|kewajibanlancar|utanglancar|hutanglancar|othercurrentliab|utanglain|hutanglain|liabilit|kewajiban)/, 'ocl'],
    [/(ekuitas|modal|equity|labaditahan)/, 'equity'],
    [/(hargapokok|hpp|costofgoods|costofsales|bebanpokok)/, 'cogs'],
    [/(pendapatanlain|otherincome|pendapatandiluarusaha)/, 'oi'], [/(bebanlain|otherexpense|biayalain|bebandiluarusaha)/, 'oe'],
    [/(pendapatan|penjualan|income|revenue|sales)/, 'income'], [/(beban|biaya|expense)/, 'expense'],
  ];
  for (const [re, k] of R) if (re.test(t)) return k;
  return null;
}

function drawImportMap(box) {
  const K = IMPORT_KINDS[IMPORT.kind];
  const H = IMPORT.head.map(normH), used = new Set();
  const guess = col => { const keys = [normH(col[1]), normH(col[0]), ...(IMPORT_ALIASES[col[0]] || [])]; for (const k of keys) { const i = H.findIndex((h, j) => h === k && !used.has(j)); if (i >= 0) { used.add(i); return i; } } return -1; };
  // kolom wajib dicocokkan lebih dulu agar tidak "direbut" kolom opsional
  const order = K.cols.map((c, i) => i).sort((a, b) => (K.cols[b][2] ? 1 : 0) - (K.cols[a][2] ? 1 : 0));
  const map = []; for (const i of order) map[i] = guess(K.cols[i]);
  $('[data-imp-map]', box).innerHTML = `<h3 class="section-title">Cocokkan kolom · ${IMPORT.rows.length} baris</h3>
    <div class="grid g4">${K.cols.map((c, i) => field(c[1] + (c[2] ? ' *' : ''), `<select class="input" data-map="${c[0]}"><option value="-1">— Lewati —</option>${IMPORT.head.map((h, j) => `<option value="${j}" ${map[i] === j ? 'selected' : ''}>${esc(h)}</option>`).join('')}</select>`)).join('')}</div>
    <div data-imp-prev></div><div class="right"><button class="btn primary" data-imp-run>Impor ${IMPORT.rows.length} baris</button></div>`;
  const prev = () => { const recs = importRecords(box); $('[data-imp-prev]', box).innerHTML = `<div class="table-wrap" style="max-height:300px">${dataTable(K.cols.map(c => ({ h: c[1], f: r => esc(r[c[0]] ?? '') })).concat([{ h: '', f: r => r._err ? `<span class="neg small">${esc(r._err)}</span>` : '' }]), recs.slice(0, 50))}</div>${recs.length > 50 ? `<p class="muted small">Menampilkan 50 dari ${recs.length} baris.</p>` : ''}`; };
  box.querySelector('[data-imp-map]').addEventListener('change', prev); prev();
  $('[data-imp-run]', box).onclick = () => runImport(box);
}
function importRecords(box) {
  const K = IMPORT_KINDS[IMPORT.kind];
  const m = Object.fromEntries($$('[data-map]', box).map(s => [s.dataset.map, +s.value]));
  return IMPORT.rows.map(r => {
    const o = {};
    for (const [k] of K.cols) o[k] = m[k] >= 0 ? r[m[k]] ?? '' : '';
    for (const k of ['date', 'dueDate']) if (k in o) o[k] = normDate(o[k]);
    for (const [k, , req] of K.cols) if (req && String(o[k]).trim() === '') o._err = `${K.cols.find(c => c[0] === k)[1]} kosong`;
    if (IMPORT.kind === 'accounts' && !o._err) { const t = mapAcctType(o.type); if (t) o._type = t; else o._err = `Tipe "${o.type}" tidak dikenali`; }
    return o;
  });
}
function normDate(v) {
  if (typeof v === 'number') return excelDate(v);
  v = String(v || '').trim(); if (!v) return '';
  const m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  return parseBankDate(v, IMPORT_SRC === 'qbo' ? 'mdy' : 'dmy') || '';
}
const impNum = v => { if (typeof v === 'number') return v; const a = String(v).trim() === '' ? null : parseAmount(String(v), IMPORT_SRC === 'qbo' ? 'en' : 'id'); return a ? a.v * a.sign : 0; };
async function runImport(box) {
  const kind = IMPORT.kind;
  const recs = importRecords(box).filter(r => !r._err);
  if (!recs.length) { toast('Tidak ada baris yang valid', 'err'); return; }
  const ops = [], now = new Date().toISOString(), alloc = numberAllocator();
  const findParty = (list, name) => list.find(c => c.name.toLowerCase() === String(name).trim().toLowerCase());
  const newParties = { customers: [], vendors: [] };
  const party = (coll, name) => { let c = findParty(DB[coll], name) || findParty(newParties[coll], name); if (!c) { c = { id: uid(), name: String(name).trim(), terms: DB.company.defaultTerms, active: true, created: now }; newParties[coll].push(c); ops.push({ coll, data: c }); } return c; };
  const OPEN = sysAcct('opening')?.id;
  let skipped = 0, zero = 0;
  if (kind === 'accounts') {
    const codes = new Set(DB.accounts.map(a => String(a.code || '').toLowerCase()).filter(Boolean)), names = new Set(DB.accounts.map(a => a.name.toLowerCase()));
    for (const r of recs) {
      const code = String(r.code || '').trim(), name = String(r.name).trim();
      if ((code && codes.has(code.toLowerCase())) || names.has(name.toLowerCase())) { skipped++; continue; }
      codes.add(code.toLowerCase()); names.add(name.toLowerCase());
      ops.push({ coll: 'accounts', data: { id: uid(), code, name, type: r._type, desc: String(r.desc || ''), active: true } });
    }
  } else if (kind === 'customers' || kind === 'vendors') {
    for (const r of recs) {
      if (findParty(DB[kind], r.name)) { skipped++; continue; }
      ops.push({ coll: kind, data: { id: uid(), created: now, active: true, name: String(r.name).trim(), company: String(r.company || ''), email: String(r.email || ''), phone: String(r.phone || ''), address: String(r.address || ''), npwp: String(r.npwp || ''), nik: String(r.nik || ''), terms: r.terms === '' ? DB.company.defaultTerms : num(r.terms) } });
    }
  } else if (kind === 'items') {
    for (const r of recs) {
      if (DB.items.some(i => i.name.toLowerCase() === String(r.name).trim().toLowerCase() || (r.sku && i.sku === String(r.sku)))) { skipped++; continue; }
      const t = normH(r.type); const type = /^(jasa|service|layanan)/.test(t) ? 'service' : /^(non)/.test(t) ? 'noninventory' : (t || num(r.qtyStart)) ? 'inventory' : 'service';
      ops.push({ coll: 'items', data: { id: uid(), name: String(r.name).trim(), sku: String(r.sku || ''), type, desc: String(r.desc || ''), price: impNum(r.price), cost: impNum(r.cost), qtyStart: type === 'inventory' ? impNum(r.qtyStart) : 0, reorder: impNum(r.reorder), incomeAcct: sysAcct('income')?.id, expenseAcct: type === 'service' ? sysAcct('cogs')?.id : sysAcct('cogs')?.id, taxable: true, active: true, coretaxCode: String(r.coretaxCode || ''), unit: String(r.unit || '') } });
    }
  } else if (kind === 'opening') {
    const date = $('[data-imp-date]', box).value;
    const lines = [];
    for (const r of recs) {
      const key = String(r.acct).trim().toLowerCase();
      if (/^(total|jumlah|grand ?total|saldo akhir)\b/.test(key)) continue;
      const find = k => DB.accounts.find(x => (x.code && String(x.code).toLowerCase() === k) || x.name.toLowerCase() === k);
      // "1-1100 Kas" / "1100 · Kas" / "Kas (1-1100)"
      const a = find(key) || find(key.split(/[\s·:-]+(?=\D)/)[0].trim()) || find(key.replace(/^[\d.\-]+\s*[·:-]?\s*/, '')) || find((key.match(/\(([^)]+)\)\s*$/) || [])[1] || '') || find(key.replace(/\s*\([^)]*\)\s*$/, ''));
      if (!a) { toast(`Akun "${r.acct}" tidak ditemukan`, 'err'); return; }
      if (['ar', 'ap'].includes(a.type) || ['ar', 'ap'].includes(a.sys)) { skipped++; continue; }
      const dr = impNum(r.debit), cr = impNum(r.credit);
      if (dr || cr) lines.push({ acct: a.id, debit: dr, credit: cr, desc: 'Saldo awal' });
    }
    const diff = round2(sum(lines, l => l.debit) - sum(lines, l => l.credit));
    if (diff) lines.push({ acct: OPEN, debit: diff < 0 ? -diff : 0, credit: diff > 0 ? diff : 0, desc: 'Penyeimbang saldo awal' });
    if (!await closeGuard([date])) return;
    ops.push({ coll: 'journals', data: { id: uid(), created: now, number: alloc('journal'), date, memo: 'Saldo awal (impor)', lines } });
  } else {
    const isInv = kind === 'openInvoices';
    if (!await closeGuard(recs.map(r => r.date))) return;
    for (const r of recs) {
      const c = party(isInv ? 'customers' : 'vendors', isInv ? r.customer : r.vendor), amt = impNum(r.amount);
      if (!(amt > 0)) { zero++; continue; }
      const base = { id: uid(), created: now, date: r.date, dueDate: r.dueDate || r.date, terms: 0, memo: 'Saldo awal (impor)', taxRate: 0, discountPct: 0, currency: HOME_CUR, fxRate: 1 };
      if (isInv) ops.push({ coll: 'invoices', data: Object.assign(base, { number: String(r.number || '') || alloc('invoice'), customerId: c.id, billAddr: c.address || '', email: c.email || '', note: '', lines: [{ desc: 'Saldo awal piutang' + (r.number ? ' ' + r.number : ''), qty: 1, rate: amt, taxable: false, incAcct: OPEN }] }) });
      else ops.push({ coll: 'bills', data: Object.assign(base, { number: String(r.number || ''), vendorId: c.id, lines: [{ acct: OPEN, desc: 'Saldo awal utang' + (r.number ? ' ' + r.number : ''), qty: 1, rate: amt }], approval: { status: 'approved', by: 'Impor saldo awal', at: now } }) });
    }
  }
  const why = [skipped && (kind === 'opening' ? `${skipped} baris piutang/utang usaha` : `${skipped} baris sudah ada`), zero && `${zero} baris bernilai nol`].filter(Boolean).join(', ');
  if (!ops.length) { toast(`Tidak ada data baru${why ? ` (${why})` : ''}`, 'err'); return; }
  if (!await confirmDialog(`Impor ${ops.length} catatan${why ? ` (dilewati: ${why})` : ''}?`, { okText: 'Impor' })) return;
  try {
    for (let i = 0; i < ops.length; i += 400) await commitBatch(ops.slice(i, i + 400), `Impor ${IMPORT_KINDS[kind].label}`);
  } catch (e) { toast(errMsg(e), 'err'); return; }
  IMPORT = null; toast(`Impor selesai: ${ops.length} catatan`); refresh();
}

/* ---------- Integrasi: pembayaran online, API key, webhook ---------- */
function pageIntegrations() {
  if (!isRemote() || !can('admin')) return pageHead('Integrasi') + settingsTabs('#/integrations') + `<div class="empty">Integrasi tersedia untuk admin saat aplikasi dijalankan dengan server.</div>`;
  afterRender(bindIntegrations);
  return pageHead('Integrasi &amp; Pembayaran Online') + settingsTabs('#/integrations') + `<div class="settings-grid">
    <form class="card stack-form" data-gw onsubmit="return false"><h3>Pembayaran online (QRIS / Virtual Account)</h3>
      <p class="muted small">Pelanggan dapat membayar faktur lewat tombol <b>Bayar sekarang</b> di tautan faktur. Pembayaran yang berhasil otomatis dicatat sebagai <i>Terima pembayaran</i>.</p>
      ${field('Penyedia', `<select class="input" name="provider"><option value="">Nonaktif</option><option value="xendit">Xendit (Invoice API)</option><option value="midtrans">Midtrans (Snap)</option></select>`)}
      ${field('Mode', `<select class="input" name="mode"><option value="sandbox">Sandbox (uji coba)</option><option value="production">Produksi</option></select>`)}
      ${field('Secret / Server key', `<input class="input" type="password" name="secretKey" autocomplete="off" placeholder="xnd_… / SB-Mid-server-…">`)}
      ${field('Token verifikasi callback (Xendit)', `<input class="input" type="password" name="callbackToken" autocomplete="off">`)}
      ${field('Setor ke akun', `<select class="input" name="depositAcct">${acctOptions(firstBank(), isPayAcct, null)}</select>`)}
      <div class="muted small" data-gw-hint></div>
      <div class="muted small">URL callback/notifikasi untuk dasbor penyedia: <code data-gw-url></code></div>
      <div class="right"><button class="btn primary" data-gw-save>Simpan</button></div></form>
    <div class="stack">
      <div class="card"><h3>API key</h3><p class="muted small">Untuk menghubungkan aplikasi lain (toko online, marketplace, kasir). Kirim header <code>Authorization: Bearer bk_…</code>. Key hanya ditampilkan sekali saat dibuat.</p>
        <div data-keys></div><button class="btn sm" data-key-new>${icon('plus', 14)} Buat API key</button></div>
      <div class="card"><h3>Webhook keluar</h3><p class="muted small">BukuKas mengirim POST JSON ke URL Anda saat data berubah, ditandatangani header <code>X-BukuKas-Signature: sha256=HMAC(body, secret)</code>.</p>
        <div data-hooks></div><button class="btn sm" data-hook-new>${icon('plus', 14)} Tambah webhook</button></div>
      <div class="card"><h3>Impor pesanan marketplace</h3><p class="muted small">Kirim pesanan yang sudah dibayar dari Tokopedia, Shopee, toko online, dll. (melalui skrip/middleware Anda) ke:</p>
        <pre class="code">POST ${location.origin}/api/integrations/sales
Authorization: Bearer bk_…
{ "externalId": "SHP-240001", "channel": "Shopee",
  "date": "2026-01-15", "customer": "Pembeli Shopee",
  "depositAcct": "1-1100", "fee": 4500, "feeAcct": "6-6900",
  "lines": [{ "sku": "KRS-01", "qty": 2, "price": 750000 }] }</pre>
        <p class="muted small">Pesanan dengan <code>externalId</code> yang sama tidak dicatat dua kali. Produk dicocokkan berdasarkan SKU; potongan marketplace dicatat sebagai beban.</p></div>
      ${typeof bankFeedCard === 'function' ? bankFeedCard() : ''}
      ${typeof waSettingsCard === 'function' ? waSettingsCard() : ''}
    </div></div>`;
}
async function bindIntegrations(root) {
  const f = $('[data-gw]', root); if (!f) return;
  $('[data-gw-url]', f).textContent = location.origin + '/api/pay/callback/<penyedia>';
  try {
    const { gateway } = await apiFetch('GET', '/integrations/gateway');
    f.provider.value = gateway.provider || ''; f.mode.value = gateway.mode || 'sandbox'; if (gateway.depositAcct) f.depositAcct.value = gateway.depositAcct;
    $('[data-gw-hint]', f).textContent = gateway.hasSecret ? 'Secret key tersimpan; kosongkan jika tidak diubah.' : '';
    $('[data-gw-url]', f).textContent = location.origin + '/api/pay/callback/' + (gateway.provider || '<penyedia>');
  } catch (e) { toast(errMsg(e), 'err'); }
  $('[data-gw-save]', f).onclick = async e => { const d = formData(f); e.target.disabled = true; try { await apiFetch('PUT', '/integrations/gateway', { provider: d.provider, mode: d.mode, secretKey: d.secretKey || undefined, callbackToken: d.callbackToken || undefined, depositAcct: d.depositAcct }); toast('Pengaturan pembayaran tersimpan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } finally { e.target.disabled = false; } };
  const drawKeys = async () => {
    const { keys } = await apiFetch('GET', '/integrations/keys');
    $('[data-keys]', root).innerHTML = keys.length ? `<table class="table compact">${keys.map(k => `<tr><td><b>${esc(k.name)}</b><div class="muted small">${esc(k.prefix)}… · ${k.role === 'viewer' ? 'Hanya baca' : 'Baca & tulis'}</div></td><td class="muted small">${k.lastUsed ? 'Dipakai ' + new Date(k.lastUsed).toLocaleString('id-ID') : 'Belum dipakai'}</td><td class="right"><button class="btn sm ghost danger-text" data-key-del="${k.id}">Cabut</button></td></tr>`).join('')}</table>` : '<p class="muted">Belum ada API key.</p>';
  };
  const drawHooks = async () => {
    const { hooks } = await apiFetch('GET', '/integrations/webhooks');
    $('[data-hooks]', root).innerHTML = hooks.length ? `<table class="table compact">${hooks.map(h => `<tr><td><b>${esc(h.url)}</b><div class="muted small">${esc(h.events.join(', ') || 'semua')} ${h.lastStatus ? '· terakhir: ' + esc(String(h.lastStatus)) : ''}</div></td><td class="right"><button class="btn sm ghost" data-hook-test="${h.id}">Uji</button><button class="btn sm ghost danger-text" data-hook-del="${h.id}">Hapus</button></td></tr>`).join('')}</table>` : '<p class="muted">Belum ada webhook.</p>';
  };
  try { await drawKeys(); await drawHooks(); } catch (e) { toast(errMsg(e), 'err'); }
  root.addEventListener('click', async e => {
    let el;
    try {
      if (e.target.closest('[data-key-new]')) {
        const name = await promptDialog('Nama API key (mis. "Toko online"):', { title: 'API key baru' }); if (!name) return;
        const write = await confirmDialog('Izinkan key ini menulis data (mencatat penjualan, membuat pelanggan)? Pilih Batal untuk akses hanya-baca.', { okText: 'Baca & tulis', cancelText: 'Hanya baca' });
        const r = await apiFetch('POST', '/integrations/keys', { name, role: write ? 'editor' : 'viewer' });
        openModal({ title: 'API key dibuat', size: 'md', body: `<p>Salin dan simpan key ini sekarang — tidak akan ditampilkan lagi.</p><pre class="code" style="user-select:all">${esc(r.key)}</pre>`, footer: '<button class="btn primary" data-close>Selesai</button>' });
        await drawKeys();
      } else if ((el = e.target.closest('[data-key-del]'))) {
        if (!await confirmDialog('Cabut API key ini? Aplikasi yang memakainya akan berhenti terhubung.', { okText: 'Cabut', danger: true })) return;
        await apiFetch('DELETE', '/integrations/keys/' + el.dataset.keyDel); await drawKeys();
      } else if (e.target.closest('[data-hook-new]')) {
        const url = await promptDialog('URL tujuan (https://…):', { title: 'Webhook baru' }); if (!url) return;
        const ev = await promptDialog('Koleksi yang dipantau, pisahkan koma (kosong = semua). Contoh: invoices, payments', { title: 'Peristiwa', value: 'invoices, payments' });
        const r = await apiFetch('POST', '/integrations/webhooks', { url, events: String(ev || '').split(/[,\s]+/).filter(Boolean) });
        openModal({ title: 'Webhook ditambahkan', size: 'md', body: `<p>Secret penanda tangan (simpan untuk verifikasi):</p><pre class="code" style="user-select:all">${esc(r.secret)}</pre>`, footer: '<button class="btn primary" data-close>Selesai</button>' });
        await drawHooks();
      } else if ((el = e.target.closest('[data-hook-del]'))) { await apiFetch('DELETE', '/integrations/webhooks/' + el.dataset.hookDel); await drawHooks(); }
      else if ((el = e.target.closest('[data-hook-test]'))) { const r = await apiFetch('POST', `/integrations/webhooks/${el.dataset.hookTest}/test`); toast('Respons: ' + r.status, r.ok ? undefined : 'err'); await drawHooks(); }
    } catch (err) { toast(errMsg(err), 'err'); }
  });
}

/* ---------- Laporan terjadwal via email ---------- */
async function openReportSchedule(key) {
  let list = [];
  try { list = (await apiFetch('GET', '/reports/schedules')).schedules; } catch (e) { toast(errMsg(e), 'err'); return; }
  const mine = list.filter(s => s.key === key);
  const row = s => `<tr><td>${{ daily: 'Harian', weekly: 'Mingguan (Senin)', monthly: 'Bulanan (tgl 1)' }[s.freq]}</td><td>${esc(PERIODS[s.p] || s.p)}</td><td>${esc(s.to.join(', '))}</td><td class="muted small">${s.lastSent ? 'Terkirim ' + fmtDate(s.lastSent.slice(0, 10)) : ''}</td><td><button class="icon-btn" data-sch-del="${s.id}">${icon('trash', 15)}</button></td></tr>`;
  const m = openModal({ title: 'Jadwalkan email · ' + esc(REPORT_META[key].title), size: 'lg', body: `${mine.length ? `<table class="table compact">${mine.map(row).join('')}</table>` : '<p class="muted">Belum ada jadwal untuk laporan ini.</p>'}
    <form onsubmit="return false" class="grid g3" style="margin-top:12px">
      ${field('Frekuensi', `<select class="input" name="freq"><option value="monthly">Bulanan (tgl 1)</option><option value="weekly">Mingguan (Senin)</option><option value="daily">Harian</option></select>`)}
      ${field('Periode laporan', `<select class="input" name="p">${['last_month', 'this_month', 'this_year', 'last30', 'today'].map(k => `<option value="${k}">${PERIODS[k] || 'Hari ini'}</option>`).join('')}</select>`)}
      ${field('Kirim ke (pisahkan koma)', `<input class="input" name="to" value="${esc(API.user?.email || '')}">`)}
    </form><p class="muted small">Laporan dikirim otomatis oleh server pukul 07.00 sesuai jadwal, dalam format HTML di badan email.</p>`,
    footer: `<button class="btn" data-close>Tutup</button><button class="btn primary" data-ok>Tambah jadwal</button>` });
  m.el.addEventListener('click', async e => { const d = e.target.closest('[data-sch-del]'); if (!d) return; try { await apiFetch('DELETE', '/reports/schedules/' + d.dataset.schDel); toast('Jadwal dihapus'); m.close(); } catch (err) { toast(errMsg(err), 'err'); } });
  $('[data-ok]', m.el).onclick = async () => {
    const d = formData($('form', m.el));
    const to = d.to.split(/[,;\s]+/).filter(Boolean);
    if (!to.length) { toast('Isi alamat email', 'err'); return; }
    try { await apiFetch('POST', '/reports/schedules', { key, freq: d.freq, p: d.p, to }); toast('Jadwal laporan tersimpan'); m.close(); } catch (err) { toast(errMsg(err), 'err'); }
  };
}

/* ---------- Riwayat perubahan dokumen ---------- */
async function openHistory(coll, id) {
  if (!isRemote()) { toast('Riwayat perubahan tersedia saat aplikasi dijalankan dengan server', 'err'); return; }
  let hist;
  try { hist = (await apiFetch('GET', `/history/${coll}/${id}`)).history; } catch (e) { toast(errMsg(e), 'err'); return; }
  const label = { lines: 'Baris', date: 'Tanggal', dueDate: 'Jatuh tempo', customerId: 'Pelanggan', vendorId: 'Pemasok', number: 'Nomor', memo: 'Memo', note: 'Catatan', taxRate: 'Tarif pajak', discountPct: 'Diskon', status: 'Status', applied: 'Penerapan', amount: 'Jumlah', attachments: 'Lampiran', approval: 'Persetujuan', terms: 'Syarat' };
  const show = v => v == null || v === '' ? '<span class="muted">—</span>' : typeof v === 'object' ? `<code class="small">${esc(JSON.stringify(v).slice(0, 300))}</code>` : esc(String(v));
  const diff = (a, b, action) => {
    if (!a) return action === 'create' ? '<span class="muted">Dibuat</span>' : '<span class="muted">Diubah — versi sebelumnya tidak tercatat (data dibuat lewat impor/data contoh sebelum riwayat tersedia)</span>';
    if (!b) return '<span class="neg">Dihapus</span>';
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => !['updatedAt', 'rev', 'created'].includes(k) && JSON.stringify(a[k]) !== JSON.stringify(b[k]));
    if (!keys.length) return '<span class="muted">Tidak ada perubahan isi</span>';
    return `<table class="table compact diff">${keys.map(k => `<tr><td>${esc(label[k] || k)}</td><td class="del">${show(a[k])}</td><td class="add">${show(b[k])}</td></tr>`).join('')}</table>`;
  };
  const rows = hist.map((h, i) => `<div class="hist-item"><div><b>${esc(h.userName || 'Sistem')}</b> <span class="muted small">${new Date(h.at).toLocaleString('id-ID')}</span>${h.action === 'delete' ? ' <span class="pill st-overdue">hapus</span>' : ''}</div>${diff(hist[i + 1]?.data || null, h.action === 'delete' ? null : h.data, h.action)}</div>`);
  openModal({ title: 'Riwayat perubahan', size: 'lg', body: rows.join('') || '<p class="muted">Belum ada riwayat.</p>', footer: '<button class="btn primary" data-close>Tutup</button>' });
}

/* ---------- Autentikasi dua langkah (TOTP) di halaman profil ---------- */
function twoFACard() {
  if (!isRemote()) return '';
  const on = !!API.user?.totp;
  return `<div class="card" data-2fa><h3>${icon('lock', 18)} Verifikasi dua langkah</h3>
    <p class="muted small">Lindungi akun dengan kode 6 digit dari aplikasi autentikator (Google Authenticator, Microsoft Authenticator, Authy, 1Password).</p>
    <p>Status: <b>${on ? 'Aktif' : 'Tidak aktif'}</b></p>
    ${on ? `<p class="small muted">Kode cadangan tersisa: <b>${API.user?.backupLeft ?? 0}</b> dari 10 — dipakai bila ponsel hilang.</p>` : ''}
    <div data-2fa-body>${on ? '<button class="btn" data-2fa-codes>Buat kode cadangan baru</button> <button class="btn danger" data-2fa-off>Nonaktifkan</button>' : '<button class="btn primary" data-2fa-setup>Aktifkan</button>'}</div></div>`;
}
function showBackupCodes(codes) {
  const txt = codes.join('\n');
  const m = openModal({ title: 'Kode cadangan', size: 'sm', body: `<p class="small">Simpan kode berikut di tempat aman. Masing-masing hanya bisa dipakai <b>sekali</b> untuk masuk bila aplikasi autentikator tidak tersedia. Kode tidak akan ditampilkan lagi.</p>
    <div class="backup-codes">${codes.map(c => `<code>${esc(c)}</code>`).join('')}</div>`,
    footer: `<button class="btn" data-copy>Salin</button><button class="btn" data-dl>Unduh .txt</button><button class="btn primary" data-close>Sudah saya simpan</button>` });
  $('[data-copy]', m.el).onclick = () => navigator.clipboard?.writeText(txt).then(() => toast('Disalin'));
  $('[data-dl]', m.el).onclick = () => download('bukukas-kode-cadangan.txt', txt + '\n', 'text/plain');
}
function bind2FA(root) {
  const c = $('[data-2fa]', root); if (!c) return;
  c.addEventListener('click', async e => {
    try {
      if (e.target.closest('[data-2fa-setup]')) {
        const r = await apiFetch('POST', '/me/2fa/setup');
        let qr = ''; try { qr = QR.svg(r.uri, 4, 4); } catch (_) {}
        $('[data-2fa-body]', c).innerHTML = `${qr ? `<div class="qr-box">${qr}</div>` : ''}<ol class="small"><li>Pindai kode QR di atas dengan aplikasi autentikator — atau pilih <b>Tambah akun › Masukkan kunci</b>, atau buka tautan berikut di ponsel: <a href="${esc(r.uri)}">${esc(r.uri.slice(0, 40))}…</a></li><li>Kunci: <code style="user-select:all;font-size:15px">${esc(r.secret.replace(/(.{4})/g, '$1 ').trim())}</code> (berbasis waktu, 6 digit)</li><li>Masukkan kode yang muncul:</li></ol>
          <div class="input-group"><input class="input" data-2fa-code inputmode="numeric" maxlength="6" placeholder="123456"><button class="btn primary" data-2fa-enable>Verifikasi &amp; aktifkan</button></div>`;
        $('[data-2fa-code]', c).focus();
      } else if (e.target.closest('[data-2fa-enable]')) {
        const r = await apiFetch('POST', '/me/2fa/enable', { code: $('[data-2fa-code]', c).value.trim() });
        API.user.totp = true; API.user.backupLeft = (r.backupCodes || []).length; toast('Verifikasi dua langkah aktif'); refresh();
        if (r.backupCodes) showBackupCodes(r.backupCodes);
      } else if (e.target.closest('[data-2fa-codes]')) {
        const code = await promptDialog('Masukkan kode autentikator saat ini. Kode cadangan lama tidak berlaku lagi.', { title: 'Kode cadangan baru' }); if (!code) return;
        const r = await apiFetch('POST', '/me/2fa/backup-codes', { code }); API.user.backupLeft = r.backupCodes.length; refresh(); showBackupCodes(r.backupCodes);
      } else if (e.target.closest('[data-2fa-off]')) {
        const code = await promptDialog('Masukkan kode autentikator saat ini untuk menonaktifkan:', { title: 'Nonaktifkan 2FA' }); if (!code) return;
        await apiFetch('POST', '/me/2fa/disable', { code }); API.user.totp = false; toast('Verifikasi dua langkah dinonaktifkan'); refresh();
      }
    } catch (err) { toast(errMsg(err), 'err'); }
  });
}

/* ---------- PWA & foto struk cepat ---------- */
if ('serviceWorker' in navigator && location.protocol !== 'file:') window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
function quickReceipt() {
  if (!can('write')) { toast('Peran Anda hanya dapat melihat data', 'err'); return; }
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = 'image/*'; inp.capture = 'environment';
  inp.onchange = async () => {
    const file = inp.files[0]; if (!file) return;
    let att;
    try { const small = await shrinkPhoto(file); toast('Mengunggah foto…'); att = await uploadFile(small); } catch (e) { toast(errMsg(e), 'err'); return; }
    const myEmp = DB.employees.find(x => x.email && x.email === API.user?.email);
    if (myEmp && !can('admin')) return openClaimForm(null, { employeeId: myEmp.id, attachments: [att] });
    openTxn('expense', null, { _doc: { date: todayISO(), payAcct: firstBank(), lines: [{ acct: '', desc: 'Struk ' + fmtDate(todayISO()), qty: 1, rate: 0 }], attachments: [att], memo: '' } });
  };
  inp.click();
}
/* Perkecil foto ponsel (± 4 MB) menjadi JPEG ±1600px agar cepat diunggah */
async function shrinkPhoto(file) {
  if (!/^image\//.test(file.type) || file.size < 600000) return file;
  const url = await resizeImage(file, 1600, 1600);
  const bin = atob(url.split(',')[1]), u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return new File([u8], file.name.replace(/\.\w+$/, '') + (url.startsWith('data:image/png') ? '.png' : '.jpg'), { type: url.slice(5, url.indexOf(';')) });
}
