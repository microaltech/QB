'use strict';
/* =========================================================
   Batch AN — Logistik & distribusi
   1. Armada: kendaraan & pengemudi, perjalanan (surat jalan) dengan uang jalan, BBM, tol; biaya per km;
      pengingat KIR, STNK, pajak & servis berkala
   2. Sales kanvas (motoris): muat stok ke gudang mobil, penjualan di jalan, tutup rute (retur stok,
      selisih), setoran kas harian
   3. Lokasi rak/bin per gudang & daftar ambil (picking list) gabungan per pesanan, urut jalur gudang
   ========================================================= */
SYS_ACCOUNTS.push(
  ['a1105', '1-1105', 'Kas Sales Kanvas', 'bank', 'van_cash'],
  ['a1195', '1-1195', 'Uang Jalan Pengemudi', 'oca', 'trip_adv'],
  ['a6840', '6-6840', 'Beban BBM Kendaraan', 'expense', 'fuel'],
  ['a6850', '6-6850', 'Beban Tol & Parkir', 'expense', 'toll'],
  ['a6860', '6-6860', 'Beban Perjalanan Lainnya', 'expense', 'trip_other'],
  ['a6870', '6-6870', 'Beban Servis & Perawatan Kendaraan', 'expense', 'veh_maint'],
);
INV_TABS.push(['#/fleet', 'Armada'], ['#/canvas', 'Sales kanvas'], ['#/picking', 'Rak & picking']);

/* ---------------------------------------------------------
   1. Armada
   --------------------------------------------------------- */
