import type { ChallengeSpec, Expr } from '../../../core';
import { ALL_CONTROLLERS, ALL_JOINTS, ALL_PARTS, and, machineOutside, not, num, pick } from './shared';

const leverAngle: Expr = { op: 'jointPosition', joint: 'lever-pivot' };
const buttonTravel: Expr = { op: 'jointPosition', joint: 'button-slide' };
const pulled: Expr = { op: 'gt', args: [leverAngle, 0.6] };
const pressed: Expr = { op: 'gt', args: [buttonTravel, 0.1] };
const everPulled: Expr = { op: 'ever', args: [pulled] };
/** Button pressed while the lever has never been pulled yet: wrong order. */
const wrongOrder: Expr = { op: 'ever', args: [and(pressed, not(everPulled))] };
const inOrder: Expr = { op: 'sequence', args: [pulled, pressed] };

/**
 * Operate two controls 1.7 m apart in the right order: first tip the lever on
 * the left past 0.6 rad, then press the button on the right. Both return on
 * springs, so the machine must reach both sides. Pressing the button first is
 * penalised and blocks success; completing the sequence fast scores extra.
 */
export const twoControls: ChallengeSpec = {
  formatVersion: 1,
  id: 'dexterity-two-controls',
  title: 'Lever, Then Button',
  summary: 'Pull the lever on the left, and only then press the spring-loaded button on the right.',
  description:
    'Two spring-return controls stand 1.7 m apart on either side of a floor mount: a hinged lever on the left that must ' +
    'be tipped left past 0.6 rad, and a horizontal push-button on the right that must be pushed in more than 10 cm. ' +
    'They must be operated in that order. Pressing the button before the lever has ever been pulled costs a penalty ' +
    'and rules out success. Scored on completing the sequence (weight 3), how fast it is completed (weight 1), the ' +
    'lever’s peak angle (weight 1) and the button’s peak travel after the lever was pulled (weight 1). Solved when the ' +
    'lever is pulled and later the button is pressed, without the button ever being pressed first.',
  category: 'dexterity',
  tags: ['sequence', 'controls', 'ordering', 'world-joint', 'anchored'],
  difficulty: 2,
  author: 'Invention Machine',
  license: 'CC0-1.0',
  visual: {
    description: 'A red floor lever on the left and a green push-button in a post on the right, with an anchor plate between them.',
    camera: { center: { x: 0, y: 0.7 }, width: 5 },
    accent: '#d04848',
  },
  world: { bounds: { min: { x: -4, y: -2 }, max: { x: 4, y: 5 } }, gravity: { x: 0, y: -9.81 } },
  materials: pick(['concrete', 'steel']),
  terrain: [
    { id: 'floor', shape: { type: 'box', width: 8, height: 1 }, pose: { x: 0, y: -0.5, angle: 0 }, material: 'concrete' },
    { id: 'button-post', shape: { type: 'box', width: 0.3, height: 0.25 }, pose: { x: 1.25, y: 0.125, angle: 0 }, material: 'concrete' },
  ],
  objects: [
    { id: 'lever', label: 'Lever', body: 'dynamic', material: 'steel', mass: 1.5, shapes: [{ type: 'box', width: 0.06, height: 0.7, offset: { x: 0, y: 0.35, angle: 0 } }], pose: { x: -0.85, y: 0.02, angle: 0 }, color: '#d04848' },
    { id: 'button', label: 'Push-button plunger', body: 'dynamic', material: 'steel', mass: 0.8, shapes: [{ type: 'box', width: 0.3, height: 0.14 }], pose: { x: 0.95, y: 0.33, angle: 0 }, color: '#40a060' },
  ],
  joints: [
    { id: 'lever-pivot', kind: 'revolute', a: 'ground', b: 'lever', anchorA: { x: -0.85, y: 0.02 }, anchorB: { x: 0, y: 0 }, limits: [-0.2, 1.2], stiffness: 12, damping: 1, rest: 0 },
    { id: 'button-slide', kind: 'prismatic', a: 'ground', b: 'button', anchorA: { x: 0.95, y: 0.33 }, anchorB: { x: 0, y: 0 }, axis: { x: 1, y: 0 }, limits: [0, 0.15], stiffness: 120, damping: 4, rest: 0 },
  ],
  regions: [
    { id: 'lever-zone', label: 'Lever', role: 'info', shape: { type: 'box', width: 0.3, height: 0.8 }, pose: { x: -0.85, y: 0.4, angle: 0 } },
    { id: 'button-zone', label: 'Button', role: 'info', shape: { type: 'box', width: 0.4, height: 0.3 }, pose: { x: 1.0, y: 0.33, angle: 0 } },
  ],
  mounts: [
    { id: 'base', label: 'Floor mount', on: 'ground', position: { x: 0, y: 0.03 }, allowedJoints: ['revolute', 'weld', 'prismatic'], capacity: 2 },
  ],
  build: {
    spawn: { x: 0, y: 0.7, angle: 0 },
    envelope: { min: { x: -0.74, y: 0 }, max: { x: 0.74, y: 1.8 } },
    allowedParts: ALL_PARTS,
    allowedJoints: ALL_JOINTS,
    allowedControllers: ALL_CONTROLLERS,
    allowMotors: true,
    allowSensors: true,
    allowGears: true,
    limits: { maxParts: 12, maxJoints: 16, maxMass: 40, maxMotors: 3, maxMotorTorque: 120, maxMotorSpeed: 5, maxPower: 400 },
  },
  simulation: { duration: 12, timestep: 1 / 120, settleTime: 0.5 },
  events: [],
  variations: {
    count: 4,
    params: [
      { path: 'joints[lever-pivot].stiffness', distribution: { type: 'uniform', min: 8, max: 18 } },
      { path: 'joints[button-slide].stiffness', distribution: { type: 'uniform', min: 80, max: 180 } },
      { path: 'materials.steel.friction', distribution: { type: 'uniform', min: 0.3, max: 0.7 } },
    ],
  },
  metrics: {
    leverPeak: { label: 'Lever peak angle', unit: 'rad', expr: { op: 'maxOver', args: [leverAngle] } },
    buttonPeak: { label: 'Button peak travel', unit: 'm', expr: { op: 'maxOver', args: [buttonTravel] } },
    firstPull: { label: 'Lever first pulled', unit: 's', expr: { op: 'firstTime', args: [pulled] } },
    firstPress: { label: 'Button first pressed', unit: 's', expr: { op: 'firstTime', args: [pressed] } },
    wrongOrder: { label: 'Button pressed first', expr: num(wrongOrder) },
  },
  objectives: [
    { id: 'sequence', label: 'Sequence completed in order', goal: 'maximize', weight: 3, expr: num(and(inOrder, not(wrongOrder))), normalize: { worst: 0, best: 1 } },
    {
      id: 'speed', label: 'Time to complete the sequence', unit: 's', goal: 'minimize', weight: 1,
      expr: { op: 'firstTime', args: [and(pressed, everPulled, not(wrongOrder))] }, normalize: { worst: 12, best: 2 },
    },
    { id: 'lever', label: 'Lever peak angle', unit: 'rad', goal: 'maximize', weight: 1, expr: { op: 'maxOver', args: [{ op: 'min', args: [leverAngle, 0.6] }] }, normalize: { worst: 0, best: 0.6 } },
    {
      id: 'button', label: 'Button peak travel after the lever', unit: 'm', goal: 'maximize', weight: 1,
      expr: { op: 'maxOver', args: [{ op: 'if', args: [everPulled, { op: 'min', args: [buttonTravel, 0.1] }, 0] }] }, normalize: { worst: 0, best: 0.1 },
    },
  ],
  success: and(inOrder, not(wrongOrder)),
  penalties: [
    { id: 'wrong-order', label: 'Button pressed before the lever', expr: num(wrongOrder), weight: 0.2 },
  ],
  disqualify: [
    { id: 'machine-lost', label: 'Machine left the cell', when: machineOutside(-3.8, 3.8, -1, 4.8) },
  ],
  difficultyLevels: [
    { id: 'stiff', label: 'Stiff controls', patch: { joints: [
      { id: 'lever-pivot', kind: 'revolute', a: 'ground', b: 'lever', anchorA: { x: -0.85, y: 0.02 }, anchorB: { x: 0, y: 0 }, limits: [-0.2, 1.2], stiffness: 30, damping: 1, rest: 0 },
      { id: 'button-slide', kind: 'prismatic', a: 'ground', b: 'button', anchorA: { x: 0.95, y: 0.33 }, anchorB: { x: 0, y: 0 }, axis: { x: 1, y: 0 }, limits: [0, 0.15], stiffness: 300, damping: 4, rest: 0 },
    ] } },
  ],
  reference: {
    baselineFitness: 0.167,
    targetFitness: 0.961,
    notes: 'GA 20 gen × 32: a 7-part motorised linkage (three motors, wheels and beams) on the central mount sweeps left to tip the lever (t = 2.4 s) and then right to press the button (t = 4.3 s), never pressing the button first. Solved on the nominal condition.',
  },
};
