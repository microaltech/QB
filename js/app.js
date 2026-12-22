'use strict';
/* =========================================================
   Shell aplikasi: navigasi, menu "+ Baru", pencarian, event global
   ========================================================= */
const NAV = [
  ['dashboard', '#/dashboard', 'Dasbor', 'home'],
  ['sales', '#/sales', 'Penjualan', 'sales'],
  ['customers', '#/customers', 'Pelanggan', 'people'],
  ['products', '#/products', 'Produk &amp; Layanan', 'box'],
  ['expenses', '#/expenses', 'Pengeluaran', 'expense'],
  ['vendors', '#/vendors', 'Pemasok', 'people'],
  ['inventory', '#/stock', 'Persediaan', 'box'],
  ['payroll', '#/payroll', 'Karyawan &amp; Gaji', 'people'],
  ['pos', '#/pos', 'Kasir', 'sales'],
  ['industry', '#/industry', 'Usaha khusus', 'spark'],
  ['banking', '#/banking', 'Perbankan', 'bank'],
  ['accounting', '#/accounts', 'Akuntansi', 'book'],
  ['reports', '#/reports', 'Laporan', 'chart'],
  ['assistant', '#/assistant', 'Asisten AI', 'spark'],
  ['settings', '#/settings', 'Pengaturan', 'gear'],
];
const NEW_MENU = [
  ['Pelanggan', [['invoice', 'Faktur'], ['payment', 'Terima pembayaran'], ['estimate', 'Penawaran'], ['salesReceipt', 'Kuitansi penjualan'], ['creditMemo', 'Nota kredit'], ['salesOrder', 'Pesanan penjualan'], ['delivery', 'Surat jalan'], ['customer', 'Pelanggan baru']]],
  ['Pemasok', [['expense', 'Pengeluaran'], ['bill', 'Tagihan'], ['billPayment', 'Bayar tagihan'], ['purchaseOrder', 'Pesanan pembelian'], ['vendorCredit', 'Kredit pemasok'], ['goodsReceipt', 'Penerimaan barang'], ['expenseClaim', 'Klaim biaya karyawan'], ['aiReceipt', 'Pengeluaran dari foto struk (AI)'], ['vendor', 'Pemasok baru']]],
  ['Lainnya', [['deposit', 'Setoran bank'], ['transfer', 'Transfer'], ['journal', 'Jurnal umum'], ['recurring', 'Transaksi berulang'], ['asset', 'Aset tetap'], ['item', 'Produk/layanan']]],
  ['Persediaan & gaji', [['stockTransfer', 'Transfer stok'], ['stockAdjustment', 'Stok opname'], ['production', 'Produksi'], ['landedCost', 'Biaya pendaratan'], ['payrun', 'Proses gaji'], ['employeeLoan', 'Kasbon karyawan'], ['timeEntry', 'Catat waktu kerja'], ['employee', 'Karyawan baru']]],
];

