'use strict';
/* =========================================================
   Batch BA — Lembaga amil zakat (PSAK 109), BUMDes (unit usaha, penyertaan modal, pembagian hasil usaha),
   emisi karbon lingkup 1 & 2 dari pengeluaran BBM/listrik
   ========================================================= */
Object.assign(IND_MODS, {
  zis: ['Lembaga amil zakat (PSAK 109)', 'Penerimaan zakat, infak/sedekah, dan dana nonhalal dengan bukti setor zakat, penyaluran per asnaf, hak amil maksimal 1/8, laporan perubahan dana per jenis dana, dan rasio penyaluran (ACR).', '#/zis'],
  bumdes: ['BUMDes', 'Unit usaha desa, penyertaan modal desa & masyarakat, laba rugi per unit, pembagian hasil usaha (PADes, cadangan, insentif, sosial) dan laporan pertanggungjawaban.', '#/bumdes'],
});
Object.assign(IND_ACCTS, {
  zis: [['3-3810', 'Dana Zakat', 'equity', 'zis_zakat'], ['3-3820', 'Dana Infak/Sedekah', 'equity', 'zis_infak'], ['3-3830', 'Dana Amil', 'equity', 'zis_amil'], ['3-3840', 'Dana Nonhalal', 'equity', 'zis_nonhalal']],
  bumdes: [['3-3910', 'Penyertaan Modal Desa', 'equity', 'bd_cap_desa'], ['3-3920', 'Penyertaan Modal Masyarakat', 'equity', 'bd_cap_mas'], ['3-3930', 'Cadangan BUMDes', 'equity', 'bd_reserve'], ['2-2810', 'Utang Hasil Usaha ke Desa (PADes)', 'ocl', 'bd_pades'], ['2-2820', 'Utang Pembagian Hasil Usaha Lainnya', 'ocl', 'bd_shu_other']],
});
ACCT_TABS.push(['#/emissions', 'Emisi karbon']);
const i7S = k => sysAcct(k)?.id || '';
const i7J = (date, memo, lines, extra = {}) => ({ id: uid(), number: numberAllocator()('journal') || 'JU-' + Date.now().toString(36).toUpperCase(), date, memo, created: new Date().toISOString(), ...extra, lines: lines.filter(l => round2(l.debit) || round2(l.credit)) });

/* ---------------------------------------------------------
   1. Lembaga amil zakat (PSAK 109)
   zisTxns: { number, date, kind in|out|amil, fund zakat|infak|amil|nonhalal, sub (jenis zakat/infak), name (muzakki/mustahik), npwp,
              asnaf, program, amount, acct (kas/bank), journalId }
   --------------------------------------------------------- */
