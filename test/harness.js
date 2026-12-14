// Runs the real handlers and real schema.sql on a local PostgreSQL. Supabase REST and Auth are stand-ins.
import http from 'node:http';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
const run = promisify(execFile);
const PG = ['-h', process.env.PGHOST_TEST, '-p', process.env.PGPORT_TEST || '5432', '-U', process.env.PGUSER_TEST || 'postgres', '-X', '-q', '-v', 'ON_ERROR_STOP=1'];
export const DB = 'davvv_test';
export const ADMIN_ID = '11111111-1111-4111-8111-111111111111';
const USERS = { 'admin@example.com': ADMIN_ID, 'user@example.com': '22222222-2222-4222-8222-222222222222' };
export const sql = (q) => execFileSync('psql', [...PG, '-d', DB, '-tAc', q]).toString().trim();

export function resetDb() {
  const psql = (db, ...a) => execFileSync('psql', [...PG, '-d', db, ...a], { stdio: ['ignore', 'pipe', 'pipe'] });
  psql('postgres', '-c', `drop database if exists ${DB} with (force)`);
  psql('postgres', '-c', `create database ${DB}`);
  psql(DB, '-c', `do $$ begin
    if not exists (select 1 from pg_roles where rolname='anon') then create role anon; end if;
    if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
    if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role bypassrls; end if;
  end $$; grant usage on schema public to anon, authenticated, service_role`);
  psql(DB, '-f', 'supabase/schema.sql');
  psql(DB, '-f', 'supabase/schema.sql'); // must be repeatable
  sql(`insert into admin_users values ('${ADMIN_ID}')`);
}

const lit = (v) => `'${String(typeof v === 'object' ? JSON.stringify(v) : v).replaceAll("'", "''")}'`;
const json = (res, status, body) => { res.statusCode = status; res.end(JSON.stringify(body)); };
const readRaw = async (req) => { let s = ''; for await (const c of req) s += c; return s; };

export async function start() {
  const supabase = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const raw = await readRaw(req);
    if (url.pathname === '/auth/v1/token') {
      const { email, password } = JSON.parse(raw);
      if (!USERS[email] || password !== 'correct-password') return json(res, 400, {});
      return json(res, 200, { access_token: `tok-${USERS[email]}`, expires_in: 3600, user: { id: USERS[email], email } });
    }
    if (url.pathname === '/auth/v1/user') {
      const id = (req.headers.authorization || '').replace('Bearer tok-', '');
      const email = Object.keys(USERS).find((e) => USERS[e] === id);
      return email ? json(res, 200, { id, email }) : json(res, 401, {});
    }
    const name = url.pathname.replace('/rest/v1/rpc/', '');
    const args = Object.entries(JSON.parse(raw)).map(([k, v]) => `${k} => ${lit(v)}`).join(', ');
    try {
      const { stdout } = await run('psql', [...PG, '-d', DB, '-tAc', `set role service_role; select to_jsonb(${name}(${args}))`]);
      res.end(stdout.trim() || 'null');
    } catch (e) { process.stderr.write(e.stderr || ''); json(res, 400, {}); }
  });
  await new Promise((r) => supabase.listen(0, '127.0.0.1', r));
  Object.assign(process.env, {
    APP_ENV: 'sandbox', SUPABASE_URL: `http://127.0.0.1:${supabase.address().port}`, SUPABASE_SECRET_KEY: 'sb_secret_test',
    API_KEY: 'a'.repeat(40), ADMIN_TOKEN: 'b'.repeat(40),
  });
  const routes = [
    [/^\/api\/health$/, 'health'], [/^\/api\/invoices$/, 'invoices/index'], [/^\/api\/invoices\/([^/]+)$/, 'invoices/[id]'],
    [/^\/api\/transactions$/, 'transactions/index'], [/^\/api\/admin\/(overview|simulate-paid|session)$/, null],
  ];
  const app = http.createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    for (const [re, file] of routes) {
      const m = re.exec(path);
      if (!m) continue;
      const { default: fn } = await import(`../api/${file ?? `admin/${m[1]}`}.js`);
      req.query = { id: m[1] };
      req.body = await readRaw(req);
      return fn(req, res);
    }
    json(res, 404, {});
  });
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  return { app, base: `http://127.0.0.1:${app.address().port}`, close: () => { app.close(); supabase.close(); } };
}
