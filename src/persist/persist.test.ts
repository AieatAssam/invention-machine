import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { DEFAULT_EVOLUTION_CONFIG, type EngineState, type EvalResult, type Genome, type Individual } from '@/core';
import { openIdbBackend, DB_VERSION } from './backend';
import { decodeSnapshot, encodeSnapshot, SnapshotError } from './snapshot';
import { openLabDb, type LabDb } from './db';
import { DEFAULT_SETTINGS } from './types';

const genome = (id: string): Genome => ({ formatVersion: 1, id, parts: [], joints: [], gears: [], sensors: [], controllers: [], lineage: { parents: [], generation: 0, operator: 'random' } });
const result = (id: string, fitness: number, withReplay = false): EvalResult => ({
  genomeId: id, challengeId: 'c1', valid: true, integrity: [], fitness, fitnessWorst: fitness,
  score: { fitness, objectives: { a: 1 }, normalized: { a: 0.5 }, metrics: {}, penalties: {}, success: fitness > 1, disqualified: null },
  physical: { mass: 1, partCount: 1, jointCount: 0, motorCount: 0, complexity: 1, energyUsed: 0, workDone: 0, peakPower: 0, displacement: { x: 0, y: 0 }, maxSpeed: 0, maxPenetration: 0, peakJointForce: 0, efficiency: 0, brokenJoints: 0 },
  behavior: [0, 0, 0, 0, 0, 0, 0, 0], simSteps: 10, simTime: 1, wallMs: 1,
  replay: withReplay ? { replayFormatVersion: 1, scene: { challengeId: 'c1', genomeId: id, bodies: [], joints: [], gears: [], regions: [], mounts: [], bounds: { min: { x: 0, y: 0 }, max: { x: 1, y: 1 } }, dt: 0.01 }, frameDt: 0.1, frameCount: 2, transforms: new Float32Array([1, 2, 3, 4, 5, 6]), energy: new Float32Array(10), seed: 1, variationIndex: 0 } : undefined,
});
const ind = (id: string, f: number, replay = false): Individual => ({ genome: genome(id), result: result(id, f, replay), score: f });
const state = (gen: number): EngineState => ({
  engineFormatVersion: 1, config: DEFAULT_EVOLUTION_CONFIG, rng: { a: 1, b: 2, c: 3, d: 4 }, generation: gen, evaluations: gen * 10,
  population: [ind(`g${gen}a`, gen, true), ind(`g${gen}b`, gen - 1)], archive: [], bestEver: ind(`g${gen}a`, gen, true),
  history: Array.from({ length: gen + 1 }, (_, g) => ({ generation: g, evaluations: g * 10, best: g, mean: g / 2, median: g / 2, worst: 0, std: 1, bestEver: g, validFraction: 1, successFraction: 0, genotypicDiversity: 1, behavioralDiversity: 1, speciesCount: 1, archiveSize: 0, coverage: 0, mutationStrength: 0.3, stagnation: 0, meanParts: 3, meanJoints: 2 })),
  internal: { sigma: 0.2 },
});

async function freshIdb(extra: Partial<Parameters<typeof openLabDb>[0]> = {}): Promise<LabDb> {
  let t = 1000;
  return openLabDb({ idbFactory: new IDBFactory(), name: 'test', now: () => (t += 10), estimate: async () => null, ...extra });
}

