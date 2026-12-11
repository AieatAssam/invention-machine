/**
 * Machine self-collision rules and their render hints:
 *  - scene bodies of objects that machine parts pass through carry `passThrough` (drawn as background);
 *  - default rules: parts on different layers pass through each other, same-layer parts collide;
 *  - EXPERIMENTAL_SELF_COLLISION (off by default): single collision plane / jointed parts colliding away from the
 *    joint anchor. The tests restore the defaults.
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { initPhysics, createSimulation } from './index';
import { EXPERIMENTAL_SELF_COLLISION } from './constants';
import { challenge, genome, plate, beam, revolute, run } from './test-fixtures';

beforeAll(async () => { await initPhysics(); });
afterEach(() => { EXPERIMENTAL_SELF_COLLISION.singlePlane = false; EXPERIMENTAL_SELF_COLLISION.jointedAnchorRadius = 0; });

const short = { simulation: { duration: 2, timestep: 1 / 120, settleTime: 0 } };

describe('scene render hints', () => {
  it('marks sensor and collidesWithMachine:false objects as passThrough, solid objects not', () => {
    const spec = challenge({
      objects: [
        { id: 'solid', body: 'static', material: 'box', shapes: [{ type: 'box', width: 0.2, height: 1 }], pose: { x: 3, y: 0.5, angle: 0 } },
        { id: 'mast', body: 'static', material: 'box', sensor: true, collidesWithMachine: false, shapes: [{ type: 'box', width: 0.1, height: 1 }], pose: { x: 5, y: 0.5, angle: 0 } },
        { id: 'ghost', body: 'dynamic', material: 'box', collidesWithMachine: false, shapes: [{ type: 'box', width: 0.2, height: 0.2 }], pose: { x: 7, y: 0.1, angle: 0 } },
      ],
    });
    const sim = createSimulation(spec, null, { seed: 1 });
    const by = (id: string) => sim.scene.bodies.find((b) => b.id === id)!;
    expect(by('solid').passThrough).toBeUndefined();
    expect(by('mast').passThrough).toBe(true);
    expect(by('ghost').passThrough).toBe(true);
    sim.dispose();
  });
});

/** A plate resting on the floor and a second plate dropped onto it from above (layers given). */
function dropGenome(lower: number, upper: number) {
  return genome([plate('low', 0, 0.1, 1, 0.2, { layer: lower }), plate('up', 0, 0.8, 0.6, 0.2, { layer: upper })]);
}
const upY = (sim: ReturnType<typeof createSimulation>) => sim.probe.kinematics('part:up')!.y;

describe('collision layers (default rules)', () => {
  it('same-layer parts collide, parts on different layers pass through each other', () => {
    const same = createSimulation(challenge(short), dropGenome(0, 0), { seed: 1 });
    run(same);
    expect(upY(same)).toBeGreaterThan(0.25); // resting on the lower plate (top at 0.2)
    same.dispose();
    const other = createSimulation(challenge(short), dropGenome(0, 1), { seed: 1 });
    run(other);
    expect(upY(other)).toBeLessThan(0.15); // fell through it onto the floor
    other.dispose();
  });
});

describe('EXPERIMENTAL_SELF_COLLISION', () => {
  it('singlePlane: parts on different layers collide (snapshot at creation)', () => {
    EXPERIMENTAL_SELF_COLLISION.singlePlane = true;
    const sim = createSimulation(challenge(short), dropGenome(0, 1), { seed: 1 });
    EXPERIMENTAL_SELF_COLLISION.singlePlane = false; // read once per simulation
    run(sim);
    expect(upY(sim)).toBeGreaterThan(0.25);
    expect(sim.integrity).toEqual([]);
    sim.dispose();
  });

  it('singlePlane: parts that are not jointed but overlap as built pass through each other (no explosion)', () => {
    EXPERIMENTAL_SELF_COLLISION.singlePlane = true;
    const g = genome([plate('a', 0, 0.1, 1, 0.2, { layer: 0 }), plate('b', 0.3, 0.15, 0.6, 0.2, { layer: 2 })]);
    const sim = createSimulation(challenge(short), g, { seed: 1 });
    run(sim);
    expect(sim.integrity).toEqual([]);
    expect(Math.abs(sim.probe.kinematics('part:b')!.x - 0.3)).toBeLessThan(0.05); // not shoved apart
    sim.dispose();
  });

  /** A heavy plate on the floor; a beam pinned to a point above its left end swings down onto its far side. */
  function pendulum() {
    return genome([
      plate('base', 0, 0.1, 1, 0.2, { density: 2000 }),
      beam('arm', -0.2, 0.5, 0.6, 0.05),
    ], [revolute('pin', 'base', 'arm', -0.5, 0.4, -0.3, 0)]);
  }
  const armAngle = (sim: ReturnType<typeof createSimulation>) => sim.probe.kinematics('part:arm')!.angle;

  it('default: directly jointed parts never collide (the arm swings through the plate to the floor)', () => {
    const sim = createSimulation(challenge(short), pendulum(), { seed: 1 });
    run(sim);
    expect(armAngle(sim)).toBeLessThan(-0.8);
    sim.dispose();
  });

  it('jointedAnchorRadius: jointed parts collide away from their joint anchor (the arm stops on the plate)', () => {
    EXPERIMENTAL_SELF_COLLISION.jointedAnchorRadius = 0.04;
    const sim = createSimulation(challenge(short), pendulum(), { seed: 1 });
    run(sim);
    expect(armAngle(sim)).toBeGreaterThan(-0.65); // free end resting on the plate top: ≈ −0.52 rad
    expect(sim.integrity).toEqual([]);
    sim.dispose();
  });
});