route('/dashboard', p => pageDashboard(p), 'dashboard');
route('/sales', p => pageSales(p), 'sales');
route('/invoices', p => pageInvoices(p), 'sales');
route('/estimates', p => pageEstimates(p), 'sales');
route('/purchase-orders', p => pagePurchaseOrders(p), 'expenses');
route('/assets', p => pageAssets(p), 'accounting');
route('/budgets', () => pageBudgets(), 'accounting');
route('/budget/:id', id => pageBudget(id), 'accounting');
route('/recurring', p => pageRecurring(p), 'accounting');
route('/classes', () => pageClasses(), 'accounting');
route('/email-settings', () => pageEmailSettings(), 'settings');
route('/backups', () => pageBackups(), 'settings');
route('/customers', p => pageCustomers(p), 'customers');
route('/customer/:id', (id, p) => contactDetail('customer', id, p), 'customers');
route('/products', p => pageProducts(p), 'products');
route('/expenses', p => pageExpenses(p), 'expenses');
route('/vendors', p => pageVendors(p), 'vendors');
route('/vendor/:id', (id, p) => contactDetail('vendor', id, p), 'vendors');
route('/banking', p => pageBanking(p), 'banking');
route('/reconcile', p => pageReconcileStart(p), 'banking');
route('/reconcile/run', p => pageReconcileRun(p), 'banking');
route('/accounts', p => pageAccounts(p), 'accounting');
route('/account/:id', (id, p) => pageAccount(id, p), 'accounting');
route('/journals', p => pageJournals(p), 'accounting');
route('/tax', p => pageTax(p), 'accounting');
route('/reports', () => pageReports(), 'reports');
route('/report/:key', (k, p) => pageReport(k, p), 'reports');
route('/settings', () => { afterRender(bindSettings); return pageSettings(); }, 'settings');
route('/users', () => pageUsers(), 'settings');
route('/audit', p => pageAudit(p), 'settings');
route('/profile', () => pageProfile(), 'settings');
route('/sales-orders', p => pageSalesOrders(p), 'sales');
route('/deliveries', p => pageDeliveries(p), 'sales');
route('/stock', p => pageStock(p), 'inventory');
route('/stock-transfers', () => pageStockTransfers(), 'inventory');
route('/stock-counts', () => pageStockCounts(), 'inventory');
route('/warehouses', () => pageWarehouses(), 'inventory');
route('/payroll', () => pagePayroll(), 'payroll');
route('/employees', p => pageEmployees(p), 'payroll');
route('/claims', p => pageClaims(p), 'payroll');
route('/time', p => pageTime(p), 'payroll');
route('/pos', () => pagePOS(), 'pos');
route('/doc-settings', () => pageDocSettings(), 'settings');
route('/import', p => pageImport(p), 'settings');
route('/migrate', p => pageMigrate(p), 'settings');
route('/integrations', () => pageIntegrations(), 'settings');
route('/labels', p => pageLabels(p), 'inventory');
route('/price-lists', () => pagePriceLists(), 'sales');
route('/receipts', p => pageReceipts(p), 'expenses');
route('/production', () => pageProduction(), 'inventory');
route('/landed-costs', () => pageLandedCosts(), 'inventory');
route('/petty-cash', () => pagePettyCash(), 'banking');
route('/loans', () => pageLoans(), 'payroll');
route('/group', () => pageGroup(), 'settings');
route('/assistant', () => pageAssistant(), 'assistant');
route('/collections', () => pageCollections(), 'sales');
route('/contracts', () => pageContracts(), 'sales');
route('/subscriptions', () => pageSubscriptions(), 'sales');
route('/consignment', () => pageConsignment(), 'inventory');
route('/approvals', () => pageApprovals(), 'expenses');
route('/bulk-pay', p => { afterRender(bindBulkPay); return pageBulkPay(p); }, 'expenses');
route('/vendor-inbox', () => pageVendorInbox(), 'expenses');
route('/attendance', p => pageAttendance(p), 'payroll');
route('/leaves', () => pageLeaves(), 'payroll');
route('/fx-reval', p => pageFxReval(p), 'accounting');
route('/tax-calendar', p => pageTaxCalendar(p), 'accounting');
route('/custom-reports', () => pageCustomReports(), 'reports');
route('/anomalies', p => pageAnomalies(p), 'reports');
route('/amortization', p => pageAmortization(p), 'accounting');
route('/close', p => pageClose(p), 'accounting');
route('/mrp', p => pageMRP(p), 'inventory');
route('/count-scan', p => pageCountScan(p), 'inventory');
route('/requisitions', p => pageRequisitions(p), 'expenses');
route('/shifts', p => pageShifts(p), 'pos');
route('/loyalty', p => pageLoyalty(p), 'sales');
route('/late-fees', () => pageLateFees(), 'sales');
route('/project-budgets', p => pageProjectBudgets(p), 'accounting');
route('/accountant', () => pageAccountant(), 'settings');
route('/security', () => pageSecurity(), 'settings');
route('/data-feeds', () => pageDataFeeds(), 'settings');
route('/doc-inbox', () => pageDocInbox(), 'expenses');
route('/cash-sim', p => pageCashSim(p), 'accounting');
route('/pipeline', p => pageCRM(p), 'sales');
route('/work-orders', p => pageWorkOrders(p), 'sales');
route('/marketplace', () => pageMarketplace(), 'sales');
route('/esign', () => pageEsign(), 'sales');
route('/financing', p => pageFinancing(p), 'banking');
route('/leases', p => pageLeases(p), 'banking');
route('/time-deposits', p => pageTimeDeposits(p), 'banking');
route('/giro', p => pageGiro(p), 'banking');
route('/allocations', p => pageAllocations(p), 'accounting');
route('/frameworks', p => pageFrameworks(p), 'accounting');
route('/audit-pack', p => pageAuditPack(p), 'accounting');
route('/automations', () => pageAutomations(), 'settings');
route('/privacy', p => pageMyPrivacy(p), 'settings');
route('/cloud-backup', p => pageCloudBackup(p), 'settings');
route('/rentals', p => pageRentals(p), 'sales');
route('/rolling-forecast', p => pageForecast(p), 'accounting');
route('/industry', () => pageIndustry(), 'industry');
route('/coop', p => pageCoop(p), 'industry');
route('/property', p => pageProperty(p), 'industry');
route('/resto', p => pageResto(p), 'industry');
route('/school', p => pageSchool(p), 'industry');
route('/franchise', p => pageFranchise(p), 'industry');
route('/ecl', p => pageEcl(p), 'accounting');
route('/impairment', p => pageImpairment(p), 'accounting');
route('/calk', p => pageCalk(p), 'accounting');
route('/rev-contracts', p => pageRevContracts(p), 'sales');
route('/equity', p => pageEquity(p), 'accounting');
route('/investments', p => pageInvestments(p), 'accounting');
route('/natura', p => pageNatura(p), 'payroll');
route('/recruit', p => pageRecruit(p), 'payroll');
route('/kpi', p => pageKpi(p), 'payroll');
route('/hotel', p => pageHotel(p), 'industry');
route('/clinic', p => pageClinic(p), 'industry');
route('/agri', p => pageAgri(p), 'industry');
route('/construct', p => pageConstruct(p), 'industry');
route('/realestate', p => pageRealEstate(p), 'industry');
route('/sak', p => pageSak(p), 'accounting');
route('/gov', p => pageGov(p), 'sales');
route('/factoring', p => pageFactoring(p), 'banking');
route('/cash-pool', () => pageCashPool(), 'banking');
route('/dataroom', () => pageDataRoom(), 'banking');
route('/fleet', p => pageFleet(p), 'inventory');
route('/canvas', p => pageCanvas(p), 'inventory');
route('/picking', p => pagePicking(p), 'inventory');
route('/fx-deriv', p => pageFxDeriv(p), 'accounting');
route('/helpdesk', p => pageHelpdesk(p), 'sales');
route('/qc', p => pageQc(p), 'inventory');
route('/archive', p => pageArchive(p), 'accounting');
route('/travel', p => pageTravel(p), 'industry');
route('/garment', p => pageGarment(p), 'industry');
route('/salon', p => pageSalon(p), 'industry');
route('/fuel', p => pageFuel(p), 'industry');
route('/print', () => pagePrint(), 'industry');
route('/invoice-exchange', p => pageInvoiceExchange(p), 'sales');
route('/field-collect', p => pageFieldCollect(p), 'sales');
route('/rebates', () => pageRebates(), 'sales');
route('/principal-claims', () => pagePrincipalClaims(), 'purchases');
route('/bonded', p => pageBonded(p), 'industry');
route('/freight', p => pageFreight(p), 'industry');
route('/gold', p => pageGold(p), 'industry');
route('/outsourcing', p => pageOutsourcing(p), 'industry');
route('/events', p => pageEvents(p), 'industry');
route('/capex', p => pageCapex(p), 'accounting');
route('/breakeven', p => pageBreakeven(p), 'accounting');
route('/cash-count', () => pageCashCount(), 'banking');
route('/tax-plan', p => pageTaxPlan(p), 'accounting');
route('/whistleblowing', () => pageWhistle(), 'settings');
route('/roster', p => pageRoster(p), 'payroll');
route('/pkwt', () => pageEmpContracts(), 'payroll');
route('/benefits', p => pageBenefits(p), 'payroll');
route('/zis', p => pageZis(p), 'accounting');
route('/bumdes', p => pageBumdes(p), 'accounting');
route('/emissions', p => pageEmissions(p), 'accounting');
route('/channels', p => pageChannels(p), 'sales');
route('/het', p => pageHet(p), 'sales');
route('/tenders', p => pageTenders(p), 'expenses');
route('/biz-trips', p => pageBizTrips(p), 'payroll');
route('/training', p => pageTraining(p), 'payroll');
route('/esop', () => pageEsop(), 'payroll');
route('/aml', p => pageAml(p), 'accounting');
route('/gifts', p => pageGifts(p), 'accounting');
route('/risks', p => pageRisks(p), 'accounting');
route('/joint-products', p => pageJointProducts(p), 'inventory');
route('/oee', p => pageOee(p), 'inventory');
route('/agri-perf', p => pageGrow(p), 'industry');
route('/books', p => pageBooks(p), 'accounting');
route('/confirmations', p => pageConfirmations(p), 'accounting');
route('/sharia', p => pageSharia(p), 'sales');
route('/covenants', p => pageCovenants(p), 'banking');
route('/saas-metrics', p => pageSaasMetrics(p), 'sales');
route('/asset-actions', p => pageAssetActions(p), 'accounting');
route('/inv-plan', p => pageInvPlan(p), 'inventory');
route('/mining', p => pageMining(p), 'industry');
route('/bpjs-claims', p => pageBpjsClaims(p), 'industry');
route('/workforce-plan', p => pageWorkforcePlan(p), 'payroll');
route('/grants', p => pageGrants(p), 'accounting');
route('/held-for-sale', p => pageHeldForSale(p), 'accounting');
route('/inv-property', p => pageInvProperty(p), 'accounting');
route('/pillar2', p => pagePillar2(p), 'accounting');
route('/xbrl', p => pageXbrl(p), 'accounting');
route('/cutoff', p => pageCutoff(p), 'accounting');
route('/internal-audit', p => pageInternalAudit(p), 'accounting');
route('/corp-cards', p => pageCorpCards(p), 'purchases');
route('/pawn', p => pagePawn(p), 'industry');
route('/multifinance', p => pageMultifinance(p), 'industry');
route('/associates', p => pageAssociates(p), 'accounting');
route('/provisions', p => pageProvisions(p), 'accounting');
route('/inpatient', p => pageInpatient(p), 'industry');
route('/p2p', p => pageP2p(p), 'industry');
route('/emoney', p => pageEmoney(p), 'industry');
route('/crypto', p => pageCrypto(p), 'industry');
route('/insurer', p => pageInsurer(p), 'industry');
route('/plantation', p => pagePlantation(p), 'industry');
route('/mi', p => pageMi(p), 'industry');
route('/broker', p => pageBroker(p), 'industry');
route('/bpr', p => pageBpr(p), 'industry');
route('/pph22-online', p => pageOl22(p), 'industry');
route('/agency', p => pageAgency(p), 'industry');
route('/pharmacy', p => pagePharmacy(p), 'industry');
route('/pbf', p => pagePbf(p), 'industry');
route('/courier', p => pageCourier(p), 'industry');
route('/3pl', p => pageTpl(p), 'industry');
route('/notary', p => pageNotary(p), 'industry');
route('/lawfirm', p => pageLawfirm(p), 'industry');
route('/oilgas', p => pageOilgas(p), 'industry');
route('/ipp', p => pageIpp(p), 'industry');
route('/dealer', p => pageDealer(p), 'industry');
route('/warranty', p => pageWarranty(p), 'industry');
route('/voyage', p => pageVoyage(p), 'industry');
route('/stevedoring', p => pageStevedoring(p), 'industry');
route('/mlm', p => pageMlm(p), 'industry');
route('/publisher', p => pagePublisher(p), 'industry');
route('/isp', p => pageIsp(p), 'industry');
route('/campus', p => pageCampus(p), 'industry');
route('/tobacco', p => pageTobacco(p), 'industry');
route('/alcohol', p => pageAlcohol(p), 'industry');
route('/gym', p => pageGym(p), 'industry');
route('/cinema', p => pageCinema(p), 'industry');
route('/bus', p => pageBus(p), 'industry');
route('/fishing', p => pageFishing(p), 'industry');
route('/lab', p => pageLab(p), 'industry');
route('/optical', p => pageOptical(p), 'industry');
route('/ricemill', p => pageRicemill(p), 'industry');
route('/srg', p => pageSrg(p), 'industry');
route('/escrow', p => pageEscrow(p), 'industry');
route('/property-agent', p => pagePropAgent(p), 'industry');
route('/water-utility', p => pageWaterUtility(p), 'industry');
route('/parking', p => pageParking(p), 'industry');
route('/waste-b3', p => pageWasteB3(p), 'industry');
route('/ticketing', p => pageTicketing(p), 'industry');
route('/money-changer', p => pageMoneyChanger(p), 'industry');
route('/remittance', p => pageRemittance(p), 'industry');
route('/dairy', p => pageDairy(p), 'industry');
route('/broiler', p => pageBroiler(p), 'industry');
route('/traditional-market', p => pageTraditionalMarket(p), 'industry');
route('/waste-bank', p => pageWasteBank(p), 'industry');
route('/film-production', p => pageFilmProduction(p), 'industry');
route('/music-label', p => pageMusicLabel(p), 'industry');
route('/lpg-agent', p => pageLpgAgent(p), 'industry');
route('/water-depot', p => pageWaterDepot(p), 'industry');
route('/fish-auction', p => pageFishAuction(p), 'industry');
route('/abattoir', p => pageAbattoir(p), 'industry');
route('/apartment', p => pageApartment(p), 'industry');
route('/ev-charging', p => pageEvCharging(p), 'industry');
route('/funeral', p => pageFuneral(p), 'industry');
route('/migrant-workers', p => pageMigrantWorkers(p), 'industry');
route('/tutoring', p => pageTutoring(p), 'industry');
route('/daycare', p => pageDaycare(p), 'industry');
route('/layer-farm', p => pageLayerFarm(p), 'industry');
route('/coffee-roastery', p => pageCoffeeRoastery(p), 'industry');
route('/vet-clinic', p => pageVetClinic(p), 'industry');
route('/art-gallery', p => pageArtGallery(p), 'industry');
route('/insurance-broker', p => pageInsuranceBroker(p), 'industry');
route('/vehicle-agency', p => pageVehicleAgency(p), 'industry');
route('/mbg-kitchen', p => pageMbgKitchen(p), 'industry');
route('/coworking', p => pageCoworking(p), 'industry');
route('/feedlot', p => pageFeedlot(p), 'industry');
route('/swiftlet', p => pageSwiftlet(p), 'industry');
route('/crop-collector', p => pageCropCollector(p), 'industry');
route('/heavy-equipment', p => pageHeavyEquipment(p), 'industry');
route('/association', p => pageAssociation(p), 'industry');
route('/scholarship', p => pageScholarship(p), 'industry');
route('/tofu-factory', p => pageTofuFactory(p), 'industry');
route('/bakery-consign', p => pageBakeryConsign(p), 'industry');
route('/rubber', p => pageRubber(p), 'industry');
route('/nursery', p => pageNursery(p), 'industry');
route('/game-center', p => pageGameCenter(p), 'industry');
route('/photo-studio', p => pagePhotoStudio(p), 'industry');
route('/orthodontic', p => pageOrthodontic(p), 'industry');
route('/boarding-house', p => pageBoardingHouse(p), 'industry');
route('/shrimp-pond', p => pageShrimpPond(p), 'industry');
route('/hydroponics', p => pageHydroponics(p), 'industry');
route('/sawmill', p => pageSawmill(p), 'industry');
route('/furniture', p => pageFurniture(p), 'industry');
route('/pesantren', p => pagePesantren(p), 'industry');
route('/mosque', p => pageMosque(p), 'industry');
route('/tourism-village', p => pageTourismVillage(p), 'industry');
route('/cold-storage', p => pageColdStorage(p), 'industry');
route('/mushroom', p => pageMushroom(p), 'industry');
route('/apiary', p => pageApiary(p), 'industry');
route('/essential-oil', p => pageEssentialOil(p), 'industry');
route('/batik', p => pageBatik(p), 'industry');
route('/block-plant', p => pageBlockPlant(p), 'industry');
route('/quarry', p => pageQuarry(p), 'industry');
route('/dive-center', p => pageDiveCenter(p), 'industry');
route('/driving-school', p => pageDrivingSchool(p), 'industry');
route('/salt-pond', p => pageSaltPond(p), 'industry');
route('/fish-drying', p => pageFishDrying(p), 'industry');
route('/aqiqah', p => pageAqiqah(p), 'industry');
route('/hatchery', p => pageHatchery(p), 'industry');
route('/maggot', p => pageMaggot(p), 'industry');
route('/plastic-recycle', p => pagePlasticRecycle(p), 'industry');
route('/solar-install', p => pageSolarInstall(p), 'industry');
route('/borewell', p => pageBorewell(p), 'industry');
route('/donors', p => pageDonors(p), 'industry');
route('/mfg', p => pageMfg(p), 'inventory');
route('/inv-analysis', p => pageInvAnalysis(p), 'inventory');
route('/rma', p => pageRma(p), 'sales');
route('/severance', p => pageSeverance(p), 'payroll');
route('/pph21-recon', p => pagePph21Recon(p), 'payroll');
route('/asset-care', p => pageAssetCare(p), 'accounting');
route('/shipments', p => pageShipments(p), 'sales');
route('/snap', () => pageSnap(), 'settings');
route('/developer', () => pageDeveloper(), 'settings');
route('/sso', () => pageSso(), 'settings');
route('/credit-risk', p => pageCreditRisk(p), 'sales');
route('/sustainability', p => pageSustainability(p), 'reports');
route('/dedupe', p => pageDedupe(p), 'settings');
route('/trade', p => pageTrade(p), 'expenses');
route('/sod', () => pageSod(), 'settings');
route('/vendor-score', p => pageVendorScore(p), 'expenses');
route('/agreements', p => pageAgreements(p), 'expenses');
route('/insurance', p => pageInsurance(p), 'accounting');
route('/owner-summary', () => { afterRender(root => drawOwnerSummaryCfg($('[data-os-box]', root))); return pageHead('Ringkasan Bulanan') + settingsTabs('#/owner-summary') + '<div data-os-box></div>'; }, 'settings');


