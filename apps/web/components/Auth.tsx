'use client';
import { Eye, EyeOff, Lock, ShieldCheck } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { t } from '@/lib/i18n';
import { squareAvatar, upload } from '@/lib/media';
import { boot, oops, signOut } from '@/lib/store';
import { cleanUsername, loginEmail, rpc, sb, validUsername } from '@/lib/supabase';
import { Legal } from './Legal';
import { Btn, Field, Head, Logo, Modal, PhotoPicker, Spinner } from './ui';

const Page = ({ children, onBack }: { children: ReactNode; onBack?: () => void }) => <main className="app flex flex-col bg-panel md:grid md:place-items-center md:bg-bg"><div className="flex w-full flex-1 flex-col md:min-h-[600px] md:max-w-[440px] md:flex-none md:rounded-3xl md:border md:border-line md:bg-panel">{onBack ? <Head title="" onBack={onBack} /> : <div className="h-6" />}<div className="flex flex-1 animate-rise flex-col px-7 pb-8">{children}</div></div></main>;
export const authError = (e: { code?: string; status?: number }) => t(!navigator.onLine || e.status === 0 ? 'No connection. Check your internet and try again.' : ({
  invalid_credentials: 'Wrong username or password.', user_already_exists: 'That username is taken.', email_exists: 'That username is taken.', weak_password: 'Choose a longer password (at least 6 characters).',
  over_request_rate_limit: 'Too many attempts. Try again later.', validation_failed: 'Use 3 to 24 letters, numbers, dots or underscores.', email_address_invalid: 'Use 3 to 24 letters, numbers, dots or underscores.',
} as Record<string, string>)[e.code ?? ''] ?? 'We could not do that right now. Please try again.');

export function PasswordField({ label, value, onChange, fresh, hint }: { label: string; value: string; onChange: (v: string) => void; fresh?: boolean; hint?: string }) {
  const [show, setShow] = useState(false);
  return <div className="relative [&_input]:pr-11"><Field label={label} value={value} onChange={onChange} hint={hint} type={show ? 'text' : 'password'} autoComplete={fresh ? 'new-password' : 'current-password'} maxLength={72} autoCapitalize="none" /><button type="button" aria-label={t(show ? 'Hide' : 'Show')} onClick={() => setShow(!show)} className="absolute right-0 top-5 grid size-10 place-items-center rounded-full text-sub hover:bg-hover">{show ? <EyeOff size={19} /> : <Eye size={19} />}</button></div>;
}

