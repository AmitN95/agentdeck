import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { AGENTS, MODEL_NAME, type AgentId, type Session } from '../shared/types'
import { BRANCH_NAME, baseRef, currentBranch, git } from './git'
import { readSaved, writeWhole } from './safe-write'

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
  try {
    const dir = /^gitdir: (.+)$/m.exec(readFileSync(join(worktree, '.git'), 'utf8'))?.[1].trim()
    return dir ? join(resolve(worktree, dir), 'agentdeck.json') : null
  } catch {
    return null
  }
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
  /** The folder is there and git cannot read it: Archive moves it aside instead of removing it (see setAside). */
  unread?: boolean
}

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

/** Where the folders of archived sessions go that no copy can be made of (their project was moved or removed, or their link to it broke). */
export const ASIDE = 'set-aside'

/** Moves a worktree no copy can be made of out of the way, with everything in it. Returns where to; null when there is nothing to move. */
export async function setAside(home: string, repo: string, worktree: string): Promise<string | null> {
  if (!existsSync(worktree) || !readdirSync(worktree).length || (await copyable(repo, worktree))) return null
  const name = basename(worktree)
  mkdirSync(join(home, ASIDE), { recursive: true, mode: 0o700 })
  let to = join(home, ASIDE, name)
  for (let i = 2; existsSync(to); i++) to = join(home, ASIDE, `${name}-${i}`)
  renameSync(worktree, to)
  return to
}

type Work = { repo: string; worktree: string; branch: string; baseBranch: string }

/** What removing the worktree (and the branch, when it goes too) would lose. */
export async function atRisk(s: Work, deleteBranch: boolean): Promise<AtRisk> {
  const read = (at: string, ...args: string[]) => git(at, args).then((o) => o.trim(), () => null)
  const there = existsSync(s.worktree)
  const open = there && (await copyable(s.repo, s.worktree))
  const status = open ? await read(s.worktree, 'status', '--porcelain') : there ? null : ''
  const out: AtRisk = { files: (status ?? '').split('\n').filter(Boolean).length, commits: 0, tips: [], known: status !== null, ...(there && !open && { unread: true }) }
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
    kept.unread
      ? `The agent stops. Git cannot read its worktree or its project, so the folder is moved to ${ASIDE} in AgentDeck’s own folder, with everything in it. Look there for work that was not committed.`
      : `The agent stops and its worktree is removed. Branch ${branch} can stay for later.`,
    kept.files && `${n(kept.files, 'uncommitted file')} will leave the worktree. ${copy}`,
    kept.commits && `${n(kept.commits, 'commit')} made in the worktree ${kept.commits === 1 ? 'is' : 'are'} on no branch. ${copy}`,
    more > 0 && `Deleting the branch removes ${n(more, 'commit')} no other branch has. ${copy}`,
    !kept.unread && !(gone ?? kept).known && 'Part of its work could not be counted, so there may be more in it than this says.'
  ]
    .filter(Boolean)
    .join('\n\n')
}

/** A commit of everything in the worktree (ignored files left out), made without touching its branch or index. */
async function snapshot(worktree: string): Promise<string> {
  const index = join(tmpdir(), `agentdeck-index-${randomBytes(6).toString('hex')}`)
  const who = { GIT_AUTHOR_NAME: 'AgentDeck', GIT_AUTHOR_EMAIL: 'agentdeck@localhost', GIT_COMMITTER_NAME: 'AgentDeck', GIT_COMMITTER_EMAIL: 'agentdeck@localhost' }
  const run = async (...args: string[]) =>
    (await promisify(execFile)('git', args, { cwd: worktree, env: { ...process.env, ...who, GIT_INDEX_FILE: index }, maxBuffer: 32 * 1024 * 1024, windowsHide: true })).stdout.trim()
  try {
    await run('read-tree', 'HEAD')
    await run('add', '-A')
    return await run('commit-tree', await run('write-tree'), '-p', 'HEAD', '-m', 'Uncommitted work when AgentDeck archived this session')
  } finally {
    rmSync(index, { force: true })
  }
}

/**
 * Keeps what archiving would remove: uncommitted files, commits made in the folder that no branch has, and the branch's
 * commits when the branch goes too. Nothing to lose keeps nothing. A failure is thrown, so nothing is removed without
 * its copy. When the folder and the branch ended up in different places, both are kept.
 */
export async function keepWork(home: string, s: Work & { id: string; title: string }, deleteBranch: boolean): Promise<Archived | null> {
  // A project that was deleted or moved has nowhere to keep a copy, and its session must still be removable.
  if (!(await hasRepo(s.repo))) return null
  // Files git cannot read are not in this copy: their folder is moved aside whole (setAside).
  const files = (await readable(s.worktree)) ? (await git(s.worktree, ['status', '--porcelain'])).split('\n').filter(Boolean).length : 0
  const { tips } = await atRisk(s, deleteBranch)
  const folder = files ? await snapshot(s.worktree) : tips.find((t) => t.from === 'folder')?.commit
  const branch = tips.find((t) => t.from === 'branch')?.commit
  const entry = (id: string, name: string, title: string, n: number): Archived => ({ id, repo: s.repo, title, branch: name, ref: `refs/agentdeck/archived/${id}`, at: Date.now(), files: n })
  const kept: { entry: Archived; commit: string }[] = []
  // The folder's copy already holds the branch when it was made on top of it.
  const covered = folder && branch && (await git(s.repo, ['merge-base', '--is-ancestor', branch, folder]).then(() => true, () => false))
  if (branch && !covered) kept.push({ entry: entry(s.id, s.branch, s.title, 0), commit: branch })
  if (folder) kept.push({ entry: kept.length ? entry(`${s.id}-folder`, `${s.branch}-folder`, `${s.title} (its folder)`, files) : entry(s.id, s.branch, s.title, files), commit: folder })
  if (!kept.length) return null
  for (const k of kept) await git(s.repo, ['update-ref', k.entry.ref, k.commit])
  const all = [...kept.map((k) => k.entry), ...archived(home).filter((a) => !kept.some((k) => k.entry.id === a.id))]
  for (const old of all.slice(KEEP)) await git(old.repo, ['update-ref', '-d', old.ref]).catch(() => undefined)
  writeWhole(list(home), JSON.stringify(all.slice(0, KEEP), null, 2), 0o600)
  return kept[0].entry
}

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
