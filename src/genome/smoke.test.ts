import { it } from 'vitest';
import { Rng } from '../core';
import { genomeOps, validate, MODULE_BUILDERS, MODULE_KINDS, createEmptyGenome, motorCount, repair } from './index';
import { openContext, randomContext } from './testkit';
it('smoke', () => {
  const out: Record<string, unknown> = {};
  const ctx = openContext();
  const counts: number[] = []; let motors = 0;
  const kinds: Record<string, number> = {};
  for (let s = 0; s < 200; s++) {
    const g = genomeOps.random(ctx, new Rng(s));
    counts.push(g.parts.length); if (motorCount(g)) motors++;
    for (const j of g.joints) kinds[j.kind] = (kinds[j.kind] ?? 0) + 1;
  }
  out.partHist = counts.reduce((h: Record<number, number>, c) => { h[c] = (h[c] ?? 0) + 1; return h; }, {});
  out.motorFrac = motors / 200; out.jointKinds = kinds;
  // operator applicability
  const ops: Record<string, [number, number]> = {};
  for (let s = 0; s < 100; s++) {
    const c2 = s % 2 ? ctx : randomContext(s);
    const rng = new Rng(s + 1000);
    const g = genomeOps.random(c2, rng);
    for (const name of genomeOps.mutationOperators()) {
      const r = genomeOps.applyOperator(name, g, c2, rng, 0.6);
      ops[name] = ops[name] ?? [0, 0];
      ops[name][r ? 0 : 1]++;
      if (r) { const e = validate(r, c2).filter((i) => i.severity === 'error'); if (e.length) out['bad:' + name] = e; }
    }
  }
  out.ops = ops;
  // module raw geometry
  const mods: Record<string, unknown> = {};
  for (const k of MODULE_KINDS) {
    const issues: Record<string, number> = {}; let built = 0, keptAll = 0;
    for (let s = 0; s < 30; s++) {
      const g = createEmptyGenome('x');
      const rng = new Rng(s);
      const res = MODULE_BUILDERS[k](g, ctx, rng, {});
      if (!res) continue;
      built++;
      for (const e of validate(g, ctx)) issues[e.code] = (issues[e.code] ?? 0) + 1;
      const r = repair(g, ctx, rng);
      if (r && r.parts.length === g.parts.length && r.joints.length === g.joints.length) keptAll++;
    }
    mods[k] = { built, keptAll, issues };
  }
  out.mods = mods;
  require('fs').writeFileSync('/tmp/claude-0/s/606538278241/scratchpad/smoke.json', JSON.stringify(out, null, 1));
});
