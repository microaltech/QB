'use strict';
/* =========================================================
   Batch AP — Modul usaha: biro perjalanan, umrah & haji khusus
   Paket (kuota, harga per tipe kamar, anggaran biaya), peserta/jamaah dengan dokumen & paspor,
   jadwal cicilan → faktur ke uang muka peserta, pengakuan pendapatan saat keberangkatan selesai,
   manifest, PPN: umrah/haji khusus bukan objek PPN (jasa keagamaan, UU HPP); paket wisata PPN besaran tertentu 1,1% (PMK 71/2022)
   ========================================================= */
Object.assign(IND_MODS, { travel: ['Travel, umrah & haji', 'Paket perjalanan dengan kuota & tipe kamar, data jamaah & dokumen, cicilan, uang muka peserta, pengakuan pendapatan saat kepulangan, manifest, PPN besaran tertentu.', '#/travel'] });
Object.assign(IND_ACCTS, { travel: [['2-2795', 'Uang Muka Peserta Perjalanan', 'ocl', 'tour_adv'], ['4-5200', 'Pendapatan Paket Perjalanan', 'income', 'tour_rev'], ['1-1375', 'Biaya Paket Dibayar di Muka', 'oca', 'tour_wip'], ['5-5500', 'Beban Pokok Paket Perjalanan', 'cogs', 'tour_cogs']] });
const TOUR_KIND = { umrah: ['Umrah', 0], hajj: ['Haji khusus', 0], tour: ['Paket wisata', 1.1] };
const ROOM_CAP = { quad: ['Quad (4 orang)', 4], triple: ['Triple (3 orang)', 3], double: ['Double (2 orang)', 2] };
const TOUR_DOCS = ['Paspor (berlaku ≥ 6 bulan)', 'KTP', 'Kartu keluarga', 'Pas foto', 'Vaksin meningitis', 'Buku nikah / surat mahram', 'Visa'];
const tourPax = p => DB.pilgrims.filter(j => j.packageId === p.id && j.status !== 'cancel');
const paxPrice = (p, j) => round2(num(p.price) + num((p.surcharge || {})[j.room]) - num(j.discount));
const paxInvs = j => DB.invoices.filter(i => i.pilgrimId === j.id);
/* Cicilan: uang muka saat daftar, sisa dibagi rata per bulan, lunas paling lambat H-30 */
function paxSchedule(p, j) {
  const total = paxPrice(p, j), dp = Math.min(total, num(j.dp ?? p.dp)), last = addDays(p.depart, -30), out = [{ id: 'dp', due: j.date, desc: 'Uang muka pendaftaran', amount: dp }];
  let n = 0; for (let d = addMonthsKeep(j.date, 1); d <= last; d = addMonthsKeep(d, 1)) n++;
  n = Math.max(1, Math.min(n, num(j.instN) || n)); const rest = round2(total - dp);
  for (let i = 0; i < n && rest > 0; i++) { const due = i === n - 1 ? (last < j.date ? j.date : last) : addMonthsKeep(j.date, i + 1); out.push({ id: 'c' + i, due, desc: n === 1 ? 'Pelunasan' : `Cicilan ${i + 1}/${n}`, amount: i === n - 1 ? round2(rest - Math.floor(rest / n) * (n - 1)) : Math.floor(rest / n) }); }
  return out;
}
function paxBillOps(p, j, items, date, alloc = numberAllocator(), cu = getCustomer(j.customerId) || {}) {
  const rate = TOUR_KIND[p.kind]?.[1] || 0;
  return items.map(x => ({ coll: 'invoices', data: { id: uid(), number: alloc('invoice'), date, dueDate: x.due < date ? date : x.due, customerId: j.customerId, email: cu.email || '', billAddr: cu.address || '', terms: 0, taxRate: rate, discountPct: 0, currency: HOME_CUR, fxRate: 1,
    pilgrimId: j.id, tourId: p.id, tourItem: x.id, memo: `${p.name} — ${j.name}`, lines: [{ itemId: '', desc: `${x.desc} · ${p.name} (${ROOM_CAP[j.room]?.[0] || ''}) a.n. ${j.name}`, qty: 1, rate: x.amount, taxable: !!rate, incAcct: p.recognized ? sysAcct('tour_rev').id : sysAcct('tour_adv').id }], created: new Date().toISOString() } }));
}
function paxStatus(p, j) {
  const I = paxInvs(j), billed = round2(sum(I, i => salesTotals(i).subtotal)), paid = round2(sum(I, i => salesTotals(i).total - invoiceBalance(i))), price = paxPrice(p, j);
  const docs = (j.docs || []).length, passOk = j.passportExp && j.passportExp >= addMonthsKeep(p.ret || p.depart, 6);
  return { price, billed, paid, due: round2(price * (1 + (TOUR_KIND[p.kind]?.[1] || 0) / 100) - paid), docs, passOk };
}
/* Rekap paket: kuota, kamar, penerimaan, biaya dari buku besar (transaksi bertanda proyek paket) */
function tourSummary(p) {
  const J = tourPax(p), S = J.map(j => paxStatus(p, j)), rooms = {};
  for (const j of J) rooms[j.room] = (rooms[j.room] || 0) + 1;
  let cost = 0; if (p.projectId) for (const x of ledger()) if (x.proj === p.projectId && ['cogs', 'expense', 'oca'].includes(getAcct(x.acct)?.type) && getAcct(x.acct)?.sys !== 'vat_in' && getAcct(x.acct)?.type !== 'ar') cost += x.dr - x.cr;
  return { n: J.length, seats: Math.max(0, num(p.quota) - J.length), rooms: Object.entries(rooms).map(([r, n]) => [r, n, Math.ceil(n / (ROOM_CAP[r]?.[1] || 1))]), revenue: round2(sum(J, j => paxPrice(p, j))), billed: round2(sum(S, s => s.billed)), paid: round2(sum(S, s => s.paid)), cost: round2(cost), budget: round2(sum(p.budget || [], b => num(b.amount) * (b.per === 'pax' ? J.length : 1))), docsMissing: S.filter(s => s.docs < TOUR_DOCS.length - (p.kind === 'tour' ? 3 : 0)).length, passBad: S.filter(s => !s.passOk).length };
}
/* Pengakuan pendapatan saat perjalanan selesai: uang muka peserta → pendapatan; biaya dibayar di muka → beban pokok */
function tourRecognizeOps(p, date, alloc = numberAllocator()) {
  const J = tourPax(p), adv = round2(sum(J, j => sum(paxInvs(j), i => salesTotals(i).subtotal))), wip = p.projectId ? round2(sum(ledger().filter(x => x.proj === p.projectId && getAcct(x.acct)?.sys === 'tour_wip'), x => x.dr - x.cr)) : 0, S = k => sysAcct(k).id;
  const lines = [{ acct: S('tour_adv'), debit: adv, credit: 0, desc: 'Uang muka peserta diakui', projectId: p.projectId || '' }, { acct: S('tour_rev'), debit: 0, credit: adv, desc: `Pendapatan ${p.name} (${J.length} peserta)`, projectId: p.projectId || '' }];
  if (wip > 0) lines.push({ acct: S('tour_cogs'), debit: wip, credit: 0, desc: 'Biaya paket dibebankan', projectId: p.projectId || '' }, { acct: S('tour_wip'), debit: 0, credit: wip, desc: 'Biaya paket dibayar di muka', projectId: p.projectId || '' });
  const j = { id: uid(), number: alloc('journal'), date, memo: `Pengakuan pendapatan paket ${p.code} ${p.name}`, tourId: p.id, created: new Date().toISOString(), lines: lines.filter(l => l.debit || l.credit) };
  return [{ coll: 'journals', data: j }, { coll: 'tourPackages', data: { ...p, recognized: date, recJournalId: j.id, status: 'done' } }];
}
function pageTravel(params) {
  const head = pageHead('Travel, Umrah & Haji', '', 'Paket perjalanan dengan kuota dan tipe kamar, data jamaah beserta dokumen, cicilan, uang muka peserta, dan pengakuan pendapatan saat kepulangan.') + indTabs('#/travel');
  if (!indOn('travel')) return head + indGate('travel');
  const w = can('write'), p = params.id ? byId('tourPackages', params.id) : null;
  if (p) {
    const S = tourSummary(p), J = tourPax(p).sort((a, b) => a.name.localeCompare(b.name)), T = todayISO();
    return head + `<p><a href="#/travel">← Semua paket</a></p><div class="card"><div class="row" style="justify-content:space-between"><h3>${esc(p.code)} · ${esc(p.name)} <span class="muted small">${TOUR_KIND[p.kind]?.[0]} · ${fmtDate(p.depart)} – ${fmtDate(p.ret)}</span></h3><div class="row" style="gap:6px">${w ? `<button class="btn sm" data-tour="${p.id}">Ubah paket</button>${p.recognized ? '' : `<button class="btn sm" data-pax-new="${p.id}">${icon('plus', 14)} Jamaah/peserta</button><button class="btn sm" data-tour-bill="${p.id}">Tagih cicilan jatuh tempo</button>`}` : ''}<button class="btn sm" data-tour-xlsx="${p.id}">${icon('download', 14)} Manifest</button>${w && !p.recognized && p.ret <= T ? `<button class="btn sm primary" data-tour-rec="${p.id}">Akui pendapatan</button>` : ''}</div></div>
      <div class="kpis row"><div class="kpi"><span>Peserta / kuota</span><b>${S.n} / ${num(p.quota)}</b></div><div class="kpi"><span>Nilai paket</span><b>${money(S.revenue)}</b></div><div class="kpi"><span>Ditagih</span><b>${money(S.billed)}</b></div><div class="kpi"><span>Diterima</span><b>${money(S.paid)}</b></div><div class="kpi ${S.cost > S.budget && S.budget ? 'warn' : ''}"><span>Biaya / anggaran</span><b>${money(S.cost)} / ${money(S.budget)}</b></div><div class="kpi ${S.passBad ? 'warn' : ''}"><span>Paspor bermasalah</span><b>${S.passBad}</b></div><div class="kpi ${S.docsMissing ? 'warn' : ''}"><span>Dokumen belum lengkap</span><b>${S.docsMissing}</b></div></div>
      <p class="small">Kamar: ${S.rooms.map(([r, n, k]) => `${ROOM_CAP[r]?.[0] || r}: ${n} orang → ${k} kamar`).join(' · ') || '—'}${p.recognized ? ` · <span class="pill st-paid">Pendapatan diakui ${fmtDate(p.recognized)}</span>` : ''}</p></div>` +
      dataTable([{ h: 'Nama', f: j => `<a href="#" data-pax="${j.id}"><b>${esc(j.name)}</b></a><div class="muted small">${esc(j.phone || '')}</div>` }, { h: 'Kamar', f: j => esc(ROOM_CAP[j.room]?.[0] || '') }, { h: 'Paspor', f: j => { const s = paxStatus(p, j); return j.passport ? `${esc(j.passport)}<div class="small ${s.passOk ? 'muted' : 'neg'}">s.d. ${j.passportExp ? fmtDate(j.passportExp) : '?'}</div>` : '<span class="neg small">belum ada</span>'; } },
        { h: 'Dokumen', cls: 'num', f: j => `${(j.docs || []).length}/${TOUR_DOCS.length}` }, { h: 'Harga', cls: 'num', f: j => money(paxPrice(p, j)) }, { h: 'Dibayar', cls: 'num', f: j => { const s = paxStatus(p, j); return `${money(s.paid)}<div class="ag-bar"><i style="width:${Math.min(100, s.paid / (s.price || 1) * 100)}%;background:var(--brand)"></i></div>`; } }, { h: 'Sisa', cls: 'num', f: j => money(Math.max(0, paxStatus(p, j).due)) }], J, { empty: 'Belum ada peserta.' }) +
      `<p class="muted small">${p.kind === 'tour' ? 'Paket wisata: PPN besaran tertentu 1,1% dari jumlah tagihan (PMK 71/2022); faktur pajak tetap dibuat.' : 'Jasa penyelenggaraan perjalanan ibadah keagamaan (umrah/haji khusus oleh PPIU/PIHK berizin) tidak dikenai PPN.'} Pembayaran sebelum berangkat dicatat sebagai uang muka peserta dan diakui sebagai pendapatan setelah perjalanan selesai. Beri tanda proyek paket ini pada tagihan tiket, hotel, visa, dan handling; gunakan akun Biaya Paket Dibayar di Muka agar dibebankan bersama pengakuan pendapatan.</p>`;
  }
  const L = DB.tourPackages.slice().sort((a, b) => String(a.depart).localeCompare(String(b.depart)));
  return head + `<div class="filters">${w ? `<button class="btn primary" data-tour>${icon('plus', 16)} Paket baru</button>` : ''}</div>` +
    dataTable([{ h: 'Paket', f: p => `<a href="#/travel?id=${p.id}"><b>${esc(p.code)}</b> ${esc(p.name)}</a><div class="muted small">${TOUR_KIND[p.kind]?.[0]}</div>` }, { h: 'Berangkat', f: p => fmtDate(p.depart) }, { h: 'Pulang', f: p => fmtDate(p.ret) }, { h: 'Harga mulai', cls: 'num', f: p => money(num(p.price)) }, { h: 'Terisi', cls: 'num', f: p => { const n = tourPax(p).length; return `${n}/${num(p.quota)}<div class="ag-bar"><i style="width:${Math.min(100, n / (num(p.quota) || 1) * 100)}%;background:var(--brand)"></i></div>`; } }, { h: 'Diterima', cls: 'num', f: p => money(tourSummary(p).paid) }, { h: 'Status', f: p => p.recognized ? '<span class="pill st-paid">Selesai</span>' : p.depart <= todayISO() ? '<span class="pill st-partial">Berjalan</span>' : '<span class="pill st-open">Pendaftaran</span>' }], L, { empty: 'Belum ada paket.' });
}
function openTour(id) {
  const p = id ? structuredClone(byId('tourPackages', id)) : { code: 'UMR-' + (DB.tourPackages.length + 1), name: '', kind: 'umrah', depart: addDays(todayISO(), 120), ret: addDays(todayISO(), 132), quota: 45, price: 0, surcharge: { quad: 0, triple: 1500000, double: 3500000 }, dp: 5000000, airline: '', hotels: '', budget: [{ desc: 'Tiket pesawat', per: 'pax', amount: 0 }, { desc: 'Hotel Makkah & Madinah', per: 'pax', amount: 0 }, { desc: 'Visa & handling', per: 'pax', amount: 0 }, { desc: 'Muthawwif & bus', per: 'group', amount: 0 }], projectId: '' };
  const brow = b => `<tr data-bg><td><input class="input" name="desc" value="${esc(b.desc || '')}"></td><td><select class="input" name="per"><option value="pax" ${b.per === 'pax' ? 'selected' : ''}>per peserta</option><option value="group" ${b.per === 'group' ? 'selected' : ''}>per rombongan</option></select></td><td><input class="input num" type="number" name="amount" value="${b.amount || ''}"></td></tr>`;
  const m = openModal({ title: id ? p.name : 'Paket perjalanan baru', size: 'lg', body: `<form data-tpf onsubmit="return false"><div class="grid g3">${field('Kode', `<input class="input" name="code" value="${esc(p.code)}">`)}${field('Nama paket *', `<input class="input" name="name" value="${esc(p.name)}" placeholder="Umrah Reguler 12 Hari">`)}${field('Jenis', `<select class="input" name="kind">${Object.entries(TOUR_KIND).map(([k, [l]]) => `<option value="${k}" ${k === p.kind ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
    ${field('Berangkat', `<input class="input" type="date" name="depart" value="${p.depart}">`)}${field('Pulang', `<input class="input" type="date" name="ret" value="${p.ret}">`)}${field('Kuota', `<input class="input num" type="number" name="quota" value="${p.quota}">`)}
    ${field('Harga dasar (quad)', `<input class="input num" type="number" name="price" value="${p.price}">`)}${field('Tambahan triple', `<input class="input num" type="number" name="sTriple" value="${p.surcharge?.triple || 0}">`)}${field('Tambahan double', `<input class="input num" type="number" name="sDouble" value="${p.surcharge?.double || 0}">`)}
    ${field('Uang muka pendaftaran', `<input class="input num" type="number" name="dp" value="${p.dp}">`)}${field('Maskapai', `<input class="input" name="airline" value="${esc(p.airline || '')}">`)}${field('Hotel', `<input class="input" name="hotels" value="${esc(p.hotels || '')}">`)}</div>
    <h4>Anggaran biaya</h4><table class="table compact"><tbody data-bgs>${(p.budget || []).map(brow).join('')}</tbody></table><button type="button" class="btn sm" data-badd>${icon('plus', 14)} Biaya</button></form>`, footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-tpf]', m.el); m.el.addEventListener('click', e => { if (e.target.closest('[data-badd]')) $('[data-bgs]', f).insertAdjacentHTML('beforeend', brow({ per: 'pax' })); });
  $('[data-ok]', m.el).onclick = async () => {
    if (!f.name.value.trim()) return toast('Isi nama paket', 'err'); if (f.ret.value < f.depart.value) return toast('Tanggal pulang sebelum berangkat', 'err');
    const ops = [], x = { ...p, id: id || uid(), code: f.code.value.trim(), name: f.name.value.trim(), kind: f.kind.value, depart: f.depart.value, ret: f.ret.value, quota: num(f.quota.value), price: num(f.price.value), surcharge: { quad: 0, triple: num(f.sTriple.value), double: num(f.sDouble.value) }, dp: num(f.dp.value), airline: f.airline.value.trim(), hotels: f.hotels.value.trim(),
      budget: $$('tr[data-bg]', f).map(r => ({ desc: $('[name=desc]', r).value.trim(), per: $('[name=per]', r).value, amount: num($('[name=amount]', r).value) })).filter(b => b.desc) };
    if (!x.projectId) { const c = { id: uid(), name: `${x.code} ${x.name}`, kind: 'project', active: true }; ops.push({ coll: 'classes', data: c }); x.projectId = c.id; }
    ops.push({ coll: 'tourPackages', data: x });
    try { await commitBatch(ops, 'Paket'); m.close(); toast('Paket disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
function openPax(id, pkgId) {
  const j = id ? structuredClone(byId('pilgrims', id)) : { packageId: pkgId, name: '', nik: '', gender: 'L', birth: '', phone: '', passport: '', passportExp: '', room: 'quad', mahram: '', discount: 0, docs: [], date: todayISO(), customerId: '' }, p = byId('tourPackages', j.packageId);
  if (!id && tourPax(p).length >= num(p.quota) && !confirm('Kuota paket sudah penuh. Tetap daftarkan?')) return;
  const I = id ? paxInvs(j) : [], billed = new Set(I.map(i => i.tourItem));
  const m = openModal({ title: id ? j.name : 'Pendaftaran peserta · ' + p.name, size: 'lg', body: `<form data-jf onsubmit="return false"><div class="grid g3">${field('Nama sesuai paspor *', `<input class="input" name="name" value="${esc(j.name)}">`)}${field('NIK', `<input class="input" name="nik" value="${esc(j.nik || '')}">`)}${field('Jenis kelamin', `<select class="input" name="gender"><option value="L" ${j.gender === 'L' ? 'selected' : ''}>Laki-laki</option><option value="P" ${j.gender === 'P' ? 'selected' : ''}>Perempuan</option></select>`)}
    ${field('Tanggal lahir', `<input class="input" type="date" name="birth" value="${j.birth || ''}">`)}${field('Telepon', `<input class="input" name="phone" value="${esc(j.phone || '')}">`)}${field('Mahram / pendamping', `<input class="input" name="mahram" value="${esc(j.mahram || '')}">`)}
    ${field('No. paspor', `<input class="input" name="passport" value="${esc(j.passport || '')}">`)}${field('Paspor berlaku s.d.', `<input class="input" type="date" name="passportExp" value="${j.passportExp || ''}">`)}${field('Tipe kamar', `<select class="input" name="room" ${id ? 'disabled' : ''}>${Object.entries(ROOM_CAP).map(([k, [l]]) => `<option value="${k}" ${k === j.room ? 'selected' : ''}>${l} · ${money(num(p.price) + num(p.surcharge?.[k]))}</option>`).join('')}</select>`)}
    ${id ? '' : field('Diskon', `<input class="input num" type="number" name="discount" value="${j.discount}">`) + field('Tanggal daftar', `<input class="input" type="date" name="date" value="${j.date}">`) + field('Jumlah cicilan (kosong = maks.)', '<input class="input num" type="number" name="instN">')}</div>
    <h4>Dokumen</h4><div class="grid g3">${TOUR_DOCS.map((d, i) => `<label class="check"><input type="checkbox" name="d${i}" ${(j.docs || []).includes(i) ? 'checked' : ''}> ${d}</label>`).join('')}</div>
    ${id ? '<h4>Jadwal pembayaran</h4>' + dataTable([{ h: 'Jatuh tempo', f: x => fmtDate(x.due) }, { h: 'Keterangan', f: x => esc(x.desc) }, { h: 'Jumlah', cls: 'num', f: x => money(x.amount) }, { h: 'Faktur', f: x => { const i = I.find(i => i.tourItem === x.id); return i ? `<a href="#" data-open="invoice" data-id="${i.id}">${esc(i.number)}</a> ${invoiceBalance(i) < 0.5 ? '<span class="pill st-paid">Lunas</span>' : ''}` : '—'; } }], j.schedule || []) : '<p data-jsch class="small"></p>'}</form>`,
    footer: `<button class="btn" data-close>Batal</button>${id && can('write') && !p.recognized ? '<button class="btn danger" data-jcancel>Batalkan</button>' : ''}<button class="btn primary" data-ok>${id ? 'Simpan' : 'Daftarkan & tagih uang muka'}</button>` });
  const f = $('[data-jf]', m.el);
  const get = () => ({ ...j, name: f.name.value.trim(), nik: f.nik.value.trim(), gender: f.gender.value, birth: f.birth.value, phone: f.phone.value.trim(), mahram: f.mahram.value.trim(), passport: f.passport.value.trim().toUpperCase(), passportExp: f.passportExp.value, docs: TOUR_DOCS.map((_, i) => i).filter(i => f['d' + i].checked), ...(id ? {} : { room: f.room.value, discount: num(f.discount.value), date: f.date.value, instN: num(f.instN.value) }) });
  const sch = () => { const box = $('[data-jsch]', f); if (!box) return; const S = paxSchedule(p, get()); box.innerHTML = `Harga ${money(paxPrice(p, get()))} · ${S.map(x => `${fmtDate(x.due)} ${money(x.amount)}`).join(' · ')}`; }; f.addEventListener('input', sch); f.addEventListener('change', sch); sch();
  $('[data-ok]', m.el).onclick = async () => {
    const x = get(); if (!x.name) return toast('Isi nama', 'err');
    if (x.passportExp && x.passportExp < addMonthsKeep(p.ret, 6) && !confirm('Masa berlaku paspor kurang dari 6 bulan setelah kepulangan. Tetap simpan?')) return;
    const ops = [];
    if (!id) {
      if (!await closeGuard([x.date])) return; x.id = uid(); x.status = 'active';
      let cu = DB.customers.find(c => c.name === x.name && c.phone === x.phone); if (!cu) { cu = { id: uid(), name: x.name, phone: x.phone, email: '', active: true }; ops.push({ coll: 'customers', data: cu }); } x.customerId = cu.id;
      x.schedule = paxSchedule(p, x); ops.push({ coll: 'pilgrims', data: x });
      ops.push(...paxBillOps(p, x, x.schedule.slice(0, 1), x.date, numberAllocator(), cu));
    } else ops.push({ coll: 'pilgrims', data: x });
    try { await commitBatch(ops, 'Peserta'); m.close(); toast(id ? 'Disimpan' : 'Peserta terdaftar · faktur uang muka dibuat'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
  const c = $('[data-jcancel]', m.el); if (c) c.onclick = async () => { if (!confirm('Batalkan pendaftaran? Faktur yang sudah dibayar perlu dikembalikan/dipotong biaya pembatalan secara terpisah.')) return; try { await commitBatch([{ coll: 'pilgrims', data: { ...get(), status: 'cancel' } }], 'Pembatalan'); m.close(); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}
function tourBillDue(p, upto = addDays(todayISO(), 14)) {
  const items = [];
  for (const j of tourPax(p)) { const done = new Set(paxInvs(j).map(i => i.tourItem)); const due = (j.schedule || []).filter(x => !done.has(x.id) && x.due <= upto); if (due.length) items.push([j, due]); }
  return items;
}

CLICK_EXT.push(
  ['[data-tour-xlsx]', x => { const p = byId('tourPackages', x.dataset.tourXlsx); downloadBlob(xlsxBlob([{ name: 'Manifest', rows: [['No', 'Nama', 'L/P', 'Tgl lahir', 'NIK', 'Paspor', 'Berlaku s.d.', 'Kamar', 'Mahram', 'Telepon', 'Dokumen', 'Harga', 'Dibayar'], ...tourPax(p).sort((a, b) => a.name.localeCompare(b.name)).map((j, i) => { const s = paxStatus(p, j); return [i + 1, j.name, j.gender, j.birth, j.nik, j.passport, j.passportExp, ROOM_CAP[j.room]?.[0], j.mahram, j.phone, `${(j.docs || []).length}/${TOUR_DOCS.length}`, s.price, s.paid]; })] }]), `Manifest-${p.code}.xlsx`); }],
  ['[data-tour-bill]', (x, e, { W }) => W(async () => {
    const p = byId('tourPackages', x.dataset.tourBill), D = tourBillDue(p); if (!D.length) return toast('Tidak ada cicilan jatuh tempo dalam 14 hari');
    const d = todayISO(), alloc = numberAllocator(); if (!await closeGuard([d])) return;
    try { await commitBatch(D.flatMap(([j, it]) => paxBillOps(p, j, it, d, alloc)), 'Tagihan cicilan'); toast(`${sum(D, ([, it]) => it.length)} faktur dibuat`); refresh(); } catch (err) { toast(errMsg(err), 'err'); }
  })],
  ['[data-tour-rec]', (x, e, { W }) => W(async () => { const p = byId('tourPackages', x.dataset.tourRec); if (!confirm('Akui pendapatan paket ini (uang muka peserta → pendapatan)?')) return; if (!await closeGuard([p.ret])) return; try { await commitBatch(tourRecognizeOps(p, p.ret), 'Pengakuan pendapatan'); toast('Pendapatan diakui'); refresh(); } catch (err) { toast(errMsg(err), 'err'); } })],
  ['[data-tour]', (x, e, { W }) => W(() => openTour(x.dataset.tour || null))],
  ['[data-pax-new]', (x, e, { W }) => W(() => openPax(null, x.dataset.paxNew))],
  ['[data-pax]', (x, e, { W }) => { e.preventDefault(); return W(() => openPax(x.dataset.pax)); }],
);
