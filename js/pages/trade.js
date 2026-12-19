'use strict';
/* =========================================================
   Batch AF — Ekspor & impor
   1. Dokumen impor (PIB / BC 2.0): CIF × kurs pajak → bea masuk, cukai, PPN impor (dokumen yang dipersamakan
      faktur pajak), PPh 22 impor (kredit pajak), bayar pungutan & alokasikan ke HPP lewat biaya pendaratan
   2. Dokumen ekspor (PEB / BC 3.0): PPN 0%, kurs KMK, pemantauan devisa hasil ekspor (DHE) & penempatan DHE SDA
   3. Bank garansi, L/C & SKBDN: setoran jaminan (margin), provisi, kontinjensi, jatuh tempo, pemakaian L/C
   4. Kurs pajak (KMK mingguan) untuk PIB/PEB & dokumen valas
   ========================================================= */
SYS_ACCOUNTS.push(
  ['a1330', '1-1330', 'PPh 22 Dibayar di Muka', 'oca', 'pph22_prepaid'],
  ['a1340', '1-1340', 'Bea Masuk & Biaya Impor (Belum Dialokasikan)', 'oca', 'import_clr'],
  ['a1350', '1-1350', 'Setoran Jaminan Bank (Margin)', 'oca', 'bank_margin'],
);
const TRADE_SEG = [['pib', 'Impor (PIB)'], ['peb', 'Ekspor (PEB) & DHE'], ['fin', 'Bank garansi & L/C'], ['kmk', 'Kurs pajak']];
const PPH22_IMP = { api: ['Punya API (angka pengenal importir)', 2.5], noapi: ['Tanpa API', 7.5], special: ['Barang tertentu (PMK 34/2017)', 10], free: ['Dibebaskan (SKB / fasilitas)', 0] };

/* ---------- Kurs pajak KMK ---------- */
const kmkRates = () => DB.company.kmk || [];
/* Kurs KMK yang berlaku pada tanggal (berlaku Rabu s/d Selasa) */
function kmkRate(code, date) {
  const r = kmkRates().filter(x => x.code === code && x.from <= date && (!x.to || x.to >= date)).sort((a, b) => b.from.localeCompare(a.from))[0];
  return r ? num(r.rate) : num((DB.company.currencies || []).find(c => c.code === code)?.rate) || 0;
}
const tradeCurs = () => [...new Set(['USD', ...(DB.company.currencies || []).map(c => c.code)])].filter(c => c !== HOME_CUR);
const curSel = (name, v) => `<select class="input" name="${name}">${tradeCurs().map(c => `<option ${c === v ? 'selected' : ''}>${c}</option>`).join('')}</select>`;

