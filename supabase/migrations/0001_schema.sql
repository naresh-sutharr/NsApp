-- NsApp schema. Runs unchanged on hosted Supabase and on the local stack.
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create extension if not exists pg_trgm with schema extensions;

-- ───────────── People ─────────────
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text unique check (username ~ '^[a-z0-9_.]{3,24}$'),
  display_name text not null check (char_length(display_name) between 1 and 40),
  about text not null default 'Hey there! I am using NsApp.' check (char_length(about) <= 140),
  avatar_path text,
  last_seen timestamptz not null default now(),
  suspended_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.preferences (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  last_seen_vis text not null default 'everyone' check (last_seen_vis in ('everyone','contacts','nobody')),
  avatar_vis text not null default 'everyone' check (avatar_vis in ('everyone','contacts','nobody')),
  about_vis text not null default 'everyone' check (about_vis in ('everyone','contacts','nobody')),
  group_add text not null default 'everyone' check (group_add in ('everyone','contacts')),
  read_receipts boolean not null default true,
  status_vis text not null default 'contacts' check (status_vis in ('contacts','except','only')),
  status_list uuid[] not null default '{}',
  default_disappearing int not null default 0 check (default_disappearing in (0,86400,604800,7776000)),
  settings jsonb not null default '{}' check (pg_column_size(settings) < 8192)
);

create table public.contacts (
  owner_id uuid not null references public.profiles(id) on delete cascade,
  contact_id uuid not null references public.profiles(id) on delete cascade,
  name text check (char_length(name) <= 60),
  phone text,
  favorite boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (owner_id, contact_id),
  check (owner_id <> contact_id)
);
create index on public.contacts (contact_id);

create table public.blocked_users (
  blocker_id uuid not null references public.profiles(id) on delete cascade,
  blocked_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);

-- ───────────── Communities & conversations ─────────────
create table public.communities (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  description text not null default '' check (char_length(description) <= 500),
  avatar_path text,
  created_by uuid references public.profiles(id) on delete set null,
  invite_code text unique,
  members_can_add_groups boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.community_members (
  community_id uuid not null references public.communities(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'member' check (role in ('admin','member')),
  joined_at timestamptz not null default now(),
  primary key (community_id, user_id)
);
create index on public.community_members (user_id);

-- Groups are conversations of kind 'group' / 'announcement'.
create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('direct','group','announcement')),
  direct_key text unique,
  name text check (char_length(name) <= 60),
  description text not null default '' check (char_length(description) <= 500),
  avatar_path text,
  created_by uuid references public.profiles(id) on delete set null,
  community_id uuid references public.communities(id) on delete set null,
  invite_code text unique,
  send_perm text not null default 'all' check (send_perm in ('all','admins')),
  edit_perm text not null default 'all' check (edit_perm in ('all','admins')),
  add_perm text not null default 'all' check (add_perm in ('all','admins')),
  disappearing_seconds int not null default 0 check (disappearing_seconds in (0,86400,604800,7776000)),
  created_at timestamptz not null default now(),
  check ((kind = 'direct') = (direct_key is not null)),
  check (kind = 'direct' or name is not null)
);
create index on public.conversations (community_id);

-- read_seq/delivered_seq are receipt watermarks: every message with seq <= watermark is read/delivered.
create table public.conversation_members (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'member' check (role in ('admin','member')),
  joined_at timestamptz not null default now(),
  delivered_seq bigint not null default 0,
  read_seq bigint not null default 0,
  primary key (conversation_id, user_id)
);
create index on public.conversation_members (user_id);

-- Private to each member (never visible to others).
create table public.conversation_prefs (
  conversation_id uuid not null,
  user_id uuid not null,
  pinned_at timestamptz,
  muted_until timestamptz,
  archived boolean not null default false,
  favorite boolean not null default false,
  locked boolean not null default false,
  marked_unread boolean not null default false,
  my_read_seq bigint not null default 0,
  cleared_seq bigint not null default 0,
  hidden boolean not null default false,
  primary key (conversation_id, user_id),
  foreign key (conversation_id, user_id) references public.conversation_members(conversation_id, user_id) on delete cascade
);

-- ───────────── Messages ─────────────
create table public.messages (
  id uuid primary key,                       -- client generated: retries are idempotent
  seq bigint generated always as identity unique,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id uuid references public.profiles(id) on delete set null,
  kind text not null check (kind in ('text','image','video','audio','voice','document','sticker','gif',
                                     'contact','location','live_location','poll','system')),
  body text not null default '' check (char_length(body) <= 8000),
  media jsonb,
  meta jsonb,
  view_once boolean not null default false,
  reply_to uuid references public.messages(id) on delete set null,
  mentions uuid[] not null default '{}',
  forwarded boolean not null default false,
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  deleted_at timestamptz,
  expires_at timestamptz,
  check (pg_column_size(meta) < 8192 and pg_column_size(media) < 8192)
);
create index on public.messages (conversation_id, seq desc);
create index on public.messages (expires_at) where expires_at is not null;
create index on public.messages (sender_id, created_at desc);
create index on public.messages (reply_to) where reply_to is not null;
create index messages_body_trgm on public.messages using gin (body extensions.gin_trgm_ops);

