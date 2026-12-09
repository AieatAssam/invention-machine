/**
 * Safe path mini-language used by variations, e.g.
 *   "world.gravity.y", "objects[0].pose.x", "objects[crate].mass", "materials.ice.friction".
 * `[n]` indexes an array; `[id]` selects the array element whose `id` equals it.
 * Only own data properties are followed; "__proto__"/"constructor"/"prototype" are rejected.
 */
import { hasOwn, isForbiddenKey, isPlainObject } from './util';

export type PathSeg = { key: string } | { index: number } | { id: string };

const KEY = /^[A-Za-z_][A-Za-z0-9_-]{0,63}/;
const BRACKET = /^\[([0-9]{1,4}|[A-Za-z0-9_][A-Za-z0-9_-]{0,63})\]/;

/** Paths whose first segment(s) may not be varied. */
const BLOCKED = new Set(['formatVersion', 'id', 'variations', 'difficultyLevels', 'reference', 'difficulty']);

export function parseSpecPath(path: string): { ok: true; segs: PathSeg[] } | { ok: false; error: string } {
  if (typeof path !== 'string' || path.length === 0 || path.length > 200) return { ok: false, error: 'path must be a non-empty string (max 200 chars)' };
  const segs: PathSeg[] = [];
  let rest = path;
  let first = true;
  while (rest.length > 0) {
    if (segs.length >= 16) return { ok: false, error: 'path has too many segments (max 16)' };
    if (!first && rest[0] === '.') rest = rest.slice(1);
    else if (!first && rest[0] !== '[') return { ok: false, error: `unexpected "${rest[0]}" in path` };
    if (rest[0] === '[') {
      const m = BRACKET.exec(rest);
      if (!m) return { ok: false, error: `invalid bracket segment near "${rest.slice(0, 20)}" (use [0] or [id])` };
      const inner = m[1];
      if (/^[0-9]+$/.test(inner)) segs.push({ index: Number(inner) });
      else {
        if (isForbiddenKey(inner)) return { ok: false, error: `forbidden segment "${inner}"` };
        segs.push({ id: inner });
      }
      rest = rest.slice(m[0].length);
    } else {
      const m = KEY.exec(rest);
      if (!m) return { ok: false, error: `invalid property name near "${rest.slice(0, 20)}"` };
      if (isForbiddenKey(m[0])) return { ok: false, error: `forbidden segment "${m[0]}"` };
      segs.push({ key: m[0] });
      rest = rest.slice(m[0].length);
    }
    first = false;
  }
  if (segs.length === 0) return { ok: false, error: 'empty path' };
  const head = segs[0];
  if ('key' in head && BLOCKED.has(head.key)) return { ok: false, error: `"${head.key}" cannot be varied` };
  if (segs.length === 2 && 'key' in head && head.key === 'simulation' && 'key' in segs[1] && segs[1].key === 'timestep') {
    return { ok: false, error: '"simulation.timestep" cannot be varied (only 1/60, 1/120, 1/240 are allowed)' };
  }
  return { ok: true, segs };
}

/** Locate the container and key of the value at `segs`. Returns null when it does not exist. */
export function locate(root: unknown, segs: PathSeg[]): { container: Record<string, unknown> | unknown[]; key: string | number } | null {
  let cur: unknown = root;
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    const last = i === segs.length - 1;
    let container: Record<string, unknown> | unknown[];
    let key: string | number;
    if ('key' in s) {
      if (!isPlainObject(cur) || !hasOwn(cur, s.key)) return null;
      container = cur; key = s.key;
    } else if ('index' in s) {
      if (!Array.isArray(cur) || s.index >= cur.length) return null;
      container = cur; key = s.index;
    } else {
      if (!Array.isArray(cur)) return null;
      const idx = cur.findIndex((e) => isPlainObject(e) && e.id === s.id);
      if (idx < 0) return null;
      container = cur; key = idx;
    }
    if (last) return { container, key };
    cur = Array.isArray(container) ? container[key as number] : container[key as string];
  }
  return null;
}

export function getNumberAt(root: unknown, segs: PathSeg[]): number | null {
  const l = locate(root, segs);
  if (!l) return null;
  const v = Array.isArray(l.container) ? l.container[l.key as number] : l.container[l.key as string];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export function setNumberAt(root: unknown, segs: PathSeg[], value: number): boolean {
  const l = locate(root, segs);
  if (!l) return false;
  if (Array.isArray(l.container)) l.container[l.key as number] = value;
  else l.container[l.key as string] = value;
  return true;
}

/** Key path (object keys and array indices only, ids resolved) — used to look up the field descriptor. */
export function concreteKeys(root: unknown, segs: PathSeg[]): (string | number)[] | null {
  const out: (string | number)[] = [];
  let cur: unknown = root;
  for (const s of segs) {
    if ('key' in s) {
      if (!isPlainObject(cur) || !hasOwn(cur, s.key)) return null;
      out.push(s.key); cur = cur[s.key];
    } else {
      if (!Array.isArray(cur)) return null;
      const idx = 'index' in s ? s.index : cur.findIndex((e) => isPlainObject(e) && e.id === s.id);
      if (idx < 0 || idx >= cur.length) return null;
      out.push(idx); cur = cur[idx];
    }
  }
  return out;
}
