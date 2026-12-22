'use strict';
/* =========================================================
   Hak akses per modul, label barcode, pemindai kamera,
   ekspor e-Bupot PPh 21, rekap BPJS, bukti potong 1721-A1
   ========================================================= */

/* ---------- Hak akses (klien) — server tetap menegakkan aturan yang sama ---------- */
const perm = mod => {
  if (!isRemote() || !mod) return 'edit';
  return API.user?.access?.[mod] || (API.user?.role === 'admin' ? 'edit' : 'none');
};
const canMod = (mod, lvl = 'view') => lvl === 'edit' ? perm(mod) === 'edit' : perm(mod) !== 'none';
const NAV_MODULE = { dashboard: 'reports', sales: 'sales', customers: 'sales', products: 'inventory', expenses: 'purchases', vendors: 'purchases', inventory: 'inventory', payroll: 'payroll', pos: 'pos', banking: 'banking', accounting: 'accounting', reports: 'reports', assistant: 'reports', industry: 'sales', settings: null };
const TYPE_MODULE_EXTRA = { customer: 'sales', vendor: 'purchases', item: 'inventory', employee: 'payroll', timeEntry: 'sales', recurring: 'accounting', asset: 'accounting', goodsReceipt: 'purchases', production: 'inventory', landedCost: 'inventory', employeeLoan: 'payroll', aiReceipt: 'purchases' };
const typeModule = t => TYPE_MODULE_EXTRA[t] || PERMS.COLL_MODULE[COLLECTION[t]] || null;
function routeAllowed(nav) {
  const mod = NAV_MODULE[nav];
  if (nav === 'dashboard') return canMod('reports') || !isRemote();
  return !mod || canMod(mod);
}
/* Halaman pertama yang boleh dibuka (kasir → POS, gudang → persediaan) */
function firstAllowedRoute() {
  const n = NAV.find(([k]) => k !== 'dashboard' && NAV_MODULE[k] && canMod(NAV_MODULE[k], 'edit') && routeAllowed('dashboard') === false) || NAV.find(([k]) => routeAllowed(k));
  return n ? n[1].slice(1) : '/profile';
}
function applyNavPerms() {
  $$('#nav a').forEach(a => { a.hidden = !routeAllowed(a.dataset.nav); });
  $$('#new-menu [data-new]').forEach(b => { b.hidden = !canMod(typeModule(b.dataset.new), 'edit'); });
  $$('#new-menu .nm-col').forEach(c => { c.hidden = !$$('[data-new]', c).some(b => !b.hidden); });
  const nb = $('#btn-new'); if (nb) nb.hidden = !$$('#new-menu [data-new]').some(b => !b.hidden);
}
const noAccessPage = () => `<div class="empty card" style="margin-top:40px"><h3>${icon('lock', 20)} Tidak ada akses</h3><p class="muted">Peran Anda tidak mencakup halaman ini. Hubungi admin bila Anda memerlukan akses.</p><a class="btn" href="#${firstAllowedRoute()}">Ke halaman saya</a></div>`;

/* Editor hak akses di formulir pengguna */
function permsEditor(u) {
  const p = u?.perms || { preset: 'standard' };
  const cur = p.preset === 'custom' ? p.modules || {} : (PERMS.PRESETS[p.preset]?.perms || PERMS.PRESETS.standard.perms);
  return `<div class="span2 perms-box" data-perms>
    ${field('Hak akses (untuk peran Standar)', `<select class="input" name="permPreset">${Object.entries(PERMS.PRESETS).map(([k, v]) => `<option value="${k}" ${p.preset === k ? 'selected' : ''}>${v.label}</option>`).join('')}</select>`)}
    <table class="table compact perms-grid"><thead><tr><th>Modul</th>${Object.values(PERMS.LEVELS).map(l => `<th class="center">${l}</th>`).join('')}</tr></thead><tbody>
    ${Object.entries(PERMS.MODULES).map(([m, label]) => `<tr><td>${label}</td>${Object.keys(PERMS.LEVELS).map(l => `<td class="center"><input type="radio" name="perm_${m}" value="${l}" ${cur[m] === l ? 'checked' : ''}></td>`).join('')}</tr>`).join('')}
    </tbody></table>
    <p class="muted small">Tanpa akses gaji, rincian gaji per karyawan disamarkan oleh server (hanya total yang terlihat di buku besar). Kasir dengan akses POS dapat mencatat penjualan kasir walau tanpa akses ubah Penjualan.</p></div>`;
}
function bindPermsEditor(f) {
  const box = $('[data-perms]', f); if (!box) return;
  const sel = $('[name=permPreset]', box), role = f.role;
  const sync = () => {
    const isStd = role.value === 'standard';
    box.hidden = !isStd;
    const preset = PERMS.PRESETS[sel.value];
    $$('input[type=radio]', box).forEach(r => { r.disabled = sel.value !== 'custom'; });
    if (preset?.perms) for (const [m, l] of Object.entries(preset.perms)) { const r = $(`[name=perm_${m}][value=${l}]`, box); if (r) r.checked = true; }
  };
  sel.addEventListener('change', sync); role.addEventListener('change', sync); sync();
}
function readPerms(f) {
  const box = $('[data-perms]', f); if (!box || f.role.value !== 'standard') return null;
  const preset = $('[name=permPreset]', box).value;
  if (preset !== 'custom') return { preset };
  return { preset, modules: Object.fromEntries(Object.keys(PERMS.MODULES).map(m => [m, $(`[name=perm_${m}]:checked`, box)?.value || 'none'])) };
}

