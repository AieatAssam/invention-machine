/**
 * evaluate(): the synchronous core that turns (challenge, genome, options) into
 * an EvalResult. Implemented as a generator (`evaluateGenomeSteps`) that yields
 * every few hundred physics steps so callers can time-slice it (main-thread
 * fallback, cancellable workers, battery throttling); `evaluateGenome` simply
 * drives it to completion.
 *
 * Never throws for bad genomes: any failure becomes a well-formed invalid result
 * with DISQUALIFIED_FITNESS.
 */
import {
  BEHAVIOR_DIMS, DISQUALIFIED_FITNESS,
  type ChallengeSpec, type EvalOptions, type EvalResult, type Genome, type IntegrityFlag,
  type PhysicalSummary, type Replay, type ScoreBreakdown, type Simulation, type SuccessCondition, type SuccessHold,
} from '../core';
import { genomeContextFor } from './context';
import type { EvalDeps, ResolveOptions } from './deps';

export interface EvalEnv {
  /** Monotonic clock in ms (default performance.now). */
  now?: () => number;
  /** Yield to the caller every N physics steps (generator form only). Default 128. */
  yieldEvery?: number;
}

/**
 * Wall-clock checks against `maxWallMs` are time-based: the clock is read about every
 * WALL_CHECK_MS of measured work (every step when steps are slow, at most every
 * `yieldEvery` steps when they are fast), so the limit holds to within one step + this.
 */
export const WALL_CHECK_MS = 4;

/** Target replay frame rate when recordStride is not given. */
export const DEFAULT_RECORD_FPS = 30;
/** Joint state is recorded in replays only while it stays below this many floats. */
export const MAX_REPLAY_JOINT_FLOATS = 1 << 20;

const defaultNow = (): number =>
  (typeof performance !== 'undefined' ? performance.now() : Date.now());

// ───────────────────────────── well-formed empties ─────────────────────────────

export function emptyPhysical(): PhysicalSummary {
  return {
    mass: 0, partCount: 0, jointCount: 0, motorCount: 0, complexity: 0, energyUsed: 0, workDone: 0,
    peakPower: 0, displacement: { x: 0, y: 0 }, maxSpeed: 0, maxPenetration: 0, peakJointForce: 0,
    efficiency: 0, brokenJoints: 0,
  };
}

/** genome.id without trusting the object (hostile accessors / proxies never throw out of here). */
function safeGenomeId(genome: unknown): string {
  try {
    const id = genome && typeof genome === 'object' ? (genome as { id?: unknown }).id : undefined;
    return typeof id === 'string' ? id : '';
  } catch { return ''; }
}

export function invalidResult(
  genome: Pick<Genome, 'id'> | null | undefined, challengeId: string, flags: IntegrityFlag[],
  reason: { id: string; label: string }, extra?: Partial<Pick<EvalResult, 'simSteps' | 'simTime' | 'wallMs'>>,
): EvalResult {
  return {
    genomeId: safeGenomeId(genome),
    challengeId,
    valid: false,
    integrity: flags.length ? [...flags] : ['invalid-genome'],
    score: {
      fitness: DISQUALIFIED_FITNESS, objectives: {}, normalized: {}, metrics: {}, penalties: {},
      success: false, disqualified: { ...reason },
    },
    fitness: DISQUALIFIED_FITNESS,
    fitnessWorst: DISQUALIFIED_FITNESS,
    physical: emptyPhysical(),
    behavior: new Array(BEHAVIOR_DIMS).fill(0),
    simSteps: extra?.simSteps ?? 0,
    simTime: extra?.simTime ?? 0,
    wallMs: extra?.wallMs ?? 0,
  };
}

const fin = (v: unknown, dflt = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : dflt);

function cleanRecord(r: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (r && typeof r === 'object') for (const [k, v] of Object.entries(r)) out[k] = fin(v);
  return out;
}

function cleanPhysical(p: unknown): PhysicalSummary {
  const base = emptyPhysical();
  if (!p || typeof p !== 'object') return base;
  const src = p as Record<string, unknown>;
  for (const k of Object.keys(base) as (keyof PhysicalSummary)[]) {
    if (k === 'displacement') {
      const d = src.displacement as { x?: unknown; y?: unknown } | undefined;
      base.displacement = { x: fin(d?.x), y: fin(d?.y) };
    } else {
      (base as unknown as Record<string, number>)[k] = fin(src[k]);
    }
  }
  return base;
}

