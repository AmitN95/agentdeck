import { useEffect, useState } from 'react'
import type { Learning, Session } from '../../shared/types'
import { useDialog } from './dialog'
import { Icon } from './Icon'

/** The approved lessons a session is given to read, so you can see what the shared memory puts in front of the agent. */
export function GivenLessons({ session }: { session: Session }) {
  const [lessons, setLessons] = useState<Learning[]>([])
  const [open, setOpen] = useState(false)
  const pop = useDialog(() => setOpen(false))

  useEffect(() => {
    let alive = true
    const load = () => void window.api.learnings(session.id).then((l) => alive && setLessons(l)).catch(() => {})
    load()
    const timer = setInterval(load, 60_000)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [session.id, open])

  if (session.agent === 'shell' || !lessons.length) return null
  const fresh = (l: Learning) => Date.parse(l.createdAt) > session.createdAt
  const sorted = [...lessons].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
  const count = `${lessons.length} lesson${lessons.length === 1 ? '' : 's'}`
  return (
    <span className="lessons-wrap" role="listitem">
      <button className="stat-item lessons-chip" aria-expanded={open} title="Lessons this session is given to read" onClick={() => setOpen((o) => !o)}>
        <Icon name="bulb" size={12} />
        {count}
      </button>
      {open && (
        <div ref={pop} className="handoff-pop lessons-pop" role="dialog" aria-label="Lessons for this session">
          <strong>{count} for this project</strong>
          <p className="muted">The agent is told to read these, from .agentdeck/LEARNINGS.md.</p>
          <ul>
            {sorted.map((l) => (
              <li key={l.id}>
                <span>{l.title || l.text}</span>
                <span className="muted">
                  {l.author}
                  {fresh(l) && ' · added after this session started'}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </span>
  )
}
