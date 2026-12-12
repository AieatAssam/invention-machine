/**
 * Default-settings benchmark on the PRODUCT PATH (docs/EVOLUTION.md §G).
 *
 * What a user gets after pressing Start in the lab with default settings: the lab store's config
 * (DEFAULT_EVOLUTION_CONFIG via normalizeConfig), robust evaluation when the challenge declares more than one
 * variation (`robustDefault`, src/app/state/labStore.ts — every built-in challenge does), the evaluation seed
 * `defaultEvalSeed`, the nominal `genomeContextFor` context, the real genome operators and real Rapier physics,
 * and the controller's champion re-check (every new best is re-evaluated over all variations; that work shares
 * the worker pool, so its cost is charged here).
 *
 *   npx tsx tests/experiments/defaults-bench.ts --arms baseline,new --challenges crate-lift,sprint --seeds 5 --shard 0/3
 *   npx tsx tests/experiments/defaults-bench.ts --analyze-only --arms baseline,new
 *
 * Budget: physics steps (every variation run and every champion re-check counted), fixed per challenge so that
 * results do not depend on machine load. Wall clock is reported two ways: measured single-thread milliseconds
 * (noisy on a shared VM) and a MODEL of the lab's wall clock with W workers (per generation: list-scheduling of the
 * measured per-candidate times on W workers + the measured main-thread engine time).
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { ChallengeSpec, EvalResult, EvaluationHints, Evaluator, EvolutionConfig, Genome, GenerationReport } from '../../src/core';
import { DEFAULT_EVOLUTION_CONFIG } from '../../src/core';
import { createEngine, normalizeConfig } from '../../src/evolution';
import { genomeOps } from '../../src/genome';
import { MainThreadBackend, PARTIAL_METRIC, defaultEvalSeed, evaluateStaged, genomeContextFor, stagingActive } from '../../src/runtime';
import { realRuntimeDeps } from '../../src/runtime/deps.real';
import { loadChallenge, parseArgs } from '../../scripts/experiments/lib';
import { bootstrapCI, holm, signTestTwoSided, wilcoxonTwoSided } from './paired-study';

// ───────────────────────────── arms ─────────────────────────────

export interface Arm {
  /** Engine configuration overrides on top of the CURRENT DEFAULT_EVOLUTION_CONFIG (none = product default). */
  config?: Partial<EvolutionConfig>;
  /** Robust evaluation: 'default' = the lab's robustDefault (variations.count > 1). */
  robust: boolean | 'default';
  /** Pin the full config (used for the frozen baseline so it stays the old defaults after the change). */
  pinned?: Partial<EvolutionConfig>;
  workers?: number;
  /** Robust mode: staged evaluation and the nominal-only champion replay (the controller since 2026-12-12). */
  staged?: boolean;
}

/** The defaults as they were before 2026-12-12 (frozen here so the baseline is reproducible after the change). */
export const OLD_DEFAULTS: EvolutionConfig = {
  algorithm: 'ga', seed: 1, populationSize: 32, elitism: 4, tournamentSize: 3, crossoverRate: 0.3, mutationStrength: 0.35,
  adaptiveMutation: true, speciation: false, speciesThreshold: 0.35, islands: 1, migrationInterval: 8, migrationCount: 2,
  stagnationLimit: 12, noveltyK: 10, noveltyWeight: 0.5, mapElitesDims: [0, 3], mapElitesResolution: 12, paretoObjectives: [],
  tieBreak: false, minImprovement: 0,
};

export const ARMS: Record<string, Arm> = {
  /** Old product default: old config, robust on every built-in challenge. */
  baseline: { pinned: OLD_DEFAULTS, robust: 'default' },
  /** Old config, nominal evaluation only (what tests/experiments measure). */
  'old-nominal': { pinned: OLD_DEFAULTS, robust: false },
  /** Current product default (whatever DEFAULT_EVOLUTION_CONFIG and robustDefault are now, staged robust evaluation). */
  current: { robust: 'default', staged: true },
  /** Screening candidates (pinned, so later default changes do not alter them). */
  'cand-a': { pinned: { ...OLD_DEFAULTS, tieBreak: true, minImprovement: 0.005, stagnationLimit: 8 }, robust: 'default', staged: true },
  /** cand-b as first measured: tie-break also between unsuccessful candidates (engine before the success gate). */
  'cand-b': { pinned: { ...OLD_DEFAULTS, tieBreak: true, minImprovement: 0.005, stagnationLimit: 8, populationSize: 24, elitism: 3 }, robust: 'default', staged: true },
  /** The new defaults of 2026-12-12 (= cand-b's config, run with the success-gated tie-break). Pinned. */
  new: { pinned: { ...OLD_DEFAULTS, tieBreak: true, minImprovement: 0.005, stagnationLimit: 8, populationSize: 24, elitism: 3 }, robust: 'default', staged: true },
  /** Old config with staged robust evaluation only (isolates the runtime change). */
  'old-staged': { pinned: OLD_DEFAULTS, robust: 'default', staged: true },
  'current-nominal': { robust: false },
};

