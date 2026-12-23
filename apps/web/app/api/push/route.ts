import * as webpush from 'web-push';
import { caller, service } from '@/lib/server';

interface Target { endpoint: string; p256dh: string; auth: string; conversation_id: string; group: string | null; sender: string; kind: string; preview: string | null }
const LABEL: Record<string, string> = { image: '📷 Photo', video: '🎥 Video', gif: 'GIF', audio: '🎵 Audio', voice: '🎤 Voice message', document: '📄 Document', sticker: 'Sticker', contact: '👤 Contact', location: '📍 Location', live_location: '📍 Live location', poll: '📊 Poll', voice_call: 'Incoming voice call', video_call: 'Incoming video call' };
const uuid = (v: unknown) => (typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v) ? v : null);

/** Called by the sender after a message or call is stored; the database decides who is notified. */
export async function POST(req: Request) {
  const pub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY, priv = process.env.VAPID_PRIVATE_KEY; if (!pub || !priv) return new Response(null, { status: 204 });
  const user = await caller(req); if (!user) return new Response(null, { status: 401 });
  const b = await req.json().catch(() => ({})), message = uuid(b.message), call = uuid(b.call); if (!message && !call) return new Response(null, { status: 400 });
  const targets = await service<Target[]>('push_targets', { p_sender: user, p_message: message, p_call: call });
  webpush.setVapidDetails(process.env.VAPID_SUBJECT ?? 'mailto:admin@example.com', pub, priv);
  await Promise.all(targets.map(async (x) => {
    const text = x.preview === null ? 'New message' : x.preview || LABEL[x.kind] || 'New message';
    const payload = JSON.stringify({ title: x.preview === null ? 'NsApp' : (x.group ?? x.sender), body: x.group && x.preview !== null ? `${x.sender}: ${text}` : text, tag: x.conversation_id, url: `/c/${x.conversation_id}`, call: !!call });
    try { await webpush.sendNotification({ endpoint: x.endpoint, keys: { p256dh: x.p256dh, auth: x.auth } }, payload, { TTL: call ? 40 : 86400, urgency: call ? 'high' : 'normal' }); }
    catch (e) { const s = (e as { statusCode?: number }).statusCode; if (s === 404 || s === 410) await service('drop_push', { p_endpoint: x.endpoint }).catch(() => undefined); }
  }));
  return new Response(null, { status: 204 });
}
