// Asking the team for help: one person's agent asks, a teammate's agent does that part and reports back. A person stands
// between every step that shares text or starts work:
//
//   the asker approves the request  ->  teammates who opted in see it and may offer  ->  the asker's agent chooses
//   ->  the helper approves the request's exact text  ->  their agent works and drafts a report
//   ->  the helper approves the report's exact text  ->  the asker's agent reads it
//
// Agents do their part over MCP (mcp.mjs). A person approves on the team's web page (the routes below refuse every other
// sign-in) or in a prompt their assistant's app shows them (browser sign-ins only), never by calling a tool. The server runs nothing and
// wakes nobody: a request waits until somebody's agent or somebody's browser asks.
import { HELP_JUDGE } from './help-text.mjs'
export { HELP_JUDGE }
import { findSecret } from './secrets.mjs'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { oneLine, stored, visible } from './input.mjs'
import { normalizeRepo } from './mcp.mjs'

export const HELP_HOURS = 72
export const HELP_IS_OFF = 'asking the team for help is turned off on this server'
export const HELP_TOOLS_NOTE = `${HELP_JUDGE} Check help_inbox when you start. In start_session and update_session, pass can_help with short names of what your connected tools let you do. Helping and asking are asynchronous: carry on with your own task, and do approved help in a subagent or a separate session.`
export const CONFIDENCE = ['low', 'medium', 'high']
export const MAX_NEED = 4000
export const MAX_REPORT = 8000
export const OPEN_PER_PERSON = 10
export const ASKS_PER_DAY = 30
export const HELPERS_PER_REQUEST = 5
/** How often one helper's agent may replace its report before a person has to choose again. */
const DRAFTS = 10
/** How long a prompt in the assistant may be answered, and the longest text one shows: a longer one is read on the web page. */
const PROMPT_MINUTES = 10
const MAX_PROMPT_TEXT = 3500
const TAG = /^[a-z0-9][a-z0-9.+-]{0,39}$/
/** A repository's name is shown to teammates and their agents outside the quoted text, so it is only ever a name. */
export const REPO = /^[a-z0-9.-]+(:\d{1,5})?(\/[a-z0-9._~%+-]+)+$/i
const MAX_REPO = 200
/** Skills one person's agents may have reported, and how long a notifier's token lasts. */
const MAX_REPORTED = 20
const NOTIFY_DAYS = 180
export const NOTIFY_PREFIX = 'ntf_'

/** Text people and agents wrote: several lines, without control characters or the invisible marks that reorder text. */
const HIDDEN = /(?![\n\t])[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\p{Variation_Selector}\u2028\u2029\u2800]/gu

export const hasSecret = (s) => findSecret(s) !== null

export const textHash = (s) => createHash('sha256').update(s).digest('hex')

/** Why something was refused, with the status a REST route answers. */
export class HelpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}
const refuse = (status, message) => {
  throw new HelpError(status, message)
}

function prose(v, name, max) {
  if (typeof v !== 'string' || v.length > max) refuse(400, `"${name}" must be a text of up to ${max} characters`)
  const out = v.replace(/\r\n?/g, '\n').replace(HIDDEN, '').trim()
  if (!out) refuse(400, `"${name}" is empty`)
  if (hasSecret(out)) refuse(400, `"${name}" looks like it holds a key or a token. Take it out: it would be shown to teammates`)
  return out
}

export function cleanTags(v, max = 20) {
  if (!Array.isArray(v) || v.length > max) refuse(400, `give up to ${max} capabilities`)
  const out = [...new Set(v.map((t) => (typeof t === 'string' ? t.trim().toLowerCase().replace(/\s+/g, '-') : '')))]
  if (out.some((t) => !TAG.test(t))) refuse(400, 'a capability is a short name such as figma or aws: letters, digits, ".", "+" and "-"')
  return out
}

const live = 'expires_at > now()'

/**
 * pool: the storage. maySee(repo, who) and acceptRepo(repo, who): which repositories a person has here. creator: whether
 * the team has a creator who signs in with the server's own token, and so is no member.
 */
