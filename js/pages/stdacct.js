'use strict';
/* =========================================================
   Batch AI — Standar akuntansi lanjutan
   1. Cadangan kerugian kredit ekspektasian piutang (PSAK 71, pendekatan sederhana dengan matriks provisi)
   2. Uji penurunan nilai aset tetap (PSAK 48): indikator, nilai terpulihkan (nilai wajar − biaya pelepasan / nilai pakai), jurnal rugi & pemulihan
   3. Kontrak multi-elemen (PSAK 72): alokasi harga transaksi ke kewajiban pelaksanaan, jadwal pengakuan pendapatan, aset/liabilitas kontrak
   4. Generator catatan atas laporan keuangan (CALK)
   ========================================================= */
SYS_ACCOUNTS.push(
  ['a1290', '1-1290', 'Cadangan Kerugian Penurunan Nilai Piutang', 'oca', 'ecl_allow'],
  ['a1595', '1-1595', 'Akumulasi Rugi Penurunan Nilai Aset', 'fa', 'impair_acc'],
  ['a2330', '2-2330', 'Liabilitas Kontrak', 'ocl', 'contract_liab'],
  ['a6810', '6-6810', 'Beban Kerugian Kredit Ekspektasian', 'expense', 'ecl_exp'],
  ['a6820', '6-6820', 'Rugi Penurunan Nilai Aset', 'oe', 'impair_loss'],
  ['a7320', '7-7320', 'Pemulihan Rugi Penurunan Nilai Aset', 'oi', 'impair_rev'],
);
Object.assign(FISCAL_SYS_DEFAULT, { ecl_exp: 'nd', impair_loss: 'nd', impair_rev: 'final' });
const sdPct = v => _nf.format(Math.round(v * 100) / 100) + '%';

/* ---------------------------------------------------------
   1. Kerugian kredit ekspektasian (ECL)
   --------------------------------------------------------- */
