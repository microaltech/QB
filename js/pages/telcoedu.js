/* =========================================================
   Batch CD — Penyelenggara internet (ISP) & perguruan tinggi
   1. ISP: pelanggan langganan per paket (kecepatan, area/POP), biaya instalasi, tagihan bulanan massal dengan prorata
      bulan pertama, isolir pelanggan menunggak dan aktifkan kembali, berhenti berlangganan (churn), MRR & ARPU,
      BHP telekomunikasi 0,5% + kontribusi USO 1,25% dari pendapatan kotor dikurangi biaya interkoneksi, setoran BHP/USO
   2. Perguruan tinggi: mahasiswa per prodi & angkatan dengan kelompok UKT, beasiswa internal (potongan) atau dari
      sponsor (ditagihkan ke sponsor), tagihan UKT per semester (sekaligus atau cicilan) sebagai pendapatan diterima di
      muka yang diakui merata selama bulan semester, biaya cuti akademik, hibah penelitian sebagai dana terikat yang
      diakui sebagai pendapatan saat dibelanjakan, dengan overhead institusi
   ========================================================= */
Object.assign(IND_MODS, {
  isp: ['Penyelenggara internet (ISP)', 'Langganan per paket, instalasi, tagihan bulanan massal dengan prorata, isolir & churn, MRR/ARPU, BHP telekomunikasi & kontribusi USO.', '#/isp'],
  kampus: ['Perguruan tinggi', 'UKT per semester sebagai pendapatan diterima di muka, beasiswa & sponsor, cicilan, cuti akademik, hibah penelitian terikat dengan overhead.', '#/campus'],
});
Object.assign(IND_ACCTS, {
  isp: [['2-2140', 'Utang BHP Telekomunikasi & Kontribusi USO', 'ocl', 'isp_bhp_pay'], ['4-4040', 'Pendapatan Langganan Internet', 'income', 'isp_rev'], ['4-4041', 'Pendapatan Instalasi', 'income', 'isp_install'], ['5-5040', 'Biaya Interkoneksi & Bandwidth Upstream', 'cogs', 'isp_ic'], ['6-6040', 'Beban BHP Telekomunikasi & USO', 'expense', 'isp_bhp']],
  kampus: [['2-2141', 'Pendapatan UKT Diterima di Muka', 'ocl', 'uk_unearned'], ['2-2142', 'Dana Hibah Penelitian (Terikat)', 'ocl', 'uk_grant'], ['4-4042', 'Pendapatan UKT / SPP Mahasiswa', 'income', 'uk_rev'], ['4-4043', 'Pendapatan Hibah Penelitian', 'income', 'uk_grant_inc'], ['4-4044', 'Pendapatan Overhead Hibah', 'income', 'uk_overhead'], ['6-6041', 'Beban Penelitian (Dana Hibah)', 'expense', 'uk_research']],
});
const cdA = k => sysAcct(k)?.id || '';
const cdJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });
const cdDays = month => +monthEnd(month + '-01').slice(8, 10);

