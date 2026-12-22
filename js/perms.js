/* =========================================================
   Hak akses per modul — dipakai bersama oleh browser (global)
   dan server (require). Level: 'edit' | 'view' | 'none'.
   ========================================================= */
(function (root) {
  'use strict';
  const MODULES = {
    sales: 'Penjualan & pelanggan',
    pos: 'Kasir (POS)',
    purchases: 'Pembelian & pengeluaran',
    inventory: 'Produk & persediaan',
    payroll: 'Karyawan & gaji',
    banking: 'Perbankan & kas',
    accounting: 'Akuntansi & pajak',
    reports: 'Laporan',
  };
  const LEVELS = { edit: 'Ubah', view: 'Lihat', none: 'Tanpa akses' };
  /* Koleksi data → modul pemiliknya */
  const COLL_MODULE = {
    invoices: 'sales', salesReceipts: 'sales', payments: 'sales', creditMemos: 'sales', estimates: 'sales', salesOrders: 'sales', deliveries: 'sales',
    customers: 'sales', timeEntries: 'sales', priceLists: 'sales', promos: 'sales', contracts: 'sales', subscriptions: 'sales', vouchers: 'sales', opportunities: 'sales', workOrders: 'sales', rentals: 'sales', propUnits: 'sales', tenancies: 'sales', meterReads: 'sales', campaigns: 'sales', workCenters: 'inventory', mfgOrders: 'inventory', rmas: 'sales', severances: 'payroll', assetMaint: 'accounting', assetAudits: 'accounting', customsDocs: 'purchases', tradeFins: 'banking', agreements: 'purchases', policies: 'accounting', restoTables: 'pos', restoOrders: 'pos', students: 'sales', franchisees: 'sales', outletReports: 'sales', revContracts: 'sales', shareholders: 'accounting', shareMoves: 'accounting', dividends: 'accounting', investments: 'accounting', natura: 'payroll', kmsProjects: 'accounting', localTaxes: 'accounting', jobs: 'payroll', applicants: 'payroll', kpiReviews: 'payroll', hotelRooms: 'sales', hotelStays: 'sales', patients: 'sales', visits: 'sales', agriCycles: 'inventory', consProjects: 'sales', devUnits: 'sales', devSales: 'sales', vehicles: 'inventory', vehicleLogs: 'inventory', trips: 'inventory', canvasRuns: 'inventory', bins: 'inventory', fxDerivs: 'accounting', vatRefunds: 'accounting', tickets: 'sales', qcInspections: 'inventory', archiveDocs: 'accounting', tourPackages: 'sales', pilgrims: 'sales', devProjects: 'accounting', govContracts: 'sales', taxIncentives: 'accounting', factorings: 'banking', scfDeals: 'banking', cashPools: 'banking', garmentOrders: 'sales', bookings: 'sales', memberPkgs: 'sales', fuelShifts: 'sales', fuelDeliveries: 'inventory', printJobs: 'sales', tfReceipts: 'sales', collectRuns: 'sales', rebatePrograms: 'sales', principalClaims: 'purchases', bondedDocs: 'inventory', freightJobs: 'sales', goldPieces: 'inventory', osContracts: 'sales', eventJobs: 'sales', capexRequests: 'accounting', cashCounts: 'banking', rosters: 'payroll', pkwtContracts: 'payroll', zisTxns: 'accounting', bumdesShus: 'accounting', emissionLogs: 'accounting', tenders: 'purchases', bizTrips: 'payroll', trainings: 'payroll', shareOptions: 'payroll', kycProfiles: 'sales', ltktReports: 'accounting', giftRegister: 'accounting', coiDecls: 'accounting', risks: 'accounting', jointRuns: 'inventory', oeeLogs: 'inventory', bookAdjs: 'accounting', tpDocs: 'accounting', shariaContracts: 'sales', covenants: 'banking', assetActions: 'accounting', nrvRuns: 'inventory', minePeriods: 'inventory', mineRehabs: 'accounting', bpjsClaims: 'sales', wfPlans: 'payroll', grants: 'accounting', invProps: 'accounting', globeRuns: 'accounting', cutoffRuns: 'accounting', iaEngagements: 'accounting', iaFindings: 'accounting', corpCards: 'purchases', cardTxns: 'purchases', pawnLoans: 'sales', finContracts: 'sales', associates: 'accounting', provisions: 'accounting', admissions: 'sales', p2pLenders: 'banking', p2pLoans: 'banking', ueDays: 'banking', cryptoTxns: 'accounting', insPolicies: 'sales', insClaims: 'sales', pltBlocks: 'inventory', pltTbs: 'inventory', pltMills: 'inventory', pltSales: 'inventory', miFunds: 'banking', miNavs: 'banking', bkTrades: 'banking', bprAccounts: 'banking', bprLoans: 'banking', agCampaigns: 'sales', rxScripts: 'sales', pbfReturns: 'inventory', crShipments: 'sales', tplMoves: 'inventory', ntDeeds: 'sales', lfMatters: 'sales', ogBlocks: 'accounting', ippPlants: 'accounting', vhUnits: 'inventory', wrClaims: 'inventory', vyVoyages: 'sales', pbmJobs: 'sales', mlmMembers: 'sales', mlmRuns: 'sales', ryTitles: 'inventory', ispSubs: 'sales', ukStudents: 'sales', ukSemesters: 'sales', ukGrants: 'accounting', exProducts: 'inventory', mmProducts: 'inventory', mmLicenses: 'sales', gyMembers: 'sales', hbTitles: 'sales', hbShows: 'sales', busRoutes: 'sales', busTrips: 'sales', fhTrips: 'sales', labTests: 'sales', labOrders: 'sales', ocOrders: 'sales', rmRuns: 'inventory', srgReceipts: 'sales', mkOrders: 'sales', prpListings: 'sales', wtConns: 'sales', wtRuns: 'sales', pkLocs: 'sales', pkDays: 'sales', wsCodes: 'inventory', wsManifests: 'inventory', wsDisposals: 'inventory', txTickets: 'sales', kvCurrencies: 'sales', kvTrades: 'sales', rmtTransfers: 'sales', dyDeposits: 'inventory', dyLoans: 'inventory', dyPeriods: 'inventory', broCycles: 'inventory', psrUnits: 'sales', psrRuns: 'sales', psrRetribs: 'sales', bskTypes: 'inventory', bskSavers: 'inventory', bskTx: 'inventory', flmFilms: 'sales', lbrArtists: 'sales', lbrTracks: 'sales', lbrStatements: 'sales', rflMoves: 'inventory', rflStates: 'inventory', tpiLots: 'sales', tpiPays: 'sales', rphJobs: 'sales', rphKurban: 'sales', aptUnits: 'sales', aptRuns: 'sales', aptSfUses: 'sales', evcSites: 'sales', evcDays: 'sales', funCases: 'sales', funPlots: 'sales', funCareRuns: 'sales', pmiCands: 'sales', bimEnrolls: 'sales', bimClasses: 'sales', dcrKids: 'sales', dcrLogs: 'sales', dcrRuns: 'sales', layFlocks: 'inventory', layDays: 'inventory', layDepRuns: 'inventory', layStates: 'inventory', rstLots: 'inventory', rstBatches: 'inventory', vetPets: 'sales', vetDrugs: 'sales', vetVisits: 'sales', vetStays: 'sales', artWorks: 'sales', artAuctions: 'sales', ibkPolicies: 'sales', ibkClaims: 'sales', bjkFiles: 'sales', mbgSites: 'sales', mbgPeriods: 'sales', mbgDays: 'sales', mbgOps: 'sales', cwkMembers: 'sales', cwkBookings: 'sales', cwkMail: 'sales', cwkRuns: 'sales', fdlBatches: 'inventory', fdlAnimals: 'inventory', fdlCosts: 'inventory', fdlWeighs: 'inventory', wltHouses: 'inventory', wltHarvests: 'inventory', wltLots: 'inventory', wltDeps: 'inventory', wltSales: 'inventory', pgpFarmers: 'purchases', pgpAdvances: 'purchases', pgpBuys: 'purchases', pgpSales: 'purchases', pgpCounts: 'purchases', hvyUnits: 'sales', hvyContracts: 'sales', hvyLogs: 'sales', hvyBills: 'sales', asoMembers: 'sales', asoDues: 'sales', asoRecog: 'sales', asoEvents: 'sales', asoRegs: 'sales', asoExams: 'sales', asoCerts: 'sales', bswPrograms: 'banking', bswDonations: 'banking', bswStudents: 'banking', bswTerms: 'banking', thuBuys: 'inventory', thuRuns: 'inventory', thuSales: 'inventory', thuWaste: 'inventory', bakProds: 'inventory', bakDrops: 'inventory', krtBlocks: 'inventory', krtTappers: 'inventory', krtTaps: 'inventory', krtAdvs: 'inventory', krtPays: 'inventory', krtSales: 'inventory', bbtBatches: 'inventory', bbtSales: 'inventory', gmcStations: 'sales', gmcMembers: 'sales', gmcTopups: 'sales', gmcSessions: 'sales', sfoBookings: 'sales', sfoGear: 'sales', sfoRents: 'sales', ortContracts: 'sales', ortVisits: 'sales', ortPays: 'sales', ortExtras: 'sales', kosRooms: 'sales', kosStays: 'sales', kosReads: 'sales', kosBills: 'sales', udgPonds: 'inventory', udgBuys: 'inventory', udgCycles: 'inventory', udgFeeds: 'inventory', udgCosts: 'inventory', udgSamples: 'inventory', udgHarvests: 'inventory', hdpRacks: 'inventory', hdpPlants: 'inventory', hdpOuts: 'inventory', hdpSubs: 'inventory', swmBuys: 'inventory', swmRuns: 'inventory', swmOuts: 'inventory', swmBySales: 'inventory', mblOrders: 'sales', psnStudents: 'sales', psnBills: 'sales', psnTx: 'sales', msjTx: 'banking', dwtTickets: 'sales', dwtPays: 'sales', dwtHomes: 'sales', dwtStays: 'sales', dwtHostPays: 'sales', dwtPkgs: 'sales', cstLots: 'inventory', cstBills: 'inventory', cstIceRuns: 'inventory', cstIceOuts: 'inventory', jmrBatches: 'inventory', jmrHarvests: 'inventory', jmrOuts: 'inventory', lbhSites: 'inventory', lbhCols: 'inventory', lbhCosts: 'inventory', lbhHarvests: 'inventory', lbhBottles: 'inventory', lbhOuts: 'inventory', lbhBySales: 'inventory', atsBuys: 'inventory', atsRuns: 'inventory', atsCons: 'inventory', btkMats: 'inventory', btkPieces: 'inventory', btkWagePays: 'inventory', btpMats: 'inventory', btpRuns: 'inventory', btpOuts: 'inventory', glcTickets: 'sales', glcMblbPays: 'banking', glcEquip: 'banking', glcCloses: 'banking', glcRecls: 'banking', dvcTrips: 'sales', dvcCourses: 'sales', dvcGear: 'inventory', dvcRents: 'sales', dvcMaint: 'inventory', simInstr: 'sales', simCars: 'inventory', simEnroll: 'sales', simSessions: 'sales', simPays: 'banking', simCarCosts: 'banking', grmPonds: 'inventory', grmSeasons: 'inventory', grmCosts: 'inventory', grmHarvests: 'inventory', grmMoves: 'inventory', iknRaws: 'inventory', iknBatches: 'inventory', iknOuts: 'inventory', aqqAnimals: 'sales', aqqOrders: 'sales', aqqSavers: 'sales', aqqDeposits: 'sales', htcEggs: 'inventory', htcBatches: 'inventory', htcOuts: 'inventory', bsfWaste: 'inventory', bsfCycles: 'inventory', bsfFeeds: 'inventory', bsfMoves: 'inventory', plrRaws: 'inventory', plrRuns: 'inventory', plrMoves: 'inventory', pvsMoves: 'sales', pvsProjects: 'sales', swbPipes: 'sales', swbJobs: 'sales', swbPoints: 'sales', shifts: 'pos',
    bills: 'purchases', billPayments: 'purchases', vendorCredits: 'purchases', purchaseOrders: 'purchases', expenses: 'purchases', vendors: 'purchases',
    expenseClaims: 'purchases', goodsReceipts: 'purchases', requisitions: 'purchases',
    items: 'inventory', stockTransfers: 'inventory', stockAdjustments: 'inventory', warehouses: 'inventory', productions: 'inventory', landedCosts: 'inventory',
    payruns: 'payroll', employees: 'payroll', employeeLoans: 'payroll', attendance: 'payroll', leaves: 'payroll',
    deposits: 'banking', transfers: 'banking', reconciliations: 'banking', bankLines: 'banking', bankRules: 'banking',
    accounts: 'accounting', journals: 'accounting', recurring: 'accounting', budgets: 'accounting', assets: 'accounting', classes: 'accounting', amortizations: 'accounting', leases: 'accounting', allocRules: 'accounting', audits: 'accounting', automations: 'accounting', pdpRequests: 'accounting', forecasts: 'accounting', coopMembers: 'banking', coopLoans: 'banking', loans: 'banking', instruments: 'banking',
  };
  const all = lvl => Object.fromEntries(Object.keys(MODULES).map(m => [m, lvl]));
  /* Paket hak akses siap pakai untuk peran "Standar" */
  const PRESETS = {
    standard: { label: 'Staf akuntansi (semua modul kecuali gaji)', perms: Object.assign(all('edit'), { payroll: 'none', reports: 'view' }) },
    sales: { label: 'Sales', perms: Object.assign(all('none'), { sales: 'edit', pos: 'edit', inventory: 'view', reports: 'view' }) },
    cashier: { label: 'Kasir', perms: Object.assign(all('none'), { pos: 'edit', sales: 'view', inventory: 'view' }) },
    warehouse: { label: 'Gudang', perms: Object.assign(all('none'), { inventory: 'edit', sales: 'view', purchases: 'view' }) },
    purchasing: { label: 'Pembelian', perms: Object.assign(all('none'), { purchases: 'edit', inventory: 'edit', reports: 'view' }) },
    payroll: { label: 'Staf penggajian / HR', perms: Object.assign(all('none'), { payroll: 'edit', purchases: 'view', reports: 'view' }) },
    custom: { label: 'Atur sendiri', perms: null },
  };
  /* Hak akses efektif pengguna: { modul: level } */
  function effective(user) {
    if (!user) return all('none');
    if (user.role === 'admin') return all('edit');
    if (user.role === 'viewer') return Object.assign(all('view'), { payroll: 'none' });
    let p = user.perms;
    if (typeof p === 'string') { try { p = JSON.parse(p); } catch (_) { p = null; } }
    const base = PRESETS[p && p.preset] && PRESETS[p.preset].perms ? PRESETS[p.preset].perms : PRESETS.standard.perms;
    const out = Object.assign({}, base);
    if (p && p.preset === 'custom' && p.modules) for (const m of Object.keys(MODULES)) if (LEVELS[p.modules[m]]) out[m] = p.modules[m];
    return out;
  }
  /* Bolehkah menulis catatan ini? (kasir boleh mencatat penjualan POS & pelanggan umum) */
  function canWrite(user, coll, data) {
    const e = effective(user), mod = COLL_MODULE[coll];
    if (!mod) return user && user.role !== 'viewer';
    if (e[mod] === 'edit') return true;
    if (e.pos === 'edit' && data && ((coll === 'salesReceipts' && data.posSale) || (coll === 'customers' && data.posDefault))) return true;
    return false;
  }
  function presetLabel(user) {
    if (!user || user.role !== 'standard') return '';
    let p = user.perms; if (typeof p === 'string') { try { p = JSON.parse(p); } catch (_) { p = null; } }
    return (PRESETS[p && p.preset] || PRESETS.standard).label;
  }
  const api = { MODULES, LEVELS, COLL_MODULE, PRESETS, effective, canWrite, presetLabel };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PERMS = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
