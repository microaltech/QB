'use strict';
/* =========================================================
   Manufaktur lanjutan — Batch AA
   - Pusat kerja (mesin/tenaga kerja): jam per hari, hari kerja, efisiensi, tarif tenaga kerja & overhead per jam
   - Routing per produk: urutan operasi (setup + waktu proses per unit) di pusat kerja
   - Biaya standar: bahan (harga standar) + tenaga kerja + overhead dari routing
   - Perintah produksi (MO): jadwal maju dengan kapasitas terbatas, beban vs kapasitas per minggu
   - Penyelesaian MO → dokumen produksi (biaya aktual) + analisis selisih harga, kuantitas, tarif, efisiensi
   Persediaan tetap dinilai dengan biaya aktual (rata-rata tertimbang); selisih adalah analisis manajemen.
   ========================================================= */
const MO_ST = { planned: ['Direncanakan', 'st-open'], released: ['Dirilis', 'st-partial'], done: ['Selesai', 'st-paid'], cancelled: ['Batal', 'st-closed'] };
const moNo = () => 'MO-' + (1001 + DB.mfgOrders.reduce((m, r) => Math.max(m, +(String(r.number || '').match(/(\d+)$/) || [0, 0])[1] - 1000), 0));
const wcOf = id => byId('workCenters', id);
const wcDayCap = (wc, d) => { const dow = parseISO(d).getDay(), days = num(wc.daysPerWeek) || 5; const work = days >= 7 || (dow >= 1 && dow <= days) || (days === 6 && dow === 6); return work ? round2(num(wc.hoursPerDay || 8) * Math.max(1, num(wc.machines) || 1) * (num(wc.eff || 100) / 100)) : 0; };
const stdLot = it => Math.max(1, num(it.stdLot) || 1);
const opHours = (op, q) => round2(num(op.setup) + num(op.run) * num(q));

/* ---------- Biaya standar ---------- */
function stdCostOf(it, depth = 0) {
  if (!it) return { mat: 0, lab: 0, ovh: 0, total: 0 };
  const made = (it.bom || []).length || (it.routing || []).length;
  if (!made || depth > 5) { const p = num(it.stdPrice) || num(it.cost); return { mat: p, lab: 0, ovh: 0, total: p }; }
  const mat = sum(it.bom || [], c => num(c.qty) * stdCostOf(getItem(c.itemId), depth + 1).total);
  let lab = 0, ovh = 0;
  for (const op of it.routing || []) { const wc = wcOf(op.wcId); if (!wc) continue; const h = num(op.run) + num(op.setup) / stdLot(it); lab += h * num(wc.labRate); ovh += h * num(wc.ovhRate); }
  if (!(it.routing || []).length) ovh += num(it.bomOverhead);
  return { mat: round2(mat), lab: round2(lab), ovh: round2(ovh), total: round2(mat + lab + ovh) };
}
/* Selisih harga pembelian bahan: (harga aktual − standar) × jumlah dibeli */
function purchasePriceVar(from, to) {
  const rows = [], inR = d => d >= from && d <= to;
  const see = (doc, l, rate, src) => {
    const it = getItem(l.itemId); if (!it || !(num(it.stdPrice) > 0) || !inR(doc.date)) return;
    const q = num(l.qty) * (num(l.uomF) || 1); if (!q) return;
    const ap = round2(rate / (num(l.uomF) || 1)), v = round2((ap - num(it.stdPrice)) * q);
    rows.push({ it, doc, src, qty: q, ap, sp: num(it.stdPrice), v });
  };
  for (const g of DB.goodsReceipts) for (const l of g.lines || []) see(g, { ...l, uomF: 1 }, num(l.cost), 'goodsReceipt');
  for (const b of DB.bills) if (!(b.grnIds || []).length) for (const l of b.lines || []) see(b, l, num(l.rate) * fx(b), 'bill');
  for (const e of DB.expenses) for (const l of e.lines || []) if (l.itemId) see(e, l, num(l.rate) * fx(e), 'expense');
  return rows;
}
/* Selisih per produksi: harga bahan (saat dipakai), kuantitas bahan, tarif & efisiensi tenaga kerja, efisiensi overhead */
function prodVariance(p) {
  const it = getItem(p.itemId) || {}, q = num(p.qty), sq = new Map(), aq = new Map(), ac = new Map();
  for (const c of it.bom || []) sq.set(c.itemId, (sq.get(c.itemId) || 0) + num(c.qty) * q);
  for (const l of p.lines || []) { aq.set(l.itemId, (aq.get(l.itemId) || 0) + num(l.qty)); ac.set(l.itemId, num(l.cost)); }
  const mats = [...new Set([...sq.keys(), ...aq.keys()])].map(id => {
    const sp = stdCostOf(getItem(id)).total, a = aq.get(id) || 0, s = sq.get(id) || 0;
    return { itemId: id, sq: round2(s), aq: round2(a), sp, ac: ac.get(id) ?? sp, price: round2(a * ((ac.get(id) ?? sp) - sp)), qty: round2((a - s) * sp) };
  });
  const ops = [];
  if ((p.labor || []).length || (it.routing || []).length) {
    const byWc = new Map();
    for (const op of it.routing || []) { const r = byWc.get(op.wcId) || { sh: 0, ah: 0, ar: 0 }; r.sh += (num(op.run) + num(op.setup) / stdLot(it)) * q; byWc.set(op.wcId, r); } // jam standar = sama dengan dasar biaya standar (setup dibagi lot standar)
    for (const l of p.labor || []) { const r = byWc.get(l.wcId) || { sh: 0, ah: 0, ar: 0 }; r.ar = (r.ar * r.ah + num(l.rate) * num(l.hrs)) / ((r.ah + num(l.hrs)) || 1); r.ah += num(l.hrs); byWc.set(l.wcId, r); }
    for (const [wcId, r] of byWc) {
      const wc = wcOf(wcId) || {}, sr = num(wc.labRate), or = num(wc.ovhRate);
      ops.push({ wcId, sh: round2(r.sh), ah: round2(r.ah), sr, ar: round2(r.ar), or, rate: round2(r.ah * (r.ar - sr)), eff: round2((r.ah - r.sh) * sr), ovh: round2((r.ah - r.sh) * or) });
    }
  }
  const std = stdCostOf(it), stdTotal = round2(std.total * q);
  const actual = round2(sum(p.lines || [], l => num(l.qty) * num(l.cost)) + num(p.overhead));
  const v = { price: round2(sum(mats, m => m.price)), qty: round2(sum(mats, m => m.qty)), rate: round2(sum(ops, o => o.rate)), eff: round2(sum(ops, o => o.eff)), ovh: round2(sum(ops, o => o.ovh)) };
  // sisa: konversi tanpa rincian jam (overhead/tenaga kerja lump-sum) atau perbedaan pembulatan
  v.other = round2(actual - stdTotal - v.price - v.qty - v.rate - v.eff - v.ovh);
  return { p, it, mats, ops, std, stdTotal, actual, total: round2(actual - stdTotal), v };
}

