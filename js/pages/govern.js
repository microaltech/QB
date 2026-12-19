'use strict';
/* =========================================================
   Batch BD — Tata kelola & kepatuhan: APU-PPT (KYC pelanggan, skrining daftar terduga, LTKT ≥ Rp500 jt & pemecahan transaksi),
   register gratifikasi & deklarasi benturan kepentingan, register risiko (kemungkinan × dampak, peta panas, mitigasi)
   ========================================================= */
const GOV_TABS = [['#/aml', 'APU-PPT'], ['#/gifts', 'Gratifikasi & benturan kepentingan'], ['#/risks', 'Register risiko']];
ACCT_TABS.push(['#/risks', 'Tata kelola &amp; risiko']);
const gvNext = (coll, pre) => pre + String(Math.max(0, ...DB[coll].map(x => +(String(x.number).match(/(\d+)$/) || [0, 0])[1])) + 1).padStart(4, '0');

/* ---------------------------------------------------------
   1. APU-PPT
   kycProfiles: { id: kyc-<customerId>, customerId, kind ind|corp, idType, idNo, birth, nationality, occupation, sourceFunds, purpose,
                  pep, cashIntensive, bo:[{ name, idNo, pct }], reviewedAt, reviewedBy, note }
   company.apu = { threshold: 500000000, cashAccts:[], watchlist:[{ name, dob, source }], highRiskJobs, highRiskCountries }
   ltktReports: { id: ltkt-<customerId>-<date>, customerId, date, amount, docs:[], reportedAt, ref, by }
   --------------------------------------------------------- */
