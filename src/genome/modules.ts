/**
 * Parametric module builders: sub-assemblies (parts + joints [+ gears,
 * sensors, controllers]) inserted into a draft genome. They are building
 * blocks used by random generation, topology mutation and the workshop —
 * not finished machines. Builders mutate the draft they are given; use
 * `buildModule` for a non-mutating, repaired result.
 */
import { GENOME_LIMITS } from '../core';
import type {
  BodyRef, ControllerGene, ControllerKind, Genome, GenomeContext, JointGene, JointKind, MotorGene, PartGene, PartKind,
  Rng, SensorGene, Vec2,
} from '../core';
import { MAX_DIM, MAX_RADIUS, MIN_DIM, MAX_TEETH, MIN_TEETH, attachmentPoints } from './geometry';
import type { ModuleKind } from './library';
import { MODULE_KINDS } from './library';
import { add, clamp, dist, rot, sub, toLocal, toWorld } from './math';
import { repair } from './repair';
import { buildScale, mountAnchorAt } from './mountGeom';
import {
  type GenomeContextExt, allIds, cloneGenome, effectiveLimits, freshId, isPartRef, motorCount, mountAllows,
  mountBuildPos, mountMap, partMap, springCount, stampLineage,
} from './util';

const L = GENOME_LIMITS;

export interface ModuleOptions {
  /** Build-frame point where the module's base attaches (default: envelope centre). */
  at?: Vec2;
  /** Orientation of the module's local x axis in the build frame (rad). */
  angle?: number;
  /** Existing body (part or mount) the module attaches to at `at`. Without a host the module builds its own carrier/frame. */
  host?: BodyRef;
  /** Characteristic length (m). Default derived from the envelope. */
  scale?: number;
  /** Request motorisation (default: module-specific; ignored when motors are disallowed). */
  motor?: boolean;
  /** Module-specific overrides (see COMPONENT_LIBRARY.modules[kind].params). */
  params?: Record<string, number>;
}

export interface ModuleResult {
  kind: ModuleKind;
  parts: string[];
  joints: string[];
  gears: string[];
  sensors: string[];
  controllers: string[];
}

export type ModuleBuilder = (draft: Genome, ctx: GenomeContext, rng: Rng, opts?: ModuleOptions) => ModuleResult | null;

// ───────────────────────── draft helper ─────────────────────────

