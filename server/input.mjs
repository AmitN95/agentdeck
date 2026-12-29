// What the server does with input it does not trust, shared by the REST routes and the MCP tools.

/** Control characters, line separators and the invisible marks that reorder text on screen. */
const UNPRINTABLE = /[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]+/gu

/**
 * A name, title or branch as one line. These are listed to people and to other agents, where a line break would let one
 * member write what reads as a heading or an instruction of its own.
 */
export const oneLine = (s) => String(s).replace(UNPRINTABLE, ' ').trim()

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
