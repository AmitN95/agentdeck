import { closeSync, constants, copyFileSync, ftruncateSync, lstatSync, openSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, extname, join, relative, sep } from 'node:path'

/**
 * Writing inside a worktree. What is there first is decided by the repository, so a link it committed where AgentDeck
 * writes must never send the write somewhere else on this computer.
 */

const isLink = (path: string): boolean => {
  try {
    return lstatSync(path).isSymbolicLink()
  } catch {
    return false
  }
}

/** Writes a file AgentDeck owns: a link in its place is removed (never followed). */
export function writeOwnFile(path: string, data: string): void {
  if (isLink(path)) unlinkSync(path)
  const flags = constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0)
  // Not opened as "create or empty": Windows refuses that for a hidden file, and git hides the `.git` of a worktree.
  let fd: number
  try {
    fd = openSync(path, flags)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
    fd = openSync(path, flags | constants.O_CREAT, 0o644)
  }
  try {
    ftruncateSync(fd, 0)
    writeFileSync(fd, data)
  } finally {
    closeSync(fd)
  }
}

/** Whether writing `path` stays in `root`: nothing on the way there is a link that leaves it, and it is not a link. */
export function staysInside(root: string, path: string): boolean {
  let at = root
  for (const part of relative(root, dirname(path)).split(sep).filter(Boolean)) {
    if (part === '..') return false
    at = join(at, part)
    if (!isLink(at)) continue
    try {
      if (!`${realpathSync(at)}${sep}`.startsWith(`${realpathSync(root)}${sep}`)) return false
    } catch {
      return false // leads nowhere
    }
  }
  return !isLink(path)
}

/** A damaged file found since the app started: where it was set aside, and whether an earlier copy took its place. */
export interface Damaged {
  file: string
  kept: string
  restored: boolean
}
export const damaged: Damaged[] = []

/** Files that are there but could not be read (no permission, too many open files): not lost, so not to be written over. */
const unread = new Set<string>()

/** A saved file of another kind than what is expected (null, a list for an object) is as damaged as one that will not parse. */
const sameKind = (value: unknown, fallback: unknown): boolean =>
  fallback === null || typeof fallback !== 'object' || (typeof value === 'object' && value !== null && Array.isArray(value) === Array.isArray(fallback))

const parsed = <T>(file: string): { value: T } | null => {
  try {
    return { value: JSON.parse(readFileSync(file, 'utf8')) as T }
  } catch {
    return null
  }
}

/**
 * A saved JSON file, or `fallback` when there is none. A file that will not parse is set aside as `<file>.unreadable-<time>`
 * before anything writes over it, and the last good copy (`<file>.bak`, see writeWhole) is used in its place.
 */
export function readSaved<T>(file: string, fallback: T, valid: (value: T) => boolean = () => true): T {
  const good = (value: T) => sameKind(value, fallback) && valid(value)
  let text: string
  try {
    text = readFileSync(file, 'utf8')
    unread.delete(file)
  } catch (e) {
    if (!['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '')) unread.add(file)
    return fallback
  }
  try {
    const value = JSON.parse(text) as T
    if (!good(value)) throw new Error('not what is kept in this file')
    return value
  } catch {
    const kept = `${file}.unreadable-${Date.now()}`
    try {
      renameSync(file, kept)
    } catch {
      return fallback // gone meanwhile
    }
    const copy = parsed<T>(`${file}.bak`)
    const last = copy && good(copy.value) ? copy : null
    if (last) copyFileSync(`${file}.bak`, file)
    damaged.push({ file, kept, restored: !!last })
    return last ? last.value : fallback
  }
}

/** `path`, or the first of `name-2`, `name-3`… when something has that name: a move must not replace what was put there before. */
export function unusedPath(path: string): string {
  const ext = extname(path)
  let free = path
  for (let i = 2; lstatSync(free, { throwIfNoEntry: false }); i++) free = `${path.slice(0, path.length - ext.length)}-${i}${ext}`
  return free
}

/** Writes a whole file or nothing: a crash part-way leaves the old one. The last readable version is kept as `<file>.bak`. */
export function writeWhole(file: string, text: string, mode?: number): void {
  if (unread.delete(file)) {
    const kept = `${file}.unreadable-${Date.now()}`
    try {
      renameSync(file, kept)
      damaged.push({ file, kept, restored: false })
    } catch {
      /* gone meanwhile */
    }
  } else if (parsed(file)) copyFileSync(file, `${file}.bak`)
  const tmp = `${file}.tmp`
  writeFileSync(tmp, text, mode === undefined ? {} : { mode })
  renameSync(tmp, file)
}
