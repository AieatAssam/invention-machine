/**
 * Expression helpers for the visual builders: entity option lists, a readable
 * formula printer, default nodes built from the OP_LIST metadata, and
 * immutable get/set by argument path. Pure; never evaluates anything.
 */
import type { ChallengeSpec, Expr, ExprNode } from '@/core';
import { CONSTANT_NAMES, MACHINE_MEASURES, OPS, arity, argType, type ArgType, type OpDef, type ParamDef, type RefKind, type ValType } from '@/challenge';

export interface RefOption { value: string; label: string; kind: RefKind }

/** Entity references available in a spec, filtered by kind. */
export function refOptions(spec: ChallengeSpec, kinds: readonly RefKind[], opts: { item?: boolean } = {}): RefOption[] {
  const out: RefOption[] = [];
  const want = (k: RefKind) => kinds.includes(k);
  if (want('machine')) out.push({ value: 'machine', label: 'machine (centre of mass)', kind: 'machine' });
  if (want('object')) for (const o of spec.objects) out.push({ value: `object:${o.id}`, label: `object ${o.label ? `${o.label} (${o.id})` : o.id}`, kind: 'object' });
  if (want('tag')) for (const t of allTags(spec)) out.push({ value: `tag:${t}`, label: `tag ${t}`, kind: 'tag' });
  if (want('region')) for (const r of spec.regions) out.push({ value: `region:${r.id}`, label: `region ${r.id}`, kind: 'region' });
  if (want('mount')) for (const m of spec.mounts) out.push({ value: `mount:${m.id}`, label: `mount ${m.id}`, kind: 'mount' });
  if (want('joint')) for (const j of spec.joints) out.push({ value: `joint:${j.id}`, label: `joint ${j.id}`, kind: 'joint' });
  if (want('terrain')) out.push({ value: 'terrain', label: 'terrain (all)', kind: 'terrain' });
  if (want('item') && opts.item) out.push({ value: '$item', label: '$item (current tagged object)', kind: 'item' });
  return out;
}

export function allTags(spec: ChallengeSpec): string[] {
  const s = new Set<string>();
  for (const o of spec.objects) for (const t of o.tags ?? []) s.add(t);
  return [...s].sort();
}

export const isNode = (e: unknown): e is ExprNode => typeof e === 'object' && e !== null && !Array.isArray(e) && typeof (e as ExprNode).op === 'string';

/** Static result type of an expression (null when unknown/invalid). */
export function exprType(e: Expr | unknown): ValType | null {
  if (typeof e === 'number') return 'number';
  if (typeof e === 'boolean') return 'boolean';
  if (!isNode(e)) return null;
  const d = OPS.get(e.op);
  if (!d) return null;
  if (d.result === 'same') return exprType(e.args?.[1]);
  return d.result;
}

const INFIX: Record<string, string> = { add: '+', sub: '−', mul: '×', div: '÷', lt: '<', le: '≤', gt: '>', ge: '≥', eq: '=', ne: '≠', and: 'and', or: 'or' };

/** Compact human-readable formula. */
export function formatExpr(e: unknown, depth = 0, inInfix = false): string {
  if (typeof e === 'number') return Number.isInteger(e) ? String(e) : String(Math.round(e * 1e4) / 1e4);
  if (typeof e === 'boolean') return String(e);
  if (!isNode(e)) return '?';
  if (depth > 12) return '…';
  const infix = !!INFIX[e.op] && (e.args?.length ?? 0) >= 2;
  const args = (e.args ?? []).map((a) => formatExpr(a, depth + 1, infix));
  const params = Object.entries(e).filter(([k]) => k !== 'op' && k !== 'args').map(([k, v]) => {
    if (typeof v === 'string') return k === 'ref' || k === 'name' || k === 'region' || k === 'joint' || k === 'tag' ? v : `${k}=${v}`;
    if (typeof v === 'number' || typeof v === 'boolean') return `${k}=${v}`;
    return `${k}={…}`;
  });
  if (INFIX[e.op] && args.length >= 2 && params.length === 0) {
    const s = args.join(` ${INFIX[e.op]} `);
    return inInfix ? `(${s})` : s;
  }
  if (e.op === 'not' && args.length === 1) return `not ${args[0]}`;
  if (e.op === 'neg' && args.length === 1) return `−${args[0]}`;
  if (e.op === 'measure' && typeof e.name === 'string') return `machine.${e.name}`;
  if (e.op === 'const' && typeof e.name === 'string') return e.name;
  if (e.op === 'time') return 't';
  return `${e.op}(${[...params, ...args].join(', ')})`;
}

/** Default literal for an argument slot. */
export function defaultLiteral(t: ArgType): Expr {
  return t === 'boolean' ? true : 0;
}

function firstOf<T>(xs: readonly T[], fallback: T): T { return xs.length ? xs[0] : fallback; }

