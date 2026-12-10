/** Workshop state (zustand): the genome under construction with undo history, selection, tools. */
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import { Rng, type ChallengeSpec, type Genome, type GenomeContext, type JointKind, type PartKind, type Vec2 } from '@/core';
import { buildModule, createEmptyGenome, genomeOps, type ModuleKind } from '@/genome';
import * as H from '../shared/history';
import {
  addPart, alignParts, contextFromSpec, deleteItems, distributeParts, duplicateParts, mirrorParts, type AlignMode, type Endpoint, type WsSel,
} from './ops';

export type WsTool =
  | { t: 'select' }
  | { t: 'pan' }
  | { t: 'part'; kind: PartKind }
  | { t: 'module'; kind: ModuleKind }
  | { t: 'joint'; kind: JointKind };

export interface WsOrigin { kind: 'new' | 'gallery' | 'lab' | 'import' | 'reference' | 'restored'; inventionId?: string; label?: string; experiment?: string }

export interface WorkshopState {
  history: H.History<Genome>;
  spec: ChallengeSpec | null;
  ctx: GenomeContext | null;
  selection: WsSel[];
  tool: WsTool;
  /** First endpoint of a joint being connected. */
  pending: Endpoint | null;
  snapStep: number;
  snapOn: boolean;
  moveAssembly: boolean;
  origin: WsOrigin;
  message: string | null;

  setChallenge(spec: ChallengeSpec | null): void;
  load(g: Genome, origin: WsOrigin): void;
  newDesign(): void;
  commit(fn: (g: Genome) => Genome, coalesce?: string): void;
  beginGesture(): void;
  transient(fn: (g: Genome) => Genome): void;
  endGesture(): void;
  cancelGesture(): void;
  undo(): void;
  redo(): void;
  select(sel: WsSel[], additive?: boolean): void;
  setTool(t: WsTool): void;
  setPending(e: Endpoint | null): void;
  setSnap(p: { snapStep?: number; snapOn?: boolean; moveAssembly?: boolean }): void;
  setMessage(m: string | null): void;
  addPart(kind: PartKind, at: Vec2): string;
  placeModule(kind: ModuleKind, at: Vec2, host?: Endpoint['ref']): boolean;
  deleteSelection(): void;
  duplicateSelection(): void;
  mirrorSelection(): void;
  align(mode: AlignMode): void;
  distribute(axis: 'x' | 'y'): void;
  repair(): boolean;
}

const selectedParts = (s: WsSel[]) => s.filter((x) => x.kind === 'part').map((x) => x.id);

function exists(g: Genome, s: WsSel): boolean {
  const list = s.kind === 'part' ? g.parts : s.kind === 'joint' ? g.joints : s.kind === 'sensor' ? g.sensors : s.kind === 'controller' ? g.controllers : g.gears;
  return list.some((x) => x.id === s.id);
}

export function createWorkshopStore(): UseBoundStore<StoreApi<WorkshopState>> {
  return create<WorkshopState>()((set, get) => {
    const apply = (next: Genome, coalesce?: string) => {
      const h = H.commit(get().history, next, { coalesce });
      set({ history: h, selection: get().selection.filter((s) => exists(h.present, s)) });
    };
    return {
      history: H.createHistory(createEmptyGenome('workshop')),
      spec: null, ctx: null, selection: [], tool: { t: 'select' }, pending: null,
      snapStep: 0.05, snapOn: true, moveAssembly: true, origin: { kind: 'new' }, message: null,

      setChallenge: (spec) => set({ spec, ctx: spec ? contextFromSpec(spec) : null, pending: null }),
      load: (g, origin) => set({ history: H.reset(g), selection: [], pending: null, origin, tool: { t: 'select' } }),
      newDesign: () => set({ history: H.reset({ ...createEmptyGenome(`manual-${Date.now().toString(36)}`), name: 'New invention' }), selection: [], pending: null, origin: { kind: 'new' } }),
      commit: (fn, coalesce) => { const cur = get().history.present; const next = fn(cur); if (next !== cur) apply(next, coalesce); },
      beginGesture: () => set({ history: H.begin(get().history) }),
      transient: (fn) => { const h = get().history; const next = fn(h.present); if (next !== h.present) set({ history: H.transient(h, next) }); },
      endGesture: () => set({ history: H.end(get().history) }),
      cancelGesture: () => set({ history: H.cancel(get().history) }),
      undo: () => { const h = H.undo(get().history); set({ history: h, selection: get().selection.filter((s) => exists(h.present, s)), pending: null }); },
      redo: () => { const h = H.redo(get().history); set({ history: h, selection: get().selection.filter((s) => exists(h.present, s)) }); },
      select: (sel, additive) => {
        if (!additive) { set({ selection: sel }); return; }
        const cur = get().selection;
        const out = [...cur];
        for (const s of sel) {
          const i = out.findIndex((x) => x.kind === s.kind && x.id === s.id);
          if (i >= 0) out.splice(i, 1); else out.push(s);
        }
        set({ selection: out });
      },
      setTool: (tool) => set({ tool, pending: null }),
      setPending: (pending) => set({ pending }),
      setSnap: (p) => set(p),
      setMessage: (message) => set({ message }),
      addPart: (kind, at) => {
        const r = addPart(get().history.present, kind, at);
        apply(r.genome);
        set({ selection: [{ kind: 'part', id: r.id }] });
        return r.id;
      },
      placeModule: (kind, at, host) => {
        const { ctx } = get();
        if (!ctx) { set({ message: 'Choose a challenge first: modules are sized and checked against its build rules.' }); return false; }
        const g = get().history.present;
        const r = buildModule(kind, g, ctx, new Rng((Date.now() >>> 0) ^ g.parts.length), { at, ...(host ? { host } : {}) });
        if (!r) { set({ message: `The ${kind} module cannot be built with this challenge's allowed parts and joints.` }); return false; }
        const next = { ...r.genome, id: g.id, name: g.name, lineage: { ...g.lineage, operator: 'manual' } };
        apply(next);
        set({ selection: r.result.parts.filter((id) => next.parts.some((p) => p.id === id)).map((id) => ({ kind: 'part' as const, id })), message: null });
        return true;
      },
      deleteSelection: () => {
        const sel = get().selection;
        if (!sel.length) return;
        apply(deleteItems(get().history.present, sel));
        set({ selection: [] });
      },
      duplicateSelection: () => {
        const ids = selectedParts(get().selection);
        if (!ids.length) return;
        const r = duplicateParts(get().history.present, ids);
        apply(r.genome);
        set({ selection: r.ids.map((id) => ({ kind: 'part' as const, id })) });
      },
      mirrorSelection: () => { const ids = selectedParts(get().selection); if (ids.length) apply(mirrorParts(get().history.present, ids)); },
      align: (mode) => { const ids = selectedParts(get().selection); if (ids.length > 1) apply(alignParts(get().history.present, ids, mode)); },
      distribute: (axis) => { const ids = selectedParts(get().selection); if (ids.length > 2) apply(distributeParts(get().history.present, ids, axis)); },
      repair: () => {
        const { ctx } = get();
        if (!ctx) return false;
        const g = get().history.present;
        const r = genomeOps.repair(g, ctx, new Rng(0x5eed ^ g.parts.length));
        if (!r) { set({ message: 'Nothing salvageable: the design could not be repaired.' }); return false; }
        apply({ ...r, id: g.id, name: g.name, lineage: g.lineage });
        return true;
      },
    };
  });
}

export const useWorkshop = createWorkshopStore();
