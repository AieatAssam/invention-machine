/**
 * Build a renderable SceneDescription + static Frame from a genome in its
 * build pose — no physics. Used for gallery thumbnails, the workshop editor
 * and schematic previews. Depends only on src/core types.
 */
import type { Frame, Genome, JointGene, PartGene, Pose, ShapeSpec, Vec2 } from '../core';
import type { SceneDescription } from '../core';
import { partArea as genomePartArea, partMass as genomePartMass } from '../genome';
import { bodyOutline } from './geometry/outline';
import type { VizBody, VizJoint } from './types';

export interface SceneFromGenomeOptions {
  /** Known mount positions (world). Mount-referenced joints fall back to the part-side anchor when absent. */
  mounts?: { id: string; x: number; y: number }[];
  challengeId?: string;
}

/** Collision shapes for a part in its local frame (mirrors the genome docs). */
export function partShapes(p: PartGene): ShapeSpec[] {
  switch (p.kind) {
    case 'beam': return [{ type: 'box', width: p.length, height: p.thickness }];
    case 'plate': return [{ type: 'box', width: p.width, height: p.height }];
    case 'wheel': return [{ type: 'circle', radius: p.radius }];
    case 'gear': return [{ type: 'circle', radius: p.radius }];
    case 'weight': return [{ type: 'circle', radius: p.radius }];
    case 'cam': return [
      { type: 'circle', radius: p.baseRadius },
      { type: 'circle', radius: p.lobeRadius, offset: { x: p.eccentricity, y: 0 } },
    ];
    case 'polygon': return [{ type: 'polygon', vertices: p.vertices.map((v) => ({ x: v.x, y: v.y })) }];
  }
}

/**
 * Planar area (m²) — the single shared implementation from src/genome (L15). Physics masses,
 * exports and the scene's displayed masses all derive from it; tests/infra/geometry-agreement
 * keeps the remaining polygonised outlines (viz, export) and the physics colliders in agreement.
 */
export function partArea(p: PartGene): number {
  return genomePartArea(p);
}

function composePose(spawn: Pose, x: number, y: number, angle: number): Pose {
  const c = Math.cos(spawn.angle), s = Math.sin(spawn.angle);
  return { x: spawn.x + c * x - s * y, y: spawn.y + s * x + c * y, angle: spawn.angle + angle };
}

