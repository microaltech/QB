'use strict';
/* =========================================================
   Batch AH — Modul usaha khusus lanjutan
   1. Restoran: denah meja, pesanan per meja, layar dapur (KDS), pisah tagihan, service charge + PBJT
   2. Sekolah: siswa, tagihan SPP & uang sekolah bulanan, beasiswa, tunggakan per kelas
   3. Waralaba (pemberi waralaba): outlet terwaralaba, laporan penjualan outlet, tagihan royalti & dana pemasaran otomatis
   ========================================================= */
Object.assign(IND_MODS, {
  resto: ['Restoran & kafe', 'Denah meja, pesanan per meja, layar dapur (KDS), pisah tagihan, service charge dan PBJT makanan-minuman.', '#/resto'],
  school: ['Sekolah & kursus', 'Data siswa per kelas, tagihan SPP & uang sekolah bulanan otomatis, beasiswa, dan tunggakan per kelas.', '#/school'],
  franchise: ['Waralaba (franchisor)', 'Outlet terwaralaba, laporan penjualan bulanan, tagihan royalti & dana pemasaran otomatis, peringkat outlet.', '#/franchise'],
});
Object.assign(IND_ACCTS, {
  resto: [['4-4600', 'Pendapatan Service Charge', 'income', 'svc_resto']],
  school: [['4-4700', 'Pendapatan Uang Sekolah', 'income', 'school_inc'], ['4-4710', 'Potongan Beasiswa', 'income', 'school_schol']],
  franchise: [['4-4800', 'Pendapatan Royalti Waralaba', 'income', 'royalty_inc'], ['2-2760', 'Dana Pemasaran Bersama Waralaba', 'ocl', 'mkt_fund']],
});
const r4 = v => Math.round(v * 10000) / 10000;

/* ---------------------------------------------------------
   1. Restoran
   --------------------------------------------------------- */
const restoCfg = () => ({ svcPct: 0, svcTaxable: true, areas: 'Dalam, Luar', ...(DB.company.resto || {}) });
const KST = { new: ['Belum dikirim', 'draft'], sent: ['Dimasak', 'partial'], ready: ['Siap saji', 'open'], served: ['Disajikan', 'paid'], void: ['Batal', 'void'] };
const restoOrderOf = tableId => DB.restoOrders.find(o => o.tableId === tableId && o.status === 'open');
const restoNo = () => 'ORD-' + (1001 + DB.restoOrders.reduce((m, x) => Math.max(m, +(String(x.number).match(/(\d+)$/) || [0, 1000])[1] - 1000), 0));
/* Sisa qty per baris yang belum dibayar */
const restoLeft = l => l.kst === 'void' ? 0 : r4(num(l.qty) - num(l.paidQty));
function restoOrderTotals(o) {
  const left = (o.lines || []).filter(l => restoLeft(l) > 0);
  const sub = round2(sum(left, l => restoLeft(l) * num(l.rate))), bill = restoBillLines(o, Object.fromEntries(left.map(l => [l.id, restoLeft(l)])));
  return { left, sub, total: salesTotals({ lines: bill, discountPct: 0, taxRate: posTax().rate }).total, pending: (o.lines || []).filter(l => l.kst === 'new').length };
}
/* Baris struk dari pilihan { lineId: qty } + service charge (ikut dasar PBJT bila svcTaxable) */
function restoBillLines(o, sel) {
  const c = restoCfg(), out = [];
  for (const l of o.lines || []) {
    const q = r4(Math.min(num(sel[l.id]), restoLeft(l))); if (!(q > 0)) continue;
    const it = getItem(l.itemId);
    out.push({ itemId: l.itemId || '', desc: l.name + (l.note ? ` (${l.note})` : ''), qty: q, rate: num(l.rate), taxable: it ? it.taxable !== false : true, restoLineId: l.id });
  }
  const sub = sum(out, l => l.qty * l.rate);
  if (num(c.svcPct) && sub) out.push({ itemId: '', desc: `Service charge ${num(c.svcPct)}%`, qty: 1, rate: round2(sub * num(c.svcPct) / 100), taxable: c.svcTaxable !== false, incAcct: sysAcct('svc_resto')?.id || '', restoSvc: true });
  return out;
}
/* Pisah rata ke n tamu: qty tiap baris dibagi n (tamu terakhir menanggung sisa pembulatan) */
function restoSplitEqual(o, n) {
  n = Math.max(1, Math.floor(n));
  const left = (o.lines || []).filter(l => restoLeft(l) > 0), out = [];
  for (let i = 0; i < n; i++) out.push(Object.fromEntries(left.map(l => { const each = r4(restoLeft(l) / n); return [l.id, i < n - 1 ? each : r4(restoLeft(l) - each * (n - 1))]; })));
  return out;
}
/* Antrean dapur: baris terkirim yang belum disajikan, urut waktu kirim */
function kdsQueue(now = Date.now()) {
  const out = [];
  for (const o of DB.restoOrders.filter(o => o.status === 'open' || o.status === 'closed'))
    for (const l of o.lines || []) if (l.kst === 'sent' || l.kst === 'ready') out.push({ o, l, age: Math.max(0, Math.round((now - Date.parse(l.sentAt || o.openedAt)) / 60000)) });
  return out.sort((a, b) => (a.l.kst === 'ready') - (b.l.kst === 'ready') || String(a.l.sentAt).localeCompare(String(b.l.sentAt)));
}
const restoTableName = id => byId('restoTables', id)?.name || '—';
async function restoSaveOrder(o, msg) { await commitBatch([{ coll: 'restoOrders', data: o }], msg || 'Pesanan ' + o.number); }

