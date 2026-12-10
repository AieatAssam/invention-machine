/**
 * CAD-style SVG canvas: world coordinates in metres (y up), pan/zoom with mouse
 * wheel, middle/right-drag or Space+drag, two-finger pinch on touch; grid and
 * metre rulers in the drafting-sheet style of the app. Tools are implemented
 * by the parent through world-space pointer callbacks; hit targets are SVG
 * elements carrying `data-hit` attributes.
 */
import {
  createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type KeyboardEvent as ReactKeyboardEvent, type ReactNode,
} from 'react';
import type { Vec2 } from '@/core';
import { clamp, niceStep } from './geom';

export interface View { cx: number; cy: number; scale: number }
export interface Size { w: number; h: number }

export interface CanvasCtx {
  view: View;
  size: Size;
  toScreen(p: Vec2): Vec2;
  toWorld(p: Vec2): Vec2;
  /** World length of n screen pixels. */
  px(n: number): number;
}
const Ctx = createContext<CanvasCtx | null>(null);
export function useCanvas(): CanvasCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useCanvas outside CadCanvas');
  return c;
}

export const MIN_SCALE = 2, MAX_SCALE = 2000;

export function makeCtx(view: View, size: Size): CanvasCtx {
  return {
    view, size,
    toScreen: (p) => ({ x: (p.x - view.cx) * view.scale + size.w / 2, y: size.h / 2 - (p.y - view.cy) * view.scale }),
    toWorld: (p) => ({ x: view.cx + (p.x - size.w / 2) / view.scale, y: view.cy - (p.y - size.h / 2) / view.scale }),
    px: (n) => n / view.scale,
  };
}

/** View that fits a world box into a viewport with a pixel margin. */
export function fitView(b: { minX: number; minY: number; maxX: number; maxY: number }, size: Size, margin = 24): View {
  const w = Math.max(0.1, b.maxX - b.minX), h = Math.max(0.1, b.maxY - b.minY);
  const scale = clamp(Math.min((size.w - 2 * margin) / w, (size.h - 2 * margin) / h), MIN_SCALE, MAX_SCALE);
  return { cx: (b.minX + b.maxX) / 2, cy: (b.minY + b.maxY) / 2, scale: Number.isFinite(scale) && scale > 0 ? scale : 40 };
}

export interface CanvasPointer {
  world: Vec2;
  screen: Vec2;
  /** `data-hit` of the topmost hit element (null = background). */
  hit: string | null;
  shift: boolean; alt: boolean; ctrl: boolean;
  pointerId: number;
  pointerType: string;
  /** Number of clicks (2 = double click). */
  detail: number;
}

export interface CadCanvasProps {
  view: View;
  onView(v: View): void;
  /** World-space content (y up; use vectorEffect="non-scaling-stroke"). */
  children?: ReactNode;
  /** Screen-space overlay content rendered above (labels, handles in px). */
  overlay?: (c: CanvasCtx) => ReactNode;
  onDown?(p: CanvasPointer): void;
  onMove?(p: CanvasPointer): void;
  onUp?(p: CanvasPointer): void;
  /** A gesture was interrupted (second finger, Escape, lost capture). */
  onCancel?(): void;
  onHover?(p: CanvasPointer | null): void;
  onKeyDown?(e: ReactKeyboardEvent<HTMLDivElement>): void;
  /** Pan with a plain drag on the background (pan tool). */
  panMode?: boolean;
  cursor?: string;
  grid?: number;
  ariaLabel: string;
  ariaDescription?: string;
  onSize?(s: Size): void;
  /** Rendered in the corner toolbar (zoom buttons are built in). */
  tools?: ReactNode;
  onFit?(): void;
  className?: string;
}

interface Pt { x: number; y: number }

