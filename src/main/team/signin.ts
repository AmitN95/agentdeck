import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'

/**
 * Single sign-on for a desktop app (RFC 8252): the browser signs you in at your identity provider, which hands a code
 * back to a port only this computer can reach. PKCE ties the code to this run of the app. The ID token it buys goes to
 * the team server, which checks it and answers with your own sign-in.
 */
export interface SignedIn {
  refreshToken?: string
  expiresIn?: number
  token: string
  name: string
  team: string
}

const b64 = (b: Buffer) => b.toString('base64url')
const WAIT = 5 * 60_000

/** https, or this computer (a server on it, or the near end of a tunnel). */
export function safeServer(url: string): string {
  const u = new URL(url.trim())
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname))) throw new Error('The server address has to start with https://.')
  return u.href.replace(/\/+$/, '')
}

async function json<T>(url: string, init: RequestInit, get: typeof fetch): Promise<T> {
  const res = await get(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(15_000) })
  const out = (await res.json().catch(() => null)) as (T & { error?: string; error_description?: string }) | null
  if (!res.ok || !out) throw new Error(out?.error_description || out?.error || `${new URL(url).host} answered ${res.status}.`)
  return out
}

const https = (url: string | undefined): string => {
  if (!url?.startsWith('https://')) throw new Error('The identity provider gave an address that is not https.')
  return url
}

export async function signIn(server: string, open: (url: string) => unknown, get: typeof fetch = fetch, wait = WAIT): Promise<SignedIn> {
  const base = safeServer(server)
  const config = await json<{ issuer: string; clientId: string; clientSecret?: string }>(`${base}/v1/sso`, {}, get).catch((e: Error) => {
    throw new Error(/no single sign-on|404/.test(e.message) ? 'This team server has no single sign-on. Ask for an invite code instead.' : e.message)
  })
  const provider = await json<{ issuer: string; authorization_endpoint: string; token_endpoint: string }>(`${https(config.issuer).replace(/\/$/, '')}/.well-known/openid-configuration`, {}, get)
  if (provider.issuer !== config.issuer) throw new Error('The identity provider is not the one the team server named.')
  const verifier = b64(randomBytes(32))
  const state = b64(randomBytes(16))

  let redirect = ''
  const code = await new Promise<string>((resolve, reject) => {
    const http = createServer((req, res) => {
      // Anything on this computer can reach the port: a request that does not parse is ignored, not thrown.
      const url = URL.parse(req.url ?? '/', 'http://127.0.0.1')
      if (!url) return void res.writeHead(400).end()
      // Anything without our state is not the answer to this sign-in: ignored, and the wait goes on.
      if (url.pathname !== '/callback' || url.searchParams.get('state') !== state) return void res.writeHead(404).end()
      const got = url.searchParams.get('code')
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', connection: 'close' }).end(got ? 'Signed in. You can close this tab and go back to AgentDeck.' : 'Sign-in was not completed. Go back to AgentDeck.')
      finish()
      if (got) resolve(got)
      else reject(new Error('Sign-in was cancelled.'))
    })
    const timer = setTimeout(() => (finish(), reject(new Error('No sign-in arrived in time. Try again.'))), wait)
    const finish = () => {
      clearTimeout(timer)
      http.close()
    }
    http.on('error', reject)
    http.listen(0, '127.0.0.1', () => {
      redirect = `http://127.0.0.1:${(http.address() as { port: number }).port}/callback`
      const auth = new URL(https(provider.authorization_endpoint))
      for (const [k, v] of Object.entries({ client_id: config.clientId, redirect_uri: redirect, response_type: 'code', scope: 'openid email profile', state, code_challenge: b64(createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256' })) auth.searchParams.set(k, v)
      void open(auth.href)
    })
  })

  const { id_token } = await json<{ id_token?: string }>(https(provider.token_endpoint), {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirect, client_id: config.clientId, code_verifier: verifier, ...(config.clientSecret ? { client_secret: config.clientSecret } : {}) }).toString()
  }, get)
  if (!id_token) throw new Error('The identity provider sent no ID token.')
  return json<SignedIn>(`${base}/v1/sso`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ idToken: id_token }) }, get)
}
