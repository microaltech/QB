/* =========================================================
   Batch AC (klien): pengiriman (ongkir & resi lewat agregator), mutasi bank SNAP BI,
   halaman developer (OpenAPI + contoh kode), pengaturan SSO & SCIM, tombol SSO di layar masuk
   ========================================================= */
const SHIP_ST = { pending: ['Menunggu pickup', 'open'], picked: ['Diambil kurir', 'partial'], in_transit: ['Dalam perjalanan', 'partial'], delivered: ['Terkirim', 'paid'], returned: ['Dikembalikan', 'overdue'], cancelled: ['Dibatalkan', 'closed'], unknown: ['Tidak diketahui', 'open'] };
const shipPill = s => s ? statusPill({ key: (SHIP_ST[s.status] || SHIP_ST.unknown)[1], label: (SHIP_ST[s.status] || SHIP_ST.unknown)[0] }) : '';
const COURIERS = [['jne', 'JNE'], ['sicepat', 'SiCepat'], ['jnt', 'J&T Express'], ['anteraja', 'AnterAja'], ['pos', 'POS Indonesia'], ['tiki', 'TIKI'], ['ninja', 'Ninja Xpress'], ['idexpress', 'ID Express'], ['lion', 'Lion Parcel'], ['sap', 'SAP Express'], ['grab', 'GrabExpress'], ['gojek', 'GoSend']];
const courierName = c => (COURIERS.find(x => x[0] === c) || [c, (c || '').toUpperCase()])[1];
/* berat kiriman dari barang (gram) — memakai item.weight bila diisi, default 1 kg per unit */
const shipWeight = d => Math.max(100, Math.round(sum(d.lines || [], l => num(l.qty) * (num(l.uomF) || 1) * (num(getItem(l.itemId)?.weight) || 1000))));
const shipValue = d => Math.round(sum(d.lines || [], l => num(l.qty) * (num(l.uomF) || 1) * (num(getItem(l.itemId)?.price) || 0)));

