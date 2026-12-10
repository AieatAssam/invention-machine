/**
 * Viz dev page: open /src/viz/demo/index.html via the vite dev server.
 * Query params (for screenshots): ?t=6 freeze time · ?view=2d · ?quality=low ·
 * ?renderer=2d (Canvas2D fallback) · ?heat=speed|stress · ?on=forces,velocities · ?off=labels
 * ?select=arm · ?minis=24
 */
import {
  Canvas2DViewport, MiniViewport, createViewport, loadLabViewport, renderThumbnail, type LabViewport,
  type HudData, type OverlayOptions, type PickResult, type Quality,
} from '../index';
import { FIXTURE_SCENE, createFixtureFrame, demoReplay, fixtureFrame, fixtureReplay } from './fixture';
import { createFrame, sampleReplay } from '../frameMath';
import type { Replay } from '../../core';

const q = new URLSearchParams(location.search);
const LabViewportClass = await loadLabViewport();
const stage = document.getElementById('stage')!;
const forced2d = q.get('renderer') === '2d';
const vp: LabViewport | Canvas2DViewport = forced2d
  ? new Canvas2DViewport(stage)
  : await createViewport(stage, { quality: (q.get('quality') as Quality) ?? 'high', mode: q.get('view') === '2d' ? '2d' : '3d' });
stage.appendChild(document.getElementById('hudOverlay')!);

const ov: Partial<OverlayOptions> = { velocities: false, forces: false };
for (const k of (q.get('on') ?? '').split(',').filter(Boolean)) (ov as Record<string, boolean>)[k] = true;
for (const k of (q.get('off') ?? '').split(',').filter(Boolean)) (ov as Record<string, boolean>)[k] = false;
if (q.get('heat')) ov.heat = q.get('heat') as OverlayOptions['heat'];
vp.setOverlays(ov);
vp.setScene(FIXTURE_SCENE);

const frame = createFixtureFrame();
const freezeT = q.has('t') ? Number(q.get('t')) : null;
let t = freezeT ?? 0;
let playing = freezeT === null;
// pre-roll so trails exist in frozen screenshots
for (let s = Math.max(0, t - 4); s < t; s += 1 / 30) { fixtureFrame(s, frame); vp.setFrame(frame); }
fixtureFrame(t, frame);
vp.setFrame(frame);
if (vp instanceof LabViewportClass) vp.fitScene(false, 'machine'); else vp.fitScene();

// ── selection ───────────────────────────────────────────
const selEl = document.getElementById('sel')!;
function describe(p: PickResult | null): string {
  if (!p) return 'nothing selected';
  if (p.kind === 'body') {
    const b = FIXTURE_SCENE.bodies[p.index];
    return `body  ${b.id}\nkind  ${b.partKind ?? b.source}\nlayer ${b.layer}   mass ${b.mass.toFixed(2)} kg`;
  }
  const j = FIXTURE_SCENE.joints[p.index];
  const f = frame.jointState[p.index * 4];
  return `joint ${j.id}\nkind  ${j.kind}${j.motorised ? ' · motor' : ''}${j.idealised ? ' · idealised' : ''}\nF     ${f.toFixed(1)} N`;
}
vp.onSelect = (p) => { selEl.textContent = describe(p); };
if (q.get('select')) {
  const id = q.get('select')!;
  const bi = FIXTURE_SCENE.bodies.findIndex((b) => b.id === id);
  const ji = FIXTURE_SCENE.joints.findIndex((j) => j.id === id);
  const p: PickResult | null = bi >= 0 ? { kind: 'body', id, index: bi } : ji >= 0 ? { kind: 'joint', id, index: ji } : null;
  vp.select(p); selEl.textContent = describe(p);
}

// ── HUD (data via callback → DOM owned by the page) ─────
const energyEl = document.getElementById('energy')!;
const rows: [keyof HudData, string, string, number][] = [
  ['kinetic', 'kinetic', 'var(--cyan)', 60], ['potential', 'potential', '#7fa3bf', 600], ['elastic', 'elastic', 'var(--ideal)', 3],
  ['actuatorPower', 'power', 'var(--amber)', 150], ['actuatorEnergy', 'used', 'var(--amber)', 2000],
];
const bars = rows.map(([, label, color]) => {
  const d = document.createElement('div'); d.className = 'meter';
  d.innerHTML = `<span class="k">${label}</span><span class="bar"><i style="background:${color}"></i></span><span class="val"></span>`;
  energyEl.appendChild(d);
  return { bar: d.querySelector('i') as HTMLElement, val: d.querySelector('.val') as HTMLElement };
});
const hudOverlay = document.getElementById('hudOverlay')!;
const flegend = document.getElementById('flegend')!;
let hudTick = 0;
vp.onHud = (h) => {
  if (++hudTick % 3 && playing) return; // the page throttles its own DOM writes
  rows.forEach(([k, , , max], i) => {
    const v = h[k] as number;
    bars[i].bar.style.width = `${Math.min(100, (Math.abs(v) / max) * 100)}%`;
    bars[i].val.textContent = k === 'actuatorPower' ? `${v.toFixed(1)} W` : `${v.toFixed(1)} J`;
  });
  hudOverlay.innerHTML = `t <b>${h.time.toFixed(2)} s</b> &nbsp; com <b>${h.com.x.toFixed(2)}, ${h.com.y.toFixed(2)}</b> &nbsp; v<sub>max</sub> <b>${h.maxSpeed.toFixed(2)} m/s</b> &nbsp; F<sub>peak</sub> <b>${h.peakJointForce.toFixed(0)} N</b>${h.brokenJoints ? ` &nbsp; <b style="color:var(--red)">${h.brokenJoints} broken</b>` : ''}`;
  flegend.textContent = `contact force · len ∝ log10(1+F/${h.forceRef.toFixed(1)} N)`;
};
fixtureFrame(t, frame); vp.setFrame(frame);

