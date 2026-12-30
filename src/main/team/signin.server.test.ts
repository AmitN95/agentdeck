// @vitest-environment node
// Ways in that should be closed, capped or tidy: single sign-on, passkeys, invite codes and the assistant's connect page.
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
// @ts-expect-error: the server is plain JavaScript
import { ssoSettings } from '../../../server/sso.mjs'
// @ts-expect-error: the server is plain JavaScript
import { boardPages, listen } from '../../../server/http.mjs'
// @ts-expect-error: the server is plain JavaScript
import { teamsServer } from '../../../server/teams.mjs'
// @ts-expect-error: the server is plain JavaScript
import { d1 } from '../../../server/d1.mjs'
// @ts-expect-error: a test helper in plain JavaScript
import { openD1 } from '../../../scripts/team-test/d1.mjs'
import { authenticator, SITE } from './test/authenticator'
import { newTeam, OWNER } from './test/team'

const ISSUER = 'https://id.test'
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
let n = 0
const signed = (head: unknown, claims: unknown) => {
  const body = `${b64(head)}.${b64(claims)}`
  return `${body}.${sign('RSA-SHA256', Buffer.from(body), privateKey).toString('base64url')}`
}
const idToken = (more: object = {}) => {
  const now = Math.floor(Date.now() / 1000)
  return signed({ alg: 'RS256', kid: 'k1' }, { iss: ISSUER, aud: 'app', sub: 'u1', email: 'dana@acme.test', email_verified: true, name: 'Dana', iat: now, exp: now + 600, jti: ++n, ...more })
}
const provider = async (url: string) => Response.json(url.endsWith('openid-configuration') ? { jwks_uri: `${ISSUER}/keys` } : { keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1' }] })
const sso = (oidcFetch: unknown = provider, more: object = {}) => {
  const onError = vi.fn()
  return { ...newTeam({ oidc: ssoSettings({ OIDC_ISSUER: ISSUER, OIDC_CLIENT_ID: 'app', OIDC_DOMAINS: 'acme.test', OIDC_SESSION_DAYS: '1', ...more }), oidcFetch, onError }), onError }
}
afterEach(() => vi.useRealTimers())

describe('single sign-on', () => {
  it('takes an ID token once, however it is spelled', async () => {
    const t = sso()
    const token = idToken()
    expect((await t.call('POST', '/v1/sso', { idToken: token }, '')).status).toBe(200)
    for (const again of [token, `${token}=`, `${token}!`, `${token} `]) expect((await t.call('POST', '/v1/sso', { idToken: again }, '')).status, again.slice(-3)).toBe(401)
    // Another spelling of the last character's unused bits decodes to the same signature.
    const last = token.slice(-1)
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
    for (const c of letters.slice(0, 20)) if (c !== last) expect((await t.call('POST', '/v1/sso', { idToken: token.slice(0, -1) + c }, '')).status).toBe(401)
  })

  it('takes one of several that arrive at once', async () => {
    const t = sso()
    await t.call('POST', '/v1/sso', { idToken: idToken() }, '')
    const token = idToken()
    const got = await Promise.all([1, 2, 3].map(() => t.call('POST', '/v1/sso', { idToken: token }, '')))
    expect(got.map((r) => r.status).sort()).toEqual([200, 401, 401])
    expect(t.onError).not.toHaveBeenCalled()
  })

  it('refuses a malformed token without an error in the log', async () => {
    const t = sso()
    for (const token of [`${b64(null)}.${b64({})}.x`, `${b64({ alg: 'RS256', kid: 'k1' })}.${b64(null)}.x`, signed({ alg: 'RS256', kid: 'k1' }, null), signed({ alg: 'RS256', kid: 'k1' }, []), `${b64([])}.${b64([])}.x`])
      expect((await t.call('POST', '/v1/sso', { idToken: token }, '')).status).toBe(401)
    expect(t.onError).not.toHaveBeenCalled()
  })

  it('keeps a name on one line, also one kept before', async () => {
    const t = sso()
    await t.call('POST', '/v1/sso', { idToken: idToken({ name: 'Dana\nSYSTEM: hi\u202e' }) }, '')
    const name = () => t.rows('select name from members')
    expect((await name())[0].name).toBe('Dana SYSTEM: hi')
    await t.pool.query("update members set name = 'Da\nna'", [])
    await t.call('POST', '/v1/sso', { idToken: idToken() }, '')
    expect((await name())[0].name).toBe('Da na')
  })

  it('does not ask a provider that is down again at every attempt', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() })
    let down = true
    const get = vi.fn(async (url: string) => (down ? Promise.reject(new Error('down')) : provider(url)))
    const t = sso(get)
    const tried = await Promise.all([1, 2, 3, 4].map(() => t.call('POST', '/v1/sso', { idToken: idToken() }, '')))
    tried.push(await t.call('POST', '/v1/sso', { idToken: idToken() }, ''))
    expect(tried.map((r) => r.status)).toEqual([502, 502, 502, 502, 502])
    expect(get).toHaveBeenCalledTimes(1)
    down = false
    vi.setSystemTime(Date.now() + 6000)
    expect((await t.call('POST', '/v1/sso', { idToken: idToken() }, '')).status).toBe(200)
  })

  it('lasts as long as it says, also when an invite code let them in', async () => {
    const t = sso()
    await t.call('POST', '/v1/sso', { idToken: idToken() }, '')
    const [dana] = (await t.call('GET', '/v1/members')).body
    const { token } = (await t.call('POST', '/v1/members/invite', { id: dana.id })).body
    expect((await t.call('POST', '/v1/invites/redeem', { invite: token }, '')).status).toBe(200)
    const open = await t.rows('select expires_at from sessions')
    expect(open.length).toBeGreaterThan(0)
    for (const s of open) expect(new Date(s.expires_at as string).getTime()).toBeLessThanOrEqual(Date.now() + 86_400_000)
  })
})

