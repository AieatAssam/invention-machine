import { useCallback, useEffect, useRef, useState } from 'react';
import type { Genome } from '@/core';
import {
  DISCLAIMER_SHORT, downloadFile, encodeReplay, exportGenomeJson, genomeToGlb, genomeToStlZip, genomeToSvg, importGenomeJson, MIME, rowsToCsv,
} from '@/export';
import { cleanInventionRecord, type InventionRecord } from '@/persist';
import { describeOperator } from '../charts/LineageTimeline';
import { Icon } from '../components/Icon';
import { MenuButton } from '../components/MenuButton';
import { fmtFit, fmtSi, shortId } from '../format';
import { href, navigate } from '../router';
import { useServices } from '../services/context';
import type { LabServices } from '../services/LabServices';
import { editInWorkshop, editorAvailable } from '../state/editorBridge';
import { startExperiment } from '../state/labActions';
import { useLab } from '../state/labStore';
import { openReplayFromInput } from '../state/replayFiles';
import { getDb } from '../state/persistence';
import { safeGenome, safeImageUrl } from '../state/safeImport';
import { useUi } from '../state/uiStore';

const fileBase = (s: string) => s.replace(/[^\w-]+/g, '_').slice(0, 60) || 'invention';
const fmtDate = (t: number) => { const d = new Date(t); return Number.isFinite(d.getTime()) ? d.toLocaleDateString() : '—'; };

/** Re-simulate a genome on a challenge and show it in the Lab viewport (does not touch a running experiment). */
async function showInLab(services: LabServices, genome: Genome, challengeId: string): Promise<void> {
  const lab = useLab.getState();
  const busy = ['running', 'paused', 'starting'].includes(lab.status);
  if (busy && lab.challengeId !== challengeId) throw new Error('An experiment is running on another challenge — stop it first.');
  if (!busy) { lab.resetRun(); lab.setExperimentId(null); lab.setChallengeId(challengeId); }
  const result = await services.evaluate(genome, challengeId);
  useLab.getState().featureIndividual({ genome, result, score: result.fitness });
  navigate('lab');
}

export function GalleryScreen() {
  const [items, setItems] = useState<InventionRecord[] | null>(null);
  const [persistent, setPersistent] = useState(true);
  const [hidden, setHidden] = useState(0);
  const challenges = useLab((s) => s.challenges);
  const labChallenge = useLab((s) => s.challengeId);
  const services = useServices();
  const showToast = useUi((s) => s.showToast);
  const fileRef = useRef<HTMLInputElement>(null);
  const replayRef = useRef<HTMLInputElement>(null);
  /** Genome import checks compatibility with every challenge and evaluates: show it is working (L12). */
  const [importing, setImporting] = useState(false);
  const reload = useCallback(async () => {
    const db = await getDb();
    setPersistent(db.persistent);
    // Stored records are untrusted (older builds, devtools, other pages of a shared origin): render
    // only the sanitised copy, and hide records that are not usable at all instead of crashing.
    const raw = await db.inventions.list();
    const clean = raw.map(cleanInventionRecord).filter((r): r is InventionRecord => r !== null);
    setHidden(raw.length - clean.length);
    setItems(clean.sort((a, b) => b.createdAt - a.createdAt));
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  const title = (id: string) => challenges.find((c) => c.id === id)?.title ?? id;

  const importGenome = async (f: File) => {
    setImporting(true);
    try {
      if (!services) throw new Error('The simulation engine is not ready.');
      if (f.size > 2 * 1024 * 1024) throw new Error('File too large for a genome.');
      const r = importGenomeJson(await f.text());
      const genome = r.ok && r.genome ? safeGenome(r.genome) : null;
      if (!genome) throw new Error(r.issues.find((i) => i.severity === 'error')?.message ?? 'Not a valid genome file.');
      const compatible = services.compatibleChallenges ? await services.compatibleChallenges(genome) : [];
      const challengeId = (labChallenge && compatible.includes(labChallenge) ? labChallenge : compatible[0]) ?? labChallenge;
      if (!challengeId) throw new Error('No challenge to evaluate the genome on.');
      const result = await services.evaluate(genome, challengeId);
      await (await getDb()).saveInvention({ genome, challengeId, result, name: genome.name ?? `Imported ${shortId(genome.id)}`, tags: ['imported'] });
      showToast(`Imported and evaluated on “${title(challengeId)}” (fitness ${fmtFit(result.fitness)}).`);
      void reload();
    } catch (e) { showToast(`Import failed: ${e instanceof Error ? e.message : String(e)}`); } finally { setImporting(false); }
  };

  return (
    <div className="page">
      <header className="page__head">
        <div>
          <h1 className="page__title">Gallery</h1>
          <p className="page__sub">Inventions you saved from the Lab, with their scores, ancestry and notes. Stored in this browser only.</p>
        </div>
        <div className="page__actions">
          <button type="button" className="btn" onClick={() => fileRef.current?.click()} disabled={!services || importing} aria-busy={importing}>
            {importing ? <span className="spinner" aria-hidden="true" /> : <Icon name="upload" />}{importing ? 'Importing and evaluating…' : 'Import genome JSON…'}
          </button>
          <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importGenome(f); }} />
          <button type="button" className="btn" onClick={() => replayRef.current?.click()} title="Play an exported replay recording (.imrp) in the Lab viewport"><Icon name="replay" />Open replay…</button>
          <input ref={replayRef} type="file" accept=".imrp,application/octet-stream" hidden aria-label="Replay file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void openReplayFromInput(f); }} />
          {importing && <span className="sr-only" role="status">Importing the genome: checking which challenges it fits and evaluating it.</span>}
        </div>
      </header>
      <div className="page__body">
        {!persistent && <div className="notice" style={{ marginBottom: 16 }}><Icon name="warn" /><span>Browser storage is unavailable (private mode?). Saved inventions last until this tab closes — export them from Settings to keep them.</span></div>}
        {hidden > 0 && <div className="notice" role="status" style={{ marginBottom: 16 }}><Icon name="warn" /><span>{hidden} stored {hidden === 1 ? 'record is' : 'records are'} unreadable (no valid design) and hidden. Export your data from Settings before clearing anything.</span></div>}
        {items === null ? <div className="loader-line" /> : items.length === 0 ? (
          <div className="empty">
            <h2>No inventions saved yet</h2>
            <p>In the Lab, open a candidate and choose “Save to gallery”. It keeps the design, its score and where it came from. The best design of every run is also saved automatically.</p>
            <a className="btn btn--primary" href={href('lab')}>Open the Lab</a>
          </div>
        ) : (
          <ul className="gal-grid" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {items.map((it) => <GalleryCard key={it.id} it={it} title={title} reload={reload} />)}
          </ul>
        )}
      </div>
    </div>
  );
}

