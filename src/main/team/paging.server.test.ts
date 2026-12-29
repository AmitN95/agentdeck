// Shared lists that can be large (context sets, skills, tools), read a page at a time.
import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
// @ts-expect-error: the server is plain JavaScript
import { teamServer } from '../../../server/core.mjs'
// @ts-expect-error: plain JavaScript
import { d1 } from '../../../server/d1.mjs'
// @ts-expect-error: the in-memory D1 the team tests use
import { openD1 } from '../../../scripts/team-test/d1.mjs'
import { SelfHostedBackend } from './selfhosted'
import { join } from './test/join'

const OWNER = 'owner-token-0123456789'

function team() {
  const pool = d1(openD1())
  const server = teamServer({ pool, adminTokens: [OWNER] })
  const get = async (path: string, token = OWNER) => {
    const r: Response = await server.fetch(new Request(`https://team.test${path}`, { headers: { authorization: `Bearer ${token}` } }), { address: '192.0.2.1' })
    return { status: r.status, body: await r.json() }
  }
  const member = async (name: string) => {
    const r: Response = await server.fetch(new Request('https://team.test/v1/members', { method: 'POST', body: JSON.stringify({ name }), headers: { authorization: `Bearer ${OWNER}` } }), { address: '192.0.2.1' })
    const made = (await r.json()) as { id: string; token: string }
    return { id: made.id, token: (await join(server, made.token)) as string }
  }
  const skills = async (n: number, author: string, status: 'proposed' | 'approved') => {
    for (let i = 0; i < n; i++) {
      await pool.query("insert into skills (id, name, description, files, author, author_id, status) values ($1, $2, 'd', $3, 'a', $4, $5)", [randomUUID(), `skill-${status}-${author.slice(0, 4)}-${String(i).padStart(3, '0')}`, '[]', author, status])
    }
  }
  return { server, get, member, skills }
}

afterEach(() => vi.unstubAllGlobals())

describe('shared lists, page by page', () => {
  it('sends fifty at a time when asked for pages, and the whole list otherwise', async () => {
    const t = team()
    await t.skills(120, 'admin', 'proposed')
    expect((await t.get('/v1/skills')).body).toHaveLength(120)
    const seen: string[] = []
    let after = ''
    const sizes: number[] = []
    for (;;) {
      const page = (await t.get(`/v1/skills?page=${after}`)).body as { items: { id: string }[]; next: string | null }
      sizes.push(page.items.length)
      seen.push(...page.items.map((s) => s.id))
      if (!page.next) break
      after = page.next
    }
    expect(sizes).toEqual([50, 50, 20])
    expect(new Set(seen).size).toBe(120)
  })

  it('pages only what a member sees, and refuses a cursor that is not one', async () => {
    const t = team()
    const dana = await t.member('Dana')
    await t.skills(60, dana.id, 'proposed')
    await t.skills(5, 'admin', 'approved')
    await t.skills(5, 'somebody-else', 'proposed')
    const first = (await t.get('/v1/skills?page=', dana.token)).body as { items: unknown[]; next: string }
    const rest = (await t.get(`/v1/skills?page=${first.next}`, dana.token)).body as { items: unknown[]; next: string | null }
    expect(first.items.length + rest.items.length).toBe(65)
    expect(rest.next).toBeNull()
    for (const path of ['/v1/skills', '/v1/tools', '/v1/context']) expect((await t.get(`${path}?page=x`)).status).toBe(400)
    expect((await t.get('/v1/tools?page=')).body).toEqual({ items: [], next: null })
    expect((await t.get('/v1/context?page=')).body).toEqual({ items: [], next: null })
  })

  it('is read to the end by the app, in the order the whole list had', async () => {
    const t = team()
    await t.skills(70, 'admin', 'approved')
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => t.server.fetch(new Request(url, init), { address: '192.0.2.1' }))
    const app = new SelfHostedBackend('https://team.test', OWNER)
    const names = (await app.listSkills()).map((s) => s.name)
    expect(names).toHaveLength(70)
    expect(names).toEqual([...names].sort())
    expect(await app.listTools()).toEqual([])
    expect(await app.listContext()).toEqual([])
  })

  it('still reads an older server that sends the list whole', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify([{ name: 'one' }]), { status: 200 }))
    expect(await new SelfHostedBackend('https://old.test', OWNER).listSkills()).toEqual([{ name: 'one' }])
  })
})
