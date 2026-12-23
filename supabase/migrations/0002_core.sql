-- Internal helpers. Schema "app" is not exposed through the API.
create schema app;

create function app.fail(code text) returns void language plpgsql as $$
begin raise exception '%', code using errcode = 'P0001'; end $$;

-- Signed-in user, only if this device session still exists (revocation is immediate).
create function app.session_user_id() returns uuid language plpgsql stable security definer set search_path = '' as $$
declare u uuid := auth.uid();
begin
  if u is null then perform app.fail('not_signed_in'); end if;
  if not exists (select 1 from auth.sessions s where s.id = (auth.jwt()->>'session_id')::uuid and s.user_id = u) then
    perform app.fail('session_revoked');
  end if;
  return u;
end $$;

create function app.pin_pending(u uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.two_step where user_id = u)
     and not exists (select 1 from public.verified_sessions v
                     where v.session_id = (auth.jwt()->>'session_id')::uuid and v.user_id = u)
$$;

create function app.me() returns uuid language plpgsql stable security definer set search_path = '' as $$
declare u uuid := app.session_user_id();
begin
  if app.pin_pending(u) then perform app.fail('pin_required'); end if;
  if exists (select 1 from public.profiles where id = u and suspended_at is not null) then perform app.fail('suspended'); end if;
  return u;
end $$;

create function app.session_ok() returns boolean language plpgsql stable security definer set search_path = '' as $$
begin perform app.me(); return true; exception when others then return false; end $$;

create function app.rate(act text, max_count int, win interval, n int default 1) returns void
language plpgsql security definer set search_path = '' as $$
declare c int;
begin
  insert into public.rate_limits as r (user_id, action, window_start, count) values (auth.uid(), act, now(), n)
  on conflict (user_id, action) do update
    set count = case when r.window_start < now() - win then n else r.count + n end,
        window_start = case when r.window_start < now() - win then now() else r.window_start end
  returning count into c;
  if c > max_count then perform app.fail('rate_limited'); end if;
end $$;

create function app.emit(targets uuid[], event text, payload jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare t uuid;
begin
  foreach t in array coalesce(targets, '{}') loop
    perform realtime.send(payload, event, 'user:' || t::text, true);
  end loop;
end $$;

create function app.members(c uuid) returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(user_id), '{}') from public.conversation_members where conversation_id = c $$;
create function app.is_member(c uuid, u uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.conversation_members where conversation_id = c and user_id = u) $$;
create function app.is_admin(c uuid, u uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.conversation_members where conversation_id = c and user_id = u and role = 'admin') $$;
create function app.need_member(c uuid) returns uuid language plpgsql stable security definer set search_path = '' as $$
declare u uuid := app.me();
begin if not app.is_member(c, u) then perform app.fail('not_a_member'); end if; return u; end $$;
create function app.need_admin(c uuid) returns uuid language plpgsql stable security definer set search_path = '' as $$
declare u uuid := app.me();
begin if not app.is_admin(c, u) then perform app.fail('admins_only'); end if; return u; end $$;
create function app.blocked(a uuid, b uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.blocked_users where blocker_id = a and blocked_id = b) $$;
create function app.has_contact(o uuid, c uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.contacts where owner_id = o and contact_id = c) $$;
create function app.max_seq(c uuid) returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce(max(seq), 0) from public.messages where conversation_id = c $$;
create function app.code() returns text language sql volatile set search_path = '' as $$
  select translate(encode(extensions.gen_random_bytes(15), 'base64'), '+/=', 'xyz') $$;
create function app.like_q(q text) returns text language sql immutable as $$
  select '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%' $$;

