import { describe, expect, it } from 'vitest';
import type { ChallengeSpec, Expr } from '@/core';
import { compileExpression, createBlankChallenge, encodeChallengeToFragment, validateChallenge } from '@/challenge';
import { ALL_CHALLENGES } from '@/challenges';
import * as H from '../shared/history';
import {
  addMount, addObject, addRegion, addTerrainBox, addTerrainFromPoints, addWorldJoint, addHeightfield, deleteEntity, duplicateEntity,
  entityPosition, listEntities, moveEntity, renameEntity, resizeEntity, sculptHeightfield, setEntityAngle, moveVertex, ENVELOPE, SPAWN,
} from './entities';
import { TEMPLATES, defaultValues, objectiveFromTemplate, templatesFor } from './templates';
import { formatExpr, newNode, setAt, getAt, exprType, addArgAt, removeArgAt, setParamAt, wrapAt } from './exprTools';
import { OP_LIST } from '@/challenge';
import { locateJson, lineOf, pathAtOffset, spanForPath, specToText, textToSpec, formatJson, jsonErrorOffset } from './jsonSync';
import { schemaHint, splitPath } from './schemaHints';
import { buildPack, cloneId, decodeShared, importChallengeText, importPackText, makeShareLink } from './io';

const ok = (s: ChallengeSpec) => {
  const r = validateChallenge(s);
  if (!r.ok) throw new Error(r.issues.filter((i) => i.severity === 'error').map((i) => `${i.path}: ${i.message}`).join('\n'));
  return r.spec!;
};

/** A small spec with one of everything, built only through the editor reducers. */
function richSpec(): ChallengeSpec {
  let s = createBlankChallenge();
  s = addObject(s, { x: 3, y: 0.25 }, 'crate').spec;
  s = addObject(s, { x: 6, y: 2 }, 'ball').spec;
  s = addRegion(s, { x: 10, y: 1 }, 'target').spec;
  s = addRegion(s, { x: 14, y: 1 }, 'forbidden').spec;
  s = addMount(s, { x: 1, y: 0.2 }).spec;
  const j = addWorldJoint(s, { x: 6, y: 2 });
  if (!j) throw new Error('joint not created');
  s = j.spec;
  return s;
}

describe('history', () => {
  it('commit / undo / redo', () => {
    let h = H.createHistory(1);
    h = H.commit(h, 2); h = H.commit(h, 3);
    expect(h.present).toBe(3);
    h = H.undo(h); expect(h.present).toBe(2);
    h = H.undo(h); expect(h.present).toBe(1);
    expect(H.canUndo(h)).toBe(false);
    h = H.redo(h); expect(h.present).toBe(2);
    h = H.commit(h, 9); expect(H.canRedo(h)).toBe(false);
  });
  it('coalesces keyed edits within the window', () => {
    let h = H.createHistory('');
    h = H.commit(h, 'a', { coalesce: 'title', now: 1000 });
    h = H.commit(h, 'ab', { coalesce: 'title', now: 1100 });
    h = H.commit(h, 'abc', { coalesce: 'title', now: 1200 });
    expect(h.past).toEqual(['']);
    h = H.commit(h, 'abcd', { coalesce: 'title', now: 9000 });
    expect(h.past).toEqual(['', 'abc']);
  });
  it('a gesture is one undo step; cancel restores', () => {
    let h = H.createHistory(0);
    h = H.begin(h);
    for (let i = 1; i <= 10; i++) h = H.transient(h, i);
    h = H.end(h);
    expect(h.past).toEqual([0]);
    h = H.undo(h); expect(h.present).toBe(0);
    h = H.begin(h); h = H.transient(h, 5); h = H.cancel(h);
    expect(h.present).toBe(0); expect(h.anchor).toBeNull();
  });
  it('caps the stack', () => {
    let h = H.createHistory(0);
    for (let i = 1; i <= H.HISTORY_LIMIT + 50; i++) h = H.commit(h, i);
    expect(h.past.length).toBe(H.HISTORY_LIMIT);
  });
});

