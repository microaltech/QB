/* =========================================================
   Batch BG — Akad syariah
   1. Murabahah (PSAK 102): jual-beli dengan margin, margin ditangguhkan diakui proporsional kas diterima,
      ta'zir (denda) ke dana kebajikan, pelunasan dipercepat dengan potongan (muqasah), kolektibilitas
   2. Ijarah & IMBT (PSAK 107): ujrah ditagih per jatuh tempo, pembayaran, pemindahan kepemilikan
   3. Mudharabah & musyarakah (PSAK 105/106): perusahaan sebagai pengelola dana syirkah temporer,
      bagi hasil per periode (bagi laba atau bagi pendapatan), kerugian ditanggung pemilik dana/proporsional modal
   ========================================================= */
SYS_ACCOUNTS.push(
  ['a1186', '1-1186', 'Piutang Murabahah', 'oca', 'mrb_recv'],
  ['a1187', '1-1187', 'Margin Murabahah Ditangguhkan', 'oca', 'mrb_defer'],
  ['a1188', '1-1188', 'Piutang Ijarah', 'oca', 'ijr_recv'],
  ['a2560', '2-2560', 'Dana Kebajikan', 'ocl', 'qard_fund'],
  ['a2565', '2-2565', 'Utang Bagi Hasil', 'ocl', 'bh_payable'],
  ['a2870', '2-2870', 'Dana Syirkah Temporer', 'ltl', 'syirkah_fund'],
  ['a4970', '4-4970', 'Pendapatan Margin Murabahah', 'income', 'mrb_income'],
  ['a4975', '4-4975', 'Pendapatan Ijarah', 'income', 'ijr_income'],
  ['a8240', '8-8240', 'Beban Bagi Hasil', 'oe', 'bh_exp'],
);
SALES_TABS.push(['#/sharia', 'Akad syariah']);
const shA = k => sysAcct(k)?.id || '';
const shJ = (date, memo, lines, extra = {}) => ({ id: uid(), number: numberAllocator()('journal') || 'JU-' + Date.now().toString(36).toUpperCase(), date, memo, created: new Date().toISOString(), ...extra, lines: lines.filter(l => round2(l.debit) || round2(l.credit)).map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })) });
const shNext = (kind, pre) => pre + String(Math.max(0, ...DB.shariaContracts.filter(c => c.kind === kind).map(x => +(String(x.number).match(/(\d+)$/) || [0, 0])[1])) + 1).padStart(4, '0');
const SHR_KIND = { murabahah: 'Murabahah', ijarah: 'Ijarah', imbt: 'IMBT', mudharabah: 'Mudharabah', musyarakah: 'Musyarakah' };
/* Kolektibilitas menurut hari tunggakan */
function shKol(days) { return days <= 0 ? ['Lancar', 'st-paid'] : days <= 90 ? ['Dalam perhatian khusus', 'st-partial'] : days <= 120 ? ['Kurang lancar', 'st-overdue'] : days <= 180 ? ['Diragukan', 'st-overdue'] : ['Macet', 'st-void']; }
/* Jadwal angsuran sama besar; angsuran terakhir menyerap pembulatan */
function shSched(total, n, first) {
  const a = round2(total / n), out = []; let left = round2(total);
  for (let i = 0; i < n; i++) { const v = i === n - 1 ? left : a; out.push({ no: i + 1, due: addMonthsKeep(first, i), amount: round2(v) }); left = round2(left - v); }
  return out;
}
/* Tunggakan: angsuran jatuh tempo s.d. asOf dikurangi pembayaran; hari tunggakan dari angsuran tertua yang belum tertutup */
function shArrears(sched, paid, asOf) {
  const due = round2(sum(sched.filter(s => s.due <= asOf), s => s.amount)), arrears = Math.max(0, round2(due - paid));
  let cum = 0, oldest = null; for (const s of sched) { cum = round2(cum + s.amount); if (cum > paid + 0.004) { oldest = s; break; } }
  const days = oldest && oldest.due <= asOf ? daysBetween(oldest.due, asOf) : 0;
  return { due, arrears, days, next: oldest };
}

