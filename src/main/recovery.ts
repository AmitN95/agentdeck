import { randomBytes } from 'node:crypto'
import { accessSync, constants, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { readdir, rename } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { AGENTS, MODEL_NAME, type AgentId, type Session } from '../shared/types'
import { BRANCH_NAME, baseRef, currentBranch, git, gitInput, removeWorktree } from './git'
import { readSaved, unusedPath, writeOwnFile, writeWhole } from './safe-write'

/**
 * Getting work back. Before Archive removes anything, what it would remove is kept as a ref in your own repository
 * (never pushed); and a worktree that no session knows about can be made into a session again.
 */

export interface Archived {
  id: string
  repo: string
  title: string
  branch: string
  ref: string
  at: number
  /** Uncommitted files that were in the worktree. */
  files: number
}

export interface LostSession {
  worktree: string
  repo: string
  branch: string
  title: string
  id: string
  note: Partial<SessionNote>
}

const KEEP = 100

/** What a session is beyond its files, kept in the worktree's own git folder (outside the working tree). */
export type SessionNote = Pick<Session, 'title' | 'agent' | 'baseBranch' | 'teamId' | 'hidden' | 'privateTitle' | 'borrowed' | 'model' | 'profile' | 'help'>

const noteFile = (worktree: string): string | null => {
  const dir = gitFolder(worktree)
  return dir && join(dir, 'agentdeck.json')
}

/** Writes the note, so a lost session comes back as it was: same agent, same name, still hidden if it was. */
export function noteSession(s: Session): void {
  const file = noteFile(s.worktree)
  if (!file) return
  const { title, agent, baseBranch, teamId, hidden, privateTitle, borrowed, model, profile, help } = s
  try {
    writeFileSync(file, JSON.stringify({ title, agent, baseBranch, teamId, hidden, privateTitle, borrowed, model, profile, help }))
  } catch {
    /* the worktree is going away */
  }
}

const isProfile = (v: unknown): v is { id: string; name: string } =>
  !!v && typeof v === 'object' && /^[A-Za-z0-9-]{1,64}$/.test(String((v as { id?: unknown }).id)) && typeof (v as { name?: unknown }).name === 'string'

const isHelp = (v: unknown): v is { request: string; from: string } =>
  !!v && typeof v === 'object' && /^[\w-]{1,64}$/.test(String((v as { request?: unknown }).request)) && typeof (v as { from?: unknown }).from === 'string'

/** The note, checked: anything running in the worktree could have written it. */
function readNote(worktree: string): Partial<SessionNote> {
  const file = noteFile(worktree)
  let n: Record<string, unknown> = {}
  try {
    n = (file && (JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>)) || {}
  } catch {
    /* none */
  }
  const text = (v: unknown, max = 200) => (typeof v === 'string' && v.trim() ? v.slice(0, max) : undefined)
  return {
    title: text(n.title, 120),
    agent: typeof n.agent === 'string' && Object.hasOwn(AGENTS, n.agent) ? (n.agent as AgentId) : undefined,
    baseBranch: typeof n.baseBranch === 'string' && BRANCH_NAME.test(n.baseBranch) ? n.baseBranch : undefined,
    teamId: text(n.teamId, 64),
    model: typeof n.model === 'string' && MODEL_NAME.test(n.model) ? n.model : undefined,
    ...(typeof n.hidden === 'boolean' && { hidden: n.hidden }),
    privateTitle: n.privateTitle === true,
    borrowed: n.borrowed === true,
    ...(isProfile(n.profile) && { profile: { id: n.profile.id, name: n.profile.name.slice(0, 60) } }),
    ...(isHelp(n.help) && { help: { request: n.help.request, from: n.help.from.slice(0, 60) } })
  }
}
const list = (home: string) => join(home, 'archived.json')

export const archived = (home: string): Archived[] => {
  const saved = readSaved<unknown>(list(home), [])
  return Array.isArray(saved) ? saved.filter((a): a is Archived => !!a && typeof a === 'object' && typeof a.id === 'string' && typeof a.repo === 'string' && typeof a.ref === 'string') : []
}

export interface AtRisk {
  /** Uncommitted files in the worktree. */
  files: number
  /** Commits that nothing but the session's own branch or folder holds. */
  commits: number
  /** Where those commits end: the folder's own commit, and the branch (which may be somewhere else). */
  tips: { from: 'folder' | 'branch'; commit: string }[]
  /** false: part of it could not be read, so more may be lost than is counted. */
  known: boolean
  /** Why Archive moves the folder aside instead of removing it (see setAside). */
  aside?: Aside
}

/** `unread`: git cannot read the folder, or its project. `partly`: a copy in git would leave out part of the work in it. */
type Aside = 'unread' | 'partly'

/** Whether git can tell what is in the worktree. One whose own link is broken may answer for a repository around it: that is a no. */
async function readable(worktree: string): Promise<boolean> {
  try {
    return realpathSync.native((await git(worktree, ['rev-parse', '--show-toplevel'])).trim()) === realpathSync.native(worktree)
  } catch {
    return false
  }
}

const hasRepo = (repo: string) => git(repo, ['rev-parse', '--git-dir']).then(() => true, () => false)

/** Whether a copy of the worktree's work can be kept: git reads the folder, and the project the copy goes into is there. */
const copyable = async (repo: string, worktree: string) => (await hasRepo(repo)) && readable(worktree)

/**
 * The folders in a worktree that have a `.git` of their own: repositories, worktrees and submodules, also in ignored
 * folders. `all` is false when a folder could not be looked into.
 */
async function repositoriesIn(worktree: string): Promise<{ found: string[]; all: boolean }> {
  const found: string[] = []
  let all = true
  const look = async (dir: string): Promise<string[]> => {
    try {
      const entries = await readdir(dir, { withFileTypes: true })
      if (dir !== worktree && entries.some((e) => e.name.toLowerCase() === '.git')) found.push(dir)
      return entries.filter((e) => e.isDirectory() && e.name.toLowerCase() !== '.git').map((e) => join(dir, e.name))
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') all = false
      return []
    }
  }
  const waiting = [worktree]
  // One by one: a folder can have more folders in it than a call takes arguments.
  while (waiting.length) for (const inside of await Promise.all(waiting.splice(-64).map(look))) for (const dir of inside) waiting.push(dir)
  return { found, all }
}

/** In a worktree's own git folder, and gone with it: submodules' commits, and changes git put away while it rebases or merges. */
const ONLY_THERE = ['modules', 'rebase-merge/autostash', 'rebase-apply/autostash', 'MERGE_AUTOSTASH']

const isThere = (path: string) => !!lstatSync(path, { throwIfNoEntry: false })

const cannotRead = (path: string): boolean => {
  const st = lstatSync(path, { throwIfNoEntry: false })
  if (!st || st.isSymbolicLink()) return false
  try {
    accessSync(path, constants.R_OK)
    return false
  } catch {
    return true
  }
}

type Run = (args: string[], input?: string) => Promise<string>

/**
 * Runs git on a copy of the worktree's index, so its own is not touched. The copy hides nothing: files marked "assume
 * unchanged" or "skip" are compared too, and every file is compared by its content.
 */
async function withIndex<T>(worktree: string, use: (run: Run) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'agentdeck-index-'))
  const index = join(dir, 'index')
  const who = { GIT_AUTHOR_NAME: 'AgentDeck', GIT_AUTHOR_EMAIL: 'agentdeck@localhost', GIT_COMMITTER_NAME: 'AgentDeck', GIT_COMMITTER_EMAIL: 'agentdeck@localhost' }
  const run: Run = (args, input = '') => gitInput(worktree, ['-c', 'core.sparseCheckout=false', '-c', 'core.fsmonitor=false', ...args], input, { ...process.env, ...who, GIT_INDEX_FILE: index })
  try {
    const own = (await git(worktree, ['rev-parse', '--path-format=absolute', '--git-path', 'index'])).trim()
    if (existsSync(own)) {
      copyFileSync(own, index)
      // Older than every file: git trusts no saved time and reads them.
      utimesSync(index, 1, 1)
      const marked = (await run(['ls-files', '-v', '-z']))
        .split('\0')
        .filter((l) => /^[a-zS] /.test(l))
        .map((l) => l.slice(2))
        .filter((f) => isThere(join(worktree, f)))
      for (const mark of marked.length ? ['--no-assume-unchanged', '--no-skip-worktree'] : []) await run(['update-index', mark, '-z', '--stdin'], `${marked.join('\0')}\0`)
    } else await run(['read-tree', 'HEAD'])
    return await use(run)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** The uncommitted files, whatever the repository's settings say about showing them. Throws when git would not take them all in a copy. */
const changedFiles = (worktree: string): Promise<string[]> =>
  withIndex(worktree, async (run) => {
    const parts = (await run(['status', '--porcelain', '-z', '--untracked-files=all', '--ignore-submodules=none'])).split('\0').filter(Boolean)
    const files: string[] = []
    for (let i = 0; i < parts.length; i++) {
      files.push(parts[i].slice(3))
      // A renamed file is followed by its old name.
      if (/^(R|C|.R|.C)/.test(parts[i])) i++
    }
    // Tried, as only git knows: core.safecrlf refuses some line endings, and a filter it needs (LFS) may be missing.
    if (files.length) await run(['add', '-A'])
    return files
  })

export interface Contents {
  /** Uncommitted files; 0 when the folder is moved aside with all of them. */
  files: number
  aside?: Aside
}

/** What is in a worktree, and whether a copy in git can hold it. When in doubt it cannot. */
export async function contents(repo: string, worktree: string): Promise<Contents> {
  if (!existsSync(worktree)) return { files: 0 }
  if (!(await copyable(repo, worktree))) return { files: 0, aside: 'unread' }
  try {
    const { found, all } = await repositoriesIn(worktree)
    const own = (await git(worktree, ['rev-parse', '--absolute-git-dir'])).trim()
    if (!all || found.length || ONLY_THERE.some((f) => existsSync(join(own, f)))) return { files: 0, aside: 'partly' }
    const files = await changedFiles(worktree)
    return files.some((f) => cannotRead(join(worktree, f))) ? { files: 0, aside: 'partly' } : { files: files.length }
  } catch {
    return { files: 0, aside: 'partly' }
  }
}

/** Where the folders of archived sessions go that no whole copy can be made of. */
export const ASIDE = 'set-aside'

const real = (path: string): string => {
  try {
    return realpathSync.native(path)
  } catch {
    return resolve(path)
  }
}

/** A `.git` file that names its git folder, or null for anything else. */
const gitFolder = (dir: string): string | null => {
  try {
    const to = /^gitdir: (.+)$/m.exec(readFileSync(join(dir, '.git'), 'utf8'))?.[1].trim()
    return to ? real(resolve(dir, to)) : null
  } catch {
    return null
  }
}

/** The worktrees of the repository in `dir`, wherever they are, when that repository is kept inside `root`. */
function worktreesOf(dir: string, root: string): string[] {
  const own = gitFolder(dir) ?? real(join(dir, '.git'))
  if (!own.startsWith(root + sep)) return []
  try {
    return readdirSync(join(own, 'worktrees')).flatMap((name) => {
      const folder = join(own, 'worktrees', name)
      const file = join(folder, 'gitdir')
      return existsSync(file) ? [real(dirname(resolve(folder, readFileSync(file, 'utf8').trim())))] : []
    })
  } catch {
    return [] // it has none
  }
}

/** Renames a folder. Windows can hold files open for a moment after a process exits, so it is tried again, as in removeWorktree. */
async function renamed(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await rename(from, to)
    } catch (e) {
      if (attempt === 4 || !['EBUSY', 'EPERM', 'EACCES'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)))
    }
  }
}

