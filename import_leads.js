const { Client } = require('pg');
const fs = require('fs');

async function importLeads() {
  const client = new Client({
    host: '172.25.32.1',
    port: 5432,
    database: 'aelios_surplus_funds',
    user: 'aelios_user',
    password: '1077',
  });

  try {
    await client.connect();
    console.log('Connected to PostgreSQL database.');

    // Read the generated data
    const data = fs.readFileSync('../unclaimed_funds_data.json', 'utf8');
    const leads = JSON.parse(data);

    console.log(`Importing ${leads.length} leads...`);

    for (const lead of leads) {
      const query = `
        INSERT INTO leads (case_number, county, amount, status, owner_name, owner_address, date_added)
        VALUES ($1, $2, $3, $4, $5, $6, NOW())
      `;
      // Assuming propertyId is the case_number and address has county
      const values = [
        lead.propertyId,
        'CA', // Assuming all are from California for now
        lead.amount,
        'New',
        lead.name,
        lead.address
      ];
      await client.query(query, values);
    }

    console.log('Successfully imported all leads.');

  } catch (err) {
    console.error('Error importing leads:', err.message);
  } finally {
    await client.end();
    console.log('PostgreSQL client disconnected.');
  }
}

importLeads();
