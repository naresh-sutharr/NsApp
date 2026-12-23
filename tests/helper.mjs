import { readFileSync } from 'node:fs';
import path from 'node:path';
import { randomInt, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import pg from 'pg';

export const root = path.resolve(import.meta.dirname, '..');
export const keys = JSON.parse(readFileSync(path.join(root, '.local/data/keys.json'), 'utf8'));
export const sql = async (s, p) => { const c = new pg.Client(keys.db); await c.connect(); try { return (await c.query(s, p)).rows; } finally { await c.end(); } };
export const phoneNo = () => `9170${randomInt(10000000, 99999999)}`;
export const otp = async (phone) => (await (await fetch(`${keys.url}/dev/otp?phone=${phone}`)).json()).code;

export async function user(name, { phone = phoneNo(), profile = true } = {}) {
  const sb = createClient(keys.url, keys.anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const a = await sb.auth.signInWithOtp({ phone: `+${phone}` }); if (a.error) throw a.error;
  const { data, error } = await sb.auth.verifyOtp({ phone: `+${phone}`, token: await otp(phone), type: 'sms' }); if (error) throw error;
  const u = { sb, phone, name, id: data.user.id, token: data.session.access_token, session: data.session };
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
  await Promise.all(list.flatMap((a) => list.filter((b) => b !== a).map((b) => a.rpc('save_contact', { p_id: b.id, p_name: null, p_phone: b.phone }))));
}
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
