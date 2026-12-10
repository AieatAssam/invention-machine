/**
 * Saved runs: export / import of single experiments as `.imsn` snapshots (src/export),
 * with every imported challenge and genome validated before it reaches storage.
 */
import type { ChallengeSpec, EngineState, EvolutionConfig, Individual } from '@/core';
import { decodeSnapshot, downloadFile, encodeSnapshot, MIME, type SnapshotGalleryEntry } from '@/export';
import { cleanEvolutionConfig, cleanHistory, cleanInventionRecord, type ExperimentRecord } from '@/persist';
import type { LabServices } from '../services/LabServices';
import { useLab } from './labStore';
import { getDb } from './persistence';
import { safeChallenge, safeGenome } from './safeImport';

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'experiment';

/** Build the `.imsn` bytes for a saved experiment (latest checkpoint + its gallery entries). */
export async function experimentSnapshotBytes(services: LabServices, exp: ExperimentRecord): Promise<Uint8Array> {
  const db = await getDb();
  const cp = await db.latestCheckpoint(exp.id);
  if (!cp) throw new Error('This experiment has no checkpoint yet — let it run a generation first.');
  const challenge = await services.getChallenge(exp.challengeId);
  if (!challenge) throw new Error(`Challenge “${exp.challengeId}” is not available.`);
  const inventions = (await db.inventions.list()).map(cleanInventionRecord).filter((i): i is NonNullable<typeof i> => i !== null && i.experimentId === exp.id);
  const gallery: SnapshotGalleryEntry[] = inventions.slice(0, 200).map((i) => ({ genome: i.genome, label: i.name, note: i.notes, savedAt: i.createdAt }));
  return encodeSnapshot({
    challenge, config: { ...cp.state.config } as EvolutionConfig & Record<string, unknown>, engineState: cp.state, gallery,
    meta: {
      name: exp.name, app: 'invention-machine', experimentId: exp.id, parentId: exp.parentId, branchedFromGeneration: exp.branchedFromGeneration ?? null,
      perfMode: exp.perfMode, robust: exp.robust, exportedAt: new Date().toISOString(),
    },
  });
}

export async function downloadExperimentSnapshot(services: LabServices, exp: ExperimentRecord): Promise<void> {
  const bytes = await experimentSnapshotBytes(services, exp);
  downloadFile(`${slug(exp.name)}-gen${exp.history.at(-1)?.generation ?? 0}.imsn`, bytes, MIME.snapshot);
}

function cleanIndividuals(list: Individual[]): Individual[] {
  const out: Individual[] = [];
  for (const i of list) { const g = safeGenome(i.genome); if (g) out.push({ ...i, genome: g }); }
  return out;
}

/**
 * Import an `.imsn` file as a new (stopped) experiment. The challenge is validated (and saved as an
 * imported custom challenge if it is not already known); genomes failing validation are dropped.
 */
export async function importExperimentSnapshot(services: LabServices, bytes: Uint8Array): Promise<{ experiment: ExperimentRecord; dropped: number; challengeAdded: boolean }> {
  const dec = decodeSnapshot(bytes);
  if (!dec.ok || !dec.snapshot) throw new Error(dec.issues.find((i) => i.severity === 'error')?.message ?? 'Not a valid experiment snapshot.');
  const snap = dec.snapshot;
  const spec: ChallengeSpec | null = safeChallenge(snap.challenge);
  if (!spec) throw new Error('The challenge inside this snapshot failed validation, so it was not imported.');
  const db = await getDb();
  const known = await services.getChallenge(spec.id);
  let challengeAdded = false;
  if (!known) { await db.saveChallenge(spec, 'import'); challengeAdded = true; }
  else if (JSON.stringify(known) !== JSON.stringify(spec)) {
    // same id, different content: keep the user's version and import this one under a new id
    const copy = { ...spec, id: `${spec.id}-imported-${Date.now().toString(36)}`, title: `${spec.title} (imported)` };
    const ok = safeChallenge(copy);
    if (!ok) throw new Error('Could not import the snapshot’s challenge.');
    await db.saveChallenge(ok, 'import'); challengeAdded = true;
    spec.id = ok.id;
  }
  const st = snap.engineState;
  const population = cleanIndividuals(st.population ?? []);
  const archive = cleanIndividuals(st.archive ?? []);
  const bestGenome = st.bestEver ? safeGenome(st.bestEver.genome) : null;
  const dropped = (st.population?.length ?? 0) - population.length + (st.archive?.length ?? 0) - archive.length;
  if (!population.length) throw new Error('No valid genomes in this snapshot.');
  // config and history are rendered (charts, Runs drawer) and resumed: rebuild them field by field
  const state: EngineState = {
    ...st, population, archive, bestEver: st.bestEver && bestGenome ? { ...st.bestEver, genome: bestGenome } : null,
    config: cleanEvolutionConfig(st.config), history: cleanHistory(st.history),
  };
  const name = typeof snap.meta.name === 'string' ? snap.meta.name.slice(0, 120) : `${spec.title} · imported`;
  const exp = await db.createExperiment({
    name: `${name} (imported)`, challengeId: spec.id, config: { ...state.config },
    perfMode: snap.meta.perfMode === 'battery' || snap.meta.perfMode === 'max' ? snap.meta.perfMode : 'balanced',
    robust: snap.meta.robust === true, history: state.history, status: 'stopped',
  });
  await db.saveCheckpoint(exp.id, state);
  for (const g of snap.gallery ?? []) {
    const genome = safeGenome(g.genome);
    if (genome && g.result) await db.saveInvention({ genome, challengeId: spec.id, result: g.result, name: g.label?.slice(0, 120), notes: g.note?.slice(0, 2000), experimentId: exp.id }).catch(() => undefined);
  }
  if (challengeAdded) useLab.getState().setChallenges(await services.listChallenges());
  return { experiment: exp, dropped, challengeAdded };
}