create function app.can_view_status(owner uuid, viewer uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select owner = viewer or (
    app.has_contact(owner, viewer) and app.has_contact(viewer, owner)
    and not app.blocked(owner, viewer) and not app.blocked(viewer, owner)
    and (select case p.status_vis when 'contacts' then true
                                  when 'except' then not (viewer = any(p.status_list))
                                  else viewer = any(p.status_list) end
         from public.preferences p where p.user_id = owner)) $$;

-- Media can only be attached by whoever uploaded it.
create function app.check_media(m jsonb, u uuid) returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if m is null then return; end if;
  if not exists (select 1 from storage.objects where bucket_id = 'media' and name = m->>'path' and owner_id = u::text) then
    perform app.fail('bad_media');
  end if;
end $$;
create function app.check_avatar(p text, u uuid) returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if p is not null and split_part(p, '/', 1) <> u::text then perform app.fail('bad_media'); end if;
end $$;

-- ───────────── Message rendering ─────────────
create function app.msg(m public.messages, viewer uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', m.id, 'seq', m.seq, 'conversation_id', m.conversation_id, 'sender_id', m.sender_id, 'kind', m.kind,
    'body', case when m.deleted_at is null then m.body else '' end,
    'media', case when m.deleted_at is not null then null
                  when m.view_once then m.media - 'path' - 'thumb' else m.media end,
    'meta', case when m.deleted_at is null then m.meta end,
    'view_once', m.view_once,
    'opened_by', case when m.view_once then (select coalesce(jsonb_agg(o.user_id), '[]') from public.view_once_opens o where o.message_id = m.id) end,
    'forwarded', m.forwarded, 'mentions', to_jsonb(m.mentions),
    'created_at', m.created_at, 'edited_at', m.edited_at, 'deleted_at', m.deleted_at, 'expires_at', m.expires_at,
    'reply', case when m.reply_to is not null then (
        select jsonb_build_object('id', r.id, 'sender_id', r.sender_id, 'kind', r.kind,
          'body', case when r.deleted_at is null then left(r.body, 200) else '' end, 'deleted', r.deleted_at is not null)
        from public.messages r where r.id = m.reply_to) end,
    'reactions', (select coalesce(jsonb_agg(jsonb_build_object('user_id', x.user_id, 'emoji', x.emoji) order by x.created_at), '[]')
                  from public.message_reactions x where x.message_id = m.id),
    'votes', case when m.kind = 'poll' then (select coalesce(jsonb_agg(jsonb_build_object('user_id', v.user_id, 'option', v.option)), '[]')
                  from public.poll_votes v where v.message_id = m.id) end
  ) || case when viewer is null then '{}'::jsonb else jsonb_build_object('starred',
      exists (select 1 from public.message_stars s where s.message_id = m.id and s.user_id = viewer)) end $$;

create function app.visible(m public.messages, u uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select (m.expires_at is null or m.expires_at > now())
    and exists (select 1 from public.conversation_prefs p where p.conversation_id = m.conversation_id and p.user_id = u and m.seq > p.cleared_seq)
    and not exists (select 1 from public.message_hidden h where h.message_id = m.id and h.user_id = u) $$;

-- Load a message the caller is allowed to act on.
create function app.need_msg(p_id uuid) returns public.messages language plpgsql stable security definer set search_path = '' as $$
declare m public.messages; u uuid := app.me();
begin
  select * into m from public.messages where id = p_id;
  if m.id is null or not app.is_member(m.conversation_id, u) or not app.visible(m, u) then perform app.fail('not_found'); end if;
  return m;
end $$;
create function app.emit_msg(p_id uuid, event text default 'message_update') returns jsonb language plpgsql security definer set search_path = '' as $$
declare m public.messages; j jsonb;
begin
  select * into m from public.messages where id = p_id;
  j := app.msg(m, null);
  perform app.emit(array(select x from unnest(app.members(m.conversation_id)) x
    where not exists (select 1 from public.message_hidden h where h.message_id = p_id and h.user_id = x)), event, jsonb_build_object('message', j));
  return j;
end $$;

create function app.sys(c uuid, actor uuid, typ text, targets uuid[] default '{}', val text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare i uuid := gen_random_uuid();
begin
  insert into public.messages (id, conversation_id, sender_id, kind, meta)
  values (i, c, actor, 'system', jsonb_build_object('type', typ, 'targets', to_jsonb(targets), 'value', val));
  perform app.emit_msg(i, 'message');
end $$;

create function app.join_conv(c uuid, u uuid, r text default 'member') returns boolean
language plpgsql security definer set search_path = '' as $$
declare s bigint := app.max_seq(c);
begin
  if (select count(*) from public.conversation_members where conversation_id = c) >= 512 then perform app.fail('group_full'); end if;
  insert into public.conversation_members (conversation_id, user_id, role, delivered_seq, read_seq) values (c, u, r, s, s) on conflict do nothing;
  if not found then return false; end if;
  insert into public.conversation_prefs (conversation_id, user_id, my_read_seq, cleared_seq) values (c, u, s, s);
  return true;
end $$;
create function app.changed(c uuid) returns void language sql security definer set search_path = '' as $$
  select app.emit(app.members(c), 'conversation', jsonb_build_object('id', c)) $$;

-- ───────────── Account ─────────────
create function public.bootstrap() returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := app.session_user_id();
begin
  if app.pin_pending(u) then return jsonb_build_object('pin_required', true); end if;
  update public.profiles set last_seen = now() where id = u;
  return jsonb_build_object(
    'pin_required', false,
    'session_id', auth.jwt()->>'session_id',
    'phone', (select phone from auth.users where id = u),
    'two_step', exists (select 1 from public.two_step where user_id = u),
    'is_admin', exists (select 1 from public.admins where user_id = u),
    'profile', (select to_jsonb(p) from public.profiles p where p.id = u),
    'prefs', (select to_jsonb(p) from public.preferences p where p.user_id = u),
    'announcements', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'body', a.body)), '[]') from public.announcements a where a.active));
end $$;

