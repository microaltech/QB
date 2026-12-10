'use strict';
/* =========================================================
   Batch AM — Konstruksi & properti
   1. Kontraktor: RAB (nilai kontrak) + RAP (anggaran biaya) per item, opname progres, tagihan termin
      dengan potongan uang muka & retensi, PPh 4(2) final jasa konstruksi (PP 9/2022)
   2. Developer: unit/kavling, pemesanan & jadwal bayar (tunai bertahap / KPR), uang muka penjualan,
      serah terima (pengakuan pendapatan & HPP), PPh final pengalihan (PP 34/2016), simulasi BPHTB
   ========================================================= */
Object.assign(IND_MODS, {
  construct: ['Kontraktor', 'RAB & anggaran biaya per item, opname progres, tagihan termin dengan potongan uang muka & retensi, PPh 4(2) final jasa konstruksi.', '#/construct'],
  developer: ['Developer properti', 'Unit/kavling, pemesanan dengan jadwal bayar atau KPR, uang muka penjualan, serah terima & HPP unit, PPh final pengalihan 2,5%/1%, simulasi BPHTB.', '#/realestate'],
});
Object.assign(IND_ACCTS, {
  construct: [['1-1180', 'Piutang Retensi', 'oca', 'ret_recv'], ['2-2780', 'Uang Muka Proyek Diterima', 'ocl', 'cons_dp'], ['4-5000', 'Pendapatan Jasa Konstruksi', 'income', 'cons_rev'], ['8-8210', 'Beban PPh Final Jasa Konstruksi', 'oe', 'pph_cons']],
  developer: [['1-1370', 'Persediaan Unit Properti', 'oca', 'dev_inv'], ['1-1185', 'Piutang Penjualan Properti Belum Ditagih', 'oca', 'dev_unbilled'], ['2-2790', 'Uang Muka Penjualan Properti', 'ocl', 'dev_adv'],
    ['4-5100', 'Penjualan Properti', 'income', 'dev_rev'], ['5-5400', 'Beban Pokok Penjualan Properti', 'cogs', 'dev_cogs'], ['8-8220', 'Beban PPh Final Pengalihan Tanah/Bangunan', 'oe', 'pph_dev']],
});
Object.assign(FISCAL_SYS_DEFAULT, { pph_cons: 'nd', pph_dev: 'nd' });

/* ---------------------------------------------------------
   1. Kontraktor
   --------------------------------------------------------- */
