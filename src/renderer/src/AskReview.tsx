import { useState } from 'react'
import { pullRequestRepo, type Teammate } from '../../shared/asks'
import type { Session } from '../../shared/types'
import { useDialog } from './dialog'
import { Icon } from './Icon'

/** Ask one teammate to look at this session's pull request. */
export function AskReview({ session }: { session: Session }) {
  const [open, setOpen] = useState(false)
  const [people, setPeople] = useState<Teammate[] | null>(null)
  const [said, setSaid] = useState('')
  const pop = useDialog(() => setOpen(false))
  if (!pullRequestRepo(session.pr) || session.hidden || !session.teamId || session.teamId === 'personal') return null

  const toggle = () => {
    setOpen(!open)
    setSaid('')
    if (!open) void window.api.teammates(session.id).then(setPeople).catch((e: Error) => (setPeople([]), setSaid(e.message)))
  }
  const ask = (t: Teammate) =>
    void window.api.askReview(session.id, t.id).then(
      () => setSaid(`Asked ${t.name}.`),
      (e: Error) => setSaid(e.message)
    )

  return (
    <span className="lessons-wrap" role="listitem">
      <button className="stat-item lessons-chip" aria-expanded={open} onClick={toggle}>
        <Icon name="users" size={12} />
        Ask for review
      </button>
      {open && (
        <div ref={pop} className="handoff-pop lessons-pop" role="dialog" aria-label="Ask a teammate to review">
          <strong>Who should look at it?</strong>
          <p className="muted">They get the pull request’s link and this session’s title, nothing else.</p>
          {people?.map((t) => (
            <button key={t.id} className="row-item" onClick={() => ask(t)}>
              <span className="row-main">{t.name}</span>
              <span className="chev">›</span>
            </button>
          ))}
          {people && !people.length && !said && <p className="empty-note">No teammates yet. Invite one from the team menu.</p>}
          {said && <p role="status">{said}</p>}
        </div>
      )}
    </span>
  )
}