/** Small stateful helper around a draft genome. Exported for operators & the workshop. */
export class Draft {
  readonly used: Set<string>;
  readonly res: ModuleResult;
  readonly s: number;
  readonly at: Vec2;
  readonly angle: number;
  constructor(readonly g: Genome, readonly ctx: GenomeContextExt, readonly rng: Rng, kind: ModuleKind, readonly opts: ModuleOptions = {}) {
    this.used = allIds(g);
    this.res = { kind, parts: [], joints: [], gears: [], sensors: [], controllers: [] };
    this.s = clamp(opts.scale ?? buildScale(ctx), 0.05, MAX_DIM / 2);
    this.angle = opts.angle ?? 0;
    this.at = opts.at ?? (opts.host ? this.hostPoint(opts.host) : null) ?? envelopeCentre(ctx);
  }
  private hostPoint(h: BodyRef): Vec2 | null {
    if (isPartRef(h)) { const p = partMap(this.g).get(h.part); return p ? { x: p.x, y: p.y } : null; }
    const m = mountMap(this.ctx).get(h.mount);
    return m ? mountBuildPos(this.ctx, m) : null;
  }
  /** Module-local → build frame. */
  T(local: Vec2): Vec2 { return add(this.at, rot(local, this.angle)); }
  param(name: string, lo: number, hi: number): number {
    const v = this.opts.params?.[name];
    return typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : this.rng.range(lo, hi);
  }
  canPart(k: PartKind) { return this.ctx.build.allowedParts.includes(k); }
  canJoint(k: JointKind, ref?: BodyRef) {
    if (!this.ctx.build.allowedJoints.includes(k)) return false;
    if (ref && !isPartRef(ref)) { const m = mountMap(this.ctx).get(ref.mount); return !!m && mountAllows(m, k); }
    return true;
  }
  firstPart(...kinds: PartKind[]): PartKind | null { return kinds.find((k) => this.canPart(k)) ?? null; }
  material(kind: PartKind) {
    const r = this.rng;
    return {
      density: kind === 'weight' ? r.range(2000, 6000) : Math.exp(r.range(Math.log(100), Math.log(900))),
      friction: kind === 'wheel' ? r.range(0.7, 1.4) : r.range(0.3, 1.0),
      restitution: r.range(0, 0.25),
    };
  }
  addPart<K extends PartKind>(kind: K, pos: Vec2, angle: number, dims: Record<string, number | Vec2[]>, layer = 0): PartGene {
    const p = { id: freshId(this.rng, 'p', this.used), kind, x: pos.x, y: pos.y, angle, ...this.material(kind), layer: clamp(layer, 0, L.maxLayers - 1), ...dims } as unknown as PartGene;
    this.g.parts.push(p);
    this.res.parts.push(p.id);
    return p;
  }
  /** Beam spanning two build-frame points. */
  beam(p1: Vec2, p2: Vec2, thickness: number, layer = 0): PartGene {
    const d = sub(p2, p1);
    const c = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
    return this.addPart('beam', c, Math.atan2(d.y, d.x), { length: clamp(Math.hypot(d.x, d.y), MIN_DIM, MAX_DIM), thickness: clamp(thickness, MIN_DIM, MAX_DIM) }, layer);
  }
  /** Local anchor on a body for a build-frame point. */
  anchorOn(ref: BodyRef, w: Vec2): Vec2 {
    if (isPartRef(ref)) { const p = partMap(this.g).get(ref.part); return p ? toLocal(p, w) : { x: 0, y: 0 }; }
    const m = mountMap(this.ctx).get(ref.mount);
    return m ? mountAnchorAt(this.ctx, m, w) : { x: 0, y: 0 };
  }
  /** Joint whose two anchors coincide at build-frame point w. */
  joint(kind: 'revolute' | 'weld' | 'prismatic', a: BodyRef, b: BodyRef, w: Vec2, extra: Record<string, unknown> = {}): JointGene {
    const base = { id: freshId(this.rng, 'j', this.used), a, b, anchorA: this.anchorOn(a, w), anchorB: this.anchorOn(b, w) };
    let j: JointGene;
    if (kind === 'revolute') j = { ...base, kind, limits: null, motor: null, ...extra } as JointGene;
    else if (kind === 'prismatic') j = { ...base, kind, axis: { x: 1, y: 0 }, limits: [-0.1, 0.1], motor: null, ...extra } as JointGene;
    else j = { ...base, kind };
    this.g.joints.push(j);
    this.res.joints.push(j.id);
    return j;
  }
  /** Spring / distance link between two build-frame points (length = built length). */
  link(kind: 'spring' | 'distance', a: BodyRef, wa: Vec2, b: BodyRef, wb: Vec2, extra: Record<string, unknown> = {}): JointGene {
    const d = dist(wa, wb);
    const base = { id: freshId(this.rng, 'j', this.used), a, b, anchorA: this.anchorOn(a, wa), anchorB: this.anchorOn(b, wb) };
    const j = (kind === 'spring'
      ? { ...base, kind, restLength: d, stiffness: 1000, damping: 30, ...extra }
      : { ...base, kind, length: d, ...extra }) as JointGene;
    this.g.joints.push(j);
    this.res.joints.push(j.id);
    return j;
  }
  /** Rigid connection kind toward the host (weld preferred). */
  rigidKind(ref?: BodyRef): 'weld' | 'revolute' | null {
    if (this.canJoint('weld', ref)) return 'weld';
    if (this.canJoint('revolute', ref)) return 'revolute';
    return null;
  }
  /** Attach a module-created frame to the host at `at` (no host → nothing to do). */
  attachFrame(frame: PartGene, w: Vec2): boolean {
    const h = this.opts.host;
    if (!h) return true;
    const k = this.rigidKind(h);
    if (!k) return false;
    this.joint(k, h, { part: frame.id }, w);
    return true;
  }
  /** Host ref or a freshly built carrier part centred on `at`. */
  base(): BodyRef | null {
    if (this.opts.host) return this.opts.host;
    const k = this.firstPart('beam', 'plate', 'polygon');
    if (!k) return null;
    const a = this.angle;
    if (k === 'beam') return { part: this.addPart('beam', this.at, a, { length: this.s * 0.8, thickness: this.s * 0.12 }).id };
    if (k === 'plate') return { part: this.addPart('plate', this.at, a, { width: this.s * 0.8, height: this.s * 0.3 }).id };
    const r = this.s * 0.3;
    return { part: this.addPart('polygon', this.at, a, { vertices: [0, 1, 2, 3, 4].map((i) => ({ x: r * Math.cos(i * 1.2566 + 1.5708), y: r * Math.sin(i * 1.2566 + 1.5708) })) }).id };
  }
  motorsLeft(): number { return effectiveLimits(this.ctx).maxMotors - motorCount(this.g); }
  /** Controller for a motor (non-sensor kinds); null if none allowed. */
  controller(pref?: ControllerKind, phase?: number, freq?: number): ControllerGene | null {
    const allowed = this.ctx.build.allowedControllers;
    const options = (['oscillator', 'constant', 'sequence', 'neuron'] as ControllerKind[]).filter((k) => allowed.includes(k));
    if (!options.length) return null;
    const kind = pref && options.includes(pref) ? pref : this.rng.pick(options);
    const id = freshId(this.rng, 'c', this.used);
    const r = this.rng;
    let c: ControllerGene;
    switch (kind) {
      case 'oscillator': c = { id, kind, waveform: r.pick(['sine', 'sine', 'square', 'triangle'] as const), amplitude: r.range(0.5, 1), frequency: freq ?? r.range(0.3, 2), phase: phase ?? r.range(-Math.PI, Math.PI), offset: r.range(-0.2, 0.2) }; break;
      case 'constant': c = { id, kind, value: (r.bool() ? 1 : -1) * r.range(0.5, 1) }; break;
      case 'sequence': c = { id, kind, loop: true, steps: Array.from({ length: r.int(2, 4) }, () => ({ duration: r.range(0.2, 1.2), value: r.range(-1, 1) })) }; break;
      default: c = { id, kind: 'neuron', inputs: [], bias: r.range(-2, 2) };
    }
    this.g.controllers.push(c);
    this.res.controllers.push(c.id);
    return c;
  }
  /** Add a motor to a revolute/prismatic joint (respecting the context). */
  motorize(j: JointGene, mode: 'velocity' | 'position' = 'velocity', pref?: ControllerKind, phase?: number, freq?: number): boolean {
    if (j.kind !== 'revolute' && j.kind !== 'prismatic') return false;
    const lim = effectiveLimits(this.ctx);
    if (this.motorsLeft() <= 0 || lim.maxTorque <= 0 || lim.maxSpeed <= 0) return false;
    const c = this.controller(pref, phase, freq);
    if (!c) return false;
    const motor: MotorGene = {
      mode: mode === 'position' && (j.kind === 'prismatic' || j.limits) ? 'position' : 'velocity',
      maxTorque: clamp(lim.maxTorque * this.rng.range(0.3, 1), 1e-3, lim.maxTorque),
      maxSpeed: clamp(Math.min(lim.maxSpeed, this.rng.range(1, 10)), 1e-3, lim.maxSpeed),
      controller: c.id,
    };
    j.motor = motor;
    return true;
  }
  wantMotor(def: boolean): boolean { return (this.opts.motor ?? def) && this.ctx.build.allowMotors; }
}

