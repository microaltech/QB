'use strict';
/* =========================================================
   Batch AX — Keputusan investasi: usulan belanja modal (NPV, IRR, payback, PI) dengan persetujuan bertingkat
   dan pemantauan realisasi; analisis titik impas & margin kontribusi dengan simulasi
   ========================================================= */
ACCT_TABS.push(['#/capex', 'Belanja modal'], ['#/breakeven', 'Titik impas']);
const capexCfg = () => ({ wacc: 12, taxRate: 22, twoLevelAbove: 100000000, hurdle: 0, ...(DB.company.capex || {}) });

/* ---------------------------------------------------------
   1. Fungsi keuangan
   --------------------------------------------------------- */
const npvOf = (rate, cfs) => sum(cfs.map((c, t) => c / Math.pow(1 + rate / 100, t)), x => x);
/* IRR: bisection pada rentang -99%..1000%; null bila tidak ada perubahan tanda */
function irrOf(cfs) {
  if (!cfs.some(c => c < 0) || !cfs.some(c => c > 0)) return null;
  let lo = -99, hi = 1000, flo = npvOf(lo, cfs), fhi = npvOf(hi, cfs);
  if (flo * fhi > 0) return null;
  for (let i = 0; i < 200; i++) { const mid = (lo + hi) / 2, f = npvOf(mid, cfs); if (Math.abs(f) < 1e-6) return mid; if (f * flo < 0) { hi = mid; fhi = f; } else { lo = mid; flo = f; } }
  return (lo + hi) / 2;
}
/* Payback dalam tahun (interpolasi linear); discounted bila rate diisi */
function paybackOf(cfs, rate = null) {
  let cum = 0;
  for (let t = 0; t < cfs.length; t++) { const c = rate == null ? cfs[t] : cfs[t] / Math.pow(1 + rate / 100, t), prev = cum; cum += c; if (t > 0 && prev < 0 && cum >= 0) return t - 1 + (-prev / c); }
  return null;
}
/* Arus kas setelah pajak per tahun: (penerimaan − pengeluaran tunai) × (1 − t) + penghematan pajak penyusutan; tahun terakhir + nilai sisa */
function capexFlows(r, cfg = capexCfg()) {
  const n = Math.max(1, Math.round(num(r.life) || 1)), inv = num(r.amount), dep = (inv - num(r.salvage)) / n, t = num(r.taxRate ?? cfg.taxRate) / 100, g = num(r.growth) / 100, rows = [];
  for (let y = 1; y <= n; y++) {
    const row = (r.flows || [])[y - 1], inflow = row ? num(row.inflow) : num(r.inflow) * Math.pow(1 + g, y - 1), outflow = row ? num(row.outflow) : num(r.outflow) * Math.pow(1 + g, y - 1);
    const ebitda = inflow - outflow, tax = (ebitda - dep) * t, cf = ebitda - tax + (y === n ? num(r.salvage) : 0);
    rows.push({ y, inflow: Math.round(inflow), outflow: Math.round(outflow), dep: Math.round(dep), tax: Math.round(tax), cf: Math.round(cf) });
  }
  return { rows, cfs: [-inv, ...rows.map(x => x.cf)] };
}
function capexEval(r, cfg = capexCfg()) {
  const { rows, cfs } = capexFlows(r, cfg), rate = num(r.rate ?? cfg.wacc), npv = Math.round(npvOf(rate, cfs)), irr = irrOf(cfs), pv = npvOf(rate, [0, ...cfs.slice(1)]);
  return { rows, cfs, rate, npv, irr: irr == null ? null : Math.round(irr * 100) / 100, payback: paybackOf(cfs), dpayback: paybackOf(cfs, rate), pi: num(r.amount) ? Math.round(pv / num(r.amount) * 100) / 100 : null, ok: npv >= 0 && (irr == null || irr >= rate + num(cfg.hurdle)) };
}
const capexNeed = r => num(r.amount) > num(capexCfg().twoLevelAbove) ? 2 : 1;
const capexSpent = r => r.projectId ? round2(sum(ledger().filter(x => x.proj === r.projectId && ['fa', 'oa', 'expense', 'cogs', 'oe'].includes(getAcct(x.acct)?.type)), x => x.dr - x.cr)) : 0;
const CX_ST = { draft: 'Draf', submitted: 'Menunggu persetujuan', approved: 'Disetujui', rejected: 'Ditolak', closed: 'Selesai' };
/* Persetujuan: setiap penyetuju (admin) berbeda menambah satu level; status "disetujui" bila jumlah level terpenuhi */
function capexApprove(r, { byId, by, note = '', at = new Date().toISOString() }) {
  if (r.status !== 'submitted') throw new Error('Usulan tidak sedang menunggu persetujuan');
  if ((r.approvals || []).some(a => a.byId === byId)) throw new Error('Anda sudah menyetujui usulan ini');
  if (r.requesterId && r.requesterId === byId && capexNeed(r) > 1) throw new Error('Pengusul tidak dapat menyetujui usulannya sendiri');
  const approvals = [...(r.approvals || []), { byId, by, note, at }];
  return { ...r, approvals, status: approvals.length >= capexNeed(r) ? 'approved' : 'submitted', ...(approvals.length >= capexNeed(r) ? { approvedAt: at.slice(0, 10) } : {}) };
}

