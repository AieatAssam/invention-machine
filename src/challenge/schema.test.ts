import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020';
import * as fc from 'fast-check';
import { SEED_CHALLENGES } from '../challenges/seed';
import { buildChallengeJsonSchema, buildPackJsonSchema, validateChallenge, validateStructure } from './index';
import { fixtureSpec } from './testkit';

const root = new URL('../../', import.meta.url);
const SCHEMA_FILE = new URL('public/schema/challenge.schema.json', root);
const PACK_FILE = new URL('public/schema/challenge-pack.schema.json', root);
const exampleFile = (id: string) => new URL(`docs/examples/${id}.json`, root);
const UPDATE = !!process.env.UPDATE_CHALLENGE_ARTIFACTS;

const fmt = (v: unknown) => JSON.stringify(v, null, 2) + '\n';

if (UPDATE) {
  writeFileSync(SCHEMA_FILE, fmt(buildChallengeJsonSchema()));
  writeFileSync(PACK_FILE, fmt(buildPackJsonSchema()));
  for (const c of SEED_CHALLENGES) writeFileSync(exampleFile(c.id), fmt(c));
}

const ajv = new Ajv2020({ allErrors: false, strict: true, strictTypes: false, allowUnionTypes: true });
const validateSchema = ajv.compile(buildChallengeJsonSchema());
const validatePackSchema = ajv.compile(buildPackJsonSchema());
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const structOk = (v: unknown) => {
  const r = validateStructure(v);
  return r.value !== null && !r.issues.some((i) => i.severity === 'error');
};

describe('published schemas', () => {
  it('are in sync with the generator (run with UPDATE_CHALLENGE_ARTIFACTS=1 to regenerate)', () => {
    expect(JSON.parse(readFileSync(SCHEMA_FILE, 'utf8'))).toEqual(JSON.parse(JSON.stringify(buildChallengeJsonSchema())));
    expect(JSON.parse(readFileSync(PACK_FILE, 'utf8'))).toEqual(JSON.parse(JSON.stringify(buildPackJsonSchema())));
  });
  it('seed challenges are mirrored in docs/examples', () => {
    for (const c of SEED_CHALLENGES) {
      expect(existsSync(exampleFile(c.id))).toBe(true);
      expect(JSON.parse(readFileSync(exampleFile(c.id), 'utf8'))).toEqual(clone(c));
    }
  });
});