export function sceneFromGenome(
  genome: Genome,
  spawn: Pose = { x: 0, y: 0, angle: 0 },
  opts: SceneFromGenomeOptions = {},
): { scene: SceneDescription; frame: Frame } {
  const parts = genome.parts ?? [];
  const partIndex = new Map<string, number>();
  const bodies: VizBody[] = parts.map((p, i) => {
    partIndex.set(p.id, i);
    const b: VizBody = {
      index: i,
      id: p.id,
      source: 'machine',
      partKind: p.kind,
      shapes: partShapes(p),
      layer: Math.max(0, Math.min(3, Math.round(p.layer ?? 0))),
      dynamic: true,
      mass: Math.max(0, genomePartMass(p)),
    };
    if (p.kind === 'gear') b.teeth = p.teeth;
    return b;
  });

  const transforms = new Float32Array(bodies.length * 3);
  parts.forEach((p, i) => {
    const w = composePose(spawn, p.x, p.y, p.angle);
    transforms[i * 3] = w.x; transforms[i * 3 + 1] = w.y; transforms[i * 3 + 2] = w.angle;
  });

  const mountPos = new Map((opts.mounts ?? []).map((m) => [m.id, m]));
  const usedMounts = new Map<string, { id: string; x: number; y: number }>();
  const worldOf = (bodyIdx: number, a: Vec2): Vec2 => {
    const x = transforms[bodyIdx * 3], y = transforms[bodyIdx * 3 + 1], ang = transforms[bodyIdx * 3 + 2];
    const c = Math.cos(ang), s = Math.sin(ang);
    return { x: x + c * a.x - s * a.y, y: y + s * a.x + c * a.y };
  };

  const joints: VizJoint[] = [];
  const jointIndex = new Map<string, number>();
  for (const j of genome.joints ?? []) {
    const resolve = (ref: JointGene['a']): number | 'mount' | null =>
      'part' in ref ? (partIndex.has(ref.part) ? partIndex.get(ref.part)! : null) : 'mount';
    let ra = resolve(j.a), rb = resolve(j.b);
    if (ra === null || rb === null || (ra === 'mount' && rb === 'mount')) continue; // dangling: skip
    let anchorA = { ...j.anchorA }, anchorB = { ...j.anchorB };
    let aRef = j.a, bRef = j.b;
    // Ground side goes in slot A (bodyA = -1, anchor in world coordinates).
    if (rb === 'mount') { [ra, rb] = [rb, ra]; [anchorA, anchorB] = [anchorB, anchorA]; [aRef, bRef] = [bRef, aRef]; }
    let bodyA: number;
    if (ra === 'mount') {
      const mountId = (aRef as { mount: string }).mount;
      const known = mountPos.get(mountId);
      const partSide = worldOf(rb as number, anchorB);
      const world = known ? { x: known.x + anchorA.x, y: known.y + anchorA.y } : partSide;
      if (!usedMounts.has(mountId)) usedMounts.set(mountId, { id: mountId, x: known?.x ?? partSide.x, y: known?.y ?? partSide.y });
      anchorA = world; bodyA = -1;
    } else {
      bodyA = ra;
    }
    const sj: VizJoint = {
      index: joints.length,
      id: j.id,
      source: 'machine',
      kind: j.kind,
      bodyA,
      bodyB: rb as number,
      anchorA,
      anchorB,
      motorised: (j.kind === 'revolute' || j.kind === 'prismatic') && !!j.motor,
      idealised: j.kind === 'spring' || j.kind === 'distance',
    };
    if (j.kind === 'prismatic') { sj.axis = { ...j.axis }; sj.limits = [j.limits[0], j.limits[1]]; }
    if (j.kind === 'spring') sj.restLength = j.restLength;
    if (j.kind === 'distance') { sj.restLength = j.length; sj.rope = !!j.rope; }
    if ((j.kind === 'revolute' || j.kind === 'prismatic') && j.motor) sj.maxTorque = j.motor.maxTorque;
    jointIndex.set(j.id, sj.index);
    joints.push(sj);
  }

  const gears = (genome.gears ?? [])
    .filter((g) => jointIndex.has(g.jointA) && jointIndex.has(g.jointB))
    .map((g) => ({ jointA: jointIndex.get(g.jointA)!, jointB: jointIndex.get(g.jointB)!, ratio: g.ratio }));

  // bounds from outlines
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  bodies.forEach((b, i) => {
    const o = bodyOutline(b);
    const x = transforms[i * 3], y = transforms[i * 3 + 1];
    minX = Math.min(minX, x - o.radius); maxX = Math.max(maxX, x + o.radius);
    minY = Math.min(minY, y - o.radius); maxY = Math.max(maxY, y + o.radius);
  });
  for (const m of usedMounts.values()) {
    minX = Math.min(minX, m.x); maxX = Math.max(maxX, m.x); minY = Math.min(minY, m.y); maxY = Math.max(maxY, m.y);
  }
  if (!Number.isFinite(minX)) { minX = spawn.x - 0.5; maxX = spawn.x + 0.5; minY = spawn.y - 0.5; maxY = spawn.y + 0.5; }

  const scene: SceneDescription = {
    challengeId: opts.challengeId ?? 'workshop',
    genomeId: genome.id ?? null,
    bodies,
    joints,
    gears,
    regions: [],
    mounts: [...usedMounts.values()],
    bounds: { min: { x: minX, y: minY }, max: { x: maxX, y: maxY } },
    dt: 1 / 60,
  };
  const frame: Frame = {
    time: 0,
    transforms,
    velocities: new Float32Array(bodies.length * 3),
    jointState: new Float32Array(joints.length * 4),
    contacts: new Float32Array(0),
    energy: new Float32Array(5),
  };
  return { scene, frame };
}
