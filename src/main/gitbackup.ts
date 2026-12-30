import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { git } from './git'
import { writePrivate } from './backup'

/**
 * Backups versioned with git: when the backup folder is a git repository, one stable file is committed (only when its
 * content changed) and pushed to origin, so every version of every lesson, tool and skill stays in the history.
 * A repository GitHub reports as public is never pushed to: backups hold your team's lessons.
 */

export const GIT_FILE = 'agentdeck-backup.md'
const UNCHANGED = 'Nothing changed since the last version.'

/** The backup without its export time, which changes every run. */
const body = (text: string) => text.replace(/^exported: .*$/m, '')

/**
 * Whether `dir` is the top folder of a git repository. A folder inside another repository (your home folder kept in git,
 * say) does not count: a push from it would publish your lessons to that repository's origin.
 */
export async function isGitRepo(dir: string): Promise<boolean> {
  return git(dir, ['rev-parse', '--is-inside-work-tree', '--show-prefix']).then(
    (o) => {
      const [inside, prefix] = o.split('\n')
      return inside === 'true' && !prefix
    },
    () => false
  )
}

/** The computer an SSH address means: your SSH settings may give github.com another name. null when ssh cannot say. */
const sshHost = (host: string): Promise<string | null> =>
  promisify(execFile)('ssh', ['-G', '--', host], { timeout: 10_000, windowsHide: true }).then(
    ({ stdout }) => /^hostname (\S+)$/m.exec(stdout)?.[1] ?? null,
    () => null
  )

/** Where a remote leads: a repository on GitHub, somewhere else (another host, a folder), or null when that cannot be told. */
export async function whereTo(remote: string, resolve: (host: string) => Promise<string | null> = sshHost, platform = process.platform): Promise<{ github: string } | 'elsewhere' | null> {
  const url = remote.trim()
  let host: string
  let path: string
  let ssh = false
  const web = /^([a-z][a-z0-9+.-]*):\/\/(?:[^/@]*@)?(\[[^\]]*\]|[^/:]*)(?::\d*)?\/(.*)$/i.exec(url)
  // "host:path" as scp writes it. A slash before the colon makes it a folder, and so does a drive letter: C:\x anywhere,
  // and on Windows every single letter. Elsewhere a single letter can be a name in your SSH settings.
  const scp = web || /^[a-z]:\\/i.test(url) || (platform === 'win32' && /^[a-z]:/i.test(url)) ? null : /^(?:[^/@:]+@)?([^/:@]+):(.+)$/.exec(url)
  if (web) {
    if (web[1].toLowerCase() === 'file') return 'elsewhere'
    ;[, , host, path] = web
    ssh = /ssh/i.test(web[1])
  } else if (scp) {
    ;[, host, path] = scp
    ssh = true
  } else return 'elsewhere'
  if (ssh) {
    // A name that starts with a dash is no host, and nothing to hand to a program.
    const real = host.startsWith('-') ? null : await resolve(host)
    if (!real) return null
    host = real
  }
  // GitHub's other addresses (gists) can be public too, and cannot be asked about.
  if (!/^(www\.|ssh\.)?github\.com\.?$/i.test(host)) return /\.github\.com\.?$/i.test(host) ? null : 'elsewhere'
  const m = /^\/*([\w.-]+)\/([\w.-]+?)(?:\.git)?\/*$/.exec(path)
  return m ? { github: `${m[1]}/${m[2]}` } : null
}

/** true / false from GitHub's public API (a private repository answers 404 there); null when unknown. */
export async function githubPublic(remote: string, fetchFn: typeof fetch = fetch, resolve?: (host: string) => Promise<string | null>): Promise<boolean | null> {
  const to = await whereTo(remote, resolve)
  return to && to !== 'elsewhere' ? repoPublic(to.github, fetchFn) : null
}

async function repoPublic(repo: string, fetchFn: typeof fetch): Promise<boolean | null> {
  try {
    const r = await fetchFn(`https://api.github.com/repos/${repo}`, { headers: { accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(8000) })
    if (r.status === 404) return false
    if (!r.ok) return null
    return (await r.json()).private === false
  } catch {
    return null
  }
}

export interface GitBackupResult {
  file: string
  committed: boolean
  pushed: boolean
  /** Why it was not pushed, when it was not. */
  note?: string
}

export async function gitBackup(dir: string, text: string, message: string, fetchFn: typeof fetch = fetch, resolve?: (host: string) => Promise<string | null>): Promise<GitBackupResult> {
  if (!(await isGitRepo(dir))) throw new Error('The backup folder is not the top folder of a git repository.')
  const file = join(dir, GIT_FILE)
  let before = ''
  try {
    before = readFileSync(file, 'utf8')
  } catch {
    /* first backup */
  }
  if (!before || body(before) !== body(text)) writePrivate(file, text)
  // Asked of git, not of the file: a commit that failed last time (signing, a lock) is still waiting.
  const changed = !!(await git(dir, ['status', '--porcelain', '--', GIT_FILE])).trim()
  if (changed) {
    await git(dir, ['add', '--', GIT_FILE])
    // Use your git identity; a repository without one gets AgentDeck's.
    const named = (await git(dir, ['config', 'user.email']).catch(() => '')).trim()
    const who = named ? [] : ['-c', 'user.name=AgentDeck', '-c', 'user.email=agentdeck@localhost']
    await git(dir, [...who, 'commit', '--no-verify', '-m', message, '--', GIT_FILE])
  }
  const remote = (await git(dir, ['remote', 'get-url', 'origin']).catch(() => '')).trim()
  if (!remote) return { file, committed: changed, pushed: false, note: changed ? 'Committed. The repository has no origin to push to.' : UNCHANGED }
  // Everything origin does not have yet, which is what a push would publish.
  const waiting = await git(dir, ['log', '--name-only', '--format=%x01', 'HEAD', '--not', '--remotes=origin'])
  if (!waiting.trim()) return { file, committed: changed, pushed: false, note: UNCHANGED }
  const held = (why: string): GitBackupResult => ({ file, committed: changed, pushed: false, note: `Committed, not pushed: ${why}` })
  if (waiting.split('\n').some((f) => f && f !== '\x01' && f !== GIT_FILE)) {
    return held('this repository has other commits that are not on origin, and pushing would publish them too. Push them yourself, or use a folder of its own.')
  }
  // A repository can push to other addresses than the one it reads from: each has to be private.
  const pushes = (await git(dir, ['remote', 'get-url', '--push', '--all', 'origin'])).split('\n').map((l) => l.trim())
  for (const url of new Set([remote, ...pushes].filter(Boolean))) {
    const to = await whereTo(url, resolve)
    if (to === 'elsewhere') continue
    if (!to) return held('AgentDeck could not tell where origin leads, so not whether it is private. Check its address (git remote -v).')
    const open = await repoPublic(to.github, fetchFn)
    if (open === true) return held('the GitHub repository is public, and backups hold your lessons. Make it private.')
    if (open === null) return held('GitHub could not say whether the repository is private. It will be tried again.')
  }
  try {
    await git(dir, ['push', '--quiet', 'origin', 'HEAD'])
    return { file, committed: changed, pushed: true }
  } catch (e) {
    return held((e as Error).message.split('\n').find((l) => /error|fatal|denied|rejected/i.test(l)) ?? 'push failed')
  }
}
