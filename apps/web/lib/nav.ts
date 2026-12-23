import { useSyncExternalStore } from 'react';

const EV = 'nsapp-nav';
export function go(path: string, replace = false) {
  if (path === location.pathname) return;
  history[replace ? 'replaceState' : 'pushState']({ depth: (history.state?.depth ?? 0) + (replace ? 0 : 1) }, '', path);
  dispatchEvent(new Event(EV));
}
/** Go back inside the app; if this screen was opened by a direct link, go to its parent instead. */
export function back(parent = '/') { if ((history.state?.depth ?? 0) > 0) history.back(); else go(parent, true); }
const sub = (f: () => void) => { addEventListener('popstate', f); addEventListener(EV, f); return () => { removeEventListener('popstate', f); removeEventListener(EV, f); }; };
export const usePath = () => useSyncExternalStore(sub, () => location.pathname, () => '/');
export function useMedia(q: string) {
  return useSyncExternalStore((f) => { const m = matchMedia(q); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, () => matchMedia(q).matches, () => false);
}
