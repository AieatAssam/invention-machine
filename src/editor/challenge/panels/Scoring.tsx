/** Scoring panel: objectives (template builder + expression trees), success, penalties, disqualifiers, metrics. */
import { useState } from 'react';
import type { ChallengeSpec, Expr, ObjectiveSpec } from '@/core';
import { CHALLENGE_LIMITS } from '@/core';
import { Group, Icon, Num, Select, Text } from '../../shared/ui';
import { ExprEditor, Formula, PickButton } from '../ExprEditor';
import { allTags, refOptions } from '../exprTools';
import {
  defaultValues, idFromLabel, missingParams, objectiveFromTemplate, templatesFor, type ObjectiveTemplate, type TemplateTarget, type TemplateValues,
} from '../templates';
import { useEditor } from '../store';
import { useTestResults } from '../context';
import { round } from '../../shared/geom';

const commit = (fn: (s: ChallengeSpec) => ChallengeSpec, k?: string) => useEditor.getState().commit(fn, k);

export function ScoringPanel() {
  const spec = useEditor((s) => s.history.present);
  return (
    <div className="epanel-body">
      <ObjectiveList spec={spec} />
      <Group title="Success condition">
        <p className="field__hint">Boolean expression that marks a run as “solved” (shown as a badge; doesn't change fitness).</p>
        <TemplateBuilder spec={spec} target="success" onApply={(expr) => commit((s) => ({ ...s, success: expr }))} compact />
        <ExprEditor label="Success" value={spec.success} spec={spec} expected="boolean" onChange={(success) => commit((s) => ({ ...s, success }), 'success')} />
      </Group>
      <PenaltyList spec={spec} />
      <DisqualifyList spec={spec} />
      <MetricList spec={spec} />
    </div>
  );
}

function ObjectiveList({ spec }: { spec: ChallengeSpec }) {
  const [open, setOpen] = useState<string | null>(null);
  const test = useTestResults();
  const total = spec.objectives.reduce((a, o) => a + Math.max(0, o.weight), 0) || 1;
  const up = (id: string, fn: (o: ObjectiveSpec) => ObjectiveSpec, k: string) =>
    commit((s) => ({ ...s, objectives: s.objectives.map((o) => (o.id === id ? fn(o) : o)) }), `obj:${id}:${k}`);
  const autoRange = (o: ObjectiveSpec): { worst: number; best: number } | null => {
    const a = test.baseline?.score.objectives[o.id];
    const b = test.reference?.score.objectives[o.id];
    if (typeof a !== 'number' || !Number.isFinite(a)) return null;
    if (typeof b === 'number' && Number.isFinite(b) && Math.abs(b - a) > 1e-9) {
      // baseline (empty machine) = worst; reference invention, pushed 50 % further, = best
      const best = a + (b - a) * 1.5;
      return { worst: round(a, 3), best: round(best, 3) };
    }
    const span = Math.max(Math.abs(a) * 0.5, 1);
    return { worst: round(a, 3), best: round(o.goal === 'maximize' ? a + span : Math.max(0, a - span), 3) };
  };
  return (
    <Group title={`Objectives (${spec.objectives.length}/${CHALLENGE_LIMITS.maxObjectives})`}>
      <p className="field__hint">Fitness = Σ weight × normalised objective (0 = worst … 1 = best) − penalties. Weights are relative.</p>
      <TemplateBuilder spec={spec} target="objective" disabled={spec.objectives.length >= CHALLENGE_LIMITS.maxObjectives}
        onObjective={(o) => { commit((s) => ({ ...s, objectives: [...s.objectives, o] })); setOpen(o.id); }} />
      <ul className="olist">
        {spec.objectives.map((o) => {
          const isOpen = open === o.id;
          const ar = autoRange(o);
          return (
            <li key={o.id} className={`olist__item${isOpen ? ' is-open' : ''}`}>
              <div className="olist__row">
                <button type="button" className="olist__title" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : o.id)}>
                  <span className="olist__label">{o.label}</span>
                  <Formula expr={o.expr} spec={spec} expected="number" />
                </button>
                <span className="olist__weight" title="Share of total weight"><span className="minibar"><span style={{ width: `${(Math.max(0, o.weight) / total) * 100}%` }} /></span>{Math.round((Math.max(0, o.weight) / total) * 100)}%</span>
                <button type="button" className="btn btn--icon btn--ghost btn--sm" aria-label={`Delete objective ${o.label}`} disabled={spec.objectives.length <= 1}
                  title={spec.objectives.length <= 1 ? 'A challenge needs at least one objective' : 'Delete'}
                  onClick={() => commit((s) => ({ ...s, objectives: s.objectives.filter((x) => x.id !== o.id) }))}><Icon name="trash" /></button>
              </div>
              {isOpen && (
                <div className="olist__body">
                  <div className="egrid">
                    <Text label="Label" value={o.label} maxLength={200} onChange={(label) => up(o.id, (x) => ({ ...x, label }), 'label')} />
                    <Text label="Unit" value={o.unit ?? ''} maxLength={20} onChange={(unit) => up(o.id, (x) => { const { unit: _u, ...rest } = x; void _u; return unit ? { ...rest, unit } : rest; }, 'unit')} />
                  </div>
                  <div className="egrid">
                    <Select label="Goal" value={o.goal} options={['maximize', 'minimize'] as const} onChange={(goal) => up(o.id, (x) => ({ ...x, goal }), 'goal')} />
                    <Num label="Weight" min={0} step={0.1} value={o.weight} onChange={(weight) => up(o.id, (x) => ({ ...x, weight }), 'w')} />
                  </div>
                  <div className="egrid">
                    <Num label="Worst (→ 0)" unit={o.unit} value={o.normalize.worst} onChange={(worst) => up(o.id, (x) => ({ ...x, normalize: { ...x.normalize, worst } }), 'nw')} />
                    <Num label="Best (→ 1)" unit={o.unit} value={o.normalize.best} onChange={(best) => up(o.id, (x) => ({ ...x, normalize: { ...x.normalize, best } }), 'nb')} />
                  </div>
                  <div className="ebar">
                    <button type="button" className="btn btn--sm" disabled={!ar}
                      title={ar ? `From the last test run: worst ${ar.worst}, best ${ar.best}` : 'Run a test in the Test tab first (empty machine, and optionally a reference invention).'}
                      onClick={() => ar && up(o.id, (x) => ({ ...x, normalize: ar }), 'auto')}><Icon name="sliders" />Auto-range from test run</button>
                    {test.baseline && typeof test.baseline.score.objectives[o.id] === 'number' && <span className="faint">empty machine: {round(test.baseline.score.objectives[o.id], 3)}{test.reference && typeof test.reference.score.objectives[o.id] === 'number' ? ` · reference: ${round(test.reference.score.objectives[o.id], 3)}` : ''}</span>}
                  </div>
                  <ExprEditor label={`Objective ${o.label}`} value={o.expr} spec={spec} expected="number" onChange={(expr) => up(o.id, (x) => ({ ...x, expr }), 'expr')} />
                  <IdField id={o.id} taken={new Set(spec.objectives.map((x) => x.id))} onChange={(id) => { up(o.id, (x) => ({ ...x, id }), 'id'); setOpen(id); }} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <button type="button" className="btn btn--sm btn--ghost" disabled={spec.objectives.length >= CHALLENGE_LIMITS.maxObjectives}
        onClick={() => { const id = idFromLabel('custom', new Set(spec.objectives.map((o) => o.id))); commit((s) => ({ ...s, objectives: [...s.objectives, { id, label: 'Custom objective', expr: { op: 'measure', name: 'comX' }, goal: 'maximize', weight: 1, normalize: { worst: 0, best: 10 } }] })); setOpen(id); }}>
        + Blank objective
      </button>
    </Group>
  );
}

function IdField({ id, taken, onChange }: { id: string; taken: Set<string>; onChange: (id: string) => void }) {
  const [v, setV] = useState(id);
  const bad = v !== id && (taken.has(v) || !/^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/.test(v));
  return (
    <div className="efield efield--compact">
      <label className="efield__label">Id <span className="faint">(score key)</span></label>
      <input className={`input input--sm input--mono${bad ? ' is-invalid' : ''}`} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => { if (!bad && v !== id) onChange(v); else setV(id); }} />
    </div>
  );
}

/** Template picker: choose a plain-language template, bind its parameters (lists or canvas picks), apply. */
export function TemplateBuilder({ spec, target, onObjective, onApply, onPenalty, compact, disabled }: {
  spec: ChallengeSpec; target: TemplateTarget; compact?: boolean; disabled?: boolean;
  onObjective?: (o: ObjectiveSpec) => void;
  onApply?: (expr: Expr, label: string) => void;
  onPenalty?: (expr: Expr, label: string) => void;
}) {
  const list = templatesFor(target);
  const [tid, setTid] = useState(list[0]?.id ?? '');
  const t = list.find((x) => x.id === tid) ?? list[0];
  const [values, setValues] = useState<TemplateValues>(() => (t ? defaultValues(t, spec) : {}));
  const [open, setOpen] = useState(!compact);
  if (!t) return null;
  const missing = missingParams(t, values);
  const choose = (id: string) => { const nt = list.find((x) => x.id === id); setTid(id); if (nt) setValues(defaultValues(nt, spec)); };
  const apply = () => {
    if (target === 'objective') { const o = objectiveFromTemplate(t, values, spec); if (o) onObjective?.(o); }
    else if (target === 'penalty') { const n = t.num?.(values, spec); if (n) onPenalty?.(n.expr, n.label); }
    else { const b = t.bool?.(values, spec); if (b) onApply?.(b.expr, b.label); }
  };
  if (!open) return <button type="button" className="btn btn--sm" onClick={() => setOpen(true)}><Icon name="lab" />From template…</button>;
  return (
    <div className="tbuilder" role="group" aria-label="Template builder">
      <div className="tbuilder__head">
        <Select label="Template" value={t.id} options={list.map((x) => ({ value: x.id, label: x.label }))} onChange={choose} />
        {compact && <button type="button" className="btn btn--icon btn--ghost btn--sm" aria-label="Close template builder" onClick={() => setOpen(false)}><Icon name="close" /></button>}
      </div>
      <p className="field__hint">{t.description}</p>
      <div className="tbuilder__params">
        {t.params.map((p) => <TemplateParamField key={p.name} spec={spec} t={t} p={p} value={values[p.name]} onChange={(v) => setValues({ ...values, [p.name]: v })} />)}
      </div>
      {missing.length > 0 && <p className="notice notice--warn">Needs: {missing.join(', ')} — add one on the canvas first.</p>}
      <button type="button" className="btn btn--primary btn--sm" disabled={disabled || missing.length > 0} onClick={apply}>
        {target === 'objective' ? 'Add objective' : target === 'penalty' ? 'Add penalty' : target === 'success' ? 'Set success condition' : 'Add disqualifier'}
      </button>
    </div>
  );
}

function TemplateParamField({ spec, p, value, onChange }: { spec: ChallengeSpec; t: ObjectiveTemplate; p: ObjectiveTemplate['params'][number]; value: string | number | undefined; onChange: (v: string | number) => void }) {
  if (p.kind === 'number') return <Num label={p.label} unit={p.unit} min={p.min} value={typeof value === 'number' ? value : p.default ?? 1} onChange={onChange} />;
  const opts = p.kind === 'body' ? refOptions(spec, ['machine', 'object']).map((o) => ({ value: o.value, label: o.label }))
    : p.kind === 'object' ? spec.objects.map((o) => ({ value: `object:${o.id}`, label: o.label ? `${o.label} (${o.id})` : o.id }))
      : p.kind === 'region' ? spec.regions.map((r) => ({ value: r.id, label: `${r.id} · ${r.role}` }))
        : p.kind === 'joint' ? spec.joints.map((j) => ({ value: j.id, label: `${j.id} · ${j.kind}` }))
          : allTags(spec).map((x) => ({ value: x, label: x }));
  const cur = typeof value === 'string' ? value : '';
  return (
    <div className="tbuilder__param">
      <Select label={p.label} value={cur} options={[...(cur ? [] : [{ value: '', label: '— none —' }]), ...opts]} onChange={onChange} />
      {p.kind !== 'tag' && <PickButton kinds={[p.kind === 'object' ? 'object' : p.kind]} label={p.label} onPick={onChange} />}
    </div>
  );
}

function PenaltyList({ spec }: { spec: ChallengeSpec }) {
  const [open, setOpen] = useState<string | null>(null);
  const up = (id: string, fn: (p: ChallengeSpec['penalties'][number]) => ChallengeSpec['penalties'][number], k: string) =>
    commit((s) => ({ ...s, penalties: s.penalties.map((x) => (x.id === id ? fn(x) : x)) }), `pen:${id}:${k}`);
  return (
    <Group title={`Penalties (${spec.penalties.length})`} open={spec.penalties.length > 0}>
      <p className="field__hint">Subtracted from fitness: weight × value.</p>
      <TemplateBuilder spec={spec} target="penalty" compact onPenalty={(expr, label) => {
        const id = idFromLabel(label, new Set(spec.penalties.map((x) => x.id)));
        commit((s) => ({ ...s, penalties: [...s.penalties, { id, label: label.slice(0, 200), expr, weight: 0.1 }] })); setOpen(id);
      }} />
      <ul className="olist">
        {spec.penalties.map((p) => (
          <li key={p.id} className="olist__item">
            <div className="olist__row">
              <button type="button" className="olist__title" aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? null : p.id)}>
                <span className="olist__label">{p.label}</span><Formula expr={p.expr} spec={spec} expected="number" />
              </button>
              <button type="button" className="btn btn--icon btn--ghost btn--sm" aria-label={`Delete penalty ${p.label}`} onClick={() => commit((s) => ({ ...s, penalties: s.penalties.filter((x) => x.id !== p.id) }))}><Icon name="trash" /></button>
            </div>
            {open === p.id && <div className="olist__body">
              <div className="egrid">
                <Text label="Label" value={p.label} maxLength={200} onChange={(label) => up(p.id, (x) => ({ ...x, label }), 'l')} />
                <Num label="Weight" min={0} value={p.weight} onChange={(weight) => up(p.id, (x) => ({ ...x, weight }), 'w')} />
              </div>
              <ExprEditor label={`Penalty ${p.label}`} value={p.expr} spec={spec} expected="number" onChange={(expr) => up(p.id, (x) => ({ ...x, expr }), 'e')} />
            </div>}
          </li>
        ))}
      </ul>
    </Group>
  );
}

function DisqualifyList({ spec }: { spec: ChallengeSpec }) {
  const [open, setOpen] = useState<string | null>(null);
  const up = (id: string, fn: (p: ChallengeSpec['disqualify'][number]) => ChallengeSpec['disqualify'][number], k: string) =>
    commit((s) => ({ ...s, disqualify: s.disqualify.map((x) => (x.id === id ? fn(x) : x)) }), `dq:${id}:${k}`);
  return (
    <Group title={`Disqualifiers (${spec.disqualify.length})`} open={spec.disqualify.length > 0}>
      <p className="field__hint">If any becomes true the run ends with the disqualified fitness.</p>
      <TemplateBuilder spec={spec} target="disqualify" compact onApply={(when, label) => {
        const id = idFromLabel(label, new Set(spec.disqualify.map((x) => x.id)));
        commit((s) => ({ ...s, disqualify: [...s.disqualify, { id, label: label.slice(0, 200), when }] })); setOpen(id);
      }} />
      <ul className="olist">
        {spec.disqualify.map((p) => (
          <li key={p.id} className="olist__item">
            <div className="olist__row">
              <button type="button" className="olist__title" aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? null : p.id)}>
                <span className="olist__label">{p.label}</span><Formula expr={p.when} spec={spec} expected="boolean" />
              </button>
              <button type="button" className="btn btn--icon btn--ghost btn--sm" aria-label={`Delete disqualifier ${p.label}`} onClick={() => commit((s) => ({ ...s, disqualify: s.disqualify.filter((x) => x.id !== p.id) }))}><Icon name="trash" /></button>
            </div>
            {open === p.id && <div className="olist__body">
              <Text label="Label" value={p.label} maxLength={200} onChange={(label) => up(p.id, (x) => ({ ...x, label }), 'l')} />
              <ExprEditor label={`Disqualifier ${p.label}`} value={p.when} spec={spec} expected="boolean" onChange={(when) => up(p.id, (x) => ({ ...x, when }), 'e')} />
            </div>}
          </li>
        ))}
      </ul>
    </Group>
  );
}