function pageResto(params) {
  const head = pageHead('Restoran', '', 'Denah meja, pesanan per meja, layar dapur, dan pembayaran dengan pisah tagihan. Service charge dan PBJT/PPN dihitung otomatis.') + indTabs('#/resto');
  if (!indOn('resto')) return head + indGate('resto');
  const v = ['tables', 'kds', 'hist', 'cfg'].includes(params.v) ? params.v : 'tables', w = can('write'), c = restoCfg();
  const seg = `<nav class="seg">${[['tables', 'Denah meja'], ['kds', 'Layar dapur'], ['hist', 'Riwayat pesanan'], ['cfg', 'Pengaturan']].map(([k, l]) => `<a href="#/resto?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  if (v === 'kds') {
    const Q = kdsQueue(), byOrder = new Map(); for (const q of Q) { if (!byOrder.has(q.o.id)) byOrder.set(q.o.id, []); byOrder.get(q.o.id).push(q); }
    restoKdsTimer();
    return head + seg + `<div class="kpis row"><div class="kpi ${Q.some(q => q.l.kst === 'sent' && q.age >= 20) ? 'warn' : ''}"><span>Sedang dimasak</span><b>${Q.filter(q => q.l.kst === 'sent').length}</b></div><div class="kpi"><span>Siap saji</span><b>${Q.filter(q => q.l.kst === 'ready').length}</b></div><div class="kpi"><span>Terlama (menit)</span><b>${Q.length ? Math.max(...Q.filter(q => q.l.kst === 'sent').map(q => q.age), 0) : 0}</b></div></div>
      <div class="kds-grid">${[...byOrder.values()].map(qs => { const o = qs[0].o; return `<div class="card kds-card ${qs.some(q => q.l.kst === 'sent' && q.age >= 20) ? 'late' : ''}"><div class="kds-h"><b>${esc(restoTableName(o.tableId))}</b><span class="muted small">${esc(o.number)} · ${Math.max(...qs.map(q => q.age))} mnt</span></div>
        ${qs.map(q => `<div class="kds-l ${q.l.kst}"><span><b>${_nf.format(q.l.qty)}×</b> ${esc(q.l.name)}${q.l.note ? `<div class="muted small">${esc(q.l.note)}</div>` : ''}</span>${w ? (q.l.kst === 'sent' ? `<button class="btn sm primary" data-kds="${o.id}:${q.l.id}:ready">Siap</button>` : `<button class="btn sm" data-kds="${o.id}:${q.l.id}:served">Disajikan</button>`) : statusPill({ key: KST[q.l.kst][1], label: KST[q.l.kst][0] })}</div>`).join('')}</div>`; }).join('') || '<div class="empty">Tidak ada pesanan di dapur.</div>'}</div>
      <p class="muted small">Layar ini memuat ulang otomatis setiap 15 detik. Pesanan lebih dari 20 menit ditandai merah.</p>`;
  }
  if (v === 'hist') {
    const L = DB.restoOrders.slice().sort((a, b) => String(b.openedAt).localeCompare(String(a.openedAt))).slice(0, 200);
    return head + seg + dataTable([{ h: 'No.', f: o => `<b>${esc(o.number)}</b>` }, { h: 'Meja', f: o => esc(restoTableName(o.tableId)) }, { h: 'Dibuka', f: o => esc(String(o.openedAt || '').replace('T', ' ').slice(0, 16)) }, { h: 'Tamu', cls: 'num', f: o => o.guests || '' },
      { h: 'Struk', f: o => (o.receiptIds || []).map(id => { const d = getTxn('salesReceipt', id); return d ? `<a href="#" data-open="salesReceipt" data-id="${id}">${esc(d.number)}</a>` : ''; }).join(', ') || '—' },
      { h: 'Nilai', cls: 'num', f: o => money(sum((o.receiptIds || []).map(id => getTxn('salesReceipt', id)).filter(Boolean), d => salesTotals(d).total)) },
      { h: 'Status', f: o => statusPill(o.status === 'open' ? { key: 'partial', label: 'Terbuka' } : o.status === 'void' ? { key: 'void', label: 'Batal' } : { key: 'paid', label: 'Lunas' }) }], L, { empty: 'Belum ada pesanan.' });
  }
  if (v === 'cfg') return head + seg + `<div class="card"><form data-resto-cfg onsubmit="return false"><div class="grid g3">
      ${field('Service charge (%)', `<input class="input num" type="number" step="any" name="svcPct" value="${num(c.svcPct) || ''}" placeholder="mis. 5">`)}${field('Area', `<input class="input" name="areas" value="${esc(c.areas)}">`)}
      <label class="check"><input type="checkbox" name="svcTaxable" ${c.svcTaxable !== false ? 'checked' : ''}> Service charge termasuk dasar pajak</label></div>
      <p class="muted small">Pajak struk mengikuti pengaturan PBJT (Pajak → PBJT, "dipakai di kasir") — bila aktif, struk restoran memakai PBJT ${num(DB.company.pbjt?.rate) || 10}%, bukan PPN. Saat ini: <b>${esc(posTax().name)} ${posTax().rate}%</b>.</p>
      ${w ? '<button class="btn primary" data-resto-cfg-save>Simpan</button>' : ''}</form></div>
      <div class="card"><h3>Meja</h3>${dataTable([{ h: 'Meja', f: t => `<b>${esc(t.name)}</b>` }, { h: 'Area', f: t => esc(t.area || '') }, { h: 'Kursi', cls: 'num', f: t => t.seats || '' }, { h: '', cls: 'right', f: t => w ? `<button class="btn sm link" data-resto-table="${t.id}">Ubah</button>` : '' }], DB.restoTables.filter(t => t.active !== false), { empty: 'Belum ada meja.' })}
      ${w ? `<button class="btn" data-resto-table>${icon('plus', 14)} Meja</button> <button class="btn ghost" data-resto-tables-bulk>Buat beberapa meja sekaligus</button>` : ''}</div>`;
  const T = DB.restoTables.filter(t => t.active !== false), areas = [...new Set(T.map(t => t.area || ''))];
  const open = DB.restoOrders.filter(o => o.status === 'open'), todayRc = DB.salesReceipts.filter(d => d.restoOrderId && d.date === todayISO());
  return head + seg + `<div class="kpis row"><div class="kpi"><span>Meja terisi</span><b>${open.filter(o => o.tableId).length} / ${T.length}</b></div><div class="kpi"><span>Tamu sekarang</span><b>${sum(open, o => num(o.guests))}</b></div>
      <div class="kpi"><span>Tagihan terbuka</span><b>${money(sum(open, o => restoOrderTotals(o).total))}</b></div><div class="kpi"><span>Penjualan hari ini</span><b>${money(sum(todayRc, d => salesTotals(d).total))}</b></div></div>` +
    (T.length ? areas.map(a => `<h3>${esc(a || 'Meja')}</h3><div class="table-map">${T.filter(t => (t.area || '') === a).map(t => {
      const o = restoOrderOf(t.id), tot = o ? restoOrderTotals(o) : null, mins = o ? Math.round((Date.now() - Date.parse(o.openedAt)) / 60000) : 0;
      return `<button class="tbl ${o ? (tot.pending ? 'busy pend' : 'busy') : 'free'}" data-resto-open="${t.id}"><b>${esc(t.name)}</b><span>${o ? `${o.guests || '?'} tamu · ${mins} mnt` : `${t.seats || ''} kursi`}</span>${o ? `<em>${money(tot.total)}</em>` : '<em>Kosong</em>'}${tot?.pending ? `<i>${tot.pending} belum dikirim</i>` : ''}</button>`;
    }).join('')}</div>`).join('') : `<div class="empty">Belum ada meja. ${w ? '<a href="#/resto?v=cfg">Tambah meja</a>' : ''}</div>`) +
    `<p class="muted small">${w ? `<button class="btn sm" data-resto-open="">${icon('plus', 14)} Pesanan bawa pulang</button> ` : ''}${open.filter(o => !o.tableId).map(o => `<a href="#" data-resto-ord="${o.id}">${esc(o.number)}</a>`).join(' · ')}</p>`;
}
let _kdsTimer = null;
function restoKdsTimer() {
  if (_kdsTimer) return;
  _kdsTimer = setInterval(() => { if (currentRoute?.path === '/resto' && currentRoute.params?.v === 'kds' && !document.querySelector('.modal')) refresh(); else if (currentRoute?.path !== '/resto') { clearInterval(_kdsTimer); _kdsTimer = null; } }, 15000);
}
function openRestoTable(id) {
  const t = id ? byId('restoTables', id) : { name: '', area: restoCfg().areas.split(',')[0].trim(), seats: 4 };
  const m = openModal({ title: id ? 'Meja ' + t.name : 'Meja baru', body: `<form data-rt onsubmit="return false"><div class="grid g3">${field('Nama *', `<input class="input" name="name" value="${esc(t.name)}">`)}${field('Area', `<input class="input" name="area" value="${esc(t.area || '')}" list="resto-areas"><datalist id="resto-areas">${restoCfg().areas.split(',').map(a => `<option value="${esc(a.trim())}">`).join('')}</datalist>`)}${field('Kursi', `<input class="input num" type="number" name="seats" value="${t.seats || ''}">`)}</div></form>`,
    footer: `${id ? '<button class="btn danger-text" data-del>Nonaktifkan</button>' : ''}<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>` });
  const f = $('[data-rt]', m.el);
  $('[data-del]', m.el)?.addEventListener('click', async () => { try { await commitBatch([{ coll: 'restoTables', data: { ...t, active: false } }], 'Nonaktifkan meja'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } });
  $('[data-ok]', m.el).onclick = async () => {
    if (!f.name.value.trim()) return toast('Isi nama meja', 'err');
    try { await commitBatch([{ coll: 'restoTables', data: { ...t, id: id || uid(), name: f.name.value.trim(), area: f.area.value.trim(), seats: num(f.seats.value), active: true } }], 'Meja'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
async function restoTablesBulk() {
  const m = openModal({ title: 'Buat beberapa meja', body: `<form data-rb onsubmit="return false"><div class="grid g3">${field('Awalan', '<input class="input" name="prefix" value="Meja ">')}${field('Dari', '<input class="input num" type="number" name="from" value="1">')}${field('Sampai', '<input class="input num" type="number" name="to" value="10">')}${field('Area', `<input class="input" name="area" value="${esc(restoCfg().areas.split(',')[0].trim())}">`)}${field('Kursi', '<input class="input num" type="number" name="seats" value="4">')}</div></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Buat</button>' });
  $('[data-ok]', m.el).onclick = async () => {
    const f = $('[data-rb]', m.el), a = Math.floor(num(f.from.value)), b = Math.floor(num(f.to.value));
    if (!(b >= a) || b - a > 99) return toast('Rentang tidak valid (maks. 100 meja)', 'err');
    const ops = []; for (let i = a; i <= b; i++) ops.push({ coll: 'restoTables', data: { id: uid(), name: f.prefix.value + i, area: f.area.value.trim(), seats: num(f.seats.value), active: true } });
    try { await commitBatch(ops, 'Meja restoran'); m.close(); toast(ops.length + ' meja dibuat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
/* Pesanan per meja: tambah menu, kirim ke dapur, pindah meja, bayar */
function openRestoOrder(tableId, orderId) {
  let o = orderId ? byId('restoOrders', orderId) : tableId ? restoOrderOf(tableId) : null;
  const isNew = !o, w = can('write');
  if (isNew) o = { id: uid(), number: restoNo(), tableId: tableId || '', guests: byId('restoTables', tableId)?.seats ? 2 : 1, openedAt: new Date().toISOString(), status: 'open', waiter: API.user?.name || '', lines: [], receiptIds: [] };
  o = structuredClone(o);
  const menu = DB.items.filter(i => i.active !== false && i.type !== 'bundle' && num(i.price) > 0 || (i.active !== false && i.type === 'service'));
  const cats = [...new Set(menu.map(i => i.category || 'Menu'))];
  const draw = () => {
    const T = restoOrderTotals(o);
    $('[data-ro-lines]', m.el).innerHTML = o.lines.length ? `<table class="table compact"><tbody>${o.lines.map(l => `<tr class="${l.kst === 'void' ? 'muted strike' : ''}"><td><b>${esc(l.name)}</b>${l.note ? `<div class="muted small">${esc(l.note)}</div>` : ''}</td>
      <td class="num">${l.kst === 'new' ? `<button class="icon-btn" data-ro-dec="${l.id}">−</button> ${_nf.format(l.qty)} <button class="icon-btn" data-ro-inc="${l.id}">+</button>` : _nf.format(l.qty) + (num(l.paidQty) ? `<div class="muted small">dibayar ${_nf.format(l.paidQty)}</div>` : '')}</td>
      <td class="num">${money(num(l.qty) * num(l.rate))}</td><td>${statusPill({ key: KST[l.kst][1], label: KST[l.kst][0] })}</td>
      <td>${l.kst === 'new' ? `<button class="btn sm link" data-ro-note="${l.id}">Catatan</button>` : ''}${l.kst !== 'void' && !num(l.paidQty) ? `<button class="icon-btn" data-ro-void="${l.id}" title="Batalkan">${icon('trash', 14)}</button>` : ''}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">Pilih menu di sebelah kiri.</div>';
    $('[data-ro-sum]', m.el).innerHTML = `<div class="row-between"><span>Subtotal belum dibayar</span><b>${money(T.sub)}</b></div><div class="row-between"><span>Total (+ service & ${esc(posTax().name)})</span><b>${money(T.total)}</b></div>`;
  };
  const m = openModal({ title: `${o.tableId ? restoTableName(o.tableId) : 'Bawa pulang'} · ${o.number}`, size: 'full', body: `<div class="resto-order"><div><input class="input" data-ro-q placeholder="Cari menu…">
      <div class="seg"><a href="#" data-ro-cat="" class="active">Semua</a>${cats.map(c => `<a href="#" data-ro-cat="${esc(c)}">${esc(c)}</a>`).join('')}</div><div class="pos-grid" data-ro-menu></div></div>
      <div><div class="grid g3">${field('Tamu', `<input class="input num" type="number" name="guests" value="${o.guests || ''}" ${w ? '' : 'disabled'}>`)}${field('Pindah ke meja', `<select class="input" name="tableId" ${w ? '' : 'disabled'}><option value="">Bawa pulang</option>${DB.restoTables.filter(t => t.active !== false && (t.id === o.tableId || !restoOrderOf(t.id))).map(t => `<option value="${t.id}" ${t.id === o.tableId ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>`)}${field('Pelayan', `<input class="input" name="waiter" value="${esc(o.waiter || '')}">`)}</div>
      <div data-ro-lines></div><div data-ro-sum class="card"></div></div></div>`,
    footer: `<div class="foot-left"><button class="btn ghost" data-close>Tutup</button>${!isNew && w && !o.lines.some(l => num(l.paidQty)) ? '<button class="btn ghost danger-text" data-ro-cancel>Batalkan pesanan</button>' : ''}</div>
      <div class="foot-right">${w ? '<button class="btn" data-ro-save>Simpan</button><button class="btn" data-ro-send>Kirim ke dapur</button><button class="btn primary" data-ro-pay>Bayar</button>' : ''}</div>` });
  let cat = '', q = '';
  const drawMenu = () => { $('[data-ro-menu]', m.el).innerHTML = menu.filter(i => q ? i.name.toLowerCase().includes(q) : !cat || (i.category || 'Menu') === cat).slice(0, 60).map(i => `<button class="pos-item" data-ro-add="${i.id}"><b>${esc(i.name)}</b><span>${money(num(i.price))}</span></button>`).join('') || '<div class="muted small">Tidak ada menu.</div>'; };
  drawMenu(); draw();
  const f = m.el;
  const readHead = () => { o.guests = num($('[name=guests]', f).value); o.tableId = $('[name=tableId]', f).value; o.waiter = $('[name=waiter]', f).value.trim(); };
  $('[data-ro-q]', f).addEventListener('input', e => { q = e.target.value.trim().toLowerCase(); drawMenu(); });
  f.addEventListener('click', async e => {
    let x;
    if ((x = e.target.closest('[data-ro-cat]'))) { e.preventDefault(); cat = x.dataset.roCat; $$('[data-ro-cat]', f).forEach(a => a.classList.toggle('active', a === x)); return drawMenu(); }
    if (!w) return;
    if ((x = e.target.closest('[data-ro-add]'))) { const it = getItem(x.dataset.roAdd), ex = o.lines.find(l => l.kst === 'new' && l.itemId === it.id && !l.note); if (ex) ex.qty++; else o.lines.push({ id: uid(), itemId: it.id, name: it.name, qty: 1, rate: num(it.price), kst: 'new' }); return draw(); }
    if ((x = e.target.closest('[data-ro-inc]'))) { o.lines.find(l => l.id === x.dataset.roInc).qty++; return draw(); }
    if ((x = e.target.closest('[data-ro-dec]'))) { const l = o.lines.find(l => l.id === x.dataset.roDec); l.qty--; if (l.qty <= 0) o.lines = o.lines.filter(y => y !== l); return draw(); }
    if ((x = e.target.closest('[data-ro-note]'))) { const l = o.lines.find(l => l.id === x.dataset.roNote), n = prompt('Catatan untuk dapur (mis. tidak pedas)', l.note || ''); if (n != null) { l.note = n.trim(); draw(); } return; }
    if ((x = e.target.closest('[data-ro-void]'))) { const l = o.lines.find(l => l.id === x.dataset.roVoid); if (l.kst === 'new') o.lines = o.lines.filter(y => y !== l); else if (await confirmDialog(`Batalkan ${esc(l.name)}? Dapur akan melihatnya sebagai batal.`)) { l.kst = 'void'; l.voidBy = API.user?.name || ''; } return draw(); }
    if (e.target.closest('[data-ro-cancel]')) { if (!await confirmDialog('Batalkan seluruh pesanan ini?')) return; o.status = 'void'; o.lines.forEach(l => l.kst = l.kst === 'served' ? l.kst : 'void'); try { await restoSaveOrder(o, 'Batal pesanan ' + o.number); m.close(); refresh(); } catch (err) { toast(errMsg(err), 'err'); } return; }
    if (e.target.closest('[data-ro-save]') || e.target.closest('[data-ro-send]') || e.target.closest('[data-ro-pay]')) {
      readHead();
      if (o.tableId && DB.restoOrders.some(y => y.id !== o.id && y.status === 'open' && y.tableId === o.tableId)) return toast('Meja tujuan sudah terisi', 'err');
      if (e.target.closest('[data-ro-send]')) { const now = new Date().toISOString(), n = o.lines.filter(l => l.kst === 'new'); if (!n.length) return toast('Tidak ada menu baru untuk dikirim', 'err'); n.forEach(l => { l.kst = 'sent'; l.sentAt = now; }); }
      if (!o.lines.length && isNew) return toast('Pesanan masih kosong', 'err');
      try { await restoSaveOrder(o); } catch (err) { return toast(errMsg(err), 'err'); }
      if (e.target.closest('[data-ro-pay]')) { m.close(); return openRestoPay(o.id); }
      toast(e.target.closest('[data-ro-send]') ? 'Dikirim ke dapur' : 'Pesanan disimpan'); m.close(); refresh();
    }
  });
}
/* Bayar: penuh, per menu (pilih baris), atau bagi rata n tamu → satu struk penjualan per pembayaran */
function openRestoPay(orderId) {
  const o = byId('restoOrders', orderId), left = o.lines.filter(l => restoLeft(l) > 0);
  if (!left.length) return toast('Tidak ada yang perlu dibayar', 'err');
  const methods = ['Tunai', 'QRIS', 'Kartu debit', 'Kartu kredit', 'Transfer Bank'];
  const m = openModal({ title: `Bayar · ${o.tableId ? restoTableName(o.tableId) : 'Bawa pulang'} · ${o.number}`, size: 'lg', body: `<form data-rp onsubmit="return false">
    <nav class="seg"><a href="#" data-rp-mode="full" class="active">Bayar penuh</a><a href="#" data-rp-mode="item">Per menu</a><a href="#" data-rp-mode="equal">Bagi rata</a></nav>
    <div data-rp-items hidden><table class="table compact"><thead><tr><th>Menu</th><th class="num">Sisa</th><th class="num">Dibayar sekarang</th></tr></thead><tbody>${left.map(l => `<tr><td>${esc(l.name)}</td><td class="num">${_nf.format(restoLeft(l))}</td><td class="num"><input class="input num xs" type="number" step="any" min="0" max="${restoLeft(l)}" data-rp-q="${l.id}" value="0"></td></tr>`).join('')}</tbody></table></div>
    <div data-rp-equal hidden>${field('Jumlah tamu', `<input class="input num" type="number" min="2" name="n" value="${Math.max(2, o.guests || 2)}">`)}<p class="muted small">Setiap tamu mendapat struk sendiri; struk dibuat satu per satu saat dibayar.</p></div>
    <div class="grid g3">${field('Metode', `<select class="input" name="method">${methods.map(x => `<option>${x}</option>`).join('')}</select>`)}${field('Masuk ke', acctSel('acct', firstBank(), a => a.type === 'bank'))}${field('Uang diterima (tunai)', '<input class="input num" type="number" step="any" name="paid">')}</div>
    <div class="card" data-rp-sum></div></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Bayar & cetak struk</button>' });
  const f = $('[data-rp]', m.el); let mode = 'full';
  const sel = () => mode === 'full' ? Object.fromEntries(left.map(l => [l.id, restoLeft(l)])) : mode === 'item' ? Object.fromEntries($$('[data-rp-q]', f).map(i => [i.dataset.rpQ, num(i.value)])) : restoSplitEqual(o, num(f.n.value) || 2)[0];
  const draw = () => {
    const lines = restoBillLines(o, sel()), t = salesTotals({ lines, discountPct: 0, taxRate: posTax().rate }), change = num(f.paid.value) - t.total;
    $('[data-rp-sum]', f).innerHTML = `<div class="row-between"><span>Subtotal</span><b>${money(t.subtotal)}</b></div><div class="row-between"><span>${esc(posTax().name)} ${posTax().rate}%</span><b>${money(t.tax)}</b></div><div class="row-between"><span><b>Total${mode === 'equal' ? ' per tamu' : ''}</b></span><b>${money(t.total)}</b></div>${f.paid.value && f.method.value === 'Tunai' ? `<div class="row-between"><span>Kembali</span><b class="${change < 0 ? 'neg' : ''}">${money(change)}</b></div>` : ''}`;
    return { lines, t };
  };
  draw();
  f.addEventListener('input', draw);
  f.addEventListener('click', e => { const x = e.target.closest('[data-rp-mode]'); if (!x) return; e.preventDefault(); mode = x.dataset.rpMode; $$('[data-rp-mode]', f).forEach(a => a.classList.toggle('active', a === x)); $('[data-rp-items]', f).hidden = mode !== 'item'; $('[data-rp-equal]', f).hidden = mode !== 'equal'; draw(); });
  $('[data-ok]', m.el).onclick = async () => {
    const { lines, t } = draw();
    if (!lines.some(l => !l.restoSvc)) return toast('Pilih menu yang dibayar', 'err');
    if (f.method.value === 'Tunai' && f.paid.value && num(f.paid.value) < t.total - 0.004) return toast('Uang yang dibayar kurang', 'err');
    if (!await closeGuard([todayISO()])) return;
    const ops = []; let cust = DB.customers.find(c => c.posDefault);
    if (!cust) { cust = { id: uid(), name: 'Pelanggan Umum (Kasir)', posDefault: true, terms: 0, active: true }; ops.push({ coll: 'customers', data: cust }); }
    const tx = posTax(), doc = { id: uid(), created: new Date().toISOString(), number: nextNumber('salesReceipt'), date: todayISO(), customerId: cust.id, method: f.method.value, depositAcct: f.acct.value, taxRate: tx.rate, ...(tx.kind ? { taxKind: tx.kind } : {}), discountPct: 0, posSale: true,
      memo: `Restoran ${o.tableId ? restoTableName(o.tableId) : 'bawa pulang'} · ${o.number}`, note: '', lines: lines.map(({ restoSvc, ...l }) => l), paidCash: num(f.paid.value) || round2(t.total), restoOrderId: o.id, restoTableId: o.tableId || '', warehouseId: typeof defaultWh === 'function' ? defaultWh() : '' };
    if (typeof posDecorateSale === 'function') posDecorateSale(doc, { customerId: '' });
    const paidMap = {}; for (const l of lines) if (l.restoLineId) paidMap[l.restoLineId] = l.qty;
    const no = { ...o, lines: o.lines.map(l => paidMap[l.id] ? { ...l, paidQty: r4(num(l.paidQty) + paidMap[l.id]) } : l), receiptIds: [...(o.receiptIds || []), doc.id] };
    if (!no.lines.some(l => restoLeft(l) > 0)) { no.status = 'closed'; no.closedAt = new Date().toISOString(); }
    ops.push({ coll: 'salesReceipts', data: doc }, { coll: 'restoOrders', data: no });
    try { await commitBatch(ops, 'Pembayaran ' + o.number); bumpNumber('salesReceipt', doc.number); } catch (e) { return toast(errMsg(e), 'err'); }
    m.close(); toast(`Struk ${doc.number} tersimpan${no.status === 'closed' ? ' · meja kosong' : ' · sisa tagihan masih terbuka'}`);
    printReceipt(getTxn('salesReceipt', doc.id) || doc); refresh();
  };
}

/* ---------------------------------------------------------
   2. Sekolah & kursus
   --------------------------------------------------------- */
const schoolCfg = () => ({ dueDay: 10, fees: [], ...(DB.company.school || {}) });
const SCHOOL_FREQ = { monthly: 'Bulanan', yearly: 'Tahunan (bulan tertentu)', once: 'Sekali (siswa baru)' };
const feeApplies = (fee, cls) => { const L = String(fee.classes || '').split(',').map(x => x.trim()).filter(Boolean); return !L.length || L.some(p => String(cls || '').toUpperCase().startsWith(p.toUpperCase())); };
const studentActiveIn = (s, M) => s.active !== false && (!s.entry || s.entry.slice(0, 7) <= M) && (!s.exit || s.exit.slice(0, 7) >= M);
/* Baris tagihan siswa untuk bulan M: biaya sesuai kelas & frekuensi, lalu potongan beasiswa (persen atau nominal per bulan) */
function schoolBillLines(s, M) {
  const c = schoolCfg(), out = [], inc = sysAcct('school_inc')?.id || '';
  for (const fee of c.fees) {
    if (!feeApplies(fee, s.cls)) continue;
    if (fee.freq === 'yearly' && M.slice(5, 7) !== String(fee.month || '07').padStart(2, '0')) continue;
    if (fee.freq === 'once' && (!s.entry || s.entry.slice(0, 7) !== M)) continue;
    out.push({ itemId: '', desc: `${fee.name} ${fee.freq === 'monthly' ? periodName(M) : ''}`.trim(), qty: 1, rate: num(fee.amount), taxable: false, incAcct: inc, schoolFeeId: fee.id });
  }
  const sc = s.schol || {};
  if ((num(sc.pct) || num(sc.amount)) && (!sc.until || sc.until >= M)) {
    const base = sum(out.filter(l => { const fee = c.fees.find(x => x.id === l.schoolFeeId); return fee && (sc.allFees || fee.freq === 'monthly'); }), l => l.rate);
    const disc = Math.min(base, round2(num(sc.pct) ? base * num(sc.pct) / 100 : num(sc.amount)));
    if (disc > 0) out.push({ itemId: '', desc: `Beasiswa ${sc.name || ''}${num(sc.pct) ? ' ' + num(sc.pct) + '%' : ''}`.replace(/\s+/g, ' ').trim(), qty: 1, rate: -disc, taxable: false, incAcct: sysAcct('school_schol')?.id || inc });
  }
  return out;
}
function schoolBillOps(M, ids = null, alloc = numberAllocator()) {
  const c = schoolCfg(), out = [], now = new Date().toISOString(), date = M + '-01', due = M + '-' + String(Math.min(28, Math.max(1, +c.dueDay || 10))).padStart(2, '0');
  for (const s of DB.students.filter(s => studentActiveIn(s, M) && (!ids || ids.includes(s.id)))) {
    if (!s.customerId || DB.invoices.some(i => i.schoolStudentId === s.id && i.schoolMonth === M)) continue;
    const lines = schoolBillLines(s, M); if (!lines.length || sum(lines, l => l.rate) <= 0) continue;
    const cu = getCustomer(s.customerId) || {};
    out.push({ coll: 'invoices', data: { id: uid(), number: alloc('invoice'), date, dueDate: due, customerId: s.customerId, email: cu.email || '', billAddr: cu.address || '', terms: 0, taxRate: 0, discountPct: 0, currency: HOME_CUR, fxRate: 1,
      schoolStudentId: s.id, schoolMonth: M, memo: `Uang sekolah ${s.name} (${s.cls || '-'}) ${periodName(M)}`, lines, created: now } });
  }
  return out;
}
/* Tunggakan per kelas per tanggal: tagihan jatuh tempo yang belum lunas */
function schoolArrears(today = todayISO()) {
  const by = {};
  for (const s of DB.students) {
    const inv = DB.invoices.filter(i => i.schoolStudentId === s.id), due = inv.filter(i => i.dueDate < today && invoiceBalance(i) > 0.5);
    const k = s.cls || '—', o = by[k] ||= { cls: k, students: 0, billed: 0, out: 0, late: 0, lateStudents: [] };
    if (s.active !== false) o.students++;
    o.billed += sum(inv, i => salesTotals(i).total); o.out += sum(due, i => invoiceBalance(i));
    if (due.length) { o.late++; o.lateStudents.push({ s, months: due.length, amt: round2(sum(due, i => invoiceBalance(i))) }); }
  }
  return Object.values(by).map(o => ({ ...o, billed: round2(o.billed), out: round2(o.out), pct: o.billed ? o.out / o.billed * 100 : 0 })).sort((a, b) => String(a.cls).localeCompare(String(b.cls), 'id', { numeric: true }));
}
function pageSchool(params) {
  const head = pageHead('Sekolah & Kursus', '', 'Data siswa, tagihan uang sekolah bulanan ke orang tua/wali, beasiswa, dan tunggakan per kelas. Jasa pendidikan tidak dikenai PPN.') + indTabs('#/school');
  if (!indOn('school')) return head + indGate('school');
  const v = ['students', 'billing', 'arrears', 'fees'].includes(params.v) ? params.v : 'students', w = can('write'), c = schoolCfg(), M = params.m || ym(todayISO());
  const seg = `<nav class="seg">${[['students', 'Siswa'], ['billing', 'Tagihan bulanan'], ['arrears', 'Tunggakan'], ['fees', 'Jenis biaya']].map(([k, l]) => `<a href="#/school?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  const A = schoolArrears(), act = DB.students.filter(s => s.active !== false);
  const kpi = `<div class="kpis row"><div class="kpi"><span>Siswa aktif</span><b>${act.length}</b></div><div class="kpi"><span>Kelas</span><b>${new Set(act.map(s => s.cls)).size}</b></div><div class="kpi ${sum(A, a => a.out) ? 'warn' : ''}"><span>Tunggakan</span><b>${money(sum(A, a => a.out))}</b></div><div class="kpi"><span>Penerima beasiswa</span><b>${act.filter(s => num(s.schol?.pct) || num(s.schol?.amount)).length}</b></div></div>`;
  if (v === 'fees') return head + seg + `<div class="card"><form data-sch-cfg onsubmit="return false"><table class="table compact"><thead><tr><th>Nama biaya</th><th>Nominal</th><th>Frekuensi</th><th>Bulan (tahunan)</th><th>Kelas (kosong = semua; awalan, pisah koma)</th><th></th></tr></thead><tbody data-fees>
      ${(c.fees.length ? c.fees : [{}]).map(feeRow).join('')}</tbody></table>${w ? `<button type="button" class="btn sm" data-fee-add>${icon('plus', 14)} Biaya</button>` : ''}
      <div class="grid g3">${field('Jatuh tempo tiap bulan (tanggal)', `<input class="input num" type="number" name="dueDay" value="${c.dueDay}">`)}</div>${w ? '<button class="btn primary" data-sch-cfg-save>Simpan</button>' : ''}</form>
      <p class="muted small">Contoh: SPP bulanan Rp 750.000 untuk semua kelas; Uang kegiatan tahunan bulan 07; Uang pangkal sekali untuk siswa baru. Kelas "7, 8" berlaku untuk 7A, 7B, 8A, dst.</p></div>`;
  if (v === 'billing') {
    const L = DB.students.filter(s => studentActiveIn(s, M)).map(s => ({ s, inv: DB.invoices.find(i => i.schoolStudentId === s.id && i.schoolMonth === M), lines: schoolBillLines(s, M) }));
    const todo = L.filter(x => !x.inv && x.s.customerId && sum(x.lines, l => l.rate) > 0);
    return head + seg + kpi + `<div class="filters"><input class="input" type="month" value="${M}" data-sch-m>${w && todo.length ? `<button class="btn primary" data-sch-bill="${M}">Buat ${todo.length} tagihan ${esc(periodName(M))}</button>` : ''}</div>` +
      dataTable([{ h: 'Siswa', f: x => `<b>${esc(x.s.name)}</b><div class="muted small">${esc(x.s.nis || '')} · ${esc(x.s.cls || '')}</div>` }, { h: 'Wali (pelanggan)', f: x => x.s.customerId ? esc(partyName('customer', x.s.customerId)) : '<span class="neg">belum diisi</span>' },
        { h: 'Rincian', f: x => x.lines.map(l => `${esc(l.desc)}: ${money(l.rate)}`).join('<br>') || '<span class="muted">tidak ada biaya</span>' }, { h: 'Total', cls: 'num', f: x => money(sum(x.lines, l => l.rate)) },
        { h: 'Tagihan', f: x => x.inv ? `<a href="#" data-open="invoice" data-id="${x.inv.id}">${esc(x.inv.number)}</a> ${statusPill(docStatus('invoice', x.inv))}` : '—' }], L, { empty: 'Tidak ada siswa aktif pada bulan ini.' });
  }
  if (v === 'arrears') return head + seg + kpi + dataTable([{ h: 'Kelas', f: a => `<b>${esc(a.cls)}</b>` }, { h: 'Siswa', cls: 'num', f: a => a.students }, { h: 'Ditagih', cls: 'num', f: a => money(a.billed) }, { h: 'Tunggakan', cls: 'num', f: a => `<span class="${a.out ? 'neg' : ''}">${money(a.out)}</span>` },
      { h: '% tunggakan', cls: 'num', f: a => ctPct(a.pct) }, { h: 'Siswa menunggak', f: a => a.lateStudents.sort((x, y) => y.amt - x.amt).slice(0, 5).map(x => `${esc(x.s.name)} <span class="muted small">${x.months} bln · ${money(x.amt)}</span>`).join('<br>') + (a.lateStudents.length > 5 ? `<div class="muted small">+${a.lateStudents.length - 5} lainnya</div>` : '') }], A, { empty: 'Belum ada tagihan.' }) +
    `<p class="muted small">Kirim pengingat lewat menu Penagihan (dunning) atau WhatsApp dari halaman pelanggan wali. Tunggakan = tagihan lewat jatuh tempo yang belum lunas.</p>`;
  const cls = params.cls || '', q = (params.q || '').toLowerCase();
  const S = DB.students.filter(s => (!cls || s.cls === cls) && (!q || (s.name + ' ' + (s.nis || '')).toLowerCase().includes(q))).sort((a, b) => String(a.cls).localeCompare(String(b.cls), 'id', { numeric: true }) || a.name.localeCompare(b.name));
  const bal = s => sum(DB.invoices.filter(i => i.schoolStudentId === s.id), i => Math.max(0, invoiceBalance(i)));
  return head + seg + kpi + `<div class="filters" data-filters><select class="input" name="cls"><option value="">Semua kelas</option>${[...new Set(DB.students.map(s => s.cls).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'id', { numeric: true })).map(k => `<option ${k === cls ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select><input class="input" name="q" value="${esc(params.q || '')}" placeholder="Cari nama / NIS">
      ${w ? `<button class="btn primary" data-student>${icon('plus', 16)} Siswa</button><button class="btn" data-student-promote>Naik kelas</button>` : ''}</div>` +
    dataTable([{ h: 'NIS', f: s => esc(s.nis || '') }, { h: 'Nama', f: s => `<a href="#" data-student="${s.id}"><b>${esc(s.name)}</b></a>${s.active === false ? ' <span class="pill st-void">Keluar</span>' : ''}` }, { h: 'Kelas', f: s => esc(s.cls || '') }, { h: 'Wali', f: s => esc(partyName('customer', s.customerId) || '') },
      { h: 'Beasiswa', f: s => num(s.schol?.pct) ? `${num(s.schol.pct)}%` : num(s.schol?.amount) ? money(num(s.schol.amount)) : '' }, { h: 'Saldo tagihan', cls: 'num', f: s => money(bal(s)) }], S, { empty: 'Belum ada siswa.' });
}
const feeRow = (x = {}) => `<tr data-fee><td><input class="input" name="name" value="${esc(x.name || '')}"><input type="hidden" name="id" value="${x.id || ''}"></td><td><input class="input num" type="number" step="any" name="amount" value="${x.amount ?? ''}"></td>
  <td><select class="input" name="freq">${Object.entries(SCHOOL_FREQ).map(([k, l]) => `<option value="${k}" ${k === (x.freq || 'monthly') ? 'selected' : ''}>${l}</option>`).join('')}</select></td><td><input class="input num" name="month" value="${esc(x.month || '')}" placeholder="07"></td>
  <td><input class="input" name="classes" value="${esc(x.classes || '')}"></td><td><button type="button" class="icon-btn" data-row-del>${icon('trash', 14)}</button></td></tr>`;
function openStudent(id) {
  const s = id ? structuredClone(byId('students', id)) : { nis: '', name: '', cls: '', customerId: '', entry: todayISO(), schol: {}, active: true };
  const m = openModal({ title: id ? s.name : 'Siswa baru', size: 'lg', body: `<form data-st onsubmit="return false"><div class="grid g3">
    ${field('NIS', `<input class="input" name="nis" value="${esc(s.nis || '')}">`)}${field('Nama *', `<input class="input" name="name" value="${esc(s.name)}">`)}${field('Kelas *', `<input class="input" name="cls" value="${esc(s.cls || '')}" placeholder="mis. 7A">`)}
    ${field('Orang tua / wali (pelanggan)', `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false && !c.posDefault), s.customerId, { blank: '— buat baru dari nama wali —' })}</select>`)}${field('Nama wali (bila baru)', '<input class="input" name="parent">')}${field('No. HP wali', '<input class="input" name="phone">')}
    ${field('Tanggal masuk', `<input class="input" type="date" name="entry" value="${s.entry || ''}">`)}${field('Tanggal keluar', `<input class="input" type="date" name="exit" value="${s.exit || ''}">`)}<div></div>
    ${field('Beasiswa (%)', `<input class="input num" type="number" step="any" name="sp" value="${num(s.schol?.pct) || ''}">`)}${field('atau nominal / bulan', `<input class="input num" type="number" step="any" name="sa" value="${num(s.schol?.amount) || ''}">`)}${field('Nama beasiswa · berlaku s.d. (bulan)', `<div class="row"><input class="input" name="sn" value="${esc(s.schol?.name || '')}" placeholder="Prestasi"><input class="input" type="month" name="su" value="${esc(s.schol?.until || '')}"></div>`)}
    <label class="check"><input type="checkbox" name="sall" ${s.schol?.allFees ? 'checked' : ''}> Beasiswa berlaku untuk semua biaya (bukan hanya bulanan)</label></div></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-st]', m.el);
  $('[data-ok]', m.el).onclick = async () => {
    const ops = []; let cust = f.customerId.value;
    if (!f.name.value.trim() || !f.cls.value.trim()) return toast('Isi nama dan kelas', 'err');
    if (!cust) { if (!f.parent.value.trim()) return toast('Pilih wali atau isi nama wali baru', 'err'); cust = uid(); ops.push({ coll: 'customers', data: { id: cust, name: f.parent.value.trim(), phone: f.phone.value.trim(), terms: 0, active: true, created: new Date().toISOString() } }); }
    const exit = f.exit.value;
    ops.push({ coll: 'students', data: { ...s, id: id || uid(), nis: f.nis.value.trim(), name: f.name.value.trim(), cls: f.cls.value.trim(), customerId: cust, entry: f.entry.value, exit, active: !exit || exit >= todayISO(),
      schol: { pct: num(f.sp.value), amount: num(f.sa.value), name: f.sn.value.trim(), until: f.su.value, allFees: f.sall.checked } } });
    try { await commitBatch(ops, 'Siswa ' + f.name.value.trim()); m.close(); toast('Siswa disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
/* Naik kelas: angka depan +1 (7A → 8A); kelas terakhir → lulus (keluar) */
async function studentPromote() {
  const m = openModal({ title: 'Naik kelas', body: `<form data-pr onsubmit="return false">${field('Kelas tertinggi (lulus setelahnya)', '<input class="input num" type="number" name="max" value="12">')}${field('Tanggal kelulusan / kenaikan', `<input class="input" type="date" name="date" value="${todayISO()}">`)}<p class="muted small">Kelas berawalan angka dinaikkan satu tingkat (7A → 8A). Siswa di kelas tertinggi ditandai lulus.</p></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Proses</button>' });
  $('[data-ok]', m.el).onclick = async () => {
    const f = $('[data-pr]', m.el), max = num(f.max.value), ops = [];
    for (const s of DB.students.filter(s => s.active !== false)) {
      const mt = String(s.cls || '').match(/^(\d+)(.*)$/); if (!mt) continue;
      ops.push({ coll: 'students', data: +mt[1] >= max ? { ...s, active: false, exit: f.date.value, graduated: true } : { ...s, cls: (+mt[1] + 1) + mt[2], history: [...(s.history || []), { at: f.date.value, from: s.cls }] } });
    }
    if (!ops.length) return toast('Tidak ada kelas berangka', 'err');
    try { await commitBatch(ops, 'Naik kelas'); m.close(); toast(ops.length + ' siswa diproses'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

/* ---------------------------------------------------------
   3. Waralaba (pemberi waralaba)
   --------------------------------------------------------- */
const franOf = id => byId('franchisees', id);
/* Royalti = max(% × penjualan bersih, royalti minimum); dana pemasaran = % × penjualan bersih */
function franCalc(fr, rep) {
  const net = round2(num(rep.gross) - num(rep.returns) - num(rep.discounts));
  const roy = round2(Math.max(net * num(fr.royaltyPct) / 100, num(fr.minRoyalty))), mkt = round2(net * num(fr.mktPct) / 100);
  return { net, roy, mkt, minApplied: num(fr.minRoyalty) > net * num(fr.royaltyPct) / 100 };
}
const franActiveIn = (fr, M) => fr.active !== false && (!fr.start || fr.start.slice(0, 7) <= M) && (!fr.end || fr.end.slice(0, 7) >= M);
function franBillOps(M, alloc = numberAllocator()) {
  const out = [], now = new Date().toISOString(), tr = num(DB.company.taxRate ?? 11);
  for (const rep of DB.outletReports.filter(r => r.month === M && !r.invoiceId)) {
    const fr = franOf(rep.franchiseeId); if (!fr || !fr.customerId) continue;
    const c = franCalc(fr, rep), cu = getCustomer(fr.customerId) || {}, inv = uid(), date = monthEnd(M + '-01'), lines = [];
    if (c.roy) lines.push({ itemId: '', desc: `Royalti ${num(fr.royaltyPct)}% × penjualan bersih ${money(c.net)} · ${periodName(M)}${c.minApplied ? ' (royalti minimum)' : ''}`, qty: 1, rate: c.roy, taxable: true, incAcct: sysAcct('royalty_inc')?.id || '' });
    if (c.mkt) lines.push({ itemId: '', desc: `Dana pemasaran bersama ${num(fr.mktPct)}% · ${periodName(M)}`, qty: 1, rate: c.mkt, taxable: true, incAcct: sysAcct('mkt_fund')?.id || '' });
    if (!lines.length) continue;
    out.push({ coll: 'invoices', data: { id: inv, number: alloc('invoice'), date, dueDate: addDays(date, num(fr.terms) || 14), customerId: fr.customerId, email: cu.email || '', billAddr: cu.address || '', terms: num(fr.terms) || 14, taxRate: tr, discountPct: 0, currency: HOME_CUR, fxRate: 1,
      franchiseeId: fr.id, franMonth: M, memo: `Royalti waralaba ${fr.outlet} ${periodName(M)}`, lines, created: now } });
    out.push({ coll: 'outletReports', data: { ...rep, invoiceId: inv } });
  }
  return out;
}
/* Outlet aktif yang belum mengirim laporan bulan M */
const franMissing = M => DB.franchisees.filter(fr => franActiveIn(fr, M) && !DB.outletReports.some(r => r.franchiseeId === fr.id && r.month === M));
function pageFranchise(params) {
  const head = pageHead('Waralaba', '', 'Untuk pemberi waralaba: daftar outlet terwaralaba, laporan penjualan bulanan, dan tagihan royalti & dana pemasaran otomatis.') + indTabs('#/franchise');
  if (!indOn('franchise')) return head + indGate('franchise');
  const v = ['outlets', 'reports', 'rank'].includes(params.v) ? params.v : 'outlets', w = can('write'), M = params.m || ym(addMonths(todayISO(), -1));
  const seg = `<nav class="seg">${[['outlets', 'Outlet'], ['reports', 'Laporan & tagihan'], ['rank', 'Peringkat outlet']].map(([k, l]) => `<a href="#/franchise?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  const act = DB.franchisees.filter(fr => fr.active !== false), yr = todayISO().slice(0, 4);
  const yrInv = DB.invoices.filter(i => i.franchiseeId && i.date.slice(0, 4) === yr);
  const kpi = `<div class="kpis row"><div class="kpi"><span>Outlet aktif</span><b>${act.length}</b></div><div class="kpi ${franMissing(M).length ? 'warn' : ''}"><span>Belum lapor ${esc(periodName(M))}</span><b>${franMissing(M).length}</b></div>
    <div class="kpi"><span>Royalti ${yr}</span><b>${money(sum(yrInv, i => sum(i.lines.filter(l => l.incAcct === sysAcct('royalty_inc')?.id), l => l.rate)))}</b></div><div class="kpi ${sum(yrInv, i => Math.max(0, invoiceBalance(i))) ? 'warn' : ''}"><span>Piutang royalti</span><b>${money(sum(DB.invoices.filter(i => i.franchiseeId), i => Math.max(0, invoiceBalance(i))))}</b></div></div>`;
  if (v === 'reports') {
    const R = DB.outletReports.filter(r => r.month === M), miss = franMissing(M), pend = R.filter(r => !r.invoiceId);
    return head + seg + kpi + `<div class="filters"><input class="input" type="month" value="${M}" data-fran-m>${w ? `<button class="btn" data-fran-rep="${M}">${icon('plus', 14)} Laporan outlet</button>` : ''}${w && pend.length ? `<button class="btn primary" data-fran-bill="${M}">Buat ${pend.length} tagihan royalti</button>` : ''}</div>` +
      (miss.length ? `<div class="card warn-card">Belum melapor: ${miss.map(fr => `<a href="#" data-fran-rep="${M}" data-fr="${fr.id}">${esc(fr.outlet)}</a>`).join(', ')}</div>` : '') +
      dataTable([{ h: 'Outlet', f: r => `<b>${esc(franOf(r.franchiseeId)?.outlet || '?')}</b>` }, { h: 'Penjualan kotor', cls: 'num', f: r => money(num(r.gross)) }, { h: 'Bersih', cls: 'num', f: r => money(franCalc(franOf(r.franchiseeId) || {}, r).net) },
        { h: 'Royalti', cls: 'num', f: r => { const c = franCalc(franOf(r.franchiseeId) || {}, r); return money(c.roy) + (c.minApplied ? '<div class="muted small">minimum</div>' : ''); } }, { h: 'Dana pemasaran', cls: 'num', f: r => money(franCalc(franOf(r.franchiseeId) || {}, r).mkt) },
        { h: 'Tagihan', f: r => { const i = r.invoiceId && getTxn('invoice', r.invoiceId); return i ? `<a href="#" data-open="invoice" data-id="${i.id}">${esc(i.number)}</a>` : '<span class="muted">belum</span>'; } },
        { h: '', cls: 'right', f: r => w && !r.invoiceId ? `<button class="btn sm link" data-fran-rep="${M}" data-rep="${r.id}">Ubah</button>` : '' }], R, { empty: 'Belum ada laporan outlet untuk bulan ini.' }) +
      `<p class="muted small">Royalti dan dana pemasaran dikenai PPN. Terwaralaba memotong PPh 23 (15% atas royalti) — catat bukti potongnya saat menerima pembayaran. Dana pemasaran dicatat sebagai kewajiban (dana titipan) sampai dibelanjakan untuk promosi bersama.</p>`;
  }
  if (v === 'rank') {
    const from = addMonths(M + '-01', -11).slice(0, 7);
    const rows = act.map(fr => { const R = DB.outletReports.filter(r => r.franchiseeId === fr.id && r.month >= from && r.month <= M); const net = sum(R, r => franCalc(fr, r).net), prev = sum(DB.outletReports.filter(r => r.franchiseeId === fr.id && r.month >= addMonths(from + '-01', -12).slice(0, 7) && r.month < from), r => franCalc(fr, r).net);
      return { fr, net, months: R.length, avg: R.length ? net / R.length : 0, growth: prev ? (net - prev) / prev * 100 : null, roy: sum(R, r => franCalc(fr, r).roy), ar: sum(DB.invoices.filter(i => i.franchiseeId === fr.id), i => Math.max(0, invoiceBalance(i))) }; }).sort((a, b) => b.net - a.net);
    return head + seg + kpi + dataTable([{ h: '#', f: (x, i) => rows.indexOf(x) + 1 }, { h: 'Outlet', f: x => `<b>${esc(x.fr.outlet)}</b><div class="muted small">${esc(x.fr.city || '')}</div>` }, { h: 'Penjualan bersih 12 bln', cls: 'num', f: x => money(x.net) }, { h: 'Rata-rata / bulan', cls: 'num', f: x => money(x.avg) },
      { h: 'Pertumbuhan', cls: 'num', f: x => x.growth == null ? '—' : `<span class="${x.growth < 0 ? 'neg' : 'pos'}">${x.growth >= 0 ? '+' : ''}${ctPct(x.growth)}</span>` }, { h: 'Royalti', cls: 'num', f: x => money(x.roy) }, { h: 'Piutang', cls: 'num', f: x => `<span class="${x.ar ? 'neg' : ''}">${money(x.ar)}</span>` }, { h: 'Bulan lapor', cls: 'num', f: x => x.months }], rows, { empty: 'Belum ada outlet.' });
  }
  return head + seg + kpi + `<div class="filters">${w ? `<button class="btn primary" data-fran>${icon('plus', 16)} Outlet</button>` : ''}</div>` +
    dataTable([{ h: 'Outlet', f: fr => `<a href="#" data-fran="${fr.id}"><b>${esc(fr.outlet)}</b></a><div class="muted small">${esc(fr.city || '')}</div>` }, { h: 'Terwaralaba', f: fr => esc(partyName('customer', fr.customerId) || '') },
      { h: 'Royalti', cls: 'num', f: fr => `${num(fr.royaltyPct)}%${num(fr.minRoyalty) ? `<div class="muted small">min ${money(num(fr.minRoyalty))}</div>` : ''}` }, { h: 'Dana pemasaran', cls: 'num', f: fr => num(fr.mktPct) + '%' },
      { h: 'Kontrak', f: fr => `${fr.start ? fmtDate(fr.start) : ''} – ${fr.end ? fmtDate(fr.end) : ''}${fr.end && daysBetween(todayISO(), fr.end) <= 90 && fr.end >= todayISO() ? ' <span class="pill st-partial">segera berakhir</span>' : ''}` },
      { h: 'Status', f: fr => statusPill(fr.active === false ? { key: 'void', label: 'Nonaktif' } : fr.end && fr.end < todayISO() ? { key: 'closed', label: 'Kontrak berakhir' } : { key: 'open', label: 'Aktif' }) }], DB.franchisees, { empty: 'Belum ada outlet terwaralaba.' }) +
    `<p class="muted small">Sesuai PP 35/2024 tentang waralaba, perjanjian waralaba dan STPW perlu didaftarkan; simpan nomornya di data outlet.</p>`;
}
function openFranchisee(id) {
  const fr = id ? structuredClone(franOf(id)) : { outlet: '', city: '', customerId: '', royaltyPct: 5, mktPct: 2, minRoyalty: 0, terms: 14, start: todayISO(), end: addMonthsKeep(todayISO(), 60), stpw: '', active: true };
  const m = openModal({ title: id ? fr.outlet : 'Outlet terwaralaba baru', size: 'lg', body: `<form data-fr onsubmit="return false"><div class="grid g3">
    ${field('Nama outlet *', `<input class="input" name="outlet" value="${esc(fr.outlet)}">`)}${field('Kota', `<input class="input" name="city" value="${esc(fr.city || '')}">`)}${field('Terwaralaba (pelanggan) *', `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false && !c.posDefault), fr.customerId, { blank: '—' })}</select>`)}
    ${field('Royalti (% penjualan bersih)', `<input class="input num" type="number" step="any" name="royaltyPct" value="${fr.royaltyPct}">`)}${field('Royalti minimum / bulan', `<input class="input num" type="number" step="any" name="minRoyalty" value="${fr.minRoyalty || ''}">`)}${field('Dana pemasaran (%)', `<input class="input num" type="number" step="any" name="mktPct" value="${fr.mktPct}">`)}
    ${field('Mulai kontrak', `<input class="input" type="date" name="start" value="${fr.start || ''}">`)}${field('Akhir kontrak', `<input class="input" type="date" name="end" value="${fr.end || ''}">`)}${field('Termin tagihan (hari)', `<input class="input num" type="number" name="terms" value="${fr.terms || 14}">`)}
    ${field('No. STPW', `<input class="input" name="stpw" value="${esc(fr.stpw || '')}">`)}<label class="check"><input type="checkbox" name="active" ${fr.active !== false ? 'checked' : ''}> Aktif</label></div></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-fr]', m.el);
  $('[data-ok]', m.el).onclick = async () => {
    if (!f.outlet.value.trim() || !f.customerId.value) return toast('Isi nama outlet dan terwaralaba', 'err');
    try { await commitBatch([{ coll: 'franchisees', data: { ...fr, id: id || uid(), outlet: f.outlet.value.trim(), city: f.city.value.trim(), customerId: f.customerId.value, royaltyPct: num(f.royaltyPct.value), minRoyalty: num(f.minRoyalty.value), mktPct: num(f.mktPct.value), start: f.start.value, end: f.end.value, terms: num(f.terms.value), stpw: f.stpw.value.trim(), active: f.active.checked } }], 'Outlet ' + f.outlet.value.trim()); m.close(); toast('Outlet disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openOutletReport(M, repId, frId) {
  const r = repId ? structuredClone(byId('outletReports', repId)) : { franchiseeId: frId || '', month: M, gross: '', returns: '', discounts: '', trx: '', note: '' };
  const frs = DB.franchisees.filter(fr => franActiveIn(fr, M) && (fr.id === r.franchiseeId || !DB.outletReports.some(x => x.franchiseeId === fr.id && x.month === M)));
  if (!frs.length) return toast('Tidak ada outlet aktif yang belum melapor untuk ' + periodName(M) + ' (cek tanggal mulai kontrak)', 'err');
  const m = openModal({ title: 'Laporan penjualan outlet · ' + periodName(M), body: `<form data-or onsubmit="return false"><div class="grid g2">
    ${field('Outlet *', `<select class="input" name="franchiseeId" ${repId ? 'disabled' : ''}>${frs.map(fr => `<option value="${fr.id}" ${fr.id === r.franchiseeId ? 'selected' : ''}>${esc(fr.outlet)}</option>`).join('')}</select>`)}${field('Penjualan kotor *', `<input class="input num" type="number" step="any" name="gross" value="${r.gross}">`)}
    ${field('Retur', `<input class="input num" type="number" step="any" name="returns" value="${r.returns}">`)}${field('Diskon', `<input class="input num" type="number" step="any" name="discounts" value="${r.discounts}">`)}${field('Jumlah transaksi', `<input class="input num" type="number" name="trx" value="${r.trx}">`)}${field('Catatan', `<input class="input" name="note" value="${esc(r.note || '')}">`)}</div>
    <div class="card" data-or-sum></div></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-or]', m.el);
  const read = () => ({ ...r, id: repId || r.id || uid(), franchiseeId: repId ? r.franchiseeId : f.franchiseeId.value, month: M, gross: num(f.gross.value), returns: num(f.returns.value), discounts: num(f.discounts.value), trx: num(f.trx.value), note: f.note.value.trim() });
  const draw = () => { const v = read(), fr = franOf(v.franchiseeId); if (!fr) return; const c = franCalc(fr, v); $('[data-or-sum]', f).innerHTML = `Bersih ${money(c.net)} · royalti <b>${money(c.roy)}</b>${c.minApplied ? ' (minimum)' : ''} · dana pemasaran <b>${money(c.mkt)}</b>`; };
  f.addEventListener('input', draw); draw();
  $('[data-ok]', m.el).onclick = async () => {
    const v = read(); if (!v.franchiseeId || !(v.gross > 0)) return toast('Pilih outlet dan isi penjualan', 'err');
    try { await commitBatch([{ coll: 'outletReports', data: v }], 'Laporan outlet'); m.close(); toast('Laporan disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

/* ---------------------------------------------------------
   Klik & ubah
   --------------------------------------------------------- */
CLICK_EXT.push(
  ['[data-resto-open]', (x, e, { W }) => { e.preventDefault(); return W(() => openRestoOrder(x.dataset.restoOpen || '')); }],
  ['[data-resto-ord]', (x, e, { W }) => { e.preventDefault(); return W(() => openRestoOrder(null, x.dataset.restoOrd)); }],
  ['[data-resto-table]', (x, e, { W }) => W(() => openRestoTable(x.dataset.restoTable || null))],
  ['[data-resto-tables-bulk]', (x, e, { W }) => W(() => restoTablesBulk())],
  ['[data-resto-cfg-save]', (x, e, { W }) => W(async () => { const f = $('[data-resto-cfg]'); try { await saveCompany({ ...DB.company, resto: { ...restoCfg(), svcPct: num(f.svcPct.value), svcTaxable: f.svcTaxable.checked, areas: f.areas.value } }); toast('Pengaturan restoran disimpan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-kds]', (x, e, { W }) => W(async () => {
    const [oid, lid, st] = x.dataset.kds.split(':'), o = structuredClone(byId('restoOrders', oid)), l = o?.lines.find(y => y.id === lid); if (!l) return;
    l.kst = st; l[st === 'ready' ? 'readyAt' : 'servedAt'] = new Date().toISOString();
    try { await restoSaveOrder(o, 'Dapur ' + o.number); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  })],
  ['[data-student]', (x, e, { W }) => { e.preventDefault(); return W(() => openStudent(x.dataset.student || null)); }],
  ['[data-student-promote]', (x, e, { W }) => W(() => studentPromote())],
  ['[data-fee-add]', (x, e, { W }) => W(() => $('[data-fees]').insertAdjacentHTML('beforeend', feeRow()))],
  ['[data-sch-cfg] [data-row-del]', (x) => { x.closest('tr').remove(); return true; }],
  ['[data-sch-cfg-save]', (x, e, { W }) => W(async () => {
    const f = $('[data-sch-cfg]'), fees = $$('[data-fee]', f).map(tr => ({ id: $('[name=id]', tr).value || uid(), name: $('[name=name]', tr).value.trim(), amount: num($('[name=amount]', tr).value), freq: $('[name=freq]', tr).value, month: $('[name=month]', tr).value.trim().padStart(2, '0').slice(-2), classes: $('[name=classes]', tr).value.trim() })).filter(x => x.name && x.amount);
    try { await saveCompany({ ...DB.company, school: { ...schoolCfg(), fees, dueDay: num(f.dueDay.value) || 10 } }); toast('Jenis biaya disimpan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  })],
  ['[data-sch-bill]', (x, e, { W }) => W(async () => {
    const M = x.dataset.schBill, ops = schoolBillOps(M); if (!ops.length) return toast('Tidak ada tagihan baru', 'err');
    if (!await closeGuard(ops.map(o => o.data.date))) return;
    try { await commitBatch(ops, 'Tagihan sekolah ' + M); toast(`${ops.length} tagihan dibuat`); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  })],
  ['[data-fran]', (x, e, { W }) => { e.preventDefault(); return W(() => openFranchisee(x.dataset.fran || null)); }],
  ['[data-fran-rep]', (x, e, { W }) => { e.preventDefault(); return W(() => openOutletReport(x.dataset.franRep, x.dataset.rep || null, x.dataset.fr || '')); }],
  ['[data-fran-bill]', (x, e, { W }) => W(async () => {
    const M = x.dataset.franBill, ops = franBillOps(M); if (!ops.length) return toast('Tidak ada tagihan baru', 'err');
    if (!await closeGuard(ops.filter(o => o.coll === 'invoices').map(o => o.data.date))) return;
    try { await commitBatch(ops, 'Royalti waralaba ' + M); toast(`${ops.filter(o => o.coll === 'invoices').length} tagihan royalti dibuat`); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  })],
);
document.addEventListener('change', e => {
  const t = e.target; if (!t.matches) return;
  if (t.matches('[data-sch-m]')) return setQuery({ m: t.value });
  if (t.matches('[data-fran-m]')) return setQuery({ m: t.value });
});
