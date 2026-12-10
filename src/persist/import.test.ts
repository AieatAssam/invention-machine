/**
 * Backup import is UNTRUSTED input: importSnapshot must validate every record itself (D9) and only ever
 * fail with SnapshotError (D16), leaving the database untouched on failure.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_EVOLUTION_CONFIG, Rng, type EngineState, type EvalResult, type Genome, type Individual } from '@/core';
import { validateChallenge } from '@/challenge';
import { parseGenome } from '@/genome';
import { SEED_CHALLENGES } from '@/challenges/seed';
import { openLabDb, type LabDb } from './db';
import { SnapshotError } from './snapshot';

const sprint = SEED_CHALLENGES.find((c) => c.id === 'sprint')!;
const crate = SEED_CHALLENGES.find((c) => c.id === 'crate-lift')!;
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

const genome = (id: string): Genome => ({
  formatVersion: 1, id,
  parts: [{ id: 'p', kind: 'plate', x: 0, y: 0, angle: 0, width: 0.5, height: 0.2, density: 100, friction: 0.8, restitution: 0, layer: 0 }],
  joints: [], gears: [], sensors: [], controllers: [], lineage: { parents: [], generation: 0, operator: 'random' },
});
const result = (id: string, fitness: number): EvalResult => ({
  genomeId: id, challengeId: 'sprint', valid: true, integrity: [], fitness, fitnessWorst: fitness,
  score: { fitness, objectives: { a: fitness }, normalized: { a: 0.5 }, metrics: {}, penalties: {}, success: false, disqualified: null },
  behavior: [0, 0, 0, 0, 0, 0, 0, 0], physical: { mass: 1, parts: 1, joints: 0, motors: 0, energyUsed: 0, peakPower: 0, displacement: { x: 0, y: 0 } },
  simTime: 1, simSteps: 60, wallMs: 1,
} as unknown as EvalResult);
const ind = (id: string, f: number): Individual => ({ genome: genome(id), result: result(id, f), score: f });
const state = (): EngineState => ({
  engineFormatVersion: 1, config: DEFAULT_EVOLUTION_CONFIG, rng: { a: 1, b: 2, c: 3, d: 4 }, generation: 1, evaluations: 10,
  population: [ind('a', 1), ind('b', 0)], archive: [], bestEver: ind('a', 1), history: [], internal: { sigma: 0.2 },
} as unknown as EngineState);

async function richDb(): Promise<LabDb> {
  const db = await openLabDb({ memory: true, estimate: async () => null });
  const e = await db.createExperiment({ name: 'E', challengeId: 'sprint', config: DEFAULT_EVOLUTION_CONFIG, perfMode: 'balanced', robust: false });
  await db.checkpoints.put({ id: 'cp', experimentId: e.id, generation: 1, createdAt: 1, bytes: 10, state: state() });
  await db.saveInvention({ genome: genome('x'), challengeId: 'sprint', result: result('x', 1), thumbnail: 'data:image/png;base64,AAAA' });
  await db.saveChallenge({ ...clone(sprint), id: 'my-sprint' });
  await db.savePack({ packFormatVersion: 1, id: 'pk', title: 'Pack', challenges: [clone(crate)] });
  await db.saveSettings({ animatePreviews: false });
  return db;
}
const fresh = () => openLabDb({ memory: true, estimate: async () => null });

/** Everything a successful import stored must pass the validators. */
async function expectAllStoredValid(db: LabDb): Promise<void> {
  for (const c of await db.challenges.list()) {
    expect(validateChallenge(c.spec).ok).toBe(true);
    expect(c.id).toBe(c.spec.id);
  }
  for (const p of await db.packs.list()) for (const c of p.pack.challenges) expect(validateChallenge(c).ok).toBe(true);
  for (const inv of await db.inventions.list()) expect(parseGenome(inv.genome).issues.filter((i) => i.severity === 'error')).toEqual([]);
  for (const cp of await db.checkpoints.list()) {
    for (const i of [...cp.state.population, ...cp.state.archive, ...(cp.state.bestEver ? [cp.state.bestEver] : [])]) {
      expect(parseGenome(i.genome).issues.filter((x) => x.severity === 'error')).toEqual([]);
    }
  }
}