function buildChrome() {
  $('#nav').innerHTML = NAV.map(([k, href, label, ic]) => `<a href="${href}" data-nav="${k}">${icon(ic, 20)}<span>${label}</span></a>`).join('');
  $('#new-menu').innerHTML = NEW_MENU.map(([g, items]) => `<div class="nm-col"><h4>${g}</h4>${items.map(([t, l]) => `<button data-new="${t}">${l}</button>`).join('')}</div>`).join('');
  updateChrome();
}
function updateChrome() {
  $('#company-name').innerHTML = esc(DB.company.name) + (isRemote() && API.user?.accountant ? ` <a class="pill acct-pill" href="#/accountant" title="Anda membuka perusahaan klien">Akuntan</a>` : '');
  document.title = DB.company.name + ' · BukuKas';
  const um = $('#user-menu');
  if (isRemote() && API.user) {
    const u = API.user;
    const initials = u.name.split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();
    um.innerHTML = `<div class="dropdown"><button class="avatar" data-dd title="${esc(u.name)}">${esc(initials)}</button>
      <div class="dd-menu"><div class="dd-info"><b>${esc(u.name)}</b><span class="muted small">${esc(u.email)}</span><span class="pill role-${u.role}">${ROLE_LABEL[u.role]}</span></div>
      <a href="#/profile">Profil saya</a><a href="#/security">Keamanan &amp; perangkat</a><a href="#/accountant">Portal akuntan</a>${can('admin') ? '<a href="#/users">Pengguna &amp; peran</a><a href="#/audit">Riwayat aktivitas</a>' : ''}<button data-logout>Keluar</button></div></div>`;
    $('.side-foot').textContent = 'Tersinkron dengan server';
  } else { um.innerHTML = ''; $('.side-foot').textContent = 'Mode lokal · data di browser ini'; }
  applyNavPerms();
  offlineIndicator();
}

