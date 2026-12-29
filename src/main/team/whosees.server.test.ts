// @vitest-environment node
// A host that says which repositories each person sees (`reposOf`, docs/hosting.md). Lior first sees the shop and the vault,
// then only the shop: from there on nothing about the vault reaches Lior, and nothing about it is taken from Lior.
import { randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
// @ts-expect-error: the server is plain JavaScript
import { teamServer } from '../../../server/core.mjs'
// @ts-expect-error: the server is plain JavaScript
import { d1 } from '../../../server/d1.mjs'
// @ts-expect-error: a test helper in plain JavaScript
import { openD1 } from '../../../scripts/team-test/d1.mjs'
import { acceptsRepo } from './lock'
import { join } from './test/join'

const OWNER = 'o'.repeat(40)
const SHOP = 'github.com/acme/shop'
const VAULT = 'github.com/acme/vault'
/** In every text about the vault, and in none about anything else. */
const HIDDEN = /vault|falcon|VLT-/i
const NO_ACCESS = 'you have no access to github.com/acme/vault in this team; ask one of its admins'

/** What each route is about. A new one has to be put in a list here, so nobody forgets to ask who may see it. */
const ABOUT = {
  /** One repository's work: cut to what the person sees. */
  repository: [
    'PUT /v1/work', 'GET /v1/board', 'POST /v1/lessons/give', 'GET /v1/review-asks', 'POST /v1/review-asks', 'GET /v1/queues', 'POST /v1/queues',
    'POST /v1/queues/claim', 'POST /v1/queues/reply', 'GET /v1/repos', 'GET /v1/context', 'POST /v1/context', 'GET /v1/tools', 'POST /v1/tools',
    'GET /v1/learnings', 'POST /v1/learnings', 'POST /v1/learnings/decide', 'POST /v1/erase', 'GET /v1/decisions', 'POST /v1/decisions', 'GET /v1/presence',
    'PUT /v1/presence', 'GET /v1/claims', 'GET /v1/events'
  ],
  /** The whole team's, on purpose. */
  team: ['GET /v1/teammates', 'GET /v1/savers', 'GET /v1/skills', 'POST /v1/skills', 'GET /v1/whoami'],
  /** Only what the person made, holds or was given. */
  own: [
    'DELETE /v1/work/tokens', 'POST /v1/board/link', 'POST /v1/board/session', 'POST /v1/lessons/mark', 'POST /v1/review-asks/done', 'POST /v1/agent-token',
    'POST /v1/queues/remove', 'GET /v1/agents', 'PUT /v1/agents', 'POST /v1/agents/remove', 'GET /v1/profiles', 'PUT /v1/profiles', 'POST /v1/profiles/remove',
    'POST /v1/context/remove', 'POST /v1/skills/remove', 'POST /v1/tools/remove', 'POST /v1/session', 'DELETE /v1/session', 'DELETE /v1/presence', 'POST /v1/claims/release'
  ],
  /** Asking for help: cut by repository too, but only the web page's sign-in reaches these, so help.server.test.ts checks them. */
  page: ['GET /v1/web/passkeys', 'POST /v1/web/passkeys/options', 'POST /v1/web/passkeys', 'POST /v1/web/passkeys/remove', 'GET /v1/help', 'POST /v1/help/skill', 'POST /v1/help/choose', 'POST /v1/help/offer', 'POST /v1/help/app', 'POST /v1/help/app/remove', 'POST /v1/help/notify', 'POST /v1/help/notify/off', 'POST /v1/help/settings', 'POST /v1/help/open', 'POST /v1/help/approve', 'POST /v1/help/cancel'],
  /** Refused to everybody else. */
  admin: [
    'POST /v1/feed-token', 'DELETE /v1/feed-token', 'POST /v1/repos', 'POST /v1/repos/remove', 'POST /v1/savers', 'POST /v1/context/decide', 'POST /v1/skills/decide',
    'POST /v1/tools/decide', 'GET /v1/versions', 'POST /v1/versions/restore', 'POST /v1/settings/review', 'GET /v1/settings/limits', 'POST /v1/settings/limits', 'GET /v1/members', 'POST /v1/members',
    'POST /v1/members/invite', 'POST /v1/members/revoke', 'POST /v1/members/role', 'POST /v1/members/erase'
  ]
}
/** The same for what an agent can call. */
const TOOLS = {
  repository: ['list_projects', 'list_sessions', 'start_session', 'update_session', 'team_lessons', 'save_lesson'],
  team: ['team_info'],
  own: ['end_session', 'mark_lesson', 'list_helpers', 'help_review', 'ask_for_help', 'help_inbox', 'offer_help', 'choose_helper', 'help_task', 'submit_report', 'cancel_help'],
  admin: ['invite_member', 'remove_member']
}
/** What a route needs in its address to answer with anything: the vault by name, and everything there is. */
const ASKED: Record<string, string[]> = {
  '/v1/learnings': [`?repo=${VAULT}&review=1`, '?all=1&review=1'],
  '/v1/decisions': [`?repo=${VAULT}`, '?all=1'],
  '/v1/presence': [`?repo=${VAULT}`, '?all=1'],
  '/v1/events': ['', '?ticket=VLT-1']
}

type Who = { id?: string; name: string; role: string }
type Tool = { isError?: boolean; content: { text: string }[]; structuredContent: Record<string, unknown> }

function team(options: object = {}) {
  /** What each person sees, by their id. Nobody named here is limited. */
  const sees = new Map<string, string[]>()
  const reposOf = vi.fn(async (who: Who): Promise<unknown> => sees.get(who.id ?? '') ?? null)
  const server = teamServer({ pool: d1(openD1()), adminTokens: [OWNER], reposOf, ...options })
  const call = async (method: string, path: string, body?: unknown, token = OWNER) => {
    const init = { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { authorization: `Bearer ${token}` } }
    const r: Response = await server.fetch(new Request(`https://team.test${path}`, init), { address: '192.0.2.1' })
    return { status: r.status, body: await r.json() }
  }
  const tool = async (token: string, name: string, args: object = {}): Promise<Tool> =>
    (await call('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, token)).body.result
  const member = async (name: string) => {
    const { id, token } = (await call('POST', '/v1/members', { name })).body
    return { id: id as string, name, token: await join(server, token) }
  }
  /** Everything one person can read, by route. */
  const reads = async (token: string, routes = [...ABOUT.repository, ...ABOUT.team, ...ABOUT.own]) => {
    const out: Record<string, string> = {}
    for (const route of routes.filter((r) => r.startsWith('GET '))) {
      const path = route.slice(4)
      for (const query of ASKED[path] ?? ['']) out[path + query] = JSON.stringify(await call('GET', path + query, undefined, token))
    }
    return out
  }
  return { server, sees, reposOf, call, tool, member, reads }
}

const session = (id: string, repo: string, user: string, tickets: string[], text: string) =>
  ({ id, repo, user, machine: `${text} mac`, title: `${text} title`, branch: `${text}-branch`, agent: 'claude', status: 'waiting', reason: 'question', tickets, ttlMinutes: 60 })
const lesson = (repo: string, text: string, more: object = {}) =>
  ({ id: randomUUID(), repo, text, author: `${text} author`, session: `${text} session`, agent: 'claude', createdAt: new Date().toISOString(), ...more })
const queue = (repo: string, text: string, members: string[]) =>
  ({ name: `${text} plan`, repo, members, started: true, tasks: [{ id: 't1', title: `${text} task`, prompt: `do the ${text} work`, agent: 'claude' }] })

/** The same kinds of things about both repositories, written while everybody saw both. */
async function filled(options: object = {}) {
  const t = team(options)
  const { call, member } = t
  const lior = await member('Lior')
  const dana = await member('Dana')
  const ids: Record<string, string> = {}
  for (const [repo, text, ticket] of [[SHOP, 'corner', 'SHP-1'], [VAULT, 'falcon', 'VLT-1']]) {
    const made = async (method: string, path: string, body: unknown, token?: string) => {
      const r = await call(method, path, body, token)
      expect(r.status, `${method} ${path}: ${JSON.stringify(r.body)}`).toBe(200)
      return r.body
    }
    await made('POST', '/v1/repos', { pattern: repo })
    await made('PUT', '/v1/presence', [session(`${text}-1`, repo, `${text} person`, [ticket], text)])
    await made('PUT', '/v1/work', [{ id: `${text}-1`, repo, user: `${text} person`, agent: 'claude', tickets: [ticket], pr: { number: 7, state: 'open', checks: 'pass' }, tokens: { [`${text}-model`]: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 } } }])
    const saved = lesson(repo, text)
    const waiting = lesson(repo, `${text} idea`, { status: 'suggested' })
    await made('POST', '/v1/learnings', saved)
    await made('POST', '/v1/learnings', waiting)
    await made('POST', '/v1/decisions', { id: randomUUID(), repo, kind: 'decision', subject: `${text} subject`, text, actor: `${text} person`, by: 'person', at: new Date().toISOString() })
    await made('POST', '/v1/tools', { type: 'note', name: `${text}-note`, content: text, description: text, repoKey: repo, repoName: text })
    await made('POST', '/v1/context', { scope: repo, mode: 'extend', prompt: text, files: [{ name: `${text}.md`, content: text }] })
    ids[`${text} queue`] = (await made('POST', '/v1/queues', queue(repo, text, [lior.id]))).id
    await made('POST', '/v1/review-asks', { to: lior.id, repo, pr: `https://${repo}/pull/7`, title: text }, dana.token)
    ids[text] = saved.id
    ids[`${text} idea`] = waiting.id
  }
  await call('POST', '/v1/context', { scope: 'team', mode: 'extend', prompt: 'for everyone', files: [] })
  t.reposOf.mockClear()
  return { ...t, lior, dana, ids }
}

describe('who sees which repository', () => {
  it('is decided for every route and tool there is', async () => {
    const { server, call } = team()
    expect(server.routes.map((r: { method: string; path: string }) => `${r.method} ${r.path}`).sort()).toEqual(Object.values(ABOUT).flat().sort())
    const { result } = (await call('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' })).body
    expect(result.tools.map((x: { name: string }) => x.name).sort()).toEqual(Object.values(TOOLS).flat().sort())
  })

  it('leaves out everything about a repository somebody does not see', async () => {
    const t = await filled()
    // Lior sees both: the vault is in every answer, so the check below looks for something that is there.
    for (const [path, answer] of Object.entries(await t.reads(t.lior.token, ABOUT.repository))) expect(answer, path).toMatch(HIDDEN)
    for (const name of ['list_projects', 'list_sessions']) expect(JSON.stringify(await t.tool(t.lior.token, name)), name).toMatch(HIDDEN)

    t.sees.set(t.lior.id, [SHOP])
    const agent = (await t.call('POST', '/v1/agent-token', {}, t.lior.token)).body.token
    const { code } = (await t.call('POST', '/v1/board/link', {}, t.lior.token)).body
    const board = (await t.call('POST', '/v1/board/session', undefined, code)).body.token
    for (const [path, answer] of Object.entries(await t.reads(t.lior.token))) {
      expect(answer, path).not.toMatch(HIDDEN)
      expect(answer, path).toMatch(/^\{"status":200,/)
      // What is about the shop is all still there.
      if (ABOUT.repository.includes(`GET ${path.split('?')[0]}`) && !path.includes(VAULT) && !path.includes('VLT-1')) expect(answer, path).toMatch(/corner|acme\/shop/)
    }
    for (const token of [t.lior.token, agent])
      for (const name of ['team_info', 'list_projects', 'list_sessions']) expect(JSON.stringify(await t.tool(token, name)), name).not.toMatch(HIDDEN)
    expect(JSON.stringify(await t.call('GET', '/v1/claims', undefined, agent))).toMatch(/SHP-1(?!.*VLT-1)/)
    for (const path of ['/v1/board', '/v1/events']) expect(JSON.stringify(await t.call('GET', path, undefined, board)), path).toMatch(/SHP-1(?!.*VLT-1)/)

    // Dana is not limited, and an admin never is.
    for (const token of [t.dana.token, OWNER]) expect((await t.reads(token, ['GET /v1/presence']))['/v1/presence?all=1']).toMatch(HIDDEN)
  })

  it('refuses what somebody sends about a repository they do not see, and keeps nothing of it', async () => {
    const t = await filled()
    await t.call('POST', '/v1/settings/review', { reviewBy: 'members' })
    const mine = (await t.tool(t.lior.token, 'start_session', { repo: VAULT, title: 'x', ticket: 'VLT-2' })).structuredContent as { session_id: string }
    t.sees.set(t.lior.id, [SHOP])
    const agent = (await t.call('POST', '/v1/agent-token', {}, t.lior.token)).body.token
    const everything = () => t.reads(OWNER, [...ABOUT.repository, 'GET /v1/versions'])
    const before = await everything()

    const work = { id: 'l1', repo: VAULT, user: 'Lior', agent: 'claude', tickets: ['VLT-3'] }
    const refused: [string, string, unknown][] = [
      ['PUT', '/v1/presence', [session('l2', SHOP, 'Lior', ['SHP-2'], 'ok'), session('l1', VAULT, 'Lior', ['VLT-3'], 'no')]],
      ['PUT', '/v1/work', [work]],
      ['POST', '/v1/lessons/give', { session: 'l1', repo: VAULT, ticket: 'VLT-1' }],
      ['POST', '/v1/learnings', lesson(VAULT, 'no')],
      ['POST', '/v1/learnings', lesson(SHOP, 'no', { repos: [SHOP, VAULT] })],
      ['POST', '/v1/learnings/decide', { id: t.ids['corner idea'], action: 'approve', meta: { repos: [VAULT] } }],
      ['POST', '/v1/decisions', { id: randomUUID(), repo: VAULT, kind: 'decision', subject: 's', text: 't', by: 'person', at: new Date().toISOString() }],
      ['POST', '/v1/tools', { type: 'note', name: 'n', content: 'c', description: 'd', repoKey: VAULT, repoName: 'v' }],
      ['POST', '/v1/context', { scope: VAULT, mode: 'extend', prompt: 'p', files: [] }],
      ['POST', '/v1/queues', queue(VAULT, 'no', [])],
      ['POST', '/v1/review-asks', { to: t.dana.id, repo: VAULT, pr: `https://${VAULT}/pull/1`, title: 't' }]
    ]
    for (const [method, path, body] of refused) expect(await t.call(method, path, body, t.lior.token), path).toEqual({ status: 403, body: { error: NO_ACCESS } })
    for (const [method, path, body] of refused.slice(0, 3)) expect(await t.call(method, path, body, agent), path).toEqual({ status: 403, body: { error: NO_ACCESS } })

    // By id, a thing about the vault is one that is not there.
    const id = t.ids['falcon queue']
    expect((await t.call('POST', '/v1/queues/claim', { id, task: 't1' }, t.lior.token)).status).toBe(404)
    expect((await t.call('POST', '/v1/queues/reply', { id, answer: 'approved', hash: 'h', tasks: {}, reports: {} }, t.lior.token)).status).toBe(404)
    for (const action of ['approve', 'reject']) expect((await t.call('POST', '/v1/learnings/decide', { id: t.ids['falcon idea'], action }, t.lior.token)).status).toBe(404)

    for (const [name, args] of [['start_session', { repo: VAULT, title: 'x' }], ['save_lesson', { repo: VAULT, text: 'x' }], ['team_lessons', { repo: VAULT }], ['update_session', { session_id: mine.session_id, title: 'x' }]] as const)
      expect(await t.tool(agent, name, args), name).toMatchObject({ isError: true, content: [{ text: `Refused: ${NO_ACCESS}.` }] })
    expect(await t.tool(agent, 'list_sessions', { repo: VAULT })).toMatchObject({ structuredContent: { sessions: [] } })
    expect(await everything()).toEqual(before)

    // Ending what they started, and everything about the shop, still works.
    expect((await t.tool(agent, 'end_session', { session_id: mine.session_id })).isError).toBeUndefined()
    expect((await t.tool(agent, 'start_session', { repo: SHOP, title: 'x', ticket: 'SHP-2' })).isError).toBeUndefined()
    expect((await t.call('POST', '/v1/learnings/decide', { id: t.ids['corner idea'], action: 'approve' }, t.lior.token)).status).toBe(200)
  })

  it('asks for a decision on a shared lesson only from somebody who sees all it is for', async () => {
    const t = await filled()
    await t.call('POST', '/v1/settings/review', { reviewBy: 'members' })
    const shared = lesson(SHOP, 'both', { status: 'suggested', repos: [SHOP, VAULT] })
    await t.call('POST', '/v1/learnings', shared)
    t.sees.set(t.lior.id, [SHOP])
    const refused = await t.call('POST', '/v1/learnings/decide', { id: shared.id, action: 'approve' }, t.lior.token)
    expect(refused).toEqual({ status: 403, body: { error: 'this lesson is also for a repository you have no access to in this team; ask one of its admins to decide' } })
    expect((await t.call('POST', '/v1/learnings/decide', { id: shared.id, action: 'approve' }, t.dana.token)).status).toBe(200)
  })

  it.each([
    ['kept with a repository they see', SHOP, [VAULT], undefined],
    ['kept with one they do not', VAULT, [SHOP, VAULT], [SHOP]]
  ])('names only the repositories they see in a lesson for several, %s', async (_which, repo, repos, left) => {
    const t = await filled()
    const shared = lesson(repo, 'both', { repos })
    await t.call('POST', '/v1/learnings', shared)
    const agent = (await t.call('POST', '/v1/agent-token', {}, t.lior.token)).body.token
    const ticket = { repo: SHOP, ticket: 'SHP-1' }
    /** Every way to read it from the shop, for one person and their agent. */
    const answers = async () => ({
      asked: (await t.call('GET', `/v1/learnings?repo=${SHOP}`, undefined, t.lior.token)).body,
      given: (await t.call('POST', '/v1/lessons/give', { session: 'l1', ...ticket }, t.lior.token)).body.lessons,
      again: (await t.call('POST', '/v1/lessons/give', { session: 'l1', ...ticket }, t.lior.token)).body.lessons,
      tool: (await t.tool(agent, 'team_lessons', { repo: SHOP })).structuredContent.lessons,
      started: (await t.tool(agent, 'start_session', { ...ticket, title: 'x' })).structuredContent.lessons
    } as Record<string, { text: string; repo?: string; repos?: string[] }[]>)
    const find = (rows: { text: string }[]) => rows.find((l) => l.text === 'both')
    for (const [how, rows] of Object.entries(await answers())) expect(find(rows), how).toMatchObject({ repos })
    t.sees.set(t.lior.id, [SHOP])
    for (const [how, rows] of Object.entries(await answers())) {
      expect(find(rows), how).toMatchObject({ text: 'both' })
      expect((find(rows) as { repos?: string[] }).repos, how).toEqual(left)
      expect(JSON.stringify(rows), how).not.toMatch(HIDDEN)
    }
    expect(find((await answers()).asked)).toMatchObject({ repo: SHOP })
    const all = (await t.call('GET', '/v1/learnings?all=1&review=1', undefined, t.lior.token)).body as { repo: string }[]
    expect(new Set(all.map((l) => l.repo))).toEqual(new Set([SHOP]))
    expect(JSON.stringify(all)).not.toMatch(HIDDEN)
    // Somebody who sees both reads both.
    expect(find((await t.call('GET', `/v1/learnings?repo=${SHOP}`, undefined, t.dana.token)).body)).toMatchObject({ repo, repos })
  })

  it('neither gives again nor lets them mark a lesson from a repository they no longer see', async () => {
    const t = await filled()
    const give = async (repo: string) => (await t.call('POST', '/v1/lessons/give', { session: 'l1', repo, ticket: 'BIG-1' }, t.lior.token)).body.lessons.map((l: { text: string }) => l.text)
    const mark = async (more: object) => (await t.call('POST', '/v1/lessons/mark', { lesson: t.ids.falcon, mark: 'helped', ...more }, t.lior.token)).status
    expect(await give(VAULT)).toEqual(['falcon'])
    expect(await mark({ session: 'l1' })).toBe(200)
    const marks = async () => JSON.stringify((await t.call('GET', '/v1/events')).body.events.filter((e: { type: string }) => e.type === 'lesson.marked'))
    const before = await marks()
    t.sees.set(t.lior.id, [SHOP])
    // The same session and ticket, now in the shop.
    expect(await give(SHOP)).toEqual(['corner'])
    expect(await give(SHOP)).toEqual(['corner'])
    expect([await mark({ session: 'l1' }), await mark({})]).toEqual([404, 404])
    expect(await marks()).toBe(before)
    expect((await t.call('POST', '/v1/lessons/mark', { lesson: t.ids.corner, mark: 'helped', session: 'l1' }, t.lior.token)).status).toBe(200)
  })

  it('hides a plan from the one who made it when they no longer see its repository', async () => {
    const t = await filled()
    const { id } = (await t.call('POST', '/v1/queues', queue(VAULT, 'falcon', [t.dana.id]), t.lior.token)).body
    const listed = async (token: string) => (await t.call('GET', '/v1/queues', undefined, token)).body.queues.map((q: { id: string }) => q.id)
    expect(await listed(t.lior.token)).toContain(id)
    t.sees.set(t.lior.id, [SHOP])
    expect(await listed(t.lior.token)).toEqual([t.ids['corner queue']])
    // Moving it to a repository they see does not bring it back, and its tasks are not theirs to take.
    expect((await t.call('POST', '/v1/queues', { ...queue(SHOP, 'corner', [t.dana.id]), id }, t.lior.token)).status).toBe(404)
    expect((await t.call('POST', '/v1/queues/claim', { id, task: 't1' }, t.lior.token)).status).toBe(404)
    expect((await t.call('GET', '/v1/queues', undefined, t.dana.token)).body.queues).toMatchObject([{ id, repo: VAULT, name: 'falcon plan', claims: {} }])
    // Deleting what they made still works.
    await t.call('POST', '/v1/queues/remove', { id }, t.lior.token)
    expect(await listed(t.dana.token)).toEqual([])
  })

  it('keeps no approval, report or claim when a plan moves to another repository', async () => {
    const t = await filled()
    const plan = { ...queue(VAULT, 'falcon', [t.dana.id, 'admin']), share: true }
    const { id } = (await t.call('POST', '/v1/queues', plan, t.lior.token)).body
    await t.call('POST', '/v1/queues/reply', { id, answer: 'declined' })
    const reports = { t1: 'what the falcon work came to' }
    await t.call('POST', '/v1/queues/reply', { id, answer: 'approved', hash: 'h', tasks: { t1: 'done' }, reports }, t.dana.token)
    expect((await t.call('POST', '/v1/queues/claim', { id, task: 't1' }, t.dana.token)).body).toEqual({ won: true })
    const own = async () => (await t.call('GET', '/v1/queues', undefined, t.lior.token)).body.queues.find((q: { id: string }) => q.id === id)
    // Only the one who made it changes it. Another edit of theirs keeps what people answered.
    expect((await t.call('POST', '/v1/queues', { ...plan, id }, t.dana.token)).status).toBe(404)
    await t.call('POST', '/v1/queues', { ...plan, name: 'falcon plan 2', id }, t.lior.token)
    expect(await own()).toMatchObject({ name: 'falcon plan 2', claims: { t1: t.dana.id }, replies: expect.arrayContaining([expect.objectContaining({ member: t.dana.id, reports })]) })
    await t.call('POST', '/v1/queues', { ...queue(SHOP, 'corner', [t.dana.id, 'admin']), share: true, id }, t.lior.token)
    // Who declined stays out until they say otherwise.
    expect(await own()).toEqual(expect.objectContaining({ repo: SHOP, claims: {}, replies: [expect.objectContaining({ member: 'admin', answer: 'declined', reports: {} })] }))
  })

  it('tells who asks for a review that the one asked cannot see it', async () => {
    const t = await filled()
    t.sees.set(t.lior.id, [SHOP])
    const ask = { to: t.lior.id, repo: VAULT, pr: `https://${VAULT}/pull/2`, title: 't' }
    expect(await t.call('POST', '/v1/review-asks', ask, t.dana.token)).toEqual({ status: 403, body: { error: `Lior has no access to ${VAULT} in this team` } })
    expect((await t.call('POST', '/v1/review-asks', { ...ask, repo: SHOP, pr: `https://${SHOP}/pull/2` }, t.dana.token)).status).toBe(200)
    // The creator is asked about nothing: they see everything.
    expect((await t.call('POST', '/v1/review-asks', { ...ask, to: 'admin' }, t.dana.token)).status).toBe(200)
  })

  it('shows only their part of a ticket worked on in two repositories, and no name from the other', async () => {
    const t = await filled()
    // Dana starts on it in the vault and holds it; somebody else works on it in the shop.
    await t.call('PUT', '/v1/presence', [session('two-vault', VAULT, 'Dana', ['TWO-1'], 'falcon')], t.dana.token)
    await t.call('PUT', '/v1/presence', [session('two-shop', SHOP, 'Shop person', ['TWO-1'], 'corner')])
    const card = async () => (await t.call('GET', '/v1/board', undefined, t.lior.token)).body.tickets.find((x: { ticket: string }) => x.ticket === 'TWO-1')
    expect(await card()).toMatchObject({ holder: { user: 'Dana' }, sessions: [{ user: 'Dana' }, { user: 'Shop person' }] })
    t.sees.set(t.lior.id, [SHOP])
    expect(await card()).toMatchObject({ repo: SHOP, holder: null, sessions: [{ user: 'Shop person' }] })
    expect((await card()).sessions).toHaveLength(1)
    const started = await t.tool(t.lior.token, 'start_session', { repo: SHOP, title: 'x', ticket: 'TWO-1' })
    expect(started.structuredContent).toMatchObject({ held_by: 'someone on another project' })
    expect(started.content[0].text).toContain('someone on another project already has TWO-1')
    const omer = await t.member('Omer')
    expect((await t.tool(omer.token, 'start_session', { repo: SHOP, title: 'x', ticket: 'TWO-1' })).structuredContent).toMatchObject({ held_by: 'Dana' })
  })

  it('asks the database the same whoever reads: what somebody sees is only ever a value', async () => {
    const pool = d1(openD1())
    const t = await filled({ pool })
    const query = vi.spyOn(pool, 'query')
    /** Every query text it takes to answer all of this for one person. */
    const texts = async (token: string) => {
      query.mockClear()
      for (const path of ['/v1/learnings?all=1', '/v1/learnings?all=1&review=1', '/v1/decisions?all=1', '/v1/presence?all=1', `/v1/presence?repo=${SHOP}`, '/v1/board'])
        expect((await t.call('GET', path, undefined, token)).status, path).toBe(200)
      for (const [name, args] of [['list_projects', {}], ['list_sessions', {}], ['list_sessions', { repo: SHOP }]] as const) expect((await t.tool(token, name, args)).isError, name).toBeUndefined()
      await t.call('POST', '/v1/lessons/mark', { lesson: t.ids.corner, mark: 'helped' }, token)
      return new Set((query.mock.calls as unknown as [string][]).map(([text]) => text).filter((text) => text.includes('unnest(')))
    }
    const everything = await texts(t.lior.token)
    expect(everything.size).toBe(12)
    for (const rules of [[SHOP], ['github.com/acme/*', 'gitlab.com/other/my_site'], []]) {
      t.sees.set(t.lior.id, rules)
      expect(await texts(t.lior.token)).toEqual(everything)
    }
  })

  it('takes an empty list as no repository at all, which the app understands too', async () => {
    const t = await filled()
    t.sees.set(t.lior.id, [])
    for (const [path, answer] of Object.entries(await t.reads(t.lior.token))) expect(answer, path).not.toMatch(/vault|falcon|VLT-|corner|acme\/shop|SHP-/i)
    const { rules } = (await t.call('GET', '/v1/repos', undefined, t.lior.token)).body
    for (const key of [SHOP, 'local/shop', 'none yet', 'None yet']) expect(acceptsRepo(rules, key), key).toBe(false)
    // The team's own instructions are for everybody in it.
    expect((await t.call('GET', '/v1/context', undefined, t.lior.token)).body).toMatchObject([{ scope: 'team' }])
  })

  it('gives the app the team’s list cut to theirs', async () => {
    const t = team()
    const lior = await t.member('Lior')
    const rules = async () => (await t.call('GET', '/v1/repos', undefined, lior.token)).body.rules
    expect(await rules()).toEqual([]) // any, as before
    t.sees.set(lior.id, ['github.com/acme/*', 'github.com/other/site'])
    expect(await rules()).toEqual(['github.com/acme/*', 'github.com/other/site'])
    await t.call('POST', '/v1/repos', { pattern: SHOP })
    expect(await rules()).toEqual([SHOP])
    expect((await t.call('GET', '/v1/repos')).body.rules).toEqual([SHOP])
  })

  it('fills a page with what the person sees, however much there is that they do not', async () => {
    const t = team()
    const lior = await t.member('Lior')
    // Last in both lists: the oldest, on the repository that sorts last. The others alone are more than either list holds.
    const mine = 'gitlab.com/zeta/last'
    await t.call('PUT', '/v1/presence', [session('mine', mine, 'x', [], 'x')])
    const others = Array.from({ length: 510 }, (_, i) => session(`other-${i}`, `github.com/acme/r${i % 210}`, 'x', [], 'x'))
    for (const part of [others.slice(0, 255), others.slice(255)]) await t.call('PUT', '/v1/presence', part)
    for (const [name, key] of [['list_sessions', 'sessions'], ['list_projects', 'projects']]) {
      const seen = async () => (await t.tool(lior.token, name)).structuredContent[key] as { repo: string }[]
      t.sees.delete(lior.id)
      expect((await seen()).map((x) => x.repo), name).not.toContain(mine)
      t.sees.set(lior.id, [mine])
      expect(await seen(), name).toMatchObject([{ repo: mine }])
    }
  })
})

describe('a repository the team no longer accepts', () => {
  it('is left out for everybody, admins too', async () => {
    const t = await filled()
    const lists = ['GET /v1/board', 'GET /v1/context', 'GET /v1/learnings', 'GET /v1/decisions', 'GET /v1/presence', 'GET /v1/claims', 'GET /v1/events']
    const answers = async () => [...Object.values(await t.reads(OWNER, lists)), ...(await Promise.all(['list_projects', 'list_sessions'].map((name) => t.tool(OWNER, name)))).map((x) => JSON.stringify(x))]
    for (const answer of await answers()) expect(answer).toMatch(HIDDEN)
    await t.call('POST', '/v1/repos/remove', { pattern: VAULT })
    for (const answer of await answers()) expect(answer).not.toMatch(HIDDEN)
  })

  it('is left out of a ticket that is worked on in another one too', async () => {
    const t = await filled()
    // The one the team drops comes first, and its person holds the ticket.
    for (const [who, repo, token] of [['Dana', VAULT, t.dana.token], ['Lior', SHOP, t.lior.token]] as const) {
      const about = { id: `two-${who}`, repo, agent: 'claude', tickets: ['TWO-1'] }
      await t.call('PUT', '/v1/presence', [{ ...session(about.id, repo, who, about.tickets, 'x') }], token)
      await t.call('PUT', '/v1/work', [{ ...about, user: who, pr: { number: who.length, state: 'open', checks: 'pass' } }], token)
    }
    const card = async () => (await t.call('GET', '/v1/board')).body.tickets.find((x: { ticket: string }) => x.ticket === 'TWO-1')
    expect((await card()).sessions.map((x: { user: string }) => x.user).sort()).toEqual(['Dana', 'Lior'])
    await t.call('POST', '/v1/repos/remove', { pattern: VAULT })
    expect(await card()).toMatchObject({ repo: SHOP, holder: null })
    expect((await card()).sessions.map((x: { user: string }) => x.user)).toEqual(['Lior'])
    await t.call('POST', '/v1/repos', { pattern: VAULT })
    await t.call('POST', '/v1/repos/remove', { pattern: SHOP })
    expect(await card()).toMatchObject({ repo: VAULT, holder: { user: 'Dana' }, sessions: [{ user: 'Dana' }] })
  })
})

describe('what a host answers', () => {
  it('is asked for once a request, about the person behind the token, and never with the token’s hash', async () => {
    const t = await filled()
    const omer = await t.member('Omer')
    await t.call('POST', '/v1/members/role', { id: omer.id, role: 'admin' })
    const agent = (await t.call('POST', '/v1/agent-token', {}, omer.token)).body.token
    const creators = (await t.call('POST', '/v1/agent-token', {})).body.token
    const feed = (await t.call('POST', '/v1/feed-token', {}, omer.token)).body.token
    const { code } = (await t.call('POST', '/v1/board/link', {})).body
    const board = (await t.call('POST', '/v1/board/session', undefined, code)).body.token
    t.reposOf.mockClear()

    // Admins are not asked about, the creator included.
    for (const token of [OWNER, omer.token]) await t.call('GET', '/v1/board', undefined, token)
    expect(t.reposOf).not.toHaveBeenCalled()

    await t.call('GET', '/v1/board', undefined, t.lior.token)
    const all = ['list_projects', 'list_sessions', 'team_info'].map((name, id) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: {} } }))
    expect((await t.call('POST', '/mcp', all, agent)).body).toHaveLength(3)
    await t.call('GET', '/v1/events', undefined, feed)
    await t.call('GET', '/v1/claims', undefined, creators)
    await t.call('GET', '/v1/board', undefined, board)
    const asked = t.reposOf.mock.calls.map(([who]) => who)
    // What an admin's agent and feed may do is a member's, so the host has to look at who it is.
    expect(asked).toEqual([
      { role: 'member', id: t.lior.id, name: 'Lior' },
      { role: 'member', id: omer.id, name: 'Omer', agent: true },
      { role: 'member', id: omer.id, name: 'Omer', feed: true },
      { role: 'member', name: expect.any(String), agent: true },
      { role: 'member', name: expect.any(String), board: true }
    ].map((who) => expect.objectContaining(who)))
    for (const who of asked.slice(-2)) expect(who).not.toHaveProperty('id') // the creator is no member
    expect(JSON.stringify(asked)).not.toMatch(/hash/i)
  })

  it.each([
    ['nothing', undefined],
    ['one repository that is not in a list', SHOP],
    ['something that is no repository', [SHOP, 'shop']],
    ['a repository that is not text', [null]]
  ])('is an error when it is %s, never every repository', async (_what, answer) => {
    const onError = vi.fn()
    const t = await filled({ onError })
    t.reposOf.mockImplementation(async () => answer)
    for (const path of ['/v1/learnings?all=1', '/v1/board', '/v1/repos', '/v1/context', '/v1/queues']) expect(await t.call('GET', path, undefined, t.lior.token), path).toEqual({ status: 500, body: { error: 'internal error' } })
    expect((await t.call('PUT', '/v1/presence', [session('l1', SHOP, 'Lior', [], 'x')], t.lior.token)).status).toBe(500)
    expect(onError.mock.calls.every(([e]) => e.message.startsWith('reposOf answers null'))).toBe(true)
  })

  it('that fails lets nobody see anything, and is asked again the next time', async () => {
    const onError = vi.fn()
    const t = await filled({ onError })
    t.reposOf.mockRejectedValueOnce(new Error('the directory is down'))
    expect((await t.call('GET', '/v1/tools', undefined, t.lior.token)).status).toBe(500)
    expect(onError).toHaveBeenCalledWith(new Error('the directory is down'))
    expect((await t.call('GET', '/v1/tools', undefined, t.lior.token)).status).toBe(200)
  })

  it('is asked for again after 5 seconds when the host runs the routes itself as one person', async () => {
    const t = await filled()
    const route = t.server.routes.find((r: { path: string }) => r.path === '/v1/claims')
    const who = { role: 'member', id: t.lior.id, name: 'Lior' }
    const tickets = async () => (await route.run({}, new URL('https://team.test/v1/claims'), who)).map((c: { ticket: string }) => c.ticket)
    expect(await tickets()).toEqual(['SHP-1', 'VLT-1'])
    t.sees.set(t.lior.id, [SHOP])
    const now = Date.now()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 6_000)
    expect(await tickets()).toEqual(['SHP-1'])
    expect(t.reposOf).toHaveBeenCalledTimes(2)
    // A host that could not say is asked again at once.
    clock.mockReturnValue(now + 12_000)
    t.reposOf.mockRejectedValueOnce(new Error('the directory is down'))
    await expect(tickets()).rejects.toThrow('the directory is down')
    expect(await tickets()).toEqual(['SHP-1'])
    clock.mockRestore()
  })
})

