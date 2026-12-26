// One schema for both SQLite (local) and PostgreSQL (when DATABASE_URL is set).
const path = require('path');

const LEAD_EXTRA = {
  owner_phone: 'TEXT', owner_email: 'TEXT', social_links: 'TEXT',
  outreach_status: "TEXT DEFAULT 'Pending'", last_contact_date: 'TIMESTAMP',
};
const HEIR_EXTRA = { phone: 'TEXT', email: 'TEXT', address: 'TEXT', notes: 'TEXT' };

async function openDb() {
  const pg = Boolean(process.env.DATABASE_URL);
  let all, run;

  if (pg) {
    const { Pool } = require('pg');
    const url = process.env.DATABASE_URL;
    const pool = new Pool({
      connectionString: url,
      ssl: url.includes('render.com') ? { rejectUnauthorized: false } : undefined,
    });
    const numbered = (sql) => { let i = 0; return sql.replace(/\?/g, () => `$${++i}`); };
    all = async (sql, params = []) => (await pool.query(numbered(sql), params)).rows;
    run = all;
  } else {
    const sqlite3 = require('sqlite3');
    const file = process.env.SQLITE_PATH || path.join(__dirname, 'database/aelios_surplus.db');
    const db = new sqlite3.Database(file);
    const call = (sql, params) => new Promise((resolve, reject) =>
      db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows))));
    all = (sql, params = []) => call(sql, params);
    run = all;
  }

  const id = pg ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  await run(`CREATE TABLE IF NOT EXISTS leads (
    id ${id}, case_number TEXT, county TEXT, amount NUMERIC(12,2), status TEXT DEFAULT 'New',
    date_added TIMESTAMP DEFAULT CURRENT_TIMESTAMP, expected_payment_date DATE,
    claim_filed_date DATE, county_approval_date DATE, alert_level TEXT, alert_message TEXT,
    owner_name TEXT, owner_address TEXT)`);
  await run(`CREATE TABLE IF NOT EXISTS heirs (
    id ${id}, lead_id INTEGER REFERENCES leads(id) ON DELETE CASCADE, name TEXT)`);
  await run(`CREATE TABLE IF NOT EXISTS inquiries (
    id ${id}, name TEXT NOT NULL, email TEXT NOT NULL, property_address TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);

  // Add any columns that older databases are missing.
  for (const [table, columns] of [['leads', LEAD_EXTRA], ['heirs', HEIR_EXTRA]]) {
    const have = pg
      ? await all('SELECT column_name AS name FROM information_schema.columns WHERE table_name = ?', [table])
      : await all(`PRAGMA table_info(${table})`);
    const names = new Set(have.map((c) => c.name));
    for (const [col, type] of Object.entries(columns)) {
      if (!names.has(col)) await run(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
    }
  }

  return { all, run, get: async (sql, params) => (await all(sql, params))[0] };
}

module.exports = { openDb };
