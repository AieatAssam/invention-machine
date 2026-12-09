/**
 * Hand-written fixture scene for the viz demo + procedurally animated frames.
 * Exercises every part kind, joint kind, shape type, region role, mounts,
 * world joints, gear couplings, contacts, broken joints and energy data.
 * Kinematics are scripted (not simulated) but joint-consistent.
 */
import type { Frame, Genome, Replay, SceneDescription, ShapeSpec } from '../../core';
import { Rng } from '../../core';
import type { VizBody, VizJoint } from '../types';
import { createFrame, sampleReplay } from '../frameMath';
import { sceneFromGenome } from '../sceneFromGenome';

type B = Omit<VizBody, 'index'>;
type J = Omit<VizJoint, 'index'>;

const bodies: B[] = [];
const joints: J[] = [];
const idx = new Map<string, number>();
function body(b: B): number { idx.set(b.id, bodies.length); bodies.push(b); return bodies.length - 1; }
function joint(j: J): number { joints.push(j); return joints.length - 1; }

// ── terrain ───────────────────────────────────────────────
const groundPts = [
  { x: -6, y: 0 }, { x: 3.0, y: 0 }, { x: 3.1, y: -0.35 }, { x: 4.1, y: -0.35 }, { x: 4.2, y: 0 }, { x: 8, y: 0 },
];
body({ id: 'ground', source: 'terrain', shapes: [{ type: 'polyline', points: groundPts }], layer: 0, dynamic: false, mass: 0 });
const hf: number[] = [];
for (let i = 0; i <= 40; i++) hf.push(0.18 * Math.sin(i * 0.45) * Math.sin(i * 0.11) + i * 0.012);
body({ id: 'hills', source: 'terrain', shapes: [{ type: 'heightfield', heights: hf, spacing: 0.15 }], layer: 0, dynamic: false, mass: 0 });
body({ id: 'step', source: 'terrain', shapes: [{ type: 'box', width: 0.8, height: 0.3, offset: { x: 0, y: 0, angle: 0 } }], layer: 0, dynamic: false, mass: 0 });
body({ id: 'post', source: 'terrain', shapes: [{ type: 'circle', radius: 0.12 }], layer: 0, dynamic: false, mass: 0 });

// ── machine ───────────────────────────────────────────────
const CH = { w: 1.25, h: 0.24 };
const WR = 0.22;
const chassis = body({ id: 'chassis', source: 'machine', partKind: 'plate', shapes: [{ type: 'box', width: CH.w, height: CH.h }], layer: 1, dynamic: true, mass: 12, label: 'chassis' });
const wheelL = body({ id: 'wheel-L', source: 'machine', partKind: 'wheel', shapes: [{ type: 'circle', radius: WR }], layer: 0, dynamic: true, mass: 3 });
const wheelR = body({ id: 'wheel-R', source: 'machine', partKind: 'wheel', shapes: [{ type: 'circle', radius: WR }], layer: 2, dynamic: true, mass: 3 });
const gearA = body({ id: 'gear-A', source: 'machine', partKind: 'gear', shapes: [{ type: 'circle', radius: 0.14 }], teeth: 20, layer: 2, dynamic: true, mass: 1 });
const gearB = body({ id: 'gear-B', source: 'machine', partKind: 'gear', shapes: [{ type: 'circle', radius: 0.07 }], teeth: 10, layer: 2, dynamic: true, mass: 0.4 });
const arm = body({ id: 'arm', source: 'machine', partKind: 'beam', shapes: [{ type: 'box', width: 0.7, height: 0.06 }], layer: 3, dynamic: true, mass: 1.2 });
const link = body({ id: 'link', source: 'machine', partKind: 'beam', shapes: [{ type: 'box', width: 0.5, height: 0.05 }], layer: 2, dynamic: true, mass: 0.8 });
const cam = body({ id: 'cam', source: 'machine', partKind: 'cam', shapes: [{ type: 'circle', radius: 0.07 }, { type: 'circle', radius: 0.045, offset: { x: 0.055, y: 0 } }], layer: 2, dynamic: true, mass: 0.5 });
const follower = body({ id: 'follower', source: 'machine', partKind: 'polygon', shapes: [{ type: 'polygon', vertices: [{ x: -0.05, y: -0.06 }, { x: 0.05, y: -0.06 }, { x: 0.06, y: 0.03 }, { x: 0, y: 0.08 }, { x: -0.06, y: 0.03 }] }], layer: 2, dynamic: true, mass: 0.3 });
const weight = body({ id: 'weight', source: 'machine', partKind: 'weight', shapes: [{ type: 'circle', radius: 0.07 }], layer: 1, dynamic: true, mass: 4 });
const bumper = body({ id: 'bumper', source: 'machine', partKind: 'plate', shapes: [{ type: 'box', width: 0.08, height: 0.22 }], layer: 1, dynamic: true, mass: 0.5 });
const pend = body({ id: 'pendulum', source: 'machine', partKind: 'beam', shapes: [{ type: 'box', width: 0.6, height: 0.05 }], layer: 1, dynamic: true, mass: 0.6 });
const bob = body({ id: 'bob', source: 'machine', partKind: 'weight', shapes: [{ type: 'circle', radius: 0.06 }], layer: 1, dynamic: true, mass: 2 });

