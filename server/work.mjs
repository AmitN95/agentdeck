// Who is on which ticket, and what happened: claims (one person per ticket), and an append-only list of work events that
// other tools can read (GET /v1/events) or be sent (a webhook). Nothing here is free text: ids, names, states and times.
import { createHmac } from 'node:crypto'

/** The fewest days of activity history that can be kept: the board shows 30, and a lesson can be marked for as long. */
export const MIN_HISTORY_DAYS = 30

/** HISTORY_DAYS or teamServer's `historyDays`: null keeps everything. A wrong value stops the server with a plain reason. */
export function historyDaysOf(value) {
  if (value === undefined || value === null || String(value).trim() === '') return null
  const days = Number(value)
  if (!Number.isInteger(days) || days < MIN_HISTORY_DAYS) throw new Error(`HISTORY_DAYS (historyDays) must be a whole number of days, ${MIN_HISTORY_DAYS} or more; leave it empty to keep everything`)
  return days
}

/**
 * Deletes activity history older than this many days, and nothing else: the events, the board's work reports, and which
 * lessons a session was given. Lessons, the decision history, plans, skills, tools, context and members are never touched.
 */
export async function forgetOlder(pool, days) {
  const before = new Date(Date.now() - days * 86_400_000).toISOString()
  // The newest event stays however old: a reader of /v1/events takes numbers that start over for another database.
  await pool.query('delete from work_events where at < $1::timestamptz and seq < (select max(seq) from work_events)', [before])
  await pool.query('delete from session_work where updated_at < $1::timestamptz', [before])
  await pool.query('delete from session_members where at < $1::timestamptz and not exists (select 1 from work_events e where e.session = session_members.session)', [before])
  // A lesson called wrong stays flagged until a person has answered for it.
  await pool.query("delete from lesson_given where given_at < $1::timestamptz and (mark is null or mark <> 'wrong' or kept)", [before])
}

/** Live sessions, and ticket claims, one member can have at once. */
export const MAX_LISTED = 200

/** Why a session waits, when its agent can say. A fixed set, so it can never carry text. */
export const REASONS = ['approval', 'question', 'error', 'access', 'checks', 'dependency']
/** The reason to keep: one of the set, and only while waiting. Anything else is dropped, not refused. */
export const reasonOf = (status, reason) => (status === 'waiting' && REASONS.includes(reason) ? reason : null)

/** A model name as the agent reports it (claude-opus-5-6, gpt-5-codex, qwen3-coder:30b). Anything else is dropped. */
export const modelOf = (m) => (typeof m === 'string' && /^\w[\w.:/@-]{0,99}$/.test(m) ? m : null)

/** What a session is listed under. A host that lists only ticket work shows the ticket: a title and a branch name can hold a prompt. */
export const listedAs = (ticketsOnly, { title, branch, tickets }) => (ticketsOnly ? { title: tickets.join(', '), branch: '' } : { title, branch })

