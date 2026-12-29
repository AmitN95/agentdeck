// Emails, phone and ID numbers in text written for the team: warned about by default, refused if the team chooses.
import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
// @ts-expect-error plain JavaScript module
import { teamServer } from '../../../server/core.mjs'
// @ts-expect-error plain JavaScript module
import { d1 } from '../../../server/d1.mjs'
// @ts-expect-error plain JavaScript module
import { findPersonal, personalIn } from '../../../server/personal.mjs'
// @ts-expect-error plain JavaScript module
import { openD1 } from '../../../scripts/team-test/d1.mjs'

const OWNER = 'o'.repeat(40)
const REPO = 'github.com/acme/shop'

function team() {
  const server = teamServer({ pool: d1(openD1()), adminTokens: [OWNER] })
  const send = async (method: string, path: string, body?: unknown) => {
    const res = await server.fetch(new Request(`https://team.test${path}`, { method, headers: { authorization: `Bearer ${OWNER}` }, ...(body ? { body: JSON.stringify(body) } : {}) }), {})
    return { status: res.status, body: (await res.json()) as any }
  }
  const save = () => send('POST', '/v1/learnings', { id: randomUUID(), repo: REPO, text: 'Ask dana.levi@acme.co.il first', author: 'Dana', session: 's', agent: 'claude', createdAt: new Date().toISOString() })
  const tool = async () => (await send('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'save_lesson', arguments: { repo: REPO, text: 'Call 052-123-4567 when it breaks' } } })).body.result
  return { send, save, tool }
}

describe('personal details', () => {
  it('are saved with a warning unless the team says otherwise', async () => {
    const { send, save, tool } = team()
    expect((await send('GET', '/v1/whoami')).body.personalData).toBe('warn')
    expect((await save()).body).toMatchObject({ ok: true, warning: expect.stringContaining('an email address') })
    const out = await tool()
    expect(out.isError).toBeFalsy()
    expect(out.content.at(-1).text).toContain('a phone number')
    expect((await send('GET', `/v1/learnings?repo=${REPO}&review=1`)).body.length).toBeGreaterThan(0)
  })

  it('are refused, or not mentioned, as the creator chooses', async () => {
    const { send, save, tool } = team()
    expect((await send('POST', '/v1/settings/review', { personalData: 'block' })).body.personalData).toBe('block')
    expect(await save()).toMatchObject({ status: 400, body: { error: expect.stringContaining('does not store personal details') } })
    expect((await tool()).isError).toBe(true)
    expect((await send('POST', '/v1/settings/review', { personalData: 'off' })).body.personalData).toBe('off')
    expect((await save()).body.warning).toBeUndefined()
    expect((await send('POST', '/v1/settings/review', { personalData: 'maybe' })).status).toBe(400)
  })

  it('are told from ordinary text', () => {
    expect(findPersonal('ID 123456782')).toBe('an ID number')
    expect(findPersonal('+972 52 123 4567')).toBe('a phone number')
    for (const fine of ['git@github.com:acme/shop.git', 'noreply@anthropic.com', 'dana@example.com', 'build 123456789', 'version 0.17.2 at 2026-12-29 15:26', 'port 8787, sha 0521234567ab', 'run npm i left-pad@1.3.0'])
      expect(findPersonal(fine), fine).toBeNull()
    expect(personalIn([{ user: 'dana@acme.co.il', files: [{ content: 'mail ops@acme.co.il' }] }])).toEqual({ field: 'content', what: 'an email address' })
  })
})
