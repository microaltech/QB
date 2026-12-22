'use strict';
/* =========================================================
   Batch X: paket audit (PBC, kertas kerja, sampling),
   aturan otomatisasi "jika–maka", kepatuhan UU PDP
   ========================================================= */

/* ---------------------------------------------------------
   Paket audit
   --------------------------------------------------------- */
const PBC_DEFAULT = [
  ['akta', 'Akta pendirian & perubahan, SK Kemenkumham, NIB, NPWP', ''], ['rups', 'Notulen RUPS & rapat direksi tahun berjalan', ''],
  ['bank', 'Rekening koran semua rekening per akhir tahun + rekonsiliasi bank', '#/reconcile'], ['konfbank', 'Surat konfirmasi bank (saldo, pinjaman, jaminan)', ''],
  ['ar', 'Daftar umur piutang & konfirmasi piutang', '#/report/ar_aging'], ['ap', 'Daftar umur utang & konfirmasi utang', '#/report/ap_aging'],
  ['inv', 'Berita acara stok opname & daftar nilai persediaan', '#/report/inv_val'], ['fa', 'Daftar aset tetap, penambahan/pelepasan & penyusutan', '#/report/asset_reg'],
  ['loan', 'Perjanjian pinjaman/leasing & jadwal angsuran', '#/report/loan_sched'], ['lease', 'Kontrak sewa (PSAK 73)', '#/report/lease_note'],
  ['taxm', 'SPT Masa PPN & PPh 12 masa + bukti setor', '#/tax'], ['taxy', 'SPT Tahunan PPh Badan tahun lalu & draf tahun ini', '#/tax?view=spt1771'],
  ['payroll', 'Rekap gaji, BPJS, bukti potong 1721-A1', '#/payroll'], ['tb', 'Neraca saldo & buku besar', '#/report/tb'],
  ['adj', 'Daftar jurnal penyesuaian & koreksi', '#/journals'], ['contract', 'Kontrak penjualan/pembelian yang signifikan', '#/contracts'],
  ['related', 'Daftar pihak berelasi & transaksinya', ''], ['legal', 'Daftar perkara hukum / kontinjensi', ''], ['subsequent', 'Peristiwa setelah tanggal neraca', ''], ['rep', 'Surat representasi manajemen', ''],
];
const PBC_ST = { req: ['Diminta', 'st-draft'], wip: ['Disiapkan', 'st-pending'], done: ['Diserahkan', 'st-paid'], na: ['Tidak relevan', 'st-void'] };
const SAMPLE_POP = { invoices: ['Faktur penjualan', 'invoice'], salesReceipts: ['Kuitansi penjualan', 'salesReceipt'], bills: ['Tagihan pemasok', 'bill'], expenses: ['Pengeluaran', 'expense'], payments: ['Penerimaan pembayaran', 'payment'], billPayments: ['Pembayaran tagihan', 'billPayment'], journals: ['Jurnal umum', 'journal'] };
const SAMPLE_METHOD = { random: 'Acak (dapat diulang dengan seed)', mus: 'Monetary unit sampling (sistematis)', top: 'Nilai terbesar' };
const auditId = y => 'audit-' + y;
function auditRec(year) {
  const a = byId('audits', auditId(year));
  const plan = round2(plSummary(`${year}-01-01`, `${year}-12-31`).income * 0.01);
  return { id: auditId(year), year, pbc: PBC_DEFAULT.map(([k, title, link]) => ({ k, title, link, status: 'req', owner: '', due: '', note: '' })), wp: {}, samples: [], materiality: Math.max(0, Math.round(plan)), ...(a ? structuredClone(a) : {}) };
}
async function saveAudit(a, msg) { try { await putRecord('audits', a); if (msg) toast(msg); refresh(); } catch (e) { toast(errMsg(e), 'err'); } }
/* Kertas kerja: lead schedule akun neraca + uji kecocokan */
function auditLead(year) {
  const end = `${year}-12-31`, beg = `${year - 1}-12-31`, open = balancesMap(null, beg), close = balancesMap(null, end);
  const mv = {}; for (const p of ledger()) { if (p.date < `${year}-01-01` || p.date > end) continue; const m = mv[p.acct] || (mv[p.acct] = { dr: 0, cr: 0 }); m.dr += p.dr; m.cr += p.cr; }
  const check = a => auditCheck(a, end);
  return DB.accounts.filter(a => ATYPE[a.type] && ['asset', 'liability', 'equity'].includes(ATYPE[a.type].cls) && (Math.abs(open[a.id] || 0) > 0.004 || Math.abs(close[a.id] || 0) > 0.004 || mv[a.id]))
    .map(a => { const o = open[a.id] || 0, c = close[a.id] || 0; return { a, open: o, dr: round2(mv[a.id]?.dr || 0), cr: round2(mv[a.id]?.cr || 0), close: c, chg: o ? round2((c - o) / Math.abs(o) * 100) : null, chk: check(a) }; })
    .sort((x, y) => String(x.a.code).localeCompare(String(y.a.code)));
}
function auditCheck(a, end) {
  const bal = acctBalance(a.id, null, end);
  if (a.type === 'bank') {
    const r = DB.reconciliations.filter(x => x.acct === a.id && x.status === 'done' && x.statementDate <= end).sort((x, y) => y.statementDate.localeCompare(x.statementDate))[0];
    if (!r) return { ok: false, text: 'Belum pernah direkonsiliasi' };
    if (r.statementDate < monthStart(end)) return { ok: false, text: `Rekonsiliasi terakhir ${fmtDate(r.statementDate)}` };
    const diff = round2(acctBalance(a.id, null, r.statementDate) - num(r.endingBalance));
    return { ok: Math.abs(diff) < 0.01, text: Math.abs(diff) < 0.01 ? `Cocok dengan rekening koran ${fmtDate(r.statementDate)}` : `Selisih ${money(diff)} dengan rekening koran` };
  }
  if (a.type === 'ar' || a.type === 'ap') {
    const un = round2(sum(ledger().filter(p => p.acct === a.id && p.date <= end && p.type === 'journal' && !p.name), p => a.type === 'ar' ? p.dr - p.cr : p.cr - p.dr));
    return { ok: Math.abs(un) < 0.01, text: Math.abs(un) < 0.01 ? 'Buku besar pembantu cocok' : `${money(un)} jurnal tanpa ${a.type === 'ar' ? 'pelanggan' : 'pemasok'}` };
  }
  if (a.type === 'inventory' && a.sys === 'inventory') {
    if (end < todayISO()) return { ok: null, text: 'Bandingkan dengan BA stok opname per tanggal neraca' };
    const val = round2(sum(DB.items.filter(i => i.type === 'inventory'), i => qtyOnHand(i) * num(i.cost))), diff = round2(bal - val);
    return { ok: Math.abs(diff) < 1, text: Math.abs(diff) < 1 ? 'Cocok dengan nilai persediaan' : `Selisih ${money(diff)} dengan nilai persediaan` };
  }
  if (a.type === 'fa' && DB.assets.some(x => x.assetAcct === a.id || x.accumAcct === a.id)) {
    const isAcc = DB.assets.some(x => x.accumAcct === a.id), ym = end.slice(0, 7);
    const reg = round2(sum(DB.assets.filter(x => (isAcc ? x.accumAcct : x.assetAcct) === a.id && x.acquisitionDate <= end && !(x.disposed?.date && x.disposed.date <= end)), x => isAcc ? -(num(x.openingAccum) + sum([...depPosted(x.id)].filter(([m]) => m <= ym), ([, v]) => v)) : num(x.cost)));
    const diff = round2(bal - reg);
    return { ok: Math.abs(diff) < 1, text: Math.abs(diff) < 1 ? 'Cocok dengan daftar aset' : `Selisih ${money(diff)} dengan daftar aset` };
  }
  return { ok: null, text: '' };
}
/* PRNG ber-seed agar sampel dapat direproduksi auditor */
function auRng(seed) { let t = seed >>> 0; return () => { t += 0x6D2B79F5; let r = Math.imul(t ^ (t >>> 15), 1 | t); r ^= r + Math.imul(r ^ (r >>> 7), 61 | r); return ((r ^ (r >>> 14)) >>> 0) / 4294967296; }; }
function auPopulation(pop, year, min = 0) {
  const [, type] = SAMPLE_POP[pop], from = `${year}-01-01`, to = `${year}-12-31`;
  const amt = d => type === 'journal' ? sum(d.lines || [], l => num(l.debit)) : ['payment', 'billPayment'].includes(type) ? paymentAmount(d) * fx(d) : ['invoice', 'salesReceipt'].includes(type) ? salesTotals(d).total * fx(d) : purchaseTotals(d).total * fx(d);
  return DB[pop].filter(d => d.date >= from && d.date <= to && !d.void).map(d => ({ type, id: d.id, num: d.number || '', date: d.date, amount: round2(amt(d)), party: partyName(null, d.customerId || d.vendorId || d.payeeId) || d.payee || d.memo || '' })).filter(x => Math.abs(x.amount) >= min);
}
function auDrawSample(items, method, n, seed, keyAbove = 0) {
  const key = keyAbove > 0 ? items.filter(x => Math.abs(x.amount) >= keyAbove) : [], rest = items.filter(x => !key.includes(x)), rnd = auRng(seed);
  n = Math.max(0, Math.min(n, rest.length));
  let pick = [];
  if (method === 'top') pick = [...rest].sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount)).slice(0, n);
  else if (method === 'mus') {
    const sorted = [...rest].sort((a, b) => a.date.localeCompare(b.date) || a.num.localeCompare(b.num)), tot = sum(sorted, x => Math.abs(x.amount));
    if (tot > 0 && n) { const step = tot / n; let next = rnd() * step, cum = 0; for (const x of sorted) { cum += Math.abs(x.amount); if (cum > next) { pick.push(x); while (next < cum) next += step; } } }
  } else { const a = [...rest]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } pick = a.slice(0, n); }
  return [...key.map(x => ({ ...x, key: true })), ...pick].map(x => ({ ...x, result: '', note: '' }));
}
function pageAuditPack(params) {
  const year = +(params.y || (+todayISO().slice(0, 4) - (+todayISO().slice(5, 7) <= 4 ? 1 : 0))), view = params.v || 'pbc', A = auditRec(year), w = can('write'), me = API.user?.name || 'Saya';
  const yearSel = `<select class="input" name="y">${[0, 1, 2].map(i => +todayISO().slice(0, 4) - i).map(y => `<option ${y === year ? 'selected' : ''}>${y}</option>`).join('')}</select>`;
  const seg = `<nav class="seg">${[['pbc', 'Daftar PBC'], ['wp', 'Kertas kerja saldo'], ['sample', 'Sampling']].map(([k, l]) => `<a href="#/audit-pack?y=${year}&v=${k}" class="${k === view ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  const head = pageHead('Paket Audit', `<button class="btn" data-au-xlsx="${year}">${icon('download', 16)} Unduh paket (Excel)</button>`, 'Siapkan bahan untuk auditor eksternal: daftar dokumen yang diminta (PBC), kertas kerja saldo dengan uji kecocokan dan paraf, serta pemilihan sampel transaksi.') + tabs(ACCT_TABS, '#/audit-pack') +
    `<div class="filters" data-filters>${yearSel}<input type="hidden" name="v" value="${view}"><div class="grow"></div><label class="inline-field"><span>Materialitas</span><input class="input num" type="number" data-au-mat value="${A.materiality}" style="width:150px" ${w ? '' : 'disabled'}></label></div>` + seg;
  afterRender(root => {
    const mat = $('[data-au-mat]', root); if (mat) mat.onchange = () => saveAudit({ ...auditRec(year), materiality: num(mat.value) }, 'Materialitas disimpan');
    const t = $('[data-pbc]', root); if (t) t.addEventListener('change', e => {
      const tr = e.target.closest('tr[data-k]'); if (!tr) return; const a = auditRec(year), it = a.pbc.find(x => x.k === tr.dataset.k); if (!it) return;
      it[e.target.name] = e.target.value; saveAudit(a);
    });
    const s = $('[data-smp-items]', root); if (s) s.addEventListener('change', e => {
      const tr = e.target.closest('tr[data-i]'); if (!tr) return; const a = auditRec(year), sm = a.samples.find(x => x.id === s.dataset.smpItems), it = sm?.items[+tr.dataset.i]; if (!it) return;
      it[e.target.name] = e.target.value; it.by = me; saveAudit(a);
    });
  });
  if (view === 'pbc') {
    const done = A.pbc.filter(x => x.status === 'done' || x.status === 'na').length;
    return head + `<div class="kpis row"><div class="kpi"><span>Kemajuan PBC</span><b>${done} / ${A.pbc.length}</b></div><div class="kpi"><span>Belum diserahkan</span><b>${A.pbc.filter(x => x.status === 'req' || x.status === 'wip').length}</b></div><div class="kpi"><span>Lewat tenggat</span><b class="neg">${A.pbc.filter(x => x.due && x.due < todayISO() && ['req', 'wip'].includes(x.status)).length}</b></div></div>
      <div class="card"><table class="table" data-pbc><thead><tr><th>Dokumen yang diminta</th><th style="width:150px">Status</th><th style="width:150px">PIC</th><th style="width:150px">Tenggat</th><th>Catatan</th></tr></thead><tbody>${A.pbc.map(x => `<tr data-k="${esc(x.k)}"><td>${esc(x.title)}${x.link ? ` <a class="small" href="${x.link}">buka</a>` : ''}</td>
        <td><select class="input" name="status" ${w ? '' : 'disabled'}>${Object.entries(PBC_ST).map(([k, [l]]) => `<option value="${k}" ${k === x.status ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
        <td><input class="input" name="owner" value="${esc(x.owner)}" ${w ? '' : 'disabled'}></td><td><input class="input" type="date" name="due" value="${esc(x.due)}" ${w ? '' : 'disabled'}></td><td><input class="input" name="note" value="${esc(x.note)}" ${w ? '' : 'disabled'}></td></tr>`).join('')}</tbody></table>
        ${w ? `<div class="filters"><button class="btn sm" data-pbc-add="${year}">${icon('plus', 14)} Tambah dokumen</button><div class="grow"></div><button class="btn sm" data-pbc-csv="${year}">${icon('download', 14)} CSV untuk auditor</button></div>` : ''}</div>`;
  }
  if (view === 'wp') {
    const rows = auditLead(year), mat = num(A.materiality);
    const ok = rows.filter(r => r.chk.ok === false).length, signed = rows.filter(r => A.wp[r.a.id]?.prep).length, rev = rows.filter(r => A.wp[r.a.id]?.rev).length;
    return head + `<div class="kpis row"><div class="kpi"><span>Akun neraca</span><b>${rows.length}</b></div><div class="kpi"><span>Uji kecocokan bermasalah</span><b class="${ok ? 'neg' : ''}">${ok}</b></div><div class="kpi"><span>Disiapkan</span><b>${signed}</b></div><div class="kpi"><span>Direviu</span><b>${rev}</b></div></div>` +
      dataTable([{ h: 'Akun', f: r => `<a href="#/account/${r.a.id}">${esc(acctLabel(r.a))}</a>` }, { h: `Saldo ${year - 1}`, cls: 'num', f: r => money(r.open, false) }, { h: 'Debit', cls: 'num', f: r => money(r.dr, false) }, { h: 'Kredit', cls: 'num', f: r => money(r.cr, false) },
        { h: `Saldo ${year}`, cls: 'num', f: r => `<b>${money(r.close, false)}</b>` }, { h: 'Perubahan', cls: 'num', f: r => r.chg == null ? '' : `<span class="${Math.abs(r.chg) > 20 && Math.abs(r.close - r.open) >= mat ? 'neg' : 'muted'}">${r.chg > 0 ? '+' : ''}${_nf.format(r.chg)}%</span>` },
        { h: 'Uji kecocokan', f: r => r.chk.text ? `<span class="${r.chk.ok === false ? 'neg' : r.chk.ok ? 'pos' : 'muted'} small">${r.chk.ok === false ? '✗' : r.chk.ok ? '✓' : '•'} ${esc(r.chk.text)}</span>` : '' },
        { h: 'Paraf', f: r => { const s = A.wp[r.a.id] || {}; return `<div class="small">${s.prep ? `✓ Disiapkan ${esc(s.prep)} <span class="muted">${fmtDate(s.prepAt)}</span>` : w ? `<button class="btn sm ghost" data-wp-sign="${year}:${r.a.id}:prep">Siapkan</button>` : ''}<br>${s.rev ? `✓ Direviu ${esc(s.rev)} <span class="muted">${fmtDate(s.revAt)}</span>` : w && s.prep ? `<button class="btn sm ghost" data-wp-sign="${year}:${r.a.id}:rev">Reviu</button>` : ''}</div>`; } },
        { h: 'Catatan', f: r => w ? `<button class="icon-btn" title="Catatan" data-wp-note="${year}:${r.a.id}">${icon('edit', 14)}</button>${A.wp[r.a.id]?.note ? `<div class="muted small">${esc(A.wp[r.a.id].note)}</div>` : ''}` : esc(A.wp[r.a.id]?.note || '') }], rows, { empty: 'Belum ada saldo neraca.' }) +
      `<p class="muted small">Perubahan ditandai merah bila > 20% dan di atas materialitas. Pengujian: bank dengan rekonsiliasi terakhir, piutang/utang dengan jurnal tanpa pihak, persediaan dengan nilai stok, aset tetap dengan daftar aset.</p>`;
  }
  const sel = A.samples.find(s => s.id === params.s) || A.samples.at(-1);
  return head + `<div class="grid g2"><form class="card stack-form" data-smp-f><h3>Ambil sampel baru</h3><div class="grid g2">
      ${field('Populasi', `<select class="input" name="pop">${Object.entries(SAMPLE_POP).map(([k, [l]]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${field('Metode', `<select class="input" name="method">${Object.entries(SAMPLE_METHOD).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}
      ${field('Jumlah sampel (di luar item kunci)', `<input class="input num" type="number" name="n" value="25" min="1" max="500">`)}${field('Nilai minimum', `<input class="input num" type="number" name="min" value="0">`)}
      ${field('Seed', `<input class="input num" type="number" name="seed" value="${Math.floor(Math.random() * 1e6)}">`)}<label class="check" style="align-self:end"><input type="checkbox" name="key" checked> Selalu ambil item ≥ materialitas</label></div>
      ${w ? `<button class="btn primary" type="button" data-smp-go="${year}">Ambil sampel</button>` : ''}</form>
    <div class="card"><h3>Sampel tersimpan</h3>${A.samples.length ? `<table class="table compact">${A.samples.map(s => `<tr><td><a href="#/audit-pack?y=${year}&v=sample&s=${s.id}">${esc(SAMPLE_POP[s.pop][0])}</a><div class="muted small">${esc(SAMPLE_METHOD[s.method])} · seed ${s.seed} · ${fmtDate(s.at)} · ${esc(s.by || '')}</div></td><td class="num">${s.items.length} dari ${s.popCount}</td><td class="num">${s.items.filter(i => i.result).length} diuji</td></tr>`).join('')}</table>` : '<p class="muted">Belum ada sampel.</p>'}</div></div>` +
    (sel ? `<h3>${esc(SAMPLE_POP[sel.pop][0])} — ${sel.items.length} sampel dari ${sel.popCount} (${money(sel.popTotal)})</h3>
      <div class="filters"><span class="muted small">Pengecualian: <b class="${sel.items.some(i => i.result === 'exc') ? 'neg' : ''}">${sel.items.filter(i => i.result === 'exc').length}</b></span><div class="grow"></div><button class="btn sm" data-smp-csv="${year}:${sel.id}">${icon('download', 14)} CSV</button>${w ? `<button class="btn sm ghost danger-text" data-smp-del="${year}:${sel.id}">${icon('trash', 14)} Hapus sampel</button>` : ''}</div>
      <div class="card"><table class="table" data-smp-items="${sel.id}"><thead><tr><th>#</th><th>Tanggal</th><th>Dokumen</th><th>Pihak</th><th class="num">Nilai</th><th style="width:160px">Hasil uji</th><th>Catatan</th></tr></thead><tbody>${sel.items.map((x, i) => `<tr data-i="${i}"><td>${i + 1}${x.key ? ' <span class="pill st-pending" title="Item kunci di atas materialitas">K</span>' : ''}</td><td>${fmtDate(x.date)}</td><td><a href="#" data-open="${x.type}" data-id="${x.id}">${esc(x.num)}</a></td><td>${esc(x.party)}</td><td class="num">${money(x.amount, false)}</td>
        <td><select class="input" name="result" ${w ? '' : 'disabled'}><option value="">Belum diuji</option><option value="ok" ${x.result === 'ok' ? 'selected' : ''}>Sesuai</option><option value="exc" ${x.result === 'exc' ? 'selected' : ''}>Pengecualian</option></select></td><td><input class="input" name="note" value="${esc(x.note || '')}" ${w ? '' : 'disabled'}></td></tr>`).join('')}</tbody></table></div>` : '');
}
function auditTakeSample(year) {
  const f = $('[data-smp-f]'); if (!f) return;
  const a = auditRec(year), pop = f.pop.value, popItems = auPopulation(pop, year, num(f.min.value));
  if (!popItems.length) return toast('Populasi kosong pada tahun ini', 'err');
  const items = auDrawSample(popItems, f.method.value, Math.max(1, Math.min(500, +f.n.value || 25)), +f.seed.value || 1, f.key.checked ? num(a.materiality) : 0);
  const s = { id: uid(), pop, method: f.method.value, n: +f.n.value, seed: +f.seed.value || 1, min: num(f.min.value), popCount: popItems.length, popTotal: round2(sum(popItems, x => x.amount)), at: todayISO(), by: API.user?.name || '', items };
  a.samples = [...a.samples, s];
  saveAudit(a, `${items.filter(x => !x.key).length} sampel${items.some(x => x.key) ? ` + ${items.filter(x => x.key).length} item kunci` : ''} diambil`).then(() => { location.hash = `#/audit-pack?y=${year}&v=sample&s=${s.id}`; });
}
function auditXlsx(year) {
  const A = auditRec(year), lead = auditLead(year), tb = balancesMap(`${year}-01-01`, `${year}-12-31`), bs = balancesMap(null, `${year}-12-31`), co = DB.company.legalName || DB.company.name;
  const sheets = [
    { name: 'PBC', rows: [[`Daftar PBC ${co} — ${year}`], ['Dokumen', 'Status', 'PIC', 'Tenggat', 'Catatan'], ...A.pbc.map(x => [x.title, PBC_ST[x.status][0], x.owner, x.due, x.note])], bold: [0, 1], widths: [60, 14, 18, 12, 40] },
    { name: 'Lead schedule', rows: [[`Kertas kerja saldo ${year} · materialitas ${A.materiality}`], ['Kode', 'Akun', `Saldo ${year - 1}`, 'Debit', 'Kredit', `Saldo ${year}`, 'Uji kecocokan', 'Disiapkan', 'Direviu', 'Catatan'],
      ...lead.map(r => [r.a.code, r.a.name, r.open, r.dr, r.cr, r.close, r.chk.text, A.wp[r.a.id]?.prep || '', A.wp[r.a.id]?.rev || '', A.wp[r.a.id]?.note || ''])], bold: [0, 1], widths: [10, 36, 16, 16, 16, 16, 40, 14, 14, 30] },
    { name: 'Neraca saldo', rows: [[`Neraca saldo ${year}`], ['Kode', 'Akun', 'Tipe', 'Saldo akhir', 'Mutasi tahun berjalan'], ...DB.accounts.filter(a => Math.abs(bs[a.id] || 0) > 0.004 || Math.abs(tb[a.id] || 0) > 0.004).map(a => [a.code, a.name, ATYPE[a.type]?.label || a.type, ATYPE[a.type] && ['asset', 'liability', 'equity'].includes(ATYPE[a.type].cls) ? bs[a.id] : '', tb[a.id]])], bold: [0, 1], widths: [10, 36, 20, 16, 16] },
    { name: 'Buku besar', rows: [['Tanggal', 'No.', 'Jenis', 'Kode akun', 'Akun', 'Pihak', 'Keterangan', 'Debit', 'Kredit'], ...ledger().filter(p => p.date >= `${year}-01-01` && p.date <= `${year}-12-31`).map(p => { const a = getAcct(p.acct) || {}; return [p.date, p.num || '', p.type, a.code || '', a.name || '', p.name || '', p.memo || '', p.dr, p.cr]; })], bold: [0], widths: [11, 12, 12, 10, 30, 24, 36, 14, 14] },
    ...A.samples.map((s, i) => ({ name: `Sampel ${i + 1}`, rows: [[`${SAMPLE_POP[s.pop][0]} · ${SAMPLE_METHOD[s.method]} · seed ${s.seed} · ${s.items.length} dari ${s.popCount}`], ['Tanggal', 'Dokumen', 'Pihak', 'Nilai', 'Item kunci', 'Hasil', 'Catatan'], ...s.items.map(x => [x.date, x.num, x.party, x.amount, x.key ? 'Ya' : '', x.result === 'ok' ? 'Sesuai' : x.result === 'exc' ? 'Pengecualian' : '', x.note || ''])], bold: [0, 1], widths: [11, 14, 28, 16, 10, 14, 36] })),
  ];
  downloadBlob(`paket-audit-${year}.xlsx`, xlsxBlob(sheets));
}

/* ---------------------------------------------------------
   Aturan otomatisasi "jika–maka"
   --------------------------------------------------------- */
const AU_COLLS = { invoices: 'Faktur penjualan', salesReceipts: 'Kuitansi penjualan', estimates: 'Penawaran', salesOrders: 'Pesanan penjualan', bills: 'Tagihan pemasok', expenses: 'Pengeluaran', purchaseOrders: 'Pesanan pembelian', payments: 'Penerimaan pembayaran', billPayments: 'Pembayaran tagihan', customers: 'Pelanggan', vendors: 'Pemasok', items: 'Produk', journals: 'Jurnal umum', expenseClaims: 'Klaim biaya' };
const AU_ON = { create: 'dibuat', update: 'diubah', any: 'dibuat atau diubah', daily: 'diperiksa setiap hari' };
const AU_FIELDS = { '$total': 'Total dokumen', '$balance': 'Sisa belum dibayar', '$overdueDays': 'Hari lewat jatuh tempo', '$party': 'Pelanggan/pemasok (ID)', status: 'Status', memo: 'Memo', number: 'Nomor', dueDate: 'Jatuh tempo', name: 'Nama', email: 'Email', creditLimit: 'Batas kredit', reorderPoint: 'Titik pesan ulang', _custom: 'Kolom lain…' };
const AU_OPS = { '>': 'lebih dari', '>=': '≥', '<': 'kurang dari', '<=': '≤', '=': 'sama dengan', '!=': 'tidak sama dengan', contains: 'mengandung', empty: 'kosong', notEmpty: 'terisi', changed: 'berubah' };
const AU_ACTS = { notify: 'Kirim notifikasi push', email: 'Kirim email', flag: 'Tandai untuk ditindaklanjuti', setField: 'Ubah kolom', webhook: 'Panggil webhook' };
const AU_PRESETS = [
  { name: 'Faktur besar → notifikasi pemilik', trigger: { coll: 'invoices', on: 'create' }, conds: [{ field: '$total', op: '>', value: '50000000' }], actions: [{ type: 'notify', text: 'Faktur {number} untuk {party} senilai {total}', roles: ['admin'] }] },
  { name: 'Faktur lewat jatuh tempo 30 hari → tandai', trigger: { coll: 'invoices', on: 'daily' }, conds: [{ field: '$overdueDays', op: '>=', value: '30' }, { field: '$balance', op: '>', value: '0' }], actions: [{ type: 'flag', text: 'Faktur {number} ({party}) lewat 30 hari, sisa belum dibayar' }, { type: 'notify', text: 'Faktur {number} {party} lewat jatuh tempo 30 hari' }] },
  { name: 'Tagihan > Rp10 juta → tandai perlu reviu', trigger: { coll: 'bills', on: 'create' }, conds: [{ field: '$total', op: '>', value: '10000000' }], actions: [{ type: 'flag', text: 'Tagihan {number} dari {party} {total} perlu direviu' }] },
  { name: 'Pengeluaran tanpa memo → tandai', trigger: { coll: 'expenses', on: 'any' }, conds: [{ field: 'memo', op: 'empty', value: '' }], actions: [{ type: 'flag', text: 'Pengeluaran {number} {total} belum ada keterangan' }] },
  { name: 'Pelanggan baru → webhook CRM', trigger: { coll: 'customers', on: 'create' }, conds: [], actions: [{ type: 'webhook', url: 'https://' }] },
];
const auRuleText = r => `Jika <b>${esc(AU_COLLS[r.trigger?.coll] || '?')}</b> ${AU_ON[r.trigger?.on || 'any']}${(r.conds || []).length ? ' dan ' + r.conds.map(c => `${esc(AU_FIELDS[c.field] || c.field)} ${AU_OPS[c.op] || c.op}${['empty', 'notEmpty', 'changed'].includes(c.op) ? '' : ' ' + esc(c.value)}`).join(r.match === 'any' ? ' <i>atau</i> ' : ' <i>dan</i> ') : ''} → ${(r.actions || []).map(a => esc(AU_ACTS[a.type] || a.type)).join(', ')}`;
function pageAutomations() {
  const admin = can('admin'), rules = DB.automations || [];
  afterRender(async root => {
    const box = $('[data-au-log]', root); if (!box) return;
    if (!isRemote()) { box.innerHTML = '<p class="muted">Aturan otomatisasi berjalan di server; aktifkan mode server/sinkronisasi untuk memakainya.</p>'; return; }
    try { const r = await apiFetch('GET', '/automations/log?limit=50'); box.innerHTML = r.log.length ? dataTable([{ h: 'Waktu', f: x => fmtTime(x.at) }, { h: 'Aturan', f: x => esc(x.rule_name) }, { h: 'Dokumen', f: x => esc(AU_COLLS[x.coll] || x.coll) + ' · ' + esc(x.rec_id) }, { h: 'Hasil', f: x => `<span class="${x.status === 'ok' ? '' : 'neg'}">${esc(x.detail)}</span>` }], r.log) : '<p class="muted">Belum ada aturan yang berjalan.</p>'; } catch (e) { box.innerHTML = `<p class="neg">${esc(errMsg(e))}</p>`; }
  });
  const flagged = auFlagged();
  return pageHead('Aturan Otomatisasi', admin ? `<button class="btn" data-au-preset>Dari templat</button><button class="btn primary" data-au-new>${icon('plus', 16)} Aturan baru</button>` : '', 'Jika suatu kondisi terpenuhi saat data disimpan (atau saat pemeriksaan harian), jalankan aksi: notifikasi, email, tandai dokumen, ubah kolom, atau panggil webhook.') + settingsTabs('#/automations') +
    dataTable([{ h: 'Aturan', f: r => `<a href="#" data-au-edit="${r.id}"><b>${esc(r.name)}</b></a><div class="muted small">${auRuleText(r)}</div>` }, { h: 'Status', f: r => r.active === false ? '<span class="pill st-void">Nonaktif</span>' : '<span class="pill st-paid">Aktif</span>' },
      { h: '', f: r => admin ? `<button class="btn sm ghost" data-au-toggle="${r.id}">${r.active === false ? 'Aktifkan' : 'Nonaktifkan'}</button>` : '' }], rules, { empty: 'Belum ada aturan. Mulai dari templat untuk contoh umum.' }) +
    (flagged.length ? `<h3>Dokumen bertanda (${flagged.length})</h3>` + dataTable([{ h: 'Dokumen', f: x => `<a href="#" data-open="${x.type}" data-id="${x.d.id}">${esc(AU_COLLS[x.coll])} ${esc(x.d.number || x.d.name || '')}</a>` }, { h: 'Tanda', f: x => x.d.autoFlags.map(f => esc(f.text)).join('<br>') }, { h: 'Sejak', f: x => fmtTime(x.d.autoFlags.at(-1).at) }, { h: '', f: x => can('write') ? `<button class="btn sm ghost" data-au-clear="${x.coll}:${x.d.id}">Selesai</button>` : '' }], flagged) : '') +
    `<div class="filters"><h3>Riwayat eksekusi</h3><div class="grow"></div>${admin && isRemote() ? '<button class="btn sm" data-au-daily>Jalankan aturan harian sekarang</button>' : ''}</div><div data-au-log><p class="muted">Memuat…</p></div>`;
}
function auFlagged() {
  const out = [];
  for (const coll of Object.keys(AU_COLLS)) for (const d of DB[coll] || []) if (d.autoFlags?.length) { const type = Object.entries(COLLECTION).find(([, c]) => c === coll)?.[0]; out.push({ coll, type, d }); }
  return out.sort((a, b) => String(b.d.autoFlags.at(-1).at).localeCompare(String(a.d.autoFlags.at(-1).at)));
}
function auCondRow(c = {}) {
  const custom = c.field && !AU_FIELDS[c.field];
  return `<tr><td><select class="input" name="cField">${Object.entries(AU_FIELDS).map(([k, l]) => `<option value="${k}" ${(custom ? '_custom' : c.field) === k ? 'selected' : ''}>${l}</option>`).join('')}</select><input class="input" name="cPath" placeholder="nama kolom, mis. refNo" value="${custom ? esc(c.field) : ''}" style="${custom ? '' : 'display:none'}"></td>
    <td><select class="input" name="cOp">${Object.entries(AU_OPS).map(([k, l]) => `<option value="${k}" ${c.op === k ? 'selected' : ''}>${l}</option>`).join('')}</select></td><td><input class="input" name="cVal" value="${esc(c.value ?? '')}"></td><td><button type="button" class="icon-btn" data-row-del>${icon('trash', 14)}</button></td></tr>`;
}
function auActRow(a = { type: 'notify' }) {
  const p = (n, ph, v = '') => `<input class="input" name="${n}" placeholder="${ph}" value="${esc(v)}">`;
  const extra = { notify: p('aText', 'Pesan, mis. Faktur {number} {party} {total}', a.text), email: p('aTo', 'penerima@contoh.co.id', a.to) + p('aText', 'Isi email', a.text), flag: p('aText', 'Keterangan tanda', a.text), setField: p('aField', 'kolom', a.field) + p('aValue', 'nilai', a.value), webhook: p('aUrl', 'https://…', a.url) }[a.type] || '';
  return `<tr><td style="width:220px"><select class="input" name="aType">${Object.entries(AU_ACTS).map(([k, l]) => `<option value="${k}" ${a.type === k ? 'selected' : ''}>${l}</option>`).join('')}</select></td><td class="au-act">${extra}</td><td><button type="button" class="icon-btn" data-row-del>${icon('trash', 14)}</button></td></tr>`;
}
function openAutomation(id, preset) {
  const src = id ? byId('automations', id) : null, r = src ? structuredClone(src) : structuredClone(preset || { name: '', active: true, trigger: { coll: 'invoices', on: 'create' }, match: 'all', conds: [{ field: '$total', op: '>', value: '' }], actions: [{ type: 'notify' }] });
  const m = openModal({ title: src ? 'Ubah aturan' : 'Aturan baru', size: 'xl', body: `<form data-au-f class="stack-form">
      <div class="grid g3">${field('Nama aturan *', `<input class="input" name="name" value="${esc(r.name)}">`)}${field('Jika dokumen', `<select class="input" name="coll">${Object.entries(AU_COLLS).map(([k, l]) => `<option value="${k}" ${r.trigger.coll === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}${field('Pemicu', `<select class="input" name="on">${Object.entries(AU_ON).map(([k, l]) => `<option value="${k}" ${(r.trigger.on || 'any') === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}</div>
      <h4>Kondisi <select class="input inline" name="match" style="width:auto"><option value="all" ${r.match !== 'any' ? 'selected' : ''}>semua terpenuhi</option><option value="any" ${r.match === 'any' ? 'selected' : ''}>salah satu terpenuhi</option></select></h4>
      <table class="table compact"><tbody data-conds>${(r.conds || []).map(auCondRow).join('')}</tbody></table><button type="button" class="btn sm" data-c-add style="width:auto;align-self:flex-start">${icon('plus', 14)} Kondisi</button>
      <h4>Maka</h4><table class="table compact"><tbody data-acts>${(r.actions || []).map(auActRow).join('')}</tbody></table><button type="button" class="btn sm" data-a-add style="width:auto;align-self:flex-start">${icon('plus', 14)} Aksi</button>
      <p class="muted small">Variabel pesan: {number} {party} {total} {date} {due} {status} {memo}. Aturan berjalan sekali saat kondisinya <b>mulai</b> terpenuhi (tidak berulang setiap kali dokumen disimpan); aturan harian berjalan sekali per dokumen.</p>
      <label class="check"><input type="checkbox" name="active" ${r.active !== false ? 'checked' : ''}> Aktif</label><div data-au-test class="small"></div></form>`,
    footer: `<div class="foot-left"><button class="btn ghost" data-close>Batal</button>${src ? `<button class="btn ghost danger-text" data-au-del>${icon('trash', 16)} Hapus</button>` : ''}</div><div class="foot-right">${isRemote() ? '<button class="btn" data-au-try>Uji kondisi</button>' : ''}<button class="btn primary" data-au-ok>Simpan</button></div>` });
  const f = $('[data-au-f]', m.el);
  f.addEventListener('click', e => {
    if (e.target.closest('[data-c-add]')) $('[data-conds]', f).insertAdjacentHTML('beforeend', auCondRow());
    if (e.target.closest('[data-a-add]')) $('[data-acts]', f).insertAdjacentHTML('beforeend', auActRow());
    const d = e.target.closest('[data-row-del]'); if (d) d.closest('tr').remove();
  });
  f.addEventListener('change', e => {
    if (e.target.name === 'cField') $('[name=cPath]', e.target.closest('td')).style.display = e.target.value === '_custom' ? '' : 'none';
    if (e.target.name === 'aType') e.target.closest('tr').outerHTML = auActRow({ type: e.target.value });
  });
  const read = () => ({ ...r, id: r.id || uid(), name: f.name.value.trim(), active: f.active.checked, match: f.match.value, trigger: { coll: f.coll.value, on: f.on.value },
    conds: $$('[data-conds] tr', f).map(tr => ({ field: $('[name=cField]', tr).value === '_custom' ? $('[name=cPath]', tr).value.trim() : $('[name=cField]', tr).value, op: $('[name=cOp]', tr).value, value: $('[name=cVal]', tr).value.trim() })).filter(c => c.field),
    actions: $$('[data-acts] tr', f).map(tr => { const g = n => $(`[name=${n}]`, tr)?.value.trim() || ''; const t = g('aType'); return { notify: { type: t, text: g('aText'), roles: (r.actions || []).find(a => a.type === 'notify')?.roles || null }, email: { type: t, to: g('aTo'), text: g('aText') }, flag: { type: t, text: g('aText') }, setField: { type: t, field: g('aField'), value: g('aValue') }, webhook: { type: t, url: g('aUrl') } }[t]; }) });
  $('[data-au-try]', m.el)?.addEventListener('click', async () => {
    const box = $('[data-au-test]', f); box.textContent = 'Memeriksa…';
    try { const x = await apiFetch('POST', '/automations/test', { rule: read() }); box.innerHTML = `Saat ini <b>${x.count}</b> dokumen memenuhi kondisi${x.sample.length ? ': ' + x.sample.slice(0, 8).map(s => esc(s.number)).join(', ') + (x.count > 8 ? ', …' : '.') : '.'}`; } catch (e) { box.innerHTML = `<span class="neg">${esc(errMsg(e))}</span>`; }
  });
  $('[data-au-ok]', m.el).onclick = async () => {
    const out = read();
    if (!out.name || !out.actions.length) return toast('Isi nama dan minimal satu aksi', 'err');
    const bad = out.actions.find(a => (a.type === 'webhook' && !/^https:\/\/.+\..+/.test(a.url)) || (a.type === 'email' && !/@/.test(a.to)) || (a.type === 'setField' && !/^[A-Za-z]\w*$/.test(a.field)));
    if (bad) return toast(`Lengkapi aksi "${AU_ACTS[bad.type]}"`, 'err');
    try { await putRecord('automations', out); toast('Aturan disimpan'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
  $('[data-au-del]', m.el)?.addEventListener('click', async () => { if (!await confirmDialog('Hapus aturan ini?', { okText: 'Hapus', danger: true })) return; try { await commitBatch([{ coll: 'automations', id: r.id, delete: true }], 'Hapus aturan'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } });
}
function auPresetPicker() {
  const m = openModal({ title: 'Templat aturan', body: `<div class="stack">${AU_PRESETS.map((p, i) => `<button class="card btn-card" data-au-p="${i}" style="text-align:left;width:100%;margin-bottom:8px"><b>${esc(p.name)}</b><div class="muted small">${auRuleText(p)}</div></button>`).join('')}</div>`, footer: '<button class="btn" data-close>Tutup</button>' });
  m.el.addEventListener('click', e => { const b = e.target.closest('[data-au-p]'); if (!b) return; m.close(); openAutomation(null, { ...structuredClone(AU_PRESETS[+b.dataset.auP]), active: true, match: 'all' }); });
}
formExt({ types: ['invoice', 'bill', 'expense', 'salesReceipt', 'purchaseOrder', 'payment'], fields: (type, doc) => doc?.autoFlags?.length ? `<div class="span3 alert warn small">⚑ ${doc.autoFlags.map(f => esc(f.text)).join('<br>⚑ ')}</div>` : '' });

/* ---------------------------------------------------------
   Kepatuhan UU PDP (UU 27/2022)
   --------------------------------------------------------- */
const PDP_SUBJ = { customers: 'Pelanggan', vendors: 'Pemasok', employees: 'Karyawan' };
const PDP_KIND = { access: 'Akses / salinan data', fix: 'Perbaikan data', erase: 'Penghapusan / anonimisasi', withdraw: 'Penarikan persetujuan', object: 'Keberatan / pembatasan pemrosesan' };
const PDP_REQ_ST = { open: ['Diproses', 'st-pending'], done: ['Selesai', 'st-paid'], rejected: ['Ditolak', 'st-void'] };
const PDP_PII = /email|phone|mobile|hp|wa$|whatsapp|address|alamat|npwp|nik|ktp|kk$|passport|birth|lahir|bank|rekening|account(No|Name)|notes|contact|website|photo|gender|religion|agama|family|tanggungan|ptkp|bpjs|emergency/i;
const pdpCfg = () => ({ retentionYears: 10, ...(DB.company.pdp || {}) });
const pdpName = (coll, d) => d?.name || d?.company || d?.id || '';
function pdpLinked(coll, id) {
  const key = { customers: 'customerId', vendors: 'vendorId', employees: 'employeeId' }[coll], out = [];
  for (const c of ALL_COLLECTIONS) for (const d of DB[c] || []) if (d && d[key] === id) out.push({ coll: c, d });
  if (coll === 'employees') for (const r of DB.payruns) if ((r.lines || r.slips || []).some(l => l.employeeId === id)) out.push({ coll: 'payruns', d: r });
  return out;
}
function pdpLastActivity(coll, id) { return pdpLinked(coll, id).reduce((m, x) => (x.d.date && x.d.date > m ? x.d.date : m), ''); }
function pdpExport(coll, id) {
  const d = byId(coll, id); if (!d) return;
  const linked = pdpLinked(coll, id).map(x => ({ jenis: x.coll, nomor: x.d.number || x.d.id, tanggal: x.d.date || '', ...(x.d.total != null ? { total: x.d.total } : {}) }));
  const out = { dibuat: new Date().toISOString(), pengendali: { nama: DB.company.legalName || DB.company.name, npwp: DB.company.npwp || '', alamat: DB.company.address || '' }, kategori_subjek: PDP_SUBJ[coll], data_pribadi: d, persetujuan: d.consent || {}, transaksi_terkait: linked,
    catatan: 'Salinan data pribadi sesuai hak subjek data (UU 27/2022 Pasal 7 & 32). Data transaksi disimpan sesuai kewajiban pembukuan (UU KUP Pasal 28) selama 10 tahun.' };
  download(`data-pribadi-${coll}-${(d.name || id).replace(/[^\w-]+/g, '_')}.json`, JSON.stringify(out, null, 2), 'application/json');
}
function pdpAnonymized(coll, d) {
  const short = d.id.slice(-6).toUpperCase(), out = {};
  for (const [k, v] of Object.entries(d)) out[k] = PDP_PII.test(k) ? (Array.isArray(v) ? [] : typeof v === 'number' ? 0 : typeof v === 'object' && v ? {} : '') : v;
  const label = `Subjek dihapus #${short}`;
  out.name = label; if (out.company && out.company === d.name) out.company = label; if ('company' in d && coll === 'customers' && !d.isCompany) out.company = out.company === d.company && d.company ? d.company : '';
  if ('legalName' in out) out.legalName = label;
  out.consent = {}; out.active = false; out.pdpErased = { at: new Date().toISOString(), by: API.user?.name || '' };
  return out;
}
async function pdpErase(coll, id, reqId) {
  const d = byId(coll, id); if (!d) return;
  const n = pdpLinked(coll, id).length;
  const msg = `Anonimkan data pribadi <b>${esc(pdpName(coll, d))}</b>? Nama diganti kode, kontak/alamat/NPWP/NIK/rekening dikosongkan, persetujuan dicabut.${n ? ` ${n} transaksi terkait <b>tetap disimpan</b> (kewajiban pembukuan 10 tahun) dan akan menampilkan nama anonim.` : ''}${coll === 'employees' ? '<br><b>Perhatian:</b> data gaji & bukti potong wajib disimpan untuk keperluan pajak; anonimkan karyawan hanya setelah masa retensi.' : ''} Tindakan ini tidak dapat dibatalkan.`;
  if (!await confirmDialog(msg, { okText: 'Anonimkan', danger: true })) return;
  const ops = [{ coll, data: pdpAnonymized(coll, d) }];
  const rq = reqId && byId('pdpRequests', reqId); if (rq) ops.push({ coll: 'pdpRequests', data: { ...rq, status: 'done', doneAt: todayISO(), resolution: (rq.resolution ? rq.resolution + ' · ' : '') + 'Data dianonimkan' } });
  try {
    await commitBatch(ops, 'Anonimisasi data pribadi');
    if (isRemote()) { try { const r = await apiFetch('POST', '/pdp/purge', { coll, id, email: d.email || '' }); toast(`Data dianonimkan; ${r.history} versi riwayat lama dihapus`); } catch (e) { toast('Data dianonimkan, tetapi riwayat server belum dibersihkan: ' + errMsg(e), 'err'); } }
    else toast('Data dianonimkan');
    refresh();
  } catch (e) { toast(errMsg(e), 'err'); }
}
function pdpSubjects(q = '') {
  const s = q.trim().toLowerCase(), out = [];
  for (const coll of Object.keys(PDP_SUBJ)) for (const d of DB[coll] || []) if (!s || [d.name, d.company, d.email, d.phone, d.npwp, d.nik].some(v => String(v || '').toLowerCase().includes(s))) out.push({ coll, d });
  return out;
}
function pageMyPrivacy(params) {
  const v = params.v || 'req', admin = can('admin'), w = can('write'), cfg = pdpCfg(), T = todayISO();
  const reqs = DB.pdpRequests.filter(r => r.kind !== 'breach').sort((a, b) => b.received.localeCompare(a.received)), breaches = DB.pdpRequests.filter(r => r.kind === 'breach').sort((a, b) => b.discovered.localeCompare(a.discovered));
  const overdue = reqs.filter(r => r.status === 'open' && r.due < T).length;
  const seg = `<nav class="seg">${[['req', 'Permintaan subjek data'], ['subj', 'Subjek & persetujuan'], ['ret', 'Retensi'], ['breach', 'Insiden kebocoran'], ['ropa', 'Catatan pemrosesan']].map(([k, l]) => `<a href="#/privacy?v=${k}" class="${k === v ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  const head = pageHead('Pelindungan Data Pribadi', '', 'Membantu memenuhi UU 27/2022 tentang Pelindungan Data Pribadi: menangani permintaan subjek data, mencatat persetujuan, menganonimkan data yang tidak lagi diperlukan, mencatat insiden, dan menyusun catatan pemrosesan.') + settingsTabs('#/privacy') +
    `<div class="kpis row"><div class="kpi"><span>Subjek data</span><b>${Object.keys(PDP_SUBJ).reduce((a, c) => a + (DB[c] || []).filter(d => !d.pdpErased).length, 0)}</b></div><div class="kpi"><span>Permintaan terbuka</span><b>${reqs.filter(r => r.status === 'open').length}</b></div><div class="kpi"><span>Lewat tenggat</span><b class="${overdue ? 'neg' : ''}">${overdue}</b></div><div class="kpi"><span>Persetujuan pemasaran aktif</span><b>${DB.customers.filter(c => c.consent?.marketing?.granted).length}</b></div></div>` + seg;
  if (v === 'req') return head + `<div class="filters"><p class="muted small">Tenggat tanggapan bawaan 3 × 24 jam sejak permintaan diterima. Verifikasi identitas pemohon sebelum memberikan data.</p><div class="grow"></div>${w ? '<button class="btn primary" data-pdp-req>Catat permintaan</button>' : ''}</div>` +
    dataTable([{ h: 'Diterima', f: r => fmtDate(r.received) }, { h: 'Subjek', f: r => { const d = byId(r.subjColl, r.subjId); return `${esc(d ? pdpName(r.subjColl, d) : r.subjName || '—')}<div class="muted small">${esc(PDP_SUBJ[r.subjColl] || '')} · ${esc(r.channel || '')}</div>`; } }, { h: 'Jenis', f: r => esc(PDP_KIND[r.kind]) },
      { h: 'Tenggat', f: r => `<span class="${r.status === 'open' && r.due < T ? 'neg' : ''}">${fmtDate(r.due)}</span>` }, { h: 'Status', f: r => `<span class="pill ${PDP_REQ_ST[r.status][1]}">${PDP_REQ_ST[r.status][0]}</span>${r.resolution ? `<div class="muted small">${esc(r.resolution)}</div>` : ''}` },
      { h: '', f: r => w && r.status === 'open' ? `${r.subjId && byId(r.subjColl, r.subjId) ? (r.kind === 'access' ? `<button class="btn sm" data-pdp-exp="${r.subjColl}:${r.subjId}">Ekspor data</button> ` : r.kind === 'erase' && admin ? `<button class="btn sm danger-text" data-pdp-erase="${r.subjColl}:${r.subjId}:${r.id}">Anonimkan</button> ` : r.kind === 'withdraw' ? `<button class="btn sm" data-pdp-withdraw="${r.subjColl}:${r.subjId}:${r.id}">Cabut persetujuan</button> ` : '') : ''}<button class="btn sm ghost" data-pdp-close="${r.id}">Tutup</button>` : '' }], reqs, { empty: 'Belum ada permintaan subjek data.' });
  if (v === 'subj') {
    const list = pdpSubjects(params.q || '').slice(0, 200);
    return head + `<div class="filters" data-filters><input class="input" name="q" placeholder="Cari nama, email, telepon, NPWP, NIK" value="${esc(params.q || '')}" style="width:320px"><input type="hidden" name="v" value="subj"></div>` +
      dataTable([{ h: 'Subjek', f: x => `${esc(pdpName(x.coll, x.d))}${x.d.pdpErased ? ' <span class="pill st-void">Dianonimkan</span>' : ''}<div class="muted small">${esc(PDP_SUBJ[x.coll])}${x.d.email ? ' · ' + esc(x.d.email) : ''}</div>` },
        { h: 'Persetujuan pemasaran', f: x => x.coll === 'customers' && !x.d.pdpErased ? `<label class="check inline"><input type="checkbox" data-pdp-consent="${x.d.id}:marketing" ${x.d.consent?.marketing?.granted ? 'checked' : ''} ${w ? '' : 'disabled'}> Email/WA promosi</label>${x.d.consent?.marketing?.at ? `<div class="muted small">${x.d.consent.marketing.granted ? 'Diberikan' : 'Dicabut'} ${fmtTime(x.d.consent.marketing.at)} · ${esc(x.d.consent.marketing.source || '')}</div>` : ''}` : '' },
        { h: '', f: x => x.d.pdpErased ? '' : `<button class="btn sm" data-pdp-exp="${x.coll}:${x.d.id}">Ekspor data</button>${admin ? ` <button class="btn sm ghost danger-text" data-pdp-erase="${x.coll}:${x.d.id}:">Anonimkan</button>` : ''}` }], list, { empty: 'Tidak ada subjek.' });
  }
  if (v === 'ret') {
    const cut = addMonthsKeep(T, -12 * cfg.retentionYears), due = [];
    for (const coll of ['customers', 'vendors']) for (const d of DB[coll]) { if (d.pdpErased) continue; const last = pdpLastActivity(coll, d.id) || (d.created || '').slice(0, 10); if (last && last < cut) due.push({ coll, d, last }); }
    afterRender(root => { const f = $('[data-pdp-ret]', root); if (f) f.onsubmit = async e => { e.preventDefault(); try { await saveCompany({ ...DB.company, pdp: { ...cfg, retentionYears: Math.max(1, +f.years.value || 10) } }); toast('Kebijakan retensi disimpan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; });
    return head + `<form class="card filters" data-pdp-ret><label class="inline-field"><span>Simpan data pribadi pelanggan/pemasok selama</span><input class="input num" type="number" name="years" min="1" max="30" value="${cfg.retentionYears}" style="width:80px" ${admin ? '' : 'disabled'}><span>tahun sejak transaksi terakhir</span></label>${admin ? '<button class="btn sm">Simpan</button>' : ''}</form>
      <p class="muted small">Dokumen pembukuan wajib disimpan 10 tahun (UU KUP Pasal 28 ayat 11). Setelah lewat masa retensi, data pribadi subjek dapat dianonimkan; transaksi tetap ada untuk keperluan pembukuan.</p>` +
      dataTable([{ h: 'Subjek', f: x => `${esc(pdpName(x.coll, x.d))}<div class="muted small">${PDP_SUBJ[x.coll]}</div>` }, { h: 'Aktivitas terakhir', f: x => fmtDate(x.last) }, { h: '', f: x => admin ? `<button class="btn sm ghost danger-text" data-pdp-erase="${x.coll}:${x.d.id}:">Anonimkan</button>` : '' }], due, { empty: `Tidak ada subjek yang melewati masa retensi ${cfg.retentionYears} tahun.` });
  }
  if (v === 'breach') return head + `<div class="filters"><p class="muted small">UU PDP Pasal 46: pemberitahuan tertulis kepada subjek data dan lembaga paling lambat 3 × 24 jam sejak kegagalan pelindungan diketahui.</p><div class="grow"></div>${w ? '<button class="btn primary" data-pdp-breach>Catat insiden</button>' : ''}</div>` +
    dataTable([{ h: 'Diketahui', f: r => fmtTime(r.discovered) }, { h: 'Uraian', f: r => `${esc(r.desc)}<div class="muted small">${esc(r.categories || '')} · ±${r.affected || 0} subjek</div>` }, { h: 'Batas pemberitahuan', f: r => { const late = !r.notifiedAt && new Date(r.deadline) < new Date(); return `<span class="${late ? 'neg' : ''}">${fmtTime(r.deadline)}</span>`; } },
      { h: 'Pemberitahuan', f: r => r.notifiedAt ? `✓ ${fmtTime(r.notifiedAt)}` : w ? `<button class="btn sm" data-pdp-notified="${r.id}">Tandai sudah diberitahukan</button>` : 'Belum' }], breaches, { empty: 'Tidak ada insiden tercatat.' });
  const co = DB.company, used = k => (DB[k] || []).length;
  const ropa = [['Penjualan & penagihan', 'Pelanggan', 'Nama, alamat, email, telepon, NPWP', 'Pelaksanaan perjanjian; kewajiban hukum (perpajakan)', '10 tahun (UU KUP)', used('customers')],
    ['Pembelian & pembayaran', 'Pemasok perorangan', 'Nama, alamat, kontak, NPWP, rekening bank', 'Pelaksanaan perjanjian; kewajiban hukum', '10 tahun', used('vendors')],
    ['Penggajian & SDM', 'Karyawan', 'Nama, NIK, NPWP, alamat, rekening, gaji, status PTKP, BPJS, kehadiran', 'Pelaksanaan perjanjian kerja; kewajiban hukum (PPh 21, BPJS)', '10 tahun', used('employees')],
    ['Pemasaran', 'Pelanggan yang setuju', 'Nama, email, nomor WhatsApp', 'Persetujuan', 'Sampai persetujuan dicabut', DB.customers.filter(c => c.consent?.marketing?.granted).length],
    ['Tanda tangan elektronik', 'Penanda tangan', 'Nama, jabatan, gambar tanda tangan, alamat IP, perangkat', 'Pelaksanaan perjanjian; pembuktian', 'Selama dokumen disimpan', DB.estimates.filter(e => e.esign).length],
    ['Akun pengguna & keamanan', 'Pengguna aplikasi', 'Nama, email, log masuk, alamat IP, perangkat', 'Kepentingan yang sah (keamanan)', 'Selama akun aktif', '—']];
  return head + `<div class="card print-doc"><h3>Catatan Kegiatan Pemrosesan Data Pribadi</h3><p class="muted small">Pengendali: ${esc(co.legalName || co.name || '')} · ${esc(co.address || '')} · ${esc(co.email || '')}. Dibuat ${fmtDate(T)}.</p>
    <table class="table"><thead><tr><th>Kegiatan</th><th>Subjek</th><th>Kategori data</th><th>Dasar pemrosesan</th><th>Retensi</th><th class="num">Jumlah</th></tr></thead><tbody>${ropa.map(r => `<tr>${r.map((c, i) => `<td class="${i === 5 ? 'num' : ''}">${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>
    <p class="muted small">Penerima data: konsultan pajak/akuntan (portal akuntan), DJP (e-Faktur/e-Bupot), BPJS, bank (pembayaran), penyedia email/WhatsApp. Data disimpan di server aplikasi BukuKas yang dikelola perusahaan.</p><button class="btn no-print" onclick="window.print()">${icon('print', 16)} Cetak</button></div>`;
}
function pdpRequestForm() {
  const subj = pdpSubjects().filter(x => !x.d.pdpErased);
  const m = openModal({ title: 'Permintaan subjek data', size: 'lg', body: `<form data-pdpr-f class="grid g2">
      ${field('Subjek *', `<select class="input" name="subj"><option value="">— Pilih —</option>${subj.map(x => `<option value="${x.coll}:${x.d.id}">${esc(pdpName(x.coll, x.d))} (${PDP_SUBJ[x.coll]})</option>`).join('')}</select>`)}${field('Jenis permintaan', `<select class="input" name="kind">${Object.entries(PDP_KIND).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}
      ${field('Diterima', `<input class="input" type="date" name="received" value="${todayISO()}">`)}${field('Melalui', `<input class="input" name="channel" placeholder="Email, WhatsApp, surat" value="Email">`)}
      <div class="span2">${field('Rincian', `<textarea class="input" name="note" rows="2"></textarea>`)}</div><label class="check span2"><input type="checkbox" name="verified"> Identitas pemohon sudah diverifikasi</label></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-pdpr-ok>Simpan</button>' });
  const f = $('[data-pdpr-f]', m.el);
  $('[data-pdpr-ok]', m.el).onclick = async () => {
    if (!f.subj.value) return toast('Pilih subjek', 'err');
    const [subjColl, subjId] = f.subj.value.split(':');
    const r = { id: uid(), kind: f.kind.value, subjColl, subjId, subjName: pdpName(subjColl, byId(subjColl, subjId)), received: f.received.value, due: addDays(f.received.value, 3), channel: f.channel.value.trim(), note: f.note.value.trim(), verified: f.verified.checked, status: 'open', by: API.user?.name || '', created: new Date().toISOString() };
    try { await putRecord('pdpRequests', r); toast('Permintaan dicatat'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function pdpBreachForm() {
  const m = openModal({ title: 'Catat insiden kegagalan pelindungan data', size: 'lg', body: `<form data-pdpb-f class="grid g2">
      ${field('Diketahui pada', `<input class="input" type="datetime-local" name="discovered" value="${new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16)}">`)}${field('Perkiraan subjek terdampak', `<input class="input num" type="number" name="affected" value="0">`)}
      <div class="span2">${field('Uraian kejadian *', `<textarea class="input" name="desc" rows="2" placeholder="mis. laptop berisi ekspor data pelanggan hilang"></textarea>`)}</div>
      ${field('Kategori data', `<input class="input" name="categories" placeholder="nama, email, telepon">`)}${field('Tindakan penanganan', `<input class="input" name="action" placeholder="mis. reset kata sandi, cabut sesi">`)}</form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-pdpb-ok>Simpan</button>' });
  const f = $('[data-pdpb-f]', m.el);
  $('[data-pdpb-ok]', m.el).onclick = async () => {
    if (!f.desc.value.trim()) return toast('Isi uraian kejadian', 'err');
    const at = new Date(f.discovered.value), r = { id: uid(), kind: 'breach', discovered: at.toISOString(), deadline: new Date(at.getTime() + 72 * 3600000).toISOString(), affected: +f.affected.value || 0, desc: f.desc.value.trim(), categories: f.categories.value.trim(), action: f.action.value.trim(), status: 'open', by: API.user?.name || '', received: at.toISOString().slice(0, 10), created: new Date().toISOString() };
    try { await putRecord('pdpRequests', r); toast('Insiden dicatat — beri tahu subjek dan lembaga dalam 3 × 24 jam'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
async function pdpSetConsent(key, granted) {
  const [id, k] = key.split(':'), c = byId('customers', id); if (!c) return;
  const consent = { ...(c.consent || {}), [k]: { granted, at: new Date().toISOString(), source: 'Dicatat oleh ' + (API.user?.name || 'pengguna') } };
  try { await putRecord('customers', { ...c, consent }); toast(granted ? 'Persetujuan dicatat' : 'Persetujuan dicabut'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
}

/* ---------- Rute, klik, tugas ---------- */
ACCT_TABS.push(['#/audit-pack', 'Paket audit']);
{ const prevTabs = settingsTabs;
  settingsTabs = function (active) {
    const html = prevTabs(active);
    if (!can('admin')) return html;
    const add = [['#/automations', 'Otomatisasi'], ['#/privacy', 'Data pribadi (PDP)']].map(([h, l]) => `<a href="${h}" class="${active === h ? 'active' : ''}">${l}</a>`).join('');
    return html.replace(/<\/nav>\s*$/, add + '</nav>');
  };
}
CLICK_EXT.push(
  ['[data-au-xlsx]', x => auditXlsx(+x.dataset.auXlsx)], ['[data-smp-go]', (x, e, { W }) => W(() => auditTakeSample(+x.dataset.smpGo))],
  ['[data-pbc-add]', async (x, e, { W }) => W(async () => { const t = await promptDialog('Nama dokumen yang diminta auditor:', { title: 'Tambah PBC', okText: 'Tambah' }); if (!t) return; const a = auditRec(+x.dataset.pbcAdd); a.pbc.push({ k: uid(), title: t, status: 'req', owner: '', due: '', note: '' }); saveAudit(a); })],
  ['[data-pbc-csv]', x => { const a = auditRec(+x.dataset.pbcCsv); download(`pbc-${a.year}.csv`, '﻿' + toCSV([['Dokumen', 'Status', 'PIC', 'Tenggat', 'Catatan'], ...a.pbc.map(p => [p.title, PBC_ST[p.status][0], p.owner, p.due, p.note])]), 'text/csv'); }],
  ['[data-wp-sign]', (x, e, { W }) => W(() => { const [y, id, k] = x.dataset.wpSign.split(':'), a = auditRec(+y); a.wp[id] = { ...(a.wp[id] || {}), [k]: API.user?.name || 'Saya', [k + 'At']: todayISO() }; saveAudit(a, k === 'prep' ? 'Ditandai disiapkan' : 'Ditandai direviu'); })],
  ['[data-wp-note]', (x, e, { W }) => W(async () => { const [y, id] = x.dataset.wpNote.split(':'), a = auditRec(+y); const t = await promptDialog('Catatan kertas kerja:', { title: 'Catatan', value: a.wp[id]?.note || '' }); if (t == null) return; a.wp[id] = { ...(a.wp[id] || {}), note: t }; saveAudit(a); })],
  ['[data-smp-csv]', x => { const [y, sid] = x.dataset.smpCsv.split(':'), s = auditRec(+y).samples.find(z => z.id === sid); if (s) download(`sampel-${s.pop}-${y}.csv`, '﻿' + toCSV([['Tanggal', 'Dokumen', 'Pihak', 'Nilai', 'Item kunci', 'Hasil', 'Catatan'], ...s.items.map(i => [i.date, i.num, i.party, i.amount, i.key ? 'Ya' : '', i.result, i.note])]), 'text/csv'); }],
  ['[data-smp-del]', (x, e, { W }) => W(async () => { if (!await confirmDialog('Hapus sampel ini beserta hasil ujinya?', { okText: 'Hapus', danger: true })) return; const [y, sid] = x.dataset.smpDel.split(':'), a = auditRec(+y); a.samples = a.samples.filter(s => s.id !== sid); saveAudit(a, 'Sampel dihapus'); })],
  ['[data-au-new]', (x, e, { W }) => W(() => openAutomation(null))], ['[data-au-preset]', (x, e, { W }) => W(() => auPresetPicker())], ['[data-au-edit]', (x, e) => { e.preventDefault(); if (can('admin')) openAutomation(x.dataset.auEdit); }],
  ['[data-au-toggle]', (x, e, { W }) => W(async () => { const r = byId('automations', x.dataset.auToggle); if (!r) return; try { await putRecord('automations', { ...r, active: r.active === false }); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-au-clear]', (x, e, { W }) => W(async () => { const [coll, id] = x.dataset.auClear.split(':'), d = byId(coll, id); if (!d) return; const { autoFlags, ...rest } = d; try { await putRecord(coll, rest); toast('Tanda diselesaikan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-au-daily]', (x, e, { W }) => W(async () => { try { const r = await apiFetch('POST', '/automations/run-daily', {}); toast(`${r.fired} aksi dijalankan`); await syncNow(); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-pdp-req]', (x, e, { W }) => W(() => pdpRequestForm())], ['[data-pdp-breach]', (x, e, { W }) => W(() => pdpBreachForm())],
  ['[data-pdp-exp]', x => { const [c, id] = x.dataset.pdpExp.split(':'); pdpExport(c, id); }],
  ['[data-pdp-erase]', (x, e, { W }) => W(() => { const [c, id, rq] = x.dataset.pdpErase.split(':'); return pdpErase(c, id, rq); })],
  ['[data-pdp-withdraw]', (x, e, { W }) => W(async () => { const [c, id, rq] = x.dataset.pdpWithdraw.split(':'), d = byId(c, id), r = byId('pdpRequests', rq); if (!d || !r) return; const consent = Object.fromEntries(Object.entries(d.consent || {}).map(([k, v]) => [k, { ...v, granted: false, at: new Date().toISOString(), source: 'Permintaan subjek' }]));
    try { await commitBatch([{ coll: c, data: { ...d, consent } }, { coll: 'pdpRequests', data: { ...r, status: 'done', doneAt: todayISO(), resolution: 'Persetujuan dicabut' } }], 'Cabut persetujuan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-pdp-close]', (x, e, { W }) => W(async () => { const r = byId('pdpRequests', x.dataset.pdpClose); if (!r) return; const res = await promptDialog('Hasil penanganan permintaan:', { title: 'Tutup permintaan', value: r.kind === 'access' ? 'Salinan data dikirim ke pemohon' : 'Selesai ditangani', okText: 'Selesai' }); if (res == null) return; try { await putRecord('pdpRequests', { ...r, status: 'done', doneAt: todayISO(), resolution: res }); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-pdp-notified]', (x, e, { W }) => W(async () => { const r = byId('pdpRequests', x.dataset.pdpNotified); if (!r) return; try { await putRecord('pdpRequests', { ...r, notifiedAt: new Date().toISOString(), status: 'done' }); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
);
document.addEventListener('change', e => { const c = e.target.closest?.('[data-pdp-consent]'); if (c && can('write')) pdpSetConsent(c.dataset.pdpConsent, c.checked); });
{ const prev = typeof extraTodos === 'function' ? extraTodos : () => [];
  extraTodos = function () {
    const items = prev(), T = todayISO();
    const fl = auFlagged().length; if (fl) items.push(`${icon('help', 16)} <span><b>${fl} dokumen</b> ditandai aturan otomatisasi</span><a class="btn sm" href="#/automations">Lihat</a>`);
    const pr = DB.pdpRequests.filter(r => r.kind !== 'breach' && r.status === 'open').length; if (pr && can('admin')) items.push(`${icon('people', 16)} <span><b>${pr} permintaan subjek data</b> menunggu (${DB.pdpRequests.filter(r => r.kind !== 'breach' && r.status === 'open' && r.due < T).length} lewat tenggat)</span><a class="btn sm" href="#/privacy">Lihat</a>`);
    const br = DB.pdpRequests.filter(r => r.kind === 'breach' && !r.notifiedAt).length; if (br) items.push(`${icon('help', 16)} <span><b>${br} insiden data</b> belum diberitahukan (batas 3 × 24 jam)</span><a class="btn sm" href="#/privacy?v=breach">Lihat</a>`);
    return items;
  };
}