/**
 * Moves a worktree out of the way, with everything in it. It stays a working checkout, and so do the worktrees and
 * submodules in it, and worktrees elsewhere of a repository in it: git would otherwise clean up their commits. Returns
 * where to; null when there is nothing to move.
 */
export async function setAside(home: string, worktree: string): Promise<string | null> {
  if (!existsSync(worktree) || !readdirSync(worktree).length) return null
  const from = real(worktree)
  const own = gitFolder(worktree)
  if (own && existsSync(join(own, 'locked'))) throw new Error(`${worktree} is locked (git worktree lock). Unlock it to archive this session.`)
  const inside = (path: string) => path === from || path.startsWith(from + sep)
  const links: { dir: string; folder: string; back: boolean; trees: string[] }[] = []
  const dirs = new Set([from, ...(await repositoriesIn(from)).found])
  // A set also visits what is added on the way: a worktree elsewhere can have submodules, and those worktrees.
  for (const dir of dirs) {
    for (const other of worktreesOf(dir, from)) {
      if (inside(other) || dirs.has(other) || !existsSync(other)) continue
      dirs.add(other)
      for (const d of (await repositoriesIn(other)).found) dirs.add(d)
    }
    const folder = gitFolder(dir)
    if (!folder || !existsSync(folder) || !(inside(dir) || inside(folder))) continue
    const names = (path: string, what: string) => !!path && real(resolve(folder, path)) === what
    const back = existsSync(join(folder, 'gitdir')) ? readFileSync(join(folder, 'gitdir'), 'utf8').trim() : ''
    // A sparse checkout moves this setting to the second file.
    const trees: string[] = []
    for (const file of ['config', 'config.worktree']) {
      if (names((await git(from, ['config', '--file', join(folder, file), '--get', 'core.worktree']).catch(() => '')).trim(), dir)) trees.push(file)
    }
    links.push({ dir, folder, back: names(back, join(dir, '.git')), trees })
  }
  mkdirSync(join(home, ASIDE), { recursive: true, mode: 0o700 })
  let to = unusedPath(join(home, ASIDE, basename(worktree)))
  // Always a rename, never a copy and delete, so nothing can be lost on the way. Where the worktrees are on another disk
  // than AgentDeck's own folder, it goes beside them instead.
  await renamed(worktree, to).catch(async (e: NodeJS.ErrnoException) => {
    if (e.code !== 'EXDEV') throw e
    const beside = join(dirname(from), `.${ASIDE}`)
    mkdirSync(beside, { recursive: true, mode: 0o700 })
    to = unusedPath(join(beside, basename(from)))
    await renamed(from, to)
  })
  const moved = (path: string) => (inside(path) ? join(real(to), path.slice(from.length)) : path)
  for (const l of links) {
    const [dir, folder] = [moved(l.dir), moved(l.folder)]
    try {
      writeOwnFile(join(dir, '.git'), `gitdir: ${folder}\n`)
      if (l.back) writeFileSync(join(folder, 'gitdir'), `${join(dir, '.git')}\n`)
      for (const file of l.trees) await git(to, ['config', '--file', join(folder, file), 'core.worktree', dir])
    } catch (e) {
      // One elsewhere that cannot be written to does not stop the move: `git worktree repair` mends it later.
      if (inside(l.dir)) throw e
    }
  }
  // Off its branch, which can then be checked out elsewhere or deleted. Its files and index stay as they are.
  if (await readable(to)) {
    const head = (await git(to, ['rev-parse', '--verify', '--quiet', 'HEAD']).catch(() => '')).trim()
    if (head) await git(to, ['update-ref', '--no-deref', 'HEAD', head])
  }
  return to
}

