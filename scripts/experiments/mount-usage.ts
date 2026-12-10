/**
 * mount-usage — how often RANDOM (generation-0) genomes use the challenge's
 * mounts, and how often they are valid in real physics.
 *
 *   npx tsx scripts/experiments/mount-usage.ts --label before|after [--n 200] [--ids a,b,c] [--out file.json]
 *   npx tsx scripts/experiments/mount-usage.ts --label after --files docs/examples/trace-circle.json
 *   npx tsx scripts/experiments/mount-usage.ts --compare [--out file.json]
 *
 * For every mount-bearing challenge of the built-in library (plus a few
 * mount-free reference challenges and every challenge whose build envelope
 * touches scenery), N random genomes are generated with the real genome
 * operators from the real GenomeContext (runtime genomeContextFor) and
 * evaluated with the real runtime (evaluateGenome, Rapier2D) on a shortened
 * run (settle 0.1 s, scored 0.3 s — enough for the initial-placement and
 * integrity checks). Reported per challenge:
 *   valid    fraction valid in physics (EvalResult.valid)
 *   m1       fraction with ≥1 joint onto a mount
 *   m2site   fraction whose machine connects ≥2 distinct mount SITES (an object, or one ground mount)
 *            within one assembly — e.g. input↔output shaft, left↔right abutment
 *   m2body   fraction connecting ≥2 distinct mount BODIES (ground counts once)
 * Results are stored under the label in the JSON file so "before" and "after"
 * runs can be compared with --compare.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { Rng, type ChallengeSpec, type Genome, type GenomeContext, type MountSpec } from '../../src/core';
import { validateChallenge } from '../../src/challenge';
import { ALL_CHALLENGES } from '../../src/challenges/index';
import { genomeOps } from '../../src/genome';
import { evaluateGenome, genomeContextFor } from '../../src/runtime';
import { realRuntimeDeps } from '../../src/runtime/deps.real';

const args = process.argv.slice(2);
const flag = (n: string, d?: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const has = (n: string) => args.includes(`--${n}`);
const OUT = flag('out', 'docs/experiments/mount-usage.json')!;
const N = Number(flag('n', '200'));
const label = flag('label', 'after')!;
/** Mount-free references whose validity must not drop. */
const REFERENCE_IDS = ['sprint', 'loco-rough', 'loco-stairs', 'loco-slope'];

export interface Row {
  id: string; category: string; mounts: number; sites: number; keepOut: number;
  n: number; valid: number; genomeValid: number; m1: number; m2site: number; m2body: number; ms: number;
  reasons: Record<string, number>;
}

/** Mount "site": the object a mount rides on, or the individual ground mount. */
const siteOf = (m: MountSpec) => (m.on === 'ground' ? `ground:${m.id}` : `object:${m.on}`);
const bodyOf = (m: MountSpec) => (m.on === 'ground' ? 'ground' : `object:${m.on}`);

/** Largest number of distinct mount sites / bodies reached by one kinematic chain (parts linked by joints, gear couplings or rolling contact; mounts NOT merged). */
export function mountReach(g: Genome, ctx: GenomeContext): { any: boolean; sites: number; bodies: number } {
  const mounts = new Map(ctx.mounts.map((m) => [m.id, m]));
  const parent = new Map<string, string>();
  const find = (x: string): string => { let r = x; while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!; return r; };
  for (const p of g.parts) parent.set(p.id, p.id);
  const mountEdges: { part: string; m: MountSpec }[] = [];
  for (const j of g.joints) {
    const a = 'part' in j.a ? j.a.part : null, b = 'part' in j.b ? j.b.part : null;
    if (a && b) { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra, rb); }
    else {
      const part = a ?? b, mid = 'mount' in j.a ? j.a.mount : 'mount' in j.b ? j.b.mount : null;
      const m = mid ? mounts.get(mid) : undefined;
      if (part && m) mountEdges.push({ part, m });
    }
  }
  const join = (x: string, y: string) => { const ra = find(x), rb = find(y); if (ra !== rb) parent.set(ra, rb); };
  // gear couplings and rolling contact between same-layer round parts also form a kinematic chain
  const jp = new Map(g.joints.map((j) => [j.id, [j.a, j.b].filter((r): r is { part: string } => 'part' in r).map((r) => r.part)]));
  for (const c of g.gears) for (const x of jp.get(c.jointA) ?? []) for (const y of jp.get(c.jointB) ?? []) join(x, y);
  const rad = (p: Genome['parts'][number]) => (p.kind === 'wheel' || p.kind === 'gear' || p.kind === 'weight' ? p.radius : p.kind === 'cam' ? p.baseRadius : 0);
  const round = g.parts.filter((p) => rad(p) > 0);
  for (let i = 0; i < round.length; i++) for (let k = i + 1; k < round.length; k++) {
    const p = round[i], q = round[k];
    if (p.layer === q.layer && Math.hypot(p.x - q.x, p.y - q.y) <= rad(p) + rad(q) + 0.005) join(p.id, q.id);
  }
  const sites = new Map<string, Set<string>>(), bodies = new Map<string, Set<string>>();
  for (const e of mountEdges) {
    const r = find(e.part);
    (sites.get(r) ?? sites.set(r, new Set()).get(r)!).add(siteOf(e.m));
    (bodies.get(r) ?? bodies.set(r, new Set()).get(r)!).add(bodyOf(e.m));
  }
  return {
    any: mountEdges.length > 0,
    sites: Math.max(0, ...[...sites.values()].map((s) => s.size)),
    bodies: Math.max(0, ...[...bodies.values()].map((s) => s.size)),
  };
}

