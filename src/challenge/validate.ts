/**
 * Hand-written validator for UNTRUSTED challenge JSON.
 *  1. structural pass (descriptor interpreter): exact types, finite numbers,
 *     ranges, enums, unknown-key & forbidden-key rejection, size limits;
 *     produces a clean copy built only from known keys;
 *  2. semantic pass: id uniqueness, reference integrity, geometry sanity,
 *     expression types & references, variation paths, difficulty patches.
 * Never throws; never evaluates anything.
 */
import {
  CHALLENGE_LIMITS, type ChallengePack, type ChallengeSpec, type Expr, type Pose, type ShapeSpec, type Vec2,
} from '../core';
import { check, INVALID, type VCtx } from './dsl';
import { checkExprStructure, typeCheckExpr } from './expr/check';
import { buildCostEnv, challengeExprCost, describeCostDriver } from './expr/cost';
import { buildExprEnv } from './expr/compile';
import { applyMergePatch } from './mergePatch';
import { normalizeChallenge } from './normalize';
import { CHALLENGE_PACK_HEAD_S, CHALLENGE_SPEC_S, DEFS, partIndexTarget } from './specSchema';
import { getNumberAt, parseSpecPath } from './specPath';
import { didYouMean, hasOwn, listPreview, utf8Length, type ValidationIssue } from './util';

export interface ChallengeValidationResult {
  ok: boolean;
  spec?: ChallengeSpec;
  issues: ValidationIssue[];
}

export interface ValidateOptions {
  /** Fill defaults with normalizeChallenge before validating (compact specs). Default false. */
  normalize?: boolean;
  /** Max issues reported (default 200). */
  maxIssues?: number;
}

export const ALLOWED_TIMESTEPS: readonly number[] = [1 / 60, 1 / 120, 1 / 240];
/** Max size of a challenge pack JSON text. */
export const PACK_MAX_JSON_BYTES = 8 * 1024 * 1024;

function newCtx(maxIssues: number): VCtx {
  return { issues: [], defs: DEFS, maxIssues, checkExpr: checkExprStructure };
}

const hasErrors = (issues: ValidationIssue[]) => issues.some((i) => i.severity === 'error');

/** Structural pass only (exported for schema-agreement tests). */
export function validateStructure(input: unknown, maxIssues = 200): { value: ChallengeSpec | null; issues: ValidationIssue[] } {
  const ctx = newCtx(maxIssues);
  try {
    const r = check(CHALLENGE_SPEC_S, input, '$', ctx);
    return { value: r === INVALID ? null : (r as ChallengeSpec), issues: ctx.issues };
  } catch (e) {
    ctx.issues.push({ severity: 'error', path: '$', message: `input could not be inspected (${e instanceof Error ? e.message.slice(0, 100) : 'error'})`, hint: 'Pass plain JSON data.' });
    return { value: null, issues: ctx.issues };
  }
}

/** Validate untrusted challenge data. Never throws. */
export function validateChallenge(json: unknown, opts: ValidateOptions = {}): ChallengeValidationResult {
  try {
    return validateInner(opts.normalize ? normalizeChallenge(json) : json, opts.maxIssues ?? 200, true);
  } catch (e) {
    return { ok: false, issues: [{ severity: 'error', path: '$', message: `validation failed: ${e instanceof Error ? e.message.slice(0, 200) : 'unknown error'}` }] };
  }
}

function validateInner(json: unknown, maxIssues: number, checkLevels: boolean): ChallengeValidationResult {
  const { value, issues } = validateStructure(json, maxIssues);
  if (!value || hasErrors(issues)) return { ok: false, issues };
  // The 512 KiB per-challenge bound also applies to objects (packs, IndexedDB, snapshots, postMessage):
  // measured on the clean copy as compact JSON (the structural pass already capped the value count).
  const bytes = utf8Length(JSON.stringify(value));
  if (bytes > CHALLENGE_LIMITS.maxJsonBytes) {
    issues.push({ severity: 'error', path: '$', message: `challenge is too large (${Math.ceil(bytes / 1024)} KiB as compact JSON, max ${CHALLENGE_LIMITS.maxJsonBytes / 1024} KiB)`, hint: 'Remove unused objects, long polylines or reference genomes.' });
    return { ok: false, issues };
  }
  semantic(value, issues, checkLevels);
  const ok = !hasErrors(issues);
  return ok ? { ok, spec: value, issues } : { ok, issues };
}

