import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ExperimentRecord } from '@/persist';
import { Icon } from '../components/Icon';
import { useFocusTrap } from '../components/focusTrap';
import { fmtFit } from '../format';
import { useServices } from '../services/context';
import { branchSavedExperiment, openExperiment, resumeExperiment } from '../state/labActions';
import { useLab } from '../state/labStore';
import { getDb } from '../state/persistence';
import { downloadExperimentSnapshot, importExperimentSnapshot } from '../state/runs';
import { openReplayFromInput } from '../state/replayFiles';
import { useUi } from '../state/uiStore';

interface Node { exp: ExperimentRecord; children: Node[]; depth: number }

function buildTree(list: ExperimentRecord[]): Node[] {
  const byId = new Map(list.map((e) => [e.id, { exp: e, children: [] as Node[], depth: 0 }]));
  const roots: Node[] = [];
  for (const n of byId.values()) {
    const p = n.exp.parentId ? byId.get(n.exp.parentId) : undefined;
    if (p) p.children.push(n); else roots.push(n);
  }
  const out: Node[] = [];
  const walk = (n: Node, d: number) => {
    n.depth = d; out.push(n);
    n.children.sort((a, b) => (a.exp.branchedFromGeneration ?? 0) - (b.exp.branchedFromGeneration ?? 0) || a.exp.createdAt - b.exp.createdAt).forEach((c) => walk(c, d + 1));
  };
  roots.sort((a, b) => b.exp.updatedAt - a.exp.updatedAt).forEach((r) => walk(r, 0));
  return out;
}

function Spark({ exp }: { exp: ExperimentRecord }) {
  const h = exp.history;
  if (h.length < 2) return <span className="runs__spark" aria-hidden="true" />;
  const vals = h.map((s) => s.bestEver).filter(Number.isFinite);
  const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
  const step = Math.max(1, Math.floor(h.length / 60));
  const pts: string[] = [];
  for (let i = 0; i < h.length; i += step) pts.push(`${((i / (h.length - 1)) * 80).toFixed(1)},${(22 - ((h[i].bestEver - lo) / span) * 20).toFixed(1)}`);
  pts.push(`80,${(22 - ((h[h.length - 1].bestEver - lo) / span) * 20).toFixed(1)}`);
  return <svg className="runs__spark" viewBox="0 0 80 24" aria-hidden="true"><polyline points={pts.join(' ')} fill="none" stroke="var(--cyan)" strokeWidth={1.5} /></svg>;
}

