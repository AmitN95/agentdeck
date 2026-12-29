// @vitest-environment node
import { describe, expect, it } from 'vitest'
// @ts-expect-error plain JavaScript server
import { teamServer } from '../../../server/core.mjs'
// @ts-expect-error plain JavaScript server
import { d1 } from '../../../server/d1.mjs'
// @ts-expect-error plain JavaScript
import { openD1 } from '../../../scripts/team-test/d1.mjs'

const OWNER = 'o'.repeat(40)
const LESSON = '00000000-0000-4000-8000-000000000001'
const repo = 'github.com/acme/app'

async function team() {
  const db = openD1()
  const pool = d1(db)
  const server = teamServer({ pool, adminTokens: [OWNER] })
  const call = async (method: string, path: string, body?: unknown, token = OWNER) => {
    const r: Response = await server.fetch(new Request(`https://team.test${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { authorization: `Bearer ${token}` } }), { address: '192.0.2.1' })
    return { status: r.status, body: await r.json() }
  }
  const join = async (name: string) => {
    const invite = (await call('POST', '/v1/members', { name })).body as { id: string; token: string }
    const signedIn = (await call('POST', '/v1/invites/redeem', { invite: invite.token })).body as { token: string }
    return { id: invite.id, token: signedIn.token }
  }
  const rows = async (sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows as Record<string, unknown>[]
  return { pool, call, join, rows }
}

describe('erasing a lesson’s text', () => {
  it('removes it from the lesson and its history, keeping who and when', async () => {
    const t = await team()
    const lee = await t.join('lee')
    const lesson = { id: LESSON, repo, text: 'the password is hunter2', author: 'lee', session: 's', agent: 'claude', createdAt: '2026-12-01T00:00:00.000Z' }
    expect((await t.call('POST', '/v1/learnings', lesson, lee.token)).status).toBe(200)
    await t.call('POST', '/v1/learnings/decide', { id: LESSON, action: 'approve', text: 'the password is hunter2!' })
    const before = await t.rows('select kind, actor, created_at from decisions where subject = $1 order by created_at', [LESSON])
    expect((await t.call('POST', '/v1/learnings/erase', { id: LESSON }, lee.token)).status).toBe(403)
    expect((await t.call('POST', '/v1/learnings/erase', { id: LESSON })).status).toBe(200)
    const kept = await t.rows('select * from decisions where subject = $1 order by created_at', [LESSON])
    expect(JSON.stringify([kept, await t.rows('select * from learnings')])).not.toContain('hunter2')
    expect(kept.slice(0, before.length).map(({ kind, actor, created_at }) => ({ kind, actor, created_at }))).toEqual(before)
    expect(kept.at(-1)).toMatchObject({ kind: 'removed', text: '' })
    expect((await t.rows('select status from learnings'))[0]).toEqual({ status: 'rejected' })
    expect((await t.call('POST', '/v1/learnings/erase', { id: '00000000-0000-4000-8000-000000000009' })).status).toBe(404)
  })

  it('still lets nobody rewrite or delete history', async () => {
    const t = await team()
    await t.call('POST', '/v1/decisions', { id: LESSON, repo, kind: 'decision', subject: 'n-1', text: 'use pnpm', actor: 'a', by: 'person', at: '2026-12-01T00:00:00.000Z' })
    for (const sql of ["update decisions set text = 'use npm'", "update decisions set text = '', actor = 'b'", 'delete from decisions']) await expect(t.pool.query(sql)).rejects.toThrow('append-only')
  })
})

describe('erasing a removed member’s data', () => {
  it('takes their private copies and activity, and leaves their name and everyone else’s', async () => {
    const t = await team()
    const lee = await t.join('lee')
    const dana = await t.join('dana')
    for (const who of [lee, dana]) {
      await t.pool.query('insert into agent_defs (owner, id, def) values ($1, $2, $3)', [who.id, 'a', {}])
      await t.pool.query('insert into sso_members (issuer, subject, member_id, email) values ($1, $2, $3, $4)', ['i', who.id, who.id, `${who.id}@acme.test`])
    }
    for (const user of ['lee', 'dana']) await t.pool.query('insert into work_events (type, repo, user_name, session, agent) values ($1, $2, $3, $4, $5)', ['session.started', repo, user, `s-${user}`, 'claude'])
    expect((await t.call('POST', '/v1/members/erase', { id: lee.id })).status).toBe(409) // still in the team
    await t.call('POST', '/v1/members/revoke', { id: lee.id })
    expect((await t.call('POST', '/v1/members/erase', { id: lee.id }, dana.token)).status).toBe(403)
    expect((await t.call('POST', '/v1/members/erase', { id: lee.id })).status).toBe(200)
    expect(await t.rows('select owner from agent_defs')).toEqual([{ owner: dana.id }])
    expect(await t.rows('select user_name from work_events')).toEqual([{ user_name: 'dana' }])
    // The link stays without the email, so single sign-on keeps refusing them.
    expect(await t.rows('select email from sso_members where member_id = $1', [lee.id])).toEqual([{ email: '' }])
    expect((await t.call('GET', '/v1/members')).body).toContainEqual(expect.objectContaining({ name: 'lee', revoked: true }))
  })
})
