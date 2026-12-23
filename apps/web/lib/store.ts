import type { RealtimeChannel } from '@supabase/supabase-js';
import { create } from 'zustand';
import { kvGet, kvSet, outboxAll, outboxDel, outboxPut, wipe } from './db';
import { setLang, t } from './i18n';
import { prepare, upload } from './media';
import { go } from './nav';
import { buzz, ping } from './sound';
import { ApiError, onSessionError, rpc, sb } from './supabase';
import type { Call, Channel, Community, Contact, Conv, Kind, Media, Meta, Msg, Person, Prefs, Profile, Settings, Status } from './types';

export interface Thread { list: Msg[]; more: boolean; loaded: boolean; error?: boolean }
interface Outgoing { id: string; conv: string; kind: Kind; body: string; media?: Media; file?: File; meta?: Meta; reply?: Msg['reply']; mentions?: string[]; once?: boolean; at: string; failed?: string }
export interface State {
  phase: 'loading' | 'signedout' | 'pin' | 'profile' | 'suspended' | 'ready';
  me: Profile | null; prefs: Prefs; phone: string; sessionId: string; twoStep: boolean; isAdmin: boolean; announcements: { id: string; body: string }[];
  convs: Record<string, Conv>; convsLoaded: boolean; threads: Record<string, Thread>; people: Record<string, Person>; contacts: Record<string, Contact>; blocked: string[];
  typing: Record<string, Record<string, { state: string; until: number }>>; drafts: Record<string, string>;
  statuses: Status[]; mutedStatus: string[]; channels: Channel[] | null; channelTick: Record<string, number>; communities: Community[] | null; calls: Call[] | null;
  online: boolean; connected: boolean; open: string | null; toasts: { id: number; text: string }[]; unlocked: boolean; appLocked: boolean;
}
const NO_PREFS: Prefs = { last_seen_vis: 'everyone', avatar_vis: 'everyone', about_vis: 'everyone', group_add: 'everyone', read_receipts: true, status_vis: 'contacts', status_list: [], default_disappearing: 0, settings: {} };
const blank = {
  me: null, prefs: NO_PREFS, phone: '', sessionId: '', twoStep: false, isAdmin: false, announcements: [], convs: {}, convsLoaded: false, threads: {}, people: {}, contacts: {}, blocked: [], typing: {}, drafts: {},
  statuses: [], mutedStatus: [], channels: null, channelTick: {}, communities: null, calls: null, open: null, unlocked: false, appLocked: false,
} satisfies Partial<State>;
export const useApp = create<State>(() => ({ phase: 'loading', online: true, connected: false, toasts: [], ...blank }));
const get = useApp.getState, set = useApp.setState;

let toastId = 0;
export function toast(text: string) { const id = ++toastId; set((s) => ({ toasts: [...s.toasts.slice(-2), { id, text }] })); setTimeout(() => set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) })), 3600); }
export const oops = (e: unknown) => toast(e instanceof Error ? e.message : t('Something went wrong. Please try again.'));
/** Run an action, showing any error as a toast. Resolves to undefined on failure. */
export async function attempt<T>(p: Promise<T>): Promise<T | undefined> { try { return await p; } catch (e) { oops(e); return undefined; } }

// ───────────── Names ─────────────
export const nameOf = (s: State, id: string | null | undefined) => (!id ? t('Deleted account') : id === s.me?.id ? t('You') : s.contacts[id]?.name || s.people[id]?.display_name || '…');
export function titleOf(s: State, c: Conv | undefined) { return !c ? '' : c.kind !== 'direct' ? c.name! : c.peer_id === s.me?.id ? `${s.me?.display_name} (${t('You')})` : nameOf(s, c.peer_id); }
export const photoOf = (s: State, c: Conv) => (c.kind !== 'direct' ? c.avatar_path : c.peer_id === s.me?.id ? s.me?.avatar_path : s.people[c.peer_id!]?.avatar_path) ?? null;
export const isMuted = (c: Conv) => !!c.muted_until && new Date(c.muted_until).getTime() > Date.now();

