/** Minimal structural checker used by the replay and snapshot decoders. */
import type { ValidationIssue } from '../core';
import { DANGEROUS_KEYS, isFiniteNumber, isPlainObject } from './util';

export class Checker {
  issues: ValidationIssue[] = [];
  private errorCount = 0;
  constructor(private maxIssues = 200) {}
  private push(i: ValidationIssue) {
    if (i.severity === 'error') this.errorCount++;
    if (this.issues.length < this.maxIssues) this.issues.push(i);
  }
  error(path: string, code: string, message: string) { this.push({ severity: 'error', code, message, path }); }
  warning(path: string, code: string, message: string) { this.push({ severity: 'warning', code, message, path }); }
  get failed() { return this.errorCount > 0; }
  get errors() { return this.errorCount; }

  obj(v: unknown, path: string): Record<string, unknown> | null {
    if (!isPlainObject(v)) { this.error(path, 'type', `${path || 'value'} must be an object.`); return null; }
    return v;
  }
  /** Any JS number (non-finite allowed when `finite` is false). */
  num(v: unknown, path: string, opts: { min?: number; max?: number; finite?: boolean; int?: boolean } = {}): number {
    const finite = opts.finite ?? true;
    if (typeof v !== 'number' || (finite && !Number.isFinite(v))) { this.error(path, 'not-number', `${path} must be a${finite ? ' finite' : ''} number.`); return 0; }
    if (opts.int && !Number.isInteger(v)) { this.error(path, 'not-integer', `${path} must be an integer.`); return 0; }
    if ((opts.min !== undefined && v < opts.min) || (opts.max !== undefined && v > opts.max)) { this.error(path, 'out-of-range', `${path} is out of range.`); return 0; }
    return v;
  }
  optNum(v: unknown, path: string, opts: { min?: number; max?: number; finite?: boolean; int?: boolean } = {}): number | undefined {
    return v === undefined ? undefined : this.num(v, path, opts);
  }
  str(v: unknown, path: string, maxLen = 4000): string {
    if (typeof v !== 'string') { this.error(path, 'type', `${path} must be a string.`); return ''; }
    if (v.length > maxLen) { this.error(path, 'too-long', `${path} exceeds ${maxLen} characters.`); return ''; }
    return v;
  }
  optStr(v: unknown, path: string, maxLen = 4000): string | undefined { return v === undefined ? undefined : this.str(v, path, maxLen); }
  bool(v: unknown, path: string): boolean {
    if (typeof v !== 'boolean') { this.error(path, 'type', `${path} must be a boolean.`); return false; }
    return v;
  }
  arr(v: unknown, path: string, max: number): unknown[] {
    if (!Array.isArray(v)) { this.error(path, 'type', `${path} must be an array.`); return []; }
    if (v.length > max) { this.error(path, 'too-many', `${path} has more than ${max} entries.`); return []; }
    return v;
  }
  oneOf<T extends string>(v: unknown, path: string, allowed: readonly T[]): T {
    if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v)) { this.error(path, 'bad-enum', `${path} must be one of ${allowed.join(', ')}.`); return allowed[0]; }
    return v as T;
  }
  vec(v: unknown, path: string, bound = 1e6): { x: number; y: number } {
    const o = this.obj(v, path);
    if (!o) return { x: 0, y: 0 };
    return { x: this.num(o.x, `${path}.x`, { min: -bound, max: bound }), y: this.num(o.y, `${path}.y`, { min: -bound, max: bound }) };
  }
  /** Record<string, number> (numbers may be non-finite if `finite` false). */
  numRecord(v: unknown, path: string, maxKeys = 256, finite = false): Record<string, number> {
    const o = this.obj(v, path);
    const out: Record<string, number> = {};
    if (!o) return out;
    const keys = Object.keys(o);
    if (keys.length > maxKeys) { this.error(path, 'too-many', `${path} has too many keys.`); return out; }
    for (const k of keys) {
      if (DANGEROUS_KEYS.has(k) || k.length > 256) { this.warning(`${path}.${k}`, 'dangerous-key', 'Key removed.'); continue; }
      const n = this.num(o[k], `${path}.${k}`, { finite });
      Object.defineProperty(out, k, { value: n, enumerable: true, writable: true, configurable: true });
    }
    return out;
  }
  finiteOrZero(v: unknown): number { return isFiniteNumber(v) ? v : 0; }
}
