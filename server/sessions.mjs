// How a person stays signed in. An invite code works once and runs out in an hour. What it (or single sign-on) buys is a
// pair: an access token that lasts an hour, and a refresh token that is replaced every time it is used. An old refresh
// token turning up again means somebody copied it, so that sign-in ends. Only hashes are stored.
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'

export const ACCESS_PREFIX = 'at_'
export const REFRESH_PREFIX = 'rt_'
export const INVITE_PREFIX = 'inv_'
export const ACCESS_SECONDS = 3600
/** A refresh whose answer was lost may be sent again within this long. */
const GRACE = 30_000
const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const sha256 = (s) => createHash('sha256').update(s).digest('hex')
const secret = (prefix) => `${prefix}${randomBytes(32).toString('base64url')}`
const same = (a, b) => !!a && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

/** Lifetimes from the environment. */
export function lifetimes(env = {}) {
  const read = (name, fallback, max) => {
    const n = Number(env[name] || fallback)
    if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${name} must be a whole number, 1 to ${max}`)
    return n
  }
  return {
    inviteMinutes: read('INVITE_MINUTES', 60, 1440),
    idleDays: read('SESSION_IDLE_DAYS', 30, 365),
    maxDays: read('SESSION_MAX_DAYS', 180, 730),
    agentDays: read('AGENT_TOKEN_DAYS', 30, 365),
    feedDays: read('FEED_TOKEN_DAYS', 90, 365)
  }
}

/** ssoDays: how long somebody who comes in by single sign-on stays signed in, whatever let them in this time. */
export function sessionStore({ pool, HttpError, life, adminHashes = () => [], ssoDays, now = Date.now }) {
  const at = (ms) => new Date(ms).toISOString()
  const refused = () => new HttpError(401, 'this sign-in has ended: ask for a new invite code, or sign in again')

  const pair = (id) => {
    const token = secret(ACCESS_PREFIX)
    const refreshToken = `${REFRESH_PREFIX}${id}.${randomBytes(32).toString('base64url')}`
    return { token, refreshToken, expiresIn: ACCESS_SECONDS }
  }

  /** A new sign-in, for a member or (adminHash) for the holder of the server's own token. */
  /** scope: '' is a whole sign-in (the app's); 'mcp-agent' and 'mcp-admin' reach only /mcp; 'web' is the web console. */
  async function open({ memberId = null, adminHash = null, maxMs = life.maxDays * DAY, idTokenHash = null, scope = '', name = null }) {
    const id = randomUUID()
    const out = pair(id)
    const t = now()
    // Ended ones are kept a day, so a single sign-on ID token cannot be replayed once its sign-in is gone.
    await pool.query('delete from sessions where ends_at < $1', [at(t - DAY)])
    const bySignOn = ssoDays && memberId && (await pool.query('select 1 as x from sso_members where member_id = $1', [memberId])).rows.length
    const ends = t + (bySignOn ? Math.min(maxMs, ssoDays * DAY) : maxMs)
    await pool.query(
      'insert into sessions (id, member_id, admin_hash, access_hash, access_expires_at, refresh_hash, expires_at, ends_at, id_token_hash) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
      [id, memberId, adminHash, sha256(out.token), at(t + ACCESS_SECONDS * 1000), sha256(out.refreshToken), at(Math.min(ends, t + life.idleDays * DAY)), at(ends), idTokenHash]
    )
    if (scope) await pool.query('insert into session_scopes (session_id, scope, name) values ($1, $2, $3)', [id, scope, name])
    return out
  }

  /** Whose access token this is, or null. */
  async function check(token) {
    const { rows } = await pool.query('select s.id, s.member_id, s.admin_hash, s.access_expires_at, s.expires_at, s.ends_at, c.scope, c.name from sessions s left join session_scopes c on c.session_id = s.id where s.access_hash = $1', [sha256(token)])
    const s = rows[0]
    return s && [s.access_expires_at, s.expires_at, s.ends_at].every((d) => d.getTime() > now()) ? s : null
  }

  async function end(id) {
    await pool.query('update sessions set ends_at = $2, expires_at = $2, access_expires_at = $2 where id = $1', [id, at(now())])
  }

  async function refresh(token) {
    const id = typeof token === 'string' && token.length < 200 && token.startsWith(REFRESH_PREFIX) ? token.slice(REFRESH_PREFIX.length).split('.')[0] : ''
    if (!/^[0-9a-f-]{36}$/.test(id)) throw refused()
    const { rows } = await pool.query('select s.*, m.revoked_at from sessions s left join members m on m.id = s.member_id where s.id = $1', [id])
    const s = rows[0]
    const t = now()
    if (!s || s.revoked_at || s.expires_at.getTime() <= t || s.ends_at.getTime() <= t) throw refused()
    const given = sha256(token)
    const current = same(s.refresh_hash, given)
    if (!current && !(same(s.previous_hash, given) && t - s.rotated_at.getTime() < GRACE)) {
      await end(id)
      throw refused()
    }
    const out = pair(id)
    const done = await pool.query(
      'update sessions set access_hash = $3, access_expires_at = $4, refresh_hash = $5, previous_hash = $6, rotated_at = $7, expires_at = $8 where id = $1 and refresh_hash = $2 returning id',
      [id, s.refresh_hash, sha256(out.token), at(t + ACCESS_SECONDS * 1000), sha256(out.refreshToken), given, at(current ? t : s.rotated_at.getTime()), at(Math.min(s.ends_at.getTime(), t + life.idleDays * DAY))]
    )
    // Somebody else rotated it in between: ask again with what they were given.
    if (!done.rows.length) throw new HttpError(409, 'another refresh was in progress, try again')
    return { ...out, adminHash: s.admin_hash }
  }

  /** A one-time code for a member. A new one replaces any they had. firstJoin: they have never signed in. */
  async function invite(memberId, firstJoin) {
    const token = secret(INVITE_PREFIX)
    const expiresAt = at(now() + life.inviteMinutes * MINUTE)
    await pool.query('delete from invites where member_id = $1', [memberId])
    await pool.query('insert into invites (token_hash, member_id, expires_at, first_join) values ($1, $2, $3, $4)', [sha256(token), memberId, expiresAt, firstJoin])
    return { token, expiresAt }
  }

  /**
   * Whose invite code this is; it works once. One that ran out stays: it is what says that this person never joined, and so
   * that any admin may make them another.
   */
  async function spend(token) {
    const { rows } = await pool.query('delete from invites where token_hash = $1 and expires_at > $2 returning member_id', [sha256(token), at(now())])
    return rows[0]
  }

  /** Spends a one-time code, or recognizes the server's own token: whose it is. Ends nothing of theirs. */
  async function use(given) {
    const no = new HttpError(401, 'this invite code was already used or has expired: ask for a new one')
    let token = typeof given === 'string' && given.length < 2000 ? given.trim() : ''
    if (token.startsWith('adk1_')) {
      try {
        token = String(JSON.parse(Buffer.from(token.slice(5), 'base64url').toString('utf8')).t ?? '')
      } catch {
        throw no
      }
    }
    if (!token) throw no
    if (adminHashes().includes(sha256(token))) return { adminHash: sha256(token) }
    if (!token.startsWith(INVITE_PREFIX)) throw no
    const found = await spend(token)
    if (!found) throw no
    const member = await pool.query('select name, role from members where id = $1 and revoked_at is null', [found.member_id])
    if (!member.rows.length) throw no
    // A new code is also how somebody starts again after a key or a browser that was not theirs: browser sign-ins end,
    // and if there were passkeys they go, with what assistants they may have connected. The app stays signed in.
    const keys = await pool.query('delete from passkeys where member = $1', [String(found.member_id)])
    await pool.query('delete from help_notify where member = $1', [String(found.member_id)])
    await pool.query('delete from help_approvers where member = $1', [String(found.member_id)])
    await pool.query('delete from oauth_codes where member_id = $1', [found.member_id])
    await endScoped(found.member_id, keys.rowCount ? '' : ` and scope = 'web'`)
    return { memberId: found.member_id, ...member.rows[0] }
  }

  /** Ends a member's browser and assistant sign-ins (those with a scope), never the app's. */
  async function endScoped(memberId, only) {
    await pool.query(`update sessions set ends_at = $2, expires_at = $2, access_expires_at = $2 where member_id = $1 and id in (select session_id from session_scopes where session_id is not null${only})`, [memberId, at(now())])
  }

  /** Turns an invite into a sign-in. It works once; that person's earlier sign-ins, agent tokens and board views end. */
  async function redeem(token) {
    const no = new HttpError(401, 'this invite code was already used or has expired: ask for a new one')
    if (typeof token !== 'string' || token.length > 200 || !token.startsWith(INVITE_PREFIX)) throw no
    const found = await spend(token)
    if (!found) throw no
    const member = await pool.query('select name from members where id = $1 and revoked_at is null', [found.member_id])
    if (!member.rows.length) throw no
    // Ended rather than deleted: a single sign-on ID token stays used.
    await pool.query('update sessions set ends_at = $2, expires_at = $2, access_expires_at = $2 where member_id = $1', [found.member_id, at(now())])
    await pool.query('delete from agent_tokens where member_id = $1', [found.member_id])
    await pool.query('delete from board_keys where member_id = $1', [found.member_id])
    // An assistant’s code of the last minute would become a sign-in after all this.
    await pool.query('delete from oauth_codes where member_id = $1', [found.member_id])
    // A new code is how somebody who lost a device starts again, so what the device held goes too.
    await pool.query('delete from passkeys where member = $1', [String(found.member_id)])
    await pool.query('delete from help_notify where member = $1', [String(found.member_id)])
    await pool.query('delete from help_approvers where member = $1', [String(found.member_id)])
    await retire(found.member_id)
    return { ...(await open({ memberId: found.member_id })), name: member.rows[0].name }
  }

  /** Gives a member's row a token nobody holds: they come in through a sign-in from now on. */
  async function retire(memberId) {
    await pool.query('update members set token_hash = $2 where id = $1', [memberId, sha256(secret(''))])
  }

  return { open, check, end, refresh, invite, use, redeem, retire }
}
