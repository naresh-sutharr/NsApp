import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { APP, bubble, cleanup, launch, PHONE, register, say, shot, sql } from './kit.mjs';

let browser, a, b;
before(async () => { browser = await launch(); [a, b] = await Promise.all([register(browser, 'Asha Patel'), register(browser, 'Bharat Shah', { viewport: PHONE, dark: true, shot: 'phone-signup-dark' })]); });
after(async () => { await browser?.close(); await cleanup(); });

test('find someone by username and exchange messages in real time', async () => {
  await a.page.goto(`${APP}/new`); await a.page.getByLabel('Search by username or name').fill(b.username.slice(0, 10)); const hit = a.page.getByRole('button', { name: new RegExp(`Bharat Shah.*@${b.username}`) }); await hit.waitFor(); await shot(a.page, 'desktop-find-people'); await hit.click(); await a.page.getByRole('textbox', { name: 'Type a message' }).waitFor();
  await a.page.goto(`${APP}/new`); await a.page.getByRole('button', { name: 'New contact' }).click(); const d = a.page.getByRole('dialog'); await d.getByLabel(/^Username/).fill('t_no_such_person'); await d.getByRole('button', { name: 'Save' }).click(); await d.getByText('was not found').waitFor();
  await d.getByLabel(/^Username/).fill(b.username); await d.getByRole('button', { name: 'Save' }).click(); await a.page.getByRole('textbox', { name: 'Type a message' }).waitFor();
  await say(a, 'Hello Bharat! Kem cho? 👋'); await bubble(a, 'Kem cho').getByLabel('Delivered').waitFor();
  const row = b.page.getByRole('button', { name: /Asha Patel/ }); await row.waitFor(); await row.getByLabel(/1 unread/).waitFor(); await shot(b.page, 'phone-list-dark');
  await row.click(); await bubble(b, 'Kem cho').waitFor(); await bubble(a, 'Kem cho').getByLabel('Read').waitFor();
  await b.page.getByRole('textbox', { name: 'Type a message' }).pressSequentially('Maja ma'); await a.page.locator('.dots').waitFor();
  await b.page.getByRole('button', { name: 'Send' }).click(); await bubble(a, 'Maja ma').waitFor(); await a.page.getByTestId('presence').getByText('online').waitFor();
});
test('reply, react, edit, star, delete for everyone', async () => {
  await say(a, 'See https://example.com and *bold* text'); const m = bubble(a, 'example.com'); await m.getByLabel('Read').waitFor(); assert.equal(await m.locator('a').getAttribute('rel'), 'noopener noreferrer');
  await m.click({ button: 'right', position: { x: 900, y: 10 } }).catch(() => m.click({ button: 'right' })); await a.page.getByLabel('React ❤️').click(); await bubble(b, 'example.com').getByLabel(/Reactions: ❤️/).waitFor();
  await m.click({ button: 'right' }); await a.page.getByRole('menuitem', { name: 'Edit' }).click(); await a.page.getByRole('textbox', { name: 'Type a message' }).fill('Edited message'); await a.page.getByRole('button', { name: 'Save' }).click(); await bubble(b, 'Edited message').waitFor();
  await bubble(a, 'Maja ma').click({ button: 'right' }); await a.page.getByRole('menuitem', { name: 'Reply' }).click(); await say(a, 'A reply'); await bubble(b, 'A reply').getByText('Maja ma').waitFor();
  await bubble(a, 'A reply').click({ button: 'right' }); await a.page.getByRole('menuitem', { name: 'Star', exact: true }).click(); await bubble(a, 'A reply').getByLabel('Starred').waitFor();
  await say(a, 'Oops'); await bubble(b, 'Oops').waitFor(); await bubble(a, 'Oops').getByLabel('Read').waitFor(); await bubble(a, 'Oops').click({ button: 'right' }); await a.page.getByRole('menuitem', { name: 'Delete' }).click(); await a.page.getByText('Delete for everyone').click(); await a.page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click(); await b.page.getByText('This message was deleted').first().waitFor();
});
test('messages written offline are sent once after reconnecting', async () => {
  await a.ctx.setOffline(true); await say(a, 'Written offline 1'); await say(a, 'Written offline 2'); await bubble(a, 'offline 1').getByLabel('Waiting to send').waitFor(); await a.page.getByText('You are offline').waitFor();
  await a.ctx.setOffline(false); await bubble(b, 'offline 2').waitFor({ timeout: 25_000 }); await bubble(a, 'offline 2').getByLabel('Read').waitFor();
  const n = await sql(`select count(*)::int n from messages where sender_id = $1 and body like 'Written offline%'`, [a.id]); assert.equal(n[0].n, 2);
});
test('older messages load while scrolling and search jumps to them', async () => {
  const [{ conversation_id: c }] = await sql('select conversation_id from conversation_members where user_id = $1', [a.id]);
  await sql(`insert into messages (id, conversation_id, sender_id, kind, body, created_at) select gen_random_uuid(), $1, $2, 'text', 'History line ' || i, now() from generate_series(1, 150) i`, [c, b.id]);
  await a.page.reload(); await bubble(a, 'History line 150').waitFor(); assert.equal(await a.page.getByText('History line 20', { exact: true }).count(), 0);
  const log = a.page.getByRole('log'); for (let i = 0; i < 12 && !(await a.page.getByText('History line 40', { exact: true }).count()); i++) { await log.evaluate((e) => { e.scrollTop = 0; }); await a.page.waitForTimeout(250); } await a.page.getByText('History line 40', { exact: true }).waitFor();
  await a.page.getByRole('button', { name: 'Search in chat' }).click(); await a.page.getByRole('textbox', { name: 'Search in chat' }).fill('Kem cho'); await a.page.getByText('1 of 1').waitFor(); await a.page.locator('.flash').waitFor(); await a.page.getByRole('button', { name: 'Close' }).first().click();
  await a.page.getByLabel('Scroll to latest message').click(); await shot(a.page, 'desktop-chat-light'); await shot(b.page, 'phone-chat-dark');
});
test('chat actions: pin, archive, draft, block', async () => {
  const row = a.page.locator('[data-conv]').first(); await row.click({ button: 'right' }); await a.page.getByRole('menuitem', { name: 'Pin chat' }).click(); await row.getByLabel('Pinned').waitFor();
  await a.page.getByRole('textbox', { name: 'Type a message' }).fill('unfinished'); await a.page.getByRole('button', { name: 'Updates' }).click(); await a.page.getByRole('button', { name: 'Chats', exact: true }).click(); await row.getByText('unfinished').waitFor();
  await row.click({ button: 'right' }); await a.page.getByRole('menuitem', { name: 'Archive chat' }).click(); await a.page.getByRole('button', { name: /^Archived/ }).click(); await row.click({ button: 'right' }); await a.page.getByRole('menuitem', { name: 'Unarchive' }).click(); await a.page.goto(APP); await row.waitFor();
  await b.page.getByRole('button', { name: /Asha Patel, Info/ }).click(); await b.page.getByRole('button', { name: 'Block' }).click(); await b.page.getByRole('dialog').last().getByRole('button', { name: 'Block' }).last().click(); await b.page.getByRole('button', { name: 'Unblock' }).first().waitFor();
  await row.click(); await a.page.getByRole('textbox', { name: 'Type a message' }).fill(''); await say(a, 'Can you see this?'); await bubble(a, 'Can you see').getByLabel('Sent').waitFor(); await b.page.waitForTimeout(500); assert.equal(await b.page.getByText('Can you see this?').count(), 0);
});
test('no unexpected browser errors', () => { assert.deepEqual([...a.page.errors, ...b.page.errors], []); });
