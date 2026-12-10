import type { ChallengeSpec, Expr } from '../../../core';
import {
  ALL_CONTROLLERS, ALL_JOINTS, AUTHOR, MAT, abs, and, div, fractionWhere, ge, iff, jointPos, jointSpeed, lt, machineOutside, or, rms, sub,
  time,
} from '../automation/kit';

const V = 0.6; // target speed, m/s
const T_RAMP = 2; // seconds allowed to come up to speed
const DURATION = 14;
const VERR: Expr = sub(jointSpeed('trolley-rail'), V);
const GATED: Expr = iff(lt(time, T_RAMP), 0, VERR);
const ON_SPEED: Expr = or(lt(time, T_RAMP), lt(abs(VERR), 0.03));
const MEAN_SPEED: Expr = div(jointPos('trolley-rail'), DURATION);
/** Travel shortfall/excess vs an ideal profile (1 s lost to the ramp), per second. */
const TRAVEL_ERR: Expr = div(abs(sub(jointPos('trolley-rail'), V * (DURATION - 1))), DURATION);

/**
 * Constant output velocity under a varying load. A 20 kg trolley on a rail
 * has viscous drag and a brake that clamps on for 1 s in every 2.5 s. The
 * machine must push it at a steady 0.6 m/s. Scored on the RMS speed error
 * after a 2 s ramp-up and on the fraction of time within ±0.03 m/s; a machine
 * that sprints and coasts, or stalls at every brake pulse, scores badly.
 */
