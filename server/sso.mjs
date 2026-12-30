// Single sign-on (OpenID Connect). The app signs the person in with your identity provider in their browser and sends
// the ID token here. It is checked against the provider's published keys, and in return the person gets a sign-in of
// their own that lasts SSO_DAYS, so someone removed at the provider loses the team within that time (an admin can also
// remove them at once). Off unless OIDC_ISSUER, OIDC_CLIENT_ID and OIDC_DOMAINS are set.
import { createHash, createPublicKey, randomBytes, randomUUID, verify } from 'node:crypto'
import { cut, oneLine } from './input.mjs'

export const TOKEN_MAX_AGE = 300
const DAY = 86_400_000
/** How long a provider that did not answer is left alone. */
const RETRY_AFTER = 5_000
const sha256 = (s) => createHash('sha256').update(s).digest('hex')

/** The settings from the environment, or null when single sign-on is off. Throws when it is half set up. */
export function ssoSettings(env) {
  const { OIDC_ISSUER: issuer, OIDC_CLIENT_ID: clientId, OIDC_CLIENT_SECRET: clientSecret, OIDC_DOMAINS: domains } = env
  if (!issuer && !clientId) return null
  const list = (domains ?? '').split(',').map((d) => d.trim().toLowerCase()).filter(Boolean)
  if (!issuer?.startsWith('https://') || !clientId || !list.length) throw new Error('single sign-on needs OIDC_ISSUER (https), OIDC_CLIENT_ID and OIDC_DOMAINS')
  const days = Number(env.OIDC_SESSION_DAYS || 30)
  if (!Number.isInteger(days) || days < 1 || days > 365) throw new Error('OIDC_SESSION_DAYS must be a number of days, 1 to 365')
  return { issuer, clientId, clientSecret: clientSecret || undefined, domains: list, days, trustEmail: env.OIDC_TRUST_EMAIL === 'true' }
}

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)
/** What makes an ID token used: the part that is signed, since one signature can be written in more than one way. */
const tokenHash = (token) => sha256(token.slice(0, token.lastIndexOf('.')))
const part = (s) => JSON.parse(Buffer.from(s, 'base64url').toString('utf8'))

