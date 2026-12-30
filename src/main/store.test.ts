import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Session } from '../shared/types'

/** store.ts reads AGENTDECK_HOME when it loads: a fresh copy per home. */
async function load(home: string) {
  vi.stubEnv('AGENTDECK_HOME', home)
  vi.resetModules()
  return import('./store')
}

describe('the state folder', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('makes a private home with worktrees and context folders, and tightens one that exists', async () => {
    const home = join(mkdtempSync(join(tmpdir(), 'adk-store-')), 'home')
    const store = await load(home)
    expect(store.HOME).toBe(home)
    expect(store.WORKTREES).toBe(join(home, 'worktrees'))
    expect(store.CONTEXT).toBe(join(home, 'context'))
    expect(existsSync(store.WORKTREES) && existsSync(store.CONTEXT)).toBe(true)
    if (process.platform !== 'win32') {
      expect(statSync(home).mode & 0o777).toBe(0o700)
      const open = mkdtempSync(join(tmpdir(), 'adk-store-'))
      const { chmodSync } = await import('node:fs')
      chmodSync(open, 0o755)
      await load(open)
      expect(statSync(open).mode & 0o777).toBe(0o700)
    }
  })

  it('saves sessions and loads them back as exited: processes do not survive a restart', async () => {
    const home = mkdtempSync(join(tmpdir(), 'adk-store-'))
    const store = await load(home)
    expect(store.loadSessions()).toEqual([])
    const s = { id: 'a', title: 'T', agent: 'claude', status: 'running', repo: '/r', worktree: '/w' } as Session
    store.saveSessions([s])
    expect(existsSync(join(home, 'state.json.tmp'))).toBe(false)
    expect(JSON.parse(readFileSync(join(home, 'state.json'), 'utf8'))).toEqual({ sessions: [s] })
    expect(store.loadSessions()).toEqual([{ ...s, status: 'exited' }])
    writeFileSync(join(home, 'state.json'), '{ broken')
    expect(store.loadSessions()).toEqual([])
  })

  it('forgets a handoff that was under way, and skips what is not a session', async () => {
    const home = mkdtempSync(join(tmpdir(), 'adk-store-'))
    const store = await load(home)
    const s = { id: 'a', agent: 'claude', repo: '/r', worktree: '/w' }
    writeFileSync(join(home, 'state.json'), JSON.stringify({ sessions: [{ ...s, handoff: 'wrapping-up', idle: true }, null, { id: 'b' }] }))
    expect(store.loadSessions()).toEqual([{ ...s, title: 'Session', status: 'exited' }])
    for (const wrong of ['{}', 'null', '[]', '{"sessions": 3}']) {
      writeFileSync(join(home, 'state.json'), wrong)
      expect(store.loadSessions()).toEqual([])
    }
  })
})
