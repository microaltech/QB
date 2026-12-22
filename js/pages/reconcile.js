'use strict';
/* =========================================================
   Rekonsiliasi bank
   ========================================================= */
let RECON = null; // sesi kerja: { id, acct, statementDate, endingBalance, cleared: Map(key → amt kas) }
const natAmt = (acct, amt) => isDebitNormal(acct.type) ? amt : -amt; // ke arah saldo normal akun

function pageReconcileStart(params) {
  const accts = bankAccounts();
  const sel = params.acct && getAcct(params.acct) ? params.acct : accts[0]?.id;
  if (!sel) return pageHead('Rekonsiliasi') + '<div class="empty">Belum ada akun bank.</div>';
  const a = getAcct(sel);
  const last = lastReconciliation(sel), draft = draftReconciliation(sel);
  const disc = reconDiscrepancies(sel);
  const hist = DB.reconciliations.filter(r => r.acct === sel && r.status === 'done').sort((x, y) => y.statementDate.localeCompare(x.statementDate) || String(y.completedAt).localeCompare(String(x.completedAt)));
  const w = can('write');
  const suggestDate = last ? monthEnd(addMonths(last.statementDate, 1)) : monthEnd(addMonths(todayISO(), -1));
  return `<div class="crumbs"><a href="#/banking?acct=${sel}">Perbankan</a> ›</div>` + pageHead('Rekonsiliasi akun') + `
  <div class="recon-start">
    <div class="card">
      <h3>Akun mana yang ingin Anda rekonsiliasi?</h3>
      <div class="grid g2">${field('Akun', `<select class="input" data-recon-acct>${options(accts, sel, { label: acctLabel })}</select>`)}
        <div class="muted small" style="align-self:end;padding-bottom:10px">${last ? `Terakhir direkonsiliasi per <b>${fmtDate(last.statementDate)}</b>, saldo akhir <b>${money(last.endingBalance)}</b>` : 'Belum pernah direkonsiliasi'}</div></div>
      ${disc.length ? `<div class="alert warn"><b>Perhatian:</b> ${disc.length} transaksi yang sudah direkonsiliasi telah diubah atau dihapus sejak direkonsiliasi, sehingga saldo awal tidak lagi cocok.
        <ul>${disc.slice(0, 6).map(d => `<li>${d.txn ? `<a href="#" data-open="${d.txn.type}" data-id="${d.txn.id}">${TXN_TYPES[d.txn.type].label} ${esc(d.txn.num || '')}</a>` : esc(d.key) + ' (dihapus)'}: ${money(natAmt(a, d.was))} → ${money(natAmt(a, d.now))}</li>`).join('')}</ul></div>` : ''}
      ${w ? (draft ? `<div class="alert info">Ada rekonsiliasi yang belum selesai untuk rekening koran per <b>${fmtDate(draft.statementDate)}</b> (saldo ${money(draft.endingBalance)}).
          <div class="actions" style="margin-top:10px"><a class="btn primary" href="#/reconcile/run?acct=${sel}">Lanjutkan rekonsiliasi</a><button class="btn ghost danger-text" data-recon-discard="${draft.id}">Buang draf</button></div></div>`
        : `<h3 style="margin-top:20px">Masukkan data dari rekening koran Anda</h3>
          <form class="grid g3" data-recon-form onsubmit="return false">
            ${field('Saldo awal', `<input class="input num" value="${money(last ? last.endingBalance : 0, false)}" disabled>`)}
            ${field('Saldo akhir rekening koran *', '<input class="input num" type="number" step="any" name="endingBalance" required>')}
            ${field('Tanggal akhir rekening koran *', `<input class="input" type="date" name="statementDate" value="${suggestDate > todayISO() ? todayISO() : suggestDate}">`)}
          </form>
          <div class="right"><button class="btn primary" data-recon-begin="${sel}">Mulai rekonsiliasi</button></div>`) : ''}
    </div>
    <div class="card recon-tip"><h3>Cara kerja</h3><ol class="small">
      <li>Siapkan rekening koran (atau mutasi) dari bank untuk satu periode.</li>
      <li>Isi saldo akhir dan tanggal akhir sesuai rekening koran.</li>
      <li>Centang setiap transaksi di BukuKas yang juga muncul di rekening koran. Transaksi yang sudah dicocokkan dari impor mutasi otomatis tercentang.</li>
      <li>Bila <b>Selisih = 0</b>, klik <b>Selesai</b>. Pembukuan Anda sesuai dengan bank.</li></ol></div>
  </div>
  <h3 class="section-title">Riwayat rekonsiliasi · ${esc(a.name)}</h3>
  ${dataTable([
    { h: 'Periode s/d', f: r => fmtDate(r.statementDate) },
    { h: 'Saldo awal', cls: 'num', f: r => money(r.beginningBalance) },
    { h: 'Saldo akhir', cls: 'num', f: r => money(r.endingBalance) },
    { h: 'Transaksi', cls: 'num', f: r => r.cleared.length },
    { h: 'Penyesuaian', cls: 'num', f: r => r.adjustment ? `<span class="warn">${money(r.adjustment)}</span>` : '' },
    { h: 'Diselesaikan', cls: 'muted small', f: r => `${r.completedAt ? new Date(r.completedAt).toLocaleString('id-ID') : ''}${r.completedBy ? ' · ' + esc(r.completedBy) : ''}` },
    { h: '', cls: 'right', f: (r, i) => `<button class="btn sm link" data-recon-report="${r.id}">Lihat laporan</button>${w && r === hist[0] ? `<button class="btn sm link danger-text" data-recon-undo="${r.id}">Batalkan</button>` : ''}` },
  ], hist, { empty: 'Belum ada riwayat rekonsiliasi.' })}`;
}

