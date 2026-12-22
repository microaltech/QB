/* =========================================================
   Batch CS — Pengelola apartemen (P3SRS) & stasiun pengisian kendaraan listrik (SPKLU)
   1. Apartemen: unit per tower dengan luas (m²) dan pemilik, tagihan bulanan berisi IPL per m², sinking fund per m²
      (dana cadangan — dicatat sebagai kewajiban, bukan pendapatan), sub-meter listrik & air, denda keterlambatan
      persen dari tunggakan, blokir akses setelah tunggakan N bulan & buka blokir setelah lunas, pemakaian sinking
      fund untuk perbaikan besar dengan nomor keputusan rapat, tingkat penagihan
   2. SPKLU: lokasi dengan jumlah charger, daya, pemilik lahan & bagi hasil; rekap harian sesi/kWh/menit idle
      (tarif per kWh + idle fee + PPN), tagihan listrik PLN sebagai HPP dengan susut (kWh PLN vs kWh terjual),
      bagi hasil pemilik lokasi atas pendapatan bersih bulanan, utilisasi charger
   ========================================================= */
Object.assign(IND_MODS, {
  apt: ['Pengelola apartemen (P3SRS)', 'IPL & sinking fund per m², sub-meter listrik/air, denda tunggakan, blokir akses, pemakaian sinking fund dengan keputusan rapat.', '#/apartment'],
  evc: ['SPKLU (pengisian kendaraan listrik)', 'Rekap sesi & kWh per lokasi dengan idle fee dan PPN, tagihan PLN & susut, bagi hasil pemilik lokasi, utilisasi.', '#/ev-charging'],
});
Object.assign(IND_ACCTS, {
  apt: [['2-2182', 'Dana Sinking Fund Penghuni', 'ocl', 'apt_sf'], ['4-4092', 'Pendapatan Iuran Pengelolaan Lingkungan (IPL)', 'income', 'apt_ipl'], ['4-4093', 'Pendapatan Listrik & Air Unit', 'income', 'apt_util'], ['4-4094', 'Pendapatan Denda Keterlambatan IPL', 'income', 'apt_late']],
  evc: [['4-4095', 'Pendapatan Pengisian Daya SPKLU', 'income', 'evc_rev'], ['4-4096', 'Pendapatan Idle Fee SPKLU', 'income', 'evc_idle'], ['5-5067', 'Biaya Listrik PLN SPKLU', 'cogs', 'evc_power'], ['5-5068', 'Bagi Hasil Pemilik Lokasi SPKLU', 'cogs', 'evc_share']],
});
const aptA = k => sysAcct(k)?.id || '';
const aptJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });
const aptBill = (vendorId, date, acct, desc, amount, memo, extra, alloc) => ({ id: uid(), number: alloc('bill'), date, dueDate: addDays(date, 14), vendorId, refNo: '', taxRate: 0, currency: HOME_CUR, fxRate: 1, memo, created: new Date().toISOString(), ...extra, lines: [{ itemId: '', acct, desc, qty: 1, rate: round2(amount), taxable: false }] });

