/**
 * Advanced JSON tab: two-way synced source view. Edits are debounced, parsed
 * with JSON.parse and the structural validator (never evaluated), and applied
 * to the visual editor when structurally sound; validation issues are
 * clickable and jump to the offending line.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChallengeSpec } from '@/core';
import { Icon, IssueList, type IssueLike } from '../../shared/ui';
import { formatJson, lineOf, locateJson, pathAtOffset, spanForPath, specToText, textToSpec, type TextParse } from '../jsonSync';
import { schemaHint } from '../schemaHints';
import { useEditor } from '../store';
import { useEd, useJsonNav } from '../context';

const DEBOUNCE_MS = 350;

export function JsonPanel() {
  const spec = useEditor((s) => s.history.present);
  const { issues } = useEd();
  const nav = useJsonNav();
  const [text, setText] = useState(() => specToText(spec));
  const [parse, setParse] = useState<TextParse | null>(null);
  const [caret, setCaret] = useState(0);
  const lastSpec = useRef<ChallengeSpec>(spec);
  const ta = useRef<HTMLTextAreaElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);

  // visual → text (only when the change didn't come from this textarea)
  useEffect(() => {
    if (spec !== lastSpec.current) { lastSpec.current = spec; setText(specToText(spec)); setParse(null); }
  }, [spec]);

  const apply = (t: string) => {
    const r = textToSpec(t);
    setParse(r);
    if (r.kind === 'ok') { lastSpec.current = r.spec; useEditor.getState().replace(r.spec, 'json'); }
  };
  const onChange = (t: string) => {
    setText(t);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => apply(t), DEBOUNCE_MS);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const map = useMemo(() => locateJson(text), [text]);
  const reveal = (start: number, end: number) => {
    const el = ta.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(start, end);
    const line = lineOf(text, start);
    const lh = parseFloat(getComputedStyle(el).lineHeight) || 18;
    el.scrollTop = Math.max(0, (line - 4) * lh);
    setCaret(start);
  };
  const goPath = (path: string) => {
    const sp = spanForPath(map, path);
    if (sp) reveal(sp.keyStart ?? sp.start, sp.end);
  };
  useEffect(() => { if (nav.path) goPath(nav.path); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [nav.at]);

  const lines = useMemo(() => text.split('\n').length, [text]);
  const errLine = parse?.kind === 'syntax' && parse.offset !== null ? lineOf(text, parse.offset) : null;
  const caretPath = pathAtOffset(map, caret);
  const hint = caretPath ? schemaHint(caretPath) : null;

  const shownIssues: IssueLike[] = parse?.kind === 'structural'
    ? parse.issues.map((i) => ({ severity: 'error', message: i.message, path: i.path, hint: i.hint }))
    : issues;

  return (
    <div className="jsonpanel">
      <div className="ebar jsonpanel__bar">
        <button type="button" className="btn btn--sm" onClick={() => { const f = formatJson(text); if (f) { setText(f); apply(f); } }} disabled={parse?.kind === 'syntax'}>Format</button>
        <button type="button" className="btn btn--sm btn--ghost" onClick={() => { setText(specToText(spec)); setParse(null); }} title="Discard text edits that could not be applied">Revert to visual</button>
        <span className="jsonpanel__status" role="status" aria-live="polite">
          {parse?.kind === 'syntax' && <span className="badge badge--bad">JSON syntax: {parse.message}{errLine ? ` (line ${errLine})` : ''}</span>}
          {parse?.kind === 'too-large' && <span className="badge badge--bad">Too large (max 512 KiB)</span>}
          {parse?.kind === 'structural' && <span className="badge badge--warn">Not applied — fix {parse.issues.length} structural error{parse.issues.length === 1 ? '' : 's'}</span>}
          {(!parse || parse.kind === 'ok') && <span className="badge badge--good">In sync</span>}
        </span>
        <span className="faint jsonpanel__size">{(text.length / 1024).toFixed(1)} KiB</span>
      </div>
      <div className="jsonpanel__editor">
        <div className="jsonpanel__gutter" ref={gutter} aria-hidden="true">
          {Array.from({ length: Math.min(lines, 20000) }, (_, i) => <div key={i} className={errLine === i + 1 ? 'is-error' : undefined}>{i + 1}</div>)}
        </div>
        <textarea ref={ta} className="jsonpanel__text" spellCheck={false} autoCapitalize="off" autoCorrect="off" wrap="off" aria-label="Challenge JSON source"
          value={text}
          onChange={(e) => { onChange(e.target.value); setCaret(e.target.selectionStart); }}
          onSelect={(e) => setCaret((e.target as HTMLTextAreaElement).selectionStart)}
          onScroll={(e) => { if (gutter.current) gutter.current.scrollTop = (e.target as HTMLTextAreaElement).scrollTop; }}
          onKeyDown={(e) => {
            if (e.key === 'Tab' && !e.shiftKey) {
              e.preventDefault();
              const el = e.currentTarget, s = el.selectionStart, en = el.selectionEnd;
              const t = text.slice(0, s) + '  ' + text.slice(en);
              onChange(t);
              requestAnimationFrame(() => el.setSelectionRange(s + 2, s + 2));
            }
          }} />
      </div>
      <div className="jsonpanel__hint" aria-live="polite">
        {hint ? <>
          <code className="mono">{hint.path}</code>
          {hint.type && <span className="badge">{hint.type}</span>}
          {hint.range && <span className="faint">{hint.range}</span>}
          {hint.description && <span>{hint.description}</span>}
          {hint.enumValues && <span className="faint">one of: {hint.enumValues.slice(0, 12).join(', ')}</span>}
          {hint.properties && <span className="faint">keys: {hint.properties.slice(0, 16).join(', ')}{hint.required?.length ? ` · required: ${hint.required.join(', ')}` : ''}</span>}
        </> : <span className="faint"><Icon name="info" /> Move the caret into a field to see its schema.</span>}
      </div>
      <div className="jsonpanel__issues">
        <IssueList issues={shownIssues} empty="Valid challenge." onPick={(i) => i.path && goPath(i.path)} />
      </div>
    </div>
  );
}
