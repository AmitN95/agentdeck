import { execFileSync } from 'node:child_process'
import { appendFileSync, chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync, type Dirent } from 'node:fs'
import { copyFile, readdir, rename } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { copyWhole } from './copy-whole'
import { removeWorktree } from './git'
import { archiveDetail, archived, atRisk, branchLeft, contents, keepWork, restoreArchived, setAside, takeAway } from './recovery'

// As they are, until a test makes one behave as on another disk or on Windows.
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>()
  return { ...real, rename: vi.fn(real.rename), readdir: vi.fn(real.readdir), copyFile: vi.fn(real.copyFile) }
})
const failing = (code: string) => Promise.reject(Object.assign(new Error(code), { code }))

/** Archive loses nothing: whatever a copy in git cannot hold stays in its folder, and no copy replaces an earlier one. */

const temp = () => realpathSync(mkdtempSync(join(tmpdir(), 'adk-archive-')))
const sh = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe' }).toString()
const commit = (cwd: string, message: string) => sh(cwd, 'commit', '-q', '--allow-empty', '-m', message)

function project(dir: string): string {
  execFileSync('git', ['init', '-q', '-b', 'main', dir])
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@example.com'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']]) sh(dir, 'config', k, v)
  return dir
}

function setup(home = temp(), repo?: string, id = '0a1b2c3d') {
  if (!repo) {
    repo = project(join(temp(), 'app'))
    writeFileSync(join(repo, '.gitignore'), '.env\n.claude/\n')
    writeFileSync(join(repo, 'a.txt'), 'start\n')
    sh(repo, 'add', '-A')
    commit(repo, 'start')
  }
  const name = `fix-${id}`
  const worktree = join(home, 'worktrees', 'app', name)
  sh(repo, 'worktree', 'add', '-q', '-b', `agent/${name}`, worktree)
  return { home, repo, worktree, aside: join(home, 'set-aside', name), session: { id, repo, worktree, branch: `agent/${name}`, title: 'Fix', baseBranch: 'main' } }
}

const ref = (id: string) => `refs/agentdeck/archived/${id}`
const posix = process.platform !== 'win32' && process.getuid?.() !== 0

describe('archiving again after it failed', () => {
  it.runIf(posix)('keeps the good copy when a folder could not be removed', async () => {
    const { home, repo, worktree, aside, session } = setup()
    writeFileSync(join(worktree, 'done.txt'), 'd\n')
    sh(worktree, 'add', '-A')
    commit(worktree, 'work')
    writeFileSync(join(worktree, 'new.txt'), 'n\n')
    mkdirSync(join(worktree, 'zz'))
    writeFileSync(join(worktree, 'zz', 'held.txt'), 'h\n')
    chmodSync(join(worktree, 'zz'), 0o555)
    await expect(takeAway(home, session, true)).rejects.toThrow()
    await takeAway(home, session, true)
    expect(sh(repo, 'show', `${ref(session.id)}:new.txt`)).toBe('n\n')
    // The branch alone is in that copy already.
    expect(archived(home).map((a) => a.id)).toEqual([session.id])
    const branch = await restoreArchived(home, session.id)
    expect(sh(repo, 'show', `${branch}:done.txt`) + sh(repo, 'show', `${branch}:zz/held.txt`)).toBe('d\nh\n')
    chmodSync(join(aside, 'zz'), 0o755)
  })

  it('makes a second copy beside the first when less is left, and none when nothing changed', async () => {
    const { home, repo, worktree, session } = setup()
    writeFileSync(join(worktree, 'one.txt'), '1\n')
    writeFileSync(join(worktree, 'two.txt'), '2\n')
    await keepWork(home, session, true)
    await keepWork(home, session, true)
    expect(archived(home)).toHaveLength(1)
    rmSync(join(worktree, 'one.txt'))
    await keepWork(home, session, true)
    expect(archived(home).map((a) => a.id)).toEqual([`${session.id}-2`, session.id])
    expect(sh(repo, 'show', `${await restoreArchived(home, session.id)}:one.txt`)).toBe('1\n')
    expect(sh(repo, 'show', `${await restoreArchived(home, `${session.id}-2`)}:two.txt`)).toBe('2\n')
  })

  it('does not write over a copy that is missing from the list', async () => {
    const { home, repo, worktree, session } = setup()
    sh(repo, 'update-ref', ref(session.id), 'main')
    writeFileSync(join(worktree, 'new.txt'), 'n\n')
    expect(await keepWork(home, session, false)).toMatchObject({ id: `${session.id}-2` })
    expect(sh(repo, 'rev-parse', ref(session.id))).toBe(sh(repo, 'rev-parse', 'main'))
  })
})

