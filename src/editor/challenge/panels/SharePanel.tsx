/** Save / Solve in Lab / export & import (JSON, packs) / share links. */
import { useMemo, useState } from 'react';
import type { ChallengeSpec } from '@/core';
import { CHALLENGE_LIMITS } from '@/core';
import { downloadFile, MIME } from '@/export';
import { Dialog, FileButton, Icon, IssueList } from '../../shared/ui';
import { db, ensureChallenge, isBuiltInId, openInLab, saveCustomChallenge, withoutBuiltInId } from '../../shared/services';
import { buildPack, cloneId, importChallengeText, importPackText, makeShareLink, readFileText, URL_HARD_LIMIT, URL_SOFT_LIMIT, type PackImport } from '../io';
import { useEditor } from '../store';
import { useEd } from '../context';
import { ALL_CHALLENGES } from '@/challenges';

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'challenge';

export function SharePanel() {
  const spec = useEditor((s) => s.history.present);
  const saved = useEditor((s) => s.savedSpec);
  const { valid, issues, save, services, toast, library, refreshLibrary } = useEd();
  const dirty = saved !== spec;
  const builtInClash = ALL_CHALLENGES.some((c) => c.id === spec.id);
  const [link, setLink] = useState<ReturnType<typeof makeShareLink> | null>(null);
  const [packOpen, setPackOpen] = useState(false);
  const [packImport, setPackImport] = useState<PackImport | null>(null);
  const [importErr, setImportErr] = useState<{ title: string; issues: typeof issues } | null>(null);

  const solve = async () => {
    if (!(await save())) return;
    if (services) {
      const r = await ensureChallenge(services, spec);
      if (!r.ok) { toast(r.reason); return; }
    }
    await openInLab(services, spec.id);
  };

  const exportJson = () => {
    downloadFile(`${slug(spec.id)}.challenge.json`, JSON.stringify(spec, null, 2), MIME.json);
    toast(valid ? 'Exported.' : 'Exported (note: it has validation errors).');
  };

  const importFile = async (f: File) => {
    const t = await readFileText(f, 16 * 1024 * 1024);
    if (!t.ok) { toast(t.message); return; }
    let raw: unknown;
    try { raw = JSON.parse(t.text); } catch { setImportErr({ title: f.name, issues: [{ severity: 'error', path: '$', message: 'Not valid JSON.' }] }); return; }
    if (raw && typeof raw === 'object' && 'packFormatVersion' in raw) { setPackImport(importPackText(t.text)); return; }
    const r = importChallengeText(t.text);
    if (r.status === 'invalid') { setImportErr({ title: f.name, issues: r.issues }); return; }
    useEditor.getState().load(withoutBuiltInId(r.spec, (library?.custom ?? []).map((c) => c.id)), { kind: 'import', id: r.spec.id, title: r.spec.title });
    toast(`Imported “${r.spec.title}”${r.warnings.length ? ` with ${r.warnings.length} warning(s)` : ''}. Save it to keep it.`);
  };

  return (
    <div className="epanel-body">
      <section className="eshare" aria-labelledby="s-save">
        <h3 id="s-save" className="etest__h">Save & play</h3>
        {builtInClash && <p className="notice notice--warn"><Icon name="warn" />“{spec.id}” is a built-in challenge id. Change the id in the Brief tab before saving.</p>}
        <div className="ebar">
          <button type="button" className="btn btn--primary" disabled={!valid || builtInClash} onClick={() => void save()}><Icon name="save" />{dirty ? 'Save to My challenges' : 'Saved'}</button>
          <button type="button" className="btn" disabled={!valid || builtInClash} onClick={() => void solve()}><Icon name="lab" />Solve in Lab</button>
        </div>
        {!valid && <p className="field__hint">{issues.filter((i) => i.severity === 'error').length} validation error(s) — see the JSON tab.</p>}
      </section>

      <section className="eshare" aria-labelledby="s-file">
        <h3 id="s-file" className="etest__h">Files</h3>
        <div className="ebar">
          <button type="button" className="btn btn--sm" onClick={exportJson}><Icon name="download" />Export JSON</button>
          <FileButton label="Import challenge or pack…" accept=".json,application/json" onFile={(f) => void importFile(f)} />
          <button type="button" className="btn btn--sm" onClick={() => setPackOpen(true)}><Icon name="download" />Export pack…</button>
        </div>
        <p className="field__hint">Imports are parsed as data and fully validated; nothing in a file is executed.</p>
      </section>

      <section className="eshare" aria-labelledby="s-link">
        <h3 id="s-link" className="etest__h">Share link</h3>
        <p className="field__hint">The whole challenge is compressed into the link's #fragment — nothing is uploaded anywhere.</p>
        <button type="button" className="btn btn--sm" disabled={!valid} onClick={() => setLink(makeShareLink(spec, location.href.split('#')[0]))}>Create link</button>
        {link && link.ok && (
          <div className="sharelink">
            <textarea className="input input--mono sharelink__url" readOnly value={link.url} aria-label="Share link" rows={3} onFocus={(e) => e.currentTarget.select()} />
            <div className="ebar">
              <button type="button" className="btn btn--sm" onClick={() => { void navigator.clipboard?.writeText(link.url).then(() => toast('Link copied.'), () => toast('Copy failed — select the text and copy it manually.')); }}>Copy</button>
              <span className={`badge ${link.level === 'ok' ? 'badge--good' : link.level === 'long' ? 'badge--warn' : 'badge--bad'}`}>{link.length.toLocaleString()} chars</span>
            </div>
            {link.level === 'long' && <p className="field__hint">Longer than {URL_SOFT_LIMIT} characters: fine for browsers, but chat apps and QR codes may truncate it. Export JSON for big challenges.</p>}
            {link.level === 'too-long' && <p className="notice notice--bad">Longer than {URL_HARD_LIMIT.toLocaleString()} characters — many browsers and servers will truncate it. Share the JSON file instead.</p>}
          </div>
        )}
      </section>

      {packOpen && <PackExportDialog current={spec} library={library} onClose={() => setPackOpen(false)} />}
      {packImport && <PackImportDialog report={packImport} onClose={() => setPackImport(null)} onDone={() => { setPackImport(null); refreshLibrary(); }} />}
      {importErr && (
        <Dialog title={`Could not import ${importErr.title}`} onClose={() => setImportErr(null)} actions={<button type="button" className="btn" onClick={() => setImportErr(null)}>Close</button>}>
          <IssueList issues={importErr.issues} />
        </Dialog>
      )}
    </div>
  );
}

