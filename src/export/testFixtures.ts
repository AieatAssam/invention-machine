/** Test-only fixtures and fast-check arbitraries for the export module. */
import * as fc from 'fast-check';
import type {
  ControllerGene, EvalResult, GenerationStats, Genome, JointGene, PartGene, Replay, SceneDescription, SensorGene,
} from '../core';
import { DEFAULT_EVOLUTION_CONFIG, GENOME_LIMITS } from '../core';

const base = { density: 100, friction: 0.6, restitution: 0.1 };

export function sampleGenome(name = 'Four-bar walker <&> "test"'): Genome {
  const parts: PartGene[] = [
    { ...base, id: 'chassis', kind: 'plate', x: 0, y: 0.5, angle: 0, layer: 0, width: 1.2, height: 0.3 },
    { ...base, id: 'crank', kind: 'beam', x: 0.7, y: 0.5, angle: 0.3, layer: 1, length: 0.4, thickness: 0.06 },
    { ...base, id: 'coupler', kind: 'beam', x: 0.4, y: 0.9, angle: -0.8, layer: 2, length: 0.8, thickness: 0.05 },
    { ...base, id: 'wheelL', kind: 'wheel', x: -0.5, y: 0.2, angle: 0, layer: 0, radius: 0.2 },
    { ...base, id: 'g1', kind: 'gear', x: -0.1, y: 0.5, angle: 0, layer: 1, radius: 0.1, teeth: 20 },
    { ...base, id: 'g2', kind: 'gear', x: 0.1, y: 0.5, angle: 0, layer: 1, radius: 0.1, teeth: 20 },
    { ...base, id: 'cam', kind: 'cam', x: 0, y: 1.1, angle: 0.4, layer: 3, baseRadius: 0.1, lobeRadius: 0.05, eccentricity: 0.08 },
    { ...base, id: 'bob', kind: 'weight', x: 1.2, y: 0.9, angle: 0, layer: 0, radius: 0.06, density: 2000 },
    { ...base, id: 'fin', kind: 'polygon', x: -0.8, y: 0.9, angle: 0.2, layer: 2, vertices: [{ x: -0.1, y: -0.1 }, { x: 0.15, y: -0.05 }, { x: 0.05, y: 0.15 }] },
  ];
  const joints: JointGene[] = [
    { id: 'j-crank', kind: 'revolute', a: { part: 'chassis' }, b: { part: 'crank' }, anchorA: { x: 0.5, y: 0 }, anchorB: { x: -0.2, y: 0 }, motor: { mode: 'velocity', maxTorque: 50, maxSpeed: 6, controller: 'osc' }, stiffness: 5, damping: 0.1, restAngle: 0 },
    { id: 'j-cc', kind: 'revolute', a: { part: 'crank' }, b: { part: 'coupler' }, anchorA: { x: 0.2, y: 0 }, anchorB: { x: 0.4, y: 0 } },
    { id: 'j-wheel', kind: 'revolute', a: { part: 'chassis' }, b: { part: 'wheelL' }, anchorA: { x: -0.5, y: -0.3 }, anchorB: { x: 0, y: 0 } },
    { id: 'j-g1', kind: 'revolute', a: { part: 'chassis' }, b: { part: 'g1' }, anchorA: { x: -0.1, y: 0 }, anchorB: { x: 0, y: 0 } },
    { id: 'j-g2', kind: 'revolute', a: { part: 'chassis' }, b: { part: 'g2' }, anchorA: { x: 0.1, y: 0 }, anchorB: { x: 0, y: 0 } },
    { id: 'j-slide', kind: 'prismatic', a: { part: 'chassis' }, b: { part: 'cam' }, anchorA: { x: 0, y: 0.6 }, anchorB: { x: 0, y: 0 }, axis: { x: 0, y: 1 }, limits: [-0.1, 0.2], motor: { mode: 'position', maxTorque: 100, maxSpeed: 1, controller: 'seq' } },
    { id: 'j-weld', kind: 'weld', a: { part: 'chassis' }, b: { part: 'fin' }, anchorA: { x: -0.6, y: 0.15 }, anchorB: { x: 0, y: -0.05 } },
    { id: 'j-spring', kind: 'spring', a: { part: 'coupler' }, b: { part: 'bob' }, anchorA: { x: -0.4, y: 0 }, anchorB: { x: 0, y: 0 }, restLength: 0.3, stiffness: 500, damping: 5 },
    { id: 'j-rope', kind: 'distance', a: { mount: 'm1' }, b: { part: 'bob' }, anchorA: { x: 0, y: 0 }, anchorB: { x: 0, y: 0 }, length: 0.5, rope: true },
    { id: 'j-link', kind: 'distance', a: { part: 'fin' }, b: { part: 'cam' }, anchorA: { x: 0, y: 0 }, anchorB: { x: 0, y: 0 }, length: 0.82 },
  ];
  const sensors: SensorGene[] = [
    { id: 's-contact', kind: 'contact', part: 'wheelL' },
    { id: 's-ray', kind: 'distance', part: 'chassis', origin: { x: 0.6, y: 0 }, direction: -0.5, range: 0.8 },
    { id: 's-angle', kind: 'jointAngle', joint: 'j-crank' },
    { id: 's-tilt', kind: 'tilt', part: 'chassis' },
    { id: 's-speed', kind: 'speed', part: 'chassis' },
  ];
  const controllers: ControllerGene[] = [
    { id: 'osc', kind: 'oscillator', waveform: 'sine', amplitude: 1, frequency: 1, phase: 0, offset: 0 },
    { id: 'seq', kind: 'sequence', steps: [{ duration: 0.5, value: 1 }, { duration: 0.5, value: -1 }], loop: true },
    { id: 'n1', kind: 'neuron', inputs: [{ sensor: 's-tilt', weight: 2 }], bias: 0.1, tau: 0.05 },
    { id: 't1', kind: 'threshold', sensor: 's-contact', threshold: 0.5, hysteresis: 0.1, low: -1, high: 1 },
    { id: 'c1', kind: 'constant', value: 0.5 },
  ];
  return {
    formatVersion: 1, id: 'g-0001', name, parts, joints,
    gears: [{ id: 'mesh1', jointA: 'j-g1', jointB: 'j-g2', ratio: -1 }],
    sensors, controllers, lineage: { parents: ['p1'], generation: 7, operator: 'mutate:addPart' }, meta: { note: 'fixture' },
  };
}

