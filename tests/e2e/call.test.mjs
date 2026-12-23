import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { APP, cleanup, befriend, launch, openChat, signIn, shot, sql } from './kit.mjs';
let browser, a, b;
before(async () => { browser = await launch(); [a, b] = await Promise.all([signIn(browser, 'Kavya'), signIn(browser, 'Rohan')]); await befriend(a, b); await openChat(a, b); });
after(async () => { await browser?.close(); await cleanup(); });
const flowing = (p) => p.page.waitForFunction(() => { const v = [...document.querySelectorAll('[role=dialog] video')].filter((x) => !x.muted && x.srcObject); return v.length > 0 && v.every((x) => x.currentTime > 0.5 && x.srcObject.getTracks().every((t) => t.readyState === 'live' && !t.muted)); }, null, { timeout: 20_000 }).catch(async (e) => { console.log(p.name, await p.page.evaluate(() => JSON.stringify([...document.querySelectorAll('[role=dialog] video')].map((v) => [v.muted, v.currentTime, v.readyState, v.paused, v.srcObject?.getTracks().map((t) => [t.kind, t.readyState, t.muted])])))); throw e; });
test('video call carries live media both ways, then ends for both', async () => {
  await a.page.getByRole('button', { name: 'Video call' }).click(); await b.page.getByRole('button', { name: 'Accept' }).waitFor(); await shot(b.page, 'desktop-incoming-call'); await b.page.getByRole('button', { name: 'Accept' }).click();
  await Promise.all([flowing(a), flowing(b)]); assert.ok(await a.page.evaluate(() => [...document.querySelectorAll('[role=dialog] video')].some((v) => !v.muted && v.videoWidth > 0)));
  await a.page.getByTestId('call-time').getByText(/^0:0[1-9]/).waitFor(); await b.page.getByRole('button', { name: 'Mute microphone' }).click(); await b.page.getByRole('button', { name: 'Turn camera off' }).click(); await a.page.waitForFunction(() => ![...document.querySelectorAll('[role=dialog] video')].some((v) => !v.muted && !v.classList.contains('sr-only'))); await shot(a.page, 'desktop-call');
  await a.page.getByRole('button', { name: 'End call' }).click(); await b.page.getByText('Call ended').waitFor(); await b.page.getByRole('dialog').waitFor({ state: 'detached' });
});
test('voice call can be declined; unanswered call is shown as missed', async () => {
  await a.page.getByRole('button', { name: 'Voice call' }).click(); await b.page.getByRole('button', { name: 'Decline' }).click(); await a.page.getByText('Call declined').waitFor();
  await a.page.getByRole('button', { name: 'Voice call' }).click(); await b.page.getByRole('button', { name: 'Accept' }).waitFor(); await a.page.getByRole('button', { name: 'End call' }).click(); await b.page.getByRole('button', { name: 'Accept' }).waitFor({ state: 'detached' });
  await b.page.goto(`${APP}/calls`); await b.page.getByRole('tab', { name: 'Missed' }).click(); await b.page.getByText(/^Missed ·/).waitFor(); assert.equal((await sql('select count(*)::int n from calls where caller_id = $1 and ended_at is not null', [a.id]))[0].n, 3);
});
test('three people in a group call', async () => {
  const c = await signIn(browser, 'Tara'); await c.page.goto(APP); await sql('insert into contacts (owner_id, contact_id) values ($1,$2)', [a.id, c.id]); await a.page.goto(`${APP}/new`); await a.page.getByRole('button', { name: 'New group' }).click(); await a.page.getByRole('checkbox', { name: 'Rohan' }).click(); await a.page.getByRole('checkbox', { name: 'Tara' }).click(); await a.page.getByRole('button', { name: 'Next' }).click(); await a.page.getByLabel('Group name').fill('Trio'); await a.page.getByRole('button', { name: 'Create group' }).click();
  await a.page.getByRole('button', { name: 'Voice call' }).click(); for (const p of [b, c]) await p.page.getByRole('button', { name: 'Accept' }).click(); await a.page.waitForFunction(() => document.querySelectorAll('[role=dialog] [aria-label="Good connection"], [role=dialog] [aria-label="Fair connection"]').length === 2, null, { timeout: 25_000 }); await c.page.waitForFunction(() => document.querySelectorAll('[role=dialog] [aria-label="Good connection"], [role=dialog] [aria-label="Fair connection"]').length === 2, null, { timeout: 25_000 });
  await a.page.getByRole('button', { name: 'End call' }).click(); await b.page.waitForTimeout(500); assert.equal(await b.page.getByRole('button', { name: 'End call' }).count(), 1, 'call continues for the others'); assert.deepEqual(c.page.errors, []);
});
test('no unexpected browser errors', () => assert.deepEqual([...a.page.errors, ...b.page.errors], []));
