import { sessionState, type Session } from './types'

/** Longer than a lunch break: only then is a summary worth reading. */
export const AWAY_MS = 60 * 60_000

type Item = Pick<Session, 'id' | 'status' | 'attention' | 'resolved' | 'exitCode' | 'statusSince'>

/** What changed while nobody was looking. Waiting includes sessions that were already waiting; the rest are new since then. */
export function awaySummary<T extends Item>(sessions: T[], since: number): { waiting: T[]; finished: T[]; failed: T[] } {
  const fresh = (s: T) => (s.statusSince ?? 0) > since
  return {
    waiting: sessions.filter((s) => sessionState(s) === 'needs-you'),
    finished: sessions.filter((s) => sessionState(s) === 'done' && fresh(s)),
    failed: sessions.filter((s) => sessionState(s) === 'stopped' && !!s.exitCode && fresh(s))
  }
}
