import { t } from './i18n';
import { send, toast } from './store';
import { rpc } from './supabase';

export const locate = () => new Promise<{ lat: number; lng: number }>((res, rej) => navigator.geolocation.getCurrentPosition((p) => res({ lat: p.coords.latitude, lng: p.coords.longitude }), rej, { enableHighAccuracy: true, timeout: 15_000 }));
const watches = new Map<string, () => void>();
/** Share position updates for one message until it expires, is stopped, or the app closes. */
export function follow(id: string, until: string) {
  if (watches.has(id)) return;
  let last = Date.now(); const w = navigator.geolocation.watchPosition((p) => {
    if (Date.now() > new Date(until).getTime()) { watches.get(id)?.(); return; } if (Date.now() - last < 12_000) return; last = Date.now();
    rpc('update_live_location', { p_id: id, p_lat: p.coords.latitude, p_lng: p.coords.longitude }).catch(() => undefined);
  }, () => undefined, { enableHighAccuracy: true });
  watches.set(id, () => { navigator.geolocation.clearWatch(w); watches.delete(id); });
}
export const following = (id: string) => watches.has(id);
export async function stopLive(id: string, lat: number, lng: number) { watches.get(id)?.(); await rpc('update_live_location', { p_id: id, p_lat: lat, p_lng: lng, p_stop: true }); }
export async function sendLocation(conv: string, minutes: number) {
  try { const p = await locate(); if (!minutes) { await send(conv, { kind: 'location', body: '', meta: p }); return; } const until = new Date(Date.now() + minutes * 60_000).toISOString(); follow(await send(conv, { kind: 'live_location', body: '', meta: { ...p, until } }), until); }
  catch (e) { toast((e as GeolocationPositionError).code === 1 ? t('Allow location access in your browser to share it.') : t('Your location could not be found.')); }
}
