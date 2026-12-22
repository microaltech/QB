'use strict';
/* Lapisan database (SQLite bawaan Node: node:sqlite) */
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

const COLLECTIONS = ['accounts', 'customers', 'vendors', 'items', 'invoices', 'salesReceipts', 'payments', 'creditMemos', 'estimates', 'bills', 'billPayments', 'vendorCredits', 'purchaseOrders', 'expenses', 'deposits', 'transfers', 'journals', 'reconciliations', 'bankLines', 'bankRules', 'recurring', 'budgets', 'assets', 'classes', 'salesOrders', 'deliveries', 'stockTransfers', 'stockAdjustments', 'payruns', 'expenseClaims', 'employees', 'warehouses', 'timeEntries', 'priceLists', 'promos', 'goodsReceipts', 'productions', 'landedCosts', 'employeeLoans', 'contracts', 'subscriptions', 'attendance', 'leaves', 'amortizations', 'requisitions', 'shifts', 'vouchers', 'opportunities', 'workOrders', 'loans', 'leases', 'instruments', 'allocRules', 'automations', 'audits', 'pdpRequests', 'rentals', 'forecasts', 'coopMembers', 'coopLoans', 'propUnits', 'tenancies', 'meterReads', 'campaigns', 'workCenters', 'mfgOrders', 'rmas', 'severances', 'assetMaint', 'assetAudits', 'customsDocs', 'tradeFins', 'agreements', 'policies', 'restoTables', 'restoOrders', 'students', 'franchisees', 'outletReports', 'revContracts', 'shareholders', 'shareMoves', 'dividends', 'investments', 'natura', 'kmsProjects', 'localTaxes', 'jobs', 'applicants', 'kpiReviews', 'hotelRooms', 'hotelStays', 'patients', 'visits', 'agriCycles', 'consProjects', 'devUnits', 'devSales', 'vehicles', 'vehicleLogs', 'trips', 'canvasRuns', 'bins', 'fxDerivs', 'vatRefunds', 'tickets', 'qcInspections', 'archiveDocs', 'tourPackages', 'pilgrims', 'devProjects', 'govContracts', 'taxIncentives', 'factorings', 'scfDeals', 'cashPools', 'garmentOrders', 'bookings', 'memberPkgs', 'fuelShifts', 'fuelDeliveries', 'printJobs', 'tfReceipts', 'collectRuns', 'rebatePrograms', 'principalClaims', 'bondedDocs', 'freightJobs', 'goldPieces', 'osContracts', 'eventJobs', 'capexRequests', 'cashCounts', 'rosters', 'pkwtContracts', 'zisTxns', 'bumdesShus', 'emissionLogs', 'tenders', 'bizTrips', 'trainings', 'shareOptions', 'kycProfiles', 'ltktReports', 'giftRegister', 'coiDecls', 'risks', 'jointRuns', 'oeeLogs', 'bookAdjs', 'tpDocs', 'shariaContracts', 'covenants', 'assetActions', 'nrvRuns', 'minePeriods', 'mineRehabs', 'bpjsClaims', 'wfPlans', 'grants', 'invProps', 'globeRuns', 'cutoffRuns', 'iaEngagements', 'iaFindings', 'corpCards', 'cardTxns', 'pawnLoans', 'finContracts', 'associates', 'provisions', 'admissions', 'p2pLenders', 'p2pLoans', 'ueDays', 'cryptoTxns', 'insPolicies', 'insClaims', 'pltBlocks', 'pltTbs', 'pltMills', 'pltSales', 'miFunds', 'miNavs', 'bkTrades', 'bprAccounts', 'bprLoans', 'agCampaigns', 'rxScripts', 'pbfReturns', 'crShipments', 'tplMoves', 'ntDeeds', 'lfMatters', 'ogBlocks', 'ippPlants', 'vhUnits', 'wrClaims', 'vyVoyages', 'pbmJobs', 'mlmMembers', 'mlmRuns', 'ryTitles', 'ispSubs', 'ukStudents', 'ukSemesters', 'ukGrants', 'exProducts', 'mmProducts', 'mmLicenses', 'gyMembers', 'hbTitles', 'hbShows', 'busRoutes', 'busTrips', 'fhTrips', 'labTests', 'labOrders', 'ocOrders', 'rmRuns', 'srgReceipts', 'mkOrders', 'prpListings', 'wtConns', 'wtRuns', 'pkLocs', 'pkDays', 'wsCodes', 'wsManifests', 'wsDisposals', 'txTickets', 'kvCurrencies', 'kvTrades', 'rmtTransfers', 'dyDeposits', 'dyLoans', 'dyPeriods', 'broCycles', 'psrUnits', 'psrRuns', 'psrRetribs', 'bskTypes', 'bskSavers', 'bskTx', 'flmFilms', 'lbrArtists', 'lbrTracks', 'lbrStatements', 'rflMoves', 'rflStates', 'tpiLots', 'tpiPays', 'rphJobs', 'rphKurban', 'aptUnits', 'aptRuns', 'aptSfUses', 'evcSites', 'evcDays', 'funCases', 'funPlots', 'funCareRuns', 'pmiCands', 'bimEnrolls', 'bimClasses', 'dcrKids', 'dcrLogs', 'dcrRuns', 'layFlocks', 'layDays', 'layDepRuns', 'layStates', 'rstLots', 'rstBatches', 'vetPets', 'vetDrugs', 'vetVisits', 'vetStays', 'artWorks', 'artAuctions', 'ibkPolicies', 'ibkClaims', 'bjkFiles', 'mbgSites', 'mbgPeriods', 'mbgDays', 'mbgOps', 'cwkMembers', 'cwkBookings', 'cwkMail', 'cwkRuns', 'fdlBatches', 'fdlAnimals', 'fdlCosts', 'fdlWeighs', 'wltHouses', 'wltHarvests', 'wltLots', 'wltDeps', 'wltSales', 'pgpFarmers', 'pgpAdvances', 'pgpBuys', 'pgpSales', 'pgpCounts', 'hvyUnits', 'hvyContracts', 'hvyLogs', 'hvyBills', 'asoMembers', 'asoDues', 'asoRecog', 'asoEvents', 'asoRegs', 'asoExams', 'asoCerts', 'bswPrograms', 'bswDonations', 'bswStudents', 'bswTerms', 'thuBuys', 'thuRuns', 'thuSales', 'thuWaste', 'bakProds', 'bakDrops', 'krtBlocks', 'krtTappers', 'krtTaps', 'krtAdvs', 'krtPays', 'krtSales', 'bbtBatches', 'bbtSales', 'gmcStations', 'gmcMembers', 'gmcTopups', 'gmcSessions', 'sfoBookings', 'sfoGear', 'sfoRents', 'ortContracts', 'ortVisits', 'ortPays', 'ortExtras', 'kosRooms', 'kosStays', 'kosReads', 'kosBills', 'udgPonds', 'udgBuys', 'udgCycles', 'udgFeeds', 'udgCosts', 'udgSamples', 'udgHarvests', 'hdpRacks', 'hdpPlants', 'hdpOuts', 'hdpSubs', 'swmBuys', 'swmRuns', 'swmOuts', 'swmBySales', 'mblOrders', 'psnStudents', 'psnBills', 'psnTx', 'msjTx', 'dwtTickets', 'dwtPays', 'dwtHomes', 'dwtStays', 'dwtHostPays', 'dwtPkgs', 'cstLots', 'cstBills', 'cstIceRuns', 'cstIceOuts', 'jmrBatches', 'jmrHarvests', 'jmrOuts', 'lbhSites', 'lbhCols', 'lbhCosts', 'lbhHarvests', 'lbhBottles', 'lbhOuts', 'lbhBySales', 'atsBuys', 'atsRuns', 'atsCons', 'btkMats', 'btkPieces', 'btkWagePays', 'btpMats', 'btpRuns', 'btpOuts', 'glcTickets', 'glcMblbPays', 'glcEquip', 'glcCloses', 'glcRecls', 'dvcTrips', 'dvcCourses', 'dvcGear', 'dvcRents', 'dvcMaint', 'simInstr', 'simCars', 'simEnroll', 'simSessions', 'simPays', 'simCarCosts', 'grmPonds', 'grmSeasons', 'grmCosts', 'grmHarvests', 'grmMoves', 'iknRaws', 'iknBatches', 'iknOuts', 'aqqAnimals', 'aqqOrders', 'aqqSavers', 'aqqDeposits', 'htcEggs', 'htcBatches', 'htcOuts', 'bsfWaste', 'bsfCycles', 'bsfFeeds', 'bsfMoves', 'plrRaws', 'plrRuns', 'plrMoves', 'pvsMoves', 'pvsProjects', 'swbPipes', 'swbJobs', 'swbPoints'];
/* Koleksi yang nomornya harus unik dalam satu perusahaan (tagihan memakai nomor dari pemasok) */
const UNIQUE_NUMBER = new Set(['invoices', 'salesReceipts', 'payments', 'creditMemos', 'estimates', 'billPayments', 'vendorCredits', 'purchaseOrders', 'expenses', 'deposits', 'transfers', 'journals', 'salesOrders', 'deliveries', 'stockTransfers', 'stockAdjustments', 'payruns', 'expenseClaims', 'workOrders']);
/* Koleksi transaksi yang memengaruhi buku besar (dikunci oleh tutup buku) */
const POSTING = new Set(['invoices', 'salesReceipts', 'payments', 'creditMemos', 'bills', 'billPayments', 'vendorCredits', 'expenses', 'deposits', 'transfers', 'journals', 'stockAdjustments', 'payruns', 'expenseClaims', 'deliveries', 'stockTransfers', 'goodsReceipts', 'productions', 'landedCosts', 'employeeLoans']);

