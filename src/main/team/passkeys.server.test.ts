// @vitest-environment node
// Passkeys for the web page: added only from that page, signing in only there, and a signature that holds up.
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
// @ts-expect-error: the server is plain JavaScript
import { teamServer } from '../../../server/core.mjs'
// @ts-expect-error: the server is plain JavaScript
import { d1 } from '../../../server/d1.mjs'
// @ts-expect-error: the server is plain JavaScript
import { boardPages } from '../../../server/http.mjs'
// @ts-expect-error: a test helper in plain JavaScript
import { openD1 } from '../../../scripts/team-test/d1.mjs'
import { join } from './test/join'

const OWNER = 'o'.repeat(40)
const SITE = 'https://team.test'
const sha = (s: string | Buffer) => createHash('sha256').update(s).digest()
const b64 = (b: Buffer) => b.toString('base64url')

/** A browser with a security key, as far as the server can tell. */
function authenticator(origin = SITE, rpId = 'team.test') {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const id = randomBytes(20)
  let count = 0
  const data = (flags: number, n: number, rest = Buffer.alloc(0)) => {
    const c = Buffer.alloc(4)
    c.writeUInt32BE(n)
    return Buffer.concat([sha(rpId), Buffer.from([flags]), c, rest])
  }
  const client = (type: string, challenge: string) => Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }))
  return {
    create(challenge: string) {
      const length = Buffer.alloc(2)
      length.writeUInt16BE(id.length)
      return { id: b64(id), clientDataJSON: b64(client('webauthn.create', challenge)), authenticatorData: b64(data(0x45, 0, Buffer.concat([Buffer.alloc(16), length, id]))), publicKey: b64(publicKey.export({ format: 'der', type: 'spki' })), name: 'Test key' }
    },
    get(challenge: string, { flags = 0x05, n = ++count, key = privateKey } = {}) {
      const c = client('webauthn.get', challenge)
      const d = data(flags, n)
      return { id: b64(id), clientDataJSON: b64(c), authenticatorData: b64(d), signature: b64(sign('sha256', Buffer.concat([d, sha(c)]), key)) }
    }
  }
}

async function team(options: object = {}) {
  const pool = d1(openD1())
  const server = teamServer({ pool, adminTokens: [OWNER], pages: boardPages(), publicUrl: SITE, ...options })
  const raw = (method: string, path: string, body?: string, headers: object = {}): Promise<Response> => server.fetch(new Request(`${SITE}${path}`, { method, body, headers: headers as Record<string, string> }), { address: '192.0.2.1' })
  const send = async (method: string, path: string, body?: unknown, token = '') => {
    const r = await raw(method, path, body === undefined ? undefined : JSON.stringify(body), token ? { authorization: `Bearer ${token}` } : {})
    return { status: r.status, body: await r.json() }
  }
  const code = async (id: string) => (await send('POST', '/v1/members/invite', { id }, OWNER)).body.token as string
  const member = async (name: string) => {
    const made = (await send('POST', '/v1/members', { name }, OWNER)).body
    const app: string = await join(server, made.token)
    const web: string = (await send('POST', '/v1/web/session', { code: await code(made.id) })).body.token
    return { id: made.id as string, app, web }
  }
  const register = async (web: string, key = authenticator()) => {
    const { challenge } = (await send('POST', '/v1/web/passkeys/options', {}, web)).body
    return { key, out: await send('POST', '/v1/web/passkeys', key.create(challenge), web) }
  }
  const challenge = async () => (await send('POST', '/v1/web/passkeys/challenge', {})).body.challenge as string
  const signIn = (sent: object) => send('POST', '/v1/web/passkeys/signin', sent)
  return { pool, server, raw, send, code, member, register, challenge, signIn }
}

