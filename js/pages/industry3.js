'use strict';
/* =========================================================
   Batch AL (usaha khusus) — Hotel, Klinik/apotek, Pertanian & peternakan (PSAK 69)
   ========================================================= */
Object.assign(IND_MODS, {
  hotel: ['Hotel & penginapan', 'Kamar & status kebersihan, reservasi, check-in/out, folio tamu, posting tarif kamar harian (night audit), PBJT perhotelan, okupansi/ADR/RevPAR.', '#/hotel'],
  clinic: ['Klinik & apotek', 'Rekam pasien, kunjungan & diagnosis, resep dengan stok obat per batch/kedaluwarsa, tagihan jasa medis & obat, peringatan alergi.', '#/clinic'],
  agri: ['Pertanian & peternakan', 'Siklus tanam/ternak, biaya dikapitalisasi ke aset biologis, nilai wajar dikurangi biaya menjual (PSAK 69), panen ke persediaan, biaya per siklus.', '#/agri'],
});
Object.assign(IND_ACCTS, {
  hotel: [['4-4900', 'Pendapatan Kamar', 'income', 'hotel_room'], ['4-4910', 'Pendapatan Lain Hotel (F&B, laundry)', 'income', 'hotel_other'], ['2-2770', 'Uang Muka Tamu', 'ocl', 'hotel_dep']],
  clinic: [['4-4950', 'Pendapatan Jasa Medis', 'income', 'clinic_svc'], ['4-4960', 'Pendapatan Obat & Alkes', 'income', 'clinic_drug']],
  agri: [['1-1450', 'Aset Biologis', 'oca', 'bio_asset'], ['1-1460', 'Persediaan Hasil Panen', 'oca', 'agri_inv'], ['7-7350', 'Keuntungan (Kerugian) Nilai Wajar Aset Biologis', 'oi', 'bio_fv'], ['5-5300', 'Beban Pokok Hasil Panen Terjual', 'cogs', 'agri_cogs']],
});
const ind3Inv = (customerId, date, lines, extra = {}, alloc = numberAllocator()) => { const cu = getCustomer(customerId) || {}; return { id: uid(), number: alloc('invoice'), date, dueDate: date, customerId, email: cu.email || '', billAddr: cu.address || '', terms: 0, taxRate: 0, discountPct: 0, currency: HOME_CUR, fxRate: 1, lines, created: new Date().toISOString(), ...extra }; };

/* ---------------------------------------------------------
   1. Hotel
   --------------------------------------------------------- */
