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
import { join as redeem } from './test/join'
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
    const out = await r.json()
    if (path === '/v1/members' && method === 'POST' && out.token) out.token = await redeem(server, out.token)
    return { status: r.status, body: out }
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
    for (const sql of ["select * from t where a ilike 'x'", 'select left(a, 3) from t', "select now() - make_interval(mins => $1)", "select a::numeric from t", "select interval '1 week'", 'select id from t where $1 is not null', 'select id from t where a = 1 or $2 is null']) expect(() => toSqlite(sql)).toThrow(/not something both databases do/)
  })

  it('keeps some tables under other names, for a database that has its own', async () => {
    const tables = { agent_tokens: 'deck_tokens', members: 'deck_members' }
    const db = openD1(':memory:', (sql: string) => renamed(sql, tables))
    const server = teamServer({ pool: d1(db, { tables }), adminTokens: [OWNER] })
    const call = async (path: string, token: string, body?: object) => {
      const r: Response = await server.fetch(new Request(`https://team.test${path}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { authorization: `Bearer ${token}` } }))
      return { status: r.status, body: await r.json() }
    }
    const token = await redeem(server, (await call('/v1/members', OWNER, { name: 'Rowan' })).body.token)
    const agent = (await call('/v1/agent-token', token, {})).body.token
    expect((await call('/v1/whoami', token)).body.name).toBe('Rowan')
    expect((await call('/v1/claims', agent)).status).toBe(200)
    const { results } = await db.prepare("select name from sqlite_master where type = 'table'").all()
    const names = results.map((r: { name: string }) => r.name)
    expect(names).toEqual(expect.arrayContaining(['deck_tokens', 'deck_members', 'agent_defs']))
    expect(names).not.toEqual(expect.arrayContaining(['members']))
    expect(() => renamed('select 1', { members: 'x; y' })).toThrow('not a table name')
    expect(renamed('select team_members, member from members', tables)).toBe('select team_members, member from deck_members')
    // A quoted name is a value: here, the list of people inside a shared queue.
    expect(renamed("-- a member's row in members\nselect doc->'members' from members where a = 'it''s members'", tables)).toBe(
      "-- a member's row in deck_members\nselect doc->'members' from deck_members where a = 'it''s members'"
    )
    const id = (await call('/v1/queues', token)).body.me
    const task = { id: 't1', title: 'T', prompt: 'Do it', agent: 'claude' }
    expect((await call('/v1/queues', OWNER, { name: 'Shared', repo: 'github.com/a/b', members: [id], tasks: [task] })).status).toBe(200)
    expect((await call('/v1/queues', token)).body.queues.map((q: { name: string }) => q.name)).toEqual(['Shared'])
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
    const skill = (content: string) => ({ name: 'tidy', description: 'Tidies', files: [{ path: 'SKILL.md', content }] })
    expect((await call('POST', '/v1/skills', skill('a\0b'))).status).toBe(400)
    // The same six characters written out are ordinary text.
    expect((await call('POST', '/v1/skills', skill('write \\u0000 for a NUL'))).status).toBe(200)
  })
})

describe('what the shared rules promise on every storage', () => {
  const tool = (content: string) => ({ type: 'note', name: 'lint', description: 'Lints', content, repoKey: 'github.com/a/b', repoName: 'b' })

  it.each(['before', 'during'])('keeps the version in force when the new one is withdrawn %s its approval', async (when) => {
    const pool = d1(openD1())
    let withdraw = async () => {}
    // Postgres lets another request in between two statements of a batch; D1 does not.
    const batch = async (statements: [string, unknown[]][]) => {
      const out = []
      if (when === 'before') await withdraw()
      for (const [i, s] of statements.entries()) {
        out.push(await pool.query(...s))
        if (when === 'during' && !i) await withdraw()
      }
      return out
    }
    const { call } = team({ pool: { ...pool, batch } })
    await call('POST', '/v1/tools', tool('one'))
    const member = (await call('POST', '/v1/members', { name: 'Rowan' })).body.token
    const { id } = (await call('POST', '/v1/tools', tool('two'), member)).body
    withdraw = async () => void (await call('POST', '/v1/tools/remove', { id }, member))
    expect((await call('POST', '/v1/tools/decide', { id, approve: true })).status).toBe(when === 'before' ? 404 : 200)
    const { rows } = await pool.query("select content from team_tools where status = 'approved'")
    expect(rows).toEqual([{ content: when === 'before' ? 'one' : 'two' }])
  })

  it('gives everyone who decides on one lesson at once their turn', async () => {
    const { call } = team()
    const id = '00000000-0000-4000-8000-000000000001'
    await call('POST', '/v1/learnings', { id, repo: 'github.com/a/b', text: 'x', author: 'x', session: 's', agent: 'claude', createdAt: '2026-01-01T00:00:00Z', status: 'suggested' })
    const all = await Promise.all(Array.from({ length: 24 }, (_, i) => call('POST', '/v1/learnings/decide', { id, action: i % 2 ? 'approve' : 'reject' })))
    expect(all.map((r) => r.status).filter((s) => s !== 200)).toEqual([])
  })

  it('reads a time in any form a script may send, as UTC when it names no zone', async () => {
    const { call, db } = team()
    const saved = async (createdAt: string) => {
      const id = crypto.randomUUID()
      const r = await call('POST', '/v1/learnings', { id, repo: 'github.com/a/b', text: createdAt, author: 'x', session: 's', agent: 'claude', createdAt })
      return r.status === 200 ? (await db.prepare('select created_at from learnings where id = ?1').bind(id).all()).results[0].created_at : r.status
    }
    const at = '2026-01-02T10:00:00.000Z'
    for (const same of ['2026-01-02T10:00:00Z', '2026-01-02 10:00:00', '2026-01-02 12:00:00+02', '2026-01-02T12:00+0200', '2026-01-02 12:00:00 +02:00', 'Fri, 02 Jan 2026 10:00:00 GMT', 'Jan 2 2026 10:00', '1/2/2026 10:00']) expect(await saved(same), same).toBe(at)
    for (const day of ['2026-01-02', '2026-1-2', 'Jan 2 2026']) expect(await saved(day), day).toBe('2026-01-02T00:00:00.000Z')
    for (const wrong of ['2026-02-30', '2026-13-01T00:00:00Z', 'soon', '', '1', '2026', 'room 12', 'room 1 2026']) expect(await saved(wrong), wrong).toBe(400)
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
    const invite = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'invite_member', arguments: { name: 'Rowan' } } }
    const r = await server.fetch(new Request('https://hub.test/api/deck/mcp', { method: 'POST', body: JSON.stringify(invite), headers: { authorization: `Bearer ${OWNER}` } }), { prefix: '/api/deck/' })
    const { invite_code } = (await r.json()).result.structuredContent
    expect(JSON.parse(Buffer.from(invite_code.slice(5), 'base64url').toString()).u).toBe('https://hub.test/api/deck')
  })

  it('refuses a short admin token, and says when it has no board page', async () => {
    expect(() => team({ adminTokens: ['short'] })).toThrow('at least 16 characters')
    expect((await team().call('GET', '/v1/whoami')).body.boardPage).toBe(false)
    expect((await team({ pages: { '/board': { type: 'text/html', text: '' } } }).call('GET', '/v1/whoami')).body).not.toHaveProperty('boardPage')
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

  it("saves an admin's lesson under the host's name for them, and a restored one under its own", async () => {
    const lesson = (n: number, replace?: true) => ({ id: `00000000-0000-4000-8000-00000000000${n}`, repo: 'github.com/a/b', text: `lesson ${n}`, author: 'Somebody Else', session: 's', agent: 'claude', createdAt: '2026-01-01T00:00:00Z', replace })
    const authors = async (options: object) => {
      const { call } = team(options)
      for (const l of [lesson(1), lesson(2, true)]) expect((await call('POST', '/v1/learnings', l)).status).toBe(200)
      const saved = (await call('GET', '/v1/learnings?repo=github.com/a/b')).body
      return [1, 2].map((n) => saved.find((l: { text: string }) => l.text === `lesson ${n}`).author)
    }
    expect(await authors({})).toEqual(['Somebody Else', 'Somebody Else'])
    expect(await authors({ hostMembers: true })).toEqual(['admin', 'Somebody Else'])
  })

  it('tells the host about every answer, and never the token', async () => {
    const onAnswer = vi.fn()
    const { call } = team({ onAnswer })
    await call('POST', '/v1/savers', { id: 'rtk', on: true })
    await call('GET', '/v1/whoami', undefined, 'wrong-token')
    expect(onAnswer.mock.calls.map(([c]) => [c.method, c.path, c.status, c.who?.name])).toEqual([['POST', '/v1/savers', 200, 'admin'], ['GET', '/v1/whoami', 401, undefined]])
    const run = (name: string, args: object) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
    await call('POST', '/mcp', [run('save_lesson', { repo: 'github.com/a/b', text: 'A private lesson' }), run('save_lesson', { repo: 'github.com/a/b' }), run('no-such-tool', {}), { jsonrpc: '2.0', id: 2, method: 'tools/list' }])
    expect(onAnswer.mock.lastCall![0]).toMatchObject({ address: '192.0.2.1', path: '/mcp', tools: ['save_lesson'], status: 200 })
    // One message the database refuses, before one that saves: what was saved is still told.
    const nul = run('save_lesson', { repo: 'github.com/a/b', text: 'x\0' })
    expect((await call('POST', '/mcp', [nul, run('save_lesson', { repo: 'github.com/a/b', text: 'A second private lesson' }), run('start_session', { repo: 'github.com/a/b', title: 'x', ticket: 'ENG-1' })])).status).toBe(400)
    expect(onAnswer.mock.lastCall![0]).toMatchObject({ path: '/mcp', tools: ['save_lesson', 'start_session'], status: 400 })
    const sha256 = createHash('sha256').update(OWNER).digest('hex')
    expect(JSON.stringify(onAnswer.mock.calls)).not.toMatch(new RegExp(`owner-token|wrong-token|private lesson|${sha256}`))
  })

  it("keeps its answer when the host's audit log fails", async () => {
    const onError = vi.fn()
    const lost = new Error('the log is full')
    const { call } = team({ onError, onAnswer: () => Promise.reject(lost) })
    expect((await call('POST', '/v1/savers', { id: 'rtk', on: true })).status).toBe(200)
    expect(onError).toHaveBeenCalledWith(lost)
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

it('lets the app change on Supabase what it sends when a lesson is approved', () => {
  const sql = readFileSync('supabase/schema.sql', 'utf8')
  const granted = [...sql.matchAll(/grant update \(([^)]*)\) on learnings/g)].flatMap((m) => m[1].split(',').map((c) => c.trim()))
  expect(granted).toEqual(expect.arrayContaining(['status', 'text', 'meta']))
  expect(sql.indexOf('grant update (meta)')).toBeGreaterThan(sql.indexOf('add column if not exists meta'))
})
