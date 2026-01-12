
const { Client } = require('pg');

async function initializeDatabase() {
  // Use DATABASE_URL from environment (provided by Render)
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_URL && process.env.DATABASE_URL.includes('render.com') ? { rejectUnauthorized: false } : undefined
  });

  try {
    await client.connect();
    console.log('Connected to PostgreSQL database.');

    // Create leads table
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
        owner_address TEXT
      )
    `);
    console.log("Leads table created or already exists.");

    // Insert sample data into leads (only if table is empty)
    const { rowCount: leadsCount } = await client.query('SELECT 1 FROM leads LIMIT 1');
    if (leadsCount === 0) {
      await client.query(`
        INSERT INTO leads (case_number, county, amount, status, owner_name, owner_address, alert_level, alert_message, expected_payment_date)
        VALUES
        ($1, $2, $3, $4, $5, $6, $7, $8, $9),
        ($10, $11, $12, $13, $14, $15, $16, $17, $18),
        ($19, $20, $21, $22, $23, $24, $25, $26, $27),
        ($28, $29, $30, $31, $32, $33, $34, $35, $36)
      `, [
        '2023-12345', 'Miami-Dade', 25000.00, 'Claim Filed', 'John Doe', '123 Main St, Miami, FL', 'HIGH', 'Payment due this week - Case #123', '2026-01-10',
        '2023-54321', 'Broward', 15000.00, 'Payment Pending', 'Jane Smith', '456 Oak Ave, Fort Lauderdale, FL', 'MEDIUM', 'Follow up with heir - Case #456', '2026-02-15',
        '2024-11111', 'Palm Beach', 75000.00, 'New', 'Peter Jones', '789 Pine Ln, West Palm Beach, FL', 'LOW', 'New lead ready to research - Case #789', null,
        '2024-22222', 'Harris', 8500.00, 'Contacted', 'Mary Miller', '101 Maple Dr, Houston, TX', null, null, null
      ]);
      console.log("Sample leads inserted.");
    } else {
      console.log("Leads table already contains data, skipping sample insertion.");
    }

    // Create heirs table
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
    console.log("Heirs table created or already exists.");

    // Insert sample data into heirs (only if table is empty)
    const { rowCount: heirsCount } = await client.query('SELECT 1 FROM heirs LIMIT 1');
    if (heirsCount === 0) {
        // Need to get the IDs of the leads we just inserted for foreign key
        const { rows: leadRows } = await client.query('SELECT id FROM leads WHERE case_number IN ($1, $2)', ['2023-12345', '2023-54321']);
        const johnDoeLeadId = leadRows.find(row => row.id)?.id;
        const janeSmithLeadId = leadRows.find(row => row.id)?.id;

        if (johnDoeLeadId && janeSmithLeadId) {
            await client.query(`
                INSERT INTO heirs (lead_id, name, contact_info, relationship)
                VALUES
                ($1, $2, $3, $4),
                ($5, $6, $7, $8)
            `, [
                johnDoeLeadId, 'John Doe Jr.', 'john.jr@example.com', 'Son',
                janeSmithLeadId, 'Sarah Smith', 'sarah.smith@example.com', 'Daughter'
            ]);
            console.log("Sample heirs inserted.");
        } else {
            console.warn("Could not find lead IDs for sample heirs insertion. Skipping.");
        }
    } else {
      console.log("Heirs table already contains data, skipping sample insertion.");
    }

  } catch (err) {
    console.error('Database initialization error:', err.message);
  } finally {
    await client.end();
    console.log('PostgreSQL client disconnected.');
  }
}

initializeDatabase();