// ── objects ───────────────────────────────────────────────
const cargo = body({ id: 'cargo', source: 'object', shapes: [{ type: 'box', width: 0.3, height: 0.3 }], layer: 0, dynamic: true, mass: 3, label: 'cargo', color: '#d9cbb0' });
const ball = body({ id: 'ball', source: 'object', shapes: [{ type: 'circle', radius: 0.12 }], layer: 0, dynamic: true, mass: 0.6, color: '#c7d0d8' });
const rock = body({ id: 'rock', source: 'object', shapes: [{ type: 'polygon', vertices: [{ x: -0.2, y: -0.12 }, { x: 0.18, y: -0.12 }, { x: 0.22, y: 0.04 }, { x: 0.02, y: 0.16 }, { x: -0.16, y: 0.08 }] }], layer: 0, dynamic: false, mass: 0, color: '#6b6f73' });
const platform = body({ id: 'platform', source: 'object', shapes: [{ type: 'box', width: 0.9, height: 0.08 }], layer: 0, dynamic: false, mass: 0, color: '#8a96a3', label: 'lift' });
const door = body({ id: 'door', source: 'object', shapes: [{ type: 'box', width: 0.06, height: 0.8 }], layer: 0, dynamic: true, mass: 2, color: '#a3b1bd' });
const multi = body({ id: 'dumbbell', source: 'object', shapes: [{ type: 'circle', radius: 0.08, offset: { x: -0.16, y: 0 } }, { type: 'circle', radius: 0.08, offset: { x: 0.16, y: 0 } }, { type: 'box', width: 0.3, height: 0.04, offset: { x: 0, y: 0, angle: 0 } }], layer: 0, dynamic: true, mass: 1, color: '#b9c3cc' });

