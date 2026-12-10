'use strict';
/* =========================================================
   Transaksi berulang, Anggaran, Aset tetap, Proyek & Lokasi
   ========================================================= */
const ACCT_TABS = [['#/accounts', 'Bagan Akun'], ['#/journals', 'Jurnal Umum'], ['#/tax', 'Pajak'], ['#/tax-calendar', 'Kalender pajak'], ['#/fx-reval', 'Revaluasi kurs'], ['#/assets', 'Aset Tetap'], ['#/budgets', 'Anggaran'], ['#/recurring', 'Transaksi Berulang'], ['#/classes', 'Proyek &amp; Lokasi']];

/* Total templat dalam mata uangnya, untuk ditampilkan */
function templateAmount(type, t) {
  if (!t) return 0;
  if (['invoice', 'salesReceipt'].includes(type)) return salesTotals(t).total;
  if (['bill', 'expense'].includes(type)) return purchaseTotal(t);
  if (type === 'deposit') return sum(t.lines || [], lineAmount);
  if (type === 'transfer') return num(t.amount);
  if (type === 'journal') return sum(t.lines || [], l => l.debit);
  return 0;
}
function templateParty(type, t) {
  if (!t) return '';
  if (t.customerId) return partyName('customer', t.customerId);
  if (t.vendorId) return partyName('vendor', t.vendorId);
  if (t.payeeId) return partyName(t.payeeType, t.payeeId);
  if (type === 'transfer') return `${acctName(t.fromAcct)} → ${acctName(t.toAcct)}`;
  return '';
}

/* =========================================================
   Transaksi berulang
   ========================================================= */
