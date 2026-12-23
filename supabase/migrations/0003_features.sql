-- ───────────── Groups ─────────────
create function app.can_add(actor uuid, target uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.preferences p where p.user_id = target and (p.group_add = 'everyone' or app.has_contact(target, actor)))
    and not app.blocked(target, actor) $$;

create function app.leave(c uuid, u uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.conversation_members where conversation_id = c and user_id = u;
  if not found then return; end if;
  -- never leave a group without an administrator
  if not exists (select 1 from public.conversation_members where conversation_id = c and role = 'admin') then
    update public.conversation_members set role = 'admin' where conversation_id = c
      and user_id = (select user_id from public.conversation_members where conversation_id = c order by joined_at limit 1);
  end if;
  if not exists (select 1 from public.conversation_members where conversation_id = c) then delete from public.conversations where id = c; end if;
end $$;

-- Community members always belong to its announcement group.
create function app.join_community(cid uuid, u uuid, r text default 'member') returns void language plpgsql security definer set search_path = '' as $$
declare a uuid := (select id from public.conversations where community_id = cid and kind = 'announcement');
begin
  insert into public.community_members (community_id, user_id, role) values (cid, u, r) on conflict do nothing;
  if a is not null then perform app.join_conv(a, u, r); perform app.changed(a); end if;
end $$;

create function public.create_group(p_name text, p_members uuid[], p_description text default '', p_avatar text default null, p_community uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := app.me(); c uuid; t uuid; added uuid[] := '{}'; skipped uuid[] := '{}';
begin
  perform app.rate('create_group', 30, '1 day');
  perform app.check_avatar(p_avatar, u);
  if p_community is not null and not exists (select 1 from public.community_members m join public.communities k on k.id = m.community_id
      where m.community_id = p_community and m.user_id = u and (m.role = 'admin' or k.members_can_add_groups)) then perform app.fail('admins_only'); end if;
  insert into public.conversations (kind, name, description, avatar_path, created_by, community_id)
  values ('group', trim(p_name), coalesce(p_description, ''), p_avatar, u, p_community) returning id into c;
  perform app.join_conv(c, u, 'admin');
  foreach t in array coalesce(p_members, '{}') loop
    if t = u then continue; end if;
    if app.can_add(u, t) then perform app.join_conv(c, t); added := added || t;
      if p_community is not null then perform app.join_community(p_community, t); end if;
    else skipped := skipped || t; end if;
  end loop;
  perform app.sys(c, u, 'created', '{}', trim(p_name));
  if array_length(added, 1) > 0 then perform app.sys(c, u, 'added', added); end if;
  perform app.changed(c);
  return jsonb_build_object('id', c, 'skipped', to_jsonb(skipped));
end $$;

create function public.update_group(p_conv uuid, p jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.need_member(p_conv); c public.conversations; r public.conversations; adm boolean := app.is_admin(p_conv, auth.uid());
begin
  select * into c from public.conversations where id = p_conv;
  if c.kind = 'direct' then perform app.fail('not_found'); end if;
  r := jsonb_populate_record(c, p);
  if c.edit_perm = 'admins' and not adm then perform app.fail('admins_only'); end if;
  if (r.send_perm, r.edit_perm, r.add_perm) is distinct from (c.send_perm, c.edit_perm, c.add_perm) and (not adm or c.kind = 'announcement') then perform app.fail('admins_only'); end if;
  if r.avatar_path is distinct from c.avatar_path then perform app.check_avatar(r.avatar_path, u); end if;
  update public.conversations set name = trim(r.name), description = r.description, avatar_path = r.avatar_path,
    send_perm = r.send_perm, edit_perm = r.edit_perm, add_perm = r.add_perm where id = p_conv;
  if r.name <> c.name then perform app.sys(p_conv, u, 'renamed', '{}', r.name); end if;
  if r.description <> c.description then perform app.sys(p_conv, u, 'description'); end if;
  if r.avatar_path is distinct from c.avatar_path then perform app.sys(p_conv, u, 'photo'); end if;
  if r.send_perm <> c.send_perm then perform app.sys(p_conv, u, 'send_perm', '{}', r.send_perm); end if;
  perform app.changed(p_conv);
end $$;

create function public.add_members(p_conv uuid, p_users uuid[]) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := app.need_member(p_conv); c public.conversations; t uuid; added uuid[] := '{}'; skipped uuid[] := '{}';
begin
  select * into c from public.conversations where id = p_conv;
  if c.kind <> 'group' then perform app.fail('not_found'); end if;
  if c.add_perm = 'admins' and not app.is_admin(p_conv, u) then perform app.fail('admins_only'); end if;
  perform app.rate('add_members', 500, '1 day', coalesce(array_length(p_users, 1), 1));
  foreach t in array p_users loop
    if app.can_add(u, t) then
      if app.join_conv(p_conv, t) then added := added || t;
        if c.community_id is not null then perform app.join_community(c.community_id, t); end if; end if;
    else skipped := skipped || t; end if;
  end loop;
  if array_length(added, 1) > 0 then perform app.sys(p_conv, u, 'added', added); perform app.changed(p_conv); end if;
  return jsonb_build_object('added', to_jsonb(added), 'skipped', to_jsonb(skipped));
end $$;
create function public.remove_member(p_conv uuid, p_user uuid) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.need_admin(p_conv);
begin
  if (select kind from public.conversations where id = p_conv) <> 'group' then perform app.fail('not_found'); end if;
  if not app.is_member(p_conv, p_user) then return; end if;
  perform app.leave(p_conv, p_user);
  perform app.emit(array[p_user], 'removed', jsonb_build_object('id', p_conv));
  perform app.sys(p_conv, u, 'removed', array[p_user]);
  perform app.changed(p_conv);
end $$;
create function public.set_role(p_conv uuid, p_user uuid, p_admin boolean) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.need_admin(p_conv);
begin
  if not p_admin and (select count(*) from public.conversation_members where conversation_id = p_conv and role = 'admin') <= 1
     and app.is_admin(p_conv, p_user) then perform app.fail('last_admin'); end if;
  update public.conversation_members set role = case when p_admin then 'admin' else 'member' end where conversation_id = p_conv and user_id = p_user;
  perform app.sys(p_conv, u, case when p_admin then 'promoted' else 'demoted' end, array[p_user]);
  perform app.changed(p_conv);
end $$;
create function public.leave_group(p_conv uuid) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.need_member(p_conv);
begin
  if (select kind from public.conversations where id = p_conv) <> 'group' then perform app.fail('not_found'); end if;
  perform app.leave(p_conv, u);
  if exists (select 1 from public.conversations where id = p_conv) then perform app.sys(p_conv, u, 'left'); perform app.changed(p_conv); end if;
  perform app.emit(array[u], 'removed', jsonb_build_object('id', p_conv));
end $$;
create function public.reset_invite(p_conv uuid, p_revoke boolean default false) returns text language plpgsql security definer set search_path = '' as $$
declare u uuid := app.need_admin(p_conv); k text := case when not p_revoke then app.code() end;
begin
  if (select kind from public.conversations where id = p_conv) <> 'group' then perform app.fail('not_found'); end if;
  update public.conversations set invite_code = k where id = p_conv;
  perform app.changed(p_conv);
  return k;
end $$;
create function public.preview_invite(p_code text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := app.me(); r jsonb;
begin
  perform app.rate('invite', 60, '1 hour');
  select jsonb_build_object('type', 'group', 'id', c.id, 'name', c.name, 'description', c.description, 'avatar_path', c.avatar_path,
    'members', cardinality(app.members(c.id)), 'joined', app.is_member(c.id, u)) into r from public.conversations c where c.invite_code = p_code;
  if r is null then select jsonb_build_object('type', 'community', 'id', c.id, 'name', c.name, 'description', c.description, 'avatar_path', c.avatar_path,
    'members', (select count(*) from public.community_members m where m.community_id = c.id),
    'joined', exists (select 1 from public.community_members m where m.community_id = c.id and m.user_id = u)) into r from public.communities c where c.invite_code = p_code; end if;
  if r is null then perform app.fail('invalid_invite'); end if;
  return r;
end $$;
create function public.join_invite(p_code text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := app.me(); c public.conversations; k uuid;
begin
  perform app.rate('invite', 60, '1 hour');
  select * into c from public.conversations where invite_code = p_code;
  if c.id is not null then
    if app.join_conv(c.id, u) then
      if c.community_id is not null then perform app.join_community(c.community_id, u); end if;
      perform app.sys(c.id, u, 'joined'); perform app.changed(c.id); end if;
    return jsonb_build_object('type', 'group', 'id', c.id);
  end if;
  select id into k from public.communities where invite_code = p_code;
  if k is null then perform app.fail('invalid_invite'); end if;
  perform app.join_community(k, u);
  return jsonb_build_object('type', 'community', 'id', k);
end $$;

-- ───────────── Communities ─────────────
create function app.need_cadmin(k uuid) returns uuid language plpgsql stable security definer set search_path = '' as $$
declare u uuid := app.me();
begin if not exists (select 1 from public.community_members where community_id = k and user_id = u and role = 'admin') then perform app.fail('admins_only'); end if; return u; end $$;
create function public.create_community(p_name text, p_description text default '', p_avatar text default null) returns uuid language plpgsql security definer set search_path = '' as $$
declare u uuid := app.me(); k uuid; c uuid;
begin
  perform app.rate('create_group', 30, '1 day');
  perform app.check_avatar(p_avatar, u);
  insert into public.communities (name, description, avatar_path, created_by) values (trim(p_name), coalesce(p_description, ''), p_avatar, u) returning id into k;
  insert into public.conversations (kind, name, description, avatar_path, created_by, community_id, send_perm, edit_perm, add_perm)
  values ('announcement', trim(p_name), coalesce(p_description, ''), p_avatar, u, k, 'admins', 'admins', 'admins') returning id into c;
  perform app.join_community(k, u, 'admin');
  perform app.sys(c, u, 'community_created', '{}', trim(p_name));
  return k;
end $$;
create function public.get_communities() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := app.me();
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'name', k.name, 'description', k.description, 'avatar_path', k.avatar_path,
    'role', cm.role, 'members_can_add_groups', k.members_can_add_groups, 'invite_code', case when cm.role = 'admin' then k.invite_code end,
    'members', (select jsonb_agg(jsonb_build_object('id', m.user_id, 'role', m.role)) from public.community_members m where m.community_id = k.id),
    'groups', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'name', c.name, 'avatar_path', c.avatar_path,
        'members', cardinality(app.members(c.id)), 'joined', app.is_member(c.id, u)) order by c.kind, c.name), '[]') from public.conversations c where c.community_id = k.id)
    ) order by k.name), '[]')
  from public.community_members cm join public.communities k on k.id = cm.community_id where cm.user_id = u);
