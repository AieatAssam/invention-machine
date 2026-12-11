/** Random genome generation from primitives and modules (never from a catalogue of finished designs). */
import { GENOME_LIMITS } from '../core';
import type { BodyRef, Genome, GenomeContext, JointGene, JointKind, MountSpec, PartGene, PartKind, Rng, Vec2 } from '../core';
import { MAX_DIM, MAX_RADIUS, MIN_DIM, MIN_TEETH, MAX_TEETH, attachmentPoints, partAABB } from './geometry';
import type { ModuleKind } from './library';
import { Draft, MODULE_BUILDERS, availableModules } from './modules';
import { add, clamp, rot, toWorld } from './math';
import { regularPolygon, repair } from './repair';
import { partsOverlap } from './validate';
import { buildScale, longAxisAngle, sceneryViolations, usableMountsFor } from './mountGeom';
import { attachToMountRaw, bridgeRandomPair, mountPairs, mountReach } from './mountOps';
import {
  type GenomeContextExt, cloneGenome, createEmptyGenome, effectiveLimits, envelopeCentreBuild, motorCount, mountAllows,
  springCount, stampLineage,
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

/** Candidate placements tried per new primitive part (see attachPrimitive). */
export const PLACEMENT_TRIES = 4;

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
  const dims = randomDims(kind, d.s, rng);
  // Layer policy: a new part starts on its host's plane (a mount's part on layer 0), so it really collides with
  // the rest of the machine; repair's assignLayers moves it to another plane only where it crosses a part it is not
  // jointed to (a linkage built on offset planes).
  const hostPart = 'part' in host ? g.parts.find((x) => x.id === host.part) : undefined;
  const layer = hostPart ? hostPart.layer : 0;
  // Placement: up to PLACEMENT_TRIES candidate poses (angle, attachment point, rod offset); the first that does
  // not overlap any part other than the host wins, else the one overlapping the fewest (random machines used to
  // start with ≈ 3 gratuitous overlaps each, all hidden by scattering parts over the four layers).
  let best: { pos: Vec2; angle: number; target: Vec2; hits: number } | null = null;
  for (let t = 0; t < PLACEMENT_TRIES && (!best || best.hits > 0); t++) {
    const angle = (kind === 'beam' || kind === 'plate') && rng.bool(0.3) ? longAxisAngle(ctx) + rng.gauss(0, 0.2) : rng.range(-Math.PI, Math.PI);
    const tmp = { id: 'tmp', kind, x: 0, y: 0, angle, density: 1, friction: 0, restitution: 0, layer, ...dims } as unknown as PartGene;
    const aps = attachmentPoints(tmp);
    const q = rng.bool(0.25) ? aps[0] : rng.pick(aps);
    let target = W;
    if (jk === 'spring' || jk === 'distance') {
      const off = rot({ x: d.s * rng.range(0.2, 0.6), y: 0 }, rng.range(-Math.PI, Math.PI));
      target = add(W, off);
    }
    const pos = add(target, rot({ x: -q.x, y: -q.y }, angle));
    tmp.x = pos.x; tmp.y = pos.y;
    let hits = 0;
    for (const o of g.parts) if (o !== hostPart && partsOverlap(tmp, o)) hits++;
    if (!best || hits < best.hits) best = { pos, angle, target, hits };
  }
  const { pos, angle, target } = best!;
  const p = d.addPart(kind, pos, angle, dims, layer);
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

/**
 * Mounts with a known pose, spare capacity and an allowed joint kind whose
 * effective anchor lies inside the envelope. A mount ON (or just outside) the
 * envelope edge is usable: its anchor point is pulled inside through the
 * joint's mount-anchor offset (see mountGeom.mountAnchor). `pos` is that point.
 */
export function usableMounts(g: Genome, ctx: GenomeContextExt): { m: MountSpec; pos: Vec2 }[] {
  return usableMountsFor(g, ctx).map(({ m, pos }) => ({ m, pos }));
}

/** Overlaps between parts added since `before` and the parts that were already there, not counting directly jointed pairs. */
function newOverlaps(before: Genome, after: Genome): number {
  const old = new Set(before.parts.map((p) => p.id));
  const adj = new Set<string>();
  for (const j of after.joints) if ('part' in j.a && 'part' in j.b) { adj.add(`${j.a.part}|${j.b.part}`); adj.add(`${j.b.part}|${j.a.part}`); }
  let n = 0;
  for (const p of after.parts) {
    if (old.has(p.id)) continue;
    for (const q of after.parts) if (old.has(q.id) && !adj.has(`${p.id}|${q.id}`) && partsOverlap(p, q)) n++;
  }
  return n;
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
    // Up to PLACEMENT_TRIES - 1 orientations: the first whose new parts overlap no existing part they are not
    // jointed to wins, else the one with the fewest such overlaps (see attachPrimitive).
    const scale = buildScale(ctx) * rng.range(0.6, 1.2);
    const before = cloneGenome(d0);
    let best: { g: Genome; hits: number } | null = null;
    for (let t = 0; t < PLACEMENT_TRIES - 1 && (!best || best.hits > 0); t++) {
      if (t) Object.assign(d0, cloneGenome(before));
      const res = MODULE_BUILDERS[k](d0, ctx, rng, { ...(h ? { host: h.ref, at: h.at } : {}), angle: rng.range(-Math.PI, Math.PI), scale });
      if (!res) continue;
      const hits = newOverlaps(before, d0);
      if (!best || hits < best.hits) best = { g: cloneGenome(d0), hits };
    }
    if (best) { Object.assign(d0, best.g); return true; }
    Object.assign(d0, before);
  }
  return false;
}

