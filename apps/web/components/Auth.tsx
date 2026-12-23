'use client';
import { ChevronDown, Info, Lock, ShieldCheck } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { countries } from '@/lib/countries';
import { phoneFmt } from '@/lib/format';
import { lang, t } from '@/lib/i18n';
import { squareAvatar, upload } from '@/lib/media';
import { boot, oops, signOut, useApp } from '@/lib/store';
import { API, LOCAL_AUTH, rpc, sb } from '@/lib/supabase';
import { Legal } from './Legal';
import { Btn, cx, Field, Head, Logo, Modal, PhotoPicker, SearchBox, Spinner } from './ui';

const Page = ({ children, onBack }: { children: ReactNode; onBack?: () => void }) => <main className="app flex flex-col bg-panel md:grid md:place-items-center md:bg-bg"><div className="flex w-full flex-1 flex-col md:min-h-[600px] md:max-w-[440px] md:flex-none md:rounded-3xl md:border md:border-line md:bg-panel">{onBack ? <Head title="" onBack={onBack} /> : <div className="h-6" />}<div className="flex flex-1 animate-rise flex-col px-7 pb-8">{children}</div></div></main>;
const reason = (e: { code?: string; status?: number; message: string }) => t(!navigator.onLine || e.status === 0 ? 'No connection. Check your internet and try again.' : e.code === 'over_sms_send_rate_limit' ? 'Please wait before asking for another code.' : e.code === 'otp_expired' ? 'That code is wrong or has expired.' : e.code === 'phone_exists' ? 'That number is already registered.' : e.code === 'validation_failed' ? 'That does not look like a valid phone number.' : 'We could not do that right now. Please try again.');

export default function Auth() {
  const [step, setStep] = useState<'welcome' | 'phone' | 'otp'>('welcome'), [legal, setLegal] = useState<'terms' | 'privacy' | null>(null), [pick, setPick] = useState(false), [q, setQ] = useState('');
  const list = useMemo(() => countries(lang()), []), [iso, setIso] = useState(() => { const r = navigator.language.split('-')[1]; return list.some((c) => c.iso === r) ? r : 'IN'; }), [num, setNum] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const c = list.find((x) => x.iso === iso)!, phone = `+${c.dial}${num.replace(/\D/g, '').replace(/^0+/, '')}`;
  const request = async () => { setBusy(true); setErr(''); const { error } = await sb.auth.signInWithOtp({ phone }); setBusy(false); if (error) setErr(reason(error)); else setStep('otp'); };
  if (step === 'welcome') return <Page>
    <div className="grid flex-1 place-content-center justify-items-center gap-4 text-center"><Logo size={112} className="splash" /><h1 className="mt-4 text-[28px] font-bold tracking-tight">{t('Welcome to NsApp')}</h1><p className="text-[17px] text-sub">{t('Stay Connected.')}</p></div>
    <p className="mb-5 text-center text-[14px] leading-relaxed text-sub">Read our <button className="font-semibold text-accent underline" onClick={() => setLegal('privacy')}>Privacy Policy</button>. Tap “{t('Agree and continue')}” to accept the <button className="font-semibold text-accent underline" onClick={() => setLegal('terms')}>Terms of Service</button>.</p>
    <Btn className="min-h-12" onClick={() => setStep('phone')}>{t('Agree and continue')}</Btn>{legal && <Modal wide title={legal === 'terms' ? 'Terms of Service' : 'Privacy Policy'} onClose={() => setLegal(null)}><Legal doc={legal} /></Modal>}</Page>;
  if (step === 'otp') return <Otp phone={phone} back={() => setStep('phone')} resend={request} type="sms" done={() => void boot()} />;
  return <Page onBack={() => setStep('welcome')}><form className="flex flex-1 flex-col" onSubmit={(e) => { e.preventDefault(); void request(); }}>
    <h1 className="text-2xl font-bold">{t('Enter your phone number')}</h1><p className="mb-8 mt-2 text-[15px] leading-relaxed text-sub">{t('We will send a code to verify it. Carrier charges may apply.')}</p>
    <button type="button" className="flex items-center gap-3 border-b-2 border-line py-3 text-left text-[16px]" onClick={() => setPick(true)} aria-label={`Country: ${c.name}`}><span className="text-xl">{c.flag}</span><span className="flex-1">{c.name}</span><ChevronDown size={20} className="text-sub" /></button>
    <div className="mt-4 flex items-center gap-3 border-b-2 border-line text-[19px] focus-within:border-accent"><span className="text-sub">+{c.dial}</span><input autoFocus type="tel" inputMode="tel" autoComplete="tel-national" aria-label={t('Phone number')} value={num} onChange={(e) => setNum(e.target.value.replace(/[^\d ]/g, ''))} maxLength={16} className="min-w-0 flex-1 bg-transparent py-3 tracking-wide" /></div>
    {err && <p role="alert" className="mt-3 text-[14.5px] text-bad">{err}</p>}{LOCAL_AUTH && <LocalNote />}
    <Btn type="submit" className="mt-auto min-h-12" disabled={busy || num.replace(/\D/g, '').length < 6}>{busy ? <Spinner /> : t('Next')}</Btn></form>
    {pick && <Modal title="Choose a country" onClose={() => setPick(false)}><SearchBox auto value={q} set={setQ} placeholder="Search country or code" /><ul className="h-[56dvh] overflow-y-auto pb-3">{list.filter((x) => x.name.toLowerCase().includes(q.toLowerCase()) || x.dial.startsWith(q.replace('+', '') || '-')).map((x) => <li key={x.iso}><button className={cx('flex w-full items-center gap-4 px-5 py-3 text-left hover:bg-hover', x.iso === iso && 'bg-tint')} onClick={() => { setIso(x.iso); setPick(false); setQ(''); }}><span className="text-xl">{x.flag}</span><span className="flex-1">{x.name}</span><span className="text-sub">+{x.dial}</span></button></li>)}</ul></Modal>}</Page>;
}
const LocalNote = ({ code }: { code?: string | null }) => <div className="mt-6 flex gap-3 rounded-xl border border-dashed border-sub/60 bg-raised p-4 text-[14px] leading-relaxed"><Info size={20} className="shrink-0 text-accent" /><p><b>Local development mode.</b> No SMS is sent. {code === undefined ? 'Your code will appear on the next screen.' : code ? <>Your code is <b data-testid="dev-otp" className="tracking-widest">{code}</b>.</> : 'Fetching your code…'}</p></div>;

