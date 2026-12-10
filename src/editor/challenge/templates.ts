/**
 * Objective templates: plain-language scoring building blocks that generate
 * expressions. Each template declares typed parameters (bound in the UI by
 * picking entities on the canvas) and can emit a NUMBER expression (objective
 * / penalty) and/or a BOOLEAN expression (success / disqualifier).
 */
import type { ChallengeSpec, Expr, ExprNode, ObjectiveSpec, Vec2 } from '@/core';
import { allTags } from './exprTools';
import { entityPosition, regionWorldPose } from './entities';

export type TemplateTarget = 'objective' | 'success' | 'penalty' | 'disqualify';
export type TemplateParamKind = 'body' | 'object' | 'region' | 'tag' | 'joint' | 'number';

export interface TemplateParam {
  name: string;
  label: string;
  kind: TemplateParamKind;
  unit?: string;
  /** For numbers. */
  default?: number;
  min?: number;
}

export type TemplateValues = Record<string, string | number>;

export interface NumberOut { expr: Expr; goal: ObjectiveSpec['goal']; normalize: ObjectiveSpec['normalize']; unit?: string; label: string }
export interface BoolOut { expr: Expr; label: string }

export interface ObjectiveTemplate {
  id: string;
  label: string;
  description: string;
  params: TemplateParam[];
  num?: (v: TemplateValues, spec: ChallengeSpec) => NumberOut;
  bool?: (v: TemplateValues, spec: ChallengeSpec) => BoolOut;
  /** Preferred use for the boolean form. */
  boolRole?: 'success' | 'disqualify';
}

const str = (v: TemplateValues, k: string, d = ''): string => (typeof v[k] === 'string' ? (v[k] as string) : d);
const nbr = (v: TemplateValues, k: string, d: number): number => (typeof v[k] === 'number' && Number.isFinite(v[k]) ? (v[k] as number) : d);
const r2 = (x: number) => Math.round(x * 100) / 100;
const nice = (x: number) => (x >= 10 ? Math.ceil(x) : x >= 1 ? Math.ceil(x * 2) / 2 : r2(Math.max(0.1, x)));

function refLabel(ref: string): string { return ref === 'machine' ? 'machine' : ref.replace(/^\w+:/, ''); }

/** Rough start position of a body ref (machine → spawn). */
function startPos(spec: ChallengeSpec, ref: string): Vec2 | null {
  if (ref === 'machine') return { x: spec.build.spawn.x, y: spec.build.spawn.y };
  if (ref.startsWith('object:')) return entityPosition(spec, { kind: 'object', id: ref.slice(7) });
  return null;
}
function regionCentre(spec: ChallengeSpec, id: string): Vec2 | null {
  const r = spec.regions.find((x) => x.id === id);
  return r ? regionWorldPose(spec, r) : null;
}
const node = (op: string, extra: Record<string, unknown> = {}, args?: Expr[]): ExprNode => ({ op, ...extra, ...(args ? { args } : {}) });
const inRegion = (ref: string, region: string) => node('inRegion', { ref, region });

