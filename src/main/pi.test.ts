import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { agentCommand } from './commands'
import { parsePiUsage, piRecap } from './metrics'
import { piBinaries, preparePi } from './pi'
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

const served = (async () => new Response(JSON.stringify({ data: [{ id: 'qwen', context_length: 32768 }, { id: 'gemma' }] }))) as typeof fetch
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
    expect(piBinaries({}, 'darwin', '/Users/a')[0]).toBe('/Applications/Atomic Chat.app/Contents/Resources/resources/pi/pi')
  })

  it('is told where Atomic serves, which model, its window and the notes servers, in a folder of its own', async () => {
    const at = await preparePi('/w/fix', 'qwen', { notes: { command: 'node' } }, served, { AGENTDECK_ATOMIC_DIR: dir })
    expect(at.startsWith(dir)).toBe(true)
    const read = (f: string) => JSON.parse(readFileSync(join(at, f), 'utf8'))
    expect(read('models.json').providers.atomic).toMatchObject({ baseUrl: 'http://127.0.0.1:1337/v1', apiKey: 'atomic', models: [{ id: 'qwen', contextWindow: 32768, maxTokens: 8192 }, { id: 'gemma' }] })
    expect(read('settings.json')).toMatchObject({ defaultProvider: 'atomic', defaultModel: 'qwen', compaction: { modelOverrides: { 'atomic/qwen': { reserveTokens: 8192 } } } })
    expect(read('mcp.json').mcpServers.notes).toEqual({ command: 'node', exposure: 'direct' })
    // A choice made inside the session is kept.
    writeFileSync(join(at, 'settings.json'), JSON.stringify({ theme: 'light' }))
    await preparePi('/w/fix', 'qwen', {}, served, { AGENTDECK_ATOMIC_DIR: dir })
    expect(read('settings.json').theme).toBe('light')
  })

  it('starts with the model, the pointers to lessons, and a first message that cannot be read as a flag', () => {
    const cmd = agentCommand('atomic', '/x/pi', false, '/w/fix', '-h', 'qwen', { flags: '', hint: 'Search notes first.' })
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
