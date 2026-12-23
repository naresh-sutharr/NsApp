'use client';
import { Check, QrCode, Share2, UserPlus, UserRound, UsersRound } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { t } from '@/lib/i18n';
import { squareAvatar, upload } from '@/lib/media';
import { back, go } from '@/lib/nav';
import { attempt, loadCommunities, loadContacts, needPeople, nameOf, openDirect, photoOf, refreshConv, titleOf, toast, useApp } from '@/lib/store';
import { cleanUsername, rpc } from '@/lib/supabase';
import type { Person } from '@/lib/types';
import { Avatar, Btn, Empty, Field, Head, Label, Modal, PhotoPicker, Row, SearchBox, Skeleton, Spinner } from './ui';

export async function share(url: string, text: string) { try { if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ text, url }); else { await navigator.clipboard.writeText(url); toast('Link copied'); } } catch { /* dismissed */ } }
export const useContactList = (q = '') => { const s = useApp(); return useMemo(() => Object.values(s.contacts).filter((c) => !s.blocked.includes(c.id)).map((c) => ({ ...c, label: nameOf(s, c.id), about: s.people[c.id]?.about, username: s.people[c.id]?.username ?? '', path: s.people[c.id]?.avatar_path ?? null })).filter((c) => c.label.toLowerCase().includes(q.toLowerCase()) || c.username.includes(q.toLowerCase().replace(/^@/, '') || '-')).sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.label.localeCompare(b.label)), [s, q]); };

export function NewChat() {
  const [q, setQ] = useState(''), list = useContactList(q), me = useApp((s) => s.me)!, [mode, setMode] = useState<'' | 'add' | 'group'>(''), found = usePeople(q).filter((p) => !list.some((c) => c.id === p.id));
  if (mode === 'group') return <NewGroup onBack={() => setMode('')} />;
  return <><Head title={t('New chat')} onBack /><SearchBox auto value={q} set={setQ} placeholder={t('Search by username or name')} /><div className="min-h-0 flex-1 overflow-y-auto pb-6">
    {!q && <><Row icon={<Round><UsersRound size={21} /></Round>} title={t('New group')} onClick={() => setMode('group')} /><Row icon={<Round><UserPlus size={21} /></Round>} title={t('New contact')} onClick={() => setMode('add')} /><Row icon={<Round><Share2 size={20} /></Round>} title="Invite a friend" onClick={() => void share(`${location.origin}/u/${me.id}`, 'Chat with me on NsApp:')} /><Row icon={<Round><QrCode size={21} /></Round>} title="My QR code" onClick={() => go('/settings/qr')} /></>}
    {(!q || list.length > 0) && <Label>{t('My contacts')}</Label>}{!q && <Person2 id={me.id} title={`${me.display_name} (${t('You')})`} sub="Message yourself" path={me.avatar_path} />}{list.map((c) => <Person2 key={c.id} id={c.id} title={c.label} sub={c.about ?? undefined} path={c.path} />)}{found.length > 0 && <Label>{t('People on NsApp')}</Label>}{found.map((p) => <Person2 key={p.id} id={p.id} title={p.display_name} sub={`@${p.username}`} path={p.avatar_path} onClick={() => void attempt(rpc('save_contact', { p_id: p.id }).then(loadContacts)).then(() => openDirect(p.id))} />)}{!list.length && !found.length && q && <p className="px-5 py-3 text-sub">{q.trim().length < 2 ? 'Type at least 2 letters.' : `No one matches “${q}” yet.`}</p>}</div>
    {mode === 'add' && <AddContact onClose={() => setMode('')} />}</>;
}
const Round = ({ children }: { children: ReactNode }) => <span className="grid size-11 place-items-center rounded-full bg-tint text-accent">{children}</span>;
const Person2 = ({ id, title, sub, path, onClick }: { id: string; title: string; sub?: string; path: string | null; onClick?: () => void }) => <Row icon={<Avatar id={id} name={title} path={path} size={44} />} title={title} sub={sub && <span className="block truncate">{sub}</span>} onClick={onClick ?? (() => void openDirect(id))} />;

