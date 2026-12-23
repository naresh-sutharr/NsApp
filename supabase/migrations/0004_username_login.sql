-- Sign-in is username + password. Supabase Auth identifies people by email, so every username maps to
-- <username>@users.nsapp.invalid. ".invalid" can never receive mail, so nobody can reset a password through it.

create function app.login_email(name text) returns text language sql immutable as $$ select name || '@users.nsapp.invalid' $$;

-- Accounts from the phone sign-in era cannot sign in any more: end their sessions so people choose a username.
delete from auth.sessions where user_id in (select id from auth.users where email is null);

create or replace function public.bootstrap() returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := app.session_user_id();
begin
  if app.pin_pending(u) then return jsonb_build_object('pin_required', true); end if;
  update public.profiles set last_seen = now() where id = u;
  return jsonb_build_object(
    'pin_required', false,
    'session_id', auth.jwt()->>'session_id',
    'two_step', exists (select 1 from public.two_step where user_id = u),
    'is_admin', exists (select 1 from public.admins where user_id = u),
    'profile', (select to_jsonb(p) from public.profiles p where p.id = u),
    'prefs', (select to_jsonb(p) from public.preferences p where p.user_id = u),
    'announcements', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'body', a.body)), '[]') from public.announcements a where a.active));
end $$;

-- The username is also the login name, so it is required and the two always change together.
create or replace function public.save_profile(p_name text, p_username text default null, p_about text default null, p_avatar text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := app.me(); em text; want text := nullif(lower(trim(p_username)), '');
begin
  perform app.check_avatar(p_avatar, u);
  select email into em from auth.users where id = u;
  want := coalesce(want, (select username from public.profiles where id = u), split_part(em, '@', 1));
  if want is null or want !~ '^[a-z0-9_.]{3,24}$' or want ~ '(^\.|\.\.|\.$)' then perform app.fail('bad_username'); end if;
  begin
    insert into public.profiles (id, display_name, username, about, avatar_path)
    values (u, trim(p_name), want, coalesce(p_about, 'Hey there! I am using NsApp.'), p_avatar)
    on conflict (id) do update set display_name = excluded.display_name, username = excluded.username,
      about = excluded.about, avatar_path = excluded.avatar_path;
    update auth.users set email = app.login_email(want) where id = u and email is distinct from app.login_email(want);
  exception when unique_violation then perform app.fail('username_taken');
  end;
  insert into public.preferences (user_id) values (u) on conflict do nothing;
  perform app.emit(array(select distinct m2.user_id from public.conversation_members m1
      join public.conversation_members m2 using (conversation_id) where m1.user_id = u limit 500), 'profile', jsonb_build_object('id', u));
  return (select to_jsonb(p) from public.profiles p where p.id = u);
end $$;

-- Find people by username or name. Accounts that blocked the caller are left out.
create function public.search_people(p_q text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := app.me(); k text := lower(trim(leading '@' from trim(p_q)));
begin
  if char_length(k) < 2 then return '[]'; end if;
  perform app.rate('search_people', 600, '1 hour');
  return (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'username', x.username, 'display_name', x.display_name)), '[]')
    from (select p.id, p.username, p.display_name from public.profiles p
      where p.id <> u and p.username is not null and p.suspended_at is null and not app.blocked(p.id, u)
        and (p.username like substr(app.like_q(k), 2) or p.display_name ilike app.like_q(k))
      order by p.username = k desc, p.username like substr(app.like_q(k), 2) desc, p.username limit 20) x);
end $$;

-- Phone numbers are gone.
drop function public.match_phones(text[]);
drop function public.save_contact(uuid, text, text);
create function public.save_contact(p_id uuid, p_name text default null) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.me();
begin
  perform app.rate('save_contact', 500, '1 day');
  if not exists (select 1 from public.profiles where id = p_id) then perform app.fail('not_found'); end if;
  insert into public.contacts (owner_id, contact_id, name) values (u, p_id, nullif(trim(p_name), ''))
  on conflict (owner_id, contact_id) do update set name = excluded.name;
end $$;
create or replace function public.get_contacts() returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.contact_id, 'name', c.name, 'favorite', c.favorite)), '[]')
  from public.contacts c where c.owner_id = app.me() $$;
alter table public.contacts drop column phone;

revoke execute on function app.login_email(text) from public;
revoke execute on function public.search_people(text), public.save_contact(uuid, text) from public, anon;
grant execute on function public.search_people(text), public.save_contact(uuid, text) to authenticated, service_role;