/* ---------- Apartemen ---------- */
const APT_DEF = { iplRate: 15000, sfRate: 3000, kwhRate: 1700, m3Rate: 12000, latePct: 2, blockMonths: 3, dueDay: 15 };
const aptCfg = () => ({ ...APT_DEF, ...(DB.company.apartment || {}) });
function aptUnitOps(d) {
  const no = String(d.number || '').trim(), sq = round2(num(d.sqm)); if (!no || !(sq > 0) || !d.customerId) throw new Error('Isi nomor unit, luas, dan pemilik');
  if (DB.aptUnits.some(u => u.number.toLowerCase() === no.toLowerCase())) throw new Error(`Unit ${no} sudah ada`);
  return [{ coll: 'aptUnits', data: { id: uid(), number: no, tower: d.tower || '', sqm: sq, customerId: d.customerId, kwh: num(d.kwh), m3: num(d.m3), blocked: false, events: [] } }];
}
const aptArrears = (unitId, asOf) => DB.invoices.filter(i => i.aptUnitId === unitId && invoiceBalance(i) > 0.5 && i.dueDate < asOf);
function aptBillOps(month, readings, { date = monthEnd(month + '-01') }, alloc = numberAllocator(), cfg = aptCfg()) {
  if (DB.aptRuns.some(r => r.month === month)) throw new Error(`Tagihan ${periodName(month)} sudah diterbitkan`);
  const U = DB.aptUnits; if (!U.length) throw new Error('Belum ada unit');
  const due = addMonths(month + '-01', 1).slice(0, 8) + String(cfg.dueDay).padStart(2, '0'), ops = []; let total = 0, sf = 0, late = 0;
  for (const u of U) {
    const r = readings?.[u.id] || {}; if (r.kwh === '' || r.kwh == null || r.m3 === '' || r.m3 == null) throw new Error(`Isi angka meter listrik dan air unit ${u.number}`);
    const k = round2(num(r.kwh) - u.kwh), w = round2(num(r.m3) - u.m3); if (k < 0 || w < 0) throw new Error(`Angka meter unit ${u.number} lebih kecil dari bacaan sebelumnya`);
    const L = [{ itemId: '', desc: `IPL ${periodName(month)} — ${_nf.format(u.sqm)} m² × ${money(cfg.iplRate)}`, qty: u.sqm, rate: num(cfg.iplRate), taxable: false, incAcct: aptA('apt_ipl') },
      { itemId: '', desc: `Sinking fund — ${_nf.format(u.sqm)} m² × ${money(cfg.sfRate)}`, qty: u.sqm, rate: num(cfg.sfRate), taxable: false, incAcct: aptA('apt_sf') }];
    if (k > 0) L.push({ itemId: '', desc: `Listrik ${u.kwh} → ${num(r.kwh)} = ${_nf.format(k)} kWh`, qty: k, rate: num(cfg.kwhRate), taxable: false, incAcct: aptA('apt_util') });
    if (w > 0) L.push({ itemId: '', desc: `Air ${u.m3} → ${num(r.m3)} = ${_nf.format(w)} m³`, qty: w, rate: num(cfg.m3Rate), taxable: false, incAcct: aptA('apt_util') });
    const od = round2(sum(aptArrears(u.id, date), invoiceBalance)), lf = Math.round(od * num(cfg.latePct) / 100);
    if (lf > 0) L.push({ itemId: '', desc: `Denda ${_nf.format(cfg.latePct)}% × tunggakan ${money(od)}`, qty: 1, rate: lf, taxable: false, incAcct: aptA('apt_late') });
    const inv = ind3Inv(u.customerId, date, L.filter(l => l.rate > 0 && l.qty > 0), { taxRate: 0, dueDate: due, aptUnitId: u.id, aptMonth: month, memo: `Unit ${u.number}` }, alloc);
    ops.push({ coll: 'invoices', data: inv }, { coll: 'aptUnits', data: { ...u, kwh: num(r.kwh), m3: num(r.m3) } });
    total += salesTotals(inv).total; sf += round2(u.sqm * num(cfg.sfRate)); late += lf;
  }
  ops.push({ coll: 'aptRuns', data: { id: uid(), month, date, units: U.length, total: round2(total), sf: round2(sf), late: round2(late) } });
  return ops;
}
function aptBlockOps(u, { date }, cfg = aptCfg()) {
  if (u.blocked) throw new Error('Akses unit sudah diblokir');
  const A = aptArrears(u.id, date); if (A.length < num(cfg.blockMonths)) throw new Error(`Blokir akses hanya untuk tunggakan minimal ${cfg.blockMonths} tagihan (saat ini ${A.length})`);
  return [{ coll: 'aptUnits', data: { ...u, blocked: true, events: [...u.events, { date, kind: 'block', arrears: A.length }] } }];
}
function aptUnblockOps(u, { date }) {
  if (!u.blocked) throw new Error('Akses unit tidak diblokir');
  const open = DB.invoices.filter(i => i.aptUnitId === u.id && invoiceBalance(i) > 0.5); if (open.length) throw new Error(`Lunasi tunggakan ${money(sum(open, invoiceBalance))} terlebih dahulu`);
  return [{ coll: 'aptUnits', data: { ...u, blocked: false, events: [...u.events, { date, kind: 'unblock' }] } }];
}
function aptSfUseOps({ date, vendorId, amount, desc, ref }, alloc = numberAllocator()) {
  const a = round2(num(amount)); if (!vendorId || !(a > 0) || !desc) throw new Error('Isi kontraktor, pekerjaan, dan nilai'); if (!ref) throw new Error('Isi nomor keputusan rapat umum (RUA) yang menyetujui');
  const bal = acctBalance(aptA('apt_sf')); if (a > bal + 0.004) throw new Error(`Saldo sinking fund hanya ${money(bal)}`);
  const bill = aptBill(vendorId, date, aptA('apt_sf'), `${desc} (sinking fund — ${ref})`, a, `Pemakaian sinking fund: ${desc}`, { aptSfRef: ref }, alloc);
  return [{ coll: 'bills', data: bill }, { coll: 'aptSfUses', data: { id: uid(), date, vendorId, amount: a, desc, ref, billId: bill.id } }];
}
function aptStats(asOf = todayISO(), cfg = aptCfg()) {
  const U = DB.aptUnits, I = DB.invoices.filter(i => i.aptUnitId), last = DB.aptRuns.slice().sort((a, b) => b.month.localeCompare(a.month))[0], LI = last ? I.filter(i => i.aptMonth === last.month) : [];
  const billed = round2(sum(LI, i => salesTotals(i).total)), coll = round2(billed - sum(LI, invoiceBalance));
  return { units: U.length, sqm: round2(sum(U, u => u.sqm)), ar: round2(sum(I, invoiceBalance)), sf: acctBalance(aptA('apt_sf')), blocked: U.filter(u => u.blocked).length, due: U.filter(u => !u.blocked && aptArrears(u.id, asOf).length >= num(cfg.blockMonths)).length, last, collPct: billed ? round2(coll / billed * 100) : 0 };
}