type Work = { repo: string; worktree: string; branch: string; baseBranch: string }

/** What removing the worktree (and the branch, when it goes too) would lose. `seen`: its contents, when already looked at. */
export async function atRisk(s: Work, deleteBranch: boolean, seen?: Contents): Promise<AtRisk> {
  const read = (at: string, ...args: string[]) => git(at, args).then((o) => o.trim(), () => null)
  const { files, aside } = seen ?? (await contents(s.repo, s.worktree))
  const open = existsSync(s.worktree) && aside !== 'unread'
  const out: AtRisk = { files, commits: 0, tips: [], known: aside !== 'unread', ...(aside && { aside }) }
  // Everything the other branches (and the base, which may be origin's) already hold is safe.
  const base = await baseRef(s.repo, s.baseBranch).catch(() => s.baseBranch)
  const baseTip = await read(s.repo, 'rev-parse', '--verify', '--quiet', `${base}^{commit}`)
  const safe = ['--not', ...(deleteBranch ? [`--exclude=${s.branch}`] : []), '--branches', ...(baseTip ? [baseTip] : [])]
  const folder = open ? await read(s.worktree, 'rev-parse', 'HEAD') : null
  const branch = deleteBranch ? await read(s.repo, 'rev-parse', '--verify', '--quiet', `refs/heads/${s.branch}`) : null
  const held: string[] = []
  for (const [from, commit] of [['branch', branch], ['folder', folder]] as const) {
    if (!commit) continue
    const count = await read(s.repo, 'rev-list', '--count', commit, ...held.map((c) => `^${c}`), ...safe)
    // Not countable: kept, and said.
    if (count === null) out.known = false
    else if (!Number(count)) continue
    out.commits += Number(count ?? 0)
    out.tips.push({ from, commit })
    held.push(commit)
  }
  return out
}

