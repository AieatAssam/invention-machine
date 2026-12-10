/** Experiment lifecycle actions: services + persistence + store, in one place. */
import type { EvalResult, Genome, Individual, LineageRecord } from '@/core';
import type { ExperimentRecord } from '@/persist';
import type { LabServices } from '../services/LabServices';
import type { MiniPreviewRenderer } from '../viewport/types';
import { replayFrame } from '../viewport/replay';
import { createReportIngester, useLab } from './labStore';
import { getDb } from './persistence';
import { useUi } from './uiStore';

/** Wire services → store. Returns an unsubscribe function. */
export function connectServices(services: LabServices): () => void {
  const lab = useLab.getState();
  // streamed first results: one store update per frame, and only until the first report arrives
  let pendingCandidates: { genome: Genome; result: EvalResult }[] = [];
  let candidateRaf = 0;
  const candidates = (e: { genome: Genome; result: EvalResult }) => {
    if (useLab.getState().report) return;
    pendingCandidates.push({ genome: e.genome, result: e.result });
    if (candidateRaf) return;
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (cb: () => void) => setTimeout(cb, 16) as unknown as number;
    candidateRaf = raf(() => { candidateRaf = 0; const b = pendingCandidates; pendingCandidates = []; useLab.getState().applyCandidates(b); });
  };
  const ingest = createReportIngester((reports) => {
    useLab.getState().applyReports(reports);
    void maybeCheckpoint(services);
  });
  const offExp = services.experiment.subscribe((e) => {
    if (e.type === 'status') {
      if (e.status === 'error' && useLab.getState().status !== 'error') console.error(`[engine] experiment stopped: ${e.message ?? 'unknown error'}`);
      useLab.getState().setStatus(e.status, e.message);
      const id = useLab.getState().experimentId;
      if (id && (e.status === 'paused' || e.status === 'stopped')) void persistNow(services, e.status);
      else if (id && e.status === 'running') void getDb().then((db) => db.updateExperiment(id, { status: 'running' })).catch(() => undefined);
    } else if (e.type === 'report') ingest(e.report);
    else if (e.type === 'candidate') candidates(e);
    else if (e.type === 'infrastructure') useLab.getState().addInfra(e.message);
  });
  const offTp = services.subscribeThroughput((t) => useLab.getState().setThroughput(t));
  const offChamp = services.subscribeChampions?.((e) => {
    const st = useLab.getState();
    if (e.challengeId !== st.challengeId) return;
    st.addChampion(e.genome.id, { generation: e.generation, result: e.result });
    // A robust run scores every candidate over all variations, so the champion's nominal
    // (variation 0) score is not known yet: fetch it for the nominal-vs-robust comparison.
    if (st.runRobust) {
      void services.evaluate(e.genome, e.challengeId, { variation: 0 }).then((nominal) => {
        const cur = useLab.getState().champions.get(e.genome.id);
        if (cur && cur.result === e.result) useLab.getState().addChampion(e.genome.id, { ...cur, nominal });
      }).catch(() => undefined);
    }
  }) ?? (() => undefined);
  // Flush a checkpoint when the tab is hidden / closed so a reload can resume close to where it was.
  const flush = () => {
    const st = services.experiment.status();
    if (st === 'running' || st === 'paused') void checkpointNow(services);
  };
  const onVis = () => { if (document.visibilityState === 'hidden') flush(); };
  document.addEventListener('visibilitychange', onVis);
  window.addEventListener('pagehide', flush);
  void services.listChallenges().then(async (list) => {
    lab.setChallenges(list);
    if (!useLab.getState().challengeId) {
      const db = await getDb().catch(() => null);
      const last = db ? (await db.getSettings()).lastChallengeId : undefined;
      useLab.getState().setChallengeId(list.find((c) => c.id === last)?.id ?? list[0]?.id ?? null);
    }
  });
  return () => { offExp(); offTp(); offChamp(); document.removeEventListener('visibilitychange', onVis); window.removeEventListener('pagehide', flush); };
}

