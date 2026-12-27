import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { SharedQueueView, TeamQueues } from '../../shared/sharedqueue'
import type { Project, QueueState, Session, Settings, SwarmView } from '../../shared/types'
import { AddTasks, type Prefill } from './AddTasks'
import { Icon } from './Icon'
import { SharedQueues, waitingForYou } from './SharedQueues'
import { shortTitle, Swarm } from './Swarm'

const DOT: Record<string, string> = { running: 'working', done: 'done', failed: 'needs-you', proposed: 'needs-you' }

/** Your tasks, each run in its own session, and the queues shared with your team. Agents' proposals wait here for your approval. */
export function Queue({ sessions, onOpen, compact, prefill, onPrefilled, openPlan, onPlanOpened }: {
  sessions: Session[]
  onOpen: (id: string) => void
  compact?: boolean
  /** A work plan started elsewhere (New session): opens the dialog with it. */
  prefill?: Prefill | null
  onPrefilled?: () => void
  /** A work plan to show (a clicked invitation). */
  openPlan?: string
  onPlanOpened?: () => void
}) {
  // In the sidebar it is one bar; the queue opens in a panel above it.
  const [shown, setShown] = useState(!compact)
  const bar = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [queue, setQueue] = useState<QueueState>({ tasks: [], paused: false, spentTokens: 0 })
  const [settings, setSettings] = useState<Settings | null>(null)
  const [projects, setProjects] = useState<Project[]>([])
  const [teams, setTeams] = useState<TeamQueues[]>([])
  const [adding, setAdding] = useState<{ editing?: { team: TeamQueues; queue: SharedQueueView }; prefill?: Prefill } | null>(null)
  const [swarms, setSwarms] = useState<SwarmView[]>([])
  const [viewing, setViewing] = useState('')
  // Which folds and long prompts you have opened.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  const toggle = (key: string) => setExpanded((was) => new Set(was.has(key) ? [...was].filter((k) => k !== key) : [...was, key]))
  const load = () => void window.api.queue().then(setQueue)
  const loadSwarms = () => void window.api.swarms?.().then((v) => setSwarms(v ?? []))
  const loadSettings = () => void window.api.settings().then((r) => setSettings(r.settings))
  const loadProjects = () => void window.api.projects().then((p) => setProjects(p ?? []))
  const loadShared = () => void window.api.sharedQueues().then((t) => setTeams(t ?? []))
  useEffect(() => {
    load()
    loadSwarms()
    loadSettings()
    loadShared()
    const t = setInterval(() => (load(), loadSwarms()), 4000)
    const s = setInterval(loadShared, 20_000)
    return () => (clearInterval(t), clearInterval(s))
  }, [])
  useEffect(() => {
    if (adding || shown) loadProjects()
  }, [!!adding, shown, sessions.length])
  useEffect(() => {
    if (!prefill) return
    loadSettings()
    loadShared()
    setAdding({ prefill })
    onPrefilled?.()
  }, [prefill])
  useEffect(() => {
    if (!openPlan) return
    setShown(true) // the plan's row lives in the panel
    loadShared()
  }, [openPlan])
  useEffect(() => {
    if (!compact || !shown) return
    // A dialog opened from the panel owns its own clicks and Escape.
    const away = (e: Event) => {
      const at = e.target as Element
      if (!panel.current?.contains(at) && !bar.current?.contains(at) && !at.closest?.('.modal-bg')) setShown(false)
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('.modal-bg')) setShown(false)
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc)
    return () => (document.removeEventListener('pointerdown', away), document.removeEventListener('keydown', esc))
  }, [compact, shown])
  const then = (p: Promise<unknown>) => void p.then(load)
  const open = (next: NonNullable<typeof adding>) => (loadSettings(), loadShared(), setAdding(next))
  const invited = waitingForYou(teams)
  const hasShared = teams.some((t) => t.queues.length)

  const running = queue.tasks.filter((t) => t.status === 'running').length
  const next = queue.tasks.filter((t) => t.status === 'queued').length
  const proposals = queue.tasks.filter((t) => t.status === 'proposed').length
  const overBudget = !!settings?.queueTokenBudget && queue.spentTokens >= settings.queueTokenBudget
  const finished = queue.tasks.filter((t) => t.status === 'done')
  const stopped = swarms.filter((w) => w.use?.paused || w.stuck).length
  const viewed = swarms.find((w) => w.leadId === viewing)
  // A split job reads as one thing: the agent that split it, with its workers under it.
  const leads = [...new Set(queue.tasks.flatMap((t) => (t.parent ? [t.parent] : [])))].filter((id) => sessions.some((s) => s.id === id))
  const groups = leads.map((leadId) => {
    const tasks = queue.tasks.filter((t) => t.parent === leadId)
    const view = swarms.find((w) => w.leadId === leadId)
    return { leadId, tasks, view, title: sessions.find((s) => s.id === leadId)!.title }
  })
  // The lead's own queue entry is the group's heading, unless it has something to say.
  const loose = queue.tasks.filter((t) => !(t.parent && leads.includes(t.parent)) && !(t.sessionId && leads.includes(t.sessionId) && !t.error))
  const go = (id: string) => (compact && setShown(false), onOpen(id))
  const project = (repo = '') => repo.split('/').filter(Boolean).pop() ?? ''
  const manyProjects = new Set(queue.tasks.map((t) => t.repo)).size > 1
  const waiting = (t: QueueState['tasks'][number]) => t.status === 'proposed' || t.status === 'failed'
  const row = (t: QueueState['tasks'][number], where = '') => (
    <li key={t.id}>
      <div className="queue-row">
        <span className={`dot ${DOT[t.status] ?? ''}`} title={t.status} />
        {t.sessionId && sessions.some((s) => s.id === t.sessionId) ? (
          <button className="queue-title" title={t.title} onClick={() => go(t.sessionId!)}>{t.title}</button>
        ) : (
          <span className="queue-title" title={t.title}>{t.title}</span>
        )}
        {where && <span className="queue-meta queue-where" title={where}>{where}</span>}
        {waiting(t) && <button className="queue-act" onClick={() => then(window.api.queueApprove(t.id))}>{t.status === 'failed' ? 'Retry' : 'Approve'}</button>}
        <button className="queue-remove" aria-label={`Remove ${t.title}`} title={t.status === 'proposed' ? 'Reject: take it off the queue' : 'Take it off the queue'} onClick={() => then(window.api.queueRemove(t.id))}>
          <Icon name="close" size={11} />
        </button>
      </div>
      {t.status === 'proposed' && <pre className={expanded.has(t.id) ? '' : 'clamp'} title="Click to read all of it" onClick={() => toggle(t.id)}>{t.prompt}</pre>}
      {t.error && <p className="warn">{t.error}</p>}
    </li>
  )
  // What waits for you comes first, wherever it belongs.
  const forYou = queue.tasks.filter(waiting)
  const proposed = forYou.filter((t) => t.status === 'proposed')
  const label = (t: QueueState['tasks'][number]) => {
    const g = groups.find((x) => x.leadId === t.parent)
    return [manyProjects ? project(t.repo) : '', g ? shortTitle(g.title) : ''].filter(Boolean).join(' · ')
  }
  const running_ = loose.filter((t) => t.status === 'running')
  const queued = loose.filter((t) => t.status === 'queued')
  const listed = expanded.has('next') ? queued : queued.slice(0, 5)
  const done = loose.filter((t) => t.status === 'done')
  const rank = (g: (typeof groups)[number]) => (g.view?.use?.paused || g.view?.stuck ? 0 : g.tasks.some((t) => t.status === 'running') ? 1 : g.tasks.every((t) => t.status === 'done') ? 3 : 2)
  const section = (name: string, count: number, act?: React.ReactNode) => (
    <div className="queue-section"><h3>{name}</h3><span className="queue-meta">{count}</span>{act}</div>
  )
  const controls = (
    <>
      {queue.tasks.length > 0 && (
        <button className="icon-button" aria-label={queue.paused || overBudget ? 'Resume' : 'Pause'} title={queue.paused || overBudget ? 'Resume the queue' : 'Pause: start no more tasks'} onClick={() => then(window.api.queuePause(!queue.paused && !overBudget))}>
          <Icon name={queue.paused || overBudget ? 'play' : 'pause'} size={13} />
        </button>
      )}
      <button className="icon-button" aria-label="Add tasks" title="Add tasks" onClick={() => open({})}>
        <Icon name="plus" size={14} />
      </button>
    </>
  )
  const body = (
    <>
      {overBudget && <p className="warn">Token limit reached. Resume to count again from zero.</p>}
      {queue.paused && !overBudget && <p className="queue-meta">Paused</p>}
      {!queue.tasks.length && !hasShared && (
        <p className="empty-note">Line up tasks and they run on their own, each on its own branch.</p>
      )}
      {forYou.length > 0 && (
        <div className="queue-needs">
          {section('Needs you', forYou.length, proposed.length > 1 && <button className="queue-act" onClick={() => then(Promise.all(proposed.map((t) => window.api.queueApprove(t.id))))}>Approve all</button>)}
          <ul>{forYou.map((t) => row(t, label(t)))}</ul>
        </div>
      )}
      <SharedQueues openPlan={openPlan} onPlanOpened={onPlanOpened} teams={teams} projects={projects} onProjects={loadProjects} onEdit={(team, q) => open({ editing: { team, queue: q } })} onChanged={() => (loadShared(), load())} />
      {[...groups].sort((x, y) => rank(x) - rank(y)).length > 0 && (
        <>
          {section(groups.length > 1 ? 'Swarms' : 'Swarm', groups.length)}
          <ul>
            {[...groups].sort((x, y) => rank(x) - rank(y)).map((g) => {
              const finishedHere = g.tasks.filter((t) => t.status === 'done').length
              const at = g.tasks.filter((t) => t.status === 'running').length
              // One swarm shows its workers; with several, each is one line until you open it.
              const isOpen = groups.length === 1 ? !expanded.has(g.leadId) : expanded.has(g.leadId)
              return (
                <li className="swarm-group" key={g.leadId}>
                  <div className="queue-row">
                    <button className="queue-chev" aria-expanded={isOpen} aria-label={`Workers of ${shortTitle(g.title)}`} onClick={() => toggle(g.leadId)}>›</button>
                    <button className="queue-title" title={g.title} onClick={() => go(g.leadId)}>{shortTitle(g.title)}</button>
                    {g.view && <button className="queue-act" onClick={() => setViewing(g.leadId)}>Open swarm</button>}
                  </div>
                  <p className={g.view?.use?.paused || g.view?.stuck ? 'swarm-sub warn' : 'swarm-sub queue-meta'}>
                    {[manyProjects ? project(g.tasks[0].repo) : '', `${finishedHere} of ${g.tasks.length} done`, g.view?.use?.paused ? 'paused' : g.view?.stuck ? 'everyone is waiting' : at ? `${at} running` : ''].filter(Boolean).join(' · ')}
                  </p>
                  <progress className="swarm-progress" max={g.tasks.length} value={finishedHere} />
                  {isOpen && <ul>{g.tasks.filter((t) => !waiting(t)).map((t) => row(t))}</ul>}
                </li>
              )
            })}
          </ul>
        </>
      )}
      {running_.length > 0 && <>{section('Running', running_.length)}<ul>{running_.map((t) => row(t, manyProjects ? project(t.repo) : ''))}</ul></>}
      {queued.length > 0 && (
        <>
          {section('Up next', queued.length)}
          <ul>{listed.map((t) => row(t, manyProjects ? project(t.repo) : ''))}</ul>
          {queued.length > 5 && <button type="button" className="link queue-clear" onClick={() => toggle('next')}>{expanded.has('next') ? 'Show fewer' : `Show ${queued.length - 5} more`}</button>}
        </>
      )}
      {finished.length > 0 && (
        <>
          <div className="queue-section">
            {done.length > 0 ? <button className="queue-chev wide" aria-expanded={expanded.has('done')} onClick={() => toggle('done')}>› Finished</button> : <h3>Finished</h3>}
            <span className="queue-meta">{finished.length}</span>
            <button type="button" className="link queue-act-link" title="Takes finished tasks off this list. Their sessions stay." onClick={() => then(Promise.all(finished.map((t) => window.api.queueRemove(t.id))))}>Clear finished</button>
          </div>
          {expanded.has('done') && <ul>{done.map((t) => row(t, manyProjects ? project(t.repo) : ''))}</ul>}
        </>
      )}
    </>
  )
  const summary = [queue.paused || overBudget ? 'paused' : '', running ? `${running} running` : '', next ? `${next} next` : ''].filter(Boolean).join(' · ') || (queue.tasks.length && !proposals ? `${queue.tasks.filter((t) => t.status === 'done').length} done` : '')
  const pop = () => {
    // Above the bar, over the main view, so it is not squeezed into the sidebar.
    const at = bar.current?.getBoundingClientRect()
    return createPortal(
      <div className="queue queue-pop" role="dialog" aria-label="Queued tasks" ref={panel} style={{ left: at?.left ?? 12, bottom: at ? window.innerHeight - at.top + 8 : 64 }}>
        <div className="queue-head">
          <h2>Task queue</h2>
          {controls}
          <button className="icon-button" aria-label="Close the queue" title="Close (Esc)" onClick={() => setShown(false)}>
            <Icon name="close" size={13} />
          </button>
        </div>
        {body}
      </div>,
      document.body
    )
  }
  return (
    <section className={compact ? 'queue compact' : 'panel queue'} aria-label="Task queue">
      {compact ? (
        <button ref={bar} type="button" className="queue-bar" aria-expanded={shown} onClick={() => setShown(!shown)}>
          <span className="queue-bar-name">Task queue</span>
          {proposals > 0 && <span className="badge" title="Proposed by an agent, waiting for your approval">{proposals} to approve</span>}
          {stopped > 0 && <span className="badge" title="A swarm is paused or stuck and waits for you">{stopped} swarm waiting</span>}
          {invited > 0 && <span className="badge" title="Work plans waiting for your approval">{invited} {invited > 1 ? 'plans' : 'plan'} to approve</span>}
          <span className="queue-meta">{summary}</span>
          <span className="chev" aria-hidden>›</span>
        </button>
      ) : (
        <div className="queue-head">
          <h2>Task queue</h2>
          {controls}
        </div>
      )}
      {shown && (compact ? pop() : body)}
      {viewed && <Swarm swarm={viewed} onOpen={(id) => (setViewing(''), go(id))} onChanged={() => (loadSwarms(), load())} onClose={() => setViewing('')} />}
      {adding && settings && (
        <AddTasks
          projects={projects}
          teams={teams}
          settings={settings}
          editing={adding.editing}
          prefill={adding.prefill}
          onProjects={loadProjects}
          onClose={() => setAdding(null)}
          onDone={() => (setAdding(null), load(), loadSettings(), loadShared())}
        />
      )}
    </section>
  )
}
