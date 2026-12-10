/**
 * Content validation of a decoded lab snapshot before anything is written to
 * IndexedDB. A backup file is UNTRUSTED: every custom challenge and pack goes
 * through the challenge validator (and only the validator's clean copy is
 * kept), every genome (inventions, checkpoint populations/archives/bestEver)
 * through `parseGenome`, settings are filtered by key and type. Records that
 * fail are dropped and reported — callers cannot forget to validate.
 * Structural problems that make the file unusable are reported by
 * `decodeSnapshot` as SnapshotError.
 */
import {
  ALGORITHM_IDS, DEFAULT_EVOLUTION_CONFIG,
  type ChallengePack, type ChallengeSpec, type EvolutionConfig, type GenerationStats, type Genome, type Individual,
  type IntegrityFlag, type LineageRecord, type PhysicalSummary,
} from '@/core';
import { validateChallenge, validatePack } from '@/challenge';
import { parseGenome } from '@/genome';
import {
  DEFAULT_SETTINGS, type AppSettings, type CheckpointRecord, type CustomChallengeRecord, type ExperimentRecord,
  type InventionRecord, type InventionSummary, type LabSnapshot, type PackRecord,
} from './types';

export type ImportStore = 'experiments' | 'checkpoints' | 'inventions' | 'challenges' | 'packs';

export interface ImportRejection {
  store: ImportStore;
  /** Record id (pack challenges: "<packId>/<challengeId or #index>"). */
  id: string;
  reason: string;
}

export interface SanitizeOptions {
  /** Extra caller-side filter, applied AFTER the built-in validation to the clean spec. */
  acceptChallenge?: (spec: ChallengeSpec) => boolean;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const finiteOr = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const strOr = (v: unknown, d: string, max = 4000): string => (typeof v === 'string' ? v.slice(0, max) : d);
const boolOr = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);
const SAFE_KEY = /^[\w.:@-]{1,100}$/;
const isSafeKey = (k: string) => SAFE_KEY.test(k) && k !== '__proto__' && k !== 'constructor' && k !== 'prototype';

/** Record<string, finite number>: other keys / values dropped (bounded). */
function numberMap(v: unknown, max = 256): Record<string, number> {
  const out: Record<string, number> = {};
  if (!isObj(v)) return out;
  let n = 0;
  for (const [k, x] of Object.entries(v)) {
    if (n >= max) break;
    if (!isSafeKey(k) || typeof x !== 'number' || !Number.isFinite(x)) continue;
    out[k] = x; n++;
  }
  return out;
}

const INTEGRITY_FLAGS: readonly IntegrityFlag[] = ['nan', 'explosion', 'energy-gain', 'penetration', 'teleport', 'out-of-bounds', 'joint-violation', 'overspeed', 'invalid-genome', 'timeout'];

/** PhysicalSummary rebuilt field by field (bad / missing numbers → 0). */
export function cleanPhysicalSummary(v: unknown): PhysicalSummary {
  const p = isObj(v) ? v : {};
  const d = isObj(p.displacement) ? p.displacement : {};
  const n = (k: string) => finiteOr(p[k], 0);
  return {
    mass: n('mass'), partCount: Math.max(0, Math.round(n('partCount'))), jointCount: Math.max(0, Math.round(n('jointCount'))),
    motorCount: Math.max(0, Math.round(n('motorCount'))), complexity: n('complexity'), energyUsed: n('energyUsed'), workDone: n('workDone'),
    peakPower: n('peakPower'), displacement: { x: finiteOr(d.x, 0), y: finiteOr(d.y, 0) }, maxSpeed: n('maxSpeed'),
    maxPenetration: n('maxPenetration'), peakJointForce: n('peakJointForce'), efficiency: n('efficiency'),
    brokenJoints: Math.max(0, Math.round(n('brokenJoints'))),
  };
}