const L = GENOME_LIMITS;
const dim = fc.double({ min: L.minDimension, max: 1.5, noNaN: true });
const coord = fc.double({ min: -3, max: 3, noNaN: true });
const angle = fc.double({ min: -Math.PI, max: Math.PI, noNaN: true });

const partArb = (id: string): fc.Arbitrary<PartGene> => {
  const common = fc.record({
    x: coord, y: coord, angle, density: fc.double({ min: L.minDensity, max: L.maxDensity, noNaN: true }),
    friction: fc.double({ min: 0, max: L.maxFriction, noNaN: true }), restitution: fc.double({ min: 0, max: L.maxRestitution, noNaN: true }),
    layer: fc.integer({ min: 0, max: 3 }),
  });
  return fc.oneof(
    fc.tuple(common, dim, dim).map(([c, length, thickness]) => ({ ...c, id, kind: 'beam' as const, length, thickness })),
    fc.tuple(common, dim, dim).map(([c, width, height]) => ({ ...c, id, kind: 'plate' as const, width, height })),
    fc.tuple(common, dim).map(([c, radius]) => ({ ...c, id, kind: 'wheel' as const, radius })),
    fc.tuple(common, dim).map(([c, radius]) => ({ ...c, id, kind: 'weight' as const, radius })),
    fc.tuple(common, dim, fc.integer({ min: 6, max: 80 })).map(([c, radius, teeth]) => ({ ...c, id, kind: 'gear' as const, radius, teeth })),
    fc.tuple(common, dim, fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: -1, max: 1, noNaN: true })).map(([c, baseRadius, lobeRadius, eccentricity]) => ({ ...c, id, kind: 'cam' as const, baseRadius, lobeRadius, eccentricity })),
    fc.tuple(common, fc.integer({ min: 3, max: 8 }), fc.double({ min: 0.05, max: 1, noNaN: true }), fc.array(fc.double({ min: 0.5, max: 1, noNaN: true }), { minLength: 8, maxLength: 8 }))
      .map(([c, k, r, jit]) => ({ ...c, id, kind: 'polygon' as const, vertices: Array.from({ length: k }, (_, i) => ({ x: r * jit[i] * Math.cos((i / k) * 2 * Math.PI), y: r * jit[i] * Math.sin((i / k) * 2 * Math.PI) })) })),
  );
};