/** Ad-hoc arm from JSON: --arm-json '{"name":"x","config":{...},"robust":false}'. */
function armFromArgs(a: ReturnType<typeof parseArgs>): void {
  const j = a.get('arm-json', '') as string;
  if (!j) return;
  const list = (JSON.parse(j) as (Arm & { name: string })[]);
  for (const x of Array.isArray(list) ? list : [list]) ARMS[x.name] = x;
}

// ───────────────────────────── budgets ─────────────────────────────

/** Physics-step budget per challenge (≈ what a 4-worker lab simulates in a few minutes on the old defaults). */
export const DEFAULT_CHALLENGES = ['crate-lift', 'sprint', 'trans-crank-lift', 'civil-off-centre-load', 'energy-cost-of-transport', 'handling-stack'];
export const DEFAULT_STEP_BUDGET = 6_000_000;

// ───────────────────────────── one run ─────────────────────────────

export interface CurvePt {
  gen: number; evals: number; sims: number; steps: number; cpuMs: number; wallW: number;
  best: number; champRobust: number; champSuccess: boolean; nominalSuccess: boolean;
}
export interface ChampionChange { gen: number; steps: number; wallW: number; fitness: number; robust: number; robustSuccess: boolean; trainSuccess: boolean }
export interface BenchRun {
  key: string; arm: string; challenge: string; seed: number; robust: boolean; config: EvolutionConfig; stepBudget: number; workers: number;
  curve: CurvePt[]; champions: ChampionChange[];
  offspring: { total: number; invalid: number; invalidGenome: number; integrity: number; disqualified: number; neutral: number; nearIdentical: number; better: number; immigrants: number; dedupRandom: number };
  invalidReasons: Record<string, number>;
  wallMs: number;
}

export const runKey = (arm: string, challenge: string, seed: number, budget: number) => `${arm}|${challenge}|${seed}|s${budget}`;

/** List-schedule task durations (input order) on W workers; returns the makespan. */
export function makespan(durations: number[], W: number): number {
  const free = new Array(Math.max(1, W)).fill(0);
  for (const d of durations) {
    let k = 0;
    for (let i = 1; i < free.length; i++) if (free[i] < free[k]) k = i;
    free[k] += d;
  }
  return Math.max(...free);
}

