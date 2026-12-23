// LOCAL DEVELOPMENT ONLY — a small Supabase-compatible stack that needs neither Docker nor an account.
// Real PostgreSQL + real PostgREST; auth, storage and realtime endpoints are minimal stand-ins below.
import { spawn, execFileSync } from 'node:child_process';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, statSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import pg from 'pg';
import { WebSocketServer } from 'ws';

const root = path.resolve(import.meta.dirname, '../..');
const env = process.env;
const PORT = +(env.STACK_PORT ?? 54321), PGPORT = +(env.STACK_PG_PORT ?? 55432), RESTPORT = +(env.STACK_REST_PORT ?? 55433);
const dir = path.resolve(root, env.STACK_DIR ?? '.local/data');
const files = path.join(dir, 'files'), data = path.join(dir, 'pg');
const exe = process.platform === 'win32' ? '.exe' : '';
const pgBin = env.PG_BIN ?? (process.platform === 'win32'
  ? readdirSync('C:/Program Files/PostgreSQL').sort((a, b) => b - a).map((v) => `C:/Program Files/PostgreSQL/${v}/bin`).find(existsSync) : '');
const bin = (n) => (pgBin ? path.join(pgBin, n + exe) : n);
const pgctl = (...a) => execFileSync(bin('pg_ctl'), ['-D', data, ...a], { stdio: 'ignore' });

if (process.argv.includes('--reset') && existsSync(dir)) {
  try { pgctl('stop', '-m', 'fast'); } catch { /* not running */ }
  rmSync(dir, { recursive: true, force: true });
}
mkdirSync(files, { recursive: true });
if (!existsSync(data)) execFileSync(bin('initdb'), ['-D', data, '-U', 'postgres', '-A', 'trust', '-E', 'UTF8', '--locale=C'], { stdio: 'ignore' });
try { pgctl('status'); } catch { pgctl('start', '-w', '-l', path.join(dir, 'pg.log'), '-o', `-p ${PGPORT} -c listen_addresses=127.0.0.1`); }

const secretFile = path.join(dir, 'jwt-secret');
if (!existsSync(secretFile)) writeFileSync(secretFile, randomBytes(32).toString('hex'));
const SECRET = readFileSync(secretFile, 'utf8');
const b64 = (x) => Buffer.from(x).toString('base64url');
const mac = (s) => createHmac('sha256', SECRET).update(s).digest('base64url');
const sign = (claims) => { const h = `${b64('{"alg":"HS256","typ":"JWT"}')}.${b64(JSON.stringify(claims))}`; return `${h}.${mac(h)}`; };
const verify = (t) => {
  const [h, p, s] = (t ?? '').split('.'); if (!s) return null;
  const good = Buffer.from(mac(`${h}.${p}`)), got = Buffer.from(s);
  if (good.length !== got.length || !timingSafeEqual(good, got)) return null;
  const c = JSON.parse(Buffer.from(p, 'base64url')); return c.exp && c.exp < Date.now() / 1000 ? null : c;
};
const ANON = sign({ role: 'anon', iss: 'nsapp-local' }), SERVICE = sign({ role: 'service_role', iss: 'nsapp-local' });

const conn = { host: '127.0.0.1', port: PGPORT, user: 'postgres', database: 'postgres' };
const db = new pg.Pool({ ...conn, max: 6 });
const q = (s, p) => db.query(s, p).then((r) => r.rows);
if (!(await q(`select 1 from pg_namespace where nspname = 'auth'`)).length) await q(readFileSync(path.join(import.meta.dirname, 'bootstrap.sql'), 'utf8'));
// Databases made before username sign-in get the newer columns here.
await q(`alter table auth.users add column if not exists email text unique, add column if not exists encrypted_password text,
  add column if not exists login_failures int not null default 0, add column if not exists login_locked_until timestamptz; drop table if exists auth.local_otps`);