end $$;
create function public.update_community(p_id uuid, p jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.need_cadmin(p_id); r public.communities; a uuid;
begin
  select * into r from public.communities where id = p_id;
  r := jsonb_populate_record(r, p - 'invite_code');
  if p ? 'avatar_path' then perform app.check_avatar(r.avatar_path, u); end if;
  update public.communities set name = trim(r.name), description = r.description, avatar_path = r.avatar_path, members_can_add_groups = r.members_can_add_groups where id = p_id;
  update public.conversations set name = trim(r.name), avatar_path = r.avatar_path where community_id = p_id and kind = 'announcement' returning id into a;
  perform app.changed(a);
end $$;
create function public.community_invite(p_id uuid, p_revoke boolean default false) returns text language plpgsql security definer set search_path = '' as $$
declare u uuid := app.need_cadmin(p_id); k text := case when not p_revoke then app.code() end;
begin update public.communities set invite_code = k where id = p_id; return k; end $$;
create function public.community_link_group(p_id uuid, p_conv uuid, p_link boolean) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.need_cadmin(p_id); t uuid;
begin
  if p_link then
    perform app.need_admin(p_conv);
    update public.conversations set community_id = p_id where id = p_conv and kind = 'group' and community_id is null;
    if not found then perform app.fail('already_linked'); end if;
    foreach t in array app.members(p_conv) loop perform app.join_community(p_id, t); end loop;
  else update public.conversations set community_id = null where id = p_conv and kind = 'group' and community_id = p_id; end if;
  perform app.changed(p_conv);
end $$;
create function public.community_join_group(p_conv uuid) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.me();
begin
  if not exists (select 1 from public.conversations c join public.community_members m on m.community_id = c.community_id and m.user_id = u where c.id = p_conv) then perform app.fail('not_a_member'); end if;
  if app.join_conv(p_conv, u) then perform app.sys(p_conv, u, 'joined'); perform app.changed(p_conv); end if;
end $$;
create function app.drop_from_community(k uuid, u uuid) returns void language plpgsql security definer set search_path = '' as $$
declare c uuid;
begin
  if (select count(*) from public.community_members where community_id = k and role = 'admin' and user_id <> u) = 0
     and (select count(*) from public.community_members where community_id = k) > 1 then perform app.fail('last_admin'); end if;
  for c in select id from public.conversations where community_id = k and app.is_member(id, u) loop
    perform app.leave(c, u);
    perform app.emit(array[u], 'removed', jsonb_build_object('id', c));
    perform app.changed(c);
  end loop;
  delete from public.community_members where community_id = k and user_id = u;
  if not exists (select 1 from public.community_members where community_id = k) then delete from public.communities where id = k; end if;
end $$;
create function public.leave_community(p_id uuid) returns void language sql security definer set search_path = '' as $$ select app.drop_from_community(p_id, app.me()) $$;
create function public.community_member(p_id uuid, p_user uuid, p_action text) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.need_cadmin(p_id); r text := case p_action when 'promote' then 'admin' else 'member' end;
begin
  if p_action = 'remove' then perform app.drop_from_community(p_id, p_user); return; end if;
  if r = 'member' and (select count(*) from public.community_members where community_id = p_id and role = 'admin') <= 1 then perform app.fail('last_admin'); end if;
  update public.community_members set role = r where community_id = p_id and user_id = p_user;
  update public.conversation_members m set role = r from public.conversations c where c.id = m.conversation_id and c.community_id = p_id and c.kind = 'announcement' and m.user_id = p_user;
end $$;

-- ───────────── Calls (WebRTC signalling) ─────────────
create function app.call_json(p uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', c.id, 'conversation_id', c.conversation_id, 'caller_id', c.caller_id, 'video', c.video,
    'created_at', c.created_at, 'answered_at', c.answered_at, 'ended_at', c.ended_at,
    'participants', (select jsonb_agg(jsonb_build_object('id', p.user_id, 'state', p.state)) from public.call_participants p where p.call_id = c.id))
  from public.calls c where c.id = p $$;
create function app.emit_call(p uuid) returns void language sql security definer set search_path = '' as $$
  select app.emit(array(select user_id from public.call_participants where call_id = p), 'call', app.call_json(p)) $$;
create function public.start_call(p_conv uuid, p_video boolean) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := app.need_member(p_conv); c uuid; k text := (select kind from public.conversations where id = p_conv); n int;
begin
  perform app.rate('start_call', 20, '10 minutes');
  if k = 'announcement' then perform app.fail('not_found'); end if;
  if k = 'direct' and exists (select 1 from unnest(app.members(p_conv)) x where app.blocked(u, x)) then perform app.fail('you_blocked'); end if;
  if cardinality(app.members(p_conv)) > 8 then perform app.fail('call_too_big'); end if;
  insert into public.calls (conversation_id, caller_id, video) values (p_conv, u, p_video) returning id into c;
  insert into public.call_participants (call_id, user_id, state)
    select c, x, case when x = u then 'joined' else 'ringing' end from unnest(app.members(p_conv)) x where x = u or not app.blocked(x, u);
  perform app.emit_call(c);
  return app.call_json(c);
end $$;
create function app.need_call(p uuid) returns public.calls language plpgsql stable security definer set search_path = '' as $$
declare u uuid := app.me(); c public.calls;
begin
  select * into c from public.calls where id = p and exists (select 1 from public.call_participants x where x.call_id = p and x.user_id = u);
  if c.id is null then perform app.fail('not_found'); end if;
  return c;
end $$;
create function public.join_call(p_call uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare c public.calls := app.need_call(p_call);
begin
  if c.ended_at is not null then perform app.fail('call_ended'); end if;
  update public.call_participants set state = 'joined' where call_id = p_call and user_id = auth.uid();
  update public.calls set answered_at = coalesce(answered_at, now()) where id = p_call;
  perform app.emit_call(p_call);
  return app.call_json(p_call);
end $$;
create function public.leave_call(p_call uuid) returns void language plpgsql security definer set search_path = '' as $$
declare c public.calls := app.need_call(p_call); joined int; ringing int;
begin
  if c.ended_at is not null then return; end if;
  update public.call_participants set state = case when state = 'joined' then 'left' else 'declined' end
    where call_id = p_call and user_id = auth.uid() and state in ('joined','ringing');
  select count(*) filter (where state = 'joined'), count(*) filter (where state = 'ringing') into joined, ringing from public.call_participants where call_id = p_call;
  if joined = 0 or (joined = 1 and (ringing = 0 or c.answered_at is not null)) then
    update public.call_participants set state = case state when 'ringing' then 'missed' else 'left' end where call_id = p_call and state in ('ringing','joined');
    update public.calls set ended_at = now() where id = p_call;
  end if;
  perform app.emit_call(p_call);
end $$;
create function public.signal(p_call uuid, p_to uuid, p_data jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare c public.calls := app.need_call(p_call);
begin
  perform app.rate('signal', 1200, '1 minute');
  if c.ended_at is not null or pg_column_size(p_data) > 100000
     or not exists (select 1 from public.call_participants where call_id = p_call and user_id = p_to and state = 'joined')
     or not exists (select 1 from public.call_participants where call_id = p_call and user_id = auth.uid() and state = 'joined') then return; end if;
  perform app.emit(array[p_to], 'signal', jsonb_build_object('call_id', p_call, 'from', auth.uid(), 'data', p_data));
end $$;
create function public.get_calls() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := app.me();
begin
  return (select coalesce(jsonb_agg(q.j), '[]') from (select app.call_json(p.call_id) j from public.call_participants p join public.calls c on c.id = p.call_id
    where p.user_id = u and not p.hidden and app.is_member(c.conversation_id, u) order by c.created_at desc limit 100) q);
end $$;
create function public.clear_calls() returns void language sql security definer set search_path = '' as $$
  update public.call_participants set hidden = true where user_id = app.me() $$;

-- ───────────── Status ─────────────
create function app.status_json(s public.statuses, u uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', s.id, 'user_id', s.user_id, 'kind', s.kind, 'body', s.body, 'background', s.background, 'media', s.media,
    'created_at', s.created_at, 'expires_at', s.expires_at,
    'seen', exists (select 1 from public.status_views v where v.status_id = s.id and v.user_id = u),
    'views', case when s.user_id = u then (select coalesce(jsonb_agg(jsonb_build_object('user_id', v.user_id, 'at', v.viewed_at, 'reaction', v.reaction) order by v.viewed_at desc), '[]')
      from public.status_views v join public.preferences p on p.user_id = v.user_id where v.status_id = s.id and p.read_receipts) end) $$;
create function public.post_status(p_kind text, p_body text default '', p_background text default null, p_media jsonb default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare u uuid := app.me(); i uuid;
begin
  perform app.rate('post_status', 50, '1 day');
  if (p_kind = 'text') <> (p_media is null) or (p_kind = 'text' and trim(p_body) = '') then perform app.fail('bad_media'); end if;
  perform app.check_media(p_media, u);
  insert into public.statuses (user_id, kind, body, background, media) values (u, p_kind, p_body, p_background, p_media) returning id into i;
  perform app.emit(array(select c.contact_id from public.contacts c where c.owner_id = u and app.can_view_status(u, c.contact_id)) || u, 'status', jsonb_build_object('user_id', u));
  return i;
end $$;
create function public.get_statuses() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := app.me();
begin
  return jsonb_build_object('statuses', (select coalesce(jsonb_agg(app.status_json(s, u) order by s.created_at), '[]') from public.statuses s
      where s.expires_at > now() and (s.user_id = u or s.user_id in (select contact_id from public.contacts where owner_id = u)) and app.can_view_status(s.user_id, u)),
    'muted', (select coalesce(jsonb_agg(muted_id), '[]') from public.status_mutes where user_id = u));
end $$;
create function public.view_status(p_id uuid, p_reaction text default null) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.me(); s public.statuses;
begin
  select * into s from public.statuses where id = p_id and expires_at > now();
  if s.id is null or not app.can_view_status(s.user_id, u) then perform app.fail('not_found'); end if;
  if s.user_id = u then return; end if;
  insert into public.status_views (status_id, user_id, reaction) values (p_id, u, p_reaction)
  on conflict (status_id, user_id) do update set reaction = coalesce(excluded.reaction, status_views.reaction);
  perform app.emit(array[s.user_id], 'status', jsonb_build_object('user_id', s.user_id));
end $$;
create function public.delete_status(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.me();
begin
  delete from public.statuses where id = p_id and user_id = u;
  perform app.emit(array(select contact_id from public.contacts where owner_id = u) || u, 'status', jsonb_build_object('user_id', u));
end $$;
create function public.mute_status(p_user uuid, p_on boolean) returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_on then insert into public.status_mutes values (app.me(), p_user) on conflict do nothing;
  else delete from public.status_mutes where user_id = app.me() and muted_id = p_user; end if;
end $$;

-- ───────────── Channels ─────────────
create function app.channel_json(c public.channels, u uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', c.id, 'name', c.name, 'description', c.description, 'avatar_path', c.avatar_path, 'owner', c.owner_id = u,
    'followers', (select count(*) from public.channel_followers f where f.channel_id = c.id),
    'role', (select f.role from public.channel_followers f where f.channel_id = c.id and f.user_id = u),
    'last', (select jsonb_build_object('body', left(p.body, 120), 'has_media', p.media is not null, 'created_at', p.created_at) from public.channel_posts p where p.channel_id = c.id order by p.seq desc limit 1)) $$;
create function app.need_channel_admin(c uuid) returns uuid language plpgsql stable security definer set search_path = '' as $$
declare u uuid := app.me();
begin if not exists (select 1 from public.channel_followers where channel_id = c and user_id = u and role = 'admin') then perform app.fail('admins_only'); end if; return u; end $$;
create function public.create_channel(p_name text, p_description text default '', p_avatar text default null) returns uuid language plpgsql security definer set search_path = '' as $$
declare u uuid := app.me(); c uuid;
begin
  perform app.rate('create_channel', 5, '1 day');
  perform app.check_avatar(p_avatar, u);
  insert into public.channels (name, description, avatar_path, owner_id) values (trim(p_name), coalesce(p_description, ''), p_avatar, u) returning id into c;
  insert into public.channel_followers (channel_id, user_id, role) values (c, u, 'admin');
  return c;
end $$;
create function public.update_channel(p_id uuid, p jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.need_channel_admin(p_id); r public.channels;
begin
  select * into r from public.channels where id = p_id;
  r := jsonb_populate_record(r, p);
  if p ? 'avatar_path' then perform app.check_avatar(r.avatar_path, u); end if;
  update public.channels set name = trim(r.name), description = r.description, avatar_path = r.avatar_path where id = p_id;
end $$;
create function public.delete_channel(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
begin delete from public.channels where id = p_id and owner_id = app.me(); if not found then perform app.fail('admins_only'); end if; end $$;
create function public.my_channels() returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(app.channel_json(c, f.user_id)), '[]') from public.channel_followers f join public.channels c on c.id = f.channel_id where f.user_id = app.me() $$;
create function public.find_channels(p_q text default '') returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := app.me();
begin
  return (select coalesce(jsonb_agg(app.channel_json(q.c, u)), '[]') from (select c from public.channels c where p_q = '' or c.name ilike app.like_q(p_q)
    order by (select count(*) from public.channel_followers f where f.channel_id = c.id) desc, c.created_at desc limit 40) q);
end $$;
create function public.get_channel(p_id uuid, p_before bigint default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := app.me(); c public.channels;
begin
  select * into c from public.channels where id = p_id;
  if c.id is null then perform app.fail('not_found'); end if;
  return app.channel_json(c, u) || jsonb_build_object('posts', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'seq', p.seq, 'body', p.body, 'media', p.media, 'created_at', p.created_at,
      'mine', (select r.emoji from public.channel_reactions r where r.post_id = p.id and r.user_id = u),
      'reactions', (select coalesce(jsonb_object_agg(e, n), '{}') from (select r.emoji e, count(*) n from public.channel_reactions r where r.post_id = p.id group by 1) z)) order by p.seq), '[]')
    from (select * from public.channel_posts where channel_id = p_id and (p_before is null or seq < p_before) order by seq desc limit 30) p));
end $$;
create function public.follow_channel(p_id uuid, p_on boolean) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.me();
begin
  if p_on then insert into public.channel_followers (channel_id, user_id) values (p_id, u) on conflict do nothing;
  else delete from public.channel_followers where channel_id = p_id and user_id = u and role = 'follower'; end if;
end $$;
create function app.emit_channel(c uuid) returns void language sql security definer set search_path = '' as $$
  select app.emit(array(select user_id from public.channel_followers where channel_id = c), 'channel', jsonb_build_object('id', c)) $$;
create function public.post_channel(p_id uuid, p_body text, p_media jsonb default null) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.need_channel_admin(p_id);
begin
  perform app.rate('post_channel', 60, '1 hour');
  if trim(p_body) = '' and p_media is null then perform app.fail('empty'); end if;
  perform app.check_media(p_media, u);
  insert into public.channel_posts (channel_id, body, media) values (p_id, p_body, p_media);
  perform app.emit_channel(p_id);
end $$;
create function public.delete_post(p_post uuid) returns void language plpgsql security definer set search_path = '' as $$
declare c uuid := (select channel_id from public.channel_posts where id = p_post);
begin perform app.need_channel_admin(c); delete from public.channel_posts where id = p_post; perform app.emit_channel(c); end $$;
create function public.react_post(p_post uuid, p_emoji text) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.me();
begin
  perform app.rate('react', 60, '1 minute');
  if p_emoji is null then delete from public.channel_reactions where post_id = p_post and user_id = u;
  else insert into public.channel_reactions values (p_post, u, p_emoji) on conflict (post_id, user_id) do update set emoji = excluded.emoji; end if;
end $$;

-- ───────────── Push ─────────────
create function public.save_push(p_endpoint text, p_p256dh text, p_auth text) returns void language sql security definer set search_path = '' as $$
  insert into public.push_subscriptions (endpoint, user_id, p256dh, auth) values (p_endpoint, app.me(), p_p256dh, p_auth)
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth $$;
create function public.remove_push(p_endpoint text) returns void language sql security definer set search_path = '' as $$
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = app.me() $$;
-- Server only (service role): who should be woken for this message or call, sent by this user.
create function public.push_targets(p_sender uuid, p_message uuid default null, p_call uuid default null) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth, 'conversation_id', x.conv,
      'group', x.gname, 'sender', coalesce(k.name, pr.display_name), 'kind', x.kind,
      'preview', case when pr2.settings->>'preview' = 'false' or cp.locked then null else x.body end)), '[]')
  from (select m.conversation_id conv, m.kind, left(m.body, 120) body, c.name gname, m.id mid, m.mentions from public.messages m join public.conversations c on c.id = m.conversation_id
          where m.id = p_message and m.sender_id = p_sender and m.created_at > now() - interval '2 minutes'
        union all select c.conversation_id, case when c.video then 'video_call' else 'voice_call' end, '', v.name, null, '{}' from public.calls c join public.conversations v on v.id = c.conversation_id
          where c.id = p_call and c.caller_id = p_sender and c.ended_at is null and c.created_at > now() - interval '1 minute') x
  join public.conversation_members cm on cm.conversation_id = x.conv and cm.user_id <> p_sender
  join public.conversation_prefs cp on cp.conversation_id = x.conv and cp.user_id = cm.user_id
  join public.preferences pr2 on pr2.user_id = cm.user_id
  join public.push_subscriptions s on s.user_id = cm.user_id
  join public.profiles pr on pr.id = p_sender
  left join public.contacts k on k.owner_id = cm.user_id and k.contact_id = p_sender
  where (cp.muted_until is null or cp.muted_until < now() or cm.user_id = any(x.mentions))
    and not app.blocked(cm.user_id, p_sender)
    and coalesce(pr2.settings->>case when x.gname is null then 'notify' else 'notifyGroups' end, 'true') <> 'false'
    and not exists (select 1 from public.message_hidden h where h.message_id = x.mid and h.user_id = cm.user_id) $$;
