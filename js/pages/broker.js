/* =========================================================
   Batch CX — Pialang asuransi & biro jasa kendaraan
   1. Pialang asuransi: penempatan polis (faktur premi ke tertanggung sebagai utang premi ke penanggung),
      premi diterima di rekening premi terpisah, penyetoran ke penanggung dikurangi komisi + PPN komisi
      (komisi dipindah ke rekening operasional), batas waktu setor & premi terlambat, klaim diajukan → diterima
      dari penanggung di rekening premi → diteruskan ke tertanggung
   2. Biro jasa kendaraan: berkas per kendaraan (perpanjangan STNK, balik nama, mutasi, BPKB) dengan dana titipan
      pajak/PNBP, pembayaran ke Samsat dari titipan, tahapan berkas, penyerahan: faktur jasa, titipan dipotong
      untuk jasa, sisa dikembalikan atau kekurangan ditagih
   ========================================================= */
Object.assign(IND_MODS, {
  ibk: ['Pialang asuransi', 'Penempatan polis, rekening premi terpisah, setor premi dikurangi komisi + PPN, premi terlambat, klaim diteruskan.', '#/insurance-broker'],
  bjk: ['Biro jasa kendaraan', 'Berkas STNK/BBN/mutasi/BPKB dengan dana titipan pajak, pembayaran Samsat, tahapan, penyerahan & selisih titipan.', '#/vehicle-agency'],
});
Object.assign(IND_ACCTS, {
  ibk: [['1-1266', 'Rekening Premi Terpisah (Pialang)', 'bank', 'ibk_trust'], ['2-2189', 'Utang Premi ke Perusahaan Asuransi', 'ocl', 'ibk_prem'], ['2-2191', 'Titipan Klaim untuk Tertanggung', 'ocl', 'ibk_claim'], ['4-4115', 'Pendapatan Komisi Pialang Asuransi', 'income', 'ibk_comm']],
  bjk: [['2-2192', 'Titipan Dana Pajak & PNBP Kendaraan', 'ocl', 'bjk_dep'], ['4-4116', 'Pendapatan Jasa Pengurusan Kendaraan', 'income', 'bjk_rev']],
});
const ibkA = k => sysAcct(k)?.id || '';
const ibkJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });

