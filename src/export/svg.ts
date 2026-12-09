/**
 * Engineering-drawing style SVG of a genome in its build pose.
 *
 * Sheet in millimetres (A3 or A4 landscape). Contains: part outlines with
 * layer-specific line styles, centre marks, joint symbols per kind, motor and
 * sensor glyphs, gear pitch circles with tooth/module notes, gear-coupling
 * ratio annotations, dimension lines, scale bar, legend (physical vs
 * idealised), and a title block with the disclaimer.
 *
 * Every piece of genome-provided text is XML-escaped and clipped.
 */
import type { Genome, JointGene, PartGene, SensorGene, Vec2 } from '../core';
import { DISCLAIMER_SHORT } from './disclaimer';
import { genomeMass, partOutline, transformPoint } from './geometry';
import { clip, escapeXml, fmt } from './util';

export interface SvgOptions {
  theme?: 'light' | 'dark';
  paper?: 'A3' | 'A4';
  /** Build-frame positions of challenge mounts (mount id → point). Without them, mount ends are drawn at the part-side anchor. */
  mounts?: Record<string, Vec2>;
  /** Date shown in the title block (ISO string). Default: today. */
  date?: string;
  /** Draw per-part dimensions for at most this many (largest) parts. Default 12. */
  maxPartDimensions?: number;
  /** Show part id labels. Default true. */
  labels?: boolean;
  /** Override the drawing title (defaults to genome.name or id). */
  title?: string;
}

interface Theme {
  bg: string; ink: string; faint: string; ideal: string; centre: string; dim: string; accent: string;
  fills: string[]; titleFill: string;
}
const THEMES: Record<'light' | 'dark', Theme> = {
  light: {
    bg: '#ffffff', ink: '#1b1f24', faint: '#6b7280', ideal: '#7b3fa0', centre: '#b83232', dim: '#1f5fa8', accent: '#b07d10',
    fills: ['#dde6ef', '#efe5d4', '#dfeedd', '#eedfe9'], titleFill: '#f4f5f7',
  },
  dark: {
    bg: '#12161c', ink: '#e3e7ec', faint: '#9aa4b1', ideal: '#c792ea', centre: '#f07070', dim: '#6cb4ff', accent: '#e6c15a',
    fills: ['#26323f', '#3a3326', '#26392a', '#3a2836'], titleFill: '#1b2129',
  },
};
const LAYER_DASH = ['', '3 1.2', '5 1 1 1', '0.6 0.9'];
const LAYER_NAMES = ['solid', 'dashed', 'dash-dot', 'dotted'];
const SENSOR_LETTER: Record<SensorGene['kind'], string> = { contact: 'C', distance: 'D', jointAngle: 'A', tilt: 'T', speed: 'V' };

interface Mapper { X(x: number): number; Y(y: number): number; s: number }

const n = (v: number) => fmt(v, 3);