/** Random structurally valid genomes (names may be hostile strings). */
export const genomeArb: fc.Arbitrary<Genome> = fc.integer({ min: 1, max: 10 }).chain((np) =>
  fc.record({
    name: fc.oneof(fc.string({ maxLength: 40 }), fc.constantFrom('<script>alert(1)</script>', ']]><x/>&amp;"\'', '\u0000\u0007\ud800bad', '=cmd|"/c calc"!A1')),
    parts: fc.tuple(...Array.from({ length: np }, (_, i) => partArb(`p${i}`))),
    joints: fc.array(fc.record({
      kind: fc.constantFrom('revolute', 'prismatic', 'weld', 'spring', 'distance'),
      a: fc.integer({ min: 0, max: np - 1 }), b: fc.integer({ min: -1, max: np - 1 }),
      ax: fc.double({ min: -0.5, max: 0.5, noNaN: true }), ay: fc.double({ min: -0.5, max: 0.5, noNaN: true }),
      motor: fc.boolean(), rope: fc.boolean(),
    }), { maxLength: 12 }),
    gear: fc.boolean(),
  }).map(({ name, parts, joints: rawJ, gear }) => {
    const joints: JointGene[] = [];
    rawJ.forEach((r, i) => {
      if (r.a === r.b) return;
      const a = { part: `p${r.a}` };
      const b = r.b < 0 ? { mount: 'm0' } : { part: `p${r.b}` };
      const baseJ = { id: `j${i}`, a, b, anchorA: { x: r.ax, y: r.ay }, anchorB: { x: r.ay, y: r.ax } };
      const motor = r.motor ? { mode: 'velocity' as const, maxTorque: 10, maxSpeed: 3, controller: 'c0' } : null;
      switch (r.kind) {
        case 'revolute': joints.push({ ...baseJ, kind: 'revolute', motor }); break;
        case 'prismatic': joints.push({ ...baseJ, kind: 'prismatic', axis: { x: 1, y: 0 }, limits: [-0.1, 0.1], motor }); break;
        case 'weld': joints.push({ ...baseJ, kind: 'weld' }); break;
        case 'spring': joints.push({ ...baseJ, kind: 'spring', restLength: 0.2, stiffness: 100, damping: 1 }); break;
        case 'distance': joints.push({ ...baseJ, kind: 'distance', length: 0.3, rope: r.rope }); break;
      }
    });
    const rev = joints.filter((j) => j.kind === 'revolute');
    const g: Genome = {
      formatVersion: 1, id: 'rand', name, parts, joints,
      gears: gear && rev.length >= 2 ? [{ id: 'gc0', jointA: rev[0].id, jointB: rev[1].id, ratio: 2 }] : [],
      sensors: [{ id: 's0', kind: 'tilt', part: 'p0' }],
      controllers: [{ id: 'c0', kind: 'constant', value: 0.3 }],
      lineage: { parents: [], generation: 0, operator: 'random' },
    };
    return g;
  }),
);

