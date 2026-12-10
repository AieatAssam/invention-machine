/**
 * Structured expression-tree editor. Every node shows an operator picker
 * filtered by the slot's expected type, its static parameters (entity refs
 * picked from lists or on the canvas), and typed argument slots. Edits are
 * immutable (exprTools) and the result is type-checked live by compileExpression.
 */
import { useId, useMemo, useState } from 'react';
import type { ChallengeSpec, Expr } from '@/core';
import { OPS, OP_LIST, arity, argType, compileExpression, type ArgType, type OpDef, type ParamDef, type ValType } from '@/challenge';
import { Icon } from '../shared/ui';
import {
  addArgAt, allTags, exprType, formatExpr, getAt, isNode, newNode, opsFor, refOptions, removeArgAt, setAt, setParamAt, wrapAt,
} from './exprTools';
import { useEditor, type PickRequest } from './store';

const CAT_ORDER = ['world', 'arithmetic', 'logic', 'aggregate', 'temporal'] as const;

export function compileIssues(e: Expr, spec: ChallengeSpec, expected: ValType | null) {
  const r = compileExpression(e, spec, expected);
  return r.issues.filter((i) => i.severity === 'error');
}

/** Read-only formula + errors (used in list rows). */
export function Formula({ expr, spec, expected }: { expr: Expr; spec: ChallengeSpec; expected: ValType | null }) {
  const errs = useMemo(() => compileIssues(expr, spec, expected), [expr, spec, expected]);
  return (
    <span className={`formula${errs.length ? ' formula--bad' : ''}`} title={errs.map((e) => e.message).join('\n') || 'Compiles'}>
      <code>{formatExpr(expr)}</code>{errs.length > 0 && <span className="badge badge--bad">{errs.length} error{errs.length > 1 ? 's' : ''}</span>}
    </span>
  );
}

export function ExprEditor({ value, onChange, spec, expected, label }: { value: Expr; onChange: (e: Expr) => void; spec: ChallengeSpec; expected: ValType | null; label?: string }) {
  const issues = useMemo(() => compileExpression(value, spec, expected).issues, [value, spec, expected]);
  const errors = issues.filter((i) => i.severity === 'error');
  return (
    <div className="expr" role="group" aria-label={label ?? 'Expression'}>
      <div className="expr__formula"><span className="faint">=</span> <code>{formatExpr(value)}</code></div>
      <ExprNodeEditor value={value} path={[]} root={value} onRoot={onChange} spec={spec} expected={expected ?? 'any'} />
      <div className="expr__status" aria-live="polite">
        {errors.length === 0
          ? <span className="ok"><Icon name="check" /> compiles · {exprType(value) ?? '?'}</span>
          : <ul className="issues issues--compact">{errors.slice(0, 6).map((e, i) => <li key={i} className="issue issue--error"><span className="issue__path">{e.path}</span> {e.message}{e.hint && <span className="issue__hint"> {e.hint}</span>}</li>)}</ul>}
      </div>
    </div>
  );
}