function startNew(t, partyId) {
  $('#new-menu').classList.remove('open');
  if (!can('write')) { toast('Peran Anda hanya dapat melihat data', 'err'); return; }
  if (!canMod(typeModule(t), 'edit')) { toast('Anda tidak memiliki akses ubah untuk modul ini', 'err'); return; }
  const party = partyId || '';
  switch (t) {
    case 'customer': return openContactForm('customer');
    case 'vendor': return openContactForm('vendor');
    case 'item': return openItemForm();
    case 'employee': return openEmployeeForm(null);
    case 'timeEntry': return openTimeForm(null);
    case 'aiReceipt': return aiReceiptFlow();
    case 'salesOrder': return openTxn(t, null, { customerId: party });
    case 'delivery': return openDeliveryForm(null, { customerId: party });
    case 'recurring': return openRecurringForm(null);
    case 'asset': return openAssetForm(null);
    case 'invoice': case 'salesReceipt': case 'estimate': case 'creditMemo': return openTxn(t, null, { customerId: party });
    case 'payment': return openTxn(t, null, { customerId: party });
    case 'bill': case 'billPayment': case 'purchaseOrder': case 'vendorCredit': return openTxn(t, null, { vendorId: party });
    case 'expense': {
      const preset = {};
      if (party) { preset.payeeId = party; preset.payeeType = getVendor(party) ? 'vendor' : 'customer'; }
      if (currentRoute?.path === '/banking' && currentRoute.params.acct) preset.payAcct = currentRoute.params.acct;
      return openTxn(t, null, preset);
    }
    case 'deposit': return openTxn(t, null, currentRoute?.params.acct ? { depositAcct: currentRoute.params.acct } : {});
    case 'transfer': return openTxn(t, null, currentRoute?.params.acct ? { fromAcct: currentRoute.params.acct } : {});
    default: return openTxn(t, null, {});
  }
}

