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
import type { ChallengePack, ChallengeSpec, Genome, Individual } from '@/core';
import { validateChallenge, validatePack } from '@/challenge';
import { parseGenome } from '@/genome';
import {
  DEFAULT_SETTINGS, type AppSettings, type CheckpointRecord, type CustomChallengeRecord, type ExperimentRecord,
  type InventionRecord, type LabSnapshot, type PackRecord,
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
    state: { ...(s as unknown as CheckpointRecord['state']), population, archive, bestEver },
  };
}

function cleanInvention(r: InventionRecord): InventionRecord | string {
  const g = cleanGenome(r.genome);
  if ('error' in g) return g.error;
  if (!isObj(r.summary)) return 'summary is missing';
  const out: InventionRecord = {
    id: r.id, name: strOr(r.name, 'Invention', 200), genome: g.genome, challengeId: r.challengeId,
    summary: r.summary, tags: Array.isArray(r.tags) ? r.tags.filter((t): t is string => typeof t === 'string').slice(0, 64).map((t) => t.slice(0, 64)) : [],
    lineage: Array.isArray(r.lineage) ? r.lineage.filter(isObj) as unknown as InventionRecord['lineage'] : [],
    notes: strOr(r.notes, ''), createdAt: finiteOr(r.createdAt, 0), updatedAt: finiteOr(r.updatedAt, 0),
  };
  if (typeof r.thumbnail === 'string') out.thumbnail = r.thumbnail; // decodeSnapshot already restricted it to inert image data URLs
  if (typeof r.experimentId === 'string') out.experimentId = r.experimentId;
  return out;
}

function cleanExperiment(e: ExperimentRecord): ExperimentRecord | string {
  const statuses = ['running', 'paused', 'stopped', 'complete'];
  const perf = ['battery', 'balanced', 'max'];
  return {
    ...e,
    name: strOr(e.name, 'Experiment', 200),
    status: statuses.includes(e.status) ? e.status : 'paused',
    perfMode: perf.includes(e.perfMode) ? e.perfMode : 'balanced',
    robust: e.robust === true,
    parentId: typeof e.parentId === 'string' ? e.parentId : null,
    history: e.history.filter(isObj) as unknown as ExperimentRecord['history'],
    bestFitness: finiteOr(e.bestFitness, -1e308),
    createdAt: finiteOr(e.createdAt, 0), updatedAt: finiteOr(e.updatedAt, 0),
  };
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
