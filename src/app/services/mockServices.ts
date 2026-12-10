/**
 * DEV-ONLY fake implementation of LabServices. Synthesises plausible challenges,
 * genomes, generation reports, replays and live frames so the UI can be built
 * and screenshotted before the real engine exists. Selected only by
 * `import.meta.env.DEV && ?mock` (see resolve.ts) — never shipped.
 *
 * Nothing here is physics: motion is a kinematic cartoon.
 */
import {
  CHALLENGE_CATEGORIES, DEFAULT_EVOLUTION_CONFIG, DISQUALIFIED_FITNESS, Rng,
  type AlgorithmId, type ChallengeCategory, type ChallengeSpec, type EngineState, type EvalResult,
  type Frame, type GenerationReport, type GenerationStats, type Genome, type Individual,
  type IntegrityFlag, type JointGene, type LineageRecord, type PartGene, type PartKind, type Replay,
  type SceneBody, type SceneDescription, type SceneJoint, type ShapeSpec,
} from '@/core';
import type {
  ComparisonProgress, ComparisonRun, ExperimentEvent, ExperimentSetup, LabServices, LiveSession,
  PerfMode, RunStatus, Throughput,
} from './LabServices';

// ───────────────────────────── challenges ─────────────────────────────

const CAT_THEMES: Record<ChallengeCategory, string[]> = {
  locomotion: ['Flat sprint', 'Hill climb', 'Stair walker', 'Gap jumper', 'Sand crawler', 'Ice skater', 'Rubble crossing', 'Long haul', 'Uphill hauler', 'Tightrope', 'Ramp launcher'],
  handling: ['Crate pusher', 'Ball lifter', 'Fragile courier', 'Sorting gate', 'Bin tipper', 'Pallet mover', 'Egg carrier', 'Barrel roller', 'Stack builder', 'Shelf loader', 'Scoop and drop'],
  transmission: ['Speed reducer', 'Torque multiplier', 'Reversing drive', 'Offset shaft', 'Intermittent motion', 'Rack and pinion', 'Quick return', 'Ratchet feed', 'Differential', 'Belt substitute', 'Cam follower'],
  civil: ['Short span', 'Cantilever', 'Drawbridge', 'Load tower', 'Arch bridge', 'Truss span', 'Retaining wall', 'Crane boom', 'Swing bridge', 'Suspension span', 'Shock-proof deck'],
  energy: ['Pendulum pump', 'Flywheel store', 'Spring launcher', 'Water-wheel', 'Regenerative brake', 'Counterweight lift', 'Wind harvester', 'Catapult', 'Trebuchet', 'Bounce harvester', 'Escapement'],
  dexterity: ['Peg in hole', 'Ball balancer', 'Coin flipper', 'Tower stacker', 'Stick catcher', 'Gripper', 'Rotate a key', 'Pour a cup', 'Turn a page', 'Thread a gap', 'Spin a top'],
  robotics: ['Self-righting', 'Obstacle avoider', 'Line follower', 'Wall climber', 'Hopper', 'Balancing biped', 'Crawler arm', 'Recovery after damage', 'Ledge detector', 'Tumbler', 'Snake gait'],
  automation: ['Conveyor feeder', 'Pick and place', 'Indexing table', 'Stamping press', 'Gate sequencer', 'Bottle capper', 'Sorting by size', 'Ejector', 'Timed release', 'Escapement feeder', 'Clock driver'],
  precision: ['Target lander', 'Stop on the line', 'Exact lift', 'Steady hold', 'Tremor damper', 'Slow descent', 'Plumb pointer', 'Level platform', 'Fine positioner', 'Isolation mount', 'Zero overshoot'],
  experimental: ['Low gravity hop', 'Sideways gravity', 'Windstorm walker', 'Shaking floor', 'Moving target', 'Gravity flip', 'Heavy air', 'Bouncy world', 'Tiny world', 'Giant world', 'Chaos box'],
};