/* ---------- Pencarian global ---------- */
function runSearch(q) {
  const box = $('#search-results');
  q = q.trim().toLowerCase();
  if (q.length < 2) { box.classList.remove('open'); return; }
  const res = [];
  DB.customers.filter(c => c.name.toLowerCase().includes(q)).slice(0, 5).forEach(c => res.push(`<a href="#/customer/${c.id}"><span class="pill">Pelanggan</span>${esc(c.name)}</a>`));
  DB.vendors.filter(c => c.name.toLowerCase().includes(q)).slice(0, 5).forEach(c => res.push(`<a href="#/vendor/${c.id}"><span class="pill">Pemasok</span>${esc(c.name)}</a>`));
  DB.items.filter(i => (i.name + ' ' + i.sku).toLowerCase().includes(q)).slice(0, 4).forEach(i => res.push(`<a href="#" data-item="${i.id}"><span class="pill">Produk</span>${esc(i.name)}</a>`));
  DB.accounts.filter(a => (a.name + ' ' + a.code).toLowerCase().includes(q)).slice(0, 4).forEach(a => res.push(`<a href="#/account/${a.id}"><span class="pill">Akun</span>${esc(acctLabel(a))}</a>`));
  allTxns().filter(t => [t.num, t.party, t.memo, String(Math.round(t.total))].some(x => String(x || '').toLowerCase().includes(q))).slice(0, 8)
    .forEach(t => res.push(`<a href="#" data-open="${t.type}" data-id="${t.id}"><span class="pill">${TXN_TYPES[t.type].label}</span>${esc(t.num || '')} · ${esc(t.party)} <span class="muted">${fmtDate(t.date)} · ${money(t.total)}</span></a>`));
  box.innerHTML = res.length ? res.join('') : '<div class="muted pad">Tidak ditemukan.</div>';
  box.classList.add('open');
}

