/**
 * Tiny builders for hand-written reference genomes (used by the reference-solution tests that prove a challenge is
 * solvable). Coordinates are in the machine BUILD frame (relative to `build.spawn`); mount anchors are offsets from
 * the mount point (normally 0, 0). Test support only: challenges themselves stay pure data.
 */
import type { Genome, JointGene, PartGene, Vec2 } from '../../../core';

type Extra = Record<string, unknown>;
const BASE = { angle: 0, density: 20, friction: 1.5, restitution: 0, layer: 0 };
const ref = (s: string) => (s.startsWith('mount:') ? { mount: s.slice(6) } : { part: s });
const O: Vec2 = { x: 0, y: 0 };

export const genome = (parts: PartGene[], joints: JointGene[] = [], extra: Partial<Genome> = {}): Genome => ({
  formatVersion: 1, id: 'reference', parts, joints, gears: [], sensors: [], controllers: [],
  lineage: { parents: [], generation: 0, operator: 'manual' }, ...extra,
});

export const wheel = (id: string, x: number, y: number, radius: number, o: Extra = {}): PartGene => ({ ...BASE, id, kind: 'wheel', x, y, radius, ...o } as PartGene);
export const beam = (id: string, x: number, y: number, length: number, thickness: number, o: Extra = {}): PartGene => ({ ...BASE, id, kind: 'beam', x, y, length, thickness, ...o } as PartGene);
export const plate = (id: string, x: number, y: number, width: number, height: number, o: Extra = {}): PartGene => ({ ...BASE, id, kind: 'plate', x, y, width, height, ...o } as PartGene);

export const weld = (id: string, a: string, b: string, anchorA: Vec2 = O, anchorB: Vec2 = O): JointGene => ({ id, kind: 'weld', a: ref(a), b: ref(b), anchorA, anchorB });
export const pin = (id: string, a: string, b: string, anchorA: Vec2 = O, anchorB: Vec2 = O, o: Extra = {}): JointGene => ({ id, kind: 'revolute', a: ref(a), b: ref(b), anchorA, anchorB, ...o } as JointGene);
export const rod = (id: string, a: string, b: string, anchorA: Vec2, anchorB: Vec2, length: number, o: Extra = {}): JointGene => ({ id, kind: 'distance', a: ref(a), b: ref(b), anchorA, anchorB, length, ...o } as JointGene);

/**
 * Friction-wheel drive between two challenge shafts: a wheel welded to each hub, pressed together with `interference`
 * metres of overlap, and a carrier link pinned to both wheel centres. The carrier keeps the machine one assembly
 * without coupling the wheels directly (directly jointed parts do not collide, so a tie rod between the wheels would
 * disable the rolling contact).
 */
export function frictionDrive(spawnX: number, inX: number, outX: number, rIn: number, rOut: number, interference = 0.01): Genome {
  const D = outX - inX;
  return genome([
    wheel('in', inX - spawnX, 0, rIn + interference / 2),
    wheel('out', outX - spawnX, 0, rOut + interference / 2),
    beam('carrier', (inX + outX) / 2 - spawnX, 0, D, 0.04, { layer: 1 }),
  ], [
    weld('w-in', 'mount:input-hub', 'in'),
    weld('w-out', 'mount:output-hub', 'out'),
    pin('c-in', 'carrier', 'in', { x: -D / 2, y: 0 }),
    pin('c-out', 'carrier', 'out', { x: D / 2, y: 0 }),
  ]);
}
