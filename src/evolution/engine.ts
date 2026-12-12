/**
 * The evolution engine: one skeleton (breed → batch-evaluate → survive →
 * bookkeeping) shared by every algorithm, with algorithm-specific breeding
 * and survival. All state is plain JSON so checkpoints restore bit-exactly.
 */
import { BEHAVIOR_DIMS, DISQUALIFIED_FITNESS, Rng, hashString } from '../core';
import type {
  EngineState, EvalResult, EvaluationHints, Evaluator, EvolutionConfig, EvolutionEngine, GenerationReport, GenerationStats,
  Genome, GenomeContext, GenomeOps, Individual, LineageRecord, RngState,
} from '../core';
import { normalizeConfig } from './config';
import { crowdedTournament, rouletteSelect, tournamentSelect } from './util/selection';
import { crowdingDistance, hypervolume2D, nonDominatedSort } from './util/pareto';
import { noveltyScores } from './util/novelty';
import { MapElitesArchive } from './util/mapElites';
import { speciate } from './util/speciation';
import { behavioralDiversity, genotypicDiversity } from './util/diversity';
import { mean, median, std } from './util/stats';

// ───────────────────────────── internal state ─────────────────────────────

/** Score given to unusable (invalid / disqualified) individuals: finite so it survives JSON. */
export const UNUSABLE_SCORE = -1e12;
/** Finite stand-in for an infinite crowding distance (JSON-safe). */
export const CROWDING_INF = Number.MAX_VALUE;

const HYPER_GENERATIONS = 3;
/** Per-generation decay of operator / crossover credit (≈ 5-generation memory). */
const CREDIT_DECAY = 0.8;
/** Pseudo-count of the shrinkage prior in credit estimates. */
const CREDIT_PRIOR_N = 2;
const HYPER_FACTOR = 2.5;
const IMMIGRANT_FRACTION = 0.25;
/** Bounds of the GA's adaptive random-immigrant rate. */
const IMMIGRANT_BASE = 0.1;
const IMMIGRANT_MIN = 0.02;
const IMMIGRANT_MAX = 0.4;
const YOUNG_SPECIES_AGE = 5;
const YOUNG_SPECIES_BOOST = 1.5;

interface SpeciesRec { id: number; rep: Genome; born: number; best: number; lastImproved: number; size: number }

export interface EngineInternal {
  internalVersion: 1;
  initialized: boolean;
  idCounter: number;
  /** Current (adaptive) base mutation strength. */
  strength: number;
  stagnation: number;
  /** Remaining generations of hyper-mutation after a stagnation recovery. */
  hyperGens: number;
  immigrantsPending: boolean;
  recoveries: number;
  /** Best-ever fitness at the last progress (`minImprovement` reference; absent in pre-2026-12-12 checkpoints). */
  progressRef?: number;
  /** Injected genomes waiting for a slot. */
  pending: Genome[];
  /**
   * Adaptive operator selection (probability matching). `uses`/`wins` are
   * lifetime totals; `du`/`dw` are exponentially decayed counts (recent
   * evidence) from which `q` is estimated with shrinkage toward the pooled rate.
   */
  aos: { arms: string[]; q: number[]; uses: number[]; wins: number[]; du?: number[]; dw?: number[] } | null;
  /** Decayed success counts of crossover children vs mutation-only children (adaptive crossover gate). */
  xo?: { xu: number; xw: number; mu: number; mw: number };
  ga?: {
    species: SpeciesRec[]; nextSpeciesId: number; threshold: number; migrations: number;
    /**
     * Adaptive random-immigrant credit (decayed counts): how often fresh random
     * genomes (iu/iw) vs. bred offspring (vu/vw) earned a place among the elites.
     */
    imm?: { iu: number; iw: number; vu: number; vw: number };
  };
  es?: { sigma: Record<string, number>; factor: number; successRate: number };
  novelty?: { archive: { id: string; behavior: number[]; fitness: number; generation: number }[]; threshold: number | null; stale: number; added: number };
  mapElites?: { fitnessOffset: number | null; qdScore: number; coverage: number; filled: number; improved: number };
  nsga2?: { objectives: string[]; hypervolume: number; frontSize: number };
}

/** One offspring under construction (transient, never stored). */
interface Birth {
  genome: Genome;
  parents: string[];
  parentFitness: number;
  operator: string;
  arm: number;
  /** Produced by recombination (then mutated). */
  crossed?: boolean;
  island?: number;
  sigma?: number;
}

type Transient = { carry: Individual[] };

// ───────────────────────────── helpers ─────────────────────────────

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const jsonClone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export function isUsable(r: EvalResult): boolean {
  return !!r && r.valid === true && !r.score?.disqualified && Number.isFinite(r.fitness);
}
export function usableInd(i: Individual): boolean { return isUsable(i.result); }

/** Fitness used for ranking: unusable results rank below every usable one. */
function rankFitness(i: Individual): number { return usableInd(i) ? i.result.fitness : UNUSABLE_SCORE; }

/** Best-first ordering by usability, then fitness, then score (stable). */
function byFitness(a: Individual, b: Individual): number {
  return rankFitness(b) - rankFitness(a) || b.score - a.score;
}

/** Fitness values closer than this are a tie for `tieBreak`. */
export const TIE_EPS = 1e-9;
/** Relative margin by which energy / mass must be lower to win a tie. */
export const TIE_MARGIN = 0.02;

/**
 * Tie-break between two usable individuals of equal fitness (negative: `a` is better): higher worst-case
 * fitness over variations, then energy used lower by ≥ TIE_MARGIN, then mass lower by ≥ TIE_MARGIN; 0 if none
 * decides. Only these physically meaningful, challenge-independent secondary measures; fitness itself is the
 * challenge's and is never changed.
 */
export function tieCompare(a: Individual, b: Individual): number {
  const ra = a.result, rb = b.result;
  const wa = Number.isFinite(ra.fitnessWorst) ? ra.fitnessWorst : ra.fitness;
  const wb = Number.isFinite(rb.fitnessWorst) ? rb.fitnessWorst : rb.fitness;
  if (Math.abs(wb - wa) > 1e-6) return wb - wa;
  const lower = (x: number, y: number) => (x < y * (1 - TIE_MARGIN) ? -1 : y < x * (1 - TIE_MARGIN) ? 1 : 0);
  const e = lower(finite(ra.physical?.energyUsed), finite(rb.physical?.energyUsed));
  if (e) return e;
  return lower(finite(ra.physical?.mass), finite(rb.physical?.mass));
}

/**
 * Whether a tie between two individuals may be decided by `tieCompare`: both usable AND both successful.
 * Before the first success a fitness plateau usually means "nothing happens yet" (e.g. the block is not moved);
 * preferring lower energy / mass there pushes the population toward inert designs and, because every won tie is a
 * new champion, it kept postponing stagnation recovery (measured on handling-stack, docs/EVOLUTION.md §G).
 */
export function tieEligible(a: Individual, b: Individual): boolean {
  return usableInd(a) && usableInd(b) && !!a.result.score?.success && !!b.result.score?.success;
}

/** `byFitness` with ties (|Δfitness| ≤ TIE_EPS between successful individuals) decided by `tieCompare`. */
function byFitnessTie(a: Individual, b: Individual): number {
  const d = rankFitness(b) - rankFitness(a);
  if (Math.abs(d) > TIE_EPS || !tieEligible(a, b)) return d || b.score - a.score;
  return tieCompare(a, b) || b.score - a.score;
}