const ZIS_FUND = { zakat: ['Zakat', 'zis_zakat'], infak: ['Infak/sedekah', 'zis_infak'], amil: ['Amil', 'zis_amil'], nonhalal: ['Nonhalal', 'zis_nonhalal'] };
const ZIS_SUB = { zakat: ['Zakat maal', 'Zakat profesi/penghasilan', 'Zakat fitrah', 'Zakat perdagangan', 'Zakat pertanian'], infak: ['Infak/sedekah tidak terikat', 'Infak/sedekah terikat program', 'Wakaf tunai (titipan)'], nonhalal: ['Jasa giro/bunga bank konvensional', 'Pendapatan nonhalal lainnya'] };
const ASNAF = { fakir: 'Fakir', miskin: 'Miskin', amil: 'Amil', mualaf: 'Mualaf', riqab: 'Riqab', gharimin: 'Gharimin', fisabilillah: 'Fisabilillah', ibnusabil: 'Ibnu sabil' };
const zisCfg = () => ({ amilZakat: 12.5, amilInfak: 20, ...(DB.company.zis || {}) });
/* Penerimaan: Dr Kas / Cr Dana; penyaluran: Dr Dana / Cr Kas; hak amil: Dr Dana Zakat/Infak / Cr Dana Amil */
function zisOps(t) {
  const fund = i7S(ZIS_FUND[t.fund][1]), amt = round2(t.amount);
  const lines = t.kind === 'in' ? [{ acct: t.acct, debit: amt, desc: t.sub || '' }, { acct: fund, credit: amt, desc: t.name || '' }] : [{ acct: fund, debit: amt, desc: t.asnaf ? ASNAF[t.asnaf] : t.program || '' }, { acct: t.acct, credit: amt, desc: t.name || '' }];
  const j = i7J(t.date, `${t.kind === 'in' ? 'Penerimaan' : 'Penyaluran'} ${ZIS_FUND[t.fund][0].toLowerCase()} ${t.number}${t.name ? ' — ' + t.name : ''}`, lines, { zisId: t.id });
  return [{ coll: 'journals', data: j }, { coll: 'zisTxns', data: { ...t, amount: amt, journalId: j.id } }];
}
/* Hak amil periode: persentase dari penerimaan zakat & infak (zakat maks. 1/8 = 12,5%) dikurangi yang sudah dialokasikan */
function zisAmilOps(from, to, cfg = zisCfg()) {
  const R = DB.zisTxns.filter(t => t.kind === 'in' && t.date >= from && t.date <= to), done = DB.zisTxns.filter(t => t.kind === 'amil' && t.period === `${from}|${to}`);
  if (done.length) return [];
  const z = round2(sum(R.filter(t => t.fund === 'zakat'), t => t.amount) * Math.min(12.5, num(cfg.amilZakat)) / 100), i = round2(sum(R.filter(t => t.fund === 'infak'), t => t.amount) * num(cfg.amilInfak) / 100);
  if (!(z + i)) return [];
  const id = uid(), j = i7J(to, `Hak amil ${fmtDate(from)} – ${fmtDate(to)}`, [{ acct: i7S('zis_zakat'), debit: z, desc: `Bagian amil ${cfg.amilZakat}% zakat` }, { acct: i7S('zis_infak'), debit: i, desc: `Bagian amil ${cfg.amilInfak}% infak` }, { acct: i7S('zis_amil'), credit: round2(z + i) }], { zisId: id });
  return [{ coll: 'journals', data: j }, { coll: 'zisTxns', data: { id, number: 'AMIL-' + to.slice(0, 7), date: to, kind: 'amil', fund: 'amil', period: `${from}|${to}`, amount: round2(z + i), zakat: z, infak: i, journalId: j.id } }];
}
/* Laporan perubahan dana per jenis: saldo awal, penerimaan, bagian amil, penyaluran, saldo akhir (dari buku besar) */
function zisChanges(from, to) {
  return Object.entries(ZIS_FUND).map(([k, [label, sys]]) => { const a = i7S(sys), P = ledger().filter(x => x.acct === a);
    const open = round2(sum(P.filter(x => x.date < from), x => x.cr - x.dr)), cur = P.filter(x => x.date >= from && x.date <= to);
    const T = DB.zisTxns.filter(t => t.date >= from && t.date <= to), jid = new Set(T.filter(t => t.kind === 'amil').map(t => t.journalId));
    const inn = round2(sum(cur.filter(x => x.cr > 0 && !jid.has(x.id)), x => x.cr)), amilIn = round2(sum(cur.filter(x => x.cr > 0 && jid.has(x.id)), x => x.cr)), amilOut = round2(sum(cur.filter(x => x.dr > 0 && jid.has(x.id)), x => x.dr)), out = round2(sum(cur.filter(x => x.dr > 0 && !jid.has(x.id)), x => x.dr));
    return { k, label, open, in: round2(inn + amilIn), amil: amilOut, out, close: round2(open + inn + amilIn - amilOut - out) }; });
}
/* Rasio penyaluran (allocation to collection ratio) standar BAZNAS */
function zisAcr(from, to) {
  const T = DB.zisTxns.filter(t => t.date >= from && t.date <= to && ['zakat', 'infak'].includes(t.fund)), c = sum(T.filter(t => t.kind === 'in'), t => t.amount), d = sum(T.filter(t => t.kind === 'out'), t => t.amount), r = c ? d / c * 100 : 0;
  return { collected: round2(c), distributed: round2(d), ratio: Math.round(r * 10) / 10, label: r >= 90 ? 'Sangat efektif' : r >= 70 ? 'Efektif' : r >= 50 ? 'Cukup efektif' : r >= 20 ? 'Di bawah harapan' : 'Tidak efektif' };
}
function zisPrint(t) {
  const co = DB.company;
  printSheet('Bukti Setor Zakat ' + t.number, `<h2 style="text-align:center;margin:0">${esc(co.legalName || co.name)}</h2><p style="text-align:center">${esc(co.address || '')}${co.npwp ? ' · NPWP ' + esc(co.npwp) : ''}</p><h3 style="text-align:center">BUKTI SETOR ${t.fund === 'zakat' ? 'ZAKAT' : 'INFAK/SEDEKAH'}</h3>
    <table><tr><td>Nomor</td><td>${esc(t.number)}</td></tr><tr><td>Tanggal</td><td>${esc(fmtDate(t.date))}</td></tr><tr><td>${t.fund === 'zakat' ? 'Muzakki' : 'Munfiq'}</td><td>${esc(t.name || 'Hamba Allah')}</td></tr><tr><td>NPWP / NIK</td><td>${esc(t.npwp || '—')}</td></tr><tr><td>Jenis</td><td>${esc(t.sub || ZIS_FUND[t.fund][0])}</td></tr><tr><td>Jumlah</td><td><b>${money(t.amount)}</b>${typeof terbilang === 'function' ? `<br><i>${esc(terbilang(Math.round(t.amount)))} rupiah</i>` : ''}</td></tr></table>
    ${t.fund === 'zakat' ? '<p style="font-size:11px">Zakat yang dibayarkan kepada badan/lembaga amil zakat yang dibentuk atau disahkan pemerintah dapat dikurangkan dari penghasilan bruto (PP 60/2010).</p>' : ''}<p style="margin-top:30px">Semoga Allah memberikan pahala atas apa yang engkau berikan, menjadikannya pembersih, dan memberkahi harta yang tersisa.</p><p style="text-align:right;margin-top:40px">Amil penerima<br><br><br>( ${esc(t.by || '……………………')} )</p>`);
}
function pageZis(params) {
  const head = pageHead('Lembaga Amil Zakat', '', 'Pengelolaan zakat, infak/sedekah, dan dana nonhalal sesuai PSAK 109: setiap jenis dana dicatat terpisah, hak amil dialokasikan dari penerimaan, penyaluran per asnaf, serta laporan perubahan dana.') + indTabs('#/zis');
  if (!indOn('zis')) return head + indGate('zis');
  const w = can('write'), Y = todayISO().slice(0, 4), from = params.from || Y + '-01-01', to = params.to || todayISO(), v = params.v || 'txn', cfg = zisCfg();
  const C = zisChanges(from, to), A = zisAcr(from, to), T = DB.zisTxns.filter(t => t.date >= from && t.date <= to).sort((a, b) => (b.date + b.number).localeCompare(a.date + a.number));
  const top = head + `<div class="filters">${w ? `<button class="btn primary" data-zis-new="in">Terima zakat/infak</button><button class="btn" data-zis-new="out">Salurkan</button><button class="btn" data-zis-amil="${from}|${to}">Alokasikan hak amil</button>` : ''}${can('admin') ? `<button class="btn" data-zis-cfg>${icon('gear', 16)} Persentase amil</button>` : ''}</div>
    <form class="filters" data-zis-f><label>Dari <input class="input" type="date" name="from" value="${from}"></label><label>Sampai <input class="input" type="date" name="to" value="${to}"></label><input type="hidden" name="v" value="${v}"><button class="btn">Terapkan</button></form>
    <nav class="seg">${[['txn', 'Transaksi'], ['fund', 'Perubahan dana'], ['asnaf', 'Penyaluran per asnaf']].map(([k, l]) => `<a href="#/zis?v=${k}&from=${from}&to=${to}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>
    <div class="kpis row">${C.map(c => `<div class="kpi"><span>Saldo dana ${esc(c.label.toLowerCase())}</span><b>${money(c.close)}</b></div>`).join('')}<div class="kpi ${A.ratio < 70 && A.collected ? 'warn' : ''}"><span>Rasio penyaluran (ACR)</span><b>${A.ratio}%</b><small>${A.collected ? A.label : '—'}</small></div></div>`;
  if (v === 'fund') return top + dataTable([{ h: 'Jenis dana', f: c => `<b>${esc(c.label)}</b>` }, { h: 'Saldo awal', cls: 'num', f: c => money(c.open) }, { h: 'Penerimaan', cls: 'num', f: c => money(c.in) }, { h: 'Bagian amil', cls: 'num', f: c => c.amil ? `(${money(c.amil)})` : '—' }, { h: 'Penyaluran / penggunaan', cls: 'num', f: c => c.out ? `(${money(c.out)})` : '—' }, { h: 'Saldo akhir', cls: 'num', f: c => `<b>${money(c.close)}</b>` }], C, { foot: `<tr class="k-sub"><td>Jumlah</td><td class="num">${money(sum(C, c => c.open))}</td><td class="num">${money(sum(C, c => c.in))}</td><td class="num">(${money(sum(C, c => c.amil))})</td><td class="num">(${money(sum(C, c => c.out))})</td><td class="num">${money(sum(C, c => c.close))}</td></tr>` }) +
    `<p class="muted small">Penerimaan dana amil termasuk bagian amil dari zakat (maks. ${Math.min(12.5, cfg.amilZakat)}%) dan infak (${cfg.amilInfak}%). Dana nonhalal (mis. jasa giro bank konvensional) hanya boleh disalurkan untuk kepentingan sosial, bukan untuk operasional amil. Laporan ini menjadi bagian Laporan Perubahan Dana pada laporan keuangan amil.</p>`;
  if (v === 'asnaf') { const O = T.filter(t => t.kind === 'out'), rows = Object.entries(ASNAF).map(([k, l]) => ({ l, z: sum(O.filter(t => t.asnaf === k && t.fund === 'zakat'), t => t.amount), i: sum(O.filter(t => t.asnaf === k && t.fund === 'infak'), t => t.amount), n: new Set(O.filter(t => t.asnaf === k).map(t => t.name)).size })).filter(r => r.z || r.i), prog = [...new Set(O.map(t => t.program).filter(Boolean))].map(p => ({ p, v: sum(O.filter(t => t.program === p), t => t.amount), n: O.filter(t => t.program === p).length }));
    return top + `<div class="grid g2"><div class="card"><h3>Per asnaf</h3>${dataTable([{ h: 'Asnaf', f: r => esc(r.l) }, { h: 'Zakat', cls: 'num', f: r => money(r.z) }, { h: 'Infak', cls: 'num', f: r => money(r.i) }, { h: 'Penerima', cls: 'num', f: r => r.n }], rows, { empty: 'Belum ada penyaluran.' })}</div><div class="card"><h3>Per program</h3>${dataTable([{ h: 'Program', f: r => esc(r.p) }, { h: 'Transaksi', cls: 'num', f: r => r.n }, { h: 'Jumlah', cls: 'num', f: r => money(r.v) }], prog, { empty: 'Belum ada program.' })}</div></div>` +
      `<p class="muted small">Zakat hanya boleh disalurkan kepada delapan asnaf; bagian amil dari zakat dicatat lewat alokasi hak amil, bukan penyaluran langsung. ACR ${A.ratio}%: disalurkan ${money(A.distributed)} dari penerimaan ${money(A.collected)} pada periode ini.</p>`; }
  return top + dataTable([{ h: 'No.', f: t => `<b>${esc(t.number)}</b>` }, { h: 'Tanggal', f: t => fmtDate(t.date) }, { h: 'Jenis', f: t => `<span class="pill ${t.kind === 'in' ? 'st-paid' : t.kind === 'amil' ? '' : 'st-overdue'}">${t.kind === 'in' ? 'Terima' : t.kind === 'amil' ? 'Hak amil' : 'Salur'}</span> ${esc(ZIS_FUND[t.fund][0])}` },
    { h: 'Keterangan', f: t => `${esc(t.name || '')}<div class="muted small">${esc([t.sub, t.asnaf && ASNAF[t.asnaf], t.program].filter(Boolean).join(' · '))}${t.kind === 'amil' ? `zakat ${money(t.zakat)} · infak ${money(t.infak)}` : ''}</div>` }, { h: 'Jumlah', cls: 'num', f: t => money(t.amount) },
    { h: '', f: t => `${t.kind === 'in' ? `<button class="btn sm" data-zis-print="${t.id}">Bukti setor</button> ` : ''}${w ? `<button class="btn sm danger" data-zis-del="${t.id}">Hapus</button>` : ''}` }], T, { empty: 'Belum ada transaksi pada periode ini.' });
}
function openZis(kind) {
  const cash = DB.accounts.filter(a => a.type === 'bank' && a.active !== false), fundOpts = kind === 'in' ? ['zakat', 'infak', 'nonhalal'] : ['zakat', 'infak', 'amil', 'nonhalal'];
  const m = openModal({ title: kind === 'in' ? 'Penerimaan zakat / infak / dana nonhalal' : 'Penyaluran dana', body: `<form data-zisf onsubmit="return false"><div class="grid g3">${field('No.', `<input class="input" name="number" value="${(kind === 'in' ? 'BSZ-' : 'SLR-') + String(DB.zisTxns.filter(t => t.kind === kind).length + 1).padStart(4, '0')}">`)}${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Jenis dana', `<select class="input" name="fund">${fundOpts.map(k => `<option value="${k}">${ZIS_FUND[k][0]}</option>`).join('')}</select>`)}
    ${kind === 'in' ? `${field('Rincian', '<select class="input" name="sub"></select>')}${field('Nama muzakki / munfiq', '<input class="input" name="name" placeholder="kosong = Hamba Allah">')}${field('NPWP / NIK', '<input class="input" name="npwp">')}` : `${field('Asnaf', `<select class="input" name="asnaf"><option value="">—</option>${Object.entries(ASNAF).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${field('Mustahik / penerima', '<input class="input" name="name">')}${field('Program', `<input class="input" name="program" list="zis-progs"><datalist id="zis-progs">${[...new Set(DB.zisTxns.map(t => t.program).filter(Boolean))].map(p => `<option value="${esc(p)}">`).join('')}</datalist>`)}`}
    ${field('Jumlah', '<input class="input num" type="number" name="amount">')}${field(kind === 'in' ? 'Diterima di' : 'Dibayar dari', `<select class="input" name="acct">${options(cash, firstBank())}</select>`)}</div><p data-zis-info class="small"></p></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-zisf]', m.el);
  const sync = () => { if (f.sub) f.sub.innerHTML = (ZIS_SUB[f.fund.value] || []).map(s => `<option>${s}</option>`).join('');
    if (f.asnaf) { const z = f.fund.value === 'zakat'; f.asnaf.disabled = !z && f.fund.value !== 'infak'; if (f.fund.value === 'amil' || f.fund.value === 'nonhalal') f.asnaf.value = '';
      const bal = zisChanges('1900-01-01', f.date.value).find(c => c.k === f.fund.value); $('[data-zis-info]', f).textContent = `Saldo dana ${ZIS_FUND[f.fund.value][0].toLowerCase()}: ${money(bal.close)}${f.fund.value === 'nonhalal' ? ' · hanya untuk kepentingan sosial' : ''}`; } };
  f.fund.addEventListener('change', sync); sync();
  $('[data-ok]', m.el).onclick = async () => { const t = { id: uid(), kind, number: f.number.value.trim(), date: f.date.value, fund: f.fund.value, sub: f.sub?.value || '', name: f.name.value.trim(), npwp: f.npwp?.value.trim() || '', asnaf: f.asnaf?.value || '', program: f.program?.value.trim() || '', amount: num(f.amount.value), acct: f.acct.value, by: API.user?.name || '' };
    if (!(t.amount > 0)) return toast('Isi jumlah', 'err');
    if (kind === 'out') { if (t.fund === 'zakat' && !t.asnaf) return toast('Zakat wajib disalurkan kepada salah satu asnaf', 'err'); if (t.fund === 'zakat' && t.asnaf === 'amil') return toast('Bagian amil dari zakat dicatat lewat "Alokasikan hak amil"', 'err');
      const bal = zisChanges('1900-01-01', t.date).find(c => c.k === t.fund).close; if (t.amount > bal + 0.005 && !confirm(`Penyaluran melebihi saldo dana ${ZIS_FUND[t.fund][0].toLowerCase()} (${money(bal)}). Lanjutkan?`)) return; }
    if (!await closeGuard([t.date])) return;
    try { await commitBatch(zisOps(t), kind === 'in' ? 'Penerimaan ZIS' : 'Penyaluran ZIS'); m.close(); toast('Disimpan'); refresh(); if (kind === 'in' && confirm('Cetak bukti setor?')) zisPrint(byId('zisTxns', t.id) || t); } catch (e) { toast(errMsg(e), 'err'); } };
}

/* ---------------------------------------------------------
   2. BUMDes
   --------------------------------------------------------- */
const bdCfg = () => ({ units: [], split: [['PADes (bagian desa)', 40, 'bd_pades'], ['Cadangan / penambahan modal', 30, 'bd_reserve'], ['Insentif pengurus & karyawan', 15, 'bd_shu_other'], ['Dana sosial desa', 15, 'bd_shu_other']], ...(DB.company.bumdes || {}) });
/* Laba rugi per unit usaha (kelas lokasi yang ditetapkan sebagai unit) */
function bdUnitPl(from, to) {
  const units = bdCfg().units.map(id => DB.classes.find(c => c.id === id)).filter(Boolean), P = ledger().filter(x => x.date >= from && x.date <= to);
  const pl = filt => { let rev = 0, exp = 0; for (const x of P.filter(filt)) { const a = getAcct(x.acct); if (!a) continue; const cls = ATYPE[a.type]?.cls; if (cls === 'income') rev += x.cr - x.dr; else if (cls === 'expense') exp += x.dr - x.cr; } return { rev: round2(rev), exp: round2(exp), net: round2(rev - exp) }; };
  const ids = new Set(units.map(u => u.id));
  return [...units.map(u => ({ u, name: u.name, ...pl(x => x.loc === u.id) })), { u: null, name: 'Umum / kantor pusat BUMDes', ...pl(x => !ids.has(x.loc)) }];
}
/* Pembagian hasil usaha tahun y dari laba bersih (setelah pajak): Dr Saldo laba / Cr pos-pos sesuai persentase AD/ART */
function bdShuOps(y, net, split = bdCfg().split, date = [`${+y + 1}-03-31`, todayISO()].sort()[0]) {
  if (!(net > 0)) return [];
  const re = DB.accounts.find(a => a.sys === 'retained')?.id || DB.accounts.find(a => a.type === 'equity' && /laba ditahan|saldo laba/i.test(a.name))?.id;
  let acc = 0; const lines = split.filter(s => num(s[1]) > 0).map((s, i, A) => { const v = i === A.length - 1 && Math.abs(sum(A, x => num(x[1])) - 100) < 0.001 ? round2(net - acc) : Math.round(net * num(s[1]) / 100); acc += v; return { acct: i7S(s[2]), credit: v, desc: s[0] }; });
  const tot = round2(sum(lines, l => l.credit)), id = uid();
  return [{ coll: 'journals', data: i7J(date, `Pembagian hasil usaha BUMDes tahun ${y}`, [{ acct: re, debit: tot, desc: 'Laba tahun ' + y }, ...lines], { bumdesShu: String(y) }) }, { coll: 'bumdesShus', data: { id, year: String(y), date, net, lines: lines.map(l => ({ label: l.desc, amount: l.credit })) } }];
}
function pageBumdes(params) {
  const head = pageHead('BUMDes', '', 'Badan Usaha Milik Desa: laba rugi per unit usaha, penyertaan modal desa dan masyarakat, pembagian hasil usaha sesuai AD/ART (termasuk Pendapatan Asli Desa), dan laporan pertanggungjawaban kepada musyawarah desa.') + indTabs('#/bumdes');
  if (!indOn('bumdes')) return head + indGate('bumdes');
  const w = can('write'), y = params.y || String(+todayISO().slice(0, 4)), from = `${y}-01-01`, to = `${y}-12-31`, U = bdUnitPl(from, to), cfg = bdCfg(), net = round2(sum(U, u => u.net));
  const capD = -acctBalance(i7S('bd_cap_desa')) || acctBalance(i7S('bd_cap_desa')), capM = acctBalance(i7S('bd_cap_mas')), cap = x => Math.abs(round2(x));
  const shu = DB.bumdesShus.find(s => s.year === y), pades = Math.abs(acctBalance(i7S('bd_pades')));
  return head + `<div class="filters">${w ? `<button class="btn primary" data-bmd-cap>Penyertaan modal</button><button class="btn" data-bmd-pades>Setor PADes ke kas desa</button>` : ''}${can('admin') ? `<button class="btn" data-bmd-cfg>${icon('gear', 16)} Unit usaha &amp; pembagian hasil</button>` : ''}<button class="btn" data-bmd-print="${y}">Cetak LPJ ${y}</button></div>
    <form class="filters" data-bmd-f><input class="input" type="number" name="y" value="${y}" style="width:100px"><button class="btn">Tampilkan</button></form>
    <div class="kpis row"><div class="kpi"><span>Penyertaan modal desa</span><b>${money(cap(capD))}</b></div><div class="kpi"><span>Penyertaan modal masyarakat</span><b>${money(cap(capM))}</b></div><div class="kpi"><span>Laba bersih ${y}</span><b class="${net < 0 ? 'neg' : ''}">${money(net)}</b></div><div class="kpi ${pades ? 'warn' : ''}"><span>PADes belum disetor</span><b>${money(pades)}</b></div></div>` +
    `<h3>Laba rugi per unit usaha ${y}</h3>` + dataTable([{ h: 'Unit usaha', f: u => `<b>${esc(u.name)}</b>` }, { h: 'Pendapatan', cls: 'num', f: u => money(u.rev) }, { h: 'Beban', cls: 'num', f: u => money(u.exp) }, { h: 'Laba (rugi)', cls: 'num', f: u => `<span class="${u.net < 0 ? 'neg' : ''}">${money(u.net)}</span>` }, { h: 'Kontribusi', cls: 'num', f: u => net ? Math.round(u.net / net * 100) + '%' : '—' }], U, { empty: 'Tetapkan unit usaha di pengaturan.', foot: `<tr class="k-sub"><td>Jumlah</td><td class="num">${money(sum(U, u => u.rev))}</td><td class="num">${money(sum(U, u => u.exp))}</td><td class="num">${money(net)}</td><td></td></tr>` }) +
    `<h3>Pembagian hasil usaha</h3>${shu ? dataTable([{ h: 'Pos', f: l => esc(l.label) }, { h: 'Jumlah', cls: 'num', f: l => money(l.amount) }], shu.lines) + `<p class="muted small">Dibukukan ${fmtDate(shu.date)} dari laba ${money(shu.net)}.</p>` : `<table class="table compact">${cfg.split.map(s => `<tr><td>${esc(s[0])}</td><td class="num">${s[1]}%</td><td class="num">${money(net > 0 ? Math.round(net * num(s[1]) / 100) : 0)}</td></tr>`).join('')}</table>${w && net > 0 ? `<p><button class="btn primary" data-bmd-shu="${y}|${net}">Bukukan pembagian hasil ${y}</button></p>` : ''}`}
    <p class="muted small">Unit usaha memakai kelas <b>Lokasi</b>: tandai setiap transaksi dengan lokasi unitnya. Transaksi tanpa unit dianggap kantor pusat BUMDes. Persentase pembagian hasil usaha mengikuti AD/ART dan keputusan musyawarah desa (PP 11/2021); laba dibagi setelah pajak.</p>`;
}
function openBdCfg() {
  const c = bdCfg(), locs = DB.classes.filter(x => x.kind === 'location');
  const m = openModal({ title: 'Unit usaha & pembagian hasil', size: 'lg', body: `<form data-bdc onsubmit="return false"><h4>Unit usaha (kelas lokasi)</h4><div class="grid g3">${locs.map(l => `<label class="check"><input type="checkbox" name="u_${l.id}" ${c.units.includes(l.id) ? 'checked' : ''}> ${esc(l.name)}</label>`).join('') || '<span class="muted small">Belum ada kelas lokasi.</span>'}</div>${field('Tambah unit usaha baru (pisahkan koma)', '<input class="input" name="newUnits" placeholder="Unit simpan pinjam, Unit air bersih, Unit wisata">')}
    <h4>Pembagian hasil usaha (%)</h4>${c.split.map((s, i) => `<div class="grid g3">${field('Pos', `<input class="input" name="sl${i}" value="${esc(s[0])}">`)}${field('%', `<input class="input num" type="number" step="any" name="sp${i}" value="${s[1]}">`)}${field('Akun', `<select class="input" name="sa${i}"><option value="bd_pades" ${s[2] === 'bd_pades' ? 'selected' : ''}>Utang PADes</option><option value="bd_reserve" ${s[2] === 'bd_reserve' ? 'selected' : ''}>Cadangan BUMDes</option><option value="bd_shu_other" ${s[2] === 'bd_shu_other' ? 'selected' : ''}>Utang pembagian lainnya</option></select>`)}</div>`).join('')}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-bdc]', m.el);
  $('[data-ok]', m.el).onclick = async () => { const split = c.split.map((_, i) => [f['sl' + i].value.trim(), num(f['sp' + i].value), f['sa' + i].value]).filter(s => s[0]);
    if (Math.abs(sum(split, s => s[1]) - 100) > 0.001) return toast('Total persentase harus 100%', 'err');
    const nu = f.newUnits.value.split(',').map(s => s.trim()).filter(Boolean).map(name => ({ id: uid(), name, kind: 'location', active: true }));
    const units = [...locs.filter(l => f['u_' + l.id]?.checked).map(l => l.id), ...nu.map(u => u.id)];
    try { if (nu.length) await commitBatch(nu.map(u => ({ coll: 'classes', data: u })), 'Unit usaha'); await saveCompany({ ...DB.company, bumdes: { units, split } }); m.close(); toast('Disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}
function bdPrint(y) {
  const U = bdUnitPl(`${y}-01-01`, `${y}-12-31`), shu = DB.bumdesShus.find(s => s.year === y), co = DB.company;
  printSheet('LPJ BUMDes ' + y, `<h2 style="text-align:center;margin:0">LAPORAN PERTANGGUNGJAWABAN</h2><h3 style="text-align:center;margin:4px 0">${esc(co.legalName || co.name)}</h3><p style="text-align:center">Tahun Buku ${esc(y)}</p>
    <h4>A. Kinerja unit usaha</h4><table><thead><tr><th>Unit usaha</th><th class="r">Pendapatan</th><th class="r">Beban</th><th class="r">Laba (rugi)</th></tr></thead><tbody>${U.map(u => `<tr><td>${esc(u.name)}</td><td class="r">${_nf.format(u.rev)}</td><td class="r">${_nf.format(u.exp)}</td><td class="r">${_nf.format(u.net)}</td></tr>`).join('')}<tr><td><b>Jumlah</b></td><td class="r"><b>${_nf.format(sum(U, u => u.rev))}</b></td><td class="r"><b>${_nf.format(sum(U, u => u.exp))}</b></td><td class="r"><b>${_nf.format(sum(U, u => u.net))}</b></td></tr></tbody></table>
    <h4>B. Permodalan per 31 Desember ${esc(y)}</h4><table><tr><td>Penyertaan modal desa</td><td class="r">${_nf.format(Math.abs(acctBalance(i7S('bd_cap_desa'), null, y + '-12-31')))}</td></tr><tr><td>Penyertaan modal masyarakat</td><td class="r">${_nf.format(Math.abs(acctBalance(i7S('bd_cap_mas'), null, y + '-12-31')))}</td></tr><tr><td>Cadangan</td><td class="r">${_nf.format(Math.abs(acctBalance(i7S('bd_reserve'), null, y + '-12-31')))}</td></tr></table>
    <h4>C. Pembagian hasil usaha</h4>${shu ? `<table>${shu.lines.map(l => `<tr><td>${esc(l.label)}</td><td class="r">${_nf.format(l.amount)}</td></tr>`).join('')}</table>` : '<p>Belum ditetapkan.</p>'}
    <table style="border:0;margin-top:40px"><tr><td style="border:0;text-align:center;width:50%">Direktur BUMDes<br><br><br><br>( …………………… )</td><td style="border:0;text-align:center">Mengetahui, Kepala Desa / Penasihat<br><br><br><br>( …………………… )</td></tr></table>`);
}

/* ---------------------------------------------------------
   3. Emisi karbon lingkup 1 & 2
   --------------------------------------------------------- */
/* Faktor emisi bawaan (kg CO2e per satuan) — dapat diubah: BBM per liter (IPCC/KLHK), listrik grid per kWh (faktor emisi grid ESDM) */
const EM_ACT = { solar: ['Solar / biosolar', 'liter', 2.68, 1, 6800], bensin: ['Bensin / pertalite', 'liter', 2.31, 1, 10000], lpg: ['LPG', 'kg', 2.98, 1, 16000], listrik: ['Listrik PLN', 'kWh', 0.87, 2, 1450] };
const emCfg = () => { const c = DB.company.emission || {}; return { map: c.map || {}, fleetFuel: c.fleetFuel || 'solar', acts: Object.fromEntries(Object.entries(EM_ACT).map(([k, [l, u, f, s, p]]) => [k, { label: l, unit: u, factor: num(c.acts?.[k]?.factor ?? f), scope: s, price: num(c.acts?.[k]?.price ?? p) }])) }; };
/* Emisi per bulan: aktivitas tercatat (liter armada, entri manual) + estimasi dari belanja akun yang dipetakan (dikurangi belanja armada yang sudah berliter) */
function emissions(from, to, cfg = emCfg()) {
  const rows = new Map(), add = (per, act, qty, src) => { if (!qty) return; const k = per + '|' + act, r = rows.get(k) || { per, act, qty: 0, spendQty: 0, src: new Set() }; r.qty += qty; if (src === 'spend') r.spendQty += qty; r.src.add(src); rows.set(k, r); };
  const fuelAcct = sysAcct('fuel')?.id, fleetCost = {};
  for (const l of (DB.vehicleLogs || []).filter(l => l.kind === 'fuel' && l.date >= from && l.date <= to && num(l.liters))) { add(l.date.slice(0, 7), cfg.fleetFuel, num(l.liters), 'armada'); fleetCost[l.date.slice(0, 7)] = (fleetCost[l.date.slice(0, 7)] || 0) + num(l.cost); }
  for (const t of (DB.trips || []).filter(t => t.date >= from && t.date <= to)) for (const c of (t.costs || []).filter(c => c.kind === 'fuel' && num(c.liters))) { add(t.date.slice(0, 7), cfg.fleetFuel, num(c.liters), 'armada'); fleetCost[t.date.slice(0, 7)] = (fleetCost[t.date.slice(0, 7)] || 0) + num(c.amount); }
  for (const e of DB.emissionLogs.filter(e => e.date >= from && e.date <= to)) add(e.date.slice(0, 7), e.act, num(e.qty), 'manual');
  const spend = {};
  for (const x of ledger().filter(x => x.date >= from && x.date <= to && cfg.map[x.acct])) { const k = x.date.slice(0, 7) + '|' + x.acct; spend[k] = (spend[k] || 0) + x.dr - x.cr; }
  for (const [k, v] of Object.entries(spend)) { const [per, acct] = k.split('|'), act = cfg.map[acct], a = cfg.acts[act]; let amt = v; if (acct === fuelAcct) amt -= fleetCost[per] || 0; if (amt > 0 && a?.price) add(per, act, amt / a.price, 'spend'); }
  const R = [...rows.values()].map(r => { const a = cfg.acts[r.act] || { factor: 0, scope: 1, label: r.act, unit: '' }; return { ...r, src: [...r.src], label: a.label, unit: a.unit, scope: a.scope, kg: r.qty * a.factor }; }).sort((a, b) => a.per.localeCompare(b.per) || a.scope - b.scope);
  const t = s => sum(R.filter(r => !s || r.scope === s), r => r.kg) / 1000;
  const rev = sum(ledger().filter(x => x.date >= from && x.date <= to && getAcct(x.acct)?.type === 'income'), x => x.cr - x.dr);
  return { rows: R, s1: t(1), s2: t(2), total: t(), rev, intensity: rev ? t() / (rev / 1e9) : 0 };
}
function pageEmissions(params) {
  const Y = todayISO().slice(0, 4), from = params.from || Y + '-01-01', to = params.to || todayISO(), E = emissions(from, to), cfg = emCfg(), w = can('write');
  const months = [...new Set(E.rows.map(r => r.per))], f2 = v => (Math.round(v * 100) / 100).toLocaleString('id-ID');
  return pageHead('Emisi Karbon', `${w ? `<button class="btn" data-em-log>${icon('plus', 16)} Catat aktivitas</button>` : ''}${can('admin') ? `<button class="btn" data-em-cfg>${icon('gear', 16)} Pemetaan akun &amp; faktor emisi</button>` : ''}<button class="btn" data-em-csv="${from}|${to}">${icon('download', 16)} CSV</button>`, 'Inventarisasi gas rumah kaca lingkup 1 (BBM kendaraan & genset, LPG) dan lingkup 2 (listrik PLN) dari liter armada, catatan aktivitas, atau estimasi dari belanja; intensitas emisi per pendapatan untuk laporan keberlanjutan (POJK 51).') + tabs(ACCT_TABS, '#/emissions') +
    `<form class="filters" data-em-f><label>Dari <input class="input" type="date" name="from" value="${from}"></label><label>Sampai <input class="input" type="date" name="to" value="${to}"></label><button class="btn">Terapkan</button></form>
    <div class="kpis row"><div class="kpi"><span>Total emisi</span><b>${f2(E.total)} tCO₂e</b></div><div class="kpi"><span>Lingkup 1 (langsung)</span><b>${f2(E.s1)} t</b></div><div class="kpi"><span>Lingkup 2 (listrik)</span><b>${f2(E.s2)} t</b></div><div class="kpi"><span>Intensitas</span><b>${f2(E.intensity)}</b><small>tCO₂e per Rp1 miliar pendapatan</small></div></div>` +
    dataTable([{ h: 'Bulan', f: r => periodName(r.per) }, { h: 'Sumber', f: r => `${esc(r.label)}<div class="muted small">${r.src.map(s => s === 'spend' ? 'estimasi belanja' : s === 'armada' ? 'liter armada' : 'catatan manual').join(', ')}</div>` }, { h: 'Lingkup', f: r => r.scope }, { h: 'Aktivitas', cls: 'num', f: r => `${f2(r.qty)} ${esc(r.unit)}` }, { h: 'Emisi (kg CO₂e)', cls: 'num', f: r => _nf.format(Math.round(r.kg)) }], E.rows, { empty: 'Belum ada data. Petakan akun BBM/listrik di pengaturan atau catat aktivitas.' }) +
    (months.length > 1 ? `<div class="card"><h3>Tren bulanan (tCO₂e)</h3>${months.map(p => { const v = sum(E.rows.filter(r => r.per === p), r => r.kg) / 1000, mx = Math.max(...months.map(q => sum(E.rows.filter(r => r.per === q), r => r.kg) / 1000)); return `<div class="small" style="display:flex;gap:8px;align-items:center"><span style="width:90px">${periodName(p)}</span><div class="ag-bar" style="flex:1"><i style="width:${mx ? v / mx * 100 : 0}%"></i></div><span style="width:60px;text-align:right">${f2(v)}</span></div>`; }).join('')}</div>` : '') +
    `<p class="muted small">Faktor emisi: ${Object.values(cfg.acts).map(a => `${esc(a.label)} ${a.factor} kg/${a.unit}`).join(' · ')}. Estimasi dari belanja = jumlah belanja ÷ harga satuan; ganti dengan data aktivitas (liter, kWh dari tagihan PLN) agar lebih akurat. Belanja BBM armada yang sudah dicatat literannya tidak dihitung dua kali. Lingkup 3 (rantai pasok, perjalanan dinas) belum termasuk.</p>`;
}
function openEmCfg() {
  const c = emCfg(), A = DB.accounts.filter(a => ['expense', 'cogs'].includes(a.type) && a.active !== false);
  const m = openModal({ title: 'Pemetaan akun & faktor emisi', size: 'lg', body: `<form data-emc onsubmit="return false"><h4>Faktor emisi & harga satuan</h4><table class="table compact"><thead><tr><th>Aktivitas</th><th>Lingkup</th><th class="num">kg CO₂e / satuan</th><th class="num">Harga / satuan (estimasi)</th></tr></thead><tbody>${Object.entries(c.acts).map(([k, a]) => `<tr><td>${esc(a.label)} (${a.unit})</td><td>${a.scope}</td><td><input class="input num" type="number" step="any" name="f_${k}" value="${a.factor}"></td><td><input class="input num" type="number" step="any" name="p_${k}" value="${a.price}"></td></tr>`).join('')}</tbody></table>
    ${field('BBM armada (liter dari log kendaraan & perjalanan)', `<select class="input" name="fleetFuel">${Object.entries(c.acts).filter(([k]) => k !== 'listrik').map(([k, a]) => `<option value="${k}" ${k === c.fleetFuel ? 'selected' : ''}>${esc(a.label)}</option>`).join('')}</select>`)}
    <h4>Akun belanja → aktivitas</h4><div class="grid g2">${A.filter(a => /bbm|bensin|solar|listrik|pln|lpg|gas|bahan bakar|energi|utilit/i.test(a.name) || c.map[a.id]).concat(A.filter(a => !(/bbm|bensin|solar|listrik|pln|lpg|gas|bahan bakar|energi|utilit/i.test(a.name) || c.map[a.id])).slice(0, 0)).map(a => field(esc(acctLabel(a)), `<select class="input" name="m_${a.id}"><option value="">— tidak dihitung —</option>${Object.entries(c.acts).map(([k, x]) => `<option value="${k}" ${c.map[a.id] === k ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select>`)).join('') || '<span class="muted small">Tidak ada akun BBM/listrik yang dikenali.</span>'}</div>
    ${field('Akun lain (pilih untuk ditambahkan)', `<select class="input" name="extra"><option value="">—</option>${A.map(a => `<option value="${a.id}">${esc(acctLabel(a))}</option>`).join('')}</select>`)}${field('…sebagai', `<select class="input" name="extraAct">${Object.entries(c.acts).map(([k, x]) => `<option value="${k}">${esc(x.label)}</option>`).join('')}</select>`)}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-emc]', m.el);
  $('[data-ok]', m.el).onclick = async () => { const map = {}; for (const el of $$('[name^="m_"]', f)) if (el.value) map[el.name.slice(2)] = el.value; if (f.extra.value) map[f.extra.value] = f.extraAct.value;
    const acts = Object.fromEntries(Object.keys(c.acts).map(k => [k, { factor: num(f['f_' + k].value), price: num(f['p_' + k].value) }]));
    try { await saveCompany({ ...DB.company, emission: { map, acts, fleetFuel: f.fleetFuel.value } }); m.close(); toast('Disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}
function openEmLog() {
  const c = emCfg();
  const m = openModal({ title: 'Catat aktivitas emisi', body: `<form data-eml onsubmit="return false"><div class="grid g2">${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Aktivitas', `<select class="input" name="act">${Object.entries(c.acts).map(([k, a]) => `<option value="${k}">${esc(a.label)} (${a.unit})</option>`).join('')}</select>`)}${field('Jumlah', '<input class="input num" type="number" step="any" name="qty">')}${field('Keterangan', '<input class="input" name="note" placeholder="mis. tagihan PLN Maret, genset gudang">')}</div><p class="muted small">Catatan aktivitas ditambahkan ke estimasi; bila mencatat kWh dari tagihan PLN, hapus pemetaan akun listrik agar tidak terhitung dua kali.</p></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-eml]', m.el);
  $('[data-ok]', m.el).onclick = async () => { if (!(num(f.qty.value) > 0)) return toast('Isi jumlah', 'err');
    try { await commitBatch([{ coll: 'emissionLogs', data: { id: uid(), date: f.date.value, act: f.act.value, qty: num(f.qty.value), note: f.note.value.trim() } }], 'Aktivitas emisi'); m.close(); toast('Dicatat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}

CLICK_EXT.push(
  ['[data-zis-new]', (x, e, { W }) => W(() => openZis(x.dataset.zisNew))],
  ['[data-zis-print]', x => zisPrint(byId('zisTxns', x.dataset.zisPrint))],
  ['[data-zis-del]', (x, e, { W }) => W(async () => { const t = byId('zisTxns', x.dataset.zisDel); if (!confirm(`Hapus ${t.number}? Jurnalnya ikut terhapus.`)) return; if (!await closeGuard([t.date])) return;
    try { await commitBatch([...(t.journalId && byId('journals', t.journalId) ? [{ coll: 'journals', id: t.journalId, delete: true }] : []), { coll: 'zisTxns', id: t.id, delete: true }], 'Hapus transaksi ZIS'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-zis-amil]', (x, e, { W }) => W(async () => { const [from, to] = x.dataset.zisAmil.split('|'), ops = zisAmilOps(from, to); if (!ops.length) return toast('Tidak ada penerimaan baru atau hak amil periode ini sudah dialokasikan', 'err');
    const r = ops[1].data; if (!confirm(`Alokasikan hak amil ${money(r.amount)} (zakat ${money(r.zakat)}, infak ${money(r.infak)})?`)) return; if (!await closeGuard([to])) return;
    try { await commitBatch(ops, 'Hak amil'); toast('Hak amil dialokasikan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-zis-cfg]', (x, e, { A }) => A(async () => { const c = zisCfg(), z = await promptDialog('Bagian amil dari zakat (%, maks. 12,5):', { title: 'Hak amil', value: String(c.amilZakat) }); if (z == null) return; const i = await promptDialog('Bagian amil dari infak/sedekah (%):', { title: 'Hak amil', value: String(c.amilInfak) }); if (i == null) return;
    if (num(z) > 12.5) return toast('Bagian amil dari zakat maksimal 1/8 (12,5%)', 'err'); try { await saveCompany({ ...DB.company, zis: { amilZakat: num(z), amilInfak: num(i) } }); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-bmd-cfg]', (x, e, { A }) => A(openBdCfg)],
  ['[data-bmd-print]', x => bdPrint(x.dataset.bmdPrint)],
  ['[data-bmd-shu]', (x, e, { W }) => W(async () => { const [y, net] = x.dataset.bmdShu.split('|'), ops = bdShuOps(y, num(net)); if (!ops[0].data.lines[0].acct) return toast('Akun saldo laba tidak ditemukan', 'err');
    if (!confirm(`Bukukan pembagian hasil usaha ${y} sebesar ${money(num(net))}?`)) return; if (!await closeGuard([ops[0].data.date])) return; try { await commitBatch(ops, 'Pembagian hasil BUMDes'); toast('Pembagian hasil dibukukan'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-bmd-cap]', (x, e, { W }) => W(async () => { const m = openModal({ title: 'Penyertaan modal', body: `<form data-bdk onsubmit="return false"><div class="grid g2">${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}${field('Sumber', '<select class="input" name="src"><option value="bd_cap_desa">Desa (APBDes)</option><option value="bd_cap_mas">Masyarakat</option></select>')}${field('Jumlah', '<input class="input num" type="number" name="amount">')}${field('Diterima di', `<select class="input" name="acct">${options(DB.accounts.filter(a => a.type === 'bank'), firstBank())}</select>`)}</div>${field('Dasar (Perdes / berita acara)', '<input class="input" name="ref">')}</form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
    const f = $('[data-bdk]', m.el); $('[data-ok]', m.el).onclick = async () => { const v = num(f.amount.value); if (!(v > 0)) return toast('Isi jumlah', 'err');
      try { await commitBatch([{ coll: 'journals', data: i7J(f.date.value, `Penyertaan modal ${f.src.value === 'bd_cap_desa' ? 'desa' : 'masyarakat'}${f.ref.value ? ' — ' + f.ref.value : ''}`, [{ acct: f.acct.value, debit: v }, { acct: i7S(f.src.value), credit: v }]) }], 'Penyertaan modal'); m.close(); toast('Dicatat'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } }; })],
  ['[data-bmd-pades]', (x, e, { W }) => W(async () => { const v = Math.abs(acctBalance(i7S('bd_pades'))); if (!v) return toast('Tidak ada PADes terutang', 'err'); const bank = firstBank(); if (!confirm(`Setor PADes ${money(v)} ke rekening kas desa dari ${acctName(bank)}?`)) return;
    try { await commitBatch([{ coll: 'journals', data: i7J(todayISO(), 'Setoran PADes ke kas desa', [{ acct: i7S('bd_pades'), debit: v }, { acct: bank, credit: v }]) }], 'Setor PADes'); toast('PADes disetor'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-em-cfg]', (x, e, { A }) => A(openEmCfg)],
  ['[data-em-log]', (x, e, { W }) => W(openEmLog)],
  ['[data-em-csv]', x => { const [from, to] = x.dataset.emCsv.split('|'), E = emissions(from, to); download(`emisi-${from}-${to}.csv`, ['Bulan;Sumber;Lingkup;Jumlah;Satuan;kg CO2e', ...E.rows.map(r => [r.per, r.label, r.scope, Math.round(r.qty * 100) / 100, r.unit, Math.round(r.kg)].join(';'))].join('\n'), 'text/csv'); }],
);
document.addEventListener('submit', e => {
  const f = e.target; if (!f.matches?.('[data-zis-f],[data-bmd-f],[data-em-f]')) return; e.preventDefault();
  if (f.matches('[data-bmd-f]')) location.hash = '#/bumdes?y=' + f.y.value;
  else if (f.matches('[data-zis-f]')) location.hash = `#/zis?v=${f.v.value}&from=${f.from.value}&to=${f.to.value}`;
  else location.hash = `#/emissions?from=${f.from.value}&to=${f.to.value}`;
});