export function genomeToSvg(genome: Genome, opts: SvgOptions = {}): string {
  const T = THEMES[opts.theme === 'dark' ? 'dark' : 'light'];
  const [W, H] = opts.paper === 'A4' ? [297, 210] : [420, 297];
  const margin = 10, strip = opts.paper === 'A4' ? 48 : 58;
  const area = { x0: margin + 8, y0: margin + 8, x1: W - margin - 8, y1: H - margin - strip - 6 };
  const parts = genome.parts;
  const partById = new Map(parts.map((p) => [p.id, p] as const));

  // ── world geometry
  const outlines = new Map<string, Vec2[]>();
  for (const p of parts) {
    const o = partOutline(p, { segments: 64 });
    if (o.length >= 3) outlines.set(p.id, o.map((q) => transformPoint(p, q)));
  }
  const anchorOf = (j: JointGene, end: 'a' | 'b'): Vec2 | null => {
    const ref = end === 'a' ? j.a : j.b;
    const anc = end === 'a' ? j.anchorA : j.anchorB;
    if ('part' in ref) { const p = partById.get(ref.part); return p ? transformPoint(p, anc) : null; }
    const m = opts.mounts?.[ref.mount];
    return m && Number.isFinite(m.x) && Number.isFinite(m.y) ? { x: m.x + anc.x, y: m.y + anc.y } : null;
  };
  const jointPos = new Map<string, { a: Vec2 | null; b: Vec2 | null; at: Vec2 | null }>();
  for (const j of genome.joints) {
    const a = anchorOf(j, 'a'), b = anchorOf(j, 'b');
    jointPos.set(j.id, { a, b, at: a ?? b });
  }

  // ── bounds & scale
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const grow = (p: Vec2) => { if (Number.isFinite(p.x) && Number.isFinite(p.y)) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); } };
  for (const o of outlines.values()) o.forEach(grow);
  for (const jp of jointPos.values()) { if (jp.a) grow(jp.a); if (jp.b) grow(jp.b); }
  if (!Number.isFinite(minX)) { minX = -0.5; maxX = 0.5; minY = -0.5; maxY = 0.5; }
  const ext = Math.max(maxX - minX, maxY - minY, 0.05);
  const machine = { minX, minY, maxX, maxY };
  minX -= ext * 0.06; maxX += ext * 0.06; minY -= ext * 0.06; maxY += ext * 0.06;
  const dimRoom = 16; // mm for the overall dimension lines (bottom & right)
  const aw = area.x1 - area.x0 - dimRoom, ah = area.y1 - area.y0 - dimRoom;
  const s = Math.min(aw / (maxX - minX), ah / (maxY - minY)); // paper mm per metre
  const ox = area.x0 + (aw - (maxX - minX) * s) / 2, oy = area.y0 + ah - (ah - (maxY - minY) * s) / 2;
  const M: Mapper = { X: (x) => ox + (x - minX) * s, Y: (y) => oy - (y - minY) * s, s };
  const sheetScale = 1000 / s; // 1 : sheetScale when printed at true paper size

  const out: string[] = [];
  const title = clip(opts.title ?? genome.name ?? genome.id ?? 'untitled', 60);
  out.push(`<?xml version="1.0" encoding="UTF-8"?>`);
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}" font-family="'DejaVu Sans Mono', Menlo, Consolas, monospace" data-theme="${opts.theme === 'dark' ? 'dark' : 'light'}">`);
  out.push(`<title>${escapeXml(title)} — mechanical diagram</title>`);
  out.push(`<desc>${escapeXml(DISCLAIMER_SHORT)}</desc>`);
  out.push(`<defs>
<marker id="im-arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="3.2" markerHeight="3.2" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><path d="M0,1.5 L10,5 L0,8.5 z" fill="${T.dim}"/></marker>
<marker id="im-arrow-ideal" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="3" markerHeight="3" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><path d="M0,1.5 L10,5 L0,8.5 z" fill="${T.ideal}"/></marker>
<pattern id="im-hatch" width="1.6" height="1.6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="1.6" stroke="${T.ink}" stroke-width="0.25"/></pattern>
</defs>`);
  out.push(`<rect x="0" y="0" width="${W}" height="${H}" fill="${T.bg}"/>`);
  out.push(`<rect x="${margin}" y="${margin}" width="${W - 2 * margin}" height="${H - 2 * margin}" fill="none" stroke="${T.ink}" stroke-width="0.5"/>`);

  // ── parts (lower layers first)
  out.push(`<g id="parts" stroke-linejoin="round">`);
  const sorted = parts.slice().sort((a, b) => a.layer - b.layer);
  for (const p of sorted) {
    const o = outlines.get(p.id);
    if (!o) continue;
    const layer = clampLayer(p.layer);
    const d = 'M' + o.map((q) => `${n(M.X(q.x))},${n(M.Y(q.y))}`).join(' L') + ' Z';
    const dash = LAYER_DASH[layer] ? ` stroke-dasharray="${LAYER_DASH[layer]}"` : '';
    out.push(`<path d="${d}" fill="${T.fills[layer]}" fill-opacity="0.75" stroke="${T.ink}" stroke-width="0.35"${dash} data-part-id="${escapeXml(clip(p.id, 128))}" data-kind="${escapeXml(p.kind)}" data-layer="${layer}"/>`);
    if (p.kind === 'gear') {
      const c = { x: M.X(p.x), y: M.Y(p.y) };
      const r = p.radius * s;
      out.push(`<circle cx="${n(c.x)}" cy="${n(c.y)}" r="${n(r)}" fill="none" stroke="${T.accent}" stroke-width="0.3" stroke-dasharray="6 1.2 1 1.2" class="pitch-circle"/>`);
      const module = (2 * p.radius * 1000) / Math.max(1, p.teeth);
      out.push(text(c.x, c.y + r + 3, `z=${fmt(p.teeth, 0)} m≈${fmt(module, 2)} Ø${fmt(p.radius * 2000, 1)} pitch`, 2, T.accent, 'middle'));
    }
  }
  out.push(`</g>`);

  // ── centre marks & labels
  out.push(`<g id="centre-marks" stroke="${T.centre}" stroke-width="0.18">`);
  for (const p of parts) {
    const o = outlines.get(p.id);
    if (!o) continue;
    const cx = M.X(p.x), cy = M.Y(p.y);
    const rr = Math.min(4, Math.max(1.2, 0.25 * radiusOf(p) * s));
    const a = p.angle;
    const ux = Math.cos(a), uy = -Math.sin(a);
    out.push(`<line x1="${n(cx - ux * rr)}" y1="${n(cy - uy * rr)}" x2="${n(cx + ux * rr)}" y2="${n(cy + uy * rr)}" stroke-dasharray="${n(rr * 0.6)} 0.5 0.4 0.5"/>`);
    out.push(`<line x1="${n(cx + uy * rr)}" y1="${n(cy - ux * rr)}" x2="${n(cx - uy * rr)}" y2="${n(cy + ux * rr)}" stroke-dasharray="${n(rr * 0.6)} 0.5 0.4 0.5"/>`);
    if (opts.labels !== false) out.push(text(cx + 1.2, cy + 3.2, clip(p.id, 16), 2, T.faint, 'start', `data-label-for="${escapeXml(clip(p.id, 128))}"`));
  }
  out.push(`</g>`);

  // ── joints
  out.push(`<g id="joints">`);
  const jointById = new Map(genome.joints.map((j) => [j.id, j] as const));
  for (const j of genome.joints) {
    const jp = jointPos.get(j.id)!;
    out.push(...jointSymbol(j, jp, M, T, genome, partById, opts));
  }
  out.push(`</g>`);

  // ── gear couplings (idealised)
  out.push(`<g id="gear-couplings">`);
  for (const g of genome.gears) {
    const a = jointPos.get(g.jointA)?.at, b = jointPos.get(g.jointB)?.at;
    if (!a || !b || !jointById.has(g.jointA) || !jointById.has(g.jointB)) continue;
    const x1 = M.X(a.x), y1 = M.Y(a.y), x2 = M.X(b.x), y2 = M.Y(b.y);
    out.push(`<line x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}" stroke="${T.ideal}" stroke-width="0.3" stroke-dasharray="1.5 1" data-gear-id="${escapeXml(clip(g.id, 128))}"/>`);
    const ratio = `i = ${fmt(g.ratio, 3)}${g.ratio < 0 ? ' (reversing)' : ''}`;
    out.push(text((x1 + x2) / 2 + 1, (y1 + y2) / 2 - 1.5, `${clip(g.id, 16)}: ω${clip(g.jointB, 10)} = ${fmt(g.ratio, 3)}·ω${clip(g.jointA, 10)}`, 2, T.ideal));
    out.push(text((x1 + x2) / 2 + 1, (y1 + y2) / 2 + 1.2, `${ratio} — ideal mesh`, 2, T.ideal));
  }
  out.push(`</g>`);

  // ── sensors (idealised)
  out.push(`<g id="sensors">`);
  genome.sensors.forEach((sn, i) => out.push(...sensorGlyph(sn, i, M, T, partById, jointPos)));
  out.push(`</g>`);

  // ── dimensions
  out.push(`<g id="dimensions" stroke="${T.dim}" fill="${T.dim}">`);
  const mw = machine.maxX - machine.minX, mh = machine.maxY - machine.minY;
  // drawn right-to-left / top-to-bottom so the right-hand offset lands below / right of the machine
  if (mw > 0) out.push(...dimLine(M.X(machine.maxX), M.Y(machine.minY), M.X(machine.minX), M.Y(machine.minY), 8, `${mm(mw)}`, T));
  if (mh > 0) out.push(...dimLine(M.X(machine.maxX), M.Y(machine.maxY), M.X(machine.maxX), M.Y(machine.minY), 8, `${mm(mh)}`, T));
  const maxDims = Math.max(0, Math.floor(opts.maxPartDimensions ?? 12));
  const dimParts = parts.filter((p) => outlines.has(p.id)).sort((a, b) => radiusOf(b) - radiusOf(a)).slice(0, maxDims);
  for (const p of dimParts) out.push(...partDimensions(p, M, T));
  out.push(`</g>`);

  // ── scale bar
  out.push(...scaleBar(area.x0 + 2, area.y0, s, T));

  // ── legend & title block
  out.push(...legend(margin, H - margin - strip, W, strip, T));
  out.push(...titleBlock(genome, title, W - margin - 178, H - margin - strip, 178, strip, sheetScale, T, opts.date));
  out.push(`</svg>`);
  return out.join('\n');
}

