/**
 * Compiles a checked expression ONCE into a tree of closures. Evaluation does
 * no string dispatch and no allocation: entity reference strings, region
 * geometry, tag member lists and target-path samples are all resolved at
 * compile time. Temporal operators register an `update` callback that the
 * tracker runs once per scored step (children before parents).
 *
 * Every numeric result passes through `fin`, which replaces NaN/±Infinity
 * with 0 and counts the replacement in `rt.nonFinite`.
 */
import { CHALLENGE_LIMITS, type ChallengeSpec, type Expr, type ExprNode, type Kinematics, type MachineMeasure, type RegionSpec, type WorldProbe } from '../../core';
import type { ValidationIssue } from '../util';
import { checkExprStructure, typeCheckExpr, type ExprEnv } from './check';
import { buildCostEnv, exprCost } from './cost';
import { INVALID, type VCtx } from '../dsl';
import { OPS, type ValType } from './ops';
import { buildPathGeometry, type TargetPath } from './paths';
import { DEFS } from '../specSchema';

export type NumFn = () => number;
export type BoolFn = () => boolean;
type Fn = NumFn | BoolFn;

/** Mutable evaluation context shared by all closures of one tracker. */
export interface ExprRuntime {
  probe: WorldProbe;
  /** Current "$item" entity ref inside tag aggregations. */
  item: string;
  /** Count of NaN/Infinity values replaced by 0. */
  nonFinite: number;
}

export interface CompileScope {
  rt: ExprRuntime;
  spec: ChallengeSpec;
  /** Per-step updaters of temporal operators, in dependency order. */
  updaters: (() => void)[];
  resetters: (() => void)[];
  regions: Map<string, RegionSpec>;
  tagRefs: Map<string, string[]>;
}

const ZERO_KIN: Kinematics = { x: 0, y: 0, angle: 0, vx: 0, vy: 0, omega: 0 };

/** A probe that reports nothing; used before the first step. */
export const NULL_PROBE: WorldProbe = {
  time: 0, dt: 0,
  objectsWithTag: () => [],
  kinematics: () => null,
  mass: () => 0,
  bounds: () => null,
  inRegion: () => false,
  fractionInRegion: () => 0,
  touching: () => false,
  contactForce: () => 0,
  jointPosition: () => 0,
  jointSpeed: () => 0,
  broken: () => false,
  measure: () => 0,
};
void ZERO_KIN;

export function buildExprEnv(spec: ChallengeSpec): ExprEnv {
  const tags = new Set<string>();
  for (const o of spec.objects ?? []) for (const t of o.tags ?? []) tags.add(t);
  return {
    objects: new Set((spec.objects ?? []).map((o) => o.id)),
    tags,
    regions: new Set((spec.regions ?? []).map((r) => r.id)),
    joints: new Set((spec.joints ?? []).map((j) => j.id)),
    mounts: new Set((spec.mounts ?? []).map((m) => m.id)),
  };
}

export function createScope(spec: ChallengeSpec): CompileScope {
  const tagRefs = new Map<string, string[]>();
  for (const o of spec.objects ?? []) {
    for (const t of o.tags ?? []) {
      let l = tagRefs.get(t);
      if (!l) { l = []; tagRefs.set(t, l); }
      l.push(`object:${o.id}`);
    }
  }
  return {
    rt: { probe: NULL_PROBE, item: '', nonFinite: 0 },
    spec,
    updaters: [],
    resetters: [],
    regions: new Map((spec.regions ?? []).map((r) => [r.id, r])),
    tagRefs,
  };
}

function constantValue(name: string, spec: ChallengeSpec): number {
  const g = spec.world.gravity;
  const b = spec.world.bounds;
  switch (name) {
    case 'gravityX': return g.x;
    case 'gravityY': return g.y;
    case 'gravity': return Math.hypot(g.x, g.y);
    case 'duration': return spec.simulation.duration;
    case 'timestep': return spec.simulation.timestep;
    case 'settleTime': return spec.simulation.settleTime;
    case 'boundsMinX': return b.min.x;
    case 'boundsMinY': return b.min.y;
    case 'boundsMaxX': return b.max.x;
    case 'boundsMaxY': return b.max.y;
    case 'pi': return Math.PI;
    default: return 0;
  }
}