/* ---------- 1. Murabahah ---------- */
const mbFin = c => round2(num(c.cost) + num(c.margin) - num(c.dp));
const mbSched = c => shSched(mbFin(c), Math.max(1, num(c.tenor)), c.firstDue);
const mbPaid = (c, asOf = '9999') => round2(sum((c.payments || []).filter(p => p.date <= asOf), p => num(p.amount)));
const mbDefLeft = (c, asOf = '9999') => round2(num(c.margin) - sum((c.payments || []).filter(p => p.date <= asOf), p => num(p.marginPart)));
function mbState(c, asOf = todayISO()) {
  const paid = mbPaid(c, asOf), out = round2(mbFin(c) - paid), A = shArrears(mbSched(c), paid, asOf);
  return { fin: mbFin(c), paid, out, def: mbDefLeft(c, asOf), net: round2(out - mbDefLeft(c, asOf)), ...A, kol: out > 0.004 ? shKol(A.days) : ['Lunas', 'st-paid'] };
}
function mbOpenOps(c, dpAcct) {
  const j = shJ(c.date, `Akad murabahah ${c.number} — ${partyName('customer', c.customerId)}`, [
    { acct: dpAcct, debit: num(c.dp), credit: 0 }, { acct: shA('mrb_recv'), debit: mbFin(c), credit: 0, partyId: c.customerId },
    { acct: c.srcAcct, debit: 0, credit: num(c.cost) }, { acct: shA('mrb_defer'), debit: 0, credit: num(c.margin) }], { shariaId: c.id });
  return [{ coll: 'journals', data: j }, { coll: 'shariaContracts', data: { ...c, journalId: j.id, status: 'active' } }];
}
function mbPayOps(c, { date, amount, tazir = 0, acct }) {
  const S = mbState(c, '9999'), amt = Math.min(round2(num(amount)), S.out), last = amt >= S.out - 0.004;
  const mp = last ? S.def : Math.min(S.def, round2(amt * num(c.margin) / mbFin(c)));
  const j = shJ(date, `Angsuran murabahah ${c.number}`, [{ acct, debit: round2(amt + num(tazir)), credit: 0 }, { acct: shA('mrb_recv'), debit: 0, credit: amt, partyId: c.customerId }, { acct: shA('qard_fund'), debit: 0, credit: num(tazir) },
    { acct: shA('mrb_defer'), debit: mp, credit: 0 }, { acct: shA('mrb_income'), debit: 0, credit: mp }], { shariaId: c.id });
  const pay = { id: uid(), date, amount: amt, tazir: round2(num(tazir)), marginPart: mp, journalId: j.id };
  return [{ coll: 'journals', data: j }, { coll: 'shariaContracts', data: { ...c, payments: [...(c.payments || []), pay], status: last ? 'paid' : c.status } }];
}
/* Pelunasan dipercepat: potongan (muqasah) mengurangi margin yang belum diakui */
function mbSettleOps(c, { date, discount = 0, acct }) {
  const S = mbState(c, '9999'), disc = Math.min(round2(num(discount)), S.def), cash = round2(S.out - disc);
  const j = shJ(date, `Pelunasan murabahah ${c.number}${disc ? ' (potongan ' + money(disc) + ')' : ''}`, [{ acct, debit: cash, credit: 0 }, { acct: shA('mrb_defer'), debit: S.def, credit: 0 },
    { acct: shA('mrb_recv'), debit: 0, credit: S.out, partyId: c.customerId }, { acct: shA('mrb_income'), debit: 0, credit: round2(S.def - disc) }], { shariaId: c.id });
  const pay = { id: uid(), date, amount: S.out, tazir: 0, marginPart: S.def, discount: disc, settle: true, journalId: j.id };
  return [{ coll: 'journals', data: j }, { coll: 'shariaContracts', data: { ...c, payments: [...(c.payments || []), pay], status: 'paid' } }];
}

/* ---------- 2. Ijarah / IMBT ---------- */
const ijSched = c => shSched(round2(num(c.ujrah) * num(c.tenor)), Math.max(1, num(c.tenor)), c.firstDue);
const ijPaid = (c, asOf = '9999') => round2(sum((c.payments || []).filter(p => p.date <= asOf), p => num(p.amount)));
function ijState(c, asOf = todayISO()) {
  const S = ijSched(c), billed = num(c.billed), billedAmt = round2(sum(S.slice(0, billed), s => s.amount)), paid = ijPaid(c, asOf);
  const A = shArrears(S, paid, asOf);
  return { total: round2(sum(S, s => s.amount)), billed, billedAmt, toBill: S.filter((s, i) => i >= billed && s.due <= asOf), paid, out: round2(billedAmt - paid), ...A, kol: round2(sum(S, s => s.amount) - paid) > 0.004 ? shKol(A.days) : ['Lunas', 'st-paid'] };
}
function ijBillOps(c, asOf = todayISO()) {
  const st = ijState(c, asOf); if (!st.toBill.length) return [];
  const alloc = numberAllocator(), js = st.toBill.map(s => ({ ...shJ(s.due, `Ujrah ${SHR_KIND[c.kind]} ${c.number} ke-${s.no}`, [{ acct: shA('ijr_recv'), debit: s.amount, credit: 0, partyId: c.customerId }, { acct: shA('ijr_income'), debit: 0, credit: s.amount }], { shariaId: c.id }), number: alloc('journal') }));
  return [...js.map(j => ({ coll: 'journals', data: j })), { coll: 'shariaContracts', data: { ...c, billed: num(c.billed) + js.length } }];
}
function ijPayOps(c, { date, amount, tazir = 0, acct }) {
  const amt = round2(num(amount));
  const j = shJ(date, `Pembayaran ujrah ${c.number}`, [{ acct, debit: round2(amt + num(tazir)), credit: 0 }, { acct: shA('ijr_recv'), debit: 0, credit: amt, partyId: c.customerId }, { acct: shA('qard_fund'), debit: 0, credit: num(tazir) }], { shariaId: c.id });
  const paid = round2(ijPaid(c) + amt), done = paid >= ijState(c, '9999').total - 0.004;
  return [{ coll: 'journals', data: j }, { coll: 'shariaContracts', data: { ...c, payments: [...(c.payments || []), { id: uid(), date, amount: amt, tazir: round2(num(tazir)), journalId: j.id }], status: done && c.kind !== 'imbt' ? 'paid' : c.status } }];
}