export const TEMPLATES: ObjectiveTemplate[] = [
  {
    id: 'reach-region', label: 'Entity reaches region',
    description: 'Minimise the final distance from the entity to a region (0 inside). As a condition: the entity ends inside the region.',
    params: [{ name: 'ref', label: 'Entity', kind: 'body' }, { name: 'region', label: 'Region', kind: 'region' }],
    num: (v, spec) => {
      const ref = str(v, 'ref', 'machine'), region = str(v, 'region');
      const a = startPos(spec, ref), b = regionCentre(spec, region);
      const worst = a && b ? nice(Math.hypot(a.x - b.x, a.y - b.y)) : 10;
      return { expr: node('distanceToRegion', { ref, region }), goal: 'minimize', normalize: { worst: Math.max(0.1, worst), best: 0 }, unit: 'm', label: `Distance from ${refLabel(ref)} to ${region}` };
    },
    bool: (v) => ({ expr: inRegion(str(v, 'ref', 'machine'), str(v, 'region')), label: `${refLabel(str(v, 'ref', 'machine'))} ends in ${str(v, 'region')}` }),
    boolRole: 'success',
  },
  {
    id: 'hold-in-region', label: 'Hold in region for N seconds',
    description: 'Time the entity spends inside the region (objective), or: it stays inside continuously for N seconds at some point (condition).',
    params: [{ name: 'ref', label: 'Entity', kind: 'body' }, { name: 'region', label: 'Region', kind: 'region' }, { name: 'seconds', label: 'Seconds', kind: 'number', unit: 's', default: 3, min: 0.1 }],
    num: (v, spec) => ({
      expr: node('timeWhere', {}, [inRegion(str(v, 'ref', 'machine'), str(v, 'region'))]), goal: 'maximize',
      normalize: { worst: 0, best: r2(Math.max(0.5, spec.simulation.duration)) }, unit: 's', label: `Time ${refLabel(str(v, 'ref', 'machine'))} spends in ${str(v, 'region')}`,
    }),
    bool: (v) => ({ expr: node('heldFor', { seconds: Math.max(0.01, nbr(v, 'seconds', 3)) }, [inRegion(str(v, 'ref', 'machine'), str(v, 'region'))]), label: `${refLabel(str(v, 'ref', 'machine'))} held in ${str(v, 'region')} for ${nbr(v, 'seconds', 3)} s` }),
    boolRole: 'success',
  },
  {
    id: 'distance', label: 'Maximise distance travelled (+x)',
    description: 'How far the entity moves to the right. For the machine both the rearmost point and the centre of mass must advance (flinging a part forward scores nothing).',
    params: [{ name: 'ref', label: 'Entity', kind: 'body' }, { name: 'target', label: 'Target distance', kind: 'number', unit: 'm', default: 10, min: 0.1 }],
    num: (v) => ({ expr: distanceExpr(str(v, 'ref', 'machine')), goal: 'maximize', normalize: { worst: 0, best: Math.max(0.1, nbr(v, 'target', 10)) }, unit: 'm', label: `Distance travelled by ${refLabel(str(v, 'ref', 'machine'))}` }),
    bool: (v) => ({ expr: node('ge', {}, [distanceExpr(str(v, 'ref', 'machine')), nbr(v, 'target', 10)]), label: `${refLabel(str(v, 'ref', 'machine'))} travels ≥ ${nbr(v, 'target', 10)} m` }),
    boolRole: 'success',
  },
  {
    id: 'height', label: 'Maximise height reached',
    description: 'Highest point (y) the entity reaches during the run.',
    params: [{ name: 'ref', label: 'Entity', kind: 'body' }, { name: 'target', label: 'Target height', kind: 'number', unit: 'm', default: 3 }],
    num: (v, spec) => {
      const ref = str(v, 'ref', 'machine');
      const y0 = startPos(spec, ref)?.y ?? 0;
      const target = nbr(v, 'target', y0 + 3);
      return { expr: node('maxOver', {}, [node('posY', { ref })]), goal: 'maximize', normalize: { worst: r2(y0), best: target > y0 ? target : r2(y0 + 1) }, unit: 'm', label: `Peak height of ${refLabel(ref)}` };
    },
    bool: (v) => ({ expr: node('ge', {}, [node('maxOver', {}, [node('posY', { ref: str(v, 'ref', 'machine') })]), nbr(v, 'target', 3)]), label: `${refLabel(str(v, 'ref', 'machine'))} reaches y ≥ ${nbr(v, 'target', 3)} m` }),
    boolRole: 'success',
  },
  {
    id: 'upright', label: 'Keep upright',
    description: 'Machine: mean uprightness (cos of tilt, 1 = as built). Object: mean absolute angle (minimise). As a condition: never tips past the threshold.',
    params: [{ name: 'ref', label: 'Entity', kind: 'body' }, { name: 'tilt', label: 'Max tilt', kind: 'number', unit: 'rad', default: 0.5, min: 0.01 }],
    num: (v) => {
      const ref = str(v, 'ref', 'machine');
      if (ref === 'machine') return { expr: node('meanOver', {}, [node('measure', { name: 'uprightness' })]), goal: 'maximize', normalize: { worst: 0, best: 1 }, label: 'Machine stays upright' };
      return { expr: node('meanOver', {}, [node('abs', {}, [node('angle', { ref })])]), goal: 'minimize', normalize: { worst: r2(Math.PI / 2), best: 0 }, unit: 'rad', label: `Tilt of ${refLabel(ref)}` };
    },
    bool: (v) => {
      const ref = str(v, 'ref', 'machine'), tilt = Math.max(0.01, nbr(v, 'tilt', 0.5));
      const cond = ref === 'machine'
        ? node('gt', {}, [node('measure', { name: 'uprightness' }), r2(Math.cos(tilt))])
        : node('lt', {}, [node('abs', {}, [node('angle', { ref })]), tilt]);
      return { expr: node('always', {}, [cond]), label: `${refLabel(ref)} never tilts more than ${tilt} rad` };
    },
    boolRole: 'success',
  },
  {
    id: 'min-energy', label: 'Minimise energy used',
    description: 'Actuator energy Σ|τ·ω|·dt over the run.',
    params: [{ name: 'budget', label: 'Worst (J)', kind: 'number', unit: 'J', default: 1000, min: 1 }],
    num: (v, spec) => ({ expr: node('measure', { name: 'energyUsed' }), goal: 'minimize', normalize: { worst: nbr(v, 'budget', spec.build.limits.energyBudget ?? 1000), best: 0 }, unit: 'J', label: 'Energy used' }),
    bool: (v) => ({ expr: node('le', {}, [node('measure', { name: 'energyUsed' }), nbr(v, 'budget', 1000)]), label: `Uses ≤ ${nbr(v, 'budget', 1000)} J` }),
    boolRole: 'success',
  },
  {
    id: 'min-mass', label: 'Minimise machine mass',
    description: 'Lighter machines score higher.',
    params: [],
    num: (_v, spec) => ({ expr: node('measure', { name: 'mass' }), goal: 'minimize', normalize: { worst: spec.build.limits.maxMass, best: 0 }, unit: 'kg', label: 'Machine mass' }),
  },
  {
    id: 'count-in-region', label: 'Count tagged objects in region',
    description: 'Number of objects carrying a tag whose centre is in the region at the end. As a condition: all of them are.',
    params: [{ name: 'tag', label: 'Tag', kind: 'tag' }, { name: 'region', label: 'Region', kind: 'region' }],
    num: (v, spec) => {
      const tag = str(v, 'tag', 'cargo');
      const n = spec.objects.filter((o) => o.tags?.includes(tag)).length;
      return { expr: node('tagCount', { tag }, [inRegion('$item', str(v, 'region'))]), goal: 'maximize', normalize: { worst: 0, best: Math.max(1, n) }, label: `"${tag}" objects in ${str(v, 'region')}` };
    },
    bool: (v) => ({ expr: node('tagAll', { tag: str(v, 'tag', 'cargo') }, [inRegion('$item', str(v, 'region'))]), label: `All "${str(v, 'tag', 'cargo')}" objects in ${str(v, 'region')}` }),
    boolRole: 'success',
  },
  {
    id: 'joint-turns', label: 'Joint turns N radians',
    description: 'How far a world joint (e.g. an input shaft or a door hinge) rotates or slides over the run.',
    params: [{ name: 'joint', label: 'World joint', kind: 'joint' }, { name: 'target', label: 'Target', kind: 'number', unit: 'rad', default: 6.28, min: 0.01 }],
    num: (v) => ({ expr: node('abs', {}, [node('delta', {}, [node('jointPosition', { joint: str(v, 'joint') })])]), goal: 'maximize', normalize: { worst: 0, best: Math.max(0.01, nbr(v, 'target', 6.28)) }, unit: 'rad', label: `Rotation of ${str(v, 'joint')}` }),
    bool: (v) => ({ expr: node('ge', {}, [node('abs', {}, [node('delta', {}, [node('jointPosition', { joint: str(v, 'joint') })])]), nbr(v, 'target', 6.28)]), label: `${str(v, 'joint')} turns ≥ ${nbr(v, 'target', 6.28)} rad` }),
    boolRole: 'success',
  },
  {
    id: 'time-to-reach', label: 'Minimise time to reach region',
    description: 'Seconds until the entity first enters the region (never reaching = full duration).',
    params: [{ name: 'ref', label: 'Entity', kind: 'body' }, { name: 'region', label: 'Region', kind: 'region' }],
    num: (v, spec) => ({ expr: node('firstTime', {}, [inRegion(str(v, 'ref', 'machine'), str(v, 'region'))]), goal: 'minimize', normalize: { worst: r2(spec.simulation.duration), best: 0 }, unit: 's', label: `Time for ${refLabel(str(v, 'ref', 'machine'))} to reach ${str(v, 'region')}` }),
    bool: (v) => ({ expr: node('ever', {}, [inRegion(str(v, 'ref', 'machine'), str(v, 'region'))]), label: `${refLabel(str(v, 'ref', 'machine'))} reaches ${str(v, 'region')}` }),
    boolRole: 'success',
  },
  {
    id: 'avoid-region', label: 'Stay out of a region',
    description: 'Seconds spent inside a forbidden region (penalty), or: disqualify on entering it.',
    params: [{ name: 'ref', label: 'Entity', kind: 'body' }, { name: 'region', label: 'Region', kind: 'region' }],
    num: (v, spec) => ({ expr: node('timeWhere', {}, [inRegion(str(v, 'ref', 'machine'), str(v, 'region'))]), goal: 'minimize', normalize: { worst: r2(spec.simulation.duration), best: 0 }, unit: 's', label: `Time ${refLabel(str(v, 'ref', 'machine'))} spends in ${str(v, 'region')}` }),
    bool: (v) => ({ expr: inRegion(str(v, 'ref', 'machine'), str(v, 'region')), label: `${refLabel(str(v, 'ref', 'machine'))} entered ${str(v, 'region')}` }),
    boolRole: 'disqualify',
  },
  {
    id: 'fragile', label: 'Fragile object breaks',
    description: 'True once a fragile object exceeds its acceleration/impulse limit (give it a `fragile` setting).',
    params: [{ name: 'ref', label: 'Object', kind: 'object' }],
    num: (v) => ({ expr: node('num', {}, [node('broken', { ref: str(v, 'ref') })]), goal: 'minimize', normalize: { worst: 1, best: 0 }, label: `${refLabel(str(v, 'ref'))} broken` }),
    bool: (v) => ({ expr: node('broken', { ref: str(v, 'ref') }), label: `${refLabel(str(v, 'ref'))} broke` }),
    boolRole: 'disqualify',
  },
  {
    id: 'left-world', label: 'Machine leaves the world',
    description: 'Disqualify when the machine falls below or leaves the sides of the world bounds.',
    params: [],
    bool: () => ({
      expr: node('or', {}, [
        node('lt', {}, [node('measure', { name: 'minY' }), node('const', { name: 'boundsMinY' })]),
        node('lt', {}, [node('measure', { name: 'minX' }), node('const', { name: 'boundsMinX' })]),
        node('gt', {}, [node('measure', { name: 'maxX' }), node('const', { name: 'boundsMaxX' })]),
      ]),
      label: 'Machine left the world',
    }),
    boolRole: 'disqualify',
  },
];

