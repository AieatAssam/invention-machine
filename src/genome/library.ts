/** Component library metadata — used by the workshop UI and docs. Pure data. */
import { GENOME_LIMITS } from '../core';
import type { ControllerKind, JointKind, PartKind, SensorKind } from '../core';
import { MAX_RADIUS, MAX_TEETH, MIN_DIM, MIN_TEETH } from './geometry';

export type Fidelity = 'physical' | 'idealised';

export interface ParamDef {
  name: string;
  label: string;
  unit: string;
  min: number;
  max: number;
  default: number;
  step: number;
  integer?: boolean;
}

export interface ComponentInfo {
  id: string;
  category: 'part' | 'joint' | 'sensor' | 'controller' | 'module';
  label: string;
  description: string;
  fidelity: Fidelity;
  params: ParamDef[];
}

export type ModuleKind =
  | 'wheelAxle' | 'lever' | 'crank' | 'fourBar' | 'crankSlider' | 'camFollower' | 'gearPair'
  | 'springStrut' | 'damper' | 'counterweightArm' | 'trussCell' | 'leg' | 'sensorController';

export const MODULE_KINDS: readonly ModuleKind[] = [
  'wheelAxle', 'lever', 'crank', 'fourBar', 'crankSlider', 'camFollower', 'gearPair',
  'springStrut', 'damper', 'counterweightArm', 'trussCell', 'leg', 'sensorController',
];

export interface ModuleInfo extends ComponentInfo {
  category: 'module';
  /** Kinds the module needs (alternatives in brackets are substituted automatically). */
  requires: { parts: PartKind[]; joints: JointKind[]; motors?: boolean; sensors?: boolean };
}

const L = GENOME_LIMITS;
const P = (name: string, label: string, unit: string, min: number, max: number, def: number, step: number, integer = false): ParamDef =>
  ({ name, label, unit, min, max, default: def, step, ...(integer ? { integer } : {}) });

const common: ParamDef[] = [
  P('density', 'Areal density', 'kg/m²', L.minDensity, L.maxDensity, 500, 10),
  P('friction', 'Friction', '', 0, L.maxFriction, 0.6, 0.05),
  P('restitution', 'Restitution', '', 0, L.maxRestitution, 0.1, 0.05),
  P('layer', 'Collision layer', '', 0, L.maxLayers - 1, 0, 1, true),
];

const part = (id: PartKind, label: string, description: string, fidelity: Fidelity, params: ParamDef[]): ComponentInfo =>
  ({ id, category: 'part', label, description, fidelity, params: [...params, ...common] });

const motorParams = [
  P('maxTorque', 'Motor max torque/force', 'N·m | N', 0, L.maxMotorTorque, 50, 1),
  P('maxSpeed', 'Motor max speed', 'rad/s | m/s', 0, L.maxMotorSpeed, 5, 0.1),
];