/* ---------- ISP ---------- */
const ISP_DEF = { bhpPct: 0.5, usoPct: 1.25, isolateDays: 20 };
const ispCfg = () => ({ ...ISP_DEF, ...(DB.company.isp || {}) });
const ISP_ST = { active: ['Aktif', 'paid'], isolated: ['Diisolir', 'overdue'], ended: ['Berhenti', 'draft'] };
function ispSubOps(d, { date, taxRate = num(DB.company.taxRate) }, alloc = numberAllocator()) {
  if (!d.customerId || !d.plan || !(num(d.fee) > 0)) throw new Error('Isi pelanggan, paket, dan biaya bulanan');
  if (DB.ispSubs.some(s => s.customerId === d.customerId && s.status !== 'ended' && s.address === d.address)) throw new Error('Pelanggan sudah berlangganan di alamat ini');
  const s = { id: uid(), number: `ISP-${String(DB.ispSubs.length + 1).padStart(5, '0')}`, status: 'active', start: date, ...d, fee: num(d.fee), install: num(d.install), billed: [] }, ops = [{ coll: 'ispSubs', data: s }];
  if (s.install > 0) { const inv = ind3Inv(s.customerId, date, [{ itemId: '', desc: `Instalasi ${s.plan} — ${s.number}${s.address ? ' · ' + s.address : ''}`, qty: 1, rate: s.install, taxable: taxRate > 0, incAcct: cdA('isp_install') }], { taxRate, ispSubId: s.id }, alloc); ops.unshift({ coll: 'invoices', data: inv }); }
  return ops;
}
/* Tagihan bulanan: semua pelanggan aktif yang belum ditagih bulan itu; bulan pertama prorata hari aktif */
function ispBillOps(month, { date, taxRate = num(DB.company.taxRate) }, alloc = numberAllocator()) {
  const ops = [], end = monthEnd(month + '-01'), n = cdDays(month);
  for (const s of DB.ispSubs.filter(s => s.status === 'active' && s.start <= end && !(s.billed || []).includes(month))) {
    const days = s.start.slice(0, 7) === month ? n - +s.start.slice(8, 10) + 1 : n, amt = Math.round(num(s.fee) * days / n);
    const inv = { ...ind3Inv(s.customerId, date, [{ itemId: '', desc: `Langganan ${s.plan} ${periodName(month)}${days < n ? ` (prorata ${days}/${n} hari)` : ''} — ${s.number}`, qty: 1, rate: amt, taxable: taxRate > 0, incAcct: cdA('isp_rev') }], { taxRate, ispSubId: s.id, ispMonth: month }, alloc), dueDate: addDays(date, 10) };
    ops.push({ coll: 'invoices', data: inv }, { coll: 'ispSubs', data: { ...s, billed: [...(s.billed || []), month] } });
  }
  if (!ops.length) throw new Error(`Semua pelanggan aktif sudah ditagih untuk ${periodName(month)}`);
  return ops;
}
const ispArrears = (s, asOf = todayISO()) => DB.invoices.filter(i => i.ispSubId === s.id && invoiceBalance(i) > 0.5 && i.dueDate < asOf);
const ispToIsolate = (asOf = todayISO(), cfg = ispCfg()) => DB.ispSubs.filter(s => s.status === 'active' && ispArrears(s, asOf).some(i => daysBetween(i.dueDate, asOf) >= num(cfg.isolateDays)));
function ispStatusOps(s, status, { date }) {
  if (s.status === 'ended') throw new Error('Langganan sudah berhenti');
  if (status === 'active' && s.status === 'isolated' && ispArrears(s, date).length) throw new Error('Masih ada tunggakan — lunasi dulu sebelum diaktifkan kembali');
  return [{ coll: 'ispSubs', data: { ...s, status, ...(status === 'ended' ? { ended: date } : status === 'isolated' ? { isolatedOn: date } : { reactivated: date }) } }];
}
function ispKpi(month = todayISO().slice(0, 7)) {
  const act = DB.ispSubs.filter(s => s.status === 'active'), mrr = round2(sum(act, s => s.fee)), endedM = DB.ispSubs.filter(s => s.ended?.slice(0, 7) === month).length, startN = DB.ispSubs.filter(s => s.start < month + '-01' && (!s.ended || s.ended >= month + '-01')).length;
  return { active: act.length, isolated: DB.ispSubs.filter(s => s.status === 'isolated').length, mrr, arpu: act.length ? Math.round(mrr / act.length) : 0, churn: startN ? round2(endedM / startN * 100) : 0, ended: endedM, arrears: round2(sum(DB.ispSubs, s => sum(ispArrears(s), invoiceBalance))) };
}
/* BHP Tel 0,5% & USO 1,25% × (pendapatan kotor jasa telekomunikasi − biaya interkoneksi) per bulan */
function ispBhpCalc(month, cfg = ispCfg()) {
  const from = month + '-01', to = monthEnd(from), mv = k => { const id = cdA(k); return round2(sum(ledger().filter(r => r.acct === id && r.date >= from && r.date <= to), r => num(r.cr) - num(r.dr))); };
  const gross = round2(mv('isp_rev') + mv('isp_install')), ic = -mv('isp_ic'), base = round2(Math.max(0, gross - ic));
  return { gross, ic, base, bhp: Math.round(base * num(cfg.bhpPct) / 100), uso: Math.round(base * num(cfg.usoPct) / 100) };
}
function ispBhpOps(month, { date }, alloc = numberAllocator()) {
  if (DB.journals.some(j => j.ispBhpMonth === month)) throw new Error(`BHP/USO ${periodName(month)} sudah dicatat`);
  const c = ispBhpCalc(month); if (!(c.bhp + c.uso > 0)) throw new Error('Tidak ada pendapatan telekomunikasi bulan ini');
  return [{ coll: 'journals', data: cdJ(date, `BHP telekomunikasi ${ispCfg().bhpPct}% & USO ${ispCfg().usoPct}% ${periodName(month)} × ${money(c.base)}`, [{ acct: cdA('isp_bhp'), debit: c.bhp + c.uso }, { acct: cdA('isp_bhp_pay'), credit: c.bhp + c.uso }], { ispBhpMonth: month }, alloc) }];
}
function ispBhpPayOps({ date, amount, bank, ref = '' }, alloc = numberAllocator()) {
  const a = round2(num(amount)), owed = acctBalance(cdA('isp_bhp_pay')); if (!(a > 0)) throw new Error('Isi jumlah'); if (a > owed + 0.004) throw new Error(`Utang BHP/USO hanya ${money(owed)}`);
  return [{ coll: 'journals', data: cdJ(date, `Setor BHP telekomunikasi & USO${ref ? ' · ' + ref : ''}`, [{ acct: cdA('isp_bhp_pay'), debit: a }, { acct: bank, credit: a }], {}, alloc) }];
}

