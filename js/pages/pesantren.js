/* =========================================================
   Batch DI — Pesantren & keuangan masjid
   1. Pesantren: santri dengan wali sebagai pelanggan; uang pangkal diterima di muka dan diakui merata
      selama masa belajar; syahriah + uang makan ditagih bulanan; tabungan santri (titipan) setor/tarik;
      kantin cashless: saldo diisi wali, belanja memotong saldo dengan batas harian; belanja stok kantin;
      santri keluar/lulus → sisa uang pangkal diakui, tabungan & saldo kantin dikembalikan ke wali
   2. Masjid: penerimaan infaq Jumat/kotak amal dihitung dua saksi, transfer; dana tidak terikat
      (operasional, honor imam/khatib/marbot) dan dana terikat pembangunan dengan target & progres;
      pengeluaran tidak boleh melebihi saldo dananya; laporan kas mingguan untuk jamaah per dana
   ========================================================= */
Object.assign(IND_MODS, {
  psn: ['Pesantren', 'Uang pangkal diakui selama masa belajar, syahriah bulanan, tabungan santri, kantin cashless dengan batas harian, santri keluar/lulus.', '#/pesantren'],
  msj: ['Keuangan masjid', 'Infaq Jumat & kotak amal dengan dua saksi, dana tidak terikat & dana terikat pembangunan, honor imam/khatib, laporan kas mingguan jamaah.', '#/mosque'],
});
Object.assign(IND_ACCTS, {
  psn: [['2-2212', 'Tabungan Santri', 'ocl', 'psn_save'], ['2-2213', 'Saldo Kantin Santri', 'ocl', 'psn_can'], ['2-2214', 'Uang Pangkal Diterima di Muka', 'ocl', 'psn_entry'], ['4-4154', 'Pendapatan Syahriah & Uang Makan', 'income', 'psn_fee'], ['4-4155', 'Pendapatan Uang Pangkal', 'income', 'psn_entryrev'], ['4-4156', 'Penjualan Kantin', 'income', 'psn_canrev'], ['5-5094', 'Belanja Stok Kantin', 'cogs', 'psn_canbuy']],
  msj: [['1-1293', 'Bangunan Masjid Dalam Pengerjaan', 'fa', 'msj_build'], ['4-4157', 'Infaq & Sedekah Tidak Terikat', 'income', 'msj_infaq'], ['4-4158', 'Donasi Terikat Pembangunan', 'income', 'msj_bldin'], ['6-6075', 'Beban Operasional Masjid', 'expense', 'msj_ops'], ['6-6076', 'Honor Imam, Khatib & Marbot', 'expense', 'msj_honor']],
});
const psnA = k => sysAcct(k)?.id || '';
const psnJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });

