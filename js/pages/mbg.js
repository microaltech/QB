/* =========================================================
   Batch CY — Dapur SPPG (Makan Bergizi Gratis) & coworking space
   1. SPPG: dana bantuan pemerintah per periode diterima sebagai titipan, bahan makanan sebagai persediaan,
      produksi harian per lokasi penerima (sekolah/posyandu) dengan batas biaya bahan per porsi, biaya
      operasional dibebankan ke dana, insentif mitra per porsi sebagai pendapatan, laporan pertanggungjawaban
      per periode dan pengembalian sisa dana
   2. Coworking: keanggotaan per paket (hot desk, dedicated desk, virtual office) dengan deposit kartu akses,
      booking ruang rapat per jam tanpa bentrok, kuota jam gratis anggota, layanan surat virtual office,
      tagihan bulanan (paket + kelebihan jam + surat), booking non-anggota langsung ditagih, berhenti
   ========================================================= */
Object.assign(IND_MODS, {
  mbg: ['Dapur SPPG (Makan Bergizi Gratis)', 'Dana bantuan sebagai titipan, porsi harian per sekolah, batas biaya bahan per porsi, insentif mitra, laporan pertanggungjawaban & sisa dana.', '#/mbg-kitchen'],
  cwk: ['Coworking space', 'Keanggotaan hot desk/dedicated/virtual office, booking ruang rapat per jam, kuota jam gratis, surat masuk, deposit kartu akses.', '#/coworking'],
});
Object.assign(IND_ACCTS, {
  mbg: [['1-1264', 'Persediaan Bahan Makanan MBG', 'oca', 'mbg_stock'], ['2-2193', 'Dana Bantuan Program MBG (Titipan)', 'ocl', 'mbg_fund'], ['4-4117', 'Pendapatan Insentif Mitra SPPG', 'income', 'mbg_fee']],
  cwk: [['2-2194', 'Deposit Kartu Akses Anggota', 'ocl', 'cwk_dep'], ['4-4118', 'Pendapatan Keanggotaan Coworking', 'income', 'cwk_rev'], ['4-4119', 'Pendapatan Sewa Ruang Rapat', 'income', 'cwk_room'], ['4-4120', 'Pendapatan Virtual Office', 'income', 'cwk_vo']],
});
const mbgA = k => sysAcct(k)?.id || '';
const mbgJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });

