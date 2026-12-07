'use strict';
/* =========================================================
   Batch Z — Modul usaha khusus: hub + Koperasi Simpan Pinjam
   Akun khusus dibuat saat modul diaktifkan (tidak mengotori bagan akun perusahaan lain).
   ========================================================= */
const IND_MODS = {
  coop: ['Koperasi simpan pinjam', 'Anggota, simpanan pokok/wajib/sukarela, pinjaman anggota dengan angsuran, dan pembagian SHU.', '#/coop'],
  property: ['Tagihan properti', 'Kos, apartemen, ruko: penyewa per unit, tagihan bulanan otomatis, meteran listrik & air, deposit, okupansi.', '#/property'],
  donors: ['Donatur & kampanye', 'Untuk yayasan: donatur, kampanye penggalangan dana, tanda terima donasi, laporan per program dan retensi donatur.', '#/donors'],
};
const IND_ACCTS = {
  coop: [['1-1430', 'Piutang Pinjaman Anggota', 'oca', 'coop_loan'], ['2-2600', 'Simpanan Sukarela Anggota', 'ocl', 'coop_vol'], ['2-2650', 'SHU Bagian Anggota & Dana-dana', 'ocl', 'shu_payable'],
    ['3-3400', 'Simpanan Pokok', 'equity', 'coop_basic'], ['3-3410', 'Simpanan Wajib', 'equity', 'coop_mand'], ['3-3500', 'Cadangan Koperasi', 'equity', 'coop_reserve'], ['4-4400', 'Pendapatan Jasa Pinjaman', 'income', 'coop_int'], ['4-4410', 'Pendapatan Administrasi & Denda Pinjaman', 'income', 'coop_fee']],
  property: [['4-4310', 'Pendapatan Utilitas (Listrik & Air)', 'income', 'util_inc'], ['4-4320', 'Pendapatan Service Charge', 'income', 'svc_inc']],
  donors: [['4-4500', 'Pendapatan Donasi Tidak Terikat', 'income', 'don_free'], ['4-4510', 'Pendapatan Donasi Terikat Program', 'income', 'don_restr']],
};
const indOn = k => !!DB.company.industries?.[k];
function indAcctOps(k) {
  return (IND_ACCTS[k] || []).filter(([, , , sys]) => !sysAcct(sys)).map(([code, name, type, sys]) => {
    const clash = DB.accounts.find(a => a.code === code);
    return { coll: 'accounts', data: { id: 'a' + code.replace('-', '') + (clash ? '-' + uid().slice(-4) : ''), code: clash ? code + '.1' : code, name, type, sys, desc: 'Dibuat oleh modul ' + IND_MODS[k][0], active: true } };
  });
}
async function indEnable(k, on = true) {
  try {
    if (on) { const ops = indAcctOps(k); if (ops.length) await commitBatch(ops, 'Akun modul ' + IND_MODS[k][0]); }
    await saveCompany({ ...DB.company, industries: { ...(DB.company.industries || {}), [k]: on } });
    toast(on ? IND_MODS[k][0] + ' diaktifkan' : IND_MODS[k][0] + ' dinonaktifkan'); refresh();
  } catch (e) { toast(errMsg(e), 'err'); }
}
const indGate = k => indOn(k) ? '' : `<div class="empty">Modul ${IND_MODS[k][0]} belum aktif. ${can('admin') ? `<button class="btn primary" data-ind-on="${k}">Aktifkan</button>` : 'Minta admin mengaktifkannya di Usaha khusus.'}</div>`;
const IND_TABS = () => Object.entries(IND_MODS).filter(([k]) => indOn(k)).map(([, [l, , h]]) => [h, l]);
const indTabs = active => { const t = IND_TABS(); return t.length > 1 ? tabs([['#/industry', 'Semua modul'], ...t], active) : ''; };

function pageIndustry() {
  const admin = can('admin');
  return pageHead('Usaha Khusus', '', 'Modul tambahan untuk jenis usaha tertentu. Aktifkan yang Anda perlukan; akun pendukung dibuat otomatis saat diaktifkan.') + indTabs('#/industry') +
    `<div class="ind-grid">${Object.entries(IND_MODS).map(([k, [l, d, h]]) => `<div class="card ind-card ${indOn(k) ? 'on' : ''}"><h3>${l}</h3><p class="muted">${d}</p>
      <div class="actions">${indOn(k) ? `<a class="btn primary" href="${h}">Buka</a>${admin ? `<button class="btn ghost sm" data-ind-off="${k}">Nonaktifkan</button>` : ''}` : admin ? `<button class="btn primary" data-ind-on="${k}">Aktifkan</button>` : '<span class="muted small">Belum aktif</span>'}</div></div>`).join('')}</div>`;
}

