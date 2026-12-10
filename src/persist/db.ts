import type { ChallengePack, ChallengeSpec, EngineState, EvalResult, Genome, Individual, LineageRecord } from '@/core';
import { createMemoryBackend, DB_VERSION, openIdbBackend, type Backend, type StoreName } from './backend';
import { decodeSnapshot, encodeSnapshot, SnapshotError } from './snapshot';
import {
  cleanEvolutionConfig, cleanExperimentRecord, cleanHistory, cleanInventionSummary, cleanSettings, sanitizeLabSnapshot, type ImportRejection,
} from './sanitize';

const finite = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
import { validateChallenge } from '@/challenge';
import {
  DEFAULT_SETTINGS, SNAPSHOT_FORMAT,
  type AppSettings, type CheckpointRecord, type CustomChallengeRecord, type ExperimentRecord,
  type InventionRecord, type InventionSummary, type LabSnapshot, type PackRecord, type SettingRow,
} from './types';

export interface StorageEstimate { usage: number; quota: number }

export interface OpenOptions {
  name?: string;
  /** Inject an IDBFactory (tests: fake-indexeddb). */
  idbFactory?: IDBFactory;
  /** Force the in-memory backend. */
  memory?: boolean;
  /** Storage estimate provider (defaults to navigator.storage.estimate). */
  estimate?: () => Promise<StorageEstimate | null>;
  now?: () => number;
}

export interface PruneOptions {
  /** Keep at most this many newest checkpoints per experiment. */
  keepPerExperiment?: number;
  /** When usage / quota exceeds this, delete oldest checkpoints (always keeping each experiment's newest). Default 0.8. */
  quotaRatio?: number;
  /** Hard cap on total checkpoint bytes (used when no storage estimate is available). */
  maxTotalBytes?: number;
}

/** Collection helper bound to one store. */
export class Collection<T extends { id: string }> {
  constructor(protected readonly b: Backend, protected readonly store: StoreName) {}
  get(id: string): Promise<T | undefined> { return this.b.get<T>(this.store, id); }
  put(v: T): Promise<void> { return this.b.put(this.store, v); }
  delete(id: string): Promise<void> { return this.b.delete(this.store, id); }
  list(): Promise<T[]> { return this.b.getAll<T>(this.store); }
  count(): Promise<number> { return this.b.count(this.store); }
  byIndex(index: string, value: IDBValidKey): Promise<T[]> { return this.b.getAllByIndex<T>(this.store, index, value); }
}

export function summarizeResult(r: EvalResult): InventionSummary {
  return {
    fitness: r.fitness, fitnessWorst: r.fitnessWorst, valid: r.valid, success: r.score.success, integrity: [...r.integrity],
    objectives: { ...r.score.objectives }, normalized: { ...r.score.normalized }, penalties: { ...r.score.penalties },
    metrics: { ...r.score.metrics }, physical: { ...r.physical, displacement: { ...r.physical.displacement } },
  };
}

/** Strip replays from individuals before storing a checkpoint (they are re-recordable on demand). */
export function compactEngineState(s: EngineState): EngineState {
  const strip = (i: Individual): Individual => (i.result.replay ? { ...i, result: { ...i.result, replay: undefined } } : i);
  return { ...s, population: s.population.map(strip), archive: s.archive.map(strip), bestEver: s.bestEver ? strip(s.bestEver) : null };
}

let idCounter = 0;
export function newId(prefix: string, now = Date.now()): string {
  idCounter = (idCounter + 1) % 0x10000;
  const rand = typeof crypto !== 'undefined' && 'getRandomValues' in crypto
    ? Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, '0')).join('')
    : idCounter.toString(16);
  return `${prefix}-${now.toString(36)}-${rand}${idCounter.toString(36)}`;
}

export class LabDb {
  readonly experiments: Collection<ExperimentRecord>;
  readonly checkpoints: Collection<CheckpointRecord>;
  readonly inventions: Collection<InventionRecord>;
  readonly challenges: Collection<CustomChallengeRecord>;
  readonly packs: Collection<PackRecord>;
  private readonly now: () => number;
  private readonly estimateFn: () => Promise<StorageEstimate | null>;

  constructor(private readonly backend: Backend, opts: OpenOptions = {}) {
    this.experiments = new Collection(backend, 'experiments');
    this.checkpoints = new Collection(backend, 'checkpoints');
    this.inventions = new Collection(backend, 'inventions');
    this.challenges = new Collection(backend, 'challenges');
    this.packs = new Collection(backend, 'packs');
    this.now = opts.now ?? Date.now;
    this.estimateFn = opts.estimate ?? defaultEstimate;
  }

  /** False when running on the in-memory fallback (data is lost on reload). */
  get persistent(): boolean { return this.backend.persistent; }

