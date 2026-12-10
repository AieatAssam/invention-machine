import { describe, expect, it } from 'vitest';
import { Rng, type Genome } from '@/core';
import { createEmptyGenome, genomeOps, hasErrors, parseGenome } from '@/genome';
import { ALL_CHALLENGES } from '@/challenges';
import { exportGenomeJson, importGenomeJson } from '@/export';
import {
  addGear, addPart, addSensor, alignParts, assemblyOf, connect, contextFromSpec, deleteItems, distributeParts, duplicateParts, endpointBuild,
  mirrorParts, moveParts, nearestAttachment, resizePart, rotateParts, selFromIssuePath, setJointEndpoint, setMotor, setPartParam, snapTargets,
} from './ops';
import { createWorkshopStore } from './store';

const sprint = ALL_CHALLENGES.find((c) => c.id === 'sprint')!;
const ctx = contextFromSpec(sprint);
const errors = (g: Genome) => genomeOps.validate(g, ctx).filter((i) => i.severity === 'error');

/** A 2-wheel cart built only through the workshop operations (as the UI does). */
export function buildCart(): Genome {
  let g = createEmptyGenome('cart');
  let r = addPart(g, 'plate', { x: 0, y: 0.1 }); g = r.genome; const chassis = r.id;
  g = setPartParam(g, chassis, 'width', 1.2); g = setPartParam(g, chassis, 'height', 0.2);
  r = addPart(g, 'wheel', { x: -0.9, y: -0.6 }); g = r.genome; const w1 = r.id;
  r = addPart(g, 'wheel', { x: 0.9, y: -0.6 }); g = r.genome; const w2 = r.id;
  g = setPartParam(g, w1, 'radius', 0.25); g = setPartParam(g, w2, 'radius', 0.25);
  for (const id of [chassis, w1, w2]) g = setPartParam(g, id, 'density', 120);
  const ch = g.parts.find((p) => p.id === chassis)!;
  const bl = { x: -0.5, y: -0.1 }, br = { x: 0.5, y: -0.1 };
  const c1 = connect(g, ctx, 'revolute', { ref: { part: chassis }, anchor: bl }, { ref: { part: w1 }, anchor: { x: 0, y: 0 } })!;
  g = c1.genome;
  const c2 = connect(g, ctx, 'revolute', { ref: { part: chassis }, anchor: br }, { ref: { part: w2 }, anchor: { x: 0, y: 0 } })!;
  g = c2.genome;
  void ch;
  g = setMotor(g, c1.id, true, { kind: 'constant', maxTorque: 60, maxSpeed: 8 });
  g = setMotor(g, c2.id, true, { controller: g.controllers[0].id, maxTorque: 60, maxSpeed: 8 });
  return g;
}