function cleanBehavior(b: unknown): number[] {
  const out = new Array(BEHAVIOR_DIMS).fill(0);
  if (Array.isArray(b)) for (let i = 0; i < BEHAVIOR_DIMS; i++) out[i] = Math.min(1, Math.max(0, fin(b[i])));
  return out;
}

const errMsg = (e: unknown): string => {
  try { return String(e instanceof Error ? e.message : e).slice(0, 300); } catch { return 'unprintable error'; }
};

// ───────────────────────────── resolve cache ─────────────────────────────

/**
 * Wrap deps so resolveChallenge is memoised per (spec object, seed, variation,
 * difficulty). Workers evaluate thousands of genomes against the same spec.
 */
export function withResolveCache<D extends EvalDeps>(deps: D, maxPerSpec = 64): D {
  const cache = new WeakMap<ChallengeSpec, Map<string, ChallengeSpec>>();
  const resolve = (spec: ChallengeSpec, o: ResolveOptions): ChallengeSpec => {
    let m = cache.get(spec);
    if (!m) { m = new Map(); cache.set(spec, m); }
    const key = `${o.seed}|${o.variationIndex}|${o.difficulty ?? ''}`;
    let r = m.get(key);
    if (!r) {
      r = deps.resolveChallenge(spec, o);
      if (m.size >= maxPerSpec) m.delete(m.keys().next().value as string);
      m.set(key, r);
    }
    return r;
  };
  return { ...deps, resolveChallenge: resolve };
}

// ───────────────────────────── recording ─────────────────────────────

class ReplayRecorder {
  private transforms: Float32Array | null = null;
  private energy: Float32Array;
  private joints: Float32Array | null = null;
  private tStride = 0;
  private jStride = 0;
  count = 0;

  constructor(private readonly capacity: number, private readonly jointCount: number) {
    this.energy = new Float32Array(capacity * 5);
  }

  push(sim: Simulation): void {
    if (this.count >= this.capacity) return;
    const f = sim.frame();
    if (!this.transforms) {
      this.tStride = f.transforms.length;
      this.transforms = new Float32Array(this.capacity * this.tStride);
      this.jStride = this.jointCount * 4;
      if (this.jStride > 0 && this.jStride * this.capacity <= MAX_REPLAY_JOINT_FLOATS) {
        this.joints = new Float32Array(this.capacity * this.jStride);
      }
    }
    const i = this.count;
    this.transforms.set(f.transforms.length > this.tStride ? f.transforms.subarray(0, this.tStride) : f.transforms, i * this.tStride);
    this.energy.set(f.energy.length > 5 ? f.energy.subarray(0, 5) : f.energy, i * 5);
    if (this.joints) {
      const js = f.jointState;
      this.joints.set(js.length > this.jStride ? js.subarray(0, this.jStride) : js, i * this.jStride);
    }
    this.count++;
  }

  build(sim: Simulation, frameDt: number, seed: number, variationIndex: number): Replay {
    const n = this.count;
    const trim = (a: Float32Array, per: number): Float32Array =>
      (n === this.capacity ? a : a.slice(0, n * per));
    const replay: Replay = {
      replayFormatVersion: 1,
      scene: sim.scene,
      frameDt,
      frameCount: n,
      transforms: this.transforms ? trim(this.transforms, this.tStride) : new Float32Array(0),
      energy: trim(this.energy, 5),
      seed,
      variationIndex,
    };
    if (this.joints) replay.jointState = trim(this.joints, this.jStride);
    return replay;
  }
}

// ───────────────────────────── single variation ─────────────────────────────

interface VariationCtx {
  deps: EvalDeps;
  spec: ChallengeSpec;
  genome: Genome;
  opts: EvalOptions;
  now: () => number;
  deadline: number;
  yieldEvery: number;
}

