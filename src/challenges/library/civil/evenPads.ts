import {
  abs, add, and, angle, box, contactForce, define, div, gt, iff, lt, m, machineOutside, mats, max, meanOver, min, pose, posY, tagCount, tagMax, tagMin, tagSum, time, v,
} from '../transmission/kit';

const PAD_X = [-1.2, -0.4, 0.4, 1.2];
/** The foundation is uneven: pad tops differ by up to 8 cm, so a rigid slab or block rests on two or three pads only. */
const PAD_DY = [0, 0.05, -0.03, 0.02];
const padForce = contactForce('$item', 'machine');
/** min/max of the four pad reactions (1 = perfectly even). Zero until the slab has landed. */
const evenness = iff(lt(time(), 2.5), 0, div(tagMin('pad', padForce), max(tagMax('pad', padForce), 1)));
const slabY = posY('object:slab');
const padTotal = tagSum('pad', padForce);
/** Share of the structure's ground reaction that goes through the pads (not the floor or pillar sides). */
const padShare = meanOver(iff(lt(time(), 2.5), 0, div(padTotal, max(add(padTotal, contactForce('machine', 'terrain')), 1))));
const slabUp = gt(slabY, 0.7);
/** Partial credit: time-averaged fraction of the four pads carrying at least 100 N. */
const padsLoaded = meanOver(iff(lt(time(), 2.5), 0, div(tagCount('pad', gt(padForce, 100)), 4)));

/**
 * Distribute loads evenly: a 100 kg slab must be carried down to four support
 * pads of different heights, with the four reactions as equal as possible.
 * A rigid frame (or block) rests on two or three pads only; a whiffletree of
 * rocker beams or sprung legs equalises them.
 */
