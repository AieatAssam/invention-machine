/**
 * Invention Workshop (route #/workshop): hand-build or edit a machine for a
 * challenge, validate it live against the build rules, test-run it in the
 * real engine, and hand it to evolution (seed / continue), the Gallery, the
 * challenge editor (as a reference) or files.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { ChallengeSpec, EvalResult, Frame, Genome, SceneDescription } from '@/core';
import { genomeBounds, genomeOps, hasErrors, mountBuildPos, parseGenome } from '@/genome';
import { DISCLAIMER_SHORT, downloadFile, exportGenomeJson, genomeToGlb, genomeToStl, genomeToStlZip, genomeToSvg, importGenomeJson, MIME } from '@/export';
import { renderThumbnail, sceneFromGenome } from '@/viz';
import type { EditorHostProps } from '@/app/screens/ExternalModule';
import { fitView, MAX_SCALE, MIN_SCALE, type Size, type View } from '../shared/CadCanvas';
import { clamp, toWorld } from '../shared/geom';
import { FileButton, Icon, Tabs } from '../shared/ui';
import { ScoreView, Transport, useLiveSession } from '../shared/sim';
import { db, ensureChallenge, findChallenge, goto, loadLibrary, sendToLab } from '../shared/services';
import { consumeWorkshopHandoff, useEditorHandoff } from '../shared/handoff';
import { readFileText } from '../challenge/io';
import { WorkshopCanvas } from './WorkshopCanvas';
import { Palette, ValidationPanel, WsInspector } from './panels';
import { assemblyOf, moveParts, rotateParts } from './ops';
import { useWorkshop } from './store';

const DRAFT_KEY = 'im.workshop.draft.v1';
type TabId = 'add' | 'inspect' | 'check' | 'test' | 'file';
const TABS: { id: TabId; label: string }[] = [
  { id: 'add', label: 'Add' }, { id: 'inspect', label: 'Inspect' }, { id: 'check', label: 'Check' }, { id: 'test', label: 'Test & evolve' }, { id: 'file', label: 'Files' },
];
const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);

function readDraft(): { genome: Genome; challengeId: string | null } | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw || raw.length > 2_000_000) return null;
    const o = JSON.parse(raw) as { genome?: unknown; challengeId?: unknown };
    const r = parseGenome(o.genome); // untrusted
    if (!r.genome) return null;
    return { genome: r.genome, challengeId: typeof o.challengeId === 'string' ? o.challengeId : null };
  } catch { return null; }
}

export function Workshop({ services, route }: EditorHostProps) {
  const g = useWorkshop((s) => s.history.present);
  const spec = useWorkshop((s) => s.spec);
  const origin = useWorkshop((s) => s.origin);
  const selection = useWorkshop((s) => s.selection);
  const canUndo = useWorkshop((s) => s.history.past.length > 0);
  const canRedo = useWorkshop((s) => s.history.future.length > 0);
  const snapOn = useWorkshop((s) => s.snapOn);
  const moveAssembly = useWorkshop((s) => s.moveAssembly);
  const [library, setLibrary] = useState<{ builtIn: ChallengeSpec[]; custom: ChallengeSpec[] } | null>(null);
  const [tab, setTab] = useState<TabId>(() => (typeof window !== 'undefined' && window.innerWidth <= 760 ? 'add' : 'inspect'));
  const [sheet, setSheet] = useState<'peek' | 'open'>('peek');
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  const toast = useCallback((m: string) => { setToastMsg(m); window.clearTimeout(toastTimer.current); toastTimer.current = window.setTimeout(() => setToastMsg(null), 4500); }, []);
  const [view, setView] = useState<View>({ cx: 0, cy: 0, scale: 60 });
  const size = useRef<Size | null>(null);
  const [sim, setSim] = useState<{ scene: SceneDescription; frame: Frame | null } | null>(null);

  useEffect(() => { void loadLibrary(services).then(setLibrary); }, [services]);
  // phone: picking a part / joint / module tool collapses the sheet so the canvas is reachable
  const toolKind = useWorkshop((s) => s.tool.t);
  useEffect(() => { if (toolKind !== 'select' && toolKind !== 'pan') setSheet('peek'); }, [toolKind]);

  const setChallengeById = useCallback(async (id: string | null) => {
    if (!id) { useWorkshop.getState().setChallenge(null); return; }
    const s = await findChallenge(services, id);
    if (s) useWorkshop.getState().setChallenge(s); else toast(`Challenge “${id}” not found.`);
  }, [services, toast]);

  // ── entry: hand-off (Lab / Gallery / editor) > ?invention= > ?challenge= > draft ──
  const qs = route.query.toString();
  const entered = useRef<string | null>(null);
  useEffect(() => {
    if (entered.current === qs) return;
    entered.current = qs;
    const q = new URLSearchParams(qs);
    const h = consumeWorkshopHandoff();
    void (async () => {
      if (h) {
        useWorkshop.getState().load(h.genome, { kind: h.origin === 'editor' ? 'reference' : h.origin, inventionId: h.inventionId, label: h.label, experiment: h.experiment });
        await setChallengeById(h.challengeId);
        toast(`Loaded ${h.genome.name ?? h.genome.id} from the ${h.origin}.`);
        return;
      }
      const inv = q.get('invention');
      if (inv) {
        try {
          const rec = await (await db()).inventions.get(inv);
          if (rec) { useWorkshop.getState().load(rec.genome, { kind: 'gallery', inventionId: rec.id, label: rec.name }); await setChallengeById(rec.challengeId); return; }
          toast('Invention not found in the gallery.');
        } catch { /* no storage */ }
      }
      const ch = q.get('challenge');
      if (ch) { await setChallengeById(ch); if (useWorkshop.getState().history.present.parts.length === 0) { const d = readDraft(); if (d && d.challengeId === ch) useWorkshop.getState().load(d.genome, { kind: 'restored' }); } return; }
      if (!useWorkshop.getState().spec) {
        const d = readDraft();
        if (d) { useWorkshop.getState().load(d.genome, { kind: 'restored' }); await setChallengeById(d.challengeId ?? 'sprint'); }
        else await setChallengeById(ALL_DEFAULT);
      }
    })();
  }, [qs, setChallengeById, toast]);

  // autosave
  useEffect(() => {
    const t = window.setTimeout(() => { try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ genome: g, challengeId: spec?.id ?? null })); } catch { /* quota */ } }, 800);
    return () => window.clearTimeout(t);
  }, [g, spec]);

  const fit = useCallback(() => {
    if (!size.current) return;
    const s = useWorkshop.getState();
    const sp = s.spec?.build.spawn ?? { x: 0, y: 0, angle: 0 };
    const env = s.spec?.build.envelope;
    const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    const grow = (x: number, y: number) => { b.minX = Math.min(b.minX, x); b.minY = Math.min(b.minY, y); b.maxX = Math.max(b.maxX, x); b.maxY = Math.max(b.maxY, y); };
    if (env) { grow(env.min.x, env.min.y); grow(env.max.x, env.max.y); }
    if (s.history.present.parts.length) { const gb = genomeBounds(s.history.present, sp); grow(gb.min.x, gb.min.y); grow(gb.max.x, gb.max.y); }
    if (!Number.isFinite(b.minX)) { const o = toWorld(sp, { x: 0, y: 0 }); grow(o.x - 2, o.y - 1); grow(o.x + 2, o.y + 2); }
    const pad = 0.5;
    setView(fitView({ minX: b.minX - pad, minY: b.minY - pad, maxX: b.maxX + pad, maxY: b.maxY + pad }, size.current, 30));
  }, []);
  const fittedFor = useRef<string | null>(null);
  const onSize = useCallback((s: Size) => { size.current = s; const k = useWorkshop.getState().spec?.id ?? ''; if (fittedFor.current !== k) { fittedFor.current = k; fit(); } }, [fit]);
  useEffect(() => { if (size.current && fittedFor.current !== (spec?.id ?? '')) { fittedFor.current = spec?.id ?? ''; fit(); } }, [spec, fit]);

  // selection → inspector
  const selKey = selection.map((s) => `${s.kind}:${s.id}`).join(',');
  useEffect(() => { if (selKey && (tab === 'add' || tab === 'file' || tab === 'check')) setTab('inspect'); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [selKey]);

  // global undo/redo
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || isTyping(e.target)) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); useWorkshop.getState().undo(); }
      else if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); useWorkshop.getState().redo(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const onCanvasKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (isTyping(e.target)) return;
    const s = useWorkshop.getState();
    const parts = s.selection.filter((x) => x.kind === 'part').map((x) => x.id);
    const ids = () => (s.moveAssembly ? [...assemblyOf(s.history.present, parts)] : parts);
    const mod = e.ctrlKey || e.metaKey;
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
    if (arrows[e.key]) {
      e.preventDefault();
      const [dx, dy] = arrows[e.key];
      if (parts.length) { const st = (e.shiftKey ? 10 : 1) * (s.snapOn ? s.snapStep : 0.01); s.commit((g0) => moveParts(g0, ids(), { x: dx * st, y: dy * st }), `nudge:${parts.join(',')}`); }
      else setView((v) => ({ ...v, cx: v.cx + (dx * 40) / v.scale, cy: v.cy + (dy * 40) / v.scale }));
      return;
    }
    if (e.key === 'Escape') { if (s.pending) s.setPending(null); else if (s.tool.t !== 'select') s.setTool({ t: 'select' }); else s.select([]); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); s.deleteSelection(); return; }
    if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); s.duplicateSelection(); return; }
    if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); s.select(s.history.present.parts.map((p) => ({ kind: 'part' as const, id: p.id }))); return; }
    if (mod) return;
    if (e.key === 'r' || e.key === 'R') {
      if (!parts.length) return;
      const p = s.history.present.parts.find((x) => x.id === parts[0])!;
      s.commit((g0) => rotateParts(g0, ids(), { x: p.x, y: p.y }, (e.shiftKey ? -1 : 1) * Math.PI / 12), `rot:${parts.join(',')}`);
      return;
    }
    if (e.key === 'm') { s.mirrorSelection(); return; }
    if (e.key === '[' || e.key === ']') {
      const list = s.history.present.parts;
      if (!list.length) return;
      const i = parts.length ? list.findIndex((p) => p.id === parts[0]) : -1;
      const n = list[(i + (e.key === ']' ? 1 : -1) + list.length) % list.length];
      s.select([{ kind: 'part', id: n.id }]);
      return;
    }
    if (e.key === 'v') s.setTool({ t: 'select' });
    else if (e.key === 'h') s.setTool({ t: 'pan' });
    else if (e.key === 'j') s.setTool({ t: 'joint', kind: s.ctx?.build.allowedJoints[0] ?? 'revolute' });
    else if (e.key === '0') fit();
    else if (e.key === '+' || e.key === '=') setView((v) => ({ ...v, scale: clamp(v.scale * 1.4, MIN_SCALE, MAX_SCALE) }));
    else if (e.key === '-') setView((v) => ({ ...v, scale: clamp(v.scale / 1.4, MIN_SCALE, MAX_SCALE) }));
  };

  const issues = useMemo(() => (spec ? genomeOps.validate(g, useWorkshop.getState().ctx!) : []), [g, spec]);
  const errors = issues.filter((i) => i.severity === 'error').length;
  const all = library ? [...library.custom, ...library.builtIn] : [];

  return (
    <div className="ed ws" data-sheet={sheet}>
      <header className="ed__bar">
        <div className="ed__title">
          <strong>{g.name || 'Untitled invention'}</strong>
          {origin.kind !== 'new' && <span className="badge hide-sm">{origin.kind === 'reference' ? 'reference for editor' : `from ${origin.kind}`}</span>}
        </div>
        <label className="ws__challenge">
          <span className="sr-only">Challenge</span>
          <select className="select select--sm" value={spec?.id ?? ''} onChange={(e) => void setChallengeById(e.target.value || null)} aria-label="Challenge">
            {!spec && <option value="">— choose a challenge —</option>}
            {spec && !all.some((c) => c.id === spec.id) && <option value={spec.id}>{spec.title}</option>}
            {library && library.custom.length > 0 && <optgroup label="My challenges">{library.custom.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}</optgroup>}
            {library && <optgroup label="Library">{library.builtIn.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}</optgroup>}
          </select>
        </label>
        <button type="button" className={`badge ${errors ? 'badge--bad' : 'badge--good'} ed__valid`} onClick={() => { setTab('check'); setSheet('open'); }}>{spec ? (errors ? `${errors} error${errors > 1 ? 's' : ''}` : 'valid') : 'no challenge'}</button>
        <span className="ed__spacer" />
        <button type="button" className="btn btn--sm btn--icon" aria-label="Undo (Ctrl+Z)" title="Undo (Ctrl+Z)" disabled={!canUndo} onClick={() => useWorkshop.getState().undo()}>↶</button>
        <button type="button" className="btn btn--sm btn--icon" aria-label="Redo (Ctrl+Shift+Z)" title="Redo (Ctrl+Shift+Z)" disabled={!canRedo} onClick={() => useWorkshop.getState().redo()}>↷</button>
        <label className="echeck hide-sm" title="Snap to grid (hold Shift to bypass)"><input type="checkbox" checked={snapOn} onChange={(e) => useWorkshop.getState().setSnap({ snapOn: e.target.checked })} /><span>snap</span></label>
        <label className="echeck hide-sm" title="Dragging a part moves everything jointed to it (hold Alt for one part)"><input type="checkbox" checked={moveAssembly} onChange={(e) => useWorkshop.getState().setSnap({ moveAssembly: e.target.checked })} /><span>move assembly</span></label>
        <button type="button" className="btn btn--sm" aria-label="New design" onClick={() => { useWorkshop.getState().newDesign(); toast('New empty design.'); }}><Icon name="reset" /><span className="hide-sm">New</span></button>
      </header>

      <nav className="ed__tools ws__palette" aria-label="Components">
        <div className="ws__modes" role="group" aria-label="Tools">
          <ToolBtn t={{ t: 'select' }} label="Select / move (V)" glyph="↖" />
          <ToolBtn t={{ t: 'pan' }} label="Pan (H)" glyph="✋" />
        </div>
        <Palette />
      </nav>

      <div className="ed__canvas">
        {!spec && <div className="ed__pickbar" role="status">Choose a challenge above to see its world, mounts and build rules.</div>}
        <WorkshopCanvas view={view} onView={setView} onFit={fit} onSize={onSize} onKeyDown={onCanvasKey} sim={sim} onMessage={toast} />
      </div>

      <aside className="ed__side" aria-label="Workshop panels">
        <button type="button" className="ed__grab" aria-expanded={sheet === 'open'} onClick={() => setSheet(sheet === 'open' ? 'peek' : 'open')}>
          <span aria-hidden="true" className="ed__grabbar" /><span className="sr-only">{sheet === 'open' ? 'Collapse panel' : 'Expand panel'}</span>
        </button>
        <Tabs tabs={TABS} value={tab} onChange={(t) => { setTab(t); setSheet('open'); }} label="Workshop panels" idBase="wst" />
        <div className="ed__panel" role="tabpanel" id={`wst-panel-${tab}`} aria-labelledby={`wst-tab-${tab}`} tabIndex={-1}>
          {tab === 'add' && <div className="ws__addtab"><Palette /></div>}
          {tab === 'inspect' && <WsInspector />}
          {tab === 'check' && <ValidationPanel onRepaired={(ok) => toast(ok ? 'Repaired (Ctrl+Z to undo).' : 'Could not repair this design.')} />}
          {tab === 'file' && <FilePanel toast={toast} />}
          <TestPanel active={tab === 'test'} services={services} setSim={setSim} toast={toast} />
        </div>
      </aside>
      <div className="etoast" role="status" aria-live="polite">{toastMsg}</div>
    </div>
  );
}