describe.each([
  ['indexeddb', () => freshIdb()],
  ['memory', () => openLabDb({ memory: true, estimate: async () => null })],
])('LabDb on %s', (_name, open) => {
  it('creates, updates and lists experiments', async () => {
    const db = await open();
    const e = await db.createExperiment({ name: 'A', challengeId: 'c1', config: DEFAULT_EVOLUTION_CONFIG, perfMode: 'balanced', robust: false });
    expect(e.parentId).toBeNull();
    await db.updateExperiment(e.id, { status: 'paused', notes: 'hi' });
    const list = await db.listExperiments();
    expect(list).toHaveLength(1);
    expect(list[0].status).toBe('paused');
    expect((await db.experiments.byIndex('byChallenge', 'c1')).length).toBe(1);
  });

  it('saves checkpoints without replays and restores them', async () => {
    const db = await open();
    const e = await db.createExperiment({ name: 'A', challengeId: 'c1', config: DEFAULT_EVOLUTION_CONFIG, perfMode: 'balanced', robust: false });
    await db.saveCheckpoint(e.id, state(3));
    const cp = await db.latestCheckpoint(e.id);
    expect(cp?.generation).toBe(3);
    expect(cp?.state.population[0].result.replay).toBeUndefined();
    expect(cp?.state.internal).toEqual({ sigma: 0.2 });
    const exp = await db.experiments.get(e.id);
    expect(exp?.history).toHaveLength(4);
    expect(exp?.bestFitness).toBe(3);
  });

  it('branches with a parent pointer and copies the checkpoint', async () => {
    const db = await open();
    const e = await db.createExperiment({ name: 'Root', challengeId: 'c1', config: DEFAULT_EVOLUTION_CONFIG, perfMode: 'max', robust: true });
    const cp = await db.saveCheckpoint(e.id, state(5));
    const br = await db.branchExperiment(e.id, cp);
    expect(br.parentId).toBe(e.id);
    expect(br.branchedFromGeneration).toBe(5);
    expect(br.robust).toBe(true);
    expect((await db.latestCheckpoint(br.id))?.generation).toBe(5);
    expect((await db.experiments.byIndex('byParent', e.id)).map((x) => x.id)).toEqual([br.id]);
    await db.deleteExperiment(e.id);
    expect(await db.latestCheckpoint(e.id)).toBeUndefined();
    expect(await db.latestCheckpoint(br.id)).toBeDefined();
  });

  it('prunes to N checkpoints per experiment', async () => {
    const db = await open();
    const e = await db.createExperiment({ name: 'A', challengeId: 'c1', config: DEFAULT_EVOLUTION_CONFIG, perfMode: 'balanced', robust: false });
    for (let g = 1; g <= 6; g++) await db.saveCheckpoint(e.id, state(g), { keep: 3 });
    const cps = await db.checkpoints.byIndex('byExperiment', e.id);
    expect(cps.map((c) => c.generation).sort()).toEqual([4, 5, 6]);
  });

  it('stores inventions and settings', async () => {
    const db = await open();
    const inv = await db.saveInvention({ genome: genome('x'), challengeId: 'c1', result: result('x', 2, true), tags: ['walker'], thumbnail: 'data:image/png;base64,AAAA' });
    expect(inv.summary.success).toBe(true);
    expect((inv.summary as unknown as { replay?: unknown }).replay).toBeUndefined();
    await db.updateInvention(inv.id, { notes: 'nice' });
    expect((await db.inventions.get(inv.id))?.notes).toBe('nice');
    expect(await db.getSettings()).toEqual(DEFAULT_SETTINGS);
    const s = await db.saveSettings({ perfMode: 'battery', lastChallengeId: 'c9' });
    expect(s.perfMode).toBe('battery');
    expect(s.lastChallengeId).toBe('c9');
  });

  it('round-trips a full snapshot (merge and replace)', async () => {
    const db = await open();
    const e = await db.createExperiment({ name: 'A', challengeId: 'c1', config: DEFAULT_EVOLUTION_CONFIG, perfMode: 'balanced', robust: false });
    // keep a replay inside a checkpoint to test typed-array encoding
    await db.checkpoints.put({ id: 'cp-raw', experimentId: e.id, generation: 1, createdAt: 1, bytes: 10, state: state(1) });
    await db.saveInvention({ genome: genome('x'), challengeId: 'c1', result: result('x', 1) });
    await db.saveSettings({ animatePreviews: false });
    const json = await db.exportJson();
    const db2 = await open();
    await db2.saveInvention({ genome: genome('y'), challengeId: 'c2', result: result('y', 1) });
    const r = await db2.importSnapshot(json, { mode: 'replace' });
    expect(r.counts.experiments).toBe(1);
    expect(await db2.inventions.count()).toBe(1);
    const cp = await db2.checkpoints.get('cp-raw');
    const tr = cp!.state.population[0].result.replay!.transforms;
    expect(tr).toBeInstanceOf(Float32Array);
    expect(Array.from(tr)).toEqual([1, 2, 3, 4, 5, 6]);
    expect((await db2.getSettings()).animatePreviews).toBe(false);
  });
});

describe('quota-aware pruning', () => {
  it('deletes oldest checkpoints when over quota but keeps newest per experiment', async () => {
    let usage = 900;
    const db = await freshIdb({ estimate: async () => ({ usage, quota: 1000 }) });
    const a = await db.createExperiment({ name: 'A', challengeId: 'c1', config: DEFAULT_EVOLUTION_CONFIG, perfMode: 'balanced', robust: false });
    const b = await db.createExperiment({ name: 'B', challengeId: 'c1', config: DEFAULT_EVOLUTION_CONFIG, perfMode: 'balanced', robust: false });
    for (const [id, gen] of [[a.id, 1], [b.id, 1], [a.id, 2], [b.id, 2]] as const) await db.checkpoints.put({ id: `${id}-${gen}`, experimentId: id, generation: gen, createdAt: gen * 100 + (id === b.id ? 1 : 0), bytes: 60, state: state(gen) });
    const deleted = await db.pruneCheckpoints({ keepPerExperiment: 10, quotaRatio: 0.8 });
    // 100 bytes over → two oldest go; the newest of each experiment remain
    expect(deleted.sort()).toEqual([`${a.id}-1`, `${b.id}-1`].sort());
    usage = 0;
    expect(await db.pruneCheckpoints({ keepPerExperiment: 10 })).toEqual([]);
  });

  it('respects a byte cap without an estimate', async () => {
    const db = await freshIdb();
    const a = await db.createExperiment({ name: 'A', challengeId: 'c1', config: DEFAULT_EVOLUTION_CONFIG, perfMode: 'balanced', robust: false });
    for (let g = 1; g <= 4; g++) await db.checkpoints.put({ id: `cp${g}`, experimentId: a.id, generation: g, createdAt: g, bytes: 100, state: state(g) });
    const deleted = await db.pruneCheckpoints({ keepPerExperiment: 10, maxTotalBytes: 250 });
    expect(deleted.sort()).toEqual(['cp1', 'cp2']);
  });
});

