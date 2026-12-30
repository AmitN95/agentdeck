import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { gitBackup, isGitRepo } from './gitbackup'
import { changeStats, removeWorktree } from './git'
import { fingerprint, uncommitted } from './orchestrator'
import { openPr } from './pr'
import { atRisk } from './recovery'
import { snapshot } from './team/gate'
import { ingestInbox } from './knowledge/inbox'
import { addSeen, markSuperseded } from './knowledge/note'
import { Vault } from './knowledge/vault'
import { readSaved } from './safe-write'
import { LocalBackend } from './team/local'
import type { Learning, Session } from '../shared/types'

const temp = () => mkdtempSync(join(tmpdir(), 'adk-loss-'))
const sh = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe' }).toString()
function repo(dir: string): string {
  execFileSync('git', ['init', '-q', '-b', 'main', dir])
  sh(dir, 'config', 'user.name', 't')
  sh(dir, 'config', 'user.email', 't@example.com')
  sh(dir, 'config', 'commit.gpgsign', 'false')
  sh(dir, 'commit', '-q', '--allow-empty', '-m', 'start')
  return dir
}
const priv = (async () => new Response(JSON.stringify({ private: true }))) as unknown as typeof fetch

describe('saved files survive damage', () => {
  it('sets an unreadable file aside instead of writing over it', () => {
    const dir = temp()
    const file = join(dir, 'state.json')
    writeFileSync(file, '{"sessions": [')
    expect(readSaved(file, { sessions: [] })).toEqual({ sessions: [] })
    const kept = readdirSync(dir).find((f) => f.startsWith('state.json.unreadable-'))!
    expect(readFileSync(join(dir, kept), 'utf8')).toBe('{"sessions": [')
  })

  it('keeps the other lessons when one line was cut off, and the next one too', async () => {
    const home = temp()
    const b = new LocalBackend(home)
    const lesson = (id: string) => ({ id, repo: 'r', text: id, author: 'a', session: 's', agent: 'claude', createdAt: '2026-01-01T00:00:00Z' }) as Learning
    await b.addLearning(lesson('one'))
    writeFileSync(join(home, 'team', 'learnings', 'r.jsonl'), '{"id":"tw', { flag: 'a' })
    await b.addLearning(lesson('three'))
    expect((await b.listLearnings('r')).map((l) => l.id)).toEqual(['one', 'three'])
  })
})

describe('git backups', () => {
  it('commits on the next run what failed to commit, rather than say nothing changed', async () => {
    const dir = repo(temp())
    sh(dir, 'config', 'commit.gpgsign', 'true')
    sh(dir, 'config', 'gpg.program', 'false')
    await expect(gitBackup(dir, 'lessons\n', 'backup')).rejects.toThrow()
    sh(dir, 'config', 'commit.gpgsign', 'false')
    expect(await gitBackup(dir, 'lessons\n', 'backup')).toMatchObject({ committed: true })
  })

  it('pushes on the next run what failed to push', async () => {
    const root = temp()
    const dir = repo(join(root, 'backups'))
    const origin = join(root, 'origin.git')
    sh(dir, 'remote', 'add', 'origin', origin)
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin])
    sh(dir, 'push', '-q', 'origin', 'HEAD')
    sh(dir, 'remote', 'set-url', 'origin', join(root, 'away'))
    expect(await gitBackup(dir, 'lessons\n', 'backup', priv)).toMatchObject({ pushed: false })
    sh(dir, 'remote', 'set-url', 'origin', origin)
    expect(await gitBackup(dir, 'lessons\n', 'backup', priv)).toMatchObject({ pushed: true })
  })

  it('does not publish other commits of a repository that holds the backup folder', async () => {
    const root = temp()
    const dir = repo(join(root, 'docs'))
    const origin = join(root, 'origin.git')
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin])
    sh(dir, 'remote', 'add', 'origin', origin)
    sh(dir, 'push', '-q', 'origin', 'HEAD')
    writeFileSync(join(dir, 'diary.md'), 'private')
    sh(dir, 'add', 'diary.md')
    sh(dir, 'commit', '-qm', 'not for pushing')
    const folder = join(dir, 'agentdeck')
    mkdirSync(folder)
    // Not even the lessons: the folder belongs to somebody else's repository.
    expect(await isGitRepo(folder)).toBe(false)
    await expect(gitBackup(folder, 'lessons\n', 'backup', priv)).rejects.toThrow('not the top folder')
    expect(sh(origin, 'log', '--format=%s', 'main')).not.toContain('not for pushing')
    expect(sh(dir, 'status', '--porcelain')).toBe('')
  })

  it('waits when GitHub cannot say whether the repository is private', async () => {
    const dir = repo(temp())
    sh(dir, 'remote', 'add', 'origin', 'https://github.com/acme/backups.git')
    const limited = (async () => new Response('{}', { status: 403 })) as unknown as typeof fetch
    expect((await gitBackup(dir, 'lessons\n', 'backup', limited)).note).toContain('could not say')
  })
})