function ExprNodeEditor({ value, path, root, onRoot, spec, expected, onRemove }: {
  value: Expr | undefined; path: number[]; root: Expr; onRoot: (e: Expr) => void; spec: ChallengeSpec; expected: ArgType; onRemove?: () => void;
}) {
  const [open, setOpen] = useState(path.length < 3);
  const set = (v: Expr) => onRoot(setAt(root, path, v));
  const ops = opsFor(expected, OP_LIST);
  const opSelect = (current: string) => (
    <select className="select select--sm expr__op" aria-label="Operator" value={current}
      onChange={(e) => {
        const v = e.target.value;
        if (v === '#num') set(typeof value === 'number' ? value : 0);
        else if (v === '#bool') set(typeof value === 'boolean' ? value : true);
        else { const n = newNode(v, spec, isNode(value) ? value.args : typeof value === 'number' || typeof value === 'boolean' ? [value] : undefined); if (n) set(n); }
      }}>
      {(expected === 'number' || expected === 'any') && <option value="#num">number literal</option>}
      {(expected === 'boolean' || expected === 'any') && <option value="#bool">true / false</option>}
      {CAT_ORDER.map((c) => {
        const list = ops.filter((d) => d.category === c);
        return list.length ? <optgroup key={c} label={c}>{list.map((d) => <option key={d.op} value={d.op} title={d.summary}>{d.op}</option>)}</optgroup> : null;
      })}
      {current && !current.startsWith('#') && !ops.some((d) => d.op === current) && <option value={current}>{current} (type mismatch)</option>}
    </select>
  );
  const tools = (
    <span className="expr__tools">
      <WrapMenu onWrap={(op) => onRoot(wrapAt(root, path, op, spec))} expected={expected} />
      {onRemove && <button type="button" className="btn btn--icon btn--ghost btn--sm" aria-label="Remove argument" title="Remove argument" onClick={onRemove}><Icon name="close" /></button>}
    </span>
  );
  if (typeof value === 'number') {
    return <div className="expr__node expr__node--lit">{opSelect('#num')}<input className="input input--sm expr__num" type="number" step="any" aria-label="Number" value={value} onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n)) set(n); }} />{tools}</div>;
  }
  if (typeof value === 'boolean') {
    return <div className="expr__node expr__node--lit">{opSelect('#bool')}<select className="select select--sm" aria-label="Boolean" value={String(value)} onChange={(e) => set(e.target.value === 'true')}><option>true</option><option>false</option></select>{tools}</div>;
  }
  if (!isNode(value)) {
    return <div className="expr__node expr__node--bad">{opSelect('')}<span className="badge badge--bad">invalid</span>{tools}</div>;
  }
  const d = OPS.get(value.op);
  if (!d) return <div className="expr__node expr__node--bad">{opSelect(value.op)}<span className="badge badge--bad">unknown op</span>{tools}</div>;
  const [min, max] = arity(d);
  const args = value.args ?? [];
  const hasChildren = args.length > 0 || Object.keys(d.params).length > 0;
  return (
    <div className="expr__node" data-cat={d.category}>
      <div className="expr__head">
        {hasChildren && args.length > 0 && <button type="button" className="expr__twisty" aria-expanded={open} aria-label={open ? 'Collapse' : 'Expand'} onClick={() => setOpen(!open)}>{open ? '▾' : '▸'}</button>}
        {opSelect(value.op)}
        <span className="expr__summary" title={d.summary}>{!open && args.length ? formatExpr(value) : d.summary}</span>
        {tools}
      </div>
      {Object.keys(d.params).length > 0 && (
        <div className="expr__params">
          {Object.entries(d.params).map(([name, pd]) => (
            <ParamField key={name} name={name} pd={pd} value={value[name]} spec={spec} itemScope={path.length > 0}
              onChange={(v) => onRoot(setParamAt(root, path, name, v))} />
          ))}
        </div>
      )}
      {open && args.length > 0 && (
        <ol className="expr__args">
          {args.map((a, i) => (
            <li key={i}>
              <ExprNodeEditor value={a} path={[...path, i]} root={root} onRoot={onRoot} spec={spec} expected={argType(d, i)}
                onRemove={d.variadic && args.length > min ? () => onRoot(removeArgAt(root, path, i)) : undefined} />
            </li>
          ))}
        </ol>
      )}
      {d.variadic && args.length < max && open && (
        <button type="button" className="btn btn--sm btn--ghost expr__add" onClick={() => onRoot(addArgAt(root, path, d.variadic!.type === 'boolean' ? true : 0))}>+ argument</button>
      )}
    </div>
  );
}

function WrapMenu({ onWrap, expected }: { onWrap: (op: string) => void; expected: ArgType }) {
  const common = expected === 'boolean' ? ['not', 'and', 'or', 'always', 'ever'] : ['abs', 'neg', 'add', 'mul', 'clamp', 'max', 'min', 'average', 'finalValue'];
  const list = common.filter((op) => OPS.has(op));
  return (
    <select className="select select--sm expr__wrap" aria-label="Wrap in operator" value="" title="Wrap this node in an operator" onChange={(e) => e.target.value && onWrap(e.target.value)}>
      <option value="">wrap…</option>
      {list.map((op) => <option key={op} value={op}>{op}(…)</option>)}
    </select>
  );
}

