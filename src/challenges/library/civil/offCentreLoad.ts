import {
  abs, and, angle, box, define, gt, iff, lt, m, machineOutside, mats, maxOver, meanOver, or, pose, posX, posY, time, timeWhere, v,
} from '../transmission/kit';

const deckY = posY('object:deck');
const tilt = abs(angle('object:deck'));
const deckUp = gt(deckY, 0.95);
const loadOn = and(gt(posY('object:load'), 1.05), lt(abs(posX('object:load')), 1.6));
/** Tilt measured only while the deck is up; a collapsed deck counts as badly tilted. */
const levelness = meanOver(iff(lt(time(), 1.5), 0, iff(deckUp, tilt, 0.3)));

/**
 * Support an uneven load: a 3 m deck must stay level while a 120 kg load is
 * dropped close to one end. The supporting structure must be stiffer where
 * the load is — symmetric designs tilt.
 */
export const civilOffCentreLoad = define({
  id: 'civil-off-centre-load',
  title: 'Off-Centre Load',
  summary: 'Keep a 3 m deck level and up while a 120 kg load lands near one end.',
  description:
    'A 15 kg, 3 m deck rests 1.2 m above the ground with five pinned lugs underneath; three pinned ground footings are ' +
    'available below (pins carry no moment, so a lone post is a hinge: the support must be triangulated). At t = 1 s a 120 kg block drops onto the deck 1 m right of centre. Build a passive support ' +
    'structure (no motors) that keeps the deck high and level. Scored on deck tilt (time-averaged after the drop; a ' +
    'collapsed deck counts as 0.3 rad), on the time the deck stays above 0.95 m with the load on it, on mean deck height (partial credit for ' +
    'a sagging support), and on structure mass. Solved when the deck never tilts more than 2° after t = 2 s, stays above 1.1 m and still carries the load.',
  category: 'civil',
  tags: ['eccentric-load', 'levelling', 'structure', 'passive'],
  difficulty: 3,
  visual: { description: 'A long timber deck on a site with three anchor plates; a heavy crate hangs above its right end.', camera: { center: v(0, 1.1), width: 6 }, accent: '#c08a4a' },
  world: { bounds: { min: v(-5, -1), max: v(5, 5) }, gravity: v(0, -9.81) },
  materials: mats('ground', 'wood', 'steel'),
  terrain: [{ id: 'floor', shape: box(10, 0.5), pose: pose(0, -0.25), material: 'ground' }],
  objects: [
    { id: 'deck', label: 'Deck (15 kg)', body: 'dynamic', material: 'wood', mass: 15, shapes: [box(3, 0.1)], pose: pose(0, 1.25) },
    { id: 'load', label: 'Load (120 kg)', body: 'static', material: 'steel', mass: 120, shapes: [box(0.5, 0.4)], pose: pose(1, 1.75), tags: ['load'] },
  ],
  joints: [],
  regions: [],
  mounts: [
    // Pinned connections only (deck lugs and footings carry no moment): a single welded column used to hold the deck
    // perfectly level on its own (rigid bodies do not bend), which solved the brief trivially. With pins the support
    // must be triangulated (e.g. an A-frame plus a prop, or two posts and a diagonal).
    ...[-1.4, -0.7, 0, 0.7, 1.4].map((x, i) => ({ id: `deck-${i + 1}`, label: `Deck lug ${i + 1}`, on: 'deck', position: v(x, -0.05), allowedJoints: ['revolute' as const, 'distance' as const], capacity: 2 })),
    ...[-1.2, 0, 1.2].map((x, i) => ({ id: `ground-${i + 1}`, label: `Ground footing ${i + 1}`, on: 'ground', position: v(x, 0.06), allowedJoints: ['revolute' as const, 'distance' as const], capacity: 3 })),
  ],
  build: {
    spawn: pose(0, 0.6), envelope: { min: v(-1.6, 0.03), max: v(1.6, 1.23) },
    allowedParts: ['beam', 'plate', 'polygon'], allowedJoints: ['revolute', 'weld', 'distance', 'spring'], allowedControllers: [],
    allowMotors: false, allowSensors: false, allowGears: false,
    limits: { maxParts: 14, maxJoints: 22, maxMass: 60, maxMotors: 0, maxMotorTorque: 0, maxMotorSpeed: 0, maxSprings: 4, maxMaterialArea: 2 },
  },
  simulation: { duration: 10, timestep: 1 / 120, settleTime: 1 },
  events: [{ at: 1, type: 'releaseObject', object: 'load' }],
  variations: {
    count: 4,
    params: [
      { path: 'objects[load].pose.x', distribution: { type: 'uniform', min: 0.7, max: 1.25 } },
      { path: 'objects[load].mass', distribution: { type: 'uniform', min: 90, max: 150 } },
    ],
  },
  metrics: {
    tilt: { label: 'Mean deck tilt after the drop', unit: 'rad', expr: levelness },
    peakTilt: { label: 'Peak tilt after t = 2 s', unit: 'rad', expr: maxOver(iff(gt(time(), 2), tilt, 0)) },
    deckY: { label: 'Deck final height', unit: 'm', expr: deckY },
    mass: { label: 'Structure mass', unit: 'kg', expr: m('mass') },
  },
  objectives: [
    { id: 'level', label: 'Deck tilt (time-averaged)', unit: 'rad', goal: 'minimize', weight: 3, expr: levelness, normalize: { worst: 0.3, best: 0.005 } },
    { id: 'carried', label: 'Time deck up with the load on it', unit: 's', goal: 'maximize', weight: 2, expr: timeWhere(and(deckUp, loadOn)), normalize: { worst: 0, best: 8.5 } },
    { id: 'height', label: 'Mean deck height', unit: 'm', goal: 'maximize', weight: 1, expr: meanOver(deckY), normalize: { worst: 0.1, best: 1.2 } },
    { id: 'mass', label: 'Structure mass', unit: 'kg', goal: 'minimize', weight: 0.5, expr: iff(deckUp, m('mass'), 60), normalize: { worst: 60, best: 8 } },
  ],
  success: and(lt(maxOver(iff(gt(time(), 2), tilt, 0)), 0.035), gt(deckY, 1.1), loadOn),
  penalties: [],
  disqualify: [
    { id: 'out-of-bounds', label: 'Structure left the site', when: machineOutside(-4.8, -0.5, 4.8, 4.8) },
    { id: 'deck-lost', label: 'Deck thrown away', when: or(gt(abs(posX('object:deck')), 4.5)) },
  ],
  difficultyLevels: [
    { id: 'lean', label: 'Lean (≤ 20 kg)', patch: { build: { limits: { maxMass: 20 } } } },
  ],
  reference: {
    baselineFitness: 0.163,
    targetFitness: 0.97,
    notes:
      'challenge-lab 20 gens x 32 (seed 1, 2026-12-10), pinned mounts: 0.163 -> 0.973, solved at generation 4. With weldable mounts it was solved at generation 2 by a single welded column (rigid bodies do not bend), so the deck lugs and footings now take pins / struts only. Reference: a pinned A-frame under lug 4 plus a pinned prop under lug 2 (3 members, ~11 kg) scores 0.996 on every variation; a lone pinned post fails (references.test.ts).',
  },
});
