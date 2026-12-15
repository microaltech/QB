/* =========================================================
   Batch BZ — Migas KKKS & produsen listrik swasta (IPP)
   1. KKKS (kontraktor kontrak kerja sama migas): blok dengan rezim PSC cost recovery atau gross split, perhitungan
      entitlement per bulan — FTP (first tranche petroleum), cost recovery dibatasi pendapatan setelah FTP, unrecovered
      cost dibawa ke periode berikutnya, equity to be split, DMO (25% × bagian kontraktor) dengan DMO fee, pajak
      penghasilan migas (PPh badan + PBDR) — pendapatan diakui sebesar entitlement, selisih lifting aktual dengan
      entitlement dicatat sebagai overlift (liabilitas) / underlift (piutang)
   2. IPP: PPA dengan PLN — komponen tarif A (kapasitas) & B (O&M tetap) per kW per bulan yang dibayar sesuai faktor
      ketersediaan, C (bahan bakar) & D/E (energi) per kWh, take-or-pay (energi minimum yang dianggap terkirim / deemed
      dispatch), penyusutan pembangkit garis lurus selama masa PPA (BOOT), provisi pembongkaran (decommissioning)
      dengan nilai kini dan akresi bulanan
   ========================================================= */
Object.assign(IND_MODS, {
  migas: ['Migas (KKKS)', 'Blok PSC cost recovery / gross split: FTP, cost recovery & unrecovered cost, equity to be split, DMO & DMO fee, pajak migas, entitlement, overlift/underlift.', '#/oilgas'],
  ipp: ['Pembangkit listrik swasta (IPP)', 'PPA dengan PLN: tarif kapasitas (A+B) sesuai ketersediaan, energi & bahan bakar per kWh, take-or-pay, penyusutan selama masa PPA, provisi pembongkaran.', '#/ipp'],
});
Object.assign(IND_ACCTS, {
  migas: [['1-1209', 'Piutang Underlift Migas', 'oca', 'og_under'], ['2-2475', 'Utang Overlift Migas', 'ocl', 'og_over'], ['2-2476', 'Utang Pajak Penghasilan Migas (PSC)', 'ocl', 'og_tax'], ['4-4643', 'Pendapatan Migas (Entitlement)', 'income', 'og_rev'], ['8-8271', 'Beban Pajak Penghasilan Migas', 'oe', 'og_taxexp']],
  ipp: [['1-1564', 'Aset Pembangkit Listrik (PPA)', 'fa', 'ipp_plant'], ['1-1565', 'Akumulasi Penyusutan Pembangkit', 'fa', 'ipp_accdep'], ['2-2477', 'Provisi Pembongkaran Pembangkit', 'ltl', 'ipp_decom'], ['4-4644', 'Pendapatan Kapasitas PPA (Komponen A+B)', 'income', 'ipp_cap'], ['4-4645', 'Pendapatan Energi PPA (Komponen C+D)', 'income', 'ipp_energy'], ['4-4646', 'Pendapatan Take-or-Pay (Deemed Energy)', 'income', 'ipp_deemed'], ['5-5201', 'Penyusutan Pembangkit (Masa PPA)', 'cogs', 'ipp_dep'], ['8-8272', 'Beban Akresi Provisi Pembongkaran', 'oe', 'ipp_accr']],
});
const enA = k => sysAcct(k)?.id || '';
const enJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });
/* baris jurnal bertanda: positif = kredit, negatif = debit */
const enSL = (acct, cr) => cr >= 0 ? { acct, credit: cr } : { acct, debit: -cr };