/* ---------- Pesantren ---------- */
const PSN_DEF = { syahriah: 750000, meal: 600000, entryFee: 6000000, years: 3, dailyLimit: 25000 };
const psnCfg = () => ({ ...PSN_DEF, ...(DB.company.psn || {}) });
function psnAdmitOps({ date, nis, name, waliId, years, entryFee, room, bank }, alloc = numberAllocator(), cfg = psnCfg()) {
  const y = Math.round(num(years || cfg.years)), f = round2(num(entryFee)); if (!nis || !name) throw new Error('Isi NIS dan nama santri'); if (!waliId) throw new Error('Pilih wali santri'); if (DB.psnStudents.some(s => s.nis.toLowerCase() === nis.toLowerCase())) throw new Error(`NIS ${nis} sudah terdaftar`);
  if (!(y > 0)) throw new Error('Isi masa belajar (tahun)'); if (f < 0) throw new Error('Uang pangkal tidak boleh negatif'); if (f > 0 && !bank) throw new Error('Pilih akun kas');
  const s = { id: uid(), nis, name, waliId, room: room || '', date, years: y, entryFee: f, months: y * 12, status: 'active' };
  return [...(f > 0 ? [{ coll: 'journals', data: psnJ(date, `Uang pangkal santri ${nis} ${name}`, [{ acct: bank, debit: f }, { acct: psnA('psn_entry'), credit: f, partyId: waliId }], { psnStudentId: s.id }, alloc) }] : []), { coll: 'psnStudents', data: s }];
}
const psnRecog = id => round2(sum(DB.psnBills.filter(b => b.studentId === id), b => b.recog));
const psnSave = id => round2(sum(DB.psnTx.filter(t => t.studentId === id && t.kind === 'save'), t => t.amount));
const psnCan = id => round2(sum(DB.psnTx.filter(t => t.studentId === id && t.kind === 'can'), t => t.amount));
/* Saldo yang boleh dipakai pada tanggal d: saldo terendah dari d ke depan (transaksi bertanggal mundur tidak boleh membuat saldo sesudahnya minus) */
const psnAvail = (id, kind, d) => { const T = DB.psnTx.filter(t => t.studentId === id && t.kind === kind), at = x => round2(sum(T.filter(t => t.date <= x), t => t.amount)); return Math.min(at(d), ...T.filter(t => t.date > d).map(t => at(t.date))); };
/* Tagihan bulan m: syahriah + uang makan per santri aktif (mulai bulan masuk) dan pengakuan 1/(tahun×12) uang pangkal */
function psnBillOps(month, date, alloc = numberAllocator(), cfg = psnCfg()) {
  if (!/^\d{4}-\d{2}$/.test(month || '')) throw new Error('Isi bulan'); if (month > date.slice(0, 7)) throw new Error('Bulan belum berjalan'); const ops = [];
  for (const s of DB.psnStudents.filter(s => s.status === 'active' && s.date.slice(0, 7) <= month && !DB.psnBills.some(b => b.studentId === s.id && b.month === month))) {
    const inv = ind3Inv(s.waliId, date, [{ itemId: '', desc: `Syahriah ${month} — ${s.nis} ${s.name}`, qty: 1, rate: num(cfg.syahriah), taxable: false, incAcct: psnA('psn_fee') }, ...(num(cfg.meal) > 0 ? [{ itemId: '', desc: `Uang makan ${month}`, qty: 1, rate: num(cfg.meal), taxable: false, incAcct: psnA('psn_fee') }] : [])], { taxRate: 0, dueDate: `${month}-10` < date ? date : `${month}-10`, psnStudentId: s.id }, alloc);
    const k = DB.psnBills.filter(b => b.studentId === s.id && b.recog > 0).length, recog = s.entryFee > 0 && k < s.months ? (k === s.months - 1 ? round2(s.entryFee - psnRecog(s.id)) : round2(Math.round(s.entryFee / s.months))) : 0;
    ops.push({ coll: 'invoices', data: inv });
    if (recog > 0) ops.push({ coll: 'journals', data: psnJ(date, `Pengakuan uang pangkal ${s.nis} ${month} (${k + 1}/${s.months})`, [{ acct: psnA('psn_entry'), debit: recog, partyId: s.waliId }, { acct: psnA('psn_entryrev'), credit: recog }], { psnStudentId: s.id }, alloc) });
    ops.push({ coll: 'psnBills', data: { id: uid(), studentId: s.id, month, invoiceId: inv.id, recog } });
  }
  if (!ops.length) throw new Error(`Tidak ada tagihan baru untuk ${month}`);
  return ops;
}
function psnSaveOps(s, { date, amount, dir, bank, note }, alloc = numberAllocator()) {
  const a = round2(num(amount)); if (s.status !== 'active') throw new Error(`${s.name} sudah tidak aktif`); if (!(a > 0)) throw new Error('Isi nilai'); if (!bank) throw new Error('Pilih akun kas');
  if (dir === 'out' && a > psnAvail(s.id, 'save', date) + 0.004) throw new Error(`Tabungan ${s.name} hanya ${money(psnAvail(s.id, 'save', date))}`);
  const t = { id: uid(), studentId: s.id, date, kind: 'save', amount: dir === 'out' ? -a : a, note: note || '' }, L = dir === 'out' ? [{ acct: psnA('psn_save'), debit: a, partyId: s.waliId }, { acct: bank, credit: a }] : [{ acct: bank, debit: a }, { acct: psnA('psn_save'), credit: a, partyId: s.waliId }];
  return [{ coll: 'journals', data: psnJ(date, `${dir === 'out' ? 'Tarik' : 'Setor'} tabungan ${s.nis} ${s.name}${note ? ' — ' + note : ''}`, L, { psnTxId: t.id }, alloc) }, { coll: 'psnTx', data: t }];
}
function psnTopupOps(s, { date, amount, bank }, alloc = numberAllocator()) {
  const a = round2(num(amount)); if (s.status !== 'active') throw new Error(`${s.name} sudah tidak aktif`); if (!(a > 0)) throw new Error('Isi nilai isi saldo'); if (!bank) throw new Error('Pilih akun kas');
  const t = { id: uid(), studentId: s.id, date, kind: 'can', amount: a, type: 'topup' };
  return [{ coll: 'journals', data: psnJ(date, `Isi saldo kantin ${s.nis} ${s.name}`, [{ acct: bank, debit: a }, { acct: psnA('psn_can'), credit: a, partyId: s.waliId }], { psnTxId: t.id }, alloc) }, { coll: 'psnTx', data: t }];
}
const psnSpentOn = (id, date) => round2(-sum(DB.psnTx.filter(t => t.studentId === id && t.kind === 'can' && t.type === 'spend' && t.date === date), t => t.amount));
function psnSpendOps(s, { date, amount, items }, alloc = numberAllocator(), cfg = psnCfg()) {
  const a = round2(num(amount)); if (s.status !== 'active') throw new Error(`${s.name} sudah tidak aktif`); if (!(a > 0)) throw new Error('Isi nilai belanja');
  if (a > psnAvail(s.id, 'can', date) + 0.004) throw new Error(`Saldo kantin ${s.name} hanya ${money(psnAvail(s.id, 'can', date))}`); const used = psnSpentOn(s.id, date); if (used + a > num(cfg.dailyLimit) + 0.004) throw new Error(`Batas belanja harian ${money(cfg.dailyLimit)} — sudah dipakai ${money(used)}`);
  const t = { id: uid(), studentId: s.id, date, kind: 'can', amount: -a, type: 'spend', items: items || '' };
  return [{ coll: 'journals', data: psnJ(date, `Belanja kantin ${s.nis}${items ? ' — ' + items : ''}`, [{ acct: psnA('psn_can'), debit: a, partyId: s.waliId }, { acct: psnA('psn_canrev'), credit: a }], { psnTxId: t.id }, alloc) }, { coll: 'psnTx', data: t }];
}
function psnStockOps({ date, desc, amount, bank }, alloc = numberAllocator()) {
  const a = round2(num(amount)); if (!(a > 0)) throw new Error('Isi nilai belanja stok'); if (!bank) throw new Error('Pilih akun kas');
  return [{ coll: 'journals', data: psnJ(date, `Belanja stok kantin${desc ? ' — ' + desc : ''}`, [{ acct: psnA('psn_canbuy'), debit: a }, { acct: bank, credit: a }], { psnStock: true }, alloc) }];
}
/* Keluar/lulus: sisa uang pangkal yang belum diakui menjadi pendapatan (tidak dikembalikan); tabungan & saldo kantin dikembalikan */
function psnLeaveOps(s, { date, reason, bank }, alloc = numberAllocator()) {
  if (s.status !== 'active') throw new Error(`${s.name} sudah tidak aktif`); if (!['lulus', 'keluar'].includes(reason)) throw new Error('Pilih alasan (lulus/keluar)');
  const left = round2(s.entryFee - psnRecog(s.id)), sv = psnSave(s.id), cn = psnCan(s.id); if (sv + cn > 0 && !bank) throw new Error('Pilih akun kas untuk pengembalian'); const ops = [];
  if (left > 0) ops.push({ coll: 'journals', data: psnJ(date, `Sisa uang pangkal diakui — ${s.nis} ${reason}`, [{ acct: psnA('psn_entry'), debit: left, partyId: s.waliId }, { acct: psnA('psn_entryrev'), credit: left }], { psnStudentId: s.id }, alloc) });
  if (sv + cn > 0) { const t1 = { id: uid(), studentId: s.id, date, kind: 'save', amount: -sv }, t2 = { id: uid(), studentId: s.id, date, kind: 'can', amount: -cn, type: 'refund' };
    ops.push({ coll: 'journals', data: psnJ(date, `Pengembalian tabungan & saldo kantin ${s.nis} ${s.name}`, [{ acct: psnA('psn_save'), debit: sv, partyId: s.waliId }, { acct: psnA('psn_can'), debit: cn, partyId: s.waliId }, { acct: bank, credit: round2(sv + cn) }], { psnStudentId: s.id }, alloc) }, ...(sv ? [{ coll: 'psnTx', data: t1 }] : []), ...(cn ? [{ coll: 'psnTx', data: t2 }] : [])); }
  return [...ops, { coll: 'psnStudents', data: { ...s, status: reason, left: date, entryForfeit: left, refund: round2(sv + cn) } }];
}

