import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
// @ts-expect-error: the team server is plain JavaScript
import { teamServer } from '../../../server/core.mjs'
// @ts-expect-error: the team server is plain JavaScript
import { d1, DOCUMENTS, renamed, TIMES, toSqlite } from '../../../server/d1.mjs'
// @ts-expect-error: the team server is plain JavaScript
import { migrations, openD1 } from '../../../scripts/team-test/d1.mjs'

const SERVER = join(import.meta.dirname, '../../../server')
const OWNER = 'owner-token-0123456789'

/** Every table in schema.sql with its columns and their types, later `add column` lines included. */
function postgresTables(): Record<string, Record<string, string>> {
  const sql = readFileSync(join(SERVER, 'schema.sql'), 'utf8').replace(/--.*$/gm, '')
  const tables: Record<string, Record<string, string>> = {}
  for (const [, name, columns] of sql.matchAll(/create table if not exists (\w+) \(([\s\S]*?)\n\);/g))
    tables[name] = Object.fromEntries([...columns.matchAll(/^ {2}(?!primary\b|unique\b|check\b|foreign\b)(\w+)\s+(\w+(?:\[\])?)/gm)].map((m) => [m[1], m[2]]))
  for (const [, table, column, type] of sql.matchAll(/alter table (\w+) add column if not exists (\w+)\s+(\w+(?:\[\])?)/g)) tables[table][column] = type
  return tables
}

