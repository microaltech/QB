'use strict';
/* =========================================================
   Logika bisnis tambahan: penggajian (BPJS, PPh 21 TER),
   pesanan penjualan, klaim biaya, gudang, ekstensi formulir,
   dan berkas Excel (.xlsx) tanpa pustaka
   ========================================================= */

/* ---------- Gudang & karyawan ---------- */
const whName = id => (DB.warehouses.find(w => w.id === id) || DB.warehouses.find(w => w.id === defaultWh()) || { name: 'Gudang utama' }).name;
const employeeName = id => byId('employees', id)?.name || '';
const whOptions = sel => (DB.warehouses.length ? DB.warehouses : [{ id: 'main', name: 'Gudang utama' }]).filter(w => w.active !== false || w.id === sel).map(w => `<option value="${w.id}" ${w.id === (sel || defaultWh()) ? 'selected' : ''}>${esc(w.name)}</option>`).join('');

/* =========================================================
   Penggajian
   Tarif efektif rata-rata (TER) PPh 21 bulanan — PP 58/2023,
   kategori A/B/C. Setiap baris: [batas atas bruto bulanan, tarif %].
   ========================================================= */
const TER = {
  A: [[5400000, 0], [5650000, .25], [5950000, .5], [6300000, .75], [6750000, 1], [7500000, 1.25], [8550000, 1.5], [9650000, 1.75], [10050000, 2], [10350000, 2.25], [10700000, 2.5], [11050000, 3], [11600000, 3.5], [12500000, 4], [13750000, 5], [15100000, 6], [16950000, 7], [19750000, 8], [24150000, 9], [26450000, 10], [28000000, 11], [30050000, 12], [32400000, 13], [35400000, 14], [39100000, 15], [43850000, 16], [47800000, 17], [51400000, 18], [56300000, 19], [62200000, 20], [68600000, 21], [77500000, 22], [89000000, 23], [103000000, 24], [125000000, 25], [157000000, 26], [206000000, 27], [337000000, 28], [454000000, 29], [550000000, 30], [695000000, 31], [910000000, 32], [1400000000, 33], [Infinity, 34]],
  B: [[6200000, 0], [6500000, .25], [6850000, .5], [7300000, .75], [9200000, 1], [10750000, 1.5], [11250000, 2], [11600000, 2.5], [12600000, 3], [13600000, 4], [14950000, 5], [16400000, 6], [18450000, 7], [21850000, 8], [26000000, 9], [27700000, 10], [29350000, 11], [31450000, 12], [33950000, 13], [37100000, 14], [41100000, 15], [45800000, 16], [49500000, 17], [53800000, 18], [58500000, 19], [64000000, 20], [71000000, 21], [80000000, 22], [93000000, 23], [109000000, 24], [129000000, 25], [163000000, 26], [211000000, 27], [374000000, 28], [459000000, 29], [555000000, 30], [704000000, 31], [957000000, 32], [1405000000, 33], [Infinity, 34]],
  C: [[6600000, 0], [6950000, .25], [7350000, .5], [7800000, .75], [8850000, 1], [9800000, 1.25], [10950000, 1.5], [11200000, 1.75], [12050000, 2], [12950000, 3], [14150000, 4], [15550000, 5], [17050000, 6], [19500000, 7], [22700000, 8], [26600000, 9], [28100000, 10], [30100000, 11], [32600000, 12], [35400000, 13], [38900000, 14], [43000000, 15], [47400000, 16], [51200000, 17], [55800000, 18], [60400000, 19], [66700000, 20], [74500000, 21], [83200000, 22], [95600000, 23], [110000000, 24], [134000000, 25], [169000000, 26], [221000000, 27], [390000000, 28], [463000000, 29], [561000000, 30], [709000000, 31], [965000000, 32], [1419000000, 33], [Infinity, 34]],
};
const PTKP_STATUS = ['TK/0', 'TK/1', 'TK/2', 'TK/3', 'K/0', 'K/1', 'K/2', 'K/3'];
const terCategory = st => ({ 'TK/0': 'A', 'TK/1': 'A', 'K/0': 'A', 'TK/2': 'B', 'TK/3': 'B', 'K/1': 'B', 'K/2': 'B', 'K/3': 'C' }[st] || 'A');
function terRate(st, bruto) { const row = TER[terCategory(st)].find(([max]) => bruto <= max); return row ? row[1] : 34; }
function ptkpAmount(st) { const [k, n] = String(st || 'TK/0').split('/'); return 54000000 + (k === 'K' ? 4500000 : 0) + Math.min(3, +n || 0) * 4500000; }
/* Tarif progresif Pasal 17 (UU HPP) atas PKP setahun */
function pasal17(pkp) {
  const br = [[60000000, 5], [250000000, 15], [500000000, 25], [5000000000, 30], [Infinity, 35]];
  let tax = 0, prev = 0;
  for (const [cap, r] of br) { if (pkp <= prev) break; tax += (Math.min(pkp, cap) - prev) * r / 100; prev = cap; }
  return Math.floor(tax);
}
const PAYROLL_DEFAULTS = { kesCap: 12000000, jpCap: 10547400, jkkRate: 0.24, kesC: 4, kesE: 1, jhtC: 3.7, jhtE: 2, jkm: 0.3, jpC: 2, jpE: 1, dplkC: 0, dplkE: 0 };
const payrollCfg = () => Object.assign({}, PAYROLL_DEFAULTS, DB.company.payroll || {});
function salaryAcctId() {
  const cfg = DB.company.payroll || {};
  return cfg.salaryAcct || (DB.accounts.find(a => a.type === 'expense' && /gaji/i.test(a.name)) || DB.accounts.find(a => a.type === 'expense') || {}).id;
}
/* Hitung satu baris gaji. inp: {base, allowance, allowanceVar, overtime, bonus, deduct, other}. ytd: penghasilan s/d bulan lalu tahun ini */
function computePayLine(emp, inp, period, ytd = { bruto: 0, pph21: 0, iuran: 0 }) {
  const c = payrollCfg();
  const n = k => round2(num(inp[k]));
  const L = { employeeId: emp.id, name: emp.name, base: n('base'), allowance: n('allowance'), allowanceVar: n('allowanceVar'), overtime: n('overtime'), bonus: n('bonus'), deduct: n('deduct'), other: n('other') };
  L.gross = round2(L.base + L.allowance + L.allowanceVar + L.overtime + L.bonus - L.deduct);
  const basis = Math.max(0, L.base + L.allowance - L.deduct);
  const pct = (v, r) => Math.round(v * r / 100);
  const kes = emp.bpjsKes !== false, tk = emp.bpjsTk !== false, jp = tk && emp.jp !== false;
  const kesBase = Math.min(basis, c.kesCap), jpBase = Math.min(basis, c.jpCap);
  Object.assign(L, {
    kesC: kes ? pct(kesBase, c.kesC) : 0, kesE: kes ? pct(kesBase, c.kesE) : 0,
    jhtC: tk ? pct(basis, c.jhtC) : 0, jhtE: tk ? pct(basis, c.jhtE) : 0,
    jkk: tk ? pct(basis, c.jkkRate) : 0, jkm: tk ? pct(basis, c.jkm) : 0,
    jpC: jp ? pct(jpBase, c.jpC) : 0, jpE: jp ? pct(jpBase, c.jpE) : 0,
  });
  /* Iuran DPLK (dana pensiun lembaga keuangan): bagian perusahaan bukan objek PPh 21 karyawan; bagian karyawan mengurangi penghasilan neto setahun */
  if (emp.dplk) { L.dplkC = pct(basis, num(emp.dplkC ?? c.dplkC)); L.dplkE = pct(basis, num(emp.dplkE ?? c.dplkE)); }
  /* Penghasilan bruto PPh 21: gaji + premi JKK, JKM, BPJS Kesehatan yang dibayar pemberi kerja */
  /* Natura/kenikmatan yang menjadi objek PPh 21 (PMK 66/2023) menambah penghasilan bruto, tidak menambah gaji tunai */
  L.natura = inp.natura != null ? n('natura') : (typeof naturaTaxable === 'function' ? naturaTaxable(emp.id, period) : 0);
  L.bruto = round2(L.gross + L.jkk + L.jkm + L.kesC + L.natura);
  const dec = String(period).slice(5, 7) === '12' || inp.final;
  if (emp.noTax) { L.pph21 = 0; L.method = 'Tidak dipotong'; }
  else if (!dec) { L.terRate = terRate(emp.ptkp, L.bruto); L.pph21 = Math.floor(L.bruto * L.terRate / 100); L.method = `TER ${terCategory(emp.ptkp)} ${L.terRate}%`; }
  else {
    const bruto = ytd.bruto + L.bruto;
    const iuran = ytd.iuran + L.jhtE + L.jpE + num(L.dplkE);
    const bj = Math.min(bruto * 0.05, 6000000);
    const netto = bruto - bj - iuran;
    const pkp = Math.max(0, Math.floor((netto - ptkpAmount(emp.ptkp)) / 1000) * 1000);
    const annual = pasal17(pkp);
    L.pph21 = Math.round(annual - ytd.pph21);
    L.method = `Pasal 17 setahun (PKP ${money(pkp)})`;
    L.annual = { bruto, bj: round2(bj), iuran, netto: round2(netto), ptkp: ptkpAmount(emp.ptkp), pkp, tax: annual, withheld: ytd.pph21 };
  }
  L.employee = L.kesE + L.jhtE + L.jpE;
  L.employer = L.kesC + L.jhtC + L.jkk + L.jkm + L.jpC;
  L.net = round2(L.gross - L.employee - num(L.dplkE) - L.pph21 - L.other);
  return L;
}
/* Akumulasi penghasilan karyawan pada tahun yang sama sebelum periode */
function payYTD(empId, period, excludeRunId) {
  const y = String(period).slice(0, 4), out = { bruto: 0, pph21: 0, iuran: 0, gross: 0 };
  /* Penghasilan & PPh 21 tahun berjalan sebelum memakai BukuKas (atau dari pemberi kerja sebelumnya) */
  const e = DB.employees.find(x => x.id === empId);
  if (e && String(e.priorYear || '') === y) { out.bruto += num(e.priorBruto); out.pph21 += num(e.priorPph21); out.iuran += num(e.priorIuran); out.gross += num(e.priorBruto); }
  for (const r of DB.payruns) {
    if (r.id === excludeRunId || String(r.period).slice(0, 4) !== y || r.period >= period) continue;
    for (const l of r.lines || []) if (l.employeeId === empId) { out.bruto += num(l.bruto); out.pph21 += num(l.pph21); out.iuran += num(l.jhtE) + num(l.jpE) + num(l.dplkE); out.gross += num(l.gross); }
  }
  return out;
}
function payrunTotals(pr) {
  const t = { gross: 0, employer: 0, employee: 0, pph21: 0, net: 0, other: 0, count: 0, dplkC: 0, dplkE: 0 };
  for (const l of pr.lines || []) {
    t.gross += num(l.gross); t.pph21 += num(l.pph21); t.net += num(l.net); t.other += num(l.other); t.count++;
    t.employer += num(l.kesC) + num(l.jhtC) + num(l.jkk) + num(l.jkm) + num(l.jpC);
    t.employee += num(l.kesE) + num(l.jhtE) + num(l.jpE);
    t.dplkC += num(l.dplkC); t.dplkE += num(l.dplkE);
  }
  for (const k in t) t[k] = round2(t[k]);
  return t;
}