/** Compile a CHECKED expression into a closure. Throws only on internal inconsistency. */
export function compileNode(e: Expr, sc: CompileScope): Fn {
  const rt = sc.rt;
  const fin = (v: number): number => {
    if (v - v === 0) return v;
    rt.nonFinite++;
    return 0;
  };
  if (typeof e === 'number') { const c = e; return () => c; }
  if (typeof e === 'boolean') { const c = e; return () => c; }
  const n = e as ExprNode;
  const kids: Fn[] = (n.args ?? []).map((a) => compileNode(a, sc));
  const N = kids as NumFn[];
  const B = kids as BoolFn[];
  const a = N[0], b = N[1], c = N[2];
  const P = n as Record<string, unknown>;
  const refParam = (name: string): { item: boolean; s: string } => {
    const s = P[name] as string;
    return { item: s === '$item', s };
  };

  switch (n.op) {
    // ── arithmetic ──
    case 'add':
      if (N.length === 2) return () => fin(a() + b());
      return () => { let s = 0; for (let i = 0; i < N.length; i++) s += N[i](); return fin(s); };
    case 'sub': return () => fin(a() - b());
    case 'mul':
      if (N.length === 2) return () => fin(a() * b());
      return () => { let s = 1; for (let i = 0; i < N.length; i++) s *= N[i](); return fin(s); };
    case 'div': {
      const z = typeof P.ifZero === 'number' ? P.ifZero : 0;
      return () => { const d = b(); return Math.abs(d) < 1e-12 ? z : fin(a() / d); };
    }
    case 'neg': return () => 0 - a();
    case 'abs': return () => Math.abs(a());
    case 'min': return () => { let m = N[0](); for (let i = 1; i < N.length; i++) { const v = N[i](); if (v < m) m = v; } return m; };
    case 'max': return () => { let m = N[0](); for (let i = 1; i < N.length; i++) { const v = N[i](); if (v > m) m = v; } return m; };
    case 'clamp': return () => { const x = a(), lo = b(), hi = c(); return x < lo ? lo : x > hi ? hi : x; };
    case 'pow': return () => {
      const base = a();
      let ex = b();
      if (ex > 16) ex = 16; else if (ex < -16) ex = -16;
      if (base < 0 && !Number.isInteger(ex)) return 0;
      if (base === 0 && ex < 0) return 0;
      const r = fin(Math.pow(base, ex));
      return r > 1e12 ? 1e12 : r < -1e12 ? -1e12 : r;
    };
    case 'sqrt': return () => { const x = a(); return x > 0 ? Math.sqrt(x) : 0; };
    case 'sign': return () => { const x = a(); return x > 0 ? 1 : x < 0 ? -1 : 0; };
    case 'lerp': return () => { const x = a(); return fin(x + (b() - x) * c()); };
    case 'mod': return () => { const d = b(); if (d === 0) return 0; const r = a() % d; return fin(r !== 0 && (r < 0) !== (d < 0) ? r + d : r); };
    case 'hypot': return () => fin(Math.hypot(a(), b()));
    case 'num': { const f = B[0]; return () => (f() ? 1 : 0); }
    // ── comparisons & logic ──
    case 'lt': return () => a() < b();
    case 'le': return () => a() <= b();
    case 'gt': return () => a() > b();
    case 'ge': return () => a() >= b();
    case 'eq': { const tol = typeof P.tol === 'number' ? P.tol : 1e-9; return () => Math.abs(a() - b()) <= tol; }
    case 'ne': { const tol = typeof P.tol === 'number' ? P.tol : 1e-9; return () => Math.abs(a() - b()) > tol; }
    case 'between': return () => { const x = a(); return x >= b() && x <= c(); };
    case 'and': return () => { for (let i = 0; i < B.length; i++) if (!B[i]()) return false; return true; };
    case 'or': return () => { for (let i = 0; i < B.length; i++) if (B[i]()) return true; return false; };
    case 'not': { const f = B[0]; return () => !f(); }
    case 'if': { const cond = B[0], t = kids[1], f = kids[2]; return (() => (cond() ? t() : f())) as Fn; }
    // ── world ──
    case 'time': return () => fin(rt.probe.time);
    case 'const': { const v = constantValue(P.name as string, sc.spec); return () => v; }
    case 'posX': case 'posY': case 'angle': case 'velX': case 'velY': case 'speed': case 'omega': {
      const r = refParam('ref');
      const s = r.s;
      const item = r.item;
      switch (n.op) {
        case 'posX': return () => { const k = rt.probe.kinematics(item ? rt.item : s); return k ? fin(k.x) : 0; };
        case 'posY': return () => { const k = rt.probe.kinematics(item ? rt.item : s); return k ? fin(k.y) : 0; };
        case 'angle': return () => { const k = rt.probe.kinematics(item ? rt.item : s); return k ? fin(k.angle) : 0; };
        case 'velX': return () => { const k = rt.probe.kinematics(item ? rt.item : s); return k ? fin(k.vx) : 0; };
        case 'velY': return () => { const k = rt.probe.kinematics(item ? rt.item : s); return k ? fin(k.vy) : 0; };
        case 'speed': return () => { const k = rt.probe.kinematics(item ? rt.item : s); return k ? fin(Math.hypot(k.vx, k.vy)) : 0; };
        default: return () => { const k = rt.probe.kinematics(item ? rt.item : s); return k ? fin(k.omega) : 0; };
      }
    }
    case 'mass': { const { item, s } = refParam('ref'); return () => fin(rt.probe.mass(item ? rt.item : s)); }
    case 'bounds': {
      const { item, s } = refParam('ref');
      const side = P.side as string;
      const i0: number = side === 'minX' ? 0 : side === 'minY' ? 1 : side === 'maxX' ? 2 : side === 'maxY' ? 3 : -1;
      if (i0 >= 0) return () => { const bb = rt.probe.bounds(item ? rt.item : s) as number[] | null; return bb ? fin(bb[i0]) : 0; };
      if (side === 'width') return () => { const bb = rt.probe.bounds(item ? rt.item : s); return bb ? fin(bb[2] - bb[0]) : 0; };
      return () => { const bb = rt.probe.bounds(item ? rt.item : s); return bb ? fin(bb[3] - bb[1]) : 0; };
    }
    case 'distance': {
      const A = refParam('a'), Bp = refParam('b');
      const axis = (P.axis as string | undefined) ?? 'xy';
      return () => {
        const ka = rt.probe.kinematics(A.item ? rt.item : A.s);
        const kb = rt.probe.kinematics(Bp.item ? rt.item : Bp.s);
        if (!ka || !kb) return 0;
        if (axis === 'x') return fin(Math.abs(ka.x - kb.x));
        if (axis === 'y') return fin(Math.abs(ka.y - kb.y));
        return fin(Math.hypot(ka.x - kb.x, ka.y - kb.y));
      };
    }
    case 'distanceToRegion': {
      const { item, s } = refParam('ref');
      const reg = sc.regions.get(P.region as string)!;
      const regRef = `region:${reg.id}`;
      const shape = reg.shape;
      const hw = shape.type === 'box' ? shape.width / 2 : 0;
      const hh = shape.type === 'box' ? shape.height / 2 : 0;
      const rad = shape.type === 'circle' ? shape.radius : 0;
      const isBox = shape.type === 'box';
      return () => {
        const k = rt.probe.kinematics(item ? rt.item : s);
        if (!k) return 0;
        const kr = rt.probe.kinematics(regRef);
        const cx = kr ? kr.x : reg.pose.x, cy = kr ? kr.y : reg.pose.y, ang = kr ? kr.angle : reg.pose.angle;
        const dx = k.x - cx, dy = k.y - cy;
        if (!isBox) return fin(Math.max(0, Math.hypot(dx, dy) - rad));
        const co = Math.cos(ang), si = Math.sin(ang);
        const lx = dx * co + dy * si, ly = -dx * si + dy * co;
        const ex = Math.max(Math.abs(lx) - hw, 0), ey = Math.max(Math.abs(ly) - hh, 0);
        return fin(Math.hypot(ex, ey));
      };
    }
    case 'inRegion': { const { item, s } = refParam('ref'); const rg = P.region as string; return () => rt.probe.inRegion(item ? rt.item : s, rg); }
    case 'fractionInRegion': { const { item, s } = refParam('ref'); const rg = P.region as string; return () => fin(rt.probe.fractionInRegion(item ? rt.item : s, rg)); }
    case 'touching': { const A = refParam('a'), Bp = refParam('b'); return () => rt.probe.touching(A.item ? rt.item : A.s, Bp.item ? rt.item : Bp.s); }
    case 'contactForce': { const A = refParam('a'), Bp = refParam('b'); return () => fin(rt.probe.contactForce(A.item ? rt.item : A.s, Bp.item ? rt.item : Bp.s)); }
    case 'jointPosition': { const j = P.joint as string; return () => fin(rt.probe.jointPosition(j)); }
    case 'jointSpeed': { const j = P.joint as string; return () => fin(rt.probe.jointSpeed(j)); }
    case 'broken': { const { item, s } = refParam('ref'); return () => rt.probe.broken(item ? rt.item : s); }
    case 'measure': { const m = P.name as MachineMeasure; return () => fin(rt.probe.measure(m)); }
    // ── tag aggregation ──
    case 'tagCount': case 'tagSum': case 'tagMean': case 'tagMin': case 'tagMax': case 'tagAll': case 'tagAny': {
      const items = sc.tagRefs.get(P.tag as string) ?? [];
      const L = items.length;
      const f = kids[0];
      switch (n.op) {
        case 'tagCount': {
          if (!f) return () => L;
          const g = f as BoolFn;
          return () => { const sv = rt.item; let cnt = 0; for (let i = 0; i < L; i++) { rt.item = items[i]; if (g()) cnt++; } rt.item = sv; return cnt; };
        }
        case 'tagSum': case 'tagMean': {
          const g = f as NumFn;
          const mean = n.op === 'tagMean';
          return () => {
            if (L === 0) return 0;
            const sv = rt.item; let sum = 0;
            for (let i = 0; i < L; i++) { rt.item = items[i]; sum += g(); }
            rt.item = sv;
            return fin(mean ? sum / L : sum);
          };
        }
        case 'tagMin': case 'tagMax': {
          const g = f as NumFn;
          const isMin = n.op === 'tagMin';
          return () => {
            if (L === 0) return 0;
            const sv = rt.item; let m = isMin ? Infinity : -Infinity;
            for (let i = 0; i < L; i++) { rt.item = items[i]; const v = g(); if (isMin ? v < m : v > m) m = v; }
            rt.item = sv;
            return fin(m);
          };
        }
        case 'tagAll': {
          const g = f as BoolFn;
          return () => { if (L === 0) return false; const sv = rt.item; let r = true; for (let i = 0; i < L && r; i++) { rt.item = items[i]; r = g(); } rt.item = sv; return r; };
        }
        default: {
          const g = f as BoolFn;
          return () => { const sv = rt.item; let r = false; for (let i = 0; i < L && !r; i++) { rt.item = items[i]; r = g(); } rt.item = sv; return r; };
        }
      }
    }
  }
  return compileTemporal(n, kids, sc, fin);
}

