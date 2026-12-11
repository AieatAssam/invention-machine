/**
 * Hand-built reference solutions: proof that dexterity challenges which
 * evolution does not (reliably) solve in an interactive budget are solvable
 * with ordinary mechanisms under the real physics.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Genome, PartGene, JointGene } from '../../../core';
import { validateChallenge } from '../../../challenge';
import { evaluateGenome, genomeContextFor } from '../../../runtime';
import { realRuntimeDeps } from '../../../runtime/deps.real';
import { ballCourse } from './ballCourse';
import { catchBall } from './catchBall';
import { slidingLatch } from './slidingLatch';
import { turnHandle } from './turnHandle';

function genome(id: string, parts: PartGene[], joints: JointGene[]): Genome {
  return { formatVersion: 1, id, parts, joints, gears: [], sensors: [], controllers: [], lineage: { parents: [], generation: 0, operator: 'manual' } };
}
const beam = (id: string, x: number, y: number, angle: number, length: number, layer = 0): PartGene =>
  ({ id, kind: 'beam', x, y, angle, length, thickness: 0.05, density: 40, friction: 0.6, restitution: 0.1, layer });
const weld = (id: string, a: JointGene['a'], b: JointGene['b'], ax: number, bx: number, by = 0): JointGene =>
  ({ id, kind: 'weld', a, b, anchorA: { x: ax, y: 0 }, anchorB: { x: bx, y: by } });

/**
 * Passive ball run: one long ramp falling ~0.4 m (world (-2.05, 1.95) → (1.0, 1.54)) held by two struts welded
 * to board pins A and C. The ball lands on it from the start ramp, rolls off its end above the 1.5 m wall and
 * drops into the cup. (The landing point is sensitive to contact physics: end heights 1.50–1.62 m succeed with
 * the physics of 2026-12-10; retune `ramp` if the contact model changes.)
 */
const BALL_RAMP = genome('ref-ball-ramp',
  [
    beam('ramp', -0.125, 0.345, -0.13363, 3.0774),
    beam('strut-a', -1.2, 0.2798, Math.PI / 2, 0.3595, 1),
    beam('strut-c', 1.1, 0.0752, Math.PI / 2, 0.1503, 1),
  ],
  [
    weld('pin-a', { mount: 'pin-a' }, { part: 'strut-a' }, 0, -0.1798),
    weld('ramp-a', { part: 'strut-a' }, { part: 'ramp' }, 0.1798, -1.0807, -0.0297),
    weld('pin-c', { mount: 'pin-c' }, { part: 'strut-c' }, 0, -0.0752),
    weld('ramp-c', { part: 'strut-c' }, { part: 'ramp' }, 0.0752, 1.24, -0.0297),
  ]);

const plate = (id: string, x: number, y: number, width: number, height: number, layer = 0): PartGene =>
  ({ id, kind: 'plate', x, y, angle: 0, width, height, density: 40, friction: 0.9, restitution: 0, layer });

/**
 * Passive catch tray: a 1.3 m plate on a post from the floor mount, top at 0.445 m, with a 0.5 m back wall. The
 * lob lands on it nearly tangentially (well under the 3.5 N·s break impulse) and rolls against the back wall.
 */
const CATCH_TRAY = genome('ref-catch-tray',
  [
    plate('tray', 0.65, -0.38, 1.3, 0.05),
    { id: 'post', kind: 'beam', x: 0, y: -0.5875, angle: Math.PI / 2, length: 0.365, thickness: 0.06, density: 40, friction: 0.9, restitution: 0, layer: 1 },
    plate('back', 0.01, -0.105, 0.05, 0.5, 2),
  ],
  [
    weld('j-base', { mount: 'base' }, { part: 'post' }, 0, -0.1825),
    weld('j-tray', { part: 'post' }, { part: 'tray' }, 0.1825, -0.65, -0.025),
    { id: 'j-back', kind: 'weld', a: { part: 'tray' }, b: { part: 'back' }, anchorA: { x: -0.64, y: 0.025 }, anchorB: { x: 0, y: -0.25 } },
  ]);

/**
 * Sliding-latch pusher: a rail on a post from the floor mount carries a plate that slides along it (prismatic, motor in
 * position mode). The servo drives the plate to 0.49 m of travel (signal 0.633 maps to 0.49 m of the 0–0.6 m slide),
 * which pushes the bolt to 0.40 m, then retracts to 0 so the released bolt stays in the window.
 */
function latchPusher(): Genome {
  const BASE = { angle: 0, density: 20, friction: 1.5, restitution: 0, layer: 0 };
  const post: PartGene = { id: 'post', kind: 'beam', ...BASE, x: 0.4, y: -0.41, angle: Math.PI / 2, length: 0.52, thickness: 0.05 } as PartGene;
  const rail: PartGene = { id: 'rail', kind: 'beam', ...BASE, x: 0.54, y: -0.15, length: 0.28, thickness: 0.05, layer: 1 } as PartGene;
  const pusher: PartGene = { id: 'pusher', kind: 'plate', ...BASE, x: 0.72, y: -0.15, width: 0.1, height: 0.2, layer: 1 } as PartGene;
  const slide = {
    id: 'slide', kind: 'prismatic', a: { part: 'rail' }, b: { part: 'pusher' },
    anchorA: { x: 0.135, y: 0 }, anchorB: { x: -0.045, y: 0 }, axis: { x: 1, y: 0 }, limits: [0, 0.6],
    motor: { mode: 'position', maxTorque: 120, maxSpeed: 0.2, controller: 'push' },
  } as unknown as JointGene;
  const g: Genome = {
    formatVersion: 1, id: 'ref-latch-pusher', parts: [post, rail, pusher], gears: [], sensors: [],
    joints: [
      { id: 'w-base', kind: 'weld', a: { mount: 'base' }, b: { part: 'post' }, anchorA: { x: 0, y: 0 }, anchorB: { x: -0.26, y: 0 } },
      { id: 'w-rail', kind: 'weld', a: { part: 'post' }, b: { part: 'rail' }, anchorA: { x: 0.26, y: 0 }, anchorB: { x: -0.14, y: 0 } },
      slide,
    ],
    controllers: [{ id: 'push', kind: 'sequence', loop: false, steps: [{ duration: 4.5, value: 0.633 }, { duration: 3, value: -1 }, { duration: 30, value: 0 }] }],
    lineage: { parents: [], generation: 0, operator: 'manual' },
  };
  return g;
}

