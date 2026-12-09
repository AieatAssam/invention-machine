/** Random genome generation from primitives and modules (never from a catalogue of finished designs). */
import { GENOME_LIMITS } from '../core';
import type { BodyRef, Genome, GenomeContext, JointGene, JointKind, MountSpec, PartGene, PartKind, Rng, Vec2 } from '../core';
import { MAX_DIM, MAX_RADIUS, MIN_DIM, MIN_TEETH, MAX_TEETH, attachmentPoints, partAABB } from './geometry';
import type { ModuleKind } from './library';
import { Draft, MODULE_BUILDERS, availableModules } from './modules';
import { add, clamp, rot, toWorld } from './math';
import { regularPolygon, repair } from './repair';
import {
  type GenomeContextExt, cloneGenome, contextScale, createEmptyGenome, effectiveLimits, envelopeCentreBuild, motorCount, mountAllows,
  mountBuildPos, mountCapacity, springCount, stampLineage,
} from './util';

const L = GENOME_LIMITS;

/** Random dimensions for a primitive part of characteristic size s. */
export function randomDims(kind: PartKind, s: number, rng: Rng): Record<string, number | Vec2[]> {
  const c = (x: number) => clamp(x, MIN_DIM, MAX_DIM);
  const r = (x: number) => clamp(x, MIN_DIM, MAX_RADIUS);
  switch (kind) {
    case 'beam': return { length: c(s * rng.range(0.4, 1.3)), thickness: c(s * rng.range(0.04, 0.14)) };
    case 'plate': return { width: c(s * rng.range(0.3, 1.0)), height: c(s * rng.range(0.15, 0.6)) };
    case 'wheel': return { radius: r(s * rng.range(0.15, 0.45)) };
    case 'weight': return { radius: r(s * rng.range(0.08, 0.2)) };
    case 'gear': { const rr = r(s * rng.range(0.12, 0.35)); return { radius: rr, teeth: clamp(Math.round(rr * 80), MIN_TEETH, MAX_TEETH) }; }
    case 'cam': { const b = r(s * rng.range(0.12, 0.3)); return { baseRadius: b, lobeRadius: Math.max(MIN_DIM, b * rng.range(0.3, 0.8)), eccentricity: b * rng.range(0.2, 0.9) }; }
    case 'polygon': {
      const n = rng.int(3, L.maxPolygonVertices);
      const rad = s * rng.range(0.15, 0.4);
      const vs = regularPolygon(n, rad).map((v) => ({ x: v.x * rng.range(0.7, 1.3), y: v.y * rng.range(0.7, 1.3) }));
      return { vertices: vs };
    }
  }
}

const JOINT_WEIGHTS: [JointKind, number][] = [['revolute', 5], ['weld', 3], ['prismatic', 1], ['spring', 1.2], ['distance', 0.6]];

export function pickJointKind(ctx: GenomeContext, rng: Rng, g: Genome, mount?: MountSpec): JointKind | null {
  const lim = effectiveLimits(ctx);
  const opts = JOINT_WEIGHTS.filter(([k]) => ctx.build.allowedJoints.includes(k) && (!mount || mountAllows(mount, k))
    && !(k === 'spring' && springCount(g) >= lim.maxSprings));
  if (!opts.length) return null;
  const tot = opts.reduce((s, [, w]) => s + w, 0);
  let x = rng.next() * tot;
  for (const [k, w] of opts) { x -= w; if (x <= 0) return k; }
  return opts[opts.length - 1][0];
}

/**
 * Attach a new primitive part to `host` (part or mount) at build-frame point W.
 * Returns the new part, or null if nothing fits the context.
 */