function pageReconcileRun(params) {
  const a = getAcct(params.acct);
  if (!a) return '<div class="empty">Akun tidak ditemukan.</div>';
  const draft = draftReconciliation(a.id);
  if (!draft) { setTimeout(() => location.hash = '#/reconcile?acct=' + a.id); return ''; }
  if (!RECON || RECON.id !== draft.id || RECON.rev !== draft.updatedAt) RECON = { id: draft.id, rev: draft.updatedAt, acct: a.id, statementDate: draft.statementDate, endingBalance: draft.endingBalance, cleared: new Map(draft.cleared.map(c => [c.k, c.amt])) };
  const last = lastReconciliation(a.id);
  const begin = last ? last.endingBalance : 0;
  const recMap = reconciledMap(a.id);
  const fed = matchedKeys(a.id);
  const items = bankTxns(a.id).filter(t => t.date <= RECON.statementDate && !recMap.has(t.key));
  for (const k of [...RECON.cleared.keys()]) if (!items.some(t => t.key === k)) RECON.cleared.delete(k); // transaksi sudah dihapus
  const view = params.view || 'all', q = (params.q || '').toLowerCase();
  const shown = items.filter(t => (view === 'all' || (view === 'in') === (t.amt > 0)) && (!q || [t.name, t.num, t.memo, String(Math.abs(t.amt))].some(x => String(x || '').toLowerCase().includes(q))));
  const w = can('write');
  return `<div class="crumbs"><a href="#/reconcile?acct=${a.id}">Rekonsiliasi</a> ›</div>` +
    pageHead(`Rekonsiliasi ${esc(a.name)}`, w ? `<button class="btn ghost" data-recon-edit>Ubah info rekening koran</button><button class="btn" data-recon-save>Simpan untuk nanti</button><button class="btn primary" data-recon-finish>Selesai sekarang</button>` : '', `Rekening koran per <b>${fmtDateLong(RECON.statementDate)}</b>`) +
    `<div class="card recon-bar" data-recon-bar>${reconSummaryHTML(a, begin)}</div>
    <div class="filters" data-filters>
      <select class="input" name="view"><option value="all" ${view === 'all' ? 'selected' : ''}>Semua transaksi</option><option value="out" ${view === 'out' ? 'selected' : ''}>${a.type === 'cc' ? 'Tagihan' : 'Pembayaran / keluar'}</option><option value="in" ${view === 'in' ? 'selected' : ''}>${a.type === 'cc' ? 'Pembayaran' : 'Setoran / masuk'}</option></select>
      <input class="input search" name="q" placeholder="Cari nama, nomor, jumlah" value="${esc(params.q || '')}">
      ${w ? '<div class="grow"></div><button class="btn sm" data-recon-all>Centang semua yang tampil</button><button class="btn sm ghost" data-recon-none>Hapus centang</button>' : ''}
    </div>` +
    (shown.length ? `<div class="table-wrap"><table class="table recon-table"><thead><tr><th style="width:40px"></th><th>Tanggal</th><th>Jenis / No.</th><th>Nama</th><th>Memo</th><th class="num">${outLabel(a)}</th><th class="num">${inLabel(a)}</th></tr></thead><tbody>
      ${shown.map(t => `<tr class="${RECON.cleared.has(t.key) ? 'cleared' : ''}" data-rk="${t.key}"><td><input type="checkbox" data-rchk ${RECON.cleared.has(t.key) ? 'checked' : ''} ${w ? '' : 'disabled'}></td>
        <td class="nowrap">${fmtDate(t.date)}</td><td><a href="#" data-open="${t.type}" data-id="${t.id}">${TXN_TYPES[t.type].label}</a> <span class="muted">${esc(t.num || '')}</span>${fed.has(t.key) ? ' <span class="pill st-paid" title="Sudah dicocokkan dengan mutasi bank yang diimpor">Mutasi</span>' : ''}</td>
        <td>${esc(t.name)}</td><td class="muted ellipsis">${esc(t.memo)}</td>
        <td class="num">${t.amt < 0 ? money(-t.amt) : ''}</td><td class="num">${t.amt > 0 ? money(t.amt) : ''}</td></tr>`).join('')}
    </tbody></table></div>` : '<div class="empty">Tidak ada transaksi yang belum direkonsiliasi sampai tanggal ini.</div>');
}
function reconCalc(a, begin) {
  let nIn = 0, nOut = 0, tIn = 0, tOut = 0;
  for (const amt of RECON.cleared.values()) { if (amt > 0) { nIn++; tIn += amt; } else { nOut++; tOut += -amt; } }
  const cleared = round2(begin + natAmt(a, round2(tIn - tOut)));
  return { nIn, nOut, tIn: round2(tIn), tOut: round2(tOut), cleared, diff: round2(RECON.endingBalance - cleared) };
}
function reconSummaryHTML(a, begin) {
  const c = reconCalc(a, begin);
  const cc = a.type === 'cc';
  return `<div class="rb-item"><span>Saldo akhir rekening koran</span><b>${money(RECON.endingBalance)}</b></div>
    <div class="rb-op">−</div>
    <div class="rb-item"><span>Saldo tercentang</span><b>${money(c.cleared)}</b><small class="muted">Saldo awal ${money(begin)} · ${c.nOut} ${cc ? 'tagihan' : 'pembayaran'} ${money(cc ? c.tOut : -c.tOut)} · ${c.nIn} ${cc ? 'pembayaran' : 'setoran'} ${money(cc ? -c.tIn : c.tIn)}</small></div>
    <div class="rb-op">=</div>
    <div class="rb-item rb-diff ${c.diff === 0 ? 'ok' : 'bad'}"><span>Selisih</span><b>${money(c.diff)}</b>${c.diff === 0 ? '<small>✓ Seimbang — siap diselesaikan</small>' : ''}</div>`;
}
function draftPayload(extra = {}) {
  const d = draftReconciliation(RECON.acct);
  return Object.assign({}, d, { statementDate: RECON.statementDate, endingBalance: RECON.endingBalance, cleared: [...RECON.cleared].map(([k, amt]) => ({ k, amt })), updatedAt: new Date().toISOString() }, extra);
}