function shortened(spec: ChallengeSpec): ChallengeSpec {
  return { ...spec, simulation: { ...spec.simulation, settleTime: Math.min(0.1, spec.simulation.settleTime), duration: Math.min(0.3, spec.simulation.duration) }, events: [] };
}

function measure(spec0: ChallengeSpec): Row {
  const v = validateChallenge(spec0);
  const spec = v.spec ?? spec0;
  const resolved = realRuntimeDeps.resolveChallenge(spec, { seed: 1, variationIndex: 0 });
  const ctx = genomeContextFor(resolved);
  const short = shortened(spec);
  const row: Row = {
    id: spec.id, category: spec.category, mounts: spec.mounts.length, sites: new Set(spec.mounts.map(siteOf)).size,
    keepOut: ctx.keepOut?.length ?? 0, n: N, valid: 0, genomeValid: 0, m1: 0, m2site: 0, m2body: 0, ms: 0, reasons: {},
  };
  const rng = new Rng(20261210);
  const t0 = performance.now();
  let genMs = 0;
  for (let i = 0; i < N; i++) {
    const tg = performance.now();
    const g = genomeOps.random(ctx, rng);
    genMs += performance.now() - tg;
    if (!genomeOps.validate(g, ctx).some((x) => x.severity === 'error')) row.genomeValid++;
    const reach = mountReach(g, ctx);
    if (reach.any) row.m1++;
    if (reach.sites >= 2) row.m2site++;
    if (reach.bodies >= 2) row.m2body++;
    const r = evaluateGenome(realRuntimeDeps, short, g, { seed: 1 });
    if (r.valid) row.valid++;
    else for (const f of r.integrity.length ? r.integrity : ['?']) row.reasons[f] = (row.reasons[f] ?? 0) + 1;
  }
  row.ms = Math.round(genMs / N * 10) / 10;
  void t0;
  return row;
}

const pct = (x: number, n: number) => `${Math.round((100 * x) / Math.max(1, n))}`.padStart(3);

function load(): Record<string, Record<string, Row>> {
  return existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : {};
}

function compare(): void {
  const db = load();
  const before = db.before ?? {}, after = db.after ?? {};
  const ids = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  console.log('| challenge | mounts/sites | keepOut | valid % (b→a) | ≥1 mount % | ≥2 sites % | ≥2 bodies % |');
  console.log('|---|---|---|---|---|---|---|');
  for (const id of ids) {
    const b = before[id], a = after[id];
    const r = a ?? b;
    const cell = (k: 'valid' | 'm1' | 'm2site' | 'm2body') => `${b ? pct(b[k], b.n) : ' – '} → ${a ? pct(a[k], a.n) : ' – '}`;
    console.log(`| ${id} | ${r.mounts}/${r.sites} | ${r.keepOut} | ${cell('valid')} | ${cell('m1')} | ${cell('m2site')} | ${cell('m2body')} |`);
  }
  const mean = (rows: Row[], k: 'valid' | 'm1' | 'm2site' | 'm2body') => rows.length ? Math.round(100 * rows.reduce((s, r) => s + r[k] / r.n, 0) / rows.length) : NaN;
  for (const [name, filt] of [['mount-bearing', (r: Row) => r.mounts > 0], ['multi-site', (r: Row) => r.sites >= 2], ['scenery in envelope', (r: Row) => r.keepOut > 0], ['mount-free refs', (r: Row) => REFERENCE_IDS.includes(r.id)]] as const) {
    const B = Object.values(before).filter(filt), A = Object.values(after).filter(filt);
    console.log(`MEAN ${name} (${A.length || B.length}): valid ${mean(B, 'valid')}→${mean(A, 'valid')}  m1 ${mean(B, 'm1')}→${mean(A, 'm1')}  m2site ${mean(B, 'm2site')}→${mean(A, 'm2site')}  m2body ${mean(B, 'm2body')}→${mean(A, 'm2body')}`);
  }
}

if (has('compare')) { compare(); process.exit(0); }

await realRuntimeDeps.initPhysics();
const only = flag('ids')?.split(',');
/** Extra challenge JSON files (e.g. docs/examples/trace-circle.json, whose pen is an object mount). */
const files = flag('files')?.split(',') ?? [];
const extra: ChallengeSpec[] = files.flatMap((f) => { const j = JSON.parse(readFileSync(f, 'utf8')); return (j.challenges ?? [j]) as ChallengeSpec[]; });
const specs = files.length ? extra : ALL_CHALLENGES.filter((c) => (only ? only.includes(c.id) : (c.mounts.length > 0 || REFERENCE_IDS.includes(c.id) || keepOutOf(c) > 0)));
function keepOutOf(c: ChallengeSpec): number {
  try { return genomeContextFor(c).keepOut?.length ?? 0; } catch { return 0; }
}
const db = load();
db[label] ??= {};
for (const spec of specs) {
  const row = measure(spec);
  db[label][row.id] = row;
  console.log(`${row.id.padEnd(34)} mounts ${String(row.mounts).padStart(2)} sites ${String(row.sites).padStart(2)} keepOut ${String(row.keepOut).padStart(2)}  valid ${pct(row.valid, N)}%  genome-valid ${pct(row.genomeValid, N)}%  m1 ${pct(row.m1, N)}%  m2site ${pct(row.m2site, N)}%  m2body ${pct(row.m2body, N)}%  gen ${row.ms}ms  ${JSON.stringify(row.reasons)}`);
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(db, null, 1));
}
process.exit(0);