function clampLayer(l: number): number { return Number.isFinite(l) ? Math.min(3, Math.max(0, Math.round(l))) : 0; }

function radiusOf(p: PartGene): number {
  switch (p.kind) {
    case 'beam': return p.length / 2;
    case 'plate': return Math.hypot(p.width, p.height) / 2;
    case 'wheel': case 'weight': case 'gear': return p.radius;
    case 'cam': return Math.abs(p.eccentricity) + Math.max(p.baseRadius, p.lobeRadius);
    case 'polygon': return p.vertices.reduce((m, v) => Math.max(m, Math.hypot(v.x, v.y)), 0);
    default: return 0;
  }
}

function mm(metres: number): string {
  const v = metres * 1000;
  return Math.abs(v) >= 100 ? fmt(v, 0) : fmt(v, 1);
}

function text(x: number, y: number, s: string, size: number, fill: string, anchor: 'start' | 'middle' | 'end' = 'start', extra = ''): string {
  return `<text x="${n(x)}" y="${n(y)}" font-size="${size}" fill="${fill}" stroke="none" text-anchor="${anchor}"${extra ? ' ' + extra : ''}>${escapeXml(s)}</text>`;
}

/** Linear dimension between two paper points, offset perpendicular by `off` mm. */
function dimLine(x1: number, y1: number, x2: number, y2: number, off: number, label: string, T: Theme): string[] {
  const dx = x2 - x1, dy = y2 - y1, l = Math.hypot(dx, dy);
  if (l < 1e-6) return [];
  const nx = dy / l, ny = -dx / l; // right-hand normal in paper coords
  const ax = x1 + nx * off, ay = y1 + ny * off, bx = x2 + nx * off, by = y2 + ny * off;
  let ang = (Math.atan2(dy, dx) * 180) / Math.PI;
  if (ang > 90 || ang < -90) ang += 180;
  const mx = (ax + bx) / 2 + nx * 1.2, my = (ay + by) / 2 + ny * 1.2;
  return [
    `<line x1="${n(x1 + nx * 1)}" y1="${n(y1 + ny * 1)}" x2="${n(ax + nx * 1.5)}" y2="${n(ay + ny * 1.5)}" stroke-width="0.15"/>`,
    `<line x1="${n(x2 + nx * 1)}" y1="${n(y2 + ny * 1)}" x2="${n(bx + nx * 1.5)}" y2="${n(by + ny * 1.5)}" stroke-width="0.15"/>`,
    `<line x1="${n(ax)}" y1="${n(ay)}" x2="${n(bx)}" y2="${n(by)}" stroke-width="0.2" marker-start="url(#im-arrow)" marker-end="url(#im-arrow)" class="dimension"/>`,
    `<text x="${n(mx)}" y="${n(my)}" font-size="2.4" text-anchor="middle" dominant-baseline="middle" stroke="none" fill="${T.dim}" transform="rotate(${n(ang)} ${n(mx)} ${n(my)})">${escapeXml(label)}</text>`,
  ];
}