/* ---------- SPKLU ---------- */
const EVC_DEF = { price: 2466, idleRate: 1000, taxRate: 11 };
const evcCfg = () => ({ ...EVC_DEF, ...(DB.company.evCharging || {}) });
function evcSiteOps(d) {
  if (!d.name || !(num(d.chargers) > 0) || !(num(d.kw) > 0)) throw new Error('Isi nama lokasi, jumlah charger, dan daya per charger');
  const sh = num(d.sharePct); if (sh < 0 || sh > 100) throw new Error('Bagi hasil 0–100%'); if (sh > 0 && !d.landlordId) throw new Error('Pilih pemilik lokasi');
  return [{ coll: 'evcSites', data: { id: uid(), name: d.name, chargers: Math.round(num(d.chargers)), kw: num(d.kw), landlordId: d.landlordId || '', sharePct: sh, shared: [], power: [] } }];
}
function evcDayOps(site, { date, sessions, kwh, idleMin, bank }, alloc = numberAllocator(), cfg = evcCfg()) {
  if (DB.evcDays.some(x => x.siteId === site.id && x.date === date)) throw new Error(`Rekap ${site.name} tanggal ${fmtDate(date)} sudah ada`);
  const s = Math.round(num(sessions)), k = round2(num(kwh)), im = Math.round(num(idleMin)); if (!(s > 0) || !(k > 0)) throw new Error('Isi jumlah sesi dan kWh'); if (!bank) throw new Error('Pilih akun kas');
  const cap = site.chargers * site.kw * 24; if (k > cap) throw new Error(`kWh melebihi kapasitas harian ${_nf.format(cap)} kWh`);
  const rev = Math.round(k * num(cfg.price)), idle = Math.round(im * num(cfg.idleRate)), tax = Math.round((rev + idle) * num(cfg.taxRate) / 100), x = { id: uid(), siteId: site.id, date, sessions: s, kwh: k, idleMin: im, rev, idle, tax, gross: rev + idle + tax };
  const j = aptJ(date, `Pengisian daya ${site.name} ${fmtDate(date)} — ${s} sesi, ${_nf.format(k)} kWh`, [{ acct: bank, debit: x.gross }, { acct: aptA('evc_rev'), credit: rev }, { acct: aptA('evc_idle'), credit: idle }, { acct: sysAcct('tax')?.id, credit: tax }], { evcDayId: x.id }, alloc);
  x.journalId = j.id; return [{ coll: 'journals', data: j }, { coll: 'evcDays', data: x }];
}
function evcPowerOps(site, { month, vendorId, kwh, amount }, alloc = numberAllocator()) {
  if (site.power.some(p => p.month === month)) throw new Error(`Tagihan PLN ${site.name} ${periodName(month)} sudah dicatat`);
  const k = round2(num(kwh)), a = round2(num(amount)); if (!vendorId || !(k > 0) || !(a > 0)) throw new Error('Isi PLN (pemasok), kWh, dan nilai tagihan');
  const date = monthEnd(month + '-01'), sold = round2(sum(DB.evcDays.filter(x => x.siteId === site.id && x.date.slice(0, 7) === month), x => x.kwh));
  const bill = aptBill(vendorId, date, aptA('evc_power'), `Listrik ${site.name} ${periodName(month)} — ${_nf.format(k)} kWh`, a, `Tagihan PLN SPKLU ${site.name}`, { evcSiteId: site.id }, alloc);
  return [{ coll: 'bills', data: bill }, { coll: 'evcSites', data: { ...site, power: [...site.power, { month, kwh: k, amount: a, sold, loss: k ? round2((k - sold) / k * 100) : 0, billId: bill.id }] } }];
}
const evcMonthNet = (siteId, month) => round2(sum(DB.evcDays.filter(x => x.siteId === siteId && x.date.slice(0, 7) === month), x => x.rev + x.idle));
function evcShareOps(site, month, alloc = numberAllocator()) {
  if (!(site.sharePct > 0)) throw new Error('Lokasi tanpa bagi hasil'); if (site.shared.includes(month)) throw new Error(`Bagi hasil ${periodName(month)} sudah dicatat`);
  const base = evcMonthNet(site.id, month), amt = Math.round(base * site.sharePct / 100); if (!(amt > 0)) throw new Error('Belum ada pendapatan bulan itu');
  const bill = aptBill(site.landlordId, monthEnd(month + '-01'), aptA('evc_share'), `Bagi hasil ${_nf.format(site.sharePct)}% × pendapatan bersih ${money(base)}`, amt, `Bagi hasil SPKLU ${site.name} ${periodName(month)}`, { evcSiteId: site.id }, alloc);
  return [{ coll: 'bills', data: bill }, { coll: 'evcSites', data: { ...site, shared: [...site.shared, month] } }];
}
function evcStats(month = todayISO().slice(0, 7)) {
  return DB.evcSites.map(s => { const D = DB.evcDays.filter(x => x.siteId === s.id && x.date.slice(0, 7) === month), k = round2(sum(D, x => x.kwh)), p = s.power.find(x => x.month === month);
    return { site: s, days: D.length, sessions: sum(D, x => x.sessions), kwh: k, net: evcMonthNet(s.id, month), tax: round2(sum(D, x => x.tax)), util: D.length ? round2(k / (s.chargers * s.kw * 24 * D.length) * 100) : 0, avgKwh: sum(D, x => x.sessions) ? round2(k / sum(D, x => x.sessions)) : 0, power: p || null, share: s.sharePct ? Math.round(evcMonthNet(s.id, month) * s.sharePct / 100) : 0 }; });
}

