'use strict';
/* =========================================================
   Asisten AI (Claude API) — dijalankan di server, kunci API
   hanya dibaca dari variabel lingkungan ANTHROPIC_API_KEY.
   1) Baca struk/nota (gambar atau PDF) → data pengeluaran
   2) Tanya-jawab keuangan dengan alat baca-saja atas buku besar
   ========================================================= */
const MODEL = process.env.AI_MODEL || 'claude-opus-5-5';
const MAX_STEPS = 8;
const MAX_TOOL_CHARS = 60000;

let client = null;
/* Untuk pengujian: suntikkan klien tiruan dengan bentuk { beta: { messages: { create } } } */
function setClient(c) { client = c; }
function enabled() { return !!client || !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN); }
function getClient() {
  if (client) return client;
  if (!enabled()) throw aiErr(503, 'Asisten AI belum diaktifkan. Admin server perlu mengatur ANTHROPIC_API_KEY.');
  let mod;
  try { mod = require('@anthropic-ai/sdk'); } catch (_) { throw aiErr(503, 'Paket @anthropic-ai/sdk belum terpasang di server. Jalankan "npm install".'); }
  const Anthropic = mod.default || mod.Anthropic || mod;
  client = new Anthropic();
  return client;
}
function aiErr(status, msg) { const e = new Error(msg); e.status = status; return e; }

/* Satu permintaan ke Messages API. Bila model menolak (refusal), server mencoba model cadangan otomatis. */
async function create(params) {
  const c = getClient();
  let r;
  try {
    r = await c.beta.messages.create({ model: MODEL, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default', ...params });
  } catch (e) {
    const st = e && e.status;
    if (st === 401 || st === 403) throw aiErr(503, 'Kunci API Claude ditolak. Periksa ANTHROPIC_API_KEY di server.');
    if (st === 429) throw aiErr(429, 'Batas penggunaan AI tercapai. Coba lagi sebentar lagi.');
    if (st === 400) throw aiErr(400, 'Permintaan AI tidak valid: ' + String(e.message || '').slice(0, 200));
    throw aiErr(502, 'Layanan AI tidak dapat dihubungi' + (st ? ' (' + st + ')' : ''));
  }
  if (r.stop_reason === 'refusal') throw aiErr(422, 'Model AI menolak memproses permintaan ini.');
  return r;
}
const textOf = r => (r.content || []).filter(b => b.type === 'text').map(b => b.text).join('');

/* ---------- 1) Baca struk ---------- */
const RECEIPT_SCHEMA = {
  type: 'object',
  properties: {
    vendor: { type: 'string', description: 'Nama toko/penjual, kosong bila tidak terbaca' },
    date: { type: 'string', description: 'Tanggal transaksi YYYY-MM-DD, kosong bila tidak terbaca' },
    number: { type: 'string', description: 'Nomor nota/struk' },
    currency: { type: 'string', description: 'Kode mata uang ISO, mis. IDR' },
    paymentMethod: { type: 'string', description: 'Tunai, Kartu Debit, Kartu Kredit, QRIS, E-Wallet, Transfer Bank, atau kosong' },
    taxIncluded: { type: 'boolean', description: 'true bila harga baris sudah termasuk PPN' },
    tax: { type: 'number', description: 'Total PPN yang tertera, 0 bila tidak ada' },
    total: { type: 'number', description: 'Total akhir yang dibayar' },
    lines: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          desc: { type: 'string' },
          qty: { type: 'number' },
          amount: { type: 'number', description: 'Jumlah baris (qty × harga satuan, setelah diskon baris)' },
          account: { type: 'string', description: 'Nama akun beban yang paling sesuai dari daftar, persis sama, atau kosong' },
        },
        required: ['desc', 'qty', 'amount', 'account'],
        additionalProperties: false,
      },
    },
    notes: { type: 'string', description: 'Catatan singkat bila ada bagian yang meragukan' },
  },
  required: ['vendor', 'date', 'number', 'currency', 'paymentMethod', 'taxIncluded', 'tax', 'total', 'lines', 'notes'],
  additionalProperties: false,
};
const IMG_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
async function readReceipt({ bytes, mime, accounts, today }) {
  const data = Buffer.from(bytes).toString('base64');
  let block;
  if (IMG_TYPES.includes(mime)) block = { type: 'image', source: { type: 'base64', media_type: mime, data } };
  else if (mime === 'application/pdf') block = { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } };
  else throw aiErr(400, 'Format file harus JPG, PNG, WEBP, GIF, atau PDF');
  const r = await create({
    max_tokens: 16000,
    output_config: { effort: 'low', format: { type: 'json_schema', schema: RECEIPT_SCHEMA } },
    system: 'Anda membaca struk, nota, dan faktur pembelian untuk aplikasi akuntansi Indonesia. Salin angka persis seperti tertera (tanpa pemisah ribuan). Jangan menebak: biarkan kosong bila tidak terbaca dan jelaskan di notes. Gabungkan baris diskon atau biaya layanan sebagai baris tersendiri.',
    messages: [{ role: 'user', content: [block, { type: 'text', text: `Hari ini ${today}. Ekstrak struk ini. Pilih akun untuk setiap baris dari daftar akun beban berikut (gunakan nama persis):\n${accounts.map(a => '- ' + a.name).join('\n')}` }] }],
  });
  let out;
  try { out = JSON.parse(textOf(r)); } catch (_) { throw aiErr(502, 'Jawaban AI tidak dapat dibaca'); }
  if (r.stop_reason === 'max_tokens') out.notes = (out.notes ? out.notes + ' ' : '') + '(jawaban terpotong)';
  return out;
}

