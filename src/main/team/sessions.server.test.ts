// @vitest-environment node
import { describe, expect, it } from 'vitest'
// @ts-expect-error plain JavaScript server
import { teamServer } from '../../../server/core.mjs'
// @ts-expect-error plain JavaScript server
import { lifetimes } from '../../../server/sessions.mjs'
// @ts-expect-error plain JavaScript server
import { d1 } from '../../../server/d1.mjs'
// @ts-expect-error plain JavaScript
import { openD1 } from '../../../scripts/team-test/d1.mjs'

const OWNER = 'o'.repeat(40)

function team(options: object = {}) {
  const db = openD1()
  const server = teamServer({ pool: d1(db), adminTokens: [OWNER], ...options })
  const call = async (method: string, path: string, body?: unknown, token?: string) => {
    const r: Response = await server.fetch(new Request(`https://team.test${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: token ? { authorization: `Bearer ${token}` } : {} }), { address: '192.0.2.1' })
    return { status: r.status, body: await r.json() }
  }
  const invite = async (name: string) => (await call('POST', '/v1/members', { name }, OWNER)).body as { id: string; token: string; expiresAt: string }
  const redeem = (code: string) => call('POST', '/v1/invites/redeem', { invite: code })
  const refresh = (refreshToken: string) => call('POST', '/v1/session/refresh', { refreshToken })
  const who = async (token: string) => (await call('GET', '/v1/whoami', undefined, token)).status
  return { db, call, invite, redeem, refresh, who }
}

describe('invite codes', () => {
  it('work once, run out, and are not a token themselves', async () => {
    const t = team()
    const dana = await t.invite('Dana')
    expect(Date.parse(dana.expiresAt) - Date.now()).toBeLessThanOrEqual(3_600_000)
    expect(await t.who(dana.token)).toBe(401)
    expect((await t.call('GET', '/v1/members', undefined, OWNER)).body[0]).toMatchObject({ inviteExpires: dana.expiresAt })
    const first = await t.redeem(dana.token)
    expect(first.body).toMatchObject({ name: 'Dana', expiresIn: 3600 })
    expect(await t.who(first.body.token)).toBe(200)
    expect((await t.redeem(dana.token)).status).toBe(401)
    expect((await t.call('GET', '/v1/members', undefined, OWNER)).body[0].inviteExpires).toBeUndefined()

    const late = await t.invite('Late')
    t.db.exec("update invites set expires_at = '2000-01-01T00:00:00.000Z'")
    expect((await t.redeem(late.token)).status).toBe(401)
    expect((await t.redeem('inv_made-up')).status).toBe(401)
  })

  it('can be made again, which ends the earlier sign-in once used; only the creator does that for an admin', async () => {
    const t = team()
    const dana = await t.invite('Dana')
    const omer = await t.invite('Omer')
    const old = (await t.redeem(dana.token)).body
    const admin = (await t.redeem(omer.token)).body
    await t.call('POST', '/v1/members/role', { id: omer.id, role: 'admin' }, OWNER)
    // An admin cannot sign in as someone who has already joined.
    expect((await t.call('POST', '/v1/members/invite', { id: dana.id }, admin.token)).status).toBe(403)
    const again = (await t.call('POST', '/v1/members/invite', { id: dana.id }, OWNER)).body
    expect(await t.who(old.token)).toBe(200) // nothing changes until the new code is used
    expect((await t.redeem(again.token)).status).toBe(200)
    expect(await t.who(old.token)).toBe(401)
    expect((await t.refresh(old.refreshToken)).status).toBe(401)
    expect((await t.call('POST', '/v1/members/invite', { id: omer.id }, admin.token)).status).toBe(403)
    expect((await t.call('POST', '/v1/members/invite', { id: omer.id }, OWNER)).status).toBe(200)
    await t.call('POST', '/v1/members/revoke', { id: dana.id }, OWNER)
    expect((await t.call('POST', '/v1/members/invite', { id: dana.id }, OWNER)).status).toBe(404)
  })
})

describe('a new code', () => {
  it('may be made by an admin only for someone who never joined', async () => {
    const t = team()
    const omer = await t.invite('Omer')
    const admin = (await t.redeem(omer.token)).body
    await t.call('POST', '/v1/members/role', { id: omer.id, role: 'admin' }, OWNER)
    const late = await t.invite('Late')
    const members = async () => (await t.call('GET', '/v1/members', undefined, OWNER)).body as { id: string; neverJoined?: boolean }[]
    expect((await members()).find((m) => m.id === late.id)).toMatchObject({ neverJoined: true })
    // Twice: the second code is still a first one.
    expect((await t.call('POST', '/v1/members/invite', { id: late.id }, admin.token)).status).toBe(200)
    const code = (await t.call('POST', '/v1/members/invite', { id: late.id }, admin.token)).body.token
    expect((await t.redeem(code)).status).toBe(200)
    expect((await t.call('POST', '/v1/members/invite', { id: late.id }, admin.token)).status).toBe(403)
    // The creator's new code for them is not one an admin may renew.
    await t.call('POST', '/v1/members/invite', { id: late.id }, OWNER)
    expect((await t.call('POST', '/v1/members/invite', { id: late.id }, admin.token)).status).toBe(403)
  })

  it('ends what the person had when used: sign-ins, agent tokens and board views', async () => {
    const t = team()
    const dana = await t.invite('Dana')
    const one = (await t.redeem(dana.token)).body
    const agent = (await t.call('POST', '/v1/agent-token', { name: 'Dana' }, one.token)).body.token
    const link = (await t.call('POST', '/v1/board/link', {}, one.token)).body.code
    const board = (await t.call('POST', '/v1/board/session', {}, link)).body.token
    const uses = async () => [(await t.call('GET', '/v1/claims', undefined, agent)).status, (await t.call('GET', '/v1/board', undefined, board)).status]
    expect(await uses()).toEqual([200, 200])
    await t.redeem((await t.call('POST', '/v1/members/invite', { id: dana.id }, OWNER)).body.token)
    expect(await uses()).toEqual([401, 401])
  })

  it('signing out ends that sign-in only', async () => {
    const t = team()
    const one = (await t.redeem((await t.invite('Dana')).token)).body
    const two = (await t.redeem((await t.invite('Omer')).token)).body
    expect((await t.call('DELETE', '/v1/session', undefined, one.token)).status).toBe(200)
    expect([await t.who(one.token), (await t.refresh(one.refreshToken)).status, await t.who(two.token)]).toEqual([401, 401, 200])
    expect((await t.call('DELETE', '/v1/session', undefined, OWNER)).status).toBe(200)
    expect(await t.who(OWNER)).toBe(200)
  })
})

describe('rotating sign-ins', () => {
  it('hand out a new pair on every refresh, and end when an old refresh token comes back', async () => {
    const t = team()
    const one = (await t.redeem((await t.invite('Dana')).token)).body
    const two = (await t.refresh(one.refreshToken)).body
    expect(two.token).not.toBe(one.token)
    expect(two.refreshToken).not.toBe(one.refreshToken)
    expect([await t.who(one.token), await t.who(two.token)]).toEqual([401, 200])
    // The answer was lost: the same one again, straight away, still works.
    const retried = (await t.refresh(one.refreshToken)).body
    expect(await t.who(retried.token)).toBe(200)
    // Later, it can only be a copy.
    t.db.exec("update sessions set rotated_at = '2000-01-01T00:00:00.000Z'")
    expect((await t.refresh(one.refreshToken)).status).toBe(401)
    expect(await t.who(retried.token)).toBe(401)
    expect((await t.refresh(retried.refreshToken)).status).toBe(401)
  })

  it('run out when unused, and refuse what is not a refresh token', async () => {
    const t = team()
    const one = (await t.redeem((await t.invite('Dana')).token)).body
    t.db.exec("update sessions set expires_at = '2000-01-01T00:00:00.000Z'")
    expect(await t.who(one.token)).toBe(401)
    expect((await t.refresh(one.refreshToken)).status).toBe(401)
    for (const bad of ['', 'rt_', 'rt_not-an-id.x', `rt_${'0'.repeat(36)}.x`]) expect((await t.refresh(bad)).status).toBe(401)
  })

  it('take over from a long-lived token: a member’s stops working, the server’s own stays as the way back', async () => {
    const t = team()
    await t.invite('Old')
    const legacy = 'adm_from-an-earlier-version'
    const { createHash } = await import('node:crypto')
    t.db.exec(`update members set token_hash = '${createHash('sha256').update(legacy).digest('hex')}'`)
    const pair = (await t.call('POST', '/v1/session', {}, legacy)).body
    expect([await t.who(legacy), await t.who(pair.token)]).toEqual([401, 200])
    expect((await t.call('POST', '/v1/session', {}, pair.token)).status).toBe(400)

    const owner = (await t.call('POST', '/v1/session', {}, OWNER)).body
    expect((await t.call('GET', '/v1/whoami', undefined, owner.token)).body).toMatchObject({ role: 'admin', owner: true })
    expect((await t.refresh(owner.refreshToken)).status).toBe(200)
    expect(await t.who(OWNER)).toBe(200)
  })

  it('end with the server token they were made from', async () => {
    const db = openD1()
    const at = (token: string) => teamServer({ pool: d1(db), adminTokens: [token] })
    const send = (server: { fetch: (r: Request) => Promise<Response> }, path: string, token?: string, body?: object) =>
      server.fetch(new Request(`https://team.test${path}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: token ? { authorization: `Bearer ${token}` } : {} }))
    const pair = await (await send(at(OWNER), '/v1/session', OWNER, {})).json()
    const changed = at('n'.repeat(40))
    expect((await send(changed, '/v1/whoami', pair.token)).status).toBe(401)
    expect((await send(changed, '/v1/session/refresh', undefined, { refreshToken: pair.refreshToken })).status).toBe(401)
  })
})