/* ---------- 3. Mudharabah / musyarakah (dana syirkah temporer) ---------- */
const syCapLeft = c => round2(num(c.capital) - sum(c.dists || [], d => num(d.loss)) - sum(c.returns || [], r => num(r.amount)));
/* Dasar bagi hasil dari buku besar periode: laba (pendapatan − beban, tanpa beban bagi hasil) atau pendapatan usaha */
function syBase(c, from, to) {
  const bh = shA('bh_exp'), rows = ledger().filter(r => r.date >= from && r.date <= to && r.acct !== bh && (!c.classId || r.loc === c.classId || r.proj === c.classId));
  let rev = 0, profit = 0;
  for (const r of rows) { const a = getAcct(r.acct), k = ATYPE[a?.type]?.cls; if (k === 'income') { const v = num(r.cr) - num(r.dr); profit += v; if (a.type === 'income') rev += v; } else if (k === 'expense') profit -= num(r.dr) - num(r.cr); }
  return { rev: round2(rev), profit: round2(profit) };
}
function syDistCalc(c, from, to) {
  const B = syBase(c, from, to), base = c.basis === 'revenue' ? B.rev : B.profit, cap = syCapLeft(c);
  if (base >= 0) return { ...B, base, share: round2(base * num(c.nisbah) / 100), loss: 0 };
  const loss = c.kind === 'mudharabah' ? Math.min(-base, cap) : round2(Math.min(-base * cap / ((cap + num(c.ourCapital)) || 1), cap));
  return { ...B, base, share: 0, loss: round2(loss) };
}
function syDistOps(c, from, to, date) {
  if ((c.dists || []).some(d => d.from <= to && d.to >= from)) throw new Error('Periode bagi hasil tumpang tindih dengan distribusi sebelumnya');
  const x = syDistCalc(c, from, to), memo = `Bagi hasil ${SHR_KIND[c.kind]} ${c.number} ${fmtDate(from)}–${fmtDate(to)}`;
  const lines = x.share ? [{ acct: shA('bh_exp'), debit: x.share, credit: 0 }, { acct: shA('bh_payable'), debit: 0, credit: x.share }] : x.loss ? [{ acct: shA('syirkah_fund'), debit: x.loss, credit: 0 }, { acct: shA('bh_exp'), debit: 0, credit: x.loss }] : [];
  const j = lines.length ? shJ(date, x.loss ? `Kerugian ditanggung pemilik dana ${c.number} ${fmtDate(from)}–${fmtDate(to)}` : memo, lines, { shariaId: c.id }) : null;
  const d = { id: uid(), from, to, date, base: x.base, rev: x.rev, profit: x.profit, share: x.share, loss: x.loss, journalId: j?.id || '', paid: false };
  return [...(j ? [{ coll: 'journals', data: j }] : []), { coll: 'shariaContracts', data: { ...c, dists: [...(c.dists || []), d] } }];
}
function syPayOps(c, distId, date, acct) {
  const d = c.dists.find(x => x.id === distId), j = shJ(date, `Pembayaran bagi hasil ${c.number}`, [{ acct: shA('bh_payable'), debit: d.share, credit: 0 }, { acct, debit: 0, credit: d.share }], { shariaId: c.id });
  return [{ coll: 'journals', data: j }, { coll: 'shariaContracts', data: { ...c, dists: c.dists.map(x => x.id === distId ? { ...x, paid: true, paidDate: date, payJournalId: j.id } : x) } }];
}
function syOpenOps(c, acct) {
  const j = shJ(c.date, `Penerimaan dana ${SHR_KIND[c.kind]} ${c.number} — ${c.partner}`, [{ acct, debit: num(c.capital), credit: 0 }, { acct: shA('syirkah_fund'), debit: 0, credit: num(c.capital) }], { shariaId: c.id });
  return [{ coll: 'journals', data: j }, { coll: 'shariaContracts', data: { ...c, journalId: j.id, status: 'active' } }];
}
function syReturnOps(c, date, amount, acct) {
  const amt = Math.min(round2(num(amount)), syCapLeft(c)), j = shJ(date, `Pengembalian modal ${SHR_KIND[c.kind]} ${c.number}`, [{ acct: shA('syirkah_fund'), debit: amt, credit: 0 }, { acct, debit: 0, credit: amt }], { shariaId: c.id });
  const n = { ...c, returns: [...(c.returns || []), { id: uid(), date, amount: amt, journalId: j.id }] };
  return [{ coll: 'journals', data: j }, { coll: 'shariaContracts', data: { ...n, status: syCapLeft(n) <= 0.004 ? 'closed' : c.status } }];
}