export function helpDesk({ pool, maySee, acceptRepo, teamName, creator: hasCreator = true, enabled = async () => true }) {
  const me = (who) => who.id ?? 'admin'

  /** Everybody in the team now. Somebody removed is nobody: what they asked or offered stops counting at once. */
  async function people() {
    const { rows } = await pool.query('select id, name, role from members where revoked_at is null order by name limit 500')
    const all = [...(hasCreator ? [{ id: 'admin', name: `${teamName} admin`, role: 'admin' }] : []), ...rows]
    return new Map(all.map((p) => [String(p.id), p]))
  }

  /** Everybody's choices and reported skills at once, for a list that looks at each teammate: two queries, however many there are. */
  async function readBook() {
    const [settings, skills] = await Promise.all([
      pool.query('select member, tags, askers, reads, prompts from help_settings'),
      pool.query('select member, tag, state, (live_until > now()) as live from help_reported order by tag')
    ])
    const reported = new Map()
    for (const r of skills.rows) reported.set(r.member, [...(reported.get(r.member) ?? []), r])
    return { settings: new Map(settings.rows.map((s) => [s.member, s])), reported }
  }

  async function settingsOf(member, book) {
    const s = book ? book.settings.get(member) : (await pool.query('select tags, askers, reads, prompts from help_settings where member = $1', [member])).rows[0]
    return { capabilities: s?.tags ?? [], askers: s?.askers ?? null, reads: !!s?.reads, prompts: !!s?.prompts }
  }

  const log = (request, actor, action) => pool.query('insert into help_log (id, request_id, actor, action) values ($1, $2, $3, $4)', [randomUUID(), request, actor, action])

  /**
   * What someone can help with: what they listed, and what their agent reported that they approved. It counts whether
   * or not a session is open.
   */
  async function skills(member, settings, book) {
    const rows = book ? (book.reported.get(member) ?? []) : (await pool.query(`select tag, state, (live_until > now()) as live from help_reported where member = $1 order by tag`, [member])).rows
    const all = new Set(settings.capabilities)
    for (const r of rows) {
      if (r.state !== 'offered' && !settings.capabilities.includes(r.tag)) continue
      all.add(r.tag)
    }
    // What the person listed themselves is already offered: there is nothing to decide about it.
    return { all: [...all], reported: rows.filter((r) => !settings.capabilities.includes(r.tag)).map((r) => ({ tag: r.tag, state: r.state, live: !!r.live })) }
  }

  /**
   * May this person help with this request: a matching skill, the asker allowed, the repository theirs.
   */
  async function eligible(request, person, book) {
    if (!person || String(person.id) === request.from_id) return false
    const s = await settingsOf(String(person.id), book)
    const mine = await skills(String(person.id), s, book)
    if (!mine.all.some((c) => request.tags.includes(c))) return false
    if (s.askers && !s.askers.includes(request.from_id)) return false
    return await maySee(request.repo, person)
  }

  /**
   * Who could help with these capabilities on this repository: what they declared, never a rating. `online` is whether
   * any session of theirs is listed right now (the same minute the team view shows); those come first.
   */
  async function helpers(who, { repo, tags }, known) {
    if (!(await enabled())) return []
    const [team, book] = await Promise.all([people(), known ?? readBook()])
    const { rows } = await pool.query("select distinct owner from presence where updated_at >= now() - interval '1 minutes'")
    const online = new Set(rows.map((r) => r.owner))
    const out = []
    for (const [id, person] of team) {
      if (id === me(who)) continue
      const s = await settingsOf(id, book)
      if (s.askers && !s.askers.includes(me(who))) continue
      const mine = (await skills(id, s, book)).all
      if (!mine.length || (tags && !mine.some((t) => tags.includes(t)))) continue
      if (repo && !(await maySee(repo, person))) continue
      out.push({ member_id: id, name: person.name, capabilities: mine, online: online.has(id) })
    }
    return out.sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name))
  }

  async function find(id) {
    const { rows } = await pool.query(`select * from help_requests where id = $1 and ${live}`, [String(id ?? '')])
    return rows[0]
  }
  const offerOf = async (request, member) => (await pool.query('select * from help_offers where request_id = $1 and member = $2', [request, member])).rows[0]
  const gone = () => refuse(404, 'no such request (it may have expired or been cancelled)')

  /** The request as its asker has it, checked again every time: they still see the repository. */
  async function own(who, id) {
    const r = await find(id)
    if (!r || r.from_id !== me(who) || !(await maySee(r.repo, who))) gone()
    return r
  }

  const answeredAlready = async (request) => !!(await pool.query("select 1 as x from help_offers where request_id = $1 and state = 'sent' limit 1", [request])).rows[0]

  /** An open request and your offer on it, only while you may still help with it. */
  async function asHelper(who, id) {
    const r = await find(id)
    const team = await people()
    const mine = r && (await offerOf(r.id, me(who)))
    if (!r || r.state !== 'open' || !team.has(r.from_id) || !(await eligible(r, team.get(me(who))))) gone()
    // Once somebody reported, nobody new takes it up.
    if (!mine && (await answeredAlready(r.id))) gone()
    return { request: r, offer: mine, from: team.get(r.from_id).name }
  }

  /** Moves an offer on only from the state it was seen in, so two answers at once cannot both count. */
  async function move(request, member, from, set, params = [], also = '') {
    const at = params.length + 3
    const { rowCount } = await pool.query(
      `update help_offers set ${set}, updated_at = now() where request_id = $${at - 2} and member = $${at - 1} and state = $${at}${also}`,
      [...params, request, member, from]
    )
    if (!rowCount) refuse(409, 'it changed meanwhile: look again')
  }

  async function ask(who, { repo, need, tags }) {
    const given = typeof repo === 'string' ? repo.slice(0, 500) : ''
    const key = normalizeRepo(given)
    if (key.length > MAX_REPO || !REPO.test(key) || visible(given) !== given || hasSecret(given)) refuse(400, '"repo" should be a git remote URL or host/owner/name')
    await acceptRepo(key, who)
    const text = prose(need, 'need', MAX_NEED)
    const wanted = cleanTags(tags ?? [], 5)
    if (!wanted.length) refuse(400, 'say which capabilities are needed, e.g. ["figma"]')
    await pool.query('delete from help_requests where expires_at < now()')
    const open = await pool.query(`select count(*)::int as n from help_requests where from_id = $1 and state <> 'closed' and ${live}`, [me(who)])
    if (open.rows[0].n >= OPEN_PER_PERSON) refuse(429, `you have ${OPEN_PER_PERSON} open requests: cancel one first`)
    const today = await pool.query(`select count(*)::int as n from help_requests where from_id = $1 and created_at > now() - interval '24 hours'`, [me(who)])
    if (today.rows[0].n >= ASKS_PER_DAY) refuse(429, `you have asked ${ASKS_PER_DAY} times in a day; try again later`)
    const id = randomUUID()
    const team = await people()
    const name = team.get(me(who))?.name ?? oneLine(who.name)
    await pool.query(
      `insert into help_requests (id, from_id, from_name, repo, need, tags, state, expires_at) values ($1, $2, $3, $4, $5, $6, 'waiting', now() + interval '${HELP_HOURS} hours')`,
      [id, me(who), name, key, text, stored(wanted)]
    )
    // Asked again after writing, so requests made at the same moment cannot pass the limits together.
    const after = await pool.query(`select count(*)::int as n, count(*) filter (where state <> 'closed' and ${live})::int as open from help_requests where from_id = $1 and created_at > now() - interval '24 hours'`, [me(who)])
    if (after.rows[0].n > ASKS_PER_DAY || after.rows[0].open > OPEN_PER_PERSON) {
      await pool.query('delete from help_requests where id = $1', [id])
      refuse(429, 'too many requests at once: try again later')
    }
    await log(id, me(who), 'asked')
    return { id, repo: key, tags: wanted, helpers: await helpers(who, { repo: key, tags: wanted }) }
  }

  async function offer(who, id, confidence) {
    if (!CONFIDENCE.includes(confidence)) refuse(400, 'confidence is low, medium or high')
    const { request, offer: mine } = await asHelper(who, id)
    if (!mine) {
      const name = (await people()).get(me(who)).name
      await pool.query(`insert into help_offers (request_id, member, name, confidence, state) values ($1, $2, $3, $4, 'offered') on conflict do nothing`, [request.id, me(who), name, confidence])
      await log(request.id, me(who), 'offered')
    } else if (mine.state === 'declined') refuse(409, 'your person declined this one')
    // Said again, or said after being chosen: only the confidence changes.
    else await pool.query('update help_offers set confidence = $3 where request_id = $1 and member = $2', [request.id, me(who), confidence])
    return { ok: true }
  }

  async function choose(who, id, member) {
    const r = await own(who, id)
    if (r.state !== 'open') refuse(409, r.state === 'waiting' ? 'your person has not approved the request yet' : 'the request is closed')
    const person = (await people()).get(String(member))
    const theirs = person && (await offerOf(r.id, String(person.id)))
    if (!person || !(await eligible(r, person))) refuse(404, 'that teammate cannot help with this one')
    if (theirs && theirs.state !== 'offered') refuse(409, theirs.state === 'declined' ? 'they declined' : 'they are already chosen')
    const chosen = await pool.query(`select count(*)::int as n from help_offers where request_id = $1 and state not in ('offered', 'declined')`, [r.id])
    if (chosen.rows[0].n >= HELPERS_PER_REQUEST) refuse(429, `a request has at most ${HELPERS_PER_REQUEST} helpers`)
    if (theirs) await move(r.id, theirs.member, 'offered', "state = 'chosen'")
    else {
      const made = await pool.query(`insert into help_offers (request_id, member, name, state) values ($1, $2, $3, 'chosen') on conflict do nothing`, [r.id, String(person.id), person.name])
      if (!made.rowCount) refuse(409, 'it changed meanwhile: look again')
    }
    const now = await pool.query(`select count(*)::int as n from help_offers where request_id = $1 and state not in ('offered', 'declined')`, [r.id])
    if (now.rows[0].n > HELPERS_PER_REQUEST) {
      // Put back as it was: their own offer stays, and one made only by this call goes.
      const back = theirs ? `update help_offers set state = 'offered'` : 'delete from help_offers'
      await pool.query(`${back} where request_id = $1 and member = $2 and state = 'chosen'`, [r.id, String(person.id)])
      refuse(429, `a request has at most ${HELPERS_PER_REQUEST} helpers`)
    }
    await log(r.id, me(who), 'chosen')
    return { name: person.name }
  }

  /** The work, once your person approved its exact text. */
  /** Keeps a request for long enough to be done once its work is approved. */
  const extend = (id) => pool.query(`update help_requests set expires_at = case when expires_at > now() + interval '${HELP_HOURS} hours' then expires_at else now() + interval '${HELP_HOURS} hours' end where id = $1`, [id])

  async function task(who, id) {
    const { request, offer: mine, from } = await asHelper(who, id)
    if (mine?.state !== 'approved' && mine?.state !== 'drafted') refuse(403, mine?.state === 'chosen' ? 'your person has not approved this yet' : 'there is nothing here for you to do')
    return { id: request.id, from, repo: request.repo, need: request.need }
  }

  async function report(who, id, text) {
    const { request, offer: mine } = await asHelper(who, id)
    if (mine?.state !== 'approved' && mine?.state !== 'drafted') refuse(403, mine?.state === 'sent' ? 'the report was already sent' : 'your person has not approved this work')
    if (mine.drafts >= DRAFTS) refuse(429, 'too many drafts for one request: your person has to look at it')
    await move(request.id, me(who), mine.state, `state = 'drafted', report = $1, drafts = drafts + 1`, [prose(text, 'report', MAX_REPORT)], ` and drafts < ${DRAFTS}`)
    await log(request.id, me(who), 'drafted')
    return { ok: true }
  }

  /** The asker takes the request back, or a helper their part in it. A report already sent stays. */
  async function cancel(who, id) {
    const r = await find(id)
    if (r?.from_id === me(who)) {
      if (r.state === 'closed') return { ok: true }
      await pool.batch([
        [`update help_requests set state = 'closed' where id = $1`, [r.id]],
        [`update help_offers set state = 'declined', report = null where request_id = $1 and state <> 'sent'`, [r.id]]
      ])
    } else {
      // Said twice: it is off already.
      if (r && (await offerOf(r.id, me(who)))?.state === 'declined') return { ok: true }
      const { rowCount } = await pool.query(`update help_offers set state = 'declined', report = null, updated_at = now() where request_id = $1 and member = $2 and state not in ('sent', 'declined')`, [String(id ?? ''), me(who)])
      if (!rowCount) {
        // "Not for me", said before there was any offer.
        const { request, offer: mine } = await asHelper(who, id)
        if (mine) gone()
        const name = (await people()).get(me(who)).name
        await pool.query(`insert into help_offers (request_id, member, name, state) values ($1, $2, $3, 'declined') on conflict do nothing`, [request.id, me(who), name])
      }
    }
    await log(String(id), me(who), 'cancelled')
    return { ok: true }
  }

  /**
   * Everything about help that concerns you. `forAgent` leaves out what only your person should read before deciding:
   * the text of a request you have not approved, unless you let your agent read requests to rate itself.
   */
  async function inbox(who, { forAgent = false } = {}) {
    const id = me(who)
    const [team, mine, requests, offers] = await Promise.all([
      people(),
      settingsOf(id),
      // Yours and those you have a part in come first, so others' requests cannot push them past the limit.
      pool.query(`select * from help_requests where ${live} and (from_id = $1 or state = 'open' or id in (select request_id from help_offers where member = $1)) order by (from_id = $1) desc, (id in (select request_id from help_offers where member = $1 and state <> 'offered')) desc, created_at desc limit 200`, [id]),
      pool.query(`select o.* from help_offers o join help_requests r on r.id = o.request_id where r.expires_at > now() order by (r.from_id = $1 or o.member = $1) desc limit 2000`, [id])
    ])
    const asked = []
    const toHelp = []
    const book = requests.rows.length ? await readBook() : null
    for (const r of requests.rows) {
      if (!team.has(r.from_id)) continue
      const theirs = offers.rows.filter((o) => o.request_id === r.id && team.has(o.member))
      const base = { id: r.id, repo: r.repo, tags: r.tags, expiresAt: r.expires_at.toISOString() }
      if (r.from_id === id) {
        if (!(await maySee(r.repo, who))) continue
        const shown = []
        for (const o of theirs) {
          const gone = o.state !== 'sent' && o.state !== 'declined' && !(await eligible(r, team.get(o.member), book))
          shown.push({ member_id: o.member, name: o.name, state: gone ? 'unavailable' : o.state === 'drafted' ? 'approved' : o.state, ...(o.confidence ? { confidence: o.confidence } : {}), ...(o.state === 'sent' ? { report: o.report } : {}) })
        }
        // Said only when there is no one left to ask, not when the first of several says no.
        const out = new Set(shown.filter((o) => o.state === 'declined' || o.state === 'unavailable').map((o) => o.member_id))
        const nobody = r.state === 'open' && !!shown.length && out.size === shown.length && (await helpers(who, { repo: r.repo, tags: r.tags }, book)).every((x) => out.has(x.member_id))
        asked.push({
          ...base,
          nobody,
          need: r.need,
          hash: textHash(r.need),
          state: r.state,
          offers: shown
        })
        continue
      }
      const o = theirs.find((x) => x.member === id)
      if (o?.state === 'declined' || (r.state !== 'open' && o?.state !== 'sent') || (!o && theirs.some((x) => x.state === 'sent')) || !(await eligible(r, team.get(id), book))) continue
      const state = o?.state ?? 'open'
      const readable = !forAgent || mine.reads || state === 'approved' || state === 'drafted'
      toHelp.push({
        ...base,
        from: team.get(r.from_id).name,
        state,
        ...(o?.confidence ? { confidence: o.confidence } : {}),
        ...(readable ? { need: r.need, hash: textHash(r.need) } : {}),
        ...(o?.report && !forAgent ? { report: o.report, reportHash: textHash(o.report) } : {})
      })
    }
    return { asked, toHelp }
  }

  /** Counts for an agent that is starting or checking in: no names and no text. */
  async function waiting(who) {
    if (!(await enabled())) return { toApprove: 0, toDo: 0, toOffer: 0, reports: 0 }
    const { asked, toHelp } = await inbox(who, { forAgent: true })
    const n = (list, test) => list.filter(test).length
    return {
      toApprove: n(asked, (r) => r.state === 'waiting') + n(toHelp, (r) => r.state === 'chosen' || r.state === 'drafted'),
      toDo: n(toHelp, (r) => r.state === 'approved'),
      toOffer: n(toHelp, (r) => r.state === 'open'),
      reports: n(asked, (r) => r.offers.some((o) => o.state === 'sent'))
    }
  }

  // What only a person does.

  /**
   * An approval does not outlive the offer behind it: what you approved and no longer qualify for has to be approved
   * again if you come back to it. Nothing else is written, so an offer or a draft is never lost to a half-made setting.
   */
  async function unapprove(who) {
    const id = me(who)
    const { rows } = await pool.query(`select r.* from help_requests r join help_offers o on o.request_id = r.id where o.member = $1 and o.state = 'approved' and r.expires_at > now() limit 200`, [id])
    const person = (await people()).get(id)
    const book = rows.length ? await readBook() : null
    for (const r of rows) {
      if (!(await eligible(r, person, book))) await pool.query(`update help_offers set state = 'chosen', updated_at = now() where request_id = $1 and member = $2 and state = 'approved'`, [r.id, id])
    }
  }

  async function saveSettings(who, input) {
    const capabilities = cleanTags(input?.capabilities ?? [])
    const askers = input?.askers ?? null
    if (askers !== null && (!Array.isArray(askers) || askers.length > 500 || askers.some((a) => typeof a !== 'string' || a.length > 64))) refuse(400, 'invalid askers')
    const id = me(who)
    await pool.query(
      `insert into help_settings (member, tags, askers, reads, prompts) values ($1, $2, $3, $4, $5)
       on conflict (member) do update set tags = excluded.tags, askers = excluded.askers, reads = excluded.reads, prompts = excluded.prompts`,
      [id, stored(capabilities), askers && stored(askers), input?.reads === true, input?.prompts === true]
    )
    await unapprove(who)
    // Prompts switched off also ends the ones already asked.
    if (input?.prompts !== true) await pool.query('delete from help_prompts where member = $1', [id])
    return { ok: true }
  }

  /** What an agent says it can do with the tools it has: names only, and nothing is offered until a person says so. */
  async function reportSkills(who, names, minutes) {
    if (!(await enabled())) return []
    const tags = [...new Set((Array.isArray(names) ? names : []).slice(0, MAX_REPORTED).map((t) => (typeof t === 'string' ? t.trim().toLowerCase().replace(/\s+/g, '-') : '')))].filter((t) => TAG.test(t) && !hasSecret(t))
    const id = me(who)
    const until = `now() + interval '${Math.min(Math.max(Math.trunc(minutes) || 1, 1), 1440)} minutes'`
    for (const tag of tags) {
      // What was never decided and no session has makes room; a shorter session does not cut a longer one short.
      await pool.query("delete from help_reported where member = $1 and state = 'new' and live_until < now()", [id])
      const { rows } = await pool.query("select count(*)::int as n from help_reported where member = $1 and tag <> $2 and state <> 'never'", [id, tag])
      if (rows[0].n >= MAX_REPORTED) continue
      await pool.query(`insert into help_reported (member, tag, live_until) values ($1, $2, ${until}) on conflict (member, tag) do update set live_until = case when help_reported.live_until > ${until} then help_reported.live_until else ${until} end`, [id, tag])
    }
    // What the person has not decided on yet, for the agent to mention.
    const { rows } = await pool.query("select tag from help_reported where member = $1 and state = 'new' order by tag", [id])
    const listed = (await settingsOf(id)).capabilities
    return rows.map((r) => r.tag).filter((t) => tags.includes(t) && !listed.includes(t))
  }

  async function decideSkill(who, tag, state) {
    if (!['offered', 'never', 'new'].includes(state)) refuse(400, 'offered, never or new')
    const { rowCount } = await pool.query('update help_reported set state = $3 where member = $1 and tag = $2', [me(who), String(tag), state])
    if (!rowCount) refuse(404, 'your agent has not reported that')
    if (state !== 'offered') await unapprove(who)
    return { ok: true }
  }

  /** What waits, for a notifier: ids, the kind of step, a version and the repository to match. No name and no text. */
  async function notices(who) {
    if (!(await enabled())) return []
    const { asked, toHelp } = await inbox(who)
    const steps = { open: 'offer', chosen: 'approve-work', approved: 'do', drafted: 'approve-report' }
    const mine = (r) => {
      if (r.state === 'waiting') return 'approve-request'
      if (r.offers.some((o) => o.state === 'sent')) return 'report'
      if (r.nobody) return 'nobody'
      return r.state === 'open' && r.offers.some((o) => o.state === 'offered') && r.offers.every((o) => o.state === 'offered' || o.state === 'declined' || o.state === 'unavailable') ? 'choose' : null
    }
    // A second offer or report, or a redrafted one, is news again.
    const notice = (r, what) => ({ id: r.id, what, repo: r.repo, v: textHash(JSON.stringify([r.state, r.offers?.map((o) => [o.member_id, o.state]), r.reportHash])).slice(0, 16) })
    return [...toHelp.filter((r) => steps[r.state]).map((r) => notice(r, steps[r.state])), ...asked.filter(mine).map((r) => notice(r, mine(r)))]
  }

  /** A new notifier token for this person, shown once; the one before stops working. */
  async function notifyToken(who) {
    const token = `${NOTIFY_PREFIX}${randomBytes(32).toString('base64url')}`
    await pool.query(
      `insert into help_notify (member, admin_hash, hash, expires_at) values ($1, $2, $3, now() + interval '${NOTIFY_DAYS} days')
       on conflict (member) do update set admin_hash = excluded.admin_hash, hash = excluded.hash, expires_at = excluded.expires_at`,
      [me(who), who.id ? null : who.adminHash, textHash(token)]
    )
    return { token }
  }
  const notifyOff = async (who) => {
    await pool.query('delete from help_notify where member = $1', [me(who)])
    return { ok: true }
  }
  async function notifying(who) {
    const { rows } = await pool.query(`select expires_at from help_notify where member = $1 and ${live}`, [me(who)])
    return rows[0] ? { until: rows[0].expires_at.toISOString() } : null
  }

  // A computer whose AgentDeck app may approve. The app's sign-in is a file an agent could read, so approving from the
  // app takes a second secret that the person switched on from a browser. Only its hash is kept.
  const KEYS = 10
  async function addApprover(who, hash, name) {
    if (typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) refuse(400, 'this link is not complete: start again in the app')
    const id = me(who)
    const { rows } = await pool.query('select hash from help_approvers where member = $1 and hash <> $2 order by created_at desc', [id, hash])
    for (const old of rows.slice(KEYS - 1)) await pool.query('delete from help_approvers where hash = $1', [old.hash])
    await pool.query('delete from help_approvers where hash = $1', [hash])
    await pool.query('insert into help_approvers (hash, member, name) values ($1, $2, $3)', [hash, id, oneLine(String(name ?? '')).slice(0, 60) || 'A computer'])
    return { ok: true }
  }
  async function approves(who, secret) {
    if (typeof secret !== 'string' || !secret || secret.length > 100) return false
    const { rows } = await pool.query('select 1 from help_approvers where hash = $1 and member = $2', [textHash(secret), me(who)])
    return !!rows.length
  }
  async function approvers(who) {
    const { rows } = await pool.query('select hash, name, created_at from help_approvers where member = $1 order by created_at', [me(who)])
    return rows.map((r) => ({ id: r.hash.slice(0, 16), name: r.name, createdAt: r.created_at.toISOString() }))
  }
  async function removeApprover(who, id) {
    const { rows } = await pool.query('select hash from help_approvers where member = $1', [me(who)])
    for (const r of rows.filter((r) => r.hash.slice(0, 16) === id)) await pool.query('delete from help_approvers where hash = $1', [r.hash])
    return { ok: true }
  }

  /** Who a notifier's token belongs to, while they are still in the team; null otherwise. */
  async function notifier(token, adminHashes) {
    if (typeof token !== 'string' || !token.startsWith(NOTIFY_PREFIX) || token.length > 100) return null
    const { rows } = await pool.query(`select member, admin_hash from help_notify where hash = $1 and ${live}`, [textHash(token)])
    const found = rows[0]
    if (!found) return null
    if (found.member === 'admin') return adminHashes.includes(found.admin_hash) ? { id: null, role: 'admin', name: `${teamName} admin` } : null
    return (await people()).get(found.member) ?? null
  }

  /** The asker lets the team see a request: the text they were shown, and no other. */
  async function openRequest(who, id, hash) {
    const r = await own(who, id)
    if (hash !== textHash(r.need)) refuse(409, 'the text changed: read it again')
    const { rowCount } = await pool.query(`update help_requests set state = 'open' where id = $1 and state = 'waiting'`, [r.id])
    if (!rowCount) refuse(409, 'it changed meanwhile: look again')
    await log(r.id, me(who), 'opened')
    return { ok: true }
  }

  /** The helper approves the work their agent is to do, or the report it wrote: each by the text they were shown. */
  async function approve(who, id, what, hash) {
    const { request, offer: mine } = await asHelper(who, id)
    const [from, to, text] = what === 'report' ? ['drafted', 'sent', mine?.report] : ['chosen', 'approved', request.need]
    if (mine?.state !== from) refuse(409, 'it changed meanwhile: look again')
    if (hash !== textHash(text)) refuse(409, 'the text changed: read it again')
    // The report is part of the condition too: a draft that replaced the one read is not sent.
    if (what === 'report') {
      const { rowCount } = await pool.query(`update help_offers set state = 'sent', updated_at = now() where request_id = $1 and member = $2 and state = 'drafted' and report = $3`, [request.id, me(who), text])
      if (!rowCount) refuse(409, 'the text changed: read it again')
      // So a report sent late can still be read.
      await pool.query(`update help_requests set expires_at = now() + interval '${HELP_HOURS} hours' where id = $1`, [request.id])
    } else {
      await move(request.id, me(who), from, `state = '${to}'`)
      await extend(request.id)
    }
    await log(request.id, me(who), what === 'report' ? 'sent' : 'approved')
    return { ok: true }
  }

  /** What waits for your own yes, reports first and each kind oldest first, with the exact text it is about. */
  async function pending(who) {
    const { asked, toHelp } = await inbox(who)
    // The inbox lists the newest first.
    toHelp.reverse()
    asked.reverse()
    return [
      ...toHelp.filter((r) => r.state === 'drafted').map((r) => ({ id: r.id, what: 'report', repo: r.repo, from: r.from, text: r.report, hash: r.reportHash })),
      ...toHelp.filter((r) => r.state === 'chosen').map((r) => ({ id: r.id, what: 'task', repo: r.repo, from: r.from, text: r.need, hash: r.hash })),
      ...asked.filter((r) => r.state === 'waiting').map((r) => ({ id: r.id, what: 'open', repo: r.repo, text: r.need, hash: r.hash }))
    ]
  }

  /**
   * A question for the person, to be shown by their assistant's app. Null when it is not to be asked there: switched off, or
   * a text too long to show whole. The key it answers to works once, for this sign-in, this step and this text.
   */
  async function prompt(who, item) {
    if (!(await settingsOf(me(who))).prompts || item.text.length > MAX_PROMPT_TEXT) return null
    const key = randomBytes(24).toString('base64url')
    await pool.query('delete from help_prompts where expires_at < now()')
    await pool.query('delete from help_prompts where member = $1 and request_id = $2 and what = $3', [me(who), item.id, item.what])
    await pool.query(
      `insert into help_prompts (hash, member, session, request_id, what, text_hash, expires_at) values ($1, $2, $3, $4, $5, $6, now() + interval '${PROMPT_MINUTES} minutes')`,
      [textHash(key), me(who), who.session, item.id, item.what, item.hash]
    )
    return key
  }

  /** The person's answer to a prompt: accept, decline, or anything else for not now. Says what was done. */
  async function answerPrompt(who, key, action) {
    const { rows } = await pool.query(`delete from help_prompts where hash = $1 and member = $2 and session = $3 and ${live} returning request_id, what, text_hash`, [textHash(String(key)), me(who), who.session ?? ''])
    const p = rows[0]
    if (!p) refuse(409, 'this prompt was already answered or has expired: ask again')
    const done = { id: p.request_id, what: p.what, action }
    if (action === 'accept') {
      if (p.what === 'open') await openRequest(who, p.request_id, p.text_hash)
      else await approve(who, p.request_id, p.what, p.text_hash)
    } else if (action === 'decline' && p.what !== 'report') await cancel(who, p.request_id)
    return done
  }

  async function forget() {
    // Nothing reads an expired request, so its text does not stay. One whose report was sent lives on from that day (approve).
    await pool.query('delete from help_requests where expires_at < now()')
    await pool.query(`delete from help_log where at < now() - interval '30 days'`)
  }

  return { enabled, addApprover, approves, approvers, removeApprover, reportSkills, decideSkill, skills, notices, notifyToken, notifyOff, notifying, notifier, ask, offer, choose, task, report, cancel, inbox, waiting, helpers, settingsOf, saveSettings, openRequest, approve, pending, prompt, answerPrompt, forget, people }
}

