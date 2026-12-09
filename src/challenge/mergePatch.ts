/**
 * RFC 7386 JSON Merge Patch, prototype-pollution safe: forbidden keys are
 * skipped and results are fresh plain objects. Inputs are never mutated.
 */
import { cloneJson, isForbiddenKey, isPlainObject } from './util';

export function applyMergePatch(target: unknown, patch: unknown, depth = 0): unknown {
  if (!isPlainObject(patch)) return cloneJson(patch);
  if (depth > 64) return cloneJson(target);
  const out: Record<string, unknown> = {};
  if (isPlainObject(target)) {
    for (const k of Object.keys(target)) {
      if (isForbiddenKey(k)) continue;
      out[k] = cloneJson(target[k]);
    }
  }
  for (const k of Object.keys(patch)) {
    if (isForbiddenKey(k)) continue;
    const pv = patch[k];
    if (pv === null) delete out[k];
    else out[k] = applyMergePatch(out[k], pv, depth + 1);
  }
  return out;
}