create function public.drop_push(p_endpoint text) returns void language sql security definer set search_path = '' as $$
  delete from public.push_subscriptions where endpoint = p_endpoint $$;

-- ───────────── Administration: metadata only, never message content ─────────────
create function app.need_staff() returns uuid language plpgsql stable security definer set search_path = '' as $$
declare u uuid := app.me();
begin if not exists (select 1 from public.admins where user_id = u) then perform app.fail('admins_only'); end if; return u; end $$;
create function app.audit(act text, tgt uuid, d jsonb default '{}') returns void language sql security definer set search_path = '' as $$
  insert into public.audit_logs (admin_id, action, target, details) values (auth.uid(), act, tgt, d) $$;
create function public.admin_overview() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.need_staff();
  return jsonb_build_object(
    'users', (select count(*) from public.profiles), 'new_users_7d', (select count(*) from public.profiles where created_at > now() - interval '7 days'),
    'online', (select count(*) from public.profiles where last_seen > now() - interval '40 seconds'),
    'active_24h', (select count(*) from public.profiles where last_seen > now() - interval '1 day'),
    'suspended', (select count(*) from public.profiles where suspended_at is not null),
    'messages_24h', (select count(*) from public.messages where created_at > now() - interval '1 day'),
    'calls_24h', (select count(*) from public.calls where created_at > now() - interval '1 day'),
    'open_reports', (select count(*) from public.user_reports where status = 'open'),
    'errors_24h', (select count(*) from public.client_errors where created_at > now() - interval '1 day'),
    'storage_bytes', (select coalesce(sum((metadata->>'size')::bigint), 0) from storage.objects), 'files', (select count(*) from storage.objects),
    'database_bytes', pg_database_size(current_database()), 'connections', (select count(*) from pg_stat_activity where datname = current_database()),
    'daily', (select jsonb_agg(jsonb_build_object('day', d::date, 'messages', (select count(*) from public.messages where created_at >= d and created_at < d + interval '1 day')) order by d)
              from generate_series(date_trunc('day', now()) - interval '13 days', date_trunc('day', now()), interval '1 day') d));