// ── joints ────────────────────────────────────────────────
const anchorsCh = { wl: { x: -0.45, y: -0.12 }, wr: { x: 0.45, y: -0.12 }, ga: { x: -0.12, y: 0.06 }, armP: { x: 0.42, y: 0.1 }, cam: { x: -0.42, y: 0.06 } };
const gb = { x: anchorsCh.ga.x + 0.21, y: anchorsCh.ga.y };
const jWL = joint({ id: 'axle-L', source: 'machine', kind: 'revolute', bodyA: chassis, bodyB: wheelL, anchorA: anchorsCh.wl, anchorB: { x: 0, y: 0 }, motorised: true, idealised: false, maxTorque: 40 });
const jWR = joint({ id: 'axle-R', source: 'machine', kind: 'revolute', bodyA: chassis, bodyB: wheelR, anchorA: anchorsCh.wr, anchorB: { x: 0, y: 0 }, motorised: true, idealised: false, maxTorque: 40 });
const jGA = joint({ id: 'gear-A-axle', source: 'machine', kind: 'revolute', bodyA: chassis, bodyB: gearA, anchorA: anchorsCh.ga, anchorB: { x: 0, y: 0 }, motorised: true, idealised: false });
const jGB = joint({ id: 'gear-B-axle', source: 'machine', kind: 'revolute', bodyA: chassis, bodyB: gearB, anchorA: gb, anchorB: { x: 0, y: 0 }, motorised: false, idealised: false });
const jArm = joint({ id: 'shoulder', source: 'machine', kind: 'revolute', bodyA: chassis, bodyB: arm, anchorA: anchorsCh.armP, anchorB: { x: -0.32, y: 0 }, motorised: true, idealised: false });
const jLink = joint({ id: 'elbow', source: 'machine', kind: 'revolute', bodyA: arm, bodyB: link, anchorA: { x: 0.32, y: 0 }, anchorB: { x: -0.225, y: 0 }, motorised: false, idealised: false });
const jCam = joint({ id: 'camshaft', source: 'machine', kind: 'revolute', bodyA: chassis, bodyB: cam, anchorA: anchorsCh.cam, anchorB: { x: 0, y: 0 }, motorised: true, idealised: false });
const jFol = joint({ id: 'follower-slide', source: 'machine', kind: 'prismatic', bodyA: chassis, bodyB: follower, anchorA: { x: -0.42, y: 0.25 }, anchorB: { x: 0, y: 0 }, motorised: false, idealised: false, axis: { x: 0, y: 1 }, limits: [-0.06, 0.12] });
const jSpring = joint({ id: 'suspension', source: 'machine', kind: 'spring', bodyA: link, bodyB: weight, anchorA: { x: 0.225, y: 0 }, anchorB: { x: 0, y: 0.05 }, motorised: false, idealised: true, restLength: 0.3 });
const jRod = joint({ id: 'strut', source: 'machine', kind: 'distance', bodyA: chassis, bodyB: arm, anchorA: { x: 0.6, y: -0.05 }, anchorB: { x: 0.05, y: 0 }, motorised: false, idealised: true, restLength: 0.4 });
const jRope = joint({ id: 'tether', source: 'machine', kind: 'distance', bodyA: chassis, bodyB: weight, anchorA: { x: 0.3, y: -0.1 }, anchorB: { x: 0, y: -0.05 }, motorised: false, idealised: true, rope: true, restLength: 0.8 });
const jWeld = joint({ id: 'bumper-weld', source: 'machine', kind: 'weld', bodyA: chassis, bodyB: bumper, anchorA: { x: 0.66, y: 0 }, anchorB: { x: 0, y: 0 }, motorised: false, idealised: false });
const MOUNT = { id: 'mount-A', x: -2.6, y: 1.5 };
const jPend = joint({ id: 'pivot', source: 'machine', kind: 'revolute', bodyA: -1, bodyB: pend, anchorA: { x: MOUNT.x, y: MOUNT.y }, anchorB: { x: -0.27, y: 0 }, motorised: false, idealised: false });
const jBob = joint({ id: 'bob-weld', source: 'machine', kind: 'weld', bodyA: pend, bodyB: bob, anchorA: { x: 0.27, y: 0 }, anchorB: { x: 0, y: 0 }, motorised: false, idealised: false });
const DOOR_P = { x: 5.6, y: 1.3 };
const jDoor = joint({ id: 'door-hinge', source: 'world', kind: 'revolute', bodyA: -1, bodyB: door, anchorA: DOOR_P, anchorB: { x: 0, y: 0.4 }, motorised: false, idealised: false });

export const FIXTURE_SCENE: SceneDescription = {
  challengeId: 'viz-demo',
  genomeId: 'fixture',
  bodies: bodies.map((b, i) => ({ ...b, index: i })),
  joints: joints.map((j, i) => ({ ...j, index: i })),
  gears: [{ jointA: jGA, jointB: jGB, ratio: -2 }],
  regions: [
    { id: 'start', label: 'start', role: 'start', shape: { type: 'box', width: 1.8, height: 1.4 }, pose: { x: -1.2, y: 0.7, angle: 0 } },
    { id: 'cp1', label: 'checkpoint', role: 'checkpoint', shape: { type: 'circle', radius: 0.45 }, pose: { x: 2.0, y: 0.6, angle: 0 } },
    { id: 'pit', label: 'pit', role: 'forbidden', shape: { type: 'box', width: 1.0, height: 0.5 }, pose: { x: 3.6, y: -0.1, angle: 0 } },
    { id: 'goal', label: 'goal', role: 'target', shape: { type: 'box', width: 1.2, height: 1.2 }, pose: { x: 7.2, y: 0.9, angle: 0 } },
    { id: 'probe', label: 'cargo zone', role: 'info', shape: { type: 'circle', radius: 0.3 }, pose: { x: 0, y: 0, angle: 0 }, attachedTo: 'cargo' },
  ],
  mounts: [MOUNT],
  bounds: { min: { x: -6, y: -2 }, max: { x: 14, y: 6 } },
  dt: 1 / 60,
};

