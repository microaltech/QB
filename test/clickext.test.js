'use strict';
/* Setiap selektor handler klik global (CLICK_EXT) hanya boleh didaftarkan oleh satu berkas: selektor kembar
   membuat tombol satu modul menjalankan handler modul lain. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');

test('selektor CLICK_EXT tidak dipakai lebih dari satu berkas', () => {
  const dir = path.join(__dirname, '..', 'js'), files = [];
  const walk = d => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (f.endsWith('.js')) files.push(p); } };
  walk(dir);
  const owner = {}, dup = [];
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8'), seen = new Set();
    for (const m of src.matchAll(/^\s*(?:CLICK_EXT\.push\(\s*)?\[\s*['`]\[(data-[\w-]+)(?:[\^$*]?=[^\]]*)?\]['`]\s*,\s*\(/gm)) seen.add(m[1]);
    for (const s of seen) { if (owner[s] && owner[s] !== f) dup.push(`${s}: ${path.basename(owner[s])} & ${path.basename(f)}`); else owner[s] = f; }
  }
  assert.ok(Object.keys(owner).length > 100, 'parser tidak menemukan handler');
  assert.deepEqual(dup, []);
});
