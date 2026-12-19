'use strict';
/* =========================================================
   Batch AV — Kawasan berikat / KITE (IT Inventory) & freight forwarder / PPJK
   ========================================================= */
Object.assign(IND_MODS, {
  bonded: ['Kawasan berikat & KITE', 'IT Inventory: dokumen BC 2.3/4.0/2.5/2.6.1/2.6.2/2.7/3.0, laporan pemasukan & pengeluaran per dokumen pabean, mutasi bahan baku/barang jadi/mesin/sisa, realisasi KITE (konversi BOM) dan batas waktu ekspor.', '#/bonded'],
  freight: ['Freight forwarder & PPJK', 'Job per pengiriman (B/L, AWB, kontainer), biaya & margin per job, dana talangan pelanggan (bukan pendapatan & tanpa PPN), PPN besaran tertentu 1,1% atas jasa pengurusan transportasi.', '#/freight'],
});
Object.assign(IND_ACCTS, {
  bonded: [],
  freight: [['4-5340', 'Pendapatan Jasa Freight Forwarding', 'income', 'ff_rev'], ['5-5610', 'Biaya Freight & Handling', 'cogs', 'ff_cost'], ['1-1470', 'Piutang Dana Talangan Pelanggan', 'oca', 'ff_reimb']],
});
const csvOf = (head, rows) => [head, ...rows].map(r => r.map(v => { const s = String(v ?? ''); return /[",;\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\n');

/* ---------------------------------------------------------
   1. Kawasan berikat & KITE
   --------------------------------------------------------- */
const BC_TYPES = {
  '2.3': ['in', 'BC 2.3', 'Impor ke kawasan berikat dari luar negeri'],
  '4.0': ['in', 'BC 4.0', 'Pemasukan barang asal tempat lain dalam daerah pabean (lokal)'],
  '2.6.2': ['in', 'BC 2.6.2', 'Pemasukan kembali dari subkontrak/perbaikan'],
  '2.7m': ['in', 'BC 2.7 masuk', 'Pemasukan dari kawasan berikat lain'],
  '2.0K': ['in', 'BC 2.0 KITE', 'Impor bahan baku dengan fasilitas KITE'],
  '3.0': ['out', 'BC 3.0', 'Ekspor'],
  '2.5': ['out', 'BC 2.5', 'Pengeluaran ke tempat lain dalam daerah pabean (impor untuk dipakai)'],
  '2.6.1': ['out', 'BC 2.6.1', 'Pengeluaran sementara untuk subkontrak/perbaikan'],
  '4.1': ['out', 'BC 4.1', 'Pengeluaran barang asal lokal ke tempat lain dalam daerah pabean'],
  '2.7k': ['out', 'BC 2.7 keluar', 'Pengeluaran ke kawasan berikat lain'],
};
const KB_CAT = { raw: 'Bahan baku & penolong', fg: 'Barang jadi', wip: 'Barang dalam proses', machine: 'Mesin & peralatan', scrap: 'Barang sisa & scrap' };
const bondCfg = () => ({ facility: 'kb', skep: '', kiteMonths: 12, ...(DB.company.bonded || {}) });
const kbCat = it => it?.kbCat || (it?.bom?.length ? 'fg' : 'raw');
const bcDir = d => BC_TYPES[d.bc]?.[0];
const bcLabel = d => BC_TYPES[d.bc]?.[1] || d.bc;
const bcValue = d => round2(sum(d.lines || [], l => num(l.value)));
/* Laporan pemasukan / pengeluaran per dokumen pabean */
function bcRegister(dir, from, to) {
  const out = [];
  for (const d of DB.bondedDocs.filter(d => bcDir(d) === dir && d.regDate >= from && d.regDate <= to).sort((a, b) => a.regDate.localeCompare(b.regDate) || String(a.regNo).localeCompare(String(b.regNo))))
    for (const l of d.lines || []) { const it = getItem(l.itemId) || {}; out.push({ doc: d, bc: bcLabel(d), aju: d.aju || '', regNo: d.regNo || '', regDate: d.regDate, party: d.party || '', ref: d.ref || '', itemId: l.itemId, sku: it.sku || '', name: it.name || l.desc || '', unit: it.unit || 'pcs', hs: l.hs || it.hs || '', qty: num(l.qty), cur: d.currency || HOME_CUR, value: num(l.value) }); }
  return out;
}
/* Laporan pertanggungjawaban mutasi per kategori: saldo awal, pemasukan, pengeluaran, penyesuaian, saldo akhir, stok opname, selisih */
function bcMutation(cat, from, to, M = stockMovesAll()) {
  const items = DB.items.filter(i => i.type === 'inventory' && kbCat(i) === cat), rows = [];
  const IN = new Set(['start', 'buy', 'make', 'return_in']), OUT = new Set(['sale', 'use', 'return_out']);
  for (const it of items) {
    let open = 0, inq = 0, outq = 0, adj = 0;
    for (const x of M) { if (x.itemId !== it.id || x.date > to) continue; if (x.date < from) { open += x.qty; continue; } if (x.kind === 'adj') adj += x.qty; else if (IN.has(x.kind) && x.qty > 0) inq += x.qty; else if (OUT.has(x.kind) || x.qty < 0) outq -= x.qty; else inq += x.qty; }
    const close = round2(open + inq - outq + adj), cnt = DB.stockAdjustments.filter(a => a.date >= from && a.date <= to).flatMap(a => (a.lines || []).filter(l => l.itemId === it.id && l.counted != null).map(l => ({ date: a.date, counted: num(l.counted) }))).sort((a, b) => a.date.localeCompare(b.date)).pop();
    const docIn = round2(sum(bcRegister('in', from, to).filter(r => r.itemId === it.id), r => r.qty)), docOut = round2(sum(bcRegister('out', from, to).filter(r => r.itemId === it.id), r => r.qty));
    const tracked = !!it.kbCat || DB.bondedDocs.some(d => (d.lines || []).some(l => l.itemId === it.id));
    rows.push({ itemId: it.id, tracked, sku: it.sku || '', name: it.name, unit: it.unit || 'pcs', open: round2(open), inq: round2(inq), outq: round2(outq), adj: round2(adj), close, opname: cnt ? cnt.counted : null, diff: cnt ? round2(cnt.counted - close) : 0, docIn, docOut });
  }
  return rows.filter(r => r.open || r.inq || r.outq || r.adj || r.close);
}
/* Realisasi KITE: bahan impor fasilitas KITE dianggap terpakai oleh barang jadi yang diekspor (BC 3.0) menurut BOM, dialokasikan FIFO */
function kiteRealize(asOf = todayISO()) {
  const months = num(bondCfg().kiteMonths) || 12, L = [];
  for (const d of DB.bondedDocs.filter(d => d.bc === '2.0K').sort((a, b) => a.regDate.localeCompare(b.regDate))) {
    const tv = bcValue(d) || 1;
    for (const l of d.lines || []) { const share = num(l.value) / tv; L.push({ doc: d, itemId: l.itemId, qty: num(l.qty), used: 0, duty: round2((num(d.duty?.bm) + num(d.duty?.ppn) + num(d.duty?.pph)) * share), deadline: addMonthsKeep(d.regDate, months), exports: [] }); }
  }
  for (const e of DB.bondedDocs.filter(d => d.bc === '3.0' && d.regDate <= asOf).sort((a, b) => a.regDate.localeCompare(b.regDate)))
    for (const l of e.lines || []) for (const c of getItem(l.itemId)?.bom || []) {
      let need = round2(num(l.qty) * num(c.qty));
      for (const k of L.filter(k => k.itemId === c.itemId && k.doc.regDate <= e.regDate && e.regDate <= k.deadline)) { if (need <= 0) break; const take = Math.min(need, round2(k.qty - k.used)); if (take <= 0) continue; k.used = round2(k.used + take); need = round2(need - take); k.exports.push({ peb: e.regNo, date: e.regDate, fg: l.itemId, fgQty: num(l.qty), qty: take }); }
    }
  return L.map(k => { const left = round2(k.qty - k.used), dutyLeft = k.qty ? round2(k.duty * left / k.qty) : 0; return { ...k, left, dutyLeft, status: left <= 0.0001 ? 'done' : asOf > k.deadline ? 'overdue' : daysBetween(asOf, k.deadline) <= 60 ? 'soon' : 'open' }; });
}
function pageBonded(params) {
  const head = pageHead('Kawasan Berikat &amp; KITE', '', 'IT Inventory yang dapat diakses Bea Cukai: setiap pemasukan dan pengeluaran barang dicatat per dokumen pabean, mutasi barang dihitung dari buku persediaan, dan fasilitas KITE dipantau sampai bahan baku direalisasikan ekspor.') + indTabs('#/bonded');
  if (!indOn('bonded')) return head + indGate('bonded');
  const v = params.v || 'docs', w = can('write'), from = params.from || todayISO().slice(0, 7) + '-01', to = params.to || todayISO(), cat = params.cat || 'raw', c = bondCfg();
  const seg = `<nav class="seg">${[['docs', 'Dokumen pabean'], ['in', 'Pemasukan'], ['out', 'Pengeluaran'], ['mut', 'Mutasi barang'], ['kite', 'Realisasi KITE']].map(([k, l]) => `<a href="#/bonded?v=${k}&from=${from}&to=${to}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  const per = `<div class="filters"><label>Dari <input class="input" type="date" value="${from}" data-bd-from></label><label>Sampai <input class="input" type="date" value="${to}" data-bd-to></label>${v === 'mut' ? `<select class="input" data-bd-cat>${Object.entries(KB_CAT).map(([k, l]) => `<option value="${k}" ${cat === k ? 'selected' : ''}>${l}</option>`).join('')}</select>` : ''}${['in', 'out', 'mut', 'kite'].includes(v) ? `<button class="btn" data-bd-csv="${v}|${from}|${to}|${cat}">${icon('download', 16)} CSV</button>` : ''}</div>`;
  const top = `<div class="filters">${w ? `<button class="btn primary" data-bd>${icon('plus', 16)} Dokumen BC</button>` : ''}${can('admin') ? `<button class="btn" data-bd-cfg>${icon('gear', 16)} Fasilitas &amp; kategori barang</button>` : ''}<span class="muted small">${c.facility === 'kite' ? 'KITE' : c.facility === 'gb' ? 'Gudang berikat' : 'Kawasan berikat'}${c.skep ? ' · ' + esc(c.skep) : ''}</span></div>`;
  if (v === 'in' || v === 'out') {
    const R = bcRegister(v, from, to);
    return head + seg + per + dataTable([{ h: 'Dokumen', f: r => `<b>${r.bc}</b><div class="muted small">Aju ${esc(r.aju)}</div>` }, { h: 'No. & tgl daftar', f: r => `${esc(r.regNo)}<div class="muted small">${fmtDate(r.regDate)}</div>` }, { h: v === 'in' ? 'Pengirim' : 'Penerima', f: r => esc(r.party) }, { h: 'Kode barang', f: r => esc(r.sku) }, { h: 'Nama barang', f: r => esc(r.name) + (r.hs ? `<div class="muted small">HS ${esc(r.hs)}</div>` : '') }, { h: 'Satuan', f: r => esc(r.unit) }, { h: 'Jumlah', cls: 'num', f: r => _nf.format(r.qty) }, { h: 'Nilai', cls: 'num', f: r => `${r.cur !== HOME_CUR ? r.cur + ' ' : ''}${_nf.format(r.value)}` }], R, { empty: 'Tidak ada dokumen pada periode ini.' });
  }
  if (v === 'mut') {
    const R = bcMutation(cat, from, to);
    return head + seg + per + dataTable([{ h: 'Kode', f: r => esc(r.sku) }, { h: 'Nama barang', f: r => esc(r.name) }, { h: 'Satuan', f: r => esc(r.unit) }, { h: 'Saldo awal', cls: 'num', f: r => _nf.format(r.open) }, { h: 'Pemasukan', cls: 'num', f: r => _nf.format(r.inq) + (r.tracked && round2(r.docIn - r.inq) && ['raw', 'machine'].includes(cat) ? `<div class="neg small">dok. ${_nf.format(r.docIn)}</div>` : '') }, { h: 'Pengeluaran', cls: 'num', f: r => _nf.format(r.outq) + (r.tracked && cat === 'fg' && round2(r.docOut - r.outq) ? `<div class="neg small">dok. ${_nf.format(r.docOut)}</div>` : '') },
      { h: 'Penyesuaian', cls: 'num', f: r => r.adj ? _nf.format(r.adj) : '—' }, { h: 'Saldo akhir', cls: 'num', f: r => `<b>${_nf.format(r.close)}</b>` }, { h: 'Stok opname', cls: 'num', f: r => r.opname == null ? '—' : _nf.format(r.opname) }, { h: 'Selisih', cls: 'num', f: r => r.opname == null ? '—' : r.diff ? `<span class="neg">${_nf.format(r.diff)}</span>` : '0' }], R, { empty: 'Tidak ada mutasi untuk kategori ini.' }) +
      '<p class="muted small">Mutasi dihitung dari buku persediaan (pembelian, produksi, pemakaian, penjualan, retur, stok opname). Angka merah "dok." menandai selisih antara mutasi buku dan jumlah pada dokumen pabean periode yang sama: periksa pemasukan/pengeluaran yang belum dibuatkan dokumen BC.</p>';
  }
  if (v === 'kite') {
    const K = kiteRealize(to), dl = K.filter(k => k.status !== 'done');
    return head + seg + per + `<div class="kpis row"><div class="kpi"><span>Bahan KITE belum direalisasi</span><b>${dl.length}</b></div><div class="kpi"><span>BM &amp; PDRI dibebaskan belum direalisasi</span><b>${money(sum(dl, k => k.dutyLeft))}</b></div><div class="kpi"><span>Lewat batas waktu</span><b class="${K.some(k => k.status === 'overdue') ? 'neg' : ''}">${money(sum(K.filter(k => k.status === 'overdue'), k => k.dutyLeft))}</b></div></div>` +
      dataTable([{ h: 'Dokumen impor', f: k => `<b>${esc(k.doc.regNo)}</b><div class="muted small">${fmtDate(k.doc.regDate)}</div>` }, { h: 'Bahan baku', f: k => esc(getItem(k.itemId)?.name || '?') }, { h: 'Diimpor', cls: 'num', f: k => _nf.format(k.qty) }, { h: 'Direalisasi ekspor', cls: 'num', f: k => _nf.format(k.used) + (k.exports.length ? `<div class="muted small">${k.exports.map(e => esc(e.peb)).join(', ')}</div>` : '') }, { h: 'Sisa', cls: 'num', f: k => _nf.format(k.left) },
        { h: 'Bea & pajak atas sisa', cls: 'num', f: k => money(k.dutyLeft) }, { h: 'Batas realisasi', f: k => fmtDate(k.deadline) + (k.status === 'overdue' ? ' <span class="pill st-overdue">lewat</span>' : k.status === 'soon' ? ' <span class="pill">≤ 60 hari</span>' : k.status === 'done' ? ' <span class="pill st-paid">selesai</span>' : '') }], K, { empty: 'Belum ada dokumen impor KITE (BC 2.0 KITE).' }) +
      '<p class="muted small">Konversi memakai resep produksi (BOM) barang jadi yang diekspor dengan BC 3.0. Sisa bahan yang tidak direalisasikan sampai batas waktu wajib dilunasi bea masuk & PDRI-nya (atau jaminan dicairkan) beserta sanksi administrasi.</p>';
  }
  const D = DB.bondedDocs.filter(d => d.regDate >= from && d.regDate <= to).sort((a, b) => b.regDate.localeCompare(a.regDate));
  return head + seg + top + per + dataTable([{ h: 'Jenis', f: d => `<b>${bcLabel(d)}</b><div class="muted small">${BC_TYPES[d.bc]?.[2] || ''}</div>` }, { h: 'No. aju / daftar', f: d => `<a href="#" data-bd="${d.id}">${esc(d.regNo || d.aju)}</a><div class="muted small">${fmtDate(d.regDate)}</div>` }, { h: 'Pihak', f: d => esc(d.party || '') + (d.ref ? `<div class="muted small">${esc(d.ref)}</div>` : '') },
    { h: 'Barang', f: d => (d.lines || []).map(l => `${_nf.format(num(l.qty))} ${esc(getItem(l.itemId)?.name || '')}`).join('<br>') }, { h: 'Nilai', cls: 'num', f: d => `${d.currency && d.currency !== HOME_CUR ? d.currency + ' ' : ''}${_nf.format(bcValue(d))}` }, { h: 'Bea & pajak', cls: 'num', f: d => num(d.duty?.bm) + num(d.duty?.ppn) + num(d.duty?.pph) ? money(num(d.duty.bm) + num(d.duty.ppn) + num(d.duty.pph)) + (['2.3', '2.0K', '2.7m'].includes(d.bc) ? '<div class="muted small">ditangguhkan/dibebaskan</div>' : '') : '—' }], D, { empty: 'Belum ada dokumen pabean pada periode ini.' });
}
function openBondCfg() {
  const c = bondCfg(), I = DB.items.filter(i => i.type === 'inventory');
  const m = openModal({ title: 'Fasilitas & kategori barang', size: 'lg', body: `<form data-bcf onsubmit="return false"><div class="grid g3">${field('Fasilitas', `<select class="input" name="facility">${[['kb', 'Kawasan berikat'], ['gb', 'Gudang berikat'], ['kite', 'KITE (pembebasan / pengembalian)']].map(([k, l]) => `<option value="${k}" ${c.facility === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}${field('No. SKEP / NIPER', `<input class="input" name="skep" value="${esc(c.skep)}">`)}${field('Batas realisasi KITE (bulan)', `<input class="input num" type="number" name="kiteMonths" value="${c.kiteMonths}">`)}</div>
    <table class="table compact"><thead><tr><th>Barang</th><th>Kategori IT Inventory</th><th>Pos tarif (HS)</th></tr></thead><tbody>${I.map(i => `<tr data-it="${i.id}"><td>${esc(i.name)}</td><td><select class="input" name="cat">${Object.entries(KB_CAT).map(([k, l]) => `<option value="${k}" ${kbCat(i) === k ? 'selected' : ''}>${l}</option>`).join('')}</select></td><td><input class="input" name="hs" value="${esc(i.hs || '')}" placeholder="0000.00.00"></td></tr>`).join('')}</tbody></table></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-bcf]', m.el);
  $('[data-ok]', m.el).onclick = async () => {
    const ops = $$('tr[data-it]', f).map(tr => { const i = getItem(tr.dataset.it), cat = $('[name=cat]', tr).value, hs = $('[name=hs]', tr).value.trim(); return (i.kbCat || kbCat(i)) !== cat || (i.hs || '') !== hs || !i.kbCat ? { coll: 'items', data: { ...i, kbCat: cat, hs } } : null; }).filter(Boolean);
    try { await saveCompany({ ...DB.company, bonded: { facility: f.facility.value, skep: f.skep.value.trim(), kiteMonths: num(f.kiteMonths.value) || 12 } }); if (ops.length) await commitBatch(ops, 'Kategori IT Inventory'); m.close(); toast('Disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openBondDoc(id) {
  const d = id ? structuredClone(byId('bondedDocs', id)) : { bc: '2.3', aju: '', regNo: '', regDate: todayISO(), party: '', ref: '', currency: HOME_CUR, lines: [{ itemId: '', qty: 0, value: 0 }], duty: {} };
  const I = DB.items.filter(i => i.type === 'inventory');
  const lrow = l => `<tr data-bl><td><select class="input" name="itemId">${options(I, l.itemId, { blank: '— Barang —' })}</select></td><td><input class="input" name="hs" value="${esc(l.hs || '')}" style="width:110px"></td><td><input class="input num" type="number" step="any" name="qty" value="${num(l.qty) || ''}"></td><td><input class="input num" type="number" step="any" name="value" value="${num(l.value) || ''}"></td></tr>`;
  const m = openModal({ title: id ? bcLabel(d) + ' · ' + (d.regNo || d.aju) : 'Dokumen pabean baru', size: 'lg', body: `<form data-bdocf onsubmit="return false"><div class="grid g3">${field('Jenis dokumen', `<select class="input" name="bc">${Object.entries(BC_TYPES).map(([k, x]) => `<option value="${k}" ${d.bc === k ? 'selected' : ''}>${x[1]} — ${x[2]}</option>`).join('')}</select>`)}${field('No. aju', `<input class="input" name="aju" value="${esc(d.aju)}">`)}${field('No. pendaftaran *', `<input class="input" name="regNo" value="${esc(d.regNo)}">`)}
    ${field('Tanggal pendaftaran', `<input class="input" type="date" name="regDate" value="${d.regDate}">`)}${field('Pengirim / penerima', `<input class="input" name="party" value="${esc(d.party)}">`)}${field('Ref. faktur / tagihan / surat jalan', `<input class="input" name="ref" value="${esc(d.ref)}">`)}
    ${field('Mata uang nilai', `<input class="input" name="currency" value="${esc(d.currency || HOME_CUR)}">`)}${field('Bea masuk', `<input class="input num" type="number" name="bm" value="${num(d.duty?.bm) || ''}">`)}${field('PPN impor', `<input class="input num" type="number" name="ppn" value="${num(d.duty?.ppn) || ''}">`)}${field('PPh 22 impor', `<input class="input num" type="number" name="pph" value="${num(d.duty?.pph) || ''}">`)}</div>
    <table class="table compact"><thead><tr><th>Barang</th><th>HS</th><th>Jumlah</th><th>Nilai (CIF/FOB/harga)</th></tr></thead><tbody data-bls>${d.lines.map(lrow).join('')}</tbody></table><button type="button" class="btn sm" data-bl-add>${icon('plus', 14)} Baris</button>
    <p class="muted small">Untuk BC 2.3 dan BC 2.0 KITE, bea masuk & PDRI dicatat sebagai nilai yang ditangguhkan/dibebaskan (tidak dijurnal). Untuk BC 2.5, bayar bea & pajak lewat pengeluaran biasa.</p></form>`,
    footer: `${id && can('write') ? '<button class="btn danger" data-del>Hapus</button>' : ''}<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>` });
  const f = $('[data-bdocf]', m.el);
  $('[data-bl-add]', f).onclick = () => $('[data-bls]', f).insertAdjacentHTML('beforeend', lrow({}));
  f.addEventListener('change', e => { if (e.target.name === 'itemId') { const tr = e.target.closest('tr'), it = getItem(e.target.value); if (it?.hs && !$('[name=hs]', tr).value) $('[name=hs]', tr).value = it.hs; } });
  $('[data-del]', m.el)?.addEventListener('click', async () => { if (!confirm('Hapus dokumen ini?')) return; try { await commitBatch([{ coll: 'bondedDocs', id, delete: true }], 'Hapus dokumen BC'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } });
  $('[data-ok]', m.el).onclick = async () => {
    const x = { ...d, id: id || uid(), bc: f.bc.value, aju: f.aju.value.trim(), regNo: f.regNo.value.trim(), regDate: f.regDate.value, party: f.party.value.trim(), ref: f.ref.value.trim(), currency: f.currency.value.trim().toUpperCase() || HOME_CUR, duty: { bm: num(f.bm.value), ppn: num(f.ppn.value), pph: num(f.pph.value) },
      lines: $$('tr[data-bl]', f).map(tr => ({ itemId: $('[name=itemId]', tr).value, hs: $('[name=hs]', tr).value.trim(), qty: num($('[name=qty]', tr).value), value: num($('[name=value]', tr).value) })).filter(l => l.itemId && l.qty) };
    if (!x.regNo) return toast('Isi nomor pendaftaran', 'err'); if (!x.lines.length) return toast('Isi barang', 'err');
    if (DB.bondedDocs.some(o => o.id !== x.id && o.bc === x.bc && o.regNo === x.regNo)) return toast('Nomor pendaftaran sudah dipakai', 'err');
    try { await commitBatch([{ coll: 'bondedDocs', data: x }], 'Dokumen BC'); m.close(); toast('Dokumen disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function bondedCsv(v, from, to, cat) {
  let head, rows;
  if (v === 'in' || v === 'out') { head = ['Jenis dokumen', 'No. aju', 'No. pendaftaran', 'Tgl pendaftaran', v === 'in' ? 'Pengirim' : 'Penerima', 'Kode barang', 'HS', 'Nama barang', 'Satuan', 'Jumlah', 'Mata uang', 'Nilai']; rows = bcRegister(v, from, to).map(r => [r.bc, r.aju, r.regNo, r.regDate, r.party, r.sku, r.hs, r.name, r.unit, r.qty, r.cur, r.value]); }
  else if (v === 'mut') { head = ['Kode barang', 'Nama barang', 'Satuan', 'Saldo awal', 'Pemasukan', 'Pengeluaran', 'Penyesuaian', 'Saldo akhir', 'Stok opname', 'Selisih']; rows = bcMutation(cat, from, to).map(r => [r.sku, r.name, r.unit, r.open, r.inq, r.outq, r.adj, r.close, r.opname ?? '', r.diff]); }
  else { head = ['No. dokumen impor', 'Tgl', 'Bahan', 'Diimpor', 'Direalisasi', 'Sisa', 'Bea & pajak atas sisa', 'Batas realisasi', 'PEB']; rows = kiteRealize(to).map(k => [k.doc.regNo, k.doc.regDate, getItem(k.itemId)?.name || '', k.qty, k.used, k.left, k.dutyLeft, k.deadline, k.exports.map(e => e.peb).join(' ')]); }
  download(`it-inventory-${v}${v === 'mut' ? '-' + cat : ''}-${from}_${to}.csv`, csvOf(head, rows), 'text/csv');
}

/* ---------------------------------------------------------
   2. Freight forwarder & PPJK
   --------------------------------------------------------- */
const FF_MODE = { sea: 'Laut (FCL/LCL)', air: 'Udara', land: 'Darat / trucking' };
const FF_DIR = { import: 'Impor', export: 'Ekspor', domestic: 'Domestik' };
const FF_PPN = { besaran: 'PPN besaran tertentu 1,1% (PMK 71/2022)', normal: 'PPN normal atas jasa (11%)', none: 'Tanpa PPN' };
const FF_ST = { open: 'Berjalan', closed: 'Selesai' };
const ffS = k => sysAcct(k)?.id || '';
const ffRate = j => j.ppnMode === 'besaran' ? round2(num(DB.company.defaultTax ?? 11) * 0.1) : j.ppnMode === 'none' ? 0 : num(DB.company.defaultTax ?? 11);
/* Saldo dana talangan per job: dibayar ke pihak ketiga (debit) dikurangi yang sudah ditagihkan ke pelanggan (kredit) */
const ffReimbOpen = j => j.projectId ? round2(sum(ledger().filter(x => x.proj === j.projectId && x.acct === ffS('ff_reimb')), x => x.dr - x.cr)) : 0;
function ffCalc(j) {
  const inv = DB.invoices.filter(i => i.freightJobId === j.id), rev = round2(sum(inv, i => sum((i.lines || []).filter(l => l.incAcct !== ffS('ff_reimb')), l => lineAmount(l)))), cost = projCost(j.projectId);
  const estRev = round2(sum(j.charges || [], c => c.kind === 'svc' ? num(c.sell) : 0)), estCost = round2(sum(j.charges || [], c => c.kind === 'svc' ? num(c.cost) : 0)), reimbBilled = round2(sum(inv, i => sum((i.lines || []).filter(l => l.incAcct === ffS('ff_reimb')), l => lineAmount(l))));
  return { rev, cost, margin: round2(rev - cost), marginPct: rev ? (rev - cost) / rev * 100 : 0, estRev, estCost, estMargin: round2(estRev - estCost), reimbOpen: ffReimbOpen(j), reimbBilled, billed: inv.length };
}
/* Biaya job: tagihan pemasok — biaya jasa ke HPP freight, dana talangan ke piutang talangan */
function ffCostOps(j, { vendorId, date, lines, taxRate = 0, pphType = '', pphRate = 0, refNo = '' }, alloc = numberAllocator()) {
  return [{ coll: 'bills', data: { id: uid(), number: refNo || `${j.number}/${DB.bills.filter(b => b.freightJobId === j.id).length + 1}`, date, dueDate: addDays(date, 30), vendorId, refNo, taxRate, pphType, pphRate, currency: HOME_CUR, fxRate: 1, projectId: j.projectId, freightJobId: j.id, memo: `${j.number} · ${j.blNo || ''}`.trim(), created: new Date().toISOString(),
    lines: lines.filter(l => num(l.amount)).map(l => ({ itemId: '', acct: l.kind === 'reimb' ? ffS('ff_reimb') : ffS('ff_cost'), desc: l.desc, qty: 1, rate: round2(num(l.amount)), taxable: l.kind !== 'reimb' && taxRate > 0, projectId: j.projectId })) } }];
}
/* Tagihan ke pelanggan: jasa (PPN sesuai mode) + dana talangan tanpa PPN dan bukan pendapatan */
function ffBillOps(j, { date, svc, reimb }, alloc = numberAllocator()) {
  const rate = ffRate(j), lines = [...svc.filter(l => num(l.amount)).map(l => ({ itemId: '', desc: l.desc, qty: 1, rate: round2(num(l.amount)), taxable: rate > 0, incAcct: ffS('ff_rev'), projectId: j.projectId })), ...reimb.filter(l => num(l.amount)).map(l => ({ itemId: '', desc: 'Reimbursement: ' + l.desc, qty: 1, rate: round2(num(l.amount)), taxable: false, incAcct: ffS('ff_reimb'), projectId: j.projectId }))];
  return [{ coll: 'invoices', data: indInvoice(j.customerId, date, lines, { taxRate: rate, freightJobId: j.id, projectId: j.projectId, memo: `${j.number} · ${FF_DIR[j.dir]} ${j.pol || ''}→${j.pod || ''} · ${j.blNo || ''}`, ppnBesaran: j.ppnMode === 'besaran' }, alloc) }];
}
function pageFreight(params) {
  const head = pageHead('Freight Forwarder &amp; PPJK', '', 'Kelola job per pengiriman: biaya jasa dan dana talangan (bea masuk, THC, storage, demurrage) dipisahkan, sehingga margin per job akurat dan reimbursement tidak tercatat sebagai pendapatan maupun dikenai PPN.') + indTabs('#/freight');
  if (!indOn('freight')) return head + indGate('freight');
  const w = can('write'), st = params.st || 'open', J = DB.freightJobs.filter(j => st === 'all' || j.status === st).sort((a, b) => String(b.etd || b.date).localeCompare(String(a.etd || a.date))), O = DB.freightJobs.filter(j => j.status === 'open'), C = O.map(ffCalc);
  return head + `<div class="filters">${w ? `<button class="btn primary" data-ff>${icon('plus', 16)} Job baru</button>` : ''}<nav class="seg">${[['open', 'Berjalan'], ['closed', 'Selesai'], ['all', 'Semua']].map(([k, l]) => `<a href="#/freight?st=${k}" class="${st === k ? 'active' : ''}">${l}</a>`).join('')}</nav></div>` +
    `<div class="kpis row"><div class="kpi"><span>Job berjalan</span><b>${O.length}</b></div><div class="kpi"><span>Dana talangan belum ditagih</span><b>${money(sum(C, c => c.reimbOpen))}</b></div><div class="kpi"><span>Margin job berjalan</span><b>${money(sum(C, c => c.margin))}</b></div><div class="kpi"><span>Saldo piutang talangan</span><b>${money(round2(sum(ledger().filter(x => x.acct === ffS('ff_reimb')), x => x.dr - x.cr)))}</b></div></div>` +
    dataTable([{ h: 'Job', f: j => `<a href="#" data-ff="${j.id}"><b>${esc(j.number)}</b></a> <span class="muted small">${FF_DIR[j.dir]} · ${FF_MODE[j.mode]}</span><div class="muted small">${esc(partyName('customer', j.customerId))}${j.blNo ? ' · B/L ' + esc(j.blNo) : ''}${j.container ? ' · ' + esc(j.container) : ''}</div>` },
      { h: 'Rute', f: j => `${esc(j.pol || '?')} → ${esc(j.pod || '?')}<div class="muted small">ETD ${fmtDate(j.etd)} · ETA ${fmtDate(j.eta)}</div>` },
      { h: 'Pendapatan', cls: 'num', f: j => { const c = ffCalc(j); return c.rev ? money(c.rev) : `<span class="muted">est. ${money(c.estRev)}</span>`; } }, { h: 'Biaya', cls: 'num', f: j => money(ffCalc(j).cost) },
      { h: 'Margin', cls: 'num', f: j => { const c = ffCalc(j); return c.rev ? `${money(c.margin)} <span class="muted small">(${c.marginPct.toFixed(0)}%)</span>` : `<span class="muted">est. ${money(c.estMargin)}</span>`; } }, { h: 'Talangan belum ditagih', cls: 'num', f: j => { const r = ffCalc(j).reimbOpen; return r ? `<b>${money(r)}</b>` : '—'; } },
      { h: '', f: j => w && j.status === 'open' ? `<button class="btn sm" data-ff-cost="${j.id}">Catat biaya</button> <button class="btn sm primary" data-ff-bill="${j.id}">Tagih</button> <button class="btn sm" data-ff-close="${j.id}">Selesai</button>` : j.status === 'closed' ? '<span class="pill st-paid">Selesai</span>' : '' }], J, { empty: 'Belum ada job.' }) +
    '<p class="muted small">Dana talangan dibukukan ke Piutang Dana Talangan Pelanggan saat dibayar ke pelayaran/bandara/Bea Cukai dan dikredit kembali saat ditagihkan, sehingga tidak masuk pendapatan maupun DPP PPN. PPh 23 atas jasa dipotong pelanggan dari nilai jasa saja (catat saat menerima pembayaran).</p>';
}
const ffDefaults = () => [{ desc: 'Ocean/air freight', kind: 'svc', cost: 0, sell: 0 }, { desc: 'Jasa pengurusan dokumen (PPJK)', kind: 'svc', cost: 0, sell: 0 }, { desc: 'THC & dokumen pelayaran', kind: 'reimb', cost: 0, sell: 0 }, { desc: 'Bea masuk & PDRI', kind: 'reimb', cost: 0, sell: 0 }];
function openFreightJob(id) {
  const j = id ? structuredClone(byId('freightJobs', id)) : { number: 'JOB-' + String(DB.freightJobs.length + 1).padStart(4, '0'), customerId: DB.customers[0]?.id || '', date: todayISO(), mode: 'sea', dir: 'import', pol: '', pod: '', etd: todayISO(), eta: addDays(todayISO(), 14), blNo: '', container: '', commodity: '', ppnMode: 'besaran', charges: ffDefaults(), status: 'open' };
  const crow = c => `<tr data-ch><td><input class="input" name="desc" value="${esc(c.desc || '')}"></td><td><select class="input" name="kind"><option value="svc" ${c.kind === 'svc' ? 'selected' : ''}>Jasa / freight</option><option value="reimb" ${c.kind === 'reimb' ? 'selected' : ''}>Dana talangan</option></select></td><td><input class="input num" type="number" name="cost" value="${num(c.cost) || ''}"></td><td><input class="input num" type="number" name="sell" value="${num(c.sell) || ''}"></td></tr>`;
  const m = openModal({ title: id ? j.number : 'Job pengiriman baru', size: 'lg', body: `<form data-fff onsubmit="return false"><div class="grid g3">${field('No. job', `<input class="input" name="number" value="${esc(j.number)}">`)}${field('Pelanggan (shipper/consignee)', `<select class="input" name="customerId">${options(DB.customers, j.customerId)}</select>`)}${field('Arah', `<select class="input" name="dir">${Object.entries(FF_DIR).map(([k, l]) => `<option value="${k}" ${j.dir === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
    ${field('Moda', `<select class="input" name="mode">${Object.entries(FF_MODE).map(([k, l]) => `<option value="${k}" ${j.mode === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}${field('Asal (POL)', `<input class="input" name="pol" value="${esc(j.pol)}" placeholder="Shanghai">`)}${field('Tujuan (POD)', `<input class="input" name="pod" value="${esc(j.pod)}" placeholder="Tanjung Priok">`)}
    ${field('ETD', `<input class="input" type="date" name="etd" value="${j.etd || ''}">`)}${field('ETA', `<input class="input" type="date" name="eta" value="${j.eta || ''}">`)}${field('No. B/L / AWB', `<input class="input" name="blNo" value="${esc(j.blNo)}">`)}
    ${field('Kontainer / koli', `<input class="input" name="container" value="${esc(j.container)}" placeholder="1×40HC">`)}${field('Komoditas', `<input class="input" name="commodity" value="${esc(j.commodity || '')}">`)}${field('PPN tagihan jasa', `<select class="input" name="ppnMode">${Object.entries(FF_PPN).map(([k, l]) => `<option value="${k}" ${j.ppnMode === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}</div>
    <h4>Rencana biaya &amp; harga jual</h4><table class="table compact"><thead><tr><th>Komponen</th><th>Jenis</th><th>Biaya</th><th>Harga jual</th></tr></thead><tbody data-chs>${(j.charges || []).map(crow).join('')}</tbody></table><button type="button" class="btn sm" data-ch-add>${icon('plus', 14)} Komponen</button><p class="small" data-ffs></p></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-fff]', m.el);
  const val = () => ({ ...j, number: f.number.value.trim(), customerId: f.customerId.value, dir: f.dir.value, mode: f.mode.value, pol: f.pol.value.trim(), pod: f.pod.value.trim(), etd: f.etd.value, eta: f.eta.value, blNo: f.blNo.value.trim(), container: f.container.value.trim(), commodity: f.commodity.value.trim(), ppnMode: f.ppnMode.value,
    charges: $$('tr[data-ch]', f).map(tr => ({ desc: $('[name=desc]', tr).value.trim(), kind: $('[name=kind]', tr).value, cost: num($('[name=cost]', tr).value), sell: num($('[name=sell]', tr).value) })).filter(c => c.desc) });
  const sm = () => { const c = ffCalc({ ...val(), projectId: '' }), x = val(), r = round2(sum(x.charges.filter(c => c.kind === 'reimb'), c => num(c.sell) || num(c.cost))), ppn = Math.round(c.estRev * ffRate(x) / 100); $('[data-ffs]', f).innerHTML = `Jasa ${money(c.estRev)} · biaya jasa ${money(c.estCost)} · <b>margin ${money(c.estMargin)}${c.estRev ? ` (${Math.round(c.estMargin / c.estRev * 100)}%)` : ''}</b> · PPN ${money(ppn)} · dana talangan ${money(r)} · total tagihan ${money(c.estRev + ppn + r)}`; };
  f.addEventListener('input', sm); f.addEventListener('change', sm); $('[data-ch-add]', f).onclick = () => { $('[data-chs]', f).insertAdjacentHTML('beforeend', crow({ kind: 'svc' })); }; sm();
  $('[data-ok]', m.el).onclick = async () => {
    const x = val(); if (!x.customerId) return toast('Pilih pelanggan', 'err');
    const ops = []; if (!x.projectId) { const c = newProject(`${x.number} ${partyName('customer', x.customerId)}`); ops.push({ coll: 'classes', data: c }); x.projectId = c.id; }
    ops.push({ coll: 'freightJobs', data: { ...x, id: id || uid() } });
    try { await commitBatch(ops, 'Job freight'); m.close(); toast('Disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openFreightCost(id) {
  const j = byId('freightJobs', id);
  const row = c => `<tr data-fc2><td><input class="input" name="desc" value="${esc(c.desc || '')}"></td><td><select class="input" name="kind"><option value="svc" ${c.kind === 'svc' ? 'selected' : ''}>Biaya jasa (HPP)</option><option value="reimb" ${c.kind === 'reimb' ? 'selected' : ''}>Dana talangan</option></select></td><td><input class="input num" type="number" name="amount" value="${num(c.cost) || ''}"></td></tr>`;
  const m = openModal({ title: 'Catat biaya · ' + j.number, size: 'lg', body: `<form data-ffc onsubmit="return false"><div class="grid g3">${field('Pemasok (pelayaran, airline, trucking, BC)', `<select class="input" name="vendorId">${options(DB.vendors, '', { blank: '— Pilih —' })}</select>`)}${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('No. invoice pemasok', `<input class="input" name="refNo">`)}
    ${field('PPN masukan atas biaya jasa (%)', `<input class="input num" type="number" step="any" name="taxRate" value="0">`)}</div><table class="table compact"><thead><tr><th>Keterangan</th><th>Jenis</th><th>Jumlah</th></tr></thead><tbody data-fcs>${(j.charges || []).filter(c => num(c.cost)).map(row).join('') || row({ kind: 'svc' })}</tbody></table><button type="button" class="btn sm" data-fc-add>${icon('plus', 14)} Baris</button></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Buat tagihan pemasok</button>' });
  const f = $('[data-ffc]', m.el); $('[data-fc-add]', f).onclick = () => $('[data-fcs]', f).insertAdjacentHTML('beforeend', row({ kind: 'svc' }));
  $('[data-ok]', m.el).onclick = async () => {
    const lines = $$('tr[data-fc2]', f).map(tr => ({ desc: $('[name=desc]', tr).value.trim(), kind: $('[name=kind]', tr).value, amount: num($('[name=amount]', tr).value) })).filter(l => l.amount);
    if (!f.vendorId.value) return toast('Pilih pemasok', 'err'); if (!lines.length) return toast('Isi jumlah', 'err'); if (!await closeGuard([f.date.value])) return;
    const ops = ffCostOps(j, { vendorId: f.vendorId.value, date: f.date.value, lines, taxRate: num(f.taxRate.value), refNo: f.refNo.value.trim() });
    try { await commitBatch(ops, 'Biaya job'); m.close(); toast('Tagihan ' + ops[0].data.number + ' dibuat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openFreightBill(id) {
  const j = byId('freightJobs', id), c = ffCalc(j), billedSvc = c.rev;
  const svc = (j.charges || []).filter(x => x.kind === 'svc' && num(x.sell)), reimbOpen = c.reimbOpen;
  const row = (l, k) => `<tr data-fb="${k}"><td><input class="input" name="desc" value="${esc(l.desc)}"></td><td><input class="input num" type="number" name="amount" value="${num(l.amount) || ''}"></td></tr>`;
  const reimbLines = (j.charges || []).filter(x => x.kind === 'reimb').map(x => ({ desc: x.desc, amount: 0 }));
  if (reimbLines.length && reimbOpen > 0) reimbLines[0].amount = reimbOpen; else if (reimbOpen > 0) reimbLines.push({ desc: 'Biaya talangan', amount: reimbOpen });
  const m = openModal({ title: 'Tagih pelanggan · ' + j.number, size: 'lg', body: `<form data-ffb onsubmit="return false">${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}
    <h4>Jasa (${FF_PPN[j.ppnMode]})</h4><table class="table compact"><tbody>${(billedSvc ? [{ desc: '', amount: 0 }] : svc.map(x => ({ desc: x.desc, amount: x.sell }))).map(l => row(l, 'svc')).join('')}</tbody></table>
    <h4>Dana talangan (tanpa PPN)</h4><table class="table compact"><tbody>${reimbLines.map(l => row(l, 'reimb')).join('') || row({ desc: '', amount: 0 }, 'reimb')}</tbody></table><p class="muted small">Talangan yang sudah dibayar dan belum ditagih: ${money(reimbOpen)}. ${billedSvc ? `Jasa sudah ditagih ${money(billedSvc)}.` : ''}</p><p class="small" data-ffbs></p></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Buat faktur</button>' });
  const f = $('[data-ffb]', m.el);
  const get = k => $$(`tr[data-fb="${k}"]`, f).map(tr => ({ desc: $('[name=desc]', tr).value.trim(), amount: num($('[name=amount]', tr).value) })).filter(l => l.amount && l.desc);
  const sm = () => { const s = sum(get('svc'), l => l.amount), r = sum(get('reimb'), l => l.amount), p = Math.round(s * ffRate(j) / 100); $('[data-ffbs]', f).innerHTML = `Jasa ${money(s)} + PPN ${ffRate(j)}% ${money(p)} + talangan ${money(r)} = <b>${money(s + p + r)}</b>`; };
  f.addEventListener('input', sm); sm();
  $('[data-ok]', m.el).onclick = async () => {
    const s = get('svc'), r = get('reimb'); if (!s.length && !r.length) return toast('Isi jumlah', 'err'); if (sum(r, l => l.amount) > reimbOpen + 1 && !confirm('Talangan melebihi yang sudah dibayar. Lanjutkan?')) return; if (!await closeGuard([f.date.value])) return;
    const ops = ffBillOps(j, { date: f.date.value, svc: s, reimb: r }); try { await commitBatch(ops, 'Faktur job'); m.close(); toast('Faktur ' + ops[0].data.number + ' dibuat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

CLICK_EXT.push(
  ['[data-bd-cfg]', (x, e, { A }) => A(openBondCfg)],
  ['[data-bd-csv]', x => { const [v, from, to, cat] = x.dataset.bdCsv.split('|'); bondedCsv(v, from, to, cat); }],
  ['[data-bd]', (x, e, { W }) => { e.preventDefault(); return W(() => openBondDoc(x.dataset.bd || null)); }],
  ['[data-ff-cost]', (x, e, { W }) => W(() => openFreightCost(x.dataset.ffCost))],
  ['[data-ff-bill]', (x, e, { W }) => W(() => openFreightBill(x.dataset.ffBill))],
  ['[data-ff-close]', (x, e, { W }) => W(async () => { const j = byId('freightJobs', x.dataset.ffClose), r = ffReimbOpen(j); if (r > 1 && !confirm(`Masih ada dana talangan belum ditagih ${money(r)}. Tetap tutup job?`)) return; try { await commitBatch([{ coll: 'freightJobs', data: { ...j, status: 'closed', closeDate: todayISO() } }], 'Job selesai'); toast('Job ditutup'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-ff]', (x, e, { W }) => { e.preventDefault(); return W(() => openFreightJob(x.dataset.ff || null)); }],
);
document.addEventListener('change', e => {
  const t = e.target; if (!t.closest?.('[data-bd-from],[data-bd-to],[data-bd-cat]')) return;
  const p = new URLSearchParams(location.hash.split('?')[1] || ''); if (t.matches('[data-bd-from]')) p.set('from', t.value); if (t.matches('[data-bd-to]')) p.set('to', t.value); if (t.matches('[data-bd-cat]')) p.set('cat', t.value);
  location.hash = '#/bonded?' + p.toString();
});