/**
 * InventionSummary rebuilt field by field, like `summarizeResult`: finite numbers, booleans,
 * known integrity flags, string→number maps. Never throws; missing parts get neutral defaults.
 */
export function cleanInventionSummary(v: unknown): InventionSummary {
  const s = isObj(v) ? v : {};
  const fitness = finiteOr(s.fitness, -1e308);
  return {
    fitness, fitnessWorst: finiteOr(s.fitnessWorst, fitness), valid: boolOr(s.valid, false), success: boolOr(s.success, false),
    integrity: Array.isArray(s.integrity) ? [...new Set(s.integrity.filter((f): f is IntegrityFlag => typeof f === 'string' && (INTEGRITY_FLAGS as readonly string[]).includes(f)))] : [],
    objectives: numberMap(s.objectives), normalized: numberMap(s.normalized), penalties: numberMap(s.penalties), metrics: numberMap(s.metrics),
    physical: cleanPhysicalSummary(s.physical),
  };
}

const STAT_KEYS = [
  'generation', 'evaluations', 'best', 'mean', 'median', 'worst', 'std', 'bestEver', 'validFraction', 'successFraction',
  'genotypicDiversity', 'behavioralDiversity', 'speciesCount', 'archiveSize', 'coverage', 'mutationStrength', 'stagnation',
  'meanParts', 'meanJoints',
] as const satisfies readonly (keyof GenerationStats)[];

/** One GenerationStats entry, or null when it is not an object with a finite generation number. */
export function cleanGenerationStats(v: unknown): GenerationStats | null {
  if (!isObj(v) || typeof v.generation !== 'number' || !Number.isFinite(v.generation) || v.generation < 0) return null;
  const out = {} as Record<(typeof STAT_KEYS)[number], number>;
  for (const k of STAT_KEYS) out[k] = finiteOr(v[k], 0);
  out.generation = Math.floor(v.generation);
  return out as GenerationStats;
}

/** Per-generation history: malformed entries dropped, length bounded. */
export function cleanHistory(v: unknown, max = 100_000): GenerationStats[] {
  if (!Array.isArray(v)) return [];
  const out: GenerationStats[] = [];
  for (const e of v.slice(0, max)) { const c = cleanGenerationStats(e); if (c) out.push(c); }
  return out;
}

/**
 * EvolutionConfig rebuilt from the defaults: every known field must have the default's type
 * (finite numbers, booleans, a known algorithm id, a [number, number] pair, a string list).
 * Unknown fields (e.g. optional fields of a newer build) are kept only as primitives.
 */
export function cleanEvolutionConfig(v: unknown): EvolutionConfig {
  const c = isObj(v) ? v : {};
  const d = DEFAULT_EVOLUTION_CONFIG as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = { ...DEFAULT_EVOLUTION_CONFIG, mapElitesDims: [...DEFAULT_EVOLUTION_CONFIG.mapElitesDims], paretoObjectives: [] };
  for (const [k, x] of Object.entries(c)) {
    if (!isSafeKey(k)) continue;
    if (k === 'algorithm') { if (typeof x === 'string' && (ALGORITHM_IDS as readonly string[]).includes(x)) out[k] = x; continue; }
    if (k === 'mapElitesDims') {
      if (Array.isArray(x) && x.length === 2 && x.every((n) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < 1000)) out[k] = [x[0], x[1]];
      continue;
    }
    if (k === 'paretoObjectives') { if (Array.isArray(x)) out[k] = x.filter((s): s is string => typeof s === 'string').slice(0, 64).map((s) => s.slice(0, 100)); continue; }
    if (Object.hasOwn(d, k)) {
      if (typeof x === typeof d[k] && (typeof x !== 'number' || Number.isFinite(x))) out[k] = x;
      continue;
    }
    // unknown (newer optional) field: primitives only
    if ((typeof x === 'number' && Number.isFinite(x)) || typeof x === 'boolean') out[k] = x;
    else if (typeof x === 'string') out[k] = x.slice(0, 200);
  }
  return out as unknown as EvolutionConfig;
}

