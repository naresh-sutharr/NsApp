# Security

**Messages are not end-to-end encrypted.** They are protected in transit by HTTPS and at rest by access control. Whoever runs the
database can read them. The app says this in its Help and Privacy screens; do not advertise otherwise. Adding E2EE means
adopting an audited library (for example libsignal or MLS) and reworking search, multi-device, push previews and moderation.

## How access is enforced

- Browsers have no direct table access. Row-level security is on for every table with no permissive policy, and table grants are revoked.
  All reads and writes go through functions in `supabase/migrations` that check the caller first.
- `app.me()` runs on every call. It rejects signed-out devices immediately (it checks the session row, not just the token), suspended accounts, and devices that have not passed the two-step PIN.
- Realtime: a user can listen only to their own private topic, and clients cannot broadcast. Typing, receipts and call signalling go through checked functions.
- Files: private bucket. You can upload only to your own folder. Reading requires a current message, status or channel post that you may see. Links expire after an hour. View-once files are readable for one minute after opening.
- Profile photos are in a public bucket with unguessable names, and the name is only revealed to people allowed to see the photo.
- Usernames and display names are public to anyone with an account, like on Instagram. Search is limited to 600 lookups an hour and 20 results each, and people who blocked you are left out.
- Passwords: at least 6 characters, stored only as a bcrypt hash by Supabase Auth. Changing one signs out other devices. Usernames map to `.invalid` addresses, so no reset email can reach anybody.
- Anyone who can open the site can create an account.
- Rate limits: sending, search, reactions, reports, invites, group creation, calls. Sign-in attempts are limited by Supabase Auth per IP address (the local stack locks an account for 15 minutes after ten wrong passwords).
- Two-step PIN: bcrypt, with a growing lockout after five failures.
- The service-role key is used only in `app/api/push`. It must never have a `NEXT_PUBLIC_` name.
- Headers: content security policy, no framing, HSTS, no referrer. Scripts allow `unsafe-inline` because pages are static; a nonce-based policy would need dynamic rendering.

## Limits to know about

- View once cannot stop screenshots. App lock and locked chats protect against someone picking up an unlocked device, not against malware or developer tools.
- Blocking is silent: the blocked person sees one tick.
- After a device is signed out, a realtime connection that is already open can stay up until its token expires (at most one hour). The app itself signs out at once.
- `tools/local` is for development. It uses plain HTTP and a database without a password. Never expose it to a network.
- Files are not virus scanned. `public.orphaned_media()` lists unreferenced files; schedule their removal through the Storage API.
- No independent security audit has been done.

New functions in the `public` schema are callable by signed-in users by default on Supabase. Start them with `app.me()` or revoke access.
