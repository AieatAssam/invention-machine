/**
 * Named mutation operators. Raw operators edit a draft copy and report
 * whether they applied; `applyOperator` wraps them with repair, a no-op
 * check and lineage stamping.
 */
import { GENOME_LIMITS } from '../core';
import type { ControllerGene, Genome, GenomeContext, JointGene, JointKind, PartGene, PartKind, Rng, SensorGene, Vec2 } from '../core';
import { MAX_DIM, MAX_RADIUS, MIN_DIM, MAX_TEETH, MIN_TEETH, attachmentPoints, genomeBounds, partArea, partMass, partSize, projectOntoPart } from './geometry';
import { MODULE_BUILDERS, Draft } from './modules';
import { clamp, dist, rot, toLocal, toWorld, wrapAngle } from './math';
import {
  convertJoint, ensureConnected, nearestAttachment, regularPolygon, removePartById, repair, similarPartKinds, swapPartKind,
} from './repair';
import { addRandomModule, attachPrimitive, pickJointKind, usableMounts } from './random';
import { MOUNT_OPERATORS, ROLLING_CONTACT_GAP, mountComponents } from './mountOps'; // mount-operator registration hook
import {
  type GenomeContextExt, allIds, cloneGenome, contentKey, effectiveLimits, freshId, isCoincident, isMountRef, isPartRef,
  motorCount, mountMap, partComponents, partMap, stampLineage,
} from './util';

const L = GENOME_LIMITS;
type RawOp = (g: Genome, ctx: GenomeContextExt, rng: Rng, s: number) => boolean;

const sigma = (s: number, base: number) => base * (0.25 + s);
const factor = (rng: Rng, sd: number) => Math.exp(rng.gauss(0, sd));

function scaleAnchorsOn(g: Genome, partId: string, sx: number, sy: number): void {
  for (const j of g.joints) {
    if (isPartRef(j.a) && j.a.part === partId) j.anchorA = { x: j.anchorA.x * sx, y: j.anchorA.y * sy };
    if (isPartRef(j.b) && j.b.part === partId) j.anchorB = { x: j.anchorB.x * sx, y: j.anchorB.y * sy };
  }
  for (const s of g.sensors) if (s.kind === 'distance' && s.part === partId) s.origin = { x: s.origin.x * sx, y: s.origin.y * sy };
}

type Round = Extract<PartGene, { kind: 'wheel' | 'weight' | 'gear' }>;
const isRound = (p: PartGene): p is Round => p.kind === 'wheel' || p.kind === 'weight' || p.kind === 'gear';

function setRadius(g: Genome, p: Round, r: number): void {
  scaleAnchorsOn(g, p.id, r / p.radius, r / p.radius);
  if (p.kind === 'gear') p.teeth = clamp(Math.round(p.teeth * r / p.radius), MIN_TEETH, MAX_TEETH);
  p.radius = r;
}

/** A round part on the same layer whose rim touches p's (rolling contact), not jointed directly to p. */
function rollingPartner(g: Genome, p: Round): Round | undefined {
  const joined = new Set<string>();
  for (const j of g.joints) {
    if (isPartRef(j.a) && isPartRef(j.b)) {
      if (j.a.part === p.id) joined.add(j.b.part);
      if (j.b.part === p.id) joined.add(j.a.part);
    }
  }
  let best: Round | undefined, bd = Infinity;
  for (const q of g.parts) {
    if (q === p || !isRound(q) || q.layer !== p.layer || joined.has(q.id)) continue;
    const gap = Math.abs(Math.hypot(q.x - p.x, q.y - p.y) - (p.radius + q.radius));
    if (gap <= ROLLING_CONTACT_GAP + 0.01 && gap < bd) { bd = gap; best = q; }
  }
  return best;
}

const motorJoints = (g: Genome) => g.joints.filter((j): j is Extract<JointGene, { kind: 'revolute' | 'prismatic' }> => (j.kind === 'revolute' || j.kind === 'prismatic'));

// ───────────────────────── parameter-level ─────────────────────────

const perturbDimensions: RawOp = (g, _ctx, rng, s) => {
  if (!g.parts.length) return false;
  const n = 1 + (rng.bool(s) ? rng.int(0, 2) : 0);
  for (let i = 0; i < n; i++) {
    const p = rng.pick(g.parts);
    const f = factor(rng, sigma(s, 0.25));
    switch (p.kind) {
      case 'beam':
        if (rng.bool(0.7)) { const nl = clamp(p.length * f, MIN_DIM, MAX_DIM); scaleAnchorsOn(g, p.id, nl / p.length, 1); p.length = nl; }
        else { const nt = clamp(p.thickness * f, MIN_DIM, MAX_DIM); scaleAnchorsOn(g, p.id, 1, nt / p.thickness); p.thickness = nt; }
        break;
      case 'plate':
        if (rng.bool()) { const nw = clamp(p.width * f, MIN_DIM, MAX_DIM); scaleAnchorsOn(g, p.id, nw / p.width, 1); p.width = nw; }
        else { const nh = clamp(p.height * f, MIN_DIM, MAX_DIM); scaleAnchorsOn(g, p.id, 1, nh / p.height); p.height = nh; }
        break;
      case 'wheel': case 'weight': case 'gear': {
        const nr = clamp(p.radius * f, MIN_DIM, MAX_RADIUS);
        // a rolling partner (friction wheel / meshing gear) usually changes by the opposite amount, so the pair stays
        // in contact and only the ratio changes
        const partner = rng.bool(0.7) ? rollingPartner(g, p) : undefined;
        if (partner) {
          const pr = partner.radius - (nr - p.radius);
          if (pr < MIN_DIM || pr > MAX_RADIUS) break;
          setRadius(g, partner, pr);
        }
        setRadius(g, p, nr);
        break;
      }
      case 'cam': {
        const which = rng.int(0, 2);
        if (which === 0) { const nb = clamp(p.baseRadius * f, MIN_DIM, MAX_RADIUS); scaleAnchorsOn(g, p.id, nb / p.baseRadius, nb / p.baseRadius); p.lobeRadius *= nb / p.baseRadius; p.eccentricity *= nb / p.baseRadius; p.baseRadius = nb; }
        else if (which === 1) p.lobeRadius = clamp(p.lobeRadius * f, MIN_DIM, p.baseRadius);
        else p.eccentricity = clamp(p.eccentricity * f, 0, p.baseRadius);
        break;
      }
      case 'polygon': {
        const sz = partSize(p);
        if (rng.bool(0.5)) p.vertices = p.vertices.map((v) => ({ x: v.x + rng.gauss(0, sigma(s, 0.08) * sz), y: v.y + rng.gauss(0, sigma(s, 0.08) * sz) }));
        else { p.vertices = p.vertices.map((v) => ({ x: v.x * f, y: v.y * f })); scaleAnchorsOn(g, p.id, f, f); }
        break;
      }
    }
  }
  return true;
};

