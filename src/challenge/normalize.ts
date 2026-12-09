/**
 * Defaults for compact challenge authoring. `normalizeChallenge` fills every
 * omitted optional section so authors (and AI assistants) can write short
 * specs; the result must still pass `validateChallenge`.
 */
import {
  CONTROLLER_KINDS, JOINT_KINDS, PART_KINDS,
  type BuildSpec, type ChallengeSpec, type MaterialSpec,
} from '../core';
import { cloneJson, hasOwn, isPlainObject } from './util';

/** Materials that are added automatically when referenced but not defined. */
export const STANDARD_MATERIALS: Readonly<Record<string, MaterialSpec>> = {
  ground: { friction: 0.9, restitution: 0.05, density: 1000, color: '#6b5d4f' },
  concrete: { friction: 0.8, restitution: 0.05, density: 2400, color: '#9a9a96' },
  rubber: { friction: 1.2, restitution: 0.5, density: 900, color: '#2f2f33' },
  ice: { friction: 0.03, restitution: 0.05, density: 900, color: '#cfe8f5' },
  wood: { friction: 0.6, restitution: 0.2, density: 600, color: '#b0814f' },
  steel: { friction: 0.4, restitution: 0.1, density: 7800, color: '#8d99a6' },
  cargo: { friction: 0.6, restitution: 0.1, density: 300, color: '#d9a441' },
};

export const DEFAULT_BUILD_LIMITS: BuildSpec['limits'] = {
  maxParts: 20, maxJoints: 30, maxMass: 200, maxMotors: 6, maxMotorTorque: 200, maxMotorSpeed: 15,
};

type Section<T> = { [K in keyof T]?: T[K] };
/** A compact, possibly incomplete challenge. */
export type ChallengeDraft = Section<Omit<ChallengeSpec, 'build' | 'simulation' | 'world' | 'visual' | 'variations'>> & {
  build?: Section<Omit<BuildSpec, 'limits'>> & { limits?: Section<BuildSpec['limits']> };
  simulation?: Section<ChallengeSpec['simulation']>;
  world?: Section<ChallengeSpec['world']>;
  visual?: Section<ChallengeSpec['visual']>;
  variations?: Section<ChallengeSpec['variations']>;
};

function fill(target: Record<string, unknown>, key: string, value: () => unknown): void {
  if (!hasOwn(target, key) || target[key] === undefined) target[key] = value();
}

function section(target: Record<string, unknown>, key: string): Record<string, unknown> | null {
  fill(target, key, () => ({}));
  const v = target[key];
  return isPlainObject(v) ? v : null;
}

/**
 * Fill defaults for omitted optional parts. Never throws; returns non-object
 * input unchanged (validation will then report it). The input is not mutated.
 * The result is NOT validated — pass it to validateChallenge.
 */
export function normalizeChallenge(partial: ChallengeDraft | unknown): ChallengeSpec {
  if (!isPlainObject(partial)) return partial as unknown as ChallengeSpec;
  let s: Record<string, unknown>;
  try {
    s = cloneJson(partial as Record<string, unknown>);
  } catch {
    return partial as unknown as ChallengeSpec;
  }
  fill(s, 'formatVersion', () => 1);
  fill(s, 'summary', () => '');
  fill(s, 'description', () => '');
  fill(s, 'category', () => 'experimental');
  fill(s, 'tags', () => []);
  fill(s, 'difficulty', () => 1);
  const visual = section(s, 'visual');
  if (visual) fill(visual, 'description', () => '');
  const world = section(s, 'world');
  if (world) {
    fill(world, 'bounds', () => ({ min: { x: -20, y: -5 }, max: { x: 60, y: 40 } }));
    fill(world, 'gravity', () => ({ x: 0, y: -9.81 }));
  }
  for (const k of ['terrain', 'objects', 'joints', 'regions', 'mounts', 'events', 'penalties', 'disqualify']) fill(s, k, () => []);
  fill(s, 'metrics', () => ({}));
  fill(s, 'success', () => false);
  const variations = section(s, 'variations');
  if (variations) {
    fill(variations, 'count', () => 0);
    fill(variations, 'params', () => []);
  }
  const sim = section(s, 'simulation');
  if (sim) {
    fill(sim, 'duration', () => 20);
    fill(sim, 'timestep', () => 1 / 60);
    fill(sim, 'settleTime', () => 0.5);
  }
  const build = section(s, 'build');
  if (build) {
    fill(build, 'spawn', () => ({ x: 0, y: 1, angle: 0 }));
    const sp = isPlainObject(build.spawn) ? build.spawn : {};
    const sx = typeof sp.x === 'number' ? sp.x : 0;
    const sy = typeof sp.y === 'number' ? sp.y : 1;
    fill(build, 'envelope', () => ({ min: { x: sx - 2, y: sy - 1 }, max: { x: sx + 2, y: sy + 2 } }));
    fill(build, 'allowedParts', () => [...PART_KINDS]);
    fill(build, 'allowedJoints', () => [...JOINT_KINDS]);
    fill(build, 'allowedControllers', () => [...CONTROLLER_KINDS]);
    fill(build, 'allowMotors', () => true);
    fill(build, 'allowSensors', () => true);
    fill(build, 'allowGears', () => true);
    const limits = section(build, 'limits');
    if (limits) for (const [k, v] of Object.entries(DEFAULT_BUILD_LIMITS)) fill(limits, k, () => v);
  }
  // Materials: add standard ones that are referenced but missing.
  const mats = section(s, 'materials');
  if (mats) {
    const used = new Set<string>();
    for (const list of [s.terrain, s.objects]) {
      if (!Array.isArray(list)) continue;
      for (const e of list) if (isPlainObject(e) && typeof e.material === 'string') used.add(e.material);
    }
    for (const m of used) {
      if (!hasOwn(mats, m) && hasOwn(STANDARD_MATERIALS, m)) mats[m] = { ...STANDARD_MATERIALS[m] };
    }
  }
  return s as unknown as ChallengeSpec;
}

/** A minimal, valid challenge to start editing from. */
export function createBlankChallenge(): ChallengeSpec {
  return normalizeChallenge({
    id: 'untitled',
    title: 'Untitled challenge',
    summary: 'Move the machine to the right.',
    description: 'A blank challenge: flat ground, the machine is scored on how far its rearmost point moves to the right.',
    category: 'experimental',
    visual: { description: 'Flat ground.' },
    world: { bounds: { min: { x: -10, y: -5 }, max: { x: 50, y: 30 } }, gravity: { x: 0, y: -9.81 } },
    terrain: [{ id: 'floor', shape: { type: 'box', width: 60, height: 1 }, pose: { x: 20, y: -0.5, angle: 0 }, material: 'ground' }],
    build: { spawn: { x: 0, y: 1, angle: 0 } },
    objectives: [{
      id: 'distance', label: 'Distance travelled', unit: 'm', goal: 'maximize', weight: 1,
      expr: { op: 'delta', args: [{ op: 'measure', name: 'minX' }] },
      normalize: { worst: 0, best: 20 },
    }],
    success: { op: 'ge', args: [{ op: 'delta', args: [{ op: 'measure', name: 'minX' }] }, 10] },
  });
}
