import { beforeAll, describe, it } from 'vitest';
import type { Genome, JointGene, PartGene } from '../../../core';
import { validateChallenge } from '../../../challenge';
import { evaluateGenome, genomeContextFor } from '../../../runtime';
import { realRuntimeDeps } from '../../../runtime/deps.real';
import { turnHandle } from './index';

const BASE = { angle: 0, density: 40, friction: 1.5, restitution: 0, layer: 0 };
const SP = { x: -0.1, y: 0.8 };
function design(L: number, a0: number, speed: number, width = 0.06): Genome {
  // pivot on the floor mount (0.25, 0.03); arm rotates continuously about it
  const pv = { x: 0.25, y: 0.03 };
  const c = { x: pv.x + (L / 2) * Math.cos(a0) - SP.x, y: pv.y + (L / 2) * Math.sin(a0) - SP.y };
  const arm = { id: 'arm', kind: 'beam', ...BASE, x: c.x, y: c.y, angle: a0, length: L, thickness: width } as PartGene;
  const spin: JointGene = {
    id: 'spin', kind: 'revolute', a: { mount: 'base' }, b: { part: 'arm' }, anchorA: { x: 0, y: 0 }, anchorB: { x: -L / 2, y: 0 },
    motor: { mode: 'velocity', maxTorque: 150, maxSpeed: speed, controller: 'drive' },
  } as JointGene;
  return {
    formatVersion: 1, id: 'scratch-turn', parts: [arm], gears: [], sensors: [], joints: [spin],
    controllers: [{ id: 'drive', kind: 'constant', value: 1 }],
    lineage: { parents: [], generation: 0, operator: 'manual' },
  } as Genome;
}

describe('scratch turn', () => {
  beforeAll(async () => { await realRuntimeDeps.initPhysics(); });
  it('scan', () => {
    const v = validateChallenge(turnHandle);
    if (!v.ok) throw new Error(JSON.stringify(v.issues));
    const cands: [number, number, number][] = [[0.8, Math.PI / 3, 2], [0.8, Math.PI / 3, 5], [1.0, Math.PI / 3, 3], [0.6, Math.PI / 3, 3]];
    for (const [L, a0, s] of cands) {
      const g = design(L, a0, s);
      const issues = realRuntimeDeps.genomeOps.validate(g, genomeContextFor(v.spec!)).filter((i) => i.severity === 'error');
      const r = evaluateGenome(realRuntimeDeps, v.spec!, g, { seed: 1, variation: 0 });
      console.log('RES ' + JSON.stringify({ L, s, issues: issues.map((i) => i.message ?? i.code), valid: r.valid, success: r.score.success, fitness: r.fitness, m: r.score.metrics }));
    }
  }, 600_000);
});