/**
 * The routes a person uses: the web page, and the app on a computer that person let approve (the header carries its
 * secret). An agent's token and an assistant's sign-in are refused. The app without the secret only reads, and sees no
 * more than the person's agent would.
 */
export function helpRoutes({ desk, body, HttpError }) {
  const person = (fn, { reads = false } = {}) => async (req, url, who) => {
    const app = !who.only && !who.agent && !who.feed && !who.board && !who.link
    const full = who.only === 'web' || (app && (await desk.approves(who, req.headers['x-agentdeck-approval'])))
    if (!full && !(app && reads)) throw new HttpError(403, app ? 'allow approvals from this computer first' : 'do this on the team’s web page')
    if (!(await desk.enabled())) throw new HttpError(403, HELP_IS_OFF)
    try {
      return await fn(who, req.method === 'POST' ? await body(req) : undefined, full)
    } catch (e) {
      if (e instanceof HelpError) throw new HttpError(e.status, e.message)
      throw e
    }
  }
  return {
    'GET /v1/help': person(async (who, _, full) => {
      const [inbox, settings, team] = await Promise.all([desk.inbox(who, { forAgent: !full }), desk.settingsOf(who.id ?? 'admin'), desk.people()])
      const { reported } = await desk.skills(who.id ?? 'admin', settings)
      return { ...inbox, settings, reported, canApprove: full, apps: await desk.approvers(who), notify: await desk.notifying(who), teammates: [...team.values()].filter((p) => String(p.id) !== (who.id ?? 'admin')).map((p) => ({ id: String(p.id), name: p.name })) }
    }, { reads: true }),
    // Switched on from the web page only: the app cannot let itself in.
    'POST /v1/help/app': async (req, url, who) => {
      if (who.only !== 'web') throw new HttpError(403, 'do this on the team’s web page')
      return person((who, b) => desk.addApprover(who, b.hash, b.name))(req, url, who)
    },
    'POST /v1/help/app/remove': person((who, b) => desk.removeApprover(who, b.id)),
    'POST /v1/help/settings': person((who, b) => desk.saveSettings(who, b)),
    // A person offers for themselves, as their agent can.
    'POST /v1/help/offer': person((who, b) => desk.offer(who, b.id, b.confidence)),
    // The asker picks a helper themselves, as their agent can.
    'POST /v1/help/choose': person((who, b) => desk.choose(who, b.id, b.member)),
    'POST /v1/help/skill': person((who, b) => desk.decideSkill(who, b.tag, b.state)),
    'POST /v1/help/notify': person((who) => desk.notifyToken(who)),
    'POST /v1/help/notify/off': person((who) => desk.notifyOff(who)),
    'POST /v1/help/open': person((who, b) => desk.openRequest(who, b.id, b.hash)),
    'POST /v1/help/approve': person((who, b) => desk.approve(who, b.id, b.what === 'report' ? 'report' : 'task', b.hash)),
    'POST /v1/help/cancel': person((who, b) => desk.cancel(who, b.id))
  }
}
