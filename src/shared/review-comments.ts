/** Comments you leave on lines of a session's diff, and the file and note that carry them to its agent. */
export interface ReviewComment {
  path: string
  /** Line number in the new file, or in the old one for a removed line. */
  line: number
  side: 'new' | 'old'
  /** The line commented on, so the agent finds it after the file has moved on. */
  code: string
  text: string
}

export const REVIEW_FILE = '.agentdeck-review.md'
export const MAX_COMMENTS = 100

const oneLine = (s: string) => s.replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]+/g, ' ').trim()
/** Your text keeps its lines; other control characters go. */
const prose = (s: string) => s.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '').trim()

/** What came from the window, checked: unusable entries are dropped. */
export function cleanComments(raw: unknown): ReviewComment[] {
  if (!Array.isArray(raw)) return []
  return raw.slice(0, MAX_COMMENTS).flatMap((c: Partial<ReviewComment> | null) => {
    const text = typeof c?.text === 'string' ? prose(c.text).slice(0, 4000) : ''
    const path = typeof c?.path === 'string' ? oneLine(c.path) : ''
    if (!text || !path || !Number.isInteger(c?.line)) return []
    return [{ path, line: c!.line as number, side: c!.side === 'old' ? ('old' as const) : ('new' as const), code: oneLine(String(c!.code ?? '')).slice(0, 300), text }]
  })
}

/** The quoted line is indented, so nothing in it reads as a heading or closes a block. */
export function reviewFile(comments: ReviewComment[]): string {
  const items = comments.map(
    (c, i) => `## ${i + 1}. ${c.path}, line ${c.line}${c.side === 'old' ? ' (removed line)' : ''}\n\n    ${c.code}\n\n${c.text}\n`
  )
  return `# Review comments on your changes\n\nAddress each one. If you disagree with one, say why instead of changing it.\n\n${items.join('\n')}`
}

export const reviewNote = (n: number) =>
  `AgentDeck: I left ${n === 1 ? 'a review comment' : `${n} review comments`} on your changes in ${REVIEW_FILE}. Read it, address ${n === 1 ? 'it' : 'each one'}, and say what you changed.`