const wanted = new Set<string>(); let peopleTimer: ReturnType<typeof setTimeout> | undefined;
export function needPeople(ids: (string | null | undefined)[], force = false) {
  for (const i of ids) if (i && (force || !get().people[i])) wanted.add(i);
  if (wanted.size && !peopleTimer) peopleTimer = setTimeout(async () => {
    const list = [...wanted].slice(0, 500); list.forEach((i) => wanted.delete(i)); peopleTimer = undefined;
    try { const r = await rpc<Person[]>('get_profiles', { p_ids: list }); set((s) => ({ people: { ...s.people, ...Object.fromEntries(r.map((p) => [p.id, p])) } })); snapshot(); } catch { /* retried when next needed */ }
    if (wanted.size) needPeople([]);
  }, 30);
}
const peopleIn = (m: Msg) => [m.sender_id, m.reply?.sender_id, m.meta?.user_id, ...(m.meta?.targets ?? []), ...m.mentions, ...m.reactions.map((r) => r.user_id), ...(m.votes ?? []).map((v) => v.user_id)];

// ───────────── Offline snapshot ─────────────
let snapTimer: ReturnType<typeof setTimeout> | undefined;
function snapshot() {
  clearTimeout(snapTimer);
  snapTimer = setTimeout(() => {
    const s = get(); if (s.phase !== 'ready') return;
    const threads = Object.fromEntries(Object.entries(s.threads).map(([k, v]) => [k, { ...v, list: v.list.filter((m) => !m.state).slice(-60), more: true }]));
    void kvSet('snapshot', { me: s.me, prefs: s.prefs, phone: s.phone, convs: s.convs, people: s.people, contacts: s.contacts, blocked: s.blocked, threads, twoStep: s.twoStep });
  }, 800);
}

// ───────────── Conversations ─────────────
export async function loadConvs() {
  const r = await rpc<Conv[]>('get_conversations');
  set({ convs: Object.fromEntries(r.map((c) => [c.id, c])), convsLoaded: true });
  needPeople(r.flatMap((c) => [c.peer_id, c.last?.sender_id, ...(c.last ? peopleIn(c.last) : [])])); snapshot();
}
const refreshing = new Map<string, Promise<void>>();
export function refreshConv(id: string): Promise<void> {
  const busy = refreshing.get(id); if (busy) return busy;
  const p = new Promise((r) => setTimeout(r, 40)).then(async () => {
    refreshing.delete(id);
    const [c] = await rpc<Conv[]>('get_conversations', { p_id: id });
    if (c) { set((s) => ({ convs: { ...s.convs, [id]: c } })); needPeople([c.peer_id, ...(c.last ? peopleIn(c.last) : [])]); } else dropConv(id);
    snapshot();
  });
  refreshing.set(id, p); p.catch(() => undefined); return p;
}
function dropConv(id: string) {
  set((s) => { const convs = { ...s.convs }, threads = { ...s.threads }; delete convs[id]; delete threads[id]; return { convs, threads }; });
  if (location.pathname === `/c/${id}`) go('/', true); snapshot();
}
const patchConv = (id: string, p: Partial<Conv>) => set((s) => (s.convs[id] ? { convs: { ...s.convs, [id]: { ...s.convs[id], ...p } } } : s));
export async function setConvPrefs(id: string, p: Partial<Pick<Conv, 'pinned_at' | 'muted_until' | 'archived' | 'favorite' | 'locked' | 'marked_unread'>>) {
  const old = get().convs[id]; patchConv(id, p);
  try { await rpc('set_conv_prefs', { p_conv: id, p }); } catch (e) { patchConv(id, old); oops(e); }
}
export async function openDirect(user: string) {
  const known = Object.values(get().convs).find((c) => c.kind === 'direct' && c.peer_id === user);
  const id = known?.id ?? (await attempt(rpc<string>('open_direct', { p_user: user })));
  if (!id) return; if (!known) await attempt(refreshConv(id)); go(`/c/${id}`); return id;
}