create table public.message_hidden (
  message_id uuid not null references public.messages(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  primary key (message_id, user_id)
);
create table public.message_stars (
  message_id uuid not null references public.messages(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (message_id, user_id)
);
create index on public.message_stars (user_id, created_at desc);
create table public.message_reactions (
  message_id uuid not null references public.messages(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  emoji text not null check (char_length(emoji) between 1 and 16),
  created_at timestamptz not null default now(),
  primary key (message_id, user_id)
);
create table public.poll_votes (
  message_id uuid not null references public.messages(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  option int not null check (option between 0 and 11),
  primary key (message_id, user_id, option)
);
create table public.view_once_opens (
  message_id uuid not null references public.messages(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  opened_at timestamptz not null default now(),
  primary key (message_id, user_id)
);

-- ───────────── Calls ─────────────
create table public.calls (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  caller_id uuid references public.profiles(id) on delete set null,
  video boolean not null default false,
  created_at timestamptz not null default now(),
  answered_at timestamptz,
  ended_at timestamptz
);
create index on public.calls (conversation_id, created_at desc);
create table public.call_participants (
  call_id uuid not null references public.calls(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  state text not null default 'ringing' check (state in ('ringing','joined','declined','left','missed')),
  hidden boolean not null default false,
  primary key (call_id, user_id)
);
create index on public.call_participants (user_id);

-- ───────────── Status ─────────────
create table public.statuses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('text','image','video')),
  body text not null default '' check (char_length(body) <= 700),
  background text check (background ~ '^#[0-9A-Fa-f]{6}$'),
  media jsonb check (pg_column_size(media) < 4096),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '24 hours'
);
create index on public.statuses (user_id, expires_at);
create table public.status_views (
  status_id uuid not null references public.statuses(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  reaction text check (char_length(reaction) <= 16),
  viewed_at timestamptz not null default now(),
  primary key (status_id, user_id)
);
create table public.status_mutes (
  user_id uuid not null references public.profiles(id) on delete cascade,
  muted_id uuid not null references public.profiles(id) on delete cascade,
  primary key (user_id, muted_id)
);

-- ───────────── Channels ─────────────
create table public.channels (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  description text not null default '' check (char_length(description) <= 500),
  avatar_path text,
  owner_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index channels_name_trgm on public.channels using gin (name extensions.gin_trgm_ops);
create table public.channel_followers (
  channel_id uuid not null references public.channels(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'follower' check (role in ('admin','follower')),
  muted boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (channel_id, user_id)
);
create index on public.channel_followers (user_id);
create table public.channel_posts (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  channel_id uuid not null references public.channels(id) on delete cascade,
  body text not null default '' check (char_length(body) <= 4000),
  media jsonb check (pg_column_size(media) < 4096),
  created_at timestamptz not null default now()
);
create index on public.channel_posts (channel_id, seq desc);
create table public.channel_reactions (
  post_id uuid not null references public.channel_posts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  emoji text not null check (char_length(emoji) between 1 and 16),
  primary key (post_id, user_id)
);

-- ───────────── Safety, sessions, operations ─────────────
create table public.user_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid references public.profiles(id) on delete set null,
  reported_id uuid references public.profiles(id) on delete cascade,
  channel_id uuid references public.channels(id) on delete cascade,
  reason text not null check (reason in ('spam','abuse','impersonation','illegal','other')),
  details text not null default '' check (char_length(details) <= 1000),
  status text not null default 'open' check (status in ('open','actioned','dismissed')),
  created_at timestamptz not null default now()
);
create index on public.user_reports (status, created_at desc);
create table public.push_subscriptions (
  endpoint text primary key check (endpoint ~ '^https://' and char_length(endpoint) < 1000),
  user_id uuid not null references public.profiles(id) on delete cascade,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create index on public.push_subscriptions (user_id);
create table public.two_step (
  user_id uuid primary key references auth.users(id) on delete cascade,
  pin_hash text not null,
  failures int not null default 0,
  locked_until timestamptz
);
create table public.verified_sessions (
  session_id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade
);
create table public.admins (user_id uuid primary key references public.profiles(id) on delete cascade);
create table public.audit_logs (
  id bigint generated always as identity primary key,
  admin_id uuid references public.profiles(id) on delete set null,
  action text not null,
  target uuid,
  details jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create table public.announcements (
  id uuid primary key default gen_random_uuid(),
  body text not null check (char_length(body) between 1 and 500),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create table public.client_errors (
  id bigint generated always as identity primary key,
  user_id uuid references public.profiles(id) on delete set null,
  message text not null,
  context text,
  created_at timestamptz not null default now()
);
create table public.rate_limits (
  user_id uuid not null,
  action text not null,
  window_start timestamptz not null,
  count int not null default 1,
  primary key (user_id, action)
);

-- ───────────── Lock everything down ─────────────
-- Clients hold no direct table privileges at all: RLS is on with no permissive policies,
-- and every read/write goes through the checked functions in 0002.
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;
create index on public.messages ((media->>'path')) where media is not null;
create index on public.statuses ((media->>'path')) where media is not null;
create index on public.channel_posts ((media->>'path')) where media is not null;
