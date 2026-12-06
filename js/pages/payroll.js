'use strict';
/* =========================================================
   Karyawan & Gaji: penggajian (BPJS, PPh 21 TER), slip gaji,
   klaim biaya karyawan, waktu kerja (timesheet)
   ========================================================= */
const PAY_TABS = [['#/payroll', 'Penggajian'], ['#/employees', 'Karyawan'], ['#/loans', 'Kasbon'], ['#/claims', 'Klaim Biaya'], ['#/time', 'Waktu Kerja']];
const periodLabel = p => p ? `${MONTHS_LONG[+p.slice(5, 7) - 1]} ${p.slice(0, 4)}` : '';

/* ---------- Karyawan ---------- */
function pageEmployees(params) {
  const q = (params.q || '').toLowerCase();
  const list = DB.employees.filter(e => (params.inactive === '1' || e.active !== false) && (!q || [e.name, e.employeeNo, e.position, e.dept].some(x => String(x || '').toLowerCase().includes(q)))).sort((a, b) => a.name.localeCompare(b.name));
  const act = DB.employees.filter(e => e.active !== false);
  return pageHead('Karyawan', `<button class="btn primary" data-emp-new>${icon('plus', 16)} Karyawan baru</button>`) + tabs(PAY_TABS, '#/employees') +
    `<div class="stat-row"><div class="card stat"><span class="muted">Karyawan aktif</span><b>${act.length}</b></div>
      <div class="card stat"><span class="muted">Total gaji pokok + tunjangan tetap / bulan</span><b>${money(sum(act, e => num(e.base) + num(e.allowance)))}</b></div></div>
    <div class="filters" data-filters><input class="input search" name="q" placeholder="Cari nama, NIP, jabatan" value="${esc(params.q || '')}"><label class="check"><input type="checkbox" name="inactive" value="1" ${params.inactive === '1' ? 'checked' : ''}> Tampilkan nonaktif</label></div>` +
    dataTable([
      { h: 'Nama', f: e => `<a href="#" data-emp-edit="${e.id}"><b>${esc(e.name)}</b></a>${e.active === false ? ' <span class="pill">Nonaktif</span>' : ''}<div class="muted small">${esc([e.employeeNo, e.position].filter(Boolean).join(' · '))}</div>` },
      { h: 'Departemen', f: e => esc(e.dept || '') },
      { h: 'Status PTKP', f: e => `${esc(e.ptkp || 'TK/0')} <span class="muted small">(TER ${terCategory(e.ptkp)})</span>` },
      { h: 'BPJS', f: e => [e.bpjsKes !== false && 'Kesehatan', e.bpjsTk !== false && 'Ketenagakerjaan'].filter(Boolean).join(', ') || '—' },
      { h: 'Gaji pokok', cls: 'num', f: e => money(e.base) },
      { h: 'Tunjangan tetap', cls: 'num', f: e => money(e.allowance) },
      { h: '', cls: 'right', f: e => `<button class="btn sm link" data-emp-edit="${e.id}">Ubah</button>` },
    ], list, { empty: 'Belum ada karyawan. Tambahkan karyawan untuk memproses gaji.' });
}
function openEmployeeForm(id) {
  const src = id ? byId('employees', id) : null;
  const e = src ? { ...src } : { name: '', employeeNo: '', nik: '', npwp: '', email: '', phone: '', position: '', dept: '', joinDate: todayISO(), ptkp: 'TK/0', base: 0, allowance: 0, bank: '', bankAcct: '', bpjsKes: true, bpjsTk: true, jp: true, active: true };
  const body = `<form onsubmit="return false" class="grid g3">
    ${field('Nama lengkap *', `<input class="input" name="name" value="${esc(e.name)}">`, 'span2')}${field('NIP / No. karyawan', `<input class="input" name="employeeNo" value="${esc(e.employeeNo)}">`)}
    ${field('NIK (KTP)', `<input class="input" name="nik" value="${esc(e.nik)}">`)}${field('NPWP', `<input class="input" name="npwp" value="${esc(e.npwp)}">`)}${field('Email (untuk slip gaji)', `<input class="input" name="email" value="${esc(e.email)}">`)}
    ${field('Jabatan', `<input class="input" name="position" value="${esc(e.position)}">`)}${field('Departemen', `<input class="input" name="dept" value="${esc(e.dept)}">`)}${field('Tanggal masuk', `<input class="input" type="date" name="joinDate" value="${esc(e.joinDate || '')}">`)}
    ${field('Status PTKP', `<select class="input" name="ptkp">${PTKP_STATUS.map(s => `<option ${s === e.ptkp ? 'selected' : ''}>${s}</option>`).join('')}</select>`)}
    ${field('Gaji pokok / bulan', `<input class="input num" type="number" step="any" name="base" value="${num(e.base)}">`)}${field('Tunjangan tetap / bulan', `<input class="input num" type="number" step="any" name="allowance" value="${num(e.allowance)}">`)}
    ${field('Bank', `<input class="input" name="bank" value="${esc(e.bank)}" placeholder="BCA">`)}${field('No. rekening', `<input class="input" name="bankAcct" value="${esc(e.bankAcct)}">`)}<div></div>
    <label class="check"><input type="checkbox" name="bpjsKes" ${e.bpjsKes !== false ? 'checked' : ''}> BPJS Kesehatan</label>
    <label class="check"><input type="checkbox" name="bpjsTk" ${e.bpjsTk !== false ? 'checked' : ''}> BPJS Ketenagakerjaan (JHT, JKK, JKM)</label>
    <label class="check"><input type="checkbox" name="jp" ${e.jp !== false ? 'checked' : ''}> Jaminan Pensiun (JP)</label>
    <label class="check"><input type="checkbox" name="noTax" ${e.noTax ? 'checked' : ''}> Tidak dipotong PPh 21</label>
    ${field('Komisi penjualan (% dari penjualan yang dibayar)', `<input class="input num" type="number" step="any" min="0" max="100" name="commissionPct" value="${e.commissionPct ?? ''}" placeholder="kosong = bukan sales">`)}
    ${src ? `<label class="check"><input type="checkbox" name="active" ${e.active !== false ? 'checked' : ''}> Aktif</label>` : ''}
    <h3 class="section-title span3">Saldo awal tahun berjalan <span class="muted small">— penghasilan sebelum memakai BukuKas, untuk perhitungan PPh 21 setahun di bulan Desember</span></h3>
    ${field('Tahun', `<input class="input" type="number" name="priorYear" value="${esc(e.priorYear || todayISO().slice(0, 4))}">`)}${field('Penghasilan bruto s.d. bulan lalu', `<input class="input num" type="number" step="any" name="priorBruto" value="${num(e.priorBruto) || ''}" placeholder="0">`)}${field('PPh 21 sudah dipotong', `<input class="input num" type="number" step="any" name="priorPph21" value="${num(e.priorPph21) || ''}" placeholder="0">`)}
    ${field('Iuran JHT + JP karyawan', `<input class="input num" type="number" step="any" name="priorIuran" value="${num(e.priorIuran) || ''}" placeholder="0">`)}
  </form>`;
  const m = openModal({ title: src ? 'Ubah karyawan' : 'Karyawan baru', size: 'lg', body, footer: `<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>` });
  $('[data-ok]', m.el).onclick = async () => {
    const d = formData($('form', m.el));
    if (!d.name.trim()) { toast('Nama wajib diisi', 'err'); return; }
    const out = Object.assign({}, src || { id: uid(), created: new Date().toISOString() }, d, { name: d.name.trim(), base: num(d.base), allowance: num(d.allowance), active: src ? d.active : true, priorYear: String(d.priorYear || '').trim(), priorBruto: num(d.priorBruto), priorPph21: num(d.priorPph21), priorIuran: num(d.priorIuran) });
    try { await putRecord('employees', out); } catch (err) { toast(errMsg(err), 'err'); return; }
    toast('Karyawan tersimpan'); m.close(); refresh();
  };
}

