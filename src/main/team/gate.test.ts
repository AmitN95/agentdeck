import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { answerGate, LESSONS_CHARS, lessonsBlock, startGate, stopGate } from './gate'
import { claudeHooks, codexFlags, editHooks, geminiHooks, mergeHooks, setEverywhere } from './hooks'
import { callTool } from './mcp'
import { Team } from './index'

let home: string
let repo: string
const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args])
const commit = () => {
  appendFileSync(join(repo, 'a.txt'), 'x\n')
  git('add', '-A')
  git('commit', '-qm', 'x')
}
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'lesson-gate-'))
  repo = join(home, 'repo')
  mkdirSync(repo)
  git('init', '-q')
  commit()
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

describe('the stop rule', () => {
  it('lets a session that changed nothing end', () => {
    startGate(home, 's', repo, 'startup')
    expect(stopGate(home, 's', repo)).toBe(false)
  })

  it('sends back a session that changed the repository, and never loops it', () => {
    startGate(home, 's', repo)
    writeFileSync(join(repo, 'a.txt'), 'changed\n')
    expect(stopGate(home, 's', repo)).toBe(true)
    expect(stopGate(home, 's', repo, true)).toBe(false)
  })

  it('sees a second edit of a file that was already changed when the run began', () => {
    writeFileSync(join(repo, 'a.txt'), 'one\n')
    startGate(home, 's', repo)
    writeFileSync(join(repo, 'a.txt'), 'two\n')
    expect(stopGate(home, 's', repo)).toBe(true)
  })

  it('asks again only for commits made after the answer', () => {
    startGate(home, 's', repo)
    commit()
    answerGate(home, 's')
    expect(stopGate(home, 's', repo)).toBe(false)
    writeFileSync(join(repo, 'a.txt'), 'follow-up\n')
    expect(stopGate(home, 's', repo)).toBe(false)
    commit()
    expect(stopGate(home, 's', repo)).toBe(true)
  })

  it('keeps what a session owes across a compaction, and starts over on a new run', () => {
    startGate(home, 's', repo)
    commit()
    startGate(home, 's', repo, 'compact')
    expect(stopGate(home, 's', repo)).toBe(true)
    startGate(home, 's', repo, 'resume')
    expect(stopGate(home, 's', repo)).toBe(false)
  })

  it('never blocks outside git, and takes no path from a session id', () => {
    const plain = mkdtempSync(join(tmpdir(), 'no-git-'))
    expect(stopGate(home, 's', plain)).toBe(false)
    rmSync(plain, { recursive: true, force: true })
    startGate(home, '../../x', repo)
    expect(existsSync(join(home, 'gate', 'x.json'))).toBe(true)
  })

  it('is answered by save_lesson and by no_lesson', async () => {
    const team = new Team(home)
    const ctx = { repo: 'github.com/acme/shop', agent: 'codex' as const, session: 's' }
    for (const [name, args] of [['save_lesson', { text: 'Run make db first.' }], ['no_lesson', { reason: 'a typo' }]] as const) {
      startGate(team.dir, 's', repo)
      commit()
      await callTool(team, ctx, name, args)
      expect(stopGate(team.dir, 's', repo)).toBe(false)
    }
    expect(await team.learnings(ctx.repo)).toHaveLength(1)
  })
})

describe('the lessons a session starts with', () => {
  const lesson = (i: number, status?: 'suggested') => ({ id: `${i}`, repo: 'r', text: `lesson ${i} ${'word '.repeat(100)}`, author: 'a', createdAt: new Date(i * 86_400_000).toISOString(), agent: 'claude' as const, session: '', ...(status && { status }) })

  it('keeps the newest approved ones within the size an agent takes', () => {
    const block = lessonsBlock('r', [...Array.from({ length: 40 }, (_, i) => lesson(i)), lesson(99, 'suggested')])
    expect(block.length).toBeLessThan(LESSONS_CHARS + 200)
    expect(block).toContain('lesson 39 ')
    expect(block).not.toContain('lesson 0 ')
    expect(block).not.toContain('lesson 99 ')
    expect(block).toContain('older lessons are not shown')
  })

  it('says so when there are none', () => expect(lessonsBlock('r', [])).toContain('No lessons'))
})

describe('hook settings', () => {
  const runner = { node: '/usr/bin/node', script: '/h/mcp/lessons-hook.js', home: '/h' }
  const theirs = { hooks: [{ type: 'command', command: 'mine.sh' }] }

  it('adds ours next to yours, replaces them on the next write, and removes only them', () => {
    const once = mergeHooks({ Stop: [theirs] }, claudeHooks(runner))
    const twice = mergeHooks(once, claudeHooks(runner))
    expect(twice.Stop).toHaveLength(2)
    expect(mergeHooks(twice)).toEqual({ Stop: [theirs] })
    expect(geminiHooks(runner)).toHaveProperty('AfterAgent')
  })

  it('leaves a settings file it cannot read as JSON alone', () => {
    const file = join(home, 'settings.json')
    writeFileSync(file, '// mine\n{}')
    expect(editHooks(file, claudeHooks(runner))).toBe(false)
    expect(readFileSync(file, 'utf8')).toBe('// mine\n{}')
  })

  it('installs only for the tools you have, and takes itself out again', () => {
    mkdirSync(join(home, '.claude'))
    writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ model: 'opus' }))
    const done = setEverywhere(runner, {}, home)
    expect(done.map((d) => [d.tool, d.ok])).toEqual([['Claude Code', true]])
    expect(readFileSync(done[0].file, 'utf8')).toContain('--global')
    setEverywhere(null, {}, home)
    expect(JSON.parse(readFileSync(done[0].file, 'utf8'))).toEqual({ model: 'opus' })
  })

  it('gives Codex its hooks as launch config', () => {
    expect(codexFlags(runner)).toContain('hooks.Stop=[{hooks=[{type="command",command=')
  })
})

describe('what could slip past', () => {
  it.skipIf(process.platform === 'win32')('keeps a linked, private settings file linked and private', () => {
    const dir = mkdtempSync(join(tmpdir(), 'agentdeck-link-'))
    const real = join(dir, 'dotfiles.json')
    const link = join(dir, 'settings.json')
    writeFileSync(real, '{"env":{"A":"1"}}', { mode: 0o600 })
    symlinkSync(real, link)
    expect(editHooks(link, claudeHooks({ node: 'node', script: '/x/lessons-hook.js', home: '/x' }, true))).toBe(true)
    expect(lstatSync(link).isSymbolicLink()).toBe(true)
    expect(statSync(real).mode & 0o777).toBe(0o600)
    expect(readFileSync(real, 'utf8')).toContain('lessons-hook.js')
    rmSync(dir, { recursive: true, force: true })
  })

  it('still asks when the change is too large to read whole', () => {
    writeFileSync(join(repo, 'big.txt'), 'a\n')
    git('add', 'big.txt')
    commit()
    startGate(repo + '.gate', 'big', repo)
    writeFileSync(join(repo, 'big.txt'), 'x'.repeat(17 * 1024 * 1024))
    expect(stopGate(repo + '.gate', 'big', repo)).toBe(true)
    rmSync(repo + '.gate', { recursive: true, force: true })
  })
})
