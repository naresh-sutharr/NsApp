// Someone forgot their password: node tools/reset-password.mjs <username>   (DATABASE_URL overrides the local database)
// Sets a random password, signs out all their devices and turns off their two-step PIN. Give them the new password in person.
import { randomBytes } from 'node:crypto';
import pg from 'pg';
const name = (process.argv[2] ?? '').replace(/^@/, '').toLowerCase(), pass = randomBytes(9).toString('base64url');
const c = new pg.Client(process.env.DATABASE_URL ?? 'postgres://postgres@127.0.0.1:55432/postgres');
await c.connect(); await c.query('begin');
const [u] = (await c.query(`update auth.users set encrypted_password = extensions.crypt($2, extensions.gen_salt('bf', 10)) where id = (select id from public.profiles where username = $1) returning id`, [name, pass])).rows;
if (u) { await c.query('delete from auth.sessions where user_id = $1', [u.id]); await c.query('delete from public.two_step where user_id = $1', [u.id]); }
await c.query('commit'); await c.end();
console.log(u ? `New password for ${name}: ${pass}` : 'No account with that username.');
