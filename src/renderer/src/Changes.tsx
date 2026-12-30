import { memo, useEffect, useMemo, useRef, useState } from 'react'
import type { ReviewComment } from '../../shared/review-comments'
import { ConfirmDialog } from './Confirm'
import { useDiscard } from './Discard'
import { cleanError } from './errors'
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

// The line's text is part of the key: two comments on one line number, before and after an edit, are two.
const keyOf = (c: Pick<ReviewComment, 'path' | 'line' | 'side' | 'code'>) => `${c.side}:${c.line}:${c.path}:${c.code}`
/** Whether it is open for editing, and what it said before. */
const boxed = (writing: ReviewComment[], c: ReviewComment) => writing.some((w) => keyOf(w) === keyOf(c))
const savedText = (comments: ReviewComment[], w: ReviewComment) => comments.find((c) => keyOf(c) === keyOf(w))?.text

/** What you have not finished here, per session. It stays while you look at the terminal or another session. */
interface Draft {
  comments: ReviewComment[]
  /** Comments still being typed; their text is kept up to date in place. */
  writing: ReviewComment[]
  message: string
  /** The file whose discard can be undone. */
  undo: string
}
const drafts = new Map<string, Draft>()
const draftOf = (id: string): Draft => {
  if (!drafts.has(id)) drafts.set(id, { comments: [], writing: [], message: '', undo: '' })
  return drafts.get(id)!
}

/** Where a comment belongs now: its line, or the nearest line with the same text once lines above it moved. -1: gone. */
export function placeOf(lines: DiffLine[], w: Pick<ReviewComment, 'line' | 'side' | 'code'>): number {
  let best = -1
  lines.forEach((l, i) => {
    if (l.at?.side !== w.side || l.text.slice(1) !== w.code) return
    if (best < 0 || Math.abs(l.at.line - w.line) < Math.abs(lines[best].at!.line - w.line)) best = i
  })
  return best
}

function CommentBox({ comment, saved = '', label, onSave, onCancel: cancel }: { comment: ReviewComment; /** What it says when nothing here is kept. */ saved?: string; label: string; onSave: (text: string) => void; onCancel: () => void }) {
  const [text, setText] = useState(comment.text)
  const { close: onCancel, ask } = useDiscard(!!text.trim() && text.trim() !== saved, cancel)
  const box = useRef<HTMLTextAreaElement>(null)
  // A new diff can draw the box again while you type: go on where the text ends.
  useEffect(() => box.current?.setSelectionRange(text.length, text.length), [])
  return (
    <div className="comment-box">
      <textarea
        ref={box}
        autoFocus
        rows={3}
        dir="auto"
        aria-label={label}
        placeholder="What should change here?"
        value={text}
        // Kept as you type, so a new diff or another tab does not lose it.
        onChange={(e) => (setText(e.target.value), (comment.text = e.target.value))}
        onKeyDown={(e) => {
          if (e.key === 'Escape') (e.stopPropagation(), onCancel())
          else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && text.trim()) (e.preventDefault(), onSave(text.trim()))
        }}
      />
      <div className="row">
        <button className="primary" disabled={!text.trim()} onClick={() => onSave(text.trim())}>Comment</button>
        <button onClick={onCancel}>Cancel</button>
      </div>
      {ask}
    </div>
  )
}

/** Longer diffs start closed, and show this much of a file until you ask for the rest. */
const LONG = 1000
const CAP = 2000

interface PatchActs {
  write: (c: ReviewComment) => void
  cancel: (c: ReviewComment) => void
  keep: (from: ReviewComment, to: ReviewComment) => void
  remove: (c: ReviewComment) => void
}

function SavedComment({ comment, acts }: { comment: ReviewComment; acts: PatchActs }) {
  return (
    <div className="comment">
      <span dir="auto">{comment.text}</span>
      <button className="link" onClick={() => acts.write({ ...comment })}>Edit</button>
      <button className="link" onClick={() => acts.remove(comment)}>Remove</button>
    </div>
  )
}