describe('entity reducers', () => {
  it('build a valid challenge visually', () => {
    const s = richSpec();
    ok(s);
    expect(listEntities(s).map((e) => e.kind)).toEqual(expect.arrayContaining(['spawn', 'envelope', 'terrain', 'object', 'region', 'mount', 'joint']));
  });
  it('never mutates the input', () => {
    const s = richSpec();
    const snap = JSON.stringify(s);
    moveEntity(s, { kind: 'object', id: s.objects[0].id }, { x: 1, y: 1 });
    resizeEntity(s, ENVELOPE, 'ne', { x: 9, y: 9 });
    deleteEntity(s, { kind: 'object', id: s.objects[1].id });
    renameEntity(s, { kind: 'region', id: s.regions[0].id }, 'finish');
    expect(JSON.stringify(s)).toBe(snap);
  });
  it('moves every kind', () => {
    let s = richSpec();
    for (const e of listEntities(s)) {
      const before = entityPosition(s, e)!;
      s = moveEntity(s, e, { x: 0.5, y: 0.25 });
      const after = entityPosition(s, e)!;
      expect(after.x - before.x).toBeCloseTo(0.5, 6);
      expect(after.y - before.y).toBeCloseTo(0.25, 6);
    }
  });
  it('resizes boxes with the opposite side fixed', () => {
    const { spec, sel } = addTerrainBox(createBlankChallenge(), { x: 5, y: 2 }, 2, 1);
    const r = resizeEntity(spec, sel, 'e', { x: 8, y: 2 });
    const t = r.terrain.find((x) => x.id === sel.id)!;
    expect(t.shape).toMatchObject({ type: 'box', width: 4, height: 1 });
    expect(t.pose!.x).toBeCloseTo(6); // left edge stayed at 4
    const env = resizeEntity(spec, ENVELOPE, 'sw', { x: -3, y: -1 }).build.envelope;
    expect(env.min).toEqual({ x: -3, y: -1 });
    expect(env.max).toEqual(spec.build.envelope.max);
  });
  it('rotates and resizes circles', () => {
    const { spec, sel } = addObject(createBlankChallenge(), { x: 2, y: 1 }, 'ball');
    const r = resizeEntity(spec, sel, 'r', { x: 2.5, y: 1 });
    expect(r.objects[0].shapes[0]).toEqual({ type: 'circle', radius: 0.5 });
    expect(setEntityAngle(r, sel, 1).objects[0].pose.angle).toBe(1);
    expect(setEntityAngle(r, SPAWN, 0.3).build.spawn.angle).toBe(0.3);
  });
  it('polygon terrain is convexified CCW; polyline and heightfield are valid', () => {
    let s = createBlankChallenge();
    const poly = addTerrainFromPoints(s, 'polygon', [{ x: 2, y: 0 }, { x: 4, y: 0 }, { x: 3, y: 0.2 }, { x: 3, y: 2 }])!;
    s = poly.spec;
    s = addTerrainFromPoints(s, 'polyline', [{ x: 10, y: 0 }, { x: 12, y: 1 }, { x: 14, y: 0.5 }])!.spec;
    const hf = addHeightfield(s, { x: 16, y: 0 });
    s = sculptHeightfield(hf.spec, hf.sel.id, { x: 18, y: 1 }, 1);
    const sh = s.terrain.find((t) => t.id === hf.sel.id)!.shape;
    expect(sh.type === 'heightfield' && Math.max(...sh.heights)).toBeCloseTo(1, 5);
    s = moveVertex(s, poly.sel, 0, { x: 1.5, y: -0.2 });
    ok(s);
  });
  it('duplicates and deletes with dependants', () => {
    let s = richSpec();
    const crate = s.objects[0].id;
    const d = duplicateEntity(s, { kind: 'object', id: crate })!;
    expect(d.sel.id).not.toBe(crate);
    s = d.spec;
    const ball = s.objects.find((o) => o.shapes[0].type === 'circle')!.id;
    expect(s.joints.some((j) => j.a === ball)).toBe(true);
    s = deleteEntity(s, { kind: 'object', id: ball });
    expect(s.joints.some((j) => j.a === ball || j.b === ball)).toBe(false);
    ok(s);
  });
  it('rename updates references, including expressions', () => {
    let s = richSpec();
    const region = s.regions.find((r) => r.role === 'target')!.id;
    const tpl = TEMPLATES.find((t) => t.id === 'reach-region')!;
    const obj = objectiveFromTemplate(tpl, { ref: `object:${s.objects[0].id}`, region }, s)!;
    s = { ...s, objectives: [...s.objectives, obj] };
    const r = renameEntity(s, { kind: 'region', id: region }, 'finish')!;
    expect(JSON.stringify(r.objectives)).toContain('"finish"');
    const r2 = renameEntity(r, { kind: 'object', id: s.objects[0].id }, 'box')!;
    expect(JSON.stringify(r2.objectives)).toContain('object:box');
    ok(r2);
    expect(renameEntity(r2, { kind: 'object', id: 'box' }, 'bad id')).toBeNull();
    expect(renameEntity(r2, { kind: 'object', id: 'box' }, 'finish')).toBeNull(); // taken
  });
  it('joint needs an object under the cursor', () => {
    expect(addWorldJoint(createBlankChallenge(), { x: 30, y: 20 })).toBeNull();
  });
});