function distanceExpr(ref: string): Expr {
  if (ref === 'machine') {
    return node('min', {}, [node('delta', {}, [node('measure', { name: 'minX' })]), node('delta', {}, [node('measure', { name: 'comX' })])]);
  }
  return node('delta', {}, [node('posX', { ref })]);
}

export const templateById = (id: string) => TEMPLATES.find((t) => t.id === id);

/** Templates usable for a target slot. */
export function templatesFor(target: TemplateTarget): ObjectiveTemplate[] {
  return TEMPLATES.filter((t) => (target === 'objective' || target === 'penalty' ? !!t.num : !!t.bool));
}

/** Default parameter values for a template in a spec (first sensible entity of each kind). */
export function defaultValues(t: ObjectiveTemplate, spec: ChallengeSpec): TemplateValues {
  const v: TemplateValues = {};
  for (const p of t.params) {
    switch (p.kind) {
      case 'body': v[p.name] = 'machine'; break;
      case 'object': v[p.name] = spec.objects[0] ? `object:${spec.objects[0].id}` : ''; break;
      case 'region': v[p.name] = (spec.regions.find((r) => r.role === (t.boolRole === 'disqualify' ? 'forbidden' : 'target')) ?? spec.regions[0])?.id ?? ''; break;
      case 'tag': v[p.name] = allTags(spec)[0] ?? ''; break;
      case 'joint': v[p.name] = spec.joints[0]?.id ?? ''; break;
      case 'number': v[p.name] = p.default ?? 1; break;
    }
  }
  return v;
}

/** Which required parameters are unbound (e.g. no region exists yet). */
export function missingParams(t: ObjectiveTemplate, v: TemplateValues): string[] {
  return t.params.filter((p) => p.kind !== 'number' && !(typeof v[p.name] === 'string' && (v[p.name] as string).length > 0)).map((p) => p.label);
}

/** Unique id from a label. */
export function idFromLabel(label: string, used: Set<string>): string {
  const base = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'objective';
  if (!used.has(base) && /^[A-Za-z0-9_]/.test(base)) return base;
  for (let i = 2; i < 1000; i++) { const id = `${base}-${i}`; if (!used.has(id)) return id; }
  return `${base}-${Date.now().toString(36)}`;
}

/** Build a full ObjectiveSpec from a template. */
export function objectiveFromTemplate(t: ObjectiveTemplate, v: TemplateValues, spec: ChallengeSpec, weight = 1): ObjectiveSpec | null {
  if (!t.num) return null;
  const out = t.num(v, spec);
  const used = new Set(spec.objectives.map((o) => o.id));
  return { id: idFromLabel(out.label, used), label: out.label.slice(0, 200), expr: out.expr, goal: out.goal, weight, ...(out.unit ? { unit: out.unit } : {}), normalize: out.normalize };
}
