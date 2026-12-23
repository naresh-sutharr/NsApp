-- LOCAL DEVELOPMENT ONLY. Stand-ins for the parts of hosted Supabase that migrations rely on.
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create role authenticator login noinherit; grant anon, authenticated, service_role to authenticator;
grant usage on schema public to anon, authenticated, service_role;
create schema extensions; grant usage on schema extensions to public;
create schema auth; grant usage on schema auth to anon, authenticated, service_role;
create table auth.users (id uuid primary key default gen_random_uuid(), phone text unique, phone_change text, created_at timestamptz default now());
create table auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  user_agent text, created_at timestamptz default now(), updated_at timestamptz default now(), refreshed_at timestamp);
create table auth.refresh_tokens (token text primary key, session_id uuid not null references auth.sessions(id) on delete cascade, replaced_at timestamptz);
create table auth.local_otps (phone text primary key, code text not null, sent_at timestamptz not null default now(), attempts int not null default 0);
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create function auth.uid() returns uuid language sql stable as $$ select nullif(auth.jwt()->>'sub', '')::uuid $$;
create schema storage; grant usage on schema storage to authenticated, service_role;
create table storage.buckets (id text primary key, name text, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text, owner_id text,
  metadata jsonb, created_at timestamptz default now(), unique (bucket_id, name));
alter table storage.objects enable row level security; grant select, insert on storage.objects to authenticated;
create schema realtime; grant usage on schema realtime to authenticated;
create table realtime.messages (id bigint generated always as identity primary key, topic text not null, event text, payload jsonb, private boolean, inserted_at timestamptz default now());
alter table realtime.messages enable row level security; grant select on realtime.messages to authenticated;
create function realtime.topic() returns text language sql stable as $$ select nullif(current_setting('realtime.topic', true), '') $$;
create function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void language plpgsql as $$
declare i bigint; begin
  insert into realtime.messages (topic, event, payload, private) values (topic, event, payload, private) returning id into i;
  perform pg_notify('local_realtime', i::text); end $$;
create table public.local_migrations (name text primary key); revoke all on public.local_migrations from public;