function partDimensions(p: PartGene, M: Mapper, T: Theme): string[] {
  const P = (x: number, y: number) => { const w = transformPoint(p, { x, y }); return { x: M.X(w.x), y: M.Y(w.y) }; };
  switch (p.kind) {
    case 'beam': {
      const a = P(-p.length / 2, p.thickness / 2), b = P(p.length / 2, p.thickness / 2);
      return dimLine(a.x, a.y, b.x, b.y, 3.5, `L ${mm(p.length)}`, T);
    }
    case 'plate': {
      const a = P(-p.width / 2, -p.height / 2), b = P(p.width / 2, -p.height / 2), c = P(p.width / 2, p.height / 2);
      return [...dimLine(b.x, b.y, a.x, a.y, 4, mm(p.width), T), ...dimLine(c.x, c.y, b.x, b.y, 4, mm(p.height), T)];
    }
    case 'wheel': case 'weight': case 'cam': {
      const r = p.kind === 'cam' ? p.baseRadius : p.radius;
      const c = { x: M.X(p.x), y: M.Y(p.y) };
      const k = Math.SQRT1_2 * r * M.s;
      const label = p.kind === 'cam' ? `base Ø${mm(2 * p.baseRadius)} e=${mm(p.eccentricity)} lobe R${mm(p.lobeRadius)}` : `Ø${mm(2 * r)}`;
      return [
        `<line x1="${n(c.x - k)}" y1="${n(c.y + k)}" x2="${n(c.x + k)}" y2="${n(c.y - k)}" stroke-width="0.18" marker-start="url(#im-arrow)" marker-end="url(#im-arrow)" class="dimension"/>`,
        `<line x1="${n(c.x + k)}" y1="${n(c.y - k)}" x2="${n(c.x + k + 4)}" y2="${n(c.y - k - 4)}" stroke-width="0.15"/>`,
        text(c.x + k + 4.5, c.y - k - 4.2, label, 2.2, T.dim),
      ];
    }
    default: return []; // gears: annotated by their pitch-circle note; polygons: no principal size
  }
}

