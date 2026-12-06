'use strict';
/* =========================================================
   Bagan akun standar & data contoh
   ========================================================= */
function defaultAccounts() {
  const A = (id, code, name, type, sys, desc) => ({ id, code, name, type, sys: sys || null, desc: desc || '', active: true });
  return [
    A('a1000', '1-1000', 'Kas Kecil', 'bank'),
    A('a1010', '1-1010', 'Bank BCA', 'bank'),
    A('a1020', '1-1020', 'Bank Mandiri', 'bank'),
    A('a1100', '1-1100', 'Piutang Usaha', 'ar', 'ar'),
    A('a1200', '1-1200', 'Persediaan Barang', 'inventory', 'inventory'),
    A('a1300', '1-1300', 'Biaya Dibayar di Muka', 'oca'),
    A('a1500', '1-1500', 'Peralatan Kantor', 'fa'),
    A('a1510', '1-1510', 'Kendaraan', 'fa'),
    A('a1590', '1-1590', 'Akumulasi Penyusutan', 'fa'),
    A('a2000', '2-2000', 'Utang Usaha', 'ap', 'ap'),
    A('a2100', '2-2100', 'Kartu Kredit Perusahaan', 'cc'),
    A('a2200', '2-2200', 'PPN Keluaran', 'ocl', 'tax'),
    A('a2300', '2-2300', 'Utang Gaji', 'ocl'),
    A('a2500', '2-2500', 'Pinjaman Bank', 'ltl'),
    A('a3000', '3-3000', 'Modal Pemilik', 'equity', 'capital'),
    A('a3100', '3-3100', 'Prive', 'equity'),
    A('a3200', '3-3200', 'Laba Ditahan', 'equity', 'retained'),
    A('a4000', '4-4000', 'Penjualan Barang', 'income', 'income'),
    A('a4100', '4-4100', 'Pendapatan Jasa', 'income'),
    A('a4900', '4-4900', 'Diskon Penjualan', 'income', 'discount'),
    A('a5000', '5-5000', 'Harga Pokok Penjualan', 'cogs', 'cogs'),
    A('a6000', '6-6000', 'Beban Gaji & Upah', 'expense'),
    A('a6100', '6-6100', 'Beban Sewa', 'expense'),
    A('a6200', '6-6200', 'Beban Listrik & Air', 'expense'),
    A('a6300', '6-6300', 'Beban Internet & Telepon', 'expense'),
    A('a6400', '6-6400', 'Beban Iklan & Pemasaran', 'expense'),
    A('a6500', '6-6500', 'Beban Perlengkapan Kantor', 'expense'),
    A('a6600', '6-6600', 'Beban Transportasi & Pengiriman', 'expense'),
    A('a6700', '6-6700', 'Beban Penyusutan', 'expense'),
    A('a6800', '6-6800', 'Beban Administrasi Bank', 'expense'),
    A('a6900', '6-6900', 'Beban Lain-lain', 'expense', 'expense'),
    A('a7000', '7-7000', 'Pendapatan Bunga', 'oi'),
    A('a8000', '8-8000', 'Beban Bunga', 'oe'),
    ...SYS_ACCOUNTS.map(([id, code, name, type, sys]) => A(id, code, name, type, sys)),
  ].sort((x, y) => x.code.localeCompare(y.code));
}
function freshCompany() {
  const db = emptyDB();
  db.accounts = defaultAccounts();
  return db;
}

