/**
 * L15: part geometry is implemented in several places — src/genome (the analytic reference:
 * area, mass, bounding radius), src/export (fabrication outlines), src/viz (scene masses and
 * drawn outlines) and src/physics (Rapier colliders). viz now takes area and mass from the
 * genome barrel; this property test keeps the remaining implementations in agreement so a
 * change to one of them cannot silently diverge from the others.
 */
import { describe, expect, it } from 'vitest';
import { Rng, type ChallengeSpec, type Genome, type PartGene } from '../../src/core';
import { ALL_CHALLENGES } from '../../src/challenges';
import { resolveChallenge } from '../../src/challenge';
import { genomeOps, partArea as gArea, partMass as gMass, genomeMass as gGenomeMass, partBoundingRadius as gRadius } from '../../src/genome';
import { partArea as xArea, partMass as xMass, partOutline as xOutline } from '../../src/export';
import { bodyOutline, partArea as vArea, sceneFromGenome } from '../../src/viz';
import { createSimulation, initPhysics } from '../../src/physics';

const IDS = ['sprint', 'crate-lift', 'gap-bridge', 'stair-climber', 'hopper-feeder', 'pendulum-swing'];
const specs: ChallengeSpec[] = IDS.map((id) => ALL_CHALLENGES.find((c) => c.id === id)).filter((c): c is ChallengeSpec => !!c);

function genomesFor(spec: ChallengeSpec, n: number, seed: number): Genome[] {
  const nominal = resolveChallenge(spec, { seed: 1, variationIndex: 0 });
  const ctx = { build: nominal.build, mounts: nominal.mounts };
  const rng = new Rng(seed);
  return Array.from({ length: n }, () => genomeOps.random(ctx, rng));
}

const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(1e-12, Math.abs(b));
const polyArea = (pts: { x: number; y: number }[]) => {
  let s = 0;
  for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; s += p.x * q.y - q.x * p.y; }
  return Math.abs(s) / 2;
};

describe('geometry agreement across genome / export / viz / physics (L15)', () => {
  it('has challenges to sample', () => { expect(specs.length).toBeGreaterThanOrEqual(3); });

  const all: { spec: ChallengeSpec; g: Genome }[] = [];
  specs.forEach((spec, k) => { for (const g of genomesFor(spec, 40, 100 + k)) all.push({ spec, g }); });
  const parts: PartGene[] = all.flatMap(({ g }) => g.parts);

  it('areas and masses: viz and export equal the genome reference', () => {
    expect(parts.length).toBeGreaterThan(100);
    const kinds = new Set(parts.map((p) => p.kind));
    expect(kinds.size).toBeGreaterThanOrEqual(5);
    for (const p of parts) {
      const a = gArea(p);
      expect(vArea(p)).toBe(a); // same implementation
      expect(rel(xArea(p), a)).toBeLessThan(1e-9);
      expect(rel(xMass(p), gMass(p))).toBeLessThan(1e-9);
    }
    for (const { g } of all) {
      const { scene } = sceneFromGenome(g);
      scene.bodies.forEach((b, i) => expect(rel(b.mass, gMass(g.parts[i]))).toBeLessThan(1e-12));
    }
  });

  it('export fabrication outlines enclose the analytic area (polygonised circles, cam hull fills the waist)', () => {
    for (const p of parts) {
      const outline = polyArea(xOutline(p, { segments: 64 }));
      const a = gArea(p);
      if (p.kind === 'cam') {
        expect(outline / a).toBeGreaterThan(0.98);
        expect(outline / a).toBeLessThan(1.6);
      } else {
        expect(rel(outline, a)).toBeLessThan(0.01);
      }
    }
  });

  it('viz drawn outlines reach the collider extent (bounding radius), gears plus their drawn teeth', () => {
    for (const { g } of all) {
      const { scene } = sceneFromGenome(g);
      scene.bodies.forEach((b, i) => {
        const p = g.parts[i];
        const drawn = bodyOutline(b).radius;
        if (p.kind === 'beam') {
          // Drawn as a link (stadium) inside the box collider: same length, corners rounded by thickness/2.
          // A known, deliberate visual difference — the corner gap is at most (√2 − 1)·thickness/2.
          expect(rel(drawn, p.length / 2)).toBeLessThan(0.03);
          return;
        }
        const ratio = drawn / gRadius(p);
        // Plates are drawn with corners rounded by 8 % of their smaller side (corner gap ≤ (√2 − 1)·0.08·min side).
        expect(ratio).toBeGreaterThan(p.kind === 'plate' ? 0.95 : 0.97);
        expect(ratio).toBeLessThan(p.kind === 'gear' ? 1 + 3 / Math.max(6, p.teeth) : 1.03);
      });
    }
  });

  it('physics machine mass equals the genome mass', async () => {
    await initPhysics();
    let checked = 0;
    for (const { spec, g } of all.slice(0, 120)) {
      const resolved = resolveChallenge(spec, { seed: 1, variationIndex: 0 });
      const sim = createSimulation(resolved, g, { seed: 1 });
      try {
        if (sim.integrity.length) continue;
        const m = sim.physicalSummary().mass;
        expect(rel(m, gGenomeMass(g))).toBeLessThan(1e-3);
        checked++;
      } finally { sim.dispose(); }
    }
    expect(checked).toBeGreaterThan(30);
  });
});
