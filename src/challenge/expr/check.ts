/**
 * Expression checking: (1) structural validation of untrusted JSON into a
 * clean Expr (limits enforced before recursion, so hostile nesting cannot
 * blow the stack), (2) static type checking and reference checking against a
 * challenge spec.
 */
import { CHALLENGE_LIMITS, type Expr, type ExprNode } from '../../core/types';
import { check, INVALID, pushIssue, type Checked, type VCtx } from '../dsl';
import { describeType, didYouMean, hasOwn, isForbiddenKey, isPlainObject, keyPath, listPreview, type ValidationIssue } from '../util';
import { argType, arity, OP_NAMES, OPS, type OpDef, type RefKind, type ValType } from './ops';

export const EXPR_LITERAL_MAX = 1e9;

/** Structural check used by the spec validator (and directly by `checkExpression`). */
export function checkExprStructure(v: unknown, path: string, ctx: VCtx): Checked {
  let nodes = 0;
  let aborted = false;
  const walk = (x: unknown, p: string, depth: number): Checked => {
    if (aborted) return INVALID;
    nodes++;
    if (nodes > CHALLENGE_LIMITS.maxExprNodes) {
      pushIssue(ctx, path, `expression is too large (more than ${CHALLENGE_LIMITS.maxExprNodes} nodes)`, 'Simplify the expression or split it into several objectives/metrics.');
      aborted = true;
      return INVALID;
    }
    if (depth > CHALLENGE_LIMITS.maxExprDepth) {
      pushIssue(ctx, p, `expression is nested too deeply (max depth ${CHALLENGE_LIMITS.maxExprDepth})`, 'Flatten it: add/mul/min/max/and/or accept up to 16 arguments.');
      aborted = true;
      return INVALID;
    }
    if (typeof x === 'number') {
      if (!Number.isFinite(x)) { pushIssue(ctx, p, `expected a finite number, got ${describeType(x)}`); return INVALID; }
      if (Math.abs(x) > EXPR_LITERAL_MAX) { pushIssue(ctx, p, `number literal ${x} is too large (|x| ≤ ${EXPR_LITERAL_MAX})`); return INVALID; }
      return x === 0 ? 0 : x;
    }
    if (typeof x === 'boolean') return x;
    if (!isPlainObject(x)) {
      let hint = 'An expression is a number, true/false, or an object like {"op": "add", "args": [1, 2]}.';
      if (typeof x === 'string') {
        hint = x.includes(':') || x === 'machine'
          ? `Strings are not expressions. To measure an entity use an operator, e.g. {"op": "posX", "ref": ${JSON.stringify(x.slice(0, 40))}}.`
          : 'Strings are not expressions; use a number, true/false or an operator node.';
      }
      pushIssue(ctx, p, `expected an expression, got ${describeType(x)}`, hint);
      return INVALID;
    }
    const opv = hasOwn(x, 'op') ? x.op : undefined;
    if (typeof opv !== 'string') {
      pushIssue(ctx, keyPath(p, 'op'), opv === undefined ? 'expression node is missing "op"' : `"op" must be a string, got ${describeType(opv)}`,
        'Every operator node needs "op", e.g. {"op": "posX", "ref": "machine"}.');
      return INVALID;
    }
    const def = OPS.get(opv);
    if (!def) {
      const dym = didYouMean(opv, OP_NAMES);
      pushIssue(ctx, keyPath(p, 'op'), `unknown operator "${opv.slice(0, 40)}"`, dym ? `Did you mean "${dym}"?` : 'See docs/CHALLENGE_FORMAT.md for the operator list.');
      return INVALID;
    }
    let ok = true;
    const out: ExprNode = { op: def.op };
    const allowed = ['op', 'args', ...Object.keys(def.params)];
    for (const k of Object.keys(x)) {
      if (k === 'op' || k === 'args' || hasOwn(def.params, k)) continue;
      if (isForbiddenKey(k)) pushIssue(ctx, keyPath(p, k), `forbidden key "${k}"`, 'Keys "__proto__", "constructor" and "prototype" are rejected for security.');
      else {
        const dym = didYouMean(k, allowed);
        pushIssue(ctx, keyPath(p, k), `unknown parameter "${k.slice(0, 40)}" for operator "${def.op}"`,
          dym ? `Did you mean "${dym}"?` : `"${def.op}" accepts: ${listPreview(allowed)}. Sub-expressions go in "args".`);
      }
      ok = false;
    }
    for (const [name, pd] of Object.entries(def.params)) {
      const present = hasOwn(x, name) && x[name] !== undefined;
      if (!present) {
        if (!pd.optional) { pushIssue(ctx, keyPath(p, name), `operator "${def.op}" requires parameter "${name}"`, pd.doc); ok = false; }
        continue;
      }
      const r = check(pd.s, x[name], keyPath(p, name), ctx);
      if (r === INVALID) ok = false; else out[name] = r;
    }
    const [amin, amax] = arity(def);
    const rawArgs = hasOwn(x, 'args') ? x.args : undefined;
    if (rawArgs === undefined) {
      if (amin > 0) { pushIssue(ctx, keyPath(p, 'args'), `operator "${def.op}" needs ${amin === amax ? amin : `${amin}–${amax}`} argument${amax === 1 ? '' : 's'} in "args"`, `Example: ${JSON.stringify(def.example)}`); ok = false; }
    } else if (!Array.isArray(rawArgs)) {
      pushIssue(ctx, keyPath(p, 'args'), `"args" must be an array, got ${describeType(rawArgs)}`, `Example: ${JSON.stringify(def.example)}`);
      ok = false;
    } else if (rawArgs.length < amin || rawArgs.length > amax) {
      pushIssue(ctx, keyPath(p, 'args'), `operator "${def.op}" takes ${amin === amax ? amin : `${amin}–${amax}`} argument${amax === 1 ? '' : 's'}, got ${rawArgs.length}`,
        amax === 0 ? `"${def.op}" takes no args; its inputs are named parameters: ${listPreview(Object.keys(def.params))}.` : `Example: ${JSON.stringify(def.example)}`);
      ok = false;
    } else if (amax > 0 || rawArgs.length > 0) {
      const args: Expr[] = [];
      for (let i = 0; i < rawArgs.length; i++) {
        const r = walk(rawArgs[i], `${p}.args[${i}]`, depth + 1);
        if (r === INVALID) ok = false; else args.push(r as Expr);
        if (aborted) return INVALID;
      }
      if (args.length) out.args = args;
    }
    return ok ? out : INVALID;
  };
  return walk(v, path, 1);
}

