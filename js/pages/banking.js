'use strict';
/* =========================================================
   Perbankan: register, mutasi untuk ditinjau, impor CSV, aturan bank
   ========================================================= */
function bankAccounts() { return DB.accounts.filter(a => isPayAcct(a) && a.active !== false); }
const inLabel = a => a.type === 'cc' ? 'Pembayaran' : 'Masuk';
const outLabel = a => a.type === 'cc' ? 'Tagihan' : 'Keluar';

function pageBanking(params) {
  const accts = bankAccounts();
  const sel = params.acct && getAcct(params.acct) ? params.acct : accts[0]?.id;
  if (!sel) return pageHead('Perbankan') + `<div class="empty">Belum ada akun bank. <a href="#" data-acct-new>Tambah akun</a></div>`;
  const a = getAcct(sel);
  const lines = DB.bankLines.filter(l => l.acct === sel);
  const nReview = lines.filter(l => l.status === 'review').length;
  const nDone = lines.filter(l => l.status === 'matched' || l.status === 'added').length;
  const nExcl = lines.filter(l => l.status === 'excluded').length;
  const tab = params.tab || (nReview ? 'review' : 'register');
  const last = lastReconciliation(sel);
  const w = can('write');
  const head = pageHead('Perbankan',
    (w ? `<button class="btn" data-bank-import="${sel}">${icon('download', 16)} Impor mutasi (CSV)</button>
     <a class="btn" href="#/reconcile?acct=${sel}">Rekonsiliasi</a>
     <a class="btn" href="#/petty-cash">Kas kecil</a>
     <a class="btn" href="#/cash-count">Kas opname</a>
     <a class="btn" href="#/financing">Pinjaman &amp; treasury</a>
     <button class="btn" data-bank-rules>Aturan bank</button>` : `<a class="btn" href="#/reconcile?acct=${sel}">Riwayat rekonsiliasi</a>`) +
    newMenuButton([['expense', 'Pengeluaran'], ['deposit', 'Setoran'], ['transfer', 'Transfer'], ['journal', 'Jurnal umum']], 'Transaksi baru'));
  const cards = `<div class="bank-cards">${accts.map(x => {
    const b = acctBalance(x.id), lr = lastReconciliation(x.id);
    const nr = DB.bankLines.filter(l => l.acct === x.id && l.status === 'review').length;
    return `<a class="card bank-card ${x.id === sel ? 'active' : ''}" href="#/banking?acct=${x.id}">
      <span class="muted small">${ATYPE[x.type].label}</span><b>${esc(x.name)}</b>
      <span class="bc-bal ${b < 0 ? 'neg' : ''}">${money(b)}</span><span class="muted small">Saldo di buku</span>
      <span class="bc-meta">${nr ? `<span class="pill st-partial">${nr} untuk ditinjau</span>` : ''}${lr ? `<span class="muted small">Rekonsiliasi s/d ${fmtDate(lr.statementDate)}</span>` : '<span class="muted small">Belum direkonsiliasi</span>'}</span></a>`;
  }).join('')}</div>`;
  const sub = tabs([
    [`#/banking?acct=${sel}&tab=review`, `Untuk ditinjau <span class="count">${nReview}</span>`],
    [`#/banking?acct=${sel}&tab=done`, `Dikategorikan <span class="count">${nDone}</span>`],
    [`#/banking?acct=${sel}&tab=excluded`, `Diabaikan <span class="count">${nExcl}</span>`],
    [`#/banking?acct=${sel}&tab=register`, 'Register'],
  ], `#/banking?acct=${sel}&tab=${tab}`);
  const info = `<div class="bank-info muted small">${last ? `Terakhir direkonsiliasi per <b>${fmtDate(last.statementDate)}</b> dengan saldo ${money(last.endingBalance)}.` : 'Akun ini belum pernah direkonsiliasi.'}
    ${lines.length ? ` Mutasi terakhir diimpor: ${fmtDate(lines.reduce((m, l) => l.date > m ? l.date : m, ''))}.` : ''}</div>`;
  let body = '';
  if (tab === 'review') body = reviewTab(a, lines.filter(l => l.status === 'review'), params);
  else if (tab === 'done') body = doneTab(a, lines.filter(l => l.status === 'matched' || l.status === 'added'), params);
  else if (tab === 'excluded') body = excludedTab(a, lines.filter(l => l.status === 'excluded'));
  else body = registerTable(sel, params, { bankStyle: true });
  return head + cards + info + sub + body;
}