  // ── experiments ──
  async createExperiment(init: Omit<ExperimentRecord, 'id' | 'createdAt' | 'updatedAt' | 'history' | 'bestFitness' | 'status' | 'parentId'> & Partial<Pick<ExperimentRecord, 'parentId' | 'history' | 'status'>>): Promise<ExperimentRecord> {
    const t = this.now();
    const rec: ExperimentRecord = { history: [], bestFitness: -Infinity, status: 'running', parentId: null, ...init, id: newId('exp', t), createdAt: t, updatedAt: t };
    rec.bestFitness = rec.history.reduce((m, s) => Math.max(m, s.bestEver), -1e308);
    await this.experiments.put(rec);
    return rec;
  }

  async updateExperiment(id: string, patch: Partial<ExperimentRecord>): Promise<ExperimentRecord | undefined> {
    const cur = await this.experiments.get(id);
    if (!cur) return undefined;
    const next = { ...cur, ...patch, id, updatedAt: this.now() };
    await this.experiments.put(next);
    return next;
  }

  /** Branch: new experiment whose parent is `parentId`, seeded from a checkpoint. */
  async branchExperiment(parentId: string, checkpoint: CheckpointRecord, name?: string): Promise<ExperimentRecord> {
    const parent = await this.experiments.get(parentId);
    if (!parent) throw new Error(`No experiment ${parentId}`);
    const rec = await this.createExperiment({
      name: name ?? `${parent.name} · branch @${checkpoint.generation}`, challengeId: parent.challengeId, config: checkpoint.state.config,
      perfMode: parent.perfMode, robust: parent.robust, difficulty: parent.difficulty, parentId, branchedFromGeneration: checkpoint.generation,
      history: checkpoint.state.history, status: 'paused',
    });
    await this.saveCheckpoint(rec.id, checkpoint.state);
    return rec;
  }

  /** Delete an experiment and its checkpoints. Children keep a dangling parentId (shown as "parent deleted"). */
  async deleteExperiment(id: string): Promise<void> {
    const cps = await this.checkpoints.byIndex('byExperiment', id);
    await this.backend.deleteMany('checkpoints', cps.map((c) => c.id));
    await this.experiments.delete(id);
  }

  /** Stored experiments, newest first — sanitised on read (render-safe config/history; unusable records skipped). */
  async listExperiments(): Promise<ExperimentRecord[]> {
    return (await this.experiments.list()).map(cleanExperimentRecord).filter((e): e is ExperimentRecord => e !== null).sort((a, b) => b.updatedAt - a.updatedAt);
  }
  /** One experiment, sanitised on read (see listExperiments). */
  async getExperiment(id: string): Promise<ExperimentRecord | undefined> {
    return cleanExperimentRecord(await this.experiments.get(id)) ?? undefined;
  }

  // ── checkpoints ──
  async saveCheckpoint(experimentId: string, state: EngineState, opts: { keep?: number } = {}): Promise<CheckpointRecord> {
    const compact = compactEngineState(state);
    const bytes = approxBytes(compact);
    const t = this.now();
    const rec: CheckpointRecord = { id: newId('cp', t), experimentId, generation: state.generation, createdAt: t, bytes, state: compact };
    await this.checkpoints.put(rec);
    await this.updateExperiment(experimentId, { history: state.history, bestFitness: state.bestEver?.result.fitness ?? -1e308, bestGenomeId: state.bestEver?.genome.id });
    await this.pruneCheckpoints({ keepPerExperiment: opts.keep ?? (await this.getSettings()).maxCheckpointsPerExperiment });
    return rec;
  }

  /** Newest checkpoint of an experiment; its config and history are sanitised on read (they are rendered). */
  async latestCheckpoint(experimentId: string): Promise<CheckpointRecord | undefined> {
    const cps = await this.checkpoints.byIndex('byExperiment', experimentId);
    const cp = cps.filter((c) => c && typeof c === 'object' && c.state && typeof c.state === 'object')
      .sort((a, b) => finite(b.generation) - finite(a.generation) || finite(b.createdAt) - finite(a.createdAt))[0];
    if (!cp) return undefined;
    return { ...cp, generation: finite(cp.generation), state: { ...cp.state, config: cleanEvolutionConfig(cp.state.config), history: cleanHistory(cp.state.history) } };
  }

