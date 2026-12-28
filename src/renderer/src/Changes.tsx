import { useEffect, useState } from 'react'
import type { ReviewComment } from '../../shared/review-comments'
import { ConfirmDialog } from './Confirm'
import type { DiffResult, Session } from '../../shared/types'
import { Icon } from './Icon'

/** The patch cut into one piece per file. */
export function splitPatch(patch: string): string[] {
  return patch.split(/^(?=diff --git )/m).filter((p) => p.startsWith('diff --git '))
}

const chunkFor = (chunks: string[], path: string) => chunks.find((c) => {
  const head = c.slice(0, c.indexOf('\n'))
  return head.endsWith(` b/${path}`) || head.endsWith(` "b/${path}"`)
})

function lineClass(line: string): string {
  if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ')) return 'file'
  if (line.startsWith('@@')) return 'hunk'
  if (line.startsWith('+')) return 'add'
  if (line.startsWith('-')) return 'del'
  return ''
}

export interface DiffLine {
  text: string
  cls: string
  /** Set for lines that can take a comment. */
  at?: { line: number; side: 'new' | 'old' }
}

/** Each line of one file's patch, with its line number for those inside a hunk. */
export function patchLines(chunk: string): DiffLine[] {
  let oldLine = 0
  let newLine = 0
  let inHunk = false
  return chunk.replace(/\n$/, '').split('\n').map((text) => {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(text)
    if (hunk) {
      ;[oldLine, newLine, inHunk] = [Number(hunk[1]), Number(hunk[2]), true]
      return { text, cls: 'hunk' }
    }
    // Inside a hunk a line starting "---" or "+++" is content, not a file header.
    if (!inHunk) return { text, cls: lineClass(text) }
    if (text.startsWith('+')) return { text, cls: 'add', at: { line: newLine++, side: 'new' } }
    if (text.startsWith('-')) return { text, cls: 'del', at: { line: oldLine++, side: 'old' } }
    if (text.startsWith('\\')) return { text, cls: '' }
    oldLine++
    return { text, cls: '', at: { line: newLine++, side: 'new' } }
  })
}

// The line's text is part of the key: once the agent edits it, an unsent comment is not shown beside something else.
const keyOf = (c: Pick<ReviewComment, 'path' | 'line' | 'side' | 'code'>) => `${c.side}:${c.line}:${c.path}:${c.code}`

// Unsent comments stay while you look at the terminal or another session.
const drafts = new Map<string, ReviewComment[]>()

function CommentBox({ initial, label, onSave, onCancel }: { initial: string; label: string; onSave: (text: string) => void; onCancel: () => void }) {
  const [text, setText] = useState(initial)
  return (
    <div className="comment-box">
      <textarea
        autoFocus
        rows={3}
        aria-label={label}
        placeholder="What should change here?"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') (e.stopPropagation(), onCancel())
          else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && text.trim()) (e.preventDefault(), onSave(text.trim()))
        }}
      />
      <div className="row">
        <button className="primary" disabled={!text.trim()} onClick={() => onSave(text.trim())}>Comment</button>
        <button onClick={onCancel}>Cancel</button>
      </div>
    </div>
  )
}

