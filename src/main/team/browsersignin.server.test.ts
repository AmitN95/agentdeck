// A host that decides who is in the team and knows its browser users (browserUser): the web console and an assistant's
// connect page without invite codes.
import { createHash, randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
// @ts-expect-error: the server is plain JavaScript
import { teamServer } from '../../../server/core.mjs'
// @ts-expect-error: plain JavaScript
import { d1 } from '../../../server/d1.mjs'
// @ts-expect-error: the in-memory D1 the team tests use
import { openD1 } from '../../../scripts/team-test/d1.mjs'

const BASE = 'https://team.test'
const CALLBACK = 'https://claude.ai/api/mcp/auth_callback'
const VERIFIER = 'v'.repeat(50)
const OWN = { 'sec-fetch-site': 'same-origin' }

function hosted(more: Record<string, unknown> = {}) {
  const pool = d1(openD1())
  const dana = randomUUID()
  const who = { id: dana as string | null }
  const server = teamServer({
    pool,
    hostMembers: true,
    teamName: 'Acme',
    pages: { '/board': { type: 'text/html', text: '<body><span data-invites>code?</span></body>' } },
    browserUser: ({ headers }: { headers: Record<string, string> }) => (headers.cookie === 'sid=1' && who.id ? { id: who.id, name: 'Dana', role: 'member' } : null),
    reposOf: () => ['github.com/acme/shop'],
    ...more
  })
  const enrol = () => pool.query("insert into members (id, name, role, token_hash) values ($1, 'Dana', 'member', 'x')", [dana])
  const call = async (path: string, init: RequestInit & { headers?: Record<string, string> } = {}) => {
    const r: Response = await server.fetch(new Request(BASE + path, init), { address: '192.0.2.1' })
    const text = await r.text()
    return { status: r.status, headers: r.headers, text, body: /^[{[]/.test(text) ? JSON.parse(text) : undefined }
  }
  const params = { redirect_uri: CALLBACK, response_type: 'code', code_challenge: createHash('sha256').update(VERIFIER).digest('base64url'), code_challenge_method: 'S256', state: 's1' }
  const connect = (headers: Record<string, string>) => call('/oauth/authorize', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams(params).toString(), redirect: 'manual' })
  const exchange = (code: string) => call('/oauth/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: CALLBACK, code_verifier: VERIFIER }).toString() })
  return { pool, dana, who, enrol, call, params, connect, exchange }
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` })

describe('a browser the host knows', () => {
  it('connects an assistant with one press, held to the member’s repositories and no admin rights', async () => {
    const h = hosted()
    await h.enrol()
    const page = await h.call(`/oauth/authorize?${new URLSearchParams(h.params)}`, { headers: { cookie: 'sid=1' } })
    expect(page.status).toBe(200)
    expect(page.text).toContain('signed in as <b>Dana</b>')
    expect(page.text).not.toContain('invite code')
    expect(page.headers.get('referrer-policy')).toBe('same-origin')
    const granted = await h.connect({ cookie: 'sid=1', ...OWN })
    expect(granted.status).toBe(302)
    const to = new URL(granted.headers.get('location')!)
    expect(to.searchParams.get('state')).toBe('s1')
    const tokens = (await h.exchange(to.searchParams.get('code')!)).body
    const tool = (name: string, args: object) => h.call('/mcp', { method: 'POST', headers: { ...bearer(tokens.access_token), 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
    for (const repo of ['github.com/acme/shop', 'github.com/acme/other']) {
      await h.pool.query("insert into learnings (id, repo, text, author, session, agent, created_at) values ($1, $2, $3, 'a', 's', 'claude', '2026-01-01T00:00:00.000Z')", [randomUUID(), repo, `lesson of ${repo}`])
    }
    expect((await tool('team_lessons', { repo: 'github.com/acme/shop' })).text).toContain('lesson of github.com/acme/shop')
    expect((await tool('team_lessons', { repo: 'github.com/acme/other' })).text).not.toContain('lesson of github.com/acme/other')
    expect((await tool('team_info', {})).status).toBe(200)
    expect((await h.call('/v1/members', { headers: bearer(tokens.access_token) })).status).not.toBe(200)
    // Ends with the member, at once.
    await h.pool.query("update members set revoked_at = '2026-01-01T00:00:00.000Z' where id = $1", [h.dana])
    expect((await tool('team_info', {})).status).toBe(401)
    expect((await h.call('/oauth/token', { method: 'POST', body: `grant_type=refresh_token&refresh_token=${tokens.refresh_token}` })).status).toBe(400)
  })

  it('ends an assistant’s sign-in after a day', async () => {
    const h = hosted()
    await h.enrol()
    const code = new URL((await h.connect({ cookie: 'sid=1', ...OWN })).headers.get('location')!).searchParams.get('code')!
    await h.exchange(code)
    const [row] = (await h.pool.query('select ends_at from sessions')).rows
    expect(row.ends_at.getTime() - Date.now()).toBeLessThanOrEqual(86_400_000)
  })

  it('refuses another site pressing the button with the person’s cookie', async () => {
    const h = hosted()
    await h.enrol()
    for (const headers of [{ 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }, { origin: 'https://evil.test' }, { origin: 'null' }, {}] as Record<string, string>[]) {
      expect((await h.connect({ cookie: 'sid=1', ...headers })).status).toBe(403)
      expect((await h.call('/v1/web/session', { method: 'POST', headers: { cookie: 'sid=1', ...headers } })).status).toBe(403)
    }
    expect((await h.pool.query('select * from oauth_codes')).rows).toEqual([])
    expect((await h.connect({ cookie: 'sid=1', origin: BASE })).status).toBe(302)
  })

  it('gives nothing to a browser the host does not know, or to someone not in the team', async () => {
    const h = hosted()
    for (const headers of [{}, { cookie: 'sid=1' }] as Record<string, string>[]) {
      expect((await h.call(`/oauth/authorize?${new URLSearchParams(h.params)}`, { headers })).status).toBe(401)
      expect((await h.connect({ ...headers, ...OWN })).status).toBe(401)
      expect((await h.call('/v1/web/session', { method: 'POST', headers: { ...headers, ...OWN } })).status).toBe(401)
    }
  })

  it('signs the web console in, and marks its page so it asks', async () => {
    const h = hosted()
    await h.enrol()
    const pair = (await h.call('/v1/web/session', { method: 'POST', headers: { cookie: 'sid=1', ...OWN } })).body
    expect((await h.call('/v1/whoami', { headers: bearer(pair.token) })).body).toMatchObject({ name: 'Dana', role: 'member', owner: false })
    expect((await h.call('/v1/agent-token', { method: 'POST', headers: bearer(pair.token) })).status).toBe(403)
    expect((await h.call('/board')).text).toBe('<body data-browser-signin></body>')
  })

  it('stays off unless the host provides it', async () => {
    const h = hosted({ browserUser: undefined })
    await h.enrol()
    expect((await h.call(`/oauth/authorize?${new URLSearchParams(h.params)}`, { headers: { cookie: 'sid=1' } })).status).toBe(404)
    expect((await h.call('/v1/web/session', { method: 'POST', headers: { cookie: 'sid=1', ...OWN }, body: '{}' })).status).toBe(404)
    expect((await h.call('/board')).text).toBe('<body data-host-members></body>')
  })

  it('refuses a host setting that makes no sense', () => {
    expect(() => hosted({ hostMembers: false })).toThrow('hostMembers')
    expect(() => hosted({ browserDays: 0 })).toThrow('browserDays')
  })
})