function cleanLineage(v: unknown): LineageRecord[] {
  if (!Array.isArray(v)) return [];
  const out: LineageRecord[] = [];
  for (const r of v.slice(0, 10_000)) {
    if (!isObj(r) || typeof r.id !== 'string') continue;
    out.push({
      id: r.id.slice(0, 200), parents: Array.isArray(r.parents) ? r.parents.filter((p): p is string => typeof p === 'string').slice(0, 8).map((p) => p.slice(0, 200)) : [],
      generation: Math.max(0, Math.floor(finiteOr(r.generation, 0))), operator: strOr(r.operator, '', 100), fitness: finiteOr(r.fitness, -1e308),
    });
  }
  return out;
}
const firstError = (issues: { severity: string; path?: string; message: string }[]): string => {
  const e = issues.find((i) => i.severity === 'error');
  return e ? `${e.path ? `${e.path}: ` : ''}${e.message}`.slice(0, 300) : 'failed validation';
};

/** Validate an untrusted genome; the parser's clean copy or an error message. */
export function cleanGenome(g: unknown): { genome: Genome } | { error: string } {
  const r = parseGenome(g);
  if (!r.genome || r.issues.some((i) => i.severity === 'error')) return { error: `invalid genome (${firstError(r.issues)})` };
  return { genome: r.genome };
}

function cleanIndividuals(list: unknown, what: string): Individual[] | string {
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list)) return `${what} is not an array`;
  const out: Individual[] = [];
  for (let i = 0; i < list.length; i++) {
    const ind = list[i] as unknown;
    if (!isObj(ind) || !isObj(ind.result)) return `${what}[${i}] is malformed`;
    const g = cleanGenome(ind.genome);
    if ('error' in g) return `${what}[${i}]: ${g.error}`;
    out.push({ ...(ind as unknown as Individual), genome: g.genome });
  }
  return out;
}

function cleanCheckpoint(c: CheckpointRecord): CheckpointRecord | string {
  const s = c.state as unknown;
  if (!isObj(s)) return 'state is not an object';
  if (!isObj(s.config) || !Array.isArray(s.history)) return 'state is malformed';
  const population = cleanIndividuals(s.population, 'population');
  if (typeof population === 'string') return population;
  const archive = cleanIndividuals(s.archive, 'archive');
  if (typeof archive === 'string') return archive;
  let bestEver: Individual | null = null;
  if (s.bestEver !== null && s.bestEver !== undefined) {
    const b = cleanIndividuals([s.bestEver], 'bestEver');
    if (typeof b === 'string') return b;
    bestEver = b[0];
  }
  return {
    id: c.id, experimentId: c.experimentId, generation: finiteOr(c.generation, 0), createdAt: finiteOr(c.createdAt, 0), bytes: Math.max(0, finiteOr(c.bytes, 0)),
    state: {
      ...(s as unknown as CheckpointRecord['state']), population, archive, bestEver,
      config: cleanEvolutionConfig(s.config), history: cleanHistory(s.history),
      generation: Math.max(0, Math.floor(finiteOr(s.generation, 0))), evaluations: Math.max(0, Math.floor(finiteOr(s.evaluations, 0))),
    },
  };
}

/** Inert image data URL (what decodeSnapshot admits); anything else is dropped. */
const THUMB = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

function cleanInvention(r: InventionRecord): InventionRecord | string {
  const g = cleanGenome(r.genome);
  if ('error' in g) return g.error;
  if (!isObj(r.summary)) return 'summary is missing';
  return cleanInventionRecordFields(r, g.genome);
}