/* ---------- Pesanan penjualan ---------- */
const SO_STATUS = { open: 'Terbuka', partial: 'Dikirim sebagian', delivered: 'Terkirim', invoiced: 'Sudah difakturkan', closed: 'Ditutup' };
/* Jumlah dikirim & difakturkan per baris pesanan */
function soProgress(so) {
  const lines = (so.lines || []).map(l => ({ ordered: num(l.qty), delivered: 0, invoiced: 0 }));
  for (const d of DB.deliveries) if (d.soId === so.id) for (const l of d.lines || []) if (lines[l.soLine]) lines[l.soLine].delivered += num(l.qty);
  for (const inv of DB.invoices) if (inv.soId === so.id) for (const l of inv.lines || []) if (l.soLine != null && lines[l.soLine]) lines[l.soLine].invoiced += num(l.qty);
  return lines;
}
function soStatus(so) {
  if (so.status === 'closed') return { key: 'closed', label: SO_STATUS.closed };
  const p = soProgress(so).filter(x => x.ordered > 0);
  if (!p.length) return { key: 'open', label: SO_STATUS.open };
  if (p.every(x => x.invoiced >= x.ordered)) return { key: 'paid', label: SO_STATUS.invoiced };
  if (p.every(x => x.delivered >= x.ordered)) return { key: 'est-accepted', label: SO_STATUS.delivered };
  if (p.some(x => x.delivered > 0)) return { key: 'partial', label: SO_STATUS.partial };
  if (so.shipDate && so.shipDate < todayISO()) return { key: 'overdue', label: 'Terlambat dikirim' };
  return { key: 'open', label: SO_STATUS.open };
}

