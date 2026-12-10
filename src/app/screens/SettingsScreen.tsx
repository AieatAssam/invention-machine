import { useEffect, useRef, useState } from 'react';
import type { AppSettings, StorageEstimate } from '@/persist';
import { Icon } from '../components/Icon';
import { NumberField, Segmented, Switch } from '../components/controls';
import { fmtSi } from '../format';
import { PERF_LABELS } from '../lab/ExperimentControls';
import type { PerfMode } from '../services/LabServices';
import { useLab } from '../state/labStore';
import { getDb } from '../state/persistence';
import { describeRejected, importValidatedSnapshot } from '../state/safeImport';
import { useUi } from '../state/uiStore';

export function SettingsScreen() {
  const settings = useUi((s) => s.settings);
  const setSettings = useUi((s) => s.setSettings);
  const showToast = useUi((s) => s.showToast);
  const [est, setEst] = useState<StorageEstimate | null>(null);
  const [persistent, setPersistent] = useState(true);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const fileRef = useRef<HTMLInputElement>(null);

  const refresh = async () => {
    const db = await getDb();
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
            <p>{PERF_LABELS[settings.perfMode].title}. Battery mode is kind to laptops and phones.</p>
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
              <p className="field__hint" style={{ margin: 0 }}>Imports are merged with what you have. Files are read as data only.</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
