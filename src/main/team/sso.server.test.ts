import { generateKeyPairSync, sign } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { signIn } from './signin'
// @ts-expect-error: the server is plain JavaScript
import { teamServer } from '../../../server/core.mjs'
// @ts-expect-error: the server is plain JavaScript
import { d1 } from '../../../server/d1.mjs'
// @ts-expect-error: the server is plain JavaScript
import { ssoSettings } from '../../../server/sso.mjs'
// @ts-expect-error: a test helper in plain JavaScript
import { openD1 } from '../../../scripts/team-test/d1.mjs'

const OWNER = 'o'.repeat(40)
const ISSUER = 'https://id.test'
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')

let n = 0
function idToken(more: object = {}, key = privateKey, head: object = {}) {
  const now = Math.floor(Date.now() / 1000)
  const body = `${b64({ alg: 'RS256', kid: 'k1', ...head })}.${b64({ iss: ISSUER, aud: 'app', sub: 'u1', email: 'Dana@acme.test', email_verified: true, name: 'Dana', iat: now, exp: now + 600, jti: ++n, ...more })}`
  return `${body}.${sign('RSA-SHA256', Buffer.from(body), key).toString('base64url')}`
}

const provider = async (url: string) =>
  Response.json(url.endsWith('openid-configuration') ? { jwks_uri: `${ISSUER}/keys` } : { keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1' }] })

function team(env: object = {}) {
  const oidc = ssoSettings({ OIDC_ISSUER: ISSUER, OIDC_CLIENT_ID: 'app', OIDC_DOMAINS: 'acme.test', ...env })
  const server = teamServer({ pool: d1(openD1()), adminTokens: [OWNER], teamName: 'Acme', oidc, oidcFetch: provider })
  return async (method: string, path: string, body?: unknown, token?: string) => {
    const r: Response = await server.fetch(new Request(`https://team.test${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: token ? { authorization: `Bearer ${token}` } : {} }), { address: '192.0.2.1' })
    return { status: r.status, body: await r.json().catch(() => null) }
  }
}

describe('single sign-on', () => {
  it('makes a member on the first sign-in, finds them again, and each sign-in works by itself', async () => {
    const call = team()
    expect((await call('GET', '/v1/sso')).body).toEqual({ issuer: ISSUER, clientId: 'app', team: 'Acme' })
    const first = (await call('POST', '/v1/sso', { idToken: idToken() })).body
    const second = (await call('POST', '/v1/sso', { idToken: idToken({ email: 'd.levi@acme.test' }) })).body
    expect(first).toMatchObject({ name: 'Dana', team: 'Acme' })
    for (const t of [first.token, second.token]) expect((await call('GET', '/v1/whoami', undefined, t)).body).toMatchObject({ name: 'Dana', role: 'member' })
    const members = (await call('GET', '/v1/members', undefined, OWNER)).body
    expect(members).toHaveLength(1)
    await call('POST', '/v1/members/revoke', { id: members[0].id }, OWNER)
    expect((await call('GET', '/v1/whoami', undefined, first.token)).status).toBe(401)
    expect((await call('POST', '/v1/sso', { idToken: idToken() })).status).toBe(403)
  })

  it.each([
    ['another signer', () => idToken({}, other)],
    ['no signature', () => idToken({}, privateKey, { alg: 'none' })],
    ['an unknown key', () => idToken({}, privateKey, { kid: 'k2' })],
    ['another issuer', () => idToken({ iss: 'https://evil.test' })],
    ['another app', () => idToken({ aud: 'other' })],
    ['an old token', () => idToken({ iat: Math.floor(Date.now() / 1000) - 3600 })],
    ['another domain', () => idToken({ email: 'x@evil.test' })],
    ['an unverified address', () => idToken({ email_verified: false })],
    ['nonsense', () => 'not.a.token']
  ])('refuses %s', async (_name, token) => {
    expect((await team()('POST', '/v1/sso', { idToken: token() })).status).toBe(401)
  })

  it('takes one ID token once', async () => {
    const call = team()
    const token = idToken()
    expect((await call('POST', '/v1/sso', { idToken: token })).status).toBe(200)
    expect((await call('POST', '/v1/sso', { idToken: token })).status).toBe(401)
  })

  it('is off unless set up whole', async () => {
    expect(ssoSettings({})).toBeNull()
    expect(() => ssoSettings({ OIDC_ISSUER: ISSUER, OIDC_CLIENT_ID: 'app' })).toThrow('OIDC_DOMAINS')
    expect(() => ssoSettings({ OIDC_ISSUER: ISSUER, OIDC_CLIENT_ID: 'app', OIDC_DOMAINS: 'a.test', OIDC_SESSION_DAYS: '0' })).toThrow('days')
    const server = teamServer({ pool: d1(openD1()), adminTokens: [OWNER] })
    expect((await server.fetch(new Request('https://team.test/v1/sso'), { address: '192.0.2.1' })).status).toBe(404)
  })

  it('works from end to end: the app’s sign-in against the server, with a stand-in provider', async () => {
    const oidc = ssoSettings({ OIDC_ISSUER: ISSUER, OIDC_CLIENT_ID: 'app', OIDC_DOMAINS: 'acme.test' })
    const server = teamServer({ pool: d1(openD1()), adminTokens: [OWNER], teamName: 'Acme', oidc, oidcFetch: provider })
    const get = (async (url: string, init: RequestInit) => {
      if (new URL(url).origin === 'https://team.test') return server.fetch(new Request(url, init), { address: '192.0.2.1' })
      if (url === `${ISSUER}/.well-known/openid-configuration`) return Response.json({ issuer: ISSUER, authorization_endpoint: `${ISSUER}/auth`, token_endpoint: `${ISSUER}/token` })
      return Response.json({ id_token: idToken() })
    }) as typeof fetch
    const browser = async (url: string) => {
      const u = new URL(url)
      await fetch(`${u.searchParams.get('redirect_uri')}?state=${u.searchParams.get('state')}&code=c`)
    }
    const got = await signIn('https://team.test', browser, get)
    expect(got).toMatchObject({ name: 'Dana', team: 'Acme' })
    expect((await server.fetch(new Request('https://team.test/v1/whoami', { headers: { authorization: `Bearer ${got.token}` } }), { address: '192.0.2.1' })).status).toBe(200)
  })

  it('stops an offboarded person’s agent tokens too, once their sign-in has run out', async () => {
    const db = openD1()
    const oidc = ssoSettings({ OIDC_ISSUER: ISSUER, OIDC_CLIENT_ID: 'app', OIDC_DOMAINS: 'acme.test' })
    const server = teamServer({ pool: d1(db), adminTokens: [OWNER], oidc, oidcFetch: provider })
    const call = (path: string, token?: string, body?: object) =>
      server.fetch(new Request(`https://team.test${path}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: token ? { authorization: `Bearer ${token}` } : {} }), { address: '192.0.2.1' })
    const { token } = await (await call('/v1/sso', undefined, { idToken: idToken() })).json()
    const agent = (await (await call('/v1/agent-token', token, { name: 'ci' })).json()).token
    expect((await call('/v1/claims?repo=r', agent)).status).toBe(200)
    db.exec("update sso_sessions set expires_at = '2000-01-01T00:00:00.000Z'")
    expect((await call('/v1/claims?repo=r', agent)).status).toBe(401)
    expect((await call('/v1/whoami', token)).status).toBe(401)
  })
})