/* ---------- Pialang asuransi ---------- */
const IBK_LINES = { kendaraan: 'Kendaraan bermotor', properti: 'Harta benda', kesehatan: 'Kesehatan kumpulan', pengangkutan: 'Pengangkutan (marine cargo)', tanggung: 'Tanggung gugat' };
const IBK_DEF = { commPct: 15, dueDays: 30, vat: 11 };
const ibkCfg = () => ({ ...IBK_DEF, ...(DB.company.broker || {}) });
function ibkPolicyOps({ date, customerId, insurerId, line, policyNo, sumInsured, premium, commPct, dueDays }, alloc = numberAllocator(), cfg = ibkCfg()) {
  const P = round2(num(premium)), SI = round2(num(sumInsured)), c = commPct === '' || commPct == null ? num(cfg.commPct) : num(commPct), dd = Math.round(dueDays === '' || dueDays == null ? cfg.dueDays : num(dueDays));
  if (!customerId || !insurerId) throw new Error('Pilih tertanggung dan perusahaan asuransi'); if (!IBK_LINES[line]) throw new Error('Pilih lini asuransi');
  if (!(P > 0) || !(SI > 0)) throw new Error('Isi nilai pertanggungan dan premi'); if (P >= SI) throw new Error('Premi harus lebih kecil dari nilai pertanggungan'); if (c < 0 || c >= 50) throw new Error('Komisi 0–49%');
  const comm = Math.round(P * c / 100), vat = Math.round(comm * num(cfg.vat) / 100);
  const p = { id: uid(), number: `PL-${String(DB.ibkPolicies.length + 1).padStart(4, '0')}`, date, customerId, insurerId, line, policyNo: policyNo || '', sumInsured: SI, premium: P, commPct: c, comm, vat, due: addDays(date, dd), status: 'placed', claimed: 0 };
  const inv = ind3Inv(customerId, date, [{ itemId: '', desc: `Premi ${IBK_LINES[line]}${policyNo ? ` polis ${policyNo}` : ''} — ${partyName('vendors', insurerId)} (pertanggungan ${money(SI)})`, qty: 1, rate: P, taxable: false, incAcct: ibkA('ibk_prem') }], { taxRate: 0, dueDate: addDays(date, Math.max(1, dd - 7)), ibkPolicyId: p.id }, alloc); p.invoiceId = inv.id;
  return [{ coll: 'invoices', data: inv }, { coll: 'ibkPolicies', data: p }];
}
/* Setor ke penanggung: premi neto = premi − komisi − PPN komisi; komisi + PPN dipindah ke rekening operasional */
function ibkRemitOps(p, { date, bank }, alloc = numberAllocator()) {
  if (p.status !== 'placed') throw new Error('Premi sudah disetor'); if (!bank) throw new Error('Pilih rekening operasional');
  if (invoiceBalance(byId('invoices', p.invoiceId)) > 0.004) throw new Error('Premi dari tertanggung belum lunas');
  const net = round2(p.premium - p.comm - p.vat), L = [{ acct: ibkA('ibk_prem'), debit: p.premium }, { acct: ibkA('ibk_trust'), credit: p.premium }, { acct: bank, debit: round2(p.comm + p.vat) }, { acct: ibkA('ibk_comm'), credit: p.comm }];
  if (p.vat) L.push({ acct: sysAcct('tax')?.id, credit: p.vat });
  return [{ coll: 'journals', data: ibkJ(date, `Setor premi ${p.number} ke ${partyName('vendors', p.insurerId)} — neto ${money(net)} (komisi ${money(p.comm)} + PPN ${money(p.vat)})`, L, { ibkPolicyId: p.id }, alloc) }, { coll: 'ibkPolicies', data: { ...p, status: 'remitted', remitted: date, net, late: date > p.due } }];
}
function ibkClaimOps(p, { date, amount, desc }) {
  const a = round2(num(amount)); if (p.status !== 'remitted') throw new Error('Klaim hanya untuk polis yang preminya sudah disetor'); if (!(a > 0) || !desc) throw new Error('Isi uraian dan nilai klaim');
  if (a + p.claimed > p.sumInsured) throw new Error(`Klaim melebihi sisa pertanggungan ${money(p.sumInsured - p.claimed)}`);
  return [{ coll: 'ibkClaims', data: { id: uid(), number: `KLM-${String(DB.ibkClaims.length + 1).padStart(4, '0')}`, policyId: p.id, date, desc, amount: a, status: 'filed' } }, { coll: 'ibkPolicies', data: { ...p, claimed: round2(p.claimed + a) } }];
}
function ibkClaimRecvOps(c, { date, amount }, alloc = numberAllocator()) {
  if (c.status !== 'filed') throw new Error('Klaim sudah diproses'); const a = round2(amount === '' || amount == null ? c.amount : num(amount)); if (!(a > 0) || a > c.amount) throw new Error(`Nilai disetujui 1–${money(c.amount)}`);
  const ops = [{ coll: 'journals', data: ibkJ(date, `Penerimaan klaim ${c.number} dari penanggung`, [{ acct: ibkA('ibk_trust'), debit: a }, { acct: ibkA('ibk_claim'), credit: a }], { ibkClaimId: c.id }, alloc) }, { coll: 'ibkClaims', data: { ...c, status: 'received', approved: a, received: date } }];
  if (a < c.amount) { const p = byId('ibkPolicies', c.policyId); ops.push({ coll: 'ibkPolicies', data: { ...p, claimed: round2(p.claimed - (c.amount - a)) } }); }
  return ops;
}
function ibkClaimPayOps(c, { date }, alloc = numberAllocator()) {
  if (c.status !== 'received') throw new Error('Klaim belum diterima dari penanggung');
  return [{ coll: 'journals', data: ibkJ(date, `Penerusan klaim ${c.number} ke tertanggung`, [{ acct: ibkA('ibk_claim'), debit: c.approved }, { acct: ibkA('ibk_trust'), credit: c.approved }], { ibkClaimId: c.id }, alloc) }, { coll: 'ibkClaims', data: { ...c, status: 'paid', paid: date } }];
}
function ibkStats(month = todayISO().slice(0, 7), asOf = todayISO()) {
  const P = DB.ibkPolicies, R = P.filter(p => p.remitted && p.remitted.slice(0, 7) === month);
  return { placed: P.filter(p => p.status === 'placed').length, overdue: P.filter(p => p.status === 'placed' && p.due < asOf).length, trust: acctBalance(ibkA('ibk_trust')), prem: acctBalance(ibkA('ibk_prem')), comm: round2(sum(R, p => p.comm)), late: P.filter(p => p.late).length, claimsOpen: DB.ibkClaims.filter(c => c.status !== 'paid').length, claimHeld: acctBalance(ibkA('ibk_claim')) };
}

