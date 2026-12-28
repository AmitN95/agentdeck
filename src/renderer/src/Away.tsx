import { useEffect, useState } from 'react'
import { AWAY_MS, awaySummary } from '../../shared/away'
import { AGENTS, type Session } from '../../shared/types'
import { Icon } from './Icon'

const SEEN = 'agentdeck.lastSeen'
const SINCE = 'agentdeck.awaySince'

/** When the unread "while you were away" began, or null. Kept until dismissed, also across restarts. */
export function useAway(): [number | null, () => void] {
  const [since, setSince] = useState<number | null>(() => Number(localStorage.getItem(SINCE)) || null)
  useEffect(() => {
    const look = () => {
      if (!document.hasFocus()) return
      const last = Number(localStorage.getItem(SEEN)) || 0
      const now = Date.now()
      localStorage.setItem(SEEN, String(now))
      if (!last || now - last < AWAY_MS || localStorage.getItem(SINCE)) return
      localStorage.setItem(SINCE, String(last))
      setSince(last)
    }
    look()
    const t = setInterval(look, 30_000)
    window.addEventListener('focus', look)
    return () => {
      clearInterval(t)
      window.removeEventListener('focus', look)
    }
  }, [])
  return [since, () => (localStorage.removeItem(SINCE), setSince(null))]
}

export const hasAwayNews = (sessions: Session[], since: number | null) => since !== null && Object.values(awaySummary(sessions, since)).some((l) => l.length)

export function AwayCard({ sessions, since, onOpen, onDone }: { sessions: Session[]; since: number; onOpen: (id: string) => void; onDone: () => void }) {
  const a = awaySummary(sessions, since)
  const rows = [
    ...a.waiting.map((s) => ({ s, dot: 'needs-you', what: 'Waiting for you' })),
    ...a.failed.map((s) => ({ s, dot: 'stopped', what: 'Stopped with an error' })),
    ...a.finished.map((s) => ({ s, dot: 'done', what: 'Finished' }))
  ]
  if (!rows.length) return null
  return (
    <section className="panel away" aria-labelledby="away-h">
      <header className="has-action">
        <div className="panel-head">
          <h2 id="away-h">
            <Icon name="clock" size={15} />
            While you were away
          </h2>
          <span className="muted">Since {new Date(since).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}</span>
        </div>
        <button onClick={onDone}>Got it</button>
      </header>
      <div className="panel-body">
        {rows.map(({ s, dot, what }) => (
          <button key={s.id} className="row-item" onClick={() => onOpen(s.id)}>
            <span className={`dot ${dot}`} />
            <span className="row-main">
              <strong>{s.title}</strong>
              <span className="muted">
                {what} · {s.repoKey.split('/').pop()} · {AGENTS[s.agent].label}
              </span>
            </span>
            <span className="chev">›</span>
          </button>
        ))}
      </div>
    </section>
  )
}
