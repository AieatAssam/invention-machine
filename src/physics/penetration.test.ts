/**
 * Sustained contact penetration under load (docs/PHYSICS.md §9 "Contact stiffness under load").
 *
 * Rapier's contacts are soft (a spring-damper per contact), so a part pressed against something sinks in until
 * the contact spring carries the load: depth ≈ load / (effective mass × ω²). Before 2026-12-11 this left machine
 * parts 1–4 cm inside heavy objects and terrain under motor or gravity loads (a 60 kg crate squeezed by two jaws:
 * 27–42 mm; a 500 kg crate on an 8 kg deck: 15.6 mm; a 3000 N·m arm pressing on a static block: 7.4 mm).
 * The cases below are the reproductions (src/physics/test-fixtures.ts); each asserts the depth sustained over the
 * last second. Depths are geometric (from the bodies' poses), see `pairPenetration` in simulation.ts.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { initPhysics, createSimulation, type PhysicsSimulation } from './index';
import type { ChallengeSpec, Genome } from '../core';
import {
  challenge, genome, plate, run, pressCase, objectOnPartCase, gripCase, terrainCase, initialOverlapCase, initialOverlapWeldCase, type LoadCase,
} from './test-fixtures';

beforeAll(async () => { await initPhysics(); });

interface Measured { sustained: number; peak: number; flags: string[] }

/** Deepest penetration of a machine part over the run, and over its last second (the sustained depth). */
function measure(spec: ChallengeSpec, g: Genome | null, timestep?: number): Measured {
  const s = timestep ? { ...spec, simulation: { ...spec.simulation, timestep } } : spec;
  const sim = createSimulation(s, g, { seed: 1 }) as PhysicsSimulation;
  const tail = (s.simulation.duration ?? 3) - 1;
  let sustained = 0;
  while (!sim.done) {
    sim.step();
    if (sim.time >= tail) sustained = Math.max(sustained, sim.stepPenetration);
  }
  const out = { sustained, peak: sim.probe.measure('maxPenetration'), flags: [...sim.integrity] };
  sim.dispose();
  return out;
}
const mm = (m: number) => m * 1000;

describe('sustained penetration under load ≤ 5 mm', () => {
  // Measured 2026-12-11 at 1/120 s (sustained mm), new / before: press 300 / 3000 N·m 0.4 / 3.3 (0.8 / 7.4),
  // 500 kg crate on a deck 1.7 (15.6), grip 1000 / 4000 N 3.0 / 4.8 (26.9 / 42.0), jack 500 / 4000 N·m 1.6 / 2.1
  // (3.6 / 4.8). Bounds: ≈ 1.25 × the measured value, at most 6 mm.
  const cases: [LoadCase, number][] = [
    [pressCase(300), 1], [pressCase(3000), 4.5],
    [objectOnPartCase(500), 2.5],
    [gripCase(1000), 4], [gripCase(4000), 6],
    [terrainCase(500), 2.5], [terrainCase(4000), 3],
  ];
  for (const [c, bound] of cases) {
    it(`${c.name}: ≤ ${bound} mm`, () => {
      const r = measure(c.spec, c.genome);
      expect(r.flags).toEqual([]);
      expect(mm(r.sustained)).toBeLessThan(bound);
      expect(mm(r.sustained)).toBeGreaterThan(0.01); // the contact is really loaded
    });
  }

  it('the same bound holds at 1/60 s and 1/240 s timesteps', () => {
    for (const ts of [1 / 60, 1 / 240]) {
      for (const c of [pressCase(3000), objectOnPartCase(500), gripCase(4000), terrainCase(4000)]) {
        const r = measure(c.spec, c.genome, ts);
        expect(r.flags, `${c.name} @1/${Math.round(1 / ts)}`).toEqual([]);
        expect(mm(r.sustained), `${c.name} @1/${Math.round(1 / ts)}`).toBeLessThan(6);
      }
    }
  });

  it('a heavy crate on a light deck still holds at a 250:1 mass ratio (2000 kg on 8 kg)', () => {
    const c = objectOnPartCase(2000);
    const r = measure(c.spec, c.genome);
    expect(r.flags).toEqual([]); // before: the deck sank 5 cm into the crate and tripped `penetration`
    expect(mm(r.sustained)).toBeLessThan(9); // measured 6.8
  });

  it('a part may not be built more than 5 mm inside scenery (it would stay there if held by a joint)', () => {
    // 15 mm inside, welded to the ground: before 2026-12-11 allowed (≤ 0.2 × 0.1 m) and held 15 mm deep for the run.
    const weldedDeep = initialOverlapWeldCase();
    const sim = createSimulation(weldedDeep.spec, weldedDeep.genome, { seed: 1 }) as PhysicsSimulation;
    expect(sim.integrity).toEqual(['invalid-genome']);
    expect(sim.invalidReason).toMatch(/inside the scenery/);
    sim.dispose();
    // 4 mm inside, welded: allowed, and stays ≤ 5 mm deep.
    const c = initialOverlapWeldCase(0.004);
    const r = measure(c.spec, c.genome);
    expect(r.flags).toEqual([]);
    expect(mm(r.sustained)).toBeLessThan(5);
    // 4 mm inside but free to swing: pushed out.
    const free = initialOverlapCase(0.004);
    expect(mm(measure(free.spec, free.genome).sustained)).toBeLessThan(0.5);
  });
});