/* ---------------- Koperasi ---------------- */
const COOP_KINDS = { basic: ['Simpanan pokok', 'coop_basic'], mand: ['Simpanan wajib', 'coop_mand'], vol: ['Simpanan sukarela', 'coop_vol'] };
const coopCfg = () => ({ basic: 100000, mand: 50000, shu: { reserve: 40, capital: 20, service: 25, board: 5, staff: 5, edu: 2.5, social: 2.5 }, ...(DB.company.coop || {}) });
const SHU_PARTS = { reserve: 'Cadangan koperasi', capital: 'Jasa modal anggota', service: 'Jasa usaha/transaksi anggota', board: 'Dana pengurus & pengawas', staff: 'Dana karyawan', edu: 'Dana pendidikan', social: 'Dana sosial' };
const coopNo = () => 'AGT-' + String(1 + DB.coopMembers.reduce((m, x) => Math.max(m, +(String(x.no).match(/(\d+)$/) || [0, 0])[1]), 0)).padStart(4, '0');
const coopLoanNo = () => 'PJA-' + (1001 + DB.coopLoans.reduce((m, x) => Math.max(m, +(String(x.number).match(/(\d+)$/) || [0, 1000])[1] - 1000), 0));
const coopMember = id => byId('coopMembers', id);
/* Saldo simpanan per anggota per jenis (dari baris jurnal bertanda memberId) */
function coopBalances(asOf = null, from = null) {
  const acc = Object.fromEntries(Object.entries(COOP_KINDS).map(([k, [, s]]) => [sysAcct(s)?.id, k]).filter(([a]) => a));
  const intA = sysAcct('coop_int')?.id, out = {};
  for (const j of DB.journals) {
    if ((asOf && j.date > asOf) || (from && j.date < from)) continue;
    for (const l of j.lines || []) {
      if (!l.memberId) continue;
      const o = out[l.memberId] ||= { basic: 0, mand: 0, vol: 0, int: 0 };
      if (acc[l.acct]) o[acc[l.acct]] += num(l.credit) - num(l.debit);
      else if (l.acct === intA) o.int += num(l.credit) - num(l.debit);
    }
  }
  return out;
}
function coopSchedule(L) {
  const P = rp0(L.amount), n = Math.max(1, Math.round(num(L.tenor))), out = [];
  const prinEach = rp0(P / n), int = L.method === 'declining' ? null : rp0(P * num(L.rate) / 100);
  let bal = P;
  for (let k = 1; k <= n; k++) {
    const prin = k === n ? bal : prinEach, i = int ?? rp0(bal * num(L.rate) / 100);
    bal = round2(bal - prin);
    out.push({ k, due: addMonthsKeep(L.date, k), prin, int: i, pay: prin + i, bal });
  }
  return out;
}
function coopLoanStatus(L, asOf = todayISO()) {
  const sch = coopSchedule(L), done = new Set(DB.journals.filter(j => j.coopLoanId === L.id).map(j => j.coopSeq));
  const paid = sch.filter(x => done.has(x.k)), late = sch.filter(x => !done.has(x.k) && x.due < asOf);
  return { sch, done, paid, late, next: sch.find(x => !done.has(x.k)), bal: round2(rp0(L.amount) - sum(paid, x => x.prin)), disbursed: done.has(0) };
}

