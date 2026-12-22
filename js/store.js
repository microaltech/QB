'use strict';
/* =========================================================
   Penyimpanan data, perhitungan dokumen, dan buku besar
   ========================================================= */
const STORE_KEY = 'bukukas.data.v1';

const ACCOUNT_TYPES = [
  { key: 'bank', label: 'Bank & Kas', cls: 'asset' },
  { key: 'ar', label: 'Piutang Usaha', cls: 'asset' },
  { key: 'oca', label: 'Aset Lancar Lainnya', cls: 'asset' },
  { key: 'inventory', label: 'Persediaan', cls: 'asset' },
  { key: 'fa', label: 'Aset Tetap', cls: 'asset' },
  { key: 'oa', label: 'Aset Lainnya', cls: 'asset' },
  { key: 'ap', label: 'Utang Usaha', cls: 'liability' },
  { key: 'cc', label: 'Kartu Kredit', cls: 'liability' },
  { key: 'ocl', label: 'Liabilitas Lancar Lainnya', cls: 'liability' },
  { key: 'ltl', label: 'Liabilitas Jangka Panjang', cls: 'liability' },
  { key: 'equity', label: 'Ekuitas', cls: 'equity' },
  { key: 'income', label: 'Pendapatan', cls: 'income' },
  { key: 'oi', label: 'Pendapatan Lain-lain', cls: 'income' },
  { key: 'cogs', label: 'Harga Pokok Penjualan', cls: 'expense' },
  { key: 'expense', label: 'Beban', cls: 'expense' },
  { key: 'oe', label: 'Beban Lain-lain', cls: 'expense' },
];
const ATYPE = Object.fromEntries(ACCOUNT_TYPES.map(t => [t.key, t]));
const isDebitNormal = type => ['asset', 'expense'].includes(ATYPE[type]?.cls);

