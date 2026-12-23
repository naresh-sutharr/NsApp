'use client';
import { Megaphone, MessageCircle, Phone, CircleDashed, Settings as Cog, ShieldAlert, Star, UsersRound, WifiOff, X, Fingerprint } from 'lucide-react';
import dynamic from 'next/dynamic';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { lang, t } from '@/lib/i18n';
import { checkBio, checkPin, lockInfo } from '@/lib/lock';
import { go, useMedia, usePath } from '@/lib/nav';
import { start, useApp } from '@/lib/store';
import Auth, { PinGate, ProfileSetup, Suspended } from './Auth';
import { Asker, Avatar, Btn, cx, Logo, Skeleton, Toasts } from './ui';

const ChatList = dynamic(() => import('./ChatList'), { loading: () => <Skeleton /> }), ChatView = dynamic(() => import('./ChatView'), { loading: () => <Skeleton /> });
// Fetched when idle after sign-in, so every main screen also opens offline.
const warm = () => void Promise.all([import('./ChatView'), import('./Updates'), import('./Communities'), import('./Calls'), import('./CallScreen'), import('./Settings'), import('./Starred'), import('./Contacts')]).catch(() => undefined);
const Updates = dynamic(() => import('./Updates'), { loading: () => <Skeleton /> }), ChannelView = dynamic(() => import('./Updates').then((m) => m.ChannelView), { loading: () => <Skeleton /> });
const Communities = dynamic(() => import('./Communities'), { loading: () => <Skeleton /> }), CommunityView = dynamic(() => import('./Communities').then((m) => m.CommunityView), { loading: () => <Skeleton /> });
const Calls = dynamic(() => import('./Calls'), { loading: () => <Skeleton /> }), CallScreen = dynamic(() => import('./CallScreen'));
const Settings = dynamic(() => import('./Settings'), { loading: () => <Skeleton /> }), SettingsPage = dynamic(() => import('./Settings').then((m) => m.SettingsPage), { loading: () => <Skeleton /> });
const Admin = dynamic(() => import('./Admin'), { loading: () => <Skeleton /> }), Join = dynamic(() => import('./Contacts').then((m) => m.Join), { loading: () => <Skeleton /> }), Starred = dynamic(() => import('./Starred'), { loading: () => <Skeleton /> });

export default function App() {
  const phase = useApp((s) => s.phase), locked = useApp((s) => s.appLocked), language = useApp((s) => s.prefs.settings.lang);
  useEffect(start, []);
  const view = phase === 'loading' ? <Splash /> : phase === 'signedout' ? <Auth /> : phase === 'pin' ? <PinGate /> : phase === 'profile' ? <ProfileSetup /> : phase === 'suspended' ? <Suspended /> : locked && lockInfo().app ? <LockScreen /> : <Shell />;
  return <div key={language ?? lang()} className="contents">{view}<Asker /><Toasts /></div>;
}
const Splash = () => <main className="app grid place-items-center bg-panel"><div className="grid justify-items-center gap-3"><Logo size={104} className="splash" /><h1 className="mt-3 text-2xl font-bold tracking-tight">NsApp</h1><p className="text-sub">Stay Connected.</p></div></main>;
function LockScreen() {
  const [pin, setPin] = useState(''), [bad, setBad] = useState(false), open = () => useApp.setState({ appLocked: false }), bio = lockInfo().bio;
  return <main className="app grid place-items-center bg-panel"><form className="grid justify-items-center gap-5 text-center" onSubmit={async (e) => { e.preventDefault(); if (await checkPin(pin)) open(); else { setBad(true); setPin(''); } }}><Logo size={80} /><h1 className="text-xl font-bold">NsApp is locked</h1><input autoFocus type="password" inputMode="numeric" aria-label="PIN" autoComplete="off" maxLength={8} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} className="w-48 border-b-2 border-line bg-transparent py-2 text-center text-3xl tracking-[.4em] focus:border-accent" />{bad && <p role="alert" className="text-bad">Wrong PIN. Try again.</p>}<Btn type="submit" disabled={pin.length < 4}>Unlock</Btn>{bio && <Btn tone="plain" onClick={async () => { if (await checkBio()) open(); }}><Fingerprint size={20} />Use fingerprint or face</Btn>}</form></main>;
}