/** Saved experiments: open / resume / branch / rename / delete / export & import `.imsn`. */
export function RunsDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const services = useServices();
  const challenges = useLab((s) => s.challenges);
  const currentId = useLab((s) => s.experimentId);
  const status = useLab((s) => s.status);
  const showToast = useUi((s) => s.showToast);
  const [list, setList] = useState<ExperimentRecord[] | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const replayRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const reload = useCallback(async () => {
    const db = await getDb().catch(() => null);
    setList(db ? await db.listExperiments().catch(() => []) : []);
  }, []);
  useEffect(() => { if (open) void reload(); }, [open, reload, currentId, status]);
  // modal: focus stays inside the drawer (Tab cycles), Escape closes, focus returns to the opener
  useFocusTrap(panelRef, open, onClose);

  const tree = useMemo(() => buildTree(list ?? []), [list]);
  const title = (id: string) => challenges.find((c) => c.id === id)?.title ?? id;
  const run = async (id: string, f: () => Promise<unknown>) => {
    setBusy(id);
    try { await f(); } catch (e) { showToast(e instanceof Error ? e.message : String(e)); } finally { setBusy(null); void reload(); }
  };

  if (!open) return null;
  return (
    <div className="runs-scrim" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="runs" role="dialog" aria-modal="true" aria-labelledby="runs-title" ref={panelRef} tabIndex={-1}>
        <header className="runs__head">
          <h2 id="runs-title">Runs</h2>
          <span className="faint">{list ? `${list.length} saved` : 'Loading…'}</span>
          <button type="button" className="btn btn--sm runs__first-action" onClick={() => fileRef.current?.click()} disabled={!services}><Icon name="upload" />Import .imsn</button>
          <button type="button" className="btn btn--sm" onClick={() => replayRef.current?.click()} title="Play an exported replay recording (.imrp) in the viewport"><Icon name="replay" />Open replay…</button>
          <input ref={replayRef} type="file" accept=".imrp,application/octet-stream" hidden aria-label="Replay file" onChange={(e) => {
            const f = e.target.files?.[0]; e.target.value = '';
            void openReplayFromInput(f).then((ok) => { if (ok) onClose(); });
          }} />
          <input ref={fileRef} type="file" accept=".imsn,application/octet-stream" hidden onChange={async (e) => {
            const f = e.target.files?.[0]; e.target.value = '';
            if (!f || !services) return;
            await run('import', async () => {
              if (f.size > 64 * 1024 * 1024) throw new Error('That file is too large to be an experiment snapshot.');
              const r = await importExperimentSnapshot(services, new Uint8Array(await f.arrayBuffer()));
              showToast(`Imported “${r.experiment.name}”${r.challengeAdded ? ' and its challenge' : ''}.${r.dropped ? ` ${r.dropped} invalid genomes were dropped.` : ''}`);
            });
          }} />
          <button type="button" className="btn btn--ghost btn--icon" aria-label="Close runs" onClick={onClose}><Icon name="close" /></button>
        </header>
        <p className="runs__intro faint">Every experiment is saved with periodic checkpoints. Branching forks a run from its latest checkpoint; the original stays untouched, so branches can be compared side by side.</p>
        {list && list.length === 0 && <p className="muted" style={{ padding: '12px 16px' }}>No saved runs yet. Press Start in the Lab to begin one.</p>}
        <ul className="runs__list">
          {tree.map(({ exp, depth }) => {
            const isCur = exp.id === currentId;
            const gens = exp.history.at(-1)?.generation;
            return (
              <li key={exp.id} className="runs__item" data-current={isCur} style={{ ['--depth' as string]: depth }}>
                {depth > 0 && <span className="runs__branch" aria-hidden="true"><Icon name="branch" /></span>}
                <div className="runs__main">
                  {renaming === exp.id ? (
                    <input className="input" defaultValue={exp.name} aria-label="Run name" autoFocus maxLength={120}
                      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setRenaming(null); }}
                      onBlur={async (e) => { const v = e.target.value.trim(); setRenaming(null); if (v && v !== exp.name) await run(exp.id, async () => (await getDb()).updateExperiment(exp.id, { name: v })); }} />
                  ) : (
                    <div className="runs__name">{exp.name}{isCur && <span className="badge badge--good">current</span>}</div>
                  )}
                  <div className="runs__meta faint">
                    <span>{title(exp.challengeId)}</span> · <span>{exp.config.algorithm}</span> · <span className="num">{gens !== undefined ? `${gens + 1} gens` : 'no gens'}</span> · best <span className="num">{Number.isFinite(exp.bestFitness) && exp.bestFitness > -1e300 ? fmtFit(exp.bestFitness) : '—'}</span>
                    {' · '}<time dateTime={new Date(exp.updatedAt).toISOString()}>{new Date(exp.updatedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</time>
                    {exp.parentId && <> · branched @ gen {exp.branchedFromGeneration ?? '?'}</>} · {exp.status}
                  </div>
                </div>
                <Spark exp={exp} />
                <div className="runs__actions" role="group" aria-label={`Actions for ${exp.name}`}>
                  <button type="button" className="btn btn--sm" disabled={!services || busy !== null || isCur} onClick={() => services && run(exp.id, async () => { await openExperiment(services, exp.id); onClose(); })} title="Show this run’s history and best design without running it">Open</button>
                  <button type="button" className="btn btn--sm" disabled={!services || busy !== null || (isCur && (status === 'running' || status === 'starting'))} onClick={() => services && run(exp.id, async () => { await resumeExperiment(services, exp.id); onClose(); })} title="Continue evolving from the latest checkpoint"><Icon name="play" />Resume</button>
                  <button type="button" className="btn btn--sm" disabled={!services || busy !== null} onClick={() => services && run(exp.id, async () => { await branchSavedExperiment(services, exp.id); onClose(); })} title="Fork a new run from the latest checkpoint; this one is kept"><Icon name="branch" />Branch</button>
                  <button type="button" className="btn btn--sm btn--ghost" onClick={() => setRenaming(exp.id)} aria-label={`Rename ${exp.name}`}>Rename</button>
                  <button type="button" className="btn btn--sm btn--ghost" disabled={!services || busy !== null} aria-label={`Export ${exp.name} as .imsn`} title="Download an experiment snapshot (.imsn)"
                    onClick={() => services && run(exp.id, () => downloadExperimentSnapshot(services, exp))}><Icon name="download" />.imsn</button>
                  <button type="button" className="btn btn--sm btn--ghost btn--danger" disabled={busy !== null || (isCur && (status === 'running' || status === 'paused'))} aria-label={`Delete ${exp.name}`}
                    onClick={() => { if (confirm(`Delete “${exp.name}” and its checkpoints? Branches made from it are kept.`)) void run(exp.id, async () => { await (await getDb()).deleteExperiment(exp.id); if (isCur) useLab.getState().setExperimentId(null); }); }}><Icon name="trash" /></button>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