/* Nomor dokumen lokal: awalan + (angka terbesar + 1) */
const lgNo = (coll, pre) => pre + String(Math.max(0, ...DB[coll].map(d => +(String(d.number || '').match(/(\d+)$/) || [0, 0])[1])) + 1).padStart(4, '0');
const TRIP_COST = { fuel: ['BBM', 'fuel'], toll: ['Tol & parkir', 'toll'], other: ['Lainnya (makan, bongkar muat, retribusi)', 'trip_other'] };
const empName = id => DB.employees.find(e => e.id === id)?.name || '';
const vehName = id => { const v = byId('vehicles', id); return v ? `${v.plate}${v.name ? ' · ' + v.name : ''}` : ''; };
/* Odometer terakhir: km awal, akhir perjalanan, atau catatan servis */
function vehOdo(v) { return Math.max(num(v.kmStart), ...DB.trips.filter(t => t.vehicleId === v.id).map(t => num(t.kmEnd)), ...DB.vehicleLogs.filter(l => l.vehicleId === v.id).map(l => num(l.km))); }
function vehLastSvc(v) { return DB.vehicleLogs.filter(l => l.vehicleId === v.id && l.kind === 'service').sort((a, b) => b.date.localeCompare(a.date))[0] || null; }
/* Pengingat: dokumen jatuh tempo ≤ 30 hari, servis berdasarkan km (≤ 500 km lagi) atau bulan */
function vehReminders(asOf = todayISO(), days = 30) {
  const out = [];
  for (const v of DB.vehicles.filter(v => v.active !== false)) {
    for (const [k, l] of [['kirDue', 'Uji KIR'], ['stnkDue', 'Perpanjangan STNK (5 tahunan)'], ['taxDue', 'Pajak kendaraan (PKB) tahunan'], ['insDue', 'Asuransi kendaraan']]) if (v[k] && daysBetween(asOf, v[k]) <= days) out.push({ v, kind: k, label: l, due: v[k], late: v[k] < asOf });
    const last = vehLastSvc(v), odo = vehOdo(v), baseKm = last ? num(last.km) : num(v.kmStart), baseDate = last ? last.date : v.since || '';
    if (num(v.svcKm)) { const next = baseKm + num(v.svcKm); if (odo >= next - 500) out.push({ v, kind: 'svcKm', label: `Servis berkala (setiap ${_nf.format(num(v.svcKm))} km)`, due: null, km: next, odo, late: odo >= next }); }
    if (num(v.svcMonths) && baseDate) { const d = addMonthsKeep(baseDate, num(v.svcMonths)); if (daysBetween(asOf, d) <= days) out.push({ v, kind: 'svcDate', label: `Servis berkala (setiap ${num(v.svcMonths)} bulan)`, due: d, late: d < asOf }); }
  }
  return out.sort((a, b) => (b.late - a.late) || String(a.due || '9999').localeCompare(String(b.due || '9999')));
}
const tripKm = t => Math.max(0, num(t.kmEnd) - num(t.kmStart));
const tripCost = t => round2(sum(t.costs || [], c => num(c.amount)));
/* Statistik per kendaraan dalam periode */
function fleetStats(from, to) {
  return DB.vehicles.map(v => {
    const T = DB.trips.filter(t => t.vehicleId === v.id && t.date >= from && t.date <= to), L = DB.vehicleLogs.filter(l => l.vehicleId === v.id && l.date >= from && l.date <= to);
    const km = sum(T, tripKm), fuel = round2(sum(T, t => sum((t.costs || []).filter(c => c.kind === 'fuel'), c => num(c.amount))) + sum(L.filter(l => l.kind === 'fuel'), l => num(l.cost)));
    const liters = sum(T, t => sum((t.costs || []).filter(c => c.kind === 'fuel'), c => num(c.liters))) + sum(L.filter(l => l.kind === 'fuel'), l => num(l.liters));
    const trip = round2(sum(T, tripCost)), maint = round2(sum(L.filter(l => l.kind !== 'fuel'), l => num(l.cost))), total = round2(trip + sum(L, l => num(l.cost)));
    return { v, trips: T.length, km, fuel, liters, kml: liters ? km / liters : 0, trip, maint, total, perKm: km ? total / km : 0, perTrip: T.length ? total / T.length : 0 };
  });
}
/* Uang jalan: Dr Uang jalan, Cr kas */
function tripAdvJournal(t, alloc = numberAllocator()) {
  return { id: uid(), number: alloc('journal'), date: t.date, memo: `Uang jalan ${t.number} — ${vehName(t.vehicleId)} · ${empName(t.driverId)}`, tripId: t.id, created: new Date().toISOString(),
    lines: [{ acct: sysAcct('trip_adv').id, debit: num(t.allowance), credit: 0, desc: 'Uang jalan ' + t.number }, { acct: t.payAcct || firstBank(), debit: 0, credit: num(t.allowance), desc: 'Uang jalan ' + t.number }] };
}
/* Pertanggungjawaban: biaya per jenis; sisa uang jalan kembali ke kas / kekurangan dibayar */
function tripSettleJournal(t, date, alloc = numberAllocator()) {
  const by = {}; for (const c of t.costs || []) { const a = sysAcct(TRIP_COST[c.kind]?.[1] || 'trip_other').id; by[a] = round2((by[a] || 0) + num(c.amount)); }
  const cost = tripCost(t), adv = num(t.allowance), diff = round2(adv - cost), cash = t.payAcct || firstBank();
  const lines = Object.entries(by).filter(([, v]) => v).map(([a, v]) => ({ acct: a, debit: v, credit: 0, desc: `${t.number} ${vehName(t.vehicleId)}` }));
  if (adv) lines.push({ acct: sysAcct('trip_adv').id, debit: 0, credit: adv, desc: 'Pertanggungjawaban uang jalan' });
  if (diff > 0) lines.push({ acct: cash, debit: diff, credit: 0, desc: 'Sisa uang jalan dikembalikan' }); else if (diff < 0) lines.push({ acct: cash, debit: 0, credit: -diff, desc: 'Kekurangan uang jalan dibayar' });
  return { id: uid(), number: alloc('journal'), date, memo: `Pertanggungjawaban perjalanan ${t.number} — ${tripKm(t)} km`, tripId: t.id, created: new Date().toISOString(), lines };
}
function vehLogOps(log, alloc = numberAllocator()) {
  const ops = [], v = byId('vehicles', log.vehicleId), cost = num(log.cost);
  if (cost && log.payAcct) {
    const j = { id: uid(), number: alloc('journal'), date: log.date, memo: `${log.kind === 'fuel' ? 'BBM' : 'Servis'} ${v.plate}: ${log.desc || ''}`.trim(), vehicleLogId: log.id, created: new Date().toISOString(),
      lines: [{ acct: sysAcct(log.kind === 'fuel' ? 'fuel' : 'veh_maint').id, debit: cost, credit: 0, desc: log.desc || '' }, { acct: log.payAcct, debit: 0, credit: cost, desc: log.desc || '' }] };
    ops.push({ coll: 'journals', data: j }); log = { ...log, journalId: j.id };
  }
  ops.push({ coll: 'vehicleLogs', data: log });
  return ops;
}
function pageFleet(params) {
  const v = ['veh', 'trips', 'remind', 'stats'].includes(params.v) ? params.v : 'veh', w = can('write'), R = vehReminders();
  const head = pageHead('Armada', w ? `<button class="btn" data-veh>${icon('plus', 16)} Kendaraan</button><button class="btn primary" data-trip>${icon('plus', 16)} Perjalanan</button>` : '', 'Kendaraan & pengemudi, perjalanan dengan uang jalan, BBM dan tol, biaya per km, serta pengingat KIR, STNK, pajak, dan servis.') + tabs(INV_TABS, '#/fleet') +
    `<nav class="seg">${[['veh', 'Kendaraan'], ['trips', 'Perjalanan'], ['stats', 'Biaya per km'], ['remind', `Pengingat${R.length ? ` (${R.length})` : ''}`]].map(([k, l]) => `<a href="#/fleet?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  if (v === 'remind') return head + dataTable([{ h: 'Kendaraan', f: r => `<b>${esc(r.v.plate)}</b> ${esc(r.v.name || '')}` }, { h: 'Pengingat', f: r => esc(r.label) }, { h: 'Jatuh tempo', f: r => r.due ? fmtDate(r.due) : `${_nf.format(r.km)} km (sekarang ${_nf.format(r.odo)} km)` }, { h: 'Status', f: r => r.late ? '<span class="pill st-overdue">Terlewat</span>' : '<span class="pill st-partial">Segera</span>' },
    { h: '', cls: 'right', f: r => w && r.kind.startsWith('svc') ? `<button class="btn sm" data-vlog="${r.v.id}|service">Catat servis</button>` : w ? `<button class="btn sm link" data-veh="${r.v.id}">Perbarui tanggal</button>` : '' }], R, { empty: 'Tidak ada yang jatuh tempo dalam 30 hari.' });
  if (v === 'stats') {
    const from = params.from || todayISO().slice(0, 4) + '-01-01', to = params.to || todayISO(), S = fleetStats(from, to);
    return head + `<form class="filters" data-fl-f><input class="input" type="date" name="from" value="${from}"><input class="input" type="date" name="to" value="${to}"><button class="btn">Tampilkan</button></form>` +
      dataTable([{ h: 'Kendaraan', f: s => `<b>${esc(s.v.plate)}</b> ${esc(s.v.name || '')}` }, { h: 'Perjalanan', cls: 'num', f: s => s.trips }, { h: 'Km', cls: 'num', f: s => _nf.format(s.km) }, { h: 'BBM', cls: 'num', f: s => money(s.fuel) }, { h: 'Km/liter', cls: 'num', f: s => s.kml ? _nf.format(Math.round(s.kml * 10) / 10) : '—' },
        { h: 'Biaya jalan', cls: 'num', f: s => money(s.trip) }, { h: 'Servis', cls: 'num', f: s => money(s.maint) }, { h: 'Total', cls: 'num', f: s => money(s.total) }, { h: 'Per km', cls: 'num', f: s => s.km ? money(Math.round(s.perKm)) : '—' }, { h: 'Per perjalanan', cls: 'num', f: s => s.trips ? money(Math.round(s.perTrip)) : '—' }], S, { empty: 'Belum ada kendaraan.' }) +
      '<p class="muted small">Biaya per km belum termasuk penyusutan kendaraan dan gaji pengemudi; tambahkan dari laporan aset tetap dan penggajian bila ingin biaya penuh.</p>';
  }
  if (v === 'trips') {
    const L = DB.trips.slice().sort((a, b) => b.date.localeCompare(a.date) || String(b.number).localeCompare(String(a.number)));
    return head + dataTable([{ h: 'No.', f: t => `<a href="#" data-trip="${t.id}"><b>${esc(t.number)}</b></a>` }, { h: 'Tanggal', f: t => fmtDate(t.date) }, { h: 'Kendaraan', f: t => esc(vehName(t.vehicleId)) }, { h: 'Pengemudi', f: t => esc(empName(t.driverId)) }, { h: 'Rute / tujuan', f: t => esc(t.route || '') + (t.ref ? `<div class="muted small">${esc(t.ref)}</div>` : '') },
      { h: 'Km', cls: 'num', f: t => t.kmEnd ? _nf.format(tripKm(t)) : '—' }, { h: 'Uang jalan', cls: 'num', f: t => money(num(t.allowance)) }, { h: 'Biaya', cls: 'num', f: t => money(tripCost(t)) }, { h: 'Status', f: t => t.status === 'settled' ? '<span class="pill st-paid">Selesai</span>' : '<span class="pill st-open">Berjalan</span>' }], L, { empty: 'Belum ada perjalanan.' });
  }
  return head + (R.length ? `<div class="alert warn">${R.length} pengingat armada jatuh tempo — <a href="#/fleet?v=remind">lihat</a></div>` : '') +
    dataTable([{ h: 'Nopol', f: x => `<a href="#" data-veh="${x.id}"><b>${esc(x.plate)}</b></a>` }, { h: 'Kendaraan', f: x => esc(x.name || '') + `<div class="muted small">${esc(x.type || '')}${x.capacity ? ' · ' + esc(x.capacity) : ''}</div>` }, { h: 'Pengemudi tetap', f: x => esc(empName(x.driverId)) }, { h: 'Odometer', cls: 'num', f: x => _nf.format(vehOdo(x)) + ' km' },
      { h: 'KIR', f: x => x.kirDue ? fmtDate(x.kirDue) : '—' }, { h: 'Pajak', f: x => x.taxDue ? fmtDate(x.taxDue) : '—' }, { h: 'Servis terakhir', f: x => { const s = vehLastSvc(x); return s ? `${fmtDate(s.date)} · ${_nf.format(num(s.km))} km` : '—'; } },
      { h: '', cls: 'right', f: x => w ? `<button class="btn sm link" data-vlog="${x.id}|service">Servis</button><button class="btn sm link" data-vlog="${x.id}|fuel">BBM</button>` : '' }], DB.vehicles.filter(x => x.active !== false), { empty: 'Belum ada kendaraan.' });
}
function openVehicle(id) {
  const v = id ? structuredClone(byId('vehicles', id)) : { plate: '', name: '', type: 'Truk engkel', capacity: '', driverId: '', kmStart: 0, kirDue: '', stnkDue: '', taxDue: '', insDue: '', svcKm: 10000, svcMonths: 6, since: todayISO(), assetId: '' };
  const m = openModal({ title: id ? v.plate : 'Kendaraan baru', size: 'lg', body: `<form data-vf onsubmit="return false"><div class="grid g3">${field('Nomor polisi *', `<input class="input" name="plate" value="${esc(v.plate)}" placeholder="B 9123 KXT">`)}${field('Merek / model', `<input class="input" name="name" value="${esc(v.name || '')}">`)}${field('Jenis', `<input class="input" name="type" value="${esc(v.type || '')}">`)}
    ${field('Kapasitas', `<input class="input" name="capacity" value="${esc(v.capacity || '')}" placeholder="4 ton / 12 m³">`)}${field('Pengemudi tetap', `<select class="input" name="driverId"><option value="">—</option>${options(DB.employees.filter(e => e.active !== false), v.driverId)}</select>`)}${field('Aset tetap terkait', `<select class="input" name="assetId"><option value="">—</option>${options(DB.assets, v.assetId)}</select>`)}
    ${field('Odometer awal (km)', `<input class="input num" type="number" name="kmStart" value="${v.kmStart}">`)}${field('Mulai dipakai', `<input class="input" type="date" name="since" value="${v.since || ''}">`)}${field('Servis setiap (km)', `<input class="input num" type="number" name="svcKm" value="${v.svcKm || ''}">`)}
    ${field('Servis setiap (bulan)', `<input class="input num" type="number" name="svcMonths" value="${v.svcMonths || ''}">`)}${field('Uji KIR berikutnya', `<input class="input" type="date" name="kirDue" value="${v.kirDue || ''}">`)}${field('Pajak kendaraan (PKB)', `<input class="input" type="date" name="taxDue" value="${v.taxDue || ''}">`)}
    ${field('STNK 5 tahunan', `<input class="input" type="date" name="stnkDue" value="${v.stnkDue || ''}">`)}${field('Asuransi berakhir', `<input class="input" type="date" name="insDue" value="${v.insDue || ''}">`)}</div><p class="muted small">Uji KIR wajib setiap 6 bulan untuk kendaraan angkutan barang. Pajak kendaraan juga muncul di kalender pajak daerah bila dicatat di modul pajak daerah.</p></form>`,
    footer: `<button class="btn" data-close>Batal</button>${id ? '<button class="btn danger" data-off>Nonaktifkan</button>' : ''}<button class="btn primary" data-ok>Simpan</button>` });
  const f = $('[data-vf]', m.el);
  const save = async (extra = {}) => { if (!f.plate.value.trim()) return toast('Isi nomor polisi', 'err'); const d = { ...v, id: id || uid(), active: true }; for (const k of ['plate', 'name', 'type', 'capacity', 'driverId', 'assetId', 'since', 'kirDue', 'taxDue', 'stnkDue', 'insDue']) d[k] = f[k].value.trim(); for (const k of ['kmStart', 'svcKm', 'svcMonths']) d[k] = num(f[k].value);
    try { await commitBatch([{ coll: 'vehicles', data: { ...d, ...extra } }], 'Kendaraan'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
  $('[data-ok]', m.el).onclick = () => save(); const off = $('[data-off]', m.el); if (off) off.onclick = () => save({ active: false });
}
function openVehLog(vid, kind) {
  const v = byId('vehicles', vid);
  const m = openModal({ title: `${kind === 'fuel' ? 'Isi BBM' : 'Servis'} · ${v.plate}`, body: `<form data-lf onsubmit="return false"><div class="grid g2">${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Odometer (km)', `<input class="input num" type="number" name="km" value="${vehOdo(v)}">`)}
    ${field('Uraian', `<input class="input" name="desc" placeholder="${kind === 'fuel' ? 'Solar' : 'Ganti oli, filter, kampas rem'}">`)}${kind === 'fuel' ? field('Liter', '<input class="input num" type="number" step="any" name="liters">') : field('Bengkel', `<select class="input" name="vendorId"><option value="">—</option>${options(DB.vendors, '')}</select>`)}
    ${field('Biaya', '<input class="input num" type="number" name="cost">')}${field('Dibayar dari', acctSel('payAcct', firstBank(), a => a.type === 'bank'))}</div><p class="muted small">Bila servis sudah ditagih bengkel lewat tagihan pembelian, kosongkan biaya agar tidak tercatat dua kali.</p></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => {
    const f = $('[data-lf]', m.el), log = { id: uid(), vehicleId: vid, kind, date: f.date.value, km: num(f.km.value), desc: f.desc.value.trim(), liters: kind === 'fuel' ? num(f.liters.value) : 0, vendorId: f.vendorId?.value || '', cost: num(f.cost.value), payAcct: f.payAcct.value };
    if (log.cost && !await closeGuard([log.date])) return;
    try { await commitBatch(vehLogOps(log), kind === 'fuel' ? 'BBM' : 'Servis'); m.close(); toast('Dicatat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openTrip(id) {
  if (!DB.vehicles.length) return toast('Tambahkan kendaraan dulu', 'err');
  const t = id ? structuredClone(byId('trips', id)) : { number: lgNo('trips', 'TRP-'), date: todayISO(), vehicleId: DB.vehicles.find(v => v.active !== false)?.id, driverId: '', route: '', ref: '', customerId: '', kmStart: '', kmEnd: '', allowance: 0, payAcct: firstBank(), costs: [], status: 'open' };
  if (!id) { const v = byId('vehicles', t.vehicleId); t.driverId = v?.driverId || ''; t.kmStart = v ? vehOdo(v) : ''; }
  const done = t.status === 'settled', dis = done ? 'disabled' : '';
  const crow = c => `<tr data-tc><td><select class="input" name="kind" ${dis}>${Object.entries(TRIP_COST).map(([k, [l]]) => `<option value="${k}" ${k === c.kind ? 'selected' : ''}>${l}</option>`).join('')}</select></td><td><input class="input" name="desc" value="${esc(c.desc || '')}" ${dis}></td><td><input class="input num" type="number" step="any" name="liters" value="${c.liters || ''}" style="width:80px" ${dis}></td><td><input class="input num" type="number" name="amount" value="${c.amount || ''}" ${dis}></td><td>${done ? '' : `<button type="button" class="icon-btn" data-cdel>${icon('trash', 16)}</button>`}</td></tr>`;
  const m = openModal({ title: `Perjalanan ${t.number}`, size: 'lg', body: `<form data-tf onsubmit="return false"><div class="grid g3">${field('Tanggal', `<input class="input" type="date" name="date" value="${t.date}" ${id ? 'disabled' : ''}>`)}${field('Kendaraan', `<select class="input" name="vehicleId" ${id ? 'disabled' : ''}>${DB.vehicles.filter(v => v.active !== false || v.id === t.vehicleId).map(v => `<option value="${v.id}" ${v.id === t.vehicleId ? 'selected' : ''}>${esc(vehName(v.id))}</option>`).join('')}</select>`)}${field('Pengemudi', `<select class="input" name="driverId" ${dis}><option value="">—</option>${options(DB.employees, t.driverId)}</select>`)}
    ${field('Rute / tujuan', `<input class="input" name="route" value="${esc(t.route || '')}" ${dis} placeholder="Jakarta → Bandung → Jakarta">`)}${field('Pelanggan', `<select class="input" name="customerId" ${dis}><option value="">—</option>${options(DB.customers, t.customerId)}</select>`)}${field('Ref. surat jalan / DO', `<input class="input" name="ref" value="${esc(t.ref || '')}" ${dis}>`)}
    ${field('Km berangkat', `<input class="input num" type="number" name="kmStart" value="${t.kmStart}" ${dis}>`)}${field('Km kembali', `<input class="input num" type="number" name="kmEnd" value="${t.kmEnd || ''}" ${dis}>`)}${field('Uang jalan', `<input class="input num" type="number" name="allowance" value="${t.allowance}" ${id ? 'disabled' : ''}>`)}
    ${field('Kas / bank', acctSel('payAcct', t.payAcct, a => a.type === 'bank'))}</div>
    <h4>Biaya perjalanan</h4><table class="table compact"><thead><tr><th>Jenis</th><th>Uraian</th><th class="num">Liter</th><th class="num">Jumlah</th><th></th></tr></thead><tbody data-tcs>${(t.costs.length ? t.costs : done ? [] : [{ kind: 'fuel' }, { kind: 'toll' }]).map(crow).join('')}</tbody></table>${done ? '' : `<button type="button" class="btn sm" data-cadd>${icon('plus', 14)} Biaya</button>`}<p data-tsum></p></form>`,
    footer: `<button class="btn" data-close>Tutup</button>${done ? '' : `<button class="btn" data-ok>Simpan</button>${id ? '<button class="btn primary" data-settle>Selesai & pertanggungjawaban</button>' : ''}`}` });
  const f = $('[data-tf]', m.el), tb = $('[data-tcs]', f);
  const get = () => ({ ...t, date: f.date.value, vehicleId: f.vehicleId.value, driverId: f.driverId.value, route: f.route.value.trim(), customerId: f.customerId.value, ref: f.ref.value.trim(), kmStart: num(f.kmStart.value), kmEnd: num(f.kmEnd.value) || '', allowance: num(f.allowance.value), payAcct: f.payAcct.value,
    costs: $$('tr[data-tc]', tb).map(r => ({ kind: $('[name=kind]', r).value, desc: $('[name=desc]', r).value.trim(), liters: num($('[name=liters]', r).value), amount: num($('[name=amount]', r).value) })).filter(c => c.amount) });
  const sm = () => { const x = get(), c = tripCost(x), d = num(x.allowance) - c; $('[data-tsum]', f).innerHTML = `Biaya ${money(c)} · uang jalan ${money(num(x.allowance))} · ${d >= 0 ? 'sisa dikembalikan' : 'kekurangan dibayar'} <b>${money(Math.abs(d))}</b>${x.kmEnd ? ` · ${_nf.format(tripKm(x))} km${tripKm(x) ? ` · ${money(Math.round(c / tripKm(x)))}/km` : ''}` : ''}`; };
  f.addEventListener('input', sm); sm();
  f.vehicleId.addEventListener('change', () => { const v = byId('vehicles', f.vehicleId.value); f.kmStart.value = vehOdo(v); if (v.driverId) f.driverId.value = v.driverId; });
  m.el.addEventListener('click', e => { if (e.target.closest('[data-cadd]')) tb.insertAdjacentHTML('beforeend', crow({ kind: 'other' })); const d = e.target.closest('[data-cdel]'); if (d) { d.closest('tr').remove(); sm(); } });
  const ok = $('[data-ok]', m.el); if (ok) ok.onclick = async () => {
    const x = get(), ops = [];
    if (!id) { if (!await closeGuard([x.date])) return; if (x.allowance) { const j = tripAdvJournal({ ...x, id: x.id || (x.id = uid()) }); x.advJournalId = j.id; ops.push({ coll: 'journals', data: j }); } }
    x.id = x.id || uid(); ops.push({ coll: 'trips', data: x });
    try { await commitBatch(ops, 'Perjalanan ' + x.number); m.close(); toast(id ? 'Disimpan' : `Perjalanan ${x.number} dibuat${x.allowance ? ' · uang jalan dibukukan' : ''}`); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
  const st = $('[data-settle]', m.el); if (st) st.onclick = async () => {
    const x = get(), d = todayISO(); if (!x.kmEnd || x.kmEnd < x.kmStart) return toast('Isi km kembali (≥ km berangkat)', 'err'); if (!await closeGuard([d])) return;
    const j = tripSettleJournal(x, d);
    try { await commitBatch([{ coll: 'journals', data: j }, { coll: 'trips', data: { ...x, status: 'settled', settleDate: d, settleJournalId: j.id } }], 'Pertanggungjawaban'); m.close(); toast('Perjalanan selesai · biaya dibukukan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

/* ---------------------------------------------------------
   2. Sales kanvas
   --------------------------------------------------------- */
const canvasDocs = r => [...DB.salesReceipts.filter(d => d.canvasRunId === r.id).map(d => ['salesReceipt', d]), ...DB.invoices.filter(d => d.canvasRunId === r.id).map(d => ['invoice', d])];
/* Rekap stok per barang: dimuat − terjual (tunai + kredit) = seharusnya kembali */
function canvasRecap(r) {
  const m = {}; const row = id => m[id] || (m[id] = { itemId: id, loaded: 0, sold: 0 });
  for (const l of r.load || []) row(l.itemId).loaded += num(l.qty);
  for (const [, d] of canvasDocs(r)) for (const l of d.lines || []) for (const x of expandLine(l)) row(x.itemId).sold += x.qty;
  return Object.values(m).map(x => ({ ...x, expected: round2(x.loaded - x.sold) }));
}
function canvasCash(r) {
  const D = canvasDocs(r), cash = round2(sum(D.filter(([t]) => t === 'salesReceipt'), ([, d]) => salesTotals(d).total)), credit = round2(sum(D.filter(([t]) => t === 'invoice'), ([, d]) => salesTotals(d).total));
  const collected = round2(sum(DB.payments.filter(p => p.canvasRunId === r.id), p => paymentAmount(p)));
  return { cash, credit, collected, expected: round2(cash + collected), count: D.length, customers: new Set(D.map(([, d]) => d.customerId)).size };
}
function canvasVanWh(vehicleId) {
  const v = byId('vehicles', vehicleId); let w = DB.warehouses.find(x => x.vehicleId === vehicleId);
  return w ? [w, null] : (w = { id: uid(), name: 'Mobil ' + (v?.plate || ''), kind: 'van', vehicleId, active: true, isDefault: false }, [w, { coll: 'warehouses', data: w }]);
}
function canvasLoadOps(r, alloc = numberAllocator()) {
  const [wh, whOp] = canvasVanWh(r.vehicleId), ops = whOp ? [whOp] : [];
  const tr = { id: uid(), number: alloc('stockTransfer'), date: r.date, fromWh: r.fromWh || defaultWh(), toWh: wh.id, memo: `Muat kanvas ${r.number} — ${empName(r.salesId)}`, canvasRunId: r.id, lines: (r.load || []).filter(l => num(l.qty) > 0).map(l => ({ itemId: l.itemId, qty: num(l.qty) })) };
  ops.push({ coll: 'stockTransfers', data: tr }, { coll: 'canvasRuns', data: { ...r, whId: wh.id, loadTransferId: tr.id, status: 'out' } });
  return ops;
}
/* Tutup rute: stok terhitung kembali ke gudang asal; selisih kurang → penyesuaian stok; kas disetor ke bank, selisih kas ke akun pilihan */
function canvasCloseOps(r, counted, dep, date, alloc = numberAllocator()) {
  const ops = [], R = canvasRecap(r), back = R.map(x => ({ itemId: x.itemId, qty: round2(Math.max(0, num(counted[x.itemId] ?? x.expected))) })).filter(x => x.qty > 0);
  const short = R.map(x => ({ x, d: round2(num(counted[x.itemId] ?? x.expected) - x.expected) })).filter(y => y.d);
  let retId = '', adjId = '', depId = '', shortJ = '';
  if (back.length) { const t = { id: uid(), number: alloc('stockTransfer'), date, fromWh: r.whId, toWh: r.fromWh || defaultWh(), memo: `Retur kanvas ${r.number}`, canvasRunId: r.id, lines: back }; ops.push({ coll: 'stockTransfers', data: t }); retId = t.id; }
  if (short.length) { const a = { id: uid(), number: alloc('stockAdjustment'), date, warehouseId: r.whId, acct: dep.stockAcct || sysAcct('stock_adj').id, memo: `Selisih stok kanvas ${r.number} — ${empName(r.salesId)}`, canvasRunId: r.id,
    lines: short.map(({ x, d }) => ({ itemId: x.itemId, system: x.expected, counted: round2(x.expected + d), diff: d, cost: num(getItem(x.itemId)?.cost) })) }; ops.push({ coll: 'stockAdjustments', data: a }); adjId = a.id; }
  const C = canvasCash(r), amt = round2(num(dep.amount));
  if (amt > 0) { const t = { id: uid(), number: alloc('transfer'), date, fromAcct: sysAcct('van_cash').id, toAcct: dep.bankAcct || firstBank(), amount: amt, memo: `Setoran kanvas ${r.number} — ${empName(r.salesId)}`, canvasRunId: r.id }; ops.push({ coll: 'transfers', data: t }); depId = t.id; }
  const diff = round2(C.expected - amt);
  if (Math.abs(diff) >= 0.5) { const j = { id: uid(), number: alloc('journal'), date, memo: `Selisih setoran kanvas ${r.number} — ${empName(r.salesId)}`, canvasRunId: r.id, created: new Date().toISOString(),
    lines: diff > 0 ? [{ acct: dep.shortAcct, debit: diff, credit: 0, desc: 'Kurang setor' }, { acct: sysAcct('van_cash').id, debit: 0, credit: diff, desc: 'Kurang setor' }] : [{ acct: sysAcct('van_cash').id, debit: -diff, credit: 0, desc: 'Lebih setor' }, { acct: dep.shortAcct, debit: 0, credit: -diff, desc: 'Lebih setor' }] }; ops.push({ coll: 'journals', data: j }); shortJ = j.id; }
  ops.push({ coll: 'canvasRuns', data: { ...r, status: 'closed', closeDate: date, counted, returnTransferId: retId, adjId, depositTransferId: depId, depositAmount: amt, cashDiff: diff, cashDiffJournalId: shortJ } });
  return ops;
}
const shortAcctDefault = () => (DB.accounts.find(a => a.type === 'oca' && /piutang karyawan|kasbon|piutang pegawai/i.test(a.name)) || DB.accounts.find(a => a.type === 'oe') || {}).id;
function pageCanvas(params) {
  const w = can('write'), r = params.id ? byId('canvasRuns', params.id) : null;
  const head = pageHead('Sales Kanvas', w && !r ? `<button class="btn primary" data-cv-new>${icon('plus', 16)} Rute baru (muat stok)</button>` : '', 'Muat stok ke gudang mobil, catat penjualan tunai/kredit di jalan, lalu tutup rute: hitung sisa stok, kembalikan ke gudang, dan setor kas.') + tabs(INV_TABS, '#/canvas');
  if (r) {
    const R = canvasRecap(r), C = canvasCash(r), D = canvasDocs(r), open = r.status === 'out';
    return head + `<p><a href="#/canvas">← Semua rute</a></p><div class="card"><div class="row" style="justify-content:space-between"><h3>${esc(r.number)} · ${esc(empName(r.salesId))} <span class="muted small">${fmtDate(r.date)} · ${esc(vehName(r.vehicleId))} · ${esc(r.area || '')}</span></h3><div class="row" style="gap:6px">${w && open ? `<button class="btn" data-cv-sale="${r.id}">${icon('plus', 16)} Penjualan</button><button class="btn" data-cv-pay="${r.id}">Tagih piutang</button><button class="btn primary" data-cv-close="${r.id}">Tutup rute & setor</button>` : `<span class="pill st-paid">Ditutup ${fmtDate(r.closeDate)}</span>`}</div></div>
      <div class="kpis row"><div class="kpi"><span>Transaksi</span><b>${C.count}</b></div><div class="kpi"><span>Toko dikunjungi</span><b>${C.customers}</b></div><div class="kpi"><span>Penjualan tunai</span><b>${money(C.cash)}</b></div><div class="kpi"><span>Penjualan kredit</span><b>${money(C.credit)}</b></div><div class="kpi"><span>Tagihan piutang</span><b>${money(C.collected)}</b></div><div class="kpi"><span>Kas harus disetor</span><b>${money(C.expected)}</b></div>${open ? '' : `<div class="kpi ${r.cashDiff ? 'warn' : ''}"><span>Disetor</span><b>${money(num(r.depositAmount))}</b></div>`}</div></div>
      <div class="grid g2"><div class="card"><h3>Stok di mobil</h3>${dataTable([{ h: 'Barang', f: x => esc(getItem(x.itemId)?.name || '?') }, { h: 'Dimuat', cls: 'num', f: x => _nf.format(x.loaded) }, { h: 'Terjual', cls: 'num', f: x => _nf.format(x.sold) }, { h: open ? 'Sisa' : 'Kembali', cls: 'num', f: x => open ? _nf.format(x.expected) : _nf.format(num(r.counted?.[x.itemId] ?? x.expected)) }, ...(open ? [] : [{ h: 'Selisih', cls: 'num', f: x => { const d = round2(num(r.counted?.[x.itemId] ?? x.expected) - x.expected); return d ? `<span class="neg">${_nf.format(d)}</span>` : ''; } }])], R)}</div>
      <div class="card"><h3>Penjualan</h3>${dataTable([{ h: 'No.', f: ([t, d]) => `<a href="#" data-open="${t}" data-id="${d.id}">${esc(d.number)}</a>` }, { h: 'Pelanggan', f: ([, d]) => esc(getCustomer(d.customerId)?.name || '') }, { h: 'Jenis', f: ([t]) => t === 'invoice' ? 'Kredit' : 'Tunai' }, { h: 'Total', cls: 'num', f: ([, d]) => money(salesTotals(d).total) }], D, { empty: 'Belum ada penjualan.' })}</div></div>`;
  }
  const L = DB.canvasRuns.slice().sort((a, b) => b.date.localeCompare(a.date));
  return head + dataTable([{ h: 'No.', f: x => `<a href="#/canvas?id=${x.id}"><b>${esc(x.number)}</b></a>` }, { h: 'Tanggal', f: x => fmtDate(x.date) }, { h: 'Salesman', f: x => esc(empName(x.salesId)) }, { h: 'Kendaraan', f: x => esc(vehName(x.vehicleId)) }, { h: 'Area', f: x => esc(x.area || '') },
    { h: 'Penjualan', cls: 'num', f: x => { const C = canvasCash(x); return money(C.cash + C.credit); } }, { h: 'Setoran', cls: 'num', f: x => x.status === 'closed' ? money(num(x.depositAmount)) + (x.cashDiff ? ` <span class="neg small">(${money(x.cashDiff)})</span>` : '') : '—' }, { h: 'Status', f: x => x.status === 'closed' ? '<span class="pill st-paid">Ditutup</span>' : '<span class="pill st-open">Di jalan</span>' }], L, { empty: 'Belum ada rute kanvas.' });
}
function openCanvasNew() {
  if (!DB.vehicles.length) return toast('Tambahkan kendaraan di Armada dulu', 'err');
  const inv = DB.items.filter(i => i.type === 'inventory' && i.active !== false), from = defaultWh();
  const m = openModal({ title: 'Rute kanvas baru', size: 'lg', body: `<form data-cvf onsubmit="return false"><div class="grid g3">${field('No.', `<input class="input" name="number" value="${lgNo('canvasRuns', 'KNV-')}">`)}${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Salesman', `<select class="input" name="salesId">${options(DB.employees.filter(e => e.active !== false), '')}</select>`)}
    ${field('Kendaraan', `<select class="input" name="vehicleId">${DB.vehicles.filter(v => v.active !== false).map(v => `<option value="${v.id}">${esc(vehName(v.id))}</option>`).join('')}</select>`)}${field('Muat dari gudang', `<select class="input" name="fromWh">${options(DB.warehouses.filter(x => x.kind !== 'van' && x.active !== false), from)}</select>`)}${field('Area / rute', '<input class="input" name="area" placeholder="Pasar Minggu – Jagakarsa">')}</div>
    <table class="table compact"><thead><tr><th>Barang</th><th class="num">Stok gudang</th><th class="num">Dimuat</th></tr></thead><tbody>${inv.map(i => `<tr><td>${esc(i.name)}</td><td class="num" data-oh="${i.id}">${_nf.format(qtyOnHand(i, from))}</td><td><input class="input num" type="number" step="any" min="0" name="q_${i.id}"></td></tr>`).join('')}</tbody></table></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Muat & berangkat</button>' });
  const f = $('[data-cvf]', m.el);
  f.fromWh.addEventListener('change', () => { for (const i of inv) $(`[data-oh="${i.id}"]`, f).textContent = _nf.format(qtyOnHand(i, f.fromWh.value)); });
  $('[data-ok]', m.el).onclick = async () => {
    const load = inv.map(i => ({ itemId: i.id, qty: num(f['q_' + i.id].value) })).filter(l => l.qty > 0); if (!load.length) return toast('Isi jumlah barang yang dimuat', 'err');
    const over = load.find(l => l.qty > qtyOnHand(getItem(l.itemId), f.fromWh.value)); if (over && !confirm(`Stok ${getItem(over.itemId).name} di gudang tidak cukup. Tetap muat?`)) return;
    if (!await closeGuard([f.date.value])) return;
    const r = { id: uid(), number: f.number.value.trim(), date: f.date.value, salesId: f.salesId.value, vehicleId: f.vehicleId.value, fromWh: f.fromWh.value, area: f.area.value.trim(), load, created: new Date().toISOString() };
    try { await commitBatch(canvasLoadOps(r), 'Kanvas ' + r.number); m.close(); toast('Stok dimuat ke mobil'); setQuery({ id: r.id }); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openCanvasSale(rid) {
  const r = byId('canvasRuns', rid), R = canvasRecap(r).filter(x => x.expected > 0);
  if (!R.length) return toast('Stok di mobil habis', 'err');
  const m = openModal({ title: 'Penjualan kanvas · ' + r.number, size: 'lg', body: `<form data-csf onsubmit="return false"><div class="grid g3">${field('Toko / pelanggan', `<select class="input" name="cust">${options(DB.customers, '')}</select>`)}${field('Pembayaran', '<select class="input" name="pay"><option value="cash">Tunai</option><option value="credit">Kredit (faktur tempo)</option></select>')}${field('PPN (%)', `<input class="input num" type="number" step="any" name="tax" value="${num(DB.company.taxRate)}">`)}</div>
    <table class="table compact"><thead><tr><th>Barang</th><th class="num">Sisa di mobil</th><th class="num">Harga</th><th class="num">Qty</th></tr></thead><tbody>${R.map(x => { const it = getItem(x.itemId); return `<tr><td>${esc(it.name)}</td><td class="num">${_nf.format(x.expected)}</td><td><input class="input num" type="number" name="p_${it.id}" value="${num(it.price)}"></td><td><input class="input num" type="number" step="any" min="0" max="${x.expected}" name="q_${it.id}"></td></tr>`; }).join('')}</tbody></table><p data-cst></p></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan penjualan</button>' });
  const f = $('[data-csf]', m.el);
  const lines = () => R.map(x => { const it = getItem(x.itemId); return { itemId: it.id, desc: it.name, qty: num(f['q_' + it.id].value), rate: num(f['p_' + it.id].value), taxable: it.taxable !== false }; }).filter(l => l.qty > 0);
  const sm = () => { const d = { lines: lines(), taxRate: num(f.tax.value), discountPct: 0 }; $('[data-cst]', f).innerHTML = `Total <b>${money(salesTotals(d).total)}</b>`; }; f.addEventListener('input', sm); sm();
  $('[data-ok]', m.el).onclick = async () => {
    const L = lines(), d = todayISO(); if (!L.length) return toast('Isi jumlah', 'err'); const over = L.find(l => l.qty > R.find(x => x.itemId === l.itemId).expected); if (over) return toast(`Sisa ${over.desc} di mobil tidak cukup`, 'err');
    if (!await closeGuard([d])) return;
    const alloc = numberAllocator(), cu = getCustomer(f.cust.value) || {}, base = { id: uid(), date: d, customerId: f.cust.value, taxRate: num(f.tax.value), discountPct: 0, currency: HOME_CUR, fxRate: 1, warehouseId: r.whId, canvasRunId: r.id, memo: `Kanvas ${r.number} — ${empName(r.salesId)}`, lines: L, created: new Date().toISOString() };
    const doc = f.pay.value === 'cash' ? ['salesReceipts', { ...base, number: alloc('salesReceipt'), depositAcct: sysAcct('van_cash').id, method: 'Tunai' }] : ['invoices', { ...base, number: alloc('invoice'), terms: num(cu.terms) || 14, dueDate: addDays(d, num(cu.terms) || 14), email: cu.email || '', billAddr: cu.address || '' }];
    try { await commitBatch([{ coll: doc[0], data: doc[1] }], 'Penjualan kanvas'); m.close(); toast(`${doc[1].number} disimpan`); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openCanvasPay(rid) {
  const r = byId('canvasRuns', rid), open = DB.invoices.filter(i => invoiceBalance(i) > 0.5).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  if (!open.length) return toast('Tidak ada piutang terbuka', 'err');
  const m = openModal({ title: 'Tagih piutang di jalan', body: `<form data-cpf onsubmit="return false">${field('Faktur', `<select class="input" name="inv">${open.map(i => `<option value="${i.id}">${esc(i.number)} · ${esc(getCustomer(i.customerId)?.name || '')} · sisa ${money(invoiceBalance(i))}</option>`).join('')}</select>`)}${field('Jumlah diterima', `<input class="input num" type="number" name="amt" value="${invoiceBalance(open[0])}">`)}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-cpf]', m.el); f.inv.addEventListener('change', () => { f.amt.value = invoiceBalance(byId('invoices', f.inv.value)); });
  $('[data-ok]', m.el).onclick = async () => {
    const inv = byId('invoices', f.inv.value), a = Math.min(num(f.amt.value), invoiceBalance(inv)), d = todayISO(); if (!(a > 0)) return toast('Isi jumlah', 'err'); if (!await closeGuard([d])) return;
    const p = { id: uid(), number: numberAllocator()('payment'), date: d, customerId: inv.customerId, depositAcct: sysAcct('van_cash').id, method: 'Tunai', amount: a, applied: [{ docId: inv.id, amount: a }], canvasRunId: r.id, memo: `Tagihan kanvas ${r.number}` };
    try { await commitBatch([{ coll: 'payments', data: p }], 'Pembayaran'); m.close(); toast('Pembayaran dicatat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openCanvasClose(rid) {
  const r = byId('canvasRuns', rid), R = canvasRecap(r), C = canvasCash(r);
  const m = openModal({ title: 'Tutup rute · ' + r.number, size: 'lg', body: `<form data-ccf onsubmit="return false"><h4>Hitung sisa stok di mobil</h4><table class="table compact"><thead><tr><th>Barang</th><th class="num">Dimuat</th><th class="num">Terjual</th><th class="num">Seharusnya</th><th class="num">Dihitung</th></tr></thead><tbody>${R.map(x => `<tr><td>${esc(getItem(x.itemId)?.name || '')}</td><td class="num">${_nf.format(x.loaded)}</td><td class="num">${_nf.format(x.sold)}</td><td class="num">${_nf.format(x.expected)}</td><td><input class="input num" type="number" step="any" name="c_${x.itemId}" value="${x.expected}"></td></tr>`).join('')}</tbody></table>
    <h4>Setoran kas</h4><div class="grid g3">${field('Kas harus disetor', `<input class="input num" value="${C.expected}" disabled>`)}${field('Disetor', `<input class="input num" type="number" name="amt" value="${C.expected}">`)}${field('Ke rekening', acctSel('bank', firstBank(), a => a.type === 'bank' && a.sys !== 'van_cash'))}${field('Selisih kas ke akun', acctSel('short', shortAcctDefault(), a => ['oca', 'oe', 'expense', 'oi'].includes(a.type)))}</div><p data-ccs></p></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Tutup rute</button>' });
  const f = $('[data-ccf]', m.el), counted = () => Object.fromEntries(R.map(x => [x.itemId, num(f['c_' + x.itemId].value)]));
  const sm = () => { const c = counted(), sh = R.filter(x => c[x.itemId] !== x.expected).length, d = round2(C.expected - num(f.amt.value)); $('[data-ccs]', f).innerHTML = `${sh ? `<b class="neg">${sh} barang selisih</b> · ` : 'Stok cocok · '}${d ? `<b class="neg">${d > 0 ? 'kurang' : 'lebih'} setor ${money(Math.abs(d))}</b>` : 'kas cocok'}`; }; f.addEventListener('input', sm); sm();
  $('[data-ok]', m.el).onclick = async () => {
    const d = todayISO(); if (!await closeGuard([d])) return;
    try { await commitBatch(canvasCloseOps(r, counted(), { amount: num(f.amt.value), bankAcct: f.bank.value, shortAcct: f.short.value }, d), 'Tutup kanvas'); m.close(); toast('Rute ditutup · stok dikembalikan · kas disetor'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

/* ---------------------------------------------------------
   3. Lokasi rak/bin & picking list
   --------------------------------------------------------- */
const binSeq = (whId, code) => { const b = DB.bins.find(x => x.warehouseId === whId && x.code === code); return b ? num(b.seq) : 1e9; };
const itemBin = (it, whId) => (it.bins || {})[whId] || '';
/* Kumpulkan sisa yang belum dikirim dari pesanan terpilih, gabung per barang, urut menurut urutan jalur rak */
function pickList(soIds, whId = defaultWh()) {
  const m = {};
  for (const id of soIds) {
    const so = byId('salesOrders', id); if (!so) continue; const P = soProgress(so);
    (so.lines || []).forEach((l, i) => { const rem = round2(num(l.qty) - (P[i]?.delivered || 0)); if (rem <= 0) return; for (const x of expandLine({ ...l, qty: rem })) { if (x.item.type !== 'inventory') continue; const r = m[x.itemId] || (m[x.itemId] = { itemId: x.itemId, qty: 0, orders: [] }); r.qty = round2(r.qty + x.qty); r.orders.push({ so: so.number, cust: getCustomer(so.customerId)?.name || '', qty: x.qty }); } });
  }
  return Object.values(m).map(r => { const it = getItem(r.itemId), bin = itemBin(it, whId); return { ...r, name: it.name, sku: it.sku || '', unit: it.unit || '', bin, seq: binSeq(whId, bin), onHand: qtyOnHand(it, whId), short: Math.max(0, round2(r.qty - qtyOnHand(it, whId))) }; })
    .sort((a, b) => (a.bin ? 0 : 1) - (b.bin ? 0 : 1) || a.seq - b.seq || a.bin.localeCompare(b.bin, 'id', { numeric: true }) || a.name.localeCompare(b.name));
}
function pagePicking(params) {
  const v = params.v === 'bins' ? 'bins' : 'pick', w = can('write'), wh = params.wh || defaultWh();
  const whs = DB.warehouses.filter(x => x.kind !== 'van' && x.active !== false);
  const head = pageHead('Rak & Picking', '', 'Atur lokasi rak/bin barang per gudang, lalu cetak daftar ambil gabungan dari beberapa pesanan yang diurutkan menurut jalur gudang.') + tabs(INV_TABS, '#/picking') +
    `<nav class="seg">${[['pick', 'Daftar ambil'], ['bins', 'Lokasi rak']].map(([k, l]) => `<a href="#/picking?v=${k}&wh=${wh}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav><div class="filters"><select class="input" data-pk-wh>${options(whs, wh)}</select></div>`;
  if (v === 'bins') {
    const B = DB.bins.filter(b => b.warehouseId === wh).sort((a, b) => num(a.seq) - num(b.seq)), I = DB.items.filter(i => i.type === 'inventory' && i.active !== false);
    return head + `<div class="grid g2"><div class="card"><div class="row" style="justify-content:space-between"><h3>Lokasi rak (${B.length})</h3>${w ? `<button class="btn sm" data-bin-add="${wh}">${icon('plus', 14)} Lokasi</button>` : ''}</div>${dataTable([{ h: 'Urutan', cls: 'num', f: b => num(b.seq) }, { h: 'Kode', f: b => `<b>${esc(b.code)}</b>` }, { h: 'Zona', f: b => esc(b.zone || '') }, { h: 'Barang', cls: 'num', f: b => I.filter(i => itemBin(i, wh) === b.code).length }, { h: '', cls: 'right', f: b => w ? `<button class="icon-btn" data-bin-del="${b.id}">${icon('trash', 16)}</button>` : '' }], B, { empty: 'Belum ada lokasi. Tambahkan kode rak seperti A-01-1 (lorong-rak-tingkat).' })}
      <p class="muted small">Urutan menentukan jalur ambil: beri angka kecil untuk rak terdekat dari pintu dan naik mengikuti arah jalan.</p></div>
      <div class="card"><h3>Barang per lokasi</h3><form data-bin-f onsubmit="return false">${dataTable([{ h: 'Barang', f: i => esc(i.name) + `<div class="muted small">${esc(i.sku || '')}</div>` }, { h: 'Stok', cls: 'num', f: i => _nf.format(qtyOnHand(i, wh)) }, { h: 'Lokasi', f: i => `<select class="input" name="b_${i.id}" ${w ? '' : 'disabled'}><option value="">—</option>${B.map(b => `<option ${b.code === itemBin(i, wh) ? 'selected' : ''}>${esc(b.code)}</option>`).join('')}</select>` }], I, { empty: 'Belum ada barang persediaan.' })}${w && I.length ? `<button class="btn primary" data-bin-save="${wh}">Simpan lokasi</button>` : ''}</form></div></div>`;
  }
  const open = DB.salesOrders.filter(so => !['closed', 'paid', 'est-accepted'].includes(soStatus(so).key) && (!so.warehouseId || so.warehouseId === wh)).sort((a, b) => String(a.shipDate || a.date).localeCompare(String(b.shipDate || b.date)));
  const sel = (params.so || '').split(',').filter(Boolean), P = sel.length ? pickList(sel, wh) : [];
  return head + `<div class="grid g2"><div class="card"><h3>Pesanan siap diambil (${open.length})</h3><form data-pk-f onsubmit="return false">${dataTable([{ h: '', f: so => `<input type="checkbox" name="so" value="${so.id}" ${sel.includes(so.id) ? 'checked' : ''}>` }, { h: 'Pesanan', f: so => `<a href="#" data-open="salesOrder" data-id="${so.id}">${esc(so.number)}</a>` }, { h: 'Pelanggan', f: so => esc(getCustomer(so.customerId)?.name || '') }, { h: 'Kirim', f: so => fmtDate(so.shipDate || so.date) }, { h: 'Status', f: so => so.pickedAt ? `<span class="pill st-paid">Diambil ${fmtDate(so.pickedAt.slice(0, 10))}</span>` : `<span class="pill st-${soStatus(so).key}">${soStatus(so).label}</span>` }], open, { empty: 'Tidak ada pesanan terbuka.' })}
    ${open.length ? '<button class="btn primary" data-pk-go>Buat daftar ambil</button>' : ''}</form></div>
    <div class="card pick-doc"><div class="row" style="justify-content:space-between"><h3>Daftar ambil ${esc(whName(wh))}</h3>${P.length ? `<div class="row" style="gap:6px"><button class="btn sm" data-pk-print>${icon('print', 14)} Cetak</button>${w ? `<button class="btn sm primary" data-pk-done="${sel.join(',')}">Tandai sudah diambil</button>` : ''}</div>` : ''}</div>
    ${P.length ? `<p class="small muted">${sel.length} pesanan · ${P.length} baris · ${fmtDate(todayISO())}</p>` + dataTable([{ h: 'Lokasi', f: x => x.bin ? `<b>${esc(x.bin)}</b>` : '<span class="muted">tanpa lokasi</span>' }, { h: 'Barang', f: x => esc(x.name) + `<div class="muted small">${esc(x.sku)}</div>` }, { h: 'Ambil', cls: 'num', f: x => `<b>${_nf.format(x.qty)}</b> ${esc(x.unit)}` }, { h: 'Stok', cls: 'num', f: x => `<span class="${x.short ? 'neg' : ''}">${_nf.format(x.onHand)}</span>` }, { h: 'Untuk', f: x => x.orders.map(o => `${esc(o.so)} (${_nf.format(o.qty)})`).join(', ') }, { h: '✓', f: () => '<span class="pick-box"></span>' }], P) + (P.some(x => x.short) ? '<p class="neg small">Sebagian barang stoknya kurang di gudang ini.</p>' : '') : '<p class="muted">Pilih pesanan di kiri.</p>'}</div></div>`;
}
function openBinAdd(wh) {
  const B = DB.bins.filter(b => b.warehouseId === wh), seq = Math.max(0, ...B.map(b => num(b.seq))) + 10;
  const m = openModal({ title: 'Lokasi rak', body: `<form data-bf onsubmit="return false"><div class="grid g3">${field('Kode *', '<input class="input" name="code" placeholder="A-01-1">')}${field('Zona', '<input class="input" name="zone" placeholder="Barang cepat laku">')}${field('Urutan jalur', `<input class="input num" type="number" name="seq" value="${seq}">`)}</div>${field('Atau buat banyak sekaligus', '<input class="input" name="bulk" placeholder="A-01..A-12 (awalan, nomor awal..akhir)">')}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => {
    const f = $('[data-bf]', m.el), out = [], bulk = f.bulk.value.trim().match(/^(.*?)(\d+)\.\.(?:\1)?(\d+)$/);
    if (bulk) { const [, pre, a, b] = bulk, w = a.length; for (let n = +a, s = num(f.seq.value); n <= +b && out.length < 500; n++, s += 10) out.push({ code: pre + String(n).padStart(w, '0'), seq: s }); } else if (f.code.value.trim()) out.push({ code: f.code.value.trim(), seq: num(f.seq.value) });
    const fresh = out.filter(x => !B.some(b => b.code === x.code)); if (!fresh.length) return toast('Isi kode baru', 'err');
    try { await commitBatch(fresh.map(x => ({ coll: 'bins', data: { id: uid(), warehouseId: wh, code: x.code, zone: f.zone.value.trim(), seq: x.seq } })), 'Lokasi rak'); m.close(); toast(`${fresh.length} lokasi ditambahkan`); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

CLICK_EXT.push(
  ['[data-veh]', (x, e, { W }) => { e.preventDefault(); return W(() => openVehicle(x.dataset.veh || null)); }],
  ['[data-vlog]', (x, e, { W }) => W(() => { const [id, k] = x.dataset.vlog.split('|'); openVehLog(id, k); })],
  ['[data-trip]', (x, e, { W }) => { e.preventDefault(); return W(() => openTrip(x.dataset.trip || null)); }],
  ['[data-cv-new]', (x, e, { W }) => W(() => openCanvasNew())],
  ['[data-cv-sale]', (x, e, { W }) => W(() => openCanvasSale(x.dataset.cvSale))],
  ['[data-cv-pay]', (x, e, { W }) => W(() => openCanvasPay(x.dataset.cvPay))],
  ['[data-cv-close]', (x, e, { W }) => W(() => openCanvasClose(x.dataset.cvClose))],
  ['[data-pk-go]', x => { const ids = $$('[data-pk-f] [name=so]:checked').map(c => c.value); if (!ids.length) return toast('Pilih pesanan', 'err'); setQuery({ ...currentRoute.params, so: ids.join(',') }); }],
  ['[data-pk-print]', () => { document.body.classList.add('pick-print'); window.print(); setTimeout(() => document.body.classList.remove('pick-print'), 500); }],
  ['[data-pk-done]', (x, e, { W }) => W(async () => { const at = new Date().toISOString(); try { await commitBatch(x.dataset.pkDone.split(',').map(id => ({ coll: 'salesOrders', data: { ...byId('salesOrders', id), pickedAt: at } })), 'Picking'); toast('Pesanan ditandai sudah diambil'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-bin-add]', (x, e, { W }) => W(() => openBinAdd(x.dataset.binAdd))],
  ['[data-bin-del]', (x, e, { W }) => W(async () => { if (!confirm('Hapus lokasi ini?')) return; try { await commitBatch([{ coll: 'bins', id: x.dataset.binDel, delete: true }], 'Lokasi rak'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-bin-save]', (x, e, { W }) => W(async () => {
    const wh = x.dataset.binSave, f = $('[data-bin-f]'), ops = [];
    for (const it of DB.items.filter(i => i.type === 'inventory' && i.active !== false)) { const el = f['b_' + it.id]; if (!el || el.value === itemBin(it, wh)) continue; const bins = { ...(it.bins || {}) }; if (el.value) bins[wh] = el.value; else delete bins[wh]; ops.push({ coll: 'items', data: { ...it, bins } }); }
    if (!ops.length) return toast('Tidak ada perubahan'); try { await commitBatch(ops, 'Lokasi barang'); toast(`${ops.length} barang diperbarui`); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  })],
);
document.addEventListener('change', e => { if (e.target.matches('[data-pk-wh]')) setQuery({ ...currentRoute.params, wh: e.target.value, so: '' }); });
document.addEventListener('submit', e => { const f = e.target.closest('[data-fl-f]'); if (!f) return; e.preventDefault(); setQuery({ v: 'stats', from: f.from.value, to: f.to.value }); });