const NAV: [string, string, typeof Phone][] = [['/', 'Chats', MessageCircle], ['/updates', 'Updates', CircleDashed], ['/communities', 'Communities', UsersRound], ['/calls', 'Calls', Phone]];
function Shell() {
  const path = usePath(), wide = useMedia('(min-width: 860px)'), [, a, b] = path.split('/');
  const me = useApp((s) => s.me)!, admin = useApp((s) => s.isAdmin), online = useApp((s) => s.online), notice = useApp((s) => s.announcements)[0], [closed, setClosed] = useState('');
  const convs = useApp((s) => s.convs), statuses = useApp((s) => s.statuses), muted = useApp((s) => s.mutedStatus), calls = useApp((s) => s.calls);
  const unread = useMemo(() => Object.values(convs).filter((c) => !c.archived && !c.hidden && !c.locked && (c.unread || c.marked_unread)).length, [convs]);
  const fresh = statuses.some((s) => !s.seen && s.user_id !== me.id && !muted.includes(s.user_id)), missed = !!calls?.[0] && calls[0].participants.some((p) => p.id === me.id && p.state === 'missed');
  useEffect(() => { const n = setTimeout(warm, 1500); return () => clearTimeout(n); }, []);
  useEffect(() => { document.title = unread ? `(${unread}) NsApp` : 'NsApp'; (navigator as { setAppBadge?: (n: number) => Promise<void> }).setAppBadge?.(unread).catch(() => undefined); }, [unread]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (!(e.ctrlKey || e.metaKey) || !e.altKey) return; const m: Record<string, string> = { n: '/new', s: '/settings', 1: '/', 2: '/updates', 3: '/communities', 4: '/calls' }; const to = m[e.key.toLowerCase()]; if (to) { e.preventDefault(); go(to); } if (e.key === '/') { e.preventDefault(); document.querySelector<HTMLInputElement>('#list input')?.focus(); } }; addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, []);

  let list: ReactNode, main: ReactNode, tab = '/';
  if (a === 'updates' || a === 'channel') { tab = '/updates'; list = <Updates />; if (a === 'channel' && b) main = <ChannelView key={b} id={b} />; }
  else if (a === 'communities' || a === 'community') { tab = '/communities'; list = <Communities />; if (a === 'community' && b) main = <CommunityView key={b} id={b} />; }
  else if (a === 'calls') { tab = '/calls'; list = <Calls />; }
  else if (a === 'settings') { tab = '/settings'; list = <Settings active={b} />; if (b) main = <SettingsPage key={b} page={b} />; }
  else if (a === 'admin' && admin) { tab = '/admin'; list = <ChatList view="" />; main = <Admin />; }
  else { list = <ChatList view={a === 'archived' || a === 'locked' || a === 'new' ? a : ''} />; if (a === 'c' && b) main = <ChatView key={b} id={b} />; else if (a === 'starred') main = <Starred />; else if ((a === 'join' || a === 'u') && b) main = <Join kind={a} code={b} />; }
  const badge = (p: string) => (p === '/' ? unread : 0), dot = (p: string) => (p === '/updates' ? fresh : p === '/calls' && missed && tab !== '/calls');
  const rail = (p: string, l: string, Icon: typeof Phone) => <button key={p} type="button" aria-label={t(l)} title={t(l)} aria-current={tab === p ? 'page' : undefined} onClick={() => go(p)} className={cx('relative grid size-11 place-items-center rounded-full transition-colors', tab === p ? 'bg-tint text-accent' : 'text-sub hover:bg-hover')}><Icon size={23} />{badge(p) > 0 && <Badge n={badge(p)} />}{dot(p) && <i className="absolute right-1.5 top-1.5 size-2.5 rounded-full bg-brand" />}</button>;
  const strip = <>{!online && <p role="status" className="flex items-center gap-3 bg-[#FFE9B8] px-4 py-2 text-[13.5px] text-[#4a3500]"><WifiOff size={17} className="shrink-0" />{t('You are offline. Messages will be sent when you reconnect.')}</p>}{notice && closed !== notice.id && <p role="status" className="flex items-center gap-3 bg-tint px-4 py-2 text-[14px]"><Megaphone size={17} className="shrink-0 text-accent" /><span className="flex-1">{notice.body}</span><button aria-label={t('Close')} onClick={() => setClosed(notice.id)}><X size={17} /></button></p>}</>;
  const home = <Home />;
  return <div className="app flex flex-col bg-panel"><div className="flex min-h-0 flex-1">
    {wide && <nav aria-label="Main" className="flex w-16 flex-col items-center gap-1.5 border-r border-line bg-raised py-3">{NAV.map(([p, l, I]) => rail(p, l, I))}<button type="button" aria-label={t('Starred messages')} title={t('Starred messages')} onClick={() => go('/starred')} className="mt-auto grid size-11 place-items-center rounded-full text-sub hover:bg-hover"><Star size={22} /></button>{admin && rail('/admin', 'Admin dashboard', ShieldAlert)}{rail('/settings', 'Settings', Cog)}<button type="button" aria-label={t('Profile')} title={t('Profile')} onClick={() => go('/settings/profile')} className="mt-1 rounded-full"><Avatar id={me.id} name={me.display_name} path={me.avatar_path} size={34} /></button></nav>}
    {(wide || !main) && <section id="list" className={cx('flex min-w-0 flex-col border-line', wide ? 'w-[min(400px,36vw)] shrink-0 border-r' : 'flex-1')}>{strip}<div key={tab} className="flex min-h-0 flex-1 animate-fade flex-col">{list}</div>
      {!wide && !['new', 'settings'].includes(a) && <nav aria-label="Main" className="safe-b grid shrink-0 grid-cols-4 border-t border-line bg-panel">{NAV.map(([p, l, I]) => <button key={p} type="button" aria-current={tab === p ? 'page' : undefined} onClick={() => go(p)} className={cx('grid justify-items-center gap-1 py-2 text-[12.5px]', tab === p ? 'font-semibold text-ink' : 'text-sub')}><span className={cx('relative grid h-8 w-16 place-items-center rounded-full transition-colors', tab === p && 'bg-tint text-accent')}><I size={23} />{badge(p) > 0 && <Badge n={badge(p)} />}{dot(p) && <i className="absolute right-4 top-1 size-2 rounded-full bg-brand" />}</span>{t(l)}</button>)}</nav>}</section>}
    {(wide || main) && <section className={cx('flex min-w-0 flex-1 flex-col', !wide && 'animate-slide')}>{!wide && strip}{main ?? home}</section>}
  </div><CallScreen /></div>;
}
const Badge = ({ n }: { n: number }) => <span className="absolute -right-0.5 -top-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-brand px-1 text-[11.5px] font-bold text-onbrand">{n > 99 ? '99+' : n}</span>;
const Home = () => <div className="grid flex-1 place-content-center justify-items-center gap-3 bg-bg px-10 text-center"><Logo size={88} /><h2 className="mt-3 text-2xl font-semibold tracking-tight">NsApp for Web</h2><p className="max-w-96 leading-relaxed text-sub">Choose a chat to start messaging. Drop files into a chat to send them.</p><p className="mt-3 text-[13.5px] text-sub">Ctrl + Alt + N new chat · Ctrl + Alt + / search</p></div>;