/* ---------- SPPG ---------- */
const MBG_SITE = { sekolah: 'Sekolah', posyandu: 'Posyandu (ibu hamil/menyusui/balita)', pesantren: 'Pesantren' };
const MBG_OPS = { gas: 'Gas & bahan bakar', upah: 'Upah relawan/juru masak', transport: 'Distribusi', sewa: 'Sewa & utilitas dapur', lain: 'Lainnya' };
const MBG_DEF = { costCap: 10000, fee: 2000 };
const mbgCfg = () => ({ ...MBG_DEF, ...(DB.company.mbg || {}) });
function mbgSiteOps({ name, kind, recipients }) {
  const n = Math.round(num(recipients)); if (!name || !(n > 0)) throw new Error('Isi nama lokasi dan jumlah penerima'); if (!MBG_SITE[kind]) throw new Error('Pilih jenis lokasi');
  if (DB.mbgSites.some(s => s.name.toLowerCase() === name.toLowerCase())) throw new Error(`Lokasi ${name} sudah ada`);
  return [{ coll: 'mbgSites', data: { id: uid(), name, kind, recipients: n, active: true } }];
}
const mbgPeriod = m => DB.mbgPeriods.find(p => p.month === m);
function mbgFundOps({ date, month, amount, bank }, alloc = numberAllocator()) {
  const a = round2(num(amount)), m = month || date.slice(0, 7); if (!(a > 0)) throw new Error('Isi nilai dana'); if (!bank) throw new Error('Pilih rekening');
  const p = mbgPeriod(m); if (p?.closed) throw new Error(`Periode ${periodName(m)} sudah ditutup`);
  return [{ coll: 'journals', data: mbgJ(date, `Penerimaan dana bantuan MBG ${periodName(m)}`, [{ acct: bank, debit: a }, { acct: mbgA('mbg_fund'), credit: a }], { mbgMonth: m }, alloc) }, { coll: 'mbgPeriods', data: p ? { ...p, received: round2(p.received + a) } : { id: uid(), month: m, received: a, closed: false } }];
}
function mbgBuyOps({ date, vendorId, desc, amount }, alloc = numberAllocator()) {
  const a = round2(num(amount)); if (!vendorId || !desc || !(a > 0)) throw new Error('Isi pemasok, uraian, dan nilai');
  return [{ coll: 'bills', data: { id: uid(), number: alloc('bill'), date, dueDate: addDays(date, 7), vendorId, refNo: '', taxRate: 0, currency: HOME_CUR, fxRate: 1, memo: `Bahan makanan MBG — ${desc}`, created: new Date().toISOString(), lines: [{ itemId: '', acct: mbgA('mbg_stock'), desc, qty: 1, rate: a, taxable: false }] } }];
}
/* Pemakaian dana per periode = bahan + operasional + insentif */
const mbgUsed = m => { const D = DB.mbgDays.filter(d => d.date.slice(0, 7) === m), O = DB.mbgOps.filter(o => o.date.slice(0, 7) === m); return { bahan: round2(sum(D, d => d.material)), fee: round2(sum(D, d => d.fee)), ops: round2(sum(O, o => o.amount)), portions: sum(D, d => d.portions) }; };
const mbgLeft = m => { const p = mbgPeriod(m); if (!p) return 0; const u = mbgUsed(m); return round2(p.received - u.bahan - u.fee - u.ops - (p.refunded || 0)); };
function mbgDayOps({ date, portions, material }, alloc = numberAllocator(), cfg = mbgCfg()) {
  const m = date.slice(0, 7), p = mbgPeriod(m); if (!p) throw new Error(`Belum ada dana bantuan untuk ${periodName(m)}`); if (p.closed) throw new Error(`Periode ${periodName(m)} sudah ditutup`);
  if (DB.mbgDays.some(d => d.date === date)) throw new Error(`Produksi ${fmtDate(date)} sudah dicatat`);
  const P = Object.entries(portions || {}).map(([id, n]) => ({ s: byId('mbgSites', id), n: Math.round(num(n)) })).filter(x => x.s && x.n > 0); if (!P.length) throw new Error('Isi porsi minimal satu lokasi');
  for (const x of P) if (x.n > x.s.recipients) throw new Error(`Porsi ${x.s.name} melebihi jumlah penerima ${_nf.format(x.s.recipients)}`);
  const n = sum(P, x => x.n), mat = round2(num(material)), stock = acctBalance(mbgA('mbg_stock'));
  if (!(mat > 0)) throw new Error('Isi nilai bahan yang dipakai'); if (mat > stock + 0.004) throw new Error(`Persediaan bahan hanya ${money(stock)}`);
  if (mat / n > num(cfg.costCap) + 0.004) throw new Error(`Biaya bahan ${money(Math.round(mat / n))}/porsi melebihi batas ${money(cfg.costCap)}`);
  const fee = round2(n * num(cfg.fee)); if (mat + fee > mbgLeft(m) + 0.004) throw new Error(`Sisa dana ${periodName(m)} hanya ${money(mbgLeft(m))}`);
  const d = { id: uid(), date, portions: n, bySite: P.map(x => ({ siteId: x.s.id, n: x.n })), material: mat, fee };
  return [{ coll: 'journals', data: mbgJ(date, `Produksi MBG ${fmtDate(date)} — ${_nf.format(n)} porsi`, [{ acct: mbgA('mbg_fund'), debit: round2(mat + fee) }, { acct: mbgA('mbg_stock'), credit: mat }, { acct: mbgA('mbg_fee'), credit: fee }], { mbgDayId: d.id }, alloc) }, { coll: 'mbgDays', data: d }];
}
function mbgOpsOps({ date, kind, desc, amount, bank }, alloc = numberAllocator()) {
  const m = date.slice(0, 7), p = mbgPeriod(m), a = round2(num(amount)); if (!MBG_OPS[kind]) throw new Error('Pilih jenis biaya'); if (!(a > 0)) throw new Error('Isi nilai'); if (!bank) throw new Error('Pilih rekening');
  if (!p) throw new Error(`Belum ada dana bantuan untuk ${periodName(m)}`); if (p.closed) throw new Error(`Periode ${periodName(m)} sudah ditutup`); if (a > mbgLeft(m) + 0.004) throw new Error(`Sisa dana ${periodName(m)} hanya ${money(mbgLeft(m))}`);
  const o = { id: uid(), date, kind, desc: desc || '', amount: a };
  return [{ coll: 'journals', data: mbgJ(date, `${MBG_OPS[kind]}${desc ? ' — ' + desc : ''} (dana MBG)`, [{ acct: mbgA('mbg_fund'), debit: a }, { acct: bank, credit: a }], { mbgOpsId: o.id }, alloc) }, { coll: 'mbgOps', data: o }];
}
/* Laporan pertanggungjawaban & penutupan: sisa dana disetor kembali */
function mbgReport(m) { const p = mbgPeriod(m), u = mbgUsed(m); return { month: m, received: p?.received || 0, ...u, perPortion: u.portions ? round2(u.bahan / u.portions) : 0, left: mbgLeft(m), bySite: Object.values(DB.mbgDays.filter(d => d.date.slice(0, 7) === m).flatMap(d => d.bySite).reduce((a, x) => { (a[x.siteId] ||= { siteId: x.siteId, n: 0 }).n += x.n; return a; }, {})) }; }
function mbgCloseOps(m, { date, bank }, alloc = numberAllocator()) {
  const p = mbgPeriod(m); if (!p) throw new Error(`Belum ada dana bantuan untuk ${periodName(m)}`); if (p.closed) throw new Error(`Periode ${periodName(m)} sudah ditutup`);
  const left = mbgLeft(m); if (left > 0 && !bank) throw new Error('Pilih rekening untuk pengembalian sisa dana');
  return [...(left > 0 ? [{ coll: 'journals', data: mbgJ(date, `Pengembalian sisa dana MBG ${periodName(m)}`, [{ acct: mbgA('mbg_fund'), debit: left }, { acct: bank, credit: left }], { mbgMonth: m }, alloc) }] : []), { coll: 'mbgPeriods', data: { ...p, closed: true, closedOn: date, refunded: left, report: mbgReport(m) } }];
}

