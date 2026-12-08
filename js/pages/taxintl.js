'use strict';
/* =========================================================
   Batch AK — Pajak lanjutan
   1. PPh 26 & P3B: data SKD/DGT lawan transaksi luar negeri, tarif P3B otomatis, rekap & draf e-Bupot 26
   2. Natura & kenikmatan (PMK 66/2023): batas pengecualian, objek PPh 21 masuk penggajian, natura bukan pegawai ke koreksi fiskal
   3. PPN Kegiatan Membangun Sendiri (KMS) — PMK 61/2022
   4. Kalender PBB & pajak kendaraan bermotor (PKB/STNK)
   ========================================================= */
SYS_ACCOUNTS.push(
  ['a1580', '1-1580', 'Aset dalam Penyelesaian', 'fa', 'cip'],
  ['a2345', '2-2345', 'Utang PPN Kegiatan Membangun Sendiri', 'ocl', 'ppn_kms'],
  ['a6830', '6-6830', 'Beban Pajak Daerah (PBB & PKB)', 'expense', 'local_tax'],
);
PPH_TYPES.pph26 = { label: 'PPh 26', rate: 20, desc: 'Penghasilan ke wajib pajak luar negeri (bunga, royalti, jasa, sewa) — tarif P3B bila ada SKD/DGT' };
TAX_KINDS.pph26 = { label: 'PPh 26', sys: 'pph26' };
TAX_KINDS.ppn_kms = { label: 'PPN KMS', sys: 'ppn_kms' };
TAX_KINDS.local = { label: 'Pajak daerah (PBB/PKB)' };

/* ---------------------------------------------------------
   1. PPh 26 & P3B
   --------------------------------------------------------- */