function cleanInventionRecordFields(r: InventionRecord, genome: Genome): InventionRecord {
  const raw = r as unknown as Record<string, unknown>;
  const out: InventionRecord = {
    id: String(r.id).slice(0, 200), name: strOr(raw.name, 'Invention', 200), genome, challengeId: strOr(raw.challengeId, '', 200),
    summary: cleanInventionSummary(raw.summary), tags: Array.isArray(raw.tags) ? raw.tags.filter((t): t is string => typeof t === 'string').slice(0, 64).map((t) => t.slice(0, 64)) : [],
    lineage: cleanLineage(raw.lineage),
    notes: strOr(raw.notes, ''), createdAt: finiteOr(raw.createdAt, 0), updatedAt: finiteOr(raw.updatedAt, 0),
  };
  if (typeof raw.thumbnail === 'string' && raw.thumbnail.length <= 4 * 1024 * 1024 && THUMB.test(raw.thumbnail)) out.thumbnail = raw.thumbnail;
  if (typeof raw.experimentId === 'string') out.experimentId = raw.experimentId.slice(0, 200);
  return out;
}

/**
 * Read-path guard for a stored invention (IndexedDB is untrusted too: older builds, devtools,
 * other pages of a shared origin). Returns a render-safe copy, or null when the record is not
 * usable at all (no id or no valid genome).
 */
export function cleanInventionRecord(v: unknown): InventionRecord | null {
  if (!isObj(v) || typeof v.id !== 'string') return null;
  const g = cleanGenome(v.genome);
  if ('error' in g) return null;
  return cleanInventionRecordFields(v as unknown as InventionRecord, g.genome);
}

function cleanExperiment(e: ExperimentRecord): ExperimentRecord | string {
  const raw = e as unknown as Record<string, unknown>;
  if (typeof raw.id !== 'string') return 'id is missing';
  const statuses = ['running', 'paused', 'stopped', 'complete'];
  const perf = ['battery', 'balanced', 'max'];
  const out: ExperimentRecord = {
    id: raw.id.slice(0, 200),
    name: strOr(raw.name, 'Experiment', 200),
    challengeId: strOr(raw.challengeId, '', 200),
    config: cleanEvolutionConfig(raw.config),
    status: statuses.includes(raw.status as string) ? e.status : 'paused',
    perfMode: perf.includes(raw.perfMode as string) ? e.perfMode : 'balanced',
    robust: raw.robust === true,
    parentId: typeof raw.parentId === 'string' ? raw.parentId.slice(0, 200) : null,
    history: cleanHistory(raw.history),
    bestFitness: finiteOr(raw.bestFitness, -1e308),
    createdAt: finiteOr(raw.createdAt, 0), updatedAt: finiteOr(raw.updatedAt, 0),
  };
  if (typeof raw.difficulty === 'string') out.difficulty = raw.difficulty.slice(0, 100);
  if (typeof raw.branchedFromGeneration === 'number' && Number.isFinite(raw.branchedFromGeneration)) out.branchedFromGeneration = Math.max(0, Math.floor(raw.branchedFromGeneration));
  if (typeof raw.bestGenomeId === 'string') out.bestGenomeId = raw.bestGenomeId.slice(0, 200);
  if (typeof raw.notes === 'string') out.notes = raw.notes.slice(0, 4000);
  return out;
}

/** Read-path guard for a stored experiment record: a render-safe copy, or null when unusable. */
export function cleanExperimentRecord(v: unknown): ExperimentRecord | null {
  if (!isObj(v)) return null;
  const c = cleanExperiment(v as unknown as ExperimentRecord);
  return typeof c === 'string' ? null : c;
}

