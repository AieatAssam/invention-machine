/**
 * "Why it succeeds / fails" — plain-language findings and a quantitative breakdown
 * derived only from the evaluation result (ScoreBreakdown, penalties, integrity
 * flags, physical summary), the challenge's declared objectives/limits, the
 * current population and (when available) the robust champion re-check.
 *
 * Fitness model (src/challenge tracker): fitness = Σ wᵢ·nᵢ / Σ wᵢ − Σ penaltiesⱼ,
 * where nᵢ ∈ [0,1] is objective i normalised from its worst→best range and each
 * penalty is already weight × max(0, expr).
 */
import { PARTIAL_LABEL, isPartial } from './candidateStatus';
import type { ChallengeSpec, EvalResult, Individual, IntegrityFlag } from '@/core';

export type Tone = 'good' | 'bad' | 'warn' | 'info';
export interface Finding { tone: Tone; title: string; detail?: string }

export const INTEGRITY_TEXT: Record<IntegrityFlag, string> = {
  nan: 'The simulation produced invalid numbers (NaN) — the physics broke down, so the run was discarded.',
  explosion: 'Parts accelerated impossibly fast in a single step — a numerical explosion, not real motion. Candidate rejected.',
  'energy-gain': 'The simulation detected the machine gaining energy from nowhere — more than its motors and the environment put in. That is a solver artefact, not a real mechanism, so the candidate was rejected.',
  penetration: 'Parts sank deep into each other or the ground for several steps instead of colliding, so the result cannot be trusted. Candidate rejected.',
  teleport: 'A body jumped further in one step than its speed allows — a sign of a solver failure. Candidate rejected.',
  'out-of-bounds': 'The machine left the world boundaries, so it was stopped and rejected.',
  'joint-violation': 'A joint pulled apart far beyond its constraint for several steps — the mechanism effectively came apart. Candidate rejected.',
  overspeed: 'Something moved faster than the physical speed limit allowed in this lab. Candidate rejected.',
  'invalid-genome': 'The design breaks this challenge’s build rules (part counts, mass, allowed parts, mounts or build area) and could not be built.',
  timeout: 'The evaluation took too long and was cancelled.',
};

const fmt = (v: number, unit?: string) => `${Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toPrecision(2)}${unit ? ` ${unit}` : ''}`;
const pts = (v: number) => `${v >= 0 ? '' : '−'}${Math.abs(v).toFixed(3)}`;