describe('passkeys', () => {
  it('are added from the web page and then sign that person in to it, and only to it', async () => {
    const t = await team()
    const dana = await t.member('Dana')
    const { key, out } = await t.register(dana.web)
    expect(out).toMatchObject({ status: 200 })
    const signed = await t.signIn(key.get(await t.challenge()))
    expect(signed.status).toBe(200)
    expect((await t.send('GET', '/v1/whoami', undefined, signed.body.token)).body).toMatchObject({ name: 'Dana', role: 'member' })
    // A web page sign-in, so nothing an app or an agent does.
    expect((await t.send('POST', '/v1/agent-token', {}, signed.body.token)).status).toBe(403)
    expect((await t.send('GET', '/v1/web/passkeys', undefined, signed.body.token)).body).toMatchObject([{ name: 'Test key', site: 'team.test' }])
  })

  it('cannot be added by anything with a token on disk', async () => {
    const t = await team()
    const dana = await t.member('Dana')
    const agent = (await t.send('POST', '/v1/agent-token', {}, dana.app)).body.token
    for (const token of [dana.app, agent, OWNER]) {
      expect((await t.send('POST', '/v1/web/passkeys/options', {}, token)).status).toBe(403)
      expect((await t.send('POST', '/v1/web/passkeys', {}, token)).status).toBe(403)
    }
  })

  it('refuse a wrong key, site, challenge, person or counter', async () => {
    const t = await team()
    const dana = await t.member('Dana')
    const { key } = await t.register(dana.web)
    const status = async (sent: object) => (await t.signIn(sent)).status
    const other = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey
    expect(await status(key.get(await t.challenge(), { key: other }))).toBe(401)
    expect(await status(key.get('made-up-by-the-caller'))).toBe(401)
    // Present but not verified.
    expect(await status(key.get(await t.challenge(), { flags: 0x01 }))).toBe(401)
    expect(await status(authenticator().get(await t.challenge()))).toBe(401)
    const once = key.get(await t.challenge(), { n: 7 })
    expect(await status(once)).toBe(200)
    expect(await status(once)).toBe(401)
    expect(await status(key.get(await t.challenge(), { n: 7 }))).toBe(401)
    // Too many failures from one address are held back.
    for (let i = 0; i < 30; i++) await status(key.get('x'))
    expect((await t.send('POST', '/v1/web/passkeys/challenge', {})).status).toBe(429)
  })

  it('takes no registration for another site, or with a challenge made for somebody else', async () => {
    const t = await team()
    const dana = await t.member('Dana')
    const noa = await t.member('Noa')
    expect((await t.register(dana.web, authenticator('https://evil.test', 'evil.test'))).out.status).toBe(401)
    const theirs = (await t.send('POST', '/v1/web/passkeys/options', {}, noa.web)).body.challenge
    expect((await t.send('POST', '/v1/web/passkeys', authenticator().create(theirs), dana.web)).status).toBe(401)
    expect((await t.send('POST', '/v1/web/passkeys', authenticator().create(await t.challenge()), dana.web)).status).toBe(401)
  })

  it('stop working when removed, when the member is, and when they start again with a new code', async () => {
    const t = await team()
    const dana = await t.member('Dana')
    const first = (await t.register(dana.web)).key
    await t.send('POST', '/v1/web/passkeys/remove', { id: first.create('x').id }, dana.web)
    expect((await t.signIn(first.get(await t.challenge()))).status).toBe(401)
    const second = (await t.register(dana.web)).key
    await join(t.server, await t.code(dana.id))
    expect((await t.signIn(second.get(await t.challenge()))).status).toBe(401)
    const noa = await t.member('Noa')
    const third = (await t.register(noa.web)).key
    await t.send('POST', '/v1/members/revoke', { id: noa.id }, OWNER)
    expect((await t.signIn(third.get(await t.challenge()))).status).toBe(401)
  })

  it('are not for somebody who signs in with single sign-on', async () => {
    const t = await team()
    const dana = await t.member('Dana')
    const { key } = await t.register(dana.web)
    await t.pool.query("insert into sso_members (issuer, subject, member_id, email) values ('i', 's', $1, 'd@x.test')", [dana.id])
    expect((await t.signIn(key.get(await t.challenge()))).status).toBe(401)
    expect((await t.send('POST', '/v1/web/passkeys/options', {}, dana.web)).status).toBe(409)
  })

  it('takes what a removed or planted key opened with it', async () => {
    const t = await team()
    const dana = await t.member('Dana')
    const planted = (await t.register(dana.web)).key
    const theirs = (await t.signIn(planted.get(await t.challenge()))).body.token as string
    await t.send('POST', '/v1/web/passkeys/remove', { id: planted.create('x').id }, dana.web)
    expect((await t.send('GET', '/v1/whoami', undefined, theirs)).status).toBe(401)
    // The one who removed it stays signed in, and so does their app.
    expect((await t.send('GET', '/v1/whoami', undefined, dana.web)).status).toBe(200)
    expect((await t.send('GET', '/v1/whoami', undefined, dana.app)).status).toBe(200)

    const again = (await t.register(dana.web)).key
    const open = (await t.signIn(again.get(await t.challenge()))).body.token as string
    // A new code, used in a browser, starts again: keys and browser sign-ins go.
    await t.send('POST', '/v1/web/session', { code: await t.code(dana.id) })
    expect((await t.send('GET', '/v1/whoami', undefined, open)).status).toBe(401)
    expect((await t.signIn(again.get(await t.challenge()))).status).toBe(401)
    expect((await t.send('GET', '/v1/whoami', undefined, dana.app)).status).toBe(200)
  })

  it('keeps the waiting sign-in challenges to a number, however fast they are asked for', async () => {
    const t = await team()
    await Promise.all(Array.from({ length: 2100 }, () => t.challenge()))
    await t.challenge()
    expect(Number((await t.pool.query('select count(*)::int as n from passkey_challenges')).rows[0].n)).toBeLessThanOrEqual(2101)
    for (let i = 0; i < 20; i++) await t.challenge()
    expect(Number((await t.pool.query('select count(*)::int as n from passkey_challenges')).rows[0].n)).toBeLessThanOrEqual(2000)
  })

  it('are not offered at an IP address, where a browser refuses them', () => {
    const here = (hostname: string) => {
      const window: { passkeys?: { here: () => boolean } } & Record<string, unknown> = { isSecureContext: true, PublicKeyCredential: {} }
      runInNewContext(readFileSync('server/web/passkey.js', 'utf8'), { window, navigator: { credentials: {} }, location: { hostname }, document: { getElementById: () => null } })
      return window.passkeys!.here()
    }
    expect([here('localhost'), here('team.test'), here('127.0.0.1'), here('[::1]')]).toEqual([true, true, false, false])
  })

  it('connect an assistant in place of a code', async () => {
    const t = await team()
    const dana = await t.member('Dana')
    const { key } = await t.register(dana.web)
    const query = new URLSearchParams({ redirect_uri: 'https://claude.ai/api/mcp/auth_callback', response_type: 'code', code_challenge: b64(sha('v'.repeat(50))), code_challenge_method: 'S256' })
    const page = await (await t.raw('GET', `/oauth/authorize?${query}`)).text()
    const challenge = /data-challenge="([\w-]+)"/.exec(page)![1]
    const post = (passkey: object) => t.raw('POST', '/oauth/authorize', new URLSearchParams({ ...Object.fromEntries(query), passkey: JSON.stringify(passkey) }).toString(), { 'content-type': 'application/x-www-form-urlencoded' })
    const ok = await post(key.get(challenge))
    expect(ok.status).toBe(302)
    expect(ok.headers.get('location')).toContain('claude.ai/api/mcp/auth_callback?code=')
    expect((await post(key.get(challenge))).status).toBe(400)
  })
})