/* ---------- KKKS migas ---------- */
const OG_REG = { cr: 'PSC cost recovery', gs: 'PSC gross split' };
const OG_DEF = { regime: 'cr', unit: 'bbl', ftpPct: 20, ctrAfterTax: 15, taxPct: 40.5, splitPct: 52, dmoPct: 25, dmoFeePct: 25 };
const ogLast = b => (b.periods || [])[(b.periods || []).length - 1];
const ogUnrec = b => num(ogLast(b)?.unrec);
const ogPos = b => num(ogLast(b)?.pos); // kumulatif lifting ditagih − entitlement (positif = overlift)
/* Bagian kontraktor sebelum pajak dari bagian setelah pajak: s = after-tax / (1 − tarif pajak) */
const ogPreTax = b => num(b.ctrAfterTax) / 100 / (1 - num(b.taxPct) / 100);
function ogCalc(b, { lifting, price, kurs, cost }, prevUnrec = ogUnrec(b)) {
  const rate = round2(num(price) * num(kurs)), G = round2(num(lifting) * rate), c = round2(num(cost)), avail = round2(prevUnrec + c);
  let r;
  if (b.regime === 'gs') {
    const sp = num(b.splitPct) / 100, share = round2(G * sp), dmoVal = round2(G * sp * num(b.dmoPct) / 100), dmoNet = round2(dmoVal * (1 - num(b.dmoFeePct) / 100)), ent = round2(share - dmoNet);
    const ded = round2(Math.max(0, Math.min(avail, ent))), taxable = round2(ent - ded);
    r = { G, ftp: 0, cr: 0, ets: 0, share, gov: round2(G - share), dmoVal, dmoNet, ent, taxable, ded, unrec: round2(avail - ded) };
  } else {
    const s = ogPreTax(b), ftp = round2(G * num(b.ftpPct) / 100), cr = round2(Math.max(0, Math.min(avail, G - ftp))), ets = round2(G - ftp - cr), share = round2(s * (ftp + ets));
    const dmoVal = round2(G * s * num(b.dmoPct) / 100), dmoNet = round2(dmoVal * (1 - num(b.dmoFeePct) / 100)), taxable = round2(share - dmoNet);
    r = { G, ftp, cr, ets, share, gov: round2(G - cr - share), dmoVal, dmoNet, ent: round2(cr + share - dmoNet), taxable, ded: 0, unrec: round2(avail - cr) };
  }
  r.tax = Math.round(Math.max(0, r.taxable) * num(b.taxPct) / 100); r.rate = rate; r.entBbl = rate ? round2(r.ent / rate) : 0; r.cost = c;
  return r;
}
function ogBlockOps(d) {
  if (!d.name) throw new Error('Isi nama blok');
  if (d.regime === 'cr' && !(num(d.taxPct) < 100 && ogPreTax(d) > 0 && ogPreTax(d) < 1)) throw new Error('Bagian kontraktor setelah pajak / tarif pajak tidak wajar');
  if (d.regime === 'gs' && !(num(d.splitPct) > 0 && num(d.splitPct) < 100)) throw new Error('Isi split kontraktor (0–100%)');
  const b = { id: uid(), periods: [], ...OG_DEF, ...d }; ['ftpPct', 'ctrAfterTax', 'taxPct', 'splitPct', 'dmoPct', 'dmoFeePct', 'openUnrec'].forEach(k => b[k] = num(b[k]));
  if (b.openUnrec) b.periods = [{ month: '', unrec: b.openUnrec, pos: 0, opening: true }];
  return [{ coll: 'ogBlocks', data: b }];
}
function ogPeriodOps(b, { month, date, lifting, price, kurs, cost, lifted, customerId }, alloc = numberAllocator()) {
  if (!/^\d{4}-\d{2}$/.test(month || '')) throw new Error('Isi bulan');
  const last = (b.periods || []).filter(p => !p.opening).pop(); if (last && month <= last.month) throw new Error(`Periode ${periodName(month)} sudah lewat — periode terakhir ${periodName(last.month)}`);
  if (!(num(lifting) > 0) || !(num(price) > 0) || !(num(kurs) > 0)) throw new Error('Isi lifting blok, harga (ICP), dan kurs');
  if (num(lifted) < 0 || num(lifted) > num(lifting)) throw new Error('Lifting kontraktor tidak boleh melebihi lifting blok');
  if (num(lifted) > 0 && !customerId) throw new Error('Pilih pembeli');
  const r = ogCalc(b, { lifting, price, kurs, cost }), billed = round2(num(lifted) * r.rate), P0 = ogPos(b), P1 = round2(P0 + billed - r.ent), ops = [];
  let inv = null;
  if (billed > 0) { inv = ind3Inv(customerId, date, [{ itemId: '', desc: `Lifting ${b.name} ${periodName(month)}: ${_nf.format(num(lifted))} ${b.unit} × USD ${_nf.format(num(price))} × kurs ${_nf.format(num(kurs))}`, qty: num(lifted), rate: r.rate, taxable: false, incAcct: enA('og_rev') }], { taxRate: 0, ogBlockId: b.id, memo: `Lifting ${b.name} ${month}` }, alloc); ops.push({ coll: 'invoices', data: inv }); }
  const dP = round2(P1 - P0), dO = round2(Math.max(P1, 0) - Math.max(P0, 0)), dU = round2(Math.max(-P1, 0) - Math.max(-P0, 0)), lines = [];
  if (dP) lines.push(enSL(enA('og_rev'), -dP), enSL(enA('og_over'), dO), enSL(enA('og_under'), -dU));
  if (r.tax) lines.push({ acct: enA('og_taxexp'), debit: r.tax }, { acct: enA('og_tax'), credit: r.tax });
  const j = lines.length ? enJ(date, `Entitlement ${b.name} ${periodName(month)}: ${dP > 0 ? 'overlift' : dP < 0 ? 'underlift' : 'tanpa selisih'}${r.tax ? ' & pajak migas' : ''}`, lines, { ogBlockId: b.id, ogMonth: month }, alloc) : null;
  if (j) ops.push({ coll: 'journals', data: j });
  ops.push({ coll: 'ogBlocks', data: { ...b, periods: [...(b.periods || []), { month, date, lifting: num(lifting), lifted: num(lifted), price: num(price), kurs: num(kurs), ...r, billed, pos: P1, invoiceId: inv?.id || '', journalId: j?.id || '' }] } });
  return ops;
}
function ogTaxPayOps({ date, amount, bank, ref = '' }, alloc = numberAllocator()) {
  const a = round2(num(amount)), owed = acctBalance(enA('og_tax')); if (!(a > 0)) throw new Error('Isi jumlah');
  if (a > owed + 0.004) throw new Error(`Utang pajak migas hanya ${money(owed)}`);
  return [{ coll: 'journals', data: enJ(date, `Setor pajak penghasilan migas${ref ? ' · ' + ref : ''}`, [{ acct: enA('og_tax'), debit: a }, { acct: bank, credit: a }], {}, alloc) }];
}