const HF_X = 8;
function hillY(x: number): number {
  const u = (x - HF_X) / 0.15, i = Math.max(0, Math.min(hf.length - 2, Math.floor(u))), f = Math.min(1, Math.max(0, u - i));
  return hf[i] + (hf[i + 1] - hf[i]) * f;
}
const STEP = { x: -3.8, y: 0.15 };
const POST = { x: 6.4, y: 0.12 };

// ── kinematics ────────────────────────────────────────────
function place(T: Float32Array, i: number, x: number, y: number, a: number) { T[i * 3] = x; T[i * 3 + 1] = y; T[i * 3 + 2] = a; }
function w(T: Float32Array, i: number, lx: number, ly: number): [number, number] {
  const x = T[i * 3], y = T[i * 3 + 1], a = T[i * 3 + 2];
  return [x + Math.cos(a) * lx - Math.sin(a) * ly, y + Math.sin(a) * lx + Math.cos(a) * ly];
}
/** Place body so its local anchor (ax,ay) lands on world point p with angle a. */
function attach(T: Float32Array, i: number, p: [number, number], ax: number, ay: number, a: number) {
  place(T, i, p[0] - (Math.cos(a) * ax - Math.sin(a) * ay), p[1] - (Math.sin(a) * ax + Math.cos(a) * ay), a);
}

export const LOOP_SECONDS = 16;

export function poseAt(t: number, T: Float32Array): void {
  const tt = t % LOOP_SECONDS;
  const cx = -1.2 + 0.25 * tt; // drives right
  const bob = 0.008 * Math.sin(tt * 9);
  const tilt = 0.02 * Math.sin(tt * 2.3);
  place(T, chassis, cx, WR + 0.12 + bob, tilt);
  const wa = -(cx + 1.2) / WR;
  attach(T, wheelL, w(T, chassis, anchorsCh.wl.x, anchorsCh.wl.y), 0, 0, wa);
  attach(T, wheelR, w(T, chassis, anchorsCh.wr.x, anchorsCh.wr.y), 0, 0, wa);
  const ga = tt * 1.6;
  attach(T, gearA, w(T, chassis, anchorsCh.ga.x, anchorsCh.ga.y), 0, 0, tilt + ga);
  attach(T, gearB, w(T, chassis, gb.x, gb.y), 0, 0, tilt + Math.PI / 10 - 2 * ga);
  const sh = tilt + 0.9 + 0.35 * Math.sin(tt * 1.3);
  attach(T, arm, w(T, chassis, anchorsCh.armP.x, anchorsCh.armP.y), -0.32, 0, sh);
  const el = sh - 1.9 + 0.5 * Math.sin(tt * 1.3 + 1.2);
  attach(T, link, w(T, arm, 0.32, 0), -0.225, 0, el);
  const ca = tt * 2.4;
  attach(T, cam, w(T, chassis, anchorsCh.cam.x, anchorsCh.cam.y), 0, 0, tilt + ca);
  // follower rides on the cam's top: max of base circle and lobe
  const lobeTop = 0.055 * Math.sin(ca) + 0.045;
  const top = Math.max(0.07, lobeTop);
  const camC = w(T, chassis, anchorsCh.cam.x, anchorsCh.cam.y);
  void camC;
  attach(T, follower, w(T, chassis, -0.42, 0.12 + top), 0, 0, tilt);
  const le = w(T, link, 0.225, 0);
  const stretch = 0.3 + 0.06 * Math.sin(tt * 4.1);
  const sway = 0.12 * Math.sin(tt * 1.7);
  place(T, weight, le[0] + sway * 0.3, le[1] - stretch - 0.05, sway * 0.4);
  attach(T, bumper, w(T, chassis, 0.66, 0), 0, 0, tilt);
  // pendulum on ground mount
  const pa = -Math.PI / 2 + 0.7 * Math.sin(tt * 2.1);
  attach(T, pend, [MOUNT.x, MOUNT.y], -0.27, 0, pa);
  attach(T, bob, w(T, pend, 0.27, 0), 0, 0, pa);
  // objects
  const front = cx + CH.w / 2 + 0.08 + 0.15;
  const cargoX = Math.max(1.4, front + 0.15);
  const inPit = cargoX > 3.25;
  place(T, cargo, cargoX, inPit ? -0.2 : 0.15, inPit ? 0.08 : 0);
  const bx = 9.6 + 1.4 * Math.sin(tt * 0.5);
  place(T, ball, bx, hillY(bx) + 0.12, -(bx - 9.6) / 0.12);
  place(T, rock, -4.8, 0.12, 0.1);
  place(T, platform, 6.6, 0.55 + 0.25 * Math.sin(tt * 0.9), 0);
  attach(T, door, [DOOR_P.x, DOOR_P.y], 0, 0.4, 0.5 * Math.sin(tt * 0.8));
  place(T, multi, -3.3, 0.38, 0.2 * Math.sin(tt));
  // terrain bodies
  place(T, 0, 0, 0, 0);
  place(T, 1, HF_X, 0, 0);
  place(T, 2, STEP.x, STEP.y, 0);
  place(T, 3, POST.x, POST.y, 0);
}