/* ---------- Untuk ditinjau ---------- */
function decisionOptions(line, cands, sel) {
  let h = `<option value="">Pilih kategori / kecocokan…</option>`;
  if (cands.length) h += `<optgroup label="Kecocokan ditemukan">${cands.map(c => { const v = c.kind === 'txn' ? 'match:' + c.key : c.kind + ':' + c.id; return `<option value="${v}" ${v === sel ? 'selected' : ''}>${esc(c.label)}</option>`; }).join('')}</optgroup>`;
  const filt = a => a.id !== line.acct && !['ar', 'ap'].includes(a.type);
  for (const t of ACCOUNT_TYPES) {
    const list = DB.accounts.filter(a => a.type === t.key && a.active !== false && filt(a));
    if (!list.length) continue;
    h += `<optgroup label="${esc(isPayAcct(list[0]) ? 'Transfer ke/dari ' + t.label : t.label)}">${list.map(a => `<option value="cat:${a.id}" ${'cat:' + a.id === sel ? 'selected' : ''}>${esc(acctLabel(a))}</option>`).join('')}</optgroup>`;
  }
  return h;
}
function payeeOptions(sel) {
  const og = (lbl, kind, list) => list.length ? `<optgroup label="${lbl}">${list.map(p => `<option value="${kind}:${p.id}" ${kind + ':' + p.id === sel ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</optgroup>` : '';
  return `<option value="">— Penerima/pemberi —</option>${og('Pemasok', 'vendor', activeOnly(DB.vendors))}${og('Pelanggan', 'customer', activeOnly(DB.customers))}`;
}
function suggestFor(line, taken) {
  const cands = matchCandidates(line, taken);
  if (cands.length) {
    const c = cands[0];
    if (c.kind === 'txn') taken.add(c.key);
    return { cands, decision: c.kind === 'txn' ? 'match:' + c.key : c.kind + ':' + c.id, payee: '', why: c.kind === 'txn' ? 'Cocok' : 'Saran' };
  }
  const r = ruleFor(line);
  if (r) return { cands, decision: 'cat:' + r.category, payee: r.payee || '', why: `Aturan: ${r.contains}` };
  const l = learnedCategory(line);
  if (l) return { cands, decision: 'cat:' + l.acct, payee: l.payee, why: 'Dari riwayat' };
  const ai = typeof AI_BANK_SUGG !== 'undefined' && AI_BANK_SUGG[line.id];
  if (ai && getAcct(ai.acct)) return { cands, decision: 'cat:' + ai.acct, payee: ai.payee || '', why: `AI ${Math.round((ai.confidence || 0) * 100)}%`, tip: ai.reason || '' };
  return { cands, decision: '', payee: '', why: '' };
}
function reviewTab(a, list, params) {
  const q = (params.q || '').toLowerCase(), dir = params.dir || '';
  list = list.filter(l => (!q || l.desc.toLowerCase().includes(q) || String(Math.abs(l.amount)).includes(q)) && (!dir || (dir === 'in') === (l.amount > 0)))
    .sort((x, y) => y.date.localeCompare(x.date));
  if (!DB.bankLines.some(l => l.acct === a.id)) {
    return `<div class="empty big-empty"><h3>Belum ada mutasi bank</h3><p>Unduh mutasi rekening dalam format CSV dari internet banking, lalu impor di sini. BukuKas akan mencocokkannya dengan transaksi Anda.</p>
      ${can('write') ? `<button class="btn primary" data-bank-import="${a.id}">${icon('download', 16)} Impor mutasi (CSV)</button>` : ''}</div>`;
  }
  const taken = matchedKeys(a.id);
  const rows = list.map(l => ({ l, s: suggestFor(l, taken) }));
  const w = can('write');
  return `<div class="filters" data-filters>
      <select class="input" name="dir"><option value="">Semua</option><option value="in" ${dir === 'in' ? 'selected' : ''}>Uang ${inLabel(a).toLowerCase()}</option><option value="out" ${dir === 'out' ? 'selected' : ''}>Uang ${outLabel(a).toLowerCase()}</option></select>
      <input class="input search" name="q" placeholder="Cari keterangan atau jumlah" value="${esc(params.q || '')}">
      ${w ? `<div class="grow"></div>${isRemote() && rows.some(x => !x.s.decision) ? `<button class="btn" data-bank-ai="${a.id}" title="Minta asisten AI menebak kategori mutasi yang belum punya saran">${icon('spark', 16)} Saran AI</button>` : ''}<button class="btn" data-bulk-exclude>Abaikan yang dipilih</button><button class="btn primary" data-bulk-accept>Terima yang dipilih</button>` : ''}
    </div>
    ${list.length ? `<div class="table-wrap"><table class="table review" data-review>
      <thead><tr>${w ? '<th style="width:34px"><input type="checkbox" data-check-all></th>' : ''}<th>Tanggal</th><th>Keterangan bank</th><th class="num">${outLabel(a)}</th><th class="num">${inLabel(a)}</th><th style="width:30%">Kategori atau kecocokan</th><th style="width:16%">Penerima</th>${w ? '<th class="right">Tindakan</th>' : ''}</tr></thead>
      <tbody>${rows.map(({ l, s }) => `<tr data-bl="${l.id}">
        ${w ? '<td><input type="checkbox" data-pick></td>' : ''}
        <td class="nowrap">${fmtDate(l.date)}</td>
        <td><div class="bl-desc">${esc(l.desc)}</div>${l.ref ? `<div class="muted small">Ref ${esc(l.ref)}</div>` : ''}${s.why ? `<span class="pill ${s.why === 'Cocok' ? 'st-paid' : s.why.startsWith('AI') ? 'st-partial' : 'st-open'}" ${s.tip ? `title="${esc(s.tip)}"` : ''}>${esc(s.why)}</span>${s.tip ? `<div class="muted small">${esc(s.tip)}</div>` : ''}` : ''}</td>
        <td class="num">${l.amount < 0 ? money(-l.amount) : ''}</td>
        <td class="num pos">${l.amount > 0 ? money(l.amount) : ''}</td>
        <td><select class="input" name="decision" ${w ? '' : 'disabled'}>${decisionOptions(l, s.cands, s.decision)}</select></td>
        <td><select class="input" name="payee" ${w ? '' : 'disabled'}>${payeeOptions(s.payee)}</select></td>
        ${w ? `<td class="right nowrap"><button class="btn sm primary" data-bl-accept>${s.decision.startsWith('match:') ? 'Cocokkan' : 'Tambah'}</button><button class="btn sm link" data-bl-exclude>Abaikan</button></td>` : ''}
      </tr>`).join('')}</tbody></table></div>` : `<div class="empty">Semua mutasi sudah ditinjau. 🎉</div>`}`;
}
function doneTab(a, list) {
  list = list.sort((x, y) => y.date.localeCompare(x.date));
  return dataTable([
    { h: 'Tanggal', f: l => fmtDate(l.date) },
    { h: 'Keterangan bank', f: l => esc(l.desc) },
    { h: 'Jumlah', cls: 'num', f: l => `<span class="${l.amount > 0 ? 'pos' : ''}">${money(l.amount)}</span>` },
    { h: 'Dicatat sebagai', f: l => { const [t, id] = String(l.txnKey).split(':'); const d = t && getTxn(t, id); return d ? `<a href="#" data-open="${t}" data-id="${id}">${TXN_TYPES[t].label} ${esc(d.number || '')}</a>${l.category ? ` <span class="muted small">· ${esc(acctName(l.category))}</span>` : ''}` : '<span class="neg small">Transaksi sudah dihapus</span>'; } },
    { h: 'Status', f: l => l.status === 'matched' ? '<span class="pill st-paid">Dicocokkan</span>' : '<span class="pill st-open">Ditambahkan</span>' },
    { h: 'Oleh', cls: 'muted small', f: l => esc(l.decidedBy || '') },
    { h: '', cls: 'right', f: l => can('write') ? `<button class="btn sm link" data-bl-undo="${l.id}">Batalkan</button>` : '' },
  ], list, { empty: 'Belum ada mutasi yang dikategorikan.' });
}
function excludedTab(a, list) {
  return dataTable([
    { h: 'Tanggal', f: l => fmtDate(l.date) },
    { h: 'Keterangan bank', f: l => esc(l.desc) },
    { h: 'Jumlah', cls: 'num', f: l => money(l.amount) },
    { h: '', cls: 'right', f: l => can('write') ? `<button class="btn sm link" data-bl-restore="${l.id}">Kembalikan</button><button class="btn sm link danger-text" data-bl-delete="${l.id}">Hapus</button>` : '' },
  ], list.sort((x, y) => y.date.localeCompare(x.date)), { empty: 'Tidak ada mutasi yang diabaikan.' });
}

/* ---------- Aksi pada baris mutasi ---------- */
async function acceptLines(trs) {
  const ops = [], skipped = [];
  for (const tr of trs) {
    const line = DB.bankLines.find(l => l.id === tr.dataset.bl);
    const decision = $('[name=decision]', tr).value, payee = $('[name=payee]', tr).value;
    if (!line || !decision) { skipped.push(tr); continue; }
    try { ops.push(...buildLineOps(line, decision, payee)); } catch (e) { skipped.push(tr); }
  }
  if (!ops.length) { toast('Pilih kategori atau kecocokan terlebih dahulu', 'err'); return; }
  const n = trs.length - skipped.length;
  try { await commitBatch(ops, `Mengkategorikan ${n} mutasi bank`); toast(`${n} mutasi diproses` + (skipped.length ? `, ${skipped.length} dilewati (belum ada kategori)` : '')); }
  catch (e) { toast(errMsg(e), 'err'); }
  refresh();
}
async function setLineStatus(ids, status, msg) {
  const ops = ids.map(id => DB.bankLines.find(l => l.id === id)).filter(Boolean).map(l => ({ coll: 'bankLines', data: Object.assign({}, l, { status, txnKey: status === 'review' || status === 'excluded' ? '' : l.txnKey }) }));
  try { await commitBatch(ops, msg); } catch (e) { toast(errMsg(e), 'err'); }
  refresh();
}
async function undoLine(id) {
  const l = DB.bankLines.find(x => x.id === id); if (!l) return;
  const ops = [{ coll: 'bankLines', data: Object.assign({}, l, { status: 'review', txnKey: '', category: '' }) }];
  if (l.status === 'added' && l.txnKey) {
    const [t, tid] = l.txnKey.split(':');
    const d = getTxn(t, tid);
    if (d && d.fromBank === l.id) {
      const rec = reconciledIn(t, tid);
      const ok = await confirmDialog(`Batalkan akan <b>menghapus</b> ${TXN_TYPES[t].label.toLowerCase()} ${esc(d.number || '')} yang dibuat dari mutasi ini${rec.length ? ' — <b class="neg">transaksi ini sudah direkonsiliasi</b>' : ''}. Lanjutkan?`, { okText: 'Batalkan & hapus', danger: true });
      if (!ok) return;
      ops.unshift({ coll: COLLECTION[t], id: tid, delete: true });
    }
  }
  try { await commitBatch(ops, 'Membatalkan kategorisasi mutasi'); toast('Mutasi dikembalikan ke Untuk ditinjau'); } catch (e) { toast(errMsg(e), 'err'); }
  refresh();
}
document.addEventListener('click', async e => {
  const t = e.target;
  let el;
  if ((el = t.closest('[data-bank-import]'))) { openBankImport(el.dataset.bankImport); return; }
  if (t.closest('[data-bank-rules]')) { openBankRules(); return; }
  if (t.closest('[data-check-all]')) { $$('[data-review] [data-pick]').forEach(c => c.checked = t.checked); return; }
  if ((el = t.closest('[data-bl-accept]'))) { el.disabled = true; await acceptLines([el.closest('tr')]); return; }
  if ((el = t.closest('[data-bl-exclude]'))) { await setLineStatus([el.closest('tr').dataset.bl], 'excluded', 'Mengabaikan mutasi'); return; }
  if (t.closest('[data-bulk-accept]')) { const trs = $$('[data-review] tr[data-bl]').filter(tr => $('[data-pick]', tr).checked); if (!trs.length) return toast('Centang mutasi yang ingin diterima', 'err'); await acceptLines(trs); return; }
  if (t.closest('[data-bulk-exclude]')) { const ids = $$('[data-review] tr[data-bl]').filter(tr => $('[data-pick]', tr).checked).map(tr => tr.dataset.bl); if (!ids.length) return toast('Centang mutasi yang ingin diabaikan', 'err'); await setLineStatus(ids, 'excluded', `Mengabaikan ${ids.length} mutasi`); return; }
  if ((el = t.closest('[data-bl-undo]'))) { await undoLine(el.dataset.blUndo); return; }
  if ((el = t.closest('[data-bl-restore]'))) { await setLineStatus([el.dataset.blRestore], 'review', 'Mengembalikan mutasi'); return; }
  if ((el = t.closest('[data-bl-delete]'))) {
    if (!await confirmDialog('Hapus mutasi ini secara permanen? (Mutasi yang sama bisa diimpor ulang.)', { okText: 'Hapus', danger: true })) return;
    try { await commitBatch([{ coll: 'bankLines', id: el.dataset.blDelete, delete: true }], 'Menghapus mutasi'); } catch (err) { toast(errMsg(err), 'err'); }
    refresh(); return;
  }
});
document.addEventListener('change', e => {
  const sel = e.target.closest('[data-review] select[name=decision]');
  if (sel) { const b = $('[data-bl-accept]', sel.closest('tr')); if (b) b.textContent = sel.value.startsWith('match:') ? 'Cocokkan' : sel.value.startsWith('invoice:') || sel.value.startsWith('bill:') ? 'Catat pembayaran' : 'Tambah'; const pick = $('[data-pick]', sel.closest('tr')); if (pick && sel.value) pick.checked = true; }
});

/* ---------- Impor CSV ---------- */
function openBankImport(acctId) {
  const st = { acct: acctId, rows: null, map: null, fileName: '' };
  const m = openModal({ title: 'Impor mutasi bank (CSV)', size: 'xl', body: '<div data-imp></div>', footer: `<button class="btn" data-close>Batal</button><button class="btn primary" data-do-import disabled>Impor</button>` });
  const box = $('[data-imp]', m.el), btn = $('[data-do-import]', m.el);
  const colSel = (name, val, blank = '—') => `<select class="input" name="${name}"><option value="-1">${blank}</option>${(st.head || []).map((h, i) => `<option value="${i}" ${i === val ? 'selected' : ''}>${esc(h || 'Kolom ' + (i + 1))}</option>`).join('')}</select>`;
  const step1 = () => {
    box.innerHTML = `<div class="grid g2">${field('Akun bank', `<select class="input" name="acct">${options(bankAccounts(), st.acct, { label: acctLabel })}</select>`)}</div>
      <label class="dropzone" data-drop><input type="file" accept=".csv,text/csv,.txt" hidden data-file>
        ${icon('download', 28)}<b>Pilih file CSV mutasi</b><span class="muted">atau seret file ke sini · ekspor dari KlikBCA, Livin', BRImo, BNI, dll.</span></label>
      <p class="muted small">Format apa pun didukung: kolom Debet/Kredit terpisah, satu kolom jumlah bertanda, atau jumlah dengan penanda DB/CR. Pemetaan kolom ditebak otomatis dan dapat diubah. Mutasi yang sudah pernah diimpor otomatis dilewati.</p>
      <button class="btn sm link" data-sample>Unduh contoh CSV</button>`;
    $('[name=acct]', box).onchange = e => st.acct = e.target.value;
    const inp = $('[data-file]', box), dz = $('[data-drop]', box);
    inp.onchange = () => inp.files[0] && load(inp.files[0]);
    dz.addEventListener('dragover', e => { e.preventDefault(); dz.classList.add('over'); });
    dz.addEventListener('dragleave', () => dz.classList.remove('over'));
    dz.addEventListener('drop', e => { e.preventDefault(); dz.classList.remove('over'); e.dataTransfer.files[0] && load(e.dataTransfer.files[0]); });
    $('[data-sample]', box).onclick = () => download('contoh-mutasi.csv', '﻿' + sampleBankCSV(st.acct), 'text/csv');
  };
  const load = async file => {
    let text = await file.text();
    if (text.includes('�')) { try { text = new TextDecoder('windows-1252').decode(await file.arrayBuffer()); } catch (_) { /* biarkan */ } }
    text = text.replace(/^﻿/, '');
    st.fileName = file.name;
    st.delim = detectDelimiter(text);
    st.text = text;
    st.rows = parseCSV(text, st.delim);
    if (st.rows.length < 1) { toast('File kosong atau bukan CSV', 'err'); return; }
    st.map = guessMapping(st.rows);
    step2();
  };
  const step2 = () => {
    const map = st.map;
    st.head = map.headerIdx >= 0 ? st.rows[map.headerIdx] : (st.rows[0] || []).map((_, i) => 'Kolom ' + (i + 1));
    const acct = getAcct(st.acct);
    const parsed = applyMapping(st.rows, map);
    const existing = new Set(DB.bankLines.filter(l => l.acct === st.acct).map(l => l.fp));
    const seen = new Set();
    for (const p of parsed) {
      if (p.error) { p.state = 'error'; continue; }
      p.fp = bankFingerprint(st.acct, p);
      p.state = existing.has(p.fp) || seen.has(p.fp) ? 'dup' : 'ok';
      seen.add(p.fp);
    }
    st.parsed = parsed;
    const ok = parsed.filter(p => p.state === 'ok');
    const dup = parsed.filter(p => p.state === 'dup').length, err = parsed.filter(p => p.state === 'error').length;
    const tin = sum(ok.filter(p => p.amount > 0), p => p.amount), tout = sum(ok.filter(p => p.amount < 0), p => -p.amount);
    const range = ok.length ? `${fmtDate(ok.reduce((m, p) => p.date < m ? p.date : m, '9999'))} – ${fmtDate(ok.reduce((m, p) => p.date > m ? p.date : m, ''))}` : '';
    box.innerHTML = `<div class="imp-file"><b>${esc(st.fileName)}</b> → ${esc(acct.name)} <button class="btn sm link" data-restart>Ganti file</button></div>
      <div class="imp-grid">
        <div class="card imp-map">
          <h3>Pemetaan kolom</h3>
          <div class="grid g2">
            ${field('Pemisah', `<select class="input" name="delim">${[[',', 'Koma ,'], [';', 'Titik koma ;'], ['\t', 'Tab'], ['|', 'Garis |']].map(([v, l]) => `<option value="${v === '\t' ? 'TAB' : v}" ${v === st.delim ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
            ${field('Baris header', `<select class="input" name="headerIdx"><option value="-1">Tanpa header</option>${st.rows.slice(0, 25).map((r, i) => `<option value="${i}" ${i === map.headerIdx ? 'selected' : ''}>Baris ${i + 1}: ${esc(r.slice(0, 3).join(' | ').slice(0, 40))}</option>`).join('')}</select>`)}
            ${field('Tanggal', colSel('date', map.date))}
            ${field('Format tanggal', `<select class="input" name="dateOrder"><option value="dmy" ${map.dateOrder === 'dmy' ? 'selected' : ''}>Hari/Bulan/Tahun</option><option value="mdy" ${map.dateOrder === 'mdy' ? 'selected' : ''}>Bulan/Hari/Tahun</option></select>`)}
            ${field('Keterangan', colSel('desc', map.desc), 'span2')}
            ${field('Jenis kolom jumlah', `<select class="input" name="mode"><option value="split" ${map.mode === 'split' ? 'selected' : ''}>Dua kolom: Debet (keluar) &amp; Kredit (masuk)</option><option value="single" ${map.mode === 'single' ? 'selected' : ''}>Satu kolom bertanda (− keluar)</option><option value="indicator" ${map.mode === 'indicator' ? 'selected' : ''}>Jumlah + kolom penanda DB/CR</option></select>`, 'span2')}
            ${map.mode === 'split' ? field('Kolom Debet / keluar', colSel('out', map.out)) + field('Kolom Kredit / masuk', colSel('in', map.in)) : field('Kolom jumlah', colSel('amount', map.amount)) + (map.mode === 'indicator' ? field('Kolom DB/CR', colSel('dbcr', map.dbcr)) : '<div></div>')}
            ${field('Format angka', `<select class="input" name="numFmt"><option value="id" ${map.numFmt === 'id' ? 'selected' : ''}>1.234.567,89 (Indonesia)</option><option value="en" ${map.numFmt === 'en' ? 'selected' : ''}>1,234,567.89 (Internasional)</option></select>`)}
            ${field('No. referensi (opsional)', colSel('ref', map.ref))}
            <label class="check span2"><input type="checkbox" name="invert" ${map.invert ? 'checked' : ''}> Balik tanda (bila uang keluar terbaca sebagai masuk)</label>
          </div>
        </div>
        <div>
          <div class="stat-row imp-stats">
            <div class="card stat"><span class="muted">Siap diimpor</span><b>${ok.length}</b><span class="muted small">${range}</span></div>
            <div class="card stat"><span class="muted">Uang ${inLabel(acct).toLowerCase()}</span><b class="pos">${money(tin)}</b></div>
            <div class="card stat"><span class="muted">Uang ${outLabel(acct).toLowerCase()}</span><b>${money(tout)}</b></div>
          </div>
          ${dup || err ? `<p class="small">${dup ? `<span class="pill st-open">${dup} duplikat dilewati</span> ` : ''}${err ? `<span class="pill st-overdue">${err} baris tidak terbaca</span>` : ''}</p>` : ''}
          <div class="table-wrap imp-preview"><table class="table"><thead><tr><th>Baris</th><th>Tanggal</th><th>Keterangan</th><th class="num">${outLabel(acct)}</th><th class="num">${inLabel(acct)}</th><th></th></tr></thead><tbody>
            ${parsed.slice(0, 200).map(p => `<tr class="${p.state !== 'ok' ? 'dim' : ''}"><td class="muted">${p.row}</td><td class="nowrap">${p.date ? fmtDate(p.date) : '<span class="neg">?</span>'}</td><td>${esc(p.desc)}</td><td class="num">${p.amount < 0 ? money(-p.amount, false) : ''}</td><td class="num pos">${p.amount > 0 ? money(p.amount, false) : ''}</td><td>${p.state === 'dup' ? '<span class="pill">Duplikat</span>' : p.state === 'error' ? `<span class="pill st-overdue">${esc(p.error)}</span>` : ''}</td></tr>`).join('')}
          </tbody></table></div>
          ${parsed.length > 200 ? `<p class="muted small">Menampilkan 200 dari ${parsed.length} baris.</p>` : ''}
        </div>
      </div>`;
    btn.disabled = !ok.length;
    btn.textContent = ok.length ? `Impor ${ok.length} mutasi` : 'Impor';
    $('[data-restart]', box).onclick = () => { st.rows = null; btn.disabled = true; btn.textContent = 'Impor'; step1(); };
    $('.imp-map', box).addEventListener('change', e => {
      const n = e.target.name, v = e.target.value;
      if (n === 'delim') { st.delim = v === 'TAB' ? '\t' : v; st.rows = parseCSV(st.text, st.delim); st.map = guessMapping(st.rows); return step2(); }
      if (['headerIdx', 'date', 'desc', 'amount', 'out', 'in', 'dbcr', 'ref'].includes(n)) map[n] = +v;
      else if (n === 'invert') map.invert = e.target.checked;
      else map[n] = v;
      step2();
    });
  };
  btn.onclick = async () => {
    const ok = st.parsed.filter(p => p.state === 'ok');
    const importId = uid(), at = new Date().toISOString();
    const ops = ok.map(p => ({ coll: 'bankLines', data: { id: uid(), acct: st.acct, date: p.date, desc: p.desc, ref: p.ref, amount: p.amount, fp: p.fp, status: 'review', importId, importedAt: at, file: st.fileName } }));
    btn.disabled = true; btn.textContent = 'Mengimpor…';
    try {
      for (let i = 0; i < ops.length; i += 1000) await commitBatch(ops.slice(i, i + 1000), `Impor ${ops.length} mutasi ke ${acctName(st.acct)} (${st.fileName})`);
      m.close(); toast(`${ops.length} mutasi diimpor ke ${acctName(st.acct)}`);
      location.hash = `#/banking?acct=${st.acct}&tab=review`; refresh();
    } catch (e) { toast(errMsg(e), 'err'); btn.disabled = false; btn.textContent = `Impor ${ops.length} mutasi`; }
  };
  step1();
}
/* Contoh CSV gaya internet banking dari transaksi buku + beberapa mutasi baru */
function sampleBankCSV(acctId) {
  const T = todayISO();
  const rows = [['Tanggal', 'Keterangan', 'Cabang', 'Debet', 'Kredit', 'Saldo']];
  const tx = bankTxns(acctId).filter(t => t.date > addDays(T, -30));
  let bal = acctBalance(acctId, null, addDays(T, -31));
  const id = n => n.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const lines = tx.map(t => ({ date: t.date, desc: (t.amt > 0 ? 'TRSF E-BANKING CR ' : 'TRSF E-BANKING DB ') + (t.name || t.memo || TXN_TYPES[t.type].label).toUpperCase(), amt: t.amt }));
  lines.push({ date: addDays(T, -3), desc: 'BIAYA TRANSFER ANTAR BANK', amt: -6500 }, { date: addDays(T, -2), desc: 'DEBIT QRIS TOKO BANGUNAN SINAR', amt: -385000 }, { date: addDays(T, -1), desc: 'BIAYA TRANSFER ANTAR BANK', amt: -6500 });
  lines.sort((a, b) => a.date.localeCompare(b.date));
  for (const l of lines) { bal += l.amt; const [y, mo, d] = l.date.split('-'); rows.push([`${d}/${mo}/${y}`, l.desc, '0000', l.amt < 0 ? id(-l.amt) : '', l.amt > 0 ? id(l.amt) : '', id(bal)]); }
  return toCSV(rows, ';');
}

/* ---------- Aturan bank ---------- */
function openBankRules() {
  const m = openModal({ title: 'Aturan bank', size: 'xl', body: '<div data-rules></div>', footer: '<button class="btn" data-close>Tutup</button>' });
  const box = $('[data-rules]', m.el);
  const draw = () => {
    box.innerHTML = `<p class="muted">Aturan otomatis menyarankan kategori untuk mutasi yang keterangannya mengandung kata tertentu. Saran tetap perlu Anda terima di tab <b>Untuk ditinjau</b>.</p>
      ${dataTable([
        { h: 'Jika keterangan mengandung', f: r => `<b>${esc(r.contains)}</b>` },
        { h: 'Arah', f: r => ({ any: 'Semua', in: 'Uang masuk', out: 'Uang keluar' }[r.direction || 'any']) },
        { h: 'Akun bank', f: r => r.acct ? esc(acctName(r.acct)) : 'Semua' },
        { h: 'Kategori', f: r => esc(acctName(r.category)) },
        { h: 'Penerima', f: r => esc(partyName(null, (r.payee || ':').split(':')[1])) },
        { h: '', cls: 'right', f: r => `<button class="btn sm link danger-text" data-rule-del="${r.id}">Hapus</button>` },
      ], DB.bankRules, { empty: 'Belum ada aturan.' })}
      <h3 class="section-title">Tambah aturan</h3>
      <form class="grid g5 rule-form" onsubmit="return false">
        ${field('Keterangan mengandung', '<input class="input" name="contains" placeholder="mis. BIAYA TRANSFER">')}
        ${field('Arah', '<select class="input" name="direction"><option value="any">Semua</option><option value="out">Uang keluar</option><option value="in">Uang masuk</option></select>')}
        ${field('Akun bank', `<select class="input" name="acct"><option value="">Semua akun</option>${options(bankAccounts(), '', { label: acctLabel })}</select>`)}
        ${field('Kategori', `<select class="input" name="category">${acctOptions('', a => !['ar', 'ap'].includes(a.type), 'Pilih kategori')}</select>`)}
        ${field('Penerima (opsional)', `<select class="input" name="payee">${payeeOptions('')}</select>`)}
        <div class="span5 right"><button class="btn primary" data-rule-add>Tambah aturan</button></div>
      </form>`;
    $('[data-rule-add]', box).onclick = async () => {
      const d = formData($('form', box));
      if (!d.contains.trim() || !d.category) { toast('Isi kata kunci dan kategori', 'err'); return; }
      try { await putRecord('bankRules', { id: uid(), contains: d.contains.trim(), direction: d.direction, acct: d.acct, category: d.category, payee: d.payee, active: true }); toast('Aturan ditambahkan'); draw(); refresh(); }
      catch (e) { toast(errMsg(e), 'err'); }
    };
    $$('[data-rule-del]', box).forEach(b => b.onclick = async () => { try { await delRecord('bankRules', b.dataset.ruleDel); draw(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } });
  };
  draw();
}
