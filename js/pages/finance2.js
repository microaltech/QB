'use strict';
/* =========================================================
   Rasio keuangan, kas kecil (imprest), kasbon karyawan yang
   dipotong dari gaji, bank feed, grup & laporan konsolidasi
   ========================================================= */

/* ---------- Rasio keuangan ---------- */
function finFigures(from, to) {
  const cls = {}; for (const t of ACCOUNT_TYPES) cls[t.key] = t.cls;
  const bs = {}, pl = {};
  for (const p of ledger()) {
    const a = getAcct(p.acct); if (!a) continue;
    const v = p.dr - p.cr, c = cls[a.type];
    if (p.date <= to && ['asset', 'liability', 'equity'].includes(c)) bs[a.type] = (bs[a.type] || 0) + v;
    if (p.date >= from && p.date <= to && ['income', 'expense'].includes(c)) pl[a.type] = (pl[a.type] || 0) + v;
    if (p.date <= to && ['income', 'expense'].includes(c)) bs._earn = (bs._earn || 0) + v;
  }
  const g = k => bs[k] || 0, cur = g('bank') + g('ar') + g('oca') + g('inventory');
  const curL = -(g('ap') + g('cc') + g('ocl')), liab = curL - g('ltl'), equity = -(g('equity') + (bs._earn || 0));
  const assets = cur + g('fa') + g('oa');
  const sales = -(pl.income || 0), oi = -(pl.oi || 0), cogs = pl.cogs || 0, exp = (pl.expense || 0) + (pl.oe || 0);
  const net = sales + oi - cogs - exp, days = Math.max(1, Math.round((parseISO(to) - parseISO(from)) / 86400000) + 1);
  const purchases = sum(DB.bills.filter(b => b.date >= from && b.date <= to), b => purchaseTotals(b).total * fx(b)) + sum(DB.expenses.filter(b => b.date >= from && b.date <= to), b => purchaseTotal(b) * fx(b));
  return { cash: g('bank'), ar: g('ar'), inv: g('inventory'), cur, curL, liab, equity, assets, sales, cogs, exp, net, days, ap: -g('ap'), purchases };
}
function ratioRows(F) {
  const d = (a, b) => b ? a / b : null;
  const R = [
    ['Likuiditas', null],
    ['Rasio lancar', d(F.cur, F.curL), 'x', 'Aset lancar ÷ liabilitas lancar. Di atas 1,5 umumnya sehat.', v => v >= 1.5 ? 'ok' : v >= 1 ? 'warn' : 'bad'],
    ['Rasio cepat (quick ratio)', d(F.cur - F.inv, F.curL), 'x', '(Aset lancar − persediaan) ÷ liabilitas lancar.', v => v >= 1 ? 'ok' : v >= 0.7 ? 'warn' : 'bad'],
    ['Rasio kas', d(F.cash, F.curL), 'x', 'Kas & bank ÷ liabilitas lancar.', v => v >= 0.5 ? 'ok' : v >= 0.2 ? 'warn' : 'bad'],
    ['Solvabilitas', null],
    ['Utang terhadap ekuitas (DER)', d(F.liab, F.equity), 'x', 'Total liabilitas ÷ ekuitas. Makin kecil makin rendah risiko.', v => v <= 1 ? 'ok' : v <= 2 ? 'warn' : 'bad'],
    ['Utang terhadap aset', d(F.liab, F.assets), '%', 'Bagian aset yang dibiayai utang.', v => v <= 0.5 ? 'ok' : v <= 0.7 ? 'warn' : 'bad'],
    ['Profitabilitas', null],
    ['Margin laba kotor', d(F.sales - F.cogs, F.sales), '%', '(Penjualan − HPP) ÷ penjualan.', v => v >= 0.3 ? 'ok' : v >= 0.15 ? 'warn' : 'bad'],
    ['Margin laba bersih', d(F.net, F.sales), '%', 'Laba bersih ÷ penjualan.', v => v >= 0.1 ? 'ok' : v >= 0 ? 'warn' : 'bad'],
    ['Imbal hasil aset (ROA, disetahunkan)', d(F.net * 365 / F.days, F.assets), '%', 'Laba bersih setahun ÷ total aset.', v => v >= 0.05 ? 'ok' : v >= 0 ? 'warn' : 'bad'],
    ['Imbal hasil ekuitas (ROE, disetahunkan)', d(F.net * 365 / F.days, F.equity), '%', 'Laba bersih setahun ÷ ekuitas.', v => v >= 0.1 ? 'ok' : v >= 0 ? 'warn' : 'bad'],
    ['Efisiensi', null],
    ['Rata-rata umur piutang (DSO)', d(F.ar * F.days, F.sales), 'hari', 'Berapa hari rata-rata pelanggan membayar.', v => v <= 45 ? 'ok' : v <= 75 ? 'warn' : 'bad'],
    ['Rata-rata umur utang (DPO)', d(F.ap * F.days, F.purchases), 'hari', 'Berapa hari rata-rata Anda membayar pemasok.', () => ''],
    ['Perputaran persediaan', d(F.cogs * 365 / F.days, F.inv), 'x/tahun', 'HPP setahun ÷ persediaan akhir.', v => v >= 4 ? 'ok' : v >= 2 ? 'warn' : 'bad'],
    ['Lama persediaan', d(F.inv * F.days, F.cogs), 'hari', 'Berapa hari persediaan habis terjual.', () => ''],
  ];
  return R;
}
const fmtRatio = (v, u) => v == null || !isFinite(v) ? '—' : u === '%' ? (v * 100).toFixed(1) + '%' : u === 'hari' ? Math.round(v) + ' hari' : v.toFixed(2) + (u === 'x' ? '×' : ' ' + u);
REPORTS.push({ group: 'Analisis', items: [['ratios', 'Rasio Keuangan', 'Likuiditas, solvabilitas, profitabilitas, dan efisiensi dengan penilaian sederhana.']] });
Object.assign(REPORT_META, { ratios: { title: 'Rasio Keuangan', desc: '' } });
REPORT_EXT.ratios = (r, { range }) => {
  const F = finFigures(range.from, range.to), rows = ratioRows(F);
  const pill = k => k === 'ok' ? '<span class="pill paid">Baik</span>' : k === 'warn' ? '<span class="pill open">Perhatikan</span>' : k === 'bad' ? '<span class="pill overdue">Lemah</span>' : '';
  r.html = `<table class="rpt"><thead><tr><th>Rasio</th><th class="num">Nilai</th><th>Penilaian</th><th>Keterangan</th></tr></thead><tbody>${rows.map(x => x[1] === null && x.length === 2 ? `<tr class="k-section"><td colspan="4">${x[0]}</td></tr>` : `<tr><td>${x[0]}</td><td class="num"><b>${fmtRatio(x[1], x[2])}</b></td><td>${x[1] == null || !isFinite(x[1]) ? '' : pill(x[4](x[1]))}</td><td class="muted small">${x[3]}</td></tr>`).join('')}</tbody></table>
    <p class="muted small">Dasar: penjualan ${money(F.sales)}, laba bersih ${money(F.net)}, aset ${money(F.assets)}, ekuitas ${money(F.equity)} (termasuk laba berjalan), ${F.days} hari. Ambang penilaian bersifat umum; bandingkan dengan rata-rata industri Anda.</p>`;
  r.csv = toCSV([['Rasio', 'Nilai'], ...rows.filter(x => x.length > 2).map(x => [x[0], fmtRatio(x[1], x[2])])]);
};

