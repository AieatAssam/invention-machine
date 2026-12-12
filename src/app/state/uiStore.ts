import { create } from 'zustand';
import { DEFAULT_SETTINGS, type AppSettings } from '@/persist';
import type { ViewportOverlays } from '../viewport/types';
import { DEFAULT_OVERLAYS } from '../viewport/types';

export type MobileTab = 'goal' | 'population' | 'best' | 'progress' | 'lineage' | 'inspect' | 'setup';
export type SideTab = 'best' | 'inspect' | 'setup';
export type AnalyticsTab = 'progress' | 'diversity' | 'map' | 'lineage' | 'stats';

interface Layout { sideW: number; topH: number; popW: number; sideCollapsed: boolean; bottomCollapsed: boolean }
const LAYOUT_KEY = 'im.layout.v1';
const DEFAULT_LAYOUT: Layout = { sideW: 380, topH: 58, popW: 44, sideCollapsed: false, bottomCollapsed: false };

function loadLayout(): Layout {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(LAYOUT_KEY) : null;
    if (!raw) return DEFAULT_LAYOUT;
    const v = JSON.parse(raw) as Partial<Layout>;
    const num = (x: unknown, d: number) => (typeof x === 'number' && Number.isFinite(x) ? x : d);
    return {
      sideW: num(v.sideW, DEFAULT_LAYOUT.sideW), topH: num(v.topH, DEFAULT_LAYOUT.topH), popW: num(v.popW, DEFAULT_LAYOUT.popW),
      sideCollapsed: v.sideCollapsed === true, bottomCollapsed: v.bottomCollapsed === true,
    };
  } catch { return DEFAULT_LAYOUT; }
}

interface UiState extends Layout {
  mobileTab: MobileTab;
  sideTab: SideTab;
  analyticsTab: AnalyticsTab;
  overlays: ViewportOverlays;
  settings: AppSettings;
  toast: string | null;
  drawerOpen: boolean;
  setDrawer(open: boolean): void;
  setLayout(p: Partial<Layout>): void;
  setMobileTab(t: MobileTab): void;
  setSideTab(t: SideTab): void;
  setAnalyticsTab(t: AnalyticsTab): void;
  setOverlay(k: keyof ViewportOverlays, v: boolean): void;
  setSettings(s: AppSettings): void;
  showToast(msg: string): void;
  /** Close the current toast now (its dismiss button). */
  dismissToast(): void;
  /** Pause (true) / restart (false) the auto-dismiss timer, e.g. while the toast is hovered or focused. */
  holdToast(hold: boolean): void;
}

/** How long a toast stays up before it dismisses itself. */
export const TOAST_MS = 4000;
let toastTimer: ReturnType<typeof setTimeout> | undefined;

export const useUi = create<UiState>((set, get) => ({
  ...loadLayout(),
  mobileTab: 'population',
  sideTab: 'best',
  analyticsTab: 'progress',
  overlays: DEFAULT_OVERLAYS,
  settings: DEFAULT_SETTINGS,
  toast: null,
  drawerOpen: false,
  setDrawer: (drawerOpen) => set({ drawerOpen }),
  setLayout: (p) => {
    set(p);
    const { sideW, topH, popW, sideCollapsed, bottomCollapsed } = get();
    try { localStorage.setItem(LAYOUT_KEY, JSON.stringify({ sideW, topH, popW, sideCollapsed, bottomCollapsed })); } catch { /* private mode */ }
  },
  setMobileTab: (mobileTab) => set({ mobileTab }),
  setSideTab: (sideTab) => set({ sideTab }),
  setAnalyticsTab: (analyticsTab) => set({ analyticsTab }),
  setOverlay: (k, v) => set({ overlays: { ...get().overlays, [k]: v } }),
  setSettings: (settings) => {
    set({ settings });
    if (typeof document !== 'undefined') {
      if (settings.motion === 'system') document.documentElement.removeAttribute('data-motion');
      else document.documentElement.setAttribute('data-motion', settings.motion);
    }
  },
  showToast: (toast) => {
    set({ toast });
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => set({ toast: null }), TOAST_MS);
  },
  dismissToast: () => {
    clearTimeout(toastTimer);
    set({ toast: null });
  },
  holdToast: (hold) => {
    clearTimeout(toastTimer);
    if (!hold && get().toast !== null) toastTimer = setTimeout(() => set({ toast: null }), TOAST_MS);
  },
}));

export function prefersReducedMotion(settings: AppSettings): boolean {
  if (settings.motion === 'reduce') return true;
  if (settings.motion === 'full') return false;
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}
