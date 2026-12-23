'use client';
import { ArrowDown, ArrowLeft, BellOff, Copy, Eraser, Forward, Images, Info as InfoIcon, MoreVertical, Pencil, Phone, Reply, Search, SquareCheck, Star, StarOff, Timer, Trash2, Video, X, ChevronUp, ChevronDown, Smile, Bell, Lock } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { startCall } from '@/lib/call';
import { QUICK } from '@/lib/emoji';
import { day, stamp, time, when } from '@/lib/format';
import { t } from '@/lib/i18n';
import { unlockChats } from '@/lib/lock';
import { back, useMedia } from '@/lib/nav';
import { attempt, forward, isMuted, loadOlder, loadThread, markRead, nameOf, needPeople, photoOf, react, removeMsgs, setConvPrefs, star, titleOf, toast, unmention, useApp } from '@/lib/store';
import { rpc } from '@/lib/supabase';
import type { Conv, Msg } from '@/lib/types';
import { OnceViewer, Viewer } from './Attach';
import { Bubble, DaySep } from './Bubble';
import { clearChat, muteFor } from './ChatList';
import { Composer, type ComposerRef } from './Composer';
import { Picker } from './Contacts';
import { Info } from './Info';
import { ask, Avatar, Btn, cx, Empty, IconBtn, Menu, Modal, Row, Skeleton, Spinner, useMenu } from './ui';

