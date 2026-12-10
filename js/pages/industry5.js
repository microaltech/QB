'use strict';
/* =========================================================
   Batch AT — Modul usaha: konveksi/garmen, laundry & salon/spa, SPBU, percetakan
   ========================================================= */
Object.assign(IND_MODS, {
  garment: ['Konveksi & garmen', 'Pesanan dengan matriks warna × ukuran, mode FOB/CMT/maklon ke penjahit, tahapan produksi (potong–jahit–finishing–QC–packing), estimasi vs HPP aktual per potong.', '#/garment'],
  salon: ['Laundry, salon & spa', 'Katalog layanan, booking per terapis/kapster, papan status cucian kiloan, paket member berbasis sesi (pendapatan diterima di muka), komisi terapis.', '#/salon'],
  fuel: ['SPBU', 'Tangki & nozzle, laporan shift dari totalisator, setoran operator & non-tunai, penerimaan BBM, dipping vs stok buku dengan toleransi susut, jurnal otomatis.', '#/fuel'],
  print: ['Percetakan', 'Kalkulator harga cetak offset (plano, up, inschiet, plat, ongkos cetak, finishing) dan cetak digital/banner per m², DP & pelunasan, HPP aktual vs estimasi.', '#/print'],
});
Object.assign(IND_ACCTS, {
  garment: [['4-5300', 'Pendapatan Jasa Maklon (CMT)', 'income', 'cmt_rev']],
  salon: [['4-5310', 'Pendapatan Jasa Layanan', 'income', 'svc_rev'], ['2-2796', 'Pendapatan Diterima di Muka Paket Member', 'ocl', 'pkg_liab'], ['6-6750', 'Beban Komisi Terapis', 'expense', 'comm_exp'], ['2-2797', 'Utang Komisi Terapis', 'ocl', 'comm_pay']],
  fuel: [['1-1420', 'Persediaan BBM', 'inventory', 'fuel_inv'], ['4-5320', 'Penjualan BBM', 'income', 'fuel_rev'], ['5-5600', 'Harga Pokok BBM', 'cogs', 'fuel_cogs'], ['6-6755', 'Beban Susut BBM', 'expense', 'fuel_loss'], ['1-1425', 'Piutang Non-tunai (EDC/QRIS/Voucher)', 'oca', 'fuel_edc'], ['1-1440', 'Piutang Selisih Setoran Operator', 'oca', 'op_short']],
  print: [['4-5330', 'Pendapatan Jasa Cetak', 'income', 'print_rev']],
});
const i5S = k => sysAcct(k)?.id || '';
const projCost = projId => projId ? round2(sum(ledger().filter(x => x.proj === projId && ['cogs', 'expense', 'oe'].includes(getAcct(x.acct)?.type)), x => x.dr - x.cr)) : 0;
const newProject = name => ({ id: uid(), name, kind: 'project', active: true });
const indInvoice = (custId, date, lines, extra = {}, alloc = numberAllocator()) => { const cu = getCustomer(custId) || {}, rate = num(DB.company.defaultTax ?? 11);
  return { id: uid(), number: alloc('invoice'), date, dueDate: addDays(date, 14), customerId: custId, email: cu.email || '', billAddr: cu.address || '', terms: 14, taxRate: rate, discountPct: 0, currency: HOME_CUR, fxRate: 1, lines: lines.map(l => ({ itemId: '', taxable: rate > 0, ...l })), created: new Date().toISOString(), ...extra }; };

/* ---------------------------------------------------------
   1. Konveksi & garmen
   --------------------------------------------------------- */
