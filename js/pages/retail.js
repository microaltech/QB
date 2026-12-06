'use strict';
/* =========================================================
   Batch S (ritel) — shift kasir & laci kas, poin pelanggan,
   voucher diskon, dan kartu hadiah
   ========================================================= */
SYS_ACCOUNTS.push(
  ['a2420', '2-2420', 'Utang Kartu Hadiah', 'ocl', 'giftcard'],
  ['a6130', '6-6130', 'Selisih Kas Kasir', 'expense', 'cash_short'],
  ['a6410', '6-6410', 'Beban Program Loyalitas', 'expense', 'loyalty'],
);
if (!LINE_META.includes('gcCode')) LINE_META.push('gcCode', 'vCode', 'pts');

/* ---------- Shift kasir ---------- */
const DENOMS = [100000, 50000, 20000, 10000, 5000, 2000, 1000, 500, 200, 100];
const posCfg = () => ({ requireShift: false, ...(DB.company.pos || {}) });
const myShift = () => DB.shifts.find(s => s.status === 'open' && s.userId === (API.user?.id || 'local'));
const shiftSales = sh => DB.salesReceipts.filter(d => d.shiftId === sh.id);
function shiftSummary(sh) {
  const sales = shiftSales(sh), byMethod = {};
  for (const d of sales) { const t = salesTotals(d).total; byMethod[d.method || 'Tunai'] = round2((byMethod[d.method || 'Tunai'] || 0) + t); }
  const cashSales = round2(sum(sales.filter(d => (d.method || 'Tunai') === 'Tunai' && d.depositAcct === sh.cashAcct), d => salesTotals(d).total));
  const ins = round2(sum((sh.moves || []).filter(m => m.kind === 'in'), m => m.amount)), outs = round2(sum((sh.moves || []).filter(m => m.kind === 'out'), m => m.amount));
  const expected = round2(num(sh.float) + cashSales + ins - outs);
  return { count: sales.length, total: round2(sum(sales, d => salesTotals(d).total)), byMethod, cashSales, ins, outs, expected, diff: sh.status === 'closed' ? round2(num(sh.counted) - num(sh.expected)) : null };
}
function shiftBar() {
  const sh = myShift(), w = can('write') || (typeof PERMS !== 'undefined' && API.user && PERMS.effective(API.user).pos === 'edit');
  if (!sh) return `<div class="shift-bar ${posCfg().requireShift ? 'warn' : ''}">${icon('lock', 16)} <span>Belum ada shift terbuka${posCfg().requireShift ? ' — wajib dibuka sebelum berjualan' : ''}</span>${w ? '<button class="btn sm primary" data-shift-open>Buka shift</button>' : ''}</div>`;
  const s = shiftSummary(sh);
  return `<div class="shift-bar ok">${icon('check', 16)} <span><b>${esc(sh.number)}</b> · ${esc(sh.cashier)}${sh.loc ? ' · ' + esc(className(sh.loc)) : ''} · sejak ${new Date(sh.openedAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })} · ${s.count} transaksi · ${money(s.total)}</span>
    <button class="btn sm" data-shift-move>Kas masuk/keluar</button><button class="btn sm primary" data-shift-close="${sh.id}">Tutup shift</button></div>`;
}
const cashAccts = () => DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
async function openShift() {
  const locs = DB.classes.filter(c => c.kind === 'location' && c.active !== false);
  const m = openModal({ title: 'Buka shift kasir', body: `<form data-so class="grid g2">
      ${field('Kasir', `<input class="input" value="${esc(API.user?.name || '')}" disabled>`)}
      ${locs.length ? field('Outlet / lokasi', `<select class="input" name="loc">${options(locs, '', { blank: '—' })}</select>`) : '<div></div>'}
      ${field('Akun laci kas', `<select class="input" name="cashAcct">${options(cashAccts(), posCfg().cashAcct || cashAccts()[0]?.id, { label: acctLabel })}</select>`)}
      ${field('Modal awal (uang kembalian)', `<input class="input num" type="number" step="any" name="float" value="${num(posCfg().float) || 0}">`)}</form>
      <p class="muted small">Modal awal adalah uang di laci saat shift dimulai (sudah tercatat di akun laci kas). Penjualan tunai selama shift masuk ke akun ini.</p>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-so-ok>Buka shift</button>' });
  $('[data-so-ok]', m.el).onclick = async () => {
    const f = $('[data-so]', m.el);
    if (myShift()) return toast('Anda masih punya shift terbuka', 'err');
    const sh = { id: uid(), number: nextNumber('shift'), userId: API.user?.id || 'local', cashier: API.user?.name || '', loc: f.loc?.value || '', cashAcct: f.cashAcct.value, float: round2(num(f.float.value)),
      openedAt: new Date().toISOString(), openDate: todayISO(), date: todayISO(), status: 'open', moves: [] };
    try { await putRecord('shifts', sh); m.close(); toast(`Shift ${sh.number} dibuka`); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
async function shiftMove() {
  const sh = myShift(); if (!sh) return;
  const accts = DB.accounts.filter(a => ['expense', 'oe', 'cogs', 'bank', 'oi', 'income', 'equity', 'ocl', 'oca'].includes(a.type) && a.id !== sh.cashAcct && a.active !== false);
  const m = openModal({ title: 'Kas masuk / keluar', body: `<form data-sm class="grid g2">
      ${field('Jenis', '<select class="input" name="kind"><option value="out">Kas keluar (beli keperluan, setor ke kantor)</option><option value="in">Kas masuk (tambahan uang kembalian)</option></select>')}
      ${field('Jumlah', '<input class="input num" type="number" step="any" name="amount">')}
      ${field('Akun lawan', `<select class="input" name="acct">${options(accts, sysAcct('expense')?.id || '', { label: acctLabel })}</select>`)}
      ${field('Keterangan', '<input class="input" name="note" placeholder="mis. beli es batu">')}</form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-sm-ok>Catat</button>' });
  $('[data-sm-ok]', m.el).onclick = async () => {
    const f = $('[data-sm]', m.el), amt = round2(num(f.amount.value)); if (!(amt > 0)) return toast('Isi jumlah', 'err');
    const cur = DB.shifts.find(x => x.id === sh.id);
    try { await putRecord('shifts', { ...cur, moves: [...(cur.moves || []), { at: new Date().toISOString(), date: todayISO(), kind: f.kind.value, amount: amt, acct: f.acct.value, note: f.note.value.trim() }] }); m.close(); toast('Dicatat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
async function closeShift(id) {
  const sh = DB.shifts.find(x => x.id === id); if (!sh || sh.status !== 'open') return;
  const s = shiftSummary(sh), banks = cashAccts().filter(a => a.id !== sh.cashAcct);
  const m = openModal({ title: `Tutup shift ${esc(sh.number)}`, size: 'lg', body: `<div class="grid g2"><div>
      <table class="table compact"><tbody>${Object.entries(s.byMethod).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num">${money(v)}</td></tr>`).join('') || '<tr><td colspan="2" class="muted">Belum ada penjualan</td></tr>'}
      <tr><td><b>Total penjualan (${s.count})</b></td><td class="num"><b>${money(s.total)}</b></td></tr></tbody></table>
      <table class="table compact"><tbody><tr><td>Modal awal</td><td class="num">${money(sh.float)}</td></tr><tr><td>+ Penjualan tunai</td><td class="num">${money(s.cashSales)}</td></tr>
      <tr><td>+ Kas masuk</td><td class="num">${money(s.ins)}</td></tr><tr><td>− Kas keluar</td><td class="num">${money(s.outs)}</td></tr><tr><td><b>Seharusnya di laci</b></td><td class="num"><b>${money(s.expected)}</b></td></tr></tbody></table></div>
      <form data-sc><h4>Hitung uang di laci</h4><table class="table compact denoms"><tbody>${DENOMS.map(d => `<tr><td>${_nf.format(d)}</td><td>×</td><td><input class="input num xs" type="number" min="0" name="d${d}" placeholder="0"></td><td class="num" data-dv="${d}"></td></tr>`).join('')}</tbody></table>
      ${field('Total dihitung', '<input class="input num" type="number" step="any" name="counted">')}
      <div class="pos-change" data-sc-diff></div>
      ${banks.length ? `<div class="grid g2">${field('Setor ke bank', `<select class="input" name="depAcct"><option value="">— Tidak disetor —</option>${options(banks, '', { label: acctLabel })}</select>`)}${field('Jumlah setoran', '<input class="input num" type="number" step="any" name="depAmt" placeholder="sisakan modal">')}</div>` : ''}
      ${field('Catatan', '<input class="input" name="note">')}</form></div>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-sc-ok>Tutup shift</button>' });
  const f = $('[data-sc]', m.el);
  const upd = e => {
    if (e && e.target.name && e.target.name.startsWith('d')) { let t = 0; for (const d of DENOMS) { const n = num(f['d' + d].value); t += n * d; $(`[data-dv="${d}"]`, f).textContent = n ? _nf.format(n * d) : ''; } f.counted.value = t || ''; }
    const diff = round2(num(f.counted.value) - s.expected);
    $('[data-sc-diff]', f).className = 'pos-change ' + (diff < 0 ? 'neg' : '');
    $('[data-sc-diff]', f).innerHTML = f.counted.value === '' ? '' : diff ? `${diff < 0 ? 'Kurang' : 'Lebih'} <b>${money(Math.abs(diff))}</b>` : 'Pas ✓';
    if (f.depAmt && f.depAcct.value && f.depAmt.dataset.touched !== '1') f.depAmt.value = Math.max(0, round2(num(f.counted.value) - num(posCfg().float)));
  };
  f.addEventListener('input', upd); f.addEventListener('change', upd);
  if (f.depAmt) f.depAmt.addEventListener('input', () => { f.depAmt.dataset.touched = '1'; });
  $('[data-sc-ok]', m.el).onclick = async () => {
    if (f.counted.value === '') return toast('Isi uang yang dihitung', 'err');
    const counted = round2(num(f.counted.value)), dep = f.depAcct?.value ? round2(num(f.depAmt.value)) : 0;
    if (dep < 0 || dep > counted) return toast('Setoran tidak boleh melebihi uang di laci', 'err');
    const diff = round2(counted - s.expected);
    if (Math.abs(diff) > 0.004 && !await confirmDialog(`Ada selisih kas <b>${money(diff)}</b>. Selisih dicatat ke akun <i>Selisih Kas Kasir</i>. Lanjutkan?`, { okText: 'Tutup shift' })) return;
    const denoms = Object.fromEntries(DENOMS.map(d => [d, num(f['d' + d].value)]).filter(([, n]) => n));
    const out = { ...sh, status: 'closed', closedAt: new Date().toISOString(), closeDate: todayISO(), expected: s.expected, counted, denoms, deposit: dep ? { amount: dep, acct: f.depAcct.value } : null, note: f.note.value.trim(), totals: { count: s.count, total: s.total, byMethod: s.byMethod } };
    try { await putRecord('shifts', out); m.close(); toast(`Shift ${sh.number} ditutup`); refresh(); printZReport(out); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function printZReport(sh) {
  const s = shiftSummary(sh), co = DB.company;
  const html = `<div class="receipt58"><div class="c"><b>${esc(co.name)}</b><br>LAPORAN TUTUP SHIFT</div><hr>
    <div>${esc(sh.number)}<span class="r">${esc(sh.cashier)}</span></div>${sh.loc ? `<div>${esc(className(sh.loc))}</div>` : ''}
    <div>Buka<span class="r">${new Date(sh.openedAt).toLocaleString('id-ID')}</span></div><div>Tutup<span class="r">${sh.closedAt ? new Date(sh.closedAt).toLocaleString('id-ID') : '-'}</span></div><hr>
    ${Object.entries(s.byMethod).map(([k, v]) => `<div>${esc(k)}<span class="r">${_nf.format(v)}</span></div>`).join('')}<div><b>Total (${s.count})</b><span class="r"><b>${_nf.format(s.total)}</b></span></div><hr>
    <div>Modal awal<span class="r">${_nf.format(sh.float)}</span></div><div>Tunai<span class="r">${_nf.format(s.cashSales)}</span></div><div>Kas masuk<span class="r">${_nf.format(s.ins)}</span></div><div>Kas keluar<span class="r">-${_nf.format(s.outs)}</span></div>
    <div><b>Seharusnya</b><span class="r"><b>${_nf.format(s.expected)}</b></span></div><div>Dihitung<span class="r">${_nf.format(sh.counted ?? 0)}</span></div><div><b>Selisih</b><span class="r"><b>${_nf.format(round2(num(sh.counted) - s.expected))}</b></span></div>
    ${sh.deposit ? `<div>Setor ${esc(acctName(sh.deposit.acct))}<span class="r">${_nf.format(sh.deposit.amount)}</span></div>` : ''}<hr><div class="c">Tanda tangan kasir & supervisor</div><br><br></div>`;
  const m = openModal({ title: 'Laporan shift ' + esc(sh.number), size: 'sm', body: html, cls: 'printable print-receipt', footer: `<button class="btn" data-close>Tutup</button><button class="btn primary" data-print>${icon('print', 16)} Cetak</button>` });
  $('[data-print]', m.el).onclick = () => window.print();
}
function pageShifts(params) {
  const st = params.status || '', cfg = posCfg(), admin = can('admin');
  const rows = DB.shifts.filter(x => !st || x.status === st).sort((a, b) => String(b.openedAt).localeCompare(String(a.openedAt)));
  return pageHead('Shift Kasir', '<a class="btn primary" href="#/pos">Buka kasir</a>', 'Buka shift dengan modal awal, catat kas masuk/keluar, lalu tutup dengan menghitung uang di laci. Selisih kas dan setoran ke bank dijurnal otomatis.') +
    (admin ? `<form class="filters" data-pos-cfg><label class="check"><input type="checkbox" name="requireShift" ${cfg.requireShift ? 'checked' : ''}> Wajib buka shift sebelum berjualan</label>
      <label class="inline-field"><span>Akun laci kas bawaan</span><select class="input" name="cashAcct">${options(cashAccts(), cfg.cashAcct || '', { label: acctLabel, blank: '—' })}</select></label>
      <label class="inline-field"><span>Modal awal bawaan</span><input class="input num" type="number" name="float" style="width:120px" value="${num(cfg.float) || ''}"></label><button class="btn sm" type="submit">Simpan</button></form>` : '') +
    `<nav class="seg"><a href="#/shifts" class="${!st ? 'active' : ''}">Semua</a><a href="#/shifts?status=open" class="${st === 'open' ? 'active' : ''}">Terbuka</a><a href="#/shifts?status=closed" class="${st === 'closed' ? 'active' : ''}">Ditutup</a></nav>` +
    dataTable([
      { h: 'No.', f: x => `<a href="#" data-shift-view="${x.id}">${esc(x.number)}</a>` },
      { h: 'Kasir', f: x => esc(x.cashier || '') + (x.loc ? `<div class="muted small">${esc(className(x.loc))}</div>` : '') },
      { h: 'Buka', f: x => new Date(x.openedAt).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' }) },
      { h: 'Tutup', f: x => x.closedAt ? new Date(x.closedAt).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' }) : '<span class="pill st-partial">Terbuka</span>' },
      { h: 'Transaksi', cls: 'num', f: x => shiftSummary(x).count },
      { h: 'Penjualan', cls: 'num', f: x => money(shiftSummary(x).total) },
      { h: 'Seharusnya', cls: 'num', f: x => money(x.status === 'closed' ? x.expected : shiftSummary(x).expected) },
      { h: 'Dihitung', cls: 'num', f: x => x.status === 'closed' ? money(x.counted) : '' },
      { h: 'Selisih', cls: 'num', f: x => { if (x.status !== 'closed') return ''; const d = round2(num(x.counted) - num(x.expected)); return d ? `<b class="${d < 0 ? 'neg' : 'pos'}">${money(d)}</b>` : '<span class="pill st-paid">Pas</span>'; } },
      { h: '', cls: 'right', f: x => x.status === 'open' && (admin || x.userId === API.user?.id) ? `<button class="btn sm" data-shift-close="${x.id}">Tutup</button>` : `<button class="btn sm link" data-shift-print="${x.id}">Cetak</button>` },
    ], rows, { empty: 'Belum ada shift. Buka shift dari halaman Kasir.' });
}
/* Jurnal dari shift: kas masuk/keluar, selisih kas, setoran bank */
LEDGER_EXT.push((add, S, cls) => {
  const OS = S('cash_short');
  for (const sh of DB.shifts) {
    const src = { type: 'shift', id: sh.id, num: sh.number, name: sh.cashier || '', memo: 'Shift kasir', proj: '', loc: sh.loc || '' };
    for (const m of sh.moves || []) {
      const d = m.date || sh.openDate, memo = m.note || (m.kind === 'in' ? 'Kas masuk' : 'Kas keluar');
      if (m.kind === 'in') { add(d, sh.cashAcct, num(m.amount), 0, { ...src, memo }); add(d, m.acct, 0, num(m.amount), { ...src, memo }); }
      else { add(d, m.acct, num(m.amount), 0, { ...src, memo }); add(d, sh.cashAcct, 0, num(m.amount), { ...src, memo }); }
    }
    if (sh.status !== 'closed') continue;
    const diff = round2(num(sh.counted) - num(sh.expected)), d = sh.closeDate || sh.openDate;
    if (diff > 0) { add(d, sh.cashAcct, diff, 0, { ...src, memo: 'Kelebihan kas' }); add(d, OS, 0, diff, { ...src, memo: 'Kelebihan kas' }); }
    if (diff < 0) { add(d, OS, -diff, 0, { ...src, memo: 'Kekurangan kas' }); add(d, sh.cashAcct, 0, -diff, { ...src, memo: 'Kekurangan kas' }); }
    if (sh.deposit && num(sh.deposit.amount) > 0) { add(d, sh.deposit.acct, num(sh.deposit.amount), 0, { ...src, memo: 'Setoran kasir' }); add(d, sh.cashAcct, 0, num(sh.deposit.amount), { ...src, memo: 'Setoran kasir' }); }
  }
});
TXN_EXT.push(push => DB.shifts.forEach(d => push('shift', { ...d, date: d.closeDate || d.openDate }, { party: d.cashier || '', total: d.status === 'closed' ? num(d.counted) : 0, status: d.status === 'closed' ? { key: 'closed', label: 'Ditutup' } : { key: 'open', label: 'Terbuka' }, memo: d.note || '' })));
OPEN_EXT.shift = id => { const sh = DB.shifts.find(x => x.id === id); if (sh) printZReport(sh); };

/* ---------- Poin, voucher, kartu hadiah ---------- */
const loyCfg = () => ({ enabled: false, earnPer: 10000, pointValue: 100, minRedeem: 0, since: '', ...(DB.company.loyalty || {}) });
const isWalkIn = id => !!getCustomer(id)?.posDefault;
function pointsEarnedOf(d) {
  const c = loyCfg(); if (!c.enabled || !d.customerId || isWalkIn(d.customerId) || (c.since && d.date < c.since)) return 0;
  if (d.pointsEarned != null) return num(d.pointsEarned);
  const base = salesTotals({ ...d, lines: (d.lines || []).filter(l => !l.gcCode && !l.pts) }).total * fx(d);
  return num(c.earnPer) > 0 ? Math.floor(base / num(c.earnPer)) : 0;
}
function customerPoints(custId) {
  let earned = 0, used = 0;
  for (const d of DB.salesReceipts) if (d.customerId === custId) { earned += pointsEarnedOf(d); used += sum(d.lines || [], l => num(l.pts)); }
  for (const d of DB.invoices) if (d.customerId === custId) { if (invoiceBalance(d) <= 0.004) earned += pointsEarnedOf(d); used += sum(d.lines || [], l => num(l.pts)); }
  const adj = num(getCustomer(custId)?.pointsAdj);
  return { earned, used, adj, balance: Math.max(0, Math.round(earned - used + adj)) };
}
const findVoucher = code => DB.vouchers.find(v => String(v.code).toUpperCase() === String(code || '').trim().toUpperCase());
const voucherUses = code => [...DB.salesReceipts, ...DB.invoices].filter(d => (d.lines || []).some(l => l.vCode === code)).length;
function giftBalance(v) {
  let used = 0;
  for (const d of [...DB.salesReceipts, ...DB.invoices]) for (const l of d.lines || []) if (l.gcCode === v.code && !l.gcIssue) used += -lineAmount(l);
  return round2(num(v.initial) - used);
}
/* Nilai voucher untuk subtotal tertentu; null + alasan bila tidak berlaku */
function voucherValue(v, subtotal, today = todayISO()) {
  if (!v || v.kind !== 'voucher' || v.active === false) return { err: 'Voucher tidak aktif' };
  if (v.validFrom && today < v.validFrom) return { err: 'Voucher belum berlaku' };
  if (v.validTo && today > v.validTo) return { err: 'Voucher sudah kedaluwarsa' };
  if (num(v.maxUses) && voucherUses(v.code) >= num(v.maxUses)) return { err: 'Kuota voucher habis' };
  if (num(v.minSpend) && subtotal < num(v.minSpend)) return { err: `Minimal belanja ${money(v.minSpend)}` };
  let amt = v.type === 'pct' ? subtotal * num(v.value) / 100 : num(v.value);
  if (num(v.maxDisc)) amt = Math.min(amt, num(v.maxDisc));
  return { amount: round2(Math.min(amt, subtotal)) };
}
/* Baris penyesuaian di POS (urut: voucher → poin → kartu hadiah) */
POS_ADJ_LINES.push((s, lines) => {
  const out = [], adj = s.adj || [];
  const tot = () => salesTotals({ lines: [...lines, ...out], discountPct: 0, taxRate: DB.company.taxRate });
  for (const a of adj.filter(x => x.kind === 'voucher')) {
    const v = findVoucher(a.code), r = voucherValue(v, sum([...lines, ...out].filter(l => !l.vCode), l => lineAmount(l)));
    a.err = r.err || ''; if (r.err || !r.amount) continue;
    out.push({ itemId: '', desc: `Voucher ${v.code}${v.name ? ' · ' + v.name : ''}`, qty: 1, rate: -r.amount, taxable: true, incAcct: sysAcct('discount')?.id, vCode: v.code });
  }
  for (const a of adj.filter(x => x.kind === 'points')) {
    const c = loyCfg(), bal = s.customerId ? customerPoints(s.customerId).balance : 0;
    const pts = Math.min(Math.round(num(a.points)), bal, Math.floor(tot().total / (num(c.pointValue) || 1)));
    a.err = pts > 0 ? '' : 'Poin tidak cukup'; if (!(pts > 0)) continue;
    out.push({ itemId: '', desc: `Tukar ${pts} poin`, qty: 1, rate: -round2(pts * num(c.pointValue)), taxable: true, incAcct: sysAcct('loyalty')?.id, pts });
  }
  for (const a of adj.filter(x => x.kind === 'gift')) {
    const v = findVoucher(a.code), bal = v && v.kind === 'giftcard' && v.active !== false && (!v.expires || v.expires >= todayISO()) ? giftBalance(v) : 0;
    const amt = round2(Math.min(bal, tot().total)); a.err = amt > 0 ? '' : 'Saldo kartu hadiah habis/tidak berlaku'; if (!(amt > 0)) continue;
    out.push({ itemId: '', desc: `Kartu hadiah ${v.code} (sisa ${_nf.format(bal - amt)})`, qty: 1, rate: -amt, taxable: false, incAcct: sysAcct('giftcard')?.id, gcCode: v.code });
  }
  return out;
});
function posExtraHTML(s) {
  const c = loyCfg(), pts = c.enabled && s.customerId && !isWalkIn(s.customerId) ? customerPoints(s.customerId).balance : 0;
  const adj = s.adj || [];
  return `<div class="pos-adj">${shiftBar()}
    ${DB.vouchers.length || c.enabled ? `<div class="input-group"><input class="input" data-pos-code placeholder="Kode voucher / kartu hadiah"><button class="btn sm" type="button" data-pos-code-apply>Pakai</button></div>` : ''}
    ${adj.map((a, i) => `<div class="pos-adj-item ${a.err ? 'neg' : ''}"><span>${a.kind === 'points' ? `Tukar poin` : esc(a.code)}${a.err ? ' — ' + esc(a.err) : ''}</span><button class="icon-btn" data-pos-adj-del="${i}" title="Hapus">×</button></div>`).join('')}
    ${pts > 0 && !adj.some(a => a.kind === 'points') ? `<div class="pos-adj-item"><span>Poin pelanggan: <b>${_nf.format(pts)}</b> (= ${money(pts * num(c.pointValue))})</span>${pts >= num(c.minRedeem) ? `<button class="btn sm" data-pos-pts="${pts}">Pakai poin</button>` : `<span class="muted small">min. ${_nf.format(c.minRedeem)}</span>`}</div>` : ''}</div>`;
}
async function posBeforeCheckout(s) {
  if (posCfg().requireShift && !myShift()) { toast('Buka shift terlebih dahulu', 'err'); return false; }
  const bad = (s.adj || []).find(a => a.err); if (bad) { toast(`${bad.code || 'Poin'}: ${bad.err}`, 'err'); return false; }
  return true;
}
function posDecorateSale(doc, s) {
  const sh = myShift();
  if (sh) { doc.shiftId = sh.id; if (sh.loc && !doc.locationId) doc.locationId = sh.loc; if (doc.method === 'Tunai') doc.depositAcct = sh.cashAcct; }
  const c = loyCfg();
  if (c.enabled && s.customerId && !isWalkIn(s.customerId)) doc.pointsEarned = pointsEarnedOf({ ...doc, pointsEarned: null });
}
function posReceiptExtra(d) {
  if (!loyCfg().enabled || !d.customerId || isWalkIn(d.customerId)) return '';
  const p = customerPoints(d.customerId);
  return `<hr><div>Poin didapat<span class="r">${_nf.format(num(d.pointsEarned))}</span></div><div>Saldo poin<span class="r">${_nf.format(p.balance)}</span></div>`;
}
document.addEventListener('click', e => {
  const s = typeof POS !== 'undefined' && POS; if (!s) return;
  let el;
  if ((el = e.target.closest('[data-pos-code-apply]'))) {
    const inp = $('[data-pos-code]'), code = inp?.value.trim().toUpperCase(); if (!code) return;
    const v = findVoucher(code); if (!v) { toast('Kode tidak ditemukan', 'err'); return; }
    s.adj = s.adj || [];
    if (s.adj.some(a => a.code === v.code)) { toast('Kode sudah dipakai di transaksi ini', 'err'); return; }
    s.adj.push({ kind: v.kind === 'giftcard' ? 'gift' : 'voucher', code: v.code }); drawPOSCart();
  } else if ((el = e.target.closest('[data-pos-adj-del]'))) { s.adj.splice(+el.dataset.posAdjDel, 1); drawPOSCart(); }
  else if ((el = e.target.closest('[data-pos-pts]'))) { s.adj = s.adj || []; s.adj.push({ kind: 'points', points: num(el.dataset.posPts) }); drawPOSCart(); }
});
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.closest?.('[data-pos-code]')) { e.preventDefault(); $('[data-pos-code-apply]')?.click(); } });

function genCode(prefix) { const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let s = ''; const r = crypto.getRandomValues(new Uint8Array(8)); for (const x of r) s += A[x % A.length]; return prefix + s; }
function pageLoyalty(params) {
  const view = params.view || 'points', c = loyCfg(), admin = can('admin'), w = can('write');
  const seg = `<nav class="seg">${[['points', 'Poin pelanggan'], ['vouchers', 'Voucher'], ['gift', 'Kartu hadiah']].map(([k, l]) => `<a href="#/loyalty?view=${k}" class="${k === view ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  const head = pageHead('Loyalitas & Voucher', view === 'vouchers' && w ? `<button class="btn primary" data-v-new="voucher">${icon('plus', 16)} Voucher baru</button>` : view === 'gift' && w ? `<button class="btn primary" data-gc-sell>${icon('plus', 16)} Jual kartu hadiah</button>` : '', 'Poin belanja untuk pelanggan terdaftar, voucher diskon, dan kartu hadiah (gift card) yang bisa dipakai di kasir.') + tabs(SALES_TABS, '#/loyalty') + seg;
  if (view === 'points') {
    const rows = DB.customers.filter(x => !x.posDefault).map(x => ({ x, p: customerPoints(x.id) })).filter(r => r.p.earned || r.p.used || r.p.adj).sort((a, b) => b.p.balance - a.p.balance);
    return head + `<form class="card filters" data-loy-cfg><label class="check"><input type="checkbox" name="enabled" ${c.enabled ? 'checked' : ''} ${admin ? '' : 'disabled'}> Aktifkan poin belanja</label>
      <label class="inline-field"><span>1 poin tiap belanja Rp</span><input class="input num" type="number" name="earnPer" style="width:110px" value="${c.earnPer}" ${admin ? '' : 'disabled'}></label>
      <label class="inline-field"><span>Nilai 1 poin Rp</span><input class="input num" type="number" name="pointValue" style="width:90px" value="${c.pointValue}" ${admin ? '' : 'disabled'}></label>
      <label class="inline-field"><span>Minimal tukar</span><input class="input num" type="number" name="minRedeem" style="width:90px" value="${c.minRedeem || ''}" ${admin ? '' : 'disabled'}></label>
      <label class="inline-field"><span>Berlaku sejak</span><input class="input" type="date" name="since" value="${esc(c.since || '')}" ${admin ? '' : 'disabled'}></label>
      ${admin ? '<button class="btn sm" type="submit">Simpan</button>' : ''}</form>
      <p class="muted small">Poin didapat dari kuitansi penjualan (termasuk kasir) dan faktur yang sudah lunas, untuk pelanggan terdaftar. Penukaran poin dicatat sebagai potongan ke akun <i>Beban Program Loyalitas</i>.</p>` +
      dataTable([
        { h: 'Pelanggan', f: r => esc(r.x.name) }, { h: 'Didapat', cls: 'num', f: r => _nf.format(r.p.earned) }, { h: 'Ditukar', cls: 'num', f: r => _nf.format(r.p.used) },
        { h: 'Penyesuaian', cls: 'num', f: r => r.p.adj ? _nf.format(r.p.adj) : '' }, { h: 'Saldo', cls: 'num', f: r => `<b>${_nf.format(r.p.balance)}</b>` }, { h: 'Nilai', cls: 'num', f: r => money(r.p.balance * num(c.pointValue)) },
        { h: '', cls: 'right', f: r => w ? `<button class="btn sm link" data-pts-adj="${r.x.id}">Sesuaikan</button>` : '' },
      ], rows, { empty: c.enabled ? 'Belum ada pelanggan yang mengumpulkan poin.' : 'Aktifkan poin belanja untuk mulai.' });
  }
  if (view === 'vouchers') {
    const rows = DB.vouchers.filter(v => v.kind === 'voucher').sort((a, b) => String(b.validTo || '9').localeCompare(String(a.validTo || '9')));
    return head + dataTable([
      { h: 'Kode', f: v => `<b class="mono">${esc(v.code)}</b><div class="muted small">${esc(v.name || '')}</div>` },
      { h: 'Potongan', f: v => v.type === 'pct' ? `${_nf.format(v.value)}%${num(v.maxDisc) ? ' maks. ' + money(v.maxDisc) : ''}` : money(v.value) },
      { h: 'Min. belanja', cls: 'num', f: v => num(v.minSpend) ? money(v.minSpend) : '' },
      { h: 'Berlaku', f: v => `${v.validFrom ? fmtDate(v.validFrom) : ''} – ${v.validTo ? fmtDate(v.validTo) : ''}` },
      { h: 'Dipakai', cls: 'num', f: v => `${voucherUses(v.code)}${num(v.maxUses) ? ' / ' + v.maxUses : ''}` },
      { h: 'Status', f: v => { const r = voucherValue(v, 1e15); return r.err ? `<span class="pill">${esc(r.err)}</span>` : '<span class="pill st-paid">Aktif</span>'; } },
      { h: '', cls: 'right', f: v => w ? `<button class="btn sm link" data-v-edit="${v.id}">Ubah</button>` : '' },
    ], rows, { empty: 'Belum ada voucher.' });
  }
  const rows = DB.vouchers.filter(v => v.kind === 'giftcard').sort((a, b) => String(b.issuedAt).localeCompare(String(a.issuedAt)));
  return head + `<p class="muted small">Kartu hadiah yang dijual dicatat sebagai kewajiban (<i>Utang Kartu Hadiah</i>), bukan pendapatan; pendapatan diakui saat kartu dipakai berbelanja. Sisa saldo yang kedaluwarsa dapat dipindahkan ke pendapatan lain-lain lewat jurnal.</p>` +
    dataTable([
      { h: 'Kode', f: v => `<b class="mono">${esc(v.code)}</b>` }, { h: 'Pemegang', f: v => esc(v.customerId ? partyName('customer', v.customerId) : v.holder || '') },
      { h: 'Terbit', f: v => fmtDate(v.issuedAt) }, { h: 'Kedaluwarsa', f: v => v.expires ? fmtDate(v.expires) : '' },
      { h: 'Nilai awal', cls: 'num', f: v => money(v.initial) }, { h: 'Saldo', cls: 'num', f: v => `<b>${money(giftBalance(v))}</b>` },
      { h: '', cls: 'right', f: v => `<button class="btn sm link" data-gc-print="${v.id}">Cetak</button>${w ? `<button class="btn sm link" data-v-edit="${v.id}">Ubah</button>` : ''}` },
    ], rows, { empty: 'Belum ada kartu hadiah.' });
}
function openVoucherForm(id, kind = 'voucher') {
  const src = DB.vouchers.find(v => v.id === id), v = src ? { ...src } : { kind, code: genCode('V'), name: '', type: 'pct', value: 10, minSpend: 0, maxDisc: 0, validFrom: todayISO(), validTo: '', maxUses: 0, active: true };
  const gc = v.kind === 'giftcard';
  const m = openModal({ title: gc ? 'Kartu hadiah ' + esc(v.code) : src ? 'Ubah voucher' : 'Voucher baru', body: `<form data-vf class="grid g2">
      ${field('Kode', `<input class="input mono" name="code" value="${esc(v.code)}" ${src && voucherUses(src.code) ? 'disabled' : ''}>`)}
      ${gc ? field('Kedaluwarsa', `<input class="input" type="date" name="expires" value="${esc(v.expires || '')}">`) : field('Nama / keterangan', `<input class="input" name="name" value="${esc(v.name || '')}" placeholder="mis. Promo Lebaran">`)}
      ${gc ? '' : `${field('Jenis potongan', `<select class="input" name="type"><option value="pct" ${v.type === 'pct' ? 'selected' : ''}>Persen (%)</option><option value="amount" ${v.type === 'amount' ? 'selected' : ''}>Nominal (Rp)</option></select>`)}
      ${field('Nilai', `<input class="input num" type="number" step="any" name="value" value="${v.value}">`)}${field('Potongan maksimum (untuk %)', `<input class="input num" type="number" name="maxDisc" value="${v.maxDisc || ''}">`)}
      ${field('Minimal belanja', `<input class="input num" type="number" name="minSpend" value="${v.minSpend || ''}">`)}${field('Berlaku dari', `<input class="input" type="date" name="validFrom" value="${esc(v.validFrom || '')}">`)}
      ${field('Berlaku s/d', `<input class="input" type="date" name="validTo" value="${esc(v.validTo || '')}">`)}${field('Kuota pemakaian (0 = tanpa batas)', `<input class="input num" type="number" name="maxUses" value="${v.maxUses || ''}">`)}`}
      <label class="check"><input type="checkbox" name="active" ${v.active !== false ? 'checked' : ''}> Aktif</label></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-vf-ok>Simpan</button>' });
  $('[data-vf-ok]', m.el).onclick = async () => {
    const f = $('[data-vf]', m.el), code = (f.code.disabled ? v.code : f.code.value).trim().toUpperCase();
    if (!/^[A-Z0-9-]{3,24}$/.test(code)) return toast('Kode 3–24 karakter huruf/angka', 'err');
    if (DB.vouchers.some(x => x.id !== src?.id && x.code === code)) return toast('Kode sudah dipakai', 'err');
    const out = gc ? { ...v, code, expires: f.expires.value, active: f.active.checked } : { ...v, id: v.id || uid(), code, name: f.name.value.trim(), type: f.type.value, value: num(f.value.value), maxDisc: num(f.maxDisc.value), minSpend: num(f.minSpend.value), validFrom: f.validFrom.value, validTo: f.validTo.value, maxUses: Math.round(num(f.maxUses.value)), active: f.active.checked };
    if (!gc && (!(out.value > 0) || (out.type === 'pct' && out.value > 100))) return toast('Nilai potongan tidak valid', 'err');
    try { await putRecord('vouchers', out); m.close(); toast('Tersimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
async function sellGiftCard() {
  const m = openModal({ title: 'Jual kartu hadiah', body: `<form data-gs class="grid g2">
      ${field('Nilai kartu', '<input class="input num" type="number" step="any" name="value" value="100000">')}${field('Kode', `<input class="input mono" name="code" value="${genCode('GC')}">`)}
      ${field('Pembeli (opsional)', `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false && !c.posDefault), '', { blank: '—' })}</select>`)}${field('Kedaluwarsa', `<input class="input" type="date" name="expires" value="${addDays(todayISO(), 365)}">`)}
      ${field('Dibayar dengan', `<select class="input" name="method">${['Tunai', 'QRIS', 'Kartu debit', 'Transfer bank'].map(x => `<option>${x}</option>`).join('')}</select>`)}${field('Masuk ke', `<select class="input" name="acct">${options(cashAccts(), cashAccts()[0]?.id, { label: acctLabel })}</select>`)}</form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-gs-ok>Jual</button>' });
  $('[data-gs-ok]', m.el).onclick = async () => {
    const f = $('[data-gs]', m.el), val = round2(num(f.value.value)), code = f.code.value.trim().toUpperCase();
    if (!(val > 0)) return toast('Isi nilai kartu', 'err');
    if (!/^[A-Z0-9-]{3,24}$/.test(code) || findVoucher(code)) return toast('Kode tidak valid atau sudah dipakai', 'err');
    const ops = []; let cust = f.customerId.value;
    if (!cust) { let walk = DB.customers.find(c => c.posDefault); if (!walk) { walk = { id: uid(), name: 'Pelanggan Umum (Kasir)', posDefault: true, terms: 0, active: true }; ops.push({ coll: 'customers', data: walk }); } cust = walk.id; }
    const doc = { id: uid(), created: new Date().toISOString(), number: nextNumber('salesReceipt'), date: todayISO(), customerId: cust, method: f.method.value, depositAcct: f.acct.value, taxRate: 0, discountPct: 0, memo: 'Penjualan kartu hadiah ' + code, note: '',
      lines: [{ itemId: '', desc: `Kartu hadiah ${code}`, qty: 1, rate: val, taxable: false, incAcct: sysAcct('giftcard')?.id, gcCode: code, gcIssue: true }] };
    const v = { id: uid(), kind: 'giftcard', code, initial: val, issuedAt: todayISO(), expires: f.expires.value, customerId: f.customerId.value, saleId: doc.id, active: true };
    ops.push({ coll: 'salesReceipts', data: doc }, { coll: 'vouchers', data: v });
    try { await commitBatch(ops, 'Jual kartu hadiah ' + code); m.close(); toast(`Kartu hadiah ${code} terjual`); refresh(); printGiftCard(v); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function printGiftCard(v) {
  const co = DB.company;
  const m = openModal({ title: 'Kartu hadiah ' + esc(v.code), size: 'md', cls: 'printable', body: `<div class="gift-card"><div class="gc-co">${esc(co.name)}</div><div class="gc-title">KARTU HADIAH</div><div class="gc-val">${money(v.initial)}</div>
      ${typeof CODE128 !== 'undefined' ? CODE128.svg(v.code, { h: 40, mod: 1.6 }) : ''}<div class="gc-code mono">${esc(v.code)}</div>${v.expires ? `<div class="gc-exp">Berlaku s/d ${fmtDateLong(v.expires)}</div>` : ''}</div>`,
    footer: `<button class="btn" data-close>Tutup</button><button class="btn primary" data-print>${icon('print', 16)} Cetak</button>` });
  $('[data-print]', m.el).onclick = () => window.print();
}
async function adjustPoints(custId) {
  const c = getCustomer(custId); if (!c) return;
  const v = await promptDialog(`Tambah/kurangi poin ${esc(c.name)} (mis. 50 atau -20). Saldo sekarang ${customerPoints(custId).balance}.`, { title: 'Sesuaikan poin', type: 'number' });
  if (v === null || !num(v)) return;
  try { await putRecord('customers', { ...c, pointsAdj: Math.round(num(c.pointsAdj) + num(v)) }); toast('Poin disesuaikan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
}

/* ---------- Pendaftaran ---------- */
SALES_TABS.splice(SALES_TABS.findIndex(t => t[0] === '#/price-lists') + 1, 0, ['#/loyalty', 'Loyalitas &amp; voucher']);
CLICK_EXT.push(
  ['[data-shift-open]', (x, e, { W }) => W(openShift)],
  ['[data-shift-move]', (x, e, { W }) => W(shiftMove)],
  ['[data-shift-close]', x => { closeShift(x.dataset.shiftClose); return true; }],
  ['[data-shift-print]', x => { const sh = DB.shifts.find(s => s.id === x.dataset.shiftPrint); if (sh) printZReport(sh); return true; }],
  ['[data-shift-view]', x => { const sh = DB.shifts.find(s => s.id === x.dataset.shiftView); if (sh) printZReport(sh); return true; }],
  ['[data-v-new]', (x, e, { W }) => W(() => openVoucherForm(null, x.dataset.vNew))],
  ['[data-v-edit]', (x, e, { W }) => W(() => openVoucherForm(x.dataset.vEdit))],
  ['[data-gc-sell]', (x, e, { W }) => W(sellGiftCard)],
  ['[data-gc-print]', x => { const v = DB.vouchers.find(y => y.id === x.dataset.gcPrint); if (v) printGiftCard(v); return true; }],
  ['[data-pts-adj]', (x, e, { W }) => W(() => adjustPoints(x.dataset.ptsAdj))],
);
document.addEventListener('submit', async e => {
  const f = e.target.closest?.('[data-loy-cfg], [data-pos-cfg]'); if (!f) return; e.preventDefault();
  const patch = f.matches('[data-loy-cfg]')
    ? { loyalty: { enabled: f.enabled.checked, earnPer: Math.max(1, num(f.earnPer.value)), pointValue: Math.max(0, num(f.pointValue.value)), minRedeem: Math.max(0, Math.round(num(f.minRedeem.value))), since: f.since.value || (f.enabled.checked && !loyCfg().enabled ? todayISO() : '') } }
    : { pos: { ...posCfg(), requireShift: f.requireShift.checked, cashAcct: f.cashAcct.value, float: Math.max(0, num(f.float.value)) } };
  try { await saveCompany({ ...DB.company, ...patch }); toast('Pengaturan disimpan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
});
REPORTS.push({ group: 'Kasir & loyalitas', items: [
  ['shift_report', 'Rekap Shift Kasir', 'Penjualan per metode, kas seharusnya, dihitung, dan selisih per shift/kasir.'],
  ['gift_liab', 'Saldo Kartu Hadiah & Poin', 'Kewajiban kartu hadiah yang belum dipakai dan saldo poin pelanggan.'],
] });
Object.assign(REPORT_META, { shift_report: { title: 'Rekap Shift Kasir', desc: '' }, gift_liab: { title: 'Saldo Kartu Hadiah & Poin', desc: '' } });
ASOF_REPORTS.push('gift_liab');
Object.assign(REPORT_EXT, {
  shift_report(r, { range }) {
    const rows = DB.shifts.filter(x => (x.closeDate || x.openDate) >= range.from && (x.closeDate || x.openDate) <= range.to).sort((a, b) => String(a.openedAt).localeCompare(String(b.openedAt)));
    const cols = [{ h: 'Shift', f: x => esc(x.number), csv: x => x.number }, { h: 'Kasir', f: x => esc(x.cashier || ''), csv: x => x.cashier || '' }, { h: 'Lokasi', f: x => esc(className(x.loc)), csv: x => className(x.loc) },
      { h: 'Tanggal', f: x => fmtDate(x.openDate), csv: x => x.openDate }, { h: 'Transaksi', cls: 'num', f: x => shiftSummary(x).count, csv: x => shiftSummary(x).count },
      { h: 'Penjualan', cls: 'num', f: x => money(shiftSummary(x).total, false), csv: x => shiftSummary(x).total }, { h: 'Tunai', cls: 'num', f: x => money(shiftSummary(x).cashSales, false), csv: x => shiftSummary(x).cashSales },
      { h: 'Seharusnya', cls: 'num', f: x => money(shiftSummary(x).expected, false), csv: x => shiftSummary(x).expected }, { h: 'Dihitung', cls: 'num', f: x => x.status === 'closed' ? money(x.counted, false) : 'terbuka', csv: x => x.status === 'closed' ? x.counted : '' },
      { h: 'Selisih', cls: 'num', f: x => x.status === 'closed' ? money(round2(num(x.counted) - num(x.expected)), false) : '', csv: x => x.status === 'closed' ? round2(num(x.counted) - num(x.expected)) : '' }];
    const closed = rows.filter(x => x.status === 'closed');
    r.html = gridTable(cols, rows, `<tr class="k-grand"><td colspan="5">Total</td><td class="num">${money(sum(rows, x => shiftSummary(x).total), false)}</td><td class="num">${money(sum(rows, x => shiftSummary(x).cashSales), false)}</td><td></td><td></td><td class="num">${money(sum(closed, x => round2(num(x.counted) - num(x.expected))), false)}</td></tr>`);
    r.csv = gridCSV(cols, rows);
  },
  gift_liab(r) {
    const gcs = DB.vouchers.filter(v => v.kind === 'giftcard'), c = loyCfg();
    const pts = DB.customers.filter(x => !x.posDefault).map(x => ({ x, p: customerPoints(x.id) })).filter(y => y.p.balance > 0);
    const cols = [{ h: 'Jenis', f: x => x.kind, csv: x => x.kind }, { h: 'Kode / pelanggan', f: x => esc(x.name), csv: x => x.name }, { h: 'Kedaluwarsa', f: x => x.exp ? fmtDate(x.exp) : '', csv: x => x.exp || '' }, { h: 'Saldo', cls: 'num', f: x => money(x.bal, false), csv: x => x.bal }];
    const rows = [...gcs.map(v => ({ kind: 'Kartu hadiah', name: v.code, exp: v.expires, bal: giftBalance(v) })).filter(x => x.bal > 0), ...pts.map(y => ({ kind: 'Poin', name: y.x.name, exp: '', bal: round2(y.p.balance * num(c.pointValue)) }))];
    r.html = gridTable(cols, rows, `<tr class="k-grand"><td colspan="3">Total</td><td class="num">${money(sum(rows, x => x.bal), false)}</td></tr>`); r.csv = gridCSV(cols, rows);
  },
});
