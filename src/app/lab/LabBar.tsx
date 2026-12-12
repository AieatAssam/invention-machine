import { useId, useMemo, useState } from 'react';
import { CHALLENGE_CATEGORIES } from '@/core';
import { Icon } from '../components/Icon';
import { Readout } from '../components/controls';
import { fmtSi } from '../format';
import { href } from '../router';
import { useServices } from '../services/context';
import { branchExperiment, resetExperiment, startExperiment } from '../state/labActions';
import { useLab } from '../state/labStore';
import { MOBILE_Q } from './useIsMobile';
import { useGoalUi } from './goalState';
import { useUi } from '../state/uiStore';
import { GenProgress } from './GenProgress';
import { CAT_LABEL } from './LabLanding';
import { LabExportMenu } from './LabExportMenu';
import { RunsDrawer } from './RunsDrawer';

const STATUS_TEXT: Record<string, string> = { idle: 'Ready', starting: 'Starting…', running: 'Evolving', paused: 'Paused', stopping: 'Stopping…', stopped: 'Stopped', error: 'Error' };

export function LabBar() {
  const services = useServices();
  const challenges = useLab((s) => s.challenges);
  const challengeId = useLab((s) => s.challengeId);
  const setChallengeId = useLab((s) => s.setChallengeId);
  const status = useLab((s) => s.status);
  const msg = useLab((s) => s.statusMessage);
  const gen = useLab((s) => s.history.at(-1)?.generation);
  const tp = useLab((s) => s.throughput);
  const showToast = useUi((s) => s.showToast);
  const id = useId();
  const [runsOpen, setRunsOpen] = useState(false);
  const active = status === 'running' || status === 'paused' || status === 'starting';
  // 100+ challenges: group the list by category (review L16), in the library's category order
  const groups = useMemo(() => {
    const by = new Map<string, typeof challenges>();
    for (const c of challenges) (by.get(c.category) ?? by.set(c.category, []).get(c.category)!).push(c);
    const order = [...CHALLENGE_CATEGORIES as readonly string[], ...[...by.keys()].filter((k) => !(CHALLENGE_CATEGORIES as readonly string[]).includes(k))];
    return order.filter((k) => by.has(k)).map((k) => [k, by.get(k)!] as const);
  }, [challenges]);
  // A challenge the user picks for the first time opens its goal on the phone, in the same event
  // (so it can never race a tab the user taps next). Challenges set by URL or hand-off do not.
  const chooseChallenge = (id: string) => {
    setChallengeId(id);
    const g = useGoalUi.getState();
    if (typeof matchMedia === 'function' && matchMedia(MOBILE_Q).matches && !g.tabChosen && g.markSeen(id)) useUi.getState().setMobileTab('goal');
  };
  const guard = (p: Promise<unknown> | undefined) => p?.catch((e) => showToast(`Could not complete: ${e instanceof Error ? e.message : String(e)}`));

  return (
    <div className="labbar" role="toolbar" aria-label="Experiment">
      <button type="button" className="btn btn--ghost btn--icon show-sm" aria-label="Open navigation" onClick={() => useUi.getState().setDrawer(true)}><Icon name="menu" /></button>
      <div className="labbar__challenge">
        <label htmlFor={id} className="sr-only">Challenge</label>
        <select id={id} className="select" value={challengeId ?? ''} disabled={active} onChange={(e) => chooseChallenge(e.target.value)}>
          {groups.map(([cat, list]) => (
            <optgroup key={cat} label={CAT_LABEL[cat as keyof typeof CAT_LABEL] ?? cat}>
              {list.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
            </optgroup>
          ))}
        </select>
        <a className="btn btn--ghost btn--sm hide-sm labbar__browse" href={href('challenges')}>Browse</a>
      </div>
      <div className="labbar__run">
        {!active || status === 'starting' ? (
          <button type="button" className="btn btn--primary" disabled={!services || !challengeId || status === 'starting'} onClick={() => services && guard(startExperiment(services))}>
            <Icon name="play" /><span>Start</span>
          </button>
        ) : status === 'running' ? (
          <button type="button" className="btn btn--primary" aria-label="Pause" onClick={() => guard(services?.experiment.pause())}><Icon name="pause" /><span className="hide-sm">Pause</span></button>
        ) : (
          <button type="button" className="btn btn--primary" aria-label="Resume" onClick={() => guard(services?.experiment.resume())}><Icon name="play" /><span className="hide-sm">Resume</span></button>
        )}
        <button type="button" className="btn btn--icon hide-sm" aria-label="Run one generation" title="Run one generation" disabled={!services || status !== 'paused'} onClick={() => guard(services?.experiment.step())}><Icon name="step" /></button>
        <button type="button" className="btn btn--icon hide-sm" aria-label="Stop" title="Stop" disabled={!active} onClick={() => guard(services?.experiment.stop())}><Icon name="stop" /></button>
        <button type="button" className="btn btn--icon hide-sm" aria-label="Reset (clear this run)" title="Reset" disabled={!services || status === 'idle'} onClick={() => services && guard(resetExperiment(services))}><Icon name="reset" /></button>
        <button type="button" className="btn hide-sm" title="Fork this run from its current state" disabled={!services || !active || gen === undefined} onClick={() => services && guard(branchExperiment(services))} aria-label="Branch"><Icon name="branch" /><span className="labbar__branch-l">Branch</span></button>
      </div>
      <span className="status" data-status={status} role="status" aria-live="polite" title={msg}>
        <span className="dot" aria-hidden="true" /><span className={gen !== undefined ? 'hide-sm' : undefined}>{STATUS_TEXT[status] ?? status}</span>{gen !== undefined && <span className="num faint"><span className="hide-sm"> · </span>gen {gen}</span>}
      </span>
      <GenProgress />
      <div className="labbar__more">
        <button type="button" className="btn btn--sm labbar__runs" onClick={() => setRunsOpen(true)} aria-haspopup="dialog" aria-label="Runs" title="Saved runs: open, resume, branch, export"><Icon name="tree" /><span className="hide-sm">Runs</span></button>
        <span className="hide-sm"><LabExportMenu /></span>
      </div>
      <RunsDrawer open={runsOpen} onClose={() => setRunsOpen(false)} />
      <div className="labbar__tp" aria-label="Throughput">
        <Readout k="sim steps/s" v={fmtSi(tp?.simStepsPerSec ?? 0)} />
        <Readout k="evals/s" v={fmtSi(tp?.evalsPerSec ?? 0)} />
        <Readout k="workers" v={tp ? `${tp.busyWorkers}/${tp.workers}` : '—'} title={workerTitle(tp)} />
        {!!tp?.safetyTimeouts && <Readout k="timeouts" v={String(tp.safetyTimeouts)} title="Evaluations that hit the wall-clock safety limit even after retries (device overloaded)" />}
        <Readout k="gen time" v={tp?.generationMs ? `${fmtSi(tp.generationMs)}` : '—'} unit="ms" />
      </div>
    </div>
  );
}

/** Worker details for the throughput readout's tooltip: memory and recycling (review M11). */
function workerTitle(tp: { busyWorkers: number; workers: number; recycled?: number; wasmBytes?: number } | null): string | undefined {
  if (!tp) return undefined;
  const parts = [`${tp.busyWorkers} of ${tp.workers} workers busy`];
  if (tp.wasmBytes) parts.push(`physics memory ${(tp.wasmBytes / 2 ** 20).toFixed(0)} MiB`);
  if (tp.recycled) parts.push(`${tp.recycled} worker${tp.recycled === 1 ? '' : 's'} recycled to free memory`);
  return parts.join(' · ');
}
