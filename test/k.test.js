'use strict';
/* Uji dokumen dwibahasa, kamus antarmuka, struk → draf pengeluaran, Markdown asisten */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeContext } = require('../server/reportvm');

const ctx = makeContext();
const run = code => JSON.parse(JSON.stringify(vm.runInContext(code, ctx)) ?? 'null');
run(`DB = normalizeDB(buildDemoData()); ensureSysAccounts(DB); _ledger = null; 0`);

test('dokumen: bahasa Indonesia, English, dan dwibahasa', () => {
  const html = lang => run(`(() => { DB.company.invoiceTemplate = Object.assign({}, DB.company.invoiceTemplate, { lang: ${JSON.stringify(lang)} }); return printDocHTML('invoice', DB.invoices[0]); })()`);
  const id = html('id'), en = html('en'), both = html('both');
  assert.match(id, /<h1>FAKTUR<\/h1>/); assert.match(id, /DITAGIHKAN KEPADA/); assert.doesNotMatch(id, /INVOICE/);
  assert.match(en, /<h1>INVOICE<\/h1>/); assert.match(en, /BILL TO/); assert.match(en, /Balance due/); assert.doesNotMatch(en, /Saldo terutang/);
  assert.match(both, /<h1>FAKTUR \/ INVOICE<\/h1>/); assert.match(both, /Jatuh tempo \/ <i>Due date<\/i>/);
  assert.equal(run(`docDate('2026-03-05', 'en')`), 'March 5, 2026');
  assert.equal(run(`docDate('2026-03-05', 'id')`), '5 Maret 2026');
  run(`DB.company.invoiceTemplate.lang = 'id'; 0`);
});

test('kamus antarmuka: kata tetap, pola, dan bahasa Indonesia tidak berubah', () => {
  assert.equal(run(`tr('Pelanggan')`), 'Pelanggan');
  run(`UI_LANG = 'en'; 0`);
  assert.equal(run(`tr('Pelanggan')`), 'Customer');
  assert.equal(run(`tr('Faktur INV-1004')`), 'Invoice INV-1004');
  assert.equal(run(`tr('Belum dibayar Rp 5.000')`), 'Unpaid Rp 5.000');
  assert.equal(run(`tr('Transaksi baru ▾')`), 'New transaction ▾');
  assert.equal(run(`tr('CV Rumah Dekorasi Nusantara')`), 'CV Rumah Dekorasi Nusantara');
  run(`UI_LANG = 'id'; 0`);
});

test('struk → draf pengeluaran: akun, pemasok, PPN, metode', () => {
  const r = run(`(() => {
    const v = DB.vendors[0], a = DB.accounts.find(x => x.type === 'expense');
    return { v: v.id, a: a.id, out: receiptToExpense({ vendor: v.name.toUpperCase(), date: '2026-11-30', number: 'N-1', currency: 'IDR', paymentMethod: 'Cash', taxIncluded: false, tax: 11000, total: 111000,
      lines: [{ desc: 'Kertas', qty: 2, amount: 60000, account: a.name }, { desc: 'Tinta', qty: 1, amount: 40000, account: 'Akun Tidak Ada' }, { desc: 'Nol', qty: 1, amount: 0, account: '' }], notes: 'buram' }, { id: 'f1', name: 's.jpg' }) };
  })()`);
  const d = r.out.doc;
  assert.equal(d.payeeId, r.v); assert.equal(d.payeeType, 'vendor'); assert.equal(r.out.vendorFound, true);
  assert.equal(d.date, '2026-11-30'); assert.equal(d.method, 'Tunai');
  assert.equal(d.lines.length, 2);
  assert.deepEqual([d.lines[0].acct, d.lines[0].qty, d.lines[0].rate], [r.a, 2, 30000]);
  assert.ok(d.lines[1].acct, 'baris tanpa akun cocok memakai akun cadangan');
  assert.equal(d.taxRate, 11); assert.ok(d.lines.every(l => l.taxable));
  assert.equal(r.out.diff, 0);
  assert.deepEqual(d.attachments, [{ id: 'f1', name: 's.jpg' }]);
  assert.match(d.memo, /N-1/); assert.match(d.memo, /buram/);
  const r2 = run(`receiptToExpense({ vendor: 'Warung Baru', date: 'kemarin', total: 25000, tax: 0, taxIncluded: true, lines: [], paymentMethod: '', notes: '' })`);
  assert.equal(r2.vendorFound, false); assert.equal(r2.doc.lines.length, 1); assert.equal(r2.doc.lines[0].rate, 25000); assert.match(r2.doc.memo, /Warung Baru/);
});

test('Markdown asisten di-escape dan tabel dirender', () => {
  const h = run(`aiMd('**Laba** <script>x</script>\\n\\n| Bulan | Laba |\\n|---|---|\\n| Nov | Rp 1.000 |\\n\\n- satu\\n- dua')`);
  assert.match(h, /<b>Laba<\/b>/); assert.doesNotMatch(h, /<script>/); assert.match(h, /&lt;script&gt;/);
  assert.match(h, /<th>Bulan<\/th>/); assert.match(h, /<td class="num">Rp 1\.000<\/td>/); assert.match(h, /<ul><li>satu<\/li><li>dua<\/li><\/ul>/);
});
