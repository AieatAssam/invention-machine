/**
 * Strict parsing of untrusted genome JSON. Builds a fresh object from known
 * keys only (no prototype pollution: `__proto__`/`constructor`/`prototype`
 * keys are rejected, accessors and non-plain objects are refused), checks
 * array sizes before iterating, then runs context-free structural validation.
 * Never throws.
 */
import { GENOME_LIMITS } from '../core';
import type { Genome, ValidationIssue } from '../core';
import { FORBIDDEN_KEYS, MAX_STRING, validateStructure } from './validate';

const L = GENOME_LIMITS;
export const MAX_GENOME_JSON_BYTES = 1024 * 1024;

type Issues = ValidationIssue[];
type Obj = Record<string, unknown>;

class Reject extends Error {}

const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

function isPlain(x: unknown): x is Obj {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return false;
  const proto = Object.getPrototypeOf(x);
  return proto === Object.prototype || proto === null;
}

interface P { issues: Issues; nodes: number }

function err(st: P, code: string, message: string, path: string): void {
  st.issues.push({ severity: 'error', code, message, path });
}

/** Read an own data property (never invokes getters). */
function get(o: Obj, k: string): unknown {
  const d = Object.getOwnPropertyDescriptor(o, k);
  if (!d) return undefined;
  if (d.get || d.set) throw new Reject(`accessor property '${k}'`);
  return d.value;
}

function checkKeys(st: P, o: Obj, allowed: readonly string[], path: string): void {
  const keys = Object.getOwnPropertyNames(o);
  if (keys.length > 64) { err(st, 'too-many-keys', `${path} has too many keys`, path); return; }
  for (const k of keys) {
    if (FORBIDDEN_KEYS.has(k)) err(st, 'forbidden-key', `${path}.${k} is not allowed`, `${path}.${k}`);
    else if (!allowed.includes(k)) st.issues.push({ severity: 'warning', code: 'unknown-key', message: `${path}.${k} ignored`, path: `${path}.${k}` });
  }
  if (Object.getOwnPropertySymbols(o).length) err(st, 'type', `${path} has symbol keys`, path);
}

function obj(st: P, v: unknown, path: string, allowed: readonly string[]): Obj | null {
  if (++st.nodes > 20000) throw new Reject('too many nodes');
  if (!isPlain(v)) { err(st, 'type', `${path} must be a plain object`, path); return null; }
  checkKeys(st, v, allowed, path);
  return v;
}

function num(st: P, o: Obj, k: string, path: string, optional = false): number | undefined {
  const v = get(o, k);
  if (v === undefined && optional) return undefined;
  if (typeof v !== 'number' || !Number.isFinite(v)) { err(st, 'not-finite', `${path}.${k} must be a finite number`, `${path}.${k}`); return 0; }
  return v;
}

function str(st: P, o: Obj, k: string, path: string, optional = false, max = 64): string | undefined {
  const v = get(o, k);
  if (v === undefined && optional) return undefined;
  if (typeof v !== 'string' || v.length > max) { err(st, 'type', `${path}.${k} must be a string ≤ ${max} chars`, `${path}.${k}`); return ''; }
  return v;
}

function bool(st: P, o: Obj, k: string, path: string, optional = false): boolean | undefined {
  const v = get(o, k);
  if (v === undefined && optional) return undefined;
  if (typeof v !== 'boolean') { err(st, 'type', `${path}.${k} must be a boolean`, `${path}.${k}`); return false; }
  return v;
}

function vec(st: P, v: unknown, path: string): { x: number; y: number } {
  const o = obj(st, v, path, ['x', 'y']);
  if (!o) return { x: 0, y: 0 };
  return { x: num(st, o, 'x', path)!, y: num(st, o, 'y', path)! };
}

function arr(st: P, v: unknown, path: string, max: number, min = 0): unknown[] {
  if (!Array.isArray(v)) { err(st, 'type', `${path} must be an array`, path); return []; }
  if (v.length > max || v.length < min) { err(st, 'limit', `${path} must have ${min}..${max} entries (has ${v.length})`, path); return []; }
  if (Object.getPrototypeOf(v) !== Array.prototype) { err(st, 'type', `${path} must be a plain array`, path); return []; }
  const out: unknown[] = [];
  for (let i = 0; i < v.length; i++) {
    const d = Object.getOwnPropertyDescriptor(v, i);
    if (!d || d.get || d.set) throw new Reject(`${path}[${i}] is not a data element`);
    out.push(d.value);
  }
  return out;
}

