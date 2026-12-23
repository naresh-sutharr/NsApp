// Device lock for the app and for locked chats. It is a local gate only: the PIN is stretched with PBKDF2
// and kept on this device; an optional passkey check lets the device's fingerprint / face reader unlock it.
import { ask } from '@/components/ui';
import { LOCK, toast, useApp } from './store';

interface Saved { salt: string; hash: string; app: boolean; cred?: string }
const read = (): Saved | null => { try { return JSON.parse(localStorage.getItem(LOCK) ?? 'null'); } catch { return null; } };
const write = (s: Saved | null) => { if (s) localStorage.setItem(LOCK, JSON.stringify(s)); else localStorage.removeItem(LOCK); };
const b64 = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b)));
const raw = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function derive(pin: string, salt: string) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  return b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: raw(salt), iterations: 300_000 }, k, 256));
}
export const lockInfo = () => { const s = read(); return { set: !!s, app: !!s?.app, bio: !!s?.cred }; };
export async function checkPin(pin: string) { const s = read(); return !!s && (await derive(pin, s.salt)) === s.hash; }
export async function createPin(app = false): Promise<boolean> {
  const pin = await ask({ title: 'Create a device PIN', body: 'It unlocks NsApp and your locked chats on this device. If you forget it, log out and sign in again.', input: { label: 'PIN (4 to 8 digits)', max: 8, numeric: true } });
  if (pin === null) return false; if (pin.length < 4) { toast('Use at least 4 digits.'); return false; }
  const salt = b64(crypto.getRandomValues(new Uint8Array(16)).buffer); write({ salt, hash: await derive(pin, salt), app }); useApp.setState({ unlocked: true }); return true;
}
export async function unlockChats(): Promise<boolean> {
  if (useApp.getState().unlocked) return true; const s = read(); if (!s) return createPin();
  if (s.cred && (await checkBio())) { useApp.setState({ unlocked: true }); return true; }
  const pin = await ask({ title: 'Enter your device PIN', input: { label: 'PIN', max: 8, numeric: true } }); if (pin === null) return false;
  if (await checkPin(pin)) { useApp.setState({ unlocked: true }); return true; } toast('Wrong PIN'); return false;
}
export async function setAppLock(on: boolean) { const s = read(); if (on && !s) return createPin(true); if (s) write({ ...s, app: on }); return true; }
export const bioAvailable = async () => !!(await window.PublicKeyCredential?.isUserVerifyingPlatformAuthenticatorAvailable?.().catch(() => false));
export async function addBio() {
  const s = read(), me = useApp.getState().me!; if (!s) return false;
  try {
    const c = (await navigator.credentials.create({ publicKey: { challenge: crypto.getRandomValues(new Uint8Array(32)), rp: { name: 'NsApp' }, user: { id: new TextEncoder().encode(me.id), name: me.display_name, displayName: me.display_name }, pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }], authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required' } } })) as PublicKeyCredential | null;
    if (!c) return false; write({ ...s, cred: b64(c.rawId) }); return true;
  } catch { toast('Could not turn on fingerprint or face unlock.'); return false; }
}
export async function checkBio() {
  const s = read(); if (!s?.cred) return false;
  try { return !!(await navigator.credentials.get({ publicKey: { challenge: crypto.getRandomValues(new Uint8Array(32)), allowCredentials: [{ type: 'public-key', id: raw(s.cred) }], userVerification: 'required' } })); } catch { return false; }
}
