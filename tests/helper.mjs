import { readFileSync } from 'node:fs';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import pg from 'pg';

export const root = path.resolve(import.meta.dirname, '..');
export const keys = JSON.parse(readFileSync(path.join(root, '.local/data/keys.json'), 'utf8'));
export const sql = async (s, p) => { const c = new pg.Client(keys.db); await c.connect(); try { return (await c.query(s, p)).rows; } finally { await c.end(); } };
export const PASSWORD = 'correct horse 9';
export const made = []; // usernames this process registered
export const newName = () => { const n = `t_${randomBytes(6).toString('hex')}`; made.push(n); return n; };
export const email = (username) => `${username}@users.nsapp.invalid`;
/** Remove everything this run created, so test people never show up in the app's search. */
export async function cleanup() {
  const ids = (await sql('select id from auth.users where email = any($1)', [made.map(email)])).map((u) => u.id);
  await sql('delete from conversations where created_by = any($1) or id in (select conversation_id from conversation_members where user_id = any($1))', [ids]);
  for (const [t, c] of [['channels', 'owner_id'], ['communities', 'created_by']]) await sql(`delete from ${t} where ${c} = any($1)`, [ids]);
  await sql('delete from auth.users where id = any($1)', [ids]);
}

export async function user(name, { username, profile = true } = {}) {
  const sb = createClient(keys.url, keys.anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const login = username ?? newName(), cred = { email: email(login), password: PASSWORD };
  const { data, error } = await (username ? sb.auth.signInWithPassword(cred) : sb.auth.signUp(cred)); if (error) throw error;
  const u = { sb, username: login, name, id: data.user.id, token: data.session.access_token, session: data.session };
  u.rpc = async (fn, args) => { const r = await sb.rpc(fn, args); if (r.error) throw new Error(r.error.message); return r.data; };
  u.send = (conv, body, extra = {}) => u.rpc('send_message', { p_id: randomUUID(), p_conv: conv, p_kind: 'text', p_body: body, ...extra });
  u.upload = async (bucket, bytes, type) => {
    const p = `${u.id}/${randomUUID()}`;
    const r = await fetch(`${keys.url}/storage/v1/object/${bucket}/${p}`, { method: 'POST', body: bytes, headers: { authorization: `Bearer ${u.token}`, apikey: keys.anon, 'content-type': type } });
    if (!r.ok) throw new Error(await r.text()); return p;
  };
  if (profile) await u.rpc('save_profile', { p_name: name });
  return u;
}
export async function friends(...list) {
  await Promise.all(list.flatMap((a) => list.filter((b) => b !== a).map((b) => a.rpc('save_contact', { p_id: b.id }))));
}
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