function ref(st: P, v: unknown, path: string): { part: string } | { mount: string } {
  const o = obj(st, v, path, ['part', 'mount']);
  if (!o) return { part: '' };
  const hasP = own(o, 'part'), hasM = own(o, 'mount');
  if (hasP === hasM) { err(st, 'ref', `${path} must have exactly one of part / mount`, path); return { part: '' }; }
  return hasP ? { part: str(st, o, 'part', path)! } : { mount: str(st, o, 'mount', path, false, 128)! };
}

const BASE_PART = ['id', 'kind', 'x', 'y', 'angle', 'density', 'friction', 'restitution', 'layer'];
const PART_KEYS: Record<string, string[]> = {
  beam: ['length', 'thickness'], plate: ['width', 'height'], wheel: ['radius'], weight: ['radius'],
  gear: ['radius', 'teeth'], cam: ['baseRadius', 'lobeRadius', 'eccentricity'], polygon: ['vertices'],
};

function part(st: P, v: unknown, path: string): unknown {
  const pre = isPlain(v) ? get(v, 'kind') : undefined;
  const kind = typeof pre === 'string' && own(PART_KEYS, pre) ? pre : null;
  const o = obj(st, v, path, [...BASE_PART, ...(kind ? PART_KEYS[kind] : [])]);
  if (!o) return null;
  if (!kind) { err(st, 'part-kind', `${path}.kind unknown`, `${path}.kind`); return null; }
  const out: Obj = { id: str(st, o, 'id', path), kind };
  for (const k of ['x', 'y', 'angle', 'density', 'friction', 'restitution', 'layer']) out[k] = num(st, o, k, path);
  if (kind === 'polygon') out.vertices = arr(st, get(o, 'vertices'), `${path}.vertices`, L.maxPolygonVertices, 3).map((x, i) => vec(st, x, `${path}.vertices[${i}]`));
  else for (const k of PART_KEYS[kind]) out[k] = num(st, o, k, path);
  return out;
}

function motor(st: P, v: unknown, path: string): unknown {
  if (v === null || v === undefined) return v ?? null;
  const o = obj(st, v, path, ['mode', 'maxTorque', 'maxSpeed', 'controller']);
  if (!o) return null;
  const mode = get(o, 'mode');
  if (mode !== 'velocity' && mode !== 'position') err(st, 'motor-mode', `${path}.mode invalid`, `${path}.mode`);
  return { mode, maxTorque: num(st, o, 'maxTorque', path), maxSpeed: num(st, o, 'maxSpeed', path), controller: str(st, o, 'controller', path) };
}

function pair(st: P, v: unknown, path: string): [number, number] {
  const a = arr(st, v, path, 2, 2);
  if (a.length !== 2 || typeof a[0] !== 'number' || typeof a[1] !== 'number' || !Number.isFinite(a[0]) || !Number.isFinite(a[1])) { err(st, 'not-finite', `${path} must be two finite numbers`, path); return [0, 0]; }
  return [a[0], a[1]];
}

const BASE_JOINT = ['id', 'kind', 'a', 'b', 'anchorA', 'anchorB', 'breakForce'];
const JOINT_KEYS: Record<string, string[]> = {
  revolute: ['limits', 'motor', 'stiffness', 'damping', 'restAngle'],
  prismatic: ['axis', 'limits', 'motor', 'stiffness', 'damping', 'restPosition'],
  weld: [], spring: ['restLength', 'stiffness', 'damping'], distance: ['length', 'rope'],
};

function joint(st: P, v: unknown, path: string): unknown {
  const pre = isPlain(v) ? get(v, 'kind') : undefined;
  const kind = typeof pre === 'string' && own(JOINT_KEYS, pre) ? pre : null;
  const o = obj(st, v, path, [...BASE_JOINT, ...(kind ? JOINT_KEYS[kind] : [])]);
  if (!o) return null;
  if (!kind) { err(st, 'joint-kind', `${path}.kind unknown`, `${path}.kind`); return null; }
  const out: Obj = {
    id: str(st, o, 'id', path), kind, a: ref(st, get(o, 'a'), `${path}.a`), b: ref(st, get(o, 'b'), `${path}.b`),
    anchorA: vec(st, get(o, 'anchorA'), `${path}.anchorA`), anchorB: vec(st, get(o, 'anchorB'), `${path}.anchorB`),
  };
  const bf = get(o, 'breakForce');
  if (bf === null) out.breakForce = null; else if (bf !== undefined) out.breakForce = num(st, o, 'breakForce', path);
  const optNum = (k: string) => { const x = num(st, o, k, path, true); if (x !== undefined) out[k] = x; };
  switch (kind) {
    case 'revolute': {
      const lim = get(o, 'limits');
      out.limits = lim === null || lim === undefined ? null : pair(st, lim, `${path}.limits`);
      out.motor = motor(st, get(o, 'motor'), `${path}.motor`);
      optNum('stiffness'); optNum('damping'); optNum('restAngle');
      break;
    }
    case 'prismatic':
      out.axis = vec(st, get(o, 'axis'), `${path}.axis`);
      out.limits = pair(st, get(o, 'limits'), `${path}.limits`);
      out.motor = motor(st, get(o, 'motor'), `${path}.motor`);
      optNum('stiffness'); optNum('damping'); optNum('restPosition');
      break;
    case 'spring': out.restLength = num(st, o, 'restLength', path); out.stiffness = num(st, o, 'stiffness', path); out.damping = num(st, o, 'damping', path); break;
    case 'distance': { out.length = num(st, o, 'length', path); const r = bool(st, o, 'rope', path, true); if (r !== undefined) out.rope = r; break; }
  }
  return out;
}