/* ---------- Coworking ---------- */
const CWK_DEF = { plans: { hot: ['Hot desk', 1250000, 4], dedicated: ['Dedicated desk', 2250000, 10], vo: ['Virtual office', 500000, 0] }, rooms: ['Ruang Rapat A (6 orang)', 'Ruang Rapat B (12 orang)'], roomRate: 150000, open: 8, close: 20, mailFee: 10000, deposit: 250000 };
const cwkCfg = () => { const c = DB.company.cowork || {}; return { ...CWK_DEF, ...c, plans: { ...CWK_DEF.plans, ...(c.plans || {}) } }; };
function cwkMemberOps({ date, customerId, plan, deposit, bank }, alloc = numberAllocator(), cfg = cwkCfg()) {
  if (!customerId) throw new Error('Pilih pelanggan'); if (!cfg.plans[plan]) throw new Error('Pilih paket'); if (DB.cwkMembers.some(m => m.customerId === customerId && m.status === 'active')) throw new Error(`${partyName('customers', customerId)} sudah menjadi anggota aktif`);
  const dp = plan === 'vo' ? 0 : round2(deposit === '' || deposit == null ? cfg.deposit : num(deposit)); if (dp > 0 && !bank) throw new Error('Pilih akun kas');
  const m = { id: uid(), number: `MBR-${String(DB.cwkMembers.length + 1).padStart(3, '0')}`, customerId, plan, joined: date, start: date.slice(0, 7), deposit: dp, status: 'active' };
  return [...(dp > 0 ? [{ coll: 'journals', data: mbgJ(date, `Deposit kartu akses ${m.number}`, [{ acct: bank, debit: dp }, { acct: mbgA('cwk_dep'), credit: dp, partyId: customerId }], { cwkMemberId: m.id }, alloc) }] : []), { coll: 'cwkMembers', data: m }];
}
function cwkBookOps({ date, room, start, hours, memberId, customerId }, alloc = numberAllocator(), cfg = cwkCfg()) {
  const s = num(start), h = num(hours); if (!cfg.rooms.includes(room)) throw new Error('Pilih ruang'); if (!(h > 0) || h % 0.5) throw new Error('Durasi kelipatan 30 menit'); if (s < cfg.open || s + h > cfg.close) throw new Error(`Jam operasional ${cfg.open}.00–${cfg.close}.00`);
  const mb = memberId ? byId('cwkMembers', memberId) : null; if (memberId && (!mb || mb.status !== 'active')) throw new Error('Anggota tidak aktif'); if (!mb && !customerId) throw new Error('Pilih anggota atau pelanggan');
  const clash = DB.cwkBookings.find(b => b.room === room && b.date === date && s < b.start + b.hours && b.start < s + h); if (clash) throw new Error(`${room} sudah dipesan ${cwkHr(clash.start)}–${cwkHr(clash.start + clash.hours)}`);
  const b = { id: uid(), date, room, start: s, hours: h, memberId: mb?.id || '', customerId: mb ? mb.customerId : customerId };
  if (mb) return [{ coll: 'cwkBookings', data: b }];
  const inv = ind3Inv(customerId, date, [{ itemId: '', desc: `${room} ${fmtDate(date)} ${cwkHr(s)}–${cwkHr(s + h)}`, qty: h, rate: num(cfg.roomRate), taxable: false, incAcct: mbgA('cwk_room') }], { taxRate: 0 }, alloc);
  return [{ coll: 'invoices', data: inv }, { coll: 'cwkBookings', data: { ...b, invoiceId: inv.id } }];
}
const cwkHr = x => `${String(Math.floor(x)).padStart(2, '0')}.${x % 1 ? '30' : '00'}`;
function cwkMailOps({ date, memberId, items, note }) {
  const mb = byId('cwkMembers', memberId), n = Math.round(num(items)); if (!mb || mb.status !== 'active') throw new Error('Pilih anggota aktif'); if (mb.plan !== 'vo') throw new Error('Layanan surat hanya untuk virtual office'); if (!(n > 0)) throw new Error('Isi jumlah surat/paket');
  return [{ coll: 'cwkMail', data: { id: uid(), date, memberId, items: n, note: note || '' } }];
}
function cwkBillOps(month, alloc = numberAllocator(), cfg = cwkCfg()) {
  if (DB.cwkRuns.some(r => r.month === month)) throw new Error(`Tagihan coworking ${periodName(month)} sudah diterbitkan`);
  const M = DB.cwkMembers.filter(m => m.status === 'active' && m.start <= month); if (!M.length) throw new Error('Tidak ada anggota aktif');
  const ops = [], date = month + '-01', rows = [];
  for (const m of M) {
    const P = cfg.plans[m.plan], used = sum(DB.cwkBookings.filter(b => b.memberId === m.id && b.date.slice(0, 7) === month), b => b.hours), over = Math.max(0, used - num(P[2])), mail = sum(DB.cwkMail.filter(x => x.memberId === m.id && x.date.slice(0, 7) === month), x => x.items);
    const L = [{ itemId: '', desc: `${P[0]} ${periodName(month)}`, qty: 1, rate: num(P[1]), taxable: false, incAcct: mbgA(m.plan === 'vo' ? 'cwk_vo' : 'cwk_rev') }];
    if (over > 0) L.push({ itemId: '', desc: `Ruang rapat ${_nf.format(used)} jam (kuota ${P[2]} jam)`, qty: over, rate: num(cfg.roomRate), taxable: false, incAcct: mbgA('cwk_room') });
    if (mail > 0) L.push({ itemId: '', desc: `Penerimaan surat/paket ${mail} item`, qty: mail, rate: num(cfg.mailFee), taxable: false, incAcct: mbgA('cwk_vo') });
    ops.push({ coll: 'invoices', data: ind3Inv(m.customerId, date, L, { taxRate: 0, dueDate: addDays(date, 7), cwkMemberId: m.id, cwkMonth: month }, alloc) }); rows.push({ memberId: m.id, used, over, mail });
  }
  return [...ops, { coll: 'cwkRuns', data: { id: uid(), month, rows } }];
}
/* Berhenti: kartu dikembalikan → deposit dikembalikan; hilang → deposit hangus */
function cwkEndOps(m, { date, returned, bank }, alloc = numberAllocator()) {
  if (m.status !== 'active') throw new Error('Keanggotaan sudah berakhir'); if (m.deposit > 0 && returned && !bank) throw new Error('Pilih akun kas');
  const L = m.deposit > 0 ? (returned ? [{ acct: mbgA('cwk_dep'), debit: m.deposit, partyId: m.customerId }, { acct: bank, credit: m.deposit }] : [{ acct: mbgA('cwk_dep'), debit: m.deposit, partyId: m.customerId }, { acct: mbgA('cwk_rev'), credit: m.deposit }]) : [];
  return [...(L.length ? [{ coll: 'journals', data: mbgJ(date, `${returned ? 'Pengembalian' : 'Deposit hangus —'} kartu akses ${m.number}`, L, { cwkMemberId: m.id }, alloc) }] : []), { coll: 'cwkMembers', data: { ...m, status: 'ended', ended: date, keyReturned: !!returned } }];
}
function cwkStats(month = todayISO().slice(0, 7), cfg = cwkCfg()) {
  const A = DB.cwkMembers.filter(m => m.status === 'active'), B = DB.cwkBookings.filter(b => b.date.slice(0, 7) === month), days = new Date(+month.slice(0, 4), +month.slice(5, 7), 0).getDate();
  return { active: A.length, byPlan: Object.fromEntries(Object.keys(cfg.plans).map(p => [p, A.filter(m => m.plan === p).length])), hours: sum(B, b => b.hours), util: round2(sum(B, b => b.hours) / (cfg.rooms.length * (cfg.close - cfg.open) * days) * 100), dep: acctBalance(mbgA('cwk_dep')) };
}

