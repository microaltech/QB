'use strict';
/* =========================================================
   Batch AC (server): Single Sign-On perusahaan + provisioning
   - OpenID Connect (alur kode + PKCE, verifikasi id_token via JWKS: RS256/ES256)
   - SAML 2.0 (SP-initiated, HTTP-Redirect → HTTP-POST; verifikasi XML-DSig dengan
     exclusive C14N, anti signature-wrapping: data hanya dibaca dari elemen yang ditandatangani)
   - SCIM 2.0 /scim/v2/Users untuk membuat/menonaktifkan pengguna dari IdP (Okta, Azure AD/Entra, Google, JumpCloud)
   - Pemetaan domain email → perusahaan; opsi "wajib SSO" untuk pengguna non-admin
   ========================================================= */
const crypto = require('node:crypto');
const zlib = require('node:zlib');

/* ---------- Parser XML minimal (tanpa DTD/entitas eksternal) ---------- */
const ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const decodeEnt = s => s.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e]);
function parseXml(src) {
  src = String(src).replace(/\r\n?/g, '\n');
  if (/<!DOCTYPE|<!ENTITY/i.test(src)) throw new Error('DTD tidak diizinkan');
  const root = { type: 'doc', children: [] }; let cur = root, i = 0;
  const err = m => { throw new Error('XML tidak valid: ' + m); };
  while (i < src.length) {
    if (src[i] !== '<') { const j = src.indexOf('<', i); const t = src.slice(i, j < 0 ? src.length : j); if (cur !== root) cur.children.push({ type: 'text', text: decodeEnt(t), parent: cur }); else if (t.trim()) err('teks di luar elemen'); i = j < 0 ? src.length : j; continue; }
    if (src.startsWith('<?', i)) { const j = src.indexOf('?>', i); if (j < 0) err('PI'); i = j + 2; continue; }
    if (src.startsWith('<!--', i)) { const j = src.indexOf('-->', i); if (j < 0) err('komentar'); i = j + 3; continue; }
    if (src.startsWith('<![CDATA[', i)) { const j = src.indexOf(']]>', i); if (j < 0) err('CDATA'); cur.children.push({ type: 'text', text: src.slice(i + 9, j), parent: cur }); i = j + 3; continue; }
    if (src[i + 1] === '/') { const j = src.indexOf('>', i); const name = src.slice(i + 2, j).trim(); if (cur.name !== name) err('tag penutup ' + name); cur = cur.parent; i = j + 1; continue; }
    const m = /^<([A-Za-z_][\w.:-]*)/.exec(src.slice(i, i + 200)); if (!m) err('tag');
    const el = { type: 'el', name: m[1], attrs: [], children: [], parent: cur }; i += m[0].length;
    for (;;) {
      while (/\s/.test(src[i])) i++;
      if (src[i] === '/' && src[i + 1] === '>') { i += 2; cur.children.push(el); break; }
      if (src[i] === '>') { i++; cur.children.push(el); cur = el; break; }
      const a = /^([A-Za-z_][\w.:-]*)\s*=\s*("([^"]*)"|'([^']*)')/.exec(src.slice(i, i + 100000)); if (!a) err('atribut');
      const val = decodeEnt((a[3] ?? a[4]).replace(/[\t\n]/g, ' '));
      if (el.attrs.some(x => x[0] === a[1])) err('atribut ganda');
      el.attrs.push([a[1], val]); i += a[0].length;
    }
  }
  if (cur !== root) err('elemen tidak ditutup');
  const els = root.children.filter(c => c.type === 'el'); if (els.length !== 1) err('harus satu elemen akar');
  return els[0];
}
const local = n => n.includes(':') ? n.slice(n.indexOf(':') + 1) : n;
const prefixOf = n => n.includes(':') ? n.slice(0, n.indexOf(':')) : '';
const attr = (el, n) => (el.attrs.find(a => a[0] === n) || [])[1];
function nsLookup(el, p) { for (let e = el; e && e.type === 'el'; e = e.parent) { const v = attr(e, p ? 'xmlns:' + p : 'xmlns'); if (v !== undefined) return v; } return p === 'xml' ? 'http://www.w3.org/XML/1998/namespace' : p ? undefined : ''; }
const nsOf = el => nsLookup(el, prefixOf(el.name));
const NS = { ds: 'http://www.w3.org/2000/09/xmldsig#', samlp: 'urn:oasis:names:tc:SAML:2.0:protocol', saml: 'urn:oasis:names:tc:SAML:2.0:assertion' };
const kids = (el, ns, name) => el.children.filter(c => c.type === 'el' && local(c.name) === name && (!ns || nsOf(c) === ns));
const kid = (el, ns, name) => kids(el, ns, name)[0];
function all(el, ns, name, out = []) { for (const c of el.children) if (c.type === 'el') { if (local(c.name) === name && (!ns || nsOf(c) === ns)) out.push(c); all(c, ns, name, out); } return out; }
const textOf = el => el ? el.children.map(c => c.type === 'text' ? c.text : textOf(c)).join('') : '';