/* PP 9/2022: tarif PPh final jasa konstruksi */
const CONS_RATE = {
  exec_small: ['Pelaksana — kualifikasi kecil / perseorangan bersertifikat', 1.75], exec_mid: ['Pelaksana — kualifikasi menengah/besar bersertifikat', 2.65], exec_none: ['Pelaksana — tanpa sertifikat', 4],
  integ: ['Pekerjaan terintegrasi bersertifikat', 2.65], integ_none: ['Pekerjaan terintegrasi tanpa sertifikat', 4], consult: ['Konsultansi bersertifikat', 3.5], consult_none: ['Konsultansi tanpa sertifikat', 6],
};
const consRate = c => num(c.pphRate) || (CONS_RATE[c.qual] || CONS_RATE.exec_mid)[1];
const rabVal = l => round2(num(l.qty) * num(l.price)), rapVal = l => round2(num(l.qty) * num(l.cost));
const consValue = c => round2(sum(c.rab || [], rabVal));
/* Progres kumulatif per tanggal: opname terakhir per item; nilai progres = Σ nilai item × % */
function consProgress(c, asOf = todayISO()) {
  const pct = {}; for (const o of (c.opnames || []).filter(o => o.date <= asOf).sort((a, b) => a.date.localeCompare(b.date))) Object.assign(pct, o.pct);
  const value = round2(sum(c.rab || [], l => rabVal(l) * Math.min(100, num(pct[l.id])) / 100)), total = consValue(c);
  return { pct, value, total, overall: total ? value / total * 100 : 0 };
}
const consBills = c => DB.invoices.filter(i => i.consId === c.id).sort((a, b) => a.date.localeCompare(b.date) || String(a.number).localeCompare(String(b.number)));
/* Termin: bruto = progres kumulatif − bruto termin sebelumnya; potongan uang muka & retensi proporsional */
function consTermin(c, asOf = todayISO()) {
  const P = consProgress(c, asOf), prev = round2(sum(consBills(c).filter(i => i.consKind === 'termin'), i => num(i.consGross)));
  const gross = round2(P.value - prev), dpBilled = round2(sum(consBills(c).filter(i => i.consKind === 'dp'), i => num(i.consGross))), dpRecovered = round2(sum(consBills(c).filter(i => i.consKind === 'termin'), i => num(i.consDp)));
  const dp = Math.min(round2(dpBilled - dpRecovered), Math.round(gross * num(c.dpPct) / 100)), ret = Math.round(gross * num(c.retPct) / 100);
  return { P, prev, gross, dp: Math.max(0, dp), ret, net: round2(gross - Math.max(0, dp) - ret), dpBilled, dpRecovered };
}
function consInvoice(c, kind, date, amounts, alloc = numberAllocator()) {
  const cu = getCustomer(c.customerId) || {}, S = k => sysAcct(k)?.id, lines = [];
  const L = (desc, rate, acct, taxable) => lines.push({ itemId: '', desc, qty: 1, rate: round2(rate), taxable, incAcct: acct });
  if (kind === 'dp') L(`Uang muka ${num(c.dpPct)}% — ${c.name}`, amounts.gross, S('cons_dp'), true);
  if (kind === 'termin') {
    L(`Termin ${amounts.no} — progres kumulatif ${_nf.format(Math.round(amounts.overall * 100) / 100)}% — ${c.name}`, amounts.gross, c.revAcct || S('cons_rev'), true);
    if (amounts.dp) L(`Potongan uang muka ${num(c.dpPct)}%`, -amounts.dp, S('cons_dp'), true);
    if (amounts.ret) L(`Retensi ${num(c.retPct)}%`, -amounts.ret, S('ret_recv'), false);
  }
  if (kind === 'ret') L(`Pelepasan retensi — ${c.name}`, amounts.gross, S('ret_recv'), false);
  return { id: uid(), number: alloc('invoice'), date, dueDate: addDays(date, num(c.terms) || 30), customerId: c.customerId, email: cu.email || '', billAddr: cu.address || '', terms: num(c.terms) || 30, taxRate: num(c.ppn ?? DB.company.taxRate), discountPct: 0, currency: HOME_CUR, fxRate: 1,
    projectId: c.projectId || '', consId: c.id, consKind: kind, consGross: kind === 'termin' ? amounts.gross : kind === 'dp' ? amounts.gross : 0, consDp: amounts.dp || 0, consRet: amounts.ret || 0, memo: `${c.name} — ${c.contractNo || ''}`.trim(), lines, created: new Date().toISOString() };
}
/* PPh 4(2) dipotong pemberi kerja saat membayar: nota kredit atas faktur, dibebankan ke beban PPh final */
function consPphDoc(c, inv, date, alloc = numberAllocator()) {
  const dpp = round2(salesTotals(inv).subtotal), base = inv.consKind === 'termin' ? round2(num(inv.consGross) - num(inv.consDp)) : dpp, amt = Math.round(base * consRate(c) / 100);
  return { id: uid(), number: alloc('creditMemo'), date, customerId: inv.customerId, currency: HOME_CUR, fxRate: 1, taxRate: 0, discountPct: 0, consPph: inv.id, memo: `PPh 4(2) ${consRate(c)}% dipotong pemberi kerja atas ${inv.number}`,
    lines: [{ itemId: '', desc: `PPh 4(2) final jasa konstruksi ${consRate(c)}% × ${money(base)}`, qty: 1, rate: amt, taxable: false, incAcct: sysAcct('pph_cons').id }], applied: [{ docId: inv.id, amount: amt }], created: new Date().toISOString() };
}
/* Realisasi biaya dari buku besar (transaksi bertanda proyek) per akun vs RAP */
function consCost(c, asOf = todayISO()) {
  const by = {}; let total = 0;
  if (c.projectId) for (const x of ledger()) { if (x.proj !== c.projectId || x.date > asOf) continue; if (['cogs', 'expense'].includes(getAcct(x.acct)?.type)) { const v = x.dr - x.cr; by[x.acct] = round2((by[x.acct] || 0) + v); total += v; } }
  const rap = round2(sum(c.rab || [], rapVal)), rapBy = {}; for (const l of c.rab || []) if (l.acct) rapBy[l.acct] = round2((rapBy[l.acct] || 0) + rapVal(l));
  return { total: round2(total), by, rap, rapBy };
}
function pageConstruct(params) {
  const head = pageHead('Kontraktor', '', 'Kontrak proyek dengan RAB (nilai kontrak) dan RAP (anggaran biaya) per item pekerjaan, opname progres, tagihan termin dengan potongan uang muka dan retensi, serta PPh 4(2) final.') + indTabs('#/construct');
  if (!indOn('construct')) return head + indGate('construct');
  const w = can('write'), c = params.id ? byId('consProjects', params.id) : null;
  if (c) {
    const P = consProgress(c), T = consTermin(c), K = consCost(c), B = consBills(c), cp = byId('classes', c.projectId);
    const rows = (c.rab || []).map(l => { const pc = Math.min(100, num(P.pct[l.id])); return { l, pc, val: rabVal(l), prog: round2(rabVal(l) * pc / 100), rap: rapVal(l) }; });
    const grp = [...new Set(rows.map(r => r.l.group || ''))];
    return head + `<p><a href="#/construct">← Semua kontrak</a></p><div class="card"><div class="row" style="justify-content:space-between"><h3>${esc(c.name)} <span class="muted small">${esc(c.contractNo || '')} · ${esc(getCustomer(c.customerId)?.name || '')}${cp ? ' · proyek ' + esc(cp.name) : ''}</span></h3>
      <div class="row" style="gap:6px;flex-wrap:wrap">${w ? `<button class="btn sm" data-cons="${c.id}">Ubah kontrak & RAB</button><button class="btn sm" data-cons-op="${c.id}">Opname progres</button>${!B.some(i => i.consKind === 'dp') && num(c.dpPct) ? `<button class="btn sm" data-cons-bill="${c.id}|dp">Tagih uang muka</button>` : ''}${T.gross > 0.5 ? `<button class="btn sm primary" data-cons-bill="${c.id}|termin">Tagih termin ${B.filter(i => i.consKind === 'termin').length + 1}</button>` : ''}${P.overall >= 99.99 && round2(sum(B, i => num(i.consRet))) > 0 && !B.some(i => i.consKind === 'ret') ? `<button class="btn sm" data-cons-bill="${c.id}|ret">Tagih pelepasan retensi</button>` : ''}` : ''}</div></div>
      <div class="kpis row"><div class="kpi"><span>Nilai kontrak (RAB)</span><b>${money(P.total)}</b></div><div class="kpi"><span>Progres</span><b>${_nf.format(Math.round(P.overall * 100) / 100)}%</b></div><div class="kpi"><span>Sudah ditagih (bruto)</span><b>${money(T.prev)}</b></div><div class="kpi"><span>Bisa ditagih</span><b>${money(T.gross)}</b></div>
        <div class="kpi"><span>Retensi ditahan</span><b>${money(sum(B, i => num(i.consRet)))}</b></div><div class="kpi ${K.total > K.rap && K.rap ? 'warn' : ''}"><span>Biaya vs RAP</span><b>${money(K.total)} / ${money(K.rap)}</b></div><div class="kpi"><span>Laba kotor proyeksi</span><b>${money(P.total - Math.max(K.rap, K.total))}</b></div></div></div>` +
      `<div class="card"><h3>RAB & progres</h3><table class="table compact"><thead><tr><th>Item pekerjaan</th><th class="num">Vol</th><th>Sat</th><th class="num">Harga satuan</th><th class="num">Nilai RAB</th><th class="num">Bobot</th><th class="num">Progres</th><th class="num">Nilai progres</th><th class="num">RAP (biaya)</th></tr></thead><tbody>
        ${grp.map(g => `${g ? `<tr><td colspan="9"><b>${esc(g)}</b></td></tr>` : ''}${rows.filter(r => (r.l.group || '') === g).map(r => `<tr><td>${esc(r.l.desc)}</td><td class="num">${_nf.format(num(r.l.qty))}</td><td>${esc(r.l.unit || '')}</td><td class="num">${money(num(r.l.price))}</td><td class="num">${money(r.val)}</td><td class="num">${P.total ? _nf.format(Math.round(r.val / P.total * 10000) / 100) : 0}%</td><td class="num">${_nf.format(r.pc)}%<div class="ag-bar"><i style="width:${r.pc}%;background:var(--brand)"></i></div></td><td class="num">${money(r.prog)}</td><td class="num">${money(r.rap)}</td></tr>`).join('')}`).join('')}
        <tr class="total"><td colspan="4">Jumlah</td><td class="num">${money(P.total)}</td><td class="num">100%</td><td class="num">${_nf.format(Math.round(P.overall * 100) / 100)}%</td><td class="num">${money(P.value)}</td><td class="num">${money(K.rap)}</td></tr></tbody></table></div>` +
      `<div class="card"><h3>Tagihan & PPh 4(2) (${CONS_RATE[c.qual]?.[0] || ''} · ${consRate(c)}%)</h3>` + dataTable([{ h: 'Faktur', f: i => `<a href="#" data-open="invoice" data-id="${i.id}">${esc(i.number)}</a>` }, { h: 'Tanggal', f: i => fmtDate(i.date) }, { h: 'Jenis', f: i => ({ dp: 'Uang muka', termin: 'Termin', ret: 'Retensi' })[i.consKind] }, { h: 'Bruto', cls: 'num', f: i => money(num(i.consGross) || salesTotals(i).subtotal) }, { h: 'Pot. UM', cls: 'num', f: i => i.consDp ? money(num(i.consDp)) : '' }, { h: 'Retensi', cls: 'num', f: i => i.consRet ? money(num(i.consRet)) : '' }, { h: 'Total faktur', cls: 'num', f: i => money(salesTotals(i).total) }, { h: 'Sisa', cls: 'num', f: i => money(invoiceBalance(i)) },
        { h: 'PPh 4(2)', f: i => { const m = DB.creditMemos.find(x => x.consPph === i.id); return m ? money(sum(m.lines, l => num(l.rate))) : w ? `<button class="btn sm link" data-cons-pph="${c.id}|${i.id}">Catat potongan</button>` : '—'; } }], B, { empty: 'Belum ada tagihan.' }) + `</div>` +
      `<div class="card"><h3>Realisasi biaya per akun</h3>` + dataTable([{ h: 'Akun', f: ([a]) => esc(byId('accounts', a)?.name || '?') }, { h: 'RAP', cls: 'num', f: ([a]) => money(K.rapBy[a] || 0) }, { h: 'Realisasi', cls: 'num', f: ([a, v]) => money(v) }, { h: 'Selisih', cls: 'num', f: ([a, v]) => `<span class="${(K.rapBy[a] || 0) - v < 0 ? 'neg' : ''}">${money((K.rapBy[a] || 0) - v)}</span>` }],
        [...new Set([...Object.keys(K.by), ...Object.keys(K.rapBy)])].map(a => [a, K.by[a] || 0]), { empty: c.projectId ? 'Belum ada biaya bertanda proyek ini.' : 'Hubungkan kontrak ke proyek agar biaya bertanda proyek terbaca.' }) + `</div>
      <p class="muted small">Biaya proyek dibaca dari transaksi (tagihan, pengeluaran, jurnal) yang diberi tanda proyek. PPh 4(2) final dipotong pemberi kerja dari pembayaran (tidak termasuk PPN); catat potongannya agar piutang faktur lunas, lalu simpan bukti potongnya. Uang muka dikenai PPN saat ditagih; potongan uang muka pada termin mengurangi DPP.</p>`;
  }
  const L = DB.consProjects.map(c => ({ c, P: consProgress(c), T: consTermin(c), K: consCost(c) }));
  return head + `<div class="filters">${w ? `<button class="btn primary" data-cons>${icon('plus', 16)} Kontrak baru</button>` : ''}</div>
    <div class="kpis row"><div class="kpi"><span>Kontrak berjalan</span><b>${L.filter(x => x.P.overall < 99.99).length}</b></div><div class="kpi"><span>Nilai kontrak</span><b>${money(sum(L, x => x.P.total))}</b></div><div class="kpi"><span>Progres belum ditagih</span><b>${money(sum(L, x => Math.max(0, x.T.gross)))}</b></div><div class="kpi"><span>Retensi ditahan</span><b>${money(sum(L, x => sum(consBills(x.c).filter(i => i.consKind === 'termin'), i => num(i.consRet)) - sum(consBills(x.c).filter(i => i.consKind === 'ret'), i => salesTotals(i).subtotal)))}</b></div></div>` +
    dataTable([{ h: 'Kontrak', f: x => `<a href="#/construct?id=${x.c.id}"><b>${esc(x.c.name)}</b></a><div class="muted small">${esc(getCustomer(x.c.customerId)?.name || '')} · ${esc(x.c.contractNo || '')}</div>` }, { h: 'Nilai', cls: 'num', f: x => money(x.P.total) }, { h: 'Progres', cls: 'num', f: x => `${_nf.format(Math.round(x.P.overall * 10) / 10)}%<div class="ag-bar"><i style="width:${Math.min(100, x.P.overall)}%;background:var(--brand)"></i></div>` },
      { h: 'Ditagih', cls: 'num', f: x => money(x.T.prev) }, { h: 'Bisa ditagih', cls: 'num', f: x => money(Math.max(0, x.T.gross)) }, { h: 'Biaya / RAP', cls: 'num', f: x => `<span class="${x.K.rap && x.K.total > x.K.rap ? 'neg' : ''}">${money(x.K.total)}</span> / ${money(x.K.rap)}` }], L, { empty: 'Belum ada kontrak.' });
}
function openCons(id) {
  if (!DB.customers.length) return toast('Tambahkan pelanggan (pemberi kerja) dulu', 'err');
  const c = id ? structuredClone(byId('consProjects', id)) : { name: '', contractNo: '', customerId: DB.customers[0].id, projectId: '', start: todayISO(), dpPct: 20, retPct: 5, qual: 'exec_mid', pphRate: '', terms: 30, ppn: num(DB.company.taxRate), rab: [{ id: uid(), group: 'Pekerjaan persiapan', desc: '', unit: 'ls', qty: 1, price: '', cost: '', acct: '' }], opnames: [] };
  const costA = DB.accounts.filter(a => ['cogs', 'expense'].includes(a.type));
  const row = l => `<tr data-rb data-id="${l.id}"><td><input class="input" name="group" value="${esc(l.group || '')}"></td><td><input class="input" name="desc" value="${esc(l.desc)}"></td><td><input class="input num" type="number" step="any" name="qty" value="${l.qty}" style="width:70px"></td><td><input class="input" name="unit" value="${esc(l.unit || '')}" style="width:56px"></td><td><input class="input num" type="number" step="any" name="price" value="${l.price}"></td><td><input class="input num" type="number" step="any" name="cost" value="${l.cost}" title="Harga satuan biaya (RAP)"></td><td><select class="input" name="acct"><option value="">—</option>${costA.map(a => `<option value="${a.id}" ${a.id === l.acct ? 'selected' : ''}>${esc(a.code + ' ' + a.name)}</option>`).join('')}</select></td><td><button type="button" class="icon-btn" data-rdel>${icon('trash', 16)}</button></td></tr>`;
  const m = openModal({ title: id ? c.name : 'Kontrak konstruksi baru', size: 'full', body: `<form data-cf onsubmit="return false"><div class="grid g4">${field('Nama pekerjaan *', `<input class="input" name="name" value="${esc(c.name)}">`)}${field('No. kontrak/SPK', `<input class="input" name="contractNo" value="${esc(c.contractNo || '')}">`)}${field('Pemberi kerja', `<select class="input" name="cust">${options(DB.customers, c.customerId)}</select>`)}${field('Proyek (tanda biaya)', `<select class="input" name="proj"><option value="">— Buat proyek baru —</option>${options(DB.classes.filter(x => x.kind === 'project'), c.projectId)}</select>`)}
    ${field('Uang muka (%)', `<input class="input num" type="number" step="any" name="dpPct" value="${c.dpPct}">`)}${field('Retensi (%)', `<input class="input num" type="number" step="any" name="retPct" value="${c.retPct}">`)}${field('Kualifikasi (PPh 4(2))', `<select class="input" name="qual">${Object.entries(CONS_RATE).map(([k, [l, r]]) => `<option value="${k}" ${k === c.qual ? 'selected' : ''}>${l} — ${r}%</option>`).join('')}</select>`)}${field('PPN (%)', `<input class="input num" type="number" step="any" name="ppn" value="${c.ppn}">`)}</div>
    <h4>RAB (harga kontrak) & RAP (biaya)</h4><div class="table-wrap"><table class="table compact"><thead><tr><th>Kelompok</th><th>Uraian pekerjaan</th><th class="num">Volume</th><th>Sat</th><th class="num">Harga satuan (RAB)</th><th class="num">Biaya satuan (RAP)</th><th>Akun biaya</th><th></th></tr></thead><tbody data-rbs>${c.rab.map(row).join('')}</tbody></table></div><button type="button" class="btn sm" data-radd>${icon('plus', 14)} Item</button>
    <p data-csum></p></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-cf]', m.el), tb = $('[data-rbs]', f);
  const items = () => $$('tr[data-rb]', tb).map(tr => ({ id: tr.dataset.id, group: $('[name=group]', tr).value.trim(), desc: $('[name=desc]', tr).value.trim(), qty: num($('[name=qty]', tr).value), unit: $('[name=unit]', tr).value.trim(), price: num($('[name=price]', tr).value), cost: num($('[name=cost]', tr).value), acct: $('[name=acct]', tr).value })).filter(l => l.desc);
  const sm = () => { const I = items(), v = sum(I, rabVal), r = sum(I, rapVal); $('[data-csum]', f).innerHTML = `Nilai kontrak <b>${money(v)}</b> · RAP ${money(r)} · laba kotor rencana <b>${money(v - r)}</b> (${v ? _nf.format(Math.round((v - r) / v * 1000) / 10) : 0}%)`; };
  f.addEventListener('input', sm); sm();
  m.el.addEventListener('click', e => { if (e.target.closest('[data-radd]')) { const last = $$('tr[data-rb] [name=group]', tb).pop()?.value || ''; tb.insertAdjacentHTML('beforeend', row({ id: uid(), group: last, desc: '', unit: '', qty: 1, price: '', cost: '', acct: '' })); } const d = e.target.closest('[data-rdel]'); if (d) { d.closest('tr').remove(); sm(); } });
  $('[data-ok]', m.el).onclick = async () => {
    const I = items(); if (!f.name.value.trim()) return toast('Isi nama pekerjaan', 'err'); if (!I.length) return toast('Isi minimal satu item RAB', 'err');
    const ops = []; let pid = f.proj.value;
    if (!pid) { const p = { id: uid(), name: f.name.value.trim(), kind: 'project', customerId: f.cust.value, contractValue: sum(I, rabVal), estCost: sum(I, rapVal), active: true }; ops.push({ coll: 'classes', data: p }); pid = p.id; }
    ops.push({ coll: 'consProjects', data: { ...c, id: id || uid(), name: f.name.value.trim(), contractNo: f.contractNo.value.trim(), customerId: f.cust.value, projectId: pid, dpPct: num(f.dpPct.value), retPct: num(f.retPct.value), qual: f.qual.value, ppn: num(f.ppn.value), rab: I } });
    try { await commitBatch(ops, 'Kontrak konstruksi'); m.close(); toast('Kontrak disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openConsOpname(id) {
  const c = byId('consProjects', id), P = consProgress(c);
  const m = openModal({ title: 'Opname progres · ' + c.name, size: 'lg', body: `<form data-of onsubmit="return false">${field('Tanggal opname / berita acara', `<input class="input" type="date" name="date" value="${todayISO()}">`)}
    <table class="table compact"><thead><tr><th>Item</th><th class="num">Nilai</th><th class="num">Progres lalu</th><th class="num">Progres kumulatif (%)</th></tr></thead><tbody>${(c.rab || []).map(l => `<tr><td>${esc(l.desc)}</td><td class="num">${money(rabVal(l))}</td><td class="num">${_nf.format(num(P.pct[l.id]))}%</td><td><input class="input num" type="number" min="0" max="100" step="any" name="p_${l.id}" value="${num(P.pct[l.id])}"></td></tr>`).join('')}</tbody></table>
    ${field('No. berita acara', '<input class="input" name="ref">')}<p data-osum></p></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan opname</button>' });
  const f = $('[data-of]', m.el), get = () => Object.fromEntries((c.rab || []).map(l => [l.id, Math.max(0, Math.min(100, num(f['p_' + l.id].value)))]));
  const sm = () => { const v = consProgress({ ...c, opnames: [{ date: '0000', pct: get() }] }, '9999'); $('[data-osum]', f).innerHTML = `Progres total <b>${_nf.format(Math.round(v.overall * 100) / 100)}%</b> · nilai ${money(v.value)}`; };
  f.addEventListener('input', sm); sm();
  $('[data-ok]', m.el).onclick = async () => {
    const pct = get(), dec = (c.rab || []).find(l => pct[l.id] < num(P.pct[l.id])); if (dec && !confirm(`Progres "${dec.desc}" lebih rendah dari opname sebelumnya. Lanjutkan?`)) return;
    try { await commitBatch([{ coll: 'consProjects', data: { ...c, opnames: [...(c.opnames || []), { id: uid(), date: f.date.value, ref: f.ref.value.trim(), pct }] } }], 'Opname'); m.close(); toast('Opname disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
async function consBill(id, kind) {
  const c = byId('consProjects', id), d = todayISO(), T = consTermin(c);
  let a;
  if (kind === 'dp') a = { gross: Math.round(consValue(c) * num(c.dpPct) / 100) };
  if (kind === 'termin') a = { ...T, no: consBills(c).filter(i => i.consKind === 'termin').length + 1, overall: T.P.overall };
  if (kind === 'ret') a = { gross: round2(sum(consBills(c), i => num(i.consRet))) };
  if (!(a.gross > 0)) return toast('Tidak ada yang bisa ditagih', 'err');
  if (!confirm(kind === 'termin' ? `Termin ${a.no}: bruto ${money(a.gross)} − uang muka ${money(a.dp)} − retensi ${money(a.ret)} = ${money(a.net)} (+PPN). Buat faktur?` : `Buat faktur ${money(a.gross)} (+PPN bila ada)?`)) return;
  if (!await closeGuard([d])) return;
  const inv = consInvoice(c, kind, d, a);
  try { await commitBatch([{ coll: 'invoices', data: inv }], 'Tagihan ' + c.name); toast('Faktur ' + inv.number + ' dibuat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
}

/* ---------------------------------------------------------
   2. Developer properti
   --------------------------------------------------------- */
const DEV_ST = { avail: ['Tersedia', 'open'], booked: ['Dipesan', 'partial'], sold: ['Terjual (akad)', 'draft'], handed: ['Serah terima', 'paid'] };
const devCfg = () => ({ npoptkp: 80000000, bphtb: 5, ...(DB.company.developer || {}) });
/* Jadwal bayar: tanda jadi, uang muka n kali, sisa tunai bertahap / pencairan KPR */
function devSchedule(s) {
  const price = round2(num(s.price) - num(s.discount)), out = [], bf = Math.min(num(s.bookingFee), price);
  if (bf) out.push({ id: 'bf', due: s.date, desc: 'Tanda jadi (booking fee)', amount: bf });
  const dp = Math.max(0, round2(price * num(s.dpPct) / 100 - bf)), n = Math.max(1, Math.round(num(s.dpN) || 1));
  for (let i = 0; i < n && dp > 0; i++) out.push({ id: 'dp' + i, due: addMonthsKeep(s.firstDue || addDays(s.date, 30), i), desc: `Uang muka ${n > 1 ? `${i + 1}/${n}` : ''}`.trim(), amount: i === n - 1 ? round2(dp - Math.floor(dp / n) * (n - 1)) : Math.floor(dp / n) });
  const rest = round2(price - bf - dp);
  if (rest > 0) {
    if (s.scheme === 'kpr') out.push({ id: 'kpr', due: s.kprDate || addMonthsKeep(s.firstDue || addDays(s.date, 30), n), desc: `Pencairan KPR ${s.kprBank || ''}`.trim(), amount: rest });
    else { const k = Math.max(1, Math.round(num(s.instN) || 1)); for (let i = 0; i < k; i++) out.push({ id: 'in' + i, due: addMonthsKeep(s.firstDue || addDays(s.date, 30), n + i), desc: `Angsuran ${k > 1 ? `${i + 1}/${k}` : 'pelunasan'}`, amount: i === k - 1 ? round2(rest - Math.floor(rest / k) * (k - 1)) : Math.floor(rest / k) }); }
  }
  return out;
}
const devInvs = s => DB.invoices.filter(i => i.devSaleId === s.id);
function devStatus(s) {
  const I = devInvs(s), billed = round2(sum(I, i => salesTotals(i).subtotal)), paid = round2(sum(I, i => salesTotals(i).total - invoiceBalance(i))), total = round2(sum(I, i => salesTotals(i).total));
  return { billed, paid, total, price: round2(num(s.price) - num(s.discount)), open: round2(total - paid) };
}
function devBillOps(s, items, date, alloc = numberAllocator()) {
  const cu = getCustomer(s.customerId) || {}, u = byId('devUnits', s.unitId) || {}, acct = s.handedDate ? sysAcct('dev_unbilled').id : sysAcct('dev_adv').id;
  return items.map(x => ({ coll: 'invoices', data: { id: uid(), number: alloc('invoice'), date, dueDate: x.due < date ? date : x.due, customerId: s.customerId, email: cu.email || '', billAddr: cu.address || '', terms: 0, taxRate: num(s.ppn), discountPct: 0, currency: HOME_CUR, fxRate: 1,
    devSaleId: s.id, devItem: x.id, memo: `Unit ${u.code || ''} — ${x.desc}`, lines: [{ itemId: '', desc: `${x.desc} · unit ${u.code || ''} ${u.type || ''}`.trim(), qty: 1, rate: x.amount, taxable: !!num(s.ppn), incAcct: acct }], created: new Date().toISOString() } }));
}
/* Serah terima: pendapatan diakui penuh (PSAK 72 titik waktu); uang muka & piutang belum ditagih menutup harga; HPP dari persediaan unit */
function devHandoverOps(s, date, alloc = numberAllocator()) {
  const u = byId('devUnits', s.unitId), St = devStatus(s), price = St.price, adv = Math.min(St.billed, price), unbilled = round2(price - adv), S = k => sysAcct(k).id;
  const lines = [{ acct: S('dev_adv'), debit: adv, credit: 0, desc: 'Uang muka penjualan diakui' }, ...(unbilled ? [{ acct: S('dev_unbilled'), debit: unbilled, credit: 0, desc: 'Sisa harga belum ditagih' }] : []), { acct: S('dev_rev'), debit: 0, credit: price, desc: `Penjualan unit ${u.code}` },
    ...(num(u.cost) ? [{ acct: S('dev_cogs'), debit: num(u.cost), credit: 0, desc: 'HPP unit ' + u.code }, { acct: S('dev_inv'), debit: 0, credit: num(u.cost), desc: 'Persediaan unit ' + u.code }] : [])];
  const j = { id: uid(), number: alloc('journal'), date, memo: `Serah terima unit ${u.code} — ${getCustomer(s.customerId)?.name || ''}`, devSaleId: s.id, created: new Date().toISOString(), lines };
  return [{ coll: 'journals', data: j }, { coll: 'devSales', data: { ...s, handedDate: date, handJournalId: j.id } }, { coll: 'devUnits', data: { ...u, status: 'handed' } }];
}
/* PPh final pengalihan: tarif × pembayaran yang diterima (tanpa PPN) per bulan; dibayar sendiri paling lambat tgl 15 bulan berikutnya */
function devPphMonth(period) {
  const from = period + '-01', to = monthEnd(from), rows = [];
  for (const s of DB.devSales) {
    const rate = num(s.pphRate) || 2.5; let got = 0;
    for (const i of devInvs(s)) { const t = salesTotals(i); if (!t.total) continue; const share = t.subtotal / t.total; got += sum(paymentsFor('invoice', i.id).filter(p => p.date >= from && p.date <= to), p => p.amount) * share; }
    if (got > 0.5) rows.push({ s, base: round2(got), rate, tax: Math.round(got * rate / 100) });
  }
  const posted = DB.journals.find(j => j.devPphPeriod === period);
  return { rows, total: round2(sum(rows, r => r.tax)), posted };
}
function paymentsFor(type, id) {
  const out = [];
  for (const p of DB.payments) for (const a of p.applied || []) if (a.docId === id) out.push({ date: p.date, amount: num(a.amount) + num(a.pph) });
  return out;
}
function pageRealEstate(params) {
  const head = pageHead('Developer Properti', '', 'Unit/kavling per blok, pemesanan dengan jadwal bayar (tunai bertahap atau KPR), uang muka penjualan, serah terima dengan pengakuan pendapatan & HPP, dan PPh final pengalihan.') + indTabs('#/realestate');
  if (!indOn('developer')) return head + indGate('developer');
  const v = ['units', 'sales', 'pph'].includes(params.v) ? params.v : 'units', w = can('write');
  const seg = `<nav class="seg">${[['units', 'Unit'], ['sales', 'Penjualan'], ['pph', 'PPh final']].map(([k, l]) => `<a href="#/realestate?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  if (v === 'pph') {
    const y = +(params.y || todayISO().slice(0, 4)), M = Array.from({ length: 12 }, (_, i) => `${y}-${String(i + 1).padStart(2, '0')}`).map(p => [p, devPphMonth(p)]);
    return head + seg + dataTable([{ h: 'Masa', f: ([p]) => periodName(p) }, { h: 'Pembayaran diterima (DPP)', cls: 'num', f: ([, r]) => money(sum(r.rows, x => x.base)) }, { h: 'PPh final', cls: 'num', f: ([, r]) => money(r.total) }, { h: 'Jatuh tempo', f: ([p]) => fmtDate(dayOfNext(p, 15)) },
      { h: '', cls: 'right', f: ([p, r]) => r.posted ? `<a href="#" data-open="journal" data-id="${r.posted.id}">${esc(r.posted.number)}</a>` : w && r.total ? `<button class="btn sm" data-dev-pph="${p}">Bukukan utang PPh</button>` : '' }], M) +
      '<p class="muted small">PP 34/2016: PPh final 2,5% dari jumlah bruto pengalihan; 1% untuk rumah sederhana/rusun sederhana oleh pengembang; 0% untuk pengalihan kepada pemerintah. Untuk penjualan bertahap, PPh disetor atas setiap pembayaran yang diterima paling lambat tanggal 15 bulan berikutnya, dan dilunasi sebelum AJB ditandatangani.</p>';
  }
  if (v === 'sales') {
    const L = DB.devSales.map(s => ({ s, u: byId('devUnits', s.unitId) || {}, St: devStatus(s) })).sort((a, b) => b.s.date.localeCompare(a.s.date));
    return head + seg + dataTable([{ h: 'Unit', f: x => `<a href="#" data-dev-sale="${x.s.id}"><b>${esc(x.u.code || '?')}</b></a><div class="muted small">${esc(x.u.type || '')}</div>` }, { h: 'Pembeli', f: x => esc(getCustomer(x.s.customerId)?.name || '') }, { h: 'Skema', f: x => x.s.scheme === 'kpr' ? 'KPR ' + esc(x.s.kprBank || '') : 'Tunai bertahap' }, { h: 'Harga', cls: 'num', f: x => money(x.St.price) },
      { h: 'Ditagih', cls: 'num', f: x => money(x.St.billed) }, { h: 'Dibayar', cls: 'num', f: x => `${money(x.St.paid)}<div class="ag-bar"><i style="width:${x.St.total ? Math.min(100, x.St.paid / (x.St.price * (1 + num(x.s.ppn) / 100)) * 100) : 0}%;background:var(--brand)"></i></div>` }, { h: 'Status', f: x => `<span class="pill st-${DEV_ST[x.u.status]?.[1] || 'open'}">${DEV_ST[x.u.status]?.[0] || ''}</span>${x.s.handedDate ? `<div class="muted small">${fmtDate(x.s.handedDate)}</div>` : ''}` }], L, { empty: 'Belum ada penjualan.' });
  }
  const U = DB.devUnits.slice().sort((a, b) => String(a.code).localeCompare(String(b.code), 'id', { numeric: true })), blocks = [...new Set(U.map(u => u.block || ''))];
  return head + seg + `<div class="filters">${w ? `<button class="btn primary" data-dev-unit>${icon('plus', 16)} Unit</button><button class="btn" data-dev-sale>${icon('plus', 16)} Pemesanan</button>` : ''}${can('admin') ? `<button class="btn ghost" data-dev-cfg>${icon('gear', 16)} BPHTB</button>` : ''}</div>
    <div class="kpis row">${Object.entries(DEV_ST).map(([k, [l]]) => `<div class="kpi"><span>${l}</span><b>${U.filter(u => (u.status || 'avail') === k).length}</b></div>`).join('')}<div class="kpi"><span>Nilai stok tersedia</span><b>${money(sum(U.filter(u => (u.status || 'avail') === 'avail'), u => num(u.price)))}</b></div></div>` +
    blocks.map(b => `<div class="card"><h3>${b ? 'Blok ' + esc(b) : 'Tanpa blok'}</h3><div class="unit-grid">${U.filter(u => (u.block || '') === b).map(u => `<a href="#" class="unit-tile st-${DEV_ST[u.status || 'avail'][1]}" data-dev-unit="${u.id}"><b>${esc(u.code)}</b><span class="small">${esc(u.type || '')}${num(u.landArea) ? ` · LT ${_nf.format(num(u.landArea))}/LB ${_nf.format(num(u.buildArea))}` : ''}</span><span class="small">${money(num(u.price))}</span><span class="pill st-${DEV_ST[u.status || 'avail'][1]}">${DEV_ST[u.status || 'avail'][0]}</span></a>`).join('')}</div></div>`).join('') +
    (U.length ? '' : '<div class="card empty">Belum ada unit.</div>');
}
function openDevUnit(id) {
  const u = id ? structuredClone(byId('devUnits', id)) : { code: '', block: '', type: '', landArea: '', buildArea: '', price: '', cost: '', status: 'avail', simple: false };
  const s = id ? DB.devSales.find(x => x.unitId === id && x.status !== 'cancel') : null;
  const m = openModal({ title: id ? 'Unit ' + u.code : 'Unit baru', body: `<form data-uf onsubmit="return false"><div class="grid g3">${field('Kode unit *', `<input class="input" name="code" value="${esc(u.code)}" placeholder="A-01">`)}${field('Blok', `<input class="input" name="block" value="${esc(u.block || '')}">`)}${field('Tipe', `<input class="input" name="type" value="${esc(u.type || '')}" placeholder="36/72">`)}
    ${field('Luas tanah (m²)', `<input class="input num" type="number" step="any" name="landArea" value="${u.landArea}">`)}${field('Luas bangunan (m²)', `<input class="input num" type="number" step="any" name="buildArea" value="${u.buildArea}">`)}${field('Harga jual', `<input class="input num" type="number" name="price" value="${u.price}">`)}
    ${field('Harga pokok unit (tanah + bangunan)', `<input class="input num" type="number" name="cost" value="${u.cost}">`)}</div><label class="check"><input type="checkbox" name="simple" ${u.simple ? 'checked' : ''}> Rumah sederhana / rusun sederhana (PPh final 1%)</label>
    ${s ? `<p>Dipesan oleh <b>${esc(getCustomer(s.customerId)?.name || '')}</b> · <a href="#" data-dev-sale="${s.id}">buka pemesanan</a></p>` : ''}<p class="muted small">Harga pokok diambil dari akun Persediaan Unit Properti (biaya tanah, pematangan, dan bangunan yang dialokasikan) dan dibebankan saat serah terima.</p></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => {
    const f = $('[data-uf]', m.el); if (!f.code.value.trim()) return toast('Isi kode unit', 'err'); if (DB.devUnits.some(x => x.id !== id && x.code === f.code.value.trim())) return toast('Kode unit sudah dipakai', 'err');
    try { await commitBatch([{ coll: 'devUnits', data: { ...u, id: id || uid(), code: f.code.value.trim(), block: f.block.value.trim(), type: f.type.value.trim(), landArea: num(f.landArea.value), buildArea: num(f.buildArea.value), price: num(f.price.value), cost: num(f.cost.value), simple: f.simple.checked } }], 'Unit'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function bphtbCalc(npop, c = devCfg()) { return Math.max(0, Math.round((num(npop) - num(c.npoptkp)) * num(c.bphtb) / 100)); }
function openDevSale(id, unitId) {
  const s0 = id ? byId('devSales', id) : null;
  if (s0) return openDevSaleView(s0);
  const units = DB.devUnits.filter(u => (u.status || 'avail') === 'avail'); if (!units.length) return toast('Tidak ada unit tersedia', 'err'); if (!DB.customers.length) return toast('Tambahkan pelanggan (pembeli) dulu', 'err');
  const u0 = byId('devUnits', unitId) || units[0];
  const m = openModal({ title: 'Pemesanan unit', size: 'lg', body: `<form data-sf onsubmit="return false"><div class="grid g3">${field('Unit', `<select class="input" name="unit">${units.map(u => `<option value="${u.id}" data-price="${num(u.price)}" ${u.id === u0.id ? 'selected' : ''}>${esc(u.code)} · ${esc(u.type || '')} · ${money(num(u.price))}</option>`).join('')}</select>`)}${field('Pembeli', `<select class="input" name="cust">${options(DB.customers, '')}</select>`)}${field('Tanggal pesan (PPJB)', `<input class="input" type="date" name="date" value="${todayISO()}">`)}
    ${field('Harga', `<input class="input num" type="number" name="price" value="${num(u0.price)}">`)}${field('Diskon', '<input class="input num" type="number" name="discount" value="0">')}${field('PPN (%)', `<input class="input num" type="number" step="any" name="ppn" value="${num(DB.company.taxRate)}" title="0 bila dibebaskan (rumah sederhana) atau PPN DTP">`)}
    ${field('Tanda jadi', '<input class="input num" type="number" name="bookingFee" value="5000000">')}${field('Uang muka (% dari harga)', '<input class="input num" type="number" step="any" name="dpPct" value="20">')}${field('Uang muka dicicil (kali)', '<input class="input num" type="number" name="dpN" value="3">')}
    ${field('Skema pelunasan', '<select class="input" name="scheme"><option value="kpr">KPR bank</option><option value="cash">Tunai bertahap</option></select>')}${field('Bank KPR / jumlah angsuran', '<input class="input" name="kprBank" placeholder="BTN / 12">')}${field('Jatuh tempo pertama', `<input class="input" type="date" name="firstDue" value="${addDays(todayISO(), 30)}">`)}</div><div data-sch></div></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan pemesanan & tagih tanda jadi</button>' });
  const f = $('[data-sf]', m.el);
  const get = () => ({ unitId: f.unit.value, customerId: f.cust.value, date: f.date.value, price: num(f.price.value), discount: num(f.discount.value), ppn: num(f.ppn.value), bookingFee: num(f.bookingFee.value), dpPct: num(f.dpPct.value), dpN: num(f.dpN.value), scheme: f.scheme.value, kprBank: f.scheme.value === 'kpr' ? f.kprBank.value.trim() : '', instN: f.scheme.value === 'cash' ? num(f.kprBank.value) || 1 : 0, firstDue: f.firstDue.value });
  const draw = () => { const s = get(), S = devSchedule(s), npop = s.price - s.discount; $('[data-sch]', f).innerHTML = dataTable([{ h: 'Jatuh tempo', f: x => fmtDate(x.due) }, { h: 'Keterangan', f: x => esc(x.desc) }, { h: 'Jumlah', cls: 'num', f: x => money(x.amount) }, { h: '+PPN', cls: 'num', f: x => money(Math.round(x.amount * (1 + s.ppn / 100))) }], S) + `<p class="small">Total ${money(sum(S, x => x.amount))} · BPHTB ditanggung pembeli ±${money(bphtbCalc(npop))} (${devCfg().bphtb}% × (NPOP − NPOPTKP ${money(devCfg().npoptkp)}))</p>`; };
  f.unit.addEventListener('change', () => { f.price.value = f.unit.selectedOptions[0].dataset.price; draw(); }); f.addEventListener('input', draw); f.addEventListener('change', draw); draw();
  $('[data-ok]', m.el).onclick = async () => {
    const s = { ...get(), id: uid(), status: 'active', created: new Date().toISOString() }, u = byId('devUnits', s.unitId); s.pphRate = u.simple ? 1 : 2.5; s.schedule = devSchedule(s);
    if (!(s.price > 0)) return toast('Isi harga', 'err'); if (!await closeGuard([s.date])) return;
    const bills = devBillOps(s, s.schedule.filter(x => x.id === 'bf'), s.date);
    try { await commitBatch([{ coll: 'devSales', data: s }, { coll: 'devUnits', data: { ...u, status: 'booked' } }, ...bills], 'Pemesanan ' + u.code); m.close(); toast(`Unit ${u.code} dipesan${bills.length ? ' · faktur tanda jadi dibuat' : ''}`); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openDevSaleView(s) {
  const u = byId('devUnits', s.unitId) || {}, St = devStatus(s), I = devInvs(s), w = can('write'), billedIds = new Set(I.map(i => i.devItem)), today = todayISO();
  const due = (s.schedule || []).filter(x => !billedIds.has(x.id));
  const m = openModal({ title: `Unit ${u.code} · ${getCustomer(s.customerId)?.name || ''}`, size: 'lg', body: `<div class="kpis row"><div class="kpi"><span>Harga</span><b>${money(St.price)}</b></div><div class="kpi"><span>Ditagih (DPP)</span><b>${money(St.billed)}</b></div><div class="kpi"><span>Dibayar</span><b>${money(St.paid)}</b></div><div class="kpi"><span>Status</span><b>${DEV_ST[u.status]?.[0] || ''}</b></div></div>` +
    dataTable([{ h: 'Jatuh tempo', f: x => fmtDate(x.due) }, { h: 'Keterangan', f: x => esc(x.desc) }, { h: 'Jumlah', cls: 'num', f: x => money(x.amount) }, { h: 'Faktur', f: x => { const i = I.find(i => i.devItem === x.id); return i ? `<a href="#" data-open="invoice" data-id="${i.id}">${esc(i.number)}</a> ${invoiceBalance(i) < 0.5 ? '<span class="pill st-paid">Lunas</span>' : `<span class="muted small">sisa ${money(invoiceBalance(i))}</span>`}` : x.due <= today ? '<span class="pill st-partial">Jatuh tempo</span>' : '—'; } }], s.schedule || []) +
    `<p class="muted small">${s.scheme === 'kpr' ? 'Pencairan KPR biasanya diterima dari bank setelah akad kredit.' : ''} PPh final ${num(s.pphRate) || 2.5}% atas setiap pembayaran dibukukan per bulan di tab PPh final.</p>`,
    footer: `<button class="btn" data-close>Tutup</button>${w && due.length ? `<button class="btn" data-dsbill>Tagih jatuh tempo (${due.filter(x => x.due <= addDays(today, 14)).length || due.length})</button>` : ''}${w && u.status === 'booked' ? '<button class="btn" data-dsakad>Catat akad (AJB)</button>' : ''}${w && u.status !== 'handed' ? '<button class="btn primary" data-dshand>Serah terima</button>' : ''}` });
  const b = $('[data-dsbill]', m.el); if (b) b.onclick = async () => {
    const items = due.filter(x => x.due <= addDays(today, 14)); const pick = items.length ? items : due.slice(0, 1);
    try { await commitBatch(devBillOps(s, pick, today), 'Tagihan unit'); m.close(); toast(`${pick.length} faktur dibuat`); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
  const ak = $('[data-dsakad]', m.el); if (ak) ak.onclick = async () => { const d = prompt('Tanggal akad / AJB (YYYY-MM-DD)', today); if (!d) return; try { await commitBatch([{ coll: 'devSales', data: { ...s, akadDate: d } }, { coll: 'devUnits', data: { ...u, status: 'sold' } }], 'Akad'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
  const h = $('[data-dshand]', m.el); if (h) h.onclick = async () => {
    if (St.paid < St.billed * 0.999 && !confirm('Masih ada tagihan yang belum lunas. Tetap serah terima?')) return;
    if (!await closeGuard([today])) return;
    try { await commitBatch(devHandoverOps(s, today), 'Serah terima'); m.close(); toast('Serah terima dicatat · pendapatan & HPP diakui'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function devPphJournal(period, alloc = numberAllocator()) {
  const R = devPphMonth(period);
  return { id: uid(), number: alloc('journal'), date: monthEnd(period + '-01'), memo: `PPh final pengalihan tanah/bangunan ${periodName(period)}`, devPphPeriod: period, created: new Date().toISOString(),
    lines: [{ acct: sysAcct('pph_dev').id, debit: R.total, credit: 0, desc: `PPh final ${R.rows.length} pembeli` }, { acct: sysAcct('pph42').id, debit: 0, credit: R.total, desc: 'Utang PPh 4(2) pengalihan ' + periodName(period) }] };
}

CLICK_EXT.push(
  ['[data-cons]', (x, e, { W }) => W(() => openCons(x.dataset.cons || null))],
  ['[data-cons-op]', (x, e, { W }) => W(() => openConsOpname(x.dataset.consOp))],
  ['[data-cons-bill]', (x, e, { W }) => W(() => { const [id, k] = x.dataset.consBill.split('|'); return consBill(id, k); })],
  ['[data-cons-pph]', (x, e, { W }) => W(async () => {
    const [cid, iid] = x.dataset.consPph.split('|'), c = byId('consProjects', cid), inv = byId('invoices', iid), d = prompt('Tanggal pembayaran/pemotongan (YYYY-MM-DD)', todayISO()); if (!d) return;
    const doc = consPphDoc(c, inv, d); if (doc.lines[0].rate > invoiceBalance(inv) + 0.5) return toast('PPh melebihi sisa faktur', 'err'); if (!await closeGuard([d])) return;
    try { await commitBatch([{ coll: 'creditMemos', data: doc }], 'PPh 4(2)'); toast('Potongan PPh 4(2) dicatat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  })],
  ['[data-dev-unit]', (x, e, { W }) => { e.preventDefault(); return W(() => openDevUnit(x.dataset.devUnit || null)); }],
  ['[data-dev-sale]', (x, e, { W }) => { e.preventDefault(); return W(() => openDevSale(x.dataset.devSale || null)); }],
  ['[data-dev-pph]', (x, e, { W }) => W(async () => { const p = x.dataset.devPph; if (!await closeGuard([monthEnd(p + '-01')])) return; try { await commitBatch([{ coll: 'journals', data: devPphJournal(p) }], 'PPh final'); toast('Utang PPh final dibukukan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-dev-cfg]', (x, e, { A }) => A(async () => { const c = devCfg(), v = prompt('NPOPTKP daerah (Rp) dan tarif BPHTB (%) — pisahkan koma', `${c.npoptkp},${c.bphtb}`); if (!v) return; const [a, b] = v.split(',').map(num); try { await saveCompany({ ...DB.company, developer: { ...c, npoptkp: a, bphtb: b || 5 } }); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
);