describe('workshop operations', () => {
  it('builds a valid 2-wheel cart', () => {
    const g = buildCart();
    expect(errors(g)).toEqual([]);
    expect(g.parts).toHaveLength(3);
    expect(g.joints.every((j) => j.kind === 'revolute' && j.motor)).toBe(true);
    // wheels were snapped onto the chassis anchors
    const w = g.parts.find((p) => p.kind === 'wheel')!;
    expect(w.y).toBeCloseTo(0, 6);
  });
  it('connect moves the other assembly, not a closed loop', () => {
    const g = buildCart();
    const [, w1, w2] = g.parts.map((p) => p.id);
    // a weld between the two wheels: same assembly → nothing moves
    const r = connect(g, ctx, 'distance', { ref: { part: w1 }, anchor: { x: 0, y: 0 } }, { ref: { part: w2 }, anchor: { x: 0, y: 0 } })!;
    expect(r.moved).toEqual([]);
    expect(r.genome.joints.at(-1)).toMatchObject({ kind: 'distance', length: 1 });
    expect(connect(g, ctx, 'weld', { ref: { part: w1 }, anchor: { x: 0, y: 0 } }, { ref: { part: w1 }, anchor: { x: 0, y: 0 } })).toBeNull();
  });
  it('resizing a beam keeps the far end and scales anchors', () => {
    let g = createEmptyGenome('b');
    const a = addPart(g, 'beam', { x: 0, y: 0 }); g = a.genome;
    const b = addPart(g, 'beam', { x: 0.6, y: 0 }); g = b.genome;
    g = connect(g, ctx, 'revolute', { ref: { part: a.id }, anchor: { x: 0.3, y: 0 } }, { ref: { part: b.id }, anchor: { x: -0.3, y: 0 } })!.genome;
    const before = endpointBuild(g, ctx, { ref: { part: a.id }, anchor: g.joints[0].anchorA })!;
    const r = resizePart(g, a.id, 'end-a', { x: -0.7, y: 0 });
    const pa = r.parts.find((p) => p.id === a.id)!;
    expect(pa.kind === 'beam' && pa.length).toBeCloseTo(1.0, 5);
    const after = endpointBuild(r, ctx, { ref: { part: a.id }, anchor: r.joints[0].anchorA })!;
    expect(after.x).toBeCloseTo(before.x, 5); // the joint end (end-b) did not move
  });
  it('rotate/move keep rigid relations inside an assembly', () => {
    const g = buildCart();
    const asm = assemblyOf(g, [g.parts[0].id]);
    expect(asm.size).toBe(3);
    const moved = moveParts(g, asm, { x: 0.1, y: 0.05 });
    expect(errors(moved)).toEqual([]);
    const rot = rotateParts(g, asm, { x: 0, y: 0 }, 0.05);
    expect(errors(rot).filter((e) => e.code === 'joint-mismatch')).toEqual([]);
  });
  it('mirror keeps the cart valid and reverses x', () => {
    const g = buildCart();
    const ids = g.parts.map((p) => p.id);
    const m = mirrorParts(g, ids);
    expect(errors(m)).toEqual([]);
    const cam = createEmptyGenome('c');
    let h = addPart(cam, 'plate', { x: 0, y: 0 }).genome;
    const c = addPart(h, 'cam', { x: 0.5, y: 0.2 }); h = c.genome;
    h = connect(h, ctx, 'revolute', { ref: { part: 'p1' }, anchor: { x: 0.2, y: 0.1 } }, { ref: { part: c.id }, anchor: { x: 0.05, y: 0.02 } })!.genome;
    expect(errors(mirrorParts(h, ['p1', c.id])).filter((e) => e.code === 'joint-mismatch')).toEqual([]);
  });
  it('duplicate copies internal joints; delete prunes references', () => {
    let g = buildCart();
    const d = duplicateParts(g, g.parts.map((p) => p.id), { x: 0, y: 0.6 });
    expect(d.genome.parts).toHaveLength(6);
    expect(d.genome.joints).toHaveLength(4);
    g = d.genome;
    const s = addSensor(g, 'jointAngle', g.joints[0].id); g = s.genome;
    const gear = addGear(g, g.joints[0].id, g.joints[1].id, -2)!; g = gear.genome;
    const del = deleteItems(g, [{ kind: 'part', id: g.parts[0].id }]);
    expect(del.joints.some((j) => 'part' in j.a && j.a.part === g.parts[0].id)).toBe(false);
    expect(del.gears).toHaveLength(0);
    expect(del.sensors).toHaveLength(0);
    expect(errors(deleteItems(g, d.ids.map((id) => ({ kind: 'part' as const, id })))).length).toBe(0);
  });
  it('align / distribute', () => {
    let g = createEmptyGenome('a');
    for (const x of [0, 0.3, 1.2]) g = addPart(g, 'wheel', { x, y: x }).genome;
    const ids = g.parts.map((p) => p.id);
    const al = alignParts(g, ids, 'bottom');
    expect(new Set(al.parts.map((p) => p.y)).size).toBe(1);
    const di = distributeParts(g, ids, 'x');
    expect(di.parts[1].x).toBeCloseTo(0.6, 6);
  });
  it('joint endpoints snap to attachment points and mounts', () => {
    const g = buildCart();
    const targets = snapTargets(g, ctx);
    expect(targets.length).toBeGreaterThan(10);
    const p = g.parts[0];
    const a = nearestAttachment(p, { x: p.x + 0.58, y: p.y + 0.09 });
    expect(a.name).toBe('corner-tr');
    const moved = setJointEndpoint(g, ctx, g.joints[0].id, 'a', { ref: { part: p.id }, anchor: { x: a.x, y: a.y } });
    // the wheel-side anchor follows to the same build point (still coincident)
    expect(errors(moved).filter((e) => e.code === 'joint-mismatch')).toEqual([]);
  });
  it('issue paths map to selections', () => {
    const g = buildCart();
    expect(selFromIssuePath(g, 'joints[1].motor.maxTorque')).toEqual({ kind: 'joint', id: g.joints[1].id });
    expect(selFromIssuePath(g, 'parts')).toBeNull();
  });
  it('repair fixes a broken design; export/import round-trip', () => {
    let g = buildCart();
    g = moveParts(g, [g.parts[1].id], { x: 0.3, y: 0 }); // break a joint
    expect(hasErrors(genomeOps.validate(g, ctx))).toBe(true);
    const fixed = genomeOps.repair(g, ctx, new Rng(1))!;
    expect(hasErrors(genomeOps.validate(fixed, ctx))).toBe(false);
    const back = importGenomeJson(exportGenomeJson(fixed));
    expect(back.ok).toBe(true);
    expect(parseGenome(back.genome).genome).toEqual(fixed);
  });
});

describe('workshop store (undo/redo across everything)', () => {
  it('records edits, gestures and selection', () => {
    const st = createWorkshopStore();
    st.getState().setChallenge(sprint);
    st.getState().addPart('plate', { x: 0, y: 0 });
    st.getState().addPart('wheel', { x: 1, y: 0 });
    expect(st.getState().history.present.parts).toHaveLength(2);
    const id = st.getState().history.present.parts[1].id;
    st.getState().beginGesture();
    for (let i = 1; i <= 5; i++) st.getState().transient((g) => moveParts(g, [id], { x: 0.01, y: 0 }));
    st.getState().endGesture();
    expect(st.getState().history.present.parts[1].x).toBeCloseTo(1.05);
    st.getState().undo();
    expect(st.getState().history.present.parts[1].x).toBeCloseTo(1);
    st.getState().undo();
    expect(st.getState().history.present.parts).toHaveLength(1);
    st.getState().redo(); st.getState().redo();
    expect(st.getState().history.present.parts[1].x).toBeCloseTo(1.05);
    st.getState().select([{ kind: 'part', id }]);
    st.getState().deleteSelection();
    expect(st.getState().history.present.parts).toHaveLength(1);
    expect(st.getState().selection).toEqual([]);
  });
});
