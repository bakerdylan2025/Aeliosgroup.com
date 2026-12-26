const express = require('express');
const crypto = require('crypto');
const path = require('path');
const { openDb } = require('./db');

const LEAD_FIELDS = [
  'case_number', 'county', 'amount', 'status', 'owner_name', 'owner_address', 'owner_phone',
  'owner_email', 'social_links', 'outreach_status', 'last_contact_date', 'expected_payment_date',
  'claim_filed_date', 'county_approval_date', 'alert_level', 'alert_message',
];

// Fixed-window limiter, per client IP, held in memory.
function limiter(max, windowMs) {
  const hits = new Map();
  setInterval(() => hits.clear(), windowMs).unref();
  return {
    blocked: (req) => (hits.get(req.ip) || 0) >= max,
    hit: (req) => hits.set(req.ip, (hits.get(req.ip) || 0) + 1),
  };
}

const digest = (s) => crypto.createHash('sha256').update(s).digest();

function createApp(db) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // Render puts one proxy in front of the app
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
    });
    next();
  });
  app.use(express.json({ limit: '20kb' }));

  // Writes must be JSON, so another website cannot submit them with a plain form.
  app.use('/api', (req, res, next) => {
    if (['POST', 'PUT'].includes(req.method) && !req.is('application/json')) {
      return res.status(415).json({ error: 'JSON required' });
    }
    next();
  });

  // ---- Public ----
  const inquiryLimit = limiter(5, 60 * 60 * 1000);
  app.post('/api/inquiries', async (req, res) => {
    if (inquiryLimit.blocked(req)) return res.status(429).json({ error: 'Too many requests' });
    const clean = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
    const name = clean(req.body?.name, 200);
    const email = clean(req.body?.email, 200);
    const property = clean(req.body?.property_address, 500);
    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Name and a valid email are required' });
    }
    inquiryLimit.hit(req);
    await db.run('INSERT INTO inquiries (name, email, property_address) VALUES (?, ?, ?)', [name, email, property]);
    res.status(201).json({ ok: true });
  });

  app.use(express.static(path.join(__dirname, 'public')));

  // ---- Everything below needs the admin login ----
  const loginLimit = limiter(10, 15 * 60 * 1000);
  function requireAdmin(req, res, next) {
    const { ADMIN_USER, ADMIN_PASSWORD } = process.env;
    if (!ADMIN_USER || !ADMIN_PASSWORD) {
      return res.status(503).send('Admin is disabled: set ADMIN_USER and ADMIN_PASSWORD.');
    }
    if (loginLimit.blocked(req)) return res.status(429).send('Too many failed logins. Try later.');
    const [scheme, encoded] = (req.headers.authorization || '').split(' ');
    if (scheme === 'Basic' && encoded) {
      const given = Buffer.from(encoded, 'base64').toString();
      if (crypto.timingSafeEqual(digest(given), digest(`${ADMIN_USER}:${ADMIN_PASSWORD}`))) return next();
      loginLimit.hit(req);
    }
    res.set('WWW-Authenticate', 'Basic realm="Aelios Admin"').status(401).send('Login required');
  }

  app.get(['/admin', '/admin.html'], requireAdmin, (req, res) =>
    res.sendFile(path.join(__dirname, 'private/admin.html')));

  const api = express.Router();
  api.use(requireAdmin);

  api.get('/dashboard', async (req, res) => {
    const totals = await db.get('SELECT COUNT(*) AS n, SUM(amount) AS total FROM leads');
    res.json({ total_leads: Number(totals.n), total_surplus: Number(totals.total || 0) });
  });

  api.get('/inquiries', async (req, res) =>
    res.json(await db.all('SELECT * FROM inquiries ORDER BY id DESC')));

  api.get('/leads', async (req, res) =>
    res.json(await db.all('SELECT * FROM leads ORDER BY amount DESC')));

  api.get('/leads/:id', async (req, res) => {
    const id = Number(req.params.id);
    const lead = Number.isInteger(id) && (await db.get('SELECT * FROM leads WHERE id = ?', [id]));
    if (!lead) return res.status(404).json({ error: 'Lead not found' });
    lead.heirs = await db.all('SELECT * FROM heirs WHERE lead_id = ?', [id]);
    res.json(lead);
  });

  api.post('/leads', async (req, res) => {
    const fields = LEAD_FIELDS.filter((f) => req.body?.[f] !== undefined);
    if (!fields.includes('case_number')) return res.status(400).json({ error: 'case_number is required' });
    const row = await db.get(
      `INSERT INTO leads (${fields.join(', ')}) VALUES (${fields.map(() => '?').join(', ')}) RETURNING id`,
      fields.map((f) => req.body[f]));
    res.status(201).json({ id: row.id });
  });

  // Updates only the fields you send; the rest are left alone.
  api.put('/leads/:id', async (req, res) => {
    const id = Number(req.params.id);
    const fields = LEAD_FIELDS.filter((f) => req.body?.[f] !== undefined);
    if (!Number.isInteger(id) || !fields.length) return res.status(400).json({ error: 'Nothing to update' });
    const row = await db.get(
      `UPDATE leads SET ${fields.map((f) => `${f} = ?`).join(', ')} WHERE id = ? RETURNING id`,
      [...fields.map((f) => req.body[f]), id]);
    if (!row) return res.status(404).json({ error: 'Lead not found' });
    res.json({ ok: true });
  });

  api.post('/heirs', async (req, res) => {
    const { lead_id, name, phone, email, address, notes } = req.body || {};
    if (!Number.isInteger(lead_id) || !name) return res.status(400).json({ error: 'lead_id and name are required' });
    const row = await db.get(
      'INSERT INTO heirs (lead_id, name, phone, email, address, notes) VALUES (?, ?, ?, ?, ?, ?) RETURNING id',
      [lead_id, name, phone, email, address, notes]);
    res.status(201).json({ id: row.id });
  });

  app.use('/api', api);

  // Never send database or stack details to the client.
  app.use((err, req, res, next) => {
    console.error(err);
    res.status(err.status || 500).json({ error: 'Request failed' });
  });

  return app;
}

async function main() {
  if (process.env.NODE_ENV === 'production' && !process.env.DATABASE_URL) {
    console.warn('WARNING: no DATABASE_URL. Data in SQLite is lost when the host redeploys.');
  }
  const app = createApp(await openDb());
  const port = process.env.PORT || 3001;
  app.listen(port, () => console.log(`Server running on port ${port}`));
}

if (require.main === module) main();

module.exports = { createApp };
