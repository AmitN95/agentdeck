import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, renameSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { git } from './git'
import { linkDir, unlinkDir } from './platform'

/**
 * A repository's shared context (lessons, tools, initial context) lives in AgentDeck's own folder and is linked into
 * each worktree as `.agentdeck`. What is in a worktree is decided by its branch, so nothing is ever read or written
 * through that name without checking that it is still AgentDeck's link.
 */

export const LINK = '.agentdeck'

const short = (repoKey: string) => repoKey.replace(/[^a-zA-Z0-9]+/g, '-')

/** The folder name of a repo's context, from its key. The hash keeps keys apart that read the same without punctuation. */
export function contextSlug(repoKey: string): string {
  return `${short(repoKey)}-${createHash('sha256').update(repoKey).digest('hex').slice(0, 8)}`
}

/** Projects could share a folder of the old name. The one its lessons were last written for takes it; another starts a new one. */
function ownedBy(dir: string, repoKey: string): boolean {
  try {
    const title = /^# Learnings for (.+)$/m.exec(readFileSync(join(dir, 'LEARNINGS.md'), 'utf8'))?.[1].trim()
    return !title || title === repoKey.replace(/\s+/g, ' ').trim()
  } catch {
    return true
  }
}

/** The context folder of a team and repo when there is one, or null. */
export function knownContext(root: string, teamId: string, repoKey: string): string | null {
  const dir = join(root, teamId, contextSlug(repoKey))
  // The name from before the hash, moved once.
  const older = join(root, teamId, short(repoKey))
  if (!existsSync(dir) && existsSync(older) && ownedBy(older, repoKey)) {
    try {
      renameSync(older, dir)
    } catch {
      /* in use (Windows): a new folder is filled instead */
    }
  }
  return existsSync(dir) ? dir : null
}

/** One context folder per team and repo, so two teams on the same repo keep their lessons apart. Made if missing. */
export function contextFolder(root: string, teamId: string, repoKey: string): string {
  const dir = knownContext(root, teamId, repoKey) ?? join(root, teamId, contextSlug(repoKey))
  mkdirSync(dir, { recursive: true })
  return dir
}

const within = (path: string, root: string) => `${path}${sep}`.startsWith(`${root}${sep}`)

/** Whether a link leads into `root`, also when the folder it named has moved since. */
function leadsInto(link: string, root: string): boolean {
  try {
    return within(realpathSync(link), realpathSync(root))
  } catch {
    const to = resolve(dirname(link), readlinkSync(link))
    return within(to, resolve(root)) || within(to, realpathSync(root))
  }
}

/**
 * Makes `<worktree>/.agentdeck` lead to `dir`. A link into another context folder (an older one, or that of a team you
 * left) is renewed. Anything else at that name came with the branch: it is left alone, and the answer is false.
 */
export function linkContext(worktree: string, dir: string, root: string): boolean {
  const link = join(worktree, LINK)
  try {
    if (!lstatSync(link).isSymbolicLink() || !leadsInto(link, root)) return false
    if (existsSync(link) && realpathSync(link) === realpathSync(dir)) return true
    unlinkDir(link)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return false
  }
  if (!existsSync(worktree)) return false
  try {
    linkDir(dir, link)
    return true
  } catch {
    return false
  }
}

/** Whether a branch, tag or commit has something of its own at `.agentdeck`, where the link has to go. */
export async function tracksContext(repo: string, ref: string): Promise<boolean> {
  return (await git(repo, ['ls-tree', '--name-only', ref, '--', LINK]).catch(() => '')).trim() !== ''
}

export const TRACKED_CONTEXT = `This branch has its own "${LINK}" in git. AgentDeck keeps its lessons and tools under that name: rename or remove it in the branch, then start the session.`
