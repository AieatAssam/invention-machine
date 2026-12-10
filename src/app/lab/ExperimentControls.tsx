import { useRef, type KeyboardEvent } from 'react';
import { BEHAVIOR_LABELS } from '@/core';
import { Icon } from '../components/Icon';
import { NumberField, Segmented, Slider, Switch } from '../components/controls';
import { useServices } from '../services/context';
import { branchExperiment, resetExperiment } from '../state/labActions';
import type { PerfMode } from '../services/LabServices';
import { selectChallenge, useLab } from '../state/labStore';
import { ALGORITHMS } from './algorithms';

export const PERF_LABELS: Record<PerfMode, { label: string; title: string }> = {
  battery: { label: 'Battery', title: 'One worker, paced — cool and quiet' },
  balanced: { label: 'Balanced', title: 'About half the CPU cores' },
  max: { label: 'Max', title: 'Every core; the fastest evolution' },
};

export function ExperimentControls() {
  const services = useServices();
  const cfg = useLab((s) => s.config);
  const set = useLab((s) => s.setConfig);
  const status = useLab((s) => s.status);
  const perfMode = useLab((s) => s.perfMode);
  const setPerfMode = useLab((s) => s.setPerfMode);
  const robust = useLab((s) => s.robust);
  const setRobust = useLab((s) => s.setRobustChoice);
  const spec = useLab(selectChallenge);
  const locked = status === 'running' || status === 'paused' || status === 'starting';
  const nVar = spec?.variations.count ?? 0;
  const algoRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const onAlgoKey = (e: KeyboardEvent, i: number) => {
    const d = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0;
    if (!d || locked) return;
    e.preventDefault();
    const nIdx = (i + d + ALGORITHMS.length) % ALGORITHMS.length;
    set({ algorithm: ALGORITHMS[nIdx].id }); algoRefs.current[nIdx]?.focus();
  };

  return (
    <div>
      <div className="show-sm-flex" role="group" aria-label="Run controls">
        <button type="button" className="btn" disabled={!services || status !== 'paused'} onClick={() => void services?.experiment.step()}><Icon name="step" />One generation</button>
        <button type="button" className="btn" disabled={!locked} onClick={() => void services?.experiment.stop()}><Icon name="stop" />Stop</button>
        <button type="button" className="btn" disabled={!services || status === 'idle'} onClick={() => services && void resetExperiment(services)}><Icon name="reset" />Reset</button>
        <button type="button" className="btn" disabled={!services || !locked} onClick={() => services && void branchExperiment(services)}><Icon name="branch" />Branch</button>
      </div>
      {locked && <div className="notice notice--info" style={{ marginBottom: 14 }}><Icon name="info" className="" /><span>Settings are locked while an experiment runs. Stop or reset to change them, or branch to try a variation. Performance mode can change any time.</span></div>}
      <div className="section">
        <h3>Performance</h3>
        <Segmented label="Performance mode" block value={perfMode} onChange={(m) => { setPerfMode(m); services?.experiment.setPerfMode(m); }}
          options={(['battery', 'balanced', 'max'] as PerfMode[]).map((m) => ({ value: m, label: PERF_LABELS[m].label, title: PERF_LABELS[m].title }))} />
        <p className="field__hint" style={{ marginTop: 6 }}>{PERF_LABELS[perfMode].title}.{services ? ` ${services.hardwareConcurrency} hardware threads available.` : ''}</p>
      </div>

      <fieldset className="section" disabled={locked}>
        <legend className="sr-only">Algorithm</legend>
        <h3 aria-hidden="true">Algorithm</h3>
        <div className="algos" role="radiogroup" aria-label="Algorithm">
          {ALGORITHMS.map((a, i) => (
            <button key={a.id} ref={(el) => { algoRefs.current[i] = el; }} type="button" role="radio" className="algo" aria-checked={cfg.algorithm === a.id}
              tabIndex={cfg.algorithm === a.id ? 0 : -1} onClick={() => set({ algorithm: a.id })} onKeyDown={(e) => onAlgoKey(e, i)} disabled={locked}>
              <span className="algo__radio" aria-hidden="true" /><span className="algo__name">{a.name}</span><span className="algo__desc">{a.desc}</span>
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset className="section" disabled={locked}>
        <legend className="sr-only">Population and variation</legend>
        <h3 aria-hidden="true">Population and variation</h3>
        <div className="form-grid">
          <div className="span2"><Slider label="Population size" value={cfg.populationSize} min={8} max={512} step={8} onChange={(v) => set({ populationSize: v, elitism: Math.min(cfg.elitism, v - 1) })} disabled={locked} /></div>
          <div className="span2"><Slider label="Mutation strength" value={cfg.mutationStrength} min={0.05} max={1} step={0.05} format={(v) => v.toFixed(2)} onChange={(v) => set({ mutationStrength: v })} disabled={locked} hint="How far each mutation moves a design; also the chance of adding/removing parts." /></div>
          <div className="span2"><Slider label="Crossover rate" value={cfg.crossoverRate} min={0} max={1} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => set({ crossoverRate: v })} disabled={locked} /></div>
          <NumberField label="Elites kept" value={cfg.elitism} min={0} max={Math.max(0, cfg.populationSize - 1)} onChange={(v) => set({ elitism: v })} disabled={locked} />
          <NumberField label="Tournament size" value={cfg.tournamentSize} min={2} max={16} onChange={(v) => set({ tournamentSize: v })} disabled={locked} />
          <div className="span2"><Switch label="Adaptive mutation" checked={cfg.adaptiveMutation} onChange={(v) => set({ adaptiveMutation: v })} disabled={locked} /></div>
        </div>
      </fieldset>

      <fieldset className="section" disabled={locked}>
        <legend className="sr-only">Diversity</legend>
        <h3 aria-hidden="true">Diversity</h3>
        <div className="form-grid">
          <div className="span2"><Switch label="Speciation" checked={cfg.speciation} onChange={(v) => set({ speciation: v })} disabled={locked} hint="Groups similar designs so new ideas get time to mature" /></div>
          {cfg.speciation && <div className="span2"><Slider label="Species distance threshold" value={cfg.speciesThreshold} min={0.05} max={1.5} step={0.05} format={(v) => v.toFixed(2)} onChange={(v) => set({ speciesThreshold: v })} disabled={locked} /></div>}
          <NumberField label="Islands" value={cfg.islands} min={1} max={8} onChange={(v) => set({ islands: v })} disabled={locked} hint="Separate sub-populations" />
          <NumberField label="Migrate every" value={cfg.migrationInterval} min={1} max={100} onChange={(v) => set({ migrationInterval: v })} disabled={locked || cfg.islands < 2} hint="generations" />
          {(cfg.algorithm === 'novelty' || cfg.algorithm === 'ga') && <div className="span2"><Slider label="Novelty weight" value={cfg.noveltyWeight} min={0} max={1} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => set({ noveltyWeight: v })} disabled={locked} hint="0% = pure fitness, 100% = pure novelty" /></div>}
          {cfg.algorithm === 'novelty' && <NumberField label="Novelty neighbours (k)" value={cfg.noveltyK} min={1} max={50} onChange={(v) => set({ noveltyK: v })} disabled={locked} />}
          <NumberField label="Stagnation limit" value={cfg.stagnationLimit} min={2} max={200} onChange={(v) => set({ stagnationLimit: v })} disabled={locked} hint="generations before a shake-up" />
        </div>
      </fieldset>

      {cfg.algorithm === 'map-elites' && (
        <fieldset className="section" disabled={locked}>
          <legend className="sr-only">Behaviour map</legend>
          <h3 aria-hidden="true">Behaviour map</h3>
          <div className="form-grid">
            {[0, 1].map((k) => (
              <div className="field" key={k}>
                <label className="field__label" htmlFor={`me-d${k}`}>{k === 0 ? 'Horizontal axis' : 'Vertical axis'}</label>
                <select id={`me-d${k}`} className="select" value={cfg.mapElitesDims[k]} disabled={locked}
                  onChange={(e) => { const d = [...cfg.mapElitesDims] as [number, number]; d[k] = Number(e.target.value); set({ mapElitesDims: d }); }}>
                  {BEHAVIOR_LABELS.map((l, i) => <option key={l} value={i}>{l}</option>)}
                </select>
              </div>
            ))}
            <div className="span2"><Slider label="Grid resolution" value={cfg.mapElitesResolution} min={4} max={32} step={1} format={(v) => `${v} × ${v}`} onChange={(v) => set({ mapElitesResolution: v })} disabled={locked} /></div>
          </div>
        </fieldset>
      )}

      {cfg.algorithm === 'nsga2' && spec && (
        <fieldset className="section" disabled={locked}>
          <legend className="sr-only">Objectives</legend>
          <h3 aria-hidden="true">Objectives to trade off</h3>
          {spec.objectives.map((o) => {
            const on = cfg.paretoObjectives.length === 0 || cfg.paretoObjectives.includes(o.id);
            return <Switch key={o.id} label={o.label} checked={on} disabled={locked} onChange={(v) => {
              const cur = cfg.paretoObjectives.length ? cfg.paretoObjectives : spec.objectives.map((x) => x.id);
              const next = v ? [...new Set([...cur, o.id])] : cur.filter((x) => x !== o.id);
              set({ paretoObjectives: next.length === spec.objectives.length ? [] : next });
            }} />;
          })}
        </fieldset>
      )}

      <fieldset className="section" disabled={locked}>
        <legend className="sr-only">Evaluation</legend>
        <h3 aria-hidden="true">Evaluation</h3>
        <div className="form-grid">
          <div className="span2">
            <Switch label="Robust evaluation" checked={robust} onChange={setRobust} disabled={locked || nVar < 1} hint="Score every design across all challenge variations (slower, sturdier designs)" />
            <p className="field__hint robust-hint" data-on={robust && nVar > 1}>
              {nVar < 1 ? 'This challenge declares no variations, so every candidate sees the same course.'
                : robust ? <><strong className="num">×{nVar}</strong> simulations per candidate — each design is scored as the mean over {nVar} variations of the course, so open-loop tricks that only fit one layout do not pay.</>
                  : <>Off: candidates only see the nominal layout and can memorise it (e.g. fixed timing instead of sensing). Turning it on costs <strong className="num">×{nVar}</strong> simulations per candidate.</>}
            </p>
          </div>
          <NumberField label="Random seed" value={cfg.seed} min={0} max={2 ** 31 - 1} onChange={(v) => set({ seed: v })} disabled={locked} />
          <div className="field" style={{ alignSelf: 'end' }}>
            <button type="button" className="btn" disabled={locked} onClick={() => set({ seed: (Date.now() % 2147483647) >>> 0 })}><Icon name="dice" />New seed</button>
          </div>
        </div>
        <p className="field__hint" style={{ marginTop: 6 }}>The same seed and settings reproduce the same run.</p>
      </fieldset>
    </div>
  );
}
