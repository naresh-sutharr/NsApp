import { useEffect, useState } from 'react';
import { ANON, API, ApiError, sb } from './supabase';
import type { Kind, Media } from './types';

export const MAX_BYTES = 50 * 1024 * 1024;
const signed = new Map<string, { url: string; until: number }>();
const blobs = new Map<string, Promise<string>>();

export async function signedUrl(path: string, download?: string) {
  const k = path + (download ?? ''), hit = signed.get(k);
  if (hit && hit.until > Date.now()) return hit.url;
  const { data, error } = await sb.storage.from('media').createSignedUrl(path, 3600, download ? { download } : undefined);
  if (error) throw new ApiError('not_found', !navigator.onLine);
  signed.set(k, { url: data.signedUrl, until: Date.now() + 50 * 60_000 });
  return data.signedUrl;
}
/** Fetch once, keep in Cache Storage (works offline), hand out one object URL per file. */
export function blobUrl(path: string): Promise<string> {
  let p = blobs.get(path);
  if (!p) {
    p = (async () => {
      const cache = await caches.open('nsapp-media'), key = `/media/${path}`;
      let r = await cache.match(key);
      if (!r) { r = await fetch(await signedUrl(path)); if (!r.ok) throw new Error('media'); await cache.put(key, r.clone()).catch(() => undefined); }
      return URL.createObjectURL(await r.blob());
    })();
    p.catch(() => blobs.delete(path)); blobs.set(path, p);
  }
  return p;
}
export const isCached = async (path: string) => blobs.has(path) || !!(await (await caches.open('nsapp-media')).match(`/media/${path}`));
export function useMediaUrl(path: string | undefined, mode: 'blob' | 'stream' = 'blob', enabled = true) {
  const [s, set] = useState<{ path?: string; url?: string; error?: boolean }>({});
  useEffect(() => {
    if (!path || !enabled) return;
    let on = true;
    (mode === 'blob' ? blobUrl(path) : signedUrl(path)).then((url) => on && set({ path, url }), () => on && set({ path, error: true }));
    return () => { on = false; };
  }, [path, mode, enabled]);
  return s.path === path ? s : {};
}
export const avatarUrl = (path: string | null | undefined) => (path ? `${API}/storage/v1/object/public/avatars/${path}` : undefined);

export async function upload(bucket: 'media' | 'avatars', file: Blob, onProgress?: (p: number) => void): Promise<string> {
  const { data } = await sb.auth.getSession(), s = data.session;
  if (!s) throw new ApiError('not_signed_in', false);
  const path = `${s.user.id}/${crypto.randomUUID()}`;
  await new Promise<void>((res, rej) => {
    const x = new XMLHttpRequest();
    x.open('POST', `${API}/storage/v1/object/${bucket}/${path}`);
    x.setRequestHeader('authorization', `Bearer ${s.access_token}`); x.setRequestHeader('apikey', ANON); x.setRequestHeader('content-type', file.type || 'application/octet-stream');
    x.upload.onprogress = (e) => onProgress?.(e.loaded / e.total);
    x.onload = () => (x.status < 300 ? res() : rej(new ApiError('bad_media', x.status >= 500)));
    x.onerror = () => rej(new ApiError('network', true));
    x.send(file);
  });
  return path;
}

const once = (el: HTMLElement, ev: string) => new Promise<void>((res, rej) => { el.addEventListener(ev, () => res(), { once: true }); el.addEventListener('error', () => rej(new Error('decode')), { once: true }); });
function draw(src: CanvasImageSource, w: number, h: number, max: number) {
  const k = Math.min(1, max / Math.max(w, h)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k)); c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height);
  return c;
}
const toBlob = (c: HTMLCanvasElement, type: string, q: number) => new Promise<Blob>((r) => c.toBlob((b) => r(b!), type, q));
export async function squareAvatar(file: File) {
  const b = await createImageBitmap(file), s = Math.min(b.width, b.height), c = document.createElement('canvas');
  c.width = c.height = Math.min(640, s); c.getContext('2d')!.drawImage(b, (b.width - s) / 2, (b.height - s) / 2, s, s, 0, 0, c.width, c.height);
  return toBlob(c, 'image/jpeg', 0.86);
}
export function kindOf(f: File): Kind { return f.type === 'image/gif' ? 'gif' : /^image\/(jpeg|png|webp|avif|bmp)/.test(f.type) ? 'image' : /^video\/(mp4|webm|quicktime|ogg)/.test(f.type) ? 'video' : f.type.startsWith('audio/') ? 'audio' : 'document'; }

/** Validate, compress and describe a file before it is uploaded. */
export async function prepare(file: File, kind: Kind, hd = false): Promise<{ blob: Blob; media: Media }> {
  if (file.size > MAX_BYTES) throw new Error('too_big');
  if (file.size === 0) throw new Error('empty_file');
  const media: Media = { mime: file.type || 'application/octet-stream', size: file.size, name: file.name };
  let blob: Blob = file;
  try {
    if (kind === 'image' || kind === 'gif' || kind === 'sticker') {
      const b = await createImageBitmap(file); media.w = b.width; media.h = b.height;
      if (kind === 'image') {
        const c = draw(b, b.width, b.height, hd ? 2560 : 1600), out = await toBlob(c, 'image/jpeg', hd ? 0.9 : 0.8);
        if (out.size < file.size || file.type !== 'image/jpeg') { blob = out; media.mime = 'image/jpeg'; media.w = c.width; media.h = c.height; }
      }
      if (kind !== 'sticker') media.thumb = draw(b, b.width, b.height, 24).toDataURL('image/jpeg', 0.5);
    } else if (kind === 'video') {
      const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = URL.createObjectURL(file);
      await once(v, 'loadeddata'); media.w = v.videoWidth; media.h = v.videoHeight; if (Number.isFinite(v.duration)) media.duration = v.duration;
      media.thumb = draw(v, v.videoWidth, v.videoHeight, 32).toDataURL('image/jpeg', 0.5); URL.revokeObjectURL(v.src);
    } else if (kind === 'audio' || kind === 'voice') {
      const ctx = new AudioContext(), buf = await ctx.decodeAudioData(await file.arrayBuffer()); void ctx.close();
      media.duration = buf.duration;
      const d = buf.getChannelData(0), n = 44, step = Math.floor(d.length / n) || 1;
      const peaks = Array.from({ length: n }, (_, i) => { let m = 0; for (let j = i * step; j < (i + 1) * step; j += 16) m = Math.max(m, Math.abs(d[j] ?? 0)); return m; });
      const top = Math.max(...peaks, 0.01); media.wave = peaks.map((p) => Math.round((p / top) * 100));
    }
  } catch { if (kind === 'image' || kind === 'video') throw new Error('unreadable'); }
  media.size = blob.size;
  return { blob, media };
}
