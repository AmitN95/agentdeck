import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { archiveDetail, archived, atRisk, keepWork, lostSessions, noteSession, restoreArchived, setAside } from './recovery'
import type { Session } from '../shared/types'
import { damaged, readSaved, writeWhole } from './safe-write'

const temp = () => mkdtempSync(join(tmpdir(), 'adk-dr-'))
const sh = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe' }).toString()

/** A project with one session worktree, laid out as AgentDeck does it. */
function setup() {
  const home = temp()
  const repo = join(temp(), 'app')
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@example.com'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']]) sh(repo, 'config', k, v)
  writeFileSync(join(repo, '.gitignore'), '.env\n')
  writeFileSync(join(repo, 'a.txt'), 'start\n')
  sh(repo, 'add', '-A')
  sh(repo, 'commit', '-qm', 'start')
  const worktree = join(home, 'worktrees', 'app', 'fix-login-0a1b2c3d')
  sh(repo, 'worktree', 'add', '-q', '-b', 'agent/fix-login-0a1b2c3d', worktree)
  const session = { id: '0a1b2c3d', repo, worktree, branch: 'agent/fix-login-0a1b2c3d', title: 'Fix login', baseBranch: 'main' }
  return { home, repo, worktree, session }
}

describe('disaster: a saved file is damaged', () => {
  it.each([['cut off part-way', '{"sessions": [{"id"'], ['emptied by a power cut', ''], ['overwritten with rubbish', '\u0000\u0000']])('%s: the last good copy takes its place', (_what, bad) => {
    const file = join(temp(), 'state.json')
    writeWhole(file, '{"v": 1}')
    writeWhole(file, '{"v": 2}')
    writeFileSync(file, bad)
    damaged.length = 0
    expect(readSaved(file, { v: 0 })).toEqual({ v: 1 })
    expect(readFileSync(file, 'utf8')).toBe('{"v": 1}')
    expect(damaged).toMatchObject([{ file, restored: true }])
    expect(readFileSync(damaged[0].kept, 'utf8')).toBe(bad)
  })

  it('does not replace a good copy with a damaged one', () => {
    const file = join(temp(), 'state.json')
    writeWhole(file, '{"v": 1}')
    writeWhole(file, '{"v": 2}')
    writeFileSync(file, 'broken')
    writeWhole(file, '{"v": 3}')
    expect(readFileSync(`${file}.bak`, 'utf8')).toBe('{"v": 1}')
  })

  it('says so when there is no earlier copy', () => {
    const file = join(temp(), 'state.json')
    writeFileSync(file, '{')
    damaged.length = 0
    expect(readSaved(file, [])).toEqual([])
    expect(damaged).toMatchObject([{ restored: false }])
  })
})