/** People matching a username or name, looked up shortly after typing stops. */
function usePeople(q: string) {
  const [hits, setHits] = useState<{ q: string; ids: string[] }>({ q: '', ids: [] }), people = useApp((s) => s.people), blocked = useApp((s) => s.blocked), k = q.trim();
  useEffect(() => {
    if (k.length < 2) return; let live = true;
    const i = setTimeout(() => void attempt(rpc<{ id: string }[]>('search_people', { p_q: k })).then((r) => { if (!live || !r) return; needPeople(r.map((x) => x.id)); setHits({ q: k, ids: r.map((x) => x.id) }); }), 300);
    return () => { live = false; clearTimeout(i); };
  }, [k]);
  return k.length < 2 ? [] : hits.ids.map((id) => people[id]).filter((p) => p && !blocked.includes(p.id));
}
export function AddContact({ onClose }: { onClose: () => void }) {
  const [user, setUser] = useState(''), [name, setName] = useState(''), [busy, setBusy] = useState(false), [none, setNone] = useState(false);
  const save = async () => { setBusy(true); const r = await attempt(rpc<{ id: string; username: string }[]>('search_people', { p_q: user })), hit = r?.find((x) => x.username === user); if (hit) { await attempt(rpc('save_contact', { p_id: hit.id, p_name: name || null })); await attempt(loadContacts()); onClose(); void openDirect(hit.id); } else if (r) setNone(true); setBusy(false); };
  return <Modal title={t('New contact')} onClose={onClose}><form className="space-y-4 p-6 pt-2" onSubmit={(e) => { e.preventDefault(); void save(); }}><Field autoFocus label={t('Username')} value={user} onChange={(v) => { setUser(cleanUsername(v)); setNone(false); }} autoComplete="off" autoCapitalize="none" spellCheck={false} /><Field label={`${t('Name')} (optional)`} value={name} max={60} onChange={setName} autoComplete="off" />
    {none && <div role="alert" className="rounded-xl bg-raised p-3 text-[14.5px]">@{user} was not found. <button type="button" className="font-semibold text-accent" onClick={() => void share(location.origin, 'Join me on NsApp:')}>Send an invite</button></div>}<div className="flex justify-end"><Btn type="submit" disabled={busy || user.length < 3}>{busy ? <Spinner /> : t('Save')}</Btn></div></form></Modal>;
}