  /** Quota-aware pruning. Returns ids of deleted checkpoints. */
  async pruneCheckpoints(opts: PruneOptions = {}): Promise<string[]> {
    const keep = Math.max(1, opts.keepPerExperiment ?? DEFAULT_SETTINGS.maxCheckpointsPerExperiment);
    const all = await this.checkpoints.list();
    const byExp = new Map<string, CheckpointRecord[]>();
    for (const c of all) (byExp.get(c.experimentId) ?? byExp.set(c.experimentId, []).get(c.experimentId)!).push(c);
    const doomed = new Set<string>();
    const newest = new Set<string>();
    for (const list of byExp.values()) {
      list.sort((a, b) => b.createdAt - a.createdAt || b.generation - a.generation);
      newest.add(list[0].id);
      list.slice(keep).forEach((c) => doomed.add(c.id));
    }
    // quota pass
    const survivors = all.filter((c) => !doomed.has(c.id)).sort((a, b) => a.createdAt - b.createdAt);
    let total = survivors.reduce((s, c) => s + c.bytes, 0);
    const est = await this.estimateFn().catch(() => null);
    const ratio = opts.quotaRatio ?? 0.8;
    let overBy = 0;
    if (est && est.quota > 0) overBy = Math.max(0, est.usage - est.quota * ratio);
    if (opts.maxTotalBytes !== undefined) overBy = Math.max(overBy, total - opts.maxTotalBytes);
    for (const c of survivors) {
      if (overBy <= 0) break;
      if (newest.has(c.id)) continue;
      doomed.add(c.id); overBy -= c.bytes; total -= c.bytes;
    }
    if (doomed.size) await this.backend.deleteMany('checkpoints', [...doomed]);
    return [...doomed];
  }

  // ── inventions ──
  async saveInvention(input: { genome: Genome; challengeId: string; result: EvalResult; name?: string; thumbnail?: string; tags?: string[]; lineage?: LineageRecord[]; notes?: string; experimentId?: string }): Promise<InventionRecord> {
    const t = this.now();
    const rec: InventionRecord = {
      id: newId('inv', t), name: input.name ?? input.genome.name ?? `Invention ${input.genome.id.slice(-6)}`, genome: input.genome, challengeId: input.challengeId,
      summary: cleanInventionSummary(summarizeResult(input.result)), thumbnail: input.thumbnail, tags: input.tags ?? [], lineage: input.lineage ?? [], notes: input.notes ?? '',
      experimentId: input.experimentId, createdAt: t, updatedAt: t,
    };
    await this.inventions.put(rec);
    return rec;
  }

  async updateInvention(id: string, patch: Partial<Pick<InventionRecord, 'name' | 'tags' | 'notes' | 'thumbnail'>>): Promise<InventionRecord | undefined> {
    const cur = await this.inventions.get(id);
    if (!cur) return undefined;
    const next = { ...cur, ...patch, updatedAt: this.now() };
    await this.inventions.put(next);
    return next;
  }

  // ── challenges & packs ──
  async saveChallenge(spec: ChallengeSpec, source: CustomChallengeRecord['source'] = 'user'): Promise<CustomChallengeRecord> {
    const t = this.now();
    const prev = await this.challenges.get(spec.id);
    const rec: CustomChallengeRecord = { id: spec.id, spec, source, createdAt: prev?.createdAt ?? t, updatedAt: t };
    await this.challenges.put(rec);
    return rec;
  }
  async savePack(pack: ChallengePack): Promise<PackRecord> {
    const rec: PackRecord = { id: pack.id, pack, importedAt: this.now() };
    await this.packs.put(rec);
    return rec;
  }