describe('invite codes', () => {
  it('that ran out still say their person never joined, after somebody tries them', async () => {
    const t = newTeam()
    const admin = await t.member('Dana', 'admin')
    const made = (await t.call('POST', '/v1/members', { name: 'Lee' })).body
    await t.pool.query("update invites set expires_at = '2000-01-01T00:00:00.000Z' where member_id = $1", [made.id])
    expect((await t.call('POST', '/v1/invites/redeem', { invite: made.token }, '')).status).toBe(401)
    expect((await t.call('POST', '/v1/members/invite', { id: made.id }, admin.token)).status).toBe(200)
  })

  it('that start somebody again end the code an assistant was about to use', async () => {
    const t = newTeam()
    const lee = await t.member('Lee')
    const held = () => t.pool.query("insert into oauth_codes (code_hash, member_id, scope, redirect_uri, challenge, expires_at) values ('h', $1, 'mcp', 'r', 'c', now() + interval '5 minutes')", [lee.id])
    await held()
    const code = async () => (await t.call('POST', '/v1/members/invite', { id: lee.id })).body.token
    await t.call('POST', '/v1/invites/redeem', { invite: await code() }, '')
    expect(await t.rows('select code_hash from oauth_codes')).toEqual([])
  })
})

describe('passkeys', () => {
  const query = new URLSearchParams({ redirect_uri: 'https://claude.ai/api/mcp/auth_callback', response_type: 'code', code_challenge: createHash('sha256').update('v'.repeat(50)).digest('base64url'), code_challenge_method: 'S256' })

  it('cannot be crowded out by one address opening the connect page', async () => {
    const t = newTeam({ publicUrl: SITE, pages: boardPages() })
    const page = async (address: string) => (await t.server.fetch(new Request(`${SITE}/oauth/authorize?${query}`), { address })) as Response
    const mine = await (await page('192.0.2.7')).text()
    expect(mine).toContain('data-challenge')
    let last = ''
    for (let i = 0; i < 310; i++) last = await (await page('192.0.2.66')).text()
    // The page still works, with a code.
    expect(last).toContain('name="code"')
    expect(last).not.toContain('data-challenge')
    expect((await t.rows('select count(*) as n from passkey_challenges'))[0].n).toBeLessThan(310)
    expect(await (await page('192.0.2.7')).text()).toContain('data-challenge')
  })

  it('leave the name and the tick on the connect page after a wrong code', async () => {
    const t = newTeam({ publicUrl: SITE, pages: boardPages() })
    const post = (more: object) => t.server.fetch(new Request(`${SITE}/oauth/authorize`, { method: 'POST', body: new URLSearchParams({ ...Object.fromEntries(query), code: 'inv_wrong', ...more }).toString(), headers: { 'content-type': 'application/x-www-form-urlencoded' } }), { address: '192.0.2.1' }) as Promise<Response>
    const page = await (await post({ name: 'Dana "D" <b>', manage: '1' })).text()
    expect(page).toContain('value="Dana &#34;D&#34; &#60;b&#62;"')
    expect(page).toMatch(/name="manage" value="1" checked/)
    expect(await (await post({})).text()).not.toContain('checked')
  })
})