function abortError(): Error {
  const E = (globalThis as { DOMException?: typeof DOMException }).DOMException;
  if (E) return new E('Evolution aborted', 'AbortError');
  const e = new Error('Evolution aborted'); e.name = 'AbortError'; return e;
}
function throwIfAborted(signal?: AbortSignal): void { if (signal?.aborted) throw abortError(); }

function finite(v: unknown, d = 0): number { return typeof v === 'number' && Number.isFinite(v) ? v : d; }

/** Defensive, JSON-safe copy of an evaluator result (drops replays, fixes NaNs, pins the behaviour length). */
function sanitizeResult(r: EvalResult, genomeId: string): EvalResult {
  const score = r.score ?? ({} as EvalResult['score']);
  const normalized: Record<string, number> = {};
  for (const k of Object.keys(score.normalized ?? {}).sort()) normalized[k] = finite(score.normalized[k]);
  const behavior: number[] = [];
  for (let i = 0; i < BEHAVIOR_DIMS; i++) behavior.push(clamp(finite(r.behavior?.[i]), 0, 1));
  const fitOk = Number.isFinite(r.fitness);
  const out: EvalResult = {
    ...r,
    genomeId: r.genomeId ?? genomeId,
    valid: !!r.valid && fitOk,
    integrity: Array.isArray(r.integrity) ? [...r.integrity] : [],
    fitness: fitOk ? r.fitness : DISQUALIFIED_FITNESS,
    fitnessWorst: Number.isFinite(r.fitnessWorst) ? r.fitnessWorst : (fitOk ? r.fitness : DISQUALIFIED_FITNESS),
    score: { ...score, fitness: finite(score.fitness, fitOk ? r.fitness : DISQUALIFIED_FITNESS), normalized, disqualified: score.disqualified ?? null, success: !!score.success },
    behavior,
  };
  delete out.replay;
  return out;
}

/**
 * Operator label of a genome produced by the composite `ops.mutate`: the
 * genome module stamps the concrete operators it applied (e.g.
 * `mutate:addPart+perturbPose`); keep that so lineage and credit stay
 * attributable. Falls back to plain `mutate`.
 */
function composedOperator(child: Genome, parent: Genome): string {
  const op = child?.lineage?.operator;
  // only trust a label the genome module stamped for THIS mutation (not one inherited from the parent)
  const fresh = Array.isArray(child?.lineage?.parents) && child.lineage.parents.length === 1 && child.lineage.parents[0] === parent.id && child.id !== parent.id;
  return fresh && typeof op === 'string' && op.startsWith('mutate') ? op : 'mutate';
}

/**
 * Rng.getState() may report a word as a signed int32 (xor result) while a
 * restored Rng reports the same bits unsigned; canonicalise so checkpoints of
 * equal states serialise identically.
 */
function canonicalRngState(r: RngState): RngState {
  return { a: r.a >>> 0, b: r.b >>> 0, c: r.c >>> 0, d: r.d >>> 0 };
}

function structuralHash(g: Genome): number {
  return hashString(JSON.stringify([g.parts, g.joints, g.gears, g.sensors, g.controllers]));
}

// ───────────────────────────── engine ─────────────────────────────

export class Engine implements EvolutionEngine {
  readonly config: EvolutionConfig;
  private rng: Rng;
  private generation = 0;
  private evaluations = 0;
  private population: Individual[] = [];
  private archive: Individual[] = [];
  private bestEver: Individual | null = null;
  private history: GenerationStats[] = [];
  private internal: EngineInternal;
  private inflight: EngineState | null = null;
  private transient: Transient = { carry: [] };
  private readonly operatorNames: string[];
  /** Best-first ordering (with `tieBreak`: equal fitness decided by tieCompare). */
  private readonly cmp: (a: Individual, b: Individual) => number;

  constructor(config: EvolutionConfig, private readonly ops: GenomeOps, private readonly ctx: GenomeContext, private readonly evaluator: Evaluator, restore?: EngineState) {
    this.config = normalizeConfig(config);
    this.cmp = this.config.tieBreak ? byFitnessTie : byFitness;
    let names: string[] = [];
    try { names = typeof ops.mutationOperators === 'function' ? ops.mutationOperators() : []; } catch { names = []; }
    this.operatorNames = [...new Set(names.filter((n) => typeof n === 'string' && n.length > 0))];
    if (restore) {
      if (restore.engineFormatVersion !== 1) throw new Error(`Unsupported engine state version ${String(restore.engineFormatVersion)}`);
      const s = jsonClone(restore);
      this.rng = new Rng(s.rng);
      this.generation = s.generation;
      this.evaluations = s.evaluations;
      this.population = s.population;
      this.archive = s.archive;
      this.bestEver = s.bestEver;
      this.history = s.history;
      this.internal = this.upgradeInternal(s.internal, s.population.length > 0);
    } else {
      this.rng = new Rng(this.config.seed);
      this.internal = this.freshInternal();
    }
  }

  private freshInternal(): EngineInternal {
    const arms = this.operatorNames.length ? ['mutate', ...this.operatorNames.filter((n) => n !== 'mutate')] : [];
    return {
      internalVersion: 1, initialized: false, idCounter: 0, strength: this.config.mutationStrength,
      stagnation: 0, hyperGens: 0, immigrantsPending: false, recoveries: 0, pending: [],
      aos: arms.length > 1 ? { arms, q: arms.map(() => 0.5), uses: arms.map(() => 0), wins: arms.map(() => 0) } : null,
    };
  }

  private upgradeInternal(raw: unknown, hasPopulation: boolean): EngineInternal {
    const base = this.freshInternal();
    if (!raw || typeof raw !== 'object') return { ...base, initialized: hasPopulation };
    const r = raw as Partial<EngineInternal>;
    const merged: EngineInternal = { ...base, ...r, internalVersion: 1, initialized: r.initialized ?? hasPopulation };
    // Re-align operator credit if the genome module's operator list changed.
    if (base.aos && (!merged.aos || merged.aos.arms.join('|') !== base.aos.arms.join('|'))) merged.aos = base.aos;
    if (!base.aos) merged.aos = null;
    return merged;
  }

  // ───────────── public API ─────────────

  getState(): EngineState {
    if (this.inflight) return jsonClone(this.inflight);
    return jsonClone(this.snapshot());
  }

  inject(genomes: Genome[]): void {
    for (const g of genomes) {
      if (!g || typeof g !== 'object') continue;
      this.internal.pending.push(jsonClone(g));
      // keep the rollback/checkpoint snapshot of an in-flight generation consistent with the queue
      if (this.inflight) (this.inflight.internal as EngineInternal).pending.push(jsonClone(g));
    }
  }

  async init(seeds: Genome[] = [], signal?: AbortSignal): Promise<GenerationReport> {
    if (this.internal.initialized) throw new Error('Engine already initialised (restored or init() called twice)');
    return this.transaction(signal, async () => {
      const n = this.initialSize();
      const births: Birth[] = [];
      const seen = new Set<number>();
      const queue = [...this.internal.pending.splice(0), ...seeds];
      for (const s of queue) {
        if (births.length >= n) { this.internal.pending.push(s); continue; }
        const g = this.safeRepair(jsonClone(s));
        if (!g) continue;
        const h = structuralHash(g);
        if (seen.has(h)) continue;
        seen.add(h);
        births.push(this.mkBirth(g, [s.id].filter(Boolean), DISQUALIFIED_FITNESS, 'seed', -1, 0));
      }
      while (births.length < n) {
        const b = this.randomBirth('random', 0, seen);
        births.push(b);
      }
      if (this.config.algorithm === 'ga' && this.config.islands > 1) births.forEach((b, i) => { b.island = i % this.config.islands; });
      const results = await this.evaluateBatch(births, signal, this.evaluationHints(true));
      this.internal.initialized = true;
      return this.finish(births, results, [], true);
    });
  }

