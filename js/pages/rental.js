'use strict';
/* =========================================================
   Sewa aset (rental alat, kendaraan, properti) — Batch Y
   Unit sewa = aset tetap yang ditandai "dapat disewakan".
   Alur: pemesanan → serah terima (uang jaminan) → pengembalian (faktur sewa + denda + kerusakan, jaminan dikembalikan/dipotong)
   ========================================================= */
SYS_ACCOUNTS.push(
  ['a2450', '2-2450', 'Uang Jaminan Sewa', 'ocl', 'rent_deposit'],
  ['a4300', '4-4300', 'Pendapatan Sewa', 'income', 'rent_inc'],
);
const RENT_BASIS = { day: ['Harian', 1, 'hari'], week: ['Mingguan', 7, 'minggu'], month: ['Bulanan', 30, 'bulan'] };
const RENT_ST = { booked: ['Dipesan', 'st-open'], out: ['Disewa', 'st-partial'], returned: ['Selesai', 'st-paid'], cancelled: ['Batal', 'st-closed'] };
const rentUnits = () => DB.assets.filter(a => a.rentable && !a.disposed);
const rentNo = () => 'RNT-' + (1001 + DB.rentals.reduce((m, r) => Math.max(m, +(String(r.number || '').match(/(\d+)$/) || [0, 0])[1] - 1000), 0));
const rentDays = (a, b) => Math.max(1, daysBetween(a, b));
const rentPeriods = (start, end, basis) => Math.max(1, Math.ceil(rentDays(start, end) / RENT_BASIS[basis || 'day'][1]));
const rentBase = r => rp0(rentPeriods(r.start, r.end, r.basis) * num(r.rate));
const rentLateDays = (r, ret) => Math.max(0, daysBetween(r.end, ret || todayISO()));
const rentLateFee = (r, ret) => rp0(rentLateDays(r, ret) * num(r.lateFee));
/* rentang hari yang ditempati: [mulai, akhir) */
function rentSpan(r, T = todayISO()) {
  const s = r.checkoutDate || r.start;
  const e = r.status === 'returned' ? r.returnDate : r.status === 'out' ? (r.end > T ? r.end : addDays(T, 1)) : r.end;
  return [s, e > s ? e : addDays(s, 1)];
}
function rentConflicts(assetId, start, end, exceptId) {
  return DB.rentals.filter(r => r.assetId === assetId && r.id !== exceptId && ['booked', 'out'].includes(r.status)).filter(r => { const [s, e] = rentSpan(r); return s < end && start < e; });
}
function rentUtil(assetId, from, to) {
  // from..to inklusif
  const end = addDays(to, 1), total = daysBetween(from, end);
  let used = 0;
  for (const r of DB.rentals.filter(x => x.assetId === assetId && x.status !== 'cancelled' && x.status !== 'booked')) {
    const [s, e] = rentSpan(r), a = s > from ? s : from, b = e < end ? e : end;
    if (b > a) used += daysBetween(a, b);
  }
  const rev = sum(DB.invoices.filter(i => i.rentalAssetId === assetId && i.date >= from && i.date <= to), i => salesTotals(i).dpp * fx(i));
  return { used: Math.min(used, total), total, pct: total ? Math.min(used, total) / total * 100 : 0, rev };
}
const rentOverdue = (T = todayISO()) => DB.rentals.filter(r => r.status === 'out' && r.end < T);

