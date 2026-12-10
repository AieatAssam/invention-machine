/**
 * Preview & test: run the challenge with an empty machine (does the world
 * behave? what does "doing nothing" score?) and with a reference invention
 * (from the spec, the Gallery, the Workshop or a genome file). Results feed
 * the objectives' "auto-range" button.
 */
import { useEffect, useState } from 'react';
import type { EvalResult, Genome } from '@/core';
import { createEmptyGenome } from '@/genome';
import { importGenomeJson } from '@/export';
import { FileButton, Icon } from '../../shared/ui';
import { evaluateEmptyMachine, ScoreView, Transport, useLiveSession } from '../../shared/sim';
import { ensureChallenge, listInventions, type EnsureResult } from '../../shared/services';
import { openInWorkshop, useEditorHandoff } from '../../shared/handoff';
import { readFileText } from '../io';
import { useEditor } from '../store';
import { useEd, useTestResults } from '../context';

interface RefOption { key: string; label: string; genome: Genome; source: 'spec' | 'gallery' | 'workshop' | 'file' }

export function TestPanel({ active }: { active: boolean }) {
  const spec = useEditor((s) => s.history.present);
  const { services, valid, setSim, toast, save } = useEd();
  const test = useTestResults();
  const [live, api] = useLiveSession();
  const [busy, setBusy] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<EnsureResult | null>(null);
  const [note, setNote] = useState<string | undefined>();
  const [refs, setRefs] = useState<RefOption[]>([]);
  const [refKey, setRefKey] = useState('');
  const [fileRef, setFileRef] = useState<RefOption | null>(null);
  const handoff = useEditorHandoff((s) => s.reference);
  const [watching, setWatching] = useState<'empty' | 'reference' | null>(null);

  // mirror the live session onto the main canvas
  useEffect(() => {
    if (live.session) setSim({ scene: live.session.scene, frame: live.frame });
    else setSim(null);
  }, [live.session, live.frame, setSim]);
  useEffect(() => () => setSim(null), [setSim]);
  // spec changed → old results/session are stale
  useEffect(() => { setBlocked(null); }, [spec]);

  // reference candidates
  useEffect(() => {
    let alive = true;
    void (async () => {
      const out: RefOption[] = [];
      (spec.reference?.genomes ?? []).forEach((g, i) => out.push({ key: `spec:${i}`, label: `Spec reference #${i + 1}${g.name ? ` · ${g.name}` : ''}`, genome: g, source: 'spec' }));
      if (handoff && handoff.challengeId === spec.id) out.push({ key: 'workshop', label: `From Workshop${handoff.genome.name ? ` · ${handoff.genome.name}` : ''}`, genome: handoff.genome, source: 'workshop' });
      try {
        const inv = (await listInventions()).filter((r) => r.challengeId === spec.id).sort((a, b) => b.summary.fitness - a.summary.fitness).slice(0, 20);
        for (const r of inv) out.push({ key: `inv:${r.id}`, label: `Gallery · ${r.name} (${(r.summary.fitness ?? 0).toFixed(3)})`, genome: r.genome, source: 'gallery' });
      } catch { /* no storage */ }
      if (alive) { setRefs(out); setRefKey((k) => (k && out.some((o) => o.key === k) ? k : out[0]?.key ?? '')); }
    })();
    return () => { alive = false; };
  }, [spec.id, spec.reference, handoff]);

  const all = fileRef ? [...refs, fileRef] : refs;
  const ref = all.find((r) => r.key === refKey) ?? null;

  const prepare = async (): Promise<boolean> => {
    if (!services) { toast('The simulation engine is still loading.'); return false; }
    const r = await ensureChallenge(services, spec);
    if (!r.ok) { setBlocked(r); return false; }
    setBlocked(null); setNote(r.note);
    return true;
  };
  const run = async (which: 'empty' | 'reference', mode: 'evaluate' | 'watch') => {
    const g = which === 'empty' ? createEmptyGenome('empty') : ref?.genome;
    if (!g || busy) return;
    setBusy(`${which}:${mode}`);
    try {
      if (!(await prepare())) return;
      if (mode === 'watch') { setWatching(which); await api.open(services!, g, spec.id); return; }
      // the empty machine is scored on the world itself (a normal evaluation disqualifies "no parts")
      if (which === 'empty') { api.close(); setWatching(null); }
      const res: EvalResult = which === 'empty' ? await evaluateEmptyMachine(services!, spec) : await services!.evaluate(g, spec.id, { variation: 0 });
      if (which === 'empty') test.setBaseline(res); else test.setReference(res);
      toast(`${which === 'empty' ? 'Empty machine' : 'Reference'}: fitness ${res.fitness.toFixed(3)}`);
    } catch (e) {
      toast(`Test failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally { setBusy(null); }
  };

  const addToSpec = () => {
    if (!ref) return;
    const list = spec.reference?.genomes ?? [];
    if (list.length >= 8) { toast('At most 8 reference genomes.'); return; }
    if (list.some((g) => JSON.stringify(g) === JSON.stringify(ref.genome))) { toast('Already stored in the spec.'); return; }
    useEditor.getState().commit((s) => ({ ...s, reference: { ...s.reference, genomes: [...(s.reference?.genomes ?? []), ref.genome] } }));
    toast('Stored as reference genome in the challenge.');
  };

  return (
    <div className="epanel-body" hidden={!active}>
      <p className="field__hint">Runs use the real engine with this challenge's full scoring. Watching mirrors the run onto the canvas.</p>
      {!valid && <p className="notice notice--warn"><Icon name="warn" />Fix validation errors before testing.</p>}
      {blocked && !blocked.ok && (
        <div className="notice notice--warn" role="alert">
          <p><Icon name="warn" />{blocked.reason}</p>
          {blocked.needsSave && <button type="button" className="btn btn--sm btn--primary" onClick={async () => { if (await save()) { setBlocked(null); toast('Saved — run the test again.'); } }}>Save to My challenges</button>}
        </div>
      )}
      {live.error && <p className="notice notice--bad">{live.error}</p>}
      {live.session && <div className="etest-live"><span className="badge badge--phys">{watching === 'empty' ? 'empty machine' : 'reference'}</span><Transport live={live} api={api} duration={spec.simulation.duration} /></div>}

      <section className="etest" aria-labelledby="t-empty">
        <h3 id="t-empty" className="etest__h">Empty machine</h3>
        <p className="field__hint">No parts: checks the world itself (objects fall, platforms move, events fire) and gives the “do nothing” score — a good “worst” for normalisation. It is scored with this challenge’s objectives on the world alone; in the Lab a machine without parts is disqualified.</p>
        <div className="ebar">
          <button type="button" className="btn btn--sm" disabled={!valid || !!busy} onClick={() => run('empty', 'watch')}><Icon name="play" />Watch</button>
          <button type="button" className="btn btn--sm btn--primary" disabled={!valid || !!busy} onClick={() => run('empty', 'evaluate')}>{busy === 'empty:evaluate' ? 'Evaluating…' : 'Evaluate'}</button>
        </div>
        {test.baseline && test.baseline.challengeId === spec.id && <ScoreView result={test.baseline} spec={spec} note={note ?? 'Baseline: the world with no machine, run to the end of the trial.'} />}
      </section>

      <section className="etest" aria-labelledby="t-ref">
        <h3 id="t-ref" className="etest__h">Reference invention</h3>
        {all.length === 0 && <p className="field__hint">No reference yet. Build one in the Workshop (“Use as reference”), pick a Gallery invention saved for this challenge id, or load a genome file.</p>}
        {all.length > 0 && (
          <div className="efield efield--wide">
            <label className="efield__label" htmlFor="tref">Invention</label>
            <select id="tref" className="select" value={refKey} onChange={(e) => setRefKey(e.target.value)}>
              {all.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
            </select>
          </div>
        )}
        <div className="ebar">
          <FileButton label="Load genome…" accept=".json,application/json" onFile={async (f) => {
            const t = await readFileText(f, 2 * 1024 * 1024);
            if (!t.ok) { toast(t.message); return; }
            const r = importGenomeJson(t.text);
            if (!r.ok || !r.genome) { toast(`Not a valid genome: ${r.issues[0]?.message ?? 'unknown error'}`); return; }
            const o: RefOption = { key: 'file', label: `File · ${f.name}`, genome: r.genome, source: 'file' };
            setFileRef(o); setRefKey('file');
          }} />
          <button type="button" className="btn btn--sm" onClick={() => openInWorkshop(ref?.genome ?? createEmptyGenome('reference'), spec.id, 'editor', { label: 'reference' })}
            title="Design a reference machine for this challenge in the Workshop"><Icon name="inspect" />{ref ? 'Edit in Workshop' : 'Build in Workshop'}</button>
        </div>
        {ref && <div className="ebar">
          <button type="button" className="btn btn--sm" disabled={!valid || !!busy} onClick={() => run('reference', 'watch')}><Icon name="play" />Watch</button>
          <button type="button" className="btn btn--sm btn--primary" disabled={!valid || !!busy} onClick={() => run('reference', 'evaluate')}>{busy === 'reference:evaluate' ? 'Evaluating…' : 'Evaluate'}</button>
          {ref.source !== 'spec' && <button type="button" className="btn btn--sm" onClick={addToSpec}>Store in challenge</button>}
          {ref.source === 'spec' && <button type="button" className="btn btn--sm btn--ghost" onClick={() => {
            const i = Number(ref.key.slice(5));
            useEditor.getState().commit((s) => ({ ...s, reference: { ...s.reference, genomes: (s.reference?.genomes ?? []).filter((_, j) => j !== i) } }));
          }}><Icon name="trash" />Remove from challenge</button>}
        </div>}
        {test.reference && test.reference.challengeId === spec.id && <>
          <ScoreView result={test.reference} spec={spec} note={note} />
          <button type="button" className="btn btn--sm btn--ghost" onClick={() => useEditor.getState().commit((s) => ({ ...s, reference: { ...s.reference, targetFitness: Math.round(test.reference!.fitness * 1000) / 1000 } }))}>
            Use as target fitness ({test.reference.fitness.toFixed(3)})
          </button>
        </>}
      </section>
    </div>
  );
}
