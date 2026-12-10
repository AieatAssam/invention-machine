import {
  abs, add, and, angle, box, contactForce, define, div, gt, iff, lt, m, machineOutside, mats, max, meanOver, pose, posY, tagMax, tagMin, tagSum, time, v,
} from '../transmission/kit';

const padForce = contactForce('$item', 'machine');
/** min/max of the four pad reactions (1 = perfectly even). Zero until the slab has landed. */
const evenness = iff(lt(time(), 2.5), 0, div(tagMin('pad', padForce), max(tagMax('pad', padForce), 1)));
const slabY = posY('object:slab');
const padTotal = tagSum('pad', padForce);
/** Share of the structure's ground reaction that goes through the pads (not the floor or pillar sides). */
const padShare = meanOver(iff(lt(time(), 2.5), 0, div(padTotal, max(add(padTotal, contactForce('machine', 'terrain')), 1))));
const slabUp = gt(slabY, 0.7);

/**
 * Distribute loads evenly: a 100 kg slab must be carried down to four small
 * support pads standing on short pillars, with the four reactions as
 * equal as possible. Standing on two pads, or on the pillars' edges, scores
 * poorly; load dumped onto the floor lowers the pad-share score.
 */
export const civilEvenPads = define({
  id: 'civil-even-pads',
  title: 'Even Footing',
  summary: 'Carry a 100 kg slab on four support pads with the load shared as evenly as possible.',
  description:
    'Four small support pads stand on short pillars 0.5 m above a floor, 0.8 m apart. At t = 1 s a 3 m, 100 kg slab is ' +
    'lowered onto your structure. Build a free-standing passive frame (no motors, no anchors) that carries the slab ' +
    'and spreads its weight equally over all four pads — not onto the floor or the pillar sides. Scored on evenness — the time-average (from t = 2.5 s) of the ' +
    'smallest pad reaction divided by the largest — on the share of the ground reaction that goes through the pads, on keeping the slab up, on ' +
    'keeping it level, and on frame mass. Solved when the average evenness exceeds 0.55, the pad share 0.6, the slab stays above ' +
    '0.7 m and tilts less than 3°.',
  category: 'civil',
  tags: ['load-distribution', 'foundations', 'structure', 'passive'],
  difficulty: 3,
  visual: { description: 'Four steel pads on short concrete pillars above a floor; a long slab hangs above.', camera: { center: v(0, 0.6), width: 5.5 }, accent: '#6ad85a' },
  world: { bounds: { min: v(-4, -3), max: v(4, 4) }, gravity: v(0, -9.81) },
  materials: mats('ground', 'concrete', 'steel'),
  terrain: [
    { id: 'floor', shape: box(8, 0.5), pose: pose(0, -0.85), material: 'ground' },
    ...[-1.2, -0.4, 0.4, 1.2].map((x, i) => ({ id: `pillar-${i + 1}`, shape: box(0.12, 0.6), pose: pose(x, -0.3), material: 'concrete' })),
  ],
  objects: [
    ...[-1.2, -0.4, 0.4, 1.2].map((x, i) => ({
      id: `pad-${i + 1}`, label: `Pad ${i + 1}`, body: 'static' as const, material: 'steel', shapes: [box(0.3, 0.08)], pose: pose(x, 0.04), tags: ['pad'],
    })),
    { id: 'slab', label: 'Slab (100 kg)', body: 'static', material: 'concrete', mass: 100, shapes: [box(3, 0.12)], pose: pose(0, 1.35), tags: ['load'] },
  ],
  joints: [],
  regions: [],
  mounts: [],
  build: {
    spawn: pose(0, 0.6), envelope: { min: v(-1.6, 0.09), max: v(1.6, 1.28) },
    allowedParts: ['beam', 'plate', 'polygon'], allowedJoints: ['revolute', 'weld', 'distance', 'spring'], allowedControllers: [],
    allowMotors: false, allowSensors: false, allowGears: false,
    limits: { maxParts: 14, maxJoints: 22, maxMass: 60, maxMotors: 0, maxMotorTorque: 0, maxMotorSpeed: 0, maxSprings: 4, maxMaterialArea: 2 },
  },
  simulation: { duration: 10, timestep: 1 / 120, settleTime: 1 },
  events: [{ at: 1, type: 'releaseObject', object: 'slab' }],
  variations: {
    count: 4,
    params: [
      { path: 'objects[slab].pose.x', distribution: { type: 'uniform', min: -0.25, max: 0.25 } },
      { path: 'objects[slab].mass', distribution: { type: 'uniform', min: 80, max: 130 } },
    ],
  },
  metrics: {
    evenness: { label: 'Mean evenness (min/max pad force)', expr: meanOver(evenness) },
    padTotal: { label: 'Total pad reaction', unit: 'N', expr: padTotal },
    padShare: { label: 'Mean pad share of the ground reaction', expr: padShare },
    slabY: { label: 'Slab height', unit: 'm', expr: slabY },
    tilt: { label: 'Slab tilt', unit: 'rad', expr: abs(angle('object:slab')) },
    mass: { label: 'Frame mass', unit: 'kg', expr: m('mass') },
  },
  objectives: [
    { id: 'evenness', label: 'Load evenness across pads', goal: 'maximize', weight: 3, expr: meanOver(evenness), normalize: { worst: 0, best: 0.7 } },
    { id: 'share', label: 'Share of load carried by the pads', goal: 'maximize', weight: 1, expr: padShare, normalize: { worst: 0, best: 0.72 } },
    { id: 'carried', label: 'Time slab carried above 0.7 m', unit: 's', goal: 'maximize', weight: 2, expr: { op: 'timeWhere', args: [slabUp] }, normalize: { worst: 0, best: 8.5 } },
    { id: 'level', label: 'Slab tilt (while carried)', unit: 'rad', goal: 'minimize', weight: 1, expr: meanOver(iff(slabUp, abs(angle('object:slab')), 0.3)), normalize: { worst: 0.3, best: 0.01 } },
    { id: 'mass', label: 'Frame mass', unit: 'kg', goal: 'minimize', weight: 0.5, expr: iff(slabUp, m('mass'), 60), normalize: { worst: 60, best: 8 } },
  ],
  success: and(gt(meanOver(evenness), 0.55), gt(padShare, 0.6), slabUp, lt(abs(angle('object:slab')), 0.05)),
  penalties: [],
  disqualify: [
    { id: 'out-of-bounds', label: 'Structure left the site', when: machineOutside(-3.8, -2.5, 3.8, 3.8) },
  ],
  reference: { notes: '' },
});
