import { useEffect, useRef, useState } from 'react';
import type { SceneDescription } from '@/core';
import { useRenderers } from '../services/context';
import { createCanvas2DViewport } from './canvas2d';
import type { CameraMode, ViewMode, ViewportOverlays, ViewportRenderer, ViewportRendererFactory, ViewportSelection } from './types';

type Idle = (cb: () => void, o?: { timeout: number }) => number;

/**
 * Mounts a ViewportRenderer (injected factory, defaults to the context's) into a
 * sized host element. Frames are pushed imperatively through `onRenderer` so the
 * React tree never re-renders per simulation frame.
 *
 * Construction is LAZY: the (possibly expensive, WebGL) renderer is only created
 * once there is a scene to show, the host is on screen, and the browser has had a
 * chance to paint — a drafting-sheet skeleton stands in meanwhile. Once created it
 * is kept for the lifetime of the host.
 */
export function ViewportHost({ scene, overlays, selection, onSelect, onRenderer, factory, reducedMotion, label, onCamera, onViewMode, onFallback }: {
  scene: SceneDescription | null;
  overlays: ViewportOverlays;
  selection: ViewportSelection | null;
  onSelect: (s: ViewportSelection | null) => void;
  onRenderer?: (r: ViewportRenderer | null) => void;
  factory?: ViewportRendererFactory;
  reducedMotion: boolean;
  label: string;
  onCamera?: (m: CameraMode) => void;
  onViewMode?: (m: ViewMode) => void;
  /** (optional) The chosen renderer could not start and the basic 2D drawing is shown instead; receives a user-facing note. */
  onFallback?: (note: string) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const rRef = useRef<ViewportRenderer | null>(null);
  const ctxFactory = useRenderers().main;
  const make = factory ?? ctxFactory;
  const cbs = useRef({ onSelect, onCamera, onViewMode, onRenderer, onFallback });
  cbs.current = { onSelect, onCamera, onViewMode, onRenderer, onFallback };
  const [wanted, setWanted] = useState(false);
  const [ready, setReady] = useState(false);
  const latest = useRef({ scene, overlays, selection });
  latest.current = { scene, overlays, selection };

  // decide when to construct: a scene exists + host visible + after first paint (idle)
  useEffect(() => {
    if (wanted || !scene) return;
    const host = hostRef.current;
    if (!host) return;
    // idle-callback and timer ids share no namespace with each other but timer ids are shared with
    // setInterval: only ever cancel an id with the API that created it.
    let idle = 0, timer: ReturnType<typeof setTimeout> | null = null, done = false;
    const go = () => {
      if (done) return;
      done = true;
      const ric = (globalThis as { requestIdleCallback?: Idle }).requestIdleCallback;
      if (ric) idle = ric(() => setWanted(true), { timeout: 250 });
      else timer = setTimeout(() => setWanted(true), 30);
    };
    if (typeof IntersectionObserver === 'undefined') { go(); return; }
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { io.disconnect(); go(); } });
    io.observe(host);
    return () => {
      io.disconnect();
      const cic = (globalThis as { cancelIdleCallback?: (h: number) => void }).cancelIdleCallback;
      if (idle && cic) cic(idle);
      if (timer !== null) clearTimeout(timer);
    };
  }, [scene, wanted]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !wanted) return;
    let r: ViewportRenderer;
    const opts = {
      onSelect: (s: ViewportSelection | null) => cbs.current.onSelect(s), reducedMotion,
      onCamera: (m: CameraMode) => cbs.current.onCamera?.(m), onViewMode: (m: ViewMode) => cbs.current.onViewMode?.(m),
      onNotice: (text: string) => cbs.current.onFallback?.(text),
    };
    try {
      r = make(host, opts);
    } catch (err) {
      // e.g. a pinned 3D renderer without WebGL: never leave the drawing blank — fall back to the basic 2D drawing
      console.warn('Viewport renderer failed to start; using the basic 2D drawing', err);
      host.querySelectorAll(':scope > canvas').forEach((c) => c.remove());
      try { r = createCanvas2DViewport(host, opts); } catch (e2) { console.error('Viewport renderer failed to start', e2); return; }
      cbs.current.onFallback?.(`The selected renderer could not start (${err instanceof Error ? err.message : String(err)}). Showing the basic 2D drawing.`);
    }
    rRef.current = r;
    const l = latest.current;
    r.setOverlays(l.overlays);
    if (l.scene) r.setScene(l.scene);
    r.setSelection?.(l.selection);
    cbs.current.onRenderer?.(r);
    setReady(true);
    const ro = new ResizeObserver(() => r.resize());
    ro.observe(host);
    return () => { ro.disconnect(); cbs.current.onRenderer?.(null); r.dispose(); rRef.current = null; setReady(false); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [make, wanted]);

  useEffect(() => { rRef.current?.setScene(scene); }, [scene]);
  useEffect(() => { rRef.current?.setOverlays(overlays); }, [overlays]);
  useEffect(() => { rRef.current?.setSelection?.(selection); }, [selection]);

  return (
    <div ref={hostRef} className="sheet__canvas" role="img" aria-label={label} data-ready={ready}>
      {scene && !ready && <div className="vp-skeleton" aria-hidden="true"><span>Preparing the view…</span></div>}
    </div>
  );
}