const perturbPose: RawOp = (g, ctx, rng, s) => {
  if (!g.parts.length) return false;
  const hasMount = g.joints.some((j) => isMountRef(j.a) || isMountRef(j.b));
  if (!hasMount && rng.bool(0.15)) {
    const bb = genomeBounds(g);
    const c = { x: (bb.min.x + bb.max.x) / 2, y: (bb.min.y + bb.max.y) / 2 };
    const da = rng.gauss(0, sigma(s, 0.3));
    for (const p of g.parts) { const r = rot({ x: p.x - c.x, y: p.y - c.y }, da); p.x = c.x + r.x; p.y = c.y + r.y; p.angle = wrapAngle(p.angle + da); }
    return true;
  }
  const p = rng.pick(g.parts);
  const anchors: Vec2[] = [];
  for (const j of g.joints) {
    if (isPartRef(j.a) && j.a.part === p.id) anchors.push(j.anchorA);
    if (isPartRef(j.b) && j.b.part === p.id) anchors.push(j.anchorB);
  }
  if (anchors.length && rng.bool(0.8)) {
    const a = rng.pick(anchors);
    const w = toWorld(p, a);
    p.angle = wrapAngle(p.angle + rng.gauss(0, sigma(s, 0.5)));
    const r = rot(a, p.angle);
    p.x = w.x - r.x; p.y = w.y - r.y;
  } else {
    const sz = Math.max(0.05, partSize(p));
    p.x += rng.gauss(0, sigma(s, 0.15) * sz); p.y += rng.gauss(0, sigma(s, 0.15) * sz);
    p.angle = wrapAngle(p.angle + rng.gauss(0, sigma(s, 0.3)));
  }
  void ctx;
  return true;
};

const perturbDensity: RawOp = (g, _ctx, rng, s) => {
  if (!g.parts.length) return false;
  const mode = rng.int(0, 2);
  if (mode === 0 || g.parts.length < 2) { const p = rng.pick(g.parts); p.density = clamp(p.density * factor(rng, sigma(s, 0.5)), L.minDensity, L.maxDensity); }
  else if (mode === 1) { const a = rng.pick(g.parts), b = rng.pick(g.parts); if (a === b) return false; [a.density, b.density] = [b.density, a.density]; }
  else { const f = factor(rng, sigma(s, 0.3)); for (const p of g.parts) p.density = clamp(p.density * f, L.minDensity, L.maxDensity); }
  return true;
};

const perturbMaterial: RawOp = (g, _ctx, rng, s) => {
  if (!g.parts.length) return false;
  const p = rng.pick(g.parts);
  if (rng.bool(0.6)) p.friction = clamp(p.friction + rng.gauss(0, sigma(s, 0.3)), 0, L.maxFriction);
  else p.restitution = clamp(p.restitution + rng.gauss(0, sigma(s, 0.15)), 0, L.maxRestitution);
  return true;
};

const perturbJoint: RawOp = (g, ctx, rng, s) => {
  if (!g.joints.length) return false;
  const j = rng.pick(g.joints);
  const pm = partMap(g);
  const slide = () => {
    const sides = (['a', 'b'] as const).filter((k) => isPartRef(j[k]));
    if (!sides.length) return false;
    const side = rng.pick(sides);
    const p = pm.get((j[side] as { part: string }).part);
    if (!p) return false;
    const key = side === 'a' ? 'anchorA' : 'anchorB';
    const cur = j[key];
    const sz = partSize(p);
    const next = p.kind === 'beam'
      ? { x: clamp(cur.x + rng.gauss(0, sigma(s, 0.2) * p.length), -p.length / 2, p.length / 2), y: cur.y }
      : projectOntoPart(p, { x: cur.x + rng.gauss(0, sigma(s, 0.15) * sz), y: cur.y + rng.gauss(0, sigma(s, 0.15) * sz) });
    j[key] = next;
    return true;
  };
  if (rng.bool(0.45)) return slide();
  switch (j.kind) {
    case 'revolute': {
      const r = rng.int(0, 2);
      if (r === 0) {
        if (!j.limits || rng.bool(0.15)) j.limits = j.limits ? null : [-rng.range(0.2, Math.PI), rng.range(0.2, Math.PI)];
        else j.limits = [clamp(j.limits[0] + rng.gauss(0, sigma(s, 0.3)), -Math.PI, 0), clamp(j.limits[1] + rng.gauss(0, sigma(s, 0.3)), 0, Math.PI)];
      } else if (r === 1) {
        j.stiffness = clamp((j.stiffness ?? rng.range(1, 100)) * factor(rng, sigma(s, 0.6)), 0, L.maxSpringStiffness);
        j.damping = clamp((j.damping ?? rng.range(0.1, 10)) * factor(rng, sigma(s, 0.6)), 0, L.maxSpringDamping);
      } else j.restAngle = clamp((j.restAngle ?? 0) + rng.gauss(0, sigma(s, 0.4)), -Math.PI, Math.PI);
      return true;
    }
    case 'prismatic':
      if (rng.bool()) j.axis = rot(j.axis, rng.gauss(0, sigma(s, 0.4)));
      else j.limits = [clamp(j.limits[0] * factor(rng, sigma(s, 0.4)), -MAX_DIM, 0), clamp(j.limits[1] * factor(rng, sigma(s, 0.4)), 0, MAX_DIM)];
      return true;
    case 'spring': {
      const lim = effectiveLimits(ctx);
      const r = rng.int(0, 2);
      if (r === 0) j.stiffness = clamp((j.stiffness || 50) * factor(rng, sigma(s, 0.6)), 0, lim.maxSpringStiffness);
      else if (r === 1) j.damping = clamp((j.damping || 1) * factor(rng, sigma(s, 0.6)), 0, L.maxSpringDamping);
      else if (lim.allowPreload) j.restLength = clamp(j.restLength * factor(rng, sigma(s, 0.3)), 0, 2 * MAX_DIM);
      else return slide();
      return true;
    }
    case 'distance':
      if (rng.bool(0.3)) { j.rope = !j.rope; return true; }
      return slide();
    case 'weld': return slide();
  }
};