const ALL_DEFAULT = 'sprint';

function ToolBtn({ t, label, glyph }: { t: { t: 'select' } | { t: 'pan' }; label: string; glyph: string }) {
  const tool = useWorkshop((s) => s.tool);
  const active = tool.t === t.t;
  return <button type="button" className={`ed__tool${active ? ' is-active' : ''}`} aria-pressed={active} aria-label={label} title={label} onClick={() => useWorkshop.getState().setTool(t)}><span aria-hidden="true">{glyph}</span></button>;
}

function TestPanel({ active, services, setSim, toast }: { active: boolean; services: EditorHostProps['services']; setSim: (s: { scene: SceneDescription; frame: Frame | null } | null) => void; toast: (m: string) => void }) {
  const g = useWorkshop((s) => s.history.present);
  const spec = useWorkshop((s) => s.spec);
  const ctx = useWorkshop((s) => s.ctx);
  const origin = useWorkshop((s) => s.origin);
  const [live, api] = useLiveSession();
  const [result, setResult] = useState<{ r: EvalResult; g: Genome } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | undefined>();
  const invalid = !!ctx && hasErrors(genomeOps.validate(g, ctx));

  useEffect(() => { setSim(live.session ? { scene: live.session.scene, frame: live.frame } : null); }, [live.session, live.frame, setSim]);
  useEffect(() => () => setSim(null), [setSim]);
  useEffect(() => { if (live.session) api.close(); /* edits invalidate a running preview */ /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [g]);

  const prepare = async (): Promise<boolean> => {
    if (!services) { toast('The simulation engine is still loading.'); return false; }
    if (!spec) { toast('Choose a challenge first.'); return false; }
    const r = await ensureChallenge(services, spec);
    if (!r.ok) { toast(r.reason); return false; }
    setNote(r.note);
    return true;
  };
  const evaluate = async (): Promise<EvalResult | null> => {
    if (busy) return null;
    setBusy('eval');
    try {
      if (!(await prepare())) return null;
      const r = await services!.evaluate(g, spec!.id, { seed: 1 });
      setResult({ r, g });
      return r;
    } catch (e) { toast(`Test failed: ${e instanceof Error ? e.message : String(e)}`); return null; } finally { setBusy(null); }
  };
  const watch = async () => { if (await prepare()) await api.open(services!, g, spec!.id); };
  const saveGallery = async () => {
    setBusy('save');
    try {
      const r = result && result.g === g ? result.r : await (async () => { setBusy(null); return evaluate(); })();
      if (!r || !spec) return;
      let thumbnail: string | undefined;
      try {
        const mounts = ctx ? spec.mounts.flatMap((m) => { const b = mountBuildPos(ctx, m); if (!b) return []; const w = toWorld(spec.build.spawn, b); return [{ id: m.id, x: w.x, y: w.y }]; }) : [];
        const sc = sceneFromGenome(g, spec.build.spawn, { mounts, challengeId: spec.id });
        const t = await renderThumbnail(sc.scene, sc.frame, { width: 480, height: 270, mode: '2d', format: 'dataURL' });
        if (typeof t === 'string') thumbnail = t;
      } catch { /* optional */ }
      await (await db()).saveInvention({ genome: g, challengeId: spec.id, result: r, name: g.name || undefined, thumbnail, tags: ['workshop', ...(r.score.success ? ['solved'] : [])] });
      toast('Saved to the gallery.');
    } catch (e) { toast(`Save failed: ${e instanceof Error ? e.message : String(e)}`); } finally { setBusy(null); }
  };
  const evolve = async (forceNew: boolean) => {
    if (!(await prepare())) return;
    if (invalid) { toast('Fix or repair the validation errors first — invalid seeds are discarded by evolution.'); return; }
    setBusy('lab');
    try { const how = await sendToLab(services!, spec!.id, [g], { forceNew }); toast(how === 'injected' ? 'Injected into the running experiment.' : 'Started a new experiment seeded with this invention.'); }
    catch (e) { toast(`Could not start evolution: ${e instanceof Error ? e.message : String(e)}`); } finally { setBusy(null); }
  };
  const status = services?.experiment.status();
  const running = status === 'running' || status === 'paused';

  return (
    <div className="epanel-body" hidden={!active}>
      {!spec && <p className="notice notice--warn"><Icon name="warn" />Choose a challenge first.</p>}
      {invalid && <p className="notice notice--warn"><Icon name="warn" />The design has validation errors; the engine will score it as invalid. See the Check tab (one-click repair).</p>}
      <section className="etest">
        <h3 className="etest__h">Test run</h3>
        <div className="ebar">
          <button type="button" className="btn btn--sm" disabled={!spec || !!busy} onClick={() => void watch()}><Icon name="play" />Watch live</button>
          <button type="button" className="btn btn--sm btn--primary" disabled={!spec || !!busy} onClick={() => void evaluate()}>{busy === 'eval' ? 'Evaluating…' : 'Evaluate score'}</button>
        </div>
        {live.error && <p className="notice notice--bad">{live.error}</p>}
        {live.session && <div className="etest-live"><Transport live={live} api={api} duration={spec?.simulation.duration} /></div>}
        {live.result && <ScoreView result={live.result} spec={spec} note="Live run result" />}
        {result && !live.result && <ScoreView result={result.r} spec={spec} note={result.g === g ? note : 'Result of an earlier version of the design.'} />}
      </section>
      <section className="etest">
        <h3 className="etest__h">Evolution</h3>
        <p className="field__hint">Hand this design to the evolutionary engine: as the seed of a new experiment, or injected into the one already running on this challenge.</p>
        <div className="ebar">
          <button type="button" className="btn btn--sm btn--primary" disabled={!spec || !!busy} onClick={() => void evolve(true)}><Icon name="lab" />Seed new evolution</button>
          <button type="button" className="btn btn--sm" disabled={!spec || !!busy || !running} title={running ? 'Inject into the running experiment' : 'No experiment is running'} onClick={() => void evolve(false)}>Continue evolution (inject)</button>
        </div>
      </section>
      <section className="etest">
        <h3 className="etest__h">Keep</h3>
        <div className="ebar">
          <button type="button" className="btn btn--sm" disabled={!spec || !!busy || g.parts.length === 0} onClick={() => void saveGallery()}><Icon name="save" />{busy === 'save' ? 'Saving…' : 'Save to gallery'}</button>
          {(origin.kind === 'reference' || origin.label === 'reference') && spec && (
            <button type="button" className="btn btn--sm" onClick={() => { useEditorHandoff.getState().setReference({ challengeId: spec.id, genome: g, at: Date.now() }); goto('#/editor'); }}>Use as reference in challenge editor</button>
          )}
        </div>
      </section>
    </div>
  );
}

function FilePanel({ toast }: { toast: (m: string) => void }) {
  const g = useWorkshop((s) => s.history.present);
  const spec = useWorkshop((s) => s.spec);
  const name = (g.name || g.id).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').slice(0, 60) || 'invention';
  const empty = g.parts.length === 0;
  const ctx = useWorkshop((s) => s.ctx);
  const mountMap: Record<string, { x: number; y: number }> = {};
  if (ctx) for (const m of ctx.mounts) { const b = mountBuildPos(ctx, m); if (b) mountMap[m.id] = b; }
  return (
    <div className="epanel-body">
      <section className="etest">
        <h3 className="etest__h">Genome JSON</h3>
        <div className="ebar">
          <button type="button" className="btn btn--sm" onClick={() => downloadFile(`${name}.genome.json`, exportGenomeJson(g), MIME.json)}><Icon name="download" />Export</button>
          <FileButton label="Import…" accept=".json,application/json" onFile={async (f) => {
            const t = await readFileText(f, 4 * 1024 * 1024);
            if (!t.ok) { toast(t.message); return; }
            const r = importGenomeJson(t.text);
            if (!r.ok || !r.genome) { toast(`Not a valid genome: ${r.issues[0]?.message ?? 'unknown error'}`); return; }
            useWorkshop.getState().load(r.genome, { kind: 'import', label: f.name });
            toast(`Imported ${f.name}.`);
          }} />
        </div>
        <p className="field__hint">Imported files are parsed and validated as data only.</p>
      </section>
      <section className="etest">
        <h3 className="etest__h">Drawings & models</h3>
        <p className="notice"><Icon name="warn" />{DISCLAIMER_SHORT}</p>
        <div className="ebar">
          <button type="button" className="btn btn--sm" disabled={empty} onClick={() => downloadFile(`${name}.svg`, genomeToSvg(g, { title: g.name ?? name, mounts: mountMap }), MIME.svg)}>SVG drawing</button>
          <button type="button" className="btn btn--sm" disabled={empty} onClick={() => downloadFile(`${name}.glb`, genomeToGlb(g), MIME.glb)}>GLB model</button>
          <button type="button" className="btn btn--sm" disabled={empty} onClick={() => downloadFile(`${name}.stl`, genomeToStl(g), MIME.stl)}>STL (assembly)</button>
          <button type="button" className="btn btn--sm" disabled={empty} onClick={() => downloadFile(`${name}-parts.zip`, genomeToStlZip(g), MIME.zip)}>STL per part (zip)</button>
        </div>
      </section>
    </div>
  );
}
