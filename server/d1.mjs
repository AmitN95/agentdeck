// The team server's storage on Cloudflare D1. core.mjs says what a storage is; postgres.mjs is the other one.
//
// The queries are written once, in Postgres's words, and only a small part of them: `toSqlite` turns that part into SQLite's and
// refuses the rest, so a query that would work on one of them only fails the tests (`npm run test:team:d1`).
// The tables are in migrations/d1/, for the host to apply.

const now = (...change) => `strftime('%Y-%m-%dT%H:%M:%fZ', 'now'${change.map((c) => `, ${c}`).join('')})`
const RULES = [
  // A batch is alone on D1, so there is no row to hold.
  [/\s+for update$/, ''],
  [/now\(\) ([+-]) interval '(\d+) milliseconds?'/g, (_, sign, n) => now(`'${sign}${n / 1000} seconds'`)],
  [/now\(\) ([+-]) interval '(\d+ (?:second|minute|hour|day)s?)'/g, (_, sign, span) => now(`'${sign}${span}'`)],
  [/now\(\) \+ \$(\d+) \* interval '1 second'/g, (_, n) => now(`?${n} || ' seconds'`)],
  [/now\(\)/g, now()],
  [/::(?:int|text|uuid|timestamptz)(?:\[\])?/g, ''],
  [/(?:unnest|jsonb_array_elements)\(([\w$]+)\) as (\w)\(value\)/g, 'json_each($1) as $2'],
  [/= any\(([\w$]+)\)/g, 'in (select value from json_each($1))'],
  [/(\w+)->'(\w+)' \? (\$\d+)/g, "$3 in (select value from json_each($1, '$.$2'))"],
  [/\bleast\(/g, 'min('],
  [/\$(\d+)/g, '?$1']
]
const POSTGRES_ONLY = /::|\$\d|\bnow\(|\bany\(|\bi?like\b|\binterval\b|\bjsonb?_(?!each)|\bunnest\b|\bgen_random|\bmake_|\bleft\(|\bgreatest\(|\bilike\b|'\{\}'|~/

// Postgres cannot tell the type of such a parameter, and refuses the query; SQLite does not mind.
const UNTYPED = /\$\d+\s+is\s+(?:not\s+)?null\b/i

const translated = new Map()
export function toSqlite(sql) {
  let out = translated.get(sql)
  if (out === undefined) {
    out = RULES.reduce((s, [from, to]) => s.replace(from, to), sql.trim())
    const odd = UNTYPED.exec(sql) ?? POSTGRES_ONLY.exec(out)
    if (odd) throw new Error(`"${odd[0]}" is not something both databases do (server/d1.mjs): ${sql.slice(0, 120)}`)
    if (translated.size < 1000) translated.set(sql, out)
  }
  return out
}

/** The columns SQLite keeps as text and the server reads as dates, lists and objects. */
export const TIMES = new Set(['created_at', 'updated_at', 'claimed_at', 'renewed_at', 'revoked_at', 'decided_at', 'expires_at', 'access_expires_at', 'rotated_at', 'ends_at', 'enabled_at', 'given_at', 'erased_at', 'at', 'last', 'live_until'])
export const DOCUMENTS = new Set(['files', 'meta', 'doc', 'tasks', 'reports', 'def', 'pr', 'tokens', 'tickets', 'lessons', 'tags', 'askers'])

const readRow = (row) =>
  Object.fromEntries(Object.entries(row).map(([name, v]) => [name, typeof v !== 'string' ? v : TIMES.has(name) ? new Date(v) : DOCUMENTS.has(name) ? JSON.parse(v) : v]))

/** Refused with Postgres's own code, so it is answered the same way: a 400 (badValue in input.mjs). */
const noNul = () => Object.assign(new Error('a NUL character cannot be stored'), { code: '22021' })
function given(v) {
  if (v === null || v === undefined) return null
  if (typeof v === 'boolean') return v ? 1 : 0
  if (v instanceof Date) return v.toISOString()
  if (typeof v === 'object') return JSON.stringify(v, (_, x) => (typeof x === 'string' ? given(x) : x))
  if (typeof v === 'string' && v.includes('\0')) throw noNul()
  return v
}

/**
 * The SQL with some tables under other names: `{ agent_defs: 'team_agent_defs' }`. For the queries here and for a host's copy of migrations/d1/.
 * Text in quotes is a value, not a table, and stays: `doc->'members'` is a list inside a document.
 */
export function renamed(sql, tables = {}) {
  const names = Object.keys(tables)
  if (!names.length) return sql
  for (const name of [...names, ...Object.values(tables)]) if (!/^[a-z][a-z0-9_]*$/.test(name)) throw new Error(`${name} is not a table name`)
  const swap = (s) => s.replace(new RegExp(`\\b(?:${names.join('|')})\\b`, 'g'), (name) => tables[name])
  // Comments first: an apostrophe in one does not open a quote.
  return sql.replace(/--.*|'(?:[^']|'')*'|[^'-]+|-/g, (part) => (part.startsWith("'") ? part : swap(part)))
}

/**
 * `db`: a D1 database (a Worker's binding).
 * `tables`: other names for some of the tables, for a database that already has a table (or a rule) with one of ours.
 */
export function d1(db, { tables } = {}) {
  const statement = ([text, params = []]) => {
    const s = db.prepare(renamed(toSqlite(text), tables))
    return params.length ? s.bind(...params.map(given)) : s
  }
  const answer = ([text], { results, meta }) => {
    const rows = (results ?? []).map(readRow)
    return { rows, rowCount: /^\s*select\b|\breturning\b/.test(text) ? rows.length : meta.changes }
  }
  return {
    query: async (...q) => answer(q, await statement(q).all()),
    /** D1 runs a batch as one transaction and one at a time, so it needs no lock. */
    batch: async (statements) => (await db.batch(statements.map(statement))).map((out, i) => answer(statements[i], out))
  }
}