function jointSymbol(
  j: JointGene, jp: { a: Vec2 | null; b: Vec2 | null; at: Vec2 | null }, M: Mapper, T: Theme,
  g: Genome, parts: Map<string, PartGene>, opts: SvgOptions,
): string[] {
  const out: string[] = [];
  const at = jp.at;
  if (!at) return out;
  const x = M.X(at.x), y = M.Y(at.y);
  const idAttr = `data-joint-id="${escapeXml(clip(j.id, 128))}" data-kind="${escapeXml(j.kind)}"`;
  // mount (ground) symbols
  for (const [ref, p] of [[j.a, jp.a ?? jp.b], [j.b, jp.b ?? jp.a]] as const) {
    if ('mount' in ref && p) {
      const gx = M.X(p.x), gy = M.Y(p.y);
      out.push(`<g class="mount" data-mount-id="${escapeXml(clip(ref.mount, 128))}"><path d="M${n(gx)},${n(gy)} L${n(gx - 2)},${n(gy + 2.6)} L${n(gx + 2)},${n(gy + 2.6)} Z" fill="none" stroke="${T.ink}" stroke-width="0.25"/><rect x="${n(gx - 3)}" y="${n(gy + 2.6)}" width="6" height="1.4" fill="url(#im-hatch)" stroke="none"/><line x1="${n(gx - 3)}" y1="${n(gy + 2.6)}" x2="${n(gx + 3)}" y2="${n(gy + 2.6)}" stroke="${T.ink}" stroke-width="0.3"/></g>`);
    }
  }
  const partA = 'part' in j.a ? parts.get(j.a.part) : undefined;
  switch (j.kind) {
    case 'revolute': {
      out.push(`<g class="joint revolute" ${idAttr}><circle cx="${n(x)}" cy="${n(y)}" r="1.5" fill="${T.bg}" stroke="${T.ink}" stroke-width="0.35"/><circle cx="${n(x)}" cy="${n(y)}" r="0.45" fill="${T.ink}"/></g>`);
      if (j.stiffness && j.stiffness > 0) {
        out.push(`<path d="M${n(x + 2.2)},${n(y)} A2.2,2.2 0 1 1 ${n(x)},${n(y - 2.2)} A1.6,1.6 0 1 1 ${n(x + 1.6)},${n(y)}" fill="none" stroke="${T.ideal}" stroke-width="0.25" stroke-dasharray="0.8 0.4" class="torsion-spring"/>`);
        out.push(text(x + 2.6, y + 3.2, `kθ ${fmt(j.stiffness, 1)} N·m/rad`, 1.8, T.ideal));
      }
      if (j.motor) out.push(...motorGlyph(x, y, true, T, j.motor.maxTorque, j.motor.maxSpeed));
      break;
    }
    case 'prismatic': {
      const ang = (partA ? partA.angle : 0) + Math.atan2(j.axis.y, j.axis.x);
      const ux = Math.cos(ang), uy = -Math.sin(ang);
      const [lo, hi] = j.limits;
      const lx = x + ux * lo * M.s, ly = y + uy * lo * M.s, hx = x + ux * hi * M.s, hy = y + uy * hi * M.s;
      const deg = (-ang * 180) / Math.PI;
      out.push(`<g class="joint prismatic" ${idAttr}><line x1="${n(lx)}" y1="${n(ly)}" x2="${n(hx)}" y2="${n(hy)}" stroke="${T.ink}" stroke-width="0.2" stroke-dasharray="2 0.6 0.4 0.6"/>`
        + `<line x1="${n(lx - uy * 1.2)}" y1="${n(ly + ux * 1.2)}" x2="${n(lx + uy * 1.2)}" y2="${n(ly - ux * 1.2)}" stroke="${T.ink}" stroke-width="0.3"/>`
        + `<line x1="${n(hx - uy * 1.2)}" y1="${n(hy + ux * 1.2)}" x2="${n(hx + uy * 1.2)}" y2="${n(hy - ux * 1.2)}" stroke="${T.ink}" stroke-width="0.3"/>`
        + `<rect x="${n(x - 2.6)}" y="${n(y - 1.3)}" width="5.2" height="2.6" fill="${T.bg}" stroke="${T.ink}" stroke-width="0.35" transform="rotate(${n(deg)} ${n(x)} ${n(y)})"/></g>`);
      if (j.motor) out.push(...motorGlyph(x, y, false, T, j.motor.maxTorque, j.motor.maxSpeed));
      break;
    }
    case 'weld': {
      out.push(`<g class="joint weld" ${idAttr}><path d="M${n(x - 1.6)},${n(y + 1.2)} L${n(x + 1.6)},${n(y + 1.2)} L${n(x)},${n(y - 1.6)} Z" fill="${T.ink}" stroke="none"/></g>`);
      break;
    }
    case 'spring': {
      const a = jp.a, b = jp.b;
      if (a && b) out.push(`<g class="joint spring idealised" ${idAttr}>${zigzag(M.X(a.x), M.Y(a.y), M.X(b.x), M.Y(b.y), T.ideal)}</g>`);
      else out.push(`<g class="joint spring idealised" ${idAttr}><circle cx="${n(x)}" cy="${n(y)}" r="1" fill="none" stroke="${T.ideal}" stroke-width="0.3"/></g>`);
      out.push(text(x + 1.5, y - 2, `k ${fmt(j.stiffness, 0)} N/m c ${fmt(j.damping, 1)} L0 ${mm(j.restLength)}`, 1.8, T.ideal));
      break;
    }
    case 'distance': {
      const a = jp.a, b = jp.b;
      if (a && b) {
        const x1 = M.X(a.x), y1 = M.Y(a.y), x2 = M.X(b.x), y2 = M.Y(b.y);
        const ends = `<circle cx="${n(x1)}" cy="${n(y1)}" r="0.7" fill="${T.bg}" stroke="${T.ideal}" stroke-width="0.25"/><circle cx="${n(x2)}" cy="${n(y2)}" r="0.7" fill="${T.bg}" stroke="${T.ideal}" stroke-width="0.25"/>`;
        if (j.rope) {
          const sag = Math.min(6, Math.hypot(x2 - x1, y2 - y1) * 0.12);
          out.push(`<g class="joint rope idealised" ${idAttr}><path d="M${n(x1)},${n(y1)} Q${n((x1 + x2) / 2)},${n((y1 + y2) / 2 + sag)} ${n(x2)},${n(y2)}" fill="none" stroke="${T.ideal}" stroke-width="0.3" stroke-dasharray="0.6 0.6"/>${ends}</g>`);
        } else {
          out.push(`<g class="joint link idealised" ${idAttr}><line x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}" stroke="${T.ideal}" stroke-width="0.45"/>${ends}</g>`);
        }
      } else out.push(`<g class="joint ${j.rope ? 'rope' : 'link'} idealised" ${idAttr}><circle cx="${n(x)}" cy="${n(y)}" r="1" fill="none" stroke="${T.ideal}" stroke-width="0.3"/></g>`);
      out.push(text(x + 1.5, y - 2, `${j.rope ? 'rope ≤' : 'link'} ${mm(j.length)}`, 1.8, T.ideal));
      break;
    }
  }
  void g; void opts;
  return out;
}

