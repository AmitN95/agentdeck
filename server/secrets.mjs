// The plain shapes of keys and passwords, refused in anything shared with a team. A help, not a guarantee: a secret in
// no known shape gets through. The app uses the same list before it sends (see src/main/knowledge/note.ts).

/** [shape, what to call it]. The message names the kind, never the text that matched. */
const SHAPES = [
  [/-----BEGIN [A-Z ]{0,30}PRIVATE KEY-----/, 'a private key'],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/, 'an AWS access key'],
  [/aws_secret_access_key\s*[=:]\s*["']?[A-Za-z0-9/+]{30}/i, 'an AWS secret key'],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}/, 'a GitHub token'],
  [/\bgithub_pat_[A-Za-z0-9_]{30,}/, 'a GitHub token'],
  // A capital or a digit early on: "sk-learn-pipeline-for-the-model" is a name.
  [/\bsk-(?=[a-z_-]{0,30}[A-Z0-9])[A-Za-z0-9_-]{20,}/, 'an API key'],
  [/\bglpat-[A-Za-z0-9_-]{20}/, 'a GitLab token'],
  [/\bnpm_[A-Za-z0-9]{36}/, 'an npm token'],
  // The path alone: it is what carries the secret, and it is looked for anywhere in a text.
  [/\/services\/T[A-Za-z0-9]{6,}\/B[A-Za-z0-9]{6,}\/[A-Za-z0-9]{20,}/, 'a Slack webhook'],
  [/\bBearer (?=[A-Za-z._~+/-]{0,60}\d)[A-Za-z0-9._~+/-]{25,}/, 'an access token'],
  [/\b[sr]k_live_[A-Za-z0-9]{16}/, 'a live payment key'],
  [/\bAIza[0-9A-Za-z_-]{35}/, 'a Google API key'],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/, 'a Slack token'],
  [/\bfigd_[A-Za-z0-9_-]{20}/, 'a Figma token'],
  // Begins only where a run of token characters begins: trying again at every "eyJ" inside one takes minutes on a large text.
  [/(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\./, 'a JWT'],
  [/\badk1_[A-Za-z0-9_-]{20}/, 'an access key'],
  // A capital somewhere, so that an ordinary snake_case name is not taken for a token.
  [/\b(?:agent|feed|access|refresh)_(?=[a-z0-9_-]{0,31}[A-Z])[A-Za-z0-9_-]{32}/, 'an access token'],
  // This server's own: access, invite, board, notification and refresh tokens.
  [/\b(?:at|inv|adb|adl|ntf)_(?=[a-z0-9_-]{0,42}[A-Z])[A-Za-z0-9_-]{43}/, 'an AgentDeck token'],
  [/\brt_[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}/, 'an AgentDeck token'],
  // Not a placeholder, and not the throwaway database on this computer.
  [/\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s/:@]+:(?!\$|<|\{|\*|(?:password|pass|secret|xxx+)@)[^\s/@]+@(?!localhost\b|127\.0\.0\.1\b)/i, 'an address with a password in it']
]
// Also as part of a longer name (CLIENT_SECRET, SECRET_KEY, DB_PASSWORD). The value is taken whole and what follows it is
// looked at afterwards: a lookahead here would make the match start again at every name inside a long run, for minutes.
const ASSIGNED = /(?<![A-Za-z0-9])(?:password|passwd|secret|token|api[_-]?key|private[_-]?key)(?:[_-][A-Za-z0-9]{1,20}){0,3}["']?\s*[:=]\s*["']?([A-Za-z0-9+/=_-]{16,})/gi
/** A call or a property after it: that was code, not a value. */
const CODE = /^(?:\(|\[|\.[A-Za-z_])/
/** An id is not a password, whatever the field is called. */
const AN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** What in the text looks like a secret ("a GitHub token"), or null. */
export function findSecret(text) {
  for (const [shape, what] of SHAPES) if (shape.test(text)) return what
  for (const m of text.matchAll(ASSIGNED)) {
    const end = m.index + m[0].length
    if (/\d/.test(m[1]) && /[A-Za-z]/.test(m[1]) && !AN_ID.test(m[1]) && !CODE.test(text.slice(end, end + 2))) return 'a password or token'
  }
  return null
}

/** A git remote often carries the CI's own token. Only host, owner and name are kept of it, so that part is not looked at. */
const withoutSignIn = (url) => url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^\s/]*@/i, '$1')

/**
 * The same over everything in a request: every text in it, and every name of a field. `{ field, what }`, or null.
 * `remotes`: the caller keeps only the repository's name from a "repo", so the sign-in part of its URL is not looked at.
 */
export function secretIn(value, { remotes = false } = {}, field = '', depth = 0) {
  if (typeof value === 'string') {
    const what = findSecret(remotes && field === 'repo' ? withoutSignIn(value) : value)
    return what ? { field, what } : null
  }
  if (!value || typeof value !== 'object') return null
  // Nothing the app or an agent sends is this deep, so what is cannot be read and is not kept.
  if (depth > 20) return { field: '', what: 'something nested too deeply to check' }
  for (const [name, inner] of Object.entries(value)) {
    const found = findSecret(name) ? { field: '', what: findSecret(name) } : secretIn(inner, { remotes }, Array.isArray(value) ? field : name, depth + 1)
    if (found) return found
  }
  return null
}

/** What a person or an agent reads when it is refused. */
export const secretMessage = ({ field, what }) =>
  `${/^[\w-]{1,40}$/.test(field) ? `"${field}"` : 'This'} looks like it holds ${what}. Take it out and send it again: keys and passwords are not stored for the team.`