/* ---------- Pengiriman ---------- */
let _shipCfg = null;
function pageShipments(params) {
  if (!isRemote()) return pageHead('Pengiriman') + tabs(SALES_TABS, '#/shipments') + `<div class="empty">Cek ongkir dan lacak resi membutuhkan aplikasi yang berjalan dengan server.</div>`;
  const st = params.st || 'active';
  const all = DB.deliveries.slice().sort((a, b) => b.date.localeCompare(a.date));
  const list = all.filter(d => st === 'all' ? true : st === 'none' ? !d.ship?.waybill : st === 'done' ? ['delivered', 'returned', 'cancelled'].includes(d.ship?.status) : d.ship?.waybill && !['delivered', 'returned', 'cancelled'].includes(d.ship?.status));
  const cnt = k => all.filter(d => d.ship?.status === k).length;
  if (!_shipCfg) apiFetch('GET', '/shipping/settings').then(c => { _shipCfg = c; if (location.hash.startsWith('#/shipments')) refresh(); }).catch(() => {});
  const mode = _shipCfg ? (_shipCfg.provider === 'mock' ? '<span class="pill st-open">Mode uji (data tiruan)</span>' : `<span class="pill st-paid">${_shipCfg.provider === 'biteship' ? 'Biteship' : 'RajaOngkir (Komerce)'}</span>`) : '';
  return pageHead('Pengiriman', `<button class="btn" data-ship-rates>${icon('search', 16)} Cek ongkir</button><button class="btn" data-ship-refresh>${icon('repeat', 16)} Perbarui status</button>${can('admin') ? `<button class="btn" data-ship-cfg>${icon('gear', 16)} Pengaturan</button>` : ''}`,
    'Catat kurir & nomor resi pada surat jalan, lalu status kiriman diperbarui otomatis tiap jam dari agregator.') + tabs(SALES_TABS, '#/shipments') +
    `<div class="kpis row"><div class="kpi"><span>Dalam perjalanan</span><b>${cnt('picked') + cnt('in_transit') + cnt('pending')}</b></div><div class="kpi"><span>Terkirim</span><b>${cnt('delivered')}</b></div><div class="kpi"><span>Dikembalikan</span><b class="${cnt('returned') ? 'neg' : ''}">${cnt('returned')}</b></div><div class="kpi"><span>Belum ada resi</span><b>${all.filter(d => !d.ship?.waybill).length}</b></div><div class="kpi"><span>Penyedia</span><b>${mode}</b></div></div>
    <div class="filters" data-filters><select class="input" name="st">${[['active', 'Sedang dikirim'], ['none', 'Belum ada resi'], ['done', 'Selesai'], ['all', 'Semua']].map(([k, l]) => `<option value="${k}" ${k === st ? 'selected' : ''}>${l}</option>`).join('')}</select></div>` +
    dataTable([
      { h: 'Tanggal', f: d => fmtDate(d.date) },
      { h: 'Surat jalan', f: d => `<a href="#" data-open="delivery" data-id="${d.id}">${esc(d.number || '')}</a>` },
      { h: 'Pelanggan', f: d => esc(partyName('customer', d.customerId)) },
      { h: 'Kurir', f: d => d.ship?.courier ? esc(courierName(d.ship.courier) + (d.ship.service ? ' ' + d.ship.service : '')) : '<span class="muted">—</span>' },
      { h: 'Resi', f: d => d.ship?.waybill ? `<code>${esc(d.ship.waybill)}</code>` : '' },
      { h: 'Ongkir', cls: 'num', f: d => d.ship?.cost ? money(d.ship.cost) : '' },
      { h: 'Status', f: d => d.ship?.waybill ? shipPill(d.ship) + (d.ship.events?.[0] ? `<div class="muted small">${esc(d.ship.events[0].desc)}${d.ship.events[0].loc ? ' · ' + esc(d.ship.events[0].loc) : ''}</div>` : '') : '' },
      { h: '', cls: 'right', f: d => `${d.ship?.waybill ? `<button class="btn sm link" data-ship-track="${d.id}">Lacak</button>` : ''}${can('write') ? `<button class="btn sm link" data-ship-edit="${d.id}">${d.ship?.waybill ? 'Ubah' : 'Isi resi'}</button>` : ''}` },
    ], list, { empty: st === 'active' ? 'Tidak ada kiriman yang sedang berjalan. Pilih <b>Belum ada resi</b> untuk mengisi nomor resi surat jalan.' : 'Tidak ada data.' });
}
function openRates(preset = {}) {
  const m = openModal({ title: 'Cek ongkos kirim', size: 'lg', body: `<form data-rt onsubmit="return false"><div class="grid g4">
      ${field('Asal (kode pos / ID kota)', `<input class="input" name="origin" value="${esc(preset.origin || _shipCfg?.originPostal || _shipCfg?.originId || '')}" placeholder="12950">`)}
      ${field('Tujuan (kode pos / ID kota)', `<input class="input" name="destination" value="${esc(preset.destination || '')}" placeholder="40115">`)}
      ${field('Berat (gram)', `<input class="input num" type="number" min="1" name="weight" value="${preset.weight || 1000}">`)}
      ${field('Nilai barang', `<input class="input num" type="number" min="0" name="value" value="${preset.value || 0}">`)}</div>
      <div class="right"><button class="btn primary" data-rt-go>${icon('search', 15)} Cari tarif</button></div></form><div data-rt-out class="mt"></div>`, footer: '<button class="btn" data-close>Tutup</button>' });
  const f = $('[data-rt]', m.el);
  $('[data-rt-go]', m.el).onclick = async () => {
    const out = $('[data-rt-out]', m.el); out.innerHTML = '<div class="empty">Mencari tarif…</div>';
    try {
      const r = await apiFetch('POST', '/shipping/rates', formData(f));
      out.innerHTML = dataTable([{ h: 'Kurir', f: x => esc(x.courierName) }, { h: 'Layanan', f: x => esc(x.service + (x.description ? ' — ' + x.description : '')) }, { h: 'Estimasi', f: x => esc(x.etd || '') }, { h: 'Tarif', cls: 'num', f: x => money(x.price) },
        ...(preset.pick ? [{ h: '', cls: 'right', f: (x, i) => `<button class="btn sm" data-rt-pick='${esc(JSON.stringify({ courier: x.courier, service: x.service, cost: x.price }))}'>Pilih</button>` }] : [])], r.rates, { empty: 'Tidak ada tarif untuk rute ini.' });
      if (preset.pick) $$('[data-rt-pick]', out).forEach(b => b.onclick = () => { preset.pick(JSON.parse(b.dataset.rtPick)); m.close(); });
    } catch (e) { out.innerHTML = `<div class="empty neg">${esc(errMsg(e))}</div>`; }
  };
  if (preset.destination) $('[data-rt-go]', m.el).click();
}
function openShipEdit(id) {
  const d = DB.deliveries.find(x => x.id === id); if (!d) return;
  const s = d.ship || { courier: d.courier || '', waybill: d.tracking || '', shippedAt: d.date };
  const cust = getCustomer(d.customerId), destZip = (String(d.shipAddr || cust?.shipAddress || cust?.address || '').match(/\b\d{5}\b/g) || []).pop() || '';
  const m = openModal({ title: 'Kiriman ' + esc(d.number || ''), body: `<form data-se onsubmit="return false"><div class="grid g2">
      ${field('Kurir', `<select class="input" name="courier"><option value="">Pilih kurir</option>${COURIERS.map(([k, l]) => `<option value="${k}" ${k === s.courier ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`)}
      ${field('Layanan', `<input class="input" name="service" value="${esc(s.service || '')}" placeholder="REG / YES / EZ">`)}
      ${field('Nomor resi', `<input class="input" name="waybill" value="${esc(s.waybill || '')}" autocomplete="off">`)}
      ${field('Tanggal kirim', `<input class="input" type="date" name="shippedAt" value="${s.shippedAt || d.date}">`)}
      ${field('Ongkos kirim', `<input class="input num" type="number" min="0" name="cost" value="${num(s.cost) || ''}">`)}
      <div class="field"><span>&nbsp;</span><button class="btn" type="button" data-se-rate>${icon('search', 15)} Cek &amp; pilih tarif</button></div></div>
      <p class="muted small">Berat dihitung dari barang: ${_nf.format(shipWeight(d) / 1000)} kg (isi <i>berat</i> pada produk agar lebih akurat).</p></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  const f = $('[data-se]', m.el);
  $('[data-se-rate]', m.el).onclick = () => openRates({ destination: destZip, weight: shipWeight(d), value: shipValue(d), pick: p => { f.courier.value = p.courier; f.service.value = p.service; f.cost.value = p.cost; } });
  $('[data-ok]', m.el).onclick = async () => {
    const v = formData(f);
    if (v.waybill && !v.courier) return toast('Pilih kurir untuk nomor resi ini', 'err');
    const changed = v.waybill.trim() !== (s.waybill || '') || v.courier !== s.courier;
    const ship = { ...s, courier: v.courier, service: v.service.trim(), waybill: v.waybill.trim(), shippedAt: v.shippedAt, cost: num(v.cost), ...(changed ? { status: v.waybill.trim() ? 'pending' : '', events: [], deliveredAt: '' } : {}) };
    try { await commitBatch([{ coll: 'deliveries', data: { ...d, ship, courier: courierName(v.courier), tracking: ship.waybill } }], 'Resi ' + (d.number || '')); m.close(); toast('Data kiriman disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
  };
}
async function openShipTrack(id) {
  const d = DB.deliveries.find(x => x.id === id); if (!d?.ship?.waybill) return;
  const m = openModal({ title: `Lacak ${esc(courierName(d.ship.courier))} ${esc(d.ship.waybill)}`, body: '<div class="empty">Menghubungi kurir…</div>', footer: '<button class="btn" data-close>Tutup</button>' });
  try {
    const t = await apiFetch('GET', `/shipping/track?courier=${encodeURIComponent(d.ship.courier)}&waybill=${encodeURIComponent(d.ship.waybill)}&since=${d.ship.shippedAt || d.date}`);
    $('.modal-body', m.el).innerHTML = `<p>${shipPill(t)} <span class="muted small">Surat jalan ${esc(d.number || '')} · ${esc(partyName('customer', d.customerId))}</span></p>` +
      `<ol class="timeline">${(t.events || []).map(e => `<li><b>${esc(e.desc)}</b><div class="muted small">${e.at ? esc(new Date(e.at).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })) : ''}${e.loc ? ' · ' + esc(e.loc) : ''}</div></li>`).join('') || '<li class="muted">Belum ada riwayat</li>'}</ol>`;
    if (t.status !== d.ship.status && can('write')) {
      const ship = { ...d.ship, status: t.status, events: (t.events || []).slice(0, 30), checkedAt: new Date().toISOString(), ...(t.status === 'delivered' && !d.ship.deliveredAt ? { deliveredAt: String(t.events?.[0]?.at || todayISO()).slice(0, 10) } : {}) };
      await commitBatch([{ coll: 'deliveries', data: { ...d, ship } }], 'Status kiriman ' + (d.number || '')); refresh();
    }
  } catch (e) { $('.modal-body', m.el).innerHTML = `<div class="empty neg">${esc(errMsg(e))}</div>`; }
}
async function shipRefreshAll() {
  try { const r = await apiFetch('POST', '/shipping/refresh', {}); await syncNow(); toast(`${r.checked} resi dicek, ${r.updated} berubah${r.delivered ? `, ${r.delivered} terkirim` : ''}${r.errors.length ? ` · ${r.errors.length} gagal` : ''}`, r.errors.length ? 'err' : undefined); refresh(); } catch (e) { toast(errMsg(e), 'err'); }
}
async function openShipCfg() {
  const c = await apiFetch('GET', '/shipping/settings');
  const m = openModal({ title: 'Pengaturan pengiriman', body: `<form data-sc onsubmit="return false" class="stack-form">
      ${field('Penyedia', `<select class="input" name="provider">${[['mock', 'Mode uji (tarif & status tiruan)'], ['biteship', 'Biteship'], ['rajaongkir', 'RajaOngkir (Komerce)']].map(([k, l]) => `<option value="${k}" ${k === c.provider ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
      ${field('API key', `<input class="input" type="password" name="apiKey" autocomplete="off" placeholder="${c.hasKey ? '•••••••• (tersimpan — kosongkan bila tidak diganti)' : ''}">`)}
      <div class="grid g2">${field('Kode pos asal (Biteship)', `<input class="input" name="originPostal" value="${esc(c.originPostal)}">`)}${field('ID kota/kecamatan asal (RajaOngkir)', `<input class="input" name="originId" value="${esc(c.originId)}">`)}</div>
      ${field('Kurir yang dibandingkan', `<input class="input" name="couriers" value="${esc(c.couriers)}" placeholder="jne,sicepat,jnt,anteraja">`)}
      ${field('Alamat API khusus (opsional, mis. sandbox)', `<input class="input" name="baseUrl" value="${esc(c.baseUrl)}" placeholder="https://…">`)}
      <label class="check"><input type="checkbox" name="autoRefresh" ${c.autoRefresh ? 'checked' : ''}> Perbarui status resi otomatis tiap jam</label>
      <p class="muted small">Kunci API disimpan di server dan tidak pernah dikirim balik ke peramban. Mode uji tidak menghubungi layanan luar.</p></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { try { _shipCfg = await apiFetch('PUT', '/shipping/settings', formData($('[data-sc]', m.el))); m.close(); toast('Pengaturan pengiriman disimpan'); refresh(); } catch (e) { toast(errMsg(e), 'err'); } };
}

/* ---------- SNAP BI ---------- */
function pageSnap() {
  if (!isRemote() || !can('admin')) return pageHead('Mutasi bank SNAP BI') + settingsTabs('#/snap') + '<div class="empty">Tersedia untuk admin saat aplikasi berjalan dengan server.</div>';
  afterRender(drawSnap);
  return pageHead('Mutasi bank SNAP BI', `<button class="btn primary" data-snap-new>${icon('plus', 16)} Tambah rekening</button>`,
    'Tarik mutasi rekening langsung dari API bank berstandar SNAP Bank Indonesia (BCA, Mandiri, BRI, BNI, dll.). Mutasi masuk ke antrean pencocokan di Bank.') + settingsTabs('#/snap') + '<div data-snap-list><div class="empty">Memuat…</div></div>' +
    `<div class="card mt"><h3>Cara menghubungkan</h3><ol class="small">
      <li>Daftar sebagai mitra di portal developer bank (layanan <i>Transaction History List</i> & <i>Balance Inquiry</i>) dan minta akses produksi.</li>
      <li>Buat pasangan kunci RSA 2048: <code>openssl genrsa -out snap.pem 2048</code> lalu kirim kunci publik (<code>openssl rsa -in snap.pem -pubout</code>) ke bank.</li>
      <li>Isi Client Key (X-CLIENT-KEY), Client Secret, Partner ID, Channel ID dari bank, tempel isi <code>snap.pem</code>, lalu klik <b>Uji koneksi</b>.</li></ol>
      <p class="muted small">Token B2B ditandatangani SHA256withRSA, setiap permintaan ditandatangani HMAC-SHA512 sesuai standar SNAP. Mutasi yang sama tidak akan masuk dua kali.</p></div>`;
}
async function drawSnap(root) {
  const box = $('[data-snap-list]', root); if (!box) return;
  try {
    const { conns } = await apiFetch('GET', '/snap');
    box.innerHTML = dataTable([
      { h: 'Rekening', f: c => `<b>${esc(c.label)}</b><div class="muted small">${esc(c.accountNo)} → ${esc(getAcct(c.acct)?.name || '?')}</div>` },
      { h: 'Server bank', f: c => `<code class="small">${esc(c.baseUrl)}</code>` },
      { h: 'Saldo terakhir', cls: 'num', f: c => c.lastBalance != null ? money(c.lastBalance) : '' },
      { h: 'Sinkron terakhir', f: c => c.lastSync ? esc(new Date(c.lastSync).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })) + (c.lastAdded != null ? ` <span class="muted small">(+${c.lastAdded})</span>` : '') : '<span class="muted">Belum</span>' },
      { h: 'Status', f: c => c.lastError ? `<span class="neg small">${esc(c.lastError)}</span>` : c.auto ? statusPill({ key: 'paid', label: 'Otomatis 6 jam' }) : statusPill({ key: 'open', label: 'Manual' }) },
      { h: '', cls: 'right', f: c => `<button class="btn sm link" data-snap-test="${c.id}">Uji koneksi</button><button class="btn sm link" data-snap-sync="${c.id}">Tarik mutasi</button><button class="btn sm link" data-snap-edit="${c.id}">Ubah</button><button class="btn sm link neg" data-snap-del="${c.id}">Hapus</button>` },
    ], conns, { empty: 'Belum ada rekening SNAP BI. Klik <b>Tambah rekening</b>.' });
    box._conns = conns;
  } catch (e) { box.innerHTML = `<div class="empty neg">${esc(errMsg(e))}</div>`; }
}
function openSnap(c) {
  c = c || { id: uid(), label: '', baseUrl: '', clientKey: '', partnerId: '', channelId: '95221', accountNo: '', acct: firstBank(), auto: true };
  const m = openModal({ title: c.label ? 'Ubah ' + esc(c.label) : 'Rekening SNAP BI', size: 'lg', body: `<form data-sn onsubmit="return false"><div class="grid g2">
      ${field('Nama', `<input class="input" name="label" value="${esc(c.label)}" placeholder="BCA Operasional">`)}
      ${field('Akun bank di BukuKas', `<select class="input" name="acct">${options(DB.accounts.filter(a => a.type === 'bank' && a.active !== false), c.acct)}</select>`)}
      ${field('Alamat API bank', `<input class="input" name="baseUrl" value="${esc(c.baseUrl)}" placeholder="https://api.bank.co.id">`)}
      ${field('Nomor rekening', `<input class="input" name="accountNo" value="${esc(c.accountNo)}">`)}
      ${field('Client Key (X-CLIENT-KEY)', `<input class="input" name="clientKey" value="${esc(c.clientKey)}">`)}
      ${field('Client Secret', `<input class="input" type="password" name="clientSecret" autocomplete="off" placeholder="${c.hasSecret ? '•••••••• (tersimpan)' : ''}">`)}
      ${field('Partner ID (X-PARTNER-ID)', `<input class="input" name="partnerId" value="${esc(c.partnerId)}" placeholder="sama dengan Client Key bila kosong">`)}
      ${field('Channel ID', `<input class="input" name="channelId" value="${esc(c.channelId)}">`)}
      ${field('Private key RSA (PEM)', `<textarea class="input mono" name="privateKey" rows="4" placeholder="${c.hasKey ? 'Tersimpan — kosongkan bila tidak diganti' : '-----BEGIN PRIVATE KEY-----'}"></textarea>`, 'span2')}
      <details class="span2"><summary class="small">Jalur layanan khusus bank (opsional)</summary><div class="grid g3">${field('Token', `<input class="input" name="tokenPath" value="${esc(c.tokenPath || '')}" placeholder="/snap/v1.0/access-token/b2b">`)}${field('Riwayat transaksi', `<input class="input" name="histPath" value="${esc(c.histPath || '')}" placeholder="/snap/v1.0/transaction-history-list">`)}${field('Cek saldo', `<input class="input" name="balPath" value="${esc(c.balPath || '')}" placeholder="/snap/v1.0/balance-inquiry">`)}</div></details>
      <label class="check span2"><input type="checkbox" name="auto" ${c.auto ? 'checked' : ''}> Tarik mutasi otomatis setiap 6 jam</label></div></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Simpan</button>' });
  $('[data-ok]', m.el).onclick = async () => { try { await apiFetch('PUT', '/snap/' + c.id, formData($('[data-sn]', m.el))); m.close(); toast('Rekening SNAP BI disimpan'); drawSnap(document); } catch (e) { toast(errMsg(e), 'err'); } };
}
async function snapSyncAsk(id) {
  const m = openModal({ title: 'Tarik mutasi', body: `<form data-ss onsubmit="return false"><div class="grid g2">${field('Dari', `<input class="input" type="date" name="from" value="${addDays(todayISO(), -7)}">`)}${field('Sampai', `<input class="input" type="date" name="to" value="${todayISO()}">`)}</div><p class="muted small">Mutasi yang sudah pernah ditarik otomatis dilewati.</p></form>`,
    footer: '<button class="btn" data-close>Batal</button><button class="btn primary" data-ok>Tarik</button>' });
  $('[data-ok]', m.el).onclick = async () => {
    const b = $('[data-ok]', m.el); b.disabled = true;
    try { const r = await apiFetch('POST', `/snap/${id}/sync`, formData($('[data-ss]', m.el))); m.close(); await syncNow(); toast(`${r.added} mutasi baru${r.duplicate ? `, ${r.duplicate} sudah ada` : ''}${r.balance != null ? ' · saldo ' + money(r.balance) : ''}`); drawSnap(document); } catch (e) { b.disabled = false; toast(errMsg(e), 'err'); }
  };
}

/* ---------- Developer ---------- */
let _spec = null;
function pageDeveloper() {
  if (!isRemote()) return pageHead('Developer API') + settingsTabs('#/developer') + '<div class="empty">API tersedia saat aplikasi berjalan dengan server.</div>';
  if (!_spec) apiFetch('GET', '/openapi.json').then(s => { _spec = s; if (location.hash.startsWith('#/developer')) refresh(); }).catch(() => {});
  const o = location.origin, lang = currentRoute.params.lang || 'curl';
  const S = {
    curl: `# Ambil seluruh data (collections.customers, collections.invoices, …)
curl -H "Authorization: Bearer bk_KEY_ANDA" ${o}/api/data

# Perubahan sejak revisi terakhir yang Anda simpan
curl -H "Authorization: Bearer bk_KEY_ANDA" "${o}/api/sync?since=120"

# Buat / ubah faktur (baseRev 0 = baru)
curl -X PUT -H "Authorization: Bearer bk_KEY_ANDA" -H "Content-Type: application/json" \\
  -d '{"data":{"number":"INV-2001","date":"2026-12-07","customerId":"CUST_ID","lines":[{"desc":"Jasa","qty":1,"rate":1500000}]},"baseRev":0}' \\
  ${o}/api/records/invoices/inv-2001`,
    js: `const BASE = '${o}/api', KEY = process.env.BUKUKAS_KEY;
const api = async (method, path, body) => {
  const r = await fetch(BASE + path, { method, headers: { Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  if (!r.ok) throw new Error((await r.json()).error);
  return r.json();
};
const { collections } = await api('GET', '/data');
await api('PUT', '/records/invoices/inv-2001', { baseRev: 0, data: { number: 'INV-2001', date: '2026-12-07', customerId: collections.customers[0].id, lines: [{ desc: 'Jasa', qty: 1, rate: 1500000 }] } });`,
    python: `import os, requests
BASE, KEY = "${o}/api", os.environ["BUKUKAS_KEY"]
s = requests.Session(); s.headers["Authorization"] = "Bearer " + KEY

customers = s.get(BASE + "/data").json()["collections"]["customers"]
r = s.put(BASE + "/records/invoices/inv-2001", json={"baseRev": 0, "data": {
    "number": "INV-2001", "date": "2026-12-07", "customerId": customers[0]["id"],
    "lines": [{"desc": "Jasa", "qty": 1, "rate": 1500000}]}})
r.raise_for_status()`,
    php: `<?php
$base = '${o}/api'; $key = getenv('BUKUKAS_KEY');
function bk($method, $path, $body = null) {
  global $base, $key;
  $ch = curl_init($base . $path);
  curl_setopt_array($ch, [CURLOPT_CUSTOMREQUEST => $method, CURLOPT_RETURNTRANSFER => true,
    CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $key, 'Content-Type: application/json'],
    CURLOPT_POSTFIELDS => $body ? json_encode($body) : null]);
  return json_decode(curl_exec($ch), true);
}
$cust = bk('GET', '/data')['collections']['customers'];
bk('PUT', '/records/invoices/inv-2001', ['baseRev' => 0, 'data' => ['number' => 'INV-2001', 'date' => '2026-12-07',
  'customerId' => $cust[0]['id'], 'lines' => [['desc' => 'Jasa', 'qty' => 1, 'rate' => 1500000]]]]);`,
    webhook: `// Verifikasi webhook BukuKas (Node.js / Express)
const crypto = require('crypto');
app.post('/bukukas-hook', express.raw({ type: 'application/json' }), (req, res) => {
  const sig = 'sha256=' + crypto.createHmac('sha256', process.env.BUKUKAS_WHSEC).update(req.body).digest('hex');
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(req.get('X-BukuKas-Signature') || ''))) return res.sendStatus(401);
  const evt = JSON.parse(req.body); // { event: 'invoices.create', coll, id, data, at, company }
  res.sendStatus(200);
});` };
  const paths = _spec ? Object.entries(_spec.paths) : [];
  const groups = {};
  for (const [p, ops] of paths) for (const [m, op] of Object.entries(ops)) (groups[op.tags?.[0] || 'Lainnya'] ||= []).push([m.toUpperCase(), p, op.summary || '']);
  return pageHead('Developer API', `<a class="btn" href="/api/openapi.json" target="_blank" rel="noopener">${icon('download', 16)} openapi.json</a>${can('admin') ? `<a class="btn" href="#/integrations">${icon('link', 16)} Kelola API key &amp; webhook</a>` : ''}`,
    'REST API JSON untuk menghubungkan toko online, kasir, ERP, atau skrip Anda. Spesifikasi OpenAPI 3 dapat diimpor ke Postman, Insomnia, atau generator SDK.') + settingsTabs('#/developer') +
    `<div class="settings-grid"><div class="card"><h3>Mulai cepat</h3><ol class="small">
      <li>Admin membuat API key di <a href="#/integrations">Integrasi</a> (peran <i>standar</i> untuk tulis, <i>hanya-baca</i> untuk laporan).</li>
      <li>Kirim header <code>Authorization: Bearer bk_…</code> pada setiap permintaan ke <code>${esc(o)}/api</code>.</li>
      <li>Setiap rekaman punya <code>rev</code>. Kirim <code>baseRev</code> terakhir saat mengubah; bila data sudah diubah orang lain Anda menerima <b>409</b> beserta versi terbaru.</li>
      <li>Ukuran permintaan maksimal 25 MB. Kesalahan dikembalikan sebagai <code>{"error": "…"}</code> dengan kode HTTP yang sesuai.</li>
      <li>Untuk laporan siap pakai (laba rugi, neraca, piutang) ke Excel/Power BI/Google Sheets, pakai <a href="#/data-feeds">Feed data</a>.</li></ol></div>
    <div class="card"><h3>Contoh kode</h3>${tabs(['curl', 'js', 'python', 'php', 'webhook'].map(k => ['#/developer?lang=' + k, { curl: 'cURL', js: 'JavaScript', python: 'Python', php: 'PHP', webhook: 'Verifikasi webhook' }[k]]), '#/developer?lang=' + lang)}
      <pre class="code" data-dev-code>${esc(S[lang] || S.curl)}</pre><button class="btn sm" data-dev-copy>Salin</button></div></div>
    <h3 class="mt">Endpoint (${paths.length})</h3>` +
    (_spec ? Object.entries(groups).sort().map(([g, rows]) => `<details class="card" ${g === 'Data' ? 'open' : ''}><summary><b>${esc(g)}</b> <span class="muted small">${rows.length}</span></summary>${dataTable([{ h: '', f: r => `<span class="pill st-${r[0] === 'GET' ? 'paid' : r[0] === 'DELETE' ? 'overdue' : 'partial'}">${r[0]}</span>` }, { h: 'Jalur', f: r => `<code>${esc(r[1])}</code>` }, { h: 'Keterangan', f: r => esc(r[2]) }], rows)}</details>`).join('') : '<div class="empty">Memuat spesifikasi…</div>');
}

/* ---------- SSO ---------- */
function pageSso() {
  if (!isRemote() || !can('admin')) return pageHead('SSO &amp; provisioning') + settingsTabs('#/sso') + '<div class="empty">Tersedia untuk admin saat aplikasi berjalan dengan server.</div>';
  afterRender(drawSso);
  return pageHead('Single Sign-On &amp; provisioning', '', 'Karyawan masuk memakai akun kantor (Google Workspace, Microsoft Entra ID, Okta, JumpCloud, Keycloak) lewat OpenID Connect atau SAML 2.0; akun dibuat & dinonaktifkan otomatis lewat SCIM.') + settingsTabs('#/sso') + '<div data-sso-box><div class="empty">Memuat…</div></div>';
}
async function drawSso(root) {
  const box = $('[data-sso-box]', root); if (!box) return;
  let d; try { d = await apiFetch('GET', '/sso'); } catch (e) { box.innerHTML = `<div class="empty neg">${esc(errMsg(e))}</div>`; return; }
  const c = d.config, sp = d.sp, row = (k, v) => `<tr><td class="muted small">${k}</td><td><code class="small">${esc(v)}</code> <button class="btn sm link" type="button" data-copy="${esc(v)}">Salin</button></td></tr>`;
  box.innerHTML = `<div class="settings-grid"><form class="card stack-form" data-sso-f onsubmit="return false"><h3>Penyedia identitas (IdP)</h3>
    <label class="check"><input type="checkbox" name="enabled" ${c.enabled ? 'checked' : ''}> Aktifkan SSO</label>
    ${field('Domain email perusahaan', `<input class="input" name="domains" value="${esc(c.domains.join(', '))}" placeholder="perusahaan.co.id">`)}
    ${field('Protokol', `<select class="input" name="type"><option value="oidc" ${c.type === 'oidc' ? 'selected' : ''}>OpenID Connect (disarankan)</option><option value="saml" ${c.type === 'saml' ? 'selected' : ''}>SAML 2.0</option></select>`)}
    <div data-sso-oidc ${c.type === 'oidc' ? '' : 'hidden'}>
      ${field('Issuer URL', `<input class="input" name="oidc.issuer" value="${esc(c.oidc.issuer || '')}" placeholder="https://accounts.google.com · https://login.microsoftonline.com/TENANT/v2.0">`)}
      <div class="grid g2">${field('Client ID', `<input class="input" name="oidc.clientId" value="${esc(c.oidc.clientId || '')}">`)}${field('Client Secret', `<input class="input" type="password" name="oidc.clientSecret" autocomplete="off" placeholder="${c.oidc.hasSecret ? '•••••••• (tersimpan)' : ''}">`)}</div></div>
    <div data-sso-saml ${c.type === 'saml' ? '' : 'hidden'}>
      ${field('SSO URL IdP (HTTP-Redirect)', `<input class="input" name="saml.entryPoint" value="${esc(c.saml.entryPoint || '')}">`)}
      ${field('Entity ID / Issuer IdP', `<input class="input" name="saml.idpEntityId" value="${esc(c.saml.idpEntityId || '')}">`)}
      ${field('Sertifikat penanda tangan IdP (X.509)', `<textarea class="input mono" name="saml.idpCert" rows="4" placeholder="${c.saml.hasCert ? 'Tersimpan — kosongkan bila tidak diganti' : '-----BEGIN CERTIFICATE-----'}"></textarea>`)}</div>
    <label class="check"><input type="checkbox" name="jit" ${c.jit ? 'checked' : ''}> Buat akun otomatis saat pertama masuk (JIT)</label>
    ${field('Peran akun baru', `<select class="input" name="defaultRole"><option value="standard" ${c.defaultRole === 'standard' ? 'selected' : ''}>Standar</option><option value="viewer" ${c.defaultRole === 'viewer' ? 'selected' : ''}>Hanya-baca</option></select>`)}
    <label class="check"><input type="checkbox" name="enforce" ${c.enforce ? 'checked' : ''}> Wajibkan SSO untuk pengguna non-admin (login password ditolak)</label>
    <p class="muted small">Admin tetap bisa masuk dengan password sebagai akses darurat bila IdP bermasalah. Aktifkan 2FA untuk akun admin.</p>
    <div class="right"><button class="btn" type="button" data-sso-try>Uji masuk</button> <button class="btn primary" data-sso-save>Simpan</button></div></form>
    <div class="stack"><div class="card"><h3>Isian untuk IdP</h3><table class="table small"><tbody>
      ${row('Redirect URI (OIDC)', sp.oidcRedirect)}${row('ACS URL (SAML)', sp.acs)}${row('Entity ID SP (SAML)', sp.entityId)}${row('Metadata SP', sp.entityId)}</tbody></table>
      <p class="muted small">Atribut yang dibaca: <code>email</code> (atau NameID berformat email) dan <code>name</code>/<code>displayName</code>. Matikan enkripsi assertion; tanda tangan assertion wajib.</p></div>
    <div class="card"><h3>Provisioning SCIM 2.0</h3><p class="muted small">Hubungkan aplikasi BukuKas di IdP agar karyawan baru otomatis dibuat dan karyawan keluar otomatis dinonaktifkan (sesinya langsung diputus).</p>
      <table class="table small"><tbody>${row('Base URL SCIM', sp.scimBase)}<tr><td class="muted small">Token</td><td>${c.scim ? `<code class="small">${esc(c.scimPrefix)}…</code>` : '<span class="muted">Belum dibuat</span>'}</td></tr></tbody></table>
      <button class="btn sm" type="button" data-scim-new>${c.scim ? 'Buat ulang token' : 'Buat token SCIM'}</button><div data-scim-out></div></div></div></div>`;
  const f = $('[data-sso-f]', box);
  f.type.onchange = () => { $('[data-sso-oidc]', f).hidden = f.type.value !== 'oidc'; $('[data-sso-saml]', f).hidden = f.type.value !== 'saml'; };
  const payload = () => { const v = formData(f); const o = { enabled: v.enabled, type: v.type, domains: v.domains, jit: v.jit, defaultRole: v.defaultRole, enforce: v.enforce, oidc: {}, saml: {} }; for (const [k, x] of Object.entries(v)) if (k.includes('.')) { const [a, b] = k.split('.'); o[a][b] = x; } return o; };
  $('[data-sso-save]', f).onclick = async () => {
    const p = payload();
    if (p.enforce && p.enabled && !await confirmDialog('Pengguna non-admin di domain ini tidak bisa lagi masuk dengan password. Pastikan Uji masuk sudah berhasil. Lanjutkan?', { okText: 'Wajibkan SSO' })) return;
    try { await apiFetch('PUT', '/sso', p); toast('Pengaturan SSO disimpan'); drawSso(root); } catch (e) { toast(errMsg(e), 'err'); }
  };
  $('[data-sso-try]', f).onclick = () => window.open(`/sso/${API.company.id}/start?login_hint=${encodeURIComponent(API.user.email)}`, '_blank', 'noopener');
  $('[data-scim-new]', box).onclick = async () => {
    if (c.scim && !await confirmDialog('Token lama langsung tidak berlaku. Perbarui juga di IdP. Lanjutkan?', { okText: 'Buat ulang' })) return;
    try { const r = await apiFetch('POST', '/sso/scim-token', {}); $('[data-scim-out]', box).innerHTML = `<p class="small mt">Salin sekarang — token hanya ditampilkan sekali:</p><pre class="code">${esc(r.token)}</pre>`; } catch (e) { toast(errMsg(e), 'err'); }
  };
  $$('[data-copy]', box).forEach(b => b.onclick = () => { navigator.clipboard?.writeText(b.dataset.copy); toast('Disalin'); });
}
/* Tombol "Masuk dengan SSO" di layar masuk */
function ssoLoginBox(el) {
  const f = $('form[data-auth]', el); if (!f || f.companyName || $('[data-sso-login]', el)) return;
  const anchor = $('[data-google-box]', el) || f;
  anchor.insertAdjacentHTML('afterend', `<div class="mt"><button class="btn block" type="button" data-sso-login>${icon('lock', 16)} Masuk dengan SSO perusahaan</button></div>`);
  $('[data-sso-login]', el).onclick = async () => {
    const email = (f.email?.value || '').trim(), errBox = $('[data-err]', f);
    if (!/@/.test(email)) { if (errBox) errBox.textContent = 'Isi email kantor Anda terlebih dahulu, lalu klik Masuk dengan SSO.'; f.email?.focus(); return; }
    try { const r = await apiFetch('GET', '/auth/sso?email=' + encodeURIComponent(email)); if (r.sso) location.href = r.url; else if (errBox) errBox.textContent = 'Domain email ini belum memakai SSO. Masuk dengan password.'; } catch (e) { if (errBox) errBox.textContent = e.message; }
  };
}

CLICK_EXT.push(
  ['[data-ship-rates]', () => { openRates(); return true; }],
  ['[data-ship-refresh]', (x, e, { W }) => W(shipRefreshAll)],
  ['[data-ship-cfg]', () => { openShipCfg().catch(err => toast(errMsg(err), 'err')); return true; }],
  ['[data-ship-edit]', (x, e, { W }) => W(() => openShipEdit(x.dataset.shipEdit))],
  ['[data-ship-track]', x => { openShipTrack(x.dataset.shipTrack); return true; }],
  ['[data-snap-new]', () => { openSnap(); return true; }],
  ['[data-snap-edit]', x => { openSnap($('[data-snap-list]')._conns.find(c => c.id === x.dataset.snapEdit)); return true; }],
  ['[data-snap-sync]', x => { snapSyncAsk(x.dataset.snapSync); return true; }],
  ['[data-snap-test]', async x => { try { const r = await apiFetch('POST', `/snap/${x.dataset.snapTest}/test`, {}); toast(`Koneksi berhasil · saldo ${money(r.balance)}`); } catch (err) { toast(errMsg(err), 'err'); } drawSnap(document); }],
  ['[data-snap-del]', async x => { if (!await confirmDialog('Hapus koneksi rekening ini? Mutasi yang sudah ditarik tetap ada.', { okText: 'Hapus', danger: true })) return; try { await apiFetch('DELETE', '/snap/' + x.dataset.snapDel); drawSnap(document); } catch (err) { toast(errMsg(err), 'err'); } }],
  ['[data-dev-copy]', () => { navigator.clipboard?.writeText($('[data-dev-code]').textContent); toast('Disalin'); return true; }],
);
SALES_TABS.splice(SALES_TABS.findIndex(t => t[0] === '#/deliveries') + 1, 0, ['#/shipments', 'Pengiriman']);