  async step(signal?: AbortSignal): Promise<GenerationReport> {
    if (!this.internal.initialized) return this.init(undefined, signal);
    return this.transaction(signal, async () => {
      const events: string[] = [];
      const births = this.breedGeneration();
      const results = await this.evaluateBatch(births, signal, this.evaluationHints(false));
      this.generation++;
      return this.finish(births, results, events, false);
    });
  }

  // ───────────── transaction / evaluation ─────────────

  private snapshot(): EngineState {
    return {
      engineFormatVersion: 1, config: this.config, rng: canonicalRngState(this.rng.getState()), generation: this.generation,
      evaluations: this.evaluations, population: this.population, archive: this.archive, bestEver: this.bestEver,
      history: this.history, internal: this.internal,
    };
  }

  private async transaction(signal: AbortSignal | undefined, body: () => Promise<GenerationReport>): Promise<GenerationReport> {
    if (this.inflight) throw new Error('A generation is already in progress');
    throwIfAborted(signal);
    const before = jsonClone(this.snapshot());
    this.inflight = before;
    try {
      const report = await body();
      this.inflight = null;
      return report;
    } catch (e) {
      // Roll back everything the attempt touched so the engine is exactly as before.
      const s = jsonClone(this.inflight ?? before);
      this.rng = new Rng(s.rng);
      this.generation = s.generation; this.evaluations = s.evaluations; this.population = s.population;
      this.archive = s.archive; this.bestEver = s.bestEver; this.history = s.history;
      this.internal = s.internal as EngineInternal;
      this.transient = { carry: [] };
      this.inflight = null;
      if (signal?.aborted || (e as Error)?.name === 'AbortError') throw abortError();
      throw e;
    }
  }

  /**
   * Hints for a staged robust evaluator (src/runtime/staged.ts; ignored by every other evaluator): only
   * fitness-driven algorithms with elitist survival (GA, ES) pass them. The gate is the fitness of the
   * E-th best usable individual (E = elites / μ): a child below it cannot enter the elite, so its exact robust
   * score does not change selection much. For the first population there is no gate: the E best by nominal
   * fitness are evaluated fully.
   */
  private evaluationHints(isInit: boolean): EvaluationHints | undefined {
    const algo = this.config.algorithm;
    if (algo !== 'ga' && algo !== 'es') return undefined;
    const E = Math.max(1, this.config.elitism);
    if (isInit) return { fullEvaluationTopK: E };
    const fits = this.population.filter(usableInd).map((p) => p.result.fitness).sort((a, b) => b - a);
    if (!fits.length) return { fullEvaluationTopK: E };
    return { fullEvaluationGate: fits[Math.min(E, fits.length) - 1], fullEvaluationTopK: 1 };
  }

  private async evaluateBatch(births: Birth[], signal?: AbortSignal, hints?: EvaluationHints): Promise<EvalResult[]> {
    throwIfAborted(signal);
    if (births.length === 0) return [];
    const genomes = births.map((b) => b.genome);
    const res = await (hints ? this.evaluator.evaluate(genomes, signal, hints) : this.evaluator.evaluate(genomes, signal));
    throwIfAborted(signal);
    if (!Array.isArray(res) || res.length !== genomes.length) throw new Error(`Evaluator returned ${Array.isArray(res) ? res.length : 'no'} results for ${genomes.length} genomes`);
    this.evaluations += genomes.length;
    return res.map((r, i) => sanitizeResult(r, genomes[i].id));
  }

  // ───────────── genome construction ─────────────

  private newId(): string {
    return `g${this.config.seed.toString(36)}-${(this.internal.idCounter++).toString(36)}`;
  }

  private stamp(g: Genome, parents: string[], operator: string, generation: number): Genome {
    const lineage = { ...(g.lineage ?? {}), parents, generation, operator };
    return { ...g, id: this.newId(), lineage };
  }

  private mkBirth(g: Genome, parents: string[], parentFitness: number, operator: string, arm: number, generation: number): Birth {
    return { genome: this.stamp(g, parents, operator, generation), parents, parentFitness, operator, arm };
  }

  private safeRepair(g: Genome): Genome | null {
    try {
      const issues = this.ops.validate(g, this.ctx);
      if (issues.every((i) => i.severity !== 'error')) return g;
      return this.ops.repair(g, this.ctx, this.rng);
    } catch { return null; }
  }

  private randomBirth(operator: string, generation: number, seen: Set<number>): Birth {
    let g = this.ops.random(this.ctx, this.rng);
    for (let t = 0; t < 3 && seen.has(structuralHash(g)); t++) g = this.ops.random(this.ctx, this.rng);
    seen.add(structuralHash(g));
    return this.mkBirth(g, [], DISQUALIFIED_FITNESS, operator, -1, generation);
  }

  /** Effective mutation strength for this generation (adaptive base × hyper-mutation burst). */
  private currentStrength(): number {
    const base = this.config.adaptiveMutation ? this.internal.strength : this.config.mutationStrength;
    return clamp(base * (this.internal.hyperGens > 0 ? HYPER_FACTOR : 1), 0.005, 1);
  }

  /**
   * Effective crossover probability. With adaptive variation on, the
   * configured rate is scaled down by how much worse recombined children
   * fare than mutation-only children recently (success = beating the best
   * parent): crossover is used where it helps and throttled (never below
   * 10 % of the configured rate) where it mostly breaks working designs.
   */
  private crossoverProbability(): number {
    const rate = this.config.crossoverRate;
    const xo = this.internal.xo;
    // Only for fitness-driven selection: novelty search and MAP-Elites value
    // recombination for the new behaviours it produces, not for fitness gains.
    const algo = this.config.algorithm;
    if (!this.config.adaptiveMutation || !xo || rate <= 0 || algo === 'novelty' || algo === 'map-elites') return rate;
    const pooled = (xo.xw + xo.mw + 0.2 * CREDIT_PRIOR_N) / (xo.xu + xo.mu + CREDIT_PRIOR_N);
    const qx = (xo.xw + pooled * CREDIT_PRIOR_N) / (xo.xu + CREDIT_PRIOR_N);
    const qm = (xo.mw + pooled * CREDIT_PRIOR_N) / (xo.mu + CREDIT_PRIOR_N);
    return rate * clamp(qm > 0 ? qx / qm : 1, 0.1, 1);
  }

  /** Mutate with adaptive operator selection when enabled. */
  private mutateOnce(g: Genome, strength: number): { genome: Genome; op: string; arm: number } {
    const aos = this.config.adaptiveMutation ? this.internal.aos : null;
    if (aos) {
      const K = aos.arms.length;
      const pmin = Math.min(0.05, 0.5 / K);
      let qs = 0; for (const q of aos.q) qs += q;
      const w = aos.q.map((q) => pmin + (1 - K * pmin) * (qs > 0 ? q / qs : 1 / K));
      const arm = rouletteSelect(w, this.rng);
      const name = aos.arms[arm];
      if (name !== 'mutate') {
        const out = this.ops.applyOperator(name, g, this.ctx, this.rng, strength);
        if (out) return { genome: out, op: `mutate:${name}`, arm };
      }
      const m = this.ops.mutate(g, this.ctx, this.rng, strength);
      return { genome: m, op: composedOperator(m, g), arm: aos.arms.indexOf('mutate') };
    }
    const m = this.ops.mutate(g, this.ctx, this.rng, strength);
    return { genome: m, op: composedOperator(m, g), arm: -1 };
  }