export const speed: ChallengeSpec = {
  formatVersion: 1,
  id: 'prec-constant-speed',
  title: 'Constant-Speed Feed',
  summary: 'Push a braked trolley along its rail at a steady 0.6 m/s despite a brake that clamps on and off.',
  description:
    'A 20 kg trolley runs on a straight rail with viscous drag (10 N·s/m) and a pulsing brake: for 1 s in every 2.5 s the brake can resist ' +
    'with up to 60 N. Build a machine that feeds the trolley at a constant 0.6 m/s for the whole run — think of a machine-tool feed drive ' +
    'that must not slow down when the cut gets harder. The first 2 s are allowed for ramping up. Scoring: RMS deviation of the trolley ' +
    'speed from 0.6 m/s after the ramp (main), the fraction of time within ±0.03 m/s, and the travel error against an ideal profile. ' +
    'Solved when the speed stays within ±0.03 m/s at least 90 % of the time and the RMS error is below 0.025 m/s. Leaving the world disqualifies.',
  category: 'precision',
  tags: ['velocity', 'regulation', 'feed-drive', 'disturbance-rejection'],
  difficulty: 3,
  ...AUTHOR,
  visual: {
    description: 'A long steel rail with a heavy grey trolley; brake pads flash red when the brake clamps. The machine starts behind the trolley.',
    camera: { center: { x: 4, y: 0.8 }, width: 12 },
    accent: '#d35400',
  },
  world: { bounds: { min: { x: -3, y: -2 }, max: { x: 16, y: 6 } }, gravity: { x: 0, y: -9.81 } },
  materials: { ground: { ...MAT.ground, friction: 1.0 }, steel: MAT.steel, trolley: { friction: 0.6, restitution: 0.05, density: 500, color: '#7f8c8d' } },
  terrain: [
    { id: 'floor', shape: { type: 'box', width: 19, height: 1 }, pose: { x: 6.5, y: -0.5, angle: 0 }, material: 'ground' },
  ],
  objects: [
    { id: 'trolley', label: 'Trolley (20 kg)', body: 'dynamic', material: 'trolley', mass: 20, shapes: [{ type: 'box', width: 0.5, height: 0.5 }], pose: { x: 2.0, y: 0.6, angle: 0 } },
  ],
  joints: [
    {
      id: 'trolley-rail', kind: 'prismatic', a: 'ground', b: 'trolley', anchorA: { x: 2.0, y: 0.6 }, anchorB: { x: 0, y: 0 }, axis: { x: 1, y: 0 },
      limits: [-0.5, 12], load: { viscous: 10 }, drive: { speed: 0, maxTorque: 60, onTime: 1, offTime: 1.5 },
    },
  ],
  regions: [],
  mounts: [],
  build: {
    spawn: { x: 0.8, y: 0.6, angle: 0 },
    envelope: { min: { x: -0.6, y: 0.02 }, max: { x: 1.72, y: 1.6 } },
    allowedParts: ['beam', 'plate', 'wheel', 'polygon', 'weight'],
    allowedJoints: ALL_JOINTS,
    allowedControllers: ALL_CONTROLLERS,
    allowMotors: true,
    allowSensors: true,
    allowGears: false,
    limits: { maxParts: 10, maxJoints: 14, maxMass: 60, maxMotors: 3, maxMotorTorque: 80, maxMotorSpeed: 10, maxPower: 300, maxSprings: 4 },
  },
  simulation: { duration: DURATION, timestep: 1 / 120, settleTime: 0.5 },
  events: [],
  variations: {
    count: 4,
    params: [
      { path: 'joints[trolley-rail].drive.maxTorque', distribution: { type: 'uniform', min: 40, max: 80 } },
      { path: 'joints[trolley-rail].load.viscous', distribution: { type: 'uniform', min: 5, max: 15 } },
      { path: 'objects[trolley].mass', distribution: { type: 'uniform', min: 15, max: 30 } },
    ],
  },
  metrics: {
    speed: { label: 'Final trolley speed', unit: 'm/s', expr: jointSpeed('trolley-rail') },
    rmsErr: { label: 'RMS speed error (after ramp)', unit: 'm/s', expr: rms(GATED) },
    onSpeed: { label: 'Fraction of time within ±0.03 m/s', expr: fractionWhere(ON_SPEED) },
    meanSpeed: { label: 'Mean speed', unit: 'm/s', expr: MEAN_SPEED },
    travel: { label: 'Trolley travel', unit: 'm', expr: jointPos('trolley-rail') },
  },
  objectives: [
    { id: 'rms', label: 'RMS speed error (after ramp)', unit: 'm/s', goal: 'minimize', weight: 3, expr: rms(GATED), normalize: { worst: 0.55, best: 0.01 } },
    { id: 'on-speed', label: 'Fraction of time within ±0.03 m/s', goal: 'maximize', weight: 1, expr: fractionWhere(ON_SPEED), normalize: { worst: 0.15, best: 1 } },
    { id: 'mean', label: 'Travel error per second (vs ideal profile)', unit: 'm/s', goal: 'minimize', weight: 1, expr: TRAVEL_ERR, normalize: { worst: 0.55, best: 0 } },
  ],
  success: and(ge(fractionWhere(ON_SPEED), 0.9), lt(rms(GATED), 0.025)),
  penalties: [],
  disqualify: [{ id: 'machine-lost', label: 'Machine left the world', when: machineOutside(-2.5, -1, 15.5, 5) }],
  difficultyLevels: [
    { id: 'heavy-cut', label: 'Heavy cut (brake up to 90 N)', patch: { joints: [{ id: 'trolley-rail', kind: 'prismatic', a: 'ground', b: 'trolley', anchorA: { x: 2.0, y: 0.6 }, anchorB: { x: 0, y: 0 }, axis: { x: 1, y: 0 }, limits: [-0.5, 12], load: { viscous: 10 }, drive: { speed: 0, maxTorque: 90, onTime: 1, offTime: 1.5 } }] } },
  ],
  reference: {
    baselineFitness: 0.439,
    targetFitness: 0.724,
    notes:
      'Lab (nominal, 10 gens x 24): random pushers already get coarse credit; champions keep a steady push through a compliant (spring) linkage that rides over the periodic brake. Holding +-3 cm/s through the brake pulses is the hard part.',
  },
};