const scratchA = new Float32Array(bodies.length * 3);
const scratchB = new Float32Array(bodies.length * 3);
let energyUsed = 0;
let lastT = 0;

/** Fill `frame` with the scripted state at time t (allocation-free). */
export function fixtureFrame(t: number, frame: Frame): void {
  const dt = 1 / 120;
  poseAt(t, frame.transforms);
  poseAt(t - dt, scratchA);
  poseAt(t + dt, scratchB);
  const V = frame.velocities;
  let ke = 0, pe = 0;
  for (let i = 0; i < bodies.length; i++) {
    let da = scratchB[i * 3 + 2] - scratchA[i * 3 + 2];
    if (Math.abs(da) > 2) da = 0;
    V[i * 3] = (scratchB[i * 3] - scratchA[i * 3]) / (2 * dt);
    V[i * 3 + 1] = (scratchB[i * 3 + 1] - scratchA[i * 3 + 1]) / (2 * dt);
    V[i * 3 + 2] = da / (2 * dt);
    if (Math.abs(V[i * 3]) > 50) { V[i * 3] = 0; V[i * 3 + 1] = 0; V[i * 3 + 2] = 0; } // loop wrap
    const m = bodies[i].mass;
    ke += 0.5 * m * (V[i * 3] ** 2 + V[i * 3 + 1] ** 2);
    pe += m * 9.81 * frame.transforms[i * 3 + 1];
  }
  const tt = t % LOOP_SECONDS;
  const J = frame.jointState;
  const nj = joints.length;
  for (let k = 0; k < nj; k++) {
    const base = 20 + 15 * k;
    J[k * 4] = base * (1 + 0.6 * Math.sin(tt * (1 + k * 0.37) + k));
    J[k * 4 + 1] = 0; J[k * 4 + 2] = 0; J[k * 4 + 3] = 0;
  }
  J[jWL * 4] = J[jWR * 4] = 90 + 30 * Math.sin(tt * 9);
  J[jWL * 4 + 2] = 30 + 25 * Math.sin(tt * 0.9); J[jWR * 4 + 2] = 28 + 25 * Math.sin(tt * 0.9 + 0.4);
  J[jGA * 4 + 2] = 4 + 3 * Math.sin(tt * 3);
  J[jArm * 4 + 2] = Math.abs(18 * Math.cos(tt * 1.3));
  J[jCam * 4 + 2] = tt % 4 < 2 ? 0.2 : 6;
  // the tether snaps late in each loop
  J[jRope * 4 + 3] = tt > 11 ? 1 : 0;
  J[jPend * 4] = 30; J[jBob * 4] = 20; J[jDoor * 4] = 8;
  void jLink; void jFol; void jSpring; void jRod; void jWeld;
  const power = J[jWL * 4 + 2] + J[jWR * 4 + 2] + J[jGA * 4 + 2] + J[jArm * 4 + 2] + J[jCam * 4 + 2];
  if (t < lastT) energyUsed = 0;
  energyUsed += power * Math.max(0, t - lastT);
  lastT = t;
  const stretch = 0.06 * Math.sin(tt * 4.1);
  frame.energy[0] = ke; frame.energy[1] = pe; frame.energy[2] = 0.5 * 800 * stretch * stretch;
  frame.energy[3] = energyUsed; frame.energy[4] = power;
  // contacts: both wheels on the ground, cargo, ball
  const C = frame.contacts;
  const T = frame.transforms;
  let n = 0;
  const put = (x: number, y: number, nx: number, ny: number, f: number) => { if (n + 5 <= C.length) { C[n] = x; C[n + 1] = y; C[n + 2] = nx; C[n + 3] = ny; C[n + 4] = f; n += 5; } };
  put(T[wheelL * 3], 0, 0, 1, 95 + 20 * Math.sin(tt * 9));
  put(T[wheelR * 3], 0, 0, 1, 105 - 20 * Math.sin(tt * 9));
  if (T[cargo * 3] > 1.41) put(T[cargo * 3] - 0.15, T[cargo * 3 + 1], 1, 0, 30 + 10 * Math.sin(tt * 5));
  put(T[cargo * 3], T[cargo * 3 + 1] - 0.15, 0, 1, 29);
  put(T[ball * 3], T[ball * 3 + 1] - 0.12, 0, 1, 6);
  frame.time = t;
  // contacts array is pre-sized; zero the tail so consumers see the true count via NaN-free zeros
  for (let k = n; k < C.length; k++) C[k] = 0;
}

