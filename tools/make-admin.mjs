// Grant dashboard access: node tools/make-admin.mjs +919876543210   (DATABASE_URL overrides the local database)
import pg from 'pg';
const phone = (process.argv[2] ?? '').replace(/\D/g, '');
const c = new pg.Client(process.env.DATABASE_URL ?? 'postgres://postgres@127.0.0.1:55432/postgres');
await c.connect();
const r = await c.query('insert into public.admins select p.id from public.profiles p join auth.users u on u.id = p.id where u.phone = $1 on conflict do nothing returning 1', [phone]);
console.log(r.rowCount ? 'Administrator added.' : 'No profile with that number, or already an administrator.');
await c.end();
