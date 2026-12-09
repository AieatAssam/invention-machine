/**
 * Replay recordings: compact binary container ("IMRP") with a JSON header and
 * little-endian Float32 payloads, DEFLATE-compressed. Decoding validates
 * structure and sizes and never throws.
 *
 * Inflated payload layout:
 *   u32 headerLength | header JSON (UTF-8) | zero pad to 4 | transforms f32[] | energy f32[] | jointState f32[]?
 */
import { JOINT_KINDS, PART_KINDS, type Pose, type Replay, type SceneBody, type SceneDescription, type ShapeSpec, type ValidationIssue } from '../core';
import { readContainer, writeContainer } from './binary';
import { Checker } from './check';
import { safeJsonParse, utf8Decode, utf8Encode } from './util';

export const REPLAY_MAGIC = 'IMRP';
export const REPLAY_CONTAINER_VERSION = 1;
export const REPLAY_LIMITS = {
  maxFileBytes: 96 * 1024 * 1024,
  maxPayloadBytes: 128 * 1024 * 1024,
  maxHeaderBytes: 8 * 1024 * 1024,
  maxBodies: 4096,
  maxJoints: 4096,
  maxGears: 1024,
  maxRegions: 256,
  maxMounts: 256,
  maxShapesPerBody: 64,
  maxShapePoints: 4096,
  maxFrames: 1_000_000,
  maxFloats: 30_000_000,
  maxStringLength: 4000,
} as const;

interface ReplayHeader {
  replayFormatVersion: 1;
  scene: SceneDescription;
  frameDt: number;
  frameCount: number;
  seed: number;
  variationIndex: number;
  arrays: { transforms: number; energy: number; jointState: number | null };
}

function f32le(a: Float32Array): Uint8Array {
  const out = new Uint8Array(a.length * 4);
  const dv = new DataView(out.buffer);
  for (let i = 0; i < a.length; i++) dv.setFloat32(i * 4, a[i], true);
  return out;
}

/** Encode a replay. Throws only on programmer error (non-typed-array payloads). */
export function encodeReplay(replay: Replay, opts: { level?: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 } = {}): Uint8Array {
  const transforms = Float32Array.from(replay.transforms ?? []);
  const energy = Float32Array.from(replay.energy ?? []);
  const jointState = replay.jointState ? Float32Array.from(replay.jointState) : null;
  const header: ReplayHeader = {
    replayFormatVersion: 1, scene: replay.scene, frameDt: replay.frameDt, frameCount: replay.frameCount,
    seed: replay.seed, variationIndex: replay.variationIndex,
    arrays: { transforms: transforms.length, energy: energy.length, jointState: jointState ? jointState.length : null },
  };
  const hb = utf8Encode(JSON.stringify(header));
  const hpad = (4 - ((4 + hb.length) % 4)) % 4;
  const total = 4 + hb.length + hpad + 4 * (transforms.length + energy.length + (jointState?.length ?? 0));
  const payload = new Uint8Array(total);
  new DataView(payload.buffer).setUint32(0, hb.length, true);
  payload.set(hb, 4);
  let o = 4 + hb.length + hpad;
  for (const a of [transforms, energy, jointState]) {
    if (!a) continue;
    payload.set(f32le(a), o);
    o += a.length * 4;
  }
  return writeContainer(REPLAY_MAGIC, REPLAY_CONTAINER_VERSION, payload, opts.level ?? 6);
}

export interface ReplayDecodeResult {
  ok: boolean;
  replay: Replay | null;
  issues: ValidationIssue[];
}

