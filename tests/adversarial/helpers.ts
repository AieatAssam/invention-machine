/**
 * Shared helpers for the adversarial suite (tests/adversarial). Everything goes
 * through the public module barrels, exactly like the app does.
 */
import type {
  ChallengeSpec, ControllerGene, EvalOptions, EvalResult, Genome, GenomeContext, JointGene, PartGene, Vec2,
} from '../../src/core';
import { initPhysics } from '../../src/physics';
import { evaluateGenome } from '../../src/runtime';
import { realEvalDeps, realRuntimeDeps } from '../../src/runtime/deps.real';

export { realEvalDeps, realRuntimeDeps };
export const ready = (): Promise<void> => initPhysics();

export function ctxOf(spec: ChallengeSpec): GenomeContext {
  const objectPoses: Record<string, { x: number; y: number; angle: number }> = {};
  for (const o of spec.objects) objectPoses[o.id] = { ...o.pose };
  return { build: spec.build, mounts: spec.mounts, objectPoses };
}

export function evalG(spec: ChallengeSpec, g: Genome, opts: Partial<EvalOptions> = {}): EvalResult {
  return evaluateGenome(realEvalDeps, spec, g, { seed: 1, variation: 0, maxWallMs: 30000, ...opts });
}

export function genome(parts: PartGene[], joints: JointGene[] = [], extra: Partial<Genome> = {}): Genome {
  return {
    formatVersion: 1, id: 'adv', parts, joints, gears: [], sensors: [], controllers: [],
    lineage: { parents: [], generation: 0, operator: 'manual' }, ...extra,
  };
}

const base = { angle: 0, density: 100, friction: 0.8, restitution: 0, layer: 0 };
export const plate = (id: string, x: number, y: number, width: number, height: number, o: Partial<PartGene> = {}): PartGene =>
  ({ ...base, id, kind: 'plate', x, y, width, height, ...o } as PartGene);
export const beam = (id: string, x: number, y: number, length: number, thickness: number, o: Partial<PartGene> = {}): PartGene =>
  ({ ...base, id, kind: 'beam', x, y, length, thickness, ...o } as PartGene);
export const wheel = (id: string, x: number, y: number, radius: number, o: Partial<PartGene> = {}): PartGene =>
  ({ ...base, id, kind: 'wheel', x, y, radius, ...o } as PartGene);
export const weight = (id: string, x: number, y: number, radius: number, o: Partial<PartGene> = {}): PartGene =>
  ({ ...base, id, kind: 'weight', x, y, radius, ...o } as PartGene);
export const gearPart = (id: string, x: number, y: number, radius: number, teeth = 20, o: Partial<PartGene> = {}): PartGene =>
  ({ ...base, id, kind: 'gear', x, y, radius, teeth, ...o } as PartGene);

const ref = (s: string) => (s.startsWith('mount:') ? { mount: s.slice(6) } : { part: s });
export const revolute = (id: string, a: string, b: string, anchorA: Vec2, anchorB: Vec2, o: Record<string, unknown> = {}): JointGene =>
  ({ id, kind: 'revolute', a: ref(a), b: ref(b), anchorA, anchorB, ...o } as JointGene);
export const weld = (id: string, a: string, b: string, anchorA: Vec2, anchorB: Vec2, o: Record<string, unknown> = {}): JointGene =>
  ({ id, kind: 'weld', a: ref(a), b: ref(b), anchorA, anchorB, ...o } as JointGene);
export const motor = (controller: string, maxTorque: number, maxSpeed: number, mode: 'velocity' | 'position' = 'velocity') =>
  ({ mode, maxTorque, maxSpeed, controller });
export const constant = (id: string, value: number): ControllerGene => ({ id, kind: 'constant', value });

/** World point → machine build frame (inverse of build.spawn). */
export function toBuild(spec: ChallengeSpec, p: Vec2): Vec2 {
  const s = spec.build.spawn;
  const dx = p.x - s.x, dy = p.y - s.y;
  const c = Math.cos(-s.angle), si = Math.sin(-s.angle);
  return { x: c * dx - si * dy, y: si * dx + c * dy };
}

/** Envelope in build-frame coordinates (axis-aligned only when spawn.angle = 0, which is true for every library spec so far). */
export function envelopeBuild(spec: ChallengeSpec): { min: Vec2; max: Vec2; cx: number; cy: number; w: number; h: number } {
  const a = toBuild(spec, spec.build.envelope.min), b = toBuild(spec, spec.build.envelope.max);
  const min = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) }, max = { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y) };
  return { min, max, cx: (min.x + max.x) / 2, cy: (min.y + max.y) / 2, w: max.x - min.x, h: max.y - min.y };
}