  /**
   * Produce one offspring from 1–2 parents with duplicate suppression:
   * children identical to a parent or to anything already in the population
   * / this batch are re-mutated harder, finally replaced by a random genome.
   */
  private makeChild(p1: Individual, p2: Individual | null, strength: number, seen: Set<number>): Birth {
    const gen = this.generation + 1;
    let s = strength;
    for (let attempt = 0; attempt < 4; attempt++) {
      let base = p1.genome;
      let prefix = '';
      if (p2) { base = this.ops.crossover(p1.genome, p2.genome, this.ctx, this.rng); prefix = 'crossover+'; }
      const m = this.mutateOnce(base, s);
      const h = structuralHash(m.genome);
      const dupParent = this.ops.distance(m.genome, p1.genome) === 0 || (p2 !== null && this.ops.distance(m.genome, p2.genome) === 0);
      if (!seen.has(h) && !dupParent) {
        seen.add(h);
        const parents = p2 ? [p1.genome.id, p2.genome.id] : [p1.genome.id];
        const pf = Math.max(rankFitness(p1), p2 ? rankFitness(p2) : -Infinity);
        const b = this.mkBirth(m.genome, parents, pf, prefix + m.op, m.arm, gen);
        if (p2) b.crossed = true;
        return b;
      }
      s = Math.min(1, s * 1.6 + 0.05);
    }
    const b = this.randomBirth('random:dedup', gen, seen);
    return b;
  }

  private populationHashes(): Set<number> {
    const seen = new Set<number>();
    for (const i of this.population) seen.add(structuralHash(i.genome));
    for (const i of this.archive) seen.add(structuralHash(i.genome));
    return seen;
  }

  // ───────────── breeding (dispatch) ─────────────

  private initialSize(): number { return this.config.populationSize; }

  private breedGeneration(): Birth[] {
    const seen = this.populationHashes();
    this.transient = { carry: [] };
    const strength = this.currentStrength();
    let births: Birth[];
    switch (this.config.algorithm) {
      case 'ga': births = this.breedGA(strength, seen); break;
      case 'es': births = this.breedES(strength, seen); break;
      case 'novelty': births = this.breedNovelty(strength, seen); break;
      case 'map-elites': births = this.breedMapElites(strength, seen); break;
      case 'nsga2': births = this.breedNSGA2(strength, seen); break;
      case 'random': default: {
        births = [];
        for (let i = 0; i < this.config.populationSize; i++) births.push(this.randomBirth('random', this.generation + 1, seen));
      }
    }
    const gen = this.generation + 1;
    // Replace trailing offspring slots with injected genomes, then random immigrants.
    let slot = births.length - 1;
    const maxInject = Math.max(1, Math.ceil(births.length / 2));
    let injected = 0;
    while (this.internal.pending.length && injected < maxInject && slot >= 0) {
      const src = this.internal.pending.shift() as Genome;
      const g = this.safeRepair(jsonClone(src));
      if (!g) continue;
      const island = births[slot].island;
      births[slot] = this.mkBirth(g, src.id ? [src.id] : [], DISQUALIFIED_FITNESS, 'inject', -1, gen);
      births[slot].island = island;
      slot--; injected++;
    }
    if (this.internal.immigrantsPending && this.config.algorithm !== 'random') {
      const k = Math.max(1, Math.round(births.length * IMMIGRANT_FRACTION));
      for (let i = 0; i < k && slot >= 0; i++, slot--) {
        const island = births[slot].island;
        births[slot] = this.randomBirth('immigrant', gen, seen);
        births[slot].island = island;
      }
      this.internal.immigrantsPending = false;
    }
    if (this.internal.hyperGens > 0) this.internal.hyperGens--;
    return births;
  }

  private islandOf(i: Individual): number { return this.config.islands > 1 ? (i.island ?? 0) : 0; }

  private islandSizes(): number[] {
    const I = this.config.algorithm === 'ga' ? this.config.islands : 1;
    const N = this.config.populationSize;
    return Array.from({ length: I }, (_, i) => Math.floor(N / I) + (i < N % I ? 1 : 0));
  }

  private breedGA(strength: number, seen: Set<number>): Birth[] {
    const cfg = this.config;
    const sizes = this.islandSizes();
    const births: Birth[] = [];
    const carry: Individual[] = [];
    for (let isl = 0; isl < sizes.length; isl++) {
      let members = this.population.filter((p) => this.islandOf(p) === isl);
      if (members.length === 0) members = this.population; // degenerate island: borrow from everyone
      const size = sizes[isl];
      const sorted = [...members].sort(this.cmp);
      const anyUsable = sorted.some(usableInd);
      const eligible = anyUsable ? sorted.filter(usableInd) : sorted;
      const eCount = cfg.elitism <= 0 ? 0 : Math.min(size - 1, eligible.length, Math.max(1, Math.round((cfg.elitism * size) / cfg.populationSize)));
      const elites = eligible.slice(0, eCount);
      if (cfg.speciation) {
        // Species champions (species with ≥3 members) survive too, up to a third of the island.
        const champs = new Map<number, Individual>();
        const counts = new Map<number, number>();
        for (const m of eligible) counts.set(m.species ?? -1, (counts.get(m.species ?? -1) ?? 0) + 1);
        for (const m of eligible) if (m.species !== undefined && !champs.has(m.species) && (counts.get(m.species) ?? 0) >= 3) champs.set(m.species, m);
        for (const c of champs.values()) {
          if (elites.length >= Math.max(eCount, Math.floor(size / 3))) break;
          if (!elites.includes(c)) elites.push(c);
        }
      }
      for (const e of elites) carry.push(sizes.length > 1 ? { ...e, island: isl } : e);
      const scores = members.map((m) => m.score);
      const bySpecies = new Map<number, number[]>();
      if (cfg.speciation) members.forEach((m, i) => { const s = m.species ?? -1; const a = bySpecies.get(s) ?? []; a.push(i); bySpecies.set(s, a); });
      const immRate = this.immigrantRate();
      for (let k = elites.length; k < size; k++) {
        if (immRate > 0 && this.rng.next() < immRate) {
          const imm = this.randomBirth('immigrant', this.generation + 1, seen);
          if (sizes.length > 1) imm.island = isl;
          births.push(imm);
          continue;
        }
        const a = tournamentSelect(scores, cfg.tournamentSize, this.rng);
        let partner: Individual | null = null;
        if (members.length > 1 && this.rng.next() < this.crossoverProbability()) {
          let cands: number[] | undefined;
          if (cfg.speciation) {
            const same = bySpecies.get(members[a].species ?? -1);
            if (same && same.length > 1 && this.rng.next() < 0.8) cands = same;
          }
          let b = tournamentSelect(scores, cfg.tournamentSize, this.rng, cands);
          if (b === a) b = tournamentSelect(scores, cfg.tournamentSize, this.rng, cands);
          if (cfg.adaptiveMutation && !cands) {
            // mating restriction: of two selected candidates take the one genotypically closer
            // to the first parent — related parents blend parameters instead of grafting
            // unrelated sub-assemblies onto each other, which mostly breaks working machines
            const c = tournamentSelect(scores, cfg.tournamentSize, this.rng);
            if (c !== a && (b === a || this.ops.distance(members[a].genome, members[c].genome) < this.ops.distance(members[a].genome, members[b].genome))) b = c;
          }
          if (b !== a) partner = members[b];
        }
        const birth = this.makeChild(members[a], partner, strength, seen);
        if (sizes.length > 1) birth.island = isl;
        births.push(birth);
      }
    }
    this.transient.carry = carry;
    return births;
  }

