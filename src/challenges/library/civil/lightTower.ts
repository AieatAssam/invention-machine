import {
  and, box, define, gt, iff, lt, m, machineOutside, mats, min, or, pose, posX, posY, speed, timeWhere, v, abs, valueAt,
} from '../transmission/kit';

const capY = posY('object:cap');
const capHeld = and(gt(capY, 2.5), lt(speed('object:cap'), 0.3));

/**
 * Lightweight tower. A 15 kg cap stone is released 3.2 m above the ground;
 * the tower must catch it and hold it near the top, with as little material
 * as possible. Mass only counts once the cap is actually held up high, so an
 * empty or stubby build cannot win the economy objective.
 */
export const civilLightTower = define({
  id: 'civil-light-tower',
  title: 'Lightweight Tower',
  summary: 'Build the lightest tower that catches and holds a 15 kg cap stone near 3 m.',
  description:
    'Three anchor mounts sit on flat ground. At t = 1.5 s a 15 kg cap stone is released from 3.2 m above the middle ' +
    'anchor. Build a passive tower (beams, plates, polygons; pinned, welded or tied — no motors) that catches the cap ' +
    'and holds it high. Scored on the cap\'s final height, the time it rests above 2.5 m, how tall the tower stands just ' +
    'before the release (a small stepping-stone term), and the tower mass (counted ' +
    'only while the cap ends above 2.4 m, so stubby builds cannot win on economy). Joints overstressed beyond 20 kN ' +
    'cost a penalty. Solved when the cap ends above 2.7 m, at rest, on a tower of at most 12 kg.',
  category: 'civil',
  tags: ['tower', 'lightweight', 'structure', 'passive'],
  difficulty: 2,
  visual: { description: 'Flat ground with three steel anchor plates; a granite cap stone hangs high above them.', camera: { center: v(0, 1.7), width: 6 }, accent: '#8aa0b8' },
  world: { bounds: { min: v(-5, -1), max: v(5, 6) }, gravity: v(0, -9.81) },
  materials: mats('ground', 'concrete'),
  terrain: [{ id: 'floor', shape: box(10, 0.5), pose: pose(0, -0.25), material: 'ground' }],
  objects: [{ id: 'cap', label: 'Cap stone (15 kg)', body: 'static', material: 'concrete', mass: 15, shapes: [box(0.5, 0.2)], pose: pose(0, 3.2), tags: ['load'] }],
  joints: [],
  regions: [{ id: 'crown', label: 'Crown zone', role: 'target', shape: { type: 'box', width: 1.2, height: 0.7 }, pose: pose(0, 2.95) }],
  mounts: [
    { id: 'base-left', label: 'Left anchor', on: 'ground', position: v(-0.6, 0.06), allowedJoints: ['revolute', 'weld'], capacity: 2 },
    { id: 'base-mid', label: 'Middle anchor', on: 'ground', position: v(0, 0.06), allowedJoints: ['revolute', 'weld'], capacity: 2 },
    { id: 'base-right', label: 'Right anchor', on: 'ground', position: v(0.6, 0.06), allowedJoints: ['revolute', 'weld'], capacity: 2 },
  ],
  build: {
    spawn: pose(0, 1.5), envelope: { min: v(-0.9, 0.03), max: v(0.9, 3.05) },
    allowedParts: ['beam', 'plate', 'polygon'], allowedJoints: ['revolute', 'weld', 'distance'], allowedControllers: [],
    allowMotors: false, allowSensors: false, allowGears: false,
    limits: { maxParts: 14, maxJoints: 22, maxMass: 60, maxMotors: 0, maxMotorTorque: 0, maxMotorSpeed: 0, maxMaterialArea: 2 },
  },
  simulation: { duration: 10, timestep: 1 / 120, settleTime: 1 },
  events: [{ at: 1.5, type: 'releaseObject', object: 'cap' }],
  variations: {
    count: 4,
    params: [
      { path: 'objects[cap].mass', distribution: { type: 'uniform', min: 10, max: 22 } },
      { path: 'objects[cap].pose.x', distribution: { type: 'uniform', min: -0.15, max: 0.15 } },
    ],
  },
  metrics: {
    capHeight: { label: 'Cap final height', unit: 'm', expr: capY },
    held: { label: 'Time cap held above 2.5 m', unit: 's', expr: timeWhere(capHeld) },
    mass: { label: 'Tower mass', unit: 'kg', expr: m('mass') },
    peakForce: { label: 'Peak joint force', unit: 'N', expr: m('peakJointForce') },
  },
  objectives: [
    { id: 'height', label: 'Cap final height', unit: 'm', goal: 'maximize', weight: 3, expr: min(capY, 3), normalize: { worst: 0.1, best: 2.9 } },
    { id: 'held', label: 'Time held above 2.5 m', unit: 's', goal: 'maximize', weight: 1, expr: timeWhere(capHeld), normalize: { worst: 0, best: 7 } },
    // Shaping (stepping stone): how tall the structure stands just before the cap is released. Random builds are
    // short and floppy, so "catch it high" alone gave almost no gradient (GA 20x32: 0.135 -> 0.219). Small weight: a
    // tall stick that does not catch the cap scores far below any real catch.
    { id: 'standing', label: 'Tower height standing at release', unit: 'm', goal: 'maximize', weight: 0.75, expr: min(valueAt(1.4, m('maxY')), 3.05), normalize: { worst: 0.6, best: 3 } },
    { id: 'mass', label: 'Tower mass (when holding)', unit: 'kg', goal: 'minimize', weight: 1.5, expr: iff(gt(capY, 2.4), m('mass'), 60), normalize: { worst: 40, best: 4 } },
  ],
  success: and(gt(capY, 2.7), lt(speed('object:cap'), 0.2), lt(m('mass'), 12)),
  penalties: [
    { id: 'overstress', label: 'Joints overstressed (per 20 kN above 20 kN)', expr: { op: 'div', args: [{ op: 'sub', args: [m('peakJointForce'), 20000] }, 20000] }, weight: 0.2 },
  ],
  disqualify: [
    { id: 'out-of-bounds', label: 'Structure left the site', when: machineOutside(-4.5, -0.5, 4.5, 5.5) },
    { id: 'cap-lost', label: 'Cap thrown away', when: or(gt(abs(posX('object:cap')), 4.5), lt(capY, -0.5)) },
  ],
  difficultyLevels: [
    { id: 'pins-only', label: 'Pins and ties only (no welds)', patch: { build: { allowedJoints: ['revolute', 'distance'] } } },
    { id: 'ultralight', label: 'Ultralight (≤ 1 m² of material)', patch: { build: { limits: { maxMaterialArea: 1 } } } },
  ],
  reference: {
    baselineFitness: 0.119,
    targetFitness: 0.975,
    notes:
      'challenge-lab 20 gens x 32 (seed 1, 2026-12-10), with the standing-height stepping stone: 0.119 -> 0.413 (cap held at 1.9 m), no success; without it 0.135 -> 0.219. Reference: a 2.9 m column welded to the middle anchor with a 0.6 m cap plate (7.3 kg) scores 0.975 on every variation (references.test.ts).',
  },
});