function envelopeCentre(ctx: GenomeContext): Vec2 {
  const e = ctx.build.envelope;
  return toLocal(ctx.build.spawn, { x: (e.min.x + e.max.x) / 2, y: (e.min.y + e.max.y) / 2 });
}

const round = (d: Draft) => d.firstPart('wheel', 'gear', 'weight', 'cam');

function roundDims(kind: PartKind, r: number): Record<string, number> {
  const rr = clamp(r, MIN_DIM, MAX_RADIUS);
  if (kind === 'gear') return { radius: rr, teeth: clamp(Math.round(rr * 80), MIN_TEETH, MAX_TEETH) };
  if (kind === 'cam') return { baseRadius: rr, lobeRadius: Math.max(MIN_DIM, rr * 0.5), eccentricity: rr * 0.5 };
  return { radius: rr };
}

// ───────────────────────── builders ─────────────────────────

const wheelAxle: ModuleBuilder = (g, ctx, rng, opts) => {
  const d = new Draft(g, ctx as GenomeContextExt, rng, 'wheelAxle', opts);
  const wk = round(d);
  if (!wk || !d.canJoint('revolute', opts?.host)) return null;
  const base = d.base();
  if (!base) return null;
  const r = d.param('radius', d.s * 0.2, d.s * 0.5);
  const w = d.addPart(wk, d.at, d.rng.range(-Math.PI, Math.PI), roundDims(wk, r), 1);
  const j = d.joint('revolute', base, { part: w.id }, d.at);
  if (d.wantMotor(true)) d.motorize(j, 'velocity', d.rng.bool(0.6) ? 'constant' : undefined);
  return d.res;
};