function* runVariation(c: VariationCtx, variationIndex: number, record: boolean): Generator<number, EvalResult, void> {
  const t0 = c.now();
  const { deps, spec, genome, opts } = c;
  let resolved: ChallengeSpec;
  try {
    resolved = deps.resolveChallenge(spec, { seed: opts.seed, variationIndex, difficulty: opts.difficulty });
  } catch (e) {
    return invalidResult(genome, spec.id, ['invalid-genome'], { id: 'runtime:resolve-failed', label: `Challenge could not be resolved: ${errMsg(e)}` });
  }
  let sim: Simulation;
  try {
    sim = deps.createSimulation(resolved, genome, { seed: opts.seed, variationIndex });
  } catch (e) {
    return invalidResult(genome, spec.id, ['invalid-genome'], { id: 'runtime:build-failed', label: `Invention could not be built: ${errMsg(e)}` }, { wallMs: c.now() - t0 });
  }
  try {
    const flags = new Set<IntegrityFlag>(sim.integrity);
    if (flags.size) {
      return invalidResult(genome, spec.id, [...flags], { id: `integrity:${[...flags][0]}`, label: 'Rejected by the physics integrity monitor' }, { wallMs: c.now() - t0 });
    }
    const tracker = deps.createObjectiveTracker(resolved);
    const dt = resolved.simulation.timestep;
    const scoredSteps = Math.ceil(resolved.simulation.duration / dt);
    const totalSteps = Math.ceil((resolved.simulation.settleTime + resolved.simulation.duration) / dt);
    const maxSteps = Math.ceil(totalSteps * 1.05) + 16; // guard against a sim that never reports done
    const stride = Math.max(1, Math.round(opts.recordStride ?? (1 / DEFAULT_RECORD_FPS) / dt));
    const recorder = record
      ? new ReplayRecorder(Math.floor(scoredSteps / stride) + 2, sim.scene.joints.length)
      : null;

    let steps = 0;
    let scoredIndex = 0;
    let dq: string | null = null;
    let timedOut = false;
    // Adaptive wall-clock cadence (D4): read the clock after `checkIn` steps, chosen from the measured
    // cost per step so that ≈ WALL_CHECK_MS of work separates two reads (1 step when steps are slow).
    const limited = Number.isFinite(c.deadline);
    let checkIn = 1, lastCheckT = c.now(), lastCheckSteps = 0;
    while (!sim.done) {
      const ok = sim.step();
      steps++;
      if (sim.integrity.length) break;
      if (sim.time > dt * 1e-6) { // the step ending exactly at t=0 is the last settle step
        dq = tracker.onStep(sim.probe);
        if (recorder && scoredIndex % stride === 0) recorder.push(sim);
        scoredIndex++;
        if (dq) break;
      }
      if (!ok || steps >= maxSteps) break;
      if (limited && --checkIn <= 0) {
        const tNow = c.now();
        if (tNow > c.deadline) { timedOut = true; break; }
        const perStep = (tNow - lastCheckT) / Math.max(1, steps - lastCheckSteps);
        const budget = Math.min(WALL_CHECK_MS, 0.25 * (c.deadline - tNow));
        checkIn = perStep > 0 ? Math.max(1, Math.min(c.yieldEvery, Math.floor(budget / perStep))) : c.yieldEvery;
        lastCheckT = tNow; lastCheckSteps = steps;
      }
      if (steps % c.yieldEvery === 0) yield steps;
    }

    for (const f of sim.integrity) flags.add(f);
    if (timedOut) flags.add('timeout');

    let score: ScoreBreakdown;
    try {
      const raw = tracker.finalize(sim.probe);
      score = {
        fitness: fin(raw.fitness, DISQUALIFIED_FITNESS),
        objectives: cleanRecord(raw.objectives),
        normalized: cleanRecord(raw.normalized),
        metrics: cleanRecord(raw.metrics),
        penalties: cleanRecord(raw.penalties),
        success: !!raw.success,
        disqualified: raw.disqualified ? { id: String(raw.disqualified.id), label: String(raw.disqualified.label) } : null,
      };
      if (Array.isArray(raw.conditions)) score.conditions = cleanConditions(raw.conditions);
      if (raw.hold) score.hold = cleanHold(raw.hold);
      if (!Number.isFinite(raw.fitness)) flags.add('nan');
    } catch (e) {
      score = {
        fitness: DISQUALIFIED_FITNESS, objectives: {}, normalized: {}, metrics: {}, penalties: {}, success: false,
        disqualified: { id: 'runtime:score-failed', label: `Scoring failed: ${errMsg(e)}` },
      };
    }
    if (dq && !score.disqualified) score.disqualified = { id: dq, label: dq };
    if (score.disqualified) { score.fitness = DISQUALIFIED_FITNESS; score.success = false; }

    const valid = flags.size === 0;
    if (!valid) {
      score.fitness = DISQUALIFIED_FITNESS;
      score.success = false;
      if (!score.disqualified) {
        const first = [...flags][0];
        score.disqualified = { id: `integrity:${first}`, label: first === 'timeout' ? 'Evaluation exceeded its time limit' : 'Rejected by the physics integrity monitor' };
      }
    }

    let physical = emptyPhysical();
    let behavior = new Array(BEHAVIOR_DIMS).fill(0);
    try { physical = cleanPhysical(sim.physicalSummary()); } catch { /* keep empty */ }
    try { behavior = cleanBehavior(sim.behavior()); } catch { /* keep zeros */ }

    const result: EvalResult = {
      genomeId: genome.id,
      challengeId: spec.id,
      valid,
      integrity: [...flags],
      score,
      fitness: score.fitness,
      fitnessWorst: score.fitness,
      physical,
      behavior,
      simSteps: steps,
      simTime: Math.max(0, fin(sim.time)),
      wallMs: c.now() - t0,
    };
    if (recorder) result.replay = recorder.build(sim, stride * dt, opts.seed, variationIndex);
    return result;
  } catch (e) {
    return invalidResult(genome, spec.id, ['invalid-genome'], { id: 'runtime:sim-failed', label: `Simulation failed: ${errMsg(e)}` }, { wallMs: c.now() - t0 });
  } finally {
    try { sim.dispose(); } catch { /* ignore */ }
  }
}