end $$;
create function public.admin_users(p_q text default '') returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform app.need_staff();
  return (select coalesce(jsonb_agg(to_jsonb(q)), '[]') from (select p.id, p.display_name, p.username, p.created_at, p.last_seen, p.suspended_at,
    (select count(*) from public.user_reports r where r.reported_id = p.id) reports from public.profiles p
    where p_q = '' or p.display_name ilike app.like_q(p_q) or p.username ilike app.like_q(p_q) order by p.created_at desc limit 50) q);
end $$;
create function public.admin_reports() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.need_staff();
  return (select coalesce(jsonb_agg(to_jsonb(q)), '[]') from (select r.*, a.display_name reporter, b.display_name reported, b.suspended_at, c.name channel
    from public.user_reports r left join public.profiles a on a.id = r.reporter_id left join public.profiles b on b.id = r.reported_id left join public.channels c on c.id = r.channel_id
    order by r.status = 'open' desc, r.created_at desc limit 100) q);
end $$;
create function public.admin_resolve(p_report uuid, p_status text) returns void language plpgsql security definer set search_path = '' as $$
begin perform app.need_staff(); update public.user_reports set status = p_status where id = p_report; perform app.audit('report_' || p_status, p_report); end $$;
create function public.admin_suspend(p_user uuid, p_on boolean) returns void language plpgsql security definer set search_path = '' as $$
begin
  if app.need_staff() = p_user or exists (select 1 from public.admins where user_id = p_user) then perform app.fail('cannot_suspend_admin'); end if;
  update public.profiles set suspended_at = case when p_on then now() end where id = p_user;
  perform app.audit(case when p_on then 'suspend' else 'unsuspend' end, p_user);
  perform app.emit(array[p_user], 'suspension', '{}');