function zigzag(x1: number, y1: number, x2: number, y2: number, color: string): string {
  const dx = x2 - x1, dy = y2 - y1, l = Math.hypot(dx, dy);
  if (l < 0.5) return `<circle cx="${n(x1)}" cy="${n(y1)}" r="1" fill="none" stroke="${color}" stroke-width="0.3"/>`;
  const ux = dx / l, uy = dy / l, nx = -uy, ny = ux;
  const lead = Math.min(2, l * 0.15), coils = Math.max(4, Math.min(14, Math.round(l / 2.5))), amp = 1.2;
  const pts: string[] = [`${n(x1)},${n(y1)}`, `${n(x1 + ux * lead)},${n(y1 + uy * lead)}`];
  const body = l - 2 * lead;
  for (let i = 0; i < coils; i++) {
    const t = lead + (body * (i + 0.5)) / coils, side = i % 2 ? -amp : amp;
    pts.push(`${n(x1 + ux * t + nx * side)},${n(y1 + uy * t + ny * side)}`);
  }
  pts.push(`${n(x2 - ux * lead)},${n(y2 - uy * lead)}`, `${n(x2)},${n(y2)}`);
  return `<polyline points="${pts.join(' ')}" fill="none" stroke="${color}" stroke-width="0.3" stroke-linejoin="round"/>`;
}

function motorGlyph(x: number, y: number, rotary: boolean, T: Theme, torque: number, speed: number): string[] {
  const cx = x + 4.2, cy = y - 4.2;
  const out = [`<g class="motor idealised">`, `<line x1="${n(x + 1)}" y1="${n(y - 1)}" x2="${n(cx - 1.7)}" y2="${n(cy + 1.7)}" stroke="${T.ideal}" stroke-width="0.2"/>`];
  if (rotary) {
    out.push(`<circle cx="${n(cx)}" cy="${n(cy)}" r="2.2" fill="${T.bg}" stroke="${T.ideal}" stroke-width="0.35"/>`);
    out.push(`<path d="M${n(cx - 2.9)},${n(cy + 1.2)} A3.1,3.1 0 0 1 ${n(cx + 1.2)},${n(cy - 2.9)}" fill="none" stroke="${T.ideal}" stroke-width="0.25" marker-end="url(#im-arrow-ideal)"/>`);
  } else {
    out.push(`<rect x="${n(cx - 2.2)}" y="${n(cy - 2.2)}" width="4.4" height="4.4" fill="${T.bg}" stroke="${T.ideal}" stroke-width="0.35"/>`);
    out.push(`<line x1="${n(cx - 2.6)}" y1="${n(cy - 3)}" x2="${n(cx + 2.6)}" y2="${n(cy - 3)}" stroke="${T.ideal}" stroke-width="0.25" marker-start="url(#im-arrow-ideal)" marker-end="url(#im-arrow-ideal)"/>`);
  }
  out.push(`<text x="${n(cx)}" y="${n(cy + 0.9)}" font-size="2.6" text-anchor="middle" fill="${T.ideal}" font-weight="bold">M</text>`);
  out.push(text(cx + 3, cy - 0.5, `${fmt(torque, 1)} ${rotary ? 'N·m' : 'N'} / ${fmt(speed, 1)} ${rotary ? 'rad/s' : 'm/s'}`, 1.7, T.ideal));
  out.push(`</g>`);
  return out;
}

function sensorGlyph(
  sn: SensorGene, i: number, M: Mapper, T: Theme, parts: Map<string, PartGene>,
  jointPos: Map<string, { at: Vec2 | null }>,
): string[] {
  let at: Vec2 | null = null;
  const out: string[] = [];
  if (sn.kind === 'jointAngle') at = jointPos.get(sn.joint)?.at ?? null;
  else {
    const p = parts.get(sn.part);
    if (!p) return out;
    if (sn.kind === 'distance') {
      at = transformPoint(p, sn.origin);
      const ang = p.angle + sn.direction;
      const end = { x: at.x + Math.cos(ang) * sn.range, y: at.y + Math.sin(ang) * sn.range };
      out.push(`<line x1="${n(M.X(at.x))}" y1="${n(M.Y(at.y))}" x2="${n(M.X(end.x))}" y2="${n(M.Y(end.y))}" stroke="${T.ideal}" stroke-width="0.2" stroke-dasharray="1 0.7" marker-end="url(#im-arrow-ideal)" class="sensor-ray"/>`);
    } else at = { x: p.x, y: p.y };
  }
  if (!at) return out;
  const off = 2.2 + (i % 3) * 1.6;
  const x = M.X(at.x) - off, y = M.Y(at.y) + off;
  out.push(`<g class="sensor idealised" data-sensor-id="${escapeXml(clip(sn.id, 128))}" data-kind="${escapeXml(sn.kind)}"><path d="M${n(x)},${n(y - 1.6)} L${n(x + 1.6)},${n(y)} L${n(x)},${n(y + 1.6)} L${n(x - 1.6)},${n(y)} Z" fill="${T.bg}" stroke="${T.ideal}" stroke-width="0.3"/><text x="${n(x)}" y="${n(y + 0.75)}" font-size="2" text-anchor="middle" fill="${T.ideal}">${SENSOR_LETTER[sn.kind] ?? 'S'}</text></g>`);
  return out;
}

