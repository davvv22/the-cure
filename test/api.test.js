import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, resetDb, sql } from './harness.js';

let s, n = 0;
before(async () => { resetDb(); s = await start(); });
after(() => s.close());

const API = () => ({ Authorization: `Bearer ${process.env.API_KEY}` });
const ADMIN = () => ({ Authorization: `Bearer ${process.env.ADMIN_TOKEN}` });
async function call(method, path, { headers = {}, body, ip } = {}) {
  const res = await fetch(s.base + path, {
    method, body: typeof body === 'object' ? JSON.stringify(body) : body,
    // a fresh IP per call keeps rate limits out of unrelated tests
    headers: { 'x-forwarded-for': ip || `10.0.${n >> 8}.${n++ & 255}`, ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
  });
  return { status: res.status, headers: res.headers, body: await res.json() };
}
const order = (ref, extra = {}) => ({ amount: 50000, description: 'd', external_reference: ref, customer_name: 'Sample', customer_email: 's@example.com', ...extra });
const make = async (ref) => (await call('POST', '/api/invoices', { headers: API(), body: order(ref) })).body.data;
const simulate = (id) => call('POST', '/api/admin/simulate-paid', { headers: ADMIN(), body: { invoice_id: id } });

test('health reports connected database', async () => {
  const r = await call('GET', '/api/health');
  assert.equal(r.status, 200);
  assert.equal(r.body.database, 'connected');
});

test('API key and admin token are separate', async () => {
  assert.equal((await call('POST', '/api/invoices', { body: order('A0') })).status, 401);
  assert.equal((await call('GET', '/api/transactions', { headers: { Authorization: 'Bearer wrong' } })).status, 401);
  assert.equal((await call('GET', '/api/admin/overview', { headers: API() })).status, 401);
  assert.equal((await call('GET', '/api/invoices', { headers: API() })).status, 401);
  assert.equal((await call('GET', '/api/admin/overview', { headers: ADMIN() })).status, 200);
});

test('create and retrieve an invoice', async () => {
  const inv = await make('A1');
  assert.equal(inv.status, 'PENDING');
  assert.equal(inv.currency, 'IDR');
  const got = await call('GET', `/api/invoices/${inv.id}`, { headers: API() });
  assert.equal(got.body.data.invoice_number, inv.invoice_number);
  assert.equal((await call('GET', `/api/invoices/${inv.id}`)).status, 401);
  assert.equal((await call('GET', '/api/invoices/nope', { headers: API() })).status, 404);
});

test('invalid requests are rejected', async () => {
  for (const amount of [0, -1, 1.5, '50000', 2e9, null]) {
    assert.equal((await call('POST', '/api/invoices', { headers: API(), body: order('BAD', { amount }) })).status, 400, `amount ${amount}`);
  }
  assert.equal((await call('POST', '/api/invoices', { headers: API(), body: order('BAD', { customer_email: 'x' }) })).status, 400);
  assert.equal((await call('POST', '/api/invoices', { headers: API(), body: '{' })).status, 400);
  assert.equal((await call('POST', '/api/invoices', { headers: { ...API(), 'Content-Type': 'text/plain' }, body: '{}' })).status, 415);
  assert.equal((await call('POST', '/api/invoices', { headers: API(), body: order('BAD', { description: 'x'.repeat(11000) }) })).status, 413);
  assert.equal((await call('PUT', '/api/invoices', { headers: API() })).status, 405);
  assert.equal((await call('GET', '/api/transactions?page=0', { headers: API() })).status, 400);
  assert.equal(sql("select count(*) from invoices where external_reference='BAD'"), '0');
});

test('duplicate reference', async () => {
  await make('DUP');
  const r = await call('POST', '/api/invoices', { headers: API(), body: order('DUP') });
  assert.equal(r.body.error.code, 'DUPLICATE_REFERENCE');
});

test('idempotency: concurrent retries create one invoice; changed payload rejected', async () => {
  const headers = { ...API(), 'Idempotency-Key': 'key-12345678' };
  const results = await Promise.all(Array.from({ length: 6 }, () => call('POST', '/api/invoices', { headers, body: order('IDEM') })));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 200, 200, 200, 200, 201]);
  assert.equal(new Set(results.map((r) => r.body.data.id)).size, 1);
  const other = await call('POST', '/api/invoices', { headers, body: order('IDEM', { amount: 1 }) });
  assert.equal(other.body.error.code, 'IDEMPOTENCY_KEY_REUSED');
});

