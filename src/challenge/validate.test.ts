import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { CHALLENGE_LIMITS, GENOME_LIMITS, type ChallengeSpec } from '../core';
import { SEED_CHALLENGES } from '../challenges/seed';
import {
  createBlankChallenge, normalizeChallenge, parseChallengeJson, parsePackJson, partIndexTarget, validateChallenge, validatePack,
  type ValidationIssue,
} from './index';
import { fixtureSpec } from './testkit';

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const errors = (issues: ValidationIssue[]) => issues.filter((i) => i.severity === 'error');

/** Apply a mutation to a copy of a valid spec and return the error issues. */
function mutate(fn: (s: any) => void, base: ChallengeSpec = fixtureSpec()): ValidationIssue[] {
  const s = clone(base);
  fn(s);
  const r = validateChallenge(s);
  return errors(r.issues);
}
const examplesDir = new URL('../../docs/examples/', import.meta.url);

describe('accepts valid challenges', () => {
  it('fixture, blank and seeds are valid without warnings', () => {
    for (const c of [fixtureSpec(), createBlankChallenge(), ...SEED_CHALLENGES]) {
      const r = validateChallenge(c);
      expect(r.issues, c.id).toEqual([]);
      expect(r.ok).toBe(true);
      expect(r.spec).toEqual(JSON.parse(JSON.stringify(c)));
    }
  });
  it('docs/examples are valid (compact ones with normalize)', () => {
    const files = readdirSync(examplesDir).filter((f) => f.endsWith('.json'));
    expect(files.length).toBeGreaterThanOrEqual(4);
    for (const f of files) {
      const text = readFileSync(new URL(f, examplesDir), 'utf8');
      const r = parseChallengeJson(text, { normalize: f.includes('compact') });
      expect(r.issues, f).toEqual([]);
      expect(r.ok, f).toBe(true);
    }
  });
  it('returns a clean copy that drops nothing and shares nothing with the input', () => {
    const input = fixtureSpec();
    const r = validateChallenge(input);
    expect(r.spec).not.toBe(input);
    expect(r.spec!.objects[0]).not.toBe(input.objects[0]);
  });
});

describe('structural rejection', () => {
  it.each<[string, (s: any) => void, RegExp, string?]>([
    ['wrong formatVersion', (s) => { s.formatVersion = 2; }, /expected 1/, '$.formatVersion'],
    ['missing title', (s) => { delete s.title; }, /missing required property "title"/, '$.title'],
    ['wrong type', (s) => { s.difficulty = '3'; }, /expected an integer, got string/, '$.difficulty'],
    ['non-integer', (s) => { s.difficulty = 2.5; }, /integer/],
    ['out of range', (s) => { s.difficulty = 9; }, /out of range/],
    ['unknown key', (s) => { s.objects[0].colour = '#fff'; }, /unknown property "colour"/, '$.objects[0].colour'],
    ['bad enum', (s) => { s.category = 'locomotive'; }, /expected one of/],
    ['bad shape type', (s) => { s.objects[0].shapes[0] = { type: 'square', size: 1 }; }, /unknown type/],
    ['negative size', (s) => { s.objects[0].shapes[0].width = -1; }, /out of range/],
    ['zero size', (s) => { s.objects[0].shapes[0].width = 0; }, /out of range/],
    ['bad id', (s) => { s.objects[0].id = 'has space'; }, /invalid format/],
    ['reserved id', (s) => { s.objects[0].id = 'machine'; }, /reserved/],
    ['bad colour', (s) => { s.objects[0].color = 'red; background:url(x)'; }, /too long|invalid format/],
    ['bad colour pattern', (s) => { s.objects[0].color = 'url(x)'; }, /invalid format/],
    ['too many objects', (s) => { s.objects = Array.from({ length: CHALLENGE_LIMITS.maxObjects + 1 }, (_, i) => ({ ...s.objects[0], id: `o${i}` })); }, /too many items/],
    ['no objectives', (s) => { s.objectives = []; }, /at least 1/],
    ['string too long', (s) => { s.description = 'x'.repeat(CHALLENGE_LIMITS.maxStringLength + 1); }, /too long/],
    ['duplicate tags', (s) => { s.tags = ['a', 'a']; }, /duplicate entry/],
    ['array expected', (s) => { s.objects = {}; }, /expected an array/],
    ['null', (s) => { s.world = null; }, /expected an object, got null/],
    ['NaN number', (s) => { s.world.gravity.y = NaN; }, /NaN/],
  ])('%s', (_name, fn, msg, path) => {
    const e = mutate(fn);
    expect(e.length).toBeGreaterThan(0);
    expect(e.some((i) => msg.test(i.message)), JSON.stringify(e)).toBe(true);
    if (path) expect(e.some((i) => i.path === path), JSON.stringify(e)).toBe(true);
  });

  it('suggests corrections for typos', () => {
    const e = mutate((s) => { s.objects[0].tagz = []; });
    expect(e[0].hint).toMatch(/tags/);
    const e2 = mutate((s) => { s.objectives[0].goal = 'maximise'; });
    expect(e2[0].hint).toMatch(/maximize/);
  });

  it('rejects non-objects at the root and never throws', () => {
    for (const v of [null, undefined, 1, 'x', [], true, () => 1, new Date(), new Map(), Symbol('s')]) {
      const r = validateChallenge(v);
      expect(r.ok).toBe(false);
      expect(r.issues.length).toBeGreaterThan(0);
    }
  });
});

