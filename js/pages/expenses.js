'use strict';
/* =========================================================
   Pengeluaran & Pemasok
   ========================================================= */
const EXP_TABS = [['#/expenses', 'Pengeluaran'], ['#/vendors', 'Pemasok']];
const EXP_TYPES = ['expense', 'bill', 'billPayment'];
function pageExpenses(params) {
  const rows = filterTxns(params, EXP_TYPES);
  const T = todayISO();
  const st = DB.bills.map(b => docStatus('bill', b));
  const overdue = sum(st.filter(s => s.key === 'overdue'), s => s.bal);
  const open = sum(st.filter(s => ['open', 'partial'].includes(s.key)), s => s.bal);
  const paid30 = sum(DB.billPayments.filter(p => p.date >= addDays(T, -29)), p => sum(p.applied, a => a.amount));
  return pageHead('Pengeluaran', newMenuButton([['expense', 'Pengeluaran'], ['bill', 'Tagihan'], ['billPayment', 'Bayar tagihan']], 'Transaksi baru')) +
    tabs(EXP_TABS, '#/expenses') +
    `<div class="card moneystrip">
      <div class="ms-group"><div class="ms-cap"><b>${money(overdue + open)}</b> Tagihan belum dibayar</div>
        ${moneyBar([{ label: 'Jatuh tempo', v: overdue, c: 'var(--st-overdue)', href: '#/expenses?type=bill&status=overdue' }, { label: 'Belum jatuh tempo', v: open, c: 'var(--st-open)', href: '#/expenses?type=bill&status=open' }])}</div>
      <div class="ms-group"><div class="ms-cap"><b>${money(paid30)}</b> Tagihan dibayar · 30 hari terakhir</div>
        ${moneyBar([{ label: 'Dibayar', v: paid30, c: 'var(--st-paid)', href: '#/expenses?type=billPayment&p=last30' }])}</div>
    </div>` +
    listFilters(params, EXP_TYPES) + txnTable(rows, { party: 'Penerima' });
}
function pageVendors(params) {
  return pageHead('Pemasok', `<button class="btn primary" data-contact="vendor">${icon('plus', 16)} Pemasok baru</button>`) + tabs(EXP_TABS, '#/vendors') + contactList('vendor', params);
}
