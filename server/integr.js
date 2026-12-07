'use strict';
/* =========================================================
   Batch AC (server): integrasi eksternal
   - Ongkir & lacak resi lewat agregator (Biteship, RajaOngkir/Komerce) atau mode uji
   - Mutasi & saldo rekening lewat API standar SNAP BI (token B2B RSA, tanda tangan HMAC-SHA512)
   - Spesifikasi OpenAPI 3 yang dibangun dari tabel rute server
   Semua kredensial disimpan di server (company_kv) dan tidak pernah dikirim balik ke browser.
   ========================================================= */
const crypto = require('node:crypto');

/* ---------- Ongkir & resi ---------- */
const SHIP_BASE = { biteship: 'https://api.biteship.com', rajaongkir: 'https://rajaongkir.komerce.id/api/v1' };
const SHIP_STATUS = { pending: 'Menunggu pickup', picked: 'Sudah diambil kurir', in_transit: 'Dalam perjalanan', delivered: 'Terkirim', returned: 'Dikembalikan', cancelled: 'Dibatalkan', unknown: 'Tidak diketahui' };
function normStatus(s, delivered) {
  const t = String(s || '').toLowerCase();
  if (delivered || /deliver|terkirim|diterima|received|success/.test(t)) return 'delivered';
  if (/return|retur/.test(t)) return 'returned';
  if (/cancel|batal/.test(t)) return 'cancelled';
  if (/pick|jemput|manifest/.test(t) && !/transit|on.?process|dropping/.test(t)) return 'picked';
  if (!t || /confirm|alloc|pending|book/.test(t)) return 'pending';
  return 'in_transit';
}
const kg = g => Math.max(1, Math.ceil(Number(g || 1000) / 1000));
/* Mode uji: tarif & pelacakan deterministik tanpa memanggil layanan luar */
const MOCK_COURIERS = [['jne', 'JNE', 'REG', 'Reguler', 11000, '2-3'], ['jne', 'JNE', 'YES', 'Yakin Esok Sampai', 21000, '1'], ['sicepat', 'SiCepat', 'REG', 'Reguler', 10000, '2-3'], ['jnt', 'J&T', 'EZ', 'Reguler', 10500, '2-4'], ['anteraja', 'AnterAja', 'REG', 'Reguler', 9500, '3-4']];
function mockRates({ weight, couriers }) {
  const want = String(couriers || '').split(/[,:]/).map(s => s.trim()).filter(Boolean);
  return MOCK_COURIERS.filter(c => !want.length || want.includes(c[0])).map(([code, name, svc, desc, per, etd]) => ({ courier: code, courierName: name, service: svc, description: desc, price: per * kg(weight), etd: etd + ' hari' }));
}
function mockTrack({ waybill, courier, since }) {
  const d0 = since ? new Date(since + 'T09:00:00+07:00') : new Date(Date.now() - 86400000), age = (Date.now() - d0) / 86400000;
  const ev = [{ at: d0.toISOString(), desc: 'Paket diserahkan ke kurir', loc: 'Gudang pengirim', status: 'picked' }];
  if (age > 1) ev.push({ at: new Date(+d0 + 86400000).toISOString(), desc: 'Paket dalam perjalanan ke kota tujuan', loc: 'Hub transit', status: 'in_transit' });
  if (age > 2 && !/R$/i.test(waybill)) ev.push({ at: new Date(+d0 + 2 * 86400000).toISOString(), desc: 'Paket diterima oleh penerima', loc: 'Alamat tujuan', status: 'delivered' });
  if (age > 2 && /R$/i.test(waybill)) ev.push({ at: new Date(+d0 + 2 * 86400000).toISOString(), desc: 'Paket dikembalikan ke pengirim', loc: 'Hub transit', status: 'returned' });
  const last = ev[ev.length - 1].status;
  return { waybill, courier, status: last, label: SHIP_STATUS[last], events: ev.reverse() };
}
async function shipRates(cfg, q, fetchImpl) {
  const p = cfg.provider || 'mock';
  if (p === 'mock') return mockRates({ weight: q.weight, couriers: q.couriers || cfg.couriers });
  if (!cfg.apiKey) throw new Error('API key agregator pengiriman belum diisi');
  const base = (cfg.baseUrl || SHIP_BASE[p] || '').replace(/\/$/, '');
  if (p === 'biteship') {
    const r = await fetchImpl(base + '/v1/rates/couriers', { method: 'POST', headers: { Authorization: cfg.apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ origin_postal_code: +(q.origin || cfg.originPostal), destination_postal_code: +q.destination, couriers: q.couriers || cfg.couriers || 'jne,sicepat,jnt,anteraja', items: [{ name: q.itemName || 'Paket', value: Math.round(+q.value || 0), weight: Math.max(1, Math.round(+q.weight || 1000)), quantity: 1 }] }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.success === false) throw new Error(j.error || j.message || 'Biteship menolak permintaan tarif (' + r.status + ')');
    return (j.pricing || []).map(x => ({ courier: x.courier_code, courierName: x.courier_name, service: x.courier_service_code, description: x.courier_service_name, price: +x.price || 0, etd: x.duration || (x.shipment_duration_range ? x.shipment_duration_range + ' ' + (x.shipment_duration_unit || 'hari') : '') }));
  }
  if (p === 'rajaongkir') {
    const body = new URLSearchParams({ origin: String(q.origin || cfg.originId || ''), destination: String(q.destination), weight: String(Math.max(1, Math.round(+q.weight || 1000))), courier: String(q.couriers || cfg.couriers || 'jne:sicepat:jnt').replace(/,/g, ':'), price: 'lowest' });
    const r = await fetchImpl(base + '/calculate/domestic-cost', { method: 'POST', headers: { key: cfg.apiKey, 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString() });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || (j.meta && j.meta.code >= 400)) throw new Error(j.meta?.message || 'RajaOngkir menolak permintaan tarif (' + r.status + ')');
    return (j.data || []).map(x => ({ courier: x.code, courierName: x.name, service: x.service, description: x.description || '', price: +x.cost || 0, etd: x.etd ? String(x.etd).replace(/day/i, 'hari') : '' }));
  }
  throw new Error('Penyedia tidak dikenal');
}
async function shipTrack(cfg, q, fetchImpl) {
  const p = cfg.provider || 'mock', waybill = String(q.waybill || '').trim(), courier = String(q.courier || '').trim().toLowerCase();
  if (!waybill || !courier) throw new Error('Isi kurir dan nomor resi');
  if (p === 'mock') return mockTrack({ waybill, courier, since: q.since });
  const base = (cfg.baseUrl || SHIP_BASE[p] || '').replace(/\/$/, '');
  if (p === 'biteship') {
    const r = await fetchImpl(`${base}/v1/trackings/${encodeURIComponent(waybill)}/couriers/${encodeURIComponent(courier)}`, { headers: { Authorization: cfg.apiKey } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.success === false) throw new Error(j.error || j.message || 'Resi tidak ditemukan');
    const st = normStatus(j.status);
    return { waybill, courier, status: st, label: SHIP_STATUS[st], raw: j.status, events: (j.history || []).map(h => ({ at: h.updated_at || h.eventDate || '', desc: h.note || h.status || '', loc: h.location || '', status: normStatus(h.status) })).sort((a, b) => String(b.at).localeCompare(String(a.at))) };
  }
  if (p === 'rajaongkir') {
    const r = await fetchImpl(`${base}/track/waybill?awb=${encodeURIComponent(waybill)}&courier=${encodeURIComponent(courier)}`, { method: 'POST', headers: { key: cfg.apiKey } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || (j.meta && j.meta.code >= 400)) throw new Error(j.meta?.message || 'Resi tidak ditemukan');
    const d = j.data || {}, st = normStatus(d.summary?.status || d.delivery_status?.status, d.delivered === true);
    return { waybill, courier, status: st, label: SHIP_STATUS[st], raw: d.summary?.status || '', events: (d.manifest || []).map(m => ({ at: m.manifest_date ? `${m.manifest_date}T${m.manifest_time || '00:00:00'}+07:00` : '', desc: m.manifest_description || '', loc: m.city_name || '', status: normStatus(m.manifest_description) })).sort((a, b) => String(b.at).localeCompare(String(a.at))) };
  }
  throw new Error('Penyedia tidak dikenal');
}

/* ---------- SNAP BI ---------- */
function jktTimestamp(d = new Date()) {
  const t = new Date(d.getTime() + 7 * 3600000).toISOString().slice(0, 19);
  return t + '+07:00';
}
const minify = obj => JSON.stringify(obj);
const sha256hex = s => crypto.createHash('sha256').update(s).digest('hex');
/* Tanda tangan asimetris untuk token B2B: SHA256withRSA(clientKey|timestamp) */
function snapTokenSignature(clientKey, timestamp, privateKeyPem) {
  return crypto.sign('RSA-SHA256', Buffer.from(`${clientKey}|${timestamp}`), privateKeyPem).toString('base64');
}
/* Tanda tangan simetris untuk layanan: HMAC-SHA512(clientSecret, METHOD:path:token:sha256(body):timestamp) */
function snapServiceSignature({ method, path, token, body, timestamp, clientSecret }) {
  const sts = `${method.toUpperCase()}:${path}:${token}:${sha256hex(typeof body === 'string' ? body : minify(body || {})).toLowerCase()}:${timestamp}`;
  return crypto.createHmac('sha512', clientSecret).update(sts).digest('base64');
}
const snapOk = (r, j) => r.ok && /^2\d{2}/.test(String(j.responseCode || '200'));
async function snapToken(c, fetchImpl) {
  if (c._tok && c._tokExp > Date.now() + 30000) return c._tok;
  const ts = jktTimestamp(), url = c.baseUrl.replace(/\/$/, '') + (c.tokenPath || '/snap/v1.0/access-token/b2b');
  const r = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-TIMESTAMP': ts, 'X-CLIENT-KEY': c.clientKey, 'X-SIGNATURE': snapTokenSignature(c.clientKey, ts, c.privateKey) }, body: minify({ grantType: 'client_credentials' }) });
  const j = await r.json().catch(() => ({}));
  if (!snapOk(r, j) || !j.accessToken) throw new Error(`Token SNAP ditolak: ${j.responseCode || r.status} ${j.responseMessage || ''}`.trim());
  c._tok = j.accessToken; c._tokExp = Date.now() + (Number(j.expiresIn) || 900) * 1000;
  return c._tok;
}
async function snapCall(c, path, body, fetchImpl) {
  const token = await snapToken(c, fetchImpl), ts = jktTimestamp(), raw = minify(body);
  const ext = String(Date.now()) + String(Math.floor(Math.random() * 1e9)).padStart(9, '0');
  const r = await fetchImpl(c.baseUrl.replace(/\/$/, '') + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, 'X-TIMESTAMP': ts,
    'X-SIGNATURE': snapServiceSignature({ method: 'POST', path, token, body: raw, timestamp: ts, clientSecret: c.clientSecret }), 'X-PARTNER-ID': c.partnerId || c.clientKey, 'X-EXTERNAL-ID': ext, 'CHANNEL-ID': c.channelId || '95221' }, body: raw });
  const j = await r.json().catch(() => ({}));
  if (!snapOk(r, j)) throw new Error(`SNAP ${path}: ${j.responseCode || r.status} ${j.responseMessage || ''}`.trim());
  return j;
}
/* Riwayat transaksi (kode layanan 12) → baris mutasi BukuKas */
async function snapHistory(c, { from, to, pageSize = 50 }, fetchImpl) {
  const out = [];
  for (let page = 1; page <= 40; page++) {
    const j = await snapCall(c, c.histPath || '/snap/v1.0/transaction-history-list', { partnerReferenceNo: 'BK' + Date.now() + page, accountNo: c.accountNo, fromDateTime: from + 'T00:00:00+07:00', toDateTime: to + 'T23:59:59+07:00', pageNumber: page, pageSize }, fetchImpl);
    const list = j.detailData || [];
    for (const t of list) {
      const amt = Number(t.amount?.value ?? t.amount) || 0, credit = /^c/i.test(t.type || t.creditDebitIndicator || '') || (!t.type && amt > 0);
      const date = String(t.dateTime || t.transactionDate || '').slice(0, 10);
      const ref = String(t.referenceNo || t.transactionId || t.additionalInfo?.referenceNo || '');
      const fp = 'snap:' + (ref || sha256hex([t.dateTime, amt, t.remark, t.type].join('|')).slice(0, 24));
      out.push({ date, amount: Math.round((credit ? 1 : -1) * Math.abs(amt) * 100) / 100, desc: String(t.remark || t.additionalInfo?.description || t.sourceOfFunds?.[0]?.source || '').slice(0, 300), ref: ref.slice(0, 80), fp });
    }
    if (list.length < pageSize) break;
  }
  return out;
}
async function snapBalance(c, fetchImpl) {
  const j = await snapCall(c, c.balPath || '/snap/v1.0/balance-inquiry', { partnerReferenceNo: 'BKB' + Date.now(), accountNo: c.accountNo }, fetchImpl);
  const a = (j.accountInfos || [])[0] || {};
  return { name: j.name || '', balance: Number(a.availableBalance?.value ?? a.amount?.value ?? a.ledgerBalance?.value ?? 0), currency: a.amount?.currency || 'IDR' };
}

/* ---------- OpenAPI ---------- */
const DOCS = {
  'GET /api/data': ['Data', 'Seluruh data perusahaan (semua koleksi) untuk sinkronisasi penuh'],
  'GET /api/sync': ['Data', 'Perubahan sejak revisi tertentu (?since=rev)'],
  'PUT /api/records/{coll}/{id}': ['Data', 'Buat atau ubah satu record (faktur, pelanggan, jurnal, …). Kirim baseRev untuk kontrol konflik.'],
  'DELETE /api/records/{coll}/{id}': ['Data', 'Hapus satu record'],
  'POST /api/records/bulk': ['Data', 'Tulis beberapa record dalam satu transaksi atomik'],
  'POST /api/bank-feed/{acct}': ['Bank', 'Kirim mutasi rekening (bank feed) ke akun bank; duplikat diabaikan berdasarkan externalId'],
  'POST /api/integrations/sales': ['Integrasi', 'Impor pesanan dari toko online/marketplace menjadi kuitansi atau faktur'],
  'POST /api/shipping/rates': ['Pengiriman', 'Cek ongkos kirim dari beberapa kurir'],
  'GET /api/shipping/track': ['Pengiriman', 'Lacak nomor resi (?courier=jne&waybill=…)'],
  'POST /api/shipping/refresh': ['Pengiriman', 'Perbarui status semua surat jalan yang punya resi'],
  'GET /api/openapi.json': ['Umum', 'Spesifikasi OpenAPI ini'],
  'GET /api/health': ['Umum', 'Status server'],
  'GET /api/me': ['Umum', 'Pengguna/API key dan perusahaan saat ini'],
};
const SCHEMAS = {
  Record: { type: 'object', required: ['id'], properties: { id: { type: 'string' } }, additionalProperties: true, description: 'Objek JSON sesuai koleksi; lihat README untuk bidang tiap koleksi.' },
  PutRecord: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/Record' }, baseRev: { type: 'integer', description: 'Revisi terakhir yang Anda ketahui (0 untuk record baru)' } } },
  Bulk: { type: 'object', required: ['ops'], properties: { ops: { type: 'array', items: { type: 'object', properties: { coll: { type: 'string' }, data: { $ref: '#/components/schemas/Record' }, id: { type: 'string' }, delete: { type: 'boolean' }, baseRev: { type: 'integer' } } } }, summary: { type: 'string' } } },
  BankFeed: { type: 'object', required: ['transactions'], properties: { transactions: { type: 'array', maxItems: 1000, items: { type: 'object', required: ['externalId', 'date', 'amount'], properties: { externalId: { type: 'string' }, date: { type: 'string', format: 'date' }, amount: { type: 'number', description: 'Positif = uang masuk, negatif = keluar' }, description: { type: 'string' }, reference: { type: 'string' } } } } } },
  Rates: { type: 'object', required: ['destination'], properties: { origin: { type: 'string', description: 'Kode pos/ID kota asal (default dari pengaturan)' }, destination: { type: 'string' }, weight: { type: 'integer', description: 'gram' }, value: { type: 'number' }, couriers: { type: 'string', example: 'jne,sicepat,jnt' } } },
  Error: { type: 'object', properties: { error: { type: 'string' } } },
};
const BODY_REF = { 'PUT /api/records/{coll}/{id}': 'PutRecord', 'POST /api/records/bulk': 'Bulk', 'POST /api/bank-feed/{acct}': 'BankFeed', 'POST /api/shipping/rates': 'Rates' };
const API_KEY_BLOCK = /^\/api\/(me|users|audit|backups|company|email\/settings)(\/|$)/;
const INTERNAL = /^\/api\/(auth|me\/(2fa|password|google|switch|sessions)|portal|vportal|eportal|accountant|group\/(invite|join)|sso|cloud-backup)/;
function openapiSpec(routes, { publicUrl = '', version = '1.0.0' } = {}) {
  const paths = {};
  for (const r of routes) {
    if (!r.pattern || !r.pattern.startsWith('/api/') || INTERNAL.test(r.pattern)) continue;
    const p = r.pattern.replace(/:(\w+)/g, '{$1}'), key = `${r.method} ${p}`, d = DOCS[key], m = r.method.toLowerCase();
    const tag = d?.[0] || ({ records: 'Data', integrations: 'Integrasi', reports: 'Laporan', email: 'Email', ai: 'AI', wa: 'WhatsApp', snap: 'Bank', shipping: 'Pengiriman', files: 'Berkas', dunning: 'Penagihan' }[p.split('/')[2]] || 'Lainnya');
    const params = [...p.matchAll(/\{(\w+)\}/g)].map(x => ({ name: x[1], in: 'path', required: true, schema: { type: 'string' }, ...(x[1] === 'coll' ? { description: 'Nama koleksi, mis. invoices, customers, items, journals' } : {}) }));
    const op = { tags: [tag], summary: d?.[1] || `${r.method} ${p}`, operationId: (m + p.replace(/[{}]/g, '').replace(/[^a-zA-Z0-9]+(.)?/g, (_, c) => c ? c.toUpperCase() : '')).slice(0, 80),
      ...(params.length ? { parameters: params } : {}), ...(r.auth ? {} : { security: [] }),
      responses: { 200: { description: 'Berhasil', content: { 'application/json': { schema: { type: 'object' } } } }, 400: { $ref: '#/components/responses/Error' }, ...(r.auth ? { 401: { $ref: '#/components/responses/Error' } } : {}) } };
    if (r.auth && API_KEY_BLOCK.test(r.pattern) && !(r.method === 'GET' && r.pattern === '/api/me')) op.description = 'Hanya untuk sesi login pengguna — tidak tersedia untuk API key.';
    if (['POST', 'PUT', 'PATCH'].includes(r.method)) op.requestBody = { required: true, content: { 'application/json': { schema: BODY_REF[key] ? { $ref: '#/components/schemas/' + BODY_REF[key] } : { type: 'object' } } } };
    (paths[p] || (paths[p] = {}))[m] = op;
  }
  return { openapi: '3.0.3', info: { title: 'BukuKas API', version, description: 'API REST BukuKas. Autentikasi dengan API key: header `Authorization: Bearer bk_…` (buat di Pengaturan → Integrasi). Semua tanggal ISO (YYYY-MM-DD), nilai uang dalam Rupiah. Batas tubuh permintaan 25 MB.' },
    servers: [{ url: publicUrl || '/' }], security: [{ apiKey: [] }],
    components: { securitySchemes: { apiKey: { type: 'http', scheme: 'bearer', bearerFormat: 'bk_…' } }, schemas: SCHEMAS, responses: { Error: { description: 'Galat', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } } } },
    tags: [...new Set(Object.values(paths).flatMap(o => Object.values(o).map(x => x.tags[0])))].sort().map(name => ({ name })), paths };
}