describe('penetration measurement', () => {
  it('maxPenetration / stepPenetration follow the bodies (not the contact as it was created)', () => {
    // A 300 kg crate dropped onto a light plate lying on the floor: the depth reported must equal the deepest overlap
    // (plate/crate or plate/floor) computed from the poses.
    const spec = challenge({
      materials: { ground: { friction: 0.9, restitution: 0, density: 100 }, heavy: { friction: 0.8, restitution: 0, density: 2000 } },
      objects: [{ id: 'crate', body: 'dynamic', material: 'heavy', mass: 300, shapes: [{ type: 'box', width: 1, height: 0.5 }], pose: { x: 0, y: 0.36, angle: 0 } }],
      simulation: { duration: 1, timestep: 1 / 120, settleTime: 0 },
    });
    const sim = createSimulation(spec, genome([plate('deck', 0, 0.05, 1.2, 0.1, { density: 50 })]), { seed: 1 }) as PhysicsSimulation;
    run(sim);
    const crate = sim.probe.kinematics('object:crate')!, deck = sim.probe.kinematics('part:deck')!;
    const intoCrate = (deck.y + 0.05) - (crate.y - 0.25), intoFloor = -(deck.y - 0.05);
    const overlap = Math.max(intoCrate, intoFloor);
    expect(intoCrate).toBeGreaterThan(1e-4); // really loaded on both sides
    expect(intoFloor).toBeGreaterThan(1e-4);
    expect(Math.abs(crate.angle) + Math.abs(deck.angle)).toBeLessThan(1e-3);
    expect(Math.abs(sim.stepPenetration - overlap)).toBeLessThan(2e-4);
    expect(sim.probe.measure('maxPenetration')).toBeGreaterThanOrEqual(sim.stepPenetration);
    sim.dispose();
  });

  it('static scenery does not move under load', () => {
    const c = pressCase(3000);
    const sim = createSimulation(c.spec, c.genome, { seed: 1 });
    run(sim);
    const b = sim.probe.kinematics('object:block')!;
    expect(b.x).toBeCloseTo(0.8, 6); expect(b.y).toBeCloseTo(0.675, 6);
    expect([b.angle, b.vx, b.vy, b.omega]).toEqual([0, 0, 0, 0]);
    sim.dispose();
  });

  it('deterministic: the same case twice gives bit-identical frames', () => {
    const frames = () => {
      const c = gripCase(4000);
      const sim = createSimulation(c.spec, c.genome, { seed: 3 });
      const out: number[] = [];
      while (!sim.done) { sim.step(); const f = sim.frame(); out.push(...f.transforms); }
      sim.dispose();
      return new Float64Array(out);
    };
    const a = frames(), b = frames();
    expect(Buffer.from(a.buffer).equals(Buffer.from(b.buffer))).toBe(true);
  });
});