export function sso({ pool, config, HttpError, signIns, fetch: get = fetch, now = Date.now }) {
  let keys = []
  let fetched = 0
  let tried = -Infinity
  let loading = null

  async function json(url) {
    if (typeof url !== 'string' || !url.startsWith('https://')) throw new HttpError(502, 'the identity provider gave an address that is not https')
    const res = await get(url, { redirect: 'error', signal: AbortSignal.timeout(10_000) }).catch(() => null)
    if (!res?.ok) throw new HttpError(502, 'the identity provider did not answer')
    return res.json().catch(() => Promise.reject(new HttpError(502, 'the identity provider did not answer')))
  }

  async function keyFor(kid) {
    const found = () => keys.find((k) => k.kid === kid && k.kty === 'RSA')
    // Providers rotate keys: an unknown one is looked up again, but no more than once a minute.
    if (!found() || now() - fetched > 3_600_000) {
      if (now() - fetched > 60_000) await (loading ??= load().finally(() => (loading = null)))
    }
    return found()
  }

  /** The provider's keys. One request at a time, and after a failure none for a few seconds: anybody can ask to sign in. */
  async function load() {
    if (now() - tried < RETRY_AFTER) throw new HttpError(502, 'the identity provider did not answer: try again in a few seconds')
    tried = now()
    const doc = await json(`${config.issuer.replace(/\/$/, '')}/.well-known/openid-configuration`)
    keys = (await json(doc?.jwks_uri))?.keys ?? []
    fetched = now()
    tried = -Infinity
  }

  /** What the token says about the person, once everything about it has been checked. */
  async function claimsOf(token) {
    const no = (why) => new HttpError(401, `sign-in refused: ${why}`)
    const bits = typeof token === 'string' && token.length < 16_000 ? token.split('.') : []
    // Strictly: a decoder skips characters it does not know, and the same token would then have many spellings.
    if (bits.length !== 3 || !bits.every((b) => /^[A-Za-z0-9_-]+$/.test(b))) throw no('not an ID token')
    let head, claims
    try {
      head = part(bits[0])
      claims = part(bits[1])
    } catch {
      throw no('not an ID token')
    }
    if (!isObject(head) || !isObject(claims)) throw no('not an ID token')
    // Only the one algorithm: never "none", and never a symmetric one checked with a public key.
    if (head.alg !== 'RS256') throw no('unexpected signature type')
    const jwk = await keyFor(head.kid)
    if (!jwk || !verify('RSA-SHA256', Buffer.from(`${bits[0]}.${bits[1]}`), createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(bits[2], 'base64url'))) throw no('bad signature')
    const seconds = Math.floor(now() / 1000)
    const audience = [claims.aud].flat()
    if (claims.iss !== config.issuer) throw no('wrong issuer')
    if (!audience.includes(config.clientId) || (audience.length > 1 && claims.azp !== config.clientId)) throw no('made for another app')
    if (!(claims.exp > seconds) || !(claims.iat <= seconds + 60) || seconds - claims.iat > TOKEN_MAX_AGE) throw no('expired: try again')
    if (typeof claims.sub !== 'string' || !claims.sub) throw no('no subject')
    const email = typeof claims.email === 'string' ? claims.email.toLowerCase() : ''
    if (claims.email_verified !== true && !config.trustEmail) throw no('the provider has not verified this email address')
    if (!config.domains.includes(email.slice(email.lastIndexOf('@') + 1)) || !email.includes('@')) throw no('this email address is not one of the team’s')
    return { ...claims, email }
  }

  return {
    /** What the app needs to open the browser. Nothing here is secret to the provider's desktop-app clients. */
    public: () => ({ issuer: config.issuer, clientId: config.clientId, ...(config.clientSecret ? { clientSecret: config.clientSecret } : {}) }),

    async signIn(idToken) {
      const claims = await claimsOf(idToken)
      // One ID token, one sign-in: a copy of it is worth nothing afterwards.
      const hash = tokenHash(idToken)
      // The whole token too: how a server from before 0.18 kept it.
      const wasUsed = async () => (await pool.query('select id from sessions where id_token_hash = any($1)', [[hash, sha256(idToken)]])).rows.length > 0
      const spent = () => new HttpError(401, 'sign-in refused: already used, try again')
      if (await wasUsed()) throw spent()
      // On one line, as every other name: it is listed to people and to their agents.
      const oneName = (v) => cut(oneLine(v ?? ''), 200)
      const name = oneName(typeof claims.name === 'string' ? claims.name : '') || oneName(claims.email)
      // A person is who the provider says they are (issuer and subject), not their email, which can be handed on.
      const known = await pool.query('select m.id, m.name, m.revoked_at from sso_members s join members m on m.id = s.member_id where s.issuer = $1 and s.subject = $2', [claims.iss, claims.sub])
      let member = known.rows[0]
      if (member?.revoked_at) throw new HttpError(403, 'an admin removed you from this team')
      if (!member) {
        member = { id: randomUUID(), name }
        // Their members row has a token nobody holds; they come in through a sign-in.
        await pool.query('insert into members (id, name, token_hash) values ($1, $2, $3)', [member.id, name, sha256(randomBytes(32).toString('hex'))])
        try {
          await pool.query('insert into sso_members (issuer, subject, member_id, email) values ($1, $2, $3, $4)', [claims.iss, claims.sub, member.id, claims.email])
        } catch {
          // The same person signed in twice at once and the other one got there first: theirs is the member.
          await pool.query('delete from members where id = $1', [member.id])
          throw new HttpError(409, 'sign-in refused: another sign-in was in progress, try again')
        }
      } else if (oneName(member.name) !== member.name) {
        // Kept from before names were cleaned.
        member.name = oneName(member.name) || name
        await pool.query('update members set name = $2 where id = $1', [member.id, member.name])
      }
      let pair
      try {
        pair = await signIns.open({ memberId: member.id, maxMs: config.days * DAY, idTokenHash: hash })
      } catch (e) {
        // The same token sent twice at once: the database lets one of them have it.
        if (await wasUsed()) throw spent()
        throw e
      }
      return { ...pair, name: member.name }
    }
  }
}
