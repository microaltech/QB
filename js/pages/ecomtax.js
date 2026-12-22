/* =========================================================
   Batch BV — PPh 22 pedagang online (PMK 37/2025) & agensi periklanan
   1. PPh 22 PMSE: marketplace memungut 0,5% dari peredaran bruto pedagang (di luar PPN). Rekonsiliasi per marketplace
      per bulan: omzet dari kuitansi impor marketplace × tarif vs pungutan sesuai bukti pungut; surat pernyataan omzet
      ≤ Rp 500 juta membebaskan pungutan; bagi wajib pajak PPh final UMKM pungutan dikreditkan ke PPh final bulan itu,
      selebihnya menjadi kredit pajak SPT Tahunan
   2. Agensi iklan: kampanye per klien dengan peran agen atau prinsipal (PSAK 72): agen — biaya media adalah dana talangan
      yang ditagihkan kembali tanpa diakui pendapatan, pendapatan hanya fee agensi; prinsipal — penempatan media diakui
      bruto sebagai pendapatan & HPP. PPh 23 2% atas fee (di luar pembayaran ke media), profitabilitas per kampanye/klien
   ========================================================= */
Object.assign(IND_MODS, {
  ol22: ['PPh 22 pedagang online', 'Rekonsiliasi pungutan PPh 22 0,5% oleh marketplace (PMK 37/2025) terhadap omzet per toko, surat pernyataan omzet ≤ Rp 500 juta, kredit ke PPh final UMKM.', '#/pph22-online'],
  agency: ['Agensi iklan', 'Kampanye per klien, agen vs prinsipal (PSAK 72), biaya media ditagihkan kembali, fee agensi, PPh 23, profitabilitas kampanye.', '#/agency'],
});
Object.assign(IND_ACCTS, {
  ol22: [['1-1203', 'PPh 22 Dibayar di Muka — Dipungut Marketplace', 'oca', 'ol22_pre']],
  agency: [['1-1204', 'Biaya Media Ditagihkan Kembali (Talangan Klien)', 'oca', 'ag_wip'], ['4-4634', 'Pendapatan Fee Agensi', 'income', 'ag_fee'], ['4-4635', 'Pendapatan Penempatan Media', 'income', 'ag_media_rev'], ['5-5198', 'Beban Penempatan Media', 'cogs', 'ag_media_cost']],
});
const evA = k => sysAcct(k)?.id || '';