/** What the Archive question says. `kept`: at risk when the branch stays; `gone`: when it is deleted too (null: it never is). */
export function archiveDetail(branch: string, kept: AtRisk, gone: AtRisk | null): string {
  const n = (k: number, what: string) => `${k} ${what}${k === 1 ? '' : 's'}`
  const copy = 'A copy is kept; restore it in Settings.'
  const more = gone ? gone.commits - kept.commits : 0
  return [
    kept.aside
      ? `The agent stops. ${kept.aside === 'unread' ? 'Git cannot read its worktree or its project' : 'A copy in git cannot hold all of its worktree (it has another repository, worktree or submodule in it, or something that git or AgentDeck cannot read or copy)'}, so the folder is moved to ${ASIDE} in AgentDeck’s own folder (or to .set-aside beside the worktrees, when they are on another disk), with everything in it. Look there for work that was not committed.${kept.aside === 'partly' ? ` Branch ${branch} can stay for later.` : ''}`
      : `The agent stops and its worktree is removed. Branch ${branch} can stay for later.`,
    kept.files && `${n(kept.files, 'uncommitted file')} will leave the worktree. ${copy}`,
    kept.commits && `${n(kept.commits, 'commit')} made in the worktree ${kept.commits === 1 ? 'is' : 'are'} on no branch. ${copy}`,
    more > 0 && `Deleting the branch removes ${n(more, 'commit')} no other branch has. ${copy}`,
    !kept.aside && !(gone ?? kept).known && 'Part of its work could not be counted, so there may be more in it than this says.'
  ]
    .filter(Boolean)
    .join('\n\n')
}

