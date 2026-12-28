import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { writeWebSetup } from './webagent'

let dir: string
const json = (file: string) => JSON.parse(readFileSync(join(dir, file), 'utf8'))
const put = (file: string, text: string) => writeFileSync(join(dir, file), text)

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ad-web-'))
  execFileSync('git', ['init', '-q'], { cwd: dir })
  mkdirSync(join(dir, '.claude'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('setting a project up for Claude Code on the web', () => {
  it('writes the reporter, its hooks and the team server, with no address or token in them', async () => {
    rmSync(join(dir, '.claude'), { recursive: true })
    const done = await writeWebSetup(dir)
    expect(done.files).toEqual(['.claude/agentdeck-reporter.mjs', '.claude/settings.json', '.mcp.json'])
    expect(done.ignored).toEqual([])
    expect(readFileSync(join(dir, done.files[0]), 'utf8')).toBe(readFileSync('server/reporter.mjs', 'utf8'))
    expect(json('.mcp.json').mcpServers['agentdeck-team']).toEqual({ type: 'http', url: '${AGENTDECK_URL}/mcp', headers: { Authorization: 'Bearer ${AGENTDECK_TOKEN}' } })
    const hooks = json('.claude/settings.json').hooks
    expect(hooks.SessionStart[0].hooks[0]).not.toHaveProperty('async')
    expect(hooks.Stop[0].hooks[0].async).toBe(true)
    expect(hooks.PreToolUse[0].matcher).toBe('AskUserQuestion')
  })

  it('runs the reporter in a cloud session only', async () => {
    await writeWebSetup(dir)
    put('.claude/agentdeck-reporter.mjs', "console.log('ran', process.env.NODE_USE_ENV_PROXY)")
    const command = json('.claude/settings.json').hooks.SessionStart[0].hooks[0].command
    const run = (remote: string) => execFileSync('bash', ['-c', command], { env: { ...process.env, CLAUDE_PROJECT_DIR: dir, CLAUDE_CODE_REMOTE: remote } }).toString()
    expect(run('')).toBe('')
    expect(run('true')).toBe('ran 1\n')
  })

  it('keeps what the project already has, and is safe to run again', async () => {
    put('.claude/settings.json', JSON.stringify({ model: 'opus', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'make lint' }] }] } }))
    put('.mcp.json', JSON.stringify({ mcpServers: { db: { command: 'db' } } }))
    await writeWebSetup(dir)
    const first = json('.claude/settings.json')
    await writeWebSetup(dir)
    expect(json('.claude/settings.json')).toEqual(first)
    expect(first.model).toBe('opus')
    expect(first.hooks.Stop).toHaveLength(2)
    expect(first.hooks.Stop[0].hooks[0].command).toBe('make lint')
    expect(Object.keys(json('.mcp.json').mcpServers)).toEqual(['db', 'agentdeck-team'])
  })

  it('says which files git would not commit', async () => {
    put('.gitignore', '.claude/\n')
    expect((await writeWebSetup(dir)).ignored).toEqual(['.claude/agentdeck-reporter.mjs', '.claude/settings.json'])
  })

  it('changes nothing when a file of the project cannot be read', async () => {
    for (const [file, text, said] of [
      ['.mcp.json', '{ nope', 'not valid JSON'],
      ['.mcp.json', '[]', 'not a JSON object'],
      ['.claude/settings.json', '{"hooks":{"Stop":{}}}', 'not a list']
    ]) {
      put(file, text)
      await expect(writeWebSetup(dir)).rejects.toThrow(said)
      expect(readFileSync(join(dir, file), 'utf8')).toBe(text)
      expect(existsSync(join(dir, '.claude/agentdeck-reporter.mjs'))).toBe(false)
      rmSync(join(dir, file))
    }
  })

  it('refuses a folder without git, and a link that leads elsewhere', async () => {
    const plain = mkdtempSync(join(tmpdir(), 'ad-plain-'))
    await expect(writeWebSetup(plain)).rejects.toThrow('no .git')
    symlinkSync(join(plain, 'target.json'), join(dir, '.mcp.json'))
    await expect(writeWebSetup(dir)).rejects.toThrow('.mcp.json is a link')
    expect(existsSync(join(plain, 'target.json'))).toBe(false)
    rmSync(plain, { recursive: true })
  })
})