/** A Linear ticket (ENG-12) or a GitHub issue (owner/name#12). */
export const TICKET = /^([A-Za-z][A-Za-z0-9_]{0,30}-\d{1,9}|[\w.-]{1,100}\/[\w.-]{1,100}#\d{1,9})$/

/**
 * The repositories a GitHub ticket (owner/name#12) may be in: github.com, or the session's own host where that is a GitHub
 * Enterprise. Null for a Linear ticket, which names none.
 */
export function ticketRepos(ticket, repo) {
  const at = ticket.indexOf('#')
  if (at < 0) return null
  const name = ticket.slice(0, at).toLowerCase()
  const host = repo.split('/')[0].toLowerCase()
  return [...new Set([`github.com/${name}`, ...(host.includes('.') ? [`${host}/${name}`] : [])])]
}

/** A claim nobody's session has refreshed for this long is anyone's. */
export const CLAIM_HOURS = 24
const LIVE = `renewed_at > now() - interval '${CLAIM_HOURS} hours'`

/** The version of the event's shape. Fields are only ever added within a version. */
export const EVENTS_VERSION = 1

export const eventRow = (r) => ({
  seq: Number(r.seq),
  at: r.at.toISOString(),
  type: r.type,
  repo: r.repo,
  user: r.user_name,
  session: r.session,
  agent: r.agent,
  ...(r.status ? { status: r.status } : {}),
  ...(r.reason ? { reason: r.reason } : {}),
  ...(r.model ? { model: r.model } : {}),
  ...(r.tickets.length ? { tickets: r.tickets } : {}),
  ...(r.pr ? { pr: r.pr } : {}),
  ...(r.lessons ? { lessons: r.lessons } : {}),
  ...(r.mark ? { mark: r.mark } : {})
})

export function work({ pool, webhookUrl, webhookSecret, background = () => {}, send = fetch }) {
  /** Best effort: a consumer that was down catches up with GET /v1/events. */
  const deliver = (event) => {
    if (!webhookUrl) return
    const body = JSON.stringify({ version: EVENTS_VERSION, events: [event] })
    const signature = webhookSecret ? { 'x-agentdeck-signature': `sha256=${createHmac('sha256', webhookSecret).update(body).digest('hex')}` } : {}
    const sent = Promise.resolve(send(webhookUrl, { method: 'POST', headers: { 'content-type': 'application/json', ...signature }, body, signal: AbortSignal.timeout(5000) })).then((r) => r?.body?.cancel()).catch((e) =>
      console.error('webhook:', e.message)
    )
    background(sent)
  }

  async function record(type, { member, repo, user, session, agent, status = null, reason = null, model = null, tickets = [], pr = null, lessons = null, mark = null }) {
    // Events say a name, which two people can share and an app can send as it likes. Whose session it was is kept beside
    // them, for erasing one person's.
    if (member && session) await pool.query('insert into session_members (session, member) values ($1, $2) on conflict do nothing', [session, member])
    const { rows } = await pool.query(
      'insert into work_events (type, repo, user_name, session, agent, status, tickets, pr, lessons, mark, reason, model) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) returning *',
      [type, repo, user, session, agent, status, tickets, pr && JSON.stringify(pr), lessons, mark, reason, model]
    )
    deliver(eventRow(rows[0]))
  }

  /** The first to claim a ticket holds it: someone else's live claim is left as it is. */
  async function claim(ticket, s) {
    // A limit on what one member can hold, so nobody can take every ticket number there is.
    const held = await pool.query(`select count(*)::int as n from ticket_claims where member = $1 and ticket <> $2 and ${LIVE}`, [s.member, ticket])
    if (held.rows[0].n >= MAX_LISTED) return
    const { rows } = await pool.query(
      `insert into ticket_claims (ticket, repo, member, user_name, session, agent) values ($1, $2, $3, $4, $5, $6)
       on conflict (ticket) do update set repo = $2, member = $3, user_name = $4, session = $5, agent = $6, renewed_at = now(),
         claimed_at = case when ticket_claims.member = $3 then least(ticket_claims.claimed_at, now() - interval '1 millisecond') else now() end
       where ticket_claims.member = $3 or not ticket_claims.${LIVE}
       returning claimed_at = now() as fresh`,
      [ticket, s.repo, s.member, s.user, s.session, s.agent]
    )
    if (rows[0]?.fresh) await record('ticket.claimed', { ...s, tickets: [ticket] })
  }

  return {
    record,

    /**
     * A session was seen (new, or with `before` as the row it replaces): records what changed and claims its tickets, those
     * `mayClaim` allows.
     */
    async seen(s, before, mayClaim = async () => true) {
      if (!before) await record('session.started', s)
      else if (before.status !== s.status || (before.reason ?? null) !== (s.reason ?? null) || (before.model ?? null) !== (s.model ?? null) || String(before.tickets) !== String(s.tickets)) await record('session.status', s)
      for (const t of s.tickets) if (await mayClaim(t, s.repo)) await claim(t, s)
    },

    /** Presence rows that were just removed. */
    async ended(rows) {
      for (const r of rows) await record('session.ended', { member: r.owner, repo: r.repo, user: r.user_name, session: r.id, agent: r.agent, model: r.model, tickets: r.tickets })
    },

    /** Gives up claims by ticket or by session: your own, or anyone's for an admin. */
    async release({ ticket, session }, member, isAdmin) {
      const { rows } = await pool.query(
        `delete from ticket_claims where (ticket = $1 or session = $2) and (member = $3 or $4) returning *`,
        [ticket ?? null, session ?? null, member, isAdmin]
      )
      for (const r of rows) await record('ticket.released', { member: r.member, repo: r.repo, user: r.user_name, session: r.session, agent: r.agent, tickets: [r.ticket] })
      return rows.length
    },

    /** Gives up everything one person holds, when they leave the team. */
    async releaseAll(member) {
      const { rows } = await pool.query('delete from ticket_claims where member = $1 returning *', [member])
      for (const r of rows) await record('ticket.released', { member, repo: r.repo, user: r.user_name, session: r.session, agent: r.agent, tickets: [r.ticket] })
    },

    /** How many live sessions one member has listed. */
    async listed(member) {
      const { rows } = await pool.query(`select count(*)::int as n from presence where owner = $1 and updated_at > now() - interval '2 minutes'`, [member])
      return rows[0].n
    },

    async claims(member) {
      const { rows } = await pool.query(`select * from ticket_claims where ${LIVE} order by claimed_at limit 5000`)
      return rows.map((r) => ({
        ticket: r.ticket,
        repo: r.repo,
        user: r.user_name,
        session: r.session,
        mine: r.member === member,
        claimedAt: r.claimed_at.toISOString(),
        renewedAt: r.renewed_at.toISOString()
      }))
    },

    /** The newest event's number: lower than a reader's own place means this is another, or restored, database. */
    async latest() {
      const { rows } = await pool.query('select coalesce(max(seq), 0) as seq from work_events')
      return Number(rows[0].seq)
    },

    /** Events after a number, oldest first; `ticket` narrows them to one ticket's history. */
    async events({ after = 0, limit = 500, ticket }) {
      const { rows } = await pool.query(
        `select * from work_events where seq > $1 and ($2::text is null or $2 = any(tickets)) order by seq limit $3`,
        [after, ticket ?? null, limit]
      )
      return rows.map(eventRow)
    }
  }
}
