import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { CONTROLLER_KINDS, JOINT_KINDS, PART_KINDS, Rng } from '../core';
import type { Genome, GenomeContext, JointKind, MountSpec, PartKind } from '../core';
import { hasErrors, validate } from './validate';
import { randomGenome } from './random';
import { repair } from './repair';
import { applyOperator, mutationOperators } from './mutate';
import { MOUNT_OPERATORS, applyMountOperator, buildBridge, mountReach, BRIDGE_KINDS } from './mountOps';
import { mountAnchor, sceneryViolations, usableMountsFor } from './mountGeom';
import { createEmptyGenome } from './util';
import { randomContext } from './testkit';

/** A challenge-like context with 2–4 mounts on different sites (ground and objects), some on the envelope edge. */
function mountContext(seed: number, opts: { edge?: boolean; keepOut?: boolean } = {}): GenomeContext {
  const rng = new Rng(seed);
  const W = rng.range(1, 5), H = rng.range(0.6, 3);
  const min = { x: rng.range(-2, 2), y: rng.range(-1, 1) };
  const max = { x: min.x + W, y: min.y + H };
  const spawn = { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, angle: rng.bool(0.8) ? 0 : rng.range(-0.4, 0.4) };
  const n = rng.int(2, 4);
  const mounts: MountSpec[] = [];
  const objectPoses: Record<string, { x: number; y: number; angle: number }> = {};
  for (let i = 0; i < n; i++) {
    const edge = opts.edge ?? rng.bool(0.3);
    let p = { x: rng.range(min.x + 0.1 * W, max.x - 0.1 * W), y: rng.range(min.y + 0.1 * H, max.y - 0.1 * H) };
    if (edge) p = rng.bool() ? { x: rng.bool() ? min.x : max.x, y: p.y } : { x: p.x, y: rng.bool() ? min.y : max.y };
    const kinds: JointKind[][] = [['revolute'], ['weld'], ['revolute', 'weld'], ['revolute', 'distance'], [...JOINT_KINDS]];
    const onObject = rng.bool(0.4);
    const m: MountSpec = { id: `m${i}`, on: onObject ? `obj${i}` : 'ground', position: onObject ? { x: 0.05, y: -0.03 } : p, allowedJoints: rng.pick(kinds), capacity: rng.int(1, 3) };
    if (onObject) { const a = rng.range(-1, 1); const o = { x: 0.05 * Math.cos(a) - -0.03 * Math.sin(a), y: 0.05 * Math.sin(a) + -0.03 * Math.cos(a) }; objectPoses[`obj${i}`] = { x: p.x - o.x, y: p.y - o.y, angle: a }; }
    mounts.push(m);
  }
  const ctx: GenomeContext = {
    build: {
      spawn, envelope: { min, max },
      allowedParts: rng.bool(0.6) ? [...PART_KINDS] : (['beam', 'plate', 'wheel'] as PartKind[]),
      allowedJoints: rng.bool(0.6) ? [...JOINT_KINDS] : (['revolute', 'weld', 'distance'] as JointKind[]),
      allowedControllers: [...CONTROLLER_KINDS], allowMotors: rng.bool(0.5), allowSensors: false, allowGears: rng.bool(0.5),
      limits: { maxParts: rng.pick([3, 6, 10, 16]), maxJoints: rng.pick([4, 10, 20]), maxMass: rng.pick([10, 50, 1000]), maxMotors: 2, maxMotorTorque: 100, maxMotorSpeed: 10 },
    },
    mounts, objectPoses,
  };
  if (opts.keepOut) ctx.keepOut = [[min.x - 1, min.y - 1, max.x + 1, min.y + 0.15 * H]];
  return ctx;
}

const errs = (g: Genome, ctx: GenomeContext) => validate(g, ctx).filter((i) => i.severity === 'error');

