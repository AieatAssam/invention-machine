/**
 * Shared helpers for the experiment scripts (scripts/experiments/*).
 *
 * Everything here runs the REAL stack: Rapier2D physics via the runtime's
 * MainThreadBackend, the real genome operators and the real evolution engine.
 * No numbers in docs/EVOLUTION.md are produced anywhere else.
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import {
  type AlgorithmId, type ChallengeSpec, type EvalResult, type Evaluator, type EvolutionConfig, type Genome,
  type GenomeContext,
} from '../../src/core';
import { validateChallenge } from '../../src/challenge';
import { compareAlgorithms, behavioralDiversity, type RunRecord, type CurvePoint } from '../../src/evolution';
import { genomeOps, loopCount, motorCount, PARAMETER_OPERATORS, TOPOLOGY_OPERATORS } from '../../src/genome';
import { MainThreadBackend, defaultEvalSeed } from '../../src/runtime';
import { realRuntimeDeps } from '../../src/runtime/deps.real';

// ───────────────────────────── challenges ─────────────────────────────

let allChallenges: readonly ChallengeSpec[] | null = null;

/** Load a built-in challenge by id (seed set first; the full library when it imports cleanly). */
export async function loadChallenge(id: string): Promise<ChallengeSpec> {
  const seed = await import('../../src/challenges/seed/index');
  let spec: ChallengeSpec | undefined = seed.SEED_CHALLENGES.find((c: ChallengeSpec) => c.id === id);
  if (!spec) {
    if (!allChallenges) {
      try { allChallenges = (await import('../../src/challenges/index')).ALL_CHALLENGES; } catch (e) {
        throw new Error(`challenge library failed to import (${(e as Error).message}); only seed challenges available`);
      }
    }
    spec = allChallenges.find((c) => c.id === id);
  }
  if (!spec) throw new Error(`unknown challenge '${id}'`);
  const v = validateChallenge(spec);
  if (!v.ok || !v.spec) throw new Error(`challenge '${id}' failed validation: ${v.issues.map((i) => i.message).join('; ')}`);
  return v.spec;
}

/** Same seed derivation as the runtime (ExperimentController / runHeadless). */
export function evalSeedFor(seed: number): number {
  return defaultEvalSeed({ seed } as EvolutionConfig);
}

/** Genome context exactly as runHeadless builds it. */
export function contextFor(spec: ChallengeSpec, evalSeed: number): GenomeContext {
  const nominal = realRuntimeDeps.resolveChallenge(spec, { seed: evalSeed, variationIndex: 0 });
  return { build: nominal.build, mounts: nominal.mounts };
}

// ───────────────────────────── topology ─────────────────────────────

export interface Topology {
  parts: number; joints: number; motors: number; loops: number; gears: number; sensors: number; controllers: number;
  partKinds: Record<string, number>;
  jointKinds: Record<string, number>;
}

export function topology(g: Genome, ctx: GenomeContext): Topology {
  const partKinds: Record<string, number> = {};
  for (const p of g.parts) partKinds[p.kind] = (partKinds[p.kind] ?? 0) + 1;
  const jointKinds: Record<string, number> = {};
  for (const j of g.joints) {
    const k = j.kind + ((j as { motor?: unknown }).motor ? '*' : '');
    jointKinds[k] = (jointKinds[k] ?? 0) + 1;
  }
  return {
    parts: g.parts.length, joints: g.joints.length, motors: motorCount(g),
    loops: loopCount(g, new Map(ctx.mounts.map((m) => [m.id, m]))),
    gears: g.gears.length, sensors: g.sensors.length, controllers: g.controllers.length,
    partKinds, jointKinds,
  };
}

const sortedCounts = (r: Record<string, number>) => Object.keys(r).sort().map((k) => `${k}${r[k]}`).join(',');

/**
 * Structural signature: the multiset of part kinds, the multiset of joint kinds
 * (motorised joints marked `*`), gear-coupling count and closed-loop count.
 * Two genomes with different signatures differ in topology, not just parameters.
 */
export function signature(g: Genome, ctx: GenomeContext): string {
  const t = topology(g, ctx);
  return `P[${sortedCounts(t.partKinds)}] J[${sortedCounts(t.jointKinds)}] G${t.gears} L${t.loops}`;
}

