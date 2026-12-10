// L1: the editor reads stored challenges only through db.listValidChallenges() (validated copies),
// an edited copy never keeps a built-in id, saving invalidates the engine's cached copy, and
// "send to Lab" uses the Lab's own startExperiment path.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChallengeSpec, Genome } from '@/core';
import { createBlankChallenge } from '@/challenge';
import { ALL_CHALLENGES } from '@/challenges';
import { openLabDb, type LabDb } from '@/persist';
import { createMockServices } from '@/app/services/mockServices';
import { setDbForTests } from '@/app/state/persistence';
import { useLab } from '@/app/state/labStore';
import { ensureChallenge, findChallenge, isBuiltInId, loadLibrary, saveCustomChallenge, sendToLab, withoutBuiltInId } from './services';

const builtIn = ALL_CHALLENGES[0];
const mine = (id: string): ChallengeSpec => ({ ...createBlankChallenge(), id, title: `Mine ${id}` });

async function withDb(setup: (db: LabDb) => Promise<void> = async () => undefined): Promise<LabDb> {
  const db = await openLabDb({ memory: true, estimate: async () => null });
  await setup(db);
  setDbForTests(Promise.resolve(db));
  return db;
}
afterEach(() => { setDbForTests(null); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('editor library reads (L1)', () => {
  it('only validated stored challenges reach the editor, as the validator\'s clean copy', async () => {
    await withDb(async (db) => {
      await db.challenges.put({ id: 'good', spec: mine('good'), source: 'user', createdAt: 1, updatedAt: 1 });
      // never validated: bad colour (would reach style={{ fill }}) and a malformed shape
      const bad = mine('bad') as unknown as Record<string, unknown>;
      await db.challenges.put({ id: 'bad', spec: { ...bad, objects: [{ id: 'o', shapes: [{ type: 'box' }], color: 'url(https://evil.example/x)' }] } as never, source: 'import', createdAt: 1, updatedAt: 1 });
      // stored under a built-in id: the engine would run the original
      await db.challenges.put({ id: builtIn.id, spec: { ...mine(builtIn.id), title: 'Shadow' }, source: 'user', createdAt: 1, updatedAt: 1 });
      // record id ≠ spec id
      await db.challenges.put({ id: 'alias', spec: mine('other'), source: 'user', createdAt: 1, updatedAt: 1 });
    });
    const lib = await loadLibrary(null);
    expect(lib.custom.map((c) => c.id)).toEqual(['good']);
    expect(lib.builtIn.find((c) => c.id === builtIn.id)).toBe(builtIn);
    expect(await findChallenge(null, 'bad')).toBeNull();
    expect(await findChallenge(null, 'alias')).toBeNull();
    expect(await findChallenge(null, builtIn.id)).toBe(builtIn);
    const good = await findChallenge(null, 'good');
    expect(good?.id).toBe('good');
  });

  it('an edited copy never keeps a built-in id', () => {
    expect(isBuiltInId(builtIn.id)).toBe(true);
    const copy = withoutBuiltInId({ ...builtIn });
    expect(copy.id).not.toBe(builtIn.id);
    expect(isBuiltInId(copy.id)).toBe(false);
    expect(withoutBuiltInId({ ...builtIn }, [copy.id]).id).not.toBe(copy.id);
    const custom = mine('custom-1');
    expect(withoutBuiltInId(custom)).toBe(custom);
  });
});

describe('saving (L1 follow-ups)', () => {
  it('stores the validated copy, refuses built-in ids, and invalidates the engine cache', async () => {
    const db = await withDb();
    const invalidateChallenge = vi.fn();
    const services = { ...createMockServices(), invalidateChallenge };
    const r = await saveCustomChallenge(services, mine('saved-1'));
    expect(r.ok).toBe(true);
    expect(invalidateChallenge).toHaveBeenCalledWith('saved-1');
    expect((await db.challenges.get('saved-1'))?.spec.id).toBe('saved-1');
    const clash = await saveCustomChallenge(services, { ...mine('x'), id: builtIn.id });
    expect(clash.ok).toBe(false);
    expect(await db.challenges.get(builtIn.id)).toBeUndefined();
    const invalid = await saveCustomChallenge(services, { ...mine('broken'), world: 5 } as unknown as ChallengeSpec);
    expect(invalid.ok).toBe(false);
    expect(invalidateChallenge).toHaveBeenCalledTimes(1);
  });
});

describe('ensureChallenge', () => {
  // The real engine's registerChallenge refuses built-in ids, exactly like this stub.
  const engine = () => {
    const registerChallenge = vi.fn(async (spec: ChallengeSpec) => {
      if (isBuiltInId(spec.id)) throw new Error('built-in id');
      return { ok: true, issues: [] as string[] };
    });
    return { services: { ...createMockServices(), kind: 'engine' as const, registerChallenge }, registerChallenge };
  };

  it('an unmodified built-in challenge is ready without registering (Workshop test runs)', async () => {
    const { services, registerChallenge } = engine();
    expect(await ensureChallenge(services, builtIn)).toEqual({ ok: true });
    expect(registerChallenge).not.toHaveBeenCalled();
  });

  it('a modified built-in is refused with a clear reason; a custom draft is registered', async () => {
    const { services, registerChallenge } = engine();
    const edited = await ensureChallenge(services, { ...builtIn, title: 'Edited' });
    expect(edited.ok).toBe(false);
    expect(!edited.ok && edited.reason).toMatch(/built-in challenge/);
    expect(await ensureChallenge(services, mine('draft-1'))).toEqual({ ok: true });
    expect(registerChallenge).toHaveBeenCalledTimes(1);
  });
});

describe('send to Lab', () => {
  it('starts a recorded experiment through startExperiment with the seeds', async () => {
    const db = await withDb();
    vi.stubGlobal('location', { hash: '' });
    const services = createMockServices();
    const start = vi.spyOn(services.experiment, 'start');
    const challengeId = (await services.listChallenges())[0].id;
    const genome = { id: 'g-seed' } as Genome;
    const how = await sendToLab(services, challengeId, [genome]);
    expect(how).toBe('started');
    expect(start).toHaveBeenCalledTimes(1);
    const setup = start.mock.calls[0][0];
    expect(setup.seeds).toEqual([genome]);
    expect(setup.challengeId).toBe(challengeId);
    // recorded like the Lab's own Start: the experiment exists and is the Lab's current one
    const exps = await db.listExperiments();
    expect(exps).toHaveLength(1);
    expect(setup.experimentId).toBe(exps[0].id);
    expect(useLab.getState().experimentId).toBe(exps[0].id);
    expect(exps[0].name).toContain('seeded from Workshop');
    await services.experiment.stop();
  });
});
