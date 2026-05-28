const express = require('express');
const cors = require('cors');
const sqlite3 = require('sqlite3').verbose();
const { Client, Pool } = require('pg');
const { exec } = require('child_process');
const path = require('path');
const { promisify } = require('util');

const execAsync = promisify(exec);

const app = express();
const port = process.env.PORT || 3001;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Database setup - use PostgreSQL in production, SQLite in development
let db;
let dbAll, dbGet, dbRun;
const isProduction = process.env.NODE_ENV === 'production' || process.env.DATABASE_URL;

if (isProduction && process.env.DATABASE_URL) {
  // PostgreSQL for production
  console.log('Using PostgreSQL database');
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_URL.includes('render.com') ? { rejectUnauthorized: false } : undefined
  });

  // Promisified PostgreSQL query functions
  dbAll = async (query, params = []) => {
    let paramIndex = 1;
    const parameterized = query.replace(/\?/g, () => `$${paramIndex++}`);
    const result = await pool.query(parameterized, params);
    return result.rows;
  };

  dbGet = async (query, params = []) => {
    let paramIndex = 1;
    const parameterized = query.replace(/\?/g, () => `$${paramIndex++}`);
    const result = await pool.query(parameterized, params);
    return result.rows[0];
  };

  dbRun = async (query, params = []) => {
    let paramIndex = 1;
    const parameterized = query.replace(/\?/g, () => `$${paramIndex++}`);
    // For INSERT statements with RETURNING, add RETURNING id
    let finalQuery = parameterized;
    if (parameterized.trim().toUpperCase().startsWith('INSERT')) {
      finalQuery = parameterized + ' RETURNING id';
    }
    const result = await pool.query(finalQuery, params);
    return { lastID: result.rows[0]?.id, changes: result.rowCount };
  };

  // Initialize PostgreSQL database
  (async () => {
    try {
      await pool.query(`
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

      await pool.query(`
        CREATE TABLE IF NOT EXISTS heirs (
          id SERIAL PRIMARY KEY,
          lead_id INTEGER,
          name VARCHAR(255),
          phone VARCHAR(255),
          email VARCHAR(255),
          address TEXT,
          notes TEXT,
          FOREIGN KEY (lead_id) REFERENCES leads (id) ON DELETE CASCADE
        )
      `);

      console.log('PostgreSQL tables initialized');
    } catch (err) {
      console.error('Error initializing PostgreSQL:', err);
    }
  })();

} else {
  // SQLite for local development
  console.log('Using SQLite database');
  const dbPath = path.join(__dirname, 'database/aelios_surplus.db');
  db = new sqlite3.Database(dbPath, (err) => {
    if (err) {
      console.error('Error connecting to SQLite database:', err.message);
    } else {
      console.log('Connected to SQLite database:', dbPath);
    }
  });

  // Promisify database methods for SQLite
  dbAll = promisify(db.all.bind(db));
  dbGet = promisify(db.get.bind(db));
  dbRun = promisify(db.run.bind(db));
}

// Root endpoint
app.get('/', (req, res) => {
  const dbType = isProduction && process.env.DATABASE_URL ? 'PostgreSQL' : 'SQLite';
  res.send(`Aelios Surplus Funds Backend - Connected to ${dbType}`);
});

// API endpoint to get dashboard data
app.get('/api/dashboard', async (req, res) => {
  try {
    const data = {};

    const totalLeadsResult = await dbGet("SELECT COUNT(*) as total_leads FROM leads");
    data.total_leads = totalLeadsResult.total_leads;

    const totalSurplusResult = await dbGet("SELECT SUM(amount) as total_surplus FROM leads");
    data.total_surplus = totalSurplusResult.total_surplus || 0;

    const statusCountsResult = await dbAll("SELECT status, COUNT(*) as count FROM leads GROUP BY status");
    data.status_counts = statusCountsResult;

    const alertCountsResult = await dbAll("SELECT alert_level, COUNT(*) as count FROM leads WHERE alert_level IS NOT NULL GROUP BY alert_level");
    data.alert_counts = alertCountsResult;

    res.json(data);
  } catch (err) {
    console.error('Error fetching dashboard data:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// API endpoint to get all leads
app.get('/api/leads', async (req, res) => {
  try {
    const sql = "SELECT * FROM leads ORDER BY amount DESC";
    const results = await dbAll(sql);
    res.json(results);
  } catch (err) {
    console.error('Error fetching leads:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// API endpoint to get a single lead by ID
app.get('/api/leads/:id', async (req, res) => {
  try {
    const lead = await dbGet("SELECT * FROM leads WHERE id = ?", [req.params.id]);

    if (lead) {
      const heirs = await dbAll("SELECT * FROM heirs WHERE lead_id = ?", [req.params.id]);
      lead.heirs = heirs;
      res.json(lead);
    } else {
      res.status(404).json({ message: 'Lead not found' });
    }
  } catch (err) {
    console.error('Error fetching lead:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// API endpoint to get payment information
app.get('/api/payments', async (req, res) => {
  try {
    const sql = `
      SELECT id, case_number, amount, status, expected_payment_date,
             claim_filed_date, county_approval_date
      FROM leads
      WHERE status IN ('Payment Pending', 'Paid', 'Claim Filed')
      ORDER BY expected_payment_date DESC
    `;
    const results = await dbAll(sql);
    res.json(results);
  } catch (err) {
    console.error('Error fetching payments:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// API endpoint to add a new lead
app.post('/api/leads', async (req, res) => {
  try {
    const { case_number, county, amount, status, owner_name, owner_address, owner_phone, owner_email, social_links } = req.body;

    const sql = `
      INSERT INTO leads (case_number, county, amount, status, owner_name, owner_address, owner_phone, owner_email, social_links, date_added)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    `;

    const result = await dbRun(sql, [case_number, county, amount, status || 'New', owner_name, owner_address, owner_phone, owner_email, social_links]);
    res.json({ id: result.lastID, message: 'Lead added successfully' });
  } catch (err) {
    console.error('Error adding lead:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// API endpoint to update a lead
app.put('/api/leads/:id', async (req, res) => {
  try {
    const { status, expected_payment_date, claim_filed_date, county_approval_date, alert_level, alert_message, owner_phone, owner_email, social_links, outreach_status } = req.body;

    const sql = `
      UPDATE leads
      SET status = ?, expected_payment_date = ?, claim_filed_date = ?,
          county_approval_date = ?, alert_level = ?, alert_message = ?,
          owner_phone = ?, owner_email = ?, social_links = ?, outreach_status = ?
      WHERE id = ?
    `;

    await dbRun(sql, [status, expected_payment_date, claim_filed_date, county_approval_date, alert_level, alert_message, owner_phone, owner_email, social_links, outreach_status, req.params.id]);
    res.json({ message: 'Lead updated successfully' });
  } catch (err) {
    console.error('Error updating lead:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// API endpoint to enrich a lead via skip trace
app.post('/api/leads/:id/enrich', async (req, res) => {
  try {
    const lead = await dbGet("SELECT * FROM leads WHERE id = ?", [req.params.id]);
    
    if (!lead) {
      return res.status(404).json({ error: "Lead not found" });
    }

    const skipTracePath = path.join(__dirname, 'scrapers/skip_trace.py');
    const command = `python3 "${skipTracePath}" --name "${lead.owner_name}" --address "${lead.owner_address || ''}"`;

    const { stdout, stderr } = await execAsync(command);
    const enrichedData = JSON.parse(stdout);

    if (enrichedData.success) {
      const sql = `
        UPDATE leads
        SET owner_phone = ?, owner_email = ?, social_links = ?, outreach_status = 'Enriched'
        WHERE id = ?
      `;
      await dbRun(sql, [enrichedData.phone, enrichedData.email, enrichedData.social, req.params.id]);
      res.json({ success: true, data: enrichedData });
    } else {
      res.status(500).json({ error: "Enrichment failed", details: stderr });
    }
  } catch (err) {
    console.error('Error enriching lead:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// API endpoint to trigger outreach
app.post('/api/leads/:id/outreach', async (req, res) => {
  try {
    const { method } = req.body;
    const lead = await dbGet("SELECT * FROM leads WHERE id = ?", [req.params.id]);
    
    if (!lead) return res.status(404).json({ error: "Lead not found" });
    
    const contact = method === 'sms' ? lead.owner_phone : lead.owner_email;
    if (!contact) return res.status(400).json({ error: `Missing ${method} contact info. Run Skip Trace first.` });

    const outreachPath = path.join(__dirname, 'scrapers/outreach.py');
    const command = `python3 "${outreachPath}" --method "${method}" --name "${lead.owner_name}" --contact "${contact}" --case "${lead.case_number}" --amount "${lead.amount}"`;

    const { stdout } = await execAsync(command);
    const result = JSON.parse(stdout);

    if (result.success) {
      await dbRun("UPDATE leads SET outreach_status = ?, last_contact_date = datetime('now') WHERE id = ?", [`Contacted (${method.toUpperCase()})`, req.params.id]);
      res.json(result);
    } else {
      res.status(500).json({ error: "Outreach failed" });
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// API endpoint to add an heir
app.post('/api/heirs', async (req, res) => {
  try {
    const { lead_id, name, phone, email, address, notes } = req.body;

    const sql = `
      INSERT INTO heirs (lead_id, name, phone, email, address, notes)
      VALUES (?, ?, ?, ?, ?, ?)
    `;

    const result = await dbRun(sql, [lead_id, name, phone, email, address, notes]);
    res.json({ id: result.lastID, message: 'Heir added successfully' });
  } catch (err) {
    console.error('Error adding heir:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// API endpoint to run Florida scraper
app.post('/api/scrapers/florida', async (req, res) => {
  try {
    const { county } = req.body;
    const scraperPath = path.join(__dirname, 'scrapers/florida_counties.py');

    const command = county
      ? `python3 "${scraperPath}" --county "${county}"`
      : `python3 "${scraperPath}"`;

    const { stdout, stderr } = await execAsync(command);

    res.json({
      success: true,
      output: stdout,
      error: stderr || null
    });
  } catch (err) {
    console.error('Error running Florida scraper:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// API endpoint to run Texas scraper
app.post('/api/scrapers/texas', async (req, res) => {
  try {
    const { county } = req.body;
    const scraperPath = path.join(__dirname, 'scrapers/texas_counties.py');

    const command = county
      ? `python3 "${scraperPath}" --county "${county}"`
      : `python3 "${scraperPath}"`;

    const { stdout, stderr } = await execAsync(command);

    res.json({
      success: true,
      output: stdout,
      error: stderr || null
    });
  } catch (err) {
    console.error('Error running Texas scraper:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// API endpoint to generate email template
app.post('/api/templates/email', async (req, res) => {
  try {
    const { heir_name, case_number, county, amount } = req.body;
    const templatePath = path.join(__dirname, 'templates/template_filler.py');

    const command = `python3 "${templatePath}" --type email --heir_name "${heir_name}" --case_number "${case_number}" --county "${county}" --amount "${amount}"`;

    const { stdout, stderr } = await execAsync(command);

    res.json({
      success: true,
      email: stdout,
      error: stderr || null
    });
  } catch (err) {
    console.error('Error generating email:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// API endpoint to generate letter template
app.post('/api/templates/letter', async (req, res) => {
  try {
    const { heir_name, case_number, county, amount, heir_address } = req.body;
    const templatePath = path.join(__dirname, 'templates/template_filler.py');

    const command = `python3 "${templatePath}" --type letter --heir_name "${heir_name}" --case_number "${case_number}" --county "${county}" --amount "${amount}" --heir_address "${heir_address}"`;

    const { stdout, stderr } = await execAsync(command);

    res.json({
      success: true,
      letter: stdout,
      error: stderr || null
    });
  } catch (err) {
    console.error('Error generating letter:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.listen(port, () => {
  console.log(`Server running at http://localhost:${port}`);
});

// Graceful shutdown
process.on('SIGINT', () => {
  if (db && db.close) {
    db.close((err) => {
      if (err) {
        console.error('Error closing database:', err.message);
      } else {
        console.log('Database connection closed.');
      }
      process.exit(0);
    });
  } else {
    process.exit(0);
  }
});
