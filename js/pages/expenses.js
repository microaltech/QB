'use strict';
/* =========================================================
   Pengeluaran & Pemasok
   ========================================================= */
const EXP_TABS = [['#/expenses', 'Pengeluaran'], ['#/purchase-orders', 'Pesanan Pembelian'], ['#/receipts', 'Penerimaan barang'], ['#/claims', 'Klaim karyawan'], ['#/approvals', 'Persetujuan'], ['#/bulk-pay', 'Bayar massal'], ['#/vendor-inbox', 'Faktur masuk'], ['#/vendors', 'Pemasok']];
const EXP_TYPES = ['expense', 'bill', 'billPayment', 'vendorCredit'];
const EXP_NEW = [['expense', 'Pengeluaran'], ['bill', 'Tagihan'], ['billPayment', 'Bayar tagihan'], ['purchaseOrder', 'Pesanan pembelian'], ['vendorCredit', 'Kredit pemasok'], ['aiReceipt', 'Dari foto struk (AI)']];
const PO_FILTERS = { '': 'Semua status', open: 'Terbuka', closed: 'Ditutup / ditagih' };
function pageExpenses(params) {
  const rows = filterTxns(params, EXP_TYPES);
  const T = todayISO();
  const st = DB.bills.map(b => docStatus('bill', b));
  const overdue = sum(st.filter(s => s.key === 'overdue'), s => s.bal * s.rate);
  const open = sum(st.filter(s => ['open', 'partial'].includes(s.key)), s => s.bal * s.rate);
  const paid30 = sum(DB.billPayments.filter(p => p.date >= addDays(T, -29)), p => paymentAmount(p) * fx(p));
  return pageHead('Pengeluaran', newMenuButton(EXP_NEW, 'Transaksi baru')) +
    tabs(EXP_TABS, '#/expenses') +
    `<div class="card moneystrip">
      <div class="ms-group"><div class="ms-cap"><b>${money(overdue + open)}</b> Tagihan belum dibayar</div>
        ${moneyBar([{ label: 'Jatuh tempo', v: overdue, c: 'var(--st-overdue)', href: '#/expenses?type=bill&status=overdue' }, { label: 'Belum jatuh tempo', v: open, c: 'var(--st-open)', href: '#/expenses?type=bill&status=open' }])}</div>
      <div class="ms-group"><div class="ms-cap"><b>${money(paid30)}</b> Tagihan dibayar · 30 hari terakhir</div>
        ${moneyBar([{ label: 'Dibayar', v: paid30, c: 'var(--st-paid)', href: '#/expenses?type=billPayment&p=last30' }])}</div>
    </div>` +
    approvalBar() + listFilters(params, EXP_TYPES) + txnTable(rows, { party: 'Penerima' });
}
function pageVendors(params) {
  return pageHead('Pemasok', `<button class="btn primary" data-contact="vendor">${icon('plus', 16)} Pemasok baru</button>`) + tabs(EXP_TABS, '#/vendors') + contactList('vendor', params);
}

function pagePurchaseOrders(params) {
  const P = Object.assign({ p: 'all' }, params);
  const rows = filterTxns(P, ['purchaseOrder']);
  const open = DB.purchaseOrders.filter(p => p.status !== 'closed');
  return pageHead('Pesanan Pembelian', `<button class="btn primary" data-new="purchaseOrder">${icon('plus', 16)} Buat PO</button>`) + tabs(EXP_TABS, '#/purchase-orders') +
    `<div class="stat-row"><a class="card stat" href="#/purchase-orders?status=open"><span class="muted">PO terbuka (${open.length})</span><b>${money(sum(open, p => purchaseTotals(p).total * fx(p)))}</b></a>
     <a class="card stat" href="#/report/open_po"><span class="muted">Laporan</span><b>PO terbuka →</b></a></div>` +
    listFilters(P, ['purchaseOrder'], { statusMap: PO_FILTERS }) + txnTable(rows, { party: 'Pemasok' });
}

function approvalBar() {
  const pend = pendingBillApprovals();
  if (!pend.length) return '';
  return `<div class="alert warn">${icon('lock', 15)} <b>${pend.length} tagihan</b> (${money(sum(pend, b => purchaseTotal(b) * fx(b)))}) menunggu persetujuan admin sebelum dapat dibayar: ${pend.slice(0, 5).map(b => `<a href="#" data-open="bill" data-id="${b.id}">${esc(b.number || partyName('vendor', b.vendorId))}</a>`).join(', ')}${can('admin') ? ` <button class="btn sm" data-bill-approve-all>Setujui semua</button>` : ''}</div>`;
}