/** Operator class of an engine birth operator string. */
export function operatorClass(op: string): { crossover: boolean; mutation: string; cls: 'parameter' | 'topology' | 'mixed' | 'random' | 'other' } {
  if (op === 'random' || op === 'random:dedup' || op === 'immigrant' || op === 'seed') return { crossover: false, mutation: op, cls: 'random' };
  const crossover = op.startsWith('crossover+');
  const m = crossover ? op.slice('crossover+'.length) : op;
  const name = m.startsWith('mutate:') ? m.slice('mutate:'.length) : m;
  if (name in PARAMETER_OPERATORS) return { crossover, mutation: name, cls: 'parameter' };
  if (name in TOPOLOGY_OPERATORS) return { crossover, mutation: name, cls: 'topology' };
  if (name === 'mutate') return { crossover, mutation: 'mutate', cls: 'mixed' };
  // composite mutation arm, labelled with the operators it applied (e.g. mutate:addPart+perturbPose)
  const parts = name.split('+');
  if (m.startsWith('mutate:') && parts.length > 1 && parts.every((p) => p in PARAMETER_OPERATORS || p in TOPOLOGY_OPERATORS)) {
    const cls = parts.every((p) => p in PARAMETER_OPERATORS) ? 'parameter' : parts.every((p) => p in TOPOLOGY_OPERATORS) ? 'topology' : 'mixed';
    return { crossover, mutation: 'mutate', cls };
  }
  if (name === 'none') return { crossover, mutation: 'mutate', cls: 'mixed' };
  return { crossover, mutation: name, cls: 'other' };
}

// ───────────────────────────── recording evaluator ─────────────────────────────

export interface Rec {
  id: string; parents: string[]; generation: number; operator: string;
  fitness: number; valid: boolean; success: boolean; sig: string; topo: Topology; behavior: number[];
}

/** Wraps the real evaluator and records every genome it sees (in evaluation order, one batch per generation). */
export class RecordingEvaluator implements Evaluator {
  readonly batches: Rec[][] = [];
  readonly byId = new Map<string, Rec>();
  best: { genome: Genome; result: EvalResult } | null = null;
  constructor(private readonly inner: Evaluator, private readonly ctx: GenomeContext) {}
  async evaluate(genomes: Genome[], signal?: AbortSignal): Promise<EvalResult[]> {
    const res = await this.inner.evaluate(genomes, signal);
    const batch: Rec[] = genomes.map((g, i) => {
      const r = res[i];
      const usable = r.valid && !r.score.disqualified && Number.isFinite(r.fitness);
      const rec: Rec = {
        id: g.id, parents: [...(g.lineage?.parents ?? [])], generation: g.lineage?.generation ?? 0, operator: g.lineage?.operator ?? '?',
        fitness: usable ? r.fitness : Number.NEGATIVE_INFINITY, valid: usable, success: usable && r.score.success,
        sig: signature(g, this.ctx), topo: topology(g, this.ctx), behavior: r.behavior,
      };
      this.byId.set(g.id, rec);
      if (usable && (!this.best || r.fitness > this.best.result.fitness)) this.best = { genome: g, result: r };
      return rec;
    });
    this.batches.push(batch);
    return res;
  }
}

// ───────────────────────────── one experiment cell ─────────────────────────────

export interface CellSpec {
  challenge: string; algorithm: AlgorithmId; seed: number; pop: number; budget: number; robust: boolean;
  config?: Partial<EvolutionConfig>;
}
export const cellKey = (c: Pick<CellSpec, 'challenge' | 'algorithm' | 'seed'>) => `${c.challenge}|${c.algorithm}|${c.seed}`;

export interface OpStat { births: number; improved: number; topoChanged: number; valid: number }
export interface GenSummary {
  g: number; evals: number; n: number; batchBest: number; bestEver: number; validFrac: number; successFrac: number;
  parts: number; joints: number; motors: number; loops: number; gears: number;
  partKinds: Record<string, number>; jointKinds: Record<string, number>;
  distinctSigs: number; behDiv: number; coverageCum: number;
  ops: Record<string, OpStat>;
}
export interface CellResult extends CellSpec {
  key: string; evalSeed: number;
  curve: CurvePoint[];
  /** Best-ever fitness at ≤ budget evaluations (the comparison statistic). */
  finalBest: number;
  gen0Best: number;
  evaluations: number;
  success: boolean;
  evaluationsToSuccess: number | null;
  gens: GenSummary[];
  gen0Signatures: string[];
  champion: {
    fitness: number; success: boolean; sig: string; operator: string; generation: number;
    inGen0: boolean; rootSigs: string[]; lineageDepth: number; lineageTopoChanges: number; lineageOps: string[];
    topo: Topology; genome: Genome; behavior: number[];
  } | null;
  /** FNV-1a hash over the float64 bits of every evaluated fitness and behaviour value, in evaluation order. */
  evalHash: string;
  wallMs: number;
}