describe('semantic rejection', () => {
  it.each<[string, (s: any) => void, RegExp]>([
    ['duplicate object id', (s) => { s.objects[1].id = 'crate'; }, /duplicate object\/terrain id "crate"/],
    ['object/terrain id clash', (s) => { s.terrain[0].id = 'crate'; }, /duplicate/],
    ['unknown material', (s) => { s.objects[0].material = 'cargoo'; }, /unknown material "cargoo"/],
    ['prototype material name', (s) => { s.objects[0].material = 'toString'; }, /unknown material "toString"/],
    ['joint to unknown object', (s) => { s.joints[0].b = 'dor'; }, /unknown object "dor"/],
    ['joint to itself', (s) => { s.joints[0].a = 'door'; }, /itself/],
    ['prismatic without axis', (s) => { s.joints[0].kind = 'prismatic'; }, /axis/],
    ['inverted limits', (s) => { s.joints[0].limits = [1, 0]; }, /lower ≤ upper/],
    ['concave polygon', (s) => { s.objects[0].shapes[0] = { type: 'polygon', vertices: [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 0.2 }, { x: 2, y: 2 }, { x: 0, y: 2 }] }; }, /not convex/],
    ['clockwise polygon', (s) => { s.objects[0].shapes[0] = { type: 'polygon', vertices: [{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 0 }] }; }, /clockwise/],
    ['degenerate polygon', (s) => { s.objects[0].shapes[0] = { type: 'polygon', vertices: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }] }; }, /zero area/],
    ['self-intersecting star', (s) => {
      const v = [0, 2, 4, 1, 3].map((k) => ({ x: Math.cos((k * 2 * Math.PI) / 5), y: Math.sin((k * 2 * Math.PI) / 5) }));
      s.objects[0].shapes[0] = { type: 'polygon', vertices: v };
    }, /self-intersecting/],
    ['heightfield on object', (s) => { s.objects[0].shapes[0] = { type: 'heightfield', heights: [0, 1], spacing: 1 }; }, /only allowed for terrain/],
    ['object outside bounds', (s) => { s.objects[0].pose.x = 1000; }, /outside the world bounds/],
    ['inverted bounds', (s) => { s.world.bounds.min.x = 100; }, /min < max/],
    ['world too large', (s) => { s.world.bounds.max.x = 1000; }, /too large/],
    ['envelope outside bounds', (s) => { s.build.envelope.max.x = 100; }, /inside the world bounds/],
    ['spawn outside envelope', (s) => { s.build.spawn.x = 10; }, /inside the build envelope/],
    ['bad timestep', (s) => { s.simulation.timestep = 0.01; }, /not allowed/],
    ['motion on dynamic', (s) => { s.objects[0].motion = { type: 'rotate', angularVelocity: 1 }; }, /kinematic/],
    ['event on unknown object', (s) => { s.events = [{ at: 1, type: 'removeObject', object: 'nope' }]; }, /unknown object "nope"/],
    ['setMotion on dynamic', (s) => { s.events = [{ at: 1, type: 'setMotion', object: 'crate', motion: null }]; }, /kinematic/],
    ['region attached to unknown', (s) => { s.regions[0].attachedTo = 'nope'; }, /unknown object/],
    ['mount on unknown', (s) => { s.mounts[0].on = 'nope'; }, /unknown object/],
    ['bad variation path', (s) => { s.variations = { count: 2, params: [{ path: 'objects[0].__proto__.x', distribution: { type: 'uniform', min: 0, max: 1 } }] }; }, /forbidden/],
    ['variation path to nothing', (s) => { s.variations = { count: 2, params: [{ path: 'objects[nope].pose.x', distribution: { type: 'uniform', min: 0, max: 1 } }] }; }, /does not point to a number/],
    ['variation of a string', (s) => { s.variations = { count: 2, params: [{ path: 'objects[0].material', distribution: { type: 'uniform', min: 0, max: 1 } }] }; }, /does not point to a number/],
    ['blocked variation path', (s) => { s.variations = { count: 2, params: [{ path: 'simulation.timestep', distribution: { type: 'uniform', min: 0, max: 1 } }] }; }, /cannot be varied/],
    ['uniform min > max', (s) => { s.variations = { count: 2, params: [{ path: 'objects[0].pose.x', distribution: { type: 'uniform', min: 2, max: 1 } }] }; }, /min ≤ max/],
    ['normalize worst == best', (s) => { s.objectives[0].normalize = { worst: 1, best: 1 }; }, /must differ/],
    ['zero total weight', (s) => { s.objectives[0].weight = 0; }, /total objective weight/],
    ['objective of wrong type', (s) => { s.objectives[0].expr = true; }, /expected a number expression/],
    ['success of wrong type', (s) => { s.success = 1; }, /expected a boolean expression/],
    ['metric with unknown region', (s) => { s.metrics = { m: { label: 'm', expr: { op: 'fractionInRegion', ref: 'machine', region: 'nowhere' } } }; }, /unknown region/],
    ['difficulty patch breaks the spec', (s) => { s.difficultyLevels = [{ id: 'hard', label: 'Hard', patch: { simulation: { duration: 100 } } }]; }, /with difficulty "hard" applied/],
    ['difficulty patch changes id', (s) => { s.difficultyLevels = [{ id: 'hard', label: 'Hard', patch: { id: 'other' } }]; }, /may not change "id"/],
  ])('%s', (_name, fn, msg) => {
    const e = mutate(fn);
    expect(e.some((i) => msg.test(i.message)), JSON.stringify(e)).toBe(true);
  });

  it('issues carry JSON paths into expressions', () => {
    const e = mutate((s) => { s.objectives[0].expr = { op: 'add', args: [1, { op: 'posX', ref: 'object:nope' }] }; });
    expect(e[0].path).toBe('$.objectives[0].expr.args[1].ref');
  });

  it('event targets: object id, "machine" and "part:#k" (0 ≤ k < GENOME_LIMITS.maxParts) are accepted', () => {
    const last = GENOME_LIMITS.maxParts - 1;
    for (const target of ['crate', 'machine', 'part:#0', 'part:#7', `part:#${last}`]) {
      const s = clone(fixtureSpec()) as any;
      s.build.limits.maxParts = GENOME_LIMITS.maxParts;
      s.events = [
        { at: 0.5, type: 'impulse', target, impulse: { x: 10, y: 0 } },
        { at: 1, type: 'force', target, force: { x: 0, y: 50 }, duration: 0.5 },
      ];
      const r = validateChallenge(s);
      expect(r.ok, `${target}: ${JSON.stringify(r.issues)}`).toBe(true);
      expect(r.issues.filter((i) => i.path.startsWith('$.events')), target).toEqual([]);
      expect(r.spec!.events.map((e: any) => e.target)).toEqual([target, target]);
    }
    // the literal pattern is pinned to the global part limit
    for (let k = 0; k < GENOME_LIMITS.maxParts; k++) expect(partIndexTarget(`part:#${k}`)).toBe(k);
    expect(partIndexTarget(`part:#${GENOME_LIMITS.maxParts}`)).toBe(-1);
    expect(partIndexTarget('part:#12')).toBe(12);
    expect(partIndexTarget('part:#012')).toBe(-1);
    expect(partIndexTarget('crate')).toBe(-1);
  });

  it.each<[string, string, RegExp]>([
    ['index at the global part limit', `part:#${GENOME_LIMITS.maxParts}`, /invalid format/],
    ['huge index', 'part:#99999999', /invalid format/],
    ['negative index', 'part:#-1', /invalid format/],
    ['leading zero', 'part:#01', /invalid format/],
    ['fractional index', 'part:#1.5', /invalid format/],
    ['missing index', 'part:#', /invalid format/],
    ['part by id (ids are unknown to challenges)', 'part:wheel', /invalid format/],
    ['whitespace', 'part:# 1', /invalid format/],
    ['other ref kinds', 'tag:cargo', /invalid format/],
    // The simulator also resolves these two, but they are not part of the documented format: the validator is the authority.
    ['object: prefix (use the bare object id)', 'object:crate', /invalid format/],
    ['"random" (only disableMotor.motor / breakJoint.joint take "random")', 'random', /unknown object "random"/],
    ['unknown object', 'nope', /unknown object "nope"/],
  ])('event target rejected: %s', (_name, target, msg) => {
    for (const ev of [{ at: 1, type: 'impulse', target, impulse: { x: 1, y: 0 } }, { at: 1, type: 'force', target, force: { x: 1, y: 0 }, duration: 1 }]) {
      const e = mutate((s) => { s.events = [ev]; });
      expect(e.some((i) => msg.test(i.message) && i.path === '$.events[0].target'), JSON.stringify(e)).toBe(true);
    }
  });

  it('warns when "part:#k" is beyond the challenge\'s own maxParts (the event could never act)', () => {
    const s = clone(fixtureSpec()) as any;
    s.build.limits.maxParts = 6;
    s.events = [{ at: 1, type: 'impulse', target: 'part:#6', impulse: { x: 1, y: 0 } }];
    const r = validateChallenge(s);
    expect(r.ok).toBe(true);
    expect(r.issues.some((i) => i.severity === 'warning' && i.path === '$.events[0].target' && /maxParts is 6/.test(i.message))).toBe(true);
    s.events[0].target = 'part:#5';
    expect(validateChallenge(s).issues.filter((i) => i.path.startsWith('$.events'))).toEqual([]);
  });

  it('warnings do not fail validation', () => {
    const s = clone(fixtureSpec()) as any;
    s.objects[0].body = 'static';
    s.objects[0].mass = 3;
    const r = validateChallenge(s);
    expect(r.ok).toBe(true);
    expect(r.issues.some((i) => i.severity === 'warning' && /ignored/.test(i.message))).toBe(true);
  });
});

