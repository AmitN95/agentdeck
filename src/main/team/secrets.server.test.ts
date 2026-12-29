// The server refuses keys and passwords in anything shared with a team, from the app's routes and from an agent's tools.
import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
// @ts-expect-error plain JavaScript module
import { teamServer } from '../../../server/core.mjs'
// @ts-expect-error plain JavaScript module
import { d1 } from '../../../server/d1.mjs'
import { findSecret, secretIn, secretMessage } from '../../../server/secrets.mjs'
// @ts-expect-error plain JavaScript module
import { findPersonal } from '../../../server/personal.mjs'
// @ts-expect-error plain JavaScript module
import { openD1 } from '../../../scripts/team-test/d1.mjs'

const OWNER = 'o'.repeat(40)
const REPO = 'github.com/acme/shop'
// Put together here, so that the file itself holds nothing shaped like a key.
const GITHUB = `ghp_${'a1B2'.repeat(9)}`

function team() {
  const pool = d1(openD1())
  const server = teamServer({ pool, adminTokens: [OWNER] })
  const send = async (method: string, path: string, body?: unknown, more: Record<string, string> = {}) => {
    const res = await server.fetch(new Request(`https://team.test${path}`, { method, headers: { authorization: `Bearer ${OWNER}`, 'content-type': 'application/json', ...more }, ...(body ? { body: JSON.stringify(body) } : {}) }), {})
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

  it('reads a large hostile text in a moment', () => {
    const size = 1_000_000
    for (const piece of ['eyJ-', 'eyJ.', 'sk-', 'a://a:', 'password_', 'secret-a_', 'token=', 'Bearer ', 'rt_', '-----BEGIN ', 'aws_secret_access_key', '0', 'a', '@a.', '+1 ', 'api_key=a-', 'token: ', 'secret = "', 'eyJaaaaaaaaaaa.eyJ']) {
      // And ending in each thing that could make a match fail at the very end and start over.
      for (const end of ['', '(', '!', '.x']) {
        const text = piece.repeat(Math.ceil(size / piece.length)) + end
        const started = performance.now()
        findSecret(text)
        findPersonal(text)
        expect(performance.now() - started, piece + end).toBeLessThan(1_500)
      }
    }
  })

  it('takes a name, a placeholder or code for what it is, and finds keys under longer names', () => {
    for (const fine of ['sk-learn-pipeline-for-the-classification', 'sk-add-new-feature-flag-support-now', 'postgres://user:password@localhost:5432/db', 'https://user:${TOKEN}@github.com/a/b', 'const token = getAccessTokenFromHeader2(req)', 'secret: 8c1f6a2e-0b7d-4c3a-9a51-2f0d6e4b9c11', 'token = config.auth2.sessionTokenValue', 'Bearer <token from the vault>'])
      expect(findSecret(fine), fine).toBeNull()
    const hex = '0f3a9c1d7b2e4f6a8c0d1e3f5a7b9c2d'
    for (const secret of [`CLIENT_SECRET=${hex}`, `GITHUB_TOKEN=${hex}`, `DB_PASSWORD: ${hex}`, `SECRET_KEY="${hex}"`, `password: ${hex}.`, `glpat-${'a1B2'.repeat(5)}`, `npm_${'a1B2'.repeat(9)}`, `Authorization: Bearer ${hex}`, `https://hooks.slack.com/services/T0000000000/B0000000000/${'a1B2'.repeat(6)}`])
      expect(findSecret(secret), secret).not.toBeNull()
  })

  it('are not stored through a repository’s address, a deep list or what a client calls itself', async () => {
    const { send, tool, stored } = team()
    expect((await send('POST', '/v1/learnings', lesson({ repo: `https://${GITHUB}@github.com/acme/shop` }))).status).toBe(400)
    let deep: unknown = GITHUB
    for (let i = 0; i < 30; i++) deep = [deep]
    expect((await send('POST', '/v1/learnings', lesson({ topics: deep }))).body.error).toContain('too deeply')
    expect(await stored('learnings')).toEqual([])
    expect((await tool('start_session', { repo: REPO, title: 'Look' })).isError).toBeFalsy()
    await send('POST', '/mcp', { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'save_lesson', arguments: { repo: REPO, text: 'Run the seed first' } } }, { 'user-agent': GITHUB })
    expect(JSON.stringify([await stored('learnings'), await stored('decisions'), await stored('presence')])).not.toContain('ghp_')
  })

  it('keeps the other sessions on the board when one title holds a key', async () => {
    const { send, stored } = team()
    const row = (id: string, title: string, repo = REPO) => ({ id, repo, user: 'Dana', machine: 'mac', title, branch: 'main', agent: 'claude', status: 'running' })
    const out = await send('PUT', '/v1/presence', [row('a', `deploy ${GITHUB}`), row('b', 'Fix login'), row('c', 'x', `https://${GITHUB}@github.com/acme/shop`)])
    expect(out.status).toBe(200)
    expect(out.body.warning).toContain('looks like it holds')
    expect((await stored('presence')).map((p: any) => [p.id, p.title]).sort()).toEqual([['a', 'Session'], ['b', 'Fix login']])
  })
})
