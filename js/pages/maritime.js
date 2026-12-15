/* =========================================================
   Batch CB — Pelayaran & bongkar muat (PBM)
   1. Pelayaran: voyage per kapal — voyage charter (freight per ton/m³ atau lumpsum) atau time charter (hire per hari
      dikurangi off-hire), biaya voyage (bunker, pelabuhan, keagenan, sewa kapal masuk) per voyage, laytime &
      statement of facts → demurrage (pendapatan) atau despatch (beban), PPh 15 final pelayaran dalam negeri 1,2% dari
      peredaran bruto — dipotong pencharter (bukti potong) atau disetor sendiri, laba-rugi & TCE per voyage
   2. Bongkar muat: pekerjaan per kapal dengan tarif per ton/m³/box, realisasi per shift (gang, jam alat),
      upah TKBM & sewa alat sebagai utang, pembayaran ke koperasi TKBM dengan PPh 23, tagihan atas realisasi yang
      belum ditagih, produktivitas (ton per gang per jam) & margin per pekerjaan
   ========================================================= */
Object.assign(IND_MODS, {
  pelayaran: ['Pelayaran', 'Voyage & time charter, biaya voyage, laytime → demurrage/despatch, off-hire, PPh 15 final 1,2%, laba-rugi & TCE per voyage.', '#/voyage'],
  pbm: ['Bongkar muat (PBM)', 'Pekerjaan bongkar muat per kapal, tarif per ton/box, realisasi per shift, upah TKBM & sewa alat, PPh 23, produktivitas & margin.', '#/stevedoring'],
});
Object.assign(IND_ACCTS, {
  pelayaran: [['2-2120', 'Utang PPh Pasal 15 Pelayaran', 'ocl', 'vy_pph15'], ['4-4020', 'Pendapatan Freight (Voyage Charter)', 'income', 'vy_freight'], ['4-4021', 'Pendapatan Sewa Kapal (Time Charter)', 'income', 'vy_hire'], ['4-4022', 'Pendapatan Demurrage', 'income', 'vy_demurrage'],
    ['5-5020', 'Biaya Voyage (Bunker, Pelabuhan, Keagenan, Sewa Kapal)', 'cogs', 'vy_cost'], ['6-6020', 'Beban Despatch', 'expense', 'vy_despatch'], ['8-8010', 'Beban PPh Final Pasal 15 Pelayaran', 'oe', 'vy_pph15_exp']],
  pbm: [['2-2121', 'Utang Upah TKBM & Sewa Alat', 'ocl', 'pbm_pay'], ['4-4023', 'Pendapatan Jasa Bongkar Muat', 'income', 'pbm_rev'], ['5-5021', 'Upah TKBM', 'cogs', 'pbm_tkbm'], ['5-5022', 'Sewa Alat Bongkar Muat', 'cogs', 'pbm_equip']],
});
const mrA = k => sysAcct(k)?.id || '';
const mrJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });

