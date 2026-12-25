import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { genomeToGlb, readGlb, replayToGlb, GL_FLOAT, GL_UNSIGNED_INT, GL_UNSIGNED_SHORT, type GltfJson } from './gltf';
import { genomeArb, sampleGenome, sampleReplay } from './testFixtures';

const COMP: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const SIZE: Record<number, number> = { [GL_FLOAT]: 4, [GL_UNSIGNED_SHORT]: 2, [GL_UNSIGNED_INT]: 4 };

function accessorData(json: GltfJson, bin: Uint8Array, i: number): Float32Array | Uint16Array | Uint32Array {
  const a = json.accessors![i];
  const v = json.bufferViews![a.bufferView];
  const off = bin.byteOffset + v.byteOffset + (a.byteOffset ?? 0);
  const n = a.count * COMP[a.type];
  const buf = bin.buffer.slice(off, off + n * SIZE[a.componentType]);
  return a.componentType === GL_FLOAT ? new Float32Array(buf) : a.componentType === GL_UNSIGNED_SHORT ? new Uint16Array(buf) : new Uint32Array(buf);
}

/** Structural GLB validation: container, JSON references, accessor bounds, index ranges, normals. */
function validateGlb(bytes: Uint8Array) {
  const { json, bin } = readGlb(bytes);
  expect(json.asset.version).toBe('2.0');
  expect(String(json.asset.extras?.disclaimer)).toContain('NOT a validated');
  const nodes = json.nodes ?? [], meshes = json.meshes ?? [], accessors = json.accessors ?? [], views = json.bufferViews ?? [];
  if (views.length) {
    expect(bin).not.toBeNull();
    expect(json.buffers![0].byteLength).toBe(bin!.byteLength);
  }
  for (const v of views) {
    expect(v.buffer).toBe(0);
    expect(v.byteOffset % 4).toBe(0);
    expect(v.byteOffset + v.byteLength).toBeLessThanOrEqual(bin!.byteLength);
  }
  accessors.forEach((a, i) => {
    const v = views[a.bufferView];
    expect(v, `accessor ${i} view`).toBeDefined();
    expect(a.count).toBeGreaterThanOrEqual(0);
    expect(a.count * COMP[a.type] * SIZE[a.componentType]).toBeLessThanOrEqual(v.byteLength);
    if (a.min) {
      const d = accessorData(json, bin!, i);
      const c = COMP[a.type];
      for (let k = 0; k < d.length; k++) {
        expect(d[k]).toBeGreaterThanOrEqual(a.min[k % c] - 1e-6);
        expect(d[k]).toBeLessThanOrEqual(a.max[k % c] + 1e-6);
      }
    }
  });
  for (const m of meshes) {
    for (const p of m.primitives) {
      const pos = accessors[p.attributes.POSITION];
      expect(pos.type).toBe('VEC3');
      expect(pos.min).toHaveLength(3);
      const nrm = accessorData(json, bin!, p.attributes.NORMAL) as Float32Array;
      expect(accessors[p.attributes.NORMAL].count).toBe(pos.count);
      for (let k = 0; k < nrm.length; k += 3) expect(Math.hypot(nrm[k], nrm[k + 1], nrm[k + 2])).toBeCloseTo(1, 4);
      const idx = accessorData(json, bin!, p.indices);
      expect(idx.length % 3).toBe(0);
      for (const i of idx) expect(i).toBeLessThan(pos.count);
      expect(views[accessors[p.indices].bufferView].target).toBe(34963);
      expect(json.materials![p.material]).toBeDefined();
    }
  }
  for (const n of nodes) {
    if (n.mesh !== undefined) expect(meshes[n.mesh]).toBeDefined();
    for (const c of n.children ?? []) expect(nodes[c]).toBeDefined();
    if (n.rotation) expect(Math.hypot(...n.rotation)).toBeCloseTo(1, 6);
  }
  for (const s of json.scenes ?? []) for (const r of s.nodes) expect(nodes[r]).toBeDefined();
  for (const anim of json.animations ?? []) {
    for (const s of anim.samplers) {
      expect(accessors[s.input].count).toBe(accessors[s.output].count);
      const t = accessorData(json, bin!, s.input) as Float32Array;
      for (let k = 1; k < t.length; k++) expect(t[k]).toBeGreaterThan(t[k - 1]);
      expect(accessors[s.input].min).toBeDefined();
    }
    for (const ch of anim.channels) {
      expect(nodes[ch.target.node]).toBeDefined();
      expect(anim.samplers[ch.sampler]).toBeDefined();
      expect(['translation', 'rotation']).toContain(ch.target.path);
    }
  }
  return { json, bin };
}