/* ---------- Penggajian ---------- */
function pagePayroll() {
  const list = DB.payruns.slice().sort((a, b) => String(b.period).localeCompare(String(a.period)) || b.date.localeCompare(a.date));
  const y = todayISO().slice(0, 4);
  const ytd = list.filter(r => String(r.period).startsWith(y)).map(payrunTotals);
  return pageHead('Penggajian', `<button class="btn" data-bupot>${icon('download', 16)} e-Bupot &amp; BPJS</button><button class="btn" data-payroll-cfg>Pengaturan gaji</button><button class="btn primary" data-payrun-new>${icon('plus', 16)} Proses gaji</button>`) + tabs(PAY_TABS, '#/payroll') +
    `<div class="stat-row">
      <div class="card stat"><span class="muted">Total gaji bruto ${y}</span><b>${money(sum(ytd, t => t.gross))}</b></div>
      <div class="card stat"><span class="muted">BPJS perusahaan ${y}</span><b>${money(sum(ytd, t => t.employer))}</b></div>
      <div class="card stat"><span class="muted">PPh 21 dipotong ${y}</span><b>${money(sum(ytd, t => t.pph21))}</b></div>
      <a class="card stat" href="#/account/${sysAcct('bpjs')?.id}"><span class="muted">Utang BPJS saat ini</span><b>${money(acctBalance(sysAcct('bpjs')?.id))}</b></a>
    </div>` +
    dataTable([
      { h: 'Periode', f: r => `<a href="#" data-open="payrun" data-id="${r.id}"><b>${periodLabel(r.period)}</b></a> <span class="muted small">${esc(r.number || '')}</span>` },
      { h: 'Tanggal bayar', f: r => fmtDate(r.date) },
      { h: 'Karyawan', cls: 'num', f: r => (r.lines || []).length },
      { h: 'Gaji bruto', cls: 'num', f: r => money(payrunTotals(r).gross) },
      { h: 'BPJS (karyawan + perusahaan)', cls: 'num', f: r => { const t = payrunTotals(r); return money(t.employee + t.employer); } },
      { h: 'PPh 21', cls: 'num', f: r => money(payrunTotals(r).pph21) },
      { h: 'Gaji bersih dibayar', cls: 'num', f: r => `<b>${money(payrunTotals(r).net)}</b>` },
      { h: 'Dibayar dari', f: r => esc(acctName(r.payAcct)) },
    ], list, { empty: DB.employees.length ? 'Belum ada penggajian. Klik <b>Proses gaji</b> untuk menghitung gaji bulan ini.' : 'Tambahkan karyawan terlebih dahulu di tab <a href="#/employees">Karyawan</a>.' }) +
    `<p class="muted small">PPh 21 bulan Januari–November dihitung dengan Tarif Efektif Rata-rata (TER) PP 58/2023 dari penghasilan bruto (gaji + premi JKK, JKM, dan BPJS Kesehatan yang dibayar perusahaan). Masa Desember dihitung ulang setahun dengan tarif Pasal 17 dikurangi PPh yang sudah dipotong. Tarif BPJS dan batas upah dapat diubah di <b>Pengaturan gaji</b>.</p>`;
}
function openPayrollSettings() {
  const c = payrollCfg();
  const body = `<form onsubmit="return false" class="grid g3">
    ${field('Akun beban gaji', `<select class="input" name="salaryAcct">${acctOptions(salaryAcctId(), a => ['expense', 'cogs'].includes(a.type), null)}</select>`, 'span3')}
    ${field('BPJS Kesehatan perusahaan (%)', `<input class="input num" type="number" step="any" name="kesC" value="${c.kesC}">`)}${field('BPJS Kesehatan karyawan (%)', `<input class="input num" type="number" step="any" name="kesE" value="${c.kesE}">`)}${field('Batas upah BPJS Kesehatan', `<input class="input num" type="number" step="any" name="kesCap" value="${c.kesCap}">`)}
    ${field('JHT perusahaan (%)', `<input class="input num" type="number" step="any" name="jhtC" value="${c.jhtC}">`)}${field('JHT karyawan (%)', `<input class="input num" type="number" step="any" name="jhtE" value="${c.jhtE}">`)}${field('JKK (%) — sesuai tingkat risiko', `<input class="input num" type="number" step="any" name="jkkRate" value="${c.jkkRate}">`)}
    ${field('JKM (%)', `<input class="input num" type="number" step="any" name="jkm" value="${c.jkm}">`)}${field('JP perusahaan / karyawan (%)', `<div class="input-group"><input class="input num" type="number" step="any" name="jpC" value="${c.jpC}"><input class="input num" type="number" step="any" name="jpE" value="${c.jpE}"></div>`)}${field('Batas upah JP', `<input class="input num" type="number" step="any" name="jpCap" value="${c.jpCap}">`)}
  </form><p class="muted small">Batas upah JP disesuaikan BPJS setiap tahun; periksa angka terbaru sebelum memproses gaji.</p>`;
  const m = openModal({ title: 'Pengaturan gaji', size: 'lg', body, footer: `<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>` });
  $('[data-ok]', m.el).onclick = async () => {
    const d = formData($('form', m.el)), prev = DB.company;
    DB.company = Object.assign({}, prev, { payroll: Object.fromEntries(Object.entries(d).map(([k, v]) => [k, k === 'salaryAcct' ? v : num(v)])) });
    try { await saveCompanySettings(); } catch (e) { DB.company = prev; toast(errMsg(e), 'err'); return; }
    toast('Pengaturan gaji tersimpan'); m.close(); refresh();
  };
}
const PAY_INPUTS = [['base', 'Gaji pokok'], ['allowance', 'Tunj. tetap'], ['allowanceVar', 'Tunj. tidak tetap'], ['overtime', 'Lembur'], ['bonus', 'Bonus/THR'], ['deduct', 'Potongan absen'], ['other', 'Potongan lain (kasbon)']];
function openPayrunForm(id) {
  const src = id ? byId('payruns', id) : null;
  const T = todayISO();
  const period = src?.period || T.slice(0, 7);
  const run = src ? structuredClone(src) : { number: nextNumber('payrun'), period, date: monthEnd(T).slice(0, 8) + '25', payAcct: firstBank(), lines: [], memo: '' };
  if (!src && run.date > monthEnd(T)) run.date = monthEnd(T);
  const emps = DB.employees.filter(e => e.active !== false || run.lines.some(l => l.employeeId === e.id)).sort((a, b) => a.name.localeCompare(b.name));
  const inputsFor = e => run.lines.find(l => l.employeeId === e.id) || (src ? null : { base: e.base, allowance: e.allowance });
  const rowHTML = e => { const l = inputsFor(e); return `<tr data-emp="${e.id}"><td><input type="checkbox" data-inc ${l ? 'checked' : ''}></td><td><b>${esc(e.name)}</b><div class="muted small">${esc(e.ptkp || 'TK/0')}${e.position ? ' · ' + esc(e.position) : ''}</div></td>
    ${PAY_INPUTS.map(([k]) => `<td><input class="input num" type="number" step="any" name="${k}" value="${l ? num(l[k]) || '' : ''}"></td>`).join('')}
    <td class="num" data-c="gross"></td><td class="num" data-c="bpjs"></td><td class="num" data-c="pph" ></td><td class="num" data-c="net"></td><td>${src && l ? `<button class="btn sm link" type="button" data-slip="${e.id}">Slip</button>` : ''}</td></tr>`; };
  const body = `<form onsubmit="return false">
    <div class="grid g5">
      ${field('Periode gaji', `<input class="input" type="month" name="period" value="${run.period}">`)}
      ${field('Tanggal bayar', `<input class="input" type="date" name="date" value="${run.date}">`)}
      ${field('Dibayar dari', `<select class="input" name="payAcct">${acctOptions(run.payAcct, isPayAcct, null)}</select>`)}
      ${field('No.', `<input class="input" name="number" value="${esc(run.number || '')}">`)}
      ${field('Memo', `<input class="input" name="memo" value="${esc(run.memo || '')}">`)}
    </div>
    <div data-decwarn></div>
    ${PAYRUN_EXT.length ? `<div class="filters">${PAYRUN_EXT.map(x => x.tools ? x.tools(run) : '').join('')}</div>` : ''}
    <div class="table-wrap"><table class="table payrun"><thead><tr><th></th><th>Karyawan</th>${PAY_INPUTS.map(([, l]) => `<th class="num">${l}</th>`).join('')}<th class="num">Bruto</th><th class="num" title="Iuran BPJS bagian karyawan">BPJS kary.</th><th class="num">PPh 21</th><th class="num">Diterima</th><th></th></tr></thead>
      <tbody>${emps.map(rowHTML).join('') || `<tr><td colspan="14" class="empty">Belum ada karyawan aktif.</td></tr>`}</tbody>
      <tfoot><tr><td></td><td><b>Total</b></td>${PAY_INPUTS.map(() => '<td></td>').join('')}<td class="num" data-t="gross"></td><td class="num" data-t="bpjs"></td><td class="num" data-t="pph"></td><td class="num" data-t="net"></td><td></td></tr></tfoot></table></div>
    <div class="grid g4 payrun-sum" data-sum></div>
  </form>`;
  const extra = src ? moreMenu([['history', 'Riwayat perubahan']]) : '';
  const m = openModal({ title: src ? `Penggajian ${periodLabel(src.period)}` : 'Proses gaji', size: 'full', body, footer: txnFooter(!src, extra) });
  const f = $('form', m.el);
  let computed = [];
  const recalc = () => {
    computed = [];
    const per = f.period.value || period;
    for (const tr of $$('tr[data-emp]', f)) {
      const e = byId('employees', tr.dataset.emp), on = $('[data-inc]', tr).checked;
      tr.classList.toggle('muted', !on);
      if (!on) { $$('[data-c]', tr).forEach(x => x.textContent = ''); continue; }
      const inp = Object.fromEntries(PAY_INPUTS.map(([k]) => [k, $(`[name=${k}]`, tr).value]));
      const L = computePayLine(e, inp, per, payYTD(e.id, per, src?.id));
      computed.push(L);
      $('[data-c=gross]', tr).textContent = money(L.gross, false); $('[data-c=bpjs]', tr).textContent = money(L.employee, false);
      $('[data-c=pph]', tr).textContent = money(L.pph21, false); $('[data-c=pph]', tr).title = L.method; $('[data-c=net]', tr).innerHTML = `<b>${money(L.net, false)}</b>`;
    }
    const y = per.slice(0, 4);
    const gaps = per.slice(5) === '12' ? computed.map(L => byId('employees', L.employeeId)).filter(e => e && !e.noTax && String(e.priorYear || '') !== y && (e.joinDate || '') < y + '-01-01' && DB.payruns.filter(r => r.id !== src?.id && String(r.period).startsWith(y) && r.period < per && (r.lines || []).some(l => l.employeeId === e.id)).length < 11) : [];
    $('[data-decwarn]', f).innerHTML = gaps.length ? `<div class="alert warn">PPh 21 Desember dihitung setahun. Penghasilan Januari–November untuk <b>${gaps.map(e => esc(e.name)).join(', ')}</b> belum lengkap di BukuKas — isi <b>Saldo awal tahun berjalan</b> di data karyawan agar PPh 21 tidak lebih bayar.</div>` : '';
    const t = payrunTotals({ lines: computed });
    $('[data-t=gross]', f).textContent = money(t.gross, false); $('[data-t=bpjs]', f).textContent = money(t.employee, false); $('[data-t=pph]', f).textContent = money(t.pph21, false); $('[data-t=net]', f).innerHTML = `<b>${money(t.net, false)}</b>`;
    $('[data-sum]', f).innerHTML = [['Beban gaji', t.gross], ['Beban BPJS perusahaan', t.employer], ['Disetor ke BPJS', t.employer + t.employee], ['PPh 21 disetor', t.pph21], ['Total biaya perusahaan', t.gross + t.employer], ['Ditransfer ke karyawan', t.net]].map(([k, v]) => `<div class="card stat"><span class="muted">${k}</span><b>${money(v)}</b></div>`).join('');
  };
  f.addEventListener('input', recalc); f.addEventListener('change', recalc); recalc();
  for (const x of PAYRUN_EXT) if (x.bind) x.bind(f, { run, src, recalc, period: () => f.period.value || period });
  f.addEventListener('click', e => { const s = e.target.closest('[data-slip]'); if (s) printPayslip(id, s.dataset.slip); });
  if (src) {
    $('[data-act=delete]', m.el).onclick = async () => {
      if (!await confirmDialog('Hapus penggajian ini? Jurnal gaji, BPJS, dan PPh 21 periode ini ikut terhapus.', { okText: 'Hapus', danger: true })) return;
      if (!await closeGuard([src.date])) return;
      try { await delRecord('payruns', id); } catch (e) { toast(errMsg(e), 'err'); return; }
      toast('Penggajian dihapus'); m.close(); refresh();
    };
    bindMore(m, 'payrun', id, src);
  }
  const save = async andNew => {
    const d = formData(f);
    if (!d.period) { toast('Isi periode gaji', 'err'); return; }
    if (!computed.length) { toast('Pilih minimal satu karyawan', 'err'); return; }
    if (DB.payruns.some(r => r.id !== id && r.period === d.period) && !await confirmDialog(`Sudah ada penggajian untuk ${periodLabel(d.period)}. Tetap simpan sebagai penggajian tambahan?`, { okText: 'Simpan' })) return;
    if (!await closeGuard([d.date, src?.date])) return;
    const out = Object.assign(src ? structuredClone(src) : { id: uid(), created: new Date().toISOString() }, { period: d.period, date: d.date, payAcct: d.payAcct, number: d.number.trim(), memo: d.memo, salaryAcct: salaryAcctId(), lines: computed });
    for (const x of PAYRUN_EXT) if (x.read) x.read(out, f);
    try { const saved = await saveTxn('payrun', out); toast(`Penggajian ${periodLabel(saved.period)} tersimpan`); } catch (e) { toast(errMsg(e), 'err'); return; }
    m.close(); refresh(); if (andNew) openPayrunForm(null);
  };
  $('[data-act="save-close"]', m.el).onclick = () => save(false);
  $('[data-act="save-new"]', m.el).onclick = () => save(true);
  return m;
}
function payslipHTML(run, L) {
  const co = DB.company, e = byId('employees', L.employeeId) || { name: L.name };
  const row = (k, v, neg) => v ? `<tr><td>${k}</td><td class="num">${neg ? '-' : ''}${money(v)}</td></tr>` : '';
  return `<div class="print-doc slip" style="--pd:${co.invoiceTemplate?.color || '#0e7a4f'}">
    <div class="pd-head"><div>${pdLogo(co)}<h2>${esc(co.legalName || co.name)}</h2><div class="pre">${esc(co.address)}</div></div>
      <div class="pd-title"><h1>SLIP GAJI</h1><table><tr><td>Periode</td><td><b>${periodLabel(run.period)}</b></td></tr><tr><td>Tanggal bayar</td><td>${fmtDateLong(run.date)}</td></tr></table></div></div>
    <div class="grid g2 slip-who"><div><div class="muted">KARYAWAN</div><b>${esc(e.name)}</b><div>${esc([e.employeeNo, e.position, e.dept].filter(Boolean).join(' · '))}</div></div>
      <div><div class="muted">STATUS PAJAK</div><div>PTKP ${esc(e.ptkp || 'TK/0')} · NPWP/NIK ${esc(e.npwp || e.nik || '—')}</div>${e.bankAcct ? `<div>${esc(e.bank)} ${esc(e.bankAcct)}</div>` : ''}</div></div>
    <div class="grid g2"><table class="pd-lines"><thead><tr><th>Penghasilan</th><th class="num">Jumlah</th></tr></thead><tbody>
      ${row('Gaji pokok', L.base)}${row('Tunjangan tetap', L.allowance)}${row('Tunjangan tidak tetap', L.allowanceVar)}${row('Lembur', L.overtime)}${row('Bonus / THR', L.bonus)}${row('Potongan absen', L.deduct, true)}
      <tr class="g"><td><b>Total penghasilan</b></td><td class="num"><b>${money(L.gross)}</b></td></tr></tbody></table>
      <table class="pd-lines"><thead><tr><th>Potongan</th><th class="num">Jumlah</th></tr></thead><tbody>
      ${row('BPJS Kesehatan (1%)', L.kesE)}${row('BPJS JHT (2%)', L.jhtE)}${row('BPJS Jaminan Pensiun (1%)', L.jpE)}${row('PPh 21 (' + esc(L.method || '') + ')', L.pph21)}${row('Potongan lain', L.other)}
      <tr class="g"><td><b>Total potongan</b></td><td class="num"><b>${money(L.employee + L.pph21 + L.other)}</b></td></tr></tbody></table></div>
    <div class="slip-net"><span>GAJI BERSIH DITERIMA</span><b>${money(L.net)}</b></div>
    <p class="muted small">Ditanggung perusahaan (tidak memotong gaji): BPJS Kesehatan ${money(L.kesC)}, JHT ${money(L.jhtC)}, JKK ${money(L.jkk)}, JKM ${money(L.jkm)}, JP ${money(L.jpC)}.</p>
    ${pdSign(co, 'Disetujui,')}
  </div>`;
}
function printPayslip(runId, empId) {
  const run = byId('payruns', runId), L = run?.lines.find(l => l.employeeId === empId); if (!L) return;
  const e = byId('employees', empId);
  const m = openModal({ title: 'Slip gaji · ' + esc(L.name), size: 'xl', body: payslipHTML(run, L), cls: 'printable', footer: `<button class="btn" data-close>Tutup</button>${isRemote() && e?.email ? `<button class="btn" data-mail>${icon('mail', 16)} Kirim ke ${esc(e.email)}</button>` : ''}<button class="btn primary" data-print>${icon('print', 16)} Cetak / PDF</button>` });
  $('[data-print]', m.el).onclick = () => window.print();
  const mb = $('[data-mail]', m.el);
  if (mb) mb.onclick = async () => { mb.disabled = true; try { await apiFetch('POST', '/email/html', { kind: 'payslip', ref: runId + ':' + empId, to: e.email, subject: `Slip gaji ${periodLabel(run.period)} · ${DB.company.name}`, intro: `Yth. ${e.name},\n\nBerikut slip gaji Anda untuk periode ${periodLabel(run.period)}.`, html: payslipHTML(run, L) }); toast('Slip gaji terkirim'); } catch (err) { toast(errMsg(err), 'err'); } finally { mb.disabled = false; } };
}

