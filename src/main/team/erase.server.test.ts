// An admin erases the text of a lesson or a history entry for good; who did it and when stays.
import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
// @ts-expect-error plain JavaScript module
import { teamServer } from '../../../server/core.mjs'
// @ts-expect-error plain JavaScript module
import { d1 } from '../../../server/d1.mjs'
// @ts-expect-error plain JavaScript module
import { openD1 } from '../../../scripts/team-test/d1.mjs'

const OWNER = 'o'.repeat(40)
const MEMBER = 'm'.repeat(40)
const REPO = 'github.com/acme/shop'

async function team() {
  const pool = d1(openD1())
  const id = randomUUID()
  const server = teamServer({ pool, adminTokens: [OWNER], hostMembers: true, signIn: async (t: string) => (t === MEMBER ? { id, name: 'Dana', role: 'member' } : null) })
  await pool.query("insert into members (id, name, token_hash, created_at) values ($1, 'Dana', 'h', $2)", [id, new Date().toISOString()])
  const send = async (method: string, path: string, body?: unknown, token = OWNER) => {
    const res = await server.fetch(new Request(`https://team.test${path}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }), {})
    return { status: res.status, body: (await res.json()) as any }
  }
  const rows = async (table: string) => (await pool.query(`select * from ${table}`, [])).rows as any[]
  return { pool, send, rows }
}

const lesson = () => ({ id: randomUUID(), repo: REPO, text: 'Dana Levi, ID 123456782', author: 'Dana', session: 'call Dana Levi', agent: 'claude', createdAt: new Date().toISOString(), title: 'Dana Levi' })

describe('erasing what should never have been stored', () => {
  it('takes a lesson’s text out of the lesson and its history, and keeps who did it', async () => {
    const { send, rows } = await team()
    const l = lesson()
    expect((await send('POST', '/v1/learnings', l)).status).toBe(200)
    await send('POST', '/v1/learnings/decide', { id: l.id, action: 'approve', text: 'Dana Levi works there' })

    expect((await send('POST', '/v1/erase', { kind: 'lesson', id: l.id }, MEMBER)).status).toBe(403)
    expect((await send('POST', '/v1/erase', { kind: 'lesson', id: l.id })).status).toBe(200)

    expect(JSON.stringify([await rows('learnings'), await rows('decisions')])).not.toContain('Levi')
    expect((await rows('learnings'))[0]).toMatchObject({ status: 'rejected', meta: null, author: 'admin' })
    const history = await rows('decisions')
    expect(history.map((d) => d.kind)).toEqual(expect.arrayContaining(['saved', 'edited', 'removed']))
    for (const d of history) expect(d.text).toMatch(/^Erased by admin on \d{4}-\d{2}-\d{2}\.$/)
    expect(await rows('erasures')).toEqual(expect.arrayContaining([expect.objectContaining({ target: l.id, erased_by: 'admin' })]))

    // Nor can it be approved back into sessions.
    expect((await send('POST', '/v1/learnings/decide', { id: l.id, action: 'approve' })).status).toBe(409)
    // A backup taken before cannot bring it back.
    expect((await send('POST', '/v1/learnings', { ...l, replace: true, status: undefined })).body).toMatchObject({ ok: true, skipped: 'rejected' })
    expect((await rows('learnings'))[0].text).toMatch(/^Erased by/)
  })

  it('erases a decision’s title and text, and from an entry about a lesson the whole lesson', async () => {
    const { send, rows } = await team()
    const entry = { id: randomUUID(), repo: REPO, kind: 'decision', subject: 'Call Dana Levi', text: 'On 050-0000000', actor: 'Dana', by: 'person', at: new Date().toISOString() }
    await send('POST', '/v1/decisions', entry)
    expect((await send('POST', '/v1/erase', { kind: 'history', id: entry.id })).status).toBe(200)
    expect(JSON.stringify(await rows('decisions'))).not.toContain('Levi')

    const l = lesson()
    await send('POST', '/v1/learnings', l)
    const saved = (await rows('decisions')).find((d) => d.subject === l.id)
    expect((await send('POST', '/v1/erase', { kind: 'history', id: saved.id })).status).toBe(200)
    expect(JSON.stringify(await rows('learnings'))).not.toContain('Levi')
  })

  it('stays erased when old entries come back under new ids, and works for a repository no longer accepted', async () => {
    const { send, rows } = await team()
    const l = lesson()
    await send('POST', '/v1/learnings', l)
    await send('POST', '/v1/repos', { pattern: 'github.com/other/*' })
    expect((await send('POST', '/v1/erase', { kind: 'lesson', id: l.id })).status).toBe(200)
    await send('POST', '/v1/repos/remove', { pattern: 'github.com/other/*' })
    const again = { id: randomUUID(), repo: REPO, kind: 'saved', subject: l.id, text: l.text, actor: 'Dana', by: 'person', at: new Date().toISOString() }
    expect((await send('POST', '/v1/decisions', again)).body).toMatchObject({ skipped: 'erased' })
    expect(JSON.stringify(await rows('decisions'))).not.toContain('Levi')
  })

  it('says when there is nothing there, and leaves the history unchangeable otherwise', async () => {
    const { send, pool, rows } = await team()
    expect((await send('POST', '/v1/erase', { kind: 'lesson', id: randomUUID() })).status).toBe(404)
    expect((await send('POST', '/v1/erase', { kind: 'history', id: randomUUID() })).status).toBe(404)
    expect((await send('POST', '/v1/erase', { kind: 'all', id: randomUUID() })).status).toBe(400)
    await send('POST', '/v1/learnings', lesson())
    const [entry] = await rows('decisions')
    await expect(async () => pool.query("update decisions set text = 'x' where id = $1", [entry.id])).rejects.toThrow('append-only')
    await pool.query("insert into erasures (target, repo, erased_by) values ($1, $2, 'a')", [entry.id, REPO])
    // Listed for erasing, and still only its words can change.
    await expect(async () => pool.query("update decisions set actor = 'x' where id = $1", [entry.id])).rejects.toThrow('append-only')
    await expect(async () => pool.query('delete from decisions where id = $1', [entry.id])).rejects.toThrow('append-only')
  })
})
