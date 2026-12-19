'use strict';
/* =========================================================
   Asisten AI: tanya-jawab keuangan & isi pengeluaran dari foto struk.
   Semua panggilan ke model AI dilakukan server (kunci API tidak pernah ke browser).
   ========================================================= */
const AI_STATE = { status: null, msgs: [], busy: false };
const AI_SUGGEST = [
  'Berapa laba bersih bulan ini dibanding bulan lalu?',
  'Siapa 5 pelanggan dengan piutang terbesar, dan berapa yang sudah jatuh tempo?',
  'Tagihan pemasok apa saja yang jatuh tempo 7 hari ke depan?',
  'Produk mana yang stoknya di bawah titik pesan ulang?',
  'Beban apa yang paling besar tahun ini?',
];
async function aiStatus() {
  if (!isRemote()) return { enabled: false, local: true };
  if (AI_STATE.status) return AI_STATE.status;
  try { AI_STATE.status = await apiFetch('GET', '/ai/status'); } catch (_) { AI_STATE.status = { enabled: false }; }
  return AI_STATE.status;
}

/* Markdown ringan → HTML aman (teks di-escape lebih dulu) */
function aiMd(src) {
  const inline = s => esc(s).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>').replace(/_\(([^)]+)\)_/g, '<i>($1)</i>').replace(/`([^`]+)`/g, '<code>$1</code>');
  const out = []; const lines = String(src || '').split('\n'); let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (/^\s*\|.*\|\s*$/.test(l)) {
      const rows = []; while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(lines[i++]);
      const cells = r => r.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
      const body = rows.filter(r => !/^\s*\|[\s:|-]+\|\s*$/.test(r)).map(cells);
      const [head, ...rest] = body;
      const isNum = c => /^-?(Rp\s?)?[\d.,]+%?$/.test(c);
      out.push(`<div class="table-wrap"><table class="table compact"><thead><tr>${(head || []).map(c => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rest.map(r => `<tr>${r.map(c => `<td class="${isNum(c) ? 'num' : ''}">${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(l)) {
      const ord = /^\s*\d+\./.test(l); const items = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*]|\d+\.)\s+/, ''));
      out.push(`<${ord ? 'ol' : 'ul'}>${items.map(x => `<li>${inline(x)}</li>`).join('')}</${ord ? 'ol' : 'ul'}>`);
      continue;
    }
    const h = l.match(/^#{1,4}\s+(.*)/);
    if (h) out.push(`<h4>${inline(h[1])}</h4>`);
    else if (l.trim()) out.push(`<p>${inline(l)}</p>`);
    i++;
  }
  return out.join('');
}

const AI_TOOL_LABEL = { run_report: 'laporan', account_balances: 'saldo akun', search_transactions: 'transaksi', contact_balances: 'saldo kontak', items: 'produk', list_reports: 'daftar laporan', company: 'info perusahaan' };
function pageAssistant() {
  afterRender(bindAssistant);
  return pageHead('Asisten AI', `<button class="btn" data-ai-clear>Percakapan baru</button><button class="btn" data-new="aiReceipt">${icon('camera', 16)} Isi dari foto struk</button>`, 'Tanyakan apa saja tentang pembukuan Anda. Asisten hanya membaca data, tidak mengubahnya.') +
    `<div class="ai-wrap"><div class="card ai-log" data-ai-log></div>
    <form class="ai-input" data-ai-form><textarea class="input" name="q" rows="2" placeholder="mis. Berapa piutang yang sudah lewat jatuh tempo lebih dari 30 hari?"></textarea><button class="btn primary" type="submit">Kirim</button></form>
    <p class="muted small">Jawaban dibuat oleh model AI dari data perusahaan ini dan bisa keliru. Periksa angka penting di laporan terkait.</p></div>`;
}
async function bindAssistant(root) {
  const log = $('[data-ai-log]', root), form = $('[data-ai-form]', root); if (!log) return;
  const st = await aiStatus();
  const draw = () => {
    if (!st.enabled) {
      log.innerHTML = `<div class="empty"><h3>${icon('lock', 20)} Asisten AI belum aktif</h3><p class="muted">${st.local ? 'Asisten AI memerlukan mode server (data tersimpan di server BukuKas).' : 'Admin server perlu mengatur variabel lingkungan <code>ANTHROPIC_API_KEY</code> lalu memulai ulang server.'}</p></div>`;
      $$('textarea, button', form).forEach(x => x.disabled = true); return;
    }
    log.innerHTML = AI_STATE.msgs.length ? AI_STATE.msgs.map(m => `<div class="ai-msg ${m.role}">${m.role === 'user' ? esc(m.text).replace(/\n/g, '<br>') : aiMd(m.text)}${m.tools && m.tools.length ? `<div class="muted small">Sumber: ${[...new Set(m.tools.map(t => AI_TOOL_LABEL[t] || t))].join(', ')}</div>` : ''}</div>`).join('') + (AI_STATE.busy ? '<div class="ai-msg assistant muted">Sedang menganalisis data…</div>' : '')
      : `<div class="ai-empty"><p class="muted">Contoh pertanyaan:</p>${AI_SUGGEST.map(q => `<button class="chip" type="button" data-ai-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>`;
    log.scrollTop = log.scrollHeight;
  };
  const send = async q => {
    q = q.trim(); if (!q || AI_STATE.busy) return;
    const history = AI_STATE.msgs.slice(-12).map(m => ({ role: m.role, text: m.text }));
    AI_STATE.msgs.push({ role: 'user', text: q }); AI_STATE.busy = true; draw();
    try { const r = await apiFetch('POST', '/ai/ask', { question: q, history }); AI_STATE.msgs.push({ role: 'assistant', text: r.answer || '(tidak ada jawaban)', tools: r.tools }); }
    catch (e) { AI_STATE.msgs.push({ role: 'assistant', text: '⚠ ' + errMsg(e) }); }
    AI_STATE.busy = false; if (document.body.contains(log)) draw();
  };
  form.onsubmit = e => { e.preventDefault(); const t = form.q.value; form.q.value = ''; send(t); };
  form.q.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } };
  log.onclick = e => { const b = e.target.closest('[data-ai-q]'); if (b) send(b.dataset.aiQ); };
  const clr = $('[data-ai-clear]', root); if (clr) clr.onclick = () => { AI_STATE.msgs = []; draw(); };
  draw();
  if (AI_STATE.pending && st.enabled) { const q = AI_STATE.pending; AI_STATE.pending = null; send(q); }
}

/* ---------- Pengeluaran dari foto struk ---------- */
function pickFile(accept) {
  return new Promise(res => {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = accept; inp.capture = 'environment';
    inp.onchange = () => res(inp.files[0] || null); inp.click();
  });
}
const normName = s => String(s || '').toLowerCase().replace(/\b(pt|cv|tbk|ud|toko)\b\.?/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
/* Ubah hasil baca struk menjadi draf pengeluaran (dipakai juga oleh tes) */
function receiptToExpense(rc, file) {
  const accts = DB.accounts.filter(a => a.active !== false);
  const findAcct = n => n && (accts.find(a => a.name === n) || accts.find(a => a.name.toLowerCase() === String(n).toLowerCase()));
  const fallback = accts.find(a => a.type === 'expense' && /lain/i.test(a.name)) || accts.find(a => a.type === 'expense');
  const vn = normName(rc.vendor);
  const vendor = vn && DB.vendors.find(v => normName(v.name) === vn || (vn.length > 3 && normName(v.name).includes(vn)));
  let lines = (rc.lines || []).filter(l => num(l.amount) !== 0).map(l => { const q = num(l.qty) || 1; return { acct: (findAcct(l.account) || fallback || {}).id || '', itemId: '', desc: String(l.desc || '').slice(0, 200), qty: q, rate: round2(num(l.amount) / q), taxable: false }; });
  if (!lines.length && num(rc.total)) lines = [{ acct: fallback?.id || '', itemId: '', desc: rc.vendor || 'Pembelian', qty: 1, rate: num(rc.total), taxable: false }];
  const sub = round2(sum(lines, l => l.qty * l.rate));
  let taxRate = 0;
  if (num(rc.tax) > 0 && !rc.taxIncluded && sub > 0) { taxRate = round2(num(rc.tax) / sub * 100); lines.forEach(l => l.taxable = true); }
  const method = PAY_METHODS.includes(rc.paymentMethod) ? rc.paymentMethod : (/tunai|cash/i.test(rc.paymentMethod) ? 'Tunai' : '');
  const cash = method === 'Tunai' && (DB.accounts.find(a => a.type === 'bank' && /kas/i.test(a.name)));
  const memo = [rc.vendor && !vendor ? 'Penjual: ' + rc.vendor : '', rc.number ? 'No. nota ' + rc.number : '', rc.notes ? 'Catatan AI: ' + rc.notes : ''].filter(Boolean).join(' · ');
  const doc = { date: /^\d{4}-\d{2}-\d{2}$/.test(rc.date || '') ? rc.date : todayISO(), payeeType: vendor ? 'vendor' : '', payeeId: vendor?.id || '', payAcct: (cash || {}).id || firstBank(), method, memo, lines, taxRate, attachments: file ? [file] : [] };
  const check = round2(sub + sub * taxRate / 100 - num(rc.total));
  return { doc, vendorFound: !!vendor, diff: num(rc.total) ? check : 0 };
}
async function aiReceiptFlow() {
  const st = await aiStatus();
  if (!st.enabled) { toast(st.local ? 'Asisten AI memerlukan mode server' : 'Asisten AI belum diaktifkan di server', 'err'); return; }
  const file = await pickFile('image/*,application/pdf'); if (!file) return;
  let att;
  try { toast('Mengunggah struk…'); att = await uploadFile(file); toast('AI sedang membaca struk…'); }
  catch (e) { toast(errMsg(e), 'err'); return; }
  try {
    const r = await apiFetch('POST', '/ai/receipt', { fileId: att.id });
    const { doc, vendorFound, diff } = receiptToExpense(r.receipt, att);
    openTxn('expense', null, { _doc: doc });
    toast(`Struk terbaca${r.receipt.vendor ? ': ' + r.receipt.vendor : ''}. Periksa kategori${vendorFound ? '' : ' dan penerima'} sebelum menyimpan.` + (Math.abs(diff) > 1 ? ` Selisih total ${money(diff)} dari struk.` : ''));
  } catch (e) { toast(errMsg(e), 'err'); }
}
