import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, type Decision, type Settings } from '../../shared/types'
import { SessionManager } from '../sessions'
import { KnowledgeService } from './service'

let home: string
let settings: Settings
const folder = (name: string) => {
  const d = join(home, name)
  mkdirSync(d)
  return d
}
const make = () => new KnowledgeService(() => settings, home, join(home, 'knowledge-mcp.js'), async () => '/usr/bin/node')

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'backfill-'))
  writeFileSync(join(home, 'knowledge-mcp.js'), 'x')
  settings = { ...DEFAULT_SETTINGS, knowledgeDir: folder('vault') }
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

const lesson = (id: string, repo: string, text: string, status?: string) => ({ id, repo, text, author: 'Dana', session: '', agent: 'claude', createdAt: '2026-03-01T00:00:00Z', ...(status ? { status } : {}) })
const decision = (over: Partial<Decision> = {}): Decision => ({
  id: 'h1', repo: 'github.com/acme/api', kind: 'decision', subject: 'n-77', text: 'Keep money in cents\nRounding differs between services.', actor: 'Sam', by: 'person', at: '2026-02-01T00:00:00Z', ...over
})

describe('building the vault from history', () => {
  it('writes the lessons of repositories no session is open on, and past decisions', async () => {
    const k = make()
    const lessons = [lesson('a', 'github.com/acme/shop', 'Start the database before the tests.'), lesson('b', 'github.com/acme/api', 'Never retry a payment twice.'), lesson('c', 'github.com/acme/api', 'Only suggested so far.', 'suggested')]
    const team = { name: 'Acme', learnings: async (repo: string) => (repo === 'all' ? lessons : []), decisions: async () => [decision(), decision({ id: 'h2', kind: 'approved', subject: 'a', text: 'Start the database before the tests.' })] }
    // No session is open at all.
    await SessionManager.prototype.backfillVault.call({ knowledge: k, teams: { all: () => [team] } } as never)
    const notes = k.vault()!.notes()
    expect(notes.map((n) => [n.type, n.title]).sort()).toEqual([
      ['decision', 'Keep money in cents'],
      ['lesson', 'Never retry a payment twice'],
      ['lesson', 'Start the database before the tests']
    ])
    // An imported decision is not written back to the history as a new one.
    expect(k.pendingDecisions()).toEqual([])
  })

  it('makes no note of a decision whose words were erased', async () => {
    const k = make()
    expect(await k.importDecisions('Acme', [decision({ text: 'Erased by Dana on 2026-12-29.', subject: 'Erased by Dana on 2026-12-29.' })])).toBe(0)
  })

  it('goes on to the next team when one cannot be read, and does nothing while the vault is off', async () => {
    const k = make()
    const broken = { name: 'Down', learnings: async () => Promise.reject(new Error('offline')), decisions: async () => [] }
    const fine = { name: 'Acme', learnings: async () => [lesson('a', 'r', 'Still arrives.')], decisions: async () => [] }
    await SessionManager.prototype.backfillVault.call({ knowledge: k, teams: { all: () => [broken, fine] } } as never)
    expect(k.vault()!.notes()).toHaveLength(1)
    settings = { ...DEFAULT_SETTINGS }
    await SessionManager.prototype.backfillVault.call({ knowledge: k, teams: { all: () => [fine] } } as never)
    expect(await k.importDecisions('Acme', [decision()])).toBe(0)
  })

  it('gives a newly chosen folder everything again, but not a note you deleted from the same one', async () => {
    const first = settings.knowledgeDir
    const k = make()
    const lessons = [lesson('a', 'r', 'Start the database first.')]
    expect(await k.importLessons('Acme', lessons)).toBe(1)
    rmSync(join(first, 'AgentDeck', k.vault()!.notes()[0].path!))
    expect(await make().importLessons('Acme', lessons)).toBe(0)
    settings = { ...settings, knowledgeDir: folder('second') }
    expect(await make().importLessons('Acme', lessons)).toBe(1)
  })

  it('does not copy your own decision note a second time', async () => {
    const k = make()
    await k.vault()!.save({ title: 'Use one queue', body: 'Two queues lost jobs.', type: 'decision' }, { project: 'r', author: 'Amit', agent: '', session: '', team: 'Acme', origin: 'agent' })
    const mine = k.vault()!.notes()[0]
    expect(await k.importDecisions('Acme', [decision({ repo: 'r', subject: mine.id, text: 'Use one queue\nTwo queues lost jobs.' })])).toBe(0)
    expect(k.vault()!.notes()).toHaveLength(1)
  })

  it('writes each note once when two imports run at the same time', async () => {
    const k = make()
    const lessons = ['Start the database before the tests.', 'Never retry a payment twice.', 'Seed the cache first.'].map((text, i) => lesson(`l${i}`, 'r', text))
    const added = await Promise.all([k.importLessons('Acme', lessons), k.importLessons('Acme', lessons)])
    expect(added[0] + added[1]).toBe(3)
    expect(k.vault()!.notes()).toHaveLength(3)
  })
})
