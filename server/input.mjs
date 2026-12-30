// What the server does with input it does not trust, shared by the REST routes and the MCP tools.
import { Buffer } from 'node:buffer'

/**
 * Characters that show nothing: a text can carry whole sentences in them that an agent reads and a person approving it does
 * not see. The rule is the app's too (src/shared/lessons.ts).
 */
const UNSEEN = /[\u00ad\u034f\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b\u202a-\u202e\u2060-\u206f\u2800\u3164\ufe00-\ufe0d\ufeff\uffa0\ufff0-\ufffb\u{1bca0}-\u{1bca3}\u{1d173}-\u{1d17a}\u{e0000}-\u{e0fff}]/gu
/**
 * Marks that writing needs, and only where it needs them: a joiner inside an emoji or a word of a script that joins, a
 * direction mark beside right-to-left text, the mark that makes a character an emoji. A row of them, or one between Latin
 * letters, is hiding something.
 */
const MISPLACED = /(?<=^|[\p{ASCII}\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{P}\p{Z}\u061c\u200c-\u200f])[\u200c\u200d]|(?<=[\u061c\u200c-\u200f])[\u061c\u200e\u200f]|(?<=\p{Script=Latin})[\u061c\u200e\u200f](?=[\u061c\u200c-\u200f]*\p{Script=Latin})|(?<!\p{Emoji})[\ufe0e\ufe0f]/gu
const seen = (s) => s.replace(UNSEEN, '').replace(MISPLACED, '')

/** Text with nothing a person approving it could not see: characters with no shape go, odd line breaks become ones. */
export const visible = (s) => seen(String(s)).replace(/[\u2028\u2029]/g, '\n')

/** Says where a text holds characters nobody can see, for what is kept exactly as sent (files, commands). Null when it holds none. */
export function hiddenIn(text, name) {
  // A byte order mark at the start of a file is how some editors save it.
  const s = text.startsWith('\ufeff') ? text.slice(1) : text
  if (seen(s) === s) return null
  const at = [...s.matchAll(UNSEEN), ...s.matchAll(MISPLACED)].sort((a, b) => a.index - b.index)
  const code = at[0][0].codePointAt(0).toString(16).toUpperCase().padStart(4, '0')
  return `${name}: ${at.length} hidden ${at.length === 1 ? 'character' : 'characters'} (the first is U+${code}, on line ${s.slice(0, at[0].index).split('\n').length}). Whoever approves it could not see them: take them out`
}

/** The first `max` characters, never ending in half of one: a database refuses that. */
export function cut(s, max) {
  const out = s.slice(0, max)
  return /[\ud800-\udbff]$/.test(out) ? out.slice(0, -1) : out
}

/** How much more than allowed is read and thrown away, so that the sender gets to hear why. */
const DRAIN = 16_000_000

/** A request's body, or null when it is longer than `max`. Leaving the loop early would close the connection before the answer. */
export async function readBody(req, max) {
  // Too long even to throw away: nobody waits for that.
  if (Number(req.headers?.['content-length']) > max + DRAIN) return null
  let size = 0
  let chunks = []
  for await (const c of req) {
    size += c.length
    if (size > max) chunks = []
    else chunks.push(c)
    if (size > max + DRAIN) break
  }
  return size > max ? null : Buffer.concat(chunks).toString('utf8')
}

/** Control characters, line separators and the invisible marks that reorder text on screen. */
const UNPRINTABLE = /[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]+/gu

/**
 * A name, title or branch as one line. These are listed to people and to other agents, where a line break would let one
 * member write what reads as a heading or an instruction of its own.
 */
export const oneLine = (s) => seen(String(s).replace(UNPRINTABLE, ' ')).trim()

/** The request's address, or null when it is not one (`GET //[` must answer 400, not stop the server). */
export function requestUrl(raw) {
  try {
    return new URL(raw, 'http://x')
  } catch {
    return null
  }
}

/** A value the database cannot store (a date it cannot read, a NUL byte, a bad id): Postgres error class 22. */
export const badValue = (e) => typeof e?.code === 'string' && e.code.startsWith('22')

/** Whether two of these file paths land on the same place: the same name in another case, or a file that is also a folder. */
export function pathsClash(paths) {
  const lower = paths.map((p) => p.toLowerCase())
  if (new Set(lower).size !== lower.length) return true
  return lower.some((p) => lower.some((q) => q.startsWith(`${p}/`)))
}

/** A document as text for the database. Postgres keeps no NUL character in one, so it is refused here and every storage answers the same. */
export const stored = (doc) =>
  JSON.stringify(doc, (key, v) => {
    if (key.includes('\0') || (typeof v === 'string' && v.includes('\0'))) throw Object.assign(new Error('a NUL character cannot be stored'), { code: '22P05' })
    return v
  })

/**
 * A shell, or `source`, handed what curl or wget fetched (process substitution, `-c "$(…)"`, a here-string). Every
 * repeated part begins with a character the part before it cannot take, so the time grows with the text's length.
 */
const RUNS_FETCHED = /(?:(?:^|[\s;&|(`/])(?:ba|z|da|k)?sh(?:[ \t]+-[\w=-]*)*|(?:^|[;&|({`])[ \t]*(?:source|\.))[ \t]+(?:(?:<[ \t]*)?<\(|(?:<<<[ \t]*)?["']?\$\()[ \t]*(?:sudo[ \t]+)?(?:curl|wget)\b/m

/**
 * The plain ways to download code and run it: a download piped into a shell, or handed to one. A help for whoever
 * approves a command, not a guarantee: a script can do the same in ways no list names. Read pipe by pipe, so the time it
 * takes grows with the text's length, not its square.
 */
export function downloadsAndRuns(content) {
  if (/\beval\s+"?\$\((curl|wget)/.test(content) || RUNS_FETCHED.test(content)) return true
  const parts = content.split('|')
  const intoShell = /^\s*(sudo\s+)?(ba|z)?sh\b/
  const lastLine = (part) => part.slice(part.lastIndexOf('\n') + 1)
  return parts.some((part, i) => i > 0 && intoShell.test(part) && /curl|wget/.test(lastLine(parts[i - 1])))
}

/** An address without its trailing slashes. A loop, not a regular expression: the address can come from a request. */
export function noSlash(url) {
  let end = url.length
  while (end && url[end - 1] === '/') end--
  return url.slice(0, end)
}
