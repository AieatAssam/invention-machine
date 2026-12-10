import { useId, useState } from 'react';
import { Icon } from '../components/Icon';
import { Readout } from '../components/controls';
import { fmtSi } from '../format';
import { href } from '../router';
import { useServices } from '../services/context';
import { branchExperiment, resetExperiment, startExperiment } from '../state/labActions';
import { useLab } from '../state/labStore';
import { useUi } from '../state/uiStore';
import { GenProgress } from './GenProgress';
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
  const guard = (p: Promise<unknown> | undefined) => p?.catch((e) => showToast(`Could not complete: ${e instanceof Error ? e.message : String(e)}`));

  return (
    <div className="labbar" role="toolbar" aria-label="Experiment">
      <button type="button" className="btn btn--ghost btn--icon show-sm" aria-label="Open navigation" onClick={() => useUi.getState().setDrawer(true)}><Icon name="menu" /></button>
      <div className="labbar__challenge">
        <label htmlFor={id} className="sr-only">Challenge</label>
        <select id={id} className="select" value={challengeId ?? ''} disabled={active} onChange={(e) => setChallengeId(e.target.value)}>
          {challenges.map((c) => <option key={c.id} value={c.id}>{c.title} · {c.category}</option>)}
        </select>
        <a className="btn btn--ghost btn--sm hide-sm" href={href('challenges')} style={{ textDecoration: 'none' }}>Browse</a>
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
        <button type="button" className="btn hide-sm" title="Fork this run from its current state" disabled={!services || !active || gen === undefined} onClick={() => services && guard(branchExperiment(services))}><Icon name="branch" />Branch</button>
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
        <Readout k="workers" v={tp ? `${tp.busyWorkers}/${tp.workers}` : '—'} />
        <Readout k="gen time" v={tp?.generationMs ? `${fmtSi(tp.generationMs)}` : '—'} unit="ms" />
      </div>
    </div>
  );
}
