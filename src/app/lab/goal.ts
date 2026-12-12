/**
 * Plain-language GOAL of a challenge, derived from its ChallengeSpec (and, for the live
 * status, from one EvalResult). Nothing is written per challenge: every sentence is built
 * from the success expression tree, the objects, regions, objectives and limits the spec
 * already carries. Pure functions: no DOM, no eval / Function, no randomness.
 */
import { splitSuccessTerms } from '@/challenge';
import {
  CONTROLLER_KINDS, DISQUALIFIED_FITNESS, JOINT_KINDS, PART_KINDS,
  type BuildSpec, type ChallengeSpec, type EvalResult, type EventSpec, type Expr, type ExprNode,
  type MachineMeasure, type RegionSpec, type SuccessCondition, type VariationSpec,
} from '@/core';
import { fmtFit } from '../format';
import { INTEGRITY_TEXT } from './explain';
import { isPartial, PARTIAL_KEY, PARTIAL_LABEL } from './candidateStatus';

// ───────────────────────────── small helpers ─────────────────────────────

const list = <T,>(x: T[] | undefined | null): T[] => (Array.isArray(x) ? x : []);
const isNode = (e: unknown): e is ExprNode => typeof e === 'object' && e !== null && typeof (e as ExprNode).op === 'string';
const argsOf = (e: ExprNode): Expr[] => list(e.args);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const cap = (s: string): string => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
/** "Crate" → "crate" for use mid-sentence; acronym-led names such as "L-bracket" are kept. */
const lowerWord = (s: string): string => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);
const withUnit = (s: string, u: string): string => (u ? `${s} ${u}` : s);

/** Compact number for prose: 1.5 → "1.5", 1200 → "1200", 0.25 → "0.25". */
export function fmtNum(v: number): string {
  if (!Number.isFinite(v)) return String(v);
  const a = Math.abs(v);
  if (a === 0) return '0';
  let s: string;
  if (a >= 100) s = v.toFixed(0);
  else if (a >= 10) s = v.toFixed(1);
  else if (a >= 0.01) s = v.toFixed(2);
  else s = v.toPrecision(2);
  if (s.includes('.')) s = s.replace(/\.?0+$/, '');
  return s.replace('-', '−');
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ───────────────────────────── context & names ─────────────────────────────

interface Ctx { spec: ChallengeSpec; /** how `$item` (each object of a tag) is named */ item?: string }

const ROLE_WORD: Record<RegionSpec['role'], string> = { start: 'start', target: 'target', forbidden: 'forbidden', checkpoint: 'checkpoint', info: 'information' };

/** "Crate (20 kg)" → "crate": the mass in brackets is shown elsewhere (build limits). */
function objectName(ctx: Ctx, id: string): string {
  const o = list(ctx.spec.objects).find((x) => x.id === id);
  const raw = str(o?.label).trim() || id.replace(/[-_]+/g, ' ');
  const bare = raw.replace(/\s*\([^)]*\)\s*$/, '').trim() || raw;
  return `the ${lowerWord(bare)}`;
}

function regionName(ctx: Ctx, id: string): string {
  const r = list(ctx.spec.regions).find((x) => x.id === id);
  if (!r) return `the “${id}” zone`;
  const label = str(r.label).trim();
  return label ? `the “${label}”` : `the ${ROLE_WORD[r.role] ?? 'marked'} zone`;
}

function mountName(ctx: Ctx, id: string): string {
  const m = list(ctx.spec.mounts).find((x) => x.id === id);
  return `the ${lowerWord(str(m?.label).trim() || id.replace(/[-_]+/g, ' '))}`;
}

/** Entity reference ("machine", "object:<id>", "tag:<tag>", "region:<id>", "$item", …) as a noun phrase. */
function entity(ref: unknown, ctx: Ctx): string {
  const r = str(ref);
  if (r === 'machine') return 'the machine';
  if (r === 'terrain') return 'the ground';
  if (r === '$item') return ctx.item ?? 'each object';
  const i = r.indexOf(':');
  const kind = i < 0 ? r : r.slice(0, i);
  const id = i < 0 ? '' : r.slice(i + 1);
  switch (kind) {
    case 'object': return objectName(ctx, id);
    case 'tag': return `the ${id} objects`;
    case 'region': return regionName(ctx, id);
    case 'mount': return mountName(ctx, id);
    case 'joint': return `joint “${id}”`;
    default: return r ? lowerWord(r) : 'an object';
  }
}

/** "<subject> is <verb>" — tags are plural subjects ("any cargo object is broken"). */
function subjectIs(ref: unknown, ctx: Ctx, verb: string): string {
  const r = str(ref);
  if (r.startsWith('tag:')) return `any ${r.slice(4)} object is ${verb}`;
  return `${entity(ref, ctx)} is ${verb}`;
}

// ───────────────────────────── numeric terms ─────────────────────────────

interface Term { text: string; unit: string }

