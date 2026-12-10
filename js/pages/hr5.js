'use strict';
/* =========================================================
   Batch BC — Perjalanan dinas (SPPD: uang muka, uang harian per golongan & kota, pertanggungjawaban),
   pelatihan & sertifikasi (ikatan dinas & pengembalian biaya), kompensasi berbasis saham / ESOP (PSAK 53)
   ========================================================= */
PAY_TABS.push(['#/biz-trips', 'Perjalanan dinas'], ['#/training', 'Pelatihan'], ['#/esop', 'Opsi saham (ESOP)']);
SYS_ACCOUNTS.push(
  ['a1491', '1-1491', 'Uang Muka Perjalanan Dinas', 'oca', 'travel_adv'],
  ['a1492', '1-1492', 'Piutang Karyawan (Ikatan Dinas)', 'oca', 'emp_recv'],
  ['a3060', '3-3060', 'Cadangan Pembayaran Berbasis Saham', 'equity', 'esop_reserve'],
  ['a6230', '6-6230', 'Beban Perjalanan Dinas', 'expense', 'travel_exp'],
  ['a6231', '6-6231', 'Beban Pelatihan & Sertifikasi', 'expense', 'training_exp'],
  ['a6232', '6-6232', 'Beban Pembayaran Berbasis Saham', 'expense', 'esop_exp'],
);
const h5S = k => sysAcct(k)?.id || '';
const h5J = (date, memo, lines, extra = {}) => ({ id: uid(), number: numberAllocator()('journal') || 'JU-' + Date.now().toString(36).toUpperCase(), date, memo, created: new Date().toISOString(), ...extra, lines: lines.filter(l => round2(l.debit) || round2(l.credit)) });
const h5Next = (coll, pre) => pre + String(Math.max(0, ...DB[coll].map(x => +(String(x.number).match(/(\d+)$/) || [0, 0])[1])) + 1).padStart(4, '0');

/* ---------------------------------------------------------
   1. Perjalanan dinas (SPPD)
   company.sppd = { grades:[{ key, name, perDiem:{A,B,C}, lodging:{A,B,C} }], cities:{ nama kota: 'A'|'B'|'C' } }
   bizTrips: { number, employeeId, grade, dest, cls, from, to, purpose, transport (estimasi), status draft|approved|advanced|settled|cancelled,
               advance:{ date, amount, acct, journalId }, settle:{ date, lines:[{ kind, desc, amount }], acct, journalId } }
   --------------------------------------------------------- */
