import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createFrame, layerZ, localToWorld, machineCom, poseToMatrix, sampleReplay } from './frameMath';
import { FIXTURE_SCENE, fixtureReplay } from './demo/fixture';
import type { Replay, SceneDescription } from '../core';

describe('frame application math', () => {
  it('poseToMatrix matches Matrix4.compose for a planar pose', () => {
    for (const [x, y, a, z] of [[0, 0, 0, 0], [1.5, -2, 0.7, 0.03], [-3, 4, -2.9, -0.1], [0.1, 0.2, Math.PI, 0]]) {
      const m = new THREE.Matrix4();
      poseToMatrix(x, y, a, z, m.elements);
      const ref = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), a), new THREE.Vector3(1, 1, 1));
      for (let i = 0; i < 16; i++) expect(m.elements[i]).toBeCloseTo(ref.elements[i], 10);
      // a local point maps like localToWorld
      const p = new THREE.Vector3(0.3, -0.2, 0).applyMatrix4(m);
      const out = { x: 0, y: 0 };
      localToWorld([x, y, a], 0, 0.3, -0.2, out);
      expect(p.x).toBeCloseTo(out.x, 10); expect(p.y).toBeCloseTo(out.y, 10); expect(p.z).toBeCloseTo(z, 10);
    }
  });

  it('writes into a Float32Array (instance buffers) at an offset-free view', () => {
    const arr = new Float32Array(32);
    poseToMatrix(1, 2, 0, 0.5, arr.subarray(16));
    expect(Array.from(arr.subarray(28, 31))).toEqual([1, 2, 0.5]);
    expect(arr[0]).toBe(0);
  });

  it('ground anchors are world coordinates', () => {
    const out = { x: 0, y: 0 };
    localToWorld(new Float32Array(0), -1, 3, 4, out);
    expect(out).toEqual({ x: 3, y: 4 });
  });

  it('layers map to symmetric, ordered depths', () => {
    expect(layerZ(0, 0.1)).toBeCloseTo(-0.15); expect(layerZ(3, 0.1)).toBeCloseTo(0.15);
    expect(layerZ(1, 0.1)).toBeLessThan(layerZ(2, 0.1));
    expect(layerZ(NaN, 0.1)).toBeCloseTo(-0.15);
    expect(layerZ(9, 0.1)).toBeCloseTo(0.15);
  });

  it('sampleReplay interpolates positions and takes the short way round on angles', () => {
    const scene: SceneDescription = { ...FIXTURE_SCENE, bodies: FIXTURE_SCENE.bodies.slice(0, 1), joints: [], gears: [] };
    const replay: Replay = {
      replayFormatVersion: 1, scene, frameDt: 0.1, frameCount: 2,
      transforms: new Float32Array([0, 0, 3.0, 1, 2, -3.0]),
      energy: new Float32Array([0, 0, 0, 0, 0, 10, 10, 10, 10, 10]), seed: 0, variationIndex: 0,
    };
    const f = createFrame(scene);
    sampleReplay(replay, 0, f, 0.5);
    expect(f.transforms[0]).toBeCloseTo(0.5); expect(f.transforms[1]).toBeCloseTo(1);
    // 3.0 → -3.0 crosses ±π: shortest path passes through π, not 0
    expect(Math.abs(f.transforms[2])).toBeGreaterThan(3.0);
    expect(f.velocities[0]).toBeCloseTo(10);
    expect(f.energy[4]).toBeCloseTo(5);
    expect(f.time).toBeCloseTo(0.05);
    sampleReplay(replay, 99, f);
    expect(f.transforms[0]).toBeCloseTo(1);
  });

  it('fixture replay round-trips and COM is finite', () => {
    const r = fixtureReplay(2, 10);
    const f = createFrame(r.scene);
    sampleReplay(r, 5, f);
    const c = { x: 0, y: 0 };
    expect(machineCom(r.scene, f.transforms, c)).toBeGreaterThan(0);
    expect(Number.isFinite(c.x) && Number.isFinite(c.y)).toBe(true);
  });
});
