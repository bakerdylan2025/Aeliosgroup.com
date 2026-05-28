
const { Client } = require('pg');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const { promisify } = require('util');

const isProduction = process.env.DATABASE_URL;

async function initializeDatabase() {
  if (isProduction) {
    // PostgreSQL Initialization
    const client = new Client({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.DATABASE_URL.includes('render.com') ? { rejectUnauthorized: false } : undefined
    });

    try {
      await client.connect();
      console.log('Connected to PostgreSQL database.');

      await client.query(`
        CREATE TABLE IF NOT EXISTS leads (
          id SERIAL PRIMARY KEY,
          case_number VARCHAR(255),
          county VARCHAR(255),
          amount NUMERIC(10, 2),
          status VARCHAR(255) DEFAULT 'New',
          date_added TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          expected_payment_date DATE,
          claim_filed_date DATE,
          county_approval_date DATE,
          alert_level VARCHAR(255),
          alert_message TEXT,
          owner_name VARCHAR(255),
          owner_address TEXT,
          owner_phone VARCHAR(50),
          owner_email VARCHAR(255),
          social_links TEXT,
          outreach_status VARCHAR(50) DEFAULT 'Pending',
          last_contact_date TIMESTAMP
        )
      `);

      await client.query(`
        CREATE TABLE IF NOT EXISTS heirs (
          id SERIAL PRIMARY KEY,
          lead_id INTEGER,
          name VARCHAR(255),
          contact_info TEXT,
          relationship VARCHAR(255),
          FOREIGN KEY (lead_id) REFERENCES leads (id) ON DELETE CASCADE
        )
      `);

      console.log('PostgreSQL tables initialized');
    } catch (err) {
      console.error('Error initializing PostgreSQL:', err.message);
    } finally {
      await client.end();
    }
  } else {
    // SQLite Initialization
    const dbPath = path.join(__dirname, 'database/aelios_surplus.db');
    const db = new sqlite3.Database(dbPath);
    
    const dbRun = promisify(db.run.bind(db));
    const dbGet = promisify(db.get.bind(db));

    try {
      console.log('Initializing SQLite database at:', dbPath);
      
      await dbRun(`
        CREATE TABLE IF NOT EXISTS leads (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          case_number TEXT,
          county TEXT,
          amount REAL,
          status TEXT DEFAULT 'New',
          date_added DATETIME DEFAULT CURRENT_TIMESTAMP,
          expected_payment_date DATE,
          claim_filed_date DATE,
          county_approval_date DATE,
          alert_level TEXT,
          alert_message TEXT,
          owner_name TEXT,
          owner_address TEXT
        )
      `);

      await dbRun(`
        CREATE TABLE IF NOT EXISTS heirs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          lead_id INTEGER,
          name TEXT,
          contact_info TEXT,
          relationship TEXT,
          FOREIGN KEY (lead_id) REFERENCES leads (id) ON DELETE CASCADE
        )
      `);

      // Sample Data
      const row = await dbGet("SELECT COUNT(*) as count FROM leads");
      if (row.count === 0) {
        await dbRun(`
          INSERT INTO leads (case_number, county, amount, status, owner_name, owner_address, alert_level, alert_message)
          VALUES ('2023-12345', 'Miami-Dade', 25000.00, 'Claim Filed', 'John Doe', '123 Main St, Miami, FL', 'HIGH', 'Payment due this week')
        `);
        console.log('Sample data inserted into SQLite');
      }

      console.log('SQLite tables initialized');
    } catch (err) {
      console.error('Error initializing SQLite:', err.message);
    } finally {
      db.close();
    }
  }
}

initializeDatabase();