/* ---------- Exclusive XML Canonicalization 1.0 (tanpa komentar) ---------- */
const escText = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '&#xD;');
const escAttr = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;').replace(/\t/g, '&#x9;').replace(/\n/g, '&#xA;').replace(/\r/g, '&#xD;');
function excC14n(el, { exclude = null, inclusive = [] } = {}) {
  const walk = (e, rendered) => {
    if (e === exclude) return '';
    const used = new Set([prefixOf(e.name)]);
    for (const [n] of e.attrs) if (!n.startsWith('xmlns') && n.includes(':')) { const p = prefixOf(n); if (p !== 'xml') used.add(p); }
    for (const p of inclusive) if (nsLookup(e, p === '#default' ? '' : p) !== undefined) used.add(p === '#default' ? '' : p);
    const next = new Map(rendered), decls = [];
    for (const p of used) {
      const uri = nsLookup(e, p);
      if (p === '') { const prev = rendered.has('') ? rendered.get('') : ''; if ((uri || '') !== prev) { decls.push(['', uri || '']); next.set('', uri || ''); } continue; }
      if (uri === undefined) throw new Error('prefix tidak dikenal: ' + p);
      if (rendered.get(p) !== uri) { decls.push([p, uri]); next.set(p, uri); }
    }
    decls.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    const at = e.attrs.filter(([n]) => n !== 'xmlns' && !n.startsWith('xmlns:')).map(([n, v]) => ({ n, v, ns: n.includes(':') ? nsLookup(e, prefixOf(n)) || '' : '', l: local(n) }))
      .sort((a, b) => a.ns === b.ns ? (a.l < b.l ? -1 : a.l > b.l ? 1 : 0) : a.ns < b.ns ? -1 : 1);
    let s = '<' + e.name + decls.map(([p, u]) => ` ${p ? 'xmlns:' + p : 'xmlns'}="${escAttr(u)}"`).join('') + at.map(a => ` ${a.n}="${escAttr(a.v)}"`).join('') + '>';
    for (const c of e.children) s += c.type === 'text' ? escText(c.text) : walk(c, next);
    return s + '</' + e.name + '>';
  };
  return walk(el, new Map());
}

