/**
 * Every registered built-in challenge must pass BOTH validators:
 *   - the project's validateChallenge (src/challenge barrel), and
 *   - the JSON Schema from buildChallengeJsonSchema(), compiled with Ajv (test-only).
 * The published public/schema/challenge.schema.json must equal the generated schema.
 *
 * Imports go through module barrels only (src/challenges, src/challenge).
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020';
import { ALL_CHALLENGES } from '../../src/challenges';
import { buildChallengeJsonSchema, validateChallenge } from '../../src/challenge';

const SCHEMA_FILE = new URL('../../public/schema/challenge.schema.json', import.meta.url);

/** Library categories (one directory each under src/challenges/library). */
const LIBRARY_CATEGORIES = [
  'automation', 'civil', 'dexterity', 'energy', 'experimental',
  'handling', 'locomotion', 'precision', 'robotics', 'transmission',
] as const;

/** The three seed challenges (src/challenges/seed). Not exported by the barrel, so listed by id. */
const SEED_IDS = ['sprint', 'crate-lift', 'gap-bridge'] as const;

const ajv = new Ajv2020({ allErrors: false, strict: true, strictTypes: false, allowUnionTypes: true });
const validateSchema = ajv.compile(buildChallengeJsonSchema());

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

describe('built-in challenge library: all challenges pass both validators', () => {
  it('has at least 100 challenges', () => {
    expect(ALL_CHALLENGES.length).toBeGreaterThanOrEqual(100);
  });

  it('has unique ids', () => {
    const ids = ALL_CHALLENGES.map((c) => c.id);
    const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
    expect([...new Set(dupes)]).toEqual([]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('has exactly the 10 library categories, each with at least 9 challenges, plus the seed group', () => {
    const seed = ALL_CHALLENGES.filter((c) => (SEED_IDS as readonly string[]).includes(c.id));
    expect(seed.map((c) => c.id).sort()).toEqual([...SEED_IDS].sort());

    const library = ALL_CHALLENGES.filter((c) => !(SEED_IDS as readonly string[]).includes(c.id));
    const categories = [...new Set(library.map((c) => c.category))].sort();
    expect(categories).toEqual([...LIBRARY_CATEGORIES].sort());

    for (const cat of LIBRARY_CATEGORIES) {
      const count = library.filter((c) => c.category === cat).length;
      expect(count, `category ${cat} has ${count} library challenges`).toBeGreaterThanOrEqual(9);
    }
  });

  it('the published challenge JSON Schema equals the generated one', () => {
    const published = JSON.parse(readFileSync(SCHEMA_FILE, 'utf8'));
    expect(published).toEqual(JSON.parse(JSON.stringify(buildChallengeJsonSchema())));
  });

  it('every challenge passes validateChallenge and the Ajv-compiled JSON Schema', () => {
    const failures: string[] = [];
    for (const spec of ALL_CHALLENGES) {
      const problems: string[] = [];

      const result = validateChallenge(clone(spec));
      if (!result.ok) {
        const errs = result.issues.filter((i) => i.severity === 'error');
        problems.push(`validateChallenge: ${errs.slice(0, 3).map((i) => `${i.path ?? ''} ${i.message}`).join('; ') || 'not ok'}`);
      }

      if (!validateSchema(clone(spec))) {
        const errs = (validateSchema.errors ?? []).slice(0, 3).map((e) => `${e.instancePath} ${e.message}`);
        problems.push(`ajv: ${errs.join('; ')}`);
      }

      if (problems.length > 0) failures.push(`${spec.id} -> ${problems.join(' | ')}`);
    }
    if (failures.length > 0) {
      console.error(`Failing challenges (${failures.length}):\n  ${failures.join('\n  ')}`);
    }
    expect(failures, `failing challenge ids: ${failures.map((f) => f.split(' -> ')[0]).join(', ')}`).toEqual([]);
  });
});
