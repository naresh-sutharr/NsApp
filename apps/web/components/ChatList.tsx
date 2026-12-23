'use client';
import { Archive, ArchiveRestore, BellOff, Camera, CheckCheck, Heart, Lock, LogOut, MessageSquarePlus, MoreVertical, Pin, PinOff, Settings, Star, Trash2, UsersRound, Eraser, LockOpen, MessageCircle, AtSign, Bell, MailOpen } from 'lucide-react';
import { memo, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { stamp } from '@/lib/format';
import { t } from '@/lib/i18n';
import { unlockChats } from '@/lib/lock';
import { back, go, usePath } from '@/lib/nav';
import { attempt, isMuted, loadConvs, markRead, nameOf, photoOf, preview, setConvPrefs, signOut, titleOf, useApp } from '@/lib/store';
import { rpc } from '@/lib/supabase';
import type { Conv, Msg } from '@/lib/types';
import { Ticks } from './Bubble';
import { NewChat, Picker } from './Contacts';
import { AttachPreview } from './Attach';
import { ask, Avatar, Btn, cx, Empty, Head, IconBtn, Label, Logo, Menu, Row, SearchBox, Skeleton, Tabs, useMenu, usePress } from './ui';

export const muteFor = async (c: Conv) => { const v = await ask({ title: t('Mute notifications'), options: [['8', '8 hours'], ['168', '1 week'], ['0', 'Always']] }); if (v !== null) void setConvPrefs(c.id, { muted_until: v === '0' ? '9999-01-01T00:00:00Z' : new Date(Date.now() + Number(v) * 36e5).toISOString() }); };
export const clearChat = async (c: Conv, del: boolean) => { if (await ask({ title: t(del ? 'Delete chat' : 'Clear chat'), body: 'Messages are removed for you only.', ok: t('Delete'), danger: true })) { await attempt(rpc('clear_chat', { p_conv: c.id, p_delete: del })); if (del) back(); } };
export const leaveGroup = async (c: Conv) => { if (await ask({ title: `${t('Exit group')}: ${c.name}?`, body: 'The group will be removed from your chats.', ok: t('Exit group'), danger: true })) await attempt(rpc('leave_group', { p_conv: c.id })); };

export default function ChatList({ view }: { view: '' | 'archived' | 'locked' | 'new' }) {
  const convs = useApp((s) => s.convs), loaded = useApp((s) => s.convsLoaded), unlocked = useApp((s) => s.unlocked), [q, setQ] = useState(''), dq = useDeferredValue(q.trim()), [filter, setFilter] = useState<'all' | 'unread' | 'fav' | 'groups'>('all');
  const menu = useMenu(), [shot, setShot] = useState<File[]>(), [to, setTo] = useState<string[]>(), path = usePath();
  const all = useMemo(() => Object.values(convs).filter((c) => !c.hidden).sort((a, b) => (!!b.pinned_at as unknown as number) - (!!a.pinned_at as unknown as number) || (b.last?.created_at ?? b.created_at).localeCompare(a.last?.created_at ?? a.created_at)), [convs]);
  if (view === 'new') return <NewChat />;
  if (view === 'locked' && !unlocked) return <><Head title={t('Locked chats')} onBack /><Empty icon={<Lock size={34} />} title="Locked chats are hidden" text="Unlock with your device PIN to see them."><Btn onClick={() => void unlockChats()}>Unlock</Btn></Empty></>;
  const base = all.filter((c) => (view === 'locked' ? c.locked : !c.locked && c.archived === (view === 'archived'))), archived = all.filter((c) => c.archived && !c.locked), locked = all.filter((c) => c.locked);
  const shown = base.filter((c) => filter === 'all' || (filter === 'unread' ? c.unread > 0 || c.marked_unread : filter === 'fav' ? c.favorite : c.kind !== 'direct'));
  return <>
    {view ? <Head title={t(view === 'archived' ? 'Archived' : 'Locked chats')} onBack right={view === 'locked' && <IconBtn label="Lock again" onClick={() => { useApp.setState({ unlocked: false }); go('/'); }}><Lock size={20} /></IconBtn>} />
      : <Head title={<span className="flex items-center gap-2.5"><Logo size={30} />NsApp</span>} right={<><label className="grid size-10 cursor-pointer place-items-center rounded-full text-sub focus-within:ring-2 focus-within:ring-accent hover:bg-hover" title={t('Camera')}><Camera size={22} /><span className="sr-only">{t('Camera')}</span><input type="file" accept="image/*,video/*" capture="environment" className="sr-only" onChange={(e) => { if (e.target.files?.length) setShot([...e.target.files]); e.target.value = ''; }} /></label><IconBtn label={t('New chat')} onClick={() => go('/new')} className="max-md:hidden"><MessageSquarePlus size={21} /></IconBtn><IconBtn label="More options" onClick={menu.open}><MoreVertical size={21} /></IconBtn></>} />}
    {menu.at && <Menu at={menu.at} onClose={menu.close} items={[{ label: t('New group'), icon: <UsersRound size={19} />, run: () => go('/new') }, { label: t('Starred messages'), icon: <Star size={19} />, run: () => go('/starred') }, { label: t('Mark as read'), icon: <CheckCheck size={19} />, run: () => all.filter((c) => c.unread || c.marked_unread).forEach((c) => c.last && void attempt(rpc('mark_read', { p_conv: c.id, p_seq: c.last.seq }).then(loadConvs))) }, { label: t('Settings'), icon: <Settings size={19} />, run: () => go('/settings') }, { label: t('Log out'), icon: <LogOut size={19} />, danger: true, run: async () => { if (await ask({ title: 'Log out of NsApp?', body: 'Chats stored on this device will be removed. They stay in your account.', ok: t('Log out'), danger: true })) void signOut(); } }]} />}
    {!view && <SearchBox value={q} set={setQ} placeholder={t('Search chats and messages')} />}
    {dq && !view ? <Results q={dq} convs={all.filter((c) => !c.locked)} /> : <>
      {!view && <Tabs value={filter} set={setFilter} items={[['all', t('All')], ['unread', t('Unread')], ['fav', t('Favorites')], ['groups', t('Groups')]]} />}
      <div className="min-h-0 flex-1 overflow-y-auto pb-24 md:pb-4">
        {!view && filter === 'all' && <>{locked.length > 0 && <Row icon={<Lock size={20} className="mx-3.5" />} title={t('Locked chats')} onClick={async () => { if (await unlockChats()) go('/locked'); }} />}{archived.length > 0 && <Row icon={<Archive size={20} className="mx-3.5" />} title={t('Archived')} right={<span className="text-[13px] font-semibold text-accent">{archived.filter((c) => c.unread).length || ''}</span>} onClick={() => go('/archived')} />}</>}
        {!loaded ? <Skeleton /> : shown.map((c) => <ConvRow key={c.id} c={c} active={path === `/c/${c.id}`} />)}
        {loaded && !shown.length && (filter === 'all' && !view ? <Empty icon={<MessageCircle size={34} />} title={t('No chats yet')} text="Add someone by phone number, or share your invite link."><Btn onClick={() => go('/new')}>{t('New chat')}</Btn></Empty> : <Empty icon={<MailOpen size={34} />} title="Nothing here" text="Chats that match will show up here." />)}
      </div></>}
    {!view && <button type="button" aria-label={t('New chat')} onClick={() => go('/new')} className="absolute bottom-[calc(84px+env(safe-area-inset-bottom))] right-4 grid size-14 place-items-center rounded-2xl bg-brand text-onbrand shadow-lg transition active:scale-95 md:hidden"><MessageSquarePlus size={24} /></button>}
    {shot && !to && <Picker title="Send to…" onClose={() => setShot(undefined)} onDone={(ids) => setTo(ids)} />}
    {shot && to && <AttachPreview files={shot} convs={to} onClose={() => { setShot(undefined); setTo(undefined); }} />}
  </>;
}

export const ConvRow = memo(function ConvRow({ c, active }: { c: Conv; active?: boolean }) {
  const s = useApp(), menu = useMenu(), press = usePress(menu.openAt), name = titleOf(s, c), draft = s.drafts[c.id], ty = Object.entries(s.typing[c.id] ?? {})[0], m = c.last, mine = m?.sender_id === s.me!.id, muted = isMuted(c), peer = c.kind === 'direct' && c.peer_id !== s.me!.id ? s.people[c.peer_id!] : null;
  const set = (p: Parameters<typeof setConvPrefs>[1]) => void setConvPrefs(c.id, p);
  return <div className="row-cv"><button type="button" data-conv={c.id} onClick={() => go(`/c/${c.id}`)} {...press} className={cx('flex w-full items-center gap-3.5 px-3.5 py-2.5 text-left transition-colors hover:bg-hover', active && 'bg-raised')}>
    <span className="relative"><Avatar id={c.peer_id ?? c.id} name={name} path={photoOf(s, c)} />{peer?.online && <i title={t('online')} className="absolute bottom-0 right-0 size-3.5 rounded-full border-2 border-panel bg-brand" />}</span>
    <span className="min-w-0 flex-1"><span className="flex items-baseline gap-2"><span className="flex-1 truncate text-[16px] font-medium">{name}</span>{m && <span className={cx('shrink-0 text-[12.5px]', c.unread ? 'font-semibold text-accent' : 'text-sub')}>{stamp(m.created_at)}</span>}</span>
      <span className="mt-0.5 flex h-5 items-center gap-1.5 text-[14px] text-sub">{ty ? <span className="flex-1 truncate font-medium text-accent">{c.kind !== 'direct' && `${nameOf(s, ty[0])}: `}{t(ty[1].state === 'recording' ? 'recording audio…' : 'typing…')}</span> : draft && !active ? <span className="flex-1 truncate"><b className="font-medium text-accent">{t('Draft')}: </b>{draft}</span> : <>{m && mine && m.kind !== 'system' && !m.deleted_at && <Ticks m={m} c={c} />}<span className={cx('flex-1 truncate', c.unread > 0 && 'text-ink')}>{m ? <>{c.kind !== 'direct' && m.kind !== 'system' && `${nameOf(s, m.sender_id)}: `}{preview(s, m)}</> : c.kind === 'direct' ? '' : c.description}</span></>}
        {muted && <BellOff size={15} aria-label="Muted" />}{c.pinned_at && <Pin size={15} aria-label="Pinned" />}{c.mentioned && <AtSign size={16} className="text-accent" aria-label="You were mentioned" />}{(c.unread > 0 || c.marked_unread) && <span aria-label={`${c.unread} ${t('unread messages')}`} className={cx('grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-[12px] font-bold text-onbrand', muted ? 'bg-sub/60' : 'bg-brand')}>{c.unread > 999 ? '999+' : c.unread || ''}</span>}</span></span></button>
    {menu.at && <Menu at={menu.at} onClose={menu.close} items={[
      { label: t(c.archived ? 'Unarchive chat' : 'Archive chat'), icon: c.archived ? <ArchiveRestore size={19} /> : <Archive size={19} />, run: () => set({ archived: !c.archived, pinned_at: null }) },
      { label: t(muted ? 'Unmute' : 'Mute notifications'), icon: muted ? <Bell size={19} /> : <BellOff size={19} />, run: () => (muted ? set({ muted_until: null }) : void muteFor(c)) },
      !c.archived && { label: t(c.pinned_at ? 'Unpin chat' : 'Pin chat'), icon: c.pinned_at ? <PinOff size={19} /> : <Pin size={19} />, run: () => set({ pinned_at: c.pinned_at ? null : new Date().toISOString() }) },
      { label: t(c.unread || c.marked_unread ? 'Mark as read' : 'Mark as unread'), icon: <MailOpen size={19} />, run: () => { if (c.unread || c.marked_unread) { if (m) void attempt(rpc('mark_read', { p_conv: c.id, p_seq: m.seq }).then(loadConvs)); markRead(c.id); } else set({ marked_unread: true }); } },
      { label: t(c.favorite ? 'Remove from favorites' : 'Add to favorites'), icon: <Heart size={19} />, run: () => set({ favorite: !c.favorite }) },
      { label: t(c.locked ? 'Unlock chat' : 'Lock chat'), icon: c.locked ? <LockOpen size={19} /> : <Lock size={19} />, run: async () => { if (await unlockChats()) set({ locked: !c.locked }); } },
      { label: t('Clear chat'), icon: <Eraser size={19} />, run: () => void clearChat(c, false) },
      c.kind === 'direct' ? { label: t('Delete chat'), icon: <Trash2 size={19} />, danger: true, run: () => void clearChat(c, true) } : c.kind === 'group' && { label: t('Exit group'), icon: <LogOut size={19} />, danger: true, run: () => void leaveGroup(c) }]} />}</div>;
});

function Results({ q, convs }: { q: string; convs: Conv[] }) {
  const s = useApp(), [r, setR] = useState<{ q: string; list: Msg[] }>();
  useEffect(() => { const i = setTimeout(() => void attempt(rpc<Msg[]>('search_messages', { p_q: q })).then((list) => setR({ q, list: list ?? [] })), 250); return () => clearTimeout(i); }, [q]);
  const hits = convs.filter((c) => titleOf(s, c).toLowerCase().includes(q.toLowerCase()));
  return <div className="min-h-0 flex-1 overflow-y-auto pb-24">{hits.length > 0 && <><Label>{t('Chats')}</Label>{hits.map((c) => <ConvRow key={c.id} c={c} />)}</>}<Label>Messages</Label>
    {r?.q !== q ? <Skeleton n={3} /> : r.list.length ? r.list.map((m) => <Row key={m.id} title={<span className="flex items-baseline gap-2"><span className="flex-1 truncate font-medium">{titleOf(s, s.convs[m.conversation_id])}</span><span className="text-[12.5px] text-sub">{stamp(m.created_at)}</span></span>} sub={<span className="line-clamp-2">{nameOf(s, m.sender_id)}: <Mark text={m.body} q={q} /></span>} onClick={() => { sessionStorage.setItem('nsapp-jump', JSON.stringify({ conv: m.conversation_id, id: m.id, seq: m.seq })); go(`/c/${m.conversation_id}`); }} />) : <p className="px-5 py-3 text-sub">No messages contain “{q}”.</p>}</div>;
}
export function Mark({ text, q }: { text: string; q: string }) { const i = text.toLowerCase().indexOf(q.toLowerCase()); if (i < 0) return text; const from = Math.max(0, i - 30); return <>{from > 0 && '…'}{text.slice(from, i)}<b className="text-accent">{text.slice(i, i + q.length)}</b>{text.slice(i + q.length)}</>; }
