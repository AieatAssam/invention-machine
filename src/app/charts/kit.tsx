/** Minimal SVG chart toolkit: scales, nice ticks, axes, responsive width, hover/keyboard cursor. */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

export interface Scale { (v: number): number; domain: [number, number]; range: [number, number]; ticks: number[] }

export function niceStep(span: number, count: number): number {
  const raw = span / Math.max(1, count);
  const mag = 10 ** Math.floor(Math.log10(raw || 1));
  const n = raw / mag;
  return (n >= 5 ? 10 : n >= 2 ? 5 : n >= 1 ? 2 : 1) * mag;
}

export function linear(domain: [number, number], range: [number, number], tickCount = 5, nice = true): Scale {
  let [d0, d1] = domain;
  if (!Number.isFinite(d0) || !Number.isFinite(d1)) { d0 = 0; d1 = 1; }
  if (d0 === d1) { d0 -= 0.5; d1 += 0.5; }
  const step = niceStep(d1 - d0, tickCount);
  if (nice) { d0 = Math.floor(d0 / step) * step; d1 = Math.ceil(d1 / step) * step; }
  const ticks: number[] = [];
  for (let t = Math.ceil(d0 / step) * step; t <= d1 + step * 1e-9; t += step) ticks.push(+t.toPrecision(12));
  const f = ((v: number) => range[0] + ((v - d0) / (d1 - d0)) * (range[1] - range[0])) as Scale;
  f.domain = [d0, d1]; f.range = range; f.ticks = ticks;
  return f;
}

export function fmtTick(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e4) return `${+(v / 1e3).toPrecision(3)}k`;
  if (a >= 100 || Number.isInteger(v)) return String(Math.round(v));
  return String(+v.toPrecision(3));
}

/** Observe an element's content width. */
export function useWidth<T extends HTMLElement>(fallback = 320): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(120, Math.floor(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

export function AxisBottom({ x, y, label, format = fmtTick, maxTicks = 8 }: { x: Scale; y: number; label?: string; format?: (v: number) => string; maxTicks?: number }) {
  const every = Math.ceil(x.ticks.length / maxTicks);
  return (
    <g className="axis" aria-hidden="true">
      <line x1={x.range[0]} x2={x.range[1]} y1={y} y2={y} />
      {x.ticks.filter((_, i) => i % every === 0).map((t) => (
        <g key={t} transform={`translate(${x(t)},${y})`}><line y2={4} /><text y={14} textAnchor="middle">{format(t)}</text></g>
      ))}
      {label && <text className="label" x={x.range[1]} y={y + 28} textAnchor="end">{label}</text>}
    </g>
  );
}

export function AxisLeft({ y, x, width, label, format = fmtTick }: { y: Scale; x: number; width: number; label?: string; format?: (v: number) => string }) {
  return (
    <g aria-hidden="true">
      <g className="grid">{y.ticks.map((t) => <line key={t} x1={x} x2={x + width} y1={y(t)} y2={y(t)} />)}</g>
      <g className="axis">{y.ticks.map((t) => <text key={t} x={x - 6} y={y(t) + 3} textAnchor="end">{format(t)}</text>)}</g>
      {label && <text className="label" x={x - 30} y={y.range[1] - 8} textAnchor="start">{label}</text>}
    </g>
  );
}

/** Index cursor shared by hover and keyboard: ←/→ move, Home/End jump, Esc clears. */
export function useCursor(n: number) {
  const [idx, setIdx] = useState<number | null>(null);
  const onKeyDown = (e: KeyboardEvent) => {
    if (!n) return;
    let next: number | null = idx;
    if (e.key === 'ArrowRight') next = Math.min(n - 1, (idx ?? n - 2) + 1);
    else if (e.key === 'ArrowLeft') next = Math.max(0, (idx ?? n) - 1);
    else if (e.key === 'Home') next = 0; else if (e.key === 'End') next = n - 1; else if (e.key === 'Escape') next = null;
    else return;
    e.preventDefault(); setIdx(next);
  };
  return { idx, setIdx, onKeyDown };
}

export function Tip({ x, y, width, children }: { x: number; y: number; width: number; children: ReactNode }) {
  const left = x > width * 0.6 ? undefined : x + 12;
  const right = x > width * 0.6 ? width - x + 12 : undefined;
  return <div className="chart-tip" style={{ left, right, top: Math.max(0, y) }} role="status">{children}</div>;
}

export function downsample<T>(arr: T[], max: number): T[] {
  if (arr.length <= max) return arr;
  const stride = arr.length / max;
  const out: T[] = [];
  for (let i = 0; i < max; i++) out.push(arr[Math.floor(i * stride)]);
  out[out.length - 1] = arr[arr.length - 1];
  return out;
}

export const path = (pts: [number, number][]) => pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('');