const ENT_PROP: Record<string, [string, string]> = {
  posX: ['x position of', 'm'], posY: ['height of', 'm'], angle: ['angle of', 'rad'],
  velX: ['horizontal speed of', 'm/s'], velY: ['vertical speed of', 'm/s'], speed: ['speed of', 'm/s'],
  omega: ['spin of', 'rad/s'], mass: ['mass of', 'kg'],
};
const BOUNDS_SIDE: Record<string, string> = { minX: 'left edge of', maxX: 'right edge of', minY: 'bottom of', maxY: 'top of', width: 'width of', height: 'height of' };
const CONST_TEXT: Record<string, [string, string]> = {
  gravityX: ['horizontal gravity', 'm/s²'], gravityY: ['gravity', 'm/s²'], gravity: ['gravity strength', 'm/s²'],
  duration: ['run length', 's'], timestep: ['time step', 's'], settleTime: ['settling time', 's'],
  boundsMinX: ['left world edge', 'm'], boundsMaxX: ['right world edge', 'm'],
  boundsMinY: ['bottom world edge', 'm'], boundsMaxY: ['top world edge', 'm'], pi: ['π', ''],
};
/** Machine measurements: readable label and unit. */
export const MEASURE_TEXT: Record<MachineMeasure, [string, string]> = {
  mass: ['machine mass', 'kg'], partCount: ['part count', ''], jointCount: ['joint count', ''], motorCount: ['motor count', ''],
  springCount: ['spring count', ''], materialArea: ['material area', 'm²'], complexity: ['complexity', ''],
  energyUsed: ['energy used', 'J'], workDone: ['work done', 'J'], power: ['power', 'W'], peakPower: ['peak power', 'W'],
  kineticEnergy: ['kinetic energy', 'J'], potentialEnergy: ['potential energy', 'J'], elasticEnergy: ['elastic energy', 'J'],
  maxSpeed: ['top speed', 'm/s'], maxAcceleration: ['peak acceleration', 'm/s²'],
  comX: ['centre of mass x', 'm'], comY: ['centre of mass height', 'm'], comVx: ['centre of mass x speed', 'm/s'], comVy: ['centre of mass vertical speed', 'm/s'],
  minX: ['left edge', 'm'], maxX: ['right edge', 'm'], minY: ['lowest point', 'm'], maxY: ['highest point', 'm'],
  uprightness: ['uprightness', ''], brokenJoints: ['broken joints', ''], activeMotors: ['active motors', ''],
  peakJointForce: ['peak joint force', 'N'], groundContacts: ['ground contacts', ''], maxPenetration: ['overlap', 'm'],
  driveWork: ['work put in by the input shaft', 'J'], drivePower: ['input shaft power', 'W'],
};

const CMP_VERB: Record<string, string> = { lt: 'is below', le: 'is at most', gt: 'is above', ge: 'is at least', eq: 'equals', ne: 'is not' };
const NEGATED: Record<string, string> = { lt: 'ge', le: 'gt', gt: 'le', ge: 'lt', eq: 'ne', ne: 'eq' };

/** |wrap(angle + π) − π|: the tilt of a body away from level (the form used by the built-in tilt checks). */
function tiltSubject(e: ExprNode): ExprNode | null {
  const s = argsOf(e)[0];
  if (!isNode(s) || s.op !== 'sub') return null;
  const [m, p] = argsOf(s);
  if (p !== undefined && !(isNode(p) && p.op === 'const' && p.name === 'pi')) return null;
  if (!isNode(m) || m.op !== 'mod') return null;
  const add = argsOf(m)[0];
  if (!isNode(add) || add.op !== 'add') return null;
  const ang = argsOf(add)[0];
  return isNode(ang) && ang.op === 'angle' ? ang : null;
}

/** Longest rendered operand before it is replaced by a generic name (keeps sentences readable). */
const MAX_TERM = 150;

function term(e: Expr, ctx: Ctx): Term {
  if (typeof e === 'number') return { text: fmtNum(e), unit: '' };
  if (typeof e === 'boolean') return { text: e ? 'true' : 'false', unit: '' };
  if (!isNode(e)) return { text: 'a value', unit: '' };
  // a term the challenge already names as a measurement reads as that measurement
  if (ctx.spec.metrics) {
    const key = JSON.stringify(e);
    for (const m of Object.values(ctx.spec.metrics)) {
      if (JSON.stringify(m.expr) === key) return { text: lowerWord(str(m.label)), unit: str(m.unit) };
    }
  }
  const t0 = termBody(e, ctx);
  return t0.text.length > MAX_TERM ? { text: 'a derived measurement', unit: t0.unit } : t0;
}