describe('mount-aware random generation', () => {
  it('always produces valid genomes for random contexts with mounts (property)', async () => {
    await fc.assert(fc.property(fc.integer({ min: 1, max: 1e6 }), fc.boolean(), (seed, edge) => {
      const ctx = mountContext(seed, { edge, keepOut: seed % 3 === 0 });
      const g = randomGenome(ctx, new Rng(seed));
      expect(errs(g, ctx)).toEqual([]);
    }), { numRuns: 60 });
  });

  it('stays valid on the generic random contexts too', () => {
    for (let s = 1; s <= 60; s++) {
      const ctx = randomContext(s);
      const g = randomGenome(ctx, new Rng(s * 31));
      if (g.parts.length) expect(errs(g, ctx)).toEqual([]);
    }
  });

  it('a substantial fraction anchors to a mount and connects ≥ 2 mount sites', () => {
    let m1 = 0, m2 = 0, n = 0;
    for (let s = 1; s <= 30; s++) {
      const ctx = mountContext(1000 + s);
      if (usableMountsFor(createEmptyGenome(), ctx).length < 2) continue;
      for (let k = 0; k < 8; k++) {
        const g = randomGenome(ctx, new Rng(s * 100 + k));
        const r = mountReach(g, ctx);
        n++; if (r.mounted) m1++; if (r.sites >= 2) m2++;
      }
    }
    expect(n).toBeGreaterThan(100);
    expect(m1 / n).toBeGreaterThan(0.55);
    expect(m2 / n).toBeGreaterThan(0.25);
  });

  it('uses mounts lying exactly on the envelope edge', () => {
    let m1 = 0, n = 0;
    for (let s = 1; s <= 20; s++) {
      const ctx = mountContext(5000 + s, { edge: true });
      for (const m of ctx.mounts) expect(mountAnchor(ctx, m)).not.toBeNull();
      for (let k = 0; k < 6; k++) { n++; if (mountReach(randomGenome(ctx, new Rng(s * 7 + k)), ctx).mounted) m1++; }
    }
    expect(m1 / n).toBeGreaterThan(0.4);
  });

  it('is deterministic for a given seed', () => {
    for (let s = 1; s <= 10; s++) {
      const ctx = mountContext(s);
      expect(JSON.stringify(randomGenome(ctx, new Rng(s)))).toBe(JSON.stringify(randomGenome(ctx, new Rng(s))));
    }
  });

  it('keeps parts out of scenery keep-out boxes', () => {
    let bad = 0, n = 0;
    for (let s = 1; s <= 40; s++) {
      const ctx = mountContext(9000 + s, { keepOut: true });
      const g = randomGenome(ctx, new Rng(s));
      n++; if (sceneryViolations(g, ctx, 1).length) bad++;
    }
    expect(bad / n).toBeLessThan(0.15);
  });
});

describe('bridge constructions', () => {
  it('every construction kind can connect two ground mounts and repairs to a valid genome', () => {
    const ctx = mountContext(77, { edge: false });
    ctx.build.allowedParts = [...PART_KINDS]; ctx.build.allowedJoints = [...JOINT_KINDS]; ctx.build.allowGears = true;
    ctx.build.limits = { ...ctx.build.limits, maxParts: 20, maxJoints: 30, maxMass: 1e5 };
    ctx.build.spawn = { x: 0, y: 0, angle: 0 };
    ctx.build.envelope = { min: { x: -1.5, y: -1 }, max: { x: 1.5, y: 1.2 } };
    ctx.mounts = [
      { id: 'L', on: 'ground', position: { x: -0.5, y: 0 }, capacity: 3 },
      { id: 'R', on: 'ground', position: { x: 0.4, y: 0.1 }, capacity: 3 },
    ];
    for (const kind of BRIDGE_KINDS) {
      let ok = 0;
      for (let s = 0; s < 12; s++) {
        const g = createEmptyGenome('t');
        const [A, B] = usableMountsFor(g, ctx);
        if (!buildBridge(g, ctx, new Rng(s), A, B, [kind])) continue;
        const r = repair(g, ctx, new Rng(s));
        expect(r).not.toBeNull();
        expect(errs(r!, ctx)).toEqual([]);
        if (mountReach(r!, ctx).sites >= 2) ok++;
      }
      expect(ok, kind).toBeGreaterThan(3);
    }
  });
});