const perturbMotor: RawOp = (g, ctx, rng, s) => {
  const ms = motorJoints(g).filter((j) => j.motor);
  if (!ms.length) return false;
  const j = rng.pick(ms);
  const m = { ...j.motor! };
  const lim = effectiveLimits(ctx);
  const r = rng.next();
  if (r < 0.4) m.maxTorque = clamp(m.maxTorque * factor(rng, sigma(s, 0.4)), 1e-3, Math.max(1e-3, lim.maxTorque));
  else if (r < 0.8) m.maxSpeed = clamp(m.maxSpeed * factor(rng, sigma(s, 0.4)), 1e-3, Math.max(1e-3, lim.maxSpeed));
  else if (r < 0.9) m.mode = m.mode === 'velocity' ? 'position' : 'velocity';
  else {
    const others = g.controllers.filter((c) => c.id !== m.controller);
    if (!others.length) return false;
    m.controller = rng.pick(others).id;
  }
  j.motor = m;
  return true;
};

const perturbController: RawOp = (g, _ctx, rng, s) => {
  if (!g.controllers.length) return false;
  const i = rng.int(0, g.controllers.length - 1);
  const c = g.controllers[i];
  const sd = sigma(s, 0.25);
  let n: ControllerGene;
  switch (c.kind) {
    case 'constant': n = { ...c, value: rng.bool(0.1) ? -c.value : clamp(c.value + rng.gauss(0, sd), -1, 1) }; break;
    case 'oscillator': {
      const r = rng.int(0, 4);
      n = { ...c };
      if (r === 0) n.frequency = clamp(c.frequency * factor(rng, sd * 1.5), 0.01, L.maxFrequency);
      else if (r === 1) n.phase = wrapAngle(c.phase + rng.gauss(0, sd * 4));
      else if (r === 2) n.amplitude = clamp(c.amplitude + rng.gauss(0, sd), 0, 1);
      else if (r === 3) n.offset = clamp(c.offset + rng.gauss(0, sd), -1, 1);
      else n.waveform = rng.pick(['sine', 'square', 'triangle'] as const);
      break;
    }
    case 'neuron':
      n = { ...c, inputs: c.inputs.map((x) => ({ ...x, weight: clamp(x.weight + rng.gauss(0, sd * 4), -5, 5) })), bias: clamp(c.bias + rng.gauss(0, sd * 2), -5, 5) };
      if (rng.bool(0.2)) n.tau = clamp((c.tau ?? 0.2) * factor(rng, sd * 2), 0, 10);
      break;
    case 'threshold':
      n = { ...c, threshold: clamp(c.threshold + rng.gauss(0, sd), -1, 1), hysteresis: clamp(c.hysteresis + rng.gauss(0, sd * 0.3), 0, 1),
        low: clamp(c.low + rng.gauss(0, sd), -1, 1), high: clamp(c.high + rng.gauss(0, sd), -1, 1) };
      break;
    case 'sequence': {
      const steps = c.steps.map((st) => ({ ...st }));
      const r = rng.next();
      if (r < 0.15 && steps.length < L.maxSequenceSteps) steps.splice(rng.int(0, steps.length), 0, { duration: rng.range(0.1, 1), value: rng.range(-1, 1) });
      else if (r < 0.3 && steps.length > 1) steps.splice(rng.int(0, steps.length - 1), 1);
      else { const st = rng.pick(steps); st.value = clamp(st.value + rng.gauss(0, sd * 2), -1, 1); st.duration = clamp(st.duration * factor(rng, sd), 0.02, 30); }
      n = { ...c, steps };
      break;
    }
  }
  g.controllers[i] = n;
  return true;
};

const perturbSensor: RawOp = (g, _ctx, rng, s) => {
  if (!g.sensors.length) return false;
  const i = rng.int(0, g.sensors.length - 1);
  const se = g.sensors[i];
  const pm = partMap(g);
  if (se.kind === 'distance' && rng.bool(0.7)) {
    const r = rng.int(0, 2);
    if (r === 0) se.direction = wrapAngle(se.direction + rng.gauss(0, sigma(s, 0.6)));
    else if (r === 1) se.range = clamp(se.range * factor(rng, sigma(s, 0.4)), 0.05, 50);
    else { const p = pm.get(se.part); if (!p) return false; const ap = rng.pick(attachmentPoints(p)); se.origin = { x: ap.x, y: ap.y }; }
    return true;
  }
  if (se.kind === 'jointAngle') {
    if (g.joints.length < 2) return false;
    g.sensors[i] = { ...se, joint: rng.pick(g.joints).id };
    return true;
  }
  const p = rng.pick(g.parts);
  const kinds = ['contact', 'tilt', 'speed', 'distance'] as const;
  const k = rng.bool(0.5) ? se.kind : rng.pick(kinds);
  const n: SensorGene = k === 'distance'
    ? { id: se.id, kind: 'distance', part: p.id, origin: { x: 0, y: 0 }, direction: rng.range(-Math.PI, Math.PI), range: rng.range(0.3, 4) }
    : { id: se.id, kind: k, part: p.id };
  g.sensors[i] = n;
  return true;
};

const perturbGearRatio: RawOp = (g, _ctx, rng, s) => {
  if (!g.gears.length) return false;
  const c = rng.pick(g.gears);
  let r = c.ratio * factor(rng, sigma(s, 0.3));
  if (rng.bool(0.1)) r = -r;
  const m = clamp(Math.abs(r), 1 / L.maxGearRatio, L.maxGearRatio);
  c.ratio = r < 0 ? -m : m;
  return true;
};

// ───────────────────────── topology-level ─────────────────────────

const addPart: RawOp = (g, ctx, rng) => {
  if (!g.parts.length || g.parts.length >= effectiveLimits(ctx).maxParts) return false;
  const d = new Draft(g, ctx, rng, 'lever');
  const host = rng.pick(g.parts);
  return !!attachPrimitive(d, { part: host.id }, toWorld(host, rng.pick(attachmentPoints(host))));
};

