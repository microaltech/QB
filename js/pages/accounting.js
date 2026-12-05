'use strict';
/* =========================================================
   Perbankan, Bagan Akun, Register akun, Jurnal, Pajak
   ========================================================= */
function registerRows(acctId, from, to) {
  const a = getAcct(acctId);
  const sign = isDebitNormal(a.type) ? 1 : -1;
  let run = from ? acctBalance(acctId, null, addDays(from, -1)) : 0;
  const opening = run;
  const rows = [];
  for (const p of ledger()) {
    if (p.acct !== acctId) continue;
    if (from && p.date < from) continue;
    if (to && p.date > to) continue;
    run = round2(run + sign * (p.dr - p.cr));
    rows.push({ ...p, bal: run });
  }
  return { opening, rows: rows.reverse() };
}
function registerTable(acctId, params, { bankStyle = false } = {}) {
  const p = params.p || 'last12';
  const { from, to } = p === 'custom' ? { from: params.from, to: params.to } : periodRange(p);
  const q = (params.q || '').toLowerCase();
  const { opening, rows } = registerRows(acctId, from, to);
  const list = rows.filter(r => !q || [r.name, r.num, r.memo].some(x => String(x || '').toLowerCase().includes(q)));
  const a = getAcct(acctId);
  const debitLbl = bankStyle ? (a.type === 'cc' ? 'Pembayaran' : 'Setoran') : 'Debit';
  const creditLbl = bankStyle ? (a.type === 'cc' ? 'Tagihan' : 'Penarikan') : 'Kredit';
  return `<div class="filters" data-filters>${periodSelect('p', p, ['all', 'this_month', 'last_month', 'last30', 'this_quarter', 'this_year', 'last_year', 'last12', 'custom'])}
    ${p === 'custom' ? `<input class="input" type="date" name="from" value="${params.from || ''}"><input class="input" type="date" name="to" value="${params.to || ''}">` : ''}
    <input class="input search" name="q" placeholder="Cari nama / nomor / memo" value="${esc(params.q || '')}"></div>` +
    dataTable([
      { h: 'Tanggal', f: r => fmtDate(r.date) },
      { h: 'Jenis / No.', f: r => `<a href="#" data-open="${r.type}" data-id="${r.id}">${TXN_TYPES[r.type].label}</a> <span class="muted">${esc(r.num || '')}</span>` },
      { h: 'Nama', f: r => esc(r.name) },
      { h: 'Memo', cls: 'muted ellipsis', f: r => esc(r.memo) },
      { h: debitLbl, cls: 'num', f: r => r.dr ? money(r.dr) : '' },
      { h: creditLbl, cls: 'num', f: r => r.cr ? money(r.cr) : '' },
      { h: 'Saldo', cls: 'num', f: r => `<span class="${r.bal < 0 ? 'neg' : ''}">${money(r.bal)}</span>` },
    ], list, { empty: 'Tidak ada transaksi pada periode ini.', foot: from && from > '1900-01-01' ? `<tr><td colspan="6" class="muted">Saldo awal per ${fmtDate(from)}</td><td class="num">${money(opening)}</td></tr>` : '' });
}

function pageBanking(params) {
  const accts = DB.accounts.filter(a => isPayAcct(a) && a.active !== false);
  const sel = params.acct && getAcct(params.acct) ? params.acct : accts[0]?.id;
  if (!sel) return pageHead('Perbankan') + `<div class="empty">Belum ada akun bank. <a href="#" data-acct-new>Tambah akun</a></div>`;
  const a = getAcct(sel);
  const bal = acctBalance(sel);
  const T = todayISO();
  const inflow = sum(ledger().filter(p => p.acct === sel && p.date >= addDays(T, -29) && p.date <= T), p => p.dr);
  const outflow = sum(ledger().filter(p => p.acct === sel && p.date >= addDays(T, -29) && p.date <= T), p => p.cr);
  return pageHead('Perbankan', newMenuButton([['expense', 'Pengeluaran'], ['deposit', 'Setoran'], ['transfer', 'Transfer'], ['journal', 'Jurnal umum']], 'Transaksi baru') + ` <button class="btn" data-acct-new="bank">${icon('plus', 16)} Akun bank</button>`) +
    `<div class="bank-cards">${accts.map(x => { const b = acctBalance(x.id); return `<a class="card bank-card ${x.id === sel ? 'active' : ''}" href="#/banking?acct=${x.id}">
        <span class="muted small">${ATYPE[x.type].label}</span><b>${esc(x.name)}</b><span class="bc-bal ${b < 0 ? 'neg' : ''}">${money(b)}</span><span class="muted small">Saldo di buku</span></a>`; }).join('')}</div>
    <div class="stat-row">
      <div class="card stat"><span class="muted">Saldo ${esc(a.name)}</span><b class="${bal < 0 ? 'neg' : ''}">${money(bal)}</b></div>
      <div class="card stat"><span class="muted">${a.type === 'cc' ? 'Pembayaran' : 'Uang masuk'} · 30 hari</span><b class="pos">${money(inflow)}</b></div>
      <div class="card stat"><span class="muted">${a.type === 'cc' ? 'Pemakaian' : 'Uang keluar'} · 30 hari</span><b>${money(outflow)}</b></div>
    </div>
    <h3 class="section-title">Register ${esc(a.name)}</h3>` + registerTable(sel, params, { bankStyle: true });
}

