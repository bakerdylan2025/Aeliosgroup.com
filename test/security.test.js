const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aelios-'));
process.env.SQLITE_PATH = path.join(dir, 'test.db');
// Test against a copy of the committed database so older schemas are migrated too.
fs.copyFileSync(path.join(__dirname, '../database/aelios_surplus.db'), process.env.SQLITE_PATH);
delete process.env.DATABASE_URL;
process.env.ADMIN_USER = 'tester';
process.env.ADMIN_PASSWORD = 'test-only-password';

const { openDb } = require('../db');
const { createApp } = require('../index');

test('access control and core routes', async (t) => {
  const server = createApp(await openDb()).listen(0);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const auth = { Authorization: 'Basic ' + Buffer.from('tester:test-only-password').toString('base64') };
  const json = { 'Content-Type': 'application/json' };
  const call = (url, opts) => fetch(base + url, opts);
  const post = (url, body, headers = {}) =>
    call(url, { method: 'POST', headers: { ...json, ...headers }, body: JSON.stringify(body) });

  for (const url of ['/api/leads', '/api/leads/1', '/api/dashboard', '/api/inquiries', '/admin.html', '/admin', '/API/LEADS']) {
    assert.strictEqual((await call(url)).status, 401, url);
  }
  for (const url of ['/%61dmin.html', '/private/admin.html', '/AELIOS_EXECUTIVE_REPORT.html']) {
    assert.strictEqual((await call(url)).status, 404, url);
  }
  assert.strictEqual((await post('/api/leads', { case_number: 'x' })).status, 401);
  assert.strictEqual((await post('/api/scrapers/florida', {}, auth)).status, 404);
  assert.strictEqual((await call('/api/inquiries', { method: 'POST', body: new URLSearchParams({ name: 'a' }) })).status, 415);
  assert.strictEqual((await post('/api/inquiries', { name: 'Test', email: 'bad' })).status, 400);
  assert.strictEqual((await post('/api/inquiries', { name: 'Test', email: 't@example.com' })).status, 201);
  assert.strictEqual((await (await call('/api/inquiries', { headers: auth })).json()).length, 1);

  const created = await post('/api/leads', { case_number: 'T-1', amount: 100, owner_name: 'Test Owner' }, auth);
  assert.strictEqual(created.status, 201);
  const { id } = await created.json();
  await call(`/api/leads/${id}`, { method: 'PUT', headers: { ...auth, ...json }, body: '{"status":"Contacted"}' });
  const lead = await (await call(`/api/leads/${id}`, { headers: auth })).json();
  assert.strictEqual(lead.status, 'Contacted');
  assert.strictEqual(lead.owner_name, 'Test Owner');
  assert.strictEqual((await post('/api/heirs', { lead_id: id, name: 'Heir' }, auth)).status, 201);

  delete process.env.ADMIN_PASSWORD;
  assert.strictEqual((await call('/api/leads', { headers: auth })).status, 503);
});