const addModule: RawOp = (g, ctx, rng) => {
  if (!g.parts.length || g.parts.length >= effectiveLimits(ctx).maxParts) return false;
  return addRandomModule(g, ctx, rng);
};

function reconnect(g: Genome, ctx: GenomeContextExt, rng: Rng): void {
  ensureConnected(g, ctx, rng, 1);
}

const removePart: RawOp = (g, ctx, rng) => {
  if (g.parts.length < 2) return false;
  const deg = new Map<string, number>();
  for (const j of g.joints) for (const r of [j.a, j.b]) if (isPartRef(r)) deg.set(r.part, (deg.get(r.part) ?? 0) + 1);
  const leaves = g.parts.filter((p) => (deg.get(p.id) ?? 0) <= 1);
  const p = leaves.length && rng.bool(0.6) ? rng.pick(leaves) : rng.pick(g.parts);
  removePartById(g, p.id);
  reconnect(g, ctx, rng);
  return true;
};

const splitBeam: RawOp = (g, ctx, rng) => {
  const beams = g.parts.filter((p): p is Extract<PartGene, { kind: 'beam' }> => p.kind === 'beam' && p.length >= 4 * MIN_DIM);
  if (!beams.length || g.parts.length >= effectiveLimits(ctx).maxParts) return false;
  const jk = (['revolute', 'weld', 'prismatic'] as JointKind[]).filter((k) => ctx.build.allowedJoints.includes(k));
  const kind: JointKind | null = jk.length ? (jk.includes('revolute') && rng.bool(0.7) ? 'revolute' : rng.pick(jk)) : pickJointKind(ctx, rng, g);
  if (!kind) return false;
  const b = rng.pick(beams);
  const used = allIds(g);
  const q = b.length / 4;
  const A = { ...b, length: b.length / 2, x: 0, y: 0 };
  const cA = toWorld(b, { x: -q, y: 0 }), cB = toWorld(b, { x: q, y: 0 });
  A.x = cA.x; A.y = cA.y;
  const B = { ...b, id: freshId(rng, 'p', used), length: b.length / 2, x: cB.x, y: cB.y };
  g.parts[g.parts.indexOf(b)] = A;
  g.parts.push(B);
  for (const j of g.joints) {
    for (const [side, key] of [['a', 'anchorA'], ['b', 'anchorB']] as const) {
      const r = j[side];
      if (!isPartRef(r) || r.part !== b.id) continue;
      const an = j[key];
      if (an.x < 0) j[key] = { x: an.x + q, y: an.y };
      else { j[side] = { part: B.id }; j[key] = { x: an.x - q, y: an.y }; }
    }
  }
  for (const s of g.sensors) {
    if (s.kind === 'distance' && s.part === b.id) {
      if (s.origin.x < 0) s.origin = { x: s.origin.x + q, y: s.origin.y };
      else { s.part = B.id; s.origin = { x: s.origin.x - q, y: s.origin.y }; }
    }
  }
  // drop joints that now join A to itself (cannot happen) or duplicate ends; hinge between halves
  const base = { id: freshId(rng, 'j', used), a: { part: A.id }, b: { part: B.id }, anchorA: { x: q, y: 0 }, anchorB: { x: -q, y: 0 } };
  const draftJ = convertJoint({ ...base, kind: 'weld' }, kind, ctx);
  if (draftJ.kind === 'prismatic') draftJ.limits = [-q * 0.5, q * 0.5];
  if (draftJ.kind === 'revolute' && rng.bool(0.5)) draftJ.limits = [-rng.range(0.2, 1.5), rng.range(0.2, 1.5)];
  g.joints.push(draftJ);
  if ((draftJ.kind === 'revolute' || draftJ.kind === 'prismatic') && rng.bool(0.3)) new Draft(g, ctx, rng, 'lever').motorize(draftJ);
  return true;
};

const addJoint: RawOp = (g, ctx, rng) => {
  if (g.parts.length < 2 || g.joints.length >= effectiveLimits(ctx).maxJoints) return false;
  // Only join parts that are not already directly joined: a second joint between
  // the same two parts is a redundant constraint (wasted solver effort, inflated
  // loop counts), not a new closed kinematic loop.
  const joined = new Set<string>();
  for (const j of g.joints) {
    if (isPartRef(j.a) && isPartRef(j.b)) { joined.add(`${j.a.part}|${j.b.part}`); joined.add(`${j.b.part}|${j.a.part}`); }
  }
  let best: { p: PartGene; q: PartGene; ap: Vec2; W: Vec2; d: number } | null = null;
  for (let t = 0; t < 8; t++) {
    const p = rng.pick(g.parts), q = rng.pick(g.parts);
    if (p === q || joined.has(`${p.id}|${q.id}`)) continue;
    const ap = rng.pick(attachmentPoints(p));
    const W = toWorld(p, ap);
    const qq = projectOntoPart(q, toLocal(q, W));
    const d = dist(toWorld(q, qq), W);
    if (!best || d < best.d) best = { p, q, ap: { x: ap.x, y: ap.y }, W, d };
  }
  if (!best) return false;
  const used = allIds(g);
  const id = freshId(rng, 'j', used);
  const { p, q, ap, W } = best;
  const ok = (k: JointKind) => ctx.build.allowedJoints.includes(k);
  if (best.d < 1e-6) {
    const kinds = (['revolute', 'weld', 'prismatic'] as JointKind[]).filter(ok);
    if (kinds.length) {
      const j = convertJoint({ id, kind: 'weld', a: { part: p.id }, b: { part: q.id }, anchorA: ap, anchorB: toLocal(q, W) }, rng.pick(kinds), ctx);
      g.joints.push(j);
      return true;
    }
  }
  const links = (['spring', 'distance'] as JointKind[]).filter(ok);
  if (links.length) {
    const bq = rng.pick(attachmentPoints(q));
    const j = convertJoint({ id, kind: 'weld', a: { part: p.id }, b: { part: q.id }, anchorA: ap, anchorB: { x: bq.x, y: bq.y } }, rng.pick(links), ctx);
    if (j.kind === 'spring') { j.stiffness = Math.min(effectiveLimits(ctx).maxSpringStiffness, Math.exp(rng.range(Math.log(100), Math.log(30000)))); j.damping = rng.range(1, 200); }
    g.joints.push(j);
    return true;
  }
  const kinds = (['revolute', 'weld'] as JointKind[]).filter(ok);
  if (!kinds.length) return false;
  g.joints.push(convertJoint({ id, kind: 'weld', a: { part: p.id }, b: { part: q.id }, anchorA: ap, anchorB: projectOntoPart(q, toLocal(q, W)) }, rng.pick(kinds), ctx));
  return true;
};