// ───────────────────────────── aggregation ─────────────────────────────

function meanRecords(rs: Record<string, number>[]): Record<string, number> {
  const sum: Record<string, number> = {};
  const cnt: Record<string, number> = {};
  for (const r of rs) for (const [k, v] of Object.entries(r)) { sum[k] = (sum[k] ?? 0) + v; cnt[k] = (cnt[k] ?? 0) + 1; }
  for (const k of Object.keys(sum)) sum[k] /= cnt[k];
  return sum;
}

/** Prefix of the bookkeeping entries robust evaluation adds to `score.metrics` (challenge metric ids cannot contain ':'). */
export const ROBUST_METRIC_PREFIX = 'robust:';

/** A variation failed when the integrity monitor (or the runtime) rejected it, or the challenge disqualified it. */
export function variationFailed(r: EvalResult): boolean {
  return !r.valid || !!r.score.disqualified;
}

/** Short machine-readable reason for a failed variation, e.g. "integrity:energy-gain" or a disqualify rule id. */
function failureReason(r: EvalResult): string {
  return r.score.disqualified?.id ?? (r.integrity.length ? `integrity:${r.integrity[0]}` : 'invalid');
}

/**
 * Combine per-variation results (robust evaluation). `results[i]` is the result of variation `indices[i]`
 * (default: i); `results[0]` must be the NOMINAL variation (index 0).
 *
 *  - Nominal variation failed (invalid or disqualified) → the nominal result decides (invalid / disqualified,
 *    DISQUALIFIED_FITNESS), exactly as for a single run.
 *  - Any variation timed out → invalid (the evaluation is incomplete; a wall-clock abort is not a physics verdict).
 *  - Otherwise the result is VALID. A failed non-nominal variation contributes the floor
 *    min(0, worst fitness of the completed variations) — 0, the worst objective score, unless penalties pushed a
 *    completed variation lower — never the DISQUALIFIED_FITNESS sentinel. fitness = mean, fitnessWorst = minimum
 *    of these per-variation values; success requires every variation to succeed. Normalised objectives count a
 *    failed variation as 0 (worst); raw objectives, metrics, penalties, physical summary and behaviour are means
 *    over the completed variations (a rejected simulation's measurements are not trustworthy).
 *  - Bookkeeping in score.metrics: `robust:variations`, `robust:failed` (counts) and `robust:failed:<index>:<reason>`
 *    = 1 per failed variation (reason: the disqualify rule id, `integrity:<flag>` or `runtime:…`). `integrity` is the
 *    union of all variations' flags, so a valid robust result may list flags tripped by non-nominal variations.
 */
