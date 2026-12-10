/**
 * aggregate — turn raw per-cell results (`*.runs.jsonl`) into the summary JSON
 * used by the docs: final-fitness statistics, mean ± std best-so-far curves on
 * a common evaluation grid, Mann–Whitney U tests (vs random and all pairs,
 * Holm-corrected), improvement over generation 0, diversity / coverage,
 * topology trajectories and operator statistics.
 *
 *   npx tsx scripts/experiments/aggregate.ts docs/experiments/main.runs.jsonl docs/experiments/main.json
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { mannWhitneyU, mean, median, std } from '../../src/evolution';
import { bestAt, operatorClass, readCells, type CellResult } from './lib';

const r4 = (x: number) => (Number.isFinite(x) ? Math.round(x * 1e4) / 1e4 : null);
const r6 = (x: number) => (Number.isFinite(x) ? Math.round(x * 1e6) / 1e6 : null);

function holm(ps: number[]): number[] {
  const order = ps.map((_, i) => i).sort((x, y) => ps[x] - ps[y]);
  const adj = new Array<number>(ps.length).fill(1);
  let run = 0;
  order.forEach((idx, k) => { run = Math.max(run, Math.min(1, ps[idx] * (ps.length - k))); adj[idx] = run; });
  return adj;
}

export function summarize(cells: CellResult[]) {
  const challenges = [...new Set(cells.map((c) => c.challenge))];
  const algorithms = [...new Set(cells.map((c) => c.algorithm))];
  const out: Record<string, unknown> = {};
  for (const ch of challenges) {
    const cc = cells.filter((c) => c.challenge === ch);
    const budget = cc[0].budget, pop = cc[0].pop;
    const nGrid = 24;
    const grid = Array.from({ length: nGrid + 1 }, (_, i) => Math.round(pop + ((budget - pop) * i) / nGrid));
    const algs: Record<string, unknown> = {};
    const finalsBy: Record<string, number[]> = {};
    for (const al of algorithms) {
      const rs = cc.filter((c) => c.algorithm === al).sort((x, y) => x.seed - y.seed);
      if (!rs.length) continue;
      const finals = rs.map((r) => r.finalBest);
      finalsBy[al] = finals;
      const gen0 = rs.map((r) => r.gen0Best);
      const last = rs.map((r) => r.gens[r.gens.length - 1]);
      // operator statistics (all generations after init)
      const ops: Record<string, { births: number; improved: number; topoChanged: number; valid: number }> = {};
      const classes: Record<string, { births: number; improved: number; topoChanged: number; valid: number }> = {};
      for (const r of rs) for (const g of r.gens.slice(1)) for (const [op, s] of Object.entries(g.ops)) {
        const o = (ops[op] ??= { births: 0, improved: 0, topoChanged: 0, valid: 0 });
        const k = operatorClass(op);
        const cl = (classes[(k.crossover ? 'crossover+' : '') + k.cls] ??= { births: 0, improved: 0, topoChanged: 0, valid: 0 });
        for (const t of [o, cl]) { t.births += s.births; t.improved += s.improved; t.topoChanged += s.topoChanged; t.valid += s.valid; }
      }
      // trajectories only over generations reached by every seed (no small-n tail)
      const nG = Math.min(...rs.map((r) => r.gens.length));
      const traj = (f: (g: CellResult['gens'][number]) => number) => Array.from({ length: nG }, (_, i) => r4(mean(rs.filter((r) => r.gens[i]).map((r) => f(r.gens[i])))));
      const champs = rs.map((r) => r.champion).filter((c): c is NonNullable<typeof c> => !!c);
      algs[al] = {
        seeds: rs.map((r) => r.seed),
        finals: finals.map(r6), mean: r6(mean(finals)), std: r6(std(finals, true)), median: r6(median(finals)),
        min: r6(Math.min(...finals)), max: r6(Math.max(...finals)),
        successRate: r4(rs.filter((r) => r.success).length / rs.length),
        gen0: gen0.map(r6), gen0Mean: r6(mean(gen0)),
        improvementMean: r6(mean(finals.map((f, i) => f - gen0[i]))),
        improvementStd: r6(std(finals.map((f, i) => f - gen0[i]), true)),
        runsImproved: finals.filter((f, i) => f > gen0[i] + 1e-9).length,
        meanCurve: grid.map((e) => { const v = rs.map((r) => bestAt(r.curve, e)).filter(Number.isFinite); return { evaluations: e, mean: r6(mean(v)), std: r6(std(v, true)) }; }),
        coverageFinal: r4(mean(last.map((g) => g.coverageCum))),
        behDivMean: r4(mean(rs.map((r) => mean(r.gens.map((g) => g.behDiv))))),
        distinctSigsPerGenMean: r4(mean(rs.map((r) => mean(r.gens.map((g) => g.distinctSigs / g.n))))),
        validFracMean: r4(mean(rs.map((r) => mean(r.gens.map((g) => g.validFrac))))),
        championSignatures: champs.map((c) => c.sig),
        distinctChampionSignatures: new Set(champs.map((c) => c.sig)).size,
        championsNotInGen0: champs.filter((c) => !c.inGen0).length,
        championsDifferFromRoots: champs.filter((c) => !c.rootSigs.includes(c.sig)).length,
        championTopology: {
          parts: r4(mean(champs.map((c) => c.topo.parts))), joints: r4(mean(champs.map((c) => c.topo.joints))),
          motors: r4(mean(champs.map((c) => c.topo.motors))), loops: r4(mean(champs.map((c) => c.topo.loops))),
        },
        championLineageTopoChangesMean: r4(mean(champs.map((c) => c.lineageTopoChanges))),
        championLineageDepthMean: r4(mean(champs.map((c) => c.lineageDepth))),
        trajectory: {
          parts: traj((g) => g.parts), joints: traj((g) => g.joints), motors: traj((g) => g.motors), loops: traj((g) => g.loops),
          gears: traj((g) => g.gears), distinctSigFrac: traj((g) => g.distinctSigs / g.n), behDiv: traj((g) => g.behDiv),
          coverage: traj((g) => g.coverageCum), validFrac: traj((g) => g.validFrac),
        },
        operators: ops, operatorClasses: classes,
        wallSecondsMean: r4(mean(rs.map((r) => r.wallMs / 1000))),
      };
    }
    const vsRandom: Record<string, unknown> = {};
    if (finalsBy.random) {
      const others = Object.keys(finalsBy).filter((k) => k !== 'random');
      const tests = others.map((k) => mannWhitneyU(finalsBy[k], finalsBy.random));
      const adj = holm(tests.map((t) => t.p));
      others.forEach((k, i) => { vsRandom[k] = { u: tests[i].u, p: r6(tests[i].p), pHolm: r6(adj[i]), a12: r4(tests[i].a12), method: tests[i].method }; });
    }
    const keys = Object.keys(finalsBy);
    const pairs: { a: string; b: string; p: number; a12: number }[] = [];
    for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) {
      const t = mannWhitneyU(finalsBy[keys[i]], finalsBy[keys[j]]);
      pairs.push({ a: keys[i], b: keys[j], p: t.p, a12: t.a12 });
    }
    const padj = holm(pairs.map((p) => p.p));
    out[ch] = {
      budget, pop, grid, algorithms: algs, vsRandom,
      pairwise: pairs.map((p, i) => ({ a: p.a, b: p.b, p: r6(p.p), pHolm: r6(padj[i]), a12: r4(p.a12) })),
    };
  }
  return out;
}

export function aggregate(cells: CellResult[], outPath: string, command: string): void {
  const s = {
    command,
    note: 'Generated by scripts/experiments/aggregate.ts from the sibling .runs.jsonl (raw per-run data). finalBest = best-ever fitness after ≤ budget evaluations.',
    platform: { node: process.version, arch: process.arch, platform: process.platform },
    setup: {
      challenges: [...new Set(cells.map((c) => c.challenge))], algorithms: [...new Set(cells.map((c) => c.algorithm))],
      seeds: [...new Set(cells.map((c) => c.seed))], pop: cells[0]?.pop, budget: cells[0]?.budget, robust: cells[0]?.robust, config: cells[0]?.config ?? {},
    },
    results: summarize(cells),
  };
  writeFileSync(outPath, JSON.stringify(s, null, 1));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [jsonl, outPath] = process.argv.slice(2);
  const cells = [...readCells(jsonl).values()];
  // keep the original experiment command when re-aggregating an existing summary
  let command = `npx tsx scripts/experiments/aggregate.ts ${jsonl} ${outPath}`;
  if (existsSync(outPath)) { try { command = JSON.parse(readFileSync(outPath, 'utf8')).command ?? command; } catch { /* keep default */ } }
  aggregate(cells, outPath, command);
  console.log(`wrote ${outPath} (${cells.length} cells)`);
}