// ───────────────────────────── geometry helpers ─────────────────────────────

type Aabb = [number, number, number, number];

function transformPoint(p: Vec2, pose: Pose | undefined): Vec2 {
  if (!pose) return p;
  const c = Math.cos(pose.angle), s = Math.sin(pose.angle);
  return { x: pose.x + p.x * c - p.y * s, y: pose.y + p.x * s + p.y * c };
}

export function shapeAabb(shape: ShapeSpec, pose: Pose | undefined): Aabb {
  let pts: Vec2[];
  switch (shape.type) {
    case 'box': {
      const hw = shape.width / 2, hh = shape.height / 2;
      pts = [{ x: -hw, y: -hh }, { x: hw, y: -hh }, { x: hw, y: hh }, { x: -hw, y: hh }].map((p) => transformPoint(p, shape.offset));
      break;
    }
    case 'circle': {
      const c = transformPoint(shape.offset ?? { x: 0, y: 0 }, pose);
      return [c.x - shape.radius, c.y - shape.radius, c.x + shape.radius, c.y + shape.radius];
    }
    case 'polygon': pts = shape.vertices; break;
    case 'polyline': pts = shape.points; break;
    case 'heightfield': pts = shape.heights.map((h, i) => ({ x: i * shape.spacing, y: h })); break;
  }
  const w = pts.map((p) => transformPoint(p, pose));
  return [Math.min(...w.map((p) => p.x)), Math.min(...w.map((p) => p.y)), Math.max(...w.map((p) => p.x)), Math.max(...w.map((p) => p.y))];
}

/** Convexity, winding and degeneracy check for a polygon. Returns an error message or null. */
export function polygonProblem(v: Vec2[]): { message: string; hint: string } | null {
  const n = v.length;
  let area2 = 0;
  for (let i = 0; i < n; i++) {
    const a = v[i], b = v[(i + 1) % n];
    area2 += a.x * b.y - b.x * a.y;
  }
  const scale = Math.max(1e-9, ...v.map((p) => Math.abs(p.x)), ...v.map((p) => Math.abs(p.y)));
  if (Math.abs(area2) < 1e-8 * scale * scale) return { message: 'polygon has (almost) zero area', hint: 'Use at least three non-collinear vertices.' };
  if (area2 < 0) return { message: 'polygon vertices are clockwise', hint: 'List vertices counter-clockwise (reverse the order).' };
  let turn = 0;
  for (let i = 0; i < n; i++) {
    const a = v[i], b = v[(i + 1) % n], c = v[(i + 2) % n];
    const e1x = b.x - a.x, e1y = b.y - a.y, e2x = c.x - b.x, e2y = c.y - b.y;
    const cross = e1x * e2y - e1y * e2x;
    const dot = e1x * e2x + e1y * e2y;
    if (e1x === 0 && e1y === 0) return { message: `polygon has duplicate consecutive vertices (index ${(i + 1) % n})`, hint: 'Remove the duplicate vertex.' };
    if (cross < -1e-9 * scale * scale) return { message: `polygon is not convex (reflex corner at vertex ${(i + 1) % n})`, hint: 'Split concave shapes into several convex polygons (an object may have up to 8 shapes).' };
    turn += Math.atan2(cross, dot);
  }
  if (Math.abs(turn - 2 * Math.PI) > 1e-3) return { message: 'polygon is self-intersecting (winds more than once)', hint: 'Order the vertices around the outline once, counter-clockwise.' };
  return null;
}

const inside = (p: Vec2, b: { min: Vec2; max: Vec2 }, eps = 1e-9) =>
  p.x >= b.min.x - eps && p.x <= b.max.x + eps && p.y >= b.min.y - eps && p.y <= b.max.y + eps;

// ───────────────────────────── semantic pass ─────────────────────────────