const TXN_TYPES = {
  invoice: { label: 'Faktur', prefix: 'INV-' },
  salesReceipt: { label: 'Kuitansi Penjualan', prefix: 'SR-' },
  payment: { label: 'Penerimaan Pembayaran', prefix: 'PAY-' },
  creditMemo: { label: 'Nota Kredit', prefix: 'CM-' },
  estimate: { label: 'Penawaran', prefix: 'EST-' },
  bill: { label: 'Tagihan', prefix: 'BILL-' },
  billPayment: { label: 'Pembayaran Tagihan', prefix: 'BP-' },
  vendorCredit: { label: 'Kredit Pemasok', prefix: 'VC-' },
  purchaseOrder: { label: 'Pesanan Pembelian', prefix: 'PO-' },
  expense: { label: 'Pengeluaran', prefix: 'EXP-' },
  deposit: { label: 'Setoran', prefix: 'DEP-' },
  transfer: { label: 'Transfer', prefix: 'TRF-' },
  journal: { label: 'Jurnal Umum', prefix: 'JU-' },
  salesOrder: { label: 'Pesanan Penjualan', prefix: 'SO-' },
  delivery: { label: 'Surat Jalan', prefix: 'SJ-' },
  stockTransfer: { label: 'Transfer Stok', prefix: 'TS-' },
  stockAdjustment: { label: 'Stok Opname', prefix: 'OP-' },
  payrun: { label: 'Penggajian', prefix: 'GJ-' },
  expenseClaim: { label: 'Klaim Biaya', prefix: 'KB-' },
  goodsReceipt: { label: 'Penerimaan Barang', prefix: 'PB-' },
  requisition: { label: 'Permintaan Pembelian', prefix: 'PR-' },
  shift: { label: 'Shift Kasir', prefix: 'SH-' },
  workOrder: { label: 'Perintah Kerja Servis', prefix: 'WO-' },
  production: { label: 'Produksi', prefix: 'PRD-' },
  landedCost: { label: 'Biaya Pendaratan', prefix: 'LC-' },
  employeeLoan: { label: 'Kasbon Karyawan', prefix: 'KSB-' },
};
const COLLECTION = {
  invoice: 'invoices', salesReceipt: 'salesReceipts', payment: 'payments', creditMemo: 'creditMemos', estimate: 'estimates',
  bill: 'bills', billPayment: 'billPayments', vendorCredit: 'vendorCredits', purchaseOrder: 'purchaseOrders',
  expense: 'expenses', deposit: 'deposits', transfer: 'transfers', journal: 'journals',
  salesOrder: 'salesOrders', delivery: 'deliveries', stockTransfer: 'stockTransfers', stockAdjustment: 'stockAdjustments', payrun: 'payruns', expenseClaim: 'expenseClaims',
  goodsReceipt: 'goodsReceipts', requisition: 'requisitions', shift: 'shifts', workOrder: 'workOrders', production: 'productions', landedCost: 'landedCosts', employeeLoan: 'employeeLoans'
};
/* Titik ekstensi modul tambahan: posting buku besar, mutasi stok, daftar transaksi */
const LEDGER_EXT = [], STOCK_EXT = [], TXN_EXT = [];
/* Dokumen yang tidak memengaruhi buku besar */
const NON_POSTING = new Set(['estimate', 'purchaseOrder', 'salesOrder', 'delivery', 'stockTransfer']);
const ALL_COLLECTIONS = ['accounts', 'customers', 'vendors', 'items', ...Object.values(COLLECTION), 'reconciliations', 'bankLines', 'bankRules', 'recurring', 'budgets', 'assets', 'classes', 'employees', 'warehouses', 'timeEntries', 'priceLists', 'promos', 'contracts', 'subscriptions', 'attendance', 'leaves', 'amortizations', 'requisitions', 'shifts', 'vouchers', 'opportunities', 'loans', 'leases', 'instruments', 'allocRules', 'automations', 'audits', 'pdpRequests', 'rentals', 'forecasts', 'coopMembers', 'coopLoans', 'propUnits', 'tenancies', 'meterReads', 'campaigns', 'workCenters', 'mfgOrders', 'rmas', 'severances', 'assetMaint', 'assetAudits', 'customsDocs', 'tradeFins', 'agreements', 'policies', 'restoTables', 'restoOrders', 'students', 'franchisees', 'outletReports', 'revContracts', 'shareholders', 'shareMoves', 'dividends', 'investments', 'natura', 'kmsProjects', 'localTaxes', 'jobs', 'applicants', 'kpiReviews', 'hotelRooms', 'hotelStays', 'patients', 'visits', 'agriCycles', 'consProjects', 'devUnits', 'devSales', 'vehicles', 'vehicleLogs', 'trips', 'canvasRuns', 'bins', 'fxDerivs', 'vatRefunds', 'tickets', 'qcInspections', 'archiveDocs', 'tourPackages', 'pilgrims', 'devProjects', 'govContracts', 'taxIncentives', 'factorings', 'scfDeals', 'cashPools', 'garmentOrders', 'bookings', 'memberPkgs', 'fuelShifts', 'fuelDeliveries', 'printJobs', 'tfReceipts', 'collectRuns', 'rebatePrograms', 'principalClaims', 'bondedDocs', 'freightJobs', 'goldPieces', 'osContracts', 'eventJobs', 'capexRequests', 'cashCounts', 'rosters', 'pkwtContracts', 'zisTxns', 'bumdesShus', 'emissionLogs', 'tenders', 'bizTrips', 'trainings', 'shareOptions', 'kycProfiles', 'ltktReports', 'giftRegister', 'coiDecls', 'risks', 'jointRuns', 'oeeLogs', 'bookAdjs', 'tpDocs', 'shariaContracts', 'covenants', 'assetActions', 'nrvRuns', 'minePeriods', 'mineRehabs', 'bpjsClaims', 'wfPlans', 'grants', 'invProps', 'globeRuns', 'cutoffRuns', 'iaEngagements', 'iaFindings', 'corpCards', 'cardTxns', 'pawnLoans', 'finContracts', 'associates', 'provisions', 'admissions', 'p2pLenders', 'p2pLoans', 'ueDays', 'cryptoTxns', 'insPolicies', 'insClaims', 'pltBlocks', 'pltTbs', 'pltMills', 'pltSales', 'miFunds', 'miNavs', 'bkTrades', 'bprAccounts', 'bprLoans', 'agCampaigns', 'rxScripts', 'pbfReturns', 'crShipments', 'tplMoves', 'ntDeeds', 'lfMatters', 'ogBlocks', 'ippPlants', 'vhUnits', 'wrClaims', 'vyVoyages', 'pbmJobs', 'mlmMembers', 'mlmRuns', 'ryTitles', 'ispSubs', 'ukStudents', 'ukSemesters', 'ukGrants', 'exProducts', 'mmProducts', 'mmLicenses', 'gyMembers', 'hbTitles', 'hbShows', 'busRoutes', 'busTrips', 'fhTrips', 'labTests', 'labOrders', 'ocOrders', 'rmRuns', 'srgReceipts', 'mkOrders', 'prpListings', 'wtConns', 'wtRuns', 'pkLocs', 'pkDays', 'wsCodes', 'wsManifests', 'wsDisposals', 'txTickets', 'kvCurrencies', 'kvTrades', 'rmtTransfers', 'dyDeposits', 'dyLoans', 'dyPeriods', 'broCycles', 'psrUnits', 'psrRuns', 'psrRetribs', 'bskTypes', 'bskSavers', 'bskTx', 'flmFilms', 'lbrArtists', 'lbrTracks', 'lbrStatements', 'rflMoves', 'rflStates', 'tpiLots', 'tpiPays', 'rphJobs', 'rphKurban', 'aptUnits', 'aptRuns', 'aptSfUses', 'evcSites', 'evcDays', 'funCases', 'funPlots', 'funCareRuns', 'pmiCands', 'bimEnrolls', 'bimClasses', 'dcrKids', 'dcrLogs', 'dcrRuns', 'layFlocks', 'layDays', 'layDepRuns', 'layStates', 'rstLots', 'rstBatches', 'vetPets', 'vetDrugs', 'vetVisits', 'vetStays', 'artWorks', 'artAuctions', 'ibkPolicies', 'ibkClaims', 'bjkFiles', 'mbgSites', 'mbgPeriods', 'mbgDays', 'mbgOps', 'cwkMembers', 'cwkBookings', 'cwkMail', 'cwkRuns', 'fdlBatches', 'fdlAnimals', 'fdlCosts', 'fdlWeighs', 'wltHouses', 'wltHarvests', 'wltLots', 'wltDeps', 'wltSales', 'pgpFarmers', 'pgpAdvances', 'pgpBuys', 'pgpSales', 'pgpCounts', 'hvyUnits', 'hvyContracts', 'hvyLogs', 'hvyBills', 'asoMembers', 'asoDues', 'asoRecog', 'asoEvents', 'asoRegs', 'asoExams', 'asoCerts', 'bswPrograms', 'bswDonations', 'bswStudents', 'bswTerms', 'thuBuys', 'thuRuns', 'thuSales', 'thuWaste', 'bakProds', 'bakDrops', 'krtBlocks', 'krtTappers', 'krtTaps', 'krtAdvs', 'krtPays', 'krtSales', 'bbtBatches', 'bbtSales', 'gmcStations', 'gmcMembers', 'gmcTopups', 'gmcSessions', 'sfoBookings', 'sfoGear', 'sfoRents', 'ortContracts', 'ortVisits', 'ortPays', 'ortExtras', 'kosRooms', 'kosStays', 'kosReads', 'kosBills', 'udgPonds', 'udgBuys', 'udgCycles', 'udgFeeds', 'udgCosts', 'udgSamples', 'udgHarvests', 'hdpRacks', 'hdpPlants', 'hdpOuts', 'hdpSubs', 'swmBuys', 'swmRuns', 'swmOuts', 'swmBySales', 'mblOrders', 'psnStudents', 'psnBills', 'psnTx', 'msjTx', 'dwtTickets', 'dwtPays', 'dwtHomes', 'dwtStays', 'dwtHostPays', 'dwtPkgs', 'cstLots', 'cstBills', 'cstIceRuns', 'cstIceOuts', 'jmrBatches', 'jmrHarvests', 'jmrOuts', 'lbhSites', 'lbhCols', 'lbhCosts', 'lbhHarvests', 'lbhBottles', 'lbhOuts', 'lbhBySales', 'atsBuys', 'atsRuns', 'atsCons', 'btkMats', 'btkPieces', 'btkWagePays', 'btpMats', 'btpRuns', 'btpOuts', 'glcTickets', 'glcMblbPays', 'glcEquip', 'glcCloses', 'glcRecls', 'dvcTrips', 'dvcCourses', 'dvcGear', 'dvcRents', 'dvcMaint', 'simInstr', 'simCars', 'simEnroll', 'simSessions', 'simPays', 'simCarCosts', 'grmPonds', 'grmSeasons', 'grmCosts', 'grmHarvests', 'grmMoves', 'iknRaws', 'iknBatches', 'iknOuts', 'aqqAnimals', 'aqqOrders', 'aqqSavers', 'aqqDeposits', 'htcEggs', 'htcBatches', 'htcOuts', 'bsfWaste', 'bsfCycles', 'bsfFeeds', 'bsfMoves', 'plrRaws', 'plrRuns', 'plrMoves', 'pvsMoves', 'pvsProjects', 'swbPipes', 'swbJobs', 'swbPoints'];
const PAY_METHODS = ['Transfer Bank', 'Tunai', 'Kartu Kredit', 'Kartu Debit', 'Cek / Giro', 'QRIS', 'E-Wallet'];
/* Pajak penghasilan yang dipotong (withholding) */
const PPH_TYPES = {
  pph23: { label: 'PPh 23', rate: 2, desc: 'Jasa, sewa (selain tanah/bangunan), royalti' },
  pph42: { label: 'PPh 4(2)', rate: 10, desc: 'Sewa tanah/bangunan, jasa konstruksi (tarif final)' },
  pph21: { label: 'PPh 21', rate: 5, desc: 'Honorarium orang pribadi' },
};
const HOME_CUR = 'IDR';
const CURRENCY_NAMES = { IDR: 'Rupiah', USD: 'Dolar AS', SGD: 'Dolar Singapura', EUR: 'Euro', JPY: 'Yen Jepang', CNY: 'Yuan Tiongkok', AUD: 'Dolar Australia', MYR: 'Ringgit Malaysia', GBP: 'Pound Sterling' };
const fx = d => (d && d.currency && d.currency !== HOME_CUR ? (num(d.fxRate) || 1) : 1);
const curOf = d => (d && d.currency) || HOME_CUR;
const roundCur = (v, cur) => (!cur || cur === HOME_CUR || cur === 'JPY') ? Math.round(v) : round2(v);