export function attachPrimitive(d: Draft, host: BodyRef, W: Vec2, mount?: MountSpec): PartGene | null {
  const { ctx, rng, g } = d;
  if (!ctx.build.allowedParts.length) return null;
  const kind = rng.pick(ctx.build.allowedParts);
  const jk = pickJointKind(ctx, rng, g, mount);
  if (!jk) return null;
  const angle = rng.range(-Math.PI, Math.PI);
  const dims = randomDims(kind, d.s, rng);
  const tmp = { id: 'tmp', kind, x: 0, y: 0, angle, density: 1, friction: 0, restitution: 0, layer: 0, ...dims } as unknown as PartGene;
  const aps = attachmentPoints(tmp);
  const q = rng.bool(0.25) ? aps[0] : rng.pick(aps);
  let target = W;
  if (jk === 'spring' || jk === 'distance') {
    const off = rot({ x: d.s * rng.range(0.2, 0.6), y: 0 }, rng.range(-Math.PI, Math.PI));
    target = add(W, off);
  }
  const pos = add(target, rot({ x: -q.x, y: -q.y }, angle));
  const p = d.addPart(kind, pos, angle, dims, rng.int(0, L.maxLayers - 1));
  const ref = { part: p.id };
  if (jk === 'spring' || jk === 'distance') {
    d.link(jk, host, W, ref, target, jk === 'spring'
      ? { stiffness: Math.min(effectiveLimits(ctx).maxSpringStiffness, Math.exp(rng.range(Math.log(100), Math.log(30000)))), damping: rng.range(1, 300) }
      : rng.bool(0.2) ? { rope: true } : {});
    return p;
  }
  const extra: Record<string, unknown> = {};
  if (jk === 'revolute' && rng.bool(0.4)) extra.limits = [-rng.range(0.2, Math.PI), rng.range(0.2, Math.PI)];
  if (jk === 'revolute' && rng.bool(0.2)) { extra.stiffness = rng.range(1, 2000); extra.damping = rng.range(0, 50); }
  if (jk === 'prismatic') {
    const a = rng.range(-Math.PI, Math.PI);
    extra.axis = { x: Math.cos(a), y: Math.sin(a) };
    extra.limits = [-d.s * rng.range(0.05, 0.4), d.s * rng.range(0.05, 0.4)];
  }
  const j = d.joint(jk, host, ref, W, extra);
  if ((jk === 'revolute' || jk === 'prismatic') && ctx.build.allowMotors && rng.bool(0.45)) {
    d.motorize(j, rng.bool(0.3) ? 'position' : 'velocity');
  }
  return p;
}

/** Mounts whose position is known and inside the envelope, with spare capacity. */
export function usableMounts(g: Genome, ctx: GenomeContextExt): { m: MountSpec; pos: Vec2 }[] {
  const env = ctx.build.envelope;
  const out: { m: MountSpec; pos: Vec2 }[] = [];
  for (const m of ctx.mounts ?? []) {
    const pos = mountBuildPos(ctx, m);
    if (!pos) continue;
    const w = toWorld(ctx.build.spawn, pos);
    const margin = 0.02;
    if (w.x < env.min.x + margin || w.x > env.max.x - margin || w.y < env.min.y + margin || w.y > env.max.y - margin) continue;
    const usedN = g.joints.filter((j) => ('mount' in j.a && j.a.mount === m.id) || ('mount' in j.b && j.b.mount === m.id)).length;
    if (usedN >= mountCapacity(m)) continue;
    if (!ctx.build.allowedJoints.some((k) => mountAllows(m, k))) continue;
    out.push({ m, pos });
  }
  return out;
}

/** Random module hosted at a random attachment point of a random part (or a mount). */
export function addRandomModule(d0: Genome, ctx: GenomeContext, rng: Rng, host?: { ref: BodyRef; at: Vec2 }, kinds?: ModuleKind[]): boolean {
  const avail = rng.shuffle([...(kinds ?? availableModules(ctx))]);
  for (const k of avail.slice(0, 4)) {
    let h = host;
    if (!h && d0.parts.length) {
      const p = rng.pick(d0.parts);
      const ap = rng.pick(attachmentPoints(p));
      h = { ref: { part: p.id }, at: toWorld(p, ap) };
    }
    const res = MODULE_BUILDERS[k](d0, ctx, rng, {
      ...(h ? { host: h.ref, at: h.at } : {}),
      angle: rng.range(-Math.PI, Math.PI),
      scale: contextScale(ctx) * rng.range(0.6, 1.2),
    });
    if (res) return true;
  }
  return false;
}

