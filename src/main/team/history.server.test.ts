// @vitest-environment node
// Activity history kept only so long, when whoever runs the server asks for that (HISTORY_DAYS).
import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
// @ts-expect-error: the server is plain JavaScript
import { teamServer } from '../../../server/core.mjs'
// @ts-expect-error: the server is plain JavaScript
import { d1 } from '../../../server/d1.mjs'
// @ts-expect-error: the server is plain JavaScript
import { historyDaysOf } from '../../../server/work.mjs'
// @ts-expect-error: a test helper in plain JavaScript
import { openD1 } from '../../../scripts/team-test/d1.mjs'

const OWNER = 'o'.repeat(40)
const REPO = 'github.com/acme/shop'
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()

async function filled(options: object) {
  const pool = d1(openD1())
  const server = teamServer({ pool, adminTokens: [OWNER], ...options })
  const get = async (path: string) => (await (await server.fetch(new Request(`https://team.test${path}`, { headers: { authorization: `Bearer ${OWNER}` } }), {})).json()) as any
  const lesson = randomUUID()
  await pool.query("insert into learnings (id, repo, text, author, session, agent, created_at) values ($1, $2, 'keep me', 'a', 's', 'claude', $3)", [lesson, REPO, ago(400)])
  await pool.query("insert into decisions (id, repo, kind, subject, actor, actor_type, created_at) values ($1, $2, 'saved', $3, 'a', 'person', $4)", [randomUUID(), REPO, lesson, ago(400)])
  await pool.query("insert into members (id, name, token_hash, created_at) values ($1, 'Dana', 'h', $2)", [randomUUID(), ago(400)])
  await pool.query("insert into team_queues (id, owner, doc, updated_at) values ('q', 'admin', $2, $1)", [ago(400), '{}'])
  for (const [session, days, mark, kept] of [['recent', 5, null, false], ['old', 40, null, false], ['helped', 40, 'helped', false], ['wrong', 40, 'wrong', false], ['answered', 40, 'wrong', true]] as const) {
    await pool.query("insert into lesson_given (session, lesson, ticket, repo, member, n, mark, kept, given_at) values ($1, $2, 'ENG-1', $3, 'admin', 1, $4, $5, $6)", [session, lesson, REPO, mark, kept, ago(days)])
    await pool.query("insert into session_work (session, repo, member, user_name, agent, tickets, updated_at) values ($1, $2, 'admin', 'a', 'claude', $3, $4)", [session, REPO, ['ENG-1'], ago(days)])
  }
  for (const days of [90, 40, 5, 1]) await pool.query("insert into work_events (at, type, repo, user_name, session, agent) values ($1, 'session.started', $2, 'a', $3, 'claude')", [ago(days), REPO, `${days}d`])
  const rows = async (table: string, column: string) => (await pool.query(`select ${column} as v from ${table} order by 1`, [])).rows.map((r: { v: unknown }) => r.v)
  return { pool, server, get, rows }
}

describe('activity history', () => {
  it('is all kept unless whoever runs the server says for how long', async () => {
    const t = await filled({})
    await t.server.cleanUp()
    expect(await t.rows('work_events', 'session')).toHaveLength(4)
    expect(await t.rows('session_work', 'session')).toHaveLength(5)
    expect(await t.rows('lesson_given', 'session')).toHaveLength(5)
  })

  it('older than that is deleted, and nothing that is not activity', async () => {
    const t = await filled({ historyDays: 30 })
    await t.server.cleanUp()
    expect(await t.rows('work_events', 'session')).toEqual(['1d', '5d'])
    expect(await t.rows('session_work', 'session')).toEqual(['recent'])
    // The mark nobody has answered for stays, so the lesson is still flagged.
    expect(await t.rows('lesson_given', 'session')).toEqual(['recent', 'wrong'])
    expect((await t.get(`/v1/learnings?repo=${REPO}`))[0]).toMatchObject({ text: 'keep me', wrong: 1 })
    for (const table of ['learnings', 'decisions', 'members', 'team_queues']) expect(await t.rows(table, '1'), table).toHaveLength(1)
  })

  it('can still be read in pages, from wherever a reader had got to', async () => {
    const t = await filled({ historyDays: 30 })
    await t.server.cleanUp()
    const first = await t.get('/v1/events?after=0&limit=1')
    expect([first.events[0].session, first.next, first.latest]).toEqual(['5d', 3, 4])
    const second = await t.get(`/v1/events?after=${first.next}&limit=1`)
    expect([second.events[0].session, second.next]).toEqual(['1d', 4])
    expect((await t.get('/v1/events?after=2')).events).toHaveLength(2)
  })

  it('keeps the newest event however old, so event numbers never start over', async () => {
    const t = await filled({ historyDays: '30' })
    await t.pool.query('update work_events set at = $1', [ago(100)])
    await t.server.cleanUp()
    expect(await t.get('/v1/events')).toMatchObject({ latest: 4, events: [{ seq: 4 }] })
  })

  it('takes 30 days or more, and stops the server on anything else', () => {
    expect([undefined, null, '', ' ', 30, '365'].map(historyDaysOf)).toEqual([null, null, null, null, 30, 365])
    for (const wrong of [0, 29, 30.5, -1, 'soon', '30d']) expect(() => historyDaysOf(wrong), String(wrong)).toThrow(/30 or more/)
    expect(() => teamServer({ pool: {}, historyDays: 7 })).toThrow(/30 or more/)
  })
})