const ECL_BUCKETS = ['Belum jatuh tempo', '1–30 hari', '31–60 hari', '61–90 hari', '> 90 hari'];
const eclCfg = () => ({ rates: [0.5, 2, 5, 15, 50], fli: 0, specific: {}, ...(DB.company.ecl || {}) });
/* specific: { customerId: { pct, reason } } — dinilai individual, dikeluarkan dari matriks */
function eclCalc(asOf = todayISO()) {
  const c = eclCfg(), rows = agingData('ar', asOf), adj = 1 + num(c.fli) / 100;
  const bucket = [0, 0, 0, 0, 0], specific = [];
  for (const r of rows) {
    const sp = c.specific[r.id];
    if (sp && num(sp.pct)) { specific.push({ id: r.id, name: r.name, bal: round2(r.total), pct: num(sp.pct), reason: sp.reason || '', ecl: Math.round(r.total * num(sp.pct) / 100) }); continue; }
    r.b.forEach((v, i) => bucket[i] += v);
  }
  const matrix = bucket.map((bal, i) => { const rate = Math.round(Math.min(100, num(c.rates[i]) * adj) * 10000) / 10000; return { label: ECL_BUCKETS[i], bal: round2(bal), rate, ecl: Math.round(bal * rate / 100) }; });
  const required = round2(sum(matrix, m => m.ecl) + sum(specific, s => s.ecl));
  const acc = sysAcct('ecl_allow'), book = acc ? -round2(balancesMap(null, asOf)[acc.id] || 0) : 0;
  const gross = round2(sum(rows, r => r.total));
  return { matrix, specific, required, book, adj: round2(required - book), gross, coverage: gross ? required / gross * 100 : 0 };
}
function eclJournal(asOf, adjAmt, alloc = numberAllocator()) {
  const a = Math.abs(adjAmt), up = adjAmt > 0;
  return { id: uid(), number: alloc('journal'), date: asOf, memo: `Penyesuaian cadangan kerugian kredit ekspektasian per ${fmtDate(asOf)}`, eclAsOf: asOf, created: new Date().toISOString(),
    lines: [{ acct: sysAcct('ecl_exp').id, debit: up ? a : 0, credit: up ? 0 : a, desc: up ? 'Beban kerugian kredit ekspektasian' : 'Pemulihan cadangan kerugian kredit' }, { acct: sysAcct('ecl_allow').id, debit: up ? 0 : a, credit: up ? a : 0, desc: 'Cadangan kerugian penurunan nilai piutang' }] };
}
/* Penghapusan piutang: nota kredit tanpa PPN ke akun cadangan, diterapkan ke faktur */
function eclWriteOffDoc(inv, date, reason, alloc = numberAllocator()) {
  const bal = invoiceBalance(inv);
  return { id: uid(), number: alloc('creditMemo'), date, customerId: inv.customerId, currency: inv.currency || HOME_CUR, fxRate: inv.fxRate || 1, taxRate: 0, discountPct: 0, eclWriteOff: true, memo: 'Penghapusan piutang ' + inv.number + (reason ? ' — ' + reason : ''),
    lines: [{ itemId: '', desc: 'Penghapusan piutang tak tertagih ' + inv.number, qty: 1, rate: bal, taxable: false, incAcct: sysAcct('ecl_allow').id }], applied: [{ docId: inv.id, amount: bal }], created: new Date().toISOString() };
}
function pageEcl(params) {
  const asOf = params.at || todayISO(), E = eclCalc(asOf), c = eclCfg(), w = can('write'), admin = can('admin');
  const wo = DB.creditMemos.filter(m => m.eclWriteOff), yr = asOf.slice(0, 4);
  return pageHead('Cadangan Kerugian Piutang', `${admin ? `<button class="btn" data-ecl-cfg>${icon('gear', 16)} Tarif & penilaian individual</button>` : ''}${w && Math.abs(E.adj) >= 1 ? `<button class="btn primary" data-ecl-post="${asOf}">Bukukan penyesuaian ${money(E.adj)}</button>` : ''}`,
    'Kerugian kredit ekspektasian (PSAK 71, pendekatan sederhana): matriks provisi per umur piutang, disesuaikan dengan kondisi ekonomi ke depan, ditambah penilaian individual pelanggan bermasalah.') + tabs(ACCT_TABS, '#/ecl') +
    `<div class="filters"><label class="muted small">Per tanggal</label><input class="input" type="date" value="${asOf}" data-ecl-at></div>
    <div class="kpis row"><div class="kpi"><span>Piutang bruto</span><b>${money(E.gross)}</b></div><div class="kpi"><span>Cadangan seharusnya</span><b>${money(E.required)}</b></div><div class="kpi"><span>Cadangan tercatat</span><b>${money(E.book)}</b></div>
      <div class="kpi ${Math.abs(E.adj) >= 1 ? 'warn' : ''}"><span>Penyesuaian</span><b>${money(E.adj)}</b></div><div class="kpi"><span>Rasio cakupan</span><b>${sdPct(E.coverage)}</b></div></div>
    <div class="card"><h3>Matriks provisi${num(c.fli) ? ` <span class="muted small">(penyesuaian ke depan ${num(c.fli) > 0 ? '+' : ''}${num(c.fli)}%)</span>` : ''}</h3><table class="rpt"><thead><tr><th>Umur</th><th class="num">Saldo</th><th class="num">Tarif kerugian</th><th class="num">Cadangan</th></tr></thead><tbody>
      ${E.matrix.map(m => `<tr><td>${m.label}</td><td class="num">${money(m.bal)}</td><td class="num">${sdPct(m.rate)}</td><td class="num">${money(m.ecl)}</td></tr>`).join('')}
      <tr class="total"><td>Jumlah matriks</td><td class="num">${money(sum(E.matrix, m => m.bal))}</td><td></td><td class="num">${money(sum(E.matrix, m => m.ecl))}</td></tr></tbody></table></div>
    <div class="card"><h3>Penilaian individual</h3>` + dataTable([{ h: 'Pelanggan', f: s => esc(s.name) }, { h: 'Alasan', f: s => esc(s.reason) }, { h: 'Saldo', cls: 'num', f: s => money(s.bal) }, { h: '%', cls: 'num', f: s => sdPct(s.pct) }, { h: 'Cadangan', cls: 'num', f: s => money(s.ecl) }], E.specific, { empty: 'Tidak ada pelanggan yang dinilai individual.' }) + `</div>
    <div class="card"><h3>Penghapusan piutang ${yr}</h3>${w ? `<p><button class="btn sm" data-ecl-wo>Hapus piutang tak tertagih…</button></p>` : ''}` +
    dataTable([{ h: 'Nota', f: m => `<a href="#" data-open="creditMemo" data-id="${m.id}">${esc(m.number)}</a>` }, { h: 'Tanggal', f: m => fmtDate(m.date) }, { h: 'Pelanggan', f: m => esc(partyName('customer', m.customerId)) }, { h: 'Keterangan', f: m => esc(m.memo || '') }, { h: 'Jumlah', cls: 'num', f: m => money(salesTotals(m).total * fx(m)) }],
      wo.filter(m => m.date.slice(0, 4) === yr), { empty: 'Belum ada penghapusan tahun ini.' }) + `</div>
    <p class="muted small">Tarif kerugian sebaiknya diturunkan dari pengalaman penghapusan 3–5 tahun terakhir per umur piutang. Penghapusan piutang mengurangi cadangan, bukan beban. Secara fiskal, cadangan tidak dapat dibiayakan (koreksi positif); penghapusan piutang baru dapat dibiayakan bila memenuhi syarat Pasal 6 ayat (1) huruf h UU PPh.</p>`;
}
function openEclCfg() {
  const c = eclCfg(), sp = Object.entries(c.specific || {});
  const row = ([id, v] = ['', {}]) => `<tr data-sp><td><select class="input" name="cid">${options(DB.customers.filter(x => x.active !== false), id, { blank: '—' })}</select></td><td><input class="input num" type="number" step="any" name="pct" value="${v.pct ?? 100}"></td><td><input class="input" name="reason" value="${esc(v.reason || '')}" placeholder="pailit, sengketa, PKPU…"></td><td><button type="button" class="icon-btn" data-row-del>${icon('trash', 14)}</button></td></tr>`;
  const m = openModal({ title: 'Tarif kerugian & penilaian individual', size: 'lg', body: `<form data-eclf onsubmit="return false"><h4>Tarif kerugian historis per umur (%)</h4><div class="grid g5">${ECL_BUCKETS.map((l, i) => field(l, `<input class="input num" type="number" step="any" name="r${i}" value="${num(c.rates[i])}">`)).join('')}</div>
    ${field('Penyesuaian informasi ke depan (% dari tarif, mis. +10 bila ekonomi melemah)', `<input class="input num" type="number" step="any" name="fli" value="${num(c.fli)}">`)}
    <h4>Pelanggan dinilai individual</h4><table class="table compact"><thead><tr><th>Pelanggan</th><th>% cadangan</th><th>Alasan</th><th></th></tr></thead><tbody data-sps>${(sp.length ? sp : [undefined]).map(x => row(x)).join('')}</tbody></table><button type="button" class="btn sm" data-sp-add>${icon('plus', 14)} Pelanggan</button></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-eclf]', m.el);
  f.addEventListener('click', e => { if (e.target.closest('[data-sp-add]')) $('[data-sps]', f).insertAdjacentHTML('beforeend', row()); const x = e.target.closest('[data-row-del]'); if (x) x.closest('tr').remove(); });
  $('[data-ok]', m.el).onclick = async () => {
    const specific = {}; for (const tr of $$('[data-sp]', f)) { const id = $('[name=cid]', tr).value; if (id) specific[id] = { pct: num($('[name=pct]', tr).value), reason: $('[name=reason]', tr).value.trim() }; }
    try { await saveCompany({ ...DB.company, ecl: { rates: ECL_BUCKETS.map((_, i) => num(f['r' + i].value)), fli: num(f.fli.value), specific } }); m.close(); toast('Pengaturan cadangan disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openEclWriteOff() {
  const open = DB.invoices.filter(i => invoiceBalance(i) > 0.5).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  if (!open.length) return toast('Tidak ada faktur terbuka', 'err');
  const m = openModal({ title: 'Hapus piutang tak tertagih', body: `<form data-wo onsubmit="return false">${field('Faktur', `<select class="input" name="inv">${open.map(i => `<option value="${i.id}">${esc(i.number)} · ${esc(partyName('customer', i.customerId))} · ${money(invoiceBalance(i))} · jatuh tempo ${fmtDate(i.dueDate)}</option>`).join('')}</select>`)}
    <div class="grid g2">${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Alasan', '<input class="input" name="reason" placeholder="pelanggan pailit / tidak dapat dihubungi">')}</div>
    <p class="muted small">Dibuat nota kredit tanpa PPN yang mendebit Cadangan Kerugian Penurunan Nilai Piutang. Pastikan cadangan cukup; bila tidak, bukukan penyesuaian cadangan dulu.</p></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary danger" data-ok>Hapus piutang</button>' });
  $('[data-ok]', m.el).onclick = async () => {
    const f = $('[data-wo]', m.el), inv = byId('invoices', f.inv.value); if (!await closeGuard([f.date.value])) return;
    const d = eclWriteOffDoc(inv, f.date.value, f.reason.value.trim());
    try { await commitBatch([{ coll: 'creditMemos', data: d }], 'Hapus piutang ' + inv.number); bumpNumber('creditMemo', d.number); m.close(); toast('Piutang dihapus · ' + d.number); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

/* ---------------------------------------------------------
   2. Penurunan nilai aset (PSAK 48)
   --------------------------------------------------------- */
const IMP_IND = {
  ext1: 'Nilai pasar aset turun signifikan melebihi penurunan karena waktu/pemakaian', ext2: 'Perubahan teknologi, pasar, ekonomi atau hukum yang merugikan', ext3: 'Suku bunga pasar naik sehingga nilai pakai turun',
  ext4: 'Nilai tercatat aset neto entitas melebihi kapitalisasi pasarnya', int1: 'Aset usang atau rusak fisik', int2: 'Aset menganggur, rencana dihentikan atau dijual sebelum waktunya', int3: 'Kinerja ekonomi aset lebih buruk dari perkiraan (laporan internal)',
};
const assetCarrying = (a, asOf = todayISO()) => {
  const st = assetStatus(a), imp = round2(sum((a.impairments || []).filter(x => x.date <= asOf), x => num(x.amount)));
  const rev = round2(sum((a.revals || []).filter(x => x.date <= asOf), x => num(x.change)));
  return { cost: num(a.cost), accum: st.accum, imp, rev, carrying: round2(st.book - imp + rev) };
};
/* Nilai pakai: arus kas bersih tahunan didiskonto + nilai terminal */
function viuCalc(flows, ratePct, terminal = 0) {
  const r = num(ratePct) / 100; let pv = 0;
  flows.forEach((cf, i) => pv += num(cf) / Math.pow(1 + r, i + 1));
  if (num(terminal)) pv += num(terminal) / Math.pow(1 + r, flows.length || 1);
  return Math.round(pv);
}
/* Rugi = nilai tercatat − nilai terpulihkan (bila positif). Pemulihan dibatasi akumulasi rugi sebelumnya. */
function impairTest(a, recoverable, asOf = todayISO()) {
  const C = assetCarrying(a, asOf), rec = round2(num(recoverable)), diff = round2(C.carrying - rec);
  if (diff > 0) return { ...C, recoverable: rec, loss: diff, reversal: 0 };
  return { ...C, recoverable: rec, loss: 0, reversal: Math.min(-diff, C.imp) };
}
function impairJournal(a, date, amt, alloc = numberAllocator()) {
  const loss = amt > 0, v = Math.abs(amt);
  return { id: uid(), number: alloc('journal'), date, memo: (loss ? 'Rugi penurunan nilai ' : 'Pemulihan penurunan nilai ') + a.name, impairOf: a.id, created: new Date().toISOString(),
    lines: loss ? [{ acct: sysAcct('impair_loss').id, debit: v, credit: 0, desc: 'Rugi penurunan nilai ' + a.name, assetId: a.id }, { acct: sysAcct('impair_acc').id, debit: 0, credit: v, desc: 'Akumulasi penurunan nilai ' + a.name, assetId: a.id }]
      : [{ acct: sysAcct('impair_acc').id, debit: v, credit: 0, desc: 'Pemulihan penurunan nilai ' + a.name, assetId: a.id }, { acct: sysAcct('impair_rev').id, debit: 0, credit: v, desc: 'Pemulihan rugi penurunan nilai ' + a.name, assetId: a.id }] };
}
function pageImpairment(params) {
  const asOf = params.at || todayISO(), w = can('write');
  const L = DB.assets.filter(a => a.active !== false && !a.disposed).map(a => ({ a, ...assetCarrying(a, asOf), ind: Object.keys(a.impairInd || {}).filter(k => a.impairInd[k]) }));
  const tests = DB.assets.flatMap(a => (a.impairTests || []).map(t => ({ a, t }))).sort((x, y) => y.t.date.localeCompare(x.t.date));
  return pageHead('Penurunan Nilai Aset', '', 'PSAK 48: pada setiap akhir periode nilai apakah ada indikasi penurunan nilai. Bila ada, bandingkan nilai tercatat dengan nilai terpulihkan (yang lebih tinggi antara nilai wajar dikurangi biaya pelepasan dan nilai pakai).') + tabs(ACCT_TABS, '#/impairment') +
    `<div class="kpis row"><div class="kpi"><span>Aset dengan indikasi</span><b>${L.filter(x => x.ind.length).length}</b></div><div class="kpi"><span>Nilai tercatat</span><b>${money(sum(L, x => x.carrying))}</b></div><div class="kpi"><span>Akumulasi penurunan nilai</span><b>${money(sum(L, x => x.imp))}</b></div><div class="kpi"><span>Uji tahun ${asOf.slice(0, 4)}</span><b>${tests.filter(x => x.t.date.slice(0, 4) === asOf.slice(0, 4)).length}</b></div></div>` +
    dataTable([{ h: 'Aset', f: x => `<b>${esc(x.a.name)}</b><div class="muted small">${esc(x.a.code || '')}</div>` }, { h: 'Harga perolehan', cls: 'num', f: x => money(x.cost) }, { h: 'Akum. penyusutan', cls: 'num', f: x => money(x.accum) }, { h: 'Akum. penurunan nilai', cls: 'num', f: x => x.imp ? money(x.imp) : '—' },
      { h: 'Nilai tercatat', cls: 'num', f: x => `<b>${money(x.carrying)}</b>` }, { h: 'Indikasi', f: x => x.ind.length ? `<span class="pill st-partial" title="${esc(x.ind.map(k => IMP_IND[k]).join('\n'))}">${x.ind.length} indikasi</span>` : '<span class="muted small">tidak ada</span>' },
      { h: '', cls: 'right', f: x => w ? `<button class="btn sm link" data-imp-ind="${x.a.id}">Indikasi</button><button class="btn sm link" data-imp-test="${x.a.id}">Uji</button>` : '' }], L, { empty: 'Belum ada aset tetap.' }) +
    `<div class="card"><h3>Riwayat uji penurunan nilai</h3>` + dataTable([{ h: 'Tanggal', f: x => fmtDate(x.t.date) }, { h: 'Aset', f: x => esc(x.a.name) }, { h: 'Nilai tercatat', cls: 'num', f: x => money(x.t.carrying) }, { h: 'Nilai wajar − biaya', cls: 'num', f: x => x.t.fvlcd ? money(x.t.fvlcd) : '—' }, { h: 'Nilai pakai', cls: 'num', f: x => x.t.viu ? money(x.t.viu) : '—' },
      { h: 'Terpulihkan', cls: 'num', f: x => money(x.t.recoverable) }, { h: 'Rugi / pemulihan', cls: 'num', f: x => x.t.loss ? `<span class="neg">${money(x.t.loss)}</span>` : x.t.reversal ? `<span class="pos">+${money(x.t.reversal)}</span>` : 'tidak ada' },
      { h: 'Jurnal', f: x => x.t.journalId ? `<a href="#" data-open="journal" data-id="${x.t.journalId}">${esc(getTxn('journal', x.t.journalId)?.number || '')}</a>` : '' }], tests, { empty: 'Belum ada uji.' }) +
    `<p class="muted small">Setelah rugi penurunan nilai diakui, penyusutan bulan berikutnya dihitung ulang dari nilai tercatat baru selama sisa masa manfaat. Secara fiskal, rugi penurunan nilai bukan biaya (koreksi positif).</p></div>`;
}
function openImpInd(id) {
  const a = byId('assets', id), cur = a.impairInd || {};
  const m = openModal({ title: 'Indikasi penurunan nilai · ' + a.name, body: `<form data-ii onsubmit="return false"><h4>Sumber eksternal</h4>${Object.entries(IMP_IND).filter(([k]) => k.startsWith('ext')).map(([k, l]) => `<label class="check"><input type="checkbox" name="${k}" ${cur[k] ? 'checked' : ''}> ${esc(l)}</label>`).join('')}
    <h4>Sumber internal</h4>${Object.entries(IMP_IND).filter(([k]) => k.startsWith('int')).map(([k, l]) => `<label class="check"><input type="checkbox" name="${k}" ${cur[k] ? 'checked' : ''}> ${esc(l)}</label>`).join('')}</form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => {
    const f = $('[data-ii]', m.el), ind = Object.fromEntries(Object.keys(IMP_IND).map(k => [k, f[k].checked]));
    try { await commitBatch([{ coll: 'assets', data: { ...a, impairInd: ind, impairIndAt: todayISO() } }], 'Indikasi ' + a.name); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openImpTest(id) {
  const a = byId('assets', id), C = assetCarrying(a);
  const m = openModal({ title: 'Uji penurunan nilai · ' + a.name, size: 'lg', body: `<form data-it onsubmit="return false"><p>Nilai tercatat saat ini: <b>${money(C.carrying)}</b>${C.imp ? ` (termasuk akumulasi penurunan nilai ${money(C.imp)})` : ''}</p>
    <div class="grid g3">${field('Tanggal uji', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Nilai wajar', '<input class="input num" type="number" step="any" name="fv" placeholder="harga pasar / penilai">')}${field('Biaya pelepasan', '<input class="input num" type="number" step="any" name="cd">')}</div>
    <h4>Nilai pakai (opsional)</h4><div class="grid g3">${field('Arus kas bersih per tahun (pisah koma)', '<input class="input" name="flows" placeholder="120000000, 110000000, 100000000">')}${field('Tingkat diskonto sebelum pajak (%)', '<input class="input num" type="number" step="any" name="rate" value="12">')}${field('Nilai terminal', '<input class="input num" type="number" step="any" name="term">')}</div>
    ${field('Dasar penilaian / catatan', '<input class="input" name="note" placeholder="laporan KJPP no. …">')}<div class="card" data-it-sum></div></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan uji & bukukan</button>' });
  const f = $('[data-it]', m.el);
  const calc = () => {
    const fvlcd = f.fv.value ? round2(num(f.fv.value) - num(f.cd.value)) : 0, flows = f.flows.value.split(/[;,\s]+/).map(num).filter(x => x), viu = flows.length ? viuCalc(flows, f.rate.value, f.term.value) : 0;
    const rec = Math.max(fvlcd, viu), T = impairTest(a, rec, f.date.value);
    $('[data-it-sum]', f).innerHTML = rec ? `Nilai wajar − biaya pelepasan <b>${money(fvlcd)}</b> · nilai pakai <b>${money(viu)}</b> · nilai terpulihkan <b>${money(rec)}</b><br>${T.loss ? `<span class="neg">Rugi penurunan nilai ${money(T.loss)}</span>` : T.reversal ? `<span class="pos">Pemulihan ${money(T.reversal)}</span>` : 'Tidak terjadi penurunan nilai.'}` : '<span class="muted">Isi nilai wajar dan/atau arus kas.</span>';
    return { fvlcd, viu, rec, T };
  };
  f.addEventListener('input', calc); calc();
  $('[data-ok]', m.el).onclick = async () => {
    const { fvlcd, viu, rec, T } = calc(); if (!rec) return toast('Isi nilai wajar atau arus kas', 'err');
    if (!await closeGuard([f.date.value])) return;
    const amt = T.loss || -T.reversal, ops = [], test = { date: f.date.value, carrying: T.carrying, fvlcd, viu, recoverable: rec, loss: T.loss, reversal: T.reversal, note: f.note.value.trim() };
    const upd = { ...a, impairTests: [...(a.impairTests || []), test] };
    if (amt) { const j = impairJournal(a, f.date.value, amt); ops.push({ coll: 'journals', data: j }); test.journalId = j.id; upd.impairments = [...(a.impairments || []), { date: f.date.value, amount: amt, journalId: j.id }]; }
    ops.push({ coll: 'assets', data: upd });
    try { await commitBatch(ops, 'Uji penurunan nilai ' + a.name); m.close(); toast(amt ? (amt > 0 ? 'Rugi penurunan nilai dibukukan' : 'Pemulihan dibukukan') : 'Uji disimpan — tidak ada penurunan nilai'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

/* ---------------------------------------------------------
   3. Kontrak multi-elemen (PSAK 72)
   --------------------------------------------------------- */
const PO_KIND = { point: 'Pada satu titik waktu (saat diserahkan)', over: 'Sepanjang waktu (merata per bulan)' };
const rcNo = () => 'KTR-' + (1001 + DB.revContracts.reduce((m, x) => Math.max(m, +(String(x.number).match(/(\d+)$/) || [0, 1000])[1] - 1000), 0));
/* Alokasi harga transaksi proporsional harga jual berdiri sendiri; selisih pembulatan ke elemen terakhir */
function rcAllocate(c) {
  const obs = c.obligations || [], tot = sum(obs, o => num(o.ssp)), price = num(c.price); let acc = 0;
  return obs.map((o, i) => { const v = i === obs.length - 1 ? round2(price - acc) : Math.round(tot ? price * num(o.ssp) / tot : 0); acc += v; return { ...o, alloc: v, discount: round2(num(o.ssp) - v) }; });
}
/* Jadwal pengakuan per bulan: [{month, obId, amount}] */
function rcSchedule(c) {
  const out = [];
  for (const o of rcAllocate(c)) {
    if (o.kind === 'point') { if (o.deliveredDate) out.push({ month: ym(o.deliveredDate), obId: o.id, amount: o.alloc }); continue; }
    const n = Math.max(1, Math.floor(num(o.months) || 1)), start = ym(o.start || c.date), each = Math.round(o.alloc / n);
    for (let i = 0; i < n; i++) out.push({ month: ymAdd(start, i), obId: o.id, amount: i === n - 1 ? round2(o.alloc - each * (n - 1)) : each });
  }
  return out;
}
const rcPosted = c => new Set(DB.journals.filter(j => j.revContractId === c.id).map(j => j.revMonth));
function rcStatus(c, asOf = todayISO()) {
  const S = rcSchedule(c), M = ym(asOf), rec = round2(sum(S.filter(s => s.month <= M), s => s.amount));
  const billed = round2(sum(DB.invoices.filter(i => i.revContractId === c.id && i.date <= asOf), i => salesTotals(i).subtotal * fx(i)));
  return { recognized: rec, billed, asset: Math.max(0, round2(rec - billed)), liab: Math.max(0, round2(billed - rec)), remaining: round2(num(c.price) - rec), pending: S.filter(s => s.month <= M && !rcPosted(c).has(s.month)).length };
}
/* Jurnal pengakuan pendapatan per kontrak per bulan s.d. bulan `upto` */
function rcRecognitionOps(upto, alloc = numberAllocator()) {
  const ops = [];
  for (const c of DB.revContracts.filter(c => c.status !== 'cancelled')) {
    const posted = rcPosted(c), by = new Map(), obs = Object.fromEntries(rcAllocate(c).map(o => [o.id, o]));
    for (const s of rcSchedule(c)) if (s.month <= upto && !posted.has(s.month)) { if (!by.has(s.month)) by.set(s.month, []); by.get(s.month).push(s); }
    for (const [M, L] of [...by.entries()].sort()) {
      const tot = round2(sum(L, s => s.amount)); if (!tot) continue;
      const lines = [{ acct: sysAcct('contract_liab').id, debit: tot, credit: 0, desc: 'Pengakuan pendapatan kontrak ' + c.number, partyId: c.customerId }];
      for (const s of L) { const o = obs[s.obId], it = o.itemId && getItem(o.itemId); lines.push({ acct: o.incAcct || it?.incomeAcct || sysAcct('income').id, debit: 0, credit: s.amount, desc: `${o.desc} · ${c.number}`, partyId: c.customerId }); }
      ops.push({ coll: 'journals', data: { id: uid(), number: alloc('journal'), date: monthEnd(M + '-01'), memo: `Pengakuan pendapatan ${c.number} ${periodName(M)}`, revContractId: c.id, revMonth: M, lines, created: new Date().toISOString() } });
    }
  }
  return ops;
}
function pageRevContracts(params) {
  const w = can('write'), asOf = todayISO(), L = DB.revContracts.map(c => ({ c, s: rcStatus(c, asOf) })).sort((a, b) => b.c.date.localeCompare(a.c.date));
  const pend = sum(L, x => x.s.pending), upto = ym(asOf);
  return pageHead('Kontrak Pendapatan (PSAK 72)', w ? `<button class="btn primary" data-rc>${icon('plus', 16)} Kontrak baru</button>${pend ? `<button class="btn" data-rc-post="${upto}">Akui pendapatan s.d. ${esc(periodName(upto))}</button>` : ''}` : '',
    'Kontrak dengan beberapa barang/jasa (mis. perangkat + instalasi + layanan purna jual): harga transaksi dialokasikan ke tiap kewajiban pelaksanaan, pendapatan diakui saat diserahkan atau merata selama layanan, terlepas dari jadwal penagihan.') + tabs(SALES_TABS, '#/rev-contracts') +
    `<div class="kpis row"><div class="kpi"><span>Kontrak aktif</span><b>${L.filter(x => x.s.remaining > 0.5 && x.c.status !== 'cancelled').length}</b></div><div class="kpi"><span>Aset kontrak (diakui > ditagih)</span><b>${money(sum(L, x => x.s.asset))}</b></div>
      <div class="kpi"><span>Liabilitas kontrak (ditagih > diakui)</span><b>${money(sum(L, x => x.s.liab))}</b></div><div class="kpi"><span>Sisa kewajiban pelaksanaan</span><b>${money(sum(L, x => x.s.remaining))}</b></div><div class="kpi ${pend ? 'warn' : ''}"><span>Bulan belum dibukukan</span><b>${pend}</b></div></div>` +
    dataTable([{ h: 'No.', f: x => `<a href="#" data-rc-view="${x.c.id}"><b>${esc(x.c.number)}</b></a><div class="muted small">${esc(x.c.title || '')}</div>` }, { h: 'Pelanggan', f: x => esc(partyName('customer', x.c.customerId)) }, { h: 'Tanggal', f: x => fmtDate(x.c.date) },
      { h: 'Harga transaksi', cls: 'num', f: x => money(num(x.c.price)) }, { h: 'Diakui', cls: 'num', f: x => money(x.s.recognized) }, { h: 'Ditagih', cls: 'num', f: x => money(x.s.billed) },
      { h: 'Aset / (liabilitas) kontrak', cls: 'num', f: x => x.s.asset ? money(x.s.asset) : x.s.liab ? `(${money(x.s.liab)})` : '—' },
      { h: '', cls: 'right', f: x => w ? `<button class="btn sm link" data-rc="${x.c.id}">Ubah</button><button class="btn sm link" data-rc-bill="${x.c.id}">Tagih</button>` : '' }], L, { empty: 'Belum ada kontrak multi-elemen.' }) +
    `<p class="muted small">Faktur kontrak dicatat ke Liabilitas Kontrak (bukan pendapatan); pendapatan dipindahkan saat kewajiban pelaksanaan dipenuhi lewat jurnal bulanan. Saldo debit Liabilitas Kontrak berarti aset kontrak.</p>`;
}
function openRevContract(id) {
  const c = id ? structuredClone(byId('revContracts', id)) : { number: rcNo(), title: '', customerId: '', date: todayISO(), price: '', taxRate: num(DB.company.taxRate ?? 11), obligations: [], status: 'active' };
  const items = DB.items.filter(i => i.active !== false);
  const row = (o = {}) => `<tr data-ob><td><input type="hidden" name="id" value="${o.id || ''}"><input class="input" name="desc" value="${esc(o.desc || '')}" placeholder="mis. Perangkat / Instalasi / Dukungan 12 bln"></td><td><select class="input" name="itemId">${options(items, o.itemId || '', { blank: '—' })}</select></td>
    <td><input class="input num" type="number" step="any" name="ssp" value="${o.ssp ?? ''}"></td><td><select class="input" name="kind">${Object.entries(PO_KIND).map(([k, l]) => `<option value="${k}" ${k === (o.kind || 'point') ? 'selected' : ''}>${k === 'point' ? 'Titik waktu' : 'Sepanjang waktu'}</option>`).join('')}</select></td>
    <td><input class="input" type="date" name="deliveredDate" value="${o.deliveredDate || ''}" title="Tanggal diserahkan (titik waktu)"></td><td><input class="input" type="date" name="start" value="${o.start || ''}" title="Mulai layanan"><input class="input num" type="number" name="months" value="${o.months || ''}" placeholder="bln"></td><td class="num" data-alloc></td><td><button type="button" class="icon-btn" data-row-del>${icon('trash', 14)}</button></td></tr>`;
  const m = openModal({ title: id ? 'Kontrak ' + c.number : 'Kontrak multi-elemen baru', size: 'full', body: `<form data-rcf onsubmit="return false"><div class="grid g4">
    ${field('No.', `<input class="input" name="number" value="${esc(c.number)}">`)}${field('Judul', `<input class="input" name="title" value="${esc(c.title || '')}">`)}${field('Pelanggan *', `<select class="input" name="customerId">${options(DB.customers.filter(x => x.active !== false), c.customerId, { blank: '—' })}</select>`)}${field('Tanggal kontrak', `<input class="input" type="date" name="date" value="${c.date}">`)}
    ${field('Harga transaksi (tanpa PPN) *', `<input class="input num" type="number" step="any" name="price" value="${c.price}">`)}${field('Tarif PPN faktur (%)', `<input class="input num" type="number" step="any" name="taxRate" value="${c.taxRate}">`)}${field('Status', `<select class="input" name="status"><option value="active">Berjalan</option><option value="cancelled" ${c.status === 'cancelled' ? 'selected' : ''}>Dibatalkan</option></select>`)}</div>
    <h4>Kewajiban pelaksanaan</h4><div class="table-wrap"><table class="table compact"><thead><tr><th>Uraian</th><th>Produk (akun pendapatan)</th><th>Harga jual berdiri sendiri</th><th>Pengakuan</th><th>Diserahkan</th><th>Mulai · bulan</th><th class="num">Alokasi</th><th></th></tr></thead><tbody data-obs>${(c.obligations.length ? c.obligations : [{}, {}]).map(row).join('')}</tbody></table></div>
    <button type="button" class="btn sm" data-ob-add>${icon('plus', 14)} Kewajiban</button><p class="muted small" data-rc-sum></p></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-rcf]', m.el);
  const read = () => ({ ...c, number: f.number.value.trim(), title: f.title.value.trim(), customerId: f.customerId.value, date: f.date.value, price: num(f.price.value), taxRate: num(f.taxRate.value), status: f.status.value,
    obligations: $$('[data-ob]', f).map(tr => ({ id: $('[name=id]', tr).value || uid(), desc: $('[name=desc]', tr).value.trim(), itemId: $('[name=itemId]', tr).value, ssp: num($('[name=ssp]', tr).value), kind: $('[name=kind]', tr).value, deliveredDate: $('[name=deliveredDate]', tr).value, start: $('[name=start]', tr).value, months: num($('[name=months]', tr).value) })).filter(o => o.desc && o.ssp) });
  const draw = () => {
    const v = read(), A = rcAllocate(v), by = Object.fromEntries(A.map(o => [o.desc, o])), tot = sum(v.obligations, o => o.ssp);
    $$('[data-ob]', f).forEach(tr => { const o = by[$('[name=desc]', tr).value.trim()]; $('[data-alloc]', tr).textContent = o ? money(o.alloc) : ''; });
    $('[data-rc-sum]', f).innerHTML = tot ? `Total harga berdiri sendiri ${money(tot)} · harga transaksi ${money(v.price)} · diskon dialokasikan ${money(tot - v.price)} (${sdPct(tot ? (tot - v.price) / tot * 100 : 0)}) secara proporsional.` : '';
  };
  f.addEventListener('input', draw); draw();
  f.addEventListener('click', e => { if (e.target.closest('[data-ob-add]')) $('[data-obs]', f).insertAdjacentHTML('beforeend', row()); const x = e.target.closest('[data-row-del]'); if (x) { x.closest('tr').remove(); draw(); } });
  $('[data-ok]', m.el).onclick = async () => {
    const v = read();
    if (!v.number || !v.customerId || !(v.price > 0) || !v.obligations.length) return toast('Isi pelanggan, harga transaksi dan minimal satu kewajiban pelaksanaan', 'err');
    if (v.obligations.some(o => o.kind === 'over' && !(o.months >= 1))) return toast('Isi jumlah bulan untuk kewajiban sepanjang waktu', 'err');
    try { await commitBatch([{ coll: 'revContracts', data: { ...v, id: id || uid(), created: c.created || new Date().toISOString() } }], 'Kontrak ' + v.number); m.close(); toast('Kontrak disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openRevContractView(id) {
  const c = byId('revContracts', id), A = rcAllocate(c), S = rcSchedule(c), st = rcStatus(c), posted = rcPosted(c), M = ym(todayISO());
  const months = [...new Set(S.map(s => s.month))].sort();
  openModal({ title: 'Kontrak ' + c.number, size: 'lg', body: `<p>${esc(partyName('customer', c.customerId))} · ${fmtDate(c.date)} · harga ${money(num(c.price))}</p>` +
    dataTable([{ h: 'Kewajiban', f: o => esc(o.desc) }, { h: 'Pengakuan', f: o => o.kind === 'point' ? (o.deliveredDate ? 'diserahkan ' + fmtDate(o.deliveredDate) : '<span class="muted">belum diserahkan</span>') : `${o.months} bln mulai ${periodName(ym(o.start || c.date))}` },
      { h: 'Harga berdiri sendiri', cls: 'num', f: o => money(o.ssp) }, { h: 'Alokasi', cls: 'num', f: o => money(o.alloc) }, { h: 'Diakui s.d. kini', cls: 'num', f: o => money(sum(S.filter(s => s.obId === o.id && s.month <= M), s => s.amount)) }], A) +
    `<h4>Jadwal pengakuan</h4>` + dataTable([{ h: 'Bulan', f: x => periodName(x) }, { h: 'Pendapatan', cls: 'num', f: x => money(sum(S.filter(s => s.month === x), s => s.amount)) }, { h: 'Status', f: x => posted.has(x) ? '<span class="pill st-paid">Dibukukan</span>' : x <= M ? '<span class="pill st-overdue">Belum dibukukan</span>' : '<span class="muted small">akan datang</span>' }], months) +
    `<p>Diakui ${money(st.recognized)} · ditagih ${money(st.billed)} · ${st.asset ? 'aset kontrak ' + money(st.asset) : 'liabilitas kontrak ' + money(st.liab)}</p>`, footer: '<button class="btn primary" data-close>Tutup</button>' });
}
function openRevBill(id) {
  const c = byId('revContracts', id), st = rcStatus(c), left = round2(num(c.price) - st.billed);
  if (left <= 0.5) return toast('Kontrak sudah ditagih penuh', 'err');
  const m = openModal({ title: 'Tagih kontrak ' + c.number, body: `<form data-rb onsubmit="return false"><div class="grid g2">${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Jumlah (tanpa PPN)', `<input class="input num" type="number" step="any" name="amt" value="${left}">`)}</div>${field('Uraian', `<input class="input" name="desc" value="Termin kontrak ${esc(c.number)}${c.title ? ' — ' + esc(c.title) : ''}">`)}<p class="muted small">Sisa belum ditagih ${money(left)}.</p></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Buat faktur</button>' });
  $('[data-ok]', m.el).onclick = async () => {
    const f = $('[data-rb]', m.el), amt = num(f.amt.value); if (!(amt > 0)) return toast('Isi jumlah', 'err'); if (!await closeGuard([f.date.value])) return;
    const cu = getCustomer(c.customerId) || {}, terms = num(cu.terms ?? 30);
    const inv = { id: uid(), number: nextNumber('invoice'), date: f.date.value, dueDate: addDays(f.date.value, terms), customerId: c.customerId, email: cu.email || '', billAddr: cu.address || '', terms, taxRate: num(c.taxRate), discountPct: 0, currency: HOME_CUR, fxRate: 1, revContractId: c.id, memo: 'Kontrak ' + c.number,
      lines: [{ itemId: '', desc: f.desc.value, qty: 1, rate: amt, taxable: num(c.taxRate) > 0, incAcct: sysAcct('contract_liab').id }], created: new Date().toISOString() };
    try { await commitBatch([{ coll: 'invoices', data: inv }], 'Faktur kontrak ' + c.number); bumpNumber('invoice', inv.number); m.close(); toast('Faktur ' + inv.number + ' dibuat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

/* ---------------------------------------------------------
   4. Catatan atas laporan keuangan (CALK)
   --------------------------------------------------------- */
const CALK_TEXT = {
  umum: 'Perusahaan didirikan berdasarkan akta notaris … dan bergerak di bidang …. Perusahaan berkedudukan di ….',
  basis: 'Laporan keuangan disusun sesuai dengan {FW} berdasarkan konsep biaya historis dan dasar akrual, kecuali laporan arus kas. Mata uang penyajian adalah Rupiah.',
  kebijakan: 'Kas dan setara kas meliputi kas, rekening bank dan deposito yang jatuh tempo dalam tiga bulan. Piutang usaha disajikan sebesar nilai tagihan dikurangi cadangan kerugian penurunan nilai. Persediaan dinilai berdasarkan biaya atau nilai realisasi neto, mana yang lebih rendah, dengan metode rata-rata tertimbang. Aset tetap dicatat sebesar biaya perolehan dikurangi akumulasi penyusutan dan rugi penurunan nilai; penyusutan dihitung dengan metode garis lurus selama masa manfaat. Pendapatan diakui saat kewajiban pelaksanaan dipenuhi.',
  peristiwa: 'Tidak terdapat peristiwa setelah periode pelaporan yang memerlukan penyesuaian atau pengungkapan.',
};
function calkData(year) {
  const from = `${year}-01-01`, to = `${year}-12-31`, B = balancesMap(null, to), Bp = balancesMap(null, `${year - 1}-12-31`), P = plSummary(from, to);
  const byType = (t, b = B) => DB.accounts.filter(a => a.type === t && a.active !== false && Math.abs(b[a.id] || 0) >= 1 || (a.type === t && Math.abs(Bp[a.id] || 0) >= 1)).map(a => ({ a, cur: B[a.id] || 0, prev: Bp[a.id] || 0 }));
  const assets = DB.assets.filter(a => a.acquisitionDate <= to).map(a => {
    const sched = assetSchedule(a), acc = M => num(a.openingAccum) + sum(sched.filter(s => s.month <= M), s => s.amount);
    const disposed = a.disposed?.date && a.disposed.date <= to, dispIn = disposed && a.disposed.date >= from;
    const imp = (d) => round2(sum((a.impairments || []).filter(x => x.date <= d), x => num(x.amount)));
    return { a, open: a.acquisitionDate < from && !(a.disposed?.date && a.disposed.date < from) ? num(a.cost) : 0, add: a.acquisitionDate >= from ? num(a.cost) : 0, disp: dispIn ? num(a.cost) : 0,
      accOpen: a.acquisitionDate < from && !(a.disposed?.date && a.disposed.date < from) ? acc(`${year - 1}-12`) : 0, accClose: disposed ? 0 : acc(`${year}-12`), impClose: disposed ? 0 : imp(to) };
  });
  const groups = {}; for (const x of assets) { const k = byId('accounts', x.a.assetAcct)?.name || 'Aset tetap'; const g = groups[k] ||= { open: 0, add: 0, disp: 0, accOpen: 0, accClose: 0, impClose: 0 }; for (const f of Object.keys(g)) g[f] += x[f]; }
  return { year, from, to, B, Bp, P, bank: byType('bank'), ar: byType('ar'), inv: byType('inventory'), ap: byType('ap'), ocl: byType('ocl'), ltl: byType('ltl'), equity: byType('equity'), income: byType('income'), cogs: byType('cogs'), expense: byType('expense'),
    groups, ecl: typeof eclCalc === 'function' ? eclCalc(to) : null, aging: agingData('ar', to), loans: DB.loans || [], tf: (DB.tradeFins || []).filter(t => !t.releasedDate && (t.expiry || '') >= to),
    related: typeof tpParties === 'function' ? tpParties() : [], prevP: plSummary(`${year - 1}-01-01`, `${year - 1}-12-31`) };
}
function calkHTML(year) {
  const D = calkData(year), co = DB.company, txt = { ...CALK_TEXT, ...((co.calk || {})[year] || {}) }, fw = (typeof FRAMEWORKS !== 'undefined' && FRAMEWORKS[co.framework || 'sak']) || 'Standar Akuntansi Keuangan di Indonesia';
  let n = 0; const sec = (t, body) => `<h2>${++n}. ${esc(t)}</h2>${body}`;
  const M = v => esc(money(v)), tbl = (rows, cols = ['Akun', year, year - 1]) => `<table class="calk-t"><thead><tr>${cols.map((c, i) => `<th${i ? ' class="num"' : ''}>${c}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td${i ? ' class="num"' : ''}>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  const acctRows = L => [...L.map(x => [esc(x.a.code + ' ' + x.a.name), M(x.cur), M(x.prev)]), ['<b>Jumlah</b>', `<b>${M(sum(L, x => x.cur))}</b>`, `<b>${M(sum(L, x => x.prev))}</b>`]];
  const p = t => `<p>${esc(t).replace(/\n/g, '<br>')}</p>`;
  let h = `<h1>${esc(co.name || '')}</h1><h1>CATATAN ATAS LAPORAN KEUANGAN</h1><p class="c">Untuk tahun yang berakhir pada tanggal 31 Desember ${year}<br>(Disajikan dalam Rupiah, kecuali dinyatakan lain)</p>`;
  h += sec('Umum', p(txt.umum) + (co.npwp ? `<p>NPWP: ${esc(co.npwp)}. Alamat: ${esc(co.address || '')}.</p>` : ''));
  h += sec('Dasar penyusunan', p(txt.basis.replace('{FW}', fw)));
  h += sec('Ikhtisar kebijakan akuntansi penting', p(txt.kebijakan));
  h += sec('Kas dan setara kas', tbl(acctRows(D.bank)));
  h += sec('Piutang usaha', tbl(acctRows(D.ar)) + `<p>Umur piutang per 31 Desember ${year}:</p>` + tbl(ECL_BUCKETS.map((l, i) => [l, M(sum(D.aging, r => r.b[i])), '']), ['Umur', 'Jumlah', '']) +
    (D.ecl ? `<p>Cadangan kerugian penurunan nilai piutang (kerugian kredit ekspektasian) sebesar ${M(D.ecl.book)}. Manajemen berpendapat cadangan tersebut ${Math.abs(D.ecl.adj) < 1 ? 'memadai' : 'perlu disesuaikan sebesar ' + M(D.ecl.adj)} untuk menutup kemungkinan kerugian atas tidak tertagihnya piutang.</p>` : ''));
  if (D.inv.length) h += sec('Persediaan', tbl(acctRows(D.inv)));
  const G = Object.entries(D.groups);
  if (G.length) h += sec('Aset tetap', tbl([...G.map(([k, g]) => [esc(k), M(g.open), M(g.add), M(g.disp), M(g.open + g.add - g.disp)]), ['<b>Jumlah harga perolehan</b>', ...['open', 'add', 'disp'].map(f => `<b>${M(sum(G, ([, g]) => g[f]))}</b>`), `<b>${M(sum(G, ([, g]) => g.open + g.add - g.disp))}</b>`]], ['Harga perolehan', '1 Jan', 'Penambahan', 'Pengurangan', '31 Des']) +
    tbl([...G.map(([k, g]) => [esc(k), M(g.accOpen), M(g.accClose), M(g.impClose), M(g.open + g.add - g.disp - g.accClose - g.impClose)])], ['Akumulasi', 'Penyusutan 1 Jan', 'Penyusutan 31 Des', 'Penurunan nilai', 'Nilai tercatat']) +
    `<p>Beban penyusutan tahun ${year} dicatat dalam beban usaha. ${sum(G, ([, g]) => g.impClose) ? 'Rugi penurunan nilai diakui atas aset yang nilai tercatatnya melebihi nilai terpulihkan.' : 'Manajemen berpendapat tidak terdapat indikasi penurunan nilai aset tetap.'}</p>`);
  if (D.ap.length) h += sec('Utang usaha', tbl(acctRows(D.ap)));
  if (D.ocl.length) h += sec('Utang pajak, beban akrual dan liabilitas jangka pendek lainnya', tbl(acctRows(D.ocl)));
  if (D.ltl.length || D.loans.length) h += sec('Pinjaman', tbl(acctRows(D.ltl)) + D.loans.map(l => `<p>${esc(l.lender || l.name || '')}: ${M(num(l.principal || l.amount))}${l.rate ? `, bunga ${l.rate}% per tahun` : ''}${l.endDate ? `, jatuh tempo ${fmtDate(l.endDate)}` : ''}.</p>`).join(''));
  h += sec('Ekuitas', tbl(acctRows(D.equity)) + `<p>Laba (rugi) tahun berjalan ${M(D.P.net)}.</p>`);
  h += sec('Pendapatan', tbl(acctRows(D.income)));
  if (D.cogs.length) h += sec('Beban pokok pendapatan', tbl(acctRows(D.cogs)));
  h += sec('Beban usaha', tbl(acctRows(D.expense)));
  const rel = D.related;
  if (rel.length) h += sec('Saldo dan transaksi dengan pihak berelasi', `<p>Perusahaan melakukan transaksi dengan pihak berelasi berikut dengan syarat yang disepakati para pihak:</p><ul>${rel.map(r => `<li>${esc(r.p.name)} (${esc((typeof TP_REL !== 'undefined' && TP_REL[r.p.related.rel]) || r.p.related.rel || '')}${r.p.related.country ? ', ' + esc(r.p.related.country) : ''}) — ${r.kind === 'customer' ? 'pelanggan' : 'pemasok'}</li>`).join('')}</ul>`);
  if (D.tf.length) h += sec('Komitmen dan kontinjensi', `<p>Per 31 Desember ${year} terdapat fasilitas bank garansi/L/C yang masih berlaku:</p>` + tbl(D.tf.map(t => [esc(t.number + ' · ' + (t.bank || '')), M(num(t.amount) * (num(t.fxRate) || 1)), fmtDate(t.expiry)]), ['Fasilitas', 'Nilai', 'Jatuh tempo']));
  h += sec('Peristiwa setelah periode pelaporan', p(txt.peristiwa));
  return h;
}
function pageCalk(params) {
  const year = +(params.y || (+todayISO().slice(0, 4) - (todayISO().slice(5, 7) < '04' ? 1 : 0))), admin = can('write'), txt = { ...CALK_TEXT, ...((DB.company.calk || {})[year] || {}) };
  const ys = []; for (let y = +todayISO().slice(0, 4); y >= +todayISO().slice(0, 4) - 4; y--) ys.push(y);
  return pageHead('Catatan atas Laporan Keuangan', `<button class="btn" data-calk-doc="${year}">${icon('download', 16)} Unduh Word (.doc)</button><button class="btn" data-calk-print>${icon('print', 16)} Cetak / PDF</button>`,
    'Draf CALK dari data pembukuan: kebijakan akuntansi, rincian akun dua tahun, umur piutang & cadangan, mutasi aset tetap, pinjaman, pihak berelasi, komitmen. Lengkapi bagian naratif lalu unduh.') + tabs(ACCT_TABS, '#/calk') +
    `<div class="filters"><select class="input" data-calk-y>${ys.map(y => `<option ${y === year ? 'selected' : ''}>${y}</option>`).join('')}</select></div>
    <div class="card"><h3>Bagian naratif</h3><form data-calkf onsubmit="return false">${[['umum', 'Umum (pendirian, kegiatan usaha)'], ['basis', 'Dasar penyusunan ({FW} = standar terpilih)'], ['kebijakan', 'Kebijakan akuntansi'], ['peristiwa', 'Peristiwa setelah periode pelaporan']].map(([k, l]) => field(l, `<textarea class="input" name="${k}" rows="${k === 'kebijakan' ? 5 : 2}" ${admin ? '' : 'disabled'}>${esc(txt[k])}</textarea>`)).join('')}
      ${admin ? `<button class="btn primary" data-calk-save="${year}">Simpan teks</button>` : ''}</form></div>
    <div class="card calk-doc printable" data-calk-out>${calkHTML(year)}</div>`;
}
const CALK_CSS = 'body{font-family:Calibri,Arial,sans-serif;font-size:11pt}h1{font-size:14pt;text-align:center;margin:2pt}h2{font-size:12pt;margin-top:14pt}.c{text-align:center}table{border-collapse:collapse;width:100%;margin:6pt 0}th,td{border-bottom:1px solid #ccc;padding:3pt 5pt;text-align:left}.num{text-align:right}';
function calkDownload(year) {
  const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8"><title>CALK ${year}</title><style>${CALK_CSS}</style></head><body>${calkHTML(year)}</body></html>`;
  downloadBlob(`CALK-${(DB.company.name || 'perusahaan').replace(/\W+/g, '-')}-${year}.doc`, new Blob(['﻿' + html], { type: 'application/msword' }));
}

/* ---------------------------------------------------------
   Navigasi & klik
   --------------------------------------------------------- */
ACCT_TABS.push(['#/ecl', 'Cadangan piutang'], ['#/impairment', 'Penurunan nilai'], ['#/calk', 'CALK']);
SALES_TABS.push(['#/rev-contracts', 'Kontrak PSAK 72']);
CLICK_EXT.push(
  ['[data-ecl-cfg]', (x, e, { A }) => A(() => openEclCfg())],
  ['[data-ecl-post]', (x, e, { W }) => W(async () => {
    const asOf = x.dataset.eclPost, E = eclCalc(asOf); if (Math.abs(E.adj) < 1) return; if (!await closeGuard([asOf])) return;
    const j = eclJournal(asOf, E.adj); try { await commitBatch([{ coll: 'journals', data: j }], 'Cadangan piutang'); bumpNumber('journal', j.number); toast('Penyesuaian cadangan dibukukan · ' + j.number); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  })],
  ['[data-ecl-wo]', (x, e, { W }) => W(() => openEclWriteOff())],
  ['[data-imp-ind]', (x, e, { W }) => W(() => openImpInd(x.dataset.impInd))],
  ['[data-imp-test]', (x, e, { W }) => W(() => openImpTest(x.dataset.impTest))],
  ['[data-rc]', (x, e, { W }) => W(() => openRevContract(x.dataset.rc || null))],
  ['[data-rc-view]', (x, e) => { e.preventDefault(); openRevContractView(x.dataset.rcView); return true; }],
  ['[data-rc-bill]', (x, e, { W }) => W(() => openRevBill(x.dataset.rcBill))],
  ['[data-rc-post]', (x, e, { W }) => W(async () => {
    const ops = rcRecognitionOps(x.dataset.rcPost); if (!ops.length) return toast('Tidak ada yang perlu dibukukan', 'err');
    if (!await closeGuard(ops.map(o => o.data.date))) return;
    try { await commitBatch(ops, 'Pengakuan pendapatan kontrak'); toast(`${ops.length} jurnal pengakuan pendapatan dibuat`); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  })],
  ['[data-calk-doc]', x => { calkDownload(+x.dataset.calkDoc); return true; }],
  ['[data-calk-print]', () => { document.body.classList.add('calk-print'); window.print(); setTimeout(() => document.body.classList.remove('calk-print'), 500); return true; }],
  ['[data-calk-save]', (x, e, { W }) => W(async () => {
    const y = x.dataset.calkSave, f = $('[data-calkf]'), t = Object.fromEntries(['umum', 'basis', 'kebijakan', 'peristiwa'].map(k => [k, f[k].value]));
    try { await saveCompany({ ...DB.company, calk: { ...(DB.company.calk || {}), [y]: t } }); toast('Teks CALK disimpan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  })],
);
document.addEventListener('change', e => {
  const t = e.target; if (!t.matches) return;
  if (t.matches('[data-ecl-at]')) return setQuery({ at: t.value });
  if (t.matches('[data-calk-y]')) return setQuery({ y: t.value });
});
