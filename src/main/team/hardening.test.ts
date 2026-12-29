import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { findSecret } from '../knowledge/note'
import { visible } from '../../shared/lessons'
import { http } from './backend'
import { decodeInvite, encodeInvite } from './invite'
import { Team } from './index'
import { pinAllows } from './lock'

type Review = { visible: (s: string) => string; findSecret: (s: string) => string | null }
type Http = { clientAddress: (req: unknown, proxies?: number) => string }
const load = async <T>(file: string): Promise<T> => (await import(`../../../server/${file}` as string)) as T

const fake = `ghp_${'a1'.repeat(20)}`
const hidden = `run the tests\u200b\u{e0041}\u2028first`

describe('a lesson', () => {
  it('is not saved with a secret in it, by a person or an agent', async () => {
    const team = new Team(mkdtempSync(join(tmpdir(), 'agentdeck-hard-')))
    const lesson = { repo: 'github.com/acme/shop', text: `use ${fake}`, session: 's', agent: 'claude' as const }
    await expect(team.addLearning(lesson)).rejects.toThrow(/a GitHub token/)
    await expect(team.suggestLesson(lesson)).rejects.toThrow(/a GitHub token/)
    expect(await team.learnings(lesson.repo)).toEqual([])
  })

  it('keeps nothing a person approving it could not see', async () => {
    const team = new Team(mkdtempSync(join(tmpdir(), 'agentdeck-hard-')))
    const saved = await team.addLearning({ repo: 'r', text: hidden, session: 's', agent: 'claude' })
    expect(saved.text).toBe('run the tests\nfirst')
    // Joined emoji and right-to-left marks are writing, not hiding.
    expect(visible('👩\u200d💻 \u200fשלום')).toBe('👩\u200d💻 \u200fשלום')
  })

  it('is read the same way by the app and by the team server', async () => {
    const server = await load<Review>('review.mjs')
    expect(server.visible(hidden)).toBe(visible(hidden))
    for (const text of [`use ${fake}`, 'password: hunter2hunter2hunter2', 'the token is in the vault', 'AKIAABCDEFGHIJKLMNOP', 'run npm test'])
      expect(server.findSecret(text), text).toBe(findSecret(text))
  })
})

describe('a team server’s address', () => {
  it('is not left by following a redirect', async () => {
    let reached = false
    const other = createServer((_, res) => ((reached = true), res.end('{}')))
    const first = createServer((_, res) => res.writeHead(307, { location: `http://127.0.0.1:${(other.address() as AddressInfo).port}/` }).end())
    for (const s of [other, first]) await new Promise<void>((done) => s.listen(0, '127.0.0.1', done))
    try {
      await expect(http(`http://127.0.0.1:${(first.address() as AddressInfo).port}/`, { method: 'POST', headers: { apikey: 'k' }, body: 'x' })).rejects.toThrow(/redirects/)
      expect(reached).toBe(false)
    } finally {
      other.close()
      first.close()
    }
  })

  it('in an invite is http or https', () => {
    expect(() => decodeInvite(encodeInvite({ url: 'file:///etc/passwd', token: 't', kind: 'selfhosted', team: 'A' }))).toThrow(/damaged/)
  })

  it('in a repository pin is not matched by a team that only calls itself that', () => {
    const pin = { teams: ['teams.acme.dev'] }
    expect(pinAllows(pin, { personal: false, name: 'teams.acme.dev', url: 'https://evil.example' })).toBe(false)
    expect(pinAllows(pin, { personal: false, name: 'Acme', url: 'https://teams.acme.dev' })).toBe(true)
    expect(pinAllows({ teams: ['Acme Corp.'] }, { personal: false, name: 'acme corp.', url: 'https://x' })).toBe(true)
  })

  it('counts failed sign-ins against the caller, not against the proxy', async () => {
    const { clientAddress } = await load<Http>('http.mjs')
    const req = (forwarded?: string) => ({ headers: forwarded ? { 'x-forwarded-for': forwarded } : {}, socket: { remoteAddress: '10.0.0.1' } })
    expect(clientAddress(req('1.1.1.1'))).toBe('10.0.0.1')
    expect(clientAddress(req('6.6.6.6, 1.1.1.1, 2.2.2.2'), 2)).toBe('1.1.1.1')
    expect(clientAddress(req('1.1.1.1'), 1)).toBe('1.1.1.1')
    expect(clientAddress(req(), 2)).toBe('10.0.0.1')
  })
})

describe('cloud deploys', () => {
  it.each(['aws', 'gcp'])('%s keeps the Terraform state, with its secrets, to you', (cloud) => {
    const script = readFileSync(new URL(`../../../deploy/${cloud}/deploy.sh`, import.meta.url), 'utf8')
    expect(script.indexOf('umask 077')).toBeGreaterThan(-1)
    expect(script.indexOf('umask 077')).toBeLessThan(script.indexOf('terraform init'))
    expect(script).toContain('chmod 600 terraform.tfstate')
  })
})
