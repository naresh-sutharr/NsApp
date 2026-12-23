// Backend + authorization tests. Needs `npm run stack` running.
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { cleanup, email, friends, keys, newName, PASSWORD, sql, user, wait } from './helper.mjs';

const conc = { concurrency: true };
const no = (p, m) => assert.rejects(p, (e) => { assert.match(e.message, m); return true; });
const conv = async (u, id) => (await u.rpc('get_conversations', { p_id: id }))[0];

after(cleanup);
describe('database', conc, () => {
  test('direct tables and server-only functions are closed to clients', async () => {
    const a = await user('A');
    for (const t of ['profiles', 'messages', 'conversation_members', 'contacts', 'two_step', 'push_subscriptions']) {
      const r = await a.sb.from(t).select('*').limit(1); assert.ok(r.error, `${t} must not be readable`);
    }
    await no(a.rpc('push_targets', { p_sender: a.id }), /permission denied/);
    await no(a.rpc('purge_expired'), /permission denied/);
    await no(a.rpc('admin_overview'), /admins_only/);
    const anon = createClient(keys.url, keys.anon, { auth: { persistSession: false } });
    assert.ok((await anon.rpc('get_conversations')).error);
  });

  test('every table has row-level security', async () => {
    assert.deepEqual(await sql(`select relname from pg_class c join pg_namespace n on n.oid = relnamespace where nspname = 'public' and relkind = 'r' and not relrowsecurity and relname <> 'local_migrations'`), []);
  });

  test('username sign-in: unique, capped guesses, rename, password change', async () => {
    const client = () => createClient(keys.url, keys.anon, { auth: { persistSession: false } }), login = async (n, password) => (await client().auth.signInWithPassword({ email: email(n), password })).error?.code;
    const [a, b] = await Promise.all([user('Kiran Search'), user('B')]);
    assert.equal((await client().auth.signUp({ email: email(a.username), password: PASSWORD })).error.code, 'user_already_exists');
    assert.equal((await client().auth.signUp({ email: email(newName()), password: '123' })).error.code, 'weak_password');
    assert.equal(await login('t_nobody', PASSWORD), 'invalid_credentials');
    assert.equal((await b.rpc('search_people', { p_q: `@${a.username.slice(0, 9)}` }))[0].id, a.id); assert.ok((await b.rpc('search_people', { p_q: 'kiran s' })).some((p) => p.id === a.id));
    assert.deepEqual(await b.rpc('search_people', { p_q: 'k' }), []); assert.deepEqual(await b.rpc('search_people', { p_q: '%%' }), []);
    await no(b.rpc('save_profile', { p_name: 'B', p_username: a.username }), /username_taken/); await no(b.rpc('save_profile', { p_name: 'B', p_username: '.b..' }), /bad_username/);
    assert.equal(await login(b.username, PASSWORD), undefined, 'a failed rename leaves the login alone');
    const old = b.username, next = newName(); await b.rpc('save_profile', { p_name: 'B', p_username: next }); assert.equal(await login(old, PASSWORD), 'invalid_credentials'); assert.equal(await login(next, PASSWORD), undefined);
    assert.equal((await b.rpc('list_sessions')).length, 3);
    const c = client(); await c.auth.setSession(b.session); assert.equal((await c.auth.updateUser({ password: 'new password 7' })).error, null); assert.equal((await b.rpc('list_sessions')).length, 1, 'other devices are signed out');
    assert.equal(await login(next, PASSWORD), 'invalid_credentials'); assert.equal(await login(next, 'new password 7'), undefined);
    for (let i = 0; i < 10; i++) assert.equal(await login(a.username, 'wrong one'), 'invalid_credentials');
    assert.equal(await login(a.username, PASSWORD), 'over_request_rate_limit', 'right password is refused while locked');
  });

  test('messages: delivery, receipts, dedup, realtime, isolation', async () => {
    const [a, b, x] = await Promise.all([user('Asha'), user('Bharat'), user('Outsider')]);
    const events = []; b.sb.realtime.setAuth(b.token);
    await new Promise((res, rej) => b.sb.channel(`user:${b.id}`, { config: { private: true } }).on('broadcast', { event: '*' }, (e) => events.push(e))
      .subscribe((s, e) => (s === 'SUBSCRIBED' ? res() : s === 'CHANNEL_ERROR' && rej(e))));
    const c = await a.rpc('open_direct', { p_user: b.id });
    assert.equal(await b.rpc('open_direct', { p_user: a.id }), c, 'one conversation per pair');
    const id = randomUUID(), args = { p_id: id, p_conv: c, p_kind: 'text', p_body: 'नमस्ते કેમ છો 👋' };
    const [m] = await Promise.all([a.rpc('send_message', args)]); await a.rpc('send_message', args);
    assert.equal((await b.rpc('get_messages', { p_conv: c })).length, 1, 'retry does not duplicate');
    assert.equal((await conv(b, c)).unread, 1);
    await b.rpc('mark_delivered'); let peer = (await conv(a, c)).members.find((z) => z.id === b.id); assert.equal(peer.d, m.seq); assert.equal(peer.r, 0);
    await b.rpc('mark_read', { p_conv: c, p_seq: m.seq }); peer = (await conv(a, c)).members.find((z) => z.id === b.id); assert.equal(peer.r, m.seq);
    assert.equal((await conv(b, c)).unread, 0);
    await wait(300); assert.equal(events.filter((e) => e.event === 'message').length, 1); assert.equal(events[0].payload.message.body, args.p_body);
    await no(x.rpc('get_messages', { p_conv: c }), /not_a_member/); await no(x.send(c, 'hi'), /not_a_member/); await no(x.rpc('react', { p_id: id, p_emoji: '👍' }), /not_found/);
    x.sb.realtime.setAuth(x.token);
    const state = await new Promise((res) => x.sb.channel(`user:${a.id}`, { config: { private: true } }).subscribe((s) => res(s)));
    assert.equal(state, 'CHANNEL_ERROR', "cannot listen to someone else's topic");
    await no(b.rpc('edit_message', { p_id: id, p_body: 'hacked' }), /cannot_edit/); await no(b.rpc('delete_messages', { p_ids: [id], p_everyone: true }), /cannot_delete/);
    assert.equal((await a.rpc('edit_message', { p_id: id, p_body: 'edited' })).body, 'edited');
    await b.rpc('star', { p_ids: [id], p_on: true }); assert.equal((await b.rpc('get_starred')).length, 1); assert.equal((await a.rpc('get_starred')).length, 0);
    assert.equal((await a.rpc('search_messages', { p_q: 'edit' })).length, 1); assert.equal((await x.rpc('search_messages', { p_q: 'edit' })).length, 0);
    await b.rpc('delete_messages', { p_ids: [id], p_everyone: false }); assert.equal((await b.rpc('get_messages', { p_conv: c })).length, 0); assert.equal((await a.rpc('get_messages', { p_conv: c })).length, 1);
    await a.rpc('delete_messages', { p_ids: [id], p_everyone: true }); const d = (await a.rpc('get_messages', { p_conv: c }))[0]; assert.ok(d.deleted_at); assert.equal(d.body, '');
    await Promise.all([b.sb.removeAllChannels(), x.sb.removeAllChannels()]);
  });

  test('blocking, privacy and read-receipt settings', async () => {
    const [a, b] = await Promise.all([user('A'), user('B')]);
    const c = await a.rpc('open_direct', { p_user: b.id }); const m = await a.send(c, 'one');
    await b.rpc('save_prefs', { p: { read_receipts: false, last_seen_vis: 'contacts', about_vis: 'nobody' } });
    await b.rpc('mark_read', { p_conv: c, p_seq: m.seq });
    const peer = (await conv(a, c)).members.find((z) => z.id === b.id); assert.equal(peer.r, 0, 'read hidden'); assert.equal(peer.d, m.seq);
    let p = (await a.rpc('get_profiles', { p_ids: [b.id] }))[0]; assert.equal(p.last_seen, null); assert.equal(p.online, false); assert.equal(p.about, null);
    await b.rpc('save_contact', { p_id: a.id }); p = (await a.rpc('get_profiles', { p_ids: [b.id] }))[0]; assert.ok(p.last_seen);
    await b.rpc('set_block', { p_id: a.id, p_on: true }); await a.send(c, 'after block');
    assert.equal((await b.rpc('get_messages', { p_conv: c })).length, 1, 'blocked message never arrives'); await no(b.send(c, 'x'), /you_blocked/);
    p = (await a.rpc('get_profiles', { p_ids: [b.id] }))[0]; assert.equal(p.last_seen, null);
    assert.deepEqual(await a.rpc('search_people', { p_q: b.username }), [], 'people who blocked you cannot be found');
  });

  test('media: private, by reference, view once, no stealing', async () => {
    const [a, b, x] = await Promise.all([user('A'), user('B'), user('X')]); const c = await a.rpc('open_direct', { p_user: b.id });
    const path = await a.upload('media', 'secret bytes', 'image/png'); const sign = (u, p) => u.sb.storage.from('media').createSignedUrl(p, 60);
    assert.ok((await sign(b, path)).error, 'not readable before it is sent');
    await no(b.send(c, '', { p_kind: 'image', p_media: { path } }), /bad_media/);
    const m = await a.send(c, 'cap', { p_kind: 'image', p_media: { path, mime: 'image/png' } });
    const s = await sign(b, path); assert.ifError(s.error); assert.equal(await (await fetch(s.data.signedUrl)).text(), 'secret bytes'); assert.ok((await sign(x, path)).error, 'outsider refused');
    assert.equal((await fetch(`${keys.url}/storage/v1/object/public/media/${path}`)).status, 400);
    assert.ok((await x.sb.storage.from('media').upload(`${a.id}/evil`, new Blob(['x']))).error, "cannot write to someone else's folder");
    const cx = await b.rpc('open_direct', { p_user: x.id }); await b.rpc('forward_message', { p_src: m.id, p_conv: cx, p_id: randomUUID() }); assert.ifError((await sign(x, path)).error);
    const vp = await a.upload('media', 'once', 'image/png'); const v = await a.send(c, '', { p_kind: 'image', p_media: { path: vp }, p_view_once: true });
    assert.equal(v.media.path, undefined); assert.ok((await sign(b, vp)).error);
    assert.equal((await b.rpc('open_view_once', { p_id: v.id })).path, vp); assert.ifError((await sign(b, vp)).error); await no(b.rpc('open_view_once', { p_id: v.id }), /already_opened/);
    await no(b.rpc('forward_message', { p_src: v.id, p_conv: cx, p_id: randomUUID() }), /cannot_forward/);
    await sql(`update view_once_opens set opened_at = now() - interval '2 minutes' where message_id = $1`, [v.id]); assert.ok((await sign(b, vp)).error, 'closed after viewing');
  });

  test('groups: permissions enforced on the server', async () => {
    const [a, b, c, x] = await Promise.all(['A', 'B', 'C', 'X'].map((n) => user(n))); await c.rpc('save_prefs', { p: { group_add: 'contacts' } });
    const g = await a.rpc('create_group', { p_name: 'Trip', p_members: [b.id, c.id] }); assert.deepEqual(g.skipped, [c.id], 'privacy setting respected');
    await a.send(g.id, 'before join');
    await no(b.rpc('set_role', { p_conv: g.id, p_user: b.id, p_admin: true }), /admins_only/); await no(b.rpc('remove_member', { p_conv: g.id, p_user: a.id }), /admins_only/); await no(b.rpc('reset_invite', { p_conv: g.id }), /admins_only/);
    await no(b.rpc('update_group', { p_conv: g.id, p: { send_perm: 'admins' } }), /admins_only/); await no(x.rpc('add_members', { p_conv: g.id, p_users: [x.id] }), /not_a_member/);
    const code = await a.rpc('reset_invite', { p_conv: g.id }); assert.equal((await conv(b, g.id)).invite_code, null);
    await x.rpc('join_invite', { p_code: code }); assert.ok(!(await x.rpc('get_messages', { p_conv: g.id })).some((m) => m.body === 'before join'), 'no history for new members');
    await a.rpc('reset_invite', { p_conv: g.id, p_revoke: true }); await no(c.rpc('join_invite', { p_code: code }), /invalid_invite/);
    await a.rpc('update_group', { p_conv: g.id, p: { send_perm: 'admins' } }); await no(b.send(g.id, 'x'), /admins_only/);
    const poll = await a.send(g.id, '', { p_kind: 'poll', p_meta: { question: 'When?', options: ['Sat', 'Sun'], multi: false } });
    await no(b.rpc('vote', { p_id: poll.id, p_options: [0, 1] }), /bad_poll/); assert.equal((await b.rpc('vote', { p_id: poll.id, p_options: [1] })).votes.length, 1);
    await a.rpc('remove_member', { p_conv: g.id, p_user: x.id }); await no(x.rpc('get_messages', { p_conv: g.id }), /not_a_member/);
    await no(a.rpc('set_role', { p_conv: g.id, p_user: a.id, p_admin: false }), /last_admin/);
    await a.rpc('leave_group', { p_conv: g.id }); assert.equal((await conv(b, g.id)).role, 'admin', 'someone inherits administration');
  });

  test('communities and channels', async () => {
    const [a, b] = await Promise.all([user('A'), user('B')]); const k = await a.rpc('create_community', { p_name: 'School' });
    const g = await a.rpc('create_group', { p_name: 'Class 1', p_members: [], p_community: k }); await no(b.rpc('community_invite', { p_id: k }), /admins_only/);
    await b.rpc('join_invite', { p_code: await a.rpc('community_invite', { p_id: k }) });
    const mine = (await b.rpc('get_communities'))[0]; const ann = mine.groups.find((z) => z.kind === 'announcement'); assert.ok(ann.joined); await no(b.send(ann.id, 'x'), /admins_only/); await a.send(ann.id, 'Welcome');
    await b.rpc('community_join_group', { p_conv: g.id }); await b.send(g.id, 'hi'); await b.rpc('leave_community', { p_id: k }); await no(b.send(g.id, 'x'), /not_a_member/);
    const name = `News ${randomUUID().slice(0, 6)}`, ch = await a.rpc('create_channel', { p_name: name }); await no(b.rpc('post_channel', { p_id: ch, p_body: 'x' }), /admins_only/);
    await a.rpc('post_channel', { p_id: ch, p_body: 'First' }); assert.equal((await b.rpc('find_channels', { p_q: name })).length, 1); await b.rpc('follow_channel', { p_id: ch, p_on: true });
    const post = (await b.rpc('get_channel', { p_id: ch })).posts[0]; await b.rpc('react_post', { p_post: post.id, p_emoji: '🎉' }); assert.deepEqual((await a.rpc('get_channel', { p_id: ch })).posts[0].reactions, { '🎉': 1 });
  });

  test('status: audience, views, 24h expiry; disappearing messages', async () => {
    const [a, b, c] = await Promise.all([user('A'), user('B'), user('C')]); await friends(a, b, c);
    const count = async (u) => (await u.rpc('get_statuses')).statuses.length;
    await a.rpc('save_prefs', { p: { status_vis: 'except', status_list: [c.id] } }); const s = await a.rpc('post_status', { p_kind: 'text', p_body: 'Hello', p_background: '#075E54' });
    assert.equal(await count(b), 1); assert.equal(await count(c), 0); await no(c.rpc('view_status', { p_id: s }), /not_found/);
    await b.rpc('view_status', { p_id: s, p_reaction: '❤️' }); assert.equal((await a.rpc('get_statuses')).statuses[0].views[0].reaction, '❤️'); assert.equal((await b.rpc('get_statuses')).statuses[0].views, null);
    const [row] = await sql('select expires_at - created_at = interval \'24 hours\' ok from statuses where id = $1', [s]); assert.ok(row.ok);
    await sql(`update statuses set expires_at = now() - interval '1 second' where id = $1`, [s]); assert.equal(await count(b), 0);
    const d = await a.rpc('open_direct', { p_user: b.id }); await a.rpc('set_disappearing', { p_conv: d, p_seconds: 86400 }); const m = await a.send(d, 'poof'); assert.ok(m.expires_at);
    await sql(`update messages set expires_at = now() - interval '1 second' where id = $1`, [m.id]); assert.ok(!(await b.rpc('get_messages', { p_conv: d })).some((z) => z.id === m.id));
    await sql('select purge_expired()'); assert.equal((await sql('select 1 from messages where id = $1', [m.id])).length, 0);
  });

  test('calls: only participants can signal; missed and ended states', async () => {
    const [a, b, x] = await Promise.all([user('A'), user('B'), user('X')]); const c = await a.rpc('open_direct', { p_user: b.id });
    const call = await a.rpc('start_call', { p_conv: c, p_video: true }); await no(x.rpc('join_call', { p_call: call.id }), /not_found/); await no(x.rpc('signal', { p_call: call.id, p_to: a.id, p_data: {} }), /not_found/);
    await b.rpc('join_call', { p_call: call.id }); await b.rpc('leave_call', { p_call: call.id }); const h = (await a.rpc('get_calls'))[0]; assert.ok(h.answered_at && h.ended_at); await no(a.rpc('join_call', { p_call: call.id }), /call_ended/);
    const c2 = await a.rpc('start_call', { p_conv: c, p_video: false }); await a.rpc('leave_call', { p_call: c2.id }); assert.equal((await b.rpc('get_calls'))[0].participants.find((p) => p.id === b.id).state, 'missed');
  });

  test('sessions, two-step PIN, suspension, account deletion', async () => {
    const [a, b, s] = await Promise.all([user('A'), user('B'), user('Staff')]); await a.rpc('set_pin', { p_pin: '135790' }); await a.rpc('get_conversations');
    const a2 = await user('A', { username: a.username, profile: false }); assert.equal((await a2.rpc('bootstrap')).pin_required, true); await no(a2.rpc('get_conversations'), /pin_required/); await no(a2.rpc('remove_pin'), /pin_required/);
    assert.equal(await a2.rpc('verify_pin', { p_pin: '000000' }), 'wrong'); assert.equal(await a2.rpc('verify_pin', { p_pin: '135790' }), 'ok'); await a2.rpc('get_conversations');
    const other = (await a.rpc('list_sessions')).find((z) => !z.current); await a.rpc('revoke_session', { p_id: other.id }); await no(a2.rpc('get_conversations'), /session_revoked/);
    await sql('insert into admins values ($1)', [s.id]); await b.rpc('report', { p_user: a.id, p_reason: 'spam' }); assert.ok((await s.rpc('admin_reports')).some((r) => r.reported_id === a.id)); await s.rpc('admin_suspend', { p_user: a.id, p_on: true }); await no(a.rpc('get_conversations'), /suspended/);
    assert.ok((await s.rpc('admin_logs')).audit.some((l) => l.action === 'suspend' && l.target === a.id)); await s.rpc('admin_overview');
    const g = await b.rpc('create_group', { p_name: 'G', p_members: [s.id] }); await b.rpc('delete_account'); assert.equal((await sql('select 1 from auth.users where id = $1', [b.id])).length, 0); assert.equal((await conv(s, g.id)).role, 'admin');
    await no(b.rpc('get_conversations'), /session_revoked/);
  });

  test('push: right people, muted and hidden previews respected', async () => {
    const [a, b, c] = await Promise.all([user('A'), user('B'), user('C')]); const srv = createClient(keys.url, keys.service, { auth: { persistSession: false } });
    for (const u of [a, b, c]) await u.rpc('save_push', { p_endpoint: `https://push.example/${u.id}`, p_p256dh: 'k', p_auth: 'a' });
    const g = await a.rpc('create_group', { p_name: 'G', p_members: [b.id, c.id] }); await c.rpc('set_conv_prefs', { p_conv: g.id, p: { muted_until: '9999-01-01' } }); await b.rpc('save_prefs', { p: { settings: { preview: false } } });
    const m = await a.send(g.id, 'secret'); const t = async (id) => (await srv.rpc('push_targets', { p_sender: a.id, p_message: id })).data;
    let r = await t(m.id); assert.deepEqual(r.map((x) => x.endpoint), [`https://push.example/${b.id}`]); assert.equal(r[0].preview, null);
    const n = await a.send(g.id, 'hey', { p_mentions: [c.id] }); r = await t(n.id); assert.equal(r.length, 2, 'a mention reaches a muted member'); assert.deepEqual((await srv.rpc('push_targets', { p_sender: b.id, p_message: n.id })).data, [], 'only for the real sender');
  });

  test('rate limits', async () => {
    const [a, b] = await Promise.all([user('A'), user('B')]); const c = await a.rpc('open_direct', { p_user: b.id });
    const r = await Promise.allSettled(Array.from({ length: 95 }, (_, i) => a.send(c, `m${i}`))); assert.equal(r.filter((z) => z.status === 'fulfilled').length, 90);
  });
});