const removeJoint: RawOp = (g, ctx, rng) => {
  if (!g.joints.length) return false;
  const mounts = mountMap(ctx);
  const base = partComponents(g, mounts).length;
  const nonBridge = g.joints.filter((j) => partComponents(g, mounts, g.joints.filter((x) => x !== j)).length === base);
  const j = nonBridge.length && rng.bool(0.8) ? rng.pick(nonBridge) : rng.pick(g.joints);
  g.joints = g.joints.filter((x) => x !== j);
  if (rng.bool(0.5)) reconnect(g, ctx, rng);
  return true;
};

const changeJointKind: RawOp = (g, ctx, rng) => {
  if (!g.joints.length) return false;
  const i = rng.int(0, g.joints.length - 1);
  const j = g.joints[i];
  const m = isMountRef(j.a) ? mountMap(ctx).get(j.a.mount) : isMountRef(j.b) ? mountMap(ctx).get(j.b.mount) : undefined;
  const kinds = (['weld', 'revolute', 'prismatic', 'spring', 'distance'] as JointKind[])
    .filter((k) => k !== j.kind && ctx.build.allowedJoints.includes(k) && (!m?.allowedJoints || m.allowedJoints.includes(k)));
  if (!kinds.length) return false;
  const k = rng.pick(kinds);
  const n = convertJoint(j, k, ctx);
  const pm = partMap(g);
  if ((k === 'spring' || k === 'distance') && isPartRef(n.b) && isCoincident(j.kind)) {
    const pb = pm.get(n.b.part);
    if (pb) { const ap = rng.pick(attachmentPoints(pb)); n.anchorB = { x: ap.x, y: ap.y }; }
  }
  if (n.kind === 'spring') { n.stiffness = Math.min(effectiveLimits(ctx).maxSpringStiffness, Math.exp(rng.range(Math.log(100), Math.log(30000)))); n.damping = rng.range(1, 300); }
  if (n.kind === 'prismatic') { const a = rng.range(-Math.PI, Math.PI); n.axis = { x: Math.cos(a), y: Math.sin(a) }; n.limits = [-rng.range(0.02, 0.4), rng.range(0.02, 0.4)]; }
  if (n.kind === 'revolute' && rng.bool(0.4)) n.limits = [-rng.range(0.2, Math.PI), rng.range(0.2, Math.PI)];
  g.joints[i] = n;
  return true;
};

const toggleMotor: RawOp = (g, ctx, rng) => {
  const js = motorJoints(g);
  if (!js.length) return false;
  const j = rng.pick(js);
  if (j.motor) { j.motor = null; return true; }
  if (motorCount(g) >= effectiveLimits(ctx).maxMotors) return false;
  return new Draft(g, ctx, rng, 'lever').motorize(j, rng.bool(0.3) ? 'position' : 'velocity');
};

const rewireJoint: RawOp = (g, ctx, rng) => {
  if (!g.joints.length) return false;
  const j = rng.pick(g.joints);
  const sides = (['a', 'b'] as const).filter((k) => isPartRef(j[k]));
  if (!sides.length) return false;
  const side = rng.pick(sides);
  const otherRef = j[side === 'a' ? 'b' : 'a'];
  const key = side === 'a' ? 'anchorA' : 'anchorB';
  const mounts = usableMounts(g, ctx).filter(({ m }) => isPartRef(otherRef) && (!m.allowedJoints || m.allowedJoints.includes(j.kind)));
  if (mounts.length && rng.bool(0.25)) {
    const { m } = rng.pick(mounts);
    j[side] = { mount: m.id };
    j[key] = { x: 0, y: 0 };
    return true;
  }
  // parts already joined directly to the other end would make this joint redundant (parallel)
  const neighbours = new Set<string>();
  if (isPartRef(otherRef)) {
    for (const x of g.joints) {
      if (x === j || !isPartRef(x.a) || !isPartRef(x.b)) continue;
      if (x.a.part === otherRef.part) neighbours.add(x.b.part);
      if (x.b.part === otherRef.part) neighbours.add(x.a.part);
    }
  }
  const cands = g.parts.filter((p) => !(isPartRef(otherRef) && otherRef.part === p.id) && !(isPartRef(j[side]) && (j[side] as { part: string }).part === p.id) && !neighbours.has(p.id));
  if (!cands.length) return false;
  const p = rng.pick(cands);
  const ap = rng.pick(attachmentPoints(p));
  j[side] = { part: p.id };
  j[key] = { x: ap.x, y: ap.y };
  return true;
};

// mirroring ------------------------------------------------------------------

/** Mirror a part about the vertical line x = cx (build frame). */
function mirrorPart(p: PartGene, cx: number, id: string): PartGene {
  const n = { ...p, id, x: 2 * cx - p.x, angle: wrapAngle(Math.PI - p.angle) } as PartGene;
  if (n.kind === 'polygon') n.vertices = p.kind === 'polygon' ? p.vertices.map((v) => ({ x: v.x, y: -v.y })).reverse() : n.vertices;
  return n;
}

/**
 * Copy (or transform in place) a set of parts mirrored about x = cx, with the
 * joints among them and joints to `host` parts outside the set. Returns id map.
 */