const lever: ModuleBuilder = (g, ctx, rng, opts) => {
  const d = new Draft(g, ctx as GenomeContextExt, rng, 'lever', opts);
  if (!d.canPart('beam') || !d.canJoint('revolute', opts?.host)) return null;
  const base = d.base();
  if (!base) return null;
  const len = d.param('length', d.s * 0.6, d.s * 1.3), f = d.param('pivot', 0.15, 0.85);
  const b = d.beam(d.T({ x: -f * len, y: 0 }), d.T({ x: (1 - f) * len, y: 0 }), d.s * d.rng.range(0.05, 0.12), 1);
  const extra: Record<string, unknown> = {};
  if (d.rng.bool(0.5)) extra.limits = [-d.rng.range(0.3, 1.5), d.rng.range(0.3, 1.5)];
  if (d.rng.bool(0.3)) { extra.stiffness = d.rng.range(5, 500); extra.damping = d.rng.range(0, 20); extra.restAngle = 0; }
  const j = d.joint('revolute', base, { part: b.id }, d.at, extra);
  if (d.wantMotor(false)) d.motorize(j, extra.limits ? 'position' : 'velocity');
  return d.res;
};

const crank: ModuleBuilder = (g, ctx, rng, opts) => {
  const d = new Draft(g, ctx as GenomeContextExt, rng, 'crank', opts);
  if (!d.canPart('beam') || !d.canJoint('revolute', opts?.host)) return null;
  const base = d.base();
  if (!base) return null;
  const len = d.param('length', d.s * 0.25, d.s * 0.5);
  const b = d.beam(d.at, d.T({ x: len, y: 0 }), d.s * 0.08, 2);
  const j = d.joint('revolute', base, { part: b.id }, d.at);
  if (d.wantMotor(true)) d.motorize(j, 'velocity', 'constant');
  return d.res;
};

const fourBar: ModuleBuilder = (g, ctx, rng, opts) => {
  const d = new Draft(g, ctx as GenomeContextExt, rng, 'fourBar', opts);
  if (!d.canPart('beam') || !d.canJoint('revolute')) return null;
  const gl = d.param('ground', d.s * 0.6, d.s * 1.0);
  const a = d.param('crank', gl * 0.18, gl * 0.32);
  let sol: { A: Vec2; B: Vec2 } | null = null;
  for (let t = 0; t < 12 && !sol; t++) {
    const b = gl * d.rng.range(0.8, 1.25), c = gl * d.rng.range(0.6, 1.0);
    const th = d.rng.range(0, Math.PI * 2);
    const A = { x: a * Math.cos(th), y: a * Math.sin(th) }, P2 = { x: gl, y: 0 };
    const dd = dist(A, P2);
    if (dd > b + c - 1e-6 || dd < Math.abs(b - c) + 1e-6) continue;
    const x = (dd * dd + b * b - c * c) / (2 * dd), h = Math.sqrt(Math.max(0, b * b - x * x));
    const u = { x: (P2.x - A.x) / dd, y: (P2.y - A.y) / dd };
    sol = { A, B: { x: A.x + u.x * x - u.y * h, y: A.y + u.y * x + u.x * h } };
  }
  if (!sol) return null;
  const O = d.at, P2 = d.T({ x: gl, y: 0 }), A = d.T(sol.A), B = d.T(sol.B);
  const th = d.s * 0.07;
  const frame = d.beam(O, P2, th, 0);
  const crk = d.beam(O, A, th, 1), cpl = d.beam(A, B, th, 2), rck = d.beam(P2, B, th, 3);
  if (!d.attachFrame(frame, O)) return null;
  const j1 = d.joint('revolute', { part: frame.id }, { part: crk.id }, O);
  d.joint('revolute', { part: crk.id }, { part: cpl.id }, A);
  d.joint('revolute', { part: cpl.id }, { part: rck.id }, B);
  d.joint('revolute', { part: rck.id }, { part: frame.id }, P2);
  if (d.wantMotor(true)) d.motorize(j1, 'velocity', 'constant');
  return d.res;
};