function pageCoop(params) {
  const head = pageHead('Koperasi Simpan Pinjam', '', 'Simpanan pokok & wajib dicatat sebagai ekuitas, simpanan sukarela sebagai liabilitas, pinjaman anggota sebagai piutang dengan jasa pinjaman sebagai pendapatan; SHU dibagi sesuai persentase AD/ART.') + indTabs('#/coop');
  if (!indOn('coop')) return head + indGate('coop');
  const v = params.v || 'members', w = can('write');
  const seg = `<nav class="seg">${[['members', 'Anggota'], ['savings', 'Simpanan'], ['loans', 'Pinjaman'], ['shu', 'SHU'], ['cfg', 'Pengaturan']].map(([k, l]) => `<a href="#/coop?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  const bal = coopBalances(), act = DB.coopMembers.filter(m => m.status !== 'out'), loans = DB.coopLoans.filter(L => L.status !== 'closed').map(L => ({ L, s: coopLoanStatus(L) }));
  const kpi = `<div class="kpis row"><div class="kpi"><span>Anggota aktif</span><b>${act.length}</b></div>
    <div class="kpi"><span>Total simpanan</span><b>${money(sum(Object.values(bal), b => b.basic + b.mand + b.vol))}</b></div>
    <div class="kpi"><span>Pinjaman beredar</span><b>${money(sum(loans, x => x.s.bal))}</b></div>
    <div class="kpi ${loans.some(x => x.s.late.length) ? 'warn' : ''}"><span>Angsuran terlambat</span><b>${sum(loans, x => x.s.late.length)}</b></div></div>`;
  let body = '';
  if (v === 'members') {
    const q = (params.q || '').toLowerCase(), list = DB.coopMembers.filter(m => !q || (m.name + ' ' + m.no + ' ' + (m.nik || '')).toLowerCase().includes(q)).sort((a, b) => a.no.localeCompare(b.no));
    body = `<div class="actions">${w ? `<button class="btn primary" data-coop-mem>${icon('plus', 16)} Anggota baru</button>` : ''}<input class="input" placeholder="Cari nama / no. anggota / NIK" data-coop-q value="${esc(params.q || '')}" style="max-width:280px"></div>` +
      dataTable([{ h: 'No.', f: m => `<b>${esc(m.no)}</b>` }, { h: 'Nama', f: m => `<a href="#" data-coop-card="${m.id}">${esc(m.name)}</a><div class="muted small">${esc(m.nik ? 'NIK ' + m.nik : '')} ${esc(m.phone || '')}</div>` }, { h: 'Masuk', f: m => fmtDate(m.joinDate) },
        ...Object.entries(COOP_KINDS).map(([k, [l]]) => ({ h: l.replace('Simpanan ', ''), cls: 'num', f: m => money(bal[m.id]?.[k] || 0) })),
        { h: 'Pinjaman', cls: 'num', f: m => money(sum(loans.filter(x => x.L.memberId === m.id), x => x.s.bal)) },
        { h: 'Status', f: m => m.status === 'out' ? `<span class="pill st-closed">Keluar ${fmtDate(m.outDate)}</span>` : '<span class="pill st-paid">Aktif</span>' },
        { h: '', cls: 'right', f: m => w && m.status !== 'out' ? `<button class="btn sm link" data-coop-sav="${m.id}">Setor/tarik</button><button class="btn sm link" data-coop-mem="${m.id}">Ubah</button><button class="btn sm link danger-text" data-coop-out="${m.id}">Keluar</button>` : '' }],
        list, { empty: 'Belum ada anggota.' });
  } else if (v === 'savings') {
    const M = params.m || ym(todayISO()), paid = new Set(DB.journals.filter(j => j.coopMonth === M && j.coopKind === 'mand').map(j => j.memberId));
    const unpaid = act.filter(m => !paid.has(m.id) && m.joinDate.slice(0, 7) <= M);
    body = `<form class="actions" data-coop-mf onsubmit="return false"><label class="field"><span>Bulan simpanan wajib</span><input class="input" type="month" name="m" value="${M}"></label>
      ${w && unpaid.length ? `<label class="field"><span>Diterima di</span>${acctSel('acct', firstBank(), a => a.type === 'bank')}</label><button class="btn primary" data-coop-bulk="${M}">Catat simpanan wajib ${unpaid.length} anggota (${money(unpaid.length * coopCfg().mand)})</button>` : ''}</form>` +
      `<p class="muted small">${paid.size} anggota sudah membayar simpanan wajib ${MONTHS[+M.slice(5) - 1]} ${M.slice(0, 4)}; ${unpaid.length} belum.</p>` +
      dataTable([{ h: 'Tanggal', f: j => fmtDate(j.date) }, { h: 'Anggota', f: j => esc(coopMember(j.memberId)?.name || '—') }, { h: 'Jenis', f: j => esc(COOP_KINDS[j.coopKind]?.[0] || j.coopKind || '') }, { h: 'Keterangan', f: j => esc(j.memo) },
        { h: 'Jumlah', cls: 'num', f: j => { const l = j.lines.find(x => x.memberId); return money(num(l?.credit) - num(l?.debit)); } }],
        DB.journals.filter(j => j.coopKind && j.date.slice(0, 7) === M).sort((a, b) => b.date.localeCompare(a.date)), { empty: 'Tidak ada transaksi simpanan bulan ini.' });
  } else if (v === 'loans') {
    body = `<div class="actions">${w ? `<button class="btn primary" data-coop-loan>${icon('plus', 16)} Pinjaman anggota</button>` : ''}</div>` +
      dataTable([{ h: 'No.', f: x => `<b>${esc(x.L.number)}</b>` }, { h: 'Anggota', f: x => esc(coopMember(x.L.memberId)?.name || '—') }, { h: 'Tanggal', f: x => fmtDate(x.L.date) },
        { h: 'Pokok', cls: 'num', f: x => money(x.L.amount) }, { h: 'Jasa', f: x => `${_nf.format(num(x.L.rate))}%/bln ${x.L.method === 'declining' ? 'menurun' : 'flat'} · ${x.L.tenor} bln` },
        { h: 'Angsuran', f: x => `${x.s.paid.length}/${x.s.sch.length}${x.s.next ? `<div class="muted small">berikut ${fmtDate(x.s.next.due)}: ${money(x.s.next.pay)}</div>` : ''}` },
        { h: 'Sisa pokok', cls: 'num', f: x => money(x.s.bal) }, { h: 'Status', f: x => x.s.late.length ? `<span class="pill st-overdue">Terlambat ${x.s.late.length}</span>` : x.s.bal <= 0 ? '<span class="pill st-paid">Lunas</span>' : '<span class="pill st-open">Berjalan</span>' },
        { h: '', cls: 'right', f: x => `<button class="btn sm link" data-coop-sch="${x.L.id}">Jadwal</button>${w && x.s.next ? `<button class="btn sm link" data-coop-pay="${x.L.id}">Bayar angsuran</button>` : ''}` }],
        DB.coopLoans.map(L => ({ L, s: coopLoanStatus(L) })).sort((a, b) => b.L.date.localeCompare(a.L.date)), { empty: 'Belum ada pinjaman anggota.' });
  } else if (v === 'shu') body = coopShuView(+(params.y || +todayISO().slice(0, 4) - 1), w);
  else body = coopCfgView();
  return head + seg + kpi + body;
}