function mirrorSet(g: Genome, ctx: GenomeContextExt, rng: Rng, ids: Set<string>, cx: number, copy: boolean, antiphase: boolean): Map<string, string> {
  const used = allIds(g);
  const pm = partMap(g);
  const idMap = new Map<string, string>();
  for (const id of ids) idMap.set(id, copy ? freshId(rng, 'p', used) : id);
  const newParts = new Map<string, PartGene>();
  for (const id of ids) newParts.set(id, mirrorPart(pm.get(id)!, cx, idMap.get(id)!));
  const mirrorW = (w: Vec2) => ({ x: 2 * cx - w.x, y: w.y });
  const lookupNew = (pid: string) => newParts.get(pid) ?? pm.get(pid)!;
  const newJoints: JointGene[] = [];
  const jointMap = new Map<string, string>();
  const ctrlMap = new Map<string, string>();
  for (const j of g.joints) {
    const inA = isPartRef(j.a) && ids.has(j.a.part), inB = isPartRef(j.b) && ids.has(j.b.part);
    if (!inA && !inB) continue;
    if (copy && (isMountRef(j.a) || isMountRef(j.b))) continue;
    const n = cloneGenome({ ...g, parts: [], joints: [j], gears: [], sensors: [], controllers: [] }).joints[0];
    if (copy) n.id = freshId(rng, 'j', used);
    jointMap.set(j.id, n.id);
    const remap = (side: 'a' | 'b', key: 'anchorA' | 'anchorB') => {
      const r = j[side];
      if (!isPartRef(r)) return;
      const old = pm.get(r.part)!;
      const w = mirrorW(toWorld(old, j[key]));
      const np = lookupNew(r.part);
      n[side] = { part: np.id };
      const loc = toLocal(np, w);
      n[key] = ids.has(r.part) ? loc : projectOntoPart(np, loc);
    };
    remap('a', 'anchorA'); remap('b', 'anchorB');
    if (n.kind === 'revolute') {
      if (n.limits) n.limits = [-n.limits[1], -n.limits[0]];
      if (n.restAngle !== undefined) n.restAngle = -n.restAngle;
    }
    if (n.kind === 'prismatic' && j.kind === 'prismatic' && isPartRef(j.a)) {
      const oldA = pm.get(j.a.part)!;
      const wAxis = rot(j.axis, oldA.angle);
      n.axis = rot({ x: -wAxis.x, y: wAxis.y }, -lookupNew(j.a.part).angle);
      if (n.restPosition !== undefined) n.restPosition = clamp(n.restPosition, n.limits[0], n.limits[1]);
    }
    if ((n.kind === 'revolute' || n.kind === 'prismatic') && n.motor && copy && antiphase) {
      const c = g.controllers.find((x) => x.id === n.motor!.controller);
      if (c && c.kind === 'oscillator' && g.controllers.length + ctrlMap.size < L.maxControllers) {
        let nid = ctrlMap.get(c.id);
        if (!nid) { nid = freshId(rng, 'c', used); ctrlMap.set(c.id, nid); }
        n.motor = { ...n.motor, controller: nid };
      }
    }
    newJoints.push(n);
  }
  if (copy) {
    g.parts.push(...newParts.values());
    for (const [old, nid] of ctrlMap) {
      const c = g.controllers.find((x) => x.id === old);
      if (c && c.kind === 'oscillator') g.controllers.push({ ...c, id: nid, phase: wrapAngle(c.phase + Math.PI) });
    }
    g.joints.push(...newJoints);
    for (const gc of [...g.gears]) {
      const a = jointMap.get(gc.jointA), b = jointMap.get(gc.jointB);
      if (a && b && g.gears.length < L.maxGears) g.gears.push({ ...gc, id: freshId(rng, 'gc', used), jointA: a, jointB: b });
    }
  } else {
    g.parts = g.parts.map((p) => newParts.get(p.id) ?? p);
    const byId = new Map(newJoints.map((j) => [j.id, j]));
    g.joints = g.joints.map((j) => byId.get(j.id) ?? j);
    for (const s of g.sensors) {
      if (s.kind === 'distance' && ids.has(s.part)) {
        const old = pm.get(s.part)!;
        const wd = old.angle + s.direction;
        s.origin = { x: s.origin.x, y: -s.origin.y };
        s.direction = wrapAngle(Math.PI - wd - newParts.get(s.part)!.angle);
      }
    }
  }
  void ctx;
  return idMap;
}

const duplicateSubassembly: RawOp = (g, ctx, rng) => {
  const lim = effectiveLimits(ctx);
  if (g.parts.length < 2) return false;
  const mounts = mountMap(ctx);
  const room = lim.maxParts - g.parts.length;
  if (room < 1) return false;
  const cands: { host: string; set: Set<string>; joint: JointGene }[] = [];
  const base = partComponents(g, mounts).length;
  for (const j of g.joints) {
    if (!isPartRef(j.a) || !isPartRef(j.b)) continue;
    const rest = g.joints.filter((x) => x !== j);
    const comps = partComponents(g, mounts, rest);
    if (comps.length === base) continue; // not a bridge
    const ca = comps.find((c) => c.includes((j.a as { part: string }).part))!;
    const cb = comps.find((c) => c.includes((j.b as { part: string }).part))!;
    const [small, host] = ca.length <= cb.length ? [ca, j.b.part] : [cb, j.a.part];
    if (small.length <= room && small.length < g.parts.length) cands.push({ host, set: new Set(small), joint: j });
  }
  if (!cands.length) return false;
  const c = rng.pick(cands);
  if (g.joints.length + c.set.size + 1 > lim.maxJoints) return false;
  const h = partMap(g).get(c.host)!;
  mirrorSet(g, ctx, rng, c.set, h.x, true, rng.bool(0.5));
  return true;
};

const mirror: RawOp = (g, ctx, rng) => {
  if (!g.parts.length) return false;
  const bb = genomeBounds(g);
  mirrorSet(g, ctx, rng, new Set(g.parts.map((p) => p.id)), (bb.min.x + bb.max.x) / 2, false, false);
  return true;
};

const addSensorController: RawOp = (g, ctx, rng) => !!MODULE_BUILDERS.sensorController(g, ctx, rng, {
  at: g.parts.length ? toWorld(g.parts[0], { x: 0, y: 0 }) : undefined,
  ...(g.parts.length ? { host: { part: g.parts[0].id } } : {}),
});

const changeLayer: RawOp = (g, _ctx, rng) => {
  if (!g.parts.length) return false;
  const p = rng.pick(g.parts);
  const opts = [0, 1, 2, 3].filter((l) => l !== p.layer && l < L.maxLayers);
  p.layer = rng.pick(opts);
  return true;
};