describe('claiming a ticket', () => {
  it('is not for an issue of a repository you do not see, and stays as before for every other', async () => {
    const t = team()
    const dana = await t.member('Dana')
    const lior = await t.member('Lior')
    t.sees.set(lior.id, [SHOP, 'github.com/acme/tools', 'ghe.acme.test/acme/*'])
    const on = (token: string, id: string, repo: string, tickets: string[]) =>
      t.call('PUT', '/v1/presence', [{ id, repo, user: 'x', machine: 'm', title: 't', branch: 'b', agent: 'claude', status: 'running', tickets }], token)
    const held = async () => ((await t.call('GET', '/v1/claims')).body as { ticket: string }[]).map((c) => c.ticket).sort()
    // Another repository they see, a Linear ticket, and an Enterprise issue from a session on that host.
    await on(lior.token, 's1', SHOP, ['acme/vault#1', 'acme/tools#2', 'VLT-3'])
    await on(lior.token, 's2', 'ghe.acme.test/acme/api', ['acme/api#4'])
    expect(await held()).toEqual(['VLT-3', 'acme/api#4', 'acme/tools#2'])
    const said = await t.tool(lior.token, 'start_session', { repo: SHOP, title: 'x', ticket: 'acme/vault#1' })
    expect(said.content[0].text).toContain('acme/vault#1 was not claimed')
    await t.tool(lior.token, 'update_session', { session_id: (said.structuredContent as { session_id: string }).session_id })
    expect(await held()).not.toContain('acme/vault#1')
    // So whoever does see it takes it, and Lior is told nothing about who.
    await on(dana.token, 's3', VAULT, ['acme/vault#1'])
    expect(await held()).toContain('acme/vault#1')
    const after = await t.tool(lior.token, 'start_session', { repo: SHOP, title: 'x', ticket: 'acme/vault#1' })
    expect(after.content[0].text).not.toContain('Dana')
  })
})