it('lists every session when several are archived at once', async () => {
  const first = setup()
  const all = [first, ...['1', '2', '3', '4'].map((n) => setup(first.home, first.repo, `${n}a1b2c3d`))]
  for (const s of all) writeFileSync(join(s.worktree, 'new.txt'), s.session.id)
  await Promise.all(all.map((s) => keepWork(s.home, s.session, true)))
  expect(archived(first.home).map((a) => a.id).sort()).toEqual(all.map((s) => s.session.id).sort())
})

describe('work a copy in git cannot hold: the folder is moved, whole', () => {
  it('another worktree of the project, in an ignored folder', async () => {
    const { home, repo, worktree, aside, session } = setup()
    const inner = join(worktree, '.claude', 'worktrees', 'foo')
    sh(repo, 'worktree', 'add', '-q', '--detach', inner)
    commit(inner, 'on no branch')
    writeFileSync(join(inner, 'new.txt'), 'n\n')
    const risk = await atRisk(session, true)
    expect(risk).toMatchObject({ aside: 'partly', files: 0 })
    const text = archiveDetail(session.branch, risk, risk)
    expect(text).toContain('moved to set-aside')
    expect(text).not.toContain('is removed')
    await takeAway(home, session, true)
    expect(existsSync(worktree)).toBe(false)
    expect(sh(repo, 'branch', '--list', session.branch)).toBe('')
    // Both still work as checkouts, also after git cleans up.
    sh(repo, 'worktree', 'prune', '--expire=now')
    const moved = join(aside, '.claude', 'worktrees', 'foo')
    expect(readFileSync(join(moved, 'new.txt'), 'utf8')).toBe('n\n')
    expect(sh(moved, 'log', '-1', '--format=%s').trim()).toBe('on no branch')
    expect(sh(moved, 'status', '--porcelain')).toBe('?? new.txt\n')
    expect(sh(aside, 'status', '--porcelain')).toBe('')
  })

  it('a repository of its own, also one with no commits, and a worktree of it', async () => {
    const { home, repo, worktree, aside, session } = setup()
    const inner = project(join(worktree, 'lib'))
    writeFileSync(join(inner, 'new.txt'), 'n\n')
    await takeAway(home, session, false)
    expect(readFileSync(join(aside, 'lib', 'new.txt'), 'utf8')).toBe('n\n')
    // The branch stays, and is free to be opened elsewhere.
    sh(repo, 'checkout', '-q', session.branch)

    const next = setup(home, repo, '1a1b2c3d')
    const lib = project(join(next.worktree, 'lib'))
    commit(lib, 'start')
    sh(lib, 'worktree', 'add', '-q', '-b', 'side', join(next.worktree, 'side'))
    await takeAway(home, next.session, false)
    expect(sh(join(next.aside, 'side'), 'log', '-1', '--format=%s').trim()).toBe('start')
    sh(join(next.aside, 'lib'), 'worktree', 'prune', '--expire=now')
    expect(sh(join(next.aside, 'side'), 'status', '--porcelain')).toBe('')
  })

  it('a submodule with a commit and an edit of its own', async () => {
    const { home, worktree, aside, session } = setup()
    const lib = project(join(temp(), 'lib'))
    writeFileSync(join(lib, 'b.txt'), 'b\n')
    sh(lib, 'add', '-A')
    commit(lib, 'start')
    sh(worktree, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', lib, 'lib')
    commit(worktree, 'add lib')
    const inner = join(worktree, 'lib')
    for (const [k, v] of [['user.name', 't'], ['user.email', 't@example.com'], ['commit.gpgsign', 'false']]) sh(inner, 'config', k, v)
    commit(inner, 'only here')
    writeFileSync(join(inner, 'b.txt'), 'edited\n')
    await takeAway(home, session, true)
    expect(sh(join(aside, 'lib'), 'log', '-1', '--format=%s').trim()).toBe('only here')
    expect(sh(join(aside, 'lib'), 'status', '--porcelain')).toBe(' M b.txt\n')
  })

  it('changes git put away while it rebases, and an index it cannot read', async () => {
    const { session, repo, worktree } = setup()
    const own = sh(worktree, 'rev-parse', '--absolute-git-dir').trim()
    mkdirSync(join(own, 'rebase-merge'))
    writeFileSync(join(own, 'rebase-merge', 'autostash'), sh(worktree, 'rev-parse', 'HEAD'))
    expect(await contents(repo, session.worktree)).toEqual({ files: 0, aside: 'partly' })
    rmSync(join(own, 'rebase-merge'), { recursive: true })
    expect(await contents(repo, session.worktree)).toEqual({ files: 0 })
    writeFileSync(join(own, 'index'), 'damaged')
    expect(await contents(repo, session.worktree)).toEqual({ files: 0, aside: 'partly' })
  })

  it.runIf(posix)('a file or a folder that cannot be read', async () => {
    const { repo, worktree } = setup()
    writeFileSync(join(worktree, 'secret'), 's\n', { mode: 0 })
    expect(await contents(repo, worktree)).toMatchObject({ aside: 'partly' })
    rmSync(join(worktree, 'secret'))
    mkdirSync(join(worktree, 'shut'), { mode: 0 })
    expect(await contents(repo, worktree)).toMatchObject({ aside: 'partly' })
    chmodSync(join(worktree, 'shut'), 0o755)
  })

  it('but not one that is locked', async () => {
    const { home, repo, worktree, session } = setup()
    project(join(worktree, 'lib'))
    sh(repo, 'worktree', 'lock', worktree)
    await expect(takeAway(home, session, true)).rejects.toThrow('is locked')
    expect(existsSync(join(worktree, 'lib'))).toBe(true)
  })

  it('never touches a repository around AgentDeck’s folder', async () => {
    const home = project(temp())
    commit(home, 'dotfiles')
    const { worktree } = setup(home)
    rmSync(join(worktree, '.git'))
    await setAside(home, worktree)
    expect(sh(home, 'symbolic-ref', 'HEAD').trim()).toBe('refs/heads/main')
  })
})

describe('uncommitted files git was told not to show', () => {
  const saved = async (s: ReturnType<typeof setup>, name: string) => {
    expect(await atRisk(s.session, false)).toMatchObject({ files: 1 })
    expect(await keepWork(s.home, s.session, false)).toMatchObject({ files: 1 })
    return sh(s.repo, 'show', `${ref(s.session.id)}:${name}`)
  }

  it('new files, with status.showUntrackedFiles=no', async () => {
    const s = setup()
    sh(s.repo, 'config', 'status.showUntrackedFiles', 'no')
    writeFileSync(join(s.worktree, 'new.txt'), 'n\n')
    expect(await saved(s, 'new.txt')).toBe('n\n')
  })

  it('an ignored file added with force', async () => {
    const s = setup()
    writeFileSync(join(s.worktree, '.env'), 'A=1\n')
    sh(s.worktree, 'add', '-f', '.env')
    expect(await saved(s, '.env')).toBe('A=1\n')
  })

  it.each(['--assume-unchanged', '--skip-worktree'])('a file marked %s', async (mark) => {
    const s = setup()
    sh(s.worktree, 'update-index', mark, 'a.txt')
    writeFileSync(join(s.worktree, 'a.txt'), 'other\n')
    const flags = sh(s.worktree, 'ls-files', '-v')
    expect(await saved(s, 'a.txt')).toBe('other\n')
    expect(sh(s.worktree, 'ls-files', '-v')).toBe(flags)
  })

  it('a change of the same size and time', async () => {
    const s = setup()
    const file = join(s.worktree, 'a.txt')
    sh(s.repo, 'config', 'core.trustctime', 'false')
    utimesSync(file, 1000, 1000)
    sh(s.worktree, 'update-index', '--refresh')
    writeFileSync(file, 'START\n')
    utimesSync(file, 1000, 1000)
    expect(await saved(s, 'a.txt')).toBe('START\n')
  })

  it('a staged file that was deleted since', async () => {
    const s = setup()
    writeFileSync(join(s.worktree, 'new.txt'), 'n\n')
    sh(s.worktree, 'add', 'new.txt')
    rmSync(join(s.worktree, 'new.txt'))
    await keepWork(s.home, s.session, false)
    expect(sh(s.repo, 'show', `${ref(s.session.id)}^:new.txt`)).toBe('n\n')
  })

  it('a file outside a sparse checkout, without the others counting as deleted', async () => {
    const s = setup()
    for (const d of ['in', 'out']) {
      mkdirSync(join(s.worktree, d))
      writeFileSync(join(s.worktree, d, 'f'), 'f\n')
    }
    sh(s.worktree, 'add', '-A')
    commit(s.worktree, 'folders')
    sh(s.worktree, 'sparse-checkout', 'set', 'in')
    expect(await contents(s.repo, s.worktree)).toEqual({ files: 0 })
    mkdirSync(join(s.worktree, 'out'))
    writeFileSync(join(s.worktree, 'out', 'new'), 'n\n')
    expect(await saved(s, 'out/new')).toBe('n\n')
    expect(sh(s.repo, 'show', `${ref(s.session.id)}:out/f`)).toBe('f\n')
  })
})

it('counts a renamed file once, and copies a worktree with no index, a conflict or no commits', async () => {
  const s = setup()
  sh(s.worktree, 'mv', 'a.txt', 'b.txt')
  expect(await contents(s.repo, s.worktree)).toEqual({ files: 1 })
  rmSync(join(sh(s.worktree, 'rev-parse', '--absolute-git-dir').trim(), 'index'))
  await keepWork(s.home, s.session, false)
  expect(sh(s.repo, 'ls-tree', '--name-only', ref(s.session.id))).toBe('.gitignore\nb.txt\n')

  const c = setup(s.home, s.repo, '1a1b2c3d')
  for (const [dir, text] of [[s.repo, 'theirs\n'], [c.worktree, 'ours\n']]) {
    writeFileSync(join(dir, 'a.txt'), text)
    sh(dir, 'commit', '-qam', text)
  }
  expect(() => sh(c.worktree, 'merge', 'main')).toThrow()
  appendFileSync(join(c.worktree, 'a.txt'), 'mine\n')
  await keepWork(c.home, c.session, false)
  expect(sh(s.repo, 'show', `${ref(c.session.id)}:a.txt`)).toContain('mine')

  const n = setup(s.home, s.repo, '2a1b2c3d')
  sh(n.worktree, 'checkout', '-q', '--orphan', 'fresh')
  await keepWork(n.home, n.session, false)
  await keepWork(n.home, n.session, false)
  expect(sh(s.repo, 'show', `${ref(n.session.id)}:a.txt`)).toBe('theirs\n')
})

it('removing a worktree leaves the record of another whose disk is away', async () => {
  const { repo, worktree, session } = setup()
  const other = join(temp(), 'other')
  sh(repo, 'worktree', 'add', '-q', '--detach', other)
  renameSync(other, `${other}-away`)
  // Broken, so that git leaves it to AgentDeck to remove.
  rmSync(join(worktree, '.git'))
  await removeWorktree(repo, worktree, session.branch, true)
  expect(sh(repo, 'branch', '--list', session.branch)).toBe('')
  renameSync(`${other}-away`, other)
  expect(sh(other, 'status', '--porcelain')).toBe('')
})

describe('a folder that cannot simply be renamed', () => {
  it.runIf(posix)('is copied from another disk, checked, and only then removed', async () => {
    const { home, repo, worktree, aside, session } = setup()
    const inner = project(join(worktree, 'lib'))
    commit(inner, 'only here')
    mkdirSync(join(worktree, 'shut'))
    writeFileSync(join(worktree, 'shut', 'run.sh'), 'x\n', { mode: 0o755 })
    writeFileSync(join(worktree, 'big'), Buffer.alloc(3 << 20, 7))
    const elsewhere = join(temp(), 'keep.txt')
    writeFileSync(elsewhere, 'keep\n')
    for (const [name, to] of [['out', elsewhere], ['nowhere', 'not/there'], ['folder', 'shut']]) symlinkSync(to, join(worktree, name))
    chmodSync(join(worktree, 'shut'), 0o555)
    // It holds nothing, and cannot be copied. Made from inside: the whole path is too long for one.
    const server = createServer()
    const cwd = process.cwd()
    try {
      process.chdir(worktree)
      await new Promise<void>((r) => server.listen('s', r))
    } finally {
      process.chdir(cwd)
    }
    vi.mocked(rename).mockImplementationOnce(() => failing('EXDEV'))
    await takeAway(home, session, true)
    server.close()
    expect(existsSync(worktree)).toBe(false)
    expect(readFileSync(elsewhere, 'utf8')).toBe('keep\n')
    expect(['out', 'nowhere', 'folder'].map((f) => readlinkSync(join(aside, f)))).toEqual([elsewhere, 'not/there', 'shut'])
    expect(readFileSync(join(aside, 'big')).equals(Buffer.alloc(3 << 20, 7))).toBe(true)
    expect([statSync(join(aside, 'shut')).mode & 0o777, statSync(join(aside, 'shut', 'run.sh')).mode & 0o777]).toEqual([0o555, 0o755])
    expect(lstatSync(join(aside, 's'), { throwIfNoEntry: false })).toBeUndefined()
    sh(repo, 'worktree', 'prune', '--expire=now')
    expect(sh(aside, 'log', '-1', '--format=%s').trim()).toBe('start')
    expect(sh(join(aside, 'lib'), 'log', '-1', '--format=%s').trim()).toBe('only here')
    chmodSync(join(aside, 'shut'), 0o755)
  })

  it('stays where it is when the copy is not the same', async () => {
    const { home, worktree, aside, session } = setup()
    project(join(worktree, 'lib'))
    writeFileSync(join(worktree, 'new.txt'), 'words\n')
    const wrong: ((to: string) => void)[] = [(to) => writeFileSync(to, 'sword\n'), (to) => writeFileSync(to, 'wo'), (to) => mkdirSync(to), () => {}]
    for (const write of wrong) {
      vi.mocked(rename).mockImplementationOnce(() => failing('EXDEV'))
      const { copyFile: real } = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
      vi.mocked(copyFile).mockImplementation(async (from, to, mode) => (String(from).endsWith('new.txt') ? write(String(to)) : real(from, to, mode)))
      await expect(takeAway(home, session, true)).rejects.toThrow('left where it is')
      vi.mocked(copyFile).mockImplementation(real)
      expect(readFileSync(join(worktree, 'new.txt'), 'utf8')).toBe('words\n')
      expect(sh(worktree, 'symbolic-ref', '--short', 'HEAD').trim()).toBe(session.branch)
      expect(existsSync(aside)).toBe(false)
    }
  })

  it('is not copied over something', async () => {
    const [from, to] = [temp(), temp()]
    writeFileSync(join(from, 'a'), 'a')
    await expect(copyWhole(from, join(to, 'there', 'not'))).rejects.toThrow('left where it is')
    expect(readdirSync(from)).toEqual(['a'])
  })

  it('is tried again while Windows holds a file in it open, and not for ever', async () => {
    const { home, worktree, aside } = setup()
    vi.mocked(rename).mockImplementationOnce(() => failing('EBUSY')).mockImplementationOnce(() => failing('EPERM'))
    expect(await setAside(home, worktree)).toBe(aside)
    const next = setup(home, undefined, '1a1b2c3d')
    vi.mocked(rename).mockImplementationOnce(() => failing('ENOSPC'))
    await expect(setAside(home, next.worktree)).rejects.toThrow('ENOSPC')
    expect(existsSync(next.worktree)).toBe(true)
  })
})

it('looks through a folder with very many folders in it', async () => {
  const { repo, worktree } = setup()
  mkdirSync(join(worktree, '.claude'))
  const many = Array.from({ length: 200_000 }, (_, i) => ({ name: `d${i}`, isDirectory: () => true }) as Dirent)
  const { readdir: real } = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
  const lib = project(join(worktree, 'lib'))
  vi.mocked(readdir).mockImplementation((async (dir: string, o: object) => (dir.endsWith('.claude') ? many : dir.includes('.claude') ? [] : real(dir, o as never))) as never)
  const seen = await contents(repo, worktree)
  rmSync(lib, { recursive: true })
  const without = await contents(repo, worktree)
  vi.mocked(readdir).mockImplementation(real as never)
  expect([seen, without]).toEqual([{ files: 0, aside: 'partly' }, { files: 0 }])
})

it('says when the branch it was to delete is still in use', async () => {
  const { home, repo, worktree, aside, session } = setup()
  commit(worktree, 'one')
  project(join(worktree, 'lib'))
  expect(() => execFileSync('git', ['-C', worktree, 'rebase', '-q', '--exec', 'false', 'HEAD~1'], { stdio: 'pipe' })).toThrow()
  expect(await takeAway(home, session, true)).toBe(true)
  expect(branchLeft(session.branch)).toContain(`git branch -D ${session.branch}`)
  sh(aside, 'rebase', '--quit')
  sh(repo, 'branch', '-D', session.branch)
  const next = setup(home, repo, '1a1b2c3d')
  expect(await takeAway(home, next.session, true)).toBe(false)
  const kept = setup(home, repo, '2a1b2c3d')
  expect(await takeAway(home, kept.session, false)).toBe(false)
})

describe('git links after the folder moved', () => {
  it('of a submodule with a sparse checkout', async () => {
    const { home, worktree, aside, session } = setup()
    const lib = project(join(temp(), 'lib'))
    for (const d of ['in', 'out']) {
      mkdirSync(join(lib, d))
      writeFileSync(join(lib, d, 'f'), 'f\n')
    }
    sh(lib, 'add', '-A')
    commit(lib, 'start')
    sh(worktree, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', lib, 'lib')
    sh(join(worktree, 'lib'), 'sparse-checkout', 'set', 'in')
    await takeAway(home, session, false)
    expect(realpathSync(sh(join(aside, 'lib'), 'rev-parse', '--show-toplevel').trim())).toBe(join(aside, 'lib'))
    expect(sh(join(aside, 'lib'), 'status', '--porcelain')).toBe('')
  })

  it('of a worktree elsewhere of a repository in it, and the submodule in that', async () => {
    const { home, worktree, aside, session } = setup()
    const sub = project(join(temp(), 'sub'))
    commit(sub, 'start')
    const lib = project(join(worktree, 'lib'))
    sh(lib, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub, 'sub')
    commit(lib, 'start')
    const [outside, gone] = [join(temp(), 'outside'), join(temp(), 'gone')]
    for (const [name, at] of [['side', outside], ['other', gone]]) sh(lib, 'worktree', 'add', '-q', '-b', name, at)
    sh(outside, '-c', 'protocol.file.allow=always', 'submodule', 'update', '-q', '--init')
    writeFileSync(join(outside, 'new.txt'), 'n\n')
    rmSync(gone, { recursive: true })
    await takeAway(home, session, false)
    expect(sh(outside, 'status', '--porcelain')).toBe('?? new.txt\n')
    expect(realpathSync(sh(join(outside, 'sub'), 'rev-parse', '--show-toplevel').trim())).toBe(join(outside, 'sub'))
    expect(sh(join(aside, 'lib'), 'worktree', 'list')).toContain('outside')
  })

  it.runIf(posix)('one elsewhere that cannot be written to does not stop the move', async () => {
    const { home, worktree, aside, session } = setup()
    const lib = project(join(worktree, 'lib'))
    commit(lib, 'start')
    const outside = join(temp(), 'outside')
    sh(lib, 'worktree', 'add', '-q', '-b', 'side', outside)
    chmodSync(join(outside, '.git'), 0o444)
    await takeAway(home, session, false)
    chmodSync(join(outside, '.git'), 0o644)
    sh(join(aside, 'lib'), 'worktree', 'repair', outside)
    expect(sh(outside, 'status', '--porcelain')).toBe('')
  })
})

describe('a file git refuses to take', () => {
  it('for its line endings', async () => {
    const { home, repo, worktree, aside, session } = setup()
    sh(repo, 'config', 'core.autocrlf', 'input')
    sh(repo, 'config', 'core.safecrlf', 'true')
    writeFileSync(join(worktree, 'new.txt'), 'n\r\n')
    const risk = await atRisk(session, false)
    expect(archiveDetail(session.branch, risk, null)).toContain('git or AgentDeck cannot read or copy')
    await takeAway(home, session, true)
    expect(readFileSync(join(aside, 'new.txt'), 'utf8')).toBe('n\r\n')
  })

  it('for a filter that is not installed', async () => {
    const { home, repo, worktree, aside, session } = setup()
    for (const [k, v] of [['clean', 'no-such-filter'], ['smudge', 'no-such-filter'], ['required', 'true']]) sh(repo, 'config', `filter.lfs.${k}`, v)
    writeFileSync(join(worktree, '.gitattributes'), '*.bin filter=lfs\n')
    writeFileSync(join(worktree, 'new.bin'), 'n\n')
    await takeAway(home, session, true)
    expect(readFileSync(join(aside, 'new.bin'), 'utf8')).toBe('n\n')
  })
})