function pageRentals(params) {
  const v = params.v || 'list', w = can('write'), T = todayISO();
  const seg = `<nav class="seg">${[['list', 'Pemesanan'], ['cal', 'Jadwal'], ['units', 'Unit sewa'], ['util', 'Utilisasi']].map(([k, l]) => `<a href="#/rentals?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  const units = rentUnits(), act = DB.rentals.filter(r => r.status === 'out'), od = rentOverdue(T);
  const head = pageHead('Sewa Aset', w && units.length ? `<button class="btn primary" data-rent-new>${icon('plus', 16)} Pemesanan sewa</button>` : '', 'Sewakan alat, kendaraan, atau ruang: jadwal pemesanan tanpa bentrok, uang jaminan, denda keterlambatan, biaya kerusakan, dan utilisasi per unit.') + tabs(SALES_TABS, '#/rentals') + seg +
    `<div class="kpis row"><div class="kpi"><span>Unit sewa</span><b>${units.length}</b></div><div class="kpi"><span>Sedang disewa</span><b>${act.length}</b></div>
      <div class="kpi ${od.length ? 'warn' : ''}"><span>Terlambat kembali</span><b>${od.length}</b></div><div class="kpi"><span>Uang jaminan dipegang</span><b>${money(acctBalanceOf('rent_deposit'))}</b></div></div>`;
  if (v === 'units') return head + rentUnitsView(w);
  if (!units.length) return head + `<div class="empty">Belum ada unit sewa. Tandai aset tetap sebagai unit sewa di tab <a href="#/rentals?v=units">Unit sewa</a>.</div>`;
  if (v === 'cal') return head + rentCalendar(params.from || T, w);
  if (v === 'util') return head + rentUtilView(params.m || ym(T));
  const f = params.f || 'open', list = DB.rentals.filter(r => f === 'all' || (f === 'open' ? ['booked', 'out'].includes(r.status) : r.status === f)).sort((a, b) => a.start.localeCompare(b.start));
  return head + `<nav class="seg sm">${[['open', 'Aktif'], ['returned', 'Selesai'], ['cancelled', 'Batal'], ['all', 'Semua']].map(([k, l]) => `<a href="#/rentals?f=${k}" class="${f === k ? 'active' : ''}">${l}</a>`).join('')}</nav>` +
    dataTable([
      { h: 'No.', f: r => `<b>${esc(r.number)}</b>` }, { h: 'Pelanggan', f: r => esc(partyName('customer', r.customerId)) }, { h: 'Unit', f: r => esc(byId('assets', r.assetId)?.name || '—') },
      { h: 'Periode', f: r => `${fmtDate(r.start)} – <span class="${r.status === 'out' && r.end < T ? 'neg' : ''}">${fmtDate(r.end)}</span><div class="muted small">${rentPeriods(r.start, r.end, r.basis)} ${RENT_BASIS[r.basis][2]} × ${money(num(r.rate))}</div>` },
      { h: 'Sewa', cls: 'num', f: r => money(r.status === 'returned' ? r.charged ?? rentBase(r) : rentBase(r)) }, { h: 'Jaminan', cls: 'num', f: r => num(r.deposit) ? money(num(r.deposit)) + (r.depositHeld ? '' : '<div class="muted small">belum diterima</div>') : '—' },
      { h: 'Status', f: r => `<span class="pill ${RENT_ST[r.status][1]}">${RENT_ST[r.status][0]}</span>${r.status === 'out' && r.end < T ? `<div class="neg small">terlambat ${rentLateDays(r)} hari</div>` : ''}${r.invoiceId ? `<div class="small"><a href="#/invoice/${r.invoiceId}">${esc(byId('invoices', r.invoiceId)?.number || 'faktur')}</a></div>` : ''}` },
      { h: '', cls: 'right', f: r => !w ? '' : r.status === 'booked' ? `<button class="btn sm link" data-rent-out="${r.id}">Serah terima</button><button class="btn sm link" data-rent-edit="${r.id}">Ubah</button><button class="btn sm link danger-text" data-rent-cancel="${r.id}">Batal</button>` : r.status === 'out' ? `<button class="btn sm link" data-rent-ret="${r.id}">Pengembalian</button><button class="btn sm link" data-rent-ext="${r.id}">Perpanjang</button>` : '' },
    ], list, { empty: 'Belum ada pemesanan.' });
}
function acctBalanceOf(sys) { const a = sysAcct(sys); return a ? balancesMap(null, todayISO())[a.id] || 0 : 0; }