export const ME_DIMS: [number, number] = [0, 3];
export const ME_RES = 12;
const cellOf = (b: number[]) => {
  const x = Math.min(ME_RES - 1, Math.max(0, Math.floor((b[ME_DIMS[0]] ?? 0) * ME_RES)));
  const y = Math.min(ME_RES - 1, Math.max(0, Math.floor((b[ME_DIMS[1]] ?? 0) * ME_RES)));
  return y * ME_RES + x;
};

export function bestAt(curve: CurvePoint[], evals: number): number {
  let v = Number.NEGATIVE_INFINITY;
  for (const p of curve) { if (p.evaluations <= evals) v = p.best; else break; }
  return v;
}

const r6 = (x: number) => (Number.isFinite(x) ? Math.round(x * 1e6) / 1e6 : x);

export async function runCell(c: CellSpec): Promise<CellResult> {
  const t0 = Date.now();
  const spec = await loadChallenge(c.challenge);
  const evalSeed = evalSeedFor(c.seed);
  const ctx = contextFor(spec, evalSeed);
  const backend = new MainThreadBackend(realRuntimeDeps, { perfMode: 'max', sliceMs: Infinity });
  let rec: RecordingEvaluator | null = null;
  // GA/novelty breed populationSize − elites per generation; give every algorithm enough generations to reach the budget.
  const generations = Math.ceil((3 * Math.max(0, c.budget - c.pop)) / (2 * c.pop)) + 4;
  let run: RunRecord;
  try {
    const res = await compareAlgorithms({
      algorithms: [c.algorithm], seeds: [c.seed], generations, evaluationBudget: c.budget,
      config: { populationSize: c.pop, ...(c.config ?? {}) },
      ops: genomeOps, ctx,
      makeEvaluator: () => (rec = new RecordingEvaluator(backend.bind(spec, { seed: evalSeed, variation: c.robust ? 'all' : 0 }), ctx)),
    });
    run = res.summaries[0].runs[0];
  } finally { backend.dispose(); }
  const R = rec as unknown as RecordingEvaluator;

  // per-generation summaries
  const cells = new Set<number>();
  const gens: GenSummary[] = [];
  let evals = 0;
  R.batches.forEach((batch, g) => {
    evals += batch.length;
    const valid = batch.filter((b) => b.valid);
    for (const v of valid) cells.add(cellOf(v.behavior));
    const partKinds: Record<string, number> = {};
    const jointKinds: Record<string, number> = {};
    for (const b of batch) {
      for (const [k, n] of Object.entries(b.topo.partKinds)) partKinds[k] = (partKinds[k] ?? 0) + n;
      for (const [k, n] of Object.entries(b.topo.jointKinds)) jointKinds[k] = (jointKinds[k] ?? 0) + n;
    }
    const ops: Record<string, OpStat> = {};
    for (const b of batch) {
      const o = (ops[b.operator] ??= { births: 0, improved: 0, topoChanged: 0, valid: 0 });
      o.births++;
      if (b.valid) o.valid++;
      const parents = b.parents.map((p) => R.byId.get(p)).filter((p): p is Rec => !!p);
      if (parents.length) {
        const pf = Math.max(...parents.map((p) => p.fitness));
        if (b.valid && b.fitness > pf) o.improved++;
        if (parents.every((p) => p.sig !== b.sig)) o.topoChanged++;
      }
    }
    const meanOf = (f: (r: Rec) => number) => batch.reduce((s, r) => s + f(r), 0) / Math.max(1, batch.length);
    gens.push({
      g, evals, n: batch.length,
      batchBest: r6(valid.length ? Math.max(...valid.map((v) => v.fitness)) : Number.NaN),
      bestEver: r6(run.curve[g]?.best ?? Number.NaN),
      validFrac: r6(valid.length / batch.length), successFrac: r6(batch.filter((b) => b.success).length / batch.length),
      parts: r6(meanOf((r) => r.topo.parts)), joints: r6(meanOf((r) => r.topo.joints)), motors: r6(meanOf((r) => r.topo.motors)),
      loops: r6(meanOf((r) => r.topo.loops)), gears: r6(meanOf((r) => r.topo.gears)),
      partKinds, jointKinds,
      distinctSigs: new Set(batch.map((b) => b.sig)).size,
      behDiv: r6(behavioralDiversity(valid.map((v) => v.behavior))),
      coverageCum: r6(cells.size / (ME_RES * ME_RES)),
      ops,
    });
  });

  const gen0 = R.batches[0] ?? [];
  const gen0Sigs = new Set(gen0.map((b) => b.sig));
  let champion: CellResult['champion'] = null;
  if (R.best) {
    const crec = R.byId.get(R.best.genome.id) as Rec;
    // walk the champion's lineage (first parent = primary line; collect all gen-0 roots)
    const roots = new Set<string>();
    const stack = [crec.id];
    const seen = new Set<string>();
    while (stack.length) {
      const id = stack.pop() as string;
      if (seen.has(id)) continue;
      seen.add(id);
      const r = R.byId.get(id);
      if (!r) continue;
      if (!r.parents.length) { roots.add(r.sig); continue; }
      stack.push(...r.parents);
    }
    const lineageOps: string[] = [];
    let depth = 0, topoChanges = 0;
    for (let cur: Rec | undefined = crec; cur && cur.parents.length; ) {
      const parent = R.byId.get(cur.parents[0]);
      lineageOps.push(cur.operator);
      depth++;
      if (parent && cur.parents.map((p) => R.byId.get(p)).every((p) => !p || p.sig !== cur!.sig)) topoChanges++;
      cur = parent;
    }
    champion = {
      fitness: r6(crec.fitness), success: crec.success, sig: crec.sig, operator: crec.operator, generation: crec.generation,
      inGen0: gen0Sigs.has(crec.sig), rootSigs: [...roots], lineageDepth: depth, lineageTopoChanges: topoChanges,
      lineageOps: lineageOps.reverse(), topo: crec.topo, genome: R.best.genome, behavior: crec.behavior.map(r6),
    };
  }
  return {
    ...c, key: cellKey(c), evalSeed,
    curve: run.curve.map((p) => ({ ...p, best: r6(p.best) })),
    finalBest: r6(bestAt(run.curve, c.budget)),
    gen0Best: r6(run.curve[0]?.best ?? Number.NaN),
    evaluations: run.evaluations, success: run.success, evaluationsToSuccess: run.evaluationsToSuccess,
    gens, gen0Signatures: [...gen0Sigs], champion, evalHash: evalHash(R.batches), wallMs: Date.now() - t0,
  };
}

