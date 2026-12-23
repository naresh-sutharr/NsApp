# NsApp: feature report

Last checked 23 December 2026, on Windows 11 with desktop Chrome, against the **local** backend (real PostgreSQL and PostgREST, with
stand-ins for Supabase Auth, Storage and Realtime). It has **not** been run against a hosted Supabase project yet.

Tested = covered by an automated test that passes. Built = the code is there and used by the UI, but no browser test uses it (some, such as disappearing and forwarded messages, have backend tests).

## Completed

| Area | Tested | Built, no browser test |
| --- | --- | --- |
| Accounts | Username and password sign-up and sign-in, finding people by username or name, changing password, profile setup, two-step PIN, device list and remote sign-out, account deletion (backend only) | Changing username (backend test only), app lock, fingerprint unlock, data export |
| Chats | Real-time messages, receipts, typing, online state, reply, edit, reactions, star, delete for everyone, search, pin, archive, drafts, block, offline queue, older history | Disappearing messages, locked chats, favorites, forward, mute, mark unread |
| Media | Photos (compressed), documents, voice messages, view once, polls, stickers, contacts, location, live location | Video, camera capture, storage usage |
| Calls | Video call with live media both ways, decline, missed, three-person group call | Switching camera, up to 8 people, reconnecting after network loss |
| Groups | Create, mentions, admin-only sending, invite link | Other admin permissions, editing details |
| Communities | Create, announcement group, linked group | Editing, invite link |
| Status and channels | Post, view, react; create, find, follow, live posts | Photo and video status, audience choice, editing a channel |
| App | Offline start, light and dark, phone and desktop layouts, Gujarati | Install prompt, push notifications, Hindi |
| Admin | Access limited to administrators, no access to private chats | Resolving reports, suspending, announcements in the browser |

## Partially completed

- **Hindi and Gujarati** cover the main screens; less common text is still English.
- **Live location** is shared only while the app is open. Browsers do not allow it in the background.
- **Notification sounds** are built in; custom sound files cannot be chosen.
- **GIFs** can be sent as files; there is no online GIF search.
- **Chat export** works; restoring from a backup does not exist.
- **Deleted files**: `orphaned_media()` lists them, but no scheduled job removes them.
- **Network usage** in Settings counts only the current session.
- **Content security policy** still allows inline scripts.

## Blocked: needs an account or decision from you

| Needed | For |
| --- | --- |
| Supabase project | Running it for real users |
| TURN server | Calls on mobile networks and strict firewalls |
| HTTPS domain and hosting | Installing, calls and notifications outside localhost |
| VAPID keys (free, one command) | Push notifications |
| Support email and legal review | The Terms and Privacy pages are only templates |

## Remaining: not built

- Native Android and iOS apps (this delivery is the web PWA)
- End-to-end encryption
- Linking a device by QR code (a second device signs in with the username and password)
- Screen sharing in calls
- Password recovery by email or SMS (the operator resets it with `tools/reset-password.mjs`)
- Scheduled messages, broadcast lists, several accounts in one browser

## Test results

| Check | Result |
| --- | --- |
| TypeScript, ESLint, production build | Pass |
| Backend and permission tests | 13 of 13 |
| Browser tests with two or three accounts | 25 of 25 |
| `npm audit` (production packages) | 0 known vulnerabilities |
| Server secrets in browser files | None found |

Browser tests need about 2 GB of free memory: with less, Chrome pages crash and unrelated tests fail. Run suites one at a time in that case.

Lighthouse, signed-out welcome page, local production server, measured before sign-in changed to username and password:

| | Performance | Accessibility | Best practices | SEO | LCP | Blocking time |
| --- | --- | --- | --- | --- | --- | --- |
| Mobile (3 runs) | 77, 81, 77 | 100 | 100 | 100 | 2.8 s | 600–790 ms |
| Desktop (1 run) | 99 | 100 | 100 | 100 | 0.7 s | 80 ms |

Mobile performance is held back mainly by script work at startup. Lighthouse did not measure the signed-in screens.

One video-call test timed out once during development while the computer was overloaded. It has passed in every run since, and the cause was not proven.

## Not verified

Hosted Supabase (including username sign-in there), push delivery to a device, TURN, Safari, Firefox, physical phones, and behaviour with many simultaneous users.