function coopShu(year) {
  const cfg = coopCfg(), from = `${year}-01-01`, to = `${year}-12-31`, shu = rp0(plSummary(from, to).net);
  const parts = Object.fromEntries(Object.keys(SHU_PARTS).map(k => [k, rp0(shu * num(cfg.shu[k]) / 100)]));
  const bal = coopBalances(to), svc = coopBalances(to, from), mems = DB.coopMembers.filter(m => m.joinDate <= to && (m.status !== 'out' || m.outDate > to));
  const sales = cid => cid ? sum([...DB.invoices, ...DB.salesReceipts].filter(d => d.customerId === cid && d.date >= from && d.date <= to), d => salesTotals(d).dpp * fx(d)) : 0;
  const rows = mems.map(m => ({ m, cap: Math.max(0, (bal[m.id]?.basic || 0) + (bal[m.id]?.mand || 0)), tx: Math.max(0, (svc[m.id]?.int || 0) + sales(m.customerId)) }));
  const tc = sum(rows, r => r.cap), tt = sum(rows, r => r.tx);
  for (const r of rows) { r.jm = tc ? rp0(parts.capital * r.cap / tc) : 0; r.ju = tt ? rp0(parts.service * r.tx / tt) : 0; r.total = r.jm + r.ju; }
  const posted = DB.journals.find(j => j.coopShuYear === year);
  return { year, shu, parts, rows, tc, tt, posted, cfg };
}
function coopShuView(year, w) {
  const S = coopShu(year);
  const yearSel = `<form class="actions" data-coop-yf onsubmit="return false"><label class="field"><span>Tahun buku</span><select class="input" name="y">${[0, 1, 2, 3].map(i => +todayISO().slice(0, 4) - i).map(y => `<option ${y === year ? 'selected' : ''}>${y}</option>`).join('')}</select></label>
    ${S.posted ? `<span class="pill st-paid">Sudah dibukukan ${esc(S.posted.number)}</span>${w ? `<button class="btn sm" data-coop-shuvol="${year}">Pindahkan SHU anggota ke simpanan sukarela</button>` : ''}` : w && S.shu > 0 ? `<button class="btn primary" data-coop-shupost="${year}">Bukukan pembagian SHU</button>` : ''}
    <button class="btn sm ghost" data-coop-shucsv="${year}">${icon('download', 14)} CSV</button></form>`;
  return yearSel + `<div class="grid g2"><div class="card"><h3>SHU ${year}: ${money(S.shu)}</h3>${S.shu <= 0 ? '<p class="muted">Tidak ada SHU positif untuk dibagi.</p>' : `<table class="mini">${Object.entries(SHU_PARTS).map(([k, l]) => `<tr><td>${l}</td><td class="num">${_nf.format(num(S.cfg.shu[k]))}%</td><td class="num">${money(S.parts[k])}</td></tr>`).join('')}</table>`}</div>
    <div class="card"><h3>Dasar pembagian</h3><p>Jasa modal dibagi menurut saldo simpanan pokok + wajib per 31 Desember (total ${money(S.tc)}).</p><p>Jasa usaha dibagi menurut jasa pinjaman yang dibayar anggota${DB.coopMembers.some(m => m.customerId) ? ' ditambah pembelian anggota (pelanggan tertaut)' : ''} selama tahun itu (total ${money(S.tt)}).</p><p class="muted small">Persentase diatur di tab Pengaturan sesuai AD/ART dan keputusan Rapat Anggota Tahunan.</p></div></div>` +
    dataTable([{ h: 'No.', f: r => esc(r.m.no) }, { h: 'Anggota', f: r => esc(r.m.name) }, { h: 'Simpanan pokok+wajib', cls: 'num', f: r => money(r.cap) }, { h: 'Jasa modal', cls: 'num', f: r => money(r.jm) },
      { h: 'Transaksi', cls: 'num', f: r => money(r.tx) }, { h: 'Jasa usaha', cls: 'num', f: r => money(r.ju) }, { h: 'SHU diterima', cls: 'num', f: r => `<b>${money(r.total)}</b>` }], S.rows,
      { foot: S.rows.length ? `<tr><th colspan="2">Total</th><th class="num">${money(S.tc)}</th><th class="num">${money(sum(S.rows, r => r.jm))}</th><th class="num">${money(S.tt)}</th><th class="num">${money(sum(S.rows, r => r.ju))}</th><th class="num">${money(sum(S.rows, r => r.total))}</th></tr>` : '' });
}
function coopShuOps(year, date) {
  const S = coopShu(year), now = new Date().toISOString(), pay = sysAcct('shu_payable').id;
  const memTot = sum(S.rows, r => r.total), funds = ['board', 'staff', 'edu', 'social'];
  const rounding = round2(S.parts.capital + S.parts.service - memTot);
  const lines = [{ acct: sysAcct('retained').id, debit: S.shu, credit: 0, desc: `Pembagian SHU ${year}` }, { acct: sysAcct('coop_reserve').id, debit: 0, credit: S.parts.reserve + rounding, desc: 'Cadangan koperasi' + (rounding ? ' (termasuk pembulatan)' : '') },
    ...funds.filter(k => S.parts[k]).map(k => ({ acct: pay, debit: 0, credit: S.parts[k], desc: SHU_PARTS[k] })),
    ...S.rows.filter(r => r.total).map(r => ({ acct: pay, debit: 0, credit: r.total, desc: `SHU ${year} ${r.m.no} ${r.m.name}`, memberShu: r.m.id }))];
  const diff = round2(S.shu - sum(lines.slice(1), l => l.credit)); if (diff) lines[1].credit = round2(lines[1].credit + diff);
  return { S, op: { coll: 'journals', data: { id: uid(), number: nextNumber('journal'), date, memo: `Pembagian SHU tahun buku ${year} (keputusan RAT)`, coopShuYear: year, created: now, lines } } };
}
function coopCfgView() {
  const c = coopCfg(), tot = sum(Object.keys(SHU_PARTS), k => num(c.shu[k]));
  return `<form class="card" data-coop-cfg onsubmit="return false"><h3>Simpanan</h3><div class="grid g2">${field('Simpanan pokok (sekali saat masuk)', `<input class="input num" type="number" name="basic" value="${c.basic}">`)}${field('Simpanan wajib per bulan', `<input class="input num" type="number" name="mand" value="${c.mand}">`)}</div>
    <h3>Pembagian SHU (%)</h3><div class="grid g2">${Object.entries(SHU_PARTS).map(([k, l]) => field(l, `<input class="input num" type="number" step="any" name="shu_${k}" value="${c.shu[k]}">`)).join('')}</div>
    <p class="${Math.abs(tot - 100) > 0.001 ? 'neg' : 'muted'} small">Jumlah: ${_nf.format(tot)}% (harus 100%).</p>${can('admin') ? '<button class="btn primary" data-coop-cfgsave>Simpan</button>' : ''}</form>`;
}