/* ---------- Kas kecil (sistem imprest) ---------- */
function pettyCfg() { return DB.company.pettyCash || {}; }
function pagePettyCash() {
  const cfg = pettyCfg(), acct = getAcct(cfg.acct) || DB.accounts.find(a => a.type === 'bank' && /kas kecil|petty/i.test(a.name));
  if (!acct) return pageHead('Kas Kecil') + `<div class="card empty">Buat akun bertipe <b>Bank &amp; Kas</b> bernama "Kas Kecil" terlebih dahulu di Bagan Akun.</div>`;
  const bal = acctBalance(acct.id), limit = num(cfg.limit) || 0, need = Math.max(0, round2(limit - bal));
  const from = addMonths(todayISO(), -3);
  const rows = ledger().filter(p => p.acct === acct.id && p.date >= from).sort((a, b) => b.date.localeCompare(a.date));
  return pageHead('Kas Kecil', `<button class="btn" data-petty-cfg>${icon('gear', 16)} Atur</button><button class="btn" data-petty-topup ${need > 0 ? '' : 'disabled'}>${icon('bank', 16)} Isi ulang ${need ? money(need) : ''}</button><button class="btn primary" data-petty-exp>${icon('plus', 16)} Catat pengeluaran</button>`) + `
    <div class="stat-row"><div class="card stat"><span class="muted">Saldo ${esc(acct.name)}</span><b class="${bal < 0 ? 'neg' : ''}">${money(bal)}</b></div>
      <div class="card stat"><span class="muted">Plafon (imprest)</span><b>${limit ? money(limit) : '—'}</b></div>
      <div class="card stat"><span class="muted">Perlu diisi ulang</span><b>${money(need)}</b>${limit && bal < limit * 0.2 ? '<span class="neg small">Saldo di bawah 20% plafon</span>' : ''}</div></div>
    <p class="muted small">Sistem imprest: kas kecil diberi plafon tetap. Setiap pengeluaran dicatat dengan bukti; saat saldo menipis, isi ulang dari bank sebesar jumlah yang terpakai agar saldo kembali ke plafon.</p>
    <h3 class="section-title">Mutasi 3 bulan terakhir</h3>` +
    dataTable([
      { h: 'Tanggal', f: p => fmtDate(p.date) },
      { h: 'Jenis', f: p => esc(TXN_TYPES[p.type]?.label || p.type) },
      { h: 'No.', f: p => p.id ? `<a href="#" data-open="${p.type}" data-id="${p.id}">${esc(p.num || '')}</a>` : esc(p.num || '') },
      { h: 'Keterangan', f: p => esc(p.memo || p.name || '') },
      { h: 'Masuk', cls: 'num', f: p => p.dr ? money(p.dr, false) : '' },
      { h: 'Keluar', cls: 'num', f: p => p.cr ? money(p.cr, false) : '' },
    ], rows, { empty: 'Belum ada mutasi kas kecil.' });
}
async function openPettyCfg() {
  const cfg = pettyCfg();
  const m = openModal({ title: 'Pengaturan kas kecil', size: 'sm', body: `<form class="stack-form" onsubmit="return false">${field('Akun kas kecil', `<select class="input" name="acct">${acctOptions(cfg.acct || DB.accounts.find(a => /kas kecil/i.test(a.name))?.id, a => a.type === 'bank', null)}</select>`)}${field('Plafon (imprest)', `<input class="input num" type="number" step="any" name="limit" value="${num(cfg.limit) || ''}" placeholder="mis. 2000000">`)}${field('Isi ulang dari akun', `<select class="input" name="from">${acctOptions(cfg.from || DB.accounts.find(a => a.type === 'bank' && !a.inactive && !/kas kecil|petty/i.test(a.name))?.id || firstBank(), a => a.type === 'bank', null)}</select>`)}</form>`, footer: `<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>` });
  $('[data-ok]', m.el).onclick = async () => { const d = formData($('form', m.el)); DB.company.pettyCash = { acct: d.acct, limit: num(d.limit), from: d.from }; try { await saveCompanySettings(); } catch (e) { toast(errMsg(e), 'err'); return; } m.close(); refresh(); };
}
function pettyTopup() {
  const cfg = pettyCfg(), acct = getAcct(cfg.acct) || DB.accounts.find(a => a.type === 'bank' && /kas kecil|petty/i.test(a.name)); if (!acct) return;
  const need = Math.max(0, round2(num(cfg.limit) - acctBalance(acct.id)));
  openTransferForm(null, { _doc: { fromAcct: cfg.from && cfg.from !== acct.id ? cfg.from : DB.accounts.find(a => a.type === 'bank' && a.id !== acct.id)?.id || '', toAcct: acct.id, amount: need || '', memo: 'Isi ulang kas kecil' } });
}
function pettyExpense() {
  const cfg = pettyCfg(), acct = getAcct(cfg.acct) || DB.accounts.find(a => a.type === 'bank' && /kas kecil|petty/i.test(a.name));
  openTxn('expense', null, { _doc: { date: todayISO(), payAcct: acct?.id || firstBank(), method: 'Tunai', lines: [{ acct: '', desc: '', qty: 1, rate: 0 }], memo: 'Kas kecil' } });
}