export const setTimer = async (c: Conv) => { const v = await ask({ title: t('Disappearing messages'), body: 'New messages in this chat are deleted for everyone after this time.', options: [['0', 'Off'], ['86400', '24 hours'], ['604800', '7 days'], ['7776000', '90 days']] }); if (v !== null) await attempt(rpc('set_disappearing', { p_conv: c.id, p_seconds: Number(v) })); };
export default function ChatView({ id }: { id: string }) {
  const c = useApp((s) => s.convs[id]), loaded = useApp((s) => s.convsLoaded), unlocked = useApp((s) => s.unlocked);
  if (!c) return loaded ? <Empty icon={<Lock size={32} />} title="Chat not found" text="It may have been deleted, or you are no longer a member."><Btn onClick={() => back()}>{t('Back')}</Btn></Empty> : <Skeleton />;
  if (c.locked && !unlocked) return <Empty icon={<Lock size={32} />} title="This chat is locked"><Btn onClick={() => void unlockChats()}>Unlock</Btn></Empty>;
  return <Chat c={c} />;
}
function Chat({ c }: { c: Conv }) {
  const id = c.id, th = useApp((s) => s.threads[id]), me = useApp((s) => s.me!.id), wall = useApp((s) => s.prefs.settings.wallpaper), list = useMemo(() => th?.list ?? [], [th]);
  const box = useRef<HTMLDivElement>(null), comp = useRef<ComposerRef>(null), wide = useMedia('(min-width: 1240px)');
  const [reply, setReply] = useState<Msg | null>(null), [edit, setEdit] = useState<Msg | null>(null), [sel, setSel] = useState<Set<string> | null>(null), [menu, setMenu] = useState<{ m: Msg; x: number; y: number } | null>(null), [fwd, setFwd] = useState<Msg[]>(), [view, setView] = useState<Msg>(), [who, setWho] = useState<Msg>(), [info, setInfo] = useState(false), [receipt, setReceipt] = useState<Msg>(), [flash, setFlash] = useState(''), [find, setFind] = useState(false), [drag, setDrag] = useState(false), [far, setFar] = useState(false), [older, setOlder] = useState(false);
  const [mark] = useState(() => (c.unread > 0 ? c.my_read_seq : -1)), atEnd = useRef(true), height = useRef(0), placed = useRef(false);

  useEffect(() => { useApp.setState({ open: id }); void loadThread(id).then(() => markRead(id)); return () => { if (useApp.getState().open === id) useApp.setState({ open: null }); }; }, [id]);
  useEffect(() => { needPeople(c.members.slice(0, 80).map((m) => m.id)); }, [c.members]);
  useEffect(() => { if (c.peer_id && c.peer_id !== me) { needPeople([c.peer_id], true); const i = setInterval(() => !document.hidden && needPeople([c.peer_id], true), 12_000); return () => clearInterval(i); } }, [c.peer_id, me]);

  const jump = useCallback(async (mid: string, seq?: number) => {
    let el = document.getElementById(`m-${mid}`);
    if (!el) { let s = seq; const l = useApp.getState().threads[id]?.list ?? []; s ??= l.find((m) => m.id === mid)?.seq; if (s === undefined) for (let i = 0; i < 8 && !el && useApp.getState().threads[id]?.more; i++) { await attempt(loadOlder(id)); await new Promise((r) => setTimeout(r, 60)); el = document.getElementById(`m-${mid}`); } else { await attempt(loadOlder(id, s)); await new Promise((r) => setTimeout(r, 60)); el = document.getElementById(`m-${mid}`); } }
    if (!el) { toast('That message is no longer available.'); return; } atEnd.current = false; el.scrollIntoView({ block: 'center' }); setFlash(mid); setTimeout(() => setFlash(''), 1500);
  }, [id]);
  const first = list[0]?.id, last = list[list.length - 1]?.id;
  const seen = useRef(first);
  useLayoutEffect(() => { // must run before the next effect, which records the new height
    const b = box.current; if (b && placed.current && first !== seen.current && !atEnd.current) b.scrollTop += b.scrollHeight - height.current; seen.current = first;
  }, [first]);
  useLayoutEffect(() => { // keep position when older messages are added above; stay at the end when new ones arrive below
    const b = box.current; if (!b || !list.length) return;
    if (!placed.current) { if (!th?.loaded) { b.scrollTop = b.scrollHeight; return; } placed.current = true; const sep = document.getElementById('unread'); if (sep) sep.scrollIntoView({ block: 'center' }); else b.scrollTop = b.scrollHeight;
      const j = sessionStorage.getItem('nsapp-jump'); if (j) { const x = JSON.parse(j); if (x.conv === id) { sessionStorage.removeItem('nsapp-jump'); setTimeout(() => void jump(x.id, x.seq), 80); } } }
    else if (atEnd.current || list[list.length - 1].state === 'pending') b.scrollTop = b.scrollHeight; height.current = b.scrollHeight;
  }, [last, list, th?.loaded, id, jump]);
  useEffect(() => { const b = box.current; if (!b) return; const o = new ResizeObserver(() => { if (atEnd.current) b.scrollTop = b.scrollHeight; }); o.observe(b); if (b.firstElementChild) o.observe(b.firstElementChild); return () => o.disconnect(); }, []);
  const scroll = () => { const b = box.current!, d = b.scrollHeight - b.scrollTop - b.clientHeight; atEnd.current = d < 60; setFar(d > 400); height.current = b.scrollHeight; if (b.scrollTop < 500 && th?.more && !older && th.loaded) { setOlder(true); void attempt(loadOlder(id)).finally(() => setOlder(false)); } };

  const toggle = useCallback((m: Msg) => setSel((s) => { const n = new Set(s); if (n.has(m.id)) n.delete(m.id); else n.add(m.id); return n.size ? n : null; }), []);
  const openMenu = useCallback((m: Msg, x: number, y: number) => { if (!m.state) setMenu({ m, x, y }); }, []), openView = useCallback((m: Msg) => setView(m), []), onReply = useCallback((m: Msg) => { setEdit(null); setReply(m); }, []), onJump = useCallback((mid: string) => void jump(mid), [jump]);
  const clear = useCallback(() => { setReply(null); setEdit(null); }, []), closeView = useCallback(() => setView(undefined), []);
  const remove = async (ms: Msg[]) => {
    const all = ms.every((m) => !m.deleted_at && m.kind !== 'system' && ((m.sender_id === me && Date.now() - new Date(m.created_at).getTime() < 1728e5) || (c.kind !== 'direct' && c.role === 'admin')));
    const v = await ask({ title: ms.length > 1 ? `Delete ${ms.length} messages?` : 'Delete message?', options: all ? [['me', t('Delete for me')], ['all', t('Delete for everyone')]] : [['me', t('Delete for me')]], ok: t('Delete'), danger: true }); if (v) { await removeMsgs(ms, v === 'all'); setSel(null); }
  };
  const copy = (ms: Msg[]) => void navigator.clipboard.writeText(ms.map((m) => unmention(useApp.getState(), m.body)).filter(Boolean).join('\n')).then(() => toast('Copied'));
  const picked = sel ? list.filter((m) => sel.has(m.id)) : [], m = menu?.m, canFwd = (x: Msg) => !x.deleted_at && !x.view_once && !['poll', 'live_location', 'system'].includes(x.kind);
  const css = wall && wall !== 'default' ? ({ '--wall': wall } as React.CSSProperties) : undefined;

  return <div className="flex min-h-0 flex-1"><div className="relative flex min-w-0 flex-1 flex-col" onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDrag(true); } }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrag(false); }} onDrop={(e) => { e.preventDefault(); setDrag(false); const f = [...e.dataTransfer.files]; if (f.length) comp.current?.attach(f); }}>
    {sel ? <header className="flex h-15 shrink-0 items-center gap-1 border-b border-line px-2"><IconBtn label={t('Cancel')} onClick={() => setSel(null)}><X /></IconBtn><b className="flex-1 px-2">{sel.size} selected</b><IconBtn label={t('Copy')} onClick={() => { copy(picked); setSel(null); }}><Copy size={20} /></IconBtn><IconBtn label={t('Star')} onClick={() => { void star(picked, true); setSel(null); }}><Star size={20} /></IconBtn><IconBtn label={t('Delete')} onClick={() => void remove(picked)}><Trash2 size={20} /></IconBtn><IconBtn label={t('Forward')} disabled={!picked.every(canFwd)} onClick={() => setFwd(picked)}><Forward size={21} /></IconBtn></header> : <Header c={c} onInfo={() => setInfo(!info)} onFind={() => setFind(true)} onSelect={() => { const l = list.findLast((x) => x.kind !== 'system' && !x.state); if (l) setSel(new Set([l.id])); }} />}
    {find && <Finder id={id} jump={jump} onClose={() => setFind(false)} />}
    <div className="wall flex min-h-0 flex-1 flex-col" style={css}>
      <div ref={box} onScroll={scroll} className="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden [overflow-anchor:none]" role="log" aria-label="Messages"><div className="flex min-h-full flex-col justify-end py-2">
        {older && <div className="absolute inset-x-0 top-2 z-20 grid place-items-center text-accent"><Spinner /></div>}{!th?.loaded && !list.length && <div className="grid flex-1 place-items-center text-accent"><Spinner /></div>}{th?.error && !list.length && <div className="grid flex-1 place-content-center gap-3 text-center">Messages could not be loaded.<Btn onClick={() => void loadThread(id)}>Try again</Btn></div>}
        {th?.loaded && !th.error && !list.length && <p className="mx-auto my-auto rounded-xl bg-panel/90 px-5 py-3 text-center text-[14.5px] text-sub shadow-sm">No messages here yet. Say hello!</p>}
        {list.map((x, i) => { const p = list[i - 1], nd = !p || day(p.created_at) !== day(x.created_at), sep = mark >= 0 && x.seq > mark && (!p || p.seq <= mark); return <div key={x.id} className="contents">{nd && <DaySep d={x.created_at} />}{sep && <div id="unread" className="my-2 flex justify-center bg-panel/40 py-1.5"><span className="inline-block rounded-full bg-panel px-4 py-1 text-[13px] font-semibold text-accent shadow-sm first-letter:uppercase">{t('unread messages')}</span></div>}<Bubble m={x} c={c} first={nd || !p || p.sender_id !== x.sender_id || p.kind === 'system'} selected={sel?.has(x.id)} selecting={!!sel} flash={flash === x.id} onSelect={toggle} onMenu={openMenu} onReply={onReply} onOpen={openView} onJump={onJump} onReact={setWho} /></div>; })}
        <Typing c={c} /></div></div>
      {far && <button type="button" aria-label="Scroll to latest message" onClick={() => { atEnd.current = true; box.current!.scrollTo({ top: box.current!.scrollHeight, behavior: 'smooth' }); }} className="absolute bottom-20 right-4 z-10 grid size-11 animate-pop place-items-center rounded-full bg-panel text-sub shadow-md"><ArrowDown size={21} />{c.unread > 0 && <span className="absolute -top-1.5 grid h-5 min-w-5 place-items-center rounded-full bg-brand px-1 text-[12px] font-bold text-onbrand">{c.unread}</span>}</button>}
      {!sel && <Composer key={id} ref={comp} c={c} reply={reply} edit={edit} clear={clear} />}
    </div>
    {drag && <div className="pointer-events-none absolute inset-3 z-30 grid place-items-center rounded-2xl border-3 border-dashed border-accent bg-panel/90 text-xl font-semibold text-accent">Drop files to send them</div>}
    {menu && m && <Menu at={menu} onClose={() => setMenu(null)} top={!m.deleted_at && <div className="mb-1.5 flex w-fit items-center rounded-full border border-line bg-panel p-1 shadow-xl">{QUICK.map((e) => <button key={e} type="button" aria-label={`${t('React')} ${e}`} onClick={() => { void react(m, e); setMenu(null); }} className={cx('grid size-10 place-items-center rounded-full text-[23px] transition hover:scale-115 hover:bg-hover', m.reactions.some((r) => r.user_id === me && r.emoji === e) && 'bg-tint')}>{e}</button>)}<IconBtn label="More reactions" onClick={async () => { setMenu(null); const v = await ask({ title: 'React with any emoji', input: { label: 'Emoji', max: 8 } }); if (v && /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(v)) void react(m, v.trim()); }}><Smile size={20} /></IconBtn></div>} items={[
      !m.deleted_at && { label: t('Reply'), icon: <Reply size={19} />, run: () => onReply(m) }, canFwd(m) && { label: t('Forward'), icon: <Forward size={19} />, run: () => setFwd([m]) }, !!m.body && { label: t('Copy'), icon: <Copy size={19} />, run: () => copy([m]) },
      m.sender_id === me && !m.deleted_at && !m.forwarded && ['text', 'image', 'video', 'document', 'gif'].includes(m.kind) && !m.view_once && new Date(m.created_at).getTime() > menuTime() && { label: t('Edit'), icon: <Pencil size={19} />, run: () => { setReply(null); setEdit(m); } },
      !m.deleted_at && { label: t(m.starred ? 'Unstar' : 'Star'), icon: m.starred ? <StarOff size={19} /> : <Star size={19} />, run: () => void star([m], !m.starred) }, m.sender_id === me && !m.deleted_at && { label: t('Info'), icon: <InfoIcon size={19} />, run: () => setReceipt(m) }, { label: t('Select'), icon: <SquareCheck size={19} />, run: () => setSel(new Set([m.id])) }, { label: t('Delete'), icon: <Trash2 size={19} />, danger: true, run: () => void remove([m]) }]} />}
    {fwd && <Picker title="Forward to…" onClose={() => setFwd(undefined)} onDone={(ids) => { void forward(fwd, ids).then(() => toast('Forwarded')); setFwd(undefined); setSel(null); }} />}
    {view && (view.view_once ? <OnceViewer msg={view} onClose={closeView} /> : <Viewer msg={view} list={list.filter((x) => ['image', 'video', 'gif'].includes(x.kind) && !x.deleted_at && !x.view_once && x.media)} onClose={closeView} />)}
    {who && <Reactions m={list.find((x) => x.id === who.id) ?? who} onClose={() => setWho(undefined)} />}{receipt && <Receipts m={receipt} c={c} onClose={() => setReceipt(undefined)} />}
  </div>{info && (wide ? <aside className="flex w-[360px] shrink-0 animate-slide flex-col border-l border-line"><Info c={c} onClose={() => setInfo(false)} /></aside> : <Modal full onClose={() => setInfo(false)}><Info c={c} onClose={() => setInfo(false)} /></Modal>)}</div>;
}
const menuTime = () => Date.now() - 15 * 60_000;
function Header({ c, onInfo, onFind, onSelect }: { c: Conv; onInfo: () => void; onFind: () => void; onSelect: () => void }) {
  const s = useApp(), wide = useMedia('(min-width: 860px)'), menu = useMenu(), name = titleOf(s, c), p = c.peer_id && c.peer_id !== s.me!.id ? s.people[c.peer_id] : null, ty = Object.entries(s.typing[c.id] ?? {}).filter(([, v]) => v.state !== 'idle')[0], muted = isMuted(c), call = c.kind !== 'announcement' && c.members.length > 1;
  const sub = ty ? <span className="font-medium text-accent">{c.kind !== 'direct' && `${nameOf(s, ty[0])}: `}{t(ty[1].state === 'recording' ? 'recording audio…' : 'typing…')}</span> : p?.online ? t('online') : p?.last_seen ? `${t('last seen')} ${stamp(p.last_seen) === time(p.last_seen) ? `${t('Today').toLowerCase()} ${time(p.last_seen)}` : when(p.last_seen)}` : c.kind !== 'direct' ? c.members.map((m) => nameOf(s, m.id)).join(', ') : c.peer_id === s.me!.id ? 'Message yourself' : '';
  return <header className="flex h-15 shrink-0 items-center gap-1 border-b border-line bg-panel px-2">{!wide && <IconBtn label={t('Back')} onClick={() => back()}><ArrowLeft /></IconBtn>}<button type="button" onClick={onInfo} aria-label={`${name}, ${t('Info')}`} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-1 py-1 text-left"><Avatar id={c.peer_id ?? c.id} name={name} path={photoOf(s, c)} size={41} /><span className="min-w-0"><span className="flex items-center gap-1.5 text-[16.5px] font-semibold leading-tight"><span className="truncate">{name}</span>{c.disappearing_seconds > 0 && <Timer size={14} className="shrink-0 text-sub" />}</span>{sub && <span data-testid="presence" className="block truncate text-[13px] leading-tight text-sub">{sub}</span>}</span></button>
    {call && <><IconBtn label="Video call" onClick={() => void startCall(c.id, true)}><Video size={23} /></IconBtn><IconBtn label="Voice call" onClick={() => void startCall(c.id, false)}><Phone size={20} /></IconBtn></>}<IconBtn label="Search in chat" onClick={onFind} className="max-md:hidden"><Search size={21} /></IconBtn><IconBtn label="Chat options" onClick={menu.open}><MoreVertical size={21} /></IconBtn>
    {menu.at && <Menu at={menu.at} onClose={menu.close} items={[{ label: t('Info'), icon: <InfoIcon size={19} />, run: onInfo }, { label: 'Search in chat', icon: <Search size={19} />, run: onFind }, { label: t('Media, links and docs'), icon: <Images size={19} />, run: onInfo }, { label: t('Select'), icon: <SquareCheck size={19} />, run: onSelect }, { label: t(muted ? 'Unmute' : 'Mute notifications'), icon: muted ? <Bell size={19} /> : <BellOff size={19} />, run: () => (muted ? void setConvPrefs(c.id, { muted_until: null }) : void muteFor(c)) }, { label: t('Disappearing messages'), icon: <Timer size={19} />, run: () => void setTimer(c) }, { label: t('Clear chat'), icon: <Eraser size={19} />, run: () => void clearChat(c, false) }]} />}</header>;
}
function Typing({ c }: { c: Conv }) { const on = useApp((s) => Object.values(s.typing[c.id] ?? {}).some((v) => v.state === 'typing')); return on ? <div className="mt-2 px-[4%]"><span className="dots inline-block animate-rise rounded-xl bg-theirs px-3 py-2.5 shadow-sm"><i /><i /><i /></span></div> : null; }
function Finder({ id, jump, onClose }: { id: string; jump: (id: string, seq: number) => Promise<void>; onClose: () => void }) {
  const [q, setQ] = useState(''), [r, setR] = useState<Msg[]>(), [i, setI] = useState(0);
  useEffect(() => { if (q.trim().length < 2) return; const h = setTimeout(() => void attempt(rpc<Msg[]>('search_messages', { p_q: q, p_conv: id })).then((l) => { setR(l ?? []); setI(0); if (l?.[0]) void jump(l[0].id, l[0].seq); }), 300); return () => clearTimeout(h); }, [q, id, jump]);
  const move = (d: number) => { if (!r?.length) return; const n = (i + d + r.length) % r.length; setI(n); void jump(r[n].id, r[n].seq); };
  return <div className="flex items-center gap-1 border-b border-line bg-panel px-3 py-1.5"><input autoFocus value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') move(e.shiftKey ? -1 : 1); if (e.key === 'Escape') onClose(); }} placeholder="Search in chat" aria-label="Search in chat" className="h-9 min-w-0 flex-1 rounded-full bg-raised px-4" /><span className="w-16 text-center text-[13px] text-sub">{q.trim().length > 1 && r && (r.length ? `${i + 1} of ${r.length}` : 'No results')}</span><IconBtn label="Older result" onClick={() => move(1)}><ChevronUp size={20} /></IconBtn><IconBtn label="Newer result" onClick={() => move(-1)}><ChevronDown size={20} /></IconBtn><IconBtn label={t('Close')} onClick={onClose}><X size={20} /></IconBtn></div>;
}
function Reactions({ m, onClose }: { m: Msg; onClose: () => void }) { const s = useApp(); return <Modal title={`${m.reactions.length} ${m.reactions.length === 1 ? 'reaction' : 'reactions'}`} onClose={onClose}><div className="overflow-y-auto pb-4">{m.reactions.map((r) => <Row key={r.user_id} icon={<Avatar id={r.user_id} name={nameOf(s, r.user_id)} path={s.people[r.user_id]?.avatar_path} size={40} />} title={nameOf(s, r.user_id)} sub={r.user_id === s.me!.id ? 'Tap to remove' : undefined} right={<span className="text-2xl">{r.emoji}</span>} onClick={r.user_id === s.me!.id ? () => { void react(m, r.emoji); onClose(); } : undefined} />)}</div></Modal>; }
function Receipts({ m, c, onClose }: { m: Msg; c: Conv; onClose: () => void }) {
  const s = useApp(), o = c.members.filter((x) => x.id !== s.me!.id), read = o.filter((x) => x.r >= m.seq), del = o.filter((x) => x.r < m.seq && x.d >= m.seq), rest = o.filter((x) => x.d < m.seq);
  const part = (title: string, l: typeof o) => l.length > 0 && <><h3 className="px-5 pt-3 text-[14px] font-semibold text-accent">{title}</h3>{l.map((x) => <Row key={x.id} icon={<Avatar id={x.id} name={nameOf(s, x.id)} path={s.people[x.id]?.avatar_path} size={38} />} title={nameOf(s, x.id)} />)}</>;
  return <Modal title="Message info" onClose={onClose}><div className="overflow-y-auto pb-4"><p className="px-5 text-[14px] text-sub">Sent {when(m.created_at)}</p>{part('Read by', read)}{part('Delivered to', del)}{part('Waiting for', rest)}</div></Modal>;
}
