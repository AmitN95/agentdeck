import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setAtomicRunner, writeAtomicPackage } from './atomic-package'
import { runHook } from './hook'
import { LessonsService } from './lessons'

let home: string
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'atomic-package-'))
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

/** Loads the written extension the way Pi would, and returns what it registered. */
async function load(dir: string) {
  const handlers: Record<string, (event: any, ctx: any) => any> = {}
  const tools: Record<string, any> = {}
  const { default: extension } = await import(/* @vite-ignore */ `${pathToFileURL(join(dir, 'index.js')).href}?${Math.random()}`)
  extension({ on: (name: string, f: (event: any, ctx: any) => any) => (handlers[name] = f), registerTool: (t: any) => (tools[t.name] = t) })
  return { handlers, tools }
}

describe('the package for agent tasks inside Atomic Chat', () => {
  it('is a Pi package Atomic can import', () => {
    const dir = writeAtomicPackage(home)
    expect(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))).toMatchObject({ name: 'agentdeck-lessons', keywords: ['pi-package'], pi: { extensions: ['index.js'] } })
  })

  it('does nothing while the switch is off', async () => {
    const { handlers, tools } = await load(writeAtomicPackage(home))
    expect(Object.keys(handlers)).toEqual([])
    expect(Object.keys(tools)).toEqual([])
  })

  it('gives the lessons, sends a task back once, and takes its answer through the hook script', async () => {
    // Stands in for lessons-hook.js: says what it was asked.
    const script = join(home, 'hook.cjs')
    writeFileSync(
      script,
      `const [a, b] = process.argv.slice(2)
if (a === 'save' || a === 'none') process.stdout.write(process.argv.slice(2).join('|'))
else process.stdout.write(JSON.stringify(b === 'start' ? { hookSpecificOutput: { additionalContext: 'Run make db first.' } } : { decision: 'block', reason: 'save a lesson' }))`
    )
    setAtomicRunner(home, { node: process.execPath, script, home })
    const { handlers, tools } = await load(writeAtomicPackage(home))
    const ctx = { cwd: home, sessionManager: { getSessionId: () => 'chat1' } }
    handlers.session_start({ reason: 'startup' }, ctx)
    expect(handlers.before_agent_start({ messageType: 'user', systemPrompt: 'You are Pi.' }, ctx).systemPrompt).toBe('You are Pi.\n\nRun make db first.')
    expect(handlers.agent_before_settle({ entries: [] }, ctx)).toMatchObject({ continue: true, entries: [{ content: 'save a lesson' }] })
    const saved = await tools.save_lesson.execute('1', { text: 'Tests need Docker.' }, undefined, undefined, ctx)
    expect(saved.content[0].text).toBe(`save|--home|${home}|--key|atomic-chat1|Tests need Docker.`)
    expect((await tools.no_lesson.execute('2', { reason: 'a typo' }, undefined, undefined, ctx)).content[0].text).toContain('none|')
  })

  it('is told to use its tools, and is written and switched off with the setting', async () => {
    const repo = join(home, 'shop')
    mkdirSync(repo)
    execFileSync('git', ['-C', repo, 'init', '-q'])
    const out = await runHook({ argv: ['atomic', 'start', '--home', home, '--tools'], env: {}, self: '/h.js', cwd: repo, input: async () => JSON.stringify({ cwd: repo, session_id: 'x' }) })
    expect(out).toContain('call save_lesson')

    mkdirSync(join(home, 'built'))
    for (const f of ['lessons-mcp.js', 'lessons-hook.js']) writeFileSync(join(home, 'built', f), '')
    const service = new LessonsService(home, join(home, 'built', 'lessons-mcp.js'), async () => '/usr/bin/node')
    await service.everywhere(true, {}, join(home, 'user'))
    expect(existsSync(join(home, 'atomic-runner.json'))).toBe(true)
    expect(existsSync(join(service.atomicPackage(), 'index.js'))).toBe(true)
    await service.everywhere(false, {}, join(home, 'user'))
    expect(existsSync(join(home, 'atomic-runner.json'))).toBe(false)
  })
})