describe('schema ↔ validator agreement (ajv used only in tests)', () => {
  const valid = [fixtureSpec(), ...SEED_CHALLENGES.map(clone),
    JSON.parse(readFileSync(exampleFile('trace-circle'), 'utf8')), JSON.parse(readFileSync(exampleFile('sort-cargo'), 'utf8'))];

  it('both accept valid challenges', () => {
    for (const v of valid) {
      expect(validateChallenge(v).ok).toBe(true);
      expect(validateSchema(v), JSON.stringify(validateSchema.errors?.slice(0, 3))).toBe(true);
    }
    expect(validatePackSchema({ packFormatVersion: 1, id: 'p', title: 'P', challenges: valid })).toBe(true);
  });

  const firstShape = (s: any) => s.objects[0]?.shapes[0] ?? s.terrain[0].shape;
  const structural: [string, (s: any) => void][] = [
    ['unknown root key', (s) => { s.extra = 1; }],
    ['missing required', (s) => { delete s.build; }],
    ['wrong formatVersion', (s) => { s.formatVersion = 2; }],
    ['bad enum', (s) => { s.category = 'x'; }],
    ['bad nested type', (s) => { s.world.gravity.x = '1'; }],
    ['negative size', (s) => { const sh = firstShape(s); sh.radius = -2; sh.width = -2; }],
    ['bad shape tag', (s) => { firstShape(s).type = 'blob'; }],
    ['extra shape key', (s) => { firstShape(s).bogus = 2; }],
    ['bad id pattern', (s) => { s.objectives[0].id = 'a.b'; }],
    ['reserved id', (s) => { s.objectives[0].id = 'ground'; }],
    ['unknown operator', (s) => { s.success = { op: 'nope' }; }],
    ['operator arity', (s) => { s.success = { op: 'and', args: [] }; }],
    ['operator extra param', (s) => { s.success = { op: 'not', args: [true], x: 1 }; }],
    ['operator missing param', (s) => { s.success = { op: 'inRegion', ref: 'machine' }; }],
    ['bad ref syntax', (s) => { s.objectives[0].expr = { op: 'posX', ref: 'robot' }; }],
    ['string as expr', (s) => { s.success = 'true'; }],
    ['huge literal', (s) => { s.success = { op: 'gt', args: [1e10, 0] }; }],
    ['bad target path', (s) => { s.objectives[0].expr = { op: 'trackingError', ref: 'machine', path: { type: 'circle', radius: 1 } }; }],
    ['forbidden key in patch', (s) => { s.difficultyLevels = [{ id: 'x', label: 'x', patch: JSON.parse('{"a":{"__proto__":{}}}') }]; }],
    ['bad event motor', (s) => { s.events = [{ at: 0, type: 'disableMotor', motor: 'first' }]; }],
    ['event target part index out of range', (s) => { s.events = [{ at: 0, type: 'impulse', target: 'part:#40', impulse: { x: 1, y: 0 } }]; }],
    ['event target part index with leading zero', (s) => { s.events = [{ at: 0, type: 'force', target: 'part:#07', force: { x: 1, y: 0 }, duration: 1 }]; }],
    ['event target part by id', (s) => { s.events = [{ at: 0, type: 'impulse', target: 'part:wheel', impulse: { x: 1, y: 0 } }]; }],
    ['too many objectives', (s) => { s.objectives = new Array(13).fill(s.objectives[0]); }],
    ['material key', (s) => { s.materials['bad key'] = s.materials[Object.keys(s.materials)[0]]; }],
  ];
  it.each(structural)('both reject: %s', (_n, fn) => {
    for (const base of valid) {
      const s = clone(base);
      fn(s);
      expect(structOk(s)).toBe(false);
      expect(validateSchema(s)).toBe(false);
    }
  });

  it('event targets "part:#0" … "part:#39": both accept', () => {
    for (const target of ['part:#0', 'part:#9', 'part:#10', 'part:#39', 'machine']) {
      const s = clone(fixtureSpec()) as any;
      s.events = [{ at: 0.5, type: 'impulse', target, impulse: { x: 1, y: 0 } }, { at: 1, type: 'force', target, force: { x: 1, y: 0 }, duration: 0.5 }];
      expect(validateSchema(s), `${target}: ${JSON.stringify(validateSchema.errors?.slice(0, 2))}`).toBe(true);
      expect(validateChallenge(s).ok, target).toBe(true);
    }
  });

  it('semantic-only errors: schema accepts, validator rejects', () => {
    const s = clone(fixtureSpec()) as any;
    s.objects[0].material = 'unobtainium';
    expect(validateSchema(s)).toBe(true);
    expect(validateChallenge(s).ok).toBe(false);
  });

  // Collect all JSON paths of a value.
  const paths = (v: unknown, p: (string | number)[] = [], out: (string | number)[][] = []) => {
    out.push(p);
    if (Array.isArray(v)) v.forEach((x, i) => paths(x, [...p, i], out));
    else if (v && typeof v === 'object') for (const k of Object.keys(v)) paths((v as any)[k], [...p, k], out);
    return out;
  };
  const setAt = (root: any, path: (string | number)[], val: unknown, del: boolean) => {
    if (path.length === 0) return val;
    let cur = root;
    for (let i = 0; i < path.length - 1; i++) cur = cur[path[i]];
    const k = path[path.length - 1];
    if (del) { if (Array.isArray(cur)) cur.splice(k as number, 1); else delete cur[k]; } else cur[k] = val;
    return root;
  };

  it('agree on random structural mutations of valid specs (fuzz)', async () => {
    const bases = valid.map((v) => ({ v, ps: paths(v) }));
    await fc.assert(fc.property(
      fc.nat(bases.length - 1), fc.nat(1_000_000), fc.oneof(fc.jsonValue({ maxDepth: 2 }), fc.constantFrom(0, -1, 1e9, '', 'x', null, true, [], {})), fc.boolean(),
      (bi, pi, val, del) => {
        const { v, ps } = bases[bi];
        const path = ps[pi % ps.length];
        const s = setAt(clone(v), path, val, del && path.length > 0);
        const a = structOk(s);
        const b = validateSchema(s) as boolean;
        // Anything the validator accepts structurally, the schema accepts. The reverse holds
        // except for the documented budgets (expression size/depth, opaque JSON caps).
        if (a) expect(b, JSON.stringify(path)).toBe(true);
        else if (b) {
          const r = validateStructure(s);
          const budget = r.issues.some((i) => /too large|nested too deeply|too long/.test(i.message));
          expect(budget, `${JSON.stringify(path)} ${JSON.stringify(val)} ${JSON.stringify(r.issues.slice(0, 2))}`).toBe(true);
        }
      },
    ), { numRuns: 600, seed: 12345 });
  });
});