// ───────────── Messages ─────────────
const order = (a: Msg, b: Msg) => (a.state ? 1 : 0) - (b.state ? 1 : 0) || a.seq - b.seq || a.created_at.localeCompare(b.created_at);
function putMsgs(conv: string, msgs: Msg[], extra: Partial<Thread> = {}, reset = false) {
  set((s) => {
    const th = s.threads[conv] ?? { list: [], more: true, loaded: false }, map = new Map((reset ? th.list.filter((m) => m.state) : th.list).map((m) => [m.id, m]));
    for (const m of msgs) { const o = map.get(m.id) ?? th.list.find((x) => x.id === m.id); map.set(m.id, { ...m, starred: m.starred ?? o?.starred, localUrl: o?.localUrl }); }
    return { threads: { ...s.threads, [conv]: { ...th, ...extra, list: [...map.values()].sort(order) } } };
  });
  needPeople(msgs.flatMap(peopleIn)); snapshot();
}
const patchMsg = (conv: string, id: string, p: Partial<Msg>) => set((s) => { const th = s.threads[conv]; return th ? { threads: { ...s.threads, [conv]: { ...th, list: th.list.map((m) => (m.id === id ? { ...m, ...p } : m)) } } } : s; });
const dropMsg = (conv: string, id: string) => set((s) => { const th = s.threads[conv]; return th ? { threads: { ...s.threads, [conv]: { ...th, list: th.list.filter((m) => m.id !== id) } } } : s; });

export async function loadThread(conv: string) {
  try {
    const r = await rpc<Msg[]>('get_messages', { p_conv: conv }), old = get().threads[conv]?.list.filter((m) => !m.state) ?? [];
    const overlaps = old.length && r.length && old[old.length - 1].seq >= r[0].seq; // otherwise there is a gap: start again from the newest page
    const from = r[0]?.seq ?? Infinity, keep = overlaps ? old.filter((m) => m.seq < from) : [];
    putMsgs(conv, [...keep, ...r], { loaded: true, error: false, more: overlaps && keep.length ? get().threads[conv].more : r.length === 40 }, true);
  } catch { set((s) => ({ threads: { ...s.threads, [conv]: { ...(s.threads[conv] ?? { list: [], more: false }), loaded: true, error: true } } })); }
}
export async function loadOlder(conv: string, until?: number) {
  const first = get().threads[conv]?.list.find((m) => !m.state); if (!first) return;
  const r = await rpc<Msg[]>('get_messages', { p_conv: conv, p_before: first.seq, ...(until ? { p_around: until, p_limit: 1000 } : {}) });
  putMsgs(conv, r, { more: until ? true : r.length === 40 });
}
let readTimer: ReturnType<typeof setTimeout> | undefined;
export function markRead(conv: string) {
  clearTimeout(readTimer);
  readTimer = setTimeout(() => {
    const s = get(), c = s.convs[conv], last = s.threads[conv]?.list.findLast((m) => !m.state);
    if (!c || !last || document.hidden || s.open !== conv || (last.seq <= c.my_read_seq && !c.unread && !c.marked_unread)) return;
    patchConv(conv, { unread: 0, mentioned: false, marked_unread: false, my_read_seq: last.seq });
    rpc('mark_read', { p_conv: conv, p_seq: last.seq }).catch(() => undefined);
  }, 150);
}