/* ---------- Tooltip ---------- */
function initTooltip() {
  const tip = $('#tip');
  document.addEventListener('mouseover', e => {
    const el = e.target.closest('[data-tip]');
    if (!el) { tip.classList.remove('show'); return; }
    tip.textContent = el.dataset.tip; tip.classList.add('show');
  });
  document.addEventListener('mousemove', e => {
    if (!tip.classList.contains('show')) return;
    const w = tip.offsetWidth;
    tip.style.left = Math.min(window.innerWidth - w - 8, e.clientX + 14) + 'px';
    tip.style.top = (e.clientY + 16) + 'px';
  });
}

/* ---------- Event global ---------- */
document.addEventListener('click', async e => {
  const t = e.target;
  const dd = t.closest('[data-dd]');
  $$('.dropdown.open').forEach(d => { if (!dd || d !== dd.parentElement) d.classList.remove('open'); });
  if (dd) { dd.parentElement.classList.toggle('open'); return; }
  if (!t.closest('#new-menu') && !t.closest('#btn-new')) $('#new-menu').classList.remove('open');
  if (!t.closest('.search-wrap')) $('#search-results').classList.remove('open');

  let el;
  if ((el = t.closest('#btn-new'))) { $('#new-menu').classList.toggle('open'); return; }
  if ((el = t.closest('[data-new]'))) { e.preventDefault(); startNew(el.dataset.new, el.dataset.party); return; }
  if ((el = t.closest('[data-open]'))) { e.preventDefault(); $('#search-results').classList.remove('open'); openTxn(el.dataset.open, el.dataset.id); return; }
  if ((el = t.closest('[data-est-invoice]'))) { if (can('write')) convertEstimate(el.dataset.estInvoice); return; }
  if ((el = t.closest('[data-po-bill]'))) { if (can('write')) convertPO(el.dataset.poBill); return; }
  if (t.closest('[data-remind-overdue]')) { sendOverdueReminders(); return; }
  if (handleBizClick(t, e)) return;
  if (t.closest('[data-recur-new]')) { openRecurringForm(null); return; }
  if ((el = t.closest('[data-recur-edit]'))) { e.preventDefault(); openRecurringForm(el.dataset.recurEdit); return; }
  if ((el = t.closest('[data-recur-run]'))) { if (can('write')) runRecurringNow(el.dataset.recurRun); else toast('Peran Anda hanya dapat melihat data', 'err'); return; }
  if (t.closest('[data-budget-new]')) { openBudgetNew(); return; }
  if (t.closest('[data-asset-new]')) { openAssetForm(null); return; }
  if ((el = t.closest('[data-asset-edit]'))) { e.preventDefault(); openAssetForm(el.dataset.assetEdit); return; }
  if ((el = t.closest('[data-asset-sched]'))) { openAssetSchedule(el.dataset.assetSched); return; }
  if ((el = t.closest('[data-asset-dispose]'))) { openAssetDispose(el.dataset.assetDispose); return; }
  if (t.closest('[data-dep-run]')) { openDepreciationRun(); return; }
  if ((el = t.closest('[data-class-new]'))) { openClassForm(el.dataset.classNew); return; }
  if ((el = t.closest('[data-class-edit]'))) { openClassForm(null, el.dataset.classEdit); return; }
  if ((el = t.closest('[data-fp-csv]'))) { exportFakturPajakCSV(el.dataset.fpCsv); return; }
  if ((el = t.closest('[data-nsfp-fill]'))) { fillNSFP(el.dataset.nsfpFill); return; }
  if (t.closest('[data-export-now]')) { exportBackup(); return; }
  if ((el = t.closest('[data-receive]'))) { const inv = getTxn('invoice', el.dataset.receive); openPaymentForm('payment', null, { customerId: inv.customerId, docId: inv.id }); return; }
  if ((el = t.closest('[data-paybill]'))) { const b = getTxn('bill', el.dataset.paybill); openPaymentForm('billPayment', null, { vendorId: b.vendorId, docId: b.id }); return; }
  if ((el = t.closest('[data-print]')) && el.dataset.print.includes(':')) { const [ty, id] = el.dataset.print.split(':'); printDoc(ty, id); return; }
  if ((el = t.closest('[data-contact]'))) { openContactForm(el.dataset.contact, el.dataset.id || null); return; }
  if ((el = t.closest('[data-item]')) && !el.closest('.modal')) { e.preventDefault(); $('#search-results').classList.remove('open'); openItemForm(el.dataset.item || null); return; }
  if ((el = t.closest('[data-acct-new]'))) { e.preventDefault(); openAccountForm(null); return; }
  if ((el = t.closest('[data-acct-edit]'))) { openAccountForm(el.dataset.acctEdit); return; }
  if ((el = t.closest('[data-acct-del]'))) {
    const a = getAcct(el.dataset.acctDel);
    if (await confirmDialog(`Hapus akun "${esc(a.name)}"?`, { okText: 'Hapus', danger: true })) { try { await delRecord('accounts', a.id); toast('Akun dihapus'); } catch (e) { toast(errMsg(e), 'err'); } refresh(); }
    return;
  }
  if ((el = t.closest('[data-fav]'))) {
    const fav = lsGet('bukukas.fav', ['pl', 'bs', 'ar_aging']);
    const k = el.dataset.fav, i = fav.indexOf(k);
    if (i >= 0) fav.splice(i, 1); else fav.push(k);
    lsSet('bukukas.fav', fav); refresh(); return;
  }
  if (t.closest('[data-rpt-xlsx]')) { exportReportXlsx(); return; }
  if (t.closest('[data-rpt-csv]') && _lastReport) { download(`${_lastReport.key}-${todayISO()}.csv`, '﻿' + _lastReport.csv, 'text/csv'); return; }
  if (t.closest('[data-logout]')) { logout(); return; }
  if (t.closest('[data-user-new]')) { openUserForm(null); return; }
  if ((el = t.closest('[data-user-edit]'))) { const u = ($('[data-users]')?._users || []).find(x => x.id === el.dataset.userEdit); if (u) openUserForm(u); return; }
  if (t.closest('#btn-menu')) { document.body.classList.toggle('nav-open'); return; }
  if (t.closest('#scrim')) { document.body.classList.remove('nav-open'); return; }
});
/* Filter list: perubahan input → query string */
let _filterTimer = null;
document.addEventListener('input', e => {
  if (e.target.id === 'search') { runSearch(e.target.value); return; }
  const f = e.target.closest('#main [data-filters]');
  if (!f || e.target.type !== 'search' && !e.target.classList.contains('search')) return;
  clearTimeout(_filterTimer);
  _filterTimer = setTimeout(() => { const pos = e.target.selectionStart; setQuery({ [e.target.name]: e.target.value }); setTimeout(() => { const s = $(`#main [data-filters] [name="${e.target.name}"]`); if (s) { s.focus(); try { s.setSelectionRange(pos, pos); } catch (_) {} } }, 0); }, 300);
});
document.addEventListener('change', e => {
  if (e.target.matches('input[data-import]')) { importBackupFile(e.target); return; }
  const f = e.target.closest('#main [data-filters]');
  if (!f || e.target.classList.contains('search') || e.target.type === 'file' || !e.target.name) return;
  const v = e.target.type === 'checkbox' ? (e.target.checked ? e.target.value : '') : e.target.value;
  const patch = { [e.target.name]: v };
  if (e.target.name === 'p' && v === 'custom') { patch.from = currentRoute.params.from || todayISO().slice(0, 8) + '01'; patch.to = currentRoute.params.to || todayISO(); }
  setQuery(patch);
});
/* Pilihan periode dasbor ada di page-head, bukan di [data-filters] */
document.addEventListener('change', e => {
  if (e.target.name === 'p' && e.target.closest('#main .page-head')) setQuery({ p: e.target.value });
});
document.addEventListener('keydown', e => {
  if (e.key === '/' && !e.target.closest('input,textarea,select') && !$('#modals').children.length) { e.preventDefault(); $('#search').focus(); }
});

