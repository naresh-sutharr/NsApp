import { createHmac } from 'node:crypto';
import { caller } from '@/lib/server';

/** STUN plus short-lived TURN credentials (coturn "use-auth-secret"). */
export async function GET(req: Request) {
  const user = await caller(req); if (!user) return new Response(null, { status: 401 });
  const iceServers: object[] = [];
  const stun = process.env.STUN_URLS?.split(',').filter(Boolean); if (stun?.length) iceServers.push({ urls: stun });
  const turn = process.env.TURN_URLS?.split(',').filter(Boolean), secret = process.env.TURN_SECRET;
  if (turn?.length && secret) { const username = `${Math.floor(Date.now() / 1000) + 3600}:${user}`; iceServers.push({ urls: turn, username, credential: createHmac('sha1', secret).update(username).digest('base64') }); }
  return Response.json({ iceServers }, { headers: { 'cache-control': 'no-store' } });
}
