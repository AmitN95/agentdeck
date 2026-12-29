// The server refuses keys and passwords in anything shared with a team, from the app's routes and from an agent's tools.
import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
// @ts-expect-error plain JavaScript module
import { teamServer } from '../../../server/core.mjs'
// @ts-expect-error plain JavaScript module
import { d1 } from '../../../server/d1.mjs'
import { findSecret, secretIn, secretMessage } from '../../../server/secrets.mjs'
// @ts-expect-error plain JavaScript module
import { openD1 } from '../../../scripts/team-test/d1.mjs'

const OWNER = 'o'.repeat(40)
const REPO = 'github.com/acme/shop'
// Put together here, so that the file itself holds nothing shaped like a key.
const GITHUB = `ghp_${'a1B2'.repeat(9)}`

function team() {
  const pool = d1(openD1())
  const server = teamServer({ pool, adminTokens: [OWNER] })
  const send = async (method: string, path: string, body?: unknown) => {
    const res = await server.fetch(new Request(`https://team.test${path}`, { method, headers: { authorization: `Bearer ${OWNER}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }), {})
    return { status: res.status, body: (await res.json()) as any }
  }
  const tool = async (name: string, args: object) => (await send('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })).body.result
  const stored = async (table: string) => (await pool.query(`select * from ${table}`, [])).rows
  return { send, tool, stored }
}

const lesson = (more: object) => ({ id: randomUUID(), repo: REPO, text: 'Run the seed first', author: 'Dana', session: 's', agent: 'claude', createdAt: new Date().toISOString(), ...more })

describe('keys and passwords', () => {
  it('are refused from the app’s routes, by name of the field and without repeating them', async () => {
    const { send, stored } = team()
    for (const [path, body] of [
      ['/v1/learnings', lesson({ text: `use ${GITHUB} to clone` })],
      ['/v1/learnings', lesson({ session: `fix ${GITHUB}` })],
      ['/v1/learnings', lesson({ topics: ['postgres://admin:hunter2@db.acme.test/shop'] })],
      ['/v1/decisions', { id: randomUUID(), repo: REPO, kind: 'decision', subject: 'Deploys', text: 'password = Sup3rSecretValue1234', actor: 'Dana', by: 'person', at: new Date().toISOString() }]
    ] as const) {
      const out = await send('POST', path, body)
      expect(out.status).toBe(400)
      expect(out.body.error).toContain('looks like it holds')
      expect(JSON.stringify(out.body)).not.toContain('ghp_')
      expect(JSON.stringify(out.body)).not.toContain('hunter2')
    }
    expect(await stored('learnings')).toEqual([])
    expect(await stored('decisions')).toEqual([])
    expect((await send('POST', '/v1/learnings', lesson({}))).status).toBe(200)
  })

  it('are refused from an agent’s tools, before the tool runs', async () => {
    const { tool, stored } = team()
    const refused = await tool('save_lesson', { repo: REPO, text: `the token is ${GITHUB}` })
    expect(refused.isError).toBe(true)
    expect(refused.content[0].text).toBe('"text" looks like it holds a GitHub token. Take it out and send it again: keys and passwords are not stored for the team.')
    expect((await tool('start_session', { repo: REPO, title: `deploy with ${GITHUB}` })).isError).toBe(true)
    expect(await stored('learnings')).toEqual([])
    expect(await stored('presence')).toEqual([])
    // A CI checkout's remote carries its own token, and only the repository's name is kept of it.
    expect((await tool('start_session', { repo: `https://x-access-token:${GITHUB}@github.com/acme/shop.git`, title: 'Build' })).isError).toBeFalsy()
  })

  it('are found wherever they sit, and ordinary text is left alone', () => {
    expect(secretIn([{ files: [{ path: 'SKILL.md', content: '-----BEGIN OPENSSH PRIVATE KEY-----' }] }])).toEqual({ field: 'content', what: 'a private key' })
    expect(secretIn({ [GITHUB]: true })).toEqual({ field: '', what: 'a GitHub token' })
    expect(secretMessage({ field: '', what: 'a JWT' })).toMatch(/^This looks like it holds a JWT\./)
    expect(secretIn({ repo: 'git@github.com:acme/shop.git', count: 3, on: true, none: null })).toBeNull()
    for (const fine of ['set TOKEN from the vault', 'the refresh_token_rotation_policy_for_every_client setting', 'see https://docs.acme.test/keys', 'password: ${DB_PASSWORD}'])
      expect(findSecret(fine)).toBeNull()
  })
})
