import { lang, t } from './i18n';

const loc = () => ({ en: 'en-IN', hi: 'hi-IN', gu: 'gu-IN' })[lang()];
export const time = (d: string | number) => new Date(d).toLocaleTimeString(loc(), { hour: 'numeric', minute: '2-digit' });
const dayDiff = (d: Date) => Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 864e5);
export function day(d: string) {
  const x = new Date(d), n = dayDiff(x);
  return n === 0 ? t('Today') : n === 1 ? t('Yesterday') : n < 7 ? x.toLocaleDateString(loc(), { weekday: 'long' }) : x.toLocaleDateString(loc(), { day: 'numeric', month: 'long', year: 'numeric' });
}
export function stamp(d: string) {
  const x = new Date(d), n = dayDiff(x);
  return n === 0 ? time(d) : n === 1 ? t('Yesterday') : n < 7 ? x.toLocaleDateString(loc(), { weekday: 'short' }) : x.toLocaleDateString(loc(), { day: '2-digit', month: '2-digit', year: '2-digit' });
}
export const when = (d: string) => `${dayDiff(new Date(d)) === 0 ? t('Today') : stamp(d)}, ${time(d)}`;
export const clock = (s: number) => { const n = Math.max(0, Math.floor(s)), h = Math.floor(n / 3600); return `${h ? `${h}:` : ''}${String(Math.floor((n % 3600) / 60)).padStart(h ? 2 : 1, '0')}:${String(n % 60).padStart(2, '0')}`; };
export const bytes = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`);
export const phoneFmt = (p: string) => `+${p.replace(/\D/g, '')}`.replace(/^\+91(\d{5})(\d{5})$/, '+91 $1 $2');
