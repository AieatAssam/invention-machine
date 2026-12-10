/**
 * Lab state (zustand). Reports from the services arrive at any rate; `ingest`
 * buffers them and commits at most once per animation frame so the main thread
 * never does more than one React update per frame regardless of engine speed.
 */
import { create } from 'zustand';
import {
  DEFAULT_EVOLUTION_CONFIG, type ChallengeSpec, type EvalResult, type EvolutionConfig, type GenerationReport, type GenerationStats,
  type Genome, type Individual, type LineageRecord, type Replay, type SceneDescription,
} from '@/core';
import type { PerfMode, RunStatus, Throughput } from '../services/LabServices';
import type { ViewportSelection } from '../viewport/types';
import { isDisqualified } from '../format';

export const MAX_LINEAGE = 25_000;
export const MAX_EVENTS = 60;
/** Genomes kept in memory so lineage ancestors can be featured (LRU-ish: oldest insertions evicted). */
export const MAX_GENOME_CACHE = 2_000;
export const MAX_CHAMPIONS = 64;

/** Robust re-check of a champion (all variations) as reported by the services. */
export interface ChampionCheck {
  generation: number;
  /** All-variation re-check (mean in `fitness`, worst in `fitnessWorst`, `score.success` = every variation succeeded). */
  result: EvalResult;
  /** Nominal (variation 0) result, fetched separately when the run itself evaluates robustly. */
  nominal?: EvalResult;
}

/** Robust evaluation is the default whenever a challenge declares more than one variation. */
export function robustDefault(spec: ChallengeSpec | null | undefined): boolean {
  return (spec?.variations?.count ?? 0) > 1;
}
const LOCKED: RunStatus[] = ['running', 'paused', 'starting', 'stopping'];

/** All ancestors (inclusive) of the given ids in a lineage map. */
export function ancestorsOf(lineage: Map<string, LineageRecord>, ids: Iterable<string>, limit = 20_000): Set<string> {
  const out = new Set<string>();
  const stack = [...ids];
  while (stack.length && out.size < limit) {
    const id = stack.pop()!;
    if (out.has(id)) continue;
    out.add(id);
    const r = lineage.get(id);
    if (r) for (const p of r.parents) if (!out.has(p)) stack.push(p);
  }
  return out;
}

export interface LabEvent { generation: number; text: string }

/** A decoded, validated replay recording opened from a file. */
export interface OpenedReplay { replay: Replay; name: string }

export interface LabState {
  challenges: ChallengeSpec[];
  challengeId: string | null;
  config: EvolutionConfig;
  perfMode: PerfMode;
  robust: boolean;
  /** Robust setting the user chose explicitly, per challenge id (otherwise `robustDefault`). */
  robustChoice: Record<string, boolean>;
  /** Whether the run shown now was evaluated robustly (all variations); null before any run. */
  runRobust: boolean | null;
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
  /** Recent genomes by id (population members, archive, best) — lets the lineage view feature ancestors. */
  genomeCache: Map<string, Genome>;
  /** Robust champion re-checks by genome id (worst case vs nominal). */
  champions: Map<string, ChampionCheck>;
  addChampion(genomeId: string, c: ChampionCheck): void;
  /** Feature an individual that is not in the current population (e.g. a re-evaluated lineage ancestor). */
  featureIndividual(ind: Individual): void;
  /** A replay file (.imrp) opened for viewing; shown in the featured viewport instead of the featured candidate. */
  openedReplay: OpenedReplay | null;
  openReplay(r: OpenedReplay | null): void;
  /**
   * Candidates of the first generation that finished before its report (best first), so the grid and the
   * viewport show results within seconds of Start (review M5). Emptied by the first report.
   */
  early: Individual[];
  /** True while `bestEver` comes from `early` (replaced by the engine's best at the first report). */
  bestFromEarly: boolean;
  /** Streamed results (completion order); ignored once the run has a report. */
  applyCandidates(list: { genome: Genome; result: EvalResult }[]): void;
  /** Evaluations that failed for infrastructure reasons (wall-clock safety limit) in this run. */
  infra: { count: number; message: string } | null;
  addInfra(message: string): void;
  dismissInfra(): void;

  setScene(s: SceneDescription | null): void;
  setChallenges(c: ChallengeSpec[]): void;
  setChallengeId(id: string | null): void;
  setConfig(patch: Partial<EvolutionConfig>): void;
  setPerfMode(m: PerfMode): void;
  setRobust(r: boolean): void;
  /** User toggled robust evaluation for the selected challenge (remembered per challenge). */
  setRobustChoice(r: boolean): void;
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
  robustChoice: {},
  runRobust: null,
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
  genomeCache: new Map(),
  champions: new Map(),
  openedReplay: null,
  openReplay: (openedReplay) => set({ openedReplay }),
  early: [],
  bestFromEarly: false,
  applyCandidates: (list) => {
    const s = get();
    if (s.report || !list.length) return;
    const seen = new Set(s.early.map((i) => i.genome.id));
    const add = list.filter((c) => !seen.has(c.genome.id)).map((c): Individual => ({ genome: c.genome, result: c.result, score: c.result.fitness }));
    if (!add.length) return;
    const early = [...s.early, ...add].sort((a, b) => b.result.fitness - a.result.fitness);
    const individuals = new Map(s.individuals);
    for (const i of add) individuals.set(i.genome.id, i);
    const top = early[0];
    const better = top.result.valid && !isDisqualified(top.result.fitness) && (!s.bestEver || s.bestFromEarly || top.result.fitness > s.bestEver.result.fitness);
    const bestEver = better ? top : s.bestEver;
    set({
      early, individuals, bestEver, bestFromEarly: better ? true : s.bestFromEarly,
      featuredId: s.followBest && better ? top.genome.id : s.featuredId,
    });
  },
  infra: null,
  addInfra: (message) => { const c = get().infra; set({ infra: { count: (c?.count ?? 0) + 1, message } }); },
  dismissInfra: () => set({ infra: null }),