create function public.save_profile(p_name text, p_username text default null, p_about text default null, p_avatar text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := app.me();
begin
  perform app.check_avatar(p_avatar, u);
  begin
    insert into public.profiles (id, display_name, username, about, avatar_path)
    values (u, trim(p_name), nullif(lower(trim(p_username)), ''), coalesce(p_about, 'Hey there! I am using NsApp.'), p_avatar)
    on conflict (id) do update set display_name = excluded.display_name, username = excluded.username,
      about = excluded.about, avatar_path = excluded.avatar_path;
  exception when unique_violation then perform app.fail('username_taken');
  end;
  insert into public.preferences (user_id) values (u) on conflict do nothing;
  perform app.emit(array(select distinct m2.user_id from public.conversation_members m1
      join public.conversation_members m2 using (conversation_id) where m1.user_id = u limit 500), 'profile', jsonb_build_object('id', u));
  return (select to_jsonb(p) from public.profiles p where p.id = u);
end $$;

create function public.save_prefs(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := app.me(); r public.preferences;
begin
  select * into r from public.preferences where user_id = u;
  r := jsonb_populate_record(r, p - 'user_id');
  update public.preferences set last_seen_vis = r.last_seen_vis, avatar_vis = r.avatar_vis, about_vis = r.about_vis, group_add = r.group_add,
    read_receipts = r.read_receipts, status_vis = r.status_vis, status_list = r.status_list,
    default_disappearing = r.default_disappearing, settings = r.settings where user_id = u;
  perform app.emit(array[u], 'prefs', to_jsonb(r));
  return to_jsonb(r);
end $$;

create function public.get_profiles(p_ids uuid[]) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := app.me();
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'username', p.username, 'display_name', p.display_name,
      'about', case when s.vis_about then p.about end,
      'avatar_path', case when s.vis_avatar then p.avatar_path end,
      'last_seen', case when s.vis_seen then p.last_seen end,
      'online', s.vis_seen and p.last_seen > now() - interval '40 seconds')), '[]')
    from public.profiles p
    left join public.preferences f on f.user_id = p.id
    left join public.preferences mine on mine.user_id = u
    cross join lateral (select app.has_contact(p.id, u) as known, app.blocked(p.id, u) as blk) k
    cross join lateral (select
        p.id = u or (not k.blk and (f.about_vis = 'everyone' or (f.about_vis = 'contacts' and k.known))) as vis_about,
        p.id = u or (not k.blk and (f.avatar_vis = 'everyone' or (f.avatar_vis = 'contacts' and k.known))) as vis_avatar,
        -- reciprocal: hide yours, lose theirs
        p.id = u or (not k.blk and mine.last_seen_vis <> 'nobody' and (f.last_seen_vis = 'everyone' or (f.last_seen_vis = 'contacts' and k.known))) as vis_seen) s
    where p.id = any(p_ids[1:600]));
end $$;

create function public.heartbeat(p_online boolean default true) returns void language sql security definer set search_path = '' as $$
  update public.profiles set last_seen = case when p_online then now() else now() - interval '41 seconds' end where id = app.me() $$;

create function public.list_sessions() returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'user_agent', s.user_agent, 'created_at', s.created_at,
    'updated_at', coalesce(s.refreshed_at, s.updated_at), 'current', s.id::text = auth.jwt()->>'session_id') order by s.created_at desc), '[]')
  from auth.sessions s where s.user_id = app.me() $$;
create function public.revoke_session(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.me();
begin
  delete from auth.sessions where id = p_id and user_id = u;
  perform app.emit(array[u], 'session_revoked', jsonb_build_object('id', p_id));
end $$;
create function public.delete_account() returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.me(); c uuid;
begin
  -- keep groups administrable
  for c in select conversation_id from public.conversation_members where user_id = u and role = 'admin' loop
    perform app.leave(c, u);
  end loop;
  delete from public.conversations where kind = 'direct' and id in (select conversation_id from public.conversation_members where user_id = u);
  delete from auth.users where id = u;
end $$;

create function public.set_pin(p_pin text) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.me();
begin
  if p_pin !~ '^\d{6}$' then perform app.fail('bad_pin'); end if;
  insert into public.two_step (user_id, pin_hash) values (u, extensions.crypt(p_pin, extensions.gen_salt('bf', 10)))
  on conflict (user_id) do update set pin_hash = excluded.pin_hash, failures = 0, locked_until = null;
  insert into public.verified_sessions (session_id, user_id) select id, u from auth.sessions where user_id = u on conflict do nothing;
end $$;
create function public.remove_pin() returns void language sql security definer set search_path = '' as $$
  delete from public.two_step where user_id = app.me() $$;
-- Returns ok | wrong | locked. Never raises on a wrong PIN, so the failure count is kept.
create function public.verify_pin(p_pin text) returns text language plpgsql security definer set search_path = '' as $$
declare u uuid := app.session_user_id(); t public.two_step;
begin
  select * into t from public.two_step where user_id = u for update;
  if t.user_id is null then return 'ok'; end if;
  if t.locked_until > now() then return 'locked'; end if;
  if extensions.crypt(p_pin, t.pin_hash) = t.pin_hash then
    update public.two_step set failures = 0, locked_until = null where user_id = u;
    insert into public.verified_sessions values ((auth.jwt()->>'session_id')::uuid, u) on conflict do nothing;
    return 'ok';
  end if;
  update public.two_step set failures = failures + 1,
    locked_until = case when failures + 1 >= 5 then now() + interval '15 minutes' * power(2, least(failures - 4, 6)) end where user_id = u;
  return 'wrong';
end $$;

create function public.my_storage() returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('total', coalesce(sum((o.metadata->>'size')::bigint), 0), 'count', count(*),
    'by_type', (select coalesce(jsonb_object_agg(t, s), '{}') from (
       select split_part(coalesce(metadata->>'mimetype', 'other/'), '/', 1) t, sum((metadata->>'size')::bigint) s
       from storage.objects where owner_id = auth.uid()::text group by 1) q))
  from storage.objects o where o.owner_id = app.me()::text $$;

create function public.log_error(p_message text, p_context text default null) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.rate('log_error', 30, '1 hour');
  insert into public.client_errors (user_id, message, context) values (app.me(), left(p_message, 500), left(p_context, 1000));
end $$;

-- ───────────── Contacts & safety ─────────────
create function public.get_contacts() returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.contact_id, 'name', c.name, 'phone', c.phone, 'favorite', c.favorite)), '[]')
  from public.contacts c where c.owner_id = app.me() $$;