describe('agent tokens and lifetimes', () => {
  it('end after their days', async () => {
    const t = team()
    const agent = (await t.call('POST', '/v1/agent-token', { name: 'ci' }, OWNER)).body.token
    const feed = (await t.call('POST', '/v1/feed-token', {}, OWNER)).body.token
    expect((await t.call('GET', '/v1/claims?repo=r', undefined, agent)).status).toBe(200)
    t.db.exec("update agent_tokens set created_at = '2000-01-01T00:00:00.000Z'")
    expect((await t.call('GET', '/v1/claims?repo=r', undefined, agent)).status).toBe(401)
    expect((await t.call('GET', '/v1/claims?repo=r', undefined, feed)).status).toBe(401)
  })

  it('come from the environment, within bounds', () => {
    expect(lifetimes()).toEqual({ inviteMinutes: 60, idleDays: 30, maxDays: 180, agentDays: 30, feedDays: 90 })
    expect(lifetimes({ INVITE_MINUTES: '15' }).inviteMinutes).toBe(15)
    for (const bad of [{ INVITE_MINUTES: '0' }, { SESSION_IDLE_DAYS: 'x' }, { AGENT_TOKEN_DAYS: '9999' }]) expect(() => lifetimes(bad)).toThrow(/whole number/)
  })
})
