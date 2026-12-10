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
