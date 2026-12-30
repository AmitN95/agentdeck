// An opt-in daily digest for Slack: set SLACK_WEBHOOK_URL on the team server. It says what moved in the last day and
// what waits for a person. Ticket ids, repository names, states and counts only: no titles, branches, prompts or code,
// and no per-person totals. A name appears only beside a session that is waiting for that person.

/** The hour (UTC) after which the day's digest goes out, unless SLACK_DIGEST_HOUR says otherwise. */
export const DEFAULT_HOUR = 6
const MAX_NAMED = 10

const WHY = { approval: 'needs approval', question: 'has a question', error: 'stopped on an error', access: 'is missing access', checks: 'is blocked by checks', dependency: 'is waiting for other work' }

/** Slack reads <, > and & as markup (and <!channel> as a ping). */
const safe = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const listed = (items) => `${items.slice(0, MAX_NAMED).map(safe).join(', ')}${items.length > MAX_NAMED ? ` and ${items.length - MAX_NAMED} more` : ''}`

/** The message, or null when nothing happened and nothing waits: an empty digest is noise. */
export function digestText({ teamName, events, waiting, lessons }) {
  const tickets = [...new Set(events.flatMap((e) => e.tickets ?? []))]
  // The last state each pull request reported.
  const prs = new Map(events.filter((e) => e.type === 'pr.updated' && e.pr).map((e) => [`${e.repo}#${e.pr.number}`, e.pr]))
  const states = [...prs.values()].map((p) => p.state)
  const merged = states.filter((s) => s === 'merged').length
  const open = states.filter((s) => s === 'open').length
  if (!tickets.length && !merged && !open && !waiting.length && !lessons) return null

  const lines = [`*${safe(teamName)}: the last 24 hours*`]
  if (tickets.length) lines.push(`• Worked on ${plural(tickets.length, 'ticket')}: ${listed(tickets)}`)
  if (merged || open) lines.push(`• Pull requests: ${[merged && `${merged} merged`, open && `${open} open`].filter(Boolean).join(', ')}`)
  const onTickets = waiting.filter((w) => w.tickets.length)
  if (waiting.length) {
    lines.push(`• Waiting for a person now: ${plural(waiting.length, 'session')}`)
    for (const w of onTickets.slice(0, MAX_NAMED)) lines.push(`    ◦ ${listed(w.tickets)} (${safe(w.user)}) ${WHY[w.reason] ?? 'is waiting'}`)
  }
  if (lessons) lines.push(`• ${plural(lessons, 'suggested lesson')} to review in AgentDeck`)
  return lines.join('\n')
}

async function gather(pool, now) {
  const since = new Date(now.getTime() - 24 * 3_600_000)
  const live = new Date(now.getTime() - 120_000)
  const [events, waiting, lessons] = await Promise.all([
    pool.query('select type, repo, tickets, pr from work_events where at > $1 order by seq desc limit 5000', [since]),
    pool.query("select user_name, tickets, reason from presence where status = 'waiting' and updated_at > $1 order by user_name limit 200", [live]),
    pool.query("select count(*)::int as n from learnings where status = 'suggested'")
  ])
  return {
    // The newest, when there are more than that; read oldest first, so that the last state counts.
    events: events.rows.reverse(),
    waiting: waiting.rows.map((r) => ({ user: r.user_name, tickets: r.tickets, reason: r.reason })),
    lessons: lessons.rows[0].n
  }
}

/**
 * Sends today's digest if it is time and nobody has: safe to call often, and from several copies of the server. The day
 * is taken before sending, so two copies never both post, and given back if Slack refuses.
 */
export async function sendDigest({ pool, url, teamName = 'AgentDeck team', hour = DEFAULT_HOUR, now = new Date(), send = fetch }) {
  if (now.getUTCHours() < hour) return false
  const today = now.toISOString().slice(0, 10)
  const { rows } = await pool.query(
    `insert into team_settings (key, value) values ('slack_digest_day', $1)
     on conflict (key) do update set value = excluded.value where team_settings.value < excluded.value returning key`,
    [today]
  )
  if (!rows.length) return false
  try {
    const text = digestText({ teamName, ...(await gather(pool, now)) })
    if (!text) return false
    const r = await send(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }), redirect: 'error', signal: AbortSignal.timeout(10_000) })
    await r.body?.cancel()
    if (!r.ok) throw new Error(`Slack answered ${r.status}`)
    return true
  } catch (e) {
    await pool.query("delete from team_settings where key = 'slack_digest_day' and value = $1", [today])
    throw e
  }
}

/** The settings from the environment: null when the digest is off. A wrong value stops the server with a plain reason. */
export function slackSettings(env) {
  const url = env.SLACK_WEBHOOK_URL?.trim()
  if (!url) return null
  if (!url.startsWith('https://')) throw new Error('SLACK_WEBHOOK_URL must start with https://')
  const hour = env.SLACK_DIGEST_HOUR?.trim() ? Number(env.SLACK_DIGEST_HOUR) : DEFAULT_HOUR
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) throw new Error('SLACK_DIGEST_HOUR must be a whole hour from 0 to 23 (UTC)')
  return { url, hour }
}
