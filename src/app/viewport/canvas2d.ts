/**
 * Canvas2D stand-in renderer: draws SceneDescription + Frame as a planar
 * engineering drawing. Used when no Three.js renderer is injected (mock mode,
 * tests, fallback) and as the default mini preview renderer.
 */
import type { Frame, SceneBody, SceneDescription, ShapeSpec, Vec2 } from '@/core';
import type {
  MiniPreviewRenderer, ViewportOverlays, ViewportRenderer, ViewportRendererOptions, ViewportSelection,
} from './types';
import { DEFAULT_OVERLAYS } from './types';

const C = {
  bg: '#14171b', gridMinor: 'rgba(140,160,180,0.06)', gridMajor: 'rgba(140,160,180,0.13)',
  terrain: '#262c33', terrainEdge: '#5b6672', object: '#38414b', objectEdge: '#a7b3bf',
  part: ['#1f3b4d', '#29374a', '#2e3346', '#253a3a'], partEdge: '#7fd3ee', cyan: '#5cc8ec', amber: '#f3a73b',
  green: '#46c98a', red: '#ef6b6b', magenta: '#d77be6', ink: '#d6dde4', muted: '#8693a0', select: '#ffffff',
};

export interface View { cx: number; cy: number; scale: number; w: number; h: number }

const toScreen = (v: View, x: number, y: number): [number, number] => [v.w / 2 + (x - v.cx) * v.scale, v.h / 2 - (y - v.cy) * v.scale];

function bodyPose(frame: Frame | null, b: SceneBody): [number, number, number] {
  if (!frame || frame.transforms.length < (b.index + 1) * 3) return [0, 0, 0];
  const o = b.index * 3;
  return [frame.transforms[o], frame.transforms[o + 1], frame.transforms[o + 2]];
}

function localToWorld(pose: [number, number, number], p: Vec2): Vec2 {
  const c = Math.cos(pose[2]), s = Math.sin(pose[2]);
  return { x: pose[0] + p.x * c - p.y * s, y: pose[1] + p.x * s + p.y * c };
}

function tracePath(ctx: CanvasRenderingContext2D, v: View, pose: [number, number, number], shape: ShapeSpec): void {
  ctx.beginPath();
  const pts = (arr: Vec2[], close: boolean) => {
    arr.forEach((p, i) => { const w = localToWorld(pose, p); const [sx, sy] = toScreen(v, w.x, w.y); if (i) ctx.lineTo(sx, sy); else ctx.moveTo(sx, sy); });
    if (close) ctx.closePath();
  };
  switch (shape.type) {
    case 'box': {
      const off = shape.offset ?? { x: 0, y: 0, angle: 0 };
      const hw = shape.width / 2, hh = shape.height / 2, c = Math.cos(off.angle), s = Math.sin(off.angle);
      const corner = (x: number, y: number) => ({ x: off.x + x * c - y * s, y: off.y + x * s + y * c });
      pts([corner(-hw, -hh), corner(hw, -hh), corner(hw, hh), corner(-hw, hh)], true);
      break;
    }
    case 'circle': {
      const w = localToWorld(pose, shape.offset ?? { x: 0, y: 0 });
      const [sx, sy] = toScreen(v, w.x, w.y);
      ctx.arc(sx, sy, Math.max(0.5, shape.radius * v.scale), 0, Math.PI * 2);
      break;
    }
    case 'polygon': pts(shape.vertices, true); break;
    case 'polyline': pts(shape.points, false); break;
    case 'heightfield': pts(shape.heights.map((h, i) => ({ x: i * shape.spacing, y: h })), false); break;
  }
}

export interface DrawOptions {
  overlays: ViewportOverlays;
  selection: ViewportSelection | null;
  mini?: boolean;
  accent?: string;
}