/** Generate a varied small machine (2–8 parts) valid for the context. */
export function randomGenome(ctxIn: GenomeContext, rng: Rng): Genome {
  const ctx = ctxIn as GenomeContextExt;
  const lim = effectiveLimits(ctx);
  for (let attempt = 0; attempt < 6; attempt++) {
    const g = createEmptyGenome('tmp');
    const d = new Draft(g, ctx, rng, 'lever', { at: envelopeCentreBuild(ctx) });
    const target = Math.min(lim.maxParts, rng.int(2, 8));
    const mounts = usableMounts(g, ctx);
    const s = contextScale(ctx);
    // seed: a mount-anchored module/part, or a free core body
    if (mounts.length && rng.bool(0.55)) {
      const { m, pos } = rng.pick(mounts);
      const pivotMods = (['lever', 'crank', 'wheelAxle', 'counterweightArm', 'leg', 'springStrut', 'fourBar', 'trussCell'] as ModuleKind[])
        .filter((k) => availableModules(ctx).includes(k));
      const ok = rng.bool(0.6) && addRandomModule(g, ctx, rng, { ref: { mount: m.id }, at: pos }, pivotMods);
      if (!ok) attachPrimitive(d, { mount: m.id }, pos, m);
    }
    if (!g.parts.length) {
      if (rng.bool(0.35) && addRandomModule(g, ctx, rng)) { /* standalone module */ }
      else if (ctx.build.allowedParts.length) {
        const core = (['plate', 'beam', 'polygon'] as PartKind[]).filter((k) => ctx.build.allowedParts.includes(k));
        const kind = core.length && rng.bool(0.8) ? rng.pick(core) : rng.pick(ctx.build.allowedParts);
        const c = envelopeCentreBuild(ctx);
        d.addPart(kind, { x: c.x + rng.gauss(0, s * 0.2), y: c.y + rng.gauss(0, s * 0.2) }, rng.bool(0.5) ? -ctx.build.spawn.angle : rng.range(-Math.PI, Math.PI), randomDims(kind, s * rng.range(0.8, 1.6), rng));
      }
    }
    const cap = Math.min(8, lim.maxParts);
    for (let k = 0; k < 24 && g.parts.length < target; k++) {
      if (rng.bool(0.5)) {
        const snap = cloneGenome(g);
        if (addRandomModule(g, ctx, rng)) {
          if (g.parts.length <= cap) continue;
          Object.assign(g, snap);
        }
      }
      const host = rng.pick(g.parts);
      const ap = rng.pick(attachmentPoints(host));
      attachPrimitive(d, { part: host.id }, toWorld(host, ap));
    }
    if (ctx.build.allowMotors && lim.maxMotors > 0 && motorCount(g) === 0 && rng.bool(0.85)) {
      const cands = g.joints.filter((j): j is JointGene & { kind: 'revolute' | 'prismatic' } => j.kind === 'revolute' || j.kind === 'prismatic');
      if (cands.length) d.motorize(rng.pick(cands));
      else if (g.parts.length < cap) {
        const snap = cloneGenome(g);
        if (addRandomModule(g, ctx, rng, undefined, availableModules(ctx).filter((k) => ['wheelAxle', 'crank', 'leg'].includes(k))) && g.parts.length > cap) Object.assign(g, snap);
      }
    }
    stampLineage(g, rng, [], 'random');
    const r = repair(g, ctx, rng);
    if (r && (r.parts.length >= 2 || lim.maxParts < 2 || attempt >= 4)) return r;
  }
  const g = createEmptyGenome(rng.id('g'));
  g.lineage = { parents: [], generation: 0, operator: 'random' };
  return repair(g, ctx, rng) ?? g;
}

