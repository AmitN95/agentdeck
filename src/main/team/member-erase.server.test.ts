// @vitest-environment node
import { describe, expect, it } from 'vitest'
// @ts-expect-error plain JavaScript server
import { teamServer } from '../../../server/core.mjs'
// @ts-expect-error plain JavaScript server
import { d1 } from '../../../server/d1.mjs'
// @ts-expect-error plain JavaScript
import { openD1 } from '../../../scripts/team-test/d1.mjs'

const OWNER = 'o'.repeat(40)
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

  it('takes the help they asked for and gave, and their devices, and leaves other people’s', async () => {
    const t = await team()
    const lee = await t.join('lee')
    const dana = await t.join('dana')
    const later = '2027-06-01T00:00:00.000Z'
    for (const [request, from, helper] of [['by-lee', lee.id, dana.id], ['by-dana', dana.id, lee.id]]) {
      await t.pool.query('insert into help_requests (id, from_id, from_name, repo, need, tags, state, expires_at) values ($1, $2, $3, $4, $5, $6, $7, $8)', [request, from, 'n', repo, 'words', [], 'open', later])
      await t.pool.query('insert into help_offers (request_id, member, name, state, report) values ($1, $2, $3, $4, $5)', [request, helper, 'n', 'sent', 'answer'])
      await t.pool.query('insert into help_log (id, request_id, actor, action) values ($1, $2, $3, $4)', [`log-${request}`, request, from, 'asked'])
    }
    for (const who of [lee, dana]) {
      await t.pool.query('insert into help_settings (member, tags) values ($1, $2)', [who.id, ['figma']])
      await t.pool.query('insert into help_approvers (hash, member, name, created_at) values ($1, $2, $3, $4)', [`h-${who.id}`, who.id, 'laptop', later])
    }
    await t.call('POST', '/v1/members/revoke', { id: lee.id })
    expect((await t.call('POST', '/v1/members/erase', { id: lee.id })).status).toBe(200)
    expect(await t.rows('select id from help_requests')).toEqual([{ id: 'by-dana' }])
    expect(await t.rows('select member from help_offers')).toEqual([])
    expect(await t.rows('select actor from help_log')).toEqual([{ actor: dana.id }])
    expect(await t.rows('select member from help_settings')).toEqual([{ member: dana.id }])
    expect(await t.rows('select member from help_approvers')).toEqual([{ member: dana.id }])
  })
})