document.addEventListener('change', async e => {
  const t = e.target;
  if (t.matches('[data-recon-acct]')) { location.hash = '#/reconcile?acct=' + t.value; return; }
  if (t.matches('[data-rchk]') && RECON) {
    const tr = t.closest('tr'), k = tr.dataset.rk;
    const tx = bankTxns(RECON.acct).find(x => x.key === k);
    if (t.checked && tx) RECON.cleared.set(k, tx.amt); else RECON.cleared.delete(k);
    tr.classList.toggle('cleared', t.checked);
    updateReconBar();
  }
});
function updateReconBar() {
  const a = getAcct(RECON.acct), last = lastReconciliation(a.id);
  const bar = $('[data-recon-bar]'); if (bar) bar.innerHTML = reconSummaryHTML(a, last ? last.endingBalance : 0);
}
document.addEventListener('click', async e => {
  const t = e.target; let el;
  if ((el = t.closest('[data-recon-begin]'))) {
    const f = $('[data-recon-form]'), d = formData(f), acct = el.dataset.reconBegin;
    if (d.endingBalance === '' || isNaN(parseFloat(d.endingBalance))) { toast('Isi saldo akhir sesuai rekening koran', 'err'); return; }
    if (!d.statementDate) { toast('Isi tanggal akhir rekening koran', 'err'); return; }
    const last = lastReconciliation(acct);
    if (last && d.statementDate < last.statementDate) { toast('Tanggal harus setelah rekonsiliasi terakhir (' + fmtDate(last.statementDate) + ')', 'err'); return; }
    const recMap = reconciledMap(acct), fed = matchedKeys(acct);
    const pre = bankTxns(acct).filter(x => x.date <= d.statementDate && !recMap.has(x.key) && fed.has(x.key));
    const draft = { id: uid(), acct, status: 'draft', statementDate: d.statementDate, endingBalance: round2(num(d.endingBalance)), beginningBalance: last ? last.endingBalance : 0, cleared: pre.map(x => ({ k: x.key, amt: x.amt })), startedBy: API.user?.name || '', updatedAt: new Date().toISOString() };
    el.disabled = true;
    try { await putRecord('reconciliations', draft); RECON = null; location.hash = '#/reconcile/run?acct=' + acct; if (pre.length) toast(`${pre.length} transaksi yang cocok dengan mutasi bank sudah dicentang`); }
    catch (err) { toast(errMsg(err), 'err'); el.disabled = false; }
    return;
  }
  if ((el = t.closest('[data-recon-discard]'))) {
    if (!await confirmDialog('Buang draf rekonsiliasi ini? Centang yang sudah dibuat akan hilang.', { okText: 'Buang', danger: true })) return;
    try { await delRecord('reconciliations', el.dataset.reconDiscard); RECON = null; } catch (err) { toast(errMsg(err), 'err'); }
    refresh(); return;
  }
  if (t.closest('[data-recon-all]') || t.closest('[data-recon-none]')) {
    const on = !!t.closest('[data-recon-all]');
    const txs = new Map(bankTxns(RECON.acct).map(x => [x.key, x]));
    $$('.recon-table tr[data-rk]').forEach(tr => { const k = tr.dataset.rk; if (on) RECON.cleared.set(k, txs.get(k).amt); else RECON.cleared.delete(k); tr.classList.toggle('cleared', on); $('[data-rchk]', tr).checked = on; });
    updateReconBar(); return;
  }
  if (t.closest('[data-recon-save]')) {
    try { const d = await putRecord('reconciliations', draftPayload()); RECON.rev = d.updatedAt; toast('Progres rekonsiliasi disimpan'); location.hash = '#/reconcile?acct=' + RECON.acct; }
    catch (err) { toast(errMsg(err), 'err'); }
    return;
  }
  if (t.closest('[data-recon-edit]')) { openReconEdit(); return; }
  if ((el = t.closest('[data-recon-finish]'))) { await finishRecon(el); return; }
  if ((el = t.closest('[data-recon-report]'))) { openReconReport(el.dataset.reconReport); return; }
  if ((el = t.closest('[data-recon-undo]'))) {
    const r = DB.reconciliations.find(x => x.id === el.dataset.reconUndo);
    if (!await confirmDialog(`Batalkan rekonsiliasi per ${fmtDate(r.statementDate)}? ${r.cleared.length} transaksi akan kembali berstatus belum direkonsiliasi.${r.adjustmentJournal ? ' Jurnal penyesuaian tidak ikut dihapus.' : ''}`, { okText: 'Batalkan rekonsiliasi', danger: true })) return;
    try { await delRecord('reconciliations', r.id); toast('Rekonsiliasi dibatalkan'); } catch (err) { toast(errMsg(err), 'err'); }
    refresh(); return;
  }
});
function openReconEdit() {
  const m = openModal({ title: 'Ubah info rekening koran', size: 'md', body: `<form class="grid g2" onsubmit="return false">
      ${field('Saldo akhir', `<input class="input num" type="number" step="any" name="endingBalance" value="${RECON.endingBalance}">`)}
      ${field('Tanggal akhir', `<input class="input" type="date" name="statementDate" value="${RECON.statementDate}">`)}</form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => {
    const d = formData($('form', m.el));
    const last = lastReconciliation(RECON.acct);
    if (last && d.statementDate < last.statementDate) { toast('Tanggal harus setelah rekonsiliasi terakhir', 'err'); return; }
    RECON.endingBalance = round2(num(d.endingBalance)); RECON.statementDate = d.statementDate;
    try { const r = await putRecord('reconciliations', draftPayload()); RECON.rev = r.updatedAt; m.close(); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  };
}
async function finishRecon(btn) {
  const a = getAcct(RECON.acct), last = lastReconciliation(a.id);
  const begin = last ? last.endingBalance : 0;
  const c = reconCalc(a, begin);
  const ops = [];
  let adjustment = 0, adjustmentJournal = null;
  const cleared = [...RECON.cleared].map(([k, amt]) => ({ k, amt }));
  if (c.diff !== 0) {
    const ok = await confirmDialog(`Masih ada selisih <b>${money(c.diff)}</b>. Periksa kembali transaksi yang dicentang dan saldo rekening koran.<br><br>Jika tetap ingin menyelesaikan, BukuKas akan membuat <b>jurnal penyesuaian</b> sebesar selisih tersebut ke akun <b>${esc(sysAcct('expense')?.name || 'Beban Lain-lain')}</b>.`, { okText: 'Buat penyesuaian & selesai', danger: true, title: 'Rekonsiliasi belum seimbang' });
    if (!ok) return;
    const cash = isDebitNormal(a.type) ? c.diff : -c.diff;
    const j = { id: uid(), number: nextNumber('journal'), date: RECON.statementDate, memo: `Penyesuaian rekonsiliasi ${a.name} per ${fmtDate(RECON.statementDate)}`, created: new Date().toISOString(), lines: [
      { acct: a.id, debit: cash > 0 ? cash : 0, credit: cash < 0 ? -cash : 0, desc: 'Selisih rekonsiliasi' },
      { acct: sysAcct('expense').id, debit: cash < 0 ? -cash : 0, credit: cash > 0 ? cash : 0, desc: 'Selisih rekonsiliasi' }] };
    ops.push({ coll: 'journals', data: j });
    cleared.push({ k: 'journal:' + j.id, amt: round2(cash) });
    adjustment = c.diff; adjustmentJournal = j.id;
  }
  const rec = draftPayload({ status: 'done', cleared, beginningBalance: begin, completedAt: new Date().toISOString(), completedBy: API.user?.name || '', adjustment, adjustmentJournal });
  ops.push({ coll: 'reconciliations', data: rec });
  btn.disabled = true;
  try {
    await commitBatch(ops, `Menyelesaikan rekonsiliasi ${a.name} per ${RECON.statementDate}`);
    RECON = null; toast('Rekonsiliasi selesai 🎉');
    location.hash = '#/reconcile?acct=' + a.id;
    setTimeout(() => openReconReport(rec.id), 50);
  } catch (err) { toast(errMsg(err), 'err'); btn.disabled = false; }
}

function openReconReport(id) {
  const r = DB.reconciliations.find(x => x.id === id); if (!r) return;
  const a = getAcct(r.acct);
  const txs = new Map(bankTxns(a.id).map(t => [t.key, t]));
  const cl = r.cleared.map(c => ({ ...c, t: txs.get(c.k) }));
  const outs = cl.filter(c => c.amt < 0), ins = cl.filter(c => c.amt > 0);
  const clearedThrough = new Set(DB.reconciliations.filter(x => x.acct === a.id && x.status === 'done' && x.statementDate <= r.statementDate).flatMap(x => x.cleared.map(c => c.k)));
  const uncleared = [...txs.values()].filter(t => t.date <= r.statementDate && !clearedThrough.has(t.key));
  const after = [...txs.values()].filter(t => t.date > r.statementDate && !clearedThrough.has(t.key));
  const regBal = acctBalance(a.id, null, r.statementDate);
  const row = c => `<tr><td>${fmtDate(c.t?.date || '')}</td><td>${c.t ? TXN_TYPES[c.t.type].label + ' ' + esc(c.t.num || '') : '<i>dihapus</i>'}</td><td>${esc(c.t?.name || '')}</td><td class="num">${money(natAmt(a, c.amt), false)}</td></tr>`;
  const sec = (title, list) => list.length ? `<tr class="k-section"><td colspan="4">${title} (${list.length})</td></tr>${list.map(row).join('')}<tr class="k-sub"><td colspan="3">Total ${title.toLowerCase()}</td><td class="num">${money(sum(list, c => natAmt(a, c.amt)), false)}</td></tr>` : '';
  const html = `<div class="print-doc">
    <div class="rpt-head"><div class="muted">${esc(DB.company.name)}</div><h2>Laporan Rekonsiliasi</h2><div>${esc(a.name)} · Periode s/d ${fmtDateLong(r.statementDate)}</div>
    <div class="muted small">Diselesaikan ${r.completedAt ? new Date(r.completedAt).toLocaleString('id-ID') : ''}${r.completedBy ? ' oleh ' + esc(r.completedBy) : ''}</div></div>
    <table class="rpt"><tbody>
      <tr class="k-section"><td colspan="2">Ringkasan</td></tr>
      <tr><td>Saldo awal rekening koran</td><td class="num">${money(r.beginningBalance)}</td></tr>
      <tr><td>${a.type === 'cc' ? 'Tagihan' : 'Pembayaran / penarikan'} tercentang (${outs.length})</td><td class="num">${money(sum(outs, c => natAmt(a, c.amt)))}</td></tr>
      <tr><td>${a.type === 'cc' ? 'Pembayaran' : 'Setoran'} tercentang (${ins.length})</td><td class="num">${money(sum(ins, c => natAmt(a, c.amt)))}</td></tr>
      ${r.adjustment ? `<tr><td>Termasuk penyesuaian</td><td class="num warn">${money(r.adjustment)}</td></tr>` : ''}
      <tr class="k-grand"><td>Saldo akhir rekening koran</td><td class="num">${money(r.endingBalance)}</td></tr>
      <tr><td>Transaksi belum tercentang s/d tanggal ini (${uncleared.length})</td><td class="num">${money(sum(uncleared, t => natAmt(a, t.amt)))}</td></tr>
      <tr class="k-total"><td>Saldo register per ${fmtDate(r.statementDate)}</td><td class="num">${money(regBal)}</td></tr>
      ${after.length ? `<tr><td>Transaksi setelah tanggal ini (${after.length})</td><td class="num">${money(sum(after, t => natAmt(a, t.amt)))}</td></tr><tr class="k-total"><td>Saldo register saat ini</td><td class="num">${money(acctBalance(a.id))}</td></tr>` : ''}
    </tbody></table>
    <h3 class="section-title">Rincian</h3>
    <table class="rpt rgrid"><thead><tr><th>Tanggal</th><th>Transaksi</th><th>Nama</th><th class="num">Jumlah</th></tr></thead><tbody>
      ${sec('Tercentang: ' + (a.type === 'cc' ? 'tagihan' : 'pembayaran'), outs)}${sec('Tercentang: ' + (a.type === 'cc' ? 'pembayaran' : 'setoran'), ins)}
      ${sec('Belum tercentang', uncleared.map(t => ({ k: t.key, amt: t.amt, t })))}
    </tbody></table></div>`;
  const m = openModal({ title: 'Laporan rekonsiliasi', size: 'xl', body: html, footer: `<button class="btn" data-close>Tutup</button><button class="btn primary" data-print>${icon('print', 16)} Cetak / PDF</button>`, cls: 'printable' });
  $('[data-print]', m.el).onclick = () => window.print();
}
