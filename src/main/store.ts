import { chmodSync, mkdirSync } from 'node:fs'
import { readSaved, writeWhole } from './safe-write'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Session } from '../shared/types'

/** Everything lives under ~/.agentdeck: state, worktrees and per-repo shared context. */
export const HOME = process.env.AGENTDECK_HOME ?? join(homedir(), '.agentdeck')
export const WORKTREES = join(HOME, 'worktrees')
export const CONTEXT = join(HOME, 'context')
const STATE = join(HOME, 'state.json')

// Private to you: worktrees, team tokens, cached lessons and snapshots live here. An existing folder is tightened too.
mkdirSync(HOME, { recursive: true, mode: 0o700 })
if (process.platform !== 'win32') {
  try {
    chmodSync(HOME, 0o700)
  } catch {
    /* not ours to change (e.g. a shared AGENTDECK_HOME): leave it */
  }
}
mkdirSync(WORKTREES, { recursive: true })
mkdirSync(CONTEXT, { recursive: true })

export function loadSessions(): Session[] {
  const list = readSaved<{ sessions?: unknown } | null>(STATE, null, (v) => Array.isArray(v?.sessions))?.sessions
  // One entry that is not a session must not take the others (or the app) with it: its worktree is found again as lost.
  const usable = (Array.isArray(list) ? list : []).filter((s): s is Session => !!s && [s.id, s.repo, s.worktree].every((v) => typeof v === 'string' && v))
  // Processes do not survive an app restart, and neither does a handoff that was under way.
  return usable.map(({ handoff: _h, idle: _i, ...s }) => ({ ...s, title: String(s.title ?? 'Session'), status: 'exited' as const }))
}

export function saveSessions(sessions: Session[]): void {
  writeWhole(STATE, JSON.stringify({ sessions }, null, 2))
}
