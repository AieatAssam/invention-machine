import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as RPE, type WheelEvent } from 'react';
import type { LineageRecord } from '@/core';
import { Icon } from '../components/Icon';
import { fmtFit, shortId } from '../format';

const NW = 104, NH = 36, COLW = 150, ROWH = 50;

interface Node { rec: LineageRecord; col: number; row: number; x: number; y: number }

/** Ancestors of `focusId` (all parents, breadth-first) laid out by generation, newest on the right. */
export function buildAncestry(lineage: Map<string, LineageRecord>, focusId: string, maxDepth = 10, maxNodes = 90) {
  const nodes = new Map<string, Node>();
  const edges: { from: string; to: string; secondary: boolean }[] = [];
  const focus = lineage.get(focusId);
  if (!focus) return { nodes: [] as Node[], edges, width: 0, height: 0 };
  const depth = new Map<string, number>([[focusId, 0]]);
  const queue = [focusId];
  while (queue.length && depth.size < maxNodes) {
    const id = queue.shift()!;
    const rec = lineage.get(id);
    if (!rec) continue;
    const d = depth.get(id)!;
    if (d >= maxDepth) continue;
    rec.parents.forEach((p, i) => {
      if (!lineage.has(p)) return;
      edges.push({ from: p, to: id, secondary: i > 0 });
      if (!depth.has(p)) { depth.set(p, d + 1); queue.push(p); }
    });
  }
  const cols = new Map<number, string[]>();
  for (const [id, d] of depth) (cols.get(d) ?? cols.set(d, []).get(d)!).push(id);
  const maxCol = Math.max(...cols.keys());
  const tallest = Math.max(...[...cols.values()].map((c) => c.length));
  for (const [d, ids] of cols) {
    ids.sort((p, q) => (lineage.get(q)!.fitness - lineage.get(p)!.fitness));
    ids.forEach((id, row) => {
      const col = maxCol - d;
      const offset = (tallest - ids.length) / 2;
      nodes.set(id, { rec: lineage.get(id)!, col, row, x: 20 + col * COLW, y: 20 + (row + offset) * ROWH });
    });
  }
  return { nodes: [...nodes.values()], edges: edges.filter((e) => nodes.has(e.from) && nodes.has(e.to)), width: 40 + (maxCol + 1) * COLW, height: 40 + tallest * ROWH };
}

const shortOp = (op: string) => op.replace(/^mutate:/, '').replace(/^crossover:/, '× ');