/* ---------------------------------------------------------
   2. Halaman usulan belanja modal
   --------------------------------------------------------- */
const pctTxt = v => v == null ? '—' : (Math.round(v * 10) / 10).toLocaleString('id-ID') + '%';
const yrTxt = v => v == null ? 'tidak kembali' : (Math.round(v * 10) / 10).toLocaleString('id-ID') + ' th';
function pageCapex(params) {
  const w = can('write'), st = params.st || 'open', cfg = capexCfg(), me = apMe();
  const L = DB.capexRequests.filter(r => st === 'all' || (st === 'open' ? ['draft', 'submitted', 'approved'].includes(r.status) : r.status === st)).sort((a, b) => b.date.localeCompare(a.date));
  const appr = DB.capexRequests.filter(r => r.status === 'approved');
  const head = pageHead('Usulan Belanja Modal', `${w ? `<button class="btn primary" data-cx>${icon('plus', 16)} Usulan baru</button>` : ''}${can('admin') ? `<button class="btn" data-cx-cfg>${icon('gear', 16)} Asumsi &amp; batas persetujuan</button>` : ''}`, 'Nilai kelayakan investasi sebelum membeli aset: NPV, IRR, payback, dan indeks profitabilitas dari arus kas setelah pajak; persetujuan bertingkat sesuai nilai; lalu pantau realisasi belanja terhadap anggaran yang disetujui.') + tabs(ACCT_TABS, '#/capex') +
    `<nav class="seg">${[['open', 'Berjalan'], ['closed', 'Selesai'], ['rejected', 'Ditolak'], ['all', 'Semua']].map(([k, l]) => `<a href="#/capex?st=${k}" class="${st === k ? 'active' : ''}">${l}</a>`).join('')}</nav>` +
    `<div class="kpis row"><div class="kpi"><span>Menunggu persetujuan</span><b>${DB.capexRequests.filter(r => r.status === 'submitted').length}</b><small>${money(sum(DB.capexRequests.filter(r => r.status === 'submitted'), r => num(r.amount)))}</small></div><div class="kpi"><span>Anggaran disetujui berjalan</span><b>${money(sum(appr, r => num(r.amount)))}</b></div><div class="kpi"><span>Realisasi</span><b>${money(sum(appr, capexSpent))}</b></div><div class="kpi"><span>Tingkat diskonto (WACC)</span><b>${cfg.wacc}%</b><small>pajak ${cfg.taxRate}%</small></div></div>`;
  return head + dataTable([{ h: 'Usulan', f: r => `<a href="#" data-cx="${r.id}"><b>${esc(r.number)}</b> ${esc(r.title)}</a><div class="muted small">${esc(r.category || '')}${r.requester ? ' · ' + esc(r.requester) : ''} · ${fmtDate(r.date)}</div>` }, { h: 'Investasi', cls: 'num', f: r => money(r.amount) },
    { h: 'NPV', cls: 'num', f: r => { const e = capexEval(r); return `<span class="${e.npv < 0 ? 'neg' : ''}">${money(e.npv)}</span>`; } }, { h: 'IRR', cls: 'num', f: r => pctTxt(capexEval(r).irr) }, { h: 'Payback', cls: 'num', f: r => yrTxt(capexEval(r).payback) }, { h: 'PI', cls: 'num', f: r => capexEval(r).pi ?? '—' },
    { h: 'Status', f: r => `<span class="pill ${r.status === 'approved' ? 'st-paid' : r.status === 'rejected' ? 'st-overdue' : ''}">${CX_ST[r.status]}</span>${r.status === 'submitted' ? `<div class="muted small">${(r.approvals || []).length}/${capexNeed(r)} persetujuan</div>` : ''}${['approved', 'closed'].includes(r.status) ? `<div class="small">realisasi ${money(capexSpent(r))} (${num(r.amount) ? Math.round(capexSpent(r) / num(r.amount) * 100) : 0}%)</div><div class="ag-bar"><i style="width:${Math.min(100, num(r.amount) ? capexSpent(r) / num(r.amount) * 100 : 0)}%"></i></div>` : ''}` },
    { h: '', f: r => r.status === 'draft' && w ? `<button class="btn sm primary" data-cx-sub="${r.id}">Ajukan</button>` : r.status === 'submitted' && can('admin') && !(r.approvals || []).some(a => a.byId === me) ? `<button class="btn sm primary" data-cx-ok="${r.id}">Setujui</button> <button class="btn sm" data-cx-no="${r.id}">Tolak</button>` : r.status === 'approved' && w ? `<button class="btn sm" data-cx-close="${r.id}">Tutup</button>` : '' }], L, { empty: 'Belum ada usulan.' }) +
    `<p class="muted small">Usulan di atas ${money(cfg.twoLevelAbove)} memerlukan dua penyetuju berbeda. Realisasi dibaca dari transaksi (pembelian aset tetap, tagihan, pengeluaran) yang ditandai proyek usulan, yang dibuat otomatis saat disetujui.</p>`;
}
function openCapex(id) {
  const cfg = capexCfg(), r = id ? structuredClone(byId('capexRequests', id)) : { number: 'CAPEX-' + String(DB.capexRequests.length + 1).padStart(3, '0'), title: '', category: 'Mesin & peralatan', date: todayISO(), requester: API.user?.name || '', requesterId: apMe(), amount: 0, life: 5, salvage: 0, inflow: 0, outflow: 0, growth: 0, rate: cfg.wacc, taxRate: cfg.taxRate, mode: 'simple', flows: [], status: 'draft' };
  const ro = r.status !== 'draft';
  const m = openModal({ title: id ? `${r.number} · ${r.title}` : 'Usulan belanja modal', size: 'xl', body: `<form data-cxf onsubmit="return false"><fieldset style="border:0;padding:0;margin:0;min-width:0" ${ro ? 'disabled' : ''}><div class="grid g4">${field('No.', `<input class="input" name="number" value="${esc(r.number)}">`)}${field('Judul *', `<input class="input" name="title" value="${esc(r.title)}" placeholder="Mesin CNC baru">`)}${field('Kategori', `<select class="input" name="category">${['Mesin & peralatan', 'Kendaraan', 'Bangunan & renovasi', 'Teknologi informasi', 'Pembukaan cabang', 'Lainnya'].map(c => `<option ${c === r.category ? 'selected' : ''}>${c}</option>`).join('')}</select>`)}${field('Lokasi', `<select class="input" name="locationId">${options(DB.classes.filter(c => c.kind === 'location'), r.locationId || '', { blank: '—' })}</select>`)}
    ${field('Nilai investasi *', `<input class="input num" type="number" name="amount" value="${num(r.amount) || ''}">`)}${field('Umur ekonomis (tahun)', `<input class="input num" type="number" name="life" value="${r.life}">`)}${field('Nilai sisa', `<input class="input num" type="number" name="salvage" value="${num(r.salvage) || ''}">`)}${field('Tingkat diskonto (%)', `<input class="input num" type="number" step="any" name="rate" value="${r.rate}">`)}
    ${field('Tambahan penerimaan / penghematan per tahun', `<input class="input num" type="number" name="inflow" value="${num(r.inflow) || ''}">`)}${field('Tambahan biaya tunai per tahun', `<input class="input num" type="number" name="outflow" value="${num(r.outflow) || ''}">`)}${field('Pertumbuhan per tahun (%)', `<input class="input num" type="number" step="any" name="growth" value="${num(r.growth) || ''}">`)}${field('Tarif pajak (%)', `<input class="input num" type="number" step="any" name="taxRate" value="${r.taxRate ?? cfg.taxRate}">`)}</div>
    ${field('Alasan & manfaat', `<textarea class="input" name="reason" rows="2">${esc(r.reason || '')}</textarea>`)}</fieldset>
    <label class="check"><input type="checkbox" data-cx-manual ${r.flows?.length ? 'checked' : ''} ${ro ? 'disabled' : ''}> Isi arus kas per tahun secara manual</label><div data-cx-tbl></div><div data-cx-res></div>
    ${(r.approvals || []).length ? `<h4>Persetujuan</h4>${r.approvals.map(a => `<div class="small">✓ ${esc(a.by)} · ${fmtDate(a.at.slice(0, 10))}${a.note ? ' — ' + esc(a.note) : ''}</div>`).join('')}` : ''}${r.rejectReason ? `<p class="neg small">Ditolak: ${esc(r.rejectReason)}</p>` : ''}</form>`,
    footer: `${id && !ro && can('write') ? '<button class="btn danger" data-del>Hapus</button>' : ''}<button class="btn" data-close>Tutup</button>${ro ? '' : '<button class="btn primary" data-ok>Simpan</button>'}` });
  const f = $('[data-cxf]', m.el), manual = $('[data-cx-manual]', f);
  let flows = (r.flows || []).slice();
  const val = () => ({ ...r, number: f.number.value.trim(), title: f.title.value.trim(), category: f.category.value, locationId: f.locationId.value, amount: num(f.amount.value), life: Math.max(1, Math.round(num(f.life.value) || 1)), salvage: num(f.salvage.value), rate: num(f.rate.value), inflow: num(f.inflow.value), outflow: num(f.outflow.value), growth: num(f.growth.value), taxRate: num(f.taxRate.value), reason: f.reason.value.trim(), flows: manual.checked ? flows : [] });
  const draw = () => {
    const x = val(), e = capexEval(x);
    if (manual.checked) { flows = Array.from({ length: x.life }, (_, i) => flows[i] || { inflow: e.rows[i]?.inflow || 0, outflow: e.rows[i]?.outflow || 0 }); }
    $('[data-cx-tbl]', f).innerHTML = `<table class="table compact"><thead><tr><th>Tahun</th><th class="num">Penerimaan</th><th class="num">Biaya tunai</th><th class="num">Penyusutan</th><th class="num">Pajak</th><th class="num">Arus kas bersih</th><th class="num">Kumulatif</th></tr></thead><tbody><tr><td>0</td><td colspan="4" class="muted small">Investasi awal</td><td class="num">${money(-x.amount)}</td><td class="num">${money(-x.amount)}</td></tr>${e.rows.map((y, i) => `<tr><td>${y.y}</td><td class="num">${manual.checked && !ro ? `<input class="input num" type="number" data-fl="${i}|inflow" value="${flows[i]?.inflow ?? y.inflow}" style="width:130px">` : money(y.inflow)}</td><td class="num">${manual.checked && !ro ? `<input class="input num" type="number" data-fl="${i}|outflow" value="${flows[i]?.outflow ?? y.outflow}" style="width:130px">` : money(y.outflow)}</td><td class="num">${money(y.dep)}</td><td class="num">${money(y.tax)}</td><td class="num">${money(y.cf)}</td><td class="num">${money(sum(e.cfs.slice(0, i + 2), c => c))}</td></tr>`).join('')}</tbody></table>`;
    $('[data-cx-res]', f).innerHTML = `<div class="kpis row"><div class="kpi"><span>NPV @ ${e.rate}%</span><b class="${e.npv < 0 ? 'neg' : ''}">${money(e.npv)}</b></div><div class="kpi"><span>IRR</span><b>${pctTxt(e.irr)}</b></div><div class="kpi"><span>Payback / discounted</span><b>${yrTxt(e.payback)}</b><small>${yrTxt(e.dpayback)}</small></div><div class="kpi"><span>Indeks profitabilitas</span><b>${e.pi ?? '—'}</b></div></div><p class="small"><b>${e.ok ? 'Layak' : 'Tidak layak'}</b>: ${e.npv >= 0 ? 'NPV positif' : 'NPV negatif'}${e.irr != null ? `, IRR ${e.irr >= e.rate ? 'di atas' : 'di bawah'} tingkat diskonto` : ''}. ${capexNeed(x) > 1 ? 'Memerlukan 2 penyetuju.' : 'Memerlukan 1 penyetuju.'}</p>`;
  };
  f.addEventListener('input', e => { const fl = e.target.closest('[data-fl]'); if (fl) { const [i, k] = fl.dataset.fl.split('|'); flows[+i] = { ...(flows[+i] || {}), [k]: num(fl.value) }; const keep = document.activeElement?.dataset?.fl; draw(); if (keep) { const el = $(`[data-fl="${keep}"]`, f); if (el) { el.focus(); const v = el.value; el.value = ''; el.value = v; } } return; } draw(); });
  manual.addEventListener('change', () => { if (!manual.checked) flows = []; draw(); }); draw();
  $('[data-del]', m.el)?.addEventListener('click', async () => { if (!confirm('Hapus usulan ini?')) return; try { await commitBatch([{ coll: 'capexRequests', id, delete: true }], 'Hapus usulan'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } });
  $('[data-ok]', m.el)?.addEventListener('click', async () => {
    const x = val(); if (!x.title || !(x.amount > 0)) return toast('Isi judul dan nilai investasi', 'err');
    try { await commitBatch([{ coll: 'capexRequests', data: { ...x, id: id || uid() } }], 'Usulan belanja modal'); m.close(); toast('Disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  });
}
function openCapexCfg() {
  const c = capexCfg();
  const m = openModal({ title: 'Asumsi & batas persetujuan', body: `<form data-cxc onsubmit="return false"><div class="grid g2">${field('Tingkat diskonto / WACC (%)', `<input class="input num" type="number" step="any" name="wacc" value="${c.wacc}">`)}${field('Tarif pajak penghasilan (%)', `<input class="input num" type="number" step="any" name="taxRate" value="${c.taxRate}">`)}${field('Dua penyetuju bila nilai di atas', `<input class="input num" type="number" name="twoLevelAbove" value="${c.twoLevelAbove}">`)}${field('Hurdle tambahan di atas WACC (%)', `<input class="input num" type="number" step="any" name="hurdle" value="${c.hurdle}">`)}</div></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-cxc]', m.el);
  $('[data-ok]', m.el).onclick = async () => { try { await saveCompany({ ...DB.company, capex: { wacc: num(f.wacc.value), taxRate: num(f.taxRate.value), twoLevelAbove: num(f.twoLevelAbove.value), hurdle: num(f.hurdle.value) } }); m.close(); toast('Disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}
async function capexDecide(id, ok) {
  const r = byId('capexRequests', id);
  if (ok) {
    const note = await promptDialog('Catatan persetujuan (opsional):', { title: 'Setujui usulan', okText: 'Setujui' }); if (note === null) return;
    let x; try { x = capexApprove(r, { byId: apMe(), by: API.user?.name || 'Saya', note: String(note).slice(0, 200) }); } catch (e) { return toast(e.message, 'err'); }
    const ops = []; if (x.status === 'approved' && !x.projectId) { const p = { id: uid(), name: `${x.number} ${x.title}`, kind: 'project', active: true }; ops.push({ coll: 'classes', data: p }); x.projectId = p.id; }
    ops.push({ coll: 'capexRequests', data: x });
    try { await commitBatch(ops, 'Persetujuan belanja modal'); toast(x.status === 'approved' ? 'Usulan disetujui; tandai pembelian dengan proyek ' + x.number : 'Persetujuan dicatat, menunggu penyetuju berikutnya'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  } else {
    const why = await promptDialog('Alasan penolakan:', { title: 'Tolak usulan', okText: 'Tolak' }); if (!why) return;
    try { await commitBatch([{ coll: 'capexRequests', data: { ...r, status: 'rejected', rejectReason: String(why).slice(0, 300), rejectedBy: API.user?.name || '' } }], 'Usulan ditolak'); toast('Usulan ditolak'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  }
}

/* ---------------------------------------------------------
   3. Titik impas & margin kontribusi
   --------------------------------------------------------- */
const cvpCfg = () => ({ variable: null, ...(DB.company.cvp || {}) });
/* Akun biaya variabel: bawaan seluruh HPP; dapat diatur (mis. komisi, ongkos kirim, kemasan) */
const cvpVarSet = () => { const v = cvpCfg().variable; return new Set(v || DB.accounts.filter(a => a.type === 'cogs').map(a => a.id)); };
function cvpCalc(from, to, { loc = '' } = {}) {
  const V = cvpVarSet(), L = ledger().filter(x => x.date >= from && x.date <= to && (!loc || x.loc === loc));
  let rev = 0, vc = 0, fc = 0; const byAcct = {};
  for (const x of L) { const a = getAcct(x.acct); if (!a) continue; const cls = ATYPE[a.type]?.cls;
    if (a.type === 'income') rev += x.cr - x.dr; else if (cls === 'expense' && a.type !== 'oe') { const v = x.dr - x.cr; if (V.has(a.id)) vc += v; else fc += v; byAcct[a.id] = (byAcct[a.id] || 0) + v; } }
  rev = round2(rev); vc = round2(vc); fc = round2(fc);
  const cm = round2(rev - vc), cmr = rev ? cm / rev : 0, op = round2(cm - fc), bep = cmr > 0 ? Math.round(fc / cmr) : null;
  return { rev, vc, fc, cm, cmr, op, bep, mos: bep != null && rev ? (rev - bep) / rev : null, dol: op ? cm / op : null, byAcct };
}
/* Simulasi: perubahan harga, volume, biaya variabel per unit, biaya tetap */
function cvpSim(b, { price = 0, volume = 0, vcost = 0, fixed = 0 }) {
  const rev = b.rev * (1 + price / 100) * (1 + volume / 100), vc = b.vc * (1 + vcost / 100) * (1 + volume / 100), fc = b.fc * (1 + fixed / 100), cm = rev - vc, cmr = rev ? cm / rev : 0;
  return { rev: Math.round(rev), vc: Math.round(vc), fc: Math.round(fc), cm: Math.round(cm), cmr, op: Math.round(cm - fc), bep: cmr > 0 ? Math.round(fc / cmr) : null };
}
/* Margin kontribusi per produk dari baris penjualan × HPP satuan (biaya variabel langsung) */
function cvpByItem(from, to) {
  const m = new Map();
  for (const d of [...DB.invoices, ...DB.salesReceipts].filter(d => d.date >= from && d.date <= to)) { const r = fx(d), disc = num(d.discountPct);
    for (const l of d.lines || []) { const it = getItem(l.itemId); if (!it) continue; const o = m.get(it.id) || { itemId: it.id, name: it.name, qty: 0, rev: 0, vc: 0 }; o.qty += num(l.qty); o.rev += lineAmount(l) * (1 - disc / 100) * r; o.vc += num(l.qty) * num(it.cost); m.set(it.id, o); } }
  for (const d of DB.creditMemos.filter(d => d.date >= from && d.date <= to)) for (const l of d.lines || []) { const o = m.get(l.itemId); if (o) { o.qty -= num(l.qty); o.rev -= lineAmount(l) * fx(d); o.vc -= num(l.qty) * num(getItem(l.itemId)?.cost); } }
  return [...m.values()].map(o => ({ ...o, rev: round2(o.rev), vc: round2(o.vc), cm: round2(o.rev - o.vc), cmu: o.qty ? round2((o.rev - o.vc) / o.qty) : 0, cmr: o.rev ? (o.rev - o.vc) / o.rev : 0, price: o.qty ? round2(o.rev / o.qty) : 0 })).sort((a, b) => b.cm - a.cm);
}
function pageBreakeven(params) {
  const Y = todayISO().slice(0, 4), from = params.from || Y + '-01-01', to = params.to || todayISO(), loc = params.loc || '', b = cvpCalc(from, to, { loc }), sim = { price: num(params.sp), volume: num(params.sv), vcost: num(params.sc), fixed: num(params.sf) }, s = cvpSim(b, sim), I = cvpByItem(from, to), locs = DB.classes.filter(c => c.kind === 'location');
  const head = pageHead('Titik Impas &amp; Margin Kontribusi', can('admin') ? `<button class="btn" data-cvp-cfg>${icon('gear', 16)} Klasifikasi biaya</button>` : '', 'Pisahkan biaya variabel dan tetap untuk melihat margin kontribusi, titik impas penjualan, margin keamanan, dan leverage operasi; uji skenario perubahan harga, volume, dan biaya.') + tabs(ACCT_TABS, '#/breakeven');
  const filt = `<form class="filters" data-cvp-f><label>Dari <input class="input" type="date" name="from" value="${from}"></label><label>Sampai <input class="input" type="date" name="to" value="${to}"></label>${locs.length ? `<select class="input" name="loc">${options(locs, loc, { blank: 'Semua lokasi' })}</select>` : ''}<button class="btn">Terapkan</button></form>`;
  const pct = v => v == null ? '—' : (Math.round(v * 1000) / 10).toLocaleString('id-ID') + '%';
  const card = (t, x) => `<div class="card"><h3>${t}</h3><table class="table compact"><tbody><tr><td>Penjualan</td><td class="num">${money(x.rev)}</td></tr><tr><td>Biaya variabel</td><td class="num">${money(x.vc)}</td></tr><tr><td><b>Margin kontribusi</b></td><td class="num"><b>${money(x.cm)}</b> <span class="muted small">${pct(x.cmr)}</span></td></tr><tr><td>Biaya tetap</td><td class="num">${money(x.fc)}</td></tr><tr><td><b>Laba operasi</b></td><td class="num"><b class="${x.op < 0 ? 'neg' : ''}">${money(x.op)}</b></td></tr><tr><td>Titik impas penjualan</td><td class="num">${x.bep == null ? '—' : money(x.bep)}</td></tr></tbody></table></div>`;
  const bar = b.bep && b.rev ? `<div class="card"><div class="small muted">Penjualan terhadap titik impas</div><div class="ag-bar" style="height:14px"><i style="width:${Math.min(100, b.rev / Math.max(b.rev, b.bep) * 100)}%"></i></div><div class="small">${b.rev >= b.bep ? `Di atas titik impas ${money(b.rev - b.bep)} (margin keamanan ${pct(b.mos)})` : `<span class="neg">Kurang ${money(b.bep - b.rev)} untuk mencapai titik impas</span>`} · leverage operasi ${b.dol == null ? '—' : (Math.round(b.dol * 100) / 100).toLocaleString('id-ID')}×</div></div>` : '';
  const simF = `<form class="card" data-cvp-sim><h3>Simulasi</h3><div class="grid g4">${[['sp', 'Harga jual (%)', sim.price], ['sv', 'Volume (%)', sim.volume], ['sc', 'Biaya variabel per unit (%)', sim.vcost], ['sf', 'Biaya tetap (%)', sim.fixed]].map(([k, l, v]) => field(l, `<input class="input num" type="number" step="any" name="${k}" value="${v || ''}" placeholder="0">`)).join('')}</div><button class="btn">Hitung</button></form>`;
  return head + filt + `<div class="kpis row"><div class="kpi"><span>Rasio margin kontribusi</span><b>${pct(b.cmr)}</b></div><div class="kpi"><span>Titik impas (periode)</span><b>${b.bep == null ? '—' : money(b.bep)}</b></div><div class="kpi"><span>Margin keamanan</span><b>${pct(b.mos)}</b></div><div class="kpi"><span>Laba operasi</span><b class="${b.op < 0 ? 'neg' : ''}">${money(b.op)}</b></div></div>` + bar +
    `<div class="grid g2">${card('Aktual', b)}${card('Skenario', s)}</div>` + simF +
    `<h3>Margin kontribusi per produk</h3>` + dataTable([{ h: 'Produk', f: x => esc(x.name) }, { h: 'Terjual', cls: 'num', f: x => _nf.format(x.qty) }, { h: 'Harga rata-rata', cls: 'num', f: x => money(x.price) }, { h: 'Penjualan', cls: 'num', f: x => money(x.rev) }, { h: 'Biaya variabel', cls: 'num', f: x => money(x.vc) }, { h: 'Margin kontribusi', cls: 'num', f: x => money(x.cm) }, { h: 'Per unit', cls: 'num', f: x => money(x.cmu) }, { h: 'Rasio', cls: 'num', f: x => `<span class="${x.cmr < 0 ? 'neg' : ''}">${pct(x.cmr)}</span>` }], I, { empty: 'Belum ada penjualan produk pada periode ini.' }) +
    '<p class="muted small">Biaya variabel bawaan: seluruh akun Harga Pokok Penjualan; tambahkan akun lain yang berubah sebanding volume (komisi, ongkos kirim, kemasan) lewat Klasifikasi biaya. Beban lain-lain di luar usaha tidak diikutkan. Per produk, biaya variabel = jumlah terjual × HPP satuan saat ini.</p>';
}
function openCvpCfg() {
  const V = cvpVarSet(), A = DB.accounts.filter(a => ['cogs', 'expense'].includes(a.type) && a.active !== false);
  const m = openModal({ title: 'Klasifikasi biaya variabel', size: 'lg', body: `<form data-cvc onsubmit="return false"><p class="muted small">Centang akun yang berubah sebanding dengan volume penjualan. Akun lain dianggap biaya tetap.</p><div class="grid g2">${A.map(a => `<label class="check"><input type="checkbox" value="${a.id}" ${V.has(a.id) ? 'checked' : ''}> ${esc(acctLabel(a))}</label>`).join('')}</div></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { const v = $$('[data-cvc] input:checked', m.el).map(x => x.value); try { await saveCompany({ ...DB.company, cvp: { variable: v } }); m.close(); toast('Disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}

CLICK_EXT.push(
  ['[data-cx-cfg]', (x, e, { A }) => A(openCapexCfg)],
  ['[data-cx-sub]', (x, e, { W }) => W(async () => { const r = byId('capexRequests', x.dataset.cxSub); try { await commitBatch([{ coll: 'capexRequests', data: { ...r, status: 'submitted', submittedAt: todayISO(), approvals: [] } }], 'Usulan diajukan'); toast('Usulan diajukan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-cx-ok]', (x, e, { A }) => A(() => capexDecide(x.dataset.cxOk, true))],
  ['[data-cx-no]', (x, e, { A }) => A(() => capexDecide(x.dataset.cxNo, false))],
  ['[data-cx-close]', (x, e, { W }) => W(async () => { const r = byId('capexRequests', x.dataset.cxClose); if (!confirm(`Tutup usulan? Realisasi ${money(capexSpent(r))} dari ${money(r.amount)}.`)) return; try { await commitBatch([{ coll: 'capexRequests', data: { ...r, status: 'closed', closedAt: todayISO(), spent: capexSpent(r) } }], 'Usulan ditutup'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-cx]', (x, e, { W }) => { e.preventDefault(); return W(() => openCapex(x.dataset.cx || null)); }],
  ['[data-cvp-cfg]', (x, e, { A }) => A(openCvpCfg)],
);
document.addEventListener('submit', e => {
  const f = e.target; if (!f.matches?.('[data-cvp-f],[data-cvp-sim]')) return; e.preventDefault();
  const p = new URLSearchParams(location.hash.split('?')[1] || '');
  for (const el of f.elements) if (el.name) { if (el.value === '') p.delete(el.name); else p.set(el.name, el.value); }
  location.hash = '#/breakeven?' + p.toString();
});
