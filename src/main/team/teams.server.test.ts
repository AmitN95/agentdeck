// Several teams on one server (server/teams.mjs): what the owner can do, and that nothing crosses between teams.
import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
// @ts-expect-error: the server is plain JavaScript
import { teamsServer } from '../../../server/teams.mjs'
// @ts-expect-error: plain JavaScript
import { d1 } from '../../../server/d1.mjs'
// @ts-expect-error: the in-memory D1 the team tests use
import { openD1 } from '../../../scripts/team-test/d1.mjs'
import { authenticator, SITE } from './test/authenticator'
import { join } from './test/join'

const OWNER = 'owner-token-0123456789'
const REPO = 'github.com/acme/shop'

afterEach(() => vi.restoreAllMocks())

function server(more: Record<string, unknown> = {}) {
  const pool = d1(openD1())
  const stores = new Map<string, unknown>()
  const team = teamsServer({
    pool,
    adminTokens: [OWNER],
    teamName: 'First',
    open: async (slug: string) => stores.get(slug) ?? stores.set(slug, d1(openD1())).get(slug),
    ...more
  })
  const call = async (path: string, token = OWNER, body?: unknown, method = body === undefined ? 'GET' : 'POST') => {
    const req = {
      method,
      url: path,
      headers: { host: 'team.test', authorization: `Bearer ${token}` },
      async *[Symbol.asyncIterator]() {
        if (body !== undefined) yield Buffer.from(JSON.stringify(body))
      }
    }
    const r = await team.handle(req, { address: '192.0.2.1' })
    return { status: r.status as number, headers: r.headers as Record<string, string>, body: r.body && /^[{[]/.test(String(r.body)) ? JSON.parse(r.body) : r.body }
  }
  const member = async (prefix: string, name: string, role: 'member' | 'admin' = 'member') => {
    const made = (await call(`${prefix}/v1/members`, OWNER, { name })).body as { id: string; token: string }
    if (role === 'admin') await call(`${prefix}/v1/members/role`, OWNER, { id: made.id, role: 'admin' })
    const at = {
      fetch: (request: Request) =>
        team.handle(
          {
            method: request.method,
            url: prefix + new URL(request.url).pathname,
            headers: { host: 'team.test', ...Object.fromEntries(request.headers) },
            async *[Symbol.asyncIterator]() {
              if (request.body) yield* request.body as unknown as AsyncIterable<Uint8Array>
            }
          },
          { address: '192.0.2.1' }
        ).then((r: { status: number; body: string }) => new Response(r.body, { status: r.status }))
    }
    return { id: made.id, token: (await join(at, made.token)) as string }
  }
  const add = (slug: string, name = slug) => call('/v1/server/teams', OWNER, { slug, name })
  return { team, pool, stores, call, member, add }
}

const lesson = (text: string) => ({ id: randomUUID(), repo: REPO, text, author: 'x', session: 's', agent: 'claude', createdAt: new Date().toISOString() })

describe('several teams on one server', () => {
  it('keeps the first team where it was, and gives each further one its own address', async () => {
    const s = server()
    const added = await s.add('platform', 'Platform')
    expect(added.status).toBe(200)
    expect(added.body.teams).toEqual([{ slug: 'platform', name: 'Platform', closed: false, path: 't/platform' }])
    expect((await s.call('/v1/whoami')).body.team).toBe('First')
    expect((await s.call('/t/platform/v1/whoami')).body.team).toBe('Platform')
  })

  it('leaves the holder of a removed owner passkey no way into any team', async () => {
    const s = server({ publicUrl: SITE })
    await s.add('platform')
    await s.add('mobile')
    const web = async () => (await s.call('/v1/web/session', '', { code: OWNER })).body.token as string
    const enter = async (slug: string, from: string) => (await s.call('/v1/server/teams/enter', from, { slug })).body as { token: string; refreshToken: string }
    const key = authenticator()
    const owner = await web()
    const { challenge } = (await s.call('/v1/web/passkeys/options', owner, {})).body
    expect((await s.call('/v1/web/passkeys', owner, key.create(challenge))).status).toBe(200)

    const inside = await enter('platform', await web())
    const refused = await s.call('/t/platform/v1/web/passkeys/options', inside.token, {})
    expect(refused.status).toBe(409)
    expect(refused.body.error).toContain('first team')
    await s.call('/v1/server/teams/close', OWNER, { slug: 'mobile', closed: false })
    const closed = await enter('mobile', await web())
    await s.call('/v1/server/teams/close', OWNER, { slug: 'mobile', closed: true })

    const id = (await s.call('/v1/web/passkeys', owner)).body[0].id
    expect((await s.call('/v1/web/passkeys/remove', owner, { id })).status).toBe(200)
    await s.call('/v1/server/teams/close', OWNER, { slug: 'mobile', closed: false })
    expect((await s.call('/t/platform/v1/whoami', inside.token)).status).toBe(401)
    expect((await s.call('/t/platform/v1/session/refresh', '', { refreshToken: inside.refreshToken })).status).toBe(401)
    expect((await s.call('/t/mobile/v1/whoami', closed.token)).status).toBe(401)
    // The server's own token still works everywhere.
    expect((await s.call('/t/platform/v1/whoami')).status).toBe(200)
  })

  it('lets only the owner manage teams, and only from the first team', async () => {
    const s = server()
    await s.add('platform')
    const admin = await s.member('', 'Ada', 'admin')
    const theirs = await s.member('/t/platform', 'Grace', 'admin')
    for (const path of ['/v1/server', '/v1/server/teams', '/v1/server/teams/close', '/v1/server/settings']) {
      const body = path === '/v1/server' ? undefined : {}
      expect((await s.call(path, admin.token, body)).status).toBe(403)
      expect((await s.call(`/t/platform${path}`, theirs.token, body)).status).toBe(404)
      expect((await s.call(`/t/platform${path}`, OWNER, body)).status).toBe(404)
    }
  })

  it('lets the owner’s web page into another team’s console, and nothing else do that', async () => {
    const s = server()
    await s.add('platform', 'Platform')
    const web = (await s.call('/v1/web/session', '', { code: OWNER })).body.token as string
    const entered = await s.call('/v1/server/teams/enter', web, { slug: 'platform' })
    expect(entered.body).toMatchObject({ team: 'Platform' })
    expect((await s.call('/t/platform/v1/whoami', entered.body.token)).body).toMatchObject({ team: 'Platform', role: 'admin' })
    // The new sign-in belongs to that team alone.
    expect((await s.call('/v1/whoami', entered.body.token)).status).toBe(401)
    expect((await s.call('/v1/server/teams/enter', web, { slug: 'nope' })).status).toBe(404)
    // Not the server token itself, and not an admin member who is signed in on the web page.
    expect((await s.call('/v1/server/teams/enter', OWNER, { slug: 'platform' })).status).toBe(403)
    const made = (await s.call('/v1/members', OWNER, { name: 'Ada' })).body
    await s.call('/v1/members/role', OWNER, { id: made.id, role: 'admin' })
    const theirs = (await s.call('/v1/web/session', '', { code: made.token })).body.token as string
    expect((await s.call('/v1/server/teams/enter', theirs, { slug: 'platform' })).status).toBe(403)
  })

  it('shows the owner’s web page every team’s board, and nobody else', async () => {
    const s = server()
    await s.add('platform', 'Platform')
    const web = (await s.call('/v1/web/session', '', { code: OWNER })).body.token as string
    const seen = (await s.call('/v1/server/overview', web)).body
    expect(seen.teams.map((t: { name: string }) => t.name)).toEqual(['First', 'Platform'])
    expect((await s.call('/v1/server/overview', OWNER)).status).toBe(403)
    const admin = await s.member('', 'Ada', 'admin')
    expect((await s.call('/v1/server/overview', admin.token)).status).toBe(403)
  })

  it('refuses a name that is taken or not an address', async () => {
    const s = server()
    await s.add('platform')
    expect((await s.add('platform')).status).toBe(409)
    for (const slug of ['', 'a', 'A-team', '1team', 'a/b', '../x', 'a_b', 'x'.repeat(32), 7]) expect((await s.call('/v1/server/teams', OWNER, { slug, name: 'n' })).status).toBe(400)
    expect((await s.call('/v1/server/teams', OWNER, { slug: 'ok', name: '  ' })).status).toBe(400)
    expect((await s.call('/t/nobody/v1/whoami')).status).toBe(404)
    expect((await s.call('/t/No%20Such/v1/whoami')).status).toBe(404)
  })

  it('takes a sign-in only where it was made', async () => {
    const s = server()
    await s.add('platform')
    await s.add('mobile')
    const first = await s.member('', 'Ada', 'admin')
    const platform = await s.member('/t/platform', 'Grace', 'admin')
    const places = ['', '/t/platform', '/t/mobile']
    for (const [who, home] of [[first, ''], [platform, '/t/platform']] as const) {
      for (const place of places) expect((await s.call(`${place}/v1/whoami`, who.token)).status).toBe(place === home ? 200 : 401)
      for (const place of places.filter((p) => p !== home)) {
        expect((await s.call(`${place}/mcp`, who.token, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status).toBe(401)
        expect((await s.call(`${place}/v1/members`, who.token)).status).toBe(401)
      }
    }
  })

  it('keeps lessons, people, repositories and exports of one team out of the others', async () => {
    const s = server()
    await s.add('platform')
    await s.add('mobile')
    await s.member('/t/platform', 'Grace')
    expect((await s.call('/t/platform/v1/learnings', OWNER, lesson('Platform builds with make'))).status).toBe(200)
    await s.call('/t/platform/v1/repos', OWNER, { pattern: 'github.com/acme/*' })
    await s.call('/t/platform/v1/settings/limits', OWNER, { lessonsPerDay: 5 })
    for (const other of ['', '/t/mobile']) {
      expect((await s.call(`${other}/v1/learnings?repo=${encodeURIComponent(REPO)}`)).body).toEqual([])
      expect((await s.call(`${other}/v1/members`)).body).toEqual([])
      expect((await s.call(`${other}/v1/repos`)).body.rules).toEqual([])
      expect((await s.call(`${other}/v1/settings/limits`)).body.limits.lessonsPerDay).toBe(1000)
      expect(JSON.stringify((await s.call(`${other}/v1/board`)).body)).not.toContain('Grace')
    }
    expect(JSON.stringify((await s.call(`/t/platform/v1/learnings?repo=${encodeURIComponent(REPO)}`)).body)).toContain('make')
  })

  it('applies the standard values and maximums to every team, under the host’s own', async () => {
    const s = server({ lessonMaximums: { lessonsPerDay: 500 } })
    await s.add('platform')
    const set = (body: unknown) => s.call('/v1/server/settings', OWNER, body)
    expect((await set({ defaults: { lessonsPerMinute: 7, historyDays: 90 }, maximums: { lessonsPerDay: 2000, suggestionsWaiting: 50, historyDays: 365 } })).status).toBe(200)
    for (const place of ['', '/t/platform']) {
      const { body } = await s.call(`${place}/v1/settings/limits`)
      expect(body.limits).toEqual({ lessonsPerMinute: 7, lessonsPerDay: 500, suggestionsWaiting: 50 })
      expect(body.maximums).toMatchObject({ lessonsPerDay: 500, suggestionsWaiting: 50 })
      expect([body.historyDays, body.hostHistoryDays]).toEqual([90, 365])
    }
    // A team overrides within them, and cannot go past them.
    const team = (body: unknown) => s.call('/t/platform/v1/settings/limits', OWNER, body)
    expect((await team({ lessonsPerMinute: 20, historyDays: 200 })).body).toMatchObject({ limits: { lessonsPerMinute: 20 }, historyDays: 200 })
    expect((await team({ suggestionsWaiting: 51 })).status).toBe(400)
    expect((await team({ historyDays: 366 })).status).toBe(400)
    expect((await s.call('/v1/settings/limits')).body.limits.lessonsPerMinute).toBe(7)
    // Back to what there is without it.
    await set({ defaults: { lessonsPerMinute: null, historyDays: null } })
    expect((await s.call('/v1/settings/limits')).body).toMatchObject({ limits: { lessonsPerMinute: 30 }, historyDays: null })
    for (const bad of [{}, { defaults: { nope: 1 } }, { defaults: { historyDays: 29 } }, { maximums: { lessonsPerDay: 100_001 } }, { defaults: { lessonsPerDay: '5' } }]) expect((await set(bad)).status).toBe(400)
  })

  it('stops a closed team and keeps its data for when it reopens', async () => {
    const s = server()
    await s.add('platform')
    await s.call('/t/platform/v1/learnings', OWNER, lesson('Keep me'))
    const close = (closed: boolean) => s.call('/v1/server/teams/close', OWNER, { slug: 'platform', closed })
    expect((await close(true)).body.teams[0].closed).toBe(true)
    expect((await s.call('/t/platform/v1/whoami')).status).toBe(404)
    await close(false)
    expect(JSON.stringify((await s.call(`/t/platform/v1/learnings?repo=${encodeURIComponent(REPO)}`)).body)).toContain('Keep me')
    expect((await s.call('/v1/server/teams/close', OWNER, { slug: 'nobody', closed: true })).status).toBe(404)
  })

  it('serves a team’s console, invites and assistant sign-in under its address', async () => {
    const s = server({ pages: { '/board': { type: 'text/html', text: 'console' } } })
    await s.add('platform')
    expect((await s.call('/t/platform/board')).body).toBe('console')
    const refused = await s.call('/t/platform/mcp', 'not-a-token-at-all', { jsonrpc: '2.0', id: 1, method: 'ping' })
    expect(refused.status).toBe(401)
    const metadata = /resource_metadata="([^"]+)"/.exec(refused.headers['www-authenticate'] ?? '')?.[1]
    if (metadata) {
      expect(metadata).toBe('http://team.test/t/platform/.well-known/oauth-protected-resource')
      expect((await s.call('/.well-known/oauth-protected-resource/t/platform/mcp')).body.resource).toBe('http://team.test/t/platform/mcp')
    }
  })

  it('cleans up every team, and one that fails does not stop the rest', async () => {
    const s = server()
    await s.add('broken')
    await s.add('platform')
    const stale = "insert into presence (id, repo, user_name, machine, title, branch, agent, status, updated_at) values ('p', 'r', 'u', 'm', 't', 'b', 'a', 'working', '2020-01-01T00:00:00.000Z')"
    const platform = s.stores.get('platform') as { query(q: string): Promise<{ rows: unknown[] }> }
    await platform.query(stale)
    const broken = s.stores.get('broken') as { query: unknown }
    broken.query = async () => Promise.reject(new Error('gone'))
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    await s.team.cleanUp()
    expect((await platform.query('select * from presence')).rows).toEqual([])
    expect(logged).toHaveBeenCalledWith(new Error('clean-up of broken: gone'))
  })

  it('lets a host’s sign-in into a further team only for a member of that team, with the role given there', async () => {
    const ada = randomUUID()
    const told: unknown[] = []
    const answered: unknown[] = []
    const s = server({
      hostMembers: true,
      signIn: async (token: string, at?: { team: string }) => (told.push(at?.team), token === 'host-token-of-ada' ? { id: ada, name: 'Ada', role: 'admin', owner: true } : null),
      reposOf: (_who: unknown, at?: { team: string }) => (told.push(`repos ${at?.team}`), null),
      onAnswer: (a: { team?: string; path: string }) => answered.push(a.team)
    })
    await s.add('platform')
    const platform = s.stores.get('platform') as { query(q: string, p?: unknown[]): Promise<unknown> }
    const whoami = (place: string) => s.call(`${place}/v1/whoami`, 'host-token-of-ada')
    // The first team is as a single one: the host's answer stands.
    expect((await whoami('')).body).toMatchObject({ role: 'admin', owner: true })
    expect((await whoami('/t/platform')).status).toBe(401)
    await platform.query("insert into members (id, name, role, token_hash) values ($1, 'Ada L', 'member', 'x')", [ada])
    answered.length = 0
    expect((await whoami('/t/platform')).body).toMatchObject({ name: 'Ada L', role: 'member', owner: false })
    await s.call(`/t/platform/v1/learnings?repo=${encodeURIComponent(REPO)}`, 'host-token-of-ada')
    expect(answered).toEqual(['platform', 'platform'])
    expect(told).toContain('platform')
    expect(told).toContain('repos platform')
    await platform.query("update members set revoked_at = '2026-01-01T00:00:00.000Z' where id = $1", [ada])
    expect((await whoami('/t/platform')).status).toBe(401)
  })

  it('takes no address whose data is still in the database, and no standard above its maximum', async () => {
    const asked: boolean[] = []
    const s = server({
      open: async (_slug: string, { fresh }: { fresh: boolean }) => {
        asked.push(fresh)
        throw Object.assign(new Error('schema "team_old" already exists'), { code: '42P06' })
      }
    })
    expect((await s.add('old')).status).toBe(409)
    expect(asked).toEqual([true])
    expect((await s.call('/v1/server')).body.teams).toEqual([])
    const set = (body: unknown) => s.call('/v1/server/settings', OWNER, body)
    expect((await set({ maximums: { lessonsPerDay: 100 } })).status).toBe(200)
    expect((await set({ defaults: { lessonsPerDay: 101 } })).status).toBe(400)
    expect((await set({ defaults: { lessonsPerDay: 100 } })).status).toBe(200)
    expect((await set({ maximums: { lessonsPerDay: 99 } })).status).toBe(400)
  })

  it('does not answer at a new address before its storage has been checked', async () => {
    let ready = (): void => undefined
    const made = new Promise<void>((done) => (ready = done))
    let opening = (): void => undefined
    const started = new Promise<void>((done) => (opening = done))
    const s = server({
      open: async () => {
        opening()
        await made
        return d1(openD1())
      }
    })
    const adding = s.add('platform')
    await started
    expect((await s.call('/t/platform/v1/whoami')).status).toBe(404)
    ready()
    expect((await adding).body.teams[0].closed).toBe(false)
    expect((await s.call('/t/platform/v1/whoami')).status).toBe(200)
  })

  it('does not keep a team whose storage could not be made', async () => {
    let fail = true
    const s = server({ open: async () => (fail ? Promise.reject(new Error('no room')) : d1(openD1())), onError: () => {} })
    expect((await s.add('platform')).status).toBe(500)
    expect((await s.call('/v1/server')).body.teams).toEqual([])
    fail = false
    expect((await s.add('platform')).status).toBe(200)
  })
})

describe('the owner’s switch for asking the team for help', () => {
  it('is off until the owner turns it on, for every team', async () => {
    const s = server()
    await s.add('platform')
    const features = async (place: string) => (await s.call(`${place}/v1/whoami`)).body.features as string[]
    const tools = async (place: string) => {
      const { body } = await s.call(`${place}/mcp`, OWNER, { jsonrpc: '2.0', id: 1, method: 'tools/list' })
      return (body.result.tools as { name: string }[]).map((t) => t.name)
    }
    for (const place of ['', '/t/platform']) {
      expect(await features(place)).not.toContain('help')
      expect(await tools(place)).not.toContain('ask_for_help')
      const call = await s.call(`${place}/mcp`, OWNER, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask_for_help', arguments: {} } })
      expect(call.body.error.message).toContain('Unknown tool')
      expect((await s.call(`${place}/v1/help`)).status).toBe(403)
    }
    expect((await s.call('/v1/server/settings', OWNER, { help: 'yes' })).status).toBe(400)
    expect((await s.call('/v1/server/settings', OWNER, { help: true })).body.help).toBe(true)
    for (const place of ['', '/t/platform']) {
      expect(await features(place)).toContain('help')
      expect(await tools(place)).toContain('ask_for_help')
    }
    expect((await s.call('/v1/server/settings', OWNER, { help: false })).body.help).toBe(false)
    expect(await features('')).not.toContain('help')
  })

  it('has Claude Code ask the person before an agent takes a step of its own', async () => {
    const s = server()
    await s.call('/v1/server/settings', OWNER, { help: true })
    const { body } = await s.call('/mcp', OWNER, { jsonrpc: '2.0', id: 1, method: 'tools/list' })
    const marked = (body.result.tools as { name: string; _meta?: Record<string, unknown> }[]).filter((t) => t._meta?.['anthropic/requiresUserInteraction'] === true)
    expect(marked.map((t) => t.name).sort()).toEqual(['choose_helper', 'help_task', 'offer_help'])
  })

  it('is the owner’s alone', async () => {
    const s = server()
    const admin = await s.member('', 'Ada', 'admin')
    expect((await s.call('/v1/server/settings', admin.token, { help: true })).status).toBe(403)
  })
})