/* ---------- Masjid ---------- */
const MSJ_DEF = { target: 500000000, project: 'Renovasi & perluasan masjid' };
const msjCfg = () => ({ ...MSJ_DEF, ...(DB.company.msj || {}) });
const MSJ_IN = { jumat: 'Infaq Jumat', kotak: 'Kotak amal', transfer: 'Transfer', donor: 'Donatur langsung' };
const msjFund = (fund, upto = '9999-12-31') => round2(sum(DB.msjTx.filter(t => t.fund === fund && t.date <= upto), t => t.amount));
/* Dana yang boleh dipakai pada tanggal d: saldo terendah dari d ke depan, agar pengeluaran bertanggal mundur tidak membuat saldo sesudahnya minus */
const msjAvail = (fund, d) => Math.min(msjFund(fund, d), ...DB.msjTx.filter(t => t.fund === fund && t.date > d).map(t => msjFund(fund, t.date)));
function msjInOps({ date, kind, fund, amount, witnesses, donor, bank }, alloc = numberAllocator()) {
  const a = round2(num(amount)), W = (witnesses || []).map(w => (w || '').trim()).filter(Boolean); if (!MSJ_IN[kind]) throw new Error('Pilih jenis penerimaan'); if (!['free', 'bld'].includes(fund)) throw new Error('Pilih dana'); if (!(a > 0)) throw new Error('Isi jumlah'); if (!bank) throw new Error('Pilih akun kas');
  if (['jumat', 'kotak'].includes(kind) && (W.length < 2 || W[0].toLowerCase() === W[1].toLowerCase())) throw new Error('Penghitungan kas tunai wajib disaksikan dua orang yang berbeda');
  const t = { id: uid(), date, fund, dir: 'in', kind, amount: a, witnesses: W, donor: donor || '' };
  return [{ coll: 'journals', data: psnJ(date, `${MSJ_IN[kind]} — ${fund === 'bld' ? 'dana pembangunan' : 'dana umum'}${donor ? ' — ' + donor : ''}${W.length ? ' (saksi: ' + W.join(', ') + ')' : ''}`, [{ acct: bank, debit: a }, { acct: psnA(fund === 'bld' ? 'msj_bldin' : 'msj_infaq'), credit: a }], { msjTxId: t.id }, alloc) }, { coll: 'msjTx', data: t }];
}
const MSJ_OUT = { ops: 'Operasional (listrik, air, kebersihan)', honor: 'Honor imam, khatib & marbot', build: 'Pembangunan' };
function msjOutOps({ date, kind, desc, amount, bank, vendorId }, alloc = numberAllocator()) {
  const a = round2(num(amount)); if (!MSJ_OUT[kind]) throw new Error('Pilih jenis pengeluaran'); if (!desc || !(a > 0)) throw new Error('Isi keterangan dan jumlah'); if (!bank) throw new Error('Pilih akun kas');
  const fund = kind === 'build' ? 'bld' : 'free', av = msjAvail(fund, date); if (a > av + 0.004) throw new Error(`Saldo ${fund === 'bld' ? 'dana pembangunan' : 'dana umum'} hanya ${money(av)}`);
  const t = { id: uid(), date, fund, dir: 'out', kind, amount: -a, desc, vendorId: vendorId || '' };
  return [{ coll: 'journals', data: psnJ(date, `${MSJ_OUT[kind]} — ${desc}`, [{ acct: psnA(kind === 'build' ? 'msj_build' : kind === 'honor' ? 'msj_honor' : 'msj_ops'), debit: a, ...(vendorId ? { partyId: vendorId } : {}) }, { acct: bank, credit: a }], { msjTxId: t.id }, alloc) }, { coll: 'msjTx', data: t }];
}
/* Laporan mingguan: 7 hari s.d. tanggal akhir (umumnya Jumat), per dana: saldo awal, masuk, keluar, saldo akhir */
function msjWeek(end) {
  const start = addDays(end, -6), prev = addDays(start, -1);
  return ['free', 'bld'].map(f => { const T = DB.msjTx.filter(t => t.fund === f && t.date >= start && t.date <= end), open = msjFund(f, prev), inn = round2(sum(T.filter(t => t.amount > 0), t => t.amount)), out = round2(-sum(T.filter(t => t.amount < 0), t => t.amount)); return { fund: f, start, end, open, in: inn, out, close: round2(open + inn - out) }; });
}
const msjProgress = (cfg = msjCfg()) => { const got = round2(sum(DB.msjTx.filter(t => t.fund === 'bld' && t.amount > 0), t => t.amount)), spent = round2(-sum(DB.msjTx.filter(t => t.fund === 'bld' && t.amount < 0), t => t.amount)); return { target: num(cfg.target), got, spent, pctGot: num(cfg.target) ? round2(got / num(cfg.target) * 100) : 0, pctSpent: num(cfg.target) ? round2(spent / num(cfg.target) * 100) : 0 }; };