let DB = null;
let _ledger = null;

function emptyDB() {
  return {
    version: 1,
    company: { name: 'Perusahaan Saya', legalName: '', email: '', phone: '', address: '', npwp: '', taxRate: 11, taxName: 'PPN', fiscalStartMonth: 1, defaultTerms: 30, invoiceNote: 'Terima kasih atas kepercayaan Anda.', logoText: '', estimateDays: 14, payInstructions: '', currencies: [], closeDate: '', nsfpPrefix: '', nsfpStart: 0, nsfpEnd: 0,
      billApprovalLimit: 0, idtku: '', invoiceTemplate: {}, payroll: {}, fiscalRules: {}, fiscalManual: {} },
    accounts: [], customers: [], vendors: [], items: [],
    invoices: [], salesReceipts: [], payments: [], bills: [], billPayments: [],
    expenses: [], deposits: [], transfers: [], journals: [],
    creditMemos: [], estimates: [], vendorCredits: [], purchaseOrders: [],
    reconciliations: [], bankLines: [], bankRules: [],
    recurring: [], budgets: [], assets: [], classes: [],
    salesOrders: [], deliveries: [], stockTransfers: [], stockAdjustments: [], payruns: [], expenseClaims: [],
    employees: [], warehouses: [], timeEntries: [],
    priceLists: [], promos: [], contracts: [], subscriptions: [], attendance: [], leaves: [], amortizations: [], requisitions: [], shifts: [], vouchers: [], goodsReceipts: [], productions: [], landedCosts: [], employeeLoans: [],
    seq: {},
  };
}

function loadDB() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) { DB = normalizeDB(JSON.parse(raw)); _ledger = null; if (ensureSysAccounts(DB).length) saveDB(); return; }
  } catch (e) { console.error('Gagal membaca data', e); }
  DB = buildDemoData();
  saveDB();
}
function normalizeDB(d) {
  const e = emptyDB();
  const out = Object.assign(e, d);
  out.company = Object.assign(emptyDB().company, d.company || {});
  for (const k of ALL_COLLECTIONS) if (!Array.isArray(out[k])) out[k] = [];
  return out;
}
/* Akun sistem yang ditambahkan pada versi baru; dibuat otomatis bila belum ada */
const SYS_ACCOUNTS = [
  ['a1310', '1-1310', 'PPN Masukan', 'oca', 'vat_in'],
  ['a1320', '1-1320', 'PPh 23 Dibayar di Muka', 'oca', 'pph_prepaid'],
  ['a2210', '2-2210', 'Utang PPh 21', 'ocl', 'pph21'],
  ['a2220', '2-2220', 'Utang PPh 23', 'ocl', 'pph23'],
  ['a2230', '2-2230', 'Utang PPh 4(2)', 'ocl', 'pph42'],
  ['a7100', '7-7100', 'Laba (Rugi) Selisih Kurs', 'oi', 'fx'],
  ['a7200', '7-7200', 'Laba (Rugi) Pelepasan Aset', 'oi', 'disposal'],
  ['a2240', '2-2240', 'Utang BPJS', 'ocl', 'bpjs'],
  ['a2250', '2-2250', 'Utang Reimbursement Karyawan', 'ocl', 'reimb'],
  ['a6110', '6-6110', 'Beban BPJS Perusahaan', 'expense', 'bpjs_exp'],
  ['a5100', '5-5100', 'Selisih Persediaan (Stok Opname)', 'cogs', 'stock_adj'],
  ['a3900', '3-3900', 'Ekuitas Saldo Awal', 'equity', 'opening'],
  ['a2310', '2-2310', 'Uang Muka Pelanggan', 'ocl', 'cust_deposit'],
  ['a2410', '2-2410', 'Barang Diterima Belum Ditagih', 'ocl', 'grni'],
  ['a1410', '1-1410', 'Piutang Karyawan (Kasbon)', 'oca', 'emp_loan'],
  ['a5210', '5-5210', 'Biaya Produksi Dibebankan ke Persediaan', 'cogs', 'prod_absorb'],
  ['a1150', '1-1150', 'Piutang Retensi', 'oca', 'retention_ar'],
  ['a4150', '4-4150', 'Pendapatan Diterima di Muka (Langganan)', 'ocl', 'unearned'],
];
function ensureSysAccounts(db) {
  if (!db.accounts.length) return [];
  const added = [];
  for (const [id, code, name, type, sys] of SYS_ACCOUNTS) {
    if (db.accounts.some(a => a.sys === sys)) continue;
    const a = { id: db.accounts.some(x => x.id === id) ? id + '-' + uid().slice(-4) : id, code, name, type, sys, desc: '', active: true };
    db.accounts.push(a); added.push(a);
  }
  if (added.length) db.accounts.sort((x, y) => String(x.code).localeCompare(String(y.code)));
  return added;
}
function lsGet(k, def) { try { const v = localStorage.getItem(k); return v == null ? def : JSON.parse(v); } catch (e) { return def; } }
function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* abaikan */ } }
function saveDB() {
  _ledger = null;
  if (typeof API !== 'undefined' && API.mode === 'remote') return; // mode server: disimpan per catatan lewat API
  try { localStorage.setItem(STORE_KEY, JSON.stringify(DB)); } catch (e) { console.warn('Penyimpanan tidak tersedia', e); }
}

