import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { Individual, Replay } from '@/core';
import { Icon } from '../components/Icon';
import { Segmented } from '../components/controls';
import { fmtFit, isDisqualified, shortId, speciesColor } from '../format';
import { useRenderers, useServices } from '../services/context';
import type { LabServices } from '../services/LabServices';
import { useLab } from '../state/labStore';
import { prefersReducedMotion, useUi } from '../state/uiStore';
import { LruCache, replayFrame } from '../viewport/replay';
import type { MiniPreviewRenderer } from '../viewport/types';

// ── shared preview loader: LRU cache + bounded concurrency ──
const cache = new LruCache<Replay>(400);
const inflight = new Map<string, Promise<Replay>>();
const queue: (() => void)[] = [];
let active = 0;
const MAX_CONCURRENT = 4;
function runQueued<T>(fn: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const go = () => { active++; fn().then(resolve, reject).finally(() => { active--; queue.shift()?.(); }); };
    if (active < MAX_CONCURRENT) go(); else queue.push(go);
  });
}
function loadPreview(services: LabServices, ind: Individual, challengeId: string): Promise<Replay> {
  const key = `${challengeId}:${ind.genome.id}`;
  const hit = cache.get(key);
  if (hit) return Promise.resolve(hit);
  let p = inflight.get(key);
  if (!p) {
    p = runQueued(() => services.previewReplay(ind.genome, challengeId)).then((r) => { cache.set(key, r); inflight.delete(key); return r; }, (e) => { inflight.delete(key); throw e; });
    inflight.set(key, p);
  }
  return p;
}

// ── shared animation ticker: one rAF loop for all visible tiles (~8 fps) ──
type Tile = { draw(phase: number): void };
const tiles = new Set<Tile>();
let tickerRaf = 0, tickerLast = 0, phase = 0;
function tickerLoop(now: number) {
  if (now - tickerLast > 125) { tickerLast = now; phase += 1; tiles.forEach((t) => t.draw(phase)); }
  tickerRaf = tiles.size ? requestAnimationFrame(tickerLoop) : 0;
}
function addTile(t: Tile) { tiles.add(t); if (!tickerRaf) tickerRaf = requestAnimationFrame(tickerLoop); return () => { tiles.delete(t); }; }

export function PopulationGrid({ compact }: { compact?: boolean }) {
  const report = useLab((s) => s.report);
  const individuals = useLab((s) => s.individuals);
  const pinned = useLab((s) => s.pinned);
  const featuredId = useLab((s) => s.featuredId);
  const followBest = useLab((s) => s.followBest);
  const setFollowBest = useLab((s) => s.setFollowBest);
  const [filter, setFilter] = useState<'all' | 'valid' | 'pinned'>('all');
  const [limit, setLimit] = useState(compact ? 36 : 72);

  const list = useMemo(() => {
    const pop = report?.population ?? [];
    const pinnedInds = pinned.map((id) => individuals.get(id)).filter((x): x is Individual => !!x);
    if (filter === 'pinned') return pinnedInds;
    const rest = pop.filter((i) => !pinned.includes(i.genome.id) && (filter === 'all' || (i.result.valid && !isDisqualified(i.result.fitness))));
    return [...pinnedInds, ...rest];
  }, [report, individuals, pinned, filter]);

  const best = report?.population[0]?.result.fitness ?? 1;
  const worstValid = useMemo(() => {
    const v = (report?.population ?? []).map((i) => i.result.fitness).filter((f) => !isDisqualified(f));
    return v.length ? Math.min(...v) : 0;
  }, [report]);

  if (!report) {
    return <div className="panel__body"><p className="muted">The population appears here once the first generation is evaluated. Each tile is one candidate machine.</p></div>;
  }
  return (
    <>
      <div className="pop-toolbar">
        <Segmented label="Filter population" value={filter} onChange={setFilter} options={[
          { value: 'all', label: `All ${report.population.length}` }, { value: 'valid', label: 'Valid' }, { value: 'pinned', label: `Pinned ${pinned.length}` },
        ]} />
        <button type="button" className="btn btn--sm" aria-pressed={followBest} onClick={() => setFollowBest(!followBest)} title="Feature the best candidate automatically">Follow best</button>
      </div>
      <ul className="pop" role="list" aria-label="Population candidates" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {list.slice(0, limit).map((ind, i) => (
          <li key={ind.genome.id}>
            <PopTile ind={ind} rank={report.population.indexOf(ind)} featured={ind.genome.id === featuredId} pinned={pinned.includes(ind.genome.id)}
              norm={(ind.result.fitness - worstValid) / Math.max(1e-9, best - worstValid)} index={i} />
          </li>
        ))}
      </ul>
      {list.length > limit && (
        <div style={{ padding: 10 }}><button type="button" className="btn btn--sm" onClick={() => setLimit((l) => l + 72)}>Show {Math.min(72, list.length - limit)} more of {list.length - limit}</button></div>
      )}
    </>
  );
}