let lastCheckpointGen = -1;
let lastCheckpointAt = 0;
/** Auto-checkpoint every `settings.checkpointEvery` generations, or every 30 s of slow generations. */
const CHECKPOINT_EVERY_MS = 30_000;
async function maybeCheckpoint(services: LabServices) {
  const { experimentId, history } = useLab.getState();
  const every = useUi.getState().settings.checkpointEvery;
  const gen = history.at(-1)?.generation ?? 0;
  if (!experimentId || !every || gen <= lastCheckpointGen) return;
  if (lastCheckpointGen >= 0 && gen - lastCheckpointGen < every && Date.now() - lastCheckpointAt < CHECKPOINT_EVERY_MS) return;
  await checkpointNow(services);
}

let saving: Promise<unknown> = Promise.resolve();
/** Save the current engine state as a checkpoint of the current experiment (serialised writes). */
export function checkpointNow(services: LabServices): Promise<unknown> {
  const { experimentId } = useLab.getState();
  const snap = services.experiment.snapshot();
  if (!experimentId || !snap || snap.generation <= lastCheckpointGen) return saving;
  lastCheckpointGen = snap.generation;
  lastCheckpointAt = Date.now();
  saving = saving.then(async () => {
    const db = await getDb();
    await db.saveCheckpoint(experimentId, snap);
  }).catch(() => undefined);
  return saving;
}

async function persistNow(services: LabServices, status: 'paused' | 'stopped') {
  const { experimentId } = useLab.getState();
  if (!experimentId) return;
  await checkpointNow(services);
  const db = await getDb();
  await db.updateExperiment(experimentId, { status }).catch(() => undefined);
}

/**
 * Start a new recorded experiment on the selected challenge. `seeds` (e.g. from the Workshop or the
 * Gallery's "Try on…") are placed into the initial population; `name` overrides the default run name.
 */
export async function startExperiment(services: LabServices, opts: { seeds?: Genome[]; name?: string } = {}): Promise<void> {
  const s = useLab.getState();
  if (!s.challengeId) return;
  const challenge = s.challenges.find((c) => c.id === s.challengeId);
  const db = await getDb();
  const rec = await db.createExperiment({
    name: opts.name ?? `${challenge?.title ?? s.challengeId} · ${s.config.algorithm.toUpperCase()} · seed ${s.config.seed}${opts.seeds?.length ? ' · seeded' : ''}`,
    challengeId: s.challengeId, config: s.config, perfMode: s.perfMode, robust: s.robust,
  });
  await db.saveSettings({ lastChallengeId: s.challengeId });
  lastCheckpointGen = -1;
  lastCheckpointAt = Date.now();
  s.resetRun();
  s.setExperimentId(rec.id);
  useLab.setState({ runRobust: s.robust });
  await services.experiment.start({ challengeId: s.challengeId, config: s.config, perfMode: s.perfMode, robust: s.robust, experimentId: rec.id, seeds: opts.seeds?.length ? opts.seeds : undefined });
}

export async function resetExperiment(services: LabServices): Promise<void> {
  if (['running', 'paused', 'starting'].includes(services.experiment.status())) await services.experiment.stop();
  const s = useLab.getState();
  s.resetRun();
  // release the workers' memory and close the live simulation (nothing is featured any more)
  try { services.experiment.reset?.(); } catch (e) { console.warn('[engine] reset', e); }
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
  // the parent stays saved (with this checkpoint) and can be reopened from the Runs drawer
  await db.updateExperiment(s.experimentId, { status: 'stopped' });
  s.setExperimentId(child.id);
  useUi.getState().showToast(`Branched at generation ${cp.generation}. The original run is saved.`);
  lastCheckpointGen = cp.generation;
  useLab.setState({ runRobust: s.robust });
  await services.experiment.start({ challengeId: child.challengeId, config: { ...snap.config, ...s.config, seed: s.config.seed }, perfMode: s.perfMode, robust: s.robust, resumeFrom: snap, experimentId: child.id });
}