/* ---------- Biro jasa kendaraan ---------- */
const BJK_KIND = { stnk: 'Perpanjangan STNK tahunan', stnk5: 'Ganti plat / STNK 5 tahunan', bbn: 'Balik nama (BBN-KB)', mutasi: 'Mutasi keluar/masuk daerah', bpkb: 'Pengurusan BPKB' };
const BJK_STAGE = ['berkas', 'samsat', 'selesai', 'diserahkan'], BJK_STAGE_L = { berkas: 'Berkas diterima', samsat: 'Proses Samsat', selesai: 'Selesai, siap diserahkan', diserahkan: 'Diserahkan' };
const BJK_DEF = { fees: { stnk: 150000, stnk5: 350000, bbn: 750000, mutasi: 1000000, bpkb: 500000 } };
const bjkCfg = () => { const c = DB.company.vagency || {}; return { fees: { ...BJK_DEF.fees, ...(c.fees || {}) } }; };
function bjkFileOps({ date, customerId, plate, kind, estimate, bank }, alloc = numberAllocator(), cfg = bjkCfg()) {
  const pl = String(plate || '').trim().toUpperCase(), e = round2(num(estimate)); if (!customerId || !pl) throw new Error('Isi pelanggan dan nomor polisi'); if (!BJK_KIND[kind]) throw new Error('Pilih jenis pengurusan');
  if (e < 0) throw new Error('Titipan tidak valid'); if (e > 0 && !bank) throw new Error('Pilih akun kas');
  if (DB.bjkFiles.some(f => f.plate === pl && f.kind === kind && f.stage !== 'diserahkan')) throw new Error(`Berkas ${BJK_KIND[kind].toLowerCase()} ${pl} masih berjalan`);
  const f = { id: uid(), number: `BJ-${String(DB.bjkFiles.length + 1).padStart(4, '0')}`, date, customerId, plate: pl, kind, fee: num(cfg.fees[kind]), deposit: e, paid: 0, pays: [], stage: 'berkas' };
  return [...(e > 0 ? [{ coll: 'journals', data: ibkJ(date, `Titipan pajak & PNBP ${pl} (${f.number})`, [{ acct: bank, debit: e }, { acct: ibkA('bjk_dep'), credit: e }], { bjkFileId: f.id }, alloc) }] : []), { coll: 'bjkFiles', data: f }];
}
function bjkPayOps(f, { date, desc, amount, bank }, alloc = numberAllocator()) {
  if (f.stage === 'diserahkan') throw new Error('Berkas sudah diserahkan'); const a = round2(num(amount)); if (!desc || !(a > 0)) throw new Error('Isi uraian dan nilai pembayaran'); if (!bank) throw new Error('Pilih akun kas');
  return [{ coll: 'journals', data: ibkJ(date, `${desc} — ${f.plate} (${f.number})`, [{ acct: ibkA('bjk_dep'), debit: a }, { acct: bank, credit: a }], { bjkFileId: f.id }, alloc) }, { coll: 'bjkFiles', data: { ...f, paid: round2(f.paid + a), pays: [...f.pays, { date, desc, amount: a }], stage: f.stage === 'berkas' ? 'samsat' : f.stage } }];
}
function bjkStageOps(f) { if (f.stage !== 'samsat') throw new Error(f.stage === 'berkas' ? 'Catat pembayaran Samsat terlebih dahulu' : 'Berkas sudah selesai'); return [{ coll: 'bjkFiles', data: { ...f, stage: 'selesai' } }]; }
/* Penyerahan: faktur jasa (+ kekurangan titipan), titipan dipakai untuk jasa, sisa dikembalikan */
function bjkHandOps(f, { date, bank }, alloc = numberAllocator()) {
  if (f.stage !== 'selesai') throw new Error('Berkas belum selesai'); const left = round2(f.deposit - f.paid), short = left < 0 ? -left : 0, use = Math.max(0, Math.min(left, f.fee)), back = round2(Math.max(0, left - f.fee));
  if (back > 0 && !bank) throw new Error('Pilih akun kas untuk pengembalian');
  const L = [{ itemId: '', desc: `Jasa ${BJK_KIND[f.kind].toLowerCase()} ${f.plate}`, qty: 1, rate: f.fee, taxable: false, incAcct: ibkA('bjk_rev') }];
  if (short > 0) L.push({ itemId: '', desc: `Kekurangan titipan pajak/PNBP ${f.plate}`, qty: 1, rate: short, taxable: false, incAcct: ibkA('bjk_dep') });
  const inv = ind3Inv(f.customerId, date, L, { taxRate: 0, bjkFileId: f.id }, alloc), ops = [{ coll: 'invoices', data: inv }];
  if (use > 0) ops.push({ coll: 'payments', data: { id: uid(), number: alloc('payment'), date, customerId: f.customerId, amount: use, method: 'Potong titipan', currency: HOME_CUR, fxRate: 1, depositAcct: ibkA('bjk_dep'), applied: [{ docId: inv.id, amount: use }] } });
  if (back > 0) ops.push({ coll: 'journals', data: ibkJ(date, `Pengembalian sisa titipan ${f.plate} (${f.number})`, [{ acct: ibkA('bjk_dep'), debit: back }, { acct: bank, credit: back }], { bjkFileId: f.id }, alloc) });
  return [...ops, { coll: 'bjkFiles', data: { ...f, stage: 'diserahkan', handed: date, invoiceId: inv.id, used: use, refunded: back, short } }];
}
function bjkStats(month = todayISO().slice(0, 7)) {
  const F = DB.bjkFiles, H = F.filter(f => f.handed && f.handed.slice(0, 7) === month);
  return { open: F.filter(f => f.stage !== 'diserahkan').length, byStage: Object.fromEntries(BJK_STAGE.slice(0, 3).map(s => [s, F.filter(f => f.stage === s).length])), dep: acctBalance(ibkA('bjk_dep')), handed: H.length, fees: round2(sum(H, f => f.fee)) };
}

