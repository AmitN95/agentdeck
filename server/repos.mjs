// Which repositories a team accepts. A rule is 'host/owner/name' (one repository) or 'host/owner/*' (every repository
// of that owner), in the same lowercase form as the app's repo keys. No rules means any repository.
import { normalizeRepo } from './mcp.mjs'

const PART = '[a-z0-9][a-z0-9._-]*'
const RULE = new RegExp(`^${PART}(/${PART})+(/\\*)?$`)

/** A rule from what an admin typed (a remote URL, host/owner/name or host/owner/*), or null if it is not one. */
export function normalizeRule(input) {
  const raw = String(input ?? '').trim()
  const wild = /\/\*$/.test(raw)
  const base = normalizeRepo(wild ? raw.slice(0, -2) : raw)
  const rule = wild ? `${base}/*` : base
  if (rule.length > 300 || !RULE.test(rule)) return null
  // host/owner/name needs at least three parts; host/owner/* at least two before the star.
  const parts = base.split('/').length
  return parts >= (wild ? 2 : 3) ? rule : null
}

/** Whether one of these rules is about a repo key. No rules: none is. */
export function covers(rules, key) {
  const k = normalizeRepo(key)
  return rules.some((r) => (r.endsWith('/*') ? k.startsWith(r.slice(0, -1)) && k.length > r.length - 1 : k === r))
}

/** Whether a repo key is accepted by a team's rules. No rules means any repository. */
export const accepts = (rules, key) => !rules.length || covers(rules, key)

/** What a team's rules and a person's own both cover. An empty team list is any repository; an empty list of a person's own is none. */
export function both(team, own) {
  if (!team.length) return own
  const inside = (rule, by) => (rule.endsWith('/*') ? by.some((b) => b.endsWith('/*') && rule.startsWith(b.slice(0, -1))) : covers(by, rule))
  return [...new Set([...own.filter((r) => inside(r, team)), ...team.filter((r) => inside(r, own))])].sort()
}

/**
 * SQL: whether `repo` is under the rules in parameter `$n` and the two after it, whose values are `ruleValues`. A query about
 * several repositories is one fixed text with this in it, the same whoever asks: what somebody sees is only ever a value.
 * Repo keys are compared in lowercase, as `covers` does: a row holds the key as it was sent.
 * A function declaration and not a constant, because mcp.mjs, which this file imports, uses it while it loads.
 */
export function inRules(n) {
  return `($${n} or lower(repo) = any($${n + 1}) or exists (select 1 from unnest($${n + 2}::text[]) as o(value) where substr(lower(repo), 1, length(o.value)) = o.value and length(repo) > length(o.value)))`
}

/** Rules as the three values `inRules` reads: whether it is every repository (null), exact repo keys, and what the keys of an owner rule start with ('host/owner/'). */
export function ruleValues(rules) {
  const own = rules ?? []
  return [rules === null, own.filter((r) => !r.endsWith('/*')), own.filter((r) => r.endsWith('/*')).map((r) => r.slice(0, -1))]
}

/** The rules, read from the database and kept for a few seconds (several server instances may share one database). */
export class RepoRules {
  constructor(pool, ttl = 5_000) {
    this.pool = pool
    this.ttl = ttl
    this.cached = null
    this.at = 0
  }

  async list() {
    if (!this.cached || Date.now() - this.at > this.ttl) {
      const { rows } = await this.pool.query('select pattern from repo_rules order by pattern')
      this.cached = rows.map((r) => r.pattern)
      this.at = Date.now()
    }
    return this.cached
  }

  forget() {
    this.cached = null
  }

  async accepts(key) {
    return accepts(await this.list(), key)
  }
}

export const refusal = (key) =>
  `this team accepts only the repositories its admin listed, and ${normalizeRepo(key)} is not one of them`

export const notYours = (key) => `you have no access to ${normalizeRepo(key)} in this team; ask one of its admins`

/** What GET /v1/repos answers somebody with no repository: no repo key has a capital letter, and to the app an empty list means any. */
export const NOTHING = 'None yet'