/* ---------- Halaman ---------- */
function pageSharia(params) {
  const v = params.v || 'murabahah', w = can('write'), T = todayISO(), L = DB.shariaContracts;
  const MB = L.filter(c => c.kind === 'murabahah').map(c => ({ c, S: mbState(c, T) })), IJ = L.filter(c => ['ijarah', 'imbt'].includes(c.kind)).map(c => ({ c, S: ijState(c, T) })), SY = L.filter(c => ['mudharabah', 'musyarakah'].includes(c.kind));
  const toBill = IJ.filter(x => x.c.status === 'active' && x.S.toBill.length);
  const head = pageHead('Akad Syariah', w ? `<button class="btn primary" data-sh-new="${v === 'syirkah' ? 'mudharabah' : v === 'ijarah' ? 'ijarah' : 'murabahah'}">${icon('plus', 16)} Akad baru</button>${toBill.length ? `<button class="btn" data-ij-bill>Tagih ujrah jatuh tempo (${sum(toBill, x => x.S.toBill.length)})</button>` : ''}${acctBalance(shA('qard_fund')) ? '<button class="btn" data-qard-use>Salurkan dana kebajikan</button>' : ''}` : '',
    'Pembiayaan jual-beli murabahah, sewa ijarah/IMBT, dan dana kemitraan mudharabah/musyarakah sesuai PSAK syariah: margin diakui seiring angsuran diterima, denda keterlambatan (ta\'zir) menjadi dana kebajikan — bukan pendapatan — dan bagi hasil dihitung dari laba atau pendapatan aktual.') + tabs(SALES_TABS, '#/sharia') +
    `<div class="kpis row"><div class="kpi"><span>Piutang murabahah (neto)</span><b>${money(sum(MB, x => x.S.net))}</b></div><div class="kpi"><span>Margin ditangguhkan</span><b>${money(sum(MB, x => x.S.def))}</b></div><div class="kpi"><span>Piutang ijarah</span><b>${money(sum(IJ, x => x.S.out))}</b></div><div class="kpi ${[...MB, ...IJ].some(x => x.S.days > 90) ? 'warn' : ''}"><span>Tunggakan &gt; 90 hari</span><b>${money(sum([...MB, ...IJ].filter(x => x.S.days > 90), x => x.S.arrears))}</b></div><div class="kpi"><span>Dana syirkah temporer</span><b>${money(sum(SY, syCapLeft))}</b></div><div class="kpi"><span>Dana kebajikan</span><b>${money(acctBalance(shA('qard_fund')))}</b></div></div>
    <nav class="seg">${[['murabahah', 'Murabahah'], ['ijarah', 'Ijarah & IMBT'], ['syirkah', 'Mudharabah & musyarakah']].map(([k, l]) => `<a href="#/sharia?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  const kolCell = x => `<span class="status ${x.S.kol[1]}">${x.S.kol[0]}</span>${x.S.arrears > 0.004 ? `<div class="muted small">tunggak ${money(x.S.arrears)} · ${x.S.days} hari</div>` : ''}`;
  if (v === 'murabahah') return head + dataTable([{ h: 'Akad', f: x => `<a href="#" data-shr-open="${x.c.id}"><b>${esc(x.c.number)}</b></a><div class="muted small">${fmtDate(x.c.date)} · ${esc(x.c.object || '')}</div>` }, { h: 'Nasabah', f: x => esc(partyName('customer', x.c.customerId)) },
    { h: 'Harga jual', cls: 'num', f: x => `${money(num(x.c.cost) + num(x.c.margin))}<div class="muted small">pokok ${money(x.c.cost)} · margin ${money(x.c.margin)}</div>` }, { h: 'Angsuran', cls: 'num', f: x => `${money(mbSched(x.c)[0]?.amount)} × ${x.c.tenor}` }, { h: 'Sisa piutang', cls: 'num', f: x => `<b>${money(x.S.out)}</b><div class="muted small">margin tangguhan ${money(x.S.def)}</div>` }, { h: 'Kolektibilitas', f: kolCell },
    { h: '', cls: 'right', f: x => w && x.c.status === 'active' ? `<button class="btn sm primary" data-mb-pay="${x.c.id}">Angsuran</button> <button class="btn sm" data-mb-settle="${x.c.id}">Lunasi</button>` : '' }], MB, { empty: 'Belum ada akad murabahah.' }) +
    '<p class="muted small">PSAK 102: piutang murabahah disajikan neto setelah dikurangi margin ditangguhkan; margin diakui proporsional terhadap angsuran yang diterima. Potongan pelunasan dipercepat mengurangi margin yang belum diakui. Denda keterlambatan hanya boleh dikenakan pada nasabah mampu yang menunda dan dicatat sebagai dana kebajikan (Fatwa DSN-MUI 17/2000).</p>';
  if (v === 'ijarah') return head + dataTable([{ h: 'Akad', f: x => `<a href="#" data-shr-open="${x.c.id}"><b>${esc(x.c.number)}</b></a><div class="muted small">${SHR_KIND[x.c.kind]} · ${esc(x.c.object || '')}</div>` }, { h: 'Penyewa', f: x => esc(partyName('customer', x.c.customerId)) },
    { h: 'Ujrah / bulan', cls: 'num', f: x => `${money(x.c.ujrah)}<div class="muted small">${x.c.tenor} bulan</div>` }, { h: 'Ditagih', cls: 'num', f: x => `${x.S.billed} / ${x.c.tenor}${x.S.toBill.length ? `<div class="muted small">${x.S.toBill.length} jatuh tempo belum ditagih</div>` : ''}` }, { h: 'Piutang', cls: 'num', f: x => money(x.S.out) }, { h: 'Kolektibilitas', f: kolCell },
    { h: '', cls: 'right', f: x => w && x.c.status === 'active' ? `<button class="btn sm primary" data-ij-pay="${x.c.id}">Bayar</button>${x.c.kind === 'imbt' && x.S.billed >= num(x.c.tenor) && x.S.out <= 0.004 ? ` <button class="btn sm" data-ij-transfer="${x.c.id}">Pindahkan kepemilikan</button>` : ''}` : x.c.status === 'transferred' ? '<span class="muted small">kepemilikan dipindahkan</span>' : '' }], IJ, { empty: 'Belum ada akad ijarah.' }) +
    '<p class="muted small">PSAK 107: pendapatan ijarah diakui selama masa akad saat manfaat diserahkan (per jatuh tempo ujrah); objek ijarah tetap aset pemberi sewa dan disusutkan di modul aset tetap. Pada IMBT, pemindahan kepemilikan (hibah/jual) dicatat sebagai pelepasan aset di modul aset tetap.</p>';
  return head + dataTable([{ h: 'Akad', f: c => `<a href="#" data-shr-open="${c.id}"><b>${esc(c.number)}</b></a><div class="muted small">${SHR_KIND[c.kind]} · ${fmtDate(c.date)}</div>` }, { h: 'Pemilik dana', f: c => esc(c.partner) + (c.classId ? `<div class="muted small">usaha: ${esc(byId('classes', c.classId)?.name || '')}</div>` : '') },
    { h: 'Nisbah', cls: 'num', f: c => `${num(c.nisbah)}% : ${100 - num(c.nisbah)}%<div class="muted small">${c.basis === 'revenue' ? 'bagi pendapatan' : 'bagi laba'}</div>` }, { h: 'Modal tersisa', cls: 'num', f: c => `<b>${money(syCapLeft(c))}</b><div class="muted small">dari ${money(c.capital)}</div>` },
    { h: 'Bagi hasil dibayar / terutang', cls: 'num', f: c => `${money(sum((c.dists || []).filter(d => d.paid), d => d.share))} / ${money(sum((c.dists || []).filter(d => !d.paid), d => d.share))}` }, { h: 'Distribusi terakhir', f: c => { const d = (c.dists || []).slice(-1)[0]; return d ? `${fmtDate(d.to)}${d.loss ? ` <span class="neg">rugi ${money(d.loss)}</span>` : ''}` : '—'; } },
    { h: '', cls: 'right', f: c => w && c.status === 'active' ? `<button class="btn sm primary" data-sy-dist="${c.id}">Bagi hasil</button> <button class="btn sm" data-sy-ret="${c.id}">Kembalikan modal</button>` : c.status === 'closed' ? '<span class="muted small">selesai</span>' : '' }], SY, { empty: 'Belum ada dana mudharabah/musyarakah.' }) +
    '<p class="muted small">Dana syirkah temporer (PSAK 105/106) bukan utang dan bukan ekuitas: bagi hasil dibagi sesuai nisbah dari hasil usaha aktual. Pada mudharabah, kerugian bukan karena kelalaian pengelola ditanggung pemilik dana sebesar modalnya; pada musyarakah, kerugian dibagi menurut porsi modal.</p>';
}
function openShariaNew(kind) {
  const custs = DB.customers.filter(c => c.active !== false), cls = DB.classes || [], T = todayISO();
  const m = openModal({ title: 'Akad syariah baru', size: 'lg', body: `<form data-shrf onsubmit="return false"><div class="grid g3">${field('Jenis akad', `<select class="input" name="kind">${Object.entries(SHR_KIND).map(([k, l]) => `<option value="${k}" ${k === kind ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}${field('Tanggal akad', `<input class="input" type="date" name="date" value="${T}">`)}${field('No. akad', '<input class="input" name="number">')}</div>
    <div data-sk="sale"><div class="grid g3">${field('Nasabah / penyewa', `<select class="input" name="customerId"><option value="">—</option>${options(custs, '')}</select>`)}${field('Objek akad', '<input class="input" name="object" placeholder="mis. Mesin jahit 10 unit, ruko Blok A">')}${field('Angsuran pertama', `<input class="input" type="date" name="firstDue" value="${addMonthsKeep(T, 1)}">`)}</div>
      <div data-sk="mb" class="grid g3">${field('Harga perolehan (pokok)', '<input class="input num" type="number" name="cost">')}${field('Margin', '<input class="input num" type="number" name="margin">')}${field('Uang muka (urbun)', '<input class="input num" type="number" name="dp" value="0">')}${field('Tenor (bulan)', '<input class="input num" type="number" name="tenor" value="12">')}${field('Barang diambil dari / dibayar dengan', acctSel('srcAcct', sysAcct('inventory')?.id, a => ['inventory', 'bank', 'oca', 'ap'].includes(a.type)))}${field('Uang muka diterima di', acctSel('dpAcct', firstBank(), a => a.type === 'bank'))}</div>
      <div data-sk="ij" class="grid g3">${field('Ujrah per bulan', '<input class="input num" type="number" name="ujrah">')}${field('Tenor (bulan)', '<input class="input num" type="number" name="ijTenor" value="12">')}${field('Aset tetap (objek ijarah)', `<select class="input" name="assetId"><option value="">—</option>${options((DB.assets || []).filter(a => !a.disposed), '')}</select>`)}</div></div>
    <div data-sk="sy"><div class="grid g3">${field('Pemilik dana (shahibul maal / mitra)', '<input class="input" name="partner">')}${field('Modal diterima', '<input class="input num" type="number" name="capital">')}${field('Diterima di', acctSel('capAcct', firstBank(), a => a.type === 'bank'))}${field('Nisbah pemilik dana (%)', '<input class="input num" type="number" step="any" name="nisbah" value="40">')}${field('Dasar bagi hasil', '<select class="input" name="basis"><option value="profit">Bagi laba (profit sharing)</option><option value="revenue">Bagi pendapatan (revenue sharing)</option></select>')}${field('Usaha yang dibiayai (kelas, opsional)', `<select class="input" name="classId"><option value="">Seluruh perusahaan</option>${options(cls, '')}</select>`)}
      ${field('Modal perusahaan sendiri (musyarakah)', '<input class="input num" type="number" name="ourCapital" value="0">')}</div></div><p data-sh-info class="small"></p></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan &amp; bukukan</button>' });
  const f = $('[data-shrf]', m.el);
  const sync = () => { const k = f.kind.value, sale = ['murabahah', 'ijarah', 'imbt'].includes(k); $('[data-sk=sale]', f).style.display = sale ? '' : 'none'; $('[data-sk=sy]', f).style.display = sale ? 'none' : ''; $('[data-sk=mb]', f).style.display = k === 'murabahah' ? '' : 'none'; $('[data-sk=ij]', f).style.display = ['ijarah', 'imbt'].includes(k) ? '' : 'none';
    if (!f.number.dataset.touched) f.number.value = shNext(k, { murabahah: 'MRB-', ijarah: 'IJR-', imbt: 'IMBT-', mudharabah: 'MDH-', musyarakah: 'MSY-' }[k]);
    const info = $('[data-sh-info]', f);
    if (k === 'murabahah') { const fin = num(f.cost.value) + num(f.margin.value) - num(f.dp.value), n = Math.max(1, num(f.tenor.value)); info.textContent = fin > 0 ? `Dibiayai ${money(fin)} · angsuran ${money(fin / n)} × ${n} · margin ${num(f.cost.value) ? (num(f.margin.value) / num(f.cost.value) * 100).toFixed(2) : 0}% dari pokok (${num(f.cost.value) ? (num(f.margin.value) / num(f.cost.value) / n * 1200).toFixed(2) : 0}% setara per tahun)` : ''; }
    else if (sale) info.textContent = num(f.ujrah.value) ? `Total ujrah ${money(num(f.ujrah.value) * num(f.ijTenor.value))}` : '';
    else info.textContent = k === 'musyarakah' && num(f.capital.value) ? `Porsi modal pemilik dana ${(num(f.capital.value) / (num(f.capital.value) + num(f.ourCapital.value)) * 100).toFixed(1)}% — kerugian dibagi menurut porsi ini` : k === 'mudharabah' ? 'Kerugian usaha ditanggung pemilik dana sebesar modalnya' : ''; };
  f.number.addEventListener('input', () => { f.number.dataset.touched = 1; }); f.addEventListener('input', sync); f.addEventListener('change', sync); sync();
  $('[data-ok]', m.el).onclick = async () => {
    const k = f.kind.value, base = { id: uid(), kind: k, number: f.number.value.trim(), date: f.date.value, created: new Date().toISOString() }; let ops;
    if (k === 'murabahah') { const c = { ...base, customerId: f.customerId.value, object: f.object.value.trim(), cost: num(f.cost.value), margin: num(f.margin.value), dp: num(f.dp.value), tenor: Math.max(1, Math.round(num(f.tenor.value))), firstDue: f.firstDue.value, srcAcct: f.srcAcct.value, payments: [] };
      if (!c.customerId || !(c.cost > 0) || c.margin < 0) return toast('Isi nasabah, pokok, dan margin', 'err'); if (mbFin(c) <= 0) return toast('Uang muka melebihi harga jual', 'err'); ops = mbOpenOps(c, f.dpAcct.value); }
    else if (k === 'ijarah' || k === 'imbt') { const c = { ...base, customerId: f.customerId.value, object: f.object.value.trim(), ujrah: num(f.ujrah.value), tenor: Math.max(1, Math.round(num(f.ijTenor.value))), firstDue: f.firstDue.value, assetId: f.assetId.value, billed: 0, payments: [], status: 'active' };
      if (!c.customerId || !(c.ujrah > 0)) return toast('Isi penyewa dan ujrah', 'err'); ops = [{ coll: 'shariaContracts', data: c }]; }
    else { const c = { ...base, partner: f.partner.value.trim(), capital: num(f.capital.value), nisbah: num(f.nisbah.value), basis: f.basis.value, classId: f.classId.value, ourCapital: k === 'musyarakah' ? num(f.ourCapital.value) : 0, dists: [], returns: [] };
      if (!c.partner || !(c.capital > 0)) return toast('Isi pemilik dana dan modal', 'err'); if (!(c.nisbah > 0 && c.nisbah < 100)) return toast('Nisbah harus antara 0 dan 100%', 'err'); ops = syOpenOps(c, f.capAcct.value); }
    if (!await closeGuard([base.date])) return;
    try { await commitBatch(ops, 'Akad syariah'); m.close(); toast('Akad disimpan'); location.hash = '#/sharia?v=' + (k === 'murabahah' ? 'murabahah' : ['ijarah', 'imbt'].includes(k) ? 'ijarah' : 'syirkah'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openSharia(id) {
  const c = byId('shariaContracts', id), T = todayISO(), J = DB.journals.filter(j => j.shariaId === id).sort((a, b) => a.date.localeCompare(b.date));
  let body = '';
  if (c.kind === 'murabahah' || c.kind === 'ijarah' || c.kind === 'imbt') {
    const S = c.kind === 'murabahah' ? mbSched(c) : ijSched(c), paid = c.kind === 'murabahah' ? mbPaid(c) : ijPaid(c); let cum = 0;
    body = `<p>${esc(partyName('customer', c.customerId))} · ${esc(c.object || '')}</p>` + dataTable([{ h: 'Ke', f: s => s.no }, { h: 'Jatuh tempo', f: s => fmtDate(s.due) }, { h: 'Angsuran', cls: 'num', f: s => money(s.amount) }, { h: 'Status', f: s => { cum = round2(cum + s.amount); return cum <= paid + 0.004 ? '<span class="status st-paid">Lunas</span>' : cum - s.amount < paid ? '<span class="status st-partial">Sebagian</span>' : s.due < T ? `<span class="status st-overdue">Tunggak ${daysBetween(s.due, T)} hari</span>` : '—'; } }], S);
  } else body = `<p>${esc(c.partner)} · modal ${money(c.capital)} · nisbah ${c.nisbah}% (${c.basis === 'revenue' ? 'bagi pendapatan' : 'bagi laba'})</p>` + dataTable([{ h: 'Periode', f: d => `${fmtDate(d.from)} – ${fmtDate(d.to)}` }, { h: 'Pendapatan', cls: 'num', f: d => money(d.rev) }, { h: 'Laba', cls: 'num', f: d => money(d.profit) }, { h: 'Bagi hasil', cls: 'num', f: d => money(d.share) }, { h: 'Rugi ditanggung', cls: 'num', f: d => d.loss ? money(d.loss) : '' }, { h: '', cls: 'right', f: d => d.share && !d.paid && can('write') ? `<button class="btn sm" data-sy-pay="${c.id}|${d.id}">Bayar</button>` : d.paid ? `<span class="muted small">dibayar ${fmtDate(d.paidDate)}</span>` : '' }], c.dists || [], { empty: 'Belum ada distribusi.' });
  openModal({ title: `${SHR_KIND[c.kind]} ${c.number}`, size: 'lg', body: body + '<h4>Jurnal</h4>' + dataTable([{ h: 'No.', f: j => `<a href="#" data-open="journal" data-id="${j.id}">${esc(j.number)}</a>` }, { h: 'Tanggal', f: j => fmtDate(j.date) }, { h: 'Keterangan', f: j => esc(j.memo) }, { h: 'Jumlah', cls: 'num', f: j => money(sum(j.lines, l => num(l.debit))) }], J, { empty: '—' }), footer: '<button class="btn" data-close>Tutup</button>' });
}
function openShPay(id, mode) {
  const c = byId('shariaContracts', id), mb = c.kind === 'murabahah', S = mb ? mbState(c) : ijState(c);
  const nextAmt = mb ? (S.arrears || S.next?.amount || S.out) : (S.out || num(c.ujrah));
  const settle = mode === 'settle';
  const m = openModal({ title: (settle ? 'Pelunasan dipercepat ' : mb ? 'Angsuran ' : 'Pembayaran ujrah ') + c.number, body: `<form data-shp onsubmit="return false"><div class="grid g2">${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Diterima di', acctSel('acct', firstBank(), a => a.type === 'bank'))}
    ${settle ? field(`Potongan pelunasan (maks. margin belum diakui ${money(S.def)})`, '<input class="input num" type="number" name="disc" value="0">') : field('Jumlah angsuran', `<input class="input num" type="number" name="amount" value="${round2(Math.min(nextAmt, mb ? S.out : 1e15))}">`) + field("Ta'zir / denda keterlambatan (dana kebajikan)", '<input class="input num" type="number" name="tazir" value="0">')}</div>
    <p class="small" data-shp-info>${mb ? `Sisa piutang ${money(S.out)} · margin tangguhan ${money(S.def)}` : `Piutang ujrah ${money(S.out)}`}${S.arrears ? ` · tunggakan ${money(S.arrears)} (${S.days} hari)` : ''}</p></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Catat</button>' });
  const f = $('[data-shp]', m.el);
  if (settle) f.addEventListener('input', () => { $('[data-shp-info]', f).textContent = `Dibayar nasabah ${money(S.out - Math.min(num(f.disc.value), S.def))} · margin diakui ${money(S.def - Math.min(num(f.disc.value), S.def))}`; });
  $('[data-ok]', m.el).onclick = async () => {
    const d = f.date.value; if (!await closeGuard([d])) return; let ops;
    if (settle) { if (num(f.disc.value) > S.def + 0.004) return toast('Potongan melebihi margin yang belum diakui', 'err'); ops = mbSettleOps(c, { date: d, discount: f.disc.value, acct: f.acct.value }); }
    else { const a = num(f.amount.value); if (!(a > 0)) return toast('Isi jumlah', 'err'); if (mb && a > S.out + 0.004) return toast('Melebihi sisa piutang', 'err'); if (!mb && a > S.out + 0.004 && !await confirmDialog('Jumlah melebihi ujrah yang sudah ditagih. Catat sebagai pembayaran di muka?')) return;
      ops = (mb ? mbPayOps : ijPayOps)(c, { date: d, amount: a, tazir: num(f.tazir.value), acct: f.acct.value }); }
    try { await commitBatch(ops, 'Pembayaran akad'); m.close(); toast('Pembayaran dicatat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openSyDist(id) {
  const c = byId('shariaContracts', id), last = (c.dists || []).slice(-1)[0], from0 = last ? addDays(last.to, 1) : c.date, to0 = monthEnd(addMonthsKeep(todayISO(), -1)) >= from0 ? monthEnd(addMonthsKeep(todayISO(), -1)) : todayISO();
  const m = openModal({ title: 'Bagi hasil ' + c.number, body: `<form data-syd onsubmit="return false"><div class="grid g3">${field('Dari', `<input class="input" type="date" name="from" value="${from0}">`)}${field('Sampai', `<input class="input" type="date" name="to" value="${to0}">`)}${field('Tanggal jurnal', `<input class="input" type="date" name="date" value="${to0}">`)}</div><div data-syd-info></div></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Bukukan</button>' });
  const f = $('[data-syd]', m.el), sync = () => { if (!f.from.value || !f.to.value || f.to.value < f.from.value) return; const x = syDistCalc(c, f.from.value, f.to.value);
    $('[data-syd-info]', f).innerHTML = `<p>Pendapatan usaha ${money(x.rev)} · laba ${money(x.profit)} · dasar ${c.basis === 'revenue' ? 'pendapatan' : 'laba'} <b>${money(x.base)}</b></p>` + (x.share ? `<p>Bagian pemilik dana ${c.nisbah}% = <b>${money(x.share)}</b>; bagian pengelola ${money(x.base - x.share)}</p>` : x.loss ? `<p class="neg">Rugi — ditanggung pemilik dana ${money(x.loss)} (mengurangi modal)</p>` : '<p class="muted">Tidak ada bagi hasil.</p>'); };
  f.addEventListener('change', sync); sync();
  $('[data-ok]', m.el).onclick = async () => { if (f.to.value < f.from.value) return toast('Periode tidak valid', 'err'); if (!await closeGuard([f.date.value])) return;
    try { await commitBatch(syDistOps(c, f.from.value, f.to.value, f.date.value), 'Bagi hasil'); m.close(); toast('Bagi hasil dibukukan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}
CLICK_EXT.push(
  ['[data-sh-new]', (x, e, { W }) => W(() => openShariaNew(x.dataset.shNew))],
  ['[data-shr-open]', (x, e) => { e.preventDefault(); openSharia(x.dataset.shrOpen); }],
  ['[data-mb-pay]', (x, e, { W }) => W(() => openShPay(x.dataset.mbPay))],
  ['[data-mb-settle]', (x, e, { W }) => W(() => openShPay(x.dataset.mbSettle, 'settle'))],
  ['[data-ij-pay]', (x, e, { W }) => W(() => openShPay(x.dataset.ijPay))],
  ['[data-ij-bill]', (x, e, { W }) => W(async () => { const ops = DB.shariaContracts.filter(c => ['ijarah', 'imbt'].includes(c.kind) && c.status === 'active').flatMap(c => ijBillOps(c)); if (!ops.length) return toast('Tidak ada ujrah jatuh tempo');
    if (!await closeGuard(ops.filter(o => o.coll === 'journals').map(o => o.data.date))) return; try { await commitBatch(ops, 'Tagih ujrah'); toast(`${ops.filter(o => o.coll === 'journals').length} ujrah ditagih`); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-ij-transfer]', (x, e, { W }) => W(async () => { const c = byId('shariaContracts', x.dataset.ijTransfer); if (!await confirmDialog(`Catat pemindahan kepemilikan ${c.object || 'objek'} kepada ${partyName('customer', c.customerId)}? Lepaskan asetnya di modul Aset Tetap.`)) return;
    try { await commitBatch([{ coll: 'shariaContracts', data: { ...c, status: 'transferred', transferDate: todayISO() } }], 'IMBT'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-sy-dist]', (x, e, { W }) => W(() => openSyDist(x.dataset.syDist))],
  ['[data-sy-pay]', (x, e, { W }) => W(async () => { const [id, did] = x.dataset.syPay.split('|'), c = byId('shariaContracts', id); try { await commitBatch(syPayOps(c, did, todayISO(), firstBank()), 'Bayar bagi hasil'); toast('Bagi hasil dibayar'); document.querySelector('.modal [data-close]')?.click(); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-sy-ret]', (x, e, { W }) => W(async () => { const c = byId('shariaContracts', x.dataset.syRet), v = await promptDialog(`Jumlah modal dikembalikan (sisa ${money(syCapLeft(c))}):`, { title: 'Pengembalian modal', type: 'number', value: String(syCapLeft(c)) }); if (v == null || !(num(v) > 0)) return;
    try { await commitBatch(syReturnOps(c, todayISO(), v, firstBank()), 'Pengembalian modal'); toast('Modal dikembalikan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-qard-use]', (x, e, { W }) => W(async () => { const bal = acctBalance(shA('qard_fund')), v = await promptDialog(`Jumlah disalurkan untuk kebajikan (saldo ${money(bal)}):`, { title: 'Dana kebajikan', type: 'number', value: String(bal) }); if (v == null || !(num(v) > 0)) return; if (num(v) > bal + 0.004) return toast('Melebihi saldo dana kebajikan', 'err');
    const to = await promptDialog('Penerima / keterangan:', { title: 'Dana kebajikan' }); if (to == null) return;
    try { await commitBatch([{ coll: 'journals', data: shJ(todayISO(), 'Penyaluran dana kebajikan — ' + to, [{ acct: shA('qard_fund'), debit: num(v), credit: 0 }, { acct: firstBank(), debit: 0, credit: num(v) }]) }], 'Dana kebajikan'); toast('Disalurkan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
);