/** A sensible default value for an operator parameter in this spec. */
export function defaultParam(name: string, pd: ParamDef, spec: ChallengeSpec, example: Record<string, unknown> | null): unknown {
  if (pd.sem === 'ref') {
    const opts = refOptions(spec, pd.refKinds ?? ['machine'], { item: true }).filter((o) => o.kind !== 'item');
    const ex = example?.[name];
    if (typeof ex === 'string' && opts.some((o) => o.value === ex)) return ex;
    return firstOf(opts.map((o) => o.value), 'machine');
  }
  if (pd.sem === 'region') return firstOf(spec.regions.map((r) => r.id), 'goal');
  if (pd.sem === 'joint') return firstOf(spec.joints.map((j) => j.id), 'joint');
  if (pd.sem === 'tag') return firstOf(allTags(spec), 'cargo');
  const s = pd.s as { k: string; values?: readonly string[]; min?: number; gt?: number; max?: number; name?: string };
  if (s.k === 'enum') {
    const ex = example?.[name];
    return typeof ex === 'string' && s.values?.includes(ex) ? ex : s.values?.[0];
  }
  if (s.k === 'num') {
    const ex = example?.[name];
    if (typeof ex === 'number') return ex;
    if (typeof s.min === 'number' && s.min > 0) return s.min;
    if (typeof s.gt === 'number') return s.gt + 1;
    return 1;
  }
  if (s.k === 'bool') return true;
  if (s.k === 'ref' && s.name === 'targetPath') {
    const ex = example?.[name];
    return ex && typeof ex === 'object' ? structuredClone(ex) : { type: 'circle', center: { x: 0, y: 1 }, radius: 1 };
  }
  return example?.[name] ?? null;
}

/** New node for `op`, with required params filled and the minimum number of typed literal args. */
export function newNode(op: string, spec: ChallengeSpec, keepArgs?: Expr[]): ExprNode | null {
  const d = OPS.get(op);
  if (!d) return null;
  const ex = (d.example && typeof d.example === 'object') ? (d.example as Record<string, unknown>) : null;
  const n: ExprNode = { op };
  for (const [name, pd] of Object.entries(d.params)) if (!pd.optional) n[name] = defaultParam(name, pd, spec, ex);
  const [min, max] = arity(d);
  if (max > 0) {
    const args: Expr[] = [];
    const count = Math.max(min, Math.min(max, keepArgs?.length ?? 0));
    for (let i = 0; i < count; i++) {
      const t = argType(d, i);
      const keep = keepArgs?.[i];
      args.push(keep !== undefined && (t === 'any' || exprType(keep) === t) ? keep : defaultLiteral(t));
    }
    if (args.length || min > 0) n.args = args;
  }
  return n;
}

/** Ops whose result type matches the expected type ('any' = all). */
export function opsFor(expected: ArgType | null, list: readonly OpDef[]): OpDef[] {
  if (!expected || expected === 'any') return [...list];
  return list.filter((d) => d.result === expected || d.result === 'same');
}

// ── path-addressed immutable editing (path = list of arg indices) ──

export function getAt(e: Expr, path: number[]): Expr | undefined {
  let cur: Expr | undefined = e;
  for (const i of path) { if (!isNode(cur)) return undefined; cur = cur.args?.[i]; }
  return cur;
}

export function setAt(e: Expr, path: number[], value: Expr): Expr {
  if (!path.length) return value;
  if (!isNode(e)) return e;
  const [i, ...rest] = path;
  const args = [...(e.args ?? [])];
  if (i < 0 || i > args.length) return e;
  args[i] = setAt(args[i], rest, value);
  return { ...e, args };
}

export function setParamAt(e: Expr, path: number[], name: string, value: unknown): Expr {
  const node = getAt(e, path);
  if (!isNode(node)) return e;
  const next: ExprNode = { ...node };
  if (value === undefined) delete next[name]; else next[name] = value;
  return setAt(e, path, next);
}

export function removeArgAt(e: Expr, path: number[], index: number): Expr {
  const node = getAt(e, path);
  if (!isNode(node)) return e;
  const args = (node.args ?? []).filter((_, i) => i !== index);
  return setAt(e, path, { ...node, args });
}

export function addArgAt(e: Expr, path: number[], value: Expr): Expr {
  const node = getAt(e, path);
  if (!isNode(node)) return e;
  return setAt(e, path, { ...node, args: [...(node.args ?? []), value] });
}

/** Wrap the node at path in a new operator (as its first argument when types allow). */
export function wrapAt(e: Expr, path: number[], op: string, spec: ChallengeSpec): Expr {
  const node = getAt(e, path);
  if (node === undefined) return e;
  const w = newNode(op, spec, [node]);
  return w ? setAt(e, path, w) : e;
}

export const MEASURES = MACHINE_MEASURES;
export const CONSTANTS = CONSTANT_NAMES;