/* ---------- IPP ---------- */
const IPP_DEF = { afPct: 80, topPct: 0, A: 0, B: 0, E: 0, C: 0, years: 25, decomRate: 8 };
const ippHours = month => +monthEnd(month + '-01').slice(8, 10) * 24;
const ippPV = p => p.decomEst ? Math.round(num(p.decomEst) / Math.pow(1 + num(p.decomRate) / 100, num(p.years))) : 0;
function ippPlantOps(d, { creditAcct }, alloc = numberAllocator()) {
  if (!d.name || !d.customerId || !d.codDate) throw new Error('Isi nama pembangkit, pembeli (PLN), dan tanggal COD');
  if (!(num(d.capMW) > 0) || !(num(d.years) > 0)) throw new Error('Isi kapasitas (MW) dan masa PPA');
  const p = { id: uid(), ...IPP_DEF, ...d, bills: [], months: [] }; ['capMW', 'years', 'afPct', 'topPct', 'A', 'B', 'E', 'C', 'cost', 'decomEst', 'decomRate'].forEach(k => p[k] = num(p[k]));
  p.decomPV = ippPV(p); const ops = [], lines = [];
  if (p.cost > 0) { if (!creditAcct) throw new Error('Pilih akun lawan biaya pembangunan'); lines.push({ acct: enA('ipp_plant'), debit: p.cost }, { acct: creditAcct, credit: p.cost }); }
  if (p.decomPV) lines.push({ acct: enA('ipp_plant'), debit: p.decomPV }, { acct: enA('ipp_decom'), credit: p.decomPV });
  if (lines.length) { const j = enJ(p.codDate, `Kapitalisasi pembangkit ${p.name}${p.decomPV ? ' & provisi pembongkaran (nilai kini)' : ''}`, lines, { ippPlantId: p.id }, alloc); p.setupJournal = j.id; ops.push({ coll: 'journals', data: j }); }
  ops.push({ coll: 'ippPlants', data: p });
  return ops;
}
function ippBillCalc(p, { month, avail, kwh }) {
  const capKW = num(p.capMW) * 1000, hours = ippHours(month), max = capKW * hours, av = Math.min(Math.max(num(avail), 0), 100), k = num(kwh);
  if (k > max * av / 100 + 0.5) throw new Error(`Energi ${_nf.format(k)} kWh melebihi kemampuan ${_nf.format(Math.round(max * av / 100))} kWh pada ketersediaan ${av}%`);
  const capF = num(p.afPct) > 0 ? Math.min(av / num(p.afPct), 1) : 1, cap = Math.round(num(p.A) * capKW * capF), om = Math.round(num(p.B) * capKW * capF);
  const minKwh = Math.round(num(p.topPct) / 100 * max * av / 100), deemed = Math.max(0, minKwh - k);
  return { capKW, hours, av, capF, cap, om, energy: Math.round(k * num(p.E)), fuel: Math.round(k * num(p.C)), minKwh, deemed, deemedPay: Math.round(deemed * num(p.E)), cf: max ? round2(k / max * 100) : 0, kwh: k };
}
function ippBillOps(p, { month, date, avail, kwh, taxRate = num(DB.company.taxRate) }, alloc = numberAllocator()) {
  if (!/^\d{4}-\d{2}$/.test(month || '')) throw new Error('Isi bulan');
  if (month < p.codDate.slice(0, 7)) throw new Error('Bulan sebelum COD');
  if ((p.bills || []).some(b => b.month === month)) throw new Error(`Tagihan PPA ${periodName(month)} sudah dibuat`);
  const c = ippBillCalc(p, { month, avail, kwh }), ln = [];
  if (c.cap) ln.push({ itemId: '', desc: `Komponen A (kapasitas) ${_nf.format(c.capKW)} kW × ${money(p.A)} × faktor ketersediaan ${_nf.format(round2(c.capF * 100))}%`, qty: 1, rate: c.cap, taxable: taxRate > 0, incAcct: enA('ipp_cap') });
  if (c.om) ln.push({ itemId: '', desc: `Komponen B (O&M tetap) ${_nf.format(c.capKW)} kW × ${money(p.B)}`, qty: 1, rate: c.om, taxable: taxRate > 0, incAcct: enA('ipp_cap') });
  if (c.fuel) ln.push({ itemId: '', desc: `Komponen C (bahan bakar) ${_nf.format(c.kwh)} kWh`, qty: c.kwh, rate: num(p.C), taxable: taxRate > 0, incAcct: enA('ipp_energy') });
  if (c.energy) ln.push({ itemId: '', desc: `Komponen energi ${_nf.format(c.kwh)} kWh`, qty: c.kwh, rate: num(p.E), taxable: taxRate > 0, incAcct: enA('ipp_energy') });
  if (c.deemedPay) ln.push({ itemId: '', desc: `Take-or-pay: deemed energy ${_nf.format(c.deemed)} kWh (minimum ${_nf.format(c.minKwh)} kWh)`, qty: c.deemed, rate: num(p.E), taxable: taxRate > 0, incAcct: enA('ipp_deemed') });
  if (!ln.length) throw new Error('Tidak ada yang ditagih');
  const inv = ind3Inv(p.customerId, date, ln, { taxRate, ippPlantId: p.id, memo: `Tagihan PPA ${p.name} ${periodName(month)}` }, alloc);
  return [{ coll: 'invoices', data: inv }, { coll: 'ippPlants', data: { ...p, bills: [...(p.bills || []), { month, avail: c.av, kwh: c.kwh, deemed: c.deemed, cf: c.cf, capF: c.capF, invoiceId: inv.id }] } }];
}
const ippProv = p => round2(num(p.decomPV) + sum(p.months || [], m => m.accr));
const ippAccDep = p => round2(sum(p.months || [], m => m.dep));
function ippMonthOps(p, { month, date }, alloc = numberAllocator()) {
  if (!/^\d{4}-\d{2}$/.test(month || '')) throw new Error('Isi bulan');
  if (month < p.codDate.slice(0, 7)) throw new Error('Bulan sebelum COD');
  const last = (p.months || [])[(p.months || []).length - 1]; if (last && month <= last.month) throw new Error(`Penyusutan ${periodName(month)} sudah dicatat — terakhir ${periodName(last.month)}`);
  const base = round2(num(p.cost) + num(p.decomPV)), nbv = round2(base - ippAccDep(p)), dep = round2(Math.min(nbv, Math.round(base / (num(p.years) * 12))));
  const accr = Math.round(ippProv(p) * (Math.pow(1 + num(p.decomRate) / 100, 1 / 12) - 1));
  if (!dep && !accr) throw new Error('Pembangkit sudah disusutkan penuh');
  const d = date || monthEnd(month + '-01'), j = enJ(d, `Penyusutan pembangkit ${p.name} & akresi provisi pembongkaran ${periodName(month)}`, [{ acct: enA('ipp_dep'), debit: dep }, { acct: enA('ipp_accdep'), credit: dep }, { acct: enA('ipp_accr'), debit: accr }, { acct: enA('ipp_decom'), credit: accr }], { ippPlantId: p.id, ippMonth: month }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'ippPlants', data: { ...p, months: [...(p.months || []), { month, dep, accr, journalId: j.id }] } }];
}
function ippSummary(p) {
  const base = round2(num(p.cost) + num(p.decomPV)), acc = ippAccDep(p), inv = DB.invoices.filter(i => i.ippPlantId === p.id), y = todayISO().slice(0, 4);
  const rev = k => round2(sum(inv.filter(i => i.date.slice(0, 4) === y), i => sum((i.lines || []).filter(l => l.incAcct === enA(k)), l => num(l.qty) * num(l.rate))));
  const end = addMonths(p.codDate, num(p.years) * 12), bl = p.bills || [];
  return { base, acc, nbv: round2(base - acc), prov: ippProv(p), end, left: Math.max(0, num(p.years) * 12 - (p.months || []).length), cap: rev('ipp_cap'), energy: rev('ipp_energy'), deemed: rev('ipp_deemed'), cf: bl.length ? round2(sum(bl, b => b.cf) / bl.length) : 0, av: bl.length ? round2(sum(bl, b => b.avail) / bl.length) : 0 };
}

