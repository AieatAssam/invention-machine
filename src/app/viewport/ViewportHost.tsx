import { useEffect, useRef } from 'react';
import type { SceneDescription } from '@/core';
import { useRenderers } from '../services/context';
import type { ViewportOverlays, ViewportRenderer, ViewportRendererFactory, ViewportSelection } from './types';

/**
 * Mounts a ViewportRenderer (injected factory, defaults to the context's) into a
 * sized host element. Frames are pushed imperatively through `onRenderer` so the
 * React tree never re-renders per simulation frame.
 */
export function ViewportHost({ scene, overlays, selection, onSelect, onRenderer, factory, reducedMotion, label }: {
  scene: SceneDescription | null;
  overlays: ViewportOverlays;
  selection: ViewportSelection | null;
  onSelect: (s: ViewportSelection | null) => void;
  onRenderer?: (r: ViewportRenderer | null) => void;
  factory?: ViewportRendererFactory;
  reducedMotion: boolean;
  label: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const rRef = useRef<ViewportRenderer | null>(null);
  const ctxFactory = useRenderers().main;
  const make = factory ?? ctxFactory;
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let r: ViewportRenderer;
    try {
      r = make(host, { onSelect: (s) => onSelectRef.current(s), reducedMotion });
    } catch (err) {
      console.error('Viewport renderer failed to start', err);
      return;
    }
    rRef.current = r;
    onRenderer?.(r);
    const ro = new ResizeObserver(() => r.resize());
    ro.observe(host);
    return () => { ro.disconnect(); onRenderer?.(null); r.dispose(); rRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [make]);

  useEffect(() => { rRef.current?.setScene(scene); }, [scene]);
  useEffect(() => { rRef.current?.setOverlays(overlays); }, [overlays]);
  useEffect(() => { rRef.current?.setSelection?.(selection); }, [selection]);

  return <div ref={hostRef} className="sheet__canvas" role="img" aria-label={label} />;
}