  /**
   * GA random-immigrant rate (adaptive variation only): a base rate of 10 %
   * scaled by how often fresh random genomes recently earned a place among the
   * elites relative to bred offspring, clamped to [2 %, 40 %]. Where the random
   * generator keeps producing designs better than refined ones (early, or on
   * needle-like landscapes) more slots go to immigrants; once refinement wins,
   * almost all slots are bred.
   */
  private immigrantRate(): number {
    if (!this.config.adaptiveMutation || this.config.algorithm !== 'ga') return 0;
    const m = this.gaState().imm ?? { iu: 0, iw: 0, vu: 0, vw: 0 };
    const pooled = (m.iw + m.vw + 0.1 * CREDIT_PRIOR_N) / (m.iu + m.vu + CREDIT_PRIOR_N);
    const qi = (m.iw + pooled * CREDIT_PRIOR_N) / (m.iu + CREDIT_PRIOR_N);
    const qv = (m.vw + pooled * CREDIT_PRIOR_N) / (m.vu + CREDIT_PRIOR_N);
    return clamp(IMMIGRANT_BASE * (qv > 0 ? qi / qv : 1), IMMIGRANT_MIN, IMMIGRANT_MAX);
  }

  /** Credit immigrants vs bred offspring by entry into the elite set of the new GA population. */
  private creditImmigrants(births: Birth[]): void {
    if (!this.config.adaptiveMutation) return;
    const ga = this.gaState();
    const m = ga.imm ?? { iu: 0, iw: 0, vu: 0, vw: 0 };
    const E = Math.max(2, Math.min(this.config.elitism, this.population.length));
    const elite = new Set([...this.population].sort(this.cmp).slice(0, E).filter(usableInd).map((p) => p.genome.id));
    let iu = 0, iw = 0, vu = 0, vw = 0;
    for (const b of births) {
      const win = elite.has(b.genome.id) ? 1 : 0;
      if (b.operator === 'immigrant') { iu++; iw += win; } else if (b.arm >= 0 || b.operator.startsWith('mutate') || b.operator.startsWith('crossover')) { vu++; vw += win; }
    }
    m.iu = CREDIT_DECAY * m.iu + iu; m.iw = CREDIT_DECAY * m.iw + iw;
    m.vu = CREDIT_DECAY * m.vu + vu; m.vw = CREDIT_DECAY * m.vw + vw;
    ga.imm = m;
  }

  private esParents(): Individual[] {
    const mu = clamp(this.config.elitism, 1, this.config.populationSize);
    return [...this.population].sort(this.cmp).slice(0, mu);
  }

  private breedES(strength: number, seen: Set<number>): Birth[] {
    const es = this.esState();
    const parents = this.esParents();
    this.transient.carry = parents;
    const births: Birth[] = [];
    const hyper = this.internal.hyperGens > 0 ? HYPER_FACTOR : 1;
    for (let k = 0; k < this.config.populationSize; k++) {
      const p = parents[this.rng.int(0, parents.length - 1)];
      let sigma = this.config.mutationStrength;
      if (this.config.adaptiveMutation) {
        const ps = es.sigma[p.genome.id] ?? this.config.mutationStrength;
        sigma = clamp(ps * Math.exp(0.3 * this.rng.gauss()), 0.005, 1);
      }
      const eff = this.config.adaptiveMutation ? clamp(sigma * es.factor * hyper, 0.005, 1) : clamp(sigma * hyper, 0.005, 1);
      void strength;
      const b = this.makeChild(p, null, eff, seen);
      b.sigma = sigma;
      births.push(b);
    }
    return births;
  }

  private breedNovelty(strength: number, seen: Set<number>): Birth[] {
    const cfg = this.config;
    const pop = this.population;
    const sorted = [...pop].sort((a, b) => b.score - a.score);
    const eCount = Math.min(cfg.elitism, cfg.populationSize - 1);
    this.transient.carry = sorted.slice(0, eCount);
    const scores = pop.map((p) => p.score);
    const births: Birth[] = [];
    for (let k = eCount; k < cfg.populationSize; k++) {
      const a = tournamentSelect(scores, cfg.tournamentSize, this.rng);
      let partner: Individual | null = null;
      if (pop.length > 1 && this.rng.next() < this.crossoverProbability()) {
        const b = tournamentSelect(scores, cfg.tournamentSize, this.rng);
        if (b !== a) partner = pop[b];
      }
      births.push(this.makeChild(pop[a], partner, strength, seen));
    }
    return births;
  }

  private breedMapElites(strength: number, seen: Set<number>): Birth[] {
    const elites = this.archive.length ? this.archive : this.population.filter(usableInd);
    const births: Birth[] = [];
    for (let k = 0; k < this.config.populationSize; k++) {
      if (elites.length === 0) { births.push(this.randomBirth('random', this.generation + 1, seen)); continue; }
      const p1 = elites[this.rng.int(0, elites.length - 1)];
      let p2: Individual | null = null;
      if (elites.length > 1 && this.rng.next() < this.crossoverProbability()) {
        const c = elites[this.rng.int(0, elites.length - 1)];
        if (c !== p1) p2 = c;
      }
      births.push(this.makeChild(p1, p2, strength, seen));
    }
    return births;
  }

  private breedNSGA2(strength: number, seen: Set<number>): Birth[] {
    const pop = this.population;
    const rank = pop.map((p) => p.rank ?? 0);
    const crowd = pop.map((p) => p.crowding ?? 0);
    const births: Birth[] = [];
    for (let k = 0; k < this.config.populationSize; k++) {
      const a = crowdedTournament(rank, crowd, this.rng);
      let partner: Individual | null = null;
      if (pop.length > 1 && this.rng.next() < this.crossoverProbability()) {
        const b = crowdedTournament(rank, crowd, this.rng);
        if (b !== a) partner = pop[b];
      }
      births.push(this.makeChild(pop[a], partner, strength, seen));
    }
    return births;
  }

  // ───────────── survival + bookkeeping ─────────────