export function fitView(scene: SceneDescription, frame: Frame | null, w: number, h: number, mini = false): View {
  // Frame the machine (plus a margin) inside the world bounds.
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const b of scene.bodies) {
    if (b.source !== 'machine') continue;
    const [x, y] = bodyPose(frame, b);
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  if (!isFinite(minX)) { minX = scene.bounds.min.x; maxX = scene.bounds.max.x; minY = 0; maxY = 4; }
  const narrow = w < 520;
  const boundsW = scene.bounds.max.x - scene.bounds.min.x;
  const want = (maxX - minX) + (mini ? 3 : 5);
  const worldW = Math.max(mini ? 4.5 : narrow ? 5 : 8, Math.min(want, boundsW, 14));
  const scale = Math.min(w / worldW, h / (mini ? 4 : narrow ? 4 : 6));
  const cx = (minX + maxX) / 2;
  // keep the ground line (y = 0) in the lower part of the frame
  const cy = Math.max((minY + maxY) / 2, (mini ? 0.3 : 0.28) * h / scale);
  return { cx, cy, scale, w, h };
}

export function drawScene(ctx: CanvasRenderingContext2D, scene: SceneDescription, frame: Frame | null, v: View, o: DrawOptions): void {
  const { overlays: ov, mini } = o;
  ctx.save();
  ctx.setLineDash([]); ctx.globalAlpha = 1;
  ctx.fillStyle = C.bg; ctx.fillRect(0, 0, v.w, v.h);
  // drafting grid (0.5 m minor / 1 m major)
  const x0 = v.cx - v.w / 2 / v.scale, x1 = v.cx + v.w / 2 / v.scale, y0 = v.cy - v.h / 2 / v.scale, y1 = v.cy + v.h / 2 / v.scale;
  const step = v.scale > 40 ? 0.5 : 1;
  ctx.lineWidth = 1;
  for (let gx = Math.floor(x0 / step) * step; gx <= x1; gx += step) {
    ctx.strokeStyle = Math.abs(gx % 1) < 1e-6 ? C.gridMajor : C.gridMinor;
    const [sx] = toScreen(v, gx, 0); ctx.beginPath(); ctx.moveTo(Math.round(sx) + 0.5, 0); ctx.lineTo(Math.round(sx) + 0.5, v.h); ctx.stroke();
  }
  for (let gy = Math.floor(y0 / step) * step; gy <= y1; gy += step) {
    ctx.strokeStyle = Math.abs(gy % 1) < 1e-6 ? C.gridMajor : C.gridMinor;
    const [, sy] = toScreen(v, 0, gy); ctx.beginPath(); ctx.moveTo(0, Math.round(sy) + 0.5); ctx.lineTo(v.w, Math.round(sy) + 0.5); ctx.stroke();
  }
  // regions
  if (ov.regions && !mini) {
    for (const r of scene.regions) {
      const col = r.role === 'target' ? C.green : r.role === 'forbidden' ? C.red : r.role === 'checkpoint' ? C.cyan : C.muted;
      const shape: ShapeSpec = r.shape.type === 'box' ? { type: 'box', width: r.shape.width, height: r.shape.height } : { type: 'circle', radius: r.shape.radius };
      tracePath(ctx, v, [r.pose.x, r.pose.y, r.pose.angle], shape);
      ctx.setLineDash([6, 4]); ctx.strokeStyle = col; ctx.globalAlpha = 0.85; ctx.stroke(); ctx.setLineDash([]);
      ctx.globalAlpha = r.role === 'forbidden' ? 0.12 : 0.06; ctx.fillStyle = col; ctx.fill(); ctx.globalAlpha = 1;
      if (r.label) {
        const [sx, sy] = toScreen(v, r.pose.x, r.pose.y + (r.shape.type === 'box' ? r.shape.height / 2 : r.shape.radius));
        ctx.fillStyle = col; ctx.font = '11px "JetBrains Mono Variable", ui-monospace, monospace'; ctx.textAlign = 'center';
        ctx.fillText(r.label, sx, sy - 6);
      }
    }
  }
  // bodies: terrain, objects, then machine (by layer)
  const order = [...scene.bodies].sort((a, b) => rankBody(a) - rankBody(b) || a.layer - b.layer);
  for (const b of order) {
    const pose = bodyPose(frame, b);
    for (const s of b.shapes) {
      tracePath(ctx, v, pose, s);
      const open = s.type === 'polyline' || s.type === 'heightfield';
      if (b.source === 'terrain') {
        if (!open) { ctx.fillStyle = C.terrain; ctx.fill(); }
        ctx.strokeStyle = C.terrainEdge; ctx.lineWidth = open ? 2 : 1; ctx.stroke();
      } else if (b.source === 'object') {
        ctx.fillStyle = b.color ?? C.object; ctx.fill(); ctx.strokeStyle = C.objectEdge; ctx.lineWidth = 1; ctx.stroke();
      } else {
        ctx.fillStyle = C.part[b.layer % C.part.length]; ctx.globalAlpha = 0.92; ctx.fill(); ctx.globalAlpha = 1;
        ctx.strokeStyle = o.accent ?? C.partEdge; ctx.lineWidth = mini ? 1 : 1.5; ctx.stroke();
      }
    }
    // wheel spoke shows rotation
    if (b.source === 'machine' && (b.partKind === 'wheel' || b.partKind === 'gear') && b.shapes[0]?.type === 'circle') {
      const r = (b.shapes[0] as { radius: number }).radius;
      const [ax, ay] = toScreen(v, pose[0], pose[1]);
      const tip = localToWorld(pose, { x: r * 0.9, y: 0 });
      const [bx, by] = toScreen(v, tip.x, tip.y);
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.strokeStyle = o.accent ?? C.partEdge; ctx.lineWidth = 1; ctx.stroke();
    }
    if (o.selection?.kind === 'body' && o.selection.index === b.index) {
      for (const s of b.shapes) { tracePath(ctx, v, pose, s); ctx.strokeStyle = C.select; ctx.lineWidth = 2.5; ctx.setLineDash([4, 3]); ctx.stroke(); ctx.setLineDash([]); }
    }
  }
  // joints
  if (ov.joints || mini) {
    scene.joints.forEach((j) => {
      const a = jointWorld(scene, frame, j.bodyA, j.anchorA), b = jointWorld(scene, frame, j.bodyB, j.anchorB);
      const [ax, ay] = toScreen(v, a.x, a.y), [bx, by] = toScreen(v, b.x, b.y);
      if (j.kind === 'spring' || j.kind === 'distance') {
        ctx.beginPath(); ctx.moveTo(ax, ay);
        if (j.kind === 'spring') {
          const n = 8, dx = (bx - ax) / n, dy = (by - ay) / n, len = Math.hypot(bx - ax, by - ay) || 1, px = -(by - ay) / len * 4, py = (bx - ax) / len * 4;
          for (let i = 1; i < n; i++) ctx.lineTo(ax + dx * i + (i % 2 ? px : -px), ay + dy * i + (i % 2 ? py : -py));
        }
        ctx.lineTo(bx, by); ctx.strokeStyle = C.magenta; ctx.lineWidth = 1.2; ctx.setLineDash(j.idealised ? [3, 2] : []); ctx.stroke(); ctx.setLineDash([]);
      }
      if (mini) return;
      const rad = j.motorised ? 5 : 3.5;
      ctx.beginPath(); ctx.arc(ax, ay, rad, 0, Math.PI * 2);
      ctx.fillStyle = C.bg; ctx.fill(); ctx.strokeStyle = j.motorised ? C.amber : C.ink; ctx.lineWidth = 1.5; ctx.stroke();
      if (j.kind === 'weld') { ctx.beginPath(); ctx.moveTo(ax - 3, ay - 3); ctx.lineTo(ax + 3, ay + 3); ctx.moveTo(ax + 3, ay - 3); ctx.lineTo(ax - 3, ay + 3); ctx.stroke(); }
      if (ov.forces && frame && frame.jointState.length >= (j.index + 1) * 4) {
        const f = frame.jointState[j.index * 4];
        ctx.beginPath(); ctx.arc(ax, ay, rad + Math.min(28, Math.sqrt(Math.max(0, f)) * 1.2), 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(243,167,59,0.55)'; ctx.lineWidth = 1; ctx.stroke();
      }
      if (o.selection?.kind === 'joint' && o.selection.index === j.index) {
        ctx.beginPath(); ctx.arc(ax, ay, rad + 5, 0, Math.PI * 2); ctx.strokeStyle = C.select; ctx.lineWidth = 2; ctx.stroke();
      }
    });
  }
  // velocity arrows
  if (ov.velocities && frame && frame.velocities.length && !mini) {
    for (const b of scene.bodies) {
      if (b.source !== 'machine' && !b.dynamic) continue;
      const o3 = b.index * 3, vx = frame.velocities[o3], vy = frame.velocities[o3 + 1];
      if (Math.hypot(vx, vy) < 0.05) continue;
      const [sx, sy] = toScreen(v, frame.transforms[o3], frame.transforms[o3 + 1]);
      arrow(ctx, sx, sy, sx + vx * v.scale * 0.35, sy - vy * v.scale * 0.35, C.cyan);
    }
  }
  // contacts
  if (ov.contacts && frame && frame.contacts.length && !mini) {
    for (let i = 0; i + 4 < frame.contacts.length; i += 5) {
      const [sx, sy] = toScreen(v, frame.contacts[i], frame.contacts[i + 1]);
      ctx.beginPath(); ctx.arc(sx, sy, 3, 0, Math.PI * 2); ctx.fillStyle = C.green; ctx.fill();
      const fn = Math.min(60, frame.contacts[i + 4] * 0.25);
      arrow(ctx, sx, sy, sx + frame.contacts[i + 2] * fn, sy - frame.contacts[i + 3] * fn, C.green);
    }
  }
  if (!mini) drawScaleBar(ctx, v);
  ctx.restore();
}

function rankBody(b: SceneBody): number { return b.source === 'terrain' ? 0 : b.source === 'object' ? 1 : 2; }

function jointWorld(scene: SceneDescription, frame: Frame | null, bodyIndex: number, anchor: Vec2): Vec2 {
  if (bodyIndex < 0) return anchor;
  const b = scene.bodies[bodyIndex];
  return b ? localToWorld(bodyPose(frame, b), anchor) : anchor;
}

function arrow(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, col: string) {
  const a = Math.atan2(y1 - y0, x1 - x0);
  ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1);
  ctx.lineTo(x1 - 6 * Math.cos(a - 0.4), y1 - 6 * Math.sin(a - 0.4)); ctx.moveTo(x1, y1); ctx.lineTo(x1 - 6 * Math.cos(a + 0.4), y1 - 6 * Math.sin(a + 0.4));
  ctx.strokeStyle = col; ctx.lineWidth = 1.5; ctx.stroke();
}