/** Decode and validate a replay file. Never throws. */
export function decodeReplay(bytes: unknown): ReplayDecodeResult {
  const fail = (code: string, message: string): ReplayDecodeResult => ({ ok: false, replay: null, issues: [{ severity: 'error', code, message }] });
  try {
    const c = readContainer(bytes, REPLAY_MAGIC, { maxVersion: REPLAY_CONTAINER_VERSION, maxPayloadBytes: REPLAY_LIMITS.maxPayloadBytes, maxStoredBytes: REPLAY_LIMITS.maxFileBytes });
    if (!c.ok) return fail(c.code, c.message);
    const p = c.payload;
    if (p.byteLength < 4) return fail('truncated', 'Payload too short.');
    const dv = new DataView(p.buffer, p.byteOffset, p.byteLength);
    const hl = dv.getUint32(0, true);
    if (hl > REPLAY_LIMITS.maxHeaderBytes || 4 + hl > p.byteLength) return fail('bad-header', 'Header length is invalid.');
    const parsed = safeJsonParse(utf8Decode(p.subarray(4, 4 + hl)), { maxBytes: REPLAY_LIMITS.maxHeaderBytes, maxDepth: 24, maxNodes: 2_000_000, maxStringLength: REPLAY_LIMITS.maxStringLength });
    if (!parsed.ok) return { ok: false, replay: null, issues: parsed.issues };
    const ck = new Checker();
    const h = ck.obj(parsed.value, 'header');
    if (!h) return { ok: false, replay: null, issues: ck.issues };
    if (h.replayFormatVersion !== 1) ck.error('replayFormatVersion', 'unsupported-version', 'replayFormatVersion must be 1.');
    const scene = validateScene(ck, h.scene, 'scene');
    const frameDt = ck.num(h.frameDt, 'frameDt', { min: 1e-6, max: 60 });
    const frameCount = ck.num(h.frameCount, 'frameCount', { min: 0, max: REPLAY_LIMITS.maxFrames, int: true });
    const seed = ck.num(h.seed, 'seed');
    const variationIndex = ck.num(h.variationIndex, 'variationIndex', { min: -1, max: 1e6, int: true });
    const arrs = ck.obj(h.arrays, 'arrays');
    if (ck.failed || !arrs || !scene) return { ok: false, replay: null, issues: [...parsed.issues, ...ck.issues] };
    const nT = ck.num(arrs.transforms, 'arrays.transforms', { min: 0, max: REPLAY_LIMITS.maxFloats, int: true });
    const nE = ck.num(arrs.energy, 'arrays.energy', { min: 0, max: REPLAY_LIMITS.maxFloats, int: true });
    const nJ = arrs.jointState === null || arrs.jointState === undefined ? null : ck.num(arrs.jointState, 'arrays.jointState', { min: 0, max: REPLAY_LIMITS.maxFloats, int: true });
    const nb = scene.bodies.length, nj = scene.joints.length;
    if (nT !== frameCount * nb * 3) ck.error('arrays.transforms', 'length-mismatch', 'transforms length must equal frameCount × bodies × 3.');
    if (nE !== frameCount * 5) ck.error('arrays.energy', 'length-mismatch', 'energy length must equal frameCount × 5.');
    if (nJ !== null && nJ !== frameCount * nj * 4) ck.error('arrays.jointState', 'length-mismatch', 'jointState length must equal frameCount × joints × 4.');
    const hpad = (4 - ((4 + hl) % 4)) % 4;
    const start = 4 + hl + hpad;
    const floats = nT + nE + (nJ ?? 0);
    if (floats > REPLAY_LIMITS.maxFloats) ck.error('arrays', 'too-large', 'Too many samples.');
    if (start + floats * 4 !== p.byteLength) ck.error('arrays', 'length-mismatch', 'Payload size does not match the declared arrays.');
    if (ck.failed) return { ok: false, replay: null, issues: [...parsed.issues, ...ck.issues] };
    const read = (off: number, n: number) => {
      const a = new Float32Array(n);
      for (let i = 0; i < n; i++) a[i] = dv.getFloat32(off + i * 4, true);
      return a;
    };
    const transforms = read(start, nT);
    const energy = read(start + nT * 4, nE);
    const replay: Replay = { replayFormatVersion: 1, scene, frameDt, frameCount, transforms, energy, seed, variationIndex };
    if (nJ !== null) replay.jointState = read(start + (nT + nE) * 4, nJ);
    let nonFinite = 0;
    for (const a of [transforms, energy]) for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) nonFinite++;
    if (nonFinite) ck.warning('transforms', 'non-finite', `${nonFinite} non-finite samples in the recording.`);
    return { ok: true, replay, issues: [...parsed.issues, ...ck.issues] };
  } catch (e) {
    return fail('internal', 'Unexpected error while decoding: ' + String(e));
  }
}

const MAX_COORD = 1e5;