function compileTemporal(n: ExprNode, kids: Fn[], sc: CompileScope, fin: (v: number) => number): Fn {
  const rt = sc.rt;
  const P = n as Record<string, unknown>;
  const a = kids[0] as NumFn;
  const cnd = kids[0] as BoolFn;
  const reg = (update: () => void, reset: () => void) => { sc.updaters.push(update); sc.resetters.push(reset); };

  switch (n.op) {
    case 'final': {
      let v = 0, has = false;
      reg(() => { v = a(); has = true; }, () => { v = 0; has = false; });
      return () => (has ? v : a());
    }
    case 'initial': {
      let v = 0, has = false;
      reg(() => { if (!has) { v = a(); has = true; } }, () => { v = 0; has = false; });
      return () => (has ? v : a());
    }
    case 'delta': {
      let v0 = 0, v1 = 0, has = false;
      reg(() => { const v = a(); if (!has) { v0 = v; has = true; } v1 = v; }, () => { v0 = v1 = 0; has = false; });
      return () => (has ? fin(v1 - v0) : 0);
    }
    case 'maxOver': case 'minOver': {
      const isMax = n.op === 'maxOver';
      let m = 0, has = false;
      reg(() => { const v = a(); if (!has || (isMax ? v > m : v < m)) { m = v; has = true; } }, () => { m = 0; has = false; });
      return () => (has ? m : a());
    }
    case 'meanOver': case 'integral': case 'rms': {
      let sum = 0, sq = 0, cnt = 0, integ = 0;
      reg(() => { const v = a(); sum += v; sq += v * v; cnt++; integ += v * rt.probe.dt; }, () => { sum = sq = integ = 0; cnt = 0; });
      if (n.op === 'meanOver') return () => (cnt ? fin(sum / cnt) : a());
      if (n.op === 'integral') return () => fin(integ);
      return () => (cnt ? fin(Math.sqrt(sq / cnt)) : Math.abs(a()));
    }
    case 'variance': case 'std': {
      // Welford
      let mean = 0, m2 = 0, cnt = 0;
      reg(() => { const v = a(); cnt++; const d = v - mean; mean += d / cnt; m2 += d * (v - mean); }, () => { mean = m2 = 0; cnt = 0; });
      if (n.op === 'variance') return () => (cnt ? fin(Math.max(0, m2 / cnt)) : 0);
      return () => (cnt ? fin(Math.sqrt(Math.max(0, m2 / cnt))) : 0);
    }
    case 'valueAt': {
      const t = P.t as number;
      let v = 0, has = false, captured = false;
      reg(() => { if (!captured) { v = a(); has = true; if (rt.probe.time >= t - 1e-9) captured = true; } }, () => { v = 0; has = captured = false; });
      return () => (has ? v : a());
    }
    case 'timeWhere': {
      let s = 0;
      reg(() => { if (cnd()) s += rt.probe.dt; }, () => { s = 0; });
      return () => fin(s);
    }
    case 'fractionWhere': {
      let yes = 0, cnt = 0;
      reg(() => { cnt++; if (cnd()) yes++; }, () => { yes = cnt = 0; });
      return () => (cnt ? yes / cnt : 0);
    }
    case 'firstTime': case 'lastTime': {
      const first = n.op === 'firstTime';
      const never = typeof P.never === 'number' ? P.never : first ? sc.spec.simulation.duration : 0;
      let v = never, found = false;
      reg(() => { if ((first && found) || !cnd()) return; v = rt.probe.time; found = true; }, () => { v = never; found = false; });
      return () => fin(v);
    }
    case 'heldFor': case 'longestStreak': {
      const need = (P.seconds as number | undefined) ?? 0;
      const eps = 1e-6 * Math.max(1, need);
      let streak = 0, best = 0, latched = false;
      reg(() => {
        if (cnd()) { streak += rt.probe.dt; if (streak > best) best = streak; if (streak >= need - eps) latched = true; } else streak = 0;
      }, () => { streak = best = 0; latched = false; });
      if (n.op === 'heldFor') return () => latched;
      return () => fin(best);
    }
    case 'eventCount': {
      let prev = false, has = false, count = 0;
      reg(() => { const v = cnd(); if (has && v && !prev) count++; prev = v; has = true; }, () => { prev = has = false; count = 0; });
      return () => count;
    }
    case 'ever': {
      let v = false;
      reg(() => { if (!v && cnd()) v = true; }, () => { v = false; });
      return () => v;
    }
    case 'always': {
      let v = true, cnt = 0;
      reg(() => { cnt++; if (v && !cnd()) v = false; }, () => { v = true; cnt = 0; });
      return () => cnt > 0 && v;
    }
    case 'sequence': {
      const B = kids as BoolFn[];
      let k = 0;
      reg(() => { if (k < B.length && B[k]()) k++; }, () => { k = 0; });
      return () => k >= B.length;
    }
    case 'pathLength': {
      const s = P.ref as string;
      let len = 0, px = 0, py = 0, has = false;
      reg(() => {
        const kk = rt.probe.kinematics(s);
        if (!kk) { has = false; return; }
        if (has) { const d = Math.hypot(kk.x - px, kk.y - py); if (d - d === 0) len += d; else rt.nonFinite++; }
        px = kk.x; py = kk.y; has = true;
      }, () => { len = 0; has = false; });
      return () => fin(len);
    }
    case 'trackingError': {
      const s = P.ref as string;
      const geom = buildPathGeometry(P.path as TargetPath);
      const timed = P.mode === 'timed';
      const metric = (P.metric as string | undefined) ?? 'mean';
      const period = (P.period as number | undefined) ?? sc.spec.simulation.duration;
      const loop = P.loop !== false;
      const tgt = new Float64Array(2);
      let sum = 0, sq = 0, mx = 0, cnt = 0;
      reg(() => {
        const kk = rt.probe.kinematics(s);
        if (!kk) return;
        let err: number;
        if (timed) {
          let u = rt.probe.time / period;
          u = loop ? u - Math.floor(u) : u;
          geom.pointAt(u, tgt);
          err = Math.hypot(kk.x - tgt[0], kk.y - tgt[1]);
        } else err = geom.distance(kk.x, kk.y);
        if (!(err - err === 0)) { rt.nonFinite++; return; }
        sum += err; sq += err * err; if (err > mx) mx = err; cnt++;
      }, () => { sum = sq = mx = 0; cnt = 0; });
      if (metric === 'max') return () => mx;
      if (metric === 'rms') return () => (cnt ? fin(Math.sqrt(sq / cnt)) : 0);
      return () => (cnt ? fin(sum / cnt) : 0);
    }
    case 'pathCoverage': {
      const s = P.ref as string;
      const geom = buildPathGeometry(P.path as TargetPath);
      const bins = (P.bins as number | undefined) ?? 32;
      const tol = P.tolerance as number;
      const tol2 = tol * tol;
      const bx = new Float64Array(bins), by = new Float64Array(bins);
      const tmp = new Float64Array(2);
      for (let i = 0; i < bins; i++) { geom.pointAt((i + 0.5) / bins, tmp); bx[i] = tmp[0]; by[i] = tmp[1]; }
      const visited = new Uint8Array(bins);
      let count = 0;
      reg(() => {
        if (count === bins) return;
        const kk = rt.probe.kinematics(s);
        if (!kk) return;
        for (let i = 0; i < bins; i++) {
          if (visited[i]) continue;
          const dx = kk.x - bx[i], dy = kk.y - by[i];
          if (dx * dx + dy * dy <= tol2) { visited[i] = 1; count++; }
        }
      }, () => { visited.fill(0); count = 0; });
      return () => count / bins;
    }
  }
  throw new Error(`internal: no compiler for operator "${n.op}"`);
}

