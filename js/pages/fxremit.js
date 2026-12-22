/* =========================================================
   Batch CM — Money changer (KUPVA bukan bank) & pengiriman uang (remitansi)
   1. Money changer: papan kurs beli/jual harian per mata uang (kurs beli harus di bawah kurs jual), pembelian valas
      dari nasabah & penjualan ke nasabah, stok valas per mata uang dengan biaya rata-rata (persediaan valas pada biaya),
      laba selisih kurs per transaksi, identitas wajib di atas ambang, kas opname valas dengan selisih ke beban,
      nilai stok menurut kurs beli hari ini
   2. Remitansi: mitra pembayar dengan dana talangan (float) per mitra, kiriman keluar: dana kiriman sebagai titipan
      sampai dibayarkan, biaya kirim (jasa keuangan, bukan objek PPN), margin kurs antara kurs nasabah dan kurs mitra
      diakui saat dibayarkan; pembatalan sebelum dibayarkan (dana dikembalikan, biaya tidak); kiriman masuk dibayar
      tunai dan ditagihkan ke mitra (menambah float) dengan komisi
   ========================================================= */
Object.assign(IND_MODS, {
  kupva: ['Money changer (KUPVA)', 'Papan kurs beli/jual, stok valas dengan biaya rata-rata, laba selisih kurs, identitas nasabah di atas ambang, kas opname valas.', '#/money-changer'],
  remit: ['Pengiriman uang (remitansi)', 'Kiriman keluar/masuk, dana titipan sampai dibayarkan, biaya kirim & margin kurs, float mitra pembayar, pembatalan.', '#/remittance'],
});
Object.assign(IND_ACCTS, {
  kupva: [['1-1245', 'Persediaan Valas (Uang Kertas Asing)', 'oca', 'kv_stock'], ['4-4073', 'Laba Jual Beli Valas', 'income', 'kv_gain'], ['6-6051', 'Selisih Kas Opname Valas', 'expense', 'kv_diff']],
  remit: [['1-1246', 'Dana Talangan Mitra Pembayar', 'oca', 'rm_float'], ['2-2159', 'Dana Kiriman Belum Dibayarkan', 'ocl', 'rm_payable'], ['4-4074', 'Pendapatan Biaya Kirim & Komisi', 'income', 'rm_fee'], ['4-4075', 'Pendapatan Margin Kurs Remitansi', 'income', 'rm_fx']],
});
const kvA = k => sysAcct(k)?.id || '';
const kvJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });

