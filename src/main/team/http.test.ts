import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { startGate } from './gate'
import { LessonsHttp } from './http'
import type { Team } from './index'

const http = new LessonsHttp()
afterAll(() => http.close())
const ctx = { repo: 'github.com/acme/shop', agent: 'claude' as const, session: 's1' }
const call = (url: string, headers: Record<string, string>, body: unknown) => fetch(url, { method: 'POST', headers, body: JSON.stringify(body) })

describe('LessonsHttp', () => {
  it('serves the tools to the holder of the session token only', async () => {
    const saved: unknown[] = []
    const team = { suggestLesson: async (l: unknown) => (saved.push(l), {}) } as unknown as Team
    const { url, headers } = await http.register(team, ctx)
    const save = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'save_lesson', arguments: { text: 'x' } } }
    expect((await call(url, {}, save)).status).toBe(401)
    expect(saved).toHaveLength(0)
    expect(JSON.stringify(await (await call(url, headers, save)).json())).toContain('Saved as a suggestion')
    expect(saved).toEqual([{ repo: ctx.repo, text: 'x', agent: 'claude', session: 's1' }])
    expect((await call(url, headers, { jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202)
    await http.register(team, ctx)
    expect((await call(url, headers, save)).status).toBe(401)
  })

  it('answers the Stop hook of a machine with no node: sends the agent back once', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'http-stop-'))
    try {
      execFileSync('git', ['-C', repo, 'init', '-q'])
      const team = { dir: join(repo, '..', `${Date.now()}-team`) } as unknown as Team
      const { url, headers } = await http.register(team, ctx)
      const stop = url.replace('/mcp', '/stop')
      startGate(team.dir, ctx.session, repo)
      writeFileSync(join(repo, 'new.txt'), 'x')
      const first = await (await call(stop, headers, { cwd: repo, last_assistant_message: 'y'.repeat(100_000) })).json()
      expect(first).toMatchObject({ decision: 'block', reason: expect.stringContaining('no_lesson') })
      expect(await (await call(stop, headers, { cwd: repo, stop_hook_active: true })).json()).toEqual({})
      rmSync(team.dir, { recursive: true, force: true })
    } finally {
      rmSync(repo, { recursive: true, force: true })
    }
  })
})

it('answers 500, and goes on serving, when a request breaks', async () => {
  let broken = true
  const team = { hasHelp: async () => { if (broken) throw new Error('disk gone'); return false } } as unknown as Team
  const { url, headers } = await http.register(team, { ...ctx, session: 's-broken' })
  const list = { jsonrpc: '2.0', id: 1, method: 'tools/list' }
  const first = await call(url, headers, list)
  expect(first.status).toBe(500)
  expect(await first.text()).not.toContain('disk gone')
  broken = false
  expect((await call(url, headers, list)).status).toBe(200)
})
