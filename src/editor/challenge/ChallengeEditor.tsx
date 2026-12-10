/**
 * Visual Challenge Editor (route #/editor). Hosts the CAD canvas, the tool
 * palette, the entity outline and the tabbed property panels; owns
 * validation, autosave, routing (shared links, ?clone=, ?edit=) and saving.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { ChallengeSpec, Frame, SceneDescription } from '@/core';
import { validateChallenge, type ValidationIssue } from '@/challenge';
import { ALL_CHALLENGES } from '@/challenges';
import type { EditorHostProps } from '@/app';
import { fitView, MAX_SCALE, MIN_SCALE, type Size, type View } from '../shared/CadCanvas';
import { clamp, emptyAabb, growAabb, toWorld } from '../shared/geom';
import { Dialog, Icon, IssueList, Tabs } from '../shared/ui';
import { findChallenge, isBuiltInId, loadLibrary, saveCustomChallenge } from '../shared/services';
import { EditorCanvas } from './EditorCanvas';
import { EdCtx, useEd, useJsonNav, type EdContext } from './context';
import {
  deleteEntity, duplicateEntity, entityAngle, listEntities, moveEntity, sameSel, setEntityAngle, shapePoints, type Sel,
} from './entities';
import { cloneId, decodeShared } from './io';
import { useEditor, type EdTool } from './store';
import { createRunGate, routeIntent } from './routeGate';
import { clearDraft, cloneSpec, newBlank, StartScreen, writeDraft } from './StartScreen';
import { Inspector, Outline } from './panels/Inspector';
import { BriefPanel, BuildPanel, EnvironmentPanel, SimulationPanel } from './panels/Settings';
import { ScoringPanel } from './panels/Scoring';
import { JsonPanel } from './panels/JsonPanel';
import { TestPanel } from './panels/TestPanel';
import { SharePanel } from './panels/SharePanel';

type TabId = 'inspect' | 'brief' | 'world' | 'build' | 'sim' | 'scoring' | 'test' | 'json' | 'share';
const TABS: { id: TabId; label: string }[] = [
  { id: 'inspect', label: 'Inspect' }, { id: 'brief', label: 'Brief' }, { id: 'world', label: 'World' }, { id: 'build', label: 'Build rules' },
  { id: 'sim', label: 'Simulation' }, { id: 'scoring', label: 'Scoring' }, { id: 'test', label: 'Test' }, { id: 'json', label: 'JSON' }, { id: 'share', label: 'Save & share' },
];

interface ToolDef { tool: EdTool; key: string; label: string; glyph: string; group: string }
const TOOLS: ToolDef[] = [
  { tool: { t: 'select' }, key: 'v', label: 'Select / move', glyph: '↖', group: 'edit' },
  { tool: { t: 'pan' }, key: 'h', label: 'Pan', glyph: '✋', group: 'edit' },
  { tool: { t: 'box' }, key: 'b', label: 'Terrain box', glyph: '▭', group: 'terrain' },
  { tool: { t: 'polygon' }, key: 'p', label: 'Terrain polygon', glyph: '⬠', group: 'terrain' },
  { tool: { t: 'polyline' }, key: 'l', label: 'Terrain polyline (ground line)', glyph: '⌇', group: 'terrain' },
  { tool: { t: 'heightfield' }, key: 'f', label: 'Heightfield (then sculpt)', glyph: '≋', group: 'terrain' },
  { tool: { t: 'object', variant: 'crate' }, key: 'o', label: 'Object: crate', glyph: '■', group: 'object' },
  { tool: { t: 'object', variant: 'ball' }, key: '', label: 'Object: ball', glyph: '●', group: 'object' },
  { tool: { t: 'object', variant: 'platform' }, key: '', label: 'Object: moving platform', glyph: '▬', group: 'object' },
  { tool: { t: 'object', variant: 'static-block' }, key: '', label: 'Object: static block', glyph: '▩', group: 'object' },
  { tool: { t: 'region', role: 'target' }, key: 'g', label: 'Region: target', glyph: '◎', group: 'region' },
  { tool: { t: 'region', role: 'forbidden' }, key: '', label: 'Region: forbidden', glyph: '⊘', group: 'region' },
  { tool: { t: 'region', role: 'checkpoint' }, key: '', label: 'Region: checkpoint', glyph: '⚑', group: 'region' },
  { tool: { t: 'mount' }, key: 'm', label: 'Mount point', glyph: '◆', group: 'link' },
  { tool: { t: 'joint' }, key: 'j', label: 'World joint (click an object)', glyph: '⊕', group: 'link' },
];
const toolKey = (t: EdTool) => JSON.stringify(t);

/** Area of interest: build envelope, spawn, objects, regions and mounts (+ margin); terrain is long, so only near that. */
function contentBounds(spec: ChallengeSpec) {
  const b = emptyAabb();
  growAabb(b, spec.build.envelope.min); growAabb(b, spec.build.envelope.max);
  growAabb(b, spec.build.spawn, 1);
  for (const o of spec.objects) for (const sh of o.shapes) for (const p of shapePoints(sh, 8).pts) growAabb(b, toWorld(o.pose, p));
  for (const r of spec.regions) growAabb(b, r.pose, r.shape.type === 'circle' ? r.shape.radius : Math.max(r.shape.width, r.shape.height) / 2);
  for (const m of spec.mounts) if (m.on === 'ground') growAabb(b, m.position);
  const w = b.maxX - b.minX, h = b.maxY - b.minY;
  const mx = Math.max(1.5, w * 0.12), my = Math.max(1, h * 0.12);
  const wb = spec.world.bounds;
  return { minX: Math.max(b.minX - mx, wb.min.x), minY: Math.max(b.minY - my, wb.min.y), maxX: Math.min(b.maxX + mx, wb.max.x), maxY: Math.min(b.maxY + my, wb.max.y) };
}

