/**
 * Lab state (zustand). Reports from the services arrive at any rate; `ingest`
 * buffers them and commits at most once per animation frame so the main thread
 * never does more than one React update per frame regardless of engine speed.
 */
import { create } from 'zustand';
import {
  DEFAULT_EVOLUTION_CONFIG, type ChallengeSpec, type EvolutionConfig, type GenerationReport, type GenerationStats,
  type Individual, type LineageRecord, type SceneDescription,
} from '@/core';
import type { PerfMode, RunStatus, Throughput } from '../services/LabServices';
import type { ViewportSelection } from '../viewport/types';

export const MAX_LINEAGE = 25_000;
export const MAX_EVENTS = 60;

export interface LabEvent { generation: number; text: string }

export interface LabState {
  challenges: ChallengeSpec[];
  challengeId: string | null;
  config: EvolutionConfig;
  perfMode: PerfMode;
  robust: boolean;
  status: RunStatus;
  statusMessage?: string;
  experimentId: string | null;
  /** All generation stats of the current run. */
  history: GenerationStats[];
  report: GenerationReport | null;
  bestEver: Individual | null;
  lineage: Map<string, LineageRecord>;
  lineageVersion: number;
  /** Individuals we can still show: current population + archive + pinned + best. */
  individuals: Map<string, Individual>;
  pinned: string[];
  featuredId: string | null;
  followBest: boolean;
  selection: ViewportSelection | null;
  throughput: Throughput | null;
  events: LabEvent[];
  /** Stable species → colour-slot assignment (slots 0..7, -1 = folded into "other"). */
  speciesSlots: Map<number, number>;
  /** Scene of the featured viewport (for mapping selections to scene indices). */
  scene: SceneDescription | null;

  setScene(s: SceneDescription | null): void;
  setChallenges(c: ChallengeSpec[]): void;
  setChallengeId(id: string | null): void;
  setConfig(patch: Partial<EvolutionConfig>): void;
  setPerfMode(m: PerfMode): void;
  setRobust(r: boolean): void;
  setStatus(s: RunStatus, message?: string): void;
  setExperimentId(id: string | null): void;
  setThroughput(t: Throughput): void;
  feature(id: string | null): void;
  setFollowBest(f: boolean): void;
  togglePin(id: string): void;
  select(sel: ViewportSelection | null): void;
  /** Commit reports (called by the batching ingester). */
  applyReports(reports: GenerationReport[]): void;
  /** Clear run data (new experiment / reset). Optionally preload history (resume/branch). */
  resetRun(history?: GenerationStats[]): void;
}

export const useLab = create<LabState>((set, get) => ({
  challenges: [],
  challengeId: null,
  config: { ...DEFAULT_EVOLUTION_CONFIG },
  perfMode: 'balanced',
  robust: false,
  status: 'idle',
  experimentId: null,
  history: [],
  report: null,
  bestEver: null,
  lineage: new Map(),
  lineageVersion: 0,
  individuals: new Map(),
  pinned: [],
  featuredId: null,
  followBest: true,
  selection: null,
  throughput: null,
  events: [],
  speciesSlots: new Map(),
  scene: null,

  setScene: (scene) => set({ scene }),
  setChallenges: (challenges) => set({ challenges }),
  setChallengeId: (challengeId) => set({ challengeId }),
  setConfig: (patch) => set({ config: { ...get().config, ...patch } }),
  setPerfMode: (perfMode) => set({ perfMode }),
  setRobust: (robust) => set({ robust }),
  setStatus: (status, statusMessage) => set({ status, statusMessage }),
  setExperimentId: (experimentId) => set({ experimentId }),
  setThroughput: (throughput) => set({ throughput }),
  feature: (featuredId) => set({ featuredId, followBest: false, selection: null }),
  setFollowBest: (followBest) => {
    const s = get();
    set({ followBest, featuredId: followBest ? s.bestEver?.genome.id ?? s.featuredId : s.featuredId });
  },
  togglePin: (id) => {
    const pinned = get().pinned.includes(id) ? get().pinned.filter((p) => p !== id) : [...get().pinned, id];
    set({ pinned });
  },
  select: (selection) => set({ selection }),

  applyReports: (reports) => {
    if (!reports.length) return;
    const s = get();
    const history = s.history.slice();
    const lineage = s.lineage;
    let bestEver = s.bestEver;
    const events = s.events.slice();
    for (const r of reports) {
      if (history.length && history[history.length - 1].generation >= r.stats.generation) {
        // replayed generation (e.g. after resume): drop the stale tail
        while (history.length && history[history.length - 1].generation >= r.stats.generation) history.pop();
      }
      history.push(r.stats);
      for (const b of r.births) lineage.set(b.id, b);
      if (!bestEver || r.best.result.fitness > bestEver.result.fitness) bestEver = r.best;
      for (const e of r.events) events.push({ generation: r.stats.generation, text: e });
    }
    if (lineage.size > MAX_LINEAGE) {
      // evict oldest generations first
      const sorted = [...lineage.values()].sort((a, b) => a.generation - b.generation);
      for (let i = 0; i < lineage.size - MAX_LINEAGE; i++) lineage.delete(sorted[i].id);
    }
    const last = reports[reports.length - 1];
    const individuals = new Map<string, Individual>();
    for (const id of s.pinned) { const keep = s.individuals.get(id); if (keep) individuals.set(id, keep); }
    for (const i of last.archive) individuals.set(i.genome.id, i);
    for (const i of last.population) individuals.set(i.genome.id, i);
    if (bestEver) individuals.set(bestEver.genome.id, bestEver);
    // keep the featured one alive even if it left the population
    if (s.featuredId && !individuals.has(s.featuredId)) { const f = s.individuals.get(s.featuredId); if (f) individuals.set(s.featuredId, f); }
    // species colour slots: keep existing, release dead, assign new in order of appearance
    const alive = new Set(last.population.map((i) => i.species).filter((x): x is number => x !== undefined));
    const slots = new Map([...s.speciesSlots].filter(([sp]) => alive.has(sp)));
    const used = new Set(slots.values());
    for (const sp of alive) {
      if (slots.has(sp)) continue;
      let slot = -1;
      for (let k = 0; k < 8; k++) if (!used.has(k)) { slot = k; break; }
      slots.set(sp, slot); if (slot >= 0) used.add(slot);
    }
    set({
      history, report: last, bestEver, lineage, lineageVersion: s.lineageVersion + 1, individuals,
      events: events.slice(-MAX_EVENTS), speciesSlots: slots,
      featuredId: s.followBest ? bestEver?.genome.id ?? s.featuredId : s.featuredId,
    });
  },

  resetRun: (history = []) => set({
    history, report: null, bestEver: null, lineage: new Map(), lineageVersion: 0, individuals: new Map(), pinned: [],
    featuredId: null, followBest: true, selection: null, events: [], speciesSlots: new Map(),
  }),
}));

/** rAF-batched report ingester. */
export function createReportIngester(apply: (r: GenerationReport[]) => void) {
  let buf: GenerationReport[] = [];
  let scheduled = false;
  const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (cb: () => void) => setTimeout(cb, 16);
  return (r: GenerationReport) => {
    buf.push(r);
    if (scheduled) return;
    scheduled = true;
    raf(() => { scheduled = false; const b = buf; buf = []; apply(b); });
  };
}

export const selectFeatured = (s: LabState): Individual | null => (s.featuredId ? s.individuals.get(s.featuredId) ?? null : null) ?? s.bestEver;
export const selectChallenge = (s: LabState): ChallengeSpec | null => s.challenges.find((c) => c.id === s.challengeId) ?? null;