function ParamField({ name, pd, value, onChange, spec, itemScope }: { name: string; pd: ParamDef; value: unknown; onChange: (v: unknown) => void; spec: ChallengeSpec; itemScope: boolean }) {
  const id = useId();
  const opt = pd.optional;
  const s = pd.s as { k: string; values?: readonly string[]; name?: string; min?: number; max?: number };
  let control: React.ReactNode;
  const pick = (kinds: PickRequest['kinds'], toValue: (v: string) => string) => (
    <PickButton kinds={kinds} label={name} onPick={(v) => onChange(toValue(v))} />
  );
  if (pd.sem === 'ref') {
    const options = refOptions(spec, pd.refKinds ?? ['machine'], { item: itemScope });
    const cur = typeof value === 'string' ? value : '';
    control = <>
      <select id={id} className="select select--sm" value={cur} onChange={(e) => onChange(e.target.value || undefined)}>
        {(opt || !cur) && <option value="">{opt ? '— none —' : '— choose —'}</option>}
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        {cur && !options.some((o) => o.value === cur) && <option value={cur}>{cur} (missing)</option>}
      </select>
      {pick([
        ...((pd.refKinds ?? []).includes('object') || (pd.refKinds ?? []).includes('machine') ? ['body' as const] : []),
        ...((pd.refKinds ?? []).includes('region') ? ['region' as const] : []),
        ...((pd.refKinds ?? []).includes('joint') ? ['joint' as const] : []),
      ], (v) => (v === 'machine' || v.includes(':') ? v : `${(pd.refKinds ?? []).includes('region') ? 'region' : 'joint'}:${v}`))}
    </>;
  } else if (pd.sem === 'region' || pd.sem === 'joint' || pd.sem === 'tag') {
    const list = pd.sem === 'region' ? spec.regions.map((r) => r.id) : pd.sem === 'joint' ? spec.joints.map((j) => j.id) : allTags(spec);
    const cur = typeof value === 'string' ? value : '';
    control = <>
      <select id={id} className="select select--sm" value={cur} onChange={(e) => onChange(e.target.value || undefined)}>
        {(opt || !cur) && <option value="">{opt ? '— none —' : '— choose —'}</option>}
        {list.map((x) => <option key={x}>{x}</option>)}
        {cur && !list.includes(cur) && <option value={cur}>{cur} (missing)</option>}
      </select>
      {pd.sem !== 'tag' && pick([pd.sem], (v) => v.replace(/^\w+:/, ''))}
    </>;
  } else if (s.k === 'enum') {
    const values = s.values ?? [];
    control = <select id={id} className="select select--sm" value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value || undefined)}>
      {opt && <option value="">— default —</option>}
      {values.map((v) => <option key={v}>{v}</option>)}
    </select>;
  } else if (s.k === 'num' || s.k === 'int') {
    control = <input id={id} className="input input--sm" type="number" step="any" min={s.min} max={s.max} value={typeof value === 'number' ? value : ''} placeholder={opt ? 'default' : ''}
      onChange={(e) => { if (e.target.value === '' && opt) onChange(undefined); else { const n = Number(e.target.value); if (Number.isFinite(n)) onChange(n); } }} />;
  } else if (s.k === 'bool') {
    control = <select id={id} className="select select--sm" value={value === undefined ? '' : String(value)} onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value === 'true')}>
      {opt && <option value="">— default —</option>}<option>true</option><option>false</option>
    </select>;
  } else {
    control = <JsonParam id={id} value={value} onChange={onChange} />;
  }
  return (
    <div className="expr__param" title={pd.doc}>
      <label htmlFor={id}>{name}{opt && <span className="faint">?</span>}</label>
      {control}
    </div>
  );
}

function JsonParam({ id, value, onChange }: { id: string; value: unknown; onChange: (v: unknown) => void }) {
  const [text, setText] = useState(() => JSON.stringify(value ?? null));
  const [bad, setBad] = useState(false);
  return <input id={id} className={`input input--sm input--mono${bad ? ' is-invalid' : ''}`} value={text} spellCheck={false}
    onChange={(e) => { setText(e.target.value); try { const v: unknown = JSON.parse(e.target.value); setBad(false); onChange(v); } catch { setBad(true); } }} />;
}

/** "Pick on canvas" button: arms the editor's pick mode; the canvas resolves it. */
export function PickButton({ kinds, label, onPick }: { kinds: PickRequest['kinds']; label: string; onPick: (value: string) => void }) {
  const pick = useEditor((s) => s.pick);
  const active = !!pick && pick.label === label;
  return (
    <button type="button" className={`btn btn--icon btn--sm${active ? ' is-active' : ''}`} aria-pressed={active}
      title={`Pick ${label} on the canvas`} aria-label={`Pick ${label} on the canvas`}
      onClick={() => useEditor.getState().setPick(active ? null : { kinds, label, resolve: (v) => { onPick(v); useEditor.getState().setPick(null); } })}>
      <Icon name="inspect" />
    </button>
  );
}


/** Typed op picker list for documentation tooltips. */
export function opDoc(op: string): OpDef | undefined { return OPS.get(op); }
export { getAt };
