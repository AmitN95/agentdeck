import { useDialog } from './dialog'
import { useDiscard } from './Discard'
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { keepOrder, useLive } from './useLive'
import { Icon } from './Icon'
import { Ticks } from './Ticks'
import { cleanError } from './errors'
import { backdrop } from './backdrop'
import { agentLabel, detailsOf, similarLessons } from '../../shared/review'
import type { Learning, LessonDetails as Details, ReviewItem, ReviewView } from '../../shared/types'

type Tab = 'suggested' | 'approved' | 'history'

const VERB: Record<string, string> = {
  suggested: 'suggested a lesson',
  saved: 'saved a lesson',
  approved: 'approved a lesson',
  edited: 'edited and approved a lesson',
  rejected: 'rejected a lesson',
  removed: 'removed a lesson',
  decision: 'recorded a decision'
}
const project = (repo: string) => repo.split('/').slice(-2).join('/')
const day = (iso: string) => iso.slice(0, 10)

/**
 * A fixed-size list that scrolls. When more is hidden below, it says so ("Scroll for more", which also scrolls) and fades
 * the last row, so nobody has to guess that there is more.
 */
function ScrollList({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [more, setMore] = useState(false)
  const check = () => {
    const el = ref.current
    if (el) setMore(el.scrollHeight - el.scrollTop - el.clientHeight > 8)
  }
  useEffect(check) // after every render: the content may have grown or shrunk
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(check)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return (
    <div className={`review-scroll${more ? ' has-more' : ''}`}>
      <div className="review-list" role="tabpanel" ref={ref} onScroll={check}>
        {children}
      </div>
      {more && (
        <button className="scroll-more" onClick={() => ref.current?.scrollBy({ top: ref.current.clientHeight * 0.8, behavior: 'smooth' })}>
          Scroll for more ↓
        </button>
      )}
    </div>
  )
}

/** The details as text boxes hold them: lists are typed with commas between. */
type Form = Record<'title' | 'source' | 'commit' | 'checkedOn' | 'repos' | 'topics', string>
/**
 * `read` is the lesson's text as shown beside the edit; `changed` when that is not the text it was opened with. `had`: the
 * details last put in the boxes, and `readDetails` the same as the lesson has them. `theirs`: what somebody else wrote in a
 * box you changed too.
 */
type Editing = { id: string; text: string; details: Form; had: Form; read: string; readDetails: Details; changed?: boolean; theirs?: Partial<Form> }

const formOf = (l: Learning): Form => ({ title: l.title ?? '', source: l.source ?? '', commit: l.commit ?? '', checkedOn: l.checkedOn ?? '', repos: (l.repos ?? []).join(', '), topics: (l.topics ?? []).join(', ') })
const editingOf = (l: Learning): Editing => ({ id: l.id, text: l.text, read: l.text, readDetails: detailsOf(l), details: formOf(l), had: formOf(l) })
/** The details to save: a box you left alone follows the lesson, so what somebody else wrote there stays. */
const merged = (l: Learning, { details, had }: Editing): Form => {
  const now = formOf(l)
  for (const [name] of FIELDS) if (details[name] !== had[name]) now[name] = details[name]
  return now
}

/** Your edit beside the lesson as it is now. A box you both changed keeps your words, and shows theirs. */
const caughtUp = (l: Learning, was: Editing): Editing => {
  const now = formOf(l)
  const theirs: Partial<Form> = {}
  for (const [name] of FIELDS) if (was.details[name] !== was.had[name] && (now[name] !== was.had[name] || was.theirs?.[name] !== undefined)) theirs[name] = now[name]
  return { ...was, details: merged(l, was), had: now, read: l.text, readDetails: detailsOf(l), changed: was.changed || l.text !== was.read, theirs }
}

/** In Tools the page goes away with its tab: an edit you have not finished waits here. */
let unfinished: Editing | null = null

/** What to save, or nothing when the boxes were left as they were. */
const detailsFrom = (l: Learning, edit: Editing): Details | undefined => {
  const form = merged(l, edit)
  if (JSON.stringify(form) === JSON.stringify(formOf(l))) return undefined
  const { repos, topics, ...rest } = form
  return { ...rest, repos: repos.split(','), topics: topics.split(',') }
}

const FIELDS: [keyof Form, string, string][] = [
  ['title', 'Title', ''],
  ['source', 'Where it was learned', 'https://…'],
  ['commit', 'Commit', ''],
  ['checkedOn', 'Checked on', 'YYYY-MM-DD'],
  ['repos', 'Also applies to', 'github.com/owner/name, …'],
  ['topics', 'Only for work on', 'words from a ticket or branch, …']
]

function LessonForm({ value, onChange }: { value: Editing; onChange: (v: Editing) => void }) {
  return (
    <>
      {value.changed && <p className="review-text warn" dir="auto">Changed since you opened it. It now says: <Ticks text={value.read} /></p>}
      <textarea dir="auto" aria-label="Lesson text" rows={4} value={value.text} onChange={(e) => onChange({ ...value, text: e.target.value })} />
      {FIELDS.map(([name, label, hint]) => {
        const theirs = value.theirs?.[name]
        return (
          <Fragment key={name}>
            <label>
              {label}
              <input value={value.details[name]} placeholder={hint} onChange={(e) => onChange({ ...value, details: { ...value.details, [name]: e.target.value } })} />
            </label>
            {theirs !== undefined && theirs !== value.details[name] && (
              <p className="review-text warn" dir="auto">
                Somebody else changed “{label}” too. {theirs ? <>It now says: {theirs}</> : 'It is now empty.'} Saving replaces it with yours.
              </p>
            )}
          </Fragment>
        )
      })}
    </>
  )
}

/** Where a lesson came from and where else it applies, when it says. */
function LessonDetails({ lesson: l }: { lesson: Learning }) {
  const about = [l.title, l.checkedOn && `checked ${l.checkedOn}`, l.repos?.length && `also ${l.repos.join(', ')}`, l.topics?.length && `only for ${l.topics.join(', ')}`].filter(Boolean)
  if (!about.length && !l.source) return null
  return (
    <p className="review-text muted">
      {about.join(' · ')}
      {l.source && (
        <>
          {about.length ? ' · ' : ''}
          <a href={l.source} target="_blank" rel="noreferrer">
            Where it was learned
          </a>
        </>
      )}
    </p>
  )
}

/**
 * Review: lessons AI agents suggested wait here until a person approves them (nothing a session reads changes before
 * that); approved lessons can be removed again; the history shows every decision on every project, and never changes.
 */
/** Words that should never have been stored: asked twice, as nothing brings them back. */
function Erase({ sure, onSure, onErase, disabled }: { sure: boolean; onSure: (sure: boolean) => void; onErase: () => void; disabled: boolean }) {
  return (
    <>
      {sure && <span className="muted">Erase these words for good? Who and when stays in the history.</span>}
      {sure && <button onClick={() => onSure(false)}>Keep</button>}
      <button className={sure ? 'danger' : ''} disabled={disabled} onClick={() => (sure ? onErase() : onSure(true))}>
        {sure ? 'Erase' : 'Erase text…'}
      </button>
    </>
  )
}

export function ReviewDialog({ onClose, onChanged, inline }: { onClose: () => void; onChanged?: () => void; inline?: boolean }) {
  const [view, setView] = useState<ReviewView | null>(null)
  const [tab, setTab] = useState<Tab>('suggested')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [erasing, setErasing] = useState('')
  const [editing, setEditing] = useState<Editing | null>(inline ? unfinished : null)
  useEffect(() => {
    if (inline) unfinished = editing
  }, [editing])
  const [removing, setRemoving] = useState('')
  const [handedOver, setHandedOver] = useState(false)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [only, setOnly] = useState('')

  const [loadError, setLoadError] = useState('')
  // Teams that cannot be reached now: nobody is told they are not the admin when it is only unknown.
  const [away, setAway] = useState<string[]>([])
  const waiting = useRef<number | null>(null)
  /** Shows a newer view without moving what is already on screen, and keeps the badge in step with it. */
  const show = (next: ReviewView) => {
    setView((was) => (was ? { ...next, suggested: keepOrder(was.suggested, next.suggested) } : next))
    if (waiting.current !== null && waiting.current !== next.suggested.length) onChanged?.()
    waiting.current = next.suggested.length
    setLoadError('')
  }
  // Agents suggest lessons while this is open. A failed reload keeps what is shown.
  const drop = useLive(
    (fresh) =>
      window.api.reviewList().then(
        (v) => {
          if (!fresh()) return
          show(v)
          if (v.suggested.some((l) => !l.canReview && !l.queued)) void window.api.teams().then((t) => fresh() && setAway((t?.teams ?? []).filter((x) => !x.ok).map((x) => x.id)), () => {})
        },
        (e) => fresh() && setLoadError(cleanError(e))
      ),
    5_000
  )

  const erase = async (teamId: string, repo: string, kind: 'lesson' | 'history', id: string) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const next = await window.api.reviewErase(teamId, repo, kind, id)
      // A reload already on its way still has the erased words: it is not shown.
      drop()
      show(next)
    } catch (e) {
      setError(cleanError(e))
    }
    setBusy(false)
  }

  const run = async (items: ReviewItem[], action: 'approve' | 'reject', edit?: Editing) => {
    if (busy || !items.length) return
    setBusy(true)
    setError('')
    setHandedOver(false)
    try {
      let next: ReviewView | undefined
      let waits = false
      const handled = new Set(items.map((l) => l.id))
      // Details go only with an edit, which is of one lesson.
      for (const l of items) {
        next = await (action === 'reject'
          ? window.api.reviewDecide(l.teamId, l.repo, l.id, action)
          : window.api.reviewDecide(l.teamId, l.repo, l.id, action, edit?.text, edit && detailsFrom(l, edit), edit?.read ?? l.text, edit?.readDetails ?? detailsOf(l)))
        waits ||= !!next?.waiting
      }
      setHandedOver(waits)
      drop()
      if (next) show(next)
      // An edit or ticks on other lessons stay.
      setEditing((e) => (e && handled.has(e.id) ? null : e))
      setRemoving('')
      setPicked((p) => new Set([...p].filter((id) => !handled.has(id))))
      onChanged?.()
    } catch (e) {
      setError(cleanError(e))
      drop()
      // Somebody else may have changed or decided it: show what is there now. An edit stays, with the new text beside it.
      const now = await window.api.reviewList().catch(() => null)
      if (now) {
        show(now)
        setEditing((was) => {
          const l = was && [...now.suggested, ...now.approved].find((x) => x.id === was.id)
          return l ? caughtUp(l, was) : was
        })
      }
    } finally {
      setBusy(false)
    }
  }

  const fromAgent = useMemo(() => new Set(view?.history.filter((h) => h.kind === 'suggested').map((h) => h.subject)), [view])
  const projects = useMemo(() => [...new Set(view?.history.map((h) => h.repo))].sort(), [view])
  const history = (view?.history ?? []).filter((h) => !only || h.repo === only)
  const open = (view?.suggested ?? []).filter((l) => l.canReview)
  // Someone else may have decided one you ticked.
  const chosen = open.filter((l) => picked.has(l.id))

  const similar = useMemo(() => similarLessons(view?.suggested ?? [], [...(view?.suggested ?? []), ...(view?.approved ?? [])]), [view])

  const { close, ask } = useDiscard(!!editing, onClose)
  const dialog = useDialog(close)
  const body = (
      <div className={`modal review ${inline ? 'inline' : ''}`} role={inline ? 'region' : 'dialog'} aria-modal={inline ? undefined : true} aria-labelledby="review-title" onClick={(e) => e.stopPropagation()} ref={inline ? undefined : dialog}>
        <h2 id="review-title"><Icon name="bulb" size={16} />Review lessons</h2>
        <p className="muted">Lessons an AI agent writes wait here until a person approves them. No session reads one before that.</p>

        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'suggested'} className={tab === 'suggested' ? 'on' : ''} onClick={() => setTab('suggested')}>
            <Icon name="bulb" size={14} />
            Suggested{view ? ` (${view.suggested.length})` : ''}
          </button>
          <button role="tab" aria-selected={tab === 'approved'} className={tab === 'approved' ? 'on' : ''} onClick={() => setTab('approved')}>
            <Icon name="check" size={14} />
            Approved
          </button>
          <button role="tab" aria-selected={tab === 'history'} className={tab === 'history' ? 'on' : ''} onClick={() => setTab('history')}>
            <Icon name="clock" size={14} />
            History
          </button>
        </div>

        {(error || (!view && loadError)) && <div className="error" role="alert">{error || loadError}</div>}
        {handedOver && <p className="muted" role="status">Your change is saved. This team asks for a second person, so somebody else has to approve it before sessions read it.</p>}
        {!view && !error && !loadError && <p className="muted">Loading…</p>}

        {view && tab === 'suggested' && (
          <ScrollList>
            {view.suggested.length === 0 && <p className="muted">Nothing is waiting. Lessons agents suggest will show up here.</p>}
            {open.length > 1 && (
              <div className="row">
                <button onClick={() => setPicked(chosen.length === open.length ? new Set() : new Set(open.map((l) => l.id)))}>
                  {chosen.length === open.length ? 'Select none' : 'Select all'}
                </button>
                <button className="primary" disabled={!chosen.length || busy} onClick={() => void run(chosen, 'approve')}>
                  Approve selected ({chosen.length})
                </button>
              </div>
            )}
            {view.suggested.map((l) => (
              <article key={l.id} className="review-item">
                <label className="row review-by">
                  {l.canReview && open.length > 1 && (
                    <input
                      type="checkbox"
                      aria-label={`Select: ${l.text.slice(0, 40)}`}
                      checked={picked.has(l.id)}
                      onChange={() => setPicked((p) => (p.has(l.id) ? new Set([...p].filter((x) => x !== l.id)) : new Set(p).add(l.id)))}
                    />
                  )}
                  <span className="muted">
                    {agentLabel(l.agent)} for {l.author}
                    {l.session ? ` · ${l.session}` : ''} · {project(l.repo)} · {l.teamName} · {day(l.createdAt)}
                  </span>
                </label>
                {editing?.id === l.id ? (
                  <LessonForm value={editing} onChange={setEditing} />
                ) : (
                  <>
                    <p className="review-text" dir="auto"><Ticks text={l.text} /></p>
                    <LessonDetails lesson={l} />
                  </>
                )}
                {similar.has(l.id) && (
                  <p className="review-text muted">
                    Looks like a lesson {similar.get(l.id)!.status ? 'also waiting' : 'already approved'}: {similar.get(l.id)!.text}
                  </p>
                )}
                {l.canReview ? (
                  <div className="row end">
                    {editing?.id === l.id ? (
                      <>
                        <button onClick={() => setEditing(null)}>Cancel</button>
                        <button className="primary" disabled={busy || !editing.text.trim()} onClick={() => void run([l], 'approve', editing)}>
                          Approve with my edit
                        </button>
                      </>
                    ) : removing === l.id ? (
                      <>
                        <span className="muted">Reject it? No session will read it.</span>
                        {/* The key makes it a new button, which takes the focus of the one pressed. */}
                        <button key="keep" autoFocus onClick={() => setRemoving('')}>Keep</button>
                        <button className="danger" disabled={busy} onClick={() => void run([l], 'reject')}>
                          Reject lesson
                        </button>
                      </>
                    ) : (
                      <>
                        <button disabled={busy} onClick={() => setRemoving(l.id)}>
                          Reject…
                        </button>
                        <button disabled={busy} onClick={() => setEditing(editingOf(l))}>
                          Edit
                        </button>
                        <button className="primary" disabled={busy} onClick={() => void run([l], 'approve')}>
                          Approve
                        </button>
                      </>
                    )}
                  </div>
                ) : (
                  <p className="muted">{l.queued ? `Waiting to upload to ${l.teamName}: it can be approved once it arrives.` : away.includes(l.teamId) ? `Cannot reach the server of ${l.teamName}. Lessons can be approved once it is back.` : `Only the admin of ${l.teamName} approves or rejects lessons.`}</p>
                )}
              </article>
            ))}
          </ScrollList>
        )}

        {view && tab === 'approved' && (
          <ScrollList>
            {view.approved.length === 0 && <p className="muted">No approved lessons on your projects yet.</p>}
            {view.approved.map((l) => (
              <article key={l.id} className="review-item">
                <span className="muted">
                  {fromAgent.has(l.id) ? `${agentLabel(l.agent)} suggestion, approved` : l.author} · {project(l.repo)} · {l.teamName} · {day(l.createdAt)}
                </span>
                {editing?.id === l.id ? (
                  <>
                    <LessonForm value={editing} onChange={setEditing} />
                    <div className="row end">
                      <button onClick={() => setEditing(null)}>Cancel</button>
                      <button className="primary" disabled={busy || !editing.text.trim()} onClick={() => void run([l], 'approve', editing)}>
                        Save
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="review-text" dir="auto"><Ticks text={l.text} /></p>
                    <LessonDetails lesson={l} />
                  </>
                )}
                {!!l.wrong && (
                  <div className="row end">
                    <span className="warn">{l.wrong === 1 ? 'A session' : `${l.wrong} sessions`} said this is wrong.</span>
                    {l.canReview && (
                      <button disabled={busy} onClick={() => void run([l], 'approve')}>
                        It is right
                      </button>
                    )}
                  </div>
                )}
                {(l.canReview || l.canErase) && editing?.id !== l.id && (
                  <div className="row end">
                    {/* One row; asking "are you sure" puts the other actions away. */}
                    {l.canReview && removing !== l.id && erasing !== l.id && (
                      <>
                        <button disabled={busy} onClick={() => setEditing(editingOf(l))}>
                          Edit
                        </button>
                        <button onClick={() => setRemoving(l.id)}>Remove…</button>
                      </>
                    )}
                    {l.canReview && removing === l.id && (
                      <>
                        <span className="muted">Remove it from every future session?</span>
                        <button autoFocus onClick={() => setRemoving('')}>Keep</button>
                        <button className="danger" disabled={busy} onClick={() => void run([l], 'reject')}>
                          Remove lesson
                        </button>
                      </>
                    )}
                    {l.canErase && removing !== l.id && (
                      <Erase sure={erasing === l.id} onSure={(sure) => setErasing(sure ? l.id : '')} disabled={busy} onErase={() => void erase(l.teamId, l.repo, 'lesson', l.id)} />
                    )}
                  </div>
                )}
              </article>
            ))}
          </ScrollList>
        )}

        {view && tab === 'history' && (
          <ScrollList>
            <p className="muted">Every decision on your projects, newest first. It is only ever added to. An admin can erase the words of an entry that should never have been stored.</p>
            {view.tally.length > 0 && (
              <table className="tally" aria-label="What each agent suggested">
                <thead>
                  <tr>
                    <th>Agent</th>
                    <th>Suggested</th>
                    <th>Approved</th>
                    <th>Edited</th>
                    <th>Rejected</th>
                    <th>Waiting</th>
                  </tr>
                </thead>
                <tbody>
                  {view.tally.map((t) => (
                    <tr key={t.agent}>
                      <td>{t.agent}</td>
                      <td>{t.suggested}</td>
                      <td>{t.approved}</td>
                      <td>{t.edited}</td>
                      <td>{t.rejected}</td>
                      <td>{t.pending}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {projects.length > 1 && (
              <select aria-label="Project" value={only} onChange={(e) => setOnly(e.target.value)}>
                <option value="">All projects</option>
                {projects.map((p) => (
                  <option key={p} value={p}>
                    {project(p)}
                  </option>
                ))}
              </select>
            )}
            {history.length === 0 && <p className="muted">No decisions recorded yet.</p>}
            {history.map((h) => (
              <article key={h.id} className="review-item">
                <span>
                  <strong>{h.actor}</strong> {h.by === 'agent' && h.kind !== 'decision' ? `(${agentLabel(h.agent)}) ` : ''}
                  {VERB[h.kind]} <span className="muted">· {project(h.repo)} · {h.teamName} · {day(h.at)}</span>
                </span>
                {h.kind === 'edited' && h.before !== undefined && (
                  <>
                    <p className="review-text">
                      <span className="muted">Before: </span>
                      {h.before}
                    </p>
                    <p className="review-text">
                      <span className="muted">After: </span>
                      {h.text}
                    </p>
                  </>
                )}
                {h.kind !== 'edited' && <p className="review-text" dir="auto"><Ticks text={h.text} /></p>}
                {h.canErase && !h.text.startsWith('Erased by ') && (
                  <div className="row end">
                    <Erase sure={erasing === h.id} onSure={(sure) => setErasing(sure ? h.id : '')} disabled={busy} onErase={() => void erase(h.teamId, h.repo, 'history', h.id)} />
                  </div>
                )}
              </article>
            ))}
          </ScrollList>
        )}

        {!inline && (
          <div className="row end">
            <button onClick={close}>Close</button>
          </div>
        )}
      </div>
  )
  return inline ? body : (
    <div className="modal-bg" {...backdrop(close, !!editing)}>
      {body}
      {ask}
    </div>
  )
}

/** The Overview tab's count of suggested lessons waiting for a person. Reloads on a timer and whenever a decision is made. */
export function useReviewCount(): number {
  const [count, setCount] = useState(0)
  useEffect(() => {
    const load = () => void Promise.resolve(window.api.reviewCount()).then(setCount, () => undefined)
    load()
    const t = setInterval(load, 20_000)
    window.addEventListener(REVIEW_CHANGED, load)
    return () => (clearInterval(t), window.removeEventListener(REVIEW_CHANGED, load))
  }, [])
  return count
}

/** Tells the badge to reload now (after approving or rejecting). */
export const REVIEW_CHANGED = 'agentdeck:review-changed'

export function ReviewBadge({ count }: { count: number }) {
  if (count <= 0) return null
  return (
    <span className="tab-badge" role="status" aria-label={`${count} suggested lesson${count === 1 ? '' : 's'} waiting for review`} title="Suggested lessons waiting for review">
      {count > 999 ? '999+' : count}
    </span>
  )
}
