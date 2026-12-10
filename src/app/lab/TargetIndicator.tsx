import { useEffect, useRef } from 'react';
import type { Frame, SceneDescription } from '@/core';
import { frameBus } from '../viewport/frameBus';
import type { ViewportRenderer } from '../viewport/types';

type Region = SceneDescription['regions'][number];

/** World position of a region (regions attached to an object ride along with it). */
export function regionWorld(scene: SceneDescription, r: Region, f: Frame | null): { x: number; y: number; angle: number } {
  if (!r.attachedTo || !f) return { x: r.pose.x, y: r.pose.y, angle: r.pose.angle ?? 0 };
  const host = scene.bodies.find((b) => b.id === r.attachedTo);
  if (!host || f.transforms.length < host.index * 3 + 3) return { x: r.pose.x, y: r.pose.y, angle: r.pose.angle ?? 0 };
  const hx = f.transforms[host.index * 3], hy = f.transforms[host.index * 3 + 1], ha = f.transforms[host.index * 3 + 2];
  const c = Math.cos(ha), s = Math.sin(ha);
  return { x: hx + c * r.pose.x - s * r.pose.y, y: hy + s * r.pose.x + c * r.pose.y, angle: ha + (r.pose.angle ?? 0) };
}

/** Mass-weighted centre of the machine's bodies in a frame (null when there is no machine). */
export function machineCentre(scene: SceneDescription, f: Frame | null): { x: number; y: number } | null {
  if (!f) return null;
  let m = 0, x = 0, y = 0;
  for (const b of scene.bodies) {
    if (b.source !== 'machine' || f.transforms.length < b.index * 3 + 2) continue;
    const w = Math.max(1e-6, b.mass);
    x += f.transforms[b.index * 3] * w; y += f.transforms[b.index * 3 + 1] * w; m += w;
  }
  return m > 0 ? { x: x / m, y: y / m } : null;
}

/** Views this small get the compact, edge-pinned target label (it must not cover the machine). */
export function isNarrowView(w: number, h: number): boolean { return w < 560 || h < 260; }

/** Distance from a point to a region's outline (0 when inside). */
export function distanceToRegion(p: { x: number; y: number }, r: Region, at: { x: number; y: number; angle: number }): number {
  const dx = p.x - at.x, dy = p.y - at.y;
  if (r.shape.type === 'circle') return Math.max(0, Math.hypot(dx, dy) - r.shape.radius);
  const c = Math.cos(-at.angle), s = Math.sin(-at.angle);
  const lx = Math.abs(c * dx - s * dy) - r.shape.width / 2, ly = Math.abs(s * dx + c * dy) - r.shape.height / 2;
  return Math.hypot(Math.max(0, lx), Math.max(0, ly));
}

/**
 * Edge-of-view arrow pointing at the challenge's target (or first checkpoint) when it is
 * off-screen, with the machine's distance to it. Updated imperatively at ~10 Hz.
 */