// ── controls ────────────────────────────────────────────
function btn(parent: HTMLElement, label: string, pressed: boolean | null, on: (b: HTMLButtonElement) => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.textContent = label;
  if (pressed !== null) b.setAttribute('aria-pressed', String(pressed));
  b.onclick = () => on(b);
  parent.appendChild(b);
  return b;
}
const viewEl = document.getElementById('view')!;
const isLab = vp instanceof LabViewportClass;
btn(viewEl, playing ? 'pause' : 'play', null, (b) => { playing = !playing; b.textContent = playing ? 'pause' : 'play'; if (playing) loop(); });
btn(viewEl, 'fit', null, () => vp.fitScene());
if (vp instanceof LabViewportClass) btn(viewEl, 'fit machine', null, () => (vp as LabViewport).fitScene(true, 'machine'));
btn(viewEl, 'follow', false, (b) => { const on = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', String(on)); vp.setFollow(on); });
if (isLab) {
  const lab = vp as LabViewport;
  btn(viewEl, lab.getMode() === '2d' ? '2D ortho' : '3D persp', null, (b) => { b.textContent = lab.toggleMode() === '2d' ? '2D ortho' : '3D persp'; });
  const qb: HTMLButtonElement[] = [];
  for (const qq of ['low', 'medium', 'high'] as Quality[]) {
    qb.push(btn(viewEl, qq, lab.getQuality() === qq, () => { lab.setQuality(qq); qb.forEach((x) => x.setAttribute('aria-pressed', String(x.textContent === qq))); }));
  }
}
const ovEl = document.getElementById('ov')!;
const cur = vp.getOverlays();
for (const k of ['joints', 'contacts', 'velocities', 'forces', 'trails', 'regions', 'mounts', 'grid', 'labels', 'layers', 'energy'] as const) {
  btn(ovEl, k, cur[k], (b) => { const on = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', String(on)); vp.setOverlays({ [k]: on }); });
}
const heatModes: OverlayOptions['heat'][] = ['none', 'speed', 'stress'];
btn(ovEl, `heat: ${cur.heat}`, null, (b) => {
  const next = heatModes[(heatModes.indexOf(vp.getOverlays().heat) + 1) % 3];
  vp.setOverlays({ heat: next }); b.textContent = `heat: ${next}`;
});

// ── main loop (the page plays the role of the live simulation) ──
let last = 0;
let frames = 0, renders = 0, lastPerf = performance.now();
if (isLab) (vp as LabViewport).onRender = () => { renders++; };
const perfEl = document.getElementById('perf')!;
function loop(now = performance.now()) {
  if (!playing) return;
  const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
  last = now;
  t += dt;
  fixtureFrame(t, frame);
  vp.setFrame(frame);
  frames++;
  if (now - lastPerf > 1000) {
    const info = isLab ? (vp as LabViewport).three.renderer.info : null;
    perfEl.textContent = `${frames} setFrame/s · ${renders} renders/s${info ? ` · ${info.render.calls} draws · ${info.render.triangles} tris · ${info.memory.geometries} geos` : ''} · minis ${MiniViewport.activeCount}`;
    frames = 0; renders = 0; lastPerf = now;
  }
  requestAnimationFrame(loop);
}
if (playing) requestAnimationFrame(loop);

// ── mini previews: 24 animated candidates, zero extra WebGL contexts ──
const minisEl = document.getElementById('minis')!;
const nMinis = Number(q.get('minis') ?? 24);
for (let i = 0; i < nMinis; i++) {
  const c = document.createElement('canvas');
  minisEl.appendChild(c);
  const m = new MiniViewport(c);
  const rep = i === 0 ? fixtureReplay(16, 20) : demoReplay(1000 + i);
  m.setReplay(rep, freezeT === null);
  if (freezeT !== null) { m.seek(Math.min(freezeT, (rep.frameCount - 1) * rep.frameDt) * 0.5); m.play(); setTimeout(() => m.pause(), 120); }
}

// ── thumbnails via the single shared offscreen renderer ──
const thumbsEl = document.getElementById('thumbs')!;
(async () => {
  for (const s of [1001, 1002, 1003]) {
    const rep = demoReplay(s);
    const f = createFrameFromReplay(rep, 0);
    const url = await renderThumbnail(rep.scene, f, { width: 160, height: 110 });
    const img = new Image(); img.src = url as string; thumbsEl.appendChild(img);
  }
})();

function createFrameFromReplay(r: Replay, i: number) { const f = createFrame(r.scene); sampleReplay(r, i, f); return f; }

(window as unknown as Record<string, unknown>).__viz = { vp, frame, FIXTURE_SCENE };
