import { describe, expect, it } from 'vitest';
import { drawSchematic, contentBounds, fitView, pickBody2D, Trail } from './schematic';
import { MiniViewport, replayBounds } from './mini';
import { FIXTURE_SCENE, createFixtureFrame, demoReplay, fixtureFrame, fixtureReplay } from '../demo/fixture';
import { sceneFromGenome } from '../sceneFromGenome';
import { demoGenome } from '../demo/fixture';

/** Minimal recording CanvasRenderingContext2D mock (no DOM, no jsdom). */
function mockCtx() {
  const calls: Record<string, number> = {};
  const nonFinite: string[] = [];
  const target: Record<string, unknown> = { canvas: { width: 320, height: 200 } };
  const ctx = new Proxy(target, {
    get(t, k: string) {
      if (k in t) return t[k];
      return (...args: unknown[]) => {
        calls[k] = (calls[k] ?? 0) + 1;
        for (const a of args) if (typeof a === 'number' && !Number.isFinite(a)) nonFinite.push(k);
        if (k === 'measureText') return { width: 10 };
        if (k === 'createLinearGradient') return { addColorStop() {} };
        return undefined;
      };
    },
    set(t, k: string, v) { t[k] = v; return true; },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls, nonFinite };
}

describe('Canvas2D schematic renderer (mock context)', () => {
  it('draws the full fixture with every overlay without throwing or emitting NaN', () => {
    const { ctx, calls, nonFinite } = mockCtx();
    const frame = createFixtureFrame();
    fixtureFrame(12, frame); // includes a broken joint
    const view = fitView(contentBounds(FIXTURE_SCENE, frame), 320, 200, 2);
    const trail = new Trail(16);
    for (let i = 0; i < 20; i++) trail.push(i * 0.1, Math.sin(i));
    for (const heat of ['none', 'speed', 'stress'] as const) {
      drawSchematic(ctx, FIXTURE_SCENE, frame, view, {
        detail: 'full', velocities: true, forces: true, contacts: true, trails: true, labels: true, heat, selectedBody: 5, selectedJoint: 1,
      }, trail);
    }
    expect(calls.fill).toBeGreaterThan(FIXTURE_SCENE.bodies.length);
    expect(calls.stroke).toBeGreaterThan(10);
    expect(calls.fillText).toBeGreaterThan(0);
    expect(nonFinite).toEqual([]);
    expect(trail.count).toBe(16);
  });

  it('mini detail skips labels', () => {
    const { ctx, calls } = mockCtx();
    const frame = createFixtureFrame();
    fixtureFrame(1, frame);
    drawSchematic(ctx, FIXTURE_SCENE, frame, fitView(contentBounds(FIXTURE_SCENE, frame), 120, 80, 1), { detail: 'mini' });
    expect(calls.fillText ?? 0).toBe(0);
  });

  it('picks bodies by outline', () => {
    const frame = createFixtureFrame();
    fixtureFrame(3, frame);
    const i = FIXTURE_SCENE.bodies.findIndex((b) => b.id === 'cargo');
    expect(pickBody2D(FIXTURE_SCENE, frame, frame.transforms[i * 3], frame.transforms[i * 3 + 1])).toBe(i);
    expect(pickBody2D(FIXTURE_SCENE, frame, 100, 100)).toBe(-1);
  });

  it('MiniViewport animates replays on mock canvases (24 at once, no WebGL)', () => {
    const minis: MiniViewport[] = [];
    const records: ReturnType<typeof mockCtx>[] = [];
    for (let k = 0; k < 24; k++) {
      const m = mockCtx();
      records.push(m);
      const canvas = { width: 160, height: 100, getContext: () => m.ctx } as unknown as OffscreenCanvas;
      const mini = new MiniViewport(canvas);
      mini.setReplay(k === 0 ? fixtureReplay(2, 10) : demoReplay(k, 2, 10));
      minis.push(mini);
    }
    expect(MiniViewport.activeCount).toBeGreaterThanOrEqual(24);
    const t0 = performance.now();
    for (let step = 0; step < 10; step++) for (const m of minis) m.tick(t0 + step * 100);
    for (const r of records) { expect(r.calls.fill).toBeGreaterThan(0); expect(r.nonFinite).toEqual([]); }
    for (const m of minis) m.dispose();
  });

  it('MiniViewport draws a static genome scene', () => {
    const m = mockCtx();
    const canvas = { width: 100, height: 100, getContext: () => m.ctx } as unknown as OffscreenCanvas;
    const mini = new MiniViewport(canvas, { fit: 'machine' });
    const { scene, frame } = sceneFromGenome(demoGenome(7));
    mini.setScene(scene);
    mini.setFrame(frame);
    mini.draw();
    expect(m.calls.fill).toBeGreaterThan(scene.bodies.length - 1);
    mini.dispose();
  });

  it('replay bounds cover the machine path', () => {
    const r = demoReplay(3, 4, 10);
    const b = replayBounds(r, 'machine');
    expect(b[2] - b[0]).toBeGreaterThan(0.3);
    for (const v of b) expect(Number.isFinite(v)).toBe(true);
  });
});

describe('Canvas2D: pass-through scenery, layer cues, terrain framing', () => {
  /** Records each fill() with the fillStyle / globalAlpha in effect, and setLineDash patterns. */
  function recCtx() {
    const fills: { style: unknown; alpha: number }[] = [];
    const dashes: number[][] = [];
    const t: Record<string, unknown> = { canvas: { width: 320, height: 200 }, globalAlpha: 1 };
    const ctx = new Proxy(t, {
      get(o, k: string) {
        if (k in o) return o[k];
        return (...a: unknown[]) => {
          if (k === 'fill') fills.push({ style: o.fillStyle, alpha: o.globalAlpha as number });
          if (k === 'setLineDash') dashes.push(a[0] as number[]);
          if (k === 'measureText') return { width: 10 };
          if (k === 'createLinearGradient') return { addColorStop() {} };
          return undefined;
        };
      },
      set(o, k: string, v) { o[k] = v; return true; },
    });
    return { ctx: ctx as unknown as CanvasRenderingContext2D, fills, dashes };
  }
  const scene = {
    challengeId: 't', genomeId: null, joints: [], gears: [], regions: [], mounts: [], dt: 1 / 60,
    bounds: { min: { x: -5, y: -1 }, max: { x: 5, y: 5 } },
    bodies: [
      { index: 0, id: 'arm', source: 'machine' as const, partKind: 'plate' as const, shapes: [{ type: 'box' as const, width: 1, height: 0.1 }], layer: 1, dynamic: true, mass: 1 },
      { index: 1, id: 'mast', source: 'object' as const, shapes: [{ type: 'box' as const, width: 0.1, height: 1 }], layer: 0, dynamic: false, mass: 0, color: '#123456', passThrough: true },
      { index: 2, id: 'link', source: 'machine' as const, partKind: 'plate' as const, shapes: [{ type: 'box' as const, width: 1, height: 0.1 }], layer: 0, dynamic: true, mass: 1 },
    ],
  };
  const frame = { time: 0, transforms: new Float32Array([0, 0.5, 0.3, 0, 0.5, 0, 0, 0.5, -0.3]), velocities: new Float32Array(9), jointState: new Float32Array(0), contacts: new Float32Array(0), energy: new Float32Array(5) };

  it('draws pass-through objects first, translucent and dashed, then the machine back layer to front', () => {
    const { ctx, fills, dashes } = recCtx();
    drawSchematic(ctx, scene, frame, fitView(contentBounds(scene, frame), 320, 200, 1), { detail: 'full', labels: false, grid: false });
    const ghost = fills.findIndex((f) => f.style === '#123456');
    expect(ghost).toBeGreaterThanOrEqual(0);
    expect(fills[ghost].alpha).toBeLessThan(0.5);
    expect(dashes.some((d) => d.length > 0)).toBe(true);
    // machine fills (opaque) come after the ghost
    const firstMachine = fills.findIndex((f, i) => i > ghost && f.alpha === 1);
    expect(firstMachine).toBeGreaterThan(ghost);
    expect(fills.slice(0, ghost).every((f) => f.style !== '#123456')).toBe(true);
  });

  it('frames named terrain features when there is no machine', () => {
    const terrainOnly = {
      ...scene,
      bodies: [{ index: 0, id: 'duct', label: 'Duct ceiling', source: 'terrain' as const, shapes: [{ type: 'polyline' as const, points: [{ x: 2, y: 1 }, { x: 18, y: 1.5 }] }], layer: 0, dynamic: false, mass: 0 }],
      regions: [{ id: 'exit', role: 'target' as const, shape: { type: 'box' as const, width: 2, height: 0.7 }, pose: { x: 17, y: 1.2, angle: 0 } }],
    };
    const f = { ...frame, transforms: new Float32Array(3) };
    const b = contentBounds(terrainOnly as never, f);
    expect(b[0]).toBeLessThanOrEqual(2);
    expect(b[2]).toBeGreaterThanOrEqual(18);
  });
});
