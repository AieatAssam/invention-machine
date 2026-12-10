import { useEffect, useMemo, useRef, useState } from 'react';
import { ALGORITHM_IDS, type AlgorithmId } from '@/core';
import { AxisBottom, AxisLeft, linear, path, useWidth } from '../charts/kit';
import { spread } from '../charts/FitnessChart';
import { Icon } from '../components/Icon';
import { NumberField, Switch } from '../components/controls';
import { fmtFit, SPECIES_COLORS } from '../format';
import { ALGORITHMS } from '../lab/algorithms';
import { useServices } from '../services/context';
import type { ComparisonHandle, ComparisonProgress } from '../services/LabServices';
import { useLab } from '../state/labStore';

/** Fixed colour per algorithm; random search is the neutral baseline. */
const algoColor = (a: AlgorithmId) => (a === 'random' ? '#9aa5b1' : SPECIES_COLORS[ALGORITHM_IDS.indexOf(a)]);
const algoName = (a: AlgorithmId) => ALGORITHMS.find((x) => x.id === a)?.name ?? a;

function quantile(sorted: number[], q: number) {
  if (!sorted.length) return NaN;
  const p = (sorted.length - 1) * q, lo = Math.floor(p), hi = Math.ceil(p);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (p - lo);
}

export function CompareScreen() {
  const services = useServices();
  const challenges = useLab((s) => s.challenges);
  const labChallenge = useLab((s) => s.challengeId);
  const config = useLab((s) => s.config);
  const perfMode = useLab((s) => s.perfMode);
  const [challengeId, setChallengeId] = useState<string>(labChallenge ?? '');
  const [algos, setAlgos] = useState<AlgorithmId[]>(['ga', 'novelty', 'random']);
  const [runs, setRuns] = useState(5);
  const [gens, setGens] = useState(60);
  const [pop, setPop] = useState(32);
  const [progress, setProgress] = useState<ComparisonProgress | null>(null);
  const handle = useRef<ComparisonHandle | null>(null);
  const running = !!progress && !progress.done;
  useEffect(() => { if (!challengeId && labChallenge) setChallengeId(labChallenge); }, [labChallenge, challengeId]);
  useEffect(() => () => handle.current?.cancel(), []);

  const start = () => {
    if (!services || !challengeId) return;
    handle.current?.cancel();
    handle.current = services.compare({ challengeId, algorithms: algos, runs, generations: gens, config: { ...config, populationSize: pop }, perfMode }, (p) => setProgress({ ...p, runs: p.runs.map((r) => ({ ...r })) }));
  };

  const summary = useMemo(() => {
    if (!progress) return [];
    return algos.map((a) => {
      const rs = progress.runs.filter((r) => r.algorithm === a);
      const len = Math.max(0, ...rs.map((r) => r.history.length));
      const median: [number, number][] = [], lo: [number, number][] = [], hi: [number, number][] = [];
      for (let g = 0; g < len; g++) {
        const v = rs.map((r) => r.history[g]?.bestEver).filter((x): x is number => x !== undefined).sort((p, q) => p - q);
        median.push([g, quantile(v, 0.5)]); lo.push([g, quantile(v, 0.25)]); hi.push([g, quantile(v, 0.75)]);
      }
      const finals = rs.map((r) => r.history.at(-1)?.bestEver ?? NaN).filter(Number.isFinite).sort((p, q) => p - q);
      const solved = rs.filter((r) => r.history.some((h) => h.successFraction > 0)).length;
      return { a, median, lo, hi, finals, solved, runs: rs.length };
    });
  }, [progress, algos]);

  return (
    <div className="page">
      <header className="page__head">
        <div>
          <h1 className="page__title">Compare algorithms</h1>
          <p className="page__sub">Run several search strategies on the same challenge with independent seeds and compare how quickly — and how reliably — they improve.</p>
        </div>
      </header>
      <div className="page__body compare">
        <section aria-label="Comparison setup" style={{ display: 'grid', gap: 14, maxWidth: 420 }}>
          <div className="field">
            <label className="field__label" htmlFor="cmp-ch">Challenge</label>
            <select id="cmp-ch" className="select" value={challengeId} onChange={(e) => setChallengeId(e.target.value)} disabled={running}>
              {challenges.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
            </select>
          </div>
          <fieldset disabled={running}>
            <legend className="field__label" style={{ marginBottom: 4 }}>Algorithms</legend>
            {ALGORITHMS.map((a) => (
              <Switch key={a.id} label={<span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}><span className="dot" style={{ background: algoColor(a.id) }} />{a.name}</span>}
                checked={algos.includes(a.id)} onChange={(v) => setAlgos((cur) => (v ? ALGORITHM_IDS.filter((x) => x === a.id || cur.includes(x)) : cur.filter((x) => x !== a.id)))} />
            ))}
          </fieldset>
          <div className="form-grid">
            <NumberField label="Seeds per algorithm" value={runs} min={1} max={30} onChange={setRuns} disabled={running} />
            <NumberField label="Generations" value={gens} min={5} max={1000} onChange={setGens} disabled={running} />
            <NumberField label="Population" value={pop} min={8} max={512} step={8} onChange={setPop} disabled={running} />
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            {running
              ? <button type="button" className="btn btn--danger" onClick={() => handle.current?.cancel()}><Icon name="stop" />Cancel</button>
              : <button type="button" className="btn btn--primary" disabled={!services || algos.length === 0 || !challengeId} onClick={start}><Icon name="play" />Run comparison</button>}
          </div>
          {progress && <p className="faint num" role="status">{progress.completed} / {progress.total} runs complete</p>}
          {!services && <p className="muted">The engine is not available, so comparisons cannot run.</p>}
        </section>
        <section aria-label="Results" style={{ minWidth: 0 }}>
          {!progress ? (
            <div className="empty"><h2>No comparison yet</h2><p>Choose algorithms and press “Run comparison”. Each line shows the median best-so-far fitness across seeds; the band spans the middle half of runs.</p></div>
          ) : (
            <>
              <CompareChart summary={summary} />
              <table className="table" style={{ marginTop: 16 }}>
                <caption className="sr-only">Final best fitness by algorithm</caption>
                <thead><tr><th scope="col">Algorithm</th><th scope="col">Median final</th><th scope="col">IQR</th><th scope="col">Solved</th></tr></thead>
                <tbody>
                  {summary.slice().sort((p, q) => quantile(q.finals, 0.5) - quantile(p.finals, 0.5)).map((s) => (
                    <tr key={s.a}>
                      <th scope="row" style={{ color: 'var(--ink)' }}><span className="dot" style={{ background: algoColor(s.a), marginRight: 8 }} />{algoName(s.a)}</th>
                      <td>{fmtFit(quantile(s.finals, 0.5))}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{fmtFit(quantile(s.finals, 0.25))} – {fmtFit(quantile(s.finals, 0.75))}</td>
                      <td>{s.solved} / {s.runs}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </section>
      </div>
    </div>
  );
}

function CompareChart({ summary }: { summary: { a: AlgorithmId; median: [number, number][]; lo: [number, number][]; hi: [number, number][] }[] }) {
  const [ref, width] = useWidth<HTMLDivElement>(600);
  const H = 300, M = { l: 44, r: 120, t: 10, b: 34 };
  const all = summary.flatMap((s) => [...s.lo, ...s.hi].map((p) => p[1])).filter(Number.isFinite);
  const maxG = Math.max(1, ...summary.map((s) => s.median.length - 1));
  const x = linear([0, maxG], [M.l, width - M.r], 6, false);
  const y = linear([all.length ? Math.min(...all) : 0, all.length ? Math.max(...all) : 1], [H - M.b, M.t], 5);
  const labels = spread(summary.filter((s) => s.median.length).map((s) => ({ a: s.a, y: y(s.median.at(-1)![1]) })), 13);
  return (
    <figure style={{ margin: 0 }}>
      <figcaption className="chart-title">Median best-so-far fitness by generation</figcaption>
      <div className="legend" aria-hidden="true">{summary.map((s) => <span key={s.a}><i style={{ background: algoColor(s.a) }} />{algoName(s.a)}</span>)}<span><i style={{ background: 'rgba(165,176,186,.25)', height: 8 }} />Interquartile range</span></div>
      <div ref={ref}>
        <svg className="chart" width={width} height={H} viewBox={`0 0 ${width} ${H}`} role="img" aria-label={`Comparison chart of ${summary.length} algorithms. See the table below for values.`}>
          <AxisLeft y={y} x={M.l} width={width - M.l - M.r} label="fitness" />
          <AxisBottom x={x} y={H - M.b} label="generation" />
          {summary.map((s) => s.median.length > 1 && (
            <g key={s.a}>
              <path d={path([...s.hi.map(([g, v]) => [x(g), y(v)] as [number, number]), ...s.lo.slice().reverse().map(([g, v]) => [x(g), y(v)] as [number, number])]) + 'Z'} fill={algoColor(s.a)} opacity={0.12} />
              <path d={path(s.median.map(([g, v]) => [x(g), y(v)]))} fill="none" stroke={algoColor(s.a)} strokeWidth={2} strokeDasharray={s.a === 'random' ? '5 3' : undefined} />
            </g>
          ))}
          {labels.map((l) => <text key={l.a} className="direct" x={width - M.r + 6} y={l.y + 4}>{algoName(l.a)}</text>)}
        </svg>
      </div>
    </figure>
  );
}
