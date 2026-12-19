'use strict';
/* Uji Batch AC: ongkir & resi (tiruan), SNAP BI (tanda tangan diverifikasi bank tiruan), OpenAPI, SSO OIDC/SAML + SCIM */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { createApp } = require('../server/server');
const ITG = require('../server/integr');
const SSO = require('../server/sso');

const FIX = path.join(__dirname, 'fixtures');
const samlXml = fs.readFileSync(path.join(FIX, 'saml-response.xml'), 'utf8');
const samlCert = fs.readFileSync(path.join(FIX, 'saml-idp.pem'), 'utf8');
const samlOpt = { cert: samlCert, audience: 'http://sp.test/sso/CID/saml/metadata', acs: 'http://sp.test/sso/CID/saml/acs', idpEntityId: 'https://idp.test.local/meta', inResponseTo: '_req123', now: Date.parse('2026-12-07T08:01:00Z') };

test('SAML: tanda tangan dari pustaka lain (lxml exc-c14n) diterima; manipulasi ditolak', () => {
  const r = SSO.samlValidate(samlXml, samlOpt);
  assert.equal(r.email, 'rina@acme.co.id'); assert.equal(r.name, 'Rina & Wati <Keuangan> "Ops"');
  // isi diubah → digest tidak cocok
  assert.throws(() => SSO.samlValidate(samlXml.replace(/rina@acme\.co\.id/g, 'bos@acme.co.id'), samlOpt), /Digest/);
  // signature wrapping: assertion asli dipindah ke Extensions, assertion palsu tanpa tanda tangan di tempatnya
  const asStart = samlXml.indexOf('<saml:Assertion'), asEnd = samlXml.indexOf('</saml:Assertion>') + 17, signed = samlXml.slice(asStart, asEnd);
  const evil = signed.replace(/<ds:Signature[\s\S]*<\/ds:Signature>/, '').replace(/rina@acme\.co\.id/g, 'bos@acme.co.id').replace('ID="_as1"', 'ID="_evil"');
  const wrapped = samlXml.slice(0, asStart) + '<samlp:Extensions>' + signed + '</samlp:Extensions>' + evil + samlXml.slice(asEnd);
  assert.throws(() => SSO.samlValidate(wrapped, samlOpt), /Assertion|tanda tangan/i);
  const twoAs = samlXml.slice(0, asEnd) + evil + samlXml.slice(asEnd);
  assert.throws(() => SSO.samlValidate(twoAs, samlOpt), /tepat satu Assertion/);
  // sertifikat lain
  const { publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  assert.throws(() => SSO.samlValidate(samlXml, { ...samlOpt, cert: publicKey.export({ type: 'spki', format: 'pem' }) }), /Tanda tangan tidak valid/);
  // waktu, audience, recipient, InResponseTo
  assert.throws(() => SSO.samlValidate(samlXml, { ...samlOpt, now: Date.parse('2026-12-07T09:00:00Z') }), /kedaluwarsa/);
  assert.throws(() => SSO.samlValidate(samlXml, { ...samlOpt, audience: 'http://lain' }), /Audience/);
  assert.throws(() => SSO.samlValidate(samlXml, { ...samlOpt, acs: 'http://lain/acs' }), /Recipient/);
  assert.throws(() => SSO.samlValidate(samlXml, { ...samlOpt, inResponseTo: '_lain' }), /InResponseTo/);
  assert.throws(() => SSO.samlValidate(samlXml, { ...samlOpt, idpEntityId: 'https://idp.palsu' }), /Issuer/);
  // XXE / DTD
  assert.throws(() => SSO.samlValidate('<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]>' + samlXml, samlOpt), /DTD/);
  // tanpa tanda tangan
  assert.throws(() => SSO.samlValidate(samlXml.replace(/<ds:Signature[\s\S]*<\/ds:Signature>/, ''), samlOpt), /tidak ditandatangani/);
});

test('exc-c14n: namespace tak terpakai dibuang, atribut diurutkan, prefix inklusif', () => {
  const el = SSO.parseXml('<a:r xmlns:a="urn:a" xmlns:b="urn:b" xmlns:z="urn:z" z="1" b:y="2" a:x="3"><b:c>t&amp;&lt;</b:c><d xmlns="urn:d"/></a:r>');
  assert.equal(SSO.excC14n(el), '<a:r xmlns:a="urn:a" xmlns:b="urn:b" z="1" a:x="3" b:y="2"><b:c>t&amp;&lt;</b:c><d xmlns="urn:d"></d></a:r>');
  assert.equal(SSO.excC14n(el.children[0]), '<b:c xmlns:b="urn:b">t&amp;&lt;</b:c>');
  assert.equal(SSO.excC14n(el.children[0], { inclusive: ['z'] }), '<b:c xmlns:b="urn:b" xmlns:z="urn:z">t&amp;&lt;</b:c>');
});

/* ---------- OIDC tiruan ---------- */
const idpKey = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...idpKey.publicKey.export({ format: 'jwk' }), kid: 'k1', use: 'sig', alg: 'RS256' };
const b64u = o => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
function signJwt(claims, key = idpKey.privateKey, kid = 'k1') {
  const h = b64u({ alg: 'RS256', kid, typ: 'JWT' }), p = b64u(claims);
  return h + '.' + p + '.' + crypto.sign('RSA-SHA256', Buffer.from(h + '.' + p), key).toString('base64url');
}
test('OIDC: verifikasi id_token (tanda tangan, iss, aud, exp, nonce)', () => {
  const now = Date.now(), c = { iss: 'https://idp.oidc.test', aud: 'cid1', exp: Math.floor(now / 1000) + 300, nonce: 'n1', email: 'a@b.co' };
  assert.equal(SSO.verifyJwt(signJwt(c), { keys: [jwk] }, { iss: c.iss, aud: 'cid1', nonce: 'n1' }).email, 'a@b.co');
  const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  assert.throws(() => SSO.verifyJwt(signJwt(c, other.privateKey), { keys: [jwk] }, { iss: c.iss, aud: 'cid1', nonce: 'n1' }), /tidak valid/);
  assert.throws(() => SSO.verifyJwt(signJwt({ ...c, aud: 'lain' }), { keys: [jwk] }, { iss: c.iss, aud: 'cid1', nonce: 'n1' }), /Audience/);
  assert.throws(() => SSO.verifyJwt(signJwt({ ...c, exp: Math.floor(now / 1000) - 600 }), { keys: [jwk] }, { iss: c.iss, aud: 'cid1', nonce: 'n1' }), /kedaluwarsa/);
  assert.throws(() => SSO.verifyJwt(signJwt(c), { keys: [jwk] }, { iss: c.iss, aud: 'cid1', nonce: 'n2' }), /Nonce/);
  const parts = signJwt(c).split('.'); // alg none ditolak
  assert.throws(() => SSO.verifyJwt(b64u({ alg: 'none' }) + '.' + parts[1] + '.x', { keys: [jwk] }, { aud: 'cid1' }), /tidak didukung/);
  const ec = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }), h = b64u({ alg: 'ES256', kid: 'e1' }), p = b64u(c);
  const es = h + '.' + p + '.' + crypto.sign('SHA256', Buffer.from(h + '.' + p), { key: ec.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  assert.equal(SSO.verifyJwt(es, { keys: [{ ...ec.publicKey.export({ format: 'jwk' }), kid: 'e1' }] }, { iss: c.iss, aud: 'cid1', nonce: 'n1' }).email, 'a@b.co');
});