function buildDemoData() {
  const db = freshCompany();
  const rnd = mulberry32(20261205);
  const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
  const pick = arr => arr[Math.floor(rnd() * arr.length)];
  db.company = Object.assign(db.company, {
    name: 'CV Rumah Dekorasi Nusantara', legalName: 'CV Rumah Dekorasi Nusantara',
    email: 'admin@contoh-dekorasi.id', phone: '021-555-0123',
    address: 'Jl. Melati Raya No. 12\nJakarta Selatan 12345', npwp: '01.234.567.8-901.000',
    payInstructions: 'Transfer ke Bank BCA 123-456-7890 a.n. CV Rumah Dekorasi Nusantara\nCantumkan nomor faktur pada berita transfer.',
    currencies: [{ code: 'USD', rate: 16250 }, { code: 'SGD', rate: 12100 }],
    nsfpPrefix: '010.000-26.', nsfpStart: 10001, nsfpEnd: 10400,
  });
  const T = todayISO();
  const C = (name, company, email, phone, address, terms = 30) => ({ id: uid(), name, company, email, phone, address, terms, npwp: '', notes: '', active: true });
  db.customers = [
    C('PT Maju Jaya Properti', 'PT Maju Jaya Properti', 'finance@majujaya.example', '021-7000-111', 'Jl. Sudirman Kav. 5, Jakarta'),
    C('Hotel Nusantara Indah', 'Hotel Nusantara Indah', 'purchasing@hni.example', '0361-700-222', 'Jl. Pantai Kuta 8, Bali'),
    C('Kafe Senja', 'Kafe Senja', 'halo@kafesenja.example', '0812-3456-7890', 'Jl. Braga 21, Bandung', 14),
    C('CV Sinar Abadi', 'CV Sinar Abadi', 'admin@sinarabadi.example', '031-500-333', 'Jl. Darmo 45, Surabaya'),
    C('Budi Santoso', '', 'budi.s@mail.example', '0813-1111-2222', 'Perum Griya Asri B-7, Depok', 7),
    C('Rumah Makan Selera Kita', 'Rumah Makan Selera Kita', 'selerakita@mail.example', '0274-600-444', 'Jl. Malioboro 99, Yogyakarta', 14),
    C('Apartemen Taman Sari', 'PT Taman Sari Residence', 'bm@tamansari.example', '021-8000-555', 'Jl. Gatot Subroto 1, Jakarta'),
  ];
  const walkIn = C('Pelanggan Umum', '', '', '', '', 0);
  db.customers.push(walkIn);
  const sgCust = Object.assign(C('Singapore Living Pte Ltd', 'Singapore Living Pte Ltd', 'ap@sgliving.example', '+65-6000-1234', '10 Anson Road, Singapore 079903', 30), { currency: 'USD' });
  db.customers.push(sgCust);
  db.customers[0].npwp = '02.345.678.9-012.000'; db.customers[1].npwp = '03.456.789.0-123.000'; db.customers[3].npwp = '04.567.890.1-234.000'; db.customers[6].npwp = '05.678.901.2-345.000';
  const V = (name, email, phone, terms = 30) => ({ id: uid(), name, company: name, email, phone, address: '', terms, npwp: '', notes: '', active: true });
  db.vendors = [
    V('CV Kayu Jati Lestari', 'order@kayujati.example', '0291-555-01'),
    V('PT Tekstil Nusantara', 'sales@tekstilnus.example', '022-555-02'),
    V('Ibu Sari (Pemilik Ruko)', '', '0815-555-03', 0),
    V('Penyedia Listrik & Air', '', '', 14),
    V('PT Koneksi Cepat', 'billing@koneksi.example', '021-555-05', 14),
    V('Percetakan Kilat', 'cetak@kilat.example', '021-555-06'),
    V('Ekspedisi Cepat Sampai', 'cs@ekspedisi.example', '021-555-07', 14),
  ];
  const [vKayu, vTekstil, vSewa, vListrik, vNet, vCetak, vKirim] = db.vendors;
  const I = (name, sku, type, price, cost, incomeAcct, qtyStart = 0, desc = '') => ({ id: uid(), name, sku, type, desc, price, cost, incomeAcct, expenseAcct: type === 'service' ? 'a6900' : 'a5000', qtyStart, taxable: true, active: true });
  db.items = [
    I('Kursi Rotan Klasik', 'KR-001', 'inventory', 850000, 500000, 'a4000', 100, 'Kursi rotan anyaman tangan'),
    I('Meja Kayu Jati', 'MJ-002', 'inventory', 3500000, 2000000, 'a4000', 20, 'Meja makan jati 6 kursi'),
    I('Lampu Hias Bambu', 'LH-003', 'inventory', 450000, 250000, 'a4000', 80),
    I('Bantal Sofa Tenun', 'BS-004', 'inventory', 175000, 80000, 'a4000', 120),
    I('Gorden Custom (per m²)', 'GC-005', 'noninventory', 275000, 150000, 'a4000', 0),
    I('Jasa Desain Interior', 'JD-100', 'service', 5000000, 0, 'a4100', 0, 'Konsultasi & desain interior'),
    I('Jasa Pemasangan', 'JP-101', 'service', 750000, 0, 'a4100', 0),
  ];
  const [kursi, meja, lampu, bantal, gorden, desain, pasang] = db.items;
  gorden.expenseAcct = 'a5000';
  const K = (kind, name, customerId = '') => ({ id: uid(), kind, name, customerId, notes: '', active: true });
  const projHotel = K('project', 'Renovasi Lobi Hotel Nusantara', db.customers[1].id), projApt = K('project', 'Interior Unit Contoh Taman Sari', db.customers[6].id);
  const locJkt = K('location', 'Toko Jakarta'), locBdg = K('location', 'Showroom Bandung');
  db.classes = [projHotel, projApt, locJkt, locBdg];
  const projFor = c => c === db.customers[1] ? projHotel.id : c === db.customers[6] ? projApt.id : '';

  db.seq = {};
  const nextNo = type => { db.seq[type] = (db.seq[type] || 1000) + 1; return TXN_TYPES[type].prefix + db.seq[type]; };
  const startMonth = addMonths(T, -6);
  let lastKayuBill = null;
  // Saldo awal
  const openDate = addDays(startMonth, -1);
  const invValue = db.items.reduce((s, it) => s + it.qtyStart * it.cost, 0);
  db.journals.push({
    id: uid(), number: nextNo('journal'), date: openDate, memo: 'Saldo awal',
    lines: [
      { acct: 'a1010', debit: 180000000, credit: 0, desc: 'Saldo awal Bank BCA' },
      { acct: 'a1020', debit: 60000000, credit: 0, desc: 'Saldo awal Bank Mandiri' },
      { acct: 'a1000', debit: 5000000, credit: 0, desc: 'Saldo awal kas' },
      { acct: 'a1200', debit: invValue, credit: 0, desc: 'Saldo awal persediaan' },
      { acct: 'a1500', debit: 45000000, credit: 0, desc: 'Peralatan kantor' },
      { acct: 'a1510', debit: 150000000, credit: 0, desc: 'Mobil pengiriman' },
      { acct: 'a2500', debit: 0, credit: 100000000, desc: 'Pinjaman bank' },
      { acct: 'a3000', debit: 0, credit: 340000000 + invValue, desc: 'Modal pemilik' },
    ]
  });

  const regulars = db.customers.filter(c => c !== walkIn);
  const QTY = () => new Map([[kursi, [2, 10]], [meja, [1, 3]], [lampu, [2, 12]], [bantal, [4, 20]], [gorden, [8, 30]], [desain, [1, 1]], [pasang, [1, 3]]]);
  const qmap = QTY();
  const lineFor = it => { const [a, b] = qmap.get(it) || [1, 1]; return { itemId: it.id, desc: it.desc || it.name, qty: ri(a, b), rate: it.price, taxable: true }; };

  for (let m = 0; m <= 6; m++) {
    const ms = addMonths(startMonth, m);
    const D = d => addDays(ms, d - 1);
    const ok = d => d <= T;
    const daysAgo = d => daysBetween(d, T);
    // Sewa
    if (ok(D(1))) db.expenses.push({ id: uid(), number: nextNo('expense'), date: D(1), payeeType: 'vendor', payeeId: vSewa.id, payAcct: 'a1010', method: 'Transfer Bank', memo: 'Sewa ruko ' + MONTHS_LONG[+ms.slice(5, 7) - 1], locationId: locJkt.id, pphType: 'pph42', pphRate: 10, lines: [{ acct: 'a6100', desc: 'Sewa ruko bulanan', qty: 1, rate: 12000000 }] });
    // Setor PPh bulan lalu (paling lambat tgl 15)
    if (ok(D(10)) && m > 0) {
      const prev = addMonths(ms, -1), pe = monthEnd(prev);
      const sumPph = k => db.expenses.filter(e => e.pphType === k && e.date >= prev && e.date <= pe).reduce((s2, e) => s2 + Math.round(e.lines.reduce((a, l) => a + l.qty * l.rate, 0) * e.pphRate / 100), 0);
      const lines = [['a2230', 'pph42', 'Setor PPh 4(2) sewa'], ['a2220', 'pph23', 'Setor PPh 23 jasa']].map(([acct, k, desc]) => ({ acct, desc: desc + ' ' + MONTHS_LONG[+prev.slice(5, 7) - 1], qty: 1, rate: sumPph(k) })).filter(l => l.rate);
      if (lines.length) db.expenses.push({ id: uid(), number: nextNo('expense'), date: D(10), payeeType: '', payeeId: '', payAcct: 'a1010', method: 'Transfer Bank', memo: 'Setoran PPh masa ' + MONTHS_LONG[+prev.slice(5, 7) - 1], lines });
    }
    // Tagihan listrik
    if (ok(D(5))) {
      const b = { id: uid(), number: 'PLA-' + ms.slice(0, 7).replace('-', ''), date: D(5), dueDate: D(19), vendorId: vListrik.id, memo: 'Listrik & air', lines: [{ acct: 'a6200', desc: 'Tagihan listrik & air', qty: 1, rate: ri(25, 38) * 100000 }] };
      db.bills.push(b);
      if (daysAgo(b.date) > 12) db.billPayments.push({ id: uid(), number: nextNo('billPayment'), date: D(16), vendorId: vListrik.id, payAcct: 'a1010', method: 'Transfer Bank', memo: '', applied: [{ docId: b.id, amount: purchaseTotal(b) }] });
    }
    // Internet (kartu kredit)
    if (ok(D(7))) db.expenses.push({ id: uid(), number: nextNo('expense'), date: D(7), payeeType: 'vendor', payeeId: vNet.id, payAcct: 'a2100', method: 'Kartu Kredit', memo: 'Internet kantor', lines: [{ acct: 'a6300', desc: 'Internet 100 Mbps', qty: 1, rate: 850000 }] });
    // Pembelian persediaan
    if (ok(D(9))) {
      const b = { id: uid(), number: 'KJL-' + ri(3000, 9999), date: D(9), dueDate: D(39), vendorId: vKayu.id, memo: 'Restok furnitur', lines: [
        { itemId: kursi.id, desc: kursi.name, qty: ri(22, 35), rate: kursi.cost },
        { itemId: meja.id, desc: meja.name, qty: ri(4, 8), rate: meja.cost },
        { itemId: lampu.id, desc: lampu.name, qty: ri(15, 30), rate: lampu.cost },
      ] };
      db.bills.push(b);
      if (daysAgo(b.date) > 40) db.billPayments.push({ id: uid(), number: nextNo('billPayment'), date: D(36), vendorId: vKayu.id, payAcct: 'a1010', method: 'Transfer Bank', memo: '', applied: [{ docId: b.id, amount: purchaseTotal(b) }] });
      lastKayuBill = b;
    }
    if (ok(D(12))) {
      const b = { id: uid(), number: 'TN-' + ri(100, 999), date: D(12), dueDate: D(42), vendorId: vTekstil.id, memo: 'Bahan tenun & gorden', taxRate: 11, lines: [
        { itemId: bantal.id, desc: bantal.name, qty: ri(40, 70), rate: bantal.cost, taxable: true },
        { acct: 'a5000', desc: 'Kain gorden', qty: 1, rate: ri(30, 60) * 100000, taxable: true },
      ] };
      db.bills.push(b);
      if (daysAgo(b.date) > 45) db.billPayments.push({ id: uid(), number: nextNo('billPayment'), date: D(40), vendorId: vTekstil.id, payAcct: 'a1020', method: 'Transfer Bank', memo: '', applied: [{ docId: b.id, amount: purchaseTotal(b) }] });
    }
    // Iklan
    if (ok(D(14))) db.expenses.push({ id: uid(), number: nextNo('expense'), date: D(14), payeeType: 'vendor', payeeId: vCetak.id, payAcct: 'a2100', method: 'Kartu Kredit', memo: 'Promosi', lines: [{ acct: 'a6400', desc: 'Iklan media sosial & brosur', qty: 1, rate: ri(15, 40) * 100000 }] });
    // Pengiriman
    if (ok(D(18))) db.expenses.push({ id: uid(), number: nextNo('expense'), date: D(18), payeeType: 'vendor', payeeId: vKirim.id, payAcct: 'a1010', method: 'Transfer Bank', memo: '', pphType: 'pph23', pphRate: 2, locationId: m % 2 ? locBdg.id : locJkt.id, lines: [{ acct: 'a6600', desc: 'Jasa ekspedisi pengiriman barang', qty: 1, rate: ri(8, 20) * 100000 }] });
    // Perlengkapan
    if (ok(D(20))) db.expenses.push({ id: uid(), number: nextNo('expense'), date: D(20), payeeType: '', payeeId: '', payAcct: 'a1000', method: 'Tunai', memo: 'ATK', lines: [{ acct: 'a6500', desc: 'Alat tulis & perlengkapan', qty: 1, rate: ri(3, 9) * 100000 }] });
    // Gaji
    if (ok(D(25)) && ms < addMonths(T, -2)) db.expenses.push({ id: uid(), number: nextNo('expense'), date: D(25), payeeType: '', payeeId: '', payAcct: 'a1010', method: 'Transfer Bank', memo: 'Gaji karyawan', lines: [{ acct: 'a6000', desc: 'Gaji 6 karyawan', qty: 1, rate: 22000000 }] });
    // Biaya bank & bunga
    const eom = monthEnd(ms);
    if (ok(eom)) {
      db.expenses.push({ id: uid(), number: nextNo('expense'), date: eom, payeeType: '', payeeId: '', payAcct: 'a1010', method: 'Transfer Bank', memo: 'Biaya admin bank', lines: [{ acct: 'a6800', desc: 'Biaya administrasi', qty: 1, rate: 25000 }, { acct: 'a8000', desc: 'Bunga pinjaman', qty: 1, rate: 850000 }] });
      db.deposits.push({ id: uid(), number: nextNo('deposit'), date: eom, depositAcct: 'a1010', payeeId: '', memo: 'Bunga jasa giro', lines: [{ acct: 'a7000', desc: 'Bunga jasa giro', qty: 1, rate: ri(80, 160) * 1000 }] });
    }
    // Bayar kartu kredit
    if (ok(D(27)) && m > 0) db.transfers.push({ id: uid(), number: nextNo('transfer'), date: D(27), fromAcct: 'a1010', toAcct: 'a2100', amount: 4000000, memo: 'Pembayaran kartu kredit' });
    // Faktur
    const nInv = ri(10, 14);
    for (let k = 0; k < nInv; k++) {
      const date = D(ri(1, 28));
      if (!ok(date)) continue;
      const cust = pick(regulars);
      const pool = [kursi, meja, lampu, bantal, gorden, desain, pasang];
      const lines = [];
      const n = ri(1, 3);
      const used = new Set();
      for (let j = 0; j < n; j++) { const it = pick(pool); if (used.has(it)) continue; used.add(it); lines.push(lineFor(it)); }
      const inv = { id: uid(), number: nextNo('invoice'), date, dueDate: addDays(date, cust.terms), terms: cust.terms, customerId: cust.id, email: cust.email, billAddr: cust.address, taxRate: 11, discountPct: rnd() < 0.2 ? 5 : 0, memo: '', note: db.company.invoiceNote, lines, projectId: projFor(cust), locationId: /Bandung|Bali|Yogyakarta/.test(cust.address) ? locBdg.id : locJkt.id };
      db.invoices.push(inv);
      const age = daysAgo(date);
      if (age > 20 && rnd() < 0.82) {
        const pd = addDays(date, ri(5, Math.max(6, Math.min(age, cust.terms + 10))));
        if (ok(pd)) {
          const tot = salesTotals(inv).total;
          const partial = rnd() < 0.1;
          db.payments.push({ id: uid(), number: nextNo('payment'), date: pd, customerId: cust.id, depositAcct: rnd() < 0.7 ? 'a1010' : 'a1020', method: 'Transfer Bank', memo: '', applied: [{ docId: inv.id, amount: partial ? Math.round(tot / 2) : tot }] });
        }
      }
    }
    // Kuitansi penjualan (tunai)
    for (let k = 0; k < 2; k++) {
      const date = D(ri(2, 28));
      if (!ok(date)) continue;
      const it = pick([kursi, lampu, bantal]);
      db.salesReceipts.push({ id: uid(), number: nextNo('salesReceipt'), date, customerId: walkIn.id, depositAcct: 'a1000', method: pick(['Tunai', 'QRIS']), taxRate: 11, discountPct: 0, memo: 'Penjualan toko', locationId: k ? locBdg.id : locJkt.id, lines: [lineFor(it)] });
    }
    // Setor kas ke bank
    if (ok(D(28))) db.transfers.push({ id: uid(), number: nextNo('transfer'), date: D(28), fromAcct: 'a1000', toAcct: 'a1010', amount: 3000000, memo: 'Setor kas ke bank' });
  }
  seedExtras(db, T, ri, { sgCust, vKayu, vTekstil, vSewa, vNet, kursi, meja, lampu, bantal, desain, pasang, projHotel, locJkt, startMonth, lastKayuBill, nextNo });
  seedBiz(db, T, ri, nextNo);
  seedBanking(db, T, ri);
  return db;
}
/* Data contoh fitur operasional: gudang, paket, pesanan & surat jalan, karyawan & gaji, klaim, waktu kerja */
function seedBiz(db, T, ri, nextNo) {
  const prevDB = DB, prevLedger = _ledger;
  DB = db; _ledger = null;
  try {
    const sku = k => db.items.find(i => i.sku === k);
    const kursi = sku('KR-001'), meja = sku('MJ-002'), lampu = sku('LH-003'), bantal = sku('BS-004'), desain = sku('JD-100');
    Object.assign(db.company, { billApprovalLimit: 25000000, idtku: '0012345678901000000000', invoiceTemplate: { layout: 'classic', color: '#0e7a4f', signerName: 'Rina Wijaya', signerTitle: 'Direktur', footer: 'Terima kasih atas kepercayaan Anda.' } });
    db.company.npwp = db.company.npwp || '';
    for (const b of db.bills) if (billNeedsApproval(b)) b.approval = { status: 'approved', by: 'Data contoh', at: b.date + 'T09:00:00.000Z' };
    kursi.reorder = 10; meja.reorder = 4; lampu.reorder = 15; bantal.reorder = 30;
    db.warehouses = [{ id: 'main', name: 'Gudang Jakarta', address: 'Jl. Melati Raya No. 12, Jakarta', isDefault: true, active: true }, { id: uid(), name: 'Showroom Bandung', address: 'Jl. Dago 88, Bandung', isDefault: false, active: true }];
    const bdg = db.warehouses[1].id;
    db.stockTransfers.push({ id: uid(), number: nextNo('stockTransfer'), date: addDays(T, -20), fromWh: 'main', toWh: bdg, memo: 'Isi stok showroom', lines: [{ itemId: kursi.id, qty: 6 }, { itemId: bantal.id, qty: 20 }, { itemId: lampu.id, qty: 10 }] });
    db.stockAdjustments.push({ id: uid(), number: nextNo('stockAdjustment'), date: addDays(T, -9), warehouseId: 'main', acct: sysAcct('stock_adj').id, memo: 'Stok opname bulanan — 2 lampu pecah', lines: [{ itemId: lampu.id, system: qtyOnHand(lampu, 'main'), counted: qtyOnHand(lampu, 'main') - 2, diff: -2, cost: lampu.cost }] });
    db.items.push({ id: uid(), name: 'Paket Kursi Rotan + 2 Bantal', sku: 'PK-201', type: 'bundle', desc: 'Kursi rotan klasik dengan dua bantal tenun', price: 1150000, cost: 660000, incomeAcct: 'a4000', expenseAcct: 'a5000', components: [{ itemId: kursi.id, qty: 1 }, { itemId: bantal.id, qty: 2 }], qtyStart: 0, taxable: true, active: true });
    // Pesanan penjualan: satu dikirim sebagian, satu menunggu
    const hotel = db.customers[1], maju = db.customers[0];
    const so1 = { id: uid(), number: nextNo('salesOrder'), date: addDays(T, -8), shipDate: addDays(T, -2), customerId: hotel.id, email: hotel.email, billAddr: hotel.address, taxRate: 11, discountPct: 0, status: 'open', memo: 'Pengadaan lobi tahap 2', note: '', lines: [{ itemId: kursi.id, desc: kursi.desc, qty: 12, rate: kursi.price, taxable: true }, { itemId: lampu.id, desc: lampu.name, qty: 8, rate: lampu.price, taxable: true }, { itemId: desain.id, desc: 'Penataan ulang lobi', qty: 1, rate: 3500000, taxable: true }] };
    const so2 = { id: uid(), number: nextNo('salesOrder'), date: addDays(T, -1), shipDate: addDays(T, 6), customerId: maju.id, email: maju.email, billAddr: maju.address, taxRate: 11, discountPct: 0, status: 'open', memo: '', note: '', lines: [{ itemId: meja.id, desc: meja.desc, qty: 2, rate: meja.price, taxable: true }] };
    db.salesOrders.push(so1, so2);
    db.deliveries.push({ id: uid(), number: nextNo('delivery'), date: addDays(T, -3), customerId: hotel.id, soId: so1.id, warehouseId: 'main', shipAddr: hotel.address, courier: 'Ekspedisi Cepat Sampai', tracking: 'ECS-77812', memo: '', lines: [{ itemId: kursi.id, desc: kursi.desc, qty: 6, soLine: 0 }, { itemId: lampu.id, desc: lampu.name, qty: 8, soLine: 1 }] });
    // Karyawan & penggajian 2 bulan terakhir
    const E = (name, employeeNo, position, dept, ptkp, base, allowance, extra = {}) => ({ id: uid(), name, employeeNo, position, dept, ptkp, base, allowance, nik: '', npwp: '', email: '', bank: 'BCA', bankAcct: '', joinDate: addMonths(T, -30), bpjsKes: true, bpjsTk: true, jp: true, active: true, ...extra });
    db.employees = [
      E('Rina Wijaya', 'K-001', 'Direktur', 'Manajemen', 'K/2', 18000000, 2000000, { email: 'rina@contoh-dekorasi.id' }),
      E('Andi Pratama', 'K-002', 'Desainer Interior', 'Desain', 'TK/0', 8500000, 1000000),
      E('Siti Rahmawati', 'K-003', 'Staf Keuangan', 'Keuangan', 'K/1', 6500000, 750000),
      E('Joko Susilo', 'K-004', 'Kepala Gudang', 'Operasional', 'K/3', 5500000, 500000),
    ];
    // Penghasilan Januari s.d. sebelum penggajian pertama di BukuKas (saldo awal PPh 21)
    const first = addMonths(T, -2).slice(0, 7), yr = first.slice(0, 4);
    db.employees.forEach((e, i) => { e.nik = e.nik || '317101010180000' + (i + 1); });
    for (const e of db.employees) {
      Object.assign(e, { priorYear: yr, priorBruto: 0, priorPph21: 0, priorIuran: 0 });
      for (let mth = 1; mth < +first.slice(5); mth++) {
        const L = computePayLine(e, { base: e.base, allowance: e.allowance }, `${yr}-${String(mth).padStart(2, '0')}`);
        e.priorBruto += L.bruto; e.priorPph21 += L.pph21; e.priorIuran += L.jhtE + L.jpE;
      }
      for (const k of ['priorBruto', 'priorPph21', 'priorIuran']) e[k] = round2(e[k]);
    }
    for (let k = 2; k >= 1; k--) {
      const per = addMonths(T, -k).slice(0, 7), date = per + '-25';
      const run = { id: uid(), number: nextNo('payrun'), period: per, date, payAcct: 'a1010', salaryAcct: salaryAcctId(), memo: '', lines: [] };
      for (const e of db.employees) run.lines.push(computePayLine(e, { base: e.base, allowance: e.allowance, overtime: e.employeeNo === 'K-004' ? 450000 : 0 }, per, payYTD(e.id, per)));
      db.payruns.push(run);
    }
    // Klaim biaya
    const C = (emp, days, status, memo, lines, extra = {}) => ({ id: uid(), number: nextNo('expenseClaim'), date: addDays(T, -days), employeeId: emp.id, status, memo, lines, attachments: [], submittedBy: emp.name, ...extra });
    const [rina, andi, siti] = db.employees;
    db.expenseClaims.push(
      C(andi, 18, 'paid', 'Survei lokasi Hotel Nusantara', [{ acct: 'a6900', desc: 'Tiket pesawat Jakarta–Denpasar PP', amount: 2850000 }, { acct: 'a6900', desc: 'Taksi & makan', amount: 425000 }], { approvedBy: 'Rina Wijaya', approvedAt: addDays(T, -16) + 'T10:00:00.000Z', payDate: addDays(T, -15), payAcct: 'a1010' }),
      C(siti, 6, 'approved', 'Materai & fotokopi dokumen pajak', [{ acct: 'a6900', desc: 'Materai 10.000 × 20', amount: 200000 }, { acct: 'a6900', desc: 'Fotokopi', amount: 85000 }], { approvedBy: 'Rina Wijaya', approvedAt: addDays(T, -5) + 'T10:00:00.000Z' }),
      C(andi, 2, 'submitted', 'Sampel kain gorden', [{ acct: 'a6900', desc: 'Sampel kain 12 motif', amount: 640000 }]),
    );
    // Waktu kerja yang dapat ditagihkan
    const kafe = db.customers[2];
    db.timeEntries.push(
      { id: uid(), date: addDays(T, -6), employeeId: andi.id, customerId: kafe.id, projectId: '', hours: 3, rate: 450000, desc: 'Revisi denah area bar', billable: true },
      { id: uid(), date: addDays(T, -4), employeeId: andi.id, customerId: kafe.id, projectId: '', hours: 2.5, rate: 450000, desc: 'Pemilihan material & moodboard', billable: true },
      { id: uid(), date: addDays(T, -3), employeeId: rina.id, customerId: kafe.id, projectId: '', hours: 1, rate: 600000, desc: 'Rapat koordinasi dengan pemilik', billable: false },
    );
  } finally { DB = prevDB; _ledger = prevLedger; }
}
/* Data contoh untuk fitur lanjutan: valas, penawaran, nota kredit, PO, kredit pemasok, aset, anggaran, berulang, NSFP */
function seedExtras(db, T, ri, x) {
  const prevDB = DB, prevLedger = _ledger;
  DB = db; _ledger = null;
  try {
    const nextNo = x.nextNo;
    // Penjualan ekspor dalam USD: satu lunas (dengan selisih kurs), satu terbuka
    const d1 = addDays(T, -75), d2 = addDays(T, -12);
    const usdLine = (it, qty, rate) => ({ itemId: it.id, desc: it.desc || it.name, qty, rate, taxable: false });
    const inv1 = { id: uid(), number: nextNo('invoice'), date: d1, dueDate: addDays(d1, 30), terms: 30, customerId: x.sgCust.id, email: x.sgCust.email, billAddr: x.sgCust.address, taxRate: 0, discountPct: 0, memo: 'Ekspor', note: 'Thank you for your business.', currency: 'USD', fxRate: 16100, locationId: x.locJkt.id, lines: [usdLine(x.kursi, 60, 55), usdLine(x.lampu, 40, 30)] };
    const inv2 = { id: uid(), number: nextNo('invoice'), date: d2, dueDate: addDays(d2, 30), terms: 30, customerId: x.sgCust.id, email: x.sgCust.email, billAddr: x.sgCust.address, taxRate: 0, discountPct: 0, memo: 'Ekspor', note: 'Thank you for your business.', currency: 'USD', fxRate: 16250, locationId: x.locJkt.id, lines: [usdLine(x.meja, 8, 230), usdLine(x.bantal, 50, 12)] };
    db.invoices.push(inv1, inv2);
    const tot1 = salesTotals(inv1).total;
    db.payments.push({ id: uid(), number: nextNo('payment'), date: addDays(d1, 28), customerId: x.sgCust.id, depositAcct: 'a1010', method: 'Transfer Bank', memo: 'Telegraphic transfer', currency: 'USD', fxRate: 16350, amount: tot1, applied: [{ docId: inv1.id, amount: tot1 }] });

    // Penawaran
    const cust = db.customers;
    const est = (c, daysAgo, status, lines, extra = {}) => { const date = addDays(T, -daysAgo); const e = { id: uid(), number: nextNo('estimate'), date, expiryDate: addDays(date, 14), customerId: c.id, email: c.email, billAddr: c.address, taxRate: 11, discountPct: 0, memo: '', note: 'Penawaran ini berlaku sampai tanggal yang tercantum.', status, lines, ...extra }; db.estimates.push(e); return e; };
    const L = (it, qty) => ({ itemId: it.id, desc: it.desc || it.name, qty, rate: it.price, taxable: true });
    const invForEst = db.invoices.filter(i => i.customerId === cust[1].id).sort((a, b) => b.date.localeCompare(a.date))[0];
    if (invForEst) { const e = est(cust[1], daysBetween(addDays(invForEst.date, -7), T), 'invoiced', invForEst.lines.map(l => ({ ...l })), { invoiceId: invForEst.id, projectId: x.projHotel.id }); invForEst.estimateId = e.id; }
    est(cust[6], 5, 'accepted', [L(x.desain, 1), L(x.pasang, 2), L(x.lampu, 6)]);
    est(cust[2], 3, 'pending', [L(x.kursi, 12), L(x.meja, 2)]);
    est(cust[3], 40, 'rejected', [L(x.meja, 4)]);
    est(cust[5], 30, 'pending', [L(x.bantal, 30), L(x.lampu, 10)]);

    // Nota kredit: retur 2 kursi, diterapkan ke faktur terbuka pelanggan yang sama
    const openInv = db.invoices.filter(i => curOf(i) === HOME_CUR && invoiceBalance(i) > 2500000 && i.lines.some(l => l.itemId === x.kursi.id)).sort((a, b) => b.date.localeCompare(a.date))[0];
    if (openInv) {
      const c = getCustomer(openInv.customerId);
      const cm = { id: uid(), number: nextNo('creditMemo'), date: addDays(T, -3), customerId: c.id, email: c.email, billAddr: c.address, taxRate: 11, discountPct: 0, memo: 'Retur barang cacat', note: 'Retur 2 kursi rotan (anyaman rusak).', lines: [{ itemId: x.kursi.id, desc: 'Retur ' + x.kursi.name, qty: 2, rate: x.kursi.price, taxable: true }], applied: [] };
      cm.applied.push({ docId: openInv.id, amount: salesTotals(cm).total });
      db.creditMemos.push(cm);
    }
    // Uang muka pelanggan (pembayaran belum diterapkan)
    db.payments.push({ id: uid(), number: nextNo('payment'), date: addDays(T, -4), customerId: cust[6].id, depositAcct: 'a1020', method: 'Transfer Bank', memo: 'Uang muka 30% proyek interior', amount: 5000000, applied: [] });

    // Pesanan pembelian: satu sudah ditagih (tagihan kayu terakhir), satu terbuka
    if (x.lastKayuBill) {
      const b = x.lastKayuBill;
      const po = { id: uid(), number: nextNo('purchaseOrder'), date: addDays(b.date, -5), dueDate: b.date, vendorId: x.vKayu.id, memo: 'Restok furnitur', shipTo: 'Jl. Melati Raya No. 12, Jakarta Selatan', taxRate: 0, status: 'closed', billId: b.id, lines: b.lines.map(l => ({ ...l })) };
      b.poId = po.id; db.purchaseOrders.push(po);
    }
    db.purchaseOrders.push({ id: uid(), number: nextNo('purchaseOrder'), date: addDays(T, -2), dueDate: addDays(T, 5), vendorId: x.vKayu.id, memo: 'Mohon kirim sebelum tanggal yang diminta.', shipTo: 'Jl. Melati Raya No. 12, Jakarta Selatan', taxRate: 0, status: 'open', lines: [{ itemId: x.meja.id, desc: x.meja.name, qty: 6, rate: x.meja.cost }, { itemId: x.kursi.id, desc: x.kursi.name, qty: 24, rate: x.kursi.cost }] });
    // Kredit pemasok: barang cacat dikembalikan ke pemasok tekstil (belum diterapkan)
    db.vendorCredits.push({ id: uid(), number: nextNo('vendorCredit'), date: addDays(T, -6), vendorId: x.vTekstil.id, memo: 'Retur bantal cacat jahitan', taxRate: 11, lines: [{ itemId: x.bantal.id, desc: 'Retur ' + x.bantal.name, qty: 6, rate: x.bantal.cost, taxable: true }], applied: [] });

    // NSFP untuk faktur ber-PPN, kecuali 3 faktur terbaru
    const taxed = db.invoices.filter(i => num(i.taxRate) > 0).sort((a, b) => a.date.localeCompare(b.date));
    taxed.slice(0, Math.max(0, taxed.length - 3)).forEach((inv, i) => { inv.fpNumber = db.company.nsfpPrefix + String(db.company.nsfpStart + i).padStart(8, '0'); });

    // Aset tetap & penyusutan otomatis
    const acq = x.startMonth;
    db.assets.push(
      { id: uid(), name: 'Peralatan kantor & komputer', code: 'AT-001', acquisitionDate: acq, cost: 45000000, salvage: 0, lifeMonths: 60, method: 'sl', assetAcct: 'a1500', accumAcct: 'a1590', expenseAcct: 'a6700', openingAccum: 0, startMonth: '', active: true },
      { id: uid(), name: 'Mobil boks pengiriman', code: 'AT-002', acquisitionDate: acq, cost: 150000000, salvage: 0, lifeMonths: 60, method: 'sl', assetAcct: 'a1510', accumAcct: 'a1590', expenseAcct: 'a6700', openingAccum: 0, startMonth: '', active: true },
    );
    const alloc = type => nextNo(type);
    for (const op of depreciationOps(ym(addMonths(T, -1)), alloc)) db.journals.push(op.data);

    // Transaksi berulang
    const nm = recurAdvance(addMonths(T, 0).slice(0, 8) + '01', 'monthly', 1, 1);
    db.recurring.push(
      { id: uid(), name: 'Sewa ruko bulanan', type: 'expense', freq: 'monthly', every: 1, startDate: x.startMonth, nextDate: nm, anchorDay: 1, endType: 'never', mode: 'auto', remindDays: 0, active: true, count: 6, template: { payeeType: 'vendor', payeeId: x.vSewa.id, payAcct: 'a1010', method: 'Transfer Bank', memo: 'Sewa ruko', locationId: x.locJkt.id, pphType: 'pph42', pphRate: 10, lines: [{ acct: 'a6100', desc: 'Sewa ruko bulanan', qty: 1, rate: 12000000 }] } },
      { id: uid(), name: 'Internet kantor', type: 'expense', freq: 'monthly', every: 1, startDate: x.startMonth, nextDate: T.slice(8) < '07' ? T.slice(0, 8) + '07' : recurAdvance(T.slice(0, 8) + '07', 'monthly', 1, 7), anchorDay: 7, endType: 'never', mode: 'auto', remindDays: 0, active: true, count: 6, template: { payeeType: 'vendor', payeeId: x.vNet.id, payAcct: 'a2100', method: 'Kartu Kredit', memo: 'Internet kantor', lines: [{ acct: 'a6300', desc: 'Internet 100 Mbps', qty: 1, rate: 850000 }] } },
      { id: uid(), name: 'Retainer desain Kafe Senja', type: 'invoice', freq: 'monthly', every: 1, startDate: addDays(T, 2), nextDate: addDays(T, 2), anchorDay: +addDays(T, 2).slice(8), endType: 'count', endCount: 6, mode: 'reminder', remindDays: 3, active: true, count: 0, template: { customerId: cust[2].id, email: cust[2].email, billAddr: cust[2].address, terms: 14, taxRate: 11, discountPct: 0, memo: '', note: db.company.invoiceNote, lines: [{ itemId: x.desain.id, desc: 'Retainer konsultasi desain bulanan', qty: 1, rate: 2500000, taxable: true }] } },
    );
    // Anggaran tahun buku berjalan: realisasi 12 bulan sebelumnya (disesuaikan) + 10%
    const fy = fiscalYearStart(T);
    const b = { id: uid(), name: 'Anggaran ' + fy.slice(0, 4), fyStart: fy, amounts: {} };
    const avg = {};
    const months = Array.from({ length: 6 }, (_, i) => addMonths(T, -6 + i));
    for (const ms of months) { const bal = balancesMap(ms, monthEnd(ms)); for (const a of budgetAccounts()) avg[a.id] = (avg[a.id] || 0) + bal[a.id] / months.length; }
    for (const a of budgetAccounts()) { const v = Math.round((avg[a.id] || 0) * 1.1 / 100000) * 100000; if (v > 0) b.amounts[a.id] = Array(12).fill(v); }
    db.budgets.push(b);
  } finally { DB = prevDB; _ledger = prevLedger; }
}
/* Rekonsiliasi selesai s/d akhir 2 bulan lalu + mutasi BCA 3 minggu terakhir untuk ditinjau */
function seedBanking(db, T, ri) {
  const prevDB = DB, prevLedger = _ledger;
  DB = db; _ledger = null;
  try {
    const acct = 'a1010';
    const stmt = monthEnd(addMonths(T, -2));
    const txs = bankTxns(acct);
    const upto = txs.filter(t => t.date <= stmt);
    const left = upto.filter(t => t.type === 'expense').slice(-1)[0]; // satu transaksi belum muncul di rekening koran
    const cleared = upto.filter(t => t !== left).map(t => ({ k: t.key, amt: t.amt }));
    db.reconciliations.push({ id: uid(), acct, status: 'done', statementDate: stmt, beginningBalance: 0, endingBalance: round2(cleared.reduce((s, c) => s + c.amt, 0)), cleared, completedAt: stmt + 'T16:00:00.000Z', completedBy: 'Data contoh', adjustment: 0 });
    const recent = txs.filter(t => t.date > addDays(T, -21));
    const importId = uid(), at = new Date().toISOString();
    const mk = (date, desc, amount, extra = {}) => { const l = { id: uid(), acct, date, desc, ref: '', amount, status: 'review', importId, importedAt: at, file: 'mutasi-bca-contoh.csv', ...extra }; l.fp = bankFingerprint(acct, l); db.bankLines.push(l); return l; };
    recent.forEach((t, i) => {
      const who = (t.name || t.memo || '').toUpperCase();
      const desc = t.amt > 0 ? `TRSF E-BANKING CR ${t.date.slice(8)}${t.date.slice(5, 7)}/FTSCY/WS9${ri(1000, 9999)} ${who}` : `TRSF E-BANKING DB ${t.date.slice(8)}${t.date.slice(5, 7)}/FTFVA/WS9${ri(1000, 9999)} ${who}`;
      // sebagian sudah dicocokkan sebelumnya, sisanya menunggu ditinjau
      mk(t.date, desc.trim(), t.amt, i % 3 === 0 ? { status: 'matched', txnKey: t.key, decidedBy: 'Data contoh', decidedAt: at } : {});
    });
    mk(addDays(T, -6), 'BIAYA TRANSFER ANTAR BANK', -6500);
    mk(addDays(T, -4), 'DEBIT QRIS TOKO BANGUNAN SINAR JAYA', -385000);
    mk(addDays(T, -2), 'BIAYA TRANSFER ANTAR BANK', -6500);
    mk(addDays(T, -1), 'SETORAN TUNAI ATM CDM', 2500000);
    // pelunasan faktur terbuka lewat transfer (agar muncul saran "Terima pembayaran")
    const open = db.invoices.filter(i => !db.payments.some(p => p.applied.some(a => a.docId === i.id))).sort((a, b) => a.date.localeCompare(b.date))[0];
    if (open) mk(addDays(T, -1), `TRSF E-BANKING CR ${partyName('customer', open.customerId).toUpperCase()} ${open.number}`, salesTotals(open).total);
    db.bankRules.push({ id: uid(), contains: 'BIAYA TRANSFER', direction: 'out', acct: '', category: 'a6800', payee: '', active: true });
  } finally { DB = prevDB; _ledger = prevLedger; }
}