/* ---------- Halaman ---------- */
function pagePesantren() {
  const head = pageHead('Pesantren', '', 'Uang pangkal diakui selama masa belajar, syahriah dan uang makan bulanan, tabungan santri, kantin cashless dengan batas harian, serta santri keluar atau lulus.') + indTabs('#/pesantren');
  if (!indOn('psn')) return head + indGate('psn');
  const w = can('write'), c = psnCfg(), S = DB.psnStudents.slice().sort((a, b) => (a.status === 'active' ? 0 : 1) - (b.status === 'active' ? 0 : 1) || a.nis.localeCompare(b.nis)), act = S.filter(s => s.status === 'active');
  const open = s => sum(DB.invoices.filter(i => i.psnStudentId === s.id), i => invoiceBalance(i));
  return head + `<div class="filters">${w ? `<button class="btn primary" data-psn-admit>${icon('plus', 16)} Santri baru</button><button class="btn" data-psn-bill>Tagih syahriah</button><button class="btn" data-psn-stock>Belanja stok kantin</button>` : ''}${can('admin') ? `<button class="btn" data-psn-cfg>${icon('gear', 16)} Tarif</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Santri aktif</span><b>${act.length}</b></div><div class="kpi"><span>Tunggakan syahriah</span><b>${money(sum(act, open))}</b><small>${act.filter(s => open(s) > 0).length} santri</small></div><div class="kpi"><span>Tabungan santri</span><b>${money(acctBalance(psnA('psn_save')))}</b><small>saldo kantin ${money(acctBalance(psnA('psn_can')))}</small></div><div class="kpi"><span>Uang pangkal di muka</span><b>${money(acctBalance(psnA('psn_entry')))}</b><small>kantin: jual ${money(acctBalance(psnA('psn_canrev')))} · belanja ${money(acctBalance(psnA('psn_canbuy')))}</small></div></div>` +
    (S.length ? dataTable([{ h: 'Santri', f: s => `<b>${esc(s.nis)}</b> ${esc(s.name)}<div class="muted small">wali ${esc(partyName('customers', s.waliId))}${s.room ? ' · ' + esc(s.room) : ''} · masuk ${fmtDate(s.date)}</div>` },
      { h: 'Uang pangkal', cls: 'num', f: s => `${money(s.entryFee)}<div class="muted small">diakui ${money(psnRecog(s.id) + (s.entryForfeit || 0))}</div>` }, { h: 'Tunggakan', cls: 'num', f: s => { const v = open(s); return v > 0 ? `<span class="neg">${money(v)}</span>` : '—'; } }, { h: 'Tabungan', cls: 'num', f: s => money(psnSave(s.id)) },
      { h: 'Kantin', cls: 'num', f: s => `${money(psnCan(s.id))}<div class="muted small">hari ini ${money(psnSpentOn(s.id, todayISO()))}</div>` },
      { h: '', cls: 'right', f: s => !w ? '' : s.status === 'active' ? `<button class="btn sm" data-psn-save="${s.id}">Tabungan</button> <button class="btn sm" data-psn-topup="${s.id}">Isi kantin</button> <button class="btn sm primary" data-psn-spend="${s.id}">Belanja</button> <button class="btn sm danger" data-psn-leave="${s.id}">Keluar/lulus</button>` : `<span class="pill">${s.status === 'lulus' ? 'Lulus' : 'Keluar'}</span>` }], S) : '<p class="muted">Belum ada santri.</p>') +
    `<p class="muted small">Syahriah ${money(c.syahriah)} + uang makan ${money(c.meal)} per bulan ditagihkan ke wali (bebas PPN, jasa pendidikan). Uang pangkal dicatat diterima di muka dan diakui 1/(masa belajar × 12) tiap bulan penagihan; bila santri keluar atau lulus lebih cepat, sisanya diakui sekaligus dan tidak dikembalikan. Tabungan dan saldo kantin adalah titipan wali; belanja kantin dibatasi ${money(c.dailyLimit)} per hari.</p>`;
}
function pageMosque() {
  const head = pageHead('Keuangan Masjid', '', 'Infaq Jumat dan kotak amal dihitung dua saksi, dana tidak terikat dan dana terikat pembangunan, honor imam dan khatib, serta laporan kas mingguan untuk jamaah.') + indTabs('#/mosque');
  if (!indOn('msj')) return head + indGate('msj');
  const w = can('write'), c = msjCfg(), P = msjProgress(c), today = todayISO(), Wk = msjWeek(today), T = DB.msjTx.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 25);
  return head + `<div class="filters">${w ? `<button class="btn primary" data-msj-in>${icon('plus', 16)} Penerimaan</button><button class="btn" data-msj-out>Pengeluaran</button>` : ''}${can('admin') ? `<button class="btn" data-msj-cfg>${icon('gear', 16)} Proyek</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Dana umum</span><b>${money(msjFund('free'))}</b><small>tidak terikat</small></div><div class="kpi"><span>Dana pembangunan</span><b>${money(msjFund('bld'))}</b><small>terikat · ${esc(c.project)}</small></div><div class="kpi"><span>Terkumpul</span><b>${_nf.format(P.pctGot)}%</b><small>${money(P.got)} dari ${money(P.target)}</small></div><div class="kpi"><span>Progres belanja</span><b>${_nf.format(P.pctSpent)}%</b><small>${money(P.spent)}</small></div></div>` +
    `<div class="progress" style="width:100%;margin:4px 0 12px"><i style="width:${Math.min(100, P.pctGot)}%"></i></div>` +
    `<h3>Laporan kas pekan ${fmtDate(Wk[0].start)} – ${fmtDate(Wk[0].end)}</h3>` + dataTable([{ h: 'Dana', f: r => r.fund === 'bld' ? 'Pembangunan (terikat)' : 'Umum (tidak terikat)' }, { h: 'Saldo awal', cls: 'num', f: r => money(r.open) }, { h: 'Masuk', cls: 'num', f: r => money(r.in) }, { h: 'Keluar', cls: 'num', f: r => money(r.out) }, { h: 'Saldo akhir', cls: 'num', f: r => `<b>${money(r.close)}</b>` }], Wk) +
    (T.length ? '<h3>Transaksi</h3>' + dataTable([{ h: 'Tanggal', f: t => fmtDate(t.date) }, { h: 'Keterangan', f: t => t.dir === 'in' ? `${esc(MSJ_IN[t.kind])}${t.donor ? ' — ' + esc(t.donor) : ''}${t.witnesses?.length ? `<div class="muted small">saksi ${t.witnesses.map(esc).join(', ')}</div>` : ''}` : `${esc(MSJ_OUT[t.kind])}<div class="muted small">${esc(t.desc)}</div>` }, { h: 'Dana', f: t => t.fund === 'bld' ? 'Pembangunan' : 'Umum' }, { h: 'Jumlah', cls: 'num', f: t => `<span class="${t.amount < 0 ? 'neg' : ''}">${money(t.amount)}</span>` }], T) : '') +
    `<p class="muted small">Penerimaan tunai (infaq Jumat, kotak amal) wajib dihitung dan disaksikan dua orang. Dana terikat pembangunan hanya dipakai untuk pembangunan dan dicatat sebagai bangunan dalam pengerjaan; dana umum untuk operasional dan honor. Pengeluaran tidak boleh melebihi saldo dana masing-masing. Laporan pekanan mencakup 7 hari sampai hari ini, siap diumumkan setelah salat Jumat.</p>`;
}
const psnModal = (title, body, run) => { const m = openModal({ title, body: `<form data-psnf class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-psnf]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const psnDate = () => field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`);
const psnNum = (label, name, val = '') => field(label, `<input class="input num" type="number" step="any" name="${name}" value="${val}">`);
const psnBank = () => { const B = DB.accounts.filter(a => a.type === 'bank' && a.active !== false); return field('Akun kas', `<select class="input" name="bank">${options(B, B[0]?.id, { label: acctLabel })}</select>`); };
CLICK_EXT.push(
  ['[data-psn-admit]', (x, e, { W }) => W(() => { const c = psnCfg(); psnModal('Santri baru', `${psnDate()}${field('NIS *', '<input class="input" name="nis">')}${field('Nama *', '<input class="input" name="name">')}${field('Wali *', `<select class="input" name="waliId">${options(DB.customers.filter(x => x.active !== false), '', { blank: 'Pilih' })}</select>`)}${field('Kamar/asrama', '<input class="input" name="room">')}${psnNum('Masa belajar (tahun) *', 'years', c.years)}${psnNum('Uang pangkal', 'fee', c.entryFee)}${psnBank()}`,
    f => [psnAdmitOps({ date: f.date.value, nis: f.nis.value.trim(), name: f.name.value.trim(), waliId: f.waliId.value, room: f.room.value.trim(), years: f.years.value, entryFee: f.fee.value, bank: f.bank.value }), 'Pesantren', 'Santri didaftarkan', f.date.value]); })],
  ['[data-psn-bill]', (x, e, { W }) => W(() => psnModal('Tagih syahriah', `${psnDate()}${field('Bulan *', `<input class="input" type="month" name="month" value="${todayISO().slice(0, 7)}">`)}`, f => [psnBillOps(f.month.value, f.date.value), 'Pesantren', 'Tagihan diterbitkan', f.date.value]))],
  ['[data-psn-save]', (x, e, { W }) => W(() => { const s = byId('psnStudents', x.dataset.psnSave); psnModal(`Tabungan ${s.name}`, `${psnDate()}${field('Transaksi', '<select class="input" name="dir"><option value="in">Setor</option><option value="out">Tarik</option></select>')}${psnNum('Jumlah *', 'amount')}${field('Catatan', '<input class="input" name="note">')}${psnBank()}<p class="small span3">Saldo ${money(psnSave(s.id))}.</p>`, f => [psnSaveOps(s, { date: f.date.value, dir: f.dir.value, amount: f.amount.value, note: f.note.value.trim(), bank: f.bank.value }), 'Pesantren', 'Tabungan dicatat', f.date.value]); })],
  ['[data-psn-topup]', (x, e, { W }) => W(() => { const s = byId('psnStudents', x.dataset.psnTopup); psnModal(`Isi saldo kantin ${s.name}`, `${psnDate()}${psnNum('Jumlah *', 'amount')}${psnBank()}`, f => [psnTopupOps(s, { date: f.date.value, amount: f.amount.value, bank: f.bank.value }), 'Pesantren', 'Saldo kantin diisi', f.date.value]); })],
  ['[data-psn-spend]', (x, e, { W }) => W(() => { const s = byId('psnStudents', x.dataset.psnSpend), c = psnCfg(); psnModal(`Belanja kantin ${s.name}`, `${psnDate()}${psnNum('Jumlah *', 'amount')}${field('Barang', '<input class="input" name="items" placeholder="mis. nasi, teh, sabun">')}<p class="small span3">Saldo ${money(psnCan(s.id))} · terpakai hari ini ${money(psnSpentOn(s.id, todayISO()))} dari ${money(c.dailyLimit)}.</p>`, f => [psnSpendOps(s, { date: f.date.value, amount: f.amount.value, items: f.items.value.trim() }), 'Pesantren', 'Belanja dicatat', f.date.value]); })],
  ['[data-psn-stock]', (x, e, { W }) => W(() => psnModal('Belanja stok kantin', `${psnDate()}${field('Keterangan', '<input class="input" name="desc">')}${psnNum('Jumlah *', 'amount')}${psnBank()}`, f => [psnStockOps({ date: f.date.value, desc: f.desc.value.trim(), amount: f.amount.value, bank: f.bank.value }), 'Pesantren', 'Belanja stok dicatat', f.date.value]))],
  ['[data-psn-leave]', (x, e, { W }) => W(() => { const s = byId('psnStudents', x.dataset.psnLeave); psnModal(`Keluar/lulus — ${s.name}`, `${psnDate()}${field('Alasan *', '<select class="input" name="reason"><option value="lulus">Lulus</option><option value="keluar">Keluar/pindah</option></select>')}${psnBank()}<p class="small span3">Sisa uang pangkal ${money(s.entryFee - psnRecog(s.id))} diakui · dikembalikan tabungan ${money(psnSave(s.id))} + kantin ${money(psnCan(s.id))}.</p>`, f => [psnLeaveOps(s, { date: f.date.value, reason: f.reason.value, bank: f.bank.value }), 'Pesantren', 'Santri keluar dicatat', f.date.value]); })],
  ['[data-psn-cfg]', (x, e, { A }) => A(() => { const c = psnCfg(); psnModal('Tarif pesantren', `${psnNum('Syahriah per bulan', 'sy', c.syahriah)}${psnNum('Uang makan per bulan', 'meal', c.meal)}${psnNum('Uang pangkal standar', 'fee', c.entryFee)}${psnNum('Masa belajar standar (tahun)', 'years', c.years)}${psnNum('Batas belanja kantin per hari', 'lim', c.dailyLimit)}`, f => { saveCompany({ ...DB.company, psn: { syahriah: num(f.sy.value), meal: num(f.meal.value), entryFee: num(f.fee.value), years: num(f.years.value), dailyLimit: num(f.lim.value) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
  ['[data-msj-in]', (x, e, { W }) => W(() => psnModal('Penerimaan masjid', `${psnDate()}${field('Jenis *', `<select class="input" name="kind">${Object.entries(MSJ_IN).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${field('Dana *', '<select class="input" name="fund"><option value="free">Umum (tidak terikat)</option><option value="bld">Pembangunan (terikat)</option></select>')}${psnNum('Jumlah *', 'amount')}${field('Saksi 1', '<input class="input" name="w1">')}${field('Saksi 2', '<input class="input" name="w2">')}${field('Donatur', '<input class="input" name="donor" placeholder="opsional / hamba Allah">')}${psnBank()}`,
    f => [msjInOps({ date: f.date.value, kind: f.kind.value, fund: f.fund.value, amount: f.amount.value, witnesses: [f.w1.value, f.w2.value], donor: f.donor.value.trim(), bank: f.bank.value }), 'Masjid', 'Penerimaan dicatat', f.date.value]))],
  ['[data-msj-out]', (x, e, { W }) => W(() => psnModal('Pengeluaran masjid', `${psnDate()}${field('Jenis *', `<select class="input" name="kind">${Object.entries(MSJ_OUT).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${field('Keterangan *', '<input class="input" name="desc">')}${psnNum('Jumlah *', 'amount')}${field('Penerima', `<select class="input" name="vendorId">${options(DB.vendors.filter(v => v.active !== false), '', { blank: '—' })}</select>`)}${psnBank()}<p class="small span3">Dana umum ${money(msjFund('free'))} · dana pembangunan ${money(msjFund('bld'))}.</p>`,
    f => [msjOutOps({ date: f.date.value, kind: f.kind.value, desc: f.desc.value.trim(), amount: f.amount.value, vendorId: f.vendorId.value, bank: f.bank.value }), 'Masjid', 'Pengeluaran dicatat', f.date.value]))],
  ['[data-msj-cfg]', (x, e, { A }) => A(() => { const c = msjCfg(); psnModal('Proyek pembangunan', `${field('Nama proyek', `<input class="input" name="project" value="${esc(c.project)}">`)}${psnNum('Target dana', 'target', c.target)}`, f => { saveCompany({ ...DB.company, msj: { project: f.project.value.trim() || MSJ_DEF.project, target: num(f.target.value) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
);