describe('hostile input', () => {
  const timed = <T,>(fn: () => T, ms: number): T => {
    const t0 = performance.now();
    const r = fn();
    expect(performance.now() - t0).toBeLessThan(ms);
    return r;
  };

  it('prototype pollution attempts are rejected and do not pollute', () => {
    const texts = [
      '{"__proto__":{"polluted":1}}',
      JSON.stringify(clone(fixtureSpec())).replace('"materials":{', '"materials":{"__proto__":{"friction":1,"restitution":0,"density":1},'),
      JSON.stringify(clone(fixtureSpec())).replace('"world":{', '"world":{"__proto__":{"polluted":1},'),
      JSON.stringify(clone(fixtureSpec())).replace('"materials":{', '"materials":{"constructor":{"friction":1,"restitution":0,"density":1},'),
    ];
    for (const t of texts) {
      const r = parseChallengeJson(t);
      expect(r.ok).toBe(false);
      expect(r.issues.some((i) => /forbidden key|reserved/.test(i.message))).toBe(true);
    }
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(Object.prototype, 'polluted')).toBe(false);
  });

  it('difficulty patches cannot pollute', () => {
    const s = clone(fixtureSpec()) as any;
    s.difficultyLevels = [{ id: 'x', label: 'x', patch: JSON.parse('{"world":{"__proto__":{"polluted":1}}}') }];
    const r = validateChallenge(s);
    expect(r.ok).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('NaN via 1e999 is rejected', () => {
    const t = JSON.stringify(clone(fixtureSpec())).replace('"y":-9.81', '"y":-1e999');
    const r = parseChallengeJson(t);
    expect(r.ok).toBe(false);
    expect(r.issues[0].message).toMatch(/Infinity/);
  });

  it('10 MB string is rejected before parsing, quickly', () => {
    const big = JSON.stringify({ ...clone(fixtureSpec()), description: 'x'.repeat(10 * 1024 * 1024) });
    const r = timed(() => parseChallengeJson(big), 200);
    expect(r.ok).toBe(false);
    expect(r.issues[0].message).toMatch(/too large/);
    // and as an in-memory object
    const r2 = timed(() => validateChallenge({ ...clone(fixtureSpec()), description: 'x'.repeat(10 * 1024 * 1024) }), 200);
    expect(r2.issues[0].message).toMatch(/too long/);
  });

  it('deeply nested JSON is rejected without stack overflow', () => {
    const depth = 200000;
    const deepArr = '['.repeat(depth) + ']'.repeat(depth);
    timed(() => expect(parseChallengeJson(deepArr).ok).toBe(false), 2000);
    let deepObj: any = {};
    const root = deepObj;
    for (let i = 0; i < depth; i++) { deepObj.a = {}; deepObj = deepObj.a; }
    timed(() => expect(validateChallenge({ ...clone(fixtureSpec()), world: root }).ok).toBe(false), 500);
    let deepExpr: any = 1;
    for (let i = 0; i < depth; i++) deepExpr = { op: 'neg', args: [deepExpr] };
    const s = clone(fixtureSpec()) as any;
    s.objectives[0].expr = deepExpr;
    timed(() => expect(validateChallenge(s).issues[0].message).toMatch(/nested too deeply/), 500);
    const patch: any = {};
    let p = patch;
    for (let i = 0; i < depth; i++) { p.a = {}; p = p.a; }
    s.objectives[0].expr = 1;
    s.difficultyLevels = [{ id: 'x', label: 'x', patch }];
    timed(() => expect(validateChallenge(s).issues[0].message).toMatch(/nested too deeply/), 500);
  });

  it('huge arrays are rejected by length before iteration', () => {
    const s = clone(fixtureSpec()) as any;
    s.terrain = new Array(5_000_000).fill(s.terrain[0]);
    const r = timed(() => validateChallenge(s), 200);
    expect(r.issues[0].message).toMatch(/too many items/);
    const s2 = clone(fixtureSpec()) as any;
    s2.reference = { genomes: [{ formatVersion: 1, parts: new Array(1_000_000).fill(1), joints: [] }] };
    expect(timed(() => validateChallenge(s2), 500).ok).toBe(false);
  });

  it('many unknown keys produce a bounded number of issues', () => {
    const s = clone(fixtureSpec()) as any;
    for (let i = 0; i < 100000; i++) s.world[`k${i}`] = i;
    const r = timed(() => validateChallenge(s), 1000);
    expect(r.issues.length).toBeLessThanOrEqual(201);
  });

  it('throwing getters / proxies do not escape', () => {
    const evil = new Proxy({}, { ownKeys() { throw new Error('boom'); }, getPrototypeOf: () => Object.prototype });
    const r = validateChallenge(evil);
    expect(r.ok).toBe(false);
    const s: any = clone(fixtureSpec());
    Object.defineProperty(s, 'title', { get() { throw new Error('getter'); }, enumerable: true });
    expect(validateChallenge(s).ok).toBe(false);
  });

  it('cyclic objects are handled', () => {
    const s: any = clone(fixtureSpec());
    s.world.self = s;
    expect(validateChallenge(s).ok).toBe(false);
    const p: any = { a: 1 };
    p.self = p;
    const s2: any = clone(fixtureSpec());
    s2.difficultyLevels = [{ id: 'x', label: 'x', patch: p }];
    expect(validateChallenge(s2).ok).toBe(false);
  });

  it('non-string to parseChallengeJson', () => {
    expect(parseChallengeJson(42 as unknown as string).ok).toBe(false);
    expect(parseChallengeJson('{"a":').issues[0].message).toMatch(/not valid JSON/);
  });
});

describe('normalizeChallenge', () => {
  it('fills defaults and standard materials, without mutating input', () => {
    const draft = {
      id: 'tiny', title: 'Tiny',
      objects: [{ id: 'b', body: 'dynamic', shapes: [{ type: 'circle', radius: 0.2 }], pose: { x: 0, y: 1, angle: 0 }, material: 'rubber' }],
      objectives: [{ id: 'o', label: 'o', expr: { op: 'posY', ref: 'object:b' }, goal: 'maximize', weight: 1, normalize: { worst: 0, best: 1 } }],
    };
    const before = JSON.stringify(draft);
    const n = normalizeChallenge(draft);
    expect(JSON.stringify(draft)).toBe(before);
    expect(n.materials.rubber.friction).toBeGreaterThan(0);
    expect(n.build.limits.maxParts).toBeGreaterThan(0);
    expect(validateChallenge(n).ok).toBe(true);
    expect(validateChallenge(draft, { normalize: true }).ok).toBe(true);
    expect(validateChallenge(draft).ok).toBe(false);
  });
  it('keeps provided values and passes non-objects through', () => {
    const n = normalizeChallenge({ simulation: { duration: 7 }, materials: { ground: { friction: 0.1, restitution: 0, density: 1 } } });
    expect(n.simulation.duration).toBe(7);
    expect(n.simulation.timestep).toBeCloseTo(1 / 60);
    expect(n.materials.ground.friction).toBe(0.1);
    expect(normalizeChallenge(5)).toBe(5);
  });
});

describe('packs', () => {
  it('validates packs, keeping valid challenges and reporting rejected ones', () => {
    const bad = { ...clone(fixtureSpec()), id: 'bad', difficulty: 99 };
    const pack = { packFormatVersion: 1, id: 'p', title: 'P', challenges: [...SEED_CHALLENGES, bad, SEED_CHALLENGES[0]] };
    const r = validatePack(clone(pack));
    expect(r.ok).toBe(false);
    expect(r.pack!.challenges.map((c) => c.id)).toEqual(['sprint', 'crate-lift', 'gap-bridge']);
    expect(r.rejected).toEqual([{ index: 3, id: 'bad' }, { index: 4, id: 'sprint' }]);
    expect(r.issues.some((i) => i.path.startsWith('$.challenges[3]'))).toBe(true);
    expect(r.issues.some((i) => /duplicate challenge id/.test(i.message))).toBe(true);
  });
  it('accepts a good pack and parses pack JSON', () => {
    const r = parsePackJson(JSON.stringify({ packFormatVersion: 1, id: 'seed', title: 'Seed', description: 'd', challenges: SEED_CHALLENGES }));
    expect(r.ok).toBe(true);
    expect(r.pack!.challenges.length).toBe(3);
    expect(parsePackJson('[]').ok).toBe(false);
    expect(validatePack({ packFormatVersion: 1, id: 'x', title: 'x', challenges: new Array(301).fill({}) }).issues[0].message).toMatch(/too many/);
  });
});