function pageAccounts(params) {
  const q = (params.q || '').toLowerCase();
  const bal = balancesMap();
  const list = DB.accounts.filter(a => (params.inactive === '1' || a.active !== false) && (!params.type || a.type === params.type) && (!q || [a.name, a.code, a.desc].some(x => String(x || '').toLowerCase().includes(q))));
  const order = Object.fromEntries(ACCOUNT_TYPES.map((t, i) => [t.key, i]));
  list.sort((a, b) => order[a.type] - order[b.type] || String(a.code).localeCompare(String(b.code)));
  const plType = t => ['income', 'oi', 'cogs', 'expense', 'oe'].includes(t);
  return pageHead('Bagan Akun', `<button class="btn" data-new="journal">Jurnal umum</button><button class="btn primary" data-acct-new>${icon('plus', 16)} Akun baru</button>`) +
    tabs([['#/accounts', 'Bagan Akun'], ['#/journals', 'Jurnal Umum'], ['#/tax', 'Pajak']], '#/accounts') +
    `<div class="filters" data-filters>
      <select class="input" name="type"><option value="">Semua tipe</option>${ACCOUNT_TYPES.map(t => `<option value="${t.key}" ${params.type === t.key ? 'selected' : ''}>${t.label}</option>`).join('')}</select>
      <input class="input search" name="q" placeholder="Cari nama atau kode akun" value="${esc(params.q || '')}">
      <label class="check"><input type="checkbox" name="inactive" value="1" ${params.inactive === '1' ? 'checked' : ''}> Tampilkan nonaktif</label>
    </div>` +
    dataTable([
      { h: 'Kode', f: a => esc(a.code) },
      { h: 'Nama', f: a => `<a href="#/account/${a.id}"><b>${esc(a.name)}</b></a>${a.sys ? ' <span class="pill">Sistem</span>' : ''}${a.active === false ? ' <span class="pill">Nonaktif</span>' : ''}${a.desc ? `<div class="muted small">${esc(a.desc)}</div>` : ''}` },
      { h: 'Tipe', f: a => ATYPE[a.type].label },
      { h: 'Saldo', cls: 'num', f: a => plType(a.type) ? `<span class="muted" title="Akun laba rugi: total sepanjang waktu">${money(bal[a.id])}</span>` : `<span class="${bal[a.id] < 0 ? 'neg' : ''}">${money(bal[a.id])}</span>` },
      { h: 'Tindakan', cls: 'right', f: a => `<a class="btn sm link" href="#/account/${a.id}">${['bank', 'cc'].includes(a.type) ? 'Lihat register' : 'Riwayat'}</a><button class="btn sm link" data-acct-edit="${a.id}">Ubah</button>${!a.sys && !ledger().some(p => p.acct === a.id) ? `<button class="btn sm link danger-text" data-acct-del="${a.id}">Hapus</button>` : ''}` },
    ], list);
}
function pageAccount(id, params) {
  const a = getAcct(id);
  if (!a) return `<div class="empty">Akun tidak ditemukan.</div>`;
  return `<div class="crumbs"><a href="#/accounts">Bagan Akun</a> ›</div>` +
    pageHead(esc(a.name), `<button class="btn" data-acct-edit="${a.id}">${icon('edit', 16)} Ubah</button>`, `${esc(a.code)} · ${ATYPE[a.type].label} · Saldo saat ini <b>${money(acctBalance(id))}</b>`) +
    registerTable(id, params, { bankStyle: ['bank', 'cc'].includes(a.type) });
}
function pageJournals(params) {
  const rows = DB.journals.filter(j => { const { from, to } = periodRange(params.p || 'all'); return j.date >= from && j.date <= to; }).sort((a, b) => b.date.localeCompare(a.date));
  return pageHead('Jurnal Umum', `<button class="btn primary" data-new="journal">${icon('plus', 16)} Jurnal baru</button>`) +
    tabs([['#/accounts', 'Bagan Akun'], ['#/journals', 'Jurnal Umum'], ['#/tax', 'Pajak']], '#/journals') +
    `<div class="filters" data-filters>${periodSelect('p', params.p || 'all', ['all', 'this_month', 'last_month', 'this_quarter', 'this_year', 'last_year'])}</div>` +
    dataTable([
      { h: 'Tanggal', f: j => fmtDate(j.date) },
      { h: 'No.', f: j => `<a href="#" data-open="journal" data-id="${j.id}">${esc(j.number)}</a>` },
      { h: 'Memo', f: j => esc(j.memo) },
      { h: 'Akun', cls: 'muted small', f: j => j.lines.map(l => esc(acctName(l.acct))).slice(0, 3).join(', ') + (j.lines.length > 3 ? ` +${j.lines.length - 3}` : '') },
      { h: 'Jumlah', cls: 'num', f: j => money(sum(j.lines, l => l.debit)) },
    ], rows, { empty: 'Belum ada jurnal umum.' });
}
function pageTax(params) {
  const tax = sysAcct('tax');
  const year = +(params.y || todayISO().slice(0, 4));
  const rows = [];
  for (let m = 1; m <= 12; m++) {
    const s = `${year}-${String(m).padStart(2, '0')}-01`, e = monthEnd(s);
    const P = ledger().filter(p => p.acct === tax.id && p.date >= s && p.date <= e);
    const collected = sum(P.filter(p => p.type === 'invoice' || p.type === 'salesReceipt'), p => p.cr - p.dr);
    const paid = sum(P.filter(p => !['invoice', 'salesReceipt'].includes(p.type)), p => p.dr - p.cr);
    const base = sum([...DB.invoices, ...DB.salesReceipts].filter(d => d.date >= s && d.date <= e), d => { const t = salesTotals(d); return t.tax ? t.subtotal - t.discount : 0; });
    rows.push({ label: MONTHS_LONG[m - 1], s, base, collected, paid });
  }
  const out = acctBalance(tax.id);
  return pageHead('Pajak', `<button class="btn primary" data-new="expense">Catat setoran pajak</button>`) +
    tabs([['#/accounts', 'Bagan Akun'], ['#/journals', 'Jurnal Umum'], ['#/tax', 'Pajak']], '#/tax') +
    `<div class="stat-row"><div class="card stat"><span class="muted">${esc(DB.company.taxName)} terutang saat ini</span><b>${money(out)}</b></div>
     <div class="card stat"><span class="muted">Tarif default</span><b>${num(DB.company.taxRate)}%</b></div>
     <div class="card stat"><span class="muted">Akun pajak</span><b><a href="#/account/${tax.id}">${esc(tax.name)}</a></b></div></div>
     <p class="muted small">Untuk mencatat setoran pajak, buat <b>Pengeluaran</b> dengan kategori <b>${esc(tax.name)}</b>.</p>
     <div class="filters" data-filters><select class="input" name="y">${[2, 1, 0].map(i => +todayISO().slice(0, 4) - i).map(y => `<option ${y === year ? 'selected' : ''}>${y}</option>`).join('')}</select></div>` +
    dataTable([
      { h: 'Masa pajak', f: r => `${r.label} ${year}` },
      { h: 'DPP (penjualan kena pajak)', cls: 'num', f: r => money(r.base) },
      { h: esc(DB.company.taxName) + ' dipungut', cls: 'num', f: r => money(r.collected) },
      { h: 'Disetor / penyesuaian', cls: 'num', f: r => money(r.paid) },
      { h: 'Neto', cls: 'num', f: r => money(r.collected - r.paid) },
    ], rows, { foot: `<tr><td><b>Total</b></td><td class="num"><b>${money(sum(rows, r => r.base))}</b></td><td class="num"><b>${money(sum(rows, r => r.collected))}</b></td><td class="num"><b>${money(sum(rows, r => r.paid))}</b></td><td class="num"><b>${money(sum(rows, r => r.collected - r.paid))}</b></td></tr>` });
}
