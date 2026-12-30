import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { approvedOnly } from '../../shared/review'
import type { Learning } from '../../shared/types'
import { Team } from './index'

/**
 * The lesson rule every agent is held to: it is given the project's approved lessons when it starts, and it may not
 * end its turn after changing the repository until it saved a lesson or said there is none. Each tool asks this file
 * through its own hooks (see hook-main.ts); the state is one small file per session.
 */

/** What a session-start block may hold: Claude Code cuts hook output at 10,000 characters. */
export const LESSONS_CHARS = 8000

interface Gate {
  /** The worktree when this run of the agent started, or last answered. */
  base: string
  /** An agent saved a lesson or said there is none, and nothing has looked at it yet. */
  answered?: boolean
  /** The commit that answer covers: only new commits after it ask again. */
  covered?: string
}

export interface Snapshot {
  head: string
  all: string
}

/** The repository as it is: its commit, and a fingerprint of the commit and the uncommitted changes. Null outside git. */
export function snapshot(cwd: string): Snapshot | null {
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000, maxBuffer: 16 * 1024 * 1024 })
  try {
    const status = git('status', '--porcelain', '--untracked-files=normal')
    let head = ''
    try {
      head = git('rev-parse', 'HEAD').trim()
    } catch {
      /* no commit yet */
    }
    // The diff too: editing a file that was already changed leaves its status line as it was.
    const changes = () => {
      try {
        return git('diff', '--no-ext-diff', '--no-textconv', 'HEAD')
      } catch {
        // Too large to read whole: the line counts still tell that something changed.
        return git('diff', '--no-ext-diff', '--numstat', 'HEAD')
      }
    }
    const diff = head ? changes() : ''
    return { head, all: createHash('sha256').update(`${head}\n${status}\n${diff}`).digest('hex') }
  } catch {
    return null
  }
}

const fileFor = (teamDir: string, key: string) => join(teamDir, 'gate', `${key.replace(/[^\w-]/g, '').slice(0, 100) || 'session'}.json`)

function read(file: string): Gate | null {
  try {
    const g = JSON.parse(readFileSync(file, 'utf8')) as Gate
    return g && typeof g.base === 'string' ? g : null
  } catch {
    return null
  }
}

function write(file: string, g: Gate): void {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(g))
}

/** A run of the agent begins. After a compaction or /clear it is the same run: what it owes stays. */
export function startGate(teamDir: string, key: string, cwd: string, source?: string): void {
  const file = fileFor(teamDir, key)
  if ((source === 'compact' || source === 'clear') && existsSync(file)) return
  write(file, { base: snapshot(cwd)?.all ?? '' })
}

/** The agent saved a lesson, or said there is nothing to save. */
export function answerGate(teamDir: string, key: string): void {
  try {
    const file = fileFor(teamDir, key)
    write(file, { ...(read(file) ?? { base: '' }), answered: true })
  } catch {
    /* never fail a save over this: the agent is only asked once more */
  }
}

/**
 * The agent wants to end its turn. True: send it back. `again` means it was already sent back for this turn, so it is
 * let go: an agent that will not answer is never held in a loop.
 */
export function stopGate(teamDir: string, key: string, cwd: string, again = false): boolean {
  const now = snapshot(cwd)
  if (!now) return false
  const file = fileFor(teamDir, key)
  const g = read(file)
  // Hooks added in the middle of a run: judge from here on.
  if (!g) {
    write(file, { base: now.all })
    return false
  }
  if (g.answered) {
    write(file, { base: now.all, covered: now.head })
    return false
  }
  if (now.all === g.base || (g.covered !== undefined && g.covered === now.head)) return false
  return !again
}

/** The newest approved lessons that fit, quoted as LEARNINGS.md quotes them. */
export function lessonsBlock(repo: string, learnings: Learning[]): string {
  const approved = approvedOnly(learnings)
  if (!approved.length) return `No lessons are saved for ${repo.replace(/\s+/g, ' ')} yet.`
  let from = 0
  let text = Team.render(repo, approved)
  while (text.length > LESSONS_CHARS && from < approved.length - 1) text = Team.render(repo, approved.slice(++from))
  text = text.replace(`${Team.MARKER}\n`, '').slice(0, LESSONS_CHARS)
  return from ? `${text}\n(${from} older lessons are not shown: the team_lessons tool has them all.)\n` : text
}