function PackExportDialog({ current, library, onClose }: { current: ChallengeSpec; library: { builtIn: ChallengeSpec[]; custom: ChallengeSpec[] } | null; onClose: () => void }) {
  const { toast } = useEd();
  const candidates = useMemo(() => {
    const m = new Map<string, ChallengeSpec>();
    m.set(current.id, current);
    for (const c of library?.custom ?? []) if (!m.has(c.id)) m.set(c.id, c);
    for (const c of library?.builtIn ?? []) if (!m.has(c.id)) m.set(c.id, c);
    return [...m.values()];
  }, [current, library]);
  const [sel, setSel] = useState<Set<string>>(() => new Set([current.id, ...(library?.custom ?? []).map((c) => c.id)]));
  const [title, setTitle] = useState('My challenge pack');
  const [author, setAuthor] = useState(current.author ?? '');
  const [filter, setFilter] = useState('');
  const [result, setResult] = useState<ReturnType<typeof buildPack> | null>(null);
  const shown = candidates.filter((c) => !filter || `${c.title} ${c.id}`.toLowerCase().includes(filter.toLowerCase()));
  const doExport = () => {
    const specs = candidates.filter((c) => sel.has(c.id));
    const r = buildPack(specs, { title, author: author || undefined });
    setResult(r);
    if (r.ok && r.json && r.pack) { downloadFile(`${r.pack.id}.pack.json`, r.json, MIME.json); toast(`Exported pack with ${specs.length} challenge(s).`); onClose(); }
  };
  return (
    <Dialog title="Export challenge pack" wide onClose={onClose} actions={<>
      <button type="button" className="btn" onClick={onClose}>Cancel</button>
      <button type="button" className="btn btn--primary" disabled={sel.size === 0 || !title.trim()} onClick={doExport}><Icon name="download" />Export {sel.size}</button>
    </>}>
      <div className="egrid">
        <div className="efield efield--wide"><label className="efield__label" htmlFor="pk-t">Pack title</label><input id="pk-t" className="input" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></div>
        <div className="efield"><label className="efield__label" htmlFor="pk-a">Author</label><input id="pk-a" className="input" value={author} maxLength={200} onChange={(e) => setAuthor(e.target.value)} /></div>
      </div>
      <div className="ebar">
        <input className="input input--sm" placeholder="Filter…" aria-label="Filter challenges" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <button type="button" className="btn btn--sm btn--ghost" onClick={() => setSel(new Set([...sel, ...shown.map((c) => c.id)]))}>Select shown</button>
        <button type="button" className="btn btn--sm btn--ghost" onClick={() => setSel(new Set())}>None</button>
      </div>
      <ul className="picklist" aria-label="Challenges to include">
        {shown.map((c) => (
          <li key={c.id}><label className="echeck">
            <input type="checkbox" checked={sel.has(c.id)} onChange={(e) => { const n = new Set(sel); if (e.target.checked) n.add(c.id); else n.delete(c.id); setSel(n); }} />
            <span>{c.title} <span className="faint mono">{c.id}</span>{c === current && <span className="badge">current</span>}</span>
          </label></li>
        ))}
      </ul>
      {result && !result.ok && <IssueList issues={result.issues.filter((i) => i.severity === 'error')} />}
    </Dialog>
  );
}