function sensor(st: P, v: unknown, path: string): unknown {
  const pre = isPlain(v) ? get(v, 'kind') : undefined;
  const keys: Record<string, string[]> = { contact: ['part'], tilt: ['part'], speed: ['part'], jointAngle: ['joint'], distance: ['part', 'origin', 'direction', 'range'] };
  const kind = typeof pre === 'string' && own(keys, pre) ? pre : null;
  const o = obj(st, v, path, ['id', 'kind', ...(kind ? keys[kind] : [])]);
  if (!o) return null;
  if (!kind) { err(st, 'sensor-kind', `${path}.kind unknown`, `${path}.kind`); return null; }
  const out: Obj = { id: str(st, o, 'id', path), kind };
  if (kind === 'jointAngle') out.joint = str(st, o, 'joint', path);
  else out.part = str(st, o, 'part', path);
  if (kind === 'distance') { out.origin = vec(st, get(o, 'origin'), `${path}.origin`); out.direction = num(st, o, 'direction', path); out.range = num(st, o, 'range', path); }
  return out;
}

function controller(st: P, v: unknown, path: string): unknown {
  const pre = isPlain(v) ? get(v, 'kind') : undefined;
  const keys: Record<string, string[]> = {
    constant: ['value'], oscillator: ['waveform', 'amplitude', 'frequency', 'phase', 'offset'], neuron: ['inputs', 'bias', 'tau'],
    threshold: ['sensor', 'threshold', 'hysteresis', 'low', 'high'], sequence: ['steps', 'loop'],
  };
  const kind = typeof pre === 'string' && own(keys, pre) ? pre : null;
  const o = obj(st, v, path, ['id', 'kind', ...(kind ? keys[kind] : [])]);
  if (!o) return null;
  if (!kind) { err(st, 'controller-kind', `${path}.kind unknown`, `${path}.kind`); return null; }
  const out: Obj = { id: str(st, o, 'id', path), kind };
  switch (kind) {
    case 'constant': out.value = num(st, o, 'value', path); break;
    case 'oscillator': {
      const w = get(o, 'waveform');
      if (w !== 'sine' && w !== 'square' && w !== 'triangle') err(st, 'waveform', `${path}.waveform invalid`, `${path}.waveform`);
      out.waveform = w;
      for (const k of ['amplitude', 'frequency', 'phase', 'offset']) out[k] = num(st, o, k, path);
      break;
    }
    case 'neuron': {
      out.inputs = arr(st, get(o, 'inputs'), `${path}.inputs`, L.maxNeuronInputs).map((x, i) => {
        const p = `${path}.inputs[${i}]`;
        const io = obj(st, x, p, ['sensor', 'weight']);
        return io ? { sensor: str(st, io, 'sensor', p), weight: num(st, io, 'weight', p) } : { sensor: '', weight: 0 };
      });
      out.bias = num(st, o, 'bias', path);
      const tau = num(st, o, 'tau', path, true);
      if (tau !== undefined) out.tau = tau;
      break;
    }
    case 'threshold':
      out.sensor = str(st, o, 'sensor', path);
      for (const k of ['threshold', 'hysteresis', 'low', 'high']) out[k] = num(st, o, k, path);
      break;
    case 'sequence':
      out.steps = arr(st, get(o, 'steps'), `${path}.steps`, L.maxSequenceSteps, 1).map((x, i) => {
        const p = `${path}.steps[${i}]`;
        const so = obj(st, x, p, ['duration', 'value']);
        return so ? { duration: num(st, so, 'duration', p), value: num(st, so, 'value', p) } : { duration: 0, value: 0 };
      });
      out.loop = bool(st, o, 'loop', path);
      break;
  }
  return out;
}