function openCoopMember(id) {
  const m = id ? coopMember(id) : null, c = coopCfg();
  const md = openModal({ title: m ? 'Ubah anggota' : 'Anggota baru', body: `<form data-cm-f class="grid g2">
    ${field('Nama *', `<input class="input" name="name" value="${esc(m?.name || '')}">`)}${field('NIK', `<input class="input" name="nik" maxlength="16" value="${esc(m?.nik || '')}">`)}
    ${field('Telepon', `<input class="input" name="phone" value="${esc(m?.phone || '')}">`)}${field('Tanggal masuk', `<input class="input" type="date" name="joinDate" value="${m?.joinDate || todayISO()}">`)}
    ${field('Alamat', `<input class="input" name="address" value="${esc(m?.address || '')}">`, 'span2')}
    ${field('Tautkan ke pelanggan (untuk jasa usaha dari pembelian)', `<select class="input" name="customerId">${options(DB.customers, m?.customerId || '', { blank: '— tidak —' })}</select>`, 'span2')}
    ${m ? '' : `${field('Simpanan pokok dibayar', `<input class="input num" type="number" name="basic" value="${c.basic}">`)}${field('Diterima di', acctSel('acct', firstBank(), a => a.type === 'bank'))}`}</form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-cm-ok>Simpan</button>' });
  const f = $('[data-cm-f]', md.el);
  $('[data-cm-ok]', md.el).onclick = async () => {
    const d = { ...(m || { id: uid(), no: coopNo(), status: 'active', created: new Date().toISOString() }), name: f.name.value.trim(), nik: f.nik.value.trim(), phone: f.phone.value.trim(), joinDate: f.joinDate.value, address: f.address.value.trim(), customerId: f.customerId.value };
    if (!d.name) return toast('Isi nama anggota', 'err');
    if (d.nik && !/^\d{16}$/.test(d.nik)) return toast('NIK harus 16 digit', 'err');
    const ops = [{ coll: 'coopMembers', data: d }];
    if (!m && rp0(f.basic.value) > 0) ops.push(coopSavOp(d, 'basic', rp0(f.basic.value), d.joinDate, f.acct.value));
    try { await commitBatch(ops, m ? 'Ubah anggota' : 'Anggota baru ' + d.no); toast(m ? 'Anggota diperbarui' : `Anggota ${d.no} ditambahkan`); md.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function coopSavOp(m, kind, amount, date, acct, { month = '', withdraw = false, memo = '', alloc = null } = {}) {
  const s = sysAcct(COOP_KINDS[kind][1]).id, a = Math.abs(rp0(amount)), lbl = COOP_KINDS[kind][0];
  return { coll: 'journals', data: { id: uid(), number: alloc ? alloc('journal') : nextNumber('journal'), date, memo: memo || `${withdraw ? 'Penarikan' : 'Setoran'} ${lbl.toLowerCase()}${month ? ' ' + MONTHS[+month.slice(5) - 1] + ' ' + month.slice(0, 4) : ''} — ${m.no} ${m.name}`, memberId: m.id, coopKind: kind, coopMonth: month || undefined, created: new Date().toISOString(),
    lines: withdraw ? [{ acct: s, debit: a, credit: 0, desc: lbl, memberId: m.id }, { acct, debit: 0, credit: a, desc: 'Penarikan ' + m.no }] : [{ acct, debit: a, credit: 0, desc: lbl + ' ' + m.no }, { acct: s, debit: 0, credit: a, desc: lbl, memberId: m.id }] } };
}
function openCoopSaving(id) {
  const m = coopMember(id); if (!m) return;
  const b = coopBalances()[m.id] || { basic: 0, mand: 0, vol: 0 };
  const md = openModal({ title: 'Simpanan ' + esc(m.name), body: `<form data-cs-f class="grid g2">
    ${field('Transaksi', `<select class="input" name="dir"><option value="in">Setoran</option><option value="out">Penarikan (sukarela)</option></select>`)}${field('Jenis', `<select class="input" name="kind">${Object.entries(COOP_KINDS).map(([k, [l]]) => `<option value="${k}" ${k === 'vol' ? 'selected' : ''}>${l} (saldo ${money(b[k])})</option>`).join('')}</select>`)}
    ${field('Jumlah', `<input class="input num" type="number" name="amount">`)}${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}
    ${field('Rekening', acctSel('acct', firstBank(), a => a.type === 'bank'))}${field('Bulan (untuk simpanan wajib)', `<input class="input" type="month" name="month" value="${ym(todayISO())}">`)}</form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-cs-ok>Catat</button>' });
  const f = $('[data-cs-f]', md.el);
  $('[data-cs-ok]', md.el).onclick = async () => {
    const out = f.dir.value === 'out', kind = f.kind.value, amt = rp0(f.amount.value);
    if (!(amt > 0)) return toast('Isi jumlah', 'err');
    if (out && kind !== 'vol') return toast('Simpanan pokok & wajib hanya dapat diambil saat anggota keluar', 'err');
    if (out && amt > b.vol) return toast('Melebihi saldo simpanan sukarela', 'err');
    if (!await closeGuard([f.date.value])) return;
    try { await commitBatch([coopSavOp(m, kind, amt, f.date.value, f.acct.value, { withdraw: out, month: kind === 'mand' ? f.month.value : '' })], 'Simpanan anggota'); toast('Dicatat'); md.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function coopCard(id) {
  const m = coopMember(id); if (!m) return;
  const rows = [], run = { basic: 0, mand: 0, vol: 0 }, acc = Object.fromEntries(Object.entries(COOP_KINDS).map(([k, [, s]]) => [sysAcct(s)?.id, k]));
  for (const j of DB.journals.filter(j => j.lines?.some(l => l.memberId === m.id && acc[l.acct])).sort((a, b) => a.date.localeCompare(b.date) || String(a.number).localeCompare(String(b.number))))
    for (const l of j.lines.filter(l => l.memberId === m.id && acc[l.acct])) { const k = acc[l.acct], v = num(l.credit) - num(l.debit); run[k] += v; rows.push({ date: j.date, memo: j.memo, k, v, ...run }); }
  const loans = DB.coopLoans.filter(L => L.memberId === m.id).map(L => ({ L, s: coopLoanStatus(L) }));
  const md = openModal({ title: 'Kartu anggota', size: 'xl', cls: 'printable', body: `<div class="print-doc"><h2>${esc(DB.company.name)}</h2><h3>Kartu Simpanan Anggota</h3>
    <p><b>${esc(m.no)} · ${esc(m.name)}</b>${m.nik ? ' · NIK ' + esc(m.nik) : ''}<br>Masuk ${fmtDate(m.joinDate)}${m.address ? ' · ' + esc(m.address) : ''}</p>
    <table class="mini"><tr><th>Tanggal</th><th>Keterangan</th><th class="num">Pokok</th><th class="num">Wajib</th><th class="num">Sukarela</th><th class="num">Jumlah</th></tr>
    ${rows.map(r => `<tr><td>${fmtDate(r.date)}</td><td>${esc(r.memo)}</td><td class="num">${_nf.format(r.basic)}</td><td class="num">${_nf.format(r.mand)}</td><td class="num">${_nf.format(r.vol)}</td><td class="num">${_nf.format(r.v)}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Belum ada transaksi.</td></tr>'}
    <tr><th colspan="2">Saldo</th><th class="num">${money(run.basic)}</th><th class="num">${money(run.mand)}</th><th class="num">${money(run.vol)}</th><th class="num">${money(run.basic + run.mand + run.vol)}</th></tr></table>
    ${loans.length ? `<h3>Pinjaman</h3><table class="mini"><tr><th>No.</th><th>Tanggal</th><th class="num">Pokok</th><th>Angsuran</th><th class="num">Sisa</th></tr>${loans.map(x => `<tr><td>${esc(x.L.number)}</td><td>${fmtDate(x.L.date)}</td><td class="num">${money(x.L.amount)}</td><td>${x.s.paid.length}/${x.s.sch.length}</td><td class="num">${money(x.s.bal)}</td></tr>`).join('')}</table>` : ''}</div>`,
    footer: `<button class="btn" data-close>Tutup</button><button class="btn primary" data-print>${icon('print', 16)} Cetak</button>` });
  $('[data-print]', md.el).onclick = () => window.print();
}
async function coopExit(id) {
  const m = coopMember(id); if (!m) return;
  const b = coopBalances()[m.id] || { basic: 0, mand: 0, vol: 0 }, open = DB.coopLoans.filter(L => L.memberId === m.id).map(L => coopLoanStatus(L)).filter(s => s.bal > 0);
  if (open.length) return toast('Anggota masih memiliki pinjaman berjalan; lunasi dulu', 'err');
  const tot = b.basic + b.mand + b.vol;
  if (!await confirmDialog(`${esc(m.name)} keluar dari keanggotaan. Seluruh simpanan ${money(tot)} (pokok ${money(b.basic)}, wajib ${money(b.mand)}, sukarela ${money(b.vol)}) dikembalikan dari rekening utama.`, { okText: 'Proses keluar', danger: true })) return;
  const date = todayISO(), acct = firstBank(), ops = [], alloc = numberAllocator();
  for (const k of Object.keys(COOP_KINDS)) if (b[k] > 0) ops.push(coopSavOp(m, k, b[k], date, acct, { withdraw: true, alloc, memo: `Pengembalian ${COOP_KINDS[k][0].toLowerCase()} — anggota keluar ${m.no} ${m.name}` }));
  ops.push({ coll: 'coopMembers', data: { ...m, status: 'out', outDate: date } });
  try { await commitBatch(ops, 'Anggota keluar ' + m.no); toast('Anggota keluar; simpanan dikembalikan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
}
function openCoopLoan() {
  const act = DB.coopMembers.filter(m => m.status !== 'out');
  if (!act.length) return toast('Tambahkan anggota terlebih dahulu', 'err');
  const md = openModal({ title: 'Pinjaman anggota', body: `<form data-cl-f class="grid g2">
    ${field('Anggota *', `<select class="input" name="memberId">${options(act, '', { label: m => m.no + ' · ' + m.name })}</select>`)}${field('Tanggal cair', `<input class="input" type="date" name="date" value="${todayISO()}">`)}
    ${field('Pokok pinjaman', `<input class="input num" type="number" name="amount">`)}${field('Tenor (bulan)', `<input class="input num" type="number" name="tenor" value="12">`)}
    ${field('Jasa % per bulan', `<input class="input num" type="number" step="any" name="rate" value="1.5">`)}${field('Perhitungan jasa', `<select class="input" name="method"><option value="flat">Flat dari pokok awal</option><option value="declining">Menurun dari sisa pokok</option></select>`)}
    ${field('Biaya administrasi (dipotong saat cair)', `<input class="input num" type="number" name="fee" value="0">`)}${field('Dicairkan dari', acctSel('acct', firstBank(), a => a.type === 'bank'))}
    <div class="span2" data-cl-sum></div></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-cl-ok>Cairkan</button>' });
  const f = $('[data-cl-f]', md.el), box = $('[data-cl-sum]', md.el);
  const read = () => ({ memberId: f.memberId.value, date: f.date.value, amount: rp0(f.amount.value), tenor: Math.max(1, Math.round(num(f.tenor.value))), rate: num(f.rate.value), method: f.method.value, fee: rp0(f.fee.value), acct: f.acct.value });
  f.oninput = f.onchange = () => { const L = read(); if (!(L.amount > 0)) { box.innerHTML = ''; return; } const s = coopSchedule(L); box.innerHTML = `Angsuran pertama ${money(s[0].pay)} · total jasa ${money(sum(s, x => x.int))} · diterima anggota ${money(L.amount - L.fee)}`; };
  $('[data-cl-ok]', md.el).onclick = async () => {
    const L = { id: uid(), number: coopLoanNo(), ...read(), status: 'active', created: new Date().toISOString() };
    if (!(L.amount > 0)) return toast('Isi pokok pinjaman', 'err');
    if (!await closeGuard([L.date])) return;
    const m = coopMember(L.memberId);
    const j = { id: uid(), number: nextNumber('journal'), date: L.date, memo: `Pencairan pinjaman ${L.number} — ${m.no} ${m.name}`, coopLoanId: L.id, coopSeq: 0, created: L.created, lines: [
      { acct: sysAcct('coop_loan').id, debit: L.amount, credit: 0, desc: 'Pinjaman ' + L.number, memberId: m.id }, { acct: L.acct, debit: 0, credit: L.amount - L.fee, desc: 'Pencairan ' + L.number },
      ...(L.fee ? [{ acct: sysAcct('coop_fee').id, debit: 0, credit: L.fee, desc: 'Biaya administrasi ' + L.number, memberId: m.id }] : [])] };
    try { await commitBatch([{ coll: 'coopLoans', data: L }, { coll: 'journals', data: j }], 'Pinjaman anggota'); toast(`Pinjaman ${L.number} dicairkan`); md.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function coopPayOp(L, x, date, acct, fine = 0) {
  const m = coopMember(L.memberId);
  return { coll: 'journals', data: { id: uid(), number: nextNumber('journal'), date, memo: `Angsuran ke-${x.k} ${L.number} — ${m?.no} ${m?.name}`, coopLoanId: L.id, coopSeq: x.k, created: new Date().toISOString(), lines: [
    { acct, debit: x.pay + fine, credit: 0, desc: `Angsuran ke-${x.k}` }, { acct: sysAcct('coop_loan').id, debit: 0, credit: x.prin, desc: 'Pokok', memberId: L.memberId },
    { acct: sysAcct('coop_int').id, debit: 0, credit: x.int, desc: 'Jasa pinjaman', memberId: L.memberId }, ...(fine ? [{ acct: sysAcct('coop_fee').id, debit: 0, credit: fine, desc: 'Denda keterlambatan', memberId: L.memberId }] : [])].filter(l => l.debit || l.credit) } };
}
function openCoopPay(id) {
  const L = byId('coopLoans', id); if (!L) return;
  const s = coopLoanStatus(L), x = s.next; if (!x) return;
  const md = openModal({ title: `Angsuran ke-${x.k} ${esc(L.number)}`, body: `<form data-cp-f class="grid g2"><p class="span2">Pokok ${money(x.prin)} + jasa ${money(x.int)} = <b>${money(x.pay)}</b> (jatuh tempo ${fmtDate(x.due)})</p>
    ${field('Tanggal bayar', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Diterima di', acctSel('acct', firstBank(), a => a.type === 'bank'))}${field('Denda', `<input class="input num" type="number" name="fine" value="0">`)}</form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-cp-ok>Catat</button>' });
  const f = $('[data-cp-f]', md.el);
  $('[data-cp-ok]', md.el).onclick = async () => {
    if (!await closeGuard([f.date.value])) return;
    try { await commitBatch([coopPayOp(L, x, f.date.value, f.acct.value, rp0(f.fine.value))], 'Angsuran ' + L.number); toast('Angsuran dicatat'); md.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function coopSchModal(id) {
  const L = byId('coopLoans', id); if (!L) return;
  const s = coopLoanStatus(L);
  openModal({ title: 'Jadwal ' + esc(L.number), body: dataTable([{ h: 'Ke', f: x => x.k }, { h: 'Jatuh tempo', f: x => fmtDate(x.due) }, { h: 'Pokok', cls: 'num', f: x => money(x.prin) }, { h: 'Jasa', cls: 'num', f: x => money(x.int) }, { h: 'Angsuran', cls: 'num', f: x => money(x.pay) }, { h: 'Sisa', cls: 'num', f: x => money(x.bal) },
    { h: '', f: x => s.done.has(x.k) ? '<span class="pill st-paid">Dibayar</span>' : x.due < todayISO() ? '<span class="pill st-overdue">Terlambat</span>' : '' }], s.sch), footer: '<button class="btn" data-close>Tutup</button>' });
}

/* ---------- Rute, tab, klik ---------- */
CLICK_EXT.push(
  ['[data-ind-on]', (x, e, { W }) => W(() => indEnable(x.dataset.indOn, true))],
  ['[data-ind-off]', (x, e, { W }) => W(async () => { if (await confirmDialog('Nonaktifkan modul ini? Data dan akunnya tetap tersimpan.', { okText: 'Nonaktifkan' })) return indEnable(x.dataset.indOff, false); })],
  ['[data-coop-mem]', (x, e, { W }) => W(() => openCoopMember(x.dataset.coopMem || null))], ['[data-coop-sav]', (x, e, { W }) => W(() => openCoopSaving(x.dataset.coopSav))],
  ['[data-coop-card]', (x, e) => { e.preventDefault(); coopCard(x.dataset.coopCard); }], ['[data-coop-out]', (x, e, { W }) => W(() => coopExit(x.dataset.coopOut))],
  ['[data-coop-loan]', (x, e, { W }) => W(() => openCoopLoan())], ['[data-coop-pay]', (x, e, { W }) => W(() => openCoopPay(x.dataset.coopPay))], ['[data-coop-sch]', x => coopSchModal(x.dataset.coopSch)],
  ['[data-coop-bulk]', (x, e, { W }) => W(async () => {
    const M = x.dataset.coopBulk, f = $('[data-coop-mf]'), acct = f.acct.value, c = coopCfg(), date = M === ym(todayISO()) ? todayISO() : monthEnd(M + '-01');
    const paid = new Set(DB.journals.filter(j => j.coopMonth === M && j.coopKind === 'mand').map(j => j.memberId));
    const list = DB.coopMembers.filter(m => m.status !== 'out' && !paid.has(m.id) && m.joinDate.slice(0, 7) <= M);
    if (!await confirmDialog(`Catat simpanan wajib ${MONTHS[+M.slice(5) - 1]} ${M.slice(0, 4)} untuk ${list.length} anggota @ ${money(c.mand)}?`, { okText: 'Catat' })) return;
    if (!await closeGuard([date])) return;
    const alloc = numberAllocator();
    const ops = list.map(m => coopSavOp(m, 'mand', c.mand, date, acct, { month: M, alloc }));
    try { await commitBatch(ops, 'Simpanan wajib ' + M); toast(`${ops.length} setoran dicatat`); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  })],
  ['[data-coop-shupost]', (x, e, { W }) => W(async () => {
    const y = +x.dataset.coopShupost, date = await promptDialog('Tanggal pembukuan (tanggal keputusan RAT):', { title: 'Bukukan SHU ' + y, type: 'date', value: todayISO() > `${y + 1}-03-31` ? todayISO() : `${y + 1}-03-31`, okText: 'Bukukan' });
    if (!date) return; if (!await closeGuard([date])) return;
    const { op } = coopShuOps(y, date);
    try { await commitBatch([op], 'Pembagian SHU ' + y); toast('Pembagian SHU dibukukan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  })],
  ['[data-coop-shuvol]', (x, e, { W }) => W(async () => {
    const y = +x.dataset.coopShuvol, S = coopShu(y), pay = sysAcct('shu_payable').id, vol = sysAcct('coop_vol').id, date = todayISO();
    if (DB.journals.some(j => j.coopShuVolYear === y)) return toast('SHU anggota tahun ini sudah dipindahkan', 'err');
    if (!await confirmDialog(`Pindahkan SHU bagian anggota (${money(sum(S.rows, r => r.total))}) ke simpanan sukarela masing-masing?`, { okText: 'Pindahkan' })) return;
    const lines = S.rows.filter(r => r.total).flatMap(r => [{ acct: pay, debit: r.total, credit: 0, desc: `SHU ${y} ${r.m.no}` }, { acct: vol, debit: 0, credit: r.total, desc: `SHU ${y} ke simpanan sukarela`, memberId: r.m.id }]);
    try { await commitBatch([{ coll: 'journals', data: { id: uid(), number: nextNumber('journal'), date, memo: `SHU ${y} anggota dipindahkan ke simpanan sukarela`, coopShuVolYear: y, created: new Date().toISOString(), lines } }], 'SHU ke simpanan'); toast('SHU dipindahkan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  })],
  ['[data-coop-shucsv]', x => { const S = coopShu(+x.dataset.coopShucsv); download(`shu-${S.year}.csv`, '﻿' + toCSV([['No', 'Nama', 'Simpanan pokok+wajib', 'Jasa modal', 'Transaksi', 'Jasa usaha', 'SHU'], ...S.rows.map(r => [r.m.no, r.m.name, r.cap, r.jm, r.tx, r.ju, r.total])]), 'text/csv'); }],
  ['[data-coop-cfgsave]', (x, e, { W }) => W(async () => { const f = $('[data-coop-cfg]'); const shu = Object.fromEntries(Object.keys(SHU_PARTS).map(k => [k, num(f['shu_' + k].value)]));
    if (Math.abs(sum(Object.values(shu), v => v) - 100) > 0.001) return toast('Jumlah persentase SHU harus 100%', 'err');
    try { await saveCompany({ ...DB.company, coop: { basic: rp0(f.basic.value), mand: rp0(f.mand.value), shu } }); toast('Pengaturan koperasi disimpan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
);
document.addEventListener('change', e => {
  const t = e.target; if (!t.matches) return;
  if (t.matches('[data-coop-mf] [name=m]')) setQuery({ m: t.value });
  else if (t.matches('[data-coop-yf] [name=y]')) setQuery({ y: t.value });
});
document.addEventListener('input', e => { const t = e.target; if (t.matches && t.matches('[data-coop-q]')) { const q = t.value.toLowerCase(); $$('#main tbody tr').forEach(r => { r.hidden = !!q && !r.textContent.toLowerCase().includes(q); }); } });
{ const prev = typeof extraTodos === 'function' ? extraTodos : () => [];
  extraTodos = function () {
    const items = prev();
    if (indOn('coop')) { const late = sum(DB.coopLoans.filter(L => L.status !== 'closed'), L => coopLoanStatus(L).late.length); if (late) items.push(`${icon('bank', 16)} <span><b>${late} angsuran pinjaman anggota</b> terlambat</span><a class="btn sm" href="#/coop?v=loans">Lihat</a>`); }
    return items;
  };
}