  setScene: (scene) => set({ scene }),
  setChallenges: (challenges) => {
    const s = get();
    const spec = challenges.find((c) => c.id === s.challengeId);
    // apply the per-challenge default once the spec is known, unless a run owns the setting
    if (spec && !LOCKED.includes(s.status) && !s.history.length) set({ challenges, robust: s.robustChoice[spec.id] ?? robustDefault(spec) });
    else set({ challenges });
  },
  setChallengeId: (challengeId) => {
    const s = get();
    if (challengeId === s.challengeId || LOCKED.includes(s.status)) { set({ challengeId }); return; }
    const spec = s.challenges.find((c) => c.id === challengeId);
    set({ challengeId, robust: challengeId ? s.robustChoice[challengeId] ?? robustDefault(spec) : s.robust });
  },
  setConfig: (patch) => set({ config: { ...get().config, ...patch } }),
  setPerfMode: (perfMode) => set({ perfMode }),
  setRobust: (robust) => set({ robust }),
  setRobustChoice: (robust) => {
    const id = get().challengeId;
    set({ robust, robustChoice: id ? { ...get().robustChoice, [id]: robust } : get().robustChoice });
  },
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
  addChampion: (genomeId, c) => {
    const champions = new Map(get().champions);
    champions.delete(genomeId);
    champions.set(genomeId, c);
    while (champions.size > MAX_CHAMPIONS) champions.delete(champions.keys().next().value as string);
    set({ champions });
  },
  featureIndividual: (ind) => {
    const individuals = new Map(get().individuals);
    if (!individuals.has(ind.genome.id)) individuals.set(ind.genome.id, ind);
    set({ individuals, featuredId: ind.genome.id, followBest: false, selection: null });
  },

  applyReports: (reports) => {
    if (!reports.length) return;
    const s = get();
    const history = s.history.slice();
    const lineage = s.lineage;
    // a best taken from streamed first results is provisional: the engine's report decides
    let bestEver = s.bestFromEarly ? null : s.bestEver;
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
      // evict oldest generations first, but never the ancestry of the best / featured / pinned candidates
      const keep = ancestorsOf(lineage, [bestEver?.genome.id, s.featuredId, ...s.pinned].filter((x): x is string => !!x));
      const sorted = [...lineage.values()].filter((r) => !keep.has(r.id)).sort((a, b) => a.generation - b.generation);
      const excess = lineage.size - MAX_LINEAGE;
      for (let i = 0; i < Math.min(excess, sorted.length); i++) lineage.delete(sorted[i].id);
    }
    // genome cache: newest last; evict oldest insertions past the cap
    const genomeCache = s.genomeCache;
    for (const r of reports) for (const i of r.population) { genomeCache.delete(i.genome.id); genomeCache.set(i.genome.id, i.genome); }
    if (bestEver) genomeCache.set(bestEver.genome.id, bestEver.genome);
    if (genomeCache.size > MAX_GENOME_CACHE) {
      const protect = new Set([bestEver?.genome.id, s.featuredId, ...s.pinned]);
      for (const id of genomeCache.keys()) {
        if (genomeCache.size <= MAX_GENOME_CACHE) break;
        if (!protect.has(id)) genomeCache.delete(id);
      }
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
      history, report: last, bestEver, early: [], bestFromEarly: false, lineage, lineageVersion: s.lineageVersion + 1, individuals,
      events: events.slice(-MAX_EVENTS), speciesSlots: slots,
      featuredId: s.followBest ? bestEver?.genome.id ?? s.featuredId : s.featuredId,
    });
  },

  resetRun: (history = []) => set({
    history, report: null, bestEver: null, lineage: new Map(), lineageVersion: 0, individuals: new Map(), pinned: [],
    featuredId: null, followBest: true, selection: null, events: [], speciesSlots: new Map(),
    genomeCache: new Map(), champions: new Map(), early: [], bestFromEarly: false, infra: null,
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

export const selectFeatured = (s: LabState): Individual | null => (s.featuredId ? s.individuals.get(s.featuredId) : undefined) ?? s.bestEver;
export const selectChallenge = (s: LabState): ChallengeSpec | null => s.challenges.find((c) => c.id === s.challengeId) ?? null;
