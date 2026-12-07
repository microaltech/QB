'use strict';
/* =========================================================
   Batch Z — Donatur & kampanye (yayasan / lembaga nonlaba)
   Donatur = pelanggan bertanda donor; donasi = kuitansi penjualan bertanda donation
   (akun pendapatan donasi terikat/tidak terikat, terhubung ke laporan ISAK 35).
   ========================================================= */
const DON_TYPE = { person: 'Perorangan', org: 'Lembaga / perusahaan' };
const DON_METHOD = { transfer: 'Transfer bank', cash: 'Tunai', qris: 'QRIS', other: 'Lainnya' };
function terbilang(n) {
  n = Math.floor(Math.abs(num(n)));
  const s = ['', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan', 'sepuluh', 'sebelas'];
  const f = x => x < 12 ? s[x] : x < 20 ? f(x - 10) + ' belas' : x < 100 ? f(Math.floor(x / 10)) + ' puluh' + (x % 10 ? ' ' + f(x % 10) : '') : x < 200 ? 'seratus' + (x - 100 ? ' ' + f(x - 100) : '')
    : x < 1000 ? f(Math.floor(x / 100)) + ' ratus' + (x % 100 ? ' ' + f(x % 100) : '') : x < 2000 ? 'seribu' + (x - 1000 ? ' ' + f(x - 1000) : '')
    : x < 1e6 ? f(Math.floor(x / 1000)) + ' ribu' + (x % 1000 ? ' ' + f(x % 1000) : '') : x < 1e9 ? f(Math.floor(x / 1e6)) + ' juta' + (x % 1e6 ? ' ' + f(x % 1e6) : '')
    : x < 1e12 ? f(Math.floor(x / 1e9)) + ' miliar' + (x % 1e9 ? ' ' + f(x % 1e9) : '') : f(Math.floor(x / 1e12)) + ' triliun' + (x % 1e12 ? ' ' + f(x % 1e12) : '');
  return n === 0 ? 'nol' : f(n).replace(/\s+/g, ' ').trim();
}
const donations = () => DB.salesReceipts.filter(r => r.donation);
const donAmt = r => salesTotals(r).total * fx(r);
const donors = () => DB.customers.filter(c => c.donor);
function donorStats(year) {
  const y = String(year), py = String(year - 1), out = {};
  for (const r of donations()) {
    const k = r.customerId || '_anon', o = out[k] ||= { cy: 0, py: 0, n: 0, all: 0, first: r.date, last: r.date };
    const a = donAmt(r); o.all += a; o.n++; if (r.date < o.first) o.first = r.date; if (r.date > o.last) o.last = r.date;
    if (r.date.startsWith(y)) o.cy += a; else if (r.date.startsWith(py)) o.py += a;
  }
  return out;
}
function campaignStats(c) {
  const list = donations().filter(r => r.campaignId === c.id);
  return { raised: sum(list, donAmt), n: list.length, donors: new Set(list.map(r => r.customerId || r.id)).size };
}

function pageDonors(params) {
  const head = pageHead('Donatur & Kampanye', '', 'Catat donasi per kampanye/program, cetak tanda terima donasi, pantau target, retensi donatur, dan kirim laporan tahunan ke donatur. Donasi terikat program masuk ke akun "dengan pembatasan" pada laporan ISAK 35.') + indTabs('#/donors');
  if (!indOn('donors')) return head + indGate('donors');
  const v = params.v || 'camps', w = can('write'), year = +(params.y || todayISO().slice(0, 4));
  const seg = `<nav class="seg">${[['camps', 'Kampanye'], ['gifts', 'Donasi'], ['donors', 'Donatur'], ['report', 'Laporan']].map(([k, l]) => `<a href="#/donors?v=${k}" class="${v === k ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
  const st = donorStats(year), ys = Object.values(st), cyDonors = Object.entries(st).filter(([k, o]) => k !== '_anon' && o.cy > 0).length;
  const pyDonors = Object.entries(st).filter(([k, o]) => k !== '_anon' && o.py > 0), kept = pyDonors.filter(([, o]) => o.cy > 0).length;
  const kpi = `<div class="kpis row"><div class="kpi"><span>Donasi ${year}</span><b>${money(sum(ys, o => o.cy))}</b><small>${year - 1}: ${money(sum(ys, o => o.py))}</small></div>
    <div class="kpi"><span>Donatur aktif ${year}</span><b>${cyDonors}</b></div><div class="kpi"><span>Retensi donatur</span><b>${pyDonors.length ? Math.round(kept / pyDonors.length * 100) + '%' : '—'}</b><small>${kept} dari ${pyDonors.length} donatur ${year - 1}</small></div>
    <div class="kpi"><span>Rata-rata donasi</span><b>${money(sum(ys, o => o.all) / Math.max(1, sum(ys, o => o.n)))}</b></div></div>`;
  const act = w ? `<div class="actions"><button class="btn primary" data-don-gift>${icon('plus', 16)} Catat donasi</button><button class="btn" data-don-camp>Kampanye baru</button><button class="btn" data-don-new>Donatur baru</button></div>` : '';
  let body = '';
  if (v === 'camps') {
    const list = DB.campaigns.slice().sort((a, b) => (b.active !== false) - (a.active !== false) || (b.start || '').localeCompare(a.start || ''));
    body = list.length ? `<div class="ind-grid">${list.map(c => { const s = campaignStats(c), pct = num(c.target) ? Math.min(100, s.raised / num(c.target) * 100) : 0;
      return `<div class="card ind-card ${c.active === false ? '' : 'on'}"><h3>${esc(c.name)}</h3><p class="muted small">${c.restricted ? '<span class="pill">Terikat program</span> ' : '<span class="pill">Tidak terikat</span> '}${c.start ? fmtDate(c.start) : ''}${c.end ? ' – ' + fmtDate(c.end) : ''}</p>
        <p><b>${money(s.raised)}</b>${num(c.target) ? ` dari ${money(num(c.target))}` : ''} · ${s.donors} donatur · ${s.n} donasi</p>${num(c.target) ? `<div class="bar-cell"><div class="bar-fill" style="width:${pct}%"></div><span>${Math.round(pct)}%</span></div>` : ''}
        <div class="actions">${w ? `<button class="btn sm" data-don-gift="${c.id}">Catat donasi</button><button class="btn sm ghost" data-don-camp="${c.id}">Ubah</button>` : ''}<a class="btn sm ghost" href="#/donors?v=gifts&c=${c.id}">Lihat donasi</a></div></div>`; }).join('')}</div>`
      : '<div class="empty">Belum ada kampanye. Buat kampanye untuk program, pembangunan, beasiswa, atau penggalangan dana umum.</div>';
  } else if (v === 'gifts') {
    const list = donations().filter(r => (!params.c || r.campaignId === params.c) && r.date.startsWith(String(year))).sort((a, b) => b.date.localeCompare(a.date));
    body = `<form class="actions" onsubmit="return false"><label class="field"><span>Tahun</span><select class="input" data-don-y>${[0, 1, 2, 3].map(i => +todayISO().slice(0, 4) - i).map(y => `<option ${y === year ? 'selected' : ''}>${y}</option>`).join('')}</select></label>
      <label class="field"><span>Kampanye</span><select class="input" data-don-c>${options(DB.campaigns, params.c || '', { blank: 'Semua' })}</select></label><button class="btn sm ghost" data-don-csv>${icon('download', 14)} CSV</button></form>` +
      dataTable([{ h: 'No.', f: r => `<a href="#" data-open="salesReceipt" data-id="${r.id}">${esc(r.number)}</a>` }, { h: 'Tanggal', f: r => fmtDate(r.date) }, { h: 'Donatur', f: r => r.customerId ? esc(partyName('customer', r.customerId)) : '<i>Anonim / Hamba Allah</i>' },
        { h: 'Kampanye', f: r => esc(byId('campaigns', r.campaignId)?.name || '—') }, { h: 'Metode', f: r => esc(DON_METHOD[r.method] || r.method || '') }, { h: 'Jumlah', cls: 'num', f: r => money(donAmt(r)) },
        { h: '', cls: 'right', f: r => `<button class="btn sm link" data-don-rcpt="${r.id}">Tanda terima</button>` }], list, { empty: 'Belum ada donasi.', foot: list.length ? `<tr><th colspan="5">Total</th><th class="num">${money(sum(list, donAmt))}</th><th></th></tr>` : '' });
  } else if (v === 'donors') {
    const f = params.f || 'all', rows = donors().map(c => ({ c, s: st[c.id] || { cy: 0, py: 0, n: 0, all: 0 } })).filter(r => f === 'all' || (f === 'lybunt' ? r.s.py > 0 && !r.s.cy : f === 'new' ? r.s.cy > 0 && r.s.first?.startsWith(String(year)) : r.s.cy > 0));
    body = `<nav class="seg sm">${[['all', 'Semua'], ['active', 'Aktif ' + year], ['new', 'Baru ' + year], ['lybunt', `Berhenti (memberi ${year - 1}, belum ${year})`]].map(([k, l]) => `<a href="#/donors?v=donors&f=${k}&y=${year}" class="${f === k ? 'active' : ''}">${l}</a>`).join('')}</nav>` +
      dataTable([{ h: 'Donatur', f: r => `<b>${esc(r.c.name)}</b><div class="muted small">${esc(DON_TYPE[r.c.donorType] || '')} ${esc(r.c.email || r.c.phone || '')}</div>` }, { h: 'Pertama', f: r => r.s.first ? fmtDate(r.s.first) : '—' }, { h: 'Terakhir', f: r => r.s.last ? fmtDate(r.s.last) : '—' },
        { h: 'Jml. donasi', cls: 'num', f: r => r.s.n }, { h: String(year - 1), cls: 'num', f: r => money(r.s.py) }, { h: String(year), cls: 'num', f: r => money(r.s.cy) }, { h: 'Total', cls: 'num', f: r => money(r.s.all) },
        { h: '', cls: 'right', f: r => r.s.cy ? `<button class="btn sm link" data-don-stmt="${r.c.id}:${year}">Laporan tahunan</button>` : '' }], rows.sort((a, b) => b.s.all - a.s.all), { empty: 'Belum ada donatur.' });
  } else {
    const camps = DB.campaigns.map(c => { const l = donations().filter(r => r.campaignId === c.id && r.date.startsWith(String(year))); return { c, v: sum(l, donAmt), n: l.length }; });
    const none = donations().filter(r => !r.campaignId && r.date.startsWith(String(year)));
    const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`), byM = months.map(m => sum(donations().filter(r => r.date.startsWith(m)), donAmt)), mx = Math.max(1, ...byM);
    const bands = [[0, 100000], [100000, 1000000], [1000000, 10000000], [10000000, Infinity]], gifts = donations().filter(r => r.date.startsWith(String(year))).map(donAmt);
    body = `<div class="grid g2"><div class="card"><h3>Per kampanye ${year}</h3>${dataTable([{ h: 'Kampanye', f: x => esc(x.c.name) }, { h: 'Jenis', f: x => x.c.restricted ? 'Terikat' : 'Tidak terikat' }, { h: 'Donasi', cls: 'num', f: x => x.n }, { h: 'Jumlah', cls: 'num', f: x => money(x.v) }],
      [...camps, ...(none.length ? [{ c: { name: 'Tanpa kampanye' }, v: sum(none, donAmt), n: none.length }] : [])].filter(x => x.n))}</div>
      <div class="card"><h3>Sebaran besar donasi</h3><table class="mini">${bands.map(([a, b]) => `<tr><td>${b === Infinity ? '≥ ' + money(a) : money(a) + ' – ' + money(b)}</td><td class="num">${gifts.filter(g => g >= a && g < b).length} donasi</td><td class="num">${money(sum(gifts.filter(g => g >= a && g < b), g => g))}</td></tr>`).join('')}</table></div></div>
      <div class="card"><h3>Donasi per bulan ${year}</h3><div class="don-bars">${months.map((m, i) => `<div class="don-bar" title="${MONTHS[i]}: ${money(byM[i])}"><div style="height:${Math.round(byM[i] / mx * 100)}%"></div><span>${MONTHS[i].slice(0, 3)}</span></div>`).join('')}</div></div>
      <p class="muted small">Sumbangan yang dapat dikurangkan dari penghasilan bruto pemberi hanya yang memenuhi PP 93/2010 (penanggulangan bencana, litbang, fasilitas pendidikan, pembinaan olahraga, infrastruktur sosial) dan zakat/sumbangan keagamaan wajib kepada lembaga yang disahkan pemerintah (PP 60/2010). Penerimaan sumbangan oleh yayasan dapat dikecualikan dari objek PPh bila memenuhi syarat PMK 90/2020.</p>`;
  }
  return head + seg + kpi + act + body;
}

function openCampaign(id) {
  const c = id ? byId('campaigns', id) : null, inc = DB.accounts.filter(a => ['income', 'oi'].includes(a.type) && a.active !== false);
  const md = openModal({ title: c ? 'Ubah kampanye' : 'Kampanye baru', body: `<form data-dc-f class="grid g2">
    ${field('Nama *', `<input class="input" name="name" value="${esc(c?.name || '')}">`, 'span2')}
    ${field('Target (opsional)', `<input class="input num" type="number" name="target" value="${c?.target || ''}">`)}${field('Proyek / program', `<select class="input" name="projectId">${options(classesOf('project', c?.projectId), c?.projectId || '', { blank: '— tidak —' })}</select>`)}
    ${field('Mulai', `<input class="input" type="date" name="start" value="${c?.start || todayISO()}">`)}${field('Selesai', `<input class="input" type="date" name="end" value="${c?.end || ''}">`)}
    <label class="chk span2"><input type="checkbox" name="restricted" ${c?.restricted ? 'checked' : ''}> Terikat program (pemberi membatasi penggunaan dana)</label>
    ${field('Akun pendapatan', `<select class="input" name="incomeAcct">${options(inc, c?.incomeAcct || '', { label: acctLabel, blank: '— otomatis sesuai jenis —' })}</select>`, 'span2')}
    ${field('Keterangan', `<textarea class="input" name="desc" rows="2">${esc(c?.desc || '')}</textarea>`, 'span2')}${c ? '<label class="chk"><input type="checkbox" name="active" ' + (c.active !== false ? 'checked' : '') + '> Aktif</label>' : ''}</form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-dc-ok>Simpan</button>' });
  const f = $('[data-dc-f]', md.el);
  $('[data-dc-ok]', md.el).onclick = async () => {
    const d = { ...(c || { id: uid(), created: new Date().toISOString() }), name: f.name.value.trim(), target: rp0(f.target.value), projectId: f.projectId.value, start: f.start.value, end: f.end.value, restricted: f.restricted.checked, incomeAcct: f.incomeAcct.value, desc: f.desc.value.trim(), active: c ? f.active.checked : true };
    if (!d.name) return toast('Isi nama kampanye', 'err');
    try {
      await putRecord('campaigns', d);
      const acct = donIncome(d), cfg = npCfg();
      if (d.restricted && acct && !cfg.restrictedIncome.includes(acct)) await saveCompany({ ...DB.company, isak35: { ...cfg, restrictedIncome: [...cfg.restrictedIncome, acct] } });
      toast('Kampanye disimpan'); md.close(); refresh();
    } catch (e) { toast(errMsg(e), 'err'); }
  };
}
const donIncome = c => c?.incomeAcct || sysAcct(c?.restricted ? 'don_restr' : 'don_free')?.id || sysAcct('don_free')?.id;
function openDonor(id, after) {
  const c = id ? getCustomer(id) : null;
  const md = openModal({ title: c ? 'Ubah donatur' : 'Donatur baru', body: `<form data-dd-f class="grid g2">
    ${field('Nama *', `<input class="input" name="name" value="${esc(c?.name || '')}">`)}${field('Jenis', `<select class="input" name="donorType">${Object.entries(DON_TYPE).map(([k, l]) => `<option value="${k}" ${c?.donorType === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
    ${field('Email', `<input class="input" name="email" value="${esc(c?.email || '')}">`)}${field('Telepon / WhatsApp', `<input class="input" name="phone" value="${esc(c?.phone || '')}">`)}
    ${field('NPWP (untuk bukti pengurang pajak)', `<input class="input" name="npwp" value="${esc(c?.npwp || '')}">`)}${field('Alamat', `<input class="input" name="address" value="${esc(c?.address || '')}">`)}</form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-dd-ok>Simpan</button>' });
  const f = $('[data-dd-f]', md.el);
  $('[data-dd-ok]', md.el).onclick = async () => {
    const d = { ...(c || { id: uid(), active: true, terms: 0, created: new Date().toISOString() }), name: f.name.value.trim(), donorType: f.donorType.value, email: f.email.value.trim(), phone: f.phone.value.trim(), npwp: f.npwp.value.trim(), address: f.address.value.trim(), donor: true };
    if (!d.name) return toast('Isi nama donatur', 'err');
    try { await putRecord('customers', d); toast('Donatur disimpan'); md.close(); if (after) after(d); else refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function donationDoc({ customerId = '', campaignId = '', date, amount, method = 'transfer', depositAcct, memo = '' }, alloc = numberAllocator()) {
  const c = byId('campaigns', campaignId);
  return { id: uid(), number: alloc('salesReceipt'), date, customerId, donation: true, campaignId, method, depositAcct, projectId: c?.projectId || '', taxRate: 0, discountPct: 0, currency: HOME_CUR, fxRate: 1, memo: memo || (c ? 'Donasi ' + c.name : 'Donasi'),
    lines: [{ itemId: '', desc: c ? `Donasi — ${c.name}` : 'Donasi', qty: 1, rate: rp0(amount), taxable: false, incAcct: donIncome(c) }], created: new Date().toISOString() };
}
function openGift(campId) {
  const md = openModal({ title: 'Catat donasi', body: `<form data-dg-f class="grid g2">
    ${field('Donatur', `<div class="row"><select class="input" name="customerId">${options(donors(), '', { blank: 'Anonim / Hamba Allah' })}</select><button type="button" class="btn sm" data-dg-newd>+</button></div>`)}${field('Kampanye', `<select class="input" name="campaignId">${options(DB.campaigns.filter(c => c.active !== false), campId || '', { blank: '— umum (tidak terikat) —' })}</select>`)}
    ${field('Jumlah *', `<input class="input num" type="number" name="amount">`)}${field('Tanggal', `<input class="input" type="date" name="date" value="${todayISO()}">`)}
    ${field('Metode', `<select class="input" name="method">${Object.entries(DON_METHOD).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${field('Diterima di', acctSel('acct', firstBank(), a => a.type === 'bank'))}
    ${field('Catatan / doa', `<input class="input" name="memo">`, 'span2')}</form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn" data-dg-ok="print">Simpan &amp; cetak tanda terima</button><button class="btn primary" data-dg-ok>Simpan</button>' });
  const f = $('[data-dg-f]', md.el);
  $('[data-dg-newd]', md.el).onclick = () => openDonor(null, d => { f.customerId.insertAdjacentHTML('beforeend', `<option value="${d.id}">${esc(d.name)}</option>`); f.customerId.value = d.id; });
  md.el.querySelectorAll('[data-dg-ok]').forEach(b => b.onclick = async () => {
    const amt = rp0(f.amount.value); if (!(amt > 0)) return toast('Isi jumlah donasi', 'err');
    if (!await closeGuard([f.date.value])) return;
    const d = donationDoc({ customerId: f.customerId.value, campaignId: f.campaignId.value, date: f.date.value, amount: amt, method: f.method.value, depositAcct: f.acct.value, memo: f.memo.value.trim() });
    try { await saveTxn('salesReceipt', d); toast(`Donasi ${d.number} dicatat`); md.close(); refresh(); if (b.dataset.dgOk === 'print') donReceipt(d.id); } catch (e) { toast(errMsg(e), 'err'); }
  });
}
function donReceiptHTML(r) {
  const c = DB.company, don = getCustomer(r.customerId), camp = byId('campaigns', r.campaignId), amt = donAmt(r);
  return `<div class="print-doc don-rcpt"><div class="row-between"><div><h2>${esc(c.legalName || c.name)}</h2><div class="small">${esc(c.address || '')}${c.npwp ? '<br>NPWP ' + esc(c.npwp) : ''}</div></div><div class="right"><h3>TANDA TERIMA DONASI</h3><div>No. ${esc(r.number)}</div><div>${fmtDate(r.date)}</div></div></div>
    <table class="mini" style="margin-top:18px"><tr><td style="width:180px">Telah terima dari</td><td><b>${don ? esc(don.name) : 'Hamba Allah'}</b>${don?.npwp ? ' · NPWP ' + esc(don.npwp) : ''}</td></tr>
    <tr><td>Sejumlah</td><td><b>${money(amt)}</b></td></tr><tr><td>Terbilang</td><td><i>${esc(terbilang(amt))} rupiah</i></td></tr>
    <tr><td>Untuk</td><td>${esc(camp ? camp.name : 'Donasi umum')}${camp?.restricted ? ' (dana terikat program)' : ''}</td></tr><tr><td>Metode</td><td>${esc(DON_METHOD[r.method] || r.method || '')}</td></tr>${r.memo && r.memo !== 'Donasi ' + camp?.name ? `<tr><td>Catatan</td><td>${esc(r.memo)}</td></tr>` : ''}</table>
    <p style="margin-top:18px">Terima kasih atas kepercayaan dan kebaikan Anda. Semoga menjadi amal yang bermanfaat.</p>
    <div class="row-between" style="margin-top:36px"><div class="small muted" style="max-width:60%">Tanda terima ini adalah bukti penerimaan donasi. Pengurangan penghasilan bruto bagi pemberi hanya berlaku untuk sumbangan/zakat yang memenuhi ketentuan PP 93/2010 atau PP 60/2010.</div><div class="center">Penerima,<br><br><br>( ${esc(API?.user?.name || '..................')} )</div></div></div>`;
}
function donReceipt(id) {
  const r = byId('salesReceipts', id); if (!r) return;
  const md = openModal({ title: 'Tanda terima donasi', size: 'xl', cls: 'printable', body: donReceiptHTML(r), footer: `<button class="btn" data-close>Tutup</button><button class="btn primary" data-print>${icon('print', 16)} Cetak / PDF</button>` });
  $('[data-print]', md.el).onclick = () => window.print();
}
function donStatement(cid, year) {
  const d = getCustomer(cid), list = donations().filter(r => r.customerId === cid && r.date.startsWith(String(year))).sort((a, b) => a.date.localeCompare(b.date)), c = DB.company;
  const md = openModal({ title: 'Laporan donasi tahunan', size: 'xl', cls: 'printable', body: `<div class="print-doc"><h2>${esc(c.legalName || c.name)}</h2><p>${fmtDate(todayISO())}</p><p>Kepada Yth.<br><b>${esc(d.name)}</b><br>${esc(d.address || '')}</p>
    <p>Dengan hormat, berikut rekapitulasi donasi Bapak/Ibu/Saudara kepada ${esc(c.name)} selama tahun ${year}:</p>
    <table class="mini"><tr><th>Tanggal</th><th>No.</th><th>Untuk</th><th class="num">Jumlah</th></tr>${list.map(r => `<tr><td>${fmtDate(r.date)}</td><td>${esc(r.number)}</td><td>${esc(byId('campaigns', r.campaignId)?.name || 'Donasi umum')}</td><td class="num">${money(donAmt(r))}</td></tr>`).join('')}
    <tr><th colspan="3">Total ${year}</th><th class="num">${money(sum(list, donAmt))}</th></tr></table><p>Terbilang: <i>${esc(terbilang(sum(list, donAmt)))} rupiah</i>.</p>
    <p>Terima kasih atas dukungan Anda. Dana telah kami salurkan sesuai peruntukannya; laporan keuangan lembaga tersedia atas permintaan.</p><p style="margin-top:40px">Hormat kami,<br><br><br>${esc(c.name)}</p></div>`,
    footer: `<button class="btn" data-close>Tutup</button><button class="btn primary" data-print>${icon('print', 16)} Cetak / PDF</button>` });
  $('[data-print]', md.el).onclick = () => window.print();
}

CLICK_EXT.push(
  ['[data-don-gift]', (x, e, { W }) => W(() => openGift(x.dataset.donGift || ''))], ['[data-don-camp]', (x, e, { W }) => W(() => openCampaign(x.dataset.donCamp || null))],
  ['[data-don-new]', (x, e, { W }) => W(() => openDonor(null))], ['[data-don-rcpt]', x => donReceipt(x.dataset.donRcpt)],
  ['[data-don-stmt]', x => { const [c, y] = x.dataset.donStmt.split(':'); donStatement(c, +y); }],
  ['[data-don-csv]', () => { const p = currentRoute.params, y = p.y || todayISO().slice(0, 4), l = donations().filter(r => (!p.c || r.campaignId === p.c) && r.date.startsWith(y));
    download(`donasi-${y}.csv`, '﻿' + toCSV([['No', 'Tanggal', 'Donatur', 'Email', 'Kampanye', 'Metode', 'Jumlah'], ...l.map(r => [r.number, r.date, partyName('customer', r.customerId) || 'Anonim', getCustomer(r.customerId)?.email || '', byId('campaigns', r.campaignId)?.name || '', DON_METHOD[r.method] || '', donAmt(r)])]), 'text/csv'); }],
);
document.addEventListener('change', e => { const t = e.target; if (!t.matches) return; if (t.matches('[data-don-y]')) setQuery({ y: t.value }); else if (t.matches('[data-don-c]')) setQuery({ c: t.value }); });