/** One file's diff. Kept as it is while you type elsewhere: a large one takes long to draw. */
const FilePatch = memo(function FilePatch({ path, lines, reviewable, comments, writing, acts }: { path: string; lines: DiffLine[]; reviewable: boolean; comments: ReviewComment[]; writing: ReviewComment[]; acts: PatchActs }) {
  const [all, setAll] = useState(false)
  const boxes = new Map(writing.filter((w) => w.path === path).map((w) => [placeOf(lines, w), w]))
  // Several lines can say the same, so one line can hold more than one comment.
  const notes = new Map<number, ReviewComment[]>()
  for (const c of comments) {
    if (c.path !== path || boxed(writing, c)) continue
    const at = placeOf(lines, c)
    notes.set(at, [...(notes.get(at) ?? []), c])
  }
  const shown = all || Math.max(...boxes.keys(), ...notes.keys()) >= CAP ? lines : lines.slice(0, CAP)
  if (!lines.length) return <div>No text to show.</div>
  return (
    <>
      {shown.map((l, i) => {
        const at = reviewable ? l.at : undefined
        const here = at && { path, ...at, code: l.text.slice(1) }
        const mine = (here && notes.get(i)) || []
        const box = here && boxes.get(i)
        return (
          <div key={i}>
            <div className={`line ${l.cls}`}>
              {here ? (
                <button className="add-comment" aria-label={`Comment on line ${here.line}${here.side === 'old' ? ', removed' : ''} of ${path}`} onClick={() => !box && acts.write(mine[0] ? { ...mine[0] } : { ...here, text: '' })}>+</button>
              ) : (
                <span className="add-comment" />
              )}
              <span>{l.text || ' '}</span>
            </div>
            {box && (
              <CommentBox comment={box} saved={savedText(comments, box)} label={`Comment on line ${here.line} of ${path}`} onCancel={() => acts.cancel(box)} onSave={(text) => acts.keep(box, { ...here, text })} />
            )}
            {mine.map((c) => <SavedComment key={keyOf(c)} comment={c} acts={acts} />)}
          </div>
        )
      })}
      {shown.length < lines.length && <button className="link" onClick={() => setAll(true)}>Show the other {(lines.length - shown.length).toLocaleString()} lines</button>}
    </>
  )
})