// ───────────────────────────── JSONL store ─────────────────────────────

export function readCells(path: string): Map<string, CellResult> {
  const out = new Map<string, CellResult>();
  if (!existsSync(path)) return out;
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { const c = JSON.parse(line) as CellResult; out.set(c.key, c); } catch { /* torn line from a killed run: ignore */ }
  }
  return out;
}

export function appendCell(path: string, c: CellResult): void {
  // One write call per line (O_APPEND): safe with two concurrent shard processes.
  appendFileSync(path, JSON.stringify(c, (_, v) => (typeof v === 'number' && !Number.isFinite(v) ? null : v)) + '\n');
}

// ───────────────────────────── CLI helpers ─────────────────────────────

export function parseArgs(argv: string[]): { get: (k: string, d?: string) => string | undefined; has: (k: string) => boolean } {
  return {
    get: (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 && i + 1 < argv.length ? argv[i + 1] : d; },
    has: (k) => argv.includes(`--${k}`),
  };
}

export function seedList(n: number, base = 1): number[] { return Array.from({ length: n }, (_, i) => base + i); }

/** FNV-1a over the float64 bit patterns of all fitness + behaviour values (evaluation order). */
export function evalHash(batches: Rec[][]): string {
  let h = 0x811c9dc5;
  const dv = new DataView(new ArrayBuffer(8));
  const mix = (x: number) => { dv.setFloat64(0, x); for (let i = 0; i < 8; i++) { h ^= dv.getUint8(i); h = Math.imul(h, 0x01000193); } };
  for (const b of batches) for (const r of b) { mix(r.fitness); for (const v of r.behavior) mix(v); }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** Hex of a float64 — for bitwise comparisons. */
export function f64hex(x: number): string {
  const b = new DataView(new ArrayBuffer(8));
  b.setFloat64(0, x);
  return b.getBigUint64(0).toString(16).padStart(16, '0');
}
