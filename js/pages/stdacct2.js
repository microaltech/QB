/* =========================================================
   Batch BK — Standar akuntansi lanjutan
   1. Hibah pemerintah (PSAK 61): hibah terkait aset diakui sebagai pendapatan tangguhan dan diamortisasi sebanding
      penyusutan aset; hibah terkait penghasilan diakui sepanjang periode beban yang dikompensasi; syarat & tenggat,
      pengembalian hibah bila syarat tidak terpenuhi
   2. Aset tidak lancar dimiliki untuk dijual & operasi dihentikan (PSAK 58): reklasifikasi, penyusutan berhenti,
      diukur pada nilai terendah antara nilai tercatat dan nilai wajar dikurangi biaya untuk menjual, pengukuran ulang,
      penjualan, pembatalan rencana; laba rugi operasi dihentikan per proyek/lokasi
   3. Properti investasi (PSAK 13): model biaya (penyusutan, nilai wajar diungkapkan) atau model nilai wajar
      (selisih ke laba rugi), pendapatan sewa & imbal hasil, transfer dari aset tetap, penjualan
   ========================================================= */
SYS_ACCOUNTS.push(
  ['a1480', '1-1480', 'Aset Tidak Lancar Dimiliki untuk Dijual', 'oca', 'hfs'],
  ['a1730', '1-1730', 'Properti Investasi', 'oa', 'ip_asset'],
  ['a1735', '1-1735', 'Akumulasi Penyusutan Properti Investasi', 'oa', 'ip_accum'],
  ['a2590', '2-2590', 'Pendapatan Hibah Pemerintah Ditangguhkan', 'ocl', 'grant_def'],
  ['a7150', '7-7150', 'Pendapatan Hibah Pemerintah', 'oi', 'grant_inc'],
  ['a7160', '7-7160', 'Laba (Rugi) Nilai Wajar Properti Investasi', 'oi', 'ip_fv'],
  ['a6890', '6-6890', 'Beban Penyusutan Properti Investasi', 'expense', 'ip_dep'],
);
ACCT_TABS.push(['#/grants', 'Hibah pemerintah'], ['#/held-for-sale', 'Dimiliki untuk dijual'], ['#/inv-property', 'Properti investasi']);
const bkA = k => sysAcct(k)?.id || '';
const bkJ = (date, memo, lines, extra = {}, alloc) => ({ id: uid(), number: (alloc || numberAllocator())('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });
/* Penyusutan yang belum dibukukan untuk satu aset sampai bulan tertentu (dipisah dari jurnal penyusutan massal) */
const bkCatchUpDep = (a, upto, alloc) => depreciationOps(upto, alloc).map(o => ({ coll: o.coll, data: { ...o.data, lines: o.data.lines.filter(l => l.assetId === a.id) } })).filter(o => o.data.lines.length);

/* ---------- 1. Hibah pemerintah ---------- */
const GRANT_KIND = { asset: 'Terkait aset', income: 'Terkait penghasilan' };
/* Porsi kumulatif yang sudah layak diakui sampai akhir bulan m (0–1) */
function grantFrac(g, m) {
  const a = g.kind === 'asset' && g.assetId ? byId('assets', g.assetId) : null, g0 = ym(g.date);
  if (a) { const S = assetSchedule(a).filter(s => s.month >= g0), tot = sum(S, s => s.amount); if (tot > 0) return Math.min(1, sum(S.filter(s => s.month <= m), s => s.amount) / tot); }
  const start = g.startMonth || g0, n = Math.max(1, num(g.months) || 1), k = ymDiff(start, m) + 1;
  return Math.max(0, Math.min(1, k / n));
}
function grantOpenOps(g, alloc = numberAllocator()) {
  const j = bkJ(g.date, `Penerimaan hibah ${g.grantor ? g.grantor + ' — ' : ''}${g.name}`, [{ acct: g.recvAcct, debit: g.amount }, { acct: bkA('grant_def'), credit: g.amount }], { grantId: g.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'grants', data: { ...g, recognized: 0, through: ymAdd(ym(g.date), -1), status: 'active', journalId: j.id } }];
}
function grantRunOps(g, upto, alloc = numberAllocator()) {
  if (g.status !== 'active') return [];
  const ops = []; let rec = num(g.recognized), m = g.through;
  while (m < upto) {
    m = ymAdd(m, 1); const tgt = Math.round(num(g.amount) * grantFrac(g, m)), amt = round2(tgt - rec);
    if (amt > 0.004) { ops.push({ coll: 'journals', data: bkJ(monthEnd(m + '-01'), `Pengakuan hibah ${g.name} ${m}`, [{ acct: bkA('grant_def'), debit: amt }, { acct: bkA('grant_inc'), credit: amt }], { grantId: g.id, grantMonth: m }, alloc) }); rec = round2(rec + amt); }
    if (rec >= num(g.amount) - 0.004) break;
  }
  return m === g.through ? [] : [...ops, { coll: 'grants', data: { ...g, recognized: rec, through: m, status: rec >= num(g.amount) - 0.004 ? 'done' : 'active' } }];
}
/* Pengembalian hibah: dibebankan dulu ke saldo tangguhan; kelebihannya langsung menjadi beban (mengurangi pendapatan hibah) */
function grantRepayOps(g, { date, amount, acct, reason = '' }, alloc = numberAllocator()) {
  const left = round2(num(g.amount) - num(g.recognized)), amt = round2(num(amount)), lines = [{ acct: bkA('grant_def'), debit: left }, { acct, credit: amt }];
  if (amt > left) lines.push({ acct: bkA('grant_inc'), debit: amt - left, desc: 'Pengembalian hibah melebihi saldo tangguhan' });
  else if (amt < left) lines.push({ acct: bkA('grant_inc'), credit: left - amt, desc: 'Sisa hibah tidak wajib dikembalikan' });
  const j = bkJ(date, `Pengembalian hibah ${g.name}${reason ? ' — ' + reason : ''}`, lines, { grantId: g.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'grants', data: { ...g, status: 'repaid', repaid: { date, amount: amt, reason, journalId: j.id }, recognized: num(g.amount) } }];
}
function pageGrants() {
  const w = can('write'), T = todayISO(), upto = ym(addMonthsKeep(T, -1)), L = DB.grants.slice().sort((a, b) => b.date.localeCompare(a.date));
  const pend = L.filter(g => g.status === 'active' && g.through < upto).length, soon = L.filter(g => g.status === 'active' && g.condDeadline && !g.condMet && g.condDeadline <= addDays(T, 60));
  const GST = { active: ['Berjalan', 'st-open'], done: ['Selesai diakui', 'st-paid'], repaid: ['Dikembalikan', 'st-void'] };
  return pageHead('Hibah Pemerintah', w ? `<button class="btn primary" data-grant-new>${icon('plus', 16)} Hibah diterima</button>` : '', 'PSAK 61: hibah diakui bila ada keyakinan memadai syarat akan dipenuhi dan hibah akan diterima. Hibah aset dicatat sebagai pendapatan tangguhan dan diakui sebanding penyusutan aset; hibah penghasilan diakui sepanjang periode beban yang dikompensasi.') + tabs(ACCT_TABS, '#/grants') +
    `<div class="kpis row"><div class="kpi"><span>Hibah diterima</span><b>${money(sum(L, g => g.amount))}</b></div><div class="kpi"><span>Saldo ditangguhkan</span><b>${money(acctBalance(bkA('grant_def')))}</b></div><div class="kpi"><span>Diakui tahun ${T.slice(0, 4)}</span><b>${money(acctBalance(bkA('grant_inc'), T.slice(0, 4) + '-01-01', T))}</b></div><div class="kpi ${soon.length ? 'warn' : ''}"><span>Syarat jatuh tempo ≤ 60 hari</span><b>${soon.length}</b></div></div>` +
    `<div class="actions">${w && pend ? `<button class="btn" data-grant-run="${upto}">Akui pendapatan hibah s.d. ${upto} (${pend} hibah)</button>` : ''}</div>` +
    dataTable([{ h: 'Hibah', f: g => `<b>${esc(g.name)}</b><div class="muted small">${esc(g.grantor || '')} · ${fmtDate(g.date)}</div>` }, { h: 'Jenis', f: g => `${GRANT_KIND[g.kind]}<div class="muted small">${g.kind === 'asset' && g.assetId ? esc(byId('assets', g.assetId)?.name || '') : `${num(g.months)} bln mulai ${g.startMonth || ym(g.date)}`}</div>` },
      { h: 'Jumlah', cls: 'num', f: g => money(g.amount) }, { h: 'Diakui', cls: 'num', f: g => `${money(g.recognized)}<div class="muted small">s.d. ${g.through}</div>` }, { h: 'Tangguhan', cls: 'num', f: g => `<b>${money(g.status === 'repaid' ? 0 : num(g.amount) - num(g.recognized))}</b>` },
      { h: 'Syarat', f: g => g.conditions ? `${esc(g.conditions)}${g.condDeadline ? `<div class="small ${!g.condMet && g.condDeadline < T ? 'neg' : 'muted'}">${g.condMet ? '✓ terpenuhi' : 'tenggat ' + fmtDate(g.condDeadline)}</div>` : ''}` : '—' },
      { h: 'Status', f: g => `<span class="status ${GST[g.status][1]}">${GST[g.status][0]}</span>` },
      { h: '', cls: 'right', f: g => w && g.status !== 'repaid' ? `${g.conditions && !g.condMet ? `<button class="btn sm" data-grant-met="${g.id}">Syarat terpenuhi</button> ` : ''}<button class="btn sm" data-grant-repay="${g.id}">Kembalikan</button>` : '' }], L, { empty: 'Belum ada hibah.' }) +
    '<p class="muted small">Hibah aset (mis. bantuan mesin atau bangunan) disajikan sebagai pendapatan tangguhan, bukan pengurang harga perolehan. Hibah berupa aset nonmoneter dicatat pada nilai wajar. Hibah yang wajib dikembalikan dicatat sebagai perubahan estimasi: dibebankan ke saldo tangguhan lalu kelebihannya ke laba rugi.</p>';
}
function openGrant() {
  const m = openModal({ title: 'Hibah pemerintah diterima', body: `<form data-gntf class="grid g2" onsubmit="return false">${field('Nama hibah / program', '<input class="input" name="name">', 'span2')}${field('Pemberi hibah', '<input class="input" name="grantor" placeholder="mis. Kementerian Perindustrian">')}${field('Tanggal diterima', `<input class="input" type="date" name="date" value="${todayISO()}">`)}
    ${field('Jumlah (atau nilai wajar aset)', '<input class="input num" type="number" name="amount">')}${field('Diterima di / aset nonmoneter', `<select class="input" name="recvAcct">${acctOptions(firstBank(), x => ['bank', 'fa', 'oa', 'oca'].includes(x.type), null)}</select>`)}
    ${field('Jenis', `<select class="input" name="kind">${Object.entries(GRANT_KIND).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${field('Aset terkait (penyusutan)', `<select class="input" name="assetId">${options(DB.assets.filter(a => !a.disposed), '', { blank: '— tidak ada —' })}</select>`)}
    ${field('Bulan mulai diakui', `<input class="input" type="month" name="startMonth" value="${ym(todayISO())}">`)}${field('Periode pengakuan (bulan)', '<input class="input num" type="number" name="months" value="12">')}
    ${field('Syarat hibah', '<input class="input" name="conditions" placeholder="mis. mempertahankan 50 tenaga kerja selama 2 tahun">', 'span2')}${field('Tenggat syarat', '<input class="input" type="date" name="condDeadline">')}<p class="span2 muted small">Hibah aset diakui sebanding penyusutan aset terkait; bila tidak ada aset terkait (mis. tanah dengan syarat), diakui merata selama periode pengakuan.</p></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Catat hibah</button>' });
  const f = $('[data-gntf]', m.el);
  $('[data-ok]', m.el).onclick = async () => { const g = { id: uid(), name: f.name.value.trim(), grantor: f.grantor.value.trim(), date: f.date.value, amount: round2(num(f.amount.value)), recvAcct: f.recvAcct.value, kind: f.kind.value, assetId: f.kind.value === 'asset' ? f.assetId.value : '', startMonth: f.startMonth.value, months: Math.max(1, Math.round(num(f.months.value))), conditions: f.conditions.value.trim(), condDeadline: f.condDeadline.value };
    if (!g.name || !(g.amount > 0) || !g.recvAcct) return toast('Isi nama, jumlah, dan akun penerimaan', 'err'); if (!await closeGuard([g.date])) return;
    try { await commitBatch(grantOpenOps(g), 'Hibah pemerintah'); m.close(); toast('Hibah dicatat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}

/* ---------- 2. Dimiliki untuk dijual (PSAK 58) ---------- */
function hfsClassifyOps(a, { date, fvlcs, discOp = false, classId = '', note = '' }, alloc = numberAllocator()) {
  const dep = bkCatchUpDep(a, ym(date), alloc), extra = round2(sum(dep, o => sum(o.data.lines, l => num(l.credit)))), C = assetCarrying(a, date);
  const accum = round2(C.accum + extra), carrying = round2(C.carrying - extra), loss = Math.max(0, round2(carrying - num(fvlcs)));
  const j = bkJ(date, `Reklasifikasi ${a.name} ke aset dimiliki untuk dijual`, [{ acct: bkA('hfs'), debit: carrying, assetId: a.id }, { acct: a.accumAcct, debit: accum, assetId: a.id }, ...(C.imp ? [{ acct: bkA('impair_acc'), debit: C.imp, assetId: a.id }] : []), { acct: a.assetAcct, credit: num(a.cost), assetId: a.id }], { hfsOf: a.id }, alloc);
  const ops = [...dep, { coll: 'journals', data: j }], ids = [j.id];
  if (loss) { const k = bkJ(date, `Rugi penurunan nilai ke nilai wajar dikurangi biaya untuk menjual — ${a.name}`, [{ acct: bkA('impair_loss'), debit: loss, assetId: a.id }, { acct: bkA('hfs'), credit: loss, assetId: a.id }], { hfsOf: a.id }, alloc); ops.push({ coll: 'journals', data: k }); ids.push(k.id); }
  ops.push({ coll: 'assets', data: { ...a, hfs: { status: 'held', date, carrying, accum, imp: C.imp, fvlcs: num(fvlcs), loss, discOp, classId, note, journalIds: ids, remeas: [] } } });
  if (discOp && classId) { const c = byId('classes', classId); if (c && !c.discOp) ops.push({ coll: 'classes', data: { ...c, discOp: { from: date, note } } }); }
  return ops;
}
const hfsValue = a => round2(num(a.hfs.carrying) - num(a.hfs.loss));
function hfsRemeasureOps(a, { date, fvlcs }, alloc = numberAllocator()) {
  const cur = hfsValue(a), d = round2(num(fvlcs) - cur), cap = round2(num(a.hfs.loss) + num(a.hfs.imp)), adj = d < 0 ? d : Math.min(d, cap);
  if (Math.abs(adj) < 0.005) return [{ coll: 'assets', data: { ...a, hfs: { ...a.hfs, fvlcs: num(fvlcs), remeas: [...a.hfs.remeas, { date, fvlcs: num(fvlcs), adj: 0 }] } } }];
  const j = bkJ(date, `Pengukuran ulang aset dimiliki untuk dijual ${a.name}`, adj < 0 ? [{ acct: bkA('impair_loss'), debit: -adj, assetId: a.id }, { acct: bkA('hfs'), credit: -adj, assetId: a.id }] : [{ acct: bkA('hfs'), debit: adj, assetId: a.id }, { acct: bkA('impair_rev'), credit: adj, assetId: a.id }], { hfsOf: a.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'assets', data: { ...a, hfs: { ...a.hfs, fvlcs: num(fvlcs), loss: round2(num(a.hfs.loss) - adj), remeas: [...a.hfs.remeas, { date, fvlcs: num(fvlcs), adj, journalId: j.id }] } } }];
}
function hfsSellOps(a, { date, proceeds, acct }, alloc = numberAllocator()) {
  const v = hfsValue(a), gain = round2(num(proceeds) - v);
  const j = bkJ(date, `Penjualan aset dimiliki untuk dijual ${a.name}`, [{ acct, debit: num(proceeds), assetId: a.id }, { acct: bkA('hfs'), credit: v, assetId: a.id }, { acct: sysAcct('disposal').id, debit: gain < 0 ? -gain : 0, credit: gain > 0 ? gain : 0, assetId: a.id }], { hfsOf: a.id, disposalOf: a.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'assets', data: { ...a, hfs: { ...a.hfs, status: 'sold', soldDate: date, proceeds: num(proceeds), gain }, disposed: { date, proceeds: num(proceeds), acct, journalId: j.id, hfs: true }, active: false } }];
}
/* Rencana penjualan batal: kembali ke aset tetap; penyusutan yang terlewat dibukukan oleh proses penyusutan biasa */
function hfsCancelOps(a, date, alloc = numberAllocator()) {
  const h = a.hfs, v = hfsValue(a), imp = round2(num(h.imp) + num(h.loss));
  const j = bkJ(date, `Pembatalan klasifikasi dimiliki untuk dijual ${a.name}`, [{ acct: a.assetAcct, debit: num(a.cost), assetId: a.id }, { acct: a.accumAcct, credit: num(h.accum), assetId: a.id }, ...(imp ? [{ acct: bkA('impair_acc'), credit: imp, assetId: a.id }] : []), { acct: bkA('hfs'), credit: v, assetId: a.id }], { hfsOf: a.id }, alloc);
  const imps = num(h.loss) ? [...(a.impairments || []), { date: h.date, amount: num(h.loss), note: 'PSAK 58', journalId: h.journalIds[1] }] : (a.impairments || []);
  return [{ coll: 'journals', data: j }, { coll: 'assets', data: { ...a, impairments: imps, hfs: { ...h, status: 'cancelled', cancelDate: date } } }];
}
/* Laba rugi per proyek/lokasi yang dihentikan, untuk penyajian terpisah */
function discOpsPL(from, to) {
  const D = DB.classes.filter(c => c.discOp), cls = Object.fromEntries(ACCOUNT_TYPES.map(t => [t.key, t.cls])), typ = Object.fromEntries(DB.accounts.map(a => [a.id, cls[a.type]]));
  const out = D.map(c => ({ c, inc: 0, exp: 0 })), byC = Object.fromEntries(out.map(x => [x.c.id, x]));
  let totInc = 0, totExp = 0;
  for (const r of ledger()) { if (r.date < from || r.date > to) continue; const t = typ[r.acct]; if (t !== 'income' && t !== 'expense') continue; const v = num(r.cr) - num(r.dr), x = byC[r.proj] || byC[r.loc];
    if (t === 'income') totInc += v; else totExp -= v; if (x) { if (t === 'income') x.inc += v; else x.exp -= v; } }
  const disc = { inc: round2(sum(out, x => x.inc)), exp: round2(sum(out, x => x.exp)) };
  return { rows: out.map(x => ({ ...x, inc: round2(x.inc), exp: round2(x.exp), pl: round2(x.inc - x.exp) })), cont: { inc: round2(totInc - disc.inc), exp: round2(totExp - disc.exp), pl: round2(totInc - totExp - disc.inc + disc.exp) }, disc: { ...disc, pl: round2(disc.inc - disc.exp) } };
}
function pageHeldForSale(params) {
  const w = can('write'), T = todayISO(), from = params.from || T.slice(0, 4) + '-01-01', to = params.to || T, H = DB.assets.filter(a => a.hfs && a.hfs.status !== 'cancelled'), held = H.filter(a => a.hfs.status === 'held'), P = discOpsPL(from, to);
  const HST = { held: ['Dimiliki untuk dijual', 'st-open'], sold: ['Terjual', 'st-paid'] };
  return pageHead('Dimiliki untuk Dijual & Operasi Dihentikan', w ? `<button class="btn primary" data-hfs-new>${icon('plus', 16)} Klasifikasikan aset</button>` : '', 'PSAK 58: aset yang nilai tercatatnya akan dipulihkan terutama melalui penjualan (tersedia segera, rencana aktif, penjualan sangat mungkin dalam 12 bulan) disajikan terpisah, tidak disusutkan, dan diukur pada nilai terendah antara nilai tercatat dan nilai wajar dikurangi biaya untuk menjual.') + tabs(ACCT_TABS, '#/held-for-sale') +
    `<div class="kpis row"><div class="kpi"><span>Aset dimiliki untuk dijual</span><b>${held.length}</b></div><div class="kpi"><span>Nilai tercatat</span><b>${money(acctBalance(bkA('hfs')))}</b></div><div class="kpi ${held.some(a => daysBetween(a.hfs.date, T) > 365) ? 'warn' : ''}"><span>Lewat 12 bulan</span><b>${held.filter(a => daysBetween(a.hfs.date, T) > 365).length}</b></div><div class="kpi"><span>Rugi penurunan nilai (PSAK 58)</span><b>${money(sum(H, a => a.hfs.loss))}</b></div></div>` +
    dataTable([{ h: 'Aset', f: a => `<b>${esc(a.name)}</b><div class="muted small">sejak ${fmtDate(a.hfs.date)}${a.hfs.discOp ? ' · operasi dihentikan' : ''}</div>` }, { h: 'Nilai tercatat saat klasifikasi', cls: 'num', f: a => money(a.hfs.carrying) }, { h: 'Nilai wajar − biaya jual', cls: 'num', f: a => money(a.hfs.fvlcs) },
      { h: 'Penurunan nilai', cls: 'num', f: a => a.hfs.loss ? `<span class="neg">${money(a.hfs.loss)}</span>` : '—' }, { h: 'Nilai tercatat', cls: 'num', f: a => `<b>${money(a.hfs.status === 'sold' ? 0 : hfsValue(a))}</b>` },
      { h: 'Status', f: a => `<span class="status ${HST[a.hfs.status][1]}">${HST[a.hfs.status][0]}</span>${a.hfs.status === 'sold' ? `<div class="small ${a.hfs.gain < 0 ? 'neg' : 'pos'}">${a.hfs.gain < 0 ? 'rugi' : 'laba'} ${money(Math.abs(a.hfs.gain))}</div>` : daysBetween(a.hfs.date, T) > 365 ? '<div class="small neg">&gt; 12 bulan — kaji ulang kriteria</div>' : ''}` },
      { h: '', cls: 'right', f: a => w && a.hfs.status === 'held' ? `<button class="btn sm" data-hfs-re="${a.id}">Ukur ulang</button> <button class="btn sm primary" data-hfs-sell="${a.id}">Jual</button> <button class="btn sm" data-hfs-cancel="${a.id}">Batalkan</button>` : '' }], H, { empty: 'Belum ada aset yang diklasifikasikan dimiliki untuk dijual.' }) +
    `<h3 class="section-title">Operasi dihentikan ${fmtDate(from)} – ${fmtDate(to)}</h3>` + (P.rows.length ? dataTable([{ h: 'Komponen', f: x => `<b>${esc(x.c.name)}</b><div class="muted small">dihentikan sejak ${fmtDate(x.c.discOp.from)}</div>` }, { h: 'Pendapatan', cls: 'num', f: x => money(x.inc) }, { h: 'Beban', cls: 'num', f: x => money(x.exp) }, { h: 'Laba (rugi)', cls: 'num', f: x => `<b class="${x.pl < 0 ? 'neg' : ''}">${money(x.pl)}</b>` }], P.rows) +
      `<table class="table compact" style="max-width:560px"><tbody><tr><td>Laba (rugi) dari operasi dilanjutkan (sebelum pajak)</td><td class="num"><b>${money(P.cont.pl)}</b></td></tr><tr><td>Laba (rugi) dari operasi dihentikan</td><td class="num"><b>${money(P.disc.pl)}</b></td></tr><tr><td>Laba (rugi) periode berjalan</td><td class="num"><b>${money(P.cont.pl + P.disc.pl)}</b></td></tr></tbody></table>`
      : '<p class="muted">Tandai proyek/lokasi sebagai operasi dihentikan saat mengklasifikasikan asetnya. Laba rugi dihitung dari transaksi yang diberi kelas tersebut.</p>') +
    '<p class="muted small">Penyusutan berhenti sejak bulan berikutnya setelah klasifikasi. Kenaikan nilai wajar berikutnya diakui sebagai laba paling tinggi sebesar akumulasi rugi penurunan nilai. Bila rencana penjualan dibatalkan, aset kembali ke aset tetap dan penyusutan yang terlewat dibukukan saat proses penyusutan berikutnya.</p>';
}
function openHfs() {
  const L = DB.assets.filter(a => !a.disposed && a.active !== false && !(a.hfs && a.hfs.status === 'held') && !(a.revals || []).length);
  const m = openModal({ title: 'Klasifikasikan dimiliki untuk dijual', body: `<form data-hff class="grid g2" onsubmit="return false">${field('Aset', `<select class="input" name="assetId">${options(L, '', { blank: 'Pilih aset' })}</select>`, 'span2')}${field('Tanggal klasifikasi', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Nilai wajar dikurangi biaya untuk menjual', '<input class="input num" type="number" name="fvlcs">')}
    ${field('Bagian dari operasi dihentikan', `<select class="input" name="classId"><option value="">Tidak</option>${DB.classes.filter(c => c.active !== false).map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select>`)}${field('Catatan (rencana penjualan, calon pembeli)', '<input class="input" name="note">')}<p class="span2 small" data-hf-info></p></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Klasifikasikan</button>' });
  const f = $('[data-hff]', m.el), sync = () => { const a = byId('assets', f.assetId.value); $('[data-hf-info]', f).textContent = a ? `Nilai tercatat ${money(assetCarrying(a, f.date.value).carrying)} (sebelum penyusutan yang belum dibukukan)` : ''; };
  f.addEventListener('change', sync);
  $('[data-ok]', m.el).onclick = async () => { const a = byId('assets', f.assetId.value); if (!a || f.fvlcs.value === '') return toast('Pilih aset dan isi nilai wajar', 'err'); if (!await closeGuard([f.date.value])) return;
    try { await commitBatch(hfsClassifyOps(a, { date: f.date.value, fvlcs: num(f.fvlcs.value), discOp: !!f.classId.value, classId: f.classId.value, note: f.note.value.trim() }), 'Dimiliki untuk dijual'); m.close(); toast('Aset diklasifikasikan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}

/* ---------- 3. Properti investasi (PSAK 13) ---------- */
const ipModel = () => DB.company.ipModel || 'cost';
function ipCarrying(p) { return p.model === 'fv' ? round2(num(p.value ?? p.cost)) : round2(num(p.cost) - num(p.accum)); }
function ipAcquireOps(p, payAcct, alloc = numberAllocator()) {
  const j = bkJ(p.date, `Perolehan properti investasi ${p.name}`, [{ acct: bkA('ip_asset'), debit: p.cost }, { acct: payAcct, credit: p.cost }], { ipId: p.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'invProps', data: { ...p, accum: 0, value: p.cost, through: ymAdd(ym(p.date), -1), valuations: [], status: 'active', journalId: j.id } }];
}
/* Model biaya: penyusutan garis lurus atas bangunan (tanah tidak disusutkan) */
function ipDepRunOps(p, upto, alloc = numberAllocator()) {
  if (p.model === 'fv' || p.status !== 'active') return [];
  const base = num(p.cost) - num(p.land), mon = Math.round(base / Math.max(1, num(p.lifeMonths))), ops = []; let acc = num(p.accum), m = p.through;
  while (m < upto && acc < base - 0.5) { m = ymAdd(m, 1); const d = Math.min(mon, round2(base - acc)); ops.push({ coll: 'journals', data: bkJ(monthEnd(m + '-01'), `Penyusutan properti investasi ${p.name} ${m}`, [{ acct: bkA('ip_dep'), debit: d }, { acct: bkA('ip_accum'), credit: d }], { ipId: p.id, ipMonth: m }, alloc) }); acc = round2(acc + d); }
  return ops.length ? [...ops, { coll: 'invProps', data: { ...p, accum: acc, through: m } }] : [];
}
/* Penilaian: model nilai wajar → selisih ke laba rugi; model biaya → hanya diungkapkan */
function ipValueOps(p, { date, fv, appraiser = '' }, alloc = numberAllocator()) {
  const v = { date, fv: round2(num(fv)), appraiser }, ops = [];
  if (p.model === 'fv') { const d = round2(v.fv - ipCarrying(p)); if (d) { const j = bkJ(date, `${d > 0 ? 'Kenaikan' : 'Penurunan'} nilai wajar properti investasi ${p.name}`, d > 0 ? [{ acct: bkA('ip_asset'), debit: d }, { acct: bkA('ip_fv'), credit: d }] : [{ acct: bkA('ip_fv'), debit: -d }, { acct: bkA('ip_asset'), credit: -d }], { ipId: p.id }, alloc); ops.push({ coll: 'journals', data: j }); v.journalId = j.id; v.change = d; } }
  return [...ops, { coll: 'invProps', data: { ...p, value: p.model === 'fv' ? v.fv : p.value, lastFv: v.fv, valuations: [...(p.valuations || []), v] } }];
}
function ipSellOps(p, { date, proceeds, acct }, alloc = numberAllocator()) {
  const car = ipCarrying(p), gain = round2(num(proceeds) - car), gross = p.model === 'fv' ? car : num(p.cost);
  const j = bkJ(date, `Penjualan properti investasi ${p.name}`, [{ acct, debit: num(proceeds) }, ...(p.model === 'fv' ? [] : [{ acct: bkA('ip_accum'), debit: num(p.accum) }]), { acct: bkA('ip_asset'), credit: gross }, { acct: p.model === 'fv' ? bkA('ip_fv') : sysAcct('disposal').id, debit: gain < 0 ? -gain : 0, credit: gain > 0 ? gain : 0 }], { ipId: p.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'invProps', data: { ...p, status: 'sold', sold: { date, proceeds: num(proceeds), gain, journalId: j.id } } }];
}
/* Transfer dari aset tetap (mulai disewakan): model nilai wajar → selisih naik ke surplus revaluasi, turun ke laba rugi */
function ipFromAssetOps(a, { date, fv, name, lifeMonths, land = 0, classId = '' }, alloc = numberAllocator()) {
  const dep = bkCatchUpDep(a, ym(date), alloc), extra = round2(sum(dep, o => sum(o.data.lines, l => num(l.credit)))), C = assetCarrying(a, date), car = round2(C.carrying - extra), model = ipModel();
  const val = model === 'fv' ? round2(num(fv)) : car, d = round2(val - car), p = { id: uid(), name: name || a.name, date, cost: val, land: num(land), lifeMonths: Math.max(1, num(lifeMonths) || Math.max(1, num(a.lifeMonths) - ymDiff(ym(a.acquisitionDate), ym(date)))), model, classId, fromAssetId: a.id };
  const j = bkJ(date, `Transfer ${a.name} dari aset tetap ke properti investasi`, [{ acct: bkA('ip_asset'), debit: val }, { acct: a.accumAcct, debit: round2(C.accum + extra), assetId: a.id }, ...(C.imp ? [{ acct: bkA('impair_acc'), debit: C.imp, assetId: a.id }] : []), { acct: a.assetAcct, credit: num(a.cost), assetId: a.id },
    ...(d > 0 ? [{ acct: bkA('reval_surplus') || sysAcct('equity')?.id, credit: d, desc: 'Surplus revaluasi saat transfer (PSAK 16)' }] : d < 0 ? [{ acct: bkA('impair_loss'), debit: -d, desc: 'Penurunan ke nilai wajar saat transfer' }] : [])], { ipId: p.id, disposalOf: a.id }, alloc);
  return [...dep, { coll: 'journals', data: j }, { coll: 'assets', data: { ...a, disposed: { date, proceeds: 0, acct: '', journalId: j.id, toIP: p.id }, active: false } }, { coll: 'invProps', data: { ...p, accum: 0, value: val, through: ymAdd(ym(date), -1), valuations: model === 'fv' ? [{ date, fv: val, appraiser: 'transfer' }] : [], status: 'active', journalId: j.id } }];
}
function ipRent(p, from, to) {
  if (!p.classId) return 0; const inc = new Set(DB.accounts.filter(a => ['income', 'oi'].includes(a.type)).map(a => a.id));
  return round2(sum(ledger().filter(r => (r.proj === p.classId || r.loc === p.classId) && inc.has(r.acct) && r.date >= from && r.date <= to), r => num(r.cr) - num(r.dr)));
}
function pageInvProperty() {
  const w = can('write'), T = todayISO(), y0 = addDays(addMonthsKeep(T, -12), 1), upto = ym(addMonthsKeep(T, -1)), L = DB.invProps.slice().sort((a, b) => (a.status === 'sold') - (b.status === 'sold') || a.name.localeCompare(b.name)), act = L.filter(p => p.status === 'active');
  const pend = act.filter(p => p.model !== 'fv' && p.through < upto).length, stale = act.filter(p => !(p.valuations || []).length || daysBetween(p.valuations[p.valuations.length - 1].date, T) > 365);
  return pageHead('Properti Investasi', w ? `<button class="btn primary" data-ip-new>${icon('plus', 16)} Properti</button><button class="btn" data-ip-xfer>Transfer dari aset tetap</button>` : '', 'PSAK 13: tanah atau bangunan yang dimiliki untuk menghasilkan sewa atau kenaikan nilai, bukan untuk dipakai sendiri atau dijual dalam kegiatan usaha biasa. Pilih satu kebijakan untuk seluruh properti: model biaya (disusutkan, nilai wajar diungkapkan) atau model nilai wajar (tidak disusutkan, selisih nilai wajar ke laba rugi).') + tabs(ACCT_TABS, '#/inv-property') +
    `<div class="kpis row"><div class="kpi"><span>Kebijakan</span><b>${ipModel() === 'fv' ? 'Model nilai wajar' : 'Model biaya'}</b>${w && !DB.invProps.length ? '<small><a href="#" data-ip-model>ubah</a></small>' : ''}</div><div class="kpi"><span>Nilai tercatat</span><b>${money(sum(act, ipCarrying))}</b></div><div class="kpi"><span>Nilai wajar terakhir</span><b>${money(sum(act, p => num(p.lastFv ?? ipCarrying(p))))}</b></div>
      <div class="kpi"><span>Sewa 12 bln</span><b>${money(sum(act, p => ipRent(p, y0, T)))}</b></div><div class="kpi ${stale.length ? 'warn' : ''}"><span>Penilaian &gt; 1 tahun</span><b>${stale.length}</b></div></div>` +
    (w && pend ? `<div class="actions"><button class="btn" data-ip-dep="${upto}">Bukukan penyusutan s.d. ${upto} (${pend} properti)</button></div>` : '') +
    dataTable([{ h: 'Properti', f: p => `<b>${esc(p.name)}</b><div class="muted small">${esc(p.address || '')} · sejak ${fmtDate(p.date)}${p.classId ? ' · ' + esc(byId('classes', p.classId)?.name || '') : ''}</div>` }, { h: 'Model', f: p => p.model === 'fv' ? 'Nilai wajar' : `Biaya<div class="muted small">${Math.round(num(p.lifeMonths) / 12)} th · tanah ${money(p.land)}</div>` },
      { h: 'Biaya / nilai awal', cls: 'num', f: p => money(p.cost) }, { h: 'Akum. penyusutan', cls: 'num', f: p => p.model === 'fv' ? '—' : money(p.accum) }, { h: 'Nilai tercatat', cls: 'num', f: p => `<b>${money(p.status === 'sold' ? 0 : ipCarrying(p))}</b>` },
      { h: 'Nilai wajar', cls: 'num', f: p => { const v = (p.valuations || []).slice(-1)[0]; return v ? `${money(v.fv)}<div class="muted small">${fmtDate(v.date)}${v.appraiser ? ' · ' + esc(v.appraiser) : ''}</div>` : '<span class="muted">belum dinilai</span>'; } },
      { h: 'Sewa 12 bln · imbal hasil', cls: 'num', f: p => { const r = ipRent(p, y0, T), c = ipCarrying(p); return p.classId ? `${money(r)}<div class="muted small">${c ? (r / c * 100).toFixed(1) + '%' : '—'}</div>` : '<span class="muted small">hubungkan kelas</span>'; } },
      { h: '', cls: 'right', f: p => p.status === 'sold' ? `<span class="status st-paid">Terjual</span>` : w ? `<button class="btn sm" data-ip-val="${p.id}">Penilaian</button> <button class="btn sm" data-ip-sell="${p.id}">Jual</button>` : '' }], L, { empty: 'Belum ada properti investasi.' }) +
    '<p class="muted small">Pendapatan sewa per properti dibaca dari transaksi yang diberi proyek/lokasi properti tersebut (mis. tagihan dari modul Tagihan properti). Nilai wajar sebaiknya dari penilai independen (KJPP) dan dinilai paling tidak setahun sekali. Properti yang dipakai sendiri dipindahkan kembali melalui modul Aset Tetap.</p>';
}
function openIpNew() {
  const m = openModal({ title: 'Properti investasi', body: `<form data-ipf class="grid g2" onsubmit="return false">${field('Nama', '<input class="input" name="name">')}${field('Alamat', '<input class="input" name="address">')}${field('Tanggal perolehan', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Harga perolehan (termasuk biaya transaksi)', '<input class="input num" type="number" name="cost">')}
    ${field('Porsi tanah (tidak disusutkan)', '<input class="input num" type="number" name="land" value="0">')}${field('Umur manfaat bangunan (bulan)', '<input class="input num" type="number" name="lifeMonths" value="240">')}${field('Dibayar dari', `<select class="input" name="payAcct">${acctOptions(firstBank(), x => ['bank', 'ap', 'ocl', 'ltl'].includes(x.type), null)}</select>`)}
    ${field('Proyek/lokasi (untuk pendapatan sewa)', `<select class="input" name="classId"><option value="">—</option>${DB.classes.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select>`)}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-ipf]', m.el);
  $('[data-ok]', m.el).onclick = async () => { const p = { id: uid(), name: f.name.value.trim(), address: f.address.value.trim(), date: f.date.value, cost: round2(num(f.cost.value)), land: round2(num(f.land.value)), lifeMonths: Math.max(1, Math.round(num(f.lifeMonths.value))), classId: f.classId.value, model: ipModel() };
    if (!p.name || !(p.cost > 0)) return toast('Isi nama dan harga perolehan', 'err'); if (p.land > p.cost) return toast('Porsi tanah melebihi harga perolehan', 'err'); if (!await closeGuard([p.date])) return;
    try { await commitBatch(ipAcquireOps(p, f.payAcct.value), 'Properti investasi'); m.close(); toast('Properti dicatat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}
function openIpXfer() {
  const L = DB.assets.filter(a => !a.disposed && a.active !== false && !(a.hfs && a.hfs.status === 'held') && !(a.revals || []).length);
  const m = openModal({ title: 'Transfer aset tetap ke properti investasi', body: `<form data-ixf class="grid g2" onsubmit="return false">${field('Aset tetap', `<select class="input" name="assetId">${options(L, '', { blank: 'Pilih aset' })}</select>`, 'span2')}${field('Tanggal mulai disewakan', `<input class="input" type="date" name="date" value="${todayISO()}">`)}
    ${field(ipModel() === 'fv' ? 'Nilai wajar pada tanggal transfer' : 'Nilai wajar (pengungkapan)', '<input class="input num" type="number" name="fv">')}${field('Porsi tanah', '<input class="input num" type="number" name="land" value="0">')}${field('Proyek/lokasi', `<select class="input" name="classId"><option value="">—</option>${DB.classes.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select>`)}</form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Transfer</button>' });
  const f = $('[data-ixf]', m.el);
  $('[data-ok]', m.el).onclick = async () => { const a = byId('assets', f.assetId.value); if (!a) return toast('Pilih aset', 'err'); if (ipModel() === 'fv' && !(num(f.fv.value) > 0)) return toast('Isi nilai wajar', 'err'); if (!await closeGuard([f.date.value])) return;
    try { const ops = ipFromAssetOps(a, { date: f.date.value, fv: num(f.fv.value), land: num(f.land.value), classId: f.classId.value }); if (ipModel() !== 'fv' && num(f.fv.value) > 0) { const o = ops.find(x => x.coll === 'invProps'); o.data.valuations = [{ date: f.date.value, fv: num(f.fv.value), appraiser: 'transfer' }]; o.data.lastFv = num(f.fv.value); }
      await commitBatch(ops, 'Transfer ke properti investasi'); m.close(); toast('Aset dipindahkan ke properti investasi'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}

CLICK_EXT.push(
  ['[data-grant-new]', (x, e, { W }) => W(openGrant)],
  ['[data-grant-run]', (x, e, { W }) => W(async () => { const up = x.dataset.grantRun, alloc = numberAllocator(), ops = DB.grants.flatMap(g => grantRunOps(g, up, alloc)); if (!ops.length) return; if (!await closeGuard(ops.filter(o => o.coll === 'journals').map(o => o.data.date))) return;
    try { await commitBatch(ops, 'Pengakuan hibah'); toast(`${ops.filter(o => o.coll === 'journals').length} jurnal dibukukan`); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-grant-met]', (x, e, { W }) => W(async () => { const g = byId('grants', x.dataset.grantMet); if (!await confirmDialog(`Tandai syarat hibah "${g.name}" terpenuhi?`)) return; try { await commitBatch([{ coll: 'grants', data: { ...g, condMet: todayISO() } }], 'Syarat hibah'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-grant-repay]', (x, e, { W }) => W(async () => { const g = byId('grants', x.dataset.grantRepay), v = await promptDialog(`Jumlah hibah yang wajib dikembalikan (saldo tangguhan ${money(num(g.amount) - num(g.recognized))}):`, { title: 'Pengembalian hibah', type: 'number', value: String(g.amount) }); if (v == null || !(num(v) >= 0)) return;
    const r = await promptDialog('Alasan (syarat yang tidak terpenuhi):', { title: 'Pengembalian hibah' }); if (r == null) return; const d = todayISO(); if (!await closeGuard([d])) return;
    try { await commitBatch(grantRepayOps(g, { date: d, amount: num(v), acct: firstBank(), reason: r.trim() }), 'Pengembalian hibah'); toast('Pengembalian hibah dicatat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-hfs-new]', (x, e, { W }) => W(openHfs)],
  ['[data-hfs-re]', (x, e, { W }) => W(async () => { const a = byId('assets', x.dataset.hfsRe), v = await promptDialog(`Nilai wajar dikurangi biaya untuk menjual saat ini (nilai tercatat ${money(hfsValue(a))}):`, { title: 'Ukur ulang ' + a.name, type: 'number', value: String(a.hfs.fvlcs) }); if (v == null || v === '') return; const d = todayISO(); if (!await closeGuard([d])) return;
    try { await commitBatch(hfsRemeasureOps(a, { date: d, fvlcs: num(v) }), 'Ukur ulang'); toast('Nilai diperbarui'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-hfs-sell]', (x, e, { W }) => W(async () => { const a = byId('assets', x.dataset.hfsSell), v = await promptDialog(`Hasil penjualan ${a.name} (nilai tercatat ${money(hfsValue(a))}):`, { title: 'Penjualan', type: 'number', value: String(a.hfs.fvlcs) }); if (v == null || v === '') return; const d = todayISO(); if (!await closeGuard([d])) return;
    try { await commitBatch(hfsSellOps(a, { date: d, proceeds: num(v), acct: firstBank() }), 'Penjualan aset'); toast('Penjualan dibukukan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-hfs-cancel]', (x, e, { W }) => W(async () => { const a = byId('assets', x.dataset.hfsCancel); if (!await confirmDialog(`Batalkan rencana penjualan ${a.name}? Aset kembali ke aset tetap dan penyusutan yang terlewat akan dibukukan pada proses penyusutan berikutnya.`)) return; const d = todayISO(); if (!await closeGuard([d])) return;
    try { await commitBatch(hfsCancelOps(a, d), 'Batal dimiliki untuk dijual'); toast('Aset kembali ke aset tetap'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-ip-new]', (x, e, { W }) => W(openIpNew)],
  ['[data-ip-xfer]', (x, e, { W }) => W(openIpXfer)],
  ['[data-ip-model]', (x, e, { W }) => { e.preventDefault(); W(async () => { const fv = await confirmDialog('Gunakan model nilai wajar untuk seluruh properti investasi? (Batal = model biaya)'); try { await saveCompany({ ...DB.company, ipModel: fv ? 'fv' : 'cost' }); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }); }],
  ['[data-ip-dep]', (x, e, { W }) => W(async () => { const up = x.dataset.ipDep, alloc = numberAllocator(), ops = DB.invProps.flatMap(p => ipDepRunOps(p, up, alloc)); if (!ops.length) return; if (!await closeGuard(ops.filter(o => o.coll === 'journals').map(o => o.data.date))) return;
    try { await commitBatch(ops, 'Penyusutan properti investasi'); toast(`${ops.filter(o => o.coll === 'journals').length} jurnal dibukukan`); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-ip-val]', (x, e, { W }) => W(async () => { const p = byId('invProps', x.dataset.ipVal), v = await promptDialog(`Nilai wajar ${p.name} menurut penilai (nilai tercatat ${money(ipCarrying(p))}):`, { title: 'Penilaian properti', type: 'number' }); if (v == null || !(num(v) > 0)) return;
    const ap = await promptDialog('Nama penilai / KJPP:', { title: 'Penilaian properti' }); if (ap == null) return; const d = todayISO(); if (!await closeGuard([d])) return;
    try { await commitBatch(ipValueOps(p, { date: d, fv: num(v), appraiser: ap.trim() }), 'Penilaian properti'); toast('Penilaian dicatat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-ip-sell]', (x, e, { W }) => W(async () => { const p = byId('invProps', x.dataset.ipSell), v = await promptDialog(`Hasil penjualan ${p.name} (nilai tercatat ${money(ipCarrying(p))}):`, { title: 'Penjualan properti', type: 'number' }); if (v == null || !(num(v) > 0)) return; const d = todayISO(); if (!await closeGuard([d])) return;
    if (ipDepRunOps(p, ym(addMonthsKeep(d, -1))).length) return toast('Bukukan penyusutan sampai bulan lalu terlebih dahulu', 'err');
    try { await commitBatch(ipSellOps(p, { date: d, proceeds: num(v), acct: firstBank() }), 'Penjualan properti'); toast('Penjualan dibukukan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
);