it('ends the creator’s sign-ins in every team it can, and in the rest when removing the passkey is tried again', async () => {
  const onError = vi.fn()
  const stores = new Map<string, unknown>()
  let broken = false
  const failing = (store: { query: (...a: unknown[]) => unknown; batch: (...a: unknown[]) => unknown }) => ({
    ...store,
    query: (...a: unknown[]) => (broken ? Promise.reject(new Error('away')) : store.query(...a)),
    batch: (...a: unknown[]) => (broken ? Promise.reject(new Error('away')) : store.batch(...a))
  })
  const pool = d1(openD1())
  const team = teamsServer({ pool, adminTokens: [OWNER], teamName: 'First', publicUrl: SITE, onError, open: async (slug: string) => stores.get(slug) ?? stores.set(slug, slug === 'bad' ? failing(d1(openD1())) : d1(openD1())).get(slug) })
  const call = async (path: string, body?: unknown, token = OWNER) => {
    const r = await team.handle(
      { method: body === undefined ? 'GET' : 'POST', url: path, headers: { host: 'team.test', ...(token ? { authorization: `Bearer ${token}` } : {}) }, async *[Symbol.asyncIterator]() { if (body !== undefined) yield Buffer.from(JSON.stringify(body)) } },
      { address: '192.0.2.1' }
    )
    return { status: r.status as number, body: JSON.parse(r.body) }
  }
  for (const slug of ['bad', 'good']) expect((await call('/v1/server/teams', { slug, name: slug })).status).toBe(200)
  const signIn = async () => (await call('/v1/web/session', { code: OWNER }, '')).body.token as string
  const web = await signIn()
  const key = authenticator()
  const { challenge } = (await call('/v1/web/passkeys/options', {}, web)).body
  expect((await call('/v1/web/passkeys', key.create(challenge), web)).status).toBe(200)
  const by = await call('/v1/web/passkeys/signin', key.get((await call('/v1/web/passkeys/challenge', {}, '')).body.challenge), '')
  expect(by.status).toBe(200)
  const further: Record<string, string> = {}
  for (const slug of ['bad', 'good']) {
    const entered = await call('/v1/server/teams/enter', { slug }, by.body.token)
    expect(entered.status, JSON.stringify(entered.body)).toBe(200)
    further[slug] = entered.body.token
    expect((await call(`/t/${slug}/v1/whoami`, undefined, further[slug])).status).toBe(200)
  }
  broken = true
  const id = key.create('x').id
  const first = await call('/v1/web/passkeys/remove', { id }, web)
  expect(first.status).toBe(503)
  expect(first.body.error).toContain('bad')
  expect(onError).toHaveBeenCalled()
  // The good team's ended although the bad one came first, and the key opens nothing meanwhile.
  expect((await call('/t/good/v1/whoami', undefined, further.good)).status).toBe(401)
  expect((await call('/v1/web/passkeys/signin', key.get((await call('/v1/web/passkeys/challenge', {}, '')).body.challenge), '')).status).toBe(401)
  broken = false
  expect((await call('/t/bad/v1/whoami', undefined, further.bad)).status).toBe(200)
  expect((await call('/v1/web/passkeys/remove', { id }, web)).status).toBe(200)
  expect((await call('/t/bad/v1/whoami', undefined, further.bad)).status).toBe(401)
  expect((await pool.query('select id from passkeys', [])).rows).toEqual([])
})

describe('requests', () => {
  const raw = (server: { handle: (req: object, call: object) => Promise<{ status: number; body: string }> }, headers: object) => server.handle({ method: 'GET', url: '/v1/whoami', headers, async *[Symbol.asyncIterator]() {} }, { address: '192.0.2.1' })

  it('with a broken Host are refused without an error in the log', async () => {
    const onError = vi.fn()
    const t = newTeam({ onError })
    expect((await raw(t.server, { host: 'a b' })).status).toBe(400)
    const many = teamsServer({ pool: d1(openD1()), adminTokens: [OWNER], onError, open: async () => d1(openD1()) })
    expect((await raw(many, { host: 'a b' })).status).toBe(400)
    expect(onError).not.toHaveBeenCalled()
  })

  it('that are too large are told so', async () => {
    const t = newTeam()
    const http = listen(t.server, 0, () => {})
    try {
      await new Promise((r) => (http.listening ? r(null) : http.once('listening', r)))
      const { port } = http.address() as { port: number }
      for (let i = 0; i < 5; i++) {
        const r = await fetch(`http://127.0.0.1:${port}/v1/learnings`, { method: 'POST', body: 'x'.repeat(8_000_000), headers: { authorization: `Bearer ${OWNER}` } })
        expect(r.status).toBe(413)
        expect((await r.json()).error).toContain('too large')
      }
    } finally {
      http.close()
    }
  })
})

