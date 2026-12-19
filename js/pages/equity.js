'use strict';
/* =========================================================
   Batch AJ — Ekuitas & korporasi
   1. Daftar pemegang saham, penerbitan & pengalihan saham, laporan perubahan ekuitas
   2. Dividen: pengumuman (RUPS), alokasi per pemegang saham, PPh atas dividen, pembayaran & daftar bukti potong
   3. Rasio utang terhadap modal / thin capitalization (PMK 169/2015, DER 4:1)
   4. Portofolio investasi: saham, obligasi, reksa dana — beli/jual (rata-rata), nilai wajar, pendapatan dividen/kupon
   ========================================================= */
SYS_ACCOUNTS.push(
  ['a1250', '1-1250', 'Investasi Efek', 'oca', 'invest'],
  ['a1255', '1-1255', 'Penyesuaian Nilai Wajar Investasi', 'oca', 'invest_fv'],
  ['a2235', '2-2235', 'Utang PPh 26', 'ocl', 'pph26'],
  ['a2340', '2-2340', 'Utang Dividen', 'ocl', 'div_payable'],
  ['a3050', '3-3050', 'Tambahan Modal Disetor', 'equity', 'share_prem'],
  ['a3600', '3-3600', 'Penghasilan Komprehensif Lain — Nilai Wajar Investasi', 'equity', 'oci_fv'],
  ['a7330', '7-7330', 'Laba (Rugi) Investasi Efek', 'oi', 'inv_gain'],
  ['a7340', '7-7340', 'Pendapatan Dividen & Bunga Investasi', 'oi', 'inv_income'],
);
const eqPct = v => _nf.format(Math.round(v * 100) / 100) + '%';

/* ---------------------------------------------------------
   1. Pemegang saham
   --------------------------------------------------------- */
const SH_KIND = { person: 'Orang pribadi dalam negeri', corp: 'Badan dalam negeri', foreign: 'Subjek pajak luar negeri' };
const shareCfg = () => ({ par: 1000000, authorized: 0, ...(DB.company.shares || {}) });
function holdings(asOf = todayISO()) {
  const h = {}; for (const m of DB.shareMoves) if (m.date <= asOf) h[m.holderId] = (h[m.holderId] || 0) + num(m.shares);
  const total = sum(Object.values(h), v => v);
  return { by: h, total, pct: id => total ? (h[id] || 0) / total * 100 : 0 };
}
/* Penerbitan saham: kas masuk, modal disetor sebesar nilai nominal, kelebihan ke tambahan modal disetor */
function shareIssueOps(holderId, date, shares, price, bankAcct, alloc = numberAllocator()) {
  const par = num(shareCfg().par), nom = round2(shares * par), amt = round2(shares * price), prem = round2(amt - nom), h = byId('shareholders', holderId);
  const j = { id: uid(), number: alloc('journal'), date, memo: `Setoran modal ${h?.name || ''} — ${_nf.format(shares)} saham`, shareIssue: holderId, created: new Date().toISOString(),
    lines: [{ acct: bankAcct, debit: amt, credit: 0, desc: 'Setoran modal ' + (h?.name || '') }, { acct: sysAcct('capital').id, debit: 0, credit: nom, desc: 'Modal disetor (nominal)' },
      ...(prem ? [{ acct: sysAcct('share_prem').id, debit: prem < 0 ? -prem : 0, credit: prem > 0 ? prem : 0, desc: 'Agio saham' }] : [])] };
  return [{ coll: 'journals', data: j }, { coll: 'shareMoves', data: { id: uid(), date, holderId, shares, kind: 'issue', price, journalId: j.id } }];
}
/* Ekuitas total = akun ekuitas + laba/rugi kumulatif yang belum ditutup */
function equityTotal(asOf) {
  const B = balancesMap(null, asOf);
  return round2(sum(DB.accounts.filter(a => a.type === 'equity'), a => B[a.id] || 0) + plSummary(null, asOf).net);
}
function equityStatement(year) {
  const from = `${year}-01-01`, to = `${year}-12-31`, prevEnd = `${year - 1}-12-31`;
  const B0 = balancesMap(null, prevEnd), B1 = balancesMap(null, to), P0 = plSummary(null, prevEnd).net, P = plSummary(from, to).net;
  const S = k => sysAcct(k)?.id;
  const cap = id => id ? [B0[id] || 0, B1[id] || 0] : [0, 0];
  const capital = [cap(S('capital')), cap(S('share_prem'))].reduce((a, b) => [a[0] + b[0], a[1] + b[1]], [0, 0]), oci = cap(S('oci_fv'));
  const other = DB.accounts.filter(a => a.type === 'equity' && ![S('capital'), S('share_prem'), S('oci_fv'), S('retained')].includes(a.id));
  const otherV = [sum(other, a => B0[a.id] || 0), sum(other, a => B1[a.id] || 0)];
  const re0 = round2((B0[S('retained')] || 0) + P0), divs = round2(sum(DB.dividends.filter(d => d.declDate >= from && d.declDate <= to), d => num(d.total)));
  const issued = round2(capital[1] - capital[0]);
  const re1 = round2((B1[S('retained')] || 0) + P0 + P);
  return { capital, oci, other: otherV, re0, re1, profit: round2(P), divs, issued, total0: round2(capital[0] + oci[0] + otherV[0] + re0), total1: round2(capital[1] + oci[1] + otherV[1] + re1) };
}

/* ---------------------------------------------------------
   2. Dividen
   --------------------------------------------------------- */