/* ---------- 1) PPh 22 PMSE ---------- */
const OL_DEF = { rate: 0.5, exempt: {} };
const olCfg = () => ({ ...OL_DEF, ...(DB.company.ol22 || {}) });
const olChannels = () => Object.keys(MP_CHANNELS).filter(ch => mpAcct(ch) || DB.salesReceipts.some(d => d.mpChannel === ch) || DB.invoices.some(d => d.mpChannel === ch));
/* Peredaran bruto per marketplace per bulan = DPP dokumen penjualan marketplace (di luar PPN) */
function olOmzet(ch, period) { const s = period + '-01', e = monthEnd(s); return round2(sum([...DB.salesReceipts, ...DB.invoices].filter(d => d.mpChannel === ch && d.date >= s && d.date <= e), d => salesTotals(d).dpp * (num(d.fxRate) || 1))); }
const olWithheld = (ch, period) => round2(sum(DB.journals.filter(j => j.ol22Ch === ch && j.ol22Period === period), j => num(j.ol22Amt)));
const olCredited = period => round2(sum(DB.journals.filter(j => j.ol22Credit === period), j => num(j.ol22Amt)));
function olRow(ch, period, cfg = olCfg()) {
  const omzet = olOmzet(ch, period), exempt = !!cfg.exempt[period.slice(0, 4)], expected = exempt ? 0 : Math.round(omzet * num(cfg.rate) / 100), wh = olWithheld(ch, period);
  return { ch, period, omzet, exempt, expected, wh, diff: round2(wh - expected) };
}
function olRecordOps(ch, period, { date, amount, ref }, alloc = numberAllocator()) {
  amount = round2(num(amount)); if (!(amount > 0)) throw new Error('Isi jumlah PPh 22 yang dipungut');
  const acct = mpAcct(ch); if (!acct) throw new Error(`Akun saldo ${MP_CHANNELS[ch]} belum ada — impor pesanan marketplace dahulu`);
  if (DB.journals.some(j => j.ol22Ch === ch && j.ol22Period === period && ref && j.ol22Ref === ref)) throw new Error(`Bukti pungut ${ref} sudah dicatat`);
  return [{ coll: 'journals', data: { id: uid(), number: alloc('journal'), date, memo: `PPh 22 dipungut ${MP_CHANNELS[ch]} masa ${periodName(period)}${ref ? ' · ' + ref : ''}`, ol22Ch: ch, ol22Period: period, ol22Amt: amount, ol22Ref: ref || '', created: new Date().toISOString(),
    lines: [{ acct: evA('ol22_pre'), debit: amount, credit: 0, desc: `PPh 22 PMSE ${period}` }, { acct: acct.id, debit: 0, credit: amount, desc: 'Dipotong dari saldo penjual' }] } }];
}
/* Wajib pajak PPh final UMKM: pungutan PPh 22 bersifat final & mengurangi PPh final 0,5% bulan yang sama */
function olCreditOps(period, date, alloc = numberAllocator()) {
  if (!umkmCfg().enabled) throw new Error('Perusahaan tidak memakai PPh final UMKM — PPh 22 dikreditkan di SPT Tahunan');
  const wh = round2(sum(olChannels(), ch => olWithheld(ch, period)) - olCredited(period)), due = round2(umkmTax(period) - umkmPaid(period)), amt = Math.min(wh, Math.max(0, due));
  if (!(amt > 0)) throw new Error(wh > 0 ? 'PPh final UMKM masa ini sudah lunas / nihil' : 'Tidak ada PPh 22 yang belum dikreditkan');
  const ops = []; let ex = umkmExpenseAcct();
  if (!ex) { ex = { id: uid(), name: 'Beban PPh Final UMKM', type: 'oe', code: '', active: true, umkmTax: true }; ops.push({ coll: 'accounts', data: ex }); }
  ops.push({ coll: 'journals', data: { id: uid(), number: alloc('journal'), date, memo: `Kredit PPh 22 marketplace ke PPh final UMKM ${periodName(period)}`, umkmPeriod: period, ol22Credit: period, ol22Amt: amt, created: new Date().toISOString(),
    lines: [{ acct: ex.id, debit: amt, credit: 0, desc: 'PPh final 0,5% dilunasi lewat pungutan PPh 22' }, { acct: evA('ol22_pre'), debit: 0, credit: amt }] } });
  return ops;
}
function olYear(year, cfg = olCfg()) {
  const chs = olChannels(), rows = [];
  for (let m = 1; m <= 12; m++) { const p = `${year}-${String(m).padStart(2, '0')}`; for (const ch of chs) { const r = olRow(ch, p, cfg); if (r.omzet || r.wh) rows.push(r); } }
  return rows;
}
function pageOl22(params) {
  const head = pageHead('PPh 22 Pedagang Online', '', 'Sejak PMK 37/2025 marketplace memungut PPh 22 sebesar 0,5% dari peredaran bruto pedagang (di luar PPN). Cocokkan pungutan pada bukti pungut dengan omzet yang tercatat, lalu kreditkan.') + indTabs('#/pph22-online');
  if (!indOn('ol22')) return head + indGate('ol22');
  const cfg = olCfg(), year = +(params.y || todayISO().slice(0, 4)), rows = olYear(year, cfg), w = can('write'), umkm = umkmCfg().enabled, ex = !!cfg.exempt[year];
  const tot = k => round2(sum(rows, r => r[k])), cred = round2(sum([...Array(12)].map((_, i) => `${year}-${String(i + 1).padStart(2, '0')}`), p => olCredited(p)));
  const months = [...new Set(rows.map(r => r.period))];
  return head + `<div class="filters" data-filters><select class="input" name="y">${[2, 1, 0].map(i => +todayISO().slice(0, 4) - i).map(y => `<option ${y === year ? 'selected' : ''}>${y}</option>`).join('')}</select>${w ? `<button class="btn primary" data-ol-rec>${icon('plus', 16)} Catat bukti pungut</button>` : ''}${can('admin') ? `<button class="btn" data-ol-ex="${year}">${ex ? 'Batalkan' : 'Catat'} surat pernyataan omzet ≤ Rp 500 juta ${year}</button>` : ''}</div>` +
    `<div class="kpis row"><div class="kpi"><span>Omzet marketplace ${year}</span><b>${money(tot('omzet'))}</b></div><div class="kpi"><span>Seharusnya dipungut</span><b>${money(tot('expected'))}</b><small>${ex ? 'surat pernyataan diserahkan' : cfg.rate + '%'}</small></div><div class="kpi"><span>Dipungut (bukti pungut)</span><b>${money(tot('wh'))}</b></div>
      <div class="kpi ${Math.abs(tot('diff')) >= 1 ? 'warn' : ''}"><span>Selisih</span><b>${money(tot('diff'))}</b></div><div class="kpi"><span>${umkm ? 'Dikreditkan ke PPh final UMKM' : 'Kredit pajak SPT Tahunan'}</span><b>${money(umkm ? cred : tot('wh'))}</b></div></div>` +
    dataTable([{ h: 'Masa', f: r => periodName(r.period) }, { h: 'Marketplace', f: r => MP_CHANNELS[r.ch] }, { h: 'Omzet (DPP)', cls: 'num', f: r => money(r.omzet) }, { h: 'Seharusnya', cls: 'num', f: r => money(r.expected) }, { h: 'Dipungut', cls: 'num', f: r => money(r.wh) },
      { h: 'Selisih', cls: 'num', f: r => Math.abs(r.diff) >= 1 ? `<span class="neg">${money(r.diff)}</span>` : '<span class="pill st-paid">Cocok</span>' }, { h: '', cls: 'right', f: r => w ? `<button class="btn sm" data-ol-rec="${r.ch}|${r.period}">Catat</button>` : '' }], rows, { empty: 'Belum ada penjualan marketplace. Impor pesanan lewat Penjualan → Marketplace.' }) +
    (umkm ? `<h3 class="section-title">Kredit ke PPh final UMKM</h3>` + dataTable([{ h: 'Masa', f: p => periodName(p) }, { h: 'PPh final 0,5%', cls: 'num', f: p => money(umkmTax(p)) }, { h: 'Sudah disetor/dikreditkan', cls: 'num', f: p => money(umkmPaid(p)) }, { h: 'PPh 22 belum dikreditkan', cls: 'num', f: p => money(round2(sum(olChannels(), ch => olWithheld(ch, p)) - olCredited(p))) },
      { h: '', cls: 'right', f: p => w && umkmTax(p) - umkmPaid(p) > 0.5 && sum(olChannels(), ch => olWithheld(ch, p)) - olCredited(p) > 0.5 ? `<button class="btn sm" data-ol-cr="${p}">Kreditkan</button>` : '' }], months) : '') +
    `<p class="muted small">Omzet dihitung dari DPP kuitansi/faktur hasil impor marketplace. ${umkm ? 'Perusahaan memakai PPh final UMKM: pungutan PPh 22 bersifat final dan mengurangi PPh final 0,5% masa yang sama; kelebihannya tetap sebagai pajak dibayar di muka.' : 'Pungutan PPh 22 merupakan kredit pajak (dibayar di muka) di SPT Tahunan PPh.'} Pedagang dengan omzet setahun ≤ Rp 500 juta dapat menyampaikan surat pernyataan ke marketplace agar tidak dipungut.</p>`;
}