const localMsg = (o: Outgoing): Msg => ({
  id: o.id, seq: Number.MAX_SAFE_INTEGER, conversation_id: o.conv, sender_id: get().me!.id, kind: o.kind, body: o.body, media: o.media ?? null, meta: o.meta ?? null, view_once: !!o.once, opened_by: o.once ? [] : null,
  forwarded: false, mentions: o.mentions ?? [], created_at: o.at, edited_at: null, deleted_at: null, expires_at: null, reply: o.reply ?? null, reactions: [], votes: o.kind === 'poll' ? [] : null,
  state: o.failed ? 'failed' : 'pending', error: o.failed, localUrl: o.file && URL.createObjectURL(o.file),
});
/** Queue a message: shown at once, stored on disk, delivered in order as soon as there is a connection. */
export async function send(conv: string, m: Omit<Outgoing, 'id' | 'conv' | 'at'>) {
  const o: Outgoing = { ...m, id: crypto.randomUUID(), conv, at: new Date().toISOString() };
  const th = get().threads[conv]; if (!th) set((s) => ({ threads: { ...s.threads, [conv]: { list: [], more: true, loaded: false } } }));
  putMsgs(conv, [localMsg(o)]); await outboxPut(o); void flush(); return o.id;
}
let flushing = false, again = false;
export async function flush() {
  if (flushing) { again = true; return; }
  flushing = true;
  try {
    do {
      again = false;
      for (const o of (await outboxAll<Outgoing>()).filter((x) => !x.failed).sort((a, b) => a.at.localeCompare(b.at))) {
        if (!navigator.onLine) return;
        try {
          let media = o.media;
          if (o.file && !media?.path) {
            const ready = await prepare(o.file, o.kind, get().prefs.settings.quality === 'hd');
            patchMsg(o.conv, o.id, { media: ready.media, progress: 0 });
            let last = 0; const path = await upload('media', ready.blob, (p) => { if (p - last > 0.04 || p === 1) { last = p; patchMsg(o.conv, o.id, { progress: p }); } });
            media = { ...ready.media, path }; await outboxPut({ ...o, media });
          }
          const m = await rpc<Msg>('send_message', { p_id: o.id, p_conv: o.conv, p_kind: o.kind, p_body: o.body, p_media: media ?? null, p_meta: o.meta ?? null, p_reply_to: o.reply?.id ?? null, p_mentions: o.mentions ?? [], p_view_once: !!o.once });
          await outboxDel(o.id); putMsgs(o.conv, [m]); if (get().convs[o.conv]) patchConv(o.conv, { last: m, hidden: false }); push({ message: o.id });
        } catch (e) {
          if (e instanceof ApiError && e.network) return; // stays queued; retried on reconnect
          const code = e instanceof Error ? e.message : '', text = code === 'too_big' ? t('Files can be up to 50 MB.') : code === 'unreadable' ? t('This file could not be read.') : code === 'empty_file' ? t('This file is empty.') : code;
          await outboxPut({ ...o, failed: text }); patchMsg(o.conv, o.id, { state: 'failed', error: text, progress: undefined });
        }
      }
    } while (again);
  } finally { flushing = false; }
}
export async function retry(m: Msg) {
  const o = (await outboxAll<Outgoing>()).find((x) => x.id === m.id); if (!o) return;
  await outboxPut({ ...o, failed: undefined }); patchMsg(m.conversation_id, m.id, { state: 'pending', error: undefined }); void flush();
}
export async function discard(m: Msg) { await outboxDel(m.id); dropMsg(m.conversation_id, m.id); }
export async function push(what: { message?: string; call?: string }) {
  if (!process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY) return;
  const { data } = await sb.auth.getSession();
  if (data.session) fetch('/api/push', { method: 'POST', keepalive: true, headers: { authorization: `Bearer ${data.session.access_token}`, 'content-type': 'application/json' }, body: JSON.stringify(what) }).catch(() => undefined);
}
export async function react(m: Msg, emoji: string) {
  const me = get().me!.id, mine = m.reactions.find((r) => r.user_id === me)?.emoji === emoji, rest = m.reactions.filter((r) => r.user_id !== me);
  patchMsg(m.conversation_id, m.id, { reactions: mine ? rest : [...rest, { user_id: me, emoji }] });
  try { await rpc('react', { p_id: m.id, p_emoji: mine ? null : emoji }); } catch (e) { patchMsg(m.conversation_id, m.id, { reactions: m.reactions }); oops(e); }
}
export async function star(ms: Msg[], on: boolean) { ms.forEach((m) => patchMsg(m.conversation_id, m.id, { starred: on })); await attempt(rpc('star', { p_ids: ms.map((m) => m.id), p_on: on })); }
export async function removeMsgs(ms: Msg[], everyone: boolean) { await attempt(rpc('delete_messages', { p_ids: ms.map((m) => m.id), p_everyone: everyone }).then(() => { if (!everyone) ms.forEach((m) => { dropMsg(m.conversation_id, m.id); void refreshConv(m.conversation_id); }); })); }
export async function forward(ms: Msg[], convs: string[]) {
  for (const c of convs) for (const m of ms) { const r = await attempt(rpc<Msg>('forward_message', { p_src: m.id, p_conv: c, p_id: crypto.randomUUID() })); if (r) { if (get().threads[c]) putMsgs(c, [r]); patchConv(c, { last: r, hidden: false }); void push({ message: r.id }); } }
}
const DRAFTS = 'nsapp-drafts';
export function setDraft(conv: string, text: string) { set((s) => { const drafts = { ...s.drafts }; if (text.trim()) drafts[conv] = text; else delete drafts[conv]; localStorage.setItem(DRAFTS, JSON.stringify(drafts)); return { drafts }; }); }