/** Everything since the branch began, one collapsible diff per file; commit all of what is pending, or some of it. */
export function Changes({ session, onError }: { session: Session; onError: (m: string) => void }) {
  const [diff, setDiff] = useState<DiffResult | null>(null)
  const [message, setMessage] = useState('')
  const [note, setNote] = useState('')
  const [opening, setOpening] = useState(false)
  // Files left out of the next commit, and files whose diff is open. With few files they start open.
  const [skipped, setSkipped] = useState<Set<string>>(new Set())
  const [open, setOpen] = useState<Set<string> | null>(null)
  const [comments, setComments] = useState<ReviewComment[]>(() => drafts.get(session.id) ?? [])
  const [writing, setWriting] = useState('')
  const [discarding, setDiscarding] = useState('')
  const [undo, setUndo] = useState('')
  const save = (next: ReviewComment[]) => (drafts.set(session.id, next), setComments(next))
  useEffect(() => (setComments(drafts.get(session.id) ?? []), setWriting(''), setUndo('')), [session.id])
  const reviewable = session.agent !== 'shell'
  const stopped = session.status === 'exited'
  const plain = (e: Error) => onError(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
  const load = () => void window.api.diff(session.id).then(setDiff).catch((e: Error) => onError(e.message))
  useEffect(load, [session.id, session.status])

  const files = diff?.files ?? []
  const pending = files.filter((f) => f.uncommitted)
  const chosen = pending.filter((f) => !skipped.has(f.path))
  const chunks = diff ? splitPatch(diff.patch) : []
  const isOpen = (path: string) => (open ? open.has(path) : files.length <= 5)
  const toggle = (set: Set<string>, value: string) => {
    const next = new Set(set)
    if (!next.delete(value)) next.add(value)
    return next
  }

  const commit = () =>
    void window.api
      .commit(session.id, message, chosen.length === pending.length ? undefined : chosen.flatMap((f) => (f.from ? [f.from, f.path] : [f.path])))
      .then((c) => {
        setNote(`Committed ${c}`)
        setMessage('')
        setSkipped(new Set())
        load()
      })
      .catch((e: Error) => onError(e.message))

  const send = () =>
    void window.api
      .sendReview(session.id, comments)
      .then(() => (save([]), setNote('Comments saved for the agent.')))
      .catch(plain)

  const discard = (path: string) => {
    setDiscarding('')
    void window.api
      .discard(session.id, path)
      .then(() => (setUndo(path), setNote(''), load()))
      .catch(plain)
  }

  const pr = session.branchState?.pr
  const prLabel = !pr
    ? session.pr ? 'View pull request' : 'Open pull request'
    : pr.state === 'merged' || pr.state === 'closed' ? `View #${pr.number}` : session.branchState?.upstream?.ahead ? `Push to #${pr.number}` : `View #${pr.number}`

  return (
    <div className="changes">
      <div className="commit-bar">
        <input value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Commit message" />
        <button className="primary" disabled={!message.trim() || !chosen.length} onClick={commit}>
          <Icon name="commit" size={14} />
          {chosen.length === pending.length ? 'Commit all' : `Commit ${chosen.length} of ${pending.length}`}
        </button>
        <button onClick={load}>Refresh</button>
        <button
          title={session.pr ? 'Open its pull request' : 'Push the branch and open a pull request'}
          disabled={opening}
          onClick={() => {
            setOpening(true)
            void window.api
              .openPr(session.id)
              .then((r) => setNote(r.how === 'compare' ? 'Pushed. Finish the pull request in your browser.' : r.how === 'exists' ? 'Opened its pull request.' : 'Pull request created.'))
              .catch((e: Error) => onError(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')))
              .finally(() => setOpening(false))
          }}
        >
          <Icon name="upload" size={14} />
          {opening ? 'Pushing…' : prLabel}
        </button>
        {note && <span className="muted">{note}</span>}
      </div>
      {(comments.length > 0 || !!session.reviewQueued?.length || undo) && (
        <div className="review-bar" role="status">
          {undo && (
            <>
              <span>Discarded <code>{undo}</code></span>
              <button className="link" onClick={() => void window.api.undoDiscard(session.id).then(() => (setUndo(''), load())).catch(plain)}>Undo</button>
            </>
          )}
          {!!session.reviewQueued?.length && (
            <>
              <span>The agent is told about your {session.reviewQueued.length === 1 ? 'comment' : `${session.reviewQueued.length} comments`} when it finishes its turn.</span>
              <button className="link" onClick={() => void window.api.cancelReview(session.id)}>Cancel</button>
            </>
          )}
          <span className="spacer" />
          {comments.length > 0 && (
            <>
              <span>{comments.length === 1 ? '1 comment' : `${comments.length} comments`} not sent</span>
              <button className="link" onClick={() => save([])}>Clear</button>
              <button className="primary" disabled={stopped} title={stopped ? 'Resume the session first' : undefined} onClick={send}>Send to agent</button>
            </>
          )}
        </div>
      )}
      {!diff ? (
        <p className="muted pad">Loading…</p>
      ) : !files.length ? (
        <p className="muted pad">No changes since {session.baseBranch}.</p>
      ) : (
        <>
        {files.length > 1 && (
          <div className="file-tools">
            {pending.length > 1 && (
              <>
                <button className="link" disabled={!skipped.size || chosen.length === pending.length} onClick={() => setSkipped(new Set())}>Select all</button>
                <button className="link" disabled={!chosen.length} onClick={() => setSkipped(new Set(pending.map((f) => f.path)))}>Select none</button>
              </>
            )}
            <span className="spacer" />
            <button className="link" disabled={files.every((f) => isOpen(f.path))} onClick={() => setOpen(new Set(files.map((f) => f.path)))}>Expand all</button>
            <button className="link" disabled={!files.some((f) => isOpen(f.path))} onClick={() => setOpen(new Set())}>Collapse all</button>
          </div>
        )}
        <ul className="file-list">
          {files.map((f) => {
            const chunk = chunkFor(chunks, f.path)
            return (
              <li key={f.path}>
                <div className="file-row">
                  {f.uncommitted ? (
                    <input type="checkbox" checked={!skipped.has(f.path)} aria-label={`Commit ${f.path}`} onChange={() => setSkipped(toggle(skipped, f.path))} />
                  ) : (
                    <span className="committed" title="Already committed"><Icon name="commit" size={13} /></span>
                  )}
                  <button className="file-name" aria-expanded={isOpen(f.path)} onClick={() => setOpen(toggle(open ?? new Set(files.filter((x) => isOpen(x.path)).map((x) => x.path)), f.path))}>
                    <span className="chev">›</span>
                    <span className={`letter ${f.status}`}>{f.status}</span>
                    <span className="mono">{f.path}</span>
                  </button>
                  {f.uncommitted && (
                    <button className="link discard" aria-label={`Discard the changes to ${f.path}`} onClick={() => setDiscarding(f.path)}>Discard</button>
                  )}
                </div>
                {isOpen(f.path) && (
                  <div className="patch">
                    {chunk ? (
                      patchLines(chunk).map((l, i) => {
                        const at = reviewable ? l.at : undefined
                        const code = l.text.slice(1)
                        const key = at ? keyOf({ path: f.path, ...at, code }) : ''
                        const mine = at ? comments.find((c) => keyOf(c) === key) : undefined
                        return (
                          <div key={i}>
                            <div className={`line ${l.cls}`}>
                              {at ? (
                                <button className="add-comment" aria-label={`Comment on line ${at.line}${at.side === 'old' ? ', removed' : ''} of ${f.path}`} onClick={() => setWriting(key)}>+</button>
                              ) : (
                                <span className="add-comment" />
                              )}
                              <span>{l.text || ' '}</span>
                            </div>
                            {at && writing === key ? (
                              <CommentBox
                                initial={mine?.text ?? ''}
                                label={`Comment on line ${at.line} of ${f.path}`}
                                onCancel={() => setWriting('')}
                                onSave={(text) => (save([...comments.filter((c) => keyOf(c) !== key), { path: f.path, ...at, code, text }]), setWriting(''))}
                              />
                            ) : (
                              mine && (
                                <div className="comment">
                                  <span>{mine.text}</span>
                                  <button className="link" onClick={() => setWriting(key)}>Edit</button>
                                  <button className="link" onClick={() => save(comments.filter((c) => c !== mine))}>Remove</button>
                                </div>
                              )
                            )}
                          </div>
                        )
                      })
                    ) : (
                      <div>No text to show.</div>
                    )}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
        </>
      )}
      {discarding && (
        <ConfirmDialog title={`Discard the changes to ${discarding}?`} confirmLabel="Discard" danger onCancel={() => setDiscarding('')} onConfirm={() => discard(discarding)}>
          <p>
            The file goes back to the last commit.{session.status === 'running' ? ' The agent is still working and may change it again.' : ''} You can
            undo this until you discard another file or close AgentDeck.
          </p>
        </ConfirmDialog>
      )}
    </div>
  )
}