const PopTile = memo(function PopTile({ ind, rank, featured, pinned, norm }: { ind: Individual; rank: number; featured: boolean; pinned: boolean; norm: number; index: number }) {
  const services = useServices();
  const { mini } = useRenderers();
  const challengeId = useLab((s) => s.challengeId);
  const slot = useLab((s) => (ind.species !== undefined ? s.speciesSlots.get(ind.species) : undefined));
  const feature = useLab((s) => s.feature);
  const togglePin = useLab((s) => s.togglePin);
  const settings = useUi((s) => s.settings);
  const animate = settings.animatePreviews && !prefersReducedMotion(settings);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const color = speciesColor(slot);
  const invalid = !ind.result.valid || isDisqualified(ind.result.fitness);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !services || !challengeId) return;
    let replay: Replay | null = null, visible = false, off: (() => void) | null = null, cancelled = false;
    const draw = (ph: number) => {
      if (!replay || !visible) return;
      const idx = animate ? ph % replay.frameCount : Math.floor(replay.frameCount * 0.6);
      drawMini(mini, canvas, replay, idx, color);
    };
    drawPlaceholder(canvas);
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      if (visible && !replay) {
        loadPreview(services, ind, challengeId).then((r) => { if (cancelled) return; replay = r; draw(0); if (animate) off = addTile({ draw }); }).catch(() => undefined);
      } else if (visible) draw(0);
    }, { rootMargin: '100px' });
    io.observe(canvas);
    return () => { cancelled = true; io.disconnect(); off?.(); };
  }, [services, challengeId, ind, mini, animate, color]);

  const name = ind.genome.name ?? `Candidate ${shortId(ind.genome.id)}`;
  return (
    <div className="pop__tile" data-invalid={invalid}>
      <button type="button" className="pop__main" aria-pressed={featured} onClick={() => feature(ind.genome.id)}
        aria-label={`${name}, rank ${rank + 1}, fitness ${fmtFit(ind.result.fitness)}${ind.result.score.success ? ', solved' : ''}${invalid ? ', invalid' : ''}${ind.species !== undefined ? `, species ${ind.species}` : ''}. Show in viewport.`}>
        <canvas ref={canvasRef} aria-hidden="true" />
        <span className="pop__meta">
          <span className="dot" style={{ background: color }} aria-hidden="true" />
          <span className="pop__fit">{fmtFit(ind.result.fitness)}</span>
          {ind.result.score.success && <span style={{ color: 'var(--green)', display: 'inline-flex', width: 12 }} aria-hidden="true"><Icon name="check" /></span>}
          {invalid && <span className="faint" style={{ marginLeft: 'auto' }}>{ind.result.integrity[0] ?? (ind.result.score.disqualified ? 'DQ' : 'invalid')}</span>}
        </span>
        {rank >= 0 && <span className="pop__rank" aria-hidden="true">#{rank + 1}</span>}
        {!invalid && <span className="pop__bar" style={{ width: `${Math.max(2, Math.min(100, norm * 100))}%` }} aria-hidden="true" />}
      </button>
      <button type="button" className="pop__pin" aria-pressed={pinned} aria-label={pinned ? `Unpin ${name}` : `Pin ${name}`} onClick={() => togglePin(ind.genome.id)}>
        <Icon name="pin" />
      </button>
    </div>
  );
});

/** Blank drafting cell shown until the preview replay arrives. */
function drawPlaceholder(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.clientWidth || 120, h = canvas.clientHeight || 64;
  canvas.width = w; canvas.height = h;
  ctx.fillStyle = '#14171b'; ctx.fillRect(0, 0, w, h);
  ctx.save();
  ctx.strokeStyle = 'rgba(140,160,180,0.1)'; ctx.setLineDash([2, 3]);
  ctx.beginPath(); ctx.moveTo(0, h * 0.78 + 0.5); ctx.lineTo(w, h * 0.78 + 0.5); ctx.stroke();
  ctx.restore();
}

let warned = false;
function drawMini(mini: MiniPreviewRenderer, canvas: HTMLCanvasElement, replay: Replay, idx: number, accent: string) {
  try { mini.draw(canvas, replay.scene, replayFrame(replay, idx), { accent }); } catch (e) { if (!warned) { warned = true; console.warn('Preview renderer failed', e); } }
}
