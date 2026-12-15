/* =========================================================
   Batch BY — Notaris/PPAT & kantor hukum
   1. Notaris/PPAT: repertorium (register akta) per bulan, perkiraan pajak transaksi tanah/bangunan (PPh final
      penjual, BPHTB pembeli setelah NPOPTKP), titipan dana klien di rekening khusus (bukan pendapatan), penyetoran
      BPHTB/PPh/PNBP atas nama klien tidak boleh melebihi titipan per akta, pengembalian sisa titipan,
      honorarium dengan PPN dan batas maksimum (UUJN Pasal 36 / PPAT 1%), rekonsiliasi rekening titipan
   2. Kantor hukum: perkara per klien (litigasi/non-litigasi/retainer), uang muka & retainer sebagai liabilitas,
      catatan jam kerja per advokat, biaya perkara yang ditalangi lalu ditagihkan kembali, tagihan bulanan
      (jam × tarif / retainer / fee tetap) dikurangi uang muka, success fee, PPh 23 oleh klien, profitabilitas perkara
   ========================================================= */
Object.assign(IND_MODS, {
  notaris: ['Notaris / PPAT', 'Repertorium akta, perkiraan BPHTB & PPh final, titipan dana klien di rekening khusus, setoran pajak/PNBP atas nama klien, honorarium dengan batas maksimum.', '#/notary'],
  lawfirm: ['Kantor hukum', 'Perkara per klien, uang muka & retainer, jam kerja advokat, biaya perkara ditagihkan kembali, success fee, PPh 23, profitabilitas perkara.', '#/lawfirm'],
});
Object.assign(IND_ACCTS, {
  notaris: [['1-1207', 'Rekening Titipan Klien (Notaris/PPAT)', 'bank', 'nt_escrow'], ['2-2473', 'Titipan Dana Klien untuk Pajak & PNBP', 'ocl', 'nt_trust'], ['4-4640', 'Pendapatan Honorarium Notaris/PPAT', 'income', 'nt_fee']],
  lawfirm: [['1-1208', 'Biaya Perkara Ditalangi (Ditagihkan Kembali)', 'oca', 'lf_disb'], ['2-2474', 'Uang Muka & Retainer Klien', 'ocl', 'lf_adv'], ['4-4641', 'Pendapatan Jasa Hukum', 'income', 'lf_fee'], ['4-4642', 'Pendapatan Success Fee', 'income', 'lf_success']],
});
const lgA = k => sysAcct(k)?.id || '';
const lgJ = (date, memo, lines, extra, alloc) => ({ id: uid(), number: alloc('journal'), date, memo, created: new Date().toISOString(), ...extra, lines: lines.map(l => ({ ...l, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })).filter(l => l.debit || l.credit) });

