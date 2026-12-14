/* =========================================================
   Batch BP — Rumah sakit rawat inap
   Tempat tidur per bangsal & kelas dengan tarif harian, pendaftaran rawat inap (DPJP, penjamin umum/asuransi/BPJS),
   pindah kamar/kelas, deposit pasien, tagihan sementara (tindakan, visite, penunjang, obat & BMHP, paket),
   pulang & penagihan: pasien umum (dikurangi deposit), asuransi, BPJS (tarif INA-CBG hak kelas + selisih naik kelas
   dibayar pasien), jasa medis dokter (porsi per tindakan) dengan PPh 21 bukan pegawai saat dibayar, akru pendapatan
   pasien yang masih dirawat pada akhir bulan (dibalik otomatis), indikator BOR / ALOS / BTO / TOI
   ========================================================= */
Object.assign(IND_MODS, { hospital: ['Rumah sakit rawat inap', 'Tempat tidur & kelas, pendaftaran rawat inap, deposit, tagihan sementara, pindah kelas, penagihan umum/asuransi/BPJS dengan selisih naik kelas, jasa medis dokter, BOR & ALOS.', '#/inpatient'] });
Object.assign(IND_ACCTS, { hospital: [['4-4985', 'Pendapatan Kamar Rawat Inap', 'income', 'hosp_room'], ['4-4986', 'Pendapatan Tindakan & Penunjang Medis', 'income', 'hosp_svc'], ['4-4987', 'Pendapatan Obat & BMHP Rawat Inap', 'income', 'hosp_drug'],
  ['1-1158', 'Piutang Pasien Dalam Perawatan', 'oca', 'hosp_wip'], ['2-2312', 'Deposit Pasien', 'ocl', 'hosp_dep'], ['5-5180', 'Beban Jasa Medis Dokter', 'cogs', 'hosp_fee'], ['2-2449', 'Utang Jasa Medis Dokter', 'ocl', 'hosp_fee_pay']] });