/* ---------- Halaman ---------- */
function pageOilgas(params) {
  const head = pageHead('Migas (KKKS)', '', 'Perhitungan entitlement blok per bulan: lifting × ICP × kurs, FTP, cost recovery, equity to be split, DMO, dan pajak migas. Pendapatan diakui sebesar entitlement; selisih dengan lifting yang ditagih dicatat sebagai overlift/underlift.') + indTabs('#/oilgas');
  if (!indOn('migas')) return head + indGate('migas');
  const w = can('write'), B = DB.ogBlocks, sel = B.find(b => b.id === params.b) || B[0], all = B.flatMap(b => (b.periods || []).filter(p => !p.opening));
  let out = head + `<div class="filters">${w ? `<button class="btn primary" data-og-new>${icon('plus', 16)} Blok baru</button>` : ''}${w && acctBalance(enA('og_tax')) > 0 ? `<button class="btn" data-og-tax>Setor pajak migas</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Blok</span><b>${B.length}</b></div><div class="kpi"><span>Pendapatan entitlement ${todayISO().slice(0, 4)}</span><b>${money(sum(all.filter(p => p.month.slice(0, 4) === todayISO().slice(0, 4)), p => p.ent))}</b></div><div class="kpi"><span>Unrecovered cost</span><b>${money(sum(B, ogUnrec))}</b></div>
      <div class="kpi"><span>Overlift / underlift</span><b>${money(acctBalance(enA('og_over')))} / ${money(acctBalance(enA('og_under')))}</b></div><div class="kpi"><span>Utang pajak migas</span><b>${money(acctBalance(enA('og_tax')))}</b></div></div>`;
  out += dataTable([{ h: 'Blok', f: b => `<a href="#/oilgas?b=${b.id}"><b>${esc(b.name)}</b></a><div class="muted small">${OG_REG[b.regime]}${b.operator ? ' · ' + esc(b.operator) : ''}</div>` },
    { h: 'Ketentuan', f: b => `<span class="small">${b.regime === 'gs' ? `split kontraktor ${b.splitPct}%` : `FTP ${b.ftpPct}% · kontraktor ${b.ctrAfterTax}% setelah pajak (${_nf.format(round2(ogPreTax(b) * 100))}% sebelum pajak)`} · pajak ${b.taxPct}% · DMO ${b.dmoPct}% fee ${b.dmoFeePct}%</span>` },
    { h: 'Periode terakhir', f: b => { const l = (b.periods || []).filter(p => !p.opening).pop(); return l ? periodName(l.month) : '—'; } }, { h: 'Unrecovered cost', cls: 'num', f: b => money(ogUnrec(b)) },
    { h: 'Posisi lifting', cls: 'num', f: b => { const p = ogPos(b); return p > 0 ? `<span class="neg">overlift ${money(p)}</span>` : p < 0 ? `underlift ${money(-p)}` : 'seimbang'; } },
    { h: '', cls: 'right', f: b => w ? `<button class="btn sm primary" data-og-per="${b.id}">Lifting bulan</button>` : '' }], B, { empty: 'Belum ada blok.' });
  if (sel && (sel.periods || []).some(p => !p.opening)) {
    const P = sel.periods.filter(p => !p.opening).slice().reverse(), cr = sel.regime !== 'gs';
    out += `<h3>Perhitungan entitlement — ${esc(sel.name)}</h3>` + dataTable([{ h: 'Bulan', f: p => `<b>${periodName(p.month)}</b><div class="muted small">${_nf.format(p.lifting)} ${sel.unit} · USD ${_nf.format(p.price)} · kurs ${_nf.format(p.kurs)}</div>` },
      { h: 'Pendapatan kotor', cls: 'num', f: p => money(p.G) }, ...(cr ? [{ h: 'FTP', cls: 'num', f: p => money(p.ftp) }, { h: 'Cost recovery', cls: 'num', f: p => money(p.cr) }, { h: 'ETS', cls: 'num', f: p => money(p.ets) }] : [{ h: 'Biaya dikurangkan', cls: 'num', f: p => money(p.ded) }]),
      { h: 'Bagian kontraktor', cls: 'num', f: p => money(p.share) }, { h: 'Bagian negara', cls: 'num', f: p => money(p.gov) }, { h: 'DMO neto', cls: 'num', f: p => money(p.dmoNet) },
      { h: 'Entitlement', cls: 'num', f: p => `<b>${money(p.ent)}</b><div class="muted small">${_nf.format(p.entBbl)} ${sel.unit}</div>` }, { h: 'Ditagih', cls: 'num', f: p => `${money(p.billed)}<div class="muted small">${_nf.format(p.lifted)} ${sel.unit}</div>` },
      { h: 'Pajak', cls: 'num', f: p => money(p.tax) }, { h: 'Unrecovered', cls: 'num', f: p => money(p.unrec) }], P);
  }
  return out + `<p class="muted small">Cost recovery: biaya yang dapat dipulihkan (opex + penyusutan capex) dibatasi pendapatan kotor setelah FTP; sisanya menjadi unrecovered cost periode berikutnya. Bagian kontraktor sebelum pajak = bagian setelah pajak ÷ (1 − tarif pajak). DMO = ${OG_DEF.dmoPct}% × bagian kontraktor × produksi, dibayar sebesar DMO fee. Gross split: biaya tidak dipulihkan tetapi dikurangkan dalam menghitung pajak. Perhitungan memakai 100% participating interest; untuk joint operation, gunakan porsi PI pada lifting.</p>`;
}
function pageIpp() {
  const head = pageHead('Pembangkit Listrik (IPP)', '', 'Tagihan bulanan PPA ke PLN per komponen tarif, take-or-pay, penyusutan pembangkit selama masa PPA, dan akresi provisi pembongkaran.') + indTabs('#/ipp');
  if (!indOn('ipp')) return head + indGate('ipp');
  const w = can('write'), P = DB.ippPlants, S = P.map(p => ({ p, ...ippSummary(p) }));
  return head + `<div class="filters">${w ? `<button class="btn primary" data-ipp-new>${icon('plus', 16)} Pembangkit baru</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Kapasitas terpasang</span><b>${_nf.format(sum(P, p => p.capMW))} MW</b></div><div class="kpi"><span>Pendapatan kapasitas ${todayISO().slice(0, 4)}</span><b>${money(sum(S, s => s.cap))}</b></div><div class="kpi"><span>Pendapatan energi</span><b>${money(sum(S, s => s.energy))}</b><small>take-or-pay ${money(sum(S, s => s.deemed))}</small></div>
      <div class="kpi"><span>Nilai buku pembangkit</span><b>${money(sum(S, s => s.nbv))}</b></div><div class="kpi"><span>Provisi pembongkaran</span><b>${money(acctBalance(enA('ipp_decom')))}</b></div></div>` +
    dataTable([{ h: 'Pembangkit', f: s => `<b>${esc(s.p.name)}</b><div class="muted small">${_nf.format(s.p.capMW)} MW · ${esc(s.p.tech || '')} · COD ${fmtDate(s.p.codDate)} · PPA ${s.p.years} th s.d. ${fmtDate(s.end)}</div>` },
      { h: 'Tarif', f: s => `<span class="small">A ${money(s.p.A)} · B ${money(s.p.B)} /kW/bln<br>C ${money(s.p.C)} · energi ${money(s.p.E)} /kWh · AF ${s.p.afPct}%${s.p.topPct ? ` · ToP ${s.p.topPct}%` : ''}</span>` },
      { h: 'Rata-rata AF / CF', cls: 'num', f: s => s.av ? `${_nf.format(s.av)}% / ${_nf.format(s.cf)}%` : '—' }, { h: 'Tagihan terakhir', f: s => { const b = (s.p.bills || []).slice(-1)[0]; return b ? `${periodName(b.month)}<div class="muted small">${esc(byId('invoices', b.invoiceId)?.number || '')}</div>` : '—'; } },
      { h: 'Nilai buku', cls: 'num', f: s => `${money(s.nbv)}<div class="muted small">sisa ${s.left} bln</div>` }, { h: 'Provisi', cls: 'num', f: s => money(s.prov) },
      { h: '', cls: 'right', f: s => w ? `<button class="btn sm primary" data-ipp-bill="${s.p.id}">Tagih PPA</button> <button class="btn sm" data-ipp-dep="${s.p.id}">Penyusutan & akresi</button>` : '' }], S, { empty: 'Belum ada pembangkit.' }) +
    `<p class="muted small">Komponen A & B dibayar penuh bila faktor ketersediaan aktual ≥ AF kontrak, dan proporsional bila di bawahnya. Take-or-pay: bila PLN menyerap energi di bawah minimum (ToP% × kapasitas × jam × ketersediaan), selisihnya ditagih sebagai deemed energy dengan tarif energi (tanpa komponen bahan bakar). Aset pembangkit (termasuk nilai kini biaya pembongkaran) disusutkan garis lurus selama masa PPA karena diserahkan kepada PLN di akhir kontrak (BOOT).</p>`;
}

const enBanks = () => DB.accounts.filter(a => a.type === 'bank' && a.active !== false);
const enModal = (title, body, run) => { const m = openModal({ title, body: `<form data-enf class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-enf]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const enNum = (label, name, val = '', step = 'any') => field(label, `<input class="input num" type="number" step="${step}" name="${name}" value="${val}">`);
const enMonthF = () => field('Bulan', `<input class="input" type="month" name="month" value="${todayISO().slice(0, 7)}">`);
CLICK_EXT.push(
  ['[data-og-new]', (x, e, { W }) => W(() => { const m = enModal('Blok migas baru', `${field('Nama blok *', '<input class="input" name="name">', 'span2')}${field('Operator / PI', '<input class="input" name="operator">')}${field('Rezim', `<select class="input" name="regime">${Object.entries(OG_REG).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${field('Satuan', '<select class="input" name="unit"><option>bbl</option><option>MMBTU</option></select>')}
      ${enNum('FTP (%)', 'ftpPct', OG_DEF.ftpPct)}${enNum('Bagian kontraktor setelah pajak (%)', 'ctrAfterTax', OG_DEF.ctrAfterTax)}${enNum('Split kontraktor — gross split (%)', 'splitPct', OG_DEF.splitPct)}${enNum('Tarif pajak (PPh + PBDR, %)', 'taxPct', OG_DEF.taxPct)}${enNum('DMO (%)', 'dmoPct', OG_DEF.dmoPct)}${enNum('DMO fee (% harga)', 'dmoFeePct', OG_DEF.dmoFeePct)}${enNum('Saldo awal unrecovered cost', 'openUnrec')}`,
      f => [ogBlockOps({ name: f.name.value.trim(), operator: f.operator.value.trim(), regime: f.regime.value, unit: f.unit.value, ftpPct: f.ftpPct.value, ctrAfterTax: f.ctrAfterTax.value, splitPct: f.splitPct.value, taxPct: f.taxPct.value, dmoPct: f.dmoPct.value, dmoFeePct: f.dmoFeePct.value, openUnrec: f.openUnrec.value }), 'Blok migas', 'Blok ditambahkan']); })],
  ['[data-og-per]', (x, e, { W }) => W(() => { const b = byId('ogBlocks', x.dataset.ogPer), l = (b.periods || []).filter(p => !p.opening).pop(), nm = l ? addMonths(l.month + '-01', 1).slice(0, 7) : todayISO().slice(0, 7);
    const m = enModal(`Lifting & entitlement — ${b.name}`, `${field('Bulan', `<input class="input" type="month" name="month" value="${nm}">`)}${field('Tanggal faktur', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${enNum(`Lifting blok (${b.unit}) *`, 'lifting')}${enNum('Harga ICP (USD) *', 'price', l?.price || '')}${enNum('Kurs (Rp/USD) *', 'kurs', l?.kurs || '')}
      ${enNum(b.regime === 'gs' ? 'Biaya operasi periode ini (pengurang pajak)' : 'Biaya dapat dipulihkan periode ini (opex + penyusutan)', 'cost')}${enNum(`Lifting dijual kontraktor (${b.unit})`, 'lifted')}${field('Pembeli', `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), l ? (byId('invoices', l.invoiceId)?.customerId || '') : '', { blank: 'Pilih pembeli' })}</select>`)}<p class="small span3" data-og-est></p>`,
      f => { const ops = ogPeriodOps(b, { month: f.month.value, date: f.date.value, lifting: f.lifting.value, price: f.price.value, kurs: f.kurs.value, cost: f.cost.value, lifted: f.lifted.value, customerId: f.customerId.value }); return [ops, 'Entitlement migas', 'Entitlement ' + periodName(f.month.value) + ' dicatat', f.date.value]; });
    const f = $('[data-enf]', m.el), upd = () => { if (!(num(f.lifting.value) && num(f.price.value) && num(f.kurs.value))) return; const r = ogCalc(b, { lifting: f.lifting.value, price: f.price.value, kurs: f.kurs.value, cost: f.cost.value });
      $('[data-og-est]', m.el).textContent = `Pendapatan kotor ${money(r.G)}${b.regime === 'gs' ? '' : ` · FTP ${money(r.ftp)} · cost recovery ${money(r.cr)}`} · DMO neto ${money(r.dmoNet)} · entitlement ${money(r.ent)} (${_nf.format(r.entBbl)} ${b.unit}) · pajak ${money(r.tax)} · unrecovered ${money(r.unrec)}`; if (!f.lifted.value) f.lifted.placeholder = _nf.format(r.entBbl); };
    f.addEventListener('input', upd); })],
  ['[data-og-tax]', (x, e, { W }) => W(() => enModal('Setor pajak penghasilan migas', `${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${enNum('Jumlah', 'amount', acctBalance(enA('og_tax')))}${field('Akun bank', `<select class="input" name="bank">${options(enBanks(), enBanks()[0]?.id, { label: acctLabel })}</select>`)}${field('NTPN', '<input class="input" name="ref">')}`,
      f => [ogTaxPayOps({ date: f.date.value, amount: f.amount.value, bank: f.bank.value, ref: f.ref.value.trim() }), 'Pajak migas', 'Setoran pajak dicatat', f.date.value]))],
  ['[data-ipp-new]', (x, e, { W }) => W(() => { const cr = DB.accounts.filter(a => ['fa', 'bank', 'ocl', 'ltl', 'equity', 'oa'].includes(a.type) && a.active !== false && !a.sys?.startsWith('ipp_'));
    enModal('Pembangkit baru (PPA)', `${field('Nama pembangkit *', '<input class="input" name="name">', 'span2')}${field('Teknologi', '<select class="input" name="tech"><option>PLTU</option><option>PLTG/PLTGU</option><option>PLTP (panas bumi)</option><option>PLTA/PLTM</option><option>PLTS</option><option>PLTB</option><option>PLTBm/PLTBg</option></select>')}
      ${field('Pembeli (PLN) *', `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih pembeli' })}</select>`)}${enNum('Kapasitas (MW) *', 'capMW')}${field('Tanggal COD *', `<input class="input" type="date" name="codDate" value="${todayISO()}">`)}${enNum('Masa PPA (tahun) *', 'years', IPP_DEF.years)}${enNum('AF kontrak (%)', 'afPct', IPP_DEF.afPct)}${enNum('Take-or-pay (% kapasitas)', 'topPct', 0)}
      ${enNum('Komponen A (Rp/kW/bln)', 'A')}${enNum('Komponen B (Rp/kW/bln)', 'B')}${enNum('Komponen C bahan bakar (Rp/kWh)', 'C')}${enNum('Tarif energi / komponen D (Rp/kWh)', 'E')}${enNum('Biaya pembangunan dikapitalisasi', 'cost')}${field('Akun lawan', `<select class="input" name="creditAcct">${options(cr, cr.find(a => a.type === 'ltl')?.id || '', { blank: '—', label: acctLabel })}</select>`)}
      ${enNum('Estimasi biaya pembongkaran (nilai akhir)', 'decomEst')}${enNum('Tingkat diskonto (%/th)', 'decomRate', IPP_DEF.decomRate)}`,
      f => { const d = { name: f.name.value.trim(), tech: f.tech.value, customerId: f.customerId.value, capMW: f.capMW.value, codDate: f.codDate.value, years: f.years.value, afPct: f.afPct.value, topPct: f.topPct.value, A: f.A.value, B: f.B.value, C: f.C.value, E: f.E.value, cost: f.cost.value, decomEst: f.decomEst.value, decomRate: f.decomRate.value };
        return [ippPlantOps(d, { creditAcct: f.creditAcct.value }), 'Pembangkit', 'Pembangkit ditambahkan', d.codDate]; }); })],
  ['[data-ipp-bill]', (x, e, { W }) => W(() => { const p = byId('ippPlants', x.dataset.ippBill), l = (p.bills || []).slice(-1)[0], nm = l ? addMonths(l.month + '-01', 1).slice(0, 7) : p.codDate.slice(0, 7);
    const m = enModal(`Tagihan PPA — ${p.name}`, `${field('Bulan', `<input class="input" type="month" name="month" value="${nm}">`)}${field('Tanggal faktur', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${enNum('Ketersediaan aktual (%)', 'avail', 100)}${enNum('Energi terkirim (kWh, meter transaksi) *', 'kwh')}${enNum('PPN (%)', 'tax', num(DB.company.taxRate))}<p class="small span3" data-ipp-est></p>`,
      f => { const ops = ippBillOps(p, { month: f.month.value, date: f.date.value, avail: f.avail.value, kwh: f.kwh.value, taxRate: num(f.tax.value) }); return [ops, 'Tagihan PPA', 'Faktur ' + ops[0].data.number + ' dibuat', f.date.value]; });
    const f = $('[data-enf]', m.el), upd = () => { try { const c = ippBillCalc(p, { month: f.month.value, avail: f.avail.value, kwh: f.kwh.value }); $('[data-ipp-est]', m.el).textContent = `Kapasitas ${money(c.cap + c.om)} · energi ${money(c.energy + c.fuel)}${c.deemed ? ` · take-or-pay ${_nf.format(c.deemed)} kWh = ${money(c.deemedPay)}` : ''} · CF ${_nf.format(c.cf)}%`; } catch (err) { $('[data-ipp-est]', m.el).textContent = errMsg(err); } };
    f.addEventListener('input', upd); })],
  ['[data-ipp-dep]', (x, e, { W }) => W(() => { const p = byId('ippPlants', x.dataset.ippDep), l = (p.months || []).slice(-1)[0], nm = l ? addMonths(l.month + '-01', 1).slice(0, 7) : p.codDate.slice(0, 7);
    enModal(`Penyusutan & akresi — ${p.name}`, `${field('Bulan', `<input class="input" type="month" name="month" value="${nm}">`)}<p class="small span2">Penyusutan ${money(Math.round((num(p.cost) + num(p.decomPV)) / (num(p.years) * 12)))}/bulan · provisi ${money(ippProv(p))} × ${p.decomRate}%/th</p>`,
      f => { const d = monthEnd(f.month.value + '-01'); return [ippMonthOps(p, { month: f.month.value, date: d }), 'Penyusutan pembangkit', 'Penyusutan & akresi dicatat', d]; }); })],
);