function drawScaleBar(ctx: CanvasRenderingContext2D, v: View) {
  const len = 1 * v.scale, x = 20, y = v.h - 22;
  ctx.strokeStyle = C.ink; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + len, y); ctx.moveTo(x, y - 5); ctx.lineTo(x, y + 5); ctx.moveTo(x + len, y - 5); ctx.lineTo(x + len, y + 5); ctx.stroke();
  ctx.fillStyle = C.ink; ctx.font = '11px "JetBrains Mono Variable", ui-monospace, monospace'; ctx.textAlign = 'center';
  ctx.fillText('1 m', x + len / 2, y - 7);
}

/** Hit-test machine joints first (small), then machine bodies, then objects. */
export function pick(scene: SceneDescription, frame: Frame | null, v: View, sx: number, sy: number): ViewportSelection | null {
  for (const j of scene.joints) {
    const a = jointWorld(scene, frame, j.bodyA, j.anchorA);
    const [ax, ay] = toScreen(v, a.x, a.y);
    if (Math.hypot(ax - sx, ay - sy) <= 9) return { kind: 'joint', index: j.index, id: j.id };
  }
  const wx = v.cx + (sx - v.w / 2) / v.scale, wy = v.cy - (sy - v.h / 2) / v.scale;
  const candidates = scene.bodies.filter((b) => b.source !== 'terrain').sort((a, b) => rankBody(b) - rankBody(a) || b.layer - a.layer);
  for (const b of candidates) {
    const pose = bodyPose(frame, b);
    const c = Math.cos(-pose[2]), s = Math.sin(-pose[2]);
    const lx = (wx - pose[0]) * c - (wy - pose[1]) * s, ly = (wx - pose[0]) * s + (wy - pose[1]) * c;
    for (const sh of b.shapes) {
      if (sh.type === 'circle') { const off = sh.offset ?? { x: 0, y: 0 }; if (Math.hypot(lx - off.x, ly - off.y) <= sh.radius + 4 / v.scale) return { kind: 'body', index: b.index, id: b.id }; }
      else if (sh.type === 'box') { const off = sh.offset ?? { x: 0, y: 0, angle: 0 }; if (Math.abs(lx - off.x) <= sh.width / 2 + 4 / v.scale && Math.abs(ly - off.y) <= sh.height / 2 + 4 / v.scale) return { kind: 'body', index: b.index, id: b.id }; }
      else if (sh.type === 'polygon') {
        let inside = false; const vs = sh.vertices;
        for (let i = 0, k = vs.length - 1; i < vs.length; k = i++) if ((vs[i].y > ly) !== (vs[k].y > ly) && lx < ((vs[k].x - vs[i].x) * (ly - vs[i].y)) / (vs[k].y - vs[i].y) + vs[i].x) inside = !inside;
        if (inside) return { kind: 'body', index: b.index, id: b.id };
      }
    }
  }
  return null;
}

