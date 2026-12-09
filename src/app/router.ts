/** Hash router: works on GitHub Pages sub-paths with no server rewrites. */
import { useMemo, useSyncExternalStore } from 'react';

export type RouteName = 'lab' | 'challenges' | 'workshop' | 'editor' | 'gallery' | 'compare' | 'docs' | 'settings';
export const ROUTES: { name: RouteName; label: string; icon: string }[] = [
  { name: 'lab', label: 'Lab', icon: 'lab' },
  { name: 'challenges', label: 'Challenges', icon: 'challenges' },
  { name: 'workshop', label: 'Workshop', icon: 'workshop' },
  { name: 'editor', label: 'Editor', icon: 'editor' },
  { name: 'gallery', label: 'Gallery', icon: 'gallery' },
  { name: 'compare', label: 'Compare', icon: 'compare' },
  { name: 'docs', label: 'Docs', icon: 'docs' },
  { name: 'settings', label: 'Settings', icon: 'settings' },
];

export interface Route { name: RouteName; params: string[]; query: URLSearchParams }

export function parseHash(hash: string): Route {
  const h = hash.replace(/^#\/?/, '');
  const [path, qs = ''] = h.split('?');
  const segs = path.split('/').filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch { return s; } });
  const name = (ROUTES.some((r) => r.name === segs[0]) ? segs[0] : 'lab') as RouteName;
  return { name, params: segs.slice(1), query: new URLSearchParams(qs) };
}

export function href(name: RouteName, params: string[] = [], query?: Record<string, string | undefined>): string {
  const p = [name, ...params.map(encodeURIComponent)].join('/');
  const q = query ? new URLSearchParams(Object.entries(query).filter((e): e is [string, string] => !!e[1])).toString() : '';
  return `#/${p}${q ? `?${q}` : ''}`;
}

export function navigate(name: RouteName, params: string[] = [], query?: Record<string, string | undefined>, replace = false): void {
  const h = href(name, params, query);
  if (replace) history.replaceState(null, '', h + '');
  else location.hash = h;
  if (replace) window.dispatchEvent(new HashChangeEvent('hashchange'));
}

const subscribe = (cb: () => void) => { window.addEventListener('hashchange', cb); return () => window.removeEventListener('hashchange', cb); };
const snapshot = () => location.hash;

export function useRoute(): Route {
  const h = useSyncExternalStore(subscribe, snapshot, () => '');
  return useMemo(() => parseHash(h), [h]);
}