const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);

export function ChallengeEditor({ services, route }: EditorHostProps) {
  const started = useEditor((s) => s.started);
  const spec = useEditor((s) => s.history.present);
  const origin = useEditor((s) => s.origin);
  const [library, setLibrary] = useState<{ builtIn: ChallengeSpec[]; custom: ChallengeSpec[] } | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  const toast = useCallback((m: string) => {
    setToastMsg(m);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastMsg(null), 4500);
  }, []);
  const refreshLibrary = useCallback(() => { void loadLibrary(services).then(setLibrary); }, [services]);
  useEffect(() => { refreshLibrary(); }, [refreshLibrary]);

  // ── routing: shared link (?c=), ?clone=<id>, ?edit=<id>, ?new (see routeGate.ts for the landing rules) ──
  const [shared, setShared] = useState<{ status: 'ok'; spec: ChallengeSpec; warnings: ValidationIssue[] } | { status: 'invalid'; issues: ValidationIssue[] } | null>(null);
  const qs = route.query.toString();
  // The services handle arrives asynchronously (null until the engine is ready). It is read through a ref
  // so that its arrival does not re-run a one-shot route load, which would overwrite edits made meanwhile.
  const servicesRef = useRef(services);
  servicesRef.current = services;
  const routeGate = useRef(createRunGate());
  useEffect(() => {
    const gate = routeGate.current;
    // leaving the route (or unmounting) drops a load that is still in flight
    const cancel = () => gate.cancel();
    const intent = routeIntent(qs);
    if (intent.kind === 'none') return cancel;
    const clean = () => { try { history.replaceState(null, '', '#/editor'); } catch { /* ignore */ } };
    if (intent.kind === 'shared') { setShared(decodeShared(intent.code)); clean(); return cancel; }
    if (intent.kind === 'new') { useEditor.getState().load(newBlank(new Set(ALL_CHALLENGES.map((x) => x.id))), { kind: 'new' }); clean(); return cancel; }
    const live = gate.begin();
    const id = intent.id;
    void (async () => {
      const found = await findChallenge(servicesRef.current, id);
      if (!live()) return;
      if (!found) { toast(`Challenge “${id}” not found.`); clean(); return; }
      const lib = await loadLibrary(servicesRef.current);
      if (!live()) return;
      const taken = new Set([...lib.builtIn, ...lib.custom].map((x) => x.id));
      const isCustom = lib.custom.some((x) => x.id === id);
      if (intent.mode === 'edit' && isCustom) useEditor.getState().load(found, { kind: 'custom', id, title: found.title }, { saved: true });
      else useEditor.getState().load(cloneSpec(found, taken), { kind: 'library', id, title: found.title });
      clean();
    })();
    return cancel;
  }, [qs, toast]);

  // ── validation (debounced) ──
  const [validation, setValidation] = useState<{ issues: ValidationIssue[]; valid: boolean; checking: boolean }>({ issues: [], valid: true, checking: false });
  useEffect(() => {
    if (!started) return;
    setValidation((v) => ({ ...v, checking: true }));
    const t = window.setTimeout(() => {
      const r = validateChallenge(spec);
      setValidation({ issues: r.issues, valid: r.ok, checking: false });
    }, 250);
    return () => window.clearTimeout(t);
  }, [spec, started]);

  // ── autosave draft (debounced) ──
  useEffect(() => {
    if (!started) return;
    const t = window.setTimeout(() => writeDraft(spec, origin), 800);
    return () => window.clearTimeout(t);
  }, [spec, origin, started]);

  const save = useCallback(async (): Promise<boolean> => {
    const cur = useEditor.getState().history.present;
    try {
      const r = await saveCustomChallenge(services, cur, 'user');
      if (!r.ok) { toast(r.reason); return false; }
      useEditor.getState().markSaved(cur);
      clearDraft();
      toast(`Saved “${cur.title}” to My challenges.`);
      refreshLibrary();
      return true;
    } catch (e) {
      toast(`Save failed: ${e instanceof Error ? e.message : String(e)}`);
      return false;
    }
  }, [toast, refreshLibrary, services]);

  const [tab, setTab] = useState<TabId>('inspect');
  const [sim, setSim] = useState<{ scene: SceneDescription; frame: Frame | null } | null>(null);
  const gotoPath = useCallback((path: string) => { setTab('json'); useJsonNav.getState().go(path); }, []);
  const ctx: EdContext = useMemo(() => ({
    services, issues: validation.issues, valid: validation.valid, checking: validation.checking, toast, library, refreshLibrary, gotoPath, setSim, save,
  }), [services, validation, toast, library, refreshLibrary, gotoPath, save]);

  if (!started) {
    return (
      <EdCtx.Provider value={ctx}>
        <StartScreen library={library} onRefresh={refreshLibrary} toast={toast} />
        {shared && <SharedDialog shared={shared} onClose={() => setShared(null)} />}
        <div className="etoast" role="status" aria-live="polite">{toastMsg}</div>
      </EdCtx.Provider>
    );
  }
  return (
    <EdCtx.Provider value={ctx}>
      <Workspace tab={tab} setTab={setTab} sim={sim} toast={toast} />
      {shared && <SharedDialog shared={shared} onClose={() => setShared(null)} />}
      <div className="etoast" role="status" aria-live="polite">{toastMsg}</div>
    </EdCtx.Provider>
  );
}

