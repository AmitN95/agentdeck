// A host that manages its own users says who only reads: they see lessons and the board, and save nothing, over either door.
import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
// @ts-expect-error plain JavaScript module
import { teamServer } from '../../../server/core.mjs'
// @ts-expect-error plain JavaScript module
import { d1 } from '../../../server/d1.mjs'
// @ts-expect-error plain JavaScript module
import { openD1 } from '../../../scripts/team-test/d1.mjs'

const OWNER = 'o'.repeat(40)
const READER = 'r'.repeat(40)
const REPO = 'github.com/acme/shop'

async function team(readOnly: (who: any) => unknown = (who) => who.name === 'Dana') {
  const pool = d1(openD1())
  const id = randomUUID()
  const errors: string[] = []
  const server = teamServer({ pool, adminTokens: [OWNER], hostMembers: true, readOnly, onError: (e: Error) => errors.push(e.message), signIn: async (t: string) => (t === READER ? { id, name: 'Dana', role: 'member' } : null) })
  await pool.query("insert into members (id, name, token_hash, created_at) values ($1, 'Dana', 'h', $2)", [id, new Date().toISOString()])
  const send = async (method: string, path: string, body?: unknown, token = READER) => {
    const res = await server.fetch(new Request(`https://team.test${path}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }), {})
    return { status: res.status, body: (await res.json()) as any }
  }
  const mcp = async (method: string, params: object = {}, token = READER) => (await send('POST', '/mcp', { jsonrpc: '2.0', id: 1, method, params }, token)).body.result
  const count = async (table: string) => (await pool.query(`select * from ${table}`, [])).rows.length
  return { send, mcp, count, errors }
}

const lesson = () => ({ id: randomUUID(), repo: REPO, text: 'Run the seed first', author: 'Dana', session: 's', agent: 'claude', createdAt: new Date().toISOString() })

describe('a sign-in that only reads', () => {
  it('reads lessons and the board over the app’s routes and saves nothing, also with its agent’s token', async () => {
    const { send, count } = await team()
    await send('POST', '/v1/learnings', lesson(), OWNER)
    expect((await send('GET', '/v1/whoami')).body.readOnly).toBe(true)
    expect((await send('GET', `/v1/learnings?repo=${REPO}`)).body).toHaveLength(1)
    const agent = (await send('POST', '/v1/agent-token', { token: 'x' })).body.token
    for (const token of [READER, agent])
      for (const path of ['/v1/learnings', '/v1/decisions', '/v1/learnings/decide', '/v1/skills', '/v1/context', '/v1/tools', '/v1/help/open', '/v1/lessons/mark']) {
        const out = await send('POST', path, lesson(), token)
        expect(out.status, path).toBe(403)
      }
    expect((await send('POST', '/v1/learnings', lesson())).body.error).toContain('can only read')
    expect(await count('learnings')).toBe(1)
    // Their sessions are still listed.
    expect((await send('PUT', '/v1/presence', [{ id: 's1', repo: REPO, user: 'Dana', machine: 'mac', title: 'Fix', branch: 'fix', agent: 'claude', status: 'running' }])).status).toBe(200)
  })

  it('is offered only tools that save nothing, and is refused the others by name', async () => {
    const { mcp, count } = await team()
    const names = (await mcp('tools/list')).tools.map((t: { name: string }) => t.name)
    expect(names).toContain('team_lessons')
    for (const name of ['save_lesson', 'mark_lesson', 'ask_for_help', 'submit_report', 'offer_help']) expect(names).not.toContain(name)
    const refused = await mcp('tools/call', { name: 'save_lesson', arguments: { repo: REPO, text: 'x' } })
    expect(refused.isError).toBe(true)
    expect(refused.content[0].text).toContain('can only read')
    expect((await mcp('tools/call', { name: 'start_session', arguments: { repo: REPO, title: 'Look', can_help: ['aws'] } })).isError).toBeFalsy()
    expect(await count('learnings')).toBe(0)
    expect(await count('help_reported')).toBe(0)
    expect((await mcp('tools/list', {}, OWNER)).tools.map((t: { name: string }) => t.name)).toContain('save_lesson')
  })

  it('holds no ticket, so it stops nobody else from taking one', async () => {
    const { send, mcp, count } = await team()
    const out = await mcp('tools/call', { name: 'start_session', arguments: { repo: REPO, title: 'Look', ticket: 'ENG-2' } })
    expect(out.content[0].text).toContain('your sign-in can only read')
    await send('PUT', '/v1/presence', [{ id: 's1', repo: REPO, user: 'Dana', machine: 'mac', title: 'Look', branch: 'x', agent: 'claude', status: 'running', tickets: ['ENG-3'] }])
    expect((await send('PUT', '/v1/work', [])).status).toBe(403)
    expect(await count('ticket_claims')).toBe(0)
  })

  it('never takes a wrong answer from the host as leave to save', async () => {
    const { send, count, errors } = await team(() => undefined)
    expect((await send('POST', '/v1/learnings', lesson())).status).toBe(500)
    expect(errors).toEqual(['readOnly answers true or false'])
    expect(await count('learnings')).toBe(0)
  })
})