/** The most recent experiment that was running or paused when the page went away, with its latest checkpoint. */
export async function findResumable(): Promise<{ experiment: ExperimentRecord; generation: number } | null> {
  const db = await getDb().catch(() => null);
  if (!db?.persistent) return null;
  const list = await db.listExperiments().catch(() => []);
  const exp = list.find((e) => e.status === 'running' || e.status === 'paused');
  if (!exp) return null;
  const cp = await db.latestCheckpoint(exp.id).catch(() => undefined);
  if (!cp) return null;
  return { experiment: exp, generation: cp.generation };
}

/** Continue a persisted experiment from its latest checkpoint. */
export async function resumeExperiment(services: LabServices, experimentId: string): Promise<void> {
  const db = await getDb();
  const exp = await db.getExperiment(experimentId);
  const cp = exp ? await db.latestCheckpoint(exp.id) : undefined;
  if (!exp || !cp) throw new Error('That experiment has no saved checkpoint.');
  if (['running', 'paused', 'starting'].includes(services.experiment.status())) await services.experiment.stop();
  const s = useLab.getState();
  s.setChallengeId(exp.challengeId);
  s.setConfig(cp.state.config);
  s.setPerfMode(exp.perfMode);
  s.setRobust(exp.robust);
  s.resetRun(cp.state.history);
  if (cp.state.bestEver) useLab.setState({ bestEver: cp.state.bestEver, featuredId: cp.state.bestEver.genome.id });
  s.setExperimentId(exp.id);
  lastCheckpointGen = cp.generation;
  lastCheckpointAt = Date.now();
  await db.updateExperiment(exp.id, { status: 'running' });
  useLab.setState({ runRobust: exp.robust });
  await services.experiment.start({
    challengeId: exp.challengeId, config: cp.state.config, perfMode: exp.perfMode, robust: exp.robust, difficulty: exp.difficulty,
    resumeFrom: cp.state, experimentId: exp.id,
  });
  useUi.getState().showToast(`Resumed from generation ${cp.generation}.`);
}

/** Branch a saved experiment from its latest checkpoint and continue the new branch (the parent is kept). */
export async function branchSavedExperiment(services: LabServices, experimentId: string): Promise<void> {
  const db = await getDb();
  const cp = await db.latestCheckpoint(experimentId);
  if (!cp) throw new Error('That experiment has no saved checkpoint to branch from.');
  if (['running', 'paused', 'starting'].includes(services.experiment.status())) await services.experiment.stop();
  const child = await db.branchExperiment(experimentId, cp);
  await resumeExperiment(services, child.id);
  useUi.getState().showToast(`New branch from generation ${cp.generation}. The original run is unchanged.`);
}

/** Show a saved experiment (history + best) without running it. */
export async function openExperiment(services: LabServices, experimentId: string): Promise<void> {
  const db = await getDb();
  const exp = await db.getExperiment(experimentId);
  if (!exp) throw new Error('Experiment not found.');
  const cp = await db.latestCheckpoint(exp.id);
  if (['running', 'paused', 'starting'].includes(services.experiment.status())) await services.experiment.stop();
  const s = useLab.getState();
  s.setChallengeId(exp.challengeId);
  s.setConfig(cp?.state.config ?? exp.config);
  s.setRobust(exp.robust);
  useLab.setState({ runRobust: exp.robust });
  s.resetRun(cp?.state.history ?? exp.history);
  if (cp?.state.bestEver) {
    const individuals = new Map<string, Individual>();
    for (const i of cp.state.population) individuals.set(i.genome.id, i);
    individuals.set(cp.state.bestEver.genome.id, cp.state.bestEver);
    useLab.setState({ bestEver: cp.state.bestEver, featuredId: cp.state.bestEver.genome.id, individuals });
  }
  s.setExperimentId(exp.id);
  s.setStatus('stopped');
}

/** Forget the "resume" offer for an experiment (it stays in storage, marked stopped). */
export async function dismissResumable(experimentId: string): Promise<void> {
  const db = await getDb();
  await db.updateExperiment(experimentId, { status: 'stopped' });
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
