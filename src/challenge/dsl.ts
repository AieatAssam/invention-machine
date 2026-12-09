/**
 * A tiny data-driven description language for JSON structures. One descriptor
 * drives BOTH the hand-written runtime validator (which also builds a clean,
 * prototype-free copy of the input) and the published JSON Schema, so the two
 * cannot drift apart. No code generation, no eval: the validator is a plain
 * recursive interpreter over the descriptor.
 */
import {
  describeType, didYouMean, hasOwn, isForbiddenKey, isPlainObject, keyPath, listPreview, preview,
  type ValidationIssue,
} from './util';

export type S =
  | NumS | StrS | BoolS | ConstS | EnumS | ArrS | ObjS | RecS | TaggedS | AltS | ExprS | JsonS | RefS;

interface Base { doc?: string }
export interface NumS extends Base { k: 'num'; min?: number; max?: number; gt?: number; lt?: number; int?: boolean }
export interface StrS extends Base { k: 'str'; min?: number; max: number; pattern?: RegExp; notIn?: readonly string[]; patternHint?: string }
export interface BoolS extends Base { k: 'bool' }
export interface ConstS extends Base { k: 'const'; value: string | number | boolean | null }
export interface EnumS extends Base { k: 'enum'; values: readonly string[] }
export interface ArrS extends Base { k: 'arr'; items: S; min?: number; max: number; unique?: boolean }
export interface ObjS extends Base { k: 'obj'; props: Record<string, S>; req: readonly string[]; title?: string }
export interface RecS extends Base { k: 'rec'; key: StrS; values: S; max: number }
/** Discriminated union on a string property. */
export interface TaggedS extends Base { k: 'tagged'; tag: string; variants: Record<string, ObjS> }
/** Untagged alternatives — first that validates wins. Options must not overlap. */
export interface AltS extends Base { k: 'alt'; options: S[]; label: string }
/** A safe expression (see expr/). */
export interface ExprS extends Base { k: 'expr' }
/** Opaque JSON (bounded depth/size, forbidden keys rejected). */
export interface JsonS extends Base { k: 'json'; root: 'object' | 'any'; maxDepth: number; maxNodes: number }
/** Named definition (shared $defs in the JSON Schema). */
export interface RefS extends Base { k: 'ref'; name: string }

// ─── constructors ───
export const num = (o: Omit<NumS, 'k'> = {}): NumS => ({ k: 'num', ...o });
export const int = (o: Omit<NumS, 'k' | 'int'> = {}): NumS => ({ k: 'num', int: true, ...o });
export const str = (max: number, o: Omit<StrS, 'k' | 'max'> = {}): StrS => ({ k: 'str', max, ...o });
export const bool = (doc?: string): BoolS => ({ k: 'bool', doc });
export const lit = (value: ConstS['value'], doc?: string): ConstS => ({ k: 'const', value, doc });
export const oneOfStr = (values: readonly string[], doc?: string): EnumS => ({ k: 'enum', values, doc });
export const arr = (items: S, max: number, o: Omit<ArrS, 'k' | 'items' | 'max'> = {}): ArrS => ({ k: 'arr', items, max, ...o });
export const obj = (props: Record<string, S>, req: readonly string[], doc?: string): ObjS => ({ k: 'obj', props, req, doc });
export const rec = (key: StrS, values: S, max: number, doc?: string): RecS => ({ k: 'rec', key, values, max, doc });
export const tagged = (tag: string, variants: Record<string, ObjS>, doc?: string): TaggedS => ({ k: 'tagged', tag, variants, doc });
export const alt = (label: string, options: S[], doc?: string): AltS => ({ k: 'alt', label, options, doc });
export const ref = (name: string, doc?: string): RefS => ({ k: 'ref', name, doc });
export const expr = (doc?: string): ExprS => ({ k: 'expr', doc });
export const json = (root: JsonS['root'], maxDepth: number, maxNodes: number, doc?: string): JsonS => ({ k: 'json', root, maxDepth, maxNodes, doc });

export const INVALID: unique symbol = Symbol('invalid');
export type Checked = unknown | typeof INVALID;