/** Ids known in a challenge, for reference checking. */
export interface ExprEnv {
  objects: ReadonlySet<string>;
  tags: ReadonlySet<string>;
  regions: ReadonlySet<string>;
  joints: ReadonlySet<string>;
  mounts: ReadonlySet<string>;
}

const REF_KIND_TEXT: Record<RefKind, string> = {
  machine: '"machine"', object: '"object:<id>"', tag: '"tag:<tag>"', region: '"region:<id>"',
  joint: '"joint:<id>"', mount: '"mount:<id>"', terrain: '"terrain"', item: '"$item" (inside tag aggregations)',
};

/** Parse an EntityRef into kind + id (id '' for machine/terrain/$item). */
export function parseRef(r: string): { kind: RefKind; id: string } | null {
  if (r === 'machine') return { kind: 'machine', id: '' };
  if (r === 'terrain') return { kind: 'terrain', id: '' };
  if (r === '$item') return { kind: 'item', id: '' };
  const i = r.indexOf(':');
  if (i < 0) return null;
  const k = r.slice(0, i);
  const id = r.slice(i + 1);
  if (k === 'object' || k === 'tag' || k === 'region' || k === 'joint' || k === 'mount') return { kind: k, id };
  return null;
}

function envSet(env: ExprEnv, kind: RefKind): ReadonlySet<string> | null {
  switch (kind) {
    case 'object': return env.objects;
    case 'tag': return env.tags;
    case 'region': return env.regions;
    case 'joint': return env.joints;
    case 'mount': return env.mounts;
    default: return null;
  }
}

function unknownIdIssue(issues: ValidationIssue[], path: string, what: string, id: string, set: ReadonlySet<string>): void {
  const dym = didYouMean(id, set);
  issues.push({
    severity: 'error', path, message: `unknown ${what} "${id}"`,
    hint: dym ? `Did you mean "${dym}"?` : `Defined ${what}s: ${listPreview([...set])}.`,
  });
}

const TYPE_HINT: Record<string, string> = {
  'number<-boolean': 'Convert with {"op": "num", "args": [<condition>]} (true → 1, false → 0).',
  'boolean<-number': 'Compare the number, e.g. {"op": "gt", "args": [<value>, 0]}.',
};

/**
 * Type- and reference-check a structurally valid expression. Returns its type
 * (or null on error) and appends issues. `expected` null = any type.
 */
