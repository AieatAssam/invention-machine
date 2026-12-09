/**
 * Resolve a validated challenge for one evaluation: apply a difficulty level
 * (JSON merge patch), then sample environmental variations deterministically
 * from (challenge id, seed, variationIndex). variationIndex 0 = nominal.
 */
import { hashString, Rng } from '../core';
import type { ChallengeSpec, VariationSpec } from '../core';
import type { NumS, S } from './dsl';
import { applyMergePatch } from './mergePatch';
import { CHALLENGE_SPEC_S, DEFS } from './specSchema';
import { concreteKeys, getNumberAt, parseSpecPath, setNumberAt, type PathSeg } from './specPath';
import { cloneJson } from './util';
import { validateChallenge } from './validate';

export interface ResolveOptions {
  seed: number;
  /** 0 = nominal (no variation). 1..variations.count = sampled variations (higher indices are allowed and stay deterministic). */
  variationIndex: number;
  /** Difficulty level id (see ChallengeSpec.difficultyLevels). */
  difficulty?: string;
}

/** Field descriptor at a concrete key path (for clamping sampled values to the field's legal range). */
function descriptorAt(keys: (string | number)[]): NumS | null {
  let s: S = CHALLENGE_SPEC_S;
  for (const k of keys) {
    while (s.k === 'ref') s = DEFS[s.name];
    if (s.k === 'obj' && typeof k === 'string') { const n: S | undefined = s.props[k]; if (!n) return null; s = n; }
    else if (s.k === 'rec' && typeof k === 'string') s = s.values;
    else if (s.k === 'arr' && typeof k === 'number') s = s.items;
    else if (s.k === 'tagged' && typeof k === 'string') {
      // union: field must have the same descriptor in every variant that has it
      const found: S[] = Object.values(s.variants).map((v) => v.props[k]).filter((x): x is S => !!x);
      if (found.length === 0) return null;
      s = found[0];
    } else return null;
  }
  while (s.k === 'ref') s = DEFS[s.name];
  return s.k === 'num' ? s : null;
}

function clampTo(d: NumS | null, v: number): number {
  if (!d) return v;
  const span = Math.max(1e-9, Math.abs(v) * 1e-9);
  if (d.min !== undefined && v < d.min) v = d.min;
  if (d.max !== undefined && v > d.max) v = d.max;
  if (d.gt !== undefined && v <= d.gt) v = d.gt + span;
  if (d.lt !== undefined && v >= d.lt) v = d.lt - span;
  if (d.int) v = Math.round(v);
  return v;
}

export function sampleDistribution(d: VariationSpec['distribution'], rng: Rng): number {
  switch (d.type) {
    case 'uniform': return d.min === d.max ? d.min : rng.range(d.min, d.max);
    case 'normal': {
      let v = rng.gauss(d.mean, d.sd);
      if (d.min !== undefined && v < d.min) v = d.min;
      if (d.max !== undefined && v > d.max) v = d.max;
      return v;
    }
    case 'choice': return rng.pick(d.values);
  }
}

/** Seed for one variation parameter: independent of the other params so editing one does not reshuffle the rest. */
export function variationSeed(challengeId: string, seed: number, variationIndex: number, paramIndex: number, path: string): number {
  return (hashString(`${challengeId}|${variationIndex}|${paramIndex}|${path}`) ^ Math.imul(seed >>> 0, 0x9e3779b1)) >>> 0;
}

/**
 * Apply difficulty + variation. The input must be a validated spec and is not
 * mutated. Throws RangeError for an unknown difficulty id. A sampled value is
 * clamped to its field's legal range; if a sample still makes the spec invalid
 * (e.g. an object pushed outside the world) that parameter keeps its
 * nominal value.
 */
export function resolveChallenge(spec: ChallengeSpec, opts: ResolveOptions): ChallengeSpec {
  let out = cloneJson(spec);
  if (opts.difficulty !== undefined) {
    const lv = spec.difficultyLevels?.find((l) => l.id === opts.difficulty);
    if (!lv) throw new RangeError(`unknown difficulty level "${opts.difficulty}" for challenge "${spec.id}"`);
    out = applyMergePatch(out, lv.patch) as ChallengeSpec;
  }
  const vi = Math.floor(opts.variationIndex);
  if (!(vi > 0) || out.variations.params.length === 0) return out;

  const base = cloneJson(out);
  const applied: { segs: PathSeg[]; value: number }[] = [];
  out.variations.params.forEach((vp, i) => {
    const parsed = parseSpecPath(vp.path);
    if (!parsed.ok) return;
    const cur = getNumberAt(out, parsed.segs);
    if (cur === null) return;
    const rng = new Rng(variationSeed(spec.id, opts.seed, vi, i, vp.path));
    const sample = sampleDistribution(vp.distribution, rng);
    const keys = concreteKeys(out, parsed.segs);
    const value = clampTo(keys ? descriptorAt(keys) : null, vp.relative ? cur + sample : sample);
    if (!Number.isFinite(value)) return;
    setNumberAt(out, parsed.segs, value);
    applied.push({ segs: parsed.segs, value });
  });

  if (validateChallenge(out).ok) return out;
  // Rare path: re-apply one parameter at a time, keeping only those that leave the spec valid.
  const safe = base;
  for (const a of applied) {
    const before = getNumberAt(safe, a.segs);
    if (before === null) continue;
    setNumberAt(safe, a.segs, a.value);
    if (!validateChallenge(safe).ok) setNumberAt(safe, a.segs, before);
  }
  return safe;
}