// ───────────── Other data ─────────────
export async function loadContacts() {
  const [c, b] = await Promise.all([rpc<Contact[]>('get_contacts'), rpc<string[]>('get_blocked')]);
  set({ contacts: Object.fromEntries(c.map((x) => [x.id, x])), blocked: b }); needPeople([...c.map((x) => x.id), ...b], true); snapshot();
}
export async function loadStatuses() { const r = await rpc<{ statuses: Status[]; muted: string[] }>('get_statuses'); set({ statuses: r.statuses, mutedStatus: r.muted }); needPeople(r.statuses.flatMap((s) => [s.user_id, ...(s.views ?? []).map((v) => v.user_id)])); }
export const loadChannels = async () => set({ channels: await rpc<Channel[]>('my_channels') });
export async function loadCommunities() { const communities = await rpc<Community[]>('get_communities'); set({ communities }); }
export async function loadCalls() { const calls = await rpc<Call[]>('get_calls'); set({ calls }); needPeople(calls.flatMap((c) => c.participants.map((p) => p.id))); }
export async function saveSettings(p: Partial<Settings>) { const settings = { ...get().prefs.settings, ...p }; set((s) => ({ prefs: { ...s.prefs, settings } })); applyLook(); await attempt(rpc('save_prefs', { p: { settings } })); }
export async function savePrefs(p: Partial<Prefs>) { const old = get().prefs; set({ prefs: { ...old, ...p } }); try { await rpc('save_prefs', { p }); } catch (e) { set({ prefs: old }); oops(e); } }
export function applyLook() {
  const s = get().prefs.settings, dark = s.theme === 'dark' || ((s.theme ?? 'system') === 'system' && matchMedia('(prefers-color-scheme: dark)').matches), el = document.documentElement;
  el.classList.toggle('dark', dark); el.dataset.font = s.font ?? 'medium'; setLang(s.lang ?? lsGet()); localStorage.setItem('nsapp-look', JSON.stringify({ theme: s.theme ?? 'system', lang: s.lang ?? lsGet() }));
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#111B21' : '#FFFFFF');
}
const lsGet = (): 'en' | 'hi' | 'gu' => { try { return JSON.parse(localStorage.getItem('nsapp-look') ?? '{}').lang ?? 'en'; } catch { return 'en'; } };

