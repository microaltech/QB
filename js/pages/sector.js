/* =========================================================
   Batch BJ — Industri & SDM
   1. Pertambangan: royalti/PNBP produksi per tonase & kualitas (tarif berjenjang), aktivitas pengupasan lapisan
      tanah fase produksi (nisbah kupas aktual vs rata-rata umur tambang), provisi reklamasi & pascatambang
      terdiskonto dengan akresi bunga, penyusutan aset reklamasi, pengukuran ulang estimasi, realisasi biaya
   2. Klaim BPJS Kesehatan (INA-CBG) untuk klinik: klaim per kunjungan, selisih tarif klinik vs INA-CBG,
      pengajuan berkas, verifikasi (pending/dispute/disetujui sebagian), pembayaran, umur piutang BPJS
   3. Perencanaan biaya SDM: kenaikan gaji, rekrutmen baru, karyawan keluar, THR & bonus, dampak BPJS & PPh 21
      per departemen per bulan, banding tahun lalu, kirim ke anggaran
   ========================================================= */
Object.assign(IND_MODS, { mining: ['Pertambangan', 'Royalti/PNBP per tonase & kalori, nisbah kupas dan aset pengupasan, provisi reklamasi & pascatambang terdiskonto dengan akresi.', '#/mining'] });
Object.assign(IND_ACCTS, { mining: [['5-5160', 'Beban Royalti & PNBP Produksi', 'cogs', 'mine_roy'], ['2-2580', 'Utang Royalti / PNBP', 'ocl', 'mine_roy_pay'], ['1-1650', 'Aset Aktivitas Pengupasan Lapisan Tanah', 'fa', 'mine_strip'],
  ['1-1660', 'Aset Reklamasi & Pascatambang', 'fa', 'mine_rehab_asset'], ['2-2880', 'Provisi Reklamasi & Pascatambang', 'ltl', 'mine_rehab'], ['8-8250', 'Beban Akresi Provisi Reklamasi', 'oe', 'mine_accr'], ['5-5170', 'Penyusutan Aset Reklamasi & Pengupasan', 'cogs', 'mine_dep']] });
