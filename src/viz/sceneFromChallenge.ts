/**
 * Challenge-only scene (terrain, objects, regions, mounts — no machine) built
 * straight from a ChallengeSpec, no physics. Used for challenge previews and
 * the idle Lab viewport. Optionally merges a genome placed at the build spawn
 * (e.g. a gallery invention shown on another challenge).
 */
import type { ChallengeSpec, Frame, Genome, SceneDescription, ShapeSpec } from '../core';
import { sceneFromGenome } from './sceneFromGenome';
import type { VizBody } from './types';

const DEFAULT_DENSITY = 500;

function shapeArea(s: ShapeSpec): number {
  switch (s.type) {
    case 'box': return s.width * s.height;
    case 'circle': return Math.PI * s.radius * s.radius;
    case 'polygon': {
      let a = 0;
      for (let i = 0, j = s.vertices.length - 1; i < s.vertices.length; j = i++) a += s.vertices[j].x * s.vertices[i].y - s.vertices[i].x * s.vertices[j].y;
      return Math.abs(a) / 2;
    }
    default: return 0;
  }
}

export function sceneFromChallenge(spec: ChallengeSpec, genome?: Genome | null): { scene: SceneDescription; frame: Frame } {
  const bodies: VizBody[] = [];
  const poses: number[] = [];
  const mat = (id: string) => spec.materials?.[id];
  for (const t of spec.terrain ?? []) {
    bodies.push({ index: bodies.length, id: t.id, source: 'terrain', shapes: [t.shape], layer: 0, dynamic: false, mass: 0, color: mat(t.material)?.color, material: t.material, label: t.label });
    const p = t.pose ?? { x: 0, y: 0, angle: 0 };
    poses.push(p.x, p.y, p.angle ?? 0);
  }
  for (const o of spec.objects ?? []) {
    const area = o.shapes.reduce((s, sh) => s + shapeArea(sh), 0);
    const mass = o.body === 'dynamic' ? o.mass ?? area * (mat(o.material)?.density ?? DEFAULT_DENSITY) : 0;
    bodies.push({
      index: bodies.length, id: o.id, source: 'object', shapes: o.shapes, layer: 0, dynamic: o.body === 'dynamic', mass,
      color: o.color ?? mat(o.material)?.color, material: o.material, label: o.label,
      ...(o.sensor === true || o.collidesWithMachine === false ? { passThrough: true } : {}),
    });
    poses.push(o.pose.x, o.pose.y, o.pose.angle ?? 0);
  }
  const objectIndex = new Map(bodies.map((b, i) => [b.id, i]));
  const mounts = (spec.mounts ?? []).map((m) => {
    if (m.on === 'ground') return { id: m.id, x: m.position.x, y: m.position.y };
    const i = objectIndex.get(m.on);
    if (i === undefined) return { id: m.id, x: m.position.x, y: m.position.y };
    const x = poses[i * 3], y = poses[i * 3 + 1], a = poses[i * 3 + 2];
    const c = Math.cos(a), s = Math.sin(a);
    return { id: m.id, x: x + c * m.position.x - s * m.position.y, y: y + s * m.position.x + c * m.position.y };
  });

  let machine: { scene: SceneDescription; frame: Frame } | null = null;
  if (genome && genome.parts.length) machine = sceneFromGenome(genome, spec.build.spawn, { mounts, challengeId: spec.id });
  const offset = bodies.length;
  if (machine) {
    for (const b of machine.scene.bodies) bodies.push({ ...b, index: b.index + offset });
    poses.push(...machine.frame.transforms);
  }
  const joints = machine ? machine.scene.joints.map((j) => ({ ...j, bodyA: j.bodyA >= 0 ? j.bodyA + offset : -1, bodyB: j.bodyB >= 0 ? j.bodyB + offset : -1 })) : [];

  const scene: SceneDescription = {
    challengeId: spec.id,
    genomeId: genome?.id ?? null,
    bodies,
    joints,
    gears: machine ? machine.scene.gears : [],
    regions: spec.regions ?? [],
    mounts,
    bounds: { min: { ...spec.world.bounds.min }, max: { ...spec.world.bounds.max } },
    dt: spec.simulation?.timestep ?? 1 / 60,
  };
  const frame: Frame = {
    time: 0,
    transforms: new Float32Array(poses),
    velocities: new Float32Array(bodies.length * 3),
    jointState: new Float32Array(joints.length * 4),
    contacts: new Float32Array(0),
    energy: new Float32Array(5),
  };
  return { scene, frame };
}