  // ── settings ──
  async getSettings(): Promise<AppSettings> {
    const rows = await this.backend.getAll<SettingRow>('settings');
    const stored: Record<string, unknown> = {};
    // Object.hasOwn, not `in`: a row keyed "__proto__"/"toString" must never touch the prototype chain.
    for (const r of rows) if (typeof r?.key === 'string' && (Object.hasOwn(DEFAULT_SETTINGS, r.key) || r.key === 'lastChallengeId')) stored[r.key] = r.value;
    // stored rows are untrusted too: same key/type/enum filter as a backup import
    return { ...DEFAULT_SETTINGS, ...cleanSettings(stored) } as AppSettings;
  }
  async saveSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
    await this.backend.putMany<SettingRow>('settings', Object.entries(patch).map(([key, value]) => ({ key, value })));
    return this.getSettings();
  }

  // ── snapshot ──
  async exportSnapshot(): Promise<LabSnapshot> {
    const s = await this.getSettings();
    return {
      format: SNAPSHOT_FORMAT, version: 1, schemaVersion: DB_VERSION, exportedAt: this.now(),
      experiments: await this.experiments.list(), checkpoints: await this.checkpoints.list(), inventions: await this.inventions.list(),
      challenges: await this.challenges.list(), packs: await this.packs.list(), settings: s,
    };
  }
  async exportJson(): Promise<string> { return encodeSnapshot(await this.exportSnapshot()); }

  /**
   * Import a snapshot (untrusted). 'merge' upserts by id; 'replace' clears every store first.
   *
   * Safe by default: every record is validated BEFORE anything is written — custom challenges and packs
   * through the challenge validator (only the validator's clean copies are stored), genomes of inventions
   * and checkpoints through `parseGenome`, settings by key and type. Invalid records are dropped and
   * listed in `rejected`; a structurally unusable file throws `SnapshotError` (never another error type)
   * and leaves the database untouched (also in 'replace' mode).
   * `acceptChallenge` is an optional EXTRA filter applied to already-validated specs.
   */
  async importSnapshot(
    input: string | LabSnapshot,
    opts: { mode?: 'merge' | 'replace'; acceptChallenge?: (spec: ChallengeSpec) => boolean } = {},
  ): Promise<{ counts: Record<string, number>; rejectedChallenges: string[]; rejected: ImportRejection[] }> {
    let snap: LabSnapshot;
    let rejected: ImportRejection[];
    try {
      const decoded = typeof input === 'string' ? decodeSnapshot(input) : decodeSnapshot(encodeSnapshot(input));
      ({ snapshot: snap, rejected } = sanitizeLabSnapshot(decoded, { acceptChallenge: opts.acceptChallenge }));
    } catch (e) {
      if (e instanceof SnapshotError) throw e;
      throw new SnapshotError(`Malformed snapshot (${e instanceof Error ? e.message.slice(0, 200) : 'unreadable'})`);
    }
    if (opts.mode === 'replace') for (const s of ['experiments', 'checkpoints', 'inventions', 'challenges', 'packs', 'settings'] as const) await this.backend.clear(s);
    await this.backend.putMany('experiments', snap.experiments);
    await this.backend.putMany('checkpoints', snap.checkpoints);
    await this.backend.putMany('inventions', snap.inventions);
    await this.backend.putMany('challenges', snap.challenges);
    await this.backend.putMany('packs', snap.packs);
    await this.saveSettings(snap.settings);
    return {
      counts: {
        experiments: snap.experiments.length, checkpoints: snap.checkpoints.length, inventions: snap.inventions.length,
        challenges: snap.challenges.length, packs: snap.packs.length,
      },
      rejectedChallenges: rejected.filter((r) => r.store === 'challenges').map((r) => r.id),
      rejected,
    };
  }

  /**
   * Stored custom challenges, re-validated on read: only records whose spec passes `validateChallenge`
   * are returned, with the validator's clean copy as `spec`. Use this (not `challenges.list()`) anywhere
   * a stored spec is simulated, rendered or shared — records written through `saveChallenge` or by older
   * versions are not guaranteed to be valid.
   */
  async listValidChallenges(): Promise<{ valid: CustomChallengeRecord[]; invalid: { id: string; reason: string }[] }> {
    const valid: CustomChallengeRecord[] = [];
    const invalid: { id: string; reason: string }[] = [];
    for (const r of await this.challenges.list()) {
      const v = validateChallenge(r.spec);
      if (v.ok && v.spec) valid.push({ ...r, spec: v.spec });
      else invalid.push({ id: r.id, reason: v.issues.find((i) => i.severity === 'error')?.message ?? 'invalid' });
    }
    return { valid, invalid };
  }

  /** Empty some stores (error recovery: "reset this store"). Other stores are untouched. */
  async clearStores(stores: readonly ('experiments' | 'checkpoints' | 'inventions' | 'challenges' | 'packs' | 'settings')[]): Promise<void> {
    for (const s of stores) await this.backend.clear(s);
  }

  async clearAll(): Promise<void> {
    for (const s of ['experiments', 'checkpoints', 'inventions', 'challenges', 'packs', 'settings'] as const) await this.backend.clear(s);
  }

  async estimate(): Promise<StorageEstimate | null> { return this.estimateFn().catch(() => null); }

  close(): void { this.backend.close(); }
}

function approxBytes(v: unknown): number {
  try { return JSON.stringify(v).length; } catch { return 0; }
}

async function defaultEstimate(): Promise<StorageEstimate | null> {
  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) return null;
  const e = await navigator.storage.estimate();
  return { usage: e.usage ?? 0, quota: e.quota ?? 0 };
}

/** Open the lab database; falls back to memory if IndexedDB is unavailable or fails to open. */
export async function openLabDb(opts: OpenOptions = {}): Promise<LabDb> {
  let backend: Backend;
  const hasIdb = !!opts.idbFactory || (typeof indexedDB !== 'undefined' && indexedDB !== null);
  if (opts.memory || !hasIdb) backend = createMemoryBackend();
  else {
    try { backend = await openIdbBackend(opts.name, opts.idbFactory); }
    catch { backend = createMemoryBackend(); }
  }
  return new LabDb(backend, opts);
}