const swapKind: RawOp = (g, ctx, rng) => {
  if (!g.parts.length) return false;
  const i = rng.int(0, g.parts.length - 1);
  const p = g.parts[i];
  const allowed = ctx.build.allowedParts.filter((k) => k !== p.kind);
  if (!allowed.length) return false;
  const sim = similarPartKinds(p.kind).filter((k) => allowed.includes(k));
  const k: PartKind = sim.length && rng.bool(0.7) ? sim[0 + rng.int(0, Math.min(1, sim.length - 1))] : rng.pick(allowed);
  g.parts[i] = swapPartKind(p, k);
  if (g.parts[i].kind === 'polygon' && rng.bool(0.3)) {
    const q = g.parts[i] as Extract<PartGene, { kind: 'polygon' }>;
    q.vertices = regularPolygon(rng.int(3, 8), Math.sqrt(partArea(p) / Math.PI) * 1.1);
  }
  return true;
};

// ───────────────────────── mass-reducing (directed) ─────────────────────────
//
// perturbDimensions / perturbDensity are symmetric random walks and removePart
// picks parts blindly (and re-joins whatever falls off), so a working structure
// that is too heavy (gap-bridge's 30 kg target) has no directed way to shed
// mass. These operators only ever make the machine lighter; adaptive operator
// selection decides how often that pays.

/** Pick a part with probability ∝ its mass (heavy members are the ones worth slimming / removing). */
function pickByMass(rng: Rng, parts: PartGene[]): PartGene | undefined {
  if (!parts.length) return undefined;
  const w = parts.map((p) => Math.max(1e-9, partMass(p)));
  let t = rng.next() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < parts.length; i++) { t -= w[i]; if (t <= 0) return parts[i]; }
  return parts[parts.length - 1];
}

/** Part-local anchor points of everything attached to part `id` (joint anchors, distance-sensor origins). */
function anchorsOn(g: Genome, id: string): Vec2[] {
  const out: Vec2[] = [];
  for (const j of g.joints) {
    if (isPartRef(j.a) && j.a.part === id) out.push(j.anchorA);
    if (isPartRef(j.b) && j.b.part === id) out.push(j.anchorB);
  }
  for (const s of g.sensors) if (s.kind === 'distance' && s.part === id) out.push(s.origin);
  return out;
}

/** Shift every anchor on part `id` by −d (part-local), after the part's local origin moved by +d. */
function shiftAnchorsOn(g: Genome, id: string, d: Vec2): void {
  const f = (v: Vec2) => ({ x: v.x - d.x, y: v.y - d.y });
  for (const j of g.joints) {
    if (isPartRef(j.a) && j.a.part === id) j.anchorA = f(j.anchorA);
    if (isPartRef(j.b) && j.b.part === id) j.anchorB = f(j.anchorB);
  }
  for (const s of g.sensors) if (s.kind === 'distance' && s.part === id) s.origin = f(s.origin);
}

/**
 * Trim a beam / plate to the extent its attachments need (plus a small margin), keeping every anchor's world
 * position: the overhang beyond the outermost joints carries nothing. Returns false when there is nothing to trim.
 */
function trimToAnchors(g: Genome, p: PartGene, rng: Rng, s: number): boolean {
  if (p.kind !== 'beam' && p.kind !== 'plate') return false;
  const an = anchorsOn(g, p.id);
  if (!an.length) return false;
  const horiz = p.kind === 'beam' || rng.bool(0.5);
  const half = p.kind === 'beam' ? p.length / 2 : horiz ? p.width / 2 : p.height / 2;
  const cross = p.kind === 'beam' ? p.thickness : horiz ? p.height : p.width;
  const margin = Math.max(MIN_DIM, 0.6 * cross);
  const coord = (v: Vec2) => (horiz ? v.x : v.y);
  const lo0 = Math.min(...an.map(coord)), hi0 = Math.max(...an.map(coord));
  // trim a strength-dependent share of each overhang (all of it at full strength)
  const k = clamp(0.5 + s, 0.5, 1);
  const lo = Math.max(-half, -half + k * Math.max(0, (lo0 - margin) - -half));
  const hi = Math.min(half, half - k * Math.max(0, half - (hi0 + margin)));
  const span = hi - lo;
  if (span < MIN_DIM || span > 2 * half - 1e-4) return false;
  const c = (lo + hi) / 2;
  const d = horiz ? { x: c, y: 0 } : { x: 0, y: c };
  const w = rot(d, p.angle);
  p.x += w.x; p.y += w.y;
  if (p.kind === 'beam') p.length = span;
  else if (horiz) p.width = span;
  else p.height = span;
  shiftAnchorsOn(g, p.id, d);
  return true;
}

/**
 * Make one member lighter by changing its geometry, never its function-defining size: thin a beam (thickness) or
 * a plate (its smaller dimension), trim a beam / plate overhang beyond its outermost attachments, shrink a
 * counterweight or polygon. Wheels, gears and cams (whose radius is their function) are made of a lighter
 * material instead. Chosen ∝ mass.
 */
const slimPart: RawOp = (g, ctx, rng, s) => {
  const p = pickByMass(rng, g.parts.filter((q) => partMass(q) > 0));
  if (!p) return false;
  const f = clamp(Math.exp(-Math.abs(rng.gauss(0, sigma(s, 0.35)))), 0.4, 0.97);
  switch (p.kind) {
    case 'beam':
      if (rng.bool(0.4) && trimToAnchors(g, p, rng, s)) return true;
      if (p.thickness <= MIN_DIM * 1.001) return trimToAnchors(g, p, rng, s);
      { const nt = Math.max(MIN_DIM, p.thickness * f); scaleAnchorsOn(g, p.id, 1, nt / p.thickness); p.thickness = nt; }
      return true;
    case 'plate': {
      if (rng.bool(0.4) && trimToAnchors(g, p, rng, s)) return true;
      const thinW = p.width <= p.height ? rng.bool(0.8) : rng.bool(0.2);
      if (thinW) { const nw = Math.max(MIN_DIM, p.width * f); if (nw >= p.width) return false; scaleAnchorsOn(g, p.id, nw / p.width, 1); p.width = nw; }
      else { const nh = Math.max(MIN_DIM, p.height * f); if (nh >= p.height) return false; scaleAnchorsOn(g, p.id, 1, nh / p.height); p.height = nh; }
      return true;
    }
    case 'weight': {
      const nr = Math.max(MIN_DIM, p.radius * Math.sqrt(f));
      if (nr >= p.radius) return false;
      scaleAnchorsOn(g, p.id, nr / p.radius, nr / p.radius);
      p.radius = nr;
      return true;
    }
    case 'polygon': {
      const k = Math.sqrt(f);
      p.vertices = p.vertices.map((v) => ({ x: v.x * k, y: v.y * k }));
      scaleAnchorsOn(g, p.id, k, k);
      return true;
    }
    default:
      return lightenPart(g, ctx, rng, s);
  }
};