const hsA = k => sysAcct(k)?.id || '';
const hsJ = (date, memo, lines, extra = {}, alloc) => ({ id: uid(), number: (alloc || numberAllocator())('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });
const HOSP_CLASS = { vvip: 'VVIP', vip: 'VIP', k1: 'Kelas 1', k2: 'Kelas 2', k3: 'Kelas 3', icu: 'ICU' };
const HOSP_DEF = { rates: { vvip: 2500000, vip: 1500000, k1: 750000, k2: 450000, k3: 250000, icu: 3000000 }, beds: [], depositMin: { vvip: 10000000, vip: 5000000, k1: 3000000, k2: 2000000, k3: 1000000, icu: 10000000 } };
const hospCfg = () => { const c = DB.company.hospital || {}; return { ...HOSP_DEF, ...c, rates: { ...HOSP_DEF.rates, ...(c.rates || {}) }, depositMin: { ...HOSP_DEF.depositMin, ...(c.depositMin || {}) } }; };
const HOSP_KIND = { visit: ['Visite dokter', 'hosp_svc'], procedure: ['Tindakan', 'hosp_svc'], lab: ['Laboratorium', 'hosp_svc'], rad: ['Radiologi', 'hosp_svc'], drug: ['Obat', 'hosp_drug'], bmhp: ['BMHP / alkes', 'hosp_drug'], other: ['Lain-lain', 'hosp_svc'] };
const HOSP_PAYER = { self: 'Umum (pribadi)', insurance: 'Asuransi / perusahaan', bpjs: 'BPJS Kesehatan' };
const HOSP_ST = { admitted: ['Dirawat', 'st-open'], discharged: ['Pulang, belum ditagih', 'st-partial'], billed: ['Ditagih', 'st-paid'] };

/* Segmen kamar: [{from, cls, bedId}] — malam dihitung dari tanggal masuk sampai sebelum tanggal pulang (minimal 1 hari) */
function hospRoomLines(a, upto, cfg = hospCfg()) {
  const end = a.dischargeDate || upto, segs = a.segments || [{ from: a.admitDate, cls: a.cls, bedId: a.bedId }], out = [];
  segs.forEach((s, i) => { const to = i + 1 < segs.length ? segs[i + 1].from : end, n = Math.max(0, daysBetween(s.from, to)); if (n) out.push({ cls: s.cls, from: s.from, days: n, rate: num(cfg.rates[s.cls]), amount: n * num(cfg.rates[s.cls]) }); });
  if (!out.length) { const s = segs[segs.length - 1]; out.push({ cls: s.cls, from: s.from, days: 1, rate: num(cfg.rates[s.cls]), amount: num(cfg.rates[s.cls]) }); }
  return out;
}
const hospLos = (a, upto) => Math.max(1, daysBetween(a.admitDate, a.dischargeDate || upto));
function hospBill(a, upto = todayISO(), cfg = hospCfg()) {
  const room = hospRoomLines(a, upto, cfg), charges = (a.charges || []).filter(c => c.date <= upto);
  const byAcct = { hosp_room: sum(room, r => r.amount) };
  for (const c of charges) { const k = HOSP_KIND[c.kind][1]; byAcct[k] = round2((byAcct[k] || 0) + num(c.qty) * num(c.rate)); }
  const total = round2(sum(Object.values(byAcct), v => v)), fee = round2(sum(charges, c => num(c.qty) * num(c.rate) * num(c.feePct) / 100)), dep = round2(sum(a.deposits || [], d => num(d.amount)));
  return { room, charges, byAcct, total, fee, dep, due: round2(total - dep) };
}
const hospOccupied = (asOf = todayISO()) => DB.admissions.filter(a => a.admitDate <= asOf && (!a.dischargeDate || a.dischargeDate > asOf));
/* Indikator Barber-Johnson untuk satu periode */
function hospStats(from, to, cfg = hospCfg()) {
  const beds = cfg.beds.length || 1, days = daysBetween(from, to) + 1;
  let bedDays = 0; for (let d = from; d <= to; d = addDays(d, 1)) bedDays += hospOccupied(d).length;
  const out = DB.admissions.filter(a => a.dischargeDate && a.dischargeDate >= from && a.dischargeDate <= to), los = sum(out, a => hospLos(a));
  return { beds, days, bedDays, discharges: out.length, bor: Math.round(bedDays / (beds * days) * 1000) / 10, alos: out.length ? Math.round(los / out.length * 10) / 10 : 0, bto: Math.round(out.length / beds * 10) / 10, toi: out.length ? Math.round((beds * days - bedDays) / out.length * 10) / 10 : 0 };
}
function hospDepositOps(a, { date, amount }, cashAcct, alloc = numberAllocator()) {
  const j = hsJ(date, `Deposit pasien ${a.number} — ${a.patient}`, [{ acct: cashAcct, debit: amount }, { acct: hsA('hosp_dep'), credit: amount }], { admissionId: a.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'admissions', data: { ...a, deposits: [...(a.deposits || []), { date, amount: num(amount), journalId: j.id }] } }];
}
/* Penagihan saat pulang. Umum/asuransi: tagihan rinci ke penjamin, deposit diterapkan sebagai pembayaran, sisa deposit dikembalikan.
   BPJS: tagihan paket INA-CBG hak kelas ke BPJS + selisih naik kelas ke pasien (deposit diterapkan ke tagihan pasien). */
function hospBillOps(a, { date, cbg = 0, cbgUpper = 0, patientCustomerId, refundAcct }, cfg = hospCfg(), alloc = numberAllocator()) {
  const B = hospBill({ ...a, dischargeDate: a.dischargeDate || date }, date, cfg), ops = [], invs = [];
  const label = r => `Kamar ${HOSP_CLASS[r.cls]} ${r.days} hari × ${money(r.rate)}`;
  if (a.payer === 'bpjs') {
    if (!(num(cbg) > 0)) throw new Error('Isi tarif INA-CBG');
    invs.push(ind3Inv(a.customerId, date, [{ itemId: '', desc: `Paket INA-CBG ${a.cbgCode || ''} — ${a.patient} (${a.number})`, qty: 1, rate: num(cbg), taxable: false, incAcct: hsA('hosp_svc') }], { admissionId: a.id, memo: `Rawat inap ${a.number}` }, alloc));
    const up = round2(num(cbgUpper) - num(cbg));
    if (up > 0) invs.push(ind3Inv(patientCustomerId || a.patientCustomerId || a.customerId, date, [{ itemId: '', desc: `Selisih naik kelas ${HOSP_CLASS[a.entitled || 'k3']} → ${HOSP_CLASS[a.cls]} — ${a.patient}`, qty: 1, rate: up, taxable: false, incAcct: hsA('hosp_room') }], { admissionId: a.id, memo: `Selisih biaya ${a.number}` }, alloc));
  } else {
    const lines = [...B.room.map(r => ({ itemId: '', desc: label(r), qty: r.days, rate: r.rate, taxable: false, incAcct: hsA('hosp_room') })),
      ...B.charges.map(c => ({ itemId: c.itemId || '', desc: `${HOSP_KIND[c.kind][0]}: ${c.desc}${c.doctor ? ' — ' + c.doctor : ''} (${fmtDate(c.date)})`, qty: num(c.qty), rate: num(c.rate), taxable: false, incAcct: hsA(HOSP_KIND[c.kind][1]) }))];
    invs.push(ind3Inv(a.customerId, date, lines, { admissionId: a.id, memo: `Rawat inap ${a.number} — ${a.patient}` }, alloc));
  }
  invs.forEach(i => ops.push({ coll: 'invoices', data: i }));
  /* Deposit dipakai untuk tagihan pasien: umum → tagihan utama; BPJS → tagihan selisih; asuransi → dikembalikan seluruhnya */
  const patInv = a.payer === 'self' ? invs[0] : a.payer === 'bpjs' ? invs[1] : null, patTot = patInv ? round2(sum(patInv.lines, l => l.qty * l.rate)) : 0, use = Math.min(B.dep, patTot), refund = round2(B.dep - use);
  if (use > 0) ops.push({ coll: 'payments', data: { id: uid(), number: alloc('payment'), date, customerId: patInv.customerId, amount: use, method: 'Deposit', currency: HOME_CUR, fxRate: 1, depositAcct: hsA('hosp_dep'), applied: [{ docId: patInv.id, amount: use }], memo: `Deposit ${a.number}`, created: new Date().toISOString() } });
  if (refund > 0) ops.push({ coll: 'journals', data: hsJ(date, `Pengembalian sisa deposit ${a.number} — ${a.patient}`, [{ acct: hsA('hosp_dep'), debit: refund }, { acct: refundAcct, credit: refund }], { admissionId: a.id }, alloc) });
  /* Jasa medis dokter dari porsi per tindakan (juga untuk pasien BPJS) */
  const byDoc = {}; for (const c of B.charges) if (num(c.feePct) && c.doctor) byDoc[c.doctor] = round2((byDoc[c.doctor] || 0) + num(c.qty) * num(c.rate) * num(c.feePct) / 100);
  const fees = Object.entries(byDoc).map(([doctor, amount]) => ({ id: uid(), doctor, amount, paid: false }));
  if (fees.length) ops.push({ coll: 'journals', data: hsJ(date, `Jasa medis dokter ${a.number}`, [{ acct: hsA('hosp_fee'), debit: sum(fees, f => f.amount) }, ...fees.map(f => ({ acct: hsA('hosp_fee_pay'), credit: f.amount, desc: f.doctor }))], { admissionId: a.id }, alloc) });
  ops.push({ coll: 'admissions', data: { ...a, dischargeDate: a.dischargeDate || date, status: 'billed', billedDate: date, invoiceIds: invs.map(i => i.id), billTotal: B.total, cbg: num(cbg), cbgUpper: num(cbgUpper), depUsed: use, depRefund: refund, fees } });
  return ops;
}
/* PPh 21 bukan pegawai (PMK 168/2023): 50% × bruto × tarif Pasal 17 */
const hospPph21 = gross => pasal17(Math.floor(num(gross) * 0.5));
function hospFeePayOps(doctor, date, payAcct, alloc = numberAllocator()) {
  const open = DB.admissions.flatMap(a => (a.fees || []).filter(f => f.doctor === doctor && !f.paid).map(f => ({ a, f })));
  const gross = round2(sum(open, x => x.f.amount)); if (!(gross > 0)) throw new Error('Tidak ada jasa medis terutang');
  const tax = hospPph21(gross), j = hsJ(date, `Pembayaran jasa medis ${doctor} (PPh 21 bukan pegawai ${money(tax)})`, [{ acct: hsA('hosp_fee_pay'), debit: gross }, { acct: payAcct, credit: gross - tax }, { acct: sysAcct('pph21').id, credit: tax, desc: 'PPh 21 bukan pegawai ' + doctor }], { doctorFee: doctor }, alloc);
  const upd = {}; for (const { a, f } of open) (upd[a.id] = upd[a.id] || { ...a, fees: a.fees.map(x => ({ ...x })) }).fees.find(x => x.id === f.id).paid = date;
  return [{ coll: 'journals', data: j }, ...Object.values(upd).map(a => ({ coll: 'admissions', data: a }))];
}
/* Akru pendapatan pasien yang masih dirawat per akhir bulan, dibalik keesokan harinya */
function hospAccrualOps(asOf, cfg = hospCfg(), alloc = numberAllocator()) {
  const L = DB.admissions.filter(a => a.status === 'admitted' && a.admitDate <= asOf), tot = {};
  for (const a of L) { const B = hospBill(a, addDays(asOf, 1), cfg); if (a.payer === 'bpjs') continue; for (const [k, v] of Object.entries(B.byAcct)) tot[k] = round2((tot[k] || 0) + v); }
  const amt = round2(sum(Object.values(tot), v => v)); if (!(amt > 0)) return [];
  const lines = [{ acct: hsA('hosp_wip'), debit: amt }, ...Object.entries(tot).filter(([, v]) => v).map(([k, v]) => ({ acct: hsA(k), credit: v }))];
  const rev = lines.map(l => ({ ...l, debit: l.credit || 0, credit: l.debit || 0 }));
  return [{ coll: 'journals', data: hsJ(asOf, `Akru pendapatan pasien dirawat per ${fmtDate(asOf)} (${L.length} pasien)`, lines, { hospAccrual: asOf }, alloc) }, { coll: 'journals', data: hsJ(addDays(asOf, 1), `Pembalik akru pendapatan pasien dirawat per ${fmtDate(asOf)}`, rev, { hospAccrualRev: asOf }, alloc) }];
}

function pageInpatient(params) {
  const head = pageHead('Rawat Inap', '', 'Pendaftaran rawat inap per tempat tidur dan kelas, deposit pasien, tagihan sementara selama dirawat, penagihan saat pulang ke pasien, asuransi, atau BPJS (paket INA-CBG dengan selisih naik kelas), serta jasa medis dokter.') + indTabs('#/inpatient');
  if (!indOn('hospital')) return head + indGate('hospital');
  const w = can('write'), T = todayISO(), cfg = hospCfg(), v = params.v || 'ward', mo = params.m || T.slice(0, 7), st = hospStats(mo + '-01', mo === T.slice(0, 7) ? T : monthEnd(mo + '-01'), cfg), occ = hospOccupied(T);
  const feeDue = {}; for (const a of DB.admissions) for (const f of a.fees || []) if (!f.paid) feeDue[f.doctor] = round2((feeDue[f.doctor] || 0) + f.amount);
  const top = head + `<div class="filters">${w ? `<button class="btn primary" data-hs-admit>${icon('plus', 16)} Pasien masuk</button>` : ''}${can('admin') ? `<button class="btn" data-hs-beds>${icon('gear', 16)} Tempat tidur & tarif</button>` : ''}${w ? `<button class="btn" data-hs-accrue>Akru akhir bulan</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Tempat tidur terisi</span><b>${occ.length}/${cfg.beds.length}</b></div><div class="kpi"><span>BOR ${mo}</span><b>${st.bor}%</b><small>ideal 60–85%</small></div><div class="kpi"><span>ALOS</span><b>${st.alos} hari</b><small>ideal 6–9</small></div><div class="kpi"><span>BTO</span><b>${st.bto}×</b></div><div class="kpi"><span>TOI</span><b>${st.toi} hari</b></div>
      <div class="kpi"><span>Deposit pasien</span><b>${money(acctBalance(hsA('hosp_dep')))}</b></div><div class="kpi"><span>Jasa medis terutang</span><b>${money(sum(Object.values(feeDue), x => x))}</b></div></div>` +
    `<nav class="seg">${[['ward', 'Bangsal'], ['list', 'Daftar pasien'], ['fees', 'Jasa medis dokter']].map(([k, l]) => `<a href="#/inpatient?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  if (v === 'fees') return top + dataTable([{ h: 'Dokter', f: ([d]) => esc(d) }, { h: 'Jasa medis terutang', cls: 'num', f: ([, x]) => money(x) }, { h: 'PPh 21 (50% × tarif Ps. 17)', cls: 'num', f: ([, x]) => money(hospPph21(x)) }, { h: 'Dibayar neto', cls: 'num', f: ([, x]) => money(x - hospPph21(x)) },
    { h: '', cls: 'right', f: ([d]) => w ? `<button class="btn sm" data-hs-feepay="${esc(d)}">Bayar</button>` : '' }], Object.entries(feeDue), { empty: 'Tidak ada jasa medis terutang.' });
  if (v === 'list') { const L = DB.admissions.slice().sort((a, b) => b.admitDate.localeCompare(a.admitDate));
    return top + dataTable([{ h: 'No. RI', f: a => `<a href="#" data-hs-open="${a.id}"><b>${esc(a.number)}</b></a>` }, { h: 'Pasien', f: a => `${esc(a.patient)}<div class="muted small">${esc(a.diagnosis || '')}</div>` }, { h: 'Penjamin', f: a => `${HOSP_PAYER[a.payer]}<div class="muted small">${esc(partyName('customer', a.customerId))}</div>` },
      { h: 'Kelas', f: a => HOSP_CLASS[a.cls] }, { h: 'Masuk', f: a => fmtDate(a.admitDate) }, { h: 'Pulang', f: a => a.dischargeDate ? fmtDate(a.dischargeDate) : '—' }, { h: 'LOS', cls: 'num', f: a => hospLos(a, T) }, { h: 'Tagihan', cls: 'num', f: a => money(a.billTotal ?? hospBill(a, T, cfg).total) }, { h: 'Status', f: a => `<span class="status ${HOSP_ST[a.status][1]}">${HOSP_ST[a.status][0]}</span>` }], L, { empty: 'Belum ada pasien rawat inap.' }); }
  const byBed = Object.fromEntries(occ.map(a => [a.bedId, a])), wards = [...new Set(cfg.beds.map(b => b.ward))];
  return top + (cfg.beds.length ? wards.map(wd => `<h3>${esc(wd)}</h3><div class="ind-grid">${cfg.beds.filter(b => b.ward === wd).map(b => { const a = byBed[b.id], B = a ? hospBill(a, T, cfg) : null, low = a && B.dep < B.total * 0.5 && a.payer === 'self';
    return `<div class="card ${a ? 'on' : ''}"><b>${esc(b.name)}</b> <span class="muted small">${HOSP_CLASS[b.cls]} · ${money(cfg.rates[b.cls])}/hari</span>${a ? `<div><a href="#" data-hs-open="${a.id}">${esc(a.patient)}</a> <span class="muted small">${HOSP_PAYER[a.payer]} · hari ke-${hospLos(a, T)}</span></div><div class="small">Tagihan sementara ${money(B.total)} · deposit ${money(B.dep)}${low ? ' <span class="neg">· deposit kurang</span>' : ''}</div>` : '<div class="muted small">Kosong</div>'}</div>`; }).join('')}</div>`).join('') : '<div class="empty">Atur tempat tidur dan tarif kelas terlebih dahulu.</div>');
}
function openHospBeds() {
  const cfg = hospCfg();
  const m = openModal({ title: 'Tempat tidur & tarif kelas', size: 'lg', body: `<form data-hsbf onsubmit="return false"><h4>Tarif kamar per hari</h4><div class="grid g3">${Object.entries(HOSP_CLASS).map(([k, l]) => field(l, `<input class="input num" type="number" name="r_${k}" value="${cfg.rates[k]}">`)).join('')}</div>
    <h4>Tempat tidur</h4><p class="small muted">Satu baris per tempat tidur: <code>bangsal; nama tempat tidur; kelas</code> (kelas: ${Object.keys(HOSP_CLASS).join(', ')})</p><textarea class="input" name="beds" rows="10" placeholder="Melati; Melati 101-A; k1">${esc(cfg.beds.map(b => `${b.ward}; ${b.name}; ${b.cls}`).join('\n'))}</textarea></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-hsbf]', m.el);
  $('[data-ok]', m.el).onclick = async () => {
    const old = Object.fromEntries(cfg.beds.map(b => [b.ward + '|' + b.name, b.id]));
    const beds = f.beds.value.split('\n').map(l => l.split(';').map(s => s.trim())).filter(x => x[1] && HOSP_CLASS[x[2]]).map(([ward, name, cls]) => ({ id: old[ward + '|' + name] || uid(), ward, name, cls }));
    const busy = hospOccupied().filter(a => !beds.some(b => b.id === a.bedId)); if (busy.length) return toast('Tempat tidur yang sedang terisi tidak dapat dihapus', 'err');
    try { await saveCompany({ ...DB.company, hospital: { ...(DB.company.hospital || {}), beds, rates: Object.fromEntries(Object.keys(HOSP_CLASS).map(k => [k, num(f['r_' + k].value)])) } }); m.close(); toast(`${beds.length} tempat tidur disimpan`); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openHospAdmit() {
  const cfg = hospCfg(), occ = new Set(hospOccupied().map(a => a.bedId)), free = cfg.beds.filter(b => !occ.has(b.id));
  if (!free.length) return toast('Tidak ada tempat tidur kosong', 'err');
  const cust = DB.customers, pat = DB.patients || [];
  const m = openModal({ title: 'Pendaftaran rawat inap', size: 'lg', body: `<form data-hsaf class="grid g3" onsubmit="return false">${field('Nama pasien', `<input class="input" name="patient" list="hs-pat"><datalist id="hs-pat">${pat.map(p => `<option value="${esc(p.name)}">${esc(p.mrn || '')}</option>`).join('')}</datalist>`)}${field('No. rekam medis', '<input class="input" name="mrn">')}${field('Tanggal masuk', `<input class="input" type="date" name="date" value="${todayISO()}">`)}
    ${field('Tempat tidur', `<select class="input" name="bed">${free.map(b => `<option value="${b.id}">${esc(b.ward)} — ${esc(b.name)} (${HOSP_CLASS[b.cls]})</option>`).join('')}</select>`)}${field('Dokter penanggung jawab (DPJP)', '<input class="input" name="doctor">')}${field('Diagnosis masuk', '<input class="input" name="diagnosis">')}
    ${field('Penjamin', `<select class="input" name="payer">${Object.entries(HOSP_PAYER).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${field('Ditagihkan ke (pelanggan)', `<select class="input" name="customerId">${options(cust, cust[0]?.id)}</select>`)}${field('Hak kelas BPJS', `<select class="input" name="entitled">${['k1', 'k2', 'k3'].map(k => `<option value="${k}">${HOSP_CLASS[k]}</option>`).join('')}</select>`)}
    ${field('Pasien (untuk selisih / deposit)', `<select class="input" name="patientCustomerId">${options(cust, '', { blank: '— sama dengan penjamin —' })}</select>`)}${field('No. SEP / polis', '<input class="input" name="ref">')}</form><p class="small" data-hs-info></p>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Daftarkan</button>' });
  const f = $('[data-hsaf]', m.el), info = () => { const b = cfg.beds.find(x => x.id === f.bed.value); $('[data-hs-info]', m.el).textContent = b ? `Tarif ${HOSP_CLASS[b.cls]} ${money(cfg.rates[b.cls])}/hari · deposit minimal pasien umum ${money(cfg.depositMin[b.cls])}${f.payer.value === 'bpjs' && b.cls !== f.entitled.value ? ' · naik kelas: pasien membayar selisih tarif INA-CBG' : ''}` : ''; };
  f.addEventListener('change', info); info();
  $('[data-ok]', m.el).onclick = async () => { const b = cfg.beds.find(x => x.id === f.bed.value), d = f.date.value; if (!f.patient.value.trim()) return toast('Isi nama pasien', 'err');
    const a = { id: uid(), number: `RI-${d.slice(0, 4)}${d.slice(5, 7)}-${String(DB.admissions.length + 1).padStart(4, '0')}`, patient: f.patient.value.trim(), mrn: f.mrn.value.trim(), admitDate: d, bedId: b.id, cls: b.cls, segments: [{ from: d, cls: b.cls, bedId: b.id }], doctor: f.doctor.value.trim(), diagnosis: f.diagnosis.value.trim(), payer: f.payer.value, customerId: f.customerId.value, patientCustomerId: f.patientCustomerId.value, entitled: f.entitled.value, ref: f.ref.value.trim(), charges: [], deposits: [], status: 'admitted' };
    try { await commitBatch([{ coll: 'admissions', data: a }], 'Pasien masuk'); m.close(); toast(`${a.number} terdaftar`); refresh(); openHospAdm(a.id); } catch (e) { toast(errMsg(e), 'err'); } };
}
function openHospAdm(id) {
  const a = byId('admissions', id), cfg = hospCfg(), T = todayISO(), B = hospBill(a, a.dischargeDate || T, cfg), w = can('write') && a.status !== 'billed';
  const m = openModal({ title: `${a.number} — ${a.patient}`, size: 'lg', body: `<p>${HOSP_PAYER[a.payer]} · ${esc(partyName('customer', a.customerId))}${a.ref ? ' · ' + esc(a.ref) : ''} · DPJP ${esc(a.doctor || '—')} · masuk ${fmtDate(a.admitDate)}${a.dischargeDate ? ' · pulang ' + fmtDate(a.dischargeDate) : ''} · ${esc(a.diagnosis || '')}</p>
    <table class="table compact"><thead><tr><th>Tanggal</th><th>Uraian</th><th class="num">Qty</th><th class="num">Tarif</th><th class="num">Jumlah</th><th class="num">Jasa dokter</th></tr></thead><tbody>
    ${B.room.map(r => `<tr><td>${fmtDate(r.from)}</td><td>Kamar ${HOSP_CLASS[r.cls]}</td><td class="num">${r.days}</td><td class="num">${money(r.rate)}</td><td class="num">${money(r.amount)}</td><td></td></tr>`).join('')}
    ${B.charges.map(c => `<tr><td>${fmtDate(c.date)}</td><td>${HOSP_KIND[c.kind][0]}: ${esc(c.desc)}${c.doctor ? ` <span class="muted small">${esc(c.doctor)}</span>` : ''}</td><td class="num">${num(c.qty)}</td><td class="num">${money(c.rate)}</td><td class="num">${money(num(c.qty) * num(c.rate))}</td><td class="num">${num(c.feePct) ? num(c.feePct) + '%' : ''}</td></tr>`).join('')}
    <tr><td colspan="4"><b>Total tagihan ${a.dischargeDate ? '' : 'sementara'}</b></td><td class="num"><b>${money(B.total)}</b></td><td class="num">${money(B.fee)}</td></tr><tr><td colspan="4">Deposit</td><td class="num">${money(B.dep)}</td><td></td></tr></tbody></table>
    ${w ? `<form data-hscf class="grid g4" onsubmit="return false">${field('Tanggal', `<input class="input" type="date" name="date" value="${T}">`)}${field('Jenis', `<select class="input" name="kind">${Object.entries(HOSP_KIND).map(([k, [l]]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${field('Uraian', '<input class="input" name="desc">', 'span2')}
      ${field('Qty', '<input class="input num" type="number" name="qty" value="1">')}${field('Tarif', '<input class="input num" type="number" name="rate">')}${field('Dokter', `<input class="input" name="doctor" value="${esc(a.doctor || '')}">`)}${field('Porsi jasa dokter %', '<input class="input num" type="number" name="feePct" value="0">')}</form><button type="button" class="btn sm" data-hs-charge>+ Tambah tagihan</button>` : ''}`,
    footer: `<button class="btn" data-close>Tutup</button>${w ? `<button class="btn" data-hs-dep>Terima deposit</button>${a.status === 'admitted' ? '<button class="btn" data-hs-move>Pindah kamar</button>' : ''}<button class="btn primary" data-hs-bill>${a.status === 'admitted' ? 'Pulang & tagih' : 'Tagih'}</button>` : ''}` });
  const f = $('[data-hscf]', m.el);
  m.el.addEventListener('click', async e => {
    const t = e.target;
    if (t.closest('[data-hs-charge]')) { const c = { id: uid(), date: f.date.value, kind: f.kind.value, desc: f.desc.value.trim() || HOSP_KIND[f.kind.value][0], qty: num(f.qty.value) || 1, rate: num(f.rate.value), doctor: num(f.feePct.value) ? f.doctor.value.trim() : '', feePct: num(f.feePct.value) };
      if (!(c.rate > 0)) return toast('Isi tarif', 'err'); if (c.date < a.admitDate) return toast('Tanggal sebelum tanggal masuk', 'err');
      try { await commitBatch([{ coll: 'admissions', data: { ...a, charges: [...a.charges, c] } }], 'Tagihan pasien'); m.close(); openHospAdm(id); } catch (err) { toast(errMsg(err), 'err'); } }
    if (t.closest('[data-hs-dep]')) { const v = await promptDialog(`Deposit dari ${a.patient}:`, { title: 'Deposit pasien', type: 'number', value: String(Math.max(0, cfg.depositMin[a.cls] - B.dep)) }); if (v == null || !(num(v) > 0)) return; const d = todayISO(); if (!await closeGuard([d])) return;
      try { await commitBatch(hospDepositOps(a, { date: d, amount: num(v) }, firstBank()), 'Deposit pasien'); toast('Deposit diterima'); m.close(); openHospAdm(id); } catch (err) { toast(errMsg(err), 'err'); } }
    if (t.closest('[data-hs-move]')) { const occ = new Set(hospOccupied().map(x => x.bedId)), free = cfg.beds.filter(b => !occ.has(b.id)); if (!free.length) return toast('Tidak ada tempat tidur kosong', 'err');
      const v = await promptDialog(`Pindah ke tempat tidur (ketik nama): ${free.map(b => `${b.name} [${HOSP_CLASS[b.cls]}]`).join(', ')}`, { title: 'Pindah kamar' }); if (!v) return; const b = free.find(x => x.name.toLowerCase() === v.trim().toLowerCase()); if (!b) return toast('Tempat tidur tidak ditemukan / terisi', 'err');
      const d = todayISO(); try { await commitBatch([{ coll: 'admissions', data: { ...a, bedId: b.id, cls: b.cls, segments: [...(a.segments || []), { from: d, cls: b.cls, bedId: b.id }] } }], 'Pindah kamar'); toast('Pasien dipindahkan ke ' + b.name); m.close(); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }
    if (t.closest('[data-hs-bill]')) { m.close(); openHospBill(id); }
  });
}
function openHospBill(id) {
  const a = byId('admissions', id), T = todayISO(), d0 = a.dischargeDate || T, B = hospBill({ ...a, dischargeDate: d0 }, d0), bp = a.payer === 'bpjs';
  const m = openModal({ title: 'Pulang & penagihan — ' + a.number, body: `<form data-hsbl class="grid g2" onsubmit="return false">${field('Tanggal pulang', `<input class="input" type="date" name="date" value="${d0}" ${a.dischargeDate ? 'disabled' : ''}>`)}${field('Pengembalian sisa deposit dari', `<select class="input" name="refund">${acctOptions(firstBank(), x => x.type === 'bank', null)}</select>`)}
    ${bp ? `${field('Kode INA-CBG', `<input class="input" name="code" value="${esc(a.cbgCode || '')}">`)}${field(`Tarif INA-CBG hak kelas (${HOSP_CLASS[a.entitled]})`, '<input class="input num" type="number" name="cbg">')}${a.cls !== a.entitled ? field(`Tarif acuan kelas dirawat (${HOSP_CLASS[a.cls]}) untuk selisih`, '<input class="input num" type="number" name="upper">') : ''}` : ''}</form>
    <p>Tagihan rumah sakit ${money(B.total)} · deposit ${money(B.dep)} · jasa medis dokter ${money(B.fee)}${bp ? '' : ` · ${a.payer === 'self' ? 'sisa dibayar pasien' : 'ditagih ke penjamin'} <b>${money(a.payer === 'self' ? B.due : B.total)}</b>`}</p>${bp ? '<p class="small muted">BPJS membayar tarif paket INA-CBG; selisih terhadap tarif rumah sakit tidak ditagihkan ke pasien kecuali selisih naik kelas.</p>' : ''}`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Buat tagihan</button>' });
  const f = $('[data-hsbl]', m.el);
  $('[data-ok]', m.el).onclick = async () => { const d = f.date.value; if (!await closeGuard([d])) return;
    try { const x = bp ? { ...a, cbgCode: f.code.value.trim() } : a; await commitBatch(hospBillOps({ ...x, dischargeDate: x.dischargeDate || d }, { date: d, cbg: bp ? num(f.cbg.value) : 0, cbgUpper: bp && f.upper ? num(f.upper.value) : 0, refundAcct: f.refund.value }), 'Penagihan rawat inap'); m.close(); toast('Tagihan dibuat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}

CLICK_EXT.push(
  ['[data-hs-admit]', (x, e, { W }) => W(openHospAdmit)],
  ['[data-hs-beds]', (x, e, { A }) => A(openHospBeds)],
  ['[data-hs-open]', (x, e) => { e.preventDefault(); openHospAdm(x.dataset.hsOpen); }],
  ['[data-hs-accrue]', (x, e, { W }) => W(async () => { const d = monthEnd(todayISO().slice(0, 8) + '01'), d0 = addMonthsKeep(todayISO(), -1), prev = monthEnd(d0.slice(0, 8) + '01'), asOf = todayISO() >= d ? d : prev;
    if (DB.journals.some(j => j.hospAccrual === asOf)) return toast('Akru per ' + fmtDate(asOf) + ' sudah dibukukan', 'err'); const ops = hospAccrualOps(asOf); if (!ops.length) return toast('Tidak ada pasien dirawat per ' + fmtDate(asOf));
    if (!await confirmDialog(`Bukukan akru pendapatan pasien dirawat per ${fmtDate(asOf)} sebesar ${money(ops[0].data.lines[0].debit)} (dibalik ${fmtDate(addDays(asOf, 1))})?`)) return; if (!await closeGuard([asOf])) return;
    try { await commitBatch(ops, 'Akru rawat inap'); toast('Akru dibukukan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-hs-feepay]', (x, e, { W }) => W(async () => { const doc = x.dataset.hsFeepay, d = todayISO(); if (!await confirmDialog(`Bayar jasa medis ${doc}? PPh 21 bukan pegawai dipotong.`)) return; if (!await closeGuard([d])) return;
    try { await commitBatch(hospFeePayOps(doc, d, firstBank()), 'Jasa medis'); toast('Jasa medis dibayar'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
);