function pageRecurring(params) {
  const T = todayISO();
  const list = DB.recurring.slice().sort((a, b) => (a.active === false) - (b.active === false) || String(a.nextDate).localeCompare(String(b.nextDate)));
  const due = recurringDueReminders();
  return pageHead('Transaksi Berulang', `<button class="btn primary" data-recur-new>${icon('plus', 16)} Templat baru</button>`) + tabs(ACCT_TABS, '#/recurring') +
    `<p class="muted small">Templat <b>Otomatis</b> dibuat sendiri pada tanggalnya saat aplikasi dibuka oleh pengguna yang dapat menulis data. Templat <b>Pengingat</b> muncul di sini dan di dasbor untuk dibuat secara manual. Buat templat dari transaksi yang ada lewat menu <i>Lainnya › Jadikan berulang</i>.</p>
    ${due.length ? `<div class="alert info">${icon('repeat', 16)} <b>${due.length} pengingat</b> jatuh tempo: ${due.map(r => `${esc(r.name)} (${fmtDate(r.nextDate)}) <button class="btn sm link" data-recur-run="${r.id}">Buat sekarang</button>`).join(' · ')}</div>` : ''}` +
    dataTable([
      { h: 'Nama templat', f: r => `<a href="#" data-recur-edit="${r.id}"><b>${esc(r.name)}</b></a>` },
      { h: 'Jenis', f: r => RECUR_TYPES[r.type] || r.type },
      { h: 'Pihak', f: r => esc(templateParty(r.type, r.template)) },
      { h: 'Jadwal', f: r => freqLabel(r) },
      { h: 'Berikutnya', f: r => r.active === false ? '—' : `${fmtDate(r.nextDate)}${r.nextDate <= T ? ' <span class="pill st-overdue">Jatuh tempo</span>' : ''}` },
      { h: 'Mode', f: r => r.mode === 'auto' ? '<span class="pill st-paid">Otomatis</span>' : '<span class="pill">Pengingat</span>' },
      { h: 'Dibuat', cls: 'num', f: r => num(r.count) },
      { h: 'Jumlah', cls: 'num', f: r => moneyC(templateAmount(r.type, r.template), curOf(r.template)) },
      { h: 'Status', f: r => r.active === false ? '<span class="pill">Nonaktif / selesai</span>' : '<span class="pill st-open">Aktif</span>' },
      { h: 'Tindakan', cls: 'right', f: r => `${r.active !== false ? `<button class="btn sm link" data-recur-run="${r.id}">Buat sekarang</button>` : ''}<button class="btn sm link" data-recur-edit="${r.id}">Ubah</button>` },
    ], list, { empty: 'Belum ada transaksi berulang. Buka faktur, tagihan, pengeluaran, atau jurnal lalu pilih <b>Lainnya › Jadikan berulang</b>.' });
}
/* Buat satu kemunculan sekarang (untuk mode pengingat atau mempercepat jadwal) */
async function runRecurringNow(id) {
  const r = byId('recurring', id); if (!r) return;
  const date = r.nextDate <= todayISO() ? r.nextDate : todayISO();
  if (!await closeGuard([date])) return;
  const alloc = numberAllocator();
  const { ops, created } = recurOps(Object.assign({}, r, { nextDate: date }), [date], alloc);
  const upd = ops[ops.length - 1].data;
  if (r.nextDate > todayISO()) upd.nextDate = r.nextDate; // dibuat lebih awal: jadwal tetap
  try { await commitBatch(ops, `Transaksi berulang "${r.name}" dibuat manual`); }
  catch (e) { toast(errMsg(e), 'err'); return; }
  toast(`${RECUR_TYPES[r.type]} dibuat dari "${r.name}"`); refresh();
  if (created[0]) openTxn(r.type, created[0].id);
}
function openRecurringForm(id, init = {}) {
  const src = id ? byId('recurring', id) : null;
  const r = src ? structuredClone(src) : Object.assign({ name: '', type: 'invoice', freq: 'monthly', every: 1, startDate: addMonths(todayISO(), 1), endType: 'never', endDate: '', endCount: 12, mode: 'reminder', remindDays: 3, active: true, count: 0, template: null }, init);
  if (!src && init.template && !init.startDate) { r.startDate = recurAdvance(todayISO(), 'monthly', 1); }
  let template = r.template;
  const summary = () => template ? `<b>${esc(templateParty(r.type, template) || '—')}</b> · ${moneyC(templateAmount(r.type, template), curOf(template))} · ${(template.lines || []).length || 1} baris` : '<span class="neg">Isi transaksi belum dibuat</span>';
  const body = `<form onsubmit="return false" class="grid g2">
    ${field('Nama templat *', `<input class="input" name="name" value="${esc(r.name)}" placeholder="mis. Sewa ruko bulanan">`)}
    ${field('Jenis transaksi', `<select class="input" name="type" ${template ? 'disabled' : ''}>${Object.entries(RECUR_TYPES).map(([k, v]) => `<option value="${k}" ${r.type === k ? 'selected' : ''}>${v}</option>`).join('')}</select>`)}
    <div class="span2 card soft"><div class="row-between"><div><div class="muted small">Isi transaksi</div><div data-tsum>${summary()}</div></div><button class="btn" type="button" data-edit-tpl>${template ? 'Ubah isi transaksi' : 'Isi transaksi'}</button></div></div>
    ${field('Frekuensi', `<div class="input-group"><span class="muted">Setiap</span><input class="input num xs" type="number" min="1" name="every" value="${num(r.every) || 1}"><select class="input" name="freq">${Object.entries({ weekly: 'minggu', monthly: 'bulan', quarterly: 'triwulan', yearly: 'tahun' }).map(([k, v]) => `<option value="${k}" ${r.freq === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>`)}
    ${field(src ? 'Tanggal berikutnya' : 'Mulai tanggal', `<input class="input" type="date" name="nextDate" value="${src ? r.nextDate || '' : r.startDate}">`)}
    ${field('Berakhir', `<select class="input" name="endType"><option value="never" ${r.endType === 'never' ? 'selected' : ''}>Tidak berakhir</option><option value="date" ${r.endType === 'date' ? 'selected' : ''}>Pada tanggal</option><option value="count" ${r.endType === 'count' ? 'selected' : ''}>Setelah sejumlah kali</option></select>`)}
    <div data-end>${field('Tanggal akhir', `<input class="input" type="date" name="endDate" value="${r.endDate || ''}">`, 'end-date')}${field('Jumlah kali', `<input class="input num" type="number" min="1" name="endCount" value="${num(r.endCount) || 12}">`, 'end-count')}</div>
    ${field('Mode', `<select class="input" name="mode"><option value="auto" ${r.mode === 'auto' ? 'selected' : ''}>Otomatis — dibuat sendiri pada tanggalnya</option><option value="reminder" ${r.mode !== 'auto' ? 'selected' : ''}>Pengingat — saya buat manual</option></select>`)}
    ${field('Ingatkan (hari sebelumnya)', `<input class="input num" type="number" min="0" name="remindDays" value="${num(r.remindDays)}">`)}
    ${src ? `<label class="check span2"><input type="checkbox" name="active" ${r.active !== false ? 'checked' : ''}> Aktif</label><p class="muted small span2">Sudah dibuat ${num(r.count)} kali${r.lastRun ? ', terakhir ' + new Date(r.lastRun).toLocaleString('id-ID') : ''}.</p>` : ''}
  </form>`;
  const m = openModal({ title: src ? 'Ubah transaksi berulang' : 'Transaksi berulang baru', size: 'lg', body, footer: `<div class="foot-left"><button class="btn ghost" data-close>Batal</button>${src ? `<button class="btn ghost danger-text" data-del>${icon('trash', 16)} Hapus</button>` : ''}</div><div class="foot-right"><button class="btn primary" data-ok>Simpan</button></div>` });
  const f = $('form', m.el);
  const syncEnd = () => { $('.end-date', f).style.display = f.endType.value === 'date' ? '' : 'none'; $('.end-count', f).style.display = f.endType.value === 'count' ? '' : 'none'; };
  f.endType.addEventListener('change', syncEnd); syncEnd();
  $('[data-edit-tpl]', f).onclick = () => {
    const type = f.type.value;
    const tm = openTxn(type, null, { _doc: template ? structuredClone(template) : {} });
    if (!tm) return;
    tm.templateCb = doc => { template = templateFrom(type, doc); r.type = type; f.type.disabled = true; $('[data-tsum]', f).innerHTML = summary(); $('[data-edit-tpl]', f).textContent = 'Ubah isi transaksi'; if (!f.name.value) f.name.value = `${RECUR_TYPES[type]} ${templateParty(type, template)}`.trim(); };
    $('.modal-head h2', tm.el).textContent = 'Isi templat: ' + RECUR_TYPES[type];
    $('[data-act="save-new"]', tm.el)?.remove();
    $('[data-act="save-close"]', tm.el).textContent = 'Gunakan sebagai templat';
  };
  const del = $('[data-del]', m.el);
  if (del) del.onclick = async () => { if (!await confirmDialog(`Hapus templat "${esc(r.name)}"? Transaksi yang sudah dibuat tidak terhapus.`, { okText: 'Hapus', danger: true })) return; try { await delRecord('recurring', id); toast('Templat dihapus'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
  $('[data-ok]', m.el).onclick = async () => {
    const d = formData(f);
    if (!d.name.trim()) { toast('Nama templat wajib diisi', 'err'); return; }
    if (!template) { toast('Isi transaksinya terlebih dahulu', 'err'); return; }
    if (!d.nextDate) { toast('Isi tanggal mulai', 'err'); return; }
    const out = Object.assign(src ? structuredClone(src) : { id: uid(), count: 0, created: new Date().toISOString() }, {
      name: d.name.trim(), type: r.type || d.type, freq: d.freq, every: Math.max(1, num(d.every)), nextDate: d.nextDate, anchorDay: +d.nextDate.slice(8),
      endType: d.endType, endDate: d.endDate, endCount: num(d.endCount), mode: d.mode, remindDays: num(d.remindDays), active: src ? d.active : true, template
    });
    if (!src) out.startDate = d.nextDate;
    try { await putRecord('recurring', out); } catch (e) { toast(errMsg(e), 'err'); return; }
    toast('Transaksi berulang tersimpan'); m.close();
    if (location.hash.startsWith('#/recurring')) refresh(); else location.hash = '#/recurring';
    if (out.mode === 'auto' && out.nextDate <= todayISO()) runRecurring();
  };
}

/* =========================================================
   Anggaran
   ========================================================= */
function pageBudgets() {
  const list = DB.budgets.slice().sort((a, b) => b.fyStart.localeCompare(a.fyStart));
  return pageHead('Anggaran', `<button class="btn primary" data-budget-new>${icon('plus', 16)} Anggaran baru</button>`) + tabs(ACCT_TABS, '#/budgets') +
    dataTable([
      { h: 'Nama', f: b => `<a href="#/budget/${b.id}"><b>${esc(b.name)}</b></a>${b.classId ? ` <span class="pill">${esc(className(b.classId))}</span>` : ''}` },
      { h: 'Tahun buku', f: b => `${fmtDate(b.fyStart)} – ${fmtDate(monthEnd(addMonths(b.fyStart, 11)))}` },
      { h: 'Anggaran pendapatan', cls: 'num', f: b => money(sum(budgetAccounts().filter(a => ['income', 'oi'].includes(a.type)), a => budgetTotal(b, a.id))) },
      { h: 'Anggaran beban', cls: 'num', f: b => money(sum(budgetAccounts().filter(a => ['cogs', 'expense', 'oe'].includes(a.type)), a => budgetTotal(b, a.id))) },
      { h: 'Tindakan', cls: 'right', f: b => `<a class="btn sm link" href="#/report/budget?b=${b.id}&p=custom&from=${b.fyStart}&to=${monthEnd(addMonths(b.fyStart, 11))}">Anggaran vs realisasi</a><a class="btn sm link" href="#/budget/${b.id}">Ubah</a>` },
    ], list, { empty: 'Belum ada anggaran. Buat anggaran tahunan per akun untuk membandingkan rencana dengan realisasi.' });
}
function openBudgetNew() {
  const fy = fiscalYearStart(todayISO());
  const years = [-1, 0, 1].map(i => addMonths(fy, 12 * i));
  const body = `<form onsubmit="return false" class="stack-form">
    ${field('Nama anggaran', `<input class="input" name="name" value="Anggaran ${+fy.slice(0, 4) + (DB.company.fiscalStartMonth > 1 ? '/' + (+fy.slice(0, 4) + 1) : '')}">`)}
    ${field('Tahun buku mulai', `<select class="input" name="fyStart">${years.map(y => `<option value="${y}" ${y === fy ? 'selected' : ''}>${fmtDateLong(y)}</option>`).join('')}</select>`)}
    ${DB.classes.length ? field('Berlaku untuk (departemen/proyek)', `<select class="input" name="classId"><option value="">Seluruh perusahaan</option>${DB.classes.filter(c => c.active !== false).map(c => `<option value="${c.id}">${esc((CLASS_KINDS[c.kind] || '') + ': ' + c.name)}</option>`).join('')}</select>`) : ''}
    ${field('Isi awal', `<select class="input" name="prefill"><option value="actual">Dari realisasi 12 bulan sebelumnya</option><option value="empty">Kosong</option></select>`)}
    ${field('Penyesuaian (%)', `<input class="input num" type="number" step="any" name="pct" value="10">`)}
  </form>`;
  const m = openModal({ title: 'Anggaran baru', size: 'md', body, footer: `<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Buat</button>` });
  const f = $('form', m.el);
  $('[data-ok]', m.el).onclick = async () => {
    const d = formData(f);
    const b = { id: uid(), name: d.name.trim() || 'Anggaran', fyStart: d.fyStart, amounts: {}, classId: d.classId || '' };
    if (d.prefill === 'actual') {
      const k = 1 + num(d.pct) / 100;
      for (let i = 0; i < 12; i++) {
        const s = addMonths(d.fyStart, i - 12), bal = balancesMap(s, monthEnd(s), b.classId ? p => p.proj === b.classId || p.loc === b.classId : null);
        for (const a of budgetAccounts()) { const v = Math.round(bal[a.id] * k / 1000) * 1000; if (v) { (b.amounts[a.id] = b.amounts[a.id] || Array(12).fill(0))[i] = v; } }
      }
    }
    try { await putRecord('budgets', b); } catch (e) { toast(errMsg(e), 'err'); return; }
    m.close(); location.hash = '#/budget/' + b.id;
  };
}
function pageBudget(id) {
  const b = byId('budgets', id);
  if (!b) return `<div class="empty">Anggaran tidak ditemukan. <a href="#/budgets">Kembali</a></div>`;
  const months = budgetMonths(b);
  const groups = [['Pendapatan', ['income', 'oi']], ['Beban', ['cogs', 'expense', 'oe']]];
  const row = a => { const v = b.amounts?.[a.id] || Array(12).fill(0); return `<tr data-acct="${a.id}"><td class="sticky">${esc(acctLabel(a))}</td>${v.map((x, i) => `<td><input class="input num bud" type="number" step="any" data-m="${i}" value="${x || ''}"></td>`).join('')}<td><input class="input num bud-tot" type="number" step="any" value="${budgetTotal(b, a.id) || ''}" title="Isi total tahunan untuk membagi rata per bulan"></td></tr>`; };
  afterRender(root => {
    const tbl = $('[data-budget]', root);
    const totals = () => {
      for (const [lbl, types] of groups) {
        const rows = $$(`tbody[data-g="${types[0]}"] tr[data-acct]`, tbl);
        const cols = Array.from({ length: 12 }, (_, i) => sum(rows, tr => num($(`[data-m="${i}"]`, tr).value)));
        $(`tr[data-sum="${types[0]}"]`, tbl).innerHTML = `<td class="sticky"><b>Total ${lbl.toLowerCase()}</b></td>${cols.map(v => `<td class="num"><b>${money(v, false)}</b></td>`).join('')}<td class="num"><b>${money(sum(cols), false)}</b></td>`;
      }
    };
    tbl.addEventListener('input', e => {
      const tr = e.target.closest('tr[data-acct]'); if (!tr) return;
      if (e.target.classList.contains('bud-tot')) { const t = num(e.target.value), per = Math.floor(t / 12 / 1000) * 1000; $$('[data-m]', tr).forEach((inp, i) => inp.value = i < 11 ? per || '' : (t - per * 11) || ''); }
      else $('.bud-tot', tr).value = sum($$('[data-m]', tr), i => num(i.value)) || '';
      totals();
    });
    totals();
    $('[data-budget-save]', root).onclick = async e => {
      const out = Object.assign({}, b, { name: $('[name=bname]', root).value.trim() || b.name, amounts: {} });
      for (const tr of $$('tr[data-acct]', tbl)) { const v = $$('[data-m]', tr).map(i => round2(num(i.value))); if (v.some(Boolean)) out.amounts[tr.dataset.acct] = v; }
      e.target.disabled = true;
      try { await putRecord('budgets', out); toast('Anggaran tersimpan'); } catch (err) { toast(errMsg(err), 'err'); } finally { e.target.disabled = false; }
    };
    const del = $('[data-budget-del]', root);
    if (del) del.onclick = async () => { if (!await confirmDialog(`Hapus anggaran "${esc(b.name)}"?`, { okText: 'Hapus', danger: true })) return; try { await delRecord('budgets', b.id); location.hash = '#/budgets'; } catch (e) { toast(errMsg(e), 'err'); } };
  });
  return `<div class="crumbs"><a href="#/budgets">Anggaran</a> ›</div>` +
    pageHead(esc(b.name), `<button class="btn ghost danger-text" data-budget-del>${icon('trash', 16)} Hapus</button><a class="btn" href="#/report/budget?b=${b.id}&p=custom&from=${b.fyStart}&to=${monthEnd(addMonths(b.fyStart, 11))}">Anggaran vs realisasi</a><button class="btn primary" data-budget-save>Simpan anggaran</button>`, `Tahun buku ${fmtDateLong(b.fyStart)} – ${fmtDateLong(monthEnd(addMonths(b.fyStart, 11)))}`) +
    `<div class="filters">${field('Nama', `<input class="input" name="bname" value="${esc(b.name)}">`)}<p class="muted small" style="align-self:end">Isi kolom <b>Total</b> untuk membagi rata ke 12 bulan, atau isi per bulan.</p></div>
    <div class="card budget-wrap"><table class="table budget" data-budget><thead><tr><th class="sticky">Akun</th>${months.map(m => `<th class="num">${MONTHS[+m.slice(5, 7) - 1]} ${m.slice(2, 4)}</th>`).join('')}<th class="num">Total</th></tr></thead>
    ${groups.map(([lbl, types]) => `<tbody data-g="${types[0]}"><tr class="grp"><td class="sticky" colspan="14"><b>${lbl}</b></td></tr>${budgetAccounts().filter(a => types.includes(a.type)).map(row).join('')}<tr class="sum" data-sum="${types[0]}"></tr></tbody>`).join('')}
    </table></div>`;
}

/* =========================================================
   Aset tetap
   ========================================================= */
const ASSET_GROUPS = [[48, 'Kelompok 1 (4 tahun) — komputer, peralatan kantor kecil'], [96, 'Kelompok 2 (8 tahun) — mebel, kendaraan, mesin ringan'], [192, 'Kelompok 3 (16 tahun) — mesin industri berat'], [240, 'Kelompok 4 (20 tahun) / bangunan permanen'], [120, 'Bangunan tidak permanen (10 tahun)']];
function pageAssets(params) {
  const list = DB.assets.slice().sort((a, b) => a.acquisitionDate.localeCompare(b.acquisitionDate));
  const T = todayISO(), lastMonth = ym(addMonths(T, -1)), thisMonth = ym(T);
  const pending = depreciationOps(lastMonth).length;
  const rows = list.map(a => ({ a, st: assetStatus(a), sch: assetSchedule(a) }));
  const live = rows.filter(r => !r.a.disposed);
  return pageHead('Aset Tetap', `<button class="btn" data-dep-run ${DB.assets.length ? '' : 'disabled'}>Catat penyusutan…</button><button class="btn primary" data-asset-new>${icon('plus', 16)} Aset baru</button>`) + tabs(ACCT_TABS, '#/assets') +
    `<div class="stat-row">
      <div class="card stat"><span class="muted">Harga perolehan</span><b>${money(sum(live, r => r.a.cost))}</b></div>
      <div class="card stat"><span class="muted">Akumulasi penyusutan</span><b>${money(sum(live, r => r.st.accum))}</b></div>
      <div class="card stat"><span class="muted">Nilai buku</span><b>${money(sum(live, r => r.st.book))}</b></div>
      <div class="card stat"><span class="muted">Bulan belum dijurnal (s/d ${MONTHS[+lastMonth.slice(5) - 1]} ${lastMonth.slice(0, 4)})</span><b class="${pending ? 'warn' : ''}">${pending}</b></div>
    </div>
    <p class="muted small">Penyusutan dicatat sebagai jurnal umum bulanan (bertanda <i>penyusutan otomatis</i>). Harga perolehan aset dicatat lewat tagihan/pengeluaran ke akun aset tetap seperti biasa.</p>` +
    dataTable([
      { h: 'Aset', f: r => `<a href="#" data-asset-edit="${r.a.id}"><b>${esc(r.a.name)}</b></a>${r.a.code ? `<div class="muted small">${esc(r.a.code)}</div>` : ''}${r.a.disposed ? ` <span class="pill">Dilepas ${fmtDate(r.a.disposed.date)}</span>` : ''}` },
      { h: 'Tgl perolehan', f: r => fmtDate(r.a.acquisitionDate) },
      { h: 'Metode', f: r => `${DEP_METHODS[r.a.method] || ''}<div class="muted small">${Math.round(num(r.a.lifeMonths) / 12 * 10) / 10} tahun</div>` },
      { h: 'Harga perolehan', cls: 'num', f: r => money(r.a.cost) },
      { h: 'Akumulasi', cls: 'num', f: r => money(r.st.accum) },
      { h: 'Nilai buku', cls: 'num', f: r => money(r.a.disposed ? 0 : r.st.book) },
      { h: 'Penyusutan bulan ini', cls: 'num', f: r => { const s = r.sch.find(x => x.month === thisMonth); return s ? money(s.amount) : '—'; } },
      { h: 'Tindakan', cls: 'right', f: r => `<button class="btn sm link" data-asset-sched="${r.a.id}">Jadwal</button><button class="btn sm link" data-asset-edit="${r.a.id}">Ubah</button>${!r.a.disposed ? `<button class="btn sm link" data-asset-dispose="${r.a.id}">Lepas/jual</button>` : ''}` },
    ], rows, { empty: 'Belum ada aset tetap terdaftar.' });
}
function openAssetForm(id) {
  const src = id ? byId('assets', id) : null;
  const fa = DB.accounts.filter(a => a.type === 'fa');
  const a = src ? structuredClone(src) : { name: '', code: '', acquisitionDate: todayISO(), cost: '', salvage: 0, lifeMonths: 48, method: 'sl', assetAcct: fa.find(x => !/akumulasi/i.test(x.name))?.id || '', accumAcct: fa.find(x => /akumulasi/i.test(x.name))?.id || '', expenseAcct: DB.accounts.find(x => /penyusutan/i.test(x.name) && x.type === 'expense')?.id || '', openingAccum: 0, startMonth: '', active: true };
  const posted = src ? assetStatus(src).postedTotal : 0;
  const body = `<form onsubmit="return false" class="grid g2">
    ${field('Nama aset *', `<input class="input" name="name" value="${esc(a.name)}">`)}
    ${field('Kode / No. inventaris', `<input class="input" name="code" value="${esc(a.code)}">`)}
    ${field('Tanggal perolehan', `<input class="input" type="date" name="acquisitionDate" value="${a.acquisitionDate}">`)}
    ${field('Harga perolehan *', `<input class="input num" type="number" step="any" name="cost" value="${a.cost}">`)}
    ${field('Kelompok aset (pajak)', `<select class="input" name="group"><option value="">— pilih untuk mengisi umur —</option>${ASSET_GROUPS.map(([m, l]) => `<option value="${m}" ${+a.lifeMonths === m ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
    ${field('Umur manfaat (bulan)', `<input class="input num" type="number" min="1" name="lifeMonths" value="${a.lifeMonths}">`)}
    ${field('Metode', `<select class="input" name="method">${Object.entries(DEP_METHODS).map(([k, v]) => `<option value="${k}" ${a.method === k ? 'selected' : ''}>${v}</option>`).join('')}</select>`)}
    ${field('Nilai sisa', `<input class="input num" type="number" step="any" name="salvage" value="${a.salvage}">`)}
    ${field('Akun aset tetap', `<select class="input" name="assetAcct">${acctOptions(a.assetAcct, x => x.type === 'fa' || x.type === 'oa', null)}</select>`)}
    ${field('Akun akumulasi penyusutan', `<select class="input" name="accumAcct">${acctOptions(a.accumAcct, x => x.type === 'fa' || x.type === 'oa', null)}</select>`)}
    ${field('Akun beban penyusutan', `<select class="input" name="expenseAcct">${acctOptions(a.expenseAcct, x => ['expense', 'oe', 'cogs'].includes(x.type), null)}</select>`)}
    <div></div>
    <details class="span2" ${num(a.openingAccum) || a.startMonth ? 'open' : ''}><summary>Aset lama (sudah disusutkan sebelum memakai BukuKas)</summary><div class="grid g2" style="padding:10px 0 0">
      ${field('Akumulasi penyusutan s/d mulai dicatat', `<input class="input num" type="number" step="any" name="openingAccum" value="${a.openingAccum || 0}">`)}
      ${field('Bulan pertama dicatat di BukuKas', `<input class="input" type="month" name="startMonth" value="${a.startMonth || ''}">`)}
    </div></details>
    ${posted ? `<p class="muted small span2">Sudah dijurnal: ${money(posted)}. Perubahan metode/umur hanya memengaruhi bulan yang belum dijurnal.</p>` : ''}
    ${src ? `<label class="check span2"><input type="checkbox" name="active" ${a.active !== false ? 'checked' : ''}> Aktif (disusutkan)</label>` : ''}
  </form>`;
  const m = openModal({ title: src ? 'Ubah aset tetap' : 'Aset tetap baru', size: 'lg', body, footer: `<div class="foot-left"><button class="btn ghost" data-close>Batal</button>${src && !posted && !src.disposed ? `<button class="btn ghost danger-text" data-del>${icon('trash', 16)} Hapus</button>` : ''}</div><div class="foot-right"><button class="btn primary" data-ok>Simpan</button></div>` });
  const f = $('form', m.el);
  f.group.addEventListener('change', () => { if (f.group.value) f.lifeMonths.value = f.group.value; });
  const del = $('[data-del]', m.el);
  if (del) del.onclick = async () => { if (!await confirmDialog('Hapus aset ini?', { okText: 'Hapus', danger: true })) return; try { await delRecord('assets', id); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
  $('[data-ok]', m.el).onclick = async () => {
    const d = formData(f);
    if (!d.name.trim() || !(num(d.cost) > 0)) { toast('Isi nama dan harga perolehan', 'err'); return; }
    if (!d.assetAcct || !d.accumAcct || !d.expenseAcct) { toast('Pilih ketiga akun', 'err'); return; }
    if (d.assetAcct === d.accumAcct) { toast('Akun aset dan akun akumulasi harus berbeda', 'err'); return; }
    const out = Object.assign(src ? structuredClone(src) : { id: uid() }, { name: d.name.trim(), code: d.code, acquisitionDate: d.acquisitionDate, cost: round2(num(d.cost)), salvage: round2(num(d.salvage)), lifeMonths: Math.max(1, Math.round(num(d.lifeMonths))), method: d.method, assetAcct: d.assetAcct, accumAcct: d.accumAcct, expenseAcct: d.expenseAcct, openingAccum: round2(num(d.openingAccum)), startMonth: d.startMonth || '', active: src ? d.active : true });
    try { await putRecord('assets', out); } catch (e) { toast(errMsg(e), 'err'); return; }
    toast('Aset tersimpan'); m.close(); refresh();
  };
}
function openAssetSchedule(id) {
  const a = byId('assets', id); const posted = depPosted(id);
  const rows = assetSchedule(a);
  openModal({ title: 'Jadwal penyusutan · ' + esc(a.name), size: 'lg', body: `<p class="muted">${DEP_METHODS[a.method]} · ${a.lifeMonths} bulan · Harga perolehan ${money(a.cost)} · Nilai sisa ${money(a.salvage)}</p>` +
    dataTable([{ h: 'Bulan', f: r => `${MONTHS[+r.month.slice(5) - 1]} ${r.month.slice(0, 4)}` }, { h: 'Penyusutan', cls: 'num', f: r => money(r.amount) }, { h: 'Akumulasi', cls: 'num', f: r => money(r.accum) }, { h: 'Nilai buku', cls: 'num', f: r => money(r.book) }, { h: 'Status', f: r => posted.has(r.month) ? '<span class="pill st-paid">Dijurnal</span>' : r.month < ym(todayISO()) ? '<span class="pill st-overdue">Belum</span>' : '' }], rows, { empty: 'Tidak ada penyusutan (aset sudah habis disusutkan atau nilai sisa = harga perolehan).' }),
    footer: `<button class="btn" data-close>Tutup</button>` });
}
function openDepreciationRun() {
  const T = todayISO();
  const months = Array.from({ length: 13 }, (_, i) => ym(addMonths(T, -i)));
  const body = `<form onsubmit="return false" class="stack-form">${field('Catat penyusutan sampai dengan bulan', `<select class="input" name="upto">${months.map((m, i) => `<option value="${m}" ${i === 1 ? 'selected' : ''}>${MONTHS_LONG[+m.slice(5) - 1]} ${m.slice(0, 4)}</option>`).join('')}</select>`)}<div data-prev class="muted"></div></form>`;
  const m = openModal({ title: 'Catat penyusutan', size: 'md', body, footer: `<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Buat jurnal</button>` });
  const f = $('form', m.el);
  const prev = () => { const ops = depreciationOps(f.upto.value); $('[data-prev]', f).innerHTML = ops.length ? `Akan dibuat <b>${ops.length} jurnal</b> bulanan, total <b>${money(sum(ops, o => sum(o.data.lines, l => l.debit)))}</b>.` : 'Semua penyusutan sampai bulan ini sudah dijurnal.'; };
  f.upto.addEventListener('change', prev); prev();
  $('[data-ok]', m.el).onclick = async () => {
    const ops = depreciationOps(f.upto.value);
    if (!ops.length) { m.close(); return; }
    if (!await closeGuard(ops.map(o => o.data.date))) return;
    try { await commitBatch(ops, `Penyusutan aset tetap s/d ${f.upto.value}: ${ops.length} jurnal`); } catch (e) { toast(errMsg(e), 'err'); return; }
    toast(`${ops.length} jurnal penyusutan dibuat`); m.close(); refresh();
  };
}
function openAssetDispose(id) {
  const a = byId('assets', id); const st = assetStatus(a);
  const body = `<form onsubmit="return false" class="grid g2">
    <p class="span2">Nilai buku saat ini <b>${money(st.book)}</b> (perolehan ${money(a.cost)} − akumulasi ${money(st.accum)}). Pastikan penyusutan sampai bulan sebelum pelepasan sudah dijurnal.</p>
    ${field('Tanggal pelepasan', `<input class="input" type="date" name="date" value="${todayISO()}">`)}
    ${field('Hasil penjualan (0 jika dihapus)', `<input class="input num" type="number" step="any" name="proceeds" value="0">`)}
    ${field('Diterima di akun', `<select class="input" name="acct">${acctOptions(firstBank(), a => isPayAcct(a) || a.type === 'ar' || a.type === 'oca', null)}</select>`, 'span2')}
  </form>`;
  const m = openModal({ title: 'Lepas / jual aset · ' + esc(a.name), size: 'md', body, footer: `<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Catat pelepasan</button>` });
  const f = $('form', m.el);
  $('[data-ok]', m.el).onclick = async () => {
    const d = formData(f);
    if (!await closeGuard([d.date])) return;
    const alloc = numberAllocator();
    // susutkan dulu bulan-bulan yang belum dijurnal sebelum bulan pelepasan (khusus aset ini)
    const ops = depreciationOps(ym(addMonths(d.date, -1)), alloc).map(o => ({ coll: o.coll, data: Object.assign({}, o.data, { lines: o.data.lines.filter(l => l.assetId === id) }) })).filter(o => o.data.lines.length);
    const extra = sum(ops, o => sum(o.data.lines, l => l.credit));
    const j = disposalJournal(a, d.date, num(d.proceeds), d.acct, alloc, extra);
    const upd = Object.assign({}, a, { disposed: { date: d.date, proceeds: num(d.proceeds), acct: d.acct, journalId: j.id }, active: false });
    try { await commitBatch([...ops, { coll: 'journals', data: j }, { coll: 'assets', data: upd }], 'Pelepasan aset ' + a.name); } catch (e) { toast(errMsg(e), 'err'); return; }
    toast('Pelepasan aset dicatat'); m.close(); refresh();
  };
}

/* =========================================================
   Proyek & lokasi
   ========================================================= */
function pageClasses() {
  const block = kind => {
    const list = DB.classes.filter(c => c.kind === kind).sort((a, b) => (a.active === false) - (b.active === false) || a.name.localeCompare(b.name));
    const T = todayISO(), fy = fiscalYearStart(T);
    return `<section class="card"><div class="card-head"><h3>${CLASS_KINDS[kind]}</h3><button class="btn sm" data-class-new="${kind}">${icon('plus', 14)} Tambah</button></div>` +
      dataTable([
        { h: 'Nama', f: c => `<b>${esc(c.name)}</b>${c.customerId ? `<div class="muted small">${esc(partyName('customer', c.customerId))}</div>` : ''}${c.active === false ? ' <span class="pill">Nonaktif</span>' : ''}` },
        { h: 'Laba tahun ini', cls: 'num', f: c => { const n = plSummary(fy, T, p => p[kind === 'project' ? 'proj' : 'loc'] === c.id).net; return `<span class="${n < 0 ? 'neg' : ''}">${money(n)}</span>`; } },
        { h: '', cls: 'right', f: c => `<button class="btn sm link" data-class-edit="${c.id}">Ubah</button>` },
      ], list, { empty: kind === 'project' ? 'Belum ada proyek.' : 'Belum ada lokasi/cabang.' }) +
      `<a class="card-link" href="#/report/${kind === 'project' ? 'pl_proj' : 'pl_loc'}">Laba Rugi per ${CLASS_KINDS[kind].toLowerCase()} →</a></section>`;
  };
  return pageHead('Proyek &amp; Lokasi') + tabs(ACCT_TABS, '#/classes') +
    `<p class="muted small">Tandai transaksi dengan proyek dan/atau lokasi (cabang) untuk melihat laba rugi per proyek atau per cabang. Kolom Proyek/Lokasi muncul di formulir transaksi setelah ada minimal satu data di sini.</p>
    <div class="settings-grid">${block('project')}${block('location')}</div>`;
}
function openClassForm(kind, id) {
  const src = id ? byId('classes', id) : null;
  kind = src?.kind || kind;
  const c = src ? { ...src } : { name: '', kind, customerId: '', notes: '', active: true };
  const body = `<form onsubmit="return false" class="stack-form">
    ${field('Nama ' + CLASS_KINDS[kind].toLowerCase(), `<input class="input" name="name" value="${esc(c.name)}">`)}
    ${kind === 'project' ? field('Pelanggan (opsional)', `<select class="input" name="customerId"><option value="">—</option>${options(activeOnly(DB.customers, c.customerId), c.customerId)}</select>`) : ''}
    ${field('Catatan', `<textarea class="input" name="notes" rows="2">${esc(c.notes || '')}</textarea>`)}
    ${src ? `<label class="check"><input type="checkbox" name="active" ${c.active !== false ? 'checked' : ''}> Aktif</label>` : ''}
  </form>`;
  const m = openModal({ title: (src ? 'Ubah ' : 'Tambah ') + CLASS_KINDS[kind].toLowerCase(), size: 'md', body, footer: `<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>` });
  const f = $('form', m.el);
  $('[data-ok]', m.el).onclick = async () => {
    const d = formData(f);
    if (!d.name.trim()) { toast('Nama wajib diisi', 'err'); return; }
    if (DB.classes.some(x => x.kind === kind && x.id !== id && x.name.toLowerCase() === d.name.trim().toLowerCase())) { toast('Nama sudah dipakai', 'err'); return; }
    const out = Object.assign(src ? { ...src } : { id: uid(), kind }, { name: d.name.trim(), customerId: d.customerId || '', notes: d.notes, active: src ? d.active : true });
    try { await putRecord('classes', out); } catch (e) { toast(errMsg(e), 'err'); return; }
    toast(CLASS_KINDS[kind] + ' tersimpan'); m.close(); refresh();
  };
}