/* ---------- Notaris / PPAT ---------- */
const NT_DEF = { pphPct: 2.5, bphtbPct: 5, npoptkp: 80000000 };
const ntCfg = () => ({ ...NT_DEF, ...(DB.company.notary || {}) });
const NT_KIND = { notaris: 'Akta notaris', ppat: 'Akta PPAT' };
const NT_TYPES = { notaris: ['Pendirian PT/CV', 'Perubahan anggaran dasar', 'Perjanjian', 'Fidusia', 'Waarmerking / legalisasi', 'Lainnya'], ppat: ['Jual beli', 'Hibah', 'Tukar menukar', 'APHT (hak tanggungan)', 'Pembagian hak bersama', 'Lainnya'] };
const NT_PAY = { bphtb: 'BPHTB (pembeli)', pph: 'PPh final pengalihan (penjual)', pnbp: 'PNBP / biaya BPN / AHU', other: 'Lainnya' };
/* Perkiraan pajak jual beli: PPh final penjual × nilai, BPHTB pembeli × (nilai − NPOPTKP) */
function ntTaxEstimate(value, type, cfg = ntCfg()) {
  const v = num(value), transfer = ['Jual beli', 'Hibah', 'Tukar menukar'].includes(type);
  return { pph: transfer && type !== 'Hibah' ? Math.round(v * num(cfg.pphPct) / 100) : 0, bphtb: transfer ? Math.round(Math.max(0, v - num(cfg.npoptkp)) * num(cfg.bphtbPct) / 100) : 0 };
}
/* Batas honorarium: UUJN Pasal 36 (≤100 jt 2,5%; ≤1 M 1,5%; di atasnya 1%); PPAT maks. 1% nilai transaksi */
function ntFeeCap(kind, value) { const v = num(value); if (!(v > 0)) return Infinity; if (kind === 'ppat') return Math.round(v * 0.01); return Math.round(v <= 100000000 ? v * 0.025 : v <= 1000000000 ? v * 0.015 : v * 0.01); }
const ntTrustBal = d => round2(sum(d.trust || [], t => t.kind === 'in' ? num(t.amount) : -num(t.amount)));
function ntDeedOps(d) {
  if (!d.customerId || !d.no || !d.date) throw new Error('Isi klien, nomor akta, dan tanggal');
  if (DB.ntDeeds.some(x => x.kind === d.kind && x.no === d.no && x.date.slice(0, 4) === d.date.slice(0, 4))) throw new Error(`Nomor akta ${d.no} sudah dipakai tahun ini`);
  return [{ coll: 'ntDeeds', data: { id: uid(), trust: [], status: 'open', ...d, value: num(d.value) } }];
}
function ntTrustOps(d, { date, kind, amount, pay, ref = '' }, alloc = numberAllocator()) {
  const amt = round2(num(amount)); if (!(amt > 0)) throw new Error('Isi jumlah');
  if (kind !== 'in' && amt > ntTrustBal(d) + 0.004) throw new Error(`Titipan akta ${d.no} hanya ${money(ntTrustBal(d))} — tidak boleh memakai dana klien lain`);
  const memo = kind === 'in' ? `Titipan dana klien akta ${d.no}` : kind === 'refund' ? `Pengembalian sisa titipan akta ${d.no}` : `Setor ${NT_PAY[pay] || pay} akta ${d.no}${ref ? ' · ' + ref : ''}`;
  const j = lgJ(date, `${memo} — ${partyName('customers', d.customerId)}`, kind === 'in' ? [{ acct: lgA('nt_escrow'), debit: amt }, { acct: lgA('nt_trust'), credit: amt, partyId: d.customerId }] : [{ acct: lgA('nt_trust'), debit: amt, partyId: d.customerId }, { acct: lgA('nt_escrow'), credit: amt }], { ntDeedId: d.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'ntDeeds', data: { ...d, trust: [...(d.trust || []), { date, kind, pay: pay || '', amount: amt, ref, journalId: j.id }] } }];
}
function ntInvoiceOps(d, { date, fee, taxRate = num(DB.company.taxRate) }, alloc = numberAllocator()) {
  const f = round2(num(fee)), cap = ntFeeCap(d.kind, d.value); if (!(f > 0)) throw new Error('Isi honorarium');
  if (f > cap + 0.5) throw new Error(`Honorarium melebihi batas ${money(cap)} (${d.kind === 'ppat' ? '1% nilai transaksi' : 'UUJN Pasal 36'})`);
  if (d.invoiceId) throw new Error('Honorarium akta ini sudah ditagih');
  const inv = ind3Inv(d.customerId, date, [{ itemId: '', desc: `Honorarium ${NT_KIND[d.kind].toLowerCase()} No. ${d.no} tgl ${fmtDate(d.date)} — ${d.type}`, qty: 1, rate: f, taxable: taxRate > 0, incAcct: lgA('nt_fee') }], { taxRate, ntDeedId: d.id, memo: `Akta ${d.no}: ${d.type}${d.object ? ' · ' + d.object : ''}` }, alloc);
  return [{ coll: 'invoices', data: inv }, { coll: 'ntDeeds', data: { ...d, invoiceId: inv.id } }];
}
function ntRecon(asOf = todayISO()) {
  const bank = acctBalance(lgA('nt_escrow'), null, asOf), liab = acctBalance(lgA('nt_trust'), null, asOf), deeds = round2(sum(DB.ntDeeds, ntTrustBal));
  return { bank: round2(bank), liab: round2(liab), deeds, diff: round2(bank - liab) };
}