describe('schema', () => {
  it('creates all stores and indexes at the current version and reopens idempotently', async () => {
    const f = new IDBFactory();
    const b1 = await openIdbBackend('schema', f);
    await b1.put('settings', { key: 'k', value: 1 });
    b1.close();
    const b2 = await openIdbBackend('schema', f);
    expect(await b2.get('settings', 'k')).toEqual({ key: 'k', value: 1 });
    expect(await b2.getAllByIndex('checkpoints', 'byExperiment', 'none')).toEqual([]);
    b2.close();
    expect(DB_VERSION).toBeGreaterThanOrEqual(2);
  });

  it('upgrades a v1 database to the current version, keeping data', async () => {
    const f = new IDBFactory();
    await new Promise<void>((resolve, reject) => {
      const req = f.open('legacy', 1);
      req.onupgradeneeded = () => { for (const s of ['experiments', 'checkpoints', 'inventions', 'challenges', 'packs']) req.result.createObjectStore(s, { keyPath: 'id' }); req.result.createObjectStore('settings', { keyPath: 'key' }); };
      req.onsuccess = () => { const tx = req.result.transaction('inventions', 'readwrite'); tx.objectStore('inventions').put({ id: 'old', challengeId: 'c1', createdAt: 1 }); tx.oncomplete = () => { req.result.close(); resolve(); }; };
      req.onerror = () => reject(req.error);
    });
    const b = await openIdbBackend('legacy', f);
    expect(await b.getAllByIndex('inventions', 'byChallenge', 'c1')).toHaveLength(1);
    b.close();
  });
});

describe('snapshot codec', () => {
  it('rejects foreign and malformed input', () => {
    expect(() => decodeSnapshot('nope')).toThrow(SnapshotError);
    expect(() => decodeSnapshot('{"format":"other"}')).toThrow(SnapshotError);
    const base = { format: 'invention-machine-snapshot', version: 1, schemaVersion: 2, exportedAt: 0, experiments: [], checkpoints: [], inventions: [], challenges: [], packs: [], settings: {} };
    expect(() => decodeSnapshot(JSON.stringify({ ...base, experiments: [{ name: 'no id' }] }))).toThrow(SnapshotError);
    expect(() => decodeSnapshot(JSON.stringify({ ...base, checkpoints: [{ id: 'a', $f32: 'x' }] }))).toThrow(SnapshotError);
    expect(() => decodeSnapshot(JSON.stringify({ ...base, version: 9 }))).toThrow(/version/);
  });

  it('drops non-image thumbnails and prototype keys', () => {
    const base = { format: 'invention-machine-snapshot', version: 1, schemaVersion: 2, exportedAt: 0, experiments: [], checkpoints: [], challenges: [], packs: [], settings: {} };
    const text = JSON.stringify({ ...base, inventions: [{ id: 'i', genome: {}, challengeId: 'c', thumbnail: 'javascript:alert(1)' }] }).replace('"genome":{}', '"genome":{"__proto__":{"polluted":true}}');
    const snap = decodeSnapshot(text);
    expect(snap.inventions[0].thumbnail).toBeUndefined();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.hasOwn(snap.inventions[0].genome, '__proto__')).toBe(false);
  });

  it('encodes typed arrays losslessly', () => {
    const arr = new Float32Array([0.1, -2.5, 1e6]);
    const text = encodeSnapshot({ format: 'invention-machine-snapshot', version: 1, schemaVersion: 2, exportedAt: 0, experiments: [], checkpoints: [{ id: 'c', experimentId: 'e', generation: 0, createdAt: 0, bytes: 0, state: { x: arr } as unknown as EngineState }], inventions: [], challenges: [], packs: [], settings: {} });
    const back = decodeSnapshot(text).checkpoints[0].state as unknown as { x: Float32Array };
    expect(Array.from(back.x)).toEqual(Array.from(arr));
  });
});