/* ---------- Pelayaran ---------- */
const VY_TYPE = { voyage: 'Voyage charter', time: 'Time charter' };
const VY_COST = { bunker: 'Bunker (BBM)', port: 'Jasa pelabuhan & labuh tambat', agency: 'Keagenan', hirein: 'Sewa kapal (charter-in)', crew: 'Awak & perbekalan', other: 'Lainnya' };
const VY_DEF = { pph15: 1.2 };
const vyCfg = () => ({ ...VY_DEF, ...(DB.company.voyage || {}) });
const vyDays = v => v.start && v.end ? round2(daysBetween(v.start, v.end) + 1) : 0;
/* Laytime: waktu terpakai vs diizinkan (jam); demurrage per hari lewat, despatch per hari hemat (umumnya ½ demurrage) */
function vyLaytime(v) {
  const allowed = num(v.laytime), used = num(v.used); if (!(allowed > 0) || !(used > 0)) return { allowed, used, demurrage: 0, despatch: 0, diff: 0 };
  const diff = round2(used - allowed);
  return { allowed, used, diff, demurrage: diff > 0 ? Math.round(diff / 24 * num(v.demRate)) : 0, despatch: diff < 0 ? Math.round(-diff / 24 * num(v.despRate || num(v.demRate) / 2)) : 0 };
}
function vyHire(v) { const days = vyDays(v), off = round2(num(v.offhire) / 24); return { days, off, net: round2(Math.max(0, days - off)), amount: Math.round(Math.max(0, days - off) * num(v.hireRate)) }; }
function vyVoyageOps(d) {
  if (!d.vessel || !d.customerId || !d.start) throw new Error('Isi kapal, pencharter, dan tanggal mulai');
  if (d.type === 'voyage' && !(num(d.qty) > 0 && num(d.rate) > 0) && !(num(d.lumpsum) > 0)) throw new Error('Isi muatan × tarif freight atau lumpsum');
  if (d.type === 'time' && !(num(d.hireRate) > 0)) throw new Error('Isi tarif hire per hari');
  const y = d.start.slice(0, 4), v = { id: uid(), number: `VOY-${y}-${String(DB.vyVoyages.filter(x => x.start.slice(0, 4) === y).length + 1).padStart(3, '0')}`, status: 'open', costs: [], ...d };
  ['qty', 'rate', 'lumpsum', 'hireRate', 'laytime', 'demRate', 'despRate'].forEach(k => v[k] = num(v[k]));
  return [{ coll: 'vyVoyages', data: v }];
}
function vyCostOps(v, { date, kind, amount, vendorId = '', bank = '', desc = '', taxRate = 0 }, alloc = numberAllocator()) {
  if (v.status !== 'open') throw new Error('Voyage sudah ditutup');
  const a = round2(num(amount)); if (!(a > 0)) throw new Error('Isi jumlah biaya');
  const memo = `${v.number} ${v.vessel} — ${VY_COST[kind] || kind}${desc ? ': ' + desc : ''}`; let doc;
  if (vendorId) doc = { coll: 'bills', data: { id: uid(), number: `${v.number}/${(v.costs || []).length + 1}`, date, dueDate: addDays(date, 30), vendorId, refNo: '', taxRate: num(taxRate), currency: HOME_CUR, fxRate: 1, vyVoyageId: v.id, memo, created: new Date().toISOString(), lines: [{ itemId: '', acct: mrA('vy_cost'), desc: memo, qty: 1, rate: a, taxable: num(taxRate) > 0 }] } };
  else { if (!bank) throw new Error('Pilih pemasok atau akun bank'); doc = { coll: 'journals', data: mrJ(date, memo, [{ acct: mrA('vy_cost'), debit: a }, { acct: bank, credit: a }], { vyVoyageId: v.id }, alloc) }; }
  return [doc, { coll: 'vyVoyages', data: { ...v, costs: [...(v.costs || []), { date, kind, amount: a, docId: doc.data.id, coll: doc.coll, vendorId }] } }];
}
/* Tagihan akhir voyage: freight/hire + demurrage − despatch; PPh 15 1,2% × bruto (dipotong pencharter atau disetor sendiri) */
function vyInvoiceOps(v, { date, used, offhire, withheld = false, bupot = '', taxRate = 0 }, alloc = numberAllocator(), cfg = vyCfg()) {
  if (v.invoiceId) throw new Error('Voyage sudah ditagih');
  const vv = { ...v, used: num(used ?? v.used), offhire: num(offhire ?? v.offhire) };
  if (vv.type === 'time' && !vv.end) throw new Error('Isi tanggal selesai time charter');
  const L = vyLaytime(vv), lines = [];
  if (vv.type === 'voyage') lines.push(vv.lumpsum ? { itemId: '', desc: `Freight lumpsum ${vv.vessel} ${vv.from || ''} → ${vv.to || ''} · ${vv.cargo || ''}`, qty: 1, rate: vv.lumpsum, taxable: taxRate > 0, incAcct: mrA('vy_freight') }
    : { itemId: '', desc: `Freight ${vv.vessel} ${vv.from || ''} → ${vv.to || ''} · ${vv.cargo || ''} ${_nf.format(vv.qty)} ${vv.unit || 'MT'}`, qty: vv.qty, rate: vv.rate, taxable: taxRate > 0, incAcct: mrA('vy_freight') });
  else { const H = vyHire(vv); lines.push({ itemId: '', desc: `Hire ${vv.vessel} ${fmtDate(vv.start)}–${fmtDate(vv.end)}: ${_nf.format(H.days)} hari${H.off ? ` − off-hire ${_nf.format(H.off)} hari` : ''}`, qty: H.net, rate: vv.hireRate, taxable: taxRate > 0, incAcct: mrA('vy_hire') }); }
  if (L.demurrage) lines.push({ itemId: '', desc: `Demurrage ${_nf.format(L.diff)} jam melewati laytime ${_nf.format(L.allowed)} jam`, qty: 1, rate: L.demurrage, taxable: taxRate > 0, incAcct: mrA('vy_demurrage') });
  if (L.despatch) lines.push({ itemId: '', desc: `Despatch ${_nf.format(-L.diff)} jam lebih cepat dari laytime`, qty: 1, rate: -L.despatch, taxable: taxRate > 0, incAcct: mrA('vy_despatch') });
  const inv = ind3Inv(vv.customerId, date, lines, { taxRate, vyVoyageId: v.id, memo: `${v.number} ${v.vessel}` }, alloc), T = salesTotals(inv), gross = round2(T.dpp), pph = Math.round(gross * num(cfg.pph15) / 100), ops = [{ coll: 'invoices', data: inv }];
  if (pph > 0) {
    if (withheld) ops.push({ coll: 'payments', data: { id: uid(), number: alloc('payment'), date, customerId: vv.customerId, amount: pph, method: 'PPh 15 dipotong pencharter', depositAcct: mrA('vy_pph15_exp'), currency: HOME_CUR, fxRate: 1, applied: [{ docId: inv.id, amount: pph }], memo: `Bukti potong PPh 15 ${bupot}`.trim(), vyVoyageId: v.id, created: new Date().toISOString() } });
    else ops.push({ coll: 'journals', data: mrJ(date, `PPh 15 final ${cfg.pph15}% ${v.number} (disetor sendiri)`, [{ acct: mrA('vy_pph15_exp'), debit: pph }, { acct: mrA('vy_pph15'), credit: pph }], { vyVoyageId: v.id }, alloc) });
  }
  ops.push({ coll: 'vyVoyages', data: { ...vv, invoiceId: inv.id, gross, pph15: pph, pphWithheld: !!withheld, bupot, status: 'closed', closed: date } });
  return ops;
}
function vyPphPayOps({ date, amount, bank, ref = '' }, alloc = numberAllocator()) {
  const a = round2(num(amount)), owed = acctBalance(mrA('vy_pph15')); if (!(a > 0)) throw new Error('Isi jumlah'); if (a > owed + 0.004) throw new Error(`Utang PPh 15 hanya ${money(owed)}`);
  return [{ coll: 'journals', data: mrJ(date, `Setor PPh 15 pelayaran${ref ? ' · ' + ref : ''}`, [{ acct: mrA('vy_pph15'), debit: a }, { acct: bank, credit: a }], {}, alloc) }];
}
function vyPL(v) {
  const inv = byId('invoices', v.invoiceId), lines = inv?.lines || [], rv = k => round2(sum(lines.filter(l => l.incAcct === mrA(k)), l => num(l.qty) * num(l.rate)));
  const rev = round2(rv('vy_freight') + rv('vy_hire') + rv('vy_demurrage')), desp = -rv('vy_despatch'), cost = round2(sum(v.costs || [], c => c.amount)), pph = num(v.pph15);
  const days = vyDays(v), port = round2(sum((v.costs || []).filter(c => ['bunker', 'port', 'agency'].includes(c.kind)), c => c.amount));
  return { rev, desp, cost, pph, net: round2(rev - desp - cost - pph), days, tce: days ? Math.round((rev - desp - port) / days) : 0, byKind: Object.keys(VY_COST).map(k => [k, round2(sum((v.costs || []).filter(c => c.kind === k), c => c.amount))]).filter(x => x[1]) };
}

