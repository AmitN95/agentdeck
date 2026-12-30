import { useState, type ReactNode } from 'react'
import { ConfirmDialog } from './Confirm'

/**
 * One rule for every dialog you type in: closing it (Escape, Cancel) asks first while it holds something you typed.
 * Use `close` wherever the dialog closes without saving, `leave` for a button that goes somewhere else, and render `ask`
 * inside it.
 */
export function useDiscard(typed: boolean | (() => boolean), onClose: () => void, about = 'What you typed here is not saved.'): { close: () => void; leave: (go: () => void) => void; ask: ReactNode } {
  const [asking, setAsking] = useState<{ go: () => void } | null>(null)
  const leave = (go: () => void) => ((typeof typed === 'function' ? typed() : typed) ? setAsking({ go }) : go())
  return {
    close: () => leave(onClose),
    leave,
    ask: asking && (
      <ConfirmDialog title="Discard your changes?" confirmLabel="Discard" cancelLabel="Keep editing" danger onCancel={() => setAsking(null)} onConfirm={() => (setAsking(null), asking.go())}>
        <p>{about}</p>
      </ConfirmDialog>
    )
  }
}