export interface VCtx {
  issues: ValidationIssue[];
  defs: Record<string, S>;
  maxIssues: number;
  /** Validates an expression structurally and returns a clean copy (or INVALID). */
  checkExpr: (v: unknown, path: string, ctx: VCtx) => Checked;
}

export function pushIssue(ctx: VCtx, path: string, message: string, hint?: string, severity: 'error' | 'warning' = 'error'): void {
  if (ctx.issues.length >= ctx.maxIssues) return;
  const issue: ValidationIssue = { severity, path, message };
  if (hint) issue.hint = hint;
  ctx.issues.push(issue);
  if (ctx.issues.length === ctx.maxIssues) {
    ctx.issues.push({ severity: 'error', path: '$', message: `too many problems; stopped after ${ctx.maxIssues}`, hint: 'Fix the reported problems first, then validate again.' });
  }
}

export function full(ctx: VCtx): boolean { return ctx.issues.length >= ctx.maxIssues; }

function typeMsg(expected: string, v: unknown): string {
  return `expected ${expected}, got ${describeType(v)}${typeof v === 'string' || typeof v === 'number' ? ` ${preview(v)}` : ''}`;
}

export function describeS(s: S, defs: Record<string, S>): string {
  switch (s.k) {
    case 'num': return s.int ? 'an integer' : 'a finite number';
    case 'str': return 'a string';
    case 'bool': return 'true or false';
    case 'const': return JSON.stringify(s.value);
    case 'enum': return `one of ${listPreview(s.values as string[])}`;
    case 'arr': return 'an array';
    case 'obj': case 'rec': case 'tagged': return 'an object';
    case 'alt': return s.label;
    case 'expr': return 'an expression (number, boolean or {"op": …})';
    case 'json': return s.root === 'object' ? 'an object' : 'JSON data';
    case 'ref': return defs[s.name] ? describeS(defs[s.name], defs) : s.name;
  }
}

function rangeText(s: NumS): string {
  const parts: string[] = [];
  if (s.gt !== undefined) parts.push(`> ${s.gt}`);
  if (s.min !== undefined) parts.push(`≥ ${s.min}`);
  if (s.lt !== undefined) parts.push(`< ${s.lt}`);
  if (s.max !== undefined) parts.push(`≤ ${s.max}`);
  return parts.join(' and ');
}