export interface ParseOptions {
  /** Return the typed genome even when GENOME_LIMITS / reference checks fail (shape must still be correct). Default false. */
  lenient?: boolean;
}

/** Strictly parse untrusted JSON (value or string) into a Genome. Never throws. */
export function parseGenome(json: unknown, opts: ParseOptions = {}): { genome?: Genome; issues: ValidationIssue[] } {
  const st: P = { issues: [], nodes: 0 };
  try {
    let v = json;
    if (typeof v === 'string') {
      if (v.length > MAX_GENOME_JSON_BYTES) return { issues: [{ severity: 'error', code: 'too-large', message: `JSON larger than ${MAX_GENOME_JSON_BYTES} bytes` }] };
      try { v = JSON.parse(v); } catch { return { issues: [{ severity: 'error', code: 'json', message: 'invalid JSON' }] }; }
    }
    const o = obj(st, v, 'genome', ['formatVersion', 'id', 'name', 'parts', 'joints', 'gears', 'sensors', 'controllers', 'lineage', 'meta']);
    if (!o) return { issues: st.issues };
    const g: Obj = {
      formatVersion: get(o, 'formatVersion'),
      id: str(st, o, 'id', 'genome'),
      parts: arr(st, get(o, 'parts'), 'parts', L.maxParts).map((x, i) => part(st, x, `parts[${i}]`)),
      joints: arr(st, get(o, 'joints'), 'joints', L.maxJoints).map((x, i) => joint(st, x, `joints[${i}]`)),
      gears: arr(st, get(o, 'gears'), 'gears', L.maxGears).map((x, i) => {
        const p = `gears[${i}]`;
        const go = obj(st, x, p, ['id', 'jointA', 'jointB', 'ratio']);
        return go ? { id: str(st, go, 'id', p), jointA: str(st, go, 'jointA', p), jointB: str(st, go, 'jointB', p), ratio: num(st, go, 'ratio', p) } : null;
      }),
      sensors: arr(st, get(o, 'sensors'), 'sensors', L.maxSensors).map((x, i) => sensor(st, x, `sensors[${i}]`)),
      controllers: arr(st, get(o, 'controllers'), 'controllers', L.maxControllers).map((x, i) => controller(st, x, `controllers[${i}]`)),
    };
    const name = str(st, o, 'name', 'genome', true, MAX_STRING);
    if (name !== undefined) g.name = name;
    const lo = obj(st, get(o, 'lineage'), 'lineage', ['parents', 'generation', 'operator', 'experiment']);
    if (lo) {
      const lin: Obj = {
        parents: arr(st, get(lo, 'parents'), 'lineage.parents', 16).map((x, i) => {
          if (typeof x !== 'string' || x.length > 64) err(st, 'type', `lineage.parents[${i}] must be a string`, `lineage.parents[${i}]`);
          return x;
        }),
        generation: num(st, lo, 'generation', 'lineage'),
        operator: str(st, lo, 'operator', 'lineage', false, MAX_STRING),
      };
      const ex = str(st, lo, 'experiment', 'lineage', true, MAX_STRING);
      if (ex !== undefined) lin.experiment = ex;
      g.lineage = lin;
    }
    const metaV = get(o, 'meta');
    if (metaV !== undefined) {
      if (!isPlain(metaV)) err(st, 'type', 'meta must be a plain object', 'meta');
      else {
        const keys = Object.getOwnPropertyNames(metaV);
        if (keys.length > 64) err(st, 'meta', 'meta has too many keys', 'meta');
        else {
          const meta: Obj = {};
          for (const k of keys) {
            if (FORBIDDEN_KEYS.has(k)) { err(st, 'forbidden-key', `meta.${k} is not allowed`, `meta.${k}`); continue; }
            const x = get(metaV, k);
            if (typeof x === 'boolean' || (typeof x === 'number' && Number.isFinite(x)) || (typeof x === 'string' && x.length <= MAX_STRING)) meta[k] = x;
            else err(st, 'meta', `meta.${k} must be a finite number, boolean or short string`, `meta.${k}`);
          }
          g.meta = meta;
        }
      }
    }
    const shapeErrors = st.issues.some((i) => i.severity === 'error');
    if (shapeErrors) return { issues: st.issues };
    const genome = g as unknown as Genome;
    const structural = validateStructure(genome);
    const issues = [...st.issues, ...structural];
    if (structural.some((i) => i.severity === 'error') && !opts.lenient) return { issues };
    return { genome, issues };
  } catch (e) {
    st.issues.push({ severity: 'error', code: 'rejected', message: e instanceof Reject ? e.message : 'malformed input' });
    return { issues: st.issues };
  }
}