/** Copies the per-condition status, keeping only finite numbers (the flags are plain booleans). */
function cleanConditions(cs: SuccessCondition[]): SuccessCondition[] {
  return cs.map((c) => {
    const out: SuccessCondition = { met: !!c.met };
    if (typeof c.value === 'number' && Number.isFinite(c.value)) out.value = c.value;
    if (typeof c.heldFor === 'number' && Number.isFinite(c.heldFor)) out.heldFor = c.heldFor;
    if (typeof c.fraction === 'number' && Number.isFinite(c.fraction)) out.fraction = c.fraction;
    return out;
  });
}

function cleanHold(h: SuccessHold): SuccessHold {
  return { seconds: Number.isFinite(h.seconds) ? h.seconds : 0, heldFor: Number.isFinite(h.heldFor) ? h.heldFor : 0, met: !!h.met };
}

/**
 * The per-condition status and hold of a robust (all-variation) result: the worst variation's, taken together.
 * Worst = a variation whose success test failed (the one that decides an all-of test), then the one with the fewest
 * conditions met; ties go to the earliest variation. Undefined when no variation reports either.
 */
function worstStatus(results: EvalResult[]): Pick<ScoreBreakdown, 'conditions' | 'hold'> | undefined {
  let best: { r: EvalResult; key: [number, number] } | null = null;
  for (const r of results) {
    const cs = r.score.conditions;
    if (!cs && !r.score.hold) continue;
    const key: [number, number] = [r.score.success ? 1 : 0, (cs ?? []).filter((c) => c.met).length];
    if (!best || key[0] < best.key[0] || (key[0] === best.key[0] && key[1] < best.key[1])) best = { r, key };
  }
  if (!best) return undefined;
  const out: Pick<ScoreBreakdown, 'conditions' | 'hold'> = {};
  if (best.r.score.conditions) out.conditions = best.r.score.conditions;
  if (best.r.score.hold) out.hold = best.r.score.hold;
  return out;
}

