'use strict';
/* =========================================================
   Klien SMTP minimal tanpa dependensi (STARTTLS / SSL / polos,
   AUTH PLAIN/LOGIN, pesan MIME multipart text+html UTF-8)
   ========================================================= */
const net = require('node:net');
const tls = require('node:tls');
const crypto = require('node:crypto');

const clean = s => String(s ?? '').replace(/[\r\n]+/g, ' ').trim();
const encWord = s => /^[\x20-\x7e]*$/.test(s) ? s : '=?UTF-8?B?' + Buffer.from(s, 'utf8').toString('base64') + '?=';
const b64lines = s => Buffer.from(s, 'utf8').toString('base64').replace(/.{1,76}/g, '$&\r\n');
const validAddr = a => /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/.test(a);
function parseAddrs(list) {
  return String(list || '').split(/[,;]/).map(x => x.trim()).filter(Boolean).map(x => { const m = x.match(/<([^>]+)>/); return (m ? m[1] : x).trim(); });
}
function fmtFrom(name, email) { return name ? `${encWord(clean(name).replace(/"/g, ''))} <${email}>` : email; }

function buildMessage({ fromName, fromEmail, to, cc, replyTo, subject, text, html }) {
  const boundary = 'bk-' + crypto.randomBytes(12).toString('hex');
  const domain = fromEmail.split('@')[1] || 'localhost';
  const h = [
    `From: ${fmtFrom(fromName, fromEmail)}`,
    `To: ${to.join(', ')}`,
    ...(cc.length ? [`Cc: ${cc.join(', ')}`] : []),
    ...(replyTo ? [`Reply-To: ${replyTo}`] : []),
    `Subject: ${encWord(clean(subject))}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${crypto.randomBytes(16).toString('hex')}@${domain}>`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];
  const body = [
    `--${boundary}`, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', b64lines(text || ''),
    `--${boundary}`, 'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', b64lines(html || ''),
    `--${boundary}--`, '',
  ];
  return (h.join('\r\n') + '\r\n\r\n' + body.join('\r\n')).replace(/^\./gm, '..');
}

class Conn {
  constructor(socket, timeout) {
    this.s = socket; this.buf = ''; this.waiters = []; this.err = null;
    socket.setEncoding('utf8');
    socket.setTimeout(timeout, () => this._fail(new Error('Server SMTP tidak merespons (timeout)')));
    this._onData = d => { this.buf += d; this._pump(); };
    this._onErr = e => this._fail(e);
    this._onClose = () => this._fail(new Error('Koneksi SMTP terputus'));
    socket.on('data', this._onData); socket.on('error', this._onErr); socket.on('close', this._onClose);
  }
  detach() { this.s.off('data', this._onData); this.s.off('error', this._onErr); this.s.off('close', this._onClose); this.s.setTimeout(0); }
  _fail(e) { if (this.err) return; this.err = e; for (const w of this.waiters.splice(0)) w.rej(e); }
  _pump() {
    while (this.waiters.length) {
      const m = this.buf.match(/^(?:\d{3}-[^\n]*\n)*(\d{3})(?: [^\n]*)?\n/);
      if (!m) return;
      this.buf = this.buf.slice(m[0].length);
      this.waiters.shift().res({ code: +m[1], text: m[0] });
    }
  }
  read() { return new Promise((res, rej) => { if (this.err) return rej(this.err); this.waiters.push({ res, rej }); this._pump(); }); }
  async cmd(line, expect, label) {
    if (line != null) this.s.write(line + '\r\n');
    const r = await this.read();
    if (expect && !expect.includes(r.code)) throw new Error(`SMTP ${label || ''} ditolak (${r.code}): ${r.text.replace(/\s+/g, ' ').trim().slice(0, 200)}`);
    return r;
  }
}