  private finish(births: Birth[], results: EvalResult[], events: string[], isInit: boolean): GenerationReport {
    const offspring: Individual[] = births.map((b, i) => {
      const ind: Individual = { genome: b.genome, result: results[i], score: usableInd({ result: results[i] } as Individual) ? results[i].fitness : UNUSABLE_SCORE };
      if (b.island !== undefined) ind.island = b.island;
      return ind;
    });
    const lineage: LineageRecord[] = births.map((b, i) => ({ id: b.genome.id, parents: b.parents, generation: this.generation, operator: b.operator, fitness: results[i].fitness }));

    let progressed = false;
    switch (this.config.algorithm) {
      case 'ga': progressed = this.surviveGA(offspring, events, lineage, isInit); if (!isInit) this.creditImmigrants(births); break;
      case 'es': progressed = this.surviveES(offspring, births, isInit); break;
      case 'novelty': progressed = this.surviveNovelty(offspring, isInit); break;
      case 'map-elites': progressed = this.surviveMapElites(offspring, isInit); break;
      case 'nsga2': progressed = this.surviveNSGA2(offspring, isInit); break;
      case 'random': default: this.population = [...this.population, ...offspring].sort(this.cmp).slice(0, this.config.populationSize); this.archive = [];
    }
    this.transient = { carry: [] };

    // best ever
    let improved = false;
    let tieImproved = false;
    const candidates = [...offspring, ...this.population];
    for (const c of candidates) {
      if (!this.bestEver || rankFitness(c) > rankFitness(this.bestEver) + 1e-12 * Math.max(1, Math.abs(rankFitness(this.bestEver)))) {
        if (this.bestEver && !usableInd(c) && usableInd(this.bestEver)) continue;
        this.bestEver = c; improved = true;
      } else if (this.config.tieBreak && tieEligible(c, this.bestEver) && c.genome.id !== this.bestEver.genome.id
        && Math.abs(rankFitness(c) - rankFitness(this.bestEver)) <= TIE_EPS && tieCompare(c, this.bestEver) < 0) {
        this.bestEver = c; improved = true; tieImproved = true;
      }
    }
    if (improved) events.push('new-best');
    // Progress for stagnation / adaptive strength: a rise of at least `minImprovement` over the best-ever fitness at
    // the last progress (a run of tiny gains no longer postpones stagnation recovery forever), or a won tie.
    const minImp = this.config.minImprovement ?? 0;
    let meaningful = improved;
    if (this.bestEver && usableInd(this.bestEver)) {
      const bf = rankFitness(this.bestEver);
      const ref = this.internal.progressRef;
      if (isInit || ref === undefined) this.internal.progressRef = bf;
      else if (minImp > 0 && improved && !tieImproved) meaningful = bf >= ref + minImp - 1e-12;
      if (!isInit && meaningful) this.internal.progressRef = bf;
    }

    // adaptive operator credit (mutation-only children credit their operator arm;
    // recombined children credit the crossover gate instead, so a destructive
    // crossover does not blame the mutation operator applied after it)
    const aos = this.internal.aos;
    if (aos && !isInit) {
      const K = aos.arms.length;
      const du = aos.du && aos.du.length === K ? aos.du : aos.arms.map(() => 0);
      const dw = aos.dw && aos.dw.length === K ? aos.dw : aos.arms.map(() => 0);
      const uses = aos.arms.map(() => 0);
      const wins = aos.arms.map(() => 0);
      const xo = this.internal.xo ?? { xu: 0, xw: 0, mu: 0, mw: 0 };
      let xu = 0, xw = 0, mu = 0, mw = 0;
      // A "win" is what the algorithm selects for: a fitness gain over the parent for the
      // fitness-driven algorithms; for novelty search and MAP-Elites, a child that made it
      // into the next population / the elite grid (novel behaviour or a new / better cell).
      const algo = this.config.algorithm;
      const survivalCredit = algo === 'novelty' || algo === 'map-elites';
      const kept = survivalCredit ? new Set([...this.population, ...this.archive].map((p) => p.genome.id)) : null;
      births.forEach((b, i) => {
        if (b.arm < 0) return;
        const win = (kept ? kept.has(b.genome.id) && isUsable(results[i]) : isUsable(results[i]) && results[i].fitness > b.parentFitness) ? 1 : 0;
        if (b.crossed) { xu++; xw += win; return; }
        mu++; mw += win;
        uses[b.arm]++; wins[b.arm] += win;
      });
      xo.xu = CREDIT_DECAY * xo.xu + xu; xo.xw = CREDIT_DECAY * xo.xw + xw;
      xo.mu = CREDIT_DECAY * xo.mu + mu; xo.mw = CREDIT_DECAY * xo.mw + mw;
      this.internal.xo = xo;
      let su = 0, sw = 0;
      for (let a = 0; a < K; a++) {
        du[a] = CREDIT_DECAY * du[a] + uses[a];
        dw[a] = CREDIT_DECAY * dw[a] + wins[a];
        su += du[a]; sw += dw[a];
        aos.uses[a] += uses[a]; aos.wins[a] += wins[a];
      }
      // shrink each arm's recent success rate toward the pooled rate: arms with
      // little recent evidence stay near the average instead of at an optimistic 0.5
      const pooled = (sw + 0.2 * CREDIT_PRIOR_N) / (su + CREDIT_PRIOR_N);
      for (let a = 0; a < K; a++) aos.q[a] = (dw[a] + pooled * CREDIT_PRIOR_N) / (du[a] + CREDIT_PRIOR_N);
      aos.du = du; aos.dw = dw;
    }

    // stagnation & adaptive strength
    if (!isInit) {
      const progress = meaningful || progressed;
      this.internal.stagnation = progress ? 0 : this.internal.stagnation + 1;
      if (this.config.adaptiveMutation) {
        const lo = Math.max(0.02, this.config.mutationStrength * 0.2);
        this.internal.strength = clamp(this.internal.strength * (progress ? 0.92 : 1.06), lo, 1);
      }
      if (this.config.algorithm !== 'random' && this.internal.stagnation >= this.config.stagnationLimit) {
        events.push('stagnation-recovery');
        this.internal.immigrantsPending = true;
        this.internal.hyperGens = HYPER_GENERATIONS;
        this.internal.recoveries++;
        this.internal.stagnation = 0;
      }
    }

    const stats = this.computeStats(results);
    this.history.push(stats);
    const best = [...this.population].sort(this.cmp)[0] ?? (this.bestEver as Individual);
    return {
      stats,
      population: this.reportPopulation(),
      best,
      events,
      births: lineage,
      archive: this.config.algorithm === 'map-elites' || this.config.algorithm === 'nsga2' ? this.archive : [],
    };
  }

  private reportPopulation(): Individual[] {
    return [...this.population].sort(this.cmp);
  }

  // GA ---------------------------------------------------------------

  private gaState(): NonNullable<EngineInternal['ga']> {
    if (!this.internal.ga) this.internal.ga = { species: [], nextSpeciesId: 0, threshold: this.config.speciesThreshold, migrations: 0 };
    return this.internal.ga;
  }