export function Otp({ phone, back, resend, done, type }: { phone: string; back: () => void; resend: () => Promise<void>; done: () => void; type: 'sms' | 'phone_change' }) {
  const [code, setCode] = useState(''), [left, setLeft] = useState(60), [busy, setBusy] = useState(false), [err, setErr] = useState(''), [dev, setDev] = useState<string | null>(null), [round, setRound] = useState(0), tried = useRef('');
  useEffect(() => { const i = setInterval(() => setLeft((x) => Math.max(0, x - 1)), 1000); return () => clearInterval(i); }, []);
  useEffect(() => { if (LOCAL_AUTH) fetch(`${API}/dev/otp?phone=${phone.slice(1)}`).then((r) => r.json()).then((r) => setDev(r.code)).catch(() => undefined); }, [phone, round]);
  const check = async (token: string) => { if (tried.current === token) return; tried.current = token; setBusy(true); setErr(''); const { error } = await sb.auth.verifyOtp({ phone, token, type }); setBusy(false); if (error) { setErr(reason(error)); setCode(''); } else done(); };
  const change = (v: string) => { const d = v.replace(/\D/g, '').slice(0, 6); setCode(d); if (d.length === 6) void check(d); };
  useEffect(() => { // Android fills the code from the SMS where the WebOTP API exists
    if (!('OTPCredential' in window)) return; const a = new AbortController();
    navigator.credentials.get({ otp: { transport: ['sms'] }, signal: a.signal } as CredentialRequestOptions).then((c) => { const v = (c as { code?: string } | null)?.code; if (v) change(v); }).catch(() => undefined); return () => a.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <Page onBack={back}><h1 className="text-2xl font-bold">{t('Verify your number')}</h1><p className="mt-2 text-[15px] leading-relaxed text-sub">Enter the 6-digit code sent to <b className="text-ink">{phoneFmt(phone)}</b>.</p>
    <label className="relative mt-9 flex justify-center gap-2.5"><input autoFocus inputMode="numeric" autoComplete="one-time-code" aria-label="Verification code" value={code} disabled={busy} onChange={(e) => change(e.target.value)} className="absolute inset-0 z-10 cursor-text opacity-0" />{Array.from({ length: 6 }, (_, i) => <span key={i} aria-hidden className={cx('grid h-14 w-11 place-items-center rounded-xl border-2 text-2xl font-semibold transition-colors', i === code.length ? 'border-accent' : 'border-line')}>{code[i]}</span>)}</label>
    <div className="mt-4 h-6 text-center text-[14.5px]">{busy ? <Spinner className="text-accent" /> : err && <span role="alert" className="text-bad">{err}</span>}</div>
    <Btn tone="plain" className="mt-2 self-center" disabled={left > 0} onClick={() => { setLeft(60); tried.current = ''; void resend().then(() => setRound((r) => r + 1)); }}>{t('Resend code')}{left > 0 && ` · 0:${String(left).padStart(2, '0')}`}</Btn>{LOCAL_AUTH && <LocalNote code={dev} />}</Page>;
}
export function PinGate() {
  const [pin, setPin] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const submit = async () => { setBusy(true); try { const r = await rpc<string>('verify_pin', { p_pin: pin }); if (r === 'ok') { await boot(); return; } setErr(r === 'locked' ? 'Too many attempts. Try again later.' : 'Wrong PIN. Try again.'); setPin(''); } catch (e) { oops(e); } finally { setBusy(false); } };
  return <Page><form className="grid flex-1 content-center justify-items-center gap-4 text-center" onSubmit={(e) => { e.preventDefault(); void submit(); }}><span className="grid size-20 place-items-center rounded-full bg-tint text-accent"><ShieldCheck size={38} /></span><h1 className="text-2xl font-bold">Two-step verification</h1><p className="text-[15px] text-sub">Enter your 6-digit PIN to finish signing in.</p><input autoFocus type="password" inputMode="numeric" aria-label="PIN" autoComplete="off" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} className="w-48 border-b-2 border-line bg-transparent py-2 text-center text-3xl tracking-[.4em] focus:border-accent" />{err && <p role="alert" className="text-bad">{err}</p>}<Btn type="submit" disabled={pin.length < 6 || busy} className="min-w-40">{busy ? <Spinner /> : t('Continue')}</Btn><p className="max-w-72 text-[13.5px] text-sub">Forgot it? Turn two-step verification off in Settings on a device that is still signed in.</p><Btn tone="plain" onClick={() => void signOut()}>{t('Log out')}</Btn></form></Page>;
}
export function ProfileSetup() {
  const phone = useApp((s) => s.phone), [name, setName] = useState(''), [user, setUser] = useState(''), [about, setAbout] = useState('Hey there! I am using NsApp.'), [pic, setPic] = useState<{ blob: Blob; url: string }>(), [busy, setBusy] = useState(false);
  const save = async () => { setBusy(true); try { await rpc('save_profile', { p_name: name, p_username: user, p_about: about, p_avatar: pic ? await upload('avatars', pic.blob) : null }); await boot(); } catch (e) { oops(e); } finally { setBusy(false); } };
  return <Page><form className="flex flex-1 flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void save(); }}><h1 className="text-2xl font-bold">{t('Set up your profile')}</h1><PhotoPicker id={phone} name={name} preview={pic?.url} onPick={(f) => squareAvatar(f).then((blob) => setPic({ blob, url: URL.createObjectURL(blob) }), () => oops(new Error('This image could not be read.')))} onRemove={() => setPic(undefined)} />
    <Field autoFocus label={t('Name')} value={name} max={40} onChange={setName} autoComplete="name" /><Field label={`${t('Username')} (optional)`} value={user} max={24} onChange={(v) => setUser(v.toLowerCase().replace(/[^a-z0-9_.]/g, ''))} hint="Letters, numbers, . and _" autoComplete="off" /><Field label={t('About')} value={about} max={140} onChange={setAbout} />
    <Btn type="submit" className="mt-auto min-h-12" disabled={!name.trim() || busy || (user.length > 0 && user.length < 3)}>{busy ? <Spinner /> : t('Done')}</Btn></form></Page>;
}
export const Suspended = () => <Page><div className="grid flex-1 place-content-center justify-items-center gap-3 text-center"><Lock size={44} className="text-bad" /><h1 className="text-xl font-bold">This account is suspended</h1><p className="text-sub">It was suspended for breaking the Terms of Service. Contact support if you think this is a mistake.</p><Btn tone="plain" onClick={() => void signOut()}>{t('Log out')}</Btn></div></Page>;