/* ---------- Verifikasi tanda tangan SAML ---------- */
const ALG = { 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256': 'RSA-SHA256', 'http://www.w3.org/2000/09/xmldsig#rsa-sha1': 'RSA-SHA1', 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha512': 'RSA-SHA512' };
const DIG = { 'http://www.w3.org/2001/04/xmlenc#sha256': 'sha256', 'http://www.w3.org/2000/09/xmldsig#sha1': 'sha1', 'http://www.w3.org/2001/04/xmlenc#sha512': 'sha512' };
const EXC = 'http://www.w3.org/2001/10/xml-exc-c14n#', ENV = 'http://www.w3.org/2000/09/xmldsig#enveloped-signature';
function pemKey(cert) {
  const s = String(cert || '').trim();
  if (/-----BEGIN/.test(s)) return crypto.createPublicKey(s);
  return crypto.createPublicKey('-----BEGIN CERTIFICATE-----\n' + s.replace(/\s+/g, '').match(/.{1,64}/g).join('\n') + '\n-----END CERTIFICATE-----\n');
}
/* Verifikasi satu <ds:Signature> yang merupakan anak langsung `owner`; referensi harus menunjuk `owner` sendiri */
function verifySig(owner, sig, key) {
  const si = kid(sig, NS.ds, 'SignedInfo'); if (!si) throw new Error('SignedInfo tidak ada');
  const cm = attr(kid(si, NS.ds, 'CanonicalizationMethod') || { attrs: [] }, 'Algorithm'); if (cm !== EXC) throw new Error('Metode kanonikalisasi tidak didukung: ' + cm);
  const alg = ALG[attr(kid(si, NS.ds, 'SignatureMethod') || { attrs: [] }, 'Algorithm')]; if (!alg) throw new Error('Algoritma tanda tangan tidak didukung');
  const refs = kids(si, NS.ds, 'Reference'); if (refs.length !== 1) throw new Error('Harus tepat satu Reference');
  const ref = refs[0], uri = attr(ref, 'URI') || '', id = attr(owner, 'ID');
  if (!id || uri !== '#' + id) throw new Error('Reference tidak menunjuk elemen yang ditandatangani');
  const tr = kids(kid(ref, NS.ds, 'Transforms') || { children: [] }, NS.ds, 'Transform').map(t => attr(t, 'Algorithm'));
  if (tr.some(a => a !== ENV && a !== EXC) || !tr.includes(ENV)) throw new Error('Transform tidak didukung');
  const incl = (() => { const t = kids(kid(ref, NS.ds, 'Transforms'), NS.ds, 'Transform').find(t => attr(t, 'Algorithm') === EXC); const ip = t && t.children.find(c => c.type === 'el' && local(c.name) === 'InclusiveNamespaces'); return ip ? (attr(ip, 'PrefixList') || '').split(/\s+/).filter(Boolean) : []; })();
  const dg = DIG[attr(kid(ref, NS.ds, 'DigestMethod') || { attrs: [] }, 'Algorithm')]; if (!dg) throw new Error('Algoritma digest tidak didukung');
  const digest = crypto.createHash(dg).update(excC14n(owner, { exclude: sig, inclusive: incl })).digest('base64');
  if (digest !== textOf(kid(ref, NS.ds, 'DigestValue')).replace(/\s/g, '')) throw new Error('Digest tidak cocok (isi dokumen berubah)');
  const siIncl = (() => { const c = kid(si, NS.ds, 'CanonicalizationMethod'); const ip = c.children.find(x => x.type === 'el' && local(x.name) === 'InclusiveNamespaces'); return ip ? (attr(ip, 'PrefixList') || '').split(/\s+/).filter(Boolean) : []; })();
  const ok = crypto.verify(alg, Buffer.from(excC14n(si, { inclusive: siIncl })), key, Buffer.from(textOf(kid(sig, NS.ds, 'SignatureValue')).replace(/\s/g, ''), 'base64'));
  if (!ok) throw new Error('Tanda tangan tidak valid');
}
/* Validasi SAMLResponse; kembalikan identitas pengguna. Hanya membaca data dari Assertion yang terlindungi tanda tangan */
function samlValidate(xml, { cert, audience, acs, idpEntityId, inResponseTo, now = Date.now(), skewMs = 180000 }) {
  const resp = parseXml(xml);
  if (local(resp.name) !== 'Response' || nsOf(resp) !== NS.samlp) throw new Error('Bukan SAML Response');
  if (all(resp, NS.saml, 'EncryptedAssertion').length) throw new Error('Assertion terenkripsi belum didukung — matikan enkripsi assertion di IdP');
  const status = attr(kid(kid(resp, NS.samlp, 'Status') || { children: [] }, NS.samlp, 'StatusCode') || { attrs: [] }, 'Value');
  if (status !== 'urn:oasis:names:tc:SAML:2.0:status:Success') throw new Error('IdP menolak login: ' + (status || 'status kosong'));
  const assertions = all(resp, NS.saml, 'Assertion'); if (assertions.length !== 1) throw new Error('Harus tepat satu Assertion');
  const as = assertions[0]; if (as.parent !== resp) throw new Error('Assertion tidak berada langsung di Response');
  const key = pemKey(cert);
  const aSig = kids(as, NS.ds, 'Signature'), rSig = kids(resp, NS.ds, 'Signature');
  if (aSig.length > 1 || rSig.length > 1) throw new Error('Tanda tangan ganda');
  if (!aSig.length && !rSig.length) throw new Error('Respons tidak ditandatangani');
  if (aSig.length) verifySig(as, aSig[0], key);
  if (rSig.length) verifySig(resp, rSig[0], key);
  if (all(resp, NS.ds, 'Signature').length !== aSig.length + rSig.length) throw new Error('Tanda tangan di posisi tidak terduga');
  const iss = textOf(kid(as, NS.saml, 'Issuer')).trim();
  if (idpEntityId && iss !== idpEntityId) throw new Error('Issuer tidak cocok');
  const cond = kid(as, NS.saml, 'Conditions');
  if (cond) {
    const nb = attr(cond, 'NotBefore'), na = attr(cond, 'NotOnOrAfter');
    if (nb && now + skewMs < Date.parse(nb)) throw new Error('Assertion belum berlaku');
    if (na && now - skewMs >= Date.parse(na)) throw new Error('Assertion kedaluwarsa');
    const auds = all(cond, NS.saml, 'Audience').map(a => textOf(a).trim());
    if (audience && auds.length && !auds.includes(audience)) throw new Error('Audience tidak cocok');
  }
  const subj = kid(as, NS.saml, 'Subject'); if (!subj) throw new Error('Subject tidak ada');
  const scd = all(subj, NS.saml, 'SubjectConfirmationData')[0];
  if (scd) {
    const na = attr(scd, 'NotOnOrAfter'); if (na && now - skewMs >= Date.parse(na)) throw new Error('Konfirmasi subjek kedaluwarsa');
    if (acs && attr(scd, 'Recipient') && attr(scd, 'Recipient') !== acs) throw new Error('Recipient tidak cocok');
    const irt = attr(scd, 'InResponseTo'); if (inResponseTo !== undefined && irt && irt !== inResponseTo) throw new Error('InResponseTo tidak cocok');
  }
  const nameId = textOf(kid(subj, NS.saml, 'NameID')).trim();
  const attrsOut = {};
  for (const a of all(as, NS.saml, 'Attribute')) attrsOut[attr(a, 'Name')] = kids(a, NS.saml, 'AttributeValue').map(v => textOf(v).trim());
  const pick = (...ks) => { for (const k of ks) for (const [n, v] of Object.entries(attrsOut)) if (n.toLowerCase() === k.toLowerCase() || n.toLowerCase().endsWith('/' + k.toLowerCase())) if (v[0]) return v[0]; return ''; };
  const email = (pick('email', 'emailaddress', 'mail', 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress') || (/@/.test(nameId) ? nameId : '')).toLowerCase();
  const name = pick('name', 'displayName', 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name') || [pick('givenName', 'firstName'), pick('surname', 'sn', 'lastName')].filter(Boolean).join(' ');
  return { email, name, nameId, issuer: iss, inResponseTo: scd ? attr(scd, 'InResponseTo') : undefined };
}

/* ---------- OIDC: verifikasi JWT dengan JWKS ---------- */
const b64u = s => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
function verifyJwt(token, jwks, { iss, aud, nonce, now = Date.now(), skewMs = 120000 }) {
  const [h, p, s] = String(token).split('.'); if (!s) throw new Error('id_token tidak valid');
  const head = JSON.parse(b64u(h)), claims = JSON.parse(b64u(p));
  const alg = { RS256: ['RSA-SHA256', {}], RS384: ['RSA-SHA384', {}], RS512: ['RSA-SHA512', {}], ES256: ['SHA256', { dsaEncoding: 'ieee-p1363' }], PS256: ['RSA-SHA256', { padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }] }[head.alg];
  if (!alg) throw new Error('Algoritma id_token tidak didukung: ' + head.alg);
  const keys = (jwks.keys || []).filter(k => (!head.kid || k.kid === head.kid) && (!k.use || k.use === 'sig'));
  if (!keys.length) throw new Error('Kunci penanda tangan (kid) tidak ditemukan di JWKS');
  const ok = keys.some(k => { try { return crypto.verify(alg[0], Buffer.from(h + '.' + p), { key: crypto.createPublicKey({ key: k, format: 'jwk' }), ...alg[1] }, b64u(s)); } catch (_) { return false; } });
  if (!ok) throw new Error('Tanda tangan id_token tidak valid');
  if (iss && claims.iss !== iss) throw new Error('Issuer tidak cocok');
  const auds = Array.isArray(claims.aud) ? claims.aud : [claims.aud]; if (!auds.includes(aud)) throw new Error('Audience tidak cocok');
  if (!(claims.exp * 1000 > now - skewMs)) throw new Error('id_token kedaluwarsa');
  if (claims.nbf && claims.nbf * 1000 > now + skewMs) throw new Error('id_token belum berlaku');
  if (nonce !== undefined && claims.nonce !== nonce) throw new Error('Nonce tidak cocok');
  return claims;
}

function init(X) {
  const { db, on, needRole, bad, HttpError, now, audit, kvGet, kvSet, A, EXT, publicUrl, cookieSecure, trustProxy } = X;
  const fetchImpl = X.fetch || globalThis.fetch;
  const baseUrl = req => publicUrl || `${req.headers['x-forwarded-proto'] && trustProxy ? req.headers['x-forwarded-proto'] : 'http'}://${req.headers.host}`;
  const cfgOf = cid => kvGet(cid, 'sso') || null;
  const domainOf = email => String(email || '').toLowerCase().split('@')[1] || '';
  function companyForDomain(dom) {
    if (!dom) return null;
    for (const r of db.prepare(`SELECT company_id, v FROM company_kv WHERE k = 'sso'`).all()) { const c = JSON.parse(r.v); if (c.enabled && (c.domains || []).includes(dom)) return { cid: r.company_id, cfg: c }; }
    return null;
  }
  /* Dipakai login password: pengguna non-admin pada domain wajib-SSO harus lewat SSO */
  function passwordBlocked(u) {
    const m = companyForDomain(domainOf(u.email));
    return !!(m && m.cid === u.company_id && m.cfg.enforce && u.role !== 'admin');
  }
  const pub = c => c ? { enabled: !!c.enabled, type: c.type || 'oidc', domains: c.domains || [], enforce: !!c.enforce, jit: c.jit !== false, defaultRole: c.defaultRole || 'standard',
    oidc: { issuer: c.oidc?.issuer || '', clientId: c.oidc?.clientId || '', authUrl: c.oidc?.authUrl || '', tokenUrl: c.oidc?.tokenUrl || '', jwksUrl: c.oidc?.jwksUrl || '', hasSecret: !!c.oidc?.clientSecret },
    saml: { entryPoint: c.saml?.entryPoint || '', idpEntityId: c.saml?.idpEntityId || '', hasCert: !!c.saml?.idpCert }, scim: !!c.scimHash, scimPrefix: c.scimPrefix || '' } : { enabled: false, type: 'oidc', domains: [], enforce: false, jit: true, defaultRole: 'standard', oidc: {}, saml: {}, scim: false };
  const spInfo = (req, cid) => ({ entityId: baseUrl(req) + '/sso/' + cid + '/saml/metadata', acs: baseUrl(req) + '/sso/' + cid + '/saml/acs', oidcRedirect: baseUrl(req) + '/sso/' + cid + '/oidc/callback', scimBase: baseUrl(req) + '/scim/v2' });

  on('GET', '/api/sso', true, ({ user, req }) => { needRole(user, 'admin'); if (user.apiKey) throw new HttpError(403, 'Tidak tersedia untuk API key'); return { config: pub(cfgOf(user.company_id)), sp: spInfo(req, user.company_id) }; });
  on('PUT', '/api/sso', true, ({ user, body }) => {
    needRole(user, 'admin'); if (user.apiKey) throw new HttpError(403, 'Tidak tersedia untuk API key');
    const cur = cfgOf(user.company_id) || {}, type = body.type === 'saml' ? 'saml' : 'oidc';
    const domains = [...new Set((Array.isArray(body.domains) ? body.domains : String(body.domains || '').split(/[\s,;]+/)).map(d => String(d).trim().toLowerCase().replace(/^@/, '')).filter(d => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d)))];
    if (body.enabled && !domains.length) throw bad('Isi minimal satu domain email');
    const own = db.prepare('SELECT email FROM users WHERE id = ?').get(user.id)?.email || '';
    for (const d of domains) { const m = companyForDomain(d); if (m && m.cid !== user.company_id) throw bad(`Domain ${d} sudah dipakai SSO perusahaan lain`); }
    if (body.enabled && domains.length && !db.prepare('SELECT 1 FROM users WHERE company_id = ? AND email LIKE ? LIMIT 1').get(user.company_id, '%@' + domains[0]) && !domains.includes(domainOf(own))) { /* boleh: pengguna baru dibuat lewat JIT/SCIM */ }
    const o = body.oidc || {}, s = body.saml || {};
    const httpsOk = u => !u || /^https:\/\//.test(u) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(u);
    for (const u of [o.issuer, o.authUrl, o.tokenUrl, o.jwksUrl, s.entryPoint]) if (!httpsOk(u)) throw bad('Alamat IdP harus https: ' + u);
    const next = { enabled: !!body.enabled, type, domains, enforce: !!body.enforce, jit: body.jit !== false, defaultRole: ['standard', 'viewer'].includes(body.defaultRole) ? body.defaultRole : 'standard',
      oidc: { issuer: String(o.issuer || '').replace(/\/$/, ''), clientId: String(o.clientId || ''), clientSecret: o.clientSecret ? String(o.clientSecret) : cur.oidc?.clientSecret || '', authUrl: String(o.authUrl || ''), tokenUrl: String(o.tokenUrl || ''), jwksUrl: String(o.jwksUrl || '') },
      saml: { entryPoint: String(s.entryPoint || ''), idpEntityId: String(s.idpEntityId || ''), idpCert: s.idpCert ? String(s.idpCert).trim() : cur.saml?.idpCert || '' }, scimHash: cur.scimHash || '', scimPrefix: cur.scimPrefix || '' };
    if (next.enabled && type === 'oidc' && (!next.oidc.issuer || !next.oidc.clientId || !next.oidc.clientSecret)) throw bad('Isi Issuer, Client ID, dan Client Secret OIDC');
    if (next.enabled && type === 'saml') { if (!next.saml.entryPoint || !next.saml.idpCert) throw bad('Isi SSO URL dan sertifikat IdP'); try { pemKey(next.saml.idpCert); } catch (_) { throw bad('Sertifikat IdP tidak valid'); } }
    kvSet(user.company_id, 'sso', next); audit(user, 'settings', null, null, `SSO ${type.toUpperCase()} ${next.enabled ? 'aktif' : 'nonaktif'} untuk ${domains.join(', ') || '-'}${next.enforce ? ' (wajib)' : ''}`);
    return { config: pub(next) };
  });
  on('POST', '/api/sso/scim-token', true, ({ user }) => {
    needRole(user, 'admin'); if (user.apiKey) throw new HttpError(403, 'Tidak tersedia untuk API key');
    const c = cfgOf(user.company_id) || pub(null), token = 'scim_' + crypto.randomBytes(24).toString('base64url');
    kvSet(user.company_id, 'sso', { ...c, scimHash: crypto.createHash('sha256').update(token).digest('hex'), scimPrefix: token.slice(0, 9) });
    audit(user, 'settings', null, null, 'Token SCIM dibuat ulang');
    return { token };
  });
  on('GET', '/api/auth/sso', false, ({ query }) => {
    const email = String(query.get('email') || '').trim(), m = companyForDomain(domainOf(email));
    if (!m) return { sso: false };
    return { sso: true, type: m.cfg.type, enforce: !!m.cfg.enforce, url: `/sso/${m.cid}/start?login_hint=${encodeURIComponent(email)}` };
  });

  /* ---------- Alur login ---------- */
  const states = new Map(), sweep = () => { const t = Date.now(); for (const [k, v] of states) if (v.exp < t) states.delete(k); };
  const redirect = (res, loc, cookie) => { res.writeHead(302, { Location: loc, 'Cache-Control': 'no-store', ...(cookie ? { 'Set-Cookie': cookie } : {}) }); res.end(); };
  const fail = (res, msg) => redirect(res, '/#/login?err=' + encodeURIComponent(msg));
  const discCache = new Map(), jwksCache = new Map();
  async function oidcMeta(o) {
    if (o.authUrl && o.tokenUrl && o.jwksUrl) return { authorization_endpoint: o.authUrl, token_endpoint: o.tokenUrl, jwks_uri: o.jwksUrl, issuer: o.issuer };
    const c = discCache.get(o.issuer); if (c && c.exp > Date.now()) return c.v;
    const r = await fetchImpl(o.issuer + '/.well-known/openid-configuration'); if (!r.ok) throw new Error('Discovery OIDC gagal (' + r.status + ')');
    const v = await r.json(); discCache.set(o.issuer, { v, exp: Date.now() + 3600000 }); return { ...v, authorization_endpoint: o.authUrl || v.authorization_endpoint, token_endpoint: o.tokenUrl || v.token_endpoint, jwks_uri: o.jwksUrl || v.jwks_uri };
  }
  async function jwks(uri, force) {
    const c = jwksCache.get(uri); if (c && c.exp > Date.now() && !force) return c.v;
    const r = await fetchImpl(uri); if (!r.ok) throw new Error('JWKS gagal diambil'); const v = await r.json(); jwksCache.set(uri, { v, exp: Date.now() + 3600000 }); return v;
  }
  function loginUser(req, res, cid, cfg, { email, name, via }) {
    email = String(email || '').trim().toLowerCase();
    if (!email || !(cfg.domains || []).includes(domainOf(email))) throw new Error(`Email ${email || '(kosong)'} tidak termasuk domain SSO perusahaan`);
    let u = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (u && u.company_id !== cid) throw new Error('Akun ini terdaftar di perusahaan lain');
    if (!u) {
      if (!cfg.jit) throw new Error(`Akun ${email} belum terdaftar. Minta admin menambahkan Anda atau aktifkan provisioning.`);
      const id = A.newId();
      db.prepare('INSERT INTO users (id, company_id, email, name, pass_hash, role, created_at) VALUES (?,?,?,?,?,?,?)').run(id, cid, email, String(name || email.split('@')[0]).slice(0, 120), A.hashPassword(crypto.randomBytes(24).toString('hex')), cfg.defaultRole || 'standard', now());
      u = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
      audit(u, 'user_create', 'users', id, `${u.name} <${email}> dibuat otomatis lewat SSO`);
    }
    if (!u.active) throw new Error('Akun Anda dinonaktifkan. Hubungi admin perusahaan.');
    EXT.checkIp(u.company_id, EXT.clientIp(req));
    const s = A.createSession(db, u.id);
    EXT.sessionMeta(s.token, req, via);
    db.prepare('UPDATE users SET last_login = ? WHERE id = ?').run(now(), u.id);
    audit(u, 'login', null, null, 'Masuk dengan SSO ' + via.toUpperCase());
    return A.sessionCookie(s.token, s.expires, cookieSecure);
  }
  const readForm = req => new Promise((ok, no) => { const ch = []; let n = 0; req.on('data', c => { n += c.length; if (n > 2e6) { no(new Error('terlalu besar')); req.destroy(); } else ch.push(c); }); req.on('end', () => ok(Buffer.concat(ch).toString())); req.on('error', no); });
  const readJson = async req => { const t = await readForm(req); return t ? JSON.parse(t) : {}; };

  /* ---------- SCIM 2.0 ---------- */
  const SCIM_USER = 'urn:ietf:params:scim:schemas:core:2.0:User';
  function scimAuth(req) {
    const m = String(req.headers.authorization || '').match(/^Bearer\s+(scim_[\w-]+)$/); if (!m) return null;
    const h = crypto.createHash('sha256').update(m[1]).digest('hex');
    for (const r of db.prepare(`SELECT company_id, v FROM company_kv WHERE k = 'sso'`).all()) { const c = JSON.parse(r.v); if (c.scimHash && crypto.timingSafeEqual(Buffer.from(c.scimHash), Buffer.from(h))) return { cid: r.company_id, cfg: c }; }
    return null;
  }
  const scimOut = (u, base) => ({ schemas: [SCIM_USER], id: u.id, userName: u.email, active: !!u.active, displayName: u.name, name: { formatted: u.name }, emails: [{ value: u.email, primary: true, type: 'work' }], meta: { resourceType: 'User', created: u.created_at, location: base + '/Users/' + u.id } });
  const scimErr = (res, status, detail) => { res.writeHead(status, { 'Content-Type': 'application/scim+json' }); res.end(JSON.stringify({ schemas: ['urn:ietf:params:scim:api:messages:2.0:Error'], status: String(status), detail })); };
  const scimSend = (res, status, obj) => { res.writeHead(status, { 'Content-Type': 'application/scim+json', 'Cache-Control': 'no-store' }); res.end(obj === undefined ? '' : JSON.stringify(obj)); };
  const sysActor = cid => ({ id: 'scim', company_id: cid, name: 'Provisioning SCIM', email: '', role: 'admin' });
  async function scim(req, res, url) {
    const auth = scimAuth(req); if (!auth) return scimErr(res, 401, 'Token SCIM tidak valid');
    const { cid, cfg } = auth, base = baseUrl(req) + '/scim/v2', p = url.pathname.replace(/^\/scim\/v2/, '');
    if (p === '/ServiceProviderConfig') return scimSend(res, 200, { schemas: ['urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig'], patch: { supported: true }, bulk: { supported: false }, filter: { supported: true, maxResults: 200 }, changePassword: { supported: false }, sort: { supported: false }, etag: { supported: false }, authenticationSchemes: [{ type: 'oauthbearertoken', name: 'Bearer token', description: 'Token SCIM BukuKas' }] });
    const m = p.match(/^\/Users(?:\/([^/]+))?$/); if (!m) return scimErr(res, 404, 'Tidak ditemukan');
    const id = m[1] ? decodeURIComponent(m[1]) : null;
    const getU = () => db.prepare('SELECT * FROM users WHERE id = ? AND company_id = ?').get(id, cid);
    const setActive = (u, active) => {
      if (u.role === 'admin' && !active) { const n = db.prepare(`SELECT COUNT(*) AS n FROM users WHERE company_id = ? AND role = 'admin' AND active = 1`).get(cid).n; if (n <= 1) throw Object.assign(new Error('Harus ada minimal satu admin aktif'), { status: 400 }); }
      db.prepare('UPDATE users SET active = ? WHERE id = ?').run(active ? 1 : 0, u.id); if (!active) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
      audit(sysActor(cid), 'user_update', 'users', u.id, `${u.name}: ${active ? 'diaktifkan' : 'dinonaktifkan'} lewat SCIM`);
    };
    try {
      if (req.method === 'GET' && !id) {
        const f = url.searchParams.get('filter') || '', fm = f.match(/^\s*userName\s+eq\s+"([^"]+)"\s*$/i);
        if (f && !fm) return scimErr(res, 400, 'Filter yang didukung: userName eq "..."');
        const list = fm ? db.prepare('SELECT * FROM users WHERE company_id = ? AND email = ?').all(cid, fm[1]) : db.prepare('SELECT * FROM users WHERE company_id = ? ORDER BY created_at').all(cid);
        const start = Math.max(1, +url.searchParams.get('startIndex') || 1), count = Math.min(200, +url.searchParams.get('count') || 100), page = list.slice(start - 1, start - 1 + count);
        return scimSend(res, 200, { schemas: ['urn:ietf:params:scim:api:messages:2.0:ListResponse'], totalResults: list.length, startIndex: start, itemsPerPage: page.length, Resources: page.map(u => scimOut(u, base)) });
      }
      if (req.method === 'GET') { const u = getU(); return u ? scimSend(res, 200, scimOut(u, base)) : scimErr(res, 404, 'Pengguna tidak ditemukan'); }
      if (req.method === 'POST' && !id) {
        const b = await readJson(req), email = String(b.userName || b.emails?.[0]?.value || '').trim().toLowerCase();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return scimErr(res, 400, 'userName harus email');
        if (!(cfg.domains || []).includes(domainOf(email))) return scimErr(res, 400, 'Domain email tidak terdaftar di SSO');
        const ex = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
        if (ex) return scimErr(res, 409, 'Pengguna sudah ada');
        const name = String(b.displayName || b.name?.formatted || [b.name?.givenName, b.name?.familyName].filter(Boolean).join(' ') || email.split('@')[0]).slice(0, 120), nid = A.newId();
        db.prepare('INSERT INTO users (id, company_id, email, name, pass_hash, role, active, created_at) VALUES (?,?,?,?,?,?,?,?)').run(nid, cid, email, name, A.hashPassword(crypto.randomBytes(24).toString('hex')), cfg.defaultRole || 'standard', b.active === false ? 0 : 1, now());
        audit(sysActor(cid), 'user_create', 'users', nid, `${name} <${email}> dibuat lewat SCIM`);
        return scimSend(res, 201, scimOut(db.prepare('SELECT * FROM users WHERE id = ?').get(nid), base));
      }
      const u = id ? getU() : null; if (!u) return scimErr(res, 404, 'Pengguna tidak ditemukan');
      if (req.method === 'PATCH') {
        const b = await readJson(req);
        for (const op of b.Operations || []) {
          const o = String(op.op || '').toLowerCase(), path = String(op.path || '');
          if (o !== 'replace' && o !== 'add') continue;
          const v = op.value;
          if (/^active$/i.test(path)) setActive(u, v === true || v === 'true' || v === 'True');
          else if (!path && v && typeof v === 'object') { if ('active' in v) setActive(u, v.active === true || v.active === 'true' || v.active === 'True'); if (v.displayName) db.prepare('UPDATE users SET name = ? WHERE id = ?').run(String(v.displayName).slice(0, 120), u.id); }
          else if (/^(displayName|name\.formatted)$/i.test(path)) db.prepare('UPDATE users SET name = ? WHERE id = ?').run(String(v).slice(0, 120), u.id);
        }
        return scimSend(res, 200, scimOut(getU(), base));
      }
      if (req.method === 'PUT') { const b = await readJson(req); if (b.active !== undefined) setActive(u, !!b.active); if (b.displayName) db.prepare('UPDATE users SET name = ? WHERE id = ?').run(String(b.displayName).slice(0, 120), u.id); return scimSend(res, 200, scimOut(getU(), base)); }
      if (req.method === 'DELETE') { if (u.active) setActive(u, false); return scimSend(res, 204); } // dinonaktifkan, riwayat audit tetap utuh
      return scimErr(res, 405, 'Metode tidak didukung');
    } catch (e) { return scimErr(res, e.status || 400, e.message); }
  }

  /* ---------- Rute non-/api ---------- */
  async function handleRaw(req, res, url) {
    if (url.pathname.startsWith('/scim/v2/')) { await scim(req, res, url); return true; }
    const m = url.pathname.match(/^\/sso\/([^/]+)\/(start|oidc\/callback|saml\/acs|saml\/metadata)$/); if (!m) return false;
    const cid = decodeURIComponent(m[1]), act = m[2], cfg = cfgOf(cid), sp = spInfo(req, cid);
    if (act === 'saml/metadata') {
      res.writeHead(200, { 'Content-Type': 'application/samlmetadata+xml' });
      res.end(`<?xml version="1.0"?><md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" entityID="${sp.entityId}"><md:SPSSODescriptor AuthnRequestsSigned="false" WantAssertionsSigned="true" protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol"><md:NameIDFormat>urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress</md:NameIDFormat><md:AssertionConsumerService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" Location="${sp.acs}" index="0" isDefault="true"/></md:SPSSODescriptor></md:EntityDescriptor>`);
      return true;
    }
    if (!cfg || !cfg.enabled) { fail(res, 'SSO belum diaktifkan untuk perusahaan ini'); return true; }
    try {
      if (act === 'start') {
        sweep(); const state = crypto.randomBytes(18).toString('base64url'), hint = url.searchParams.get('login_hint') || '';
        const cookie = `bk_sso=${state}; Path=/sso; HttpOnly; SameSite=None${cookieSecure ? '; Secure' : ''}; Max-Age=600`;
        if (cfg.type === 'saml') {
          const id = '_' + crypto.randomBytes(16).toString('hex'), issue = new Date().toISOString();
          states.set(state, { cid, reqId: id, exp: Date.now() + 600000 });
          const xml = `<samlp:AuthnRequest xmlns:samlp="${NS.samlp}" xmlns:saml="${NS.saml}" ID="${id}" Version="2.0" IssueInstant="${issue}" Destination="${cfg.saml.entryPoint}" AssertionConsumerServiceURL="${sp.acs}" ProtocolBinding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST"><saml:Issuer>${sp.entityId}</saml:Issuer><samlp:NameIDPolicy Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress" AllowCreate="true"/></samlp:AuthnRequest>`;
          const q = new URLSearchParams({ SAMLRequest: zlib.deflateRawSync(Buffer.from(xml)).toString('base64'), RelayState: state });
          redirect(res, cfg.saml.entryPoint + (cfg.saml.entryPoint.includes('?') ? '&' : '?') + q, cookie.replace('SameSite=None', cookieSecure ? 'SameSite=None' : 'SameSite=Lax'));
          return true;
        }
        const meta = await oidcMeta(cfg.oidc), nonce = crypto.randomBytes(12).toString('base64url'), verifier = crypto.randomBytes(32).toString('base64url');
        states.set(state, { cid, nonce, verifier, exp: Date.now() + 600000 });
        const q = new URLSearchParams({ client_id: cfg.oidc.clientId, redirect_uri: sp.oidcRedirect, response_type: 'code', scope: 'openid email profile', state, nonce, code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', ...(hint ? { login_hint: hint } : {}) });
        redirect(res, meta.authorization_endpoint + (meta.authorization_endpoint.includes('?') ? '&' : '?') + q, cookie.replace('SameSite=None', 'SameSite=Lax'));
        return true;
      }
      if (act === 'oidc/callback') {
        const state = url.searchParams.get('state') || '', st = states.get(state); states.delete(state);
        if (!st || st.cid !== cid || st.exp < Date.now() || A.parseCookies(req.headers.cookie).bk_sso !== state) { fail(res, 'Sesi SSO kedaluwarsa, silakan ulangi'); return true; }
        if (url.searchParams.get('error')) { fail(res, 'SSO dibatalkan: ' + url.searchParams.get('error')); return true; }
        const meta = await oidcMeta(cfg.oidc);
        const r = await fetchImpl(meta.token_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: new URLSearchParams({ grant_type: 'authorization_code', code: url.searchParams.get('code') || '', redirect_uri: sp.oidcRedirect, client_id: cfg.oidc.clientId, client_secret: cfg.oidc.clientSecret, code_verifier: st.verifier }).toString() });
        const j = await r.json().catch(() => ({})); if (!r.ok || !j.id_token) throw new Error('Penukaran kode gagal: ' + (j.error_description || j.error || r.status));
        let claims; try { claims = verifyJwt(j.id_token, await jwks(meta.jwks_uri), { iss: cfg.oidc.issuer, aud: cfg.oidc.clientId, nonce: st.nonce }); } catch (e) { if (!/kid/.test(e.message)) throw e; claims = verifyJwt(j.id_token, await jwks(meta.jwks_uri, true), { iss: cfg.oidc.issuer, aud: cfg.oidc.clientId, nonce: st.nonce }); }
        if (claims.email_verified === false || claims.email_verified === 'false') throw new Error('Email belum terverifikasi di IdP');
        const ck = loginUser(req, res, cid, cfg, { email: claims.email || claims.preferred_username || claims.upn, name: claims.name, via: 'oidc' });
        res.writeHead(302, { Location: '/#/', 'Cache-Control': 'no-store', 'Set-Cookie': [ck, 'bk_sso=; Path=/sso; Max-Age=0'] }); res.end();
        return true;
      }
      if (act === 'saml/acs') {
        if (req.method !== 'POST') { res.writeHead(405); res.end(); return true; }
        const form = new URLSearchParams(await readForm(req)), relay = form.get('RelayState') || '', st = states.get(relay); states.delete(relay);
        const xml = Buffer.from(form.get('SAMLResponse') || '', 'base64').toString('utf8');
        if (!st || st.cid !== cid || st.exp < Date.now()) { fail(res, 'Sesi SSO kedaluwarsa, silakan mulai dari halaman login'); return true; }
        const idn = samlValidate(xml, { cert: cfg.saml.idpCert, audience: sp.entityId, acs: sp.acs, idpEntityId: cfg.saml.idpEntityId || '', inResponseTo: st.reqId });
        const ck = loginUser(req, res, cid, cfg, { email: idn.email, name: idn.name, via: 'saml' });
        res.writeHead(302, { Location: '/#/', 'Cache-Control': 'no-store', 'Set-Cookie': [ck, 'bk_sso=; Path=/sso; Max-Age=0'] }); res.end();
        return true;
      }
    } catch (e) { fail(res, 'Login SSO gagal: ' + e.message); return true; }
    return false;
  }
  return { handleRaw, passwordBlocked };
}

module.exports = { init, parseXml, excC14n, samlValidate, verifySig, verifyJwt, NS };