  private surviveGA(offspring: Individual[], events: string[], lineage: LineageRecord[], isInit: boolean): boolean {
    const cfg = this.config;
    let pop = isInit ? offspring : [...this.transient.carry, ...offspring];
    const ga = this.gaState();
    // ring migration
    if (!isInit && cfg.islands > 1 && cfg.migrationCount > 0 && this.generation % cfg.migrationInterval === 0) {
      const I = cfg.islands;
      const byIsland: Individual[][] = Array.from({ length: I }, () => []);
      for (const p of pop) byIsland[this.islandOf(p)].push(p);
      const migrants: Individual[][] = byIsland.map((m) => [...m].sort(this.cmp).filter(usableInd).slice(0, cfg.migrationCount));
      for (let i = 0; i < I; i++) {
        const dst = (i + 1) % I;
        const incoming = migrants[i];
        if (!incoming.length) continue;
        const target = [...byIsland[dst]].sort(this.cmp);
        const keep = target.slice(0, Math.max(0, target.length - incoming.length));
        const copies = incoming.map((m) => {
          const genome = this.stamp(m.genome, [m.genome.id], 'migration', this.generation);
          lineage.push({ id: genome.id, parents: [m.genome.id], generation: this.generation, operator: 'migration', fitness: m.result.fitness });
          return { ...m, genome, result: { ...m.result, genomeId: genome.id }, island: dst } as Individual;
        });
        byIsland[dst] = [...keep, ...copies];
      }
      pop = byIsland.flat();
      ga.migrations++;
      events.push('migration');
    }
    // speciation & fitness sharing
    if (cfg.speciation) {
      const res = speciate(pop.map((p) => p.genome), ga.species.map((s) => ({ id: s.id, representative: s.rep })), ga.threshold, (a, b) => this.ops.distance(a, b), ga.nextSpeciesId);
      ga.nextSpeciesId = res.nextId;
      if (!isInit && res.created.length) events.push('new-species');
      const old = new Map(ga.species.map((s) => [s.id, s]));
      const fits = pop.map(rankFitness);
      const usableF = fits.filter((f) => f > UNUSABLE_SCORE);
      const lo = usableF.length ? Math.min(...usableF) : 0;
      const hi = usableF.length ? Math.max(...usableF) : 1;
      const span = hi - lo;
      const next: SpeciesRec[] = [];
      for (const s of res.species) {
        const members = s.members;
        let bestIdx = members[0];
        for (const m of members) if (fits[m] > fits[bestIdx]) bestIdx = m;
        const prev = old.get(s.id);
        const bestF = fits[bestIdx];
        const rec: SpeciesRec = {
          id: s.id, rep: pop[bestIdx].genome, born: prev ? prev.born : this.generation, size: members.length,
          best: prev ? Math.max(prev.best, bestF) : bestF,
          lastImproved: !prev || bestF > prev.best ? this.generation : prev.lastImproved,
        };
        next.push(rec);
      }
      ga.species = next;
      const recById = new Map(next.map((s) => [s.id, s]));
      pop = pop.map((p, i) => {
        const sid = res.assignment[i];
        const rec = recById.get(sid) as SpeciesRec;
        let score = UNUSABLE_SCORE;
        if (fits[i] > UNUSABLE_SCORE) {
          const norm = span > 0 ? (fits[i] - lo) / span : 1;
          score = norm / rec.size;
          if (this.generation - rec.born < YOUNG_SPECIES_AGE) score *= YOUNG_SPECIES_BOOST;
        }
        return { ...p, species: sid, score };
      });
      // keep the species count in a useful band by tuning the threshold
      const maxSpecies = Math.max(3, Math.round(Math.sqrt(cfg.populationSize)));
      if (next.length < 2) ga.threshold = Math.max(1e-6, ga.threshold * 0.85);
      else if (next.length > maxSpecies) ga.threshold = Math.min(1e6, ga.threshold * 1.15);
    } else {
      pop = this.tieScores(pop.map((p) => ({ ...p, score: rankFitness(p) })));
    }
    this.population = pop;
    this.archive = [];
    return false;
  }

  /**
   * With `tieBreak`: add a tiny bonus (< 1e-10, far below TIE_EPS) to the selection score of individuals that win
   * ties among successful individuals, so tournaments prefer them too. Scores of individuals without an equal-fitness peer are unchanged.
   */
  private tieScores(pop: Individual[]): Individual[] {
    if (!this.config.tieBreak) return pop;
    const order = pop.map((_, i) => i).sort((i, j) => this.cmp(pop[i], pop[j]) || i - j);
    const out = [...pop];
    for (let s = 0; s < order.length;) {
      let e = s;
      while (e + 1 < order.length && tieEligible(pop[order[e + 1]], pop[order[s]])
        && Math.abs(rankFitness(pop[order[e + 1]]) - rankFitness(pop[order[s]])) <= TIE_EPS) e++;
      if (e > s) for (let k = s; k <= e; k++) out[order[k]] = { ...pop[order[k]], score: pop[order[k]].score + 1e-12 * (e - k) };
      s = e + 1;
    }
    return out;
  }

  // ES ---------------------------------------------------------------

  private esState(): NonNullable<EngineInternal['es']> {
    if (!this.internal.es) this.internal.es = { sigma: {}, factor: 1, successRate: 0 };
    return this.internal.es;
  }

  private surviveES(offspring: Individual[], births: Birth[], isInit: boolean): boolean {
    const es = this.esState();
    births.forEach((b) => { es.sigma[b.genome.id] = b.sigma ?? this.config.mutationStrength; });
    if (!isInit) {
      let succ = 0;
      births.forEach((b, i) => { if (usableInd(offspring[i]) && offspring[i].result.fitness > b.parentFitness) succ++; });
      es.successRate = births.length ? succ / births.length : 0;
      if (this.config.adaptiveMutation) {
        if (es.successRate > 0.2) es.factor *= 1.22;
        else if (es.successRate < 0.2) es.factor /= 1.22;
        es.factor = clamp(es.factor, 0.02, 20);
      }
    }
    const parents = isInit ? [] : this.transient.carry;
    this.population = [...parents, ...offspring].map((p) => ({ ...p, score: rankFitness(p) })).sort(this.cmp);
    const keep = new Set(this.population.map((p) => p.genome.id));
    const sigma: Record<string, number> = {};
    for (const id of Object.keys(es.sigma).sort()) if (keep.has(id)) sigma[id] = es.sigma[id];
    es.sigma = sigma;
    this.archive = [];
    return false;
  }

  // Novelty ------------------------------------------------------------

  private surviveNovelty(offspring: Individual[], isInit: boolean): boolean {
    const cfg = this.config;
    if (!this.internal.novelty) this.internal.novelty = { archive: [], threshold: null, stale: 0, added: 0 };
    const nv = this.internal.novelty;
    const pool = isInit ? offspring : [...this.transient.carry, ...offspring];
    const behaviors = pool.map((p) => p.result.behavior);
    const nov = noveltyScores(behaviors, nv.archive.map((a) => a.behavior), cfg.noveltyK);
    // archive growth: offspring above the adaptive threshold, bounded FIFO
    if (nv.threshold === null) {
      const sorted = [...nov].sort((a, b) => a - b);
      nv.threshold = sorted[Math.floor(sorted.length * 0.75)] ?? 0;
    }
    const offStart = pool.length - offspring.length;
    let added = 0;
    const maxAdd = Math.max(1, Math.round(cfg.populationSize / 6));
    const ranked = offspring.map((_, j) => offStart + j).filter((i) => usableInd(pool[i])).sort((a, b) => nov[b] - nov[a]);
    for (const i of ranked) {
      if (added >= maxAdd || nov[i] <= (nv.threshold as number)) break;
      nv.archive.push({ id: pool[i].genome.id, behavior: [...pool[i].result.behavior], fitness: pool[i].result.fitness, generation: this.generation });
      added++;
    }
    if (added > maxAdd / 2) nv.threshold = (nv.threshold as number) * 1.15;
    if (added === 0) { nv.stale++; if (nv.stale >= 3) { nv.threshold = (nv.threshold as number) * 0.9; nv.stale = 0; } } else nv.stale = 0;
    const cap = clamp(cfg.populationSize * 6, 50, 1500);
    if (nv.archive.length > cap) nv.archive.splice(0, nv.archive.length - cap);
    nv.added = added;
    // blended scores
    const usableIdx = pool.map((p, i) => (usableInd(p) ? i : -1)).filter((i) => i >= 0);
    const fs = usableIdx.map((i) => pool[i].result.fitness);
    const fLo = fs.length ? Math.min(...fs) : 0, fHi = fs.length ? Math.max(...fs) : 1;
    const ns = usableIdx.map((i) => nov[i]);
    const nLo = ns.length ? Math.min(...ns) : 0, nHi = ns.length ? Math.max(...ns) : 1;
    const w = cfg.noveltyWeight;
    const scored = pool.map((p, i) => {
      if (!usableInd(p)) return { ...p, novelty: nov[i], score: UNUSABLE_SCORE };
      const nf = fHi > fLo ? (p.result.fitness - fLo) / (fHi - fLo) : 1;
      const nn = nHi > nLo ? (nov[i] - nLo) / (nHi - nLo) : 1;
      return { ...p, novelty: nov[i], score: (1 - w) * nf + w * nn };
    });
    this.population = scored.sort((a, b) => b.score - a.score).slice(0, cfg.populationSize);
    this.archive = [];
    return false;
  }