function termBody(e: ExprNode, ctx: Ctx): Term {
  const a = argsOf(e);
  const t = (i: number): Term => term(a[i] ?? 0, ctx);
  const sub = (i: number): string => (isNode(a[i]) ? `(${t(i).text})` : t(i).text);
  const unitOf = (i: number): string => t(i).unit;
  const pair = (text: string, unit: string): Term => ({ text, unit });

  if (ENT_PROP[e.op]) {
    const [label, unit] = ENT_PROP[e.op];
    return pair(`${label} ${entity(e.ref, ctx)}`, unit);
  }
  switch (e.op) {
    case 'time': return pair('time', 's');
    case 'const': { const [label, unit] = CONST_TEXT[str(e.name)] ?? [str(e.name) || 'constant', '']; return pair(label, unit); }
    case 'bounds': return pair(`${BOUNDS_SIDE[str(e.side)] ?? str(e.side)} ${entity(e.ref, ctx)}`, 'm');
    case 'distance': {
      const axis = str(e.axis);
      const word = axis === 'x' ? 'horizontal gap between' : axis === 'y' ? 'vertical gap between' : 'distance between';
      return pair(`${word} ${entity(e.a, ctx)} and ${entity(e.b, ctx)}`, 'm');
    }
    case 'distanceToRegion': return pair(`distance from ${entity(e.ref, ctx)} to ${regionName(ctx, str(e.region))}`, 'm');
    case 'fractionInRegion': return pair(`share of ${entity(e.ref, ctx)} inside ${regionName(ctx, str(e.region))}`, '');
    case 'contactForce': return pair(`contact force between ${entity(e.a, ctx)} and ${entity(e.b, ctx)}`, 'N');
    case 'jointPosition': return pair(`position of joint “${str(e.joint)}”`, '');
    case 'jointSpeed': return pair(`speed of joint “${str(e.joint)}”`, '');
    case 'measure': { const [label, unit] = MEASURE_TEXT[str(e.name) as MachineMeasure] ?? [str(e.name), '']; return pair(label, unit); }
    case 'add': return pair(a.map((_, i) => sub(i)).join(' + '), a.map((_, i) => unitOf(i)).find(Boolean) ?? '');
    case 'sub': return pair(`${sub(0)} − ${sub(1)}`, unitOf(0));
    case 'mul': return pair(a.map((_, i) => sub(i)).join(' × '), '');
    case 'div': return pair(`${sub(0)} ÷ ${sub(1)}`, typeof a[1] === 'number' ? unitOf(0) : '');
    case 'neg': return pair(`−${sub(0)}`, unitOf(0));
    case 'abs': {
      const tilt = tiltSubject(e);
      if (tilt) return pair(`tilt of ${entity((tilt as ExprNode).ref, ctx)}`, 'rad');
      return pair(`|${t(0).text}|`, unitOf(0));
    }
    case 'min': return pair(`smaller of ${a.map((_, i) => t(i).text).join(' and ')}`, unitOf(0));
    case 'max': return pair(`larger of ${a.map((_, i) => t(i).text).join(' and ')}`, unitOf(0));
    case 'clamp': return pair(`${t(0).text} kept within ${t(1).text} to ${t(2).text}`, unitOf(0));
    case 'pow': return pair(`${sub(0)}^${sub(1)}`, '');
    case 'sqrt': return pair(`√${sub(0)}`, '');
    case 'sign': return pair(`sign of ${t(0).text}`, '');
    case 'lerp': return pair(`${t(0).text} blended toward ${t(1).text} by ${t(2).text}`, unitOf(0));
    case 'mod': return pair(`${sub(0)} mod ${sub(1)}`, unitOf(0));
    case 'hypot': return pair(`√(${t(0).text}² + ${t(1).text}²)`, unitOf(0));
    case 'num': return pair(`1 if ${sentence(a[0] ?? true, ctx)}, else 0`, '');
    case 'if': return pair(`${t(1).text} if ${sentence(a[0] ?? true, ctx)}, otherwise ${t(2).text}`, unitOf(1));
    // ── tag aggregates ($item = each object with the tag)
    case 'tagCount': {
      const tag = str(e.tag);
      const cond = a[0];
      return pair(`number of ${tag} objects${cond !== undefined ? ` where ${sentence(cond, { ...ctx, item: 'it' })}` : ''}`, '');
    }
    case 'tagSum': case 'tagMean': case 'tagMin': case 'tagMax': {
      const tag = str(e.tag);
      const inner = term(a[0] ?? 0, { ...ctx, item: `each ${tag} object` });
      const head = { tagSum: 'total', tagMean: 'average', tagMin: 'lowest', tagMax: 'highest' }[e.op];
      const prep = e.op === 'tagMin' || e.op === 'tagMax' ? 'among' : 'over';
      return pair(`${head} ${inner.text} ${prep} the ${tag} objects`, inner.unit);
    }
    // ── temporal (over the scored run)
    case 'final': return pair(`${t(0).text} at the end`, unitOf(0));
    case 'initial': return pair(`${t(0).text} at the start`, unitOf(0));
    case 'delta': return pair(`change in ${t(0).text}`, unitOf(0));
    case 'maxOver': return pair(`peak ${t(0).text}`, unitOf(0));
    case 'minOver': return pair(`lowest ${t(0).text}`, unitOf(0));
    case 'meanOver': return pair(`average ${t(0).text}`, unitOf(0));
    case 'integral': { const u = unitOf(0); return pair(`total ${t(0).text} over time`, u ? `${u}·s` : ''); }
    case 'rms': return pair(`RMS of ${t(0).text}`, unitOf(0));
    case 'variance': return pair(`variance of ${t(0).text}`, '');
    case 'std': return pair(`spread (standard deviation) of ${t(0).text}`, unitOf(0));
    case 'valueAt': return pair(`${t(0).text} at t = ${fmtNum(num(e.t))} s`, unitOf(0));
    case 'timeWhere': return pair(`time during which ${sentence(a[0] ?? true, ctx)}`, 's');
    case 'fractionWhere': return pair(`share of the run during which ${sentence(a[0] ?? true, ctx)}`, '');
    case 'firstTime': return pair(`first time ${sentence(a[0] ?? true, ctx)}`, 's');
    case 'lastTime': return pair(`last time ${sentence(a[0] ?? true, ctx)}`, 's');
    case 'longestStreak': return pair(`longest unbroken time ${sentence(a[0] ?? true, ctx)}`, 's');
    case 'eventCount': return pair(`number of times ${sentence(a[0] ?? true, ctx)} starts`, '');
    case 'pathLength': return pair(`distance travelled by ${entity(e.ref, ctx)}`, 'm');
    case 'trackingError': return pair(`tracking error of ${entity(e.ref, ctx)} against the target path`, 'm');
    case 'pathCoverage': return pair(`share of the target path covered by ${entity(e.ref, ctx)}`, '');
    default: return pair(`value of “${e.op}”`, '');
  }
}