const migrations = path.join(root, 'supabase/migrations');
for (const f of readdirSync(migrations).sort()) {
  if ((await q('select 1 from local_migrations where name = $1', [f])).length) continue;
  const c = await db.connect();
  try {
    await c.query('begin'); await c.query(readFileSync(path.join(migrations, f), 'utf8'));
    await c.query('insert into public.local_migrations values ($1)', [f]); await c.query('commit'); console.log('applied', f);
  } catch (e) {
    const src = readFileSync(path.join(migrations, f), 'utf8');
    console.error(`${f} failed near line ${e.position ? src.slice(0, +e.position).split('\n').length : '?'}: ${e.message} ${e.where ?? ''}`); process.exit(1);
  } finally { c.release(true); }
}

const rest = spawn(env.POSTGREST ?? path.join(root, `.local/postgrest/postgrest${exe}`), [], {
  stdio: ['ignore', 'ignore', 'inherit'],
  env: { ...env, PATH: `${pgBin}${path.delimiter}${env.PATH}`, PGRST_DB_URI: `postgres://authenticator@127.0.0.1:${PGPORT}/postgres`, PGRST_DB_SCHEMAS: 'public',
    PGRST_DB_ANON_ROLE: 'anon', PGRST_JWT_SECRET: SECRET, PGRST_SERVER_PORT: String(RESTPORT), PGRST_SERVER_HOST: '127.0.0.1', PGRST_DB_POOL: '8', PGRST_LOG_LEVEL: 'crit' },
});
const bye = () => { rest.kill(); try { pgctl('stop', '-m', 'fast'); } catch { /* already down */ } process.exit(0); };
process.on('SIGINT', bye); process.on('SIGTERM', bye);

// Run a statement exactly as the caller would inside Supabase: role + claims + RLS.
async function asUser(claims, fn, topic) {
  const c = await db.connect();
  try {
    await c.query('begin');
    if (topic) await c.query('insert into realtime.messages (topic) values ($1)', [topic]);
    await c.query(`select set_config('request.jwt.claims', $1, true), set_config('realtime.topic', $2, true)`, [JSON.stringify(claims), topic ?? '']);
    await c.query(`set local role ${claims.role === 'service_role' ? 'service_role' : 'authenticated'}`);
    const r = await fn(c); await c.query(topic ? 'rollback' : 'commit'); return r;
  } catch (e) { await c.query('rollback'); throw e; } finally { c.release(); }
}

const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*, authorization', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*', 'access-control-max-age': '3600' };
const json = (res, code, body) => { res.writeHead(code, { ...cors, 'content-type': 'application/json' }); res.end(body === undefined ? '' : JSON.stringify(body)); };
const fail = (res, code, error_code, msg) => json(res, code, { code, error_code, msg, message: msg });
const bearer = (req) => verify((req.headers.authorization ?? '').replace(/^Bearer /i, ''));
const body = async (req) => { let s = ''; for await (const c of req) s += c; return s ? JSON.parse(s) : {}; };