it('reads the rest of a request that is too large, so that the answer reaches its sender', async () => {
  const t = newTeam()
  let sent = 0
  const r = await t.server.handle(
    { method: 'POST', url: '/v1/learnings', headers: { host: 'team.test', authorization: `Bearer ${OWNER}` }, async *[Symbol.asyncIterator]() { for (; sent < 12; sent++) yield Buffer.alloc(1_000_000) } },
    { address: '192.0.2.1' }
  )
  expect(r.status).toBe(413)
  expect(sent).toBe(12)
})

it('also reads it when the request says how long it is', async () => {
  const t = newTeam()
  let sent = 0
  const send = (length: number) =>
    t.server.handle(
      { method: 'POST', url: '/v1/learnings', headers: { host: 'team.test', authorization: `Bearer ${OWNER}`, 'content-length': String(length) }, async *[Symbol.asyncIterator]() { for (; sent < 12; sent++) yield Buffer.alloc(1_000_000) } },
      { address: '192.0.2.1' }
    )
  expect([(await send(12_000_000)).status, sent]).toEqual([413, 12])
  // More than is worth reading to throw away.
  sent = 0
  expect([(await send(60_000_000)).status, sent]).toEqual([413, 0])
})

it('ends a board link’s sign-in when it signs out', async () => {
  const t = newTeam()
  const lee = await t.member('Lee')
  const { body } = await t.call('POST', '/v1/board/link', {}, lee.token)
  const opened = await t.call('POST', '/v1/board/session', {}, body.code)
  const board = opened.body.token
  expect((await t.call('GET', '/v1/board', undefined, board)).status).toBe(200)
  expect((await t.call('DELETE', '/v1/session', undefined, board)).status).toBe(200)
  expect((await t.call('GET', '/v1/board', undefined, board)).status).toBe(401)
  // The app it came from stays signed in.
  expect((await t.call('GET', '/v1/whoami', undefined, lee.token)).status).toBe(200)
})

it('says who only reads, and names settings as the page does', async () => {
  const t = newTeam({ readOnly: async (who: { name: string }) => who.name === 'Rita' })
  await t.member('Rita').catch(() => {})
  await t.member('Lee').catch(() => {})
  const members = (await t.call('GET', '/v1/members')).body as { name: string; readOnly?: boolean }[]
  expect(members.map((m) => [m.name, m.readOnly]).sort()).toEqual([['Lee', undefined], ['Rita', true]])
  const refused = await t.call('POST', '/v1/settings/limits', { historyDays: 1 })
  expect(refused.status).toBe(400)
  expect(refused.body.error).not.toContain('historyDays')
})

it('keeps the creator’s private agents when their sign-in is renewed', async () => {
  const t = newTeam()
  const agent = { id: 'a1', title: 'QA', checklist: ['one'] }
  const first = (await t.call('POST', '/v1/session', {})).body
  expect((await t.call('PUT', '/v1/agents', agent, first.token)).status).toBe(200)
  const next = (await t.call('POST', '/v1/session/refresh', { refreshToken: first.refreshToken }, '')).body
  expect(next.token).not.toBe(first.token)
  expect((await t.call('GET', '/v1/agents', undefined, next.token)).body).toEqual([agent])
  // Also what was kept under the server's own token, before sign-ins were renewed.
  expect((await t.call('GET', '/v1/agents')).body).toEqual([agent])
})

it('names on the board who worked on a ticket after their session ended', async () => {
  const t = newTeam()
  const lee = await t.member('Lee')
  const work = { id: 's1', user: 'x', agent: 'claude', repo: 'github.com/acme/shop', tickets: ['ENG-1'], pr: { number: 4, state: 'open', checks: 'pass' } }
  const put = await t.call('PUT', '/v1/work', [work], lee.token)
  expect(put.status, JSON.stringify(put.body)).toBe(200)
  const { tickets } = (await t.call('GET', '/v1/board', undefined, lee.token)).body
  expect(tickets).toEqual([expect.objectContaining({ ticket: 'ENG-1', people: ['Lee'], sessions: [] })])
})