end $$;
create function public.admin_announce(p_body text) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.need_staff();
  update public.announcements set active = false where active;
  if trim(coalesce(p_body, '')) <> '' then insert into public.announcements (body) values (trim(p_body)); end if;
  perform app.audit('announce', null, jsonb_build_object('body', p_body));
end $$;
create function public.admin_logs() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.need_staff();
  return jsonb_build_object(
    'audit', (select coalesce(jsonb_agg(to_jsonb(q)), '[]') from (select l.*, p.display_name admin from public.audit_logs l left join public.profiles p on p.id = l.admin_id order by l.id desc limit 100) q),
    'errors', (select coalesce(jsonb_agg(to_jsonb(q)), '[]') from (select id, message, context, created_at from public.client_errors order by id desc limit 100) q));
end $$;

-- ───────────── Housekeeping: run every minute ─────────────
create function public.purge_expired() returns void language plpgsql security definer set search_path = '' as $$
declare c uuid;
begin
  delete from public.messages where expires_at < now();
  delete from public.statuses where expires_at < now();
  delete from public.client_errors where created_at < now() - interval '30 days';
  for c in select id from public.calls where ended_at is null and ((answered_at is null and created_at < now() - interval '2 minutes') or created_at < now() - interval '12 hours') loop
    update public.call_participants set state = case state when 'ringing' then 'missed' else 'left' end where call_id = c and state in ('ringing','joined');
    update public.calls set ended_at = now() where id = c;
    perform app.emit_call(c);
  end loop;
