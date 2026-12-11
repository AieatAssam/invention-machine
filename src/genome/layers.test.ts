/**
 * Layer policy and built overlaps: random machines start with no two overlapping, not directly jointed parts on
 * the same collision plane (they would sit inside each other and fight the contact solver for the whole run, which
 * reads as the physics "clipping"), and new parts are placed to avoid overlaps instead of being scattered over the
 * four layers.
 */
import { describe, expect, it } from 'vitest';
import { Rng } from '../core';
import type { Genome } from '../core';
import { genomeOps, partsOverlap } from './index';
import { assignLayers } from './repair';
import { openContext, randomContext } from './testkit';

function overlapStats(g: Genome) {
  const adj = new Set<string>();
  for (const j of g.joints) if ('part' in j.a && 'part' in j.b) { adj.add(`${j.a.part}|${j.b.part}`); adj.add(`${j.b.part}|${j.a.part}`); }
  let same = 0, cross = 0;
  for (let i = 0; i < g.parts.length; i++) for (let k = i + 1; k < g.parts.length; k++) {
    const p = g.parts[i], q = g.parts[k];
    if (adj.has(`${p.id}|${q.id}`) || !partsOverlap(p, q)) continue;
    if (p.layer === q.layer) same++; else cross++;
  }
  return { same, cross };
}

describe('layer policy of random machines', () => {
  it('no same-layer overlapping pairs that are not jointed, few crossings (deterministic)', () => {
    let genomes = 0, same = 0, cross = 0, parts = 0;
    const run = () => {
      const ctxs = [openContext(), ...Array.from({ length: 12 }, (_, i) => randomContext(100 + i))];
      for (const ctx of ctxs) {
        const rng = new Rng(42);
        for (let i = 0; i < 10; i++) {
          const g = genomeOps.random(ctx, rng);
          const s = overlapStats(g);
          genomes++; same += s.same; cross += s.cross; parts += g.parts.length;
        }
      }
    };
    run();
    expect(same).toBe(0);
    // crossings on offset planes remain where modules build them (four-bars, trusses), but stay rare:
    // before the placement policy random machines averaged ≈ 3 per machine
    expect(cross / genomes).toBeLessThan(2.5);
    expect(parts / genomes).toBeGreaterThan(2);
    const first = { genomes, same, cross, parts };
    genomes = same = cross = parts = 0;
    run();
    expect({ genomes, same, cross, parts }).toEqual(first);
  });

  it('assignLayers separates mutually crossing, not jointed parts onto distinct planes', () => {
    const beam = (id: string, angle: number) => ({ id, kind: 'beam' as const, x: 0, y: 0, angle, density: 100, friction: 0.5, restitution: 0, layer: 0, length: 1, thickness: 0.05 });
    const g: Genome = {
      formatVersion: 1, id: 'g', joints: [], gears: [], sensors: [], controllers: [], lineage: { parents: [], generation: 0, operator: 'manual' },
      parts: [beam('a', 0), beam('b', 0.8), beam('c', 1.6), beam('d', 2.4)],
    };
    assignLayers(g);
    expect(new Set(g.parts.map((p) => p.layer)).size).toBe(4);
    expect(overlapStats(g).same).toBe(0);
  });
});