/* ---------- 2) Tanya-jawab keuangan ---------- */
const TOOLS = [
  { name: 'company', description: 'Info perusahaan: nama, tanggal hari ini, awal tahun buku, jumlah data.', input_schema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'list_reports', description: 'Daftar kunci laporan yang tersedia dan kode periode yang valid.', input_schema: { type: 'object', properties: {}, additionalProperties: false } },
  {
    name: 'run_report', description: 'Jalankan laporan (mis. pl = laba rugi, bs = neraca, cf = arus kas, ar_aging) dan terima hasilnya sebagai CSV.',
    input_schema: { type: 'object', properties: { key: { type: 'string', description: 'Kunci laporan dari list_reports' }, period: { type: 'string', description: 'Kode periode, mis. this_month, last_month, this_year, last_year, custom' }, from: { type: 'string', description: 'YYYY-MM-DD bila period=custom' }, to: { type: 'string', description: 'YYYY-MM-DD bila period=custom' } }, required: ['key'], additionalProperties: false },
  },
  { name: 'account_balances', description: 'Saldo setiap akun per tanggal (default hari ini), dalam tanda normal akun.', input_schema: { type: 'object', properties: { asOf: { type: 'string' }, includeZero: { type: 'boolean' } }, additionalProperties: false } },
  {
    name: 'search_transactions', description: 'Cari transaksi berdasarkan teks (nomor, nama pihak, memo), jenis, dan rentang tanggal. Mengembalikan jumlah, total, dan baris teratas (terbaru dulu).',
    input_schema: { type: 'object', properties: { text: { type: 'string' }, type: { type: 'string', description: 'invoice, bill, expense, payment, billPayment, salesReceipt, creditMemo, estimate, purchaseOrder, salesOrder, journal, deposit, transfer, …' }, from: { type: 'string' }, to: { type: 'string' }, openOnly: { type: 'boolean', description: 'Hanya dokumen yang masih bersaldo' }, limit: { type: 'integer' } }, additionalProperties: false },
  },
  { name: 'contact_balances', description: 'Saldo piutang per pelanggan atau utang per pemasok, terbesar dulu.', input_schema: { type: 'object', properties: { kind: { type: 'string', enum: ['customer', 'vendor'] }, includeZero: { type: 'boolean' }, limit: { type: 'integer' } }, required: ['kind'], additionalProperties: false } },
  { name: 'items', description: 'Produk/jasa: harga, HPP, stok tersedia, titik pesan ulang.', input_schema: { type: 'object', properties: { text: { type: 'string' }, limit: { type: 'integer' } }, additionalProperties: false } },
];
const SYSTEM = `Anda adalah asisten keuangan di aplikasi akuntansi BukuKas untuk usaha di Indonesia.
Jawab pertanyaan pengguna tentang pembukuan perusahaannya dengan memakai alat yang tersedia; alat hanya membaca data, Anda tidak dapat mengubah apa pun.
Ambil angka dari alat, jangan mengarang. Bila data tidak cukup, katakan apa yang kurang. Tulis jumlah uang dalam format Rupiah (Rp 1.234.567).
Jawab dalam bahasa yang dipakai pengguna, ringkas dan langsung ke inti; gunakan tabel Markdown kecil bila membandingkan beberapa angka.
Bila pengguna meminta tindakan (membuat faktur, mengubah data), jelaskan langkahnya di aplikasi karena Anda tidak dapat melakukannya.`;

/* run(name, input) dijalankan pemanggil (server) atas data perusahaan dengan hak akses pengguna */
async function ask({ question, history = [], run, companyName, today }) {
  const q = String(question || '').trim().slice(0, 4000);
  if (!q) throw aiErr(400, 'Pertanyaan kosong');
  const messages = [];
  for (const h of (Array.isArray(history) ? history : []).slice(-12)) {
    const text = String(h && h.text || '').slice(0, 8000);
    if (!text) continue;
    const role = h.role === 'assistant' ? 'assistant' : 'user';
    if (!messages.length && role !== 'user') continue;
    messages.push({ role, content: text });
  }
  messages.push({ role: 'user', content: q });
  const used = [];
  for (let step = 0; step < MAX_STEPS; step++) {
    const r = await create({
      max_tokens: 16000,
      output_config: { effort: 'medium' },
      system: [{ type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } }, { type: 'text', text: `Perusahaan: ${companyName}. Hari ini: ${today}.` }],
      tools: TOOLS,
      messages,
    });
    messages.push({ role: 'assistant', content: r.content });
    if (r.stop_reason === 'pause_turn') continue;
    const calls = (r.content || []).filter(b => b.type === 'tool_use');
    if (r.stop_reason !== 'tool_use' || !calls.length) {
      const answer = textOf(r).trim();
      return { answer: answer + (r.stop_reason === 'max_tokens' ? '\n\n_(jawaban terpotong)_' : ''), tools: used };
    }
    const results = [];
    for (const c of calls) {
      used.push(c.name);
      let content, isErr = false;
      try {
        let v = JSON.stringify(await run(c.name, c.input || {}));
        if (v.length > MAX_TOOL_CHARS) v = v.slice(0, MAX_TOOL_CHARS) + `\n[dipotong: hasil ${v.length} karakter; persempit filter atau periode]`;
        content = v;
      } catch (e) { content = String(e.message || e); isErr = true; }
      results.push({ type: 'tool_result', tool_use_id: c.id, content, ...(isErr ? { is_error: true } : {}) });
    }
    messages.push({ role: 'user', content: results });
  }
  return { answer: 'Maaf, pertanyaan ini butuh terlalu banyak langkah. Coba persempit pertanyaannya.', tools: used };
}