/** Validate `v` against descriptor `s`, returning a clean deep copy or INVALID. Never throws on plain data. */
export function check(s: S, v: unknown, path: string, ctx: VCtx): Checked {
  if (full(ctx)) return INVALID;
  switch (s.k) {
    case 'num': {
      if (typeof v !== 'number' || !Number.isFinite(v)) {
        pushIssue(ctx, path, typeMsg(s.int ? 'an integer' : 'a finite number', v),
          typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? `Write the number without quotes: ${Number(v)}` :
            typeof v === 'number' ? 'Use a finite JSON number (NaN/Infinity/1e999 are not allowed).' : undefined);
        return INVALID;
      }
      if (s.int && !Number.isInteger(v)) { pushIssue(ctx, path, `expected an integer, got ${v}`, `Use ${Math.round(v)}.`); return INVALID; }
      const bad = (s.min !== undefined && v < s.min) || (s.max !== undefined && v > s.max) ||
        (s.gt !== undefined && !(v > s.gt)) || (s.lt !== undefined && !(v < s.lt));
      if (bad) { pushIssue(ctx, path, `value ${v} is out of range (must be ${rangeText(s)})`); return INVALID; }
      return v === 0 ? 0 : v; // normalise -0
    }
    case 'str': {
      if (typeof v !== 'string') { pushIssue(ctx, path, typeMsg('a string', v)); return INVALID; }
      if (v.length > s.max) { pushIssue(ctx, path, `string is too long (${v.length} characters, max ${s.max})`, 'Shorten the text.'); return INVALID; }
      if (s.min !== undefined && v.length < s.min) { pushIssue(ctx, path, s.min === 1 ? 'string must not be empty' : `string must have at least ${s.min} characters`); return INVALID; }
      if (s.notIn && s.notIn.includes(v)) { pushIssue(ctx, path, `"${v}" is a reserved name and cannot be used here`, 'Choose a different identifier.'); return INVALID; }
      if (s.pattern && !s.pattern.test(v)) {
        pushIssue(ctx, path, `${preview(v)} has an invalid format`, s.patternHint ?? `Must match ${s.pattern.source}`);
        return INVALID;
      }
      return v;
    }
    case 'bool':
      if (typeof v !== 'boolean') {
        pushIssue(ctx, path, typeMsg('true or false', v), v === 'true' || v === 'false' ? `Write ${v} without quotes.` : undefined);
        return INVALID;
      }
      return v;
    case 'const':
      if (v !== s.value) { pushIssue(ctx, path, `expected ${JSON.stringify(s.value)}, got ${preview(v)}`); return INVALID; }
      return v;
    case 'enum':
      if (typeof v !== 'string' || !s.values.includes(v)) {
        const dym = typeof v === 'string' ? didYouMean(v, s.values) : undefined;
        pushIssue(ctx, path, `expected one of ${listPreview(s.values as string[], 30)}, got ${preview(v)}`, dym ? `Did you mean "${dym}"?` : undefined);
        return INVALID;
      }
      return v;
    case 'arr': {
      if (!Array.isArray(v)) {
        pushIssue(ctx, path, typeMsg('an array', v), isPlainObject(v) ? 'Wrap the object in [ ].' : undefined);
        return INVALID;
      }
      if (v.length > s.max) { pushIssue(ctx, path, `too many items (${v.length}, max ${s.max})`, 'Remove items or split the challenge.'); return INVALID; }
      if (s.min !== undefined && v.length < s.min) { pushIssue(ctx, path, `needs at least ${s.min} item${s.min === 1 ? '' : 's'}, got ${v.length}`); return INVALID; }
      const out: unknown[] = [];
      let ok = true;
      for (let i = 0; i < v.length; i++) {
        const r = check(s.items, v[i], `${path}[${i}]`, ctx);
        if (r === INVALID) ok = false; else out.push(r);
        if (full(ctx)) return INVALID;
      }
      if (!ok) return INVALID;
      if (s.unique) {
        const seen = new Set<unknown>();
        for (let i = 0; i < out.length; i++) {
          if (seen.has(out[i])) { pushIssue(ctx, `${path}[${i}]`, `duplicate entry ${preview(out[i])}`, 'Each entry may appear only once.'); return INVALID; }
          seen.add(out[i]);
        }
      }
      return out;
    }
    case 'obj': return checkObj(s, v, path, ctx);
    case 'rec': {
      if (!isPlainObject(v)) { pushIssue(ctx, path, typeMsg('an object', v)); return INVALID; }
      const keys = Object.keys(v);
      if (keys.length > s.max) { pushIssue(ctx, path, `too many entries (${keys.length}, max ${s.max})`); return INVALID; }
      const out: Record<string, unknown> = {};
      let ok = true;
      for (const k of keys) {
        const kp = keyPath(path, k);
        if (isForbiddenKey(k)) { pushIssue(ctx, kp, `forbidden key "${k}"`, 'Keys "__proto__", "constructor" and "prototype" are rejected for security.'); ok = false; continue; }
        if (check(s.key, k, kp, ctx) === INVALID) { ok = false; continue; }
        const r = check(s.values, v[k], kp, ctx);
        if (r === INVALID) ok = false; else out[k] = r;
        if (full(ctx)) return INVALID;
      }
      return ok ? out : INVALID;
    }
    case 'tagged': {
      if (!isPlainObject(v)) { pushIssue(ctx, path, typeMsg('an object', v)); return INVALID; }
      const t = hasOwn(v, s.tag) ? v[s.tag] : undefined;
      const names = Object.keys(s.variants);
      if (typeof t !== 'string' || !hasOwn(s.variants, t)) {
        const dym = typeof t === 'string' ? didYouMean(t, names) : undefined;
        pushIssue(ctx, keyPath(path, s.tag), t === undefined ? `missing "${s.tag}"` : `unknown ${s.tag} ${preview(t)}`,
          (dym ? `Did you mean "${dym}"? ` : '') + `Allowed: ${listPreview(names, 30)}.`);
        return INVALID;
      }
      return checkObj(s.variants[t], v, path, ctx);
    }
    case 'alt': {
      for (const o of s.options) {
        const scratch: VCtx = { ...ctx, issues: [], maxIssues: 50 };
        const r = check(o, v, path, scratch);
        if (r !== INVALID && !scratch.issues.some((i) => i.severity === 'error')) {
          for (const i of scratch.issues) pushIssue(ctx, i.path, i.message, i.hint, i.severity);
          return r;
        }
      }
      // Report the issues of the option whose basic JSON type matches, if exactly one does.
      const matching = s.options.filter((o) => basicTypeMatches(o, v, ctx.defs));
      if (matching.length === 1) return check(matching[0], v, path, ctx);
      pushIssue(ctx, path, typeMsg(s.label, v));
      return INVALID;
    }
    case 'expr': return ctx.checkExpr(v, path, ctx);
    case 'json': return checkJson(s, v, path, ctx);
    case 'ref': {
      const d = ctx.defs[s.name];
      if (!d) { pushIssue(ctx, path, `internal: unknown definition ${s.name}`); return INVALID; }
      return check(d, v, path, ctx);
    }
  }
}

