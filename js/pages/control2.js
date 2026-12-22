'use strict';
/* =========================================================
   Batch AY — Berita acara kas opname, perencanaan pajak penghasilan badan berjalan,
   saluran pelaporan pelanggaran (whistleblowing; halaman publik di server/whistle.js)
   ========================================================= */
ACCT_TABS.push(['#/tax-plan', 'Perencanaan pajak']);
SYS_ACCOUNTS.push(['a6135', '6-6135', 'Selisih Kas Opname', 'expense', 'cash_count_diff']);

/* ---------------------------------------------------------
   1. Kas opname
   cashCounts: { number, date, time, acct, denoms {nilai: lembar}, coins, items [{desc, amount}] (bon/kasbon/cek di laci),
                 book, counted, diff, counter, witness, reason, status draft|posted, journalId }
   --------------------------------------------------------- */
const CC_NOTES = [100000, 50000, 20000, 10000, 5000, 2000, 1000];
const CC_COINS = [1000, 500, 200, 100];
function ccCalc(c) {
  const notes = sum(CC_NOTES, d => d * num((c.denoms || {})['n' + d])), coins = sum(CC_COINS, d => d * num((c.denoms || {})['c' + d])), items = sum(c.items || [], x => num(x.amount));
  const cash = round2(notes + coins), counted = round2(cash + items), book = round2(num(c.book));
  return { notes, coins, cash, bons: round2(items), counted, book, diff: round2(counted - book) };
}
const ccBook = (acct, date) => round2(acctBalance(acct, null, date));
/* Jurnal selisih: kurang → Dr Selisih Kas Opname / Cr Kas; lebih → sebaliknya */
function ccPostOps(c) {
  const x = ccCalc(c); if (Math.abs(x.diff) < 0.005) return [{ coll: 'cashCounts', data: { ...c, ...x, status: 'posted' } }];
  const j = { id: uid(), number: 'KO-' + c.number, date: c.date, memo: `Selisih kas opname ${c.number}${c.reason ? ' — ' + c.reason : ''}`, lines: x.diff < 0 ? [{ acct: sysAcct('cash_count_diff').id, debit: -x.diff, desc: 'Kekurangan kas' }, { acct: c.acct, credit: -x.diff }] : [{ acct: c.acct, debit: x.diff, desc: 'Kelebihan kas' }, { acct: sysAcct('cash_count_diff').id, credit: x.diff }] };
  return [{ coll: 'journals', data: j }, { coll: 'cashCounts', data: { ...c, ...x, status: 'posted', journalId: j.id } }];
}
function ccPrint(c) {
  const x = ccCalc(c), a = getAcct(c.acct), co = DB.company, row = (d, n, k) => n ? `<tr><td>${k} ${_nf.format(d)}</td><td class="r">${_nf.format(n)}</td><td class="r">${_nf.format(d * n)}</td></tr>` : '';
  printSheet('Berita Acara Kas Opname ' + c.number, `<h2 style="text-align:center;margin:0">BERITA ACARA PEMERIKSAAN KAS (KAS OPNAME)</h2><p style="text-align:center">No. ${esc(c.number)}</p>
    <p>Pada hari ini, ${esc(fmtDate(c.date))}${c.time ? ' pukul ' + esc(c.time) : ''}, telah dilakukan penghitungan fisik kas <b>${esc(a?.name || '')}</b> milik ${esc(co.name || '')} dengan hasil sebagai berikut:</p>
    <table><thead><tr><th>Pecahan</th><th class="r">Jumlah</th><th class="r">Nilai</th></tr></thead><tbody>${CC_NOTES.map(d => row(d, num(c.denoms?.['n' + d]), 'Kertas')).join('')}${CC_COINS.map(d => row(d, num(c.denoms?.['c' + d]), 'Logam')).join('')}
    <tr><td colspan="2"><b>Jumlah uang tunai</b></td><td class="r"><b>${_nf.format(x.cash)}</b></td></tr>${(c.items || []).map(i => `<tr><td colspan="2">${esc(i.desc)}</td><td class="r">${_nf.format(num(i.amount))}</td></tr>`).join('')}
    <tr><td colspan="2"><b>Jumlah fisik kas</b></td><td class="r"><b>${_nf.format(x.counted)}</b></td></tr><tr><td colspan="2">Saldo menurut buku per tanggal opname</td><td class="r">${_nf.format(x.book)}</td></tr>
    <tr><td colspan="2"><b>${x.diff < 0 ? 'Kekurangan' : x.diff > 0 ? 'Kelebihan' : 'Selisih'} kas</b></td><td class="r"><b>${_nf.format(Math.abs(x.diff))}</b></td></tr></tbody></table>
    ${x.diff ? `<p>Terbilang selisih: <i>${typeof terbilang === 'function' ? esc(terbilang(Math.abs(Math.round(x.diff)))) + ' rupiah' : ''}</i></p><p>Penjelasan selisih: ${esc(c.reason || '………………………………')}</p>` : ''}
    <p>Demikian berita acara ini dibuat dengan sebenarnya.</p><table style="border:0;margin-top:30px"><tr>${[['Pemegang kas', c.custodian], ['Pemeriksa', c.counter], ['Saksi / mengetahui', c.witness]].map(([t, n]) => `<td style="border:0;text-align:center;width:33%">${t}<br><br><br><br>( ${esc(n || '……………………')} )</td>`).join('')}</tr></table>`);
}
function pageCashCount() {
  const w = can('write'), L = DB.cashCounts.slice().sort((a, b) => (b.date + b.number).localeCompare(a.date + a.number));
  const cashAccts = DB.accounts.filter(a => a.type === 'bank' && a.active !== false && /kas|cash|petty|laci/i.test(a.name));
  const recent = L.filter(c => c.status === 'posted').slice(0, 12), short = sum(recent.filter(c => c.diff < 0), c => -c.diff), over = sum(recent.filter(c => c.diff > 0), c => c.diff);
  const lastBy = new Map(); for (const c of L) if (c.status === 'posted' && !lastBy.has(c.acct)) lastBy.set(c.acct, c.date);
  return pageHead('Kas Opname', w ? `<button class="btn primary" data-cc>${icon('plus', 16)} Kas opname baru</button>` : '', 'Hitung fisik kas per pecahan uang, bandingkan dengan saldo buku pada tanggal yang sama, catat bon/kasbon yang ada di laci, lalu bukukan selisihnya dan cetak berita acara untuk ditandatangani pemegang kas, pemeriksa, dan saksi.') +
    `<div class="kpis row"><div class="kpi"><span>Kas opname tercatat</span><b>${L.length}</b></div><div class="kpi"><span>Kekurangan (12 terakhir)</span><b class="${short ? 'neg' : ''}">${money(short)}</b></div><div class="kpi"><span>Kelebihan (12 terakhir)</span><b>${money(over)}</b></div>${cashAccts.map(a => `<div class="kpi ${!lastBy.get(a.id) || daysBetween(lastBy.get(a.id), todayISO()) > 31 ? 'warn' : ''}"><span>${esc(a.name)}</span><b>${money(acctBalance(a.id))}</b><small>opname terakhir ${lastBy.get(a.id) ? fmtDate(lastBy.get(a.id)) : 'belum pernah'}</small></div>`).join('')}</div>` +
    dataTable([{ h: 'No.', f: c => `<a href="#" data-cc="${c.id}"><b>${esc(c.number)}</b></a>` }, { h: 'Tanggal', f: c => fmtDate(c.date) + (c.time ? ' ' + esc(c.time) : '') }, { h: 'Akun kas', f: c => esc(getAcct(c.acct)?.name || '') }, { h: 'Saldo buku', cls: 'num', f: c => money(c.book) }, { h: 'Fisik', cls: 'num', f: c => money(c.counted) },
      { h: 'Selisih', cls: 'num', f: c => `<span class="${c.diff < 0 ? 'neg' : ''}">${money(c.diff)}</span>` }, { h: 'Pemeriksa', f: c => esc(c.counter || '') }, { h: 'Status', f: c => c.status === 'posted' ? '<span class="pill st-paid">Dibukukan</span>' : '<span class="pill">Draf</span>' },
      { h: '', f: c => `<button class="btn sm" data-cc-print="${c.id}">Cetak BA</button>` }], L, { empty: 'Belum ada kas opname.' }) +
    '<p class="muted small">Disarankan kas opname mendadak minimal sebulan sekali untuk setiap kas fisik (kas besar, kas kecil, laci kasir). Akun kas yang belum diopname lebih dari 31 hari ditandai. Bon sementara dan kasbon di laci dicatat sebagai bagian dari fisik kas agar selisih tidak membengkak; selesaikan bon tersebut lewat klaim atau kasbon.</p>';
}
function openCashCount(id) {
  const cash = DB.accounts.filter(a => a.type === 'bank' && a.active !== false), def = cash.find(a => /kas/i.test(a.name)) || cash[0];
  const c = id ? structuredClone(byId('cashCounts', id)) : { number: 'KO-' + String(DB.cashCounts.length + 1).padStart(4, '0'), date: todayISO(), time: new Date().toTimeString().slice(0, 5), acct: def?.id || '', denoms: {}, items: [], counter: API.user?.name || '', custodian: '', witness: '', reason: '', status: 'draft' };
  const ro = c.status === 'posted';
  const m = openModal({ title: id ? 'Kas opname ' + c.number : 'Kas opname baru', size: 'lg', body: `<form data-ccf onsubmit="return false"><fieldset style="border:0;padding:0;margin:0;min-width:0" ${ro ? 'disabled' : ''}><div class="grid g4">${field('No.', `<input class="input" name="number" value="${esc(c.number)}">`)}${field('Tanggal', `<input class="input" type="date" name="date" value="${c.date}">`)}${field('Jam', `<input class="input" type="time" name="time" value="${esc(c.time || '')}">`)}${field('Akun kas', `<select class="input" name="acct">${options(cash, c.acct)}</select>`)}</div>
    <div class="grid g2"><div><h4>Uang kertas</h4><table class="table compact">${CC_NOTES.map(d => `<tr><td>${_nf.format(d)}</td><td>×</td><td><input class="input num" type="number" min="0" name="n${d}" value="${num(c.denoms['n' + d]) || ''}" style="width:90px"></td><td class="num" data-ccv="n${d}"></td></tr>`).join('')}</table></div>
    <div><h4>Uang logam</h4><table class="table compact">${CC_COINS.map(d => `<tr><td>${_nf.format(d)}</td><td>×</td><td><input class="input num" type="number" min="0" name="c${d}" value="${num(c.denoms['c' + d]) || ''}" style="width:90px"></td><td class="num" data-ccv="c${d}"></td></tr>`).join('')}</table>
    <h4>Bon / kasbon / cek di laci</h4><div data-cc-items>${[...c.items, {}, {}].slice(0, Math.max(2, c.items.length + 1)).map((it, i) => `<div class="row" data-cci><input class="input" name="idesc" placeholder="Keterangan" value="${esc(it.desc || '')}"> <input class="input num" type="number" name="iamt" placeholder="Jumlah" value="${num(it.amount) || ''}" style="width:130px"></div>`).join('')}</div><button type="button" class="btn sm" data-cc-add>+ Baris</button></div></div>
    <div data-cc-sum class="card"></div>
    <div class="grid g3">${field('Pemegang kas', `<input class="input" name="custodian" value="${esc(c.custodian || '')}">`)}${field('Pemeriksa', `<input class="input" name="counter" value="${esc(c.counter || '')}">`)}${field('Saksi / mengetahui', `<input class="input" name="witness" value="${esc(c.witness || '')}">`)}</div>
    ${field('Penjelasan selisih', `<textarea class="input" name="reason" rows="2">${esc(c.reason || '')}</textarea>`)}</fieldset></form>`,
    footer: `${id && !ro && can('write') ? '<button class="btn danger" data-del>Hapus</button>' : ''}<button class="btn" data-close>Tutup</button>${id ? '<button class="btn" data-print>Cetak BA</button>' : ''}${ro ? '' : '<button class="btn" data-ok>Simpan draf</button><button class="btn primary" data-post>Bukukan</button>'}` });
  const f = $('[data-ccf]', m.el);
  const val = () => ({ ...c, number: f.number.value.trim(), date: f.date.value, time: f.time.value, acct: f.acct.value, denoms: Object.fromEntries([...CC_NOTES.map(d => 'n' + d), ...CC_COINS.map(d => 'c' + d)].map(k => [k, num(f[k].value)]).filter(([, v]) => v > 0)),
    items: $$('[data-cci]', f).map(r => ({ desc: $('[name=idesc]', r).value.trim(), amount: num($('[name=iamt]', r).value) })).filter(i => i.desc || i.amount), custodian: f.custodian.value.trim(), counter: f.counter.value.trim(), witness: f.witness.value.trim(), reason: f.reason.value.trim(), book: ro ? c.book : ccBook(f.acct.value, f.date.value) });
  const draw = () => { const v = val(), x = ccCalc(v); for (const el of $$('[data-ccv]', f)) { const k = el.dataset.ccv; el.textContent = _nf.format(+k.slice(1) * num(f[k].value)); }
    $('[data-cc-sum]', f).innerHTML = `<div class="kpis row"><div class="kpi"><span>Uang tunai</span><b>${money(x.cash)}</b></div><div class="kpi"><span>Bon/kasbon</span><b>${money(x.bons)}</b></div><div class="kpi"><span>Fisik kas</span><b>${money(x.counted)}</b></div><div class="kpi"><span>Saldo buku ${fmtDate(v.date)}</span><b>${money(x.book)}</b></div><div class="kpi ${x.diff ? 'warn' : ''}"><span>${x.diff < 0 ? 'Kekurangan' : x.diff > 0 ? 'Kelebihan' : 'Selisih'}</span><b class="${x.diff < 0 ? 'neg' : ''}">${money(Math.abs(x.diff))}</b></div></div>`; };
  f.addEventListener('input', draw); f.addEventListener('change', draw); draw();
  $('[data-cc-add]', m.el)?.addEventListener('click', () => { $('[data-cc-items]', f).insertAdjacentHTML('beforeend', '<div class="row" data-cci><input class="input" name="idesc" placeholder="Keterangan"> <input class="input num" type="number" name="iamt" placeholder="Jumlah" style="width:130px"></div>'); });
  $('[data-print]', m.el)?.addEventListener('click', () => ccPrint(ro ? c : val()));
  $('[data-del]', m.el)?.addEventListener('click', async () => { if (!confirm('Hapus kas opname ini?')) return; try { await commitBatch([{ coll: 'cashCounts', id, delete: true }], 'Hapus kas opname'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } });
  const save = async post => { const v = { ...val(), id: id || uid() }; if (!v.acct || !v.date) return toast('Pilih akun kas dan tanggal', 'err');
    const x = ccCalc(v); if (post && x.diff && !v.reason) return toast('Isi penjelasan selisih sebelum membukukan', 'err');
    if (post && !await closeGuard([v.date])) return;
    try { await commitBatch(post ? ccPostOps(v) : [{ coll: 'cashCounts', data: { ...v, ...x } }], post ? 'Kas opname dibukukan' : 'Kas opname'); m.close(); toast(post ? (x.diff ? `Selisih ${money(x.diff)} dibukukan` : 'Kas sesuai buku') : 'Disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
  $('[data-ok]', m.el)?.addEventListener('click', () => save(false)); $('[data-post]', m.el)?.addEventListener('click', () => save(true));
}

/* ---------------------------------------------------------
   2. Perencanaan pajak (PPh badan tahun berjalan)
   --------------------------------------------------------- */
/* Tarif PPh badan: Pasal 31E (≤ Rp50 M) / tarif umum 22% / PP 55 0,5% */
function corpTaxOf(pkp, gross, method = '') {
  pkp = Math.max(0, Math.floor(pkp / 1000) * 1000);
  if (method === 'pp55') return Math.floor(gross * 0.005);
  if (gross <= 4800000000) return Math.floor(pkp * 0.11);
  if (gross <= 50000000000) { const fac = Math.floor(pkp * 4800000000 / gross); return Math.floor(fac * 0.11 + (pkp - fac) * 0.22); }
  return Math.floor(pkp * 0.22);
}
const tpCfg = () => ({ extraIncome: 0, extraDeduct: 0, extraNd: 0, pph25Paid: null, ...((DB.company.taxPlan || {})[todayISO().slice(0, 4)] || {}) });
/* Proyeksi setahun dari realisasi s.d. tanggal: disetahunkan berdasarkan hari berjalan */
function taxPlan(asOf = todayISO(), adj = tpCfg()) {
  const y = +asOf.slice(0, 4), F = fiscalCalc(y), start = `${y}-01-01`, days = daysBetween(start, asOf) + 1, yearDays = daysBetween(start, `${y}-12-31`) + 1, k = yearDays / Math.max(1, days);
  const monthsGone = +asOf.slice(5, 7), monthsLeft = 12 - monthsGone;
  const ytd = { pl: F.pl, pos: F.pos, neg: F.neg, fiscal: F.fiscal, gross: F.gross };
  const proj = { gross: Math.round(F.gross * k + num(adj.extraIncome)), fiscal: Math.round(F.fiscal * k + num(adj.extraIncome) - num(adj.extraDeduct) + num(adj.extraNd)) };
  proj.pkp = Math.max(0, proj.fiscal - num(F.loss));
  const method = F.man.method === 'pp55' ? 'pp55' : '';
  proj.tax = corpTaxOf(proj.pkp, proj.gross, method);
  const base = corpTaxOf(Math.max(0, Math.round(F.fiscal * k) - num(F.loss)), Math.round(F.gross * k), method);
  const credits = round2(F.pph23 * k + F.pph22 * k);
  const paid = adj.pph25Paid != null && adj.pph25Paid !== '' ? num(adj.pph25Paid) : num(DB.company.pph25) * monthsGone;
  const due = Math.round(proj.tax - credits - paid);
  const suggest = monthsLeft > 0 ? Math.max(0, Math.ceil(due / monthsLeft / 1000) * 1000) : 0;
  const tips = [];
  if (method !== 'pp55' && proj.gross > 4800000000 && proj.gross <= 5200000000) tips.push(`Peredaran bruto proyeksi ${money(proj.gross)} sedikit di atas Rp4,8 M: fasilitas 50% Pasal 31E menjadi proporsional.`);
  if (proj.gross > 50000000000 && proj.gross <= 52000000000) tips.push('Peredaran bruto mendekati Rp50 M: di atas batas ini fasilitas Pasal 31E hilang seluruhnya.');
  const nd = F.auto.filter(x => x.rule === 'nd' || x.rule === 'nd50'); if (nd.length) tips.push(`Koreksi positif ${money(sum(nd, x => x.pos))} dari ${nd.length} akun tidak dapat dikurangkan (mis. jamuan tanpa daftar nominatif, sumbangan, natura). Lengkapi daftar nominatif agar biaya dapat dibebankan.`);
  if (F.loss) tips.push(`Kompensasi kerugian ${money(F.loss)} sudah diperhitungkan.`);
  if (paid > proj.tax - credits && proj.tax) tips.push('Angsuran PPh 25 yang sudah dibayar melebihi proyeksi pajak terutang: pertimbangkan permohonan pengurangan angsuran PPh 25 (PMK 187/2015 jo. PER-24) agar tidak lebih bayar.');
  if (monthsLeft && suggest > num(DB.company.pph25) * 1.25 && num(DB.company.pph25)) tips.push('Proyeksi menunjukkan kurang bayar signifikan: menambah setoran PPh 25 di sisa tahun mengurangi PPh 29 sekaligus di akhir tahun.');
  return { y, asOf, k, days, monthsGone, monthsLeft, F, ytd, proj, base, saving: base - proj.tax, credits, paid, due, suggest, tips, method };
}
function pageTaxPlan(params) {
  const adj = { ...tpCfg(), ...(params.ei != null ? { extraIncome: num(params.ei), extraDeduct: num(params.ed), extraNd: num(params.en), pph25Paid: params.pp ? num(params.pp) : null } : {}) }, P = taxPlan(todayISO(), adj);
  const r = (l, v, cls = '') => `<tr class="${cls}"><td>${l}</td><td class="num">${money(v)}</td></tr>`;
  return pageHead('Perencanaan Pajak', can('admin') ? `<button class="btn" data-tp-save>${icon('check', 16)} Simpan asumsi</button>` : '', 'Proyeksi PPh badan tahun berjalan dari laba fiskal sampai hari ini yang disetahunkan, dibandingkan dengan kredit pajak dan angsuran PPh 25 yang sudah dibayar, beserta usulan angsuran sisa tahun dan simulasi dampak rencana transaksi.') + tabs(ACCT_TABS, '#/tax-plan') +
    `<div class="kpis row"><div class="kpi"><span>Proyeksi PPh terutang ${P.y}</span><b>${money(P.proj.tax)}</b><small>${P.method === 'pp55' ? 'PP 55 0,5%' : 'tarif Ps. 17/31E'}</small></div><div class="kpi"><span>Kredit pajak (proyeksi)</span><b>${money(P.credits)}</b></div><div class="kpi"><span>PPh 25 dibayar s.d. ${P.monthsGone} bulan</span><b>${money(P.paid)}</b></div><div class="kpi ${P.due > 0 ? 'warn' : ''}"><span>${P.due >= 0 ? 'Proyeksi kurang bayar' : 'Proyeksi lebih bayar'}</span><b>${money(Math.abs(P.due))}</b></div><div class="kpi"><span>Usulan PPh 25 sisa ${P.monthsLeft} bulan</span><b>${money(P.suggest)}</b><small>saat ini ${money(num(DB.company.pph25))}/bln</small></div></div>` +
    `<div class="grid g2"><div class="card"><h3>Realisasi s.d. ${fmtDate(P.asOf)} → setahun</h3><table class="table compact"><thead><tr><th></th><th class="num">S.d. hari ini</th><th class="num">Disetahunkan</th></tr></thead><tbody>
      <tr><td>Peredaran bruto</td><td class="num">${money(P.ytd.gross)}</td><td class="num">${money(Math.round(P.ytd.gross * P.k))}</td></tr><tr><td>Laba komersial sebelum pajak</td><td class="num">${money(P.ytd.pl)}</td><td class="num">${money(Math.round(P.ytd.pl * P.k))}</td></tr>
      <tr><td>Koreksi fiskal positif</td><td class="num">${money(P.ytd.pos)}</td><td class="num">${money(Math.round(P.ytd.pos * P.k))}</td></tr><tr><td>Koreksi fiskal negatif</td><td class="num">(${money(P.ytd.neg)})</td><td class="num">(${money(Math.round(P.ytd.neg * P.k))})</td></tr>
      <tr class="k-sub"><td><b>Laba fiskal</b></td><td class="num"><b>${money(P.ytd.fiscal)}</b></td><td class="num"><b>${money(Math.round(P.ytd.fiscal * P.k))}</b></td></tr></tbody></table><p class="muted small">Faktor pengali ${(Math.round(P.k * 100) / 100).toLocaleString('id-ID')} (${P.days} hari berjalan). Koreksi fiskal diambil dari aturan di halaman Koreksi fiskal.</p></div>
    <form class="card" data-tp-sim><h3>Simulasi rencana sisa tahun</h3><div class="grid g3">${field('Tambahan penghasilan', `<input class="input num" type="number" name="ei" value="${num(adj.extraIncome) || ''}">`)}${field('Tambahan biaya yang dapat dikurangkan', `<input class="input num" type="number" name="ed" value="${num(adj.extraDeduct) || ''}">`)}${field('Tambahan biaya tidak dapat dikurangkan', `<input class="input num" type="number" name="en" value="${num(adj.extraNd) || ''}">`)}</div>${field('PPh 25 sudah dibayar (kosongkan = angsuran × bulan)', `<input class="input num" type="number" name="pp" value="${adj.pph25Paid ?? ''}">`)}<button class="btn">Hitung</button>
    <table class="table compact">${r('Peredaran bruto proyeksi', P.proj.gross)}${r('Laba fiskal proyeksi', P.proj.fiscal)}${r('Kompensasi kerugian', -num(P.F.loss))}${r('PKP proyeksi', Math.floor(P.proj.pkp / 1000) * 1000, 'k-sub')}${r('PPh terutang', P.proj.tax, 'k-sub')}${r('Dampak simulasi terhadap pajak', P.proj.tax - P.base)}</table></form></div>` +
    `<div class="card"><h3>Catatan perencanaan</h3>${P.tips.length ? `<ul>${P.tips.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : '<p class="muted">Tidak ada catatan khusus.</p>'}</div><p class="muted small">Proyeksi linear mengasumsikan pola usaha sisa tahun sama dengan realisasi sejauh ini; sesuaikan dengan simulasi bila ada musim ramai, penjualan aset, atau biaya besar terencana. Bukan pengganti perhitungan SPT Tahunan.</p>`;
}

/* ---------------------------------------------------------
   3. Saluran pelaporan pelanggaran (whistleblowing)
   --------------------------------------------------------- */
let _wbCache = null, _wbLink = '';
async function wbLoad() { _wbCache = { ...(await apiFetch('GET', '/whistle')), at: Date.now() }; return _wbCache; }
const WB_SEV = { low: 'Rendah', med: 'Sedang', high: 'Tinggi' };
function pageWhistle() {
  const head = pageHead('Saluran Pelaporan Pelanggaran', can('admin') && isRemote() ? `<button class="btn" data-wb-cfg>${icon('gear', 16)} Pengaturan &amp; tautan</button>` : '', 'Tautan publik untuk karyawan, pemasok, dan pihak luar melaporkan dugaan kecurangan, suap, pelecehan, atau pelanggaran lain secara anonim. Pelapor mendapat nomor tiket dan PIN untuk memantau tindak lanjut; laporan hanya dapat dibuka penangan yang ditunjuk.') + settingsTabs('#/whistleblowing');
  if (!isRemote()) return head + '<div class="empty">Saluran pelaporan memerlukan mode server.</div>';
  if (!_wbCache) { wbLoad().then(() => refresh()).catch(e => { _wbCache = { err: errMsg(e), at: Date.now() }; refresh(); }); return head + '<div class="empty">Memuat…</div>'; }
  if (_wbCache.err) return head + `<div class="empty">${esc(_wbCache.err)}</div>`;
  if (Date.now() - _wbCache.at > 5000) wbLoad().then(() => location.hash.startsWith('#/whistleblowing') && refresh()).catch(() => {});
  const { cfg, cases, cats, status } = _wbCache, open = cases.filter(k => !k.status.startsWith('closed'));
  const age = k => daysBetween(k.date, todayISO());
  return head + (_wbLink ? `<div class="alert info">Tautan saluran pelaporan (simpan sekarang — hanya ditampilkan sekali): <input class="input mono" readonly value="${esc(_wbLink)}" style="width:100%" onclick="this.select()"></div>` : '') +
    `<div class="kpis row"><div class="kpi"><span>Status saluran</span><b>${cfg.enabled ? 'Aktif' : 'Nonaktif'}</b><small>${cfg.prefix ? 'tautan ' + esc(cfg.prefix) + '…' : 'belum ada tautan'}</small></div><div class="kpi"><span>Laporan terbuka</span><b>${open.length}</b></div><div class="kpi ${open.some(k => age(k) > 30) ? 'warn' : ''}"><span>Terbuka &gt; 30 hari</span><b>${open.filter(k => age(k) > 30).length}</b></div><div class="kpi"><span>Pesan belum dibaca</span><b>${sum(cases, k => k.unread || 0)}</b></div><div class="kpi"><span>Selesai — terbukti</span><b>${cases.filter(k => k.status === 'closed_sub').length}</b></div></div>` +
    dataTable([{ h: 'Tiket', f: k => `<a href="#" data-wb="${k.id}"><b class="mono">${esc(k.ticket)}</b></a>${k.unread ? ` <span class="pill st-overdue">${k.unread} baru</span>` : ''}` }, { h: 'Diterima', f: k => `${fmtDate(k.date)}<div class="muted small">${age(k)} hari</div>` }, { h: 'Jenis', f: k => esc(cats[k.cat] || k.cat) }, { h: 'Ringkasan', f: k => esc((k.text || '').slice(0, 90)) + ((k.text || '').length > 90 ? '…' : '') },
      { h: 'Tingkat', f: k => k.severity ? `<span class="pill ${k.severity === 'high' ? 'st-overdue' : ''}">${WB_SEV[k.severity]}</span>` : '—' }, { h: 'Penangan', f: k => esc(k.assignee || '—') }, { h: 'Status', f: k => `<span class="pill ${k.status.startsWith('closed') ? 'st-paid' : ''}">${esc(status[k.status])}</span>` }], cases.slice().sort((a, b) => b.created.localeCompare(a.created)), { empty: 'Belum ada laporan.' }) +
    '<p class="muted small">Identitas pelapor tidak diminta dan alamat IP tidak disimpan. Setiap pembukaan laporan dicatat beserta nama penangan. Jangan menunjuk penangan yang mungkin terlibat dalam laporan; admin dapat mengatur daftar penangan.</p>';
}
async function openWhistle(id) {
  let k; try { k = (await apiFetch('GET', '/whistle/' + id)).case; } catch (e) { return toast(errMsg(e), 'err'); }
  const { cats, status } = _wbCache;
  const m = openModal({ title: 'Laporan ' + k.ticket, size: 'lg', body: `<div class="grid g3">${field('Jenis', esc(cats[k.cat] || k.cat))}${field('Diterima', fmtDate(k.date))}${field('Kontak pelapor', esc(k.contact || 'anonim'))}</div>
    <div class="card"><b>Uraian</b><p style="white-space:pre-wrap">${esc(k.text)}</p>${k.who ? `<p><b>Pihak terlibat:</b> ${esc(k.who)}</p>` : ''}${k.when ? `<p><b>Waktu & tempat:</b> ${esc(k.when)}</p>` : ''}</div>
    <h4>Komunikasi dengan pelapor</h4>${(k.messages || []).map(x => `<div class="small" style="border-left:3px solid ${x.from === 'team' ? 'var(--brand,#0e7a4f)' : '#bbb'};padding:4px 8px;margin:6px 0;white-space:pre-wrap"><b>${x.from === 'team' ? 'Tim' : 'Pelapor'}</b> · ${fmtTime(x.at)}<br>${esc(x.text)}</div>`).join('') || '<p class="muted small">Belum ada.</p>'}
    <form data-wbf onsubmit="return false"><div class="grid g3">${field('Status', `<select class="input" name="status">${Object.entries(status).map(([v, l]) => `<option value="${v}" ${v === k.status ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}${field('Tingkat', `<select class="input" name="severity"><option value="">—</option>${Object.entries(WB_SEV).map(([v, l]) => `<option value="${v}" ${v === k.severity ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}${field('Penangan', `<input class="input" name="assignee" value="${esc(k.assignee || '')}">`)}</div>
    ${field('Balasan ke pelapor (terlihat oleh pelapor)', '<textarea class="input" name="reply" rows="2"></textarea>')}${field('Catatan investigasi internal', '<textarea class="input" name="note" rows="2"></textarea>')}${field('Hasil akhir (terlihat pelapor saat ditutup)', `<textarea class="input" name="outcome" rows="2">${esc(k.outcome || '')}</textarea>`)}</form>
    ${(k.notes || []).length ? `<h4>Catatan internal</h4>${k.notes.map(n => `<div class="small">${fmtTime(n.at)} · <b>${esc(n.by)}</b>: ${esc(n.text)}</div>`).join('')}` : ''}
    <details><summary class="small">Riwayat & log akses</summary>${(k.history || []).map(h => `<div class="small muted">${fmtTime(h.at)} · ${esc(h.by)} · ${esc(h.text)}</div>`).join('')}${(k.access || []).slice(-30).map(a => `<div class="small muted">${fmtTime(a.at)} · dibuka oleh ${esc(a.by)}</div>`).join('')}</details>`,
    footer: '<button class="btn" data-close>Tutup</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-wbf]', m.el);
  $('[data-ok]', m.el).onclick = async () => { const b = { status: f.status.value, severity: f.severity.value || undefined, assignee: f.assignee.value.trim(), reply: f.reply.value.trim() || undefined, note: f.note.value.trim() || undefined, outcome: f.outcome.value.trim() };
    if (b.severity === undefined) delete b.severity;
    try { await apiFetch('PUT', '/whistle/' + k.id, b); m.close(); toast('Disimpan'); await wbLoad(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}
async function openWhistleCfg() {
  await apLoadUsers(); const c = _wbCache.cfg;
  const m = openModal({ title: 'Pengaturan saluran pelaporan', size: 'lg', body: `<form data-wbc onsubmit="return false"><label class="check"><input type="checkbox" name="enabled" ${c.enabled ? 'checked' : ''}> Aktifkan saluran pelaporan publik</label>
    ${field('Pengantar di halaman pelapor', `<textarea class="input" name="intro" rows="4" placeholder="Komitmen perusahaan, perlindungan pelapor, contoh hal yang dapat dilaporkan">${esc(c.intro || '')}</textarea>`)}
    <h4>Penangan laporan (selain admin)</h4><div class="grid g3">${AP_USERS.list.map(u => `<label class="check"><input type="checkbox" name="h_${u.id}" ${(c.handlers || []).includes(u.id) ? 'checked' : ''}> ${esc(u.name)}</label>`).join('') || '<span class="muted small">Tidak ada pengguna lain.</span>'}</div>
    <label class="check"><input type="checkbox" name="rotate"> Buat tautan baru (tautan lama tidak berlaku)</label></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-wbc]', m.el);
  $('[data-ok]', m.el).onclick = async () => {
    try { const res = await apiFetch('PUT', '/whistle-config', { enabled: f.enabled.checked, intro: f.intro.value, handlers: AP_USERS.list.filter(u => f['h_' + u.id]?.checked).map(u => u.id), rotate: f.rotate.checked });
      if (res.token) _wbLink = (location.origin) + res.path; m.close(); toast('Disimpan'); await wbLoad(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}

CLICK_EXT.push(
  ['[data-cc-print]', x => ccPrint(byId('cashCounts', x.dataset.ccPrint))],
  ['[data-cc]', (x, e, { W }) => { e.preventDefault(); return W(() => openCashCount(x.dataset.cc || null)); }],
  ['[data-tp-save]', (x, e, { A }) => A(async () => { const f = $('[data-tp-sim]'); const y = todayISO().slice(0, 4), tp = { ...(DB.company.taxPlan || {}), [y]: { extraIncome: num(f.ei.value), extraDeduct: num(f.ed.value), extraNd: num(f.en.value), pph25Paid: f.pp.value === '' ? null : num(f.pp.value) } };
    try { await saveCompany({ ...DB.company, taxPlan: tp }); toast('Asumsi disimpan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-wb-cfg]', (x, e, { A }) => A(openWhistleCfg)],
  ['[data-wb]', (x, e) => { e.preventDefault(); openWhistle(x.dataset.wb); }],
);
document.addEventListener('submit', e => {
  const f = e.target; if (!f.matches?.('[data-tp-sim]')) return; e.preventDefault();
  const p = new URLSearchParams(); for (const k of ['ei', 'ed', 'en']) p.set(k, f[k].value || '0'); if (f.pp.value !== '') p.set('pp', f.pp.value);
  location.hash = '#/tax-plan?' + p.toString();
});