/* ---------- Lookup ---------- */
const byId = (coll, id) => DB[coll].find(x => x.id === id);
const getAcct = id => byId('accounts', id);
const sysAcct = key => DB.accounts.find(a => a.sys === key);
const getCustomer = id => byId('customers', id);
const getVendor = id => byId('vendors', id);
const getItem = id => byId('items', id);
const acctName = id => { const a = getAcct(id); return a ? a.name : '—'; };
const acctLabel = a => (a.code ? a.code + ' · ' : '') + a.name;
function partyName(type, id) {
  if (!id) return '';
  const p = type === 'vendor' ? getVendor(id) : type === 'customer' ? getCustomer(id) : (getCustomer(id) || getVendor(id));
  return p ? p.name : '';
}
function nextNumber(type) {
  const prefix = TXN_TYPES[type].prefix;
  let max = DB.seq[type] || 1000;
  for (const d of DB[COLLECTION[type]]) {
    const s = String(d.number || '');
    if (s.startsWith(prefix)) { const m = s.slice(prefix.length).match(/^(\d+)$/); if (m) max = Math.max(max, +m[1]); }
  }
  return prefix + (max + 1);
}
function bumpNumber(type, numStr) {
  const m = String(numStr || '').match(/(\d+)$/);
  if (m) DB.seq[type] = Math.max(DB.seq[type] || 1000, +m[1]);
}

/* ---------- Perhitungan dokumen (dalam mata uang dokumen) ---------- */
function salesTotals(doc) {
  const cur = curOf(doc);
  let subtotal = 0, taxable = 0;
  for (const l of doc.lines || []) {
    const amt = round2(num(l.qty) * num(l.rate));
    subtotal += amt; if (l.taxable) taxable += amt;
  }
  const discPct = num(doc.discountPct);
  const discount = roundCur(subtotal * discPct / 100, cur);
  const tax = roundCur(taxable * (1 - discPct / 100) * num(doc.taxRate) / 100, cur);
  subtotal = round2(subtotal);
  return { subtotal, discount, tax, total: round2(subtotal - discount + tax), dpp: round2(subtotal - discount) };
}
/* PBJT (pajak daerah restoran/hotel/parkir/hiburan) memakai taxRate dokumen tetapi bukan PPN */
const ppnTax = d => d.taxKind === 'pbjt' ? 0 : salesTotals(d).tax;
const taxLabel = d => d.taxKind === 'pbjt' ? 'PBJT' : (DB.company.taxName || 'PPN');
const posTax = () => DB.company.pbjt?.enabled && DB.company.pbjt.pos ? { rate: num(DB.company.pbjt.rate) || 10, name: 'PBJT', kind: 'pbjt' } : { rate: num(DB.company.taxRate), name: DB.company.taxName || 'PPN', kind: '' };
const lineAmount = l => round2(num(l.qty ?? 1) * num(l.rate ?? l.amount));
/* Pembelian: subtotal + PPN Masukan − PPh yang dipotong = jumlah yang dibayar/terutang */
function purchaseTotals(doc) {
  const cur = curOf(doc);
  let subtotal = 0, taxable = 0;
  for (const l of doc.lines || []) { const a = lineAmount(l); subtotal += a; if (l.taxable) taxable += a; }
  subtotal = round2(subtotal);
  const tax = num(doc.taxRate) ? roundCur(taxable * num(doc.taxRate) / 100, cur) : 0;
  const pph = doc.pphType && num(doc.pphRate) ? roundCur(subtotal * num(doc.pphRate) / 100, cur) : 0;
  const total = round2(subtotal + tax);
  return { subtotal, tax, pph, total, payable: round2(total - pph) };
}
const purchaseTotal = doc => purchaseTotals(doc).payable;

