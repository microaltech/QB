'use strict';
/* Lapisan database (SQLite bawaan Node: node:sqlite) */
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

const COLLECTIONS = ['accounts', 'customers', 'vendors', 'items', 'invoices', 'salesReceipts', 'payments', 'bills', 'billPayments', 'expenses', 'deposits', 'transfers', 'journals', 'reconciliations', 'bankLines', 'bankRules'];
/* Koleksi yang nomornya harus unik dalam satu perusahaan (tagihan memakai nomor dari pemasok) */
const UNIQUE_NUMBER = new Set(['invoices', 'salesReceipts', 'payments', 'billPayments', 'expenses', 'deposits', 'transfers', 'journals']);

function open(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS companies (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, settings TEXT NOT NULL DEFAULT '{}',
      rev INTEGER NOT NULL DEFAULT 0, epoch INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL, pass_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin','standard','viewer')), active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL, last_login TEXT
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS records (
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE, coll TEXT NOT NULL, id TEXT NOT NULL,
      data TEXT NOT NULL, rev INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL, updated_by TEXT,
      PRIMARY KEY (company_id, coll, id)
    );
    CREATE INDEX IF NOT EXISTS records_rev ON records(company_id, rev);
    CREATE TABLE IF NOT EXISTS audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT, company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      user_id TEXT, user_name TEXT, at TEXT NOT NULL, action TEXT NOT NULL, coll TEXT, rec_id TEXT, summary TEXT
    );
    CREATE INDEX IF NOT EXISTS audit_company ON audit(company_id, id);
  `);
  return db;
}

/* Jalankan fn di dalam transaksi */
function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { try { db.exec('ROLLBACK'); } catch (_) { /* abaikan */ } throw e; }
}

module.exports = { open, tx, COLLECTIONS, UNIQUE_NUMBER };