function semantic(s: ChallengeSpec, issues: ValidationIssue[], checkLevels: boolean): void {
  const err = (path: string, message: string, hint?: string) => issues.push(hint ? { severity: 'error', path, message, hint } : { severity: 'error', path, message });
  const warn = (path: string, message: string, hint?: string) => issues.push(hint ? { severity: 'warning', path, message, hint } : { severity: 'warning', path, message });

  // ids
  const uniq = (list: { id: string }[], base: string, what: string, seen = new Map<string, string>()) => {
    list.forEach((e, i) => {
      const prev = seen.get(e.id);
      if (prev) err(`${base}[${i}].id`, `duplicate ${what} id "${e.id}" (already used at ${prev})`, 'Ids must be unique.');
      else seen.set(e.id, `${base}[${i}]`);
    });
  };
  const bodyIds = new Map<string, string>();
  uniq(s.objects, '$.objects', 'object/terrain', bodyIds);
  uniq(s.terrain, '$.terrain', 'object/terrain', bodyIds);
  uniq(s.joints, '$.joints', 'joint');
  uniq(s.regions, '$.regions', 'region');
  uniq(s.mounts, '$.mounts', 'mount');
  uniq(s.objectives, '$.objectives', 'objective');
  uniq(s.penalties, '$.penalties', 'penalty');
  uniq(s.disqualify, '$.disqualify', 'disqualify rule');
  if (s.difficultyLevels) uniq(s.difficultyLevels, '$.difficultyLevels', 'difficulty level');

  const objects = new Map(s.objects.map((o) => [o.id, o]));
  const matNames = Object.keys(s.materials);
  const matRef = (path: string, m: string) => {
    if (!hasOwn(s.materials, m)) {
      const dym = didYouMean(m, matNames);
      err(path, `unknown material "${m}"`, dym ? `Did you mean "${dym}"?` : `Define it under "materials" (defined: ${listPreview(matNames)}). Standard names (ground, concrete, rubber, ice, wood, steel, cargo) are added automatically by normalizeChallenge.`);
    }
  };
  const objRef = (path: string, id: string, allow: string[] = []) => {
    if (allow.includes(id) || objects.has(id)) return true;
    const dym = didYouMean(id, [...objects.keys(), ...allow]);
    err(path, `unknown object "${id}"`, dym ? `Did you mean "${dym}"?` : `Objects: ${listPreview([...objects.keys()])}${allow.length ? `; also allowed: ${allow.map((a) => `"${a}"`).join(', ')}` : ''}.`);
    return false;
  };

  // world
  const B = s.world.bounds;
  const boundsOk = B.min.x < B.max.x && B.min.y < B.max.y;
  if (!boundsOk) err('$.world.bounds', 'world bounds must have min < max on both axes');
  const L = CHALLENGE_LIMITS.maxWorldExtent;
  if (B.max.x - B.min.x > L || B.max.y - B.min.y > L) err('$.world.bounds', `world is too large (max ${L} m per axis)`, 'Shrink the bounds to the area actually used.');

  // shapes / bodies
  const checkShapes = (shapes: ShapeSpec[], pathOf: (i: number) => string, terrain: boolean) => {
    shapes.forEach((sh, i) => {
      const p = pathOf(i);
      if (!terrain && (sh.type === 'polyline' || sh.type === 'heightfield')) err(`${p}.type`, `"${sh.type}" shapes are only allowed for terrain`, 'Move this geometry into "terrain", or use box/circle/polygon.');
      if (sh.type === 'polygon') {
        const pr = polygonProblem(sh.vertices);
        if (pr) err(`${p}.vertices`, pr.message, pr.hint);
      }
    });
  };
  s.terrain.forEach((t, i) => {
    checkShapes([t.shape], () => `$.terrain[${i}].shape`, true);
    matRef(`$.terrain[${i}].material`, t.material);
    if (boundsOk) {
      const bb = shapeAabb(t.shape, t.pose);
      if (bb[2] < B.min.x || bb[0] > B.max.x || bb[3] < B.min.y || bb[1] > B.max.y) err(`$.terrain[${i}]`, `terrain "${t.id}" lies completely outside the world bounds`);
    }
  });

  const released = new Set(s.events.filter((e) => e.type === 'releaseObject').map((e) => (e as { object: string }).object));
  s.objects.forEach((o, i) => {
    const p = `$.objects[${i}]`;
    const dyn = o.body === 'dynamic' || released.has(o.id);
    checkShapes(o.shapes, (k) => `${p}.shapes[${k}]`, false);
    matRef(`${p}.material`, o.material);
    if (boundsOk && !inside(o.pose, B)) err(`${p}.pose`, `object "${o.id}" is placed outside the world bounds`, `Bounds are x ∈ [${B.min.x}, ${B.max.x}], y ∈ [${B.min.y}, ${B.max.y}].`);
    else if (boundsOk) {
      const bbs = o.shapes.map((sh) => shapeAabb(sh, o.pose));
      if (bbs.some((bb) => bb[0] < B.min.x || bb[1] < B.min.y || bb[2] > B.max.x || bb[3] > B.max.y)) warn(`${p}.shapes`, `object "${o.id}" extends outside the world bounds`);
    }
    if (o.motion && o.body !== 'kinematic') err(`${p}.motion`, '"motion" only applies to kinematic objects', 'Set "body": "kinematic" or remove "motion".');
    if (o.mass !== undefined && !dyn) warn(`${p}.mass`, '"mass" is ignored for non-dynamic objects');
    if (o.velocity && !dyn) warn(`${p}.velocity`, '"velocity" is ignored for non-dynamic objects');
    if (o.fragile && !dyn) warn(`${p}.fragile`, '"fragile" only has an effect on dynamic objects');
    if (o.fragile && o.fragile.maxAcceleration === undefined && o.fragile.maxImpulse === undefined) warn(`${p}.fragile`, '"fragile" has no limits set', 'Set maxAcceleration and/or maxImpulse.');
  });

  // joints
  s.joints.forEach((j, i) => {
    const p = `$.joints[${i}]`;
    const okA = objRef(`${p}.a`, j.a, ['ground']);
    const okB = objRef(`${p}.b`, j.b, ['ground']);
    if (j.a === j.b) err(`${p}.b`, 'a joint cannot connect a body to itself');
    if (okA && okB) {
      const fixed = (id: string) => id === 'ground' || objects.get(id)?.body === 'static';
      if (fixed(j.a) && fixed(j.b)) warn(p, 'joint connects two immovable bodies and has no effect');
    }
    if (j.kind === 'prismatic') {
      if (!j.axis) err(`${p}.axis`, 'prismatic joints need an "axis"', 'e.g. "axis": {"x": 1, "y": 0}');
      else if (Math.hypot(j.axis.x, j.axis.y) < 1e-9) err(`${p}.axis`, 'axis must not be the zero vector');
    }
    if (j.limits && j.limits[0] > j.limits[1]) err(`${p}.limits`, `limits must be [lower, upper] with lower ≤ upper, got [${j.limits[0]}, ${j.limits[1]}]`);
    if (j.drive && j.kind !== 'revolute' && j.kind !== 'prismatic') err(`${p}.drive`, '"drive" is only supported on revolute and prismatic joints');
    if (j.load && j.kind !== 'revolute' && j.kind !== 'prismatic') err(`${p}.load`, '"load" is only supported on revolute and prismatic joints');
    if (j.kind === 'distance' && j.length === undefined) warn(`${p}.length`, 'distance joint without "length" uses the initial anchor distance');
  });

  // regions
  s.regions.forEach((r, i) => {
    const p = `$.regions[${i}]`;
    if (r.attachedTo !== undefined) objRef(`${p}.attachedTo`, r.attachedTo);
    else if (boundsOk && !inside(r.pose, B)) err(`${p}.pose`, `region "${r.id}" centre is outside the world bounds`);
  });

  // mounts
  s.mounts.forEach((m, i) => {
    const p = `$.mounts[${i}]`;
    objRef(`${p}.on`, m.on, ['ground']);
    if (m.on === 'ground' && boundsOk && !inside(m.position, B)) err(`${p}.position`, `mount "${m.id}" is outside the world bounds`);
    if (m.allowedJoints) {
      const extra = m.allowedJoints.filter((k) => !s.build.allowedJoints.includes(k));
      if (extra.length) warn(`${p}.allowedJoints`, `joint kinds ${listPreview(extra)} are not in build.allowedJoints and can never be used here`);
    }
  });

  // build
  const b = s.build;
  const env = b.envelope;
  if (!(env.min.x < env.max.x && env.min.y < env.max.y)) err('$.build.envelope', 'envelope must have min < max on both axes');
  else {
    if (boundsOk && (!inside(env.min, B) || !inside(env.max, B))) err('$.build.envelope', 'build envelope must lie inside the world bounds', `Bounds are x ∈ [${B.min.x}, ${B.max.x}], y ∈ [${B.min.y}, ${B.max.y}].`);
    if (!inside(b.spawn, env)) err('$.build.spawn', 'spawn point must lie inside the build envelope', `Envelope is x ∈ [${env.min.x}, ${env.max.x}], y ∈ [${env.min.y}, ${env.max.y}].`);
  }
  if (b.limits.minMass !== undefined && b.limits.minMass > b.limits.maxMass) err('$.build.limits.minMass', 'minMass must not exceed maxMass');
  if (!b.allowMotors && b.limits.maxMotors > 0) warn('$.build.limits.maxMotors', 'allowMotors is false, so maxMotors has no effect', 'Set maxMotors to 0 for clarity.');
  if (b.allowMotors && b.allowedControllers.length === 0) warn('$.build.allowedControllers', 'motors are allowed but no controller kinds are, so motors cannot be driven');
  if (b.allowGears && !b.allowedParts.includes('gear')) warn('$.build.allowGears', 'allowGears is true but "gear" is not in allowedParts');
  if (b.limits.maxSprings !== undefined && b.limits.maxSprings > 0 && !b.allowedJoints.includes('spring')) warn('$.build.limits.maxSprings', '"spring" is not in allowedJoints');

  // simulation
  const ts = s.simulation.timestep;
  if (!ALLOWED_TIMESTEPS.some((t) => Math.abs(t - ts) < 1e-9)) err('$.simulation.timestep', `timestep ${ts} is not allowed`, 'Use 1/60 (0.016666666666666666), 1/120 (0.008333333333333333) or 1/240 (0.004166666666666667).');

  // events
  s.events.forEach((e, i) => {
    const p = `$.events[${i}]`;
    if (e.at > s.simulation.duration) warn(`${p}.at`, `event at ${e.at}s is after the end of the run (${s.simulation.duration}s) and never fires`);
    switch (e.type) {
      case 'impulse': case 'force': {
        const k = partIndexTarget(e.target);
        if (k < 0) objRef(`${p}.target`, e.target, ['machine']);
        else if (k >= s.build.limits.maxParts) warn(`${p}.target`, `"${e.target}" addresses part ${k}, but build.limits.maxParts is ${s.build.limits.maxParts}, so no machine has that part and the event never has an effect`, `Use an index below ${s.build.limits.maxParts} (parts are counted from 0 in genome order).`);
        break;
      }
      case 'removeObject': objRef(`${p}.object`, e.object); break;
      case 'releaseObject':
        if (objRef(`${p}.object`, e.object) && objects.get(e.object)!.body === 'dynamic') warn(`${p}.object`, `object "${e.object}" is already dynamic`);
        break;
      case 'setMotion':
        if (objRef(`${p}.object`, e.object) && objects.get(e.object)!.body !== 'kinematic') err(`${p}.object`, `setMotion needs a kinematic object, "${e.object}" is ${objects.get(e.object)!.body}`);
        break;
      default: break;
    }
  });

  // variations
  const v = s.variations;
  if (v.count > 0 && v.params.length === 0) warn('$.variations', 'variations.count > 0 but no params are defined');
  if (v.count === 0 && v.params.length > 0) warn('$.variations.count', 'variation params are defined but count is 0, so they are never used');
  v.params.forEach((vp, i) => {
    const p = `$.variations.params[${i}]`;
    const parsed = parseSpecPath(vp.path);
    if (!parsed.ok) { err(`${p}.path`, `invalid variation path: ${parsed.error}`, 'Examples: "world.gravity.y", "objects[0].pose.x", "objects[crate].mass", "materials.ice.friction".'); return; }
    if (getNumberAt(s, parsed.segs) === null) err(`${p}.path`, `path "${vp.path}" does not point to a number in this challenge`, 'Variations can only change numeric fields that exist in the spec (add the field first).');
    const d = vp.distribution;
    if (d.type === 'uniform' && d.min > d.max) err(`${p}.distribution`, 'uniform distribution needs min ≤ max');
    if (d.type === 'normal' && d.min !== undefined && d.max !== undefined && d.min > d.max) err(`${p}.distribution`, 'normal distribution needs min ≤ max');
  });

  // expressions
  const xenv = buildExprEnv(s);
  const tc = (e: Expr, t: 'number' | 'boolean', path: string) => typeCheckExpr(e, t, xenv, path, issues);
  s.objectives.forEach((o, i) => {
    const p = `$.objectives[${i}]`;
    tc(o.expr, 'number', `${p}.expr`);
    if (o.normalize.worst === o.normalize.best) err(`${p}.normalize`, 'normalize.worst and normalize.best must differ');
    else if ((o.goal === 'maximize') !== (o.normalize.best > o.normalize.worst)) {
      warn(`${p}.normalize`, `goal is "${o.goal}" but normalize.best (${o.normalize.best}) is ${o.normalize.best > o.normalize.worst ? 'greater' : 'less'} than worst (${o.normalize.worst})`, 'For maximize use best > worst; for minimize best < worst. Scoring follows normalize.');
    }
  });
  if (s.objectives.reduce((a, o) => a + o.weight, 0) <= 0) err('$.objectives', 'the total objective weight must be greater than 0');
  for (const [k, m] of Object.entries(s.metrics)) tc(m.expr, 'number', `$.metrics.${k}.expr`);
  tc(s.success, 'boolean', '$.success');
  s.penalties.forEach((pn, i) => tc(pn.expr, 'number', `$.penalties[${i}].expr`));
  s.disqualify.forEach((d, i) => {
    tc(d.when, 'boolean', `$.disqualify[${i}].when`);
    if (d.when === true) warn(`$.disqualify[${i}].when`, 'this rule disqualifies every candidate');
  });

  // evaluation-cost budget (DoS guard: nested tag aggregations multiply per-step work)
  const cost = challengeExprCost(s);
  if (cost.total > cost.limit) {
    const top = cost.items[0];
    const lookup = new Map<string, Expr>();
    s.objectives.forEach((o, i) => lookup.set(`$.objectives[${i}].expr`, o.expr));
    for (const [k, m] of Object.entries(s.metrics)) lookup.set(`$.metrics.${k}.expr`, m.expr);
    lookup.set('$.success', s.success);
    s.penalties.forEach((pn, i) => lookup.set(`$.penalties[${i}].expr`, pn.expr));
    s.disqualify.forEach((d, i) => lookup.set(`$.disqualify[${i}].when`, d.when));
    const driver = describeCostDriver(lookup.get(top.path) ?? 0, buildCostEnv(s));
    const fmt = (n: number) => (n >= 1e6 ? n.toExponential(1) : String(Math.round(n)));
    err(top.path,
      `expressions are too expensive to evaluate: estimated ${fmt(cost.total)} cost units per step for all expressions combined (limit ${cost.limit}); `
      + `this one costs ${fmt(top.cost)}${driver ? `, mostly from ${driver}` : ''}`,
      'A tag aggregation multiplies the cost of its argument by the number of tagged objects, and nesting multiplies again. '
      + 'Avoid nested tag aggregations, aggregate over smaller tags, prefer one rule over many near-identical ones, '
      + 'or move work out of per-step rules (disqualify / temporal arguments). See "Evaluation cost" in docs/CHALLENGE_FORMAT.md.');
  }

  // reference genomes (shape only; full genome validation belongs to src/genome)
  s.reference?.genomes?.forEach((g, i) => {
    const gg = g as unknown as Record<string, unknown>;
    if (gg.formatVersion !== 1 || !Array.isArray(gg.parts) || !Array.isArray(gg.joints)) warn(`$.reference.genomes[${i}]`, 'does not look like a format-1 genome (formatVersion/parts/joints)');
  });

  // difficulty levels
  if (s.difficultyLevels && checkLevels && !hasErrors(issues)) {
    s.difficultyLevels.forEach((lv, i) => {
      const p = `$.difficultyLevels[${i}].patch`;
      for (const k of ['formatVersion', 'id', 'difficultyLevels']) {
        if (hasOwn(lv.patch, k)) { err(`${p}.${k}`, `a difficulty patch may not change "${k}"`); return; }
      }
      const patched = applyMergePatch(s, lv.patch) as Record<string, unknown>;
      delete patched.difficultyLevels;
      const r = validateInner(patched, 20, false);
      for (const is of r.issues) {
        if (is.severity !== 'error') continue;
        issues.push({ severity: 'error', path: p, message: `with difficulty "${lv.id}" applied, ${is.path}: ${is.message}`, hint: is.hint });
      }
    });
  }
}