const P3B_INC = { svc: 'Jasa / laba usaha', int: 'Bunga', roy: 'Royalti', rent: 'Sewa', div: 'Dividen', other: 'Lainnya' };
/* Tarif efektif untuk lawan transaksi luar negeri pada tanggal tertentu: tarif P3B hanya bila SKD/DGT berlaku */
function p3bRate(v, date, kind) {
  const p = v?.p3b; if (!p) return { rate: 20, ok: false, why: 'Belum ada data P3B' };
  const k = kind || p.kind || 'svc', r = p.rates?.[k];
  if (r === '' || r == null) return { rate: 20, ok: false, why: 'Tarif P3B untuk jenis penghasilan ini belum diisi' };
  if (!p.skdNo) return { rate: 20, ok: false, why: 'SKD/DGT belum ada' };
  if (p.skdFrom && date < p.skdFrom) return { rate: 20, ok: false, why: 'SKD belum berlaku' };
  if (p.skdTo && date > p.skdTo) return { rate: 20, ok: false, why: 'SKD kedaluwarsa ' + fmtDate(p.skdTo) };
  return { rate: num(r), ok: true, why: `P3B ${p.country || ''} · SKD ${p.skdNo}` };
}
/* Daftar pemotongan PPh 26 dalam rentang tanggal: tagihan/pengeluaran + dividen */
function pph26Rows(from, to) {
  const rows = [];
  for (const [type, coll] of [['bill', 'bills'], ['expense', 'expenses']]) for (const d of DB[coll].filter(d => d.pphType === 'pph26' && d.date >= from && d.date <= to)) {
    const v = getVendor(d.vendorId || d.payeeId) || {}, t = purchaseTotals(d), r = fx(d), chk = p3bRate(v, d.date);
    rows.push({ type, id: d.id, number: d.number, date: d.date, name: v.name || '?', country: v.p3b?.country || '', tin: v.p3b?.tin || '', kind: v.p3b?.kind || 'svc', gross: round2(t.subtotal * r), rate: num(d.pphRate), tax: round2(t.pph * r), skd: v.p3b?.skdNo || '', warn: num(d.pphRate) < 20 && !chk.ok ? chk.why : '' });
  }
  for (const d of (DB.dividends || []).filter(d => d.paidDate && d.paidDate >= from && d.paidDate <= to)) for (const a of d.alloc.filter(a => a.taxKind === 'pph26')) {
    const h = byId('shareholders', a.holderId) || {};
    rows.push({ type: 'dividend', id: d.id, number: d.number, date: d.paidDate, name: h.name || '?', country: h.country || '', tin: h.tin || '', kind: 'div', gross: a.gross, rate: a.rate, tax: a.tax, skd: h.skd ? 'ada' : '', warn: a.rate < 20 && !h.skd ? 'SKD/DGT belum ada' : '' });
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date));
}
function pph26View(params, head) {
  const year = +(params.y || todayISO().slice(0, 4)), m = params.m || '', from = m ? `${year}-${m}-01` : `${year}-01-01`, to = m ? monthEnd(from) : `${year}-12-31`;
  const R = pph26Rows(from, to), F = DB.vendors.filter(v => v.p3b), w = can('write');
  const mSel = `<select class="input" data-p26-m><option value="">Setahun</option>${MONTHS_LONG.map((l, i) => { const k = String(i + 1).padStart(2, '0'); return `<option value="${k}" ${k === m ? 'selected' : ''}>${l}</option>`; }).join('')}</select>`;
  return head + twYearSel(year, 'pph26', `${mSel}${R.length ? `<button type="button" class="btn" data-p26-xlsx="${from}|${to}">${icon('download', 16)} Draf e-Bupot 26</button>` : ''}`) +
    `<div class="kpis row"><div class="kpi"><span>Penghasilan bruto</span><b>${money(sum(R, r => r.gross))}</b></div><div class="kpi"><span>PPh 26 dipotong</span><b>${money(sum(R, r => r.tax))}</b></div><div class="kpi"><span>Memakai tarif P3B</span><b>${R.filter(r => r.rate < 20).length}</b></div><div class="kpi ${R.some(r => r.warn) ? 'warn' : ''}"><span>Perlu dicek</span><b>${R.filter(r => r.warn).length}</b></div></div>` +
    dataTable([{ h: 'Tanggal', f: r => fmtDate(r.date) }, { h: 'Dokumen', f: r => r.type === 'dividend' ? esc(r.number) : `<a href="#" data-open="${r.type}" data-id="${r.id}">${esc(r.number || '—')}</a>` }, { h: 'Penerima', f: r => `${esc(r.name)}<div class="muted small">${esc(r.country)}${r.tin ? ' · TIN ' + esc(r.tin) : ''}</div>` },
      { h: 'Jenis', f: r => esc(P3B_INC[r.kind] || r.kind) }, { h: 'Bruto', cls: 'num', f: r => money(r.gross) }, { h: 'Tarif', cls: 'num', f: r => r.rate + '%' }, { h: 'PPh 26', cls: 'num', f: r => money(r.tax) }, { h: 'SKD/DGT', f: r => r.warn ? `<span class="pill st-overdue" title="${esc(r.warn)}">${esc(r.warn)}</span>` : esc(r.skd || '—') }], R, { empty: 'Tidak ada PPh 26 pada periode ini. Pilih "PPh 26" pada kolom PPh dipotong di tagihan/pengeluaran.' }) +
    `<div class="card"><h3>Lawan transaksi luar negeri (P3B)</h3>${w ? `<div class="filters"><button type="button" class="btn" data-p3b>${icon('plus', 16)} Data P3B pemasok</button></div>` : ''}` +
    dataTable([{ h: 'Pemasok', f: v => `<a href="#" data-p3b="${v.id}">${esc(v.name)}</a>` }, { h: 'Negara', f: v => esc(v.p3b.country || '') }, { h: 'TIN', f: v => esc(v.p3b.tin || '') }, { h: 'Tarif P3B', f: v => Object.entries(v.p3b.rates || {}).filter(([, r]) => r !== '' && r != null).map(([k, r]) => `${P3B_INC[k]} ${r}%`).join(' · ') || '—' },
      { h: 'SKD/DGT', f: v => { const c = p3bRate(v, todayISO()); return `${esc(v.p3b.skdNo || '—')}${v.p3b.skdTo ? `<div class="muted small">s.d. ${fmtDate(v.p3b.skdTo)}</div>` : ''}${c.ok ? '' : ` <span class="pill st-partial">${esc(c.why)}</span>`}`; } }], F, { empty: 'Belum ada.' }) + `</div>
    <p class="muted small">PPh 26 20% dari jumlah bruto atas bunga, royalti, sewa, imbalan jasa, dan dividen kepada wajib pajak luar negeri (selain BUT). Tarif P3B hanya boleh dipakai bila penerima menyerahkan SKD/DGT yang sah (PER-25/PJ/2018) dan memenuhi syarat penerima manfaat. Setor tanggal 15 dan lapor SPT Masa PPh Unifikasi tanggal 20 bulan berikutnya. Draf e-Bupot perlu diperiksa sebelum diunggah.</p>`;
}
function openP3b(id) {
  const vs = DB.vendors.filter(v => v.active !== false);
  if (!vs.length) return toast('Belum ada pemasok', 'err');
  const v = id ? byId('vendors', id) : null, p = v?.p3b || { country: '', tin: '', kind: 'svc', rates: {}, skdNo: '', skdFrom: '', skdTo: '' };
  const m = openModal({ title: 'Data P3B / SKD', body: `<form data-p3f onsubmit="return false"><div class="grid g2">${field('Pemasok', `<select class="input" name="vid" ${id ? 'disabled' : ''}>${options(vs, id || '')}</select>`)}${field('Negara domisili', `<input class="input" name="country" value="${esc(p.country || '')}">`)}
    ${field('Nomor pajak luar negeri (TIN)', `<input class="input" name="tin" value="${esc(p.tin || '')}">`)}${field('Jenis penghasilan utama', `<select class="input" name="kind">${Object.entries(P3B_INC).map(([k, l]) => `<option value="${k}" ${k === p.kind ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}</div>
    <h4>Tarif menurut P3B (%) — kosongkan bila tidak diatur</h4><div class="grid g3">${Object.entries(P3B_INC).map(([k, l]) => field(l, `<input class="input num" type="number" step="any" name="r_${k}" value="${p.rates?.[k] ?? ''}">`)).join('')}</div>
    <div class="grid g3">${field('Nomor SKD/DGT', `<input class="input" name="skdNo" value="${esc(p.skdNo || '')}">`)}${field('Berlaku mulai', `<input class="input" type="date" name="skdFrom" value="${p.skdFrom || ''}">`)}${field('Berlaku s.d.', `<input class="input" type="date" name="skdTo" value="${p.skdTo || ''}">`)}</div>
    <p class="muted small">Contoh: jasa tanpa BUT di Indonesia umumnya 0% menurut pasal laba usaha; bunga/royalti mengikuti P3B masing-masing negara.</p></form>`,
    footer: `${v?.p3b ? '<button class="btn ghost danger" data-del>Hapus data P3B</button>' : ''}<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>` });
  const f = $('[data-p3f]', m.el);
  const save = async p3b => { const vv = byId('vendors', id || f.vid.value), x = { ...vv }; if (p3b) x.p3b = p3b; else delete x.p3b; try { await commitBatch([{ coll: 'vendors', data: x }], 'P3B ' + vv.name); m.close(); toast('Data P3B disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
  $('[data-ok]', m.el).onclick = () => save({ country: f.country.value.trim(), tin: f.tin.value.trim(), kind: f.kind.value, rates: Object.fromEntries(Object.keys(P3B_INC).map(k => [k, f['r_' + k].value === '' ? '' : num(f['r_' + k].value)])), skdNo: f.skdNo.value.trim(), skdFrom: f.skdFrom.value, skdTo: f.skdTo.value });
  const del = $('[data-del]', m.el); if (del) del.onclick = () => save(null);
}
/* Formulir tagihan/pengeluaran: memilih PPh 26 (atau mengganti pemasok) mengisi tarif sesuai P3B/SKD */
document.addEventListener('change', e => {
  const t = e.target, f = t.form; if (!f || !f.pphType || !['pphType', 'vendorId', 'payee', 'date'].includes(t.name) || f.pphType.value !== 'pph26') return;
  const vid = f.vendorId?.value || (f.payee?.value || '').replace(/^vendor:/, ''), v = getVendor(vid); if (!v?.p3b) return;
  const c = p3bRate(v, f.date?.value || todayISO());
  if (f.pphRate) { f.pphRate.value = c.rate; f.pphRate.title = c.why; f.pphRate.dispatchEvent(new Event('input', { bubbles: true })); }
  if (!c.ok) toast('PPh 26 20%: ' + c.why);
});

/* ---------------------------------------------------------
   2. Natura & kenikmatan (PMK 66/2023)
   --------------------------------------------------------- */
/* lim: batas pengecualian; per: 'y' per tahun, 'm' per bulan; ex: seluruhnya dikecualikan; tax: seluruhnya objek */
const NAT_KIND = {
  meal: { l: 'Makanan/minuman untuk seluruh pegawai', ex: true },
  holiday: { l: 'Bingkisan hari raya keagamaan', lim: 3000000, per: 'y' },
  equip: { l: 'Peralatan & fasilitas kerja (laptop, ponsel, pulsa, seragam, K3)', ex: true },
  sports: { l: 'Fasilitas olahraga (selain golf, pacuan kuda, olahraga otomotif, dsb.)', lim: 1500000, per: 'y' },
  sportsx: { l: 'Olahraga mewah (golf, pacuan kuda, balap perahu, terbang layang, otomotif)', tax: true },
  housing: { l: 'Tempat tinggal (bukan kolektif)', lim: 2000000, per: 'm' },
  housingc: { l: 'Tempat tinggal kolektif / asrama', ex: true },
  medical: { l: 'Pelayanan kesehatan (kecelakaan/penyakit kerja, darurat, lanjutan)', ex: true },
  remote: { l: 'Fasilitas di daerah tertentu (terpencil)', ex: true },
  vehicle: { l: 'Kendaraan & fasilitas pribadi lainnya', tax: true },
  other: { l: 'Natura/kenikmatan lain', tax: true },
};
/* Bagian kena pajak per catatan: batas dihitung kumulatif per karyawan, per jenis, per tahun/bulan sesuai urutan tanggal */
function naturaSplit(year) {
  const L = DB.natura.filter(n => n.employeeId && n.date.slice(0, 4) === String(year)).sort((a, b) => a.date.localeCompare(b.date) || String(a.id).localeCompare(String(b.id))), used = {};
  return L.map(n => {
    const K = NAT_KIND[n.kind] || NAT_KIND.other, v = num(n.value);
    if (K.ex) return { n, exempt: v, taxable: 0 };
    if (K.tax || !K.lim) return { n, exempt: 0, taxable: v };
    const key = `${n.employeeId}|${n.kind}|${K.per === 'm' ? n.date.slice(0, 7) : year}`, left = Math.max(0, K.lim - (used[key] || 0)), ex = Math.min(v, left);
    used[key] = (used[key] || 0) + v;
    return { n, exempt: ex, taxable: round2(v - ex) };
  });
}
function naturaTaxable(empId, period) {
  if (!DB.natura?.length) return 0;
  return round2(sum(naturaSplit(String(period).slice(0, 4)).filter(x => x.n.employeeId === empId && x.n.date.slice(0, 7) === String(period).slice(0, 7)), x => x.taxable));
}
function pageNatura(params) {
  const year = +(params.y || todayISO().slice(0, 4)), w = can('write'), S = naturaSplit(year), ext = DB.natura.filter(n => !n.employeeId && n.date.slice(0, 4) === String(year));
  const byEmp = {}; for (const x of S) { const e = byEmp[x.n.employeeId] || (byEmp[x.n.employeeId] = { exempt: 0, taxable: 0 }); e.exempt += x.exempt; e.taxable += x.taxable; }
  const extND = round2(sum(ext.filter(n => !n.nominatif), n => num(n.value)));
  return pageHead('Natura & Kenikmatan', `${w ? `<button class="btn primary" data-nat>${icon('plus', 16)} Catat natura</button>` : ''}`, 'Imbalan dalam bentuk barang/fasilitas (PMK 66/2023): batas pengecualian per jenis, bagian yang menjadi objek PPh 21 masuk otomatis ke penggajian bulan yang sama, dan natura kepada bukan pegawai untuk koreksi fiskal.') + tabs(PAY_TABS, '#/natura') +
    `<div class="filters"><select class="input" data-nat-y>${[0, 1, 2].map(i => +todayISO().slice(0, 4) - i).map(y => `<option ${y === year ? 'selected' : ''}>${y}</option>`).join('')}</select>${w && extND ? `<button class="btn" data-nat-fisc="${year}">Masukkan natura bukan pegawai ke koreksi fiskal</button>` : ''}</div>
    <div class="kpis row"><div class="kpi"><span>Natura pegawai</span><b>${money(sum(S, x => num(x.n.value)))}</b></div><div class="kpi"><span>Dikecualikan</span><b>${money(sum(S, x => x.exempt))}</b></div><div class="kpi"><span>Objek PPh 21</span><b>${money(sum(S, x => x.taxable))}</b></div><div class="kpi ${extND ? 'warn' : ''}"><span>Bukan pegawai tanpa daftar nominatif</span><b>${money(extND)}</b></div></div>` +
    dataTable([{ h: 'Tanggal', f: x => fmtDate(x.n.date) }, { h: 'Penerima', f: x => x.n.employeeId ? esc(byId('employees', x.n.employeeId)?.name || '?') : `${esc(x.n.recipient || '')} <span class="muted small">(bukan pegawai)</span>` }, { h: 'Jenis', f: x => `<span class="small">${esc((NAT_KIND[x.n.kind] || NAT_KIND.other).l)}</span><div class="muted small">${esc(x.n.desc || '')}</div>` },
      { h: 'Nilai', cls: 'num', f: x => money(num(x.n.value)) }, { h: 'Dikecualikan', cls: 'num', f: x => x.n.employeeId ? money(x.exempt) : '—' }, { h: 'Objek PPh 21', cls: 'num', f: x => x.n.employeeId ? (x.taxable ? `<b>${money(x.taxable)}</b>` : money(0)) : (x.n.nominatif ? '<span class="muted small">nominatif</span>' : '<span class="pill st-partial">koreksi fiskal</span>') },
      { h: '', cls: 'right', f: x => w ? `<button class="btn sm link" data-nat="${x.n.id}">Ubah</button>` : '' }], [...S, ...ext.map(n => ({ n, exempt: 0, taxable: 0 }))].sort((a, b) => b.n.date.localeCompare(a.n.date)), { empty: 'Belum ada natura dicatat.' }) +
    `<div class="card"><h3>Ringkasan per karyawan ${year}</h3>` + dataTable([{ h: 'Karyawan', f: ([id]) => esc(byId('employees', id)?.name || '?') }, { h: 'Dikecualikan', cls: 'num', f: ([, v]) => money(v.exempt) }, { h: 'Objek PPh 21', cls: 'num', f: ([, v]) => money(v.taxable) }], Object.entries(byEmp), { empty: '—' }) + `</div>
    <p class="muted small">Nilai natura = biaya yang dikeluarkan pemberi kerja (atau nilai pasar). Bagian kena pajak ditambahkan ke penghasilan bruto PPh 21 pada proses gaji bulan tanggal natura (tidak menambah gaji tunai); proses ulang gaji bila natura dicatat setelah gaji diproses. Sejak UU HPP, natura untuk pegawai dapat dibiayakan oleh pemberi kerja; natura/hadiah kepada pihak lain hanya dapat dibiayakan sebagai biaya promosi/jamuan dengan daftar nominatif.</p>`;
}
function openNatura(id) {
  const n = id ? structuredClone(byId('natura', id)) : { date: todayISO(), employeeId: '', kind: 'meal', value: '', desc: '', recipient: '', nominatif: false };
  const emps = DB.employees.filter(e => e.active !== false || e.id === n.employeeId);
  const m = openModal({ title: id ? 'Ubah natura' : 'Catat natura', body: `<form data-nf onsubmit="return false"><div class="grid g2">${field('Tanggal', `<input class="input" type="date" name="date" value="${n.date}">`)}${field('Penerima', `<select class="input" name="emp"><option value="">— Bukan pegawai (relasi, pelanggan) —</option>${options(emps, n.employeeId)}</select>`)}
    ${field('Jenis', `<select class="input" name="kind">${Object.entries(NAT_KIND).map(([k, v]) => `<option value="${k}" ${k === n.kind ? 'selected' : ''}>${v.l}</option>`).join('')}</select>`)}${field('Nilai (Rp)', `<input class="input num" type="number" step="any" name="value" value="${n.value}">`)}
    ${field('Keterangan', `<input class="input" name="desc" value="${esc(n.desc || '')}">`)}${field('Nama penerima (bukan pegawai)', `<input class="input" name="recipient" value="${esc(n.recipient || '')}">`)}</div>
    <label class="check"><input type="checkbox" name="nominatif" ${n.nominatif ? 'checked' : ''}> Bukan pegawai: tercantum dalam daftar nominatif biaya promosi/jamuan</label><p class="muted small" data-nat-hint></p></form>`,
    footer: `${id ? '<button class="btn ghost danger" data-del>Hapus</button>' : ''}<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>` });
  const f = $('[data-nf]', m.el), hint = () => { const K = NAT_KIND[f.kind.value]; $('[data-nat-hint]', f).textContent = K.ex ? 'Dikecualikan dari objek PPh 21.' : K.tax ? 'Seluruhnya objek PPh 21.' : `Dikecualikan s.d. ${money(K.lim)} per ${K.per === 'm' ? 'bulan' : 'tahun'} per pegawai.`; };
  f.kind.addEventListener('change', hint); hint();
  $('[data-ok]', m.el).onclick = async () => {
    const v = { ...n, id: id || uid(), date: f.date.value, employeeId: f.emp.value, kind: f.kind.value, value: num(f.value.value), desc: f.desc.value.trim(), recipient: f.recipient.value.trim(), nominatif: f.nominatif.checked };
    if (!(v.value > 0)) return toast('Isi nilai natura', 'err'); if (!v.employeeId && !v.recipient) return toast('Isi nama penerima', 'err');
    const ran = v.employeeId && DB.payruns.some(r => r.period === v.date.slice(0, 7) && (r.lines || []).some(l => l.employeeId === v.employeeId));
    try { await commitBatch([{ coll: 'natura', data: v }], 'Natura'); m.close(); toast(ran ? 'Natura disimpan — gaji bulan ini sudah diproses; buka & simpan ulang penggajian agar PPh 21 ikut dihitung' : 'Natura disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
  const del = $('[data-del]', m.el); if (del) del.onclick = async () => { if (!confirm('Hapus catatan natura?')) return; try { await commitBatch([{ coll: 'natura', id, delete: true }], 'Hapus natura'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}
async function naturaToFiscal(year) {
  const amt = round2(sum(DB.natura.filter(n => !n.employeeId && !n.nominatif && n.date.slice(0, 4) === String(year)), n => num(n.value))), tag = '[Natura] ', man = { ...((DB.company.fiscalManual || {})[year] || {}) };
  man.items = [...(man.items || []).filter(x => !String(x.desc).startsWith(tag)), ...(amt ? [{ desc: tag + 'Natura/hadiah kepada bukan pegawai tanpa daftar nominatif', amount: amt }] : [])];
  await saveCompany({ ...DB.company, fiscalManual: { ...(DB.company.fiscalManual || {}), [year]: man } }); toast('Koreksi fiskal diperbarui'); refresh();
}

/* ---------------------------------------------------------
   3. PPN Kegiatan Membangun Sendiri (PMK 61/2022)
   --------------------------------------------------------- */
const kmsRate = () => num(DB.company.kmsRate) || 2.2;
/* Biaya per bulan = mutasi debit akun proyek (selain jurnal PPN KMS) + biaya tambahan manual */
function kmsMonths(p) {
  const by = {};
  if (p.acct) for (const x of ledger().filter(x => x.acct === p.acct && x.dr > 0 && x.date >= (p.start || '0000') && !(p.end && x.date > p.end))) {
    if (x.type === 'journal' && (getTxn('journal', x.id)?.kmsId)) continue; const k = x.date.slice(0, 7); by[k] = round2((by[k] || 0) + x.dr - 0);
  }
  for (const s of p.spends || []) { const k = s.date.slice(0, 7); by[k] = round2((by[k] || 0) + num(s.amount)); }
  return Object.keys(by).sort().map(k => ({ period: k, base: by[k], ppn: Math.round(by[k] * kmsRate() / 100), posted: p.posted?.[k] }));
}
function kmsJournal(p, period, amt, alloc = numberAllocator()) {
  return { id: uid(), number: alloc('journal'), date: monthEnd(period + '-01'), memo: `PPN KMS ${p.name} — ${periodName(period)}`, kmsId: p.id, kmsPeriod: period, created: new Date().toISOString(),
    lines: [{ acct: p.acct || sysAcct('cip').id, debit: amt, credit: 0, desc: 'PPN KMS dikapitalisasi ke biaya bangunan' }, { acct: sysAcct('ppn_kms').id, debit: 0, credit: amt, desc: 'Utang PPN KMS ' + periodName(period) }] };
}
function kmsView(params, head) {
  const w = can('write'), L = DB.kmsProjects;
  return head + `<div class="filters">${w ? `<button type="button" class="btn primary" data-kms>${icon('plus', 16)} Proyek bangunan</button>` : ''}${can('admin') ? `<button type="button" class="btn ghost" data-kms-rate>Tarif efektif: ${_nf.format(kmsRate())}%</button>` : ''}</div>` +
    L.map(p => { const M = kmsMonths(p), un = M.filter(x => !x.posted && x.ppn > 0);
      return `<div class="card"><div class="row" style="justify-content:space-between"><h3>${esc(p.name)} <span class="muted small">${esc(p.location || '')} · ${_nf.format(num(p.area))} m²</span></h3><div>${w ? `<button type="button" class="btn sm" data-kms="${p.id}">Ubah</button><button type="button" class="btn sm" data-kms-spend="${p.id}">Biaya manual</button>${un.length ? `<button type="button" class="btn sm primary" data-kms-post="${p.id}">Bukukan PPN KMS (${un.length} bulan)</button>` : ''}` : ''}</div></div>
        ${num(p.area) < 200 ? '<div class="alert warn">Luas bangunan di bawah 200 m² — bukan objek PPN KMS.</div>' : ''}` +
        dataTable([{ h: 'Masa', f: x => periodName(x.period) }, { h: 'Biaya membangun', cls: 'num', f: x => money(x.base) }, { h: `PPN KMS (${_nf.format(kmsRate())}%)`, cls: 'num', f: x => money(x.ppn) }, { h: 'Jurnal', f: x => x.posted ? `<a href="#" data-open="journal" data-id="${x.posted}">${esc(getTxn('journal', x.posted)?.number || 'ada')}</a>` : '<span class="pill st-partial">Belum</span>' }], M, { empty: 'Belum ada biaya pada akun proyek.' }) +
        `<p class="small">Total biaya ${money(sum(M, x => x.base))} · PPN KMS ${money(sum(M, x => x.ppn))}</p></div>`; }).join('') +
    (L.length ? '' : '<div class="card empty">Belum ada proyek bangunan sendiri.</div>') +
    `<p class="muted small">PPN KMS terutang atas kegiatan membangun bangunan sendiri seluas ≥200 m² yang tidak dilakukan dalam kegiatan usaha, sebesar 20% × tarif PPN × jumlah biaya (tidak termasuk harga tanah), terutang setiap bulan pengeluaran biaya. Setor paling lambat tanggal 15 dan lapor tanggal 20 bulan berikutnya. PPN KMS tidak dapat dikreditkan, sehingga dikapitalisasi ke harga perolehan bangunan. Sesuaikan tarif efektif dengan ketentuan tarif PPN yang berlaku.</p>`;
}
function openKms(id) {
  const p = id ? structuredClone(byId('kmsProjects', id)) : { name: '', location: '', area: '', start: todayISO(), end: '', acct: sysAcct('cip')?.id, spends: [], posted: {} };
  const m = openModal({ title: id ? p.name : 'Proyek bangunan sendiri', body: `<form data-kf onsubmit="return false"><div class="grid g2">${field('Nama bangunan *', `<input class="input" name="name" value="${esc(p.name)}">`)}${field('Lokasi', `<input class="input" name="location" value="${esc(p.location || '')}">`)}
    ${field('Luas bangunan (m²)', `<input class="input num" type="number" step="any" name="area" value="${p.area}">`)}${field('Akun biaya pembangunan', acctSel('acct', p.acct, a => ['fa', 'oca', 'ona'].includes(a.type)))}${field('Mulai', `<input class="input" type="date" name="start" value="${p.start || ''}">`)}${field('Selesai', `<input class="input" type="date" name="end" value="${p.end || ''}">`)}</div>
    <p class="muted small">Catat pembelian material & upah tukang ke akun ini (mis. Aset dalam Penyelesaian). Harga tanah jangan dicatat di akun ini.</p></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => {
    const f = $('[data-kf]', m.el); if (!f.name.value.trim()) return toast('Isi nama', 'err');
    try { await commitBatch([{ coll: 'kmsProjects', data: { ...p, id: id || uid(), name: f.name.value.trim(), location: f.location.value.trim(), area: num(f.area.value), acct: f.acct.value, start: f.start.value, end: f.end.value } }], 'Proyek KMS'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openKmsSpend(id) {
  const p = byId('kmsProjects', id);
  const m = openModal({ title: 'Biaya manual · ' + p.name, body: `<form data-ks onsubmit="return false"><div class="grid g3">${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Keterangan', '<input class="input" name="desc">')}${field('Jumlah', '<input class="input num" type="number" step="any" name="amount">')}</div>
    <p class="muted small">Untuk biaya yang tidak lewat akun proyek (mis. dibayar pribadi pemilik).</p></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Tambah</button>' });
  $('[data-ok]', m.el).onclick = async () => {
    const f = $('[data-ks]', m.el); if (!(num(f.amount.value) > 0)) return toast('Isi jumlah', 'err');
    try { await commitBatch([{ coll: 'kmsProjects', data: { ...p, spends: [...(p.spends || []), { id: uid(), date: f.date.value, desc: f.desc.value.trim(), amount: num(f.amount.value) }] } }], 'Biaya KMS'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
async function kmsPost(id) {
  const p = byId('kmsProjects', id), un = kmsMonths(p).filter(x => !x.posted && x.ppn > 0); if (!un.length) return;
  if (!await closeGuard(un.map(x => monthEnd(x.period + '-01')))) return;
  const alloc = numberAllocator(), posted = { ...(p.posted || {}) }, ops = [];
  for (const x of un) { const j = kmsJournal(p, x.period, x.ppn, alloc); posted[x.period] = j.id; ops.push({ coll: 'journals', data: j }); }
  try { await commitBatch([...ops, { coll: 'kmsProjects', data: { ...p, posted } }], 'PPN KMS'); toast(`${ops.length} jurnal PPN KMS dibuat`); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
}

/* ---------------------------------------------------------
   4. PBB & pajak kendaraan
   --------------------------------------------------------- */
const LT_KIND = { pbb: 'PBB-P2 (tanah & bangunan)', pkb: 'PKB (pajak kendaraan tahunan)', stnk: 'Perpanjangan STNK 5 tahunan' };
/* Tenggat tahunan: PBB pada tanggal jatuh tempo SPPT; PKB pada tanggal STNK; STNK 5 tahun sejak tahun dasar */
function ltDue(x, year) {
  const md = (x.dueMD || (x.kind === 'pbb' ? '08-31' : '01-01')).slice(-5);
  if (x.kind === 'stnk' && ((year - +(x.baseYear || year)) % 5 !== 0 || year < +(x.baseYear || year))) return null;
  const d = `${year}-${md}`; return d.slice(5) === '02-29' && !(year % 4 === 0) ? `${year}-02-28` : d;
}
const ltPaid = (x, year) => (x.payments || []).find(p => p.year === year);
function ltList(from, to) {
  const out = [];
  for (const x of DB.localTaxes) for (let y = +from.slice(0, 4); y <= +to.slice(0, 4); y++) { const d = ltDue(x, y); if (d && d >= from && d <= to) out.push({ x, year: y, due: d, paid: ltPaid(x, y) }); }
  return out.sort((a, b) => a.due.localeCompare(b.due));
}
TAXCAL_EXT.push((from, to) => ltList(from, to).map(r => ({ key: `local:${r.x.id}:${r.year}`, kind: 'local', action: 'setor', period: String(r.year), due: r.due, date: r.due, label: `${r.x.kind === 'pbb' ? 'PBB' : r.x.kind === 'pkb' ? 'PKB' : 'STNK'} · ${r.x.name}`, fixed: num(r.paid?.amount) || num(r.x.amount) || 0 })));
function localTaxView(params, head) {
  const today = todayISO(), y = +today.slice(0, 4), w = can('write');
  const R = ltList(`${y}-01-01`, `${y + 1}-12-31`).filter(r => !r.paid || r.year === y);
  return head + `<div class="filters">${w ? `<button type="button" class="btn primary" data-lt>${icon('plus', 16)} Objek pajak</button>` : ''}${w && DB.assets.some(a => /kendaraan|mobil|motor|truk/i.test((a.name || '') + ' ' + (byId('accounts', a.assetAcct || a.acct)?.name || '')) && !DB.localTaxes.some(x => x.assetId === a.id)) ? '<button type="button" class="btn" data-lt-import>Ambil kendaraan dari aset tetap</button>' : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Objek</span><b>${DB.localTaxes.length}</b></div><div class="kpi"><span>Tagihan ${y} belum dibayar</span><b>${money(sum(R.filter(r => r.year === y && !r.paid), r => num(r.x.amount)))}</b></div><div class="kpi ${R.some(r => !r.paid && r.due < today) ? 'warn' : ''}"><span>Lewat jatuh tempo</span><b>${R.filter(r => !r.paid && r.due < today).length}</b></div><div class="kpi"><span>Dibayar ${y}</span><b>${money(sum(DB.localTaxes.flatMap(x => (x.payments || []).filter(p => p.year === y)), p => num(p.amount)))}</b></div></div>` +
    dataTable([{ h: 'Jatuh tempo', f: r => `<b>${fmtDate(r.due)}</b>` }, { h: 'Objek', f: r => `<a href="#" data-lt="${r.x.id}">${esc(r.x.name)}</a><div class="muted small">${esc(LT_KIND[r.x.kind])} · ${esc(r.x.ref || '')}${r.x.region ? ' · ' + esc(r.x.region) : ''}</div>` },
      { h: 'Perkiraan', cls: 'num', f: r => money(num(r.x.amount)) }, { h: 'Status', f: r => r.paid ? `<span class="pill st-paid">Dibayar ${fmtDate(r.paid.date)} · ${money(num(r.paid.amount))}</span>` : (() => { const d = daysBetween(today, r.due); return `<span class="pill ${d < 0 ? 'st-overdue' : d <= 30 ? 'st-partial' : 'st-open'}">${d < 0 ? `Terlambat ${-d} hari` : `${d} hari lagi`}</span>`; })() },
      { h: '', cls: 'right', f: r => w && !r.paid ? `<button type="button" class="btn sm link" data-lt-pay="${r.x.id}|${r.year}">Bayar</button>` : '' }], R, { empty: 'Belum ada objek PBB/kendaraan.' }) +
    `<p class="muted small">PBB-P2 jatuh tempo sesuai SPPT (umumnya 6 bulan sejak SPPT terbit; banyak daerah 31 Agustus). PKB dibayar setiap tahun pada tanggal STNK; STNK diperpanjang tiap 5 tahun (ganti pelat). Keterlambatan dikenai sanksi administratif sesuai perda (UU HKPD). PBB & PKB atas aset yang dipakai untuk usaha dapat dibiayakan secara fiskal. Tenggat ini juga tampil di Kalender pajak.</p>`;
}
function openLocalTax(id, preset = {}) {
  const x = id ? structuredClone(byId('localTaxes', id)) : { kind: 'pbb', name: '', ref: '', region: '', dueMD: '', amount: '', baseYear: '', assetId: '', payments: [], ...preset };
  const m = openModal({ title: id ? x.name : 'Objek PBB / kendaraan', body: `<form data-lf onsubmit="return false"><div class="grid g2">${field('Jenis', `<select class="input" name="kind">${Object.entries(LT_KIND).map(([k, l]) => `<option value="${k}" ${k === x.kind ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}${field('Nama objek *', `<input class="input" name="name" value="${esc(x.name)}" placeholder="Gudang Cikarang / Avanza B 1234 XYZ">`)}
    ${field('NOP / nomor polisi', `<input class="input" name="ref" value="${esc(x.ref || '')}">`)}${field('Pemda / Samsat', `<input class="input" name="region" value="${esc(x.region || '')}">`)}
    ${field('Tanggal jatuh tempo (setiap tahun)', `<input class="input" type="date" name="due" value="${x.dueMD ? '2000-' + x.dueMD.slice(-5) : ''}">`)}${field('Perkiraan jumlah / tahun', `<input class="input num" type="number" step="any" name="amount" value="${x.amount}">`)}
    ${field('Tahun dasar STNK (5 tahunan)', `<input class="input" type="number" name="baseYear" value="${x.baseYear || ''}">`)}${field('Aset tetap', `<select class="input" name="assetId"><option value="">—</option>${options(DB.assets, x.assetId)}</select>`)}</div><p class="muted small">Tahun pada tanggal jatuh tempo diabaikan; yang dipakai tanggal dan bulannya.</p></form>`,
    footer: `${id ? '<button class="btn ghost danger" data-del>Hapus</button>' : ''}<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>` });
  const f = $('[data-lf]', m.el);
  $('[data-ok]', m.el).onclick = async () => {
    if (!f.name.value.trim()) return toast('Isi nama objek', 'err');
    const v = { ...x, id: id || uid(), kind: f.kind.value, name: f.name.value.trim(), ref: f.ref.value.trim(), region: f.region.value.trim(), dueMD: f.due.value ? f.due.value.slice(5) : '', amount: num(f.amount.value), baseYear: f.baseYear.value, assetId: f.assetId.value };
    try { await commitBatch([{ coll: 'localTaxes', data: v }], 'Objek pajak daerah'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
  const del = $('[data-del]', m.el); if (del) del.onclick = async () => { if (!confirm('Hapus objek ini?')) return; try { await commitBatch([{ coll: 'localTaxes', id, delete: true }], 'Hapus objek'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}
function ltPayJournal(x, year, date, amount, bankAcct, alloc = numberAllocator()) {
  return { id: uid(), number: alloc('journal'), date, memo: `${x.kind === 'pbb' ? 'PBB' : x.kind === 'pkb' ? 'PKB' : 'Perpanjangan STNK'} ${year} — ${x.name}`, localTaxId: x.id, created: new Date().toISOString(),
    lines: [{ acct: sysAcct('local_tax').id, debit: amount, credit: 0, desc: `${LT_KIND[x.kind]} ${year} ${x.ref || ''}`.trim(), classId: x.classId || '' }, { acct: bankAcct, debit: 0, credit: amount, desc: x.name }] };
}
function openLtPay(key) {
  const [id, ys] = key.split('|'), x = byId('localTaxes', id), year = +ys;
  const m = openModal({ title: `Bayar ${x.name} · ${year}`, body: `<form data-lp onsubmit="return false"><div class="grid g3">${field('Tanggal bayar', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Jumlah (termasuk denda)', `<input class="input num" type="number" step="any" name="amount" value="${num(x.amount) || ''}">`)}${field('Dibayar dari', acctSel('acct', firstBank(), a => a.type === 'bank'))}</div></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Bayar</button>' });
  $('[data-ok]', m.el).onclick = async () => {
    const f = $('[data-lp]', m.el), amt = num(f.amount.value); if (!(amt > 0)) return toast('Isi jumlah', 'err'); if (!await closeGuard([f.date.value])) return;
    const j = ltPayJournal(x, year, f.date.value, amt, f.acct.value);
    try {
      await commitBatch([{ coll: 'journals', data: j }, { coll: 'localTaxes', data: { ...x, amount: num(x.amount) || amt, payments: [...(x.payments || []).filter(p => p.year !== year), { year, date: f.date.value, amount: amt, journalId: j.id }] } }], 'Bayar ' + x.name);
      await saveCompany({ ...DB.company, taxDone: { ...(DB.company.taxDone || {}), [`local:${x.id}:${year}`]: { date: f.date.value, amount: amt, ref: j.number } } });
      m.close(); toast('Pembayaran dicatat'); refresh();
    } catch (e) { toast(errMsg(e), 'err'); }
  };
}
async function ltImportAssets() {
  const vs = DB.assets.filter(a => /kendaraan|mobil|motor|truk/i.test((a.name || '') + ' ' + (byId('accounts', a.assetAcct || a.acct)?.name || '')) && !DB.localTaxes.some(x => x.assetId === a.id));
  const ops = vs.map(a => ({ coll: 'localTaxes', data: { id: uid(), kind: 'pkb', name: a.name, ref: '', region: '', dueMD: (a.date || a.purchaseDate || todayISO()).slice(5, 10), amount: 0, baseYear: (a.date || a.purchaseDate || todayISO()).slice(0, 4), assetId: a.id, payments: [] } }));
  if (!ops.length) return;
  try { await commitBatch(ops, 'Impor kendaraan'); toast(`${ops.length} kendaraan ditambahkan — lengkapi nomor polisi & jumlah PKB`); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
}

/* ---------------------------------------------------------
   Navigasi & klik
   --------------------------------------------------------- */
TAX_VIEWS.push(['pph26', 'PPh 26 & P3B'], ['kms', 'PPN KMS'], ['local', 'PBB & PKB']);
TAX_VIEW_FN.pph26 = pph26View; TAX_VIEW_FN.kms = kmsView; TAX_VIEW_FN.local = localTaxView;
PAY_TABS.push(['#/natura', 'Natura']);
Object.assign(FISCAL_SYS_DEFAULT, { local_tax: '' });
CLICK_EXT.push(
  ['[data-p3b]', (x, e, { W }) => { e.preventDefault(); return W(() => openP3b(x.dataset.p3b || null)); }],
  ['[data-p26-xlsx]', x => {
    const [from, to] = x.dataset.p26Xlsx.split('|'), R = pph26Rows(from, to);
    const rows = [['Masa pajak', 'Tanggal pemotongan', 'Nama penerima', 'Negara', 'TIN', 'Jenis penghasilan', 'Penghasilan bruto', 'Tarif (%)', 'PPh 26', 'Fasilitas', 'Nomor SKD/DGT', 'Dokumen referensi']];
    for (const r of R) rows.push([r.date.slice(0, 7), r.date, r.name, r.country, r.tin, P3B_INC[r.kind] || r.kind, r.gross, r.rate, r.tax, r.rate < 20 ? 'P3B' : 'Tanpa fasilitas', r.skd, r.number]);
    downloadBlob(`draf-ebupot26-${from.slice(0, 7)}.xlsx`, xlsxBlob([{ name: 'PPh 26', rows }])); return true;
  }],
  ['[data-nat]', (x, e, { W }) => W(() => openNatura(x.dataset.nat || null))],
  ['[data-nat-fisc]', (x, e, { W }) => W(() => naturaToFiscal(+x.dataset.natFisc))],
  ['[data-kms]', (x, e, { W }) => W(() => openKms(x.dataset.kms || null))],
  ['[data-kms-spend]', (x, e, { W }) => W(() => openKmsSpend(x.dataset.kmsSpend))],
  ['[data-kms-post]', (x, e, { W }) => W(() => kmsPost(x.dataset.kmsPost))],
  ['[data-kms-rate]', (x, e, { A }) => A(async () => { const v = prompt('Tarif efektif PPN KMS (% dari biaya)', kmsRate()); if (v == null || !(num(v) > 0)) return; try { await saveCompany({ ...DB.company, kmsRate: num(v) }); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-lt]', (x, e, { W }) => { e.preventDefault(); return W(() => openLocalTax(x.dataset.lt || null)); }],
  ['[data-lt-pay]', (x, e, { W }) => W(() => openLtPay(x.dataset.ltPay))],
  ['[data-lt-import]', (x, e, { W }) => W(() => ltImportAssets())],
);
document.addEventListener('change', e => {
  const t = e.target;
  if (t.matches?.('[data-nat-y]')) setQuery({ y: t.value });
  if (t.matches?.('[data-p26-m]')) setQuery({ m: t.value });
});
