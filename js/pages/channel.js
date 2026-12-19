'use strict';
/* =========================================================
   Batch BB — Kanal penjualan & reseller/dropship (tingkat reseller, margin per kanal, label dropship),
   tender tertutup pemasok (amplop tertutup, pembobotan, jadi PO), HET (harga eceran tertinggi)
   ========================================================= */
SALES_TABS.push(['#/channels', 'Kanal &amp; reseller'], ['#/het', 'HET']);
EXP_TABS.push(['#/tenders', 'Tender']);

/* ---------------------------------------------------------
   1. Kanal penjualan & reseller
   company.reseller = { tiers:[{ id, name, priceListId, minSales }] }  — omzet 3 bulan terakhir menentukan tingkat
   customer.channel (direct|reseller|dropship|distributor|corporate|online), customer.tierId
   dokumen penjualan: channel (opsional, menimpa kanal pelanggan), dropship:{ name, phone, addr }
   --------------------------------------------------------- */
const CHANNELS = { direct: 'Langsung / toko', reseller: 'Reseller', dropship: 'Dropshipper', distributor: 'Distributor / agen', corporate: 'Korporat / proyek', online: 'Toko online sendiri' };
const rsCfg = () => ({ tiers: [], months: 3, ...(DB.company.reseller || {}) });
const chLabel = k => k?.startsWith('mp:') ? 'Marketplace ' + k.slice(3) : CHANNELS[k] || k || CHANNELS.direct;
function docChannel(d) { if (d.channel) return d.channel; if (d.mpChannel) return 'mp:' + d.mpChannel; return getCustomer(d.customerId)?.channel || 'direct'; }
/* Margin per kanal dari buku besar: pendapatan, HPP, biaya yang melekat di dokumen (mis. potongan marketplace) */
function channelMargin(from, to) {
  const M = new Map(), types = { invoice: 'invoices', salesReceipt: 'salesReceipts', creditMemo: 'creditMemos' }, docs = new Map();
  for (const x of ledger()) { if (!types[x.type] || x.date < from || x.date > to) continue;
    const key = x.type + x.id; let d = docs.get(key); if (d === undefined) { d = byId(types[x.type], x.id) || null; docs.set(key, d); } if (!d) continue;
    const a = getAcct(x.acct); if (!a) continue; const cls = ATYPE[a.type]?.cls, ch = docChannel(d), r = M.get(ch) || { ch, rev: 0, cogs: 0, fees: 0, docs: new Set(), custs: new Set() };
    if (cls === 'income') r.rev += x.cr - x.dr; else if (a.type === 'cogs') r.cogs += x.dr - x.cr; else if (cls === 'expense') r.fees += x.dr - x.cr; else continue;
    if (x.type !== 'creditMemo') r.docs.add(key); if (d.customerId) r.custs.add(d.customerId); M.set(ch, r); }
  return [...M.values()].map(r => { const gp = round2(r.rev - r.cogs - r.fees); return { ch: r.ch, label: chLabel(r.ch), rev: round2(r.rev), cogs: round2(r.cogs), fees: round2(r.fees), gp, pct: r.rev ? Math.round(gp / r.rev * 1000) / 10 : 0, n: r.docs.size, custs: r.custs.size, aov: r.docs.size ? round2(r.rev / r.docs.size) : 0 }; }).sort((a, b) => b.rev - a.rev);
}
/* Omzet pelanggan (DPP) dalam n bulan terakhir sampai `asOf` */
function custSales(id, asOf = todayISO(), months = rsCfg().months) {
  const from = addDays(addMonthsKeep(asOf, -months), 1);
  return round2(sum([...DB.invoices, ...DB.salesReceipts].filter(d => d.customerId === id && d.date >= from && d.date <= asOf && d.status !== 'void'), d => salesTotals(d).dpp * fx(d)) - sum(DB.creditMemos.filter(d => d.customerId === id && d.date >= from && d.date <= asOf), d => salesTotals(d).dpp * fx(d)));
}
/* Tingkat yang layak: ambang omzet tertinggi yang terlampaui */
function tierFor(sales, tiers = rsCfg().tiers) { return [...tiers].sort((a, b) => num(b.minSales) - num(a.minSales)).find(t => sales >= num(t.minSales)) || null; }
function resellerReview(asOf = todayISO()) {
  const cfg = rsCfg(), rank = id => cfg.tiers.findIndex(t => t.id === id);
  return DB.customers.filter(c => ['reseller', 'dropship', 'distributor'].includes(c.channel) && c.active !== false).map(c => { const s = custSales(c.id, asOf, cfg.months), t = tierFor(s, cfg.tiers), cur = cfg.tiers.find(x => x.id === c.tierId) || null;
    const ri = t ? [...cfg.tiers].sort((a, b) => num(a.minSales) - num(b.minSales)).indexOf(t) : -1, rc = cur ? [...cfg.tiers].sort((a, b) => num(a.minSales) - num(b.minSales)).indexOf(cur) : -1;
    return { c, sales: s, cur, next: t, move: (t?.id || '') === (cur?.id || '') ? '' : ri > rc ? 'up' : 'down', rank: rank(c.tierId) }; });
}
function tierOps(c, tier) { return [{ coll: 'customers', data: { ...c, tierId: tier?.id || '', priceListId: tier ? tier.priceListId || c.priceListId || '' : '' } }]; }
formExt({
  types: ['invoice', 'salesReceipt', 'salesOrder'],
  fields: (type, doc) => { const c = getCustomer(doc.customerId), ds = doc.dropship || {}, on = !!(doc.dropship?.name || c?.channel === 'dropship' && !doc.id);
    return `<div class="span3"><details ${doc.channel || doc.dropship?.name ? 'open' : ''}><summary class="small"><b>Kanal &amp; dropship</b></summary><div class="grid g3">${field('Kanal penjualan', `<select class="input" name="channel"><option value="">Sesuai pelanggan</option>${Object.entries(CHANNELS).map(([k, l]) => `<option value="${k}" ${doc.channel === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
      ${field('Dropship — nama penerima', `<input class="input" name="dsName" value="${esc(ds.name || '')}" placeholder="${on ? 'isi untuk dikirim langsung ke konsumen' : 'kosong = bukan dropship'}">`)}${field('Telepon penerima', `<input class="input" name="dsPhone" value="${esc(ds.phone || '')}">`)}${field('Alamat penerima', `<input class="input" name="dsAddr" value="${esc(ds.addr || '')}">`, 'span2')}${field('Pengirim tertulis', `<input class="input" name="dsFrom" value="${esc(ds.from || '')}" placeholder="kosong = nama pelanggan (reseller)">`)}</div></details></div>`; },
  read: (type, f, out) => { if (!f.channel) return true; if (f.channel.value) out.channel = f.channel.value; else delete out.channel;
    if (f.dsName.value.trim()) { if (!f.dsAddr.value.trim()) { toast('Isi alamat penerima dropship', 'err'); return false; } out.dropship = { name: f.dsName.value.trim(), phone: f.dsPhone.value.trim(), addr: f.dsAddr.value.trim(), from: f.dsFrom.value.trim() }; } else delete out.dropship; return true; },
});
function dsLabel(d) {
  const c = getCustomer(d.customerId), ds = d.dropship, co = DB.company;
  printSheet('Label ' + d.number, `<div style="border:2px dashed #333;padding:16px;max-width:420px;font-size:14px"><div style="font-size:11px;color:#555">PENGIRIM</div><b>${esc(ds.from || c?.name || co.name)}</b><div>${esc(ds.from ? '' : c?.phone || '')}</div><hr><div style="font-size:11px;color:#555">PENERIMA</div><b style="font-size:18px">${esc(ds.name)}</b><div>${esc(ds.phone || '')}</div><div>${esc(ds.addr)}</div><hr>
    <table style="font-size:12px;width:100%">${(d.lines || []).filter(l => l.itemId || l.desc).map(l => `<tr><td>${esc(l.desc || getItem(l.itemId)?.name || '')}</td><td style="text-align:right">${_nf.format(num(l.qty))}</td></tr>`).join('')}</table><div style="font-size:11px;color:#555;margin-top:8px">Ref. ${esc(d.number)} · tanpa nota harga</div></div>`);
}
function pageChannels(params) {
  const Y = todayISO().slice(0, 4), from = params.from || Y + '-01-01', to = params.to || todayISO(), v = params.v || 'margin', w = can('write'), cfg = rsCfg();
  const head = pageHead('Kanal Penjualan &amp; Reseller', can('admin') ? `<button class="btn" data-rs-cfg>${icon('gear', 16)} Tingkat reseller</button>` : '', 'Bandingkan margin kotor tiap kanal (langsung, reseller, dropship, marketplace), kelola tingkat reseller berdasarkan omzet, dan cetak label dropship atas nama reseller.') + tabs(SALES_TABS, '#/channels') +
    `<nav class="seg">${[['margin', 'Margin per kanal'], ['reseller', 'Reseller & tingkat'], ['dropship', 'Pesanan dropship']].map(([k, l]) => `<a href="#/channels?v=${k}&from=${from}&to=${to}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  if (v === 'reseller') { const R = resellerReview(), mv = R.filter(r => r.move);
    return head + `${mv.length && w ? `<div class="alert warn">${mv.length} reseller layak berpindah tingkat berdasarkan omzet ${cfg.months} bulan terakhir. <button class="btn sm primary" data-rs-apply>Terapkan semua</button></div>` : ''}` +
      dataTable([{ h: 'Pelanggan', f: r => `<b>${esc(r.c.name)}</b><div class="muted small">${esc(chLabel(r.c.channel))}</div>` }, { h: `Omzet ${cfg.months} bln`, cls: 'num', f: r => money(r.sales) }, { h: 'Tingkat sekarang', f: r => esc(r.cur?.name || '—') }, { h: 'Layak', f: r => r.move ? `<span class="pill ${r.move === 'up' ? 'st-paid' : 'st-overdue'}">${r.move === 'up' ? '▲' : '▼'} ${esc(r.next?.name || 'tanpa tingkat')}</span>` : '<span class="muted small">tetap</span>' },
        { h: 'Daftar harga', f: r => esc(byId('priceLists', r.c.priceListId)?.name || '—') }, { h: '', f: r => w ? `<select class="input sm" data-rs-set="${r.c.id}"><option value="">— ubah tingkat —</option><option value="-">Tanpa tingkat</option>${cfg.tiers.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select>` : '' }], R, { empty: 'Belum ada pelanggan berkanal reseller/dropship/distributor. Atur kanal pelanggan di bawah.' }) +
      `<h3>Kanal pelanggan</h3>` + dataTable([{ h: 'Pelanggan', f: c => esc(c.name) }, { h: 'Kanal', f: c => w ? `<select class="input sm" data-ch-set="${c.id}">${Object.entries(CHANNELS).map(([k, l]) => `<option value="${k}" ${(c.channel || 'direct') === k ? 'selected' : ''}>${l}</option>`).join('')}</select>` : esc(chLabel(c.channel)) }], DB.customers.filter(c => c.active !== false).slice(0, 200)) +
      `<p class="muted small">Tingkat reseller (mis. Silver/Gold/Platinum) dihubungkan ke <a href="#/price-lists">daftar harga</a>; mengubah tingkat sekaligus memasang daftar harganya pada pelanggan. Tingkat dinilai dari omzet (DPP setelah retur) ${cfg.months} bulan terakhir.</p>`; }
  if (v === 'dropship') { const D = [...DB.invoices.map(d => ['invoice', d]), ...DB.salesReceipts.map(d => ['salesReceipt', d]), ...DB.salesOrders.map(d => ['salesOrder', d])].filter(([, d]) => d.dropship?.name && d.date >= from && d.date <= to).sort((a, b) => b[1].date.localeCompare(a[1].date));
    return head + periodForm(from, to, v) + dataTable([{ h: 'Dokumen', f: ([t, d]) => `<a href="#" data-open="${t}" data-id="${d.id}"><b>${esc(d.number)}</b></a><div class="muted small">${fmtDate(d.date)}</div>` }, { h: 'Reseller', f: ([, d]) => esc(getCustomer(d.customerId)?.name || '') }, { h: 'Penerima', f: ([, d]) => `${esc(d.dropship.name)}<div class="muted small">${esc(d.dropship.addr)}</div>` }, { h: 'Jumlah', cls: 'num', f: ([, d]) => money(salesTotals(d).total) }, { h: '', f: ([t, d]) => `<button class="btn sm" data-ds-label="${t}:${d.id}">${icon('print', 14)} Label</button>` }], D, { empty: 'Belum ada pesanan dropship. Isi bagian "Kanal & dropship" di faktur atau pesanan.' }); }
  const M = channelMargin(from, to), tot = { rev: sum(M, r => r.rev), gp: sum(M, r => r.gp) };
  return head + periodForm(from, to, v) + `<div class="kpis row"><div class="kpi"><span>Pendapatan</span><b>${money(tot.rev)}</b></div><div class="kpi"><span>Laba kotor</span><b>${money(tot.gp)}</b></div><div class="kpi"><span>Margin rata-rata</span><b>${tot.rev ? Math.round(tot.gp / tot.rev * 1000) / 10 : 0}%</b></div><div class="kpi"><span>Kanal aktif</span><b>${M.length}</b></div></div>` +
    dataTable([{ h: 'Kanal', f: r => `<b>${esc(r.label)}</b>` }, { h: 'Transaksi', cls: 'num', f: r => r.n }, { h: 'Pelanggan', cls: 'num', f: r => r.custs }, { h: 'Pendapatan', cls: 'num', f: r => money(r.rev) }, { h: 'Porsi', cls: 'num', f: r => tot.rev ? Math.round(r.rev / tot.rev * 100) + '%' : '—' }, { h: 'HPP', cls: 'num', f: r => money(r.cogs) }, { h: 'Biaya kanal', cls: 'num', f: r => r.fees ? money(r.fees) : '—' }, { h: 'Laba kotor', cls: 'num', f: r => money(r.gp) }, { h: 'Margin', cls: 'num', f: r => `<span class="${r.pct < 15 ? 'neg' : ''}">${r.pct}%</span>` }, { h: 'Rata-rata transaksi', cls: 'num', f: r => money(r.aov) }], M, { empty: 'Belum ada penjualan pada periode ini.' }) +
    `<p class="muted small">Kanal diambil dari dokumen (bila diisi), lalu dari marketplace asal impor, lalu dari kanal pelanggan. Biaya kanal = beban yang dicatat pada dokumen penjualan itu sendiri (mis. potongan admin marketplace pada nota impor). Retur penjualan mengurangi kanalnya.</p>`;
}
const periodForm = (from, to, v) => `<form class="filters" data-ch-f><label>Dari <input class="input" type="date" name="from" value="${from}"></label><label>Sampai <input class="input" type="date" name="to" value="${to}"></label><input type="hidden" name="v" value="${v}"><button class="btn">Terapkan</button></form>`;
function openRsCfg() {
  const c = rsCfg(), T = c.tiers.length ? c.tiers : [{ id: uid(), name: 'Silver', minSales: 0 }, { id: uid(), name: 'Gold', minSales: 25000000 }, { id: uid(), name: 'Platinum', minSales: 100000000 }];
  const row = t => `<tr data-bbt="${t.id}"><td><input class="input" name="n" value="${esc(t.name)}"></td><td><input class="input num" type="number" name="m" value="${num(t.minSales)}"></td><td><select class="input" name="p">${options(DB.priceLists, t.priceListId, { blank: '— buat baru —' })}</select></td><td><input class="input num" type="number" step="any" name="d" value="${t.priceListId ? '' : ''}" placeholder="diskon % (bila baru)"></td></tr>`;
  const m = openModal({ title: 'Tingkat reseller', size: 'lg', body: `<form data-rsc onsubmit="return false">${field('Periode penilaian omzet (bulan)', `<input class="input num" type="number" name="months" value="${c.months}" style="width:100px">`)}<table class="table compact"><thead><tr><th>Tingkat</th><th class="num">Omzet minimal</th><th>Daftar harga</th><th>Diskon</th></tr></thead><tbody data-bbts>${T.map(row).join('')}</tbody></table><button type="button" class="btn sm" data-bbt-add>${icon('plus', 14)} Tingkat</button></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-rsc]', m.el);
  $('[data-bbt-add]', m.el).onclick = () => $('[data-bbts]', m.el).insertAdjacentHTML('beforeend', row({ id: uid(), name: '', minSales: 0 }));
  $('[data-ok]', m.el).onclick = async () => { const ops = [], tiers = [];
    for (const tr of $$('[data-bbt]', f)) { const n = $('[name=n]', tr).value.trim(); if (!n) continue; let pl = $('[name=p]', tr).value;
      if (!pl) { pl = uid(); ops.push({ coll: 'priceLists', data: { id: pl, name: 'Reseller ' + n, pct: num($('[name=d]', tr).value), entries: [] } }); }
      tiers.push({ id: tr.dataset.bbt, name: n, minSales: num($('[name=m]', tr).value), priceListId: pl }); }
    try { if (ops.length) await commitBatch(ops, 'Daftar harga reseller'); await saveCompany({ ...DB.company, reseller: { months: Math.max(1, num(f.months.value) || 3), tiers } }); m.close(); toast('Disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}

/* ---------------------------------------------------------
   2. Tender tertutup pemasok
   tenders: { number, title, date, closeAt, status draft|open|opened|awarded|cancelled, lines:[{itemId, desc, qty}],
              criteria:[{ name, weight, kind price|manual }], invited:[vendorId], bids:[{ id, vendorId, at, rates:[], days, note, scores:{} }],
              openedAt, openedBy, witnesses, awardVendorId, poId, log:[] }
   --------------------------------------------------------- */
const TD_ST = { draft: ['Draf', ''], open: ['Menerima penawaran', 'st-sent'], opened: ['Dibuka / evaluasi', 'st-partial'], awarded: ['Pemenang ditetapkan', 'st-paid'], cancelled: ['Dibatalkan', 'st-void'] };
const bidTotal = (t, b) => round2(sum(t.lines.map((l, i) => num(l.qty) * num(b.rates?.[i])), x => x));
/* Skor: kriteria harga = (penawaran terendah ÷ penawaran) × 100; kriteria manual diisi panitia 0–100; total = Σ bobot × skor ÷ Σ bobot */
function tenderScore(t) {
  const B = (t.bids || []).filter(b => !b.disq), low = Math.min(...B.map(b => bidTotal(t, b)).filter(v => v > 0)), W = sum(t.criteria, c => num(c.weight)) || 1;
  return B.map(b => { const tot = bidTotal(t, b), s = t.criteria.map((c, i) => c.kind === 'price' ? (tot > 0 ? low / tot * 100 : 0) : Math.min(100, Math.max(0, num(b.scores?.[i]))));
    return { b, tot, s: s.map(x => Math.round(x * 100) / 100), score: Math.round(sum(t.criteria.map((c, i) => num(c.weight) * s[i]), x => x) / W * 100) / 100 }; }).sort((a, b) => b.score - a.score || a.tot - b.tot).map((r, i) => ({ ...r, rank: i + 1 }));
}
const tdSealed = t => ['draft', 'open'].includes(t.status);
const tdLog = (t, text) => [...(t.log || []), { at: new Date().toISOString(), by: API.user?.name || '', text }];
function tenderAwardOps(t, vendorId, alloc = numberAllocator()) {
  const b = t.bids.find(x => x.vendorId === vendorId), po = draftPO(vendorId, t.lines.map((l, i) => ({ itemId: l.itemId, desc: l.desc, qty: l.qty, rate: num(b.rates[i]) })), { memo: `Hasil tender ${t.number} — ${t.title}`, dueDate: addDays(todayISO(), num(b.days) || 7) }, alloc);
  po.tenderId = t.id;
  return [{ coll: 'purchaseOrders', data: po }, { coll: 'tenders', data: { ...t, status: 'awarded', awardVendorId: vendorId, poId: po.id, awardedAt: todayISO(), log: tdLog(t, `Pemenang ${getVendor(vendorId)?.name || ''} · PO ${po.number}`) } }];
}
function pageTenders(params) {
  if (params.id) return pageTender(byId('tenders', params.id));
  const w = can('write'), L = [...DB.tenders].sort((a, b) => b.date.localeCompare(a.date));
  return pageHead('Tender Pemasok', w ? `<button class="btn primary" data-td-new>${icon('plus', 16)} Tender baru</button>` : '', 'Pengadaan dengan penawaran tertutup: penawaran pemasok tidak terlihat sampai batas waktu lewat dan amplop dibuka bersama, lalu dinilai dengan bobot (harga, mutu, waktu kirim) dan pemenangnya langsung menjadi PO.') + tabs(EXP_TABS, '#/tenders') +
    dataTable([{ h: 'No.', f: t => `<a href="#/tenders?id=${t.id}"><b>${esc(t.number)}</b></a>` }, { h: 'Judul', f: t => esc(t.title) }, { h: 'Batas penawaran', f: t => `${fmtDate(t.closeAt.slice(0, 10))} ${esc(t.closeAt.slice(11, 16))}` }, { h: 'Penawaran', cls: 'num', f: t => `${(t.bids || []).length} / ${(t.invited || []).length}` }, { h: 'Status', f: t => `<span class="pill ${TD_ST[t.status][1]}">${TD_ST[t.status][0]}</span>` }, { h: 'Pemenang', f: t => t.awardVendorId ? esc(getVendor(t.awardVendorId)?.name || '') + (t.poId ? ` · <a href="#" data-open="purchaseOrder" data-id="${t.poId}">${esc(byId('purchaseOrders', t.poId)?.number || 'PO')}</a>` : '') : '—' }], L, { empty: 'Belum ada tender.' });
}
function pageTender(t) {
  if (!t) return pageHead('Tender tidak ditemukan') + '<p><a href="#/tenders">Kembali</a></p>';
  const w = can('write'), adm = can('admin'), sealed = tdSealed(t), past = new Date() >= new Date(t.closeAt), S = sealed ? [] : tenderScore(t);
  const act = [];
  if (w && t.status === 'draft') act.push(`<button class="btn" data-td-edit="${t.id}">Ubah</button><button class="btn primary" data-td-st="${t.id}|open">Umumkan / buka pendaftaran</button>`);
  if (w && t.status === 'open' && !past) act.push(`<button class="btn primary" data-td-bid="${t.id}">Catat penawaran masuk</button>`);
  if (adm && t.status === 'open') act.push(`<button class="btn ${past ? 'primary' : ''}" data-td-open="${t.id}">Buka amplop</button>`);
  if (w && t.status === 'opened' && S.length) act.push(`<button class="btn primary" data-td-award="${t.id}|${S[0].b.vendorId}">Tetapkan ${esc(getVendor(S[0].b.vendorId)?.name || '')} &amp; buat PO</button>`);
  if (!sealed) act.push(`<button class="btn" data-td-print="${t.id}">${icon('print', 16)} Berita acara</button>`);
  if (w && !['awarded', 'cancelled'].includes(t.status)) act.push(`<button class="btn danger" data-td-st="${t.id}|cancelled">Batalkan</button>`);
  return pageHead(`${esc(t.number)} · ${esc(t.title)}`, act.join(''), `<a href="#/tenders">← Semua tender</a> · <span class="pill ${TD_ST[t.status][1]}">${TD_ST[t.status][0]}</span> · batas penawaran ${fmtDate(t.closeAt.slice(0, 10))} ${esc(t.closeAt.slice(11, 16))}${t.openedAt ? ` · amplop dibuka ${fmtDate(t.openedAt.slice(0, 10))} oleh ${esc(t.openedBy || '')}` : ''}`) +
    `<div class="grid g2"><div class="card"><h3>Kebutuhan</h3>${dataTable([{ h: 'Barang / jasa', f: l => esc(l.desc || getItem(l.itemId)?.name || '') }, { h: 'Jumlah', cls: 'num', f: l => _nf.format(num(l.qty)) }], t.lines)}</div><div class="card"><h3>Kriteria penilaian</h3>${dataTable([{ h: 'Kriteria', f: c => esc(c.name) + (c.kind === 'price' ? ' <span class="muted small">(otomatis)</span>' : '') }, { h: 'Bobot', cls: 'num', f: c => num(c.weight) + '%' }], t.criteria)}<p class="small muted">Diundang: ${t.invited.map(v => esc(getVendor(v)?.name || '?')).join(', ') || '—'}</p></div></div>` +
    (sealed ? `<div class="card"><h3>Penawaran masuk (tertutup)</h3>${dataTable([{ h: 'Pemasok', f: b => esc(getVendor(b.vendorId)?.name || '') }, { h: 'Diterima', f: b => `${fmtDate(b.at.slice(0, 10))} ${esc(b.at.slice(11, 16))}` }, { h: 'Nilai', f: () => '<span class="muted">🔒 tersegel sampai amplop dibuka</span>' }], t.bids || [], { empty: 'Belum ada penawaran.' })}<p class="muted small">Nilai penawaran disembunyikan dari semua pengguna sampai admin membuka amplop setelah batas waktu. Setiap pencatatan & pembukaan tercatat di log.</p></div>` :
      `<div class="card"><h3>Evaluasi</h3><table class="table"><thead><tr><th>#</th><th>Pemasok</th><th class="num">Total penawaran</th><th class="num">Waktu kirim</th>${t.criteria.map(c => `<th class="num">${esc(c.name)} (${num(c.weight)}%)</th>`).join('')}<th class="num">Skor</th></tr></thead><tbody>${[...S].sort((a, b) => t.bids.indexOf(a.b) - t.bids.indexOf(b.b)).map(r => `<tr class="${r.rank === 1 ? 'k-sub' : ''}"><td>${r.rank}</td><td>${esc(getVendor(r.b.vendorId)?.name || '')}${r.b.note ? `<div class="muted small">${esc(r.b.note)}</div>` : ''}</td><td class="num">${money(r.tot)}</td><td class="num">${num(r.b.days) || '—'} hari</td>${t.criteria.map((c, i) => `<td class="num">${c.kind === 'price' || t.status !== 'opened' || !w ? r.s[i] : `<input class="input num sm" style="width:70px" type="number" min="0" max="100" value="${num(r.b.scores?.[i])}" data-td-sc="${t.id}|${r.b.id}|${i}">`}</td>`).join('')}<td class="num"><b>${r.score}</b></td></tr>`).join('')}${(t.bids || []).filter(b => b.disq).map(b => `<tr class="muted"><td>—</td><td>${esc(getVendor(b.vendorId)?.name || '')} <span class="pill st-void">gugur</span></td><td class="num">${money(bidTotal(t, b))}</td><td colspan="${t.criteria.length + 2}">${esc(b.disq)}</td></tr>`).join('')}</tbody></table>
       ${t.status === 'opened' && w ? `<p class="small">${(t.bids || []).filter(b => !b.disq).map(b => `<button class="btn sm" data-td-disq="${t.id}|${b.id}">Gugurkan ${esc(getVendor(b.vendorId)?.name || '')}</button>`).join(' ')}</p>` : ''}</div>`) +
    `<details><summary class="small">Log tender (${(t.log || []).length})</summary><table class="table compact">${(t.log || []).map(l => `<tr><td>${esc(l.at.slice(0, 16).replace('T', ' '))}</td><td>${esc(l.by)}</td><td>${esc(l.text)}</td></tr>`).join('')}</table></details>`;
}
function openTender(id) {
  const src = id ? byId('tenders', id) : null, t = src ? structuredClone(src) : { number: 'TDR-' + String(DB.tenders.length + 1).padStart(4, '0'), title: '', date: todayISO(), closeAt: addDays(todayISO(), 7) + 'T14:00', lines: [{ qty: 1 }], criteria: [{ name: 'Harga', weight: 60, kind: 'price' }, { name: 'Mutu / spesifikasi', weight: 25, kind: 'manual' }, { name: 'Waktu kirim & layanan', weight: 15, kind: 'manual' }], invited: [] };
  const ln = l => `<tr data-bbl><td><select class="input" name="item">${options(DB.items.filter(i => i.active !== false), l.itemId, { blank: '— uraian bebas —' })}</select></td><td><input class="input" name="desc" value="${esc(l.desc || '')}"></td><td><input class="input num" type="number" step="any" name="qty" value="${num(l.qty) || 1}"></td></tr>`;
  const cr = c => `<tr data-bbc><td><input class="input" name="cn" value="${esc(c.name)}"></td><td><input class="input num" type="number" name="cw" value="${num(c.weight)}"></td><td><select class="input" name="ck"><option value="manual">Dinilai panitia</option><option value="price" ${c.kind === 'price' ? 'selected' : ''}>Harga (otomatis)</option></select></td></tr>`;
  const m = openModal({ title: src ? 'Ubah tender' : 'Tender baru', size: 'lg', body: `<form data-tdf onsubmit="return false"><div class="grid g3">${field('No.', `<input class="input" name="number" value="${esc(t.number)}">`)}${field('Judul pengadaan', `<input class="input" name="title" value="${esc(t.title)}">`, 'span2')}${field('Tanggal', `<input class="input" type="date" name="date" value="${t.date}">`)}${field('Batas penawaran', `<input class="input" type="datetime-local" name="closeAt" value="${t.closeAt}">`)}</div>
    <h4>Kebutuhan</h4><table class="table compact"><thead><tr><th>Barang</th><th>Uraian / spesifikasi</th><th class="num">Jumlah</th></tr></thead><tbody data-bbls>${t.lines.map(ln).join('')}</tbody></table><button type="button" class="btn sm" data-bbl-add>${icon('plus', 14)} Baris</button>
    <h4>Kriteria (total bobot 100%)</h4><table class="table compact"><tbody data-bbcs>${t.criteria.map(cr).join('')}</tbody></table><button type="button" class="btn sm" data-bbc-add>${icon('plus', 14)} Kriteria</button>
    <h4>Pemasok diundang</h4><div class="grid g3">${DB.vendors.filter(v => v.active !== false).map(v => `<label class="check"><input type="checkbox" name="v_${v.id}" ${t.invited.includes(v.id) ? 'checked' : ''}> ${esc(v.name)}</label>`).join('')}</div></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-tdf]', m.el);
  $('[data-bbl-add]', m.el).onclick = () => $('[data-bbls]', f).insertAdjacentHTML('beforeend', ln({ qty: 1 }));
  $('[data-bbc-add]', m.el).onclick = () => $('[data-bbcs]', f).insertAdjacentHTML('beforeend', cr({ name: '', weight: 0, kind: 'manual' }));
  $('[data-ok]', m.el).onclick = async () => {
    const lines = $$('[data-bbl]', f).map(r => ({ itemId: $('[name=item]', r).value, desc: $('[name=desc]', r).value.trim() || getItem($('[name=item]', r).value)?.name || '', qty: num($('[name=qty]', r).value) })).filter(l => (l.itemId || l.desc) && l.qty > 0);
    const criteria = $$('[data-bbc]', f).map(r => ({ name: $('[name=cn]', r).value.trim(), weight: num($('[name=cw]', r).value), kind: $('[name=ck]', r).value })).filter(c => c.name && c.weight > 0);
    const invited = DB.vendors.filter(v => f['v_' + v.id]?.checked).map(v => v.id);
    if (!f.title.value.trim() || !lines.length) return toast('Isi judul dan minimal satu kebutuhan', 'err');
    if (Math.abs(sum(criteria, c => c.weight) - 100) > 0.01) return toast('Total bobot kriteria harus 100%', 'err');
    if (criteria.filter(c => c.kind === 'price').length !== 1) return toast('Harus ada tepat satu kriteria harga', 'err');
    if (invited.length < 2 && !confirm('Kurang dari dua pemasok diundang. Lanjutkan?')) return;
    const x = { ...(src || { id: uid(), status: 'draft', bids: [], log: [] }), number: f.number.value.trim(), title: f.title.value.trim(), date: f.date.value, closeAt: f.closeAt.value, lines, criteria, invited };
    x.log = tdLog(x, src ? 'Tender diubah' : 'Tender dibuat');
    try { await commitBatch([{ coll: 'tenders', data: x }], 'Tender'); m.close(); location.hash = '#/tenders?id=' + x.id; } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openBid(t) {
  const left = t.invited.filter(v => !(t.bids || []).some(b => b.vendorId === v));
  if (!left.length) return toast('Semua pemasok yang diundang sudah memasukkan penawaran', 'err');
  const m = openModal({ title: 'Catat penawaran — ' + t.number, size: 'lg', body: `<form data-bidf onsubmit="return false">${field('Pemasok', `<select class="input" name="vendor">${left.map(v => `<option value="${v}">${esc(getVendor(v)?.name || '')}</option>`).join('')}</select>`)}
    <table class="table compact"><thead><tr><th>Kebutuhan</th><th class="num">Jumlah</th><th class="num">Harga satuan</th></tr></thead><tbody>${t.lines.map((l, i) => `<tr><td>${esc(l.desc)}</td><td class="num">${_nf.format(l.qty)}</td><td><input class="input num" type="number" step="any" name="r${i}"></td></tr>`).join('')}</tbody></table>
    <div class="grid g2">${field('Waktu kirim (hari)', '<input class="input num" type="number" name="days">')}${field('Catatan / masa berlaku penawaran', '<input class="input" name="note">')}</div><p class="muted small">Setelah disimpan, nilai penawaran tersegel dan tidak dapat diubah atau dilihat sampai amplop dibuka.</p></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan &amp; segel</button>' });
  const f = $('[data-bidf]', m.el);
  $('[data-ok]', m.el).onclick = async () => { const cur = byId('tenders', t.id); if (cur.status !== 'open' || new Date() >= new Date(cur.closeAt)) return toast('Batas penawaran sudah lewat', 'err');
    const rates = t.lines.map((_, i) => num(f['r' + i].value)); if (rates.some(r => !(r > 0))) return toast('Isi semua harga satuan', 'err');
    const b = { id: uid(), vendorId: f.vendor.value, at: new Date().toISOString(), rates, days: num(f.days.value), note: f.note.value.trim(), by: API.user?.name || '', scores: {} };
    try { await commitBatch([{ coll: 'tenders', data: { ...cur, bids: [...(cur.bids || []), b], log: tdLog(cur, `Penawaran ${getVendor(b.vendorId)?.name || ''} diterima & disegel`) } }], 'Penawaran tender'); m.close(); toast('Penawaran disegel'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}
function tdPrint(t) {
  const S = tenderScore(t), co = DB.company;
  printSheet('Berita Acara ' + t.number, `<h2 style="text-align:center;margin:0">BERITA ACARA ${t.status === 'awarded' ? 'PENETAPAN PEMENANG' : 'PEMBUKAAN & EVALUASI PENAWARAN'}</h2><p style="text-align:center">${esc(co.legalName || co.name)} · ${esc(t.number)} — ${esc(t.title)}</p>
    <p>Batas pemasukan penawaran ${esc(t.closeAt.replace('T', ' '))}. Amplop dibuka ${esc((t.openedAt || '').slice(0, 16).replace('T', ' '))} oleh ${esc(t.openedBy || '')}${t.witnesses ? `, disaksikan ${esc(t.witnesses)}` : ''}. Pemasok diundang ${t.invited.length}, penawaran masuk ${(t.bids || []).length}.</p>
    <table><thead><tr><th>Peringkat</th><th>Pemasok</th><th class="r">Total penawaran</th>${t.criteria.map(c => `<th class="r">${esc(c.name)} (${c.weight}%)</th>`).join('')}<th class="r">Skor akhir</th></tr></thead><tbody>${S.map(r => `<tr><td>${r.rank}</td><td>${esc(getVendor(r.b.vendorId)?.name || '')}</td><td class="r">${_nf.format(r.tot)}</td>${r.s.map(x => `<td class="r">${x}</td>`).join('')}<td class="r"><b>${r.score}</b></td></tr>`).join('')}${(t.bids || []).filter(b => b.disq).map(b => `<tr><td>—</td><td>${esc(getVendor(b.vendorId)?.name || '')} (gugur: ${esc(b.disq)})</td><td class="r">${_nf.format(bidTotal(t, b))}</td><td colspan="${t.criteria.length + 1}"></td></tr>`).join('')}</tbody></table>
    ${t.awardVendorId ? `<p>Ditetapkan sebagai pemenang: <b>${esc(getVendor(t.awardVendorId)?.name || '')}</b>${t.poId ? `, ditindaklanjuti dengan PO ${esc(byId('purchaseOrders', t.poId)?.number || '')}` : ''}.</p>` : ''}
    <table style="border:0;margin-top:40px"><tr>${['Ketua panitia', 'Anggota', 'Anggota'].map(x => `<td style="border:0;text-align:center">${x}<br><br><br><br>( …………………… )</td>`).join('')}</tr></table>`);
}

/* ---------------------------------------------------------
   3. HET — harga eceran tertinggi
   item.het (harga per satuan dasar, termasuk PPN), item.hetRef (dasar: Permendag/produsen/BPOM…)
   company.het = { block: bool }
   --------------------------------------------------------- */
ITEM_EXT.push({
  fields: it => `<div class="span2 grid g2">${field('HET — harga eceran tertinggi (per satuan dasar, termasuk pajak)', `<input class="input num" type="number" step="any" name="het" value="${it.het || ''}" placeholder="kosong = tidak diatur">`)}${field('Dasar HET', `<input class="input" name="hetRef" value="${esc(it.hetRef || '')}" placeholder="mis. Permendag 7/2024, ketetapan produsen">`)}</div>`,
  read: (f, out) => { if (!f.het) return true; out.het = num(f.het.value) || 0; out.hetRef = f.hetRef.value.trim(); if (out.het && num(out.price) * (out.taxable === false ? 1 : 1 + num(DB.company.taxRate) / 100) > out.het + 0.005) toast('Peringatan: harga jual standar melebihi HET', 'err'); return true; },
});
/* Harga per satuan dasar termasuk pajak dari satu baris dokumen penjualan */
function hetUnitPrice(d, l) { const disc = 1 - num(d.discountPct) / 100, tax = l.taxable && d.taxKind !== 'pbjt' ? 1 + num(d.taxRate) / 100 : 1; return round2(num(l.rate) * fx(d) * disc * tax / (num(l.uomF) || 1)); }
function hetBreaches(docs) {
  const out = [];
  for (const [type, d] of docs) for (const l of d.lines || []) { const it = l.itemId && getItem(l.itemId); if (!it || !num(it.het)) continue; const p = hetUnitPrice(d, l);
    if (p > num(it.het) + 0.005) out.push({ type, d, l, it, price: p, het: num(it.het), over: round2(p - num(it.het)), pct: Math.round((p / num(it.het) - 1) * 1000) / 10, qty: num(l.qty) * (num(l.uomF) || 1) }); }
  return out;
}
formExt({
  types: ['invoice', 'salesReceipt', 'salesOrder', 'estimate'],
  read: (type, f, out) => { const B = hetBreaches([[type, out]]); if (!B.length) return true;
    const msg = B.map(b => `${b.it.name}: ${money(b.price)} > HET ${money(b.het)}`).join('; ');
    if (DB.company.het?.block && type !== 'estimate') { toast('Melebihi HET — ' + msg, 'err'); return false; } toast('Peringatan HET — ' + msg, 'err'); return true; },
});
function pageHet(params) {
  const Y = todayISO().slice(0, 4), from = params.from || Y + '-01-01', to = params.to || todayISO(), I = DB.items.filter(i => num(i.het)), tax = 1 + num(DB.company.taxRate) / 100;
  const docs = [...DB.invoices.map(d => ['invoice', d]), ...DB.salesReceipts.map(d => ['salesReceipt', d])].filter(([, d]) => d.date >= from && d.date <= to && d.status !== 'void'), B = hetBreaches(docs);
  const sold = new Map(); for (const [, d] of docs) for (const l of d.lines || []) if (l.itemId && num(getItem(l.itemId)?.het)) { const s = sold.get(l.itemId) || { qty: 0, n: 0 }; s.qty += num(l.qty) * (num(l.uomF) || 1); s.n++; sold.set(l.itemId, s); }
  const std = it => round2(num(it.price) * (it.taxable === false ? 1 : tax));
  return pageHead('HET — Harga Eceran Tertinggi', can('admin') ? `<label class="check"><input type="checkbox" data-het-block ${DB.company.het?.block ? 'checked' : ''}> Tolak penjualan di atas HET</label>` : '', 'Barang yang harganya diatur (mis. minyak goreng, gula, LPG, beras, obat) diberi HET di kartu produk. Faktur, nota, dan pesanan di atas HET diberi peringatan atau ditolak, dan laporan ini menjadi bukti kepatuhan.') + tabs(SALES_TABS, '#/het') +
    `<form class="filters" data-het-f><label>Dari <input class="input" type="date" name="from" value="${from}"></label><label>Sampai <input class="input" type="date" name="to" value="${to}"></label><button class="btn">Terapkan</button><button type="button" class="btn" data-het-csv="${from}|${to}">${icon('download', 16)} CSV pelanggaran</button></form>
    <div class="kpis row"><div class="kpi"><span>Produk ber-HET</span><b>${I.length}</b></div><div class="kpi ${I.some(i => std(i) > num(i.het)) ? 'warn' : ''}"><span>Harga standar di atas HET</span><b>${I.filter(i => std(i) > num(i.het)).length}</b></div><div class="kpi ${B.length ? 'warn' : ''}"><span>Baris penjualan melebihi HET</span><b>${B.length}</b></div><div class="kpi"><span>Kelebihan dipungut</span><b>${money(sum(B, b => b.over * b.qty))}</b></div></div>` +
    `<h3>Produk</h3>` + dataTable([{ h: 'Produk', f: i => `<b>${esc(i.name)}</b><div class="muted small">${esc(i.hetRef || '')}</div>` }, { h: 'HET', cls: 'num', f: i => money(i.het) }, { h: 'Harga standar (incl. pajak)', cls: 'num', f: i => `<span class="${std(i) > num(i.het) ? 'neg' : ''}">${money(std(i))}</span>` }, { h: 'Ruang', cls: 'num', f: i => Math.round((1 - std(i) / num(i.het)) * 1000) / 10 + '%' }, { h: 'Terjual', cls: 'num', f: i => _nf.format(sold.get(i.id)?.qty || 0) }, { h: 'Pelanggaran', cls: 'num', f: i => B.filter(b => b.it.id === i.id).length || '—' }], I, { empty: 'Belum ada produk dengan HET. Isi kolom HET di kartu produk.' }) +
    `<h3>Penjualan di atas HET</h3>` + dataTable([{ h: 'Dokumen', f: b => `<a href="#" data-open="${b.type}" data-id="${b.d.id}">${esc(b.d.number)}</a><div class="muted small">${fmtDate(b.d.date)}</div>` }, { h: 'Pelanggan', f: b => esc(getCustomer(b.d.customerId)?.name || '') }, { h: 'Produk', f: b => esc(b.it.name) }, { h: 'Jumlah', cls: 'num', f: b => _nf.format(b.qty) }, { h: 'Harga jual', cls: 'num', f: b => money(b.price) }, { h: 'HET', cls: 'num', f: b => money(b.het) }, { h: 'Selisih', cls: 'num', f: b => `<span class="neg">${money(b.over)} (${b.pct}%)</span>` }], B, { empty: 'Tidak ada penjualan di atas HET pada periode ini.' }) +
    `<p class="muted small">Harga dibandingkan per satuan dasar setelah diskon dokumen dan termasuk PPN (HET berlaku untuk harga ke konsumen akhir). Penjualan ke distributor/pengecer biasanya diatur dengan harga acuan tersendiri; gunakan kanal penjualan untuk memisahkannya.</p>`;
}

CLICK_EXT.push(
  ['[data-rs-cfg]', (x, e, { A }) => A(openRsCfg)],
  ['[data-rs-apply]', (x, e, { W }) => W(async () => { const R = resellerReview().filter(r => r.move); if (!confirm(`Pindahkan ${R.length} reseller ke tingkat yang layak?`)) return;
    try { await commitBatch(R.flatMap(r => tierOps(r.c, r.next)), 'Tingkat reseller'); toast(`${R.length} reseller diperbarui`); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-ds-label]', x => { const [t, id] = x.dataset.dsLabel.split(':'); dsLabel(byId(COLLECTION[t], id)); }],
  ['[data-td-new]', (x, e, { W }) => W(() => openTender())],
  ['[data-td-edit]', (x, e, { W }) => W(() => openTender(x.dataset.tdEdit))],
  ['[data-td-bid]', (x, e, { W }) => W(() => openBid(byId('tenders', x.dataset.tdBid)))],
  ['[data-td-print]', x => tdPrint(byId('tenders', x.dataset.tdPrint))],
  ['[data-td-st]', (x, e, { W }) => W(async () => { const [id, st] = x.dataset.tdSt.split('|'), t = byId('tenders', id); if (st === 'cancelled' && !confirm('Batalkan tender ini?')) return;
    if (st === 'open' && t.invited.length === 0) return toast('Undang minimal satu pemasok', 'err');
    try { await commitBatch([{ coll: 'tenders', data: { ...t, status: st, log: tdLog(t, st === 'open' ? 'Tender diumumkan' : 'Tender dibatalkan') } }], 'Tender'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-td-open]', (x, e, { A }) => A(async () => { const t = byId('tenders', x.dataset.tdOpen), early = new Date() < new Date(t.closeAt);
    if (early && !confirm('Batas penawaran belum lewat. Membuka amplop sekarang menutup penerimaan penawaran. Lanjutkan?')) return;
    const wit = await promptDialog('Saksi pembukaan amplop (nama, pisahkan koma):', { title: 'Buka amplop' }); if (wit == null) return;
    try { await commitBatch([{ coll: 'tenders', data: { ...t, status: 'opened', openedAt: new Date().toISOString(), openedBy: API.user?.name || '', witnesses: wit.trim(), log: tdLog(t, `Amplop dibuka${early ? ' sebelum batas waktu' : ''}${wit.trim() ? ', saksi: ' + wit.trim() : ''}`) } }], 'Buka amplop tender'); toast('Amplop dibuka'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-td-disq]', (x, e, { W }) => W(async () => { const [id, bid] = x.dataset.tdDisq.split('|'), t = byId('tenders', id), why = await promptDialog('Alasan gugur (mis. dokumen tidak lengkap, spesifikasi tidak sesuai):', { title: 'Gugurkan penawaran' }); if (!why) return;
    try { await commitBatch([{ coll: 'tenders', data: { ...t, bids: t.bids.map(b => b.id === bid ? { ...b, disq: why.trim() } : b), log: tdLog(t, `Penawaran ${getVendor(t.bids.find(b => b.id === bid)?.vendorId)?.name || ''} digugurkan: ${why.trim()}`) } }], 'Tender'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-td-award]', (x, e, { W }) => W(async () => { const [id, v] = x.dataset.tdAward.split('|'), t = byId('tenders', id); if (!confirm(`Tetapkan ${getVendor(v)?.name || ''} sebagai pemenang dan buat PO?`)) return;
    try { const ops = tenderAwardOps(t, v); await commitBatch(ops, 'Pemenang tender'); toast('PO ' + ops[0].data.number + ' dibuat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-het-csv]', x => { const [from, to] = x.dataset.hetCsv.split('|'), B = hetBreaches([...DB.invoices.map(d => ['invoice', d]), ...DB.salesReceipts.map(d => ['salesReceipt', d])].filter(([, d]) => d.date >= from && d.date <= to && d.status !== 'void'));
    download(`het-${from}-${to}.csv`, ['Tanggal;Dokumen;Pelanggan;Produk;Jumlah;Harga;HET;Selisih', ...B.map(b => [b.d.date, b.d.number, getCustomer(b.d.customerId)?.name || '', b.it.name, b.qty, b.price, b.het, b.over].join(';'))].join('\n'), 'text/csv'); }],
);
document.addEventListener('change', async e => {
  const t = e.target;
  if (t.matches?.('[data-td-sc]')) { const [id, bid, i] = t.dataset.tdSc.split('|'), x = byId('tenders', id); if (x.status !== 'opened') return;
    try { await commitBatch([{ coll: 'tenders', data: { ...x, bids: x.bids.map(b => b.id === bid ? { ...b, scores: { ...(b.scores || {}), [i]: Math.min(100, Math.max(0, num(t.value))) } } : b) } }], 'Nilai tender'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }
  else if (t.matches?.('[data-rs-set]') && t.value) { const c = getCustomer(t.dataset.rsSet), tier = t.value === '-' ? null : rsCfg().tiers.find(x => x.id === t.value);
    try { await commitBatch(tierOps(c, tier), 'Tingkat reseller'); toast('Tingkat diperbarui'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }
  else if (t.matches?.('[data-ch-set]')) { const c = getCustomer(t.dataset.chSet); try { await commitBatch([{ coll: 'customers', data: { ...c, channel: t.value } }], 'Kanal pelanggan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }
  else if (t.matches?.('[data-het-block]')) { if (!can('admin')) return; try { await saveCompany({ ...DB.company, het: { ...(DB.company.het || {}), block: t.checked } }); toast('Disimpan'); } catch (err) { toast(errMsg(err), 'err'); } }
});
document.addEventListener('submit', e => {
  const f = e.target; if (!f.matches?.('[data-ch-f],[data-het-f]')) return; e.preventDefault();
  location.hash = f.matches('[data-het-f]') ? `#/het?from=${f.from.value}&to=${f.to.value}` : `#/channels?v=${f.v.value}&from=${f.from.value}&to=${f.to.value}`;
});