/* ---------- Klaim biaya ---------- */
const CLAIM_STATUS = { draft: ['Draf', 'closed'], submitted: ['Menunggu persetujuan', 'open'], approved: ['Disetujui · belum dibayar', 'partial'], rejected: ['Ditolak', 'overdue'], paid: ['Dibayar', 'paid'] };
const claimStatus = c => { const s = CLAIM_STATUS[c.status || 'draft'] || CLAIM_STATUS.draft; return { key: s[1], label: s[0] }; };

/* ---------- Persetujuan tagihan ---------- */
const approvalLimit = () => num(DB.company.billApprovalLimit);
const billNeedsApproval = b => apRequired('bill', b).length > 0;
const billApproved = b => apState('bill', b).status !== 'pending' && apState('bill', b).status !== 'rejected';

/* ---------- Waktu kerja & biaya yang ditagihkan ulang ---------- */
function unbilledFor(customerId) {
  const time = DB.timeEntries.filter(t => t.customerId === customerId && t.billable !== false && !t.invoiceId);
  const exp = [...DB.expenses.map(d => ['expense', d]), ...DB.bills.map(d => ['bill', d])].filter(([, d]) => d.billCustomerId === customerId && !d.billedInvoiceId);
  return { time, exp };
}

/* =========================================================
   Ekstensi formulir transaksi (dipakai fitur-fitur baru)
   reg: { types:[...], fields(type, doc) → html, read(type, f, out, doc) → bool,
          bind(ctx), after(type, saved, isNew, old) → ops[] }
   ========================================================= */