// ───────────── Realtime ─────────────
let channel: RealtimeChannel | undefined;
export const callHooks: { call?: (c: Call) => void; signal?: (s: { call_id: string; from: string; data: unknown }) => void } = {};
const handlers: Record<string, (p: never) => void> = {
  message({ message: m }: { message: Msg }) {
    const s = get(), c = s.convs[m.conversation_id], mine = m.sender_id === s.me?.id;
    putMsgs(m.conversation_id, [m]); if (mine) void outboxDel(m.id);
    set((x) => { const ty = { ...(x.typing[m.conversation_id] ?? {}) }; if (m.sender_id) delete ty[m.sender_id]; return { typing: { ...x.typing, [m.conversation_id]: ty } }; });
    if (!c) void refreshConv(m.conversation_id).then(() => !mine && notify(m)).catch(() => undefined);
    else {
      const seen = !document.hidden && s.open === m.conversation_id, counts = !mine && m.kind !== 'system' && !seen;
      patchConv(c.id, { last: m, hidden: false, unread: c.unread + (counts ? 1 : 0), mentioned: c.mentioned || (counts && m.mentions.includes(s.me!.id)) });
      if (!mine) notify(m);
    }
    if (!mine) { rpc('mark_delivered', { p_conv: m.conversation_id }).catch(() => undefined); markRead(m.conversation_id); }
  },
  message_update({ message: m }: { message: Msg }) { const s = get(); if (s.threads[m.conversation_id]?.list.some((x) => x.id === m.id)) putMsgs(m.conversation_id, [m]); if (s.convs[m.conversation_id]?.last?.id === m.id) patchConv(m.conversation_id, { last: m }); },
  hidden(p: { id: string; conversation_id: string }) { dropMsg(p.conversation_id, p.id); void refreshConv(p.conversation_id).catch(() => undefined); },
  receipt(p: { id: string; user_id: string; d: number; r: number }) { const c = get().convs[p.id]; if (c) patchConv(p.id, { members: c.members.map((m) => (m.id === p.user_id ? { ...m, d: Math.max(m.d, p.d), r: Math.max(m.r, p.r) } : m)) }); },
  read_self(p: { id: string; seq: number }) { const c = get().convs[p.id]; if (c && p.seq > c.my_read_seq) void refreshConv(p.id).catch(() => undefined); },
  typing(p: { id: string; user_id: string; state: string }) { set((s) => ({ typing: { ...s.typing, [p.id]: { ...s.typing[p.id], [p.user_id]: { state: p.state, until: Date.now() + 6000 } } } })); },
  conversation(p: { id: string }) { void refreshConv(p.id).catch(() => undefined); if (get().communities) void loadCommunities().catch(() => undefined); },
  cleared(p: { id: string }) { set((s) => ({ threads: { ...s.threads, [p.id]: { list: [], more: false, loaded: true } } })); void refreshConv(p.id).catch(() => undefined); },
  removed(p: { id: string }) { dropConv(p.id); if (get().communities) void loadCommunities().catch(() => undefined); },
  profile(p: { id: string }) { if (p.id !== get().me?.id) needPeople([p.id], true); },
  prefs(p: Prefs) { set({ prefs: p }); applyLook(); },
  status() { void loadStatuses().catch(() => undefined); },
  channel(p: { id: string }) { set((s) => ({ channelTick: { ...s.channelTick, [p.id]: (s.channelTick[p.id] ?? 0) + 1 } })); void loadChannels().catch(() => undefined); },
  call(c: Call) { callHooks.call?.(c); if (get().calls) void loadCalls().catch(() => undefined); },
  signal(p: { call_id: string; from: string; data: unknown }) { callHooks.signal?.(p); },
  session_revoked(p: { id: string }) { if (p.id === get().sessionId) void signOut(true); },
  suspension() { void boot(); },
};
async function resync() {
  try {
    await loadConvs(); rpc('mark_delivered').catch(() => undefined);
    const o = get().open; if (o) { await loadThread(o); markRead(o); }
    void flush(); await Promise.all([loadStatuses(), loadContacts(), loadChannels()]);
  } catch { /* the next reconnect tries again */ }
}
function connect() {
  const id = get().me!.id; if (channel) void sb.removeChannel(channel);
  channel = sb.channel(`user:${id}`, { config: { private: true } });
  channel.on('broadcast', { event: '*' }, (e) => handlers[e.event]?.(e.payload as never));
  channel.subscribe((st) => { const up = st === 'SUBSCRIBED'; set({ connected: up }); if (up) void resync(); });
}

