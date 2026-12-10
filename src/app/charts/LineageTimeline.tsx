import { useMemo, useState } from 'react';
import type { Genome, LineageRecord } from '@/core';
import { fmtFit, shortId } from '../format';

/** Mutation operators that change the machine's structure (parts / joints / wiring). */
export const TOPOLOGY_OPS = new Set([
  'addPart', 'addModule', 'removePart', 'splitBeam', 'addJoint', 'removeJoint', 'changeJointKind', 'toggleMotor', 'rewireJoint',
  'duplicateSubassembly', 'mirror', 'addSensorController', 'changeLayer', 'swapPartKind',
]);

const OP_TEXT: Record<string, string> = {
  perturbDimensions: 'resized parts', perturbPose: 'moved parts', perturbDensity: 'changed density', perturbMaterial: 'changed material',
  perturbJoint: 'tuned a joint', perturbMotor: 'tuned a motor', perturbController: 'tuned the controller', perturbSensor: 'tuned a sensor',
  perturbGearRatio: 'changed a gear ratio', addPart: 'added a part', addModule: 'added a module', removePart: 'removed a part', splitBeam: 'split a beam',
  addJoint: 'added a joint', removeJoint: 'removed a joint', changeJointKind: 'changed a joint type', toggleMotor: 'toggled a motor', rewireJoint: 'rewired a joint',
  duplicateSubassembly: 'duplicated a subassembly', mirror: 'mirrored a subassembly', addSensorController: 'added sensing + control', changeLayer: 'moved a part to another layer',
  swapPartKind: 'swapped a part type', graft: 'grafted parts from two parents', blend: 'blended two parents', clone: 'cloned a parent', subgraph: 'swapped a subassembly between parents',
};

export interface OperatorInfo { kind: 'random' | 'mutate' | 'crossover' | 'migration' | 'other'; ops: string[]; topology: boolean; text: string }

/** Parse an operator label such as `mutate:addPart+perturbPose` or `crossover:graft`. */
export function describeOperator(op: string): OperatorInfo {
  if (!op || op === 'random' || op === 'init') return { kind: 'random', ops: [], topology: true, text: 'random design' };
  if (op === 'migration') return { kind: 'migration', ops: [], topology: false, text: 'migrated from another island' };
  const [head, rest = ''] = op.split(':');
  const ops = rest.split('+').filter(Boolean);
  if (head === 'mutate') {
    const topology = ops.some((o) => TOPOLOGY_OPS.has(o));
    return { kind: 'mutate', ops, topology, text: ops.length ? ops.map((o) => OP_TEXT[o] ?? o).join(', ') : 'mutated' };
  }
  if (head === 'crossover') return { kind: 'crossover', ops, topology: true, text: ops.map((o) => OP_TEXT[o] ?? o).join(', ') || 'crossover' };
  return { kind: 'other', ops, topology: false, text: op };
}

/** First-parent chain from `id` back to its oldest known ancestor (oldest first). */
export function lineageChain(lineage: Map<string, LineageRecord>, id: string, max = 2000): LineageRecord[] {
  const out: LineageRecord[] = [];
  const seen = new Set<string>();
  let cur = lineage.get(id);
  while (cur && out.length < max && !seen.has(cur.id)) {
    out.push(cur); seen.add(cur.id);
    cur = cur.parents[0] ? lineage.get(cur.parents[0]) : undefined;
  }
  return out.reverse();
}

/**
 * Ancestry of one candidate as a timeline back to generation 0: operator per step,
 * fitness change, structural (topology) steps highlighted. Ancestors whose genome is
 * still in memory can be featured.
 */
export function LineageTimeline({ lineage, version, focusId, canFeature, onFeature, genomeCache }: {
  lineage: Map<string, LineageRecord>; version: number; focusId: string | null;
  canFeature: (id: string) => boolean; onFeature: (id: string, genome: Genome | null) => void | Promise<void>;
  genomeCache: Map<string, Genome>;
}) {
  const chain = useMemo(() => (focusId ? lineageChain(lineage, focusId) : []), [lineage, version, focusId]); // eslint-disable-line react-hooks/exhaustive-deps
  const [onlyTopology, setOnlyTopology] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  if (!focusId) return <p className="muted" style={{ padding: 12 }}>Select a candidate to see its ancestry.</p>;
  if (!chain.length) return <p className="muted" style={{ padding: 12 }}>No ancestry recorded for this candidate (it may come from a resumed or imported run).</p>;
  const root = chain[0];
  const complete = root.generation === 0 || root.parents.length === 0;
  const topoCount = chain.filter((r) => { const i = describeOperator(r.operator); return i.topology && i.kind !== 'random'; }).length;
  const rows = chain.map((r, i) => ({ r, prev: i > 0 ? chain[i - 1] : null, info: describeOperator(r.operator) }));
  const shown = onlyTopology ? rows.filter((x) => x.info.topology || x.r.id === focusId) : rows;

  return (
    <div className="ltl">
      <div className="ltl__head">
        <span className="faint">
          {chain.length === 1 && root.parents.length === 0
            ? `A random design from generation ${root.generation} — no ancestors yet`
            : <>{chain.length - 1} step{chain.length === 2 ? '' : 's'} back to {complete ? `generation ${root.generation}` : `generation ${root.generation} (older ancestors were not kept)`} · <span className="ltl__topo-key">{topoCount} structural</span></>}
        </span>
        <label className="ltl__filter"><input type="checkbox" checked={onlyTopology} onChange={(e) => setOnlyTopology(e.target.checked)} /> Structural steps only</label>
      </div>
      <ol className="ltl__list" aria-label={`Ancestry of candidate ${shortId(focusId)}, oldest first`}>
        {shown.map(({ r, prev, info }) => {
          const d = prev ? r.fitness - prev.fitness : null;
          const available = canFeature(r.id) || genomeCache.has(r.id);
          const isFocus = r.id === focusId;
          return (
            <li key={r.id} className="ltl__step" data-topology={info.topology} data-focus={isFocus}>
              <span className="ltl__gen num">g{r.generation}</span>
              <span className="ltl__dot" aria-hidden="true" />
              <span className="ltl__body">
                <span className="ltl__op" title={r.operator}>
                  <span className="ltl__kind" data-kind={info.kind}>{info.kind === 'random' ? 'origin' : info.kind}</span>{' '}
                  {info.text}{info.topology && info.kind !== 'random' && <span className="ltl__tag">structure</span>}
                  {r.parents.length > 1 && <span className="faint"> · 2nd parent {shortId(r.parents[1])}</span>}
                </span>
                <span className="ltl__fit num">
                  {fmtFit(r.fitness)}
                  {d !== null && Math.abs(d) > 1e-9 && <span className={d > 0 ? 'ltl__up' : 'ltl__down'}> {d > 0 ? '+' : '−'}{Math.abs(d).toFixed(3)}</span>}
                </span>
              </span>
              <button type="button" className="btn btn--sm btn--ghost ltl__go" disabled={!available || busy !== null || isFocus}
                title={isFocus ? 'Shown now' : available ? 'Show this ancestor in the viewport' : 'This ancestor’s design is no longer kept in memory'}
                aria-label={`Show ancestor ${shortId(r.id)} from generation ${r.generation}`}
                onClick={async () => { setBusy(r.id); try { await onFeature(r.id, canFeature(r.id) ? null : genomeCache.get(r.id) ?? null); } finally { setBusy(null); } }}>
                {busy === r.id ? '…' : isFocus ? 'shown' : 'show'}
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