/** Everything since the branch began, one collapsible diff per file; commit all of what is pending, or some of it. */
export function Changes({ session, onError }: { session: Session; onError: (m: string) => void }) {
  const [diff, setDiff] = useState<DiffResult | null>(null)
  const [note, setNote] = useState('')
  const [opening, setOpening] = useState(false)
  const [busy, setBusy] = useState<'' | 'commit' | 'send'>('')
  // Files left out of the next commit, and files whose diff is open. With few files they start open.
  const [skipped, setSkipped] = useState<Set<string>>(new Set())
  const [open, setOpen] = useState<Set<string> | null>(null)
  const [discarding, setDiscarding] = useState('')
  const [, redraw] = useState(0)
  const { id } = session
  const { comments, writing, message, undo } = draftOf(id)
  const update = (patch: Partial<Draft>) => (Object.assign(draftOf(id), patch), redraw((n) => n + 1))
  const acts = useMemo<PatchActs>(() => {
    const d = () => draftOf(id)
    const without = (c: ReviewComment) => d().writing.filter((w) => w !== c)
    return {
      // Boxes with text stay open when you start another.
      write: (c) => update({ writing: [...d().writing.filter((w) => w.text.trim() && keyOf(w) !== keyOf(c)), c] }),
      cancel: (c) => update({ writing: without(c) }),
      keep: (from, to) => update({ writing: without(from), comments: [...d().comments.filter((c) => keyOf(c) !== keyOf(from) && keyOf(c) !== keyOf(to)), to] }),
      remove: (c) => update({ comments: d().comments.filter((x) => x !== c) })
    }
  }, [id])
  const reviewable = session.agent !== 'shell'
  const stopped = session.status === 'exited'
  const plain = (e: unknown) => onError(cleanError(e))
  const turn = useRef(0)
  const load = () => {
    const mine = ++turn.current
    void window.api.diff(id).then((d) => mine === turn.current && setDiff(d), (e) => mine === turn.current && plain(e))
  }
  useEffect(() => (load(), () => void turn.current++), [id, session.status])

  const files = diff?.files ?? []
  const pending = files.filter((f) => f.uncommitted)
  const chosen = pending.filter((f) => !skipped.has(f.path))
  const patches = useMemo(() => {
    const chunks = diff ? splitPatch(diff.patch) : []
    return new Map((diff?.files ?? []).map((f) => {
      const chunk = chunkFor(chunks, f.path)
      return [f.path, chunk ? patchLines(chunk) : []] as const
    }))
  }, [diff])
  const isOpen = (path: string) => (open ? open.has(path) : files.length <= 5 && patches.get(path)!.length <= LONG)
  // The agent changed or removed the line a comment is about.
  const gone = (c: ReviewComment) => !!diff && placeOf(patches.get(c.path) ?? [], c) < 0
  const lost = writing.filter((w) => (w.text.trim() || boxed(comments, w)) && gone(w))
  const orphans = comments.filter((c) => gone(c) && !boxed(writing, c))
  const toggle = (set: Set<string>, value: string) => {
    const next = new Set(set)
    if (!next.delete(value)) next.add(value)
    return next
  }

  const once = async (what: 'commit' | 'send', work: () => Promise<void>) => {
    if (busy) return
    setBusy(what)
    try {
      await work()
    } catch (e) {
      plain(e)
    } finally {
      setBusy('')
    }
  }
  const commit = () =>
    once('commit', async () => {
      const c = await window.api.commit(id, message, chosen.length === pending.length ? undefined : chosen.flatMap((f) => (f.from ? [f.from, f.path] : [f.path])))
      setNote(`Committed ${c}`)
      if (draftOf(id).message === message) update({ message: '' })
      setSkipped(new Set())
      load()
    })

  const send = () =>
    once('send', async () => {
      // With the line each is on now.
      await window.api.sendReview(id, comments.map((c) => ({ ...c, line: patches.get(c.path)?.[placeOf(patches.get(c.path)!, c)]?.at!.line ?? c.line })))
      // Only what was sent: you may have added one meanwhile.
      update({ comments: draftOf(id).comments.filter((c) => !comments.includes(c)) })
      setNote('Comments saved for the agent.')
    })

  const discard = async (path: string) => {
    await window.api.discard(id, path)
    setDiscarding('')
    update({ undo: path })
    setNote('')
    load()
  }

  const pr = session.branchState?.pr
  const prLabel = !pr
    ? session.pr ? 'View pull request' : 'Open pull request'
    : pr.state === 'merged' || pr.state === 'closed' ? `View #${pr.number}` : session.branchState?.upstream?.ahead ? `Push to #${pr.number}` : `View #${pr.number}`

  return (
    <div className="changes">
      <div className="commit-bar">
        <input dir="auto" value={message} onChange={(e) => update({ message: e.target.value })} placeholder="Commit message" />
        <button className="primary" disabled={!message.trim() || !chosen.length || !!busy} onClick={() => void commit()}>
          <Icon name="commit" size={14} />
          {busy === 'commit' ? 'Committing…' : chosen.length === pending.length ? 'Commit all' : `Commit ${chosen.length} of ${pending.length}`}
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
              .catch(plain)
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
              <button className="link" onClick={() => void window.api.undoDiscard(session.id).then(() => (update({ undo: '' }), load())).catch(plain)}>Undo</button>
            </>
          )}
          {!!session.reviewQueued?.length && (
            <>
              <span>The agent is told about your {session.reviewQueued.length === 1 ? 'comment' : `${session.reviewQueued.length} comments`} when it finishes its turn.</span>
              <button className="link" onClick={() => void window.api.cancelReview(session.id).catch(plain)}>Cancel</button>
            </>
          )}
          <span className="spacer" />
          {comments.length > 0 && (
            <>
              <span>{comments.length === 1 ? '1 comment' : `${comments.length} comments`} not sent</span>
              <button className="link" onClick={() => update({ comments: [] })}>Clear</button>
              <button className="primary" disabled={stopped || !!busy} title={stopped ? 'Resume the session first' : undefined} onClick={() => void send()}>{busy === 'send' ? 'Sending…' : 'Send to agent'}</button>
            </>
          )}
        </div>
      )}
      {lost.map((w) => (
        <div key={keyOf(w)} className="pad">
          <p className="muted small">The line you were commenting on in <code>{w.path}</code> has changed. It was: <code>{w.code.trim() || 'an empty line'}</code></p>
          <CommentBox comment={w} saved={savedText(comments, w)} label={`Comment on a changed line of ${w.path}`} onCancel={() => acts.cancel(w)} onSave={(text) => acts.keep(w, { ...w, text })} />
        </div>
      ))}
      {orphans.map((c) => (
        <div key={keyOf(c)} className="pad">
          <p className="muted small">The line you commented on in <code>{c.path}</code> has changed. It was: <code>{c.code.trim() || 'an empty line'}</code></p>
          <SavedComment comment={c} acts={acts} />
        </div>
      ))}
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
                    <FilePatch path={f.path} lines={patches.get(f.path)!} reviewable={reviewable} comments={comments} writing={writing} acts={acts} />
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