/** A commit of everything in the worktree (ignored files left out), made without touching its branch or index. */
const snapshot = (worktree: string, head: string): Promise<string> =>
  withIndex(worktree, async (run) => {
    const commit = async (tree: string, message: string, parent: string) => (await run(['commit-tree', tree, ...(parent ? ['-p', parent] : []), '-m', message])).trim()
    // What was staged can differ from the file, or be all that is left of it. There is no such tree during a conflict.
    const staged = (await run(['write-tree']).catch(() => '')).trim()
    await run(['add', '-A'])
    const tree = (await run(['write-tree'])).trim()
    const before = head && (await git(worktree, ['rev-parse', `${head}^{tree}`])).trim()
    const parent = staged && staged !== tree && staged !== before ? await commit(staged, 'Staged when AgentDeck archived this session', head) : head
    return commit(tree, 'Uncommitted work when AgentDeck archived this session', parent)
  })

let turn: Promise<unknown> = Promise.resolve()
/** One at a time: the list is read, then written after git has answered, and sessions are archived side by side. */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const done = turn.then(work)
  turn = done.catch(() => undefined)
  return done
}

interface Copy {
  /** What the entry is called when nothing has that name yet. */
  id: string
  branch: string
  title: string
  files: number
  commit: string
  /** For uncommitted files: the commit they were on. */
  on?: string
}