function basicTypeMatches(s: S, v: unknown, defs: Record<string, S>): boolean {
  switch (s.k) {
    case 'num': return typeof v === 'number';
    case 'str': case 'enum': return typeof v === 'string';
    case 'bool': return typeof v === 'boolean';
    case 'const': return typeof v === typeof s.value && (v === null) === (s.value === null);
    case 'arr': return Array.isArray(v);
    case 'obj': case 'rec': case 'tagged': return isPlainObject(v);
    case 'json': return s.root === 'any' || isPlainObject(v);
    case 'expr': return true;
    case 'alt': return s.options.some((o) => basicTypeMatches(o, v, defs));
    case 'ref': return defs[s.name] ? basicTypeMatches(defs[s.name], v, defs) : false;
  }
}

export function checkObj(s: ObjS, v: unknown, path: string, ctx: VCtx): Checked {
  if (!isPlainObject(v)) {
    pushIssue(ctx, path, typeMsg('an object', v));
    return INVALID;
  }
  const out: Record<string, unknown> = {};
  let ok = true;
  const allowed = Object.keys(s.props);
  for (const k of Object.keys(v)) {
    if (hasOwn(s.props, k)) continue;
    const kp = keyPath(path, k);
    if (isForbiddenKey(k)) {
      pushIssue(ctx, kp, `forbidden key "${k}"`, 'Keys "__proto__", "constructor" and "prototype" are rejected for security.');
    } else {
      const dym = didYouMean(k, allowed);
      pushIssue(ctx, kp, `unknown property "${k.length > 40 ? k.slice(0, 40) + '…' : k}"`,
        dym ? `Did you mean "${dym}"?` : `Allowed properties here: ${listPreview(allowed, 40)}.`);
    }
    ok = false;
    if (full(ctx)) return INVALID;
  }
  for (const k of allowed) {
    const present = hasOwn(v, k) && v[k] !== undefined;
    if (!present) {
      if (s.req.includes(k)) {
        pushIssue(ctx, keyPath(path, k), `missing required property "${k}"`, `Add "${k}": ${describeS(s.props[k], ctx.defs)}.`);
        ok = false;
      }
      continue;
    }
    const r = check(s.props[k], v[k], keyPath(path, k), ctx);
    if (r === INVALID) ok = false; else out[k] = r;
    if (full(ctx)) return INVALID;
  }
  return ok ? out : INVALID;
}