// ───────────────────────────── boolean sentences ─────────────────────────────

function comparison(op: string, a: Expr[], ctx: Ctx, tol?: number): string {
  const L = term(a[0] ?? 0, ctx), R = term(a[1] ?? 0, ctx);
  const rhs = typeof a[1] === 'number' ? withUnit(fmtNum(a[1]), L.unit || R.unit) : R.text;
  const base = `${L.text} ${CMP_VERB[op] ?? op} ${rhs}`;
  return op === 'eq' && tol !== undefined && tol > 0 ? `${base} (within ${fmtNum(tol)})` : base;
}

/** Condition as a sentence fragment (no final full stop). */
export function sentence(e: Expr, ctx: Ctx): string {
  if (typeof e === 'boolean') return e ? 'always true' : 'never true';
  if (!isNode(e)) return 'a condition';
  const a = argsOf(e);
  switch (e.op) {
    case 'lt': case 'le': case 'gt': case 'ge': return comparison(e.op, a, ctx);
    case 'eq': case 'ne': return comparison(e.op, a, ctx, typeof e.tol === 'number' ? e.tol : undefined);
    case 'between': {
      const x = term(a[0] ?? 0, ctx), lo = term(a[1] ?? 0, ctx), hi = term(a[2] ?? 0, ctx);
      return `${x.text} is between ${withUnit(lo.text, x.unit)} and ${withUnit(hi.text, x.unit)}`;
    }
    case 'and': return a.map((x) => sentence(x, ctx)).join(' and ');
    case 'or': return a.map((x) => (isNode(x) && x.op === 'and' ? `(${sentence(x, ctx)})` : sentence(x, ctx))).join(' or ');
    case 'not': return negated(a[0] ?? true, ctx);
    case 'inRegion': return `${subjectIs(e.ref, ctx, `inside ${regionName(ctx, str(e.region))}`)}`;
    case 'touching': return `${entity(e.a, ctx)} is touching ${entity(e.b, ctx)}`;
    case 'broken': return subjectIs(e.ref, ctx, 'broken');
    case 'heldFor': {
      const inner = a[0] ?? true;
      const secs = `${fmtNum(num(e.seconds))} s`;
      if (isNode(inner) && inner.op === 'and') return `${argsOf(inner).map((x) => sentence(x, ctx)).join(' and ')}, all together for at least ${secs}`;
      return `${sentence(inner, ctx)} for at least ${secs} without a break`;
    }
    case 'ever': return `at some point ${sentence(a[0] ?? true, ctx)}`;
    case 'always': return `throughout the run ${sentence(a[0] ?? true, ctx)}`;
    case 'sequence': return `in this order: ${a.map((x) => sentence(x, ctx)).join(', then ')}`;
    case 'tagAll': { const tag = str(e.tag); return sentence(a[0] ?? true, { ...ctx, item: `each ${tag} object` }); }
    case 'tagAny': { const tag = str(e.tag); return sentence(a[0] ?? true, { ...ctx, item: `some ${tag} object` }); }
    default: return `a custom check (${e.op})`;
  }
}

function negated(e: Expr, ctx: Ctx): string {
  if (isNode(e)) {
    const a = argsOf(e);
    if (NEGATED[e.op]) return comparison(NEGATED[e.op], a, ctx, typeof e.tol === 'number' ? e.tol : undefined);
    if (e.op === 'between') return `${term(a[0] ?? 0, ctx).text} is outside ${fmtNum(num(a[1]))}–${fmtNum(num(a[2]))}`;
    if (e.op === 'inRegion') return subjectIs(e.ref, ctx, `outside ${regionName(ctx, str(e.region))}`);
    if (e.op === 'touching') return `${entity(e.a, ctx)} is not touching ${entity(e.b, ctx)}`;
    if (e.op === 'broken' && !str(e.ref).startsWith('tag:')) return `${entity(e.ref, ctx)} is not broken`;
    if (e.op === 'not') return sentence(a[0] ?? true, ctx);
  }
  return `it is not the case that ${sentence(e, ctx)}`;
}

// ───────────────────────────── success ─────────────────────────────

export interface SuccessView {
  /** The challenge's own wording of the success test, when its brief states one ("Solved when …"). */
  author: string | null;
  /** Lead-in for the conditions, e.g. "All of these must hold together…". Null for a single condition. */
  rule: string | null;
  /** One readable sentence per condition. */
  items: string[];
  /** The success test is a constant. */
  constant: boolean | null;
  /** Any-of rule: a single satisfied condition is enough. */
  anyOf: boolean;
  /** The top-level terms, aligned with `items` and with ScoreBreakdown.conditions (splitSuccessTerms). */
  terms: Expr[];
}

/** The author's "Solved when …" sentence from the brief, if it has one. */
export function authorSolvedSentence(description: string | undefined): string | null {
  const m = /\bSolved (?:when|if)\b.*?[.!?](?=\s|$)/.exec(description ?? '');
  return m ? m[0].trim() : null;
}

/** Sentences for the top-level terms of the success test (the same split the objective tracker uses). */
function clauses(e: Expr, ctx: Ctx): { rule: string | null; items: string[]; anyOf: boolean; terms: Expr[] } {
  const split = splitSuccessTerms(e);
  const items = split.terms.map((x) => sentence(x, ctx));
  if (split.holdSeconds !== null) {
    const secs = `${fmtNum(split.holdSeconds)} s`;
    const rule = items.length > 1
      ? `All of these must hold together, without a break, for at least ${secs}:`
      : `Must hold without a break for at least ${secs}:`;
    return { rule, items, anyOf: split.anyOf, terms: split.terms };
  }
  if (split.anyOf) return { rule: 'Any one of these is enough:', items, anyOf: true, terms: split.terms };
  return { rule: items.length > 1 ? 'All of these must be true:' : null, items, anyOf: false, terms: split.terms };
}