export function CadCanvas(props: CadCanvasProps) {
  const { view, onView, onSize } = props;
  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState<Size>({ w: 800, h: 500 });
  const [cursorWorld, setCursorWorld] = useState<Vec2 | null>(null);
  const pointers = useRef(new Map<number, Pt>());
  const pan = useRef<{ start: Pt; view: View } | null>(null);
  const pinch = useRef<{ d: number; mid: Pt; view: View } | null>(null);
  const space = useRef(false);
  const toolPointer = useRef<number | null>(null);
  const viewRef = useRef(view); viewRef.current = view;
  const propsRef = useRef(props); propsRef.current = props;

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const RO = (globalThis as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
    const measure = () => {
      const r = el.getBoundingClientRect();
      const s = { w: Math.max(50, Math.round(r.width - 18)), h: Math.max(50, Math.round(r.height - 18)) };
      setSize((prev) => (prev.w === s.w && prev.h === s.h ? prev : s));
    };
    measure();
    if (!RO) return;
    const ro = new RO(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => { onSize?.(size); }, [size, onSize]);

  const ctx = useMemo(() => makeCtx(view, size), [view, size]);
  const ctxRef = useRef(ctx); ctxRef.current = ctx;

  const local = (e: { clientX: number; clientY: number }): Pt => {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const mk = (e: React.PointerEvent | PointerEvent, s: Pt): CanvasPointer => {
    const t = e.target as Element | null;
    const hitEl = t && typeof t.closest === 'function' ? t.closest('[data-hit]') : null;
    return {
      world: ctxRef.current.toWorld(s), screen: s, hit: hitEl?.getAttribute('data-hit') ?? null,
      shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey || e.metaKey, pointerId: e.pointerId, pointerType: e.pointerType, detail: (e as PointerEvent).detail ?? 1,
    };
  };

  const zoomAt = useCallback((s: Pt, factor: number) => {
    const v = viewRef.current;
    const c = makeCtx(v, size);
    const w = c.toWorld(s);
    const scale = clamp(v.scale * factor, MIN_SCALE, MAX_SCALE);
    // keep w under the cursor
    onView({ scale, cx: w.x - (s.x - size.w / 2) / scale, cy: w.y + (s.y - size.h / 2) / scale });
  }, [onView, size]);

  // wheel must be non-passive to preventDefault
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const s = local(e);
      if (e.ctrlKey || Math.abs(e.deltaY) >= Math.abs(e.deltaX)) {
        const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
        zoomAt(s, Math.exp(-dy * 0.0015));
      } else {
        const v = viewRef.current;
        onView({ ...v, cx: v.cx + e.deltaX / v.scale });
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt, onView]);

  useEffect(() => {
    const down = (e: KeyboardEvent) => { if (e.code === 'Space' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) space.current = true; };
    const up = (e: KeyboardEvent) => { if (e.code === 'Space') space.current = false; };
    window.addEventListener('keydown', down); window.addEventListener('keyup', up);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); };
  }, []);

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const s = local(e);
    pointers.current.set(e.pointerId, s);
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    if (pointers.current.size === 2) {
      // second finger: cancel the tool gesture and start pinch
      if (toolPointer.current !== null) { toolPointer.current = null; propsRef.current.onCancel?.(); }
      const [a, b] = [...pointers.current.values()];
      pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, view: viewRef.current };
      pan.current = null;
      return;
    }
    if (pointers.current.size > 2) return;
    const p = mk(e, s);
    const panning = e.button === 1 || e.button === 2 || space.current || (propsRef.current.panMode && e.button === 0);
    if (panning) { e.preventDefault(); pan.current = { start: s, view: viewRef.current }; return; }
    if (e.button !== 0) return;
    wrapRef.current?.focus({ preventScroll: true });
    toolPointer.current = e.pointerId;
    propsRef.current.onDown?.(p);
  };
  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const s = local(e);
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, s);
    if (pinch.current && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const v0 = pinch.current.view;
      const scale = clamp(v0.scale * (d / Math.max(1, pinch.current.d)), MIN_SCALE, MAX_SCALE);
      const c0 = makeCtx(v0, size);
      const w = c0.toWorld(pinch.current.mid);
      onView({ scale, cx: w.x - (mid.x - size.w / 2) / scale, cy: w.y + (mid.y - size.h / 2) / scale });
      return;
    }
    if (pan.current) {
      const v0 = pan.current.view;
      onView({ ...v0, cx: v0.cx - (s.x - pan.current.start.x) / v0.scale, cy: v0.cy + (s.y - pan.current.start.y) / v0.scale });
      return;
    }
    const p = mk(e, s);
    setCursorWorld(p.world);
    if (toolPointer.current === e.pointerId) propsRef.current.onMove?.(p);
    else if (e.pointerType === 'mouse') propsRef.current.onHover?.(p);
  };
  const finish = (e: React.PointerEvent<SVGSVGElement>, cancelled: boolean) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    if (pan.current && pointers.current.size === 0) { pan.current = null; return; }
    if (toolPointer.current === e.pointerId) {
      toolPointer.current = null;
      if (cancelled) propsRef.current.onCancel?.();
      else propsRef.current.onUp?.(mk(e, local(e)));
    }
  };

  // grid & rulers
  const grid = props.grid && props.grid > 0 ? props.grid : 0.1;
  const minor = (() => { let g = grid; while (g * view.scale < 8) g *= g === grid ? 5 : 2; return g; })();
  const major = niceStep(Math.max(minor * 5, 60 / view.scale));
  const tl = ctx.toWorld({ x: 0, y: 0 }), br = ctx.toWorld({ x: size.w, y: size.h });
  const lines = (step: number) => {
    const xs: number[] = [], ys: number[] = [];
    if (step * view.scale < 4) return { xs, ys };
    for (let x = Math.ceil(tl.x / step) * step; x <= br.x && xs.length < 400; x += step) xs.push(x);
    for (let y = Math.ceil(br.y / step) * step; y <= tl.y && ys.length < 400; y += step) ys.push(y);
    return { xs, ys };
  };
  const mi = lines(minor), ma = lines(major);
  const path = (l: { xs: number[]; ys: number[] }) =>
    l.xs.map((x) => { const s = ctx.toScreen({ x, y: 0 }).x; return `M${s.toFixed(1)} 0V${size.h}`; }).join('') +
    l.ys.map((y) => { const s = ctx.toScreen({ x: 0, y }).y; return `M0 ${s.toFixed(1)}H${size.w}`; }).join('');
  const axis = ctx.toScreen({ x: 0, y: 0 });
  const fmtTick = (x: number) => { const r = Math.round(x / major) * major; return Math.abs(r) < 1e-9 ? '0' : Number(r.toPrecision(6)).toString(); };

  const worldTransform = `translate(${size.w / 2 - view.cx * view.scale} ${size.h / 2 + view.cy * view.scale}) scale(${view.scale} ${-view.scale})`;

  return (
    <div ref={wrapRef} className={`cad ${props.className ?? ''}`} tabIndex={0} role="application" aria-label={props.ariaLabel}
      aria-roledescription="drawing canvas" aria-describedby={props.ariaDescription ? 'cad-desc' : undefined} onKeyDown={props.onKeyDown}>
      {props.ariaDescription && <p id="cad-desc" className="sr-only">{props.ariaDescription}</p>}
      <div className="cad__corner" aria-hidden="true">m</div>
      <svg className="cad__ruler cad__ruler--x" width={size.w} height={18} aria-hidden="true">
        {ma.xs.map((x) => { const s = ctx.toScreen({ x, y: 0 }).x; return <g key={x}><line x1={s} x2={s} y1={9} y2={18} /><text x={s + 3} y={11}>{fmtTick(x)}</text></g>; })}
        {mi.xs.map((x) => { const s = ctx.toScreen({ x, y: 0 }).x; return <line key={`m${x}`} x1={s} x2={s} y1={14} y2={18} className="minor" />; })}
      </svg>
      <svg className="cad__ruler cad__ruler--y" width={18} height={size.h} aria-hidden="true">
        {ma.ys.map((y) => { const s = ctx.toScreen({ x: 0, y }).y; return <g key={y}><line x1={9} x2={18} y1={s} y2={s} /><text x={11} y={s - 3} transform={`rotate(-90 11 ${s - 3})`}>{fmtTick(y)}</text></g>; })}
        {mi.ys.map((y) => { const s = ctx.toScreen({ x: 0, y }).y; return <line key={`m${y}`} x1={14} x2={18} y1={s} y2={s} className="minor" />; })}
      </svg>
      <svg ref={svgRef} className="cad__svg" width={size.w} height={size.h} style={{ cursor: props.panMode ? 'grab' : props.cursor }}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={(e) => finish(e, false)} onPointerCancel={(e) => finish(e, true)}
        onPointerLeave={() => { setCursorWorld(null); props.onHover?.(null); }}
        onContextMenu={(e) => e.preventDefault()}>
        <path d={path(mi)} className="cad__grid" />
        <path d={path(ma)} className="cad__grid cad__grid--major" />
        <path d={`M${axis.x} 0V${size.h}M0 ${axis.y}H${size.w}`} className="cad__axis" />
        <Ctx.Provider value={ctx}>
          <g transform={worldTransform}>{props.children}</g>
          {props.overlay?.(ctx)}
        </Ctx.Provider>
      </svg>
      <div className="cad__readout num" aria-hidden="true">
        {cursorWorld ? `x ${cursorWorld.x.toFixed(2)}  y ${cursorWorld.y.toFixed(2)} m` : `${(100 / view.scale).toPrecision(2)} m / 100 px`}
      </div>
      <div className="cad__tools">
        {props.tools}
        <button type="button" className="btn btn--sm btn--icon" aria-label="Zoom in" title="Zoom in (+)" onClick={() => zoomAt({ x: size.w / 2, y: size.h / 2 }, 1.4)}>+</button>
        <button type="button" className="btn btn--sm btn--icon" aria-label="Zoom out" title="Zoom out (−)" onClick={() => zoomAt({ x: size.w / 2, y: size.h / 2 }, 1 / 1.4)}>−</button>
        {props.onFit && <button type="button" className="btn btn--sm" aria-label="Fit to view" title="Fit (0)" onClick={props.onFit}>Fit</button>}
      </div>
    </div>
  );
}

/** Screen-space handle square (in an overlay). */
export function Handle({ at, hit, label, shape = 'square', active }: { at: Vec2; hit: string; label?: string; shape?: 'square' | 'circle' | 'diamond'; active?: boolean }) {
  const s = 9;
  return (
    <g data-hit={hit} className={`cad-handle${active ? ' is-active' : ''}`} aria-label={label}>
      <rect x={at.x - 11} y={at.y - 11} width={22} height={22} fill="transparent" />
      {shape === 'circle' ? <circle cx={at.x} cy={at.y} r={s / 2 + 0.5} />
        : shape === 'diamond' ? <path d={`M${at.x} ${at.y - 6}L${at.x + 6} ${at.y}L${at.x} ${at.y + 6}L${at.x - 6} ${at.y}Z`} />
          : <rect x={at.x - s / 2} y={at.y - s / 2} width={s} height={s} />}
    </g>
  );
}
