// Signing in to the web page with a passkey (WebAuthn), for a team that decides its own members. The server keeps only
// public keys. A passkey opens the web page (and the page that connects an assistant) and nothing else; only a browser
// signed in to the web page can add one. An admin who can make invite codes can still sign in as a member, as before.
//
// The first one still needs an invite code. Registration asks for no attestation: whoever is signed in chooses the key.
import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto'
import { cut, oneLine } from './input.mjs'

const CHALLENGE_MINUTES = 5
/** Challenges anybody can ask for, waiting at once: the soonest to expire make room. */
const MAX_WAITING = 2000
export const PASSKEYS_PER_PERSON = 10
const UP = 0x01
const UV = 0x04
const AT = 0x40
const sha256 = (s) => createHash('sha256').update(s).digest()
const hex = (s) => sha256(s).toString('hex')

/**
 * elsewhere: a further team of a server with several (teams.mjs). The server's owner keeps their passkeys on the first
 * team only, so removing one there leaves no other way in behind. ownerRemoved: ends what the owner holds in the others.
 */
export function passkeys({ pool, HttpError, adminHashes, elsewhere = false, ownerRemoved }) {
  const refuse = (status, message) => {
    throw new HttpError(status, message)
  }
  const no = () => refuse(401, 'that passkey did not work: sign in with an invite code and add it again')
  const bytes = (v, max = 4096) => (typeof v === 'string' && v.length <= max && /^[A-Za-z0-9_-]+$/.test(v) ? Buffer.from(v, 'base64url') : no())
  const me = (who) => who.id ?? 'admin'

  async function challenge(member) {
    const value = randomBytes(32).toString('base64url')
    await pool.query('delete from passkey_challenges where expires_at < now()')
    const { rows } = await pool.query('select count(*)::int as n from passkey_challenges where member is null')
    // Only the sign-in ones are anybody's to make, so only they are pushed out.
    if (!member && rows[0].n >= MAX_WAITING) await pool.query('delete from passkey_challenges where hash in (select hash from passkey_challenges where member is null order by expires_at limit $1)', [rows[0].n - MAX_WAITING + 1])
    if (member) await pool.query('delete from passkey_challenges where member = $1', [member])
    await pool.query(`insert into passkey_challenges (hash, member, expires_at) values ($1, $2, now() + interval '${CHALLENGE_MINUTES} minutes')`, [hex(value), member])
    return value
  }

  /** What the browser signed about the request: the step, a challenge of ours used once, and the page it was on. */
  async function clientData(raw, type, member, origin) {
    let data
    try {
      data = JSON.parse(raw.toString('utf8'))
    } catch {
      no()
    }
    if (data?.type !== type || data.origin !== origin || data.crossOrigin === true || typeof data.challenge !== 'string') no()
    const { rows } = await pool.query(`delete from passkey_challenges where hash = $1 and expires_at > now() returning member`, [hex(data.challenge)])
    if (!rows.length || rows[0].member !== member) no()
  }

  /** The authenticator's own part: for this site, with a person there who was verified. */
  function authData(raw, rpId) {
    if (raw.length < 37 || !raw.subarray(0, 32).equals(sha256(rpId))) no()
    const flags = raw[32]
    if (!(flags & UP) || !(flags & UV)) no()
    return { flags, count: raw.readUInt32BE(33) }
  }

  /** Who may have one: not someone whose way in is a sign-on that can be taken from them elsewhere. */
  async function allowed(member) {
    if (member === 'admin') return !elsewhere
    return !(await pool.query('select 1 as x from sso_members where member_id = $1', [member])).rows.length
  }

  async function options(who, base) {
    if (elsewhere && !who.id) refuse(409, 'the server’s owner adds passkeys on the first team’s page, and switches teams from there')
    if (!(await allowed(me(who)))) refuse(409, 'you sign in with single sign-on, which takes the place of passkeys')
    const { rows } = await pool.query('select id from passkeys where member = $1', [me(who)])
    if (rows.length >= PASSKEYS_PER_PERSON) refuse(429, `you have ${PASSKEYS_PER_PERSON} passkeys: remove one first`)
    return { challenge: await challenge(me(who)), rpId: new URL(base).hostname, userId: randomBytes(16).toString('base64url'), exclude: rows.map((r) => r.id) }
  }

  async function add(who, sent, base) {
    const site = new URL(base)
    const data = bytes(sent?.authenticatorData, 8192)
    const { flags, count } = authData(data, site.hostname)
    await clientData(bytes(sent.clientDataJSON), 'webauthn.create', me(who), site.origin)
    // The key's id is inside what the authenticator made; it must be the one sent beside it.
    const id = bytes(sent.id, 1400)
    if (!(flags & AT) || data.length < 55 || !data.subarray(55, 55 + data.readUInt16BE(53)).equals(id)) no()
    let key
    try {
      key = createPublicKey({ key: bytes(sent.publicKey, 1000), format: 'der', type: 'spki' })
    } catch {
      no()
    }
    const known = key.asymmetricKeyType === 'rsa' ? key.asymmetricKeyDetails.modulusLength >= 2048 : key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails.namedCurve === 'prime256v1'
    if (!known || !(await allowed(me(who)))) no()
    const { rows } = await pool.query('select count(*)::int as n from passkeys where member = $1', [me(who)])
    if (rows[0].n >= PASSKEYS_PER_PERSON) refuse(429, `you have ${PASSKEYS_PER_PERSON} passkeys: remove one first`)
    const name = cut(oneLine(typeof sent.name === 'string' ? sent.name : ''), 60) || 'Passkey'
    const added = await pool.query(
      'insert into passkeys (id, member, admin_hash, name, public_key, rp_id, origin, sign_count) values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict do nothing',
      [sent.id, me(who), who.id ? null : who.adminHash, name, sent.publicKey, site.hostname, site.origin, count]
    )
    if (!added.rowCount) refuse(409, 'this passkey is already registered')
    return { ok: true }
  }

  /** Whose passkey this assertion is, or a 401: what signIns.use answers for a code. */
  async function use(sent) {
    const id = typeof sent?.id === 'string' && sent.id.length <= 1400 ? sent.id : no()
    const { rows } = await pool.query('select * from passkeys where id = $1', [id])
    const k = rows[0] ?? no()
    const data = bytes(sent.authenticatorData, 8192)
    const client = bytes(sent.clientDataJSON)
    const { count } = authData(data, k.rp_id)
    await clientData(client, 'webauthn.get', null, k.origin)
    const key = createPublicKey({ key: Buffer.from(k.public_key, 'base64url'), format: 'der', type: 'spki' })
    if (!verify('sha256', Buffer.concat([data, sha256(client)]), key, bytes(sent.signature, 1400))) no()
    // A counter that goes back means there are two of the key. Synced passkeys count nothing and stay at zero.
    const before = Number(k.sign_count)
    if ((count || before) && count <= before) no()
    await pool.query('update passkeys set sign_count = $2 where id = $1', [id, count])
    if (k.member === 'admin') return !elsewhere && adminHashes().includes(k.admin_hash) ? { adminHash: k.admin_hash } : no()
    const found = await pool.query('select name, role from members where id = $1 and revoked_at is null', [k.member])
    if (!found.rows.length || !(await allowed(k.member))) no()
    return { memberId: k.member, ...found.rows[0] }
  }

  async function list(who) {
    const { rows } = await pool.query('select id, name, rp_id, created_at from passkeys where member = $1 order by created_at', [me(who)])
    return rows.map((r) => ({ id: r.id, name: r.name, site: r.rp_id, createdAt: r.created_at.toISOString() }))
  }

  async function remove(who, id) {
    const mine = [String(id), me(who)]
    if (!(await pool.query('select 1 as x from passkeys where id = $1 and member = $2', mine)).rows.length) return { ok: true }
    // The key goes last, once everything it opened has ended, so that trying again after an error does all of it again.
    // Until then the owner's opens nothing: it names no server token.
    await pool.batch([
      ...(who.id ? [] : [['update passkeys set admin_hash = null where id = $1 and member = $2', mine]]),
      // A removed passkey often means a lost device: its notifier stops too.
      ['delete from help_notify where member = $1', [me(who)]],
      ['delete from help_approvers where member = $1', [me(who)]],
      who.id ? ['delete from oauth_codes where member_id = $1', [who.id]] : ['delete from oauth_codes where admin_hash is not null', []],
      // Every other browser and assistant sign-in of this person. Holders of any of the server's tokens share one set of
      // passkeys, so for them every token's sign-ins.
      [
        `update sessions set ends_at = $2, expires_at = $2, access_expires_at = $2 where ${who.id ? 'member_id = $1' : 'admin_hash is not null and $1 is not null'} and id <> $3 and id in (select session_id from session_scopes where session_id is not null)`,
        [who.id ?? who.adminHash, new Date().toISOString(), who.session]
      ],
      ...(who.id ? [['delete from passkeys where id = $1 and member = $2', mine]] : [])
    ])
    if (who.id) return { ok: true }
    await ownerRemoved?.()
    await pool.query('delete from passkeys where id = $1 and member = $2', mine)
    return { ok: true }
  }

  /** Everything the server's owner holds in this team that a passkey could have led to. */
  async function endOwner() {
    await pool.query(`delete from passkeys where member = 'admin'`)
    await pool.query(`delete from help_notify where member = 'admin'`)
    await pool.query(`delete from help_approvers where member = 'admin'`)
    await pool.query('delete from oauth_codes where admin_hash is not null')
    await pool.query(`update sessions set ends_at = $1, expires_at = $1, access_expires_at = $1 where admin_hash is not null and id in (select session_id from session_scopes where session_id is not null)`, [new Date().toISOString()])
  }

  return { challenge, options, add, use, list, remove, endOwner }
}

/** The signed-in routes: only the web page's own sign-in, so nothing with a token on disk can add itself a way in. */
export function passkeyRoutes({ keys, body, HttpError, hostMembers }) {
  if (hostMembers) return {}
  const page = (fn) => (req, _url, who) => {
    if (who.only !== 'web') throw new HttpError(403, 'do this on the team’s web page')
    return fn(req, who)
  }
  return {
    'GET /v1/web/passkeys': page((_req, who) => keys.list(who)),
    'POST /v1/web/passkeys/options': page((req, who) => keys.options(who, req.base)),
    'POST /v1/web/passkeys': page(async (req, who) => keys.add(who, await body(req), req.base)),
    'POST /v1/web/passkeys/remove': page(async (req, who) => keys.remove(who, (await body(req)).id))
  }
}
