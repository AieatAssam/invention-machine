import { useMemo, useState } from 'react';
import type { GenerationStats } from '@/core';
import { Segmented } from '../components/controls';
import { fmtFit, isDisqualified } from '../format';
import { AxisBottom, AxisLeft, downsample, linear, path, Tip, useCursor, useWidth } from './kit';

const H = 210, M = { t: 12, r: 78, b: 34, l: 44 };

/** Fitness progression: best-ever, generation best, median, and a mean ± 1 sd band. */
export function FitnessChart({ history }: { history: GenerationStats[] }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [xKey, setXKey] = useState<'generation' | 'evaluations'>('generation');
  const data = useMemo(() => downsample(history, 400), [history]);
  const { idx, setIdx, onKeyDown } = useCursor(data.length);

  const geo = useMemo(() => {
    // Auto-range on the lines that matter (best ever, generation best, median) with ~8 % padding;
    // the mean ± sd band is clipped to that range instead of stretching it.
    const vals: number[] = [];
    for (const s of data) for (const v of [s.bestEver, s.best, s.median]) if (Number.isFinite(v) && !isDisqualified(v)) vals.push(v);
    let lo = vals.length ? Math.min(...vals) : 0, hi = vals.length ? Math.max(...vals) : 1;
    const span = Math.max(hi - lo, Math.abs(hi) * 0.05, 1e-3);
    lo -= span * 0.08; hi += span * 0.08;
    const x = linear([data[0]?.[xKey] ?? 0, data.at(-1)?.[xKey] ?? 1], [M.l, width - M.r], 6, false);
    const y = linear([lo, hi], [H - M.b, M.t], 4, false);
    const clamp = (v: number) => Math.max(y.domain[0], Math.min(y.domain[1], isDisqualified(v) ? y.domain[0] : v));
    const pt = (s: GenerationStats, v: number): [number, number] => [x(s[xKey]), y(clamp(v))];
    const band = data.length ? path([...data.map((s) => pt(s, Math.min(s.best, s.mean + s.std))), ...data.slice().reverse().map((s) => pt(s, Math.max(s.worst, s.mean - s.std)))]) + 'Z' : '';
    return {
      x, y, band,
      bestEver: path(data.map((s) => pt(s, s.bestEver))),
      best: path(data.map((s) => pt(s, s.best))),
      median: path(data.map((s) => pt(s, s.median))),
      endY: data.length ? { bestEver: y(clamp(data.at(-1)!.bestEver)), median: y(clamp(data.at(-1)!.median)), best: y(clamp(data.at(-1)!.best)) } : null,
    };
  }, [data, width, xKey]);

  const last = history.at(-1);
  const cur = idx !== null ? data[idx] : null;
  // keep direct labels apart
  const labels = geo.endY ? spread([{ k: 'Best ever', y: geo.endY.bestEver }, { k: 'Gen best', y: geo.endY.best }, { k: 'Median', y: geo.endY.median }], 12) : [];

  return (
    <figure style={{ margin: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <figcaption className="chart-title">Fitness by {xKey === 'generation' ? 'generation' : 'evaluations'}</figcaption>
        <Segmented label="X axis" value={xKey} onChange={setXKey} options={[{ value: 'generation', label: 'Generations' }, { value: 'evaluations', label: 'Evaluations' }]} />
      </div>
      <div className="legend" aria-hidden="true">
        <span><i style={{ background: 'var(--cyan)', height: 2 }} />Best ever</span>
        <span><i style={{ background: 'var(--cyan)', opacity: 0.5, height: 1 }} />Generation best</span>
        <span><i style={{ background: 'var(--ink-2)' }} />Median</span>
        <span><i style={{ background: 'rgba(165,176,186,.22)', height: 8 }} />Mean ± 1 sd</span>
      </div>
      <div ref={ref} className="chart-wrap">
        {data.length < 2 ? <p className="faint" style={{ height: H, margin: 0, paddingTop: 40 }}>The chart starts after two generations.</p> : (
          <svg className="chart" width={width} height={H} viewBox={`0 0 ${width} ${H}`} tabIndex={0} role="img"
            aria-label={`Fitness over ${history.length} generations. Best ever ${fmtFit(last?.bestEver)}, current median ${fmtFit(last?.median)}. Use left and right arrow keys to read values.`}
            onKeyDown={onKeyDown} onBlur={() => setIdx(null)}
            onPointerMove={(e) => {
              const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
              const px = e.clientX - r.left;
              let best = 0, bd = Infinity;
              data.forEach((s, i) => { const d = Math.abs(geo.x(s[xKey]) - px); if (d < bd) { bd = d; best = i; } });
              setIdx(best);
            }} onPointerLeave={() => setIdx(null)}>
            <AxisLeft y={geo.y} x={M.l} width={width - M.l - M.r} label="fitness" />
            <AxisBottom x={geo.x} y={H - M.b} label={xKey === 'generation' ? 'generation' : 'evaluations'} />
            <path d={geo.band} fill="rgba(165,176,186,.13)" />
            <path d={geo.median} fill="none" stroke="var(--ink-2)" strokeWidth={1.5} />
            <path d={geo.best} fill="none" stroke="var(--cyan)" strokeOpacity={0.5} strokeWidth={1} />
            <path d={geo.bestEver} fill="none" stroke="var(--cyan)" strokeWidth={2} strokeLinejoin="round" />
            {labels.map((l) => <text key={l.k} className="direct" x={width - M.r + 6} y={l.y + 4}>{l.k}</text>)}
            {cur && (
              <g aria-hidden="true">
                <line x1={geo.x(cur[xKey])} x2={geo.x(cur[xKey])} y1={M.t} y2={H - M.b} stroke="var(--ink-3)" strokeDasharray="2 2" />
                <circle cx={geo.x(cur[xKey])} cy={geo.y(Math.max(geo.y.domain[0], cur.bestEver))} r={4} fill="var(--bg-1)" stroke="var(--cyan)" strokeWidth={2} />
              </g>
            )}
          </svg>
        )}
        {cur && (
          <Tip x={geo.x(cur[xKey])} y={M.t} width={width}>
            <div>Generation <span className="num">{cur.generation}</span> · <span className="num">{cur.evaluations}</span> evals</div>
            <div>Best ever <span className="num">{fmtFit(cur.bestEver)}</span></div>
            <div>Gen best <span className="num">{fmtFit(cur.best)}</span> · median <span className="num">{fmtFit(cur.median)}</span></div>
            <div>Mean <span className="num">{fmtFit(cur.mean)}</span> ± <span className="num">{cur.std.toFixed(3)}</span></div>
          </Tip>
        )}
      </div>
      {history.length >= 2 && (
        <details className="chart-data">
          <summary>Data table</summary>
          <table className="table num">
            <caption className="sr-only">Fitness per generation (latest {Math.min(20, history.length)})</caption>
            <thead><tr><th scope="col">Gen</th><th scope="col">Evals</th><th scope="col">Best ever</th><th scope="col">Gen best</th><th scope="col">Median</th><th scope="col">Mean ± sd</th></tr></thead>
            <tbody>
              {history.slice(-20).reverse().map((s) => (
                <tr key={s.generation}><td>{s.generation}</td><td>{s.evaluations}</td><td>{fmtFit(s.bestEver)}</td><td>{fmtFit(s.best)}</td><td>{fmtFit(s.median)}</td><td>{fmtFit(s.mean)} ± {s.std.toFixed(3)}</td></tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </figure>
  );
}

export function spread<T extends { y: number }>(items: T[], gap: number): T[] {
  const s = items.map((i) => ({ ...i })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < s.length; i++) if (s[i].y - s[i - 1].y < gap) s[i].y = s[i - 1].y + gap;
  return s;
}
