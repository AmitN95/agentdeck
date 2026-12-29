// The app against a real team server: what it refuses before sending, what it drops when the server refuses it, and erasing.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
// @ts-expect-error plain JavaScript module
import { teamServer } from '../../../server/core.mjs'
// @ts-expect-error plain JavaScript module
import { d1 } from '../../../server/d1.mjs'
// @ts-expect-error plain JavaScript module
import { openD1 } from '../../../scripts/team-test/d1.mjs'
import { sharedTitle } from '../../shared/types'
import { Team } from './index'

const OWNER = 'o'.repeat(40)
const REPO = 'github.com/acme/shop'
const KEY = `ghp_${'a1B2'.repeat(9)}`
const dirs: string[] = []
afterEach(() => {
  vi.unstubAllGlobals()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

async function connected(options: object = {}, token = OWNER) {
  const server = teamServer({ pool: d1(openD1()), adminTokens: [OWNER], ...options })
  const sent: string[] = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    sent.push(`${init.method ?? 'GET'} ${new URL(url).pathname}`)
    return server.fetch(new Request(url, init), {})
  })
  const home = mkdtempSync(join(tmpdir(), 'agentdeck-guards-'))
  dirs.push(home)
  const team = new Team(home)
  await team.setConfig({ backend: 'selfhosted', user: 'Dana', url: 'https://team.test', token })
  return { team, sent }
}
const input = (text: string) => ({ repo: REPO, text, session: 's', agent: 'claude' as const })

describe('a key in a lesson', () => {
  it('is refused on this computer, so it is never sent or kept in line', async () => {
    const { team, sent } = await connected()
    const before = sent.length
    await expect(team.addLearning(input(`use ${KEY}`))).rejects.toThrow('looks like it holds a GitHub token')
    await expect(team.suggestLesson(input(`use ${KEY}`))).rejects.toThrow('looks like it holds a GitHub token')
    expect(sent.slice(before)).toEqual([])
    expect(team.status().pending).toBe(0)
  })

  it('keeps a session’s title to itself when the title holds one', () => {
    expect(sharedTitle({ id: 'abc', title: `deploy ${KEY}` })).toBe('Session abc')
    expect(sharedTitle({ id: 'abc', title: 'deploy the shop' })).toBe('deploy the shop')
  })
})

describe('what the server will never take', () => {
  it('is said at once and not kept to be sent again', async () => {
    const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const { team } = await connected({ hostMembers: true, readOnly: () => true, signIn: async (t: string) => (t === 'r'.repeat(40) ? { id, name: 'Dana', role: 'member' } : null) }, 'r'.repeat(40))
    await expect(team.addLearning(input('Run the seed first'))).rejects.toThrow('can only read')
    await expect(team.suggestLesson(input('Run the seed first'))).rejects.toThrow('can only read')
    expect(team.status().pending).toBe(0)
  })
})

describe('erasing from the app', () => {
  it('is the admin’s, and takes the words out', async () => {
    const { team } = await connected()
    expect(await team.hasHelp()).toBe(true)
    expect(await team.canErase()).toBe(true)
    const saved = await team.addLearning(input('A customer’s details'))
    await team.erase('lesson', saved.id)
    expect((await team.learnings(REPO)).map((l) => l.text).join()).not.toContain('customer')
  })

  it('is not offered when the server cannot be reached, and help goes to the team’s own address', async () => {
    const { team } = await connected()
    expect(team.helpServer()).toBe('https://team.test')
    expect(await team.helpInApp()).toBe(true)
    const { team: cut } = await connected()
    vi.stubGlobal('fetch', async () => Promise.reject(new Error('offline')))
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 86_400_000)
    expect(await cut.canErase()).toBe(false)
    expect(await cut.hasHelp()).toBe(false)
    vi.restoreAllMocks()
  })

  it('is not offered without a team server', async () => {
    const home = mkdtempSync(join(tmpdir(), 'agentdeck-guards-'))
    dirs.push(home)
    const own = new Team(home)
    expect(await own.canErase()).toBe(false)
    expect(await own.hasHelp()).toBe(false)
    await expect(own.erase('lesson', 'x')).rejects.toThrow('Only the admin')
  })
})