end $$;
-- Files no longer referenced by any message, status or channel post (delete through the Storage API).
create function public.orphaned_media() returns setof text language sql stable security definer set search_path = '' as $$
  select name from storage.objects o where bucket_id = 'media' and created_at < now() - interval '1 day'
    and not exists (select 1 from public.messages where media->>'path' = o.name)
    and not exists (select 1 from public.statuses where media->>'path' = o.name)
    and not exists (select 1 from public.channel_posts where media->>'path' = o.name) limit 500 $$;
do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('nsapp-purge', '* * * * *', 'select public.purge_expired()');
  end if;
end $$;

-- ───────────── File access ─────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('avatars', 'avatars', true, 2097152, array['image/jpeg','image/png','image/webp']),
  ('media', 'media', false, 52428800, null)
on conflict (id) do nothing;

create function app.can_read_media(p text) returns boolean language sql stable security definer set search_path = '' as $$
  select app.session_ok() and (
    exists (select 1 from public.messages m join public.conversation_members cm on cm.conversation_id = m.conversation_id and cm.user_id = auth.uid()
      where m.media is not null and m.media->>'path' = p and m.deleted_at is null and app.visible(m, auth.uid())
        and (not m.view_once or exists (select 1 from public.view_once_opens o where o.message_id = m.id and o.user_id = auth.uid() and o.opened_at > now() - interval '1 minute')))
    or exists (select 1 from public.statuses s where s.media is not null and s.media->>'path' = p and s.expires_at > now() and app.can_view_status(s.user_id, auth.uid()))
    or exists (select 1 from public.channel_posts c where c.media is not null and c.media->>'path' = p)) $$;
create policy "nsapp upload own folder" on storage.objects for insert to authenticated
  with check (bucket_id in ('avatars','media') and split_part(name, '/', 1) = auth.uid()::text and app.session_ok());
create policy "nsapp read by reference" on storage.objects for select to authenticated
  using (bucket_id = 'media' and app.can_read_media(name));

-- Each user may listen to exactly one private topic: their own. Clients can never broadcast.
create policy "nsapp own topic" on realtime.messages for select to authenticated
  using (realtime.topic() = 'user:' || auth.uid()::text and app.session_ok());

-- ───────────── Grants ─────────────
revoke all on schema app from public;
revoke execute on all functions in schema app from public;
grant usage on schema app to authenticated;
grant execute on function app.can_read_media(text), app.session_ok() to authenticated;
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated, service_role;
revoke execute on function public.push_targets(uuid, uuid, uuid), public.drop_push(text), public.purge_expired(), public.orphaned_media() from authenticated;