// ───────────────────────────── standalone evaluator ─────────────────────────────

export interface CompiledExpression {
  readonly type: ValType;
  /** Advance temporal accumulators by one scored step. */
  step(probe: WorldProbe): void;
  /** Current value (temporal operators report their running value). */
  value(probe?: WorldProbe): number | boolean;
  reset(): void;
  /** NaN/Infinity values replaced by 0 so far. */
  readonly nonFinite: number;
}

/**
 * Validate, type-check and compile a single expression against a challenge
 * (for editors, previews and tests). Untrusted input is fine.
 */
export function compileExpression(
  raw: unknown, spec: ChallengeSpec, expected: ValType | null = null,
): { ok: true; compiled: CompiledExpression; issues: ValidationIssue[] } | { ok: false; issues: ValidationIssue[] } {
  const ctx: VCtx = { issues: [], defs: DEFS, maxIssues: 100, checkExpr: checkExprStructure };
  const clean = checkExprStructure(raw, '$', ctx);
  if (clean === INVALID || ctx.issues.some((i) => i.severity === 'error')) return { ok: false, issues: ctx.issues };
  const t = typeCheckExpr(clean as Expr, expected, buildExprEnv(spec), '$', ctx.issues);
  if (!t) return { ok: false, issues: ctx.issues };
  const cost = exprCost(clean as Expr, buildCostEnv(spec));
  if (cost > CHALLENGE_LIMITS.maxExprCost) {
    ctx.issues.push({ severity: 'error', path: '$', message: `expression is too expensive to evaluate (≈ ${Math.round(Math.min(cost, 1e12))} cost units per step, limit ${CHALLENGE_LIMITS.maxExprCost})`,
      hint: 'Nested tag aggregations multiply their cost by the tag sizes; avoid nesting or use smaller tags.' });
    return { ok: false, issues: ctx.issues };
  }
  const sc = createScope(spec);
  const fn = compileNode(clean as Expr, sc);
  const ups = sc.updaters;
  const compiled: CompiledExpression = {
    type: t,
    step(probe) { sc.rt.probe = probe; for (let i = 0; i < ups.length; i++) ups[i](); },
    value(probe) { if (probe) sc.rt.probe = probe; return fn(); },
    reset() { for (const r of sc.resetters) r(); sc.rt.nonFinite = 0; },
    get nonFinite() { return sc.rt.nonFinite; },
  };
  return { ok: true, compiled, issues: ctx.issues };
}