function MetricList({ spec }: { spec: ChallengeSpec }) {
  const [open, setOpen] = useState<string | null>(null);
  const entries = Object.entries(spec.metrics);
  const setMetric = (key: string, m: ChallengeSpec['metrics'][string] | null, k: string) =>
    commit((s) => { const metrics = { ...s.metrics }; if (m) metrics[key] = m; else delete metrics[key]; return { ...s, metrics }; }, `met:${key}:${k}`);
  return (
    <Group title={`Metrics (${entries.length}/${CHALLENGE_LIMITS.maxMetrics})`} open={false}>
      <p className="field__hint">Extra numbers shown in results (not scored).</p>
      <ul className="olist">
        {entries.map(([key, m]) => (
          <li key={key} className="olist__item">
            <div className="olist__row">
              <button type="button" className="olist__title" aria-expanded={open === key} onClick={() => setOpen(open === key ? null : key)}>
                <span className="olist__label">{m.label} <span className="faint">{key}</span></span><Formula expr={m.expr} spec={spec} expected="number" />
              </button>
              <button type="button" className="btn btn--icon btn--ghost btn--sm" aria-label={`Delete metric ${m.label}`} onClick={() => setMetric(key, null, 'del')}><Icon name="trash" /></button>
            </div>
            {open === key && <div className="olist__body">
              <div className="egrid">
                <Text label="Label" value={m.label} maxLength={200} onChange={(label) => setMetric(key, { ...m, label }, 'l')} />
                <Text label="Unit" value={m.unit ?? ''} maxLength={20} onChange={(unit) => setMetric(key, unit ? { ...m, unit } : { label: m.label, expr: m.expr }, 'u')} />
              </div>
              <ExprEditor label={`Metric ${m.label}`} value={m.expr} spec={spec} expected="number" onChange={(expr) => setMetric(key, { ...m, expr }, 'e')} />
            </div>}
          </li>
        ))}
      </ul>
      <button type="button" className="btn btn--sm btn--ghost" disabled={entries.length >= CHALLENGE_LIMITS.maxMetrics}
        onClick={() => { const key = idFromLabel('metric', new Set(Object.keys(spec.metrics))); setMetric(key, { label: 'Top speed', unit: 'm/s', expr: { op: 'measure', name: 'maxSpeed' } }, 'add'); setOpen(key); }}>
        + Metric
      </button>
    </Group>
  );
}