const hotelCfg = () => ({ pbjt: 10, checkout: '12:00', ...(DB.company.hotel || {}) });
const ROOM_ST = { clean: ['Bersih', 'paid'], dirty: ['Kotor', 'partial'], ooo: ['Tidak dapat dipakai', 'overdue'] };
const stayNights = s => Math.max(1, daysBetween(s.checkIn, s.checkOut));
const stayOverlap = (roomId, from, to, exceptId) => DB.hotelStays.find(s => s.id !== exceptId && s.roomId === roomId && !['cancel', 'out'].includes(s.status) && s.checkIn < to && from < s.checkOut);
/* Malam yang belum diposting ke folio s.d. tanggal audit (malam = tanggal menginap, tidak termasuk tanggal check-out) */
function nightAuditCharges(s, upto) {
  const posted = new Set((s.charges || []).filter(c => c.kind === 'room').map(c => c.date)), out = [];
  for (let d = s.checkIn; d < s.checkOut && d <= upto; d = addDays(d, 1)) if (!posted.has(d)) out.push({ id: uid(), date: d, kind: 'room', desc: `Kamar ${byId('hotelRooms', s.roomId)?.name || ''} — malam ${fmtDate(d)}`, amount: num(s.rate) });
  return out;
}
const folioTotal = s => round2(sum(s.charges || [], c => num(c.amount)));
function hotelStats(month) {
  const from = month + '-01', to = addDays(monthEnd(from), 1), days = daysBetween(from, to), rooms = DB.hotelRooms.filter(r => r.status !== 'ooo').length;
  let sold = 0, rev = 0;
  for (const s of DB.hotelStays.filter(s => s.status !== 'cancel')) for (let d = s.checkIn; d < s.checkOut; d = addDays(d, 1)) if (d >= from && d < to) { sold++; rev += num(s.rate); }
  return { rooms, avail: rooms * days, sold, occ: rooms ? sold / (rooms * days) * 100 : 0, adr: sold ? rev / sold : 0, revpar: rooms ? rev / (rooms * days) : 0, rev };
}
function hotelCheckoutOps(s, date, alloc = numberAllocator()) {
  const c = hotelCfg(), room = sysAcct('hotel_room')?.id, oth = sysAcct('hotel_other')?.id;
  const lines = (s.charges || []).map(ch => ({ itemId: '', desc: ch.desc, qty: 1, rate: num(ch.amount), taxable: true, incAcct: ch.kind === 'room' ? room : oth }));
  const inv = ind3Inv(s.customerId, date, lines, { taxRate: num(c.pbjt), taxKind: 'pbjt', hotelStayId: s.id, memo: `Folio ${s.guest} · ${fmtDate(s.checkIn)}–${fmtDate(s.checkOut)}` }, alloc);
  const ops = [{ coll: 'invoices', data: inv }, { coll: 'hotelStays', data: { ...s, status: 'out', outAt: date, invoiceId: inv.id } }];
  const r = byId('hotelRooms', s.roomId); if (r) ops.push({ coll: 'hotelRooms', data: { ...r, status: 'dirty' } });
  return ops;
}
function pageHotel(params) {
  const head = pageHead('Hotel', '', 'Kamar, reservasi, check-in/out, folio tamu, posting tarif kamar harian, dan statistik okupansi. Tagihan dikenai PBJT jasa perhotelan.') + indTabs('#/hotel');
  if (!indOn('hotel')) return head + indGate('hotel');
  const v = ['rooms', 'res', 'stats'].includes(params.v) ? params.v : 'rooms', w = can('write'), today = todayISO();
  const seg = `<nav class="seg">${[['rooms', 'Kamar hari ini'], ['res', 'Reservasi'], ['stats', 'Okupansi']].map(([k, l]) => `<a href="#/hotel?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  const tools = `<div class="filters">${w ? `<button class="btn primary" data-stay>${icon('plus', 16)} Reservasi</button><button class="btn" data-room>${icon('plus', 16)} Kamar</button><button class="btn" data-naudit>Night audit s.d. hari ini</button>` : ''}${can('admin') ? `<button class="btn ghost" data-hotel-cfg>${icon('gear', 16)} PBJT ${hotelCfg().pbjt}%</button>` : ''}</div>`;
  if (v === 'stats') {
    const M = Array.from({ length: 6 }, (_, i) => ymAdd(today.slice(0, 7), -i)), S = M.map(m => [m, hotelStats(m)]);
    return head + seg + dataTable([{ h: 'Bulan', f: ([m]) => periodName(m) }, { h: 'Kamar tersedia', cls: 'num', f: ([, s]) => _nf.format(s.avail) }, { h: 'Kamar terjual', cls: 'num', f: ([, s]) => _nf.format(s.sold) }, { h: 'Okupansi', cls: 'num', f: ([, s]) => _nf.format(Math.round(s.occ * 10) / 10) + '%' }, { h: 'ADR', cls: 'num', f: ([, s]) => money(Math.round(s.adr)) }, { h: 'RevPAR', cls: 'num', f: ([, s]) => money(Math.round(s.revpar)) }, { h: 'Pendapatan kamar', cls: 'num', f: ([, s]) => money(s.rev) }], S) +
      '<p class="muted small">ADR = pendapatan kamar ÷ kamar terjual; RevPAR = pendapatan kamar ÷ kamar tersedia. Kamar berstatus "tidak dapat dipakai" tidak dihitung sebagai tersedia.</p>';
  }
  if (v === 'res') {
    const D = Array.from({ length: 14 }, (_, i) => addDays(today, i));
    const cell = (r, d) => { const s = DB.hotelStays.find(s => s.roomId === r.id && !['cancel'].includes(s.status) && s.checkIn <= d && d < s.checkOut); return `<td class="${s ? 'occ st-' + s.status : ''}" title="${s ? esc(s.guest) : ''}">${s && s.checkIn === d ? `<a href="#" data-stay="${s.id}">${esc(s.guest.split(' ')[0])}</a>` : s ? '·' : ''}</td>`; };
    return head + seg + tools + `<div class="table-wrap"><table class="table compact hotel-grid"><thead><tr><th>Kamar</th>${D.map(d => `<th class="center">${d.slice(8)}/${d.slice(5, 7)}</th>`).join('')}</tr></thead><tbody>${DB.hotelRooms.map(r => `<tr><td><b>${esc(r.name)}</b> <span class="muted small">${esc(r.type || '')}</span></td>${D.map(d => cell(r, d)).join('')}</tr>`).join('')}</tbody></table></div>` +
      dataTable([{ h: 'Tamu', f: s => `<a href="#" data-stay="${s.id}">${esc(s.guest)}</a>` }, { h: 'Kamar', f: s => esc(byId('hotelRooms', s.roomId)?.name || '') }, { h: 'Check-in', f: s => fmtDate(s.checkIn) }, { h: 'Check-out', f: s => fmtDate(s.checkOut) }, { h: 'Malam', cls: 'num', f: s => stayNights(s) }, { h: 'Tarif', cls: 'num', f: s => money(num(s.rate)) }, { h: 'Status', f: s => ({ reserved: 'Reservasi', in: 'Menginap', out: 'Selesai', cancel: 'Batal' })[s.status] }],
        DB.hotelStays.filter(s => s.status === 'reserved' || s.status === 'in').sort((a, b) => a.checkIn.localeCompare(b.checkIn)), { empty: 'Tidak ada reservasi aktif.' });
  }
  const St = hotelStats(today.slice(0, 7)), inHouse = DB.hotelStays.filter(s => s.status === 'in');
  const roomCard = r => { const s = DB.hotelStays.find(s => s.roomId === r.id && s.status === 'in'), arr = DB.hotelStays.find(s => s.roomId === r.id && s.status === 'reserved' && s.checkIn === today);
    return `<div class="card room-card"><div class="row" style="justify-content:space-between"><b>${esc(r.name)}</b><span class="pill st-${ROOM_ST[r.status || 'clean'][1]}">${ROOM_ST[r.status || 'clean'][0]}</span></div><div class="muted small">${esc(r.type || '')} · ${money(num(r.rate))}</div>
      ${s ? `<div>${esc(s.guest)} · s.d. ${fmtDate(s.checkOut)}</div><div class="small">Folio ${money(folioTotal(s))}</div>${w ? `<div class="row" style="gap:4px"><button class="btn sm" data-charge="${s.id}">Tagihan lain</button><button class="btn sm primary" data-checkout="${s.id}">Check-out</button></div>` : ''}`
        : arr ? `<div>Kedatangan: ${esc(arr.guest)}</div>${w ? `<button class="btn sm primary" data-checkin="${arr.id}">Check-in</button>` : ''}` : '<div class="muted small">Kosong</div>'}
      ${w ? `<div class="row" style="gap:4px;align-items:center"><span class="muted small">Tandai:</span>${Object.keys(ROOM_ST).filter(k => k !== (r.status || 'clean')).map(k => `<button class="btn sm ghost" data-rst="${r.id}|${k}">${ROOM_ST[k][0]}</button>`).join('')}</div>` : ''}</div>`; };
  return head + seg + tools + `<div class="kpis row"><div class="kpi"><span>Tamu menginap</span><b>${inHouse.length}</b></div><div class="kpi"><span>Kedatangan hari ini</span><b>${DB.hotelStays.filter(s => s.status === 'reserved' && s.checkIn === today).length}</b></div><div class="kpi"><span>Keberangkatan hari ini</span><b>${inHouse.filter(s => s.checkOut <= today).length}</b></div><div class="kpi"><span>Okupansi bulan ini</span><b>${_nf.format(Math.round(St.occ * 10) / 10)}%</b></div></div>
    <div class="ind-grid">${DB.hotelRooms.map(roomCard).join('') || '<div class="empty">Belum ada kamar.</div>'}</div>`;
}
function openRoom(id) {
  const r = id ? structuredClone(byId('hotelRooms', id)) : { name: '', type: 'Standard', rate: '', floor: '', status: 'clean' };
  const m = openModal({ title: id ? 'Kamar ' + r.name : 'Kamar baru', body: `<form data-rf onsubmit="return false"><div class="grid g2">${field('Nomor/nama kamar *', `<input class="input" name="name" value="${esc(r.name)}">`)}${field('Tipe', `<input class="input" name="type" value="${esc(r.type || '')}">`)}${field('Tarif per malam', `<input class="input num" type="number" name="rate" value="${r.rate}">`)}${field('Lantai', `<input class="input" name="floor" value="${esc(r.floor || '')}">`)}</div></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-rf]', m.el); if (!f.name.value.trim()) return toast('Isi nama kamar', 'err'); try { await commitBatch([{ coll: 'hotelRooms', data: { ...r, id: id || uid(), name: f.name.value.trim(), type: f.type.value.trim(), rate: num(f.rate.value), floor: f.floor.value.trim() } }], 'Kamar'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}
function openStay(id) {
  if (!DB.hotelRooms.length) return toast('Tambahkan kamar dulu', 'err');
  const s = id ? structuredClone(byId('hotelStays', id)) : { guest: '', customerId: '', roomId: DB.hotelRooms[0].id, checkIn: todayISO(), checkOut: addDays(todayISO(), 1), rate: num(DB.hotelRooms[0].rate), deposit: 0, status: 'reserved', charges: [], idNo: '', phone: '' };
  const ro = s.status === 'out' || s.status === 'cancel';
  const m = openModal({ title: id ? 'Reservasi ' + s.guest : 'Reservasi baru', body: `<form data-sf onsubmit="return false"><div class="grid g2">${field('Nama tamu *', `<input class="input" name="guest" value="${esc(s.guest)}">`)}${field('Ditagihkan ke (pelanggan)', `<select class="input" name="cust"><option value="">— Tamu umum (buat otomatis) —</option>${options(DB.customers, s.customerId)}</select>`)}
    ${field('No. identitas', `<input class="input" name="idNo" value="${esc(s.idNo || '')}">`)}${field('Telepon', `<input class="input" name="phone" value="${esc(s.phone || '')}">`)}
    ${field('Kamar', `<select class="input" name="room">${DB.hotelRooms.map(r => `<option value="${r.id}" data-rate="${num(r.rate)}" ${r.id === s.roomId ? 'selected' : ''}>${esc(r.name)} · ${esc(r.type || '')}</option>`).join('')}</select>`)}${field('Tarif per malam', `<input class="input num" type="number" name="rate" value="${s.rate}">`)}
    ${field('Check-in', `<input class="input" type="date" name="ci" value="${s.checkIn}">`)}${field('Check-out', `<input class="input" type="date" name="co" value="${s.checkOut}">`)}</div><p class="small" data-sf-sum></p>
    ${(s.charges || []).length ? `<h4>Folio</h4>` + dataTable([{ h: 'Tanggal', f: c => fmtDate(c.date) }, { h: 'Keterangan', f: c => esc(c.desc) }, { h: 'Jumlah', cls: 'num', f: c => money(num(c.amount)) }], s.charges) : ''}</form>`,
    footer: `${id && !ro && s.status === 'reserved' ? '<button class="btn ghost danger" data-cancel>Batalkan reservasi</button>' : ''}${s.invoiceId ? `<button class="btn" data-open="invoice" data-id="${s.invoiceId}">Lihat faktur</button>` : ''}<button class="btn" data-close>Tutup</button>${ro ? '' : '<button class="btn primary" data-ok>Simpan</button>'}` });
  const f = $('[data-sf]', m.el), sm = () => { const n = Math.max(0, daysBetween(f.ci.value, f.co.value)); $('[data-sf-sum]', f).textContent = `${n} malam × ${money(num(f.rate.value))} = ${money(n * num(f.rate.value))} (sebelum PBJT)`; };
  f.room.addEventListener('change', () => { f.rate.value = f.room.selectedOptions[0].dataset.rate; sm(); }); f.addEventListener('input', sm); sm();
  const ok = $('[data-ok]', m.el); if (ok) ok.onclick = async () => {
    if (!f.guest.value.trim()) return toast('Isi nama tamu', 'err'); if (!(f.co.value > f.ci.value)) return toast('Tanggal check-out harus setelah check-in', 'err');
    const clash = stayOverlap(f.room.value, f.ci.value, f.co.value, id); if (clash) return toast(`Kamar terisi oleh ${clash.guest} (${fmtDate(clash.checkIn)}–${fmtDate(clash.checkOut)})`, 'err');
    const ops = []; let cid = f.cust.value;
    if (!cid) { const cu = { id: uid(), name: f.guest.value.trim(), phone: f.phone.value.trim(), email: '', address: '', active: true, hotelGuest: true }; ops.push({ coll: 'customers', data: cu }); cid = cu.id; }
    ops.push({ coll: 'hotelStays', data: { ...s, id: id || uid(), guest: f.guest.value.trim(), customerId: cid, idNo: f.idNo.value.trim(), phone: f.phone.value.trim(), roomId: f.room.value, rate: num(f.rate.value), checkIn: f.ci.value, checkOut: f.co.value } });
    try { await commitBatch(ops, 'Reservasi'); m.close(); toast('Reservasi disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
  const cn = $('[data-cancel]', m.el); if (cn) cn.onclick = async () => { if (!confirm('Batalkan reservasi?')) return; try { await commitBatch([{ coll: 'hotelStays', data: { ...s, status: 'cancel' } }], 'Batal reservasi'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}
function openCharge(id) {
  const s = byId('hotelStays', id);
  const m = openModal({ title: 'Tagihan lain · ' + s.guest, body: `<form data-cf onsubmit="return false"><div class="grid g3">${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Jenis', '<select class="input" name="kind"><option value="fnb">Makanan & minuman</option><option value="laundry">Laundry</option><option value="minibar">Minibar</option><option value="other">Lainnya</option></select>')}${field('Jumlah', '<input class="input num" type="number" name="amount">')}</div>${field('Keterangan', '<input class="input" name="desc">')}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Tambah ke folio</button>' });
  $('[data-ok]', m.el).onclick = async () => {
    const f = $('[data-cf]', m.el), a = num(f.amount.value); if (!(a > 0)) return toast('Isi jumlah', 'err');
    const c = { id: uid(), date: f.date.value, kind: f.kind.value, desc: f.desc.value.trim() || f.kind.selectedOptions[0].textContent, amount: a };
    try { await commitBatch([{ coll: 'hotelStays', data: { ...s, charges: [...(s.charges || []), c] } }], 'Folio'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

/* ---------------------------------------------------------
   2. Klinik & apotek
   --------------------------------------------------------- */
const mrnNext = () => 'RM-' + String(DB.patients.length + 1).padStart(5, '0');
const patientAge = (dob, at = todayISO()) => dob ? Math.floor(daysBetween(dob, at) / 365.25) : null;
/* Peringatan alergi: nama obat/kandungan yang memuat kata alergi pasien */
function allergyHits(p, itemIds) {
  const al = String(p.allergies || '').toLowerCase().split(/[,;\n]+/).map(s => s.trim()).filter(s => s.length > 2);
  return itemIds.map(id => getItem(id)).filter(Boolean).filter(it => al.some(a => (it.name + ' ' + (it.desc || '')).toLowerCase().includes(a))).map(it => it.name);
}
/* Obat/lot yang kedaluwarsa dalam n hari */
function drugExpiry(days = 90, at = todayISO()) {
  const lim = addDays(at, days), out = [];
  for (const it of DB.items.filter(i => i.type === 'inventory' && i.tracking === 'lot')) for (const b of lotBalances(it.id)) if (b.exp && b.left > 0 && b.exp <= lim) out.push({ it, ...b, days: daysBetween(at, b.exp) });
  return out.sort((a, b) => a.exp.localeCompare(b.exp));
}
function visitInvoiceOps(v, alloc = numberAllocator()) {
  const p = byId('patients', v.patientId), svc = sysAcct('clinic_svc')?.id, drug = sysAcct('clinic_drug')?.id, tr = num(DB.company.clinic?.drugTax);
  const lines = [...(v.services || []).map(s => ({ itemId: '', desc: s.desc, qty: 1, rate: num(s.rate), taxable: false, incAcct: svc })),
    ...(v.rx || []).map(r => { const it = getItem(r.itemId) || {}; return { itemId: r.itemId, desc: `${it.name || 'Obat'}${r.dose ? ' — ' + r.dose : ''}`, qty: num(r.qty), rate: num(r.rate ?? it.price), taxable: !!tr, incAcct: drug }; })];
  const inv = ind3Inv(p.customerId, v.date, lines, { taxRate: tr, visitId: v.id, memo: `Kunjungan ${p.mrn} ${p.name}` }, alloc);
  return [{ coll: 'invoices', data: inv }, { coll: 'visits', data: { ...v, status: 'billed', invoiceId: inv.id } }];
}
function pageClinic(params) {
  const head = pageHead('Klinik & Apotek', '', 'Data pasien, kunjungan dengan diagnosis dan tindakan, resep yang mengurangi stok obat (FEFO per batch), dan tagihan pasien. Jasa pelayanan kesehatan medis tidak dikenai PPN.') + indTabs('#/clinic');
  if (!indOn('clinic')) return head + indGate('clinic');
  const v = ['visits', 'patients', 'expiry'].includes(params.v) ? params.v : 'visits', w = can('write'), q = (params.q || '').toLowerCase();
  const seg = `<nav class="seg">${[['visits', 'Kunjungan'], ['patients', 'Pasien'], ['expiry', 'Kedaluwarsa obat']].map(([k, l]) => `<a href="#/clinic?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}<a href="#/bpjs-claims">Klaim BPJS</a></nav>`;
  const tools = `<div class="filters">${w ? `<button class="btn primary" data-visit>${icon('plus', 16)} Kunjungan</button><button class="btn" data-pat>${icon('plus', 16)} Pasien</button>` : ''}</div>`;
  const E = drugExpiry(90);
  if (v === 'expiry') return head + seg + dataTable([{ h: 'Obat', f: x => esc(x.it.name) }, { h: 'Lot/batch', f: x => esc(x.lot) }, { h: 'Kedaluwarsa', f: x => `${fmtDate(x.exp)} <span class="pill ${x.days < 0 ? 'st-overdue' : x.days <= 30 ? 'st-partial' : 'st-open'}">${x.days < 0 ? 'Lewat ' + -x.days + ' hari' : x.days + ' hari lagi'}</span>` }, { h: 'Sisa', cls: 'num', f: x => _nf.format(x.left) }, { h: 'Nilai (HPP)', cls: 'num', f: x => money(x.left * num(x.it.cost)) }], E, { empty: 'Tidak ada obat yang kedaluwarsa dalam 90 hari. Aktifkan pelacakan lot pada produk obat.' }) +
    '<p class="muted small">Obat kedaluwarsa wajib dipisahkan dan dimusnahkan dengan berita acara (disaksikan dinas kesehatan untuk narkotika/psikotropika); catat sebagai penyesuaian stok.</p>';
  if (v === 'patients') {
    const L = DB.patients.filter(p => !q || (p.name + ' ' + p.mrn + ' ' + (p.phone || '')).toLowerCase().includes(q));
    return head + seg + tools + dataTable([{ h: 'No. RM', f: p => esc(p.mrn) }, { h: 'Nama', f: p => `<a href="#" data-pat="${p.id}">${esc(p.name)}</a>${p.allergies ? ' <span class="pill st-overdue" title="Alergi">⚠ ' + esc(p.allergies) + '</span>' : ''}` }, { h: 'Umur', cls: 'num', f: p => patientAge(p.dob) ?? '' }, { h: 'Penjamin', f: p => esc(p.insurer || 'Umum') }, { h: 'Kunjungan', cls: 'num', f: p => DB.visits.filter(x => x.patientId === p.id).length }, { h: 'Terakhir', f: p => { const x = DB.visits.filter(x => x.patientId === p.id).sort((a, b) => b.date.localeCompare(a.date))[0]; return x ? fmtDate(x.date) : '—'; } }], L, { empty: 'Belum ada pasien.' });
  }
  const today = todayISO(), L = DB.visits.slice().sort((a, b) => b.date.localeCompare(a.date) || String(b.created).localeCompare(String(a.created))).slice(0, 200);
  return head + seg + tools + `<div class="kpis row"><div class="kpi"><span>Kunjungan hari ini</span><b>${DB.visits.filter(x => x.date === today).length}</b></div><div class="kpi"><span>Kunjungan bulan ini</span><b>${DB.visits.filter(x => x.date.slice(0, 7) === today.slice(0, 7)).length}</b></div><div class="kpi"><span>Belum ditagih</span><b>${DB.visits.filter(x => x.status !== 'billed').length}</b></div><div class="kpi ${E.length ? 'warn' : ''}"><span>Lot obat ≤ 90 hari kedaluwarsa</span><b>${E.length}</b></div></div>` +
    dataTable([{ h: 'Tanggal', f: x => fmtDate(x.date) }, { h: 'Pasien', f: x => { const p = byId('patients', x.patientId) || {}; return `<a href="#" data-visit="${x.id}">${esc(p.name || '?')}</a><div class="muted small">${esc(p.mrn || '')}</div>`; } }, { h: 'Dokter', f: x => esc(x.doctor || '') }, { h: 'Diagnosis', f: x => esc(x.diagnosis || '') }, { h: 'Resep', cls: 'num', f: x => (x.rx || []).length }, { h: 'Status', f: x => x.invoiceId ? `<a href="#" data-open="invoice" data-id="${x.invoiceId}">${esc(getTxn('invoice', x.invoiceId)?.number || 'Ditagih')}</a>` : '<span class="pill st-partial">Belum ditagih</span>' }], L, { empty: 'Belum ada kunjungan.' }) +
    '<p class="muted small">Rekam medis bersifat rahasia (Permenkes 24/2022) dan termasuk data pribadi spesifik (UU PDP): batasi akses modul ini. BukuKas bukan sistem rekam medis elektronik yang terhubung SATUSEHAT.</p>';
}
function openPatient(id) {
  const p = id ? structuredClone(byId('patients', id)) : { mrn: mrnNext(), name: '', dob: '', gender: '', phone: '', address: '', allergies: '', insurer: '', nik: '' };
  const m = openModal({ title: id ? p.name : 'Pasien baru', body: `<form data-pf onsubmit="return false"><div class="grid g2">${field('No. rekam medis', `<input class="input" name="mrn" value="${esc(p.mrn)}">`)}${field('Nama *', `<input class="input" name="name" value="${esc(p.name)}">`)}${field('NIK', `<input class="input" name="nik" value="${esc(p.nik || '')}">`)}${field('Tanggal lahir', `<input class="input" type="date" name="dob" value="${p.dob || ''}">`)}
    ${field('Jenis kelamin', `<select class="input" name="gender"><option value="">—</option><option value="L" ${p.gender === 'L' ? 'selected' : ''}>Laki-laki</option><option value="P" ${p.gender === 'P' ? 'selected' : ''}>Perempuan</option></select>`)}${field('Telepon', `<input class="input" name="phone" value="${esc(p.phone || '')}">`)}${field('Penjamin', `<input class="input" name="insurer" value="${esc(p.insurer || '')}" placeholder="Umum / asuransi">`)}${field('Alergi obat (pisahkan koma)', `<input class="input" name="allergies" value="${esc(p.allergies || '')}">`)}</div>${field('Alamat', `<input class="input" name="address" value="${esc(p.address || '')}">`)}</form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => {
    const f = $('[data-pf]', m.el); if (!f.name.value.trim()) return toast('Isi nama pasien', 'err');
    const ops = [], v = { ...p, id: id || uid(), mrn: f.mrn.value.trim(), name: f.name.value.trim(), nik: f.nik.value.trim(), dob: f.dob.value, gender: f.gender.value, phone: f.phone.value.trim(), insurer: f.insurer.value.trim(), allergies: f.allergies.value.trim(), address: f.address.value.trim() };
    if (!v.customerId) { const cu = { id: uid(), name: `${v.name} (${v.mrn})`, phone: v.phone, email: '', address: v.address, active: true, patient: true }; ops.push({ coll: 'customers', data: cu }); v.customerId = cu.id; }
    try { await commitBatch([...ops, { coll: 'patients', data: v }], 'Pasien'); m.close(); toast('Pasien disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openVisit(id) {
  if (!DB.patients.length) return toast('Tambahkan pasien dulu', 'err');
  const v = id ? structuredClone(byId('visits', id)) : { patientId: DB.patients[0].id, date: todayISO(), doctor: '', complaint: '', vitals: '', diagnosis: '', services: [{ desc: 'Konsultasi dokter umum', rate: num(DB.company.clinic?.consult) || 75000 }], rx: [] };
  const drugs = DB.items.filter(i => i.type === 'inventory' && i.active !== false), ro = !!v.invoiceId;
  const srow = s => `<tr data-s><td><input class="input" name="sd" value="${esc(s.desc)}"></td><td><input class="input num" type="number" name="sr" value="${s.rate}"></td><td><button type="button" class="icon-btn" data-sdel>${icon('trash', 16)}</button></td></tr>`;
  const rrow = r => `<tr data-r><td><select class="input" name="ri">${options(drugs, r.itemId, { blank: 'Pilih obat' })}</select></td><td><input class="input num" type="number" step="any" name="rq" value="${r.qty || 1}"></td><td><input class="input" name="rd" value="${esc(r.dose || '')}" placeholder="3×1 sesudah makan"></td><td class="small" data-rs></td><td><button type="button" class="icon-btn" data-rdel>${icon('trash', 16)}</button></td></tr>`;
  const m = openModal({ title: id ? 'Kunjungan' : 'Kunjungan baru', size: 'lg', body: `<form data-vf onsubmit="return false"><div class="grid g3">${field('Pasien', `<select class="input" name="pat">${DB.patients.map(p => `<option value="${p.id}" ${p.id === v.patientId ? 'selected' : ''}>${esc(p.mrn + ' · ' + p.name)}</option>`).join('')}</select>`)}${field('Tanggal', `<input class="input" type="date" name="date" value="${v.date}">`)}${field('Dokter', `<input class="input" name="doctor" value="${esc(v.doctor || '')}">`)}</div>
    <div data-allergy></div><div class="grid g3">${field('Keluhan', `<input class="input" name="complaint" value="${esc(v.complaint || '')}">`)}${field('Tanda vital', `<input class="input" name="vitals" value="${esc(v.vitals || '')}" placeholder="TD 120/80, N 80, S 36,8">`)}${field('Diagnosis (ICD-10)', `<input class="input" name="diagnosis" value="${esc(v.diagnosis || '')}" placeholder="J06.9 ISPA">`)}</div>
    <h4>Tindakan & jasa</h4><table class="table compact"><tbody data-srows>${(v.services || []).map(srow).join('')}</tbody></table><button type="button" class="btn sm" data-sadd>${icon('plus', 14)} Tindakan</button>
    <h4>Resep</h4><table class="table compact"><thead><tr><th>Obat</th><th class="num">Jumlah</th><th>Aturan pakai</th><th>Stok / lot FEFO</th><th></th></tr></thead><tbody data-rrows>${(v.rx || []).map(rrow).join('')}</tbody></table><button type="button" class="btn sm" data-radd>${icon('plus', 14)} Obat</button></form>`,
    footer: `<button class="btn" data-close>Tutup</button>${ro ? '' : '<button class="btn" data-ok>Simpan</button><button class="btn primary" data-bill>Simpan & buat tagihan</button>'}` });
  const f = $('[data-vf]', m.el), sb = $('[data-srows]', f), rb = $('[data-rrows]', f);
  const upd = () => {
    const p = byId('patients', f.pat.value), ids = $$('[name=ri]', rb).map(s => s.value).filter(Boolean), hits = allergyHits(p, ids);
    $('[data-allergy]', f).innerHTML = (p.allergies ? `<div class="alert ${hits.length ? 'err' : 'warn'}">Alergi: <b>${esc(p.allergies)}</b>${hits.length ? ` — resep memuat <b>${esc(hits.join(', '))}</b>!` : ''}</div>` : '') + (p.dob ? `<p class="muted small">Umur ${patientAge(p.dob, f.date.value)} tahun · ${esc(p.insurer || 'Umum')}</p>` : '');
    for (const tr of $$('tr[data-r]', rb)) { const it = getItem($('[name=ri]', tr).value), out = $('[data-rs]', tr); if (!it) { out.textContent = ''; continue; } const lb = it.tracking === 'lot' ? lotBalances(it.id).filter(b => b.left > 0 && !b.untracked) : []; const oh = qtyOnHand(it); out.innerHTML = `${_nf.format(oh)} ${esc(it.unit || '')}${lb[0] ? ` · lot ${esc(lb[0].lot)} exp ${fmtDate(lb[0].exp)}` : ''}${num($('[name=rq]', tr).value) > oh ? ' <span class="neg">stok kurang</span>' : ''}${lb[0]?.exp && lb[0].exp < f.date.value ? ' <span class="neg">kedaluwarsa!</span>' : ''}`; }
  };
  f.addEventListener('change', upd); f.addEventListener('input', upd); upd();
  m.el.addEventListener('click', e => { const t = e.target; if (t.closest('[data-sadd]')) sb.insertAdjacentHTML('beforeend', srow({ desc: '', rate: '' })); if (t.closest('[data-radd]')) { rb.insertAdjacentHTML('beforeend', rrow({})); upd(); } const d = t.closest('[data-sdel],[data-rdel]'); if (d) { d.closest('tr').remove(); upd(); } });
  const collect = () => ({ ...v, id: id || uid(), patientId: f.pat.value, date: f.date.value, doctor: f.doctor.value.trim(), complaint: f.complaint.value.trim(), vitals: f.vitals.value.trim(), diagnosis: f.diagnosis.value.trim(), created: v.created || new Date().toISOString(),
    services: $$('tr[data-s]', sb).map(tr => ({ desc: $('[name=sd]', tr).value.trim(), rate: num($('[name=sr]', tr).value) })).filter(s => s.desc),
    rx: $$('tr[data-r]', rb).map(tr => ({ itemId: $('[name=ri]', tr).value, qty: num($('[name=rq]', tr).value), dose: $('[name=rd]', tr).value.trim() })).filter(r => r.itemId && r.qty > 0) });
  const save = async bill => {
    const x = collect(), p = byId('patients', x.patientId), hits = allergyHits(p, x.rx.map(r => r.itemId));
    if (hits.length && !confirm(`Pasien alergi terhadap ${p.allergies}. Resep memuat ${hits.join(', ')}. Tetap simpan?`)) return;
    if (bill && !x.services.length && !x.rx.length) return toast('Tidak ada yang ditagih', 'err'); if (bill && !await closeGuard([x.date])) return;
    try { await commitBatch(bill ? visitInvoiceOps(x) : [{ coll: 'visits', data: x }], 'Kunjungan'); m.close(); toast(bill ? 'Tagihan pasien dibuat' : 'Kunjungan disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
  if (!ro) { $('[data-ok]', m.el).onclick = () => save(false); $('[data-bill]', m.el).onclick = () => save(true); }
}

/* ---------------------------------------------------------
   3. Pertanian & peternakan — PSAK 69 Agrikultur
   --------------------------------------------------------- */
const CYC_KIND = { crop: 'Tanaman semusim', livestock: 'Ternak', aqua: 'Perikanan budidaya' };
/* Jurnal siklus diberi cycleId: biaya (Dr aset biologis), nilai wajar, panen, penjualan */
function cycleStatus(c, asOf = todayISO()) {
  const B = sysAcct('bio_asset')?.id, J = DB.journals.filter(j => j.cycleId === c.id && j.date <= asOf), L = J.flatMap(j => j.lines.map(l => ({ ...l, j })));
  const on = (k, acct) => round2(sum(L.filter(l => l.acct === acct && l.j.cycleOp === k), l => num(l.debit) - num(l.credit)));
  const feed = round2(sum((DB.stockAdjustments || []).filter(a => a.cycleId === c.id && a.date <= asOf).flatMap(a => a.lines || []), l => -num(l.diff) * num(l.cost))), cost = round2(on('cost', B) + feed), fv = on('fv', B), harvest = -on('harvest', B), carrying = round2(cost + fv - harvest);
  const heads = round2(num(c.units) + sum((c.moves || []).filter(m => m.date <= asOf), m => num(m.qty)));
  const hq = round2(sum((c.harvests || []).filter(h => h.date <= asOf), h => num(h.qty)));
  return { cost, fv, harvest, carrying, heads, hq, unitCost: hq ? cost / hq : null, lastFv: (c.fvs || []).filter(x => x.date <= asOf).sort((a, b) => b.date.localeCompare(a.date))[0] };
}
function cycleJournal(c, op, date, amount, other, memo, alloc = numberAllocator()) {
  const B = sysAcct('bio_asset').id, dr = amount >= 0 ? [B, other] : [other, B], a = Math.abs(round2(amount));
  return { id: uid(), number: alloc('journal'), date, memo, cycleId: c.id, cycleOp: op, created: new Date().toISOString(), lines: [{ acct: dr[0], debit: a, credit: 0, desc: memo, classId: c.classId || '' }, { acct: dr[1], debit: 0, credit: a, desc: memo, classId: c.classId || '' }] };
}
/* Nilai wajar dikurangi biaya untuk menjual: (jumlah × harga pasar) − biaya menjual; selisih dengan nilai tercatat ke laba rugi */
function cycleFvOps(c, date, qty, price, sellCost, alloc = numberAllocator()) {
  const S = cycleStatus(c, date), fvlcts = round2(num(qty) * num(price) - num(sellCost)), diff = round2(fvlcts - S.carrying);
  const rec = { date, qty: num(qty), price: num(price), sellCost: num(sellCost), value: fvlcts, diff };
  const ops = []; if (Math.abs(diff) >= 1) { const j = cycleJournal(c, 'fv', date, diff, sysAcct('bio_fv').id, `Nilai wajar ${c.name} per ${fmtDate(date)}`, alloc); ops.push({ coll: 'journals', data: j }); rec.journalId = j.id; }
  return [...ops, { coll: 'agriCycles', data: { ...c, fvs: [...(c.fvs || []), rec] } }];
}
/* Panen: nilai tercatat (proporsional) dipindahkan ke persediaan hasil panen; bila tutup siklus, seluruh sisa nilai tercatat */
function cycleHarvestOps(c, date, qty, value, close, alloc = numberAllocator()) {
  const S = cycleStatus(c, date), amt = close ? S.carrying : Math.min(S.carrying, round2(num(value)));
  const j = { ...cycleJournal(c, 'harvest', date, -amt, sysAcct('agri_inv').id, `Panen ${c.name} ${_nf.format(num(qty))} ${c.unit || ''}`, alloc) };
  return [{ coll: 'journals', data: j }, { coll: 'agriCycles', data: { ...c, status: close ? 'closed' : c.status, harvests: [...(c.harvests || []), { date, qty: num(qty), value: amt, journalId: j.id }] } }];
}
function pageAgri(params) {
  const head = pageHead('Pertanian & Peternakan', '', 'Siklus tanam atau pemeliharaan ternak sebagai aset biologis: biaya dikapitalisasi, pengukuran nilai wajar dikurangi biaya menjual (PSAK 69), panen dipindahkan ke persediaan, dan biaya per unit hasil.') + indTabs('#/agri');
  if (!indOn('agri')) return head + indGate('agri');
  const w = can('write'), L = DB.agriCycles.map(c => ({ c, S: cycleStatus(c) })).sort((a, b) => (a.c.status === 'closed') - (b.c.status === 'closed') || b.c.start.localeCompare(a.c.start));
  const act = L.filter(x => x.c.status !== 'closed');
  return head + `<div class="filters">${w ? `<button class="btn primary" data-cyc>${icon('plus', 16)} Siklus baru</button>` : ''}${DB.agriCycles.some(c => c.kind !== 'crop') ? `<a class="btn" href="#/agri-perf">FCR, deplesi &amp; IP kandang/kolam</a>` : ''}</div>
    <div class="kpis row"><div class="kpi"><span>Siklus aktif</span><b>${act.length}</b></div><div class="kpi"><span>Aset biologis</span><b>${money(sum(act, x => x.S.carrying))}</b></div><div class="kpi"><span>Keuntungan nilai wajar (aktif)</span><b>${money(sum(act, x => x.S.fv))}</b></div><div class="kpi"><span>Ternak/populasi</span><b>${_nf.format(sum(act.filter(x => x.c.kind !== 'crop'), x => x.S.heads))}</b></div></div>` +
    dataTable([{ h: 'Siklus', f: x => `<a href="#" data-cyc="${x.c.id}"><b>${esc(x.c.name)}</b></a><div class="muted small">${esc(CYC_KIND[x.c.kind])} · ${fmtDate(x.c.start)}${x.c.status === 'closed' ? ' · selesai' : ''}</div>` }, { h: 'Populasi/luas', cls: 'num', f: x => `${_nf.format(x.c.kind === 'crop' ? num(x.c.units) : x.S.heads)} ${esc(x.c.unitLabel || '')}` },
      { h: 'Biaya dikapitalisasi', cls: 'num', f: x => money(x.S.cost) }, { h: 'Penyesuaian nilai wajar', cls: 'num', f: x => money(x.S.fv) }, { h: 'Nilai tercatat', cls: 'num', f: x => `<b>${money(x.S.carrying)}</b>${x.S.lastFv ? `<div class="muted small">NW ${fmtDate(x.S.lastFv.date)}</div>` : ''}` }, { h: 'Hasil panen', cls: 'num', f: x => x.S.hq ? `${_nf.format(x.S.hq)} ${esc(x.c.unit || '')}` : '—' }, { h: 'Biaya / unit', cls: 'num', f: x => x.S.unitCost == null ? '—' : money(Math.round(x.S.unitCost)) },
      { h: '', cls: 'right', f: x => w && x.c.status !== 'closed' ? `<button class="btn sm link" data-cyc-cost="${x.c.id}">Biaya</button>${x.c.kind !== 'crop' ? `<button class="btn sm link" data-cyc-move="${x.c.id}">Mutasi</button>` : ''}${x.c.kind !== 'crop' ? `<button class="btn sm link" data-grow-log="${x.c.id}">Recording</button>` : ''}<button class="btn sm link" data-cyc-fv="${x.c.id}">Nilai wajar</button><button class="btn sm link" data-cyc-harv="${x.c.id}">Panen</button>` : '' }], L, { empty: 'Belum ada siklus.' }) +
    `<p class="muted small">PSAK 69: aset biologis diukur pada nilai wajar dikurangi biaya untuk menjual pada setiap tanggal pelaporan, kecuali nilai wajar tidak dapat diukur andal (pakai biaya). Tanaman produktif (kelapa sawit, karet, teh) adalah aset tetap PSAK 16, bukan modul ini. Secara fiskal, keuntungan nilai wajar belum direalisasi bukan objek pajak dan biaya dikurangkan saat hasil dijual — gunakan koreksi fiskal. Penjualan hasil panen dicatat dengan faktur memakai akun Persediaan Hasil Panen → Beban Pokok Hasil Panen.</p>`;
}
function openCycle(id) {
  const c = id ? structuredClone(byId('agriCycles', id)) : { name: '', kind: 'crop', start: todayISO(), units: '', unitLabel: 'ha', unit: 'kg', classId: '', status: 'open', moves: [], fvs: [], harvests: [] };
  const projs = DB.classes.filter(x => x.kind !== 'location');
  const m = openModal({ title: id ? c.name : 'Siklus baru', body: `<form data-cyf onsubmit="return false"><div class="grid g2">${field('Nama siklus *', `<input class="input" name="name" value="${esc(c.name)}" placeholder="Padi MT-1 2026 Blok A / Broiler kandang 2">`)}${field('Jenis', `<select class="input" name="kind">${Object.entries(CYC_KIND).map(([k, l]) => `<option value="${k}" ${k === c.kind ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
    ${field('Mulai', `<input class="input" type="date" name="start" value="${c.start}">`)}${field('Luas / populasi awal', `<input class="input num" type="number" step="any" name="units" value="${c.units}">`)}${field('Satuan luas/populasi', `<input class="input" name="unitLabel" value="${esc(c.unitLabel || '')}" placeholder="ha / ekor">`)}${field('Satuan hasil panen', `<input class="input" name="unit" value="${esc(c.unit || '')}" placeholder="kg / ekor / liter">`)}
    ${field('Proyek/kelas (opsional)', `<select class="input" name="classId"><option value="">—</option>${options(projs, c.classId)}</select>`)}</div>
    ${id ? `<h4>Riwayat</h4>` + dataTable([{ h: 'Tanggal', f: x => fmtDate(x.date) }, { h: 'Kejadian', f: x => esc(x.t) }, { h: 'Nilai', cls: 'num', f: x => x.v == null ? '' : money(x.v) }], [...(c.moves || []).map(x => ({ date: x.date, t: `Mutasi ${x.type} ${x.qty > 0 ? '+' : ''}${x.qty}${x.note ? ' — ' + x.note : ''}` })), ...(c.fvs || []).map(x => ({ date: x.date, t: `Nilai wajar ${_nf.format(x.qty)} × ${money(x.price)} − ${money(x.sellCost)} (selisih ${money(x.diff)})`, v: x.value })), ...(c.harvests || []).map(x => ({ date: x.date, t: `Panen ${_nf.format(x.qty)} ${c.unit || ''}`, v: x.value }))].sort((a, b) => a.date.localeCompare(b.date)), { empty: '—' }) : ''}</form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => {
    const f = $('[data-cyf]', m.el); if (!f.name.value.trim()) return toast('Isi nama siklus', 'err');
    try { await commitBatch([{ coll: 'agriCycles', data: { ...c, id: id || uid(), name: f.name.value.trim(), kind: f.kind.value, start: f.start.value, units: num(f.units.value), unitLabel: f.unitLabel.value.trim(), unit: f.unit.value.trim(), classId: f.classId.value } }], 'Siklus'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openCycleAct(id, kind) {
  const c = byId('agriCycles', id), S = cycleStatus(c);
  const bodies = {
    cost: `${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Jenis biaya', '<input class="input" name="desc" list="agri-c"><datalist id="agri-c"><option>Bibit/benih</option><option>Pupuk</option><option>Pestisida/obat hewan</option><option>Pakan</option><option>Upah tenaga kerja</option><option>Sewa lahan</option><option>Listrik & air</option></datalist>')}${field('Jumlah', '<input class="input num" type="number" name="amt">')}${field('Dibayar dari / akun asal', acctSel('src', firstBank(), a => ['bank', 'oca', 'ocl', 'ap', 'expense', 'cogs'].includes(a.type)))}<p class="muted small">Pilih akun persediaan (pakan/pupuk) bila bahan diambil dari gudang, atau akun beban bila memindahkan biaya yang sudah dicatat.</p>`,
    move: `${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Jenis', '<select class="input" name="type"><option value="lahir">Lahir/tetas (+)</option><option value="beli">Beli (+)</option><option value="mati">Mati (−)</option><option value="jual">Jual hidup (−)</option></select>')}${field('Jumlah (ekor)', '<input class="input num" type="number" name="qty">')}${field('Catatan', '<input class="input" name="note">')}<p class="muted small">Populasi saat ini: ${_nf.format(S.heads)}. Kematian mengurangi populasi; dampak nilainya tercermin pada pengukuran nilai wajar berikutnya.</p>`,
    fv: `${field('Tanggal pengukuran', `<input class="input" type="date" name="date" value="${monthEnd(todayISO())}">`)}${field(`Jumlah (${c.kind === 'crop' ? 'perkiraan hasil, ' + (c.unit || 'kg') : 'ekor / kg hidup'})`, `<input class="input num" type="number" step="any" name="qty" value="${c.kind === 'crop' ? '' : S.heads}">`)}${field('Harga pasar per satuan', '<input class="input num" type="number" step="any" name="price">')}${field('Biaya untuk menjual (angkut, komisi)', '<input class="input num" type="number" step="any" name="sc" value="0">')}<p class="small" data-fv-sum>Nilai tercatat saat ini ${money(S.carrying)}.</p>`,
    harv: `${field('Tanggal panen', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field(`Hasil (${c.unit || 'kg'})`, '<input class="input num" type="number" step="any" name="qty">')}${field('Nilai dipindahkan ke persediaan (panen sebagian)', `<input class="input num" type="number" step="any" name="val" value="${S.carrying}">`)}<label class="check"><input type="checkbox" name="close" checked> Panen akhir — tutup siklus (seluruh nilai tercatat ${money(S.carrying)} dipindahkan)</label>`,
  };
  const m = openModal({ title: { cost: 'Biaya', move: 'Mutasi ternak', fv: 'Nilai wajar', harv: 'Panen' }[kind] + ' · ' + c.name, body: `<form data-ca onsubmit="return false"><div class="grid g2">${bodies[kind]}</div></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Catat</button>' });
  const f = $('[data-ca]', m.el);
  if (kind === 'fv') f.addEventListener('input', () => { const v = num(f.qty.value) * num(f.price.value) - num(f.sc.value); $('[data-fv-sum]', f).textContent = `Nilai wajar − biaya menjual ${money(v)} · nilai tercatat ${money(S.carrying)} · selisih ke laba rugi ${money(v - S.carrying)}`; });
  $('[data-ok]', m.el).onclick = async () => {
    const d = f.date.value; if (kind !== 'move' && !await closeGuard([d])) return;
    let ops;
    if (kind === 'cost') { const a = num(f.amt.value); if (!(a > 0)) return toast('Isi jumlah', 'err'); ops = [{ coll: 'journals', data: cycleJournal(c, 'cost', d, a, f.src.value, `${f.desc.value.trim() || 'Biaya'} — ${c.name}`) }]; }
    if (kind === 'move') { const q = Math.abs(num(f.qty.value)); if (!q) return toast('Isi jumlah', 'err'); const sg = ['mati', 'jual'].includes(f.type.value) ? -1 : 1; if (sg < 0 && q > S.heads) return toast('Melebihi populasi', 'err'); ops = [{ coll: 'agriCycles', data: { ...c, moves: [...(c.moves || []), { id: uid(), date: d, type: f.type.value, qty: sg * q, note: f.note.value.trim() }] } }]; }
    if (kind === 'fv') { if (!(num(f.price.value) > 0)) return toast('Isi harga pasar', 'err'); ops = cycleFvOps(c, d, f.qty.value, f.price.value, f.sc.value); }
    if (kind === 'harv') { if (!(num(f.qty.value) > 0)) return toast('Isi hasil panen', 'err'); ops = cycleHarvestOps(c, d, f.qty.value, f.val.value, f.close.checked); }
    try { await commitBatch(ops, c.name); m.close(); toast('Dicatat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

/* ---------------------------------------------------------
   Navigasi & klik
   --------------------------------------------------------- */
Object.assign(FISCAL_SYS_DEFAULT, { bio_fv: 'final' });
CLICK_EXT.push(
  ['[data-room]', (x, e, { W }) => W(() => openRoom(x.dataset.room || null))],
  ['[data-stay]', (x, e, { W }) => { e.preventDefault(); return W(() => openStay(x.dataset.stay || null)); }],
  ['[data-charge]', (x, e, { W }) => W(() => openCharge(x.dataset.charge))],
  ['[data-checkin]', (x, e, { W }) => W(async () => { const s = byId('hotelStays', x.dataset.checkin); try { await commitBatch([{ coll: 'hotelStays', data: { ...s, status: 'in', inAt: new Date().toISOString() } }], 'Check-in'); toast(s.guest + ' check-in'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-checkout]', (x, e, { W }) => W(async () => {
    let s = byId('hotelStays', x.dataset.checkout); const d = todayISO(), add = nightAuditCharges({ ...s, checkOut: s.checkOut > d ? (d > s.checkIn ? d : addDays(s.checkIn, 1)) : s.checkOut }, s.checkOut);
    const co = s.checkOut > d && d > s.checkIn ? d : s.checkOut;
    /* check-out lebih awal: malam setelah tanggal check-out (termasuk yang sudah diposting night audit) dibatalkan */
    s = { ...s, checkOut: co, charges: [...(s.charges || []), ...add].filter(c => !(c.kind === 'room' && c.date >= co)) };
    if (!confirm(`Check-out ${s.guest}: folio ${money(folioTotal(s))} + PBJT ${hotelCfg().pbjt}%. Buat faktur?`)) return; if (!await closeGuard([d])) return;
    try { await commitBatch(hotelCheckoutOps(s, d), 'Check-out'); toast('Check-out selesai, faktur dibuat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  })],
  ['[data-naudit]', (x, e, { W }) => W(async () => {
    const d = todayISO(), ops = DB.hotelStays.filter(s => s.status === 'in').map(s => ({ s, add: nightAuditCharges(s, d) })).filter(x => x.add.length).map(({ s, add }) => ({ coll: 'hotelStays', data: { ...s, charges: [...(s.charges || []), ...add] } }));
    if (!ops.length) return toast('Semua malam sudah diposting'); try { await commitBatch(ops, 'Night audit'); toast(`Tarif kamar diposting ke ${ops.length} folio`); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  })],
  ['[data-rst]', (x, e, { W }) => W(async () => { const [id, st] = x.dataset.rst.split('|'), r = byId('hotelRooms', id); try { await commitBatch([{ coll: 'hotelRooms', data: { ...r, status: st } }], 'Status kamar'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-hotel-cfg]', (x, e, { A }) => A(async () => { const v = prompt('Tarif PBJT jasa perhotelan (%)', hotelCfg().pbjt); if (v == null) return; try { await saveCompany({ ...DB.company, hotel: { ...hotelCfg(), pbjt: num(v) } }); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-pat]', (x, e, { W }) => { e.preventDefault(); return W(() => openPatient(x.dataset.pat || null)); }],
  ['[data-visit]', (x, e, { W }) => { e.preventDefault(); return W(() => openVisit(x.dataset.visit || null)); }],
  ['[data-cyc]', (x, e, { W }) => { e.preventDefault(); return W(() => openCycle(x.dataset.cyc || null)); }],
  ['[data-cyc-cost]', (x, e, { W }) => W(() => openCycleAct(x.dataset.cycCost, 'cost'))],
  ['[data-cyc-move]', (x, e, { W }) => W(() => openCycleAct(x.dataset.cycMove, 'move'))],
  ['[data-cyc-fv]', (x, e, { W }) => W(() => openCycleAct(x.dataset.cycFv, 'fv'))],
  ['[data-cyc-harv]', (x, e, { W }) => W(() => openCycleAct(x.dataset.cycHarv, 'harv'))],
);