export function successView(spec: ChallengeSpec, ctx: Ctx = { spec }): SuccessView {
  const author = authorSolvedSentence(spec.description);
  const e = spec.success as Expr | undefined;
  if (e === undefined || e === null) return { author, rule: null, items: [], constant: null, anyOf: false, terms: [] };
  if (typeof e === 'boolean') return { author, rule: null, items: [], constant: e, anyOf: false, terms: [] };
  const c = clauses(e, ctx);
  return { author, rule: c.rule, items: c.items.map(cap), constant: null, anyOf: c.anyOf, terms: c.terms };
}

// ───────────────────────────── scoring ─────────────────────────────

export interface ObjectiveView {
  id: string;
  label: string;
  /** "entirely" | "mostly" | "partly" | "a little": share of the total weight. */
  emphasis: string;
  direction: 'More is better' | 'Less is better';
  /** "0 at 0.1 m, 1 at 1.4 m" (worst end → 0, best end → 1). */
  range: string | null;
  unit: string;
  normalize: { worst: number; best: number } | null;
}

export interface ScoringView {
  formula: string;
  objectives: ObjectiveView[];
  penalties: string[];
  disqualify: string[];
}

export const FITNESS_FORMULA = 'Fitness is a weighted average of the objectives, each scaled from its worst value (0) to its best (1), minus any penalties. Solving the challenge is a separate pass or fail test.';

export function scoringView(spec: ChallengeSpec, ctx: Ctx = { spec }): ScoringView {
  const objs = list(spec.objectives);
  const total = objs.reduce((acc, o) => acc + Math.max(0, num(o.weight)), 0);
  const objectives: ObjectiveView[] = objs.map((o) => {
    const share = total > 0 ? Math.max(0, num(o.weight)) / total : 0;
    const emphasis = objs.length === 1 ? 'entirely' : share >= 0.4 ? 'mostly' : share >= 0.15 ? 'partly' : 'a little';
    const unit = str(o.unit);
    const n = o.normalize && Number.isFinite(o.normalize.worst) && Number.isFinite(o.normalize.best) ? o.normalize : null;
    return {
      id: o.id,
      label: str(o.label) || o.id,
      emphasis,
      direction: o.goal === 'minimize' ? 'Less is better' : 'More is better',
      range: n ? `0 at ${withUnit(fmtNum(n.worst), unit)}, 1 at ${withUnit(fmtNum(n.best), unit)}` : null,
      unit,
      normalize: n,
    };
  });
  const penalties = list(spec.penalties).map((p) => {
    const label = str(p.label) || p.id;
    const w = fmtNum(num(p.weight));
    const x = p.expr;
    if (isNode(x) && x.op === 'num' && isNode(argsOf(x)[0])) return `${label}: −${w} while ${sentence(argsOf(x)[0], ctx)}`;
    const body = term(x, ctx);
    return `${label}: −${w} × ${body.text}${body.unit ? ` (${body.unit})` : ''}`;
  });
  const disqualify = list(spec.disqualify).map((d) => str(d.label) || d.id);
  return { formula: FITNESS_FORMULA, objectives, penalties, disqualify };
}

// ───────────────────────────── limits & conditions ─────────────────────────────

/** "objects[bracket].mass" → "bracket mass"; "events[3].at" → "event timing". */
function pathLabel(p: string): string {
  const ev = /^events\[\d+\]\.(\w+)$/.exec(p);
  if (ev) return ev[1] === 'at' ? 'event timing' : `event ${ev[1]}`;
  const m = /^(objects|joints|materials)(?:\[([^\]]+)\]|\.([^.]+))\.(.+)$/.exec(p);
  if (m) {
    const id = m[2] ?? m[3] ?? '';
    const rest = m[4].replace(/\./g, ' ');
    return m[1] === 'joints' ? `joint ${id} ${rest}` : `${id} ${rest}`;
  }
  return p.replace(/^world\./, 'world ').replace(/\./g, ' ').trim();
}

function variationLine(v: VariationSpec[], count: number): string | null {
  if (!(count > 1)) return null;
  const names = [...new Set(v.map((p) => pathLabel(p.path)))].filter(Boolean);
  return `Judged on ${count} randomised versions of the world${names.length ? ` (varying ${names.join(', ')})` : ''}. The worst case counts.`;
}

const EVENT_NAME = (spec: ChallengeSpec, id: string) => objectName({ spec }, id);