/* ---------- Label barcode ---------- */
const itemCode = it => String(it.barcode || it.sku || '').trim();
let LABELS = null;
function pageLabels(params) {
  if (!LABELS) LABELS = { qty: {}, layout: 'a4', price: true };
  const q = (params.q || '').toLowerCase();
  const items = DB.items.filter(i => i.active !== false && i.type !== 'service' && (!q || [i.name, i.sku, i.barcode].some(x => String(x || '').toLowerCase().includes(q))));
  afterRender(bindLabels);
  return pageHead('Label Barcode', `<button class="btn primary" data-lbl-print>${icon('print', 16)} Cetak label</button>`) + tabs(INV_TABS, '#/labels') + `
    <div class="filters" data-filters><input class="input search" type="search" name="q" value="${esc(params.q || '')}" placeholder="Cari produk">
      <select class="input" data-lbl-layout><option value="a4" ${LABELS.layout === 'a4' ? 'selected' : ''}>A4 · 3 kolom (stiker 64 × 34 mm)</option><option value="roll" ${LABELS.layout === 'roll' ? 'selected' : ''}>Gulungan 50 × 30 mm (printer label)</option></select>
      <label class="check"><input type="checkbox" data-lbl-price ${LABELS.price ? 'checked' : ''}> Tampilkan harga</label>
      <button class="btn sm" data-lbl-stock>Isi jumlah = stok</button></div>
    ${dataTable([
      { h: 'Produk', f: i => `<b>${esc(i.name)}</b>` },
      { h: 'Kode barcode', f: i => itemCode(i) ? `<code>${esc(itemCode(i))}</code>` : '<span class="neg small">Isi SKU/barcode di data produk</span>' },
      { h: 'Contoh', f: i => itemCode(i) ? `<div class="bc-prev">${CODE128.svg(itemCode(i), { h: 26, mod: 1, label: false })}</div>` : '' },
      { h: 'Harga', cls: 'num', f: i => money(i.price) },
      { h: 'Jumlah label', cls: 'num', f: i => `<input class="input num xs" type="number" min="0" data-lbl-qty="${i.id}" value="${LABELS.qty[i.id] || ''}" ${itemCode(i) ? '' : 'disabled'}>` },
    ], items, { empty: 'Tidak ada produk.' })}`;
}
function bindLabels(root) {
  root.addEventListener('input', e => { const k = e.target.dataset.lblQty; if (k) LABELS.qty[k] = Math.max(0, Math.floor(num(e.target.value))); });
  $('[data-lbl-layout]', root).onchange = e => { LABELS.layout = e.target.value; };
  $('[data-lbl-price]', root).onchange = e => { LABELS.price = e.target.checked; };
  $('[data-lbl-stock]', root).onclick = () => { for (const i of DB.items) if (itemCode(i) && i.type === 'inventory') LABELS.qty[i.id] = Math.max(0, Math.floor(qtyOnHand(i))); refresh(); };
  $('[data-lbl-print]', root).onclick = printLabels;
}
function printLabels() {
  const list = Object.entries(LABELS.qty).filter(([, n]) => n > 0).flatMap(([id, n]) => { const it = getItem(id); return it && itemCode(it) ? Array(Math.min(n, 500)).fill(it) : []; });
  if (!list.length) { toast('Isi jumlah label untuk minimal satu produk', 'err'); return; }
  const html = `<div class="labels labels-${LABELS.layout}">${list.map(it => `<div class="lbl"><div class="lbl-name">${esc(it.name)}</div>${CODE128.svg(itemCode(it), { h: 34, mod: 1.4 })}${LABELS.price ? `<div class="lbl-price">${money(it.price)}</div>` : ''}</div>`).join('')}</div>`;
  const m = openModal({ title: `Label barcode · ${list.length} label`, size: 'xl', cls: 'printable print-labels', body: html, footer: `<button class="btn" data-close>Tutup</button><button class="btn primary" data-print-now>${icon('print', 16)} Cetak</button>` });
  $('[data-print-now]', m.el).onclick = () => window.print();
}

