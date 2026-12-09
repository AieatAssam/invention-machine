/**
 * Experiment snapshots: one versioned, DEFLATE-compressed JSON document
 * ("IMSN" container) holding the challenge, evolution config, a full engine
 * checkpoint, an optional gallery and free-form metadata.
 *
 * - Replays inside evaluation results are dropped on encode (they are large and
 *   can be regenerated deterministically by re-evaluating with the same seed).
 * - NaN / ±Infinity survive the round trip ({"$num": "..."} encoding).
 * - On decode the challenge is returned as UNTRUSTED `unknown` (only JSON-sanitised
 *   and size-capped): callers must pass it through the challenge validator.
 */
import {
  ALGORITHM_IDS, CHALLENGE_LIMITS, type ChallengeSpec, type EngineState, type EvalResult, type EvolutionConfig,
  type GenerationStats, type Genome, type Individual, type ValidationIssue,
} from '../core';
import { readContainer, writeContainer } from './binary';
import { Checker } from './check';
import { validateGenomeStructure } from './genomeJson';
import { DANGEROUS_KEYS, isPlainObject, nonFiniteReplacer, restoreNonFinite, safeJsonParse, utf8Decode, utf8Encode } from './util';

export const SNAPSHOT_MAGIC = 'IMSN';
export const SNAPSHOT_VERSION = 1;
export const SNAPSHOT_LIMITS = {
  maxFileBytes: 64 * 1024 * 1024,
  maxPayloadBytes: 128 * 1024 * 1024,
  maxJsonNodes: 8_000_000,
  maxDepth: 64,
  maxStringLength: 200_000,
  maxPopulation: 20_000,
  maxArchive: 50_000,
  maxHistory: 1_000_000,
  maxGallery: 5_000,
  maxMetaKeys: 64,
} as const;

export interface SnapshotGalleryEntry {
  genome: Genome;
  result?: EvalResult;
  label?: string;
  note?: string;
  /** ISO timestamp or epoch ms. */
  savedAt?: string | number;
}

export type SnapshotMeta = Record<string, string | number | boolean | null>;

export interface ExperimentSnapshot<C = ChallengeSpec> {
  challenge: C;
  /** Evolution config. Known EvolutionConfig fields are validated; extra (runtime) fields pass through as sanitised JSON. */
  config: EvolutionConfig & Record<string, unknown>;
  engineState: EngineState;
  gallery?: SnapshotGalleryEntry[];
  meta: SnapshotMeta;
}

export interface SnapshotDecodeResult {
  ok: boolean;
  /** `challenge` is untrusted: validate it with the challenge module before use. */
  snapshot: ExperimentSnapshot<unknown> | null;
  issues: ValidationIssue[];
}

export function encodeSnapshot(s: ExperimentSnapshot<ChallengeSpec | unknown>, opts: { level?: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 } = {}): Uint8Array {
  const doc = { snapshotFormatVersion: SNAPSHOT_VERSION, ...s };
  const json = JSON.stringify(doc, function (this: unknown, key: string, value: unknown) {
    // drop `replay` from evaluation results and typed arrays anywhere
    if (key === 'replay' && this && typeof this === 'object' && 'fitness' in (this as object)) return undefined;
    if (ArrayBuffer.isView(value)) return undefined;
    return nonFiniteReplacer(key, value);
  });
  return writeContainer(SNAPSHOT_MAGIC, SNAPSHOT_VERSION, utf8Encode(json), opts.level ?? 6);
}

/** Decode and validate a snapshot. Never throws. */
export function decodeSnapshot(bytes: unknown): SnapshotDecodeResult {
  const fail = (code: string, message: string): SnapshotDecodeResult => ({ ok: false, snapshot: null, issues: [{ severity: 'error', code, message }] });
  try {
    const c = readContainer(bytes, SNAPSHOT_MAGIC, { maxVersion: SNAPSHOT_VERSION, maxPayloadBytes: SNAPSHOT_LIMITS.maxPayloadBytes, maxStoredBytes: SNAPSHOT_LIMITS.maxFileBytes });
    if (!c.ok) return fail(c.code, c.message);
    const parsed = safeJsonParse(utf8Decode(c.payload), {
      maxBytes: SNAPSHOT_LIMITS.maxPayloadBytes, maxDepth: SNAPSHOT_LIMITS.maxDepth, maxNodes: SNAPSHOT_LIMITS.maxJsonNodes, maxStringLength: SNAPSHOT_LIMITS.maxStringLength,
    });
    if (!parsed.ok) return { ok: false, snapshot: null, issues: parsed.issues };
    const root = restoreNonFinite(parsed.value);
    const ck = new Checker();
    const snapshot = validateSnapshotDoc(ck, root);
    const issues = [...parsed.issues, ...ck.issues];
    if (ck.failed || !snapshot) return { ok: false, snapshot: null, issues };
    return { ok: true, snapshot, issues };
  } catch (e) {
    return fail('internal', 'Unexpected error while decoding: ' + String(e));
  }
}