export const COMPONENT_LIBRARY: {
  parts: Record<PartKind, ComponentInfo>;
  joints: Record<JointKind, ComponentInfo>;
  sensors: Record<SensorKind, ComponentInfo>;
  controllers: Record<ControllerKind, ComponentInfo>;
  modules: Record<ModuleKind, ModuleInfo>;
} = {
  parts: {
    beam: part('beam', 'Beam', 'Slender rigid rod / lever arm / link. Local x runs along its length.', 'physical', [
      P('length', 'Length', 'm', MIN_DIM, L.maxDimension, 0.6, 0.01),
      P('thickness', 'Thickness', 'm', MIN_DIM, L.maxDimension, 0.05, 0.005),
    ]),
    plate: part('plate', 'Plate', 'Rectangular rigid panel: chassis, frame, platform.', 'physical', [
      P('width', 'Width', 'm', MIN_DIM, L.maxDimension, 0.6, 0.01),
      P('height', 'Height', 'm', MIN_DIM, L.maxDimension, 0.3, 0.01),
    ]),
    wheel: part('wheel', 'Wheel', 'Rigid disc that rolls on terrain; usually mounted on a revolute axle.', 'physical', [
      P('radius', 'Radius', 'm', MIN_DIM, MAX_RADIUS, 0.2, 0.01),
    ]),
    gear: part('gear', 'Gear', 'Disc of pitch radius r. Meshing with another gear is an idealised velocity coupling (GearCoupling), not tooth contact.', 'idealised', [
      P('radius', 'Pitch radius', 'm', MIN_DIM, MAX_RADIUS, 0.15, 0.01),
      P('teeth', 'Teeth', '', MIN_TEETH, MAX_TEETH, 24, 1, true),
    ]),
    cam: part('cam', 'Cam', 'Base circle plus eccentric lobe circle (physical contact). Local origin = rotation axis (base-circle centre); lobe along local +x.', 'physical', [
      P('baseRadius', 'Base radius', 'm', MIN_DIM, MAX_RADIUS, 0.15, 0.01),
      P('lobeRadius', 'Lobe radius', 'm', MIN_DIM, MAX_RADIUS, 0.08, 0.01),
      P('eccentricity', 'Lobe offset', 'm', 0, MAX_RADIUS, 0.1, 0.01),
    ]),
    weight: part('weight', 'Counterweight', 'Compact dense disc used for balancing and momentum.', 'physical', [
      P('radius', 'Radius', 'm', MIN_DIM, MAX_RADIUS, 0.1, 0.01),
    ]),
    polygon: part('polygon', 'Polygon', `Convex polygon body, 3..${L.maxPolygonVertices} CCW vertices about its centroid.`, 'physical', [
      P('vertices', 'Vertex count', '', 3, L.maxPolygonVertices, 5, 1, true),
    ]),
  },
  joints: {
    revolute: { id: 'revolute', category: 'joint', label: 'Revolute (hinge / axle)', fidelity: 'physical',
      description: 'Pin joint. Optional angle limits, motor and idealised torsional spring-damper.',
      params: [P('limitLow', 'Lower limit', 'rad', -Math.PI, 0, -1, 0.01), P('limitHigh', 'Upper limit', 'rad', 0, Math.PI, 1, 0.01),
        P('stiffness', 'Torsional stiffness', 'N·m/rad', 0, L.maxSpringStiffness, 0, 1), P('damping', 'Torsional damping', 'N·m·s/rad', 0, L.maxSpringDamping, 0, 1), ...motorParams] },
    prismatic: { id: 'prismatic', category: 'joint', label: 'Prismatic (slider)', fidelity: 'physical',
      description: 'Linear slide along an axis fixed in body A. Limits are offsets from the built position.',
      params: [P('limitLow', 'Lower limit', 'm', -L.maxDimension, 0, -0.2, 0.01), P('limitHigh', 'Upper limit', 'm', 0, L.maxDimension, 0.2, 0.01),
        P('stiffness', 'Spring stiffness', 'N/m', 0, L.maxSpringStiffness, 0, 1), P('damping', 'Damping', 'N·s/m', 0, L.maxSpringDamping, 0, 1), ...motorParams] },
    weld: { id: 'weld', category: 'joint', label: 'Weld', fidelity: 'physical', description: 'Rigid connection (structural frame).', params: [] },
    spring: { id: 'spring', category: 'joint', label: 'Spring-damper', fidelity: 'idealised',
      description: 'Massless linear spring-damper between two anchors. Stiffness 0 = pure damper.',
      params: [P('restLength', 'Rest length', 'm', 0, 2 * L.maxDimension, 0.3, 0.01), P('stiffness', 'Stiffness', 'N/m', 0, L.maxSpringStiffness, 2000, 10),
        P('damping', 'Damping', 'N·s/m', 0, L.maxSpringDamping, 50, 1)] },
    distance: { id: 'distance', category: 'joint', label: 'Distance link / rope', fidelity: 'idealised',
      description: 'Massless rigid rod (or rope: maximum length only) between two anchors.',
      params: [P('length', 'Length', 'm', 0, 2 * L.maxDimension, 0.3, 0.01)] },
  },
  sensors: {
    contact: { id: 'contact', category: 'sensor', label: 'Contact', fidelity: 'idealised', description: '1 while the part touches anything outside the machine, else 0.', params: [] },
    distance: { id: 'distance', category: 'sensor', label: 'Range finder', fidelity: 'idealised', description: 'Ray from a part-local origin; output hitDistance/range ∈ [0,1].',
      params: [P('range', 'Range', 'm', 0.05, 50, 2, 0.05), P('direction', 'Direction', 'rad', -Math.PI, Math.PI, 0, 0.01)] },
    jointAngle: { id: 'jointAngle', category: 'sensor', label: 'Joint angle', fidelity: 'idealised', description: 'Joint coordinate normalised to [-1, 1].', params: [] },
    tilt: { id: 'tilt', category: 'sensor', label: 'Tilt', fidelity: 'idealised', description: 'Part world angle / π.', params: [] },
    speed: { id: 'speed', category: 'sensor', label: 'Speed', fidelity: 'idealised', description: 'Horizontal velocity / 10 m/s, clamped.', params: [] },
  },
  controllers: {
    constant: { id: 'constant', category: 'controller', label: 'Constant', fidelity: 'idealised', description: 'Fixed command.', params: [P('value', 'Value', '', -1, 1, 1, 0.01)] },
    oscillator: { id: 'oscillator', category: 'controller', label: 'Oscillator', fidelity: 'idealised', description: 'Sine / square / triangle wave generator.',
      params: [P('amplitude', 'Amplitude', '', 0, 1, 1, 0.01), P('frequency', 'Frequency', 'Hz', 0.01, L.maxFrequency, 1, 0.01),
        P('phase', 'Phase', 'rad', -Math.PI, Math.PI, 0, 0.01), P('offset', 'Offset', '', -1, 1, 0, 0.01)] },
    neuron: { id: 'neuron', category: 'controller', label: 'Neuron', fidelity: 'idealised', description: 'tanh(bias + Σ w·sensor), optional low-pass.',
      params: [P('bias', 'Bias', '', -5, 5, 0, 0.01), P('weight', 'Input weight', '', -5, 5, 1, 0.01), P('tau', 'Time constant', 's', 0, 10, 0, 0.01)] },
    threshold: { id: 'threshold', category: 'controller', label: 'Threshold (Schmitt trigger)', fidelity: 'idealised', description: 'Switches between low/high on one sensor with hysteresis.',
      params: [P('threshold', 'Threshold', '', -1, 1, 0.5, 0.01), P('hysteresis', 'Hysteresis', '', 0, 1, 0.05, 0.01), P('low', 'Low output', '', -1, 1, -1, 0.01), P('high', 'High output', '', -1, 1, 1, 0.01)] },
    sequence: { id: 'sequence', category: 'controller', label: 'Sequencer', fidelity: 'idealised', description: `Piecewise-constant program of up to ${L.maxSequenceSteps} steps.`,
      params: [P('steps', 'Steps', '', 1, L.maxSequenceSteps, 4, 1, true), P('duration', 'Step duration', 's', 0.02, 30, 0.5, 0.01)] },
  },
  modules: {
    wheelAxle: mod('wheelAxle', 'Wheel on axle', 'A wheel on a revolute axle, optionally motorised.', ['wheel'], ['revolute'], [P('radius', 'Wheel radius', 'm', MIN_DIM, MAX_RADIUS, 0.2, 0.01)]),
    lever: mod('lever', 'Lever on pivot', 'A beam hinged at an adjustable fraction of its length, optional limits/torsion spring.', ['beam'], ['revolute'],
      [P('length', 'Length', 'm', MIN_DIM, L.maxDimension, 0.8, 0.01), P('pivot', 'Pivot fraction', '', 0, 1, 0.5, 0.01)]),
    crank: mod('crank', 'Crank', 'Short motorised arm rotating about one end.', ['beam'], ['revolute'], [P('length', 'Crank radius', 'm', MIN_DIM, L.maxDimension, 0.25, 0.01)], true),
    fourBar: mod('fourBar', 'Crank-rocker four-bar', 'Grashof crank-rocker linkage: ground link, motorised crank, coupler, rocker (closed loop).', ['beam'], ['revolute'],
      [P('ground', 'Ground link', 'm', MIN_DIM, L.maxDimension, 0.8, 0.01), P('crank', 'Crank', 'm', MIN_DIM, L.maxDimension, 0.2, 0.01)], true),
    crankSlider: mod('crankSlider', 'Crank-slider', 'Crank and connecting rod driving a slider on a prismatic guide.', ['beam', 'plate'], ['revolute', 'prismatic'],
      [P('crank', 'Crank', 'm', MIN_DIM, L.maxDimension, 0.15, 0.01), P('rod', 'Rod', 'm', MIN_DIM, L.maxDimension, 0.4, 0.01)], true),
    camFollower: mod('camFollower', 'Cam + follower', 'Motorised cam pushing a guided follower by physical contact.', ['cam', 'beam'], ['revolute', 'prismatic'],
      [P('baseRadius', 'Cam base radius', 'm', MIN_DIM, MAX_RADIUS, 0.15, 0.01)], true),
    gearPair: mod('gearPair', 'Gear pair', 'Two gears on a frame coupled by an idealised GearCoupling (ratio = −r1/r2); friction drive if couplings are disallowed.', ['gear', 'beam'], ['revolute'],
      [P('r1', 'Driver radius', 'm', MIN_DIM, MAX_RADIUS, 0.12, 0.01), P('r2', 'Driven radius', 'm', MIN_DIM, MAX_RADIUS, 0.24, 0.01)], true, 'idealised'),
    springStrut: mod('springStrut', 'Spring strut / suspension', 'Telescopic strut (prismatic + spring-damper), optional wheel at the foot.', ['beam'], ['spring'],
      [P('stiffness', 'Stiffness', 'N/m', 0, L.maxSpringStiffness, 3000, 10), P('damping', 'Damping', 'N·s/m', 0, L.maxSpringDamping, 100, 1)], false, 'idealised'),
    damper: mod('damper', 'Damper', 'Telescopic dashpot (spring joint with zero stiffness).', ['beam'], ['spring'],
      [P('damping', 'Damping', 'N·s/m', 0, L.maxSpringDamping, 400, 1)], false, 'idealised'),
    counterweightArm: mod('counterweightArm', 'Counterweight arm', 'Pivoted beam with a dense weight welded at its short end.', ['beam', 'weight'], ['revolute', 'weld'],
      [P('length', 'Arm length', 'm', MIN_DIM, L.maxDimension, 0.8, 0.01), P('pivot', 'Pivot fraction', '', 0, 1, 0.3, 0.01)]),
    trussCell: mod('trussCell', 'Truss triangle', 'Three beams welded (or pinned) into a rigid triangle.', ['beam'], ['weld'],
      [P('base', 'Base length', 'm', MIN_DIM, L.maxDimension, 0.8, 0.01)]),
    leg: mod('leg', 'Leg', 'Two-segment leg with motorised hip and knee (oscillator gait).', ['beam'], ['revolute'],
      [P('thigh', 'Thigh', 'm', MIN_DIM, L.maxDimension, 0.5, 0.01), P('shank', 'Shank', 'm', MIN_DIM, L.maxDimension, 0.5, 0.01)], true),
    sensorController: mod('sensorController', 'Sensor + controller', 'Adds a sensor and a neuron/threshold controller driving a motor (creates a lever if no joint exists).', [], ['revolute'],
      [], true, 'idealised', true),
  },
};

function mod(id: ModuleKind, label: string, description: string, parts: PartKind[], joints: JointKind[], params: ParamDef[],
  motors = false, fidelity: Fidelity = 'physical', sensors = false): ModuleInfo {
  return { id, category: 'module', label, description, fidelity, params, requires: { parts, joints, ...(motors ? { motors } : {}), ...(sensors ? { sensors } : {}) } };
}