function niceLength(target: number): number {
  if (!(target > 0) || !Number.isFinite(target)) return 1;
  const p = 10 ** Math.floor(Math.log10(target));
  const m = target / p;
  return (m >= 5 ? 5 : m >= 2 ? 2 : 1) * p;
}

function scaleBar(x: number, y: number, s: number, T: Theme): string[] {
  const L = niceLength(50 / s); // metres
  const w = L * s, seg = w / 4;
  const out = [`<g id="scale-bar">`];
  for (let i = 0; i < 4; i++) out.push(`<rect x="${n(x + i * seg)}" y="${n(y)}" width="${n(seg)}" height="1.6" fill="${i % 2 ? T.bg : T.ink}" stroke="${T.ink}" stroke-width="0.2"/>`);
  const unit = L >= 1 ? 'm' : 'mm';
  const f = (v: number) => (unit === 'm' ? fmt(v, 3) : fmt(v * 1000, 1));
  out.push(text(x, y + 4.4, '0', 2.2, T.ink, 'middle'));
  out.push(text(x + w / 2, y + 4.4, f(L / 2), 2.2, T.ink, 'middle'));
  out.push(text(x + w, y + 4.4, `${f(L)} ${unit}`, 2.2, T.ink, 'middle'));
  out.push(`</g>`);
  return out;
}

function legend(x: number, y: number, W: number, h: number, T: Theme): string[] {
  const w = Math.min(230, W - 2 * x - 182);
  const out = [`<g id="legend">`, `<rect x="${x}" y="${y}" width="${n(w)}" height="${h}" fill="${T.titleFill}" stroke="${T.ink}" stroke-width="0.35"/>`];
  out.push(text(x + 3, y + 5, 'LEGEND', 2.8, T.ink, 'start', 'font-weight="bold"'));
  const col1 = x + 3, col2 = x + w / 2 + 2;
  const row = (i: number) => y + 10 + i * Math.min(5.6, (h - 12) / 8);
  for (let l = 0; l < 4; l++) {
    const yy = row(l);
    out.push(`<line x1="${col1}" y1="${n(yy - 0.8)}" x2="${col1 + 12}" y2="${n(yy - 0.8)}" stroke="${T.ink}" stroke-width="0.35"${LAYER_DASH[l] ? ` stroke-dasharray="${LAYER_DASH[l]}"` : ''}/>`);
    out.push(text(col1 + 14, yy, `Layer ${l} outline (${LAYER_NAMES[l]})`, 2.2, T.ink));
  }
  let yy = row(4);
  out.push(`<line x1="${col1}" y1="${n(yy - 0.8)}" x2="${col1 + 12}" y2="${n(yy - 0.8)}" stroke="${T.centre}" stroke-width="0.18" stroke-dasharray="2 0.5 0.4 0.5"/>`);
  out.push(text(col1 + 14, yy, 'Centre mark / centroid', 2.2, T.ink));
  yy = row(5);
  out.push(`<line x1="${col1}" y1="${n(yy - 0.8)}" x2="${col1 + 12}" y2="${n(yy - 0.8)}" stroke="${T.dim}" stroke-width="0.2" marker-start="url(#im-arrow)" marker-end="url(#im-arrow)"/>`);
  out.push(text(col1 + 14, yy, 'Dimension (mm)', 2.2, T.ink));
  yy = row(6);
  out.push(`<line x1="${col1}" y1="${n(yy - 0.8)}" x2="${col1 + 12}" y2="${n(yy - 0.8)}" stroke="${T.ink}" stroke-width="0.45"/>`);
  out.push(text(col1 + 14, yy, 'PHYSICAL: rigid parts, pins, sliders, welds', 2.2, T.ink));
  yy = row(7);
  out.push(`<line x1="${col1}" y1="${n(yy - 0.8)}" x2="${col1 + 12}" y2="${n(yy - 0.8)}" stroke="${T.ideal}" stroke-width="0.45" stroke-dasharray="1.5 1"/>`);
  out.push(text(col1 + 14, yy, 'IDEALISED: gear mesh, springs, links, motors, sensors', 2.2, T.ideal));
  // symbols column
  const sym = (i: number, svg: string, label: string, color = T.ink) => { out.push(svg.replace(/\$Y/g, n(row(i) - 0.8))); out.push(text(col2 + 9, row(i), label, 2.2, color)); };
  const sx = col2 + 4;
  sym(0, `<circle cx="${sx}" cy="$Y" r="1.5" fill="${T.bg}" stroke="${T.ink}" stroke-width="0.35"/><circle cx="${sx}" cy="$Y" r="0.45" fill="${T.ink}"/>`, 'Revolute pin');
  sym(1, `<rect x="${sx - 2.6}" y="$Y" width="5.2" height="2.6" transform="translate(0 -1.3)" fill="${T.bg}" stroke="${T.ink}" stroke-width="0.35"/>`, 'Prismatic slider (axis + limits)');
  sym(2, `<path d="M${sx - 1.6},$Y l3.2,0 l-1.6,-2.8 z" transform="translate(0 1.2)" fill="${T.ink}"/>`, 'Weld');
  sym(3, `<polyline points="${sx - 4},$Y ${sx - 3},$Y" stroke="${T.ideal}" stroke-width="0.3"/><path d="M${sx - 3},$Y l1,-1.2 l1,2.4 l1,-2.4 l1,2.4 l1,-2.4 l1,1.2" transform="translate(0 0)" fill="none" stroke="${T.ideal}" stroke-width="0.3"/>`, 'Spring-damper (massless)', T.ideal);
  sym(4, `<line x1="${sx - 4}" y1="$Y" x2="${sx + 4}" y2="$Y" stroke="${T.ideal}" stroke-width="0.3" stroke-dasharray="0.6 0.6"/>`, 'Rope / massless link', T.ideal);
  sym(5, `<circle cx="${sx}" cy="$Y" r="2" fill="${T.bg}" stroke="${T.ideal}" stroke-width="0.35"/><text x="${sx}" y="$Y" dy="0.9" font-size="2.4" text-anchor="middle" fill="${T.ideal}">M</text>`, 'Motor (ideal torque/force source)', T.ideal);
  sym(6, `<path d="M${sx},$Y m0,-1.6 l1.6,1.6 l-1.6,1.6 l-1.6,-1.6 z" fill="${T.bg}" stroke="${T.ideal}" stroke-width="0.3"/>`, 'Sensor C/D/A/T/V (noise-free)', T.ideal);
  sym(7, `<circle cx="${sx}" cy="$Y" r="2.2" fill="none" stroke="${T.accent}" stroke-width="0.3" stroke-dasharray="2 0.6 0.4 0.6"/>`, 'Gear pitch circle (teeth not modelled)', T.accent);
  out.push(`</g>`);
  return out;
}

