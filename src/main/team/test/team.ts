import { createHash, randomUUID } from 'node:crypto'
// @ts-expect-error: the server is plain JavaScript
import { teamServer } from '../../../../server/core.mjs'
// @ts-expect-error: the server is plain JavaScript
import { d1 } from '../../../../server/d1.mjs'
// @ts-expect-error: a test helper in plain JavaScript
import { openD1 } from '../../../../scripts/team-test/d1.mjs'
import { join } from './join'

export const OWNER = 'o'.repeat(40)
export const REPO = 'github.com/acme/shop'

/** A team server on the in-memory database, with its people and their tools. */
export function newTeam(options: object = {}) {
  const pool = d1(openD1())
  const server = teamServer({ pool, adminTokens: [OWNER], ...options })
  const call = async (method: string, path: string, body?: unknown, token = OWNER) => {
    const r: Response = await server.fetch(new Request(`https://team.test${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: token ? { authorization: `Bearer ${token}` } : {} }), { address: '192.0.2.1' })
    return { status: r.status, body: await r.json() }
  }
  const member = async (name: string, role: 'member' | 'admin' = 'member') => {
    const made = (await call('POST', '/v1/members', { name })).body as { id: string; token: string }
    if (role === 'admin') await call('POST', '/v1/members/role', { id: made.id, role })
    return { id: made.id, token: (await join(server, made.token)) as string }
  }
  const tool = async (name: string, args: object, token = OWNER) => {
    const { body } = await call('POST', '/mcp', { jsonrpc: '2.0', id: randomUUID(), method: 'tools/call', params: { name, arguments: args } }, token)
    return { error: !!body.result.isError, text: body.result.content[0].text as string, data: body.result.structuredContent }
  }
  const rows = async (sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows as Record<string, unknown>[]
  return { pool, server, call, member, tool, rows }
}

export const lesson = (over: object = {}) => ({ id: randomUUID(), repo: REPO, text: `run setup ${randomUUID()} first`, author: 'x', session: 's', agent: 'claude', createdAt: new Date().toISOString(), ...over })
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')