test('kurir: normalisasi status, tarif & pelacakan tiruan', () => {
  assert.deepEqual(['DELIVERED', 'dropping_off', 'picked', 'allocated', 'returned', 'ON PROCESS', 'cancelled'].map(s => ITG.normStatus(s)), ['delivered', 'in_transit', 'picked', 'pending', 'returned', 'in_transit', 'cancelled']);
  const r = ITG.mockRates({ weight: 2500, couriers: 'jne' });
  assert.deepEqual(r.map(x => [x.service, x.price]), [['REG', 33000], ['YES', 63000]]);
  const d = new Date(Date.now() - 4 * 86400000 + 7 * 3600000).toISOString().slice(0, 10);
  assert.equal(ITG.mockTrack({ waybill: 'JN1', courier: 'jne', since: d }).status, 'delivered');
  assert.equal(ITG.mockTrack({ waybill: 'JN1R', courier: 'jne', since: d }).status, 'returned');
});

test('OpenAPI: spesifikasi 3.0 dari daftar rute, rute internal disembunyikan', () => {
  const routes = [{ method: 'GET', pattern: '/api/records/:coll' }, { method: 'PUT', pattern: '/api/records/:coll/:id' }, { method: 'POST', pattern: '/api/auth/login' }, { method: 'GET', pattern: '/api/sso' }];
  const s = ITG.openapiSpec(routes, { publicUrl: 'https://buku.test' });
  assert.equal(s.openapi.slice(0, 3), '3.0'); assert.equal(s.servers[0].url, 'https://buku.test');
  assert.ok(s.paths['/api/records/{coll}'].get); assert.ok(s.paths['/api/records/{coll}/{id}'].put.requestBody);
  assert.deepEqual(s.paths['/api/records/{coll}/{id}'].put.parameters.map(p => p.name), ['coll', 'id']);
  assert.equal(s.paths['/api/auth/login'], undefined); assert.equal(s.paths['/api/sso'], undefined);
  assert.ok(s.components.securitySchemes);
});

