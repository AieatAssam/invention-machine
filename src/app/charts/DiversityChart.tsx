import { useMemo } from 'react';
import type { GenerationStats } from '@/core';
import { AxisBottom, downsample, fmtTick, linear, path, Tip, useCursor, useWidth } from './kit';

type Row = { key: keyof GenerationStats; label: string; color: string; fmt: (v: number) => string };
const ROWS: Row[] = [
  { key: 'genotypicDiversity', label: 'Genotypic diversity', color: 'var(--cyan)', fmt: (v) => v.toFixed(2) },
  { key: 'behavioralDiversity', label: 'Behavioural diversity', color: 'var(--magenta)', fmt: (v) => v.toFixed(2) },
  { key: 'speciesCount', label: 'Species', color: 'var(--amber)', fmt: (v) => String(Math.round(v)) },
];
const ROW_H = 58, M = { l: 44, r: 16, t: 6 };

/** Small multiples (one y-scale each — never a dual axis) sharing the generation axis. */
export function DiversityChart({ history }: { history: GenerationStats[] }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const data = useMemo(() => downsample(history, 300), [history]);
  const rows = useMemo(() => (history.some((h) => h.coverage > 0) ? [...ROWS, { key: 'coverage' as const, label: 'Map coverage', color: 'var(--green)', fmt: (v: number) => `${Math.round(v * 100)}%` }] : ROWS), [history]);
  const { idx, setIdx, onKeyDown } = useCursor(data.length);
  const H = rows.length * (ROW_H + 18) + 40;
  const x = linear([data[0]?.generation ?? 0, data.at(-1)?.generation ?? 1], [M.l, width - M.r], 6, false);
  const cur = idx !== null ? data[idx] : null;
  const last = history.at(-1);

  return (
    <figure style={{ margin: 0 }}>
      <figcaption className="chart-title">Diversity by generation</figcaption>
      <p className="chart-caption">Falling diversity with flat fitness usually means the search has converged; speciation and novelty push back.</p>
      <div ref={ref} className="chart-wrap">
        {data.length < 2 ? <p className="faint">Waiting for data…</p> : (
          <svg className="chart" width={width} height={H} viewBox={`0 0 ${width} ${H}`} tabIndex={0} role="img" onKeyDown={onKeyDown} onBlur={() => setIdx(null)}
            aria-label={`Diversity: genotypic ${last?.genotypicDiversity.toFixed(2)}, behavioural ${last?.behavioralDiversity.toFixed(2)}, ${last?.speciesCount} species at generation ${last?.generation}.`}
            onPointerMove={(e) => {
              const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
              const px = e.clientX - r.left;
              let b = 0, bd = Infinity; data.forEach((s, i) => { const d = Math.abs(x(s.generation) - px); if (d < bd) { bd = d; b = i; } });
              setIdx(b);
            }} onPointerLeave={() => setIdx(null)}>
            {rows.map((row, ri) => {
              const top = M.t + ri * (ROW_H + 18) + 14;
              const vals = data.map((s) => s[row.key] as number);
              const y = linear([0, Math.max(...vals, row.key === 'speciesCount' ? 2 : 0.1)], [top + ROW_H, top], 3);
              const end = vals.at(-1) ?? 0;
              return (
                <g key={row.key}>
                  <text className="label" x={M.l} y={top - 4}>{row.label}</text>
                  <text className="direct" x={width - M.r} y={top - 4} textAnchor="end">{row.fmt(cur ? (cur[row.key] as number) : end)}</text>
                  <g className="grid">{y.ticks.map((t) => <line key={t} x1={M.l} x2={width - M.r} y1={y(t)} y2={y(t)} />)}</g>
                  <g className="axis">{y.ticks.map((t) => <text key={t} x={M.l - 6} y={y(t) + 3} textAnchor="end">{fmtTick(t)}</text>)}</g>
                  <path d={path(data.map((s) => [x(s.generation), y(s[row.key] as number)]))} fill="none" stroke={row.color} strokeWidth={1.6} />
                  {cur && <circle cx={x(cur.generation)} cy={y(cur[row.key] as number)} r={3.5} fill="var(--bg-1)" stroke={row.color} strokeWidth={1.5} />}
                </g>
              );
            })}
            {cur && <line x1={x(cur.generation)} x2={x(cur.generation)} y1={M.t} y2={H - 40} stroke="var(--ink-3)" strokeDasharray="2 2" />}
            <AxisBottom x={x} y={H - 40} label="generation" />
          </svg>
        )}
        {cur && <Tip x={x(cur.generation)} y={0} width={width}>Generation <span className="num">{cur.generation}</span></Tip>}
      </div>
    </figure>
  );
}