/* ---------- 2) Agensi iklan ---------- */
const AG_ROLE = { agent: 'Agen (fee bersih)', principal: 'Prinsipal (bruto)' };
const agBills = c => DB.bills.filter(b => b.agCampaignId === c.id);
const agInvs = c => DB.invoices.filter(i => i.agCampaignId === c.id);
const agBilledIds = c => new Set(agInvs(c).flatMap(i => i.agBills || []));
const agMediaAmt = b => round2(sum(b.lines || [], l => num(l.qty) * num(l.rate)));
function agMediaOps(c, { vendorId, date, amount, desc, taxRate = 0, refNo = '' }, alloc = numberAllocator()) {
  if (!vendorId || !(num(amount) > 0)) throw new Error('Isi media/vendor dan jumlah');
  return [{ coll: 'bills', data: { id: uid(), number: refNo || `${c.number}/M${agBills(c).length + 1}`, date, dueDate: addDays(date, 30), vendorId, refNo, taxRate, currency: HOME_CUR, fxRate: 1, agCampaignId: c.id, memo: `${c.number} · ${c.name}`, created: new Date().toISOString(),
    lines: [{ itemId: '', acct: evA(c.role === 'agent' ? 'ag_wip' : 'ag_media_cost'), desc: desc || 'Penempatan media', qty: 1, rate: round2(num(amount)), taxable: taxRate > 0 }] } }];
}
/* Tagihan klien: biaya media yang belum ditagih + fee agensi % dari media (dan fee tetap) */
function agInvoiceOps(c, { date, billIds, fixedFee = 0, taxRate = num(DB.company.taxRate) }, alloc = numberAllocator()) {
  const done = agBilledIds(c), B = agBills(c).filter(b => billIds.includes(b.id) && !done.has(b.id)), media = round2(sum(B, agMediaAmt)), fee = round2(Math.round(media * num(c.feePct) / 100) + num(fixedFee));
  if (!(media + fee > 0)) throw new Error('Tidak ada biaya media atau fee untuk ditagih');
  const agent = c.role === 'agent', lines = [...B.map(b => ({ itemId: '', desc: `${agent ? 'Reimbursement media' : 'Penempatan media'}: ${b.lines[0]?.desc || ''} (${partyName('vendors', b.vendorId)})`, qty: 1, rate: agMediaAmt(b), taxable: !agent && taxRate > 0, incAcct: evA(agent ? 'ag_wip' : 'ag_media_rev') })),
    ...(fee ? [{ itemId: '', desc: `Fee agensi${num(c.feePct) ? ` ${c.feePct}%` : ''} — ${c.name}`, qty: 1, rate: fee, taxable: taxRate > 0, incAcct: evA('ag_fee') }] : [])];
  return [{ coll: 'invoices', data: ind3Inv(c.customerId, date, lines, { taxRate, agCampaignId: c.id, agBills: B.map(b => b.id), agPph23: Math.round(fee * 0.02), memo: `${c.number} · ${c.name} · PPh 23 2% atas fee ${money(Math.round(fee * 0.02))} (tidak termasuk pembayaran ke media)` }, alloc) }];
}
function agCalc(c) {
  const inv = agInvs(c), done = agBilledIds(c), line = k => round2(sum(inv, i => sum((i.lines || []).filter(l => l.incAcct === evA(k)), l => num(l.qty) * num(l.rate))));
  const media = round2(sum(agBills(c), agMediaAmt)), unbilled = round2(sum(agBills(c).filter(b => !done.has(b.id)), agMediaAmt)), fee = line('ag_fee'), mrev = line('ag_media_rev'), passBilled = line('ag_wip');
  const agent = c.role === 'agent', rev = round2(fee + mrev), cost = agent ? 0 : media, margin = round2(rev - cost), billings = round2(fee + mrev + passBilled);
  return { media, unbilled, fee, rev, cost, margin, marginPct: rev ? Math.round(margin / rev * 1000) / 10 : 0, billings, takeRate: billings ? Math.round(fee / billings * 1000) / 10 : 0, budgetUse: num(c.budget) ? Math.round(media / num(c.budget) * 1000) / 10 : 0, pph23: round2(sum(inv, i => num(i.agPph23))) };
}
function pageAgency(params) {
  const head = pageHead('Agensi Iklan', '', 'Kampanye per klien. Peran agen: biaya media hanya dititipkan & ditagihkan kembali, pendapatan = fee. Peran prinsipal (agensi mengendalikan & menanggung risiko media): penempatan media diakui bruto sebagai pendapatan dan HPP (PSAK 72).') + indTabs('#/agency');
  if (!indOn('agency')) return head + indGate('agency');
  const w = can('write'), C = DB.agCampaigns.slice().sort((a, b) => b.start.localeCompare(a.start)), K = C.map(c => ({ c, ...agCalc(c) }));
  const top = head + `<div class="filters">${w ? `<button class="btn primary" data-adv-new>${icon('plus', 16)} Kampanye</button>` : ''}<a class="btn ${params.v === 'client' ? '' : 'ghost'}" href="#/agency?v=client">Per klien</a><a class="btn ${params.v === 'client' ? 'ghost' : ''}" href="#/agency">Per kampanye</a></div>` +
    `<div class="kpis row"><div class="kpi"><span>Total tagihan (billings)</span><b>${money(sum(K, k => k.billings))}</b></div><div class="kpi"><span>Pendapatan diakui</span><b>${money(sum(K, k => k.rev))}</b></div><div class="kpi"><span>Laba kotor</span><b>${money(sum(K, k => k.margin))}</b></div>
      <div class="kpi ${sum(K, k => k.unbilled) > 0 ? 'warn' : ''}"><span>Media belum ditagih</span><b>${money(sum(K, k => k.unbilled))}</b></div><div class="kpi"><span>Talangan media (neraca)</span><b>${money(acctBalance(evA('ag_wip')))}</b></div></div>`;
  if (params.v === 'client') { const by = {}; for (const k of K) { const x = by[k.c.customerId] ||= { id: k.c.customerId, n: 0, billings: 0, rev: 0, margin: 0, unbilled: 0, pph23: 0 }; x.n++; for (const f of ['billings', 'rev', 'margin', 'unbilled', 'pph23']) x[f] = round2(x[f] + k[f]); }
    return top + dataTable([{ h: 'Klien', f: x => esc(partyName('customers', x.id)) }, { h: 'Kampanye', cls: 'num', f: x => x.n }, { h: 'Billings', cls: 'num', f: x => money(x.billings) }, { h: 'Pendapatan', cls: 'num', f: x => money(x.rev) }, { h: 'Laba kotor', cls: 'num', f: x => money(x.margin) }, { h: 'Belum ditagih', cls: 'num', f: x => money(x.unbilled) }, { h: 'PPh 23 dipotong klien', cls: 'num', f: x => money(x.pph23) }],
      Object.values(by).sort((a, b) => b.margin - a.margin), { empty: 'Belum ada kampanye.' }); }
  return top + dataTable([{ h: 'Kampanye', f: k => `<b>${esc(k.c.number)}</b> ${esc(k.c.name)}<div class="muted small">${AG_ROLE[k.c.role]} · fee ${k.c.feePct}%${num(k.c.budget) ? ` · anggaran ${money(k.c.budget)} (${k.budgetUse}%)` : ''}</div>` }, { h: 'Klien', f: k => esc(partyName('customers', k.c.customerId)) },
    { h: 'Biaya media', cls: 'num', f: k => money(k.media) + (k.unbilled ? `<div class="small neg">belum ditagih ${money(k.unbilled)}</div>` : '') }, { h: 'Billings', cls: 'num', f: k => money(k.billings) }, { h: 'Pendapatan', cls: 'num', f: k => money(k.rev) }, { h: 'Laba kotor', cls: 'num', f: k => `${money(k.margin)}<div class="muted small">${k.marginPct}%</div>` },
    { h: '', cls: 'right', f: k => w ? `<button class="btn sm" data-adv-media="${k.c.id}">Biaya media</button> <button class="btn sm" data-adv-inv="${k.c.id}">Tagih klien</button>` : '' }], K.map(k => ({ ...k, id: k.c.id })), { empty: 'Belum ada kampanye.' }) +
    `<p class="muted small">PPh 23 2% dipotong klien atas fee agensi saja — pembayaran ke media yang dilakukan melalui agensi tidak termasuk jumlah bruto. Biaya media peran agen tercatat di akun talangan dan nol kembali saat ditagihkan.</p>`;
}
CLICK_EXT.push(
  ['[data-ol-rec]', (x, e, { W }) => W(() => { const [ch0, p0] = (x.dataset.olRec || '').split('|'), chs = olChannels(), d = todayISO(), p = p0 || addMonthsKeep(d, -1).slice(0, 7), r = ch0 ? olRow(ch0, p) : null;
    const m = openModal({ title: 'Bukti pungut PPh 22 marketplace', body: `<form data-olf class="grid g3" onsubmit="return false">${field('Marketplace', `<select class="input" name="ch">${(chs.length ? chs : Object.keys(MP_CHANNELS)).map(k => `<option value="${k}" ${k === ch0 ? 'selected' : ''}>${MP_CHANNELS[k]}</option>`).join('')}</select>`)}${field('Masa (YYYY-MM)', `<input class="input" name="period" value="${p}">`)}${field('Tanggal', `<input class="input" type="date" name="date" value="${d}">`)}${field('PPh 22 dipungut', `<input class="input num" type="number" name="amount" value="${r ? Math.max(0, r.expected - r.wh) || '' : ''}">`)}${field('No. bukti pungut', '<input class="input" name="ref">', 'span2')}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Catat</button>' });
    $('[data-ok]', m.el).onclick = async () => { const f = $('[data-olf]', m.el); if (!/^\d{4}-\d{2}$/.test(f.period.value.trim())) return toast('Masa YYYY-MM', 'err');
      try { const ops = olRecordOps(f.ch.value, f.period.value.trim(), { date: f.date.value, amount: f.amount.value, ref: f.ref.value.trim() }); if (!await closeGuard([f.date.value])) return; await commitBatch(ops, 'PPh 22 PMSE'); m.close(); toast('Pungutan PPh 22 dicatat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
  ['[data-ol-cr]', (x, e, { W }) => W(async () => { const d = todayISO(); try { const ops = olCreditOps(x.dataset.olCr, d); if (!await closeGuard([d])) return; await commitBatch(ops, 'Kredit PPh 22'); toast(`PPh 22 ${money(ops.at(-1).data.ol22Amt)} dikreditkan ke PPh final UMKM`); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-ol-ex]', (x, e, { A }) => A(async () => { const y = x.dataset.olEx, c = olCfg(), ex = { ...c.exempt }; if (ex[y]) delete ex[y]; else ex[y] = todayISO(); await saveCompany({ ...DB.company, ol22: { ...c, exempt: ex } }); toast('Disimpan'); refresh(); })],
  ['[data-adv-new]', (x, e, { W }) => W(() => { const d = todayISO();
    const m = openModal({ title: 'Kampanye baru', body: `<form data-advf class="grid g3" onsubmit="return false">${field('Klien *', `<select class="input" name="customerId">${options(DB.customers.filter(c => c.active !== false), '', { blank: 'Pilih klien' })}</select>`)}${field('Nama kampanye *', '<input class="input" name="name">', 'span2')}${field('Mulai', `<input class="input" type="date" name="start" value="${d}">`)}${field('Peran', `<select class="input" name="role">${Object.entries(AG_ROLE).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${field('Fee agensi (% media)', '<input class="input num" type="number" step="0.01" name="feePct" value="15">')}${field('Anggaran media', '<input class="input num" type="number" name="budget">')}</form>
      <p class="muted small">Pilih <b>prinsipal</b> bila agensi membeli media atas namanya sendiri, menanggung risiko tidak tertagih/pembatalan, dan bebas menentukan harga ke klien. Selain itu <b>agen</b>.</p>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
    $('[data-ok]', m.el).onclick = async () => { const f = $('[data-advf]', m.el); if (!f.customerId.value || !f.name.value.trim()) return toast('Isi klien dan nama', 'err');
      const c = { id: uid(), number: `CMP-${String(DB.agCampaigns.length + 1).padStart(4, '0')}`, customerId: f.customerId.value, name: f.name.value.trim(), start: f.start.value, role: f.role.value, feePct: num(f.feePct.value), budget: num(f.budget.value), created: new Date().toISOString() };
      try { await commitBatch([{ coll: 'agCampaigns', data: c }], 'Kampanye'); m.close(); toast('Kampanye ' + c.number + ' dibuat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
  ['[data-adv-media]', (x, e, { W }) => W(() => { const c = byId('agCampaigns', x.dataset.advMedia), d = todayISO();
    const m = openModal({ title: `Biaya media — ${c.name}`, body: `<form data-advm class="grid g3" onsubmit="return false">${field('Media / vendor *', `<select class="input" name="vendorId">${options(DB.vendors.filter(v => v.active !== false), '', { blank: 'Pilih media' })}</select>`)}${field('Tanggal tagihan', `<input class="input" type="date" name="date" value="${d}">`)}${field('No. tagihan media', '<input class="input" name="refNo">')}${field('Uraian', '<input class="input" name="desc" placeholder="Spot TV 30 detik / iklan digital">', 'span2')}${field('Jumlah (DPP) *', '<input class="input num" type="number" name="amount">')}${field('PPN masukan (%)', `<input class="input num" type="number" name="taxRate" value="${num(DB.company.taxRate)}">`)}</form>
      <p class="muted small">Dicatat sebagai tagihan pemasok ke akun ${c.role === 'agent' ? '<b>Biaya Media Ditagihkan Kembali</b> (talangan, bukan beban)' : '<b>Beban Penempatan Media</b> (HPP)'}.</p>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
    $('[data-ok]', m.el).onclick = async () => { const f = $('[data-advm]', m.el);
      try { const ops = agMediaOps(c, { vendorId: f.vendorId.value, date: f.date.value, amount: f.amount.value, desc: f.desc.value.trim(), taxRate: num(f.taxRate.value), refNo: f.refNo.value.trim() }); if (!await closeGuard([f.date.value])) return; await commitBatch(ops, 'Biaya media'); m.close(); toast('Tagihan media dicatat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
  ['[data-adv-inv]', (x, e, { W }) => W(() => { const c = byId('agCampaigns', x.dataset.advInv), d = todayISO(), done = agBilledIds(c), B = agBills(c).filter(b => !done.has(b.id));
    const m = openModal({ title: `Tagih klien — ${c.name}`, body: `<form data-advi class="grid g3" onsubmit="return false">${field('Tanggal faktur', `<input class="input" type="date" name="date" value="${d}">`)}${field('Fee tetap tambahan', '<input class="input num" type="number" name="fixedFee">')}${field('PPN (%)', `<input class="input num" type="number" name="taxRate" value="${num(DB.company.taxRate)}">`)}</form>
      ${B.length ? dataTable([{ h: '', f: b => `<input type="checkbox" data-adv-b="${b.id}" checked>` }, { h: 'Media', f: b => esc(partyName('vendors', b.vendorId)) }, { h: 'Uraian', f: b => esc(b.lines[0]?.desc || '') }, { h: 'Tanggal', f: b => fmtDate(b.date) }, { h: 'Jumlah', cls: 'num', f: b => money(agMediaAmt(b)) }], B) : '<p class="muted">Tidak ada biaya media yang belum ditagih.</p>'}
      <p class="small" data-adv-prev></p>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Buat faktur</button>' });
    const val = () => { const f = $('[data-advi]', m.el); return { date: f.date.value, fixedFee: num(f.fixedFee.value), taxRate: num(f.taxRate.value), billIds: $$('[data-adv-b]', m.el).filter(i => i.checked).map(i => i.dataset.advB) }; };
    const prev = () => { try { const i = agInvoiceOps(c, val())[0].data, t = salesTotals(i); $('[data-adv-prev]', m.el).textContent = `Faktur ${money(t.total)} (DPP ${money(t.dpp)}, PPN ${money(t.tax)}) · PPh 23 oleh klien ${money(i.agPph23)}`; } catch (err) { $('[data-adv-prev]', m.el).textContent = errMsg(err); } };
    m.el.addEventListener('input', prev); m.el.addEventListener('change', prev); prev();
    $('[data-ok]', m.el).onclick = async () => { try { const v = val(), ops = agInvoiceOps(c, v); if (!await closeGuard([v.date])) return; await commitBatch(ops, 'Tagihan kampanye'); m.close(); toast('Faktur ' + ops[0].data.number + ' dibuat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
);