export const civilEvenPads = define({
  id: 'civil-even-pads',
  title: 'Even Footing',
  summary: 'Carry a 100 kg slab on four support pads with the load shared as evenly as possible.',
  description:
    'Four small support pads stand on short pillars about 0.5 m above a floor, 0.8 m apart — but the foundation is uneven: ' +
    'the pad tops sit at 8, 13, 5 and 10 cm. At t = 1 s a 3 m, 100 kg slab is ' +
    'lowered onto your structure. Build a free-standing passive frame (no motors, no anchors) that carries the slab ' +
    'and spreads its weight equally over all four pads — not onto the floor or the pillar sides. A rigid frame rests on ' +
    'only two or three pads, so give each leg a spring: a prismatic joint on a vertical axis (stiffness and damping set on the joint) ' +
    'that carries the frame down to a foot standing on its pad. The pads may sit up to 1 cm off the heights above. Scored on evenness — the time-average (from t = 2.5 s) of the ' +
    'smallest pad reaction divided by the largest — on how many pads carry load (partial credit), on keeping the slab up (mean height), on ' +
    'keeping it level (frame mass is capped at 60 kg). Solved when the average evenness exceeds 0.55, the pad share 0.6, the slab stays above ' +
    '0.7 m and tilts less than 3°.',
  category: 'civil',
  tags: ['load-distribution', 'foundations', 'whiffletree', 'structure', 'passive'],
  difficulty: 4,
  visual: { description: 'Four steel pads on short concrete pillars above a floor; a long slab hangs above.', camera: { center: v(0, 0.6), width: 5.5 }, accent: '#6ad85a' },
  world: { bounds: { min: v(-4, -3), max: v(4, 4) }, gravity: v(0, -9.81) },
  materials: mats('ground', 'concrete', 'steel'),
  terrain: [
    { id: 'floor', shape: box(8, 0.5), pose: pose(0, -0.85), material: 'ground' },
    ...PAD_X.map((x, i) => ({ id: `pillar-${i + 1}`, shape: box(0.12, 0.6 + PAD_DY[i]), pose: pose(x, -0.3 + PAD_DY[i] / 2), material: 'concrete' })),
  ],
  objects: [
    ...PAD_X.map((x, i) => ({
      id: `pad-${i + 1}`, label: `Pad ${i + 1} (top at ${Math.round((0.08 + PAD_DY[i]) * 100)} cm)`, body: 'static' as const, material: 'steel', shapes: [box(0.3, 0.08)], pose: pose(x, 0.04 + PAD_DY[i]), tags: ['pad'],
    })),
    { id: 'slab', label: 'Slab (100 kg)', body: 'static', material: 'concrete', mass: 100, shapes: [box(3, 0.12)], pose: pose(0, 1.35), tags: ['load'] },
  ],
  joints: [],
  regions: [],
  mounts: [],
  build: {
    spawn: pose(0, 0.6), envelope: { min: v(-1.6, 0.0), max: v(1.6, 1.28) },
    allowedParts: ['beam', 'plate', 'polygon'], allowedJoints: ['revolute', 'weld', 'distance', 'spring', 'prismatic'], allowedControllers: [],
    allowMotors: false, allowSensors: false, allowGears: false,
    limits: { maxParts: 14, maxJoints: 22, maxMass: 60, maxMotors: 0, maxMotorTorque: 0, maxMotorSpeed: 0, maxSprings: 4, maxMaterialArea: 2 },
  },
  simulation: { duration: 10, timestep: 1 / 120, settleTime: 1 },
  events: [{ at: 1, type: 'releaseObject', object: 'slab' }],
  variations: {
    count: 4,
    params: [
      { path: 'objects[slab].pose.x', distribution: { type: 'uniform', min: -0.15, max: 0.15 } },
      { path: 'objects[slab].mass', distribution: { type: 'uniform', min: 80, max: 130 } },
      { path: 'objects[pad-1].pose.y', distribution: { type: 'uniform', min: -0.01, max: 0.01 }, relative: true },
      { path: 'objects[pad-3].pose.y', distribution: { type: 'uniform', min: -0.01, max: 0.01 }, relative: true },
    ],
  },
  metrics: {
    evenness: { label: 'Mean evenness (min/max pad force)', expr: meanOver(evenness) },
    padTotal: { label: 'Total pad reaction', unit: 'N', expr: padTotal },
    padShare: { label: 'Mean pad share of the ground reaction', expr: padShare },
    loaded: { label: 'Mean fraction of pads loaded', expr: padsLoaded },
    slabY: { label: 'Slab height', unit: 'm', expr: slabY },
    tilt: { label: 'Slab tilt', unit: 'rad', expr: abs(angle('object:slab')) },
    mass: { label: 'Frame mass', unit: 'kg', expr: m('mass') },
  },
  objectives: [
    { id: 'evenness', label: 'Load evenness across pads', goal: 'maximize', weight: 4, expr: meanOver(evenness), normalize: { worst: 0, best: 0.7 } },
    { id: 'loaded', label: 'Pads carrying load (≥ 100 N, time-averaged)', goal: 'maximize', weight: 1, expr: padsLoaded, normalize: { worst: 0.15, best: 0.7 } },
    { id: 'height', label: 'Mean slab height (from t = 2.5 s)', unit: 'm', goal: 'maximize', weight: 1, expr: meanOver(iff(lt(time(), 2.5), 1.0, min(slabY, 1.0))), normalize: { worst: 0.45, best: 0.95 } },
    { id: 'level', label: 'Slab tilt (while carried)', unit: 'rad', goal: 'minimize', weight: 1, expr: meanOver(iff(slabUp, abs(angle('object:slab')), 0.3)), normalize: { worst: 0.3, best: 0.01 } },
  ],
  success: and(gt(meanOver(evenness), 0.55), gt(padShare, 0.6), slabUp, lt(abs(angle('object:slab')), 0.05)),
  penalties: [],
  disqualify: [
    { id: 'out-of-bounds', label: 'Structure left the site', when: machineOutside(-3.8, -2.5, 3.8, 3.8) },
  ],
  reference: {
    baselineFitness: 0.154,
    targetFitness: 0.318,
    notes:
      'Proven by a hand-built reference (civil/references.test.ts): a rigid top plate on four prismatic plate legs, each leg sliding on a vertical axis with a stiff spring (k 5000, c 500) to its foot on a pad. The legs stop the frame from sliding off the pads, and the springs even out the pad heights (evenness 0.61-0.73 on all variations, success on every variation). Changes from the earlier version: envelope min y 0.15 -> 0.0 so the legs can reach the pads, prismatic joints added to allowedJoints, slab x variation +/-0.25 -> +/-0.15, pad height jitter +/-0.02 -> +/-0.01. challenge-lab 20x32 seed 1: 0.154 -> 0.318, no success (the GA has not yet found the sprung-leg frame).',
  },
});