/* ---------- PIB ---------- */
function pibCalc(d) {
  const k = num(d.fxRate) || 1, rows = (d.lines || []).map(l => {
    const cif = round2(num(l.fob) + num(l.freight) + num(l.ins)), cifIdr = Math.round(cif * k);
    const bm = Math.ceil(cifIdr * num(l.bm) / 100 / 1000) * 1000, cukai = Math.round(num(l.cukai)), nilai = cifIdr + bm + cukai;
    return { l, cif, cifIdr, bm, cukai, nilai };
  });
  const cifIdr = sum(rows, r => r.cifIdr), bm = sum(rows, r => r.bm), cukai = sum(rows, r => r.cukai), nilai = sum(rows, r => r.nilai);
  const ppn = d.ppnFree ? 0 : Math.ceil(nilai * num(d.ppnRate ?? 11) / 100 / 1000) * 1000;
  const pph22 = Math.ceil(nilai * num(PPH22_IMP[d.pph22Kind || 'api']?.[1]) / 100 / 1000) * 1000;
  const pnbp = Math.round(num(d.pnbp));
  return { rows, cifIdr, bm, cukai, nilai, ppn, pph22, pnbp, total: bm + cukai + ppn + pph22 + pnbp, capitalize: bm + cukai + pnbp };
}
const pibAllocated = d => DB.landedCosts.filter(x => x.pibId === d.id);
function pibStatus(d) {
  if (!d.paidDate) return { key: 'open', label: 'Belum bayar' };
  if (d.grnIds?.length && !pibAllocated(d).length && pibCalc(d).capitalize > 0) return { key: 'partial', label: 'Belum dialokasikan' };
  return { key: 'paid', label: 'Selesai' };
}
function pibList() {
  const L = DB.customsDocs.filter(d => d.kind === 'pib').sort((a, b) => b.date.localeCompare(a.date)), w = can('write');
  return `<div class="actions">${w ? `<button class="btn primary" data-pib>${icon('plus', 16)} PIB baru</button>` : ''}</div>` +
    dataTable([{ h: 'Tanggal', f: d => fmtDate(d.date) }, { h: 'No. PIB / aju', f: d => `<a href="#" data-pib="${d.id}"><b>${esc(d.number)}</b></a>${d.aju ? `<div class="muted small">Aju ${esc(d.aju)}</div>` : ''}` },
      { h: 'Pemasok', f: d => esc(partyName('vendor', d.vendorId)) }, { h: 'CIF', cls: 'num', f: d => `${d.currency} ${_nf.format(sum(pibCalc(d).rows, r => r.cif))}<div class="muted small">kurs ${_nf.format(num(d.fxRate))}</div>` },
      { h: 'Bea masuk + cukai', cls: 'num', f: d => { const c = pibCalc(d); return money(c.bm + c.cukai); } }, { h: 'PPN impor', cls: 'num', f: d => money(pibCalc(d).ppn) }, { h: 'PPh 22', cls: 'num', f: d => money(pibCalc(d).pph22) },
      { h: 'Status', f: d => statusPill(pibStatus(d)) }, { h: '', cls: 'right', f: d => w ? (!d.paidDate ? `<button class="btn sm link" data-pib-pay="${d.id}">Bayar pungutan</button>` : pibStatus(d).key === 'partial' ? `<button class="btn sm link" data-pib-alloc="${d.id}">Alokasikan ke HPP</button>` : '') : '' }],
      L, { empty: 'Belum ada dokumen impor. Catat PIB setelah barang impor mendapat SPPB.' }) +
    `<p class="muted small">PIB (bukti pungutan PPN impor) adalah dokumen yang dipersamakan dengan faktur pajak — PPN impornya masuk PPN masukan pada masa pembayaran. PPh 22 impor menjadi kredit pajak SPT Tahunan. Bea masuk, cukai & PNBP ditambahkan ke HPP barang lewat <a href="#/landed-costs">biaya pendaratan</a>.</p>`;
}
function openPib(id) {
  const src = id ? byId('customsDocs', id) : null;
  const d = src ? structuredClone(src) : { kind: 'pib', number: '', aju: '', date: todayISO(), vendorId: '', currency: 'USD', fxRate: kmkRate('USD', todayISO()), pph22Kind: 'api', ppnRate: 11, ppnFree: false, pnbp: 0, grnIds: [], lines: [{ desc: '', hs: '', fob: '', freight: '', ins: '', bm: '', cukai: '' }] };
  const lineRow = (l = {}) => `<tr data-l>${['desc', 'hs'].map(k => `<td><input class="input" name="${k}" value="${esc(l[k] || '')}" ${k === 'hs' ? 'style="width:90px" placeholder="8 digit"' : ''}></td>`).join('')}${['fob', 'freight', 'ins', 'bm', 'cukai'].map(k => `<td><input class="input num" type="number" step="any" name="${k}" value="${l[k] ?? ''}" style="width:${k === 'bm' ? 58 : 92}px"></td>`).join('')}<td><button type="button" class="icon-btn" data-row-del>${icon('trash', 14)}</button></td></tr>`;
  const grns = DB.goodsReceipts.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 200);
  const m = openModal({ title: src ? 'PIB ' + src.number : 'Dokumen impor (PIB) baru', size: 'lg', body: `<form data-pibf onsubmit="return false"><div class="grid g3">
    ${field('No. PIB / pendaftaran *', `<input class="input" name="number" value="${esc(d.number)}">`)}${field('No. aju', `<input class="input" name="aju" value="${esc(d.aju || '')}">`)}${field('Tanggal PIB', `<input class="input" type="date" name="date" value="${d.date}">`)}
    ${field('Pemasok luar negeri', `<select class="input" name="vendorId">${options(DB.vendors.filter(v => v.active !== false), d.vendorId, { blank: '—' })}</select>`)}${field('Valuta', curSel('currency', d.currency))}${field('Kurs pajak (NDPBM/KMK)', `<input class="input num" type="number" step="any" name="fxRate" value="${d.fxRate || ''}">`)}
    ${field('Status importir (PPh 22)', `<select class="input" name="pph22Kind">${Object.entries(PPH22_IMP).map(([k, [l, r]]) => `<option value="${k}" ${k === d.pph22Kind ? 'selected' : ''}>${esc(l)} — ${r}%</option>`).join('')}</select>`)}
    ${field('Tarif PPN impor (%)', `<input class="input num" type="number" step="any" name="ppnRate" value="${d.ppnRate ?? 11}">`)}${field('PNBP / biaya lain (Rp)', `<input class="input num" type="number" step="any" name="pnbp" value="${d.pnbp || ''}">`)}</div>
    <label class="check"><input type="checkbox" name="ppnFree" ${d.ppnFree ? 'checked' : ''}> PPN impor tidak dipungut/dibebaskan (fasilitas)</label>
    <div class="table-wrap"><table class="table compact"><thead><tr><th>Uraian barang</th><th>HS</th><th>FOB</th><th>Freight</th><th>Asuransi</th><th>BM %</th><th>Cukai (Rp)</th><th></th></tr></thead><tbody data-lines>${(d.lines.length ? d.lines : [{}]).map(lineRow).join('')}</tbody></table></div>
    <button type="button" class="btn sm" data-l-add>${icon('plus', 14)} Baris</button><div data-sum></div>
    ${field('Penerimaan barang terkait (untuk alokasi HPP)', `<select class="input" name="grnIds" multiple size="4">${grns.map(g => `<option value="${g.id}" ${(d.grnIds || []).includes(g.id) ? 'selected' : ''}>${esc(g.number)} · ${fmtDate(g.date)} · ${esc(partyName('vendor', g.vendorId))}</option>`).join('')}</select>`)}</form>`,
    footer: `${src && !src.paidDate && can('write') ? '<button class="btn danger-text" data-del>Hapus</button>' : ''}<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>` });
  const f = $('[data-pibf]', m.el);
  const read = () => ({ ...d, number: f.number.value.trim(), aju: f.aju.value.trim(), date: f.date.value, vendorId: f.vendorId.value, currency: f.currency.value, fxRate: num(f.fxRate.value), pph22Kind: f.pph22Kind.value, ppnRate: num(f.ppnRate.value), ppnFree: f.ppnFree.checked, pnbp: num(f.pnbp.value),
    grnIds: [...f.grnIds.selectedOptions].map(o => o.value), lines: $$('[data-l]', f).map(tr => Object.fromEntries(['desc', 'hs', 'fob', 'freight', 'ins', 'bm', 'cukai'].map(k => [k, ['desc', 'hs'].includes(k) ? $(`[name=${k}]`, tr).value.trim() : num($(`[name=${k}]`, tr).value)]))).filter(l => l.desc || l.fob) });
  const draw = () => { const c = pibCalc(read()); $('[data-sum]', f).innerHTML = `<table class="mini" style="margin:8px 0"><tr><td>CIF (Rp)</td><td class="num">${money(c.cifIdr)}</td><td>Bea masuk</td><td class="num">${money(c.bm)}</td><td>Cukai</td><td class="num">${money(c.cukai)}</td></tr><tr><td>Nilai impor</td><td class="num">${money(c.nilai)}</td><td>PPN impor</td><td class="num">${money(c.ppn)}</td><td>PPh 22 impor</td><td class="num">${money(c.pph22)}</td></tr><tr><td colspan="4"><b>Total pungutan negara</b></td><td></td><td class="num"><b>${money(c.total)}</b></td></tr></table>`; };
  f.addEventListener('input', e => { if (e.target.name === 'currency' || (e.target.name === 'date' && !num(f.fxRate.value))) { const r = kmkRate(f.currency.value, f.date.value); if (r) f.fxRate.value = r; } draw(); });
  f.addEventListener('click', e => { if (e.target.closest('[data-l-add]')) $('[data-lines]', f).insertAdjacentHTML('beforeend', lineRow()); const x = e.target.closest('[data-row-del]'); if (x && $$('[data-l]', f).length > 1) { x.closest('tr').remove(); draw(); } });
  draw();
  $('[data-del]', m.el)?.addEventListener('click', async () => { if (!await confirmDialog('Hapus PIB ini?')) return; try { await commitBatch([{ coll: 'customsDocs', id: src.id, delete: true }], 'Hapus PIB ' + src.number); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } });
  $('[data-ok]', m.el).onclick = async () => {
    const v = read();
    if (!v.number) return toast('Isi nomor PIB', 'err');
    if (!v.lines.length || !(v.fxRate > 0)) return toast('Isi baris barang dan kurs', 'err');
    if (DB.customsDocs.some(x => x.kind === 'pib' && x.number === v.number && x.id !== src?.id)) return toast('Nomor sudah dipakai', 'err');
    try { await commitBatch([{ coll: 'customsDocs', data: { ...v, id: src?.id || uid(), created: src?.created || new Date().toISOString() } }], 'PIB ' + v.number); m.close(); toast('PIB disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openPibPay(id) {
  const d = byId('customsDocs', id), c = pibCalc(d);
  const m = openModal({ title: 'Bayar pungutan impor · PIB ' + d.number, body: `<form data-pp onsubmit="return false"><table class="mini">${[['Bea masuk + cukai + PNBP', c.capitalize], ['PPN impor', c.ppn], ['PPh 22 impor', c.pph22]].map(([l, v]) => `<tr><td>${l}</td><td class="num">${money(v)}</td></tr>`).join('')}<tr><td><b>Total</b></td><td class="num"><b>${money(c.total)}</b></td></tr></table>
    <div class="grid g2">${field('Tanggal bayar (NTPN)', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Dibayar dari', acctSel('acct', firstBank(), a => a.type === 'bank'))}${field('NTPN / kode billing', '<input class="input" name="ntpn">')}</div></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Catat pembayaran</button>' });
  $('[data-ok]', m.el).onclick = async () => {
    const f = $('[data-pp]', m.el); if (!await closeGuard([f.date.value])) return;
    try { await commitBatch([{ coll: 'customsDocs', data: { ...d, paidDate: f.date.value, payAcct: f.acct.value, ntpn: f.ntpn.value.trim() } }], 'Bayar pungutan PIB ' + d.number); m.close(); toast('Pembayaran pungutan impor dicatat'); refresh();
      if (d.grnIds?.length && c.capitalize > 0) pibAllocate(id); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
async function pibAllocate(id) {
  const d = byId('customsDocs', id), c = pibCalc(d), clr = sysAcct('import_clr').id;
  if (!d.grnIds?.length) return toast('Pilih penerimaan barang di PIB terlebih dahulu', 'err');
  const alloc = landedAlloc(d.grnIds, c.capitalize, 'value');
  const lc = { id: uid(), number: nextNumber('landedCost'), date: d.paidDate || d.date, amount: c.capitalize, acct: clr, method: 'value', grnIds: d.grnIds, memo: 'Bea masuk & pungutan PIB ' + d.number, pibId: d.id, updateCost: true, alloc: alloc.map(a => ({ itemId: a.itemId, share: a.share })), created: new Date().toISOString() };
  const ops = [{ coll: 'landedCosts', data: lc }];
  for (const a of alloc) { const it = getItem(a.itemId), oh = Math.max(0, qtyOnHand(it)); if (it && oh > 0) ops.push({ coll: 'items', data: { ...it, cost: round2(num(it.cost) + a.share / oh) } }); }
  try { await commitBatch(ops, 'Alokasi bea masuk PIB ' + d.number); toast('Bea masuk dialokasikan ke HPP'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
}

/* ---------- PEB & DHE ---------- */
function pebCalc(d) {
  const invs = (d.invoiceIds || []).map(id => byId('invoices', id)).filter(Boolean);
  const fob = num(d.fob) || round2(sum(invs, i => salesTotals(i).total));
  const recv = round2(sum(invs, i => paidOn('invoice', i.id))), recvIdr = round2(sum(DB.payments, p => sum((p.applied || []).filter(a => invs.some(i => i.id === a.docId)), a => (num(a.amount) + num(a.pph)) * fx(p))));
  const placed = round2(sum(d.dhe || [], x => num(x.amount)));
  const need = d.sda ? round2(recv * num(d.dhePct ?? 100) / 100) : 0;
  const days = daysBetween(d.date, todayISO());
  return { invs, fob, fobIdr: Math.round(fob * (num(d.fxRate) || 1)), recv, recvIdr, open: round2(fob - recv), placed, need, short: round2(Math.max(0, need - placed)), days };
}
function pebStatus(d, c = pebCalc(d)) {
  if (c.open > 0.01 && c.days > 90) return { key: 'overdue', label: `DHE belum diterima ${c.days} hari` };
  if (c.open > 0.01) return { key: 'open', label: 'Menunggu DHE' };
  if (c.short > 0.01) return { key: 'partial', label: 'Penempatan DHE kurang' };
  return { key: 'paid', label: 'Selesai' };
}
function pebList() {
  const L = DB.customsDocs.filter(d => d.kind === 'peb').sort((a, b) => b.date.localeCompare(a.date)), w = can('write');
  const exportInv = DB.invoices.filter(i => i.currency && i.currency !== HOME_CUR && !DB.customsDocs.some(d => d.kind === 'peb' && (d.invoiceIds || []).includes(i.id)));
  return `<div class="actions">${w ? `<button class="btn primary" data-peb>${icon('plus', 16)} PEB baru</button>` : ''}${exportInv.length ? `<span class="muted small">${exportInv.length} faktur valas belum punya PEB</span>` : ''}</div>` +
    dataTable([{ h: 'Tanggal', f: d => fmtDate(d.date) }, { h: 'No. PEB', f: d => `<a href="#" data-peb="${d.id}"><b>${esc(d.number)}</b></a>${d.sda ? ' <span class="pill st-partial">SDA</span>' : ''}` },
      { h: 'Pembeli', f: d => esc(partyName('customer', d.customerId)) }, { h: 'Nilai FOB', cls: 'num', f: d => { const c = pebCalc(d); return `${d.currency} ${_nf.format(c.fob)}<div class="muted small">${money(c.fobIdr)}</div>`; } },
      { h: 'DHE diterima', cls: 'num', f: d => { const c = pebCalc(d); return `${d.currency} ${_nf.format(c.recv)}<div class="muted small">${money(c.recvIdr)}</div>`; } },
      { h: 'Penempatan DHE', cls: 'num', f: d => { const c = pebCalc(d); return d.sda ? `${_nf.format(c.placed)} / ${_nf.format(c.need)}` : '—'; } },
      { h: 'Status', f: d => statusPill(pebStatus(d)) }, { h: '', cls: 'right', f: d => w && d.sda ? `<button class="btn sm link" data-peb-dhe="${d.id}">Catat penempatan</button>` : '' }],
      L, { empty: 'Belum ada dokumen ekspor.' }) +
    `<p class="muted small">Ekspor barang dikenai PPN 0% (faktur dengan tarif PPN 0). DHE wajib diterima melalui bank devisa di Indonesia; eksportir sumber daya alam (pertambangan, perkebunan, kehutanan, perikanan) wajib menempatkan DHE di rekening khusus (PP 36/2023 s.t.d.d. PP 8/2025: 100% selama 12 bulan untuk SDA nonmigas). Persentase & masa penempatan dapat diubah per PEB.</p>`;
}
function openPeb(id) {
  const src = id ? byId('customsDocs', id) : null;
  const d = src ? structuredClone(src) : { kind: 'peb', number: '', date: todayISO(), customerId: '', currency: 'USD', fxRate: kmkRate('USD', todayISO()), fob: '', invoiceIds: [], sda: false, dhePct: 100, dheMonths: 12, port: '', dest: '' };
  const invs = DB.invoices.filter(i => i.currency && i.currency !== HOME_CUR).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 300);
  const m = openModal({ title: src ? 'PEB ' + src.number : 'Dokumen ekspor (PEB) baru', size: 'lg', body: `<form data-pebf onsubmit="return false"><div class="grid g3">
    ${field('No. PEB / pendaftaran *', `<input class="input" name="number" value="${esc(d.number)}">`)}${field('Tanggal PEB', `<input class="input" type="date" name="date" value="${d.date}">`)}${field('Pembeli', `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), d.customerId, { blank: '—' })}</select>`)}
    ${field('Valuta', curSel('currency', d.currency))}${field('Kurs pajak (KMK)', `<input class="input num" type="number" step="any" name="fxRate" value="${d.fxRate || ''}">`)}${field('Nilai FOB (kosongkan = total faktur)', `<input class="input num" type="number" step="any" name="fob" value="${d.fob || ''}">`)}
    ${field('Pelabuhan muat', `<input class="input" name="port" value="${esc(d.port || '')}">`)}${field('Negara tujuan', `<input class="input" name="dest" value="${esc(d.dest || '')}">`)}</div>
    ${field('Faktur ekspor', `<select class="input" name="invoiceIds" multiple size="5">${invs.map(i => `<option value="${i.id}" ${(d.invoiceIds || []).includes(i.id) ? 'selected' : ''}>${esc(i.number)} · ${fmtDate(i.date)} · ${esc(partyName('customer', i.customerId))} · ${i.currency} ${_nf.format(salesTotals(i).total)}</option>`).join('')}</select>`)}
    <label class="check"><input type="checkbox" name="sda" ${d.sda ? 'checked' : ''}> Ekspor sumber daya alam — wajib penempatan DHE</label>
    <div class="grid g2">${field('Porsi DHE ditempatkan (%)', `<input class="input num" type="number" step="any" name="dhePct" value="${d.dhePct ?? 100}">`)}${field('Masa penempatan (bulan)', `<input class="input num" type="number" name="dheMonths" value="${d.dheMonths ?? 12}">`)}</div></form>`,
    footer: `${src && can('write') ? '<button class="btn danger-text" data-del>Hapus</button>' : ''}<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>` });
  const f = $('[data-pebf]', m.el);
  f.addEventListener('input', e => { if (e.target.name === 'currency' || e.target.name === 'date') { const r = kmkRate(f.currency.value, f.date.value); if (r) f.fxRate.value = r; } });
  $('[data-del]', m.el)?.addEventListener('click', async () => { if (!await confirmDialog('Hapus PEB ini?')) return; try { await commitBatch([{ coll: 'customsDocs', id: src.id, delete: true }], 'Hapus PEB'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } });
  $('[data-ok]', m.el).onclick = async () => {
    const v = { ...d, number: f.number.value.trim(), date: f.date.value, customerId: f.customerId.value, currency: f.currency.value, fxRate: num(f.fxRate.value), fob: num(f.fob.value), port: f.port.value.trim(), dest: f.dest.value.trim(),
      invoiceIds: [...f.invoiceIds.selectedOptions].map(o => o.value), sda: f.sda.checked, dhePct: num(f.dhePct.value), dheMonths: num(f.dheMonths.value) };
    if (!v.number) return toast('Isi nomor PEB', 'err');
    if (!v.invoiceIds.length && !v.fob) return toast('Pilih faktur ekspor atau isi nilai FOB', 'err');
    if (!v.customerId && v.invoiceIds.length) v.customerId = byId('invoices', v.invoiceIds[0])?.customerId || '';
    try { await commitBatch([{ coll: 'customsDocs', data: { ...v, id: src?.id || uid(), created: src?.created || new Date().toISOString() } }], 'PEB ' + v.number); m.close(); toast('PEB disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openPebDhe(id) {
  const d = byId('customsDocs', id), c = pebCalc(d);
  const m = openModal({ title: 'Penempatan DHE · PEB ' + d.number, body: `<p class="small">DHE diterima ${d.currency} ${_nf.format(c.recv)} · wajib ditempatkan ${_nf.format(c.need)} · sudah ${_nf.format(c.placed)}</p>` +
    dataTable([{ h: 'Tanggal', f: x => fmtDate(x.date) }, { h: 'Bank / rekening khusus', f: x => esc(x.bank) }, { h: 'Jumlah', cls: 'num', f: x => _nf.format(num(x.amount)) }, { h: 'Sampai', f: x => fmtDate(x.until) }], d.dhe || [], { empty: 'Belum ada penempatan.' }) +
    `<form data-dh onsubmit="return false"><div class="grid g2">${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field(`Jumlah (${d.currency})`, `<input class="input num" type="number" step="any" name="amount" value="${c.short || ''}">`)}
      ${field('Bank / rekening khusus DHE', '<input class="input" name="bank">')}${field('Ditempatkan sampai', `<input class="input" type="date" name="until" value="${addMonthsKeep(todayISO(), num(d.dheMonths) || 12)}">`)}</div></form>`,
    footer: '<button class="btn" data-close>Tutup</button><button class="btn primary" data-ok>Tambah</button>' });
  $('[data-ok]', m.el).onclick = async () => {
    const f = $('[data-dh]', m.el); if (!(num(f.amount.value) > 0)) return toast('Isi jumlah', 'err');
    try { await commitBatch([{ coll: 'customsDocs', data: { ...d, dhe: [...(d.dhe || []), { date: f.date.value, amount: num(f.amount.value), bank: f.bank.value.trim(), until: f.until.value }] } }], 'Penempatan DHE ' + d.number); m.close(); toast('Penempatan DHE dicatat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

/* ---------- Bank garansi, L/C, SKBDN ---------- */
const TF_KIND = { bid: 'Jaminan penawaran', perf: 'Jaminan pelaksanaan', adv: 'Jaminan uang muka', maint: 'Jaminan pemeliharaan', customs: 'Jaminan kepabeanan', lc: 'L/C impor', skbdn: 'SKBDN' };
const tfIsLc = t => t.kind === 'lc' || t.kind === 'skbdn';
function tfUsed(t) { return round2(sum(DB.bills.filter(b => b.lcId === t.id), b => purchaseTotals(b).total)); }
function tfStatus(t, today = todayISO()) {
  if (t.releasedDate) return { key: 'closed', label: t.claimed ? 'Dicairkan pihak penerima' : 'Selesai / dikembalikan' };
  if (t.expiry < today) return { key: 'overdue', label: 'Lewat jatuh tempo' };
  const d = daysBetween(today, t.expiry);
  return d <= 30 ? { key: 'partial', label: `Berakhir ${d} hari lagi` } : { key: 'open', label: 'Aktif' };
}
function tfList() {
  const L = DB.tradeFins.slice().sort((a, b) => (a.releasedDate ? 1 : 0) - (b.releasedDate ? 1 : 0) || a.expiry.localeCompare(b.expiry)), w = can('write'), act = L.filter(t => !t.releasedDate);
  return `<div class="kpis row"><div class="kpi"><span>Bank garansi aktif</span><b>${money(sum(act.filter(t => !tfIsLc(t)), t => num(t.amount) * (num(t.fxRate) || 1)))}</b></div><div class="kpi"><span>L/C & SKBDN terbuka</span><b>${money(sum(act.filter(tfIsLc), t => (num(t.amount) - tfUsed(t)) * (num(t.fxRate) || 1)))}</b></div>
    <div class="kpi"><span>Setoran jaminan (margin)</span><b>${money(sum(act, t => num(t.margin)))}</b></div><div class="kpi ${act.some(t => tfStatus(t).key !== 'open') ? 'warn' : ''}"><span>Berakhir ≤ 30 hari / lewat</span><b>${act.filter(t => tfStatus(t).key !== 'open').length}</b></div></div>
    <div class="actions">${w ? `<button class="btn primary" data-tf>${icon('plus', 16)} Bank garansi / L/C</button>` : ''}</div>` +
    dataTable([{ h: 'No.', f: t => `<a href="#" data-tf="${t.id}"><b>${esc(t.number)}</b></a><div class="muted small">${esc(TF_KIND[t.kind])}</div>` }, { h: 'Bank', f: t => esc(t.bank || '') }, { h: 'Penerima (beneficiary)', f: t => esc(t.beneficiary || partyName('vendor', t.vendorId) || '') },
      { h: 'Nilai', cls: 'num', f: t => `${t.currency && t.currency !== HOME_CUR ? t.currency + ' ' + _nf.format(num(t.amount)) : money(num(t.amount))}${tfIsLc(t) ? `<div class="muted small">terpakai ${_nf.format(tfUsed(t))}</div>` : ''}` },
      { h: 'Terbit – berakhir', f: t => `${fmtDate(t.issueDate)} – ${fmtDate(t.expiry)}` }, { h: 'Margin', cls: 'num', f: t => money(num(t.margin)) }, { h: 'Status', f: t => statusPill(tfStatus(t)) },
      { h: '', cls: 'right', f: t => w && !t.releasedDate ? `<button class="btn sm link" data-tf-close="${t.id}">Selesaikan</button>` : '' }], L, { empty: 'Belum ada bank garansi atau L/C.' }) +
    `<p class="muted small">Bank garansi & L/C yang belum dipakai adalah komitmen/kontinjensi di luar neraca — ungkapkan di catatan atas laporan keuangan. Hanya setoran jaminan tunai (margin) dan provisi yang dijurnal. Tautkan tagihan pemasok ke L/C lewat kolom "L/C" agar pemakaian terpantau.</p>`;
}
function openTf(id) {
  const src = id ? byId('tradeFins', id) : null;
  const t = src ? structuredClone(src) : { kind: 'perf', number: '', bank: '', beneficiary: '', vendorId: '', currency: HOME_CUR, fxRate: 1, amount: '', issueDate: todayISO(), expiry: addMonthsKeep(todayISO(), 12), margin: '', fee: '', acct: firstBank(), memo: '' };
  const m = openModal({ title: src ? TF_KIND[src.kind] + ' ' + src.number : 'Bank garansi / L/C baru', size: 'lg', body: `<form data-tff onsubmit="return false"><div class="grid g3">
    ${field('Jenis', `<select class="input" name="kind">${Object.entries(TF_KIND).map(([k, l]) => `<option value="${k}" ${k === t.kind ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`)}${field('Nomor *', `<input class="input" name="number" value="${esc(t.number)}">`)}${field('Bank penerbit', `<input class="input" name="bank" value="${esc(t.bank || '')}">`)}
    ${field('Penerima (beneficiary)', `<input class="input" name="beneficiary" value="${esc(t.beneficiary || '')}">`)}${field('Pemasok (untuk L/C)', `<select class="input" name="vendorId">${options(DB.vendors, t.vendorId || '', { blank: '—' })}</select>`)}${field('Valuta', `<select class="input" name="currency">${[HOME_CUR, ...tradeCurs()].map(c => `<option ${c === t.currency ? 'selected' : ''}>${c}</option>`).join('')}</select>`)}
    ${field('Nilai *', `<input class="input num" type="number" step="any" name="amount" value="${t.amount}">`)}${field('Kurs', `<input class="input num" type="number" step="any" name="fxRate" value="${t.fxRate || 1}">`)}${field('Tanggal terbit', `<input class="input" type="date" name="issueDate" value="${t.issueDate}">`)}
    ${field('Berlaku sampai *', `<input class="input" type="date" name="expiry" value="${t.expiry}">`)}${field('Setoran jaminan / margin (Rp)', `<input class="input num" type="number" step="any" name="margin" value="${t.margin || ''}" ${src ? 'disabled' : ''}>`)}${field('Provisi & biaya bank (Rp)', `<input class="input num" type="number" step="any" name="fee" value="${t.fee || ''}" ${src ? 'disabled' : ''}>`)}
    ${field('Rekening bank', acctSel('acct', t.acct, a => a.type === 'bank'))}${field('Proyek / kontrak / PO', `<input class="input" name="memo" value="${esc(t.memo || '')}">`)}</div></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-tff]', m.el);
  f.addEventListener('input', e => { if (e.target.name === 'currency') f.fxRate.value = f.currency.value === HOME_CUR ? 1 : kmkRate(f.currency.value, f.issueDate.value) || f.fxRate.value; });
  $('[data-ok]', m.el).onclick = async () => {
    const v = { ...t, kind: f.kind.value, number: f.number.value.trim(), bank: f.bank.value.trim(), beneficiary: f.beneficiary.value.trim(), vendorId: f.vendorId.value, currency: f.currency.value, fxRate: num(f.fxRate.value) || 1, amount: num(f.amount.value), issueDate: f.issueDate.value, expiry: f.expiry.value, acct: f.acct.value, memo: f.memo.value.trim() };
    if (!src) { v.margin = num(f.margin.value); v.fee = num(f.fee.value); }
    v.date = v.issueDate;
    if (!v.number || !(v.amount > 0) || !v.expiry) return toast('Isi nomor, nilai, dan tanggal berakhir', 'err');
    if (v.expiry < v.issueDate) return toast('Tanggal berakhir sebelum tanggal terbit', 'err');
    if (!src && !await closeGuard([v.issueDate])) return;
    try { await commitBatch([{ coll: 'tradeFins', data: { ...v, id: src?.id || uid(), created: src?.created || new Date().toISOString() } }], TF_KIND[v.kind] + ' ' + v.number); m.close(); toast('Disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openTfClose(id) {
  const t = byId('tradeFins', id);
  const m = openModal({ title: 'Selesaikan ' + TF_KIND[t.kind] + ' ' + t.number, body: `<form data-tc onsubmit="return false"><div class="grid g2">${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}
    ${field('Hasil', `<select class="input" name="claimed"><option value="">Berakhir / dikembalikan — margin kembali ke rekening</option><option value="1">Dicairkan (klaim) oleh penerima — margin menjadi beban</option></select>`)}</div></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => {
    const f = $('[data-tc]', m.el); if (!await closeGuard([f.date.value])) return;
    try { await commitBatch([{ coll: 'tradeFins', data: { ...t, releasedDate: f.date.value, claimed: !!f.claimed.value } }], 'Selesai ' + t.number); m.close(); toast('Disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

/* ---------- Kurs pajak ---------- */
function kmkView() {
  const L = kmkRates().slice().sort((a, b) => b.from.localeCompare(a.from) || a.code.localeCompare(b.code)), admin = can('admin');
  return `<p class="muted small">Kurs pajak ditetapkan Menteri Keuangan tiap minggu (berlaku Rabu s/d Selasa) dan dipakai untuk PPN, PPh, dan bea masuk atas transaksi valas. Isi dari situs BKF/fiskal.kemenkeu.go.id.</p>
    ${admin ? `<form class="actions" data-kmk onsubmit="return false"><input class="input" name="code" placeholder="USD" style="width:80px" value="USD"><input class="input" type="date" name="from" value="${(() => { const d = parseISO(todayISO()); const back = (d.getDay() + 4) % 7; return addDays(todayISO(), -back); })()}"><input class="input num" type="number" step="any" name="rate" placeholder="Kurs" style="width:140px"><button class="btn primary" data-kmk-add>Tambah</button></form>` : ''}` +
    dataTable([{ h: 'Valuta', f: x => esc(x.code) }, { h: 'Berlaku', f: x => `${fmtDate(x.from)} – ${fmtDate(x.to || addDays(x.from, 6))}` }, { h: 'Kurs', cls: 'num', f: x => _nf.format(num(x.rate)) }, { h: '', cls: 'right', f: x => admin ? `<button class="btn sm link danger-text" data-kmk-del="${x.code}:${x.from}">Hapus</button>` : '' }], L, { empty: 'Belum ada kurs pajak.' });
}
async function kmkSave(list) { await saveCompany({ ...DB.company, kmk: list }); refresh(); }

function pageTrade(params) {
  const v = TRADE_SEG.some(([k]) => k === params.v) ? params.v : 'pib';
  const seg = `<nav class="seg">${TRADE_SEG.map(([k, l]) => `<a href="#/trade?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  return pageHead('Ekspor & Impor', '', 'Dokumen kepabeanan, pungutan impor, devisa hasil ekspor, bank garansi dan L/C.') + tabs(EXP_TABS, '#/trade') + seg +
    (v === 'pib' ? pibList() : v === 'peb' ? pebList() : v === 'fin' ? tfList() : kmkView());
}

/* ---------- Posting ---------- */
LEDGER_EXT.push((add, S, cls) => {
  const CLR = S('import_clr'), VIN = S('vat_in'), P22 = S('pph22_prepaid'), MRG = S('bank_margin');
  for (const d of DB.customsDocs || []) {
    if (d.kind !== 'pib' || !d.paidDate || !d.payAcct) continue;
    const c = pibCalc(d), src = { type: 'pib', id: d.id, num: d.number, name: partyName('vendor', d.vendorId), memo: 'Pungutan impor PIB ' + d.number, ...cls(d) };
    add(d.paidDate, CLR, c.capitalize, 0, { ...src, memo: 'Bea masuk, cukai & PNBP' }); add(d.paidDate, VIN, c.ppn, 0, { ...src, memo: 'PPN impor' }); add(d.paidDate, P22, c.pph22, 0, { ...src, memo: 'PPh 22 impor' });
    add(d.paidDate, d.payAcct, 0, c.total, src);
  }
  const feeAcct = (DB.accounts.find(a => a.type === 'expense' && /administrasi bank|provisi/i.test(a.name)) || {}).id || S('expense');
  for (const t of DB.tradeFins || []) {
    const src = { type: 'tradeFin', id: t.id, num: t.number, name: t.bank || '', memo: TF_KIND[t.kind] + ' ' + t.number, ...cls(t) };
    if (num(t.margin)) { add(t.issueDate, MRG, num(t.margin), 0, { ...src, memo: 'Setoran jaminan ' + t.number }); add(t.issueDate, t.acct, 0, num(t.margin), src); }
    if (num(t.fee)) { add(t.issueDate, feeAcct, num(t.fee), 0, { ...src, memo: 'Provisi ' + t.number }); add(t.issueDate, t.acct, 0, num(t.fee), src); }
    if (t.releasedDate && num(t.margin)) { add(t.releasedDate, t.claimed ? S('expense') : t.acct, num(t.margin), 0, { ...src, memo: t.claimed ? 'Jaminan dicairkan penerima' : 'Pengembalian setoran jaminan' }); add(t.releasedDate, MRG, 0, num(t.margin), src); }
  }
});
OPEN_EXT.pib = id => openPib(id);
OPEN_EXT.tradeFin = id => openTf(id);
formExt({
  types: ['bill'],
  fields: (type, doc) => { const L = DB.tradeFins.filter(t => tfIsLc(t) && (!t.releasedDate || t.id === doc.lcId)); return L.length ? field('Dibayar dengan L/C / SKBDN', `<select class="input" name="lcId"><option value="">—</option>${L.map(t => `<option value="${t.id}" ${t.id === doc.lcId ? 'selected' : ''}>${esc(t.number)} · ${esc(t.bank || '')}</option>`).join('')}</select>`) : ''; },
  read: (type, f, out) => { if (f.lcId) { if (f.lcId.value) out.lcId = f.lcId.value; else delete out.lcId; } return true; },
});
EXP_TABS.push(['#/trade', 'Ekspor-impor']);
CLICK_EXT.push(
  ['[data-pib]', (x, e, { W }) => { e.preventDefault(); return W(() => openPib(x.dataset.pib || null)); }],
  ['[data-pib-pay]', (x, e, { W }) => W(() => openPibPay(x.dataset.pibPay))],
  ['[data-pib-alloc]', (x, e, { W }) => W(() => pibAllocate(x.dataset.pibAlloc))],
  ['[data-peb]', (x, e, { W }) => { e.preventDefault(); return W(() => openPeb(x.dataset.peb || null)); }],
  ['[data-peb-dhe]', (x, e, { W }) => W(() => openPebDhe(x.dataset.pebDhe))],
  ['[data-tf]', (x, e, { W }) => { e.preventDefault(); return W(() => openTf(x.dataset.tf || null)); }],
  ['[data-tf-close]', (x, e, { W }) => W(() => openTfClose(x.dataset.tfClose))],
  ['[data-kmk-add]', (x, e, { A }) => A(() => { const f = x.closest('form'), code = f.code.value.trim().toUpperCase(), from = f.from.value, rate = num(f.rate.value); if (!code || !from || !(rate > 0)) return toast('Isi valuta, tanggal, dan kurs', 'err');
    kmkSave([...kmkRates().filter(k => !(k.code === code && k.from === from)), { code, from, to: addDays(from, 6), rate }]).catch(err => toast(errMsg(err), 'err')); })],
  ['[data-kmk-del]', (x, e, { A }) => A(() => { const [c, f] = x.dataset.kmkDel.split(':'); kmkSave(kmkRates().filter(k => !(k.code === c && k.from === f))).catch(err => toast(errMsg(err), 'err')); })],
);