export function eventLines(spec: ChallengeSpec): string[] {
  return list(spec.events).map((ev: EventSpec) => {
    const at = `At ${fmtNum(num(ev.at))} s`;
    switch (ev.type) {
      case 'impulse': return `${at}, ${EVENT_NAME(spec, ev.target.replace(/^object:/, ''))} is knocked (${fmtNum(Math.hypot(ev.impulse.x, ev.impulse.y))} N·s).`;
      case 'force': return `${at}, a ${fmtNum(Math.hypot(ev.force.x, ev.force.y))} N push acts on ${EVENT_NAME(spec, ev.target.replace(/^object:/, ''))} for ${fmtNum(ev.duration)} s.`;
      case 'disableMotor': return `${at}, a motor fails${ev.motor === 'random' ? ' (chosen at random)' : ` (motor ${fmtNum(ev.motor + 1)})`}.`;
      case 'breakJoint': return `${at}, a joint breaks${ev.joint === 'random' ? ' (chosen at random)' : ''}.`;
      case 'setGravity': return `${at}, gravity changes to (${fmtNum(ev.gravity.x)}, ${fmtNum(ev.gravity.y)}) m/s².`;
      case 'setWind': return `${at}, the wind changes to (${fmtNum(ev.wind.x)}, ${fmtNum(ev.wind.y)}) m/s.`;
      case 'removeObject': return `${at}, ${EVENT_NAME(spec, ev.object)} is removed.`;
      case 'releaseObject': return `${at}, ${EVENT_NAME(spec, ev.object)} is released.`;
      case 'setMotion': return ev.motion ? `${at}, ${EVENT_NAME(spec, ev.object)} starts moving.` : `${at}, ${EVENT_NAME(spec, ev.object)} stops moving.`;
      default: return `${at}, an event happens.`;
    }
  });
}

/** Build and world limits: only what the challenge sets. */
export function limitLines(spec: ChallengeSpec): string[] {
  const out: string[] = [];
  const b = spec.build as Partial<BuildSpec> | undefined;
  const L = (b?.limits ?? {}) as Partial<BuildSpec['limits']>;
  const env = b?.envelope;
  if (env) out.push(`Build area: every part must start inside x ${fmtNum(env.min.x)} to ${fmtNum(env.max.x)} m and height ${fmtNum(env.min.y)} to ${fmtNum(env.max.y)} m.`);
  if (L.maxParts !== undefined) out.push(`At most ${plural(L.maxParts, 'part')}${L.maxJoints !== undefined ? ` and ${plural(L.maxJoints, 'joint')}` : ''}.`);
  if (L.maxMass !== undefined) out.push(`Total mass at most ${fmtNum(L.maxMass)} kg${L.minMass !== undefined ? `, at least ${fmtNum(L.minMass)} kg` : ''}.`);
  if (b?.allowMotors === false) out.push('No motors allowed.');
  else if (L.maxMotors !== undefined) {
    const torque = L.maxMotorTorque !== undefined ? `, torque up to ${fmtNum(L.maxMotorTorque)} N·m (N for sliders)` : '';
    const speed = L.maxMotorSpeed !== undefined ? `, speed up to ${fmtNum(L.maxMotorSpeed)} rad/s (m/s for sliders)` : '';
    out.push(`At most ${plural(L.maxMotors, 'motor')}${torque}${speed}.`);
  }
  if (L.maxPower !== undefined) out.push(`Peak actuator power at most ${fmtNum(L.maxPower)} W.`);
  if (L.energyBudget !== undefined) out.push(`Actuator energy at most ${fmtNum(L.energyBudget)} J; motors cut out when it runs out.`);
  if (L.maxSprings !== undefined) {
    const k = L.maxSpringStiffness !== undefined ? `, stiffness up to ${fmtNum(L.maxSpringStiffness)} N/m` : '';
    out.push(`At most ${plural(L.maxSprings, 'spring')}${k}.`);
  }
  if (L.allowPreload === false) out.push('Springs cannot be pre-loaded.');
  if (L.maxMaterialArea !== undefined) out.push(`Material area at most ${fmtNum(L.maxMaterialArea)} m².`);
  if (b?.allowSensors === false) out.push('No sensors allowed.');
  if (b?.allowGears === false) out.push('No gears allowed.');
  const parts = list(b?.allowedParts), joints = list(b?.allowedJoints), ctrls = list(b?.allowedControllers);
  if (parts.length && parts.length < PART_KINDS.length) out.push(`Allowed parts: ${parts.join(', ')}.`);
  if (joints.length && joints.length < JOINT_KINDS.length) out.push(`Allowed joints: ${joints.join(', ')}.`);
  if (ctrls.length && ctrls.length < CONTROLLER_KINDS.length) out.push(`Allowed controllers: ${ctrls.join(', ')}.`);
  for (const r of list(spec.regions)) if (r.role === 'forbidden') out.push(`Forbidden zone: ${str(r.label).trim() || r.id}. Parts or objects must stay out of it.`);
  if (spec.world?.bounds) {
    const { min, max } = spec.world.bounds;
    out.push(`Stay inside the world: x ${fmtNum(min.x)} to ${fmtNum(max.x)} m, height ${fmtNum(min.y)} to ${fmtNum(max.y)} m.`);
  }
  if (spec.simulation) out.push(`Scored run: ${fmtNum(spec.simulation.duration)} s after a ${fmtNum(spec.simulation.settleTime)} s settling period.`);
  return out;
}

/** Gravity, wind and drag, only where they differ from the plain world. */
export function conditionLines(spec: ChallengeSpec): string[] {
  const out: string[] = [];
  const g = spec.world?.gravity;
  if (g && (Math.abs(g.x) > 1e-9 || Math.abs(g.y + 9.81) > 1e-6)) out.push(`Gravity is (${fmtNum(g.x)}, ${fmtNum(g.y)}) m/s² instead of 9.81 m/s² down.`);
  const w = spec.world?.wind;
  if (w && (w.x !== 0 || w.y !== 0)) out.push(`Steady wind (${fmtNum(w.x)}, ${fmtNum(w.y)}) m/s.`);
  if (spec.world?.airDrag) out.push(`Air drag slows moving bodies (${fmtNum(spec.world.airDrag)} per s).`);
  return out;
}