function validateSnapshotDoc(ck: Checker, v: unknown): ExperimentSnapshot<unknown> | null {
  const o = ck.obj(v, '');
  if (!o) return null;
  if (o.snapshotFormatVersion !== SNAPSHOT_VERSION) { ck.error('snapshotFormatVersion', 'unsupported-version', 'Unsupported snapshot version.'); return null; }
  // challenge: untrusted passthrough, size-capped
  if (!isPlainObject(o.challenge)) ck.error('challenge', 'type', 'challenge must be an object.');
  else if (utf8Encode(JSON.stringify(o.challenge)).byteLength > CHALLENGE_LIMITS.maxJsonBytes) ck.error('challenge', 'too-large', `challenge exceeds ${CHALLENGE_LIMITS.maxJsonBytes} bytes.`);
  const config = validateConfig(ck, o.config, 'config');
  const engineState = validateEngineState(ck, o.engineState, 'engineState');
  let gallery: SnapshotGalleryEntry[] | undefined;
  if (o.gallery !== undefined) {
    gallery = [];
    ck.arr(o.gallery, 'gallery', SNAPSHOT_LIMITS.maxGallery).forEach((gv, i) => {
      const p = `gallery[${i}]`;
      const g = ck.obj(gv, p);
      if (!g) return;
      const genome = genomeOrWarn(ck, g.genome, `${p}.genome`);
      if (!genome) return;
      const e: SnapshotGalleryEntry = { genome };
      if (g.result !== undefined) { const r = validateResult(ck, g.result, `${p}.result`); if (r) e.result = r; }
      if (g.label !== undefined) e.label = ck.str(g.label, `${p}.label`, 400);
      if (g.note !== undefined) e.note = ck.str(g.note, `${p}.note`, 4000);
      if (typeof g.savedAt === 'string') e.savedAt = ck.str(g.savedAt, `${p}.savedAt`, 64);
      else if (g.savedAt !== undefined) e.savedAt = ck.num(g.savedAt, `${p}.savedAt`);
      gallery!.push(e);
    });
  }
  const meta: SnapshotMeta = {};
  const mo = ck.obj(o.meta, 'meta');
  if (mo) {
    const keys = Object.keys(mo);
    if (keys.length > SNAPSHOT_LIMITS.maxMetaKeys) ck.error('meta', 'too-many', 'meta has too many keys.');
    for (const k of keys.slice(0, SNAPSHOT_LIMITS.maxMetaKeys)) {
      if (DANGEROUS_KEYS.has(k) || k.length > 128) continue;
      const mv = mo[k];
      if (mv === null || typeof mv === 'boolean' || (typeof mv === 'number' && Number.isFinite(mv))) meta[k] = mv;
      else if (typeof mv === 'string') meta[k] = ck.str(mv, `meta.${k}`, 4000);
      else ck.warning(`meta.${k}`, 'type', 'Unsupported meta value dropped.');
    }
  }
  if (ck.failed || !config || !engineState) return null;
  const snap: ExperimentSnapshot<unknown> = { challenge: o.challenge, config, engineState, meta };
  if (gallery) snap.gallery = gallery;
  return snap;
}

function genomeOrWarn(ck: Checker, v: unknown, path: string): Genome | null {
  const r = validateGenomeStructure(v);
  if (!r.ok || !r.genome) {
    const first = r.issues.find((i) => i.severity === 'error');
    ck.warning(path, 'invalid-genome', `Dropped invalid genome: ${first ? `${first.path ?? ''} ${first.message}` : 'unknown error'}`);
    return null;
  }
  return r.genome;
}

