import { useEffect, useRef, useState } from 'react';
import { useLab } from '../state/labStore';
import { stableProgress, type StableProgress } from './genProgress';

function fmtDur(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} min ${String(s % 60).padStart(2, '0')} s` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

/** Within-generation progress (evaluations done / submitted) with an ETA, next to the run controls. */
export function GenProgress({ compact = false }: { compact?: boolean }) {
  const status = useLab((s) => s.status);
  const tp = useLab((s) => s.throughput);
  const [, tick] = useState(0);
  const running = status === 'running' || status === 'starting';
  // re-render once a second so elapsed / ETA move between throughput updates
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => tick((x) => x + 1), 1000);
    return () => clearInterval(id);
  }, [running]);
  const stable = useRef<StableProgress | null>(null);
  if (!running) { stable.current = null; return null; }
  const g = tp?.generation;
  if (g && g.total > 0) stable.current = stableProgress(stable.current, g);
  const sp = stable.current;
  if (!g || g.total === 0 || !sp) {
    return (
      <div className="genprog" data-state="warmup">
        <span className="genprog__bar" aria-hidden="true"><i className="genprog__indet" /></span>
        {!compact && <span className="genprog__t">{status === 'starting' ? 'Starting workers…' : 'Preparing generation…'}</span>}
      </div>
    );
  }
  const pct = sp.fraction * 100;
  const elapsed = performance.now() - g.startedAt;
  const eta = sp.done > 0 ? (elapsed / sp.done) * (sp.total - sp.done) : tp && tp.generationMs > 0 ? Math.max(0, tp.generationMs - elapsed) : null;
  const queued = sp.grew ? ', more candidates queued for re-tests' : '';
  const label = g.warmingUp
    ? `Generation ${g.index}: warming up workers (compiling physics), ${sp.total} to evaluate`
    : `Generation ${g.index}: ${sp.done} of ${sp.total} evaluated${queued}${eta !== null ? `, about ${fmtDur(eta)} left` : ''}`;
  return (
    <div className="genprog" data-state={g.warmingUp ? 'warmup' : 'run'} title={label}>
      <span className="genprog__bar" role="progressbar" aria-label={`Generation ${g.index} progress`} aria-valuemin={0} aria-valuemax={sp.total} aria-valuenow={sp.done} aria-valuetext={label}>
        {g.warmingUp ? <i className="genprog__indet" /> : <i style={{ width: `${pct}%` }} />}
      </span>
      {!compact && (
        <span className="genprog__t num">
          {g.warmingUp ? 'warming up…' : <>{sp.done}/{sp.total}{eta !== null && sp.done < sp.total && <span className="faint"> · ~{fmtDur(eta)}</span>}</>}
        </span>
      )}
    </div>
  );
}
