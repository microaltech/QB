'use strict';
/* =========================================================
   Batch Z — Tagihan properti (kos, apartemen, ruko, kantor)
   Unit → penyewa (tenancy) → tagihan bulanan otomatis (sewa + service charge + listrik & air dari meteran)
   ========================================================= */
const PROP_KIND = { room: 'Kamar kos', apt: 'Apartemen', shop: 'Ruko / kios', office: 'Kantor', house: 'Rumah' };
const METERS = { elec: ['Listrik', 'kWh'], water: ['Air', 'm³'] };
const tenNo = () => 'TEN-' + (1001 + DB.tenancies.reduce((m, x) => Math.max(m, +(String(x.number).match(/(\d+)$/) || [0, 1000])[1] - 1000), 0));
const monthStartOf = M => M + '-01', monthEndOf = M => monthEnd(M + '-01');
const tenActiveIn = (t, M) => t.start <= monthEndOf(M) && (!t.endDate || t.endDate >= monthStartOf(M)) && t.status !== 'cancelled';
const tenOf = (unitId, M = ym(todayISO())) => DB.tenancies.find(t => t.unitId === unitId && tenActiveIn(t, M));
const meterRead = (tid, M) => DB.meterReads.find(r => r.tenancyId === tid && r.month === M);
/* Bacaan sebelumnya: bacaan bulan terakhir sebelum M, atau angka awal saat masuk */
function meterPrev(t, M, k) {
  const r = DB.meterReads.filter(x => x.tenancyId === t.id && x.month < M && x[k] != null && x[k] !== '').sort((a, b) => b.month.localeCompare(a.month))[0];
  return r ? num(r[k]) : num(t.meters?.[k]?.start);
}
function propBillLines(t, M) {
  const u = byId('propUnits', t.unitId), lines = [], warn = [], ms = monthStartOf(M), me = monthEndOf(M), dim = daysBetween(ms, addDays(me, 1));
  let rent = num(t.rent), note = '';
  const s = t.start > ms ? t.start : ms, e = t.endDate && t.endDate < me ? t.endDate : me;
  if (s > ms || e < me) { const d = daysBetween(s, addDays(e, 1)); rent = rp0(rent * d / dim); note = ` (prorata ${d}/${dim} hari)`; }
  lines.push({ itemId: '', desc: `Sewa ${u?.name || ''} ${MONTHS[+M.slice(5) - 1]} ${M.slice(0, 4)}${note}`, qty: 1, rate: rent, taxable: !!t.vat, incAcct: sysAcct('rent_inc').id });
  if (num(t.svc)) lines.push({ itemId: '', desc: 'Service charge', qty: 1, rate: rp0(num(t.svc) * (note ? rent / num(t.rent) : 1)), taxable: !!t.vat, incAcct: sysAcct('svc_inc')?.id || sysAcct('rent_inc').id });
  const rd = meterRead(t.id, M);
  for (const [k, [lbl, unit]] of Object.entries(METERS)) {
    const rate = num(t.meters?.[k]?.rate); if (!rate) continue;
    if (!rd || rd[k] == null || rd[k] === '') { warn.push(`bacaan ${lbl.toLowerCase()} belum diisi`); continue; }
    const prev = meterPrev(t, M, k), use = round2(num(rd[k]) - prev);
    if (use < 0) { warn.push(`bacaan ${lbl.toLowerCase()} lebih kecil dari sebelumnya`); continue; }
    lines.push({ itemId: '', desc: `${lbl}: ${_nf.format(prev)} → ${_nf.format(num(rd[k]))} = ${_nf.format(use)} ${unit} × ${money(rate)}`, qty: use, rate, taxable: false, incAcct: sysAcct('util_inc')?.id || sysAcct('rent_inc').id });
  }
  return { lines, warn };
}
function propBillOps(M, ids = null, alloc = numberAllocator()) {
  const out = [], now = new Date().toISOString();
  for (const t of DB.tenancies.filter(t => tenActiveIn(t, M) && (!ids || ids.includes(t.id)))) {
    if (DB.invoices.some(i => i.propTenancyId === t.id && i.propMonth === M)) continue;
    const c = getCustomer(t.customerId) || {}, { lines } = propBillLines(t, M), date = t.start > monthStartOf(M) ? t.start : monthStartOf(M);
    const due = M + '-' + String(Math.min(28, Math.max(1, +t.dueDay || 5))).padStart(2, '0');
    out.push({ coll: 'invoices', data: { id: uid(), number: alloc('invoice'), date, dueDate: due < date ? date : due, customerId: t.customerId, email: c.email || '', billAddr: c.address || '', terms: 0, taxRate: t.vat ? num(DB.company.taxRate ?? 11) : 0, discountPct: 0, currency: HOME_CUR, fxRate: 1,
      propTenancyId: t.id, propUnitId: t.unitId, propMonth: M, memo: `Tagihan ${byId('propUnits', t.unitId)?.name || ''} ${M}`, lines, created: now } });
  }
  return out;
}
const tenArrears = t => sum(DB.invoices.filter(i => i.propTenancyId === t.id), i => Math.max(0, invoiceBalance(i)));