function notify(m: Msg) {
  const s = get(), c = s.convs[m.conversation_id], cfg = s.prefs.settings;
  if (!c || m.kind === 'system' || c.archived || (isMuted(c) && !m.mentions.includes(s.me!.id)) || (c.kind === 'direct' ? cfg.notify : cfg.notifyGroups) === false) return;
  if (!document.hidden && s.open === c.id) return;
  if (cfg.sound !== 'none') try { ping(cfg.sound); } catch { /* audio not unlocked yet */ }
  if (cfg.vibrate !== false) buzz(80);
  if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
    const hide = cfg.preview === false || c.locked;
    void navigator.serviceWorker?.getRegistration().then(async (r) => { if (r && !(await r.pushManager?.getSubscription())) void r.showNotification(hide ? 'NsApp' : titleOf(s, c), { body: hide ? t('New message') : preview(s, m), icon: '/icon-192.png', tag: c.id, data: { url: `/c/${c.id}` } }); });
  }
}
export const unmention = (s: State, text: string) => text.replace(/@\[([0-9a-f-]{36})\]/g, (_, id: string) => `@${nameOf(s, id)}`);
export const preview = (s: State, m: Msg) => unmention(s, rawPreview(s, m));
function rawPreview(s: State, m: Msg): string {
  if (m.deleted_at) return t('This message was deleted');
  const label: Partial<Record<Kind, string>> = { image: '📷 Photo', gif: 'GIF', video: '🎥 Video', audio: '🎵 Audio', voice: '🎤 Voice message', document: '📄 Document', sticker: '💟 Sticker', contact: '👤 Contact', location: '📍 Location', live_location: '📍 Live location', poll: '📊 Poll' };
  if (m.kind === 'system') return systemText(s, m);
  const [icon, ...w] = (label[m.kind] ?? '').split(' '), l = w.length ? `${icon} ${t(w.join(' '))}` : icon;
  if (m.view_once) return `① ${l}`;
  return m.kind === 'text' ? m.body : m.kind === 'poll' ? `📊 ${m.meta?.question}` : m.kind === 'document' ? `📄 ${m.media?.name ?? t('Document')}` : m.kind === 'contact' ? `👤 ${nameOf(s, m.meta?.user_id)}` : m.body ? `${icon} ${m.body}` : l;
}
export function systemText(s: State, m: Msg) {
  const a = nameOf(s, m.sender_id), who = (m.meta?.targets ?? []).map((x) => (x === s.me?.id ? t('You').toLowerCase() : nameOf(s, x))).join(', '), v = m.meta?.value;
  const map: Record<string, string> = {
    created: `${a} created the group “${v}”`, community_created: `${a} created the community “${v}”`, added: `${a} added ${who}`, removed: `${a} removed ${who}`, left: `${a} left`, joined: `${a} joined using an invite`,
    renamed: `${a} changed the group name to “${v}”`, description: `${a} changed the group description`, photo: `${a} changed the group photo`, promoted: `${a} made ${who} an admin`, demoted: `${a} removed ${who} as admin`,
    send_perm: v === 'admins' ? `${a} allowed only admins to send messages` : `${a} allowed everyone to send messages`, disappearing: v === '0' ? `${a} turned off disappearing messages` : `${a} set messages to disappear after ${{ 86400: '24 hours', 604800: '7 days', 7776000: '90 days' }[Number(v)]}`,
  };
  return map[m.meta?.type ?? ''] ?? '';
}