/* ---------- Money changer ---------- */
const KV_DEF = { kycIdr: 100000000 };
const kvCfg = () => ({ ...KV_DEF, ...(DB.company.kupva || {}) });
function kvCurOps(d) {
  const code = (d.code || '').toUpperCase(); if (!/^[A-Z]{3}$/.test(code)) throw new Error('Kode mata uang 3 huruf (mis. USD)');
  const buy = num(d.buy), sell = num(d.sell); if (!(buy > 0) || !(sell > 0)) throw new Error('Isi kurs beli dan kurs jual');
  if (buy >= sell) throw new Error('Kurs beli harus lebih rendah dari kurs jual');
  const ex = DB.kvCurrencies.find(c => c.code === code);
  return [{ coll: 'kvCurrencies', data: ex ? { ...ex, name: d.name || ex.name, buy, sell, rateDate: d.date || todayISO() } : { id: uid(), code, name: d.name || code, buy, sell, rateDate: d.date || todayISO(), qty: 0, avg: 0 } }];
}
const kvCur = code => DB.kvCurrencies.find(c => c.code === code);
function kvTradeOps(d, { date, bank }, alloc = numberAllocator(), cfg = kvCfg()) {
  const c = kvCur(d.code); if (!c) throw new Error('Mata uang belum terdaftar di papan kurs'); if (!['buy', 'sell'].includes(d.side)) throw new Error('Pilih beli atau jual');
  const q = round2(num(d.qty)), rate = round2(num(d.rate || (d.side === 'buy' ? c.buy : c.sell))); if (!(q > 0) || !(rate > 0)) throw new Error('Isi jumlah valas dan kurs'); if (!bank) throw new Error('Pilih akun kas rupiah');
  const idr = Math.round(q * rate); if (idr >= num(cfg.kycIdr) && (!d.name || !d.idNo)) throw new Error(`Transaksi ≥ ${money(cfg.kycIdr)} wajib mencatat nama & nomor identitas nasabah`);
  const n = DB.kvTrades.filter(t => t.date === date).length + 1, t = { id: uid(), number: `VA${date.replace(/-/g, '').slice(2)}${String(n).padStart(3, '0')}`, date, side: d.side, code: c.code, qty: q, rate, idr, name: d.name || '', idNo: d.idNo || '' };
  let j, upd;
  if (d.side === 'buy') {
    j = kvJ(date, `Beli ${c.code} ${_nf.format(q)} @ ${_nf.format(rate)}${t.name ? ' — ' + t.name : ''}`, [{ acct: kvA('kv_stock'), debit: idr }, { acct: bank, credit: idr }], { kvTradeId: t.id }, alloc);
    upd = { ...c, qty: round2(c.qty + q), avg: Math.round((c.qty * c.avg + idr) / (c.qty + q) * 10000) / 10000 };
  } else {
    if (q > c.qty + 0.004) throw new Error(`Stok ${c.code} hanya ${_nf.format(c.qty)}`);
    const cost = Math.round(q * c.avg), gain = idr - cost; t.cost = cost; t.gain = gain;
    j = kvJ(date, `Jual ${c.code} ${_nf.format(q)} @ ${_nf.format(rate)}${t.name ? ' — ' + t.name : ''}`, [{ acct: bank, debit: idr }, { acct: kvA('kv_stock'), credit: cost }, gain >= 0 ? { acct: kvA('kv_gain'), credit: gain } : { acct: kvA('kv_gain'), debit: -gain }], { kvTradeId: t.id }, alloc);
    const left = round2(c.qty - q); upd = { ...c, qty: left, avg: left > 0 ? c.avg : 0 };
  }
  t.journalId = j.id; return [{ coll: 'journals', data: j }, { coll: 'kvCurrencies', data: upd }, { coll: 'kvTrades', data: t }];
}
/* Kas opname: hitung fisik per mata uang; selisih × biaya rata-rata ke beban selisih */
function kvCountOps(counts, { date }, alloc = numberAllocator()) {
  const ops = [], lines = []; let tot = 0;
  for (const c of DB.kvCurrencies) { const v = counts?.[c.code]; if (v === '' || v == null) continue; const diff = round2(num(v) - c.qty); if (!diff) continue;
    const val = Math.round(diff * c.avg); tot += val; lines.push(`${c.code} ${diff > 0 ? '+' : ''}${_nf.format(diff)}`);
    ops.push({ coll: 'kvCurrencies', data: { ...c, qty: round2(num(v)), avg: num(v) > 0 ? c.avg : 0 } }); }
  if (!ops.length) throw new Error('Hasil opname sama dengan saldo buku — tidak ada selisih');
  return [{ coll: 'journals', data: kvJ(date, `Selisih kas opname valas: ${lines.join(', ')}`, tot >= 0 ? [{ acct: kvA('kv_stock'), debit: tot }, { acct: kvA('kv_diff'), credit: tot }] : [{ acct: kvA('kv_diff'), debit: -tot }, { acct: kvA('kv_stock'), credit: -tot }], { kvCount: true }, alloc) }, ...ops];
}
function kvStats(day = todayISO()) {
  const T = DB.kvTrades.filter(t => t.date === day), M = DB.kvTrades.filter(t => t.date.slice(0, 7) === day.slice(0, 7));
  const C = DB.kvCurrencies.map(c => ({ ...c, cost: Math.round(c.qty * c.avg), mark: Math.round(c.qty * c.buy) }));
  return { trades: T.length, buyIdr: sum(T.filter(t => t.side === 'buy'), t => t.idr), sellIdr: sum(T.filter(t => t.side === 'sell'), t => t.idr), gainMonth: round2(sum(M, t => num(t.gain))), C, cost: sum(C, c => c.cost), mark: sum(C, c => c.mark), kyc: M.filter(t => t.idNo).length };
}