// ───────────────────────────── whole goal ─────────────────────────────

export interface ZoneLegend { role: RegionSpec['role']; label: string; text: string }

export interface GoalModel {
  title: string;
  /** What to achieve: the one-sentence summary, or the first sentences of the brief. */
  brief: string;
  success: SuccessView;
  scoring: ScoringView;
  limits: string[];
  conditions: string[];
  events: string[];
  variations: string | null;
  /** Legend entries for the zones drawn in the viewport. */
  zones: ZoneLegend[];
  /** Whether the challenge has a reference design and target fitness. */
  referenceFitness: number | null;
}

function briefOf(spec: ChallengeSpec): string {
  const s = str(spec.summary).trim();
  if (s) return s;
  const d = str(spec.description).trim();
  return d.split(/(?<=[.!?])\s+/).slice(0, 2).join(' ');
}

export function deriveGoal(spec: ChallengeSpec): GoalModel {
  const ctx: Ctx = { spec };
  const zones: ZoneLegend[] = list(spec.regions).filter((r) => r.role !== 'info').map((r) => {
    const label = str(r.label).trim() || `${ROLE_WORD[r.role] ?? 'marked'} zone`;
    const text = r.role === 'target' ? `Target zone “${label}”: green outline. Targets that are off-screen get an arrow at the edge.`
      : r.role === 'forbidden' ? `Forbidden zone “${label}”: red outline. Keep parts out of it.`
        : r.role === 'start' ? `Start zone “${label}”: outlined in the drawing.`
          : `Checkpoint “${label}”: outlined in the drawing.`;
    return { role: r.role, label, text };
  });
  const ref = spec.reference?.targetFitness;
  return {
    title: str(spec.title) || spec.id,
    brief: briefOf(spec),
    success: successView(spec, ctx),
    scoring: scoringView(spec, ctx),
    limits: limitLines(spec),
    conditions: conditionLines(spec),
    events: eventLines(spec),
    variations: variationLine(list(spec.variations?.params), num(spec.variations?.count)),
    zones,
    referenceFitness: typeof ref === 'number' && Number.isFinite(ref) ? ref : null,
  };
}

// ───────────────────────────── live status ─────────────────────────────

/** Static legend for the fitness and solved readouts (valid for every challenge). */
export const FITNESS_LEGEND: readonly string[] = [
  'Fitness scale: 0 means every objective is at the worst end of its range, 1 means every objective is at the best end. Penalties are subtracted.',
  'Solved is a separate pass or fail test, checked at the end of the run. DQ means disqualified.',
];

export type ConditionState = 'met' | 'unmet' | 'open' | 'unknown';

export interface LiveCondition {
  text: string;
  /** The measured reading of this condition, e.g. "Speed of the crate is 0.42 m/s — needs below 0.3 m/s". */
  detail: string | null;
  state: ConditionState;
}

/** The hold-for requirement of the test, as one line of its own. */
export interface LiveHold {
  text: string;
  state: 'met' | 'unmet';
}

export interface LiveView {
  state: 'none' | 'invalid' | 'disqualified' | 'partial' | 'solved' | 'unsolved';
  /** The hold-for requirement with its own status, when the success test has one and the evaluator reports it. */
  hold: LiveHold | null;
  headline: string;
  detail: string | null;
  fitness: string | null;
  fitnessWorst: string | null;
  /** Parallel to goal.success.items. */
  conditions: LiveCondition[];
  objectives: { label: string; value: string | null; normalised: number | null }[];
  measures: { label: string; value: string }[];
  /** Candidate-specific notes for the legend (the static scale notes are FITNESS_LEGEND). */
  legend: string[];
}

const NEED_WORD: Record<string, string> = { lt: 'below', le: 'at most', gt: 'above', ge: 'at least', eq: 'equal to', ne: 'not equal to' };
const FLIP: Record<string, string> = { lt: 'gt', le: 'ge', gt: 'lt', ge: 'le', eq: 'eq', ne: 'ne' };

/** "Speed of the crate is 0.42 m/s — needs below 0.3 m/s" for a comparison term, from its measured left-hand value. */
function readingOf(t: Expr, value: number | undefined, ctx: Ctx): string | null {
  if (value === undefined || !isNode(t)) return null;
  const a = argsOf(t);
  const measuredFirst = !(typeof a[0] === 'number' && a.length > 1 && typeof a[1] !== 'number');
  const measured = measuredFirst ? a[0] : a[1];
  if (measured === undefined || typeof measured === 'number') return null;
  const m = term(measured, ctx);
  let out = `${cap(m.text)} is ${withUnit(fmtNum(value), m.unit)}`;
  if (t.op === 'between') {
    if (typeof a[1] === 'number' && typeof a[2] === 'number') out += ` — needs between ${withUnit(fmtNum(a[1]), m.unit)} and ${withUnit(fmtNum(a[2]), m.unit)}`;
  } else if (NEED_WORD[t.op]) {
    const op = measuredFirst ? t.op : FLIP[t.op];
    const other = measuredFirst ? a[1] : a[0];
    if (other !== undefined) {
      const need = typeof other === 'number' ? withUnit(fmtNum(other), m.unit) : term(other, ctx).text;
      out += ` — needs ${NEED_WORD[op]} ${need}`;
    }
  } else {
    return null;
  }
  return out;
}