window.addEventListener('hashchange', () => { if (!document.body.classList.contains('auth-mode')) render(); });
window.addEventListener('storage', e => { if (!isRemote() && e.key === STORE_KEY) { loadDB(); refresh(); } });

/* Server tak terjangkau: buka salinan data terakhir di perangkat ini */
async function startOffline() {
  API.mode = 'remote'; DB = emptyDB();
  const at = await offlineLoadCache();
  if (!at) { API.mode = 'local'; return false; }
  buildChrome(); setOffline(true); enterApp();
  toast(`Offline — menampilkan data per ${fmtDate(at.slice(0, 10))} ${at.slice(11, 16)}. Perubahan dikirim saat tersambung.`);
  return true;
}
(async function start() {
  initTooltip();
  API.mode = await detectMode();
  if (!isRemote() && location.protocol !== 'file:' && localStorage.getItem(LAST_KEY) && await startOffline()) return;
  if (!isRemote()) { loadDB(); buildChrome(); enterApp(); return; }
  DB = emptyDB();
  buildChrome();
  try {
    const me = await apiFetch('GET', '/me');
    API.user = me.user;
    await loadRemote();
    enterApp();
    offlineLoadBox(); if (OFFLINE.box.length) offlineFlush();
  } catch (e) {
    if (e.status === 0 && await startOffline()) return;
    showAuth(e.status === 401 ? '' : e.message);
  }
})();

