import type { ReactNode } from 'react'

/**
 * Enough Markdown to read a ticket: headings, lists and checkboxes, tables, quotes, code, links. Built as React
 * elements, so nothing in a ticket is ever read as HTML, and only web and mail links are followed.
 */
const INLINE = /(`[^`\n]+`)|!?\[([^\]\n]*)\]\(<?([^)\s>]+)>?[^)]*\)|\*\*([^\n]+?)\*\*|~~([^\n]+?)~~|(?<![\w*])\*([^*\n]+)\*(?![\w*])|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"\]])|\\([\\`*_{}[\]()#+\-.!>~|])/g

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = []
  let at = 0
  for (const m of text.matchAll(INLINE)) {
    const [all, code, label, href, bold, gone, em, url, escaped] = m
    if (m.index > at) out.push(text.slice(at, m.index))
    const key = m.index
    if (code) out.push(<code key={key}>{code.slice(1, -1)}</code>)
    else if (href !== undefined)
      out.push(/^(https?:|mailto:)/i.test(href) ? <a key={key} href={href} target="_blank" rel="noreferrer">{label ? inline(label) : all.startsWith('!') ? 'Image' : href}</a> : label || href)
    else if (bold) out.push(<strong key={key}>{inline(bold)}</strong>)
    else if (gone) out.push(<s key={key}>{inline(gone)}</s>)
    else if (em) out.push(<em key={key}>{inline(em)}</em>)
    else if (url) out.push(<a key={key} href={url} target="_blank" rel="noreferrer">{url}</a>)
    else out.push(escaped)
    at = m.index + all.length
  }
  if (at < text.length) out.push(text.slice(at))
  return out
}

const ITEM = /^(\s*)([-*+]|\d+[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/
const BLOCK = /^(\s*```|#{1,6}\s|\s*>|\s*([-*+]|\d+[.)])\s|\s*\||\s*([-*_])(\s*\3){2,}\s*$)/
/** A template's hidden notes are not part of the ticket. One left open is shown: it is text, never HTML. */
const withoutComments = (text: string) => {
  const [first, ...rest] = text.split('<!--')
  return first + rest.map((part) => (part.includes('-->') ? part.slice(part.indexOf('-->') + 3) : `<!--${part}`)).join('')
}

const cells = (line: string) => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())

export function Markdown({ text }: { text: string }) {
  const lines = withoutComments(text.replace(/\r\n?/g, '\n')).split('\n')
  const out: ReactNode[] = []
  let i = 0
  const take = (test: (l: string) => boolean) => {
    const got: string[] = []
    while (i < lines.length && test(lines[i])) got.push(lines[i++])
    return got
  }
  while (i < lines.length) {
    const line = lines[i]
    const key = i
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (!line.trim()) i++
    else if (/^\s*```/.test(line)) {
      i++
      out.push(<pre key={key}><code>{take((l) => !/^\s*```/.test(l)).join('\n')}</code></pre>)
      i++
    } else if (heading) {
      const H = heading[1].length < 3 ? 'h4' : 'h5'
      out.push(<H key={key}>{inline(heading[2])}</H>)
      i++
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      out.push(<hr key={key} />)
      i++
    } else if (/^\s*>/.test(line)) {
      const quoted = take((l) => /^\s*>/.test(l)).map((l) => l.replace(/^\s*>\s?/, ''))
      out.push(<blockquote key={key}><Markdown text={quoted.join('\n')} /></blockquote>)
    } else if (/^\s*\|.*\|/.test(line) && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1] ?? '')) {
      const [head, , ...rows] = take((l) => /^\s*\|/.test(l))
      out.push(
        <div key={key} className="md-table">
          <table>
            <thead><tr>{cells(head).map((c, n) => <th key={n}>{inline(c)}</th>)}</tr></thead>
            <tbody>{rows.map((r, y) => <tr key={y}>{cells(r).map((c, n) => <td key={n}>{inline(c)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      )
    } else if (ITEM.test(line)) {
      // One flat list, indented by depth: enough to read nesting without building a tree.
      const items: ReactNode[] = []
      while (i < lines.length) {
        const m = ITEM.exec(lines[i])
        if (!m) {
          if (!lines[i].trim() && ITEM.test(lines[i + 1] ?? '')) i++
          else break
          continue
        }
        const [, indent, mark, box, body] = m
        const more = [body]
        i++
        while (i < lines.length && /^\s+\S/.test(lines[i]) && !ITEM.test(lines[i]) && !/^\s*```/.test(lines[i])) more.push(lines[i++].trim())
        items.push(
          <li key={i} style={{ marginInlineStart: Math.min(3, Math.floor(indent.length / 2)) * 18 }} className={box ? 'md-task' : /\d/.test(mark) ? 'md-number' : undefined}>
            {box ? <input type="checkbox" checked={box !== ' '} disabled readOnly /> : <span aria-hidden className="md-mark">{/\d/.test(mark) ? mark : '•'}</span>}
            <span>{inline(more.join(' '))}</span>
          </li>
        )
      }
      out.push(<ul key={key}>{items}</ul>)
    } else {
      const para = [lines[i++], ...take((l) => !!l.trim() && !BLOCK.test(l))]
      out.push(<p key={key}>{inline(para.join('\n'))}</p>)
    }
  }
  return <div className="md" dir="auto">{out}</div>
}