function validatePose(ck: Checker, v: unknown, path: string): Pose {
  const o = ck.obj(v, path);
  if (!o) return { x: 0, y: 0, angle: 0 };
  return { x: ck.num(o.x, `${path}.x`, { min: -MAX_COORD, max: MAX_COORD }), y: ck.num(o.y, `${path}.y`, { min: -MAX_COORD, max: MAX_COORD }), angle: ck.num(o.angle, `${path}.angle`, { min: -1e4, max: 1e4 }) };
}

export function validateShape(ck: Checker, v: unknown, path: string): ShapeSpec | null {
  const o = ck.obj(v, path);
  if (!o) return null;
  const type = ck.oneOf(o.type, `${path}.type`, ['box', 'circle', 'polygon', 'polyline', 'heightfield'] as const);
  const dim = (k: string) => ck.num(o[k], `${path}.${k}`, { min: 0, max: MAX_COORD });
  const pts = (k: string) => ck.arr(o[k], `${path}.${k}`, REPLAY_LIMITS.maxShapePoints).map((p, i) => ck.vec(p, `${path}.${k}[${i}]`, MAX_COORD));
  switch (type) {
    case 'box': {
      const s: ShapeSpec = { type, width: dim('width'), height: dim('height') };
      if (o.offset !== undefined) s.offset = validatePose(ck, o.offset, `${path}.offset`);
      return s;
    }
    case 'circle': {
      const s: ShapeSpec = { type, radius: dim('radius') };
      if (o.offset !== undefined) s.offset = ck.vec(o.offset, `${path}.offset`, MAX_COORD);
      return s;
    }
    case 'polygon': return { type, vertices: pts('vertices') };
    case 'polyline': return { type, points: pts('points') };
    case 'heightfield': return {
      type, heights: ck.arr(o.heights, `${path}.heights`, REPLAY_LIMITS.maxShapePoints).map((h, i) => ck.num(h, `${path}.heights[${i}]`, { min: -MAX_COORD, max: MAX_COORD })),
      spacing: ck.num(o.spacing, `${path}.spacing`, { min: 1e-6, max: MAX_COORD }),
    };
  }
}