const SPPD_CLS = { A: 'Kota besar / luar pulau', B: 'Ibu kota provinsi', C: 'Kota/kabupaten lain' };
const SPPD_KIND = { perdiem: 'Uang harian', lodging: 'Penginapan', transport: 'Transportasi', local: 'Transport lokal', other: 'Lain-lain' };
const sppdCfg = () => ({ grades: [{ key: 'I', name: 'Direksi / manajer senior', perDiem: { A: 750000, B: 600000, C: 500000 }, lodging: { A: 1500000, B: 1200000, C: 900000 } }, { key: 'II', name: 'Manajer / supervisor', perDiem: { A: 500000, B: 400000, C: 350000 }, lodging: { A: 900000, B: 750000, C: 600000 } }, { key: 'III', name: 'Staf', perDiem: { A: 350000, B: 300000, C: 250000 }, lodging: { A: 600000, B: 500000, C: 400000 } }], cities: { Jakarta: 'A', Surabaya: 'A', Medan: 'A', Makassar: 'A', Denpasar: 'A', Bandung: 'B', Semarang: 'B', Yogyakarta: 'B' }, ...(DB.company.sppd || {}) });
const tripDays = t => Math.max(1, daysBetween(t.from, t.to) + 1);
/* Hak (anggaran) perjalanan: uang harian × hari, penginapan × malam, transport estimasi */
function tripBudget(t, cfg = sppdCfg()) {
  const g = cfg.grades.find(x => x.key === t.grade) || cfg.grades[cfg.grades.length - 1] || { perDiem: {}, lodging: {} }, d = tripDays(t), n = Math.max(0, d - 1);
  const perdiem = round2(num(g.perDiem?.[t.cls]) * d), lodging = round2(num(g.lodging?.[t.cls]) * n);
  return { days: d, nights: n, perdiem, lodging, transport: round2(num(t.transport)), total: round2(perdiem + lodging + num(t.transport)), rateDay: num(g.perDiem?.[t.cls]), rateNight: num(g.lodging?.[t.cls]) };
}
function tripAdvanceOps(t, amount, acct, date) {
  const j = h5J(date, `Uang muka perjalanan dinas ${t.number} — ${employeeName(t.employeeId)} ke ${t.dest}`, [{ acct: h5S('travel_adv'), debit: amount }, { acct, credit: amount }], { bizTripId: t.id });
  return [{ coll: 'journals', data: j }, { coll: 'bizTrips', data: { ...t, status: 'advanced', advance: { date, amount: round2(amount), acct, journalId: j.id } } }];
}
/* Pertanggungjawaban: beban = realisasi; uang muka ditutup; selisih dibayar ke / dikembalikan karyawan lewat akun kas */
function tripSettleOps(t, lines, acct, date) {
  const actual = round2(sum(lines, l => num(l.amount))), adv = round2(num(t.advance?.amount)), diff = round2(actual - adv);
  const j = h5J(date, `Pertanggungjawaban perjalanan dinas ${t.number} — ${employeeName(t.employeeId)}`, [
    ...Object.keys(SPPD_KIND).map(k => ({ acct: h5S('travel_exp'), debit: round2(sum(lines.filter(l => l.kind === k), l => num(l.amount))), desc: SPPD_KIND[k] })),
    { acct: h5S('travel_adv'), credit: adv, desc: 'Penutupan uang muka' },
    diff > 0 ? { acct, credit: diff, desc: 'Kekurangan dibayar ke karyawan' } : { acct, debit: -diff, desc: 'Sisa uang muka dikembalikan' }], { bizTripId: t.id });
  return { ops: [{ coll: 'journals', data: j }, { coll: 'bizTrips', data: { ...t, status: 'settled', settle: { date, lines, acct, actual, diff, journalId: j.id } } }], actual, diff };
}
const TRIP_ST = { draft: ['Draf', ''], approved: ['Disetujui', 'st-sent'], advanced: ['Uang muka dibayar', 'st-partial'], settled: ['Selesai', 'st-paid'], cancelled: ['Batal', 'st-void'] };
function pageBizTrips(params) {
  const w = can('write'), adm = can('admin'), st = params.st || '', L = DB.bizTrips.filter(t => !st || t.status === st).sort((a, b) => b.from.localeCompare(a.from));
  const open = DB.bizTrips.filter(t => t.status === 'advanced'), overdue = open.filter(t => daysBetween(t.to, todayISO()) > 7);
  return pageHead('Perjalanan Dinas', `${w ? `<button class="btn primary" data-trip-new>${icon('plus', 16)} SPPD baru</button>` : ''}${adm ? `<button class="btn" data-sppd-cfg>${icon('gear', 16)} Tarif golongan &amp; kota</button>` : ''}`, 'Surat perintah perjalanan dinas dengan uang harian & penginapan per golongan dan kelas kota, uang muka, lalu pertanggungjawaban setelah kembali: kekurangan dibayar atau sisa dikembalikan, semuanya terjurnal.') + tabs(PAY_TABS, '#/biz-trips') +
    `<div class="kpis row"><div class="kpi"><span>Uang muka belum dipertanggungjawabkan</span><b>${money(sum(open, t => t.advance.amount))}</b><small>${open.length} SPPD</small></div><div class="kpi ${overdue.length ? 'warn' : ''}"><span>Lewat 7 hari setelah kembali</span><b>${overdue.length}</b></div><div class="kpi"><span>Biaya perjalanan tahun ini</span><b>${money(sum(DB.bizTrips.filter(t => t.status === 'settled' && t.settle.date.startsWith(todayISO().slice(0, 4))), t => t.settle.actual))}</b></div></div>
    <nav class="seg"><a href="#/biz-trips" class="${!st ? 'active' : ''}">Semua</a>${Object.entries(TRIP_ST).map(([k, [l]]) => `<a href="#/biz-trips?st=${k}" class="${st === k ? 'active' : ''}">${l}</a>`).join('')}</nav>` +
    dataTable([{ h: 'No.', f: t => `<b>${esc(t.number)}</b>` }, { h: 'Karyawan', f: t => `${esc(employeeName(t.employeeId))}<div class="muted small">Gol. ${esc(t.grade)}</div>` }, { h: 'Tujuan', f: t => `${esc(t.dest)} <span class="muted small">(${t.cls})</span><div class="muted small">${esc(t.purpose || '')}</div>` }, { h: 'Tanggal', f: t => `${fmtDate(t.from)} – ${fmtDate(t.to)}<div class="muted small">${tripDays(t)} hari</div>` },
      { h: 'Anggaran', cls: 'num', f: t => money(tripBudget(t).total) }, { h: 'Uang muka', cls: 'num', f: t => t.advance ? money(t.advance.amount) : '—' }, { h: 'Realisasi', cls: 'num', f: t => t.settle ? `${money(t.settle.actual)}<div class="muted small">${t.settle.diff > 0 ? 'kurang ' + money(t.settle.diff) : t.settle.diff < 0 ? 'sisa ' + money(-t.settle.diff) : 'pas'}</div>` : '—' },
      { h: 'Status', f: t => `<span class="pill ${TRIP_ST[t.status][1]}">${TRIP_ST[t.status][0]}</span>` },
      { h: '', f: t => [`<button class="btn sm" data-trip-print="${t.id}">${icon('print', 14)}</button>`, w && t.status === 'draft' ? `<button class="btn sm" data-trip-edit="${t.id}">Ubah</button>` : '', adm && t.status === 'draft' ? `<button class="btn sm primary" data-trip-st="${t.id}|approved">Setujui</button>` : '', w && t.status === 'approved' ? `<button class="btn sm primary" data-trip-adv="${t.id}">Bayar uang muka</button>` : '', w && ['approved', 'advanced'].includes(t.status) ? `<button class="btn sm ${t.status === 'advanced' ? 'primary' : ''}" data-trip-settle="${t.id}">Pertanggungjawaban</button>` : '', w && ['draft', 'approved'].includes(t.status) ? `<button class="btn sm danger" data-trip-st="${t.id}|cancelled">Batal</button>` : ''].join(' ') }], L, { empty: 'Belum ada SPPD.' });
}
function openBizTrip(id) {
  const src = id ? byId('bizTrips', id) : null, cfg = sppdCfg(), last = e => [...DB.bizTrips].reverse().find(t => t.employeeId === e)?.grade;
  const t = src ? { ...src } : { number: h5Next('bizTrips', 'SPPD-'), employeeId: '', grade: cfg.grades[cfg.grades.length - 1]?.key, dest: '', cls: 'C', from: todayISO(), to: addDays(todayISO(), 2), purpose: '', transport: 0 };
  const emps = DB.employees.filter(e => e.active !== false);
  const m = openModal({ title: src ? 'Ubah SPPD' : 'SPPD baru', size: 'lg', body: `<form data-tripf onsubmit="return false"><div class="grid g3">${field('No.', `<input class="input" name="number" value="${esc(t.number)}">`)}${field('Karyawan', `<select class="input" name="employeeId">${emps.map(e => `<option value="${e.id}" ${e.id === t.employeeId ? 'selected' : ''}>${esc(e.name)}${e.position ? ' — ' + esc(e.position) : ''}</option>`).join('')}</select>`)}${field('Golongan', `<select class="input" name="grade">${cfg.grades.map(g => `<option value="${g.key}" ${g.key === t.grade ? 'selected' : ''}>${esc(g.key)} · ${esc(g.name)}</option>`).join('')}</select>`)}
    ${field('Kota tujuan', `<input class="input" name="dest" value="${esc(t.dest)}" list="sppd-cities"><datalist id="sppd-cities">${Object.keys(cfg.cities).map(c => `<option value="${esc(c)}">`).join('')}</datalist>`)}${field('Kelas kota', `<select class="input" name="cls">${Object.entries(SPPD_CLS).map(([k, l]) => `<option value="${k}" ${k === t.cls ? 'selected' : ''}>${k} · ${l}</option>`).join('')}</select>`)}${field('Transportasi (estimasi tiket PP)', `<input class="input num" type="number" name="transport" value="${num(t.transport) || ''}">`)}
    ${field('Berangkat', `<input class="input" type="date" name="from" value="${t.from}">`)}${field('Kembali', `<input class="input" type="date" name="to" value="${t.to}">`)}${field('Maksud perjalanan', `<input class="input" name="purpose" value="${esc(t.purpose)}">`)}</div><p data-trip-info class="small"></p></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-tripf]', m.el);
  const sync = () => { const b = tripBudget({ grade: f.grade.value, cls: f.cls.value, from: f.from.value, to: f.to.value, transport: f.transport.value }); $('[data-trip-info]', f).innerHTML = `${b.days} hari × ${money(b.rateDay)} = <b>${money(b.perdiem)}</b> uang harian · ${b.nights} malam × ${money(b.rateNight)} = <b>${money(b.lodging)}</b> penginapan · transport ${money(b.transport)} → anggaran <b>${money(b.total)}</b>`; };
  f.dest.addEventListener('change', () => { const c = Object.entries(cfg.cities).find(([k]) => k.toLowerCase() === f.dest.value.trim().toLowerCase()); if (c) f.cls.value = c[1]; sync(); });
  f.employeeId.addEventListener('change', () => { const g = last(f.employeeId.value); if (g) f.grade.value = g; sync(); });
  for (const n of ['grade', 'cls', 'from', 'to', 'transport']) f[n].addEventListener('input', sync); if (!src && f.employeeId.value) { const g = last(f.employeeId.value); if (g) f.grade.value = g; } sync();
  $('[data-ok]', m.el).onclick = async () => { const x = { ...(src || { id: uid(), status: 'draft', created: new Date().toISOString() }), number: f.number.value.trim(), employeeId: f.employeeId.value, grade: f.grade.value, dest: f.dest.value.trim(), cls: f.cls.value, from: f.from.value, to: f.to.value, purpose: f.purpose.value.trim(), transport: num(f.transport.value) };
    if (!x.employeeId || !x.dest) return toast('Pilih karyawan dan isi kota tujuan', 'err'); if (x.to < x.from) return toast('Tanggal kembali sebelum tanggal berangkat', 'err');
    const clash = DB.bizTrips.find(o => o.id !== x.id && o.employeeId === x.employeeId && o.status !== 'cancelled' && o.from <= x.to && o.to >= x.from); if (clash && !confirm(`Bertabrakan dengan ${clash.number} (${fmtDate(clash.from)} – ${fmtDate(clash.to)}). Tetap simpan?`)) return;
    try { await commitBatch([{ coll: 'bizTrips', data: x }], 'SPPD'); m.close(); toast('SPPD disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}
function openTripSettle(t) {
  const b = tripBudget(t), cash = DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
  const row = l => `<tr data-tsl><td><select class="input" name="k">${Object.entries(SPPD_KIND).map(([k, v]) => `<option value="${k}" ${k === l.kind ? 'selected' : ''}>${v}</option>`).join('')}</select></td><td><input class="input" name="d" value="${esc(l.desc || '')}"></td><td><input class="input num" type="number" name="a" value="${num(l.amount) || ''}"></td></tr>`;
  const init = [{ kind: 'perdiem', desc: `${b.days} hari × ${_nf.format(b.rateDay)}`, amount: b.perdiem }, { kind: 'lodging', desc: 'Sesuai bukti hotel', amount: b.lodging }, { kind: 'transport', desc: 'Tiket', amount: b.transport }];
  const m = openModal({ title: 'Pertanggungjawaban ' + t.number, size: 'lg', body: `<form data-tsf onsubmit="return false"><p class="small">${esc(employeeName(t.employeeId))} · ${esc(t.dest)} · ${fmtDate(t.from)} – ${fmtDate(t.to)} · anggaran ${money(b.total)} · uang muka <b>${money(num(t.advance?.amount))}</b></p>
    <table class="table compact"><thead><tr><th>Jenis</th><th>Keterangan</th><th class="num">Jumlah</th></tr></thead><tbody data-tsls>${init.map(row).join('')}</tbody></table><button type="button" class="btn sm" data-tsl-add>${icon('plus', 14)} Baris</button>
    <div class="grid g2">${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Selisih dibayar/diterima lewat', `<select class="input" name="acct">${options(cash, t.advance?.acct || firstBank())}</select>`)}</div><p data-tsf-info class="small"></p></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Bukukan</button>' });
  const f = $('[data-tsf]', m.el), read = () => $$('[data-tsl]', f).map(r => ({ kind: $('[name=k]', r).value, desc: $('[name=d]', r).value.trim(), amount: num($('[name=a]', r).value) })).filter(l => l.amount > 0);
  const sync = () => { const L = read(), act = sum(L, l => l.amount), d = round2(act - num(t.advance?.amount)), over = L.filter(l => l.kind === 'perdiem').reduce((a, l) => a + l.amount, 0) > b.perdiem + 0.5;
    $('[data-tsf-info]', f).innerHTML = `Realisasi <b>${money(act)}</b> · ${d > 0 ? `kekurangan dibayar ke karyawan <b>${money(d)}</b>` : d < 0 ? `sisa dikembalikan karyawan <b>${money(-d)}</b>` : 'pas dengan uang muka'}${act > b.total + 0.5 ? ` · <span class="neg">melebihi anggaran ${money(act - b.total)}</span>` : ''}${over ? ' · <span class="neg">uang harian melebihi tarif golongan</span>' : ''}`; };
  f.addEventListener('input', sync); $('[data-tsl-add]', m.el).onclick = () => { $('[data-tsls]', f).insertAdjacentHTML('beforeend', row({ kind: 'other' })); }; sync();
  $('[data-ok]', m.el).onclick = async () => { const L = read(); if (!L.length) return toast('Isi realisasi biaya', 'err'); if (!await closeGuard([f.date.value])) return;
    const r = tripSettleOps(t, L, f.acct.value, f.date.value); try { await commitBatch(r.ops, 'Pertanggungjawaban SPPD'); m.close(); toast(r.diff > 0 ? `Kekurangan ${money(r.diff)} dibayar` : r.diff < 0 ? `Sisa ${money(-r.diff)} diterima kembali` : 'Dibukukan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}
function tripPrint(t) {
  const b = tripBudget(t), e = byId('employees', t.employeeId) || {}, co = DB.company;
  printSheet('SPPD ' + t.number, `<h2 style="text-align:center;margin:0">SURAT PERINTAH PERJALANAN DINAS</h2><p style="text-align:center">${esc(co.legalName || co.name)} · No. ${esc(t.number)}</p>
    <table><tr><td>Nama</td><td>${esc(e.name || '')}</td></tr><tr><td>Jabatan / golongan</td><td>${esc(e.position || '—')} / ${esc(t.grade)}</td></tr><tr><td>Tujuan</td><td>${esc(t.dest)}</td></tr><tr><td>Maksud perjalanan</td><td>${esc(t.purpose || '')}</td></tr><tr><td>Lama perjalanan</td><td>${fmtDate(t.from)} s.d. ${fmtDate(t.to)} (${b.days} hari)</td></tr></table>
    <h4>Rincian biaya</h4><table><tr><td>Uang harian ${b.days} × ${_nf.format(b.rateDay)}</td><td class="r">${_nf.format(b.perdiem)}</td></tr><tr><td>Penginapan ${b.nights} × ${_nf.format(b.rateNight)}</td><td class="r">${_nf.format(b.lodging)}</td></tr><tr><td>Transportasi</td><td class="r">${_nf.format(b.transport)}</td></tr><tr><td><b>Jumlah anggaran</b></td><td class="r"><b>${_nf.format(b.total)}</b></td></tr>${t.advance ? `<tr><td>Uang muka dibayar ${fmtDate(t.advance.date)}</td><td class="r">${_nf.format(t.advance.amount)}</td></tr>` : ''}${t.settle ? `<tr><td>Realisasi</td><td class="r">${_nf.format(t.settle.actual)}</td></tr><tr><td>${t.settle.diff >= 0 ? 'Kekurangan dibayar' : 'Sisa dikembalikan'}</td><td class="r">${_nf.format(Math.abs(t.settle.diff))}</td></tr>` : ''}</table>
    <table style="border:0;margin-top:30px"><tr><td style="border:0">Tiba di ${esc(t.dest)} tanggal ………… <br><br><br>( pejabat setempat )</td><td style="border:0">Berangkat dari ${esc(t.dest)} tanggal ………… <br><br><br>( pejabat setempat )</td></tr></table>
    <table style="border:0;margin-top:30px"><tr><td style="border:0;text-align:center">Pelaksana<br><br><br><br>( ${esc(e.name || '')} )</td><td style="border:0;text-align:center">Pemberi perintah<br><br><br><br>( …………………… )</td></tr></table>`);
}
function openSppdCfg() {
  const c = sppdCfg();
  const m = openModal({ title: 'Tarif perjalanan dinas', size: 'lg', body: `<form data-sppdc onsubmit="return false"><table class="table compact"><thead><tr><th>Gol.</th><th>Nama</th>${['A', 'B', 'C'].map(k => `<th class="num">Harian ${k}</th>`).join('')}${['A', 'B', 'C'].map(k => `<th class="num">Inap ${k}</th>`).join('')}</tr></thead><tbody>${c.grades.map((g, i) => `<tr><td><input class="input" name="k${i}" value="${esc(g.key)}" style="width:50px"></td><td><input class="input" name="n${i}" value="${esc(g.name)}"></td>${['A', 'B', 'C'].map(k => `<td><input class="input num" type="number" name="p${i}${k}" value="${num(g.perDiem?.[k])}"></td>`).join('')}${['A', 'B', 'C'].map(k => `<td><input class="input num" type="number" name="l${i}${k}" value="${num(g.lodging?.[k])}"></td>`).join('')}</tr>`).join('')}</tbody></table>
    ${field('Kelas kota (satu per baris: Kota=A/B/C)', `<textarea class="input" name="cities" rows="6">${Object.entries(c.cities).map(([k, v]) => `${esc(k)}=${v}`).join('\n')}</textarea>`)}<p class="muted small">Kota yang tidak terdaftar memakai kelas yang dipilih di SPPD. Uang harian di atas batas wajar dapat menjadi objek PPh 21 — sesuaikan dengan kebijakan perusahaan.</p></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-sppdc]', m.el);
  $('[data-ok]', m.el).onclick = async () => { const grades = c.grades.map((_, i) => ({ key: f['k' + i].value.trim(), name: f['n' + i].value.trim(), perDiem: Object.fromEntries(['A', 'B', 'C'].map(k => [k, num(f['p' + i + k].value)])), lodging: Object.fromEntries(['A', 'B', 'C'].map(k => [k, num(f['l' + i + k].value)])) })).filter(g => g.key);
    const cities = Object.fromEntries(f.cities.value.split('\n').map(l => l.split('=').map(s => s.trim())).filter(([k, v]) => k && SPPD_CLS[(v || '').toUpperCase()]).map(([k, v]) => [k, v.toUpperCase()]));
    try { await saveCompany({ ...DB.company, sppd: { grades, cities } }); m.close(); toast('Disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}

/* ---------------------------------------------------------
   2. Pelatihan & sertifikasi
   trainings: { number, title, provider, from, to, cost (total), acct, participants:[{ employeeId, cert, certNo, certExpiry }],
                bondMonths, journalId, claws:[{ employeeId, date, amount, journalId }] }
   --------------------------------------------------------- */
const trCost = t => round2(num(t.cost) / Math.max(1, (t.participants || []).length));
/* Pengembalian biaya ikatan dinas bila keluar sebelum masa ikatan berakhir: biaya per peserta × sisa bulan ÷ bulan ikatan */
function trClaw(t, empId, exitDate) {
  if (!num(t.bondMonths) || !exitDate) return 0;
  const start = t.to || t.from, end = addMonthsKeep(start, num(t.bondMonths)); if (exitDate >= end) return 0;
  const done = Math.max(0, monthsWorked(start, exitDate)), rest = Math.max(0, num(t.bondMonths) - done);
  return Math.round(trCost(t) * rest / num(t.bondMonths));
}
const trBondEnd = t => num(t.bondMonths) ? addMonthsKeep(t.to || t.from, num(t.bondMonths)) : '';
function trainingOps(t) {
  const j = num(t.cost) && t.acct ? h5J(t.from, `Biaya pelatihan ${t.number} — ${t.title}`, [{ acct: h5S('training_exp'), debit: num(t.cost) }, { acct: t.acct, credit: num(t.cost) }], { trainingId: t.id }) : null;
  return [...(j ? [{ coll: 'journals', data: j }] : []), { coll: 'trainings', data: { ...t, journalId: j?.id || '' } }];
}
function clawOps(t, empId, date, amount) {
  const j = h5J(date, `Pengembalian biaya ikatan dinas ${t.number} — ${employeeName(empId)}`, [{ acct: h5S('emp_recv'), debit: amount }, { acct: h5S('training_exp'), credit: amount }], { trainingId: t.id });
  return [{ coll: 'journals', data: j }, { coll: 'trainings', data: { ...t, claws: [...(t.claws || []), { employeeId: empId, date, amount, journalId: j.id }] } }];
}
/* Sertifikat aktif per karyawan, dengan sisa hari berlaku */
function certList(asOf = todayISO()) {
  return DB.trainings.flatMap(t => (t.participants || []).filter(p => p.cert).map(p => ({ t, p, emp: byId('employees', p.employeeId), left: p.certExpiry ? daysBetween(asOf, p.certExpiry) : null })));
}
/* Karyawan keluar yang masih terikat dinas & belum ditagih */
function clawDue() {
  return DB.trainings.flatMap(t => (t.participants || []).map(p => { const e = byId('employees', p.employeeId), exit = e?.endDate && (e.active === false || e.endDate <= todayISO()) ? e.endDate : '';
    return { t, e, exit, amount: exit && !(t.claws || []).some(c => c.employeeId === p.employeeId) ? trClaw(t, p.employeeId, exit) : 0 }; })).filter(x => x.amount > 0);
}
function pageTraining(params) {
  const w = can('write'), v = params.v || 'list', C = certList(), soon = C.filter(c => c.left != null && c.left <= 60), due = clawDue(), Y = todayISO().slice(0, 4);
  const head = pageHead('Pelatihan &amp; Sertifikasi', w ? `<button class="btn primary" data-trn-new>${icon('plus', 16)} Pelatihan baru</button>` : '', 'Catat pelatihan per karyawan beserta biayanya, sertifikat dan masa berlakunya, serta ikatan dinas: bila karyawan keluar sebelum masa ikatan selesai, pengembalian biaya dihitung proporsional dan dicatat sebagai piutang karyawan.') + tabs(PAY_TABS, '#/training') +
    `<div class="kpis row"><div class="kpi"><span>Biaya pelatihan ${Y}</span><b>${money(sum(DB.trainings.filter(t => t.from.startsWith(Y)), t => t.cost))}</b></div><div class="kpi"><span>Peserta ${Y}</span><b>${sum(DB.trainings.filter(t => t.from.startsWith(Y)), t => (t.participants || []).length)}</b></div><div class="kpi ${soon.length ? 'warn' : ''}"><span>Sertifikat habis ≤ 60 hari</span><b>${soon.length}</b></div><div class="kpi ${due.length ? 'warn' : ''}"><span>Ikatan dinas belum ditagih</span><b>${money(sum(due, x => x.amount))}</b></div></div>
    <nav class="seg">${[['list', 'Pelatihan'], ['cert', 'Sertifikat'], ['bond', 'Ikatan dinas']].map(([k, l]) => `<a href="#/training?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  if (v === 'cert') return head + dataTable([{ h: 'Karyawan', f: c => esc(c.emp?.name || '?') }, { h: 'Sertifikat', f: c => `${esc(c.p.cert)}<div class="muted small">${esc(c.p.certNo || '')} · ${esc(c.t.provider || '')}</div>` }, { h: 'Berlaku s.d.', f: c => c.p.certExpiry ? fmtDate(c.p.certExpiry) : 'seumur hidup' }, { h: 'Sisa', cls: 'num', f: c => c.left == null ? '—' : c.left < 0 ? `<span class="neg">kedaluwarsa ${-c.left} hari</span>` : `<span class="${c.left <= 60 ? 'neg' : ''}">${c.left} hari</span>` }], C.sort((a, b) => (a.left ?? 1e9) - (b.left ?? 1e9)), { empty: 'Belum ada sertifikat.' });
  if (v === 'bond') { const B = DB.trainings.filter(t => num(t.bondMonths)).flatMap(t => (t.participants || []).map(p => { const e = byId('employees', p.employeeId), c = (t.claws || []).find(x => x.employeeId === p.employeeId), d = due.find(x => x.t.id === t.id && x.e?.id === p.employeeId); return { t, e, end: trBondEnd(t), c, d, now: trClaw(t, p.employeeId, todayISO()) }; }));
    return head + dataTable([{ h: 'Karyawan', f: r => esc(r.e?.name || '?') + (r.d ? ` <span class="pill st-overdue">keluar ${fmtDate(r.d.exit)}</span>` : '') }, { h: 'Pelatihan', f: r => esc(r.t.title) }, { h: 'Biaya / orang', cls: 'num', f: r => money(trCost(r.t)) }, { h: 'Ikatan s.d.', f: r => fmtDate(r.end) }, { h: 'Nilai bila keluar hari ini', cls: 'num', f: r => r.now ? money(r.now) : '—' },
      { h: 'Ditagih', f: r => r.c ? `${money(r.c.amount)} · ${fmtDate(r.c.date)}` : r.d && w ? `<button class="btn sm primary" data-trn-claw="${r.t.id}|${r.e.id}|${r.d.exit}|${r.d.amount}">Tagih ${money(r.d.amount)}</button>` : '—' }], B, { empty: 'Belum ada pelatihan dengan ikatan dinas.' }) +
      `<p class="muted small">Nilai pengembalian = biaya per peserta × sisa bulan ikatan ÷ lama ikatan, dihitung dari tanggal selesai pelatihan sampai tanggal keluar (tanggal keluar diambil dari data karyawan). Tagihan dicatat sebagai piutang karyawan dan mengurangi beban pelatihan; potong dari gaji terakhir sesuai perjanjian ikatan dinas.</p>`; }
  return head + dataTable([{ h: 'No.', f: t => `<b>${esc(t.number)}</b>` }, { h: 'Pelatihan', f: t => `${esc(t.title)}<div class="muted small">${esc(t.provider || '')}</div>` }, { h: 'Tanggal', f: t => fmtDate(t.from) + (t.to && t.to !== t.from ? ' – ' + fmtDate(t.to) : '') }, { h: 'Peserta', f: t => (t.participants || []).map(p => esc(employeeName(p.employeeId))).join(', ') }, { h: 'Biaya', cls: 'num', f: t => money(t.cost) }, { h: 'Ikatan', f: t => num(t.bondMonths) ? t.bondMonths + ' bln' : '—' }, { h: '', f: t => w ? `<button class="btn sm" data-trn-edit="${t.id}">Ubah</button>` : '' }], [...DB.trainings].sort((a, b) => b.from.localeCompare(a.from)), { empty: 'Belum ada pelatihan.' });
}
function openTraining(id) {
  const src = id ? byId('trainings', id) : null, t = src ? structuredClone(src) : { number: h5Next('trainings', 'TRN-'), title: '', provider: '', from: todayISO(), to: todayISO(), cost: 0, acct: firstBank(), participants: [], bondMonths: 0 };
  const emps = DB.employees.filter(e => e.active !== false || t.participants.some(p => p.employeeId === e.id)), P = Object.fromEntries(t.participants.map(p => [p.employeeId, p]));
  const m = openModal({ title: src ? 'Ubah pelatihan' : 'Pelatihan baru', size: 'lg', body: `<form data-trnf onsubmit="return false"><div class="grid g3">${field('No.', `<input class="input" name="number" value="${esc(t.number)}">`)}${field('Judul pelatihan', `<input class="input" name="title" value="${esc(t.title)}">`, 'span2')}${field('Penyelenggara', `<input class="input" name="provider" value="${esc(t.provider)}">`)}${field('Mulai', `<input class="input" type="date" name="from" value="${t.from}">`)}${field('Selesai', `<input class="input" type="date" name="to" value="${t.to || t.from}">`)}
    ${field('Biaya total', `<input class="input num" type="number" name="cost" value="${num(t.cost) || ''}" ${src?.journalId ? 'disabled' : ''}>`)}${field('Dibayar dari', `<select class="input" name="acct" ${src?.journalId ? 'disabled' : ''}>${options(DB.accounts.filter(a => a.type === 'bank'), t.acct)}</select>`)}${field('Ikatan dinas (bulan, 0 = tidak ada)', `<input class="input num" type="number" name="bond" value="${num(t.bondMonths)}">`)}</div>
    <h4>Peserta & sertifikat</h4><table class="table compact"><thead><tr><th></th><th>Karyawan</th><th>Sertifikat</th><th>No. sertifikat</th><th>Berlaku s.d.</th></tr></thead><tbody>${emps.map(e => `<tr data-trp="${e.id}"><td><input type="checkbox" name="on" ${P[e.id] ? 'checked' : ''}></td><td>${esc(e.name)}</td><td><input class="input" name="cert" value="${esc(P[e.id]?.cert || '')}"></td><td><input class="input" name="no" value="${esc(P[e.id]?.certNo || '')}"></td><td><input class="input" type="date" name="exp" value="${P[e.id]?.certExpiry || ''}"></td></tr>`).join('')}</tbody></table>
    ${src?.journalId ? '<p class="muted small">Biaya sudah dijurnal; ubah lewat jurnalnya bila perlu.</p>' : ''}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-trnf]', m.el);
  $('[data-ok]', m.el).onclick = async () => { const participants = $$('[data-trp]', f).filter(r => $('[name=on]', r).checked).map(r => ({ employeeId: r.dataset.trp, cert: $('[name=cert]', r).value.trim(), certNo: $('[name=no]', r).value.trim(), certExpiry: $('[name=exp]', r).value }));
    if (!f.title.value.trim() || !participants.length) return toast('Isi judul dan pilih minimal satu peserta', 'err');
    const x = { ...(src || { id: uid(), claws: [] }), number: f.number.value.trim(), title: f.title.value.trim(), provider: f.provider.value.trim(), from: f.from.value, to: f.to.value || f.from.value, bondMonths: num(f.bond.value), participants };
    if (!src?.journalId) { x.cost = num(f.cost.value); x.acct = f.acct.value; }
    try { await commitBatch(src?.journalId ? [{ coll: 'trainings', data: x }] : trainingOps(x), 'Pelatihan'); m.close(); toast('Disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}

/* ---------------------------------------------------------
   3. Opsi saham karyawan (PSAK 53)
   shareOptions: { number, holder (employeeId), grantDate, qty, strike, fv, vestMonths, forfeitPct, expiry,
                   events:[{ date, kind exercise|forfeit|lapse, qty, journalId }], posted (kumulatif beban yang sudah dijurnal) }
   --------------------------------------------------------- */
const normCdf = x => { const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989423 * Math.exp(-x * x / 2), p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return x > 0 ? 1 - p : p; };
/* Black-Scholes call dengan imbal hasil dividen q: S harga saham, K harga eksekusi, T tahun, r & sigma & q desimal */
function blackScholes(S, K, T, r, sigma, q = 0) {
  if (!(S > 0 && K > 0 && T > 0 && sigma > 0)) return Math.max(0, S - K);
  const d1 = (Math.log(S / K) + (r - q + sigma * sigma / 2) * T) / (sigma * Math.sqrt(T)), d2 = d1 - sigma * Math.sqrt(T);
  return S * Math.exp(-q * T) * normCdf(d1) - K * Math.exp(-r * T) * normCdf(d2);
}
const esopOut = g => num(g.qty) - sum((g.events || []).filter(e => e.kind !== 'lapse'), e => num(e.qty));
const esopVested = g => addMonthsKeep(g.grantDate, num(g.vestMonths));
/* Beban kumulatif s.d. tanggal: (jumlah awal − hangus sebelum vesting) × nilai wajar × (1 − estimasi hangus untuk sisa) × porsi masa vesting */
function esopCum(g, asOf) {
  if (asOf < g.grantDate) return 0;
  const vest = esopVested(g), frac = asOf >= vest ? 1 : Math.min(1, monthsWorked(g.grantDate, asOf) / Math.max(1, num(g.vestMonths)));
  const forf = sum((g.events || []).filter(e => e.kind === 'forfeit' && e.date <= asOf), e => num(e.qty)), base = num(g.qty) - forf;
  const est = asOf >= vest ? 1 : 1 - num(g.forfeitPct) / 100;
  return Math.round(base * num(g.fv) * est * frac);
}
function esopAccrueOps(asOf, grants = DB.shareOptions) {
  const ops = [], lines = [];
  for (const g of grants) { const target = esopCum(g, asOf), d = round2(target - num(g.posted)); if (Math.abs(d) < 1) continue; lines.push({ g, d }); ops.push({ coll: 'shareOptions', data: { ...g, posted: target } }); }
  if (!lines.length) return [];
  const tot = round2(sum(lines, l => l.d)), j = h5J(asOf, `Beban opsi saham karyawan s.d. ${fmtDate(asOf)} (PSAK 53)`, [{ acct: h5S('esop_exp'), debit: tot > 0 ? tot : 0, credit: tot < 0 ? -tot : 0 }, ...lines.map(l => ({ acct: h5S('esop_reserve'), credit: l.d > 0 ? l.d : 0, debit: l.d < 0 ? -l.d : 0, desc: l.g.number }))], { esopAccrual: asOf });
  return [{ coll: 'journals', data: j }, ...ops];
}
/* Eksekusi: Dr Kas (qty × harga eksekusi) + Dr Cadangan (qty × nilai wajar) / Cr Modal disetor (nominal) + Cr Tambahan modal disetor (sisanya) */
function esopExerciseOps(g, qty, date, acct, nominal) {
  const cash = round2(qty * num(g.strike)), res = round2(qty * num(g.fv)), cap = round2(qty * num(nominal)), prem = round2(cash + res - cap);
  const j = h5J(date, `Eksekusi opsi saham ${g.number} — ${employeeName(g.holder)} ${_nf.format(qty)} lembar`, [{ acct, debit: cash }, { acct: h5S('esop_reserve'), debit: res }, { acct: sysAcct('capital')?.id, credit: cap, desc: 'Nominal saham' }, { acct: sysAcct('share_prem')?.id || sysAcct('capital')?.id, credit: prem, desc: 'Agio saham' }], { esopId: g.id });
  return [{ coll: 'journals', data: j }, { coll: 'shareOptions', data: { ...g, events: [...(g.events || []), { date, kind: 'exercise', qty, journalId: j.id }] } }];
}
function pageEsop() {
  const w = can('write'), G = DB.shareOptions, T = todayISO(), behind = G.filter(g => Math.abs(esopCum(g, T) - num(g.posted)) >= 1);
  return pageHead('Opsi Saham Karyawan (ESOP)', `${w ? `<button class="btn primary" data-esop-new>${icon('plus', 16)} Pemberian opsi</button>` : ''}${w && behind.length ? `<button class="btn" data-esop-accrue>Bukukan beban s.d. hari ini</button>` : ''}`, 'Kompensasi berbasis saham diselesaikan dengan instrumen ekuitas (PSAK 53): nilai wajar opsi pada tanggal pemberian (kalkulator Black-Scholes) dibebankan selama masa vesting ke cadangan ekuitas; eksekusi menambah modal disetor & agio, hangus sebelum vesting membalik beban.') + tabs(PAY_TABS, '#/esop') +
    `<div class="kpis row"><div class="kpi"><span>Opsi beredar</span><b>${_nf.format(sum(G, esopOut))}</b></div><div class="kpi"><span>Cadangan pembayaran berbasis saham</span><b>${money(acctBalance(h5S('esop_reserve')))}</b></div><div class="kpi ${behind.length ? 'warn' : ''}"><span>Beban belum dibukukan</span><b>${money(sum(G, g => esopCum(g, T) - num(g.posted)))}</b></div><div class="kpi"><span>Beban tersisa (sampai vesting)</span><b>${money(sum(G, g => esopCum(g, '9999-12-31') - esopCum(g, T)))}</b></div></div>` +
    dataTable([{ h: 'No.', f: g => `<b>${esc(g.number)}</b><div class="muted small">${fmtDate(g.grantDate)}</div>` }, { h: 'Penerima', f: g => esc(employeeName(g.holder)) }, { h: 'Jumlah', cls: 'num', f: g => `${_nf.format(g.qty)}<div class="muted small">beredar ${_nf.format(esopOut(g))}</div>` }, { h: 'Harga eksekusi', cls: 'num', f: g => money(g.strike) }, { h: 'Nilai wajar / opsi', cls: 'num', f: g => money(g.fv) },
      { h: 'Vesting', f: g => `${fmtDate(esopVested(g))}<div class="muted small">${T >= esopVested(g) ? 'sudah vest' : Math.min(100, Math.round(monthsWorked(g.grantDate, T) / num(g.vestMonths) * 100)) + '% berjalan'}</div>` }, { h: 'Beban kumulatif', cls: 'num', f: g => `${money(esopCum(g, T))}<div class="muted small">dibukukan ${money(g.posted || 0)}</div>` },
      { h: '', f: g => w && esopOut(g) > 0 ? `${T >= esopVested(g) ? `<button class="btn sm primary" data-esop-ex="${g.id}">Eksekusi</button> ` : `<button class="btn sm" data-esop-forf="${g.id}">Hangus</button> `}` : '' }], G, { empty: 'Belum ada pemberian opsi.' }) +
    `<p class="muted small">Estimasi tingkat hangus dipakai sampai vesting; hangus aktual (karyawan keluar sebelum vesting) membalik beban yang sudah diakui. Opsi yang sudah vest lalu kedaluwarsa tanpa dieksekusi tidak membalik beban (PSAK 53 ¶23). Nilai wajar sebaiknya dari penilai independen untuk entitas yang tidak tercatat di bursa.</p>`;
}
function openEsop() {
  const m = openModal({ title: 'Pemberian opsi saham', size: 'lg', body: `<form data-esf onsubmit="return false"><div class="grid g3">${field('No.', `<input class="input" name="number" value="${h5Next('shareOptions', 'ESOP-')}">`)}${field('Penerima', `<select class="input" name="holder">${DB.employees.filter(e => e.active !== false).map(e => `<option value="${e.id}">${esc(e.name)}</option>`).join('')}</select>`)}${field('Tanggal pemberian', `<input class="input" type="date" name="grantDate" value="${todayISO()}">`)}
    ${field('Jumlah opsi (lembar)', '<input class="input num" type="number" name="qty">')}${field('Harga eksekusi / lembar', '<input class="input num" type="number" step="any" name="strike">')}${field('Masa vesting (bulan)', '<input class="input num" type="number" name="vest" value="36">')}${field('Estimasi hangus sampai vesting (%)', '<input class="input num" type="number" step="any" name="forf" value="0">')}${field('Kedaluwarsa', `<input class="input" type="date" name="expiry" value="${addMonthsKeep(todayISO(), 120)}">`)}${field('Nilai wajar / opsi', '<input class="input num" type="number" step="any" name="fv">')}</div>
    <details open><summary class="small"><b>Kalkulator Black-Scholes</b></summary><div class="grid g3">${field('Harga saham saat ini', '<input class="input num" type="number" step="any" name="bsS">')}${field('Umur opsi diharapkan (tahun)', '<input class="input num" type="number" step="any" name="bsT" value="5">')}${field('Suku bunga bebas risiko (%)', '<input class="input num" type="number" step="any" name="bsR" value="6.5">')}${field('Volatilitas (%)', '<input class="input num" type="number" step="any" name="bsV" value="30">')}${field('Imbal hasil dividen (%)', '<input class="input num" type="number" step="any" name="bsQ" value="0">')}<div class="field"><span>&nbsp;</span><button type="button" class="btn" data-bs-calc>Hitung → nilai wajar</button></div></div><p data-bs-info class="small"></p></details></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-esf]', m.el);
  $('[data-bs-calc]', m.el).onclick = () => { const v = blackScholes(num(f.bsS.value), num(f.strike.value), num(f.bsT.value), num(f.bsR.value) / 100, num(f.bsV.value) / 100, num(f.bsQ.value) / 100); f.fv.value = Math.round(v * 100) / 100; $('[data-bs-info]', f).textContent = `Nilai wajar per opsi ${money(Math.round(v * 100) / 100)} · total ${money(Math.round(v * num(f.qty.value)))}`; };
  $('[data-ok]', m.el).onclick = async () => { const g = { id: uid(), number: f.number.value.trim(), holder: f.holder.value, grantDate: f.grantDate.value, qty: num(f.qty.value), strike: num(f.strike.value), vestMonths: Math.max(1, num(f.vest.value)), forfeitPct: num(f.forf.value), expiry: f.expiry.value, fv: num(f.fv.value), events: [], posted: 0 };
    if (!(g.qty > 0 && g.fv > 0)) return toast('Isi jumlah opsi dan nilai wajar', 'err');
    try { await commitBatch([{ coll: 'shareOptions', data: g }], 'Opsi saham'); m.close(); toast('Pemberian opsi dicatat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}

CLICK_EXT.push(
  ['[data-trip-new]', (x, e, { W }) => W(() => openBizTrip())],
  ['[data-trip-edit]', (x, e, { W }) => W(() => openBizTrip(x.dataset.tripEdit))],
  ['[data-trip-print]', x => tripPrint(byId('bizTrips', x.dataset.tripPrint))],
  ['[data-trip-settle]', (x, e, { W }) => W(() => openTripSettle(byId('bizTrips', x.dataset.tripSettle)))],
  ['[data-trip-st]', (x, e, { W }) => W(async () => { const [id, st] = x.dataset.tripSt.split('|'), t = byId('bizTrips', id); if (st === 'cancelled' && !confirm(`Batalkan ${t.number}?`)) return; if (st === 'approved' && !can('admin')) return toast('Hanya admin yang dapat menyetujui', 'err');
    try { await commitBatch([{ coll: 'bizTrips', data: { ...t, status: st, ...(st === 'approved' ? { approvedBy: API.user?.name || '', approvedAt: todayISO() } : {}) } }], 'SPPD'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-trip-adv]', (x, e, { W }) => W(async () => { const t = byId('bizTrips', x.dataset.tripAdv), b = tripBudget(t), v = await promptDialog(`Uang muka (anggaran ${money(b.total)}):`, { title: 'Uang muka ' + t.number, type: 'number', value: String(b.total) }); if (v == null || !(num(v) > 0)) return;
    if (!await closeGuard([todayISO()])) return; try { await commitBatch(tripAdvanceOps(t, num(v), firstBank(), todayISO()), 'Uang muka SPPD'); toast('Uang muka dibayar dari ' + acctName(firstBank())); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-sppd-cfg]', (x, e, { A }) => A(openSppdCfg)],
  ['[data-trn-new]', (x, e, { W }) => W(() => openTraining())],
  ['[data-trn-edit]', (x, e, { W }) => W(() => openTraining(x.dataset.trnEdit))],
  ['[data-trn-claw]', (x, e, { W }) => W(async () => { const [tid, eid, date, amt] = x.dataset.trnClaw.split('|'), t = byId('trainings', tid); if (!confirm(`Tagih pengembalian biaya ikatan dinas ${money(num(amt))} ke ${employeeName(eid)}?`)) return; if (!await closeGuard([date])) return;
    try { await commitBatch(clawOps(t, eid, date, num(amt)), 'Ikatan dinas'); toast('Piutang karyawan dicatat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-esop-new]', (x, e, { W }) => W(openEsop)],
  ['[data-esop-accrue]', (x, e, { W }) => W(async () => { const ops = esopAccrueOps(todayISO()); if (!ops.length) return toast('Tidak ada beban baru', 'err'); if (!confirm(`Bukukan beban opsi saham ${money(num(ops[0].data.lines[0].debit) - num(ops[0].data.lines[0].credit))}?`)) return; if (!await closeGuard([todayISO()])) return;
    try { await commitBatch(ops, 'Beban ESOP'); toast('Beban opsi dibukukan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-esop-forf]', (x, e, { W }) => W(async () => { const g = byId('shareOptions', x.dataset.esopForf), q = await promptDialog(`Jumlah opsi hangus (beredar ${_nf.format(esopOut(g))}):`, { title: 'Opsi hangus', type: 'number', value: String(esopOut(g)) }); if (q == null || !(num(q) > 0) || num(q) > esopOut(g)) return;
    const g2 = { ...g, events: [...(g.events || []), { date: todayISO(), kind: 'forfeit', qty: num(q) }] }; if (!await closeGuard([todayISO()])) return;
    try { const ops = esopAccrueOps(todayISO(), [g2]); await commitBatch(ops.length ? ops : [{ coll: 'shareOptions', data: g2 }], 'Opsi hangus'); toast('Beban dibalik sesuai opsi hangus'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-esop-ex]', (x, e, { W }) => W(async () => { const g = byId('shareOptions', x.dataset.esopEx), q = await promptDialog(`Jumlah opsi dieksekusi (beredar ${_nf.format(esopOut(g))}):`, { title: 'Eksekusi opsi', type: 'number', value: String(esopOut(g)) }); if (q == null || !(num(q) > 0) || num(q) > esopOut(g)) return;
    const nom = await promptDialog('Nilai nominal per lembar saham:', { title: 'Eksekusi opsi', type: 'number', value: String(DB.company.parValue || 100) }); if (nom == null) return; if (!await closeGuard([todayISO()])) return;
    try { const pre = esopAccrueOps(todayISO(), [g]), g1 = pre.length ? pre[1].data : g; await commitBatch([...pre, ...esopExerciseOps(g1, num(q), todayISO(), firstBank(), num(nom))], 'Eksekusi opsi'); toast('Eksekusi dicatat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
);