/* ---------- Halaman ---------- */
function pageInsuranceBroker() {
  const head = pageHead('Pialang Asuransi', '', 'Penempatan polis, premi diterima di rekening premi terpisah, penyetoran ke penanggung dikurangi komisi dan PPN komisi, pemantauan premi terlambat, serta klaim yang diteruskan ke tertanggung.') + indTabs('#/insurance-broker');
  if (!indOn('ibk')) return head + indGate('ibk');
  const w = can('write'), c = ibkCfg(), mo = todayISO().slice(0, 7), t = todayISO(), K = ibkStats(mo), P = DB.ibkPolicies.slice().sort((a, b) => b.number.localeCompare(a.number)), C = DB.ibkClaims.slice().sort((a, b) => b.number.localeCompare(a.number));
  const CS = { filed: ['Diajukan', 'st-draft'], received: ['Diterima dari penanggung', 'st-sent'], paid: ['Diteruskan', 'st-paid'] };
  return head + `<div class="filters">${w ? `<button class="btn primary" data-ibk-pol>${icon('plus', 16)} Penempatan polis</button>` : ''}${can('admin') ? `<button class="btn" data-ibk-cfg>${icon('gear', 16)} Komisi & batas setor</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Rekening premi</span><b>${money(K.trust)}</b><small>utang premi ${money(K.prem)}</small></div><div class="kpi"><span>Belum disetor</span><b>${K.placed}</b><small>${K.overdue ? `<span class="neg">${K.overdue} lewat batas</span>` : 'tidak ada yang terlambat'} · disetor terlambat ${K.late}</small></div><div class="kpi"><span>Komisi ${periodName(mo)}</span><b>${money(K.comm)}</b></div><div class="kpi"><span>Klaim berjalan</span><b>${K.claimsOpen}</b><small>titipan klaim ${money(K.claimHeld)}</small></div></div>` +
    dataTable([{ h: 'Polis', f: p => `<b>${esc(p.number)}</b> ${esc(IBK_LINES[p.line])}<div class="muted small">${esc(partyName('customers', p.customerId))} · ${esc(partyName('vendors', p.insurerId))}${p.policyNo ? ' · ' + esc(p.policyNo) : ''}</div>` }, { h: 'Premi', cls: 'num', f: p => `${money(p.premium)}<div class="muted small">komisi ${_nf.format(p.commPct)}% ${money(p.comm)}</div>` },
      { h: 'Batas setor', f: p => p.status === 'placed' ? `<span class="pill ${p.due < t ? 'st-overdue' : 'st-draft'}">${fmtDate(p.due)}</span><div class="muted small">${invoiceBalance(byId('invoices', p.invoiceId)) > 0.004 ? 'premi belum lunas' : 'premi lunas'}</div>` : `<span class="pill ${p.late ? 'st-overdue' : 'st-paid'}">Disetor ${fmtDate(p.remitted)}</span><div class="muted small">neto ${money(p.net)}</div>` },
      { h: '', cls: 'right', f: p => !w ? '' : p.status === 'placed' ? `<button class="btn sm" data-ibk-remit="${p.id}">Setor</button>` : `<button class="btn sm" data-ibk-claim="${p.id}">Klaim</button>` }], P, { empty: 'Belum ada polis.' }) +
    (C.length ? '<h3>Klaim</h3>' + dataTable([{ h: 'Klaim', f: x => `<b>${esc(x.number)}</b> ${esc(x.desc)}<div class="muted small">${esc(byId('ibkPolicies', x.policyId)?.number || '')} · ${fmtDate(x.date)}</div>` }, { h: 'Nilai', cls: 'num', f: x => `${money(x.amount)}${x.approved != null && x.approved !== x.amount ? `<div class="muted small">disetujui ${money(x.approved)}</div>` : ''}` }, { h: 'Status', f: x => `<span class="pill ${CS[x.status][1]}">${CS[x.status][0]}</span>` },
      { h: '', cls: 'right', f: x => !w ? '' : x.status === 'filed' ? `<button class="btn sm" data-ibk-crecv="${x.id}">Terima</button>` : x.status === 'received' ? `<button class="btn sm" data-ibk-cpay="${x.id}">Teruskan</button>` : '' }], C) : '') +
    `<p class="muted small">Premi ditagih ke tertanggung dan dicatat sebagai utang ke perusahaan asuransi; terima pembayarannya ke akun "Rekening Premi Terpisah". Penyetoran ke penanggung maksimal ${c.dueDays} hari setelah penempatan, dikurangi komisi (bawaan ${_nf.format(c.commPct)}%) dan PPN ${_nf.format(c.vat)}% atas komisi yang dipindah ke rekening operasional. Klaim diterima di rekening premi dan diteruskan ke tertanggung.</p>`;
}
function pageVehicleAgency() {
  const head = pageHead('Biro Jasa Kendaraan', '', 'Berkas perpanjangan STNK, balik nama, mutasi, dan BPKB dengan dana titipan pajak, pembayaran ke Samsat, tahapan berkas, serta penyerahan dengan selisih titipan.') + indTabs('#/vehicle-agency');
  if (!indOn('bjk')) return head + indGate('bjk');
  const w = can('write'), c = bjkCfg(), mo = todayISO().slice(0, 7), K = bjkStats(mo), F = DB.bjkFiles.slice().sort((a, b) => b.number.localeCompare(a.number));
  return head + `<div class="filters">${w ? `<button class="btn primary" data-bjk-file>${icon('plus', 16)} Berkas baru</button>` : ''}${can('admin') ? `<button class="btn" data-bjk-cfg>${icon('gear', 16)} Tarif jasa</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Berkas berjalan</span><b>${K.open}</b><small>${BJK_STAGE.slice(0, 3).map(s => `${BJK_STAGE_L[s]} ${K.byStage[s]}`).join(' · ')}</small></div><div class="kpi"><span>Dana titipan</span><b>${money(K.dep)}</b></div><div class="kpi"><span>Diserahkan ${periodName(mo)}</span><b>${K.handed}</b><small>jasa ${money(K.fees)}</small></div></div>` +
    dataTable([{ h: 'Berkas', f: f => `<b>${esc(f.number)}</b> ${esc(f.plate)}<div class="muted small">${esc(BJK_KIND[f.kind])} · ${esc(partyName('customers', f.customerId))}</div>` }, { h: 'Titipan', cls: 'num', f: f => `${money(f.deposit)}<div class="muted small">dibayar ${money(f.paid)}</div>` }, { h: 'Sisa', cls: 'num', f: f => { const l = round2(f.deposit - f.paid); return `<span class="${l < 0 ? 'neg' : ''}">${money(l)}</span><div class="muted small">jasa ${money(f.fee)}</div>`; } },
      { h: 'Tahap', f: f => `<span class="pill ${f.stage === 'diserahkan' ? 'st-paid' : f.stage === 'selesai' ? 'st-sent' : 'st-draft'}">${BJK_STAGE_L[f.stage]}</span>${f.stage === 'diserahkan' ? `<div class="muted small">${f.refunded ? `kembali ${money(f.refunded)}` : f.short ? `kurang ${money(f.short)} ditagih` : ''}</div>` : ''}` },
      { h: '', cls: 'right', f: f => !w || f.stage === 'diserahkan' ? '' : `<button class="btn sm" data-bjk-pay="${f.id}">Bayar Samsat</button>${f.stage === 'samsat' ? `<button class="btn sm" data-bjk-done="${f.id}">Selesai</button>` : ''}${f.stage === 'selesai' ? `<button class="btn sm primary" data-bjk-hand="${f.id}">Serahkan</button>` : ''}` }], F, { empty: 'Belum ada berkas.' }) +
    `<p class="muted small">Tarif jasa: ${Object.entries(c.fees).map(([k, v]) => `${BJK_KIND[k]} ${money(v)}`).join(' · ')}. Dana titipan pajak dan PNBP dicatat sebagai kewajiban ke pelanggan dan dipakai untuk pembayaran ke Samsat. Saat diserahkan, jasa ditagih dan dipotong dari sisa titipan; kelebihan dikembalikan, kekurangan ditambahkan ke faktur.</p>`;
}

const ibkModal = (title, body, run) => { const m = openModal({ title, body: `<form data-ibkf class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-ibkf]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const ibkDate = () => field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`);
const ibkNum = (label, name, val = '') => field(label, `<input class="input num" type="number" step="any" name="${name}" value="${val}">`);
const ibkOpBanks = () => DB.accounts.filter(a => a.type === 'bank' && a.active !== false && a.id !== ibkA('ibk_trust'));
const ibkBank = (label = 'Akun kas / bank') => field(label, `<select class="input" name="bank">${options(ibkOpBanks(), ibkOpBanks()[0]?.id, { label: acctLabel })}</select>`);
const ibkCust = label => field(label, `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih' })}</select>`);
CLICK_EXT.push(
  ['[data-ibk-pol]', (x, e, { W }) => W(() => { const c = ibkCfg(); ibkModal('Penempatan polis', `${ibkDate()}${ibkCust('Tertanggung *')}${field('Perusahaan asuransi *', `<select class="input" name="insurerId">${options(DB.vendors.filter(v => v.active !== false), '', { blank: 'Pilih' })}</select>`)}${field('Lini *', `<select class="input" name="line">${Object.entries(IBK_LINES).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${field('No. polis', '<input class="input" name="policyNo">')}${ibkNum('Nilai pertanggungan *', 'si')}${ibkNum('Premi *', 'premium')}${ibkNum('Komisi (%)', 'comm', c.commPct)}${ibkNum('Batas setor (hari)', 'due', c.dueDays)}`,
    f => [ibkPolicyOps({ date: f.date.value, customerId: f.customerId.value, insurerId: f.insurerId.value, line: f.line.value, policyNo: f.policyNo.value.trim(), sumInsured: f.si.value, premium: f.premium.value, commPct: f.comm.value, dueDays: f.due.value }), 'Pialang asuransi', 'Faktur premi dibuat', f.date.value]); })],
  ['[data-ibk-remit]', (x, e, { W }) => W(() => { const p = byId('ibkPolicies', x.dataset.ibkRemit); ibkModal(`Setor premi ${p.number}`, `${ibkDate()}${ibkBank('Rekening operasional (komisi) *')}<p class="small span3">Premi ${money(p.premium)} − komisi ${money(p.comm)} − PPN ${money(p.vat)} = ${money(p.premium - p.comm - p.vat)} ke ${esc(partyName('vendors', p.insurerId))}. Batas setor ${fmtDate(p.due)}.</p>`,
    f => [ibkRemitOps(p, { date: f.date.value, bank: f.bank.value }), 'Pialang asuransi', 'Setoran premi dicatat', f.date.value]); })],
  ['[data-ibk-claim]', (x, e, { W }) => W(() => { const p = byId('ibkPolicies', x.dataset.ibkClaim); ibkModal(`Klaim ${p.number}`, `${ibkDate()}${field('Uraian *', '<input class="input" name="desc">', 'span2')}${ibkNum(`Nilai klaim (sisa ${money(p.sumInsured - p.claimed)}) *`, 'amount')}`, f => [ibkClaimOps(p, { date: f.date.value, desc: f.desc.value.trim(), amount: f.amount.value }), 'Klaim', 'Klaim diajukan']); })],
  ['[data-ibk-crecv]', (x, e, { W }) => W(() => { const c = byId('ibkClaims', x.dataset.ibkCrecv); ibkModal(`Terima klaim ${c.number}`, `${ibkDate()}${ibkNum('Nilai disetujui', 'amount', c.amount)}`, f => [ibkClaimRecvOps(c, { date: f.date.value, amount: f.amount.value }), 'Klaim', 'Klaim diterima', f.date.value]); })],
  ['[data-ibk-cpay]', (x, e, { W }) => W(() => { const c = byId('ibkClaims', x.dataset.ibkCpay); ibkModal(`Teruskan klaim ${c.number}`, `${ibkDate()}<p class="small span3">${money(c.approved)} dari rekening premi ke tertanggung.</p>`, f => [ibkClaimPayOps(c, { date: f.date.value }), 'Klaim', 'Klaim diteruskan', f.date.value]); })],
  ['[data-ibk-cfg]', (x, e, { A }) => A(() => { const c = ibkCfg(); ibkModal('Komisi & batas setor', `${ibkNum('Komisi bawaan (%)', 'comm', c.commPct)}${ibkNum('Batas setor (hari)', 'due', c.dueDays)}${ibkNum('PPN atas komisi (%)', 'vat', c.vat)}`, f => { saveCompany({ ...DB.company, broker: { commPct: num(f.comm.value), dueDays: Math.round(num(f.due.value)), vat: num(f.vat.value) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
  ['[data-bjk-file]', (x, e, { W }) => W(() => ibkModal('Berkas baru', `${ibkDate()}${ibkCust('Pelanggan *')}${field('Nomor polisi *', '<input class="input" name="plate">')}${field('Jenis *', `<select class="input" name="kind">${Object.entries(BJK_KIND).map(([k, l]) => `<option value="${k}">${l} — jasa ${money(bjkCfg().fees[k])}</option>`).join('')}</select>`, 'span2')}${ibkNum('Titipan pajak & PNBP', 'estimate')}${ibkBank()}`,
    f => [bjkFileOps({ date: f.date.value, customerId: f.customerId.value, plate: f.plate.value, kind: f.kind.value, estimate: f.estimate.value, bank: f.bank.value }), 'Biro jasa', 'Berkas dicatat', f.date.value]))],
  ['[data-bjk-pay]', (x, e, { W }) => W(() => { const fl = byId('bjkFiles', x.dataset.bjkPay); ibkModal(`Bayar Samsat — ${fl.plate}`, `${ibkDate()}${field('Uraian *', '<input class="input" name="desc" value="PKB & SWDKLLJ">')}${ibkNum(`Nilai (sisa titipan ${money(fl.deposit - fl.paid)}) *`, 'amount')}${ibkBank()}`,
    f => [bjkPayOps(fl, { date: f.date.value, desc: f.desc.value.trim(), amount: f.amount.value, bank: f.bank.value }), 'Biro jasa', 'Pembayaran dicatat', f.date.value]); })],
  ['[data-bjk-done]', (x, e, { W }) => W(async () => { try { await commitBatch(bjkStageOps(byId('bjkFiles', x.dataset.bjkDone)), 'Biro jasa'); toast('Berkas selesai'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-bjk-hand]', (x, e, { W }) => W(() => { const fl = byId('bjkFiles', x.dataset.bjkHand), l = round2(fl.deposit - fl.paid); ibkModal(`Serahkan ${fl.plate}`, `${ibkDate()}${ibkBank()}<p class="small span3">Jasa ${money(fl.fee)}; sisa titipan ${money(l)} → ${l >= fl.fee ? `dikembalikan ${money(l - fl.fee)}` : l >= 0 ? `jasa kurang ${money(fl.fee - l)} ditagih` : `kekurangan titipan ${money(-l)} + jasa ditagih`}.</p>`,
    f => [bjkHandOps(fl, { date: f.date.value, bank: f.bank.value }), 'Biro jasa', 'Berkas diserahkan', f.date.value]); })],
  ['[data-bjk-cfg]', (x, e, { A }) => A(() => { const c = bjkCfg(); ibkModal('Tarif jasa', Object.entries(c.fees).map(([k, v]) => ibkNum(BJK_KIND[k], 'f_' + k, v)).join(''), f => { saveCompany({ ...DB.company, vagency: { fees: Object.fromEntries(Object.keys(c.fees).map(k => [k, num(f['f_' + k].value)])) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
);