export function validateConfig(ck: Checker, v: unknown, path: string): (EvolutionConfig & Record<string, unknown>) | null {
  const o = ck.obj(v, path);
  if (!o) return null;
  const n = (k: string, min: number, max: number, int = false) => ck.num(o[k], `${path}.${k}`, { min, max, int });
  const cfg: EvolutionConfig = {
    algorithm: ck.oneOf(o.algorithm, `${path}.algorithm`, ALGORITHM_IDS),
    seed: n('seed', -(2 ** 53), 2 ** 53),
    populationSize: n('populationSize', 1, SNAPSHOT_LIMITS.maxPopulation, true),
    elitism: n('elitism', 0, SNAPSHOT_LIMITS.maxPopulation, true),
    tournamentSize: n('tournamentSize', 1, 1000, true),
    crossoverRate: n('crossoverRate', 0, 1),
    mutationStrength: n('mutationStrength', 0, 1),
    adaptiveMutation: ck.bool(o.adaptiveMutation, `${path}.adaptiveMutation`),
    speciation: ck.bool(o.speciation, `${path}.speciation`),
    speciesThreshold: n('speciesThreshold', 0, 1e6),
    islands: n('islands', 1, 1000, true),
    migrationInterval: n('migrationInterval', 0, 1e9, true),
    migrationCount: n('migrationCount', 0, 1e6, true),
    stagnationLimit: n('stagnationLimit', 0, 1e9, true),
    noveltyK: n('noveltyK', 0, 1e6, true),
    noveltyWeight: n('noveltyWeight', 0, 1),
    mapElitesDims: [0, 1].map((i) => ck.num(Array.isArray(o.mapElitesDims) ? o.mapElitesDims[i] : undefined, `${path}.mapElitesDims[${i}]`, { min: 0, max: 63, int: true })) as [number, number],
    mapElitesResolution: n('mapElitesResolution', 1, 1024, true),
    paretoObjectives: ck.arr(o.paretoObjectives, `${path}.paretoObjectives`, 64).map((s, i) => ck.str(s, `${path}.paretoObjectives[${i}]`, 256)),
  };
  if (Array.isArray(o.mapElitesDims) && o.mapElitesDims.length !== 2) ck.error(`${path}.mapElitesDims`, 'type', 'mapElitesDims must have two entries.');
  const out: EvolutionConfig & Record<string, unknown> = { ...cfg };
  for (const k of Object.keys(o)) {
    if (k in cfg || DANGEROUS_KEYS.has(k)) continue;
    Object.defineProperty(out, k, { value: o[k], enumerable: true, writable: true, configurable: true }); // already JSON-sanitised
  }
  return out;
}

const STAT_KEYS: readonly (keyof GenerationStats)[] = [
  'generation', 'evaluations', 'best', 'mean', 'median', 'worst', 'std', 'bestEver', 'validFraction', 'successFraction',
  'genotypicDiversity', 'behavioralDiversity', 'speciesCount', 'archiveSize', 'coverage', 'mutationStrength', 'stagnation', 'meanParts', 'meanJoints',
];
const INTEGRITY = ['nan', 'explosion', 'energy-gain', 'penetration', 'teleport', 'out-of-bounds', 'joint-violation', 'overspeed', 'invalid-genome', 'timeout'] as const;

function validateEngineState(ck: Checker, v: unknown, path: string): EngineState | null {
  const o = ck.obj(v, path);
  if (!o) return null;
  if (o.engineFormatVersion !== 1) ck.error(`${path}.engineFormatVersion`, 'unsupported-version', 'engineFormatVersion must be 1.');
  const config = validateConfig(ck, o.config, `${path}.config`);
  const ro = ck.obj(o.rng, `${path}.rng`);
  const u32 = (x: unknown, p: string) => ck.num(x, p, { min: 0, max: 0xffffffff, int: true });
  const rng = ro ? { a: u32(ro.a, `${path}.rng.a`), b: u32(ro.b, `${path}.rng.b`), c: u32(ro.c, `${path}.rng.c`), d: u32(ro.d, `${path}.rng.d`) } : { a: 0, b: 0, c: 0, d: 0 };
  const individuals = (arr: unknown, p: string, max: number) => {
    const out: Individual[] = [];
    ck.arr(arr, p, max).forEach((iv, i) => { const ind = validateIndividual(ck, iv, `${p}[${i}]`); if (ind) out.push(ind); });
    return out;
  };
  const population = individuals(o.population, `${path}.population`, SNAPSHOT_LIMITS.maxPopulation);
  const archive = individuals(o.archive, `${path}.archive`, SNAPSHOT_LIMITS.maxArchive);
  const bestEver = o.bestEver === null ? null : validateIndividual(ck, o.bestEver, `${path}.bestEver`);
  const history = ck.arr(o.history, `${path}.history`, SNAPSHOT_LIMITS.maxHistory).map((hv, i) => {
    const p = `${path}.history[${i}]`;
    const h = ck.obj(hv, p);
    const s = {} as GenerationStats;
    for (const k of STAT_KEYS) s[k] = h ? ck.num(h[k], `${p}.${k}`, { finite: false }) : 0;
    return s;
  });
  if (!config) return null;
  return {
    engineFormatVersion: 1, config, rng,
    generation: ck.num(o.generation, `${path}.generation`, { min: 0, max: 1e12, int: true }),
    evaluations: ck.num(o.evaluations, `${path}.evaluations`, { min: 0, max: 1e15, int: true }),
    population, archive, bestEver, history, internal: o.internal ?? null,
  };
}