/** Canvas2D implementation of ViewportRenderer. */
export function createCanvas2DViewport(host: HTMLElement, opts: ViewportRendererOptions): ViewportRenderer {
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none';
  canvas.setAttribute('aria-hidden', 'true');
  host.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  let scene: SceneDescription | null = null, frame: Frame | null = null, overlays = DEFAULT_OVERLAYS, selection: ViewportSelection | null = null;
  let view: View | null = null, pending = false, w = 0, h = 0;
  const render = () => {
    pending = false;
    if (!ctx || !w || !h) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!scene) { ctx.fillStyle = C.bg; ctx.fillRect(0, 0, w, h); return; }
    view = fitView(scene, frame, w, h);
    drawScene(ctx, scene, frame, view, { overlays, selection });
  };
  const schedule = () => { if (!pending) { pending = true; requestAnimationFrame(render); } };
  const resize = () => {
    const r = host.getBoundingClientRect();
    w = r.width; h = r.height;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(w * dpr)); canvas.height = Math.max(1, Math.round(h * dpr));
    schedule();
  };
  const onClick = (e: PointerEvent) => {
    if (!scene || !view) return;
    const r = canvas.getBoundingClientRect();
    opts.onSelect(pick(scene, frame, view, e.clientX - r.left, e.clientY - r.top));
  };
  canvas.addEventListener('pointerup', onClick);
  resize();
  return {
    setScene(s) { scene = s; frame = null; schedule(); },
    setFrame(f) { frame = f; schedule(); },
    setOverlays(o) { overlays = o; schedule(); },
    setSelection(s) { selection = s; schedule(); },
    resize,
    dispose() { canvas.removeEventListener('pointerup', onClick); canvas.remove(); },
  };
}

export const canvas2DMiniRenderer: MiniPreviewRenderer = {
  draw(canvas, scene, frame, o) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.clientWidth || canvas.width, h = canvas.clientHeight || canvas.height;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawScene(ctx, scene, frame, fitView(scene, frame, w, h, true), { overlays: DEFAULT_OVERLAYS, selection: null, mini: true, accent: o.accent });
  },
};
