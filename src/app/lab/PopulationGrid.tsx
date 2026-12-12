import { memo, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { Individual, Replay } from '@/core';
import { Icon } from '../components/Icon';
import { Segmented } from '../components/controls';
import { fmtFit, isDisqualified, shortId, speciesColor } from '../format';
import { useRenderers, useServices } from '../services/context';
import type { LabServices } from '../services/LabServices';
import { useLab } from '../state/labStore';
import { prefersReducedMotion, useUi } from '../state/uiStore';
import { LruCache, replayFrame } from '../viewport/replay';
import { isPartial, PARTIAL_LABEL } from './candidateStatus';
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
/** ~8 fps; ~4 fps while evolution runs, so decorative previews leave the main thread to the run (M12). */
let tickerMs = 125;
function tickerLoop(now: number) {
  if (now - tickerLast > tickerMs) { tickerLast = now; phase += 1; tiles.forEach((t) => t.draw(phase)); }
  tickerRaf = tiles.size ? requestAnimationFrame(tickerLoop) : 0;
}
function addTile(t: Tile) { tiles.add(t); if (!tickerRaf) tickerRaf = requestAnimationFrame(tickerLoop); return () => { tiles.delete(t); }; }

export function PopulationGrid({ compact }: { compact?: boolean }) {
  const report = useLab((s) => s.report);
  // before the first report: candidates stream in as they finish (best first)
  const early = useLab((s) => s.early);
  const progress = useLab((s) => s.throughput?.generation);
  const population = report?.population ?? early;
  const individuals = useLab((s) => s.individuals);
  const pinned = useLab((s) => s.pinned);
  const featuredId = useLab((s) => s.featuredId);
  const followBest = useLab((s) => s.followBest);
  const setFollowBest = useLab((s) => s.setFollowBest);
  const [filter, setFilter] = useState<'all' | 'valid' | 'pinned'>('all');
  const evolving = useLab((s) => s.status === 'running');
  useEffect(() => { tickerMs = evolving ? 250 : 125; }, [evolving]);
  const [limit, setLimit] = useState(compact ? 36 : 72);

  const list = useMemo(() => {
    const pop = population;
    const pinnedInds = pinned.map((id) => individuals.get(id)).filter((x): x is Individual => !!x);
    if (filter === 'pinned') return pinnedInds;
    const rest = pop.filter((i) => !pinned.includes(i.genome.id) && (filter === 'all' || (i.result.valid && !isDisqualified(i.result.fitness))));
    return [...pinnedInds, ...rest];
  }, [population, individuals, pinned, filter]);

  // One tab stop for the whole grid (roving tabindex): arrow keys move, Enter / Space feature, P pins.
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const shownCount = Math.min(list.length, limit);
  const current = Math.min(active, Math.max(0, shownCount - 1));
  const focusTile = (i: number) => {
    setActive(i);
    listRef.current?.querySelectorAll<HTMLButtonElement>('.pop__main')[i]?.focus();
  };
  const onGridKey = (e: KeyboardEvent<HTMLUListElement>) => {
    const tiles = [...(listRef.current?.querySelectorAll<HTMLButtonElement>('.pop__main') ?? [])];
    const i = tiles.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0 || !tiles.length) return;
    const top = tiles[0].getBoundingClientRect().top;
    const cols = Math.max(1, tiles.filter((t) => Math.abs(t.getBoundingClientRect().top - top) < 2).length);
    let n = -1;
    switch (e.key) {
      case 'ArrowRight': n = Math.min(tiles.length - 1, i + 1); break;
      case 'ArrowLeft': n = Math.max(0, i - 1); break;
      case 'ArrowDown': n = Math.min(tiles.length - 1, i + cols); break;
      case 'ArrowUp': n = Math.max(0, i - cols); break;
      case 'Home': n = 0; break;
      case 'End': n = tiles.length - 1; break;
      case 'p': case 'P': {
        const id = list[i]?.genome.id;
        if (id && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); useLab.getState().togglePin(id); }
        return;
      }
      default: return;
    }
    e.preventDefault();
    focusTile(n);
  };

  const best = population[0]?.result.fitness ?? 1;
  const worstValid = useMemo(() => {
    const v = population.map((i) => i.result.fitness).filter((f) => !isDisqualified(f));
    return v.length ? Math.min(...v) : 0;
  }, [population]);

  if (!report && !early.length) {
    return <div className="panel__body"><p className="muted">The population appears here once the first generation is evaluated. Each tile is one candidate machine.</p></div>;
  }
  return (
    <>
      <div className="pop-toolbar">
        <Segmented label="Filter population" value={filter} onChange={setFilter} options={[
          { value: 'all', label: report ? `All ${population.length}` : `${population.length}${progress?.total ? ` of ${progress.total}` : ''} so far` }, { value: 'valid', label: 'Valid' }, { value: 'pinned', label: `Pinned ${pinned.length}` },
        ]} />
        <button type="button" className="btn btn--sm" aria-pressed={followBest} onClick={() => setFollowBest(!followBest)} title="Feature the best candidate automatically">Follow best</button>
      </div>
      {!report && <p className="pop-early faint" role="status">Generation 0: candidates appear as they finish; ranks are final when the generation completes.</p>}
      <p id="pop-keys" className="sr-only">Arrow keys move between candidates. Enter shows one in the viewport. P pins or unpins it.</p>
      <ul ref={listRef} className="pop" role="list" aria-label="Population candidates" aria-describedby="pop-keys" onKeyDown={onGridKey}>
        {list.slice(0, limit).map((ind, i) => (
          <li key={ind.genome.id}>
            <PopTile ind={ind} rank={population.indexOf(ind)} featured={ind.genome.id === featuredId} pinned={pinned.includes(ind.genome.id)}
              norm={(ind.result.fitness - worstValid) / Math.max(1e-9, best - worstValid)} index={i} tabbable={i === current} onFocusTile={setActive} />
          </li>
        ))}
      </ul>
      {list.length > limit && (
        <div style={{ padding: 10 }}><button type="button" className="btn btn--sm" onClick={() => setLimit((l) => l + 72)}>Show {Math.min(72, list.length - limit)} more of {list.length - limit}</button></div>
      )}
    </>
  );
}

