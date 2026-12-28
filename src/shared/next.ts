import { needsYou, sessionState, type Session } from './types'

type Item = Pick<Session, 'id' | 'status' | 'attention' | 'resolved' | 'exitCode' | 'statusSince'>

/**
 * The session to go to after `current`: those waiting for an answer, longest first; when none is, those that finished
 * and are not marked resolved. Null when there is nowhere else to go.
 */
export function nextForYou(sessions: Item[], current: string | null): string | null {
  const oldest = (list: Item[]) => [...list].sort((a, b) => (a.statusSince ?? 0) - (b.statusSince ?? 0))
  const asking = oldest(sessions.filter(needsYou))
  const queue = asking.length ? asking : oldest(sessions.filter((s) => sessionState(s) === 'done'))
  const next = queue[(queue.findIndex((s) => s.id === current) + 1) % (queue.length || 1)]
  return next && next.id !== current ? next.id : null
}
