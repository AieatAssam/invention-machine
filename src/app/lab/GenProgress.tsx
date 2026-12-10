import { useEffect, useState } from 'react';
import { useLab } from '../state/labStore';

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
  if (!running) return null;
  const g = tp?.generation;
  if (!g || g.total === 0) {
    return (
      <div className="genprog" data-state="warmup" role="status" aria-live="off">
        <span className="genprog__bar" aria-hidden="true"><i className="genprog__indet" /></span>
        {!compact && <span className="genprog__t">{status === 'starting' ? 'Starting workers…' : 'Preparing generation…'}</span>}
      </div>
    );
  }
  const pct = Math.min(100, (g.done / g.total) * 100);
  const elapsed = performance.now() - g.startedAt;
  const eta = g.done > 0 ? (elapsed / g.done) * (g.total - g.done) : tp && tp.generationMs > 0 ? Math.max(0, tp.generationMs - elapsed) : null;
  const label = g.warmingUp
    ? `Generation ${g.index}: warming up workers (compiling physics), ${g.total} to evaluate`
    : `Generation ${g.index}: ${g.done} of ${g.total} evaluated${eta !== null ? `, about ${fmtDur(eta)} left` : ''}`;
  return (
    <div className="genprog" data-state={g.warmingUp ? 'warmup' : 'run'} title={label}>
      <span className="genprog__bar" role="progressbar" aria-label={`Generation ${g.index} progress`} aria-valuemin={0} aria-valuemax={g.total} aria-valuenow={g.done} aria-valuetext={label}>
        {g.warmingUp ? <i className="genprog__indet" /> : <i style={{ width: `${pct}%` }} />}
      </span>
      {!compact && (
        <span className="genprog__t num">
          {g.warmingUp ? 'warming up…' : <>{g.done}/{g.total}{eta !== null && g.done < g.total && <span className="faint"> · ~{fmtDur(eta)}</span>}</>}
        </span>
      )}
    </div>
  );
}