/* ---------- Bongkar muat ---------- */
const PBM_UNIT = { ton: 'ton', m3: 'm³', box20: 'box 20\'', box40: 'box 40\'' };
const pbmDone = j => round2(sum(j.shifts || [], s => num(s.qty)));
const pbmUnbilled = j => round2(pbmDone(j) - num(j.billedQty));
function pbmJobOps(d) {
  if (!d.vessel || !d.customerId) throw new Error('Isi kapal dan pemilik barang / agen');
  if (!(num(d.rate) > 0) || !(num(d.plan) > 0)) throw new Error('Isi rencana muatan dan tarif');
  const y = (d.date || todayISO()).slice(0, 4);
  return [{ coll: 'pbmJobs', data: { id: uid(), number: `PBM-${y}-${String(DB.pbmJobs.length + 1).padStart(4, '0')}`, status: 'open', shifts: [], billedQty: 0, ...d, plan: num(d.plan), rate: num(d.rate), tkbmRate: num(d.tkbmRate), eqRate: num(d.eqRate) } }];
}
function pbmShiftOps(j, { date, shift, qty, gangs, hours, eqHours }, alloc = numberAllocator()) {
  if (j.status !== 'open') throw new Error('Pekerjaan sudah selesai');
  const q = round2(num(qty)); if (!(q > 0)) throw new Error('Isi realisasi muatan');
  if (pbmDone(j) + q > num(j.plan) * 1.1 + 0.004) throw new Error(`Realisasi melebihi rencana ${_nf.format(j.plan)} ${PBM_UNIT[j.unit]} (+10%)`);
  const tk = Math.round(q * num(j.tkbmRate)), eq = Math.round(num(eqHours) * num(j.eqRate)), ops = [];
  let jr = null;
  if (tk || eq) { jr = mrJ(date, `${j.number} ${j.vessel} shift ${shift}: ${_nf.format(q)} ${PBM_UNIT[j.unit]}`, [{ acct: mrA('pbm_tkbm'), debit: tk }, { acct: mrA('pbm_equip'), debit: eq }, { acct: mrA('pbm_pay'), credit: tk + eq }], { pbmJobId: j.id }, alloc); ops.push({ coll: 'journals', data: jr }); }
  ops.push({ coll: 'pbmJobs', data: { ...j, shifts: [...(j.shifts || []), { date, shift, qty: q, gangs: num(gangs), hours: num(hours), eqHours: num(eqHours), tkbm: tk, equip: eq, journalId: jr?.id || '' }] } });
  return ops;
}
function pbmInvoiceOps(j, { date, taxRate = num(DB.company.taxRate), close = false }, alloc = numberAllocator()) {
  const q = pbmUnbilled(j); if (!(q > 0)) throw new Error('Tidak ada realisasi yang belum ditagih');
  const inv = ind3Inv(j.customerId, date, [{ itemId: '', desc: `Jasa bongkar muat ${j.vessel} · ${j.cargo || ''} ${_nf.format(q)} ${PBM_UNIT[j.unit]} (${j.number})`, qty: q, rate: j.rate, taxable: taxRate > 0, incAcct: mrA('pbm_rev') }], { taxRate, pbmJobId: j.id, memo: `${j.number} ${j.vessel}` }, alloc);
  return [{ coll: 'invoices', data: inv }, { coll: 'pbmJobs', data: { ...j, billedQty: round2(num(j.billedQty) + q), invoices: [...(j.invoices || []), inv.id], status: close ? 'done' : j.status } }];
}
/* Pembayaran upah TKBM / sewa alat ke koperasi dengan PPh 23 (2%) */
function pbmPayOps({ date, amount, bank, pph23 = 2, ref = '' }, alloc = numberAllocator()) {
  const a = round2(num(amount)), owed = acctBalance(mrA('pbm_pay')); if (!(a > 0)) throw new Error('Isi jumlah'); if (a > owed + 0.004) throw new Error(`Utang upah TKBM & sewa alat hanya ${money(owed)}`);
  const p = Math.round(a * num(pph23) / 100);
  return [{ coll: 'journals', data: mrJ(date, `Pembayaran upah TKBM / sewa alat${ref ? ' · ' + ref : ''}`, [{ acct: mrA('pbm_pay'), debit: a }, { acct: bank, credit: a - p }, { acct: sysAcct('pph23')?.id, credit: p }], {}, alloc) }];
}
function pbmStats(j) {
  const done = pbmDone(j), gh = sum(j.shifts || [], s => num(s.gangs) * num(s.hours)), rev = round2(done * num(j.rate)), cost = round2(sum(j.shifts || [], s => num(s.tkbm) + num(s.equip)));
  return { done, pct: j.plan ? round2(done / j.plan * 100) : 0, prod: gh ? round2(done / gh) : 0, rev, cost, margin: round2(rev - cost), unbilled: pbmUnbilled(j) };
}