/**
 * Friction-drive crank turner for dexterity-turn-handle: a motor-driven wheel (radius 0.304 m, built with 4 mm of
 * interference: the press fit that gives the drive its normal force; 8 mm before parts were limited to 5 mm of build
 * overlap on 2026-12-11) pinned to
 * the wall mount 0.8 m left of the drum axle rolls on the 0.5 m drum. Build frame = world − spawn (-0.1, 0.8); the
 * wheel is at world (0.05, 0.66) → build (0.15, -0.14).
 */
function crankWheel(speed: number): Genome {
  const wheel: PartGene = { id: 'wheel', kind: 'wheel', x: 0.15, y: -0.14, angle: 0, radius: 0.304, density: 40, friction: 0.9, restitution: 0, layer: 0 } as PartGene;
  const drive = {
    id: 'drive', kind: 'revolute', a: { mount: 'base' }, b: { part: 'wheel' }, anchorA: { x: 0, y: 0 }, anchorB: { x: 0, y: 0 },
    motor: { mode: 'velocity', maxTorque: 150, maxSpeed: 6, controller: 'c' },
  } as unknown as JointGene;
  return { ...genome('ref-crank-wheel', [wheel], [drive]), controllers: [{ id: 'c', kind: 'constant', value: speed }] as Genome['controllers'] };
}

describe('dexterity reference solutions', () => {
  beforeAll(async () => { await realRuntimeDeps.initPhysics(); });

  it('dexterity-turn-handle: a motor-driven wheel on the wall mount rolls the drum round at least two turns, and a machine with no motor does not', () => {
    const v = validateChallenge(turnHandle);
    expect(v.ok).toBe(true);
    const g = crankWheel(-1);
    expect(realRuntimeDeps.genomeOps.validate(g, genomeContextFor(v.spec!)).filter((i) => i.severity === 'error')).toEqual([]);
    const nominal = evaluateGenome(realRuntimeDeps, v.spec!, g, { seed: 1 });
    expect(nominal.valid, JSON.stringify(nominal.integrity)).toBe(true);
    expect(nominal.score.success).toBe(true);
    expect(nominal.score.metrics.angle).toBeGreaterThan(4 * Math.PI);
    const robust = evaluateGenome(realRuntimeDeps, v.spec!, g, { seed: 1, variation: 'all' });
    expect(robust.score.success).toBe(true);
    const stiff = evaluateGenome(realRuntimeDeps, v.spec!, g, { seed: 1, difficulty: 'stiff' });
    expect(stiff.valid).toBe(true);
    // Do nothing: no motor, so the crank stays put and the challenge is not solved.
    const idle = evaluateGenome(realRuntimeDeps, v.spec!, { ...genome('idle', [], []) }, { seed: 1 });
    expect(idle.score.success).toBe(false);
  }, 120_000);

  it('dexterity-sliding-latch: a position-servo pusher drives the bolt to 0.40 m, backs off, and the bolt stays latched on every variation', () => {
    const v = validateChallenge(slidingLatch);
    expect(v.ok).toBe(true);
    const g = latchPusher();
    expect(realRuntimeDeps.genomeOps.validate(g, genomeContextFor(v.spec!)).filter((i) => i.severity === 'error')).toEqual([]);
    const r = evaluateGenome(realRuntimeDeps, v.spec!, g, { seed: 1, variation: 'all' });
    expect(r.score.success).toBe(true);
    expect(r.fitness).toBeGreaterThan(0.9);
  }, 120_000);

  it('dexterity-ball-course: a passive two-strut ramp lands the ball in the cup', () => {
    const nominal = evaluateGenome(realRuntimeDeps, ballCourse, BALL_RAMP, { seed: 1 });
    expect(nominal.valid, JSON.stringify(nominal.integrity)).toBe(true);
    expect(nominal.score.success).toBe(true);
    expect(nominal.fitness).toBeGreaterThan(0.6);
    // It clears the wall under every release condition and lands in the cup in most of them.
    const robust = evaluateGenome(realRuntimeDeps, ballCourse, BALL_RAMP, { seed: 1, variation: 'all' });
    expect(robust.fitness).toBeGreaterThan(0.6);
    expect(robust.score.metrics.clearance).toBeGreaterThan(1.6);
  }, 120_000);

  it('dexterity-catch: a passive tray with a back wall catches the nominal lob unbroken', () => {
    const nominal = evaluateGenome(realRuntimeDeps, catchBall, CATCH_TRAY, { seed: 1 });
    expect(nominal.valid, JSON.stringify(nominal.integrity)).toBe(true);
    expect(nominal.score.success).toBe(true);
    expect(nominal.score.metrics.broken).toBe(0);
    expect(nominal.fitness).toBeGreaterThan(0.5);
  }, 120_000);
});