function wrap(s: string, max: number): string[] {
  const words = s.split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > max) { if (cur) lines.push(cur); cur = w; } else cur = (cur + ' ' + w).trim();
  }
  if (cur) lines.push(cur);
  return lines;
}

function titleBlock(g: Genome, title: string, x: number, y: number, w: number, h: number, sheetScale: number, T: Theme, date?: string): string[] {
  const motors = g.joints.filter((j) => (j.kind === 'revolute' || j.kind === 'prismatic') && j.motor).length;
  const d = typeof date === 'string' && date ? clip(date, 32) : new Date().toISOString().slice(0, 10);
  const scaleTxt = sheetScale >= 1 ? `1:${fmt(sig3(sheetScale), 2)}` : `${fmt(sig3(1 / sheetScale), 2)}:1`;
  const out = [`<g id="title-block">`, `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${h}" fill="${T.titleFill}" stroke="${T.ink}" stroke-width="0.5"/>`];
  const rows: [string, string][] = [
    ['TITLE', title],
    ['GENOME ID', clip(String(g.id), 48)],
    ['MASS', `${fmt(genomeMass(g), 3)} kg (planar areal-density model)`],
    ['COMPONENTS', `${g.parts.length} parts · ${g.joints.length} joints · ${motors} motors · ${g.gears.length} gears · ${g.sensors.length} sensors`],
    ['LINEAGE', clip(`gen ${g.lineage?.generation ?? '?'} · ${g.lineage?.operator ?? ''}`, 48)],
    ['SCALE / UNITS', `${scaleTxt} on paper · dimensions in mm`],
    ['DATE', d],
  ];
  const rh = Math.min(5.4, (h - 14) / rows.length);
  rows.forEach(([k, v], i) => {
    const yy = y + 2 + (i + 1) * rh;
    out.push(`<line x1="${n(x)}" y1="${n(yy + 1.4)}" x2="${n(x + w)}" y2="${n(yy + 1.4)}" stroke="${T.faint}" stroke-width="0.15"/>`);
    out.push(text(x + 2, yy, k, 1.9, T.faint));
    out.push(text(x + 30, yy, v, i === 0 ? 2.8 : 2.2, T.ink, 'start', i === 0 ? 'font-weight="bold" class="title"' : ''));
  });
  const noteY = y + 2 + (rows.length + 1) * rh + 1;
  wrap('NOTE: ' + DISCLAIMER_SHORT, 92).slice(0, 3).forEach((line, i) => out.push(text(x + 2, noteY + i * 2.6, line, 1.9, T.centre, 'start', 'class="disclaimer"')));
  out.push(`</g>`);
  return out;
}

function sig3(v: number): number {
  if (!(v > 0) || !Number.isFinite(v)) return 1;
  const p = 10 ** (Math.floor(Math.log10(v)) - 2);
  return Math.round(v / p) * p;
}
