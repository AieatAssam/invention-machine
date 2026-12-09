/** Experiment lifecycle actions: services + persistence + store, in one place. */
import type { Individual, LineageRecord } from '@/core';
import type { LabServices } from '../services/LabServices';
import type { MiniPreviewRenderer } from '../viewport/types';
import { replayFrame } from '../viewport/replay';
import { createReportIngester, useLab } from './labStore';
import { getDb } from './persistence';
import { useUi } from './uiStore';

/** Wire services → store. Returns an unsubscribe function. */
export function connectServices(services: LabServices): () => void {
  const lab = useLab.getState();
  const ingest = createReportIngester((reports) => {
    useLab.getState().applyReports(reports);
    void maybeCheckpoint(services);
  });
  const offExp = services.experiment.subscribe((e) => {
    if (e.type === 'status') {
      useLab.getState().setStatus(e.status, e.message);
      const id = useLab.getState().experimentId;
      if (id && (e.status === 'paused' || e.status === 'stopped')) void persistNow(services, e.status);
    } else ingest(e.report);
  });
  const offTp = services.subscribeThroughput((t) => useLab.getState().setThroughput(t));
  void services.listChallenges().then(async (list) => {
    lab.setChallenges(list);
    if (!useLab.getState().challengeId) {
      const db = await getDb().catch(() => null);
      const last = db ? (await db.getSettings()).lastChallengeId : undefined;
      useLab.getState().setChallengeId(list.find((c) => c.id === last)?.id ?? list[0]?.id ?? null);
    }
  });
  return () => { offExp(); offTp(); };
}

let lastCheckpointGen = -1;
async function maybeCheckpoint(services: LabServices) {
  const { experimentId, history } = useLab.getState();
  const every = useUi.getState().settings.checkpointEvery;
  const gen = history.at(-1)?.generation ?? 0;
  if (!experimentId || !every || gen - lastCheckpointGen < every) return;
  lastCheckpointGen = gen;
  const snap = services.experiment.snapshot();
  if (!snap) return;
  const db = await getDb();
  await db.saveCheckpoint(experimentId, snap).catch(() => undefined);
}

async function persistNow(services: LabServices, status: 'paused' | 'stopped') {
  const { experimentId } = useLab.getState();
  const snap = services.experiment.snapshot();
  if (!experimentId || !snap) return;
  const db = await getDb();
  await db.saveCheckpoint(experimentId, snap).catch(() => undefined);
  await db.updateExperiment(experimentId, { status });
}

export async function startExperiment(services: LabServices): Promise<void> {
  const s = useLab.getState();
  if (!s.challengeId) return;
  const challenge = s.challenges.find((c) => c.id === s.challengeId);
  const db = await getDb();
  const rec = await db.createExperiment({
    name: `${challenge?.title ?? s.challengeId} · ${s.config.algorithm.toUpperCase()} · seed ${s.config.seed}`,
    challengeId: s.challengeId, config: s.config, perfMode: s.perfMode, robust: s.robust,
  });
  await db.saveSettings({ lastChallengeId: s.challengeId });
  lastCheckpointGen = -1;
  s.resetRun();
  s.setExperimentId(rec.id);
  await services.experiment.start({ challengeId: s.challengeId, config: s.config, perfMode: s.perfMode, robust: s.robust });
}

export async function resetExperiment(services: LabServices): Promise<void> {
  if (['running', 'paused', 'starting'].includes(services.experiment.status())) await services.experiment.stop();
  const s = useLab.getState();
  s.resetRun();
  s.setExperimentId(null);
  s.setStatus('idle');
}

/** Fork the current run: checkpoint → new child experiment → continue from the same state. */
export async function branchExperiment(services: LabServices): Promise<void> {
  const s = useLab.getState();
  const snap = services.experiment.snapshot();
  if (!s.experimentId || !snap) return;
  if (services.experiment.status() === 'running') await services.experiment.pause();
  const db = await getDb();
  const cp = await db.saveCheckpoint(s.experimentId, snap);
  const child = await db.branchExperiment(s.experimentId, cp);
  s.setExperimentId(child.id);
  useUi.getState().showToast(`Branched at generation ${cp.generation}. The original run is saved.`);
  await services.experiment.start({ challengeId: child.challengeId, config: { ...snap.config, ...s.config, seed: s.config.seed }, perfMode: s.perfMode, robust: s.robust, resumeFrom: snap });
}

/** Ancestry chain (nearest first), following first parents, at most `depth` records. */
export function ancestry(lineage: Map<string, LineageRecord>, id: string, depth = 64): LineageRecord[] {
  const out: LineageRecord[] = [];
  let cur = lineage.get(id);
  const seen = new Set<string>();
  while (cur && out.length < depth && !seen.has(cur.id)) {
    out.push(cur); seen.add(cur.id);
    cur = cur.parents[0] ? lineage.get(cur.parents[0]) : undefined;
  }
  return out;
}

export async function saveToGallery(services: LabServices, ind: Individual, mini: MiniPreviewRenderer): Promise<void> {
  const s = useLab.getState();
  if (!s.challengeId) return;
  let thumbnail: string | undefined;
  try {
    const replay = await services.previewReplay(ind.genome, s.challengeId);
    const canvas = document.createElement('canvas');
    canvas.width = 480; canvas.height = 270;
    canvas.style.cssText = 'position:fixed;left:-9999px;width:480px;height:270px';
    document.body.appendChild(canvas);
    mini.draw(canvas, replay.scene, replayFrame(replay, Math.floor(replay.frameCount * 0.6)), {});
    thumbnail = canvas.toDataURL('image/png');
    canvas.remove();
  } catch { /* thumbnail is optional */ }
  const db = await getDb();
  await db.saveInvention({
    genome: ind.genome, challengeId: s.challengeId, result: ind.result, thumbnail, experimentId: s.experimentId ?? undefined,
    lineage: ancestry(s.lineage, ind.genome.id), tags: ind.result.score.success ? ['solved'] : [],
  });
  useUi.getState().showToast('Saved to the gallery.');
}