/* ---------- Kantor hukum ---------- */
const LF_DEF = { costRate: 350000, pph23: 2 };
const lfCfg = () => ({ ...LF_DEF, ...(DB.company.lawfirm || {}) });
const LF_TYPE = { lit: 'Litigasi', nonlit: 'Non-litigasi', retainer: 'Retainer' }, LF_BILL = { hourly: 'Per jam', fixed: 'Fee tetap', retainer: 'Retainer bulanan' };
const lfAdvBal = m => round2(sum(DB.journals.filter(j => j.lfMatterId === m.id), j => sum(j.lines.filter(l => l.acct === lgA('lf_adv')), l => num(l.credit) - num(l.debit))) - sum(DB.payments.filter(p => p.lfMatterId === m.id && p.depositAcct === lgA('lf_adv')), p => num(p.amount)));
const lfUnbilledTime = m => (m.time || []).filter(t => !t.invoiceId);
const lfUnbilledDisb = m => (m.disb || []).filter(t => !t.invoiceId);
function lfAdvanceOps(m, { date, amount, bank }, alloc = numberAllocator()) {
  const amt = round2(num(amount)); if (!(amt > 0)) throw new Error('Isi jumlah');
  return [{ coll: 'journals', data: lgJ(date, `Uang muka perkara ${m.number} — ${partyName('customers', m.customerId)}`, [{ acct: bank || firstBank(), debit: amt }, { acct: lgA('lf_adv'), credit: amt, partyId: m.customerId }], { lfMatterId: m.id }, alloc) }];
}
function lfTimeOps(m, { date, lawyer, hours, desc }) {
  if (!lawyer || !(num(hours) > 0)) throw new Error('Isi advokat dan jam'); if (num(hours) > 24) throw new Error('Jam per entri maksimal 24');
  return [{ coll: 'lfMatters', data: { ...m, time: [...(m.time || []), { id: uid(), date, lawyer, hours: num(hours), desc: desc || '' }] } }];
}
function lfDisbOps(m, { date, amount, desc, bank }, alloc = numberAllocator()) {
  const amt = round2(num(amount)); if (!(amt > 0) || !desc) throw new Error('Isi uraian dan jumlah biaya perkara');
  const j = lgJ(date, `Biaya perkara ${m.number}: ${desc}`, [{ acct: lgA('lf_disb'), debit: amt, partyId: m.customerId }, { acct: bank || firstBank(), credit: amt }], { lfMatterId: m.id }, alloc);
  return [{ coll: 'journals', data: j }, { coll: 'lfMatters', data: { ...m, disb: [...(m.disb || []), { id: uid(), date, desc, amount: amt, journalId: j.id }] } }];
}
/* Tagihan: jasa (jam × tarif, retainer, atau fee tetap) + biaya perkara (tanpa PPN) + success fee − uang muka */
function lfInvoiceOps(m, { date, months = 1, fixed = 0, success = 0, useAdv = true, taxRate = num(DB.company.taxRate) }, alloc = numberAllocator()) {
  const T = lfUnbilledTime(m), D = lfUnbilledDisb(m), hrs = round2(sum(T, t => t.hours)), lines = [];
  if (m.billing === 'hourly' && hrs) lines.push({ desc: `Jasa hukum ${_nf.format(hrs)} jam × ${money(m.rate)}`, rate: Math.round(hrs * num(m.rate)), k: 'lf_fee', tax: true });
  if (m.billing === 'retainer' && num(months) > 0) lines.push({ desc: `Retainer ${months} bulan × ${money(m.retainer)}`, rate: Math.round(num(months) * num(m.retainer)), k: 'lf_fee', tax: true });
  if (num(fixed) > 0) lines.push({ desc: 'Fee jasa hukum (tahap)', rate: round2(num(fixed)), k: 'lf_fee', tax: true });
  if (num(success) > 0) lines.push({ desc: `Success fee${num(m.successPct) ? ` ${m.successPct}%` : ''}`, rate: round2(num(success)), k: 'lf_success', tax: true });
  for (const d of D) lines.push({ desc: `Biaya perkara: ${d.desc} (${fmtDate(d.date)})`, rate: d.amount, k: 'lf_disb', tax: false });
  if (!lines.length) throw new Error('Tidak ada yang ditagih');
  const fee = sum(lines.filter(l => l.tax), l => l.rate), base = sum(lines, l => l.rate) + Math.round(fee * taxRate / 100), adv = useAdv ? Math.min(lfAdvBal(m), base) : 0;
  const inv = ind3Inv(m.customerId, date, lines.map(l => ({ itemId: '', desc: l.desc, qty: 1, rate: l.rate, taxable: l.tax && taxRate > 0, incAcct: lgA(l.k) })), { taxRate, lfMatterId: m.id, terms: 14, dueDate: addDays(date, 14), lfPph23: Math.round(fee * num(lfCfg().pph23) / 100), memo: `Perkara ${m.number} · ${m.title} · PPh 23 ${lfCfg().pph23}% atas jasa ${money(Math.round(fee * num(lfCfg().pph23) / 100))} dipotong klien` }, alloc);
  const ids = new Set([...T, ...D].map(x => x.id));
  /* Uang muka dipakai sebagai pembayaran faktur: debit uang muka, kredit piutang — DPP faktur tetap utuh */
  const pay = adv > 0 ? [{ coll: 'payments', data: { id: uid(), number: alloc('payment'), date, customerId: m.customerId, amount: adv, method: 'Uang muka perkara', depositAcct: lgA('lf_adv'), currency: HOME_CUR, fxRate: 1, applied: [{ docId: inv.id, amount: adv }], memo: `Pemakaian uang muka ${m.number}`, lfMatterId: m.id, created: new Date().toISOString() } }] : [];
  return [{ coll: 'invoices', data: inv }, ...pay, { coll: 'lfMatters', data: { ...m, time: (m.time || []).map(t => ids.has(t.id) ? { ...t, invoiceId: inv.id } : t), disb: (m.disb || []).map(t => ids.has(t.id) ? { ...t, invoiceId: inv.id } : t), ...(num(success) > 0 ? { status: 'won' } : {}) } }];
}
function lfCalc(m, cfg = lfCfg()) {
  const inv = DB.invoices.filter(i => i.lfMatterId === m.id), line = k => round2(sum(inv, i => sum((i.lines || []).filter(l => l.incAcct === lgA(k)), l => num(l.qty) * num(l.rate))));
  const fees = line('lf_fee'), succ = line('lf_success'), hrs = round2(sum(m.time || [], t => t.hours)), cost = Math.round(hrs * num(cfg.costRate)), disbOpen = round2(sum(lfUnbilledDisb(m), d => d.amount));
  return { fees, succ, rev: round2(fees + succ), hrs, cost, margin: round2(fees + succ - cost), effRate: hrs ? Math.round((fees + succ) / hrs) : 0, unbilledHrs: round2(sum(lfUnbilledTime(m), t => t.hours)), unbilledVal: m.billing === 'hourly' ? Math.round(sum(lfUnbilledTime(m), t => t.hours) * num(m.rate)) : 0, disbOpen, adv: lfAdvBal(m), pph23: round2(sum(inv, i => num(i.lfPph23))) };
}