/* ---------- Remitansi ---------- */
const RMT_DEF = { fee: 25000, inComm: 15000 };
const rmtCfg = () => ({ ...RMT_DEF, ...(DB.company.remit || {}) });
const RMT_ST = { sent: ['Menunggu dibayarkan', 'partial'], paid: ['Dibayarkan', 'paid'], cancelled: ['Dibatalkan', 'void'], incoming: ['Masuk — dibayar', 'sent'] };
const rmtFloat = v => { const id = kvA('rm_float'); return round2(sum(DB.journals.flatMap(j => j.lines.filter(l => l.acct === id && l.partyId === v)), l => num(l.debit) - num(l.credit))); };
function rmtTopupOps(partnerId, { date, amount, bank }, alloc = numberAllocator()) {
  const a = round2(num(amount)); if (!partnerId || !(a > 0)) throw new Error('Isi mitra pembayar dan jumlah'); if (!bank) throw new Error('Pilih akun kas');
  return [{ coll: 'journals', data: kvJ(date, `Top-up dana talangan ${partyName('vendors', partnerId)}`, [{ acct: kvA('rm_float'), debit: a, partyId: partnerId }, { acct: bank, credit: a }], { rmtTopup: partnerId }, alloc) }];
}
/* Kiriman keluar: penerima menerima amount / custRate dalam mata uang tujuan; mitra membebankan recv × partnerRate */
function rmtSendOps(d, { date, bank }, alloc = numberAllocator(), cfg = rmtCfg()) {
  const a = round2(num(d.amount)), fee = round2(d.fee === '' || d.fee == null ? num(cfg.fee) : num(d.fee)), cr = num(d.custRate || 1), pr = num(d.partnerRate || cr);
  if (!d.sender || !d.recipient || !d.partnerId || !(a > 0)) throw new Error('Isi pengirim, penerima, mitra pembayar, dan jumlah kiriman'); if (!bank) throw new Error('Pilih akun kas');
  if (!(cr > 0) || !(pr > 0)) throw new Error('Kurs harus lebih dari nol'); if (pr > cr) throw new Error('Kurs mitra lebih tinggi dari kurs nasabah — margin negatif');
  const cur = (d.cur || 'IDR').toUpperCase(), recv = cur === 'IDR' ? a : round2(a / cr), cost = cur === 'IDR' ? a : Math.round(recv * pr);
  const n = DB.rmtTransfers.length + 1, t = { id: uid(), number: `RMT-${String(n).padStart(6, '0')}`, ref: Math.random().toString(36).slice(2, 10).toUpperCase(), date, dir: 'out', status: 'sent', sender: d.sender, recipient: d.recipient, partnerId: d.partnerId, amount: a, fee, cur, custRate: cr, partnerRate: pr, recv, cost, margin: round2(a - cost) };
  const j = kvJ(date, `Kiriman ${t.number} ${t.sender} → ${t.recipient} (${cur} ${_nf.format(recv)})`, [{ acct: bank, debit: a + fee }, { acct: kvA('rm_payable'), credit: a }, { acct: kvA('rm_fee'), credit: fee }], { rmtId: t.id }, alloc);
  t.journalId = j.id; return [{ coll: 'journals', data: j }, { coll: 'rmtTransfers', data: t }];
}
function rmtPayoutOps(t, { date }, alloc = numberAllocator()) {
  if (t.status !== 'sent') throw new Error('Kiriman tidak dalam status menunggu');
  const fl = rmtFloat(t.partnerId); if (t.cost > fl + 0.004) throw new Error(`Dana talangan ${partyName('vendors', t.partnerId)} hanya ${money(fl)} — top-up terlebih dahulu`);
  const j = kvJ(date, `Kiriman ${t.number} dibayarkan oleh ${partyName('vendors', t.partnerId)}`, [{ acct: kvA('rm_payable'), debit: t.amount }, { acct: kvA('rm_float'), credit: t.cost, partyId: t.partnerId }, t.margin >= 0 ? { acct: kvA('rm_fx'), credit: t.margin } : { acct: kvA('rm_fx'), debit: -t.margin }], { rmtId: t.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'rmtTransfers', data: { ...t, status: 'paid', paidOn: date } }];
}
function rmtCancelOps(t, { date, bank, reason = '' }, alloc = numberAllocator()) {
  if (t.status !== 'sent') throw new Error('Hanya kiriman yang belum dibayarkan yang dapat dibatalkan'); if (!bank) throw new Error('Pilih akun kas');
  const j = kvJ(date, `Pembatalan kiriman ${t.number}${reason ? ' — ' + reason : ''} (biaya kirim tidak dikembalikan)`, [{ acct: kvA('rm_payable'), debit: t.amount }, { acct: bank, credit: t.amount }], { rmtId: t.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'rmtTransfers', data: { ...t, status: 'cancelled', cancelledOn: date, reason } }];
}
/* Kiriman masuk: dibayar tunai ke penerima, ditagihkan ke mitra pengirim (menambah float) + komisi */
function rmtIncomingOps(d, { date, bank }, alloc = numberAllocator(), cfg = rmtCfg()) {
  const a = round2(num(d.amount)), c = round2(d.comm === '' || d.comm == null ? num(cfg.inComm) : num(d.comm));
  if (!d.partnerId || !d.recipient || !(a > 0)) throw new Error('Isi mitra pengirim, penerima, dan jumlah'); if (!bank) throw new Error('Pilih akun kas');
  const t = { id: uid(), number: `RMT-${String(DB.rmtTransfers.length + 1).padStart(6, '0')}`, ref: d.ref || '', date, dir: 'in', status: 'incoming', sender: d.sender || '', recipient: d.recipient, partnerId: d.partnerId, amount: a, fee: c, cur: 'IDR', recv: a, cost: 0, margin: 0, paidOn: date };
  const j = kvJ(date, `Kiriman masuk ${t.number} untuk ${t.recipient} via ${partyName('vendors', d.partnerId)}`, [{ acct: kvA('rm_float'), debit: a + c, partyId: d.partnerId }, { acct: bank, credit: a }, { acct: kvA('rm_fee'), credit: c }], { rmtId: t.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'rmtTransfers', data: t }];
}
function rmtStats(month = todayISO().slice(0, 7)) {
  const M = DB.rmtTransfers.filter(t => t.date.slice(0, 7) === month), P = [...new Set([...DB.rmtTransfers.map(t => t.partnerId), ...DB.journals.filter(j => j.rmtTopup).map(j => j.rmtTopup)])];
  return { out: M.filter(t => t.dir === 'out').length, in: M.filter(t => t.dir === 'in').length, volume: round2(sum(M, t => t.amount)), fees: round2(sum(M, t => t.fee)), fx: round2(sum(DB.rmtTransfers.filter(t => t.paidOn?.slice(0, 7) === month && t.dir === 'out'), t => t.margin)), pending: DB.rmtTransfers.filter(t => t.status === 'sent'), payable: acctBalance(kvA('rm_payable')), floats: P.map(p => [p, rmtFloat(p)]) };
}