const team = (options: object = {}, db = openD1()) => {
  const server = teamServer({ pool: d1(db), adminTokens: [OWNER], ...options })
  const call = async (method: string, path: string, body?: unknown, token = OWNER) => {
    const r: Response = await server.fetch(new Request(`https://team.test${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { authorization: `Bearer ${token}` } }), { address: '192.0.2.1' })
    return { status: r.status, body: await r.json() }
  }
  return { server, call, db }
}

describe('D1 storage', () => {
  it('has the same tables and columns as Postgres', async () => {
    const wanted = postgresTables()
    expect(Object.keys(wanted).length).toBeGreaterThan(15)
    const db = openD1()
    const { results } = await db.prepare("select t.name as t, c.name as c from sqlite_master t, pragma_table_info(t.name) c where t.type = 'table' and t.name not like 'sqlite_%'").all()
    const has: Record<string, string[]> = {}
    for (const { t, c } of results) (has[t] ??= []).push(c)
    const sorted = (o: Record<string, string[]>) => Object.fromEntries(Object.entries(o).sort().map(([k, v]) => [k, v.sort()]))
    expect(sorted(has)).toEqual(sorted(Object.fromEntries(Object.entries(wanted).map(([k, v]) => [k, Object.keys(v)]))))
  })

  it('can be given its tables again, after a run that stopped halfway', () => {
    const db = openD1()
    for (const sql of migrations()) expect(() => db.exec(sql)).not.toThrow()
  })

  it('reads every time as a date and every list and document as one', () => {
    const typed = (types: string[]) => Object.values(postgresTables()).flatMap((t) => Object.entries(t).filter(([, type]) => types.includes(type)).map(([name]) => name))
    expect(typed(['timestamptz']).filter((c) => !TIMES.has(c))).toEqual([])
    expect(typed(['jsonb', 'text[]', 'uuid[]']).filter((c) => !DOCUMENTS.has(c))).toEqual([])
    const plain = new Set(typed(['text', 'uuid', 'integer', 'boolean', 'bigint', 'bigserial']))
    expect([...TIMES, ...DOCUMENTS].filter((c) => plain.has(c))).toEqual([])
  })

  it('turns the queries into SQLite', () => {
    const now = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now'"
    expect(toSqlite('select id, count(*)::int as n from t where id > $1::uuid and a = any($2) and b is not distinct from $3')).toBe(
      'select id, count(*) as n from t where id > ?1 and a in (select value from json_each(?2)) and b is not distinct from ?3'
    )
    expect(toSqlite("update t set at = now() where at < now() - interval '24 hours'")).toBe(`update t set at = ${now}) where at < ${now}, '-24 hours')`)
    expect(toSqlite("select now() + $1 * interval '1 second', least($2::timestamptz, now())")).toBe(`select ${now}, ?1 || ' seconds'), min(?2, ${now}))`)
    expect(toSqlite('select id from t where id = $1 for update')).toBe('select id from t where id = ?1')
  })

  it('refuses what only Postgres does, rather than failing on a team', () => {
    for (const sql of ["select * from t where a ilike 'x'", 'select left(a, 3) from t', "select now() - make_interval(mins => $1)", "select a::numeric from t", "select interval '1 week'"]) expect(() => toSqlite(sql)).toThrow(/not something both databases do/)
  })

  it('keeps some tables under other names, for a database that has its own', async () => {
    const tables = { agent_tokens: 'deck_tokens', members: 'deck_members' }
    const db = openD1(':memory:', (sql: string) => renamed(sql, tables))
    const server = teamServer({ pool: d1(db, { tables }), adminTokens: [OWNER] })
    const call = async (path: string, token: string, body?: object) => {
      const r: Response = await server.fetch(new Request(`https://team.test${path}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { authorization: `Bearer ${token}` } }))
      return { status: r.status, body: await r.json() }
    }
    const { token } = (await call('/v1/members', OWNER, { name: 'Rowan' })).body
    const agent = (await call('/v1/agent-token', token, {})).body.token
    expect((await call('/v1/whoami', token)).body.name).toBe('Rowan')
    expect((await call('/v1/claims', agent)).status).toBe(200)
    const { results } = await db.prepare("select name from sqlite_master where type = 'table'").all()
    const names = results.map((r: { name: string }) => r.name)
    expect(names).toEqual(expect.arrayContaining(['deck_tokens', 'deck_members', 'agent_defs']))
    expect(names).not.toEqual(expect.arrayContaining(['members']))
    expect(() => renamed('select 1', { members: 'x; y' })).toThrow('not a table name')
    expect(renamed('select team_members, member from members', tables)).toBe('select team_members, member from deck_members')
  })

  it('writes several statements together or not at all', async () => {
    const pool = d1(openD1())
    const add = (id: string) => ['insert into team_savers (id, enabled_by) values ($1, $2)', [id, 'x']]
    await expect(pool.batch([add('a'), add('a')])).rejects.toThrow()
    expect((await pool.query('select id from team_savers')).rows).toEqual([])
    const [one, both] = await pool.batch([add('a'), ['insert into team_savers (id, enabled_by) values ($1, $2) returning id', ['b', 'x']]])
    expect([one.rowCount, both.rowCount, both.rows]).toEqual([1, 1, [{ id: 'b' }]])
  })

  it('answers a character no database keeps with a 400', async () => {
    const { call } = team()
    expect((await call('POST', '/v1/savers', { id: 'a\0b', on: true })).status).toBe(400)
    const lesson = { id: '00000000-0000-4000-8000-000000000001', repo: 'github.com/a/b', text: 'a\0b', author: 'x', session: 's', agent: 'claude', createdAt: '2026-01-01T00:00:00Z' }
    expect((await call('POST', '/v1/learnings', lesson)).status).toBe(400)
  })
})

describe('the server files', () => {
  // Anyone can host it, so nothing in it may lean on one host.
  it('names no host in the shared rules, and asks for no environment', () => {
    for (const f of readdirSync(SERVER).filter((f) => f.endsWith('.mjs') && !['index.mjs', 'postgres.mjs', 'http.mjs', 'reporter.mjs'].includes(f))) {
      const text = readFileSync(join(SERVER, f), 'utf8')
      expect(text, f).not.toMatch(/process\.env|setInterval|from 'pg'|node:(fs|http|net|child_process)|cloudflare:/)
    }
  })

  it('ships every file it imports in its image', () => {
    const copied = readFileSync(join(SERVER, 'Dockerfile'), 'utf8').match(/^COPY package\.json (index\.mjs .*) \.\/$/m)![1].split(' ')
    const needed = new Set<string>()
    const follow = (f: string) => {
      if (needed.has(f)) return
      needed.add(f)
      for (const [, next] of readFileSync(join(SERVER, f), 'utf8').matchAll(/from '\.\/([\w-]+\.mjs)'/g)) follow(next)
    }
    follow('index.mjs')
    expect([...needed].filter((f) => !copied.includes(f))).toEqual([])
  })
})

