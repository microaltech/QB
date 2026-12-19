'use strict';
/* =========================================================
   Batch AR — Pajak khusus & pengadaan pemerintah
   1. Penjualan ke instansi pemerintah/BUMN (pemungut PPN): kontrak LPSE/e-katalog/pengadaan langsung,
      faktur kode 02/03, pencairan SP2D dengan PPN dipungut & PPh 22/23/4(2) dipotong bendahara
   2. PPh Pasal 15 (norma pelayaran & penerbangan): 1,2% / 1,8% / 2,64% dari peredaran bruto
   3. Insentif pajak: super deduction vokasi (PMK 128/2019) & litbang (PMK 153/2020), tax allowance (PP 78/2019)
   4. LKPM triwulanan (BKPM/OSS): realisasi investasi, pembiayaan, tenaga kerja, produksi & ekspor
   ========================================================= */
SYS_ACCOUNTS.push(
  ['a1335', '1-1335', 'PPh 15 Dipotong Pihak Lain', 'oca', 'pph15_wh'],
  ['a2265', '2-2265', 'Utang PPh Pasal 15', 'ocl', 'pph15'],
  ['a8230', '8-8230', 'Beban PPh Final Pasal 15', 'oe', 'pph15_exp'],
);
Object.assign(FISCAL_SYS_DEFAULT, { pph15_exp: 'nd' });
SALES_TABS.push(['#/gov', 'Proyek pemerintah']);
const gvPct = v => _nf.format(Math.round(v * 100) / 100) + '%';

/* ---------------------------------------------------------
   1. Pemerintah & pemungut PPN (WAPU)
   --------------------------------------------------------- */