/* ---------- Halaman ---------- */
function pageVoyage(params) {
  const head = pageHead('Pelayaran', '', 'Voyage per kapal: freight atau hire, biaya voyage, laytime → demurrage/despatch, PPh 15 final, laba-rugi dan TCE (time charter equivalent) per voyage.') + indTabs('#/voyage');
  if (!indOn('pelayaran')) return head + indGate('pelayaran');
  const w = can('write'), V = DB.vyVoyages.slice().sort((a, b) => b.start.localeCompare(a.start)), y = todayISO().slice(0, 4), P = V.map(v => ({ v, ...vyPL(v) })), cl = P.filter(p => p.v.status === 'closed' && p.v.closed.slice(0, 4) === y);
  return head + `<div class="filters">${w ? `<button class="btn primary" data-vy-new>${icon('plus', 16)} Voyage baru</button>${acctBalance(mrA('vy_pph15')) > 0 ? '<button class="btn" data-vy-pph>Setor PPh 15</button>' : ''}` : ''}${can('admin') ? `<button class="btn" data-vy-cfg>${icon('gear', 16)} Tarif PPh 15</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Voyage berjalan</span><b>${V.filter(v => v.status === 'open').length}</b><small>biaya terkumpul ${money(sum(P.filter(p => p.v.status === 'open'), p => p.cost))}</small></div><div class="kpi"><span>Pendapatan voyage ${y}</span><b>${money(sum(cl, p => p.rev - p.desp))}</b></div>
      <div class="kpi"><span>Laba voyage ${y}</span><b>${money(sum(cl, p => p.net))}</b></div><div class="kpi"><span>Demurrage ${y}</span><b>${money(sum(cl, p => vyLaytime(p.v).demurrage))}</b><small>despatch ${money(sum(cl, p => p.desp))}</small></div><div class="kpi"><span>Utang PPh 15</span><b>${money(acctBalance(mrA('vy_pph15')))}</b></div></div>` +
    dataTable([{ h: 'Voyage', f: p => `<b>${esc(p.v.number)}</b> ${esc(p.v.vessel)}<div class="muted small">${[VY_TYPE[p.v.type], [p.v.from, p.v.to].filter(Boolean).map(esc).join(' → ')].filter(Boolean).join(' · ')} · ${fmtDate(p.v.start)}${p.v.end ? '–' + fmtDate(p.v.end) : ''}</div>` },
      { h: 'Pencharter / muatan', f: p => `${esc(partyName('customers', p.v.customerId))}<div class="muted small">${p.v.type === 'voyage' ? `${esc(p.v.cargo || '')} ${p.v.qty ? _nf.format(p.v.qty) + ' ' + esc(p.v.unit || 'MT') + ' × ' + money(p.v.rate) : 'lumpsum ' + money(p.v.lumpsum)}` : `hire ${money(p.v.hireRate)}/hari`}</div>` },
      { h: 'Biaya voyage', cls: 'num', f: p => `${money(p.cost)}${p.byKind.length ? `<div class="muted small">${p.byKind.map(([k, a]) => `${VY_COST[k].split(' ')[0]} ${money(a)}`).join(' · ')}</div>` : ''}` },
      { h: 'Laytime', f: p => { const L = vyLaytime(p.v); return L.allowed && L.used ? `${_nf.format(L.used)} / ${_nf.format(L.allowed)} jam<div class="small ${L.demurrage ? '' : 'muted'}">${L.demurrage ? 'demurrage ' + money(L.demurrage) : L.despatch ? 'despatch ' + money(L.despatch) : 'tepat'}</div>` : L.allowed ? `${_nf.format(L.allowed)} jam` : ''; } },
      { h: 'Pendapatan', cls: 'num', f: p => p.v.invoiceId ? `${money(p.rev - p.desp)}<div class="muted small">${esc(byId('invoices', p.v.invoiceId)?.number || '')} · PPh 15 ${money(p.pph)}${p.v.pphWithheld ? ' dipotong' : ''}</div>` : '' },
      { h: 'Laba / TCE', cls: 'num', f: p => p.v.invoiceId ? `<span class="${p.net < 0 ? 'neg' : ''}">${money(p.net)}</span>${p.tce ? `<div class="muted small">TCE ${money(p.tce)}/hari</div>` : ''}` : '' },
      { h: '', cls: 'right', f: p => w && p.v.status === 'open' ? `<button class="btn sm" data-vy-cost="${p.v.id}">Biaya</button> <button class="btn sm primary" data-vy-inv="${p.v.id}">Selesai & tagih</button>` : '' }], P, { empty: 'Belum ada voyage.' }) +
    `<p class="muted small">PPh Pasal 15 pelayaran dalam negeri bersifat final ${vyCfg().pph15}% dari peredaran bruto (freight, hire, demurrage). Despatch mengurangi tagihan dan dicatat sebagai beban. TCE = (pendapatan − bunker, pelabuhan & keagenan) ÷ hari voyage.</p>`;
}
function pageStevedoring() {
  const head = pageHead('Bongkar Muat (PBM)', '', 'Pekerjaan bongkar muat per kapal: realisasi per shift, upah TKBM & sewa alat, tagihan atas realisasi, produktivitas, dan margin.') + indTabs('#/stevedoring');
  if (!indOn('pbm')) return head + indGate('pbm');
  const w = can('write'), J = DB.pbmJobs.slice().sort((a, b) => (b.date || '').localeCompare(a.date || '')), S = J.map(j => ({ j, ...pbmStats(j) }));
  return head + `<div class="filters">${w ? `<button class="btn primary" data-pbm-new>${icon('plus', 16)} Pekerjaan baru</button>${acctBalance(mrA('pbm_pay')) > 0 ? '<button class="btn" data-pbm-pay>Bayar TKBM / sewa alat</button>' : ''}` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Pekerjaan berjalan</span><b>${J.filter(j => j.status === 'open').length}</b></div><div class="kpi"><span>Realisasi belum ditagih</span><b>${money(sum(S, s => s.unbilled * num(s.j.rate)))}</b></div>
      <div class="kpi"><span>Utang upah TKBM & alat</span><b>${money(acctBalance(mrA('pbm_pay')))}</b></div><div class="kpi"><span>Margin seluruh pekerjaan</span><b>${money(sum(S, s => s.margin))}</b></div></div>` +
    dataTable([{ h: 'Pekerjaan', f: s => `<b>${esc(s.j.number)}</b> ${esc(s.j.vessel)}<div class="muted small">${fmtDate(s.j.date)} · ${esc(s.j.activity || '')} ${esc(s.j.cargo || '')}</div>` }, { h: 'Pelanggan', f: s => esc(partyName('customers', s.j.customerId)) },
      { h: 'Realisasi', cls: 'num', f: s => `${_nf.format(s.done)} / ${_nf.format(s.j.plan)} ${PBM_UNIT[s.j.unit]}<div class="muted small">${_nf.format(s.pct)}% · ${(s.j.shifts || []).length} shift</div>` }, { h: 'Produktivitas', cls: 'num', f: s => s.prod ? `${_nf.format(s.prod)} ${PBM_UNIT[s.j.unit]}/gang-jam` : '' },
      { h: 'Pendapatan', cls: 'num', f: s => `${money(s.rev)}${s.unbilled ? `<div class="small neg">${_nf.format(s.unbilled)} ${PBM_UNIT[s.j.unit]} belum ditagih</div>` : ''}` }, { h: 'TKBM + alat', cls: 'num', f: s => money(s.cost) }, { h: 'Margin', cls: 'num', f: s => `<span class="${s.margin < 0 ? 'neg' : ''}">${money(s.margin)}</span>` },
      { h: '', cls: 'right', f: s => w && s.j.status === 'open' ? `<button class="btn sm" data-pbm-shift="${s.j.id}">Realisasi shift</button> ${s.unbilled ? `<button class="btn sm primary" data-pbm-inv="${s.j.id}">Tagih</button>` : ''}` : '' }], S, { empty: 'Belum ada pekerjaan.' }) +
    `<p class="muted small">Upah TKBM dihitung dari realisasi × tarif koperasi TKBM, sewa alat dari jam alat × tarif; keduanya menjadi utang sampai dibayar (dipotong PPh 23). Jasa bongkar muat dikenai PPN.</p>`;
}

const mrBanks = () => DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
const mrModal = (title, body, run) => { const m = openModal({ title, body: `<form data-mrf class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-mrf]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const mrDate = (n = 'date', l = 'Tanggal', v = todayISO()) => field(l, `<input class="input" type="date" name="${n}" value="${v}">`);
const mrBank = () => field('Akun bank', `<select class="input" name="bank">${options(mrBanks(), mrBanks()[0]?.id, { label: acctLabel })}</select>`);
const mrNum = (label, name, val = '', step = 'any') => field(label, `<input class="input num" type="number" step="${step}" name="${name}" value="${val}">`);
const mrCust = (label = 'Pencharter *') => field(label, `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih' })}</select>`);
CLICK_EXT.push(
  ['[data-vy-new]', (x, e, { W }) => W(() => { const m = mrModal('Voyage baru', `${field('Kapal *', '<input class="input" name="vessel" placeholder="KM / MV / TB-BG">')}${field('Jenis', `<select class="input" name="type">${Object.entries(VY_TYPE).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${mrCust()}
      ${field('Pelabuhan muat', '<input class="input" name="from">')}${field('Pelabuhan bongkar', '<input class="input" name="to">')}${mrDate('start', 'Mulai *')}${mrDate('end', 'Selesai', '')}${field('Muatan', '<input class="input" name="cargo" placeholder="Batu bara / semen / CPO">')}${field('Satuan', '<select class="input" name="unit"><option>MT</option><option>m³</option><option>unit</option></select>')}
      ${mrNum('Jumlah muatan', 'qty')}${mrNum('Freight per satuan', 'rate')}${mrNum('Freight lumpsum', 'lumpsum')}${mrNum('Hire per hari (time charter)', 'hireRate')}${mrNum('Laytime (jam)', 'laytime')}${mrNum('Demurrage per hari', 'demRate')}${mrNum('Despatch per hari (kosong = ½ demurrage)', 'despRate')}`,
      f => [vyVoyageOps({ vessel: f.vessel.value.trim(), type: f.type.value, customerId: f.customerId.value, from: f.from.value.trim(), to: f.to.value.trim(), start: f.start.value, end: f.end.value, cargo: f.cargo.value.trim(), unit: f.unit.value, qty: f.qty.value, rate: f.rate.value, lumpsum: f.lumpsum.value, hireRate: f.hireRate.value, laytime: f.laytime.value, demRate: f.demRate.value, despRate: f.despRate.value }), 'Voyage', 'Voyage dibuka']); })],
  ['[data-vy-cost]', (x, e, { W }) => W(() => { const v = byId('vyVoyages', x.dataset.vyCost); mrModal(`Biaya voyage — ${v.number} ${v.vessel}`, `${mrDate()}${field('Jenis biaya', `<select class="input" name="kind">${Object.entries(VY_COST).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${mrNum('Jumlah (DPP) *', 'amount')}
      ${field('Pemasok (kosong = dibayar tunai)', `<select class="input" name="vendorId">${options(DB.vendors.filter(x => x.active !== false), '', { blank: '— tunai —' })}</select>`)}${mrBank()}${mrNum('PPN tagihan (%)', 'tax', 0)}${field('Keterangan', '<input class="input" name="desc">', 'span3')}`,
    f => [vyCostOps(v, { date: f.date.value, kind: f.kind.value, amount: f.amount.value, vendorId: f.vendorId.value, bank: f.bank.value, desc: f.desc.value.trim(), taxRate: num(f.tax.value) }), 'Biaya voyage', 'Biaya voyage dicatat', f.date.value]); })],
  ['[data-vy-inv]', (x, e, { W }) => W(() => { const v = byId('vyVoyages', x.dataset.vyInv); const m = mrModal(`Selesai & tagih — ${v.number} ${v.vessel}`, `${mrDate()}${v.type === 'time' ? mrNum('Off-hire (jam)', 'offhire', v.offhire || 0) : ''}${v.laytime ? mrNum(`Waktu terpakai (jam, laytime ${_nf.format(v.laytime)})`, 'used', v.used || '') : ''}${mrNum('PPN (%)', 'tax', 0)}
      <label class="check"><input type="checkbox" name="withheld" checked> PPh 15 dipotong pencharter</label>${field('No. bukti potong', '<input class="input" name="bupot">')}<p class="small span3" data-vy-est></p>`,
      f => { const ops = vyInvoiceOps(v, { date: f.date.value, used: f.used ? f.used.value : v.used, offhire: f.offhire ? f.offhire.value : v.offhire, withheld: f.withheld.checked, bupot: f.bupot.value.trim(), taxRate: num(f.tax.value) }); return [ops, 'Tagihan voyage', 'Faktur ' + ops[0].data.number + ' dibuat', f.date.value]; });
    const f = $('[data-mrf]', m.el), upd = () => { const vv = { ...v, used: f.used ? num(f.used.value) : 0, offhire: f.offhire ? num(f.offhire.value) : 0 }, L = vyLaytime(vv), H = v.type === 'time' ? vyHire(vv) : null;
      $('[data-vy-est]', m.el).textContent = [H ? `Hire ${_nf.format(H.net)} hari = ${money(H.amount)}` : '', L.demurrage ? `Demurrage ${money(L.demurrage)}` : L.despatch ? `Despatch −${money(L.despatch)}` : ''].filter(Boolean).join(' · '); };
    f.addEventListener('input', upd); upd(); })],
  ['[data-vy-pph]', (x, e, { W }) => W(() => mrModal('Setor PPh 15 pelayaran', `${mrDate()}${mrNum('Jumlah', 'amount', acctBalance(mrA('vy_pph15')))}${mrBank()}${field('NTPN', '<input class="input" name="ref">')}`,
    f => [vyPphPayOps({ date: f.date.value, amount: f.amount.value, bank: f.bank.value, ref: f.ref.value.trim() }), 'PPh 15', 'Setoran PPh 15 dicatat', f.date.value]))],
  ['[data-vy-cfg]', (x, e, { A }) => A(() => mrModal('Tarif PPh 15 pelayaran', mrNum('Tarif (% peredaran bruto)', 'pph', vyCfg().pph15), f => { saveCompany({ ...DB.company, voyage: { pph15: num(f.pph.value) } }).then(refresh); return [[], '', 'Disimpan']; }))],
  ['[data-pbm-new]', (x, e, { W }) => W(() => mrModal('Pekerjaan bongkar muat', `${field('Kapal *', '<input class="input" name="vessel">')}${mrCust('Pemilik barang / agen *')}${mrDate()}${field('Kegiatan', '<select class="input" name="activity"><option>Bongkar</option><option>Muat</option><option>Bongkar & muat</option></select>')}${field('Muatan', '<input class="input" name="cargo">')}
      ${field('Satuan', `<select class="input" name="unit">${Object.entries(PBM_UNIT).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${mrNum('Rencana muatan *', 'plan')}${mrNum('Tarif ke pelanggan per satuan *', 'rate')}${mrNum('Upah TKBM per satuan', 'tkbmRate')}${mrNum('Sewa alat per jam', 'eqRate')}`,
    f => [pbmJobOps({ vessel: f.vessel.value.trim(), customerId: f.customerId.value, date: f.date.value, activity: f.activity.value, cargo: f.cargo.value.trim(), unit: f.unit.value, plan: f.plan.value, rate: f.rate.value, tkbmRate: f.tkbmRate.value, eqRate: f.eqRate.value }), 'Bongkar muat', 'Pekerjaan dibuat']))],
  ['[data-pbm-shift]', (x, e, { W }) => W(() => { const j = byId('pbmJobs', x.dataset.pbmShift); mrModal(`Realisasi shift — ${j.number} ${j.vessel}`, `${mrDate()}${field('Shift', '<select class="input" name="shift"><option>I</option><option>II</option><option>III</option></select>')}${mrNum(`Realisasi (${PBM_UNIT[j.unit]}) *`, 'qty')}${mrNum('Jumlah gang', 'gangs', 1)}${mrNum('Jam kerja', 'hours', 8)}${mrNum('Jam alat', 'eqHours')}`,
    f => [pbmShiftOps(j, { date: f.date.value, shift: f.shift.value, qty: f.qty.value, gangs: f.gangs.value, hours: f.hours.value, eqHours: f.eqHours.value }), 'Realisasi shift', 'Realisasi dicatat', f.date.value]); })],
  ['[data-pbm-inv]', (x, e, { W }) => W(() => { const j = byId('pbmJobs', x.dataset.pbmInv); mrModal(`Tagih — ${j.number} ${j.vessel}`, `${mrDate()}<p class="small span2">${_nf.format(pbmUnbilled(j))} ${PBM_UNIT[j.unit]} × ${money(j.rate)}</p>${mrNum('PPN (%)', 'tax', num(DB.company.taxRate))}<label class="check"><input type="checkbox" name="close"> Pekerjaan selesai</label>`,
    f => { const ops = pbmInvoiceOps(j, { date: f.date.value, taxRate: num(f.tax.value), close: f.close.checked }); return [ops, 'Tagihan bongkar muat', 'Faktur ' + ops[0].data.number + ' dibuat', f.date.value]; }); })],
  ['[data-pbm-pay]', (x, e, { W }) => W(() => mrModal('Bayar upah TKBM / sewa alat', `${mrDate()}${mrNum('Jumlah', 'amount', acctBalance(mrA('pbm_pay')))}${mrNum('PPh 23 (%)', 'pph', 2)}${mrBank()}${field('Referensi', '<input class="input" name="ref">')}`,
    f => [pbmPayOps({ date: f.date.value, amount: f.amount.value, bank: f.bank.value, pph23: f.pph.value, ref: f.ref.value.trim() }), 'Upah TKBM', 'Pembayaran dicatat', f.date.value]))],
);