/* ---------- 3) Saran kategori mutasi bank ---------- */
const CATEGORIZE_SCHEMA = {
  type: 'object',
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'id mutasi persis seperti diberikan' },
          account: { type: 'string', description: 'Nama akun persis dari daftar akun, atau kosong bila tidak cukup yakin' },
          payee: { type: 'string', description: 'Nama pemasok/pelanggan persis dari daftar, atau kosong' },
          confidence: { type: 'number', description: 'Keyakinan 0 sampai 1' },
          reason: { type: 'string', description: 'Alasan singkat, maksimal 15 kata, bahasa Indonesia' },
        },
        required: ['id', 'account', 'payee', 'confidence', 'reason'],
        additionalProperties: false,
      },
    },
  },
  required: ['results'],
  additionalProperties: false,
};
async function categorizeBank({ lines, accounts, payees, examples, companyName }) {
  const fmt = n => (n < 0 ? 'keluar ' : 'masuk ') + Math.abs(Math.round(n)).toLocaleString('id-ID');
  const prompt = [
    `Perusahaan: ${companyName}.`,
    'Daftar akun (nama | tipe):', ...accounts.map(a => `- ${a.name} | ${a.typeLabel}`),
    '', 'Daftar pemasok & pelanggan:', ...(payees.length ? payees.map(p => `- ${p.name} (${p.kind === 'vendor' ? 'pemasok' : 'pelanggan'})`) : ['(kosong)']),
    '', 'Contoh mutasi yang sudah dikategorikan pengguna (keterangan → akun / pihak):', ...(examples.length ? examples.map(e => `- "${e.desc}" ${fmt(e.amount)} → ${e.account}${e.payee ? ' / ' + e.payee : ''}`) : ['(belum ada)']),
    '', 'Kategorikan mutasi berikut:', ...lines.map(l => `- id=${l.id} | ${l.date} | ${fmt(l.amount)} | "${l.desc}"`),
  ].join('\n');
  const r = await create({
    max_tokens: 16000,
    output_config: { effort: 'low', format: { type: 'json_schema', schema: CATEGORIZE_SCHEMA } },
    system: 'Anda membantu mengkategorikan mutasi rekening bank usaha di Indonesia untuk pembukuan. Uang keluar biasanya beban, aset, pembayaran utang, atau transfer ke rekening lain; uang masuk biasanya pendapatan, pelunasan piutang, modal, pinjaman, atau transfer masuk. Pakai pola dari contoh pengguna bila mirip. Pilih akun hanya dari daftar, tulis namanya persis. Bila ragu, kosongkan akun dan beri keyakinan rendah. Satu hasil untuk setiap id.',
    messages: [{ role: 'user', content: prompt }],
  });
  let out;
  try { out = JSON.parse(textOf(r)); } catch (_) { throw aiErr(502, 'Jawaban AI tidak dapat dibaca'); }
  return Array.isArray(out.results) ? out.results : [];
}

/* ---------- 4) Paragraf analisis untuk ringkasan bulanan ---------- */
async function narrateSummary({ summary, companyName }) {
  const r = await create({
    max_tokens: 2000,
    output_config: { effort: 'low' },
    system: 'Anda analis keuangan yang menulis untuk pemilik usaha kecil-menengah di Indonesia. Tulis 3–5 kalimat dalam bahasa Indonesia yang lugas: apa yang terjadi bulan ini, penyebab utama yang terlihat dari angka, dan satu-dua hal yang perlu diperhatikan bulan depan. Gunakan hanya angka dari data; format Rupiah seperti Rp 1.234.567. Tanpa judul, tanpa daftar berpoin, tanpa Markdown.',
    messages: [{ role: 'user', content: `Data ringkasan bulanan ${companyName} (JSON):\n${JSON.stringify(summary)}` }],
  });
  return textOf(r).trim().slice(0, 1500);
}

module.exports = { enabled, setClient, readReceipt, ask, categorizeBank, narrateSummary, TOOLS, MODEL };