export const allFinite = (v: unknown): boolean => {
  if (typeof v === 'number') return Number.isFinite(v);
  if (Array.isArray(v)) return v.every(allFinite);
  if (v && typeof v === 'object' && !ArrayBuffer.isView(v)) return Object.values(v).every(allFinite);
  return true;
};

/** Asserts the structural invariants every EvalResult must satisfy. Returns a list of violations (empty = ok). */
export function resultViolations(r: EvalResult): string[] {
  const bad: string[] = [];
  if (!Number.isFinite(r.fitness)) bad.push('fitness not finite');
  if (!Number.isFinite(r.fitnessWorst)) bad.push('fitnessWorst not finite');
  for (const k of ['objectives', 'normalized', 'metrics', 'penalties'] as const) {
    if (!allFinite(r.score[k])) bad.push(`score.${k} not finite`);
  }
  for (const [k, v] of Object.entries(r.score.normalized)) if (v < -1e-9 || v > 1 + 1e-9) bad.push(`normalized.${k}=${v} outside [0,1]`);
  if (!allFinite(r.physical)) bad.push('physical not finite');
  if (r.behavior.length !== 8) bad.push('behavior length');
  if (!r.behavior.every((b) => Number.isFinite(b) && b >= 0 && b <= 1)) bad.push('behavior outside [0,1]');
  if (!r.valid && r.score.success) bad.push('invalid but success');
  if (!r.valid && r.fitness > -1e6 + 1e-6) bad.push('invalid but scored');
  if (r.valid && r.integrity.length) bad.push('valid with integrity flags');
  if (!Number.isFinite(r.simTime) || !Number.isFinite(r.wallMs) || !Number.isFinite(r.simSteps)) bad.push('timings');
  return bad;
}

/** Deterministic stringify (stable float output) used for determinism comparisons. Drops wallMs. */
export function fingerprint(r: EvalResult): string {
  const { wallMs: _w, replay: _r, ...rest } = r;
  return JSON.stringify(rest);
}

/** Zero-gravity, frictionless, terrain-free sandbox with an energy budget. */
export function sandbox(over: { energyBudget?: number; maxPower?: number; duration?: number; gravity?: Vec2 } = {}): ChallengeSpec {
  return {
    formatVersion: 1, id: 'adv-sandbox', title: 'sandbox', summary: '', description: '', category: 'experimental', tags: [], difficulty: 1,
    visual: { description: '' },
    world: { bounds: { min: { x: -100, y: -100 }, max: { x: 100, y: 100 } }, gravity: over.gravity ?? { x: 0, y: 0 } },
    materials: { ground: { friction: 0, restitution: 0, density: 100 } },
    terrain: [], objects: [], joints: [], regions: [], mounts: [],
    build: {
      spawn: { x: 0, y: 0, angle: 0 },
      envelope: { min: { x: -4, y: -4 }, max: { x: 4, y: 4 } },
      allowedParts: ['beam', 'plate', 'wheel', 'gear', 'cam', 'weight', 'polygon'],
      allowedJoints: ['revolute', 'prismatic', 'weld', 'spring', 'distance'],
      allowedControllers: ['constant', 'oscillator', 'neuron', 'threshold', 'sequence'],
      allowMotors: true, allowSensors: true, allowGears: true,
      limits: {
        maxParts: 12, maxJoints: 20, maxMass: 5000, maxMotors: 6, maxMotorTorque: 2000, maxMotorSpeed: 40,
        ...(over.energyBudget != null ? { energyBudget: over.energyBudget } : {}),
        ...(over.maxPower != null ? { maxPower: over.maxPower } : {}),
      },
    },
    simulation: { duration: over.duration ?? 4, timestep: 1 / 60, settleTime: 0 },
    events: [], variations: { count: 1, params: [] },
    metrics: {
      ke: { label: 'KE', expr: { op: 'measure', name: 'kineticEnergy' } },
      el: { label: 'elastic', expr: { op: 'measure', name: 'elasticEnergy' } },
      used: { label: 'used', expr: { op: 'measure', name: 'energyUsed' } },
      maxKe: { label: 'max KE', expr: { op: 'maxOver', args: [{ op: 'add', args: [{ op: 'measure', name: 'kineticEnergy' }, { op: 'measure', name: 'elasticEnergy' }] }] } },
    },
    objectives: [{ id: 'ke', label: 'KE', expr: { op: 'measure', name: 'kineticEnergy' }, goal: 'maximize', weight: 1, normalize: { worst: 0, best: 100 } }],
    success: false, penalties: [], disqualify: [],
  };
}