export function explain(result: EvalResult, spec: ChallengeSpec | null): Finding[] {
  const out: Finding[] = [];
  const s = result.score;
  if (!result.valid) {
    for (const f of result.integrity) out.push({ tone: 'bad', title: `Rejected: ${f.replace(/-/g, ' ')}`, detail: INTEGRITY_TEXT[f] });
    if (!result.integrity.length) out.push({ tone: 'bad', title: 'Rejected by validation', detail: 'The design could not be built under this challenge’s rules.' });
    return out;
  }
  if (s.disqualified) out.push({ tone: 'bad', title: `Disqualified: ${s.disqualified.label}`, detail: 'A disqualification rule of this challenge fired during the run, so fitness is set to the minimum regardless of anything else.' });
  if (isPartial(result)) out.push({ tone: 'info', title: PARTIAL_LABEL, detail: 'Robust evaluation judged this design on the standard world first. It is solved only once every variation has been checked, so it is not shown as solved.' });
  else if (s.success) out.push({ tone: 'good', title: 'Meets the success condition', detail: 'The challenge’s success test is true at the end of the run.' });
  else if (!s.disqualified) out.push({ tone: 'info', title: 'Not solved yet', detail: 'The success test is still false; fitness rewards partial progress.' });

  const objectives = spec?.objectives ?? Object.keys(s.normalized).map((id) => ({ id, label: id, unit: undefined as string | undefined, weight: 1 }));
  const ranked = objectives.map((o) => ({ o, n: s.normalized[o.id], raw: s.objectives[o.id] })).filter((x) => x.n !== undefined && Number.isFinite(x.n));
  ranked.sort((a, b) => b.n * (b.o.weight ?? 1) - a.n * (a.o.weight ?? 1));
  const strong = ranked.filter((x) => x.n >= 0.75).slice(0, 2);
  const weak = ranked.filter((x) => x.n <= 0.35).sort((a, b) => a.n - b.n).slice(0, 2);
  for (const x of strong) out.push({ tone: 'good', title: `Strong on ${x.o.label.toLowerCase()}`, detail: `${fmt(x.raw ?? 0, x.o.unit)} — ${Math.round(x.n * 100)}% of the way from worst to best.` });
  for (const x of weak) out.push({ tone: 'warn', title: `Weak on ${x.o.label.toLowerCase()}`, detail: `${fmt(x.raw ?? 0, x.o.unit)} — only ${Math.round(x.n * 100)}% of the target range.` });

  for (const [id, v] of Object.entries(s.penalties)) {
    if (!(v > 0)) continue;
    const p = spec?.penalties.find((q) => q.id === id);
    // tracker penalties are already weight × max(0, expr), i.e. fitness points
    out.push({ tone: 'warn', title: `Penalty: ${(p?.label ?? id).toLowerCase()}`, detail: `Costs ${fmt(v)} fitness.` });
  }

  const ph = result.physical, lim = spec?.build.limits;
  if (ph.brokenJoints > 0) out.push({ tone: 'warn', title: `${ph.brokenJoints} joint${ph.brokenJoints > 1 ? 's' : ''} broke`, detail: 'Reaction forces exceeded the joint strength, so part of the mechanism fell away.' });
  if (lim?.energyBudget && ph.energyUsed > lim.energyBudget * 0.9) out.push({ tone: 'warn', title: 'Energy budget nearly spent', detail: `${fmt(ph.energyUsed, 'J')} of ${fmt(lim.energyBudget, 'J')}; motors cut out when it runs dry.` });
  if (lim && ph.mass > lim.maxMass * 0.9) out.push({ tone: 'warn', title: 'Close to the mass limit', detail: `${fmt(ph.mass, 'kg')} of ${fmt(lim.maxMass, 'kg')} allowed.` });
  if (ph.maxPenetration > 0.02) out.push({ tone: 'warn', title: 'Noticeable interpenetration', detail: `Up to ${fmt(ph.maxPenetration * 1000, 'mm')}. Results may be less trustworthy.` });
  if (result.fitnessWorst < result.fitness - Math.max(0.05, Math.abs(result.fitness) * 0.15)) out.push({ tone: 'warn', title: 'Fragile under variation', detail: `Worst-case fitness ${fmt(result.fitnessWorst)} vs mean ${fmt(result.fitness)}.` });
  if (s.nonFiniteValues) out.push({ tone: 'info', title: 'Degenerate measurement', detail: `${s.nonFiniteValues} scoring value${s.nonFiniteValues > 1 ? 's were' : ' was'} not a number and counted as 0.` });
  if (ph.motorCount === 0 && ph.energyUsed === 0) out.push({ tone: 'info', title: 'Fully passive', detail: 'No motors: the machine moves using gravity, springs and the environment.' });
  return out;
}

// ───────────────────────────── quantitative analysis ─────────────────────────────

export interface Contribution {
  id: string; label: string; unit?: string; goal: 'maximize' | 'minimize';
  weight: number;
  /** Raw objective value. */
  raw: number | undefined;
  /** Normalised 0..1 (1 = best end of the challenge's range). */
  normalized: number;
  /** Fitness points earned: w·n / Σw. */
  points: number;
  /** Fitness points this objective could still add: w·(1−n) / Σw. */
  headroom: number;
  /** Maximum points: w / Σw. */
  max: number;
  range: { worst: number; best: number } | null;
  /** Population median of the normalised value (current generation), if known. */
  popMedian?: number;
}

export interface PhysicalFact { label: string; value: string; unit?: string; note: string }

export interface Analysis {
  rejected: boolean;
  disqualified: string | null;
  contributions: Contribution[];
  penalties: { id: string; label: string; points: number }[];
  objectivePoints: number;
  penaltyPoints: number;
  /** The objective with the most headroom (the one holding fitness back). */
  limiting: Contribution | null;
  limitingText: string | null;
  population: { size: number; rank: number; median: number; best: number } | null;
  /**
   * Nominal vs robust (all variations). `nominal` is null while the nominal-only score of a robust run's
   * champion is still being fetched. `memorised` = succeeds on the nominal course but not on every variation.
   */
  robust: {
    variations: number; mean: number; worst: number; nominal: number | null; text: string;
    nominalSuccess: boolean | null; robustSuccess: boolean | null; memorised: boolean; fragile: boolean; source: 'run' | 'recheck';
  } | null;
  facts: PhysicalFact[];
  metrics: { id: string; label: string; unit?: string; value: number }[];
  findings: Finding[];
}