IND_ACCTS.clinic.push(['4-4980', 'Selisih Tarif INA-CBG', 'income', 'bpjs_cbg']);
PAY_TABS.push(['#/workforce-plan', 'Rencana biaya SDM']);
const sxA = k => sysAcct(k)?.id || '';
const sxJ = (date, memo, lines, extra = {}, alloc) => ({ id: uid(), number: (alloc || numberAllocator())('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });

/* ---------- 1. Pertambangan ---------- */
const MINE_DEF = { commodity: 'coal', srPlan: 0, stripAcct: '', tiers: { open: [[4200, 5], [5200, 7], [Infinity, 10]], underground: [[4200, 4], [5200, 6], [Infinity, 8]] }, rate: 0 };
const mineCfg = () => ({ ...MINE_DEF, ...(DB.company.mining || {}) });
/* Tarif royalti batubara IUP berjenjang menurut kalori (GAR) dan metode tambang; komoditas lain memakai tarif tetap */
function mineRoyRate(p, cfg = mineCfg()) {
  if (p.rateOverride != null && p.rateOverride !== '') return num(p.rateOverride);
  if (cfg.commodity !== 'coal') return num(cfg.rate);
  const T = cfg.tiers[p.method === 'underground' ? 'underground' : 'open'] || MINE_DEF.tiers.open;
  return (T.find(([max]) => num(p.grade) <= max) || T[T.length - 1])[1];
}
/* Satu periode produksi → jurnal royalti + kapitalisasi/amortisasi aset pengupasan (fase produksi) */
function minePeriodCalc(p, stripBal = acctBalance(sxA('mine_strip')), cfg = mineCfg()) {
  const rate = mineRoyRate(p, cfg), base = round2(num(p.soldT) * num(p.price)), roy = Math.round(base * rate / 100);
  const sr = num(p.minedT) > 0 ? num(p.obBcm) / num(p.minedT) : 0, plan = num(cfg.srPlan), cost = num(p.stripCost), perBcm = num(p.obBcm) ? cost / num(p.obBcm) : 0;
  let cap = 0, amort = 0;
  if (plan > 0 && cost > 0 && sr > plan) cap = Math.round(cost * (sr - plan) / sr);
  else if (plan > 0 && sr < plan && stripBal > 0) amort = Math.min(round2(stripBal), Math.round(num(p.minedT) * (plan - sr) * (perBcm || 0)));
  return { rate, base, roy, sr: Math.round(sr * 100) / 100, plan, cap, amort };
}
function minePeriodOps(p, alloc = numberAllocator()) {
  const C = minePeriodCalc(p), d = monthEnd(p.period + '-01'), cfg = mineCfg(), stripAcct = cfg.stripAcct || sysAcct('cogs')?.id, out = { ...p, ...C, journalIds: [] }, ops = [];
  if (C.roy) { const j = sxJ(d, `Royalti/PNBP ${p.period}: ${_nf.format(num(p.soldT))} t × ${money(p.price)} × ${C.rate}%`, [{ acct: sxA('mine_roy'), debit: C.roy }, { acct: sxA('mine_roy_pay'), credit: C.roy }], { minePeriodId: p.id }, alloc); ops.push({ coll: 'journals', data: j }); out.journalIds.push(j.id); }
  if (C.cap) { const j = sxJ(d, `Kapitalisasi pengupasan ${p.period} (SR ${C.sr} > rata-rata ${C.plan})`, [{ acct: sxA('mine_strip'), debit: C.cap }, { acct: stripAcct, credit: C.cap }], { minePeriodId: p.id }, alloc); ops.push({ coll: 'journals', data: j }); out.journalIds.push(j.id); }
  if (C.amort) { const j = sxJ(d, `Amortisasi aset pengupasan ${p.period} (SR ${C.sr} < rata-rata ${C.plan})`, [{ acct: sxA('mine_dep'), debit: C.amort }, { acct: sxA('mine_strip'), credit: C.amort }], { minePeriodId: p.id }, alloc); ops.push({ coll: 'journals', data: j }); out.journalIds.push(j.id); }
  return [...ops, { coll: 'minePeriods', data: out }];
}
/* Provisi reklamasi: nilai kini estimasi biaya (harga sekarang × inflasi) didiskonto ke tanggal pengakuan */
const minePV = (est, infl, disc, from, to) => { const n = Math.max(0, daysBetween(from, to) / 365.25); return Math.round(num(est) * Math.pow(1 + num(infl) / 100, n) / Math.pow(1 + num(disc) / 100, n)); };
function rehabOpenOps(r, alloc = numberAllocator()) {
  const pv = minePV(r.estCost, r.infl, r.disc, r.date, r.closeDate), j = sxJ(r.date, `Pengakuan provisi reklamasi & pascatambang — ${r.name}`, [{ acct: sxA('mine_rehab_asset'), debit: pv }, { acct: sxA('mine_rehab'), credit: pv }], { rehabId: r.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'mineRehabs', data: { ...r, pv0: pv, prov: pv, asset: pv, through: ymAdd(ym(r.date), -1), spends: [], remeas: [] } }];
}
/* Akresi bunga (provisi × tarif diskonto ÷ 12) dan penyusutan garis lurus aset reklamasi sampai tanggal penutupan, per bulan */
function rehabRunOps(r, upto, alloc = numberAllocator()) {
  const ops = []; let prov = num(r.prov), asset = num(r.asset), m = r.through; const end = ym(addDays(r.closeDate, -1));
  while (ymAdd(m, 1) <= upto) {
    m = ymAdd(m, 1); const d = monthEnd(m + '-01'), acc = Math.round(prov * num(r.disc) / 1200), left = Math.max(1, ymDiff(m, end) + 1), dep = m > end ? 0 : Math.round(asset / left);
    if (acc || dep) ops.push({ coll: 'journals', data: sxJ(d, `Akresi & penyusutan reklamasi ${r.name} ${m}`, [{ acct: sxA('mine_accr'), debit: acc }, { acct: sxA('mine_rehab'), credit: acc }, { acct: sxA('mine_dep'), debit: dep }, { acct: sxA('mine_rehab_asset'), credit: dep }], { rehabId: r.id, rehabMonth: m }, alloc) });
    prov += acc; asset -= dep;
  }
  return ops.length ? [...ops, { coll: 'mineRehabs', data: { ...r, prov: round2(prov), asset: round2(asset), through: m } }] : [];
}
function rehabRemeasureOps(r, { date, estCost, disc }, alloc = numberAllocator()) {
  const d2 = disc != null && disc !== '' ? num(disc) : num(r.disc), pv = minePV(estCost, r.infl, d2, date, r.closeDate), delta = round2(pv - num(r.prov));
  const toAsset = delta >= 0 ? delta : -Math.min(-delta, num(r.asset)), toPL = round2(delta - toAsset);
  const j = sxJ(date, `Pengukuran ulang provisi reklamasi ${r.name}: estimasi ${money(estCost)}`, delta >= 0 ? [{ acct: sxA('mine_rehab_asset'), debit: delta }, { acct: sxA('mine_rehab'), credit: delta }]
    : [{ acct: sxA('mine_rehab'), debit: -delta }, { acct: sxA('mine_rehab_asset'), credit: -toAsset }, { acct: sxA('mine_dep'), credit: -toPL }], { rehabId: r.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'mineRehabs', data: { ...r, estCost: num(estCost), disc: d2, prov: pv, asset: round2(num(r.asset) + toAsset), remeas: [...(r.remeas || []), { date, estCost: num(estCost), delta, journalId: j.id }] } }];
}
function rehabSpendOps(r, { date, amount, acct }, alloc = numberAllocator()) {
  const j = sxJ(date, `Realisasi biaya reklamasi ${r.name}`, [{ acct: sxA('mine_rehab'), debit: num(amount) }, { acct, credit: num(amount) }], { rehabId: r.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'mineRehabs', data: { ...r, prov: round2(num(r.prov) - num(amount)), spends: [...(r.spends || []), { date, amount: num(amount), journalId: j.id }] } }];
}
function pageMining(params) {
  const head = pageHead('Pertambangan', '', 'Produksi dan penjualan per periode dengan royalti/PNBP berjenjang menurut kalori, nisbah kupas dengan kapitalisasi aset pengupasan (ISAK 29 / IFRIC 20), dan provisi reklamasi & pascatambang (PSAK 57) yang didiskonto dan diakresi setiap bulan.') + indTabs('#/mining');
  if (!indOn('mining')) return head + indGate('mining');
  const v = params.v || 'prod', w = can('write'), cfg = mineCfg(), P = DB.minePeriods.slice().sort((a, b) => b.period.localeCompare(a.period)), R = DB.mineRehabs, upto = ym(addMonthsKeep(todayISO(), -1));
  const pend = R.reduce((a, r) => a + Math.max(0, ymDiff(r.through, upto)), 0), y = todayISO().slice(0, 4), PY = P.filter(p => p.period.startsWith(y));
  const seg = `<nav class="seg">${[['prod', 'Produksi & royalti'], ['rehab', 'Reklamasi & pascatambang']].map(([k, l]) => `<a href="#/mining?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}<div class="grow"></div>${w ? `<button class="btn sm" data-mine-cfg>Pengaturan</button>` : ''}</nav>`;
  const kpi = `<div class="kpis row"><div class="kpi"><span>Produksi ${y}</span><b>${_nf.format(sum(PY, p => num(p.minedT)))} t</b></div><div class="kpi"><span>Penjualan ${y}</span><b>${_nf.format(sum(PY, p => num(p.soldT)))} t</b></div><div class="kpi"><span>Nisbah kupas ${y}</span><b>${sum(PY, p => num(p.minedT)) ? _nf.format(Math.round(sum(PY, p => num(p.obBcm)) / sum(PY, p => num(p.minedT)) * 100) / 100) : '—'}</b><small>rencana ${cfg.srPlan || '—'}</small></div>
    <div class="kpi"><span>Utang royalti</span><b>${money(acctBalance(sxA('mine_roy_pay')))}</b></div><div class="kpi"><span>Aset pengupasan</span><b>${money(acctBalance(sxA('mine_strip')))}</b></div><div class="kpi"><span>Provisi reklamasi</span><b>${money(acctBalance(sxA('mine_rehab')))}</b></div></div>`;
  if (v === 'rehab') return head + seg + kpi + `<div class="actions">${w ? `<button class="btn primary" data-rehab-new>${icon('plus', 16)} Provisi baru</button>${pend ? `<button class="btn" data-rehab-run="${upto}">Bukukan akresi & penyusutan s.d. ${upto} (${pend} bln)</button>` : ''}` : ''}</div>` +
    dataTable([{ h: 'Area / IUP', f: r => `<b>${esc(r.name)}</b><div class="muted small">diakui ${fmtDate(r.date)} · tutup ${fmtDate(r.closeDate)}</div>` }, { h: 'Estimasi biaya (harga kini)', cls: 'num', f: r => `${money(r.estCost)}<div class="muted small">inflasi ${r.infl}% · diskonto ${r.disc}%</div>` },
      { h: 'Nilai kini awal', cls: 'num', f: r => money(r.pv0) }, { h: 'Provisi', cls: 'num', f: r => `<b>${money(r.prov)}</b>` }, { h: 'Aset reklamasi (NBV)', cls: 'num', f: r => money(r.asset) }, { h: 'Dibukukan s.d.', f: r => r.through },
      { h: 'Realisasi', cls: 'num', f: r => money(sum(r.spends || [], s => s.amount)) }, { h: '', cls: 'right', f: r => w ? `<button class="btn sm" data-rehab-spend="${r.id}">Realisasi</button> <button class="btn sm" data-rehab-re="${r.id}">Ukur ulang</button>` : '' }], R, { empty: 'Belum ada provisi reklamasi.' }) +
    '<p class="muted small">Biaya reklamasi & pascatambang menurut rencana yang disetujui dinaikkan dengan inflasi sampai tanggal pelaksanaan lalu didiskonto (tarif sebelum pajak). Provisi bertambah setiap bulan oleh akresi (beban keuangan); aset reklamasi disusutkan sampai penutupan tambang. Perubahan estimasi atau tarif diskonto menyesuaikan aset dan provisi. Jaminan reklamasi yang ditempatkan di bank dicatat terpisah sebagai aset dibatasi penggunaannya.</p>';
  return head + seg + kpi + `<div class="actions">${w ? `<button class="btn primary" data-mine-new>${icon('plus', 16)} Periode produksi</button>${acctBalance(sxA('mine_roy_pay')) > 0 ? '<button class="btn" data-mine-pay>Bayar royalti / PNBP</button>' : ''}` : ''}</div>` +
    dataTable([{ h: 'Periode', f: p => `<b>${p.period}</b><div class="muted small">${p.method === 'underground' ? 'tambang bawah tanah' : 'tambang terbuka'}</div>` }, { h: 'Produksi (t)', cls: 'num', f: p => _nf.format(num(p.minedT)) }, { h: 'Tanah penutup (bcm)', cls: 'num', f: p => _nf.format(num(p.obBcm)) },
      { h: 'Nisbah kupas', cls: 'num', f: p => `<b class="${p.plan && p.sr > p.plan ? 'neg' : ''}">${_nf.format(p.sr)}</b>` }, { h: 'Terjual (t) × harga', cls: 'num', f: p => `${_nf.format(num(p.soldT))}<div class="muted small">@ ${money(p.price)} · ${_nf.format(num(p.grade))} kkal</div>` },
      { h: 'Royalti', cls: 'num', f: p => `<b>${money(p.roy)}</b><div class="muted small">${p.rate}%</div>` }, { h: 'Pengupasan', cls: 'num', f: p => p.cap ? `<span>+${money(p.cap)}</span><div class="muted small">dikapitalisasi</div>` : p.amort ? `<span class="neg">−${money(p.amort)}</span><div class="muted small">diamortisasi</div>` : '' }], P, { empty: 'Belum ada data produksi.' }) +
    `<p class="muted small">Tarif royalti batubara IUP (PP 26/2022): tambang terbuka 5% (≤ 4.200 kkal/kg), 7% (4.200–5.200), 10% (&gt; 5.200); bawah tanah 4%, 6%, 8%. Dasar pengenaan = tonase terjual × harga jual (tidak lebih rendah dari HBA/HPB). Bila nisbah kupas periode melebihi rata-rata umur tambang (${cfg.srPlan || 'belum diatur'}), kelebihan biaya pengupasan dikapitalisasi; bila di bawah rata-rata, aset pengupasan diamortisasi.</p>`;
}
function openMinePeriod() {
  const cfg = mineCfg(), last = DB.minePeriods.slice().sort((a, b) => b.period.localeCompare(a.period))[0] || {};
  const m = openModal({ title: 'Periode produksi', body: `<form data-mpf class="grid g3" onsubmit="return false">${field('Periode', `<input class="input" type="month" name="period" value="${last.period ? ymAdd(last.period, 1) : ym(addMonthsKeep(todayISO(), -1))}">`)}${field('Metode', `<select class="input" name="method"><option value="open">Tambang terbuka</option><option value="underground" ${last.method === 'underground' ? 'selected' : ''}>Bawah tanah</option></select>`)}${field('Kalori / kadar', `<input class="input num" type="number" name="grade" value="${last.grade || ''}" placeholder="kkal/kg GAR">`)}
    ${field('Produksi (ton)', '<input class="input num" type="number" name="minedT">')}${field('Tanah penutup dikupas (bcm)', '<input class="input num" type="number" name="obBcm">')}${field('Biaya pengupasan periode', '<input class="input num" type="number" name="stripCost">')}
    ${field('Terjual (ton)', '<input class="input num" type="number" name="soldT">')}${field('Harga jual per ton', `<input class="input num" type="number" name="price" value="${last.price || ''}">`)}${field('Tarif royalti manual % (kosong = otomatis)', '<input class="input num" type="number" step="any" name="rateOverride">')}<p class="span3 small" data-mp-info></p></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan &amp; bukukan</button>' });
  const f = $('[data-mpf]', m.el), read = () => ({ id: uid(), period: f.period.value, method: f.method.value, grade: num(f.grade.value), minedT: num(f.minedT.value), obBcm: num(f.obBcm.value), stripCost: num(f.stripCost.value), soldT: num(f.soldT.value), price: num(f.price.value), rateOverride: f.rateOverride.value });
  const sync = () => { const C = minePeriodCalc(read()); $('[data-mp-info]', f).textContent = `Tarif ${C.rate}% · royalti ${money(C.roy)} · nisbah kupas ${C.sr}${C.plan ? ` (rata-rata ${C.plan})` : ''}${C.cap ? ` · dikapitalisasi ${money(C.cap)}` : C.amort ? ` · amortisasi ${money(C.amort)}` : ''}`; };
  f.addEventListener('input', sync); sync();
  $('[data-ok]', m.el).onclick = async () => { const p = read(); if (!p.period) return toast('Isi periode', 'err'); if (DB.minePeriods.some(x => x.period === p.period)) return toast('Periode sudah dicatat', 'err'); if (!await closeGuard([monthEnd(p.period + '-01')])) return;
    try { await commitBatch(minePeriodOps(p), 'Produksi tambang ' + p.period); m.close(); toast('Periode dibukukan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}
function openRehab() {
  const m = openModal({ title: 'Provisi reklamasi & pascatambang', body: `<form data-rhf class="grid g2" onsubmit="return false">${field('Area / IUP / rencana', '<input class="input" name="name" placeholder="mis. Pit Utara — RPT 2026">', 'span2')}${field('Tanggal pengakuan', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Perkiraan pelaksanaan / penutupan', `<input class="input" type="date" name="closeDate" value="${addMonthsKeep(todayISO(), 60)}">`)}
    ${field('Estimasi biaya (harga saat ini)', '<input class="input num" type="number" name="estCost">')}${field('Inflasi % / tahun', '<input class="input num" type="number" step="any" name="infl" value="3">')}${field('Tarif diskonto % / tahun', '<input class="input num" type="number" step="any" name="disc" value="7">')}<p class="small" data-rh-info></p></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Akui provisi</button>' });
  const f = $('[data-rhf]', m.el), sync = () => { $('[data-rh-info]', f).textContent = num(f.estCost.value) ? `Nilai kini ${money(minePV(f.estCost.value, f.infl.value, f.disc.value, f.date.value, f.closeDate.value))}` : ''; };
  f.addEventListener('input', sync);
  $('[data-ok]', m.el).onclick = async () => { const r = { id: uid(), name: f.name.value.trim(), date: f.date.value, closeDate: f.closeDate.value, estCost: num(f.estCost.value), infl: num(f.infl.value), disc: num(f.disc.value) };
    if (!r.name || !(r.estCost > 0)) return toast('Isi nama dan estimasi biaya', 'err'); if (r.closeDate <= r.date) return toast('Tanggal penutupan harus setelah pengakuan', 'err'); if (!await closeGuard([r.date])) return;
    try { await commitBatch(rehabOpenOps(r), 'Provisi reklamasi'); m.close(); toast('Provisi diakui'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}

/* ---------- 2. Klaim BPJS Kesehatan (INA-CBG) ---------- */
const BPJS_ST = { draft: ['Belum diajukan', 'st-open'], submitted: ['Diajukan', 'st-partial'], pending: ['Pending / dispute', 'st-overdue'], verified: ['Terverifikasi', 'st-open'], paid: ['Dibayar', 'st-paid'], rejected: ['Ditolak', 'st-void'] };
function bpjsCustomerOps() { const c = DB.customers.find(x => x.bpjs); return c ? { id: c.id, ops: [] } : (cu => ({ id: cu.id, ops: [{ coll: 'customers', data: cu }] }))({ id: uid(), name: 'BPJS Kesehatan', bpjs: true, active: true, email: '', phone: '', address: '' }); }
/* Tarif klinik dihitung dari tindakan + obat kunjungan; faktur ke BPJS sebesar tarif INA-CBG, selisihnya ke akun Selisih Tarif INA-CBG */
const visitTariff = v => round2(sum(v.services || [], s => num(s.rate)) + sum(v.rx || [], r => num(r.qty) * num(r.rate ?? getItem(r.itemId)?.price)));
function bpjsClaimOps(v, { sep, cbg, cbgDesc = '', severity = 'I', kind = 'RJ', tariff }, alloc = numberAllocator()) {
  const B = bpjsCustomerOps(), p = byId('patients', v.patientId) || {}, svc = sxA('clinic_svc'), drug = sxA('clinic_drug'), rs = visitTariff(v), diff = round2(num(tariff) - rs);
  const lines = [...(v.services || []).map(s => ({ itemId: '', desc: s.desc, qty: 1, rate: num(s.rate), taxable: false, incAcct: svc })),
    ...(v.rx || []).map(r => { const it = getItem(r.itemId) || {}; return { itemId: r.itemId, desc: it.name || 'Obat', qty: num(r.qty), rate: num(r.rate ?? it.price), taxable: false, incAcct: drug }; }),
    ...(diff ? [{ itemId: '', desc: `Selisih tarif INA-CBG ${cbg}${cbgDesc ? ' — ' + cbgDesc : ''}`, qty: 1, rate: diff, taxable: false, incAcct: sxA('bpjs_cbg') }] : [])];
  const inv = { ...ind3Inv(B.id, v.date, lines, { taxRate: 0, visitId: v.id, memo: `Klaim BPJS ${sep} · ${p.mrn || ''} ${p.name || ''}` }, alloc), dueDate: addDays(v.date, 30) };
  const c = { id: uid(), number: 'KLM-' + String(DB.bpjsClaims.length + 1).padStart(5, '0'), visitId: v.id, patientId: v.patientId, date: v.date, sep, cbg, cbgDesc, severity, kind, rsTariff: rs, cbgTariff: round2(num(tariff)), diff, invoiceId: inv.id, status: 'draft', created: new Date().toISOString() };
  return [...B.ops, { coll: 'invoices', data: inv }, { coll: 'visits', data: { ...v, status: 'billed', invoiceId: inv.id, bpjsClaimId: c.id } }, { coll: 'bpjsClaims', data: c }];
}
/* Verifikasi: jumlah disetujui < tarif klaim → nota kredit selisih (mengurangi piutang BPJS & pendapatan selisih tarif) */
function bpjsVerifyOps(c, { date, approved, status = 'verified', note = '' }, alloc = numberAllocator()) {
  const cut = round2(num(c.cbgTariff) - num(approved)), ops = [], B = getCustomer(byId('invoices', c.invoiceId)?.customerId) || {};
  if (cut > 0.004 && status !== 'pending') { const cm = { id: uid(), number: alloc('creditMemo'), date, customerId: B.id, email: '', billAddr: '', taxRate: 0, discountPct: 0, currency: HOME_CUR, fxRate: 1, memo: `${status === 'rejected' ? 'Klaim ditolak' : 'Koreksi verifikasi'} BPJS ${c.sep}${note ? ' — ' + note : ''}`, lines: [{ itemId: '', desc: `Koreksi verifikasi klaim ${c.number}`, qty: 1, rate: cut, taxable: false, incAcct: sxA('bpjs_cbg') }], applied: [{ docId: c.invoiceId, amount: cut }], bpjsClaimId: c.id, created: new Date().toISOString() };
    ops.push({ coll: 'creditMemos', data: cm }); }
  return [...ops, { coll: 'bpjsClaims', data: { ...c, status, verifiedDate: date, approved: status === 'pending' ? null : round2(num(approved)), cut: status === 'pending' ? 0 : Math.max(0, cut), verifyNote: note, creditMemoId: ops[0]?.data.id || c.creditMemoId || '' } }];
}
function bpjsPayOps(claims, { date, acct, amount }, alloc = numberAllocator()) {
  const due = claims.map(c => ({ c, b: invoiceBalance(byId('invoices', c.invoiceId)) })).filter(x => x.b > 0.004), tot = round2(sum(due, x => x.b)), amt = amount == null ? tot : Math.min(round2(num(amount)), tot);
  let left = amt; const applied = []; for (const x of due) { const a = Math.min(left, x.b); if (a > 0.004) { applied.push({ docId: x.c.invoiceId, amount: round2(a) }); left = round2(left - a); } }
  const cust = byId('invoices', due[0]?.c.invoiceId)?.customerId, pay = { id: uid(), number: alloc('payment'), date, customerId: cust, depositAcct: acct, amount: amt, method: 'Transfer BPJS', currency: HOME_CUR, fxRate: 1, memo: `Pembayaran klaim BPJS ${claims.length} berkas`, applied, created: new Date().toISOString() };
  const paidIds = new Set(applied.filter(a => { const x = due.find(d => d.c.invoiceId === a.docId); return a.amount >= x.b - 0.004; }).map(a => a.docId));
  return [{ coll: 'payments', data: pay }, ...claims.filter(c => paidIds.has(c.invoiceId)).map(c => ({ coll: 'bpjsClaims', data: { ...c, status: 'paid', paidDate: date, paymentId: pay.id } }))];
}
const bpjsDeadline = c => addMonthsKeep(c.date, 6);
function pageBpjsClaims(params) {
  const head = pageHead('Klaim BPJS Kesehatan', '', 'Kunjungan peserta JKN ditagihkan ke BPJS Kesehatan sebesar tarif INA-CBG. Selisih antara tarif klinik dan paket INA-CBG dicatat terpisah sehingga untung/rugi paket terlihat per diagnosis. Lacak pengajuan, verifikasi, klaim pending, dan pembayaran.') + indTabs('#/clinic') +
    `<nav class="seg"><a href="#/clinic?v=visits">Kunjungan</a><a href="#/clinic?v=patients">Pasien</a><a href="#/clinic?v=expiry">Kedaluwarsa obat</a><a href="#/bpjs-claims" class="active">Klaim BPJS</a></nav>`;
  if (!indOn('clinic')) return head + indGate('clinic');
  const w = can('write');
  if (!sysAcct('bpjs_cbg')) return head + `<div class="empty">Akun Selisih Tarif INA-CBG belum ada. ${w ? '<button class="btn primary" data-bpjs-setup>Siapkan akun</button>' : ''}</div>`;
  const st = params.st || 'open', T = todayISO(), L = DB.bpjsClaims.filter(c => st === 'all' || (st === 'open' ? !['paid', 'rejected'].includes(c.status) : c.status === st)).sort((a, b) => b.date.localeCompare(a.date));
  const unclaimed = DB.visits.filter(v => !v.invoiceId && /bpjs|jkn/i.test(byId('patients', v.patientId)?.insurer || '')), A = DB.bpjsClaims.filter(c => !['paid', 'rejected'].includes(c.status));
  const recv = sum(A, c => invoiceBalance(byId('invoices', c.invoiceId) || { lines: [] })), byCbg = {};
  for (const c of DB.bpjsClaims.filter(c => c.status !== 'rejected')) { const k = c.cbg || '—', x = byCbg[k] || (byCbg[k] = { cbg: k, desc: c.cbgDesc, n: 0, rs: 0, cbgT: 0 }); x.n++; x.rs += num(c.rsTariff); x.cbgT += num(c.approved ?? c.cbgTariff); }
  const agingB = [[30, '≤ 30'], [60, '31–60'], [90, '61–90'], [Infinity, '> 90']], age = c => daysBetween(c.submittedDate || c.date, T);
  return head + `<div class="kpis row"><div class="kpi ${unclaimed.length ? 'warn' : ''}"><span>Kunjungan JKN belum diklaim</span><b>${unclaimed.length}</b></div><div class="kpi"><span>Belum diajukan</span><b>${DB.bpjsClaims.filter(c => c.status === 'draft').length}</b></div><div class="kpi ${DB.bpjsClaims.some(c => c.status === 'pending') ? 'warn' : ''}"><span>Pending / dispute</span><b>${DB.bpjsClaims.filter(c => c.status === 'pending').length}</b></div>
      <div class="kpi"><span>Piutang BPJS</span><b>${money(recv)}</b></div><div class="kpi"><span>Selisih tarif (INA-CBG − klinik)</span><b class="${sum(DB.bpjsClaims.filter(c => c.status !== 'rejected'), c => num(c.approved ?? c.cbgTariff) - num(c.rsTariff)) < 0 ? 'neg' : ''}">${money(sum(DB.bpjsClaims.filter(c => c.status !== 'rejected'), c => num(c.approved ?? c.cbgTariff) - num(c.rsTariff)))}</b></div>
      ${agingB.map(([d, l], i) => `<div class="kpi"><span>Umur ${l} hari</span><b>${money(sum(A.filter(c => age(c) <= d && (i === 0 || age(c) > agingB[i - 1][0])), c => invoiceBalance(byId('invoices', c.invoiceId) || { lines: [] })))}</b></div>`).join('')}</div>` +
    (unclaimed.length ? `<div class="card"><h3>Kunjungan peserta JKN belum diklaim</h3>${dataTable([{ h: 'Tanggal', f: v => fmtDate(v.date) }, { h: 'Pasien', f: v => esc(byId('patients', v.patientId)?.name || '') }, { h: 'Diagnosis', f: v => esc(v.diagnosis || '') }, { h: 'Tarif klinik', cls: 'num', f: v => money(visitTariff(v)) }, { h: 'Batas pengajuan', f: v => `<span class="${addMonthsKeep(v.date, 6) < addDays(T, 30) ? 'neg' : ''}">${fmtDate(addMonthsKeep(v.date, 6))}</span>` }, { h: '', cls: 'right', f: v => w ? `<button class="btn sm primary" data-bpjs-new="${v.id}">Buat klaim</button>` : '' }], unclaimed)}</div>` : '') +
    `<nav class="seg">${[['open', 'Berjalan'], ['draft', 'Belum diajukan'], ['pending', 'Pending'], ['paid', 'Dibayar'], ['rejected', 'Ditolak'], ['all', 'Semua']].map(([k, l]) => `<a href="#/bpjs-claims?st=${k}" class="${st === k ? 'active' : ''}">${l}</a>`).join('')}<div class="grow"></div>${w ? `<button class="btn sm" data-bpjs-submit ${DB.bpjsClaims.some(c => c.status === 'draft') ? '' : 'disabled'}>Ajukan semua draf</button><button class="btn sm" data-bpjs-pay ${DB.bpjsClaims.some(c => c.status === 'verified') ? '' : 'disabled'}>Terima pembayaran</button>` : ''}<button class="btn sm" data-bpjs-csv>${icon('download', 14)} Rekap CSV</button></nav>` +
    dataTable([{ h: 'Klaim', f: c => `<b>${esc(c.number)}</b><div class="muted small">SEP ${esc(c.sep)} · ${fmtDate(c.date)}</div>` }, { h: 'Pasien', f: c => esc(byId('patients', c.patientId)?.name || '') }, { h: 'INA-CBG', f: c => `${esc(c.cbg)} <span class="muted small">${c.kind} · ${c.severity}</span><div class="muted small">${esc(c.cbgDesc || '')}</div>` },
      { h: 'Tarif klinik', cls: 'num', f: c => money(c.rsTariff) }, { h: 'Tarif INA-CBG', cls: 'num', f: c => `${money(c.cbgTariff)}${c.approved != null && c.approved !== c.cbgTariff ? `<div class="muted small">disetujui ${money(c.approved)}</div>` : ''}` }, { h: 'Selisih', cls: 'num', f: c => `<span class="${num(c.approved ?? c.cbgTariff) - c.rsTariff < 0 ? 'neg' : 'pos'}">${money(num(c.approved ?? c.cbgTariff) - c.rsTariff)}</span>` },
      { h: 'Status', f: c => `<span class="status ${BPJS_ST[c.status][1]}">${BPJS_ST[c.status][0]}</span>${c.status === 'draft' && bpjsDeadline(c) < addDays(T, 30) ? `<div class="small neg">batas ${fmtDate(bpjsDeadline(c))}</div>` : c.status === 'submitted' && age(c) > 21 ? `<div class="small neg">${age(c)} hari sejak diajukan</div>` : c.verifyNote ? `<div class="muted small">${esc(c.verifyNote)}</div>` : ''}` },
      { h: '', cls: 'right', f: c => w && ['submitted', 'pending'].includes(c.status) ? `<button class="btn sm" data-bpjs-ver="${c.id}">Hasil verifikasi</button>` : '' }], L, { empty: 'Belum ada klaim.' }) +
    `<h3 class="section-title">Untung/rugi paket per kode INA-CBG</h3>` + dataTable([{ h: 'Kode', f: x => `<b>${esc(x.cbg)}</b> <span class="muted small">${esc(x.desc || '')}</span>` }, { h: 'Kasus', cls: 'num', f: x => x.n }, { h: 'Tarif klinik', cls: 'num', f: x => money(x.rs) }, { h: 'INA-CBG', cls: 'num', f: x => money(x.cbgT) }, { h: 'Selisih', cls: 'num', f: x => `<b class="${x.cbgT - x.rs < 0 ? 'neg' : 'pos'}">${money(x.cbgT - x.rs)}</b>` }, { h: 'Rasio', cls: 'num', f: x => x.rs ? (x.cbgT / x.rs * 100).toFixed(0) + '%' : '—' }], Object.values(byCbg).sort((a, b) => (a.cbgT - a.rs) - (b.cbgT - b.rs)), { empty: '—' }) +
    '<p class="muted small">Klaim diajukan paling lambat 6 bulan setelah pelayanan; BPJS membayar klaim lengkap paling lambat 15 hari kerja setelah berkas diterima. Klaim pending/dispute tetap dicatat sebagai piutang sampai ada keputusan; koreksi verifikasi dibukukan sebagai nota kredit atas faktur klaim.</p>';
}
function openBpjsClaim(visitId) {
  const v = byId('visits', visitId), memo = DB.company.clinic?.cbg || {};
  const m = openModal({ title: 'Klaim BPJS — ' + (byId('patients', v.patientId)?.name || ''), body: `<form data-bpcf class="grid g2" onsubmit="return false">${field('No. SEP', '<input class="input" name="sep">')}${field('Jenis rawat', '<select class="input" name="kind"><option value="RJ">Rawat jalan</option><option value="RI">Rawat inap</option></select>')}
    ${field('Kode INA-CBG', `<input class="input" name="cbg" list="cbg-list" placeholder="mis. Q-5-44-0"><datalist id="cbg-list">${Object.entries(memo).map(([k, x]) => `<option value="${esc(k)}">${esc(x.desc || '')} · ${money(x.tariff)}</option>`).join('')}</datalist>`)}${field('Tingkat keparahan', '<select class="input" name="severity"><option>I</option><option>II</option><option>III</option></select>')}
    ${field('Deskripsi paket', `<input class="input" name="cbgDesc" value="${esc(v.diagnosis || '')}">`)}${field('Tarif INA-CBG', '<input class="input num" type="number" name="tariff">')}<p class="span2 small" data-bc-info></p></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Buat klaim</button>' });
  const f = $('[data-bpcf]', m.el), rs = visitTariff(v), sync = () => { const t = num(f.tariff.value); $('[data-bc-info]', f).innerHTML = `Tarif klinik ${money(rs)}${t ? ` · selisih <b class="${t - rs < 0 ? 'neg' : 'pos'}">${money(t - rs)}</b>` : ''}`; };
  f.cbg.addEventListener('change', () => { const x = memo[f.cbg.value.trim()]; if (x) { if (!f.tariff.value) f.tariff.value = x.tariff; if (x.desc) f.cbgDesc.value = x.desc; } sync(); });
  f.addEventListener('input', sync); sync();
  $('[data-ok]', m.el).onclick = async () => { const d = { sep: f.sep.value.trim(), cbg: f.cbg.value.trim(), cbgDesc: f.cbgDesc.value.trim(), severity: f.severity.value, kind: f.kind.value, tariff: num(f.tariff.value) };
    if (!d.sep || !d.cbg || !(d.tariff > 0)) return toast('Isi No. SEP, kode INA-CBG, dan tarif', 'err'); if (!await closeGuard([v.date])) return;
    try { await commitBatch(bpjsClaimOps(v, d), 'Klaim BPJS'); await saveCompany({ ...DB.company, clinic: { ...(DB.company.clinic || {}), cbg: { ...memo, [d.cbg]: { tariff: d.tariff, desc: d.cbgDesc } } } }).catch(() => {}); m.close(); toast('Klaim dibuat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}
function openBpjsVerify(id) {
  const c = byId('bpjsClaims', id);
  const m = openModal({ title: 'Hasil verifikasi ' + c.number, body: `<form data-bvf class="grid g2" onsubmit="return false">${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Hasil', '<select class="input" name="status"><option value="verified">Layak bayar</option><option value="pending">Pending / dispute</option><option value="rejected">Tidak layak (ditolak)</option></select>')}
    ${field(`Jumlah disetujui (klaim ${money(c.cbgTariff)})`, `<input class="input num" type="number" name="approved" value="${c.cbgTariff}">`)}${field('Catatan verifikator', '<input class="input" name="note">')}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-bvf]', m.el); f.status.onchange = () => { if (f.status.value === 'rejected') f.approved.value = 0; };
  $('[data-ok]', m.el).onclick = async () => { const a = num(f.approved.value); if (a > c.cbgTariff + 0.004) return toast('Melebihi tarif klaim', 'err'); if (!await closeGuard([f.date.value])) return;
    try { await commitBatch(bpjsVerifyOps(c, { date: f.date.value, approved: f.status.value === 'rejected' ? 0 : a, status: f.status.value, note: f.note.value.trim() }), 'Verifikasi klaim BPJS'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}

/* ---------- 3. Perencanaan biaya SDM ---------- */
function wfCompute(plan) {
  const y = String(plan.year), months = Array.from({ length: 12 }, (_, i) => `${y}-${String(i + 1).padStart(2, '0')}`), y0 = y + '-01-01';
  const exitOf = Object.fromEntries((plan.exits || []).map(x => [x.employeeId, +x.month]));
  const emps = [...DB.employees.filter(e => e.active !== false || (e.endDate && e.endDate >= y0)).map(e => ({ ...e, _new: false })),
    ...(plan.hires || []).map((h, i) => ({ id: 'hire-' + i, name: h.position || 'Rekrutmen baru', position: h.position, dept: h.dept, base: num(h.base), allowance: num(h.allowance), ptkp: h.ptkp || 'TK/0', joinDate: months[Math.max(0, num(h.month) - 1)] + '-01', bpjsKes: true, bpjsTk: true, jp: true, _new: true, _count: Math.max(1, num(h.count) || 1) }))];
  const rows = {}, put = (dept, m, k, v) => { const r = rows[dept] || (rows[dept] = { dept, m: months.map(() => ({ hc: 0, gross: 0, employer: 0, pph21: 0, thr: 0, bonus: 0, raise: 0 })) }); r.m[m][k] += v; };
  for (const e of emps) {
    const dept = e.dept || 'Tanpa departemen', pct = plan.deptRaise?.[dept] != null && plan.deptRaise[dept] !== '' ? num(plan.deptRaise[dept]) : num(plan.raisePct), mult = e._count || 1;
    let ytd = { bruto: 0, pph21: 0, iuran: 0 };
    months.forEach((per, i) => {
      const ms = per + '-01', me = monthEnd(ms);
      if ((e.joinDate || '0000') > me || (e.endDate && e.endDate < ms) || (exitOf[e.id] && i + 1 > exitOf[e.id])) return;
      const up = !e._new && i + 1 >= num(plan.raiseMonth || 1) ? 1 + pct / 100 : 1, base = Math.round(num(e.base) * up), allow = Math.round(num(e.allowance) * up);
      const tenure = e.joinDate ? ymDiff(ym(e.joinDate), per) + (+e.joinDate.slice(8) <= 1 ? 1 : 0) : 12;
      const thr = i + 1 === num(plan.thrMonth) && tenure >= 1 ? Math.round((base + allow) * Math.min(12, tenure) / 12) : 0;
      const bonus = i + 1 === num(plan.bonusMonth) && num(plan.bonusMonths) ? Math.round(base * num(plan.bonusMonths)) : 0;
      const L = computePayLine(e, { base, allowance: allow, bonus: thr + bonus, natura: 0 }, per, ytd);
      ytd = { bruto: ytd.bruto + L.bruto, pph21: ytd.pph21 + L.pph21, iuran: ytd.iuran + L.jhtE + L.jpE + num(L.dplkE) };
      put(dept, i, 'hc', mult); put(dept, i, 'gross', L.gross * mult); put(dept, i, 'employer', (L.employer + num(L.dplkC)) * mult); put(dept, i, 'pph21', L.pph21 * mult); put(dept, i, 'thr', thr * mult); put(dept, i, 'bonus', bonus * mult); put(dept, i, 'raise', (base + allow - num(e.base) - num(e.allowance)) * mult);
    });
  }
  const prev = {}, PR = DB.payruns.filter(r => String(r.period).startsWith(String(+y - 1))), prevN = new Set(PR.map(r => String(r.period).slice(0, 7))).size, ann = prevN ? 12 / prevN : 1; for (const r of PR) for (const l of r.lines || []) { const d = byId('employees', l.employeeId)?.dept || 'Tanpa departemen'; prev[d] = round2((prev[d] || 0) + num(l.gross) + num(l.employer ?? (num(l.kesC) + num(l.jhtC) + num(l.jkk) + num(l.jkm) + num(l.jpC)))); }
  const list = Object.values(rows).map(r => { const t = k => round2(sum(r.m, x => x[k])); return { ...r, gross: t('gross'), employer: t('employer'), pph21: t('pph21'), thr: t('thr'), bonus: t('bonus'), raise: t('raise'), cost: round2(t('gross') + t('employer')), hcEnd: r.m[11].hc, hcStart: r.m[0].hc, prev: Math.round((prev[r.dept] || 0) * ann) }; }).sort((a, b) => b.cost - a.cost);
  const tot = k => round2(sum(list, r => r[k]));
  return { months, list, prevN, total: { gross: tot('gross'), employer: tot('employer'), pph21: tot('pph21'), thr: tot('thr'), bonus: tot('bonus'), raise: tot('raise'), cost: tot('cost'), prev: tot('prev'), hcStart: tot('hcStart'), hcEnd: tot('hcEnd') }, byMonth: months.map((_, i) => ({ gross: round2(sum(list, r => r.m[i].gross)), employer: round2(sum(list, r => r.m[i].employer)), hc: sum(list, r => r.m[i].hc) })) };
}
function wfBudgetOp(plan, R = wfCompute(plan)) {
  const sal = salaryAcctId(), bp = sxA('bpjs_exp'), amounts = {};
  amounts[sal] = R.byMonth.map(x => Math.round(x.gross)); if (bp) amounts[bp] = R.byMonth.map(x => Math.round(x.employer));
  return { coll: 'budgets', data: { id: plan.budgetId || uid(), name: `Biaya SDM ${plan.year} — ${plan.name}`, fyStart: `${plan.year}-01-01`, amounts, classId: '', wfPlanId: plan.id } };
}
function pageWorkforcePlan(params) {
  const w = can('write'), plans = DB.wfPlans.slice().sort((a, b) => b.year - a.year), plan = byId('wfPlans', params.id) || plans[0];
  const head = pageHead('Rencana Biaya SDM', w ? `<button class="btn primary" data-wf-new>${icon('plus', 16)} Skenario baru</button>` : '', 'Simulasikan kenaikan gaji, rekrutmen, karyawan keluar, THR, dan bonus untuk tahun anggaran: biaya gaji, iuran BPJS perusahaan, dan PPh 21 dihitung per karyawan per bulan dengan aturan penggajian yang sama, lalu dirangkum per departemen.') + tabs(PAY_TABS, '#/workforce-plan');
  if (!plan) return head + '<div class="empty">Belum ada skenario. Buat skenario untuk tahun anggaran berikutnya.</div>';
  const R = wfCompute(plan), mx = Math.max(1, ...R.byMonth.map(x => x.gross + x.employer)), d = (a, b) => b ? `<span class="${a > b ? 'neg' : 'pos'}">${a >= b ? '+' : ''}${((a - b) / b * 100).toFixed(1)}%</span>` : '—';
  return head + `<nav class="seg">${plans.map(p => `<a href="#/workforce-plan?id=${p.id}" class="${p.id === plan.id ? 'active' : ''}">${esc(p.year + ' · ' + p.name)}</a>`).join('')}<div class="grow"></div>${w ? `<button class="btn sm" data-wf-edit="${plan.id}">Ubah asumsi</button><button class="btn sm" data-wf-budget="${plan.id}">Kirim ke anggaran</button>` : ''}</nav>
    <div class="kpis row"><div class="kpi"><span>Total biaya SDM ${plan.year}</span><b>${money(R.total.cost)}</b><small>${d(R.total.cost, R.total.prev)} vs ${+plan.year - 1}</small></div><div class="kpi"><span>Gaji bruto</span><b>${money(R.total.gross)}</b></div><div class="kpi"><span>BPJS perusahaan</span><b>${money(R.total.employer)}</b></div><div class="kpi"><span>THR + bonus</span><b>${money(R.total.thr + R.total.bonus)}</b></div>
      <div class="kpi"><span>Dampak kenaikan gaji</span><b>${money(R.total.raise)}</b></div><div class="kpi"><span>PPh 21 karyawan</span><b>${money(R.total.pph21)}</b></div><div class="kpi"><span>Headcount Jan → Des</span><b>${R.total.hcStart} → ${R.total.hcEnd}</b></div></div>
    <div class="card"><h3>Biaya per bulan</h3><div style="display:flex;align-items:flex-end;gap:6px;height:130px">${R.byMonth.map((x, i) => `<div style="flex:1;display:flex;flex-direction:column;justify-content:flex-end;height:100%" title="${R.months[i]}: gaji ${money(x.gross)} · BPJS ${money(x.employer)} · ${x.hc} orang"><div style="height:${x.employer / mx * 100}%;background:#7fb8a4;border-radius:4px 4px 0 0"></div><div style="height:${x.gross / mx * 100}%;background:var(--primary,#107a57);margin-top:2px"></div><div class="muted small" style="text-align:center">${R.months[i].slice(5)}</div></div>`).join('')}</div><p class="muted small">Hijau tua: gaji bruto (termasuk THR/bonus) · hijau muda: iuran BPJS perusahaan.</p></div>` +
    dataTable([{ h: 'Departemen', f: r => `<b>${esc(r.dept)}</b><div class="muted small">${r.hcStart} → ${r.hcEnd} orang</div>` }, { h: 'Gaji bruto', cls: 'num', f: r => money(r.gross) }, { h: 'THR', cls: 'num', f: r => money(r.thr) }, { h: 'Bonus', cls: 'num', f: r => money(r.bonus) }, { h: 'BPJS perusahaan', cls: 'num', f: r => money(r.employer) },
      { h: 'Total biaya', cls: 'num', f: r => `<b>${money(r.cost)}</b>` }, { h: `Realisasi ${+plan.year - 1}${R.prevN && R.prevN < 12 ? ` (disetahunkan dari ${R.prevN} bln)` : ''}`, cls: 'num', f: r => r.prev ? money(r.prev) : '—' }, { h: 'Perubahan', cls: 'num', f: r => d(r.cost, r.prev) }, { h: 'PPh 21', cls: 'num', f: r => money(r.pph21) }], R.list, { foot: `<tr><td><b>Total</b></td><td class="num">${money(R.total.gross)}</td><td class="num">${money(R.total.thr)}</td><td class="num">${money(R.total.bonus)}</td><td class="num">${money(R.total.employer)}</td><td class="num"><b>${money(R.total.cost)}</b></td><td class="num">${money(R.total.prev)}</td><td class="num">${d(R.total.cost, R.total.prev)}</td><td class="num">${money(R.total.pph21)}</td></tr>` }) +
    `<p class="muted small">Asumsi: kenaikan ${num(plan.raisePct)}% mulai bulan ${plan.raiseMonth || 1}${Object.keys(plan.deptRaise || {}).length ? ' (berbeda per departemen)' : ''}; THR bulan ${plan.thrMonth || '—'} (prorata masa kerja &lt; 12 bulan); bonus ${num(plan.bonusMonths)}× gaji pokok bulan ${plan.bonusMonth || '—'}; ${(plan.hires || []).reduce((a, h) => a + (num(h.count) || 1), 0)} rekrutmen baru; ${(plan.exits || []).length} karyawan keluar. PPh 21 memakai TER bulanan dan perhitungan setahun di Desember.</p>`;
}
function openWfPlan(id) {
  const p = id ? structuredClone(byId('wfPlans', id)) : { name: 'Dasar', year: +todayISO().slice(0, 4) + 1, raisePct: 6, raiseMonth: 1, thrMonth: 3, bonusMonths: 1, bonusMonth: 12, deptRaise: {}, hires: [], exits: [] };
  const depts = [...new Set(DB.employees.map(e => e.dept).filter(Boolean))], emps = DB.employees.filter(e => e.active !== false);
  const hrow = h => `<tr data-h><td><input class="input" name="hd" list="wf-dept" value="${esc(h.dept || '')}"></td><td><input class="input" name="hp" value="${esc(h.position || '')}"></td><td><input class="input num" type="number" name="hn" value="${h.count || 1}" style="max-width:60px"></td><td><input class="input num" type="number" name="hb" value="${h.base || ''}"></td><td><input class="input num" type="number" name="ha" value="${h.allowance || 0}"></td><td><input class="input num" type="number" min="1" max="12" name="hm" value="${h.month || 1}" style="max-width:60px"></td><td><button type="button" class="icon-btn" data-wfdel>${icon('trash', 16)}</button></td></tr>`;
  const xrow = x => `<tr data-x><td><select class="input" name="xe">${options(emps, x.employeeId || '', { blank: 'Pilih karyawan' })}</select></td><td><input class="input num" type="number" min="1" max="12" name="xm" value="${x.month || 12}" style="max-width:60px"></td><td><button type="button" class="icon-btn" data-wfdel>${icon('trash', 16)}</button></td></tr>`;
  const m = openModal({ title: id ? 'Ubah skenario' : 'Skenario biaya SDM', size: 'lg', body: `<form data-wff onsubmit="return false"><datalist id="wf-dept">${depts.map(d => `<option value="${esc(d)}">`).join('')}</datalist><div class="grid g3">${field('Nama skenario', `<input class="input" name="name" value="${esc(p.name)}">`)}${field('Tahun', `<input class="input num" type="number" name="year" value="${p.year}">`)}${field('Kenaikan gaji umum %', `<input class="input num" type="number" step="any" name="raisePct" value="${p.raisePct}">`)}
    ${field('Berlaku mulai bulan', `<input class="input num" type="number" min="1" max="12" name="raiseMonth" value="${p.raiseMonth}">`)}${field('THR dibayar bulan', `<input class="input num" type="number" min="0" max="12" name="thrMonth" value="${p.thrMonth}">`)}${field('Bonus (× gaji pokok) / bulan', `<div class="row"><input class="input num" type="number" step="any" name="bonusMonths" value="${p.bonusMonths}"><input class="input num" type="number" min="0" max="12" name="bonusMonth" value="${p.bonusMonth}"></div>`)}</div>
    ${depts.length ? `<h4>Kenaikan per departemen (kosong = umum)</h4><div class="grid g3">${depts.map(d => field(esc(d), `<input class="input num" type="number" step="any" name="dr_${esc(d)}" value="${p.deptRaise?.[d] ?? ''}">`)).join('')}</div>` : ''}
    <h4>Rekrutmen baru</h4><table class="table compact"><thead><tr><th>Departemen</th><th>Posisi</th><th>Jumlah</th><th>Gaji pokok</th><th>Tunjangan</th><th>Mulai bln</th><th></th></tr></thead><tbody data-hrows>${(p.hires || []).map(hrow).join('')}</tbody></table><button type="button" class="btn sm" data-hadd>${icon('plus', 14)} Posisi</button>
    <h4>Karyawan keluar / pensiun</h4><table class="table compact"><thead><tr><th>Karyawan</th><th>Bulan terakhir</th><th></th></tr></thead><tbody data-xrows>${(p.exits || []).map(xrow).join('')}</tbody></table><button type="button" class="btn sm" data-xadd>${icon('plus', 14)} Karyawan keluar</button></form>`,
    footer: `${id ? '<button class="btn danger" data-del>Hapus</button><div class="grow"></div>' : ''}<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan &amp; hitung</button>` });
  const f = $('[data-wff]', m.el);
  m.el.addEventListener('click', e => { const t = e.target; if (t.closest('[data-hadd]')) $('[data-hrows]', f).insertAdjacentHTML('beforeend', hrow({})); if (t.closest('[data-xadd]')) $('[data-xrows]', f).insertAdjacentHTML('beforeend', xrow({})); const dl = t.closest('[data-wfdel]'); if (dl) dl.closest('tr').remove(); });
  const del = $('[data-del]', m.el); if (del) del.onclick = async () => { if (!await confirmDialog('Hapus skenario ini?')) return; try { await commitBatch([{ coll: 'wfPlans', id, delete: true }], 'Hapus skenario'); m.close(); location.hash = '#/workforce-plan'; refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
  $('[data-ok]', m.el).onclick = async () => {
    const out = { ...p, id: id || uid(), name: f.name.value.trim() || 'Skenario', year: Math.round(num(f.year.value)), raisePct: num(f.raisePct.value), raiseMonth: Math.min(12, Math.max(1, Math.round(num(f.raiseMonth.value) || 1))), thrMonth: Math.round(num(f.thrMonth.value)), bonusMonths: num(f.bonusMonths.value), bonusMonth: Math.round(num(f.bonusMonth.value)),
      deptRaise: Object.fromEntries(depts.map(d => [d, f['dr_' + d]?.value ?? '']).filter(([, v]) => v !== '').map(([d, v]) => [d, num(v)])),
      hires: $$('tr[data-h]', f).map(tr => ({ dept: $('[name=hd]', tr).value.trim(), position: $('[name=hp]', tr).value.trim(), count: Math.max(1, Math.round(num($('[name=hn]', tr).value))), base: num($('[name=hb]', tr).value), allowance: num($('[name=ha]', tr).value), month: Math.min(12, Math.max(1, Math.round(num($('[name=hm]', tr).value)))) })).filter(h => h.base > 0),
      exits: $$('tr[data-x]', f).map(tr => ({ employeeId: $('[name=xe]', tr).value, month: Math.min(12, Math.max(1, Math.round(num($('[name=xm]', tr).value)))) })).filter(x => x.employeeId) };
    if (!(out.year > 2000)) return toast('Isi tahun', 'err');
    try { await commitBatch([{ coll: 'wfPlans', data: out }], 'Skenario biaya SDM'); m.close(); location.hash = '#/workforce-plan?id=' + out.id; refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
CLICK_EXT.push(
  ['[data-mine-new]', (x, e, { W }) => W(openMinePeriod)],
  ['[data-rehab-new]', (x, e, { W }) => W(openRehab)],
  ['[data-mine-cfg]', (x, e, { W }) => W(async () => { const c = mineCfg(), v = await promptDialog('Nisbah kupas rata-rata umur tambang (bcm/ton) — kosongkan bila tidak menerapkan kapitalisasi pengupasan:', { title: 'Pengaturan tambang', type: 'number', value: String(c.srPlan || '') }); if (v == null) return;
    const k = await promptDialog('Komoditas: ketik "coal" untuk batubara (tarif berjenjang) atau tarif royalti tetap % untuk mineral lain:', { title: 'Pengaturan tambang', value: c.commodity === 'coal' ? 'coal' : String(c.rate) }); if (k == null) return;
    try { await saveCompany({ ...DB.company, mining: { ...(DB.company.mining || {}), srPlan: num(v), commodity: k.trim() === 'coal' ? 'coal' : 'other', rate: k.trim() === 'coal' ? 0 : num(k) } }); toast('Pengaturan disimpan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-mine-pay]', (x, e, { W }) => W(async () => { const bal = acctBalance(sxA('mine_roy_pay')), code = await promptDialog(`Bayar utang royalti ${money(bal)}. Kode billing SIMPONI / e-PNBP:`, { title: 'Bayar royalti' }); if (code == null) return; const d = todayISO(); if (!await closeGuard([d])) return;
    try { await commitBatch([{ coll: 'journals', data: sxJ(d, `Pembayaran royalti/PNBP — billing ${code}`, [{ acct: sxA('mine_roy_pay'), debit: bal }, { acct: firstBank(), credit: bal }]) }], 'Bayar royalti'); toast('Royalti dibayar'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-rehab-run]', (x, e, { W }) => W(async () => { const up = x.dataset.rehabRun, alloc = numberAllocator(), ops = DB.mineRehabs.flatMap(r => rehabRunOps(r, up, alloc)); if (!ops.length) return; if (!await closeGuard(ops.filter(o => o.coll === 'journals').map(o => o.data.date))) return;
    try { await commitBatch(ops, 'Akresi provisi reklamasi'); toast(`${ops.filter(o => o.coll === 'journals').length} jurnal dibukukan`); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-rehab-spend]', (x, e, { W }) => W(async () => { const r = byId('mineRehabs', x.dataset.rehabSpend), v = await promptDialog(`Realisasi biaya reklamasi (provisi ${money(r.prov)}):`, { title: 'Realisasi reklamasi', type: 'number' }); if (v == null || !(num(v) > 0)) return; const d = todayISO(); if (!await closeGuard([d])) return;
    try { await commitBatch(rehabSpendOps(r, { date: d, amount: num(v), acct: firstBank() }), 'Realisasi reklamasi'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-rehab-re]', (x, e, { W }) => W(async () => { const r = byId('mineRehabs', x.dataset.rehabRe), v = await promptDialog(`Estimasi biaya baru (harga saat ini; sebelumnya ${money(r.estCost)}):`, { title: 'Ukur ulang provisi', type: 'number', value: String(r.estCost) }); if (v == null || !(num(v) > 0)) return;
    const dr = await promptDialog('Tarif diskonto % (kosongkan bila tetap):', { title: 'Ukur ulang provisi', value: String(r.disc) }); if (dr == null) return; const d = todayISO(); if (!await closeGuard([d])) return;
    try { await commitBatch(rehabRemeasureOps(r, { date: d, estCost: num(v), disc: dr }), 'Ukur ulang provisi'); toast('Provisi diukur ulang'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-bpjs-setup]', (x, e, { W }) => W(async () => { try { await commitBatch(indAcctOps('clinic'), 'Akun klaim BPJS'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-bpjs-new]', (x, e, { W }) => W(() => openBpjsClaim(x.dataset.bpjsNew))],
  ['[data-bpjs-ver]', (x, e, { W }) => W(() => openBpjsVerify(x.dataset.bpjsVer))],
  ['[data-bpjs-submit]', (x, e, { W }) => W(async () => { const L = DB.bpjsClaims.filter(c => c.status === 'draft'), d = todayISO(), batch = 'PGJ-' + d.replace(/-/g, '');
    if (!await confirmDialog(`Ajukan ${L.length} klaim (${money(sum(L, c => c.cbgTariff))}) ke BPJS Kesehatan sebagai berkas ${batch}?`)) return;
    try { await commitBatch(L.map(c => ({ coll: 'bpjsClaims', data: { ...c, status: 'submitted', submittedDate: d, batch } })), 'Pengajuan klaim BPJS'); toast('Klaim diajukan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-bpjs-pay]', (x, e, { W }) => W(async () => { const L = DB.bpjsClaims.filter(c => c.status === 'verified'), tot = sum(L, c => invoiceBalance(byId('invoices', c.invoiceId))), v = await promptDialog(`Jumlah diterima dari BPJS (klaim terverifikasi ${money(tot)}):`, { title: 'Pembayaran klaim BPJS', type: 'number', value: String(tot) }); if (v == null || !(num(v) > 0)) return;
    const d = todayISO(); if (!await closeGuard([d])) return; try { await commitBatch(bpjsPayOps(L, { date: d, acct: firstBank(), amount: num(v) }), 'Pembayaran klaim BPJS'); toast('Pembayaran dicatat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-bpjs-csv]', () => { const rows = [['No klaim', 'No SEP', 'No RM', 'Nama pasien', 'Tgl pelayanan', 'Jenis', 'Kode INA-CBG', 'Keparahan', 'Tarif klinik', 'Tarif INA-CBG', 'Disetujui', 'Status', 'Berkas']].concat(DB.bpjsClaims.map(c => { const p = byId('patients', c.patientId) || {}; return [c.number, c.sep, p.mrn || '', p.name || '', c.date, c.kind, c.cbg, c.severity, c.rsTariff, c.cbgTariff, c.approved ?? '', BPJS_ST[c.status][0], c.batch || '']; }));
    download('klaim-bpjs.csv', rows.map(r => r.map(x => /[",;\n]/.test(String(x)) ? `"${String(x).replace(/"/g, '""')}"` : x).join(',')).join('\n'), 'text/csv'); }],
  ['[data-wf-new]', (x, e, { W }) => W(() => openWfPlan(null))],
  ['[data-wf-edit]', (x, e, { W }) => W(() => openWfPlan(x.dataset.wfEdit))],
  ['[data-wf-budget]', (x, e, { W }) => W(async () => { const p = byId('wfPlans', x.dataset.wfBudget), op = wfBudgetOp(p); if (!await confirmDialog(`${p.budgetId ? 'Perbarui' : 'Buat'} anggaran "${op.data.name}" untuk akun gaji dan BPJS perusahaan?`)) return;
    try { await commitBatch([op, { coll: 'wfPlans', data: { ...p, budgetId: op.data.id } }], 'Anggaran biaya SDM'); toast('Anggaran dibuat'); location.hash = '#/budget/' + op.data.id; } catch (err) { toast(errMsg(err), 'err'); } })],
);
