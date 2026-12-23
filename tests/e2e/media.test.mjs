import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import sharp from 'sharp';
import { befriend, bubble, cleanup, launch, openChat, signIn, shot } from './kit.mjs';
let browser, a, b;
before(async () => { browser = await launch(); [a, b] = await Promise.all([signIn(browser, 'Meera'), signIn(browser, 'Nikhil', { dark: true })]); await befriend(a, b); await openChat(a, b); });
after(async () => { await browser?.close(); await cleanup(); });
const attach = async (item, file) => { await a.page.getByRole('button', { name: 'Attach' }).click(); const [c] = await Promise.all([a.page.waitForEvent('filechooser'), a.page.getByRole('menuitem', { name: item }).click()]); await c.setFiles(file); };
const kind = (p, k) => p.page.locator(`[data-kind="${k}"]`).last();
test('photo with caption is compressed, delivered and opens full screen', async () => {
  const buffer = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: '#3b82a0' } }).composite([{ input: Buffer.from('<svg width="3000" height="2000"><circle cx="1500" cy="900" r="600" fill="#f2b43c"/></svg>') }]).png().toBuffer();
  await attach('Photos and videos', { name: 'sun.png', mimeType: 'image/png', buffer }); await a.page.getByLabel('Caption').fill('Sunset'); await a.page.getByRole('dialog').getByRole('button', { name: 'Send' }).click();
  await bubble(a, 'Sunset').getByLabel(/Sent|Delivered/).waitFor(); await b.page.getByRole('button', { name: /Meera/ }).first().click(); const img = kind(b, 'image').getByAltText('Sunset'); await img.waitFor(); assert.equal(await img.evaluate((i) => i.decode().then(() => i.naturalWidth)), 1600);
  await kind(b, 'image').getByRole('button', { name: 'Open photo' }).click(); await b.page.getByRole('button', { name: 'Download' }).waitFor(); await b.page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
});
test('document downloads with its own name', async () => {
  await attach('Document', { name: 'Invoice 42.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test') }); await a.page.getByRole('dialog').getByRole('button', { name: 'Send' }).click(); await kind(b, 'document').waitFor();
  const [d] = await Promise.all([b.page.waitForEvent('download'), kind(b, 'document').getByRole('button').first().click()]); assert.equal(d.suggestedFilename(), 'Invoice 42.pdf');
});
test('voice message is recorded, sent and playable', async () => {
  await a.page.getByRole('button', { name: 'Record a voice message' }).click(); await a.page.waitForTimeout(1800); await shot(a.page, 'desktop-recording'); await a.page.getByRole('button', { name: 'Send voice message' }).click();
  const play = kind(b, 'voice').getByRole('button', { name: 'Play' }); await play.waitFor(); await b.page.waitForFunction(() => !document.querySelector('[data-kind=voice] button').disabled); await play.click(); await b.page.waitForFunction(() => document.querySelector('[data-kind=voice] audio').currentTime > 0.2);
});
test('view once opens a single time', async () => {
  const buffer = await sharp({ create: { width: 400, height: 400, channels: 3, background: 'red' } }).jpeg().toBuffer(); await attach('Photos and videos', { name: 'x.jpg', mimeType: 'image/jpeg', buffer }); await a.page.getByRole('switch', { name: 'View once' }).click(); await a.page.getByRole('dialog').getByRole('button', { name: 'Send' }).click();
  const m = kind(b, 'image').getByRole('button').first(); await b.page.waitForFunction(() => [...document.querySelectorAll('[data-kind=image]')].length === 2); await m.click(); await b.page.getByAltText('View once photo').waitFor(); await b.page.getByRole('dialog').getByRole('button', { name: 'Close' }).click(); await kind(a, 'image').getByText('Opened').waitFor(); await kind(b, 'image').getByText('Opened').waitFor();
});
test('poll, sticker, location, contact card, live location', async () => {
  await a.page.getByRole('button', { name: 'Attach' }).click(); await a.page.getByRole('menuitem', { name: 'Poll' }).click(); const d = a.page.getByRole('dialog'); await d.getByLabel('Question').fill('Lunch?'); await d.getByLabel('Option 1').fill('Dosa'); await d.getByLabel('Option 2').fill('Thali'); await d.getByRole('button', { name: 'Send' }).click();
  await kind(b, 'poll').getByRole('radio', { name: /Thali/ }).click(); await kind(a, 'poll').getByRole('radio', { name: 'Thali 1' }).waitFor();
  await a.page.getByRole('button', { name: 'Emoji and stickers' }).click(); await a.page.getByRole('button', { name: 'Stickers', exact: true }).click(); await a.page.getByRole('button', { name: /Namaste/ }).click(); await kind(b, 'sticker').locator('img').waitFor(); await a.page.getByRole('button', { name: 'Emoji and stickers' }).click();
  await a.page.getByRole('button', { name: 'Attach' }).click(); await a.page.getByRole('menuitem', { name: 'Location', exact: true }).click(); await a.page.getByRole('dialog').getByRole('button', { name: 'Send' }).click(); await kind(b, 'location').getByText('23.02250, 72.57140').waitFor();
  await a.page.getByRole('button', { name: 'Attach' }).click(); await a.page.getByRole('menuitem', { name: 'Live location' }).click(); await a.page.getByRole('dialog').getByRole('button', { name: 'Share' }).click(); await kind(b, 'live_location').getByText(/Until/).waitFor(); await a.page.waitForTimeout(12_500); await a.ctx.setGeolocation({ latitude: 23.05, longitude: 72.6 }); await kind(b, 'live_location').getByText(/updated/).waitFor(); await kind(b, 'live_location').locator('a[href*="23.05"]').waitFor(); await kind(a, 'live_location').getByRole('button', { name: /sharing/ }).click(); await kind(b, 'live_location').getByText('Sharing ended').waitFor();
  await shot(b.page, 'desktop-media-dark');
});
test('no unexpected browser errors', () => assert.deepEqual([...a.page.errors, ...b.page.errors], []));
