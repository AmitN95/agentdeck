// @vitest-environment node
// What one person can make a team server store and do (and whose session work is whose): lessons a minute and a day, suggestions waiting, MCP batches, and the
// history of a lesson an admin writes over.
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
// @ts-expect-error: the server is plain JavaScript
import { teamServer } from '../../../server/core.mjs'
// @ts-expect-error: the server is plain JavaScript
import { d1 } from '../../../server/d1.mjs'
// @ts-expect-error: the server is plain JavaScript
import { DAILY_LESSONS, LESSONS_A_MINUTE, MAX_WAITING, lessonMaximums, replacedAs, takeLesson } from '../../../server/review.mjs'
// @ts-expect-error: a test helper in plain JavaScript
import { openD1 } from '../../../scripts/team-test/d1.mjs'
import { join } from './test/join'

const OWNER = 'o'.repeat(40)
const REPO = 'github.com/acme/shop'

function team(options: object = {}) {
  const pool = d1(openD1())
  const server = teamServer({ pool, adminTokens: [OWNER], ...options })
  const call = async (method: string, path: string, body?: unknown, token = OWNER) => {
    const r: Response = await server.fetch(new Request(`https://team.test${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { authorization: `Bearer ${token}` } }), { address: '192.0.2.1' })
    const out = await r.json()
    if (path === '/v1/members' && method === 'POST' && out.token) out.token = await join(server, out.token)
    return { status: r.status, body: out }
  }
  const member = async (name: string) => (await call('POST', '/v1/members', { name })).body as { id: string; token: string }
  const history = async () => (await call('GET', `/v1/decisions?repo=${REPO}`)).body as { kind: string; subject: string; actor: string; text: string; before?: string }[]
  return { pool, server, call, member, history }
}

const lesson = (over: object = {}) => ({ id: randomUUID(), repo: REPO, text: `run setup ${randomUUID()} first`, author: 'x', session: 's', agent: 'claude', createdAt: new Date().toISOString(), ...over })
const tool = (name: string, args: object) => ({ jsonrpc: '2.0', id: randomUUID(), method: 'tools/call', params: { name, arguments: args } })

/** Sets what somebody has used of today's lessons. */
const used = (pool: { query: (sql: string, params: unknown[]) => Promise<unknown> }, member: string, n: number, day = new Date().toISOString().slice(0, 10)) =>
  pool.query("insert into lesson_quota (member, day, n, minute, m) values ($1, $2, $3, '', 0) on conflict (member) do update set day = $2, n = $3, minute = '', m = 0", [member, day, n])

describe('the daily limit on lessons', () => {
  it('takes a member’s thousandth lesson and no more, saved or suggested, by the app or over MCP', async () => {
    const t = team()
    const dana = await t.member('Dana')
    const save = (over: object = {}) => t.call('POST', '/v1/learnings', lesson(over), dana.token)
    await used(t.pool, dana.id, DAILY_LESSONS - 2)
    for (let i = 0; i < 2; i++) expect((await save()).status).toBe(200)
    const refused = await save()
    expect(refused).toEqual({ status: 429, body: { error: 'you reached the limit of 1000 lessons a day; it starts again at midnight UTC' } })
    expect((await save({ status: 'suggested' })).status).toBe(429)
    const mcp = await t.call('POST', '/mcp', tool('save_lesson', { repo: REPO, text: 'another one' }), dana.token)
    expect(mcp.body.result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('limit of 1000 lessons a day') }] })
    expect((await t.call('GET', `/v1/learnings?repo=${REPO}`)).body).toHaveLength(2)
    // Somebody else has their own count.
    const omer = await t.member('Omer')
    expect((await t.call('POST', '/v1/learnings', lesson(), omer.token)).status).toBe(200)
  })

  it('starts again the next day, and counts nothing that was not stored', async () => {
    const t = team()
    const dana = await t.member('Dana')
    await used(t.pool, dana.id, DAILY_LESSONS, '2000-01-01')
    const first = lesson({ status: 'suggested' })
    expect((await t.call('POST', '/v1/learnings', first, dana.token)).status).toBe(200)
    await used(t.pool, dana.id, DAILY_LESSONS - 1)
    // Sent again, and said again in other words: neither is stored, so neither uses the last one.
    expect((await t.call('POST', '/v1/learnings', first, dana.token)).body).toEqual({ ok: true })
    expect((await t.call('POST', '/v1/learnings', lesson({ status: 'suggested', text: first.text }), dana.token)).body).toEqual({ ok: true, skipped: 'duplicate' })
    const same = await t.call('POST', '/mcp', tool('save_lesson', { repo: REPO, text: first.text }), dana.token)
    expect(same.body.result.content[0].text).toContain('already saved')
    expect((await t.call('POST', '/v1/learnings', lesson(), dana.token)).status).toBe(200)
    expect((await t.call('POST', '/v1/learnings', lesson(), dana.token)).status).toBe(429)
    // A retry of one that is stored is still answered.
    expect((await t.call('POST', '/v1/learnings', first, dana.token)).status).toBe(200)
  })

  it('does not hold an admin’s restore to it, and holds a member to it whatever date they send', async () => {
    const t = team()
    const dana = await t.member('Dana')
    await used(t.pool, 'admin', DAILY_LESSONS)
    await used(t.pool, dana.id, DAILY_LESSONS)
    const old = () => lesson({ createdAt: '2026-01-01T00:00:00Z' })
    expect((await t.call('POST', '/v1/learnings', { ...lesson(), replace: true })).status).toBe(200)
    // The app adds back the lessons a team no longer has without `replace`, with their old dates.
    expect((await t.call('POST', '/v1/learnings', old())).status).toBe(200)
    expect((await t.call('POST', '/v1/learnings', lesson())).status).toBe(429)
    expect((await t.call('POST', '/v1/learnings', old(), dana.token)).status).toBe(429)
  })

  it('is taken in one step, so requests sent at once cannot pass it', async () => {
    const t = team()
    await used(t.pool, 'm', DAILY_LESSONS - 3)
    const taken = await Promise.all(Array.from({ length: 10 }, () => takeLesson(t.pool, 'm', false)))
    expect(taken.filter((r: { giveBack?: unknown }) => r.giveBack)).toHaveLength(3)
    const paced = await Promise.all(Array.from({ length: LESSONS_A_MINUTE + 10 }, () => takeLesson(t.pool, 'n', false)))
    expect(paced.filter((r: { giveBack?: unknown }) => r.giveBack)).toHaveLength(LESSONS_A_MINUTE)
  })
})

describe('the pace of lessons', () => {
  afterEach(() => vi.useRealTimers())

  it('is thirty a minute for each person, repeats included, and opens again the next minute', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-01T10:00:05Z') })
    const t = team()
    const dana = await t.member('Dana')
    const first = lesson({ status: 'suggested' })
    const save = (over: object = {}) => t.call('POST', '/v1/learnings', lesson(over), dana.token)
    expect((await t.call('POST', '/v1/learnings', first, dana.token)).status).toBe(200)
    // Each of these is checked against the saved lessons and dropped: it costs a check, so it counts for the minute.
    for (let i = 1; i < LESSONS_A_MINUTE; i++) expect((await save({ status: 'suggested', text: first.text })).body).toEqual({ ok: true, skipped: 'duplicate' })
    expect(await save()).toEqual({ status: 429, body: { error: 'more than 30 lessons in a minute; try again in a minute' } })
    const mcp = await t.call('POST', '/mcp', tool('save_lesson', { repo: REPO, text: 'over MCP too' }), dana.token)
    expect(mcp.body.result.content[0].text).toContain('try again in a minute')
    vi.setSystemTime(new Date('2026-06-01T10:01:00Z'))
    expect((await save()).status).toBe(200)
  })
})

describe('suggestions waiting for review', () => {
  it('are at most two hundred per person, until some are decided', async () => {
    const t = team()
    const dana = await t.member('Dana')
    const ids: string[] = []
    for (let i = 0; i < MAX_WAITING; i++) {
      const id = randomUUID()
      ids.push(id)
      await t.pool.query("insert into learnings (id, repo, text, author, session, agent, created_at, status, author_id) values ($1, $2, $3, 'Dana', 's', 'mcp', now(), 'suggested', $4)", [id, REPO, `waiting ${i}`, dana.id])
    }
    const suggest = () => t.call('POST', '/v1/learnings', lesson({ status: 'suggested' }), dana.token)
    expect(await suggest()).toEqual({ status: 429, body: { error: 'you have 200 suggested lessons waiting; some need to be reviewed first' } })
    const mcp = await t.call('POST', '/mcp', tool('save_lesson', { repo: REPO, text: 'one more' }), dana.token)
    expect(mcp.body.result).toMatchObject({ isError: true })
    // A lesson saved outright does not wait, so it is not held back.
    expect((await t.call('POST', '/v1/learnings', lesson(), dana.token)).status).toBe(200)
    await t.call('POST', '/v1/learnings/decide', { id: ids[0], action: 'reject' })
    expect((await suggest()).status).toBe(200)
  })
})

describe('an MCP batch', () => {
  it('is run one message at a time, in order, and answers each', async () => {
    const pool = d1(openD1())
    let running = 0
    let most = 0
    const slow = {
      ...pool,
      query: async (sql: string, params: unknown[]) => {
        if (!sql.includes('from learnings where repo = $1 and id <> $2')) return pool.query(sql, params)
        most = Math.max(most, ++running)
        await new Promise((r) => setTimeout(r, 1))
        running--
        return pool.query(sql, params)
      }
    }
    const server = teamServer({ pool: slow, adminTokens: [OWNER] })
    const batch = Array.from({ length: 5 }, (_, i) => tool('save_lesson', { repo: REPO, text: i < 4 ? `lesson number ${i}` : 'lesson number 0' }))
    const r: Response = await server.fetch(new Request('https://team.test/mcp', { method: 'POST', body: JSON.stringify(batch), headers: { authorization: `Bearer ${OWNER}` } }), {})
    const out = (await r.json()) as { id: string; result: { content: { text: string }[] } }[]
    expect(most).toBe(1)
    expect(out.map((o) => o.id)).toEqual(batch.map((m) => m.id))
    // The last one repeats the first, which is there by the time it is looked for.
    expect(out[4].result.content[0].text).toContain('already saved')
  })

  it('still runs the rest when one message breaks, then answers with the error', async () => {
    const pool = d1(openD1())
    const onError = vi.fn()
    const server = teamServer({ pool: { ...pool, query: async (sql: string, params: unknown[]) => (sql.startsWith('select role from members') ? Promise.reject(new Error('broken')) : pool.query(sql, params)) }, adminTokens: [OWNER], onError })
    const r: Response = await server.fetch(new Request('https://team.test/mcp', { method: 'POST', body: JSON.stringify([tool('remove_member', { member_id: randomUUID() }), tool('save_lesson', { repo: REPO, text: 'after it' })]), headers: { authorization: `Bearer ${OWNER}` } }), {})
    expect(r.status).toBe(500)
    expect((await pool.query('select text from learnings', [])).rows).toEqual([{ text: 'after it' }])
  })
})

describe('a lesson an admin writes over', () => {
  it('leaves an entry in the history under the admin’s own name', async () => {
    const t = team()
    const dana = await t.member('Dana')
    const first = lesson({ text: 'use port 3000' })
    await t.call('POST', '/v1/learnings', first, dana.token)
    // The history is in the order of its times: each entry gets its own.
    const put = async (over: object) => {
      await new Promise((r) => setTimeout(r, 3))
      await t.call('POST', '/v1/learnings', { ...first, author: 'Dana', replace: true, ...over })
    }
    await put({ text: 'use port 4000' })
    await put({ text: 'use port 4000' })
    await put({ text: 'use port 4000', status: 'rejected' })
    await put({ text: 'use port 4000' })
    const entries = (await t.history()).filter((e) => e.subject === first.id).map((e) => [e.kind, e.actor, e.text, e.before])
    // The same thing restored twice is said once.
    expect(entries).toEqual([
      ['saved', 'Dana', 'use port 3000', undefined],
      ['edited', 'admin', 'use port 4000', 'use port 3000'],
      ['removed', 'admin', 'use port 4000', undefined],
      ['approved', 'admin', 'use port 4000', undefined]
    ])
    // One that was not there is said to be saved.
    const back = lesson()
    await t.call('POST', '/v1/learnings', { ...back, author: 'Lior', replace: true })
    expect((await t.history()).find((e) => e.subject === back.id)).toMatchObject({ kind: 'saved', actor: 'admin' })
    expect((await t.call('GET', `/v1/learnings?repo=${REPO}`)).body.find((l: { id: string }) => l.id === back.id).author).toBe('Lior')
  })

  it('names each kind of change', () => {
    const was = { repo: REPO, text: 't', author: 'a', status: null, meta: { title: 'x', commit: 'abc1234' } }
    expect(replacedAs(was, { ...was, meta: { commit: 'abc1234', title: 'x' } })).toBeNull()
    expect(replacedAs(was, { ...was, meta: null })).toBe('edited')
    expect(replacedAs(was, { ...was, status: 'suggested' })).toBe('suggested')
    expect(replacedAs({ ...was, status: 'suggested' }, { ...was, status: 'rejected' })).toBe('rejected')
    expect(replacedAs(undefined, { ...was, status: 'rejected' })).toBe('rejected')
    expect(replacedAs(undefined, { ...was, status: 'suggested' })).toBe('suggested')
  })

  it('where the host decides members, a decision written now is under the name the host gives', async () => {
    const who = { id: randomUUID(), name: 'Dana Cohen', role: 'admin' }
    const t = team({ hostMembers: true, signIn: async (token: string) => (token === 'from-the-host' ? who : null) })
    const entry = (over: object) => ({ id: randomUUID(), repo: REPO, kind: 'decision', subject: 'db', text: 'use Postgres', actor: 'Somebody Else', by: 'person', at: new Date().toISOString(), ...over })
    const now = entry({})
    const old = entry({ at: '2026-01-01T00:00:00Z' })
    const restored = entry({ kind: 'approved' })
    for (const e of [now, old, restored]) expect((await t.call('POST', '/v1/decisions', e, 'from-the-host')).status).toBe(200)
    const actors = Object.fromEntries((await t.history()).map((e) => [(e as unknown as { id: string }).id, e.actor]))
    // A restore keeps the names in the backup.
    expect(actors).toEqual({ [now.id]: 'Dana Cohen', [old.id]: 'Somebody Else', [restored.id]: 'Somebody Else' })
  })
})

describe('limits an admin sets', () => {
  afterEach(() => vi.useRealTimers())
  const settings = '/v1/settings/limits'

  it('are followed by the app and over MCP, and null goes back to the standard ones', async () => {
    const t = team()
    const dana = await t.member('Dana')
    expect((await t.call('GET', settings)).body).toMatchObject({ limits: { lessonsPerMinute: 30, lessonsPerDay: 1000, suggestionsWaiting: 200 }, historyDays: null, hostHistoryDays: null, minHistoryDays: 30 })
    expect((await t.call('POST', settings, { lessonsPerDay: 2, suggestionsWaiting: 1 })).body).toMatchObject({ limits: { lessonsPerMinute: 30, lessonsPerDay: 2, suggestionsWaiting: 1 } })
    const save = (over: object = {}) => t.call('POST', '/v1/learnings', lesson(over), dana.token)
    expect((await save({ status: 'suggested' })).status).toBe(200)
    expect((await save({ status: 'suggested' })).body).toEqual({ error: 'you have 1 suggested lessons waiting; some need to be reviewed first' })
    expect((await save()).status).toBe(200)
    const mcp = await t.call('POST', '/mcp', tool('save_lesson', { repo: REPO, text: 'third today' }), dana.token)
    expect(mcp.body.result).toMatchObject({ isError: true })
    expect((await save()).body).toEqual({ error: 'you reached the limit of 2 lessons a day; it starts again at midnight UTC' })
    expect((await t.call('POST', settings, { lessonsPerDay: null, suggestionsWaiting: null })).body).toMatchObject({ limits: { lessonsPerDay: 1000, suggestionsWaiting: 200 } })
    expect((await save()).status).toBe(200)
  })

  it('never pass what the host allows, and a wrong value changes nothing', async () => {
    const t = team({ lessonMaximums: { lessonsPerDay: '50', lessonsPerMinute: '', suggestionsWaiting: undefined } })
    expect((await t.call('GET', settings)).body).toMatchObject({ limits: { lessonsPerDay: 50 }, maximums: { lessonsPerDay: 50, lessonsPerMinute: 1000, suggestionsWaiting: 5000 } })
    for (const bad of [{ lessonsPerDay: 51 }, { lessonsPerDay: 0 }, { lessonsPerMinute: 1.5 }, { lessonsPerMinute: '10' }, { lessonsPerMinute: 10, lessonsPerDay: 51 }, {}]) {
      expect((await t.call('POST', settings, bad)).status).toBe(400)
    }
    expect((await t.call('GET', settings)).body.limits.lessonsPerMinute).toBe(30)
    expect(() => lessonMaximums({ lessonsPerDay: 'many' })).toThrow('lessonsPerDay must be a whole number')
  })

  it('are for admins, and history days for the team’s creator', async () => {
    const t = team()
    const dana = await t.member('Dana')
    const lee = await t.member('Lee')
    expect((await t.call('POST', '/v1/members/role', { id: lee.id, role: 'admin' })).status).toBe(200)
    expect((await t.call('GET', settings, undefined, dana.token)).status).toBe(403)
    expect((await t.call('POST', settings, { lessonsPerDay: 5 }, dana.token)).status).toBe(403)
    expect((await t.call('POST', settings, { lessonsPerDay: 5 }, lee.token)).status).toBe(200)
    expect((await t.call('POST', settings, { historyDays: 90 }, lee.token)).status).toBe(403)
    expect((await t.call('POST', settings, { historyDays: 29 })).status).toBe(400)
    expect((await t.call('POST', settings, { historyDays: 90 })).body.historyDays).toBe(90)
    expect((await t.call('POST', settings, { historyDays: null })).body.historyDays).toBeNull()
  })

  it('keeps history for the shorter of the creator’s days and the host’s', async () => {
    const kept = async (host: number | undefined, chosen: number | null) => {
      const t = team({ historyDays: host })
      if (chosen) expect((await t.call('POST', settings, { historyDays: chosen })).status).toBe(200)
      const old = new Date(Date.now() - 60 * 86_400_000).toISOString()
      await t.pool.query('insert into session_work (session, repo, member, user_name, agent, tickets, updated_at) values ($1, $2, $3, $3, $3, $4, $5)', ['s1', REPO, 'admin', [], old])
      await t.server.cleanUp()
      return (await t.pool.query('select session from session_work', [])).rows.length === 1
    }
    expect(await kept(undefined, null)).toBe(true)
    expect(await kept(undefined, 30)).toBe(false)
    expect(await kept(90, null)).toBe(true)
    expect(await kept(90, 30)).toBe(false)
    expect(await kept(45, null)).toBe(false)
    // Longer than the host keeps is refused.
    expect((await team({ historyDays: 45 }).call('POST', settings, { historyDays: 90 })).status).toBe(400)
  })
})

describe('who a session’s work belongs to', () => {
  const ID = 'session-1'
  const listing = (user: string) => [{ id: ID, repo: REPO, user, machine: 'm', title: 't', branch: 'b', agent: 'claude', status: 'running', tickets: ['ENG-1'] }]
  const report = (user: string, number: number) => [{ id: ID, repo: REPO, user, agent: 'claude', tickets: ['ENG-1'], pr: { number, state: 'open', checks: 'pass' } }]
  async function three(options: object = {}) {
    const t = team(options)
    const dana = await t.member('Dana')
    const omer = await t.member('Omer')
    const list = (who: { token: string }, user: string) => t.call('PUT', '/v1/presence', listing(user), who.token)
    const work = async (who: { token: string }, user: string, number: number) => expect((await t.call('PUT', '/v1/work', report(user, number), who.token)).status).toBe(200)
    const rows = async () => (await t.pool.query('select member, pr from session_work', [])).rows.map((r: { member: string; pr: unknown }) => [r.member, (typeof r.pr === 'string' ? JSON.parse(r.pr) : (r.pr as { number: number } | null))?.number])
    return { ...t, dana, omer, list, work, rows }
  }

  it('is whoever is listing it: a report from anybody else is left out, the admin’s too', async () => {
    const t = await three()
    await t.list(t.dana, 'Dana')
    await t.work(t.omer, 'Omer', 2)
    await t.work({ token: OWNER }, 'admin', 3)
    expect(await t.rows()).toEqual([])
    await t.work(t.dana, 'Dana', 1)
    expect(await t.rows()).toEqual([[t.dana.id, 1]])
  })

  it('goes to the one listing it when somebody else’s report came first', async () => {
    const t = await three()
    await t.work(t.omer, 'Omer', 2)
    await t.list(t.dana, 'Dana')
    await t.work(t.dana, 'Dana', 1)
    expect(await t.rows()).toEqual([[t.dana.id, 1]])
    await t.work(t.omer, 'Omer', 2)
    expect(await t.rows()).toEqual([[t.dana.id, 1]])
  })

  it('stays with its owner after it ends, even if somebody lists the same id again', async () => {
    const t = await three()
    await t.list(t.dana, 'Dana')
    await t.work(t.dana, 'Dana', 1)
    await t.call('DELETE', '/v1/presence', [ID], t.dana.token)
    await t.work(t.omer, 'Omer', 2)
    await t.list(t.omer, 'Omer')
    await t.work(t.omer, 'Omer', 2)
    expect(await t.rows()).toEqual([[t.dana.id, 1]])
  })

  it('works the same for the admin and for a host’s own sign-in', async () => {
    const owner = await three()
    await owner.list({ token: OWNER }, 'Amit')
    await owner.work({ token: OWNER }, 'Amit', 4)
    expect(await owner.rows()).toEqual([['admin', 4]])
    const who = { id: randomUUID(), name: 'Dana Cohen', role: 'member' }
    const hosted = team({ hostMembers: true, signIn: async (token: string) => (token === 'from-the-host' ? who : null) })
    expect((await hosted.call('PUT', '/v1/presence', listing('x'), 'from-the-host')).status).toBe(200)
    expect((await hosted.call('PUT', '/v1/work', report('x', 5), 'from-the-host')).status).toBe(200)
    expect((await hosted.pool.query('select member from session_work', [])).rows).toEqual([{ member: who.id }])
  })
})

describe('team settings from the web console', () => {
  const ROUTES: [string, string, object?][] = [
    ['POST', '/v1/repos', { pattern: 'github.com/acme/*' }],
    ['POST', '/v1/repos/remove', { pattern: 'github.com/acme/*' }],
    ['POST', '/v1/savers', { id: 'github', on: true }],
    ['POST', '/v1/settings/review', { reviewBy: 'members' }],
    ['POST', '/v1/settings/limits', { lessonsPerDay: 9 }],
    ['GET', '/v1/settings/limits'],
    ['GET', '/v1/repos'],
    ['GET', '/v1/savers']
  ]

  it('are refused to a member, and held to the same rules for an admin', async () => {
    const t = team()
    const dana = await t.member('Dana')
    const lee = await t.member('Lee')
    await t.call('POST', '/v1/members/role', { id: lee.id, role: 'admin' })
    const web = async (code: string) => {
      const token = (await t.call('POST', '/v1/web/session', { code })).body.token as string
      expect(token).toBeTruthy()
      return token
    }
    const invited = async (id: string) => web((await t.call('POST', '/v1/members/invite', { id })).body.token as string)
    const statuses = async (token: string) => {
      const out: number[] = []
      for (const [method, path, body] of ROUTES) out.push((await t.call(method, path, body, token)).status)
      return out
    }
    expect(await statuses(await invited(dana.id))).toEqual([403, 403, 403, 403, 403, 403, 200, 200])
    // An admin who did not create the team: not who approves lessons, nor the days of history.
    const admin = await invited(lee.id)
    expect(await statuses(admin)).toEqual([200, 200, 200, 403, 200, 200, 200, 200])
    expect((await t.call('POST', '/v1/settings/limits', { historyDays: 90 }, admin)).status).toBe(403)
    expect(await statuses(await web(OWNER))).toEqual([200, 200, 200, 200, 200, 200, 200, 200])
  })
})

describe('restoring over the pace', () => {
  // The pace is counted by the clock's minute: a run that crossed into the next one found nobody paced.
  afterEach(() => vi.useRealTimers())
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-01T10:00:05Z') }))

  it('takes all of an admin’s restored lessons, new ones too, and paces a member who says the same', async () => {
    const t = team()
    const dana = await t.member('Dana')
    for (let i = 0; i <= LESSONS_A_MINUTE; i++) expect((await t.call('POST', '/v1/learnings', { ...lesson(), restore: true })).status).toBe(200)
    const mine: number[] = []
    for (let i = 0; i <= LESSONS_A_MINUTE; i++) mine.push((await t.call('POST', '/v1/learnings', { ...lesson(), restore: true }, dana.token)).status)
    expect(mine.filter((s) => s === 429)).toHaveLength(1)
  })

  it('shows the days the host keeps when the creator had chosen more', async () => {
    const t = team()
    expect((await t.call('POST', '/v1/settings/limits', { historyDays: 90 })).body.historyDays).toBe(90)
    const later = teamServer({ pool: t.pool, adminTokens: [OWNER], historyDays: 60 })
    const r: Response = await later.fetch(new Request('https://team.test/v1/settings/limits', { headers: { authorization: `Bearer ${OWNER}` } }), { address: '192.0.2.1' })
    expect(await r.json()).toMatchObject({ historyDays: 60, hostHistoryDays: 60 })
  })
})
