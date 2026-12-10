/**
 * Backup import is UNTRUSTED input: importSnapshot must validate every record itself (D9) and only ever
 * fail with SnapshotError (D16), leaving the database untouched on failure.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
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

describe('M2: render-hostile records are rebuilt field by field', () => {
  // The crafted backup from docs/reviews/SECURITY_DEPLOYMENT_REVIEW.md (M2): a valid genome with
  // `summary: {}` used to be stored as-is and blanked the Gallery (summary.physical.partCount).
  const crafted = readFileSync(new URL('./fixtures/crafted-backup-empty-summary.json', import.meta.url), 'utf8');

  it('the review\'s crafted backup imports with a complete, typed summary', async () => {
    const db = await fresh();
    const r = await db.importSnapshot(crafted);
    expect(r.counts.inventions).toBe(1);
    const [inv] = await db.inventions.list();
    expect(inv.summary.physical.partCount).toBe(0);
    expect(inv.summary.physical.displacement).toEqual({ x: 0, y: 0 });
    expect(typeof inv.summary.fitness).toBe('number');
    expect(inv.summary.valid).toBe(false);
    expect(inv.summary.objectives).toEqual({});
    expect(inv.summary.integrity).toEqual([]);
  });

  it('objects / strings where numbers are expected never reach the stores', async () => {
    const db = await fresh();
    const snap = JSON.parse(crafted);
    snap.inventions[0].summary = {
      fitness: { $: 1 }, fitnessWorst: 'x', valid: 'yes', success: 1, integrity: ['nan', { a: 1 }, 'bogus', 'nan'],
      objectives: { a: 2, b: { c: 1 }, __proto__: 5, c: Infinity }, normalized: [], penalties: null, metrics: 'm',
      physical: { partCount: { x: 1 }, mass: '3', displacement: 'far', efficiency: 0.5 },
    };
    snap.inventions[0].lineage = [{ id: 'l1', parents: ['p', 3], generation: 'two', operator: { op: 1 }, fitness: null }, 'junk', { noId: true }];
    snap.inventions[0].thumbnail = 'data:image/png;base64,AAAA"><script>';
    snap.experiments = [{
      id: 'e1', name: 'E'.repeat(500), challengeId: 'sprint', status: 'running', perfMode: 'max', robust: 'yes', parentId: 5,
      config: { algorithm: 'evil', populationSize: { n: 1 }, seed: 7, mutationStrength: 'high', mapElitesDims: [1, { z: 1 }], paretoObjectives: ['a', 2], future: { deep: 1 }, futureFlag: true },
      history: [{ generation: 0, best: { v: 1 }, mean: 'x', bestEver: 3 }, { best: 1 }, null, 'g', { generation: 1, best: 2, bestEver: 3, std: NaN }],
      bestFitness: { f: 1 }, createdAt: 1, updatedAt: 'late',
    }];
    snap.checkpoints = [{
      id: 'cp', experimentId: 'e1', generation: 1, createdAt: 1, bytes: 10,
      state: { ...state(), config: { ...DEFAULT_EVOLUTION_CONFIG, populationSize: '32', algorithm: 'nsga2' }, history: [{ generation: 0, best: { o: 1 } }, 7] },
    }];
    const r = await db.importSnapshot(JSON.stringify(snap));
    expect(r.counts).toMatchObject({ inventions: 1, experiments: 1, checkpoints: 1 });

    const [inv] = await db.inventions.list();
    expect(inv.summary.fitness).toBe(-1e308);
    expect(inv.summary.valid).toBe(false);
    expect(inv.summary.success).toBe(false);
    expect(inv.summary.integrity).toEqual(['nan']);
    expect(inv.summary.objectives).toEqual({ a: 2 });
    expect(Object.getPrototypeOf(inv.summary.objectives)).toBe(Object.prototype);
    expect(inv.summary.physical.partCount).toBe(0);
    expect(inv.summary.physical.mass).toBe(0);
    expect(inv.summary.physical.efficiency).toBe(0.5);
    expect(inv.lineage).toEqual([{ id: 'l1', parents: ['p'], generation: 0, operator: '', fitness: -1e308 }]);
    expect(inv.thumbnail).toBeUndefined();

    const [exp] = await db.experiments.list();
    expect(exp.name).toBe('E'.repeat(200));
    expect(exp.robust).toBe(false);
    expect(exp.parentId).toBeNull();
    expect(exp.bestFitness).toBe(-1e308);
    expect(exp.config.algorithm).toBe(DEFAULT_EVOLUTION_CONFIG.algorithm);
    expect(exp.config.populationSize).toBe(DEFAULT_EVOLUTION_CONFIG.populationSize);
    expect(exp.config.seed).toBe(7);
    expect(exp.config.mutationStrength).toBe(DEFAULT_EVOLUTION_CONFIG.mutationStrength);
    expect(exp.config.mapElitesDims).toEqual(DEFAULT_EVOLUTION_CONFIG.mapElitesDims);
    expect(exp.config.paretoObjectives).toEqual(['a']);
    expect((exp.config as unknown as Record<string, unknown>).future).toBeUndefined();
    expect((exp.config as unknown as Record<string, unknown>).futureFlag).toBe(true);
    expect(exp.history.map((h) => h.generation)).toEqual([0, 1]);
    expect(exp.history[0].best).toBe(0);
    expect(exp.history[0].bestEver).toBe(3);
    expect(exp.history[1].std).toBe(0);
    for (const h of exp.history) for (const v of Object.values(h)) expect(Number.isFinite(v)).toBe(true);

    const [cp] = await db.checkpoints.list();
    expect(cp.state.config.populationSize).toBe(DEFAULT_EVOLUTION_CONFIG.populationSize);
    expect(cp.state.config.algorithm).toBe('nsga2');
    expect(cp.state.history).toHaveLength(1);
    expect(cp.state.history[0].best).toBe(0);
  });

  it('a settings row keyed __proto__ cannot replace the settings prototype (I1)', async () => {
    const db = await fresh();
    // JSON.parse creates an OWN "__proto__" key, so saveSettings stores a row keyed "__proto__"
    await db.saveSettings(JSON.parse('{"__proto__":{"polluted":true},"perfMode":"max","checkpointEvery":"often"}'));
    expect((await db.getSettings().then(() => 'ok'))).toBe('ok');
    const s = await db.getSettings();
    expect(Object.getPrototypeOf(s)).toBe(Object.prototype);
    expect((s as unknown as Record<string, unknown>).polluted).toBeUndefined();
    expect(s.perfMode).toBe('max');
    expect(s.checkpointEvery).toBe(10);
  });
});
