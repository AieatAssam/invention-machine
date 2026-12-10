import { useMemo, useState, type KeyboardEvent } from 'react';
import { BEHAVIOR_LABELS, type ChallengeSpec, type Individual } from '@/core';
import { fmtFit, isDisqualified, shortId } from '../format';
import { AxisBottom, AxisLeft, linear, Tip, useWidth } from './kit';

/** Sequential single-hue ramp (blue, dark → light on the dark surface). */
const RAMP = ['#1757ac', '#1b64be', '#2370cd', '#257de0', '#338ced', '#519ced', '#84b9f3', '#cce3fd'];
const rampColor = (t: number) => RAMP[Math.max(0, Math.min(RAMP.length - 1, Math.floor(t * RAMP.length)))];

export function MapElitesHeatmap({ archive, dims, resolution, onFeature, featuredId }: {
  archive: Individual[]; dims: [number, number]; resolution: number; onFeature: (id: string) => void; featuredId: string | null;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [cursor, setCursor] = useState<[number, number] | null>(null);
  const res = Math.max(2, resolution);
  const cells = useMemo(() => {
    const m = new Map<string, Individual>();
    for (const ind of archive) {
      const bx = Math.min(res - 1, Math.max(0, Math.floor((ind.result.behavior[dims[0]] ?? 0) * res)));
      const by = Math.min(res - 1, Math.max(0, Math.floor((ind.result.behavior[dims[1]] ?? 0) * res)));
      const k = `${bx},${by}`;
      const cur = m.get(k);
      if (!cur || cur.result.fitness < ind.result.fitness) m.set(k, ind);
    }
    return m;
  }, [archive, dims, res]);
  const fits = [...cells.values()].map((c) => c.result.fitness).filter((f) => !isDisqualified(f));
  const lo = fits.length ? Math.min(...fits) : 0, hi = fits.length ? Math.max(...fits) : 1;
  const M = { l: 40, r: 10, t: 8, b: 36 };
  const size = Math.max(120, Math.min(width - M.l - M.r - 16, 300));
  const cs = size / res;
  const H = size + M.t + M.b;
  const x = linear([0, 1], [M.l, M.l + size], 4, false), y = linear([0, 1], [M.t + size, M.t], 4, false);
  const curInd = cursor ? cells.get(`${cursor[0]},${cursor[1]}`) : undefined;

  const onKey = (e: KeyboardEvent) => {
    const c = cursor ?? [0, 0];
    const mv: Record<string, [number, number]> = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
    if (mv[e.key]) { e.preventDefault(); setCursor([Math.max(0, Math.min(res - 1, c[0] + mv[e.key][0])), Math.max(0, Math.min(res - 1, c[1] + mv[e.key][1]))]); }
    else if ((e.key === 'Enter' || e.key === ' ') && curInd) { e.preventDefault(); onFeature(curInd.genome.id); }
    else if (e.key === 'Escape') setCursor(null);
  };

  return (
    <figure style={{ margin: 0 }}>
      <figcaption className="chart-title">Elite map: best fitness per behaviour cell</figcaption>
      <p className="chart-caption">{cells.size} of {res * res} cells filled ({Math.round((cells.size / (res * res)) * 100)}% coverage). Click a cell to feature its elite.</p>
      <div ref={ref} className="chart-wrap">
        <svg className="chart" width={width} height={H} viewBox={`0 0 ${width} ${H}`} tabIndex={0} role="img" onKeyDown={onKey} onBlur={() => setCursor(null)}
          aria-label={`MAP-Elites grid, ${BEHAVIOR_LABELS[dims[0]]} by ${BEHAVIOR_LABELS[dims[1]]}, ${cells.size} filled cells. Arrow keys move, Enter features the elite.`}>
          <rect x={M.l} y={M.t} width={size} height={size} fill="var(--bg-0)" stroke="var(--rule)" />
          {[...cells.entries()].map(([k, ind]) => {
            const [bx, by] = k.split(',').map(Number);
            const t = (ind.result.fitness - lo) / Math.max(1e-9, hi - lo);
            return (
              <rect key={k} x={M.l + bx * cs + 1} y={M.t + (res - 1 - by) * cs + 1} width={Math.max(1, cs - 2)} height={Math.max(1, cs - 2)}
                fill={isDisqualified(ind.result.fitness) ? 'var(--rule-strong)' : rampColor(t)} stroke={ind.genome.id === featuredId ? '#fff' : 'none'} strokeWidth={1.5}
                style={{ cursor: 'pointer' }} onClick={() => onFeature(ind.genome.id)} onPointerEnter={() => setCursor([bx, by])} />
            );
          })}
          {cursor && <rect x={M.l + cursor[0] * cs} y={M.t + (res - 1 - cursor[1]) * cs} width={cs} height={cs} fill="none" stroke="var(--focus)" strokeWidth={1.5} pointerEvents="none" />}
          <AxisBottom x={x} y={M.t + size} label={BEHAVIOR_LABELS[dims[0]]} format={(v) => v.toFixed(1)} />
          <AxisLeft y={y} x={M.l} width={0} format={(v) => v.toFixed(1)} />
          <text className="label" x={M.l + size + 6} y={M.t + 10} transform={`rotate(90 ${M.l + size + 6} ${M.t + 10})`}>{BEHAVIOR_LABELS[dims[1]]} ↑</text>
        </svg>
        {curInd && cursor && (
          <Tip x={M.l + (cursor[0] + 1) * cs} y={M.t + (res - 1 - cursor[1]) * cs} width={width}>
            <div>{shortId(curInd.genome.id)} · fitness <span className="num">{fmtFit(curInd.result.fitness)}</span></div>
            <div className="faint">{BEHAVIOR_LABELS[dims[0]]} {(curInd.result.behavior[dims[0]] ?? 0).toFixed(2)} · {BEHAVIOR_LABELS[dims[1]]} {(curInd.result.behavior[dims[1]] ?? 0).toFixed(2)}</div>
          </Tip>
        )}
      </div>
      <div className="legend" aria-label={`Colour scale from fitness ${fmtFit(lo)} to ${fmtFit(hi)}`}>
        <span className="num">{fmtFit(lo)}</span>
        <span style={{ display: 'inline-flex' }}>{RAMP.map((c) => <i key={c} style={{ background: c, width: 16, height: 8 }} />)}</span>
        <span className="num">{fmtFit(hi)}</span>
      </div>
    </figure>
  );
}

export function ParetoScatter({ population, archive, spec, objectiveIds, onFeature, featuredId }: {
  population: Individual[]; archive: Individual[]; spec: ChallengeSpec | null; objectiveIds: string[]; onFeature: (id: string) => void; featuredId: string | null;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const ids = objectiveIds.length >= 2 ? objectiveIds : (spec?.objectives.map((o) => o.id) ?? Object.keys(population[0]?.result.score.normalized ?? {}));
  const [ax, setAx] = useState(0);
  const [ay, setAy] = useState(1);
  const a = ids[ax], b = ids[ay] ?? ids[0];
  const label = (id: string) => spec?.objectives.find((o) => o.id === id)?.label ?? id;
  const H = 240, M = { l: 44, r: 12, t: 10, b: 36 };
  const [fit, setFit] = useState(true);
  const front = useMemo(() => archive.filter((i) => i.result.valid).slice().sort((p, q) => (p.result.score.normalized[a] ?? 0) - (q.result.score.normalized[a] ?? 0)), [archive, a]);
  const valid = population.filter((i) => i.result.valid);
  const dx = fit ? fitDomain([...valid, ...front].map((i) => i.result.score.normalized[a] ?? 0)) : [0, 1] as [number, number];
  const dy = fit ? fitDomain([...valid, ...front].map((i) => i.result.score.normalized[b] ?? 0)) : [0, 1] as [number, number];
  const x = linear(dx, [M.l, width - M.r], 5, false), y = linear(dy, [H - M.b, M.t], 5, false);
  const tickFmt = (d: [number, number]) => (v: number) => v.toFixed(d[1] - d[0] < 0.2 ? 3 : d[1] - d[0] < 0.6 ? 2 : 1);
  const [hover, setHover] = useState<Individual | null>(null);
  const [cur, setCur] = useState<number | null>(null);
  const shown = hover ?? (cur !== null ? front[cur] : null);
  const pt = (i: Individual): [number, number] => [x(i.result.score.normalized[a] ?? 0), y(i.result.score.normalized[b] ?? 0)];
  if (ids.length < 2) return <p className="muted">Pareto view needs at least two objectives.</p>;

  return (
    <figure style={{ margin: 0 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between' }}>
        <figcaption className="chart-title">Trade-off front (normalised, 1 = best)</figcaption>
        <span style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          <label className="ltl__filter" title="Zoom the axes to the designs present instead of the full 0–1 range"><input type="checkbox" checked={fit} onChange={(e) => setFit(e.target.checked)} /> Zoom to data</label>
          <select className="select" style={{ minHeight: 26, width: 'auto' }} aria-label="X objective" value={ax} onChange={(e) => setAx(Number(e.target.value))}>{ids.map((id, i) => <option key={id} value={i}>{label(id)}</option>)}</select>
          <select className="select" style={{ minHeight: 26, width: 'auto' }} aria-label="Y objective" value={ay} onChange={(e) => setAy(Number(e.target.value))}>{ids.map((id, i) => <option key={id} value={i}>{label(id)}</option>)}</select>
        </span>
      </div>
      <div className="legend" aria-hidden="true">
        <span><i style={{ background: 'var(--ink-3)', width: 6, height: 6, borderRadius: 3 }} />Population</span>
        <span><i style={{ background: 'var(--cyan)', width: 8, height: 8, borderRadius: 4 }} />Non-dominated</span>
      </div>
      <div ref={ref} className="chart-wrap">
        <svg className="chart" width={width} height={H} viewBox={`0 0 ${width} ${H}`} tabIndex={0} role="img"
          aria-label={`Pareto scatter of ${label(a)} versus ${label(b)}: ${front.length} non-dominated designs. Arrow keys step along the front, Enter features one.`}
          onKeyDown={(e) => {
            if (!front.length) return;
            if (e.key === 'ArrowRight') { e.preventDefault(); setCur((c) => Math.min(front.length - 1, (c ?? -1) + 1)); }
            else if (e.key === 'ArrowLeft') { e.preventDefault(); setCur((c) => Math.max(0, (c ?? front.length) - 1)); }
            else if (e.key === 'Enter' && cur !== null) onFeature(front[cur].genome.id);
          }} onBlur={() => setCur(null)}>
          <AxisLeft y={y} x={M.l} width={width - M.l - M.r} format={tickFmt(dy)} />
          <AxisBottom x={x} y={H - M.b} label={label(a)} format={tickFmt(dx)} />
          <text className="label" x={M.l + 4} y={M.t + 10}>{label(b)} ↑</text>
          {valid.map((i) => { const [px, py] = pt(i); return <circle key={i.genome.id} cx={px} cy={py} r={3} fill="var(--ink-3)" opacity={0.55} onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)} onClick={() => onFeature(i.genome.id)} style={{ cursor: 'pointer' }} />; })}
          {front.length > 1 && <path d={stepPath(front.map(pt))} fill="none" stroke="var(--cyan)" strokeOpacity={0.6} strokeWidth={1.2} />}
          {front.map((i, k) => { const [px, py] = pt(i); return <circle key={i.genome.id} cx={px} cy={py} r={i.genome.id === featuredId || k === cur ? 6 : 4.5} fill="var(--cyan)" stroke="var(--bg-1)" strokeWidth={2} onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)} onClick={() => onFeature(i.genome.id)} style={{ cursor: 'pointer' }} />; })}
        </svg>
        {shown && (() => { const [px, py] = pt(shown); return (
          <Tip x={px} y={py - 10} width={width}>
            <div>{shortId(shown.genome.id)} · fitness <span className="num">{fmtFit(shown.result.fitness)}</span></div>
            <div className="faint">{label(a)} {(shown.result.score.normalized[a] ?? 0).toFixed(2)} · {label(b)} {(shown.result.score.normalized[b] ?? 0).toFixed(2)}</div>
          </Tip>
        ); })()}
      </div>
      {front.length > 0 && (
        <details className="chart-data">
          <summary>Data table</summary>
          <table className="table num">
            <caption className="sr-only">Non-dominated designs (up to 20), normalised objective values</caption>
            <thead><tr><th scope="col">Design</th><th scope="col">Fitness</th><th scope="col">{label(a)}</th><th scope="col">{label(b)}</th></tr></thead>
            <tbody>
              {front.slice(0, 20).map((i) => (
                <tr key={i.genome.id}><td>{shortId(i.genome.id)}</td><td>{fmtFit(i.result.fitness)}</td><td>{(i.result.score.normalized[a] ?? 0).toFixed(3)}</td><td>{(i.result.score.normalized[b] ?? 0).toFixed(3)}</td></tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </figure>
  );
}

/** Axis domain around the values present (8% padding, at least 0.05 wide), kept inside 0–1. */
export function fitDomain(vals: number[]): [number, number] {
  const v = vals.filter(Number.isFinite);
  if (!v.length) return [0, 1];
  let lo = Math.min(...v), hi = Math.max(...v);
  const span = Math.max(hi - lo, 0.05), pad = span * 0.08;
  const mid = (lo + hi) / 2;
  lo = Math.min(lo, mid - span / 2) - pad; hi = Math.max(hi, mid + span / 2) + pad;
  if (lo < 0) { hi = Math.min(1, hi - lo); lo = 0; }
  if (hi > 1) { lo = Math.max(0, lo - (hi - 1)); hi = 1; }
  return [lo, hi];
}

function stepPath(pts: [number, number][]): string {
  const s = pts.slice().sort((p, q) => p[0] - q[0]);
  let d = `M${s[0][0]},${s[0][1]}`;
  for (let i = 1; i < s.length; i++) d += `H${s[i][0]}V${s[i][1]}`;
  return d;
}