export function Chooser({ selected, toggle, exclude = [], q }: { selected: string[]; toggle: (id: string) => void; exclude?: string[]; q: string }) {
  const list = useContactList(q).filter((c) => !exclude.includes(c.id));
  return list.length ? list.map((c) => { const on = selected.includes(c.id); return <button key={c.id} type="button" role="checkbox" aria-checked={on} onClick={() => toggle(c.id)} className="flex w-full items-center gap-4 px-5 py-2 text-left hover:bg-hover"><span className="relative"><Avatar id={c.id} name={c.label} path={c.path} size={42} />{on && <Tick />}</span><span className="truncate">{c.label}</span></button>; }) : <p className="px-5 py-4 text-sub">{q ? 'No contacts match.' : 'No contacts to show. Add someone by username first.'}</p>;
}
const Tick = () => <i className="absolute -bottom-0.5 -right-0.5 grid size-5 animate-pop place-items-center rounded-full border-2 border-panel bg-brand text-onbrand"><Check size={12} strokeWidth={3.5} /></i>;
export function People({ title, exclude, onClose, onDone, initial = [], allowEmpty }: { title: string; exclude?: string[]; onClose: () => void; onDone: (ids: string[]) => void; initial?: string[]; allowEmpty?: boolean }) {
  const [sel, setSel] = useState<string[]>(initial), [q, setQ] = useState('');
  return <Modal wide title={title} onClose={onClose}><SearchBox value={q} set={setQ} placeholder={t('Search')} /><div className="h-[50dvh] overflow-y-auto"><Chooser q={q} selected={sel} exclude={exclude} toggle={(id) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))} /></div><footer className="flex justify-end p-4"><Btn disabled={!sel.length && !allowEmpty} onClick={() => onDone(sel)}>{t('Done')}{sel.length > 0 && ` (${sel.length})`}</Btn></footer></Modal>;
}
export function ContactChooser({ title, onClose, onPick }: { title: string; onClose: () => void; onPick: (id: string) => void }) { const [q, setQ] = useState(''); return <Modal wide title={title} onClose={onClose}><SearchBox value={q} set={setQ} placeholder={t('Search')} /><div className="h-[50dvh] overflow-y-auto pb-3"><Chooser q={q} selected={[]} toggle={onPick} /></div></Modal>; }
/** Pick chats to send something to (forward, camera). */
export function Picker({ title, onClose, onDone }: { title: string; onClose: () => void; onDone: (convs: string[]) => void }) {
  const s = useApp(), [q, setQ] = useState(''), [sel, setSel] = useState<string[]>([]), list = Object.values(s.convs).filter((c) => !c.hidden && !c.locked && (c.send_perm === 'all' || c.role === 'admin') && !(c.peer_id && s.blocked.includes(c.peer_id)) && titleOf(s, c).toLowerCase().includes(q.toLowerCase())).sort((a, b) => (b.last?.created_at ?? '').localeCompare(a.last?.created_at ?? ''));
  const contacts = useContactList(q).filter((c) => !list.some((x) => x.peer_id === c.id));
  const toggle = (id: string) => setSel((x) => (x.includes(id) ? x.filter((y) => y !== id) : x.length >= 5 ? (toast('You can choose up to 5 chats.'), x) : [...x, id]));
  const done = async () => { const ids: string[] = []; for (const x of sel) if (x.startsWith('u:')) { const id = await attempt(rpc<string>('open_direct', { p_user: x.slice(2) })); if (id) { await attempt(refreshConv(id)); ids.push(id); } } else ids.push(x); if (ids.length) onDone(ids); };
  const item = (key: string, id: string, name: string, path: string | null) => <button key={key} type="button" role="checkbox" aria-checked={sel.includes(key)} onClick={() => toggle(key)} className="flex w-full items-center gap-4 px-5 py-2 text-left hover:bg-hover"><span className="relative"><Avatar id={id} name={name} path={path} size={42} />{sel.includes(key) && <Tick />}</span><span className="truncate">{name}</span></button>;
  return <Modal wide title={title} onClose={onClose}><SearchBox value={q} set={setQ} placeholder={t('Search')} /><div className="h-[50dvh] overflow-y-auto">{list.map((c) => item(c.id, c.peer_id ?? c.id, titleOf(s, c), photoOf(s, c)))}{contacts.map((c) => item(`u:${c.id}`, c.id, c.label, c.path))}{!list.length && !contacts.length && <p className="px-5 py-4 text-sub">Nothing found.</p>}</div><footer className="flex justify-end p-4"><Btn disabled={!sel.length} onClick={() => void done()}>{t('Next')}</Btn></footer></Modal>;
}
export function NewGroup({ onBack, community }: { onBack: () => void; community?: string }) {
  const [sel, setSel] = useState<string[]>([]), [q, setQ] = useState(''), [step, setStep] = useState(0), [name, setName] = useState(''), [desc, setDesc] = useState(''), [pic, setPic] = useState<{ blob: Blob; url: string }>(), [busy, setBusy] = useState(false), s = useApp();
  const create = async () => { setBusy(true); const avatar = pic ? await attempt(upload('avatars', pic.blob)) : null, r = await attempt(rpc<{ id: string; skipped: string[] }>('create_group', { p_name: name, p_members: sel, p_description: desc, p_avatar: avatar, p_community: community ?? null })); setBusy(false); if (r) { await attempt(refreshConv(r.id)); if (community) void loadCommunities(); if (r.skipped.length) toast(`${r.skipped.map((x) => nameOf(s, x)).join(', ')} can only be invited with a link.`); go(`/c/${r.id}`); } };
  return step === 0 ? <><Head title={t('New group')} sub={<p className="text-[13px] text-sub">{sel.length ? `${sel.length} selected` : t('Add members')}</p>} onBack={onBack} /><SearchBox value={q} set={setQ} placeholder={t('Search')} />{sel.length > 0 && <div className="hide-bar flex shrink-0 gap-3 overflow-x-auto px-4 py-2">{sel.map((id) => <button key={id} type="button" aria-label={`Remove ${nameOf(s, id)}`} onClick={() => setSel(sel.filter((x) => x !== id))} className="grid w-14 shrink-0 justify-items-center gap-1 text-[12px]"><Avatar id={id} name={nameOf(s, id)} path={s.people[id]?.avatar_path} size={44} /><span className="w-full truncate text-center">{nameOf(s, id)}</span></button>)}</div>}<div className="min-h-0 flex-1 overflow-y-auto"><Chooser q={q} selected={sel} toggle={(id) => setSel((x) => (x.includes(id) ? x.filter((y) => y !== id) : [...x, id]))} /></div><div className="safe-b p-4 text-right"><Btn onClick={() => setStep(1)}>{t('Next')}</Btn></div></>
    : <><Head title={t('New group')} onBack={() => setStep(0)} /><form className="min-h-0 flex-1 space-y-4 overflow-y-auto p-6" onSubmit={(e) => { e.preventDefault(); void create(); }}><PhotoPicker id={name || 'g'} name={name} preview={pic?.url} onPick={(f) => void attempt(squareAvatar(f)).then((b) => b && setPic({ blob: b, url: URL.createObjectURL(b) }))} onRemove={() => setPic(undefined)} /><Field autoFocus label="Group name" max={60} value={name} onChange={setName} /><Field multi label="Description (optional)" max={500} value={desc} onChange={setDesc} /><div className="text-right"><Btn type="submit" disabled={!name.trim() || busy}>{busy ? <Spinner /> : 'Create group'}</Btn></div></form></>;
}
export function Join({ kind, code }: { kind: 'join' | 'u'; code: string }) {
  const [x, setX] = useState<{ type: string; id: string; name: string; description: string; avatar_path: string | null; members: number; joined: boolean } | null>(), [busy, setBusy] = useState(false), p = useApp((s) => s.people[code]), me = useApp((s) => s.me!.id);
  useEffect(() => { if (kind === 'join') void attempt(rpc<NonNullable<typeof x>>('preview_invite', { p_code: code })).then((r) => setX(r ?? null)); else void attempt(rpc<Person[]>('get_profiles', { p_ids: [code] })).then((r) => { if (r?.[0]) needPeople([code]); setX(null); }); }, [kind, code]);
  if (kind === 'u') { if (!p) return x === undefined ? <Skeleton n={2} /> : <Empty icon={<UserRound size={32} />} title="Profile not found" />; return <Empty icon={<Avatar id={p.id} name={p.display_name} path={p.avatar_path} size={80} />} title={p.display_name} text={p.about ?? undefined}><div className="flex gap-2"><Btn onClick={() => void openDirect(p.id)}>Message</Btn>{p.id !== me && <Btn tone="plain" onClick={() => void attempt(rpc('save_contact', { p_id: p.id }).then(loadContacts).then(() => toast('Contact saved')))}>Add contact</Btn>}</div></Empty>; }
  if (x === undefined) return <Skeleton n={2} />; if (!x) return <Empty icon={<UsersRound size={32} />} title="Invite not valid" text="Ask for a new link."><Btn onClick={() => back()}>{t('Back')}</Btn></Empty>;
  const open = (r: { type: string; id: string }) => go(r.type === 'group' ? `/c/${r.id}` : `/community/${r.id}`, true);
  return <Empty icon={<Avatar id={x.id} name={x.name} path={x.avatar_path} size={80} />} title={x.name} text={`${x.type === 'group' ? 'Group' : 'Community'} · ${x.members} ${t('members')}${x.description ? `. ${x.description}` : ''}`}><Btn disabled={busy} onClick={async () => { if (x.joined) { open(x); return; } setBusy(true); const r = await attempt(rpc<{ type: string; id: string }>('join_invite', { p_code: code })); if (r) { if (r.type === 'group') await attempt(refreshConv(r.id)); await attempt(loadCommunities()); open(r); } setBusy(false); }}>{x.joined ? 'Open' : 'Join'}</Btn></Empty>;
}
