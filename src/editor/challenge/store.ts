/** Challenge editor state (zustand): the spec with undo history, selection, tools, pick mode. */
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import type { ChallengeSpec, Vec2 } from '@/core';
import { createBlankChallenge } from '@/challenge';
import * as H from '../shared/history';
import { entityExists, type ObjectVariant, type RegionRole, type Sel } from './entities';

export type EdTool =
  | { t: 'select' } | { t: 'pan' }
  | { t: 'box' } | { t: 'polygon' } | { t: 'polyline' } | { t: 'heightfield' } | { t: 'sculpt' }
  | { t: 'object'; variant: ObjectVariant }
  | { t: 'region'; role: RegionRole }
  | { t: 'mount' } | { t: 'joint' };

/** What a canvas click should bind to (objective builder "pick on canvas"). */
export interface PickRequest { kinds: ('body' | 'object' | 'region' | 'joint' | 'tag')[]; label: string; resolve(value: string): void }

export interface Origin { kind: 'new' | 'library' | 'custom' | 'import' | 'shared' | 'restored'; id?: string; title?: string }

export interface EditorState {
  history: H.History<ChallengeSpec>;
  selection: Sel | null;
  tool: EdTool;
  drawing: Vec2[];
  pick: PickRequest | null;
  origin: Origin;
  /** Snapshot that was last saved to "My challenges" (dirty = present !== savedSpec). */
  savedSpec: ChallengeSpec | null;
  started: boolean;
  snapStep: number;
  snapOn: boolean;

  load(spec: ChallengeSpec, origin: Origin, opts?: { saved?: boolean }): void;
  commit(fn: (s: ChallengeSpec) => ChallengeSpec, coalesce?: string): void;
  replace(spec: ChallengeSpec, coalesce?: string): void;
  beginGesture(): void;
  transient(fn: (s: ChallengeSpec) => ChallengeSpec): void;
  endGesture(): void;
  cancelGesture(): void;
  undo(): void;
  redo(): void;
  select(s: Sel | null): void;
  setTool(t: EdTool): void;
  setDrawing(p: Vec2[]): void;
  setPick(p: PickRequest | null): void;
  markSaved(spec: ChallengeSpec): void;
  setSnap(p: { snapStep?: number; snapOn?: boolean }): void;
  close(): void;
}

export function createEditorStore(): UseBoundStore<StoreApi<EditorState>> {
  return create<EditorState>()((set, get) => {
    const keepSel = (spec: ChallengeSpec) => { const s = get().selection; return s && entityExists(spec, s) ? s : null; };
    return {
      history: H.createHistory(createBlankChallenge()),
      selection: null, tool: { t: 'select' }, drawing: [], pick: null, origin: { kind: 'new' }, savedSpec: null, started: false,
      snapStep: 0.1, snapOn: true,

      load: (spec, origin, opts) => set({ history: H.reset(spec), selection: null, tool: { t: 'select' }, drawing: [], pick: null, origin, savedSpec: opts?.saved ? spec : null, started: true }),
      commit: (fn, coalesce) => {
        const h = get().history; const next = fn(h.present);
        if (next === h.present) return;
        const nh = H.commit(h, next, { coalesce });
        set({ history: nh, selection: (() => { const s = get().selection; return s && entityExists(nh.present, s) ? s : null; })() });
      },
      replace: (spec, coalesce) => { const nh = H.commit(get().history, spec, { coalesce }); set({ history: nh, selection: keepSel(nh.present) }); },
      beginGesture: () => set({ history: H.begin(get().history) }),
      transient: (fn) => { const h = get().history; const next = fn(h.present); if (next !== h.present) set({ history: H.transient(h, next) }); },
      endGesture: () => set({ history: H.end(get().history) }),
      cancelGesture: () => set({ history: H.cancel(get().history) }),
      undo: () => { const h = H.undo(get().history); set({ history: h, drawing: [] }); set({ selection: keepSel(h.present) }); },
      redo: () => { const h = H.redo(get().history); set({ history: h }); set({ selection: keepSel(h.present) }); },
      select: (selection) => set({ selection }),
      setTool: (tool) => set({ tool, drawing: [] }),
      setDrawing: (drawing) => set({ drawing }),
      setPick: (pick) => set({ pick }),
      markSaved: (spec) => set({ savedSpec: spec }),
      setSnap: (p) => set(p),
      close: () => set({ started: false, selection: null, pick: null, drawing: [] }),
    };
  });
}

export const useEditor = createEditorStore();

export const DRAFT_KEY = 'im.editor.draft.v1';