/** The measured reading of one success condition: its value now, and for a nested heldFor its own progress. */
function conditionReading(t: Expr, c: SuccessCondition, ctx: Ctx): string | null {
  const parts: string[] = [];
  const reading = readingOf(t, c.value, ctx);
  if (reading) parts.push(reading);
  if (c.heldFor !== undefined && isNode(t) && t.op === 'heldFor') parts.push(`held for ${fmtNum(c.heldFor)} s of the ${fmtNum(num(t.seconds))} s needed without a break`);
  return parts.length ? parts.join(', ') : null;
}

/**
 * Live status of one evaluated design. Where the evaluator reports the status of each success condition
 * (ScoreBreakdown.conditions), every condition is shown as met or not met with its measured reading. Older
 * results without that data fall back to the overall result: a condition is 'met' only when the whole test
 * passes (and it is an all-of test); a single unlisted condition is 'open' when the test fails; the rest are
 * 'unknown'. A candidate checked on the standard world only (robust staging) is 'partial' and never solved.
 */
export function liveView(spec: ChallengeSpec, goal: GoalModel, result: EvalResult | null | undefined): LiveView {
  const none: LiveView = { state: 'none', headline: 'No candidate yet', detail: 'Start an experiment to see how the best design measures up.', fitness: null, fitnessWorst: null, conditions: [], objectives: [], measures: [], legend: [], hold: null };
  if (!result) return none;
  const s = result.score;
  const legend: string[] = [];
  if (goal.referenceFitness !== null) legend.push(`The challenge’s reference design reaches a fitness of ${fmtNum(goal.referenceFitness)}.`);
  const objectives = goal.scoring.objectives.map((o) => {
    const raw = s?.objectives?.[o.id];
    const n = s?.normalized?.[o.id];
    return {
      label: o.label,
      value: typeof raw === 'number' && Number.isFinite(raw) ? withUnit(fmtNum(raw), o.unit) : null,
      normalised: typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : null,
    };
  });
  const measures: { label: string; value: string }[] = [];
  for (const [id, m] of Object.entries(spec.metrics ?? {})) {
    if (id === PARTIAL_KEY) continue;
    const v = s?.metrics?.[id];
    if (typeof v === 'number' && Number.isFinite(v)) measures.push({ label: str(m.label) || id, value: withUnit(fmtNum(v), str(m.unit)) });
  }
  measures.splice(8);
  const base = { fitness: fmtFit(result.fitness), fitnessWorst: result.fitnessWorst !== result.fitness ? fmtFit(result.fitnessWorst) : null, objectives, measures, legend, hold: null as LiveHold | null };
  const items = goal.success.items;
  const unknownAll = (): LiveCondition[] => items.map((text) => ({ text, detail: null, state: 'unknown' as const }));

  if (!result.valid) {
    const flag = list(result.integrity)[0];
    return { ...base, state: 'invalid', headline: 'Rejected by the physics checks', detail: flag ? INTEGRITY_TEXT[flag] : 'The design could not be built under this challenge’s rules.', conditions: [] };
  }
  if (s?.disqualified) {
    return { ...base, state: 'disqualified', headline: `Disqualified: ${s.disqualified.label}`, detail: `Fitness is set to ${fmtNum(DISQUALIFIED_FITNESS)} whenever a disqualification rule fires.`, conditions: [] };
  }
  if (isPartial(result)) {
    return {
      ...base, state: 'partial', headline: PARTIAL_LABEL,
      detail: 'Robust evaluation checks a design on the standard world first. It is judged solved only after every variation has been checked, so no result is shown as solved yet.',
      conditions: unknownAll(),
    };
  }
  const solved = s?.success === true;
  const split = splitSuccessTerms(spec.success as Expr | undefined);
  const data = list(s?.conditions);
  const hasData = items.length > 0 && data.length === items.length;
  const hold: LiveHold | null = s?.hold ? {
    text: `Held together without a break for ${fmtNum(s.hold.heldFor)} s of the ${fmtNum(s.hold.seconds)} s needed`,
    state: s.hold.met ? 'met' : 'unmet',
  } : null;
  let conditions: LiveCondition[];
  if (hasData) {
    conditions = items.map((text, i) => {
      const c = data[i];
      const t = split.terms[i];
      return { text, detail: t === undefined ? null : conditionReading(t, c, { spec }), state: c.met ? 'met' : 'unmet' };
    });
  } else {
    conditions = items.map((text) => {
      let state: ConditionState = 'unknown';
      if (solved && !goal.success.anyOf) state = 'met';
      else if (!solved && items.length === 1 && !goal.success.rule) state = 'open';
      return { text, detail: null, state };
    });
  }
  if (goal.success.constant !== null) legend.push(goal.success.constant ? 'This challenge has no success test.' : 'This challenge can never be solved.');
  // Every condition is true at the end, but the hold has not been reached: say the hold is what is missing.
  const allTrue = hasData && data.every((c) => c.met);
  const holdMissing = hold !== null && hold.state === 'unmet' && allTrue;
  const unsolvedDetail = holdMissing
    ? `Every condition is true at the end of the run, but they have not yet been held together for ${fmtNum(s!.hold!.seconds)} s without a break, so the challenge is still unsolved.`
    : 'Fitness still rewards partial progress towards the success test.';
  return {
    ...base,
    hold,
    state: solved ? 'solved' : 'unsolved',
    headline: solved ? 'Solved' : 'Not solved yet',
    detail: solved ? 'The success test is true at the end of the run.' : unsolvedDetail,
    conditions,
  };
}