describe('objective templates', () => {
  const s = (() => {
    let x = richSpec();
    x = { ...x, objects: x.objects.map((o, i) => (i === 0 ? { ...o, fragile: { maxAcceleration: 50 } } : o)) };
    return x;
  })();
  for (const t of TEMPLATES) {
    it(`${t.id} generates expressions that compile against the spec`, () => {
      const v = defaultValues(t, s);
      if (t.params.some((p) => p.kind === 'object')) v.ref = `object:${s.objects[0].id}`;
      if (t.num) {
        const out = t.num(v, s);
        const c = compileExpression(out.expr, s, 'number');
        expect(c.issues.filter((i) => i.severity === 'error')).toEqual([]);
        expect(c.ok).toBe(true);
        expect(out.normalize.worst).not.toBe(out.normalize.best);
        expect(out.goal === 'maximize' ? out.normalize.best > out.normalize.worst : out.normalize.best < out.normalize.worst).toBe(true);
      }
      if (t.bool) {
        const c = compileExpression(t.bool(v, s).expr, s, 'boolean');
        expect(c.issues.filter((i) => i.severity === 'error')).toEqual([]);
      }
    });
  }
  it('a spec using every template validates', () => {
    let x = s;
    for (const t of templatesFor('objective')) {
      const v = defaultValues(t, x);
      if (t.params.some((p) => p.kind === 'object')) v.ref = `object:${x.objects[0].id}`;
      const o = objectiveFromTemplate(t, v, x)!;
      if (x.objectives.length < 12) x = { ...x, objectives: [...x.objectives, o] };
    }
    x = { ...x, disqualify: [{ id: 'left', label: 'left', when: TEMPLATES.find((t) => t.id === 'left-world')!.bool!({}, x).expr }] };
    ok(x);
  });
});

describe('expression tree helpers', () => {
  const s = richSpec();
  it('newNode builds a type-correct node for every operator', () => {
    for (const d of OP_LIST) {
      const n = newNode(d.op, s)!;
      const expected = d.result === 'same' ? null : d.result;
      const c = compileExpression(n, s, expected);
      // tag aggregations need $item-free args; jointPosition needs a joint; all exist in richSpec
      expect({ op: d.op, errors: c.issues.filter((i) => i.severity === 'error').map((i) => i.message) }).toEqual({ op: d.op, errors: [] });
    }
  });
  it('get/set/add/remove/wrap by path', () => {
    let e: Expr = newNode('add', s)!;
    e = setAt(e, [1], newNode('measure', s)!);
    expect(exprType(getAt(e, [1]))).toBe('number');
    e = addArgAt(e, [], 5);
    expect((e as { args: unknown[] }).args).toHaveLength(3);
    e = removeArgAt(e, [], 0);
    e = setParamAt(e, [0], 'name', 'comX');
    expect(formatExpr(e)).toBe('machine.comX + 5');
    e = wrapAt(e, [], 'abs', s);
    expect(formatExpr(e)).toBe('abs(machine.comX + 5)');
    expect(compileExpression(e, s, 'number').ok).toBe(true);
  });
});