function init(X) {
  const { db, on, needRole, bad, HttpError, now, audit, kvGet, kvSet, listRecs, getRec, writeRecord, fireHooks, routes, publicUrl } = X;
  const fetchImpl = X.fetch || globalThis.fetch;
  const sysUser = cid => ({ id: 'integrasi', company_id: cid, name: 'Integrasi', email: '', role: 'admin', active: 1 });
  const notApiKey = u => { if (u.apiKey) throw new HttpError(403, 'Tidak tersedia untuk API key'); };

  /* --- Pengiriman --- */
  const shipCfg = cid => ({ provider: 'mock', couriers: 'jne,sicepat,jnt', ...(kvGet(cid, 'shipping') || {}) });
  const shipPublic = c => ({ provider: c.provider, couriers: c.couriers || '', originPostal: c.originPostal || '', originId: c.originId || '', baseUrl: c.baseUrl || '', hasKey: !!c.apiKey, autoRefresh: c.autoRefresh !== false });
  on('GET', '/api/shipping/settings', true, ({ user }) => shipPublic(shipCfg(user.company_id)));
  on('PUT', '/api/shipping/settings', true, ({ user, body }) => {
    needRole(user, 'admin'); notApiKey(user);
    const cur = shipCfg(user.company_id), provider = String(body.provider || 'mock');
    if (!['mock', 'biteship', 'rajaongkir'].includes(provider)) throw bad('Penyedia tidak dikenal');
    if (body.baseUrl && !/^https:\/\//.test(body.baseUrl) && !/^http:\/\/(localhost|127\.0\.0\.1)/.test(body.baseUrl)) throw bad('Alamat API harus https');
    const next = { provider, couriers: String(body.couriers || '').slice(0, 120), originPostal: String(body.originPostal || '').slice(0, 10), originId: String(body.originId || '').slice(0, 20), baseUrl: String(body.baseUrl || '').slice(0, 200), autoRefresh: body.autoRefresh !== false, apiKey: body.apiKey ? String(body.apiKey).slice(0, 300) : body.clearKey ? '' : cur.apiKey || '' };
    kvSet(user.company_id, 'shipping', next); audit(user, 'settings', null, null, 'Pengaturan pengiriman: ' + provider);
    return shipPublic(next);
  });
  on('POST', '/api/shipping/rates', true, async ({ user, body }) => {
    if (!body.destination && shipCfg(user.company_id).provider !== 'mock') throw bad('Isi tujuan (kode pos / ID kota)');
    try { const rates = await shipRates(shipCfg(user.company_id), body, fetchImpl); return { rates: rates.sort((a, b) => a.price - b.price) }; } catch (e) { throw new HttpError(502, e.message); }
  });
  on('GET', '/api/shipping/track', true, async ({ user, query }) => {
    try { return await shipTrack(shipCfg(user.company_id), { courier: query.get('courier'), waybill: query.get('waybill'), since: query.get('since') }, fetchImpl); } catch (e) { throw new HttpError(502, e.message); }
  });
  async function refreshShipments(cid, by) {
    const cfg = shipCfg(cid), out = { checked: 0, updated: 0, delivered: 0, errors: [] }, ctx = { changes: [] };
    const list = listRecs(cid, 'deliveries').filter(d => d.ship?.waybill && d.ship?.courier && !['delivered', 'returned', 'cancelled'].includes(d.ship.status)).slice(0, 60);
    for (const d of list) {
      out.checked++;
      try {
        const t = await shipTrack(cfg, { courier: d.ship.courier, waybill: d.ship.waybill, since: d.ship.shippedAt || d.date }, fetchImpl);
        const row = db.prepare('SELECT rev FROM records WHERE company_id = ? AND coll = ? AND id = ?').get(cid, 'deliveries', d.id);
        if (t.status !== d.ship.status || (t.events || []).length !== (d.ship.events || []).length) {
          const ship = { ...d.ship, status: t.status, label: t.label, events: (t.events || []).slice(0, 30), checkedAt: now(), ...(t.status === 'delivered' && !d.ship.deliveredAt ? { deliveredAt: String(t.events?.[0]?.at || now()).slice(0, 10) } : {}) };
          writeRecord(by || sysUser(cid), 'deliveries', d.id, { ...d, ship }, row.rev, ctx); out.updated++; if (t.status === 'delivered') out.delivered++;
        }
      } catch (e) { out.errors.push(`${d.number || d.id}: ${e.message}`); }
    }
    if (ctx.changes.length) setImmediate(() => fireHooks(cid, ctx.changes));
    return out;
  }
  on('POST', '/api/shipping/refresh', true, async ({ user }) => { if (user.role === 'viewer') throw new HttpError(403, 'Hanya-baca'); return refreshShipments(user.company_id, user.apiKey ? sysUser(user.company_id) : user); });

  /* --- SNAP BI --- */
  const snapAll = cid => (kvGet(cid, 'snap') || { conns: [] }).conns || [];
  const snapPub = c => ({ id: c.id, label: c.label, baseUrl: c.baseUrl, clientKey: c.clientKey, partnerId: c.partnerId || '', channelId: c.channelId || '', accountNo: c.accountNo, acct: c.acct, auto: !!c.auto, tokenPath: c.tokenPath || '', histPath: c.histPath || '', balPath: c.balPath || '',
    hasSecret: !!c.clientSecret, hasKey: !!c.privateKey, lastSync: c.lastSync || null, lastError: c.lastError || '', lastBalance: c.lastBalance ?? null, lastAdded: c.lastAdded ?? null });
  const tokCache = new Map();
  const live = c => { const k = c.id + c.clientKey; const t = tokCache.get(k) || {}; const o = Object.assign({}, c, t); o.save = () => tokCache.set(k, { _tok: o._tok, _tokExp: o._tokExp }); return o; };
  on('GET', '/api/snap', true, ({ user }) => { needRole(user, 'admin'); return { conns: snapAll(user.company_id).map(snapPub) }; });
  on('PUT', '/api/snap/:id', true, ({ user, params, body }) => {
    needRole(user, 'admin'); notApiKey(user);
    const all = snapAll(user.company_id), i = all.findIndex(c => c.id === params.id), cur = i >= 0 ? all[i] : { id: params.id };
    const acct = getRec(user.company_id, 'accounts', body.acct);
    if (!acct || acct.type !== 'bank') throw bad('Pilih akun bank BukuKas');
    if (!/^https:\/\//.test(body.baseUrl || '') && !/^http:\/\/(localhost|127\.0\.0\.1)/.test(body.baseUrl || '')) throw bad('Alamat API bank harus https');
    if (!body.clientKey || !body.accountNo) throw bad('Isi Client Key (X-CLIENT-KEY) dan nomor rekening');
    const privateKey = body.privateKey ? String(body.privateKey).trim() : cur.privateKey;
    if (!privateKey) throw bad('Isi private key RSA (PEM) untuk tanda tangan token');
    try { crypto.createPrivateKey(privateKey); } catch (_) { throw bad('Private key tidak valid (format PEM PKCS#8/PKCS#1)'); }
    const next = { ...cur, label: String(body.label || 'Rekening').slice(0, 60), baseUrl: String(body.baseUrl).replace(/\/$/, ''), clientKey: String(body.clientKey).slice(0, 120), clientSecret: body.clientSecret ? String(body.clientSecret) : cur.clientSecret || '',
      privateKey, partnerId: String(body.partnerId || '').slice(0, 64), channelId: String(body.channelId || '').slice(0, 10), accountNo: String(body.accountNo).replace(/\s/g, '').slice(0, 34), acct: acct.id, auto: !!body.auto,
      tokenPath: String(body.tokenPath || '').slice(0, 120), histPath: String(body.histPath || '').slice(0, 120), balPath: String(body.balPath || '').slice(0, 120) };
    if (!next.clientSecret) throw bad('Isi Client Secret');
    if (i >= 0) all[i] = next; else all.push(next);
    kvSet(user.company_id, 'snap', { conns: all }); audit(user, 'settings', null, null, 'Koneksi SNAP BI: ' + next.label);
    return snapPub(next);
  });
  on('DELETE', '/api/snap/:id', true, ({ user, params }) => { needRole(user, 'admin'); notApiKey(user); kvSet(user.company_id, 'snap', { conns: snapAll(user.company_id).filter(c => c.id !== params.id) }); return { ok: true }; });
  const saveConn = (cid, id, patch) => { const all = snapAll(cid), i = all.findIndex(c => c.id === id); if (i >= 0) { all[i] = { ...all[i], ...patch }; kvSet(cid, 'snap', { conns: all }); } };
  async function snapSync(cid, c, { from, to }, by) {
    const L = live(c);
    let rows;
    try { rows = await snapHistory(L, { from, to }, fetchImpl); L.save(); } catch (e) { saveConn(cid, c.id, { lastError: e.message }); throw e; }
    const have = new Set(listRecs(cid, 'bankLines').filter(l => l.acct === c.acct).map(l => l.fp)), at = now(), ctx = { changes: [] }, out = { added: 0, duplicate: 0, invalid: 0 };
    X.tx(() => {
      for (const t of rows) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(t.date) || !t.amount) { out.invalid++; continue; }
        if (have.has(t.fp)) { out.duplicate++; continue; }
        have.add(t.fp);
        const rec = { id: X.A.newId(), acct: c.acct, date: t.date, desc: t.desc, ref: t.ref, amount: t.amount, fp: t.fp, status: 'review', importId: 'snap-' + at.slice(0, 10), importedAt: at, file: 'SNAP BI · ' + c.label };
        writeRecord(by || sysUser(cid), 'bankLines', rec.id, rec, 0, ctx); out.added++;
      }
    });
    let balance = null; try { balance = (await snapBalance(L, fetchImpl)).balance; } catch (_) { /* layanan saldo opsional */ }
    saveConn(cid, c.id, { lastSync: at, lastError: '', lastAdded: out.added, ...(balance != null ? { lastBalance: balance } : {}) });
    if (out.added) { audit(by || sysUser(cid), 'bankfeed', 'bankLines', null, `${out.added} mutasi SNAP BI ke ${c.label}`); setImmediate(() => fireHooks(cid, ctx.changes)); }
    return { ...out, balance };
  }
  const today = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
  on('POST', '/api/snap/:id/sync', true, async ({ user, params, body }) => {
    needRole(user, 'admin');
    const c = snapAll(user.company_id).find(x => x.id === params.id); if (!c) throw new HttpError(404, 'Koneksi tidak ditemukan');
    const to = /^\d{4}-\d{2}-\d{2}$/.test(body.to || '') ? body.to : today(), from = /^\d{4}-\d{2}-\d{2}$/.test(body.from || '') ? body.from : (c.lastSync ? c.lastSync.slice(0, 10) : to);
    if (from > to) throw bad('Rentang tanggal tidak valid');
    try { return await snapSync(user.company_id, c, { from, to }, user.apiKey ? null : user); } catch (e) { throw new HttpError(502, e.message); }
  });
  on('POST', '/api/snap/:id/test', true, async ({ user, params }) => {
    needRole(user, 'admin');
    const c = snapAll(user.company_id).find(x => x.id === params.id); if (!c) throw new HttpError(404, 'Koneksi tidak ditemukan');
    const L = live(c);
    try { await snapToken(L, fetchImpl); L.save(); const b = await snapBalance(L, fetchImpl); saveConn(user.company_id, c.id, { lastBalance: b.balance, lastError: '' }); return { ok: true, ...b }; } catch (e) { saveConn(user.company_id, c.id, { lastError: e.message }); throw new HttpError(502, e.message); }
  });

  /* --- OpenAPI --- */
  on('GET', '/api/openapi.json', false, () => openapiSpec(routes, { publicUrl }));

  /* --- Terjadwal (dipanggil tiap jam) --- */
  async function runScheduled() {
    const rows = db.prepare(`SELECT company_id, k, v FROM company_kv WHERE k IN ('snap','shipping')`).all();
    for (const r of rows) {
      const v = JSON.parse(r.v);
      if (r.k === 'shipping' && v.autoRefresh !== false) { try { await refreshShipments(r.company_id); } catch (e) { console.error(e); } }
      if (r.k === 'snap') for (const c of v.conns || []) {
        if (!c.auto || (c.lastSync && Date.now() - Date.parse(c.lastSync) < 6 * 3600000)) continue;
        const to = today(), from = c.lastSync ? new Date(Date.parse(c.lastSync) - 86400000 + 7 * 3600000).toISOString().slice(0, 10) : to;
        try { await snapSync(r.company_id, c, { from, to }); } catch (e) { console.error('SNAP', e.message); }
      }
    }
  }
  return { runScheduled, refreshShipments };
}

module.exports = { init, normStatus, mockRates, mockTrack, shipRates, shipTrack, jktTimestamp, snapTokenSignature, snapServiceSignature, snapHistory, snapBalance, snapToken, openapiSpec, SHIP_STATUS };
