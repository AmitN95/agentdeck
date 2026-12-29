import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { agentCommand } from './commands'
import { parsePiUsage, piRecap } from './metrics'
import { askPi, hasPiConversation, piBinaries, piDir, piFiles, preparePi } from './pi'
import { parsePi } from './tools/reader'

let dir: string
let was: string | undefined
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pi-'))
  was = process.env.AGENTDECK_HOME
  process.env.AGENTDECK_HOME = dir
})
afterEach(() => {
  if (was === undefined) delete process.env.AGENTDECK_HOME
  else process.env.AGENTDECK_HOME = was
  rmSync(dir, { recursive: true, force: true })
})

const served = { url: 'http://127.0.0.1:1337', prefix: '/v1', key: '', models: [{ id: 'qwen', window: 32768 }, { id: 'gemma' }] }
const entry = (message: object) => JSON.stringify({ type: 'message', timestamp: '2026-12-27T10:00:00Z', message })
const transcript = [
  JSON.stringify({ type: 'session', cwd: '/w' }),
  entry({ role: 'user', content: [{ type: 'text', text: 'run the tests' }] }),
  entry({ role: 'assistant', model: 'qwen', content: [{ type: 'toolCall', id: 'c1', name: 'bash', arguments: { command: 'npm test' } }], usage: { input: 100, output: 10, cacheRead: 20 } }),
  entry({ role: 'toolResult', toolCallId: 'c1', content: [{ type: 'text', text: 'ok' }], isError: false, durationMs: 5 }),
  entry({ role: 'assistant', model: 'qwen', content: [{ type: 'text', text: 'All pass.' }], usage: { input: 150, output: 4 } })
].join('\n')

describe('Atomic Chat’s own agent', () => {
  it('is the one inside the app', () => {
    expect(piBinaries({}, 'darwin', '/Users/a')[0]).toBe(join('/Applications', 'Atomic Chat.app/Contents/Resources/resources/pi/pi'))
  })

  it('is looked for where each system installs the app, or where you say', () => {
    expect(piBinaries({ AGENTDECK_PI: '/x/pi' })).toEqual(['/x/pi'])
    expect(piBinaries({ LOCALAPPDATA: '/l' }, 'win32', '/h')[0]).toContain('pi.exe')
    expect(piBinaries({}, 'win32', '/h')[0]).toContain('AppData')
    expect(piBinaries({}, 'linux', '/h')[0]).toContain('/usr/lib/Atomic Chat')
  })

  it('has its saved conversations found, per worktree', () => {
    expect(hasPiConversation('/w/fix')).toBe(false)
    const at = join(piDir('/w/fix'), 'sessions', '--w-fix--')
    mkdirSync(at, { recursive: true })
    writeFileSync(join(at, 'a.jsonl'), transcript)
    writeFileSync(join(at, 'notes.txt'), '')
    expect(piFiles('/w/fix')).toEqual([join(at, 'a.jsonl')])
    expect(hasPiConversation('/w/fix')).toBe(true)
  })

  it('reports an agent that could not answer the supervisor', async () => {
    await expect(askPi(join(dir, 'missing'), 'qwen', served, 'hi')).rejects.toThrow()
  })

  // A shell script stands in for the agent.
  it.skipIf(process.platform === 'win32')('answers the supervisor with no tools, the prompt on stdin', async () => {
    const pi = join(dir, 'pi')
    writeFileSync(pi, '#!/bin/sh\necho "$@"\ncat\n')
    chmodSync(pi, 0o755)
    const out = await askPi(pi, 'qwen', served, 'what now?')
    expect(out).toContain('--no-tools')
    expect(out).toContain('what now?')
  })

  it('is told where Atomic serves, which model, its window and the notes servers, in a folder of its own', async () => {
    const at = preparePi('/w/fix', 'qwen', served, { notes: { command: 'node' } })
    expect(at.startsWith(dir)).toBe(true)
    const read = (f: string) => JSON.parse(readFileSync(join(at, f), 'utf8'))
    // The session asks before it runs commands.
    expect(readFileSync(join(piDir('/w/fix'), 'extensions', 'agentdeck-approval.js'), 'utf8')).toContain("pi.on('tool_call'")
    expect(read('models.json').providers.atomic).toMatchObject({ baseUrl: 'http://127.0.0.1:1337/v1', apiKey: 'atomic', models: [{ id: 'qwen', contextWindow: 32768, maxTokens: 8192 }, { id: 'gemma' }] })
    expect(read('settings.json')).toMatchObject({ defaultProvider: 'atomic', defaultModel: 'qwen', compaction: { modelOverrides: { 'atomic/qwen': { reserveTokens: 8192 } } } })
    expect(read('mcp.json').mcpServers.notes).toEqual({ command: 'node', exposure: 'direct' })
    // A choice made inside the session is kept.
    writeFileSync(join(at, 'settings.json'), JSON.stringify({ theme: 'light' }))
    preparePi('/w/fix', 'qwen', served)
    expect(read('settings.json').theme).toBe('light')
  })

  it('starts with the model, the pointers to lessons, and a first message that cannot be read as a flag', () => {
    const cmd = agentCommand('atomic', '/x/pi', false, '/w/fix', '-h', 'qwen', { flags: "-e '/x/pi-lessons.js'", hint: 'Search notes first.' })
    expect(cmd).toContain("-e '/x/pi-lessons.js' --append-system-prompt")
    expect(cmd).toContain('--provider atomic --model')
    expect(cmd).toContain('LEARNINGS.md')
    expect(cmd).toContain('Search notes first.')
    expect(cmd).toMatch(/ -- .-h.$/)
    expect(agentCommand('atomic', '/x/pi', true, '/w/fix', undefined, 'qwen')).not.toContain('--continue')
  })

  it('has its conversations read for metrics, handoff and tools', () => {
    expect(parsePiUsage(transcript)).toMatchObject({ turns: 1, toolCalls: 1, context: 150, model: 'qwen', tokens: { input: 250, output: 14, cacheRead: 20 } })
    expect(piRecap(transcript)).toEqual({ asks: ['run the tests'], lastReport: 'All pass.' })
    expect(parsePi(transcript, '/w')).toMatchObject([{ kind: 'bash', raw: 'npm test', ok: true, ms: 5 }])
  })
})