const GM_SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL'];
const GM_MODE = { fob: 'Full package (bahan dari kami)', cmt: 'CMT / maklon (bahan dari pemesan)', subcon: 'Disubkontrakkan ke penjahit (CMT vendor)' };
const GM_STAGES = [['cut', 'Potong'], ['sew', 'Jahit'], ['finish', 'Finishing'], ['qc', 'QC lolos'], ['pack', 'Packing']];
const gmQty = o => sum(o.matrix || [], r => sum(GM_SIZES, s => num(r.q?.[s])));
const gmSizeTot = o => Object.fromEntries(GM_SIZES.map(s => [s, sum(o.matrix || [], r => num(r.q?.[s]))]));
const gmValue = o => round2(sum(o.matrix || [], r => sum(GM_SIZES, s => num(r.q?.[s]) * (num(o.price) + num(o.upsize?.[s])))));
/* Estimasi HPP per potong: bahan (meter × harga), aksesori, ongkos jahit/CMT, overhead % */
function gmEstimate(o) {
  const c = o.cons || {}, fabric = o.mode === 'cmt' ? 0 : round2(num(c.fabric) * num(c.fabricPrice)), trims = num(c.trims), cmt = num(c.cmt), oh = round2((fabric + trims + cmt) * num(c.overheadPct) / 100);
  const per = round2(fabric + trims + cmt + oh), q = gmQty(o);
  return { fabric, trims, cmt, oh, per, total: round2(per * q), fabricM: round2(num(c.fabric) * q * (1 + num(c.allowancePct) / 100)) };
}
function gmActual(o) {
  const q = gmQty(o), good = num(o.stages?.pack) || num(o.stages?.qc) || Math.max(0, q - num(o.reject)), cost = projCost(o.projectId), val = gmValue(o);
  return { cost, good, per: good ? round2(cost / good) : 0, margin: round2(val - cost), rejectPct: q ? round2(num(o.reject) / q * 100) : 0 };
}
function gmBillOps(o, { date, pct = 100 }, alloc = numberAllocator()) {
  const f = num(pct) / 100, inc = o.mode === 'cmt' ? i5S('cmt_rev') : '', lines = [];
  for (const r of o.matrix || []) {
    const base = sum(GM_SIZES, s => num(r.q?.[s])); if (base) lines.push({ desc: `${o.style} · ${r.color} (${GM_SIZES.filter(s => num(r.q?.[s])).map(s => `${s}:${num(r.q[s])}`).join(' ')})${f < 1 ? ` · ${num(pct)}%` : ''}`, qty: base, rate: round2(num(o.price) * f), ...(inc ? { incAcct: inc } : {}), projectId: o.projectId });
    for (const s of GM_SIZES) if (num(o.upsize?.[s]) && num(r.q?.[s])) lines.push({ desc: `Tambahan ukuran ${s} · ${r.color}`, qty: num(r.q[s]), rate: round2(num(o.upsize[s]) * f), ...(inc ? { incAcct: inc } : {}), projectId: o.projectId });
  }
  return [{ coll: 'invoices', data: indInvoice(o.customerId, date, lines, { garmentId: o.id, projectId: o.projectId, memo: `${o.number} — ${o.style}` }, alloc) }];
}
function pageGarment(params) {
  const head = pageHead('Konveksi &amp; Garmen', '', 'Pesanan seragam/kaos/garmen dengan matriks warna × ukuran, kalkulasi biaya per potong, tahapan produksi, dan perbandingan HPP aktual.') + indTabs('#/garment');
  if (!indOn('garment')) return head + indGate('garment');
  const w = can('write'), L = DB.garmentOrders.slice().sort((a, b) => (a.status === 'done') - (b.status === 'done') || String(a.due).localeCompare(String(b.due))), T = todayISO();
  return head + `<div class="filters">${w ? `<button class="btn primary" data-gm>${icon('plus', 16)} Pesanan baru</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Pesanan berjalan</span><b>${L.filter(o => o.status !== 'done').length}</b></div><div class="kpi"><span>Potong dalam proses</span><b>${_nf.format(sum(L.filter(o => o.status !== 'done'), gmQty))}</b></div><div class="kpi"><span>Terlambat</span><b>${L.filter(o => o.status !== 'done' && o.due < T).length}</b></div></div>` +
    dataTable([{ h: 'Pesanan', f: o => `<a href="#" data-gm="${o.id}"><b>${esc(o.number)}</b> ${esc(o.style)}</a><div class="muted small">${esc(partyName('customer', o.customerId))} · ${GM_MODE[o.mode].split(' (')[0]}</div>` }, { h: 'Jatuh tempo', f: o => fmtDate(o.due) + (o.status !== 'done' && o.due < T ? ' <span class="pill st-overdue">terlambat</span>' : '') },
      { h: 'Potong', cls: 'num', f: o => _nf.format(gmQty(o)) }, { h: 'Progres', f: o => { const q = gmQty(o) || 1; return GM_STAGES.map(([k, l]) => `<span class="small">${l} ${Math.round(num(o.stages?.[k]) / q * 100)}%</span>`).join(' · ') + `<div class="ag-bar"><i style="width:${Math.min(100, num(o.stages?.pack) / q * 100)}%"></i></div>`; } },
      { h: 'Nilai', cls: 'num', f: o => money(gmValue(o)) }, { h: 'HPP/potong est. → aktual', cls: 'num', f: o => { const a = gmActual(o); return `${money(gmEstimate(o).per)} → ${a.cost ? money(a.per) : '—'}`; } },
      { h: '', f: o => w && o.status !== 'done' ? `<button class="btn sm" data-gm-prog="${o.id}">Progres</button> <button class="btn sm" data-gm-bill="${o.id}">Tagih</button>` : o.status === 'done' ? '<span class="pill st-paid">Selesai</span>' : '' }], L, { empty: 'Belum ada pesanan.' }) +
    '<p class="muted small">Biaya aktual dibaca dari transaksi bertanda proyek pesanan (pembelian bahan, ongkos jahit penjahit luar, upah borongan). Mode CMT: bahan milik pemesan sehingga tidak masuk HPP, pendapatan dicatat sebagai jasa maklon (dipotong PPh 23 oleh pemesan badan).</p>';
}
function openGarment(id) {
  const o = id ? structuredClone(byId('garmentOrders', id)) : { number: 'KV-' + String(DB.garmentOrders.length + 1).padStart(4, '0'), customerId: DB.customers[0]?.id || '', style: '', date: todayISO(), due: addDays(todayISO(), 21), mode: 'fob', price: 0, upsize: { XXL: 5000, '3XL': 10000 }, matrix: [{ color: 'Hitam', q: {} }], cons: { fabric: 1.2, fabricPrice: 45000, allowancePct: 5, trims: 3000, cmt: 15000, overheadPct: 10 }, stages: {}, reject: 0, status: 'active' };
  const mrow = r => `<tr data-mx><td><input class="input" name="color" value="${esc(r.color || '')}" placeholder="Warna"></td>${GM_SIZES.map(s => `<td><input class="input num" type="number" name="q_${s}" value="${num(r.q?.[s]) || ''}" style="width:64px"></td>`).join('')}</tr>`;
  const m = openModal({ title: id ? `${o.number} · ${o.style}` : 'Pesanan konveksi baru', size: 'lg', body: `<form data-gmf onsubmit="return false"><div class="grid g3">${field('No. pesanan', `<input class="input" name="number" value="${esc(o.number)}">`)}${field('Model / artikel *', `<input class="input" name="style" value="${esc(o.style)}" placeholder="Kaos polo seragam">`)}${field('Pemesan', `<select class="input" name="customerId">${options(DB.customers, o.customerId, { label: c => c.name })}</select>`)}
    ${field('Mode', `<select class="input" name="mode">${Object.entries(GM_MODE).map(([k, l]) => `<option value="${k}" ${o.mode === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}${field('Tanggal', `<input class="input" type="date" name="date" value="${o.date}">`)}${field('Jatuh tempo kirim', `<input class="input" type="date" name="due" value="${o.due}">`)}
    ${field('Harga per potong', `<input class="input num" type="number" name="price" value="${o.price}">`)}${field('Tambahan XXL', `<input class="input num" type="number" name="upXXL" value="${num(o.upsize?.XXL)}">`)}${field('Tambahan 3XL', `<input class="input num" type="number" name="up3XL" value="${num(o.upsize?.['3XL'])}">`)}</div>
    <h4>Matriks warna × ukuran</h4><table class="table compact"><thead><tr><th>Warna</th>${GM_SIZES.map(s => `<th>${s}</th>`).join('')}</tr></thead><tbody data-mxs>${o.matrix.map(mrow).join('')}</tbody></table><button type="button" class="btn sm" data-mx-add>${icon('plus', 14)} Warna</button>
    <h4>Biaya per potong</h4><div class="grid g3">${field('Kebutuhan bahan (m/potong)', `<input class="input num" type="number" step="any" name="fabric" value="${o.cons.fabric}">`)}${field('Harga bahan per meter', `<input class="input num" type="number" name="fabricPrice" value="${o.cons.fabricPrice}">`)}${field('Kelonggaran potong (%)', `<input class="input num" type="number" step="any" name="allowancePct" value="${o.cons.allowancePct}">`)}
    ${field('Aksesori (kancing, label, benang) per potong', `<input class="input num" type="number" name="trims" value="${o.cons.trims}">`)}${field('Ongkos jahit / CMT per potong', `<input class="input num" type="number" name="cmt" value="${o.cons.cmt}">`)}${field('Overhead (%)', `<input class="input num" type="number" step="any" name="overheadPct" value="${o.cons.overheadPct}">`)}</div><p class="small" data-gm-sum></p></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-gmf]', m.el);
  const val = () => ({ ...o, number: f.number.value.trim(), style: f.style.value.trim(), customerId: f.customerId.value, mode: f.mode.value, date: f.date.value, due: f.due.value, price: num(f.price.value), upsize: { XXL: num(f.upXXL.value), '3XL': num(f.up3XL.value) },
    matrix: $$('tr[data-mx]', f).map(tr => ({ color: $('[name=color]', tr).value.trim(), q: Object.fromEntries(GM_SIZES.map(s => [s, num($(`[name=q_${s}]`, tr).value)]).filter(([, v]) => v)) })).filter(r => r.color && Object.keys(r.q).length),
    cons: Object.fromEntries(['fabric', 'fabricPrice', 'allowancePct', 'trims', 'cmt', 'overheadPct'].map(k => [k, num(f[k].value)])) });
  const sm = () => { const x = val(), e = gmEstimate(x), v = gmValue(x), q = gmQty(x); $('[data-gm-sum]', f).innerHTML = `${_nf.format(q)} potong · nilai ${money(v)} · HPP/potong ${money(e.per)} (bahan ${money(e.fabric)}, aksesori ${money(e.trims)}, jahit ${money(e.cmt)}, overhead ${money(e.oh)}) · kebutuhan bahan ${_nf.format(e.fabricM)} m · <b>laba kotor ${money(v - e.total)}${v ? ` (${Math.round((v - e.total) / v * 100)}%)` : ''}</b>`; };
  f.addEventListener('input', sm); m.el.addEventListener('click', e => { if (e.target.closest('[data-mx-add]')) { $('[data-mxs]', f).insertAdjacentHTML('beforeend', mrow({ q: {} })); } }); sm();
  $('[data-ok]', m.el).onclick = async () => {
    const x = val(); if (!x.style) return toast('Isi model', 'err'); if (!x.customerId) return toast('Pilih pemesan', 'err'); if (!gmQty(x)) return toast('Isi jumlah per ukuran', 'err');
    const ops = []; if (!x.projectId) { const c = newProject(`${x.number} ${x.style}`); ops.push({ coll: 'classes', data: c }); x.projectId = c.id; }
    ops.push({ coll: 'garmentOrders', data: { ...x, id: id || uid() } });
    try { await commitBatch(ops, 'Pesanan konveksi'); m.close(); toast('Disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openGarmentProg(id) {
  const o = byId('garmentOrders', id), q = gmQty(o);
  const m = openModal({ title: 'Progres produksi · ' + o.number, body: `<form data-gpf onsubmit="return false"><p class="muted small">Total ${_nf.format(q)} potong. Isi jumlah kumulatif yang sudah melewati setiap tahap.</p><div class="grid g3">${GM_STAGES.map(([k, l]) => field(l, `<input class="input num" type="number" name="${k}" value="${num(o.stages?.[k]) || ''}">`)).join('')}${field('Reject / cacat', `<input class="input num" type="number" name="reject" value="${num(o.reject) || ''}">`)}</div>
    <label class="check"><input type="checkbox" name="done" ${o.status === 'done' ? 'checked' : ''}> Pesanan selesai dikirim</label></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-gpf]', m.el);
  $('[data-ok]', m.el).onclick = async () => {
    const st = Object.fromEntries(GM_STAGES.map(([k]) => [k, num(f[k].value)]));
    for (let i = 1; i < GM_STAGES.length; i++) if (st[GM_STAGES[i][0]] > st[GM_STAGES[i - 1][0]]) return toast(`${GM_STAGES[i][1]} melebihi ${GM_STAGES[i - 1][1]}`, 'err');
    if (st.cut > q * 1.1) return toast('Potong melebihi pesanan lebih dari 10%', 'err');
    try { await commitBatch([{ coll: 'garmentOrders', data: { ...o, stages: st, reject: num(f.reject.value), status: f.done.checked ? 'done' : 'active' } }], 'Progres'); m.close(); toast('Progres disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openGarmentBill(id) {
  const o = byId('garmentOrders', id), billed = sum(DB.invoices.filter(i => i.garmentId === o.id), i => salesTotals(i).subtotal), v = gmValue(o);
  const m = openModal({ title: 'Tagih · ' + o.number, body: `<form data-gbf onsubmit="return false"><div class="grid g2">${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Persentase nilai pesanan', `<input class="input num" type="number" name="pct" value="${billed ? Math.max(0, Math.round((v - billed) / (v || 1) * 100)) : 50}">`)}</div><p class="muted small">Nilai pesanan ${money(v)}; sudah ditagih ${money(billed)}. Umumnya DP 50% saat order dan pelunasan saat kirim.</p></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Buat faktur</button>' });
  const f = $('[data-gbf]', m.el);
  $('[data-ok]', m.el).onclick = async () => {
    if (!(num(f.pct.value) > 0)) return toast('Isi persentase', 'err'); if (billed + v * num(f.pct.value) / 100 > v + 1 && !confirm('Melebihi nilai pesanan. Lanjutkan?')) return; if (!await closeGuard([f.date.value])) return;
    const ops = gmBillOps(o, { date: f.date.value, pct: num(f.pct.value) }); try { await commitBatch(ops, 'Faktur'); m.close(); toast('Faktur ' + ops[0].data.number + ' dibuat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

/* ---------------------------------------------------------
   2. Laundry, salon & spa
   --------------------------------------------------------- */
const SVC_KIND = { salon: 'Salon / barbershop', spa: 'Spa & pijat', laundry: 'Laundry' };
const LDR_FLOW = [['booked', 'Diterima'], ['progress', 'Dicuci / dikerjakan'], ['ready', 'Siap diambil'], ['done', 'Selesai']];
const svcList = () => DB.company.svcCatalog || [];
const svcOf = id => svcList().find(s => s.id === id) || {};
const bkTotal = b => round2(sum(b.items || [], it => num(it.qty || 1) * num(it.price)));
const pkgUsed = p => DB.bookings.filter(b => b.pkgId === p.id && b.status === 'done').length;
const pkgUnit = p => round2(num(p.price) / Math.max(1, num(p.sessions)));
const pkgLeft = p => num(p.sessions) - pkgUsed(p);
function pkgSellOps(p, depositAcct, alloc = numberAllocator()) {
  const r = { id: uid(), number: alloc('salesReceipt'), date: p.date, customerId: p.customerId, depositAcct, method: 'Tunai', taxRate: 0, discountPct: 0, currency: HOME_CUR, fxRate: 1, memo: `Paket member ${p.name}`, pkgId: p.id, lines: [{ itemId: '', desc: `Paket ${p.name} (${p.sessions} sesi)`, qty: 1, rate: num(p.price), incAcct: i5S('pkg_liab') }], created: new Date().toISOString() };
  return [{ coll: 'salesReceipts', data: r }, { coll: 'memberPkgs', data: { ...p, receiptId: r.id } }];
}
/* Selesai: bayar langsung → nota tunai ke pendapatan jasa; pakai paket → pendapatan diterima di muka diakui sebesar nilai per sesi */
function bookingDoneOps(b, { date, depositAcct, method = 'Tunai' }, alloc = numberAllocator()) {
  if (b.pkgId) { const p = byId('memberPkgs', b.pkgId), v = pkgUnit(p), j = { id: uid(), number: alloc('journal'), date, memo: `Pemakaian paket ${p.name} · ${b.number}`, bookingId: b.id, created: new Date().toISOString(), lines: [{ acct: i5S('pkg_liab'), debit: v, credit: 0, desc: 'Sesi paket dipakai' }, { acct: i5S('svc_rev'), debit: 0, credit: v, desc: svcOf(b.items[0]?.svcId).name || 'Layanan' }] };
    return [{ coll: 'journals', data: j }, { coll: 'bookings', data: { ...b, status: 'done', doneDate: date, journalId: j.id } }]; }
  const r = { id: uid(), number: alloc('salesReceipt'), date, customerId: b.customerId || '', depositAcct, method, taxRate: 0, discountPct: 0, currency: HOME_CUR, fxRate: 1, memo: `${b.number} ${b.name || ''}`.trim(), bookingId: b.id, lines: (b.items || []).map(it => ({ itemId: '', desc: `${svcOf(it.svcId).name || 'Layanan'}${it.staffId ? ' · ' + (byId('employees', it.staffId)?.name || '') : ''}`, qty: num(it.qty || 1), rate: num(it.price), incAcct: i5S('svc_rev') })), created: new Date().toISOString() };
  return [{ coll: 'salesReceipts', data: r }, { coll: 'bookings', data: { ...b, status: 'done', doneDate: date, receiptId: r.id } }];
}
function commissionCalc(from, to) {
  const out = {};
  for (const b of DB.bookings.filter(b => b.status === 'done' && b.doneDate >= from && b.doneDate <= to)) for (const it of b.items || []) {
    if (!it.staffId) continue; const s = svcOf(it.svcId), base = b.pkgId ? pkgUnit(byId('memberPkgs', b.pkgId) || {}) : num(it.qty || 1) * num(it.price), c = Math.round(base * num(it.comm ?? s.comm) / 100);
    const r = out[it.staffId] || (out[it.staffId] = { staffId: it.staffId, n: 0, base: 0, comm: 0 }); r.n++; r.base = round2(r.base + base); r.comm += c;
  }
  return Object.values(out).sort((a, b) => b.comm - a.comm);
}
function commissionJournal(period, alloc = numberAllocator()) {
  const s = period + '-01', e = monthEnd(s), C = commissionCalc(s, e), tot = sum(C, c => c.comm);
  if (!tot) return null;
  return { id: uid(), number: alloc('journal'), date: e, memo: `Komisi terapis ${periodName(period)}`, commPeriod: period, created: new Date().toISOString(),
    lines: [{ acct: i5S('comm_exp'), debit: tot, credit: 0, desc: `${C.length} terapis` }, ...C.map(c => ({ acct: i5S('comm_pay'), debit: 0, credit: c.comm, desc: byId('employees', c.staffId)?.name || '', partyId: c.staffId }))] };
}
function pageSalon(params) {
  const head = pageHead('Laundry, Salon &amp; Spa', '', 'Booking layanan per terapis/kapster, papan status cucian, paket member berbasis sesi, dan komisi terapis.') + indTabs('#/salon');
  if (!indOn('salon')) return head + indGate('salon');
  const v = params.v || 'today', w = can('write'), T = params.d || todayISO(), prev = addMonthsKeep(todayISO(), -1).slice(0, 7);
  const seg = `<nav class="seg">${[['today', 'Jadwal'], ['laundry', 'Papan laundry'], ['pkg', 'Paket member'], ['comm', 'Komisi'], ['svc', 'Layanan']].map(([k, l]) => `<a href="#/salon?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  const btns = `<div class="filters">${w ? `<button class="btn primary" data-bk>${icon('plus', 16)} Booking / order</button><button class="btn" data-pkg>Jual paket</button>` : ''}${can('admin') ? '<button class="btn" data-svc>Atur layanan</button>' : ''}</div>`;
  const D = DB.bookings.filter(b => b.date === todayISO()), rev = sum(DB.bookings.filter(b => b.status === 'done' && b.doneDate === todayISO() && !b.pkgId), bkTotal);
  const kp = `<div class="kpis row"><div class="kpi"><span>Booking hari ini</span><b>${D.length}</b></div><div class="kpi"><span>Selesai hari ini</span><b>${D.filter(b => b.status === 'done').length}</b></div><div class="kpi"><span>Pendapatan tunai hari ini</span><b>${money(rev)}</b></div><div class="kpi"><span>Cucian siap diambil</span><b>${DB.bookings.filter(b => b.kind === 'laundry' && b.status === 'ready').length}</b></div><div class="kpi"><span>Sisa sesi paket</span><b>${_nf.format(sum(DB.memberPkgs, p => Math.max(0, pkgLeft(p))))}</b></div></div>`;
  const act = b => !w ? '' : b.status === 'done' || b.status === 'cancel' ? `<span class="pill ${b.status === 'done' ? 'st-paid' : ''}">${b.status === 'done' ? 'Selesai' : 'Batal'}</span>` : b.kind === 'laundry' && b.status !== 'ready' ? `<button class="btn sm" data-bk-next="${b.id}">${LDR_FLOW[LDR_FLOW.findIndex(x => x[0] === b.status) + 1]?.[1]}</button>` : `<button class="btn sm primary" data-bk-done="${b.id}">${b.pkgId ? 'Pakai sesi' : 'Bayar'}</button>`;
  const who = b => `<b>${esc(b.name || partyName('customer', b.customerId))}</b> <span class="muted small">${esc(b.number)}</span>`;
  if (v === 'laundry') {
    const L = DB.bookings.filter(b => b.kind === 'laundry' && b.status !== 'cancel' && (b.status !== 'done' || b.doneDate >= addDays(todayISO(), -7)));
    return head + seg + btns + kp + `<div class="grid g4">${LDR_FLOW.map(([k, l]) => `<div class="card"><h4>${l} <span class="muted">${L.filter(b => b.status === k).length}</span></h4>${L.filter(b => b.status === k).map(b => `<div class="card" style="padding:8px;margin:6px 0">${who(b)}<div class="small">${(b.items || []).map(it => `${esc(svcOf(it.svcId).name || '')} ${_nf.format(num(it.qty))} ${esc(svcOf(it.svcId).unit || '')}`).join(', ')}</div><div class="small muted">Janji selesai ${fmtDate(b.due || b.date)} · ${money(bkTotal(b))}</div>${act(b)}</div>`).join('') || '<p class="muted small">—</p>'}</div>`).join('')}</div>`;
  }
  if (v === 'pkg') return head + seg + btns + kp + dataTable([{ h: 'Member', f: p => `<b>${esc(partyName('customer', p.customerId))}</b><div class="muted small">${esc(p.name)}</div>` }, { h: 'Dibeli', f: p => fmtDate(p.date) }, { h: 'Berlaku s.d.', f: p => p.expiry ? fmtDate(p.expiry) + (p.expiry < todayISO() ? ' <span class="pill st-overdue">kedaluwarsa</span>' : '') : '—' },
    { h: 'Sesi', cls: 'num', f: p => `${pkgUsed(p)} / ${num(p.sessions)}` }, { h: 'Nilai per sesi', cls: 'num', f: p => money(pkgUnit(p)) }, { h: 'Saldo diterima di muka', cls: 'num', f: p => money(round2(pkgLeft(p) * pkgUnit(p))) }], DB.memberPkgs, { empty: 'Belum ada paket member.' }) +
    '<p class="muted small">Penjualan paket dicatat sebagai pendapatan diterima di muka dan diakui per sesi yang dipakai (PSAK 72). Sisa sesi paket yang kedaluwarsa dapat diakui sebagai pendapatan (breakage) lewat jurnal umum.</p>';
  if (v === 'comm') {
    const per = params.p || prev, s = per + '-01', C = commissionCalc(s, monthEnd(s)), posted = DB.journals.find(j => j.commPeriod === per);
    return head + seg + btns + `<div class="filters"><input class="input" type="month" value="${per}" onchange="location.hash='#/salon?v=comm&p='+this.value">${w && !posted && C.length && monthEnd(s) <= todayISO() ? `<button class="btn primary" data-comm-post="${per}">Bukukan komisi ${periodName(per)}</button>` : posted ? `<a href="#" data-open="journal" data-id="${posted.id}">Sudah dibukukan ${esc(posted.number)}</a>` : ''}</div>` +
      dataTable([{ h: 'Terapis / kapster', f: c => esc(byId('employees', c.staffId)?.name || '—') }, { h: 'Layanan', cls: 'num', f: c => c.n }, { h: 'Nilai layanan', cls: 'num', f: c => money(c.base) }, { h: 'Komisi', cls: 'num', f: c => money(c.comm) }], C, { empty: 'Belum ada layanan selesai pada periode ini.' }) +
      '<p class="muted small">Komisi dihitung dari nilai layanan × persen komisi layanan (atau per baris booking). Utang komisi dibayarkan bersama gaji; komisi merupakan penghasilan yang dipotong PPh 21.</p>';
  }
  if (v === 'svc') return head + seg + btns + dataTable([{ h: 'Layanan', f: s => `<b>${esc(s.name)}</b>` }, { h: 'Jenis', f: s => SVC_KIND[s.kind] || '' }, { h: 'Harga', cls: 'num', f: s => `${money(num(s.price))} / ${esc(s.unit || 'sesi')}` }, { h: 'Durasi', cls: 'num', f: s => s.minutes ? s.minutes + ' mnt' : '—' }, { h: 'Komisi', cls: 'num', f: s => num(s.comm) + '%' }], svcList(), { empty: 'Belum ada layanan. Atur katalog layanan dulu.' });
  const B = DB.bookings.filter(b => b.date === T && b.kind !== 'laundry').sort((a, b) => String(a.time).localeCompare(String(b.time))), staff = [...new Set(B.flatMap(b => (b.items || []).map(i => i.staffId || '')))];
  return head + seg + btns + kp + `<div class="filters"><input class="input" type="date" value="${T}" onchange="location.hash='#/salon?d='+this.value"></div>` +
    (B.length ? `<div class="grid g3">${staff.map(sid => `<div class="card"><h4>${esc(byId('employees', sid)?.name || 'Tanpa terapis')}</h4>${B.filter(b => (b.items || []).some(i => (i.staffId || '') === sid)).map(b => `<div class="row between" style="padding:6px 0;border-bottom:1px solid var(--line)"><div><b>${esc(b.time || '')}</b> ${who(b)}<div class="small muted">${(b.items || []).filter(i => (i.staffId || '') === sid).map(i => `${esc(svcOf(i.svcId).name || '')} · ${svcOf(i.svcId).minutes || '?'} mnt`).join(', ')}${b.pkgId ? ' · paket' : ''}</div></div>${act(b)}</div>`).join('')}</div>`).join('')}</div>` : '<div class="empty">Tidak ada booking pada tanggal ini.</div>');
}
function openSvc() {
  const S = svcList(), row = (s = { id: uid(), kind: 'salon', unit: '', comm: 10 }) => `<tr data-sv="${s.id}"><td><input class="input" name="name" value="${esc(s.name || '')}"></td><td><select class="input" name="kind">${Object.entries(SVC_KIND).map(([k, l]) => `<option value="${k}" ${s.kind === k ? 'selected' : ''}>${l}</option>`).join('')}</select></td><td><input class="input num" type="number" name="price" value="${s.price || ''}"></td><td><input class="input" name="unit" value="${esc(s.unit || '')}" placeholder="sesi / kg" style="width:70px"></td><td><input class="input num" type="number" name="minutes" value="${s.minutes || ''}" style="width:70px"></td><td><input class="input num" type="number" step="any" name="comm" value="${s.comm ?? ''}" style="width:70px"></td></tr>`;
  const m = openModal({ title: 'Katalog layanan', size: 'lg', body: `<form data-svf onsubmit="return false"><table class="table compact"><thead><tr><th>Layanan</th><th>Jenis</th><th>Harga</th><th>Satuan</th><th>Menit</th><th>Komisi %</th></tr></thead><tbody data-svs>${(S.length ? S : [undefined]).map(row).join('')}</tbody></table><button type="button" class="btn sm" data-sv-add>${icon('plus', 14)} Layanan</button></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-svf]', m.el); $('[data-sv-add]', f).onclick = () => $('[data-svs]', f).insertAdjacentHTML('beforeend', row());
  $('[data-ok]', m.el).onclick = async () => {
    const L = $$('tr[data-sv]', f).map(tr => { const q = n => $(`[name=${n}]`, tr).value; return { id: tr.dataset.sv, name: q('name').trim(), kind: q('kind'), price: num(q('price')), unit: q('unit').trim() || (q('kind') === 'laundry' ? 'kg' : 'sesi'), minutes: num(q('minutes')), comm: num(q('comm')) }; }).filter(s => s.name);
    try { await saveCompany({ ...DB.company, svcCatalog: L }); m.close(); toast('Katalog disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openBooking() {
  const S = svcList(); if (!S.length) return toast('Atur katalog layanan dulu', 'err');
  const E = DB.employees.filter(e => e.active !== false), P = DB.memberPkgs.filter(p => pkgLeft(p) > 0 && (!p.expiry || p.expiry >= todayISO()));
  const row = () => `<tr data-it><td><select class="input" name="svc">${S.map(s => `<option value="${s.id}">${esc(s.name)} — ${money(s.price)}/${esc(s.unit)}</option>`).join('')}</select></td><td><input class="input num" type="number" step="any" name="qty" value="1" style="width:70px"></td><td><select class="input" name="staff"><option value="">—</option>${E.map(e => `<option value="${e.id}">${esc(e.name)}</option>`).join('')}</select></td></tr>`;
  const m = openModal({ title: 'Booking / order baru', size: 'lg', body: `<form data-bkf onsubmit="return false"><div class="grid g3">${field('Pelanggan terdaftar', `<select class="input" name="customerId"><option value="">— tamu umum —</option>${options(DB.customers, '', { label: c => c.name })}</select>`)}${field('Nama tamu', '<input class="input" name="name">')}${field('Telepon', '<input class="input" name="phone">')}
    ${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Jam', '<input class="input" type="time" name="time" value="10:00">')}${field('Janji selesai (laundry)', `<input class="input" type="date" name="due" value="${addDays(todayISO(), 2)}">`)}
    ${field('Bayar dengan paket member', `<select class="input" name="pkgId"><option value="">— bayar langsung —</option>${P.map(p => `<option value="${p.id}">${esc(partyName('customer', p.customerId))} · ${esc(p.name)} (sisa ${pkgLeft(p)})</option>`).join('')}</select>`)}</div>
    <table class="table compact"><thead><tr><th>Layanan</th><th>Jumlah</th><th>Terapis / petugas</th></tr></thead><tbody data-its>${row()}</tbody></table><button type="button" class="btn sm" data-it-add>${icon('plus', 14)} Layanan</button></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-bkf]', m.el); $('[data-it-add]', f).onclick = () => $('[data-its]', f).insertAdjacentHTML('beforeend', row());
  $('[data-ok]', m.el).onclick = async () => {
    const items = $$('tr[data-it]', f).map(tr => { const s = svcOf($('[name=svc]', tr).value); return { svcId: s.id, qty: num($('[name=qty]', tr).value) || 1, price: num(s.price), staffId: $('[name=staff]', tr).value, comm: num(s.comm) }; });
    const pk = f.pkgId.value ? byId('memberPkgs', f.pkgId.value) : null, laundry = items.every(i => svcOf(i.svcId).kind === 'laundry');
    if (!f.customerId.value && !f.name.value.trim() && !pk) return toast('Isi pelanggan atau nama tamu', 'err');
    const b = { id: uid(), number: (laundry ? 'LD-' : 'BK-') + String(DB.bookings.length + 1).padStart(5, '0'), kind: laundry ? 'laundry' : 'salon', date: f.date.value, time: f.time.value, due: laundry ? f.due.value : '', customerId: pk ? pk.customerId : f.customerId.value, name: f.name.value.trim(), phone: f.phone.value.trim(), items: pk ? items.slice(0, 1) : items, pkgId: pk?.id || '', status: 'booked', created: new Date().toISOString() };
    try { await commitBatch([{ coll: 'bookings', data: b }], 'Booking'); m.close(); toast(`${b.number} dibuat`); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openBookingDone(id) {
  const b = byId('bookings', id);
  if (b.pkgId) return (async () => { if (!await closeGuard([todayISO()])) return; try { await commitBatch(bookingDoneOps(b, { date: todayISO() }), 'Sesi paket'); toast('Sesi paket dipakai'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } })();
  const m = openModal({ title: `Pembayaran ${b.number}`, body: `<form data-bdf onsubmit="return false"><p>Total <b>${money(bkTotal(b))}</b></p><div class="grid g2">${field('Metode', '<select class="input" name="method"><option>Tunai</option><option>QRIS</option><option>Kartu debit</option><option>Transfer</option></select>')}${field('Masuk ke', acctSel('depositAcct', firstBank(), a => a.type === 'bank'))}</div></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Terima pembayaran</button>' });
  const f = $('[data-bdf]', m.el);
  $('[data-ok]', m.el).onclick = async () => { if (!await closeGuard([todayISO()])) return; try { await commitBatch(bookingDoneOps(b, { date: todayISO(), depositAcct: f.depositAcct.value, method: f.method.value }), 'Pembayaran'); m.close(); toast('Pembayaran diterima'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}
function openPkgSell() {
  const S = svcList().filter(s => s.kind !== 'laundry');
  const m = openModal({ title: 'Jual paket member', body: `<form data-pkf onsubmit="return false"><div class="grid g2">${field('Pelanggan', `<select class="input" name="customerId">${options(DB.customers, '', { label: c => c.name })}</select>`)}${field('Layanan', `<select class="input" name="svcId">${S.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select>`)}
    ${field('Jumlah sesi', '<input class="input num" type="number" name="sessions" value="10">')}${field('Harga paket', '<input class="input num" type="number" name="price">')}${field('Berlaku (bulan)', '<input class="input num" type="number" name="months" value="6">')}${field('Masuk ke', acctSel('depositAcct', firstBank(), a => a.type === 'bank'))}</div></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Jual</button>' });
  const f = $('[data-pkf]', m.el), sv = () => svcOf(f.svcId.value), def = () => { if (!f.price.value) f.price.value = Math.round(num(sv().price) * num(f.sessions.value) * 0.85); }; def();
  $('[data-ok]', m.el).onclick = async () => {
    if (!f.customerId.value) return toast('Pilih pelanggan', 'err'); if (!(num(f.sessions.value) > 0 && num(f.price.value) > 0)) return toast('Isi sesi dan harga', 'err');
    const p = { id: uid(), customerId: f.customerId.value, svcId: f.svcId.value, name: `${sv().name} ${num(f.sessions.value)}×`, sessions: num(f.sessions.value), price: num(f.price.value), date: todayISO(), expiry: num(f.months.value) ? addMonthsKeep(todayISO(), num(f.months.value)) : '' };
    try { await commitBatch(pkgSellOps(p, f.depositAcct.value), 'Paket member'); m.close(); toast('Paket terjual'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

/* ---------------------------------------------------------
   3. SPBU
   --------------------------------------------------------- */
const fuelCfg = () => ({ products: [], tanks: [], nozzles: [], tolerance: 0.5, ...(DB.company.fuel || {}) });
const fuelShiftsSorted = () => DB.fuelShifts.slice().sort((a, b) => a.date.localeCompare(b.date) || num(a.shift) - num(b.shift));
const shiftKey = s => s.date + '#' + num(s.shift);
/* Meter awal = meter akhir shift sebelumnya pada nozzle yang sama */
function nozzleOpen(nz, s, list = fuelShiftsSorted()) {
  let v = num(nz.opening); for (const x of list) { if (shiftKey(x) >= shiftKey(s)) break; if (x.readings?.[nz.id] != null && x.readings[nz.id] !== '') v = num(x.readings[nz.id]); } return v;
}
function tankAvgCost(tk, upto) {
  const c = fuelCfg(), pr = c.products.find(p => p.id === tk.productId) || {}, D = DB.fuelDeliveries.filter(d => d.tankId === tk.id && d.date <= upto);
  const L = num(tk.opening) + sum(D, d => num(d.liters)); return L ? round2((num(tk.opening) * num(pr.cost) + sum(D, d => num(d.liters) * num(d.costPerL))) / L) : num(pr.cost);
}
function fuelShiftCalc(s, c = fuelCfg()) {
  const list = fuelShiftsSorted(), rows = c.nozzles.map(nz => {
    const tk = c.tanks.find(t => t.id === nz.tankId) || {}, pr = c.products.find(p => p.id === tk.productId) || {}, open = nozzleOpen(nz, s, list), close = s.readings?.[nz.id] != null && s.readings[nz.id] !== '' ? num(s.readings[nz.id]) : open;
    const liters = round2(close - open), price = num(s.prices?.[pr.id] ?? pr.price);
    return { nz, tk, pr, open, close, liters, price, value: Math.round(liters * price) };
  });
  const sales = sum(rows, r => r.value), noncash = num(s.noncash), diff = round2(num(s.deposit) + noncash - sales);
  const tanks = c.tanks.map(tk => {
    const sold = round2(sum(rows.filter(r => r.tk.id === tk.id), r => r.liters)), book = tankBook(tk, s, list) - sold, dip = s.dips?.[tk.id];
    const loss = dip != null && dip !== '' ? round2(book - num(dip)) : 0, tol = round2(sold * num(c.tolerance) / 100), cost = tankAvgCost(tk, s.date);
    return { tk, sold, book: round2(book), dip: dip === '' ? null : dip, loss, tol, over: loss > tol, cost, cogs: Math.round(sold * cost), lossCost: Math.round(loss * cost) };
  });
  return { rows, sales, noncash, diff, tanks, cogs: sum(tanks, t => t.cogs), lossCost: sum(tanks, t => t.lossCost) };
}
/* Stok buku awal shift = stok awal + penerimaan − penjualan shift sebelumnya; dipping yang sudah dibukukan menjadi saldo baru */
function tankBook(tk, s, list = fuelShiftsSorted()) {
  const c = fuelCfg(), D = DB.fuelDeliveries.filter(d => d.tankId === tk.id), dk = d => d.date + '#' + num(d.shift || 1), used = new Set(), N = c.nozzles.filter(n => n.tankId === tk.id);
  let v = num(tk.opening);
  const addDel = key => { for (const d of D) if (!used.has(d.id) && dk(d) <= key) { v += num(d.liters); used.add(d.id); } };
  for (const x of list) {
    if (shiftKey(x) >= shiftKey(s)) break;
    addDel(shiftKey(x));
    for (const nz of N) if (x.readings?.[nz.id] != null && x.readings[nz.id] !== '') v -= num(x.readings[nz.id]) - nozzleOpen(nz, x, list);
    if (x.journalId && x.dips?.[tk.id] != null && x.dips[tk.id] !== '') v = num(x.dips[tk.id]);
  }
  addDel(shiftKey(s));
  return round2(v);
}
function fuelShiftJournal(s, alloc = numberAllocator()) {
  const C = fuelShiftCalc(s), S = i5S, opn = byId('employees', s.operatorId)?.name || '';
  const lines = [{ acct: s.depositAcct, debit: num(s.deposit), credit: 0, desc: `Setoran ${opn}` }, { acct: S('fuel_edc'), debit: C.noncash, credit: 0, desc: 'EDC / QRIS / voucher' },
    { acct: S('op_short'), debit: Math.max(0, -C.diff), credit: Math.max(0, C.diff), desc: C.diff < 0 ? `Kurang setor ${opn}` : `Lebih setor ${opn}`, partyId: s.operatorId || '' },
    ...C.rows.filter(r => r.value).map(r => ({ acct: S('fuel_rev'), debit: 0, credit: r.value, desc: `${r.pr.name} ${_nf.format(r.liters)} L × ${money(r.price)} · ${r.nz.label}` })),
    ...C.tanks.filter(t => t.cogs).map(t => ({ acct: S('fuel_cogs'), debit: t.cogs, credit: 0, desc: `${t.tk.name} ${_nf.format(t.sold)} L` })), ...C.tanks.filter(t => t.cogs).map(t => ({ acct: S('fuel_inv'), debit: 0, credit: t.cogs, desc: t.tk.name })),
    ...C.tanks.filter(t => t.lossCost).map(t => ({ acct: S('fuel_loss'), debit: Math.max(0, t.lossCost), credit: Math.max(0, -t.lossCost), desc: `${t.loss > 0 ? 'Susut' : 'Lebih'} ${_nf.format(Math.abs(t.loss))} L ${t.tk.name}` })), ...C.tanks.filter(t => t.lossCost).map(t => ({ acct: S('fuel_inv'), debit: Math.max(0, -t.lossCost), credit: Math.max(0, t.lossCost), desc: t.tk.name }))].filter(l => l.debit || l.credit);
  return { id: uid(), number: alloc('journal'), date: s.date, memo: `Laporan shift ${s.shift} SPBU ${fmtDate(s.date)}`, fuelShiftId: s.id, created: new Date().toISOString(), lines };
}
function fuelDeliveryOps(d, alloc = numberAllocator()) {
  const c = fuelCfg(), tk = c.tanks.find(t => t.id === d.tankId) || {}, amt = Math.round(num(d.liters) * num(d.costPerL)), j = { id: uid(), number: alloc('journal'), date: d.date, memo: `Penerimaan BBM ${tk.name || ''} DO ${d.ref || ''}`, fuelDeliveryId: d.id, created: new Date().toISOString(), lines: [{ acct: i5S('fuel_inv'), debit: amt, credit: 0, desc: `${_nf.format(num(d.liters))} L × ${money(num(d.costPerL))}` }, { acct: d.payAcct, debit: 0, credit: amt }] };
  return [{ coll: 'journals', data: j }, { coll: 'fuelDeliveries', data: { ...d, journalId: j.id } }];
}
function pageFuel(params) {
  const head = pageHead('SPBU', '', 'Laporan shift dari totalisator nozzle, setoran operator, penerimaan BBM, serta dipping tangki vs stok buku dengan toleransi susut.') + indTabs('#/fuel');
  if (!indOn('fuel')) return head + indGate('fuel');
  const c = fuelCfg(), w = can('write'), L = fuelShiftsSorted().reverse();
  const btn = `<div class="filters">${w && c.nozzles.length ? `<button class="btn primary" data-fs>${icon('plus', 16)} Laporan shift</button><button class="btn" data-fdel>Penerimaan BBM</button>` : ''}${can('admin') ? `<button class="btn" data-fcfg>${icon('gear', 16)} Tangki, nozzle & harga</button>` : ''}</div>`;
  if (!c.nozzles.length) return head + btn + '<div class="empty">Atur produk BBM, tangki, dan nozzle (meter totalisator awal) untuk mulai.</div>';
  const last = L[0], T = todayISO(), M = L.filter(s => s.date.slice(0, 7) === T.slice(0, 7)).map(s => fuelShiftCalc(s, c));
  return head + btn + `<div class="kpis row">${c.tanks.map(tk => { const b = last ? fuelShiftCalc(last, c).tanks.find(t => t.tk.id === tk.id) : null, book = b ? (b.dip != null ? num(b.dip) : b.book) : tankBook(tk, { date: '9999', shift: 9 }); return `<div class="kpi"><span>${esc(tk.name)}</span><b>${_nf.format(Math.round(book))} L</b><div class="ag-bar"><i style="width:${Math.min(100, book / (num(tk.capacity) || 1) * 100)}%"></i></div></div>`; }).join('')}
    <div class="kpi"><span>Penjualan bulan ini</span><b>${money(sum(M, x => x.sales))}</b></div><div class="kpi"><span>Selisih setoran bulan ini</span><b>${money(sum(M, x => x.diff))}</b></div></div>` +
    dataTable([{ h: 'Shift', f: s => `${fmtDate(s.date)} · shift ${s.shift}<div class="muted small">${esc(byId('employees', s.operatorId)?.name || '')}</div>` }, { h: 'Liter', cls: 'num', f: s => _nf.format(sum(fuelShiftCalc(s, c).rows, r => r.liters)) }, { h: 'Penjualan', cls: 'num', f: s => money(fuelShiftCalc(s, c).sales) },
      { h: 'Setoran + non-tunai', cls: 'num', f: s => money(num(s.deposit) + num(s.noncash)) }, { h: 'Selisih', cls: 'num', f: s => { const d = fuelShiftCalc(s, c).diff; return `<span class="${d < 0 ? 'neg' : ''}">${money(d)}</span>`; } },
      { h: 'Susut', f: s => fuelShiftCalc(s, c).tanks.filter(t => t.dip != null).map(t => `<span class="${t.over ? 'pill st-overdue' : 'small'}">${esc(t.tk.name)} ${_nf.format(t.loss)} L${t.over ? ` > toleransi ${_nf.format(t.tol)}` : ''}</span>`).join(' ') || '—' },
      { h: '', f: s => s.journalId ? `<a href="#" data-open="journal" data-id="${s.journalId}">${esc(byId('journals', s.journalId)?.number || 'Jurnal')}</a>` : w ? `<button class="btn sm" data-fs="${s.id}">Ubah</button> <button class="btn sm primary" data-fs-post="${s.id}">Bukukan</button>` : '' }], L, { empty: 'Belum ada laporan shift.' }) +
    `<p class="muted small">Liter terjual = meter akhir − meter awal totalisator setiap nozzle. Susut = stok buku − hasil dipping; batas toleransi ${_nf.format(c.tolerance)}% dari volume terjual. HPP memakai biaya rata-rata tertimbang penerimaan BBM. Kekurangan setoran menjadi piutang operator.</p>`;
}
function openFuelCfg() {
  const c = fuelCfg(), P = c.products.length ? c.products : [{ id: uid(), name: 'Pertalite', price: 10000, cost: 9600 }, { id: uid(), name: 'Pertamax', price: 12500, cost: 12000 }, { id: uid(), name: 'Bio Solar', price: 6800, cost: 6500 }];
  const prow = p => `<tr data-pr="${p.id}"><td><input class="input" name="name" value="${esc(p.name)}"></td><td><input class="input num" type="number" name="price" value="${p.price}"></td><td><input class="input num" type="number" name="cost" value="${p.cost}"></td></tr>`;
  const trow = t => `<tr data-tk="${t.id}"><td><input class="input" name="name" value="${esc(t.name || '')}"></td><td><select class="input" name="productId">${P.map(p => `<option value="${p.id}" ${t.productId === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></td><td><input class="input num" type="number" name="capacity" value="${t.capacity || ''}"></td><td><input class="input num" type="number" name="opening" value="${t.opening || ''}"></td></tr>`;
  const nrow = n => `<tr data-nz="${n.id}"><td><input class="input" name="label" value="${esc(n.label || '')}"></td><td><input class="input" name="tankName" value="${esc(c.tanks.find(t => t.id === n.tankId)?.name || '')}" placeholder="nama tangki"></td><td><input class="input num" type="number" step="any" name="opening" value="${n.opening ?? ''}"></td></tr>`;
  const m = openModal({ title: 'Tangki, nozzle & harga', size: 'lg', body: `<form data-fcf onsubmit="return false"><h4>Produk</h4><table class="table compact"><thead><tr><th>Produk</th><th>Harga jual / L</th><th>Harga beli / L (stok awal)</th></tr></thead><tbody>${P.map(prow).join('')}</tbody></table>
    <h4>Tangki</h4><table class="table compact"><thead><tr><th>Nama</th><th>Produk</th><th>Kapasitas (L)</th><th>Stok awal (L)</th></tr></thead><tbody data-tks>${(c.tanks.length ? c.tanks : P.map((p, i) => ({ id: uid(), name: 'T' + (i + 1) + ' ' + p.name, productId: p.id }))).map(trow).join('')}</tbody></table>
    <h4>Nozzle</h4><table class="table compact"><thead><tr><th>Label</th><th>Tangki</th><th>Meter totalisator awal</th></tr></thead><tbody data-nzs>${(c.nozzles.length ? c.nozzles : [{ id: uid(), label: 'Pompa 1A' }]).map(nrow).join('')}</tbody></table><button type="button" class="btn sm" data-nz-add>${icon('plus', 14)} Nozzle</button>
    ${field('Toleransi susut (% dari volume terjual)', `<input class="input num" type="number" step="any" name="tolerance" value="${c.tolerance}">`)}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-fcf]', m.el); $('[data-nz-add]', f).onclick = () => $('[data-nzs]', f).insertAdjacentHTML('beforeend', nrow({ id: uid(), label: '' }));
  $('[data-ok]', m.el).onclick = async () => {
    const q = (tr, n) => $(`[name=${n}]`, tr).value;
    const products = $$('tr[data-pr]', f).map(tr => ({ id: tr.dataset.pr, name: q(tr, 'name').trim(), price: num(q(tr, 'price')), cost: num(q(tr, 'cost')) })).filter(p => p.name);
    const tanks = $$('tr[data-tk]', f).map(tr => ({ id: tr.dataset.tk, name: q(tr, 'name').trim(), productId: q(tr, 'productId'), capacity: num(q(tr, 'capacity')), opening: num(q(tr, 'opening')) })).filter(t => t.name);
    const nozzles = $$('tr[data-nz]', f).map(tr => ({ id: tr.dataset.nz, label: q(tr, 'label').trim(), tankId: tanks.find(t => t.name.toLowerCase() === q(tr, 'tankName').trim().toLowerCase())?.id || '', opening: num(q(tr, 'opening')) })).filter(n => n.label);
    if (nozzles.some(n => !n.tankId)) return toast('Nama tangki pada nozzle tidak dikenali', 'err');
    try { await saveCompany({ ...DB.company, fuel: { products, tanks, nozzles, tolerance: num(f.tolerance.value) } }); m.close(); toast('Disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openFuelShift(id) {
  const c = fuelCfg(), last = fuelShiftsSorted().pop(), s = id ? structuredClone(byId('fuelShifts', id)) : { date: todayISO(), shift: last && last.date === todayISO() ? Math.min(3, num(last.shift) + 1) : 1, operatorId: '', readings: {}, dips: {}, prices: Object.fromEntries(c.products.map(p => [p.id, p.price])), deposit: 0, noncash: 0, depositAcct: firstBank() };
  const m = openModal({ title: id ? `Shift ${s.shift} · ${fmtDate(s.date)}` : 'Laporan shift', size: 'lg', body: `<form data-fsf onsubmit="return false"><div class="grid g3">${field('Tanggal', `<input class="input" type="date" name="date" value="${s.date}">`)}${field('Shift', `<select class="input" name="shift">${[1, 2, 3].map(n => `<option ${num(s.shift) === n ? 'selected' : ''}>${n}</option>`).join('')}</select>`)}${field('Operator / pengawas', `<select class="input" name="operatorId"><option value="">—</option>${DB.employees.map(e => `<option value="${e.id}" ${e.id === s.operatorId ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</select>`)}</div>
    <h4>Meter totalisator akhir</h4><table class="table compact"><thead><tr><th>Nozzle</th><th>Meter awal</th><th>Meter akhir</th></tr></thead><tbody>${c.nozzles.map(nz => `<tr><td>${esc(nz.label)}</td><td class="num">${_nf.format(nozzleOpen(nz, s))}</td><td><input class="input num" type="number" step="any" name="r_${nz.id}" value="${s.readings?.[nz.id] ?? ''}"></td></tr>`).join('')}</tbody></table>
    <h4>Setoran</h4><div class="grid g3">${field('Setoran tunai', `<input class="input num" type="number" name="deposit" value="${s.deposit || ''}">`)}${field('Non-tunai (EDC/QRIS/voucher/fleet card)', `<input class="input num" type="number" name="noncash" value="${s.noncash || ''}">`)}${field('Disetor ke', acctSel('depositAcct', s.depositAcct, a => a.type === 'bank'))}</div>
    <h4>Dipping tangki akhir shift (opsional)</h4><div class="grid g3">${c.tanks.map(tk => field(tk.name + ' (L)', `<input class="input num" type="number" step="any" name="d_${tk.id}" value="${s.dips?.[tk.id] ?? ''}">`)).join('')}</div><div data-fs-sum class="small"></div></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-fsf]', m.el), val = () => ({ ...s, id: id || s.id || 'tmp', date: f.date.value, shift: num(f.shift.value), operatorId: f.operatorId.value, readings: Object.fromEntries(c.nozzles.map(nz => [nz.id, f['r_' + nz.id].value === '' ? '' : num(f['r_' + nz.id].value)])), dips: Object.fromEntries(c.tanks.map(tk => [tk.id, f['d_' + tk.id].value === '' ? '' : num(f['d_' + tk.id].value)])), deposit: num(f.deposit.value), noncash: num(f.noncash.value), depositAcct: f.depositAcct.value });
  const sm = () => { const C = fuelShiftCalc(val(), c); $('[data-fs-sum]', f).innerHTML = `${C.rows.map(r => `${esc(r.nz.label)}: ${_nf.format(r.liters)} L = ${money(r.value)}`).join(' · ')}<br><b>Penjualan ${money(C.sales)}</b> · setoran + non-tunai ${money(C.noncash + num(f.deposit.value))} · <b class="${C.diff < 0 ? 'neg' : ''}">selisih ${money(C.diff)}</b>${C.tanks.filter(t => t.dip != null).map(t => ` · ${esc(t.tk.name)} buku ${_nf.format(t.book)} L, susut ${_nf.format(t.loss)} L${t.over ? ' <span class="pill st-overdue">melebihi toleransi</span>' : ''}`).join('')}`; };
  f.addEventListener('input', sm); sm();
  $('[data-ok]', m.el).onclick = async () => {
    const x = val(); x.id = id || uid(); if (c.nozzles.some(nz => x.readings[nz.id] !== '' && num(x.readings[nz.id]) < nozzleOpen(nz, x))) return toast('Meter akhir lebih kecil dari meter awal', 'err');
    if (!id && DB.fuelShifts.some(y => y.date === x.date && num(y.shift) === x.shift)) return toast('Shift ini sudah dilaporkan', 'err');
    try { await commitBatch([{ coll: 'fuelShifts', data: x }], 'Shift'); m.close(); toast('Laporan shift disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openFuelDelivery() {
  const c = fuelCfg();
  const m = openModal({ title: 'Penerimaan BBM', body: `<form data-fdf onsubmit="return false"><div class="grid g2">${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Diterima pada shift', '<select class="input" name="shift"><option>1</option><option>2</option><option>3</option></select>')}
    ${field('Tangki', `<select class="input" name="tankId">${c.tanks.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select>`)}${field('No. DO / LO', '<input class="input" name="ref">')}${field('Volume diterima (L)', '<input class="input num" type="number" step="any" name="liters">')}${field('Harga tebus per liter', '<input class="input num" type="number" step="any" name="costPerL">')}${field('Dibayar dari', acctSel('payAcct', firstBank(), a => ['bank', 'ap', 'ocl'].includes(a.type)))}</div></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Catat</button>' });
  const f = $('[data-fdf]', m.el), pr = () => c.products.find(p => p.id === c.tanks.find(t => t.id === f.tankId.value)?.productId); f.costPerL.value = pr()?.cost || ''; f.tankId.addEventListener('change', () => { f.costPerL.value = pr()?.cost || ''; });
  $('[data-ok]', m.el).onclick = async () => {
    if (!(num(f.liters.value) > 0 && num(f.costPerL.value) > 0)) return toast('Isi volume dan harga', 'err'); if (!await closeGuard([f.date.value])) return;
    const d = { id: uid(), date: f.date.value, shift: num(f.shift.value) || 1, tankId: f.tankId.value, ref: f.ref.value.trim(), liters: num(f.liters.value), costPerL: num(f.costPerL.value), payAcct: f.payAcct.value };
    try { await commitBatch(fuelDeliveryOps(d), 'Penerimaan BBM'); m.close(); toast('Penerimaan BBM dicatat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

/* ---------------------------------------------------------
   4. Percetakan
   --------------------------------------------------------- */
const PR_PRODUCTS = { brosur: 'Brosur / flyer', kartu: 'Kartu nama', buku: 'Buku / katalog', kemasan: 'Kemasan / box', stiker: 'Stiker', banner: 'Banner / spanduk (per m²)', lain: 'Lainnya' };
/* Jumlah "up": potongan jadi (dengan bleed) yang muat di satu lembar cetak, dicoba dua arah */
function printUps(pw, ph, sw, sh) { if (!(pw > 0 && ph > 0 && sw > 0 && sh > 0)) return 0; return Math.max(Math.floor(sw / pw) * Math.floor(sh / ph), Math.floor(sw / ph) * Math.floor(sh / pw)); }
function printCalc(sp) {
  const qty = num(sp.qty), fin = (sp.finishing || []).filter(x => x.name), per = { pcs: qty, job: 1 };
  if (sp.product === 'banner') {
    const area = round2(num(sp.w) / 100 * num(sp.h) / 100 * qty), material = Math.round(area * num(sp.m2Price)), finishing = Math.round(sum(fin, x => num(x.price) * (x.per === 'job' ? 1 : x.per === 'm2' ? area : qty)));
    const cost = material + finishing, price = Math.round(cost * (1 + num(sp.margin) / 100));
    return { kind: 'large', area, material, finishing, cost, price, unit: qty ? round2(price / qty) : 0 };
  }
  const bleed = num(sp.bleed ?? 0.3) * 2, pages = Math.max(1, num(sp.pages || 1)), ups = printUps(num(sp.w) + bleed, num(sp.h) + bleed, num(sp.sheetW), num(sp.sheetH));
  const net = ups ? Math.ceil(qty * pages / ups) : 0, colors = num(sp.colorsF) + num(sp.colorsB), waste = Math.ceil(net * num(sp.wastePct) / 100) + num(sp.setupSheets) * (colors ? Math.ceil(colors / 4) : 0);
  const sheets = net + waste, planos = Math.ceil(sheets / Math.max(1, num(sp.perPlano))), paper = Math.round(planos * num(sp.planoPrice));
  const plates = colors * (sp.product === 'buku' ? Math.ceil(pages / Math.max(1, ups)) : 1), plate = Math.round(plates * num(sp.platePrice)), runs = Math.max(1, Math.ceil(sheets / 1000));
  const printing = Math.round(Math.max(num(sp.minRun), runs * num(sp.per1000)) * Math.max(1, colors));
  const finishing = Math.round(sum(fin, x => num(x.price) * (x.per === 'sheet' ? sheets : per[x.per] ?? qty)));
  const cost = paper + plate + printing + finishing, price = Math.round(cost * (1 + num(sp.margin) / 100));
  return { kind: 'offset', ups, net, waste, sheets, planos, paper, plates, plate, printing, finishing, cost, price, unit: qty ? round2(price / qty) : 0 };
}
const pjBilled = j => round2(sum(DB.invoices.filter(i => i.printJobId === j.id), i => salesTotals(i).subtotal));
function printBillOps(j, { date, amount, desc }, alloc = numberAllocator()) {
  return [{ coll: 'invoices', data: indInvoice(j.customerId, date, [{ desc: desc || `${j.title} (${_nf.format(num(j.spec.qty))} ${j.spec.product === 'banner' ? 'lembar' : 'pcs'})`, qty: 1, rate: round2(num(amount)), incAcct: i5S('print_rev'), projectId: j.projectId }], { printJobId: j.id, projectId: j.projectId, memo: `${j.number} — ${j.title}` }, alloc) }];
}
const PJ_ST = { quote: 'Penawaran', approved: 'Disetujui', production: 'Produksi', done: 'Selesai' };
function pagePrint() {
  const head = pageHead('Percetakan', '', 'Kalkulasi harga cetak offset dan digital/large format, order produksi, DP & pelunasan, serta HPP aktual dibanding estimasi.') + indTabs('#/print');
  if (!indOn('print')) return head + indGate('print');
  const w = can('write'), L = DB.printJobs.slice().sort((a, b) => (a.status === 'done') - (b.status === 'done') || String(b.date).localeCompare(String(a.date)));
  return head + `<div class="filters">${w ? `<button class="btn primary" data-pj>${icon('plus', 16)} Hitung harga / order</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Penawaran terbuka</span><b>${L.filter(j => j.status === 'quote').length}</b></div><div class="kpi"><span>Dalam produksi</span><b>${L.filter(j => ['approved', 'production'].includes(j.status)).length}</b></div><div class="kpi"><span>Nilai order berjalan</span><b>${money(sum(L.filter(j => j.status !== 'quote' && j.status !== 'done'), j => num(j.price)))}</b></div></div>` +
    dataTable([{ h: 'Order', f: j => `<a href="#" data-pj="${j.id}"><b>${esc(j.number)}</b> ${esc(j.title)}</a><div class="muted small">${esc(partyName('customer', j.customerId))} · ${PR_PRODUCTS[j.spec.product]} · ${_nf.format(num(j.spec.qty))}</div>` }, { h: 'Selesai', f: j => j.due ? fmtDate(j.due) : '—' }, { h: 'Status', f: j => `<span class="pill ${j.status === 'done' ? 'st-paid' : ''}">${PJ_ST[j.status]}</span>` },
      { h: 'Harga', cls: 'num', f: j => `${money(num(j.price))}<div class="muted small">${money(j.calc?.unit || 0)}/pcs</div>` }, { h: 'Ditagih', cls: 'num', f: j => money(pjBilled(j)) }, { h: 'HPP est. → aktual', cls: 'num', f: j => `${money(j.calc?.cost || 0)} → ${j.projectId && projCost(j.projectId) ? money(projCost(j.projectId)) : '—'}` },
      { h: '', f: j => !w ? '' : j.status === 'quote' ? `<button class="btn sm primary" data-pj-ok="${j.id}">Setujui</button>` : j.status !== 'done' ? `<button class="btn sm" data-pj-bill="${j.id}">${pjBilled(j) ? 'Selesai & lunasi' : 'Tagih DP'}</button>` : '' }], L, { empty: 'Belum ada order.' }) +
    '<p class="muted small">Biaya aktual dibaca dari transaksi bertanda proyek order (kertas, plat, ongkos cetak luar, finishing). Jasa cetak atas pesanan dikenai PPN; pemesan badan memotong PPh 23 bila berupa jasa (cetak dengan bahan dari pemesan).</p>';
}
function openPrintJob(id) {
  const j = id ? structuredClone(byId('printJobs', id)) : { number: 'PR-' + String(DB.printJobs.length + 1).padStart(4, '0'), customerId: DB.customers[0]?.id || '', title: '', date: todayISO(), due: addDays(todayISO(), 7), status: 'quote', dpPct: 50,
    spec: { product: 'brosur', qty: 5000, w: 21, h: 29.7, pages: 1, bleed: 0.3, sheetW: 32.5, sheetH: 48, perPlano: 4, planoPrice: 3500, colorsF: 4, colorsB: 4, wastePct: 3, setupSheets: 50, platePrice: 75000, per1000: 60000, minRun: 1, margin: 30, m2Price: 25000, finishing: [{ name: 'Potong', per: 'job', price: 50000 }] } };
  const sp = j.spec, n = (k, l, step = 'any') => field(l, `<input class="input num" type="number" step="${step}" name="${k}" value="${sp[k] ?? ''}">`);
  const frow = x => `<tr data-fn><td><input class="input" name="fname" value="${esc(x.name || '')}" placeholder="Laminasi doff"></td><td><select class="input" name="fper">${[['pcs', 'per pcs'], ['sheet', 'per lembar cetak'], ['m2', 'per m²'], ['job', 'per order']].map(([k, l]) => `<option value="${k}" ${x.per === k ? 'selected' : ''}>${l}</option>`).join('')}</select></td><td><input class="input num" type="number" step="any" name="fprice" value="${x.price ?? ''}"></td></tr>`;
  const m = openModal({ title: id ? `${j.number} · ${j.title}` : 'Kalkulasi harga cetak', size: 'lg', body: `<form data-pjf onsubmit="return false"><div class="grid g3">${field('Judul pekerjaan *', `<input class="input" name="title" value="${esc(j.title)}" placeholder="Brosur promo A4">`)}${field('Pelanggan', `<select class="input" name="customerId">${options(DB.customers, j.customerId, { label: c => c.name })}</select>`)}${field('Produk', `<select class="input" name="product">${Object.entries(PR_PRODUCTS).map(([k, l]) => `<option value="${k}" ${sp.product === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
    ${n('qty', 'Jumlah (pcs / lembar)', '1')}${n('w', 'Lebar jadi (cm)')}${n('h', 'Tinggi jadi (cm)')}</div>
    <div data-offset><div class="grid g4">${n('pages', 'Halaman (buku)', '1')}${n('bleed', 'Bleed per sisi (cm)')}${n('sheetW', 'Lebar lembar cetak (cm)')}${n('sheetH', 'Tinggi lembar cetak (cm)')}${n('perPlano', 'Lembar cetak per plano', '1')}${n('planoPrice', 'Harga kertas per plano')}${n('colorsF', 'Warna muka', '1')}${n('colorsB', 'Warna belakang', '1')}${n('wastePct', 'Inschiet (%)')}${n('setupSheets', 'Kertas naik mesin per 4 warna', '1')}${n('platePrice', 'Harga plat per warna')}${n('per1000', 'Ongkos cetak per 1.000 lembar per warna')}</div></div>
    <div data-large>${n('m2Price', 'Harga bahan + tinta per m²')}</div>
    <h4>Finishing</h4><table class="table compact"><tbody data-fns>${(sp.finishing || []).map(frow).join('')}</tbody></table><button type="button" class="btn sm" data-fn-add>${icon('plus', 14)} Finishing</button>
    <div class="grid g3">${n('margin', 'Margin (%)')}${field('Tanggal selesai', `<input class="input" type="date" name="due" value="${j.due || ''}">`)}${field('DP (%)', `<input class="input num" type="number" name="dpPct" value="${j.dpPct}">`)}</div><div data-pj-sum class="card small"></div></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan penawaran</button>' });
  const f = $('[data-pjf]', m.el), keys = ['qty', 'w', 'h', 'pages', 'bleed', 'sheetW', 'sheetH', 'perPlano', 'planoPrice', 'colorsF', 'colorsB', 'wastePct', 'setupSheets', 'platePrice', 'per1000', 'm2Price', 'margin'];
  const val = () => ({ ...sp, product: f.product.value, ...Object.fromEntries(keys.map(k => [k, num(f[k].value)])), minRun: 1, finishing: $$('tr[data-fn]', f).map(tr => ({ name: $('[name=fname]', tr).value.trim(), per: $('[name=fper]', tr).value, price: num($('[name=fprice]', tr).value) })).filter(x => x.name) });
  const sm = () => {
    const s = val(), c = printCalc(s), big = s.product === 'banner'; $('[data-offset]', f).hidden = big; $('[data-large]', f).hidden = !big;
    $('[data-pj-sum]', f).innerHTML = big ? `Luas ${_nf.format(c.area)} m² · bahan ${money(c.material)} · finishing ${money(c.finishing)} · <b>HPP ${money(c.cost)} · harga ${money(c.price)} (${money(c.unit)}/lembar)</b>`
      : (c.ups ? `${c.ups} up per lembar cetak · ${_nf.format(c.net)} lembar + inschiet ${_nf.format(c.waste)} = ${_nf.format(c.sheets)} lembar (${_nf.format(c.planos)} plano)<br>Kertas ${money(c.paper)} · plat ${c.plates} × = ${money(c.plate)} · cetak ${money(c.printing)} · finishing ${money(c.finishing)}<br><b>HPP ${money(c.cost)} · harga jual ${money(c.price)} · ${money(c.unit)}/pcs</b>` : '<span class="neg">Ukuran jadi tidak muat di lembar cetak.</span>');
  };
  f.addEventListener('input', sm); f.addEventListener('change', sm); m.el.addEventListener('click', e => { if (e.target.closest('[data-fn-add]')) { $('[data-fns]', f).insertAdjacentHTML('beforeend', frow({ per: 'pcs' })); } }); sm();
  $('[data-ok]', m.el).onclick = async () => {
    const s = val(), c = printCalc(s); if (!f.title.value.trim()) return toast('Isi judul', 'err'); if (!c.price) return toast('Harga belum dapat dihitung', 'err');
    const x = { ...j, id: id || uid(), title: f.title.value.trim(), customerId: f.customerId.value, due: f.due.value, dpPct: num(f.dpPct.value), spec: s, calc: c, price: c.price };
    try { await commitBatch([{ coll: 'printJobs', data: x }], 'Order cetak'); m.close(); toast('Disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
async function printApprove(id) {
  const j = byId('printJobs', id), c = newProject(`${j.number} ${j.title}`);
  await commitBatch([{ coll: 'classes', data: c }, { coll: 'printJobs', data: { ...j, status: 'production', approved: todayISO(), projectId: c.id } }], 'Order disetujui'); toast('Order masuk produksi'); refresh();
}
function openPrintBill(id) {
  const j = byId('printJobs', id), b = pjBilled(j), final = b > 0, amt = final ? round2(num(j.price) - b) : Math.round(num(j.price) * num(j.dpPct) / 100);
  const m = openModal({ title: (final ? 'Pelunasan · ' : 'Tagih DP · ') + j.number, body: `<form data-pbf onsubmit="return false"><div class="grid g2">${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Jumlah (DPP)', `<input class="input num" type="number" name="amount" value="${amt}">`)}</div>${final ? '<label class="check"><input type="checkbox" name="done" checked> Tandai order selesai</label>' : ''}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Buat faktur</button>' });
  const f = $('[data-pbf]', m.el);
  $('[data-ok]', m.el).onclick = async () => {
    if (!(num(f.amount.value) > 0)) return toast('Isi jumlah', 'err'); if (!await closeGuard([f.date.value])) return;
    const ops = printBillOps(j, { date: f.date.value, amount: num(f.amount.value), desc: `${final ? 'Pelunasan' : `DP ${num(j.dpPct)}%`} · ${j.title}` });
    if (final && f.done?.checked) ops.push({ coll: 'printJobs', data: { ...j, status: 'done', doneDate: f.date.value } });
    try { await commitBatch(ops, 'Faktur cetak'); m.close(); toast('Faktur ' + ops[0].data.number + ' dibuat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

CLICK_EXT.push(
  ['[data-gm-prog]', (x, e, { W }) => W(() => openGarmentProg(x.dataset.gmProg))],
  ['[data-gm-bill]', (x, e, { W }) => W(() => openGarmentBill(x.dataset.gmBill))],
  ['[data-gm]', (x, e, { W }) => { e.preventDefault(); return W(() => openGarment(x.dataset.gm || null)); }],
  ['[data-svc]', (x, e, { A }) => A(openSvc)],
  ['[data-bk-done]', (x, e, { W }) => W(() => openBookingDone(x.dataset.bkDone))],
  ['[data-bk-next]', (x, e, { W }) => W(async () => { const b = byId('bookings', x.dataset.bkNext), i = LDR_FLOW.findIndex(s => s[0] === b.status); try { await commitBatch([{ coll: 'bookings', data: { ...b, status: LDR_FLOW[i + 1][0], [LDR_FLOW[i + 1][0] + 'At']: new Date().toISOString() } }], 'Status'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-bk]', (x, e, { W }) => W(openBooking)],
  ['[data-pkg]', (x, e, { W }) => W(openPkgSell)],
  ['[data-comm-post]', (x, e, { W }) => W(async () => { const j = commissionJournal(x.dataset.commPost); if (!j) return toast('Tidak ada komisi', 'err'); if (!await closeGuard([j.date])) return; try { await commitBatch([{ coll: 'journals', data: j }], 'Komisi'); toast('Komisi dibukukan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-fcfg]', (x, e, { A }) => A(openFuelCfg)],
  ['[data-fdel]', (x, e, { W }) => W(openFuelDelivery)],
  ['[data-fs-post]', (x, e, { W }) => W(async () => { const s = byId('fuelShifts', x.dataset.fsPost); if (!await closeGuard([s.date])) return; const j = fuelShiftJournal(s); try { await commitBatch([{ coll: 'journals', data: j }, { coll: 'fuelShifts', data: { ...s, journalId: j.id } }], 'Shift SPBU'); toast('Shift dibukukan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-fs]', (x, e, { W }) => W(() => openFuelShift(x.dataset.fs || null))],
  ['[data-pj-ok]', (x, e, { W }) => W(() => printApprove(x.dataset.pjOk).catch(err => toast(errMsg(err), 'err')))],
  ['[data-pj-bill]', (x, e, { W }) => W(() => openPrintBill(x.dataset.pjBill))],
  ['[data-pj]', (x, e, { W }) => { e.preventDefault(); return W(() => openPrintJob(x.dataset.pj || null)); }],
);