/* ---------- Halaman ---------- */
function pageMbgKitchen() {
  const head = pageHead('Dapur SPPG — Makan Bergizi Gratis', '', 'Dana bantuan per periode sebagai titipan, bahan makanan, porsi harian per lokasi penerima dengan batas biaya bahan per porsi, biaya operasional, insentif mitra, serta laporan pertanggungjawaban dan pengembalian sisa dana.') + indTabs('#/mbg-kitchen');
  if (!indOn('mbg')) return head + indGate('mbg');
  const w = can('write'), c = mbgCfg(), mo = todayISO().slice(0, 7), R = mbgReport(mo), S = DB.mbgSites, P = DB.mbgPeriods.slice().sort((a, b) => b.month.localeCompare(a.month)), D = DB.mbgDays.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 10);
  return head + `<div class="filters">${w ? `<button class="btn primary" data-mbg-day>${icon('plus', 16)} Produksi harian</button><button class="btn" data-mbg-fund>Dana masuk</button><button class="btn" data-mbg-buy>Beli bahan</button><button class="btn" data-mbg-ops>Biaya operasional</button><button class="btn" data-mbg-site>Lokasi penerima</button>` : ''}${can('admin') ? `<button class="btn" data-mbg-cfg>${icon('gear', 16)} Batas & insentif</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Porsi ${periodName(mo)}</span><b>${_nf.format(R.portions)}</b><small>bahan ${money(R.perPortion)}/porsi (batas ${money(c.costCap)})</small></div><div class="kpi"><span>Sisa dana ${periodName(mo)}</span><b>${money(R.left)}</b><small>diterima ${money(R.received)}</small></div><div class="kpi"><span>Persediaan bahan</span><b>${money(acctBalance(mbgA('mbg_stock')))}</b></div><div class="kpi"><span>Insentif mitra</span><b>${money(R.fee)}</b></div></div>` +
    (S.length ? '<h3>Lokasi penerima</h3>' + dataTable([{ h: 'Lokasi', f: s => `${esc(s.name)}<div class="muted small">${MBG_SITE[s.kind]}</div>` }, { h: 'Penerima', cls: 'num', f: s => _nf.format(s.recipients) }, { h: `Porsi ${periodName(mo)}`, cls: 'num', f: s => _nf.format(R.bySite.find(x => x.siteId === s.id)?.n || 0) }], S) : '') +
    (P.length ? '<h3>Pertanggungjawaban dana</h3>' + dataTable([{ h: 'Periode', f: p => periodName(p.month) }, { h: 'Diterima', cls: 'num', f: p => money(p.received) }, { h: 'Bahan', cls: 'num', f: p => money((p.report || mbgReport(p.month)).bahan) }, { h: 'Operasional', cls: 'num', f: p => money((p.report || mbgReport(p.month)).ops) }, { h: 'Insentif', cls: 'num', f: p => money((p.report || mbgReport(p.month)).fee) }, { h: 'Sisa', cls: 'num', f: p => p.closed ? `${money(p.refunded)}<div class="muted small">dikembalikan ${fmtDate(p.closedOn)}</div>` : money(mbgLeft(p.month)) }, { h: '', cls: 'right', f: p => w && !p.closed ? `<button class="btn sm" data-mbg-close="${p.month}">Tutup & LPJ</button>` : '' }], P) : '') +
    (D.length ? '<h3>Produksi</h3>' + dataTable([{ h: 'Tanggal', f: d => fmtDate(d.date) }, { h: 'Porsi', cls: 'num', f: d => _nf.format(d.portions) }, { h: 'Bahan', cls: 'num', f: d => `${money(d.material)}<div class="muted small">${money(Math.round(d.material / d.portions))}/porsi</div>` }, { h: 'Insentif', cls: 'num', f: d => money(d.fee) }], D) : '') +
    `<p class="muted small">Dana bantuan dicatat sebagai titipan dan berkurang oleh bahan yang dipakai, biaya operasional, dan insentif mitra ${money(c.fee)}/porsi (pendapatan SPPG). Biaya bahan per porsi dibatasi ${money(c.costCap)}. Saat periode ditutup, sisa dana disetor kembali dan laporan pertanggungjawaban dibekukan.</p>`;
}
function pageCoworking() {
  const head = pageHead('Coworking Space', '', 'Keanggotaan hot desk, dedicated desk, dan virtual office dengan deposit kartu akses, booking ruang rapat per jam dengan kuota gratis, layanan surat, dan tagihan bulanan.') + indTabs('#/coworking');
  if (!indOn('cwk')) return head + indGate('cwk');
  const w = can('write'), c = cwkCfg(), mo = todayISO().slice(0, 7), K = cwkStats(mo), M = DB.cwkMembers.slice().sort((a, b) => a.number.localeCompare(b.number)), B = DB.cwkBookings.filter(b => b.date >= todayISO()).sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start)).slice(0, 15);
  return head + `<div class="filters">${w ? `<button class="btn primary" data-cwk-member>${icon('plus', 16)} Anggota</button><button class="btn" data-cwk-book>Booking ruang</button><button class="btn" data-cwk-mail>Surat masuk</button><button class="btn" data-cwk-bill>Tagihan bulanan</button>` : ''}${can('admin') ? `<button class="btn" data-cwk-cfg>${icon('gear', 16)} Paket & tarif</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Anggota aktif</span><b>${K.active}</b><small>${Object.entries(K.byPlan).map(([p, n]) => `${esc(c.plans[p][0])} ${n}`).join(' · ')}</small></div><div class="kpi"><span>Ruang rapat ${periodName(mo)}</span><b>${_nf.format(K.hours)} jam</b><small>utilisasi ${_nf.format(K.util)}%</small></div><div class="kpi"><span>Deposit kartu akses</span><b>${money(K.dep)}</b></div></div>` +
    dataTable([{ h: 'Anggota', f: m => `<b>${esc(m.number)}</b> ${esc(partyName('customers', m.customerId))}<div class="muted small">sejak ${fmtDate(m.joined)}</div>` }, { h: 'Paket', f: m => esc(c.plans[m.plan]?.[0] || m.plan) }, { h: `Jam ${periodName(mo)}`, cls: 'num', f: m => `${_nf.format(sum(DB.cwkBookings.filter(b => b.memberId === m.id && b.date.slice(0, 7) === mo), b => b.hours))} / ${c.plans[m.plan]?.[2] || 0}` }, { h: 'Status', f: m => m.status === 'active' ? '<span class="pill st-sent">Aktif</span>' : `<span class="pill st-void">Berhenti ${fmtDate(m.ended)}</span>` }, { h: '', cls: 'right', f: m => w && m.status === 'active' ? `<button class="btn sm danger" data-cwk-end="${m.id}">Berhenti</button>` : '' }], M, { empty: 'Belum ada anggota.' }) +
    (B.length ? '<h3>Booking mendatang</h3>' + dataTable([{ h: 'Tanggal', f: b => `${fmtDate(b.date)} ${cwkHr(b.start)}–${cwkHr(b.start + b.hours)}` }, { h: 'Ruang', f: b => esc(b.room) }, { h: 'Pemesan', f: b => `${esc(partyName('customers', b.customerId))}${b.memberId ? '' : '<div class="muted small">non-anggota, sudah ditagih</div>'}` }], B) : '') +
    `<p class="muted small">Paket: ${Object.values(c.plans).map(([l, p, h]) => `${l} ${money(p)}/bulan${h ? ` (${h} jam ruang rapat)` : ''}`).join(' · ')}. Ruang rapat ${money(c.roomRate)}/jam, ${c.open}.00–${c.close}.00; kelebihan kuota anggota ditagih di tagihan bulanan, non-anggota ditagih saat booking. Surat/paket virtual office ${money(c.mailFee)}/item. Deposit kartu akses ${money(c.deposit)} dikembalikan saat kartu dikembalikan, hangus bila hilang.</p>`;
}

