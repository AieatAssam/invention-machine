/**
 * challenge-lab — headless tool for authoring & verifying challenges.
 *
 *   npx tsx scripts/challenge-lab.ts <module.ts|file.json> [exportOrId] [options]
 *
 * Options: --gens N (default 15)  --pop N (default 32)  --seed S (default 1)
 *          --algo ga|es|novelty|map-elites|nsga2|random (default ga)
 *          --robust   --difficulty id   --json (machine-readable summary line)
 *          --empty    also score the "do nothing" case (no machine) via a null genome
 *
 * Prints: validation issues, then per-generation best/mean fitness, valid
 * fraction and success fraction, then the champion's objective breakdown,
 * metrics, penalties, integrity flags and topology. A good challenge shows:
 * finite fitness, a majority of random genomes valid, a spread of fitness in
 * generation 0 (not all identical), and improvement over generations.
 */
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_EVOLUTION_CONFIG, type ChallengeSpec, type AlgorithmId } from '../src/core';
import { validateChallenge } from '../src/challenge';
import { runHeadless, evaluateGenome } from '../src/runtime';
import { realRuntimeDeps } from '../src/runtime/deps.real';

const args = process.argv.slice(2);
const flag = (n: string, d?: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const has = (n: string) => args.includes(`--${n}`);
const positional = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--') && !['--robust', '--json', '--empty'].includes(args[i - 1])));
const [file, pick] = positional;
if (!file) { console.error('usage: challenge-lab <module.ts|file.json> [exportOrId] [--gens N --pop N --seed S --algo A --robust --json]'); process.exit(2); }

function isSpec(v: any): v is ChallengeSpec { return v && typeof v === 'object' && typeof v.id === 'string' && v.simulation && v.build; }
async function load(): Promise<ChallengeSpec[]> {
  if (file.endsWith('.json')) { const j = JSON.parse(readFileSync(file, 'utf8')); return j.challenges ?? [j]; }
  const mod = await import(pathToFileURL(resolve(file)).href);
  const out: ChallengeSpec[] = [];
  for (const v of Object.values(mod)) { if (isSpec(v)) out.push(v); else if (Array.isArray(v)) out.push(...v.filter(isSpec)); }
  return [...new Map(out.map((s) => [s.id, s])).values()];
}

const fmt = (n: number) => (Math.abs(n) >= 1e5 ? n.toExponential(2) : n.toFixed(4));
const specs = (await load()).filter((s) => !pick || s.id === pick);
if (!specs.length) { console.error('no matching challenge found'); process.exit(2); }
await realRuntimeDeps.initPhysics();
let failed = false;
for (const raw of specs) {
  console.log(`\n=== ${raw.id} — ${raw.title} ===`);
  const v = validateChallenge(raw);
  for (const i of v.issues) console.log(`  [${i.severity}] ${i.path}: ${i.message}${i.hint ? ` (${i.hint})` : ''}`);
  if (!v.ok || !v.spec) { console.log('  INVALID — skipping simulation'); failed = true; continue; }
  const spec = v.spec;
  const config = { ...DEFAULT_EVOLUTION_CONFIG, algorithm: (flag('algo', 'ga') as AlgorithmId), seed: Number(flag('seed', '1')), populationSize: Number(flag('pop', '32')) };
  const curve: number[] = [];
  const res = await runHeadless(realRuntimeDeps, spec, config, {
    generations: Number(flag('gens', '15')), robust: has('robust'), difficulty: flag('difficulty'),
    onReport: (r) => {
      curve.push(r.stats.bestEver);
      if (!has('json')) console.log(`  gen ${String(r.stats.generation).padStart(3)}  best ${fmt(r.stats.best)}  mean ${fmt(r.stats.mean)}  valid ${(r.stats.validFraction * 100).toFixed(0)}%  success ${(r.stats.successFraction * 100).toFixed(0)}%  parts ${r.stats.meanParts.toFixed(1)}`);
    },
  });
  const b = res.best;
  if (!b) { console.log('  no best individual'); failed = true; continue; }
  const r = b.result;
  console.log(`  evals ${res.evaluations}  wall ${(res.wallMs / 1000).toFixed(1)}s  (${(res.wallMs / res.evaluations).toFixed(0)} ms/eval)`);
  console.log(`  CHAMPION fitness ${fmt(r.fitness)} success=${r.score.success} valid=${r.valid} integrity=[${r.integrity}] dq=${r.score.disqualified?.id ?? '-'}`);
  console.log(`   objectives ${JSON.stringify(r.score.objectives, (_, x) => typeof x === 'number' ? +x.toFixed(3) : x)}`);
  console.log(`   normalized ${JSON.stringify(r.score.normalized, (_, x) => typeof x === 'number' ? +x.toFixed(3) : x)}`);
  console.log(`   metrics    ${JSON.stringify(r.score.metrics, (_, x) => typeof x === 'number' ? +x.toFixed(3) : x)}`);
  console.log(`   penalties  ${JSON.stringify(r.score.penalties)}`);
  console.log(`   topology   parts=${b.genome.parts.map((p) => p.kind).join(',')} joints=${b.genome.joints.map((j) => j.kind + ((j as any).motor ? '*' : '')).join(',')} gears=${b.genome.gears.length} sensors=${b.genome.sensors.length} mass=${r.physical.mass.toFixed(1)}kg energy=${r.physical.energyUsed.toFixed(1)}J`);
  if (has('empty')) {
    try {
      const e = evaluateGenome(realRuntimeDeps, spec, { formatVersion: 1, id: 'empty', parts: [], joints: [], gears: [], sensors: [], controllers: [], lineage: { parents: [], generation: 0, operator: 'manual' } }, { seed: 1 });
      console.log(`  EMPTY-MACHINE fitness ${fmt(e.fitness)} success=${e.score.success} valid=${e.valid}`);
    } catch (err) { console.log(`  EMPTY-MACHINE threw: ${err}`); }
  }
  if (has('json')) console.log(JSON.stringify({ id: spec.id, first: curve[0], last: curve[curve.length - 1], success: r.score.success, valid: r.valid, evals: res.evaluations, wallMs: res.wallMs }));
  if (!Number.isFinite(r.fitness)) failed = true;
}
process.exit(failed ? 1 : 0);
