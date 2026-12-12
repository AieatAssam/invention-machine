import { useEffect, useRef, useState } from 'react';
import type { AppSettings, StorageEstimate } from '@/persist';
import { Icon } from '../components/Icon';
import { NumberField, Segmented, Switch } from '../components/controls';
import { fmtSi } from '../format';
import { PERF_LABELS } from '../lab/ExperimentControls';
import type { PerfMode } from '../services/LabServices';
import { useLab } from '../state/labStore';
import { getDb } from '../state/persistence';
import { describeRejected, importValidatedSnapshot, type SafeImportReport } from '../state/safeImport';
import { useUi } from '../state/uiStore';
import { useServices } from '../services/context';
import { getRendererPreference, rendererDiagnostics, setRendererPreference, type RendererPreference } from '../services/vizRenderers';
import { href } from '../router';

const PERF_DETAIL: Record<PerfMode, string> = {
  battery: 'Simulations run in short slices with pauses in between — slowest, but the fan stays quiet and laptops stay cool.',
  balanced: 'Up to 8 of your CPU threads evaluate designs at full speed (fewer on small machines); the rest stay free for the page and other apps.',
  max: 'All but one CPU thread evaluate designs. Fastest evolution; expect the machine to get warm.',
};

export function SettingsScreen() {
  const settings = useUi((s) => s.settings);
  const setSettings = useUi((s) => s.setSettings);
  const showToast = useUi((s) => s.showToast);
  const [est, setEst] = useState<StorageEstimate | null>(null);
  const [persistent, setPersistent] = useState(true);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const fileRef = useRef<HTMLInputElement>(null);
  const services = useServices();
  const workers = services?.workerCounts?.() ?? null;
  const [renderer, setRenderer] = useState<RendererPreference>(() => getRendererPreference());
  const diag = useState(() => { try { return rendererDiagnostics(); } catch { return { webgl: false, softwareGL: true, auto: '2d' as const }; } })[0];

  const [lastImport, setLastImport] = useState<SafeImportReport | null>(null);
  const [invalidStored, setInvalidStored] = useState<{ id: string; reason: string }[]>([]);
  const refresh = async () => {
    const db = await getDb();
    setInvalidStored((await db.listValidChallenges().catch(() => ({ invalid: [] as { id: string; reason: string }[] }))).invalid);
    setPersistent(db.persistent);
    setEst(await db.estimate());
    setCounts({ experiments: await db.experiments.count(), checkpoints: await db.checkpoints.count(), inventions: await db.inventions.count(), challenges: await db.challenges.count() });
  };
  useEffect(() => { void refresh(); }, []);

  const update = async (patch: Partial<AppSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    if (patch.perfMode) useLab.getState().setPerfMode(patch.perfMode);
    await (await getDb()).saveSettings(patch);
  };

  const exportAll = async () => {
    const json = await (await getDb()).exportJson();
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = `invention-machine-${new Date().toISOString().slice(0, 10)}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('Exported everything to a JSON file.');
  };
  const importAll = async (file: File) => {
    try {
      const text = await file.text();
      const r = await importValidatedSnapshot(await getDb(), text, 'merge');
      setLastImport(r);
      showToast(`Imported ${r.counts.inventions} inventions, ${r.counts.experiments} experiments, ${r.counts.challenges} challenges.${describeRejected(r.rejected)}`);
      setSettings(await (await getDb()).getSettings());
      void refresh();
    } catch (e) {
      showToast(`Import failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <div className="page">
      <header className="page__head"><div><h1 className="page__title">Settings</h1><p className="page__sub">Performance, motion and your stored data.</p></div></header>
      <div className="page__body">
        <div className="settings-list">
          <div className="settings-row">
            <strong>Default performance mode</strong>
            <Segmented label="Default performance mode" value={settings.perfMode} onChange={(m: PerfMode) => void update({ perfMode: m })}
              options={(['battery', 'balanced', 'max'] as PerfMode[]).map((m) => ({ value: m, label: PERF_LABELS[m].label, title: PERF_LABELS[m].title }))} />
            <div style={{ gridColumn: '1 / -1' }}>
              <table className="table perf-table">
                <caption className="sr-only">Performance modes on this device</caption>
                <thead><tr><th scope="col">Mode</th><th scope="col">Workers here</th><th scope="col">What it does</th></tr></thead>
                <tbody>
                  {(['battery', 'balanced', 'max'] as PerfMode[]).map((m) => (
                    <tr key={m} aria-current={settings.perfMode === m ? 'true' : undefined}>
                      <th scope="row">{PERF_LABELS[m].label}</th>
                      <td className="num">{workers ? `${workers[m]} of ${services?.hardwareConcurrency ?? '?'}` : '—'}</td>
                      <td>{PERF_DETAIL[m]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="field__hint" style={{ marginTop: 6 }}>Each worker runs one physics simulation at a time. One extra worker serves the viewport, previews and re-tests so they never wait behind a generation. When the tab is hidden, all modes slow down.</p>
            </div>
          </div>
          <div className="settings-row">
            <strong>Viewport renderer</strong>
            <Segmented label="Viewport renderer" value={renderer} onChange={(v: RendererPreference) => { setRendererPreference(v); setRenderer(v); showToast('Renderer preference saved; it applies the next time the Lab view opens.'); }}
              options={[{ value: 'auto', label: 'Auto' }, { value: '2d', label: '2D drawing' }, { value: 'low', label: '3D low', disabled: !diag.webgl }, { value: 'medium', label: '3D', disabled: !diag.webgl }, { value: 'high', label: '3D high', disabled: !diag.webgl }]} />
            <p>
              {!diag.webgl ? 'WebGL is not available here, so the Lab uses the 2D engineering drawing.'
                : diag.softwareGL ? 'This browser renders WebGL in software (no GPU acceleration), so Auto picks the 2D drawing — the 3D view would slow evolution down.'
                  : 'A GPU is available: Auto uses the 3D view and drops to lower quality or the 2D drawing if frames get slow.'}
              {' '}You can also switch with the 2D / 3D button in the viewport.
            </p>
          </div>
          <div className="settings-row">
            <strong>Motion</strong>
            <Segmented label="Motion" value={settings.motion} onChange={(m) => void update({ motion: m })}
              options={[{ value: 'system', label: 'System' }, { value: 'reduce', label: 'Reduce' }, { value: 'full', label: 'Full' }]} />
            <p>Reduce stops animated previews and interface transitions. The viewport only plays when you press play.</p>
          </div>
          <div className="settings-row">
            <div style={{ gridColumn: '1 / -1' }}><Switch label={<strong style={{ color: 'var(--ink)' }}>Animate population previews</strong>} checked={settings.animatePreviews} onChange={(v) => void update({ animatePreviews: v })} /></div>
            <p>Each tile replays its candidate at a low frame rate. Turn off to save battery.</p>
          </div>
          <div className="settings-row">
            <strong>Checkpoints</strong>
            <span />
            <div className="form-grid" style={{ gridColumn: '1 / -1' }}>
              <NumberField label="Save every N generations" value={settings.checkpointEvery} min={0} max={500} onChange={(v) => void update({ checkpointEvery: v })} hint="0 turns automatic checkpoints off" />
              <NumberField label="Keep per experiment" value={settings.maxCheckpointsPerExperiment} min={1} max={50} onChange={(v) => void update({ maxCheckpointsPerExperiment: v })} hint="Older ones are pruned; storage pressure prunes further" />
            </div>
          </div>
          <div className="settings-row">
            <strong>Your data</strong>
            <span />
            <div style={{ gridColumn: '1 / -1', display: 'grid', gap: 10 }}>
              {!persistent && <div className="notice"><Icon name="warn" /><span>Browser storage is unavailable; data lasts only until this tab closes.</span></div>}
              <p className="muted num" style={{ margin: 0 }}>
                {counts.experiments ?? 0} experiments · {counts.checkpoints ?? 0} checkpoints · {counts.inventions ?? 0} inventions · {counts.challenges ?? 0} custom challenges
                {est && est.quota > 0 && <> · {fmtSi(est.usage)}B of {fmtSi(est.quota)}B used</>}
              </p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="btn" onClick={() => void exportAll()}><Icon name="download" />Export everything</button>
                <button type="button" className="btn" onClick={() => fileRef.current?.click()}><Icon name="upload" />Import…</button>
                <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void importAll(f); e.target.value = ''; }} />
                <button type="button" className="btn btn--danger" onClick={async () => { if (confirm('Delete all experiments, inventions and custom challenges stored in this browser?')) { await (await getDb()).clearAll(); showToast('All local data deleted.'); void refresh(); } }}><Icon name="trash" />Delete all data</button>
              </div>
              <p className="field__hint" style={{ margin: 0 }}>Imports are merged with what you have. Files are read as data only; every challenge, pack and design is validated and anything that fails is skipped.</p>
              {lastImport && lastImport.rejected.length > 0 && (
                <div className="notice" role="status">
                  <Icon name="warn" />
                  <div>
                    <strong>{lastImport.rejected.length} record{lastImport.rejected.length === 1 ? ' was' : 's were'} not imported</strong>
                    <ul className="rejected-list">
                      {lastImport.rejected.slice(0, 50).map((x, i) => (
                        <li key={i}><span className="faint">{x.store}</span> <code>{x.id}</code> — {x.reason}</li>
                      ))}
                      {lastImport.rejected.length > 50 && <li className="faint">…and {lastImport.rejected.length - 50} more</li>}
                    </ul>
                    <button type="button" className="btn btn--sm btn--ghost" onClick={() => setLastImport(null)}>Dismiss</button>
                  </div>
                </div>
              )}
              {invalidStored.length > 0 && (
                <div className="notice">
                  <Icon name="warn" />
                  <div>
                    <strong>{invalidStored.length} stored custom challenge{invalidStored.length === 1 ? ' is' : 's are'} invalid and hidden</strong>
                    <ul className="rejected-list">
                      {invalidStored.slice(0, 50).map((x) => <li key={x.id}><code>{x.id}</code> — {x.reason}</li>)}
                    </ul>
                    <span className="faint">They are never simulated or shown. Open them in the Challenge editor to fix them, or delete all data.</span>
                  </div>
                </div>
              )}
            </div>
          </div>
          <div className="settings-row">
            <strong>About &amp; limitations</strong>
            <span />
            <div style={{ gridColumn: '1 / -1' }} className="prose">
              <p><strong>Simulation ≠ validated engineering design.</strong> Machines are evolved in a simplified planar (2D) rigid-body model with idealised gears, springs, sensors and controllers. A design that scores well works <em>in this model</em>; it has not been checked for strength, fatigue, tolerances, friction losses, manufacturability or safety. Treat every result as a concept sketch — see <a href={href('docs', ['physics'])}>Physics and its limits</a> and <a href={href('docs', ['fabrication'])}>Fabrication</a>.</p>
              <p>Invention Machine runs entirely in this browser: no account, no server, no telemetry. Your experiments never leave this device unless you export them.</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
