'use strict';
/* =========================================================
   Dasbor
   ========================================================= */
const C_INCOME = 'var(--series-1)', C_EXPENSE = 'var(--series-2)';

function pageDashboard(params) {
  const period = params.p || 'this_year';
  const { from, to } = periodRange(period);
  const pl = plSummary(from, to);
  const T = todayISO();
  const invs = DB.invoices.map(i => docStatus('invoice', i));
  const overdue = sum(invs.filter(s => s.key === 'overdue'), s => s.bal * s.rate);
  const openAmt = sum(invs.filter(s => ['open', 'partial'].includes(s.key)), s => s.bal * s.rate);
  const paid30 = sum(DB.payments.filter(p => p.date >= addDays(T, -29) && p.date <= T), p => paymentAmount(p) * fx(p));
  const bills = DB.bills.map(b => docStatus('bill', b));
  const bOver = sum(bills.filter(s => s.key === 'overdue'), s => s.bal * s.rate);
  const bOpen = sum(bills.filter(s => ['open', 'partial'].includes(s.key)), s => s.bal * s.rate);
  const banks = DB.accounts.filter(a => isPayAcct(a) && a.active !== false);
  const totalExp = pl.cogs + pl.expense + pl.oe;
  const greet = (() => { const h = new Date().getHours(); return h < 11 ? 'Selamat pagi' : h < 15 ? 'Selamat siang' : h < 19 ? 'Selamat sore' : 'Selamat malam'; })();

  // Data grafik bulanan (6 bulan terakhir)
  const months = [];
  for (let i = 5; i >= 0; i--) {
    const s = addMonths(T, -i), e = monthEnd(s);
    const r = plSummary(s, e);
    months.push({ label: MONTHS[+s.slice(5, 7) - 1] + ' ' + s.slice(2, 4), inc: r.income + r.oi, exp: r.cogs + r.expense + r.oe });
  }
  // Rincian beban
  const bal = balancesMap(from, to);
  const expAccts = DB.accounts.filter(a => ['cogs', 'expense', 'oe'].includes(a.type)).map(a => ({ a, v: bal[a.id] })).filter(x => x.v > 0).sort((x, y) => y.v - x.v);
  const topExp = expAccts.slice(0, 6);
  const otherExp = sum(expAccts.slice(6), x => x.v);
  if (otherExp > 0) topExp.push({ a: { name: 'Lainnya' }, v: otherExp });
  const maxExp = Math.max(1, ...topExp.map(x => x.v));

  const recent = allTxns().slice(0, 8);

  return `
  ${pageHead(`${greet}! 👋`, `${can('write') ? `<button class="btn" data-quick-receipt title="Foto struk lalu catat sebagai pengeluaran">${icon('camera', 16)} Foto struk</button>` : ''}<div class="inline-field"><span class="muted">Periode</span>${periodSelect('p', period, ['this_month', 'last_month', 'last30', 'this_quarter', 'this_year', 'last_year', 'last12'])}</div>`, esc(DB.company.name))}
  <div class="quick">
    <button class="qbtn" data-new="invoice">${icon('sales')}<span>Buat faktur</span></button>
    <button class="qbtn" data-new="payment">${icon('bank')}<span>Terima pembayaran</span></button>
    <button class="qbtn" data-new="expense">${icon('expense')}<span>Catat pengeluaran</span></button>
    <button class="qbtn" data-new="bill">${icon('tax')}<span>Input tagihan</span></button>
    <button class="qbtn" data-new="customer">${icon('people')}<span>Tambah pelanggan</span></button>
    <a class="qbtn" href="#/reports">${icon('chart')}<span>Lihat laporan</span></a>
  </div>
  ${todoCard()}
  <div class="dash-grid">
    <section class="card">
      <div class="card-head"><h3>Laba &amp; Rugi</h3><span class="muted">${PERIODS[period]}</span></div>
      <div class="hero"><span class="muted">Laba bersih</span><strong class="${pl.net < 0 ? 'neg' : ''}">${money(pl.net)}</strong></div>
      <div class="hbars">
        ${hbar('Pendapatan', pl.income + pl.oi, Math.max(pl.income + pl.oi, totalExp), C_INCOME)}
        ${hbar('Beban', totalExp, Math.max(pl.income + pl.oi, totalExp), C_EXPENSE)}
      </div>
      <a class="card-link" href="#/report/pl?p=${period}">Lihat laporan Laba Rugi →</a>
    </section>
    <section class="card">
      <div class="card-head"><h3>Faktur</h3><span class="muted">Belum dibayar ${money(overdue + openAmt)}</span></div>
      ${moneyBar([
        { label: 'Jatuh tempo', v: overdue, c: 'var(--st-overdue)', href: '#/invoices?status=overdue' },
        { label: 'Belum jatuh tempo', v: openAmt, c: 'var(--st-open)', href: '#/invoices?status=open' },
      ])}
      <div class="sep"></div>
      <div class="card-head"><span class="muted">Dibayar 30 hari terakhir</span></div>
      ${moneyBar([{ label: 'Diterima', v: paid30, c: 'var(--st-paid)', href: '#/sales?type=payment' }])}
    </section>
    <section class="card">
      <div class="card-head"><h3>Tagihan</h3><span class="muted">Belum dibayar ${money(bOver + bOpen)}</span></div>
      ${moneyBar([
        { label: 'Jatuh tempo', v: bOver, c: 'var(--st-overdue)', href: '#/expenses?type=bill&status=overdue' },
        { label: 'Belum jatuh tempo', v: bOpen, c: 'var(--st-open)', href: '#/expenses?type=bill&status=open' },
      ])}
      <div class="sep"></div>
      <div class="kpis">
        <div><span class="muted">Piutang usaha</span><b>${money(acctBalance(sysAcct('ar').id))}</b></div>
        <div><span class="muted">Utang usaha</span><b>${money(acctBalance(sysAcct('ap').id))}</b></div>
      </div>
    </section>
    <section class="card span2">
      <div class="card-head"><h3>Pendapatan vs Beban</h3><span class="muted">6 bulan terakhir</span></div>
      <div class="legend"><span><i style="background:${C_INCOME}"></i>Pendapatan</span><span><i style="background:${C_EXPENSE}"></i>Beban</span></div>
      ${barChart(months)}
      <details class="table-view"><summary>Tampilkan sebagai tabel</summary>
        ${dataTable([{ h: 'Bulan', f: r => r.label }, { h: 'Pendapatan', cls: 'num', f: r => money(r.inc) }, { h: 'Beban', cls: 'num', f: r => money(r.exp) }, { h: 'Laba', cls: 'num', f: r => money(r.inc - r.exp) }], months)}
      </details>
    </section>
    <section class="card">
      <div class="card-head"><h3>Akun Bank</h3><a href="#/banking" class="muted">Ke perbankan →</a></div>
      <ul class="bank-list">${banks.map(a => { const b = acctBalance(a.id); return `<li><a href="#/banking?acct=${a.id}"><span>${esc(a.name)}<small>${ATYPE[a.type].label}</small></span><b class="${b < 0 ? 'neg' : ''}">${money(b)}</b></a></li>`; }).join('')}</ul>
    </section>
    <section class="card">
      <div class="card-head"><h3>Beban</h3><span class="muted">${PERIODS[period]}</span></div>
      <div class="hero"><span class="muted">Total beban</span><strong>${money(totalExp)}</strong></div>
      <div class="hbars">${topExp.length ? topExp.map(x => hbar(x.a.name, x.v, maxExp, 'var(--seq-1)')).join('') : '<div class="empty sm">Belum ada beban pada periode ini.</div>'}</div>
    </section>
    <section class="card span2">
      <div class="card-head"><h3>Transaksi terbaru</h3><a href="#/sales" class="muted">Semua penjualan →</a></div>
      ${dataTable([
        { h: 'Tanggal', f: t => fmtDate(t.date) }, { h: 'Jenis', f: t => txnLink(t) }, { h: 'Nama', f: t => esc(t.party) },
        { h: 'Total', cls: 'num', f: t => money(t.total) }, { h: 'Status', f: t => statusPill(t.status) }
      ], recent)}
    </section>
  </div>`;
}
/* Hal-hal yang perlu ditindaklanjuti */
function todoCard() {
  const T = todayISO(), items = [];
  for (const r of recurringDueReminders()) items.push(`${icon('repeat', 16)} <span>Transaksi berulang <b>${esc(r.name)}</b> jatuh tempo ${fmtDate(r.nextDate)}</span><button class="btn sm" data-recur-run="${r.id}">Buat sekarang</button>`);
  const expiring = DB.estimates.filter(e => (e.status || 'pending') === 'pending' && e.expiryDate && e.expiryDate >= T && e.expiryDate <= addDays(T, 3));
  if (expiring.length) items.push(`${icon('sales', 16)} <span><b>${expiring.length} penawaran</b> akan kedaluwarsa dalam 3 hari</span><a class="btn sm" href="#/estimates?status=est-pending">Lihat</a>`);
  const accepted = DB.estimates.filter(e => e.status === 'accepted');
  if (accepted.length) items.push(`${icon('sales', 16)} <span><b>${accepted.length} penawaran diterima</b> belum dijadikan faktur</span><a class="btn sm" href="#/estimates?status=est-accepted">Lihat</a>`);
  const latePO = DB.purchaseOrders.filter(p => p.status !== 'closed' && p.dueDate && p.dueDate < T);
  if (latePO.length) items.push(`${icon('box', 16)} <span><b>${latePO.length} pesanan pembelian</b> melewati tanggal kirim</span><a class="btn sm" href="#/purchase-orders?status=open">Lihat</a>`);
  const dep = DB.assets.length ? depreciationOps(ym(addMonths(T, -1))).length : 0;
  if (dep) items.push(`${icon('book', 16)} <span>Penyusutan <b>${dep} bulan</b> belum dijurnal</span><button class="btn sm" data-dep-run>Catat</button>`);
  const rem = nsfpRemaining();
  if (rem != null && rem <= 10) items.push(`${icon('tax', 16)} <span>Sisa jatah NSFP tinggal <b>${rem}</b> nomor</span><a class="btn sm" href="#/settings">Atur</a>`);
  const pphDue = Object.keys(PPH_TYPES).map(k => sysAcct(k)).filter(a => a && acctBalance(a.id) > 0);
  if (pphDue.length && +T.slice(8) >= 5 && +T.slice(8) <= 15) items.push(`${icon('tax', 16)} <span>Ada utang PPh dipotong (${pphDue.map(a => esc(a.name.replace('Utang ', ''))).join(', ')}) — setor paling lambat tanggal 15</span><a class="btn sm" href="#/tax?view=pph">Lihat</a>`);
  const admin = can('admin');
  const pendBills = pendingBillApprovals();
  if (admin && pendBills.length) items.push(`${icon('lock', 16)} <span><b>${pendBills.length} tagihan</b> menunggu persetujuan Anda</span><a class="btn sm" href="#/expenses?type=bill">Tinjau</a>`);
  const subm = DB.expenseClaims.filter(c => c.status === 'submitted');
  if (admin && subm.length) items.push(`${icon('expense', 16)} <span><b>${subm.length} klaim biaya</b> karyawan menunggu persetujuan</span><a class="btn sm" href="#/claims?status=submitted">Tinjau</a>`);
  const appr = DB.expenseClaims.filter(c => c.status === 'approved');
  if (appr.length) items.push(`${icon('expense', 16)} <span><b>${appr.length} klaim disetujui</b> belum dibayar (${money(sum(appr, c => sum(c.lines, l => l.amount)))})</span><a class="btn sm" href="#/claims?status=approved">Bayar</a>`);
  const low = DB.items.filter(i => i.type === 'inventory' && i.active !== false && qtyOnHand(i) <= (num(i.reorder) || 5));
  if (low.length) items.push(`${icon('box', 16)} <span><b>${low.length} produk</b> di bawah stok minimum</span><a class="btn sm" href="#/stock?low=1">Lihat</a>`);
  const ship = DB.salesOrders.filter(s => ['open', 'partial', 'overdue'].includes(soStatus(s).key) && s.shipDate && s.shipDate <= T);
  if (ship.length) items.push(`${icon('sales', 16)} <span><b>${ship.length} pesanan penjualan</b> harus dikirim hari ini atau terlambat</span><a class="btn sm" href="#/sales-orders">Lihat</a>`);
  if (DB.employees.some(e => e.active !== false) && +T.slice(8) >= 20 && !DB.payruns.some(r => r.period === T.slice(0, 7))) items.push(`${icon('people', 16)} <span>Gaji <b>${periodLabel(T.slice(0, 7))}</b> belum diproses</span><button class="btn sm" data-payrun-new>Proses gaji</button>`);
  const unb = DB.timeEntries.filter(t => t.billable !== false && !t.invoiceId);
  if (unb.length) items.push(`${icon('repeat', 16)} <span><b>${_nf.format(sum(unb, t => t.hours))} jam kerja</b> belum ditagihkan</span><a class="btn sm" href="#/time">Tagihkan</a>`);
  if (!items.length || !can('write')) return '';
  return `<section class="card todo"><div class="card-head"><h3>Perlu tindakan</h3></div><ul>${items.map(x => `<li>${x}</li>`).join('')}</ul></section>`;
}
function hbar(label, v, max, color) {
  const w = max > 0 ? Math.max(0, v / max * 100) : 0;
  return `<div class="hbar" data-tip="${esc(label)}: ${esc(money(v))}"><div class="hbar-top"><span>${esc(label)}</span><b>${money(v)}</b></div><div class="hbar-track"><div class="hbar-fill" style="width:${w}%;background:${color}"></div></div></div>`;
}
function moneyBar(segs) {
  const total = segs.reduce((s, x) => s + x.v, 0);
  return `<div class="moneybar">
    <div class="mb-vals">${segs.map(s => `<a href="${s.href}"><b>${money(s.v)}</b><span><i style="background:${s.c}"></i>${s.label}</span></a>`).join('')}</div>
    <div class="mb-track">${total > 0 ? segs.filter(s => s.v > 0).map(s => `<a href="${s.href}" style="flex:${s.v};background:${s.c}" data-tip="${esc(s.label)}: ${esc(money(s.v))}"></a>`).join('') : ''}</div>
  </div>`;
}
function barChart(rows) {
  const W = 640, H = 240, pl = 64, pb = 28, pt = 10, pr = 8;
  const max = Math.max(1, ...rows.flatMap(r => [r.inc, r.exp]));
  const step = niceStep(max / 4), top = Math.ceil(max / step) * step;
  const ih = H - pb - pt, iw = W - pl - pr, gw = iw / rows.length, bw = Math.min(26, gw / 3.2);
  const y = v => pt + ih - (v / top) * ih;
  let g = '';
  for (let v = 0; v <= top + 1e-6; v += step) g += `<line x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}" class="grid-line"/><text x="${pl - 8}" y="${y(v) + 4}" class="axis" text-anchor="end">${moneyShort(v).replace('Rp ', '')}</text>`;
  const bar = (x, v, c, tip) => { const h = Math.max(0, ih - (y(v) - pt)); if (h <= 0) return ''; const r = Math.min(4, h); return `<path d="M${x},${pt + ih} V${pt + ih - h + r} q0,-${r} ${r},-${r} h${bw - 2 * r} q${r},0 ${r},${r} V${pt + ih} Z" fill="${c}" data-tip="${esc(tip)}"/>`; };
  rows.forEach((r, i) => {
    const cx = pl + gw * i + gw / 2;
    g += `<rect x="${pl + gw * i}" y="${pt}" width="${gw}" height="${ih}" fill="transparent" data-tip="${esc(r.label)} — Pendapatan ${esc(money(r.inc))} · Beban ${esc(money(r.exp))} · Laba ${esc(money(r.inc - r.exp))}" class="hit"/>`;
    g += bar(cx - bw - 1, r.inc, C_INCOME, `${r.label} · Pendapatan: ${money(r.inc)}`);
    g += bar(cx + 1, r.exp, C_EXPENSE, `${r.label} · Beban: ${money(r.exp)}`);
    g += `<text x="${cx}" y="${H - 8}" class="axis" text-anchor="middle">${esc(r.label)}</text>`;
  });
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Grafik pendapatan dan beban bulanan">${g}<line x1="${pl}" x2="${W - pr}" y1="${pt + ih}" y2="${pt + ih}" class="base-line"/></svg>`;
}
function niceStep(raw) {
  const p = Math.pow(10, Math.floor(Math.log10(raw || 1)));
  const n = raw / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}