const crankSlider: ModuleBuilder = (g, ctx, rng, opts) => {
  const d = new Draft(g, ctx as GenomeContextExt, rng, 'crankSlider', opts);
  const sk = d.firstPart('plate', 'beam', 'polygon');
  if (!d.canPart('beam') || !sk || !d.canJoint('revolute') || !d.canJoint('prismatic')) return null;
  const a = d.param('crank', d.s * 0.12, d.s * 0.25), b = d.param('rod', a * 2, a * 3);
  const th = d.rng.range(0, Math.PI * 2);
  const A = { x: a * Math.cos(th), y: a * Math.sin(th) };
  const x0 = A.x + Math.sqrt(Math.max(0, b * b - A.y * A.y));
  const O = d.at;
  const frame = d.beam(d.T({ x: -d.s * 0.05, y: 0 }), d.T({ x: a + b + d.s * 0.2, y: 0 }), d.s * 0.06, 0);
  const crk = d.beam(O, d.T(A), d.s * 0.06, 3);
  const S = d.T({ x: x0, y: 0 });
  const rod = d.beam(d.T(A), S, d.s * 0.05, 1);
  const sw = d.s * 0.22, sh = d.s * 0.14;
  const slider = sk === 'plate' ? d.addPart('plate', S, d.angle, { width: sw, height: sh }, 2)
    : sk === 'beam' ? d.addPart('beam', S, d.angle, { length: sw, thickness: sh }, 2)
      : d.addPart('polygon', S, d.angle, { vertices: [{ x: -sw / 2, y: -sh / 2 }, { x: sw / 2, y: -sh / 2 }, { x: sw / 2, y: sh / 2 }, { x: -sw / 2, y: sh / 2 }] }, 2);
  if (!d.attachFrame(frame, O)) return null;
  const j1 = d.joint('revolute', { part: frame.id }, { part: crk.id }, O);
  d.joint('revolute', { part: crk.id }, { part: rod.id }, d.T(A));
  d.joint('revolute', { part: rod.id }, { part: slider.id }, S);
  d.joint('prismatic', { part: frame.id }, { part: slider.id }, S, { axis: { x: 1, y: 0 }, limits: [Math.min(0, b - a - x0 - 0.01), Math.max(0, b + a - x0 + 0.01)] });
  if (d.wantMotor(true)) d.motorize(j1, 'velocity', 'constant');
  return d.res;
};

const camFollower: ModuleBuilder = (g, ctx, rng, opts) => {
  const d = new Draft(g, ctx as GenomeContextExt, rng, 'camFollower', opts);
  const fk = d.firstPart('beam', 'plate');
  if (!d.canPart('cam') || !d.canPart('beam') || !fk || !d.canJoint('revolute') || !d.canJoint('prismatic')) return null;
  const rb = d.param('baseRadius', d.s * 0.15, d.s * 0.3);
  const rl = rb * d.rng.range(0.4, 0.8);
  const e = clamp(Math.max(rb * d.rng.range(0.3, 0.8), rb * 1.15 - rl), 0, rb);
  const top = Math.max(rb, e + rl);
  const lf = d.s * d.rng.range(0.4, 0.7), gap = 0.004;
  const up = d.angle + Math.PI / 2;
  const O = d.at;
  const G = d.T({ x: 0, y: top + gap + lf / 2 });
  const frame = d.beam(d.T({ x: 0, y: -Math.min(rb * 0.5, 0.05) }), d.T({ x: 0, y: top + gap + lf + d.s * 0.05 }), d.s * 0.05, 0);
  const cam = d.addPart('cam', O, up, { baseRadius: rb, lobeRadius: rl, eccentricity: e }, 1);
  const fol = fk === 'beam'
    ? d.addPart('beam', G, up, { length: lf, thickness: d.s * 0.06 }, 1)
    : d.addPart('plate', G, up, { width: lf, height: d.s * 0.1 }, 1);
  if (!d.attachFrame(frame, O)) return null;
  const jc = d.joint('revolute', { part: frame.id }, { part: cam.id }, O);
  d.joint('prismatic', { part: frame.id }, { part: fol.id }, G, { axis: { x: 1, y: 0 }, limits: [-(top - rb) - 0.05, d.s * 0.2] });
  if (d.wantMotor(true)) d.motorize(jc, 'velocity', 'constant');
  return d.res;
};