function SharedDialog({ shared, onClose }: { shared: { status: 'ok'; spec: ChallengeSpec; warnings: ValidationIssue[] } | { status: 'invalid'; issues: ValidationIssue[] }; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const { services, library, toast } = useEd();
  if (shared.status === 'invalid') {
    return (
      <Dialog title="This shared link does not contain a valid challenge" onClose={onClose} actions={<button type="button" className="btn" onClick={onClose}>Close</button>}>
        <p className="muted">Nothing was loaded. The link may be truncated or modified.</p>
        <IssueList issues={shared.issues} />
      </Dialog>
    );
  }
  const s = shared.spec;
  const clash = isBuiltInId(s.id);
  const open = (andSave: boolean) => async () => {
    setBusy(true);
    let spec = s;
    // never keep a built-in id: the engine would run the original instead of this copy
    if (clash) spec = { ...s, id: cloneId(s.id, new Set([...ALL_CHALLENGES, ...(library?.builtIn ?? []), ...(library?.custom ?? [])].map((c) => c.id))) };
    useEditor.getState().load(spec, { kind: 'shared', id: s.id, title: s.title });
    if (andSave) {
      try {
        const r = await saveCustomChallenge(services, spec, 'import');
        if (r.ok) useEditor.getState().markSaved(spec); else toast(r.reason);
      } catch { /* storage unavailable */ }
    }
    setBusy(false); onClose();
  };
  return (
    <Dialog title="Open a shared challenge?" wide onClose={onClose} actions={<>
      <button type="button" className="btn" onClick={onClose}>Cancel</button>
      <button type="button" className="btn" disabled={busy} onClick={open(false)}>Preview in editor</button>
      <button type="button" className="btn btn--primary" disabled={busy} onClick={open(true)}><Icon name="save" />Save to My challenges & open</button>
    </>}>
      <p className="muted">Someone shared this challenge with you as a link. It was decoded and fully validated; it contains only data. Review it before saving.</p>
      <h3>{s.title}</h3>
      <p>{s.summary}</p>
      <dl className="kv">
        <div><dt>Category</dt><dd>{s.category}</dd></div>
        <div><dt>Difficulty</dt><dd>{s.difficulty}</dd></div>
        <div><dt>Author</dt><dd>{s.author ?? '—'}</dd></div>
        <div><dt>Objects</dt><dd>{s.objects.length}</dd></div>
        <div><dt>Objectives</dt><dd>{s.objectives.length}</dd></div>
        <div><dt>Duration</dt><dd>{s.simulation.duration}<small>s</small></dd></div>
      </dl>
      {clash && <p className="notice notice--warn"><Icon name="warn" />Its id “{s.id}” is a built-in challenge; it will be opened as “{s.id}-shared”.</p>}
      {shared.warnings.length > 0 && <IssueList issues={shared.warnings} />}
    </Dialog>
  );
}

function Workspace({ tab, setTab, sim, toast }: { tab: TabId; setTab: (t: TabId) => void; sim: { scene: SceneDescription; frame: Frame | null } | null; toast: (m: string) => void }) {
  const spec = useEditor((s) => s.history.present);
  const selection = useEditor((s) => s.selection);
  const tool = useEditor((s) => s.tool);
  const pick = useEditor((s) => s.pick);
  const canUndo = useEditor((s) => s.history.past.length > 0);
  const canRedo = useEditor((s) => s.history.future.length > 0);
  const saved = useEditor((s) => s.savedSpec);
  const snapOn = useEditor((s) => s.snapOn);
  const snapStep = useEditor((s) => s.snapStep);
  const origin = useEditor((s) => s.origin);
  const { issues, valid, checking, save, gotoPath } = useEd();
  const [view, setView] = useState<View>({ cx: 0, cy: 0, scale: 40 });
  const size = useRef<Size | null>(null);
  const [sheet, setSheet] = useState<'peek' | 'open'>('peek');
  const [sculptRadius, setSculptRadius] = useState(0.8);
  const fitted = useRef<string | null>(null);
  // phone: choosing a drawing tool or arming a canvas pick collapses the sheet so the canvas is reachable
  const toolKind = useEditor((s) => s.tool.t);
  const picking = useEditor((s) => s.pick !== null);
  useEffect(() => { if ((toolKind !== 'select' && toolKind !== 'pan') || picking) setSheet('peek'); }, [toolKind, picking]);

  const fit = useCallback(() => {
    if (!size.current) return;
    setView(fitView(contentBounds(useEditor.getState().history.present), size.current, 40));
  }, []);
  const onSize = useCallback((s: Size) => {
    size.current = s;
    const key = `${useEditor.getState().history.present.id}`;
    if (fitted.current !== key) { fitted.current = key; fit(); }
  }, [fit]);
  useEffect(() => { if (size.current && fitted.current !== spec.id) { fitted.current = spec.id; fit(); } /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [origin]);

  // selecting something on the canvas shows the inspector
  const lastSel = useRef<Sel | null>(null);
  useEffect(() => {
    if (selection && !sameSel(selection, lastSel.current) && tab !== 'inspect' && tab !== 'sim' && tab !== 'scoring' && tab !== 'test') setTab('inspect');
    lastSel.current = selection;
  }, [selection, tab, setTab]);

  // global shortcuts (undo / redo / save) — not while typing in a field
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const k = e.key.toLowerCase();
      if (k === 's') { e.preventDefault(); void save(); return; }
      if (isTyping(e.target)) return;
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); useEditor.getState().undo(); }
      else if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); useEditor.getState().redo(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [save]);

  const onCanvasKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (isTyping(e.target)) return;
    const st = useEditor.getState();
    const sel = st.selection;
    const s = st.history.present;
    const mod = e.ctrlKey || e.metaKey;
    const step = (e.shiftKey ? 10 : 1) * (st.snapOn ? st.snapStep : 0.01);
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
    if (arrows[e.key]) {
      e.preventDefault();
      if (sel) { const [dx, dy] = arrows[e.key]; st.commit((x) => moveEntity(x, sel, { x: dx * step, y: dy * step }), `nudge:${sel.kind}:${sel.id}`); }
      else { const [dx, dy] = arrows[e.key]; setView((v) => ({ ...v, cx: v.cx + (dx * 40) / v.scale, cy: v.cy + (dy * 40) / v.scale })); }
      return;
    }
    if (e.key === 'Escape') {
      if (st.pick) st.setPick(null);
      else if (st.drawing.length) st.setDrawing([]);
      else if (st.tool.t !== 'select') st.setTool({ t: 'select' });
      else st.select(null);
      return;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace')) {
      e.preventDefault();
      if (st.drawing.length) { st.setDrawing(st.drawing.slice(0, -1)); return; }
      if (sel && sel.kind !== 'spawn' && sel.kind !== 'envelope') { st.commit((x) => deleteEntity(x, sel)); st.select(null); toast(`Deleted ${sel.id}.`); }
      return;
    }
    if (mod && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      if (sel) { const r = duplicateEntity(s, sel); if (r) { st.commit(() => r.spec); st.select(r.sel); } }
      return;
    }
    if (mod) return;
    if (e.key === '[' || e.key === ']') {
      const list = listEntities(s);
      if (!list.length) return;
      const i = sel ? list.findIndex((x) => sameSel(x, sel)) : -1;
      const n = list[(i + (e.key === ']' ? 1 : -1) + list.length) % list.length];
      st.select({ kind: n.kind, id: n.id });
      return;
    }
    if (e.key === 'r' || e.key === 'R') {
      if (sel) { const a = entityAngle(s, sel); if (a !== null) st.commit((x) => setEntityAngle(x, sel, a + (e.shiftKey ? -1 : 1) * Math.PI / 12), `rot:${sel.kind}:${sel.id}`); }
      return;
    }
    if (e.key === '0') { fit(); return; }
    if (e.key === '+' || e.key === '=') { setView((v) => ({ ...v, scale: clamp(v.scale * 1.4, MIN_SCALE, MAX_SCALE) })); return; }
    if (e.key === '-') { setView((v) => ({ ...v, scale: clamp(v.scale / 1.4, MIN_SCALE, MAX_SCALE) })); return; }
    const t = TOOLS.find((x) => x.key && x.key === e.key.toLowerCase());
    if (t) { st.setTool(t.tool); }
  };

  const dirty = saved !== spec;
  const errors = issues.filter((i) => i.severity === 'error');
  const warnings = issues.filter((i) => i.severity === 'warning');
  const groups = ['edit', 'terrain', 'object', 'region', 'link'];

  return (
    <div className="ed" data-sheet={sheet}>
      <header className="ed__bar">
        <button type="button" className="btn btn--ghost btn--sm" aria-label="Back to challenge list" onClick={() => useEditor.getState().close()} title="Back to the challenge list (your draft is kept)"><Icon name="menu" /><span className="hide-sm">Challenges</span></button>
        <div className="ed__title">
          <strong title={spec.title}>{spec.title || 'Untitled'}</strong>
          <span className="faint mono hide-sm">{spec.id}</span>
          {dirty ? <span className="badge badge--warn" title="Autosaved as a draft in this browser; not yet in My challenges">unsaved</span> : <span className="badge badge--good">saved</span>}
        </div>
        <button type="button" className={`badge ${checking ? '' : valid ? 'badge--good' : 'badge--bad'} ed__valid`} onClick={() => { if (errors[0] || warnings[0]) gotoPath((errors[0] ?? warnings[0]).path); }}
          title={valid ? 'Valid challenge' : `${errors.length} error(s) — click to jump`}>
          {checking ? 'checking…' : valid ? `valid${warnings.length ? ` · ${warnings.length} warning(s)` : ''}` : `${errors.length} error${errors.length === 1 ? '' : 's'}`}
        </button>
        <span className="ed__spacer" />
        <button type="button" className="btn btn--sm btn--icon" aria-label="Undo (Ctrl+Z)" title="Undo (Ctrl+Z)" disabled={!canUndo} onClick={() => useEditor.getState().undo()}>↶</button>
        <button type="button" className="btn btn--sm btn--icon" aria-label="Redo (Ctrl+Shift+Z)" title="Redo (Ctrl+Shift+Z)" disabled={!canRedo} onClick={() => useEditor.getState().redo()}>↷</button>
        <label className="echeck hide-sm" title="Snap to grid (hold Shift to bypass)">
          <input type="checkbox" checked={snapOn} onChange={(e) => useEditor.getState().setSnap({ snapOn: e.target.checked })} /><span>snap</span>
        </label>
        <select className="select select--sm hide-sm" aria-label="Grid step" value={snapStep} onChange={(e) => useEditor.getState().setSnap({ snapStep: Number(e.target.value) })}>
          {[0.01, 0.05, 0.1, 0.25, 0.5, 1].map((s) => <option key={s} value={s}>{s} m</option>)}
        </select>
        <button type="button" className="btn btn--sm btn--primary" aria-label="Save to My challenges" disabled={!valid} onClick={() => void save()}><Icon name="save" /><span className="hide-sm">Save</span></button>
      </header>

      <nav className="ed__tools" aria-label="Drawing tools">
        {groups.map((g) => (
          <div key={g} className="ed__toolgroup" role="group" aria-label={g}>
            {TOOLS.filter((t) => t.group === g).map((t) => {
              const active = toolKey(t.tool) === toolKey(tool);
              return (
                <button key={toolKey(t.tool)} type="button" className={`ed__tool${active ? ' is-active' : ''}`} aria-pressed={active}
                  title={`${t.label}${t.key ? ` (${t.key.toUpperCase()})` : ''}`} aria-label={t.label} onClick={() => useEditor.getState().setTool(t.tool)}>
                  <span aria-hidden="true">{t.glyph}</span>
                </button>
              );
            })}
          </div>
        ))}
        {(tool.t === 'sculpt' || tool.t === 'heightfield') && (
          <label className="ed__sculpt"><span className="sr-only">Sculpt radius</span>
            <input type="range" min={0.2} max={3} step={0.1} value={sculptRadius} onChange={(e) => setSculptRadius(Number(e.target.value))} aria-label="Sculpt radius" />
          </label>
        )}
      </nav>

      <div className="ed__canvas">
        {pick && <div className="ed__pickbar" role="status">Pick <strong>{pick.label}</strong> on the canvas <button type="button" className="btn btn--sm" onClick={() => useEditor.getState().setPick(null)}>Cancel</button></div>}
        <EditorCanvas view={view} onView={setView} onFit={fit} onKeyDown={onCanvasKey} sim={sim} onMessage={toast} sculptRadius={sculptRadius} onSize={onSize} />
      </div>

      <aside className="ed__side" aria-label="Properties">
        <button type="button" className="ed__grab" aria-expanded={sheet === 'open'} onClick={() => setSheet(sheet === 'open' ? 'peek' : 'open')}>
          <span aria-hidden="true" className="ed__grabbar" /><span className="sr-only">{sheet === 'open' ? 'Collapse panel' : 'Expand panel'}</span>
        </button>
        <Tabs tabs={TABS} value={tab} onChange={(t) => { setTab(t); setSheet('open'); }} label="Editor panels" idBase="ced" />
        <div className="ed__panel" role="tabpanel" id={`ced-panel-${tab}`} aria-labelledby={`ced-tab-${tab}`} tabIndex={-1}>
          {tab === 'inspect' && <><Inspector /><details className="egroup" open><summary><span className="egroup__title">Outline</span></summary><Outline /></details></>}
          {tab === 'brief' && <BriefPanel />}
          {tab === 'world' && <EnvironmentPanel />}
          {tab === 'build' && <BuildPanel />}
          {tab === 'sim' && <SimulationPanel selection={selection} />}
          {tab === 'scoring' && <ScoringPanel />}
          {tab === 'json' && <JsonPanel />}
          {tab === 'share' && <SharePanel />}
          <TestPanel active={tab === 'test'} />
        </div>
      </aside>
    </div>
  );
}

export const __test = { contentBounds };
