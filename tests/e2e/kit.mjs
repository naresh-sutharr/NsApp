// Shared browser helpers. Uses the installed Chrome with fake camera and microphone.
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { cleanup, keys, newName, PASSWORD, root, sql, user } from '../helper.mjs';
export { cleanup, keys, PASSWORD, sql };
export const APP = process.env.APP_URL ?? 'http://localhost:3000';
const chrome = [process.env.CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => p && existsSync(p));
// run.mjs starts one shared browser for all suites; a suite run on its own starts its own.
export const options = { executablePath: chrome, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--disable-features=WebRtcHideLocalIpsWithMdns'] };
export const launch = () => (process.env.BROWSER_WS ? chromium.connect(process.env.BROWSER_WS) : chromium.launch(options));
export const shots = path.join(root, 'tests/screenshots'); mkdirSync(shots, { recursive: true });
export const shot = (page, name) => page.screenshot({ path: path.join(shots, `${name}.png`) });
export const DESK = { width: 1366, height: 820 }, PHONE = { width: 390, height: 844 };

async function open(browser, { viewport = DESK, dark = false, ...opt }, session) {
  const ctx = await browser.newContext({ viewport, locale: 'en-IN', colorScheme: dark ? 'dark' : 'light', hasTouch: viewport === PHONE, isMobile: viewport === PHONE, permissions: ['microphone', 'camera', 'clipboard-read', 'clipboard-write', 'geolocation', 'notifications'], geolocation: { latitude: 23.0225, longitude: 72.5714 }, ...opt });
  if (session) await ctx.addInitScript((v) => { if (!sessionStorage.seeded) { sessionStorage.seeded = 1; localStorage.setItem('nsapp-auth', v); } }, JSON.stringify(session));
  const page = await ctx.newPage(); page.setDefaultTimeout(15_000); page.errors = [];
  page.on('crash', () => console.log('PAGE CRASH', page.url()));
  page.on('pageerror', (e) => page.errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_INTERNET|WebSocket/.test(m.text())) page.errors.push(m.text()); });
  return { ctx, page };
}
/** Register through the real sign-in screens. */
export async function register(browser, name, opt = {}) {
  const username = newName(), { ctx, page } = await open(browser, opt);
  await page.goto(APP); await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('textbox', { name: /^Username/ }).fill(username); await page.getByLabel(/^Password/).fill(PASSWORD); if (opt.shot) await shot(page, opt.shot); await page.locator('button[type=submit]').click();
  await page.getByRole('textbox', { name: /^Name/ }).fill(name); await page.getByRole('button', { name: 'Done' }).click(); await page.getByText('No chats yet').waitFor();
  const [{ id }] = await sql('select id from profiles where username = $1', [username]); return { page, ctx, name, username, id };
}
/** Same result through the API, for suites that are not about signing in. */
export async function signIn(browser, name, opt = {}) { const u = await user(name); const { ctx, page } = await open(browser, opt, u.session); return { page, ctx, name, username: u.username, id: u.id }; }
export async function befriend(...l) { for (const a of l) for (const b of l) if (a !== b) await sql('insert into contacts (owner_id, contact_id) values ($1,$2) on conflict do nothing', [a.id, b.id]); await Promise.all(l.map((a) => a.page.goto(APP).then(() => a.page.getByText('No chats yet').waitFor()))); }
export const openChat = async (a, b) => { await a.page.goto(`${APP}/new`); await a.page.getByRole('button', { name: new RegExp(`^${b.name}`) }).click(); await a.page.getByRole('textbox', { name: 'Type a message' }).waitFor(); };
export const say = async (a, text) => { const b = a.page.getByRole('textbox', { name: 'Type a message' }); await b.fill(text); await b.press('Enter'); };
export const bubble = (a, text) => a.page.locator('[id^="m-"]').filter({ hasText: text }).last();
export const heap = async (u) => { const c = await u.ctx.newCDPSession(u.page); await c.send('HeapProfiler.collectGarbage'); const { usedSize } = await c.send('Runtime.getHeapUsage'); await c.detach(); return Math.round(usedSize / 1048576); };