// ───────────────────────────── JSON text entry points ─────────────────────────────

function parseJsonText(text: unknown, maxBytes: number, what: string): { ok: true; value: unknown } | { ok: false; issue: ValidationIssue } {
  if (typeof text !== 'string') return { ok: false, issue: { severity: 'error', path: '$', message: `expected JSON text, got ${typeof text}` } };
  if (text.length > maxBytes || utf8Length(text) > maxBytes) {
    return { ok: false, issue: { severity: 'error', path: '$', message: `${what} is too large (max ${Math.round(maxBytes / 1024)} KiB)`, hint: 'Remove unused objects or reference genomes.' } };
  }
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch (e) {
    return { ok: false, issue: { severity: 'error', path: '$', message: `not valid JSON: ${e instanceof Error ? e.message.slice(0, 200) : 'parse error'}`, hint: 'Check for trailing commas, comments or unquoted keys (JSON does not allow them).' } };
  }
}

/** Parse + validate challenge JSON text. The size limit is enforced before parsing. */
export function parseChallengeJson(text: string, opts: ValidateOptions = {}): ChallengeValidationResult {
  const r = parseJsonText(text, CHALLENGE_LIMITS.maxJsonBytes, 'challenge JSON');
  if (!r.ok) return { ok: false, issues: [r.issue] };
  return validateChallenge(r.value, opts);
}