describe('disaster: work removed by Archive', () => {
  it('comes back: edited, new and committed files, without ignored secrets', async () => {
    const { home, repo, worktree, session } = setup()
    writeFileSync(join(worktree, 'committed.txt'), 'c\n')
    sh(worktree, 'add', '-A')
    sh(worktree, 'commit', '-qm', 'work')
    writeFileSync(join(worktree, 'a.txt'), 'edited\n')
    writeFileSync(join(worktree, 'new.txt'), 'n\n')
    writeFileSync(join(worktree, '.env'), 'TOKEN=x\n')
    const before = sh(worktree, 'status', '--porcelain')
    await keepWork(home, session, true)
    // The worktree and its index are untouched by taking the copy.
    expect(sh(worktree, 'status', '--porcelain')).toBe(before)
    sh(repo, 'worktree', 'remove', '--force', worktree)
    sh(repo, 'branch', '-D', session.branch)
    const branch = await restoreArchived(home, session.id)
    expect(branch).toBe('recovered/fix-login-0a1b2c3d')
    const file = (name: string) => sh(repo, 'show', `${branch}:${name}`)
    expect([file('a.txt'), file('new.txt'), file('committed.txt')]).toEqual(['edited\n', 'n\n', 'c\n'])
    expect(() => file('.env')).toThrow()
    // Restoring twice is harmless.
    expect(await restoreArchived(home, session.id)).toBe(branch)
  })

  // Archive counted the folder's commits against the base branch only, and counted nothing when that failed.
  it.each([
    ['its base branch is gone', ({ repo, session }: ReturnType<typeof setup>) => (sh(repo, 'branch', 'lead', 'main'), (session.baseBranch = 'lead'), sh(repo, 'branch', '-D', 'lead'))],
    ['the folder is on another commit', ({ worktree }: ReturnType<typeof setup>) => sh(worktree, 'checkout', '-q', '--detach', 'main')],
    ['the folder was deleted by hand', ({ worktree }: ReturnType<typeof setup>) => rmSync(worktree, { recursive: true, force: true })]
  ])('keeps the branch’s commits when %s', async (_what, damage) => {
    const at = setup()
    sh(at.worktree, 'commit', '-q', '--allow-empty', '-m', 'precious')
    damage(at)
    expect(await atRisk(at.session, true)).toMatchObject({ commits: 1 })
    expect(await keepWork(at.home, at.session, true)).not.toBeNull()
    expect(sh(at.repo, 'log', '-1', '--format=%s', `refs/agentdeck/archived/${at.session.id}`).trim()).toBe('precious')
  })

  it('keeps commits made in the folder that no branch has, also when the branch stays', async () => {
    const { home, repo, worktree, session } = setup()
    sh(worktree, 'commit', '-q', '--allow-empty', '-m', 'on the branch')
    sh(worktree, 'checkout', '-q', '--detach', 'main')
    sh(worktree, 'commit', '-q', '--allow-empty', '-m', 'on no branch')
    await keepWork(home, session, false)
    expect(sh(repo, 'log', '-1', '--format=%s', `refs/agentdeck/archived/${session.id}`).trim()).toBe('on no branch')
    // Both ends are kept when the branch goes too, and both can be brought back.
    writeFileSync(join(worktree, 'new.txt'), 'n\n')
    await keepWork(home, session, true)
    expect(archived(home).map((a) => a.id)).toEqual([`${session.id}-2`, `${session.id}-folder`, session.id])
    expect(sh(repo, 'log', '-1', '--format=%s', await restoreArchived(home, `${session.id}-2`)).trim()).toBe('on the branch')
    expect(sh(repo, 'show', `${await restoreArchived(home, `${session.id}-folder`)}:new.txt`)).toBe('n\n')
  })

  it('says what the question has to say', async () => {
    const none = { files: 0, commits: 0, tips: [], known: true }
    expect(archiveDetail('agent/x', none, none)).toBe('The agent stops and its worktree is removed. Branch agent/x can stay for later.')
    const text = archiveDetail('agent/x', { ...none, files: 1, commits: 1 }, { ...none, files: 1, commits: 3, known: false })
    expect(text).toContain('1 uncommitted file will leave')
    expect(text).toContain('1 commit made in the worktree is on no branch')
    expect(text).toContain('removes 2 commits no other branch has')
    expect(text).toContain('could not be counted')
    const { repo, session } = setup()
    rmSync(repo, { recursive: true, force: true })
    expect((await atRisk(session, true)).known).toBe(false)
  })

  it('keeps nothing when there is nothing to lose', async () => {
    const { home, session } = setup()
    expect(await keepWork(home, session, false)).toBeNull()
    expect(archived(home)).toEqual([])
  })

  it('still lets a session be archived when its project is gone', async () => {
    const { home, repo, worktree, session } = setup()
    writeFileSync(join(worktree, 'new.txt'), 'n\n')
    rmSync(repo, { recursive: true, force: true })
    expect(await keepWork(home, session, true)).toBeNull()
  })

  it('says why when the project or the saved copy is gone', async () => {
    const { home, repo, worktree, session } = setup()
    writeFileSync(join(worktree, 'new.txt'), 'n\n')
    await keepWork(home, session, false)
    sh(repo, 'update-ref', '-d', `refs/agentdeck/archived/${session.id}`)
    await expect(restoreArchived(home, session.id)).rejects.toThrow('no longer in that repository')
    rmSync(repo, { recursive: true, force: true })
    await expect(restoreArchived(home, session.id)).rejects.toThrow('not there any more')
  })

  it('does not write over a branch of the same name', async () => {
    const { home, repo, worktree, session } = setup()
    writeFileSync(join(worktree, 'new.txt'), 'n\n')
    await keepWork(home, session, false)
    sh(repo, 'branch', 'recovered/fix-login-0a1b2c3d')
    await expect(restoreArchived(home, session.id)).rejects.toThrow('already exists')
  })
})