function pageProperty(params) {
  const head = pageHead('Tagihan Properti', '', 'Kelola unit kos, apartemen, ruko, atau kantor: penyewa, deposit, tagihan bulanan otomatis termasuk listrik & air dari bacaan meteran, tunggakan, dan okupansi.') + indTabs('#/property');
  if (!indOn('property')) return head + indGate('property');
  const v = params.v || 'units', w = can('write'), M = params.m || ym(todayISO());
  const seg = `<nav class="seg">${[['units', 'Unit'], ['tenants', 'Penyewa'], ['meters', 'Meteran'], ['billing', 'Tagihan bulanan'], ['occ', 'Okupansi']].map(([k, l]) => `<a href="#/property?v=${k}${params.m ? '&m=' + params.m : ''}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  const units = DB.propUnits.filter(u => u.active !== false), occ = units.filter(u => tenOf(u.id)), act = DB.tenancies.filter(t => t.status === 'active');
  const kpi = `<div class="kpis row"><div class="kpi"><span>Unit</span><b>${units.length}</b></div><div class="kpi"><span>Okupansi bulan ini</span><b>${units.length ? Math.round(occ.length / units.length * 100) : 0}%</b><small>${occ.length} terisi · ${units.length - occ.length} kosong</small></div>
    <div class="kpi ${sum(act, tenArrears) ? 'warn' : ''}"><span>Tunggakan penyewa</span><b>${money(sum(DB.tenancies, tenArrears))}</b></div><div class="kpi"><span>Potensi sewa / bulan</span><b>${money(sum(units, u => num(u.rent)))}</b></div></div>`;
  const mSel = `<label class="field"><span>Bulan</span><input class="input" type="month" data-prop-m value="${M}"></label>`;
  let body = '';
  if (v === 'units') {
    body = `<div class="actions">${w ? `<button class="btn primary" data-prop-unit>${icon('plus', 16)} Unit baru</button>` : ''}</div>` + dataTable([
      { h: 'Unit', f: u => `<b>${esc(u.name)}</b><div class="muted small">${esc([u.building, PROP_KIND[u.kind]].filter(Boolean).join(' · '))}</div>` }, { h: 'Sewa / bulan', cls: 'num', f: u => money(num(u.rent)) }, { h: 'Deposit', cls: 'num', f: u => money(num(u.deposit)) },
      { h: 'Penyewa', f: u => { const t = tenOf(u.id); return t ? `${esc(partyName('customer', t.customerId))}<div class="muted small">sejak ${fmtDate(t.start)}${t.endDate ? ' s/d ' + fmtDate(t.endDate) : ''}</div>` : '<span class="pill st-open">Kosong</span>'; } },
      { h: '', cls: 'right', f: u => w ? `${tenOf(u.id) ? '' : `<button class="btn sm link" data-prop-in="${u.id}">Penyewa masuk</button>`}<button class="btn sm link" data-prop-unit="${u.id}">Ubah</button>` : '' }], units.sort((a, b) => (a.building || '').localeCompare(b.building || '') || a.name.localeCompare(b.name)), { empty: 'Belum ada unit.' });
  } else if (v === 'tenants') {
    const f = params.f || 'active';
    body = `<nav class="seg sm">${[['active', 'Aktif'], ['ended', 'Selesai'], ['all', 'Semua']].map(([k, l]) => `<a href="#/property?v=tenants&f=${k}" class="${f === k ? 'active' : ''}">${l}</a>`).join('')}</nav>` + dataTable([
      { h: 'No.', f: t => `<b>${esc(t.number)}</b>` }, { h: 'Penyewa', f: t => esc(partyName('customer', t.customerId)) }, { h: 'Unit', f: t => esc(byId('propUnits', t.unitId)?.name || '—') }, { h: 'Periode', f: t => `${fmtDate(t.start)} – ${t.endDate ? fmtDate(t.endDate) : 'berjalan'}` },
      { h: 'Sewa', cls: 'num', f: t => money(num(t.rent)) }, { h: 'Deposit', cls: 'num', f: t => num(t.deposit) ? money(num(t.deposit)) + (t.depositHeld ? '' : '<div class="muted small">belum diterima</div>') : '—' },
      { h: 'Tunggakan', cls: 'num', f: t => { const a = tenArrears(t); return a ? `<span class="neg">${money(a)}</span>` : '—'; } },
      { h: '', cls: 'right', f: t => w && t.status === 'active' ? `<button class="btn sm link" data-prop-edit="${t.id}">Ubah</button><button class="btn sm link danger-text" data-prop-out="${t.id}">Keluar</button>` : '' }],
      DB.tenancies.filter(t => f === 'all' || t.status === f).sort((a, b) => b.start.localeCompare(a.start)), { empty: 'Belum ada penyewa.' });
  } else if (v === 'meters') {
    const list = DB.tenancies.filter(t => tenActiveIn(t, M) && Object.keys(METERS).some(k => num(t.meters?.[k]?.rate)));
    body = `<form class="actions" onsubmit="return false">${mSel}</form><p class="muted small">Isi angka meteran per akhir bulan; pemakaian = bacaan bulan ini − bacaan sebelumnya (atau angka awal saat masuk). Tersimpan otomatis.</p>` +
      dataTable([{ h: 'Unit', f: t => `<b>${esc(byId('propUnits', t.unitId)?.name || '')}</b><div class="muted small">${esc(partyName('customer', t.customerId))}</div>` },
        ...Object.entries(METERS).flatMap(([k, [l, unit]]) => [{ h: `${l} sebelumnya`, cls: 'num', f: t => num(t.meters?.[k]?.rate) ? _nf.format(meterPrev(t, M, k)) : '—' },
          { h: `${l} bulan ini (${unit})`, f: t => num(t.meters?.[k]?.rate) ? `<input class="input num sm" style="width:110px" ${w ? '' : 'disabled'} data-prop-read="${t.id}:${k}" value="${esc(meterRead(t.id, M)?.[k] ?? '')}">` : '' }])], list, { empty: 'Tidak ada penyewa dengan meteran bertarif pada bulan ini.' });
  } else if (v === 'billing') {
    const rows = DB.tenancies.filter(t => tenActiveIn(t, M)).map(t => ({ t, inv: DB.invoices.find(i => i.propTenancyId === t.id && i.propMonth === M), ...propBillLines(t, M) }));
    const todo = rows.filter(r => !r.inv);
    body = `<form class="actions" onsubmit="return false">${mSel}${w && todo.length ? `<button class="btn primary" data-prop-bill="${M}">Buat ${todo.length} tagihan</button>` : ''}</form>` + dataTable([
      { h: 'Unit', f: r => `<b>${esc(byId('propUnits', r.t.unitId)?.name || '')}</b>` }, { h: 'Penyewa', f: r => esc(partyName('customer', r.t.customerId)) },
      { h: 'Rincian', f: r => r.lines.map(l => `<div class="small">${esc(l.desc)}: ${money(round2(num(l.qty) * num(l.rate)))}</div>`).join('') + (r.warn.length && !r.inv ? `<div class="warn small">⚠ ${esc(r.warn.join(', '))}</div>` : '') },
      { h: 'Total', cls: 'num', f: r => money(r.inv ? salesTotals(r.inv).total : sum(r.lines, l => round2(num(l.qty) * num(l.rate))) * (r.t.vat ? 1 + num(DB.company.taxRate ?? 11) / 100 : 1)) },
      { h: 'Status', f: r => r.inv ? `<a href="#/invoice/${r.inv.id}">${esc(r.inv.number)}</a> ${invoiceBalance(r.inv) <= 0 ? '<span class="pill st-paid">Lunas</span>' : '<span class="pill st-open">Belum dibayar</span>'}` : '<span class="muted">Belum ditagih</span>' }], rows, { empty: 'Tidak ada penyewa aktif pada bulan ini.' }) +
      '<p class="muted small">Sewa bangunan dikenai PPh final 10% (PP 34/2017): bila penyewa adalah pemotong pajak, ia memotong dari tagihan; bila tidak, pemilik menyetor sendiri. Sewa hunian umumnya tidak dikenai PPN; tandai "kena PPN" pada penyewa komersial bila Anda PKP.</p>';
  } else {
    const months = Array.from({ length: 12 }, (_, i) => ym(addMonths(todayISO(), i - 11)));
    const rows = units.map(u => ({ u, occ: months.map(m => !!tenOf(u.id, m)), rev: sum(DB.invoices.filter(i => i.propUnitId === u.id && i.date >= monthStartOf(months[0])), i => salesTotals(i).dpp) }));
    body = `<div class="table-wrap"><table class="rent-cal"><thead><tr><th></th>${months.map(m => `<th>${MONTHS[+m.slice(5) - 1].slice(0, 3)}<div class="small">${m.slice(2, 4)}</div></th>`).join('')}<th class="num">Pendapatan 12 bln</th></tr></thead><tbody>
      ${rows.map(r => `<tr><th class="rc-unit">${esc(r.u.name)}</th>${r.occ.map(o => `<td class="rcell ${o ? 'rc-out' : ''}"></td>`).join('')}<td class="num">${money(r.rev)}</td></tr>`).join('')}
      <tr><th class="rc-unit">Okupansi</th>${months.map((m, i) => `<td class="small">${units.length ? Math.round(sum(rows, r => r.occ[i] ? 1 : 0) / units.length * 100) : 0}%</td>`).join('')}<td class="num"><b>${money(sum(rows, r => r.rev))}</b></td></tr></tbody></table></div>`;
  }
  return head + seg + kpi + body;
}