export function sampleScene(nBodies = 3): SceneDescription {
  return {
    challengeId: 'ch-1', genomeId: 'g-1',
    bodies: Array.from({ length: nBodies }, (_, i) => ({
      index: i, id: `b${i}`, source: i === 0 ? 'terrain' as const : i === 1 ? 'object' as const : 'machine' as const,
      partKind: i >= 2 ? 'beam' as const : undefined,
      shapes: i === 0 ? [{ type: 'polyline' as const, points: [{ x: -5, y: 0 }, { x: 0, y: 0.2 }, { x: 5, y: 0 }] }, { type: 'heightfield' as const, heights: [0, 0.1, 0.3, 0.1], spacing: 0.5 }]
        : i === 1 ? [{ type: 'circle' as const, radius: 0.2 }] : [{ type: 'box' as const, width: 0.5, height: 0.05, offset: { x: 0.1, y: 0, angle: 0.2 } }, { type: 'polygon' as const, vertices: [{ x: 0, y: 0 }, { x: 0.1, y: 0 }, { x: 0, y: 0.1 }] }],
      layer: i % 4, dynamic: i !== 0, mass: i === 0 ? 0 : 1.5, color: i === 1 ? '#ff8800' : undefined,
    })).map((b) => { if (b.partKind === undefined) delete (b as { partKind?: unknown }).partKind; if (b.color === undefined) delete (b as { color?: unknown }).color; return b; }),
    joints: nBodies >= 3 ? [{ index: 0, id: 'jj', source: 'machine', kind: 'revolute', bodyA: 2, bodyB: -1, anchorA: { x: 0, y: 0 }, anchorB: { x: 1, y: 1 }, motorised: true, idealised: false }] : [],
    gears: [],
    regions: [{ id: 'goal', role: 'target', shape: { type: 'box', width: 1, height: 1 }, pose: { x: 3, y: 0.5, angle: 0 } }],
    mounts: [{ id: 'm1', x: 0, y: 1 }],
    bounds: { min: { x: -10, y: -2 }, max: { x: 10, y: 8 } },
    dt: 1 / 120,
  };
}

export function sampleReplay(frames = 40, nBodies = 3): Replay {
  const scene = sampleScene(nBodies);
  const transforms = new Float32Array(frames * nBodies * 3);
  for (let f = 0; f < frames; f++) for (let b = 0; b < nBodies; b++) {
    const o = (f * nBodies + b) * 3;
    transforms[o] = b === 0 ? 0 : 0.05 * f + b;
    transforms[o + 1] = b === 0 ? 0 : 1 + 0.1 * Math.sin(f / 5);
    transforms[o + 2] = b === 0 ? 0 : 0.2 * f;
  }
  const energy = new Float32Array(frames * 5).map((_, i) => i * 0.5);
  return {
    replayFormatVersion: 1, scene, frameDt: 1 / 30, frameCount: frames, transforms, energy,
    jointState: new Float32Array(frames * scene.joints.length * 4).fill(1.25), seed: 42, variationIndex: 0,
  };
}

export function sampleResult(genomeId = 'g-0001', fitness = 1.5): EvalResult {
  return {
    genomeId, challengeId: 'ch-1', valid: true, integrity: [],
    score: { fitness, objectives: { distance: 3.2, 'energy,weird"': -1 }, normalized: { distance: 0.6 }, metrics: { speed: 0.4 }, penalties: { overMass: 0 }, success: true, disqualified: null },
    fitness, fitnessWorst: fitness - 0.5,
    physical: { mass: 12, partCount: 9, jointCount: 10, motorCount: 2, complexity: 30, energyUsed: 120, workDone: 80, peakPower: 40, displacement: { x: 3.2, y: -0.1 }, maxSpeed: 1.2, maxPenetration: 0.001, peakJointForce: 300, efficiency: 0.66, brokenJoints: 0 },
    behavior: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8], simSteps: 1200, simTime: 10, wallMs: 35,
  };
}

export function sampleStats(gen: number): GenerationStats {
  return {
    generation: gen, evaluations: 48 * (gen + 1), best: 2 + gen, mean: 1, median: 0.9, worst: -1e6, std: 0.4, bestEver: 2 + gen,
    validFraction: 0.9, successFraction: 0.1, genotypicDiversity: 0.3, behavioralDiversity: 0.2, speciesCount: 3, archiveSize: 0,
    coverage: 0, mutationStrength: 0.35, stagnation: 0, meanParts: 6, meanJoints: 7,
  };
}

export const sampleConfig = { ...DEFAULT_EVOLUTION_CONFIG };
