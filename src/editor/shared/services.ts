/**
 * Thin helpers over the LabServices facade + persistence, shared by the
 * challenge editor and the workshop. The editor never imports the runtime.
 */
import type { ChallengeSpec, Genome } from '@/core';
import { useLab } from '@/app/state/labStore';
import type { LabDb } from '@/persist';
import type { LabServices } from '@/app/services/LabServices';
import { getDb } from '@/app/state/persistence';
import { ALL_CHALLENGES } from '@/challenges';
import { validateChallenge } from '@/challenge';
import { useEditorHandoff } from './handoff';

export type { LabServices };

/**
 * Optional extension the engine may implement so unsaved / custom challenges
 * can be simulated by id (the facade is keyed by challenge id).
 */
export interface ChallengeRegistry { registerChallenge?(spec: ChallengeSpec): void | Promise<void> }

export async function db(): Promise<LabDb> { return getDb(); }

export type EnsureResult = { ok: true; note?: string } | { ok: false; reason: string; needsSave?: boolean };

/**
 * Make sure the engine can simulate `spec` under its id. The facade is keyed
 * by challenge id; the real engine resolves custom ids from "My challenges"
 * (IndexedDB), so an unsaved draft must be saved first (`needsSave`), unless
 * the engine implements the optional `registerChallenge(spec)` extension.
 */
export async function ensureChallenge(services: LabServices, spec: ChallengeSpec): Promise<EnsureResult> {
  const v = validateChallenge(spec);
  if (!v.ok) return { ok: false, reason: 'Fix the validation errors first — only valid challenges can be simulated.' };
  const reg = services as LabServices & ChallengeRegistry;
  if (typeof reg.registerChallenge === 'function') {
    try { await reg.registerChallenge(v.spec!); return { ok: true }; } catch (e) { return { ok: false, reason: e instanceof Error ? e.message : String(e) }; }
  }
  const builtIn = ALL_CHALLENGES.find((c) => c.id === spec.id);
  if (builtIn && JSON.stringify(builtIn) !== JSON.stringify(spec)) {
    return { ok: false, reason: `“${spec.id}” is the id of a built-in challenge, so the engine would run the original. Give your version a new id (Brief tab) to test it.` };
  }
  // refresh the engine's view of saved challenges, then compare
  await services.listChallenges().catch(() => []);
  const known = await services.getChallenge(spec.id).catch(() => null);
  if (known && JSON.stringify(known) === JSON.stringify(spec)) return { ok: true };
  if (services.kind === 'mock') return { ok: true, note: 'Mock engine: results are simulated placeholders.' };
  return { ok: false, needsSave: true, reason: known ? 'The engine has an older saved version of this challenge.' : `The engine does not know “${spec.id}” yet.` };
}

/** Built-in + engine + custom challenges, deduplicated by id (custom wins). */
export async function loadLibrary(services: LabServices | null): Promise<{ builtIn: ChallengeSpec[]; custom: ChallengeSpec[] }> {
  const byId = new Map<string, ChallengeSpec>();
  for (const c of ALL_CHALLENGES) byId.set(c.id, c);
  if (services) { try { for (const c of await services.listChallenges()) if (!byId.has(c.id)) byId.set(c.id, c); } catch { /* engine offline */ } }
  let custom: ChallengeSpec[] = [];
  try { custom = (await (await db()).challenges.list()).map((r) => r.spec).sort((a, b) => a.title.localeCompare(b.title)); } catch { /* no storage */ }
  const customIds = new Set(custom.map((c) => c.id));
  return { builtIn: [...byId.values()].filter((c) => !customIds.has(c.id)), custom };
}

export async function findChallenge(services: LabServices | null, id: string): Promise<ChallengeSpec | null> {
  try { const r = await (await db()).challenges.get(id); if (r) return r.spec; } catch { /* ignore */ }
  const b = ALL_CHALLENGES.find((c) => c.id === id);
  if (b) return b;
  if (services) { try { return await services.getChallenge(id); } catch { /* ignore */ } }
  return null;
}

/**
 * "Seed evolution with this invention" / "continue evolution". If an
 * experiment on the same challenge is running or paused, the genomes are
 * injected into its next generation; otherwise a new experiment (recorded in
 * the DB like the Lab's own Start) begins with them as seeds. The Lab store is
 * pointed at the challenge and the hand-off is published (useEditorHandoff).
 */
export async function sendToLab(services: LabServices, challengeId: string, genomes: Genome[], opts: { forceNew?: boolean } = {}): Promise<'injected' | 'started'> {
  const lab = useLab.getState();
  const status = services.experiment.status();
  const live = status === 'running' || status === 'paused';
  if (live && !opts.forceNew && lab.challengeId === challengeId) {
    services.experiment.inject(genomes);
    useEditorHandoff.getState().setLab({ challengeId, seeds: genomes, mode: 'inject', at: Date.now() });
    goto(`#/lab?challenge=${encodeURIComponent(challengeId)}`);
    return 'injected';
  }
  if (live || status === 'starting') await services.experiment.stop();
  // make sure the Lab lists the (possibly custom) challenge and selects it
  try { lab.setChallenges(await services.listChallenges()); } catch { /* keep the old list */ }
  lab.setChallengeId(challengeId);
  const s = useLab.getState();
  const config = { ...s.config };
  const title = s.challenges.find((c) => c.id === challengeId)?.title ?? challengeId;
  let experimentId: string | undefined;
  try {
    const d = await db();
    const rec = await d.createExperiment({ name: `${title} · ${config.algorithm.toUpperCase()} · seeded from Workshop`, challengeId, config, perfMode: s.perfMode, robust: s.robust });
    await d.saveSettings({ lastChallengeId: challengeId });
    experimentId = rec.id;
  } catch { /* storage unavailable: run unrecorded */ }
  s.resetRun();
  s.setExperimentId(experimentId ?? null);
  useEditorHandoff.getState().setLab({ challengeId, seeds: genomes, mode: 'seed', at: Date.now() });
  await services.experiment.start({ challengeId, config, perfMode: s.perfMode, robust: s.robust, seeds: genomes, experimentId });
  goto(`#/lab?challenge=${encodeURIComponent(challengeId)}`);
  return 'started';
}

export function goto(hash: string): void {
  if (typeof location !== 'undefined') location.hash = hash;
}

/** Select a challenge in the Lab (refreshing its list so custom challenges appear) and navigate there. */
export async function openInLab(services: LabServices | null, challengeId: string): Promise<void> {
  const lab = useLab.getState();
  if (services) { try { lab.setChallenges(await services.listChallenges()); } catch { /* ignore */ } }
  const st = services?.experiment.status();
  // don't yank a running experiment onto another challenge
  if (!(st === 'running' || st === 'paused' || st === 'starting')) lab.setChallengeId(challengeId);
  goto(`#/lab?challenge=${encodeURIComponent(challengeId)}`);
}