/** Structural validation of a SceneDescription (as found in replay headers). */
export function validateScene(ck: Checker, v: unknown, path: string): SceneDescription | null {
  const o = ck.obj(v, path);
  if (!o) return null;
  const S = REPLAY_LIMITS.maxStringLength;
  const challengeId = ck.str(o.challengeId, `${path}.challengeId`, 256);
  const genomeId = o.genomeId === null ? null : ck.str(o.genomeId, `${path}.genomeId`, 256);
  const rawBodies = ck.arr(o.bodies, `${path}.bodies`, REPLAY_LIMITS.maxBodies);
  const nb = rawBodies.length;
  const bodies: SceneBody[] = rawBodies.map((bv, i) => {
    const p = `${path}.bodies[${i}]`;
    const b = ck.obj(bv, p);
    if (!b) return null as unknown as SceneBody;
    const body: SceneBody = {
      index: ck.num(b.index, `${p}.index`, { min: i, max: i, int: true }),
      id: ck.str(b.id, `${p}.id`, 256),
      source: ck.oneOf(b.source, `${p}.source`, ['machine', 'object', 'terrain'] as const),
      shapes: ck.arr(b.shapes, `${p}.shapes`, REPLAY_LIMITS.maxShapesPerBody).map((s, k) => validateShape(ck, s, `${p}.shapes[${k}]`)).filter((s): s is ShapeSpec => !!s),
      layer: ck.num(b.layer, `${p}.layer`, { min: -16, max: 16, int: true }),
      dynamic: ck.bool(b.dynamic, `${p}.dynamic`),
      mass: ck.num(b.mass, `${p}.mass`, { min: 0, max: 1e12 }),
    };
    if (b.partKind !== undefined) body.partKind = ck.oneOf(b.partKind, `${p}.partKind`, PART_KINDS);
    if (b.color !== undefined) body.color = ck.str(b.color, `${p}.color`, 64);
    if (b.material !== undefined) body.material = ck.str(b.material, `${p}.material`, 256);
    if (b.label !== undefined) body.label = ck.str(b.label, `${p}.label`, S);
    return body;
  });
  const rawJoints = ck.arr(o.joints, `${path}.joints`, REPLAY_LIMITS.maxJoints);
  const joints = rawJoints.map((jv, i) => {
    const p = `${path}.joints[${i}]`;
    const j = ck.obj(jv, p);
    if (!j) return null as unknown as SceneDescription['joints'][number];
    return {
      index: ck.num(j.index, `${p}.index`, { min: i, max: i, int: true }),
      id: ck.str(j.id, `${p}.id`, 256),
      source: ck.oneOf(j.source, `${p}.source`, ['machine', 'world'] as const),
      kind: ck.oneOf(j.kind, `${p}.kind`, JOINT_KINDS),
      bodyA: ck.num(j.bodyA, `${p}.bodyA`, { min: -1, max: nb - 1, int: true }),
      bodyB: ck.num(j.bodyB, `${p}.bodyB`, { min: -1, max: nb - 1, int: true }),
      anchorA: ck.vec(j.anchorA, `${p}.anchorA`, MAX_COORD),
      anchorB: ck.vec(j.anchorB, `${p}.anchorB`, MAX_COORD),
      motorised: ck.bool(j.motorised, `${p}.motorised`),
      idealised: ck.bool(j.idealised, `${p}.idealised`),
    };
  });
  const nj = joints.length;
  const gears = ck.arr(o.gears, `${path}.gears`, REPLAY_LIMITS.maxGears).map((gv, i) => {
    const p = `${path}.gears[${i}]`;
    const g = ck.obj(gv, p);
    if (!g) return { jointA: 0, jointB: 0, ratio: 1 };
    return { jointA: ck.num(g.jointA, `${p}.jointA`, { min: 0, max: nj - 1, int: true }), jointB: ck.num(g.jointB, `${p}.jointB`, { min: 0, max: nj - 1, int: true }), ratio: ck.num(g.ratio, `${p}.ratio`, { min: -1e3, max: 1e3 }) };
  });
  const regions = ck.arr(o.regions, `${path}.regions`, REPLAY_LIMITS.maxRegions).map((rv, i) => {
    const p = `${path}.regions[${i}]`;
    const r = ck.obj(rv, p);
    if (!r) return null as unknown as SceneDescription['regions'][number];
    const so = ck.obj(r.shape, `${p}.shape`);
    let shape: SceneDescription['regions'][number]['shape'] = { type: 'circle', radius: 0 };
    if (so) {
      const t = ck.oneOf(so.type, `${p}.shape.type`, ['box', 'circle'] as const);
      shape = t === 'box'
        ? { type: 'box', width: ck.num(so.width, `${p}.shape.width`, { min: 0, max: MAX_COORD }), height: ck.num(so.height, `${p}.shape.height`, { min: 0, max: MAX_COORD }) }
        : { type: 'circle', radius: ck.num(so.radius, `${p}.shape.radius`, { min: 0, max: MAX_COORD }) };
    }
    const region: SceneDescription['regions'][number] = {
      id: ck.str(r.id, `${p}.id`, 256), role: ck.oneOf(r.role, `${p}.role`, ['start', 'target', 'forbidden', 'checkpoint', 'info'] as const),
      shape, pose: validatePose(ck, r.pose, `${p}.pose`),
    };
    if (r.label !== undefined) region.label = ck.str(r.label, `${p}.label`, S);
    if (r.attachedTo !== undefined) region.attachedTo = ck.str(r.attachedTo, `${p}.attachedTo`, 256);
    return region;
  });
  const mounts = ck.arr(o.mounts, `${path}.mounts`, REPLAY_LIMITS.maxMounts).map((mv, i) => {
    const p = `${path}.mounts[${i}]`;
    const m = ck.obj(mv, p);
    if (!m) return { id: '', x: 0, y: 0 };
    return { id: ck.str(m.id, `${p}.id`, 256), x: ck.num(m.x, `${p}.x`, { min: -MAX_COORD, max: MAX_COORD }), y: ck.num(m.y, `${p}.y`, { min: -MAX_COORD, max: MAX_COORD }) };
  });
  const bo = ck.obj(o.bounds, `${path}.bounds`);
  const bounds = bo ? { min: ck.vec(bo.min, `${path}.bounds.min`, MAX_COORD), max: ck.vec(bo.max, `${path}.bounds.max`, MAX_COORD) } : { min: { x: 0, y: 0 }, max: { x: 0, y: 0 } };
  const dt = ck.num(o.dt, `${path}.dt`, { min: 1e-6, max: 1 });
  if (ck.failed) return null;
  return { challengeId, genomeId, bodies, joints, gears, regions, mounts, bounds, dt };
}
