import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { safeServer, signIn } from './signin'

/** A stand-in team server and identity provider behind fetch; the browser is the `open` callback. */
function world(overrides: Record<string, () => Response> = {}) {
  const seen: { challenge?: string; body?: URLSearchParams; sent?: unknown } = {}
  const answers: Record<string, () => Response> = {
    'GET https://team.test/v1/sso': () => Response.json({ issuer: 'https://id.test', clientId: 'app' }),
    'GET https://id.test/.well-known/openid-configuration': () => Response.json({ issuer: 'https://id.test', authorization_endpoint: 'https://id.test/auth', token_endpoint: 'https://id.test/token' }),
    'POST https://id.test/token': () => Response.json({ id_token: 'the-id-token' }),
    'POST https://team.test/v1/sso': () => Response.json({ token: 'sso_x', name: 'Dana', team: 'Acme' }),
    ...overrides
  }
  const get = (async (url: string, init: RequestInit) => {
    const key = `${init.method ?? 'GET'} ${url}`
    if (key === 'POST https://id.test/token') seen.body = new URLSearchParams(init.body as string)
    if (key === 'POST https://team.test/v1/sso') seen.sent = JSON.parse(init.body as string)
    return answers[key]?.() ?? new Response('{}', { status: 404 })
  }) as typeof fetch
  const browser = (answer: (state: string) => string) => async (url: string) => {
    const u = new URL(url)
    seen.challenge = u.searchParams.get('code_challenge')!
    const back = u.searchParams.get('redirect_uri')!
    // Someone else's request to the port is ignored.
    await fetch(`${back}?state=wrong&code=stolen`)
    await fetch(`${back}?${answer(u.searchParams.get('state')!)}`)
  }
  return { get, browser, seen }
}

describe('signing in with a company account', () => {
  it('trades the browser’s code for a sign-in on the team server, with PKCE', async () => {
    const { get, browser, seen } = world()
    await expect(signIn('https://team.test/', browser((state) => `state=${state}&code=c1`), get)).resolves.toEqual({ token: 'sso_x', name: 'Dana', team: 'Acme' })
    expect(seen.body!.get('code')).toBe('c1')
    expect(createHash('sha256').update(seen.body!.get('code_verifier')!).digest('base64url')).toBe(seen.challenge)
    expect(seen.sent).toEqual({ idToken: 'the-id-token' })
  })

  it('says why it did not work', async () => {
    const cancelled = world()
    await expect(signIn('https://team.test', cancelled.browser((state) => `state=${state}&error=access_denied`), cancelled.get)).rejects.toThrow('cancelled')
    const off = world({ 'GET https://team.test/v1/sso': () => Response.json({ error: 'this team has no single sign-on' }, { status: 404 }) })
    await expect(signIn('https://team.test', () => {}, off.get)).rejects.toThrow('invite code')
    const refused = world({ 'POST https://team.test/v1/sso': () => Response.json({ error: 'sign-in refused: wrong domain' }, { status: 401 }) })
    await expect(signIn('https://team.test', refused.browser((s) => `state=${s}&code=c`), refused.get)).rejects.toThrow('wrong domain')
    const mixed = world({ 'GET https://id.test/.well-known/openid-configuration': () => Response.json({ issuer: 'https://evil.test', authorization_endpoint: 'https://evil.test/a', token_endpoint: 'https://evil.test/t' }) })
    await expect(signIn('https://team.test', () => {}, mixed.get)).rejects.toThrow('not the one')
    const slow = world()
    await expect(signIn('https://team.test', () => {}, slow.get, 20)).rejects.toThrow('in time')
  })

  it('only talks to a server over https, or on this computer', () => {
    expect(safeServer('http://127.0.0.1:8787/')).toBe('http://127.0.0.1:8787')
    expect(() => safeServer('http://team.test')).toThrow('https')
  })
})

it('says which server answered when the answer is not JSON (a proxy’s own page)', async () => {
  const w = world({ 'GET https://id.test/.well-known/openid-configuration': () => new Response('<html>Bad gateway</html>', { status: 502 }) })
  await expect(signIn('https://team.test', w.browser((s) => `state=${s}&code=c`), w.get)).rejects.toThrow('id.test answered 502.')
})
