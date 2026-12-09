/** Test helpers (random challenge contexts). Not part of the public barrel. */
import { CONTROLLER_KINDS, JOINT_KINDS, PART_KINDS, Rng } from '../core';
import type { ControllerKind, GenomeContext, JointKind, MountSpec, PartKind } from '../core';
import type { GenomeContextExt } from './util';

function subset<T>(rng: Rng, all: readonly T[], pAll: number, allowEmpty = false): T[] {
  if (rng.bool(pAll)) return [...all];
  const out = all.filter(() => rng.bool(0.5));
  if (!out.length && !allowEmpty) out.push(rng.pick(all));
  return out;
}

/** A varied, feasible challenge context (some with mounts, object poses, tight budgets). */
export function randomContext(seed: number): GenomeContextExt {
  const rng = new Rng(seed);
  const envW = rng.range(0.8, 8), envH = rng.range(0.6, 6);
  const spawn = { x: rng.range(-5, 5), y: rng.range(0, 3), angle: rng.bool(0.7) ? 0 : rng.range(-0.6, 0.6) };
  const min = { x: spawn.x - envW * rng.range(0.2, 0.8), y: spawn.y - envH * rng.range(0.2, 0.8) };
  const max = { x: min.x + envW, y: min.y + envH };
  const mounts: MountSpec[] = [];
  const objectPoses: Record<string, { x: number; y: number; angle: number }> = {};
  const nm = rng.bool(0.5) ? rng.int(1, 4) : 0;
  for (let i = 0; i < nm; i++) {
    const inside = rng.bool(0.8);
    const onObject = rng.bool(0.25);
    const pos = inside
      ? { x: rng.range(min.x + 0.1 * envW, max.x - 0.1 * envW), y: rng.range(min.y + 0.1 * envH, max.y - 0.1 * envH) }
      : { x: max.x + rng.range(0.5, 2), y: max.y + rng.range(0.5, 2) };
    const m: MountSpec = { id: `m${i}`, on: onObject ? 'cart' : 'ground', position: onObject ? { x: rng.range(-0.3, 0.3), y: rng.range(-0.2, 0.2) } : pos };
    if (onObject && rng.bool(0.6)) objectPoses.cart = { x: pos.x, y: pos.y, angle: rng.range(-0.3, 0.3) };
    if (rng.bool(0.4)) m.allowedJoints = subset(rng, JOINT_KINDS, 0, false) as JointKind[];
    if (rng.bool(0.4)) m.capacity = rng.int(0, 3);
    mounts.push(m);
  }
  const ctx: GenomeContextExt = {
    build: {
      spawn,
      envelope: { min, max },
      allowedParts: subset(rng, PART_KINDS, 0.4) as PartKind[],
      allowedJoints: subset(rng, JOINT_KINDS, 0.4, rng.bool(0.05)) as JointKind[],
      allowedControllers: subset(rng, CONTROLLER_KINDS, 0.5, true) as ControllerKind[],
      allowMotors: rng.bool(0.8),
      allowSensors: rng.bool(0.5),
      allowGears: rng.bool(0.5),
      limits: {
        maxParts: rng.pick([1, 2, 3, 5, 8, 12, 20, 40]),
        maxJoints: rng.pick([0, 1, 3, 6, 12, 30, 80]),
        maxMass: rng.pick([1, 5, 20, 100, 1000, 100000]),
        ...(rng.bool(0.2) ? { minMass: 0.1 } : {}),
        maxMotors: rng.int(0, 6),
        maxMotorTorque: rng.range(1, 500),
        maxMotorSpeed: rng.range(1, 30),
        ...(rng.bool(0.3) ? { maxSprings: rng.int(0, 3) } : {}),
        ...(rng.bool(0.3) ? { maxSpringStiffness: rng.range(100, 5000) } : {}),
        ...(rng.bool(0.3) ? { allowPreload: true } : {}),
        ...(rng.bool(0.3) ? { maxMaterialArea: rng.range(0.05, 3) } : {}),
      },
    },
    mounts,
  };
  if (Object.keys(objectPoses).length) ctx.objectPoses = objectPoses;
  return ctx;
}

/** A permissive, roomy context for module / topology tests. */
export function openContext(extra: Partial<GenomeContext['build']> = {}, mounts: MountSpec[] = []): GenomeContextExt {
  return {
    build: {
      spawn: { x: 0, y: 1, angle: 0 },
      envelope: { min: { x: -6, y: -4 }, max: { x: 6, y: 6 } },
      allowedParts: [...PART_KINDS],
      allowedJoints: [...JOINT_KINDS],
      allowedControllers: [...CONTROLLER_KINDS],
      allowMotors: true, allowSensors: true, allowGears: true,
      limits: { maxParts: 40, maxJoints: 80, maxMass: 1e6, maxMotors: 12, maxMotorTorque: 2000, maxMotorSpeed: 30 },
      ...extra,
    },
    mounts,
  };
}