/* ---------- Klaim biaya karyawan ---------- */
function pageClaims(params) {
  const st = params.status || '';
  const list = DB.expenseClaims.filter(c => !st || (c.status || 'draft') === st).sort((a, b) => b.date.localeCompare(a.date));
  const cnt = k => DB.expenseClaims.filter(c => (c.status || 'draft') === k).length;
  return pageHead('Klaim Biaya', `<button class="btn primary" data-claim-new>${icon('plus', 16)} Klaim baru</button>`) + tabs(PAY_TABS, '#/claims') +
    `<div class="stat-row">${['submitted', 'approved', 'paid'].map(k => `<a class="card stat" href="#/claims?status=${k}"><span class="muted">${CLAIM_STATUS[k][0]}</span><b>${cnt(k)}</b></a>`).join('')}
      <a class="card stat" href="#/account/${sysAcct('reimb')?.id}"><span class="muted">Utang reimbursement</span><b>${money(acctBalance(sysAcct('reimb')?.id))}</b></a></div>
    <div class="filters" data-filters><select class="input" name="status"><option value="">Semua status</option>${Object.entries(CLAIM_STATUS).map(([k, v]) => `<option value="${k}" ${st === k ? 'selected' : ''}>${v[0]}</option>`).join('')}</select></div>` +
    dataTable([
      { h: 'Tanggal', f: c => fmtDate(c.date) },
      { h: 'No.', f: c => `<a href="#" data-open="expenseClaim" data-id="${c.id}">${esc(c.number || '')}</a>` },
      { h: 'Karyawan', f: c => esc(employeeName(c.employeeId)) },
      { h: 'Keperluan', f: c => esc(c.memo || (c.lines || []).map(l => l.desc).filter(Boolean).join(', ')) + ((c.attachments || []).length ? ` ${icon('clip', 13)}` : '') },
      { h: 'Jumlah', cls: 'num', f: c => money(sum(c.lines || [], l => l.amount)) },
      { h: 'Status', f: c => statusPill(claimStatus(c)) },
      { h: '', cls: 'right', f: c => can('admin') && c.status === 'submitted' ? `<button class="btn sm" data-claim-approve="${c.id}">Setujui</button>` : c.status === 'approved' && can('write') ? `<button class="btn sm" data-claim-pay="${c.id}">Bayar</button>` : '' },
    ], list, { empty: 'Belum ada klaim biaya. Karyawan dapat mengajukan penggantian biaya (transport, makan, perjalanan dinas) beserta foto struknya.' });
}
function openClaimForm(id, preset = {}) {
  const src = id ? byId('expenseClaims', id) : null;
  const c = src ? structuredClone(src) : { number: nextNumber('expenseClaim'), date: todayISO(), employeeId: preset.employeeId || '', status: 'draft', lines: [{ acct: '', desc: '', amount: 0 }], memo: '', attachments: preset.attachments || [] };
  const locked = src && ['approved', 'paid'].includes(src.status);
  const expAcct = l => `<select class="input" name="acct" ${locked ? 'disabled' : ''}>${acctOptions(l.acct, a => ['expense', 'oe', 'cogs'].includes(a.type), 'Pilih kategori')}</select>`;
  const lineRow = l => `<tr data-line><td>${expAcct(l)}</td><td><input class="input" name="desc" value="${esc(l.desc)}" ${locked ? 'disabled' : ''}></td><td><input class="input num" type="number" step="any" name="amount" value="${num(l.amount) || ''}" ${locked ? 'disabled' : ''}></td><td>${locked ? '' : `<button class="icon-btn" type="button" data-del-line>${icon('trash', 16)}</button>`}</td></tr>`;
  const st = claimStatus(c);
  const body = `<form onsubmit="return false">
    ${src ? `<div class="alert info">Status: ${statusPill(st)}${c.approvedBy ? ` · disetujui ${esc(c.approvedBy)}` : ''}${c.rejectReason ? ` · alasan: ${esc(c.rejectReason)}` : ''}${c.status === 'paid' ? ` · dibayar ${fmtDate(c.payDate)} dari ${esc(acctName(c.payAcct))}` : ''}</div>` : ''}
    <div class="grid g4">
      ${field('Karyawan *', `<select class="input" name="employeeId" ${locked ? 'disabled' : ''}>${options(activeOnly(DB.employees, c.employeeId), c.employeeId, { blank: 'Pilih karyawan' })}</select>`)}
      ${field('Tanggal', `<input class="input" type="date" name="date" value="${c.date}" ${locked ? 'disabled' : ''}>`)}
      ${field('No.', `<input class="input" name="number" value="${esc(c.number || '')}" ${locked ? 'disabled' : ''}>`)}
      ${field('Keperluan', `<input class="input" name="memo" value="${esc(c.memo || '')}" placeholder="mis. Perjalanan dinas Surabaya">`)}
      ${classFields(c)}
    </div>
    <table class="table lines"><thead><tr><th style="width:34%">Kategori biaya</th><th>Keterangan</th><th class="num" style="width:180px">Jumlah</th><th style="width:40px"></th></tr></thead><tbody data-lines>${c.lines.map(lineRow).join('')}</tbody>
      <tfoot><tr><td colspan="2" class="right"><b>Total</b></td><td class="num"><b data-total></b></td><td></td></tr></tfoot></table>
    ${locked ? '' : '<div class="line-actions"><button class="btn sm" type="button" data-add-line>Tambah baris</button></div>'}
    ${attachBox()}
  </form>`;
  const isAdmin = can('admin');
  const acts = [];
  if (!src || ['draft', 'rejected'].includes(c.status)) acts.push(`<button class="btn" data-claim-act="draft">Simpan draf</button>`, `<button class="btn primary" data-claim-act="submitted">Ajukan</button>`);
  else if (c.status === 'submitted') { acts.push(`<button class="btn" data-claim-act="submitted">Simpan</button>`); if (isAdmin) acts.push(`<button class="btn danger" data-claim-act="rejected">Tolak</button>`, `<button class="btn primary" data-claim-act="approved">Setujui</button>`); }
  else if (c.status === 'approved') acts.push(`<button class="btn primary" data-claim-act="pay">Catat pembayaran</button>`);
  const m = openModal({ title: src ? 'Klaim biaya ' + esc(c.number || '') : 'Klaim biaya baru', size: 'xl', body,
    footer: `<div class="foot-left"><button class="btn ghost" data-close>Tutup</button>${src && !locked ? `<button class="btn ghost danger-text" data-del>${icon('trash', 16)} Hapus</button>` : ''}${src ? moreMenu([['history', 'Riwayat perubahan']]) : ''}</div><div class="foot-right">${acts.join('')}</div>` });
  const f = $('form', m.el), tb = $('[data-lines]', f);
  const getAtt = bindAttach(f, c.attachments);
  const lines = () => $$('tr[data-line]', tb).map(tr => ({ acct: $('[name=acct]', tr).value, desc: $('[name=desc]', tr).value.trim(), amount: round2(num($('[name=amount]', tr).value)) })).filter(l => l.acct || l.amount);
  const recalc = () => $('[data-total]', f).textContent = money(sum(lines(), l => l.amount));
  f.addEventListener('input', recalc); recalc();
  f.addEventListener('click', e => {
    if (e.target.closest('[data-add-line]')) tb.insertAdjacentHTML('beforeend', lineRow({ acct: '', desc: '', amount: 0 }));
    const d = e.target.closest('[data-del-line]'); if (d && $$('tr[data-line]', tb).length > 1) { d.closest('tr').remove(); recalc(); }
  });
  if (src) bindMore(m, 'expenseClaim', id, src);
  const del = $('[data-del]', m.el);
  if (del) del.onclick = async () => { if (!await confirmDialog('Hapus klaim ini?', { okText: 'Hapus', danger: true })) return; try { await delRecord('expenseClaims', id); toast('Klaim dihapus'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
  $$('[data-claim-act]', m.el).forEach(b => b.onclick = async () => {
    const act = b.dataset.claimAct;
    if (act === 'pay') { m.close(); payClaim(id); return; }
    const d = formData(f);
    const out = Object.assign(src ? structuredClone(src) : { id: uid(), created: new Date().toISOString(), submittedBy: API.user?.name || '' }, locked ? { memo: d.memo } : { employeeId: d.employeeId, date: d.date, number: (d.number || '').trim(), memo: d.memo, lines: lines() }, { attachments: getAtt() });
    readClassFields(f, out);
    if (!out.employeeId) { toast('Pilih karyawan', 'err'); return; }
    if (!out.lines.length || out.lines.some(l => !l.acct)) { toast('Setiap baris harus memiliki kategori biaya', 'err'); return; }
    if (act === 'rejected') { const why = await promptDialog('Alasan penolakan:', { title: 'Tolak klaim', okText: 'Tolak' }); if (why == null) return; out.rejectReason = why; }
    if (act === 'approved') { out.approvedBy = API.user?.name || 'Admin'; out.approvedAt = new Date().toISOString(); if (!await closeGuard([out.date])) return; }
    out.status = act;
    try { await saveTxn('expenseClaim', out); } catch (e) { toast(errMsg(e), 'err'); return; }
    toast({ draft: 'Draf klaim tersimpan', submitted: 'Klaim diajukan untuk persetujuan', approved: 'Klaim disetujui', rejected: 'Klaim ditolak' }[act]); m.close(); refresh();
  });
}
async function approveClaim(id) {
  const c = byId('expenseClaims', id); if (!c) return;
  if (!await closeGuard([c.date])) return;
  try { await saveTxn('expenseClaim', Object.assign(structuredClone(c), { status: 'approved', approvedBy: API.user?.name || 'Admin', approvedAt: new Date().toISOString() })); toast('Klaim disetujui'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
}
function payClaim(id) {
  const c = byId('expenseClaims', id); if (!c) return;
  const e = byId('employees', c.employeeId);
  const m = openModal({ title: 'Bayar klaim ' + esc(c.number || ''), size: 'sm', body: `<form onsubmit="return false" class="stack-form"><p>${esc(employeeName(c.employeeId))} · <b>${money(sum(c.lines, l => l.amount))}</b>${e?.bankAcct ? `<br><span class="muted">${esc(e.bank)} ${esc(e.bankAcct)}</span>` : ''}</p>${field('Tanggal bayar', `<input class="input" type="date" name="payDate" value="${todayISO()}">`)}${field('Dibayar dari', `<select class="input" name="payAcct">${acctOptions(firstBank(), isPayAcct, null)}</select>`)}</form>`, footer: `<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Catat pembayaran</button>` });
  $('[data-ok]', m.el).onclick = async () => {
    const d = formData($('form', m.el));
    if (!await closeGuard([d.payDate])) return;
    try { await saveTxn('expenseClaim', Object.assign(structuredClone(c), { status: 'paid', payDate: d.payDate, payAcct: d.payAcct })); } catch (err) { toast(errMsg(err), 'err'); return; }
    toast('Pembayaran klaim dicatat'); m.close(); refresh();
  };
}

/* ---------- Waktu kerja (timesheet) ---------- */
function pageTime(params) {
  const st = params.status || 'unbilled';
  const list = DB.timeEntries.filter(t => (!params.customer || t.customerId === params.customer) && (st === 'all' || (st === 'unbilled' ? t.billable !== false && !t.invoiceId : st === 'billed' ? !!t.invoiceId : t.billable === false))).sort((a, b) => b.date.localeCompare(a.date));
  const unb = DB.timeEntries.filter(t => t.billable !== false && !t.invoiceId);
  const custs = [...new Set(unb.map(t => t.customerId))];
  return pageHead('Waktu Kerja', `<button class="btn primary" data-time-new>${icon('plus', 16)} Catat waktu</button>`) + tabs(PAY_TABS, '#/time') +
    `<div class="stat-row"><div class="card stat"><span class="muted">Jam belum ditagih</span><b>${_nf.format(sum(unb, t => t.hours))}</b></div><div class="card stat"><span class="muted">Nilai belum ditagih</span><b>${money(sum(unb, t => num(t.hours) * num(t.rate)))}</b></div><div class="card stat"><span class="muted">Pelanggan dengan jam belum ditagih</span><b>${custs.length}</b></div></div>
    <div class="filters" data-filters><select class="input" name="status">${[['unbilled', 'Belum ditagih'], ['billed', 'Sudah ditagih'], ['nonbill', 'Tidak ditagihkan'], ['all', 'Semua']].map(([k, v]) => `<option value="${k}" ${st === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <select class="input" name="customer"><option value="">Semua pelanggan</option>${options(DB.customers, params.customer || '')}</select></div>` +
    dataTable([
      { h: 'Tanggal', f: t => fmtDate(t.date) },
      { h: 'Oleh', f: t => esc(employeeName(t.employeeId) || t.userName || '') },
      { h: 'Pelanggan / proyek', f: t => esc(partyName('customer', t.customerId)) + (t.projectId ? `<div class="muted small">${esc(className(t.projectId))}</div>` : '') },
      { h: 'Pekerjaan', f: t => `<a href="#" data-time-edit="${t.id}">${esc(t.desc || '—')}</a>` },
      { h: 'Jam', cls: 'num', f: t => _nf.format(t.hours) },
      { h: 'Tarif', cls: 'num', f: t => money(t.rate) },
      { h: 'Nilai', cls: 'num', f: t => money(num(t.hours) * num(t.rate)) },
      { h: 'Status', f: t => t.invoiceId ? `<a href="#" data-open="invoice" data-id="${t.invoiceId}">${statusPill({ key: 'paid', label: 'Ditagih ' + (getTxn('invoice', t.invoiceId)?.number || '') })}</a>` : t.billable === false ? statusPill({ key: 'closed', label: 'Tidak ditagihkan' }) : statusPill({ key: 'open', label: 'Belum ditagih' }) },
    ], list, { empty: 'Belum ada catatan waktu. Catat jam kerja per pelanggan lalu tagihkan lewat faktur.' }) +
    (custs.length ? `<h3 class="section-title">Siap ditagih</h3><div class="filters">${custs.map(c => `<button class="btn sm" data-bill-unbilled="${c}">${icon('sales', 14)} Faktur untuk ${esc(partyName('customer', c))}</button>`).join('')}</div>` : '');
}
function openTimeForm(id) {
  const src = id ? byId('timeEntries', id) : null;
  const myEmp = DB.employees.find(e => e.email && e.email === API.user?.email);
  const t = src ? { ...src } : { date: todayISO(), employeeId: myEmp?.id || '', customerId: '', projectId: '', hours: 1, rate: 0, desc: '', billable: true };
  const body = `<form onsubmit="return false" class="grid g3">
    ${field('Tanggal', `<input class="input" type="date" name="date" value="${t.date}">`)}
    ${field('Dikerjakan oleh', `<select class="input" name="employeeId">${options(activeOnly(DB.employees, t.employeeId), t.employeeId, { blank: API.user?.name || '—' })}</select>`)}
    ${field('Jam', `<input class="input num" type="number" step="0.25" min="0" name="hours" value="${num(t.hours)}">`)}
    ${field('Pelanggan', `<select class="input" name="customerId">${options(activeOnly(DB.customers, t.customerId), t.customerId, { blank: 'Pilih pelanggan' })}</select>`)}
    ${field('Proyek', `<select class="input" name="projectId">${options(classesOf('project'), t.projectId || '', { blank: '—' })}</select>`)}
    ${field('Tarif per jam', `<input class="input num" type="number" step="any" name="rate" value="${num(t.rate)}">`)}
    ${field('Pekerjaan', `<textarea class="input" name="desc" rows="2">${esc(t.desc)}</textarea>`, 'span3')}
    <label class="check span3"><input type="checkbox" name="billable" ${t.billable !== false ? 'checked' : ''} ${t.invoiceId ? 'disabled' : ''}> Dapat ditagihkan ke pelanggan</label>
    ${t.invoiceId ? `<p class="muted span3">Sudah ditagih pada faktur ${esc(getTxn('invoice', t.invoiceId)?.number || '')}.</p>` : ''}
  </form>`;
  const m = openModal({ title: src ? 'Ubah catatan waktu' : 'Catat waktu', size: 'lg', body, footer: `<div class="foot-left"><button class="btn ghost" data-close>Batal</button>${src && !src.invoiceId ? `<button class="btn ghost danger-text" data-del>${icon('trash', 16)} Hapus</button>` : ''}</div><div class="foot-right"><button class="btn primary" data-ok>Simpan</button></div>` });
  const f = $('form', m.el);
  f.customerId.addEventListener('change', () => { const c = getCustomer(f.customerId.value); if (c?.hourlyRate && !num(f.rate.value)) f.rate.value = c.hourlyRate; });
  const del = $('[data-del]', m.el);
  if (del) del.onclick = async () => { try { await delRecord('timeEntries', id); toast('Catatan dihapus'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
  $('[data-ok]', m.el).onclick = async () => {
    const d = formData(f);
    if (!d.customerId) { toast('Pilih pelanggan', 'err'); return; }
    if (!(num(d.hours) > 0)) { toast('Isi jumlah jam', 'err'); return; }
    const out = Object.assign({}, src || { id: uid(), created: new Date().toISOString() }, { date: d.date, employeeId: d.employeeId, userName: d.employeeId ? '' : API.user?.name || '', customerId: d.customerId, projectId: d.projectId, hours: num(d.hours), rate: num(d.rate), desc: d.desc.trim(), billable: src?.invoiceId ? true : d.billable });
    try { await putRecord('timeEntries', out); } catch (e) { toast(errMsg(e), 'err'); return; }
    toast('Waktu kerja tersimpan'); m.close(); refresh();
  };
}
/* Faktur baru berisi jam & biaya yang belum ditagih */
function invoiceUnbilled(customerId) {
  const { time, exp } = unbilledFor(customerId);
  const lines = [...time.map(unbilledTimeLine), ...exp.map(([t, d]) => unbilledExpLine(t, d))];
  const c = getCustomer(customerId);
  openSalesForm('invoice', null, { _doc: { customerId, email: c?.email || '', billAddr: c?.address || '', terms: c?.terms ?? DB.company.defaultTerms, lines, taxRate: DB.company.taxRate } });
}
const unbilledTimeLine = t => ({ desc: `${fmtDate(t.date)} · ${t.desc || 'Jasa'} (${_nf.format(t.hours)} jam)`, qty: num(t.hours), rate: num(t.rate), taxable: true, timeId: t.id });
const unbilledExpLine = (type, d) => ({ desc: `Biaya ditagihkan ulang: ${d.memo || partyName(type === 'bill' ? 'vendor' : d.payeeType, d.vendorId || d.payeeId) || TXN_TYPES[type].label} (${fmtDate(d.date)})`, qty: 1, rate: round2(purchaseTotals(d).subtotal * fx(d) * (1 + num(d.markup) / 100)), taxable: true, expRef: type + ':' + d.id });

/* ---------- Ekstensi formulir: tagihkan ulang, waktu kerja, persetujuan tagihan ---------- */
formExt({
  types: ['expense', 'bill'],
  fields: (type, doc) => field('Tagihkan ulang ke pelanggan', `<select class="input" name="billCustomerId" ${doc.billedInvoiceId ? 'disabled' : ''}>${options(activeOnly(DB.customers, doc.billCustomerId), doc.billCustomerId || '', { blank: '— Tidak —' })}</select>`) +
    `<label class="field" data-markup ${doc.billCustomerId ? '' : 'hidden'}><span>Markup (%)</span><input class="input num" type="number" step="any" name="markup" value="${num(doc.markup) || ''}" ${doc.billedInvoiceId ? 'disabled' : ''}></label>`,
  bind: ({ f }) => f.billCustomerId && f.billCustomerId.addEventListener('change', () => $('[data-markup]', f).hidden = !f.billCustomerId.value),
  read: (type, f, out, doc) => { if (!doc.billedInvoiceId && f.billCustomerId) { out.billCustomerId = f.billCustomerId.value; out.markup = out.billCustomerId ? num(f.markup.value) : 0; } return true; },
});
formExt({
  types: ['invoice'],
  bind: ({ f, isNew, addLine, m }) => {
    if (!isNew) return;
    const box = document.createElement('div'); box.className = 'alert info'; box.hidden = true;
    $('.txn-top', f).after(box);
    const show = () => {
      const cid = f.customerId.value, { time, exp } = cid ? unbilledFor(cid) : { time: [], exp: [] };
      const already = new Set($$('[name=lmeta]', f).map(i => i.value));
      const n = time.length + exp.length;
      box.hidden = !n || [...already].some(v => v.includes('timeId') || v.includes('expRef'));
      if (n) box.innerHTML = `${icon('repeat', 15)} Ada <b>${time.length} catatan waktu</b> (${_nf.format(sum(time, t => t.hours))} jam) dan <b>${exp.length} biaya</b> yang dapat ditagihkan ke pelanggan ini. <button class="btn sm" type="button" data-add-unbilled>Tambahkan ke faktur</button>`;
    };
    f.customerId.addEventListener('change', show); show();
    box.addEventListener('click', e => { if (!e.target.closest('[data-add-unbilled]')) return; const { time, exp } = unbilledFor(f.customerId.value); time.forEach(t => addLine(unbilledTimeLine(t))); exp.forEach(([t, d]) => addLine(unbilledExpLine(t, d))); box.hidden = true; });
  },
  after: (type, saved, isNew, old) => {
    const ops = [], now = new Set(), refs = new Set();
    for (const l of saved.lines || []) { if (l.timeId) now.add(l.timeId); if (l.expRef) refs.add(l.expRef); }
    for (const id of now) { const t = byId('timeEntries', id); if (t && t.invoiceId !== saved.id) ops.push({ coll: 'timeEntries', data: Object.assign({}, t, { invoiceId: saved.id }) }); }
    for (const t of DB.timeEntries) if (t.invoiceId === saved.id && !now.has(t.id)) ops.push({ coll: 'timeEntries', data: Object.assign({}, t, { invoiceId: '' }) });
    for (const r of refs) { const [ty, id] = r.split(':'); const d = getTxn(ty, id); if (d && d.billedInvoiceId !== saved.id) ops.push({ coll: COLLECTION[ty], data: Object.assign({}, d, { billedInvoiceId: saved.id }) }); }
    for (const [ty, list] of [['expense', DB.expenses], ['bill', DB.bills]]) for (const d of list) if (d.billedInvoiceId === saved.id && !refs.has(ty + ':' + d.id)) ops.push({ coll: COLLECTION[ty], data: Object.assign({}, d, { billedInvoiceId: '' }) });
    return ops;
  },
  unlink: (type, doc) => [
    ...DB.timeEntries.filter(t => t.invoiceId === doc.id).map(t => ({ coll: 'timeEntries', data: Object.assign({}, t, { invoiceId: '' }) })),
    ...[['expense', DB.expenses], ['bill', DB.bills]].flatMap(([ty, list]) => list.filter(d => d.billedInvoiceId === doc.id).map(d => ({ coll: COLLECTION[ty], data: Object.assign({}, d, { billedInvoiceId: '' }) }))),
  ],
});
formExt({
  types: ['bill'],
  fields: (type, doc) => {
    if (!approvalLimit()) return '';
    const st = doc.approval?.status;
    return `<div class="field" data-approval><span>Persetujuan (≥ ${money(approvalLimit())})</span><div>${st === 'approved' ? statusPill({ key: 'paid', label: 'Disetujui ' + (doc.approval.by || '') }) : `<span data-apst>${statusPill({ key: 'open', label: 'Perlu persetujuan' })}</span>`}
      ${can('admin') && st !== 'approved' ? `<label class="check"><input type="checkbox" name="approveNow"> Setujui sekarang</label>` : ''}</div></div>`;
  },
  read: (type, f, out, doc) => {
    if (!billNeedsApproval(out)) { delete out.approval; return true; }
    const old = doc.id ? getTxn('bill', doc.id) : null;
    const same = old && round2(purchaseTotal(old) * fx(old)) === round2(purchaseTotal(out) * fx(out));
    if (f.approveNow?.checked) out.approval = { status: 'approved', by: API.user?.name || 'Admin', at: new Date().toISOString() };
    else if (old?.approval?.status === 'approved' && same) out.approval = old.approval;
    else out.approval = { status: 'pending', requestedBy: API.user?.name || '', at: new Date().toISOString() };
    return true;
  },
});
async function approveBill(id) {
  const b = getTxn('bill', id); if (!b) return;
  try { await saveTxn('bill', Object.assign(structuredClone(b), { approval: { status: 'approved', by: API.user?.name || 'Admin', at: new Date().toISOString() } })); toast('Tagihan disetujui'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
}
function pendingBillApprovals() { return DB.bills.filter(b => billNeedsApproval(b) && b.approval?.status !== 'approved' && billBalance(b) > 0); }

/* Laporan penggajian */
REPORTS.push({ group: 'Penggajian', items: [
  ['pay_sum', 'Rekap Gaji per Karyawan', 'Bruto, BPJS, PPh 21, dan gaji bersih per karyawan dalam periode.'],
  ['pay_bpjs', 'Rekap Iuran BPJS', 'Iuran BPJS Kesehatan & Ketenagakerjaan per periode gaji.'],
  ['claims_rep', 'Klaim Biaya Karyawan', 'Klaim biaya per karyawan beserta statusnya.'],
  ['time_rep', 'Waktu Kerja per Pelanggan', 'Jam kerja, nilai, dan status penagihan per pelanggan.'],
] });
Object.assign(REPORT_META, { pay_sum: { title: 'Rekap Gaji per Karyawan', desc: '' }, pay_bpjs: { title: 'Rekap Iuran BPJS', desc: '' }, claims_rep: { title: 'Klaim Biaya Karyawan', desc: '' }, time_rep: { title: 'Waktu Kerja per Pelanggan', desc: '' } });
Object.assign(REPORT_EXT, {
  pay_sum(r, { range }) {
    const by = {};
    for (const run of DB.payruns) { if (run.date < range.from || run.date > range.to) continue; for (const l of run.lines || []) { const x = by[l.employeeId] || (by[l.employeeId] = { name: l.name, gross: 0, bruto: 0, employee: 0, employer: 0, pph21: 0, net: 0, n: 0 }); x.gross += num(l.gross); x.bruto += num(l.bruto); x.employee += num(l.employee); x.employer += num(l.employer); x.pph21 += num(l.pph21); x.net += num(l.net); x.n++; } }
    const rows = Object.values(by).sort((a, b) => a.name.localeCompare(b.name));
    const cols = [{ h: 'Karyawan', f: x => esc(x.name) }, { h: 'Bulan', cls: 'num', f: x => x.n }, { h: 'Gaji bruto', cls: 'num', f: x => money(x.gross, false) }, { h: 'Bruto PPh 21', cls: 'num', f: x => money(x.bruto, false) }, { h: 'BPJS karyawan', cls: 'num', f: x => money(x.employee, false) }, { h: 'BPJS perusahaan', cls: 'num', f: x => money(x.employer, false) }, { h: 'PPh 21', cls: 'num', f: x => money(x.pph21, false) }, { h: 'Gaji bersih', cls: 'num', f: x => money(x.net, false) }];
    const t = k => money(sum(rows, x => x[k]), false);
    r.html = gridTable(cols, rows, `<tr class="k-grand"><td>Total</td><td></td><td class="num">${t('gross')}</td><td class="num">${t('bruto')}</td><td class="num">${t('employee')}</td><td class="num">${t('employer')}</td><td class="num">${t('pph21')}</td><td class="num">${t('net')}</td></tr>`);
    r.csv = gridCSV(cols, rows);
  },
  pay_bpjs(r, { range }) {
    const rows = DB.payruns.filter(x => x.date >= range.from && x.date <= range.to).sort((a, b) => a.period.localeCompare(b.period)).map(run => { const s = k => sum(run.lines || [], l => l[k]); return { p: run.period, kes: s('kesC') + s('kesE'), jht: s('jhtC') + s('jhtE'), jkk: s('jkk'), jkm: s('jkm'), jp: s('jpC') + s('jpE') }; });
    const cols = [{ h: 'Periode', f: x => periodLabel(x.p) }, { h: 'BPJS Kesehatan', cls: 'num', f: x => money(x.kes, false) }, { h: 'JHT', cls: 'num', f: x => money(x.jht, false) }, { h: 'JKK', cls: 'num', f: x => money(x.jkk, false) }, { h: 'JKM', cls: 'num', f: x => money(x.jkm, false) }, { h: 'JP', cls: 'num', f: x => money(x.jp, false) }, { h: 'Total disetor', cls: 'num', f: x => money(x.kes + x.jht + x.jkk + x.jkm + x.jp, false) }];
    r.html = gridTable(cols, rows); r.csv = gridCSV(cols, rows);
  },
  claims_rep(r, { range }) {
    const rows = DB.expenseClaims.filter(c => c.date >= range.from && c.date <= range.to).sort((a, b) => a.date.localeCompare(b.date));
    const cols = [{ h: 'Tanggal', f: c => fmtDate(c.date) }, { h: 'No.', f: c => `<a href="#" data-open="expenseClaim" data-id="${c.id}">${esc(c.number || '')}</a>` }, { h: 'Karyawan', f: c => esc(employeeName(c.employeeId)) }, { h: 'Keperluan', f: c => esc(c.memo || '') }, { h: 'Status', f: c => claimStatus(c).label }, { h: 'Jumlah', cls: 'num', f: c => money(sum(c.lines || [], l => l.amount), false) }];
    r.html = gridTable(cols, rows); r.csv = gridCSV(cols, rows);
  },
  time_rep(r, { range }) {
    const by = {};
    for (const t of DB.timeEntries) { if (t.date < range.from || t.date > range.to) continue; const x = by[t.customerId] || (by[t.customerId] = { name: partyName('customer', t.customerId), h: 0, v: 0, bh: 0, uh: 0, uv: 0 }); const v = num(t.hours) * num(t.rate); x.h += num(t.hours); x.v += v; if (t.invoiceId) x.bh += num(t.hours); else if (t.billable !== false) { x.uh += num(t.hours); x.uv += v; } }
    const rows = Object.values(by).sort((a, b) => b.v - a.v);
    const cols = [{ h: 'Pelanggan', f: x => esc(x.name) }, { h: 'Total jam', cls: 'num', f: x => _nf.format(x.h) }, { h: 'Nilai', cls: 'num', f: x => money(x.v, false) }, { h: 'Jam ditagih', cls: 'num', f: x => _nf.format(x.bh) }, { h: 'Jam belum ditagih', cls: 'num', f: x => _nf.format(x.uh) }, { h: 'Nilai belum ditagih', cls: 'num', f: x => money(x.uv, false) }];
    r.html = gridTable(cols, rows); r.csv = gridCSV(cols, rows);
  },
});
Object.assign(OPEN_EXT, { payrun: id => openPayrunForm(id), expenseClaim: (id, preset) => openClaimForm(id, preset) });