function rentUnitsView(w) {
  const list = DB.assets.filter(a => !a.disposed);
  if (!list.length) return '<div class="empty">Belum ada aset tetap. Tambahkan di <a href="#/assets">Aset Tetap</a> lalu tandai sebagai unit sewa.</div>';
  return dataTable([
    { h: 'Aset', f: a => `<b>${esc(a.name)}</b><div class="muted small">${esc(a.code || '')}</div>` }, { h: 'Disewakan', f: a => a.rentable ? '<span class="pill st-paid">Ya</span>' : '<span class="muted">Tidak</span>' },
    { h: 'Tarif', f: a => a.rentable ? Object.entries(RENT_BASIS).filter(([k]) => num(a.rentRates?.[k])).map(([k, b]) => `${money(num(a.rentRates[k]))}/${b[2]}`).join(' · ') : '' },
    { h: 'Jaminan', cls: 'num', f: a => a.rentable && num(a.rentDeposit) ? money(num(a.rentDeposit)) : '' }, { h: 'Denda/hari', cls: 'num', f: a => a.rentable && num(a.rentLate) ? money(num(a.rentLate)) : '' },
    { h: 'Utilisasi 30 hari', cls: 'num', f: a => a.rentable ? _nf.format(Math.round(rentUtil(a.id, addDays(todayISO(), -29), todayISO()).pct)) + '%' : '' },
    { h: '', cls: 'right', f: a => w ? `<button class="btn sm link" data-rent-unit="${a.id}">Atur sewa</button>` : '' },
  ], list);
}
function openRentUnit(id) {
  const a = byId('assets', id); if (!a) return;
  const r = a.rentRates || {};
  const m = openModal({ title: 'Unit sewa: ' + esc(a.name), body: `<form data-ru-f class="grid g2">
      <label class="chk span2"><input type="checkbox" name="rentable" ${a.rentable ? 'checked' : ''}> Aset ini dapat disewakan</label>
      ${field('Tarif harian', `<input class="input num" type="number" name="day" value="${num(r.day) || ''}">`)}${field('Tarif mingguan', `<input class="input num" type="number" name="week" value="${num(r.week) || ''}">`)}
      ${field('Tarif bulanan', `<input class="input num" type="number" name="month" value="${num(r.month) || ''}">`)}${field('Uang jaminan standar', `<input class="input num" type="number" name="dep" value="${num(a.rentDeposit) || ''}">`)}
      ${field('Denda keterlambatan per hari', `<input class="input num" type="number" name="late" value="${num(a.rentLate) || ''}">`)}</form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ru-ok>Simpan</button>' });
  const f = $('[data-ru-f]', m.el);
  $('[data-ru-ok]', m.el).onclick = async () => {
    const rates = { day: rp0(f.day.value), week: rp0(f.week.value), month: rp0(f.month.value) };
    if (f.rentable.checked && !rates.day && !rates.week && !rates.month) return toast('Isi minimal satu tarif', 'err');
    try { await putRecord('assets', { ...a, rentable: f.rentable.checked, rentRates: rates, rentDeposit: rp0(f.dep.value), rentLate: rp0(f.late.value) }); toast('Unit sewa disimpan'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

function rentCalendar(from, w) {
  const days = 28, T = todayISO(), dates = Array.from({ length: days }, (_, i) => addDays(from, i));
  const nav = `<div class="actions"><a class="btn sm" href="#/rentals?v=cal&from=${addDays(from, -14)}">‹ 2 minggu</a><a class="btn sm" href="#/rentals?v=cal">Hari ini</a><a class="btn sm" href="#/rentals?v=cal&from=${addDays(from, 14)}">2 minggu ›</a>
    <span class="muted small"><span class="rent-key rc-booked"></span> dipesan <span class="rent-key rc-out"></span> disewa <span class="rent-key rc-late"></span> terlambat</span></div>`;
  const rows = rentUnits().map(u => {
    const rs = DB.rentals.filter(r => r.assetId === u.id && ['booked', 'out', 'returned'].includes(r.status));
    const cells = dates.map(d => {
      const r = rs.find(x => { const [s, e] = rentSpan(x, T); return s <= d && d < e; });
      if (!r) return `<td class="rcell ${d === T ? 'rc-today' : ''}" ${w ? `data-rent-at="${u.id}:${d}"` : ''}></td>`;
      const cls = r.status === 'out' && d >= r.end ? 'rc-late' : r.status === 'booked' ? 'rc-booked' : 'rc-out';
      return `<td class="rcell ${cls} ${d === T ? 'rc-today' : ''}" title="${esc(r.number + ' · ' + partyName('customer', r.customerId))}"></td>`;
    }).join('');
    return `<tr><th class="rc-unit">${esc(u.name)}</th>${cells}</tr>`;
  }).join('');
  return nav + `<div class="table-wrap"><table class="rent-cal"><thead><tr><th></th>${dates.map(d => `<th class="${d === T ? 'rc-today' : ''} ${[0, 6].includes(parseISO(d).getDay()) ? 'muted' : ''}">${+d.slice(8)}<div class="small">${MONTHS[+d.slice(5, 7) - 1].slice(0, 3)}</div></th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>` +
    (w ? '<p class="muted small">Klik sel kosong untuk membuat pemesanan mulai tanggal itu.</p>' : '');
}

function rentUtilView(month) {
  const from = month + '-01', to = addDays(addMonthsKeep(from, 1), -1);
  const rows = rentUnits().map(u => ({ u, ...rentUtil(u.id, from, to) }));
  afterRender(root => { const f = $('[data-ru-m]', root); if (f) f.m.onchange = () => { location.hash = '#/rentals?v=util&m=' + f.m.value; }; });
  return `<form class="actions" data-ru-m onsubmit="return false"><label class="field"><span>Bulan</span><input class="input" type="month" name="m" value="${month}"></label></form>` +
    dataTable([{ h: 'Unit', f: x => `<b>${esc(x.u.name)}</b>` }, { h: 'Hari tersewa', cls: 'num', f: x => `${x.used} / ${x.total}` },
      { h: 'Utilisasi', f: x => `<div class="bar-cell"><div class="bar-fill" style="width:${Math.round(x.pct)}%"></div><span>${_nf.format(Math.round(x.pct))}%</span></div>` },
      { h: 'Pendapatan sewa', cls: 'num', f: x => money(x.rev) }, { h: 'Per hari tersedia', cls: 'num', f: x => money(x.total ? x.rev / x.total : 0) },
      { h: 'Nilai buku', cls: 'num', f: x => money(assetStatus(x.u).book) }, { h: 'Imbal bulanan', cls: 'num', f: x => { const b = assetStatus(x.u).book; return b ? _nf.format(Math.round(x.rev / b * 1000) / 10) + '%' : '—'; } }],
    rows, { foot: rows.length ? `<tr><th>Total</th><th class="num">${sum(rows, x => x.used)} / ${sum(rows, x => x.total)}</th><th>${_nf.format(Math.round(sum(rows, x => x.used) / Math.max(1, sum(rows, x => x.total)) * 100))}%</th><th class="num">${money(sum(rows, x => x.rev))}</th><th></th><th></th><th></th></tr>` : '' }) +
    '<p class="muted small">Utilisasi = hari unit berada di tangan penyewa ÷ hari dalam bulan. Pendapatan dari faktur sewa (DPP) bertanggal bulan ini.</p>';
}

function openRental(id, preset = {}) {
  const src = id ? byId('rentals', id) : null, T = todayISO();
  const u0 = byId('assets', src?.assetId || preset.assetId) || rentUnits()[0];
  const r = src ? { ...src } : { customerId: '', assetId: u0?.id || '', start: preset.start || T, end: addDays(preset.start || T, 1), basis: 'day', rate: num(u0?.rentRates?.day), deposit: num(u0?.rentDeposit), lateFee: num(u0?.rentLate), taxRate: 0, memo: '' };
  const m = openModal({ title: src ? 'Ubah pemesanan ' + esc(src.number) : 'Pemesanan sewa', body: `<form data-rt-f class="grid g2">
      ${field('Pelanggan *', `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), r.customerId, { blank: '— pilih —' })}</select>`)}
      ${field('Unit *', `<select class="input" name="assetId">${options(rentUnits(), r.assetId)}</select>`)}
      ${field('Mulai', `<input class="input" type="date" name="start" value="${r.start}">`)}${field('Rencana kembali', `<input class="input" type="date" name="end" value="${r.end}">`)}
      ${field('Dasar tarif', `<select class="input" name="basis">${Object.entries(RENT_BASIS).map(([k, b]) => `<option value="${k}" ${r.basis === k ? 'selected' : ''}>${b[0]}</option>`).join('')}</select>`)}${field('Tarif per periode', `<input class="input num" type="number" name="rate" value="${r.rate}">`)}
      ${field('Uang jaminan', `<input class="input num" type="number" name="deposit" value="${r.deposit}">`)}${field('Denda terlambat / hari', `<input class="input num" type="number" name="lateFee" value="${r.lateFee}">`)}
      ${field('PPN %', `<input class="input num" type="number" step="any" name="taxRate" value="${r.taxRate}">`)}${field('Catatan', `<input class="input" name="memo" value="${esc(r.memo || '')}">`)}
      <div class="span2" data-rt-sum></div></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-rt-ok>Simpan</button>' });
  const f = $('[data-rt-f]', m.el), box = $('[data-rt-sum]', m.el);
  const unitRate = () => { const u = byId('assets', f.assetId.value); return num(u?.rentRates?.[f.basis.value]); };
  const upd = () => {
    const x = { start: f.start.value, end: f.end.value, basis: f.basis.value, rate: num(f.rate.value) };
    if (!x.start || !x.end || x.end <= x.start) { box.innerHTML = '<span class="neg">Tanggal kembali harus setelah tanggal mulai.</span>'; return; }
    const c = rentConflicts(f.assetId.value, x.start, x.end, src?.id);
    box.innerHTML = `${rentPeriods(x.start, x.end, x.basis)} ${RENT_BASIS[x.basis][2]} × ${money(x.rate)} = <b>${money(rentBase(x))}</b>${num(f.taxRate.value) ? ' + PPN' : ''}` +
      (c.length ? `<div class="alert warn">Bentrok dengan ${c.map(z => esc(z.number) + ' (' + fmtDate(z.start) + '–' + fmtDate(z.end) + ')').join(', ')}</div>` : '');
  };
  f.assetId.onchange = () => { const u = byId('assets', f.assetId.value); f.rate.value = unitRate() || f.rate.value; f.deposit.value = num(u?.rentDeposit); f.lateFee.value = num(u?.rentLate); upd(); };
  f.basis.onchange = () => { const v = unitRate(); if (v) f.rate.value = v; upd(); };
  f.oninput = upd; upd();
  $('[data-rt-ok]', m.el).onclick = async () => {
    const d = { ...(src || { id: uid(), number: rentNo(), status: 'booked', created: new Date().toISOString() }), customerId: f.customerId.value, assetId: f.assetId.value, start: f.start.value, end: f.end.value, basis: f.basis.value,
      rate: rp0(f.rate.value), deposit: rp0(f.deposit.value), lateFee: rp0(f.lateFee.value), taxRate: num(f.taxRate.value), memo: f.memo.value.trim() };
    if (!d.customerId || !d.assetId) return toast('Pilih pelanggan dan unit', 'err');
    if (!(d.end > d.start)) return toast('Tanggal kembali harus setelah tanggal mulai', 'err');
    if (!(d.rate > 0)) return toast('Isi tarif sewa', 'err');
    const c = rentConflicts(d.assetId, d.start, d.end, d.id);
    if (c.length) return toast(`Unit sudah dipesan pada ${c.map(z => z.number).join(', ')}`, 'err');
    try { await putRecord('rentals', d); toast(src ? 'Pemesanan diperbarui' : `Pemesanan ${d.number} dibuat`); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

function rentCheckout(id) {
  const r = byId('rentals', id); if (!r) return;
  const m = openModal({ title: 'Serah terima ' + esc(r.number), body: `<form data-ro-f class="grid g2">
      ${field('Tanggal serah terima', `<input class="input" type="date" name="date" value="${todayISO() < r.start ? r.start : todayISO()}">`)}${field('Kondisi unit', `<input class="input" name="cond" placeholder="mis. lengkap, BBM penuh, km 12.345">`)}
      ${field('Uang jaminan diterima', `<input class="input num" type="number" name="dep" value="${num(r.deposit)}">`)}${field('Diterima di', acctSel('acct', firstBank(), a => a.type === 'bank'))}</form>
      <p class="muted small">Uang jaminan dicatat sebagai liabilitas (Uang Jaminan Sewa), bukan pendapatan.</p>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ro-ok>Catat serah terima</button>' });
  const f = $('[data-ro-f]', m.el);
  $('[data-ro-ok]', m.el).onclick = async () => {
    const date = f.date.value, dep = rp0(f.dep.value), now = new Date().toISOString();
    if (!await closeGuard([date])) return;
    const ops = [{ coll: 'rentals', data: { ...r, status: 'out', checkoutDate: date, outCond: f.cond.value.trim(), deposit: dep, depositHeld: dep > 0, depositAcct: f.acct.value } }];
    if (dep > 0) ops.push({ coll: 'journals', data: { id: uid(), number: nextNumber('journal'), date, memo: `Uang jaminan sewa ${r.number} — ${partyName('customer', r.customerId)}`, rentalId: r.id, created: now, lines: [
      { acct: f.acct.value, debit: dep, credit: 0, desc: 'Uang jaminan diterima' }, { acct: sysAcct('rent_deposit').id, debit: 0, credit: dep, desc: 'Uang jaminan ' + r.number }] } });
    try { await commitBatch(ops, 'Serah terima sewa'); toast('Unit diserahkan'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

async function rentExtend(id) {
  const r = byId('rentals', id); if (!r) return;
  const v = await promptDialog(`Perpanjang ${esc(r.number)} sampai tanggal:`, { title: 'Perpanjang sewa', type: 'date', value: addDays(r.end, RENT_BASIS[r.basis][1]), okText: 'Perpanjang' });
  if (!v) return; if (v <= r.end) return toast('Tanggal harus setelah rencana kembali saat ini', 'err');
  const c = rentConflicts(r.assetId, r.end, v, r.id); if (c.length) return toast(`Bentrok dengan pemesanan ${c.map(z => z.number).join(', ')}`, 'err');
  try { await putRecord('rentals', { ...r, end: v, extended: [...(r.extended || []), { from: r.end, to: v, at: todayISO() }] }); toast('Sewa diperpanjang'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
}

/* Hitung tagihan pengembalian (dipakai juga oleh uji) */
function rentSettlement(r, { date, damage = 0, depositMode = 'apply' }) {
  const base = rentBase(r), lateDays = rentLateDays(r, date), late = rentLateFee(r, date), dmg = rp0(damage);
  const dpp = base + late + dmg, tax = rp0((base + late) * num(r.taxRate) / 100), total = dpp + tax;
  const held = r.depositHeld ? num(r.deposit) : 0, applied = depositMode === 'apply' ? Math.min(held, total) : 0;
  return { base, lateDays, late, damage: dmg, tax, total, held, applied, refund: held - applied, due: total - applied };
}
function rentReturnOps(r, { date, damage = 0, depositMode = 'apply', cond = '', refundAcct }, alloc = numberAllocator()) {
  const s = rentSettlement(r, { date, damage, depositMode }), now = new Date().toISOString(), c = getCustomer(r.customerId) || {}, inc = sysAcct('rent_inc').id, RD = sysAcct('rent_deposit').id, u = byId('assets', r.assetId);
  const P = rentPeriods(r.start, r.end, r.basis), ops = [];
  const lines = [{ itemId: '', desc: `Sewa ${u?.name || ''} ${fmtDate(r.start)}–${fmtDate(r.end)} (${P} ${RENT_BASIS[r.basis][2]})`, qty: P, rate: num(r.rate), taxable: true, incAcct: inc }];
  if (s.late) lines.push({ itemId: '', desc: `Denda keterlambatan ${s.lateDays} hari`, qty: s.lateDays, rate: num(r.lateFee), taxable: true, incAcct: inc });
  if (s.damage) lines.push({ itemId: '', desc: 'Biaya kerusakan / kehilangan' + (cond ? ': ' + cond : ''), qty: 1, rate: s.damage, taxable: false, incAcct: inc });
  const inv = { id: uid(), number: alloc('invoice'), date, dueDate: addDays(date, 7), customerId: r.customerId, email: c.email || '', billAddr: c.address || '', terms: 7, taxRate: num(r.taxRate), discountPct: 0, currency: HOME_CUR, fxRate: 1,
    rentalId: r.id, rentalAssetId: r.assetId, memo: `Sewa ${r.number}`, lines, created: now };
  ops.push({ coll: 'invoices', data: inv });
  if (s.applied > 0) ops.push({ coll: 'payments', data: { id: uid(), number: alloc('payment'), customerId: r.customerId, date, depositAcct: RD, amount: s.applied, applied: [{ docId: inv.id, amount: s.applied }], memo: `Potong uang jaminan ${r.number}`, rentalId: r.id, created: now } });
  if (s.refund > 0) ops.push({ coll: 'journals', data: { id: uid(), number: alloc('journal'), date, memo: `Pengembalian uang jaminan ${r.number}`, rentalId: r.id, created: now, lines: [
    { acct: RD, debit: s.refund, credit: 0, desc: 'Uang jaminan dikembalikan' }, { acct: refundAcct || r.depositAcct || firstBank(), debit: 0, credit: s.refund, desc: 'Pengembalian jaminan ' + r.number }] } });
  ops.push({ coll: 'rentals', data: { ...r, status: 'returned', returnDate: date, retCond: cond, damage: s.damage, lateDays: s.lateDays, charged: s.total, invoiceId: inv.id, depositHeld: false, depositApplied: s.applied, depositRefunded: s.refund } });
  return { ops, s, inv };
}
function rentReturn(id) {
  const r = byId('rentals', id); if (!r) return;
  const m = openModal({ title: 'Pengembalian ' + esc(r.number), body: `<form data-rr-f class="grid g2">
      ${field('Tanggal kembali', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Kondisi saat kembali', `<input class="input" name="cond" placeholder="mis. baret di pintu kiri">`)}
      ${field('Biaya kerusakan / kehilangan', `<input class="input num" type="number" name="damage" value="0">`)}
      ${field('Uang jaminan', `<select class="input" name="mode" ${r.depositHeld ? '' : 'disabled'}><option value="apply">Potong untuk faktur, sisa dikembalikan</option><option value="refund">Kembalikan penuh (faktur ditagih terpisah)</option></select>`)}
      ${field('Pengembalian dari rekening', acctSel('acct', r.depositAcct || firstBank(), a => a.type === 'bank'))}
      <div class="span2" data-rr-sum></div></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-rr-ok>Catat pengembalian &amp; buat faktur</button>' });
  const f = $('[data-rr-f]', m.el), box = $('[data-rr-sum]', m.el);
  const opt = () => ({ date: f.date.value, damage: num(f.damage.value), depositMode: f.mode.value, cond: f.cond.value.trim(), refundAcct: f.acct.value });
  const upd = () => { const s = rentSettlement(r, opt()); box.innerHTML = `<table class="mini"><tr><td>Sewa</td><td class="num">${money(s.base)}</td></tr>${s.late ? `<tr><td>Denda ${s.lateDays} hari</td><td class="num">${money(s.late)}</td></tr>` : ''}${s.damage ? `<tr><td>Kerusakan</td><td class="num">${money(s.damage)}</td></tr>` : ''}${s.tax ? `<tr><td>PPN</td><td class="num">${money(s.tax)}</td></tr>` : ''}
      <tr><th>Total faktur</th><th class="num">${money(s.total)}</th></tr>${s.held ? `<tr><td>Dipotong dari jaminan</td><td class="num">−${money(s.applied)}</td></tr><tr><td>Jaminan dikembalikan</td><td class="num">${money(s.refund)}</td></tr>` : ''}<tr><th>Sisa ditagih</th><th class="num">${money(s.due)}</th></tr></table>`; };
  f.oninput = upd; f.onchange = upd; upd();
  $('[data-rr-ok]', m.el).onclick = async () => {
    const o = opt(); if (!o.date) return toast('Isi tanggal', 'err');
    if (!await closeGuard([o.date])) return;
    const { ops, s, inv } = rentReturnOps(r, o);
    try { await commitBatch(ops, 'Pengembalian sewa ' + r.number); toast(`Faktur ${inv.number} dibuat${s.refund ? `, jaminan ${money(s.refund)} dikembalikan` : ''}`); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

/* ---------- Rute, klik, tugas ---------- */
SALES_TABS.splice(SALES_TABS.findIndex(t => t[0] === '#/contracts') + 1, 0, ['#/rentals', 'Sewa aset']);
CLICK_EXT.push(
  ['[data-rent-new]', (x, e, { W }) => W(() => openRental(null))], ['[data-rent-edit]', (x, e, { W }) => W(() => openRental(x.dataset.rentEdit))],
  ['[data-rent-at]', (x, e, { W }) => W(() => { const [assetId, start] = x.dataset.rentAt.split(':'); openRental(null, { assetId, start }); })],
  ['[data-rent-unit]', (x, e, { W }) => W(() => openRentUnit(x.dataset.rentUnit))], ['[data-rent-out]', (x, e, { W }) => W(() => rentCheckout(x.dataset.rentOut))],
  ['[data-rent-ret]', (x, e, { W }) => W(() => rentReturn(x.dataset.rentRet))], ['[data-rent-ext]', (x, e, { W }) => W(() => rentExtend(x.dataset.rentExt))],
  ['[data-rent-cancel]', (x, e, { W }) => W(async () => { const r = byId('rentals', x.dataset.rentCancel); if (!r || !await confirmDialog(`Batalkan pemesanan ${esc(r.number)}?`, { okText: 'Batalkan', danger: true })) return; try { await putRecord('rentals', { ...r, status: 'cancelled', cancelledAt: todayISO() }); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
);
{ const prev = typeof extraTodos === 'function' ? extraTodos : () => [];
  extraTodos = function () {
    const items = prev(), T = todayISO(), od = rentOverdue(T), pick = (DB.rentals || []).filter(r => r.status === 'booked' && r.start <= T);
    if (od.length) items.push(`${icon('box', 16)} <span><b>${od.length} unit sewa</b> terlambat dikembalikan</span><a class="btn sm" href="#/rentals">Lihat</a>`);
    if (pick.length) items.push(`${icon('box', 16)} <span><b>${pick.length} pemesanan sewa</b> dijadwalkan diambil hari ini</span><a class="btn sm" href="#/rentals">Lihat</a>`);
    return items;
  };
}