export function typeCheckExpr(e: Expr, expected: ValType | null, env: ExprEnv, path: string, issues: ValidationIssue[]): ValType | null {
  const walk = (x: Expr, p: string, inAgg: boolean, temporalAncestor: boolean): ValType | null => {
    if (typeof x === 'number') return 'number';
    if (typeof x === 'boolean') return 'boolean';
    const def = OPS.get(x.op) as OpDef;
    let ok = true;
    if (def.temporal && inAgg) {
      issues.push({ severity: 'error', path: p, message: `temporal operator "${def.op}" cannot be used inside a tag aggregation`,
        hint: 'Put the aggregation inside the temporal operator instead, e.g. {"op":"maxOver","args":[{"op":"tagMean",…}]}.' });
      ok = false;
    }
    // parameters
    for (const [name, pd] of Object.entries(def.params)) {
      const v = (x as Record<string, unknown>)[name];
      if (v === undefined || !pd.sem) continue;
      const pp = `${p}.${name}`;
      if (pd.sem === 'ref') {
        const r = parseRef(v as string);
        if (!r) { issues.push({ severity: 'error', path: pp, message: `invalid entity reference "${v}"` }); ok = false; continue; }
        if (!pd.refKinds!.includes(r.kind)) {
          issues.push({ severity: 'error', path: pp, message: `"${def.op}" cannot measure ${REF_KIND_TEXT[r.kind]}`,
            hint: `Allowed here: ${pd.refKinds!.map((k) => REF_KIND_TEXT[k]).join(', ')}.${r.kind === 'tag' ? ' To combine tagged objects use tagSum/tagMean/tagMin/tagMax/tagAll/tagAny with "$item".' : ''}` });
          ok = false;
          continue;
        }
        if (r.kind === 'item' && !inAgg) {
          issues.push({ severity: 'error', path: pp, message: '"$item" is only defined inside a tag aggregation (tagCount, tagSum, tagMean, tagMin, tagMax, tagAll, tagAny)' });
          ok = false;
          continue;
        }
        const set = envSet(env, r.kind);
        if (set && !set.has(r.id)) { unknownIdIssue(issues, pp, r.kind, r.id, set); ok = false; }
      } else {
        const set = pd.sem === 'region' ? env.regions : pd.sem === 'joint' ? env.joints : env.tags;
        if (!set.has(v as string)) {
          unknownIdIssue(issues, pp, pd.sem === 'tag' ? 'tag' : pd.sem, v as string, set);
          ok = false;
        }
      }
    }
    // arguments
    const args = x.args ?? [];
    const types: (ValType | null)[] = [];
    for (let i = 0; i < args.length; i++) {
      const t = walk(args[i], `${p}.args[${i}]`, inAgg || !!def.aggregate, temporalAncestor || !!def.temporal);
      types.push(t);
      if (t === null) { ok = false; continue; }
      const want = argType(def, i);
      if (want !== 'any' && want !== t) {
        issues.push({ severity: 'error', path: `${p}.args[${i}]`, message: `"${def.op}" expects a ${want} here, got a ${t}`, hint: TYPE_HINT[`${want}<-${t}`] });
        ok = false;
      }
    }
    if (def.op === 'if' && types[1] && types[2] && types[1] !== types[2]) {
      issues.push({ severity: 'error', path: `${p}.args[2]`, message: `both branches of "if" must have the same type (then: ${types[1]}, else: ${types[2]})`, hint: TYPE_HINT[`${types[1]}<-${types[2]}`] });
      ok = false;
    }
    if (!ok) return null;
    return def.result === 'same' ? (types[1] as ValType) : def.result;
  };
  const t = walk(e, path, false, false);
  if (t && expected && t !== expected) {
    issues.push({ severity: 'error', path, message: `expected a ${expected} expression, got a ${t}`, hint: TYPE_HINT[`${expected}<-${t}`] });
    return null;
  }
  return t;
}

/** Count nodes and depth of a (clean) expression. */
export function exprStats(e: Expr): { nodes: number; depth: number } {
  let nodes = 0;
  let maxDepth = 0;
  const walk = (x: Expr, d: number) => {
    nodes++;
    if (d > maxDepth) maxDepth = d;
    if (typeof x === 'object' && x.args) for (const a of x.args) walk(a, d + 1);
  };
  walk(e, 1);
  return { nodes, depth: maxDepth };
}

/** Does the expression contain temporal operators? */
export function isTemporalExpr(e: Expr): boolean {
  if (typeof e !== 'object') return false;
  if (OPS.get(e.op)?.temporal) return true;
  return (e.args ?? []).some(isTemporalExpr);
}
