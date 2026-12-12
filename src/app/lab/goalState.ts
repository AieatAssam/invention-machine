import { create } from 'zustand';

/**
 * Goal panel UI memory: whether the panel is collapsed (remembered across visits) and which
 * challenges the phone's Goal tab has already opened automatically (shown once per challenge).
 */
const KEY = 'im.goal.v1';
const MAX_SEEN = 200;

interface Saved { collapsed: boolean; seen: string[] }

function load(): Saved {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null;
    if (!raw) return { collapsed: false, seen: [] };
    const v = JSON.parse(raw) as Partial<Saved>;
    return {
      collapsed: v.collapsed === true,
      seen: Array.isArray(v.seen) ? v.seen.filter((x): x is string => typeof x === 'string').slice(-MAX_SEEN) : [],
    };
  } catch { return { collapsed: false, seen: [] }; }
}

function save(s: Saved) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode */ }
}

interface GoalUi extends Saved {
  /** The user has tapped a phone tab this session: the automatic Goal tab no longer applies. */
  tabChosen: boolean;
  noteTabChosen(): void;
  setCollapsed(collapsed: boolean): void;
  /** Records that a challenge's goal was shown automatically; returns false if it already was. */
  markSeen(id: string): boolean;
}

export const useGoalUi = create<GoalUi>((set, get) => ({
  ...load(),
  tabChosen: false,
  noteTabChosen: () => set({ tabChosen: true }),
  setCollapsed: (collapsed) => {
    set({ collapsed });
    save({ collapsed, seen: get().seen });
  },
  markSeen: (id) => {
    if (get().seen.includes(id)) return false;
    const seen = [...get().seen, id].slice(-MAX_SEEN);
    set({ seen });
    save({ collapsed: get().collapsed, seen });
    return true;
  },
}));
