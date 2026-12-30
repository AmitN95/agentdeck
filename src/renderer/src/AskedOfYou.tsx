import { useEffect, useState } from 'react'
import type { ReviewAsk } from '../../shared/asks'
import { Icon } from './Icon'
import { cleanError } from './errors'

/** Reviews teammates asked of you, on every team you are in. */
export function AskedOfYou() {
  const [asks, setAsks] = useState<ReviewAsk[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    let alive = true
    const load = () => void window.api.reviewAsks().then((a) => alive && setAsks(a)).catch(() => {})
    load()
    const t = setInterval(load, 30_000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [])
  if (!asks.length) return null
  const done = async (a: ReviewAsk) => {
    setError('')
    try {
      await window.api.reviewDone(a.teamId, a.id)
      setAsks((l) => l.filter((x) => x.id !== a.id))
    } catch (e) {
      setError(cleanError(e))
    }
  }
  return (
    <section className="panel away" aria-labelledby="asked-h">
      <header>
        <h2 id="asked-h">
          <Icon name="users" size={15} />
          Reviews asked of you
        </h2>
      </header>
      <div className="panel-body">
        {error && <div className="error" role="alert">{error}</div>}
        {asks.map((a) => (
          <div key={a.id} className="asked">
            <a className="row-item" href={a.pr} target="_blank" rel="noreferrer">
              <span className="row-main">
                <strong dir="auto">{a.title}</strong>
                <span className="muted">
                  {a.from} · {a.repo.split('/').pop()} · {a.teamName}
                </span>
              </span>
              <span className="chev">›</span>
            </a>
            <button onClick={() => void done(a)}>Done</button>
          </div>
        ))}
      </div>
    </section>
  )
}