/* ---------- Perguruan tinggi ---------- */
const UK_DEF = { leaveFee: 500000 };
const ukCfg = () => ({ ...UK_DEF, ...(DB.company.campus || {}) });
const UK_ST = { active: ['Aktif', 'paid'], leave: ['Cuti', 'partial'], grad: ['Lulus', 'draft'], out: ['Keluar', 'overdue'] };
function ukStudentOps(d) {
  if (!d.nim || !d.name || !d.prodi) throw new Error('Isi NIM, nama, dan prodi');
  if (DB.ukStudents.some(s => s.nim === d.nim)) throw new Error(`NIM ${d.nim} sudah terdaftar`);
  if (!(num(d.ukt) > 0)) throw new Error('Isi nominal UKT per semester');
  const sch = num(d.schPct); if (sch < 0 || sch > 100) throw new Error('Beasiswa 0–100%');
  const ops = []; let customerId = d.customerId;
  if (!customerId) { const c = { id: uid(), name: `${d.name} (${d.nim})`, company: '', email: d.email || '', phone: d.phone || '', address: '', terms: 0, npwp: '', notes: `Mahasiswa ${d.prodi} angkatan ${d.year || ''}`.trim(), active: true }; ops.push({ coll: 'customers', data: c }); customerId = c.id; }
  ops.push({ coll: 'ukStudents', data: { id: uid(), status: 'active', ...d, customerId, ukt: num(d.ukt), schPct: sch } });
  return ops;
}
/* Tagihan semester: UKT − beasiswa (sponsor ditagih terpisah), cicilan N kali, cuti → biaya cuti; semua ke pendapatan diterima di muka */
function ukSemesterOps(sem, { date, installments = 1 }, alloc = numberAllocator(), cfg = ukCfg()) {
  if (!sem.code || !sem.start || !sem.end || sem.end <= sem.start) throw new Error('Isi kode dan periode semester');
  if (DB.ukSemesters.some(s => s.code === sem.code)) throw new Error(`Semester ${sem.code} sudah ditagih`);
  const n = Math.max(1, Math.min(6, Math.round(num(installments)))), ops = [], S = { id: uid(), ...sem, billed: 0, recog: [] };
  const inv = (cu, desc, amt, due, extra = {}) => { const d = { ...ind3Inv(cu, date, [{ itemId: '', desc, qty: 1, rate: amt, taxable: false, incAcct: cdA('uk_unearned') }], { taxRate: 0, ukSemId: S.id, ...extra }, alloc), dueDate: due }; ops.push({ coll: 'invoices', data: d }); S.billed = round2(S.billed + amt); };
  for (const st of DB.ukStudents.filter(s => ['active', 'leave'].includes(s.status))) {
    if (st.status === 'leave') { if (num(cfg.leaveFee) > 0) inv(st.customerId, `Biaya cuti akademik ${sem.code} — ${st.nim} ${st.name}`, num(cfg.leaveFee), sem.start, { ukStudentId: st.id }); continue; }
    const sch = Math.round(num(st.ukt) * num(st.schPct) / 100), own = round2(num(st.ukt) - sch);
    if (own > 0) { const k = st.installments ? Math.max(1, Math.round(num(st.installments))) : n, part = Math.floor(own / k);
      for (let i = 0; i < k; i++) inv(st.customerId, `UKT ${sem.code} — ${st.nim} ${st.name} ${st.prodi}${k > 1 ? ` (cicilan ${i + 1}/${k})` : ''}${sch ? ` · beasiswa ${st.schPct}%` : ''}`, i === k - 1 ? round2(own - part * (k - 1)) : part, addMonths(sem.start, i).slice(0, 8) + sem.start.slice(8), { ukStudentId: st.id }); }
    if (sch > 0 && st.sponsorId) inv(st.sponsorId, `Beasiswa ${st.schPct}% UKT ${sem.code} — ${st.nim} ${st.name}`, sch, sem.start, { ukStudentId: st.id, ukSponsor: true });
  }
  if (!S.billed) throw new Error('Tidak ada mahasiswa yang ditagih');
  ops.push({ coll: 'ukSemesters', data: S });
  return ops;
}
const ukMonths = s => { const out = []; let m = s.start.slice(0, 7); while (m <= s.end.slice(0, 7)) { out.push(m); m = addMonths(m + '-01', 1).slice(0, 7); } return out; };
/* Pengakuan pendapatan: tagihan semester dibagi rata per bulan semester; bulan terakhir mengambil sisa */
function ukRecognizeOps(month, { date }, alloc = numberAllocator()) {
  const ops = [];
  for (const s of DB.ukSemesters.filter(s => ukMonths(s).includes(month) && !(s.recog || []).some(r => r.month === month))) {
    const M = ukMonths(s), done = round2(sum(s.recog || [], r => r.amount)), last = M[M.length - 1] === month, amt = last ? round2(s.billed - done) : Math.round(s.billed / M.length);
    if (!(amt > 0)) continue;
    const j = cdJ(date, `Pengakuan pendapatan UKT ${s.code} ${periodName(month)} (${M.indexOf(month) + 1}/${M.length})`, [{ acct: cdA('uk_unearned'), debit: amt }, { acct: cdA('uk_rev'), credit: amt }], { ukSemId: s.id, ukMonth: month }, alloc);
    ops.push({ coll: 'journals', data: j }, { coll: 'ukSemesters', data: { ...s, recog: [...(s.recog || []), { month, amount: amt, journalId: j.id }] } });
  }
  if (!ops.length) throw new Error(`Tidak ada pendapatan UKT yang perlu diakui untuk ${periodName(month)}`);
  return ops;
}
/* Hibah penelitian: dana terikat (liabilitas) → diakui sebagai pendapatan sebesar belanja + overhead */
const ukGrantBal = g => round2(sum(g.moves || [], m => m.kind === 'in' ? m.amount : -m.amount));
function ukGrantOps(d) {
  if (!d.title || !d.funderId || !(num(d.amount) > 0)) throw new Error('Isi judul, pemberi hibah, dan nilai hibah');
  return [{ coll: 'ukGrants', data: { id: uid(), number: `HIB-${(d.start || todayISO()).slice(0, 4)}-${String(DB.ukGrants.length + 1).padStart(3, '0')}`, status: 'open', moves: [], ...d, amount: num(d.amount), overheadPct: num(d.overheadPct) } }];
}
function ukGrantMoveOps(g, { date, kind, amount, bank, acct = '', desc = '' }, alloc = numberAllocator()) {
  const a = round2(num(amount)); if (!(a > 0)) throw new Error('Isi jumlah');
  const recv = sum((g.moves || []).filter(m => m.kind === 'in'), m => m.amount);
  if (kind === 'in' && recv + a > num(g.amount) + 0.004) throw new Error(`Penerimaan melebihi nilai hibah ${money(g.amount)}`);
  let lines, memo;
  if (kind === 'in') { lines = [{ acct: bank, debit: a }, { acct: cdA('uk_grant'), credit: a, partyId: g.funderId }]; memo = `Penerimaan dana hibah ${g.number} ${g.title}`; }
  else {
    const oh = kind === 'spend' ? Math.round(a * num(g.overheadPct) / 100) : 0;
    if (a + oh > ukGrantBal(g) + 0.004) throw new Error(`Sisa dana hibah hanya ${money(ukGrantBal(g))}${oh ? ` (termasuk overhead ${money(oh)})` : ''}`);
    lines = [{ acct: acct || cdA('uk_research'), debit: a }, { acct: bank, credit: a }, { acct: cdA('uk_grant'), debit: a + oh, partyId: g.funderId }, { acct: cdA('uk_grant_inc'), credit: a }, { acct: cdA('uk_overhead'), credit: oh }];
    memo = `Belanja penelitian ${g.number}${desc ? ': ' + desc : ''}${oh ? ` · overhead ${g.overheadPct}%` : ''}`;
    const j = cdJ(date, memo, lines, { ukGrantId: g.id }, alloc);
    return [{ coll: 'journals', data: j }, { coll: 'ukGrants', data: { ...g, moves: [...(g.moves || []), { date, kind: 'spend', amount: a, desc, journalId: j.id }, ...(oh ? [{ date, kind: 'oh', amount: oh, journalId: j.id }] : [])] } }];
  }
  const j = cdJ(date, memo, lines, { ukGrantId: g.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'ukGrants', data: { ...g, moves: [...(g.moves || []), { date, kind, amount: a, desc, journalId: j.id }] } }];
}