const FORM_EXT = [];
/* Pembuka formulir untuk jenis transaksi baru: OPEN_EXT[type] = (id, preset) => … */
const OPEN_EXT = {};
/* Ekstensi formulir produk: { fields(it, src) → html, bind(f, src), read(f, out, d) → false untuk batal } */
const ITEM_EXT = [];
/* Aksi klik global tambahan: [selector, (el, e) => …] */
const CLICK_EXT = [];
/* Ekstensi formulir penggajian: { tools(run) → html, bind(f, ctx), read(out, f) } */
const PAYRUN_EXT = [];
const formExt = reg => FORM_EXT.push(reg);
const extFor = type => FORM_EXT.filter(x => x.types.includes(type));
const formExtFields = (type, doc) => extFor(type).map(x => x.fields ? x.fields(type, doc) : '').join('');
function formExtRead(type, f, out, doc) { for (const x of extFor(type)) if (x.read && x.read(type, f, out, doc) === false) return false; return true; }
function formExtBind(type, ctx) { for (const x of extFor(type)) if (x.bind) x.bind(Object.assign({ type }, ctx)); }
async function formExtAfter(type, saved, isNew, old) {
  const ops = extFor(type).flatMap(x => (x.after ? x.after(type, saved, isNew, old) : []) || []);
  if (ops.length) await commitBatch(ops);
}
/* Data tambahan per baris yang tidak tampil di formulir (mis. tautan ke pesanan/jam kerja) */
const LINE_META = ['soLine', 'timeId', 'expRef', 'noStock', 'incAcct', 'dp', 'dpDeduct', 'lots', 'grnLine'];
const lineMeta = l => { const o = {}; for (const k of LINE_META) if (l[k] != null && l[k] !== '') o[k] = l[k]; return Object.keys(o).length ? `<input type="hidden" name="lmeta" value="${esc(JSON.stringify(o))}">` : ''; };
const readLineMeta = tr => { const i = $('[name=lmeta]', tr); try { return i ? JSON.parse(i.value) : {}; } catch (_) { return {}; } };

/* =========================================================
   Excel (.xlsx): tulis (ZIP tanpa kompresi) & baca (DecompressionStream)
   ========================================================= */