/* ---------- Kasbon (pinjaman karyawan) ---------- */
/* Saldo per kasbon: dipotong dari gaji (baris gaji .loan) dan pelunasan tunai, FIFO per karyawan */
function loanStatus() {
  const out = {};
  const byEmp = {};
  for (const l of [...DB.employeeLoans].sort((a, b) => a.date.localeCompare(b.date) || String(a.number).localeCompare(String(b.number)))) (byEmp[l.employeeId] || (byEmp[l.employeeId] = [])).push(l);
  for (const [emp, loans] of Object.entries(byEmp)) {
    let paid = sum(DB.payruns.flatMap(r => r.lines || []).filter(x => x.employeeId === emp), x => num(x.loan));
    for (const l of loans) {
      const cash = sum(l.repayments || [], x => num(x.amount));
      const fromPay = Math.min(Math.max(0, num(l.amount) - cash), paid); paid = round2(paid - fromPay);
      out[l.id] = { paid: round2(cash + fromPay), left: round2(num(l.amount) - cash - fromPay) };
    }
  }
  return out;
}
const empLoanLeft = empId => { const st = loanStatus(); return round2(sum(DB.employeeLoans.filter(l => l.employeeId === empId), l => st[l.id]?.left || 0)); };
function pageLoans() {
  const st = loanStatus(), rows = [...DB.employeeLoans].sort((a, b) => b.date.localeCompare(a.date));
  const open = rows.filter(l => st[l.id]?.left > 0.004);
  return pageHead('Kasbon Karyawan', `<button class="btn primary" data-new="employeeLoan">${icon('plus', 16)} Kasbon baru</button>`) + tabs(PAY_TABS, '#/loans') + `
    <div class="stat-row"><div class="card stat"><span class="muted">Kasbon berjalan</span><b>${open.length}</b></div><div class="card stat"><span class="muted">Sisa piutang karyawan</span><b>${money(sum(open, l => st[l.id].left))}</b></div>
      <div class="card stat"><span class="muted">Cicilan per bulan</span><b>${money(sum(open, l => Math.min(num(l.installment) || st[l.id].left, st[l.id].left)))}</b></div></div>
    <p class="muted small">Cicilan dipotong otomatis lewat tombol <b>Potong cicilan kasbon</b> di formulir proses gaji, dan tercatat ke akun Piutang Karyawan (Kasbon).</p>` +
    dataTable([
      { h: 'Tanggal', f: l => fmtDate(l.date) },
      { h: 'No.', f: l => `<a href="#" data-open="employeeLoan" data-id="${l.id}">${esc(l.number || '')}</a>` },
      { h: 'Karyawan', f: l => esc(employeeName(l.employeeId)) },
      { h: 'Keperluan', f: l => esc(l.memo || '') },
      { h: 'Jumlah', cls: 'num', f: l => money(l.amount) },
      { h: 'Cicilan/bln', cls: 'num', f: l => num(l.installment) ? money(l.installment) : 'Sekaligus' },
      { h: 'Terbayar', cls: 'num', f: l => money(st[l.id]?.paid || 0) },
      { h: 'Sisa', cls: 'num', f: l => `<b>${money(st[l.id]?.left || 0)}</b>` },
      { h: 'Status', f: l => statusPill(st[l.id]?.left > 0.004 ? { key: 'open', label: 'Berjalan' } : { key: 'paid', label: 'Lunas' }) },
    ], rows, { empty: 'Belum ada kasbon.' });
}
function openLoanForm(id, preset = {}) {
  const src = id ? byId('employeeLoans', id) : null;
  const l = src ? structuredClone(src) : { number: nextNumber('employeeLoan'), date: todayISO(), employeeId: preset.employeeId || '', amount: '', installment: '', payAcct: firstBank(), memo: '', repayments: [] };
  const st = src ? loanStatus()[src.id] : null;
  const m = openModal({ title: src ? 'Kasbon ' + esc(src.number || '') : 'Kasbon baru', size: 'md', body: `<form class="grid g2" onsubmit="return false">
      ${field('Karyawan *', `<select class="input" name="employeeId">${options(activeOnly(DB.employees, l.employeeId), l.employeeId, { blank: 'Pilih karyawan' })}</select>`)}${field('Tanggal', `<input class="input" type="date" name="date" value="${l.date}">`)}
      ${field('Jumlah pinjaman *', `<input class="input num" type="number" step="any" name="amount" value="${l.amount}">`)}${field('Cicilan per bulan (potong gaji)', `<input class="input num" type="number" step="any" name="installment" value="${l.installment}" placeholder="kosong = sekaligus">`)}
      ${field('Dibayar dari', `<select class="input" name="payAcct">${acctOptions(l.payAcct, isPayAcct, null)}</select>`)}${field('No.', `<input class="input" name="number" value="${esc(l.number || '')}">`)}
      ${field('Keperluan', `<input class="input" name="memo" value="${esc(l.memo || '')}">`, 'span2')}
      ${st ? `<div class="span2 card"><b>Terbayar ${money(st.paid)}</b> · sisa <b>${money(st.left)}</b>${(l.repayments || []).length ? `<div class="small muted">Pelunasan tunai: ${l.repayments.map(r => `${fmtDate(r.date)} ${money(r.amount)}`).join(', ')}</div>` : ''}${st.left > 0 ? ` <button class="btn sm" type="button" data-repay>Terima pelunasan tunai</button>` : ''}</div>` : ''}</form>`, footer: txnFooter(!src, src ? moreMenu([['history', 'Riwayat perubahan']]) : '') });
  const f = $('form', m.el);
  const rp = $('[data-repay]', f);
  if (rp) rp.onclick = async () => {
    const v = await promptDialog(`Sisa kasbon ${money(st.left)}. Jumlah pelunasan yang diterima (tunai/transfer ke ${acctName(l.payAcct)}):`, { title: 'Pelunasan kasbon', value: String(st.left) });
    const amt = v ? parseAmount(v).v : 0; if (!(amt > 0)) return;
    if (amt > st.left + 0.004) { toast('Melebihi sisa kasbon', 'err'); return; }
    try { await saveTxn('employeeLoan', Object.assign(structuredClone(src), { repayments: [...(src.repayments || []), { date: todayISO(), amount: round2(amt), acct: src.payAcct }] })); toast('Pelunasan dicatat'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
  if (src) bindDelete(m, 'employeeLoan', id, src, 'Hapus kasbon ini? Jurnal pinjaman dibatalkan (potongan gaji yang sudah tercatat tetap ada).');
  bindSave(m, 'employeeLoan', () => {
    const d = formData(f);
    if (!d.employeeId) { toast('Pilih karyawan', 'err'); return null; }
    if (!(num(d.amount) > 0)) { toast('Isi jumlah pinjaman', 'err'); return null; }
    if (!d.payAcct) { toast('Pilih akun pembayaran', 'err'); return null; }
    return Object.assign(src ? structuredClone(src) : { repayments: [] }, { employeeId: d.employeeId, date: d.date, amount: round2(num(d.amount)), installment: round2(num(d.installment)), payAcct: d.payAcct, number: d.number.trim(), memo: d.memo });
  }, () => openLoanForm(null));
}
LEDGER_EXT.push((add, S, cls) => {
  const LOAN = S('emp_loan'); if (!LOAN) return;
  for (const l of DB.employeeLoans) {
    const src = { type: 'employeeLoan', id: l.id, num: l.number, name: employeeName(l.employeeId), memo: l.memo || 'Kasbon karyawan', ...cls(l) };
    add(l.date, LOAN, num(l.amount), 0, src); add(l.date, l.payAcct, 0, num(l.amount), src);
    for (const r of l.repayments || []) { add(r.date, r.acct || l.payAcct, num(r.amount), 0, { ...src, memo: 'Pelunasan kasbon' }); add(r.date, LOAN, 0, num(r.amount), { ...src, memo: 'Pelunasan kasbon' }); }
  }
  /* Potongan kasbon di gaji: semula dikreditkan ke akun potongan lain → pindahkan ke piutang karyawan */
  for (const pr of DB.payruns) {
    const loan = round2(sum(pr.lines || [], x => num(x.loan))); if (!loan) continue;
    const src = { type: 'payrun', id: pr.id, num: pr.number, name: 'Gaji ' + (pr.period || ''), memo: 'Potongan kasbon', ...cls(pr) };
    add(pr.date, pr.deductAcct || S('oi'), loan, 0, src); add(pr.date, LOAN, 0, loan, src);
  }
});
TXN_EXT.push(push => DB.employeeLoans.forEach(d => { const s = loanStatus()[d.id]; push('employeeLoan', d, { party: employeeName(d.employeeId), partyId: d.employeeId, total: num(d.amount), status: s?.left > 0.004 ? { key: 'open', label: 'Berjalan' } : { key: 'paid', label: 'Lunas' }, memo: d.memo, acct: d.payAcct }); }));
PAYRUN_EXT.push({
  tools: () => DB.employeeLoans.length ? `<button class="btn sm" type="button" data-fill-loan>${icon('plus', 14)} Potong cicilan kasbon</button>` : '',
  bind: (f, { run, src, recalc }) => {
    const own = {}; for (const l of src?.lines || []) if (num(l.loan)) own[l.employeeId] = num(l.loan);
    f.dataset.loans = JSON.stringify(own);
    const b = $('[data-fill-loan]', f); if (!b) return;
    b.onclick = () => {
      const st = loanStatus(), map = {}; let n = 0;
      for (const tr of $$('tr[data-emp]', f)) {
        const emp = tr.dataset.emp;
        const left = round2(sum(DB.employeeLoans.filter(l => l.employeeId === emp), l => st[l.id]?.left || 0) + (own[emp] || 0));
        if (left <= 0) continue;
        const inst = Math.min(left, round2(sum(DB.employeeLoans.filter(l => l.employeeId === emp && (st[l.id]?.left || 0) + (own[emp] || 0) > 0), l => num(l.installment) || num(l.amount))));
        const inp = $('[name=other]', tr), prevLoan = num(JSON.parse(f.dataset.loans || '{}')[emp]);
        inp.value = round2(num(inp.value) - prevLoan + inst); map[emp] = inst; n++;
      }
      f.dataset.loans = JSON.stringify(map); recalc();
      toast(n ? `Cicilan kasbon ${n} karyawan diisi ke kolom Potongan lain` : 'Tidak ada kasbon berjalan');
    };
  },
  read: (out, f) => {
    const map = JSON.parse(f.dataset.loans || '{}');
    for (const l of out.lines) { const v = num(map[l.employeeId]); if (v) l.loan = round2(Math.min(v, num(l.other))); else delete l.loan; }
  },
});

/* ---------- Bank feed (kartu di halaman Integrasi) ---------- */
function bankFeedCard() {
  const banks = DB.accounts.filter(a => isPayAcct(a) && a.active !== false);
  return `<div class="card"><h3>Bank feed (mutasi otomatis)</h3><p class="muted small">Agregator mutasi (mis. layanan open banking/ mutasi rekening) atau skrip Anda dapat mengirim mutasi langsung ke BukuKas. Mutasi masuk ke <b>Perbankan › Untuk ditinjau</b> dan dicocokkan/dikategorikan seperti impor CSV. Gunakan API key berperan Standar.</p>
    ${field('Akun tujuan', `<select class="input" data-feed-acct>${banks.map(a => `<option value="${a.id}">${esc(a.code ? a.code + ' · ' : '')}${esc(a.name)}</option>`).join('')}</select>`)}
    <pre class="code" data-feed-ex>${esc(feedExample(banks[0]?.id || ''))}</pre>
    <p class="muted small"><code>externalId</code> unik per transaksi dari bank; kiriman ulang tidak tercatat dua kali. Jumlah positif = uang masuk, negatif = uang keluar.</p></div>`;
}
const feedExample = id => `POST ${location.origin}/api/bank-feed/${id}
Authorization: Bearer bk_…
{ "transactions": [
  { "externalId": "BCA-20260115-0001", "date": "2026-01-15",
    "amount": -250000, "description": "TRSF E-BANKING DB PLN" } ] }`;
document.addEventListener('change', e => { const s = e.target.closest('[data-feed-acct]'); if (s) { const pre = $('[data-feed-ex]'); if (pre) pre.textContent = feedExample(s.value); } });

/* ---------- Grup perusahaan & konsolidasi ---------- */
let GROUP = { data: null, loading: false, period: 'this_year' };
function pageGroup() {
  if (!isRemote() || !can('admin')) return pageHead('Grup &amp; Konsolidasi') + settingsTabs('#/group') + '<div class="empty">Fitur grup tersedia untuk admin dalam mode server.</div>';
  afterRender(bindGroup);
  return pageHead('Grup &amp; Konsolidasi') + settingsTabs('#/group') + `<div class="settings-grid"><div class="card" data-group-info><p class="muted">Memuat…</p></div>
    <div class="card"><h3>Cara kerja</h3><ol class="small"><li>Admin perusahaan <b>induk</b> membuat kode undangan.</li><li>Admin perusahaan <b>anak</b> memasukkan kode itu di halaman ini (masuk dengan akun perusahaan anak). Dengan bergabung, admin induk dapat <b>membaca</b> data anak untuk konsolidasi — tidak dapat mengubahnya.</li><li>Hubungkan pelanggan/pemasok dengan perusahaan grup (kolom <b>Perusahaan dalam grup</b> di data pelanggan/pemasok): faktur antar-perusahaan otomatis menjadi tagihan di perusahaan lawan dan dieliminasi saat konsolidasi. Akun lain dapat ditandai <b>Akun antar-perusahaan</b> di Bagan Akun.</li></ol><p class="muted small">Akun digabungkan berdasarkan kode akun. Semua perusahaan dianggap memakai Rupiah.</p></div></div>
    <div data-interco-cfg></div><div data-consol></div>`;
}
async function bindGroup(root) {
  const box = $('[data-group-info]', root); if (!box) return;
  let g; try { g = await apiFetch('GET', '/group'); } catch (e) { box.innerHTML = `<p class="neg">${esc(errMsg(e))}</p>`; return; }
  box.innerHTML = g.parent ? `<h3>Anggota grup</h3><p>Perusahaan ini adalah anggota grup <b>${esc(g.parent.name)}</b>. Admin ${esc(g.parent.name)} dapat membaca data perusahaan ini untuk laporan konsolidasi.</p><button class="btn danger" data-group-leave="${g.parent.id}">Keluar dari grup</button>`
    : `<h3>Perusahaan induk</h3>${g.members.length ? `<table class="table compact"><tbody>${g.members.map(x => `<tr><td>${esc(x.name)}</td><td class="right"><button class="btn sm link danger-text" data-group-leave="${x.id}">Lepas</button></td></tr>`).join('')}</tbody></table>` : '<p class="muted">Belum ada perusahaan anak.</p>'}
      <div class="filters"><button class="btn" data-group-invite>Buat kode undangan</button>${g.invite ? `<code style="font-size:18px;user-select:all">${esc(g.invite.code)}</code><span class="muted small">berlaku s.d. ${fmtDate(new Date(g.invite.exp).toISOString().slice(0, 10))}</span>` : ''}</div>
      ${g.members.length ? '' : `<hr><h4>Bergabung sebagai anak perusahaan</h4><div class="input-group"><input class="input" data-group-code placeholder="Kode undangan dari perusahaan induk"><button class="btn primary" data-group-join>Gabung</button></div>`}`;
  box.onclick = async e => {
    try {
      if (e.target.closest('[data-group-invite]')) { await apiFetch('POST', '/group/invite'); refresh(); }
      else if (e.target.closest('[data-group-join]')) { const code = $('[data-group-code]', box).value.trim(); if (!code) return; if (!await confirmDialog('Admin perusahaan induk akan dapat membaca seluruh data pembukuan perusahaan ini. Lanjutkan?', { okText: 'Gabung' })) return; const r = await apiFetch('POST', '/group/join', { code }); toast('Bergabung ke grup ' + r.parent.name); refresh(); }
      else { const l = e.target.closest('[data-group-leave]'); if (l && await confirmDialog('Putuskan tautan grup ini?', { okText: 'Putuskan', danger: true })) { await apiFetch('DELETE', '/group/members/' + l.dataset.groupLeave); refresh(); } }
    } catch (err) { toast(errMsg(err), 'err'); }
  };
  if ((g.members.length || g.parent) && typeof drawIntercoCfg === 'function') drawIntercoCfg($('[data-interco-cfg]', root));
  if (g.members.length) drawConsolidation($('[data-consol]', root));
}
async function drawConsolidation(box) {
  if (!GROUP.data) { box.innerHTML = '<div class="card"><p class="muted">Memuat data anggota grup…</p></div>'; try { GROUP.data = (await apiFetch('GET', '/group/data')).companies; } catch (e) { box.innerHTML = `<div class="card neg">${esc(errMsg(e))}</div>`; return; } }
  const range = periodRange(GROUP.period);
  const res = consolidate(GROUP.data, range.from, range.to);
  const cols = res.companies;
  const row = (r, cls = '') => `<tr class="${cls}"><td>${r.code ? `<span class="muted">${esc(r.code)}</span> ` : ''}${esc(r.name)}${r.interco ? ' <span class="pill">antar-perusahaan</span>' : ''}</td>${r.v.map(v => `<td class="num">${money(v, false)}</td>`).join('')}<td class="num">${r.elim ? money(r.elim, false) : ''}</td><td class="num"><b>${money(r.total, false)}</b></td></tr>`;
  const sec = (title, list, totLabel) => { const t = { name: totLabel, v: cols.map((_, i) => sum(list, r => r.v[i])), elim: sum(list, r => r.elim), total: sum(list, r => r.total) }; return `<tr class="k-section"><td colspan="${cols.length + 3}">${title}</td></tr>${list.map(r => row(r)).join('')}${row(t, 'k-total')}`; };
  const head = `<thead><tr><th>Akun</th>${cols.map(c => `<th class="num">${esc(c.name)}</th>`).join('')}<th class="num">Eliminasi</th><th class="num">Konsolidasi</th></tr></thead>`;
  const ni = { name: 'Laba (rugi) bersih', v: cols.map((_, i) => res.net[i]), elim: res.netElim, total: res.netTotal };
  box.innerHTML = `<div class="card"><div class="filters"><h3 style="margin:0">Laporan konsolidasi</h3><div class="grow"></div><select class="input" data-consol-period>${Object.entries(PERIODS).filter(([k]) => k !== 'custom').map(([k, v]) => `<option value="${k}" ${k === GROUP.period ? 'selected' : ''}>${v}</option>`).join('')}</select><button class="btn sm" data-consol-reload>Muat ulang data</button></div>
    <p class="muted small">${fmtDate(range.from)} – ${fmtDate(range.to)} · ${cols.length} perusahaan</p>
    <h4>Laba rugi</h4><div class="table-wrap"><table class="rpt">${head}<tbody>${sec('Pendapatan', res.pl.income, 'Total pendapatan')}${sec('Harga pokok & beban', res.pl.expense, 'Total beban')}${row(ni, 'k-grand')}</tbody></table></div>
    <h4>Neraca per ${fmtDate(range.to)}</h4><div class="table-wrap"><table class="rpt">${head}<tbody>${sec('Aset', res.bs.asset, 'Total aset')}${sec('Liabilitas', res.bs.liability, 'Total liabilitas')}${sec('Ekuitas', res.bs.equity, 'Total ekuitas (termasuk laba berjalan)')}</tbody></table></div>
    ${Math.abs(res.check) > 1 ? `<p class="neg small">Selisih neraca setelah eliminasi: ${money(res.check)}. Pastikan saldo akun antar-perusahaan saling meniadakan.</p>` : '<p class="pos small">Neraca konsolidasi seimbang.</p>'}</div>`;
  if (typeof intercoReconHTML === 'function') box.insertAdjacentHTML('beforeend', intercoReconHTML(GROUP.data, range.to));
  $('[data-consol-period]', box).onchange = e => { GROUP.period = e.target.value; drawConsolidation(box); };
  $('[data-consol-reload]', box).onclick = () => { GROUP.data = null; drawConsolidation(box); };
}
/* Hitung saldo setiap perusahaan dengan mesin buku besar yang sama, lalu gabungkan per kode akun */
function consolidate(companies, from, to) {
  const saved = DB, cls = {}; for (const t of ACCOUNT_TYPES) cls[t.key] = t.cls;
  const per = [];
  try {
    for (const c of companies) {
      DB = normalizeDB(Object.assign({}, c.collections, { company: c.settings })); ensureSysAccounts(DB); _ledger = null; if (typeof _stock !== 'undefined') _stock = null;
      const bal = {}, ic = typeof intercoDocTags === 'function' ? intercoDocTags() : null;
      for (const p of ledger()) {
        const a = getAcct(p.acct); if (!a) continue;
        const c2 = cls[a.type], tag = ic && ic.tagged(p, a, c2);
        const k = (a.code || '') + '|' + a.name.toLowerCase() + (tag ? '|ic' : '');
        const x = bal[k] || (bal[k] = { code: a.code || '', name: a.name + (tag ? ' (antar-perusahaan)' : ''), cls: c2, interco: !!a.interco || !!tag, pl: 0, bs: 0 });
        x.interco = x.interco || !!a.interco;
        if (['income', 'expense'].includes(c2)) { if (p.date >= from && p.date <= to) x.pl += p.dr - p.cr; if (p.date <= to) x.earn = (x.earn || 0) + p.dr - p.cr; }
        else if (p.date <= to) x.bs += p.dr - p.cr;
      }
      per.push({ name: c.name, bal });
    }
  } finally { DB = saved; _ledger = null; if (typeof _stock !== 'undefined') _stock = null; }
  const keys = [...new Set(per.flatMap(p => Object.keys(p.bal)))].sort();
  const mk = (k, field, sign) => { const any = per.map(p => p.bal[k]).find(Boolean); const v = per.map(p => round2(sign * (p.bal[k]?.[field] || 0))); const tot = round2(sum(v, x => x)); const ic = per.some(p => p.bal[k]?.interco); return { code: any.code, name: any.name, cls: any.cls, interco: ic, v, elim: ic ? -tot : 0, total: ic ? 0 : tot }; };
  const nz = r => r.v.some(x => Math.abs(x) >= 0.5);
  const pl = { income: keys.filter(k => per.some(p => p.bal[k]?.cls === 'income')).map(k => mk(k, 'pl', -1)).filter(nz), expense: keys.filter(k => per.some(p => p.bal[k]?.cls === 'expense')).map(k => mk(k, 'pl', 1)).filter(nz) };
  const net = per.map((_, i) => round2(sum(pl.income, r => r.v[i]) - sum(pl.expense, r => r.v[i])));
  const netElim = round2(sum(pl.income, r => r.elim) - sum(pl.expense, r => r.elim));
  const earn = per.map(p => round2(-sum(Object.values(p.bal), x => x.earn || 0)));
  const earnElim = round2(-sum(keys.filter(k => per.some(p => p.bal[k]?.interco && ['income', 'expense'].includes(p.bal[k]?.cls))), k => sum(per, p => -(p.bal[k]?.earn || 0))));
  const bs = { asset: keys.filter(k => per.some(p => p.bal[k]?.cls === 'asset')).map(k => mk(k, 'bs', 1)).filter(nz), liability: keys.filter(k => per.some(p => p.bal[k]?.cls === 'liability')).map(k => mk(k, 'bs', -1)).filter(nz), equity: keys.filter(k => per.some(p => p.bal[k]?.cls === 'equity')).map(k => mk(k, 'bs', -1)).filter(nz) };
  bs.equity.push({ code: '', name: 'Laba berjalan (belum ditutup)', v: earn, elim: earnElim, total: round2(sum(earn, x => x) + earnElim) });
  const T = list => sum(list, r => r.total);
  return { companies: per.map(p => ({ name: p.name })), pl, bs, net, netElim, netTotal: round2(sum(net, x => x) + netElim), check: round2(T(bs.asset) - T(bs.liability) - T(bs.equity)) };
}

Object.assign(OPEN_EXT, { employeeLoan: (id, preset) => openLoanForm(id, preset) });
CLICK_EXT.push(
  ['[data-petty-cfg]', (x, e, { A }) => A(openPettyCfg)],
  ['[data-petty-topup]', (x, e, { W }) => W(pettyTopup)],
  ['[data-petty-exp]', (x, e, { W }) => W(pettyExpense)],
);
