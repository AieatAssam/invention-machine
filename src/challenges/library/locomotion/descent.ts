import type { TerrainSpec } from './kit';
import { endWall, ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, M, and, clamp, div, ge, launched, leftWorld, le, mul, progress, slab, spec, sub } from './kit';

/** Four ledges, each `drop` m lower than the last, 3 m apart, then a long valley floor. */
function ledges(drop: number): TerrainSpec[] {
  const t: TerrainSpec[] = [slab('summit', -6, 4, 0, 1 + 4 * drop)];
  for (let i = 1; i <= 3; i++) t.push(slab(`ledge-${i}`, 4 + (i - 1) * 3 - 0.01, 4 + i * 3, -i * drop, 1 + (4 - i) * drop));
  t.push(slab('valley', 13 - 0.01, 30, -4 * drop, 1), endWall(28, -4 * drop));
  return t;
}
const DROP = 0.7;
const BOTTOM = -4 * DROP; // -2.8
/** Height lost by the whole machine (the smaller of the fall of the lowest point and of the COM), 0..1 of the full descent. */
const descended = clamp(div(mul(-1, { op: 'max', args: [{ op: 'delta', args: [M('minY')] }, { op: 'delta', args: [M('comY')] }] }), -BOTTOM), 0, 1);
/** Landing gentleness: 1 at ≤ 60 m/s² peak COM deceleration, 0 at ≥ 300 m/s² (rigid carts land at ~200–270 m/s²). */
const gentle = clamp(div(sub(300, M('maxAcceleration')), 240), 0, 1);
/** Solved once the peak COM acceleration stays under this (m/s²; ≈ 18 g). */
const PEAK_LIMIT = 180;

export const locoDescent = spec({
  id: 'loco-descent',
  title: 'Soft Cliff Descent',
  summary: 'Get down four 70 cm ledges to the valley floor quickly — but land softly, every jolt is measured.',
  description:
    'The machine starts on a summit; four vertical 70 cm drops lead down to a valley floor 2.8 m below. Getting down is easy — ' +
    'getting down gently is not: the score multiplies the fraction of the descent completed by a landing-quality factor derived ' +
    'from the peak acceleration of the machine\'s centre of mass over the whole run (full marks at ≤ 60 m/s², nothing at ≥ 300 ' +
    'm/s²). Each ledge is a hard impact: a rigid cart on wheels lands at about 200 to 270 m/s², while a sprung cart whose wheels ' +
    'can move on suspension travel lands at about 120 to 145 m/s². Suspension, legs that reach down before the body drops, or sliding ' +
    'down the cliff faces all help. A second objective rewards forward progress. Solved when the whole machine is on the valley ' +
    'floor past the last ledge with a peak COM acceleration below 180 m/s². Variations change the ground restitution and grip. ' +
    'Leaving the world or launching disqualifies.',
  category: 'locomotion',
  tags: ['descent', 'soft-landing', 'suspension', 'cliffs'],
  difficulty: 4,
  visual: { description: 'A rocky hillside cut into four tall ledges stepping down to a flat valley floor.', camera: { center: { x: 8, y: -1 }, width: 20 }, accent: '#a3683a' },
  world: { bounds: { min: { x: -6, y: -6 }, max: { x: 30, y: 10 } }, gravity: { x: 0, y: -9.81 } },
  materials: { ground: { friction: 0.85, restitution: 0.1, density: 1000, color: '#7b6650' } },
  terrain: ledges(DROP),
  regions: [{ id: 'valley-zone', label: 'Valley floor', role: 'target', shape: { type: 'box', width: 12, height: 2 }, pose: { x: 19, y: BOTTOM + 1, angle: 0 } }],
  build: {
    spawn: { x: 1.4, y: 0.7, angle: 0 },
    envelope: { min: { x: 0, y: 0 }, max: { x: 3.0, y: 1.5 } },
    allowedParts: ALL_PARTS, allowedJoints: ALL_JOINTS, allowedControllers: ALL_CONTROLLERS,
    allowMotors: true, allowSensors: true, allowGears: true,
    limits: { maxParts: 16, maxJoints: 24, maxMass: 80, maxMotors: 4, maxMotorTorque: 120, maxMotorSpeed: 12, maxPower: 1200, maxSprings: 6, maxSpringStiffness: 20000 },
  },
  simulation: { duration: 15, timestep: 1 / 120, settleTime: 1.0 },
  variations: {
    count: 4,
    params: [
      { path: 'materials.ground.restitution', distribution: { type: 'uniform', min: 0, max: 0.3 } },
      { path: 'materials.ground.friction', distribution: { type: 'uniform', min: 0.6, max: 1.0 } },
    ],
  },
  metrics: {
    descended: { label: 'Fraction of the descent completed', expr: descended },
    peakAccel: { label: 'Peak COM acceleration', unit: 'm/s²', expr: M('maxAcceleration') },
    distance: { label: 'Forward progress', unit: 'm', expr: progress },
    lowest: { label: 'Final lowest point', unit: 'm', expr: M('minY') },
  },
  objectives: [
    { id: 'soft-descent', label: 'Descent × landing quality', goal: 'maximize', weight: 3, expr: mul(descended, gentle), normalize: { worst: 0, best: 1 } },
    { id: 'descent', label: 'Descent completed', goal: 'maximize', weight: 1, expr: descended, normalize: { worst: 0, best: 1 } },
    { id: 'distance', label: 'Forward progress', unit: 'm', goal: 'maximize', weight: 1, expr: progress, normalize: { worst: 0, best: 14 } },
  ],
  success: and(ge(M('minX'), 13.05), le(M('minY'), BOTTOM + 0.1), { op: 'lt', args: [M('maxAcceleration'), PEAK_LIMIT] }),
  disqualify: [leftWorld(BOTTOM - 1.5), launched(2.5)],
  reference: {
    baselineFitness: 0.102,
    targetFitness: 0.861,
    notes: "Redesigned 2026-12-10. Peak-limit 60 → 180 m/s² (ledges unchanged, 0.7 m). Measured: 20-gen GA (pop 32, seed 1) 0.102 → 0.490, not solved. Hand reference (re-tuned 2026-12-11 after the contact tightening, when the old one peaked at 207 m/s²): sprung cart (1.1 m chassis, 0.337 m wheels, 0.56 m prismatic suspension at 3315 N/m, 208 N·s/m, 29.9 N·m drive), fitness 0.835, peak 126 m/s² nominal, success in all five variations (peak 142 worst). Rigid cart of the same class: 271 m/s², fails. The earlier big-drops (1 m) level was removed: no cart tested reached the valley on 0.8–1.0 m ledges.",
  },
});
