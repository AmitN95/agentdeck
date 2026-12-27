import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type AtomicChat, type Session } from '../shared/types'
import { KnowledgeService } from './knowledge/service'
import { Vault } from './knowledge/vault'
import { sessionMetrics } from './metrics'
import { piDir } from './pi'
import { Retro } from './retro'
import { Team } from './team'
import { LessonsService, type Who } from './team/lessons'
import { Teams } from './team/registry'

/** How an Atomic Chat session and conversation reach the rest of AgentDeck. */
let dir: string
const before = { home: process.env.AGENTDECK_HOME, claude: process.env.CLAUDE_CONFIG_DIR, codex: process.env.CODEX_HOME }
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'atomic-wiring-'))
  process.env.AGENTDECK_HOME = dir
  process.env.CLAUDE_CONFIG_DIR = join(dir, 'claude')
  process.env.CODEX_HOME = join(dir, 'codex')
  writeFileSync(join(dir, 'server.js'), '')
})
afterEach(() => {
  for (const [key, value] of [['AGENTDECK_HOME', before.home], ['CLAUDE_CONFIG_DIR', before.claude], ['CODEX_HOME', before.codex]] as const) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  rmSync(dir, { recursive: true, force: true })
})

// Both the lessons and the knowledge services take their part of this.
const who = { sessionId: 'ab12', title: 't', agent: 'atomic', repoKey: 'github.com/acme/shop', worktree: '', teamDir: '', teamId: 'default', author: 'a', team: 'T' } as const
const forLessons = who as unknown as Who
const said = (role: string, text: string, extra: object = {}) => JSON.stringify({ type: 'message', message: { role, content: [{ type: 'text', text }], ...extra } })
const conversation = (worktree: string) => {
  const folder = join(piDir(worktree), 'sessions', 'x')
  mkdirSync(folder, { recursive: true })
  const report = `The import fails because of a byte order mark. ${'Strip it before parsing. '.repeat(10)}`
  writeFileSync(join(folder, 'a.jsonl'), [said('user', 'why does the import fail?'), said('assistant', report, { model: 'qwen', usage: { input: 5, output: 7 } }), said('assistant', 'ok')].join('\n'))
}

describe('Atomic Chat in the rest of AgentDeck', () => {
  it('is held to the lessons by an extension, and gets the tools over HTTP with no node', async () => {
    writeFileSync(join(dir, 'lessons-hook.js'), '')
    const withNode = new LessonsService(dir, join(dir, 'server.js'), async () => '/usr/bin/node')
    const wired = await withNode.extras(forLessons)
    expect(wired?.mcp?.['agentdeck-lessons']).toMatchObject({ command: '/usr/bin/node' })
    expect(wired?.flags).toContain('pi-lessons.js')
    expect(Object.keys(wired?.env ?? {})).toEqual(['AGENTDECK_LESSONS', 'AGENTDECK_HOOK_RUNNER'])
    const without = new LessonsService(dir, join(dir, 'server.js'), async () => null)
    const e = await without.extras({ ...forLessons, teamDir: dir, team: new Team(dir) })
    expect(e?.mcp?.['agentdeck-lessons']).toMatchObject({ type: 'http' })
    expect(e?.flags).toContain('pi-lessons.js')
    expect(e?.env?.AGENTDECK_STOP).toContain('/stop')
    await (without as unknown as { http: { close(): Promise<void> } }).http.close()
  })

  it('gets the knowledge tools of your vault', async () => {
    const vault = join(dir, 'vault')
    mkdirSync(vault)
    const knowledge = new KnowledgeService(() => ({ ...DEFAULT_SETTINGS, knowledgeDir: vault }), dir, join(dir, 'server.js'), async () => '/usr/bin/node')
    expect((await knowledge.extras(who))?.mcp?.['agentdeck-knowledge']).toBeTruthy()
  })

  it('counts a session’s tokens from its own agent’s record', () => {
    conversation('/w/fix')
    const s = { id: '1', agent: 'atomic', worktree: '/w/fix', createdAt: Date.now() } as unknown as Session
    expect(sessionMetrics(s)).toMatchObject({ model: 'qwen' })
  })

  it('counts its sessions and app conversations in Build from past work', async () => {
    const app = join(dir, 'app')
    conversation(app)
    const chat = join(dir, 'chat.jsonl')
    writeFileSync(chat, JSON.stringify({ role: 'user', content: [{ type: 'text', text: { value: 'how do we release on this project?' } }] }))
    mkdirSync(join(dir, 'vault'))
    const retro = new Retro(join(dir, 'retro.json'), {
      repos: async () => [{ path: app, key: who.repoKey, worktrees: join(dir, 'trees'), live: [] }],
      chats: async () => [{ file: chat, repo: who.repoKey }],
      vault: () => new Vault(join(dir, 'vault')),
      ask: vi.fn(async () => '[]')
    })
    expect((await retro.plan()).conversations).toBe(2)
  })

  it('tells each team about its own live conversations, and withdraws them when they end', async () => {
    const sent: unknown[][] = []
    const gone: string[][] = []
    let broken = false
    const team = new Team(dir, join(dir, 'teams', 't1'), 't1')
    team.backend = {
      ...team.backend,
      kind: 'selfhosted',
      upsertPresence: async (rows: unknown[]) => {
        if (broken) throw new Error('down')
        sent.push(rows)
      },
      removePresence: async (ids: string[]) => void gone.push(ids),
      listRepoRules: async () => []
    } as typeof team.backend
    const chat = { id: 'c1', title: 'secret', model: 'qwen', status: 'running', repoKey: who.repoKey, teamId: 't1' } as unknown as AtomicChat
    await team.publishChats([])
    expect(sent).toEqual([])
    const all = { all: () => [team] } as unknown as Teams
    await Teams.prototype.publishChats.call(all, [chat, { ...chat, id: 'c2', teamId: 'other' }])
    expect(sent.at(-1)).toMatchObject([{ id: 'atomic-c1', model: 'qwen' }])
    broken = true
    await team.publishChats([])
    broken = false
    await team.publishChats([])
    expect(gone.at(-1)).toEqual(['atomic-c1'])
  })
})