export function createFixtureFrame(): Frame {
  const f = createFrame(FIXTURE_SCENE);
  f.contacts = new Float32Array(5 * 5);
  return f;
}

/** Record the fixture into a Replay (for MiniViewport / replay scrubbing). */
export function fixtureReplay(seconds = LOOP_SECONDS, fps = 30): Replay {
  const n = Math.round(seconds * fps);
  const nb = FIXTURE_SCENE.bodies.length, nj = FIXTURE_SCENE.joints.length;
  const f = createFixtureFrame();
  const transforms = new Float32Array(n * nb * 3), energy = new Float32Array(n * 5), js = new Float32Array(n * nj * 4);
  for (let i = 0; i < n; i++) {
    fixtureFrame(i / fps, f);
    transforms.set(f.transforms, i * nb * 3); energy.set(f.energy, i * 5); js.set(f.jointState, i * nj * 4);
  }
  return { replayFormatVersion: 1, scene: FIXTURE_SCENE, frameDt: 1 / fps, frameCount: n, transforms, energy, jointState: js, seed: 1, variationIndex: 0 };
}

// ── random demo genomes → replays for the preview grid ───────────
export function demoGenome(seed: number): Genome {
  const rng = new Rng(seed);
  const parts: Genome['parts'] = [];
  const jointsG: Genome['joints'] = [];
  const w = rng.range(0.6, 1.4), h = rng.range(0.12, 0.3);
  parts.push({ id: 'body', kind: rng.bool(0.7) ? 'plate' : 'beam', x: 0, y: 0, angle: 0, density: 50, friction: 0.8, restitution: 0.1, layer: 1, width: w, height: h, length: w, thickness: h } as Genome['parts'][number]);
  const nLimbs = rng.int(2, 4);
  for (let k = 0; k < nLimbs; k++) {
    const ax = (k / (nLimbs - 1) - 0.5) * w * 0.9;
    const kind = rng.pick(['wheel', 'wheel', 'gear', 'beam', 'cam', 'weight'] as const);
    const id = `p${k}`;
    const layer = rng.int(0, 3);
    if (kind === 'beam') {
      const L = rng.range(0.3, 0.7);
      parts.push({ id, kind, x: ax, y: -h / 2 - L / 2, angle: -Math.PI / 2, density: 40, friction: 1, restitution: 0, layer, length: L, thickness: 0.05 });
      jointsG.push({ id: `j${k}`, kind: 'revolute', a: { part: 'body' }, b: { part: id }, anchorA: { x: ax, y: -h / 2 }, anchorB: { x: -L / 2, y: 0 }, motor: { mode: 'velocity', maxTorque: 50, maxSpeed: 4, controller: 'c' } });
    } else {
      const r = rng.range(0.12, 0.28);
      const base = { id, x: ax, y: -h / 2, angle: 0, density: 40, friction: 1, restitution: 0, layer };
      if (kind === 'wheel') parts.push({ ...base, kind, radius: r });
      else if (kind === 'gear') parts.push({ ...base, kind, radius: r, teeth: rng.int(10, 28) });
      else if (kind === 'cam') parts.push({ ...base, kind, baseRadius: r * 0.7, lobeRadius: r * 0.4, eccentricity: r * 0.5 });
      else parts.push({ ...base, kind: 'weight', radius: r * 0.6 });
      jointsG.push({ id: `j${k}`, kind: 'revolute', a: { part: 'body' }, b: { part: id }, anchorA: { x: ax, y: -h / 2 }, anchorB: { x: 0, y: 0 }, motor: rng.bool(0.6) ? { mode: 'velocity', maxTorque: 50, maxSpeed: 4, controller: 'c' } : null });
    }
  }
  if (rng.bool(0.6)) {
    parts.push({ id: 'mast', kind: 'polygon', x: rng.range(-w / 3, w / 3), y: h / 2 + 0.12, angle: 0, density: 30, friction: 1, restitution: 0, layer: 2, vertices: [{ x: -0.08, y: -0.1 }, { x: 0.08, y: -0.1 }, { x: 0, y: 0.12 }] });
    jointsG.push({ id: 'jm', kind: 'spring', a: { part: 'body' }, b: { part: 'mast' }, anchorA: { x: 0, y: h / 2 }, anchorB: { x: 0, y: -0.1 }, restLength: 0.05, stiffness: 1000, damping: 10 });
  }
  return { formatVersion: 1, id: `demo-${seed}`, parts, joints: jointsG, gears: [], sensors: [], controllers: [{ id: 'c', kind: 'constant', value: 1 }], lineage: { parents: [], generation: 0, operator: 'random' } };
}

