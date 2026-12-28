import { describe, expect, it, vi } from 'vitest'
import { Team } from './index'
import { SelfHostedBackend } from './selfhosted'
// @ts-expect-error: the server is plain JavaScript
import { teamServer } from '../../../server/core.mjs'
// @ts-expect-error: the server is plain JavaScript
import { d1 } from '../../../server/d1.mjs'
// @ts-expect-error: a test helper in plain JavaScript
import { openD1 } from '../../../scripts/team-test/d1.mjs'

import { join } from './test/join'

const OWNER = 'o'.repeat(40)

function team() {
  const server = teamServer({ pool: d1(openD1()), adminTokens: [OWNER] })
  return async (method: string, path: string, body?: unknown, token = OWNER) => {
    const r: Response = await server.fetch(new Request(`https://team.test${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { authorization: `Bearer ${token}` } }), { address: '192.0.2.1' })
    const out = await r.json()
    if (path === '/v1/members' && method === 'POST' && out.token) out.token = await join(server, out.token)
    return { status: r.status, body: out }
  }
}

describe('asking a teammate to review', () => {
  it('reaches only the one asked, once per pull request, until one of the two closes it', async () => {
    const call = team()
    const dana = (await call('POST', '/v1/members', { name: 'Dana' })).body
    const omer = (await call('POST', '/v1/members', { name: 'Omer' })).body
    expect((await call('GET', '/v1/teammates', undefined, dana.token)).body.map((t: { id: string }) => t.id)).toEqual(['admin', omer.id])
    const ask = { to: omer.id, repo: 'github.com/acme/shop', pr: 'https://github.com/acme/shop/pull/4', title: 'Coupons' }
    await call('POST', '/v1/review-asks', ask, dana.token)
    const second = await call('POST', '/v1/review-asks', ask, dana.token)
    const mine = (await call('GET', '/v1/review-asks', undefined, omer.token)).body
    expect(mine).toEqual([expect.objectContaining({ id: second.body.id, from: 'Dana', title: 'Coupons', pr: ask.pr })])
    expect((await call('GET', '/v1/review-asks', undefined, dana.token)).body).toEqual([])
    await call('POST', '/v1/review-asks/done', { id: second.body.id })
    expect((await call('GET', '/v1/review-asks', undefined, omer.token)).body).toHaveLength(1)
    await call('POST', '/v1/review-asks/done', { id: second.body.id }, omer.token)
    expect((await call('GET', '/v1/review-asks', undefined, omer.token)).body).toEqual([])
  })

  it('offers the creator only where somebody signs in with the server’s own token', async () => {
    // A host with its own sign-in and no such token: nobody would ever read what is sent to "admin".
    const person = { id: '00000000-0000-4000-8000-000000000001', name: 'Dana', role: 'member' }
    const server = teamServer({ pool: d1(openD1()), hostMembers: true, signIn: async () => person })
    const ask = (method: string, path: string, body?: object) =>
      server.fetch(new Request(`https://team.test${path}`, { method, body: body && JSON.stringify(body), headers: { authorization: 'Bearer from-the-host' } }), {})
    expect(await (await ask('GET', '/v1/teammates')).json()).toEqual([])
    expect((await ask('POST', '/v1/review-asks', { to: 'admin', repo: 'r', pr: 'https://x.test/1', title: 't' })).status).toBe(404)
  })

  it('refuses an address that is not https, a stranger, and yourself', async () => {
    const call = team()
    const ok = { to: 'admin', repo: 'r', pr: 'https://x.test/1', title: 't' }
    const dana = (await call('POST', '/v1/members', { name: 'Dana' })).body
    expect((await call('POST', '/v1/review-asks', { ...ok, pr: 'javascript:alert(1)' }, dana.token)).status).toBe(400)
    expect((await call('POST', '/v1/review-asks', { ...ok, to: 'nobody' }, dana.token)).status).toBe(404)
    expect((await call('POST', '/v1/review-asks', { ...ok, to: dana.id }, dana.token)).status).toBe(404)
  })

  it('works through the app’s own client, on a server that says it can', async () => {
    const server = teamServer({ pool: d1(openD1()), adminTokens: [OWNER] })
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => server.fetch(new Request(url, init), { address: '192.0.2.1' }))
    const owner = new SelfHostedBackend('https://team.test', OWNER)
    const token = await join(server, (await owner.createMember('Omer')).token)
    const omer = new SelfHostedBackend('https://team.test', token)
    const [admin] = await omer.teammates()
    await omer.askReview({ to: admin.id, repo: 'r', pr: 'https://x.test/1', title: 't' })
    const [ask] = await owner.reviewAsks()
    await owner.reviewDone(ask.id)
    expect(await owner.reviewAsks()).toEqual([])

    const run = (role: string) => Team.prototype.activityExport.call({ info: async () => ({ role }), server: () => owner } as never)
    expect(await run('admin')).toMatch('"when","what","who"')
    await expect(run('member')).rejects.toThrow('admin')

    const reviewing = Team.prototype.reviewing
    const as = (features: string[]) => reviewing.call({ info: async () => ({ features }), server: () => owner } as never)
    expect(await as(['review-asks'])).toBe(owner)
    expect(await as([])).toBeNull()
    vi.unstubAllGlobals()
  })
})
