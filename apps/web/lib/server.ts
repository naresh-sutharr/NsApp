const API = process.env.NEXT_PUBLIC_SUPABASE_URL!, ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
/** Resolve the caller from their access token, or null. */
export async function caller(req: Request): Promise<string | null> {
  const authorization = req.headers.get('authorization'); if (!authorization) return null;
  const r = await fetch(`${API}/auth/v1/user`, { headers: { authorization, apikey: ANON }, cache: 'no-store' }).catch(() => null);
  return r?.ok ? ((await r.json()).id as string) : null;
}
export async function service<T>(fn: string, args: object): Promise<T> {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  const r = await fetch(`${API}/rest/v1/rpc/${fn}`, { method: 'POST', cache: 'no-store', headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(args) });
  if (!r.ok) throw new Error(`${fn}: ${r.status}`);
  const s = await r.text(); return (s ? JSON.parse(s) : null) as T;
}
