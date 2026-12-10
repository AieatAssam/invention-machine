/** Schema-aware hints for the JSON tab: walk the published JSON Schema along a validator path. */
import { buildChallengeJsonSchema } from '@/challenge';

type Js = Record<string, unknown>;
let cached: Js | null = null;
const root = (): Js => (cached ??= buildChallengeJsonSchema() as unknown as Js);

export interface SchemaHint {
  path: string;
  description?: string;
  type?: string;
  enumValues?: string[];
  properties?: string[];
  required?: string[];
  range?: string;
}

/** Split "$.a.b[0]["x y"]" into ['a','b',0,'x y']. */
export function splitPath(path: string): (string | number)[] {
  const out: (string | number)[] = [];
  const re = /\.([A-Za-z_][A-Za-z0-9_]*)|\[(\d+)\]|\[("(?:[^"\\]|\\.)*")\]/g;
  let m: RegExpExecArray | null;
  const body = path.startsWith('$') ? path.slice(1) : path;
  while ((m = re.exec(body))) {
    if (m[1] !== undefined) out.push(m[1]);
    else if (m[2] !== undefined) out.push(Number(m[2]));
    else { try { out.push(JSON.parse(m[3]) as string); } catch { out.push(m[3]); } }
  }
  return out;
}

function deref(s: Js | undefined, depth = 0): Js | undefined {
  if (!s || depth > 8) return s;
  const ref = s.$ref;
  if (typeof ref === 'string' && ref.startsWith('#/$defs/')) {
    const defs = root().$defs as Record<string, Js> | undefined;
    const target = defs?.[ref.slice(8)];
    return target ? deref({ ...target, ...(s.description ? { description: s.description } : {}) }, depth + 1) : s;
  }
  return s;
}

function alternatives(s: Js): Js[] {
  const alts = [...((s.oneOf as Js[] | undefined) ?? []), ...((s.anyOf as Js[] | undefined) ?? [])].map((x) => deref(x)).filter(Boolean) as Js[];
  return alts.length ? alts : [s];
}

function child(s: Js, seg: string | number): Js | undefined {
  for (const alt of alternatives(s)) {
    if (typeof seg === 'number') {
      if (alt.items) return deref(alt.items as Js);
      if (Array.isArray(alt.prefixItems)) return deref((alt.prefixItems as Js[])[seg]);
    } else {
      const props = alt.properties as Record<string, Js> | undefined;
      if (props && Object.prototype.hasOwnProperty.call(props, seg)) return deref(props[seg]);
      if (alt.additionalProperties && typeof alt.additionalProperties === 'object') return deref(alt.additionalProperties as Js);
      const pp = alt.patternProperties as Record<string, Js> | undefined;
      if (pp) { const first = Object.values(pp)[0]; if (first) return deref(first); }
    }
  }
  return undefined;
}

export function schemaHint(path: string): SchemaHint | null {
  let s: Js | undefined = deref(root());
  for (const seg of splitPath(path)) {
    if (!s) return null;
    s = child(s, seg);
  }
  if (!s) return null;
  const alts = alternatives(s);
  const props = new Set<string>(); const req = new Set<string>(); const enums = new Set<string>(); const types = new Set<string>();
  for (const a of alts) {
    for (const k of Object.keys((a.properties as object) ?? {})) props.add(k);
    for (const k of (a.required as string[] | undefined) ?? []) req.add(k);
    for (const e of (a.enum as unknown[] | undefined) ?? []) enums.add(String(e));
    if (a.const !== undefined) enums.add(String(a.const));
    if (typeof a.type === 'string') types.add(a.type); else if (Array.isArray(a.type)) for (const t of a.type) types.add(String(t));
  }
  const lo = s.minimum ?? s.exclusiveMinimum, hi = s.maximum ?? s.exclusiveMaximum;
  return {
    path,
    description: (s.description as string | undefined) ?? (alts.find((a) => a.description)?.description as string | undefined),
    type: types.size ? [...types].join(' | ') : undefined,
    enumValues: enums.size ? [...enums].slice(0, 40) : undefined,
    properties: props.size ? [...props] : undefined,
    required: req.size ? [...req] : undefined,
    range: lo !== undefined || hi !== undefined ? `${lo ?? '−∞'} … ${hi ?? '∞'}` : undefined,
  };
}