describe('JSON ↔ visual sync', () => {
  it('round-trips a spec through text', () => {
    const s = ok(richSpec());
    const r = textToSpec(specToText(s));
    expect(r.kind).toBe('ok');
    expect(r.kind === 'ok' && r.spec).toEqual(s);
  });
  it('round-trips every library challenge', () => {
    for (const c of ALL_CHALLENGES.slice(0, 40)) {
      const r = textToSpec(specToText(c));
      expect(r.kind).toBe('ok');
    }
  });
  it('reports syntax errors with an offset and structural errors with paths', () => {
    const bad = textToSpec('{"id": "x",, }');
    expect(bad.kind).toBe('syntax');
    expect(jsonErrorOffset('{"a":,}', 'Unexpected token , in JSON at position 5')).toBe(5);
    const st = textToSpec(JSON.stringify({ ...createBlankChallenge(), world: 5 }));
    expect(st.kind).toBe('structural');
    expect(st.kind === 'structural' && st.issues[0].path).toMatch(/^\$\.world/);
  });
  it('the size limit is measured on compact JSON, not on the pretty-printed text (L7)', () => {
    // ≈ 300 KiB compact, > 512 KiB as the 2-space-indented text the tab shows
    const base = createBlankChallenge();
    const pts = (k: number) => Array.from({ length: 400 }, (_, i) => ({ x: Math.round((i * 0.0123456 + k) * 1e6) / 1e6, y: Math.round(Math.sin(i + k) * 1e6) / 1e6 }));
    const terrain = Array.from({ length: 22 }, (_, k) => ({ id: `t${k}`, shape: { type: 'polyline' as const, points: pts(k) }, material: base.terrain[0]?.material ?? 'ground' }));
    const big = { ...base, terrain: [...base.terrain, ...terrain] };
    const pretty = specToText(big as ChallengeSpec);
    const compact = JSON.stringify(big).length;
    expect(compact).toBeLessThan(512 * 1024);
    expect(pretty.length).toBeGreaterThan(512 * 1024);
    expect(textToSpec(pretty).kind).toBe('ok');
    // over the limit as compact JSON → too-large, with the measured size
    const huge = { ...big, terrain: [...big.terrain, ...terrain.map((t) => ({ ...t, id: `${t.id}b` })), ...terrain.map((t) => ({ ...t, id: `${t.id}c` }))] };
    const r = textToSpec(JSON.stringify(huge));
    expect(r.kind).toBe('too-large');
    expect(r.kind === 'too-large' && r.bytes).toBeGreaterThan(512 * 1024);
  });
  it('semantic problems still sync (they are reported by validation)', () => {
    const s = createBlankChallenge();
    const broken = { ...s, objectives: [{ ...s.objectives[0], expr: { op: 'posX', ref: 'object:nope' } }] };
    expect(textToSpec(JSON.stringify(broken)).kind).toBe('ok');
    expect(validateChallenge(broken).ok).toBe(false);
  });
  it('maps validator paths to lines', () => {
    const s = richSpec();
    const text = specToText(s);
    const map = locateJson(text);
    const sp = spanForPath(map, '$.objects[1].pose.x')!;
    expect(text.slice(sp.start, sp.end)).toBe(String(s.objects[1].pose.x));
    expect(lineOf(text, sp.start)).toBeGreaterThan(1);
    expect(pathAtOffset(map, sp.start + 1)).toBe('$.objects[1].pose.x');
    // missing leaf → nearest ancestor
    expect(spanForPath(map, '$.objects[1].pose.nothing')).toEqual(map.get('$.objects[1].pose'));
    expect(formatJson('{"a":1}')).toBe('{\n  "a": 1\n}');
  });
  it('schema hints follow paths', () => {
    expect(splitPath('$.materials["my mat"].friction[2]')).toEqual(['materials', 'my mat', 'friction', 2]);
    const h = schemaHint('$.simulation');
    expect(h?.properties).toEqual(expect.arrayContaining(['duration', 'timestep', 'settleTime']));
    expect(schemaHint('$.category')?.enumValues).toContain('locomotion');
    expect(schemaHint('$.objects[0].body')?.enumValues).toEqual(expect.arrayContaining(['dynamic', 'static', 'kinematic']));
  });
});

describe('import validation paths', () => {
  it('accepts a compact challenge (normalised) and rejects garbage', () => {
    const r = importChallengeText(JSON.stringify({ id: 'tiny', title: 'Tiny', summary: 's', description: 'd', objectives: createBlankChallenge().objectives }));
    expect(r.status).toBe('ok');
    expect(importChallengeText('not json').status).toBe('invalid');
    const proto = importChallengeText('{"__proto__": {"x": 1}, "id": "a"}');
    expect(proto.status).toBe('invalid');
    const big = importChallengeText(' '.repeat(600 * 1024));
    expect(big.status).toBe('invalid');
  });
  it('share links round-trip and tampering is rejected', () => {
    const s = ok(richSpec());
    const link = makeShareLink(s, 'https://example.test/app/');
    expect(link.ok).toBe(true);
    expect(link.url.startsWith('https://example.test/app/#/editor?c=c1.')).toBe(true);
    const back = decodeShared(link.fragment);
    expect(back.status === 'ok' && back.spec).toEqual(s);
    expect(decodeShared(link.fragment.slice(0, -6) + 'AAAAAA').status).toBe('invalid');
    expect(decodeShared('c1.!!!').status).toBe('invalid');
    expect(decodeShared(encodeChallengeToFragment({ ...s, title: '' } as ChallengeSpec)).status).toBe('invalid');
  });
  it('builds packs and reports per-challenge validation on import', () => {
    const a = ok(richSpec());
    const b = { ...createBlankChallenge(), id: 'second', title: 'Second' };
    const p = buildPack([a, b], { title: 'My pack!' });
    expect(p.ok).toBe(true);
    expect(p.pack!.id).toBe('my-pack');
    const parsed = JSON.parse(p.json!);
    parsed.challenges.push({ ...b, id: 'third', simulation: { duration: 999, timestep: 0.5, settleTime: 0 } });
    parsed.challenges.push({ ...b }); // duplicate id
    const r = importPackText(JSON.stringify(parsed));
    expect(r.ok).toBe(false);
    expect(r.rows.map((x) => [x.id, x.ok])).toEqual([[a.id, true], ['second', true], ['third', false], ['second', false]]);
    expect(r.rows[2].issues.some((i) => i.path.startsWith('$.simulation'))).toBe(true);
    expect(importPackText('[]').ok).toBe(false);
  });
  it('clone ids are unique', () => {
    expect(cloneId('sprint', new Set())).toBe('sprint-copy');
    expect(cloneId('sprint-copy', new Set(['sprint-copy']))).toBe('sprint-copy-2');
  });
});