function median(xs: number[]): number {
  if (!xs.length) return NaN;
  const s = xs.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Quantitative "why": contributions, limiting factor, comparisons, physical facts, robustness. */
export function analyse(
  ind: Individual,
  spec: ChallengeSpec | null,
  ctx: { population?: Individual[]; champion?: { result: EvalResult; nominal?: EvalResult } | null; robustRun?: boolean | null } = {},
): Analysis {
  const r = ind.result, s = r.score;
  const findings = explain(r, spec);
  const objectives = spec?.objectives ?? Object.keys(s.normalized).map((id) => ({ id, label: id, unit: undefined as string | undefined, weight: 1, goal: 'maximize' as const, normalize: undefined as undefined | { worst: number; best: number } }));
  const totalW = objectives.reduce((a, o) => a + o.weight, 0);
  const pop = (ctx.population ?? []).filter((p) => p.result.valid);
  const contributions: Contribution[] = objectives.map((o) => {
    const n = Number.isFinite(s.normalized[o.id]) ? s.normalized[o.id] : 0;
    const w = totalW > 0 ? o.weight / totalW : 0;
    const popVals = pop.map((p) => p.result.score.normalized[o.id]).filter((v): v is number => Number.isFinite(v));
    return {
      id: o.id, label: o.label, unit: o.unit, goal: o.goal, weight: o.weight, raw: s.objectives[o.id], normalized: n,
      points: w * n, headroom: w * (1 - n), max: w, range: o.normalize ?? null,
      popMedian: popVals.length >= 3 ? median(popVals) : undefined,
    };
  });
  const penalties = Object.entries(s.penalties).filter(([, v]) => v > 0).map(([id, v]) => ({ id, label: spec?.penalties.find((p) => p.id === id)?.label ?? id, points: v }));
  const objectivePoints = contributions.reduce((a, c) => a + c.points, 0);
  const penaltyPoints = penalties.reduce((a, p) => a + p.points, 0);

  const limiting = r.valid && !s.disqualified && contributions.length
    ? contributions.slice().sort((a, b) => b.headroom - a.headroom)[0] : null;
  let limitingText: string | null = null;
  if (limiting && limiting.headroom > 0.01) {
    const target = limiting.range ? `${fmt(limiting.range.best, limiting.unit)} scores full marks` : 'the best end of its range scores full marks';
    limitingText = `${limiting.label} is what holds fitness back most: it earns ${pts(limiting.points)} of a possible ${pts(limiting.max)} points (${Math.round(limiting.normalized * 100)}% of its range, ${limiting.raw !== undefined ? fmt(limiting.raw, limiting.unit) : '—'}; ${target}).`;
    if (penaltyPoints > limiting.headroom) limitingText = `Penalties cost more (${pts(penaltyPoints)} points) than any single objective is missing. ${limitingText}`;
  } else if (limiting && penaltyPoints > 0.005) {
    limitingText = `Objectives are near their best; penalties (${pts(penaltyPoints)} points) are what remains.`;
  } else if (limiting) {
    limitingText = 'Every objective is at the best end of its range.';
  }

  let population: Analysis['population'] = null;
  if (ctx.population && ctx.population.length >= 2) {
    const fits = ctx.population.map((p) => p.result.fitness).sort((a, b) => b - a);
    const rank = fits.findIndex((f) => f <= r.fitness) + 1 || fits.length + 1;
    population = { size: fits.length, rank, median: median(fits), best: fits[0] };
  }

  let robust: Analysis['robust'] = null;
  const variations = spec?.variations.count ?? 0;
  const champ = ctx.champion && ctx.champion.result.genomeId === ind.genome.id ? ctx.champion : null;
  const mk = (source: 'run' | 'recheck', mean: number, worst: number, robustSuccess: boolean | null, nominal: number | null, nominalSuccess: boolean | null) => {
    const memorised = nominalSuccess === true && robustSuccess === false;
    const fragile = nominal !== null && nominal - worst > Math.max(0.05, Math.abs(nominal) * 0.15);
    const nv = `${variations} variation${variations === 1 ? '' : 's'}`;
    let text: string;
    if (variations <= 0) text = `Re-checked: fitness ${fmt(mean)} (nominal run ${nominal !== null ? fmt(nominal) : '—'}). This challenge declares no variations.`;
    else if (memorised) text = `Succeeds on the nominal course but not on all ${nv} (mean ${fmt(mean)}, worst ${fmt(worst)}${nominal !== null ? ` vs nominal ${fmt(nominal)}` : ''}). It has probably memorised the nominal layout — e.g. open-loop timing — instead of reacting to it. Keep robust evaluation on to evolve designs that generalise.`;
    else if (nominal === null) text = `Scored over ${nv}: mean ${fmt(mean)}, worst case ${fmt(worst)}. ${champ ? 'Checking the nominal-only score…' : 'The nominal-only score is checked for each new champion.'}`;
    else text = `${source === 'run' ? 'Scored' : 'Re-checked'} on ${nv}: mean ${fmt(mean)}, worst case ${fmt(worst)} (nominal run ${fmt(nominal)}). ${fragile ? 'It depends on the exact conditions — treat the nominal score with care.' : 'It holds up when conditions change.'}`;
    return { variations, mean, worst, nominal, text, nominalSuccess, robustSuccess, memorised, fragile, source };
  };
  if (ctx.robustRun && variations > 1) {
    // the run itself scored every candidate over all variations: its own result is the robust one
    const nom = champ?.nominal ?? null;
    robust = mk('run', r.fitness, r.fitnessWorst, r.score.success, nom ? nom.fitness : null, nom ? nom.score.success : null);
  } else if (champ) {
    const ch = champ.result;
    robust = mk('recheck', ch.fitness, ch.fitnessWorst, variations > 0 ? ch.score.success : null, r.fitness, r.score.success);
  }
  if (robust?.memorised) findings.unshift({ tone: 'bad', title: 'Memorised the nominal course', detail: `Solves the nominal layout but fails on at least one of ${variations} variations (worst case ${fmt(robust.worst)}).` });

  const ph = r.physical;
  const g = spec ? Math.hypot(spec.world.gravity.x, spec.world.gravity.y) : 9.81;
  const facts: PhysicalFact[] = [];
  facts.push({ label: 'Motor energy used', value: fmt(ph.energyUsed), unit: 'J', note: 'Σ |motor work| over the scored run — what a battery would have to supply (ignoring losses).' });
  facts.push({ label: 'Positive motor work', value: fmt(ph.workDone), unit: 'J', note: 'Work the motors put into the mechanism (driving, not braking).' });
  if (ph.energyUsed > 1e-6) facts.push({ label: 'Braking by motors', value: fmt(Math.max(0, ph.energyUsed - ph.workDone)), unit: 'J', note: 'Energy the motors absorbed while resisting motion (counted as spent).' });
  const hasObjects = !!spec?.objects.some((o) => o.body === 'dynamic');
  if (hasObjects && ph.energyUsed > 1e-6) facts.push({ label: 'Transfer efficiency', value: `${(ph.efficiency * 100).toFixed(1)}`, unit: '%', note: 'Mechanical energy gained by the challenge’s objects ÷ motor energy used.' });
  else facts.push({ label: 'Transfer efficiency', value: 'n/a', note: ph.energyUsed > 1e-6 ? 'Defined as energy delivered to challenge objects ÷ motor energy; this challenge has no movable objects.' : 'No motor energy was used.' });
  const dist = Math.hypot(ph.displacement.x, ph.displacement.y);
  if (ph.energyUsed > 1e-6 && dist > 0.2 && ph.mass > 0) {
    const cot = ph.energyUsed / (ph.mass * g * dist);
    facts.push({ label: 'Cost of transport', value: cot < 10 ? cot.toFixed(2) : cot.toFixed(0), note: 'Motor energy ÷ (weight × distance moved). Dimensionless; lower means more economical locomotion.' });
  }
  facts.push({ label: 'Peak motor power', value: fmt(ph.peakPower), unit: 'W', note: 'Highest instantaneous total motor power.' });

  const metrics = Object.entries(s.metrics).map(([id, value]) => ({ id, label: spec?.metrics[id]?.label ?? id, unit: spec?.metrics[id]?.unit, value }));

  if (population && r.valid && !s.disqualified) {
    const d = r.fitness - population.median;
    findings.push({ tone: 'info', title: `Rank ${population.rank} of ${population.size} this generation`, detail: `${d >= 0 ? `${fmt(d)} above` : `${fmt(-d)} below`} the population median (${fmt(population.median)}).` });
  }
  return {
    rejected: !r.valid, disqualified: s.disqualified?.label ?? null, contributions, penalties, objectivePoints, penaltyPoints,
    limiting, limitingText, population, robust, facts, metrics, findings,
  };
}