test('concurrent simulation pays once; terminal status is locked', async () => {
  const inv = await make('SIM');
  const results = await Promise.all(Array.from({ length: 8 }, () => simulate(inv.id)));
  assert.equal(results.filter((r) => r.status === 200).length, 1);
  assert.equal(results.filter((r) => r.body.error?.code === 'INVALID_STATE').length, 7);
  assert.equal(sql(`select count(*) from transactions where invoice_id='${inv.id}'`), '1');
  assert.equal(sql("select count(*) from activity_logs where action='invoice.simulated_paid'"), '1');
  assert.throws(() => sql(`update invoices set status='PENDING' where id='${inv.id}'`), /Command failed/);
  assert.throws(() => sql('delete from activity_logs'), /Command failed/);
});

test('expired invoices cannot be paid', async () => {
  const inv = await make('EXP');
  sql(`insert into invoices (invoice_number, external_reference, amount, description, customer_name, customer_email, expires_at)
       values ('OLD','OLD',1,'d','n','e@x.co', now() - interval '1 minute')`);
  const id = sql("select id from invoices where invoice_number='OLD'");
  const r = await simulate(id);
  assert.equal(r.body.error.code, 'INVOICE_EXPIRED');
  assert.equal(sql(`select status from invoices where id='${id}'`), 'EXPIRED');
  assert.ok(inv.id);
});

test('transaction pagination, status and date filters', async () => {
  for (const ref of ['P1', 'P2']) await simulate((await make(ref)).id);
  const page = await call('GET', '/api/transactions?page_size=2&page=2', { headers: API() });
  assert.equal(page.body.total, 3);
  assert.equal(page.body.data.length, 1);
  assert.equal((await call('GET', '/api/transactions?status=FAILED', { headers: API() })).body.total, 0);
  assert.equal((await call('GET', '/api/transactions?to=2000-01-01', { headers: API() })).body.total, 0);
  assert.equal((await call('GET', `/api/transactions?search=p1`, { headers: API() })).body.total, 1);
});

test('session cookies, admin allowlist, CSRF and origin', async () => {
  const login = (email, password = 'correct-password') => call('POST', '/api/admin/session', { body: { email, password } });
  assert.equal((await login('admin@example.com', 'nope')).status, 401);
  assert.equal((await login('user@example.com')).status, 401);
  const ok = await login('admin@example.com');
  assert.equal(ok.status, 200);
  const set = ok.headers.getSetCookie();
  assert.match(set[0], /HttpOnly; Path=\/; SameSite=Strict; Secure/);
  const Cookie = set.map((c) => c.split(';')[0]).join('; ');
  const csrf = /dp_csrf=([^;]+)/.exec(Cookie)[1];
  assert.equal((await call('GET', '/api/admin/overview', { headers: { Cookie } })).status, 200);
  assert.equal((await call('POST', '/api/invoices', { headers: { Cookie, Origin: s.base }, body: order('CSRF') })).status, 403);
  assert.equal((await call('POST', '/api/invoices', { headers: { Cookie, Origin: 'https://evil.example', 'X-CSRF-Token': csrf }, body: order('CSRF') })).status, 403);
  assert.equal((await call('POST', '/api/invoices', { headers: { Cookie, Origin: s.base, 'X-CSRF-Token': csrf }, body: order('CSRF') })).status, 201);
  assert.equal((await call('GET', '/api/admin/overview', { headers: { Cookie: 'dp_session=tok-22222222-2222-4222-8222-222222222222' } })).status, 401);
});

test('non-sandbox or missing configuration refuses operations', async () => {
  const inv = await make('PROD');
  for (const [key, value] of [['APP_ENV', 'production'], ['APP_ENV', ''], ['API_KEY', ''], ['SUPABASE_URL', '']]) {
    const old = process.env[key];
    process.env[key] = value;
    const r = await simulate(inv.id);
    process.env[key] = old;
    assert.equal(r.status, 503, `${key}=${value}`);
  }
  assert.equal(sql(`select status from invoices where id='${inv.id}'`), 'PENDING');
});

test('anon and authenticated roles have no database access', () => {
  for (const role of ['anon', 'authenticated']) {
    assert.throws(() => sql(`set role ${role}; select * from invoices`));
    assert.throws(() => sql(`set role ${role}; select admin_overview()`));
  }
});

test('payment_events dedupes provider event ids', () => {
  const insert = "insert into payment_events (provider, provider_event_id, event_type) values ('p','e1','t')";
  sql(insert);
  assert.throws(() => sql(insert));
});

test('login is rate limited', async () => {
  const codes = [];
  for (let i = 0; i < 7; i++) codes.push((await call('POST', '/api/admin/session', { ip: '9.9.9.9', body: { email: 'a@b.co', password: 'x' } })).status);
  assert.deepEqual(codes, [401, 401, 401, 401, 401, 429, 429]);
});
