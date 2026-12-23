# NsApp

Stay Connected. A real-time messenger that runs in the browser and installs as an app (PWA).

Next.js 16 · TypeScript · Supabase (PostgreSQL, Auth, Realtime, Storage) · WebRTC · Zustand · Tailwind CSS

## Run it on this computer

Needs Node 22+ and PostgreSQL installed (built and tested with Node 24 and PostgreSQL 18; only its programs are used; your own databases are not touched).
Docker and a Supabase account are not needed.

```
npm install
npm run stack      # terminal 1: database and API on port 54321
npm run build && npm start   # terminal 2: app on http://localhost:3000
```

`npm run dev` gives hot reload instead, but the service worker (offline start) is only active in a production build.

PostgREST must be at `.local/postgrest/postgrest.exe`. It is already there on the machine this was built on. Elsewhere, download
it from https://github.com/PostgREST/postgrest/releases or point `POSTGREST` at it.

To try it with two people, open a normal window and an incognito window and create two accounts.
Sign-in is a username and password. There is no email or SMS, so a forgotten password is reset by you with the command below.

| Command | What it does |
| --- | --- |
| `npm run stack:reset` | Deletes all local data and starts fresh |
| `node tools/make-admin.mjs <username>` | Gives an account access to `/admin` |
| `node tools/reset-password.mjs <username>` | Sets a new random password, signs out that person's devices and turns off their PIN |
| `npm run lint`, `npm run typecheck` | Static checks |
| `npm run test:db` | Backend and permission tests (stack must be running) |
| `npm run test:e2e` | Browser tests in Chrome (stack and app must be running). Add suites after `node tests/e2e/run.mjs`: `chat media social call` |

## Put it online

1. Create a Supabase project. The migrations turn on `pg_cron`, which deletes expired messages and statuses every minute.
2. Apply the database: `npx supabase link`, then `npx supabase db push`.
3. Authentication → Providers → Email: keep it on and turn **off** “Confirm email” (usernames map to `<username>@users.nsapp.invalid`, which cannot receive mail). Check the sign-in rate limits.
4. Realtime → Settings: turn **off** “Allow public access”, so only private channels work.
5. Deploy `apps/web` to any Node host (for example Vercel, root directory `apps/web`) with the variables in `.env.example`. HTTPS is required for calls, notifications and installing.
6. For calls on strict networks run a TURN server (coturn, `use-auth-secret`) and set `TURN_URLS` and `TURN_SECRET`.
7. Sign up once, then `DATABASE_URL=… node tools/make-admin.mjs <username>` to make yourself an administrator.
8. Have the template Terms and Privacy text in `components/Legal.tsx` reviewed and replaced.

## Where things are

```
supabase/migrations   schema, functions (all permission rules), access policies
apps/web/lib          state and sync (store.ts), calls (call.ts), media, offline storage
apps/web/components   screens
apps/web/app/api      push sender and TURN credentials (server only)
tools/local           local stand-in for hosted Supabase, development only
tests                 backend and browser tests
```

See [IMPLEMENTATION.md](IMPLEMENTATION.md) for what is done and what is not, and [docs/SECURITY.md](docs/SECURITY.md).