function connect(host, port, secure, timeout) {
  return new Promise((res, rej) => {
    const opts = { host, port, servername: host };
    const s = secure ? tls.connect(opts) : net.connect(opts);
    const t = setTimeout(() => { s.destroy(); rej(new Error(`Tidak dapat terhubung ke ${host}:${port}`)); }, timeout);
    s.once(secure ? 'secureConnect' : 'connect', () => { clearTimeout(t); res(s); });
    s.once('error', e => { clearTimeout(t); rej(new Error(`Tidak dapat terhubung ke ${host}:${port} (${e.code || e.message})`)); });
  });
}

/* cfg: {host, port, secure:'starttls'|'ssl'|'none', user, pass, fromName, fromEmail, replyTo, timeout}
   msg: {to, cc, subject, text, html} → {accepted:[...], messageId} */
async function sendMail(cfg, msg) {
  if (!cfg || !cfg.host) throw new Error('Server email (SMTP) belum diatur');
  const fromEmail = clean(cfg.fromEmail || cfg.user);
  if (!validAddr(fromEmail)) throw new Error('Email pengirim tidak valid');
  const to = parseAddrs(msg.to), cc = parseAddrs(msg.cc);
  if (!to.length) throw new Error('Alamat tujuan kosong');
  const bad = [...to, ...cc].find(a => !validAddr(a));
  if (bad) throw new Error('Alamat email tidak valid: ' + bad);
  if (to.length + cc.length > 20) throw new Error('Terlalu banyak penerima (maks. 20)');
  const timeout = cfg.timeout || 20000;
  const port = +cfg.port || (cfg.secure === 'ssl' ? 465 : 587);
  let sock = await connect(cfg.host, port, cfg.secure === 'ssl', timeout);
  let c = new Conn(sock, timeout);
  try {
    await c.cmd(null, [220], 'salam');
    const ehloName = 'bukukas.local';
    let ehlo = await c.cmd('EHLO ' + ehloName, [250], 'EHLO');
    if (cfg.secure === 'starttls') {
      if (!/STARTTLS/i.test(ehlo.text)) throw new Error('Server SMTP tidak mendukung STARTTLS; pilih keamanan lain');
      await c.cmd('STARTTLS', [220], 'STARTTLS');
      c.detach();
      sock = await new Promise((res, rej) => { const t = tls.connect({ socket: sock, servername: cfg.host }, () => res(t)); t.once('error', e => rej(new Error('Gagal TLS: ' + e.message))); });
      c = new Conn(sock, timeout);
      ehlo = await c.cmd('EHLO ' + ehloName, [250], 'EHLO');
    }
    if (cfg.user) {
      const plain = Buffer.from(`\0${cfg.user}\0${cfg.pass || ''}`).toString('base64');
      if (/AUTH[^\n]*PLAIN/i.test(ehlo.text) || !/AUTH[^\n]*LOGIN/i.test(ehlo.text)) {
        await c.cmd('AUTH PLAIN ' + plain, [235], 'login (periksa username/password)');
      } else {
        await c.cmd('AUTH LOGIN', [334], 'AUTH');
        await c.cmd(Buffer.from(cfg.user).toString('base64'), [334], 'username');
        await c.cmd(Buffer.from(cfg.pass || '').toString('base64'), [235], 'login (periksa username/password)');
      }
    }
    await c.cmd(`MAIL FROM:<${fromEmail}>`, [250], 'MAIL FROM');
    for (const r of [...to, ...cc]) await c.cmd(`RCPT TO:<${r}>`, [250, 251], 'penerima ' + r);
    await c.cmd('DATA', [354], 'DATA');
    const data = buildMessage({ fromName: cfg.fromName, fromEmail, to, cc, replyTo: cfg.replyTo && validAddr(clean(cfg.replyTo)) ? clean(cfg.replyTo) : '', subject: msg.subject, text: msg.text, html: msg.html });
    sock.write(data + '\r\n.\r\n');
    await c.cmd(null, [250], 'pesan');
    try { sock.write('QUIT\r\n'); } catch (_) { /* abaikan */ }
    return { accepted: [...to, ...cc] };
  } finally {
    c.detach();
    setTimeout(() => sock.destroy(), 200).unref();
  }
}

module.exports = { sendMail, parseAddrs, buildMessage };