const gearPair: ModuleBuilder = (g, ctx, rng, opts) => {
  const d = new Draft(g, ctx as GenomeContextExt, rng, 'gearPair', opts);
  const gk = d.firstPart('gear', 'wheel');
  if (!gk || !d.canPart('beam') || !d.canJoint('revolute')) return null;
  const r1 = d.param('r1', d.s * 0.12, d.s * 0.3), r2 = d.param('r2', d.s * 0.12, d.s * 0.45);
  const coupled = ctx.build.allowGears && g.gears.length < L.maxGears && Math.max(r1 / r2, r2 / r1) <= L.maxGearRatio;
  const O = d.at, P = d.T({ x: r1 + r2, y: 0 });
  const frame = d.beam(O, P, d.s * 0.06, 0);
  const g1 = d.addPart(gk, O, 0, roundDims(gk, r1), 1);
  const g2 = d.addPart(gk, P, 0, roundDims(gk, r2), coupled ? 2 : 1);
  if (!d.attachFrame(frame, O)) return null;
  const j1 = d.joint('revolute', { part: frame.id }, { part: g1.id }, O);
  const j2 = d.joint('revolute', { part: frame.id }, { part: g2.id }, P);
  if (coupled) {
    const id = freshId(d.rng, 'gc', d.used);
    g.gears.push({ id, jointA: j1.id, jointB: j2.id, ratio: -r1 / r2 });
    d.res.gears.push(id);
  }
  if (d.wantMotor(true)) d.motorize(j1, 'velocity', 'constant');
  return d.res;
};

function telescope(kind: 'springStrut' | 'damper'): ModuleBuilder {
  return (g, ctx, rng, opts) => {
    const d = new Draft(g, ctx as GenomeContextExt, rng, kind, opts);
    const lim = effectiveLimits(ctx);
    if (!d.canPart('beam') || !d.canJoint('spring') || springCount(g) >= lim.maxSprings) return null;
    const pivot = d.canJoint('revolute', opts?.host) ? 'revolute' : d.rigidKind(opts?.host);
    if (!pivot) return null;
    const base = d.base();
    if (!base) return null;
    const l1 = d.s * d.rng.range(0.4, 0.7), l2 = d.s * d.rng.range(0.4, 0.7), ov = Math.min(l1, l2) * 0.35;
    const O = d.at;
    const top = O, uEnd = d.T({ x: 0, y: -l1 }), lTop = d.T({ x: 0, y: -l1 + ov }), foot = d.T({ x: 0, y: -l1 + ov - l2 });
    const upper = d.beam(top, uEnd, d.s * 0.08, 1);
    const lower = d.beam(lTop, foot, d.s * 0.05, 2);
    d.joint(pivot, base, { part: upper.id }, O);
    const M = d.T({ x: 0, y: -l1 + ov / 2 });
    if (d.canJoint('prismatic')) d.joint('prismatic', { part: upper.id }, { part: lower.id }, M, { axis: { x: 1, y: 0 }, limits: [-ov * 0.4, ov * 0.4] });
    const k = kind === 'damper' ? 0 : Math.min(lim.maxSpringStiffness, d.param('stiffness', 300, 20000));
    const c = kind === 'damper' ? d.param('damping', 50, 2000) : d.param('damping', 5, 400);
    d.link('spring', { part: upper.id }, top, { part: lower.id }, foot, { stiffness: k, damping: Math.max(c, k > 0 ? 0 : 1) });
    if (kind === 'springStrut' && (opts?.params?.wheel ?? (d.rng.bool(0.5) ? 1 : 0)) > 0.5) {
      const wk = round(d);
      if (wk && d.canJoint('revolute')) {
        const w = d.addPart(wk, foot, 0, roundDims(wk, d.s * d.rng.range(0.12, 0.25)), 3);
        const jw = d.joint('revolute', { part: lower.id }, { part: w.id }, foot);
        if (d.wantMotor(false)) d.motorize(jw, 'velocity', 'constant');
      }
    }
    return d.res;
  };
}

const counterweightArm: ModuleBuilder = (g, ctx, rng, opts) => {
  const d = new Draft(g, ctx as GenomeContextExt, rng, 'counterweightArm', opts);
  const wk = d.firstPart('weight', 'wheel', 'gear');
  const fix = d.rigidKind();
  if (!d.canPart('beam') || !wk || !fix || !d.canJoint('revolute', opts?.host)) return null;
  const base = d.base();
  if (!base) return null;
  const len = d.param('length', d.s * 0.6, d.s * 1.2), f = d.param('pivot', 0.2, 0.4);
  const E1 = d.T({ x: -f * len, y: 0 }), E2 = d.T({ x: (1 - f) * len, y: 0 });
  const arm = d.beam(E1, E2, d.s * 0.07, 1);
  const w = d.addPart(wk, E1, 0, roundDims(wk, d.s * d.rng.range(0.08, 0.16)), 2);
  if (wk === 'weight') w.density = d.rng.range(2000, 6000);
  const jp = d.joint('revolute', base, { part: arm.id }, d.at, d.rng.bool(0.4) ? { limits: [-d.rng.range(0.5, 2), d.rng.range(0.5, 2)] } : {});
  d.joint(fix, { part: arm.id }, { part: w.id }, E1);
  if (d.wantMotor(false)) d.motorize(jp);
  return d.res;
};