const WAPU_KIND = { gov: 'Instansi pemerintah (faktur kode 02)', bumn: 'BUMN / pemungut lain (faktur kode 03)' };
const GOV_SRC = { lpse: 'Tender/seleksi LPSE', ekat: 'E-katalog / e-purchasing', pl: 'Pengadaan langsung', swa: 'Swakelola / kerja sama' };
const GOV_PPH = { pph22: ['PPh 22 barang (bendahara)', 1.5], pph23: ['PPh 23 jasa', 2], pph42: ['PPh 4(2) final konstruksi', 2.65], none: ['Tidak ada pemotongan', 0] };
const isWapu = c => !!(c && WAPU_KIND[c.wapu]);
/* PPN keluaran atas faktur ke pemungut: dilaporkan, tetapi disetor oleh pemungut (bukan kurang bayar penjual) */
function wapuPpn(s, e) {
  const v = (list, sign) => sum(list.filter(d => d.date >= s && d.date <= e && isWapu(getCustomer(d.customerId))), d => sign * salesTotals(d).tax * fx(d));
  return round2(v(DB.invoices, 1) + v(DB.creditMemos, -1));
}
const govInvs = g => DB.invoices.filter(i => i.govId === g.id);
const govPpnOf = i => isWapu(getCustomer(i.customerId)) ? round2(salesTotals(i).tax) : 0;
const govPphAcct = k => k === 'pph22' ? sysAcct('pph22_prepaid')?.id : k === 'pph42' ? (sysAcct('pph_cons') || sysAcct('final_tax'))?.id : sysAcct('pph_prepaid')?.id;
function govStatus(g) {
  const I = govInvs(g), billed = round2(sum(I, i => salesTotals(i).subtotal)), open = I.filter(i => invoiceBalance(i) > 0.5);
  const P = DB.payments.filter(p => p.govId === g.id), ppn = round2(sum(P, p => sum(p.applied || [], a => num(a.ppn)))), pph = round2(sum(P, p => sum(p.applied || [], a => num(a.pph)))), net = round2(sum(P, p => paymentAmount(p)));
  return { billed, rest: round2(num(g.value) - billed), open, ppn, pph, net, pct: num(g.value) ? billed / num(g.value) * 100 : 0 };
}
/* SP2D: kas bersih = tagihan − PPN dipungut − PPh dipotong */
function sp2dSplit(i, g) {
  const t = salesTotals(i), bal = invoiceBalance(i), k = g?.pphKind || 'pph22', rate = num(g?.pphRate ?? GOV_PPH[k]?.[1]);
  const ppn = Math.min(govPpnOf(i), bal), pph = Math.round(t.subtotal * rate / 100);
  return { bal, ppn, pph: Math.min(pph, round2(bal - ppn)), net: round2(bal - ppn - Math.min(pph, round2(bal - ppn))), kind: k, rate };
}
function sp2dOps(i, g, { no, date, depositAcct, ppn, pph }, alloc = numberAllocator()) {
  const bal = invoiceBalance(i), net = round2(bal - num(ppn) - num(pph));
  const a = { docId: i.id, amount: net, ...(num(pph) ? { pph: round2(num(pph)), pphAcct: govPphAcct(g?.pphKind || 'pph22') } : {}), ...(num(ppn) ? { ppn: round2(num(ppn)) } : {}) };
  return [{ coll: 'payments', data: { id: uid(), number: alloc('payment'), date, customerId: i.customerId, depositAcct, amount: net, method: 'Transfer Bank', currency: HOME_CUR, fxRate: 1, memo: `SP2D ${no} · ${i.number}`, sp2d: { no, date }, govId: g?.id || '', applied: [a], created: new Date().toISOString() } }];
}
function govBillOps(g, { date, amount, desc }, alloc = numberAllocator()) {
  const cu = getCustomer(g.customerId) || {}, rate = num(DB.company.defaultTax ?? 11);
  return [{ coll: 'invoices', data: { id: uid(), number: alloc('invoice'), date, dueDate: addDays(date, 30), customerId: g.customerId, email: cu.email || '', billAddr: cu.address || '', terms: 30, taxRate: rate, discountPct: 0, currency: HOME_CUR, fxRate: 1, govId: g.id,
    memo: `${g.number} — ${g.title}`, lines: [{ itemId: '', desc: desc || `Termin ${govInvs(g).length + 1} · ${g.title}`, qty: 1, rate: round2(num(amount)), taxable: rate > 0 }], created: new Date().toISOString() } }];
}
function pageGov(params) {
  const v = params.v || 'contracts', w = can('write'), Y = todayISO().slice(0, 4);
  const seg = `<nav class="seg">${[['contracts', 'Kontrak'], ['sp2d', 'Menunggu SP2D'], ['wh', 'Pungutan & potongan']].map(([k, l]) => `<a href="#/gov?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  const G = DB.govContracts, S = new Map(G.map(g => [g.id, govStatus(g)])), P = DB.payments.filter(p => p.sp2d && p.date.startsWith(Y));
  const head = pageHead('Proyek Pemerintah', `${w ? `<button class="btn primary" data-gov>${icon('plus', 16)} Kontrak baru</button>` : ''}${can('admin') ? `<button class="btn" data-wapu-cfg>Pelanggan pemungut</button>` : ''}`, 'Kontrak dengan instansi pemerintah dan BUMN dari LPSE, e-katalog, atau pengadaan langsung: tagihan termin, faktur pajak kode 02/03, pencairan SP2D dengan PPN dipungut dan PPh dipotong bendahara.') + tabs(SALES_TABS, '#/gov') + seg +
    `<div class="kpis row"><div class="kpi"><span>Kontrak aktif</span><b>${G.filter(g => g.status !== 'done').length}</b></div><div class="kpi"><span>Nilai kontrak aktif</span><b>${money(sum(G.filter(g => g.status !== 'done'), g => num(g.value)))}</b></div><div class="kpi"><span>Menunggu SP2D</span><b>${money(sum(G, g => sum(S.get(g.id).open, i => invoiceBalance(i))))}</b></div>
      <div class="kpi"><span>PPN dipungut ${Y}</span><b>${money(sum(P, p => sum(p.applied || [], a => num(a.ppn))))}</b></div><div class="kpi"><span>PPh dipotong ${Y}</span><b>${money(sum(P, p => sum(p.applied || [], a => num(a.pph))))}</b></div></div>`;
  if (v === 'sp2d') {
    const L = G.flatMap(g => S.get(g.id).open.map(i => ({ g, i }))).concat(DB.invoices.filter(i => !i.govId && isWapu(getCustomer(i.customerId)) && invoiceBalance(i) > 0.5).map(i => ({ g: null, i }))).sort((a, b) => a.i.date.localeCompare(b.i.date));
    return head + dataTable([{ h: 'Faktur', f: x => `<a href="#" data-open="invoice" data-id="${x.i.id}">${esc(x.i.number)}</a> <span class="muted small">${fmtDate(x.i.date)}</span>` }, { h: 'Instansi', f: x => esc(getCustomer(x.i.customerId)?.name || '') }, { h: 'Kontrak', f: x => x.g ? esc(x.g.number) : '—' },
      { h: 'Umur', cls: 'num', f: x => daysBetween(x.i.date, todayISO()) + ' hari' }, { h: 'Sisa tagihan', cls: 'num', f: x => money(invoiceBalance(x.i)) }, { h: 'Perkiraan diterima', cls: 'num', f: x => money(sp2dSplit(x.i, x.g).net) },
      { h: '', f: x => w ? `<button class="btn sm primary" data-sp2d="${x.i.id}">Catat SP2D</button>` : '' }], L, { empty: 'Tidak ada tagihan yang menunggu pencairan.' }) +
      '<p class="muted small">Bendahara/KPPN mencairkan dana lewat SP2D setelah memotong PPh dan memungut PPN atas nama penjual. Simpan SSP/bukti pungut sebagai lampiran pembayaran; PPN yang dipungut dilaporkan di SPT Masa PPN tetapi tidak disetor lagi oleh penjual.</p>';
  }
  if (v === 'wh') {
    const L = DB.payments.filter(p => p.applied?.some(a => num(a.ppn) || (num(a.pph) && p.sp2d))).sort((a, b) => b.date.localeCompare(a.date));
    return head + dataTable([{ h: 'Tanggal', f: p => fmtDate(p.date) }, { h: 'SP2D', f: p => `<a href="#" data-open="payment" data-id="${p.id}">${esc(p.sp2d?.no || p.number)}</a>` }, { h: 'Instansi', f: p => esc(getCustomer(p.customerId)?.name || '') },
      { h: 'Faktur', f: p => (p.applied || []).map(a => esc(byId('invoices', a.docId)?.number || '')).join(', ') }, { h: 'PPN dipungut', cls: 'num', f: p => money(sum(p.applied, a => num(a.ppn))) }, { h: 'PPh dipotong', cls: 'num', f: p => money(sum(p.applied, a => num(a.pph))) }, { h: 'Diterima', cls: 'num', f: p => money(paymentAmount(p)) },
      { h: 'Bukti', f: p => (p.attachments || []).length ? `<span class="pill st-paid">${p.attachments.length} berkas</span>` : '<span class="pill st-overdue">belum ada</span>' }], L, { empty: 'Belum ada pungutan atau potongan.' }) +
      '<p class="muted small">PPh 22/23 yang dipotong menjadi kredit pajak di SPT Tahunan PPh Badan (bukti potong unifikasi dari bendahara); PPh 4(2) konstruksi bersifat final.</p>';
  }
  const L = G.slice().sort((a, b) => (a.status === 'done') - (b.status === 'done') || String(b.date).localeCompare(String(a.date)));
  return head + dataTable([{ h: 'Kontrak', f: g => `<a href="#" data-gov="${g.id}"><b>${esc(g.number)}</b></a> ${esc(g.title)}<div class="muted small">${esc(getCustomer(g.customerId)?.name || '')}${g.satker ? ' · ' + esc(g.satker) : ''} · ${GOV_SRC[g.source] || ''}</div>` }, { h: 'Masa', f: g => `${fmtDate(g.date)} – ${fmtDate(g.end)}` },
    { h: 'Nilai', cls: 'num', f: g => money(num(g.value)) }, { h: 'Ditagih', cls: 'num', f: g => { const s = S.get(g.id); return `${money(s.billed)}<div class="ag-bar"><i style="width:${Math.min(100, s.pct)}%"></i></div>`; } }, { h: 'Diterima bersih', cls: 'num', f: g => money(S.get(g.id).net) },
    { h: 'Potongan', f: g => GOV_PPH[g.pphKind]?.[0] || '' }, { h: '', f: g => w && g.status !== 'done' && S.get(g.id).rest > 0.5 ? `<button class="btn sm" data-gov-bill="${g.id}">Tagih termin</button>` : g.status === 'done' ? '<span class="pill st-paid">Selesai</span>' : '' }], L, { empty: 'Belum ada kontrak pemerintah.' }) +
    `<p class="muted small">Faktur ke pelanggan yang ditandai pemungut otomatis memakai kode transaksi 02/03 pada ekspor Coretax. ${DB.customers.filter(isWapu).length} pelanggan ditandai pemungut.</p>`;
}
function openGov(id) {
  const g = id ? structuredClone(byId('govContracts', id)) : { number: '', title: '', customerId: DB.customers.find(isWapu)?.id || '', satker: '', source: 'lpse', value: 0, date: todayISO(), end: addDays(todayISO(), 90), pphKind: 'pph22', pphRate: 1.5, status: 'active' };
  const m = openModal({ title: id ? `${g.number} · ${g.title}` : 'Kontrak pemerintah baru', size: 'lg', body: `<form data-gvf onsubmit="return false"><div class="grid g3">${field('No. kontrak/SPK *', `<input class="input" name="number" value="${esc(g.number)}">`)}${field('Paket pekerjaan *', `<input class="input" name="title" value="${esc(g.title)}" placeholder="Pengadaan laptop sekolah">`)}
    ${field('Instansi (pelanggan)', `<select class="input" name="customerId">${DB.customers.map(c => `<option value="${c.id}" ${c.id === g.customerId ? 'selected' : ''}>${esc(c.name)}${isWapu(c) ? ' · pemungut' : ''}</option>`).join('')}</select>`)}${field('Satuan kerja / PPK', `<input class="input" name="satker" value="${esc(g.satker || '')}">`)}
    ${field('Metode pengadaan', `<select class="input" name="source">${Object.entries(GOV_SRC).map(([k, l]) => `<option value="${k}" ${g.source === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}${field('Kode RUP / ID paket', `<input class="input" name="rup" value="${esc(g.rup || '')}">`)}
    ${field('Nilai kontrak (DPP)', `<input class="input num" type="number" name="value" value="${g.value}">`)}${field('Tanggal kontrak', `<input class="input" type="date" name="date" value="${g.date}">`)}${field('Berakhir', `<input class="input" type="date" name="end" value="${g.end}">`)}
    ${field('Pemotongan PPh', `<select class="input" name="pphKind">${Object.entries(GOV_PPH).map(([k, [l]]) => `<option value="${k}" ${g.pphKind === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}${field('Tarif PPh (%)', `<input class="input num" type="number" step="any" name="pphRate" value="${g.pphRate}">`)}
    ${field('Status', `<select class="input" name="status"><option value="active">Berjalan</option><option value="done" ${g.status === 'done' ? 'selected' : ''}>Selesai (BAST)</option></select>`)}</div>
    ${id ? '<h4>Tagihan</h4>' + dataTable([{ h: 'Faktur', f: i => `<a href="#" data-open="invoice" data-id="${i.id}">${esc(i.number)}</a>` }, { h: 'Tanggal', f: i => fmtDate(i.date) }, { h: 'DPP', cls: 'num', f: i => money(salesTotals(i).subtotal) }, { h: 'Sisa', cls: 'num', f: i => money(invoiceBalance(i)) }], govInvs(g), { empty: 'Belum ada tagihan.' }) : ''}</form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-gvf]', m.el); f.pphKind.addEventListener('change', () => { f.pphRate.value = GOV_PPH[f.pphKind.value][1]; });
  $('[data-ok]', m.el).onclick = async () => {
    if (!f.number.value.trim() || !f.title.value.trim()) return toast('Isi nomor kontrak dan paket pekerjaan', 'err'); if (!f.customerId.value) return toast('Tambahkan pelanggan (instansi) dulu', 'err');
    const x = { ...g, id: id || uid(), number: f.number.value.trim(), title: f.title.value.trim(), customerId: f.customerId.value, satker: f.satker.value.trim(), source: f.source.value, rup: f.rup.value.trim(), value: num(f.value.value), date: f.date.value, end: f.end.value, pphKind: f.pphKind.value, pphRate: num(f.pphRate.value), status: f.status.value };
    try { await commitBatch([{ coll: 'govContracts', data: x }], 'Kontrak'); m.close(); toast('Kontrak disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openGovBill(id) {
  const g = byId('govContracts', id), s = govStatus(g);
  const m = openModal({ title: 'Tagih termin · ' + g.number, body: `<form data-gbf onsubmit="return false"><div class="grid g2">${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Progres (%)', '<input class="input num" type="number" step="any" name="pct">')}
    ${field('Nilai tagihan (DPP)', `<input class="input num" type="number" name="amount" value="${s.rest}">`)}${field('Uraian', `<input class="input" name="desc" value="${esc(`Termin ${govInvs(g).length + 1} · ${g.title}`)}">`)}</div><p class="muted small">Sisa kontrak ${money(s.rest)}. Lampirkan BAST/berita acara pemeriksaan pada faktur.</p></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Buat faktur</button>' });
  const f = $('[data-gbf]', m.el); f.pct.addEventListener('input', () => { f.amount.value = Math.round(num(g.value) * num(f.pct.value) / 100); });
  $('[data-ok]', m.el).onclick = async () => {
    if (!(num(f.amount.value) > 0)) return toast('Isi jumlah', 'err'); if (num(f.amount.value) > s.rest + 1 && !confirm('Melebihi sisa nilai kontrak. Lanjutkan?')) return; if (!await closeGuard([f.date.value])) return;
    const ops = govBillOps(g, { date: f.date.value, amount: num(f.amount.value), desc: f.desc.value.trim() });
    try { await commitBatch(ops, 'Tagihan'); m.close(); toast('Faktur ' + ops[0].data.number + ' dibuat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openSp2d(invId) {
  const i = byId('invoices', invId), g = i.govId ? byId('govContracts', i.govId) : null, sp = sp2dSplit(i, g);
  const m = openModal({ title: 'Pencairan SP2D · ' + i.number, body: `<form data-spf onsubmit="return false"><div class="grid g2">${field('No. SP2D *', '<input class="input" name="no">')}${field('Tanggal cair', `<input class="input" type="date" name="date" value="${todayISO()}">`)}
    ${field('Masuk ke rekening', acctSel('depositAcct', firstBank(), a => a.type === 'bank'))}${field('Sisa tagihan', `<input class="input num" disabled value="${sp.bal}">`)}
    ${field('PPN dipungut', `<input class="input num" type="number" name="ppn" value="${sp.ppn}">`)}${field(`${GOV_PPH[sp.kind]?.[0] || 'PPh'} dipotong (${gvPct(sp.rate)})`, `<input class="input num" type="number" name="pph" value="${sp.pph}">`)}</div><p class="small" data-sp-net></p></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Catat pencairan</button>' });
  const f = $('[data-spf]', m.el), net = () => round2(sp.bal - num(f.ppn.value) - num(f.pph.value)), sm = () => { $('[data-sp-net]', f).innerHTML = `Diterima bersih <b>${money(net())}</b>`; }; f.addEventListener('input', sm); sm();
  $('[data-ok]', m.el).onclick = async () => {
    if (!f.no.value.trim()) return toast('Isi nomor SP2D', 'err'); if (net() < 0) return toast('Potongan melebihi sisa tagihan', 'err'); if (!await closeGuard([f.date.value])) return;
    try { await commitBatch(sp2dOps(i, g, { no: f.no.value.trim(), date: f.date.value, depositAcct: f.depositAcct.value, ppn: num(f.ppn.value), pph: num(f.pph.value) }), 'SP2D'); m.close(); toast('Pencairan SP2D dicatat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openWapuCfg() {
  const C = DB.customers.slice().sort((a, b) => a.name.localeCompare(b.name));
  const m = openModal({ title: 'Pelanggan pemungut PPN', body: `<form data-wpf onsubmit="return false"><table class="table compact"><tbody>${C.map(c => `<tr><td>${esc(c.name)}</td><td><select class="input" name="w_${c.id}"><option value="">Bukan pemungut</option>${Object.entries(WAPU_KIND).map(([k, l]) => `<option value="${k}" ${c.wapu === k ? 'selected' : ''}>${l}</option>`).join('')}</select></td></tr>`).join('')}</tbody></table></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-wpf]', m.el);
  $('[data-ok]', m.el).onclick = async () => { const ops = C.filter(c => (f['w_' + c.id].value || '') !== (c.wapu || '')).map(c => ({ coll: 'customers', data: { ...c, wapu: f['w_' + c.id].value } })); if (!ops.length) { m.close(); return; } try { await commitBatch(ops, 'Pemungut'); m.close(); toast(`${ops.length} pelanggan diperbarui`); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}

/* ---------------------------------------------------------
   2. PPh Pasal 15 (norma penghitungan khusus)
   --------------------------------------------------------- */
const PPH15_KIND = { ship_dn: ['Pelayaran dalam negeri (KMK 416/1996)', 1.2], ship_ln: ['Pelayaran / penerbangan luar negeri (KMK 417/1996)', 2.64], air_dn: ['Penerbangan dalam negeri (KMK 475/1996)', 1.8] };
const pph15Cfg = () => ({ kind: '', accts: [], ...(DB.company.pph15 || {}) });
function pph15Year(year, c = pph15Cfg()) {
  const rate = PPH15_KIND[c.kind]?.[1] || 0, inc = new Set((c.accts || []).length ? c.accts : DB.accounts.filter(a => a.type === 'income').map(a => a.id)), WH = sysAcct('pph15_wh')?.id;
  const posted = new Map(DB.journals.filter(j => j.pph15Period).map(j => [j.pph15Period, j]));
  return Array.from({ length: 12 }, (_, i) => {
    const s = `${year}-${String(i + 1).padStart(2, '0')}-01`, e = monthEnd(s), P = ledger().filter(x => x.date >= s && x.date <= e);
    const gross = round2(sum(P.filter(x => inc.has(x.acct)), x => x.cr - x.dr)), tax = Math.round(gross * rate / 100), wh = round2(sum(P.filter(x => x.acct === WH && x.type !== 'journal'), x => x.dr - x.cr));
    return { m: i + 1, period: s.slice(0, 7), s, e, gross, tax, wh, self: round2(Math.max(0, tax - wh)), due: addDays(monthEnd(s), 15), j: posted.get(s.slice(0, 7)) };
  });
}
/* Beban PPh 15 = tarif × bruto; dikurangi yang sudah dipotong pencarter; sisanya utang setor sendiri */
function pph15Journal(r, alloc = numberAllocator()) {
  const S = k => sysAcct(k).id;
  return { id: uid(), number: alloc('journal'), date: r.e, memo: `PPh Pasal 15 masa ${periodName(r.period)}`, pph15Period: r.period, created: new Date().toISOString(),
    lines: [{ acct: S('pph15_exp'), debit: r.tax, credit: 0, desc: `PPh 15 ${gvPct(PPH15_KIND[pph15Cfg().kind]?.[1] || 0)} × ${money(r.gross)}` }, ...(r.wh ? [{ acct: S('pph15_wh'), debit: 0, credit: Math.min(r.wh, r.tax), desc: 'PPh 15 dipotong pencarter' }] : []), ...(r.self ? [{ acct: S('pph15'), debit: 0, credit: r.self, desc: 'PPh 15 setor sendiri' }] : [])].filter(l => l.debit || l.credit) };
}
function pph15View(params, head) {
  const y = +(params.y || todayISO().slice(0, 4)), c = pph15Cfg(), R = pph15Year(y, c), ok = can('admin'), w = can('write');
  if (!c.kind) return head + twYearSel(y, 'pph15', ok ? `<button type="button" class="btn" data-p15-cfg>${icon('gear', 16)} Atur</button>` : '') + '</div><div class="empty">PPh Pasal 15 berlaku untuk perusahaan pelayaran dan penerbangan (norma penghitungan khusus). Pilih jenis usaha di pengaturan untuk mulai.</div>';
  const T = todayISO();
  return head + twYearSel(y, 'pph15', `${ok ? `<button type="button" class="btn" data-p15-cfg>${icon('gear', 16)} Atur</button>` : ''}`) + '</div>' +
    `<div class="kpis row"><div class="kpi"><span>Jenis</span><b>${esc(PPH15_KIND[c.kind][0].split(' (')[0])}</b></div><div class="kpi"><span>Tarif efektif</span><b>${gvPct(PPH15_KIND[c.kind][1])}</b></div><div class="kpi"><span>Peredaran bruto ${y}</span><b>${money(sum(R, r => r.gross))}</b></div><div class="kpi"><span>PPh 15 ${y}</span><b>${money(sum(R, r => r.tax))}</b></div></div>` +
    dataTable([{ h: 'Masa', f: r => periodName(r.period) }, { h: 'Peredaran bruto', cls: 'num', f: r => money(r.gross) }, { h: 'PPh 15', cls: 'num', f: r => money(r.tax) }, { h: 'Dipotong pencarter', cls: 'num', f: r => money(r.wh) }, { h: 'Setor sendiri', cls: 'num', f: r => money(r.self) }, { h: 'Batas setor', f: r => fmtDate(r.due) },
      { h: '', f: r => r.j ? `<a href="#" data-open="journal" data-id="${r.j.id}">${esc(r.j.number)}</a>` : w && r.tax && r.e <= T ? `<button class="btn sm" data-p15-post="${r.period}">Bukukan</button>` : '' }], R.filter(r => r.gross || r.j)) +
    `<p class="muted small">Tarif efektif = tarif PPh 15 × norma penghasilan neto (pelayaran dalam negeri 4% × 1,2%… disederhanakan menjadi persentase bruto). PPh 15 bersifat final untuk pelayaran dalam negeri; pendapatan yang dikenai tandai sebagai penghasilan final pada koreksi fiskal. PPh dipotong pencarter dicatat sebagai PPh dipotong pelanggan dengan akun PPh 15 Dipotong Pihak Lain. Setor paling lambat tanggal 15 bulan berikutnya, lapor tanggal 20.</p>`;
}
function openPph15Cfg() {
  const c = pph15Cfg(), inc = DB.accounts.filter(a => a.type === 'income');
  const m = openModal({ title: 'PPh Pasal 15', body: `<form data-p15f onsubmit="return false">${field('Jenis usaha', `<select class="input" name="kind"><option value="">Tidak berlaku</option>${Object.entries(PPH15_KIND).map(([k, [l, r]]) => `<option value="${k}" ${c.kind === k ? 'selected' : ''}>${l} — ${gvPct(r)}</option>`).join('')}</select>`)}
    <h4>Akun pendapatan yang dikenai (kosong = semua)</h4>${inc.map(a => `<label class="check"><input type="checkbox" name="a_${a.id}" ${(c.accts || []).includes(a.id) ? 'checked' : ''}> ${esc(acctLabel(a))}</label>`).join('')}
    <label class="check"><input type="checkbox" name="fin" checked> Tandai pendapatan ini sebagai penghasilan final pada koreksi fiskal</label></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-p15f]', m.el);
  $('[data-ok]', m.el).onclick = async () => {
    const accts = inc.filter(a => f['a_' + a.id].checked).map(a => a.id), x = { kind: f.kind.value, accts }, rules = { ...(DB.company.fiscalRules || {}) };
    if (f.fin.checked && x.kind === 'ship_dn') for (const id of accts.length ? accts : inc.map(a => a.id)) rules[id] = 'final';
    try { await saveCompany({ ...DB.company, pph15: x, fiscalRules: rules }); m.close(); toast('Disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

/* ---------------------------------------------------------
   3. Insentif pajak: super deduction & tax allowance
   --------------------------------------------------------- */
const INC_KIND = { vokasi: ['Super deduction vokasi (PMK 128/2019)', 'Tambahan pengurangan 100% dari biaya praktik kerja, pemagangan, dan pembelajaran (total s.d. 200%).'],
  rnd: ['Super deduction litbang (PMK 153/2020)', 'Tambahan 100% dari biaya litbang, ditambah 50% bila HKI terdaftar di Indonesia, 25% bila dikomersialkan, 25% bila bekerja sama dengan lembaga litbang (total s.d. 300%).'],
  allowance: ['Tax allowance (PP 78/2019)', 'Pengurangan penghasilan neto 30% dari nilai penanaman modal aktiva tetap berwujud, 5% per tahun selama 6 tahun.'] };
function incentiveCalc(x, year) {
  const y = String(year);
  if (x.kind === 'allowance') { const k = +y - num(x.startYear); return { base: num(x.invest), extra: k >= 0 && k < 6 ? Math.round(num(x.invest) * 0.05) : 0, pct: 5 }; }
  const cost = x.projectId ? round2(sum(ledger().filter(l => l.proj === x.projectId && l.date.startsWith(y) && ['expense', 'cogs', 'oe'].includes(getAcct(l.acct)?.type)), l => l.dr - l.cr)) : num((x.manual || {})[y]);
  const pct = x.kind === 'vokasi' ? 100 : 100 + (x.hki ? 50 : 0) + (x.komersial ? 25 : 0) + (x.kolaborasi ? 25 : 0);
  return { base: cost, extra: Math.round(Math.max(0, cost) * pct / 100), pct };
}
function superDedView(params, head) {
  const y = +(params.y || +todayISO().slice(0, 4) - 1), w = can('write'), L = DB.taxIncentives.map(x => ({ x, c: incentiveCalc(x, y) })), tot = sum(L, r => r.c.extra);
  const applied = ((DB.company.fiscalManual || {})[y]?.items || []).filter(i => String(i.desc).startsWith('[Insentif] '));
  return head + twYearSel(y, 'superded', `${w ? `<button type="button" class="btn" data-inc>${icon('plus', 16)} Insentif</button>` : ''}${can('admin') && L.length ? `<button type="button" class="btn primary" data-inc-apply="${y}">Terapkan ke koreksi fiskal ${y}</button>` : ''}`) + '</div>' +
    `<div class="kpis row"><div class="kpi"><span>Tambahan pengurangan ${y}</span><b>${money(tot)}</b></div><div class="kpi"><span>Penghematan pajak (22%)</span><b>${money(Math.round(tot * 0.22))}</b></div><div class="kpi"><span>Sudah di koreksi fiskal</span><b>${money(-sum(applied, i => num(i.amount)))}</b></div></div>` +
    dataTable([{ h: 'Insentif', f: r => `<a href="#" data-inc="${r.x.id}"><b>${esc(r.x.name)}</b></a><div class="muted small">${INC_KIND[r.x.kind]?.[0] || ''}${r.x.approval ? ' · ' + esc(r.x.approval) : ''}</div>` }, { h: 'Dasar', cls: 'num', f: r => money(r.c.base) }, { h: 'Tambahan', cls: 'num', f: r => gvPct(r.c.pct) }, { h: 'Koreksi negatif', cls: 'num', f: r => money(r.c.extra) }], L, { empty: 'Belum ada insentif.' }) +
    `<div class="grid g3">${Object.values(INC_KIND).map(([t, d]) => `<div class="card"><h4>${t}</h4><p class="muted small">${d}</p></div>`).join('')}</div>
    <p class="muted small">Fasilitas wajib diajukan/dinotifikasi lewat OSS dan dilaporkan dalam lampiran SPT Tahunan. Biaya dasar dibaca dari transaksi bertanda proyek kegiatan (atau diisi manual); biaya normal (100%) sudah ada di laba rugi, sehingga yang dicatat di sini hanya tambahannya.</p>`;
}
function openIncentive(id) {
  const x = id ? structuredClone(byId('taxIncentives', id)) : { kind: 'vokasi', name: '', approval: '', projectId: '', manual: {}, hki: false, komersial: false, kolaborasi: false, invest: 0, startYear: +todayISO().slice(0, 4) }, y = String(+todayISO().slice(0, 4) - 1);
  const m = openModal({ title: id ? x.name : 'Insentif pajak baru', body: `<form data-icf onsubmit="return false"><div class="grid g2">${field('Jenis', `<select class="input" name="kind">${Object.entries(INC_KIND).map(([k, [l]]) => `<option value="${k}" ${x.kind === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}${field('Nama kegiatan *', `<input class="input" name="name" value="${esc(x.name)}" placeholder="Program magang SMK 2026">`)}
    ${field('No. persetujuan / notifikasi OSS', `<input class="input" name="approval" value="${esc(x.approval || '')}">`)}${field('Proyek (tanda biaya)', `<select class="input" name="projectId"><option value="">— isi manual —</option>${classesOf('project', x.projectId).map(c => `<option value="${c.id}" ${c.id === x.projectId ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>`)}
    ${field(`Biaya manual tahun ${y}`, `<input class="input num" type="number" name="manual" value="${num((x.manual || {})[y]) || ''}">`)}${field('Nilai investasi (tax allowance)', `<input class="input num" type="number" name="invest" value="${x.invest || ''}">`)}${field('Tahun mulai berproduksi komersial', `<input class="input num" type="number" name="startYear" value="${x.startYear}">`)}</div>
    <div class="grid g3"><label class="check"><input type="checkbox" name="hki" ${x.hki ? 'checked' : ''}> HKI/paten terdaftar di Indonesia (+50%)</label><label class="check"><input type="checkbox" name="komersial" ${x.komersial ? 'checked' : ''}> Dikomersialkan (+25%)</label><label class="check"><input type="checkbox" name="kolaborasi" ${x.kolaborasi ? 'checked' : ''}> Kerja sama lembaga litbang (+25%)</label></div></form>`,
    footer: `<button class="btn" data-close>Batal</button>${id ? '<button class="btn danger" data-inc-del>Hapus</button>' : ''}<button class="btn primary" data-ok>Simpan</button>` });
  const f = $('[data-icf]', m.el);
  $('[data-ok]', m.el).onclick = async () => {
    if (!f.name.value.trim()) return toast('Isi nama', 'err');
    const d = { ...x, id: id || uid(), kind: f.kind.value, name: f.name.value.trim(), approval: f.approval.value.trim(), projectId: f.projectId.value, manual: { ...(x.manual || {}), [y]: num(f.manual.value) }, invest: num(f.invest.value), startYear: num(f.startYear.value), hki: f.hki.checked, komersial: f.komersial.checked, kolaborasi: f.kolaborasi.checked };
    try { await commitBatch([{ coll: 'taxIncentives', data: d }], 'Insentif'); m.close(); toast('Disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
  const del = $('[data-inc-del]', m.el); if (del) del.onclick = async () => { if (!confirm('Hapus insentif ini?')) return; try { await commitBatch([{ coll: 'taxIncentives', id, delete: true }], 'Hapus'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}
async function incentiveToFiscal(year) {
  const tag = '[Insentif] ', man = { ...((DB.company.fiscalManual || {})[year] || {}) };
  const items = DB.taxIncentives.map(x => ({ x, c: incentiveCalc(x, year) })).filter(r => r.c.extra > 0).map(r => ({ desc: `${tag}${INC_KIND[r.x.kind][0].split(' (')[0]}: ${r.x.name}`, amount: -r.c.extra }));
  man.items = [...(man.items || []).filter(x => !String(x.desc).startsWith(tag)), ...items];
  await saveCompany({ ...DB.company, fiscalManual: { ...(DB.company.fiscalManual || {}), [year]: man } }); toast('Koreksi fiskal diperbarui'); refresh();
}

/* ---------------------------------------------------------
   4. LKPM (Laporan Kegiatan Penanaman Modal)
   --------------------------------------------------------- */
const lkpmCfg = () => ({ nib: '', status: 'PMDN', kbli: '', plan: { land: 0, building: 0, machine: 0, other: 0, wc: 0 }, tka: [], wc: {}, ...(DB.company.lkpm || {}) });
const LKPM_CAT = [['land', 'Tanah', /tanah/i], ['building', 'Bangunan & gedung', /bangunan|gedung|gudang|ruko|kantor/i], ['machine', 'Mesin & peralatan', /mesin|peralatan|komputer|kendaraan|alat/i], ['other', 'Lain-lain (termasuk takberwujud)', /./]];
const lkpmCat = a => LKPM_CAT.find(c => c[2].test(a.name))?.[0] || 'other';
function lkpmCalc(from, to) {
  const c = lkpmCfg(), FA = DB.accounts.filter(a => ['fa', 'oa'].includes(a.type) && !/akumulasi|revaluasi|penyelesaian|pengembangan/i.test(a.name) && !['intangible_acc', 'reval_adj'].includes(a.sys) && (a.type === 'fa' || a.sys === 'intangible')), ids = new Set(FA.map(a => a.id));
  const per = {}, cum = {};
  for (const k of LKPM_CAT.map(x => x[0])) { per[k] = 0; cum[k] = 0; }
  for (const x of ledger()) { if (!ids.has(x.acct) || x.date > to) continue; const k = lkpmCat(getAcct(x.acct)), v = x.dr - x.cr; cum[k] += v; if (x.date >= from) per[k] += Math.max(0, x.dr); }
  const chg = (pred) => { const b = balancesMap(null, addDays(from, -1)), e = balancesMap(null, to); return round2(sum(DB.accounts.filter(pred), a => (e[a.id] || 0) - (b[a.id] || 0))); };
  const eqIn = chg(a => a.type === 'equity' && ['capital', 'share_prem'].includes(a.sys)), loanIn = chg(a => a.type === 'ltl' || /pinjaman/i.test(a.name));
  const E = DB.employees.filter(e => e.active !== false && (!e.joinDate || e.joinDate <= to) && (!e.endDate || e.endDate >= to)), tka = E.filter(e => (c.tka || []).includes(e.id)).length;
  const inv = DB.invoices.filter(i => i.date >= from && i.date <= to), exp = round2(sum(inv.filter(i => curOf(i) !== HOME_CUR || /ekspor|export/i.test(i.memo || '')), i => salesTotals(i).subtotal * fx(i)));
  const sales = round2(sum(DB.accounts.filter(a => a.type === 'income'), a => balancesMap(from, to)[a.id] || 0)), wc = num((c.wc || {})[from.slice(0, 7)]);
  const totPer = round2(sum(Object.values(per), v => v) + wc), totCum = round2(sum(Object.values(cum), v => v)), plan = round2(sum(Object.values(c.plan || {}), v => num(v)));
  return { c, per, cum, wc, totPer, totCum, plan, pct: plan ? totCum / plan * 100 : 0, eqIn, loanIn, tki: E.length - tka, tka, sales, exp, due: addDays(monthEnd(addMonthsKeep(to, 0)), 10) };
}
REPORTS.push({ group: 'Kepatuhan perizinan', items: [['lkpm', 'LKPM (Laporan Kegiatan Penanaman Modal)', 'Realisasi investasi, sumber pembiayaan, tenaga kerja, serta produksi & ekspor per triwulan untuk dilaporkan di OSS.']] });
Object.assign(REPORT_META, { lkpm: { title: 'Laporan Kegiatan Penanaman Modal (LKPM)', desc: '' } });
Object.assign(REPORT_EXT, {
  lkpm(r, { range }) {
    const L = lkpmCalc(range.from, range.to), lab = Object.fromEntries(LKPM_CAT.map(x => [x[0], x[1]]));
    const rows = [{ label: `Profil: NIB ${L.c.nib || '—'} · ${L.c.status} · KBLI ${L.c.kbli || '—'}`, kind: 'section' }, { label: 'I. REALISASI INVESTASI', kind: 'section' },
      ...LKPM_CAT.map(([k]) => ({ label: lab[k], v: [L.per[k], L.cum[k], num(L.c.plan?.[k])], indent: 1 })), { label: 'Modal kerja', v: [L.wc, null, num(L.c.plan?.wc)], indent: 1 },
      { label: 'Jumlah investasi', v: [L.totPer, L.totCum, L.plan], kind: 'sub' }, { label: 'Realisasi kumulatif terhadap rencana', v: [null, gvPct(L.pct), null] },
      { label: 'II. SUMBER PEMBIAYAAN (PERIODE)', kind: 'section' }, { label: 'Modal sendiri (setoran modal)', v: [L.eqIn, null, null], indent: 1 }, { label: 'Pinjaman', v: [L.loanIn, null, null], indent: 1 },
      { label: 'III. TENAGA KERJA (AKHIR PERIODE)', kind: 'section' }, { label: 'Tenaga kerja Indonesia (TKI)', v: [L.tki, null, null], indent: 1 }, { label: 'Tenaga kerja asing (TKA)', v: [L.tka, null, null], indent: 1 },
      { label: 'IV. PRODUKSI & PEMASARAN (PERIODE)', kind: 'section' }, { label: 'Nilai penjualan', v: [L.sales, null, null], indent: 1 }, { label: 'Nilai ekspor', v: [L.exp, null, null], indent: 1 }];
    r.html = rptTable(['Periode ini', 'Kumulatif', 'Rencana'], rows) + `<p class="muted small">LKPM disampaikan lewat OSS paling lambat tanggal 10 bulan pertama triwulan berikutnya (perkiraan batas: ${fmtDate(L.due)}). Usaha mikro dan kecil melapor per semester. Realisasi investasi dibaca dari penambahan akun aset tetap & takberwujud; modal kerja diisi manual. ${can('admin') ? '<a href="#" data-lkpm-cfg>Atur profil, rencana investasi & TKA</a>' : ''}</p>`;
    r.csv = rptCSV(['Periode ini', 'Kumulatif', 'Rencana'], rows);
  },
});
function openLkpmCfg() {
  const c = lkpmCfg(), E = DB.employees.filter(e => e.active !== false), q = todayISO().slice(0, 7);
  const m = openModal({ title: 'Profil LKPM', body: `<form data-lkf onsubmit="return false"><div class="grid g3">${field('NIB', `<input class="input" name="nib" value="${esc(c.nib)}">`)}${field('Status', `<select class="input" name="status">${['PMDN', 'PMA'].map(s => `<option ${c.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select>`)}${field('KBLI utama', `<input class="input" name="kbli" value="${esc(c.kbli)}">`)}</div>
    <h4>Rencana investasi (sesuai izin)</h4><div class="grid g3">${[...LKPM_CAT.map(x => [x[0], x[1]]), ['wc', 'Modal kerja']].map(([k, l]) => field(l, `<input class="input num" type="number" name="p_${k}" value="${num(c.plan?.[k]) || ''}">`)).join('')}${field(`Modal kerja bulan ${q}`, `<input class="input num" type="number" name="wc" value="${num((c.wc || {})[q]) || ''}">`)}</div>
    <h4>Tenaga kerja asing</h4><div class="grid g3">${E.map(e => `<label class="check"><input type="checkbox" name="t_${e.id}" ${(c.tka || []).includes(e.id) ? 'checked' : ''}> ${esc(e.name)}</label>`).join('') || '<span class="muted">Belum ada karyawan.</span>'}</div></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-lkf]', m.el);
  $('[data-ok]', m.el).onclick = async () => {
    const x = { nib: f.nib.value.trim(), status: f.status.value, kbli: f.kbli.value.trim(), plan: Object.fromEntries([...LKPM_CAT.map(x => x[0]), 'wc'].map(k => [k, num(f['p_' + k].value)])), tka: E.filter(e => f['t_' + e.id].checked).map(e => e.id), wc: { ...(c.wc || {}), [q]: num(f.wc.value) } };
    try { await saveCompany({ ...DB.company, lkpm: x }); m.close(); toast('Disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

TAX_VIEWS.push(['pph15', 'PPh 15'], ['superded', 'Insentif pajak']);
TAX_VIEW_FN.pph15 = pph15View; TAX_VIEW_FN.superded = superDedView;
CLICK_EXT.push(
  ['[data-gov-bill]', (x, e, { W }) => W(() => openGovBill(x.dataset.govBill))],
  ['[data-gov]', (x, e, { W }) => { e.preventDefault(); return W(() => openGov(x.dataset.gov || null)); }],
  ['[data-sp2d]', (x, e, { W }) => W(() => openSp2d(x.dataset.sp2d))],
  ['[data-wapu-cfg]', (x, e, { A }) => A(openWapuCfg)],
  ['[data-p15-cfg]', (x, e, { A }) => A(openPph15Cfg)],
  ['[data-p15-post]', (x, e, { W }) => W(async () => {
    const p = x.dataset.p15Post, r = pph15Year(+p.slice(0, 4)).find(r => r.period === p); if (!await closeGuard([r.e])) return;
    try { await commitBatch([{ coll: 'journals', data: pph15Journal(r) }], 'PPh 15'); toast('PPh 15 dibukukan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  })],
  ['[data-inc-apply]', (x, e, { A }) => A(() => incentiveToFiscal(+x.dataset.incApply))],
  ['[data-inc]', (x, e, { W }) => { e.preventDefault(); return W(() => openIncentive(x.dataset.inc || null)); }],
  ['[data-lkpm-cfg]', (x, e, { A }) => { e.preventDefault(); return A(openLkpmCfg); }],
);
