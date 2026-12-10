/**
 * Thin helpers over the LabServices facade + persistence, shared by the
 * challenge editor and the workshop. The editor never imports the runtime.
 */
import type { ChallengeSpec, Genome } from '@/core';
import { useLab } from '@/app/state/labStore';
import { startExperiment } from '@/app/state/labActions';
import { cleanInventionRecord, type CustomChallengeRecord, type InventionRecord, type LabDb } from '@/persist';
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
  // Built-in ids first: the engine always runs the built-in for such an id (and refuses to register
  // a draft under one), so an unmodified built-in needs nothing and a modified one needs a new id.
  const builtIn = ALL_CHALLENGES.find((c) => c.id === spec.id);
  if (builtIn) {
    if (JSON.stringify(builtIn) === JSON.stringify(spec)) return { ok: true };
    return { ok: false, reason: `“${spec.id}” is the id of a built-in challenge, so the engine would run the original. Give your version a new id (Brief tab) to test it.` };
  }
  const v = validateChallenge(spec);
  if (!v.ok) return { ok: false, reason: 'Fix the validation errors first — only valid challenges can be simulated.' };
  const reg = services as LabServices & ChallengeRegistry;
  if (typeof reg.registerChallenge === 'function') {
    try { await reg.registerChallenge(v.spec!); return { ok: true }; } catch (e) { return { ok: false, reason: e instanceof Error ? e.message : String(e) }; }
  }
  // refresh the engine's view of saved challenges, then compare
  await services.listChallenges().catch(() => []);
  const known = await services.getChallenge(spec.id).catch(() => null);
  if (known && JSON.stringify(known) === JSON.stringify(spec)) return { ok: true };
  if (services.kind === 'mock') return { ok: true, note: 'Mock engine: results are simulated placeholders.' };
  return { ok: false, needsSave: true, reason: known ? 'The engine has an older saved version of this challenge.' : `The engine does not know “${spec.id}” yet.` };
}

const BUILT_IN_IDS = new Set(ALL_CHALLENGES.map((c) => c.id));
/** True for ids of the built-in library: a user's copy must never be stored under one. */
export const isBuiltInId = (id: string): boolean => BUILT_IN_IDS.has(id);

/**
 * The user's stored challenges, RE-VALIDATED on read (`db.listValidChallenges()`): only records that
 * pass the validator, as the validator's clean copy. Records stored under a built-in id are skipped
 * (the engine always runs the built-in for such an id). IndexedDB is untrusted: older builds,
 * devtools or another page of a shared origin may have written it.
 */
async function validCustom(): Promise<CustomChallengeRecord[]> {
  try {
    const { valid } = await (await db()).listValidChallenges();
    return valid.filter((r) => r.id === r.spec.id && !isBuiltInId(r.id));
  } catch { return []; /* no storage */ }
}

/** Built-in + engine + custom challenges, deduplicated by id (custom wins over engine copies, never over built-ins). */
export async function loadLibrary(services: LabServices | null): Promise<{ builtIn: ChallengeSpec[]; custom: ChallengeSpec[] }> {
  const byId = new Map<string, ChallengeSpec>();
  for (const c of ALL_CHALLENGES) byId.set(c.id, c);
  if (services) { try { for (const c of await services.listChallenges()) if (!byId.has(c.id)) byId.set(c.id, c); } catch { /* engine offline */ } }
  const custom = (await validCustom()).map((r) => r.spec).sort((a, b) => a.title.localeCompare(b.title));
  const customIds = new Set(custom.map((c) => c.id));
  return { builtIn: [...byId.values()].filter((c) => !customIds.has(c.id)), custom };
}

/** A challenge by id: built-in first, then the validated stored copy, then the engine (drafts / packs). */
export async function findChallenge(services: LabServices | null, id: string): Promise<ChallengeSpec | null> {
  const b = ALL_CHALLENGES.find((c) => c.id === id);
  if (b) return b;
  const stored = (await validCustom()).find((r) => r.id === id);
  if (stored) return stored.spec;
  if (services) { try { return await services.getChallenge(id); } catch { /* ignore */ } }
  return null;
}

/**
 * An editable copy never keeps a built-in id (the engine would keep running the original): a spec
 * whose id is a built-in one gets a fresh "<id>-copy" id. Other specs are returned unchanged.
 */
export function withoutBuiltInId(spec: ChallengeSpec, taken: Iterable<string> = []): ChallengeSpec {
  if (!isBuiltInId(spec.id)) return spec;
  let id = `${spec.id.replace(/-copy(-\d+)?$/, '')}-copy`.slice(0, 60);
  const used = new Set([...BUILT_IN_IDS, ...taken]);
  for (let i = 2; used.has(id) && i < 1000; i++) id = `${id.replace(/-\d+$/, '')}-${i}`;
  return { ...spec, id };
}

export type SaveChallengeResult = { ok: true; spec: ChallengeSpec } | { ok: false; reason: string };

/**
 * Store a challenge in "My challenges": validated first (only the validator's clean copy is stored),
 * never under a built-in id, and the engine's cached copy / replays / previews of that id are
 * invalidated so the Lab simulates the saved version.
 */
export async function saveCustomChallenge(services: LabServices | null, spec: ChallengeSpec, source: 'user' | 'import' = 'user'): Promise<SaveChallengeResult> {
  const v = validateChallenge(spec);
  if (!v.ok || !v.spec) return { ok: false, reason: 'Cannot save: fix the validation errors first (JSON tab lists them).' };
  if (isBuiltInId(v.spec.id)) return { ok: false, reason: `“${v.spec.id}” is a built-in challenge id — choose another id in the Brief tab.` };
  await (await db()).saveChallenge(v.spec, source);
  try { services?.invalidateChallenge?.(v.spec.id); } catch { /* engine offline */ }
  return { ok: true, spec: v.spec };
}

/** Saved inventions, sanitised on read (render-safe summary; unusable records skipped). */
export async function listInventions(): Promise<InventionRecord[]> {
  return (await (await db()).inventions.list()).map(cleanInventionRecord).filter((r): r is InventionRecord => r !== null);
}
export async function getInvention(id: string): Promise<InventionRecord | null> {
  return cleanInventionRecord(await (await db()).inventions.get(id));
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
  const title = s.challenges.find((c) => c.id === challengeId)?.title ?? challengeId;
  useEditorHandoff.getState().setLab({ challengeId, seeds: genomes, mode: 'seed', at: Date.now() });
  // The Lab's own Start path: records the experiment, resets the run state, checkpoints, seeds.
  await startExperiment(services, { seeds: genomes, name: `${title} · ${s.config.algorithm.toUpperCase()} · seeded from Workshop` });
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
