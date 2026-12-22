'use strict';
/* Semua skrip halaman berbagi satu ruang nama global: deklarasi tingkat atas dengan nama sama di dua berkas
   saling menimpa diam-diam di peramban (fungsi) atau gagal dimuat (const/let). Begitu pula rute ganda. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const scripts = [...fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').matchAll(/<script src="([^"]+\.js)"/g)].map(m => m[1]).filter(s => s.startsWith('js/'));

test('tidak ada deklarasi global ganda antar-skrip', () => {
  const seen = new Map(), dup = [];
  for (const f of scripts) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    for (const m of src.matchAll(/^(?:const|let|var|function|async function|class)\s+([A-Za-z_$][\w$]*)/gm)) {
      const n = m[1];
      if (seen.has(n) && seen.get(n) !== f) dup.push(`${n}: ${seen.get(n)} & ${f}`); else seen.set(n, f);
    }
  }
  assert.deepEqual(dup, []);
});

test('tidak ada rute ganda', () => {
  const R = [...fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8').matchAll(/^route\('([^']+)'/gm)].map(m => m[1]);
  assert.deepEqual(R.filter((r, i) => R.indexOf(r) !== i), []);
});