create function public.get_blocked() returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(blocked_id), '[]') from public.blocked_users where blocker_id = app.me() $$;

-- Numbers in, matches out. Counted per number so the directory cannot be scraped.
create function public.match_phones(p_phones text[]) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := app.me(); n int := coalesce(array_length(p_phones, 1), 0);
begin
  if n = 0 then return '[]'; end if;
  if n > 200 then perform app.fail('too_many'); end if;
  perform app.rate('match_phones', 600, '1 day', n);
  return (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'phone', a.phone, 'display_name', p.display_name)), '[]')
    from auth.users a join public.profiles p on p.id = a.id
    where a.phone = any(array(select regexp_replace(x, '\D', '', 'g') from unnest(p_phones) x)) and p.id <> u and p.suspended_at is null);
end $$;
create function public.save_contact(p_id uuid, p_name text default null, p_phone text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare u uuid := app.me(); ph text := regexp_replace(p_phone, '\D', '', 'g');
begin
  perform app.rate('save_contact', 500, '1 day');
  if not exists (select 1 from public.profiles where id = p_id) then perform app.fail('not_found'); end if;
  -- only store a number that really belongs to them
  if ph is not null and not exists (select 1 from auth.users where id = p_id and phone = ph) then ph := null; end if;
  insert into public.contacts (owner_id, contact_id, name, phone) values (u, p_id, nullif(trim(p_name), ''), ph)
  on conflict (owner_id, contact_id) do update set name = excluded.name, phone = coalesce(excluded.phone, contacts.phone);
end $$;
create function public.remove_contact(p_id uuid) returns void language sql security definer set search_path = '' as $$
  delete from public.contacts where owner_id = app.me() and contact_id = p_id $$;
create function public.set_favorite(p_id uuid, p_on boolean) returns void language sql security definer set search_path = '' as $$
  update public.contacts set favorite = p_on where owner_id = app.me() and contact_id = p_id $$;
create function public.set_block(p_id uuid, p_on boolean) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.me();
begin
  if p_on then insert into public.blocked_users (blocker_id, blocked_id) values (u, p_id) on conflict do nothing;
  else delete from public.blocked_users where blocker_id = u and blocked_id = p_id; end if;
end $$;
create function public.report(p_user uuid, p_reason text, p_details text default '', p_channel uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.rate('report', 20, '1 day');
  insert into public.user_reports (reporter_id, reported_id, channel_id, reason, details) values (app.me(), p_user, p_channel, p_reason, coalesce(p_details, ''));
end $$;

-- ───────────── Conversations ─────────────
create function public.get_conversations(p_id uuid default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := app.me(); rr boolean := (select read_receipts from public.preferences where user_id = u);
begin
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'kind', c.kind, 'name', c.name, 'description', c.description, 'avatar_path', c.avatar_path,
      'community_id', c.community_id, 'created_by', c.created_by, 'created_at', c.created_at,
      'send_perm', c.send_perm, 'edit_perm', c.edit_perm, 'add_perm', c.add_perm, 'disappearing_seconds', c.disappearing_seconds,
      'invite_code', case when cm.role = 'admin' then c.invite_code end,
      'role', cm.role,
      'peer_id', case when c.kind = 'direct' then coalesce((select x.user_id from public.conversation_members x where x.conversation_id = c.id and x.user_id <> u), u) end,
      'members', (select jsonb_agg(jsonb_build_object('id', x.user_id, 'role', x.role, 'd', x.delivered_seq,
                    'r', case when c.kind = 'direct' and not rr then 0 else x.read_seq end)) from public.conversation_members x where x.conversation_id = c.id),
      'pinned_at', p.pinned_at, 'muted_until', p.muted_until, 'archived', p.archived, 'favorite', p.favorite, 'locked', p.locked,
      'marked_unread', p.marked_unread, 'my_read_seq', p.my_read_seq, 'hidden', p.hidden,
      'unread', (select count(*) from (select 1 from public.messages m where m.conversation_id = c.id and m.seq > greatest(p.my_read_seq, p.cleared_seq)
                   and m.sender_id is distinct from u and m.kind <> 'system' and m.deleted_at is null and app.visible(m, u) limit 1000) q),
      'mentioned', exists (select 1 from public.messages m where m.conversation_id = c.id and m.seq > greatest(p.my_read_seq, p.cleared_seq)
                   and u = any(m.mentions) and m.deleted_at is null),
      'last', (select app.msg(m, u) from public.messages m where m.conversation_id = c.id and app.visible(m, u) order by m.seq desc limit 1)
    )), '[]')
  from public.conversation_members cm
  join public.conversations c on c.id = cm.conversation_id
  join public.conversation_prefs p on p.conversation_id = c.id and p.user_id = u
  where cm.user_id = u and (p_id is null or c.id = p_id));