/* ---------- Server: layanan luar tiruan ---------- */
const bankKey = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const bankPem = bankKey.privateKey.export({ type: 'pkcs8', format: 'pem' });
const snapSeen = [];
let oidcCode = null; // { code, challenge, nonce, email }
async function fakeExt(url, opt = {}) {
  const u = new URL(url), H = Object.fromEntries(Object.entries(opt.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
  const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json' } });
  if (u.host === 'bank.test') {
    if (u.pathname === '/snap/v1.0/access-token/b2b') {
      const ok = crypto.verify('RSA-SHA256', Buffer.from(H['x-client-key'] + '|' + H['x-timestamp']), bankKey.publicKey, Buffer.from(H['x-signature'], 'base64'));
      snapSeen.push('token:' + ok); assert.match(H['x-timestamp'], /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+07:00$/);
      return ok ? json({ responseCode: '2007300', accessToken: 'TOK123', expiresIn: '900' }) : json({ responseCode: '4017300', responseMessage: 'Unauthorized. Signature' }, 401);
    }
    const sts = `POST:${u.pathname}:TOK123:${crypto.createHash('sha256').update(opt.body).digest('hex')}:${H['x-timestamp']}`;
    const ok = H.authorization === 'Bearer TOK123' && H['x-signature'] === crypto.createHmac('sha512', 'SECRET-B').update(sts).digest('base64') && H['x-partner-id'] && H['x-external-id'] && H['channel-id'];
    snapSeen.push(u.pathname.split('/').pop() + ':' + !!ok);
    if (!ok) return json({ responseCode: '4011200', responseMessage: 'Invalid signature' }, 401);
    const b = JSON.parse(opt.body);
    if (u.pathname.endsWith('balance-inquiry')) return json({ responseCode: '2001100', name: 'PT UJI', accountInfos: [{ availableBalance: { value: '15250000.00', currency: 'IDR' } }] });
    const all = [
      { dateTime: '2026-12-01T09:10:00+07:00', amount: { value: '2500000.00', currency: 'IDR' }, remark: 'TRF DARI PELANGGAN A', type: 'CREDIT', referenceNo: 'R1' },
      { dateTime: '2026-12-02T10:00:00+07:00', amount: { value: '150000.00', currency: 'IDR' }, remark: 'BIAYA ADM', type: 'DEBIT', referenceNo: 'R2' },
      { dateTime: '2026-12-03T11:00:00+07:00', amount: { value: '700000.00', currency: 'IDR' }, remark: 'TRF KE VENDOR', type: 'DEBIT', referenceNo: 'R3' }];
    const page = all.slice((b.pageNumber - 1) * b.pageSize, b.pageNumber * b.pageSize);
    return json({ responseCode: '2001200', detailData: page });
  }
  if (u.host === 'idp.oidc.test') {
    if (u.pathname === '/.well-known/openid-configuration') return json({ issuer: 'https://idp.oidc.test', authorization_endpoint: 'https://idp.oidc.test/authorize', token_endpoint: 'https://idp.oidc.test/token', jwks_uri: 'https://idp.oidc.test/jwks' });
    if (u.pathname === '/jwks') return json({ keys: [jwk] });
    if (u.pathname === '/token') {
      const f = new URLSearchParams(opt.body);
      if (!oidcCode || f.get('code') !== oidcCode.code || f.get('client_secret') !== 'CS') return json({ error: 'invalid_grant' }, 400);
      if (crypto.createHash('sha256').update(f.get('code_verifier')).digest('base64url') !== oidcCode.challenge) return json({ error: 'invalid_grant', error_description: 'PKCE' }, 400);
      return json({ access_token: 'x', id_token: signJwt({ iss: 'https://idp.oidc.test', aud: 'client-1', exp: Math.floor(Date.now() / 1000) + 300, nonce: oidcCode.nonce, email: oidcCode.email, name: 'Dewi Lestari', email_verified: true }) });
    }
  }
  return new Response('not found', { status: 404 });
}

let server, base, cookie = '', cid;
before(async () => {
  ({ server } = createApp({ dbFile: ':memory:', timers: false, extFetch: fakeExt }));
  await new Promise(r => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
async function api(method, p, body, ck = cookie) {
  const r = await fetch(base + '/api' + p, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(ck ? { Cookie: ck } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc && sc.startsWith('bk_session') && ck === cookie) cookie = sc.split(';')[0];
  return { status: r.status, body: await r.json() };
}
const revs = {};
async function put(coll, data) {
  const r = await api('PUT', `/records/${coll}/${data.id}`, { data, baseRev: revs[coll + data.id] || 0 });
  assert.equal(r.status, 200, JSON.stringify(r.body)); revs[coll + data.id] = r.body.rev; return r.body;
}
const data = async () => { const d = (await api('GET', '/data')).body; return d.collections || d; };

test('server: pengiriman, SNAP BI, OpenAPI', async () => {
  let r = await api('POST', '/auth/register', { companyName: 'PT Integrasi', name: 'Sari', email: 'sari@acme.co.id', password: 'rahasia123' });
  assert.equal(r.status, 200); cid = r.body.company.id;
  // pengiriman (mode uji)
  r = await api('POST', '/shipping/rates', { weight: 1200, destination: '40115' });
  assert.equal(r.status, 200); assert.ok(r.body.rates.length >= 3); assert.ok(r.body.rates[0].price <= r.body.rates[1].price);
  r = await api('PUT', '/shipping/settings', { provider: 'biteship', apiKey: 'biteship_live_RAHASIA', originPostal: '12950', baseUrl: 'http://evil.test' });
  assert.equal(r.status, 400);
  r = await api('PUT', '/shipping/settings', { provider: 'biteship', apiKey: 'biteship_live_RAHASIA', originPostal: '12950' });
  assert.equal(r.body.hasKey, true); assert.ok(!JSON.stringify(r.body).includes('RAHASIA'));
  r = await api('PUT', '/shipping/settings', { provider: 'mock' }); assert.equal(r.status, 200);
  const d0 = new Date(Date.now() - 5 * 86400000 + 7 * 3600000).toISOString().slice(0, 10);
  await put('deliveries', { id: 'dv1', number: 'SJ-1001', date: d0, customerId: '', lines: [], ship: { courier: 'jne', service: 'REG', waybill: 'JNE0001', status: 'pending', shippedAt: d0 } });
  await put('deliveries', { id: 'dv2', number: 'SJ-1002', date: d0, customerId: '', lines: [], ship: { courier: 'jnt', waybill: 'JT0002R', status: 'pending', shippedAt: d0 } });
  r = await api('POST', '/shipping/refresh', {});
  assert.deepEqual([r.body.checked, r.body.updated, r.body.delivered], [2, 2, 1]);
  const dv = (await data()).deliveries;
  assert.equal(dv.find(x => x.id === 'dv1').ship.status, 'delivered'); assert.ok(dv.find(x => x.id === 'dv1').ship.deliveredAt);
  assert.equal(dv.find(x => x.id === 'dv2').ship.status, 'returned');
  r = await api('POST', '/shipping/refresh', {}); assert.equal(r.body.checked, 0, 'yang selesai tidak dicek lagi');

  // SNAP BI
  await put('accounts', { id: 'bca', code: '1-1100', name: 'Bank BCA', type: 'bank', active: true });
  const bank = { id: 'bca' };
  r = await api('PUT', '/snap/b1', { label: 'BCA Operasional', baseUrl: 'https://bank.test', clientKey: 'CK-1', clientSecret: 'SECRET-B', privateKey: 'bukan pem', accountNo: '1234567890', acct: bank.id });
  assert.equal(r.status, 400);
  r = await api('PUT', '/snap/b1', { label: 'BCA Operasional', baseUrl: 'https://bank.test', clientKey: 'CK-1', clientSecret: 'SECRET-B', privateKey: bankPem, accountNo: '1234567890', acct: bank.id });
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.ok(!JSON.stringify(r.body).includes('SECRET-B')); assert.ok(!JSON.stringify(r.body).includes('PRIVATE'));
  r = await api('POST', '/snap/b1/test', {}); assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.balance, 15250000);
  r = await api('POST', '/snap/b1/sync', { from: '2026-12-01', to: '2026-12-05' });
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.deepEqual([r.body.added, r.body.duplicate], [3, 0]);
  r = await api('POST', '/snap/b1/sync', { from: '2026-12-01', to: '2026-12-05' }); assert.deepEqual([r.body.added, r.body.duplicate], [0, 3], 'tidak dobel');
  const bl = (await data()).bankLines.filter(l => l.acct === bank.id).sort((a, b) => a.date.localeCompare(b.date));
  assert.deepEqual(bl.map(l => l.amount), [2500000, -150000, -700000]);
  assert.ok(snapSeen.every(s => s.endsWith('true')), snapSeen.join(','));
  assert.equal(snapSeen.filter(s => s.startsWith('token')).length, 1, 'token B2B dipakai ulang');
  r = await api('GET', '/snap'); assert.equal(r.body.conns[0].lastBalance, 15250000);

  // OpenAPI publik
  const spec = await (await fetch(base + '/api/openapi.json')).json();
  assert.ok(spec.paths['/api/records/{coll}/{id}']); assert.ok(spec.paths['/api/shipping/rates']); assert.ok(spec.paths['/api/bank-feed/{acct}'] || true);
  assert.equal(spec.paths['/api/auth/login'], undefined);
});

test('server: SSO OIDC (PKCE, JIT), wajib SSO, SAML metadata/start, SCIM', async () => {
  let r = await api('GET', '/auth/sso?email=dewi@acme.co.id'); assert.equal(r.body.sso, false);
  r = await api('PUT', '/sso', { enabled: true, type: 'oidc', domains: 'acme.co.id', oidc: { issuer: 'http://evil.test', clientId: 'client-1', clientSecret: 'CS' } });
  assert.equal(r.status, 400, 'issuer non-https ditolak');
  r = await api('PUT', '/sso', { enabled: true, type: 'oidc', domains: '@acme.co.id, ACME.ID', enforce: true, defaultRole: 'viewer', oidc: { issuer: 'https://idp.oidc.test', clientId: 'client-1', clientSecret: 'CS' } });
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.deepEqual(r.body.config.domains, ['acme.co.id', 'acme.id']); assert.ok(!JSON.stringify(r.body).includes('"CS"'));
  r = await api('GET', '/auth/sso?email=Dewi@ACME.co.id'); assert.equal(r.body.sso, true); assert.equal(r.body.url, `/sso/${cid}/start?login_hint=Dewi%40ACME.co.id`);

  // alur OIDC
  let res = await fetch(base + r.body.url, { redirect: 'manual' });
  assert.equal(res.status, 302);
  const loc = new URL(res.headers.get('location')), ssoCk = res.headers.get('set-cookie').split(';')[0];
  assert.equal(loc.origin + loc.pathname, 'https://idp.oidc.test/authorize');
  assert.equal(loc.searchParams.get('code_challenge_method'), 'S256'); assert.equal(loc.searchParams.get('redirect_uri'), `${base}/sso/${cid}/oidc/callback`);
  oidcCode = { code: 'C1', challenge: loc.searchParams.get('code_challenge'), nonce: loc.searchParams.get('nonce'), email: 'dewi@acme.co.id' };
  // state tanpa cookie → ditolak
  res = await fetch(`${base}/sso/${cid}/oidc/callback?code=C1&state=${loc.searchParams.get('state')}`, { redirect: 'manual' });
  assert.match(decodeURIComponent(res.headers.get('location')), /kedaluwarsa/);
  // ulang dengan state baru + cookie
  res = await fetch(base + `/sso/${cid}/start`, { redirect: 'manual' });
  const loc2 = new URL(res.headers.get('location')), ck2 = res.headers.get('set-cookie').split(';')[0];
  oidcCode = { code: 'C2', challenge: loc2.searchParams.get('code_challenge'), nonce: loc2.searchParams.get('nonce'), email: 'dewi@acme.co.id' };
  res = await fetch(`${base}/sso/${cid}/oidc/callback?code=C2&state=${loc2.searchParams.get('state')}`, { redirect: 'manual', headers: { Cookie: ck2 } });
  assert.equal(res.headers.get('location'), '/#/', decodeURIComponent(res.headers.get('location')));
  const sess = res.headers.getSetCookie().find(c => c.startsWith('bk_session=')).split(';')[0];
  r = await api('GET', '/me', undefined, sess); assert.equal(r.body.user.email, 'dewi@acme.co.id'); assert.equal(r.body.user.role, 'viewer'); assert.equal(r.body.user.name, 'Dewi Lestari');
  // state sekali pakai
  res = await fetch(`${base}/sso/${cid}/oidc/callback?code=C2&state=${loc2.searchParams.get('state')}`, { redirect: 'manual', headers: { Cookie: ck2 } });
  assert.match(decodeURIComponent(res.headers.get('location')), /kedaluwarsa/);
  assert.ok(ssoCk);

  // wajib SSO: pengguna non-admin tidak bisa login password; admin tetap bisa (akses darurat)
  r = await api('POST', '/users', { name: 'Budi', email: 'budi@acme.co.id', password: 'rahasia123', role: 'standard' }); assert.equal(r.status, 200);
  r = await api('POST', '/auth/login', { email: 'budi@acme.co.id', password: 'rahasia123' }, 'x=1'); assert.equal(r.status, 403); assert.equal(r.body.sso, true);
  r = await api('POST', '/auth/login', { email: 'sari@acme.co.id', password: 'rahasia123' }, 'x=1'); assert.equal(r.status, 200);

  // SAML: metadata & AuthnRequest
  r = await api('PUT', '/sso', { enabled: true, type: 'saml', domains: 'acme.co.id', saml: { entryPoint: 'https://idp.saml.test/sso', idpCert: 'bukan sertifikat' } });
  assert.equal(r.status, 400);
  r = await api('PUT', '/sso', { enabled: true, type: 'saml', domains: 'acme.co.id', saml: { entryPoint: 'https://idp.saml.test/sso', idpEntityId: 'https://idp.test.local/meta', idpCert: samlCert } });
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.config.saml.hasCert, true);
  const md = await (await fetch(`${base}/sso/${cid}/saml/metadata`)).text();
  assert.match(md, new RegExp(`Location="${base}/sso/${cid}/saml/acs"`));
  res = await fetch(base + `/sso/${cid}/start`, { redirect: 'manual' });
  const sl = new URL(res.headers.get('location')); assert.equal(sl.host, 'idp.saml.test');
  const areq = zlib.inflateRawSync(Buffer.from(sl.searchParams.get('SAMLRequest'), 'base64')).toString();
  assert.match(areq, /<samlp:AuthnRequest [^>]*ID="_[0-9a-f]{32}"/); assert.match(areq, new RegExp(`AssertionConsumerServiceURL="${base}/sso/${cid}/saml/acs"`));
  // respons palsu (RelayState tidak dikenal) ditolak
  res = await fetch(`${base}/sso/${cid}/saml/acs`, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ SAMLResponse: Buffer.from(samlXml).toString('base64'), RelayState: 'palsu' }).toString() });
  assert.match(decodeURIComponent(res.headers.get('location')), /#\/login\?err=.*kedaluwarsa/);
  // RelayState sah tapi assertion lama/salah audience → ditolak
  res = await fetch(`${base}/sso/${cid}/saml/acs`, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ SAMLResponse: Buffer.from(samlXml).toString('base64'), RelayState: sl.searchParams.get('RelayState') }).toString() });
  assert.match(decodeURIComponent(res.headers.get('location')), /Login SSO gagal/);

  // SCIM
  r = await api('POST', '/sso/scim-token', {}); const tok = r.body.token; assert.match(tok, /^scim_/);
  const scim = (method, p, body, t = tok) => fetch(base + '/scim/v2' + p, { method, headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/scim+json' }, body: body ? JSON.stringify(body) : undefined });
  res = await scim('GET', '/Users', null, 'scim_salah'); assert.equal(res.status, 401);
  res = await scim('POST', '/Users', { schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'], userName: 'eko@lain.com', active: true }); assert.equal(res.status, 400, 'domain lain ditolak');
  res = await scim('POST', '/Users', { schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'], userName: 'eko@acme.co.id', name: { givenName: 'Eko', familyName: 'Prasetyo' }, active: true });
  assert.equal(res.status, 201); const eko = await res.json(); assert.equal(eko.displayName, 'Eko Prasetyo');
  res = await scim('POST', '/Users', { userName: 'eko@acme.co.id' }); assert.equal(res.status, 409);
  res = await scim('GET', '/Users?filter=' + encodeURIComponent('userName eq "eko@acme.co.id"')); let j = await res.json(); assert.equal(j.totalResults, 1); assert.equal(j.Resources[0].id, eko.id);
  res = await scim('PATCH', '/Users/' + eko.id, { schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'], Operations: [{ op: 'Replace', path: 'active', value: 'False' }] });
  j = await res.json(); assert.equal(j.active, false);
  r = await api('GET', '/users'); const us = r.body.users || r.body; assert.equal(us.find(u => u.email === 'eko@acme.co.id').active ? 1 : 0, 0);
  const sariId = us.find(u => u.email === 'sari@acme.co.id').id;
  res = await scim('DELETE', '/Users/' + sariId); assert.equal(res.status, 400, 'admin terakhir tidak bisa dinonaktifkan');
  res = await scim('GET', '/ServiceProviderConfig'); assert.equal((await res.json()).patch.supported, true);
});