/** Bounded copy of opaque JSON: depth/node caps, finite numbers, forbidden keys rejected. Iterative-safe via caps. */
function checkJson(s: JsonS, v: unknown, path: string, ctx: VCtx): Checked {
  if (s.root === 'object' && !isPlainObject(v)) { pushIssue(ctx, path, typeMsg('an object', v)); return INVALID; }
  let nodes = 0;
  let failed = false;
  const walk = (x: unknown, p: string, depth: number): unknown => {
    if (failed) return null;
    if (++nodes > s.maxNodes) { pushIssue(ctx, path, `data is too large (more than ${s.maxNodes} values)`); failed = true; return null; }
    if (depth > s.maxDepth) { pushIssue(ctx, p, `data is nested too deeply (max depth ${s.maxDepth})`); failed = true; return null; }
    if (x === null || typeof x === 'boolean') return x;
    if (typeof x === 'number') {
      if (!Number.isFinite(x)) { pushIssue(ctx, p, typeMsg('a finite number', x)); failed = true; return null; }
      return x;
    }
    if (typeof x === 'string') {
      if (x.length > 4000) { pushIssue(ctx, p, `string is too long (${x.length} characters, max 4000)`); failed = true; return null; }
      return x;
    }
    if (Array.isArray(x)) {
      if (x.length > s.maxNodes) { pushIssue(ctx, p, `array is too large`); failed = true; return null; }
      const out: unknown[] = [];
      for (let i = 0; i < x.length && !failed; i++) out.push(walk(x[i], `${p}[${i}]`, depth + 1));
      return out;
    }
    if (isPlainObject(x)) {
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(x)) {
        if (failed) break;
        if (isForbiddenKey(k)) { pushIssue(ctx, keyPath(p, k), `forbidden key "${k}"`, 'Keys "__proto__", "constructor" and "prototype" are rejected for security.'); failed = true; break; }
        if (k.length > 200) { pushIssue(ctx, p, 'property name is too long'); failed = true; break; }
        out[k] = walk(x[k], keyPath(p, k), depth + 1);
      }
      return out;
    }
    pushIssue(ctx, p, typeMsg('JSON data', x));
    failed = true;
    return null;
  };
  const r = walk(v, path, 0);
  return failed ? INVALID : r;
}

// ───────────────────────────── JSON Schema generation ─────────────────────────────

export type JsonSchema = Record<string, unknown>;

export function toJsonSchema(s: S, exprRef: string): JsonSchema {
  const d: JsonSchema = {};
  if (s.doc) d.description = s.doc;
  switch (s.k) {
    case 'num':
      d.type = s.int ? 'integer' : 'number';
      if (s.min !== undefined) d.minimum = s.min;
      if (s.max !== undefined) d.maximum = s.max;
      if (s.gt !== undefined) d.exclusiveMinimum = s.gt;
      if (s.lt !== undefined) d.exclusiveMaximum = s.lt;
      return d;
    case 'str':
      d.type = 'string';
      if (s.min !== undefined) d.minLength = s.min;
      d.maxLength = s.max;
      if (s.pattern) d.pattern = s.pattern.source;
      if (s.notIn && s.notIn.length) d.not = { enum: [...s.notIn] };
      return d;
    case 'bool': d.type = 'boolean'; return d;
    case 'const': d.const = s.value; return d;
    case 'enum': d.enum = [...s.values]; return d;
    case 'arr':
      d.type = 'array';
      d.items = toJsonSchema(s.items, exprRef);
      if (s.min !== undefined) d.minItems = s.min;
      d.maxItems = s.max;
      if (s.unique) d.uniqueItems = true;
      return d;
    case 'obj': {
      d.type = 'object';
      const props: JsonSchema = {};
      for (const [k, v] of Object.entries(s.props)) props[k] = toJsonSchema(v, exprRef);
      d.properties = props;
      if (s.req.length) d.required = [...s.req];
      d.additionalProperties = false;
      return d;
    }
    case 'rec':
      d.type = 'object';
      d.propertyNames = toJsonSchema(s.key, exprRef);
      d.additionalProperties = toJsonSchema(s.values, exprRef);
      d.maxProperties = s.max;
      return d;
    case 'tagged':
      d.type = 'object';
      d.required = [s.tag];
      d.properties = { [s.tag]: { enum: Object.keys(s.variants) } };
      d.oneOf = Object.values(s.variants).map((o) => toJsonSchema(o, exprRef));
      return d;
    case 'alt':
      d.anyOf = s.options.map((o) => toJsonSchema(o, exprRef));
      return d;
    case 'expr': d.$ref = exprRef; return d;
    case 'json':
      if (s.root === 'object') d.type = 'object';
      d.$ref = '#/$defs/safeJson';
      return d;
    case 'ref': d.$ref = `#/$defs/${s.name}`; return d;
  }
}