/* ---------- Pemindai barcode lewat kamera (BarcodeDetector) ---------- */
const scannerSupported = () => 'BarcodeDetector' in window && !!navigator.mediaDevices?.getUserMedia;
/* onCode(teks) dipanggil setiap kode baru terbaca; continuous = tetap terbuka untuk memindai berikutnya */
async function openScanner(onCode, { title = 'Pindai barcode', continuous = false } = {}) {
  if (!scannerSupported()) {
    const v = await promptDialog('Kamera pemindai tidak didukung di browser ini (gunakan Chrome di Android atau pemindai USB). Ketik kode barcode:', { title });
    if (v) onCode(v.trim());
    return;
  }
  let stream, stop = false, last = '', lastAt = 0;
  const m = openModal({ title, size: 'md', body: `<div class="scanner"><video playsinline muted></video><div class="scan-frame"></div></div><p class="muted small center" data-scan-msg>Arahkan kamera ke barcode atau kode QR…</p>`, footer: `<button class="btn" data-close>Selesai</button>`, onClose: () => { stop = true; stream?.getTracks().forEach(t => t.stop()); } });
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    const video = $('video', m.el); video.srcObject = stream; await video.play();
    const det = new BarcodeDetector({ formats: (await BarcodeDetector.getSupportedFormats()).filter(f => ['code_128', 'ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_39', 'qr_code'].includes(f)) });
    const loop = async () => {
      if (stop) return;
      try {
        const r = await det.detect(video);
        const code = r[0]?.rawValue;
        if (code && (code !== last || Date.now() - lastAt > 2000)) {
          last = code; lastAt = Date.now();
          try { navigator.vibrate?.(60); } catch (_) { /* abaikan */ }
          $('[data-scan-msg]', m.el).textContent = 'Terbaca: ' + code;
          onCode(code);
          if (!continuous) { m.close(); return; }
        }
      } catch (_) { /* bingkai belum siap */ }
      setTimeout(loop, 220);
    };
    loop();
  } catch (e) { $('[data-scan-msg]', m.el).textContent = 'Tidak dapat membuka kamera: ' + e.message; }
}
/* Cari produk dari kode yang dipindai (barcode, SKU, atau nama persis) */
const itemByCode = code => { const c = String(code || '').trim().toLowerCase(); return c ? DB.items.find(i => i.active !== false && [i.barcode, i.sku].some(x => String(x || '').toLowerCase() === c)) : null; };