describe('GLB export', () => {
  it('writes a valid GLB with one node per part plus joint markers', () => {
    const g = sampleGenome();
    const { json } = validateGlb(genomeToGlb(g, { thickness: 0.03 }));
    const partNodes = json.nodes!.filter((n) => String(n.name).startsWith('part:'));
    expect(partNodes).toHaveLength(g.parts.length);
    expect(partNodes.map((n) => n.extras.partId).sort()).toEqual(g.parts.map((p) => p.id).sort());
    expect(json.nodes!.filter((n) => String(n.name).startsWith('joint:')).length).toBeGreaterThan(5);
    const crank = partNodes.find((n) => n.extras.partId === 'crank')!;
    expect(crank.translation[2]).toBeCloseTo(1 * (0.03 + 0.005));
    expect(json.materials!.length).toBeGreaterThan(3);
    expect(json.materials!.every((m) => m.pbrMetallicRoughness.baseColorFactor.length === 4)).toBe(true);
    expect(json.asset.extras!.genomeId).toBe(g.id);
  });

  it('local mesh bounds match part dimensions', () => {
    const g = sampleGenome();
    const { json } = validateGlb(genomeToGlb(g, { thickness: 0.02, jointMarkers: false }));
    const plateNode = json.nodes!.find((n) => n.extras?.partId === 'chassis')!;
    const acc = json.accessors![json.meshes![plateNode.mesh].primitives[0].attributes.POSITION];
    expect(acc.min[0]).toBeCloseTo(-0.6, 5); expect(acc.max[0]).toBeCloseTo(0.6, 5);
    expect(acc.min[1]).toBeCloseTo(-0.15, 5); expect(acc.max[1]).toBeCloseTo(0.15, 5);
    expect(acc.min[2]).toBeCloseTo(0, 6); expect(acc.max[2]).toBeCloseTo(0.02, 6);
  });

  it('replayToGlb bakes translation/rotation animation for moving bodies', () => {
    const r = sampleReplay(50, 3);
    const { json, bin } = validateGlb(replayToGlb(r));
    expect(json.animations).toHaveLength(1);
    const anim = json.animations![0];
    expect(anim.channels).toHaveLength(4); // 2 moving bodies × (translation + rotation); terrain is static
    const tIn = accessorData(json, bin!, anim.samplers[0].input) as Float32Array;
    expect(tIn).toHaveLength(50);
    expect(tIn[49]).toBeCloseTo(49 / 30, 5);
    const trans = accessorData(json, bin!, anim.samplers[0].output) as Float32Array;
    expect(trans[3 * 10]).toBeCloseTo(r.transforms[(10 * 3 + 1) * 3], 5);
    const rot = accessorData(json, bin!, anim.samplers[1].output) as Float32Array;
    for (let k = 4; k < rot.length; k += 4) expect(rot[k - 2] * rot[k + 2] + rot[k - 1] * rot[k + 3]).toBeGreaterThan(0); // hemisphere continuity
    expect(json.nodes!.filter((n) => n.extras?.source === 'terrain')).toHaveLength(1);
  });

  it('replayToGlb decimates and tolerates NaN samples', () => {
    const r = sampleReplay(500, 3);
    r.transforms[(100 * 3 + 2) * 3] = NaN;
    const { json, bin } = validateGlb(replayToGlb(r, { maxFrames: 100 }));
    const s = json.animations![0].samplers[0];
    expect(json.accessors![s.input].count).toBeLessThanOrEqual(101);
    const out = accessorData(json, bin!, s.output) as Float32Array;
    for (const v of out) expect(Number.isFinite(v)).toBe(true);
  });

  it('property: random genomes produce structurally valid GLB', async () => {
    await fc.assert(fc.property(genomeArb, fc.double({ min: 0.001, max: 0.1, noNaN: true }), (g, t) => {
      validateGlb(genomeToGlb(g, { thickness: t, segments: 16 }));
    }), { numRuns: 40 });
  });
});

describe('GLB interop', () => {
  it('loads in three.js GLTFLoader (independent parser)', async () => {
    const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
    const load = (bytes: Uint8Array) => new Promise<any>((res, rej) => new GLTFLoader().parse(bytes.slice().buffer, '', res, rej));
    const a = await load(genomeToGlb(sampleGenome()));
    let meshes = 0;
    a.scene.traverse((o: any) => { if (o.isMesh) meshes++; });
    expect(meshes).toBeGreaterThanOrEqual(sampleGenome().parts.length);
    const b = await load(replayToGlb(sampleReplay(30, 3)));
    expect(b.animations).toHaveLength(1);
    expect(b.animations[0].tracks).toHaveLength(4);
    expect(b.animations[0].duration).toBeCloseTo(29 / 30, 4);
  });
});