/** Lighter material: lower one part's density (chosen ∝ mass), never below the global minimum. */
const lightenPart: RawOp = (g, _ctx, rng, s) => {
  const p = pickByMass(rng, g.parts.filter((q) => q.density > L.minDensity * 1.001));
  if (!p) return false;
  const f = clamp(Math.exp(-Math.abs(rng.gauss(0, sigma(s, 0.4)))), 0.35, 0.95);
  p.density = Math.max(L.minDensity, p.density * f);
  return true;
};

/** For each mount site: the id of the machine assembly (joints, gears, rolling contact) it is attached to. */
function siteAssemblies(g: Genome, ctx: GenomeContext): Map<string, number> {
  const out = new Map<string, number>();
  mountComponents(g, ctx).forEach((c, i) => { for (const s of c.sites) if (!out.has(s)) out.set(s, i); });
  return out;
}

/**
 * Remove one part (chosen ∝ mass) that the machine does not need to stay together: no fragment falls off and every
 * pair of mount sites that one assembly connected (through joints, gear couplings or rolling contact) stays
 * connected. Typical victims: a redundant truss diagonal, a duplicated brace, a dangling member. Unlike
 * `removePart`, nothing has to be re-joined afterwards.
 */
const removeRedundantPart: RawOp = (g, ctx, rng) => {
  if (g.parts.length < 2) return false;
  const mounts = mountMap(ctx);
  const before = partComponents(g, mounts).length;
  const sites = siteAssemblies(g, ctx);
  const siteList = [...sites.keys()];
  const cands: PartGene[] = [];
  for (const p of g.parts) {
    const h = cloneGenome(g);
    removePartById(h, p.id);
    if (!h.parts.length) continue;
    if (partComponents(h, mounts).length > before) continue;
    const after = siteAssemblies(h, ctx);
    let ok = true;
    for (let i = 0; ok && i < siteList.length; i++) {
      for (let k = i + 1; k < siteList.length; k++) {
        const a = siteList[i], b = siteList[k];
        if (sites.get(a) !== sites.get(b)) continue;
        const ia = after.get(a), ib = after.get(b);
        if (ia === undefined || ia !== ib) { ok = false; break; }
      }
    }
    if (ok) cands.push(p);
  }
  const victim = pickByMass(rng, cands);
  if (!victim) return false;
  removePartById(g, victim.id);
  return true;
};

// ───────────────────────── registry & wrappers ─────────────────────────

export const PARAMETER_OPERATORS: Record<string, RawOp> = {
  perturbDimensions, perturbPose, perturbDensity, perturbMaterial, perturbJoint, perturbMotor, perturbController, perturbSensor, perturbGearRatio,
  // directed mass reduction
  slimPart, lightenPart,
};
export const TOPOLOGY_OPERATORS: Record<string, RawOp> = {
  addPart, addModule, removePart, splitBeam, addJoint, removeJoint, changeJointKind, toggleMotor, rewireJoint,
  duplicateSubassembly, mirror, addSensorController, changeLayer, swapPartKind: swapKind,
  removeRedundantPart,
  // ── mount operators (owned by src/genome/mountOps.ts; registration hook only) ──
  ...MOUNT_OPERATORS,
};
const ALL_OPS: Record<string, RawOp> = { ...PARAMETER_OPERATORS, ...TOPOLOGY_OPERATORS };

export function mutationOperators(): string[] {
  return Object.keys(ALL_OPS);
}

/** Apply one named operator: returns a NEW repaired valid genome, or null if not applicable / no change. */
export function applyOperator(name: string, g: Genome, ctx: GenomeContext, rng: Rng, strength: number): Genome | null {
  const op = Object.prototype.hasOwnProperty.call(ALL_OPS, name) ? ALL_OPS[name] : undefined;
  if (!op) return null;
  const s = clamp(Number.isFinite(strength) ? strength : 0.5, 0.01, 1);
  const draft = cloneGenome(g);
  let applied: boolean;
  try { applied = op(draft, ctx as GenomeContextExt, rng, s); } catch { applied = false; }
  if (!applied) return null;
  const r = repair(draft, ctx, rng);
  if (!r) return null;
  if (contentKey(r) === contentKey(g)) return null;
  return stampLineage(r, rng, [g], `mutate:${name}`);
}

/**
 * Strength-dependent mix of parameter and topology operators; may apply
 * several. Always returns a valid genome for the context (falls back to a
 * fresh repaired copy, then to a parameter tweak).
 */
export function mutate(g: Genome, ctx: GenomeContext, rng: Rng, strength: number, randomFallback?: () => Genome): Genome {
  const s = clamp(Number.isFinite(strength) ? strength : 0.5, 0.01, 1);
  const pTopo = 0.1 + 0.45 * s;
  let n = 1;
  if (rng.bool(0.5 * s)) n++;
  if (rng.bool(0.25 * s)) n++;
  let cur = g;
  const names: string[] = [];
  for (let k = 0; k < n; k++) {
    for (let attempt = 0; attempt < 6; attempt++) {
      const pool = rng.bool(pTopo) ? TOPOLOGY_OPERATORS : PARAMETER_OPERATORS;
      const name = rng.pick(Object.keys(pool));
      const r = applyOperator(name, cur, ctx, rng, s);
      if (r) { cur = r; names.push(name); break; }
    }
  }
  if (!names.length) {
    const r = repair(g, ctx, rng) ?? (randomFallback ? randomFallback() : null);
    if (!r) return stampLineage(cloneGenome(g), rng, [g], 'mutate:none');
    return stampLineage(r === g ? cloneGenome(g) : r, rng, [g], 'mutate:none');
  }
  return stampLineage(cur === g ? cloneGenome(g) : cur, rng, [g], `mutate:${names.join('+')}`);
}