/* ---------- Jadwal & kapasitas ---------- */
const moOpen = () => DB.mfgOrders.filter(o => ['planned', 'released'].includes(o.status));
/* Penjadwalan maju dengan kapasitas terbatas; prioritas: jatuh tempo, lalu tanggal mulai */
function mfgSchedule(T = todayISO()) {
  const used = new Map(), key = (w, d) => w + '|' + d, out = [];
  const list = moOpen().slice().sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999') || (a.start || '').localeCompare(b.start || '') || String(a.number).localeCompare(String(b.number)));
  for (const o of list) {
    const it = getItem(o.itemId) || {}; let cur = o.start && o.start > T ? o.start : T; const opsOut = [];
    for (const op of it.routing || []) {
      const wc = wcOf(op.wcId); if (!wc) continue;
      let need = opHours(op, o.qty), d = cur, first = null, guard = 0;
      if (need <= 0) { opsOut.push({ op, wc, hrs: 0, start: d, end: d }); continue; }
      while (need > 0.0001 && guard++ < 730) {
        const free = Math.max(0, wcDayCap(wc, d) - (used.get(key(wc.id, d)) || 0));
        if (free > 0) { const take = Math.min(free, need); used.set(key(wc.id, d), round2((used.get(key(wc.id, d)) || 0) + take)); need = round2(need - take); if (!first) first = d; if (need <= 0.0001) break; }
        d = addDays(d, 1);
      }
      opsOut.push({ op, wc, hrs: opHours(op, o.qty), start: first || d, end: d });
      cur = addDays(d, 1); // operasi berikutnya mulai hari kerja setelah operasi ini selesai
    }
    const finish = opsOut.length ? opsOut[opsOut.length - 1].end : (o.start || T);
    out.push({ o, it, ops: opsOut, finish, late: !!(o.due && finish > o.due) });
  }
  return { rows: out, used };
}
/* Beban tak terbatas: jam operasi disebar rata ke hari kerja antara mulai dan jatuh tempo */
function mfgLoad(from, weeks = 8) {
  const W = Array.from({ length: weeks }, (_, i) => addDays(from, i * 7)), end = addDays(from, weeks * 7);
  const rows = DB.workCenters.map(wc => ({ wc, cap: W.map(w => round2(sum(Array.from({ length: 7 }, (_, k) => addDays(w, k)), d => wcDayCap(wc, d)))), load: W.map(() => 0) }));
  const idx = new Map(rows.map((r, i) => [r.wc.id, i]));
  for (const o of moOpen()) {
    const it = getItem(o.itemId) || {}, s = o.start && o.start > from ? o.start : from, e = o.due && o.due >= s ? o.due : s;
    for (const op of it.routing || []) {
      const r = rows[idx.get(op.wcId)]; if (!r) continue;
      const days = []; for (let d = s; d <= e; d = addDays(d, 1)) if (wcDayCap(r.wc, d) > 0) days.push(d);
      if (!days.length) days.push(s);
      const per = opHours(op, o.qty) / days.length;
      for (const d of days) { if (d >= end) continue; const wi = Math.floor(daysBetween(from, d) / 7); if (wi >= 0 && wi < weeks) r.load[wi] += per; }
    }
  }
  for (const r of rows) r.load = r.load.map(round2);
  return { weeks: W, rows };
}

/* ---------- Penyelesaian MO → produksi ---------- */
function moCompleteOps(o, { qty, date, lines, labor, warehouseId }) {
  const it = getItem(o.itemId), q = round2(num(qty));
  const L = (lines || []).filter(l => num(l.qty) > 0).map(l => ({ itemId: l.itemId, qty: round2(num(l.qty)), cost: round2(unitCost(getItem(l.itemId))) }));
  const lab = (labor || []).filter(l => num(l.hrs) > 0).map(l => ({ wcId: l.wcId, hrs: round2(num(l.hrs)), rate: round2(num(l.rate)) }));
  const conv = round2(sum(lab, l => l.hrs * l.rate + l.hrs * num(wcOf(l.wcId)?.ovhRate)));
  const over = lab.length ? conv : round2(num(it.bomOverhead) * q);
  const mat = round2(sum(L, l => l.qty * l.cost));
  const prod = { id: uid(), number: nextNumber('production'), date, itemId: it.id, qty: q, warehouseId: warehouseId || o.warehouseId || defaultWh(), memo: 'Perintah produksi ' + o.number, lines: L, overhead: over, labor: lab,
    unitCost: q ? round2((mat + over) / q) : 0, updateCost: true, lots: [], mfgOrderId: o.id, std: stdCostOf(it) };
  const before = Math.max(0, qtyOnHand(it)), avg = round2((before * num(it.cost) + q * prod.unitCost) / ((before + q) || 1));
  return [{ coll: 'productions', data: prod }, { coll: 'mfgOrders', data: { ...o, status: 'done', productionId: prod.id, doneDate: date, doneQty: q } },
    ...(Math.abs(avg - num(it.cost)) > 0.004 ? [{ coll: 'items', data: { ...it, cost: avg } }] : [])];
}