/* ---------- Halaman ---------- */
function pageMoneyChanger() {
  const head = pageHead('Money Changer', '', 'Papan kurs beli/jual, pembelian dan penjualan valas dengan biaya rata-rata per mata uang, laba selisih kurs, identitas nasabah di atas ambang, dan kas opname valas.') + indTabs('#/money-changer');
  if (!indOn('kupva')) return head + indGate('kupva');
  const w = can('write'), K = kvStats(), c = kvCfg(), T = DB.kvTrades.slice().sort((a, b) => b.number.localeCompare(a.number)).slice(0, 40);
  return head + `<div class="filters">${w ? `${DB.kvCurrencies.length ? `<button class="btn primary" data-kv-buy>${icon('plus', 16)} Beli valas</button><button class="btn primary" data-kv-sell>Jual valas</button>` : ''}<button class="btn" data-kv-rate>Papan kurs</button>${DB.kvCurrencies.length ? '<button class="btn" data-kv-count>Kas opname valas</button>' : ''}` : ''}${can('admin') ? `<button class="btn" data-kv-cfg>${icon('gear', 16)} Pengaturan</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Transaksi hari ini</span><b>${K.trades}</b><small>beli ${money(K.buyIdr)} · jual ${money(K.sellIdr)}</small></div><div class="kpi"><span>Laba selisih kurs bulan ini</span><b>${money(K.gainMonth)}</b></div><div class="kpi"><span>Stok valas (biaya)</span><b>${money(K.cost)}</b></div><div class="kpi ${K.mark < K.cost ? 'warn' : ''}"><span>Nilai pada kurs beli hari ini</span><b>${money(K.mark)}</b><small>selisih ${money(K.mark - K.cost)}</small></div><div class="kpi"><span>Transaksi dengan identitas</span><b>${K.kyc}</b><small>ambang ${money(c.kycIdr)}</small></div></div>` +
    `<h3>Papan kurs & stok</h3>` + dataTable([{ h: 'Mata uang', f: x => `<b>${esc(x.code)}</b> ${x.name !== x.code ? esc(x.name) : ''}<div class="muted small">kurs per ${fmtDate(x.rateDate)}</div>` }, { h: 'Kurs beli', cls: 'num', f: x => _nf.format(x.buy) }, { h: 'Kurs jual', cls: 'num', f: x => _nf.format(x.sell) }, { h: 'Spread', cls: 'num', f: x => _nf.format(round2((x.sell - x.buy) / x.buy * 100)) + '%' }, { h: 'Stok', cls: 'num', f: x => _nf.format(x.qty) }, { h: 'Biaya rata-rata', cls: 'num', f: x => _nf.format(x.avg) }, { h: 'Nilai biaya', cls: 'num', f: x => money(x.cost) }], K.C, { empty: 'Isi papan kurs terlebih dahulu.' }) +
    `<h3>Transaksi</h3>` + dataTable([{ h: 'No.', f: t => `<b>${esc(t.number)}</b><div class="muted small">${fmtDate(t.date)}</div>` }, { h: 'Jenis', f: t => t.side === 'buy' ? 'Beli dari nasabah' : 'Jual ke nasabah' }, { h: 'Nasabah', f: t => `${esc(t.name || '—')}${t.idNo ? `<div class="muted small">ID ${esc(t.idNo)}</div>` : ''}` }, { h: 'Valas', cls: 'num', f: t => `${esc(t.code)} ${_nf.format(t.qty)}<div class="muted small">@ ${_nf.format(t.rate)}</div>` }, { h: 'Rupiah', cls: 'num', f: t => money(t.idr) }, { h: 'Laba kurs', cls: 'num', f: t => t.side === 'sell' ? `<span class="${t.gain < 0 ? 'neg' : ''}">${money(t.gain)}</span>` : '' }], T, { empty: 'Belum ada transaksi.' }) +
    `<p class="muted small">Valas dicatat sebagai persediaan pada biaya rata-rata per mata uang; laba diakui saat dijual (kurs jual − biaya rata-rata). Transaksi senilai ${money(c.kycIdr)} atau lebih wajib mencatat identitas nasabah (lihat juga modul APU-PPT untuk pelaporan). Kas opname membandingkan uang fisik dengan saldo buku per mata uang.</p>`;
}
function pageRemittance() {
  const head = pageHead('Pengiriman Uang', '', 'Kiriman keluar dan masuk melalui mitra pembayar, dana kiriman sebagai titipan sampai dibayarkan, biaya kirim dan margin kurs, dana talangan per mitra, serta pembatalan.') + indTabs('#/remittance');
  if (!indOn('remit')) return head + indGate('remit');
  const w = can('write'), mo = todayISO().slice(0, 7), K = rmtStats(mo), T = DB.rmtTransfers.slice().sort((a, b) => b.number.localeCompare(a.number)).slice(0, 50);
  return head + `<div class="filters">${w ? `<button class="btn primary" data-rmt-send>${icon('plus', 16)} Kiriman keluar</button><button class="btn" data-rmt-in>Kiriman masuk</button><button class="btn" data-rmt-top>Top-up dana talangan</button>` : ''}${can('admin') ? `<button class="btn" data-rmt-cfg>${icon('gear', 16)} Pengaturan</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Kiriman ${periodName(mo)}</span><b>${K.out} keluar · ${K.in} masuk</b><small>volume ${money(K.volume)}</small></div><div class="kpi"><span>Pendapatan</span><b>${money(K.fees + K.fx)}</b><small>biaya ${money(K.fees)} · margin kurs ${money(K.fx)}</small></div><div class="kpi ${K.pending.length ? 'warn' : ''}"><span>Belum dibayarkan</span><b>${K.pending.length}</b><small>${money(K.payable)}</small></div>${K.floats.map(([p, b]) => `<div class="kpi ${b < 0 ? 'warn' : ''}"><span>Float ${esc(partyName('vendors', p))}</span><b>${money(b)}</b></div>`).join('')}</div>` +
    dataTable([{ h: 'Kiriman', f: t => `<b>${esc(t.number)}</b>${t.ref ? ` <span class="muted small">${esc(t.ref)}</span>` : ''}<div class="muted small">${fmtDate(t.date)} · ${esc(partyName('vendors', t.partnerId))}</div>` }, { h: 'Pengirim → penerima', f: t => `${esc(t.sender || '—')} → ${esc(t.recipient)}` }, { h: 'Jumlah', cls: 'num', f: t => `${money(t.amount)}${t.cur !== 'IDR' ? `<div class="muted small">${esc(t.cur)} ${_nf.format(t.recv)} @ ${_nf.format(t.custRate)}</div>` : ''}` },
      { h: 'Biaya / margin', cls: 'num', f: t => `${money(t.fee)}${t.margin ? `<div class="muted small">margin ${money(t.margin)}</div>` : ''}` }, { h: 'Status', f: t => `<span class="pill st-${RMT_ST[t.status][1]}">${RMT_ST[t.status][0]}</span>` },
      { h: '', cls: 'right', f: t => w && t.status === 'sent' ? `<button class="btn sm primary" data-rmt-pay="${t.id}">Dibayarkan</button><button class="btn sm" data-rmt-cancel="${t.id}">Batalkan</button>` : '' }], T, { empty: 'Belum ada kiriman.' }) +
    `<p class="muted small">Dana kiriman adalah titipan pengirim sampai mitra membayarkannya; biaya kirim diakui saat kiriman diterima dan tidak dikembalikan bila dibatalkan. Margin kurs (selisih kurs nasabah dan kurs mitra) diakui saat dibayarkan. Jasa pengiriman uang termasuk jasa keuangan yang tidak dikenai PPN.</p>`;
}

const cmBanks = () => DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
const cmModal = (title, body, run) => { const m = openModal({ title, body: `<form data-cmf class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-cmf]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const cmDate = (n = 'date', l = 'Tanggal', v = todayISO()) => field(l, `<input class="input" type="date" name="${n}" value="${v}">`);
const cmBank = () => field('Akun kas / bank', `<select class="input" name="bank">${options(cmBanks(), cmBanks()[0]?.id, { label: acctLabel })}</select>`);
const cmNum = (label, name, val = '', step = 'any') => field(label, `<input class="input num" type="number" step="${step}" name="${name}" value="${val}">`);
const cmVend = (name, label) => field(label, `<select class="input" name="${name}">${options(DB.vendors.filter(v => v.active !== false), '', { blank: 'Pilih' })}</select>`);
const kvTradeModal = side => cmModal(side === 'buy' ? 'Beli valas dari nasabah' : 'Jual valas ke nasabah', `${cmDate()}${field('Mata uang *', `<select class="input" name="code">${DB.kvCurrencies.map(c => `<option value="${c.code}">${c.code} — ${side === 'buy' ? 'beli' : 'jual'} ${_nf.format(side === 'buy' ? c.buy : c.sell)}${side === 'sell' ? ` (stok ${_nf.format(c.qty)})` : ''}</option>`).join('')}</select>`)}${cmNum('Jumlah valas *', 'qty')}${cmNum('Kurs (kosong = papan kurs)', 'rate')}${field('Nama nasabah', '<input class="input" name="name">')}${field('No. identitas (KTP/paspor)', '<input class="input" name="idNo">')}${cmBank()}`,
  f => [kvTradeOps({ side, code: f.code.value, qty: f.qty.value, rate: f.rate.value, name: f.name.value.trim(), idNo: f.idNo.value.trim() }, { date: f.date.value, bank: f.bank.value }), 'Transaksi valas', side === 'buy' ? 'Pembelian valas dicatat' : 'Penjualan valas dicatat', f.date.value]);
CLICK_EXT.push(
  ['[data-kv-rate]', (x, e, { W }) => W(() => cmModal('Papan kurs', `${cmDate()}${field('Kode *', `<input class="input" name="code" list="kv-codes" placeholder="USD"><datalist id="kv-codes">${['USD', 'SGD', 'MYR', 'SAR', 'EUR', 'JPY', 'AUD', 'CNY', 'HKD', 'KRW'].map(c => `<option>${c}</option>`).join('')}</datalist>`)}${field('Nama', '<input class="input" name="name">')}${cmNum('Kurs beli *', 'buy')}${cmNum('Kurs jual *', 'sell')}<p class="small muted span3">Mata uang yang sudah ada diperbarui kursnya.</p>`,
    f => [kvCurOps({ code: f.code.value.trim(), name: f.name.value.trim(), buy: f.buy.value, sell: f.sell.value, date: f.date.value }), 'Papan kurs', 'Kurs disimpan']))],
  ['[data-kv-buy]', (x, e, { W }) => W(() => kvTradeModal('buy'))],
  ['[data-kv-sell]', (x, e, { W }) => W(() => kvTradeModal('sell'))],
  ['[data-kv-count]', (x, e, { W }) => W(() => cmModal('Kas opname valas', `${cmDate()}<div class="span2"></div>${DB.kvCurrencies.map(c => cmNum(`${c.code} (buku ${_nf.format(c.qty)})`, 'n_' + c.code, c.qty)).join('')}`,
    f => [kvCountOps(Object.fromEntries(DB.kvCurrencies.map(c => [c.code, f['n_' + c.code].value])), { date: f.date.value }), 'Opname valas', 'Selisih opname dicatat', f.date.value]))],
  ['[data-kv-cfg]', (x, e, { A }) => A(() => cmModal('Pengaturan money changer', cmNum('Ambang wajib identitas (Rp)', 'kyc', kvCfg().kycIdr), f => { saveCompany({ ...DB.company, kupva: { kycIdr: num(f.kyc.value) } }).then(refresh); return [[], '', 'Disimpan']; }))],
  ['[data-rmt-top]', (x, e, { W }) => W(() => cmModal('Top-up dana talangan', `${cmDate()}${cmVend('partnerId', 'Mitra pembayar *')}${cmNum('Jumlah *', 'amount')}${cmBank()}`, f => [rmtTopupOps(f.partnerId.value, { date: f.date.value, amount: f.amount.value, bank: f.bank.value }), 'Dana talangan', 'Dana talangan ditambahkan', f.date.value]))],
  ['[data-rmt-send]', (x, e, { W }) => W(() => cmModal('Kiriman keluar', `${cmDate()}${field('Pengirim *', '<input class="input" name="sender">')}${field('Penerima *', '<input class="input" name="recipient">')}${cmVend('partnerId', 'Mitra pembayar *')}${cmNum('Jumlah kiriman (Rp) *', 'amount')}${cmNum('Biaya kirim', 'fee', rmtCfg().fee)}${field('Mata uang tujuan', '<input class="input" name="cur" value="IDR">')}${cmNum('Kurs nasabah', 'custRate', 1)}${cmNum('Kurs mitra', 'partnerRate', 1)}${cmBank()}`,
    f => [rmtSendOps({ sender: f.sender.value.trim(), recipient: f.recipient.value.trim(), partnerId: f.partnerId.value, amount: f.amount.value, fee: f.fee.value, cur: f.cur.value.trim() || 'IDR', custRate: f.custRate.value, partnerRate: f.partnerRate.value }, { date: f.date.value, bank: f.bank.value }), 'Kiriman uang', 'Kiriman dicatat', f.date.value]))],
  ['[data-rmt-pay]', (x, e, { W }) => W(() => { const t = byId('rmtTransfers', x.dataset.rmtPay); cmModal(`Kiriman ${t.number} dibayarkan`, `${cmDate()}<p class="small span3">${esc(t.recipient)} menerima ${esc(t.cur)} ${_nf.format(t.recv)}; dana talangan ${esc(partyName('vendors', t.partnerId))} berkurang ${money(t.cost)}.</p>`, f => [rmtPayoutOps(t, { date: f.date.value }), 'Kiriman uang', 'Kiriman dibayarkan', f.date.value]); })],
  ['[data-rmt-cancel]', (x, e, { W }) => W(() => { const t = byId('rmtTransfers', x.dataset.rmtCancel); cmModal(`Batalkan ${t.number}`, `${cmDate()}${field('Alasan', '<input class="input" name="reason">', 'span2')}${cmBank()}<p class="small span3">Dana ${money(t.amount)} dikembalikan; biaya kirim ${money(t.fee)} tidak dikembalikan.</p>`, f => [rmtCancelOps(t, { date: f.date.value, bank: f.bank.value, reason: f.reason.value.trim() }), 'Kiriman uang', 'Kiriman dibatalkan', f.date.value]); })],
  ['[data-rmt-in]', (x, e, { W }) => W(() => cmModal('Kiriman masuk', `${cmDate()}${cmVend('partnerId', 'Mitra pengirim *')}${field('Referensi', '<input class="input" name="ref">')}${field('Pengirim', '<input class="input" name="sender">')}${field('Penerima *', '<input class="input" name="recipient">')}${cmNum('Jumlah dibayarkan *', 'amount')}${cmNum('Komisi dari mitra', 'comm', rmtCfg().inComm)}${cmBank()}`,
    f => [rmtIncomingOps({ partnerId: f.partnerId.value, ref: f.ref.value.trim(), sender: f.sender.value.trim(), recipient: f.recipient.value.trim(), amount: f.amount.value, comm: f.comm.value }, { date: f.date.value, bank: f.bank.value }), 'Kiriman uang', 'Kiriman masuk dibayarkan', f.date.value]))],
  ['[data-rmt-cfg]', (x, e, { A }) => A(() => { const c = rmtCfg(); cmModal('Pengaturan remitansi', `${cmNum('Biaya kirim standar', 'fee', c.fee)}${cmNum('Komisi kiriman masuk', 'comm', c.inComm)}`, f => { saveCompany({ ...DB.company, remit: { fee: num(f.fee.value), inComm: num(f.comm.value) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
);
