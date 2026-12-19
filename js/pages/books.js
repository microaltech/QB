/* =========================================================
   Batch BF — Pelaporan lintas standar & audit
   1. Buku paralel: jurnal penyesuaian per buku (IFRS, fiskal, grup/induk) yang tidak menyentuh buku lokal;
      neraca saldo & laba per buku = buku lokal + penyesuaian buku itu
   2. Konfirmasi saldo pihak ketiga melalui tautan publik (server/confirm.js)
   3. Dokumentasi transfer pricing (Dokumen Lokal): analisis FAR, uji kewajaran TNMM dengan rentang interkuartil
   ========================================================= */
ACCT_TABS.push(['#/books', 'Buku paralel'], ['#/confirmations', 'Konfirmasi saldo']);
const bkNext = (coll, pre) => pre + String(DB[coll].reduce((m, d) => Math.max(m, num(String(d.number || '').replace(/\D/g, ''))), 0) + 1).padStart(4, '0');
const isPL = a => ['income', 'expense'].includes(ATYPE[a?.type]?.cls);

/* ---------------------------------------------------------
   1. Buku paralel
   company.books: [{ key, name, std }]
   bookAdjs: { number, book, date, memo, lines:[{ acct, debit, credit, desc }], reverse (balik otomatis tanggal reverseDate) }
   --------------------------------------------------------- */
