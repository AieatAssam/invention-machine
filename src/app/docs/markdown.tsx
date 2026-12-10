/**
 * Tiny, safe Markdown → React renderer for the bundled docs. Never uses innerHTML:
 * every node is a React element, raw HTML in the source is shown as text, and links
 * are restricted to http(s), in-page anchors and other bundled docs.
 *
 * Supported: ATX headings, paragraphs, blockquotes, ordered/unordered lists (with
 * nesting by indentation), fenced code, GFM tables, horizontal rules, and inline
 * `code`, **bold**, *italic* / _italic_, [links](url), ~~strike~~.
 */
import { Fragment, type ReactNode } from 'react';

export type LinkResolver = (href: string) => { href: string; external: boolean } | null;

export function slugify(text: string): string {
  return text.toLowerCase().replace(/[`*_~[\]()]/g, '').replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s+/g, '-');
}

/** Default link policy: http(s) opens externally, `#anchor` stays, anything else is dropped. */
export const defaultLinks: LinkResolver = (href) => {
  if (/^https?:\/\//i.test(href)) return { href, external: true };
  if (href.startsWith('#')) return { href, external: false };
  return null;
};

// ───────────────────────────── inline ─────────────────────────────

const INLINE = /(`+)([\s\S]*?[^`])\1(?!`)|\*\*([\s\S]+?)\*\*|__([\s\S]+?)__|~~([\s\S]+?)~~|\*([^*\s][\s\S]*?)\*|(?<![\w])_([^_\s][\s\S]*?)_(?![\w])|!?\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|<(https?:\/\/[^>\s]+)>/;

/**
 * Final scheme gate for every rendered link, whatever the resolver returned:
 * only in-app hash routes / anchors, https: (and http: for external docs links) and
 * plain relative paths survive. Anything else (javascript:, data:, vbscript:, //host…) → null.
 */
export function safeLinkUrl(href: string): string | null {
  const h = href.trim();
  if (/[\u0000-\u001f\s]/.test(h)) return null;
  if (h.startsWith('#')) return h;
  if (/^https?:\/\/[^\s/]/i.test(h)) return h;
  if (/^[a-z][a-z0-9+.-]*:/i.test(h) || h.startsWith('//') || h.startsWith('\\')) return null;
  return /^\.{0,2}\/?[\w\-./?=&%]+$/.test(h) ? h : null;
}

function linkEl(k: string, href: string, external: boolean, label: ReactNode): ReactNode {
  const url = safeLinkUrl(href);
  if (!url) return <span key={k} className="md-deadlink">{label}</span>;
  return <a key={k} href={url} {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>{label}</a>;
}

export function renderInline(text: string, links: LinkResolver, key = 'i'): ReactNode[] {
  const out: ReactNode[] = [];
  let rest = text, n = 0;
  while (rest) {
    const m = INLINE.exec(rest);
    if (!m) { out.push(rest); break; }
    if (m.index > 0) out.push(rest.slice(0, m.index));
    const k = `${key}-${n++}`;
    if (m[1]) out.push(<code key={k}>{m[2]}</code>);
    else if (m[3] !== undefined || m[4] !== undefined) out.push(<strong key={k}>{renderInline(m[3] ?? m[4], links, k)}</strong>);
    else if (m[5] !== undefined) out.push(<s key={k}>{renderInline(m[5], links, k)}</s>);
    else if (m[6] !== undefined || m[7] !== undefined) out.push(<em key={k}>{renderInline(m[6] ?? m[7], links, k)}</em>);
    else if (m[9] !== undefined) {
      const isImage = m[0].startsWith('!');
      const target = isImage ? null : links(m[9]);
      const label = renderInline(m[8] ?? '', links, k);
      if (target) out.push(linkEl(k, target.href, target.external, label));
      else out.push(<span key={k} className="md-deadlink">{isImage ? `[image: ${m[8]}]` : label}</span>);
    } else if (m[10]) {
      const target = links(m[10]);
      out.push(target ? linkEl(k, target.href, true, m[10]) : m[10]);
    }
    rest = rest.slice(m.index + m[0].length);
  }
  return out;
}

// ───────────────────────────── blocks ─────────────────────────────

interface ListItem { text: string[]; children: Block[] }
type Block =
  | { t: 'h'; level: number; text: string; id: string }
  | { t: 'p'; text: string }
  | { t: 'quote'; blocks: Block[] }
  | { t: 'code'; lang: string; text: string }
  | { t: 'list'; ordered: boolean; start: number; items: ListItem[] }
  | { t: 'table'; head: string[]; align: ('left' | 'right' | 'center' | undefined)[]; rows: string[][] }
  | { t: 'hr' };

const LIST_RE = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;

function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = '', inCode = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '`') inCode = !inCode;
    if (c === '\\' && s[i + 1] === '|') { cur += '|'; i++; continue; }
    if (c === '|' && !inCode) { cells.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  cells.push(cur.trim());
  return cells;
}

export function parseBlocks(src: string, ids: Map<string, number> = new Map()): Block[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;
  const isBlank = (l: string) => /^\s*$/.test(l);
  while (i < lines.length) {
    const line = lines[i];
    if (isBlank(line)) { i++; continue; }
    const fence = /^\s*(```+|~~~+)\s*([\w+-]*)/.exec(line);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i++]);
      i++;
      blocks.push({ t: 'code', lang: fence[2], text: body.join('\n') });
      continue;
    }
    const h = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (h) {
      let id = slugify(h[2]);
      const seen = ids.get(id) ?? 0;
      ids.set(id, seen + 1);
      if (seen) id = `${id}-${seen}`;
      blocks.push({ t: 'h', level: h[1].length, text: h[2], id });
      i++; continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { blocks.push({ t: 'hr' }); i++; continue; }
    if (/^\s*>/.test(line)) {
      const body: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ''));
      blocks.push({ t: 'quote', blocks: parseBlocks(body.join('\n'), ids) });
      continue;
    }
    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1])) {
      const head = splitRow(line);
      const align = splitRow(lines[i + 1]).map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : undefined));
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes('|') && !isBlank(lines[i])) rows.push(splitRow(lines[i++]));
      blocks.push({ t: 'table', head, align, rows });
      continue;
    }
    const lm = LIST_RE.exec(line);
    if (lm) {
      const baseIndent = lm[1].length;
      const ordered = /\d/.test(lm[2]);
      const items: ListItem[] = [];
      while (i < lines.length) {
        const l = lines[i];
        const m = LIST_RE.exec(l);
        if (m && m[1].length === baseIndent && /\d/.test(m[2]) === ordered) {
          items.push({ text: [m[3]], children: [] });
          i++;
          // continuation lines and nested content (indented more than the marker)
          const nested: string[] = [];
          while (i < lines.length) {
            const nl = lines[i];
            if (isBlank(nl)) {
              const next = lines[i + 1];
              if (next !== undefined && (next.length - next.trimStart().length) > baseIndent) { nested.push(''); i++; continue; }
              break;
            }
            const ind = nl.length - nl.trimStart().length;
            if (ind <= baseIndent) break;
            nested.push(nl.slice(Math.min(ind, baseIndent + 2)));
            i++;
          }
          if (nested.length) {
            const firstNested = nested.findIndex((x) => LIST_RE.test(x) || /^\s*(```|>|\|)/.test(x) || x === '');
            const cont = firstNested === -1 ? nested : nested.slice(0, firstNested);
            items[items.length - 1].text.push(...cont.map((x) => x.trim()));
            if (firstNested !== -1) items[items.length - 1].children = parseBlocks(nested.slice(firstNested).join('\n'), ids);
          }
          continue;
        }
        break;
      }
      blocks.push({ t: 'list', ordered, start: ordered ? parseInt(lm[2], 10) : 1, items });
      continue;
    }
    // paragraph: until blank line or another block start
    const para: string[] = [];
    while (i < lines.length && !isBlank(lines[i]) && !/^(#{1,6})\s/.test(lines[i]) && !/^\s*(```|~~~|>)/.test(lines[i]) && !(para.length && LIST_RE.test(lines[i]))) para.push(lines[i++].trim());
    blocks.push({ t: 'p', text: para.join(' ') });
  }
  return blocks;
}

function renderBlocks(blocks: Block[], links: LinkResolver, key: string): ReactNode[] {
  return blocks.map((b, n) => {
    const k = `${key}.${n}`;
    switch (b.t) {
      case 'h': {
        const H = `h${Math.min(6, b.level + 1)}` as 'h2';
        return <H key={k} id={b.id}>{renderInline(b.text, links, k)}</H>;
      }
      case 'p': return <p key={k}>{renderInline(b.text, links, k)}</p>;
      case 'hr': return <hr key={k} />;
      case 'quote': return <blockquote key={k}>{renderBlocks(b.blocks, links, k)}</blockquote>;
      case 'code': return <pre key={k} className="md-code" data-lang={b.lang || undefined}><code>{b.text}</code></pre>;
      case 'table': return (
        <div key={k} className="md-table"><table className="table">
          <thead><tr>{b.head.map((c, j) => <th key={j} scope="col" style={{ textAlign: b.align[j] }}>{renderInline(c, links, `${k}h${j}`)}</th>)}</tr></thead>
          <tbody>{b.rows.map((r, ri) => <tr key={ri}>{b.head.map((_, j) => <td key={j} style={{ textAlign: b.align[j] }}>{renderInline(r[j] ?? '', links, `${k}r${ri}c${j}`)}</td>)}</tr>)}</tbody>
        </table></div>
      );
      case 'list': {
        const items = b.items.map((it, j) => <li key={j}>{renderInline(it.text.join(' '), links, `${k}l${j}`)}{it.children.length > 0 && renderBlocks(it.children, links, `${k}l${j}c`)}</li>);
        return b.ordered ? <ol key={k} start={b.start !== 1 ? b.start : undefined}>{items}</ol> : <ul key={k}>{items}</ul>;
      }
    }
  });
}

export interface Heading { level: number; text: string; id: string }

/** Parse once; returns rendered nodes and the heading outline (for a table of contents). */
export function renderMarkdown(src: string, links: LinkResolver = defaultLinks): { nodes: ReactNode; headings: Heading[] } {
  const blocks = parseBlocks(src);
  const headings: Heading[] = [];
  const walk = (bs: Block[]) => { for (const b of bs) { if (b.t === 'h') headings.push({ level: b.level, text: b.text.replace(/[`*_]/g, ''), id: b.id }); else if (b.t === 'quote') walk(b.blocks); } };
  walk(blocks);
  return { nodes: <Fragment>{renderBlocks(blocks, links, 'md')}</Fragment>, headings };
}