  // MAP-Elites ---------------------------------------------------------

  private surviveMapElites(offspring: Individual[], isInit: boolean): boolean {
    const cfg = this.config;
    if (!this.internal.mapElites) this.internal.mapElites = { fitnessOffset: null, qdScore: 0, coverage: 0, filled: 0, improved: 0 };
    const me = this.internal.mapElites;
    const seedElites = this.archive.length ? this.archive : (isInit ? [] : this.population.filter(usableInd));
    const grid = MapElitesArchive.from<Individual>(seedElites, cfg.mapElitesDims, cfg.mapElitesResolution, (i) => i.result.behavior, (i) => i.result.fitness);
    let filled = 0, improvedCells = 0;
    for (const o of offspring) {
      if (!usableInd(o)) continue;
      const out = grid.insert({ ...o, score: o.result.fitness });
      if (out === 'new') filled++; else if (out === 'improved') improvedCells++;
    }
    const elites = grid.elites();
    if (me.fitnessOffset === null && elites.length) me.fitnessOffset = Math.min(...elites.map((e) => e.result.fitness));
    me.filled = filled; me.improved = improvedCells;
    me.coverage = grid.coverage();
    me.qdScore = grid.qdScore(me.fitnessOffset ?? 0);
    this.archive = elites;
    let pop = [...elites].sort(this.cmp).slice(0, cfg.populationSize);
    if (pop.length === 0) pop = [...offspring].sort(this.cmp).slice(0, cfg.populationSize);
    this.population = pop;
    return filled + improvedCells > 0;
  }

  // NSGA-II ------------------------------------------------------------

  private nsgaObjectives(pool: Individual[]): string[] {
    if (!this.internal.nsga2) this.internal.nsga2 = { objectives: [], hypervolume: 0, frontSize: 0 };
    const st = this.internal.nsga2;
    if (!st.objectives.length) {
      if (this.config.paretoObjectives.length) st.objectives = [...this.config.paretoObjectives];
      else {
        const first = pool.find(usableInd);
        const keys = first ? Object.keys(first.result.score.normalized).sort() : [];
        st.objectives = keys.length ? keys : ['__fitness'];
      }
    }
    return st.objectives;
  }

  private objectiveVector(i: Individual, ids: string[]): number[] {
    if (!usableInd(i)) return ids.map(() => -1);
    return ids.map((id) => (id === '__fitness' ? i.result.fitness : finite(i.result.score.normalized[id])));
  }

  private surviveNSGA2(offspring: Individual[], isInit: boolean): boolean {
    const N = this.config.populationSize;
    const parents = isInit ? [] : this.population;
    const pool = [...parents, ...offspring];
    const ids = this.nsgaObjectives(pool);
    const objs = pool.map((p) => this.objectiveVector(p, ids));
    const fronts = nonDominatedSort(objs);
    const chosen: Individual[] = [];
    let progressed = false;
    const offStart = parents.length;
    // progress = an offspring on the new first front that no previous front member weakly dominates
    const prevFront = this.archive.map((a) => this.objectiveVector(a, ids));
    const weaklyDominated = (o: number[]) => prevFront.some((a) => a.every((v, k) => v >= o[k]));
    for (let r = 0; r < fronts.length && chosen.length < N; r++) {
      const front = fronts[r];
      const cd = crowdingDistance(objs, front);
      let members = front.map((idx, j) => ({ idx, cd: cd[j] }));
      if (chosen.length + members.length > N) {
        members = [...members].sort((a, b) => b.cd - a.cd || a.idx - b.idx).slice(0, N - chosen.length);
      }
      for (const m of members) {
        const crowd = m.cd === Infinity ? CROWDING_INF : m.cd;
        const cscore = m.cd === Infinity ? 0.9995 : 0.999 * (m.cd / (1 + m.cd));
        if (r === 0 && m.idx >= offStart && usableInd(pool[m.idx]) && !weaklyDominated(objs[m.idx])) progressed = true;
        chosen.push({ ...pool[m.idx], rank: r, crowding: crowd, score: usableInd(pool[m.idx]) ? -r + cscore : UNUSABLE_SCORE });
      }
    }
    this.population = chosen;
    this.archive = chosen.filter((c) => c.rank === 0 && usableInd(c));
    const st = this.internal.nsga2 as NonNullable<EngineInternal['nsga2']>;
    st.frontSize = this.archive.length;
    st.hypervolume = ids.length === 2 ? hypervolume2D(this.archive.map((a) => this.objectiveVector(a, ids)), [0, 0]) : 0;
    return progressed && !isInit;
  }

  // stats --------------------------------------------------------------

  private computeStats(batch: EvalResult[]): GenerationStats {
    const pop = this.population;
    const usable = pop.filter(usableInd);
    const fits = (usable.length ? usable : pop).map((p) => p.result.fitness);
    const algo = this.config.algorithm;
    let archiveSize = 0;
    if (algo === 'novelty') archiveSize = this.internal.novelty?.archive.length ?? 0;
    else if (algo === 'map-elites' || algo === 'nsga2') archiveSize = this.archive.length;
    let mutationStrength = this.currentStrength();
    if (algo === 'es') {
      const es = this.esState();
      const sig = Object.values(es.sigma);
      mutationStrength = clamp((sig.length ? mean(sig) : this.config.mutationStrength) * (this.config.adaptiveMutation ? es.factor : 1) * (this.internal.hyperGens > 0 ? HYPER_FACTOR : 1), 0, 1);
    }
    if (algo === 'random') mutationStrength = 0;
    return {
      generation: this.generation,
      evaluations: this.evaluations,
      best: fits.length ? Math.max(...fits) : 0,
      mean: mean(fits),
      median: median(fits),
      worst: fits.length ? Math.min(...fits) : 0,
      std: std(fits),
      bestEver: this.bestEver ? this.bestEver.result.fitness : 0,
      validFraction: batch.length ? batch.filter(isUsable).length / batch.length : 0,
      successFraction: pop.length ? pop.filter((p) => usableInd(p) && p.result.score.success).length / pop.length : 0,
      genotypicDiversity: genotypicDiversity(pop.map((p) => p.genome), (a, b) => this.ops.distance(a, b)),
      behavioralDiversity: behavioralDiversity(pop.map((p) => p.result.behavior)),
      speciesCount: algo === 'ga' && this.config.speciation ? (this.internal.ga?.species.length ?? 0) : 0,
      archiveSize,
      coverage: algo === 'map-elites' ? (this.internal.mapElites?.coverage ?? 0) : 0,
      mutationStrength,
      stagnation: this.internal.stagnation,
      meanParts: mean(pop.map((p) => p.genome.parts.length)),
      meanJoints: mean(pop.map((p) => p.genome.joints.length)),
    };
  }
}

export function createEngine(config: EvolutionConfig, ops: GenomeOps, ctx: GenomeContext, evaluator: Evaluator, restore?: EngineState): EvolutionEngine {
  return new Engine(config, ops, ctx, evaluator, restore);
}
