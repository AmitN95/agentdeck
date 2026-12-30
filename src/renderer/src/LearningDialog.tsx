import { useDialog } from './dialog'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from './Icon'
import { backdrop } from './backdrop'
import { cleanError } from './errors'
import { useDiscard } from './Discard'
import type { Session } from '../../shared/types'

/** Save learning: one note for every future session on this repository (Electron has no window.prompt). */
export function LearningDialog({ session, onClose: closed }: { session: Session; onClose: () => void }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const [error, setError] = useState('')
  const save = () => {
    if (busy) return // the shortcut and the form can fire again before the first save answers
    setBusy(true)
    window.api
      .addLearning(session.id, text.trim())
      .then((r) => (r?.waiting ? setWaiting(true) : closed()))
      .catch((e: Error) => {
        setError(cleanError(e))
        setBusy(false)
      })
  }
  const { close: onClose, ask } = useDiscard(!waiting && !!text.trim(), closed)
  const dialog = useDialog(onClose)
  // On the page itself: inside the session it would be cut off, and lie under the Overview.
  return createPortal(
    <div className="modal-bg" {...backdrop(onClose, !waiting && !!text.trim())}>
      <form
        ref={dialog}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="learn-title"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault()
          if (text.trim()) save()
        }}
      >
        <h2 id="learn-title"><Icon name="bulb" size={16} />Save a learning</h2>
        {waiting ? (
          <>
            <p role="status">Saved. Sessions read it after someone else on your team approves it.</p>
            <div className="row end">
              <button type="button" className="primary" autoFocus onClick={closed}>Close</button>
            </div>
          </>
        ) : (
          <>
            <label htmlFor="learn-text">What should future sessions on this repository know?</label>
            <textarea
              id="learn-text"
              autoFocus
              rows={5}
              dir="auto"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === 'Enter' && text.trim() && save()}
              placeholder="e.g. Run the migrations before the integration tests, or the orders table is missing."
            />
            <p className="muted">Every new session here reads it, and your team does too if this session is shared.</p>
            {error && <div className="error" role="alert">{error}</div>}
            <div className="row end">
              <button type="button" onClick={onClose}>Cancel</button>
              <button className="primary" disabled={!text.trim() || busy}>{busy ? 'Saving…' : 'Save'}</button>
            </div>
          </>
        )}
      </form>
      {ask}
    </div>,
    document.body
  )
}