function GalleryCard({ it, title, reload }: { it: InventionRecord; title: (id: string) => string; reload: () => Promise<void> }) {
  const services = useServices();
  const showToast = useUi((s) => s.showToast);
  const challenges = useLab((s) => s.challenges);
  const [compatible, setCompatible] = useState<string[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const url = safeImageUrl(it.thumbnail); // data:image/(png|jpeg|webp) only
  const ph = it.summary.physical;
  const guard = async (f: () => Promise<void> | void) => { setBusy(true); try { await f(); } catch (e) { showToast(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } };

  const check = async () => {
    if (!services?.compatibleChallenges) return;
    setChecking(true);
    try { setCompatible(await services.compatibleChallenges(it.genome)); } finally { setChecking(false); }
  };
  const evolveFrom = (challengeId: string) => guard(async () => {
    if (!services) return;
    const lab = useLab.getState();
    const st = services.experiment.status();
    if ((st === 'running' || st === 'paused') && lab.challengeId === challengeId) {
      services.experiment.inject([it.genome]);
      showToast('Added to the next generation of the running experiment.');
    } else {
      if (st === 'running' || st === 'paused' || st === 'starting') await services.experiment.stop();
      lab.setChallengeId(challengeId);
      await startExperiment(services, { seeds: [it.genome] });
      showToast(`Started a new run on “${title(challengeId)}” seeded with this design.`);
    }
    navigate('lab');
  });

  return (
    <li className="gal">
      {url ? <img src={url} alt={`Drawing of ${it.name}`} /> : <div className="gal__ph" />}
      <div className="gal__body">
        <input className="input" aria-label="Invention name" defaultValue={it.name} style={{ fontWeight: 600 }}
          onBlur={async (e) => { if (e.target.value !== it.name) { await (await getDb()).updateInvention(it.id, { name: e.target.value.slice(0, 120) }); void reload(); } }} />
        <div className="faint" style={{ fontSize: 'var(--fs-xs)' }}>{title(it.challengeId)} · {fmtDate(it.createdAt)}{it.tags.includes('auto') ? ' · auto-saved champion' : ''}</div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <span className="num" title="Fitness on its own challenge">{fmtFit(it.summary.fitness)}</span>
          {it.summary.success ? <span className="badge badge--good"><Icon name="check" />Solved</span> : <span className="badge">Not solved</span>}
          {!it.summary.valid && <span className="badge badge--bad">Invalid</span>}
        </div>
        <dl className="gal__stats">
          <div><dt>Parts</dt><dd>{ph.partCount}</dd></div>
          <div><dt>Joints</dt><dd>{ph.jointCount}</dd></div>
          <div><dt>Motors</dt><dd>{ph.motorCount}</dd></div>
          <div><dt>Mass</dt><dd>{fmtSi(ph.mass)} kg</dd></div>
          <div><dt>Energy</dt><dd>{fmtSi(ph.energyUsed)} J</dd></div>
          <div><dt>Moved</dt><dd>{fmtSi(ph.displacement.x)} m</dd></div>
        </dl>

        <div className="gal__compat">
          {compatible === null ? (
            <button type="button" className="btn btn--sm btn--ghost" onClick={() => void check()} disabled={!services?.compatibleChallenges || checking}>
              {checking ? 'Checking build rules…' : 'Which challenges can it run on?'}
            </button>
          ) : (
            <>
              <span className="faint">Buildable in <strong className="num">{compatible.length}</strong> of {challenges.length} challenges</span>
              {compatible.filter((c) => c !== it.challengeId).length > 0 && (
                <MenuButton label="Try on…" className="btn btn--sm" align="start" items={compatible.filter((c) => c !== it.challengeId).slice(0, 40).map((id) => ({
                  label: title(id), hint: 'simulate it there and show it in the Lab', disabled: busy || !services,
                  onSelect: () => guard(() => showInLab(services!, it.genome, id)),
                }))} />
              )}
            </>
          )}
        </div>

        {it.lineage.length > 0 && (
          <details className="gal__lineage">
            <summary>Ancestry · {it.lineage.length} generations recorded</summary>
            <ol>
              {it.lineage.slice(0, 40).map((r) => {
                const d = describeOperator(r.operator);
                return <li key={r.id} data-topology={d.topology}><span className="num faint">g{r.generation}</span> {d.text} <span className="num">{fmtFit(r.fitness)}</span></li>;
              })}
            </ol>
          </details>
        )}

        <textarea className="input" aria-label="Notes" placeholder="Notes" defaultValue={it.notes} style={{ minHeight: 54 }} maxLength={4000}
          onBlur={async (e) => { if (e.target.value !== it.notes) await (await getDb()).updateInvention(it.id, { notes: e.target.value }); }} />
        <div className="gal__actions">
          <button type="button" className="btn btn--sm" disabled={!services || busy} title="Re-simulate it on its challenge and watch the replay in the Lab"
            onClick={() => void guard(() => showInLab(services!, it.genome, it.challengeId))}><Icon name="play" />Watch</button>
          <button type="button" className="btn btn--sm" disabled={!services || busy} title="Evolve from this design (joins the running experiment, or starts a new seeded one)"
            onClick={() => void evolveFrom(it.challengeId)}><Icon name="lab" />Evolve from it</button>
          {editorAvailable() && (
            <button type="button" className="btn btn--sm" onClick={() => void editInWorkshop(it.genome, it.challengeId, 'gallery', { inventionId: it.id, label: it.name })}><Icon name="workshop" />Edit</button>
          )}
          <MenuButton label="Export" icon="download" align="start" items={[
            { label: 'Genome (JSON)', hint: 're-importable design file', onSelect: () => { downloadFile(`${fileBase(it.name)}.genome.json`, exportGenomeJson(it.genome), MIME.json); } },
            { label: 'Drawing (SVG)', hint: 'A3 engineering sheet with part dimensions', onSelect: () => { downloadFile(`${fileBase(it.name)}.svg`, genomeToSvg(it.genome, { title: it.name }), MIME.svg); } },
            { label: '3D model (GLB)', hint: 'extruded parts, for any glTF viewer', onSelect: () => { downloadFile(`${fileBase(it.name)}.glb`, genomeToGlb(it.genome), MIME.glb); } },
            { label: 'Parts for printing (STL zip)', hint: 'one STL per part', onSelect: () => { downloadFile(`${fileBase(it.name)}-stl.zip`, genomeToStlZip(it.genome), MIME.zip); } },
            {
              label: 'Replay (.imrp)', hint: 'recording of its run', disabled: !services,
              onSelect: () => guard(async () => { const r = await services!.recordReplay(it.genome, it.challengeId); downloadFile(`${fileBase(it.name)}.imrp`, encodeReplay(r), MIME.replay); }),
            },
            {
              label: 'Scores (CSV)', hint: 'objectives, metrics, physical summary', onSelect: () => {
                const s = it.summary;
                const row: Record<string, string | number | boolean> = { name: it.name, challenge: it.challengeId, fitness: s.fitness, fitnessWorst: s.fitnessWorst, valid: s.valid, success: s.success };
                for (const [k, v] of Object.entries(s.objectives)) row[`objective.${k}`] = v;
                for (const [k, v] of Object.entries(s.metrics)) row[`metric.${k}`] = v;
                for (const [k, v] of Object.entries(s.penalties)) row[`penalty.${k}`] = v;
                for (const [k, v] of Object.entries(s.physical)) if (typeof v === 'number') row[`physical.${k}`] = v;
                downloadFile(`${fileBase(it.name)}.csv`, rowsToCsv([row]), MIME.csv);
              },
            },
          ]} footer={<span>{DISCLAIMER_SHORT}</span>} />
          <button type="button" className="btn btn--sm btn--danger" aria-label={`Delete ${it.name}`} onClick={async () => { if (confirm(`Delete “${it.name}”?`)) { await (await getDb()).inventions.delete(it.id); void reload(); } }}><Icon name="trash" /></button>
        </div>
      </div>
    </li>
  );
}