/**
 * Adds copies to the list. One that is there is never written over: Archive can fail part-way and be tried again, when
 * less is left in the folder. Work an earlier copy of this session already holds is not copied again.
 */
async function record(home: string, s: { id: string; repo: string }, copies: Copy[]): Promise<Archived> {
  const saved = archived(home)
  const earlier = saved.filter((a) => a.repo === s.repo && (a.id === s.id || a.id.startsWith(`${s.id}-`)))
  const within = (commit: string, ref: string) => git(s.repo, ['merge-base', '--is-ancestor', commit, ref]).then(() => true, () => false)
  const trees = (from: string, to: string) => git(s.repo, ['log', '--format=%T', `${from}..${to}`])
  const holds = async (a: Archived, c: Copy) =>
    c.on === undefined ? within(c.commit, a.ref) : !!c.on && (await within(c.on, a.ref)) && (await trees(c.on, a.ref)) === (await trees(c.on, c.commit))
  const kept: Archived[] = []
  for (const c of copies) {
    let entry: Archived | undefined
    for (const a of earlier) if (!entry && (await holds(a, c))) entry = a
    for (let i = 1; !entry; i++) {
      const nth = i > 1 ? `-${i}` : ''
      const id = `${c.id}${nth}`
      const ref = `refs/agentdeck/archived/${id}`
      if ([...saved, ...kept].some((a) => a.id === id) || (await git(s.repo, ['rev-parse', '--verify', '--quiet', ref]).then(() => true, () => false))) continue
      // The empty value: only when there is no such ref.
      await git(s.repo, ['update-ref', ref, c.commit, ''])
      entry = { id, repo: s.repo, title: c.title, branch: `${c.branch}${nth}`, ref, at: Date.now(), files: c.files }
    }
    if (!kept.includes(entry)) kept.push(entry)
  }
  const all = [...kept, ...saved.filter((a) => !kept.includes(a))]
  writeWhole(list(home), JSON.stringify(all.slice(0, KEEP), null, 2), 0o600)
  for (const old of all.slice(KEEP)) await git(old.repo, ['update-ref', '-d', old.ref]).catch(() => undefined)
  return kept[0]
}

/**
 * Keeps what archiving would remove: uncommitted files, commits made in the folder that no branch has, and the branch's
 * commits when the branch goes too. Nothing to lose keeps nothing. A failure is thrown, so nothing is removed without
 * its copy. When the folder and the branch ended up in different places, both are kept.
 */
export async function keepWork(home: string, s: Work & { id: string; title: string }, deleteBranch: boolean, seen?: Contents): Promise<Archived | null> {
  // A project that was deleted or moved has nowhere to keep a copy, and its session must still be removable.
  if (!(await hasRepo(s.repo))) return null
  // Files of a folder that is moved aside whole are not in this copy.
  const { files, tips } = await atRisk(s, deleteBranch, seen)
  const head = files ? (await git(s.worktree, ['rev-parse', '--verify', '--quiet', 'HEAD']).catch(() => '')).trim() : undefined
  const folder = head === undefined ? tips.find((t) => t.from === 'folder')?.commit : await snapshot(s.worktree, head)
  const branch = tips.find((t) => t.from === 'branch')?.commit
  // The folder's copy already holds the branch when it was made on top of it.
  const covered = folder && branch && (await git(s.repo, ['merge-base', '--is-ancestor', branch, folder]).then(() => true, () => false))
  const copies: Copy[] = []
  if (branch && !covered) copies.push({ id: s.id, branch: s.branch, title: s.title, files: 0, commit: branch })
  if (folder) {
    const apart = copies.length ? { id: `${s.id}-folder`, branch: `${s.branch}-folder`, title: `${s.title} (its folder)` } : { id: s.id, branch: s.branch, title: s.title }
    copies.push({ ...apart, files, commit: folder, on: head })
  }
  return copies.length ? inTurn(() => record(home, s, copies)) : null
}