const userJson = (u) => ({ id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, app_metadata: { provider: 'email' }, user_metadata: {}, created_at: u.created_at });
async function session(user, sid) {
  const token = randomBytes(24).toString('base64url'), exp = Math.floor(Date.now() / 1000) + 3600;
  await q('insert into auth.refresh_tokens (token, session_id) values ($1, $2)', [token, sid]);
  return { access_token: sign({ sub: user.id, role: 'authenticated', aud: 'authenticated', session_id: sid, exp }), token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: token, user: userJson(user) };
}
const badPassword = (res, p) => typeof p !== 'string' || p.length < 6 || Buffer.byteLength(p) > 72 ? (fail(res, 422, 'weak_password', 'Password should be 6 to 72 characters'), true) : false;
async function signedIn(req, user) {
  const [{ id }] = await q('insert into auth.sessions (user_id, user_agent) values ($1, $2) returning id', [user.id, req.headers['user-agent'] ?? '']);
  return session(user, id);
}
async function auth(req, res, url) {
  const route = `${req.method} ${url.pathname.slice('/auth/v1'.length)}`;
  if (route === 'POST /signup') {
    const b = await body(req), email = String(b.email ?? '').toLowerCase();
    if (!/^[a-z0-9_]+(\.[a-z0-9_]+)*@[a-z0-9.-]+$/.test(email)) return fail(res, 400, 'validation_failed', 'Unable to validate email address: invalid format');
    if (badPassword(res, b.password)) return;
    const [user] = await q(`insert into auth.users (email, encrypted_password) values ($1, extensions.crypt($2, extensions.gen_salt('bf', 10))) on conflict do nothing returning *`, [email, b.password]);
    return user ? json(res, 200, await signedIn(req, user)) : fail(res, 422, 'user_already_exists', 'User already registered');
  }
  if (route === 'POST /token' && url.searchParams.get('grant_type') === 'password') {
    const b = await body(req), email = String(b.email ?? '').toLowerCase();
    const [user] = await q(`select *, login_locked_until > now() as locked, encrypted_password = extensions.crypt($2, encrypted_password) as good from auth.users where email = $1`, [email, String(b.password ?? '')]);
    if (user?.locked) return fail(res, 429, 'over_request_rate_limit', 'Too many attempts');
    if (!user?.good) { // ten wrong passwords lock the account for 15 minutes
      if (user) await q(`update auth.users set login_failures = (login_failures + 1) % 10, login_locked_until = case when login_failures >= 9 then now() + interval '15 minutes' end where id = $1`, [user.id]);
      return fail(res, 400, 'invalid_credentials', 'Invalid login credentials');
    }
    await q('update auth.users set login_failures = 0, login_locked_until = null where id = $1', [user.id]);
    return json(res, 200, await signedIn(req, user));
  }
  if (route === 'POST /token') {
    const b = await body(req);
    const [t] = await q(`update auth.refresh_tokens set replaced_at = coalesce(replaced_at, now()) where token = $1 and (replaced_at is null or replaced_at > now() - interval '30 seconds') returning session_id`, [b.refresh_token ?? '']);
    if (!t) return fail(res, 400, 'refresh_token_not_found', 'Invalid Refresh Token');
    const [u] = await q('update auth.sessions s set refreshed_at = now() from auth.users u where s.id = $1 and u.id = s.user_id returning u.*', [t.session_id]);
    return json(res, 200, await session(u, t.session_id));
  }
  const c = bearer(req);
  if (!c?.sub) return fail(res, 401, 'no_authorization', 'Missing session');
  const [u] = await q('select u.* from auth.users u join auth.sessions s on s.user_id = u.id where u.id = $1 and s.id = $2', [c.sub, c.session_id]);
  if (!u) return fail(res, 403, 'session_not_found', 'Session not found');
  if (route === 'GET /user') return json(res, 200, userJson(u));
  if (route === 'PUT /user') {
    const { password } = await body(req); if (badPassword(res, password)) return;
    await q(`update auth.users set encrypted_password = extensions.crypt($2, extensions.gen_salt('bf', 10)) where id = $1`, [u.id, password]);
    await q('delete from auth.sessions where user_id = $1 and id <> $2', [u.id, c.session_id]); return json(res, 200, userJson(u));
  }
  if (route === 'POST /logout') {
    const scope = url.searchParams.get('scope') ?? 'global';
    await q(`delete from auth.sessions where user_id = $1 and ($2 = 'global' or ($2 = 'local') = (id = $3))`, [u.id, scope, c.session_id]);
    return json(res, 204);
  }
  fail(res, 404, 'not_found', 'Not implemented in the local stack');
}