export function LineageTree({ lineage, version, focusId, onFeature, canFeature }: {
  lineage: Map<string, LineageRecord>; version: number; focusId: string | null; onFeature: (id: string) => void; canFeature: (id: string) => boolean;
}) {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const tree = useMemo(() => (focusId ? buildAncestry(lineage, focusId) : null), [lineage, version, focusId]);
  const box = useRef<HTMLDivElement>(null);
  const [t, setT] = useState({ x: 0, y: 0, k: 1 });
  const drag = useRef<{ px: number; py: number; x: number; y: number } | null>(null);

  const fit = () => {
    const el = box.current;
    if (!el || !tree || !tree.width) return;
    const r = el.getBoundingClientRect();
    // readable scale; if the tree is wider than the view, anchor the newest (right) end
    const k = Math.min(1.3, Math.max(0.9, Math.min(r.width / tree.width, r.height / tree.height)));
    const x = tree.width * k <= r.width ? (r.width - tree.width * k) / 2 : r.width - tree.width * k - 8;
    setT({ k, x, y: Math.max(8, (r.height - tree.height * k) / 2) });
  };
  useEffect(fit, [tree?.width, tree?.height, focusId]); // eslint-disable-line react-hooks/exhaustive-deps

  const zoom = (f: number, cx?: number, cy?: number) => setT((p) => {
    const r = box.current?.getBoundingClientRect();
    const ox = cx ?? (r ? r.width / 2 : 0), oy = cy ?? (r ? r.height / 2 : 0);
    const k = Math.min(3, Math.max(0.2, p.k * f));
    return { k, x: ox - ((ox - p.x) * k) / p.k, y: oy - ((oy - p.y) * k) / p.k };
  });
  const onWheel = (e: WheelEvent) => { const r = box.current!.getBoundingClientRect(); zoom(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX - r.left, e.clientY - r.top); };
  const onKey = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('.node, button')) return;
    const step = 40;
    const m: Record<string, () => void> = {
      ArrowLeft: () => setT((p) => ({ ...p, x: p.x + step })), ArrowRight: () => setT((p) => ({ ...p, x: p.x - step })),
      ArrowUp: () => setT((p) => ({ ...p, y: p.y + step })), ArrowDown: () => setT((p) => ({ ...p, y: p.y - step })),
      '+': () => zoom(1.2), '=': () => zoom(1.2), '-': () => zoom(1 / 1.2), '0': fit,
    };
    if (m[e.key]) { e.preventDefault(); m[e.key](); }
  };

  if (!focusId) return <p className="muted" style={{ padding: 12 }}>Select a candidate to trace its ancestry.</p>;
  if (!tree || !tree.nodes.length) return <p className="muted" style={{ padding: 12 }}>No lineage recorded for this candidate yet (it may come from the initial random population).</p>;

  const byId = new Map(tree.nodes.map((n) => [n.rec.id, n]));
  return (
    <div ref={box} className="lineage" tabIndex={0} onKeyDown={onKey} onWheel={onWheel}
      aria-label={`Ancestry of ${shortId(focusId)}: ${tree.nodes.length} ancestors over ${Math.max(...tree.nodes.map((n) => n.col)) + 1} generations. Drag or use arrow keys to pan, plus and minus to zoom, 0 to fit.`}
      role="group"
      onPointerDown={(e: RPE) => { if ((e.target as Element).closest('.node, button')) return; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); drag.current = { px: e.clientX, py: e.clientY, x: t.x, y: t.y }; }}
      onPointerMove={(e: RPE) => { const d = drag.current; if (d) setT((p) => ({ ...p, x: d.x + e.clientX - d.px, y: d.y + e.clientY - d.py })); }}
      onPointerUp={() => { drag.current = null; }}>
      <svg aria-hidden="false">
        <g transform={`translate(${t.x},${t.y}) scale(${t.k})`}>
          {tree.edges.map((e, i) => {
            const a = byId.get(e.from)!, b = byId.get(e.to)!;
            const x1 = a.x + NW, y1 = a.y + NH / 2, x2 = b.x, y2 = b.y + NH / 2, mx = (x1 + x2) / 2;
            return <path key={i} className={`edge${e.secondary ? ' edge--x' : ''}`} d={`M${x1},${y1}C${mx},${y1} ${mx},${y2} ${x2},${y2}`} />;
          })}
          {tree.nodes.map((n) => {
            const ok = canFeature(n.rec.id);
            return (
              <g key={n.rec.id} className="node" transform={`translate(${n.x},${n.y})`} data-focus={n.rec.id === focusId} tabIndex={0} role="button"
                aria-label={`${shortId(n.rec.id)}, generation ${n.rec.generation}, fitness ${fmtFit(n.rec.fitness)}, made by ${n.rec.operator}${ok ? '' : ' (no longer in memory)'}`}
                onClick={() => ok && onFeature(n.rec.id)} onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && ok) { e.preventDefault(); onFeature(n.rec.id); } }}
                opacity={ok ? 1 : 0.7}>
                <rect width={NW} height={NH} rx={2} />
                <text x={8} y={15}>{fmtFit(n.rec.fitness)}<tspan fill="var(--ink-3)"> g{n.rec.generation}</tspan></text>
                <text className="op" x={8} y={28}>{shortOp(n.rec.operator).slice(0, 18)}</text>
              </g>
            );
          })}
        </g>
      </svg>
      <div className="lineage__tools">
        <button type="button" className="btn btn--sm btn--icon" aria-label="Zoom in" onClick={() => zoom(1.2)}><Icon name="zoomin" /></button>
        <button type="button" className="btn btn--sm btn--icon" aria-label="Zoom out" onClick={() => zoom(1 / 1.2)}><Icon name="zoomout" /></button>
        <button type="button" className="btn btn--sm btn--icon" aria-label="Fit to view" onClick={fit}><Icon name="fit" /></button>
      </div>
    </div>
  );
}