const _crcT = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(u8) { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = _crcT[(c ^ u8[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function zipStore(files) {
  const enc = new TextEncoder(), parts = [], central = [];
  let off = 0;
  for (const [name, content] of files) {
    const nm = enc.encode(name), data = typeof content === 'string' ? enc.encode(content) : content, crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
    h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, nm.length, true);
    parts.push(new Uint8Array(h.buffer), nm, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
    c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, nm.length, true); c.setUint32(42, off, true);
    central.push(new Uint8Array(c.buffer), nm);
    off += 30 + nm.length + data.length;
  }
  const csize = central.reduce((a, b) => a + b.length, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, csize, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...central, new Uint8Array(e.buffer)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
const xmlEsc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
function colName(i) { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
/* sheets: [{name, rows:[[...]], bold:[rowIdx...], widths:[...]}] — angka tetap angka */
function xlsxBlob(sheets) {
  const sh = sheets.map((s, si) => {
    const rows = s.rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => {
      const ref = colName(ci) + (ri + 1), st = (s.bold || []).includes(ri) ? ' s="1"' : '';
      if (v === null || v === undefined || v === '') return '';
      if (typeof v === 'number' && isFinite(v)) return `<c r="${ref}"${(s.bold || []).includes(ri) ? ' s="2"' : ' s="3"'}><v>${v}</v></c>`;
      return `<c r="${ref}" t="inlineStr"${st}><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`;
    }).join('')}</row>`).join('');
    const cols = (s.widths || []).length ? `<cols>${s.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '';
    return [`xl/worksheets/sheet${si + 1}.xml`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${cols}<sheetData>${rows}</sheetData></worksheet>`];
  });
  const files = [
    ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${xmlEsc(String(s.name).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0;[Red]-#,##0"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf/><xf fontId="1" applyFont="1"/><xf fontId="1" numFmtId="164" applyFont="1" applyNumberFormat="1"/><xf numFmtId="164" applyNumberFormat="1"/></cellXfs></styleSheet>`],
    ...sh,
  ];
  return zipStore(files);
}
function downloadBlob(filename, blob) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}
/* Ambil isi tabel HTML (laporan) sebagai baris; angka format Indonesia dikembalikan menjadi number */
function tableRows(table) {
  const parseNum = s => { const t = s.replace(/\s|Rp|[A-Z]{3}\s/g, ''); if (!/^-?[\d.]+(,\d+)?$/.test(t) || !/\d/.test(t)) return null; return +t.replace(/\./g, '').replace(',', '.'); };
  const rows = [], bold = [];
  for (const tr of table.querySelectorAll('tr')) {
    const cells = [...tr.children].map(td => { const s = td.textContent.trim(); const n = td.classList.contains('num') || /^-?(Rp )?[\d.]+(,\d+)?$/.test(s) ? parseNum(s) : null; return n !== null ? n : s; });
    if (tr.closest('thead') || /k-(total|grand|section|sub)/.test(tr.className)) bold.push(rows.length);
    rows.push(cells);
  }
  return { rows, bold };
}
/* Baca .xlsx → array baris (sheet pertama) */
async function readXlsx(file) {
  const buf = new Uint8Array(await file.arrayBuffer()), dv = new DataView(buf.buffer);
  let eocd = -1; for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Bukan file Excel (.xlsx) yang valid');
  const n = dv.getUint16(eocd + 10, true); let p = dv.getUint32(eocd + 16, true);
  const entries = {}, dec = new TextDecoder();
  for (let i = 0; i < n; i++) {
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lo = dv.getUint32(p + 42, true);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nl));
    entries[name] = { method, csize, lo };
    p += 46 + nl + xl + cl;
  }
  const read = async name => {
    const e = entries[name]; if (!e) return null;
    const start = e.lo + 30 + dv.getUint16(e.lo + 26, true) + dv.getUint16(e.lo + 28, true);
    const raw = buf.subarray(start, start + e.csize);
    if (e.method === 0) return dec.decode(raw);
    const ds = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return await new Response(ds).text();
  };
  const P = s => new DOMParser().parseFromString(s, 'application/xml');
  const ssx = await read('xl/sharedStrings.xml');
  const shared = ssx ? [...P(ssx).getElementsByTagName('si')].map(si => [...si.getElementsByTagName('t')].map(t => t.textContent).join('')) : [];
  const wb = P(await read('xl/workbook.xml'));
  const first = wb.getElementsByTagName('sheet')[0];
  const rid = first?.getAttribute('r:id') || first?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
  let target = 'worksheets/sheet1.xml';
  const rels = await read('xl/_rels/workbook.xml.rels');
  if (rels && rid) { const r = [...P(rels).getElementsByTagName('Relationship')].find(x => x.getAttribute('Id') === rid); if (r) target = r.getAttribute('Target').replace(/^\/?xl\//, ''); }
  const sheet = P(await read('xl/' + target.replace(/^\//, '')));
  const out = [];
  const colIdx = ref => { const m = ref.match(/^([A-Z]+)/); let c = 0; for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64; return c - 1; };
  for (const row of sheet.getElementsByTagName('row')) {
    const r = [];
    for (const c of row.getElementsByTagName('c')) {
      const t = c.getAttribute('t'), v = c.getElementsByTagName('v')[0]?.textContent ?? '';
      let val = t === 's' ? shared[+v] ?? '' : t === 'inlineStr' ? [...c.getElementsByTagName('t')].map(x => x.textContent).join('') : t === 'b' ? v === '1' : v;
      if (!t && v !== '' && !isNaN(+v)) val = +v;
      r[colIdx(c.getAttribute('r') || colName(r.length) + '1')] = val;
    }
    out.push(Array.from(r, x => x ?? ''));
  }
  return out;
}
/* Tanggal Excel (serial) → ISO */
const excelDate = v => typeof v === 'number' ? new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000).toISOString().slice(0, 10) : v;
