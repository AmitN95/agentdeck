import { useDialog } from './dialog'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Notice, NoticeKind } from '../../shared/types'
import { ConfirmDialog } from './Confirm'
import { useClosing } from './useClosing'
import { Icon, type IconName } from './Icon'

const LOOK: Record<NoticeKind | 'failed', [IconName, string]> = {
  failed: ['alert', 'Open'],
  waiting: ['alert', 'Open'],
  done: ['check', 'Review'],
  invite: ['invite', 'See the plan'],
  team: ['users', 'Open'],
  lesson: ['bulb', 'Review'],
  tool: ['tools', 'See it'],
  pr: ['commit', 'Open'],
  update: ['restart', 'Open']
}

const ago = (at: number) => {
  const min = Math.floor((Date.now() - at) / 60_000)
  return min < 1 ? 'now' : min < 60 ? `${min}m` : min < 1440 ? `${Math.floor(min / 60)}h` : `${Math.floor(min / 1440)}d`
}

/** Above the bell's row with the same gap and left edge as the task queue's panel, however tall the footer is. */
function above(bell: HTMLElement | null): React.CSSProperties | undefined {
  const row = bell?.parentElement?.getBoundingClientRect()
  const top = bell?.getBoundingClientRect().top
  return row && top !== undefined ? { insetInlineStart: bell!.parentElement!.firstElementChild!.getBoundingClientRect().left, bottom: window.innerHeight - top + 8, maxHeight: top - 24 } : undefined
}

/** The bell: what happened while you were not looking, with one button to deal with each. */
export function Notifications({ onOpen }: { onOpen: (n: Notice) => void }) {
  const [items, setItems] = useState<Notice[]>([])
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState('')
  const [discard, setDiscard] = useState<Notice>()
  const { mounted, leaving } = useClosing(open)
  const root = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    void window.api.notices()?.then(setItems, () => undefined)
    return window.api.onNotices(setItems)
  }, [])
  const panel = useDialog(() => setOpen(false))
  // The menu bar's Notifications item (and its shortcut).
  useEffect(() => {
    const toggle = () => setOpen((o) => !o)
    window.addEventListener('agentdeck:notifications', toggle)
    return () => window.removeEventListener('agentdeck:notifications', toggle)
  }, [])

  const [, resized] = useState(0)
  useEffect(() => {
    if (!open) return
    const again = () => resized((n) => n + 1)
    window.addEventListener('resize', again)
    return () => window.removeEventListener('resize', again)
  }, [open])
  // After the render, not during it: React puts focus back where it was at the end of a render.
  useEffect(() => {
    if (leaving && document.activeElement?.closest('.bell-panel')) root.current?.focus()
  }, [leaving])
  const unread = items.filter((n) => !n.read).length
  // The ones waiting on you stand out from the ones that only tell you something.
  const urgent = items.some((n) => !n.read && (n.kind === 'waiting' || n.kind === 'failed' || n.kind === 'invite'))
  const label = unread ? `Notifications, ${unread} new` : 'Notifications'
  const act = (n: Notice) => {
    void window.api.noticeRead(n.id)
    // A refused lesson has nowhere to go to: the button copies it, to change and save again.
    if (n.text) return void window.api.copy(n.text).then(() => {
      setCopied(n.id)
      setTimeout(() => setCopied(''), 1800)
    })
    setOpen(false)
    onOpen(n)
  }

  return (
    <>
      <button ref={root} type="button" className={`icon-button bell ${urgent ? 'urgent' : ''}`} aria-label={label} title={label} aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="bell" size={16} />
        {unread > 0 && <span className="bell-count">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {mounted &&
        createPortal(
          <div className={`bell-back${leaving ? ' leaving' : ''}`} aria-hidden={leaving || undefined} onClick={() => setOpen(false)}>
            <div ref={leaving ? null : panel} className="bell-panel" style={above(root.current)} role="dialog" aria-label="Notifications" onClick={(e) => e.stopPropagation()}>
              <div className="bell-head">
                <h2>Notifications</h2>
                {unread > 0 && <button type="button" className="link" onClick={() => void window.api.noticeRead()}>Mark all read</button>}
                {items.some((n) => !n.text) && <button type="button" className="link" onClick={() => void window.api.noticeDismiss()}>Clear all</button>}
              </div>
              {!items.length && <p className="bell-empty">Nothing needs you right now.</p>}
              <ul>
                {items.map((n) => (
                  <li key={n.id} className={`${n.read ? '' : 'new'} ${n.kind}`}>
                    <span className="bell-icon"><Icon name={LOOK[n.kind][0]} size={16} /></span>
                    <div>
                      <strong dir="auto">{n.title}</strong>
                      {/* Our own words, so left to right, also when a title in them is Hebrew. */}
                      <span className="muted small">{n.body} · {ago(n.at)}</span>
                      {n.text && <span className="bell-text" dir="auto" tabIndex={0} role="group" aria-label="Refused text">{n.text}</span>}
                    </div>
                    <button type="button" onClick={() => act(n)}>{n.text ? <span aria-live="polite">{copied === n.id ? 'Copied ✓' : 'Copy'}</span> : LOOK[n.kind][1]}</button>
                    <button type="button" className="ghost" aria-label={`Dismiss ${n.title}`} onClick={() => (n.text ? setDiscard(n) : void window.api.noticeDismiss(n.id))}>×</button>
                  </li>
                ))}
              </ul>
            </div>
          </div>,
          document.body
        )}
      {/* Outside the panel's own tree, so a click in it does not reach the panel's backdrop. */}
      {discard && (
        <ConfirmDialog title="Discard this text?" confirmLabel="Discard" danger onCancel={() => setDiscard(undefined)} onConfirm={() => (setDiscard(undefined), window.api.noticeDismiss(discard.id))}>
          <p>This is the only copy of it. It was not sent to the team. Copy it first if you want to keep it.</p>
        </ConfirmDialog>
      )}
    </>
  )
}