export function TargetIndicator({ renderer, scene, idleFrame }: { renderer: ViewportRenderer | null; scene: SceneDescription; idleFrame: Frame | null }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const tagRef = useRef<HTMLDivElement>(null);
  const target = scene.regions.find((r) => r.role === 'target') ?? scene.regions.find((r) => r.role === 'checkpoint') ?? null;

  useEffect(() => {
    const box = boxRef.current, tag = tagRef.current;
    if (!box || !tag || !target || !renderer?.project) return;
    const out = { x: 0, y: 0 };
    const kind = target.role === 'target' ? 'Target' : 'Checkpoint';
    const name = target.label && target.label.toLowerCase() !== kind.toLowerCase() ? `${kind} (${target.label})` : kind;
    let lastText = '', lastTf = '';
    // cache the overlay size: reading clientWidth every tick forced a layout 10x a second (M12)
    let w = box.clientWidth, h = box.clientHeight;
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { w = box.clientWidth; h = box.clientHeight; }) : null;
    ro?.observe(box);
    const update = () => {
      const f = frameBus.latest() ?? idleFrame;
      if (!ro) { w = box.clientWidth; h = box.clientHeight; }
      const at = regionWorld(scene, target, f);
      // projected bounding box of the region (rotation-safe: half-diagonal for boxes)
      const ext = target.shape.type === 'circle' ? { x: target.shape.radius, y: target.shape.radius } : (() => {
        const c = Math.abs(Math.cos(at.angle)), s2 = Math.abs(Math.sin(at.angle)), hw = target.shape.width / 2, hh = target.shape.height / 2;
        return { x: c * hw + s2 * hh, y: s2 * hw + c * hh };
      })();
      const a = { x: 0, y: 0 }, b = { x: 0, y: 0 };
      if (!w || !h || !renderer.project!(at.x - ext.x, at.y - ext.y, a) || !renderer.project!(at.x + ext.x, at.y + ext.y, b)) { tag.hidden = true; return; }
      const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
      const m = 6;
      if (x1 >= m && x0 <= w - m && y1 >= m && y0 <= h - m) { tag.hidden = true; return; }
      // aim at the point of the region's projected box nearest to the view centre
      out.x = Math.max(x0, Math.min(x1, w / 2)); out.y = Math.max(y0, Math.min(y1, h / 2));
      // clamp onto the view's edge along the ray from the view centre
      const cx = w / 2, cy = h / 2;
      const vx = out.x - cx, vy = out.y - cy;
      const k = Math.min((w / 2 - 34) / Math.max(1e-6, Math.abs(vx)), (h / 2 - 22) / Math.max(1e-6, Math.abs(vy)));
      let px = cx + vx * k, py = cy + vy * k;
      // Small views (phones): the followed machine fills the middle of the drawing, so an edge label
      // at mid-height would sit on top of it. Pin the label to the bottom band instead (top-right holds
      // the camera buttons), on the target's side.
      const narrow = isNarrowView(w, h);
      if (narrow && Math.abs(vy) * w <= Math.abs(vx) * h) { py = h - 14; px = vx > 0 ? w - 12 : 12; }
      else if (narrow) { py = vy > 0 ? h - 14 : 14; }
      const ang = Math.atan2(vy, vx);
      const mc = machineCentre(scene, f);
      const d = mc ? distanceToRegion(mc, target, at) : null;
      const dist = d === null ? '' : d < 10 ? d.toFixed(1) : d.toFixed(0);
      const text = d === null ? name : d < 0.05 ? `${name}: reached` : narrow ? `${kind} · ${dist} m` : `${name} · ${dist} m away`;
      tag.hidden = false;
      // keep the label inside the view: on the right edge it sits left of the arrow
      const right = vx > 0;
      tag.dataset.side = right ? 'right' : 'left';
      tag.dataset.narrow = narrow ? 'true' : 'false';
      const tf = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px)${right ? ' translateX(calc(-100% + 22px))' : ''}`;
      if (tf !== lastTf) {
        lastTf = tf;
        tag.style.transform = tf;
        (tag.firstElementChild as HTMLElement).style.transform = `rotate(${ang.toFixed(3)}rad)`;
      }
      if (text !== lastText) { lastText = text; (tag.lastElementChild as HTMLElement).textContent = text; tag.setAttribute('aria-label', `${text}, off screen`); }
    };
    update();
    const id = window.setInterval(update, 100);
    return () => { window.clearInterval(id); ro?.disconnect(); };
  }, [renderer, scene, target, idleFrame]);

  if (!target) return null;
  return (
    <div ref={boxRef} className="vp-overlay" aria-hidden="false">
      <div ref={tagRef} className="vp-target" role="note" hidden>
        <span className="vp-target__arrow" aria-hidden="true" />
        <span className="vp-target__label" />
      </div>
    </div>
  );
}