/* Pelunasan suatu faktur/tagihan: pembayaran (+PPh dipotong pelanggan) dan kredit yang diterapkan */
function paidOn(kind, id) {
  const pays = kind === 'invoice' ? DB.payments : DB.billPayments;
  const credits = kind === 'invoice' ? DB.creditMemos : DB.vendorCredits;
  let s = 0;
  for (const p of pays) for (const a of p.applied || []) if (a.docId === id) s += num(a.amount) + num(a.pph) + num(a.ppn);
  for (const c of credits) for (const a of c.applied || []) if (a.docId === id) s += num(a.amount);
  return round2(s);
}
function invoiceBalance(inv) { return round2(salesTotals(inv).total - paidOn('invoice', inv.id)); }
function billBalance(b) { return round2(purchaseTotal(b) - paidOn('bill', b.id)); }
/* Jumlah kas/kredit sebuah pembayaran atau nota kredit yang belum diterapkan */
function paymentAmount(p) { return p.amount != null && p.amount !== '' ? round2(num(p.amount)) : sum(p.applied || [], a => a.amount); }
function unappliedOf(type, d) {
  if (type === 'payment' || type === 'billPayment') return round2(paymentAmount(d) - sum(d.applied || [], a => a.amount));
  if (type === 'creditMemo') return round2(salesTotals(d).total - sum(d.applied || [], a => a.amount));
  if (type === 'vendorCredit') return round2(purchaseTotals(d).payable - sum(d.applied || [], a => a.amount));
  return 0;
}
/* Kredit tersedia milik pelanggan/pemasok (mata uang dokumen dijumlah apa adanya per mata uang) */
function availableCredits(kind, partyId, cur) {
  const out = [];
  const take = (type, list, key) => list.filter(d => d[key] === partyId && (!cur || curOf(d) === cur)).forEach(d => { const u = unappliedOf(type, d); if (u > 0.004) out.push({ type, d, amount: u }); });
  if (kind === 'customer') { take('payment', DB.payments, 'customerId'); take('creditMemo', DB.creditMemos, 'customerId'); }
  else { take('billPayment', DB.billPayments, 'vendorId'); take('vendorCredit', DB.vendorCredits, 'vendorId'); }
  return out;
}
const ESTIMATE_STATUS = { pending: 'Menunggu', accepted: 'Diterima', rejected: 'Ditolak', invoiced: 'Sudah difakturkan' };
function docStatus(kind, doc) {
  const rate = fx(doc), t = todayISO();
  if (kind === 'estimate') {
    const total = salesTotals(doc).total;
    let st = doc.status || 'pending';
    if (st === 'pending' && doc.expiryDate && doc.expiryDate < t) return { key: 'expired', label: 'Kedaluwarsa', bal: 0, total, rate };
    return { key: 'est-' + st, label: ESTIMATE_STATUS[st] || st, bal: 0, total, rate };
  }
  if (kind === 'purchaseOrder') {
    const total = purchaseTotals(doc).total;
    return doc.status === 'closed' ? { key: 'closed', label: doc.billId ? 'Sudah ditagih' : 'Ditutup', bal: 0, total, rate } : { key: 'open', label: 'Terbuka', bal: 0, total, rate };
  }
  const total = kind === 'invoice' ? salesTotals(doc).total : purchaseTotal(doc);
  const bal = kind === 'invoice' ? invoiceBalance(doc) : billBalance(doc);
  if (bal <= 0.004) return { key: 'paid', label: 'Lunas', bal: 0, total, rate };
  const overdue = doc.dueDate && doc.dueDate < t;
  if (overdue) return { key: 'overdue', label: `Jatuh tempo ${daysBetween(doc.dueDate, t)} hari`, bal, total, rate };
  if (bal < total) return { key: 'partial', label: 'Dibayar sebagian', bal, total, rate };
  const dd = doc.dueDate ? daysBetween(t, doc.dueDate) : null;
  return { key: 'open', label: dd === 0 ? 'Jatuh tempo hari ini' : dd != null ? `Jatuh tempo ${dd} hari lagi` : 'Belum dibayar', bal, total, rate };
}
/* Saldo terbuka pihak dalam Rupiah (dokumen valas dikonversi dengan kurs dokumen) */
function partyBalance(kind, id) {
  if (kind === 'customer') return round2(sum(DB.invoices.filter(i => i.customerId === id), i => invoiceBalance(i) * fx(i)) - sum(availableCredits('customer', id), c => c.amount * fx(c.d)));
  return round2(sum(DB.bills.filter(b => b.vendorId === id), b => billBalance(b) * fx(b)) - sum(availableCredits('vendor', id), c => c.amount * fx(c.d)));
}
/* ---------- Persediaan: gudang, paket (bundle), mutasi stok ---------- */
const defaultWh = () => (DB.warehouses.find(w => w.isDefault) || DB.warehouses[0] || {}).id || 'main';
/* Uraikan satu baris menjadi mutasi barang (paket → komponennya) */
function expandLine(l, depth = 0) {
  const it = getItem(l.itemId);
  if (!it) return [];
  const q = num(l.qty ?? 1) * (num(l.uomF) || 1);
  if (it.type === 'bundle' && depth < 3) return (it.components || []).flatMap(c => expandLine({ itemId: c.itemId, qty: num(c.qty) * q }, depth + 1));
  return [{ itemId: it.id, qty: q, item: it }];
}
let _stock = null, _stockFor = null;
/* Peta stok: itemId → { gudang: qty } */
function stockMap() {
  const L = ledger();
  if (_stock && _stockFor === L) return _stock;
  const m = {}, def = defaultWh();
  const mv = (itemId, wh, q) => { const it = getItem(itemId); if (!it || it.type !== 'inventory' || !q) return; const r = m[itemId] || (m[itemId] = {}); r[wh || def] = (r[wh || def] || 0) + q; };
  for (const it of DB.items) if (it.type === 'inventory' && num(it.qtyStart)) mv(it.id, def, num(it.qtyStart));
  const docs = (list, sign) => { for (const d of list) for (const l of d.lines || []) { if (l.noStock) continue; for (const x of expandLine(l)) mv(x.itemId, d.warehouseId, sign * x.qty); } };
  docs(DB.invoices, -1); docs(DB.salesReceipts, -1); docs(DB.vendorCredits, -1); docs(DB.deliveries, -1);
  docs(DB.bills, 1); docs(DB.expenses, 1); docs(DB.creditMemos, 1);
  for (const t of DB.stockTransfers) for (const l of t.lines || []) for (const x of expandLine(l)) { mv(x.itemId, t.fromWh, -x.qty); mv(x.itemId, t.toWh, x.qty); }
  for (const a of DB.stockAdjustments) for (const l of a.lines || []) mv(l.itemId, a.warehouseId, num(l.diff));
  for (const f of STOCK_EXT) f(mv, def);
  for (const k in m) for (const w in m[k]) m[k][w] = round2(m[k][w]);
  _stock = m; _stockFor = L;
  return m;
}
function qtyOnHand(item, wh = null) {
  const r = stockMap()[item.id] || {};
  return round2(wh ? (r[wh] || 0) : Object.values(r).reduce((a, b) => a + b, 0));
}
/* Stok paket = jumlah paket yang bisa dirakit dari komponen yang tersedia */
function bundleAvailable(item, wh = null) {
  const comps = (item.components || []).filter(c => getItem(c.itemId)?.type === 'inventory' && num(c.qty) > 0);
  if (!comps.length) return null;
  return Math.max(0, Math.floor(Math.min(...comps.map(c => qtyOnHand(getItem(c.itemId), wh) / num(c.qty)))));
}
/* Biaya (HPP) per unit; paket = jumlah biaya komponen */
function unitCost(it, depth = 0) {
  if (!it) return 0;
  if (it.type === 'bundle' && depth < 3) return round2(sum(it.components || [], c => num(c.qty) * unitCost(getItem(c.itemId), depth + 1)));
  return num(it.cost);
}