/* ---------- Halaman ---------- */
function pageIsp(params) {
  const head = pageHead('Penyelenggara Internet (ISP)', '', 'Pelanggan langganan, tagihan bulanan massal, isolir pelanggan menunggak, churn, MRR/ARPU, serta BHP telekomunikasi & kontribusi USO.') + indTabs('#/isp');
  if (!indOn('isp')) return head + indGate('isp');
  const w = can('write'), mo = todayISO().slice(0, 7), K = ispKpi(mo), cfg = ispCfg(), iso = ispToIsolate(), st = params.st || 'active', B = ispBhpCalc(mo);
  const S = DB.ispSubs.filter(s => st === 'all' || s.status === st).sort((a, b) => a.number.localeCompare(b.number));
  return head + `<div class="filters">${w ? `<button class="btn primary" data-isp-new>${icon('plus', 16)} Pelanggan baru</button><button class="btn" data-isp-bill>Tagih bulanan</button><button class="btn" data-isp-bhp>BHP & USO</button>${acctBalance(cdA('isp_bhp_pay')) > 0 ? '<button class="btn" data-isp-bhppay>Setor BHP/USO</button>' : ''}` : ''}${can('admin') ? `<button class="btn" data-isp-cfg>${icon('gear', 16)} Pengaturan</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Pelanggan aktif</span><b>${K.active}</b><small>${K.isolated} diisolir</small></div><div class="kpi"><span>MRR</span><b>${money(K.mrr)}</b><small>ARPU ${money(K.arpu)}</small></div><div class="kpi ${K.churn > 3 ? 'warn' : ''}"><span>Churn ${periodName(mo)}</span><b>${_nf.format(K.churn)}%</b><small>${K.ended} berhenti</small></div>
      <div class="kpi ${iso.length ? 'warn' : ''}"><span>Tunggakan</span><b>${money(K.arrears)}</b><small>${iso.length} perlu diisolir (≥ ${cfg.isolateDays} hari)</small></div><div class="kpi"><span>BHP + USO ${periodName(mo)}</span><b>${money(B.bhp + B.uso)}</b><small>dasar ${money(B.base)}</small></div></div>` +
    `<div class="filters" data-filters><select class="input" name="st">${[['active', 'Aktif'], ['isolated', 'Diisolir'], ['ended', 'Berhenti'], ['all', 'Semua']].map(([k, l]) => `<option value="${k}" ${st === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>` +
    dataTable([{ h: 'Langganan', f: s => `<b>${esc(s.number)}</b> ${esc(partyName('customers', s.customerId))}<div class="muted small">${esc(s.address || '')}${s.pop ? ' · POP ' + esc(s.pop) : ''}</div>` }, { h: 'Paket', f: s => `${esc(s.plan)}${s.speed ? ` <span class="muted">${esc(s.speed)}</span>` : ''}` }, { h: 'Biaya / bulan', cls: 'num', f: s => money(s.fee) },
      { h: 'Mulai', f: s => fmtDate(s.start) + (s.ended ? `<div class="muted small">berhenti ${fmtDate(s.ended)}</div>` : '') }, { h: 'Ditagih s.d.', f: s => (s.billed || []).length ? periodName(s.billed[s.billed.length - 1]) : '—' },
      { h: 'Tunggakan', cls: 'num', f: s => { const A = ispArrears(s); return A.length ? `<span class="neg">${money(sum(A, invoiceBalance))}</span><div class="muted small">${A.length} tagihan · ${daysBetween(A[0].dueDate, todayISO())} hari</div>` : ''; } },
      { h: 'Status', f: s => `<span class="pill st-${ISP_ST[s.status][1]}">${ISP_ST[s.status][0]}</span>` },
      { h: '', cls: 'right', f: s => !w || s.status === 'ended' ? '' : `${s.status === 'active' ? `<button class="btn sm ${iso.includes(s) ? 'primary' : ''}" data-isp-st="${s.id}|isolated">Isolir</button>` : `<button class="btn sm" data-isp-st="${s.id}|active">Aktifkan</button>`} <button class="btn sm ghost" data-isp-st="${s.id}|ended">Berhenti</button>` }], S, { empty: 'Tidak ada pelanggan.' }) +
    `<p class="muted small">Tagihan bulan pertama diprorata dari tanggal aktivasi. Pelanggan yang menunggak ≥ ${cfg.isolateDays} hari setelah jatuh tempo diusulkan untuk diisolir (layanan dihentikan sementara dan tidak ditagih) sampai tunggakan lunas. BHP telekomunikasi ${cfg.bhpPct}% dan kontribusi USO ${cfg.usoPct}% dihitung dari pendapatan kotor jasa telekomunikasi dikurangi biaya interkoneksi.</p>`;
}
function pageCampus(params) {
  const head = pageHead('Perguruan Tinggi', '', 'Mahasiswa & UKT, beasiswa, tagihan semester (sekaligus/cicilan) yang diakui merata selama semester, cuti akademik, dan hibah penelitian.') + indTabs('#/campus');
  if (!indOn('kampus')) return head + indGate('kampus');
  const w = can('write'), St = DB.ukStudents, prodi = params.p || '', mo = todayISO().slice(0, 7), Sem = DB.ukSemesters.slice().sort((a, b) => b.start.localeCompare(a.start)), G = DB.ukGrants;
  const rows = St.filter(s => !prodi || s.prodi === prodi).sort((a, b) => a.nim.localeCompare(b.nim)), ar = s => round2(sum(DB.invoices.filter(i => i.customerId === s.customerId && i.ukSemId), invoiceBalance));
  return head + `<div class="filters">${w ? `<button class="btn primary" data-uk-new>${icon('plus', 16)} Mahasiswa baru</button><button class="btn" data-uk-sem>Tagih semester</button><button class="btn" data-uk-rec>Akui pendapatan ${periodName(mo)}</button><button class="btn" data-uk-grant>Hibah penelitian baru</button>` : ''}${can('admin') ? `<button class="btn" data-uk-cfg>${icon('gear', 16)} Pengaturan</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Mahasiswa aktif</span><b>${St.filter(s => s.status === 'active').length}</b><small>${St.filter(s => s.status === 'leave').length} cuti</small></div><div class="kpi"><span>Piutang UKT</span><b>${money(sum(St, ar))}</b></div>
      <div class="kpi"><span>UKT diterima di muka</span><b>${money(acctBalance(cdA('uk_unearned')))}</b></div><div class="kpi"><span>Pendapatan UKT ${todayISO().slice(0, 4)}</span><b>${money(acctBalance(cdA('uk_rev'), todayISO().slice(0, 4) + '-01-01'))}</b></div><div class="kpi"><span>Dana hibah belum dipakai</span><b>${money(acctBalance(cdA('uk_grant')))}</b></div></div>` +
    (Sem.length ? `<h3>Semester</h3>` + dataTable([{ h: 'Semester', f: s => `<b>${esc(s.code)}</b><div class="muted small">${fmtDate(s.start)}–${fmtDate(s.end)}</div>` }, { h: 'Ditagih', cls: 'num', f: s => money(s.billed) }, { h: 'Diakui', cls: 'num', f: s => `${money(sum(s.recog || [], r => r.amount))}<div class="muted small">${(s.recog || []).length}/${ukMonths(s).length} bulan</div>` }, { h: 'Belum diakui', cls: 'num', f: s => money(round2(s.billed - sum(s.recog || [], r => r.amount))) }], Sem) : '') +
    `<h3>Mahasiswa</h3><div class="filters" data-filters><select class="input" name="p"><option value="">Semua prodi</option>${[...new Set(St.map(s => s.prodi))].sort().map(p => `<option ${p === prodi ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select></div>` +
    dataTable([{ h: 'NIM / nama', f: s => `<b>${esc(s.nim)}</b> ${esc(s.name)}<div class="muted small">${esc(s.prodi)}${s.year ? ' · angkatan ' + esc(s.year) : ''}</div>` }, { h: 'UKT', cls: 'num', f: s => `${money(s.ukt)}${s.group ? `<div class="muted small">kelompok ${esc(s.group)}</div>` : ''}` },
      { h: 'Beasiswa', f: s => s.schPct ? `${s.schPct}%${s.sponsorId ? `<div class="muted small">${esc(partyName('customers', s.sponsorId))}</div>` : '<div class="muted small">internal</div>'}` : '' }, { h: 'Cicilan', cls: 'num', f: s => s.installments > 1 ? `${s.installments}×` : '' },
      { h: 'Piutang', cls: 'num', f: s => { const a = ar(s); return a ? `<span class="neg">${money(a)}</span>` : ''; } }, { h: 'Status', f: s => `<span class="pill st-${UK_ST[s.status][1]}">${UK_ST[s.status][0]}</span>` },
      { h: '', cls: 'right', f: s => w ? `<button class="btn sm" data-uk-st="${s.id}">Status</button>` : '' }], rows, { empty: 'Belum ada mahasiswa.' }) +
    (G.length ? `<h3>Hibah penelitian</h3>` + dataTable([{ h: 'Hibah', f: g => `<b>${esc(g.number)}</b> ${esc(g.title)}<div class="muted small">${esc(partyName('customers', g.funderId))}${g.pi ? ' · peneliti ' + esc(g.pi) : ''} · overhead ${g.overheadPct}%</div>` }, { h: 'Nilai', cls: 'num', f: g => money(g.amount) },
      { h: 'Diterima', cls: 'num', f: g => money(sum((g.moves || []).filter(m => m.kind === 'in'), m => m.amount)) }, { h: 'Belanja + overhead', cls: 'num', f: g => money(sum((g.moves || []).filter(m => m.kind !== 'in'), m => m.amount)) }, { h: 'Sisa dana', cls: 'num', f: g => money(ukGrantBal(g)) },
      { h: '', cls: 'right', f: g => w ? `<button class="btn sm" data-uk-gm="${g.id}|in">Terima dana</button> <button class="btn sm" data-uk-gm="${g.id}|spend">Belanja</button>` : '' }], G) : '') +
    `<p class="muted small">UKT ditagih di awal semester sebagai pendapatan diterima di muka dan diakui merata per bulan semester. Beasiswa internal mengurangi tagihan; beasiswa dari sponsor ditagihkan ke sponsor. Jasa pendidikan tidak dikenai PPN. Hibah penelitian adalah dana terikat: diakui sebagai pendapatan sebesar belanja penelitian, ditambah overhead institusi.</p>`;
}

const cdBanks = () => DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
const cdModal = (title, body, run) => { const m = openModal({ title, body: `<form data-cdf class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-cdf]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const cdDate = (n = 'date', l = 'Tanggal', v = todayISO()) => field(l, `<input class="input" type="date" name="${n}" value="${v}">`);
const cdBank = () => field('Akun bank', `<select class="input" name="bank">${options(cdBanks(), cdBanks()[0]?.id, { label: acctLabel })}</select>`);
const cdNum = (label, name, val = '', step = 'any') => field(label, `<input class="input num" type="number" step="${step}" name="${name}" value="${val}">`);
const cdCust = (name, label, blank = 'Pilih') => field(label, `<select class="input" name="${name}">${options(DB.customers.filter(c => c.active !== false), '', { blank })}</select>`);
CLICK_EXT.push(
  ['[data-isp-new]', (x, e, { W }) => W(() => cdModal('Pelanggan internet baru', `${cdDate('date', 'Tanggal aktivasi')}${cdCust('customerId', 'Pelanggan *')}${field('Paket *', '<input class="input" name="plan" placeholder="Home 50 Mbps">')}${field('Kecepatan', '<input class="input" name="speed">')}${cdNum('Biaya bulanan (DPP) *', 'fee')}${cdNum('Biaya instalasi', 'install')}
      ${field('Alamat pemasangan', '<input class="input" name="address">', 'span2')}${field('POP / area', '<input class="input" name="pop">')}${cdNum('PPN (%)', 'tax', num(DB.company.taxRate))}`,
    f => [ispSubOps({ customerId: f.customerId.value, plan: f.plan.value.trim(), speed: f.speed.value.trim(), fee: f.fee.value, install: f.install.value, address: f.address.value.trim(), pop: f.pop.value.trim() }, { date: f.date.value, taxRate: num(f.tax.value) }), 'Langganan internet', 'Pelanggan diaktifkan', f.date.value]))],
  ['[data-isp-bill]', (x, e, { W }) => W(() => cdModal('Tagihan bulanan internet', `${field('Bulan', `<input class="input" type="month" name="month" value="${todayISO().slice(0, 7)}">`)}${cdDate()}${cdNum('PPN (%)', 'tax', num(DB.company.taxRate))}`,
    f => { const ops = ispBillOps(f.month.value, { date: f.date.value, taxRate: num(f.tax.value) }); return [ops, 'Tagihan internet', `${ops.filter(o => o.coll === 'invoices').length} tagihan dibuat`, f.date.value]; }))],
  ['[data-isp-st]', (x, e, { W }) => W(() => { const [id, st] = x.dataset.ispSt.split('|'), s = byId('ispSubs', id); cdModal(`${st === 'isolated' ? 'Isolir' : st === 'ended' ? 'Berhenti berlangganan' : 'Aktifkan kembali'} — ${s.number}`, `${cdDate()}<p class="small span2">${esc(partyName('customers', s.customerId))} · ${esc(s.plan)}</p>`,
    f => [ispStatusOps(s, st, { date: f.date.value }), 'Status langganan', 'Status langganan diperbarui']); })],
  ['[data-isp-bhp]', (x, e, { W }) => W(() => { const m = cdModal('BHP telekomunikasi & kontribusi USO', `${field('Bulan', `<input class="input" type="month" name="month" value="${todayISO().slice(0, 7)}">`)}${cdDate()}<p class="small span3" data-isp-est></p>`,
      f => [ispBhpOps(f.month.value, { date: f.date.value }), 'BHP & USO', 'BHP & USO dicatat', f.date.value]);
    const f = $('[data-cdf]', m.el), upd = () => { const c = ispBhpCalc(f.month.value); $('[data-isp-est]', m.el).textContent = `Pendapatan kotor ${money(c.gross)} − interkoneksi ${money(c.ic)} = ${money(c.base)} → BHP ${money(c.bhp)} + USO ${money(c.uso)}`; }; f.addEventListener('input', upd); upd(); })],
  ['[data-isp-bhppay]', (x, e, { W }) => W(() => cdModal('Setor BHP telekomunikasi & USO', `${cdDate()}${cdNum('Jumlah', 'amount', acctBalance(cdA('isp_bhp_pay')))}${cdBank()}${field('No. SPP / billing', '<input class="input" name="ref">')}`,
    f => [ispBhpPayOps({ date: f.date.value, amount: f.amount.value, bank: f.bank.value, ref: f.ref.value.trim() }), 'BHP & USO', 'Setoran dicatat', f.date.value]))],
  ['[data-isp-cfg]', (x, e, { A }) => A(() => { const c = ispCfg(); cdModal('Pengaturan ISP', `${cdNum('BHP telekomunikasi (%)', 'bhp', c.bhpPct)}${cdNum('Kontribusi USO (%)', 'uso', c.usoPct)}${cdNum('Isolir setelah menunggak (hari)', 'days', c.isolateDays)}`,
    f => { saveCompany({ ...DB.company, isp: { bhpPct: num(f.bhp.value), usoPct: num(f.uso.value), isolateDays: num(f.days.value) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
  ['[data-uk-new]', (x, e, { W }) => W(() => cdModal('Mahasiswa baru', `${field('NIM *', '<input class="input" name="nim">')}${field('Nama *', '<input class="input" name="name">', 'span2')}${field('Prodi *', '<input class="input" name="prodi">')}${field('Angkatan', `<input class="input" name="year" value="${todayISO().slice(0, 4)}">`)}${field('Kelompok UKT', '<input class="input" name="group">')}
      ${cdNum('UKT per semester *', 'ukt')}${cdNum('Beasiswa (%)', 'sch')}${cdCust('sponsorId', 'Sponsor beasiswa', '— internal —')}${cdNum('Cicilan per semester', 'inst', 1)}${field('Email', '<input class="input" name="email">')}${field('Telepon', '<input class="input" name="phone">')}`,
    f => [ukStudentOps({ nim: f.nim.value.trim(), name: f.name.value.trim(), prodi: f.prodi.value.trim(), year: f.year.value.trim(), group: f.group.value.trim(), ukt: f.ukt.value, schPct: f.sch.value, sponsorId: f.sponsorId.value, installments: num(f.inst.value) || 1, email: f.email.value.trim(), phone: f.phone.value.trim() }), 'Mahasiswa', 'Mahasiswa terdaftar']))],
  ['[data-uk-st]', (x, e, { W }) => W(() => { const s = byId('ukStudents', x.dataset.ukSt); cdModal(`Status — ${s.nim} ${s.name}`, `${field('Status', `<select class="input" name="st">${Object.entries(UK_ST).map(([k, l]) => `<option value="${k}" ${s.status === k ? 'selected' : ''}>${l[0]}</option>`).join('')}</select>`)}${cdNum('UKT per semester', 'ukt', s.ukt)}${cdNum('Beasiswa (%)', 'sch', s.schPct || 0)}`,
    f => [[{ coll: 'ukStudents', data: { ...s, status: f.st.value, ukt: num(f.ukt.value), schPct: num(f.sch.value) } }], 'Status mahasiswa', 'Data mahasiswa diperbarui']); })],
  ['[data-uk-sem]', (x, e, { W }) => W(() => { const y = +todayISO().slice(0, 4), odd = +todayISO().slice(5, 7) >= 7 || +todayISO().slice(5, 7) <= 1;
    const def = odd ? { code: `${y}/${y + 1}-Ganjil`, start: `${y}-09-01`, end: `${y + 1}-02-28` } : { code: `${y - 1}/${y}-Genap`, start: `${y}-03-01`, end: `${y}-08-31` };
    cdModal('Tagih UKT semester', `${field('Kode semester *', `<input class="input" name="code" value="${def.code}">`)}${cdDate('start', 'Mulai', def.start)}${cdDate('end', 'Selesai', def.end)}${cdDate('date', 'Tanggal tagihan')}${cdNum('Cicilan bawaan', 'inst', 1)}`,
      f => { const ops = ukSemesterOps({ code: f.code.value.trim(), start: f.start.value, end: f.end.value }, { date: f.date.value, installments: f.inst.value }); return [ops, 'Tagihan UKT', `${ops.filter(o => o.coll === 'invoices').length} tagihan UKT dibuat`, f.date.value]; }); })],
  ['[data-uk-rec]', (x, e, { W }) => W(() => cdModal('Pengakuan pendapatan UKT', `${field('Bulan', `<input class="input" type="month" name="month" value="${todayISO().slice(0, 7)}">`)}`,
    f => { const d = monthEnd(f.month.value + '-01'); return [ukRecognizeOps(f.month.value, { date: d }), 'Pendapatan UKT', 'Pendapatan UKT diakui', d]; }))],
  ['[data-uk-grant]', (x, e, { W }) => W(() => cdModal('Hibah penelitian baru', `${field('Judul penelitian *', '<input class="input" name="title">', 'span2')}${cdCust('funderId', 'Pemberi hibah *')}${field('Peneliti utama', '<input class="input" name="pi">')}${cdNum('Nilai hibah *', 'amount')}${cdNum('Overhead institusi (%)', 'oh', 10)}${cdDate('start', 'Mulai')}${cdDate('end', 'Selesai', '')}`,
    f => [ukGrantOps({ title: f.title.value.trim(), funderId: f.funderId.value, pi: f.pi.value.trim(), amount: f.amount.value, overheadPct: f.oh.value, start: f.start.value, end: f.end.value }), 'Hibah penelitian', 'Hibah ditambahkan']))],
  ['[data-uk-gm]', (x, e, { W }) => W(() => { const [id, kind] = x.dataset.ukGm.split('|'), g = byId('ukGrants', id); cdModal(`${kind === 'in' ? 'Terima dana' : 'Belanja penelitian'} — ${g.number}`, `${cdDate()}${cdNum('Jumlah *', 'amount')}${cdBank()}${kind === 'spend' ? field('Uraian', '<input class="input" name="desc">', 'span3') + `<p class="small span3">Sisa dana ${money(ukGrantBal(g))}; overhead ${g.overheadPct}% dari belanja.</p>` : ''}`,
    f => [ukGrantMoveOps(g, { date: f.date.value, kind, amount: f.amount.value, bank: f.bank.value, desc: f.desc ? f.desc.value.trim() : '' }), 'Hibah penelitian', kind === 'in' ? 'Dana hibah diterima' : 'Belanja penelitian dicatat', f.date.value]); })],
  ['[data-uk-cfg]', (x, e, { A }) => A(() => cdModal('Pengaturan perguruan tinggi', cdNum('Biaya cuti akademik per semester', 'leave', ukCfg().leaveFee), f => { saveCompany({ ...DB.company, campus: { leaveFee: num(f.leave.value) } }).then(refresh); return [[], '', 'Disimpan']; }))],
);