function pageNotary(params) {
  const head = pageHead('Notaris / PPAT', '', 'Repertorium akta, titipan dana klien untuk BPHTB, PPh, dan PNBP di rekening titipan terpisah (bukan pendapatan kantor), serta honorarium akta.') + indTabs('#/notary');
  if (!indOn('notaris')) return head + indGate('notaris');
  const w = can('write'), T = todayISO(), mo = params.m || T.slice(0, 7), R = ntRecon(), D = DB.ntDeeds;
  const top = head + `<div class="filters">${w ? `<button class="btn primary" data-nt-new>${icon('plus', 16)} Akta baru</button>` : ''}${can('admin') ? `<button class="btn" data-nt-cfg>${icon('gear', 16)} Tarif pajak</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Akta ${periodName(mo)}</span><b>${D.filter(d => d.date.slice(0, 7) === mo).length}</b></div><div class="kpi"><span>Rekening titipan</span><b>${money(R.bank)}</b></div><div class="kpi"><span>Kewajiban titipan klien</span><b>${money(R.liab)}</b></div>
      <div class="kpi ${Math.abs(R.diff) >= 1 ? 'warn' : ''}"><span>Selisih rekonsiliasi</span><b>${money(R.diff)}</b><small>${Math.abs(R.diff) >= 1 ? 'rekening titipan ≠ titipan klien' : 'cocok'}</small></div><div class="kpi"><span>Honorarium belum ditagih</span><b>${D.filter(d => !d.invoiceId).length}</b></div></div>` +
    `<div class="filters" data-filters><input class="input" type="month" name="m" value="${mo}"></div>`;
  return top + dataTable([{ h: 'No. akta', f: d => `<b>${esc(d.no)}</b><div class="muted small">${fmtDate(d.date)} · ${NT_KIND[d.kind]}</div>` }, { h: 'Jenis / objek', f: d => `${esc(d.type)}<div class="muted small">${esc(d.object || '')}</div>` }, { h: 'Penghadap / klien', f: d => `${esc(partyName('customers', d.customerId))}${d.parties ? `<div class="muted small">${esc(d.parties)}</div>` : ''}` },
    { h: 'Nilai transaksi', cls: 'num', f: d => d.value ? money(d.value) : '' }, { h: 'Titipan', cls: 'num', f: d => `${money(ntTrustBal(d))}${(d.trust || []).some(t => t.kind === 'pay') ? `<div class="muted small">disetor ${money(sum(d.trust.filter(t => t.kind === 'pay'), t => t.amount))}</div>` : ''}` },
    { h: 'Honorarium', f: d => d.invoiceId ? `<span class="pill st-paid">${esc(byId('invoices', d.invoiceId)?.number || 'Ditagih')}</span>` : '' },
    { h: '', cls: 'right', f: d => w ? `<button class="btn sm" data-nt-tr="${d.id}|in">Titipan</button> ${ntTrustBal(d) > 0 ? `<button class="btn sm" data-nt-tr="${d.id}|pay">Setor pajak</button> <button class="btn sm ghost" data-nt-tr="${d.id}|refund">Kembalikan</button> ` : ''}${d.invoiceId ? '' : `<button class="btn sm" data-nt-inv="${d.id}">Tagih honor</button>`}` : '' }],
    D.filter(d => d.date.slice(0, 7) === mo).sort((a, b) => a.date.localeCompare(b.date) || String(a.no).localeCompare(String(b.no), undefined, { numeric: true })), { empty: 'Belum ada akta bulan ini.' }) +
    `<p class="muted small">Dana titipan klien dipisahkan di rekening titipan: setiap setoran pajak/PNBP dibatasi saldo titipan akta yang bersangkutan. Saldo rekening titipan harus sama dengan total titipan seluruh akta (${money(R.deeds)}).</p>`;
}
function pageLawfirm(params) {
  const head = pageHead('Kantor Hukum', '', 'Perkara per klien dengan uang muka/retainer (liabilitas sampai ditagih), jam kerja advokat, biaya perkara yang ditalangi, success fee, dan profitabilitas perkara.') + indTabs('#/lawfirm');
  if (!indOn('lawfirm')) return head + indGate('lawfirm');
  const w = can('write'), M = DB.lfMatters.slice().sort((a, b) => b.opened.localeCompare(a.opened)), K = M.map(m => ({ m, ...lfCalc(m) }));
  return head + `<div class="filters">${w ? `<button class="btn primary" data-lf-new>${icon('plus', 16)} Perkara baru</button>` : ''}${can('admin') ? `<button class="btn" data-lf-cfg>${icon('gear', 16)} Pengaturan</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Perkara aktif</span><b>${M.filter(m => m.status === 'open').length}</b></div><div class="kpi"><span>Pendapatan jasa</span><b>${money(sum(K, k => k.rev))}</b></div><div class="kpi"><span>Jam belum ditagih</span><b>${_nf.format(sum(K, k => k.unbilledHrs))}</b><small>${money(sum(K, k => k.unbilledVal))}</small></div>
      <div class="kpi"><span>Biaya perkara belum ditagih</span><b>${money(sum(K, k => k.disbOpen))}</b></div><div class="kpi"><span>Uang muka klien</span><b>${money(acctBalance(lgA('lf_adv')))}</b></div></div>` +
    dataTable([{ h: 'Perkara', f: k => `<b>${esc(k.m.number)}</b> ${esc(k.m.title)}<div class="muted small">${LF_TYPE[k.m.type]} · ${LF_BILL[k.m.billing]}${k.m.billing === 'hourly' ? ' ' + money(k.m.rate) + '/jam' : k.m.billing === 'retainer' ? ' ' + money(k.m.retainer) + '/bln' : ''}${k.m.court ? ' · ' + esc(k.m.court) : ''}</div>` }, { h: 'Klien', f: k => esc(partyName('customers', k.m.customerId)) },
      { h: 'Jam', cls: 'num', f: k => `${_nf.format(k.hrs)}${k.unbilledHrs ? `<div class="small neg">${_nf.format(k.unbilledHrs)} belum ditagih</div>` : ''}` }, { h: 'Pendapatan', cls: 'num', f: k => money(k.rev) + (k.succ ? `<div class="muted small">success fee ${money(k.succ)}</div>` : '') }, { h: 'Biaya waktu', cls: 'num', f: k => money(k.cost) },
      { h: 'Margin', cls: 'num', f: k => `<span class="${k.margin < 0 ? 'neg' : ''}">${money(k.margin)}</span>${k.effRate ? `<div class="muted small">${money(k.effRate)}/jam</div>` : ''}` }, { h: 'Uang muka', cls: 'num', f: k => money(k.adv) },
      { h: '', cls: 'right', f: k => w ? `<button class="btn sm" data-lf-time="${k.m.id}">Jam</button> <button class="btn sm" data-lf-disb="${k.m.id}">Biaya</button> <button class="btn sm" data-lf-adv="${k.m.id}">Uang muka</button> <button class="btn sm primary" data-lf-inv="${k.m.id}">Tagih</button>` : '' }], K, { empty: 'Belum ada perkara.' }) +
    `<p class="muted small">Biaya waktu = jam × tarif biaya internal ${money(lfCfg().costRate)}/jam. Jasa hukum dikenai PPh 23 ${lfCfg().pph23}% yang dipotong klien badan; biaya perkara yang ditalangi ditagihkan tanpa PPN dan bukan pendapatan.</p>`;
}
const lgBanks = () => DB.accounts.filter(a => a.type === 'bank' && a.active !== false && a.sys !== 'nt_escrow');
const lgModal = (title, body, run) => { const m = openModal({ title, body: `<form data-lgf class="grid g3" onsubmit="return false">${body}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const f = $('[data-lgf]', m.el); try { const [ops, label, msg, date] = run(f); if (date && !await closeGuard([date])) return; if (ops.length) await commitBatch(ops, label); m.close(); toast(msg); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; return m; };
const lgDate = () => field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`);
const lgBank = () => field('Akun bank', `<select class="input" name="bank">${options(lgBanks(), lgBanks()[0]?.id, { label: acctLabel })}</select>`);
CLICK_EXT.push(
  ['[data-nt-new]', (x, e, { W }) => W(() => { const m = lgModal('Akta baru', `${lgDate()}${field('Jenis akta', `<select class="input" name="kind">${Object.entries(NT_KIND).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${field('No. akta *', `<input class="input" name="no" value="${DB.ntDeeds.filter(d => d.date.slice(0, 7) === todayISO().slice(0, 7)).length + 1}">`)}
      ${field('Perbuatan hukum', `<select class="input" name="type">${NT_TYPES.notaris.map(t => `<option>${t}</option>`).join('')}</select>`)}${field('Klien (pembayar) *', `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih klien' })}</select>`)}${field('Para penghadap', '<input class="input" name="parties" placeholder="Penjual / pembeli / pendiri">')}
      ${field('Objek (SHM/HGB, NIB, alamat)', '<input class="input" name="object">', 'span2')}${field('Nilai transaksi', '<input class="input num" type="number" name="value">')}<p class="small span3" data-nt-est></p>`, f => [ntDeedOps({ date: f.date.value, kind: f.kind.value, no: f.no.value.trim(), type: f.type.value, customerId: f.customerId.value, parties: f.parties.value.trim(), object: f.object.value.trim(), value: f.value.value }), 'Akta', 'Akta dicatat di repertorium']);
    const f = $('[data-lgf]', m.el), upd = () => { const t = NT_TYPES[f.kind.value]; if (![...f.type.options].every((o, i) => o.value === t[i])) f.type.innerHTML = t.map(x => `<option>${x}</option>`).join('');
      const e = ntTaxEstimate(f.value.value, f.type.value), cap = ntFeeCap(f.kind.value, f.value.value); $('[data-nt-est]', m.el).textContent = num(f.value.value) ? `Perkiraan PPh final penjual ${money(e.pph)} · BPHTB pembeli ${money(e.bphtb)} · honorarium maks. ${money(cap)}` : ''; };
    f.addEventListener('change', upd); f.addEventListener('input', upd); })],
  ['[data-nt-tr]', (x, e, { W }) => W(() => { const [id, kind] = x.dataset.ntTr.split('|'), d = byId('ntDeeds', id), est = ntTaxEstimate(d.value, d.type), bal = ntTrustBal(d);
    const title = kind === 'in' ? `Terima titipan — akta ${d.no}` : kind === 'pay' ? `Setor pajak/PNBP — akta ${d.no} (titipan ${money(bal)})` : `Kembalikan sisa titipan — akta ${d.no}`;
    lgModal(title, `${lgDate()}${kind === 'pay' ? field('Jenis setoran', `<select class="input" name="pay">${Object.entries(NT_PAY).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`) + field('NTPN / kode billing', '<input class="input" name="ref">') : ''}${field('Jumlah', `<input class="input num" type="number" name="amount" value="${kind === 'in' ? (est.pph + est.bphtb || '') : kind === 'refund' ? bal : ''}">`)}`,
      f => [ntTrustOps(d, { date: f.date.value, kind, amount: f.amount.value, pay: f.pay?.value, ref: f.ref ? f.ref.value.trim() : '' }), 'Titipan klien', kind === 'in' ? 'Titipan diterima di rekening titipan' : kind === 'pay' ? 'Setoran dicatat' : 'Sisa titipan dikembalikan', f.date.value]); })],
  ['[data-nt-inv]', (x, e, { W }) => W(() => { const d = byId('ntDeeds', x.dataset.ntInv), cap = ntFeeCap(d.kind, d.value);
    lgModal(`Honorarium akta ${d.no}`, `${lgDate()}${field('Honorarium (DPP)', `<input class="input num" type="number" name="fee">`)}${field('PPN (%)', `<input class="input num" type="number" name="tax" value="${num(DB.company.taxRate)}">`)}${Number.isFinite(cap) ? `<p class="small span3">Batas maksimum ${money(cap)}.</p>` : ''}`,
      f => { const ops = ntInvoiceOps(d, { date: f.date.value, fee: f.fee.value, taxRate: num(f.tax.value) }); return [ops, 'Honorarium', 'Faktur ' + ops[0].data.number + ' dibuat', f.date.value]; }); })],
  ['[data-nt-cfg]', (x, e, { A }) => A(() => { const c = ntCfg(); lgModal('Tarif pajak pengalihan hak', `${field('PPh final penjual (%)', `<input class="input num" type="number" step="0.01" name="pph" value="${c.pphPct}">`)}${field('BPHTB (%)', `<input class="input num" type="number" step="0.01" name="bphtb" value="${c.bphtbPct}">`)}${field('NPOPTKP daerah', `<input class="input num" type="number" name="npoptkp" value="${c.npoptkp}">`)}`,
      f => { saveCompany({ ...DB.company, notary: { pphPct: num(f.pph.value), bphtbPct: num(f.bphtb.value), npoptkp: num(f.npoptkp.value) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
  ['[data-lf-new]', (x, e, { W }) => W(() => { const m = lgModal('Perkara baru', `${field('Klien *', `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih klien' })}</select>`)}${field('Nama perkara *', '<input class="input" name="title">', 'span2')}${field('Jenis', `<select class="input" name="type">${Object.entries(LF_TYPE).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${field('Pengadilan / instansi', '<input class="input" name="court">')}${field('No. perkara', '<input class="input" name="caseNo">')}
      ${field('Dasar tagihan', `<select class="input" name="billing">${Object.entries(LF_BILL).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${field('Tarif per jam', '<input class="input num" type="number" name="rate" value="1500000">')}${field('Retainer per bulan', '<input class="input num" type="number" name="retainer">')}${field('Success fee (% nilai dimenangkan)', '<input class="input num" type="number" step="0.1" name="successPct">')}${field('Advokat penanggung jawab', '<input class="input" name="lead">')}`,
      f => { if (!f.customerId.value || !f.title.value.trim()) throw new Error('Isi klien dan nama perkara'); const mt = { id: uid(), number: `PRK-${todayISO().slice(0, 4)}-${String(DB.lfMatters.length + 1).padStart(4, '0')}`, opened: todayISO(), status: 'open', customerId: f.customerId.value, title: f.title.value.trim(), type: f.type.value, court: f.court.value.trim(), caseNo: f.caseNo.value.trim(), billing: f.billing.value, rate: num(f.rate.value), retainer: num(f.retainer.value), successPct: num(f.successPct.value), lead: f.lead.value.trim(), time: [], disb: [] };
        if (mt.billing === 'retainer' && !(mt.retainer > 0)) throw new Error('Isi nilai retainer per bulan'); return [[{ coll: 'lfMatters', data: mt }], 'Perkara', 'Perkara ' + mt.number + ' dibuka']; }); })],
  ['[data-lf-time]', (x, e, { W }) => W(() => { const mt = byId('lfMatters', x.dataset.lfTime); lgModal(`Jam kerja — ${mt.title}`, `${lgDate()}${field('Advokat *', `<input class="input" name="lawyer" value="${esc(mt.lead || '')}">`)}${field('Jam *', '<input class="input num" type="number" step="0.25" name="hours">')}${field('Uraian pekerjaan', '<input class="input" name="desc">', 'span3')}`,
      f => [lfTimeOps(mt, { date: f.date.value, lawyer: f.lawyer.value.trim(), hours: f.hours.value, desc: f.desc.value.trim() }), 'Jam kerja', 'Jam kerja dicatat']); })],
  ['[data-lf-disb]', (x, e, { W }) => W(() => { const mt = byId('lfMatters', x.dataset.lfDisb); lgModal(`Biaya perkara — ${mt.title}`, `${lgDate()}${field('Uraian *', '<input class="input" name="desc" placeholder="Panjar biaya perkara / materai / transport sidang">')}${field('Jumlah *', '<input class="input num" type="number" name="amount">')}${lgBank()}`,
      f => [lfDisbOps(mt, { date: f.date.value, desc: f.desc.value.trim(), amount: f.amount.value, bank: f.bank.value }), 'Biaya perkara', 'Biaya perkara dicatat', f.date.value]); })],
  ['[data-lf-adv]', (x, e, { W }) => W(() => { const mt = byId('lfMatters', x.dataset.lfAdv); lgModal(`Uang muka / retainer — ${mt.title}`, `${lgDate()}${field('Jumlah *', `<input class="input num" type="number" name="amount" value="${mt.retainer || ''}">`)}${lgBank()}`,
      f => [lfAdvanceOps(mt, { date: f.date.value, amount: f.amount.value, bank: f.bank.value }), 'Uang muka', 'Uang muka diterima', f.date.value]); })],
  ['[data-lf-inv]', (x, e, { W }) => W(() => { const mt = byId('lfMatters', x.dataset.lfInv), k = lfCalc(mt);
    const m = lgModal(`Tagih — ${mt.title}`, `${lgDate()}${mt.billing === 'retainer' ? field('Jumlah bulan retainer', '<input class="input num" type="number" name="months" value="1">') : `<input type="hidden" name="months" value="0">`}${field('Fee tetap / tahap', `<input class="input num" type="number" name="fixed">`)}${field(`Success fee${mt.successPct ? ` (${mt.successPct}% × nilai dimenangkan)` : ''}`, '<input class="input num" type="number" name="success">')}${mt.successPct ? field('Nilai yang dimenangkan', '<input class="input num" type="number" name="won">') : ''}
      ${field('PPN (%)', `<input class="input num" type="number" name="tax" value="${num(DB.company.taxRate)}">`)}<label class="check"><input type="checkbox" name="useAdv" checked> Kurangi dengan uang muka (${money(k.adv)})</label><p class="small span3">Jam belum ditagih ${_nf.format(k.unbilledHrs)} · biaya perkara belum ditagih ${money(k.disbOpen)}</p>`,
      f => { const ops = lfInvoiceOps(mt, { date: f.date.value, months: num(f.months.value), fixed: f.fixed.value, success: f.success.value, useAdv: f.useAdv.checked, taxRate: num(f.tax.value) }); return [ops, 'Tagihan perkara', 'Faktur ' + ops[0].data.number + ' dibuat', f.date.value]; });
    const f = $('[data-lgf]', m.el); if (f.won) f.won.addEventListener('input', () => { f.success.value = Math.round(num(f.won.value) * num(mt.successPct) / 100) || ''; }); })],
  ['[data-lf-cfg]', (x, e, { A }) => A(() => { const c = lfCfg(); lgModal('Pengaturan kantor hukum', `${field('Biaya internal per jam advokat', `<input class="input num" type="number" name="cost" value="${c.costRate}">`)}${field('PPh 23 jasa hukum (%)', `<input class="input num" type="number" step="0.1" name="pph" value="${c.pph23}">`)}`,
      f => { saveCompany({ ...DB.company, lawfirm: { costRate: num(f.cost.value), pph23: num(f.pph.value) } }).then(refresh); return [[], '', 'Disimpan']; }); })],
);