/* ---------- Buku Besar (posting double-entry, dalam Rupiah) ---------- */
function purchaseLineAccount(l) {
  if (l.itemId) {
    const it = getItem(l.itemId);
    if (!it) return null;
    return it.type === 'inventory' ? (sysAcct('inventory') || {}).id : it.expenseAcct;
  }
  return l.acct;
}
function ledger() {
  if (_ledger) return _ledger;
  const P = [];
  const add = (date, acct, dr, cr, src) => {
    dr = round2(dr); cr = round2(cr);
    if (!acct || (!dr && !cr)) return;
    if (dr < 0) { cr -= dr; dr = 0; } if (cr < 0) { dr -= cr; cr = 0; }
    P.push({ date, acct, dr, cr, ...src });
  };
  const S = k => sysAcct(k)?.id;
  const AR = S('ar'), AP = S('ap'), TAX = S('tax'), INV = S('inventory'), DISC = S('discount'), VATIN = S('vat_in'), FX = S('fx'), PPHPRE = S('pph_prepaid');
  const cls = d => ({ proj: d.projectId || '', loc: d.locationId || '' });
  /* sign = 1: penjualan; -1: nota kredit (retur) */
  const salesPost = (doc, type, mainAcct, sign = 1) => {
    const t = salesTotals(doc), r = fx(doc);
    const src = { type, id: doc.id, num: doc.number, name: partyName('customer', doc.customerId), memo: doc.memo || '', ...cls(doc) };
    add(doc.date, mainAcct, sign * t.total * r, 0, src);
    for (const l of doc.lines) {
      const it = getItem(l.itemId);
      const amt = round2(num(l.qty) * num(l.rate));
      add(doc.date, l.incAcct || it?.incomeAcct || S('income'), 0, sign * amt * r, { ...src, memo: l.desc || it?.name || '' });
      for (const x of expandLine(l)) {
        if (x.item.type !== 'inventory' || !num(x.item.cost)) continue;
        const c = round2(num(x.item.cost) * x.qty);
        const cogsAcct = (it.type === 'bundle' ? it.expenseAcct : x.item.expenseAcct) || S('cogs');
        add(doc.date, cogsAcct, sign * c, 0, { ...src, memo: 'HPP ' + x.item.name });
        add(doc.date, INV, 0, sign * c, { ...src, memo: 'HPP ' + x.item.name });
      }
    }
    add(doc.date, DISC, sign * t.discount * r, 0, { ...src, memo: 'Diskon' });
    add(doc.date, doc.taxKind === 'pbjt' ? (S('pbjt') || TAX) : TAX, 0, sign * t.tax * r, { ...src, memo: doc.taxKind === 'pbjt' ? 'PBJT' : DB.company.taxName || 'Pajak' });
  };
  /* sign = 1: tagihan/pengeluaran; -1: kredit pemasok */
  const purchasePost = (doc, type, creditAcct, name, sign = 1) => {
    const t = purchaseTotals(doc), r = fx(doc);
    const src = { type, id: doc.id, num: doc.number, name, memo: doc.memo || '', ...cls(doc) };
    for (const l of doc.lines) {
      /* Baris dari penerimaan barang: nolkan "Barang Diterima Belum Ditagih" sebesar biaya saat diterima, selisih harga ke persediaan */
      const gc = l.grnLine && S('grni') && typeof grnLineCost === 'function' ? grnLineCost(l.grnLine) : null;
      if (gc != null) {
        const base = round2(sign * num(l.qty) * gc), amt = round2(sign * lineAmount(l) * r);
        add(doc.date, S('grni'), base, 0, { ...src, memo: l.desc || src.memo });
        add(doc.date, purchaseLineAccount(l), round2(amt - base), 0, { ...src, memo: 'Selisih harga ' + (l.desc || '') });
        continue;
      }
      add(doc.date, purchaseLineAccount(l), sign * lineAmount(l) * r, 0, { ...src, memo: l.desc || src.memo });
    }
    add(doc.date, VATIN, sign * t.tax * r, 0, { ...src, memo: 'PPN Masukan' });
    add(doc.date, creditAcct, 0, sign * t.payable * r, src);
    if (t.pph) add(doc.date, S(doc.pphType), 0, sign * t.pph * r, { ...src, memo: (PPH_TYPES[doc.pphType]?.label || 'PPh') + ' dipotong' });
  };
  /* Pembayaran: kas pada kurs pembayaran, piutang/utang pada kurs dokumen; selisih → laba/rugi kurs */
  const payPost = (p, type, isRcv) => {
    const rp = fx(p), docs = isRcv ? DB.invoices : DB.bills, ctrl = isRcv ? AR : AP;
    const src = { type, id: p.id, num: p.number, name: partyName(isRcv ? 'customer' : 'vendor', isRcv ? p.customerId : p.vendorId), memo: p.memo || '', ...cls(p) };
    const cash = paymentAmount(p) * rp;
    let ctl = 0, pph = 0, ppn = 0; const pphBy = {};
    /* a.pph: PPh dipotong pelanggan (akun a.pphAcct, bawaan PPh 23 dibayar di muka); a.ppn: PPN dipungut pemungut (WAPU) */
    for (const a of p.applied || []) { const d = docs.find(x => x.id === a.docId); const rd = d ? fx(d) : rp; ctl += (num(a.amount) + num(a.pph) + num(a.ppn)) * rd; pph += num(a.pph) * rp; ppn += num(a.ppn) * rp; if (num(a.pph)) { const k = a.pphAcct || PPHPRE; pphBy[k] = (pphBy[k] || 0) + num(a.pph) * rp; } }
    ctl += unappliedOf(type, p) * rp;
    ctl = round2(ctl); pph = round2(pph); ppn = round2(ppn);
    if (isRcv) {
      add(p.date, p.depositAcct, cash, 0, src);
      for (const [k, v] of Object.entries(pphBy)) add(p.date, k, round2(v), 0, { ...src, memo: 'PPh dipotong pelanggan' });
      add(p.date, TAX, ppn, 0, { ...src, memo: 'PPN dipungut pemungut (WAPU)' });
      add(p.date, ctrl, 0, ctl, src);
      add(p.date, FX, 0, round2(cash + pph + ppn - ctl), { ...src, memo: 'Selisih kurs' });
    } else {
      add(p.date, ctrl, ctl, 0, src);
      add(p.date, p.payAcct, 0, cash, src);
      add(p.date, FX, 0, round2(ctl - cash), { ...src, memo: 'Selisih kurs' });
    }
  };
  for (const d of DB.invoices) salesPost(d, 'invoice', AR);
  for (const d of DB.salesReceipts) salesPost(d, 'salesReceipt', d.depositAcct);
  for (const d of DB.creditMemos) salesPost(d, 'creditMemo', AR, -1);
  for (const p of DB.payments) payPost(p, 'payment', true);
  for (const b of DB.bills) purchasePost(b, 'bill', AP, partyName('vendor', b.vendorId));
  for (const b of DB.vendorCredits) purchasePost(b, 'vendorCredit', AP, partyName('vendor', b.vendorId), -1);
  for (const p of DB.billPayments) payPost(p, 'billPayment', false);
  for (const e of DB.expenses) purchasePost(e, 'expense', e.payAcct, partyName(e.payeeType, e.payeeId));
  for (const d of DB.deposits) {
    const r = fx(d);
    const src = { type: 'deposit', id: d.id, num: d.number, name: partyName(null, d.payeeId), memo: d.memo || '', ...cls(d) };
    add(d.date, d.depositAcct, sum(d.lines, lineAmount) * r, 0, src);
    for (const l of d.lines) add(d.date, l.acct, 0, lineAmount(l) * r, { ...src, memo: l.desc || src.memo });
  }
  for (const t of DB.transfers) {
    const src = { type: 'transfer', id: t.id, num: t.number, name: '', memo: t.memo || '', ...cls(t) };
    add(t.date, t.toAcct, num(t.amount), 0, src); add(t.date, t.fromAcct, 0, num(t.amount), src);
  }
  /* Stok opname: selisih × HPP ke akun selisih persediaan */
  for (const a of DB.stockAdjustments) {
    const src = { type: 'stockAdjustment', id: a.id, num: a.number, name: whName(a.warehouseId), memo: a.memo || 'Stok opname', ...cls(a) };
    for (const l of a.lines || []) {
      const it = getItem(l.itemId); if (!it) continue;
      const v = round2(num(l.diff) * num(l.cost ?? it.cost));
      add(a.date, INV, v, 0, { ...src, memo: 'Opname ' + it.name });
      add(a.date, a.acct || S('stock_adj'), 0, v, { ...src, memo: 'Opname ' + it.name });
    }
  }
  /* Penggajian: beban gaji & BPJS perusahaan; utang BPJS, PPh 21; kas dibayar */
  for (const pr of DB.payruns) {
    const t = payrunTotals(pr);
    const src = { type: 'payrun', id: pr.id, num: pr.number, name: 'Gaji ' + (pr.period || ''), memo: pr.memo || '', ...cls(pr) };
    add(pr.date, pr.salaryAcct || salaryAcctId(), t.gross, 0, { ...src, memo: 'Gaji & tunjangan' });
    add(pr.date, S('bpjs_exp'), t.employer, 0, { ...src, memo: 'BPJS ditanggung perusahaan' });
    add(pr.date, S('bpjs'), 0, t.employer + t.employee, { ...src, memo: 'Iuran BPJS' });
    add(pr.date, S('pph21'), 0, t.pph21, { ...src, memo: 'PPh 21 karyawan' });
    add(pr.date, pr.payAcct, 0, t.net, { ...src, memo: 'Gaji bersih dibayar' });
    add(pr.date, pr.deductAcct || S('oi'), 0, t.other, { ...src, memo: 'Potongan lain' });
    if (t.dplkC || t.dplkE) { add(pr.date, S('dplk_exp'), t.dplkC, 0, { ...src, memo: 'Iuran DPLK perusahaan' }); add(pr.date, S('dplk_pay'), 0, t.dplkC + t.dplkE, { ...src, memo: 'Iuran DPLK' }); }
  }
  /* Klaim biaya karyawan: diakui saat disetujui, utang reimbursement lunas saat dibayar */
  for (const c of DB.expenseClaims) {
    if (!['approved', 'paid'].includes(c.status)) continue;
    const src = { type: 'expenseClaim', id: c.id, num: c.number, name: employeeName(c.employeeId), memo: c.memo || '', ...cls(c) };
    const tot = sum(c.lines || [], l => l.amount);
    for (const l of c.lines || []) add(c.date, l.acct, num(l.amount), 0, { ...src, memo: l.desc || src.memo });
    add(c.date, S('reimb'), 0, tot, src);
    if (c.status === 'paid' && c.payAcct) { add(c.payDate || c.date, S('reimb'), tot, 0, { ...src, memo: 'Pembayaran klaim' }); add(c.payDate || c.date, c.payAcct, 0, tot, { ...src, memo: 'Pembayaran klaim' }); }
  }
  for (const j of DB.journals) {
    for (const l of j.lines) add(j.date, l.acct, num(l.debit), num(l.credit), { type: 'journal', id: j.id, num: j.number, name: partyName(null, l.partyId), memo: l.desc || j.memo || '', proj: l.projectId || j.projectId || '', loc: l.locationId || j.locationId || '' });
  }
  for (const f of LEDGER_EXT) f(add, S, cls);
  P.sort((a, b) => a.date.localeCompare(b.date));
  _ledger = P;
  return P;
}
/* Saldo akun (dalam arah saldo normalnya) */
function acctBalance(acctId, from = null, to = null) {
  const a = getAcct(acctId); if (!a) return 0;
  let s = 0;
  for (const p of ledger()) {
    if (p.acct !== acctId) continue;
    if (from && p.date < from) continue;
    if (to && p.date > to) continue;
    s += p.dr - p.cr;
  }
  return round2(isDebitNormal(a.type) ? s : -s);
}
function balancesMap(from = null, to = null, pred = null) {
  const m = {};
  for (const p of ledger()) {
    if (from && p.date < from) continue;
    if (to && p.date > to) continue;
    if (pred && !pred(p)) continue;
    m[p.acct] = (m[p.acct] || 0) + p.dr - p.cr;
  }
  const out = {};
  for (const a of DB.accounts) out[a.id] = round2(isDebitNormal(a.type) ? (m[a.id] || 0) : -(m[a.id] || 0));
  return out;
}
function fiscalYearStart(asOf) {
  const fm = DB.company.fiscalStartMonth || 1;
  let y = +asOf.slice(0, 4);
  if (+asOf.slice(5, 7) < fm) y--;
  return `${y}-${String(fm).padStart(2, '0')}-01`;
}
function plSummary(from, to, pred = null) {
  const b = balancesMap(from, to, pred);
  const r = { income: 0, oi: 0, cogs: 0, expense: 0, oe: 0 };
  for (const a of DB.accounts) if (r[a.type] !== undefined) r[a.type] += b[a.id];
  r.gross = r.income - r.cogs;
  r.net = r.gross - r.expense + r.oi - r.oe;
  return r;
}