const PopTile = memo(function PopTile({ ind, rank, featured, pinned, norm, index, tabbable, onFocusTile }: {
  ind: Individual; rank: number; featured: boolean; pinned: boolean; norm: number; index: number; tabbable: boolean; onFocusTile: (i: number) => void;
}) {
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
  // The engine hands out a fresh Individual object every generation even for surviving
  // elites; key the preview on the genome id so a survivor's canvas is not torn down,
  // re-placeholdered and re-observed each generation (review M12).
  const indRef = useRef(ind);
  indRef.current = ind;
  const genomeId = ind.genome.id;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !services || !challengeId) return;
    let replay: Replay | null = null, visible = false, off: (() => void) | null = null, cancelled = false;
    const draw = (ph: number) => {
      if (!replay || !visible) return;
      const idx = animate ? ph % replay.frameCount : Math.floor(replay.frameCount * 0.6);
      drawMini(mini, canvas, replay, idx, color);
    };
    if (canvas.dataset.drawn !== genomeId) drawPlaceholder(canvas);
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      if (visible && !replay) {
        loadPreview(services, indRef.current, challengeId).then((r) => { if (cancelled) return; replay = r; canvas.dataset.drawn = genomeId; draw(0); if (animate) off = addTile({ draw }); }).catch(() => undefined);
      } else if (visible) draw(0);
    }, { rootMargin: '100px' });
    io.observe(canvas);
    return () => { cancelled = true; io.disconnect(); off?.(); };
  }, [services, challengeId, genomeId, mini, animate, color]);

  const name = ind.genome.name ?? `Candidate ${shortId(ind.genome.id)}`;
  const partial = isPartial(ind.result);
  return (
    <div className="pop__tile" data-invalid={invalid}>
      <button type="button" className="pop__main" aria-pressed={featured} onClick={() => feature(ind.genome.id)} tabIndex={tabbable ? 0 : -1} onFocus={() => onFocusTile(index)}
        aria-label={`${name}, rank ${rank + 1}, fitness ${fmtFit(ind.result.fitness)}${partial ? `, ${PARTIAL_LABEL.toLowerCase()}` : ind.result.score.success ? ', solved' : ''}${invalid ? ', invalid' : ''}${ind.species !== undefined ? `, species ${ind.species}` : ''}. Show in viewport.`}>
        <canvas ref={canvasRef} aria-hidden="true" />
        <span className="pop__meta">
          <span className="dot" style={{ background: color }} aria-hidden="true" />
          <span className="pop__fit">{fmtFit(ind.result.fitness)}</span>
          {partial && <span className="faint" style={{ display: 'inline-flex', width: 12 }} title={PARTIAL_LABEL} aria-hidden="true"><Icon name="info" /></span>}
          {!partial && ind.result.score.success && <span style={{ color: 'var(--green)', display: 'inline-flex', width: 12 }} aria-hidden="true"><Icon name="check" /></span>}
          {invalid && <span className="faint" style={{ marginLeft: 'auto' }}>{ind.result.integrity[0] ?? (ind.result.score.disqualified ? 'DQ' : 'invalid')}</span>}
        </span>
        {rank >= 0 && <span className="pop__rank" aria-hidden="true">#{rank + 1}</span>}
        {!invalid && <span className="pop__bar" style={{ width: `${Math.max(2, Math.min(100, norm * 100))}%` }} aria-hidden="true" />}
      </button>
      <button type="button" className="pop__pin" aria-pressed={pinned} aria-label={pinned ? `Unpin ${name}` : `Pin ${name}`} onClick={() => togglePin(ind.genome.id)} tabIndex={-1} title="Pin (P)">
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
  try { mini.draw(canvas, replay.scene, replayFrame(replay, idx, { velocities: false }), { accent }); } catch (e) { if (!warned) { warned = true; console.warn('Preview renderer failed', e); } }
}
