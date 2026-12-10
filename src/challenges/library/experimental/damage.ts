import { endWall, ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, M, and, ge, launched, leftWorld, min, progress, slab, spec, sub, valueAt } from '../locomotion/kit';

const FIRST = 3, HIT = 7; // progress is scored from the SECOND break onwards
const after = min(sub(M('minX'), valueAt(HIT, M('minX'))), sub(M('comX'), valueAt(HIT, M('comX'))));

export const expDamage = spec({
  id: 'exp-damage',
  title: 'Battle Damage',
  summary: 'Two random joints of the machine snap during the run — keep moving with whatever is left.',
  description:
    'At t = 3 s and again at t = 7 s a randomly chosen joint of the machine (any kind: weld, hinge, slider, spring or link) ' +
    'breaks, chosen by the evaluation seed. Parts may fall off, a leg may go limp or the frame may fold. Redundant ' +
    'structure (triangulated frames, duplicate welds, several independent drive units) and designs whose broken pieces do ' +
    'not jam the rest survive best. Score: progress after the SECOND break (whole machine: smaller of the advance of the ' +
    'rearmost point and of the centre of mass since t = 7 s — a detached part dragging behind counts against you) and total ' +
    'progress. Solved when the machine covers 4 m after the second break and 9 m in total (a fast but fragile machine that sprints ' +
    'before it falls apart does not count). Different seeds break different ' +
    'joints, so evaluate robustly to see real damage tolerance.',
  category: 'experimental',
  tags: ['damage', 'redundancy', 'fault-tolerance', 'structure'],
  difficulty: 4,
  visual: { description: 'A scarred proving ground strewn with bolts; sparks fly when a joint snaps.', camera: { center: { x: 8, y: 1 }, width: 22 }, accent: '#c43c3c' },
  world: { bounds: { min: { x: -6, y: -3 }, max: { x: 36, y: 12 } }, gravity: { x: 0, y: -9.81 } },
  materials: { ground: { friction: 0.85, restitution: 0.05, density: 1000, color: '#6a5f55' } },
  terrain: [slab('track', -6, 36, 0), endWall(34)],
  build: {
    spawn: { x: 1.5, y: 0.7, angle: 0 },
    envelope: { min: { x: 0, y: 0 }, max: { x: 3, y: 1.5 } },
    allowedParts: ALL_PARTS, allowedJoints: ALL_JOINTS, allowedControllers: ALL_CONTROLLERS,
    allowMotors: true, allowSensors: true, allowGears: true,
    limits: { maxParts: 18, maxJoints: 28, maxMass: 90, maxMotors: 4, maxMotorTorque: 120, maxMotorSpeed: 12, maxPower: 1500 },
  },
  simulation: { duration: 15, timestep: 1 / 120, settleTime: 0.6 },
  events: [
    { at: FIRST, type: 'breakJoint', joint: 'random' },
    { at: HIT, type: 'breakJoint', joint: 'random' },
  ],
  variations: {
    count: 5,
    params: [
      { path: 'materials.ground.friction', distribution: { type: 'uniform', min: 0.6, max: 1.0 } },
      { path: 'events[0].at', distribution: { type: 'uniform', min: 2, max: 5 } },
    ],
  },
  metrics: {
    total: { label: 'Total progress', unit: 'm', expr: progress },
    after: { label: 'Progress after the second break', unit: 'm', expr: after },
    broken: { label: 'Broken joints', expr: M('brokenJoints') },
    activeMotors: { label: 'Motors still connected', expr: M('activeMotors') },
  },
  objectives: [
    { id: 'after', label: 'Progress after the second break', unit: 'm', goal: 'maximize', weight: 3, expr: after, normalize: { worst: 0, best: 10 } },
    { id: 'total', label: 'Total progress', unit: 'm', goal: 'maximize', weight: 1, expr: progress, normalize: { worst: 0, best: 20 } },
  ],
  success: and(ge(after, 4), ge(progress, 9)),
  disqualify: [leftWorld(-0.8), launched(3)],
  difficultyLevels: [
    { id: 'triple', label: 'Three breaks', patch: { events: [{ at: 3, type: 'breakJoint', joint: 'random' }, { at: 6, type: 'breakJoint', joint: 'random' }, { at: 9, type: 'breakJoint', joint: 'random' }] } },
  ],
  reference: {
    baselineFitness: 0.0517,
    targetFitness: 0.6687,
    notes: "challenge-lab GA 30x40: redundant multi-wheel frames with spare motorised joints keep driving after both breaks (success from ~gen 10, 33-40 % of the population by gen 16). The plain cart probe scores only 0.31.",
  },
});