/* ---------- Tutup buku ---------- */
const closeDate = () => DB.company.closeDate || '';
const isClosedDate = d => !!(closeDate() && d && d <= closeDate());

/* ---------- CRUD transaksi ---------- */
async function saveTxn(type, doc) {
  if (!doc.id) { doc.id = uid(); doc.created = new Date().toISOString(); }
  const saved = await putRecord(COLLECTION[type], doc);
  if (saved.number) bumpNumber(type, saved.number);
  return saved;
}
async function deleteTxn(type, id) {
  await delRecord(COLLECTION[type], id);
}
function txnRefs(type, id) {
  const ref = list => list.filter(p => (p.applied || []).some(a => a.docId === id));
  if (type === 'invoice') return [...ref(DB.payments), ...ref(DB.creditMemos)];
  if (type === 'bill') return [...ref(DB.billPayments), ...ref(DB.vendorCredits)];
  return [];
}
function getTxn(type, id) { return byId(COLLECTION[type], id); }
/* Daftar semua transaksi; total & saldo dalam Rupiah (h), juga dalam mata uang dokumen */
function allTxns() {
  const out = [];
  const push = (type, d, extra) => {
    const r = fx(d);
    out.push({ type, id: d.id, date: d.date, num: d.number, cur: curOf(d), rate: r, ...extra, totalDoc: extra.total, total: round2(extra.total * r), balance: round2((extra.balance || 0) * r), proj: d.projectId || '', loc: d.locationId || '' });
  };
  const closed = { key: 'closed', label: 'Selesai' };
  const creditSt = (type, d) => { const u = unappliedOf(type, d); return u > 0.004 ? { key: 'credit', label: `Kredit tersisa ${moneyC(u, curOf(d))}` } : { key: 'closed', label: type === 'payment' || type === 'billPayment' ? 'Selesai' : 'Terpakai' }; };
  DB.invoices.forEach(d => { const s = docStatus('invoice', d); push('invoice', d, { party: partyName('customer', d.customerId), partyId: d.customerId, total: s.total, balance: s.bal, status: s, due: d.dueDate, memo: d.memo }); });
  DB.salesReceipts.forEach(d => push('salesReceipt', d, { party: partyName('customer', d.customerId), partyId: d.customerId, total: salesTotals(d).total, status: { key: 'paid', label: 'Lunas' }, memo: d.memo }));
  DB.payments.forEach(d => push('payment', d, { party: partyName('customer', d.customerId), partyId: d.customerId, total: paymentAmount(d), status: creditSt('payment', d), memo: d.memo }));
  DB.creditMemos.forEach(d => push('creditMemo', d, { party: partyName('customer', d.customerId), partyId: d.customerId, total: -salesTotals(d).total, status: creditSt('creditMemo', d), memo: d.memo }));
  DB.estimates.forEach(d => { const s = docStatus('estimate', d); push('estimate', d, { party: partyName('customer', d.customerId), partyId: d.customerId, total: s.total, status: s, due: d.expiryDate, memo: d.memo }); });
  DB.bills.forEach(d => { const s = docStatus('bill', d); push('bill', d, { party: partyName('vendor', d.vendorId), partyId: d.vendorId, total: s.total, balance: s.bal, status: s, due: d.dueDate, memo: d.memo, approval: billApproved(d) ? '' : 'pending' }); });
  DB.billPayments.forEach(d => push('billPayment', d, { party: partyName('vendor', d.vendorId), partyId: d.vendorId, total: paymentAmount(d), status: creditSt('billPayment', d), memo: d.memo }));
  DB.vendorCredits.forEach(d => push('vendorCredit', d, { party: partyName('vendor', d.vendorId), partyId: d.vendorId, total: -purchaseTotals(d).payable, status: creditSt('vendorCredit', d), memo: d.memo }));
  DB.purchaseOrders.forEach(d => { const s = docStatus('purchaseOrder', d); push('purchaseOrder', d, { party: partyName('vendor', d.vendorId), partyId: d.vendorId, total: s.total, status: s, due: d.dueDate, memo: d.memo }); });
  DB.expenses.forEach(d => push('expense', d, { party: partyName(d.payeeType, d.payeeId), partyId: d.payeeId, total: purchaseTotal(d), status: { key: 'paid', label: 'Dibayar' }, memo: d.memo, acct: d.payAcct }));
  DB.deposits.forEach(d => push('deposit', d, { party: partyName(null, d.payeeId), partyId: d.payeeId, total: sum(d.lines, lineAmount), status: closed, memo: d.memo }));
  DB.transfers.forEach(d => push('transfer', d, { party: `${acctName(d.fromAcct)} → ${acctName(d.toAcct)}`, total: num(d.amount), status: closed, memo: d.memo }));
  DB.journals.forEach(d => push('journal', d, { party: '', total: sum(d.lines, l => l.debit), status: closed, memo: d.memo }));
  DB.salesOrders.forEach(d => { const s = soStatus(d); push('salesOrder', d, { party: partyName('customer', d.customerId), partyId: d.customerId, total: salesTotals(d).total, status: s, due: d.shipDate, memo: d.memo }); });
  DB.deliveries.forEach(d => push('delivery', d, { party: partyName('customer', d.customerId), partyId: d.customerId, total: 0, status: d.invoiceId ? { key: 'paid', label: 'Sudah difakturkan' } : { key: 'open', label: 'Belum difakturkan' }, memo: d.memo }));
  DB.stockTransfers.forEach(d => push('stockTransfer', d, { party: `${whName(d.fromWh)} → ${whName(d.toWh)}`, total: 0, status: closed, memo: d.memo }));
  DB.stockAdjustments.forEach(d => push('stockAdjustment', d, { party: whName(d.warehouseId), total: sum(d.lines || [], l => num(l.diff) * num(l.cost)), status: closed, memo: d.memo }));
  DB.payruns.forEach(d => push('payrun', d, { party: 'Gaji ' + (d.period || ''), total: payrunTotals(d).net, status: closed, memo: d.memo, acct: d.payAcct }));
  for (const f of TXN_EXT) f(push);
  DB.expenseClaims.forEach(d => push('expenseClaim', d, { party: employeeName(d.employeeId), partyId: d.employeeId, total: sum(d.lines || [], l => l.amount), status: claimStatus(d), memo: d.memo }));
  return out.sort((a, b) => b.date.localeCompare(a.date) || String(b.num).localeCompare(String(a.num)));
}