const disk = (bucket, name) => path.join(files, bucket, b64(name));
async function serve(req, res, url, bucket, name) {
  const [o] = await q('select metadata from storage.objects where bucket_id = $1 and name = $2', [bucket, name]);
  const file = disk(bucket, name);
  if (!o || !existsSync(file)) return fail(res, 404, 'not_found', 'Object not found');
  const size = statSync(file).size, h = { ...cors, 'content-type': o.metadata.mimetype, 'accept-ranges': 'bytes', 'cache-control': 'max-age=3600', 'x-content-type-options': 'nosniff' };
  if (url.searchParams.has('download')) h['content-disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(url.searchParams.get('download') || 'file')}`;
  const r = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
  if (r && +r[1] < size) {
    const start = +r[1], end = r[2] ? Math.min(+r[2], size - 1) : size - 1;
    res.writeHead(206, { ...h, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 });
    return createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...h, 'content-length': size }); createReadStream(file).pipe(res);
}
async function storage(req, res, url) {
  const p = decodeURIComponent(url.pathname.slice('/storage/v1/object/'.length)).split('/');
  if (req.method === 'GET' && p[0] === 'public') {
    const [b] = await q('select public from storage.buckets where id = $1', [p[1]]);
    return b?.public ? serve(req, res, url, p[1], p.slice(2).join('/')) : fail(res, 400, 'not_found', 'Bucket not found');
  }
  if (req.method === 'GET' && p[0] === 'sign') {
    const c = verify(url.searchParams.get('token')), key = p.slice(1).join('/');
    return c?.url === key ? serve(req, res, url, p[1], p.slice(2).join('/')) : fail(res, 400, 'invalid_jwt', 'Invalid or expired link');
  }
  const claims = bearer(req);
  if (!claims || claims.role === 'anon') return fail(res, 403, 'unauthorized', 'Not signed in');
  if (req.method === 'POST' && p[0] === 'sign') {
    const [, bucket, ...rest] = p, name = rest.join('/'), { expiresIn } = await body(req);
    const rows = await asUser(claims, (c) => c.query('select 1 from storage.objects where bucket_id = $1 and name = $2', [bucket, name]));
    if (!rows.rowCount) return fail(res, 400, 'not_found', 'Object not found');
    return json(res, 200, { signedURL: `/object/sign/${bucket}/${encodeURI(name)}?token=${sign({ url: `${bucket}/${name}`, exp: Date.now() / 1000 + expiresIn })}` });
  }
  if (req.method === 'DELETE' && claims.role === 'service_role') {
    const { prefixes } = await body(req);
    for (const n of prefixes) await rm(disk(p[0], n), { force: true });
    return json(res, 200, await q('delete from storage.objects where bucket_id = $1 and name = any($2) returning name', [p[0], prefixes]));
  }
  if (req.method === 'POST') {
    const [bucket, ...rest] = p, name = rest.join('/'), [b] = await q('select * from storage.buckets where id = $1', [bucket]);
    const mime = (req.headers['content-type'] ?? 'application/octet-stream').split(';')[0], file = disk(bucket, name);
    if (!b) return fail(res, 400, 'not_found', 'Bucket not found');
    if (b.allowed_mime_types && !b.allowed_mime_types.includes(mime)) return fail(res, 415, 'invalid_mime_type', `mime type ${mime} is not supported`);
    if ((await q('select 1 from storage.objects where bucket_id = $1 and name = $2', [bucket, name])).length) return fail(res, 409, 'Duplicate', 'The resource already exists');
    mkdirSync(path.dirname(file), { recursive: true });
    let size = 0; const out = createWriteStream(file);
    for await (const chunk of req) { size += chunk.length; if (size > b.file_size_limit) break; if (!out.write(chunk)) await new Promise((r) => out.once('drain', r)); }
    await new Promise((r) => out.end(r));
    try {
      if (size > b.file_size_limit) { await rm(file); return fail(res, 413, 'too_large', 'The object exceeded the maximum allowed size'); }
      await asUser(claims, (c) => c.query('insert into storage.objects (bucket_id, name, owner_id, metadata) values ($1,$2,$3,$4)', [bucket, name, claims.sub, { size, mimetype: mime }]));
    } catch { await rm(file, { force: true }); return fail(res, 403, 'unauthorized', 'new row violates row-level security policy'); }
    return json(res, 200, { Key: `${bucket}/${name}` });
  }
  fail(res, 404, 'not_found', 'Not implemented in the local stack');
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    if (url.pathname.startsWith('/rest/v1/')) {
      const headers = { ...req.headers }; delete headers.apikey;
      const up = http.request({ host: '127.0.0.1', port: RESTPORT, method: req.method, path: url.pathname.slice(8) + url.search, headers }, (r) => { res.writeHead(r.statusCode, { ...r.headers, ...cors }); r.pipe(res); });
      up.on('error', () => fail(res, 503, 'unavailable', 'PostgREST is not ready')); return req.pipe(up);
    }
    if (url.pathname.startsWith('/auth/v1/')) return await auth(req, res, url);
    if (url.pathname.startsWith('/storage/v1/object/')) return await storage(req, res, url);
    json(res, 200, { name: 'NsApp local stack' });
  } catch (e) { console.error(req.method, url.pathname, e.message); if (!res.headersSent) fail(res, 500, 'unexpected', e.message); }
});