describe('hosting the team server', () => {
  it('answers under a path of its own, and nothing outside it', async () => {
    const { server } = team()
    const get = async (path: string) => (await server.fetch(new Request(`https://hub.test${path}`, { headers: { authorization: `Bearer ${OWNER}` } }), { prefix: '/api/deck' })).status
    expect([await get('/api/deck/health'), await get('/api/deck/v1/whoami'), await get('/v1/whoami'), await get('/api/deckhand/v1/whoami'), await get('/api/deck')]).toEqual([200, 200, 404, 404, 404])
  })

  it("takes the host's own sign-in, after AgentDeck's", async () => {
    const id = '00000000-0000-4000-8000-00000000000a'
    const signIn = vi.fn(async (token: string) => (token === 'company-token' ? { id, name: 'Dana', role: 'member' } : null))
    const { call, db } = team({ signIn })
    db.exec(`insert into members (id, name, token_hash) values ('${id}', 'Dana', 'none')`)
    expect((await call('GET', '/v1/whoami', undefined, 'company-token')).body).toMatchObject({ name: 'Dana', role: 'member', owner: false })
    expect((await call('GET', '/v1/whoami', undefined, 'other-token')).status).toBe(401)
    expect((await call('POST', '/v1/members', { name: 'Eve' }, 'company-token')).status).toBe(403)
    signIn.mockClear()
    expect((await call('GET', '/v1/whoami')).body).toMatchObject({ owner: true })
    expect(signIn).not.toHaveBeenCalled()
    // An agent's token made by someone who signs in there is theirs, and goes when they do.
    const { token } = (await call('POST', '/v1/agent-token', {}, 'company-token')).body
    expect((await call('GET', '/v1/claims', undefined, token)).status).toBe(200)
    db.exec("update members set revoked_at = '2026-01-01T00:00:00.000Z'")
    expect((await call('GET', '/v1/claims', undefined, token)).status).toBe(401)
  })

  it("ends what a host's token made when that token ends", async () => {
    const id = '00000000-0000-4000-8000-00000000000a'
    const standing = new Set(['laptop-token', 'build-token'])
    const hash = (t: string) => createHash('sha256').update(t).digest('hex')
    const signIn = async (token: string) => (standing.has(token) ? { id, name: 'Dana', role: 'admin' } : null)
    const keyStands = async (h: string) => [...standing].some((t) => hash(t) === h)
    const { call, db } = team({ signIn, keyStands })
    db.exec(`insert into members (id, name, token_hash) values ('${id}', 'Dana', 'none')`)
    const from = async (token: string) => {
      const link = async () => (await call('POST', '/v1/board/link', {}, token)).body.code
      return {
        agent: (await call('POST', '/v1/agent-token', {}, token)).body.token,
        feed: (await call('POST', '/v1/feed-token', {}, token)).body.token,
        board: (await call('POST', '/v1/board/session', {}, await link())).body.token,
        link: await link()
      }
    }
    const laptop = await from('laptop-token')
    const build = await from('build-token')
    const works = async (t: typeof laptop) => [(await call('GET', '/v1/claims', undefined, t.agent)).status, (await call('GET', '/v1/claims', undefined, t.feed)).status, (await call('GET', '/v1/board', undefined, t.board)).status]
    expect([await works(laptop), await works(build)]).toEqual([[200, 200, 200], [200, 200, 200]])
    standing.delete('laptop-token')
    expect([await works(laptop), await works(build)]).toEqual([[401, 401, 401], [200, 200, 200]])
    expect((await call('POST', '/v1/board/session', {}, laptop.link)).status).toBe(401)
    // The creator's own tokens, and a member's, are not the host's to end.
    const { token } = (await call('POST', '/v1/members', { name: 'Eve' })).body
    const eve = (await call('POST', '/v1/agent-token', {}, token)).body.token
    const creator = (await call('POST', '/v1/agent-token', { name: 'Bot' })).body.token
    standing.clear()
    expect([(await call('GET', '/v1/claims', undefined, eve)).status, (await call('GET', '/v1/claims', undefined, creator)).status]).toEqual([200, 200])
  })

  it('lists only sessions on a ticket, under the ticket, for a host that asks for that', async () => {
    const { call, db } = team({ ticketsOnly: true, teamName: 'Acme' })
    const row = (id: string, tickets?: string[]) => ({ id, repo: 'github.com/a/b', user: 'x', machine: 'm', title: 'a private title', branch: 'a-private-branch', agent: 'claude', status: 'running', ...(tickets && { tickets }) })
    const mcp = async (name: string, args: object) => (await call('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })).body.result
    const listed = async () => (await call('GET', '/v1/presence?all=1')).body.map((p: { title: string; branch: string }) => [p.title, p.branch])
    await call('PUT', '/v1/presence', [row('s1', ['ENG-1', 'ENG-2']), row('s2'), row('s3', [])])
    expect(await listed()).toEqual([['ENG-1, ENG-2', '']])
    // One that leaves its ticket is taken off the list, and the history says it ended.
    await call('PUT', '/v1/presence', [row('s1')])
    expect(await listed()).toEqual([])
    const events = (await call('GET', '/v1/events')).body.events
    expect(events.map((e: { type: string; session: string }) => [e.type, e.session])).toEqual([['session.started', 's1'], ['ticket.claimed', 's1'], ['ticket.claimed', 's1'], ['session.ended', 's1']])

    const refused = await mcp('start_session', { repo: 'github.com/a/b', title: 'a private title' })
    expect([refused.isError, refused.content[0].text]).toEqual([true, expect.stringContaining('Acme lists only work on a ticket')])
    const { session_id } = (await mcp('start_session', { repo: 'github.com/a/b', title: 'a private title', branch: 'a-private-branch', ticket: 'ENG-3' })).structuredContent
    await mcp('update_session', { session_id, title: 'a private title', branch: 'a-private-branch', status: 'waiting' })
    expect(await listed()).toEqual([['ENG-3', '']])
    for (const table of ['presence', 'work_events', 'ticket_claims']) expect(JSON.stringify((await db.prepare(`select * from ${table}`).all()).results)).not.toContain('private')
  })

  it('leaves the members to a host that has its own', async () => {
    const { call } = team({ hostMembers: true, teamName: 'Acme' })
    expect((await call('GET', '/v1/whoami')).body).toMatchObject({ hostMembers: true, team: 'Acme' })
    const id = '00000000-0000-4000-8000-00000000000a'
    for (const [path, body] of [['/v1/members', { name: 'Eve' }], ['/v1/members/revoke', { id }], ['/v1/members/role', { id, role: 'admin' }]] as const) {
      const r = await call('POST', path, body)
      expect([r.status, r.body.error]).toEqual([409, expect.stringContaining('Acme gets its members from')])
    }
    const mcp = (method: string, params?: object) => call('POST', '/mcp', { jsonrpc: '2.0', id: 1, method, params })
    const tools = (await mcp('tools/list')).body.result.tools.map((t: { name: string }) => t.name)
    expect(tools).not.toContain('invite_member')
    expect(tools).not.toContain('remove_member')
    expect((await mcp('tools/call', { name: 'invite_member', arguments: { name: 'Eve' } })).body.error.message).toBe('Unknown tool: invite_member')
    expect((await call('GET', '/v1/members')).body).toEqual([])
    expect((await team().call('GET', '/v1/whoami')).body).not.toHaveProperty('hostMembers')
  })

  it("lists an admin's sessions under the name they send, and under the host's name where the host has the members", async () => {
    const row = { id: 's1', repo: 'github.com/a/b', user: 'Somebody Else', machine: 'mac', title: 't', branch: 'b', agent: 'claude', status: 'running', tickets: ['ENG-1'] }
    const work = { id: 's1', repo: 'github.com/a/b', user: 'Somebody Else', agent: 'claude', tickets: ['ENG-1'] }
    const names = async (options: object) => {
      const { call, db } = team(options)
      expect((await call('PUT', '/v1/presence', [row])).status).toBe(200)
      expect((await call('PUT', '/v1/work', [work])).status).toBe(200)
      const reported = await db.prepare('select user_name from session_work').all()
      return [(await call('GET', '/v1/presence?all=1')).body[0].user, (await call('GET', '/v1/events')).body.events[0].user, reported.results[0].user_name]
    }
    expect(await names({})).toEqual(['Somebody Else', 'Somebody Else', 'Somebody Else'])
    expect(await names({ hostMembers: true })).toEqual(['admin', 'admin', 'admin'])
  })

  it('tells the host about every answer, and never the token', async () => {
    const onAnswer = vi.fn()
    const { call } = team({ onAnswer })
    await call('POST', '/v1/savers', { id: 'rtk', on: true })
    await call('GET', '/v1/whoami', undefined, 'wrong-token')
    expect(onAnswer.mock.calls.map(([c]) => [c.method, c.path, c.status, c.who?.name])).toEqual([['POST', '/v1/savers', 200, 'admin'], ['GET', '/v1/whoami', 401, undefined]])
    const run = (name: string, args: object) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
    await call('POST', '/mcp', [run('save_lesson', { project: 'github.com/a/b', text: 'A private lesson' }), run('no-such-tool', {}), { jsonrpc: '2.0', id: 2, method: 'tools/list' }])
    expect(onAnswer.mock.lastCall![0]).toMatchObject({ address: '192.0.2.1', path: '/mcp', tools: ['save_lesson'], status: 200 })
    expect(JSON.stringify(onAnswer.mock.calls)).not.toMatch(/owner-token|wrong-token|private lesson/)
  })

  it('hands the webhook to the host, and does not wait for it', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise(() => {}))
    const background = vi.fn()
    const { call } = team({ webhookUrl: 'https://hook.test/x', background })
    const row = { id: 's1', repo: 'github.com/a/b', user: 'x', machine: 'm', title: 't', branch: 'b', agent: 'claude', status: 'running', tickets: ['ENG-1'] }
    expect((await call('PUT', '/v1/presence', [row])).status).toBe(200)
    expect(background.mock.calls.length).toBeGreaterThan(0)
    expect(background.mock.calls.every(([p]) => p instanceof Promise)).toBe(true)
  })

  it('lists its routes, so a host can check them against its own rules', () => {
    const routes: { method: string; path: string; writes: boolean; agent: boolean; feed: boolean }[] = team().server.routes
    expect(routes.length).toBeGreaterThan(40)
    expect(routes.find((r) => r.path === '/v1/presence' && r.method === 'PUT')).toMatchObject({ writes: true, agent: true, feed: false })
    expect(routes.filter((r) => r.feed && r.writes)).toEqual([])
  })

  it('clears what nobody refreshed for a day', async () => {
    const { server, db } = team()
    for (const [id, at] of [['old', '2026-01-01T00:00:00.000Z'], ['new', new Date().toISOString()]]) db.exec(`insert into presence (id, repo, user_name, machine, title, branch, agent, status, updated_at) values ('${id}', 'r', 'u', 'm', 't', 'b', 'claude', 'running', '${at}')`)
    await server.cleanUp()
    expect((await db.prepare('select id from presence').all()).results).toEqual([{ id: 'new' }])
  })
})
