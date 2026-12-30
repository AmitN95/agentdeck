import { useState } from 'react'
import { createPortal } from 'react-dom'
import type { SwarmView } from '../../shared/types'
import { backdrop } from './backdrop'
import { ConfirmDialog } from './Confirm'
import { useDialog } from './dialog'
import { useDiscard } from './Discard'
import { cleanError } from './errors'

const DOT: Record<string, string> = { working: 'working', done: 'done', failed: 'needs-you', 'needs you': 'needs-you' }
const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
/** A task written as one long prompt still needs a name that fits a heading. */
export const shortTitle = (title: string): string => {
  const first = title.split(/(?<=[.!?])\s|\n/)[0].replace(/\.$/, '')
  return first.length > 56 ? `${first.slice(0, 55).trimEnd()}…` : first
}

/** One swarm: who is in it, what was said, and your say: write to it, pause it, or stop it. */
export function Swarm({ swarm, onOpen, onChanged, onClose: closed }: { swarm: SwarmView; onOpen: (sessionId: string) => void; onChanged: () => void; onClose: () => void }) {
  const [to, setTo] = useState('all')
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [stopping, setStopping] = useState(false)
  const [sending, setSending] = useState(false)
  const { close: onClose, leave, ask } = useDiscard(!!text.trim(), closed, 'Your message is not sent.')
  const dialog = useDialog(onClose)
  const { use } = swarm
  const tokens = Object.values(use?.used ?? {}).reduce((a, b) => a + b, 0)
  const open = swarm.members.filter((m) => m.state !== 'done' && m.state !== 'failed')
  // Once every worker's task is over and the lead has stopped, there is nobody to write to.
  const live = open.some((m) => m.state !== 'stopped')
  const who = (name: string) => {
    if (name === 'lead') return 'Lead'
    if (name === 'all') return 'Everyone'
    const m = swarm.members.find((x) => x.name === name)
    return m ? shortTitle(m.title) : 'You'
  }
  const act = (p: Promise<unknown>) => p.then(() => (setError(''), onChanged()), (e) => setError(cleanError(e)))
  const send = () => {
    if (!text.trim() || sending) return
    setSending(true)
    // Only what was sent goes: you may have typed the next message meanwhile.
    void act(window.api.swarmSend(swarm.leadId, open.some((m) => m.name === to) ? to : 'all', text).then(() => setText((now) => (now === text ? '' : now)))).finally(() => setSending(false))
  }

  return createPortal(
    <div className="modal-bg" {...backdrop(onClose, !!text.trim())}>
      <div ref={dialog} className="modal swarm" role="dialog" aria-modal="true" aria-labelledby="swarm-title" onClick={(e) => e.stopPropagation()}>
        <header>
          <h2 id="swarm-title" dir="auto" title={swarm.title}>{shortTitle(swarm.title)}</h2>
          <p className="muted">
            Swarm · {swarm.members.length - 1} worker{swarm.members.length === 2 ? '' : 's'}
            {use && !use.paused && ` · ${Math.round((Date.now() - use.startedAt) / 60_000)} min · ${(tokens / 1e6).toFixed(1)}M tokens`}
          </p>
        </header>
        {use?.paused && <p className="warn">{use.paused === 'you' ? 'Paused' : `Reached its ${use.paused === 'time' ? 'time' : 'token'} limit`}: no messages are delivered and no new worker starts.</p>}
        {swarm.stuck && <p className="warn">Everyone is waiting for someone else. Send a message to move it on.</p>}
        <ul className="swarm-members" aria-label="Members">
          {swarm.members.map((m) => (
            <li key={m.sessionId}>
              <button type="button" title={`${m.title}: open its session`} onClick={() => leave(() => onOpen(m.sessionId))}>
                <span className={`dot ${DOT[m.state] ?? ''}`} />
                <strong dir="auto">{who(m.name)}</strong>
                <span className="muted">{m.state}</span>
              </button>
            </li>
          ))}
        </ul>
        <ul className="swarm-messages" aria-label="Messages">
          {!swarm.messages.length && <li className="muted">No messages yet.</li>}
          {swarm.messages.map((m) => (
            <li key={m.id}>
              <p className="swarm-from">
                <strong>{who(m.from)}</strong> → {who(m.to)}
                <span className="swarm-type">{m.type}</span>
                <time className="muted">{time(m.at)}</time>
              </p>
              {m.text.length > 280 || m.text.split('\n').length > 5 ? (
                <details>
                  <summary>{m.text.slice(0, 200).trimEnd()}…</summary>
                  <p dir="auto">{m.text}</p>
                </details>
              ) : (
                <p dir="auto">{m.text}</p>
              )}
            </li>
          ))}
        </ul>
        {live && (
          <div className="swarm-compose">
            <select aria-label="To" value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="all">Everyone</option>
              {open.map((m) => <option key={m.name} value={m.name}>{who(m.name)}</option>)}
            </select>
            <input dir="auto" aria-label="Message" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && send()} placeholder="Write to your agents" />
            <button type="button" className="primary" disabled={!text.trim() || sending} onClick={send}>{sending ? 'Sending…' : 'Send'}</button>
          </div>
        )}
        {error && <div className="error">{error}</div>}
        <footer>
          {use && (use.paused
            ? <button type="button" onClick={() => void act(window.api.swarmAllow(swarm.leadId))}>Allow more</button>
            : <button type="button" onClick={() => void act(window.api.swarmPause(swarm.leadId))}>Pause</button>)}
          {live && <button type="button" className="danger" onClick={() => setStopping(true)}>Stop all</button>}
          <button type="button" className="swarm-close" onClick={onClose}>Close</button>
        </footer>
      </div>
      {ask}
      {stopping && (
        <ConfirmDialog title="Stop every agent in this swarm?" confirmLabel="Stop all" danger onCancel={() => setStopping(false)} onConfirm={() => act(window.api.swarmStop(swarm.leadId)).then(() => setStopping(false))}>
          <p>The lead and its workers stop where they are. Their worktrees stay, and Resume continues a session.</p>
        </ConfirmDialog>
      )}
    </div>,
    document.body
  )
}
