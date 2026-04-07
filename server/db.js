/* ============================================================
   db.js  —  PostgreSQL connection pool
   Uses the DATABASE_URL env var (Railway / Supabase standard).
   ============================================================ */
'use strict';

const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  // Railway & Supabase use SSL by default
  ssl: process.env.DATABASE_URL && process.env.DATABASE_URL.includes('railway')
    ? { rejectUnauthorized: false }
    : process.env.PG_SSL === 'true'
      ? { rejectUnauthorized: false }
      : false,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
});

pool.on('error', (err) => {
  console.error('[DB] Unexpected pool error:', err.message);
});

/**
 * Run a parameterised query.
 * @param {string} text   SQL string with $1, $2 … placeholders
 * @param {any[]}  params Array of values
 */
async function query(text, params) {
  const start = Date.now();
  try {
    const res = await pool.query(text, params);
    const dur = Date.now() - start;
    if (dur > 500) console.warn(`[DB] Slow query (${dur}ms):`, text.slice(0, 80));
    return res;
  } catch (err) {
    console.error('[DB] Query error:', err.message, '\nSQL:', text.slice(0, 200));
    throw err;
  }
}

/**
 * Run schema.sql migration on startup.
 * Idempotent — uses IF NOT EXISTS everywhere.
 */
async function migrate() {
  const fs = require('fs');
  const path = require('path');
  const schemaPath = path.join(__dirname, '..', 'schema.sql');
  if (!fs.existsSync(schemaPath)) {
    console.warn('[DB] schema.sql not found, skipping migration.');
    return;
  }
  const sql = fs.readFileSync(schemaPath, 'utf8');
  await pool.query(sql);
  console.log('[DB] Migration complete.');
}

module.exports = { query, migrate, pool };
