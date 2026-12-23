'use client';
import { ArrowLeft, Search, X } from 'lucide-react';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { t } from '@/lib/i18n';
import { avatarUrl } from '@/lib/media';
import { back } from '@/lib/nav';
import { buzz } from '@/lib/sound';
import { useApp } from '@/lib/store';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

export function Logo({ size = 40, className }: { size?: number; className?: string }) {
  return <svg width={size} height={size} viewBox="0 0 512 512" className={className} aria-hidden><rect width="512" height="512" rx="116" fill="#075E54" /><path d="M256 92c-97 0-172 66-172 152 0 48 23 90 60 118l-14 62c-2 9 7 16 15 12l68-34c14 3 28 4 43 4 97 0 172-66 172-152S353 92 256 92Z" fill="#25D366" /><path d="M192 318V178l128 132V170" fill="none" stroke="#fff" strokeWidth="38" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}
const HUES = ['#2F7D6B', '#7A5AA6', '#B0563F', '#35719E', '#9A6A1F', '#A0476D', '#4C7A34', '#5563B0'];
const hue = (s: string) => HUES[[...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % HUES.length];
export const nameColor = (id: string) => hue(id);
export function Avatar({ id, name, path, src, size = 48, ring }: { id: string; name: string; path?: string | null; src?: string; size?: number; ring?: string }) {
  const [bad, setBad] = useState<string>(); const url = src ?? avatarUrl(path);
  const letters = name.replace(/[^\p{L}\p{N} ]/gu, '').trim().split(/\s+/).slice(0, 2).map((w) => [...w][0]).join('').toUpperCase() || '#';
  return <span className="relative inline-grid shrink-0 select-none place-items-center overflow-hidden rounded-full font-semibold text-white" style={{ width: size, height: size, background: hue(id), fontSize: size * 0.38, boxShadow: ring ? `0 0 0 2px var(--panel), 0 0 0 4px ${ring}` : undefined }} aria-hidden>
    {url && bad !== url ? <img src={url} alt="" loading="lazy" className="absolute inset-0 size-full object-cover" onError={() => setBad(url)} /> : letters}</span>;
}
export function IconBtn({ label, children, className, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <button type="button" aria-label={label} title={label} className={cx('grid size-10 shrink-0 place-items-center rounded-full text-sub transition-colors hover:bg-hover active:bg-raised', className)} {...p}>{children}</button>;
}
export function Btn({ tone = 'brand', className, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: 'brand' | 'plain' | 'danger' }) {
  return <button type="button" className={cx('inline-flex min-h-10 items-center justify-center gap-2 rounded-full px-5 text-[15px] font-semibold transition active:scale-[.98]', tone === 'brand' ? 'bg-brand text-onbrand hover:brightness-95' : tone === 'danger' ? 'bg-danger text-white hover:brightness-110' : 'text-accent hover:bg-hover', className)} {...p} />;
}
export function Modal({ onClose, title, children, wide, full }: { onClose: () => void; title?: string; children: ReactNode; wide?: boolean; full?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); return () => d.close(); }, []);
  return <dialog ref={ref} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }} onMouseDown={(e) => e.target === ref.current && onClose()}
    className={cx('m-auto max-h-[88dvh] flex-col overflow-hidden bg-panel text-ink shadow-2xl open:flex open:animate-pop', full ? 'h-dvh max-h-none w-screen max-w-none' : cx('w-[calc(100vw-32px)] rounded-2xl', wide ? 'max-w-[520px]' : 'max-w-[400px]'))}>
    {title && <header className="flex items-center gap-1 px-3 pb-1 pt-3"><IconBtn label={t('Close')} onClick={onClose}><X size={22} /></IconBtn><h2 className="text-lg font-semibold">{title}</h2></header>}{children}</dialog>;
}
export interface Item { label: string; icon?: ReactNode; danger?: boolean; run: () => void }
export function Menu({ at, items, onClose, top }: { at: { x: number; y: number }; items: (Item | false | null | undefined | '')[]; onClose: () => void; top?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null), [pos, setPos] = useState({ left: -999, top: 0 });
  useLayoutEffect(() => { const r = ref.current!.getBoundingClientRect(); setPos({ left: Math.max(8, Math.min(at.x, innerWidth - r.width - 8)), top: Math.max(8, Math.min(at.y, innerHeight - r.height - 8)) }); ref.current!.querySelector<HTMLElement>('[role=menuitem]')?.focus({ preventScroll: true }); }, [at.x, at.y]);
  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const l = [...ref.current!.querySelectorAll<HTMLElement>('[role=menuitem]')], i = l.indexOf(document.activeElement as HTMLElement); l[(i + (e.key === 'ArrowDown' ? 1 : -1) + l.length) % l.length]?.focus(); }
  };
  // Portalled: a containing row (content-visibility, transforms) would otherwise clip a fixed menu.
  return createPortal(<div className="fixed inset-0 z-50" onClick={(e) => { e.stopPropagation(); onClose(); }} onContextMenu={(e) => { e.preventDefault(); onClose(); }} onKeyDown={key}>
    <div ref={ref} role="menu" className="absolute min-w-52 animate-pop" style={pos} onClick={(e) => e.stopPropagation()}>{top}
      <div className="max-h-[70dvh] overflow-y-auto rounded-xl border border-line bg-panel py-1.5 shadow-xl">{items.filter((i): i is Item => !!i).map((i) => <button key={i.label} role="menuitem" className={cx('flex w-full items-center gap-3 px-4 py-2.5 text-left text-[15px] hover:bg-hover focus:bg-hover focus:outline-none', i.danger && 'text-bad')} onClick={() => { onClose(); i.run(); }}>{i.icon && <span className={i.danger ? '' : 'text-sub'}>{i.icon}</span>}{i.label}</button>)}</div>
    </div></div>, document.querySelector('dialog[open]:last-of-type') ?? document.body);
}
export function useMenu() { const [at, setAt] = useState<{ x: number; y: number } | null>(null); return { at, close: () => setAt(null), open: (e: { currentTarget: Element }) => { const r = e.currentTarget.getBoundingClientRect(); setAt({ x: r.right - 208, y: r.bottom + 4 }); }, openAt: (x: number, y: number) => setAt({ x, y }) }; }
/** Long press on touch, right click on desktop. */
export function usePress(fn: (x: number, y: number) => void) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined), fired = useRef(false);
  return {
    onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); if (!fired.current) fn(e.clientX, e.clientY); },
    onTouchStart: (e: React.TouchEvent) => { const p = e.touches[0]; fired.current = false; timer.current = setTimeout(() => { fired.current = true; buzz(12); fn(p.clientX, p.clientY); }, 420); },
    onTouchMove: () => clearTimeout(timer.current), onTouchEnd: (e: React.TouchEvent) => { clearTimeout(timer.current); if (fired.current) e.preventDefault(); },
  };
}
export function Toggle({ on, set, label }: { on: boolean; set: (v: boolean) => void; label: string }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={() => set(!on)} className={cx('relative h-6 w-11 shrink-0 rounded-full transition-colors', on ? 'bg-brand' : 'bg-sub/40')}><span className={cx('absolute left-0.5 top-0.5 size-5 rounded-full bg-white shadow transition-transform', on && 'translate-x-5')} /></button>;
}
export function Row({ icon, title, sub, right, onClick, danger, active }: { icon?: ReactNode; title: ReactNode; sub?: ReactNode; right?: ReactNode; onClick?: () => void; danger?: boolean; active?: boolean }) {
  const c = cx('flex min-h-14 w-full items-center gap-4 px-5 py-2.5 text-left', onClick && 'hover:bg-hover', active && 'bg-raised', danger && 'text-bad');
  const body = <>{icon && <span className={cx('shrink-0', !danger && 'text-sub')}>{icon}</span>}<span className="min-w-0 flex-1"><span className="block truncate text-[16px]">{title}</span>{sub && <span className="block text-[13.5px] leading-snug text-sub">{sub}</span>}</span>{right}</>;
  return onClick ? <button type="button" className={c} onClick={onClick}>{body}</button> : <div className={c}>{body}</div>;
}
export function Radio({ title, value, options, set, sub }: { title: string; sub?: string; value: string; options: [string, string][]; set: (v: string) => void }) {
  return <fieldset className="px-5 py-3"><legend className="pt-3 text-[15px] font-semibold text-accent">{title}</legend>{sub && <p className="mb-1 text-[13.5px] text-sub">{sub}</p>}{options.map(([v, l]) => <label key={v} className="flex min-h-11 cursor-pointer items-center gap-4"><input type="radio" checked={v === value} onChange={() => set(v)} className="size-5 accent-[var(--accent)]" />{l}</label>)}</fieldset>;
}
export function Field({ label, hint, max, multi, value, onChange, ...p }: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'> & { label: string; hint?: string; max?: number; multi?: boolean; value: string; onChange: (v: string) => void }) {
  const c = 'w-full resize-none border-b-2 border-line bg-transparent py-2 text-[16px] transition-colors focus:border-accent';
  return <label className="block"><span className="text-[13.5px] font-medium text-accent">{label}</span>{multi ? <textarea rows={2} className={c} value={value} maxLength={max} placeholder={p.placeholder} onChange={(e) => onChange(e.target.value)} /> : <input className={c} value={value} maxLength={max} onChange={(e) => onChange(e.target.value)} {...p} />}<span className="flex justify-between pt-1 text-[12.5px] text-sub"><span>{hint}</span>{max && <span>{value.length}/{max}</span>}</span></label>;
}
export function SearchBox({ value, set, placeholder, auto }: { value: string; set: (v: string) => void; placeholder: string; auto?: boolean }) {
  return <label className="mx-3 my-1.5 flex h-10 items-center gap-3 rounded-full bg-raised px-4 focus-within:ring-2 focus-within:ring-accent/40"><Search size={18} className="shrink-0 text-sub" /><input autoFocus={auto} value={value} onChange={(e) => set(e.target.value)} placeholder={placeholder} aria-label={placeholder} className="min-w-0 flex-1 bg-transparent text-[15px]" />{value && <button type="button" aria-label={t('Close')} onClick={() => set('')}><X size={18} className="text-sub" /></button>}</label>;
}
export function Head({ title, right, onBack, sub }: { title: ReactNode; right?: ReactNode; onBack?: true | (() => void); sub?: ReactNode }) {
  return <header className="flex h-15 shrink-0 items-center gap-1 px-2">{onBack ? <IconBtn label={t('Back')} onClick={() => (onBack === true ? back() : onBack())}><ArrowLeft size={22} /></IconBtn> : <span className="w-2" />}<div className="min-w-0 flex-1 px-1"><h1 className="truncate text-[21px] font-bold tracking-tight">{title}</h1>{sub}</div>{right}</header>;
}
export function Empty({ icon, title, text, children }: { icon: ReactNode; title: string; text?: string; children?: ReactNode }) {
  return <div className="grid flex-1 animate-fade place-content-center justify-items-center gap-2 px-10 py-14 text-center"><span className="mb-2 grid size-20 place-items-center rounded-full bg-tint text-accent">{icon}</span><h2 className="text-lg font-semibold">{title}</h2>{text && <p className="max-w-72 text-[14.5px] leading-relaxed text-sub">{text}</p>}{children && <div className="mt-3">{children}</div>}</div>;
}
export const Skeleton = ({ n = 7 }: { n?: number }) => <div role="status" aria-label={t('Loading')}>{Array.from({ length: n }, (_, i) => <div key={i} className="flex items-center gap-4 px-4 py-3"><div className="skel size-12 !rounded-full" /><div className="flex-1 space-y-2.5"><div className="skel h-3.5" style={{ width: `${40 + ((i * 17) % 35)}%` }} /><div className="skel h-3" style={{ width: `${60 + ((i * 23) % 30)}%` }} /></div></div>)}</div>;
export const Spinner = ({ className }: { className?: string }) => <span role="status" aria-label={t('Loading')} className={cx('inline-block size-5 animate-spin rounded-full border-2 border-current border-t-transparent', className)} />;
export const Label = ({ children }: { children: ReactNode }) => <h2 className="px-5 pb-1 pt-4 text-[14px] font-semibold text-sub first-letter:uppercase">{children}</h2>;
export function Tabs<T extends string>({ value, set, items }: { value: T; set: (v: T) => void; items: [T, string][] }) {
  return <div role="tablist" className="hide-bar flex shrink-0 gap-2 overflow-x-auto px-3 py-1.5">{items.map(([v, l]) => <button key={v} role="tab" aria-selected={v === value} onClick={() => set(v)} className={cx('h-8 shrink-0 rounded-full px-3.5 text-[14px] font-medium transition-colors', v === value ? 'bg-tint text-accent' : 'bg-raised text-sub hover:text-ink')}>{l}</button>)}</div>;
}
export function Toasts() { const list = useApp((s) => s.toasts); return <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-24 z-[70] grid justify-items-center gap-2 px-4">{list.map((x) => <div key={x.id} className="animate-rise rounded-xl bg-[#1F2C33] px-4 py-2.5 text-[14.5px] text-white shadow-lg">{x.text}</div>)}</div>; }

interface Ask { title: string; body?: string; ok?: string; danger?: boolean; input?: { label: string; value?: string; max?: number; hint?: string; numeric?: boolean }; options?: [string, string][]; done: (v: string | null) => void }
const useAsk = create<{ ask: Ask | null }>(() => ({ ask: null }));
/** Confirm / prompt / choose. Resolves to null when dismissed. */
export const ask = (a: Omit<Ask, 'done'>) => new Promise<string | null>((done) => useAsk.setState({ ask: { ...a, done } }));
export function Asker() { const a = useAsk((s) => s.ask); return a && <AskBox key={a.title} a={a} />; }
function AskBox({ a }: { a: Ask }) {
  const [v, setV] = useState(a.input?.value ?? a.options?.[0][0] ?? ''), end = (r: string | null) => { useAsk.setState({ ask: null }); a.done(r); };
  return <Modal onClose={() => end(null)}><form className="p-6 pb-4" onSubmit={(e) => { e.preventDefault(); end(a.input || a.options ? v : 'ok'); }}><h2 className="text-lg font-semibold">{a.title}</h2>{a.body && <p className="mt-2 text-[15px] leading-relaxed text-sub">{a.body}</p>}
    {a.input && <div className="mt-4"><Field autoFocus label={a.input.label} hint={a.input.hint} value={v} max={a.input.max} onChange={(x) => setV(a.input!.numeric ? x.replace(/\D/g, '') : x)} inputMode={a.input.numeric ? 'numeric' : undefined} type={a.input.numeric ? 'password' : undefined} autoComplete="off" /></div>}
    {a.options && <div className="mt-2">{a.options.map(([k, l]) => <label key={k} className="flex min-h-11 cursor-pointer items-center gap-3"><input type="radio" name="opt" checked={k === v} onChange={() => setV(k)} className="size-5 accent-[var(--accent)]" />{l}</label>)}</div>}
    <div className="mt-5 flex justify-end gap-1"><Btn tone="plain" onClick={() => end(null)}>{t('Cancel')}</Btn><Btn type="submit" tone={a.danger ? 'danger' : 'brand'} autoFocus={!a.input && !a.options}>{a.ok ?? t('Done')}</Btn></div></form></Modal>;
}
export function PhotoPicker({ id, name, path, preview, onPick, onRemove }: { id: string; name: string; path?: string | null; preview?: string; onPick: (f: File) => void; onRemove?: () => void }) {
  const has = !!(path || preview);
  return <div className="grid justify-items-center gap-2"><Avatar id={id} name={name || '?'} path={path} src={preview} size={128} /><div className="flex gap-1"><label className="inline-flex min-h-10 cursor-pointer items-center rounded-full px-4 font-semibold text-accent focus-within:ring-2 focus-within:ring-accent hover:bg-hover">{has ? t('Change photo') : t('Add photo')}<input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) onPick(f); e.target.value = ''; }} /></label>{has && onRemove && <Btn tone="plain" onClick={onRemove}>{t('Remove')}</Btn>}</div></div>;
}