export interface PackValidationResult {
  /** True when the pack and every challenge in it are valid. */
  ok: boolean;
  /** Present when the pack header is valid; contains only the challenges that passed. */
  pack?: ChallengePack;
  /** Indices (and ids, when readable) of challenges that failed validation. */
  rejected: { index: number; id?: string }[];
  issues: ValidationIssue[];
}

/** Validate an untrusted challenge pack. Never throws. */
export function validatePack(json: unknown, opts: ValidateOptions = {}): PackValidationResult {
  try {
    const ctx = newCtx(opts.maxIssues ?? 500);
    const head = check(CHALLENGE_PACK_HEAD_S, json, '$', ctx);
    if (head === INVALID || hasErrors(ctx.issues)) return { ok: false, rejected: [], issues: ctx.issues };
    const h = head as { packFormatVersion: 1; id: string; title: string; description?: string; author?: string; challenges: unknown[] };
    const issues = ctx.issues;
    const good: ChallengeSpec[] = [];
    const rejected: { index: number; id?: string }[] = [];
    const seen = new Map<string, number>();
    h.challenges.forEach((c, i) => {
      const r = validateChallenge(c, { ...opts, maxIssues: 50 });
      for (const is of r.issues) {
        if (issues.length >= (opts.maxIssues ?? 500)) break;
        issues.push({ ...is, path: is.path.replace(/^\$/, `$.challenges[${i}]`) });
      }
      const rawId = typeof (c as { id?: unknown }).id === 'string' ? ((c as { id: string }).id).slice(0, 64) : undefined;
      if (!r.ok || !r.spec) { rejected.push(rawId !== undefined ? { index: i, id: rawId } : { index: i }); return; }
      const prev = seen.get(r.spec.id);
      if (prev !== undefined) {
        issues.push({ severity: 'error', path: `$.challenges[${i}].id`, message: `duplicate challenge id "${r.spec.id}" (also at challenges[${prev}])` });
        rejected.push({ index: i, id: r.spec.id });
        return;
      }
      seen.set(r.spec.id, i);
      good.push(r.spec);
    });
    const pack: ChallengePack = { packFormatVersion: 1, id: h.id, title: h.title, challenges: good };
    if (h.description !== undefined) pack.description = h.description;
    if (h.author !== undefined) pack.author = h.author;
    return { ok: rejected.length === 0 && !hasErrors(issues), pack, rejected, issues };
  } catch (e) {
    return { ok: false, rejected: [], issues: [{ severity: 'error', path: '$', message: `validation failed: ${e instanceof Error ? e.message.slice(0, 200) : 'unknown error'}` }] };
  }
}

export function parsePackJson(text: string, opts: ValidateOptions = {}): PackValidationResult {
  const r = parseJsonText(text, PACK_MAX_JSON_BYTES, 'challenge pack JSON');
  if (!r.ok) return { ok: false, rejected: [], issues: [r.issue] };
  return validatePack(r.value, opts);
}