end $$;

create function public.open_direct(p_user uuid) returns uuid language plpgsql security definer set search_path = '' as $$
declare u uuid := app.me(); k text := least(u, p_user)::text || ':' || greatest(u, p_user)::text; c uuid;
begin
  select id into c from public.conversations where direct_key = k;
  if c is null then
    perform app.rate('open_direct', 60, '1 day');
    if not exists (select 1 from public.profiles where id = p_user) then perform app.fail('not_found'); end if;
    insert into public.conversations (kind, direct_key, created_by, disappearing_seconds)
    values ('direct', k, u, (select default_disappearing from public.preferences where user_id = u))
    on conflict (direct_key) do nothing returning id into c;
    if c is null then select id into c from public.conversations where direct_key = k;
    else
      perform app.join_conv(c, u); 
      if p_user <> u then perform app.join_conv(c, p_user); end if;
      update public.conversation_prefs set hidden = true where conversation_id = c;
    end if;
  end if;
  return c;
end $$;

create function public.set_conv_prefs(p_conv uuid, p jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.need_member(p_conv); r public.conversation_prefs;
begin
  select * into r from public.conversation_prefs where conversation_id = p_conv and user_id = u;
  r := jsonb_populate_record(r, p);
  if r.pinned_at is not null and (select count(*) from public.conversation_prefs where user_id = u and pinned_at is not null and conversation_id <> p_conv) >= 5 then
    perform app.fail('pin_limit');
  end if;
  update public.conversation_prefs set pinned_at = r.pinned_at, muted_until = r.muted_until, archived = r.archived, favorite = r.favorite,
    locked = r.locked, marked_unread = r.marked_unread where conversation_id = p_conv and user_id = u;
  perform app.emit(array[u], 'conversation', jsonb_build_object('id', p_conv));
end $$;
create function public.clear_chat(p_conv uuid, p_delete boolean default false) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.need_member(p_conv);
begin
  update public.conversation_prefs set cleared_seq = app.max_seq(p_conv), my_read_seq = app.max_seq(p_conv), marked_unread = false,
    hidden = p_delete and (select kind = 'direct' from public.conversations where id = p_conv),
    pinned_at = case when p_delete then null else pinned_at end
  where conversation_id = p_conv and user_id = u;
  perform app.emit(array[u], 'cleared', jsonb_build_object('id', p_conv));
end $$;
create function public.set_disappearing(p_conv uuid, p_seconds int) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.need_member(p_conv); c public.conversations;
begin
  select * into c from public.conversations where id = p_conv;
  if c.kind <> 'direct' and c.edit_perm = 'admins' and not app.is_admin(p_conv, u) then perform app.fail('admins_only'); end if;
  update public.conversations set disappearing_seconds = p_seconds where id = p_conv;
  perform app.sys(p_conv, u, 'disappearing', '{}', p_seconds::text);
  perform app.changed(p_conv);
end $$;

-- ───────────── Messages ─────────────
create function public.send_message(p_id uuid, p_conv uuid, p_kind text, p_body text default '', p_media jsonb default null, p_meta jsonb default null,
  p_reply_to uuid default null, p_mentions uuid[] default '{}', p_view_once boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := app.need_member(p_conv); c public.conversations; m public.messages; peer uuid; silent boolean := false;
begin
  select * into m from public.messages where id = p_id;
  if m.id is not null then                                      -- retry of a message we already have
    if m.sender_id is distinct from u then perform app.fail('duplicate_id'); end if;
    return app.msg(m, u);
  end if;
  perform app.rate('send', 90, '1 minute');
  select * into c from public.conversations where id = p_conv;
  if c.send_perm = 'admins' and not app.is_admin(p_conv, u) then perform app.fail('admins_only'); end if;
  if c.kind = 'direct' then
    select user_id into peer from public.conversation_members where conversation_id = p_conv and user_id <> u;
    if peer is not null and app.blocked(u, peer) then perform app.fail('you_blocked'); end if;
    silent := peer is not null and app.blocked(peer, u);
  end if;
  if p_kind = 'system' then perform app.fail('bad_kind'); end if;
  if p_kind = 'text' and trim(p_body) = '' then perform app.fail('empty'); end if;
  if p_kind in ('image','video','audio','voice','document','sticker','gif') then
    if p_media is null then perform app.fail('bad_media'); end if;
    perform app.check_media(p_media, u);
  elsif p_media is not null then perform app.fail('bad_media'); end if;
  if p_kind = 'poll' and (jsonb_typeof(p_meta->'options') is distinct from 'array' or jsonb_array_length(p_meta->'options') not between 2 and 12
      or coalesce(trim(p_meta->>'question'), '') = '') then perform app.fail('bad_poll'); end if;
  if p_kind in ('location','live_location') and not coalesce((p_meta->>'lat')::float between -90 and 90 and (p_meta->>'lng')::float between -180 and 180, false) then
    perform app.fail('bad_location'); end if;
  if p_kind = 'live_location' and not coalesce((p_meta->>'until')::timestamptz between now() and now() + interval '8 hours 5 minutes', false) then
    perform app.fail('bad_location'); end if;
  if p_kind = 'contact' and not exists (select 1 from public.profiles where id = (p_meta->>'user_id')::uuid) then perform app.fail('not_found'); end if;
  if p_reply_to is not null and not exists (select 1 from public.messages where id = p_reply_to and conversation_id = p_conv) then p_reply_to := null; end if;

  insert into public.messages (id, conversation_id, sender_id, kind, body, media, meta, view_once, reply_to, mentions, expires_at)
  values (p_id, p_conv, u, p_kind, p_body, p_media, p_meta, p_view_once and p_kind in ('image','video'), p_reply_to,
    array(select x from unnest(p_mentions) x where app.is_member(p_conv, x)),
    case when c.disappearing_seconds > 0 then now() + make_interval(secs => c.disappearing_seconds) end)
  returning * into m;
  perform app.after_send(m, silent, peer);
  return app.msg(m, u);
end $$;

create function app.after_send(m public.messages, silent boolean, peer uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  if silent then insert into public.message_hidden values (m.id, peer); end if;
  update public.conversation_members set read_seq = m.seq, delivered_seq = m.seq where conversation_id = m.conversation_id and user_id = m.sender_id;
  update public.conversation_prefs set my_read_seq = m.seq, marked_unread = false where conversation_id = m.conversation_id and user_id = m.sender_id;
  update public.conversation_prefs set hidden = false where conversation_id = m.conversation_id and hidden and (not silent or user_id = m.sender_id);
  perform app.emit_msg(m.id, 'message');
end $$;

-- Forwarding reuses the stored file, so nothing is re-uploaded; the read policy follows the new message.
create function public.forward_message(p_src uuid, p_conv uuid, p_id uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.messages := app.need_msg(p_src); u uuid := app.need_member(p_conv); c public.conversations; m public.messages; peer uuid; silent boolean := false;
begin
  select * into m from public.messages where id = p_id and sender_id = u;
  if m.id is not null then return app.msg(m, u); end if;
  if s.deleted_at is not null or s.view_once or s.kind in ('system','live_location','poll') then perform app.fail('cannot_forward'); end if;
  perform app.rate('send', 90, '1 minute');
  select * into c from public.conversations where id = p_conv;
  if c.send_perm = 'admins' and not app.is_admin(p_conv, u) then perform app.fail('admins_only'); end if;
  if c.kind = 'direct' then
    select user_id into peer from public.conversation_members where conversation_id = p_conv and user_id <> u;
    if peer is not null and app.blocked(u, peer) then perform app.fail('you_blocked'); end if;
    silent := peer is not null and app.blocked(peer, u);
  end if;
  insert into public.messages (id, conversation_id, sender_id, kind, body, media, meta, forwarded, expires_at)
  values (p_id, p_conv, u, s.kind, s.body, s.media, s.meta, true,
    case when c.disappearing_seconds > 0 then now() + make_interval(secs => c.disappearing_seconds) end) returning * into m;
  perform app.after_send(m, silent, peer);
  return app.msg(m, u);
end $$;

create function public.get_messages(p_conv uuid, p_before bigint default null, p_limit int default 40, p_around bigint default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u uuid := app.need_member(p_conv);
begin
  return (select coalesce(jsonb_agg(app.msg(m, u) order by m.seq), '[]') from (
    select * from public.messages x where x.conversation_id = p_conv and (p_before is null or x.seq < p_before)
      and (p_around is null or x.seq >= p_around) and app.visible(x, u)
    order by x.seq desc limit least(p_limit, case when p_around is null then 100 else 1000 end)) q join public.messages m on m.id = q.id);
end $$;

create function public.mark_read(p_conv uuid, p_seq bigint) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.need_member(p_conv); rr boolean; s bigint := least(p_seq, app.max_seq(p_conv)); k text;
begin
  select kind into k from public.conversations where id = p_conv;
  select read_receipts or k <> 'direct' into rr from public.preferences where user_id = u;
  update public.conversation_prefs set my_read_seq = greatest(my_read_seq, s), marked_unread = false
    where conversation_id = p_conv and user_id = u and (my_read_seq < s or marked_unread);
  if found then perform app.emit(array[u], 'read_self', jsonb_build_object('id', p_conv, 'seq', s)); end if;
  update public.conversation_members set delivered_seq = greatest(delivered_seq, s), read_seq = case when rr then greatest(read_seq, s) else read_seq end
    where conversation_id = p_conv and user_id = u and (delivered_seq < s or (rr and read_seq < s));
  if found then perform app.emit_receipt(p_conv, u); end if;
end $$;
create function app.emit_receipt(c uuid, u uuid) returns void language plpgsql security definer set search_path = '' as $$
declare cm public.conversation_members; k text;
begin
  select * into cm from public.conversation_members where conversation_id = c and user_id = u;
  select kind into k from public.conversations where id = c;
  perform app.emit(array(select m.user_id from public.conversation_members m join public.preferences p on p.user_id = m.user_id
      where m.conversation_id = c and m.user_id <> u and (k <> 'direct' or p.read_receipts)), 'receipt',
    jsonb_build_object('id', c, 'user_id', u, 'd', cm.delivered_seq, 'r', cm.read_seq));
  perform app.emit(array(select m.user_id from public.conversation_members m join public.preferences p on p.user_id = m.user_id
      where m.conversation_id = c and m.user_id <> u and k = 'direct' and not p.read_receipts), 'receipt',
    jsonb_build_object('id', c, 'user_id', u, 'd', cm.delivered_seq, 'r', 0));
end $$;
-- Called when a device comes online or receives a message. No argument = everything waiting.
create function public.mark_delivered(p_conv uuid default null) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.me(); r record;
begin
  for r in update public.conversation_members cm set delivered_seq = x.s
    from (select m.conversation_id c, max(m.seq) s from public.messages m join public.conversation_members me on me.conversation_id = m.conversation_id and me.user_id = u
          where (p_conv is null or m.conversation_id = p_conv) and m.seq > me.delivered_seq
            and not exists (select 1 from public.message_hidden h where h.message_id = m.id and h.user_id = u) group by 1) x
    where cm.conversation_id = x.c and cm.user_id = u returning cm.conversation_id
  loop perform app.emit_receipt(r.conversation_id, u); end loop;
end $$;

create function public.typing(p_conv uuid, p_state text) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.need_member(p_conv);
begin
  if p_state not in ('typing','recording','idle') then return; end if;
  perform app.rate('typing', 60, '1 minute');
  perform app.emit(array(select x from unnest(app.members(p_conv)) x where x <> u and not app.blocked(x, u) and not app.blocked(u, x)), 'typing',
    jsonb_build_object('id', p_conv, 'user_id', u, 'state', p_state));
end $$;

create function public.edit_message(p_id uuid, p_body text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare m public.messages := app.need_msg(p_id);
begin
  if m.sender_id is distinct from auth.uid() or m.deleted_at is not null or m.kind not in ('text','image','video','document','gif') or m.forwarded then perform app.fail('cannot_edit'); end if;
  if m.created_at < now() - interval '15 minutes' then perform app.fail('too_late'); end if;
  if m.kind = 'text' and trim(p_body) = '' then perform app.fail('empty'); end if;
  update public.messages set body = p_body, edited_at = now() where id = p_id;
  return app.emit_msg(p_id);
end $$;
create function public.delete_messages(p_ids uuid[], p_everyone boolean) returns void language plpgsql security definer set search_path = '' as $$
declare i uuid; m public.messages; u uuid := app.me();
begin
  foreach i in array p_ids[1:100] loop
    m := app.need_msg(i);
    if p_everyone then
      if m.deleted_at is not null then continue; end if;
      if m.kind = 'system' or not ((m.sender_id = u and m.created_at > now() - interval '2 days')
         or (app.is_admin(m.conversation_id, u) and (select kind <> 'direct' from public.conversations where id = m.conversation_id))) then
        perform app.fail('cannot_delete'); end if;
      update public.messages set deleted_at = now(), body = '', media = null, meta = null, mentions = '{}' where id = i;
      delete from public.message_reactions where message_id = i;
      delete from public.poll_votes where message_id = i;
      perform app.emit_msg(i);
    else insert into public.message_hidden values (i, u) on conflict do nothing;
      perform app.emit(array[u], 'hidden', jsonb_build_object('id', i, 'conversation_id', m.conversation_id)); end if;
  end loop;
end $$;
create function public.react(p_id uuid, p_emoji text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare m public.messages := app.need_msg(p_id); u uuid := auth.uid();
begin
  if m.deleted_at is not null or m.kind = 'system' then perform app.fail('not_found'); end if;
  perform app.rate('react', 60, '1 minute');
  if p_emoji is null then delete from public.message_reactions where message_id = p_id and user_id = u;
  else insert into public.message_reactions (message_id, user_id, emoji) values (p_id, u, p_emoji)
    on conflict (message_id, user_id) do update set emoji = excluded.emoji, created_at = now(); end if;
  return app.emit_msg(p_id);
end $$;
create function public.vote(p_id uuid, p_options int[]) returns jsonb language plpgsql security definer set search_path = '' as $$
declare m public.messages := app.need_msg(p_id); u uuid := auth.uid();
begin
  if m.kind <> 'poll' or m.deleted_at is not null then perform app.fail('not_found'); end if;
  if not coalesce((m.meta->>'multi')::boolean, false) and array_length(p_options, 1) > 1 then perform app.fail('bad_poll'); end if;
  if exists (select 1 from unnest(p_options) o where o < 0 or o >= jsonb_array_length(m.meta->'options')) then perform app.fail('bad_poll'); end if;
  delete from public.poll_votes where message_id = p_id and user_id = u;
  insert into public.poll_votes select distinct p_id, u, o from unnest(p_options) o;
  return app.emit_msg(p_id);
end $$;
create function public.star(p_ids uuid[], p_on boolean) returns void language plpgsql security definer set search_path = '' as $$
declare i uuid;
begin
  foreach i in array p_ids[1:100] loop
    perform app.need_msg(i);
    if p_on then insert into public.message_stars (message_id, user_id) values (i, auth.uid()) on conflict do nothing;
    else delete from public.message_stars where message_id = i and user_id = auth.uid(); end if;
  end loop;
end $$;
create function public.get_starred() returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(app.msg(m, s.user_id) order by s.created_at desc), '[]') from public.message_stars s join public.messages m on m.id = s.message_id
  where s.user_id = app.me() and app.is_member(m.conversation_id, s.user_id) and app.visible(m, s.user_id) and m.deleted_at is null $$;
create function public.search_messages(p_q text, p_conv uuid default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := app.me();
begin
  if char_length(trim(p_q)) < 2 then return '[]'; end if;
  perform app.rate('search', 60, '1 minute');
  return (select coalesce(jsonb_agg(app.msg(q.m, u) order by (q.m).seq desc), '[]') from (
    select x as m from public.messages x join public.conversation_prefs p on p.conversation_id = x.conversation_id and p.user_id = u
    where (x.conversation_id = p_conv or (p_conv is null and not p.locked)) and x.body ilike app.like_q(trim(p_q))
      and x.deleted_at is null and x.kind <> 'system' and app.visible(x, u) order by x.seq desc limit 60) q);
end $$;
create function public.get_media(p_conv uuid, p_type text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := app.need_member(p_conv);
begin
  return (select coalesce(jsonb_agg(app.msg(q.m, u) order by (q.m).seq desc), '[]') from (
    select x as m from public.messages x where x.conversation_id = p_conv and x.deleted_at is null and not x.view_once and app.visible(x, u)
      and case p_type when 'media' then x.kind in ('image','video','gif') when 'docs' then x.kind in ('document','audio')
               else x.kind = 'text' and x.body ~* 'https?://' end
    order by x.seq desc limit 200) q);
end $$;
create function public.open_view_once(p_id uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare m public.messages := app.need_msg(p_id);
begin
  if not m.view_once or m.deleted_at is not null or m.sender_id = auth.uid() then perform app.fail('not_found'); end if;
  insert into public.view_once_opens (message_id, user_id) values (p_id, auth.uid()) on conflict do nothing;
  if not found then perform app.fail('already_opened'); end if;
  perform app.emit_msg(p_id);
  return m.media;
end $$;
create function public.update_live_location(p_id uuid, p_lat float, p_lng float, p_stop boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.messages := app.need_msg(p_id);
begin
  if m.kind <> 'live_location' or m.sender_id <> auth.uid() or (m.meta->>'until')::timestamptz < now() then perform app.fail('not_found'); end if;
  update public.messages set meta = m.meta || jsonb_build_object('lat', p_lat, 'lng', p_lng, 'at', now())
    || case when p_stop then jsonb_build_object('until', now()) else '{}'::jsonb end where id = p_id;
  perform app.emit_msg(p_id);
end $$;