// ───────────── Session ─────────────
interface Boot { pin_required: boolean; session_id: string; phone: string; two_step: boolean; is_admin: boolean; profile: (Profile & { suspended_at: string | null }) | null; prefs: Prefs | null; announcements: State['announcements'] }
export const LOCK = 'nsapp-applock';
export async function boot() {
  const { data } = await sb.auth.getSession();
  if (!data.session) { set({ phase: 'signedout' }); return; }
  const snap = await kvGet<Partial<State>>('snapshot');
  if (snap?.me && get().phase === 'loading') {
    set({ ...snap, phase: 'ready', convsLoaded: true, drafts: JSON.parse(localStorage.getItem(DRAFTS) ?? '{}'), appLocked: !!localStorage.getItem(LOCK) }); applyLook();
    for (const o of await outboxAll<Outgoing>()) putMsgs(o.conv, [localMsg(o)]);
  }
  try {
    const b = await rpc<Boot>('bootstrap');
    if (b.pin_required) { set({ phase: 'pin' }); return; }
    if (!b.profile) { set({ phase: 'profile', phone: b.phone }); return; }
    if (b.profile.suspended_at) { set({ phase: 'suspended' }); return; }
    set((s) => ({ phase: 'ready', me: b.profile, prefs: b.prefs ?? NO_PREFS, phone: b.phone, sessionId: b.session_id, twoStep: b.two_step, isAdmin: b.is_admin, announcements: b.announcements,
      drafts: JSON.parse(localStorage.getItem(DRAFTS) ?? '{}'), appLocked: s.phase === 'loading' ? !!localStorage.getItem(LOCK) : s.appLocked }));
    applyLook(); connect(); loadCalls().then(() => get().calls?.forEach((c) => !c.ended_at && callHooks.call?.(c))).catch(() => undefined);
  } catch (e) { if (!(e instanceof ApiError && e.network)) return; if (get().phase === 'loading') { toast(e.message); setTimeout(() => void boot(), 4000); } else setTimeout(() => void boot(), 8000); }
}
let leaving = false;
export async function signOut(remote = false) {
  if (leaving) return; leaving = true;
  try {
    if (channel) await sb.removeChannel(channel); channel = undefined;
    const sub = await (await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription(); if (sub) { if (!remote) await rpc('remove_push', { p_endpoint: sub.endpoint }).catch(() => undefined); await sub.unsubscribe(); }
    await sb.auth.signOut({ scope: 'local' }).catch(() => undefined);
    clearTimeout(snapTimer); await wipe(); localStorage.removeItem(DRAFTS); localStorage.removeItem(LOCK);
    set({ ...blank, phase: 'signedout', connected: false }); go('/', true); if (remote) toast(t('You were signed out of this device.'));
  } finally { leaving = false; }
}
onSessionError.fn = (code) => { if (code === 'session_revoked') void signOut(true); else if (code === 'suspended') set({ phase: 'suspended' }); else if (code === 'pin_required') set({ phase: 'pin' }); };

let started = false;
export function start() {
  if (started) return; started = true;
  set({ online: navigator.onLine });
  addEventListener('online', () => { set({ online: true }); if (get().phase === 'ready') void resync(); });
  addEventListener('offline', () => set({ online: false }));
  const beat = () => { if (get().phase === 'ready' && navigator.onLine) rpc('heartbeat', { p_online: !document.hidden }).catch(() => undefined); };
  setInterval(() => { if (!document.hidden) beat(); void flush(); }, 25_000);
  setInterval(() => { // drop messages, statuses and typing marks whose time is up
    const n = Date.now(), s = get(), iso = new Date(n).toISOString();
    for (const [k, th] of Object.entries(s.threads)) for (const m of th.list) if (m.expires_at && new Date(m.expires_at).getTime() < n) { dropMsg(k, m.id); void refreshConv(k).catch(() => undefined); }
    if (s.statuses.some((x) => new Date(x.expires_at).getTime() < n)) set({ statuses: s.statuses.filter((x) => new Date(x.expires_at).toISOString() > iso) });
    if (Object.values(s.typing).some((v) => Object.values(v).some((x) => x.until < n))) set({ typing: Object.fromEntries(Object.entries(s.typing).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).filter(([, x]) => x.until >= n))])) });
  }, 2000);
  document.addEventListener('visibilitychange', () => { beat(); const o = get().open; if (!document.hidden && o) markRead(o); });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyLook);
  addEventListener('error', (e) => { if (get().phase === 'ready' && !/ResizeObserver/.test(e.message)) void rpc('log_error', { p_message: e.message, p_context: `${e.filename}:${e.lineno}` }).catch(() => undefined); });
  navigator.serviceWorker?.addEventListener('message', (e) => { if (typeof e.data?.go === 'string') go(e.data.go); });
  if (process.env.NODE_ENV === 'production') void navigator.serviceWorker?.register('/sw.js');
  setLang(lsGet()); applyLook(); void boot();
}