/* ---------- Halaman ---------- */
function pageMfg(params) {
  const v = params.v || 'orders', w = can('write'), T = todayISO();
  const seg = `<nav class="seg">${[['orders', 'Perintah produksi'], ['sched', 'Jadwal'], ['cap', 'Kapasitas'], ['wc', 'Pusat kerja'], ['routing', 'Routing'], ['std', 'Biaya standar'], ['var', 'Analisis selisih']].map(([k, l]) => `<a href="#/mfg?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  const sch = mfgSchedule(T), late = sch.rows.filter(r => r.late);
  const head = pageHead('Manufaktur', w ? `<button class="btn" data-wc-new>${icon('plus', 16)} Pusat kerja</button><button class="btn primary" data-mo-new>${icon('plus', 16)} Perintah produksi</button>` : '', 'Pusat kerja, routing operasi, jadwal produksi berbasis kapasitas, biaya standar, dan analisis selisih biaya aktual vs standar.') + tabs(INV_TABS, '#/mfg') + seg +
    `<div class="kpis row"><div class="kpi"><span>Pusat kerja</span><b>${DB.workCenters.length}</b></div><div class="kpi"><span>MO terbuka</span><b>${moOpen().length}</b></div>
     <div class="kpi ${late.length ? 'warn' : ''}"><span>Diperkirakan terlambat</span><b>${late.length}</b></div><div class="kpi"><span>Produk dengan routing</span><b>${DB.items.filter(i => (i.routing || []).length).length}</b></div></div>`;
  if (v === 'wc') return head + mfgWcView(w);
  if (v === 'routing') return head + mfgRoutingView(w);
  if (v === 'std') return head + mfgStdView(w);
  if (v === 'var') return head + mfgVarView(params);
  if (v === 'cap') return head + mfgCapView(params.from || T);
  if (v === 'sched') return head + mfgSchedView(sch);
  const f = params.f || 'open', list = DB.mfgOrders.filter(o => f === 'all' || (f === 'open' ? ['planned', 'released'].includes(o.status) : o.status === f)).sort((a, b) => (a.due || '').localeCompare(b.due || '') || String(a.number).localeCompare(String(b.number)));
  const fin = new Map(sch.rows.map(r => [r.o.id, r]));
  return head + `<nav class="seg sm">${[['open', 'Terbuka'], ['done', 'Selesai'], ['cancelled', 'Batal'], ['all', 'Semua']].map(([k, l]) => `<a href="#/mfg?f=${k}" class="${f === k ? 'active' : ''}">${l}</a>`).join('')}</nav>` + dataTable([
    { h: 'No.', f: o => `<b>${esc(o.number)}</b>` }, { h: 'Produk', f: o => esc(getItem(o.itemId)?.name || '?') }, { h: 'Jumlah', cls: 'num', f: o => _nf.format(num(o.doneQty ?? o.qty)) },
    { h: 'Mulai', f: o => fmtDate(o.start) }, { h: 'Jatuh tempo', f: o => o.due ? fmtDate(o.due) : '—' },
    { h: 'Perkiraan selesai', f: o => { const r = fin.get(o.id); return r ? `<span class="${r.late ? 'neg' : ''}">${fmtDate(r.finish)}</span>${r.late ? '<div class="neg small">melewati jatuh tempo</div>' : ''}` : o.doneDate ? fmtDate(o.doneDate) : '—'; } },
    { h: 'Biaya std', cls: 'num', f: o => money(stdCostOf(getItem(o.itemId)).total * num(o.qty)) },
    { h: 'Status', f: o => `<span class="pill ${MO_ST[o.status][1]}">${MO_ST[o.status][0]}</span>${o.productionId ? `<div class="small"><a href="#" data-open="production" data-id="${o.productionId}">${esc(byId('productions', o.productionId)?.number || 'produksi')}</a></div>` : ''}` },
    { h: '', cls: 'right', f: o => !w ? '' : o.status === 'planned' ? `<button class="btn sm link" data-mo-rel="${o.id}">Rilis</button><button class="btn sm link" data-mo-edit="${o.id}">Ubah</button><button class="btn sm link danger-text" data-mo-cancel="${o.id}">Batal</button>` : o.status === 'released' ? `<button class="btn sm link" data-mo-done="${o.id}">Selesaikan</button><button class="btn sm link" data-mo-edit="${o.id}">Ubah</button>` : o.status === 'done' && o.productionId ? `<a class="btn sm link" href="#/mfg?v=var&p=${o.productionId}">Selisih</a>` : '' },
  ], list, { empty: 'Belum ada perintah produksi.' });
}
function mfgWcView(w) {
  return dataTable([
    { h: 'Kode', f: c => `<b>${esc(c.code || '')}</b>` }, { h: 'Pusat kerja', f: c => esc(c.name) }, { h: 'Jam/hari × unit', cls: 'num', f: c => `${_nf.format(num(c.hoursPerDay || 8))} × ${_nf.format(Math.max(1, num(c.machines) || 1))}` },
    { h: 'Hari/minggu', cls: 'num', f: c => _nf.format(num(c.daysPerWeek) || 5) }, { h: 'Efisiensi', cls: 'num', f: c => _nf.format(num(c.eff || 100)) + '%' },
    { h: 'Kapasitas/minggu', cls: 'num', f: c => _nf.format(round2(sum(Array.from({ length: 7 }, (_, k) => addDays('2024-01-01', k)), d => wcDayCap(c, d)))) + ' jam' },
    { h: 'Tarif TK/jam', cls: 'num', f: c => money(num(c.labRate)) }, { h: 'Overhead/jam', cls: 'num', f: c => money(num(c.ovhRate)) },
    { h: '', cls: 'right', f: c => w ? `<button class="btn sm link" data-wc-edit="${c.id}">Ubah</button>` : '' },
  ], DB.workCenters, { empty: 'Belum ada pusat kerja. Tambahkan mesin/lini produksi atau kelompok tenaga kerja.' });
}
function openWorkCenter(id) {
  const c = id ? byId('workCenters', id) : { hoursPerDay: 8, daysPerWeek: 5, eff: 100, machines: 1 };
  const m = openModal({ title: id ? 'Ubah pusat kerja' : 'Pusat kerja baru', body: `<form data-wc-f class="grid g2">
    ${field('Kode', `<input class="input" name="code" value="${esc(c.code || '')}" placeholder="CNC-1">`)}${field('Nama *', `<input class="input" name="name" value="${esc(c.name || '')}">`)}
    ${field('Jam kerja per hari', `<input class="input num" type="number" step="any" name="hoursPerDay" value="${num(c.hoursPerDay) || 8}">`)}${field('Jumlah mesin/orang paralel', `<input class="input num" type="number" name="machines" value="${num(c.machines) || 1}">`)}
    ${field('Hari kerja per minggu', `<select class="input" name="daysPerWeek">${[5, 6, 7].map(n => `<option ${num(c.daysPerWeek || 5) === n ? 'selected' : ''}>${n}</option>`).join('')}</select>`)}${field('Efisiensi (%)', `<input class="input num" type="number" name="eff" value="${num(c.eff) || 100}">`)}
    ${field('Tarif tenaga kerja per jam', `<input class="input num" type="number" name="labRate" value="${num(c.labRate) || ''}">`)}${field('Tarif overhead per jam', `<input class="input num" type="number" name="ovhRate" value="${num(c.ovhRate) || ''}">`)}</form>`,
    footer: `${id ? '<button class="btn danger-text" data-wc-del>Hapus</button>' : ''}<button class="btn" data-close>Batal</button><button class="btn primary" data-wc-ok>Simpan</button>` });
  const f = $('[data-wc-f]', m.el);
  $('[data-wc-ok]', m.el).onclick = async () => {
    if (!f.name.value.trim()) return toast('Isi nama pusat kerja', 'err');
    const out = { ...c, id: c.id || uid(), code: f.code.value.trim(), name: f.name.value.trim(), hoursPerDay: num(f.hoursPerDay.value) || 8, machines: Math.max(1, num(f.machines.value) || 1), daysPerWeek: num(f.daysPerWeek.value), eff: num(f.eff.value) || 100, labRate: num(f.labRate.value), ovhRate: num(f.ovhRate.value) };
    try { await putRecord('workCenters', out); toast('Pusat kerja disimpan'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
  const del = $('[data-wc-del]', m.el);
  if (del) del.onclick = async () => {
    if (DB.items.some(i => (i.routing || []).some(op => op.wcId === id))) return toast('Pusat kerja masih dipakai di routing produk', 'err');
    if (!await confirmDialog('Hapus pusat kerja ini?', { okText: 'Hapus', danger: true })) return;
    try { await delRecord('workCenters', id); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function mfgRoutingView(w) {
  const list = DB.items.filter(i => i.type === 'inventory' && i.active !== false && ((i.bom || []).length || (i.routing || []).length));
  if (!list.length) return '<div class="empty">Belum ada produk jadi. Isi <b>Resep produksi (BOM)</b> di data produk terlebih dahulu.</div>';
  return dataTable([
    { h: 'Produk', f: i => `<b>${esc(i.name)}</b>` },
    { h: 'Operasi', f: i => (i.routing || []).length ? i.routing.map((op, k) => `${k + 1}. ${esc(wcOf(op.wcId)?.name || '?')}${op.desc ? ' · ' + esc(op.desc) : ''} <span class="muted small">(setup ${_nf.format(num(op.setup))} j, ${_nf.format(num(op.run))} j/unit)</span>`).join('<br>') : '<span class="muted">Belum ada routing</span>' },
    { h: 'Lot standar', cls: 'num', f: i => _nf.format(stdLot(i)) }, { h: 'Jam/unit (std)', cls: 'num', f: i => _nf.format(round2(sum(i.routing || [], op => num(op.run) + num(op.setup) / stdLot(i)))) },
    { h: '', cls: 'right', f: i => w ? `<button class="btn sm link" data-rt-edit="${i.id}">Atur routing</button>` : '' },
  ], list);
}
function openRouting(itemId) {
  const it = getItem(itemId); if (!it) return;
  if (!DB.workCenters.length) return toast('Tambahkan pusat kerja terlebih dahulu', 'err');
  const row = op => `<tr data-r><td><select class="input" name="wcId">${options(DB.workCenters, op.wcId || '', { label: c => (c.code ? c.code + ' · ' : '') + c.name })}</select></td><td><input class="input" name="desc" value="${esc(op.desc || '')}" placeholder="Potong, rakit, cat…"></td>
    <td style="width:110px"><input class="input num" type="number" step="any" name="setup" value="${op.setup ?? ''}"></td><td style="width:110px"><input class="input num" type="number" step="any" name="run" value="${op.run ?? ''}"></td><td><button class="icon-btn" type="button" data-del>${icon('trash', 16)}</button></td></tr>`;
  const m = openModal({ title: 'Routing · ' + esc(it.name), size: 'lg', body: `<p class="muted small">Urutan operasi untuk membuat produk ini. <b>Setup</b> = jam persiapan per perintah produksi; <b>proses</b> = jam per unit.</p>
    <table class="table compact"><thead><tr><th>Pusat kerja</th><th>Operasi</th><th class="num">Setup (jam)</th><th class="num">Proses (jam/unit)</th><th></th></tr></thead><tbody data-rows>${(it.routing?.length ? it.routing : [{}]).map(row).join('')}</tbody></table>
    <div class="row-between"><button class="btn sm" type="button" data-add>${icon('plus', 14)} Tambah operasi</button>${field('Ukuran lot standar (untuk membagi setup)', `<input class="input num" type="number" name="stdLot" value="${stdLot(it)}" style="max-width:140px">`)}</div>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const tb = $('[data-rows]', m.el);
  m.el.addEventListener('click', e => { if (e.target.closest('[data-add]')) tb.insertAdjacentHTML('beforeend', row({})); const d = e.target.closest('[data-del]'); if (d) d.closest('tr').remove(); });
  $('[data-ok]', m.el).onclick = async () => {
    const routing = $$('tr[data-r]', tb).map(tr => ({ wcId: $('[name=wcId]', tr).value, desc: $('[name=desc]', tr).value.trim(), setup: num($('[name=setup]', tr).value), run: num($('[name=run]', tr).value) })).filter(op => op.wcId && (op.setup > 0 || op.run > 0));
    try { await putRecord('items', { ...it, routing, stdLot: Math.max(1, num($('[name=stdLot]', m.el).value) || 1) }); toast('Routing disimpan'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function mfgStdView(w) {
  const mats = DB.items.filter(i => i.type === 'inventory' && i.active !== false && !(i.bom || []).length && DB.items.some(p => (p.bom || []).some(c => c.itemId === i.id)));
  const made = DB.items.filter(i => i.type === 'inventory' && i.active !== false && ((i.bom || []).length || (i.routing || []).length));
  return `<div class="card"><div class="row-between"><h3>Harga standar bahan</h3>${w && mats.length ? '<button class="btn sm" data-std-fill>Isi dari HPP saat ini (yang kosong)</button>' : ''}</div>
    <p class="muted small">Harga standar dipakai untuk menghitung selisih harga pembelian dan selisih kuantitas pemakaian. Simpan otomatis saat diubah.</p>
    ${dataTable([{ h: 'Bahan', f: i => esc(i.name) }, { h: 'HPP rata-rata', cls: 'num', f: i => money(num(i.cost)) }, { h: 'Pembelian terakhir', cls: 'num', f: i => { const l = typeof lastPurchase === 'function' ? lastPurchase(i.id) : null; return l ? money(l.rate) : '—'; } },
      { h: 'Harga standar', cls: 'num', f: i => w ? `<input class="input num" type="number" step="any" data-std-price="${i.id}" value="${num(i.stdPrice) || ''}" style="max-width:150px">` : money(num(i.stdPrice)) },
      { h: 'Selisih vs HPP', cls: 'num', f: i => num(i.stdPrice) ? `<span class="${num(i.cost) > num(i.stdPrice) ? 'neg' : ''}">${_nf.format(Math.round((num(i.cost) / num(i.stdPrice) - 1) * 1000) / 10)}%</span>` : '' }], mats, { empty: 'Belum ada bahan yang dipakai di resep.' })}</div>
    <div class="card"><h3>Biaya standar produk jadi (per unit)</h3>${dataTable([{ h: 'Produk', f: i => `<b>${esc(i.name)}</b>` },
      { h: 'Bahan', cls: 'num', f: i => money(stdCostOf(i).mat) }, { h: 'Tenaga kerja', cls: 'num', f: i => money(stdCostOf(i).lab) }, { h: 'Overhead', cls: 'num', f: i => money(stdCostOf(i).ovh) },
      { h: 'Total standar', cls: 'num', f: i => `<b>${money(stdCostOf(i).total)}</b>` }, { h: 'HPP aktual', cls: 'num', f: i => money(num(i.cost)) },
      { h: 'Harga jual', cls: 'num', f: i => num(i.price) ? money(num(i.price)) + `<div class="muted small">margin std ${_nf.format(Math.round((1 - stdCostOf(i).total / num(i.price)) * 1000) / 10)}%</div>` : '' }], made, { empty: 'Belum ada produk dengan BOM/routing.' })}</div>`;
}
function mfgVarView(params) {
  const T = todayISO(), from = params.from || addMonths(T, -2), to = params.to || T;
  const prods = DB.productions.filter(p => p.date >= from && p.date <= to).sort((a, b) => b.date.localeCompare(a.date)).map(prodVariance);
  const pv = purchasePriceVar(from, to), tot = k => round2(sum(prods, r => r.v[k]));
  const sel = params.p ? prodVariance(byId('productions', params.p) || {}) : null;
  const vc = x => `<span class="${x > 0.004 ? 'neg' : x < -0.004 ? 'pos' : 'muted'}">${money(x)}${Math.abs(x) > 0.004 ? (x > 0 ? ' U' : ' F') : ''}</span>`;
  const dateBar = `<form class="actions" data-var-f><label class="small">Dari <input class="input" type="date" name="from" value="${from}"></label><label class="small">Sampai <input class="input" type="date" name="to" value="${to}"></label><button class="btn sm">Terapkan</button></form>`;
  const detail = sel && sel.p?.id ? `<div class="card"><div class="row-between"><h3>Rincian ${esc(sel.p.number || '')} · ${esc(sel.it.name || '')} × ${_nf.format(num(sel.p.qty))}</h3><a class="btn sm link" href="#/mfg?v=var&from=${from}&to=${to}">Tutup</a></div>
      <table class="table compact"><thead><tr><th>Bahan</th><th class="num">Std qty</th><th class="num">Aktual qty</th><th class="num">Harga std</th><th class="num">Harga aktual</th><th class="num">Selisih harga</th><th class="num">Selisih kuantitas</th></tr></thead>
      <tbody>${sel.mats.map(x => `<tr><td>${esc(getItem(x.itemId)?.name || '?')}</td><td class="num">${_nf.format(x.sq)}</td><td class="num">${_nf.format(x.aq)}</td><td class="num">${money(x.sp)}</td><td class="num">${money(x.ac)}</td><td class="num">${vc(x.price)}</td><td class="num">${vc(x.qty)}</td></tr>`).join('')}</tbody></table>
      ${sel.ops.length ? `<table class="table compact"><thead><tr><th>Pusat kerja</th><th class="num">Jam std</th><th class="num">Jam aktual</th><th class="num">Tarif std</th><th class="num">Tarif aktual</th><th class="num">Selisih tarif</th><th class="num">Selisih efisiensi TK</th><th class="num">Selisih efisiensi overhead</th></tr></thead>
      <tbody>${sel.ops.map(o => `<tr><td>${esc(wcOf(o.wcId)?.name || '?')}</td><td class="num">${_nf.format(o.sh)}</td><td class="num">${_nf.format(o.ah)}</td><td class="num">${money(o.sr)}</td><td class="num">${money(o.ar)}</td><td class="num">${vc(o.rate)}</td><td class="num">${vc(o.eff)}</td><td class="num">${vc(o.ovh)}</td></tr>`).join('')}</tbody></table>` : ''}
      <p>Biaya standar ${money(sel.stdTotal)} · biaya aktual ${money(sel.actual)} · <b>total selisih ${vc(sel.total)}</b>${Math.abs(sel.v.other) > 0.5 ? ` (termasuk selisih konversi lain ${vc(sel.v.other)})` : ''}</p></div>` : '';
  return dateBar + detail + `<div class="kpis row">${[['Harga pembelian bahan', round2(sum(pv, r => r.v))], ['Harga bahan dipakai', tot('price')], ['Kuantitas bahan', tot('qty')], ['Tarif tenaga kerja', tot('rate')], ['Efisiensi tenaga kerja', tot('eff')], ['Efisiensi overhead', tot('ovh')]].map(([l, x]) => `<div class="kpi"><span>${l}</span><b>${vc(x)}</b></div>`).join('')}</div>
    <p class="muted small">U = tidak menguntungkan (biaya aktual di atas standar), F = menguntungkan. Persediaan tetap dinilai dengan biaya aktual; angka ini untuk evaluasi kinerja dan penetapan harga.</p>
    <h3 class="section-title">Selisih per produksi</h3>` + dataTable([
      { h: 'Tanggal', f: r => fmtDate(r.p.date) }, { h: 'No.', f: r => `<a href="#/mfg?v=var&p=${r.p.id}&from=${from}&to=${to}">${esc(r.p.number || '')}</a>` }, { h: 'Produk', f: r => esc(r.it.name || '?') }, { h: 'Jumlah', cls: 'num', f: r => _nf.format(num(r.p.qty)) },
      { h: 'Standar', cls: 'num', f: r => money(r.stdTotal) }, { h: 'Aktual', cls: 'num', f: r => money(r.actual) },
      { h: 'Bahan (harga+qty)', cls: 'num', f: r => vc(round2(r.v.price + r.v.qty)) }, { h: 'Tenaga kerja', cls: 'num', f: r => vc(round2(r.v.rate + r.v.eff)) }, { h: 'Overhead & lain', cls: 'num', f: r => vc(round2(r.v.ovh + r.v.other)) }, { h: 'Total', cls: 'num', f: r => `<b>${vc(r.total)}</b>` },
    ], prods, { empty: 'Tidak ada produksi pada periode ini.' }) +
    '<h3 class="section-title">Selisih harga pembelian bahan</h3>' + dataTable([
      { h: 'Tanggal', f: r => fmtDate(r.doc.date) }, { h: 'Dokumen', f: r => esc(r.doc.number || '') }, { h: 'Bahan', f: r => esc(r.it.name) }, { h: 'Jumlah', cls: 'num', f: r => _nf.format(r.qty) },
      { h: 'Harga aktual', cls: 'num', f: r => money(r.ap) }, { h: 'Harga standar', cls: 'num', f: r => money(r.sp) }, { h: 'Selisih', cls: 'num', f: r => vc(r.v) },
    ], pv, { empty: 'Tidak ada pembelian bahan berharga standar pada periode ini.' });
}
function mfgCapView(from) {
  const mon = (() => { const d = parseISO(from), k = (d.getDay() + 6) % 7; return addDays(from, -k); })();
  const L = mfgLoad(mon, 8);
  if (!L.rows.length) return '<div class="empty">Belum ada pusat kerja.</div>';
  const cell = (load, cap) => { const pct = cap ? Math.round(load / cap * 100) : (load ? 999 : 0); return `<td class="num ${pct > 100 ? 'neg' : ''}"><div class="bar-cell"><div class="bar-fill" style="width:${Math.min(100, pct)}%;${pct > 100 ? 'background:var(--danger,#c0392b)' : ''}"></div></div><span class="small">${_nf.format(load)} / ${_nf.format(cap)} j · ${pct}%</span></td>`; };
  return `<div class="actions"><a class="btn sm" href="#/mfg?v=cap&from=${addDays(mon, -28)}">‹ 4 minggu</a><a class="btn sm" href="#/mfg?v=cap&from=${addDays(mon, 28)}">4 minggu ›</a></div>
    <p class="muted small">Beban = jam operasi MO terbuka disebar rata pada hari kerja antara tanggal mulai dan jatuh tempo. Merah = beban melebihi kapasitas: geser jadwal, tambah shift/lembur, atau subkontrak.</p>
    <div class="table-wrap"><table class="table compact"><thead><tr><th>Pusat kerja</th>${L.weeks.map(w => `<th class="num">${fmtDate(w)}</th>`).join('')}</tr></thead><tbody>${L.rows.map(r => `<tr><td><b>${esc(r.wc.name)}</b></td>${r.load.map((l, i) => cell(l, r.cap[i])).join('')}</tr>`).join('')}</tbody></table></div>`;
}
function mfgSchedView(sch) {
  if (!sch.rows.length) return '<div class="empty">Tidak ada perintah produksi terbuka.</div>';
  return `<p class="muted small">Penjadwalan maju dengan kapasitas terbatas: MO diurutkan menurut jatuh tempo; setiap operasi menunggu operasi sebelumnya dan kapasitas pusat kerja yang tersisa.</p>` + dataTable([
    { h: 'MO', f: r => `<b>${esc(r.o.number)}</b><div class="muted small">${esc(r.it.name || '')} × ${_nf.format(num(r.o.qty))}</div>` },
    { h: 'Operasi', f: r => r.ops.length ? r.ops.map((x, k) => `${k + 1}. ${esc(x.wc.name)} · ${_nf.format(x.hrs)} j · ${fmtDate(x.start)}${x.end !== x.start ? ' – ' + fmtDate(x.end) : ''}`).join('<br>') : '<span class="muted">Produk belum punya routing</span>' },
    { h: 'Jatuh tempo', f: r => r.o.due ? fmtDate(r.o.due) : '—' }, { h: 'Perkiraan selesai', f: r => `<b class="${r.late ? 'neg' : ''}">${fmtDate(r.finish)}</b>${r.late ? `<div class="neg small">terlambat ${daysBetween(r.o.due, r.finish)} hari</div>` : ''}` },
  ], sch.rows);
}
function openMfgOrder(id, preset = {}) {
  const o = id ? byId('mfgOrders', id) : { number: moNo(), status: 'planned', start: todayISO(), due: addDays(todayISO(), 7), qty: 1, warehouseId: defaultWh(), ...preset };
  const makeable = DB.items.filter(i => i.type === 'inventory' && i.active !== false && ((i.bom || []).length || (i.routing || []).length || i.id === o.itemId));
  if (!makeable.length) return toast('Belum ada produk dengan BOM/routing', 'err');
  const m = openModal({ title: id ? 'Perintah produksi ' + esc(o.number) : 'Perintah produksi baru', size: 'md', body: `<form data-mo-f class="grid g2">
    ${field('Produk *', `<select class="input" name="itemId">${options(makeable, o.itemId || '', { blank: 'Pilih produk' })}</select>`)}${field('Jumlah', `<input class="input num" type="number" step="any" name="qty" value="${num(o.qty)}">`)}
    ${field('Mulai', `<input class="input" type="date" name="start" value="${o.start || ''}">`)}${field('Jatuh tempo', `<input class="input" type="date" name="due" value="${o.due || ''}">`)}
    ${field('Gudang', `<select class="input" name="warehouseId">${whOptions(o.warehouseId)}</select>`)}${field('No.', `<input class="input" name="number" value="${esc(o.number)}">`)}
    ${field('Memo', `<input class="input" name="memo" value="${esc(o.memo || '')}">`, 'span2')}<div class="span2 muted small" data-mo-sum></div></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-mo-f]', m.el);
  const draw = () => { const it = getItem(f.itemId.value), q = num(f.qty.value); $('[data-mo-sum]', m.el).innerHTML = it ? `Biaya standar ${money(stdCostOf(it).total * q)} · ${_nf.format(round2(sum(it.routing || [], op => opHours(op, q))))} jam operasi · bahan: ${(it.bom || []).map(c => `${_nf.format(round2(num(c.qty) * q))} ${esc(getItem(c.itemId)?.name || '?')} (stok ${_nf.format(qtyOnHand(getItem(c.itemId) || {}))})`).join(', ') || '—'}` : ''; };
  f.addEventListener('input', draw); f.addEventListener('change', draw); draw();
  $('[data-ok]', m.el).onclick = async () => {
    if (!f.itemId.value || !(num(f.qty.value) > 0)) return toast('Pilih produk dan jumlah', 'err');
    const number = f.number.value.trim() || moNo();
    if (DB.mfgOrders.some(x => x.number === number && x.id !== o.id)) return toast('Nomor sudah dipakai', 'err');
    const out = { ...o, id: o.id || uid(), number, itemId: f.itemId.value, qty: round2(num(f.qty.value)), start: f.start.value, due: f.due.value, warehouseId: f.warehouseId.value, memo: f.memo.value.trim() };
    try { await putRecord('mfgOrders', out); toast('Perintah produksi disimpan'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function moComplete(id) {
  const o = byId('mfgOrders', id), it = getItem(o?.itemId); if (!o || !it) return;
  const q0 = num(o.qty);
  const m = openModal({ title: 'Selesaikan ' + esc(o.number) + ' · ' + esc(it.name), size: 'lg', body: `<form data-mc-f>
    <div class="grid g3">${field('Jumlah jadi', `<input class="input num" type="number" step="any" name="qty" value="${q0}">`)}${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Gudang', `<select class="input" name="warehouseId">${whOptions(o.warehouseId)}</select>`)}</div>
    <h4>Bahan dipakai (aktual)</h4><table class="table compact"><thead><tr><th>Bahan</th><th class="num">Standar</th><th class="num">Aktual</th><th class="num">Stok</th></tr></thead><tbody>${(it.bom || []).map(c => `<tr data-mat="${c.itemId}"><td>${esc(getItem(c.itemId)?.name || '?')}</td><td class="num" data-sq="${num(c.qty)}">${_nf.format(round2(num(c.qty) * q0))}</td><td style="width:140px"><input class="input num" type="number" step="any" name="aq" value="${round2(num(c.qty) * q0)}"></td><td class="num">${_nf.format(qtyOnHand(getItem(c.itemId) || {}, o.warehouseId))}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Tanpa BOM</td></tr>'}</tbody></table>
    ${(it.routing || []).length ? `<h4>Jam kerja (aktual)</h4><table class="table compact"><thead><tr><th>Operasi</th><th class="num">Jam standar</th><th class="num">Jam aktual</th><th class="num">Tarif aktual/jam</th></tr></thead><tbody>${it.routing.map(op => `<tr data-op="${op.wcId}" data-setup="${num(op.setup)}" data-run="${num(op.run)}"><td>${esc(wcOf(op.wcId)?.name || '?')}${op.desc ? ' · ' + esc(op.desc) : ''}</td><td class="num" data-sh>${_nf.format(opHours(op, q0))}</td><td style="width:130px"><input class="input num" type="number" step="any" name="hrs" value="${opHours(op, q0)}"></td><td style="width:150px"><input class="input num" type="number" step="any" name="rate" value="${num(wcOf(op.wcId)?.labRate)}"></td></tr>`).join('')}</tbody></table>` : ''}
    <p class="small" data-mc-sum></p><p class="muted small">Membuat dokumen produksi: persediaan bahan berkurang, produk jadi bertambah dengan biaya aktual (bahan + tenaga kerja + overhead dibebankan), dan HPP produk jadi diperbarui ke rata-rata tertimbang.</p></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Selesaikan</button>' });
  const f = $('[data-mc-f]', m.el);
  const read = () => ({ qty: num(f.qty.value), date: f.date.value, warehouseId: f.warehouseId.value,
    lines: $$('tr[data-mat]', f).map(tr => ({ itemId: tr.dataset.mat, qty: num($('[name=aq]', tr).value) })),
    labor: $$('tr[data-op]', f).map(tr => ({ wcId: tr.dataset.op, hrs: num($('[name=hrs]', tr).value), rate: num($('[name=rate]', tr).value) })) });
  let lastQ = q0;
  const draw = e => {
    const q = num(f.qty.value);
    if (e?.target?.name === 'qty' && q !== lastQ) { // jumlah berubah → isi ulang standar
      for (const tr of $$('tr[data-mat]', f)) { const s = round2(num($('[data-sq]', tr).dataset.sq) * q); $('[data-sq]', tr).textContent = _nf.format(s); $('[name=aq]', tr).value = s; }
      for (const tr of $$('tr[data-op]', f)) { const h = opHours({ setup: tr.dataset.setup, run: tr.dataset.run }, q); $('[data-sh]', tr).textContent = _nf.format(h); $('[name=hrs]', tr).value = h; }
      lastQ = q;
    }
    const r = read(), mat = sum(r.lines, l => l.qty * unitCost(getItem(l.itemId))), conv = r.labor.length ? sum(r.labor, l => l.hrs * l.rate + l.hrs * num(wcOf(l.wcId)?.ovhRate)) : num(it.bomOverhead) * q;
    const std = stdCostOf(it).total * q, act = mat + conv;
    $('[data-mc-sum]', f).innerHTML = `Biaya aktual <b>${money(act)}</b> (${money(q ? act / q : 0)}/unit) · standar ${money(std)} · selisih <b class="${act - std > 0.5 ? 'neg' : ''}">${money(act - std)}</b>`;
  };
  f.addEventListener('input', draw); draw();
  $('[data-ok]', m.el).onclick = async () => {
    const r = read(); if (!(r.qty > 0)) return toast('Jumlah jadi harus lebih dari 0', 'err');
    if (!await closeGuard([r.date])) return;
    if (itemTracking(it) !== 'none') toast('Produk ini dilacak per lot/seri — lengkapi lot di dokumen produksi setelah disimpan');
    try { await commitBatch(moCompleteOps(o, r), 'Selesaikan ' + o.number); toast('Produksi dicatat'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}

CLICK_EXT.push(
  ['[data-wc-new]', (x, e, { W }) => W(() => openWorkCenter(null))], ['[data-wc-edit]', (x, e, { W }) => W(() => openWorkCenter(x.dataset.wcEdit))],
  ['[data-rt-edit]', (x, e, { W }) => W(() => openRouting(x.dataset.rtEdit))],
  ['[data-mo-new]', (x, e, { W }) => W(() => openMfgOrder(null))], ['[data-mo-edit]', (x, e, { W }) => W(() => openMfgOrder(x.dataset.moEdit))],
  ['[data-mo-done]', (x, e, { W }) => W(() => moComplete(x.dataset.moDone))],
  ['[data-mo-rel]', (x, e, { W }) => W(async () => { const o = byId('mfgOrders', x.dataset.moRel); try { await putRecord('mfgOrders', { ...o, status: 'released', releasedAt: todayISO() }); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-mo-cancel]', (x, e, { W }) => W(async () => { const o = byId('mfgOrders', x.dataset.moCancel); if (!o || !await confirmDialog(`Batalkan ${esc(o.number)}?`, { okText: 'Batalkan', danger: true })) return; try { await putRecord('mfgOrders', { ...o, status: 'cancelled' }); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-std-fill]', (x, e, { W }) => W(async () => {
    const ops = DB.items.filter(i => i.type === 'inventory' && !num(i.stdPrice) && num(i.cost) > 0 && DB.items.some(p => (p.bom || []).some(c => c.itemId === i.id))).map(i => ({ coll: 'items', data: { ...i, stdPrice: num(i.cost) } }));
    if (!ops.length) return toast('Tidak ada yang perlu diisi'); try { await commitBatch(ops, 'Isi harga standar'); toast(`${ops.length} harga standar diisi`); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  })],
);
document.addEventListener('change', async e => {
  const el = e.target.closest?.('[data-std-price]'); if (!el) return;
  const it = getItem(el.dataset.stdPrice); if (!it) return;
  try { await putRecord('items', { ...it, stdPrice: num(el.value) }); toast('Harga standar disimpan'); } catch (err) { toast(errMsg(err), 'err'); }
});
document.addEventListener('submit', e => {
  const f = e.target.closest?.('[data-var-f]'); if (!f) return; e.preventDefault();
  setQuery({ from: f.from.value, to: f.to.value, p: '' });
});
{ const prev = typeof extraTodos === 'function' ? extraTodos : () => [];
  extraTodos = function () {
    const items = prev(); if (!(DB.mfgOrders || []).length) return items;
    const late = mfgSchedule().rows.filter(r => r.late);
    if (late.length) items.push(`${icon('box', 16)} <span><b>${late.length} perintah produksi</b> diperkirakan melewati jatuh tempo</span><a class="btn sm" href="#/mfg?v=sched">Lihat</a>`);
    return items;
  };
}