/** Keep only known settings whose value has the default's type. */
export function cleanSettings(settings: unknown): Partial<AppSettings> {
  const out: Record<string, unknown> = {};
  if (!isObj(settings)) return {};
  for (const [k, v] of Object.entries(settings)) {
    if (k === 'lastChallengeId') { if (typeof v === 'string' && v.length <= 200) out[k] = v; continue; }
    if (!Object.hasOwn(DEFAULT_SETTINGS, k)) continue;
    const d = (DEFAULT_SETTINGS as unknown as Record<string, unknown>)[k];
    if (typeof v !== typeof d) continue;
    if (typeof v === 'number' && !Number.isFinite(v)) continue;
    out[k] = v;
  }
  if (out.perfMode !== undefined && !['battery', 'balanced', 'max'].includes(out.perfMode as string)) delete out.perfMode;
  if (out.motion !== undefined && !['system', 'reduce', 'full'].includes(out.motion as string)) delete out.motion;
  for (const k of ['checkpointEvery', 'maxCheckpointsPerExperiment']) {
    if (out[k] !== undefined) out[k] = Math.max(k === 'checkpointEvery' ? 0 : 1, Math.min(10_000, Math.round(out[k] as number)));
  }
  return out as Partial<AppSettings>;
}

/**
 * Validate every record of a structurally decoded snapshot. Returns the clean
 * snapshot (only valid records, validator-normalised copies) and what was dropped.
 */
export function sanitizeLabSnapshot(snap: LabSnapshot, opts: SanitizeOptions = {}): { snapshot: LabSnapshot; rejected: ImportRejection[] } {
  const rejected: ImportRejection[] = [];
  const drop = (store: ImportStore, id: string, reason: string) => { rejected.push({ store, id: String(id).slice(0, 200), reason }); };

  const challenges: CustomChallengeRecord[] = [];
  for (const c of snap.challenges) {
    const v = validateChallenge(c.spec);
    if (!v.ok || !v.spec) { drop('challenges', c.id, `invalid challenge (${firstError(v.issues)})`); continue; }
    if (v.spec.id !== c.id) { drop('challenges', c.id, `record id does not match the challenge id "${v.spec.id}"`); continue; }
    if (opts.acceptChallenge && !opts.acceptChallenge(v.spec)) { drop('challenges', c.id, 'refused by the importer'); continue; }
    challenges.push({ id: c.id, spec: v.spec, source: c.source === 'user' ? 'user' : 'import', createdAt: finiteOr(c.createdAt, 0), updatedAt: finiteOr(c.updatedAt, 0) });
  }

  const packs: PackRecord[] = [];
  for (const p of snap.packs) {
    const v = validatePack(p.pack);
    if (!v.pack) { drop('packs', p.id, `invalid pack (${firstError(v.issues)})`); continue; }
    if (v.pack.id !== p.id) { drop('packs', p.id, `record id does not match the pack id "${v.pack.id}"`); continue; }
    for (const r of v.rejected) drop('packs', `${p.id}/${r.id ?? `#${r.index}`}`, 'invalid challenge inside the pack');
    const kept: ChallengeSpec[] = [];
    for (const spec of v.pack.challenges) {
      if (opts.acceptChallenge && !opts.acceptChallenge(spec)) drop('packs', `${p.id}/${spec.id}`, 'refused by the importer');
      else kept.push(spec);
    }
    const pack: ChallengePack = { ...v.pack, challenges: kept };
    packs.push({ id: p.id, pack, importedAt: finiteOr(p.importedAt, 0) });
  }

  const inventions: InventionRecord[] = [];
  for (const r of snap.inventions) {
    const c = cleanInvention(r);
    if (typeof c === 'string') drop('inventions', r.id, c); else inventions.push(c);
  }
  const checkpoints: CheckpointRecord[] = [];
  for (const r of snap.checkpoints) {
    const c = cleanCheckpoint(r);
    if (typeof c === 'string') drop('checkpoints', r.id, c); else checkpoints.push(c);
  }
  const experiments: ExperimentRecord[] = [];
  for (const r of snap.experiments) {
    const c = cleanExperiment(r);
    if (typeof c === 'string') drop('experiments', r.id, c); else experiments.push(c);
  }

  return {
    snapshot: { ...snap, experiments, checkpoints, inventions, challenges, packs, settings: cleanSettings(snap.settings) },
    rejected,
  };
}