const apuCfg = () => ({ threshold: 500000000, structDays: 7, cashAccts: null, watchlist: [], highRiskJobs: 'pedagang valas, pedagang emas, perhiasan, kendaraan bermotor, properti, pejabat, politisi, kasino, money changer', highRiskCountries: 'Iran, Korea Utara, Myanmar', ...(DB.company.apu || {}) });
const kycOf = cid => byId('kycProfiles', 'kyc-' + cid);
const amlNorm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/\b(pt|cv|tbk|ud|bin|binti|haji|hj|h|dr|ir|sh|se|mm|drs|s\.?e)\b\.?/g, ' ').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
/* Kemiripan nama: proporsi token yang sama (urutan tidak penting) — ≥ 0,8 dianggap cocok */
function nameMatch(a, b) {
  const A = amlNorm(a).split(' ').filter(Boolean), B = amlNorm(b).split(' ').filter(Boolean); if (!A.length || !B.length) return 0;
  const sb = new Set(B), hit = A.filter(x => sb.has(x) || [...sb].some(y => y.length > 3 && x.length > 3 && (y.startsWith(x) || x.startsWith(y) || (x.length > 4 && y.length > 4 && lev(x, y) <= 1) /* variasi transliterasi: Usama/Osama, Ladin/Laden */))).length;
  return Math.round(hit / Math.max(A.length, B.length) * 100) / 100;
}
function screenParty(name, cfg = apuCfg()) { return cfg.watchlist.map(w => ({ w, s: nameMatch(name, w.name) })).filter(x => x.s >= 0.8).sort((a, b) => b.s - a.s); }
/* Skor risiko nasabah: PEP +3, pekerjaan/usaha berisiko +2, negara berisiko +2, usaha padat tunai +1, korporasi tanpa pemilik manfaat +2, data identitas kurang +1, cocok daftar terduga +5 */
function kycRisk(k, cust, cfg = apuCfg()) {
  const F = [], has = (list, v) => v && list.split(',').map(s => s.trim().toLowerCase()).filter(Boolean).some(x => String(v).toLowerCase().includes(x));
  if (k?.pep) F.push(['Orang yang populer secara politis (PEP)', 3]);
  if (has(cfg.highRiskJobs, k?.occupation)) F.push(['Pekerjaan / bidang usaha berisiko tinggi', 2]);
  if (has(cfg.highRiskCountries, k?.nationality) || (k?.bo || []).some(b => has(cfg.highRiskCountries, b.nationality))) F.push(['Terkait negara berisiko tinggi', 2]);
  if (k?.cashIntensive) F.push(['Usaha padat transaksi tunai', 1]);
  if (k?.kind === 'corp' && !(k.bo || []).some(b => num(b.pct) >= 25 || b.control)) F.push(['Pemilik manfaat belum diidentifikasi', 2]);
  if (!k?.idNo) F.push(['Nomor identitas belum ada', 1]);
  const hit = screenParty(cust?.name || '', cfg).concat(...(k?.bo || []).map(b => screenParty(b.name, cfg)));
  if (hit.length) F.push([`Mirip daftar terduga: ${hit[0].w.name} (${hit[0].w.source || 'daftar'})`, 5]);
  const score = sum(F, f => f[1]);
  return { score, level: score >= 5 ? 'high' : score >= 2 ? 'medium' : 'low', factors: F, hit };
}
const KYC_LVL = { high: ['Tinggi', 'st-overdue', 12], medium: ['Menengah', 'st-partial', 24], low: ['Rendah', 'st-paid', 36] };
const kycNextReview = (k, lvl) => k?.reviewedAt ? addMonthsKeep(k.reviewedAt, KYC_LVL[lvl][2]) : '';
const isCashAcct = (id, cfg = apuCfg()) => { const a = getAcct(id); if (!a) return false; return cfg.cashAccts ? cfg.cashAccts.includes(id) : a.type === 'bank' && /\bkas\b|tunai|cash/i.test(a.name) && !/bank/i.test(a.name); };
/* Transaksi tunai dari/ke pelanggan: penerimaan pembayaran & nota tunai yang masuk ke akun kas atau bermetode tunai */
function cashTxns(from, to, cfg = apuCfg()) {
  const isCash = d => /tunai|cash/i.test(d.method || '') || isCashAcct(d.depositAcct || d.acct, cfg);
  return [...DB.payments.filter(d => d.date >= from && d.date <= to && isCash(d)).map(d => ({ type: 'payment', d, amount: round2(paymentAmount(d) * fx(d)) })),
    ...DB.salesReceipts.filter(d => d.date >= from && d.date <= to && d.status !== 'void' && isCash(d)).map(d => ({ type: 'salesReceipt', d, amount: round2(salesTotals(d).total * fx(d)) }))].filter(x => x.d.customerId && x.amount > 0);
}
/* LTKT: total tunai per pelanggan per hari kerja ≥ ambang; pemecahan: beberapa transaksi di bawah ambang dalam n hari yang jumlahnya ≥ ambang */
function ltktScan(from, to, cfg = apuCfg()) {
  const T = cashTxns(addDays(from, -cfg.structDays), to, cfg), byDay = new Map();
  for (const x of T) { const k = x.d.customerId + '|' + x.d.date, r = byDay.get(k) || { customerId: x.d.customerId, date: x.d.date, amount: 0, docs: [] }; r.amount = round2(r.amount + x.amount); r.docs.push(x); byDay.set(k, r); }
  const days = [...byDay.values()], ltkt = days.filter(r => r.date >= from && r.amount >= cfg.threshold).map(r => ({ ...r, id: `ltkt-${r.customerId}-${r.date}`, rep: byId('ltktReports', `ltkt-${r.customerId}-${r.date}`) }));
  const struct = [];
  for (const r of days.filter(r => r.date >= from && r.amount < cfg.threshold)) {
    const win = days.filter(o => o.customerId === r.customerId && o.date <= r.date && o.date > addDays(r.date, -cfg.structDays) && o.amount < cfg.threshold), tot = sum(win, o => o.amount);
    if (win.length >= 2 && tot >= cfg.threshold && !struct.some(s => s.customerId === r.customerId && s.to >= addDays(r.date, -cfg.structDays))) struct.push({ customerId: r.customerId, from: win[0].date, to: r.date, n: sum(win, o => o.docs.length), amount: tot });
  }
  return { ltkt: ltkt.sort((a, b) => b.date.localeCompare(a.date)), struct };
}
function pageAml(params) {
  const v = params.v || 'kyc', w = can('write'), cfg = apuCfg(), Y = todayISO().slice(0, 4);
  const C = DB.customers.filter(c => c.active !== false).map(c => { const k = kycOf(c.id), r = kycRisk(k, c, cfg); return { c, k, r, next: kycNextReview(k, r.level) }; });
  const from = params.from || Y + '-01-01', to = params.to || todayISO(), L = ltktScan(from, to, cfg), unrep = L.ltkt.filter(x => !x.rep);
  const head = pageHead('APU-PPT &amp; Kenali Pelanggan', can('admin') ? `<button class="btn" data-apu-cfg>${icon('gear', 16)} Ambang, akun kas &amp; daftar terduga</button>` : '', 'Program anti pencucian uang dan pencegahan pendanaan terorisme untuk pihak pelapor PPATK (toko emas, dealer kendaraan, properti, barang mewah): profil & tingkat risiko pelanggan, pemilik manfaat, skrining daftar terduga teroris/proliferasi, dan deteksi transaksi keuangan tunai ≥ Rp500 juta (LTKT).') + tabs(GOV_TABS, '#/aml') +
    `<div class="kpis row"><div class="kpi"><span>Pelanggan berisiko tinggi</span><b>${C.filter(x => x.r.level === 'high').length}</b></div><div class="kpi ${C.some(x => x.r.hit.length) ? 'warn' : ''}"><span>Mirip daftar terduga</span><b>${C.filter(x => x.r.hit.length).length}</b></div><div class="kpi"><span>Belum ada profil KYC</span><b>${C.filter(x => !x.k).length}</b></div><div class="kpi ${unrep.length ? 'warn' : ''}"><span>LTKT belum dilaporkan</span><b>${unrep.length}</b></div><div class="kpi ${L.struct.length ? 'warn' : ''}"><span>Indikasi pemecahan transaksi</span><b>${L.struct.length}</b></div></div>
    <nav class="seg">${[['kyc', 'Profil pelanggan'], ['ltkt', 'Transaksi tunai (LTKT)'], ['screen', 'Skrining pemasok']].map(([k, l]) => `<a href="#/aml?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  if (v === 'ltkt') return head + `<form class="filters" data-aml-f><label>Dari <input class="input" type="date" name="from" value="${from}"></label><label>Sampai <input class="input" type="date" name="to" value="${to}"></label><input type="hidden" name="v" value="ltkt"><button class="btn">Terapkan</button></form>` +
    dataTable([{ h: 'Tanggal', f: x => fmtDate(x.date) }, { h: 'Pelanggan', f: x => `${esc(getCustomer(x.customerId)?.name || '')}<div class="muted small">${x.docs.map(d => esc(d.d.number)).join(', ')}</div>` }, { h: 'Tunai sehari', cls: 'num', f: x => money(x.amount) }, { h: 'Status', f: x => x.rep ? `<span class="pill st-paid">Dilaporkan ${fmtDate(x.rep.reportedAt)}</span><div class="muted small">${esc(x.rep.ref || '')}</div>` : `<span class="pill st-overdue">Belum dilaporkan</span><div class="muted small">batas ${fmtDate(addDays(x.date, 14))}</div>` }, { h: '', f: x => !x.rep && w ? `<button class="btn sm primary" data-ltkt-rep="${x.id}|${x.customerId}|${x.date}|${x.amount}">Tandai dilaporkan</button>` : '' }], L.ltkt, { empty: 'Tidak ada transaksi tunai ≥ ambang pada periode ini.' }) +
    `<h3>Indikasi pemecahan transaksi (structuring)</h3>` + dataTable([{ h: 'Pelanggan', f: s => esc(getCustomer(s.customerId)?.name || '') }, { h: 'Rentang', f: s => `${fmtDate(s.from)} – ${fmtDate(s.to)}` }, { h: 'Transaksi', cls: 'num', f: s => s.n }, { h: 'Jumlah', cls: 'num', f: s => money(s.amount) }], L.struct, { empty: 'Tidak ada indikasi.' }) +
    `<p class="muted small">LTKT wajib dilaporkan ke PPATK melalui goAML paling lambat 14 hari kerja sejak transaksi (batas di atas memakai 14 hari kalender sebagai pengingat). Transaksi tunai = pembayaran atau nota tunai bermetode tunai atau masuk ke akun kas${cfg.cashAccts ? ' terpilih' : ' (nama mengandung "kas"/"tunai")'}. Indikasi pemecahan transaksi perlu dianalisis sebagai kemungkinan Transaksi Keuangan Mencurigakan (LTKM).</p>`;
  if (v === 'screen') { const V = [...DB.vendors.map(x => ['Pemasok', x]), ...DB.employees.map(x => ['Karyawan', x])].map(([k, x]) => ({ k, x, hit: screenParty(x.name, cfg) })).filter(r => r.hit.length);
    return head + dataTable([{ h: 'Jenis', f: r => r.k }, { h: 'Nama', f: r => esc(r.x.name) }, { h: 'Mirip', f: r => r.hit.map(h => `${esc(h.w.name)} <span class="muted small">${esc(h.w.source || '')} · ${Math.round(h.s * 100)}%</span>`).join('<br>') }], V, { empty: cfg.watchlist.length ? 'Tidak ada pemasok atau karyawan yang mirip daftar terduga.' : 'Daftar terduga belum diisi — tempel daftar DTTOT/DPPSPM di pengaturan.' }) + `<p class="muted small">${cfg.watchlist.length} nama di daftar terduga. Kecocokan dihitung dari kesamaan kata nama (gelar dan bentuk badan usaha diabaikan); setiap kecocokan perlu diverifikasi dengan tanggal lahir/identitas sebelum tindakan pemblokiran.</p>`; }
  const ord = { high: 0, medium: 1, low: 2 };
  return head + dataTable([{ h: 'Pelanggan', f: x => `<b>${esc(x.c.name)}</b><div class="muted small">${x.k ? (x.k.kind === 'corp' ? 'Korporasi' : 'Perorangan') + (x.k.idNo ? ' · ' + esc(x.k.idType || '') + ' ' + esc(x.k.idNo) : '') : 'belum ada profil'}</div>` }, { h: 'Risiko', f: x => `<span class="pill ${KYC_LVL[x.r.level][1]}">${KYC_LVL[x.r.level][0]}</span> <span class="muted small">skor ${x.r.score}</span>` }, { h: 'Faktor', f: x => `<span class="small">${x.r.factors.map(f => esc(f[0])).join('; ') || '—'}</span>` },
    { h: 'Tinjauan berikut', f: x => x.next ? `<span class="${x.next < todayISO() ? 'neg' : ''}">${fmtDate(x.next)}</span>` : '<span class="muted">—</span>' }, { h: '', f: x => w ? `<button class="btn sm" data-kyc="${x.c.id}">${x.k ? 'Perbarui' : 'Isi profil'}</button>` : '' }], C.sort((a, b) => ord[a.r.level] - ord[b.r.level] || b.r.score - a.r.score), { empty: 'Belum ada pelanggan.' }) +
    `<p class="muted small">Tingkat risiko menentukan uji tuntas: tinggi → uji tuntas lanjut (EDD) & tinjauan tiap 12 bulan; menengah 24 bulan; rendah 36 bulan. Pemilik manfaat korporasi = orang perseorangan dengan kepemilikan ≥ 25% atau pengendali (Perpres 13/2018).</p>`;
}
function openKyc(cid) {
  const c = getCustomer(cid), k = kycOf(cid) || { kind: /\b(pt|cv|tbk|ud|koperasi|yayasan)\b/i.test(c.name) ? 'corp' : 'ind', idType: '', idNo: c.nik || c.npwp || '', nationality: 'Indonesia', bo: [] };
  const bo = b => `<tr data-bo><td><input class="input" name="n" value="${esc(b.name || '')}"></td><td><input class="input" name="i" value="${esc(b.idNo || '')}"></td><td><input class="input" name="c" value="${esc(b.nationality || 'Indonesia')}"></td><td><input class="input num" type="number" name="p" value="${num(b.pct) || ''}"></td><td><input type="checkbox" name="x" ${b.control ? 'checked' : ''}></td></tr>`;
  const m = openModal({ title: 'Profil KYC — ' + c.name, size: 'lg', body: `<form data-kycf onsubmit="return false"><div class="grid g3">${field('Jenis', `<select class="input" name="kind"><option value="ind">Perorangan</option><option value="corp" ${k.kind === 'corp' ? 'selected' : ''}>Korporasi</option></select>`)}${field('Jenis identitas', `<select class="input" name="idType">${['KTP', 'Paspor', 'KITAS', 'NIB', 'NPWP', 'Akta'].map(x => `<option ${x === k.idType ? 'selected' : ''}>${x}</option>`).join('')}</select>`)}${field('Nomor identitas', `<input class="input" name="idNo" value="${esc(k.idNo || '')}">`)}
    ${field('Tanggal lahir / pendirian', `<input class="input" type="date" name="birth" value="${k.birth || ''}">`)}${field('Kewarganegaraan / domisili', `<input class="input" name="nationality" value="${esc(k.nationality || '')}">`)}${field('Pekerjaan / bidang usaha', `<input class="input" name="occupation" value="${esc(k.occupation || '')}">`)}${field('Sumber dana', `<input class="input" name="sourceFunds" value="${esc(k.sourceFunds || '')}" placeholder="gaji, hasil usaha, warisan…">`)}${field('Maksud & tujuan hubungan usaha', `<input class="input" name="purpose" value="${esc(k.purpose || '')}">`, 'span2')}
    <label class="check"><input type="checkbox" name="pep" ${k.pep ? 'checked' : ''}> PEP (pejabat publik / keluarga / rekan dekat)</label><label class="check"><input type="checkbox" name="cash" ${k.cashIntensive ? 'checked' : ''}> Usaha padat transaksi tunai</label></div>
    <h4>Pemilik manfaat (korporasi)</h4><table class="table compact"><thead><tr><th>Nama</th><th>No. identitas</th><th>Kewarganegaraan</th><th class="num">% kepemilikan</th><th>Pengendali</th></tr></thead><tbody data-bos>${(k.bo.length ? k.bo : [{}]).map(bo).join('')}</tbody></table><button type="button" class="btn sm" data-bo-add>${icon('plus', 14)} Pemilik manfaat</button>
    ${field('Catatan uji tuntas', `<textarea class="input" name="note" rows="2">${esc(k.note || '')}</textarea>`)}<p data-kyc-info class="small"></p></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan &amp; tandai ditinjau</button>' });
  const f = $('[data-kycf]', m.el), read = () => ({ ...k, id: 'kyc-' + cid, customerId: cid, kind: f.kind.value, idType: f.idType.value, idNo: f.idNo.value.trim(), birth: f.birth.value, nationality: f.nationality.value.trim(), occupation: f.occupation.value.trim(), sourceFunds: f.sourceFunds.value.trim(), purpose: f.purpose.value.trim(), pep: f.pep.checked, cashIntensive: f.cash.checked, note: f.note.value.trim(),
    bo: $$('[data-bo]', f).map(r => ({ name: $('[name=n]', r).value.trim(), idNo: $('[name=i]', r).value.trim(), nationality: $('[name=c]', r).value.trim(), pct: num($('[name=p]', r).value), control: $('[name=x]', r).checked })).filter(b => b.name) });
  const sync = () => { const r = kycRisk(read(), c); $('[data-kyc-info]', f).innerHTML = `Risiko <b>${KYC_LVL[r.level][0]}</b> (skor ${r.score})${r.factors.length ? ': ' + r.factors.map(x => esc(x[0])).join('; ') : ''}`; };
  f.addEventListener('input', sync); f.addEventListener('change', sync); $('[data-bo-add]', m.el).onclick = () => { $('[data-bos]', f).insertAdjacentHTML('beforeend', bo({})); }; sync();
  $('[data-ok]', m.el).onclick = async () => { const x = { ...read(), reviewedAt: todayISO(), reviewedBy: API.user?.name || '' }, r = kycRisk(x, c);
    if (r.hit.length && !confirm(`Nama mirip daftar terduga (${r.hit[0].w.name}). Verifikasi identitas sebelum melanjutkan hubungan usaha; transaksi dengan pihak yang terdaftar wajib diblokir dan dilaporkan. Tetap simpan profil?`)) return;
    try { await commitBatch([{ coll: 'kycProfiles', data: { ...x, level: r.level, score: r.score } }], 'Profil KYC'); m.close(); toast('Profil disimpan · risiko ' + KYC_LVL[r.level][0].toLowerCase()); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}
function openApuCfg() {
  const c = apuCfg(), cash = DB.accounts.filter(a => a.type === 'bank'), sel = c.cashAccts || cash.filter(a => isCashAcct(a.id, { cashAccts: null })).map(a => a.id);
  const m = openModal({ title: 'Pengaturan APU-PPT', size: 'lg', body: `<form data-apuc onsubmit="return false"><div class="grid g2">${field('Ambang LTKT (Rp)', `<input class="input num" type="number" name="th" value="${c.threshold}">`)}${field('Jendela pemecahan transaksi (hari)', `<input class="input num" type="number" name="sd" value="${c.structDays}">`)}</div>
    <h4>Akun kas (tunai)</h4><div class="grid g3">${cash.map(a => `<label class="check"><input type="checkbox" name="ca_${a.id}" ${sel.includes(a.id) ? 'checked' : ''}> ${esc(a.name)}</label>`).join('')}</div>
    ${field('Pekerjaan/usaha berisiko tinggi (pisahkan koma)', `<input class="input" name="jobs" value="${esc(c.highRiskJobs)}">`)}${field('Negara berisiko tinggi (pisahkan koma)', `<input class="input" name="ctry" value="${esc(c.highRiskCountries)}">`)}
    ${field(`Daftar terduga (DTTOT/DPPSPM) — satu nama per baris, format: nama;tanggal lahir;sumber · saat ini ${c.watchlist.length} nama`, `<textarea class="input" name="wl" rows="8" placeholder="Nama Lengkap;1980-01-31;DTTOT">${esc(c.watchlist.map(w => [w.name, w.dob || '', w.source || ''].join(';')).join('\n'))}</textarea>`)}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-apuc]', m.el);
  $('[data-ok]', m.el).onclick = async () => { const wl = f.wl.value.split('\n').map(l => l.split(/[;\t]/).map(s => s.trim())).filter(x => x[0]).map(([name, dob, source]) => ({ name, dob: dob || '', source: source || '' }));
    try { await saveCompany({ ...DB.company, apu: { threshold: num(f.th.value) || 500000000, structDays: Math.max(1, num(f.sd.value) || 7), cashAccts: cash.filter(a => f['ca_' + a.id].checked).map(a => a.id), highRiskJobs: f.jobs.value, highRiskCountries: f.ctry.value, watchlist: wl } }); m.close(); toast('Disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}

/* ---------------------------------------------------------
   2. Gratifikasi & benturan kepentingan
   giftRegister: { number, date, reportedAt, dir in|out, employeeId, party, partyRef (vendor:/customer:id), desc, value, status reported|keep|returned|handed|charity|rejected, decision, decidedBy }
   coiDecls: { id: coi-<emp>-<year>, employeeId, year, date, none, items:[{ party, relation, interest }] }
   --------------------------------------------------------- */
const giftCfg = () => ({ threshold: 1000000, days: 30, ...(DB.company.gifts || {}) });
const GIFT_ST = { reported: ['Dilaporkan, menunggu keputusan', 'st-partial'], keep: ['Boleh dimiliki', 'st-paid'], returned: ['Dikembalikan', 'st-sent'], handed: ['Diserahkan ke UPG / KPK', 'st-sent'], charity: ['Disumbangkan', 'st-sent'], rejected: ['Ditolak', 'st-void'] };
const giftLate = (g, cfg = giftCfg()) => g.dir === 'in' && daysBetween(g.date, g.reportedAt || todayISO()) > cfg.days;
/* Pihak terkait dalam deklarasi yang juga bertransaksi dengan perusahaan */
function coiMatches(year) {
  const parties = [...DB.vendors.map(v => ['vendor', v]), ...DB.customers.map(c => ['customer', c])];
  return DB.coiDecls.filter(d => d.year === year && !d.none).flatMap(d => (d.items || []).map(it => ({ d, it, hit: parties.filter(([, p]) => nameMatch(it.party, p.name) >= 0.8) }))).filter(x => x.hit.length).map(x => ({ ...x, spend: sum(x.hit, ([k, p]) => k === 'vendor' ? sum(DB.bills.filter(b => b.vendorId === p.id && b.date.startsWith(year)), b => purchaseTotals(b).subtotal) : sum(DB.invoices.filter(b => b.customerId === p.id && b.date.startsWith(year)), b => salesTotals(b).dpp)) }));
}
function pageGifts(params) {
  const v = params.v || 'gift', w = can('write'), adm = can('admin'), cfg = giftCfg(), Y = params.y || todayISO().slice(0, 4);
  const G = [...DB.giftRegister].sort((a, b) => b.date.localeCompare(a.date)), pend = G.filter(g => g.status === 'reported'), emps = DB.employees.filter(e => e.active !== false), dec = DB.coiDecls.filter(d => d.year === Y), M = coiMatches(Y);
  const head = pageHead('Gratifikasi &amp; Benturan Kepentingan', `${w ? `<button class="btn primary" data-gift-new>${icon('plus', 16)} Laporkan gratifikasi</button><button class="btn" data-coi-new>Deklarasi benturan kepentingan</button>` : ''}${adm ? `<button class="btn" data-gift-cfg>${icon('gear', 16)} Batas nilai</button>` : ''}`, 'Register hadiah, jamuan, dan fasilitas yang diterima atau diberikan karyawan beserta keputusan pengendaliannya, dan deklarasi tahunan benturan kepentingan yang dicocokkan otomatis dengan pemasok/pelanggan yang bertransaksi.') + tabs(GOV_TABS, '#/gifts') +
    `<div class="kpis row"><div class="kpi ${pend.length ? 'warn' : ''}"><span>Menunggu keputusan</span><b>${pend.length}</b></div><div class="kpi"><span>Nilai diterima ${Y}</span><b>${money(sum(G.filter(g => g.dir === 'in' && g.date.startsWith(Y)), g => g.value))}</b></div><div class="kpi ${G.some(g => giftLate(g, cfg)) ? 'warn' : ''}"><span>Dilaporkan terlambat (&gt;${cfg.days} hari)</span><b>${G.filter(g => giftLate(g, cfg)).length}</b></div><div class="kpi"><span>Deklarasi ${Y}</span><b>${dec.length} / ${emps.length}</b></div><div class="kpi ${M.length ? 'warn' : ''}"><span>Pihak terkait yang bertransaksi</span><b>${M.length}</b></div></div>
    <nav class="seg">${[['gift', 'Register gratifikasi'], ['coi', 'Deklarasi benturan kepentingan']].map(([k, l]) => `<a href="#/gifts?v=${k}&y=${Y}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  if (v === 'coi') return head + `<form class="filters" data-gift-f><input class="input" type="number" name="y" value="${Y}" style="width:100px"><input type="hidden" name="v" value="coi"><button class="btn">Tampilkan</button></form>` +
    (M.length ? `<div class="alert warn"><b>Perlu ditinjau:</b> ${M.map(x => `${esc(employeeName(x.d.employeeId))} — ${esc(x.it.party)} (${esc(x.it.relation || '')}) ≈ ${x.hit.map(([k, p]) => esc(p.name) + ' · ' + (k === 'vendor' ? 'pemasok' : 'pelanggan')).join(', ')}, transaksi ${Y} ${money(x.spend)}`).join('<br>')}</div>` : '') +
    dataTable([{ h: 'Karyawan', f: e => esc(e.name) + `<div class="muted small">${esc(e.position || '')}</div>` }, { h: 'Status', f: e => { const d = dec.find(x => x.employeeId === e.id); return d ? `<span class="pill st-paid">Sudah ${fmtDate(d.date)}</span>` : '<span class="pill st-overdue">Belum</span>'; } }, { h: 'Isi deklarasi', f: e => { const d = dec.find(x => x.employeeId === e.id); return !d ? '—' : d.none ? 'Tidak ada benturan kepentingan' : d.items.map(i => `${esc(i.party)} <span class="muted small">${esc(i.relation || '')} · ${esc(i.interest || '')}</span>`).join('<br>'); } }], emps, { empty: 'Belum ada karyawan.' });
  return head + dataTable([{ h: 'No.', f: g => `<b>${esc(g.number)}</b><div class="muted small">${fmtDate(g.date)}</div>` }, { h: 'Arah', f: g => g.dir === 'in' ? 'Diterima' : 'Diberikan' }, { h: 'Karyawan', f: g => esc(employeeName(g.employeeId)) }, { h: 'Pihak', f: g => `${esc(g.party)}<div class="muted small">${esc(g.desc || '')}</div>` }, { h: 'Nilai', cls: 'num', f: g => `${money(g.value)}${g.value >= cfg.threshold ? ' <span class="pill st-partial">≥ batas</span>' : ''}` },
    { h: 'Status', f: g => `<span class="pill ${GIFT_ST[g.status][1]}">${GIFT_ST[g.status][0]}</span>${giftLate(g, cfg) ? ' <span class="pill st-overdue">terlambat</span>' : ''}${g.decision ? `<div class="muted small">${esc(g.decision)}</div>` : ''}` }, { h: '', f: g => adm && g.status === 'reported' ? `<button class="btn sm primary" data-gift-dec="${g.id}">Putuskan</button>` : '' }], G, { empty: 'Belum ada laporan gratifikasi.' }) +
    `<p class="muted small">Penerimaan bernilai ≥ ${money(cfg.threshold)} atau yang berhubungan dengan jabatan wajib dilaporkan paling lambat ${cfg.days} hari sejak diterima. Bagi penyelenggara negara/BUMN, laporan disampaikan ke KPK lewat Unit Pengendali Gratifikasi (UU 20/2001 Pasal 12C).</p>`;
}
function openGiftReport() {
  const cfg = giftCfg(), parties = [...DB.vendors.map(v => v.name), ...DB.customers.map(c => c.name)];
  const m = openModal({ title: 'Laporan gratifikasi', body: `<form data-giftf onsubmit="return false"><div class="grid g2">${field('No.', `<input class="input" name="number" value="${gvNext('giftRegister', 'GRT-')}">`)}${field('Arah', '<select class="input" name="dir"><option value="in">Diterima</option><option value="out">Diberikan</option></select>')}${field('Tanggal diterima / diberikan', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Karyawan', `<select class="input" name="employeeId">${DB.employees.filter(e => e.active !== false).map(e => `<option value="${e.id}">${esc(e.name)}</option>`).join('')}</select>`)}
    ${field('Pemberi / penerima', `<input class="input" name="party" list="gift-parties"><datalist id="gift-parties">${parties.map(p => `<option value="${esc(p)}">`).join('')}</datalist>`)}${field('Taksiran nilai', '<input class="input num" type="number" name="value">')}${field('Bentuk & keterangan', '<input class="input" name="desc" placeholder="mis. parsel Lebaran, voucher, jamuan, tiket">', 'span2')}</div><p class="muted small">Batas wajib lapor ${money(cfg.threshold)}; laporkan paling lambat ${cfg.days} hari sejak diterima.</p></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Laporkan</button>' });
  const f = $('[data-giftf]', m.el);
  $('[data-ok]', m.el).onclick = async () => { const g = { id: uid(), number: f.number.value.trim(), dir: f.dir.value, date: f.date.value, reportedAt: todayISO(), employeeId: f.employeeId.value, party: f.party.value.trim(), desc: f.desc.value.trim(), value: num(f.value.value), status: f.dir.value === 'out' ? 'keep' : 'reported', by: API.user?.name || '' };
    if (!g.party) return toast('Isi nama pemberi/penerima', 'err');
    try { await commitBatch([{ coll: 'giftRegister', data: g }], 'Gratifikasi'); m.close(); toast(giftLate(g) ? 'Dicatat — melewati batas waktu pelaporan' : 'Dilaporkan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}
function openCoi() {
  const Y = todayISO().slice(0, 4), row = i => `<tr data-coi><td><input class="input" name="p" value="${esc(i.party || '')}"></td><td><input class="input" name="r" value="${esc(i.relation || '')}" placeholder="saudara, pemilik, komisaris…"></td><td><input class="input" name="k" value="${esc(i.interest || '')}"></td></tr>`;
  const m = openModal({ title: 'Deklarasi benturan kepentingan ' + Y, size: 'lg', body: `<form data-coif onsubmit="return false">${field('Karyawan', `<select class="input" name="employeeId">${DB.employees.filter(e => e.active !== false).map(e => `<option value="${e.id}">${esc(e.name)}</option>`).join('')}</select>`)}<label class="check"><input type="checkbox" name="none"> Saya tidak memiliki benturan kepentingan</label>
    <table class="table compact"><thead><tr><th>Pihak (perusahaan / orang)</th><th>Hubungan</th><th>Kepentingan</th></tr></thead><tbody data-cois>${row({})}</tbody></table><button type="button" class="btn sm" data-coi-add>${icon('plus', 14)} Baris</button></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-coif]', m.el); $('[data-coi-add]', m.el).onclick = () => { $('[data-cois]', f).insertAdjacentHTML('beforeend', row({})); };
  $('[data-ok]', m.el).onclick = async () => { const items = $$('[data-coi]', f).map(r => ({ party: $('[name=p]', r).value.trim(), relation: $('[name=r]', r).value.trim(), interest: $('[name=k]', r).value.trim() })).filter(i => i.party);
    if (!f.none.checked && !items.length) return toast('Isi pihak terkait atau centang "tidak memiliki"', 'err');
    try { await commitBatch([{ coll: 'coiDecls', data: { id: `coi-${f.employeeId.value}-${Y}`, employeeId: f.employeeId.value, year: Y, date: todayISO(), none: f.none.checked, items: f.none.checked ? [] : items } }], 'Deklarasi'); m.close(); toast('Deklarasi disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}

/* ---------------------------------------------------------
   3. Register risiko
   risks: { number, title, cat, owner, cause, effect, L, I (inheren), controls, rL, rI (residual), treat, appetite,
            actions:[{ text, due, done }], status open|closed, reviews:[{ date, rL, rI, note, by }] }
   --------------------------------------------------------- */
const RISK_CAT = { strat: 'Strategis', ops: 'Operasional', fin: 'Keuangan', comp: 'Kepatuhan & hukum', rep: 'Reputasi', it: 'Teknologi & data', fraud: 'Kecurangan' };
const RISK_TREAT = { mitigate: 'Mitigasi', accept: 'Terima', transfer: 'Alihkan (asuransi/kontrak)', avoid: 'Hindari' };
const riskLevel = s => s >= 20 ? ['Ekstrem', 'st-void', '#b91c1c', 1] : s >= 10 ? ['Tinggi', 'st-overdue', '#ea580c', 3] : s >= 5 ? ['Menengah', 'st-partial', '#ca8a04', 6] : ['Rendah', 'st-paid', '#16a34a', 12];
const riskRes = r => num(r.rL || r.L) * num(r.rI || r.I);
const riskNextReview = r => { const last = [...(r.reviews || [])].sort((a, b) => b.date.localeCompare(a.date))[0]?.date || r.created?.slice(0, 10) || todayISO(); return addMonthsKeep(last, riskLevel(riskRes(r))[3]); };
/* Matriks 5×5: jumlah risiko per sel (kemungkinan × dampak), inheren atau residual */
function riskHeat(R, residual = true) { const H = Array.from({ length: 5 }, () => Array(5).fill(0)); for (const r of R) { const l = num(residual ? r.rL || r.L : r.L), i = num(residual ? r.rI || r.I : r.I); if (l >= 1 && l <= 5 && i >= 1 && i <= 5) H[l - 1][i - 1]++; } return H; }
function heatHtml(H) {
  return `<table class="heat" style="border-collapse:collapse;font-size:12px"><tbody>${[5, 4, 3, 2, 1].map(l => `<tr><th style="padding:4px 8px;text-align:right">${l}</th>${[1, 2, 3, 4, 5].map(i => { const n = H[l - 1][i - 1], c = riskLevel(l * i)[2]; return `<td title="Kemungkinan ${l} × dampak ${i} = ${l * i}" style="width:54px;height:38px;text-align:center;border:2px solid var(--surface,#fff);background:${c}${n ? '' : '33'};color:${n ? '#fff' : 'inherit'};font-weight:600">${n || ''}</td>`; }).join('')}</tr>`).join('')}<tr><th></th>${[1, 2, 3, 4, 5].map(i => `<th style="padding:4px">${i}</th>`).join('')}</tr></tbody></table><div class="muted small">↑ kemungkinan · → dampak</div>`;
}
function pageRisks(params) {
  const w = can('write'), st = params.st || 'open', R = DB.risks.filter(r => st === 'all' || r.status === st), open = DB.risks.filter(r => r.status === 'open'), T = todayISO();
  const late = open.flatMap(r => (r.actions || []).filter(a => !a.done && a.due && a.due < T).map(a => ({ r, a }))), dueRev = open.filter(r => riskNextReview(r) < T);
  return pageHead('Register Risiko', w ? `<button class="btn primary" data-risk-new>${icon('plus', 16)} Risiko baru</button><button class="btn" data-risk-csv>${icon('download', 16)} CSV</button>` : '', 'Identifikasi risiko, nilai kemungkinan × dampak sebelum dan sesudah pengendalian, tetapkan pemilik dan rencana penanganan, lalu tinjau berkala — risiko tinggi tiap kuartal, ekstrem tiap bulan.') + tabs(GOV_TABS, '#/risks') +
    `<div class="kpis row"><div class="kpi"><span>Risiko terbuka</span><b>${open.length}</b></div><div class="kpi ${open.some(r => riskRes(r) >= 10) ? 'warn' : ''}"><span>Residual tinggi/ekstrem</span><b>${open.filter(r => riskRes(r) >= 10).length}</b></div><div class="kpi ${late.length ? 'warn' : ''}"><span>Tindakan lewat tenggat</span><b>${late.length}</b></div><div class="kpi ${dueRev.length ? 'warn' : ''}"><span>Perlu ditinjau</span><b>${dueRev.length}</b></div></div>
    <div class="grid g2"><div class="card"><h3>Peta risiko inheren</h3>${heatHtml(riskHeat(open, false))}</div><div class="card"><h3>Peta risiko residual</h3>${heatHtml(riskHeat(open, true))}</div></div>
    <nav class="seg">${[['open', 'Terbuka'], ['closed', 'Ditutup'], ['all', 'Semua']].map(([k, l]) => `<a href="#/risks?st=${k}" class="${st === k ? 'active' : ''}">${l}</a>`).join('')}</nav>` +
    dataTable([{ h: 'Kode', f: r => `<b>${esc(r.number)}</b>` }, { h: 'Risiko', f: r => `${esc(r.title)}<div class="muted small">${esc(RISK_CAT[r.cat] || '')} · pemilik ${esc(r.owner || '—')}</div>` }, { h: 'Inheren', f: r => { const s = num(r.L) * num(r.I), l = riskLevel(s); return `<span class="pill ${l[1]}">${s} ${l[0]}</span>`; } }, { h: 'Residual', f: r => { const s = riskRes(r), l = riskLevel(s); return `<span class="pill ${l[1]}">${s} ${l[0]}</span>`; } },
      { h: 'Penanganan', f: r => `${esc(RISK_TREAT[r.treat] || '')}<div class="muted small">${(r.actions || []).filter(a => a.done).length}/${(r.actions || []).length} tindakan selesai${(r.actions || []).some(a => !a.done && a.due && a.due < T) ? ' · <span class="neg">lewat tenggat</span>' : ''}</div>` }, { h: 'Tinjauan berikut', f: r => r.status === 'open' ? `<span class="${riskNextReview(r) < T ? 'neg' : ''}">${fmtDate(riskNextReview(r))}</span>` : '—' },
      { h: '', f: r => w ? `<button class="btn sm" data-risk-edit="${r.id}">Ubah</button>${r.status === 'open' ? ` <button class="btn sm" data-risk-rev="${r.id}">Tinjau</button>` : ''}` : '' }], R.sort((a, b) => riskRes(b) - riskRes(a)), { empty: 'Belum ada risiko tercatat.' });
}
function openRisk(id) {
  const src = id ? byId('risks', id) : null, r = src ? structuredClone(src) : { number: gvNext('risks', 'R-'), title: '', cat: 'ops', owner: '', cause: '', effect: '', L: 3, I: 3, controls: '', rL: 2, rI: 3, treat: 'mitigate', actions: [], status: 'open' };
  const sc = (n, v) => `<select class="input" name="${n}">${[1, 2, 3, 4, 5].map(x => `<option ${x === num(v) ? 'selected' : ''}>${x}</option>`).join('')}</select>`;
  const act = a => `<tr data-ra><td><input class="input" name="t" value="${esc(a.text || '')}"></td><td><input class="input" type="date" name="d" value="${a.due || ''}"></td><td><input type="checkbox" name="x" ${a.done ? 'checked' : ''}></td></tr>`;
  const m = openModal({ title: src ? 'Ubah risiko ' + r.number : 'Risiko baru', size: 'lg', body: `<form data-riskf onsubmit="return false"><div class="grid g3">${field('Kode', `<input class="input" name="number" value="${esc(r.number)}">`)}${field('Risiko', `<input class="input" name="title" value="${esc(r.title)}">`, 'span2')}${field('Kategori', `<select class="input" name="cat">${Object.entries(RISK_CAT).map(([k, l]) => `<option value="${k}" ${k === r.cat ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}${field('Pemilik risiko', `<input class="input" name="owner" value="${esc(r.owner)}">`)}${field('Status', `<select class="input" name="status"><option value="open">Terbuka</option><option value="closed" ${r.status === 'closed' ? 'selected' : ''}>Ditutup</option></select>`)}
    ${field('Penyebab', `<input class="input" name="cause" value="${esc(r.cause)}">`, 'span2')}${field('Dampak', `<input class="input" name="effect" value="${esc(r.effect)}">`)}${field('Kemungkinan inheren (1–5)', sc('L', r.L))}${field('Dampak inheren (1–5)', sc('I', r.I))}<div></div>${field('Pengendalian yang ada', `<input class="input" name="controls" value="${esc(r.controls)}">`, 'span3')}${field('Kemungkinan residual', sc('rL', r.rL))}${field('Dampak residual', sc('rI', r.rI))}${field('Penanganan', `<select class="input" name="treat">${Object.entries(RISK_TREAT).map(([k, l]) => `<option value="${k}" ${k === r.treat ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}</div>
    <h4>Rencana tindakan</h4><table class="table compact"><thead><tr><th>Tindakan</th><th>Tenggat</th><th>Selesai</th></tr></thead><tbody data-ras>${(r.actions.length ? r.actions : [{}]).map(act).join('')}</tbody></table><button type="button" class="btn sm" data-ra-add>${icon('plus', 14)} Tindakan</button><p data-risk-info class="small"></p></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-riskf]', m.el), sync = () => { const a = num(f.L.value) * num(f.I.value), b = num(f.rL.value) * num(f.rI.value); $('[data-risk-info]', f).innerHTML = `Inheren <b>${a}</b> (${riskLevel(a)[0]}) → residual <b>${b}</b> (${riskLevel(b)[0]})${b > a ? ' · <span class="neg">residual lebih tinggi dari inheren</span>' : ''}`; };
  f.addEventListener('change', sync); sync(); $('[data-ra-add]', m.el).onclick = () => { $('[data-ras]', f).insertAdjacentHTML('beforeend', act({})); };
  $('[data-ok]', m.el).onclick = async () => { if (!f.title.value.trim()) return toast('Isi nama risiko', 'err');
    const x = { ...(src || { id: uid(), created: new Date().toISOString(), reviews: [] }), number: f.number.value.trim(), title: f.title.value.trim(), cat: f.cat.value, owner: f.owner.value.trim(), status: f.status.value, cause: f.cause.value.trim(), effect: f.effect.value.trim(), L: num(f.L.value), I: num(f.I.value), controls: f.controls.value.trim(), rL: num(f.rL.value), rI: num(f.rI.value), treat: f.treat.value,
      actions: $$('[data-ra]', f).map(r => ({ text: $('[name=t]', r).value.trim(), due: $('[name=d]', r).value, done: $('[name=x]', r).checked })).filter(a => a.text) };
    try { await commitBatch([{ coll: 'risks', data: x }], 'Register risiko'); m.close(); toast('Disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}

CLICK_EXT.push(
  ['[data-apu-cfg]', (x, e, { A }) => A(openApuCfg)],
  ['[data-kyc]', (x, e, { W }) => W(() => openKyc(x.dataset.kyc))],
  ['[data-ltkt-rep]', (x, e, { W }) => W(async () => { const [id, cid, date, amt] = x.dataset.ltktRep.split('|'), ref = await promptDialog('Nomor laporan goAML / tanda terima PPATK:', { title: 'LTKT dilaporkan' }); if (ref == null) return;
    try { await commitBatch([{ coll: 'ltktReports', data: { id, customerId: cid, date, amount: num(amt), reportedAt: todayISO(), ref: ref.trim(), by: API.user?.name || '' } }], 'LTKT'); toast('Ditandai dilaporkan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-gift-new]', (x, e, { W }) => W(openGiftReport)],
  ['[data-coi-new]', (x, e, { W }) => W(openCoi)],
  ['[data-gift-cfg]', (x, e, { A }) => A(async () => { const c = giftCfg(), t = await promptDialog('Batas nilai wajib lapor (Rp):', { title: 'Gratifikasi', type: 'number', value: String(c.threshold) }); if (t == null) return; const d = await promptDialog('Batas waktu pelaporan (hari):', { title: 'Gratifikasi', type: 'number', value: String(c.days) }); if (d == null) return;
    try { await saveCompany({ ...DB.company, gifts: { threshold: num(t), days: Math.max(1, num(d)) } }); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-gift-dec]', (x, e, { A }) => A(async () => { const g = byId('giftRegister', x.dataset.giftDec);
    const m = openModal({ title: 'Keputusan ' + g.number, body: `<form data-gdf onsubmit="return false">${field('Keputusan', `<select class="input" name="st">${Object.entries(GIFT_ST).filter(([k]) => k !== 'reported').map(([k, [l]]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${field('Alasan / tindak lanjut', '<input class="input" name="why">')}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
    $('[data-ok]', m.el).onclick = async () => { const f = $('[data-gdf]', m.el); try { await commitBatch([{ coll: 'giftRegister', data: { ...g, status: f.st.value, decision: f.why.value.trim(), decidedBy: API.user?.name || '', decidedAt: todayISO() } }], 'Keputusan gratifikasi'); m.close(); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
  ['[data-risk-new]', (x, e, { W }) => W(() => openRisk())],
  ['[data-risk-edit]', (x, e, { W }) => W(() => openRisk(x.dataset.riskEdit))],
  ['[data-risk-rev]', (x, e, { W }) => W(async () => { const r = byId('risks', x.dataset.riskRev), sc = (n, v) => `<select class="input" name="${n}">${[1, 2, 3, 4, 5].map(i => `<option ${i === num(v) ? 'selected' : ''}>${i}</option>`).join('')}</select>`;
    const m = openModal({ title: 'Tinjau ' + r.number + ' · ' + r.title, body: `<form data-rvf onsubmit="return false"><div class="grid g2">${field('Kemungkinan residual', sc('rL', r.rL))}${field('Dampak residual', sc('rI', r.rI))}</div>${field('Catatan tinjauan', '<input class="input" name="note">')}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan tinjauan</button>' });
    $('[data-ok]', m.el).onclick = async () => { const f = $('[data-rvf]', m.el), rv = { date: todayISO(), rL: num(f.rL.value), rI: num(f.rI.value), note: f.note.value.trim(), by: API.user?.name || '' };
      try { await commitBatch([{ coll: 'risks', data: { ...r, rL: rv.rL, rI: rv.rI, reviews: [...(r.reviews || []), rv] } }], 'Tinjauan risiko'); m.close(); toast('Tinjauan dicatat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
  ['[data-risk-csv]', () => download('register-risiko.csv', ['Kode;Risiko;Kategori;Pemilik;Penyebab;Dampak;L;I;Inheren;Pengendalian;rL;rI;Residual;Penanganan;Status;Tindakan', ...DB.risks.map(r => [r.number, r.title, RISK_CAT[r.cat], r.owner, r.cause, r.effect, r.L, r.I, num(r.L) * num(r.I), r.controls, r.rL, r.rI, riskRes(r), RISK_TREAT[r.treat], r.status, (r.actions || []).map(a => `${a.done ? '[x]' : '[ ]'} ${a.text} ${a.due || ''}`).join(' | ')].map(v => String(v ?? '').replace(/[;\n]/g, ',')).join(';'))].join('\n'), 'text/csv')],
);
document.addEventListener('submit', e => {
  const f = e.target; if (!f.matches?.('[data-aml-f],[data-gift-f]')) return; e.preventDefault();
  location.hash = f.matches('[data-aml-f]') ? `#/aml?v=ltkt&from=${f.from.value}&to=${f.to.value}` : `#/gifts?v=${f.v.value}&y=${f.y.value}`;
});