function open(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS companies (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, settings TEXT NOT NULL DEFAULT '{}',
      rev INTEGER NOT NULL DEFAULT 0, epoch INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL, pass_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin','standard','viewer')), active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL, last_login TEXT
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS records (
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE, coll TEXT NOT NULL, id TEXT NOT NULL,
      data TEXT NOT NULL, rev INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL, updated_by TEXT,
      PRIMARY KEY (company_id, coll, id)
    );
    CREATE INDEX IF NOT EXISTS records_rev ON records(company_id, rev);
    CREATE TABLE IF NOT EXISTS audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT, company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      user_id TEXT, user_name TEXT, at TEXT NOT NULL, action TEXT NOT NULL, coll TEXT, rec_id TEXT, summary TEXT
    );
    CREATE INDEX IF NOT EXISTS audit_company ON audit(company_id, id);
    CREATE TABLE IF NOT EXISTS files (
      id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, data BLOB NOT NULL,
      created_at TEXT NOT NULL, created_by TEXT
    );
    CREATE TABLE IF NOT EXISTS company_kv (
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE, k TEXT NOT NULL, v TEXT NOT NULL,
      PRIMARY KEY (company_id, k)
    );
    CREATE TABLE IF NOT EXISTS share_links (
      token TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      coll TEXT NOT NULL, rec_id TEXT NOT NULL, created_at TEXT NOT NULL, created_by TEXT, views INTEGER NOT NULL DEFAULT 0, last_view TEXT
    );
    CREATE INDEX IF NOT EXISTS share_rec ON share_links(company_id, coll, rec_id);
    CREATE TABLE IF NOT EXISTS email_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT, company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      at TEXT NOT NULL, user_name TEXT, kind TEXT NOT NULL, coll TEXT, doc_id TEXT, tag TEXT,
      to_addr TEXT NOT NULL, subject TEXT, status TEXT NOT NULL, error TEXT
    );
    CREATE INDEX IF NOT EXISTS email_log_doc ON email_log(company_id, doc_id);
    CREATE TABLE IF NOT EXISTS snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT, company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL, created_by TEXT, kind TEXT NOT NULL, note TEXT, rev INTEGER NOT NULL,
      records INTEGER NOT NULL, size INTEGER NOT NULL, data BLOB NOT NULL
    );
    CREATE INDEX IF NOT EXISTS snapshots_company ON snapshots(company_id, id);
    CREATE TABLE IF NOT EXISTS record_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT, company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      coll TEXT NOT NULL, rec_id TEXT NOT NULL, rev INTEGER NOT NULL, action TEXT NOT NULL,
      data TEXT, at TEXT NOT NULL, user_id TEXT, user_name TEXT
    );
    CREATE INDEX IF NOT EXISTS history_rec ON record_history(company_id, coll, rec_id, id);
    CREATE TABLE IF NOT EXISTS api_keys (
      id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      name TEXT NOT NULL, prefix TEXT NOT NULL, key_hash TEXT NOT NULL UNIQUE, role TEXT NOT NULL,
      created_at TEXT NOT NULL, created_by TEXT, last_used TEXT, revoked INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS webhooks (
      id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      url TEXT NOT NULL, secret TEXT NOT NULL, events TEXT NOT NULL DEFAULT '[]', active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL, last_status TEXT, last_at TEXT
    );
    CREATE TABLE IF NOT EXISTS ext_refs (
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE, kind TEXT NOT NULL, ext_id TEXT NOT NULL,
      coll TEXT NOT NULL, rec_id TEXT NOT NULL, created_at TEXT NOT NULL,
      PRIMARY KEY (company_id, kind, ext_id)
    );
  `);
  // Migrasi kolom baru
  const cols = db.prepare('PRAGMA table_info(companies)').all().map(c => c.name);
  if (!cols.includes('close_hash')) db.exec('ALTER TABLE companies ADD COLUMN close_hash TEXT');
  const ucols = db.prepare('PRAGMA table_info(users)').all().map(c => c.name);
  if (!ucols.includes('totp_secret')) db.exec('ALTER TABLE users ADD COLUMN totp_secret TEXT');
  if (!ucols.includes('totp_enabled')) db.exec('ALTER TABLE users ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0');
  if (!ucols.includes('perms')) db.exec('ALTER TABLE users ADD COLUMN perms TEXT');
  if (!ucols.includes('backup_codes')) db.exec('ALTER TABLE users ADD COLUMN backup_codes TEXT');
  return db;
}

/* Jalankan fn di dalam transaksi */
function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { try { db.exec('ROLLBACK'); } catch (_) { /* abaikan */ } throw e; }
}

module.exports = { open, tx, COLLECTIONS, UNIQUE_NUMBER, POSTING };