const trussCell: ModuleBuilder = (g, ctx, rng, opts) => {
  const d = new Draft(g, ctx as GenomeContextExt, rng, 'trussCell', opts);
  const k = d.rigidKind();
  if (!d.canPart('beam') || !k) return null;
  const b = d.param('base', d.s * 0.6, d.s * 1.1);
  const V0 = d.at, V1 = d.T({ x: b, y: 0 }), V2 = d.T({ x: b * d.rng.range(0.3, 0.7), y: b * d.rng.range(0.4, 0.9) * (d.rng.bool(0.8) ? 1 : -1) });
  const th = d.s * 0.05;
  const b0 = d.beam(V0, V1, th, 0), b1 = d.beam(V1, V2, th, 0), b2 = d.beam(V2, V0, th, 0);
  if (!d.attachFrame(b0, V0)) return null;
  d.joint(k, { part: b0.id }, { part: b1.id }, V1);
  d.joint(k, { part: b1.id }, { part: b2.id }, V2);
  d.joint(k, { part: b2.id }, { part: b0.id }, V0);
  return d.res;
};

const leg: ModuleBuilder = (g, ctx, rng, opts) => {
  const d = new Draft(g, ctx as GenomeContextExt, rng, 'leg', opts);
  if (!d.canPart('beam') || !d.canJoint('revolute', opts?.host)) return null;
  const base = d.base();
  if (!base) return null;
  const l1 = d.param('thigh', d.s * 0.4, d.s * 0.7), l2 = d.param('shank', d.s * 0.4, d.s * 0.8);
  const a1 = -Math.PI / 2 + d.rng.range(-0.4, 0.4), a2 = a1 + d.rng.range(-0.5, 0.3);
  const O = d.at;
  const K = d.T({ x: l1 * Math.cos(a1), y: l1 * Math.sin(a1) });
  const F = add(K, rot({ x: l2 * Math.cos(a2), y: l2 * Math.sin(a2) }, d.angle));
  const thigh = d.beam(O, K, d.s * 0.07, 1), shank = d.beam(K, F, d.s * 0.06, 2);
  const hip = d.joint('revolute', base, { part: thigh.id }, O, { limits: [-d.rng.range(0.4, 1.2), d.rng.range(0.4, 1.2)] });
  const knee = d.joint('revolute', { part: thigh.id }, { part: shank.id }, K, { limits: [-d.rng.range(0.2, 1.2), d.rng.range(0.2, 1.2)] });
  if (d.wantMotor(true)) {
    const freq = d.rng.range(0.4, 2), ph = d.rng.range(-Math.PI, Math.PI);
    const mode = d.rng.bool(0.6) ? 'position' : 'velocity';
    d.motorize(hip, mode, 'oscillator', ph, freq);
    if (d.rng.bool(0.8)) d.motorize(knee, mode, 'oscillator', ph + d.rng.range(0.5, 2.5), freq);
  }
  return d.res;
};

