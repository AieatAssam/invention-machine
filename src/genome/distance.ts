/**
 * Genotypic distance: topology (kind histograms, counts, shared ids) plus
 * parameters of shared (same-id) components. Symmetric, 0 for identical
 * content (identity/lineage are ignored), typically within [0, 2].
 */
import { GENOME_LIMITS } from '../core';
import type { ControllerGene, Genome, JointGene, PartGene } from '../core';
import { partSize } from './geometry';
import { wrapAngle } from './math';

function hist(keys: string[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const k of keys) m.set(k, (m.get(k) ?? 0) + 1);
  return m;
}

/** Weighted Jaccard (Ruzicka) distance between histograms, in [0,1]. */
function ruzicka(a: Map<string, number>, b: Map<string, number>): number {
  let mn = 0, mx = 0;
  for (const k of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(k) ?? 0, y = b.get(k) ?? 0;
    mn += Math.min(x, y); mx += Math.max(x, y);
  }
  return mx > 0 ? 1 - mn / mx : 0;
}

const rel = (x: number, y: number) => (x === y ? 0 : Math.abs(x - y) / (Math.abs(x) + Math.abs(y) + 1e-12));
const logr = (x: number, y: number, span = 2) => (x === y ? 0 : Math.min(1, Math.abs(Math.log((Math.abs(x) + 1e-9) / (Math.abs(y) + 1e-9))) / span));

const jointKey = (j: JointGene) => j.kind + ((j.kind === 'revolute' || j.kind === 'prismatic') && j.motor ? '+motor' : '');

const DIM_KEYS = ['length', 'thickness', 'width', 'height', 'radius', 'baseRadius', 'lobeRadius', 'eccentricity', 'teeth'] as const;

function partParamDiff(p: PartGene, q: PartGene): number {
  const scale = Math.max(0.1, (partSize(p) + partSize(q)) / 2);
  const terms: number[] = [
    Math.min(1, Math.hypot(p.x - q.x, p.y - q.y) / scale),
    Math.abs(wrapAngle(p.angle - q.angle)) / Math.PI,
    logr(p.density, q.density, Math.log(GENOME_LIMITS.maxDensity / GENOME_LIMITS.minDensity) / 2),
    Math.abs(p.friction - q.friction) / GENOME_LIMITS.maxFriction,
    Math.abs(p.restitution - q.restitution),
    p.layer === q.layer ? 0 : 1,
  ];
  for (const k of DIM_KEYS) {
    const x = (p as unknown as Record<string, number>)[k], y = (q as unknown as Record<string, number>)[k];
    if (typeof x === 'number' && typeof y === 'number') terms.push(rel(x, y));
  }
  if (p.kind === 'polygon' && q.kind === 'polygon') {
    if (p.vertices.length !== q.vertices.length) terms.push(1);
    else terms.push(Math.min(1, p.vertices.reduce((s, v, i) => s + Math.hypot(v.x - q.vertices[i].x, v.y - q.vertices[i].y), 0) / (p.vertices.length * scale)));
  }
  return terms.reduce((s, x) => s + x, 0) / terms.length;
}

function jointParamDiff(j: JointGene, k: JointGene): number {
  const terms: number[] = [
    Math.min(1, Math.hypot(j.anchorA.x - k.anchorA.x, j.anchorA.y - k.anchorA.y) + Math.hypot(j.anchorB.x - k.anchorB.x, j.anchorB.y - k.anchorB.y)),
    JSON.stringify([j.a, j.b]) === JSON.stringify([k.a, k.b]) ? 0 : 1,
  ];
  if (j.kind === 'revolute' && k.kind === 'revolute') {
    terms.push(!j.limits === !k.limits ? (j.limits && k.limits ? Math.min(1, (Math.abs(j.limits[0] - k.limits[0]) + Math.abs(j.limits[1] - k.limits[1])) / Math.PI) : 0) : 1);
    terms.push(logr(j.stiffness ?? 0, k.stiffness ?? 0, 4));
  }
  if (j.kind === 'prismatic' && k.kind === 'prismatic') terms.push(Math.min(1, Math.hypot(j.axis.x - k.axis.x, j.axis.y - k.axis.y)));
  if (j.kind === 'spring' && k.kind === 'spring') terms.push(logr(j.stiffness, k.stiffness, 4), logr(j.damping, k.damping, 4), rel(j.restLength, k.restLength));
  if (j.kind === 'distance' && k.kind === 'distance') terms.push(rel(j.length, k.length), j.rope === k.rope ? 0 : 1);
  if ((j.kind === 'revolute' || j.kind === 'prismatic') && (k.kind === 'revolute' || k.kind === 'prismatic')) {
    const a = j.motor, b = k.motor;
    if (a && b) terms.push(logr(a.maxTorque, b.maxTorque, 3), logr(a.maxSpeed, b.maxSpeed, 3), a.mode === b.mode ? 0 : 1, a.controller === b.controller ? 0 : 0.5);
    else if (a || b) terms.push(1);
  }
  return terms.reduce((s, x) => s + x, 0) / terms.length;
}

