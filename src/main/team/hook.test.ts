import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runHook } from './hook'
import { claudePlugin, claudeHooks, PI_EXTENSION } from './hooks'
import { LessonsService, type Who } from './lessons'
import { handle } from './mcp'
import { Team } from './index'
import { Teams } from './registry'

let home: string
let repo: string
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'lesson-hook-'))
  repo = join(home, 'shop')
  mkdirSync(repo)
  execFileSync('git', ['-C', repo, 'init', '-q'])
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

const run = (args: string[], input: object = {}, env: NodeJS.ProcessEnv = {}) =>
  runHook({ argv: [...args], env, self: '/h/lessons-hook.js', cwd: repo, input: async () => JSON.stringify(input) })
const hook = (tool: string, event: string, input: object = {}, env: NodeJS.ProcessEnv = {}, ...more: string[]) => run([tool, event, '--home', home, ...more], { cwd: repo, session_id: 'abc', ...input }, env)
const change = () => writeFileSync(join(repo, `${Math.random()}.txt`), 'x')

describe('the hook script', () => {
  it('gives a session started outside AgentDeck its lessons, holds it to the rule, and takes its answer', async () => {
    await new Teams(home).get('personal').addLearning({ repo: 'local/shop', text: 'Run make db first.', agent: 'claude', session: '' })
    const started = JSON.parse(await hook('claude', 'start')).hookSpecificOutput.additionalContext as string
    expect(started).toContain('Run make db first.')
    expect(started).toContain('--key "claude-abc"')
    expect(await hook('claude', 'stop')).toBe('')
    change()
    expect(JSON.parse(await hook('claude', 'stop'))).toMatchObject({ decision: 'block' })
    expect(await run(['save', '--home', home, '--key', 'claude-abc', 'Tests need Docker.'])).toContain('Saved as a suggestion')
    expect(await run(['save', '--home', home, '--key', 'claude-abc', 'Tests need Docker.'])).toContain('already known')
    expect(await hook('claude', 'stop')).toBe('')
    expect(await run(['none', '--home', home, '--key', 'claude-abc', 'a typo'])).toBe('Noted.\n')
  })

  it('knows a session AgentDeck wired, and speaks Gemini CLI\'s word for sending back', async () => {
    const team = new Team(home, join(home, 'teams', 'personal'), 'personal')
    const env = { AGENTDECK_SESSION: 's9', AGENTDECK_LESSONS: JSON.stringify({ repo: 'github.com/acme/shop', teamDir: team.dir, teamId: 'personal' }) }
    expect(await hook('gemini', 'start', {}, env)).toContain('no_lesson')
    change()
    expect(JSON.parse(await hook('gemini', 'stop', {}, env))).toMatchObject({ decision: 'deny' })
    // The hooks installed for every agent stand aside here.
    expect(await hook('gemini', 'stop', {}, env, '--global')).toBe('')
  })

  it('does nothing outside git, and says what is missing', async () => {
    expect(await hook('claude', 'start', { cwd: home })).toBe('')
    await expect(run(['claude', 'start'])).rejects.toThrow('--home')
    await expect(run(['save', '--home', home, 'text'])).rejects.toThrow('usage')
    await expect(runHook({ argv: ['none', '--home', home, '--key', 'k', 'why'], env: {}, self: '', cwd: home, input: async () => '' })).rejects.toThrow('git repository')
  })
})

describe('what AgentDeck installs', () => {
  const who = (): Who => ({ sessionId: 'ab-1', agent: 'claude', repoKey: 'local/shop', worktree: repo, teamDir: join(home, 'team'), teamId: 'personal', team: new Team(home) })
  const service = (node: string | null) => {
    mkdirSync(join(home, 'built'), { recursive: true })
    for (const f of ['lessons-mcp.js', 'lessons-hook.js']) writeFileSync(join(home, 'built', f), '')
    return new LessonsService(home, join(home, 'built', 'lessons-mcp.js'), async () => node)
  }

  it('writes the plugin Claude Code loads, and Codex and Gemini their hooks', async () => {
    const s = service('/usr/bin/node')
    const claude = (await s.extras(who()))!
    expect(claude.flags).toContain('--plugin-dir')
    expect(readFileSync(join(home, 'mcp', 'claude-plugin', 'hooks', 'hooks.json'), 'utf8')).toContain('claude stop')
    expect((await s.extras({ ...who(), agent: 'codex' }))!.flags).toContain('hooks.SessionStart=')
    expect(await s.extras({ ...who(), agent: 'gemini' })).not.toBeNull()
    expect(readFileSync(join(repo, '.gemini', 'settings.json'), 'utf8')).toContain('AfterAgent')
    expect(await s.extras({ ...who(), agent: 'shell' })).toBeNull()
    expect(claudePlugin(join(home, 'p'), claudeHooks({ node: 'n', script: 's', home }))).toContain('--plugin-dir')
  })

  it('without node: the lessons file at the start, and the app answers the stop', async () => {
    const e = (await service(null).extras(who()))!
    const dir = /--plugin-dir '([^']+)'/.exec(e.flags)![1]
    const hooks = readFileSync(join(dir, 'hooks', 'hooks.json'), 'utf8')
    expect(hooks).toContain('LEARNINGS.md')
    expect(hooks).toContain('/stop')
  })

  it('turns the hooks for every agent on and off, and needs node to do it', async () => {
    mkdirSync(join(home, '.codex'))
    const s = service('/usr/bin/node')
    expect((await s.everywhere(true, {}, home)).map((r) => r.tool)).toEqual(['Codex'])
    expect((await s.everywhere(false, {}, home))[0].ok).toBe(true)
    await expect(service(null).everywhere(true, {}, home)).rejects.toThrow('Node.js')
  })

  it('hands Pi an extension with its runner', async () => {
    const e = (await service('/usr/bin/node').pi(who()))!
    expect(readFileSync(join(home, 'mcp', 'pi-lessons.js'), 'utf8')).toBe(PI_EXTENSION)
    expect(e.env).toHaveProperty('AGENTDECK_HOOK_RUNNER')
    expect(e.flags).toContain('-e ')
    expect(await service(null).pi(who())).toBeNull()
    expect(existsSync(join(home, 'mcp'))).toBe(true)
  })

  it('tells an agent the lessons through the MCP server too, when its hooks may not run', async () => {
    const team = new Team(home)
    await team.addLearning({ repo: 'local/shop', text: 'Run make db first.', agent: 'codex', session: '' })
    const say = async (agent: 'codex' | 'claude') => JSON.stringify(await handle(team, { repo: 'local/shop', agent, session: 's' }, { id: 1, method: 'initialize' }))
    expect(await say('codex')).toContain('Run make db first.')
    expect(await say('claude')).not.toContain('Run make db first.')
  })
})
