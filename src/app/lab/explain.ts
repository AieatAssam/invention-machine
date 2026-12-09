/**
 * "Why it succeeds / fails" — plain-language findings derived only from the
 * evaluation result (ScoreBreakdown, penalties, integrity flags, physical
 * summary) and the challenge's declared objectives and limits.
 */
import type { ChallengeSpec, EvalResult, IntegrityFlag } from '@/core';

export type Tone = 'good' | 'bad' | 'warn' | 'info';
export interface Finding { tone: Tone; title: string; detail?: string }

export const INTEGRITY_TEXT: Record<IntegrityFlag, string> = {
  nan: 'The simulation produced invalid numbers (NaN), so the run was discarded.',
  explosion: 'Parts accelerated impossibly fast — a numerical explosion, not real motion.',
  'energy-gain': 'The machine gained energy from nowhere, which real mechanisms cannot do.',
  penetration: 'Parts sank deep into each other or the ground instead of colliding.',
  teleport: 'A body jumped between steps, a sign of a solver failure.',
  'out-of-bounds': 'The machine left the world boundaries.',
  'joint-violation': 'A joint pulled apart far beyond its constraint.',
  overspeed: 'Something moved faster than the physical speed limit.',
  'invalid-genome': 'The design breaks the build rules and could not be built.',
  timeout: 'The evaluation took too long and was cancelled.',
};

const fmt = (v: number, unit?: string) => `${Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toPrecision(2)}${unit ? ` ${unit}` : ''}`;

export function explain(result: EvalResult, spec: ChallengeSpec | null): Finding[] {
  const out: Finding[] = [];
  const s = result.score;
  if (!result.valid) {
    for (const f of result.integrity) out.push({ tone: 'bad', title: `Rejected: ${f.replace(/-/g, ' ')}`, detail: INTEGRITY_TEXT[f] });
    if (!result.integrity.length) out.push({ tone: 'bad', title: 'Rejected by validation', detail: 'The design could not be built under this challenge’s rules.' });
    return out;
  }
  if (s.disqualified) out.push({ tone: 'bad', title: `Disqualified: ${s.disqualified.label}`, detail: 'A disqualification rule fired, so fitness is set to the minimum.' });
  if (s.success) out.push({ tone: 'good', title: 'Meets the success condition', detail: 'The challenge’s success test is true at the end of the run.' });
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
    out.push({ tone: 'warn', title: `Penalty: ${(p?.label ?? id).toLowerCase()}`, detail: `Costs ${fmt(v * (p?.weight ?? 1))} fitness.` });
  }

  const ph = result.physical, lim = spec?.build.limits;
  if (ph.brokenJoints > 0) out.push({ tone: 'warn', title: `${ph.brokenJoints} joint${ph.brokenJoints > 1 ? 's' : ''} broke`, detail: 'Reaction forces exceeded the joint strength.' });
  if (lim?.energyBudget && ph.energyUsed > lim.energyBudget * 0.9) out.push({ tone: 'warn', title: 'Energy budget nearly spent', detail: `${fmt(ph.energyUsed, 'J')} of ${fmt(lim.energyBudget, 'J')}; motors cut out when it runs dry.` });
  if (lim && ph.mass > lim.maxMass * 0.9) out.push({ tone: 'warn', title: 'Close to the mass limit', detail: `${fmt(ph.mass, 'kg')} of ${fmt(lim.maxMass, 'kg')} allowed.` });
  if (ph.maxPenetration > 0.02) out.push({ tone: 'warn', title: 'Noticeable interpenetration', detail: `Up to ${fmt(ph.maxPenetration * 1000, 'mm')}. Results may be less trustworthy.` });
  if (result.fitnessWorst < result.fitness - Math.max(0.05, Math.abs(result.fitness) * 0.15)) out.push({ tone: 'warn', title: 'Fragile under variation', detail: `Worst-case fitness ${fmt(result.fitnessWorst)} vs mean ${fmt(result.fitness)}.` });
  if (ph.motorCount === 0 && ph.energyUsed === 0) out.push({ tone: 'info', title: 'Fully passive', detail: 'No motors: the machine moves using gravity, springs and the environment.' });
  return out;
}