function controllerDiff(c: ControllerGene, d: ControllerGene): number {
  if (c.kind !== d.kind) return 1;
  switch (c.kind) {
    case 'constant': return Math.abs(c.value - (d as typeof c).value) / 2;
    case 'oscillator': { const e = d as typeof c; return (logr(c.frequency, e.frequency, 3) + Math.abs(wrapAngle(c.phase - e.phase)) / Math.PI + Math.abs(c.amplitude - e.amplitude) + Math.abs(c.offset - e.offset) / 2 + (c.waveform === e.waveform ? 0 : 1)) / 5; }
    case 'neuron': { const e = d as typeof c; return Math.min(1, (Math.abs(c.bias - e.bias) / 10 + (c.inputs.length === e.inputs.length ? c.inputs.reduce((s, x, i) => s + Math.abs(x.weight - e.inputs[i].weight) / 10, 0) : 1))); }
    case 'threshold': { const e = d as typeof c; return (Math.abs(c.threshold - e.threshold) + Math.abs(c.low - e.low) + Math.abs(c.high - e.high)) / 6; }
    case 'sequence': { const e = d as typeof c; return c.steps.length !== e.steps.length ? 1 : c.steps.reduce((s, x, i) => s + Math.abs(x.value - e.steps[i].value) / 2, 0) / c.steps.length; }
  }
}

/** Genotypic distance ≥ 0; 0 for identical structure & parameters; symmetric; typically ≤ 2. */
export function genomeDistance(a: Genome, b: Genome): number {
  const dParts = ruzicka(hist(a.parts.map((p) => p.kind)), hist(b.parts.map((p) => p.kind)));
  const dJoints = ruzicka(hist(a.joints.map(jointKey)), hist(b.joints.map(jointKey)));
  const dCtrl = ruzicka(
    hist([...a.controllers.map((c) => `c:${c.kind}`), ...a.sensors.map((s) => `s:${s.kind}`), ...a.gears.map(() => 'gear')]),
    hist([...b.controllers.map((c) => `c:${c.kind}`), ...b.sensors.map((s) => `s:${s.kind}`), ...b.gears.map(() => 'gear')]),
  );
  const cnt = (x: number, y: number) => (Math.max(x, y) ? Math.abs(x - y) / Math.max(x, y) : 0);
  const dCount = (cnt(a.parts.length, b.parts.length) + cnt(a.joints.length, b.joints.length)) / 2;

  const idsA = new Set([...a.parts.map((p) => `p:${p.id}`), ...a.joints.map((j) => `j:${j.id}`)]);
  const idsB = new Set([...b.parts.map((p) => `p:${p.id}`), ...b.joints.map((j) => `j:${j.id}`)]);
  let inter = 0;
  for (const x of idsA) if (idsB.has(x)) inter++;
  const uni = idsA.size + idsB.size - inter;
  const dId = uni ? 1 - inter / uni : 0;

  const bp = new Map(b.parts.map((p) => [p.id, p]));
  const bj = new Map(b.joints.map((j) => [j.id, j]));
  const bc = new Map(b.controllers.map((c) => [c.id, c]));
  const bg = new Map(b.gears.map((x) => [x.id, x]));
  let sum = 0, n = 0;
  for (const p of a.parts) { const q = bp.get(p.id); if (q) { sum += q.kind === p.kind ? partParamDiff(p, q) : 1; n++; } }
  for (const j of a.joints) { const k = bj.get(j.id); if (k) { sum += k.kind === j.kind ? jointParamDiff(j, k) : 1; n++; } }
  for (const c of a.controllers) { const d = bc.get(c.id); if (d) { sum += controllerDiff(c, d); n++; } }
  for (const x of a.gears) { const y = bg.get(x.id); if (y) { sum += logr(x.ratio, y.ratio, 2) + (Math.sign(x.ratio) === Math.sign(y.ratio) ? 0 : 0.5); n++; } }
  const shared = uni ? inter / uni : 1;
  const dParam = n ? (sum / n) * shared : 0;

  const d = 0.5 * dParts + 0.35 * dJoints + 0.15 * dCtrl + 0.25 * dCount + 0.25 * dId + 0.5 * dParam;
  return Number.isFinite(d) ? Math.max(0, d) : 2;
}