const mbgModal = (title, body, run) => { const m = openModal({ title, body: `<form data-mbgf class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-mbgf]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const mbgDate = () => field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`);
const mbgNum = (label, name, val = '') => field(label, `<input class="input num" type="number" step="any" name="${name}" value="${val}">`);
const mbgBanks = () => DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
const mbgBank = (label = 'Rekening') => field(label, `<select class="input" name="bank">${options(mbgBanks(), mbgBanks()[0]?.id, { label: acctLabel })}</select>`);
CLICK_EXT.push(
  ['[data-mbg-site]', (x, e, { W }) => W(() => mbgModal('Lokasi penerima', `${field('Nama *', '<input class="input" name="name">')}${field('Jenis *', `<select class="input" name="kind">${Object.entries(MBG_SITE).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${mbgNum('Jumlah penerima *', 'n')}`, f => [mbgSiteOps({ name: f.name.value.trim(), kind: f.kind.value, recipients: f.n.value }), 'SPPG', 'Lokasi ditambahkan']))],
  ['[data-mbg-fund]', (x, e, { W }) => W(() => mbgModal('Dana bantuan masuk', `${mbgDate()}${field('Periode', `<input class="input" type="month" name="month" value="${todayISO().slice(0, 7)}">`)}${mbgNum('Nilai *', 'amount')}${mbgBank('Rekening dana MBG')}`, f => [mbgFundOps({ date: f.date.value, month: f.month.value, amount: f.amount.value, bank: f.bank.value }), 'SPPG', 'Dana dicatat', f.date.value]))],
  ['[data-mbg-buy]', (x, e, { W }) => W(() => mbgModal('Beli bahan makanan', `${mbgDate()}${field('Pemasok *', `<select class="input" name="vendorId">${options(DB.vendors.filter(v => v.active !== false), '', { blank: 'Pilih' })}</select>`)}${field('Uraian *', '<input class="input" name="desc" placeholder="mis. beras, telur, sayur">')}${mbgNum('Nilai *', 'amount')}`, f => [mbgBuyOps({ date: f.date.value, vendorId: f.vendorId.value, desc: f.desc.value.trim(), amount: f.amount.value }), 'SPPG', 'Pembelian dicatat', f.date.value]))],
  ['[data-mbg-day]', (x, e, { W }) => W(() => { const S = DB.mbgSites.filter(s => s.active); if (!S.length) return toast('Tambahkan lokasi penerima terlebih dahulu', 'err');
    mbgModal('Produksi harian', `${mbgDate()}${mbgNum('Nilai bahan terpakai *', 'material')}<div class="span3"><table class="table"><tr><th>Lokasi</th><th>Penerima</th><th>Porsi</th></tr>${S.map(s => `<tr><td>${esc(s.name)}</td><td>${_nf.format(s.recipients)}</td><td><input class="input num" type="number" name="p_${s.id}" value="${s.recipients}"></td></tr>`).join('')}</table></div>`,
      f => [mbgDayOps({ date: f.date.value, material: f.material.value, portions: Object.fromEntries(S.map(s => [s.id, f['p_' + s.id].value])) }), 'SPPG', 'Produksi dicatat', f.date.value]); })],
  ['[data-mbg-ops]', (x, e, { W }) => W(() => mbgModal('Biaya operasional', `${mbgDate()}${field('Jenis *', `<select class="input" name="kind">${Object.entries(MBG_OPS).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${field('Uraian', '<input class="input" name="desc">')}${mbgNum('Nilai *', 'amount')}${mbgBank()}`, f => [mbgOpsOps({ date: f.date.value, kind: f.kind.value, desc: f.desc.value.trim(), amount: f.amount.value, bank: f.bank.value }), 'SPPG', 'Biaya dicatat', f.date.value]))],
  ['[data-mbg-close]', (x, e, { W }) => W(() => { const m = x.dataset.mbgClose, R = mbgReport(m); mbgModal(`Tutup periode ${periodName(m)}`, `${mbgDate()}${mbgBank()}<p class="small span3">Diterima ${money(R.received)} − bahan ${money(R.bahan)} − operasional ${money(R.ops)} − insentif ${money(R.fee)} = sisa ${money(R.left)} disetor kembali. ${_nf.format(R.portions)} porsi, bahan ${money(R.perPortion)}/porsi.</p>`, f => [mbgCloseOps(m, { date: f.date.value, bank: f.bank.value }), 'SPPG', 'Periode ditutup', f.date.value]); })],
  ['[data-mbg-cfg]', (x, e, { A }) => A(() => { const c = mbgCfg(); mbgModal('Batas & insentif', `${mbgNum('Batas biaya bahan per porsi', 'cap', c.costCap)}${mbgNum('Insentif mitra per porsi', 'fee', c.fee)}`, f => { saveCompany({ ...DB.company, mbg: { costCap: num(f.cap.value), fee: num(f.fee.value) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
  ['[data-cwk-member]', (x, e, { W }) => W(() => { const c = cwkCfg(); mbgModal('Anggota baru', `${mbgDate()}${field('Pelanggan *', `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih' })}</select>`)}${field('Paket *', `<select class="input" name="plan">${Object.entries(c.plans).map(([k, [l, p]]) => `<option value="${k}">${l} — ${money(p)}</option>`).join('')}</select>`)}${mbgNum('Deposit kartu akses', 'deposit', c.deposit)}${mbgBank('Akun kas')}`,
    f => [cwkMemberOps({ date: f.date.value, customerId: f.customerId.value, plan: f.plan.value, deposit: f.deposit.value, bank: f.bank.value }), 'Coworking', 'Anggota didaftarkan', f.date.value]); })],
  ['[data-cwk-book]', (x, e, { W }) => W(() => { const c = cwkCfg(), A = DB.cwkMembers.filter(m => m.status === 'active'); mbgModal('Booking ruang rapat', `${mbgDate()}${field('Ruang *', `<select class="input" name="room">${c.rooms.map(r => `<option>${esc(r)}</option>`).join('')}</select>`)}${mbgNum('Mulai (jam, mis. 9 atau 13.5) *', 'start', 9)}${mbgNum('Durasi (jam) *', 'hours', 1)}${field('Anggota', `<select class="input" name="memberId">${options(A, '', { blank: '— non-anggota —', label: m => `${m.number} ${partyName('customers', m.customerId)}` })}</select>`)}${field('Pelanggan (non-anggota)', `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: '—' })}</select>`)}`,
    f => [cwkBookOps({ date: f.date.value, room: f.room.value, start: f.start.value, hours: f.hours.value, memberId: f.memberId.value, customerId: f.customerId.value }), 'Coworking', 'Booking dicatat', f.date.value]); })],
  ['[data-cwk-mail]', (x, e, { W }) => W(() => { const V = DB.cwkMembers.filter(m => m.status === 'active' && m.plan === 'vo'); if (!V.length) return toast('Belum ada anggota virtual office', 'err'); mbgModal('Surat/paket masuk', `${mbgDate()}${field('Anggota *', `<select class="input" name="memberId">${options(V, '', { label: m => `${m.number} ${partyName('customers', m.customerId)}` })}</select>`)}${mbgNum('Jumlah item *', 'items', 1)}${field('Catatan', '<input class="input" name="note">')}`,
    f => [cwkMailOps({ date: f.date.value, memberId: f.memberId.value, items: f.items.value, note: f.note.value.trim() }), 'Coworking', 'Surat dicatat']); })],
  ['[data-cwk-bill]', (x, e, { W }) => W(() => mbgModal('Tagihan bulanan coworking', field('Bulan', `<input class="input" type="month" name="month" value="${todayISO().slice(0, 7)}">`), f => [cwkBillOps(f.month.value), 'Coworking', 'Tagihan diterbitkan', f.month.value + '-01']))],
  ['[data-cwk-end]', (x, e, { W }) => W(() => { const m = byId('cwkMembers', x.dataset.cwkEnd); mbgModal(`Berhenti — ${partyName('customers', m.customerId)}`, `${mbgDate()}${field('Kartu akses', '<select class="input" name="ret"><option value="1">Dikembalikan</option><option value="">Hilang (deposit hangus)</option></select>')}${mbgBank('Akun kas')}`, f => [cwkEndOps(m, { date: f.date.value, returned: !!f.ret.value, bank: f.bank.value }), 'Coworking', 'Keanggotaan diakhiri', f.date.value]); })],
  ['[data-cwk-cfg]', (x, e, { A }) => A(() => { const c = cwkCfg(); mbgModal('Paket & tarif', `${Object.entries(c.plans).map(([k, [l, p, h]]) => `${mbgNum(l + ' / bulan', 'p_' + k, p)}${mbgNum('Kuota jam', 'h_' + k, h)}`).join('')}${mbgNum('Ruang rapat / jam', 'rate', c.roomRate)}${mbgNum('Surat per item', 'mail', c.mailFee)}${mbgNum('Deposit kartu', 'dep', c.deposit)}`,
    f => { saveCompany({ ...DB.company, cowork: { plans: Object.fromEntries(Object.entries(c.plans).map(([k, [l]]) => [k, [l, num(f['p_' + k].value), num(f['h_' + k].value)]])), roomRate: num(f.rate.value), mailFee: num(f.mail.value), deposit: num(f.dep.value) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
);