// Realtime: Phoenix channel protocol, server → client broadcasts only.
const subs = new Map();
const wss = new WebSocketServer({ server, path: '/realtime/v1/websocket' });
wss.on('connection', (ws, req) => {
  const v2 = new URL(req.url, 'http://x').searchParams.get('vsn') !== '1.0.0';
  ws.push_ = (join_ref, ref, topic, event, payload) => ws.send(JSON.stringify(v2 ? [join_ref, ref, topic, event, payload] : { join_ref, ref, topic, event, payload }));
  ws.joined = new Map();
  ws.on('message', async (raw) => {
    const m = JSON.parse(raw), [join_ref, ref, topic, event, payload] = v2 ? m : [m.join_ref, m.ref, m.topic, m.event, m.payload];
    const reply = (status, response = {}) => ws.push_(join_ref, ref, topic, 'phx_reply', { status, response });
    if (event === 'heartbeat' || event === 'access_token') return reply('ok');
    const t = topic.replace(/^realtime:/, '');
    if (event === 'phx_leave') { subs.get(t)?.delete(ws); ws.joined.delete(t); return reply('ok'); }
    if (event !== 'phx_join') return;
    const claims = verify(payload.access_token); let ok = false;
    if (claims?.sub) try { ok = (await asUser(claims, (c) => c.query('select 1 from realtime.messages limit 1'), t)).rowCount > 0; } catch { ok = false; }
    if (!ok) return reply('error', { reason: 'Unauthorized: You do not have permissions to read from this Channel topic' });
    if (!subs.has(t)) subs.set(t, new Set());
    subs.get(t).add(ws); ws.joined.set(t, join_ref); reply('ok', { postgres_changes: [] });
  });
  ws.on('close', () => { for (const t of ws.joined.keys()) subs.get(t)?.delete(ws); });
});
const listener = new pg.Client(conn); await listener.connect(); await listener.query('listen local_realtime');
let queue = [], busy = false;
listener.on('notification', async (n) => {
  queue.push(n.payload); if (busy) return; busy = true;
  while (queue.length) {
    const ids = queue; queue = [];
    const rows = await q('with d as (delete from realtime.messages where id = any($1::bigint[]) returning *) select * from d order by id', [ids]);
    for (const r of rows) for (const ws of subs.get(r.topic) ?? []) ws.push_(ws.joined.get(r.topic), null, `realtime:${r.topic}`, 'broadcast', { type: 'broadcast', event: r.event, payload: r.payload });
  }
  busy = false;
});
setInterval(() => q('select public.purge_expired()').catch((e) => console.error('purge', e.message)), 60_000);

const envFile = path.join(root, env.STACK_ENV_FILE ?? 'apps/web/.env.local');
if (!existsSync(envFile)) {
  const m = await import('web-push'), v = (m.default ?? m).generateVAPIDKeys();
  writeFileSync(envFile, `# Written by "npm run stack" for LOCAL DEVELOPMENT. See .env.example for production.
NEXT_PUBLIC_SUPABASE_URL=http://localhost:${PORT}
NEXT_PUBLIC_SUPABASE_ANON_KEY=${ANON}
SUPABASE_SERVICE_ROLE_KEY=${SERVICE}
NEXT_PUBLIC_LOCAL_AUTH=1
NEXT_PUBLIC_VAPID_PUBLIC_KEY=${v.publicKey}
VAPID_PRIVATE_KEY=${v.privateKey}
VAPID_SUBJECT=mailto:admin@example.com
`);
}
writeFileSync(path.join(dir, 'keys.json'), JSON.stringify({ url: `http://localhost:${PORT}`, anon: ANON, service: SERVICE, db: `postgres://postgres@127.0.0.1:${PGPORT}/postgres` }));
for (let i = 0; i < 50; i++) { try { if ((await fetch(`http://127.0.0.1:${RESTPORT}/`)).status < 500) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 200)); }
server.listen(PORT, '127.0.0.1', () => console.log(`NsApp local stack ready on http://localhost:${PORT}`));