/**
 * Takes a session's worktree away, and its branch when asked: first a copy of what would be lost, then the folder. A
 * folder no copy can hold is moved aside whole. `unlink` takes the shared context out of it before anything is removed.
 * Answers whether the branch was to go and is still there: git keeps one that a rebase or another worktree uses.
 */
export async function takeAway(home: string, s: Work & { id: string; title: string }, deleteBranch: boolean, unlink: () => void = () => {}): Promise<boolean> {
  const seen = await contents(s.repo, s.worktree)
  await keepWork(home, s, deleteBranch, seen)
  unlink()
  if (seen.aside) await setAside(home, s.worktree)
  await removeWorktree(s.repo, s.worktree, s.branch, deleteBranch)
  return deleteBranch && git(s.repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${s.branch}`]).then(() => true, () => false)
}

/** Said after an archive whose branch could not be deleted. */
export const branchLeft = (branch: string): string =>
  `Branch ${branch} was not deleted, because git still uses it: a rebase or bisect in the archived folder is not finished, or another worktree has it open. Nothing is lost. When you no longer need it, end that and run: git branch -D ${branch}`

/** Brings archived work back as a new branch `recovered/…`, to open a session on or merge. Existing branches are untouched. */
export async function restoreArchived(home: string, id: string): Promise<string> {
  const entry = archived(home).find((a) => a.id === id)
  if (!entry) throw new Error('That archived work is not listed any more.')
  if (!existsSync(entry.repo)) throw new Error(`The project folder ${entry.repo} is not there any more. Put it back, then restore.`)
  if (!(await git(entry.repo, ['rev-parse', '--verify', '--quiet', entry.ref]).then(() => true, () => false))) {
    throw new Error('The saved copy is no longer in that repository.')
  }
  const branch = `recovered/${entry.branch.replace(/^(agent|recovered)\//, '')}`
  const exists = await git(entry.repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).then((o) => o.trim(), () => '')
  const commit = (await git(entry.repo, ['rev-parse', '--verify', entry.ref])).trim()
  if (exists && exists !== commit) throw new Error(`Branch ${branch} already exists. Rename or delete it, then restore again.`)
  if (!exists) await git(entry.repo, ['branch', branch, entry.ref])
  return branch
}

const isDir = (p: string): boolean => {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false // a link that leads nowhere: the others still count
  }
}

/** Worktrees under AgentDeck's folder that no session points at, as after a lost or damaged session list. */
export async function lostSessions(worktrees: string, known: string[]): Promise<LostSession[]> {
  const have = new Set(known.map((p) => resolve(p)))
  const dirs = (at: string) => {
    try {
      return readdirSync(at).map((n) => join(at, n)).filter(isDir)
    } catch {
      return []
    }
  }
  const found: LostSession[] = []
  for (const worktree of dirs(worktrees).flatMap(dirs)) {
    if (have.has(resolve(worktree)) || !existsSync(join(worktree, '.git'))) continue
    try {
      const repo = dirname(resolve(worktree, (await git(worktree, ['rev-parse', '--git-common-dir'])).trim()))
      const name = worktree.split(/[\\/]/).pop()!
      const id = /-([0-9a-f]{8})$/.exec(name)?.[1] ?? randomBytes(4).toString('hex')
      const note = readNote(worktree)
      const title = note.title ?? name.replace(/-[0-9a-f]{8}$/, '').replace(/-/g, ' ')
      found.push({ worktree, repo, branch: await currentBranch(worktree), id, title, note })
    } catch {
      // Its repository is gone: nothing a session could work on.
    }
  }
  return found
}