/* ---------- Halaman ---------- */
function pageApartment() {
  const head = pageHead('Pengelola Apartemen', '', 'IPL dan sinking fund per m², sub-meter listrik dan air, denda tunggakan, blokir akses, serta pemakaian sinking fund untuk perbaikan besar dengan keputusan rapat.') + indTabs('#/apartment');
  if (!indOn('apt')) return head + indGate('apt');
  const w = can('write'), c = aptCfg(), K = aptStats(), today = todayISO(), U = DB.aptUnits.slice().sort((a, b) => (a.tower + a.number).localeCompare(b.tower + b.number));
  return head + `<div class="filters">${w ? `<button class="btn primary" data-apt-bill>${icon('plus', 16)} Baca meter & terbitkan tagihan</button><button class="btn" data-apt-unit>Unit baru</button>${K.sf > 0 ? '<button class="btn" data-apt-sf>Pakai sinking fund</button>' : ''}` : ''}${can('admin') ? `<button class="btn" data-apt-cfg>${icon('gear', 16)} Tarif</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Unit</span><b>${K.units}</b><small>${_nf.format(K.sqm)} m² · ${K.blocked} diblokir</small></div><div class="kpi"><span>Tingkat penagihan</span><b>${_nf.format(K.collPct)}%</b><small>${K.last ? periodName(K.last.month) : ''}</small></div><div class="kpi ${K.due ? 'warn' : ''}"><span>Piutang penghuni</span><b>${money(K.ar)}</b><small>${K.due} unit layak diblokir</small></div><div class="kpi"><span>Sinking fund</span><b>${money(K.sf)}</b></div></div>` +
    dataTable([{ h: 'Unit', f: u => `<b>${esc(u.number)}</b>${u.tower ? ' ' + esc(u.tower) : ''}<div class="muted small">${_nf.format(u.sqm)} m² · meter ${_nf.format(u.kwh)} kWh / ${_nf.format(u.m3)} m³</div>` }, { h: 'Pemilik', f: u => esc(partyName('customers', u.customerId)) },
      { h: 'Tunggakan', cls: 'num', f: u => { const A = aptArrears(u.id, today); return A.length ? `<span class="neg">${A.length} tagihan</span><div class="muted small">${money(sum(A, invoiceBalance))}</div>` : '—'; } },
      { h: 'Akses', f: u => u.blocked ? '<span class="pill st-void">Diblokir</span>' : '<span class="pill st-paid">Aktif</span>' },
      { h: '', cls: 'right', f: u => !w ? '' : u.blocked ? `<button class="btn sm" data-apt-open="${u.id}">Buka blokir</button>` : aptArrears(u.id, today).length >= num(c.blockMonths) ? `<button class="btn sm danger" data-apt-block="${u.id}">Blokir</button>` : '' }], U, { empty: 'Belum ada unit.' }) +
    (DB.aptRuns.length ? '<h3>Tagihan bulanan</h3>' + dataTable([{ h: 'Bulan', f: r => periodName(r.month) }, { h: 'Unit', cls: 'num', f: r => r.units }, { h: 'Nilai tagihan', cls: 'num', f: r => money(r.total) }, { h: 'Sinking fund', cls: 'num', f: r => money(r.sf) }, { h: 'Denda', cls: 'num', f: r => money(r.late) }], DB.aptRuns.slice().sort((a, b) => b.month.localeCompare(a.month)).slice(0, 12)) : '') +
    (DB.aptSfUses.length ? '<h3>Pemakaian sinking fund</h3>' + dataTable([{ h: 'Tanggal', f: x => fmtDate(x.date) }, { h: 'Pekerjaan', f: x => esc(x.desc) }, { h: 'Keputusan', f: x => esc(x.ref) }, { h: 'Kontraktor', f: x => esc(partyName('vendors', x.vendorId)) }, { h: 'Nilai', cls: 'num', f: x => money(x.amount) }], DB.aptSfUses) : '') +
    `<p class="muted small">Tagihan bulanan: IPL ${money(c.iplRate)}/m², sinking fund ${money(c.sfRate)}/m² (dana cadangan milik penghuni, dicatat sebagai kewajiban), listrik ${money(c.kwhRate)}/kWh, air ${money(c.m3Rate)}/m³; jatuh tempo tanggal ${c.dueDay} bulan berikutnya; denda ${_nf.format(c.latePct)}% dari tunggakan yang lewat jatuh tempo. Blokir akses setelah ${c.blockMonths} tagihan menunggak. Sinking fund hanya dipakai untuk perbaikan besar dengan keputusan rapat umum.</p>`;
}
function pageEvCharging() {
  const head = pageHead('SPKLU', '', 'Rekap sesi pengisian dan kWh per lokasi dengan idle fee dan PPN, tagihan listrik PLN dengan susut, bagi hasil pemilik lokasi, dan utilisasi charger.') + indTabs('#/ev-charging');
  if (!indOn('evc')) return head + indGate('evc');
  const w = can('write'), c = evcCfg(), mo = todayISO().slice(0, 7), S = evcStats(mo), D = DB.evcDays.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 30);
  return head + `<div class="filters">${w ? `<button class="btn primary" data-evc-day>${icon('plus', 16)} Rekap harian</button><button class="btn" data-evc-site>Lokasi baru</button>${DB.evcSites.length ? '<button class="btn" data-evc-pln>Tagihan PLN</button><button class="btn" data-evc-share>Bagi hasil lokasi</button>' : ''}` : ''}${can('admin') ? `<button class="btn" data-evc-cfg>${icon('gear', 16)} Tarif</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Pendapatan bersih ${periodName(mo)}</span><b>${money(sum(S, s => s.net))}</b><small>PPN ${money(sum(S, s => s.tax))}</small></div><div class="kpi"><span>Energi terjual</span><b>${_nf.format(sum(S, s => s.kwh))} kWh</b><small>${_nf.format(sum(S, s => s.sessions))} sesi</small></div><div class="kpi"><span>Bagi hasil lokasi</span><b>${money(sum(S, s => s.share))}</b></div></div>` +
    dataTable([{ h: 'Lokasi', f: s => `<b>${esc(s.site.name)}</b><div class="muted small">${s.site.chargers} charger × ${_nf.format(s.site.kw)} kW${s.site.sharePct ? ` · bagi hasil ${_nf.format(s.site.sharePct)}%` : ''}</div>` }, { h: 'Sesi', cls: 'num', f: s => `${_nf.format(s.sessions)}<div class="muted small">${_nf.format(s.avgKwh)} kWh/sesi</div>` }, { h: 'kWh', cls: 'num', f: s => _nf.format(s.kwh) }, { h: 'Utilisasi', cls: 'num', f: s => _nf.format(s.util) + '%' },
      { h: 'Pendapatan bersih', cls: 'num', f: s => money(s.net) }, { h: 'PLN & susut', cls: 'num', f: s => s.power ? `${money(s.power.amount)}<div class="muted small ${s.power.loss > 10 ? 'neg' : ''}">susut ${_nf.format(s.power.loss)}%</div>` : '—' }], S, { empty: 'Belum ada lokasi.' }) +
    (D.length ? '<h3>Rekap harian</h3>' + dataTable([{ h: 'Tanggal', f: x => fmtDate(x.date) }, { h: 'Lokasi', f: x => esc(byId('evcSites', x.siteId)?.name || '') }, { h: 'Sesi', cls: 'num', f: x => x.sessions }, { h: 'kWh', cls: 'num', f: x => _nf.format(x.kwh) }, { h: 'Idle (menit)', cls: 'num', f: x => x.idleMin }, { h: 'Diterima', cls: 'num', f: x => money(x.gross) }], D) : '') +
    `<p class="muted small">Tarif ${money(c.price)}/kWh dan idle fee ${money(c.idleRate)}/menit, ditambah PPN ${_nf.format(c.taxRate)}%. Tagihan PLN dibebankan sebagai biaya listrik; susut = (kWh PLN − kWh terjual) ÷ kWh PLN. Utilisasi = kWh terjual ÷ (charger × kW × 24 jam × hari beroperasi). Bagi hasil pemilik lokasi dihitung dari pendapatan di luar PPN.</p>`;
}

const aptBanks = () => DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
const aptModal = (title, body, run) => { const m = openModal({ title, body: `<form data-aptf class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-aptf]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const aptDate = () => field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`);
const aptMonth = () => field('Bulan', `<input class="input" type="month" name="month" value="${todayISO().slice(0, 7)}">`);
const aptBank = () => field('Akun kas / bank', `<select class="input" name="bank">${options(aptBanks(), aptBanks()[0]?.id, { label: acctLabel })}</select>`);
const aptNum = (label, name, val = '') => field(label, `<input class="input num" type="number" step="any" name="${name}" value="${val}">`);
const aptVend = (label, blank = 'Pilih') => field(label, `<select class="input" name="vendorId">${options(DB.vendors.filter(v => v.active !== false), '', { blank })}</select>`);
const evcSiteSel = (filter = () => true) => field('Lokasi', `<select class="input" name="site">${DB.evcSites.filter(filter).map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select>`);
CLICK_EXT.push(
  ['[data-apt-unit]', (x, e, { W }) => W(() => aptModal('Unit apartemen', `${field('Nomor unit *', '<input class="input" name="number">')}${field('Tower', '<input class="input" name="tower">')}${aptNum('Luas (m²) *', 'sqm')}${field('Pemilik *', `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih' })}</select>`)}${aptNum('Meter listrik awal', 'kwh', 0)}${aptNum('Meter air awal', 'm3', 0)}`,
    f => [aptUnitOps({ number: f.number.value, tower: f.tower.value.trim(), sqm: f.sqm.value, customerId: f.customerId.value, kwh: f.kwh.value, m3: f.m3.value }), 'Unit apartemen', 'Unit ditambahkan']))],
  ['[data-apt-bill]', (x, e, { W }) => W(() => { const U = DB.aptUnits; if (!U.length) return toast('Tambahkan unit terlebih dahulu', 'err'); aptModal('Baca meter & terbitkan tagihan', `${aptMonth()}<div class="span2"></div>${U.map(u => `${aptNum(`${u.number} listrik (lalu ${u.kwh})`, 'k_' + u.id)}${aptNum(`${u.number} air (lalu ${u.m3})`, 'w_' + u.id)}<div></div>`).join('')}`,
    f => { const d = monthEnd(f.month.value + '-01'); return [aptBillOps(f.month.value, Object.fromEntries(U.map(u => [u.id, { kwh: f['k_' + u.id].value, m3: f['w_' + u.id].value }])), { date: d }), 'Tagihan apartemen', 'Tagihan bulanan diterbitkan', d]; }); })],
  ['[data-apt-block]', (x, e, { W }) => W(() => { const u = byId('aptUnits', x.dataset.aptBlock); aptModal(`Blokir akses ${u.number}`, `${aptDate()}<p class="small span3">${esc(partyName('customers', u.customerId))} menunggak ${aptArrears(u.id, todayISO()).length} tagihan.</p>`, f => [aptBlockOps(u, { date: f.date.value }), 'Akses unit', 'Akses unit diblokir']); })],
  ['[data-apt-open]', (x, e, { W }) => W(() => { const u = byId('aptUnits', x.dataset.aptOpen); aptModal(`Buka blokir ${u.number}`, aptDate(), f => [aptUnblockOps(u, { date: f.date.value }), 'Akses unit', 'Blokir dibuka']); })],
  ['[data-apt-sf]', (x, e, { W }) => W(() => aptModal('Pemakaian sinking fund', `${aptDate()}${aptVend('Kontraktor *')}${aptNum(`Nilai (saldo ${money(acctBalance(aptA('apt_sf')))}) *`, 'amount')}${field('Pekerjaan *', '<input class="input" name="desc">', 'span2')}${field('No. keputusan rapat *', '<input class="input" name="ref">')}`,
    f => [aptSfUseOps({ date: f.date.value, vendorId: f.vendorId.value, amount: f.amount.value, desc: f.desc.value.trim(), ref: f.ref.value.trim() }), 'Sinking fund', 'Tagihan pekerjaan dicatat', f.date.value]))],
  ['[data-apt-cfg]', (x, e, { A }) => A(() => { const c = aptCfg(); aptModal('Tarif apartemen', `${aptNum('IPL per m²', 'ipl', c.iplRate)}${aptNum('Sinking fund per m²', 'sf', c.sfRate)}${aptNum('Listrik per kWh', 'kwh', c.kwhRate)}${aptNum('Air per m³', 'm3', c.m3Rate)}${aptNum('Denda (% tunggakan)', 'late', c.latePct)}${aptNum('Blokir setelah (tagihan)', 'block', c.blockMonths)}${aptNum('Tanggal jatuh tempo', 'due', c.dueDay)}`,
    f => { saveCompany({ ...DB.company, apartment: { iplRate: num(f.ipl.value), sfRate: num(f.sf.value), kwhRate: num(f.kwh.value), m3Rate: num(f.m3.value), latePct: num(f.late.value), blockMonths: Math.max(1, num(f.block.value)), dueDay: Math.min(28, Math.max(1, num(f.due.value))) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
  ['[data-evc-site]', (x, e, { W }) => W(() => aptModal('Lokasi SPKLU', `${field('Nama lokasi *', '<input class="input" name="name">', 'span2')}${aptNum('Jumlah charger *', 'chargers', 2)}${aptNum('Daya per charger (kW) *', 'kw', 50)}${aptNum('Bagi hasil lokasi (%)', 'share', 0)}${field('Pemilik lokasi', `<select class="input" name="landlordId">${options(DB.vendors.filter(v => v.active !== false), '', { blank: '— milik sendiri —' })}</select>`)}`,
    f => [evcSiteOps({ name: f.name.value.trim(), chargers: f.chargers.value, kw: f.kw.value, sharePct: f.share.value, landlordId: f.landlordId.value }), 'Lokasi SPKLU', 'Lokasi ditambahkan']))],
  ['[data-evc-day]', (x, e, { W }) => W(() => { if (!DB.evcSites.length) return toast('Tambahkan lokasi terlebih dahulu', 'err'); aptModal('Rekap pengisian harian', `${aptDate()}${evcSiteSel()}${aptNum('Jumlah sesi *', 'sessions')}${aptNum('kWh terjual *', 'kwh')}${aptNum('Menit idle', 'idle', 0)}${aptBank()}`,
    f => [evcDayOps(byId('evcSites', f.site.value), { date: f.date.value, sessions: f.sessions.value, kwh: f.kwh.value, idleMin: f.idle.value, bank: f.bank.value }), 'SPKLU harian', 'Rekap pengisian dicatat', f.date.value]); })],
  ['[data-evc-pln]', (x, e, { W }) => W(() => aptModal('Tagihan listrik PLN', `${aptMonth()}${evcSiteSel()}${aptVend('PLN (pemasok) *')}${aptNum('kWh tagihan *', 'kwh')}${aptNum('Nilai tagihan *', 'amount')}`,
    f => [evcPowerOps(byId('evcSites', f.site.value), { month: f.month.value, vendorId: f.vendorId.value, kwh: f.kwh.value, amount: f.amount.value }), 'Listrik SPKLU', 'Tagihan PLN dicatat', monthEnd(f.month.value + '-01')]))],
  ['[data-evc-share]', (x, e, { W }) => W(() => aptModal('Bagi hasil pemilik lokasi', `${evcSiteSel(s => s.sharePct > 0)}${aptMonth()}`,
    f => [evcShareOps(byId('evcSites', f.site.value), f.month.value), 'Bagi hasil SPKLU', 'Tagihan bagi hasil dicatat', monthEnd(f.month.value + '-01')]))],
  ['[data-evc-cfg]', (x, e, { A }) => A(() => { const c = evcCfg(); aptModal('Tarif SPKLU', `${aptNum('Tarif per kWh', 'price', c.price)}${aptNum('Idle fee per menit', 'idle', c.idleRate)}${aptNum('PPN (%)', 'tax', c.taxRate)}`,
    f => { saveCompany({ ...DB.company, evCharging: { price: num(f.price.value), idleRate: num(f.idle.value), taxRate: num(f.tax.value) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
);
