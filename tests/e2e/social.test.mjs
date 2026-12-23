import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { APP, befriend, cleanup, heap, launch, PASSWORD, PHONE, signIn, shot, sql } from './kit.mjs';
let browser, a, b;
before(async () => { browser = await launch(); [a, b] = await Promise.all([signIn(browser, 'Priya', { viewport: PHONE }), signIn(browser, 'Dev')]); await befriend(a, b); });
after(async () => { await browser?.close(); await cleanup(); });
test('status is posted, viewed and reacted to', async () => {
  await a.page.goto(`${APP}/updates`); await a.page.getByRole('button', { name: 'Write a text status' }).click(); await a.page.getByLabel('Type a status').fill('Hello from Ahmedabad'); await a.page.getByRole('button', { name: 'Post status' }).click();
  await b.page.goto(`${APP}/updates`); await b.page.getByRole('button', { name: /^Priya/ }).click(); await b.page.getByText('Hello from Ahmedabad').waitFor(); await shot(b.page, 'desktop-status'); await b.page.getByRole('button', { name: 'React ❤️' }).click(); await b.page.getByText('Reaction sent').waitFor();
  await a.page.getByRole('button', { name: /My status 1 update/ }).click(); await a.page.getByRole('button', { name: '1 view' }).click(); await a.page.getByText('❤️').waitFor(); await shot(a.page, 'phone-status-views'); await a.page.getByRole('dialog').getByRole('button', { name: 'Close' }).first().click();
});
test('channel: create, find, follow, live update', async () => {
  const name = `Garba ${Date.now() % 1e6}`; await a.page.getByRole('button', { name: 'Explore' }).click(); await a.page.getByRole('button', { name: 'Create channel' }).first().click(); await a.page.getByRole('dialog').getByRole('textbox', { name: /^Name/ }).fill(name); await a.page.getByRole('button', { name: 'Create', exact: true }).click(); await a.page.getByLabel('Broadcast an update').waitFor();
  await b.page.goto(`${APP}/updates`); await b.page.getByRole('button', { name: 'Explore' }).click(); await b.page.getByLabel('Search channels').fill(name); await b.page.getByRole('button', { name: new RegExp(name) }).click(); await b.page.getByRole('button', { name: 'Follow', exact: true }).last().click(); await b.page.getByRole('button', { name: 'Following' }).last().waitFor(); assert.equal(await b.page.getByLabel('Broadcast an update').count(), 0);
  await a.page.getByLabel('Broadcast an update').fill('Season starts Friday'); await a.page.getByRole('button', { name: 'Post update' }).click(); await b.page.getByRole('article').getByText('Season starts Friday').waitFor(); await shot(b.page, 'desktop-channel');
});
test('group: mention, admin-only sending, invite link', async () => {
  await b.page.goto(`${APP}/new`); await b.page.getByRole('button', { name: 'New group' }).click(); await b.page.getByRole('checkbox', { name: 'Priya' }).click(); await b.page.getByRole('button', { name: 'Next' }).click(); await b.page.getByLabel('Group name').fill('Navratri plan'); await b.page.getByRole('button', { name: 'Create group' }).click();
  const box = b.page.getByRole('textbox', { name: 'Type a message' }); await box.pressSequentially('Hi @Pri'); await b.page.getByRole('option', { name: 'Priya' }).click(); await box.press('Enter'); await b.page.getByRole('button', { name: '@Priya' }).waitFor();
  await a.page.goto(APP); await a.page.getByLabel('You were mentioned').waitFor(); await a.page.getByRole('button', { name: /Navratri plan/ }).click(); await a.page.getByRole('button', { name: '@You' }).waitFor();
  await b.page.getByRole('button', { name: /Navratri plan, Info/ }).click(); await b.page.getByRole('switch', { name: 'Members can send messages' }).click(); await a.page.getByText('Only admins can send messages here.').waitFor(); await b.page.getByRole('button', { name: /Invite link/ }).click(); await b.page.getByRole('button', { name: 'Create link' }).click(); const url = await b.page.getByText(/\/join\//).textContent(); await shot(b.page, 'desktop-group-invite');
  const c = await signIn(browser, 'Zoya'); await c.page.goto(url); await c.page.getByRole('button', { name: 'Join' }).click(); await c.page.getByRole('log').getByText(/joined using an invite/).waitFor(); assert.deepEqual(c.page.errors, []);
});
test('community with announcement group', async () => {
  await b.page.goto(`${APP}/communities`); await b.page.getByRole('button', { name: 'New community' }).first().click(); await b.page.getByRole('dialog').getByRole('textbox', { name: /^Name/ }).fill('Sunrise Society'); await b.page.getByRole('button', { name: 'Create', exact: true }).click(); await b.page.getByRole('button', { name: 'Add an existing group' }).click(); await b.page.getByRole('dialog').getByRole('button', { name: 'Add' }).click(); await b.page.getByText('3 members').first().waitFor(); await shot(b.page, 'desktop-community');
});
test('settings: theme, language, PIN, second device can be signed out', async () => {
  await b.page.goto(`${APP}/settings/chats`); await b.page.getByRole('radio', { name: 'Dark' }).check(); assert.ok(await b.page.evaluate(() => document.documentElement.classList.contains('dark'))); await shot(b.page, 'desktop-settings-dark');
  await a.page.goto(`${APP}/settings/language`); await a.page.getByRole('radio', { name: /Gujarati/ }).check(); await a.page.goto(APP); await a.page.getByRole('button', { name: 'ચેટ્સ' }).waitFor(); await shot(a.page, 'phone-gujarati');
  await b.page.goto(`${APP}/settings/account`); await b.page.getByRole('button', { name: /Two-step/ }).click(); await b.page.getByLabel('6-digit PIN').fill('246810'); await b.page.getByRole('dialog').getByRole('button', { name: 'Save' }).click(); await b.page.getByText('Two-step verification is on').waitFor();
  const ctx = await browser.newContext(), p = await ctx.newPage(); await p.goto(APP); await p.getByRole('button', { name: 'Log in' }).click(); await p.getByLabel(/^Username/).fill(b.username); await p.getByLabel(/^Password/).fill('wrong password'); await p.locator('button[type=submit]').click(); await p.getByText('Wrong username or password.').waitFor(); await p.getByLabel(/^Password/).fill(PASSWORD); await p.locator('button[type=submit]').click(); await p.getByLabel('PIN').fill('246810'); await p.getByRole('button', { name: 'Continue' }).click(); await p.getByRole('button', { name: /Navratri plan/ }).waitFor();
  await b.page.goto(`${APP}/settings/devices`); await b.page.getByText(/^Signed in/).first().waitFor(); await b.page.getByRole('button', { name: 'Log out', exact: true }).last().click(); await b.page.getByRole('dialog').getByRole('button', { name: 'Log out' }).click(); await p.getByRole('button', { name: 'Create account' }).waitFor();
  await b.page.goto(`${APP}/settings/password`); await b.page.getByLabel(/^Current password/).fill('not my password'); await b.page.getByLabel(/^New password/).fill('another pass 1'); await b.page.getByRole('button', { name: 'Save' }).click(); await b.page.getByText('Current password is wrong.').waitFor(); await b.page.getByLabel(/^Current password/).fill(PASSWORD); await b.page.getByRole('button', { name: 'Save' }).click(); await b.page.getByText('Password changed.').waitFor();
});
test('installed app opens offline with its chats', async () => {
  await b.page.goto(APP); await b.page.evaluate(() => navigator.serviceWorker.ready); await b.page.reload(); await b.page.getByRole('button', { name: /Navratri plan/ }).waitFor(); await b.page.waitForTimeout(1200); await b.ctx.setOffline(true); await b.page.reload(); await b.page.getByRole('button', { name: /Navratri plan/ }).waitFor(); await b.ctx.setOffline(false);
});
test('admin dashboard is limited to administrators', async () => {
  await a.page.goto(`${APP}/admin`); assert.equal(await a.page.getByText('Admin dashboard').count(), 0); await sql('insert into admins values ($1)', [b.id]); await b.page.goto(`${APP}/admin`); await b.page.getByText('Registered users').waitFor(); await shot(b.page, 'desktop-admin');
});
test('memory stays small', async () => { const n = [await heap(a), await heap(b)]; console.log('heap MB', n); assert.ok(Math.max(...n) < 60, `heap ${n} MB`); });
test('no unexpected browser errors', () => assert.deepEqual([...a.page.errors, ...b.page.errors], []));