export default function Auth() {
  const [step, setStep] = useState<'welcome' | 'login' | 'signup'>('welcome'), [legal, setLegal] = useState<'terms' | 'privacy' | null>(null), [user, setUser] = useState(''), [pass, setPass] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState(''), fresh = step === 'signup';
  const move = (s: typeof step) => { setStep(s); setErr(''); setPass(''); };
  const submit = async () => {
    if (fresh && !validUsername(user)) { setErr(t('Use 3 to 24 letters, numbers, dots or underscores.')); return; }
    setBusy(true); setErr(''); const cred = { email: loginEmail(user), password: pass }, { data, error } = await (fresh ? sb.auth.signUp(cred) : sb.auth.signInWithPassword(cred));
    if (error || !data.session) setErr(authError(error ?? {})); else await boot(); setBusy(false);
  };
  if (step === 'welcome') return <Page>
    <div className="grid flex-1 place-content-center justify-items-center gap-4 text-center"><Logo size={112} className="splash" /><h1 className="mt-4 text-[28px] font-bold tracking-tight">{t('Welcome to NsApp')}</h1><p className="text-[17px] text-sub">{t('Stay Connected.')}</p></div>
    <p className="mb-5 text-center text-[14px] leading-relaxed text-sub">Read our <button className="font-semibold text-accent underline" onClick={() => setLegal('privacy')}>Privacy Policy</button>. By creating an account you accept the <button className="font-semibold text-accent underline" onClick={() => setLegal('terms')}>Terms of Service</button>.</p>
    <Btn className="min-h-12" onClick={() => move('signup')}>{t('Create account')}</Btn><Btn tone="plain" className="mt-2 min-h-12" onClick={() => move('login')}>{t('Log in')}</Btn>{legal && <Modal wide title={legal === 'terms' ? 'Terms of Service' : 'Privacy Policy'} onClose={() => setLegal(null)}><Legal doc={legal} /></Modal>}</Page>;
  return <Page key={step} onBack={() => move('welcome')}><form className="flex flex-1 flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
    <h1 className="text-2xl font-bold">{t(fresh ? 'Create account' : 'Log in')}</h1><p className="mb-3 text-[15px] leading-relaxed text-sub">{t(fresh ? 'Choose a username and password. People can find you by your username.' : 'Enter your username and password.')}</p>
    <Field autoFocus label={t('Username')} value={user} onChange={(v) => setUser(cleanUsername(v))} autoComplete="username" autoCapitalize="none" spellCheck={false} hint={fresh ? t('Letters, numbers, . and _') : undefined} />
    <PasswordField label={t('Password')} value={pass} onChange={setPass} fresh={fresh} hint={t(fresh ? 'At least 6 characters. Keep it safe: it cannot be recovered by email or SMS.' : 'Forgot it? Ask the person who runs this app to reset it.')} />
    {err && <p role="alert" className="text-[14.5px] text-bad">{err}</p>}
    <Btn type="submit" className="mt-auto min-h-12" disabled={busy || user.length < 3 || pass.length < 6}>{busy ? <Spinner /> : t(fresh ? 'Create account' : 'Log in')}</Btn>
    <Btn tone="plain" onClick={() => move(fresh ? 'login' : 'signup')}>{t(fresh ? 'I already have an account' : 'Create account')}</Btn></form></Page>;
}
export function PinGate() {
  const [pin, setPin] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const submit = async () => { setBusy(true); try { const r = await rpc<string>('verify_pin', { p_pin: pin }); if (r === 'ok') { await boot(); return; } setErr(r === 'locked' ? 'Too many attempts. Try again later.' : 'Wrong PIN. Try again.'); setPin(''); } catch (e) { oops(e); } finally { setBusy(false); } };
  return <Page><form className="grid flex-1 content-center justify-items-center gap-4 text-center" onSubmit={(e) => { e.preventDefault(); void submit(); }}><span className="grid size-20 place-items-center rounded-full bg-tint text-accent"><ShieldCheck size={38} /></span><h1 className="text-2xl font-bold">Two-step verification</h1><p className="text-[15px] text-sub">Enter your 6-digit PIN to finish signing in.</p><input autoFocus type="password" inputMode="numeric" aria-label="PIN" autoComplete="off" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} className="w-48 border-b-2 border-line bg-transparent py-2 text-center text-3xl tracking-[.4em] focus:border-accent" />{err && <p role="alert" className="text-bad">{err}</p>}<Btn type="submit" disabled={pin.length < 6 || busy} className="min-w-40">{busy ? <Spinner /> : t('Continue')}</Btn><p className="max-w-72 text-[13.5px] text-sub">Forgot it? Turn two-step verification off in Settings on a device that is still signed in.</p><Btn tone="plain" onClick={() => void signOut()}>{t('Log out')}</Btn></form></Page>;
}
export function ProfileSetup() {
  const [name, setName] = useState(''), [about, setAbout] = useState('Hey there! I am using NsApp.'), [pic, setPic] = useState<{ blob: Blob; url: string }>(), [busy, setBusy] = useState(false);
  const save = async () => { setBusy(true); try { await rpc('save_profile', { p_name: name, p_about: about, p_avatar: pic ? await upload('avatars', pic.blob) : null }); await boot(); } catch (e) { oops(e); } finally { setBusy(false); } };
  return <Page><form className="flex flex-1 flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void save(); }}><h1 className="text-2xl font-bold">{t('Set up your profile')}</h1><PhotoPicker id={name || 'me'} name={name} preview={pic?.url} onPick={(f) => squareAvatar(f).then((blob) => setPic({ blob, url: URL.createObjectURL(blob) }), () => oops(new Error('This image could not be read.')))} onRemove={() => setPic(undefined)} />
    <Field autoFocus label={t('Name')} value={name} max={40} onChange={setName} autoComplete="name" /><Field label={t('About')} value={about} max={140} onChange={setAbout} />
    <Btn type="submit" className="mt-auto min-h-12" disabled={!name.trim() || busy}>{busy ? <Spinner /> : t('Done')}</Btn></form></Page>;
}
export const Suspended = () => <Page><div className="grid flex-1 place-content-center justify-items-center gap-3 text-center"><Lock size={44} className="text-bad" /><h1 className="text-xl font-bold">This account is suspended</h1><p className="text-sub">It was suspended for breaking the Terms of Service. Contact support if you think this is a mistake.</p><Btn tone="plain" onClick={() => void signOut()}>{t('Log out')}</Btn></div></Page>;