export async function runBench(armName: string, arm: Arm, challenge: string, seed: number, stepBudget: number, workers = 4): Promise<BenchRun> {
  const t0 = Date.now();
  const spec: ChallengeSpec = await loadChallenge(challenge);
  const config = normalizeConfig({ ...(arm.pinned ?? {}), ...(arm.config ?? {}), seed });
  const robust = arm.robust === 'default' ? (spec.variations?.count ?? 0) > 1 : arm.robust;
  const evalSeed = defaultEvalSeed(config);
  const nominal = realRuntimeDeps.resolveChallenge(spec, { seed: evalSeed, variationIndex: 0 });
  const ctx = genomeContextFor(nominal);
  const backend = new MainThreadBackend(realRuntimeDeps, { perfMode: 'max', sliceMs: Infinity });
  const binding = backend.bind(spec, { seed: evalSeed, variation: robust ? 'all' : 0 });
  const W = arm.workers ?? workers;

  let steps = 0, sims = 0, cpuMs = 0, wallW = 0, evalMs = 0;
  let batchDurations: number[] = [];
  let carryDurations: number[] = []; // champion checks queued onto the next generation
  const variationsOf = (r: EvalResult) => Math.max(1, r.score.metrics?.['robust:variations'] ?? 1);
  const variationCount = Math.max(1, Math.floor(nominal.variations?.count ?? 1));
  const staged = !!arm.staged && robust && variationCount > 1;
  const evaluator: Evaluator = {
    async evaluate(genomes: Genome[], signal?: AbortSignal, hints?: EvaluationHints) {
      const te = Date.now();
      const rs = staged && stagingActive(variationCount, hints)
        ? await evaluateStaged((gs, o, sg, cb) => binding.evaluateWith(gs, o, sg, cb), genomes, variationCount, hints!, signal)
        : await binding.evaluate(genomes, signal);
      evalMs += Date.now() - te;
      for (const r of rs) {
        steps += r.simSteps; cpuMs += r.wallMs; batchDurations.push(r.wallMs);
        sims += robust && !r.score.metrics?.[PARTIAL_METRIC] ? (r.valid || r.score.disqualified ? variationsOf(r) : 1) : 1;
      }
      return rs;
    },
  };
  const engine = createEngine(config, genomeOps, ctx, evaluator);

  const fit = new Map<string, number>();
  const genomes = new Map<string, Genome>();
  const curve: CurvePt[] = [];
  const champions: ChampionChange[] = [];
  const off = { total: 0, invalid: 0, invalidGenome: 0, integrity: 0, disqualified: 0, neutral: 0, nearIdentical: 0, better: 0, immigrants: 0, dedupRandom: 0 };
  const invalidReasons: Record<string, number> = {};
  let champId = '', champRobust = 0, champSuccess = false;

  const onReport = async (rep: GenerationReport, isInit: boolean, engineMs: number) => {
    const byId = new Map(rep.population.map((p) => [p.genome.id, p]));
    // offspring statistics: the batch is every birth of this generation (results in rep.births)
    for (const b of rep.births) {
      if (b.operator === 'migration') continue;
      fit.set(b.id, b.fitness);
      const ind = byId.get(b.id);
      if (ind) genomes.set(b.id, ind.genome);
      if (isInit) continue;
      off.total++;
      if (b.operator === 'immigrant') off.immigrants++;
      if (b.operator === 'random:dedup') off.dedupRandom++;
      const usable = b.fitness > -1e5;
      if (!usable) {
        off.invalid++;
      }
      const pf = b.parents.map((p) => fit.get(p)).filter((x): x is number => x !== undefined);
      if (pf.length && usable) {
        const best = Math.max(...pf);
        if (Math.abs(b.fitness - best) <= 1e-9) off.neutral++;
        if (b.fitness > best + 1e-9) off.better++;
      }
    }
    // structural near-identity (only for children that survived into the population, where we hold the genome)
    if (!isInit) for (const b of rep.births) {
      const ind = byId.get(b.id);
      const par = b.parents.map((p) => genomes.get(p)).find(Boolean);
      if (ind && par && genomeOps.distance(ind.genome, par) < 0.02) off.nearIdentical++;
    }
    // champion re-check (the controller re-evaluates every new best over all variations, with a replay)
    const best = rep.best;
    if (best && best.result.valid && best.genome.id !== champId && (rep.events.includes('new-best') || isInit)) {
      champId = best.genome.id;
      let check: EvalResult;
      let share = 1;
      if (robust) {
        check = best.result; // identical deterministic evaluation; only its cost is charged
        if (staged) share = 1 / variationsOf(check); // controller re-simulates only the nominal variation (replay)
      } else {
        [check] = await binding.evaluateWith([best.genome], { variation: 'all' });
      }
      steps += check.simSteps * share; cpuMs += check.wallMs * share; carryDurations.push(check.wallMs * share);
      champRobust = check.fitness; champSuccess = !!check.score.success;
      champions.push({ gen: rep.stats.generation, steps, wallW: 0, fitness: best.result.fitness, robust: champRobust, robustSuccess: champSuccess, trainSuccess: !!best.result.score.success });
    }
    wallW += makespan(batchDurations, W) + engineMs;
    batchDurations = carryDurations; carryDurations = [];
    if (champions.length && champions[champions.length - 1].wallW === 0) champions[champions.length - 1].wallW = wallW;
    curve.push({
      gen: rep.stats.generation, evals: rep.stats.evaluations, sims, steps, cpuMs, wallW,
      best: rep.stats.bestEver, champRobust, champSuccess, nominalSuccess: !!(best && best.result.score.success),
    });
  };

  try {
    // invalid-reason accounting needs the raw results: wrap once more
    const inner = evaluator.evaluate.bind(evaluator);
    evaluator.evaluate = async (gs, signal, hints) => {
      const rs = await inner(gs, signal, hints);
      for (const r of rs) {
        if (r.valid && !r.score.disqualified) continue;
        const id = r.score.disqualified?.id ?? `integrity:${r.integrity[0] ?? '?'}`;
        const key = id.startsWith('genome:') ? id : id.startsWith('integrity:') ? id : `dq:${id}`;
        invalidReasons[key] = (invalidReasons[key] ?? 0) + 1;
        if (id.startsWith('genome:') || id.startsWith('runtime:')) off.invalidGenome++;
        else if (id.startsWith('integrity:')) off.integrity++;
        else off.disqualified++;
      }
      return rs;
    };
    let tg = Date.now(); evalMs = 0;
    let rep = await engine.init();
    await onReport(rep, true, Math.max(0, Date.now() - tg - evalMs));
    while (steps < stepBudget) {
      tg = Date.now(); evalMs = 0;
      rep = await engine.step();
      await onReport(rep, false, Math.max(0, Date.now() - tg - evalMs));
      if (rep.stats.generation > 2000) break;
    }
  } finally { backend.dispose(); }
  return {
    key: runKey(armName, challenge, seed, stepBudget), arm: armName, challenge, seed, robust, config, stepBudget, workers: W,
    curve, champions, offspring: off, invalidReasons, wallMs: Date.now() - t0,
  };
}