describe('notes you wrote are left alone', () => {
  it('does not write an index over your own file of the same name', async () => {
    const root = temp()
    writeFileSync(join(root, 'mine'), '')
    const vault = new Vault(join(root, 'vault'))
    const dir = join(root, 'vault', 'AgentDeck')
    await vault.refresh()
    writeFileSync(join(dir, 'Start here.md'), '# My own page\n')
    await vault.refresh()
    expect(readFileSync(join(dir, 'Start here.md'), 'utf8')).toBe('# My own page\n')
  })

  it('edits only the frontmatter of a note', () => {
    const body = 'status: green\nupdated: never\n'
    for (const out of [addSeen(body, 'x', '2026-01-02'), markSuperseded(body, '2026-01-02')]) expect(out).toContain('status: green\nupdated: never')
    const note = '---\nstatus: active\nupdated: 2026-01-01\n---\nstatus: mine\n'
    expect(markSuperseded(note, '2026-01-02')).toBe('---\nstatus: superseded\nupdated: 2026-01-02\n---\nstatus: mine\n')
  })

  it('files nothing from an inbox that is a link to another folder', async () => {
    const root = temp()
    const notes = join(root, 'notes')
    mkdirSync(notes)
    writeFileSync(join(notes, 'keep.md'), '# Mine')
    symlinkSync(notes, join(root, 'inbox'), 'junction')
    expect(await ingestInbox(new Vault(join(root, 'vault')), join(root, 'inbox'), 'p')).toBe(0)
    expect(existsSync(join(notes, 'keep.md'))).toBe(true)
  })
})

describe('a name that is taken', () => {
  it('keeps both copies when a second duplicate of the same name is merged', async () => {
    const root = temp()
    const v = new Vault(root)
    const base = { author: 'a', agent: 'claude', session: 's', origin: 'agent' as const }
    const body = '**When:** pytest hangs for 30 s, then every test fails with `connection refused`.\n**Do:** `docker compose up -d db`.'
    for (const more of ['first', 'second']) {
      const ctx = { ...base, project: more }
      await v.save({ title: 'Start the test database before pytest', body, tags: ['postgres'] }, ctx)
      const copy = await v.save({ title: 'pytest hangs unless the database container runs', body: `${body}\nSee ${more}.` }, ctx)
      await v.resolve(copy.path!, 'merge')
    }
    const merged = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => /merged.*\.md$/.test(f)).sort()
    expect(merged.map((f) => /See (\w+)\./.exec(readFileSync(join(root, f), 'utf8'))?.[1]).sort()).toEqual(['first', 'second'])
  })

  it('keeps an earlier refused inbox note', async () => {
    const root = temp()
    const box = join(root, 'inbox')
    mkdirSync(box)
    for (const c of ['a', 'b']) {
      writeFileSync(join(box, 'note.md'), c.repeat(70_000))
      await ingestInbox(new Vault(join(root, 'vault')), box, 'p')
    }
    const kept = readdirSync(box).filter((f) => f.endsWith('.rejected'))
    expect(kept.map((f) => readFileSync(join(box, f), 'utf8')[0]).sort()).toEqual(['a', 'b'])
  })
})

it('sees new files in a repository that is set not to show them', async () => {
  const dir = repo(temp())
  sh(dir, 'config', 'status.showUntrackedFiles', 'no')
  const before = [await fingerprint(dir), snapshot(dir)?.all]
  writeFileSync(join(dir, 'new.txt'), 'n')
  expect(await uncommitted(dir)).toBe(true)
  expect(await changeStats(dir, 'main')).toMatchObject({ uncommitted: true })
  expect(snapshot(dir)?.all).not.toBe(before[1])
  await expect(openPr({ worktree: dir, baseBranch: 'main', branch: 'main' } as Session, null)).rejects.toThrow('Commit the changes first')
  expect(await gitBackup(dir, 'lessons\n', 'backup')).toMatchObject({ committed: true })
})

describe('archiving a session', () => {
  it('counts what would be lost', async () => {
    const main = repo(temp())
    const tree = join(temp(), 'w')
    sh(main, 'worktree', 'add', '-q', '-b', 'agent/x', tree)
    sh(tree, 'commit', '-q', '--allow-empty', '-m', 'work')
    writeFileSync(join(tree, 'new.txt'), 'x')
    expect(await atRisk({ repo: main, worktree: tree, branch: 'agent/x', baseBranch: 'main' }, true)).toMatchObject({ files: 1, commits: 1, known: true })
  })

  it('leaves a locked worktree where it is', async () => {
    const main = repo(temp())
    const tree = join(temp(), 'w')
    sh(main, 'worktree', 'add', '-q', '-b', 'agent/x', tree)
    sh(main, 'worktree', 'lock', tree)
    await expect(removeWorktree(main, tree, 'agent/x', true)).rejects.toThrow('locked')
    expect(existsSync(tree)).toBe(true)
  })
})

describe('the app, after the second pass', () => {
  // These live in the large App component; the source is checked so they cannot quietly come back.
  const app = () => readFileSync(join(__dirname, '../renderer/src/App.tsx'), 'utf8')

  it('shows one stopped screen for a session, not two', () => {
    expect(app().match(/<StoppedNotice /g)).toHaveLength(1)
  })

  it('opens a session from a menu or notification with the current layout', () => {
    expect(app()).toContain('openRef.current = openSession')
    expect(app()).not.toContain("} else if (c.type === 'open-session') openSession(")
  })
})