describe('importSnapshot validates by default (D9)', () => {
  it('round-trips a rich snapshot unchanged in substance', async () => {
    const text = await (await richDb()).exportJson();
    const db = await fresh();
    const r = await db.importSnapshot(text, { mode: 'merge' });
    expect(r.rejected).toEqual([]);
    expect(r.counts).toEqual({ experiments: 1, checkpoints: 1, inventions: 1, challenges: 1, packs: 1 });
    expect((await db.challenges.get('my-sprint'))!.spec).toEqual(validateChallenge({ ...clone(sprint), id: 'my-sprint' }).spec);
    expect((await db.packs.get('pk'))!.pack.challenges.map((c) => c.id)).toEqual(['crate-lift']);
    expect((await db.getSettings()).animatePreviews).toBe(false);
    await expectAllStoredValid(db);
  });

  it('drops invalid challenges, pack members, genomes and settings and reports them', async () => {
    const good = JSON.parse(await (await richDb()).exportJson());
    const evil = { ...clone(sprint), id: 'evil', simulation: { ...sprint.simulation, duration: 1e9 }, visual: { description: 'x', accent: 'url(https://tracker.example/x)' } };
    good.challenges.push({ id: 'evil', spec: evil, source: 'import', createdAt: 0, updatedAt: 0 });
    good.challenges.push({ id: 'mismatch', spec: { ...clone(sprint), id: 'other' }, source: 'import', createdAt: 0, updatedAt: 0 });
    good.packs[0].pack.challenges.push({ ...clone(crate), id: 'bad-in-pack', difficulty: 99 });
    good.inventions.push({ ...good.inventions[0], id: 'inv-bad', genome: { ...genome('z'), parts: 'nope' } });
    good.checkpoints.push({ ...good.checkpoints[0], id: 'cp-bad', state: { ...good.checkpoints[0].state, population: [{ genome: { id: 1 }, result: {} }] } });
    good.settings = { perfMode: 'warp', checkpointEvery: 'x', animatePreviews: true, motion: 'full', bogus: 1 };
    const db = await fresh();
    const r = await db.importSnapshot(JSON.stringify(good), { mode: 'merge' });
    expect(r.counts.challenges).toBe(1);
    expect(r.rejectedChallenges.sort()).toEqual(['evil', 'mismatch']);
    const ids = r.rejected.map((x) => `${x.store}:${x.id}`).sort();
    expect(ids).toEqual(['challenges:evil', 'challenges:mismatch', 'checkpoints:cp-bad', 'inventions:inv-bad', 'packs:pk/bad-in-pack']);
    expect((await db.packs.get('pk'))!.pack.challenges.map((c) => c.id)).toEqual(['crate-lift']);
    const s = await db.getSettings();
    expect(s.perfMode).toBe('balanced');
    expect(s.motion).toBe('full');
    expect((s as unknown as Record<string, unknown>).bogus).toBeUndefined();
    await expectAllStoredValid(db);
  });

  it('acceptChallenge is an extra filter on top of validation', async () => {
    const text = await (await richDb()).exportJson();
    const db = await fresh();
    const r = await db.importSnapshot(text, { mode: 'merge', acceptChallenge: (s) => s.id !== 'my-sprint' });
    expect(r.counts.challenges).toBe(0);
    expect(r.rejectedChallenges).toEqual(['my-sprint']);
  });

  it('a malformed file in replace mode leaves the database untouched', async () => {
    const db = await richDb();
    const before = await db.exportJson();
    const bad = JSON.parse(before);
    bad.packs = [{ id: 'p', pack: {} }];
    await expect(db.importSnapshot(JSON.stringify(bad), { mode: 'replace' })).rejects.toBeInstanceOf(SnapshotError);
    await expect(db.importSnapshot('{"format":"invention-machine-snapshot","version":1', { mode: 'replace' })).rejects.toBeInstanceOf(SnapshotError);
    const cyclic: Record<string, unknown> = { format: 'invention-machine-snapshot' };
    cyclic.self = cyclic;
    await expect(db.importSnapshot(cyclic as never, { mode: 'replace' })).rejects.toBeInstanceOf(SnapshotError);
    expect(await db.inventions.count()).toBe(1);
    expect(await db.challenges.count()).toBe(1);
  });

  it('listValidChallenges re-validates stored specs on read', async () => {
    const db = await richDb();
    await db.challenges.put({ id: 'raw', spec: { ...clone(sprint), id: 'raw', visual: { description: 'x', accent: 'url(x)' } }, source: 'user', createdAt: 0, updatedAt: 0 });
    const r = await db.listValidChallenges();
    expect(r.valid.map((c) => c.id)).toEqual(['my-sprint']);
    expect(r.invalid.map((c) => c.id)).toEqual(['raw']);
  });
});

describe('importSnapshot fuzz (D16): only SnapshotError, never a TypeError; stored data always valid', () => {
  const JUNK: unknown[] = [null, 0, -1, 1e308, '', 'x', true, [], {}, [{}], { length: 3 }, { id: 5 }, { $f32: 'AAAA' }, [null]];

  function paths(v: unknown, p: (string | number)[] = [], out: (string | number)[][] = []): (string | number)[][] {
    if (out.length > 4000) return out;
    out.push(p);
    if (Array.isArray(v)) v.forEach((x, i) => paths(x, [...p, i], out));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) paths(x, [...p, k], out);
    return out;
  }
  function setAt(root: unknown, p: (string | number)[], val: unknown): unknown {
    if (!p.length) return val;
    let o = root as Record<string | number, unknown>;
    for (let i = 0; i < p.length - 1; i++) o = o[p[i]] as Record<string | number, unknown>;
    if (val === undefined) delete o[p[p.length - 1]]; else o[p[p.length - 1]] = val;
    return root;
  }

  it('300 structural / textual mutations of a rich backup', async () => {
    const goodText = await (await richDb()).exportJson();
    const good = JSON.parse(goodText);
    const all = paths(good);
    const rng = new Rng(11);
    let accepted = 0, refused = 0;
    for (let i = 0; i < 300; i++) {
      let text: string;
      if (i % 3 === 2) {
        const j = rng.int(0, goodText.length - 1);
        text = goodText.slice(0, j) + rng.pick(['"', '{}', '[]', 'null', '1e999', '{"$f32":"!!"}', ',']) + goodText.slice(j + rng.int(0, 3));
      } else {
        const doc = clone(good);
        for (let k = rng.int(1, 3); k > 0; k--) {
          const p = rng.pick(all);
          try { setAt(doc, p, rng.int(0, 5) === 0 ? undefined : clone(rng.pick(JUNK))); } catch { /* path vanished after an earlier mutation */ }
        }
        text = JSON.stringify(doc);
      }
      const db = await fresh();
      try {
        await db.importSnapshot(text, { mode: i % 2 ? 'merge' : 'replace' });
        accepted++;
        await expectAllStoredValid(db);
      } catch (e) {
        refused++;
        expect(e).toBeInstanceOf(SnapshotError);
      }
    }
    expect(accepted).toBeGreaterThan(10);
    expect(refused).toBeGreaterThan(10);
  });
});
