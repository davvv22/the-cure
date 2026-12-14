-- Davvv Pay schema. Repeatable: safe to run more than once in the Supabase SQL Editor.
create table if not exists invoices (
  id uuid primary key default gen_random_uuid(),
  invoice_number text not null unique,
  external_reference text not null unique,
  amount bigint not null check (amount between 1 and 1000000000),
  currency text not null default 'IDR' check (currency = 'IDR'),
  description text not null check (char_length(description) between 1 and 500),
  customer_name text not null check (char_length(customer_name) between 1 and 120),
  customer_email text not null check (char_length(customer_email) <= 254),
  status text not null default 'PENDING' check (status in ('PENDING','EXPIRED','FAILED','PAID','PAID_SIMULATED')),
  payment_method text,
  environment text not null default 'sandbox' check (environment = 'sandbox'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists invoices_status_created on invoices (status, created_at desc);
create index if not exists invoices_created on invoices (created_at desc);

create table if not exists transactions (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null unique references invoices(id) on delete restrict,
  external_reference text not null,
  amount bigint not null check (amount > 0),
  status text not null check (status in ('FAILED','PAID','PAID_SIMULATED')),
  payment_provider text not null,
  payment_reference text not null unique,
  environment text not null check (environment = 'sandbox'),
  created_at timestamptz not null default now()
);
create index if not exists transactions_status_created on transactions (status, created_at desc);
create index if not exists transactions_created on transactions (created_at desc);

create table if not exists activity_logs (
  id bigint generated always as identity primary key,
  action text not null, description text not null, actor text not null,
  metadata jsonb not null default '{}', created_at timestamptz not null default now()
);
create index if not exists activity_created on activity_logs (created_at desc);

create table if not exists idempotency_keys (
  id uuid primary key default gen_random_uuid(),
  idempotency_key text not null unique,
  request_hash text not null,
  response_data jsonb not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '24 hours'
);
create table if not exists payment_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null, provider_event_id text not null, event_type text not null,
  processing_status text not null default 'RECEIVED' check (processing_status in ('RECEIVED','PROCESSED','IGNORED','FAILED')),
  processed_at timestamptz, created_at timestamptz not null default now(),
  unique (provider, provider_event_id)
);
-- Server-only allowlist. Add admins here by hand; never derived from user metadata.
create table if not exists admin_users (user_id uuid primary key, created_at timestamptz not null default now());
create table if not exists rate_limits (bucket text primary key, window_start timestamptz not null, hits int not null);

create or replace function guard_invoice() returns trigger language plpgsql as $$
begin
  if old.status <> 'PENDING' and new.status <> old.status then
    raise exception 'terminal status cannot change';
  end if;
  if new.amount <> old.amount or new.external_reference <> old.external_reference
     or new.invoice_number <> old.invoice_number or new.expires_at <> old.expires_at then
    raise exception 'immutable invoice field';
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists invoices_guard on invoices;
create trigger invoices_guard before update on invoices for each row execute function guard_invoice();

create or replace function forbid_change() returns trigger language plpgsql as $$
begin raise exception 'append-only table'; end $$;
drop trigger if exists activity_append_only on activity_logs;
create trigger activity_append_only before update or delete on activity_logs for each row execute function forbid_change();
drop trigger if exists transactions_append_only on transactions;
create trigger transactions_append_only before update or delete on transactions for each row execute function forbid_change();

create or replace function expire_invoices() returns void language sql as $$
  update invoices set status = 'EXPIRED' where status = 'PENDING' and expires_at <= now();
$$;

create or replace function create_invoice(p jsonb) returns jsonb language plpgsql as $$
declare k text := p->>'idempotency_key'; old idempotency_keys; inv invoices; out jsonb;
begin
  if k is not null then
    -- serialise concurrent retries of the same key until this transaction ends
    perform pg_advisory_xact_lock(hashtextextended(k, 0));
    delete from idempotency_keys where idempotency_key = k and expires_at <= now();
    select * into old from idempotency_keys where idempotency_key = k;
    if found then
      if old.request_hash <> p->>'request_hash' then return jsonb_build_object('error','IDEMPOTENCY_KEY_REUSED'); end if;
      return jsonb_build_object('invoice', old.response_data, 'replayed', true);
    end if;
  end if;
  insert into invoices (invoice_number, external_reference, amount, description, customer_name, customer_email, expires_at)
  values ('DVP-' || to_char(now() at time zone 'utc','YYYYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),
    p->>'external_reference', (p->>'amount')::bigint, p->>'description', p->>'customer_name', p->>'customer_email',
    now() + make_interval(mins => (p->>'ttl_minutes')::int))
  on conflict (external_reference) do nothing
  returning * into inv;
  if inv.id is null then return jsonb_build_object('error','DUPLICATE_REFERENCE'); end if;
  out := to_jsonb(inv);
  if k is not null then
    insert into idempotency_keys (idempotency_key, request_hash, response_data) values (k, p->>'request_hash', out);
  end if;
  insert into activity_logs (action, description, actor, metadata)
  values ('invoice.created', 'Invoice ' || inv.invoice_number || ' created', p->>'actor', jsonb_build_object('invoice_id', inv.id));
  return jsonb_build_object('invoice', out, 'replayed', false);
end $$;

create or replace function get_invoice(p_id uuid) returns jsonb language plpgsql as $$
begin
  perform expire_invoices();
  return (select to_jsonb(i) from invoices i where id = p_id);
end $$;

create or replace function simulate_paid(p_id uuid, p_actor text) returns jsonb language plpgsql as $$
declare inv invoices; tx transactions;
begin
  select * into inv from invoices where id = p_id for update;
  if not found then return jsonb_build_object('error','NOT_FOUND'); end if;
  if inv.status = 'PENDING' and inv.expires_at <= now() then
    update invoices set status = 'EXPIRED' where id = p_id;
    return jsonb_build_object('error','INVOICE_EXPIRED');
  end if;
  if inv.status = 'EXPIRED' then return jsonb_build_object('error','INVOICE_EXPIRED'); end if;
  if inv.status <> 'PENDING' then return jsonb_build_object('error','INVALID_STATE'); end if;
  update invoices set status = 'PAID_SIMULATED', payment_method = 'SIMULATION' where id = p_id returning * into inv;
  insert into transactions (invoice_id, external_reference, amount, status, payment_provider, payment_reference, environment)
  values (inv.id, inv.external_reference, inv.amount, 'PAID_SIMULATED', 'sandbox-simulator', 'SIM-' || gen_random_uuid(), 'sandbox')
  returning * into tx;
  insert into activity_logs (action, description, actor, metadata)
  values ('invoice.simulated_paid', 'SIMULATED payment for ' || inv.invoice_number, p_actor, jsonb_build_object('invoice_id', inv.id));
  return jsonb_build_object('invoice', to_jsonb(inv), 'transaction', to_jsonb(tx));
end $$;

-- p: kind (invoices|transactions), page, page_size, status, search, from, to
create or replace function list_records(p jsonb) returns jsonb language plpgsql as $$
declare t text; cols text; w text; total bigint; rows jsonb;
  sz int := least(greatest(coalesce((p->>'page_size')::int, 20), 1), 100);
  pg int := greatest(coalesce((p->>'page')::int, 1), 1);
begin
  perform expire_invoices();
  if p->>'kind' = 'invoices' then t := 'invoices'; cols := 'invoice_number || '' '' || external_reference || '' '' || customer_name';
  elsif p->>'kind' = 'transactions' then t := 'transactions'; cols := 'external_reference || '' '' || payment_reference';
  else raise exception 'bad kind'; end if;
  w := 'where ($1->>''status'' is null or status = $1->>''status'')
    and ($1->>''from'' is null or created_at >= ($1->>''from'')::timestamptz)
    and ($1->>''to'' is null or created_at < ($1->>''to'')::timestamptz)
    and ($1->>''search'' is null or position(lower($1->>''search'') in lower(' || cols || ')) > 0)';
  execute format('select count(*) from %I %s', t, w) into total using p;
  execute format('select coalesce(jsonb_agg(to_jsonb(r) order by r.created_at desc, r.id), ''[]'') from
    (select * from %I %s order by created_at desc, id limit %s offset %s) r', t, w, sz, (pg - 1)::bigint * sz) into rows using p;
  return jsonb_build_object('data', rows, 'page', pg, 'page_size', sz, 'total', total);
end $$;

create or replace function admin_overview() returns jsonb language plpgsql as $$
begin
  perform expire_invoices();
  return jsonb_build_object(
    'total_transactions', (select count(*) from transactions),
    'total_invoices', (select count(*) from invoices),
    'pending_invoices', (select count(*) from invoices where status = 'PENDING'),
    'simulated_payments', (select count(*) from transactions where status = 'PAID_SIMULATED'),
    'recent_activity', (select coalesce(jsonb_agg(to_jsonb(a) order by a.created_at desc), '[]') from
      (select action, description, actor, created_at from activity_logs order by created_at desc limit 10) a));
end $$;

create or replace function is_admin(p_user uuid) returns boolean language sql as $$
  select exists (select 1 from admin_users where user_id = p_user);
$$;

create or replace function hit_rate_limit(p_bucket text, p_limit int, p_seconds int) returns boolean language plpgsql as $$
declare n int;
begin
  insert into rate_limits as r values (p_bucket, now(), 1)
  on conflict (bucket) do update set
    hits = case when r.window_start <= now() - make_interval(secs => p_seconds) then 1 else r.hits + 1 end,
    window_start = case when r.window_start <= now() - make_interval(secs => p_seconds) then now() else r.window_start end
  returning hits into n;
  return n <= p_limit;
end $$;

create or replace function ping() returns boolean language sql as $$ select to_regclass('public.invoices') is not null $$;

-- RLS on, no policies: anon/authenticated get nothing. Only the server secret key (service_role) has access.
do $$ declare t text; f record; begin
  foreach t in array array['invoices','transactions','activity_logs','idempotency_keys','payment_events','admin_users','rate_limits'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on %I to service_role', t);
  end loop;
  for f in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace = 'public'::regnamespace
    and p.proname in ('expire_invoices','create_invoice','get_invoice','simulate_paid','list_records','admin_overview','is_admin','hit_rate_limit','ping','guard_invoice','forbid_change') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;