const sensorController: ModuleBuilder = (g, ctx, rng, opts) => {
  if (!ctx.build.allowSensors || !ctx.build.allowMotors) return null;
  const allowedC = ctx.build.allowedControllers.filter((k) => k === 'neuron' || k === 'threshold');
  if (!allowedC.length) return null;
  const lim = effectiveLimits(ctx);
  if (g.sensors.length >= L.maxSensors || g.controllers.length >= L.maxControllers) return null;
  let d = new Draft(g, ctx as GenomeContextExt, rng, 'sensorController', opts);
  let targets = g.joints.filter((j) => (j.kind === 'revolute' || j.kind === 'prismatic') && (j.motor || motorCount(g) < lim.maxMotors));
  if (!targets.length) {
    const res = lever(g, ctx, rng, { ...opts, motor: false });
    if (!res) return null;
    d = new Draft(g, ctx as GenomeContextExt, rng, 'sensorController', opts);
    d.res.parts.push(...res.parts); d.res.joints.push(...res.joints);
    targets = g.joints.filter((j) => res.joints.includes(j.id) && j.kind === 'revolute');
    if (!targets.length) return null;
  }
  const j = d.rng.pick(targets);
  if (j.kind !== 'revolute' && j.kind !== 'prismatic') return null;
  const parts = g.parts;
  if (!parts.length) return null;
  const sid = freshId(d.rng, 's', d.used);
  const p = d.rng.pick(parts);
  const kinds: SensorGene['kind'][] = ['contact', 'distance', 'jointAngle', 'tilt', 'speed'];
  const sk = d.rng.pick(kinds);
  let s: SensorGene;
  if (sk === 'jointAngle') s = { id: sid, kind: 'jointAngle', joint: d.rng.pick(g.joints).id };
  else if (sk === 'distance') {
    const ap = d.rng.pick(attachmentPoints(p));
    s = { id: sid, kind: 'distance', part: p.id, origin: { x: ap.x, y: ap.y }, direction: d.rng.range(-Math.PI, Math.PI), range: clamp(d.s * d.rng.range(1, 5), 0.1, 50) };
  } else s = { id: sid, kind: sk, part: p.id };
  g.sensors.push(s);
  d.res.sensors.push(sid);
  const cid = freshId(d.rng, 'c', d.used);
  const ck = d.rng.pick(allowedC);
  const c: ControllerGene = ck === 'neuron'
    ? { id: cid, kind: 'neuron', inputs: [{ sensor: sid, weight: d.rng.range(-4, 4) }], bias: d.rng.range(-1, 1), ...(d.rng.bool(0.4) ? { tau: d.rng.range(0.05, 1) } : {}) }
    : { id: cid, kind: 'threshold', sensor: sid, threshold: d.rng.range(0.05, 0.9), hysteresis: d.rng.range(0, 0.2), low: d.rng.range(-1, 0), high: d.rng.range(0, 1) };
  g.controllers.push(c);
  d.res.controllers.push(cid);
  if (j.motor) j.motor = { ...j.motor, controller: cid };
  else {
    j.motor = {
      mode: 'velocity', controller: cid,
      maxTorque: clamp(lim.maxTorque * d.rng.range(0.3, 1), 1e-3, Math.max(1e-3, lim.maxTorque)),
      maxSpeed: clamp(Math.min(lim.maxSpeed, d.rng.range(1, 8)), 1e-3, Math.max(1e-3, lim.maxSpeed)),
    };
  }
  if (!d.res.joints.includes(j.id)) d.res.joints.push(j.id);
  return d.res;
};

export const MODULE_BUILDERS: Record<ModuleKind, ModuleBuilder> = {
  wheelAxle, lever, crank, fourBar, crankSlider, camFollower, gearPair,
  springStrut: telescope('springStrut'), damper: telescope('damper'),
  counterweightArm, trussCell, leg, sensorController,
};

/**
 * Non-mutating convenience: insert a module into a copy of `g`, repair it
 * against the context and stamp lineage ('module:<kind>'). Null if the module
 * cannot be built under the context.
 */
export function buildModule(kind: ModuleKind, g: Genome, ctx: GenomeContext, rng: Rng, opts?: ModuleOptions): { genome: Genome; result: ModuleResult } | null {
  if (!MODULE_KINDS.includes(kind)) return null;
  const draft = cloneGenome(g);
  const res = MODULE_BUILDERS[kind](draft, ctx, rng, opts);
  if (!res) return null;
  stampLineage(draft, rng, g.parts.length ? [g] : [], `module:${kind}`);
  const r = repair(draft, ctx, rng);
  return r ? { genome: r, result: res } : null;
}

/** Modules that can plausibly be built under a context (cheap pre-filter). */
export function availableModules(ctx: GenomeContext): ModuleKind[] {
  const b = ctx.build;
  const P = (k: PartKind) => b.allowedParts.includes(k), J = (k: JointKind) => b.allowedJoints.includes(k);
  const rigid = J('weld') || J('revolute');
  const round2 = P('wheel') || P('gear') || P('weight') || P('cam');
  const out: ModuleKind[] = [];
  if (round2 && J('revolute')) out.push('wheelAxle');
  if (P('beam') && J('revolute')) out.push('lever', 'crank', 'fourBar', 'leg');
  if (P('beam') && J('revolute') && J('prismatic')) out.push('crankSlider');
  if (P('cam') && P('beam') && J('revolute') && J('prismatic')) out.push('camFollower');
  if ((P('gear') || P('wheel')) && P('beam') && J('revolute')) out.push('gearPair');
  if (P('beam') && J('spring') && rigid) out.push('springStrut', 'damper');
  if (P('beam') && (P('weight') || P('wheel') || P('gear')) && J('revolute')) out.push('counterweightArm');
  if (P('beam') && rigid) out.push('trussCell');
  if (b.allowSensors && b.allowMotors && J('revolute') && b.allowedControllers.some((k) => k === 'neuron' || k === 'threshold')) out.push('sensorController');
  return out;
}

