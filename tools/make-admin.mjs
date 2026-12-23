// Grant dashboard access: node tools/make-admin.mjs <username>   (DATABASE_URL overrides the local database)
import pg from 'pg';
const name = (process.argv[2] ?? '').replace(/^@/, '').toLowerCase();
const c = new pg.Client(process.env.DATABASE_URL ?? 'postgres://postgres@127.0.0.1:55432/postgres');
await c.connect();
const r = await c.query('insert into public.admins select id from public.profiles where username = $1 on conflict do nothing returning 1', [name]);
console.log(r.rowCount ? 'Administrator added.' : 'No account with that username, or already an administrator.');
await c.end();