/* ---------- e-Bupot PPh 21 (Coretax), rekap BPJS, bukti potong 1721-A1 ---------- */
const payrunsOf = period => DB.payruns.filter(r => r.period === period && !r.redacted);
function bupotXML(period) {
  const runs = payrunsOf(period);
  const co = DB.company, tin = tin16(co.npwp), idtku = digits(co.idtku) || (tin ? tin + '000000' : '');
  const [y, mo] = period.split('-').map(Number);
  const X = (t, v) => `<${t}>${xmlEsc(v)}</${t}>`;
  const rows = [];
  for (const r of runs) for (const l of r.lines || []) {
    const e = byId('employees', l.employeeId) || {};
    if (e.noTax) continue;
    const dec = mo === 12;
    rows.push(`<MmPayroll>${X('TaxPeriodMonth', mo)}${X('TaxPeriodYear', y)}${X('CounterpartOpt', 'Resident')}<CounterpartPassport/>${X('CounterpartTin', tin16(e.npwp) || digits(e.nik))}${X('StatusTaxExemption', e.ptkp || 'TK/0')}${X('Position', e.position || 'Pegawai')}${X('TaxCertificate', 'N/A')}${X('TaxObjectCode', '21-100-01')}${X('Gross', Math.round(num(l.bruto)))}${X('Rate', dec ? 0 : num(l.terRate))}${X('IDPlaceOfBusinessActivity', idtku)}${X('WithholdingDate', r.date)}</MmPayroll>`);
  }
  const noId = runs.flatMap(r => r.lines || []).map(l => byId('employees', l.employeeId)).filter(e => e && !e.noTax && !tin16(e.npwp) && digits(e.nik).length !== 16).map(e => e.name);
  return { count: rows.length, missingTin: !tin, noId, xml: `<?xml version="1.0" encoding="utf-8"?>\n<MmPayrollBulk xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">${X('TIN', tin)}<ListOfMmPayroll>${rows.join('')}</ListOfMmPayroll></MmPayrollBulk>` };
}
async function exportBupot() {
  const periods = [...new Set(DB.payruns.map(r => r.period))].sort().reverse();
  if (!periods.length) { toast('Belum ada penggajian', 'err'); return; }
  const m = openModal({ title: 'Ekspor pajak & BPJS penggajian', size: 'md', body: `<form class="stack-form" onsubmit="return false">
      ${field('Masa (periode gaji)', `<select class="input" name="period">${periods.map(p => `<option value="${p}">${periodLabel(p)}</option>`).join('')}</select>`)}
      <div class="stack">
        <button class="btn" type="button" data-x="bupot">${icon('download', 16)} e-Bupot PPh 21 bulanan (XML Coretax · BPMP)</button>
        <button class="btn" type="button" data-x="bpjs">${icon('download', 16)} Rekap iuran BPJS (Excel)</button>
        <button class="btn" type="button" data-x="a1">${icon('print', 16)} Bukti potong 1721-A1 setahun (cetak)</button>
      </div>
      <p class="muted small">XML disusun mengikuti templat impor Bukti Potong Bulanan Pegawai Tetap (BPMP) di Coretax. Periksa NPWP/NIK 16 digit karyawan dan NITKU perusahaan sebelum mengunggah. Rekap BPJS dapat disalin ke SIPP (BPJS Ketenagakerjaan) dan EDABU (BPJS Kesehatan).</p></form>`, footer: '<button class="btn" data-close>Tutup</button>' });
  m.el.addEventListener('click', e => {
    const b = e.target.closest('[data-x]'); if (!b) return;
    const period = $('[name=period]', m.el).value;
    if (b.dataset.x === 'bupot') {
      const r = bupotXML(period);
      if (!r.count) { toast('Tidak ada karyawan yang dipotong PPh 21 pada masa ini', 'err'); return; }
      if (r.missingTin) toast('NPWP perusahaan belum diisi di Pengaturan', 'err');
      if (r.noId.length) toast('NIK/NPWP 16 digit belum lengkap: ' + r.noId.join(', '), 'err');
      download(`ebupot-pph21-${period}.xml`, r.xml, 'application/xml'); toast(`${r.count} bukti potong diekspor`);
    } else if (b.dataset.x === 'bpjs') exportBpjs(period);
    else { m.close(); openA1(period.slice(0, 4)); }
  });
}
function exportBpjs(period) {
  const head = ['No', 'NIK', 'Nama', 'No. karyawan', 'Upah dilaporkan', 'BPJS Kes perusahaan', 'BPJS Kes karyawan', 'JHT perusahaan', 'JHT karyawan', 'JKK', 'JKM', 'JP perusahaan', 'JP karyawan', 'Total iuran'];
  const rows = [], tot = new Array(head.length).fill(0);
  let i = 0;
  for (const r of payrunsOf(period)) for (const l of r.lines || []) {
    const e = byId('employees', l.employeeId) || {};
    const v = [num(l.base) + num(l.allowance) - num(l.deduct), l.kesC, l.kesE, l.jhtC, l.jhtE, l.jkk, l.jkm, l.jpC, l.jpE].map(num);
    const total = v.slice(1).reduce((a, b) => a + b, 0);
    rows.push([++i, e.nik || '', e.name || l.name, e.employeeNo || '', ...v, total]);
    [...v, total].forEach((x, k) => { tot[k + 4] += x; });
  }
  if (!rows.length) { toast('Tidak ada data gaji pada masa ini', 'err'); return; }
  downloadBlob(`rekap-bpjs-${period}.xlsx`, xlsxBlob([{ name: 'BPJS ' + period, rows: [[`Rekap iuran BPJS ${DB.company.name} · ${periodLabel(period)}`], head, ...rows, ['', '', 'TOTAL', '', ...tot.slice(4)]], bold: [0, 1, rows.length + 2], widths: [5, 20, 26, 12, ...Array(10).fill(16)] }]));
}
/* Rekap setahun per karyawan untuk formulir 1721-A1 */
function a1Data(empId, year) {
  const L = DB.payruns.filter(r => String(r.period).startsWith(year)).flatMap(r => (r.lines || []).filter(l => l.employeeId === empId).map(l => ({ ...l, period: r.period })));
  const e = byId('employees', empId) || {};
  const s = k => round2(sum(L, l => num(l[k])));
  const priorYear = String(e.priorYear || '') === String(year);
  const gaji = round2(s('base') - s('deduct') + (priorYear ? num(e.priorBruto) : 0));
  const tunj = round2(s('allowance') + s('allowanceVar') + s('overtime'));
  const premi = round2(s('jkk') + s('jkm') + s('kesC'));
  const bonus = s('bonus');
  const bruto = round2(gaji + tunj + premi + bonus);
  const bj = Math.min(Math.round(bruto * 0.05), 6000000);
  const iuran = round2(s('jhtE') + s('jpE') + (priorYear ? num(e.priorIuran) : 0));
  const neto = round2(bruto - bj - iuran);
  const ptkp = ptkpAmount(e.ptkp);
  const pkp = Math.max(0, Math.floor((neto - ptkp) / 1000) * 1000);
  const terutang = pasal17(pkp);
  const dipotong = round2(s('pph21') + (priorYear ? num(e.priorPph21) : 0));
  const months = L.map(l => +l.period.slice(5)).sort((a, b) => a - b);
  return { e, year, gaji, tunj, premi, bonus, bruto, bj, iuran, neto, ptkp, pkp, terutang, dipotong, from: months[0] || 1, to: months.at(-1) || 12, count: L.length };
}
function openA1(year) {
  const emps = DB.employees.filter(e => DB.payruns.some(r => String(r.period).startsWith(year) && (r.lines || []).some(l => l.employeeId === e.id)));
  if (!emps.length) { toast('Tidak ada data gaji tahun ' + year, 'err'); return; }
  const co = DB.company, n = v => _nf.format(Math.round(v));
  const doc = d => `<div class="a1 pd"><div class="a1-head"><div><b>BUKTI PEMOTONGAN PAJAK PENGHASILAN PASAL 21</b><br>BAGI PEGAWAI TETAP ATAU PENERIMA PENSIUN BERKALA</div><div class="a1-form">FORMULIR 1721-A1<br><span class="muted small">Masa ${String(d.from).padStart(2, '0')}–${String(d.to).padStart(2, '0')} · ${d.year}</span></div></div>
    <table class="a1-id"><tr><td>Pemotong</td><td><b>${esc(co.legalName || co.name)}</b> · NPWP ${esc(co.npwp || '—')}</td></tr>
      <tr><td>Penerima</td><td><b>${esc(d.e.name)}</b> · NPWP/NIK ${esc(d.e.npwp || d.e.nik || '—')} · ${esc(d.e.position || '')} · Status ${esc(d.e.ptkp || 'TK/0')}</td></tr></table>
    <table class="a1-tbl">
      <tr class="sec"><td colspan="3">A. Penghasilan bruto</td></tr>
      <tr><td>1</td><td>Gaji / pensiun atau THT/JHT</td><td class="num">${n(d.gaji)}</td></tr>
      <tr><td>2</td><td>Tunjangan PPh</td><td class="num">0</td></tr>
      <tr><td>3</td><td>Tunjangan lainnya, uang lembur, dan sebagainya</td><td class="num">${n(d.tunj)}</td></tr>
      <tr><td>4</td><td>Honorarium dan imbalan lain sejenisnya</td><td class="num">0</td></tr>
      <tr><td>5</td><td>Premi asuransi yang dibayar pemberi kerja</td><td class="num">${n(d.premi)}</td></tr>
      <tr><td>6</td><td>Natura dan kenikmatan lainnya</td><td class="num">0</td></tr>
      <tr><td>7</td><td>Tantiem, bonus, gratifikasi, jasa produksi, dan THR</td><td class="num">${n(d.bonus)}</td></tr>
      <tr class="tot"><td>8</td><td>Jumlah penghasilan bruto (1 s.d. 7)</td><td class="num">${n(d.bruto)}</td></tr>
      <tr class="sec"><td colspan="3">B. Pengurangan</td></tr>
      <tr><td>9</td><td>Biaya jabatan</td><td class="num">${n(d.bj)}</td></tr>
      <tr><td>10</td><td>Iuran terkait pensiun atau hari tua (JHT, JP)</td><td class="num">${n(d.iuran)}</td></tr>
      <tr class="tot"><td>11</td><td>Jumlah pengurangan</td><td class="num">${n(d.bj + d.iuran)}</td></tr>
      <tr class="sec"><td colspan="3">C. Penghitungan PPh Pasal 21</td></tr>
      <tr><td>12</td><td>Jumlah penghasilan neto (8 − 11)</td><td class="num">${n(d.neto)}</td></tr>
      <tr><td>13</td><td>Penghasilan neto masa sebelumnya</td><td class="num">0</td></tr>
      <tr><td>14</td><td>Penghasilan neto setahun</td><td class="num">${n(d.neto)}</td></tr>
      <tr><td>15</td><td>Penghasilan tidak kena pajak (PTKP)</td><td class="num">${n(d.ptkp)}</td></tr>
      <tr><td>16</td><td>Penghasilan kena pajak setahun</td><td class="num">${n(d.pkp)}</td></tr>
      <tr><td>17</td><td>PPh Pasal 21 atas penghasilan kena pajak setahun</td><td class="num">${n(d.terutang)}</td></tr>
      <tr><td>18</td><td>PPh Pasal 21 yang telah dipotong masa sebelumnya</td><td class="num">0</td></tr>
      <tr class="tot"><td>19</td><td>PPh Pasal 21 terutang</td><td class="num">${n(d.terutang)}</td></tr>
      <tr class="tot"><td>20</td><td>PPh Pasal 21 yang telah dipotong dan dilunasi</td><td class="num">${n(d.dipotong)}</td></tr>
      ${Math.abs(d.terutang - d.dipotong) >= 1 ? `<tr><td></td><td class="${d.terutang > d.dipotong ? 'neg' : ''}">${d.terutang > d.dipotong ? 'Kurang dipotong' : 'Lebih dipotong'} (selisih)</td><td class="num">${n(Math.abs(d.terutang - d.dipotong))}</td></tr>` : ''}
    </table>
    <div class="pd-signs"><div class="pd-sign"><div>${esc((co.address || '').split('\n').pop() || '')}, ${fmtDate(d.year + '-12-31')}</div><div class="pd-sign-line">${esc(co.invoiceTemplate?.signName || '')}</div><div class="muted small">Pemotong pajak</div></div></div></div>`;
  const m = openModal({ title: 'Bukti potong 1721-A1 · ' + year, size: 'xl', cls: 'printable', body: `<div class="filters no-print"><select class="input" data-a1-emp><option value="">Semua karyawan (${emps.length})</option>${emps.map(e => `<option value="${e.id}">${esc(e.name)}</option>`).join('')}</select></div><div data-a1></div>`, footer: `<button class="btn" data-close>Tutup</button><button class="btn primary" data-a1-print>${icon('print', 16)} Cetak / PDF</button>` });
  const draw = () => { const id = $('[data-a1-emp]', m.el).value; $('[data-a1]', m.el).innerHTML = (id ? emps.filter(e => e.id === id) : emps).map(e => doc(a1Data(e.id, year))).join('<div class="page-break"></div>'); };
  $('[data-a1-emp]', m.el).onchange = draw; draw();
  $('[data-a1-print]', m.el).onclick = () => window.print();
}

/* Kolom barcode di formulir produk + tombol pindai */
ITEM_EXT.push({
  fields: it => field('Barcode (EAN/UPC/kode sendiri; kosong = pakai SKU)', `<div class="input-group"><input class="input" name="barcode" value="${esc(it.barcode || '')}" placeholder="mis. 8991234567890"><button class="btn" type="button" data-scan-barcode title="Pindai dengan kamera">${icon('camera', 16)}</button></div>`),
  bind: f => { const b = $('[data-scan-barcode]', f); if (b) b.onclick = () => openScanner(code => { f.barcode.value = code; }); },
  read: (f, out, d) => {
    out.barcode = String(d.barcode || '').trim();
    const dup = out.barcode && DB.items.find(i => i.id !== out.id && (i.barcode === out.barcode || i.sku === out.barcode));
    if (dup) { toast(`Barcode sudah dipakai oleh ${dup.name}`, 'err'); return false; }
  },
});