function makeChallenge(cat: ChallengeCategory, idx: number, title: string): ChallengeSpec {
  const rng = new Rng(1000 + idx * 31 + cat.length);
  const difficulty = 1 + ((idx * 7 + cat.length) % 5);
  const width = 16 + rng.int(0, 16);
  const terrain: ChallengeSpec['terrain'] = [
    { id: 'ground', shape: { type: 'box', width: width + 8, height: 1 }, pose: { x: width / 2 - 2, y: -0.5, angle: 0 }, material: 'ground', label: 'ground' },
  ];
  const objects: ChallengeSpec['objects'] = [];
  const regions: ChallengeSpec['regions'] = [
    { id: 'start', role: 'start', shape: { type: 'box', width: 3, height: 3 }, pose: { x: 1.5, y: 1.5, angle: 0 }, label: 'start' },
    { id: 'goal', role: 'target', shape: { type: 'box', width: 3, height: 3 }, pose: { x: width - 2, y: 1.5, angle: 0 }, label: 'goal' },
  ];
  if (cat === 'locomotion' || cat === 'robotics' || cat === 'experimental') {
    const n = rng.int(2, 6);
    const pts = Array.from({ length: n * 4 }, (_, i) => ({ x: 4 + i * ((width - 6) / (n * 4)), y: Math.max(0, Math.sin(i * 0.9 + idx) * 0.6 + rng.range(0, difficulty * 0.18)) }));
    terrain.push({ id: 'bumps', shape: { type: 'polyline', points: pts }, material: 'ground', label: 'rough terrain' });
  }
  if (cat === 'handling' || cat === 'automation' || cat === 'dexterity') {
    for (let i = 0; i < 1 + (idx % 3); i++) {
      objects.push({ id: `cargo${i}`, body: 'dynamic', shapes: [i % 2 ? { type: 'circle', radius: 0.35 } : { type: 'box', width: 0.7, height: 0.7 }], pose: { x: 4 + i * 1.2, y: 0.4, angle: 0 }, material: 'wood', tags: ['cargo'], label: `cargo ${i + 1}` });
    }
    terrain.push({ id: 'shelf', shape: { type: 'box', width: 3, height: 0.25 }, pose: { x: width - 2, y: 1.6 + rng.range(0, 1.2), angle: 0 }, material: 'ground', label: 'shelf' });
  }
  if (cat === 'civil') {
    terrain.length = 0;
    terrain.push({ id: 'bankL', shape: { type: 'box', width: 6, height: 3 }, pose: { x: 1, y: -1.5, angle: 0 }, material: 'ground' });
    terrain.push({ id: 'bankR', shape: { type: 'box', width: 6, height: 3 }, pose: { x: width - 1, y: -1.5, angle: 0 }, material: 'ground' });
    objects.push({ id: 'load', body: 'dynamic', shapes: [{ type: 'box', width: 1, height: 0.6 }], pose: { x: width / 2, y: 2, angle: 0 }, material: 'steel', mass: 200, tags: ['load'], label: 'test load' });
    regions.push({ id: 'gap', role: 'forbidden', shape: { type: 'box', width: width - 12, height: 3 }, pose: { x: width / 2, y: -1.5, angle: 0 }, label: 'gap' });
  }
  if (cat === 'transmission' || cat === 'energy' || cat === 'precision') {
    objects.push({ id: 'flywheel', body: 'dynamic', shapes: [{ type: 'circle', radius: 0.8 }], pose: { x: width - 4, y: 2, angle: 0 }, material: 'steel', label: 'output wheel' });
    objects.push({ id: 'post', body: 'static', shapes: [{ type: 'box', width: 0.3, height: 2 }], pose: { x: width - 4, y: 1, angle: 0 }, material: 'steel' });
  }
  return {
    formatVersion: 1, id: `${cat}-${String(idx + 1).padStart(2, '0')}-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    title, summary: `${title}: evolve a mechanism that ${summaryVerb(cat)}.`,
    description: `A ${cat} challenge. ${title}. Scored on progress, energy and robustness. Mock data for UI development.`,
    category: cat, tags: [cat, difficulty >= 4 ? 'hard' : 'starter', idx % 2 ? 'motors' : 'passive'], difficulty,
    visual: { description: title, camera: { center: { x: width / 2, y: 2 }, width: width + 4 } },
    world: { bounds: { min: { x: -4, y: -4 }, max: { x: width + 4, y: 12 } }, gravity: { x: cat === 'experimental' && idx % 3 === 1 ? -3 : 0, y: cat === 'experimental' && idx % 3 === 0 ? -1.6 : -9.81 } },
    materials: { ground: { friction: 0.8, restitution: 0.1, density: 1000 }, wood: { friction: 0.6, restitution: 0.2, density: 400 }, steel: { friction: 0.5, restitution: 0.1, density: 7800 } },
    terrain, objects, joints: [], regions,
    mounts: cat === 'civil' || cat === 'transmission' ? [{ id: 'm0', on: 'ground', position: { x: 2, y: 0.2 } }, { id: 'm1', on: 'ground', position: { x: width - 2, y: 0.2 } }] : [],
    build: {
      spawn: { x: 1.5, y: 0.8, angle: 0 }, envelope: { min: { x: -0.5, y: 0 }, max: { x: 3.5, y: 3 } },
      allowedParts: ['beam', 'plate', 'wheel', 'gear', 'cam', 'weight', 'polygon'], allowedJoints: ['revolute', 'prismatic', 'weld', 'spring', 'distance'],
      allowedControllers: ['constant', 'oscillator', 'neuron', 'threshold', 'sequence'], allowMotors: true, allowSensors: true, allowGears: true,
      limits: { maxParts: 12, maxJoints: 16, maxMass: 60, maxMotors: 4, maxMotorTorque: 80, maxMotorSpeed: 12, energyBudget: 600 },
    },
    simulation: { duration: 12 + (idx % 3) * 4, timestep: 1 / 120, settleTime: 0.5 },
    events: [], variations: { count: 4, params: [] }, metrics: { dist: { label: 'Distance', unit: 'm', expr: 0 } },
    objectives: [
      { id: 'progress', label: cat === 'civil' ? 'Load carried' : 'Progress to goal', expr: 0, goal: 'maximize', weight: 1, unit: 'm', normalize: { worst: 0, best: width - 4 } },
      { id: 'energy', label: 'Energy used', expr: 0, goal: 'minimize', weight: 0.3, unit: 'J', normalize: { worst: 600, best: 0 } },
      { id: 'stability', label: 'Stays upright', expr: 0, goal: 'maximize', weight: 0.2, normalize: { worst: 0, best: 1 } },
    ],
    success: true,
    penalties: [{ id: 'envelope', label: 'Left the allowed area', expr: 0, weight: 0.5 }, { id: 'mass', label: 'Over mass budget', expr: 0, weight: 0.2 }],
    disqualify: [{ id: 'forbidden', label: 'Entered the forbidden zone', when: false }],
  };
}
function summaryVerb(cat: ChallengeCategory): string {
  return ({ locomotion: 'travels as far as possible', handling: 'moves the cargo to the target', transmission: 'drives the output at the required ratio', civil: 'spans the gap and carries the load', energy: 'stores and releases energy efficiently', dexterity: 'manipulates a small object precisely', robotics: 'senses and reacts to its surroundings', automation: 'repeats a task on a schedule', precision: 'stops exactly at the target', experimental: 'copes with unusual physics' } as const)[cat];
}

export function mockChallenges(): ChallengeSpec[] {
  const out: ChallengeSpec[] = [];
  for (const cat of CHALLENGE_CATEGORIES) CAT_THEMES[cat].forEach((t, i) => out.push(makeChallenge(cat, i, t)));
  return out;
}

// ───────────────────────────── genomes ─────────────────────────────

function randomGenome(rng: Rng, id: string, generation: number, parents: string[] = [], operator = 'random'): Genome {
  const nParts = rng.int(3, 7);
  const parts: PartGene[] = [];
  const base = { density: 300, friction: 0.7, restitution: 0.1, layer: 0 };
  parts.push({ ...base, id: 'p0', kind: 'plate', x: 1.5, y: 1.2, angle: 0, width: rng.range(1.2, 2.2), height: rng.range(0.25, 0.5) });
  const kinds: PartKind[] = ['wheel', 'beam', 'beam', 'wheel', 'cam', 'weight', 'gear', 'polygon'];
  for (let i = 1; i < nParts; i++) {
    const kind = kinds[rng.int(0, kinds.length - 1)];
    const x = rng.range(0.4, 2.6), y = rng.range(0.3, 1.8), angle = rng.range(-1.2, 1.2), layer = rng.int(0, 2);
    const b = { ...base, id: `p${i}`, x, y, angle, layer };
    switch (kind) {
      case 'wheel': parts.push({ ...b, kind, x: i % 2 ? 0.6 : 2.4, y: 0.45, radius: rng.range(0.3, 0.55) }); break;
      case 'beam': parts.push({ ...b, kind, length: rng.range(0.8, 1.8), thickness: 0.1 }); break;
      case 'cam': parts.push({ ...b, kind, baseRadius: 0.25, lobeRadius: 0.14, eccentricity: 0.18 }); break;
      case 'weight': parts.push({ ...b, kind, radius: 0.18, density: 3000 }); break;
      case 'gear': parts.push({ ...b, kind, radius: 0.3, teeth: 16 }); break;
      default: parts.push({ ...b, kind: 'polygon', vertices: [{ x: -0.3, y: -0.2 }, { x: 0.35, y: -0.2 }, { x: 0.05, y: 0.35 }] });
    }
  }
  const joints: JointGene[] = [];
  for (let i = 1; i < parts.length; i++) {
    const p = parts[i];
    const motor = rng.bool(0.5) ? { mode: 'velocity' as const, maxTorque: rng.range(10, 80), maxSpeed: rng.range(2, 12), controller: 'c0' } : null;
    if (p.kind === 'beam' && rng.bool(0.3)) {
      joints.push({ id: `j${i}`, kind: 'spring', a: { part: 'p0' }, b: { part: p.id }, anchorA: { x: 0, y: 0 }, anchorB: { x: 0, y: 0 }, restLength: 0.8, stiffness: 800, damping: 20 });
    } else if (p.kind === 'weight' && rng.bool(0.5)) {
      joints.push({ id: `j${i}`, kind: 'weld', a: { part: 'p0' }, b: { part: p.id }, anchorA: { x: p.x - 1.5, y: p.y - 1.2 }, anchorB: { x: 0, y: 0 } });
    } else {
      joints.push({ id: `j${i}`, kind: 'revolute', a: { part: 'p0' }, b: { part: p.id }, anchorA: { x: p.x - 1.5, y: p.y - 1.2 }, anchorB: { x: 0, y: 0 }, motor });
    }
  }
  return {
    formatVersion: 1, id, parts, joints, gears: [],
    sensors: [{ id: 's0', kind: 'tilt', part: 'p0' }, { id: 's1', kind: 'contact', part: parts[1]?.id ?? 'p0' }],
    controllers: [{ id: 'c0', kind: 'oscillator', waveform: 'sine', amplitude: rng.range(0.4, 1), frequency: rng.range(0.3, 2), phase: rng.range(0, 6), offset: rng.range(-0.3, 0.6) }],
    lineage: { parents, generation, operator },
  };
}

function mutateGenome(rng: Rng, g: Genome, id: string, generation: number, parents: string[], operator: string): Genome {
  const c: Genome = JSON.parse(JSON.stringify(g));
  c.id = id;
  c.lineage = { parents, generation, operator };
  for (const p of c.parts) {
    if (p.id === 'p0') continue;
    p.x += rng.gauss(0, 0.08); p.y = Math.max(0.2, p.y + rng.gauss(0, 0.06)); p.angle += rng.gauss(0, 0.1);
  }
  if (operator === 'mutate:addPart' && c.parts.length < 10) {
    const extra = randomGenome(rng, 'tmp', generation).parts[1];
    const pid = `p${c.parts.length}`;
    c.parts.push({ ...extra, id: pid });
    c.joints.push({ id: `j${c.parts.length}`, kind: 'revolute', a: { part: 'p0' }, b: { part: pid }, anchorA: { x: extra.x - 1.5, y: extra.y - 1.2 }, anchorB: { x: 0, y: 0 } });
  }
  return c;
}

// ───────────────────────────── scenes & replays ─────────────────────────────

function partShapes(p: PartGene): ShapeSpec[] {
  switch (p.kind) {
    case 'beam': return [{ type: 'box', width: p.length, height: p.thickness }];
    case 'plate': return [{ type: 'box', width: p.width, height: p.height }];
    case 'wheel': case 'weight': case 'gear': return [{ type: 'circle', radius: p.radius }];
    case 'cam': return [{ type: 'circle', radius: p.baseRadius }, { type: 'circle', radius: p.lobeRadius, offset: { x: p.eccentricity, y: 0 } }];
    case 'polygon': return [{ type: 'polygon', vertices: p.vertices }];
  }
}

export function mockScene(spec: ChallengeSpec, g: Genome): SceneDescription {
  const bodies: SceneBody[] = [];
  for (const t of spec.terrain) bodies.push({ index: bodies.length, id: t.id, source: 'terrain', shapes: [t.shape], layer: 0, dynamic: false, mass: 0, label: t.label, material: t.material });
  for (const o of spec.objects) bodies.push({ index: bodies.length, id: o.id, source: 'object', shapes: o.shapes, layer: 0, dynamic: o.body === 'dynamic', mass: o.mass ?? 10, label: o.label, material: o.material });
  const partIndex = new Map<string, number>();
  for (const p of g.parts) {
    partIndex.set(p.id, bodies.length);
    bodies.push({ index: bodies.length, id: p.id, source: 'machine', partKind: p.kind, shapes: partShapes(p), layer: p.layer, dynamic: true, mass: 5, label: `${p.kind} ${p.id}` });
  }
  const joints: SceneJoint[] = g.joints.map((j, i) => ({
    index: i, id: j.id, source: 'machine', kind: j.kind,
    bodyA: 'part' in j.a ? partIndex.get(j.a.part) ?? -1 : -1, bodyB: 'part' in j.b ? partIndex.get(j.b.part) ?? -1 : -1,
    anchorA: j.anchorA, anchorB: j.anchorB, motorised: j.kind === 'revolute' && !!j.motor, idealised: j.kind === 'spring' || j.kind === 'distance',
  }));
  return { challengeId: spec.id, genomeId: g.id, bodies, joints, gears: [], regions: spec.regions, mounts: spec.mounts.map((m) => ({ id: m.id, x: m.position.x, y: m.position.y })), bounds: spec.world.bounds, dt: spec.simulation.timestep };
}

interface Kin { transforms: Float32Array; velocities: Float32Array; energy: Float32Array; jointState: Float32Array; contacts: Float32Array; signals: Float32Array }

/** Kinematic cartoon of the machine at time t. `skill` ∈ [0,1] controls how far it gets. */
function kinematics(spec: ChallengeSpec, g: Genome, scene: SceneDescription, t: number, skill: number): Kin {
  const n = scene.bodies.length;
  const transforms = new Float32Array(n * 3), velocities = new Float32Array(n * 3);
  const T = spec.simulation.duration;
  const dist = (spec.world.bounds.max.x - 8) * skill;
  const u = Math.min(1, t / T);
  const dx = dist * (u - Math.sin(u * Math.PI * 2) / (Math.PI * 2) * 0.3);
  const freq = (g.controllers[0] && g.controllers[0].kind === 'oscillator') ? g.controllers[0].frequency : 1;
  const bob = Math.sin(t * freq * Math.PI * 2) * 0.06;
  const sx = spec.build.spawn.x - 1.5, sy = spec.build.spawn.y - 0.8;
  for (const b of scene.bodies) {
    const o = b.index * 3;
    if (b.source === 'terrain') {
      const tr = spec.terrain.find((x) => x.id === b.id);
      transforms[o] = tr?.pose?.x ?? 0; transforms[o + 1] = tr?.pose?.y ?? 0; transforms[o + 2] = tr?.pose?.angle ?? 0;
    } else if (b.source === 'object') {
      const ob = spec.objects.find((x) => x.id === b.id)!;
      const carried = ob.tags?.includes('cargo') ? Math.max(0, dx - (ob.pose.x - spec.build.spawn.x - 1)) * 0.8 : 0;
      transforms[o] = ob.pose.x + carried; transforms[o + 1] = ob.pose.y; transforms[o + 2] = ob.pose.angle + (b.id === 'flywheel' ? t * 3 * skill : 0);
      velocities[o] = carried > 0 ? dist / T : 0;
    } else {
      const p = g.parts.find((x) => x.id === b.id)!;
      const spin = p.kind === 'wheel' || p.kind === 'gear' || p.kind === 'cam' ? -dx / (('radius' in p ? p.radius : 0.25) || 0.25) : 0;
      const swing = p.kind === 'beam' || p.kind === 'polygon' ? Math.sin(t * freq * 6.28 + p.x) * 0.5 : 0;
      transforms[o] = p.x + sx + dx; transforms[o + 1] = p.y + sy + (p.kind === 'wheel' ? 0 : bob); transforms[o + 2] = p.angle + spin + swing;
      velocities[o] = dist / T * (1 + Math.cos(u * Math.PI * 2) * 0.3); velocities[o + 1] = Math.cos(t * freq * 6.28) * 0.3; velocities[o + 2] = spin ? -velocities[o] / 0.4 : Math.cos(t * freq * 6.28) * 2;
    }
  }
  const jointState = new Float32Array(scene.joints.length * 4);
  scene.joints.forEach((j, i) => {
    jointState[i * 4] = 40 + Math.abs(Math.sin(t * 2 + i)) * 160;
    jointState[i * 4 + 1] = j.motorised ? Math.sin(t * freq * 6.28 + i) * 30 : 0;
    jointState[i * 4 + 2] = j.motorised ? Math.abs(Math.sin(t * freq * 6.28 + i)) * 45 : 0;
  });
  const wheels = scene.bodies.filter((b) => b.partKind === 'wheel');
  const contacts = new Float32Array(Math.min(wheels.length, 8) * 5);
  wheels.slice(0, 8).forEach((b, i) => {
    const r = (b.shapes[0] as { radius: number }).radius ?? 0.4;
    contacts.set([transforms[b.index * 3], transforms[b.index * 3 + 1] - r, 0, 1, 80 + 40 * Math.sin(t * 3 + i)], i * 5);
  });
  const ke = 40 * skill * (1 + Math.sin(t * 2)), used = t * 18 * (0.5 + skill);
  const energy = new Float32Array([ke, 120 + bob * 200, 10 + 5 * Math.sin(t * 4), used, 18 * (0.5 + skill) * (1 + 0.5 * Math.sin(t * freq * 6.28))]);
  const signals = new Float32Array([Math.sin(t * 0.7) * 0.2, wheels.length ? 1 : 0, Math.sin(t * freq * 6.28)]);
  return { transforms, velocities, energy, jointState, contacts, signals };
}

function skillOf(fitness: number): number { return Math.max(0.05, Math.min(1, fitness / 1.4)); }

// ───────────────────────────── evaluation ─────────────────────────────

function fakeEval(spec: ChallengeSpec, g: Genome, fitnessHint: number, rng: Rng): EvalResult {
  let fitness = fitnessHint;
  const flags: IntegrityFlag[] = [];
  let valid = true;
  let disq: { id: string; label: string } | null = null;
  const roll = rng.next();
  if (roll < 0.04) { valid = false; flags.push((['explosion', 'penetration', 'energy-gain', 'joint-violation'] as IntegrityFlag[])[rng.int(0, 3)]); fitness = DISQUALIFIED_FITNESS; }
  else if (roll < 0.06) { disq = spec.disqualify[0] ? { id: spec.disqualify[0].id, label: spec.disqualify[0].label } : null; fitness = DISQUALIFIED_FITNESS; }
  const prog = Math.max(0, Math.min(1, fitnessHint / 1.3 + rng.gauss(0, 0.05)));
  const energyN = Math.max(0, Math.min(1, 0.4 + rng.gauss(0, 0.2) + fitnessHint * 0.15));
  const stab = Math.max(0, Math.min(1, 0.5 + rng.gauss(0, 0.25)));
  const motors = g.joints.filter((j) => (j.kind === 'revolute' || j.kind === 'prismatic') && j.motor).length;
  const energyUsed = (1 - energyN) * 600;
  const mass = g.parts.length * 4.2 + rng.range(0, 6);
  const penalties: Record<string, number> = { envelope: rng.bool(0.2) ? rng.range(0.02, 0.2) : 0, mass: mass > 55 ? 0.1 : 0 };
  const success = valid && !disq && fitness > 1.05;
  const objs = spec.objectives;
  return {
    genomeId: g.id, challengeId: spec.id, valid, integrity: flags, fitness, fitnessWorst: fitness - Math.abs(rng.gauss(0, 0.08)),
    score: {
      fitness, success, disqualified: disq,
      objectives: { [objs[0]?.id ?? 'progress']: prog * 14, [objs[1]?.id ?? 'energy']: energyUsed, [objs[2]?.id ?? 'stability']: stab },
      normalized: { [objs[0]?.id ?? 'progress']: prog, [objs[1]?.id ?? 'energy']: energyN, [objs[2]?.id ?? 'stability']: stab },
      metrics: { dist: prog * 14 }, penalties,
    },
    physical: {
      mass, partCount: g.parts.length, jointCount: g.joints.length, motorCount: motors, complexity: g.parts.length + g.joints.length * 0.5,
      energyUsed, workDone: energyUsed * rng.range(0.3, 0.7), peakPower: rng.range(20, 140), displacement: { x: prog * 14, y: rng.range(-0.2, 0.4) },
      maxSpeed: rng.range(0.5, 3), maxPenetration: rng.range(0, 0.01), peakJointForce: rng.range(100, 900), efficiency: rng.range(0.1, 0.6), brokenJoints: rng.bool(0.05) ? 1 : 0,
    },
    behavior: Array.from({ length: 8 }, (_, i) => Math.max(0, Math.min(1, (i === 0 ? prog : i === 6 ? 1 - energyN : rng.next()) + rng.gauss(0, 0.04)))),
    simSteps: Math.round(spec.simulation.duration / spec.simulation.timestep), simTime: spec.simulation.duration, wallMs: rng.range(30, 90),
  };
}

function makeReplay(spec: ChallengeSpec, g: Genome, skill: number, fps = 30): Replay {
  const scene = mockScene(spec, g);
  const frameDt = 1 / fps;
  const frameCount = Math.ceil(spec.simulation.duration / frameDt) + 1;
  const nb = scene.bodies.length, nj = scene.joints.length;
  const transforms = new Float32Array(frameCount * nb * 3), energy = new Float32Array(frameCount * 5), jointState = new Float32Array(frameCount * nj * 4);
  for (let f = 0; f < frameCount; f++) {
    const k = kinematics(spec, g, scene, f * frameDt, skill);
    transforms.set(k.transforms, f * nb * 3); energy.set(k.energy, f * 5); jointState.set(k.jointState, f * nj * 4);
  }
  return { replayFormatVersion: 1, scene, frameDt, frameCount, transforms, energy, jointState, seed: 1, variationIndex: 0 };
}

// ───────────────────────────── services ─────────────────────────────

export function createMockServices(): LabServices {
  const challenges = mockChallenges();
  const byId = new Map(challenges.map((c) => [c.id, c]));
  const genomes = new Map<string, Genome>();
  const fitnessOf = new Map<string, number>();
  const listeners = new Set<(e: ExperimentEvent) => void>();
  const tpListeners = new Set<(t: Throughput) => void>();
  let status: RunStatus = 'idle';
  let setup: ExperimentSetup | null = null;
  let rng = new Rng(1);
  let gen = 0, evals = 0;
  let population: Individual[] = [];
  let bestEver: Individual | null = null;
  let history: GenerationStats[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  let perfMode: PerfMode = 'balanced';
  let lastGenMs = 0;
  let nextId = 0;

  const emit = (e: ExperimentEvent) => listeners.forEach((l) => l(e));
  const setStatus = (s: RunStatus) => { status = s; emit({ type: 'status', status: s }); };
  const spec = () => byId.get(setup?.challengeId ?? '') ?? challenges[0];
  const rate = (algo: AlgorithmId) => ({ ga: 1, es: 0.85, novelty: 0.7, 'map-elites': 0.8, nsga2: 0.9, random: 0.25 })[algo];

  function speciesOf(g: Genome): number { return (g.parts.length * 3 + g.joints.filter((j) => j.kind !== 'revolute').length) % 7; }

  function generation(): GenerationReport {
    const t0 = performance.now();
    const cfg = setup!.config;
    const n = cfg.populationSize;
    const ceiling = 1.45 * rate(cfg.algorithm);
    const trend = ceiling * (1 - Math.exp(-(gen + 1) / 22)) + (gen > 40 ? 0.1 * Math.sin(gen / 9) : 0);
    const births: LineageRecord[] = [];
    const next: Individual[] = [];
    const prev = population;
    for (let i = 0; i < n; i++) {
      const id = `g${gen}-${(nextId++).toString(36)}`;
      let genome: Genome;
      if (prev.length === 0) genome = randomGenome(rng, id, gen);
      else if (i < cfg.elitism) { genome = { ...prev[i].genome }; }
      else {
        const pa = prev[Math.min(prev.length - 1, Math.floor(Math.abs(rng.gauss(0, prev.length / 3))))];
        const cross = rng.bool(cfg.crossoverRate);
        const pb = cross ? prev[rng.int(0, prev.length - 1)] : null;
        const op = cross ? 'crossover:subgraph' : (['mutate:jitter', 'mutate:addPart', 'mutate:motor', 'mutate:rewire', 'mutate:resize'] as const)[rng.int(0, 4)];
        genome = mutateGenome(rng, pa.genome, id, gen, pb ? [pa.genome.id, pb.genome.id] : [pa.genome.id], op);
      }
      if (i >= cfg.elitism || prev.length === 0) births.push({ id: genome.id, parents: genome.lineage.parents, generation: gen, operator: genome.lineage.operator, fitness: 0 });
      genomes.set(genome.id, genome);
      const f = i < cfg.elitism && prev[i] ? prev[i].result.fitness : trend - Math.abs(rng.gauss(0, 0.35)) + rng.gauss(0, 0.04);
      const result = i < cfg.elitism && prev[i] ? prev[i].result : fakeEval(spec(), genome, f, rng);
      fitnessOf.set(genome.id, result.fitness);
      next.push({ genome, result, score: result.fitness, species: speciesOf(genome), island: cfg.islands > 1 ? i % cfg.islands : 0, rank: undefined });
    }
    for (const b of births) b.fitness = fitnessOf.get(b.id) ?? 0;
    next.sort((a, b) => b.score - a.score);
    population = next;
    evals += n;
    const valid = next.filter((x) => x.result.fitness > DISQUALIFIED_FITNESS / 2);
    const fs = valid.map((x) => x.result.fitness).sort((a, b) => a - b);
    const mean = fs.reduce((s, x) => s + x, 0) / Math.max(1, fs.length);
    const events: string[] = [];
    if (!bestEver || next[0].result.fitness > bestEver.result.fitness) { bestEver = next[0]; events.push('new-best'); }
    if (gen > 0 && gen % 17 === 0) events.push('stagnation-recovery');
    let archive: Individual[] = [];
    if (cfg.algorithm === 'nsga2') {
      const o = spec().objectives;
      archive = next.filter((x) => x.result.valid).map((x) => ({ ...x, rank: 1 }));
      // mark the non-dominated subset on the first two objectives
      for (const a of archive) {
        const dominated = archive.some((b) => b !== a && (b.result.score.normalized[o[0].id] ?? 0) >= (a.result.score.normalized[o[0].id] ?? 0) && (b.result.score.normalized[o[1].id] ?? 0) > (a.result.score.normalized[o[1].id] ?? 0));
        a.rank = dominated ? 1 : 0;
      }
      archive = archive.filter((a) => a.rank === 0);
    } else if (cfg.algorithm === 'map-elites') {
      const prevArchive = lastArchive;
      const cells = new Map<string, Individual>();
      const res = cfg.mapElitesResolution;
      for (const ind of [...prevArchive, ...valid]) {
        const [d0, d1] = cfg.mapElitesDims;
        const key = `${Math.min(res - 1, Math.floor(ind.result.behavior[d0] * res))},${Math.min(res - 1, Math.floor(ind.result.behavior[d1] * res))}`;
        const cur = cells.get(key);
        if (!cur || cur.result.fitness < ind.result.fitness) cells.set(key, ind);
      }
      archive = [...cells.values()];
    }
    lastArchive = archive;
    const species = new Set(next.map((x) => x.species)).size;
    const stats: GenerationStats = {
      generation: gen, evaluations: evals, best: fs[fs.length - 1] ?? 0, mean, median: fs[Math.floor(fs.length / 2)] ?? 0, worst: fs[0] ?? 0,
      std: Math.sqrt(fs.reduce((s, x) => s + (x - mean) ** 2, 0) / Math.max(1, fs.length)), bestEver: bestEver!.result.fitness,
      validFraction: valid.length / n, successFraction: next.filter((x) => x.result.score.success).length / n,
      genotypicDiversity: 0.9 * Math.exp(-gen / 60) + 0.25 + rng.gauss(0, 0.02), behavioralDiversity: 0.6 * Math.exp(-gen / 45) + 0.2 + rng.gauss(0, 0.02),
      speciesCount: species, archiveSize: archive.length, coverage: cfg.algorithm === 'map-elites' ? archive.length / (cfg.mapElitesResolution ** 2) : 0,
      mutationStrength: cfg.mutationStrength * (1 + 0.3 * Math.sin(gen / 6)), stagnation: events.includes('new-best') ? 0 : (history.at(-1)?.stagnation ?? 0) + 1,
      meanParts: next.reduce((s, x) => s + x.genome.parts.length, 0) / n, meanJoints: next.reduce((s, x) => s + x.genome.joints.length, 0) / n,
    };
    history.push(stats);
    lastGenMs = performance.now() - t0 + n * 6;
    gen++;
    return { stats, population: next, best: next[0], events, births, archive };
  }
  let lastArchive: Individual[] = [];

  function loop() {
    if (status !== 'running') return;
    emit({ type: 'report', report: generation() });
    if (setup?.maxGenerations && gen >= setup.maxGenerations) { setStatus('stopped'); return; }
    timer = setTimeout(loop, perfMode === 'battery' ? 900 : perfMode === 'balanced' ? 450 : 220);
  }

  // throughput pump
  setInterval(() => {
    const workers = perfMode === 'battery' ? 1 : perfMode === 'balanced' ? 3 : 8;
    const busy = status === 'running' ? workers : 0;
    const evalsPerSec = busy ? (setup?.config.populationSize ?? 48) / (perfMode === 'battery' ? 0.9 : perfMode === 'balanced' ? 0.45 : 0.22) : 0;
    const t: Throughput = { simStepsPerSec: evalsPerSec * 1800 * (0.95 + Math.random() * 0.1), evalsPerSec, workers, busyWorkers: busy, perfMode, generationMs: lastGenMs };
    tpListeners.forEach((l) => l(t));
  }, 500);

  const services: LabServices = {
    kind: 'mock',
    hardwareConcurrency: 8,
    listChallenges: async () => challenges,
    getChallenge: async (id) => byId.get(id) ?? null,
    experiment: {
      async start(s) {
        if (timer) clearTimeout(timer);
        setup = s; perfMode = s.perfMode; rng = new Rng(s.config.seed); gen = 0; evals = 0; population = []; bestEver = null; history = []; lastArchive = [];
        if (s.resumeFrom) {
          population = s.resumeFrom.population; gen = s.resumeFrom.generation + 1; evals = s.resumeFrom.evaluations; bestEver = s.resumeFrom.bestEver; history = [...s.resumeFrom.history];
        }
        setStatus('starting');
        await new Promise((r) => setTimeout(r, 150));
        setStatus('running');
        loop();
      },
      async pause() { if (timer) clearTimeout(timer); if (status === 'running') setStatus('paused'); },
      async resume() { if (status === 'paused') { setStatus('running'); loop(); } },
      async step() {
        if (!setup || status === 'running') return null;
        const r = generation(); emit({ type: 'report', report: r });
        if (status !== 'paused') setStatus('paused');
        return r;
      },
      async stop() { if (timer) clearTimeout(timer); if (setup) setStatus('stopped'); },
      snapshot(): EngineState | null {
        if (!setup) return null;
        return { engineFormatVersion: 1, config: setup.config, rng: rng.getState(), generation: Math.max(0, gen - 1), evaluations: evals, population, archive: lastArchive, bestEver, history: [...history], internal: null };
      },
      inject() { /* accepted, ignored by the mock */ },
      setPerfMode(m) { perfMode = m; },
      status: () => status,
      subscribe(l) { listeners.add(l); return () => listeners.delete(l); },
    },
    async recordReplay(g, cid) {
      const s = byId.get(cid) ?? challenges[0];
      return makeReplay(s, g, skillOf(fitnessOf.get(g.id) ?? 0.6), 30);
    },
    async previewReplay(g, cid) {
      const s = byId.get(cid) ?? challenges[0];
      return makeReplay(s, g, skillOf(fitnessOf.get(g.id) ?? 0.6), 6);
    },
    async openLive(g, cid): Promise<LiveSession> {
      const s = byId.get(cid) ?? challenges[0];
      const scene = mockScene(s, g);
      const skill = skillOf(fitnessOf.get(g.id) ?? 0.6);
      const frameCbs = new Set<(f: Frame) => void>(), endCbs = new Set<(r: EvalResult) => void>();
      let t = 0, speed = 1, raf = 0, last = 0, playing = false;
      const frameAt = (): Frame => { const k = kinematics(s, g, scene, t, skill); return { time: t, transforms: k.transforms, velocities: k.velocities, jointState: k.jointState, contacts: k.contacts, energy: k.energy, signals: k.signals }; };
      const push = () => { const f = frameAt(); frameCbs.forEach((cb) => cb(f)); return f; };
      const tick = (now: number) => {
        if (!playing) return;
        const dt = last ? Math.min(0.1, (now - last) / 1000) : 0; last = now;
        t += dt * speed;
        if (t >= s.simulation.duration) { t = s.simulation.duration; playing = false; push(); endCbs.forEach((cb) => cb(fakeEval(s, g, fitnessOf.get(g.id) ?? 0.5, new Rng(3)))); return; }
        push(); raf = requestAnimationFrame(tick);
      };
      queueMicrotask(push);
      return {
        scene,
        play(sp) { speed = sp; if (!playing) { playing = true; last = 0; raf = requestAnimationFrame(tick); } },
        pause() { playing = false; cancelAnimationFrame(raf); },
        async step() { playing = false; cancelAnimationFrame(raf); t = Math.min(s.simulation.duration, t + s.simulation.timestep * 4); return push(); },
        setSpeed(sp) { speed = sp; },
        reset() { t = 0; push(); },
        seek(time) { t = Math.max(-s.simulation.settleTime, Math.min(s.simulation.duration, time)); push(); if (t >= s.simulation.duration) endCbs.forEach((cb) => cb(fakeEval(s, g, fitnessOf.get(g.id) ?? 0.5, new Rng(3)))); },
        onFrame(cb) { frameCbs.add(cb); return () => frameCbs.delete(cb); },
        onEnd(cb) { endCbs.add(cb); return () => endCbs.delete(cb); },
        dispose() { playing = false; cancelAnimationFrame(raf); frameCbs.clear(); endCbs.clear(); },
      };
    },
    async evaluate(g, cid) { return fakeEval(byId.get(cid) ?? challenges[0], g, 0.8, new Rng(9)); },
    subscribeThroughput(cb) { tpListeners.add(cb); return () => tpListeners.delete(cb); },
    compare(cs, onProgress) {
      let cancelled = false;
      const runs: ComparisonRun[] = [];
      for (const a of cs.algorithms) for (let r = 0; r < cs.runs; r++) runs.push({ algorithm: a, seed: cs.config.seed + r, history: [], done: false });
      const total = runs.length;
      const done = new Promise<ComparisonProgress>((resolve) => {
        let g = 0;
        const tick = () => {
          if (cancelled) { const p = { runs, completed: runs.filter((r) => r.done).length, total, done: true }; onProgress(p); resolve(p); return; }
          for (const run of runs) {
            const rr = new Rng(run.seed * 97 + run.algorithm.length * 13 + g);
            const ceil = 1.45 * rate(run.algorithm) * (0.9 + 0.2 * new Rng(run.seed + run.algorithm.length).next());
            const best = ceil * (1 - Math.exp(-(g + 1) / (18 + rate(run.algorithm) * 4)));
            const prevBest = run.history.at(-1)?.bestEver ?? -Infinity;
            run.history.push({ ...(DUMMY_STATS), generation: g, evaluations: (g + 1) * cs.config.populationSize, best, bestEver: Math.max(prevBest, best + rr.gauss(0, 0.02)), mean: best * 0.6, median: best * 0.62, successFraction: best > 1.05 ? 0.2 : 0 });
            if (g + 1 >= cs.generations) run.done = true;
          }
          g++;
          const p = { runs, completed: runs.filter((r) => r.done).length, total, done: g >= cs.generations };
          onProgress(p);
          if (p.done) resolve(p); else setTimeout(tick, 40);
        };
        setTimeout(tick, 40);
      });
      return { cancel: () => { cancelled = true; }, done };
    },
  };
  return services;
}

const DUMMY_STATS: GenerationStats = {
  generation: 0, evaluations: 0, best: 0, mean: 0, median: 0, worst: 0, std: 0, bestEver: 0, validFraction: 1, successFraction: 0,
  genotypicDiversity: 0, behavioralDiversity: 0, speciesCount: 1, archiveSize: 0, coverage: 0, mutationStrength: DEFAULT_EVOLUTION_CONFIG.mutationStrength,
  stagnation: 0, meanParts: 0, meanJoints: 0,
};