function validateIndividual(ck: Checker, v: unknown, path: string): Individual | null {
  const o = ck.obj(v, path);
  if (!o) return null;
  const genome = genomeOrWarn(ck, o.genome, `${path}.genome`);
  const result = validateResult(ck, o.result, `${path}.result`);
  if (!genome || !result) return null;
  const ind: Individual = { genome, result, score: ck.num(o.score, `${path}.score`, { finite: false }) };
  for (const k of ['novelty', 'rank', 'crowding', 'species', 'island'] as const) {
    if (o[k] !== undefined) ind[k] = ck.num(o[k], `${path}.${k}`, { finite: false });
  }
  return ind;
}

export function validateResult(ck: Checker, v: unknown, path: string): EvalResult | null {
  const o = ck.obj(v, path);
  if (!o) return null;
  const nf = (x: unknown, p: string) => ck.num(x, p, { finite: false });
  const so = ck.obj(o.score, `${path}.score`);
  const po = ck.obj(o.physical, `${path}.physical`);
  if (!so || !po) return null;
  let disqualified: { id: string; label: string } | null = null;
  if (so.disqualified !== null && so.disqualified !== undefined) {
    const d = ck.obj(so.disqualified, `${path}.score.disqualified`);
    if (d) disqualified = { id: ck.str(d.id, `${path}.score.disqualified.id`, 256), label: ck.str(d.label, `${path}.score.disqualified.label`, 4000) };
  }
  const dispObj = ck.obj(po.displacement, `${path}.physical.displacement`);
  const phys = (k: string) => nf(po[k], `${path}.physical.${k}`);
  return {
    genomeId: ck.str(o.genomeId, `${path}.genomeId`, 256),
    challengeId: ck.str(o.challengeId, `${path}.challengeId`, 256),
    valid: ck.bool(o.valid, `${path}.valid`),
    integrity: ck.arr(o.integrity, `${path}.integrity`, 32).map((f, i) => ck.oneOf(f, `${path}.integrity[${i}]`, INTEGRITY)),
    score: {
      fitness: nf(so.fitness, `${path}.score.fitness`),
      objectives: ck.numRecord(so.objectives, `${path}.score.objectives`),
      normalized: ck.numRecord(so.normalized, `${path}.score.normalized`),
      metrics: ck.numRecord(so.metrics, `${path}.score.metrics`),
      penalties: ck.numRecord(so.penalties, `${path}.score.penalties`),
      success: ck.bool(so.success, `${path}.score.success`),
      disqualified,
    },
    fitness: nf(o.fitness, `${path}.fitness`),
    fitnessWorst: nf(o.fitnessWorst, `${path}.fitnessWorst`),
    physical: {
      mass: phys('mass'), partCount: phys('partCount'), jointCount: phys('jointCount'), motorCount: phys('motorCount'), complexity: phys('complexity'),
      energyUsed: phys('energyUsed'), workDone: phys('workDone'), peakPower: phys('peakPower'),
      displacement: { x: dispObj ? nf(dispObj.x, `${path}.physical.displacement.x`) : 0, y: dispObj ? nf(dispObj.y, `${path}.physical.displacement.y`) : 0 },
      maxSpeed: phys('maxSpeed'), maxPenetration: phys('maxPenetration'), peakJointForce: phys('peakJointForce'), efficiency: phys('efficiency'), brokenJoints: phys('brokenJoints'),
    },
    behavior: ck.arr(o.behavior, `${path}.behavior`, 256).map((b, i) => nf(b, `${path}.behavior[${i}]`)),
    simSteps: nf(o.simSteps, `${path}.simSteps`),
    simTime: nf(o.simTime, `${path}.simTime`),
    wallMs: nf(o.wallMs, `${path}.wallMs`),
  };
}