export function aggregateResults(results: EvalResult[], indices: number[] = results.map((_, i) => i)): EvalResult {
  if (results.length === 1) return results[0];
  const sum = (f: (r: EvalResult) => number) => results.reduce((s, r) => s + f(r), 0);
  const counters = { simSteps: sum((r) => r.simSteps), simTime: sum((r) => r.simTime), wallMs: sum((r) => r.wallMs) };
  const integrity = [...new Set(results.flatMap((r) => r.integrity))];
  const nominal = results[0];
  const timedOut = results.find((r) => r.integrity.includes('timeout'));
  if (variationFailed(nominal) || timedOut) {
    const decisive = variationFailed(nominal) ? nominal : timedOut!;
    const out: EvalResult = {
      ...nominal,
      valid: nominal.valid && !timedOut,
      integrity,
      score: { ...nominal.score, fitness: DISQUALIFIED_FITNESS, success: false, disqualified: decisive.score.disqualified ?? { id: `integrity:${decisive.integrity[0] ?? 'invalid-genome'}`, label: 'Rejected by the physics integrity monitor' } },
      fitness: DISQUALIFIED_FITNESS,
      fitnessWorst: DISQUALIFIED_FITNESS,
      ...counters,
    };
    return out;
  }

  const completed = results.filter((r) => !variationFailed(r));
  const floor = Math.min(0, ...completed.map((r) => r.fitness));
  const perVariation = results.map((r) => (variationFailed(r) ? floor : r.fitness));
  const fitness = perVariation.reduce((a, b) => a + b, 0) / results.length;
  const fitnessWorst = Math.min(...perVariation);

  const nc = completed.length;
  const meanC = (f: (r: EvalResult) => number) => completed.reduce((s, r) => s + f(r), 0) / nc;
  const physical = emptyPhysical();
  for (const k of Object.keys(physical) as (keyof PhysicalSummary)[]) {
    if (k === 'displacement') physical.displacement = { x: meanC((r) => r.physical.displacement.x), y: meanC((r) => r.physical.displacement.y) };
    else (physical as unknown as Record<string, number>)[k] = meanC((r) => r.physical[k] as number);
  }
  const behavior = new Array(BEHAVIOR_DIMS).fill(0).map((_, i) => meanC((r) => r.behavior[i] ?? 0));

  // Normalised objectives: every objective seen in a completed variation, failed variations contributing 0.
  const normalized: Record<string, number> = {};
  for (const r of completed) for (const [k, v] of Object.entries(r.score.normalized)) normalized[k] = (normalized[k] ?? 0) + v;
  for (const k of Object.keys(normalized)) normalized[k] /= results.length;

  const metrics = meanRecords(completed.map((r) => r.score.metrics));
  const failed = results.map((r, i) => ({ r, index: indices[i] ?? i })).filter(({ r }) => variationFailed(r));
  metrics[`${ROBUST_METRIC_PREFIX}variations`] = results.length;
  metrics[`${ROBUST_METRIC_PREFIX}failed`] = failed.length;
  for (const { r, index } of failed) metrics[`${ROBUST_METRIC_PREFIX}failed:${index}:${failureReason(r)}`] = 1;

  const score: ScoreBreakdown = {
    fitness,
    objectives: meanRecords(completed.map((r) => r.score.objectives)),
    normalized,
    metrics,
    penalties: meanRecords(completed.map((r) => r.score.penalties)),
    success: results.every((r) => !variationFailed(r) && r.score.success),
    disqualified: null,
  };
  const worst = worstStatus(results);
  if (worst?.conditions) score.conditions = worst.conditions;
  if (worst?.hold) score.hold = worst.hold;
  const out: EvalResult = {
    genomeId: nominal.genomeId,
    challengeId: nominal.challengeId,
    valid: true,
    integrity,
    score,
    fitness,
    fitnessWorst,
    physical,
    behavior,
    ...counters,
  };
  const replay = results.find((r) => r.replay)?.replay;
  if (replay) out.replay = replay;
  return out;
}

// ───────────────────────────── public entry points ─────────────────────────────

/**
 * Time-sliceable evaluation. Yields the running step count every `yieldEvery`
 * steps; returns the EvalResult. Calling `.return()` on the generator disposes
 * the active simulation (cancellation).
 *
 * `variation: 'all'` runs variations 0..count-1 (0 = nominal) and aggregates
 * (mean fitness, worst fitness, mean objectives/metrics/behaviour, success only
 * if all succeed; a failed non-nominal variation scores a floor instead of
 * invalidating the result — see aggregateResults). With `record`, the replay of
 * the nominal variation (index 0) is attached.
 */