// ───────────────────────────── analysis ─────────────────────────────

const fmt = (x: number, d = 3) => (Number.isFinite(x) ? x.toFixed(d) : '—');
const meanOf = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : Number.NaN);
const medianOf = (xs: number[]) => { if (!xs.length) return Number.NaN; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** Value of a curve quantity at the last point with steps ≤ budget (the robust champion score the user sees). */
export function atSteps(run: BenchRun, frac: number, pick: (p: CurvePt) => number): number {
  const lim = run.stepBudget * frac;
  let v = Number.NaN;
  for (const p of run.curve) { if (p.steps <= lim) v = pick(p); else break; }
  return v;
}
export function firstSuccess(run: BenchRun): { steps: number; wall: number; gen: number } | null {
  const c = run.champions.find((x) => x.robustSuccess);
  return c ? { steps: c.steps, wall: c.wallW, gen: c.gen } : null;
}
/** Max champion robust fitness seen up to the budget. */
const bestRobust = (run: BenchRun, frac = 1) => {
  let b = 0;
  for (const c of run.champions) if (c.steps <= run.stepBudget * frac) b = Math.max(b, c.robust);
  return b;
};

export interface ArmSummary {
  arm: string; challenge: string; n: number;
  robustAt: Record<string, number[]>; successRuns: number; stepsToSuccess: number[]; wallToSuccess: number[];
  champChanges: number[]; postSuccessGain: number[]; postSuccessChanges: number[];
  invalidFrac: number; neutralFrac: number; nearIdentFrac: number; betterFrac: number; gensMean: number; wallMean: number;
  simsPerEval: number; evalsMean: number;
}

export function summarise(runs: BenchRun[], arm: string, challenge: string): ArmSummary | null {
  const rs = runs.filter((r) => r.arm === arm && r.challenge === challenge).sort((a, b) => a.seed - b.seed);
  if (!rs.length) return null;
  const fr = ['0.25', '0.5', '1'];
  const robustAt: Record<string, number[]> = {};
  for (const f of fr) robustAt[f] = rs.map((r) => bestRobust(r, Number(f)));
  const succ = rs.map(firstSuccess);
  const post = rs.map((r, i) => {
    const s = succ[i];
    if (!s) return null;
    const at = r.champions.find((c) => c.robustSuccess)!;
    const after = r.champions.filter((c) => c.steps > at.steps);
    return { gain: Math.max(at.robust, ...after.map((c) => c.robust)) - at.robust, changes: after.length };
  });
  const tot = rs.reduce((a, r) => a + r.offspring.total, 0) || 1;
  return {
    arm, challenge, n: rs.length, robustAt,
    successRuns: succ.filter(Boolean).length,
    stepsToSuccess: succ.map((s) => (s ? s.steps : Number.POSITIVE_INFINITY)),
    wallToSuccess: succ.map((s) => (s ? s.wall : Number.POSITIVE_INFINITY)),
    champChanges: rs.map((r) => r.champions.length),
    postSuccessGain: post.filter(Boolean).map((p) => p!.gain),
    postSuccessChanges: post.filter(Boolean).map((p) => p!.changes),
    invalidFrac: rs.reduce((a, r) => a + r.offspring.invalid, 0) / tot,
    neutralFrac: rs.reduce((a, r) => a + r.offspring.neutral, 0) / tot,
    nearIdentFrac: rs.reduce((a, r) => a + r.offspring.nearIdentical, 0) / tot,
    betterFrac: rs.reduce((a, r) => a + r.offspring.better, 0) / tot,
    gensMean: meanOf(rs.map((r) => r.curve[r.curve.length - 1].gen)),
    evalsMean: meanOf(rs.map((r) => r.curve[r.curve.length - 1].evals)),
    simsPerEval: rs.reduce((a, r) => a + r.curve[r.curve.length - 1].sims, 0) / Math.max(1, rs.reduce((a, r) => a + r.curve[r.curve.length - 1].evals, 0)),
    wallMean: meanOf(rs.map((r) => r.curve[r.curve.length - 1].wallW)),
  };
}

/** Paired comparison of B vs A on one per-seed quantity (higher = better). */
export function paired(a: number[], b: number[]) {
  const d = b.map((x, i) => x - a[i]).filter((x) => Number.isFinite(x));
  const wins = d.filter((x) => x > 1e-9).length, losses = d.filter((x) => x < -1e-9).length;
  return { meanDiff: meanOf(d), wins, losses, ties: d.length - wins - losses, pSign: signTestTwoSided(d), pWilcoxon: wilcoxonTwoSided(d), ci: d.length > 1 ? bootstrapCI(d) : [Number.NaN, Number.NaN] as [number, number] };
}

function report(runs: BenchRun[], armA: string, armB: string, challenges: string[]): string {
  const out: string[] = [];
  const row = (s: ArmSummary) => `| ${s.arm} | ${fmt(meanOf(s.robustAt['0.25']))} | ${fmt(meanOf(s.robustAt['0.5']))} | ${fmt(meanOf(s.robustAt['1']))} | ${s.successRuns}/${s.n} | ${fmt(medianOf(s.stepsToSuccess) / 1e6, 2)} | ${fmt(medianOf(s.wallToSuccess) / 1000, 0)} | ${fmt(meanOf(s.champChanges), 1)} | ${fmt(meanOf(s.postSuccessGain))} (${s.postSuccessGain.length}) | ${fmt(meanOf(s.postSuccessChanges), 1)} | ${fmt(s.gensMean, 0)} | ${fmt(s.evalsMean, 0)} | ${fmt(s.simsPerEval, 2)} | ${fmt(100 * s.invalidFrac, 0)} % | ${fmt(100 * s.neutralFrac, 0)} % | ${fmt(100 * s.betterFrac, 1)} % |`;
  const pooledA: number[] = [], pooledB: number[] = [], pooledSA: number[] = [], pooledSB: number[] = [];
  const pvals: number[] = [];
  const lines: string[] = [];
  for (const ch of challenges) {
    // Pair on the seeds both arms have finished (partial data sets can be previewed honestly).
    const seedsOf = (arm: string) => new Set(runs.filter((r) => r.arm === arm && r.challenge === ch).map((r) => r.seed));
    const sa = seedsOf(armA), sb = seedsOf(armB);
    const common = runs.filter((r) => r.challenge === ch && sa.has(r.seed) && sb.has(r.seed));
    const A = summarise(common, armA, ch), B = summarise(common, armB, ch);
    if (!A || !B || A.n !== B.n) continue;
    out.push(`\n**${ch}**\n`, '| arm | robust best @25 % | @50 % | @100 % | robust successes | median Msteps to success | median model s to success (W) | champion changes | gain after 1st success (n) | changes after 1st success | generations | evaluations | simulations / evaluation | invalid offspring | neutral offspring | offspring > parent |', '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|', row(A), row(B));
    const p = paired(A.robustAt['1'], B.robustAt['1']);
    const p50 = paired(A.robustAt['0.5'], B.robustAt['0.5']);
    pvals.push(p.pWilcoxon);
    const sA = A.stepsToSuccess.map((x) => (Number.isFinite(x) ? -x : -1e12)), sB = B.stepsToSuccess.map((x) => (Number.isFinite(x) ? -x : -1e12));
    const ps = paired(sA, sB);
    lines.push(`| ${ch} | ${fmt(p50.meanDiff)} (${p50.wins}/${p50.losses}/${p50.ties}) | ${fmt(p.meanDiff)} [${fmt(p.ci[0])}, ${fmt(p.ci[1])}] | ${p.wins}/${p.losses}/${p.ties} | ${fmt(p.pWilcoxon, 4)} | HOLM | ${ps.wins}/${ps.losses}/${ps.ties} |`);
    pooledA.push(...A.robustAt['1']); pooledB.push(...B.robustAt['1']); pooledSA.push(...sA); pooledSB.push(...sB);
  }
  const hp = holm(pvals);
  out.push(`\n**Paired by seed: ${armB} − ${armA}** (robust champion fitness; success time = earlier success wins, never-succeeded counts as worst)\n`,
    '| challenge | Δ @50 % budget (w/l/t) | Δ @100 % budget [95 % CI] | w/l/t @100 % | Wilcoxon p | Holm | time-to-success w/l/t |', '|---|---|---|---|---|---|---|',
    ...lines.map((l, i) => l.replace('HOLM', fmt(hp[i], 4))));
  const pp = paired(pooledA, pooledB), pps = paired(pooledSA, pooledSB);
  out.push(`\nPooled (descriptive): Δ robust best @100 % ${fmt(pp.meanDiff)}, w/l/t ${pp.wins}/${pp.losses}/${pp.ties}, sign p ${fmt(pp.pSign, 4)}; time-to-success w/l/t ${pps.wins}/${pps.losses}/${pps.ties}, sign p ${fmt(pps.pSign, 4)}`);
  return out.join('\n');
}

function readRuns(path: string): BenchRun[] {
  if (!existsSync(path)) return [];
  const out: BenchRun[] = [];
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line) as BenchRun); } catch { /* torn line */ }
  }
  return out;
}

