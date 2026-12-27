// Suggested lessons and the decision history, shared by the REST routes (core.mjs) and the MCP tools (mcp.mjs).
// Same rules as src/shared/review.ts: keep the two in step.
import { randomUUID } from 'node:crypto'

const wordsOf = (s) => (String(s).toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []).filter((w) => !['a', 'an', 'the'].includes(w))
const CHANGES_MEANING = /\d|^(not|no|never|without|only|except|dont|don|doesn|isn|cannot|can|t|לא|אל|בלי|רק)$/
export const norm = (s) => String(s).replace(/\s+/g, ' ').trim().toLowerCase()

/** Whether a new lesson says nothing an existing one does not (src/shared/review.ts has the same rule and explains it). */
export function sameLesson(candidate, existing) {
  const a = wordsOf(candidate)
  const b = wordsOf(existing)
  if (!a.length || !b.length) return norm(candidate) === norm(existing)
  if (a.length < 8 ? a.length !== b.length : a.length < b.length * 0.9) return false
  let i = 0
  const left = []
  for (const w of b) {
    if (w === a[i]) i++
    else left.push(w)
  }
  return i === a.length && !left.some((w) => CHANGES_MEANING.test(w))
}

/**
 * One entry of the history, as a statement. id: given for entries from a client (re-sending one is harmless), made here otherwise.
 * lesson: written only while that lesson is still as it was read, for an entry that goes with a change to it.
 */
export function historyEntry(e, lesson) {
  const values = [e.id ?? randomUUID(), e.repo, e.kind, e.subject, e.text ?? '', e.before ?? null, e.actor, e.by, e.agent ?? null, e.session ?? null, e.at ?? new Date().toISOString()]
  const columns = 'insert into decisions (id, repo, kind, subject, text, before_text, actor, actor_type, agent, session, created_at)'
  const entry = '$1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10, least($11::timestamptz, now())'
  if (!lesson) return [`${columns} values (${entry}) on conflict (id) do nothing`, values]
  return [`${columns} select ${entry} where exists (select 1 from learnings where id = $12 and text = $13 and status is not distinct from $14)`, [...values, lesson.id, lesson.text, lesson.status]]
}

export async function record(db, e) {
  await db.query(...historyEntry(e))
}

/**
 * Whether a suggestion is taken: 'ok', or why not. 'rejected': a person rejected or removed the same lesson.
 * 'duplicate': it is saved or waiting already. There is no limit on how many an agent suggests.
 */
export async function verdict(db, { id, repo, text }) {
  const { rows } = await db.query('select text, status from learnings where repo = $1 and id <> $2 order by created_at desc limit 5000', [repo, id])
  const same = rows.filter((r) => sameLesson(text, r.text))
  if (same.some((r) => r.status === 'rejected')) return 'rejected'
  return same.length ? 'duplicate' : 'ok'
}

export const decisionRow = (r) => ({
  id: r.id,
  repo: r.repo,
  kind: r.kind,
  subject: r.subject,
  text: r.text,
  ...(r.before_text ? { before: r.before_text } : {}),
  actor: r.actor,
  by: r.actor_type,
  ...(r.agent ? { agent: r.agent } : {}),
  ...(r.session ? { session: r.session } : {}),
  at: r.created_at.toISOString()
})