export function* evaluateGenomeSteps(
  deps: EvalDeps, spec: ChallengeSpec, genome: Genome, opts: EvalOptions, env: EvalEnv = {},
): Generator<number, EvalResult, void> {
  const now = env.now ?? defaultNow;
  const t0 = now();
  let challengeId = '';
  try { challengeId = spec && typeof spec.id === 'string' ? spec.id : ''; } catch { /* hostile spec object */ }
  // D14: never trust the genome object itself. A plain-data snapshot (structured clone) evaluates every
  // accessor exactly once, here, inside a try: Proxies / throwing getters become a well-formed invalid
  // result, and the genome cannot change under the simulation.
  let snapshot: Genome;
  try {
    snapshot = cloneGenome(genome);
    if (!snapshot || typeof snapshot !== 'object' || !Array.isArray(snapshot.parts) || !Array.isArray(snapshot.joints)) {
      return invalidResult(snapshot, challengeId, ['invalid-genome'], { id: 'runtime:malformed', label: 'Malformed genome' });
    }
  } catch (e) {
    return invalidResult(null, challengeId, ['invalid-genome'], { id: 'runtime:malformed', label: `Malformed genome: ${errMsg(e)}` });
  }
  genome = snapshot;
  const ctx: VariationCtx = {
    deps, spec, genome, opts, now,
    deadline: opts.maxWallMs != null && opts.maxWallMs > 0 ? t0 + opts.maxWallMs : Infinity,
    yieldEvery: Math.max(1, env.yieldEvery ?? 128),
  };

  // Variation list (count may be changed by the difficulty patch).
  let indices: number[];
  if (opts.variation === 'all') {
    let count = 1;
    try {
      const nominal = deps.resolveChallenge(spec, { seed: opts.seed, variationIndex: 0, difficulty: opts.difficulty });
      count = Math.max(1, Math.floor(nominal.variations?.count ?? 1));
      if (deps.validateGenome) {
        const issues = safeValidate(deps, genome, nominal);
        if (issues) return issues;
      }
    } catch (e) {
      return invalidResult(genome, challengeId, ['invalid-genome'], { id: 'runtime:resolve-failed', label: `Challenge could not be resolved: ${errMsg(e)}` });
    }
    indices = Array.from({ length: count }, (_, i) => i);
  } else {
    const vi = Math.max(0, Math.floor(opts.variation ?? 0));
    indices = [vi];
    if (deps.validateGenome) {
      try {
        // `validateNominal`: validate as the 'all' path does (against variation 0), so a variation run alone
        // reproduces its part of a robust evaluation (staged robust evaluation).
        const against = opts.validateNominal ? 0 : vi;
        const nominal = deps.resolveChallenge(spec, { seed: opts.seed, variationIndex: against, difficulty: opts.difficulty });
        const issues = safeValidate(deps, genome, nominal);
        if (issues) return issues;
      } catch { /* resolve failure reported by runVariation */ }
    }
  }

  const results: EvalResult[] = [];
  for (let k = 0; k < indices.length; k++) {
    const r = yield* runVariation(ctx, indices[k], !!opts.record && k === 0);
    results.push(r);
    // Stop early only when the outcome is already decided: the nominal variation failed (invalid or disqualified:
    // the result is that of the nominal run), or the wall-clock budget ran out (the evaluation is incomplete and
    // later variations would time out at once). A failed non-nominal variation just scores the floor.
    if ((k === 0 && variationFailed(r)) || r.integrity.includes('timeout')) break;
    if (k < indices.length - 1) yield results.reduce((s, x) => s + x.simSteps, 0);
  }
  const agg = aggregateResults(results, indices.slice(0, results.length));
  return indices.length > 1 ? { ...agg, wallMs: now() - t0 } : agg;
}

/** Plain-data copy of a genome (accessors evaluated once; Proxies / functions / throwing getters throw here). */
function cloneGenome(g: unknown): Genome {
  if (!g || typeof g !== 'object') return g as Genome;
  if (typeof structuredClone === 'function') return structuredClone(g) as Genome;
  return JSON.parse(JSON.stringify(g)) as Genome;
}

function safeValidate(deps: EvalDeps, genome: Genome, resolved: ChallengeSpec): EvalResult | null {
  try {
    const issues = deps.validateGenome!(genome, genomeContextFor(resolved));
    const err = issues.find((i) => i.severity === 'error');
    if (err) return invalidResult(genome, resolved.id, ['invalid-genome'], { id: `genome:${err.code}`, label: err.message });
    return null;
  } catch (e) {
    return invalidResult(genome, resolved.id, ['invalid-genome'], { id: 'runtime:validate-failed', label: errMsg(e) });
  }
}

/** Drive a step generator to completion synchronously. */
export function runToCompletion<T>(gen: Generator<unknown, T, void>): T {
  for (;;) {
    const r = gen.next();
    if (r.done) return r.value;
  }
}

/** Synchronous evaluation of one genome. Never throws for bad genomes. */
export function evaluateGenome(
  deps: EvalDeps, spec: ChallengeSpec, genome: Genome, opts: EvalOptions, env?: EvalEnv,
): EvalResult {
  return runToCompletion(evaluateGenomeSteps(deps, spec, genome, opts, env));
}

/** Transferable buffers of a result (its replay arrays). */
export function resultTransferables(r: EvalResult): ArrayBuffer[] {
  const out: ArrayBuffer[] = [];
  const add = (a?: Float32Array) => { if (a && a.buffer instanceof ArrayBuffer && !out.includes(a.buffer)) out.push(a.buffer); };
  if (r.replay) { add(r.replay.transforms); add(r.replay.energy); add(r.replay.jointState); }
  return out;
}