describe('disaster: the session list is lost', () => {
  it('finds the worktrees that hold work, with their branch and project', async () => {
    const { home, repo, worktree, session } = setup()
    // A link that leads nowhere beside it hides nothing.
    symlinkSync('/nowhere', join(dirname(worktree), 'aaa'), 'junction')
    const found = await lostSessions(join(home, 'worktrees'), [])
    expect(found).toMatchObject([{ id: '0a1b2c3d', title: 'fix login', branch: session.branch }])
    expect(sh(found[0].repo, 'rev-parse', 'main')).toBe(sh(repo, 'rev-parse', 'main'))
    expect(await lostSessions(join(home, 'worktrees'), [worktree])).toEqual([])
  })

  it('brings a session back as it was: its agent, name and hidden choice', async () => {
    const { home, session } = setup()
    noteSession({ ...session, agent: 'codex', baseBranch: 'main', teamId: 'acme', hidden: true, title: 'Secret fix' } as Session)
    const [found] = await lostSessions(join(home, 'worktrees'), [])
    expect(found.note).toMatchObject({ agent: 'codex', title: 'Secret fix', hidden: true, teamId: 'acme' })
  })

  it('brings a helping session back as one, so it still asks before it acts', async () => {
    const { home, session } = setup()
    noteSession({ ...session, agent: 'claude', help: { request: 'ab-12', from: 'Lior' } } as Session)
    expect((await lostSessions(join(home, 'worktrees'), []))[0].note.help).toEqual({ request: 'ab-12', from: 'Lior' })
    noteSession({ ...session, agent: 'claude', help: { request: '$(x)', from: 'Lior' } } as Session)
    expect((await lostSessions(join(home, 'worktrees'), []))[0].note.help).toBeUndefined()
  })

  it('does not believe a note that was tampered with', async () => {
    const { home, repo, session } = setup()
    noteSession({ ...session, agent: 'rm -rf', baseBranch: '--upload-pack=x', model: '--yolo' } as unknown as Session)
    const [found] = await lostSessions(join(home, 'worktrees'), [])
    expect(found.note.agent).toBeUndefined()
    expect(found.note.baseBranch).toBeUndefined()
    expect(found.note.model).toBeUndefined()
    expect(sh(repo, 'status', '--porcelain')).toBe('')
  })

  it('skips folders whose project is gone, and ones that are not worktrees', async () => {
    const { home, repo } = setup()
    mkdirSync(join(home, 'worktrees', 'app', 'stray'), { recursive: true })
    rmSync(repo, { recursive: true, force: true })
    expect(await lostSessions(join(home, 'worktrees'), [])).toEqual([])
    expect(existsSync(join(home, 'worktrees', 'app', 'stray'))).toBe(true)
    expect(readdirSync(join(home, 'worktrees', 'app')).length).toBe(2)
  })
})

describe('recovery at its limits', () => {
  it('keeps the newest hundred archives and drops the oldest ref', async () => {
    const { home, repo, worktree, session } = setup()
    sh(repo, 'update-ref', 'refs/agentdeck/archived/old99', 'HEAD')
    const older = Array.from({ length: 100 }, (_, i) => ({ id: `old${i}`, repo, title: 't', branch: 'b', ref: `refs/agentdeck/archived/old${i}`, at: 0, files: 1 }))
    writeFileSync(join(home, 'archived.json'), JSON.stringify(older))
    writeFileSync(join(worktree, 'new.txt'), 'n\n')
    await keepWork(home, session, false)
    expect(archived(home)).toHaveLength(100)
    expect(archived(home)[0].id).toBe(session.id)
    expect(sh(repo, 'for-each-ref', 'refs/agentdeck/archived/old99')).toBe('')
  })

  it('keeps commits alone when the branch is going and nothing is uncommitted', async () => {
    const { home, repo, worktree, session } = setup()
    sh(worktree, 'commit', '-q', '--allow-empty', '-m', 'work')
    expect(await keepWork(home, session, true)).toMatchObject({ files: 0 })
    expect(sh(repo, 'log', '-1', '--format=%s', `refs/agentdeck/archived/${session.id}`).trim()).toBe('work')
  })

  it('has nothing to restore for an unknown entry, and nothing to note outside a worktree', async () => {
    const { home } = setup()
    await expect(restoreArchived(home, 'nope')).rejects.toThrow('not listed')
    const plain = temp()
    noteSession({ worktree: plain } as Session)
    writeFileSync(join(plain, '.git'), 'not a pointer')
    noteSession({ worktree: plain } as Session)
    expect(readdirSync(plain)).toEqual(['.git'])
    expect(await lostSessions(join(plain, 'none'), [])).toEqual([])
  })
})

it('a folder that is no longer a git checkout still gives up its branch’s commits', async () => {
  const { home, repo, worktree, session } = setup()
  sh(worktree, 'commit', '-q', '--allow-empty', '-m', 'precious')
  rmSync(join(worktree, '.git'), { force: true })
  expect(await keepWork(home, session, true)).toMatchObject({ id: session.id, files: 0 })
  expect(sh(repo, 'log', '-1', '--format=%s', `refs/agentdeck/archived/${session.id}`).trim()).toBe('precious')
})

it('says that a folder git cannot read is moved, and moves it beside an earlier one', async () => {
  const { home, repo, worktree, session } = setup()
  rmSync(repo, { recursive: true, force: true })
  const risk = await atRisk(session, false)
  expect(risk).toMatchObject({ aside: 'unread', known: false })
  const text = archiveDetail('agent/x', risk, null)
  expect(text).toContain('moved to set-aside')
  expect(text).toContain('.set-aside beside the worktrees')
  expect(text).not.toContain('is removed')
  mkdirSync(join(home, 'set-aside', 'fix-login-0a1b2c3d'), { recursive: true })
  expect(await setAside(home, worktree)).toBe(join(home, 'set-aside', 'fix-login-0a1b2c3d-2'))
  expect(existsSync(worktree)).toBe(false)
  expect(await setAside(home, worktree)).toBeNull()
})
