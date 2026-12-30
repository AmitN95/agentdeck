import type { Session } from '../../shared/types'
import { Icon } from './Icon'

/** Under the terminal of a session whose agent is not running: what it printed last, often the reason, stays readable. */
export function StoppedNotice({ session, busy, onResume }: { session: Pick<Session, 'status' | 'exitCode'>; busy?: boolean; onResume: () => void }) {
  if (session.status !== 'exited') return null
  const finished = session.exitCode === 0
  return (
    <div className={`stopped-notice ${finished ? 'finished' : ''}`} role="status">
      <Icon name={finished ? 'check' : session.exitCode ? 'alert' : 'pause'} size={16} />
      <h2>{finished ? 'Agent finished' : session.exitCode ? `Stopped with an error (code ${session.exitCode})` : 'Session stopped'}</h2>
      <p>Your work and the conversation are kept.</p>
      <button type="button" className="primary" disabled={busy} onClick={onResume}><Icon name="play" size={14} /> {busy ? 'Resuming…' : 'Resume'}</button>
    </div>
  )
}