/* Tarif PPh dividen: OP dalam negeri 10% final (0% bila diinvestasikan kembali di Indonesia), badan dalam negeri dikecualikan, luar negeri PPh 26 20% atau tarif P3B */
const divTaxOf = h => h.kind === 'corp' ? { rate: 0, kind: '' } : h.kind === 'foreign' ? { rate: num(h.treaty) && h.skd ? num(h.treaty) : 20, kind: 'pph26' } : { rate: h.reinvest ? 0 : 10, kind: 'pph42' };
function divAllocate(total, recordDate) {
  const H = holdings(recordDate), ids = Object.keys(H.by).filter(id => H.by[id] > 0); let acc = 0;
  return ids.map((id, i) => {
    const h = byId('shareholders', id) || { id, name: '?', kind: 'person' }, gross = i === ids.length - 1 ? round2(total - acc) : Math.round(total * H.by[id] / H.total); acc += gross;
    const t = divTaxOf(h), tax = Math.round(gross * t.rate / 100);
    return { holderId: id, shares: H.by[id], pct: H.pct(id), gross, rate: t.rate, taxKind: t.kind, tax, net: round2(gross - tax) };
  });
}
function divDeclareJournal(d, alloc = numberAllocator()) {
  return { id: uid(), number: alloc('journal'), date: d.declDate, memo: `Pengumuman dividen ${d.number} (RUPS ${fmtDate(d.declDate)})`, dividendId: d.id, created: new Date().toISOString(),
    lines: [{ acct: sysAcct('retained').id, debit: num(d.total), credit: 0, desc: 'Dividen dari saldo laba' }, { acct: sysAcct('div_payable').id, debit: 0, credit: num(d.total), desc: 'Utang dividen' }] };
}
function divPayJournal(d, date, bankAcct, alloc = numberAllocator()) {
  const A = d.alloc, net = round2(sum(A, a => a.net)), t42 = round2(sum(A.filter(a => a.taxKind === 'pph42'), a => a.tax)), t26 = round2(sum(A.filter(a => a.taxKind === 'pph26'), a => a.tax));
  return { id: uid(), number: alloc('journal'), date, memo: `Pembayaran dividen ${d.number}`, dividendPay: d.id, created: new Date().toISOString(),
    lines: [{ acct: sysAcct('div_payable').id, debit: num(d.total), credit: 0, desc: 'Pelunasan utang dividen' }, { acct: bankAcct, debit: 0, credit: net, desc: 'Dividen dibayar (neto)' },
      ...(t42 ? [{ acct: sysAcct('pph42').id, debit: 0, credit: t42, desc: 'PPh final dividen orang pribadi' }] : []), ...(t26 ? [{ acct: sysAcct('pph26').id, debit: 0, credit: t26, desc: 'PPh 26 dividen' }] : [])].filter(l => l.debit || l.credit) };
}
const divNo = () => 'DIV-' + (DB.dividends.length + 1001);
function pageEquity(params) {
  const v = ['holders', 'div', 'stmt'].includes(params.v) ? params.v : 'holders', w = can('write'), admin = can('admin'), c = shareCfg(), H = holdings();
  const seg = `<nav class="seg">${[['holders', 'Pemegang saham'], ['div', 'Dividen'], ['stmt', 'Perubahan ekuitas']].map(([k, l]) => `<a href="#/equity?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  const head = pageHead('Ekuitas & Pemegang Saham', '', 'Daftar pemegang saham dan kepemilikan, setoran modal, pembagian dividen beserta PPh-nya, dan laporan perubahan ekuitas.') + tabs(ACCT_TABS, '#/equity') + seg;
  const kpi = `<div class="kpis row"><div class="kpi"><span>Pemegang saham</span><b>${Object.values(H.by).filter(x => x > 0).length}</b></div><div class="kpi"><span>Saham beredar</span><b>${_nf.format(H.total)}</b></div><div class="kpi"><span>Nilai nominal / saham</span><b>${money(num(c.par))}</b></div><div class="kpi"><span>Ekuitas</span><b>${money(equityTotal(todayISO()))}</b></div></div>`;
  if (v === 'div') {
    const L = DB.dividends.slice().sort((a, b) => b.declDate.localeCompare(a.declDate)), yr = params.y || todayISO().slice(0, 4);
    const bp = DB.dividends.filter(d => d.paidDate && d.paidDate.slice(0, 4) === yr).flatMap(d => d.alloc.filter(a => a.tax > 0).map(a => ({ d, a, h: byId('shareholders', a.holderId) || {} })));
    return head + kpi + `<div class="filters">${w ? `<button class="btn primary" data-div>${icon('plus', 16)} Umumkan dividen</button>` : ''}</div>` +
      dataTable([{ h: 'No.', f: d => `<b>${esc(d.number)}</b><div class="muted small">${esc(d.note || '')}</div>` }, { h: 'RUPS', f: d => fmtDate(d.declDate) }, { h: 'Tgl. pencatatan', f: d => fmtDate(d.recordDate) }, { h: 'Dividen bruto', cls: 'num', f: d => money(num(d.total)) },
        { h: 'Per saham', cls: 'num', f: d => money(num(d.total) / (sum(d.alloc, a => a.shares) || 1)) }, { h: 'PPh dipotong', cls: 'num', f: d => money(sum(d.alloc, a => a.tax)) }, { h: 'Dibayar', f: d => d.paidDate ? fmtDate(d.paidDate) : '<span class="pill st-partial">Belum dibayar</span>' },
        { h: '', cls: 'right', f: d => `<button class="btn sm link" data-div-view="${d.id}">Rincian</button>${w && !d.paidDate ? `<button class="btn sm link" data-div-pay="${d.id}">Bayar</button>` : ''}` }], L, { empty: 'Belum ada dividen.' }) +
      `<div class="card"><h3>Bukti potong PPh atas dividen ${yr}</h3>` + dataTable([{ h: 'Dividen', f: x => esc(x.d.number) }, { h: 'Dibayar', f: x => fmtDate(x.d.paidDate) }, { h: 'Penerima', f: x => `${esc(x.h.name || '')}<div class="muted small">${esc(x.h.npwp || x.h.tin || '')}${x.h.country ? ' · ' + esc(x.h.country) : ''}</div>` },
        { h: 'Jenis', f: x => x.a.taxKind === 'pph26' ? 'PPh 26' : 'PPh 4(2) final' }, { h: 'Bruto', cls: 'num', f: x => money(x.a.gross) }, { h: 'Tarif', cls: 'num', f: x => x.a.rate + '%' }, { h: 'PPh', cls: 'num', f: x => money(x.a.tax) }], bp, { empty: 'Tidak ada PPh dividen yang dipotong.' }) +
      `${bp.length ? `<button class="btn sm" data-div-bupot="${yr}">${icon('download', 14)} Ekspor daftar (xlsx)</button>` : ''}</div>
      <p class="muted small">Dividen untuk wajib pajak badan dalam negeri dikecualikan dari objek PPh. Dividen untuk orang pribadi dalam negeri dikenai PPh final 10% kecuali diinvestasikan kembali di Indonesia dalam jangka waktu tertentu (UU HPP; penerima wajib melaporkan realisasinya). PPh 26 20% untuk penerima luar negeri dapat diturunkan sesuai P3B bila ada SKD/DGT yang berlaku. PPh disetor paling lambat tanggal 15 bulan berikutnya.</p>`;
  }
  if (v === 'stmt') {
    const y = +(params.y || todayISO().slice(0, 4)), E = equityStatement(y);
    const row = (l, a, b, c, d, e) => `<tr><td>${l}</td>${[a, b, c, d, e].map(x => `<td class="num">${x == null ? '' : money(x)}</td>`).join('')}</tr>`;
    return head + `<div class="filters"><select class="input" data-eq-y>${[0, 1, 2].map(i => +todayISO().slice(0, 4) - i).map(x => `<option ${x === y ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
      <div class="card"><h3>Laporan perubahan ekuitas ${y}</h3><table class="rpt"><thead><tr><th></th><th class="num">Modal disetor</th><th class="num">Saldo laba</th><th class="num">Penghasilan kompr. lain</th><th class="num">Lainnya</th><th class="num">Jumlah</th></tr></thead><tbody>
      ${row('Saldo 1 Januari ' + y, E.capital[0], E.re0, E.oci[0], E.other[0], E.total0)}
      ${row('Setoran modal', E.issued, null, null, null, E.issued)}${row('Laba (rugi) tahun berjalan', null, E.profit, null, null, E.profit)}
      ${row('Penghasilan komprehensif lain', null, null, round2(E.oci[1] - E.oci[0]), null, round2(E.oci[1] - E.oci[0]))}${row('Dividen', null, -E.divs, null, null, -E.divs)}
      ${row('Mutasi lain', null, round2(E.re1 - E.re0 - E.profit + E.divs), null, round2(E.other[1] - E.other[0]), round2(E.re1 - E.re0 - E.profit + E.divs + E.other[1] - E.other[0]))}
      <tr class="total"><td>Saldo 31 Desember ${y}</td>${[E.capital[1], E.re1, E.oci[1], E.other[1], E.total1].map(x => `<td class="num">${money(x)}</td>`).join('')}</tr></tbody></table></div>`;
  }
  const L = DB.shareholders.map(h => ({ h, sh: H.by[h.id] || 0, pct: H.pct(h.id), paid: sum(DB.shareMoves.filter(m => m.holderId === h.id && m.kind === 'issue'), m => num(m.shares) * num(m.price)) })).sort((a, b) => b.sh - a.sh);
  return head + kpi + `<div class="filters">${w ? `<button class="btn primary" data-sh>${icon('plus', 16)} Pemegang saham</button><button class="btn" data-sh-issue>Setoran modal / terbitkan saham</button><button class="btn" data-sh-transfer>Pengalihan saham</button>` : ''}${admin ? `<button class="btn ghost" data-sh-cfg>${icon('gear', 16)} Nilai nominal</button>` : ''}</div>` +
    dataTable([{ h: 'Nama', f: x => `<a href="#" data-sh="${x.h.id}"><b>${esc(x.h.name)}</b></a><div class="muted small">${esc(SH_KIND[x.h.kind] || '')}${x.h.country ? ' · ' + esc(x.h.country) : ''}</div>` }, { h: 'NPWP / TIN', f: x => esc(x.h.npwp || x.h.tin || '') },
      { h: 'Saham', cls: 'num', f: x => _nf.format(x.sh) }, { h: 'Kepemilikan', cls: 'num', f: x => `${eqPct(x.pct)}<div class="ag-bar"><i style="width:${Math.min(100, x.pct)}%;background:var(--brand)"></i></div>` }, { h: 'Nilai nominal', cls: 'num', f: x => money(x.sh * num(c.par)) }, { h: 'Setoran', cls: 'num', f: x => money(x.paid) },
      { h: 'PPh dividen', f: x => { const t = divTaxOf(x.h); return t.rate ? `${t.kind === 'pph26' ? 'PPh 26' : 'Final'} ${t.rate}%` : '<span class="muted small">dikecualikan</span>'; } }], L, { empty: 'Belum ada pemegang saham.' }) +
    `<div class="card"><h3>Riwayat saham</h3>` + dataTable([{ h: 'Tanggal', f: m => fmtDate(m.date) }, { h: 'Pemegang saham', f: m => esc(byId('shareholders', m.holderId)?.name || '?') }, { h: 'Jenis', f: m => ({ issue: 'Penerbitan', transfer: 'Pengalihan' })[m.kind] || m.kind }, { h: 'Saham', cls: 'num', f: m => (num(m.shares) > 0 ? '+' : '') + _nf.format(num(m.shares)) }, { h: 'Harga', cls: 'num', f: m => m.price ? money(num(m.price)) : '' }],
      DB.shareMoves.slice().sort((a, b) => b.date.localeCompare(a.date)), { empty: 'Belum ada.' }) + `</div><p class="muted small">Perubahan pemegang saham dan modal PT perlu akta notaris dan persetujuan/pemberitahuan Kemenkumham (AHU). Pengalihan saham antarpemegang tidak dicatat di buku besar perusahaan.</p>`;
}
function openShareholder(id) {
  const h = id ? structuredClone(byId('shareholders', id)) : { name: '', kind: 'person', npwp: '', country: '', treaty: '', skd: false, reinvest: false };
  const m = openModal({ title: id ? h.name : 'Pemegang saham baru', body: `<form data-shf onsubmit="return false"><div class="grid g2">
    ${field('Nama *', `<input class="input" name="name" value="${esc(h.name)}">`)}${field('Jenis', `<select class="input" name="kind">${Object.entries(SH_KIND).map(([k, l]) => `<option value="${k}" ${k === h.kind ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
    ${field('NPWP / NIK', `<input class="input" name="npwp" value="${esc(h.npwp || '')}">`)}${field('Negara (luar negeri)', `<input class="input" name="country" value="${esc(h.country || '')}">`)}
    ${field('TIN luar negeri', `<input class="input" name="tin" value="${esc(h.tin || '')}">`)}${field('Tarif P3B dividen (%)', `<input class="input num" type="number" step="any" name="treaty" value="${h.treaty || ''}">`)}</div>
    <label class="check"><input type="checkbox" name="skd" ${h.skd ? 'checked' : ''}> SKD/DGT berlaku (syarat tarif P3B)</label><label class="check"><input type="checkbox" name="reinvest" ${h.reinvest ? 'checked' : ''}> Orang pribadi: dividen diinvestasikan kembali di Indonesia (dikecualikan dari PPh)</label>
    ${field('Alamat', `<input class="input" name="address" value="${esc(h.address || '')}">`)}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-shf]', m.el);
  $('[data-ok]', m.el).onclick = async () => {
    if (!f.name.value.trim()) return toast('Isi nama', 'err');
    const v = { ...h, id: id || uid(), name: f.name.value.trim(), kind: f.kind.value, npwp: f.npwp.value.trim(), country: f.country.value.trim(), tin: f.tin.value.trim(), treaty: num(f.treaty.value), skd: f.skd.checked, reinvest: f.reinvest.checked, address: f.address.value.trim() };
    try { await commitBatch([{ coll: 'shareholders', data: v }], 'Pemegang saham ' + v.name); m.close(); toast('Pemegang saham disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openShareIssue() {
  if (!DB.shareholders.length) return toast('Tambahkan pemegang saham dulu', 'err');
  const c = shareCfg();
  const m = openModal({ title: 'Setoran modal / penerbitan saham', body: `<form data-si onsubmit="return false"><div class="grid g2">${field('Pemegang saham', `<select class="input" name="holder">${options(DB.shareholders, '')}</select>`)}${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}
    ${field('Jumlah saham', '<input class="input num" type="number" name="shares">')}${field('Harga per saham', `<input class="input num" type="number" step="any" name="price" value="${num(c.par)}">`)}${field('Diterima di', acctSel('acct', firstBank(), a => a.type === 'bank'))}</div><p class="muted small" data-si-sum></p></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Catat</button>' });
  const f = $('[data-si]', m.el), sm = () => { const n = num(f.shares.value), p = num(f.price.value); $('[data-si-sum]', f).textContent = n ? `Setoran ${money(n * p)} · modal disetor ${money(n * num(c.par))} · agio ${money(n * (p - num(c.par)))}` : ''; };
  f.addEventListener('input', sm);
  $('[data-ok]', m.el).onclick = async () => {
    const n = Math.floor(num(f.shares.value)); if (!(n > 0)) return toast('Isi jumlah saham', 'err'); if (!await closeGuard([f.date.value])) return;
    try { await commitBatch(shareIssueOps(f.holder.value, f.date.value, n, num(f.price.value), f.acct.value), 'Setoran modal'); m.close(); toast('Setoran modal dicatat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openShareTransfer() {
  const H = holdings(), from = DB.shareholders.filter(h => H.by[h.id] > 0);
  if (!from.length || DB.shareholders.length < 2) return toast('Perlu minimal dua pemegang saham dan saham beredar', 'err');
  const m = openModal({ title: 'Pengalihan saham', body: `<form data-st onsubmit="return false"><div class="grid g2">${field('Dari', `<select class="input" name="from">${from.map(h => `<option value="${h.id}">${esc(h.name)} (${_nf.format(H.by[h.id])})</option>`).join('')}</select>`)}${field('Kepada', `<select class="input" name="to">${options(DB.shareholders, '')}</select>`)}
    ${field('Jumlah saham', '<input class="input num" type="number" name="shares">')}${field('Tanggal akta', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Harga pengalihan / saham (info)', '<input class="input num" type="number" step="any" name="price">')}</div></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Catat</button>' });
  $('[data-ok]', m.el).onclick = async () => {
    const f = $('[data-st]', m.el), n = Math.floor(num(f.shares.value));
    if (f.from.value === f.to.value) return toast('Pihak pengalih dan penerima sama', 'err'); if (!(n > 0) || n > (holdings(f.date.value).by[f.from.value] || 0)) return toast('Jumlah saham melebihi kepemilikan', 'err');
    const ref = uid(), p = num(f.price.value);
    try { await commitBatch([{ coll: 'shareMoves', data: { id: uid(), date: f.date.value, holderId: f.from.value, shares: -n, kind: 'transfer', price: p, ref } }, { coll: 'shareMoves', data: { id: uid(), date: f.date.value, holderId: f.to.value, shares: n, kind: 'transfer', price: p, ref } }], 'Pengalihan saham'); m.close(); toast('Pengalihan dicatat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openDividend() {
  const H = holdings(); if (!H.total) return toast('Belum ada saham beredar', 'err');
  const m = openModal({ title: 'Umumkan dividen', size: 'lg', body: `<form data-dv onsubmit="return false"><div class="grid g3">${field('Tanggal RUPS / pengumuman', `<input class="input" type="date" name="decl" value="${todayISO()}">`)}${field('Tanggal pencatatan (daftar pemegang saham)', `<input class="input" type="date" name="rec" value="${todayISO()}">`)}${field('Jumlah dividen bruto', '<input class="input num" type="number" step="any" name="total">')}</div>
    ${field('Keterangan', '<input class="input" name="note" placeholder="Dividen tunai tahun buku …">')}<div data-dv-tbl></div><p class="muted small">Saldo laba (termasuk laba tahun berjalan): <b>${money(equityTotal(todayISO()) - sum(DB.accounts.filter(a => ['capital', 'share_prem'].includes(a.sys)), a => balancesMap()[a.id] || 0))}</b>. Dividen hanya dapat dibagikan bila saldo laba positif (UU PT Pasal 71).</p></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Umumkan & bukukan</button>' });
  const f = $('[data-dv]', m.el);
  const draw = () => { const A = num(f.total.value) ? divAllocate(num(f.total.value), f.rec.value) : []; $('[data-dv-tbl]', f).innerHTML = A.length ? dataTable([{ h: 'Pemegang saham', f: a => esc(byId('shareholders', a.holderId)?.name || '?') }, { h: '%', cls: 'num', f: a => eqPct(a.pct) }, { h: 'Bruto', cls: 'num', f: a => money(a.gross) }, { h: 'PPh', cls: 'num', f: a => a.tax ? `${money(a.tax)} <span class="muted small">(${a.rate}%)</span>` : '—' }, { h: 'Neto', cls: 'num', f: a => money(a.net) }], A) : ''; return A; };
  f.addEventListener('input', draw);
  $('[data-ok]', m.el).onclick = async () => {
    const A = draw(); if (!A.length) return toast('Isi jumlah dividen', 'err'); if (!await closeGuard([f.decl.value])) return;
    const d = { id: uid(), number: divNo(), declDate: f.decl.value, recordDate: f.rec.value, total: num(f.total.value), note: f.note.value.trim(), alloc: A }, j = divDeclareJournal(d); d.declJournalId = j.id;
    try { await commitBatch([{ coll: 'dividends', data: d }, { coll: 'journals', data: j }], 'Dividen ' + d.number); m.close(); toast('Dividen diumumkan · ' + d.number); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openDivPay(id) {
  const d = byId('dividends', id);
  const m = openModal({ title: 'Bayar dividen ' + d.number, body: `<form data-dp onsubmit="return false"><div class="grid g2">${field('Tanggal bayar', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Dibayar dari', acctSel('acct', firstBank(), a => a.type === 'bank'))}</div>
    <p>Bruto ${money(num(d.total))} · PPh dipotong ${money(sum(d.alloc, a => a.tax))} · <b>dibayar ${money(sum(d.alloc, a => a.net))}</b></p></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Bayar</button>' });
  $('[data-ok]', m.el).onclick = async () => {
    const f = $('[data-dp]', m.el); if (!await closeGuard([f.date.value])) return;
    const j = divPayJournal(d, f.date.value, f.acct.value);
    try { await commitBatch([{ coll: 'journals', data: j }, { coll: 'dividends', data: { ...d, paidDate: f.date.value, payJournalId: j.id } }], 'Bayar dividen ' + d.number); m.close(); toast('Dividen dibayar'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openDivView(id) {
  const d = byId('dividends', id);
  openModal({ title: 'Dividen ' + d.number, body: `<p>RUPS ${fmtDate(d.declDate)} · pencatatan ${fmtDate(d.recordDate)}${d.paidDate ? ' · dibayar ' + fmtDate(d.paidDate) : ''}</p>` + dataTable([{ h: 'Pemegang saham', f: a => esc(byId('shareholders', a.holderId)?.name || '?') }, { h: 'Saham', cls: 'num', f: a => _nf.format(a.shares) }, { h: 'Bruto', cls: 'num', f: a => money(a.gross) }, { h: 'PPh', cls: 'num', f: a => a.tax ? `${money(a.tax)} (${a.rate}%)` : '—' }, { h: 'Neto', cls: 'num', f: a => money(a.net) }], d.alloc) +
    `<p>${d.declJournalId ? `Jurnal: <a href="#" data-open="journal" data-id="${d.declJournalId}">${esc(getTxn('journal', d.declJournalId)?.number || '')}</a>` : ''}${d.payJournalId ? ` · <a href="#" data-open="journal" data-id="${d.payJournalId}">${esc(getTxn('journal', d.payJournalId)?.number || '')}</a>` : ''}</p>`, footer: '<button class="btn primary" data-close>Tutup</button>' });
}

/* ---------------------------------------------------------
   3. Thin capitalization (PMK 169/2015)
   --------------------------------------------------------- */
const tcCfg = () => {
  const c = DB.company.thincap || {};
  return { exempt: !!c.exempt, debt: c.debt || DB.accounts.filter(a => ['ltl', 'ocl'].includes(a.type) && /pinjaman|utang bank|kredit|loan|obligasi|liabilitas sewa/i.test(a.name)).map(a => a.id),
    interest: c.interest || DB.accounts.filter(a => ['expense', 'oe'].includes(a.type) && /bunga|interest/i.test(a.name) && !/pajak/i.test(a.name)).map(a => a.id) };
};
/* DER = rata-rata saldo utang berbunga akhir bulan ÷ rata-rata ekuitas akhir bulan. Biaya bunga yang boleh dikurangkan = bunga × (4 × ekuitas ÷ utang) */
function thinCap(year) {
  const c = tcCfg(), months = Array.from({ length: 12 }, (_, i) => monthEnd(`${year}-${String(i + 1).padStart(2, '0')}-01`));
  const rows = months.map(d => { const B = balancesMap(null, d); return { d, debt: round2(sum(c.debt, id => B[id] || 0)), equity: equityTotal(d) }; });
  const avgDebt = round2(sum(rows, r => r.debt) / 12), avgEq = round2(sum(rows, r => r.equity) / 12);
  const P = balancesMap(`${year}-01-01`, `${year}-12-31`), interest = round2(sum(c.interest, id => P[id] || 0));
  const der = avgEq > 0 ? avgDebt / avgEq : Infinity;
  const allowed = c.exempt ? interest : avgEq <= 0 ? 0 : der <= 4 ? interest : round2(interest * 4 * avgEq / avgDebt);
  return { rows, avgDebt, avgEq, der, interest, allowed, nd: round2(interest - allowed), exempt: c.exempt };
}
function thinCapView(params, head) {
  const year = +(params.y || todayISO().slice(0, 4)), T = thinCap(year), admin = can('admin'), c = tcCfg();
  return head + twYearSel(year, 'thincap', `${admin ? `<button type="button" class="btn" data-tc-cfg>${icon('gear', 16)} Akun utang & bunga</button>` : ''}${can('write') && T.nd > 0.5 ? `<button type="button" class="btn primary" data-tc-fisc="${year}">Masukkan ke koreksi fiskal</button>` : ''}`) +
    `<div class="kpis row"><div class="kpi"><span>Rata-rata utang berbunga</span><b>${money(T.avgDebt)}</b></div><div class="kpi"><span>Rata-rata ekuitas</span><b>${money(T.avgEq)}</b></div><div class="kpi ${T.der > 4 ? 'warn' : ''}"><span>DER</span><b>${isFinite(T.der) ? _nf.format(Math.round(T.der * 100) / 100) + ' : 1' : 'ekuitas ≤ 0'}</b></div>
      <div class="kpi"><span>Biaya bunga</span><b>${money(T.interest)}</b></div><div class="kpi ${T.nd > 0.5 ? 'warn' : ''}"><span>Tidak dapat dikurangkan</span><b>${money(T.nd)}</b></div></div>
    ${T.exempt ? '<div class="card">Perusahaan ditandai dikecualikan dari ketentuan DER (bank, lembaga pembiayaan, asuransi, pertambangan/migas dengan kontrak, infrastruktur, dll.).</div>' : ''}
    <div class="card"><h3>Saldo akhir bulan</h3><table class="rpt"><thead><tr><th>Bulan</th><th class="num">Utang berbunga</th><th class="num">Ekuitas</th><th class="num">DER</th></tr></thead><tbody>${T.rows.map(r => `<tr><td>${periodName(r.d.slice(0, 7))}</td><td class="num">${money(r.debt)}</td><td class="num">${money(r.equity)}</td><td class="num">${r.equity > 0 ? _nf.format(Math.round(r.debt / r.equity * 100) / 100) : '—'}</td></tr>`).join('')}</tbody></table></div>
    <p class="muted small">Akun utang: ${c.debt.map(id => esc(byId('accounts', id)?.name || '?')).join(', ') || '—'}. Akun bunga: ${c.interest.map(id => esc(byId('accounts', id)?.name || '?')).join(', ') || '—'}. Bila ekuitas nol atau negatif, seluruh biaya bunga tidak dapat dikurangkan. Utang kepada pihak berelasi juga wajib dilaporkan dalam lampiran SPT Tahunan.</p>`;
}
function openTcCfg() {
  const c = tcCfg(), L = DB.accounts.filter(a => ['ocl', 'ltl', 'ap'].includes(a.type)), I = DB.accounts.filter(a => ['expense', 'oe', 'cogs'].includes(a.type));
  const m = openModal({ title: 'Thin capitalization', size: 'lg', body: `<form data-tc onsubmit="return false"><label class="check"><input type="checkbox" name="exempt" ${c.exempt ? 'checked' : ''}> Perusahaan dikecualikan dari ketentuan DER</label>
    <div class="grid g2">${field('Akun utang berbunga', `<select class="input" name="debt" multiple size="10">${L.map(a => `<option value="${a.id}" ${c.debt.includes(a.id) ? 'selected' : ''}>${esc(a.code + ' ' + a.name)}</option>`).join('')}</select>`)}${field('Akun biaya bunga', `<select class="input" name="interest" multiple size="10">${I.map(a => `<option value="${a.id}" ${c.interest.includes(a.id) ? 'selected' : ''}>${esc(a.code + ' ' + a.name)}</option>`).join('')}</select>`)}</div></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-tc]', m.el); try { await saveCompany({ ...DB.company, thincap: { exempt: f.exempt.checked, debt: [...f.debt.selectedOptions].map(o => o.value), interest: [...f.interest.selectedOptions].map(o => o.value) } }); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}
async function tcToFiscal(year) {
  const T = thinCap(year), tag = '[Thin cap] ', man = { ...((DB.company.fiscalManual || {})[year] || {}) };
  man.items = [...(man.items || []).filter(x => !String(x.desc).startsWith(tag)), ...(T.nd > 0.5 ? [{ desc: tag + 'Biaya bunga melebihi DER 4:1', amount: T.nd }] : [])];
  await saveCompany({ ...DB.company, fiscalManual: { ...(DB.company.fiscalManual || {}), [year]: man } }); toast('Koreksi fiskal diperbarui'); refresh();
}

/* ---------------------------------------------------------
   4. Portofolio investasi
   --------------------------------------------------------- */
const INV_KIND = { stock: 'Saham', bond: 'Obligasi / sukuk', fund: 'Reksa dana', other: 'Lainnya' };
const INV_CLASS = { fvpl: 'Nilai wajar melalui laba rugi', fvoci: 'Nilai wajar melalui penghasilan komprehensif lain', ac: 'Biaya perolehan diamortisasi (dimiliki hingga jatuh tempo)' };
/* Posisi per efek dari transaksi beli/jual (metode rata-rata) dan jurnal penyesuaian nilai wajar bertanda investId */
function invPosition(x, asOf = todayISO()) {
  let qty = 0, cost = 0, realized = 0;
  for (const t of (x.trades || []).filter(t => t.date <= asOf).sort((a, b) => a.date.localeCompare(b.date))) {
    if (t.type === 'buy') { qty += num(t.qty); cost += num(t.qty) * num(t.price) + num(t.fee); }
    else { const avg = qty ? cost / qty : 0, q = Math.min(num(t.qty), qty); realized += q * num(t.price) - num(t.fee) - avg * q; cost -= avg * q; qty -= q; }
  }
  const fvAdj = round2(sum(DB.journals.filter(j => j.date <= asOf), j => sum((j.lines || []).filter(l => l.investId === x.id && l.acct === sysAcct('invest_fv')?.id), l => num(l.debit) - num(l.credit))));
  const px = (x.prices || []).filter(p => p.date <= asOf).sort((a, b) => b.date.localeCompare(a.date))[0], mv = px ? round2(qty * num(px.price)) : null;
  return { qty: r4i(qty), cost: round2(cost), avg: qty ? cost / qty : 0, realized: round2(realized), fvAdj, carrying: round2(cost + fvAdj), price: px?.price, priceDate: px?.date, mv, unreal: mv == null ? null : round2(mv - cost) };
}
const r4i = v => Math.round(v * 10000) / 10000;
function invTradeJournal(x, t, bankAcct, alloc = numberAllocator()) {
  const now = new Date().toISOString(), base = { id: uid(), number: alloc('journal'), date: t.date, investId: x.id, created: now };
  if (t.type === 'buy') { const amt = round2(num(t.qty) * num(t.price) + num(t.fee)); return { ...base, memo: `Beli ${x.name} ${_nf.format(num(t.qty))} @ ${money(num(t.price))}`, lines: [{ acct: sysAcct('invest').id, debit: amt, credit: 0, desc: 'Beli ' + x.name, investId: x.id }, { acct: bankAcct, debit: 0, credit: amt, desc: 'Beli ' + x.name }] }; }
  const P = invPosition(x, t.date), q = Math.min(num(t.qty), P.qty), share = P.qty ? q / P.qty : 0, costOut = round2(P.cost * share), adjOut = round2(P.fvAdj * share), proceeds = round2(q * num(t.price) - num(t.fee)), gain = round2(proceeds - costOut - adjOut);
  const lines = [{ acct: bankAcct, debit: proceeds, credit: 0, desc: 'Jual ' + x.name }, { acct: sysAcct('invest').id, debit: 0, credit: costOut, desc: 'Biaya perolehan dijual', investId: x.id }];
  if (adjOut) lines.push({ acct: sysAcct('invest_fv').id, debit: adjOut < 0 ? -adjOut : 0, credit: adjOut > 0 ? adjOut : 0, desc: 'Penyesuaian nilai wajar dijual', investId: x.id });
  /* FVOCI: penghasilan komprehensif lain terkait direklasifikasi ke laba rugi saat dijual */
  if (x.cls === 'fvoci' && adjOut) lines.push({ acct: sysAcct('oci_fv').id, debit: adjOut > 0 ? adjOut : 0, credit: adjOut < 0 ? -adjOut : 0, desc: 'Reklasifikasi OCI', investId: x.id }, { acct: sysAcct('inv_gain').id, debit: adjOut < 0 ? -adjOut : 0, credit: adjOut > 0 ? adjOut : 0, desc: 'Reklasifikasi OCI ke laba rugi', investId: x.id });
  if (gain) lines.push({ acct: sysAcct('inv_gain').id, debit: gain < 0 ? -gain : 0, credit: gain > 0 ? gain : 0, desc: (gain > 0 ? 'Laba' : 'Rugi') + ' penjualan ' + x.name, investId: x.id });
  return { ...base, memo: `Jual ${x.name} ${_nf.format(q)} @ ${money(num(t.price))}`, lines };
}
/* Penyesuaian nilai wajar s.d. tanggal: selisih nilai pasar − (biaya + penyesuaian sebelumnya) */
function invRevalOps(asOf, alloc = numberAllocator()) {
  const ops = [];
  for (const x of DB.investments.filter(x => x.cls !== 'ac')) {
    const P = invPosition(x, asOf); if (P.mv == null || !P.qty) continue;
    const d = round2(P.mv - P.carrying); if (Math.abs(d) < 1) continue;
    const other = x.cls === 'fvoci' ? sysAcct('oci_fv').id : sysAcct('inv_gain').id;
    ops.push({ coll: 'journals', data: { id: uid(), number: alloc('journal'), date: asOf, memo: `Nilai wajar ${x.name} per ${fmtDate(asOf)} (${money(P.price)})`, investId: x.id, investReval: asOf, created: new Date().toISOString(),
      lines: [{ acct: sysAcct('invest_fv').id, debit: d > 0 ? d : 0, credit: d < 0 ? -d : 0, desc: 'Penyesuaian nilai wajar ' + x.name, investId: x.id }, { acct: other, debit: d < 0 ? -d : 0, credit: d > 0 ? d : 0, desc: (x.cls === 'fvoci' ? 'OCI ' : 'Laba (rugi) belum direalisasi ') + x.name, investId: x.id }] } });
  }
  return ops;
}
function pageInvestments(params) {
  const w = can('write'), asOf = todayISO(), L = DB.investments.map(x => ({ x, p: invPosition(x, asOf) })), yr = asOf.slice(0, 4);
  const inc = sum(DB.journals.filter(j => j.investIncome && j.date.slice(0, 4) === yr), j => sum(j.lines.filter(l => l.acct === sysAcct('inv_income')?.id), l => num(l.credit)));
  const unpostedReval = L.some(r => r.x.cls !== 'ac' && r.p.mv != null && Math.abs(r.p.mv - r.p.carrying) >= 1);
  return pageHead('Portofolio Investasi', `${w ? `<button class="btn primary" data-inv>${icon('plus', 16)} Efek baru</button>${unpostedReval ? `<button class="btn" data-inv-reval="${asOf}">Bukukan nilai wajar per hari ini</button>` : ''}` : ''}`, 'Saham, obligasi, dan reksa dana: transaksi beli/jual dengan biaya rata-rata, harga pasar, penyesuaian nilai wajar, serta pendapatan dividen dan kupon.') + tabs(ACCT_TABS, '#/investments') +
    `<div class="kpis row"><div class="kpi"><span>Biaya perolehan</span><b>${money(sum(L, r => r.p.cost))}</b></div><div class="kpi"><span>Nilai pasar</span><b>${money(sum(L, r => r.p.mv ?? r.p.carrying))}</b></div><div class="kpi"><span>Laba (rugi) belum direalisasi</span><b class="${sum(L, r => r.p.unreal || 0) < 0 ? 'neg' : 'pos'}">${money(sum(L, r => r.p.unreal || 0))}</b></div>
      <div class="kpi"><span>Laba (rugi) direalisasi</span><b>${money(sum(L, r => r.p.realized))}</b></div><div class="kpi"><span>Dividen & kupon ${yr}</span><b>${money(inc)}</b></div></div>` +
    dataTable([{ h: 'Efek', f: r => `<b>${esc(r.x.name)}</b><div class="muted small">${esc(INV_KIND[r.x.kind] || '')} · ${esc(r.x.code || '')}</div>` }, { h: 'Klasifikasi', f: r => `<span class="small">${esc(INV_CLASS[r.x.cls] || '')}</span>` }, { h: 'Jumlah', cls: 'num', f: r => _nf.format(r.p.qty) }, { h: 'Harga rata-rata', cls: 'num', f: r => money(r.p.avg) },
      { h: 'Harga pasar', cls: 'num', f: r => r.p.price != null ? `${money(num(r.p.price))}<div class="muted small">${fmtDate(r.p.priceDate)}</div>` : '—' }, { h: 'Nilai tercatat', cls: 'num', f: r => money(r.p.carrying) }, { h: 'Nilai pasar', cls: 'num', f: r => r.p.mv == null ? '—' : money(r.p.mv) },
      { h: 'Belum direalisasi', cls: 'num', f: r => r.p.unreal == null ? '—' : `<span class="${r.p.unreal < 0 ? 'neg' : 'pos'}">${money(r.p.unreal)}</span>` },
      { h: '', cls: 'right', f: r => w ? `<button class="btn sm link" data-inv-trade="${r.x.id}">Beli/jual</button><button class="btn sm link" data-inv-price="${r.x.id}">Harga</button><button class="btn sm link" data-inv-income="${r.x.id}">Dividen/kupon</button>` : '' }], L, { empty: 'Belum ada efek.' }) +
    `<p class="muted small">Dividen dari perusahaan dalam negeri yang diterima badan dalam negeri bukan objek PPh; bunga obligasi dikenai PPh final 10% (dipotong penerbit/kustodian); keuntungan penjualan saham di bursa dikenai PPh final 0,1% dari nilai transaksi (dipotong broker). Penyesuaian nilai wajar bukan objek pajak sampai direalisasi.</p>`;
}
function openInvestment(id) {
  const x = id ? structuredClone(byId('investments', id)) : { name: '', code: '', kind: 'stock', cls: 'fvpl', broker: '', trades: [], prices: [] };
  const m = openModal({ title: id ? x.name : 'Efek baru', body: `<form data-iv onsubmit="return false"><div class="grid g2">${field('Nama *', `<input class="input" name="name" value="${esc(x.name)}">`)}${field('Kode / ISIN', `<input class="input" name="code" value="${esc(x.code || '')}">`)}
    ${field('Jenis', `<select class="input" name="kind">${Object.entries(INV_KIND).map(([k, l]) => `<option value="${k}" ${k === x.kind ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}${field('Klasifikasi (PSAK 71)', `<select class="input" name="cls">${Object.entries(INV_CLASS).map(([k, l]) => `<option value="${k}" ${k === x.cls ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
    ${field('Broker / kustodian', `<input class="input" name="broker" value="${esc(x.broker || '')}">`)}${field('Kupon (% p.a., obligasi)', `<input class="input num" type="number" step="any" name="coupon" value="${x.coupon || ''}">`)}</div></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-iv]', m.el);
  $('[data-ok]', m.el).onclick = async () => {
    if (!f.name.value.trim()) return toast('Isi nama efek', 'err');
    try { await commitBatch([{ coll: 'investments', data: { ...x, id: id || uid(), name: f.name.value.trim(), code: f.code.value.trim(), kind: f.kind.value, cls: f.cls.value, broker: f.broker.value.trim(), coupon: num(f.coupon.value) } }], 'Efek'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openInvTrade(id) {
  const x = byId('investments', id), P = invPosition(x);
  const m = openModal({ title: 'Beli / jual · ' + x.name, body: `<form data-tr onsubmit="return false"><div class="grid g2">${field('Transaksi', '<select class="input" name="type"><option value="buy">Beli</option><option value="sell">Jual</option></select>')}${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}
    ${field('Jumlah (lembar/unit)', '<input class="input num" type="number" step="any" name="qty">')}${field('Harga per lembar/unit', '<input class="input num" type="number" step="any" name="price">')}${field('Biaya broker & pajak', '<input class="input num" type="number" step="any" name="fee">')}${field('Rekening', acctSel('acct', firstBank(), a => a.type === 'bank'))}</div>
    <p class="muted small">Posisi: ${_nf.format(P.qty)} @ ${money(P.avg)}.</p></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Catat</button>' });
  $('[data-ok]', m.el).onclick = async () => {
    const f = $('[data-tr]', m.el), t = { id: uid(), type: f.type.value, date: f.date.value, qty: num(f.qty.value), price: num(f.price.value), fee: num(f.fee.value) };
    if (!(t.qty > 0) || !(t.price > 0)) return toast('Isi jumlah dan harga', 'err'); if (t.type === 'sell' && t.qty > invPosition(x, t.date).qty + 1e-9) return toast('Jumlah melebihi posisi', 'err'); if (!await closeGuard([t.date])) return;
    const j = invTradeJournal(x, t, f.acct.value); t.journalId = j.id;
    try { await commitBatch([{ coll: 'journals', data: j }, { coll: 'investments', data: { ...x, trades: [...(x.trades || []), t] } }], (t.type === 'buy' ? 'Beli ' : 'Jual ') + x.name); m.close(); toast('Transaksi efek dicatat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openInvPrice(id) {
  const x = byId('investments', id);
  const m = openModal({ title: 'Harga pasar · ' + x.name, body: `<form data-pr onsubmit="return false"><div class="grid g2">${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Harga penutupan / NAB per unit', '<input class="input num" type="number" step="any" name="price">')}</div></form>` +
    dataTable([{ h: 'Tanggal', f: p => fmtDate(p.date) }, { h: 'Harga', cls: 'num', f: p => money(num(p.price)) }], (x.prices || []).slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 10), { empty: 'Belum ada harga.' }), footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => {
    const f = $('[data-pr]', m.el), p = num(f.price.value); if (!(p > 0)) return toast('Isi harga', 'err');
    try { await commitBatch([{ coll: 'investments', data: { ...x, prices: [...(x.prices || []).filter(q => q.date !== f.date.value), { date: f.date.value, price: p }] } }], 'Harga ' + x.name); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openInvIncome(id) {
  const x = byId('investments', id);
  const m = openModal({ title: 'Dividen / kupon · ' + x.name, body: `<form data-ic onsubmit="return false"><div class="grid g2">${field('Tanggal diterima', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Jumlah bruto', '<input class="input num" type="number" step="any" name="gross">')}
    ${field('PPh dipotong (final)', `<input class="input num" type="number" step="any" name="tax" value="">`)}${field('Diterima di', acctSel('acct', firstBank(), a => a.type === 'bank'))}</div><p class="muted small">PPh final yang dipotong (mis. 10% bunga obligasi) dicatat sebagai beban pajak final.</p></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Catat</button>' });
  const f = $('[data-ic]', m.el);
  f.gross.addEventListener('input', () => { if (x.kind === 'bond' && !f.tax.dataset.touched) f.tax.value = Math.round(num(f.gross.value) * 0.1); });
  f.tax.addEventListener('input', () => f.tax.dataset.touched = 1);
  $('[data-ok]', m.el).onclick = async () => {
    const g = num(f.gross.value), t = num(f.tax.value); if (!(g > 0)) return toast('Isi jumlah', 'err'); if (!await closeGuard([f.date.value])) return;
    const taxAcct = DB.accounts.find(a => a.sys === 'final_tax') || DB.accounts.find(a => ['expense', 'oe'].includes(a.type) && /pajak final|pph final/i.test(a.name)) || DB.accounts.find(a => a.sys === 'tax_cur');
    const j = { id: uid(), number: nextNumber('journal'), date: f.date.value, memo: `${x.kind === 'bond' ? 'Kupon' : 'Dividen'} ${x.name}`, investId: x.id, investIncome: true, created: new Date().toISOString(),
      lines: [{ acct: f.acct.value, debit: round2(g - t), credit: 0, desc: 'Diterima' }, ...(t ? [{ acct: taxAcct.id, debit: t, credit: 0, desc: 'PPh final dipotong' }] : []), { acct: sysAcct('inv_income').id, debit: 0, credit: g, desc: (x.kind === 'bond' ? 'Bunga ' : 'Dividen ') + x.name, investId: x.id }] };
    try { await commitBatch([{ coll: 'journals', data: j }], 'Pendapatan investasi'); bumpNumber('journal', j.number); m.close(); toast('Pendapatan investasi dicatat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

/* ---------------------------------------------------------
   Navigasi & klik
   --------------------------------------------------------- */
ACCT_TABS.push(['#/equity', 'Ekuitas'], ['#/investments', 'Investasi']);
TAX_VIEWS.push(['thincap', 'Thin cap (DER)']);
TAX_VIEW_FN.thincap = thinCapView;
Object.assign(FISCAL_SYS_DEFAULT, { inv_income: '', oci_fv: '' });
CLICK_EXT.push(
  ['[data-sh]', (x, e, { W }) => { e.preventDefault(); return W(() => openShareholder(x.dataset.sh || null)); }],
  ['[data-sh-issue]', (x, e, { W }) => W(() => openShareIssue())],
  ['[data-sh-transfer]', (x, e, { W }) => W(() => openShareTransfer())],
  ['[data-sh-cfg]', (x, e, { A }) => A(async () => {
    const c = shareCfg(), v = prompt('Nilai nominal per saham (Rp)', c.par); if (v == null) return;
    try { await saveCompany({ ...DB.company, shares: { ...c, par: num(v) } }); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  })],
  ['[data-div]', (x, e, { W }) => W(() => openDividend())],
  ['[data-div-pay]', (x, e, { W }) => W(() => openDivPay(x.dataset.divPay))],
  ['[data-div-view]', x => { openDivView(x.dataset.divView); return true; }],
  ['[data-div-bupot]', x => {
    const yr = x.dataset.divBupot, rows = [['Dividen', 'Tanggal bayar', 'Penerima', 'NPWP/TIN', 'Negara', 'Jenis PPh', 'Bruto', 'Tarif', 'PPh']];
    for (const d of DB.dividends.filter(d => d.paidDate && d.paidDate.slice(0, 4) === yr)) for (const a of d.alloc.filter(a => a.tax > 0)) { const h = byId('shareholders', a.holderId) || {}; rows.push([d.number, d.paidDate, h.name || '', h.npwp || h.tin || '', h.country || 'ID', a.taxKind === 'pph26' ? 'PPh 26' : 'PPh 4(2)', a.gross, a.rate, a.tax]); }
    downloadBlob(`bupot-dividen-${yr}.xlsx`, xlsxBlob([{ name: 'Dividen', rows }])); return true;
  }],
  ['[data-tc-cfg]', (x, e, { A }) => A(() => openTcCfg())],
  ['[data-tc-fisc]', (x, e, { W }) => W(() => tcToFiscal(+x.dataset.tcFisc))],
  ['[data-inv]', (x, e, { W }) => W(() => openInvestment(x.dataset.inv || null))],
  ['[data-inv-trade]', (x, e, { W }) => W(() => openInvTrade(x.dataset.invTrade))],
  ['[data-inv-price]', (x, e, { W }) => W(() => openInvPrice(x.dataset.invPrice))],
  ['[data-inv-income]', (x, e, { W }) => W(() => openInvIncome(x.dataset.invIncome))],
  ['[data-inv-reval]', (x, e, { W }) => W(async () => {
    const ops = invRevalOps(x.dataset.invReval); if (!ops.length) return toast('Tidak ada selisih nilai wajar', 'err'); if (!await closeGuard([x.dataset.invReval])) return;
    try { await commitBatch(ops, 'Nilai wajar investasi'); toast(`${ops.length} jurnal nilai wajar dibuat`); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  })],
);
document.addEventListener('change', e => { const t = e.target; if (t.matches?.('[data-eq-y]')) setQuery({ y: t.value }); });