/** Share of random genomes seeded with a construction connecting two mount sites (when ≥ 2 sites are usable). */
export const P_BRIDGE = 0.5;
/** Share of the remaining genomes seeded on one mount (when a mount is usable). */
export const P_ANCHOR = 0.6;

/**
 * Generate a varied small machine (2–8 parts) valid for the context. With
 * mounts available, about half the machines start from a randomised chain
 * that connects two different mount sites (single link, dyad, four-bar,
 * gear / friction-wheel pair, arch or truss), most of the rest start on one
 * mount; the machine then grows from random modules and primitives. Parts
 * are kept out of the context's scenery keep-out boxes where possible.
 */
export function randomGenome(ctxIn: GenomeContext, rng: Rng): Genome {
  const ctx = ctxIn as GenomeContextExt;
  const lim = effectiveLimits(ctx);
  let fallback: Genome | null = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    const g = createEmptyGenome('tmp');
    const d = new Draft(g, ctx, rng, 'lever', { at: envelopeCentreBuild(ctx) });
    let target = Math.min(lim.maxParts, rng.int(2, 8));
    const mounts = usableMounts(g, ctx);
    const s = buildScale(ctx);
    let wantSites = 0;
    // seed: a chain between two mount sites, a mount-anchored module/part, or a free core body
    if (mountPairs(g, ctx).length && rng.bool(P_BRIDGE) && bridgeRandomPair(g, ctx, rng, Math.min(8, lim.maxParts))) {
      wantSites = 2;
      target = Math.min(lim.maxParts, g.parts.length + (rng.bool(0.5) ? 0 : rng.int(1, 3)));
    } else if (mounts.length && rng.bool(P_ANCHOR)) {
      const { m, pos } = rng.pick(mounts);
      const pivotMods = (['lever', 'crank', 'wheelAxle', 'counterweightArm', 'leg', 'springStrut', 'fourBar', 'trussCell'] as ModuleKind[])
        .filter((k) => availableModules(ctx).includes(k));
      const ok = rng.bool(0.6) && addRandomModule(g, ctx, rng, { ref: { mount: m.id }, at: pos }, pivotMods);
      if (!ok) attachPrimitive(d, { mount: m.id }, pos, m);
      if (g.parts.length) wantSites = 1;
    }
    if (!g.parts.length) {
      if (rng.bool(0.35) && addRandomModule(g, ctx, rng)) { /* standalone module */ }
      else if (ctx.build.allowedParts.length) {
        const core = (['plate', 'beam', 'polygon'] as PartKind[]).filter((k) => ctx.build.allowedParts.includes(k));
        const kind = core.length && rng.bool(0.8) ? rng.pick(core) : rng.pick(ctx.build.allowedParts);
        const c = envelopeCentreBuild(ctx);
        const ang = rng.bool(0.5) ? longAxisAngle(ctx) : rng.range(-Math.PI, Math.PI);
        d.addPart(kind, { x: c.x + rng.gauss(0, s * 0.2), y: c.y + rng.gauss(0, s * 0.2) }, ang, randomDims(kind, s * rng.range(0.8, 1.6), rng));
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
    // a free machine sometimes gets tied to the nearest mount
    if (!wantSites && mounts.length && rng.bool(0.3)) {
      const snap = cloneGenome(g);
      if (attachToMountRaw(g, ctx, rng, 0.5) && g.parts.length <= cap) wantSites = 1;
      else Object.assign(g, snap);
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
    if (!r) continue;
    const sizeOk = r.parts.length >= 2 || lim.maxParts < 2;
    const reach = wantSites ? mountReach(r, ctx) : null;
    const keptMounts = !reach || (wantSites >= 2 ? reach.sites >= 2 : reach.mounted);
    const clear = !ctx.keepOut?.length || !sceneryViolations(r, ctx).length;
    if (sizeOk && keptMounts && clear) return r;
    if (!fallback || (sizeOk && clear && (fallback.parts.length < 2 || !!ctx.keepOut?.length && sceneryViolations(fallback, ctx).length > 0))) fallback = r;
    if (attempt >= 4 && sizeOk && clear) return r;
  }
  if (fallback) return fallback;
  const g = createEmptyGenome(rng.id('g'));
  g.lineage = { parents: [], generation: 0, operator: 'random' };
  return repair(g, ctx, rng) ?? g;
}