describe('mount operators', () => {
  it('are registered with the mutation registry', () => {
    for (const k of Object.keys(MOUNT_OPERATORS)) expect(mutationOperators()).toContain(k);
  });

  it('never mutate inputs, return valid genomes or null, and are deterministic (property)', async () => {
    await fc.assert(fc.property(fc.integer({ min: 1, max: 1e6 }), fc.constantFrom(...Object.keys(MOUNT_OPERATORS)), (seed, op) => {
      const ctx = mountContext(seed);
      const g = randomGenome(ctx, new Rng(seed));
      const before = JSON.stringify(g);
      const a = applyMountOperator(op, g, ctx, new Rng(seed + 1));
      const b = applyOperator(op, g, ctx, new Rng(seed + 1), 0.5);
      expect(JSON.stringify(g)).toBe(before);
      expect(JSON.stringify(a)).toBe(JSON.stringify(applyMountOperator(op, g, ctx, new Rng(seed + 1))));
      for (const r of [a, b]) if (r) { expect(errs(r, ctx)).toEqual([]); expect(r.lineage.operator).toBe(`mutate:${op}`); }
    }), { numRuns: 60 });
  });

  it('bridgeMounts raises the number of connected mount sites', () => {
    let up = 0, n = 0;
    for (let s = 1; s <= 40; s++) {
      const ctx = mountContext(300 + s, { edge: false });
      const g = randomGenome(ctx, new Rng(s));
      const r = applyMountOperator('bridgeMounts', g, ctx, new Rng(s));
      if (!r) continue;
      n++;
      if (mountReach(r, ctx).sites > mountReach(g, ctx).sites) up++;
    }
    expect(n).toBeGreaterThan(10);
    expect(up / n).toBeGreaterThan(0.4);
  });

  it('detachMount removes a mount joint; attachToMount adds one', () => {
    let det = 0, att = 0;
    for (let s = 1; s <= 30; s++) {
      const ctx = mountContext(700 + s);
      const g = randomGenome(ctx, new Rng(s));
      const used = (x: Genome) => x.joints.filter((j) => 'mount' in j.a || 'mount' in j.b).length;
      const d = applyMountOperator('detachMount', g, ctx, new Rng(s));
      if (d && used(d) < used(g)) det++;
      const a = applyMountOperator('attachToMount', g, ctx, new Rng(s));
      if (a && used(a) > used(g)) att++;
    }
    expect(det).toBeGreaterThan(5);
    expect(att).toBeGreaterThan(5);
  });
});

describe('repair keeps mount connections', () => {
  it('a member spanning two envelope-edge mounts keeps both mount joints after repair', () => {
    const ctx: GenomeContext = {
      build: {
        spawn: { x: 0, y: 0, angle: 0 }, envelope: { min: { x: 0, y: -0.5 }, max: { x: 2, y: 0.5 } },
        allowedParts: ['beam'], allowedJoints: ['revolute'], allowedControllers: [], allowMotors: false, allowSensors: false, allowGears: false,
        limits: { maxParts: 4, maxJoints: 4, maxMass: 100, maxMotors: 0, maxMotorTorque: 0, maxMotorSpeed: 0 },
      },
      mounts: [{ id: 'L', on: 'ground', position: { x: 0, y: 0.5 } }, { id: 'R', on: 'ground', position: { x: 2, y: 0.5 } }],
    };
    const g: Genome = {
      ...createEmptyGenome('edge'),
      parts: [{ id: 'b', kind: 'beam', x: 1, y: 0.5, angle: 0, length: 2, thickness: 0.08, density: 100, friction: 0.5, restitution: 0, layer: 0 }],
      joints: [
        { id: 'j1', kind: 'revolute', a: { mount: 'L' }, b: { part: 'b' }, anchorA: { x: 0, y: 0 }, anchorB: { x: -1, y: 0 } },
        { id: 'j2', kind: 'revolute', a: { mount: 'R' }, b: { part: 'b' }, anchorA: { x: 0, y: 0 }, anchorB: { x: 1, y: 0 } },
      ],
    };
    expect(hasErrors(validate(g, ctx))).toBe(true); // half the beam's thickness sticks out of the envelope
    const r = repair(g, ctx, new Rng(1))!;
    expect(errs(r, ctx)).toEqual([]);
    expect(r.joints.filter((j) => 'mount' in j.a).length).toBe(2);
  });
});