function openPropUnit(id) {
  const u = id ? byId('propUnits', id) : null;
  const md = openModal({ title: u ? 'Ubah unit' : 'Unit baru', body: `<form data-pu-f class="grid g2">
    ${field('Nama / nomor unit *', `<input class="input" name="name" value="${esc(u?.name || '')}" placeholder="mis. Kamar 101">`)}${field('Gedung / lokasi', `<input class="input" name="building" value="${esc(u?.building || '')}">`)}
    ${field('Jenis', `<select class="input" name="kind">${Object.entries(PROP_KIND).map(([k, l]) => `<option value="${k}" ${u?.kind === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}${field('Luas (m²)', `<input class="input num" type="number" step="any" name="area" value="${u?.area || ''}">`)}
    ${field('Sewa / bulan', `<input class="input num" type="number" name="rent" value="${u?.rent || ''}">`)}${field('Deposit standar', `<input class="input num" type="number" name="deposit" value="${u?.deposit || ''}">`)}
    ${field('Service charge / bulan', `<input class="input num" type="number" name="svc" value="${u?.svc || ''}">`)}${u ? `<label class="chk"><input type="checkbox" name="active" ${u.active !== false ? 'checked' : ''}> Aktif</label>` : ''}</form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-pu-ok>Simpan</button>' });
  const f = $('[data-pu-f]', md.el);
  $('[data-pu-ok]', md.el).onclick = async () => {
    const d = { ...(u || { id: uid() }), name: f.name.value.trim(), building: f.building.value.trim(), kind: f.kind.value, area: num(f.area.value), rent: rp0(f.rent.value), deposit: rp0(f.deposit.value), svc: rp0(f.svc.value), active: u ? f.active.checked : true };
    if (!d.name) return toast('Isi nama unit', 'err');
    try { await putRecord('propUnits', d); toast('Unit disimpan'); md.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openTenancy(unitId, tid) {
  const t = tid ? byId('tenancies', tid) : null, u = byId('propUnits', t?.unitId || unitId); if (!u) return;
  const vacant = DB.propUnits.filter(x => x.active !== false && (!tenOf(x.id) || x.id === u.id));
  const md = openModal({ title: t ? 'Ubah penyewa ' + esc(t.number) : 'Penyewa masuk', body: `<form data-tn-f class="grid g2">
    ${field('Penyewa (pelanggan) *', `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), t?.customerId || '', { blank: '— pilih —' })}</select>`)}${field('Unit', `<select class="input" name="unitId" ${t ? 'disabled' : ''}>${options(vacant, u.id)}</select>`)}
    ${field('Mulai', `<input class="input" type="date" name="start" value="${t?.start || todayISO()}" ${t ? 'disabled' : ''}>`)}${field('Akhir kontrak (opsional)', `<input class="input" type="date" name="endDate" value="${t?.endDate || ''}">`)}
    ${field('Sewa / bulan', `<input class="input num" type="number" name="rent" value="${t?.rent ?? u.rent ?? ''}">`)}${field('Service charge', `<input class="input num" type="number" name="svc" value="${t?.svc ?? u.svc ?? 0}">`)}
    ${field('Jatuh tempo tiap tanggal', `<input class="input num" type="number" min="1" max="28" name="dueDay" value="${t?.dueDay || 5}">`)}<label class="chk"><input type="checkbox" name="vat" ${t?.vat ? 'checked' : ''}> Kena PPN (sewa komersial, pemilik PKP)</label>
    ${Object.entries(METERS).map(([k, [l, unit]]) => `${field(`Tarif ${l.toLowerCase()} per ${unit} (0 = termasuk sewa)`, `<input class="input num" type="number" step="any" name="${k}_rate" value="${t?.meters?.[k]?.rate ?? ''}">`)}${field(`Angka awal meteran ${l.toLowerCase()}`, `<input class="input num" type="number" step="any" name="${k}_start" value="${t?.meters?.[k]?.start ?? ''}" ${t ? 'disabled' : ''}>`)}`).join('')}
    ${t ? '' : `${field('Deposit diterima', `<input class="input num" type="number" name="deposit" value="${u.deposit || 0}">`)}${field('Diterima di', acctSel('acct', firstBank(), a => a.type === 'bank'))}`}</form>`,
    footer: `<button class="btn" data-close>Batal</button><button class="btn primary" data-tn-ok>${t ? 'Simpan' : 'Catat penyewa masuk'}</button>` });
  const f = $('[data-tn-f]', md.el);
  $('[data-tn-ok]', md.el).onclick = async () => {
    const meters = Object.fromEntries(Object.keys(METERS).map(k => [k, { rate: num(f[k + '_rate'].value), start: t ? t.meters?.[k]?.start ?? 0 : num(f[k + '_start'].value) }]));
    const d = { ...(t || { id: uid(), number: tenNo(), status: 'active', unitId: f.unitId.value, start: f.start.value, created: new Date().toISOString() }), customerId: f.customerId.value, endDate: f.endDate.value || '', rent: rp0(f.rent.value), svc: rp0(f.svc.value), dueDay: Math.min(28, Math.max(1, +f.dueDay.value || 5)), vat: f.vat.checked, meters };
    if (!d.customerId) return toast('Pilih penyewa', 'err');
    if (!(d.rent > 0)) return toast('Isi sewa per bulan', 'err');
    if (d.endDate && d.endDate < d.start) return toast('Akhir kontrak sebelum tanggal mulai', 'err');
    const ops = [];
    if (!t) {
      if (DB.tenancies.some(x => x.unitId === d.unitId && x.status === 'active' && (!x.endDate || x.endDate >= d.start))) return toast('Unit masih ditempati penyewa lain', 'err');
      const dep = rp0(f.deposit.value); d.deposit = dep; d.depositHeld = dep > 0; d.depositAcct = f.acct.value;
      if (!await closeGuard([d.start])) return;
      if (dep > 0) ops.push({ coll: 'journals', data: { id: uid(), number: nextNumber('journal'), date: d.start, memo: `Deposit ${byId('propUnits', d.unitId)?.name} — ${partyName('customer', d.customerId)}`, tenancyId: d.id, created: d.created, lines: [
        { acct: d.depositAcct, debit: dep, credit: 0, desc: 'Deposit diterima' }, { acct: sysAcct('rent_deposit').id, debit: 0, credit: dep, desc: 'Deposit ' + d.number, partyId: d.customerId }] } });
    }
    ops.unshift({ coll: 'tenancies', data: d });
    try { await commitBatch(ops, t ? 'Ubah penyewa' : 'Penyewa masuk'); toast(t ? 'Penyewa diperbarui' : `Penyewa ${d.number} dicatat`); md.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
/* Penyewa keluar: deposit dipakai melunasi tunggakan, sisanya dikembalikan */
function tenMoveOutOps(t, { date, refundAcct, deduction = 0, note = '' }, alloc = numberAllocator()) {
  const RD = sysAcct('rent_deposit').id, held = t.depositHeld ? num(t.deposit) : 0, now = new Date().toISOString(), ops = [];
  let left = held;
  const open = DB.invoices.filter(i => i.propTenancyId === t.id && invoiceBalance(i) > 0).sort((a, b) => a.date.localeCompare(b.date));
  const applied = [];
  for (const i of open) { if (left <= 0) break; const a = Math.min(left, invoiceBalance(i)); applied.push({ docId: i.id, amount: a }); left = round2(left - a); }
  if (applied.length) ops.push({ coll: 'payments', data: { id: uid(), number: alloc('payment'), customerId: t.customerId, date, depositAcct: RD, amount: sum(applied, a => a.amount), applied, memo: `Potong deposit ${t.number}`, tenancyId: t.id, created: now } });
  const ded = Math.min(left, rp0(deduction)), refund = round2(left - ded);
  if (ded > 0 || refund > 0) ops.push({ coll: 'journals', data: { id: uid(), number: alloc('journal'), date, memo: `Penyelesaian deposit ${t.number}${note ? ' — ' + note : ''}`, tenancyId: t.id, created: now, lines: [
    { acct: RD, debit: ded + refund, credit: 0, desc: 'Deposit ' + t.number, partyId: t.customerId },
    ...(ded ? [{ acct: sysAcct('rent_inc').id, debit: 0, credit: ded, desc: 'Potongan deposit (kerusakan/kebersihan)' + (note ? ': ' + note : '') }] : []),
    ...(refund ? [{ acct: refundAcct || t.depositAcct || firstBank(), debit: 0, credit: refund, desc: 'Pengembalian deposit' }] : [])] } });
  ops.push({ coll: 'tenancies', data: { ...t, status: 'ended', endDate: date, depositHeld: false, depositApplied: sum(applied, a => a.amount), depositDeducted: ded, depositRefunded: refund } });
  return { ops, applied: sum(applied, a => a.amount), ded, refund, arrearsLeft: round2(sum(open, i => invoiceBalance(i)) - sum(applied, a => a.amount)) };
}
function openMoveOut(id) {
  const t = byId('tenancies', id); if (!t) return;
  const md = openModal({ title: 'Penyewa keluar ' + esc(t.number), body: `<form data-mo-f class="grid g2"><p class="span2">Deposit dipegang ${money(t.depositHeld ? num(t.deposit) : 0)} · tunggakan ${money(tenArrears(t))}. Deposit dipakai melunasi tunggakan lebih dulu, sisanya dikembalikan. Buat tagihan bulan terakhir (prorata) sebelum memproses bila perlu.</p>
    ${field('Tanggal keluar', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Kembalikan dari', acctSel('acct', t.depositAcct || firstBank(), a => a.type === 'bank'))}
    ${field('Potongan kerusakan/kebersihan', `<input class="input num" type="number" name="ded" value="0">`)}${field('Catatan', `<input class="input" name="note">`)}</form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-mo-ok>Proses keluar</button>' });
  const f = $('[data-mo-f]', md.el);
  $('[data-mo-ok]', md.el).onclick = async () => {
    if (!await closeGuard([f.date.value])) return;
    const r = tenMoveOutOps(t, { date: f.date.value, refundAcct: f.acct.value, deduction: f.ded.value, note: f.note.value.trim() });
    try { await commitBatch(r.ops, 'Penyewa keluar ' + t.number); toast(`Selesai: deposit dipakai ${money(r.applied)}, dikembalikan ${money(r.refund)}${r.arrearsLeft > 0 ? `, sisa tunggakan ${money(r.arrearsLeft)}` : ''}`); md.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

CLICK_EXT.push(
  ['[data-prop-unit]', (x, e, { W }) => W(() => openPropUnit(x.dataset.propUnit || null))], ['[data-prop-in]', (x, e, { W }) => W(() => openTenancy(x.dataset.propIn))],
  ['[data-prop-edit]', (x, e, { W }) => W(() => openTenancy(null, x.dataset.propEdit))], ['[data-prop-out]', (x, e, { W }) => W(() => openMoveOut(x.dataset.propOut))],
  ['[data-prop-bill]', (x, e, { W }) => W(async () => {
    const M = x.dataset.propBill, ops = propBillOps(M); if (!ops.length) return;
    const dates = ops.map(o => o.data.date); if (!await closeGuard(dates)) return;
    try { await commitBatch(ops, 'Tagihan properti ' + M); toast(`${ops.length} tagihan dibuat`); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  })],
);
document.addEventListener('change', async e => {
  const t = e.target; if (!t.matches) return;
  if (t.matches('[data-prop-m]')) return setQuery({ m: t.value });
  if (t.matches('[data-prop-read]')) {
    const [tid, k] = t.dataset.propRead.split(':'), M = currentRoute.params.m || ym(todayISO()), cur = meterRead(tid, M), ten = byId('tenancies', tid);
    const v = t.value.trim() === '' ? '' : num(t.value.replace(',', '.'));
    if (v !== '' && ten && v < meterPrev(ten, M, k)) { toast('Bacaan lebih kecil dari bacaan sebelumnya', 'err'); t.classList.add('neg'); return; }
    t.classList.remove('neg');
    try { await putRecord('meterReads', { ...(cur || { id: uid(), tenancyId: tid, month: M }), [k]: v, at: new Date().toISOString() }); } catch (err) { toast(errMsg(err), 'err'); }
  }
});
{ const prev = typeof extraTodos === 'function' ? extraTodos : () => [];
  extraTodos = function () {
    const items = prev();
    if (indOn('property')) { const M = ym(todayISO()), n = DB.tenancies.filter(t => tenActiveIn(t, M) && !DB.invoices.some(i => i.propTenancyId === t.id && i.propMonth === M)).length;
      if (n) items.push(`${icon('home', 16)} <span><b>${n} penyewa</b> belum ditagih bulan ini</span><a class="btn sm" href="#/property?v=billing">Tagih</a>`); }
    return items;
  };
}