/* Aksi global untuk modul tambahan (gaji, persediaan, pesanan, dll.) */
function handleBizClick(t, e) {
  const W = fn => { if (!can('write')) { toast('Peran Anda hanya dapat melihat data', 'err'); return true; } fn(); return true; };
  const A = fn => { if (!can('admin')) { toast('Hanya admin yang dapat melakukan tindakan ini', 'err'); return true; } fn(); return true; };
  let el;
  const H = [
    ['[data-emp-new]', () => W(() => openEmployeeForm(null))],
    ['[data-emp-edit]', x => { e.preventDefault(); return W(() => openEmployeeForm(x.dataset.empEdit)); }],
    ['[data-payroll-cfg]', () => A(openPayrollSettings)],
    ['[data-payrun-new]', () => W(() => openPayrunForm(null))],
    ['[data-claim-new]', () => W(() => openClaimForm(null))],
    ['[data-claim-approve]', x => A(() => approveClaim(x.dataset.claimApprove))],
    ['[data-claim-pay]', x => W(() => payClaim(x.dataset.claimPay))],
    ['[data-time-new]', () => W(() => openTimeForm(null))],
    ['[data-time-edit]', x => { e.preventDefault(); return W(() => openTimeForm(x.dataset.timeEdit)); }],
    ['[data-bill-unbilled]', x => W(() => invoiceUnbilled(x.dataset.billUnbilled))],
    ['[data-wh-new]', () => A(() => openWarehouseForm(null))],
    ['[data-wh-edit]', x => { e.preventDefault(); return A(() => openWarehouseForm(x.dataset.whEdit)); }],
    ['[data-reorder]', x => W(() => reorderItem(x.dataset.reorder))],
    ['[data-so-deliver]', x => W(() => openDeliveryForm(null, { soId: x.dataset.soDeliver }))],
    ['[data-so-invoice]', x => W(() => convertSO(x.dataset.soInvoice))],
    ['[data-dn-invoice]', x => W(() => convertDelivery(x.dataset.dnInvoice))],
    ['[data-statement]', x => { openStatement(x.dataset.statement); return true; }],
    ['[data-bulk-statements]', () => W(bulkStatements)],
    ['[data-bill-approve]', x => A(() => approveBill(x.dataset.billApprove))],
    ['[data-bill-approve-all]', () => A(async () => { for (const b of pendingBillApprovals()) await approveBill(b.id); })],
    ['[data-rpt-sched]', x => A(() => openReportSchedule(x.dataset.rptSched))],
    ['[data-coretax]', x => { exportCoretax(x.dataset.coretax); return true; }],
    ['[data-quick-receipt]', () => { quickReceipt(); return true; }],
    ['[data-bupot]', () => { exportBupot(); return true; }],
  ];
  for (const [sel, fn] of H) if ((el = t.closest(sel))) return fn(el) !== false;
  for (const [sel, fn] of CLICK_EXT) if ((el = t.closest(sel))) return fn(el, e, { W, A }) !== false;
  return false;
}