const BOOK_DEF = [{ key: 'ifrs', name: 'IFRS (pelaporan grup)', std: 'IFRS' }, { key: 'fiscal', name: 'Fiskal', std: 'UU PPh' }];
const booksCfg = () => DB.company.books?.length ? DB.company.books : BOOK_DEF;
const bookName = k => booksCfg().find(b => b.key === k)?.name || k;
/* Baris penyesuaian sebuah buku (termasuk pembalik otomatis) */
function bookAdjRows(book) {
  const out = [];
  for (const j of DB.bookAdjs.filter(j => j.book === book)) for (const l of j.lines || []) {
    const dr = round2(num(l.debit)), cr = round2(num(l.credit)); if (!dr && !cr) continue;
    out.push({ date: j.date, acct: l.acct, dr, cr, id: j.id, num: j.number, memo: l.desc || j.memo });
    if (j.reverse && j.reverseDate) out.push({ date: j.reverseDate, acct: l.acct, dr: cr, cr: dr, id: j.id, num: j.number + ' (balik)', memo: 'Pembalik ' + (l.desc || j.memo || '') });
  }
  return out;
}
/* Neraca saldo per buku: akun neraca kumulatif s.d. `to`; akun laba rugi dalam periode; laba rugi sebelum `from` → baris laba ditahan */
function bookTB(book, from, to) {
  const acc = {}, re = { main: 0, adj: 0 }, put = (rows, k) => {
    for (const x of rows) { if (x.date > to) continue; const a = getAcct(x.acct); if (!a) continue; const v = round2(num(x.dr) - num(x.cr));
      if (isPL(a) && x.date < from) { re[k] = round2(re[k] + v); continue; }
      const r = acc[a.id] || (acc[a.id] = { a, main: 0, adj: 0 }); r[k] = round2(r[k] + v); }
  };
  put(ledger(), 'main'); put(bookAdjRows(book), 'adj');
  const rows = Object.values(acc).filter(r => Math.abs(r.main) > 0.004 || Math.abs(r.adj) > 0.004).map(r => ({ ...r, total: round2(r.main + r.adj) })).sort((x, y) => String(x.a.code || x.a.name).localeCompare(String(y.a.code || y.a.name)));
  const ni = k => round2(-sum(rows.filter(r => isPL(r.a)), r => r[k]));
  return { rows, re: { main: re.main, adj: re.adj, total: round2(re.main + re.adj) }, ni: { main: ni('main'), adj: ni('adj'), total: ni('total') } };
}
function pageBooks(params) {
  const B = booksCfg(), book = params.book || B[0].key, Y = todayISO().slice(0, 4), from = params.from || Y + '-01-01', to = params.to || todayISO(), w = can('write');
  const T = bookTB(book, from, to), adj = DB.bookAdjs.filter(j => j.book === book).sort((a, b) => b.date.localeCompare(a.date));
  const cls = k => sum(T.rows.filter(r => ATYPE[r.a.type]?.cls === k), r => r.total);
  return pageHead('Buku Paralel', (w ? `<button class="btn primary" data-badj-new="${book}">${icon('plus', 16)} Jurnal penyesuaian</button>` : '') + (can('admin') ? `<button class="btn" data-books-cfg>${icon('gear', 16)} Daftar buku</button>` : '') + `<button class="btn" data-books-csv="${book}|${from}|${to}">CSV</button>`,
    'Laporan menurut standar lain tanpa mengubah pembukuan lokal (SAK/SAK EP): jurnal penyesuaian disimpan per buku — mis. IFRS untuk induk di luar negeri, buku fiskal untuk SPT, atau kebijakan grup — lalu neraca saldo dan laba buku tersebut dihitung dari buku lokal + penyesuaiannya.') + tabs(ACCT_TABS, '#/books') +
    `<nav class="seg">${B.map(b => `<a href="#/books?book=${b.key}&from=${from}&to=${to}" class="${b.key === book ? 'active' : ''}">${esc(b.name)}</a>`).join('')}</nav>
    <form class="filters" data-books-f><input type="hidden" name="book" value="${book}"><input class="input" type="date" name="from" value="${from}"><input class="input" type="date" name="to" value="${to}"><button class="btn">Terapkan</button></form>
    <div class="kpis row"><div class="kpi"><span>Laba bersih lokal</span><b>${money(T.ni.main)}</b></div><div class="kpi"><span>Penyesuaian ${esc(bookName(book))}</span><b class="${T.ni.adj < 0 ? 'neg' : ''}">${money(T.ni.adj)}</b></div><div class="kpi"><span>Laba bersih ${esc(bookName(book))}</span><b>${money(T.ni.total)}</b></div><div class="kpi"><span>Ekuitas ${esc(bookName(book))}</span><b>${money(-cls('equity') - T.re.total + T.ni.total)}</b></div></div>` +
    dataTable([{ h: 'Akun', f: r => esc(acctLabel(r.a)) + `<div class="muted small">${ATYPE[r.a.type]?.label || ''}</div>` }, { h: 'Lokal', cls: 'num', f: r => money(r.main) }, { h: 'Penyesuaian', cls: 'num', f: r => r.adj ? `<b>${money(r.adj)}</b>` : '' }, { h: esc(bookName(book)), cls: 'num', f: r => money(r.total) }],
      [...T.rows, ...(T.re.main || T.re.adj ? [{ a: { name: 'Laba ditahan — laba rugi sebelum ' + fmtDate(from), type: 'equity' }, main: T.re.main, adj: T.re.adj, total: T.re.total }] : [])],
      { empty: 'Belum ada saldo.', foot: `<tr><td><b>Jumlah (saldo debit − kredit)</b></td><td class="num">${money(round2(sum(T.rows, r => r.main) + T.re.main))}</td><td class="num">${money(round2(sum(T.rows, r => r.adj) + T.re.adj))}</td><td class="num">${money(round2(sum(T.rows, r => r.total) + T.re.total))}</td></tr>` }) +
    `<p class="muted small">Saldo ditampilkan debit positif, kredit negatif. Akun laba rugi hanya untuk periode terpilih.</p><h3>Jurnal penyesuaian ${esc(bookName(book))}</h3>` +
    dataTable([{ h: 'No.', f: j => `<a href="#" data-badj="${j.id}"><b>${esc(j.number)}</b></a>` }, { h: 'Tanggal', f: j => fmtDate(j.date) + (j.reverse ? `<div class="muted small">dibalik ${fmtDate(j.reverseDate)}</div>` : '') }, { h: 'Keterangan', f: j => esc(j.memo || '') + `<div class="muted small">${(j.lines || []).map(l => esc(getAcct(l.acct)?.name || '?')).join(' · ')}</div>` }, { h: 'Jumlah', cls: 'num', f: j => money(sum(j.lines || [], l => num(l.debit))) }], adj, { empty: 'Belum ada penyesuaian untuk buku ini.' });
}
function openBookAdj(id, book) {
  const src = id ? byId('bookAdjs', id) : null, j = src ? structuredClone(src) : { number: bkNext('bookAdjs', 'BP-'), book: book || booksCfg()[0].key, date: todayISO(), memo: '', lines: [{}, {}], reverse: false, reverseDate: '' };
  const ln = l => `<tr data-bjl><td>${acctSel('a', l.acct || '', () => true, true)}</td><td><input class="input" name="d" value="${esc(l.desc || '')}"></td><td><input class="input num" type="number" step="any" name="dr" value="${l.debit || ''}"></td><td><input class="input num" type="number" step="any" name="cr" value="${l.credit || ''}"></td></tr>`;
  const m = openModal({ title: (src ? 'Penyesuaian ' + j.number : 'Jurnal penyesuaian baru') + ' · ' + bookName(j.book), size: 'lg', body: `<form data-bjf onsubmit="return false"><div class="grid g3">${field('No.', `<input class="input" name="number" value="${esc(j.number)}">`)}${field('Buku', `<select class="input" name="book">${booksCfg().map(b => `<option value="${b.key}" ${b.key === j.book ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select>`)}${field('Tanggal', `<input class="input" type="date" name="date" value="${j.date}">`)}
    ${field('Keterangan', `<input class="input" name="memo" value="${esc(j.memo || '')}" placeholder="mis. Sewa PSAK 73 → IFRS 16, revaluasi dibalik ke biaya historis">`, 'span3')}</div>
    <table class="table compact"><thead><tr><th>Akun</th><th>Uraian</th><th class="num">Debit</th><th class="num">Kredit</th></tr></thead><tbody data-bjls>${j.lines.map(ln).join('')}</tbody></table><button type="button" class="btn sm" data-bjl-add>${icon('plus', 14)} Baris</button>
    <div class="grid g2"><label class="check"><input type="checkbox" name="rev" ${j.reverse ? 'checked' : ''}> Balik otomatis (penyesuaian sementara, mis. akrual akhir tahun)</label>${field('Tanggal pembalik', `<input class="input" type="date" name="revDate" value="${j.reverseDate || addDays(monthEnd(j.date), 1)}">`)}</div><p data-bj-info class="small"></p></form>`,
    footer: (src && can('write') ? '<button class="btn danger" data-del>Hapus</button>' : '') + '<button class="btn" data-close>Batal</button>' + (can('write') ? '<button class="btn primary" data-ok>Simpan</button>' : '') });
  const f = $('[data-bjf]', m.el);
  const read = () => ({ ...j, id: j.id || uid(), number: f.number.value.trim(), book: f.book.value, date: f.date.value, memo: f.memo.value.trim(), reverse: f.rev.checked, reverseDate: f.rev.checked ? f.revDate.value : '',
    lines: $$('[data-bjl]', f).map(r => ({ acct: $('[name=a]', r).value, desc: $('[name=d]', r).value.trim(), debit: round2(num($('[name=dr]', r).value)), credit: round2(num($('[name=cr]', r).value)) })).filter(l => l.acct && (l.debit || l.credit)) });
  const sync = () => { const x = read(), d = round2(sum(x.lines, l => l.debit)), c = round2(sum(x.lines, l => l.credit)); $('[data-bj-info]', f).innerHTML = `Debit ${money(d)} · kredit ${money(c)}${Math.abs(d - c) > 0.004 ? ` · <span class="neg">selisih ${money(d - c)}</span>` : ' · seimbang'}`; };
  f.addEventListener('input', sync); f.addEventListener('change', sync); sync();
  $('[data-bjl-add]', m.el).onclick = () => $('[data-bjls]', f).insertAdjacentHTML('beforeend', ln({}));
  const ok = $('[data-ok]', m.el); if (ok) ok.onclick = async () => { const x = read(), d = round2(sum(x.lines, l => l.debit)), c = round2(sum(x.lines, l => l.credit));
    if (x.lines.length < 2 || !d) return toast('Isi minimal dua baris', 'err'); if (Math.abs(d - c) > 0.004) return toast('Debit dan kredit belum seimbang', 'err'); if (x.reverse && !(x.reverseDate > x.date)) return toast('Tanggal pembalik harus setelah tanggal jurnal', 'err');
    try { await commitBatch([{ coll: 'bookAdjs', data: x }], 'Buku paralel'); m.close(); toast('Disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
  if (src && $('[data-del]', m.el)) $('[data-del]', m.el).onclick = async () => { if (!await confirmDialog('Hapus jurnal penyesuaian ini?', { danger: true })) return; try { await commitBatch([{ coll: 'bookAdjs', id: src.id, delete: true }], 'Buku paralel'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}

/* ---------------------------------------------------------
   2. Konfirmasi saldo
   --------------------------------------------------------- */
let _cfCache = null;
async function cfLoad() { _cfCache = { ...(await apiFetch('GET', '/confirmations')), at: Date.now() }; return _cfCache; }
const CF_ST = { sent: ['Menunggu jawaban', 'st-partial'], agreed: ['Sesuai', 'st-paid'], disputed: ['Berbeda', 'st-overdue'], expired: ['Kedaluwarsa', 'st-void'], revoked: ['Dicabut', 'st-void'] };
/* Kandidat konfirmasi per tanggal: pelanggan (piutang), pemasok (utang), rekening bank */
function cfCandidates(kind, asOf) {
  if (kind === 'bank') return DB.accounts.filter(a => a.type === 'bank' && a.active !== false).map(a => ({ kind, partyType: 'account', partyId: a.id, party: a.name, balance: round2(acctBalance(a.id, null, asOf)), detail: [] })).filter(x => Math.abs(x.balance) > 0.004);
  return agingData(kind === 'customer' ? 'ar' : 'ap', asOf).map(r => {
    const docs = kind === 'customer' ? DB.invoices.filter(d => d.customerId === r.id && d.date <= asOf && invoiceBalance(d) > 0.004).map(d => ({ ref: d.number, date: d.date, amount: round2(invoiceBalance(d) * fx(d)) }))
      : DB.bills.filter(d => d.vendorId === r.id && d.date <= asOf && billBalance(d) > 0.004).map(d => ({ ref: d.number || d.refNo || '', date: d.date, amount: round2(billBalance(d) * fx(d)) }));
    const p = kind === 'customer' ? getCustomer(r.id) : getVendor(r.id);
    return { kind, partyType: kind, partyId: r.id, party: r.name, contact: p?.email || p?.phone || '', balance: round2(r.total), detail: docs };
  });
}
function pageConfirmations(params) {
  const head = pageHead('Konfirmasi Saldo', can('write') ? `<button class="btn primary" data-cf-new>${icon('plus', 16)} Kirim permintaan</button>` : '', 'Minta pelanggan, pemasok, bank, atau pemberi pinjaman mengonfirmasi saldo per tanggal tertentu melalui tautan aman — bukti audit eksternal untuk auditor, sekaligus menemukan selisih pencatatan lebih awal.') + tabs(ACCT_TABS, '#/confirmations');
  if (!_cfCache || Date.now() - _cfCache.at > 30000) { cfLoad().then(refresh).catch(e => { _cfCache = { list: [], err: errMsg(e), at: Date.now() }; refresh(); }); if (!_cfCache) return head + '<p class="muted">Memuat…</p>'; }
  if (_cfCache.err) return head + `<p class="neg">${esc(_cfCache.err)}</p>`;
  const L = _cfCache.list.slice().sort((a, b) => String(b.created).localeCompare(String(a.created))), f = params.st || 'all', V = f === 'all' ? L : L.filter(c => c.status === f);
  const cnt = k => L.filter(c => c.status === k).length, resp = L.filter(c => c.mode !== 'negative'), rate = resp.length ? Math.round(resp.filter(c => c.response).length / resp.length * 100) : 0;
  return head + `<div class="kpis row"><div class="kpi"><span>Menunggu</span><b>${cnt('sent')}</b></div><div class="kpi"><span>Sesuai</span><b>${cnt('agreed')}</b></div><div class="kpi ${L.some(c => c.status === 'disputed' && !c.resolved) ? 'warn' : ''}"><span>Berbeda (belum selesai)</span><b>${L.filter(c => c.status === 'disputed' && !c.resolved).length}</b></div><div class="kpi"><span>Tingkat jawaban (positif)</span><b>${rate}%</b></div><div class="kpi"><span>Selisih total</span><b>${money(sum(L.filter(c => c.response), c => Math.abs(num(c.response.diff))))}</b></div></div>
    <nav class="seg">${[['all', 'Semua'], ['sent', 'Menunggu'], ['disputed', 'Berbeda'], ['agreed', 'Sesuai'], ['expired', 'Kedaluwarsa']].map(([k, l]) => `<a href="#/confirmations?st=${k}" class="${f === k ? 'active' : ''}">${l}</a>`).join('')}</nav>` +
    dataTable([{ h: 'No.', f: c => `<b>${esc(c.number)}</b><div class="muted small">${esc(_cfCache.kinds?.[c.kind] || c.kind)} · ${c.mode === 'negative' ? 'negatif' : 'positif'}</div>` }, { h: 'Pihak', f: c => esc(c.party) + (c.contact ? `<div class="muted small">${esc(c.contact)}</div>` : '') }, { h: 'Per tanggal', f: c => fmtDate(c.asOf) },
      { h: 'Saldo kita', cls: 'num', f: c => money(c.balance) }, { h: 'Saldo mereka', cls: 'num', f: c => c.response ? money(c.response.theirs) : '—' }, { h: 'Selisih', cls: 'num', f: c => c.response && c.response.diff ? `<span class="neg">${money(c.response.diff)}</span>` : '' },
      { h: 'Status', f: c => `<span class="status ${CF_ST[c.status][1]}">${CF_ST[c.status][0]}</span>${c.resolved ? ' <span class="muted small">selesai ditelusuri</span>' : ''}${c.views?.length && !c.response ? `<div class="muted small">dibuka ${c.views.length}×</div>` : ''}` },
      { h: '', cls: 'right', f: c => `<button class="btn sm link" data-cf="${c.id}">Detail</button>` }], V, { empty: 'Belum ada permintaan konfirmasi.' }) +
    `<p class="muted small">Konfirmasi positif meminta jawaban apa pun hasilnya; konfirmasi negatif hanya dijawab bila saldo berbeda (cocok untuk banyak saldo kecil berisiko rendah). Tautan hanya menampilkan saldo dan rincian dokumen terbuka pihak yang dituju. SA 505: auditor tetap mengendalikan proses — tautan dapat dikirim oleh auditor sendiri.</p>`;
}
function openCfNew() {
  const asOf0 = monthEnd(addMonthsKeep(todayISO(), -1));
  const m = openModal({ title: 'Kirim permintaan konfirmasi saldo', size: 'lg', body: `<form data-cff onsubmit="return false"><div class="grid g4">${field('Jenis', `<select class="input" name="kind"><option value="customer">Piutang pelanggan</option><option value="vendor">Utang pemasok</option><option value="bank">Saldo bank</option></select>`)}${field('Saldo per', `<input class="input" type="date" name="asOf" value="${asOf0}">`)}${field('Bentuk', '<select class="input" name="mode"><option value="positive">Positif</option><option value="negative">Negatif</option></select>')}${field('Berlaku sampai', `<input class="input" type="date" name="exp" value="${addDays(todayISO(), 30)}">`)}</div>
    ${field('Pesan untuk penerima (opsional)', '<input class="input" name="note" placeholder="Permintaan ini dikirim untuk keperluan audit laporan keuangan oleh KAP …">')}
    <div class="filters"><button type="button" class="btn sm" data-cf-all>Pilih semua</button><button type="button" class="btn sm" data-cf-top>Saldo ≥ ambang</button><input class="input num" type="number" name="min" value="10000000" style="width:160px"></div><div data-cf-list></div></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Buat tautan</button>' });
  const f = $('[data-cff]', m.el); let C = [];
  const draw = () => { C = cfCandidates(f.kind.value, f.asOf.value); $('[data-cf-list]', f).innerHTML = dataTable([{ h: '', f: (x, i) => `<input type="checkbox" data-cfi="${C.indexOf(x)}">` }, { h: 'Pihak', f: x => esc(x.party) }, { h: 'Kontak', f: x => esc(x.contact || '') }, { h: 'Dokumen terbuka', cls: 'num', f: x => x.detail.length || '' }, { h: 'Saldo', cls: 'num', f: x => money(x.balance) }], C, { empty: 'Tidak ada saldo pada tanggal ini.' }); };
  f.kind.onchange = draw; f.asOf.onchange = draw; draw();
  $('[data-cf-all]', m.el).onclick = () => $$('[data-cfi]', f).forEach(c => { c.checked = true; });
  $('[data-cf-top]', m.el).onclick = () => $$('[data-cfi]', f).forEach(c => { c.checked = Math.abs(C[+c.dataset.cfi].balance) >= num(f.min.value); });
  $('[data-ok]', m.el).onclick = async () => { const sel = $$('[data-cfi]', f).filter(c => c.checked).map(c => C[+c.dataset.cfi]); if (!sel.length) return toast('Pilih minimal satu pihak', 'err');
    try { const r = await apiFetch('POST', '/confirmations', { items: sel.map(x => ({ ...x, kind: f.kind.value, asOf: f.asOf.value, mode: f.mode.value, expires: f.exp.value, note: f.note.value.trim(), currency: HOME_CUR })) }); m.close(); await cfLoad();
      const base = r.base || location.origin, txt = r.created.map(c => `${c.party}\t${base}${c.path}`).join('\n');
      const m2 = openModal({ title: `${r.created.length} tautan konfirmasi dibuat`, size: 'lg', body: `<p>Salin dan kirim tautan berikut ke masing-masing pihak (email/WhatsApp). <b>Tautan hanya ditampilkan sekali</b>; buat tautan baru dari detail bila hilang.</p><textarea class="input" rows="${Math.min(12, r.created.length + 1)}" readonly data-cf-links>${esc(txt)}</textarea>`, footer: '<button class="btn" data-cf-copy>Salin semua</button><button class="btn primary" data-close>Selesai</button>' });
      $('[data-cf-copy]', m2.el).onclick = () => navigator.clipboard?.writeText(txt).then(() => toast('Disalin')); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}
function openCf(id) {
  const c = _cfCache.list.find(x => x.id === id), r = c.response, w = can('write');
  const m = openModal({ title: `${c.number} · ${c.party}`, size: 'lg', body: `<div class="grid g3"><div><span class="muted small">Saldo per ${fmtDate(c.asOf)}</span><div><b>${money(c.balance)}</b></div></div><div><span class="muted small">Status</span><div><span class="status ${CF_ST[c.status][1]}">${CF_ST[c.status][0]}</span></div></div><div><span class="muted small">Dibuat</span><div>${esc(c.by)} · ${fmtDate(String(c.created).slice(0, 10))}</div></div></div>
    ${r ? `<div class="card"><h4>Jawaban</h4><p>${r.agree ? 'Saldo <b>sesuai</b>.' : `Saldo menurut mereka <b>${money(r.theirs)}</b> (selisih <span class="neg">${money(r.diff)}</span>).`}</p>${r.explain ? `<p>${esc(r.explain)}</p>` : ''}<p class="muted small">${esc(r.signer)}${r.title ? ', ' + esc(r.title) : ''} · ${new Date(r.at).toLocaleString('id-ID')}</p></div>` : `<p class="muted">Belum dijawab${c.views?.length ? ` · tautan dibuka ${c.views.length}× (terakhir ${new Date(c.views[c.views.length - 1]).toLocaleString('id-ID')})` : ''}.</p>`}
    ${c.detail?.length ? dataTable([{ h: 'Dokumen', f: d => esc(d.ref) }, { h: 'Tanggal', f: d => fmtDate(d.date) }, { h: 'Jumlah', cls: 'num', f: d => money(d.amount) }], c.detail) : ''}
    <h4>Penelusuran</h4>${(c.followup || []).map(x => `<div class="small"><b>${esc(x.by)}</b> · ${new Date(x.at).toLocaleString('id-ID')}<br>${esc(x.text)}</div>`).join('') || '<p class="muted small">—</p>'}
    ${w ? '<textarea class="input" rows="2" data-cf-fu placeholder="Catatan rekonsiliasi: faktur dalam perjalanan, pembayaran belum diterima, salah catat…"></textarea>' : ''}`,
    footer: w ? `${c.status === 'sent' || c.status === 'expired' ? '<button class="btn" data-cf-rot>Tautan baru</button><button class="btn" data-cf-rev>Cabut</button>' : ''}${c.status === 'disputed' ? `<button class="btn" data-cf-res>${c.resolved ? 'Buka lagi' : 'Tandai selesai ditelusuri'}</button>` : ''}<button class="btn" data-close>Tutup</button><button class="btn primary" data-cf-save>Simpan catatan</button>` : '<button class="btn" data-close>Tutup</button>' });
  const put = async (body, msg) => { try { const res = await apiFetch('PUT', '/confirmations/' + id, body); await cfLoad(); m.close(); if (res.path) { const url = (res.base || location.origin) + res.path; promptDialog('Tautan baru (hanya ditampilkan sekali):', { title: c.party, value: url }); } else toast(msg); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
  if (!w) return;
  $('[data-cf-save]', m.el).onclick = () => { const t = $('[data-cf-fu]', m.el).value.trim(); if (!t) return toast('Tulis catatan', 'err'); put({ followup: t }, 'Catatan disimpan'); };
  if ($('[data-cf-rot]', m.el)) { $('[data-cf-rot]', m.el).onclick = () => put({ rotate: true, expires: c.expires && c.expires < todayISO() ? addDays(todayISO(), 30) : undefined }); $('[data-cf-rev]', m.el).onclick = () => put({ revoked: true }, 'Tautan dicabut'); }
  if ($('[data-cf-res]', m.el)) $('[data-cf-res]', m.el).onclick = () => put({ resolved: !c.resolved, followup: $('[data-cf-fu]', m.el).value.trim() || undefined }, 'Diperbarui');
}

/* ---------------------------------------------------------
   3. Dokumentasi transfer pricing (Dokumen Lokal, PMK 172/2023)
   tpDocs: { id: 'tpd-<tahun>', year, pli om|ncp|gm|berry, sections:{...}, far:[{ fn, kind f|a|r, us, aff }], comps:[{ name, country, v:[..] }] }
   --------------------------------------------------------- */
const TPD_PLI = { om: ['Margin laba operasi (OM)', 'laba operasi ÷ penjualan', 'rev'], ncp: ['Net cost plus (NCP)', 'laba operasi ÷ total biaya', 'cost'], gm: ['Margin laba kotor (GM)', 'laba kotor ÷ penjualan', 'rev'], berry: ['Berry ratio', 'laba kotor ÷ beban operasi', 'opex'] };
const TPD_SEC = [['structure', 'Struktur & kepemilikan grup, pihak afiliasi'], ['business', 'Kegiatan usaha, strategi, dan pasar'], ['industry', 'Analisis industri'], ['transactions', 'Uraian transaksi afiliasi & kontrak'], ['method', 'Pemilihan metode & pihak yang diuji'], ['conclusion', 'Kesimpulan']];
const TPD_FAR = [['f', 'Desain & pengembangan produk'], ['f', 'Pembelian bahan baku'], ['f', 'Produksi'], ['f', 'Pemasaran & penjualan'], ['f', 'Distribusi & logistik'], ['f', 'Manajemen & keuangan'], ['a', 'Aset tetap produksi'], ['a', 'Aset tak berwujud (merek, paten, teknologi)'], ['r', 'Risiko pasar'], ['r', 'Risiko persediaan'], ['r', 'Risiko kredit'], ['r', 'Risiko nilai tukar']];
/* Kuartil gaya QUARTILE.INC (interpolasi linear) */
function quartile(vals, q) { const s = vals.filter(v => Number.isFinite(v)).slice().sort((a, b) => a - b); if (!s.length) return null; const p = (s.length - 1) * q, i = Math.floor(p); return s[i] + (s[Math.min(i + 1, s.length - 1)] - s[i]) * (p - i); }
function tpdFin(year) {
  const m = balancesMap(`${year}-01-01`, `${year}-12-31`), t = k => round2(sum(DB.accounts.filter(a => a.type === k), a => m[a.id] || 0));
  const rev = t('income'), cogs = t('cogs'), opex = t('expense'), gp = round2(rev - cogs), op = round2(gp - opex);
  return { rev, cogs, opex, gp, op, cost: round2(cogs + opex), pli: { om: rev ? op / rev : null, ncp: cogs + opex ? op / (cogs + opex) : null, gm: rev ? gp / rev : null, berry: opex ? gp / opex : null } };
}
function tpdTest(d, F) {
  const vals = (d.comps || []).map(c => { const v = (c.v || []).filter(x => x !== '' && x != null).map(Number).filter(Number.isFinite); return v.length ? sum(v, x => x) / v.length / 100 : null; }).filter(v => v != null);
  const q1 = quartile(vals, 0.25), med = quartile(vals, 0.5), q3 = quartile(vals, 0.75), pli = F.pli[d.pli || 'om'];
  const inRange = q1 != null && pli != null && pli >= q1 - 1e-9 && pli <= q3 + 1e-9, base = { rev: F.rev, cost: F.cost, opex: F.opex }[TPD_PLI[d.pli || 'om'][2]];
  const adj = q1 != null && pli != null && pli < q1 ? round2((med - pli) * base) : 0;
  return { n: vals.length, q1, med, q3, pli, inRange, adj };
}
const tpdOf = year => byId('tpDocs', 'tpd-' + year) || { id: 'tpd-' + year, year, pli: 'om', sections: {}, far: TPD_FAR.map(([kind, fn]) => ({ kind, fn, us: '', aff: '' })), comps: [] };
const pctF = v => v == null ? '—' : (v * 100).toFixed(2) + '%';
function tpDocView(params, head) {
  const year = +(params.y || todayISO().slice(0, 4)), d = tpdOf(year), F = tpdFin(year), R = tpdTest(d, F), Th = tpThresholds(year), w = can('write');
  return head + `<div class="filters">${w ? `<button class="btn primary" data-tpd-edit="${year}">${icon('edit', 16)} Ubah dokumen</button>` : ''}<button class="btn" data-tpd-print="${year}">Cetak Dokumen Lokal</button></div>
    <div class="kpis row"><div class="kpi ${Th.required ? 'warn' : ''}"><span>Wajib TP Doc ${year}</span><b>${Th.required ? 'Ya' : 'Tidak'}</b></div><div class="kpi"><span>${TPD_PLI[d.pli][0]} perusahaan</span><b>${pctF(R.pli)}</b></div><div class="kpi"><span>Rentang interkuartil (${R.n} pembanding)</span><b>${R.q1 == null ? '—' : pctF(R.q1) + ' – ' + pctF(R.q3)}</b></div><div class="kpi ${R.q1 != null && !R.inRange ? 'warn' : ''}"><span>Hasil uji</span><b>${R.q1 == null ? 'Isi pembanding' : R.inRange ? 'Wajar' : R.pli < R.q1 ? 'Di bawah rentang' : 'Di atas rentang'}</b></div>${R.adj ? `<div class="kpi warn"><span>Potensi koreksi ke median</span><b>${money(R.adj)}</b></div>` : ''}</div>
    <div class="grid g2"><div class="card"><h3>Pihak yang diuji — laporan laba rugi ${year}</h3>${dataTable([{ h: '', f: x => x[0] }, { h: '', cls: 'num', f: x => money(x[1]) }], [['Penjualan', F.rev], ['Harga pokok penjualan', F.cogs], ['Laba kotor', F.gp], ['Beban operasi', F.opex], ['Laba operasi', F.op]])}
      ${dataTable([{ h: 'Indikator', f: x => TPD_PLI[x][0] + `<div class="muted small">${TPD_PLI[x][1]}</div>` }, { h: 'Nilai', cls: 'num', f: x => (x === d.pli ? '<b>' : '') + (x === 'berry' ? (F.pli.berry == null ? '—' : F.pli.berry.toFixed(3)) : pctF(F.pli[x])) }], Object.keys(TPD_PLI))}</div>
    <div class="card"><h3>Pembanding (TNMM)</h3>${dataTable([{ h: 'Perusahaan', f: c => esc(c.name) + `<div class="muted small">${esc(c.country || '')}</div>` }, { h: 'Nilai per tahun (%)', cls: 'num', f: c => (c.v || []).filter(x => x !== '' && x != null).join(' · ') }, { h: 'Rata-rata', cls: 'num', f: c => { const v = (c.v || []).filter(x => x !== '' && x != null).map(Number).filter(Number.isFinite); return v.length ? (sum(v, x => x) / v.length).toFixed(2) + '%' : '—'; } }], d.comps, { empty: 'Belum ada pembanding. Isi dari basis data (mis. hasil pencarian Orbis/Osiris) melalui Ubah dokumen.' })}
      ${R.q1 != null ? `<p class="small">Kuartil 1 ${pctF(R.q1)} · median ${pctF(R.med)} · kuartil 3 ${pctF(R.q3)}</p>` : ''}</div></div>
    <div class="card"><h3>Analisis fungsi, aset & risiko</h3>${dataTable([{ h: '', f: x => ({ f: 'Fungsi', a: 'Aset', r: 'Risiko' })[x.kind] }, { h: 'Uraian', f: x => esc(x.fn) }, { h: 'Perusahaan', f: x => esc(x.us || '—') }, { h: 'Afiliasi', f: x => esc(x.aff || '—') }], d.far)}</div>
    <p class="muted small">Dokumen Lokal wajib tersedia paling lambat 4 bulan setelah tahun pajak berakhir dan diserahkan dalam 1 bulan bila diminta (PMK 172/2023). Pembanding harus independen dan sebanding secara fungsi; dokumentasikan langkah pencarian dan penolakan pembanding. Ikhtisar transaksi dan CUP internal ada di tab Transaksi afiliasi.</p>`;
}
function openTpDoc(year) {
  const d = structuredClone(tpdOf(year));
  const far = x => `<tr data-tdf><td>${({ f: 'Fungsi', a: 'Aset', r: 'Risiko' })[x.kind]}<input type="hidden" name="k" value="${x.kind}"></td><td><input class="input" name="fn" value="${esc(x.fn)}"></td><td><input class="input" name="us" value="${esc(x.us || '')}" placeholder="✓ / sebagian / —"></td><td><input class="input" name="aff" value="${esc(x.aff || '')}"></td></tr>`;
  const cmp = c => `<tr data-tdc><td><input class="input" name="n" value="${esc(c.name || '')}"></td><td><input class="input" name="c" value="${esc(c.country || '')}" style="width:110px"></td>${[0, 1, 2].map(i => `<td><input class="input num" type="number" step="any" name="v${i}" value="${c.v?.[i] ?? ''}" style="width:90px"></td>`).join('')}</tr>`;
  const m = openModal({ title: 'Dokumen Lokal ' + year, size: 'xl', body: `<form data-tdf-form onsubmit="return false">${field('Indikator laba (PLI)', `<select class="input" name="pli">${Object.entries(TPD_PLI).map(([k, [l]]) => `<option value="${k}" ${k === d.pli ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
    ${TPD_SEC.map(([k, l]) => field(l, `<textarea class="input" rows="3" name="s_${k}">${esc(d.sections?.[k] || '')}</textarea>`)).join('')}
    <h4>Fungsi, aset & risiko</h4><table class="table compact"><thead><tr><th></th><th>Uraian</th><th>Perusahaan</th><th>Afiliasi</th></tr></thead><tbody data-tdfs>${d.far.map(far).join('')}</tbody></table>
    <h4>Pembanding — nilai PLI (%) tiga tahun</h4><table class="table compact"><thead><tr><th>Perusahaan</th><th>Negara</th><th>T-2</th><th>T-1</th><th>T</th></tr></thead><tbody data-tdcs>${[...d.comps, {}].map(cmp).join('')}</tbody></table><button type="button" class="btn sm" data-tdc-add>${icon('plus', 14)} Pembanding</button></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-tdf-form]', m.el);
  $('[data-tdc-add]', m.el).onclick = () => $('[data-tdcs]', f).insertAdjacentHTML('beforeend', cmp({}));
  $('[data-ok]', m.el).onclick = async () => {
    const x = { ...d, year, pli: f.pli.value, sections: Object.fromEntries(TPD_SEC.map(([k]) => [k, f['s_' + k].value.trim()])),
      far: $$('[data-tdf]', f).map(r => ({ kind: $('[name=k]', r).value, fn: $('[name=fn]', r).value.trim(), us: $('[name=us]', r).value.trim(), aff: $('[name=aff]', r).value.trim() })).filter(r => r.fn),
      comps: $$('[data-tdc]', f).map(r => ({ name: $('[name=n]', r).value.trim(), country: $('[name=c]', r).value.trim(), v: [0, 1, 2].map(i => $(`[name=v${i}]`, r).value).map(v => v === '' ? '' : num(v)) })).filter(c => c.name) };
    try { await commitBatch([{ coll: 'tpDocs', data: x }], 'Dokumen Lokal'); m.close(); toast('Disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}
function tpDocPrint(year) {
  const d = tpdOf(year), F = tpdFin(year), R = tpdTest(d, F), rows = tpTransactions(year), co = DB.company;
  printSheet('Dokumen Lokal ' + year, `<h1>Dokumen Lokal (Local File) — Tahun Pajak ${year}</h1><p><b>${esc(co.legalName || co.name)}</b>${co.npwp ? ' · NPWP ' + esc(co.npwp) : ''}</p>
    ${TPD_SEC.slice(0, 4).map(([k, l], i) => `<h2>${i + 1}. ${l}</h2><p>${esc(d.sections?.[k] || '—').replace(/\n/g, '<br>')}</p>`).join('')}
    <h2>5. Ikhtisar transaksi afiliasi</h2><table><tr><th>Pihak</th><th>Barang</th><th>Lainnya</th><th>Total</th></tr>${rows.map(r => `<tr><td>${esc(r.p.name)}</td><td>${money(r.goods)}</td><td>${money(r.other)}</td><td>${money(r.total)}</td></tr>`).join('') || '<tr><td colspan="4">—</td></tr>'}</table>
    <h2>6. Analisis fungsi, aset & risiko</h2><table><tr><th></th><th>Uraian</th><th>Perusahaan</th><th>Afiliasi</th></tr>${d.far.map(x => `<tr><td>${({ f: 'Fungsi', a: 'Aset', r: 'Risiko' })[x.kind]}</td><td>${esc(x.fn)}</td><td>${esc(x.us || '')}</td><td>${esc(x.aff || '')}</td></tr>`).join('')}</table>
    <h2>7. ${TPD_SEC[4][1]}</h2><p>${esc(d.sections?.method || '—').replace(/\n/g, '<br>')}</p><p>Indikator: ${TPD_PLI[d.pli][0]} (${TPD_PLI[d.pli][1]}). Nilai perusahaan ${pctF(R.pli)}.</p>
    <table><tr><th>Pembanding</th><th>Negara</th><th>Nilai (%)</th></tr>${d.comps.map(c => `<tr><td>${esc(c.name)}</td><td>${esc(c.country || '')}</td><td>${(c.v || []).filter(x => x !== '').join(' · ')}</td></tr>`).join('')}</table>
    <p>Rentang interkuartil ${pctF(R.q1)} – ${pctF(R.q3)}, median ${pctF(R.med)}. Hasil: <b>${R.q1 == null ? 'belum diuji' : R.inRange ? 'dalam rentang wajar' : 'di luar rentang wajar'}</b>${R.adj ? `; potensi penyesuaian ke median ${money(R.adj)}` : ''}.</p>
    <h2>8. ${TPD_SEC[5][1]}</h2><p>${esc(d.sections?.conclusion || '—').replace(/\n/g, '<br>')}</p>`);
}
TAX_VIEWS.push(['tpdoc', 'Dokumen TP']); TAX_VIEW_FN.tpdoc = tpDocView;

CLICK_EXT.push(
  ['[data-badj-new]', (x, e, { W }) => W(() => openBookAdj(null, x.dataset.badjNew))],
  ['[data-badj]', (x, e) => { e.preventDefault(); openBookAdj(x.dataset.badj); }],
  ['[data-books-cfg]', (x, e, { A }) => A(async () => { const v = await promptDialog('Daftar buku — kode;nama;standar, pisahkan buku dengan |', { title: 'Buku paralel', value: booksCfg().map(b => [b.key, b.name, b.std || ''].join(';')).join(' | ') }); if (v == null) return;
    const B = v.split('|').map(l => l.split(';').map(s => s.trim())).filter(x => /^[a-z0-9_-]+$/i.test(x[0] || '') && x[1]).map(([key, name, std]) => ({ key: key.toLowerCase(), name, std: std || '' }));
    if (!B.length) return toast('Format: kode;nama;standar', 'err'); try { await saveCompany({ ...DB.company, books: B }); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-books-csv]', x => { const [book, from, to] = x.dataset.booksCsv.split('|'), T = bookTB(book, from, to); download(`buku-${book}-${to}.csv`, ['Kode;Akun;Lokal;Penyesuaian;' + bookName(book), ...T.rows.map(r => [r.a.code || '', r.a.name, r.main, r.adj, r.total].join(';')), ['', 'Laba ditahan (periode lalu)', T.re.main, T.re.adj, T.re.total].join(';')].join('\n'), 'text/csv'); }],
  ['[data-cf-new]', (x, e, { W }) => W(openCfNew)],
  ['[data-cf]', (x, e) => openCf(x.dataset.cf)],
  ['[data-tpd-edit]', (x, e, { W }) => W(() => openTpDoc(+x.dataset.tpdEdit))],
  ['[data-tpd-print]', x => tpDocPrint(+x.dataset.tpdPrint)],
);
document.addEventListener('submit', e => { const f = e.target; if (!f.matches?.('[data-books-f]')) return; e.preventDefault(); location.hash = `#/books?book=${f.book.value}&from=${f.from.value}&to=${f.to.value}`; });