// ───────────────────────────── driver ─────────────────────────────

const JSONL_DEFAULT = fileURLToPath(new URL('./defaults-bench.runs.jsonl', import.meta.url));

async function main(): Promise<void> {
  const a = parseArgs(process.argv.slice(2));
  armFromArgs(a);
  const arms = (a.get('arms', 'baseline,current') as string).split(',').filter(Boolean);
  const challenges = (a.get('challenges', DEFAULT_CHALLENGES.join(',')) as string).split(',').filter(Boolean);
  const nSeeds = Number(a.get('seeds', '5'));
  const budget = Number(a.get('budget', String(DEFAULT_STEP_BUDGET)));
  const jsonl = a.get('out', JSONL_DEFAULT) as string;
  const seedFrom = Number(a.get('seed-from', '1'));
  const seeds = Array.from({ length: nSeeds }, (_, i) => i + seedFrom);
  if (!a.has('analyze-only')) {
    const done = new Set(readRuns(jsonl).map((r) => r.key));
    const [sk, sn] = (a.get('shard', '0/1') as string).split('/').map(Number);
    const pending: { arm: string; challenge: string; seed: number }[] = [];
    let idx = 0;
    for (const challenge of challenges) for (const seed of seeds) for (const arm of arms) {
      if (idx++ % sn !== sk) continue;
      if (!ARMS[arm]) throw new Error(`unknown arm ${arm}`);
      if (!done.has(runKey(arm, challenge, seed, budget))) pending.push({ arm, challenge, seed });
    }
    console.log(`${pending.length} runs pending → ${jsonl} (defaults now: ${JSON.stringify({ ...DEFAULT_EVOLUTION_CONFIG, mapElitesDims: undefined, paretoObjectives: undefined })})`);
    let i = 0;
    for (const p of pending) {
      i++;
      const r = await runBench(p.arm, ARMS[p.arm], p.challenge, p.seed, budget);
      appendFileSync(jsonl, JSON.stringify(r) + '\n');
      const fs = firstSuccess(r);
      const last = r.curve[r.curve.length - 1];
      console.log(`${i}/${pending.length} ${r.key} gens ${last.gen} evals ${last.evals} best ${last.best.toFixed(3)} champRobust ${last.champRobust.toFixed(3)} success@${fs ? `${(fs.steps / 1e6).toFixed(2)}M/g${fs.gen}` : '—'} champs ${r.champions.length} inv ${(100 * r.offspring.invalid / Math.max(1, r.offspring.total)).toFixed(0)}% neutral ${(100 * r.offspring.neutral / Math.max(1, r.offspring.total)).toFixed(0)}% ${(r.wallMs / 1000).toFixed(0)}s`);
    }
    return;
  }
  const seedSet = new Set(seeds);
  const runs = readRuns(jsonl).filter((r) => r.stepBudget === budget && seedSet.has(r.seed));
  const [armA, armB] = arms;
  const md = report(runs, armA, armB, challenges);
  console.log(md);
  const outMd = a.get('md', '') as string;
  if (outMd) writeFileSync(outMd, md + '\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e: unknown) => { console.error(e); process.exit(1); });
}