/** A replay of a demo genome rolling/waddling along — script only, joint-consistent for revolute children. */
export function demoReplay(seed: number, seconds = 6, fps = 30): Replay {
  const g = demoGenome(seed);
  const rng = new Rng(seed ^ 0x9e37);
  const lift = 0.35 + rng.range(0, 0.15);
  const { scene, frame } = sceneFromGenome(g, { x: 0, y: lift, angle: 0 });
  // add a ground strip + target so previews have context
  const ground: SceneDescription['bodies'][number] = { index: scene.bodies.length, id: 'ground', source: 'terrain', shapes: [{ type: 'polyline', points: [{ x: -2, y: 0 }, { x: 6, y: 0 }] } as ShapeSpec], layer: 0, dynamic: false, mass: 0 };
  scene.bodies.push(ground);
  scene.regions = [{ id: 'goal', role: 'target', shape: { type: 'box', width: 0.8, height: 1 }, pose: { x: 3.2, y: 0.5, angle: 0 } }];
  const nb = scene.bodies.length;
  const n = Math.round(seconds * fps);
  const T = new Float32Array(n * nb * 3);
  const E = new Float32Array(n * 5);
  const speed = rng.range(0.2, 0.6), wob = rng.range(0, 0.15), freq = rng.range(1, 4);
  const base = frame.transforms;
  for (let i = 0; i < n; i++) {
    const t = i / fps;
    const dx = speed * t, dy = 0.03 * Math.sin(t * freq * 2), da = wob * Math.sin(t * freq);
    const o = i * nb * 3;
    const bx = base[0] + dx, by = base[1] + dy;
    for (let b = 0; b < nb - 1; b++) {
      // rigid motion about the body part + spin for children
      const rx = base[b * 3] - base[0], ry = base[b * 3 + 1] - base[1];
      T[o + b * 3] = bx + Math.cos(da) * rx - Math.sin(da) * ry;
      T[o + b * 3 + 1] = by + Math.sin(da) * rx + Math.cos(da) * ry;
      T[o + b * 3 + 2] = base[b * 3 + 2] + da + (b > 0 ? -dx / 0.2 : 0);
    }
    E[i * 5 + 4] = 10 + 5 * Math.sin(t);
  }
  // keep beams pinned at their joint anchor while spinning
  scene.joints.forEach((j) => {
    if (j.bodyA !== 0 || j.bodyB < 0) return;
    for (let i = 0; i < n; i++) {
      const o = i * nb * 3;
      const ax = T[o], ay = T[o + 1], aa = T[o + 2];
      const px = ax + Math.cos(aa) * j.anchorA.x - Math.sin(aa) * j.anchorA.y;
      const py = ay + Math.sin(aa) * j.anchorA.x + Math.cos(aa) * j.anchorA.y;
      const bb = j.bodyB, ba = j.kind === 'spring' ? aa + base[bb * 3 + 2] : T[o + bb * 3 + 2];
      if (j.kind === 'spring') T[o + bb * 3 + 2] = ba;
      T[o + bb * 3] = px - (Math.cos(ba) * j.anchorB.x - Math.sin(ba) * j.anchorB.y);
      T[o + bb * 3 + 1] = py - (Math.sin(ba) * j.anchorB.x + Math.cos(ba) * j.anchorB.y);
    }
  });
  return { replayFormatVersion: 1, scene, frameDt: 1 / fps, frameCount: n, transforms: T, energy: E, seed, variationIndex: 0 };
}

export { sampleReplay };
