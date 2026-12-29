// @vitest-environment node
import { describe, expect, it } from 'vitest'
// @ts-expect-error: the server is plain JavaScript
import { d1 } from '../../../server/d1.mjs'
// @ts-expect-error: a test helper in plain JavaScript
import { openD1 } from '../../../scripts/team-test/d1.mjs'

type Server = { fetch: (r: Request) => Promise<Response> }
const load = async () => (await import('../../../server/core.mjs' as string)) as { teamServer: (o: object) => Server }

describe('the shared lists', () => {
  it('are read with the same query texts whoever asks: who it is only ever a value', async () => {
    const { teamServer } = await load()
    const storage = d1(openD1())
    let asked: string[] = []
    const pool = { ...storage, query: (sql: string, values?: unknown[]) => (/from (initial_context|skills|team_tools) /.test(sql) && asked.push(sql), storage.query(sql, values)) }
    const signIn = async (token: string) => ({ id: 'm1', name: 'Dana', role: token === 'admin-token-of-a-person' ? 'admin' : 'member' })
    const server = teamServer({ pool, signIn })
    const read = async (token: string) => {
      asked = []
      for (const path of ['context', 'skills', 'tools'])
        for (const page of ['', '?page=']) expect((await server.fetch(new Request(`https://team.test/v1/${path}${page}`, { headers: { authorization: `Bearer ${token}` } }))).status).toBe(200)
      return asked
    }
    const member = await read('member-token-of-a-person')
    expect(member).toHaveLength(6)
    expect(await read('admin-token-of-a-person')).toEqual(member)
  })
})