function PackImportDialog({ report, onClose, onDone }: { report: PackImport; onClose: () => void; onDone: () => void }) {
  const { toast, library, services } = useEd();
  const okRows = report.rows.filter((r) => r.ok && r.spec);
  const [sel, setSel] = useState<Set<number>>(() => new Set(okRows.map((r) => r.index)));
  const [open, setOpen] = useState<number | null>(null);
  const builtInIds = new Set((library?.builtIn ?? []).map((c) => c.id));
  const doImport = async () => {
    try {
      const d = await db();
      const taken = new Set([...builtInIds, ...ALL_CHALLENGES.map((c) => c.id), ...(library?.custom ?? []).map((c) => c.id)]);
      let n = 0;
      for (const r of okRows) {
        if (!sel.has(r.index) || !r.spec) continue;
        let spec = r.spec;
        if (builtInIds.has(spec.id) || isBuiltInId(spec.id)) { spec = { ...spec, id: cloneId(spec.id, taken) }; }
        taken.add(spec.id);
        const saved = await saveCustomChallenge(services, spec, 'import');
        if (saved.ok) n++;
      }
      if (report.header && n > 0) {
        await d.savePack({ packFormatVersion: 1, id: report.header.id, title: report.header.title, ...(report.header.description ? { description: report.header.description } : {}), ...(report.header.author ? { author: report.header.author } : {}), challenges: okRows.filter((r) => sel.has(r.index)).map((r) => r.spec!) }).catch(() => undefined);
      }
      toast(`Imported ${n} challenge(s) into My challenges.`);
      onDone();
    } catch (e) { toast(`Import failed: ${e instanceof Error ? e.message : String(e)}`); }
  };
  return (
    <Dialog title={`Import pack${report.header ? `: ${report.header.title}` : ''}`} wide onClose={onClose} actions={<>
      <button type="button" className="btn" onClick={onClose}>Cancel</button>
      <button type="button" className="btn btn--primary" disabled={sel.size === 0} onClick={() => void doImport()}>Import {sel.size}</button>
    </>}>
      {report.header?.author && <p className="faint">by {report.header.author}</p>}
      {report.header?.description && <p>{report.header.description}</p>}
      <p className="field__hint">{okRows.length} of {report.rows.length} challenge(s) passed validation. Rejected ones cannot be imported; open a row to see why. Challenges reusing a built-in id are renamed.</p>
      {report.issues.length > 0 && <IssueList issues={report.issues} />}
      <table className="table packreport">
        <thead><tr><th scope="col"><span className="sr-only">Include</span></th><th scope="col">Challenge</th><th scope="col">Status</th></tr></thead>
        <tbody>
          {report.rows.map((r) => (
            <tr key={r.index} data-ok={r.ok}>
              <td>{r.ok ? <input type="checkbox" aria-label={`Include ${r.title}`} checked={sel.has(r.index)} onChange={(e) => { const n = new Set(sel); if (e.target.checked) n.add(r.index); else n.delete(r.index); setSel(n); }} /> : null}</td>
              <td>{r.title} <span className="faint mono">{r.id}</span>{r.ok && builtInIds.has(r.id) && <span className="badge badge--warn">built-in id → renamed</span>}</td>
              <td>
                <button type="button" className="btn btn--sm btn--ghost" onClick={() => setOpen(open === r.index ? null : r.index)} aria-expanded={open === r.index}>
                  <span className={`badge ${r.ok ? (r.issues.length ? 'badge--warn' : 'badge--good') : 'badge--bad'}`}>{r.ok ? (r.issues.length ? `${r.issues.length} warning(s)` : 'valid') : `rejected · ${r.issues.filter((i) => i.severity === 'error').length} error(s)`}</span>
                </button>
                {open === r.index && <IssueList issues={r.issues} empty="No issues." />}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Dialog>
  );
}
