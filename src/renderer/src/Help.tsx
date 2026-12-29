import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { askedGroup, incomingGroup, needsYou, pickable, type HelpAction, type HelpAsked, type HelpData, type HelpGroup, type HelpIncoming, type HelpOffer, type HelpRequest, type HelpTeam } from '../../shared/help'
import { cleanError } from './errors'
import type { Session } from '../../shared/types'

/** Every team's help, read again every half minute, and every few seconds while approvals are being switched on. */
export function useHelp() {
  const [teams, setTeams] = useState<HelpTeam[]>([])
  const [waiting, setWaiting] = useState(false)
  const reload = useCallback(() => window.api.helpTeams().then((found) => setTeams(found ?? []), () => {}), [])
  useEffect(() => {
    void reload()
    const timer = setInterval(() => void reload(), waiting ? 3000 : 30_000)
    window.addEventListener('focus', reload)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', reload)
    }
  }, [reload, waiting])
  const count = teams.reduce((n, t) => n + (t.data ? needsYou(t.data) : 0), 0)
  return { teams, reload, count, setWaiting }
}

type Run = (action: HelpAction, body?: unknown) => Promise<unknown>

const OFFER: Record<HelpOffer['state'], string> = { offered: 'offered', chosen: 'waiting for their approval', approved: 'working on it', sent: 'reported', declined: 'declined', unavailable: 'no longer available' }
const repoName = (repo: string) => repo.split('/').slice(1).join('/') || repo
const due = (at: string) => {
  const days = Math.ceil((new Date(at).getTime() - Date.now()) / 86_400_000)
  return days <= 0 ? 'Expired' : days === 1 ? 'Expires today' : `Expires in ${days} days`
}

/** A step that loses something asks twice. */
function Twice({ label, run, disabled }: { label: string; run: () => void; disabled?: boolean }) {
  const [sure, setSure] = useState(false)
  return (
    <button type="button" className="danger" disabled={disabled} onBlur={() => setSure(false)} onClick={() => (sure ? (setSure(false), run()) : setSure(true))}>
      {sure ? `${label}: sure?` : label}
    </button>
  )
}

function Card({ who, says, tone, status, r, children }: { who: string; says: string; tone: string; status: string; r: HelpRequest; children: ReactNode }) {
  return (
    <article className={`help-card ${tone}`}>
      <header>
        <strong>{who}</strong>
        <small className="muted">{says}</small>
        <time>{due(r.expiresAt)}</time>
      </header>
      <span className={`help-state ${tone}`}>{status}</span>
      {children}
      <small className="muted">{[...r.tags, repoName(r.repo)].join(' · ')}</small>
    </article>
  )
}

/** Exactly what was written, never as markup. */
const Exact = ({ text, full }: { text: string; full?: boolean }) => <pre className={full ? 'help-exact full' : 'help-exact'}>{text}</pre>

function Tell({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="help-tell">
      <small className="muted">Tell your agent:</small>
      <code>{text}</code>
      <button type="button" onClick={() => void navigator.clipboard?.writeText(text).then(() => setCopied(true), () => {})}>{copied ? 'Copied' : 'Copy'}</button>
    </div>
  )
}

function Asked({ r, run, off }: { r: HelpAsked; run: Run; off: boolean }) {
  const answered = r.offers.some((o) => o.state === 'sent')
  const live = r.offers.some((o) => o.state !== 'declined' && o.state !== 'unavailable')
  const [tone, status] =
    r.state === 'waiting' ? ['amber', 'Needs your approval'] : r.state === 'closed' ? ['gray', 'Cancelled'] : answered ? ['violet', 'Answered'] : pickable(r) ? ['amber', 'Pick a helper'] : live ? ['green', 'Working'] : r.nobody ? ['gray', 'Nobody can help'] : ['blue', 'Waiting for offers']
  const cancel = r.state !== 'closed' && (!answered || r.offers.some((o) => o.state === 'chosen' || o.state === 'approved'))
  return (
    <Card who="You" says={r.state === 'waiting' ? 'Your agent wants to ask the team' : 'Your request'} tone={tone} status={status} r={r}>
      <Exact text={r.need} full={r.state === 'waiting'} />
      {r.state === 'waiting' && <p className="muted">Teammates with these skills see this text once you approve it.</p>}
      {r.offers.map((o) => (
        <div className="help-offer" key={o.member_id}>
          <div>
            <strong>{o.name}</strong> <span className="muted">{OFFER[o.state]}{o.confidence ? ` · ${o.confidence} confidence` : ''}</span>
          </div>
          {r.state === 'open' && !answered && o.state === 'offered' && (
            <button type="button" className="primary" disabled={off} onClick={() => void run('choose', { id: r.id, member: o.member_id })}>Ask {o.name}</button>
          )}
          {o.report && <Exact text={o.report} />}
        </div>
      ))}
      <div className="row">
        {r.state === 'waiting' && <button type="button" className="primary" disabled={off} onClick={() => void run('open', { id: r.id, hash: r.hash })}>Show the team</button>}
        {cancel && <Twice label="Cancel request" disabled={off} run={() => void run('cancel', { id: r.id })} />}
      </div>
    </Card>
  )
}

/** Starting the helper's session, or going to the one already doing it. */
export interface Watch {
  session?: string
  start: () => void
  open: (id: string) => void
}

function Incoming({ r, run, off, watch }: { r: HelpIncoming; run: Run; off: boolean; watch: Watch }) {
  const [confidence, setConfidence] = useState('medium')
  const [tone, status] = {
    open: ['blue', 'Open'],
    offered: ['blue', 'You offered'],
    chosen: ['amber', 'Needs your approval'],
    approved: ['green', 'Approved'],
    drafted: ['amber', 'Check your report'],
    sent: ['violet', 'Report sent']
  }[r.state]
  const says = r.state === 'chosen' ? 'asks for your help' : r.state === 'drafted' ? 'is waiting for your report' : 'asks the team'
  const stop = () => void run('cancel', { id: r.id })
  return (
    <Card who={r.from} says={says} tone={tone} status={status} r={r}>
      {r.need ? <Exact text={r.need} full={r.state === 'chosen'} /> : <p className="muted">Allow approvals on this computer to read it here.</p>}
      {r.state === 'chosen' && <p className="muted">Approving lets your agent do this, on your account and with your tools. It sends nothing back without asking you again.</p>}
      {r.state === 'drafted' && r.report && (
        <>
          <small className="muted">Your report</small>
          <Exact text={r.report} full />
          <p className="muted">Approving sends this text to {r.from}.</p>
        </>
      )}
      {r.state === 'drafted' && !r.report && <p className="muted">Allow approvals on this computer to read your report and send it.</p>}
      {r.state === 'approved' && !watch.session && <p className="muted">Start it here to watch your agent work: it asks you before it acts, and you can stop it.</p>}
      {r.state === 'approved' && !watch.session && <Tell text={`Do the help I approved for ${r.from}: help_task ${r.id}, in a subagent.`} />}
      {r.state === 'offered' && <p className="muted">Waiting for {r.from} to choose.</p>}
      <div className="row">
        {r.state === 'chosen' && (
          <>
            <button type="button" className="primary" disabled={off || !r.hash} onClick={() => void run('approve', { id: r.id, what: 'task', hash: r.hash }).then((done) => done && watch.start())}>Approve and start</button>
            <button type="button" disabled={off || !r.hash} onClick={() => void run('approve', { id: r.id, what: 'task', hash: r.hash })}>Approve only</button>
          </>
        )}
        {watch.session ? (
          <button type="button" className="primary" onClick={() => watch.open(watch.session!)}>Watch the session</button>
        ) : (
          r.state === 'approved' && <button type="button" className="primary" onClick={watch.start}>Start and watch</button>
        )}
        {r.state === 'drafted' && <button type="button" className="primary" disabled={off || !r.reportHash} onClick={() => void run('approve', { id: r.id, what: 'report', hash: r.reportHash })}>Send report</button>}
        {r.state === 'open' && (
          <>
            <button type="button" className="primary" disabled={off} onClick={() => void run('offer', { id: r.id, confidence })}>Offer to help</button>
            <select aria-label="How sure are you" value={confidence} onChange={(e) => setConfidence(e.target.value)}>
              <option value="high">high confidence</option>
              <option value="medium">medium confidence</option>
              <option value="low">low confidence</option>
            </select>
          </>
        )}
        {r.state === 'drafted' ? (
          <Twice label="Discard report" disabled={off} run={stop} />
        ) : (
          r.state !== 'sent' && <button type="button" disabled={off} onClick={stop}>{r.state === 'open' ? 'Not for me' : 'Decline'}</button>
        )}
      </div>
    </Card>
  )
}

/** What you help with and who may ask: saved as you change it, as on the web page. */
function Settings({ data, run, off, server }: { data: HelpData; run: Run; off: boolean; server?: string }) {
  const s = data.settings
  const [typed, setTyped] = useState('')
  const [picking, setPicking] = useState(false)
  // Set on the web page too, so what the server says counts.
  const choosing = picking || !!s.askers
  const [token, setToken] = useState('')
  const [saved, setSaved] = useState(false)
  // Something typed and not yet added counts, as on the web page.
  const named = () => typed.split(',').map((c) => c.trim().toLowerCase().replace(/\s+/g, '-')).filter((c) => c && !s.capabilities.includes(c))
  const save = (change: Partial<typeof s>) => {
    const added = named()
    setTyped('')
    setSaved(false)
    const next = { ...s, ...change }
    void run('settings', { ...next, capabilities: [...next.capabilities, ...added] }).then((r) => setSaved(!!r))
  }
  const add = () => {
    if (named().length) save({})
  }
  const offered = [...new Set([...s.capabilities, ...data.reported.filter((r) => r.state === 'offered').map((r) => r.tag)])]
  const askers = s.askers ? `${s.askers.length} ${s.askers.length === 1 ? 'person' : 'people'} you chose` : 'Everyone in this team'
  return (
    <section className="help-settings" aria-label="Helping teammates">
      <h2>Helping teammates</h2>
      <p>{offered.length ? `You help with ${offered.join(', ')}. ${askers} can ask.` : 'You are not offering help to teammates.'}</p>
      <label className="muted" htmlFor="help-add">What your agent can help with</label>
      <div className="help-chips">
        {s.capabilities.map((c) => (
          <button type="button" key={c} disabled={off} aria-label={`Remove ${c}`} onClick={() => save({ capabilities: s.capabilities.filter((x) => x !== c) })}>{c} ×</button>
        ))}
      </div>
      <form className="row" onSubmit={(e) => (e.preventDefault(), add())}>
        <input id="help-add" value={typed} maxLength={40} disabled={off} placeholder="Type one, e.g. figma, and press Enter" onChange={(e) => setTyped(e.target.value)} />
        <button type="submit" disabled={off}>Add</button>
      </form>
      <p className="muted">With none listed or offered, nobody can ask you. Changes save as you make them. <span role="status">{saved ? 'Saved' : ''}</span></p>
      {data.reported.length > 0 && <p className="muted">Your agent says it can help with</p>}
      {data.reported.map((r) => (
        <div className="help-skill" key={r.tag}>
          <span>{r.tag} <small className="muted">{r.state === 'offered' ? (r.live ? 'offered · a session has it now' : 'offered · when a session has it') : r.state === 'never' ? 'hidden' : 'not offered yet'}</small></span>
          {r.state !== 'offered' && <button type="button" disabled={off} onClick={() => void run('skill', { tag: r.tag, state: 'offered' })}>Offer</button>}
          {r.state !== 'never' && <button type="button" disabled={off} onClick={() => void run('skill', { tag: r.tag, state: 'never' })}>Hide</button>}
        </div>
      ))}
      <fieldset disabled={off}>
        <legend className="muted">Who can ask you</legend>
        <label><input type="radio" checked={!choosing} onChange={() => (setPicking(false), save({ askers: null }))} /> Everyone in this team</label>
        <label><input type="radio" checked={choosing} onChange={() => setPicking(true)} /> Only people I choose</label>
        {choosing &&
          data.teammates.map((p) => (
            <label key={p.id} className="help-person">
              <input
                type="checkbox"
                checked={!!s.askers?.includes(p.id)}
                // Nobody ticked would mean nobody can ask: the last one stays.
                disabled={s.askers?.length === 1 && s.askers[0] === p.id}
                onChange={(e) => save({ askers: e.target.checked ? [...(s.askers ?? []), p.id] : (s.askers ?? []).filter((x) => x !== p.id) })}
              />{' '}
              {p.name}
            </label>
          ))}
        {choosing && !s.askers && <p className="muted">Pick at least one person.</p>}
        <label><input type="checkbox" checked={s.reads} onChange={(e) => save({ reads: e.target.checked })} /> Let my agent read a request before I approve it</label>
        <label><input type="checkbox" checked={s.prompts} onChange={(e) => save({ prompts: e.target.checked })} /> Ask me to approve inside my assistant’s app</label>
        <p className="muted">With that on, anything that can read that app’s sign-in could answer for you.</p>
      </fieldset>

      <h3>Notifications in Claude Code</h3>
      <p className="muted">A small hook on your computer checks the server every 20 seconds and wakes an open session when a teammate needs you. It needs Node. {data.notify ? `On until ${new Date(data.notify.until).toLocaleDateString()}.` : 'Off.'}</p>
      {token && server && (
        <>
          <p className="muted">Run this, then paste the token when it asks:</p>
          <code className="help-code">{`curl -fsS ${server}/notify.mjs -o agentdeck-notify.mjs && node agentdeck-notify.mjs install ${server}`}</code>
          <p className="muted">The token, shown once:</p>
          <code className="help-code">{token}</code>
        </>
      )}
      <div className="row">
        {data.notify ? (
          <>
            <Twice label="Get a new token" disabled={off} run={() => void run('notify').then((r) => setToken((r as { token?: string })?.token ?? ''))} />
            <Twice label="Turn off" disabled={off} run={() => void run('notify/off').then(() => setToken(''))} />
          </>
        ) : (
          <button type="button" disabled={off} onClick={() => void run('notify').then((r) => setToken((r as { token?: string })?.token ?? ''))}>Get a token</button>
        )}
      </div>

      {data.apps.length > 0 && <h3>Apps that can approve</h3>}
      {data.apps.map((a) => (
        <div className="help-skill" key={a.id}>
          <span>{a.name} <small className="muted">allowed {new Date(a.createdAt).toLocaleDateString()}</small></span>
          <Twice label="Remove" disabled={off} run={() => void run('app/remove', { id: a.id })} />
        </div>
      ))}
    </section>
  )
}

interface Sessions {
  sessions: { id: string; help?: { request: string } }[]
  onOpen: (id: string) => void
}

/** One team's help: acting on it, switching approvals on, and not acting on what only just changed. */
function useTeam(team: HelpTeam | undefined, reload: () => Promise<void>, setWaiting: (on: boolean) => void, watched: unknown) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [code, setCode] = useState('')
  const data = team?.data
  // Cards that moved under the pointer cannot be approved by a click already on its way.
  const shape = JSON.stringify(watched)
  const [settled, setSettled] = useState(shape)
  const first = useRef(true)
  useEffect(() => {
    if (first.current) return void ((first.current = false), setSettled(shape))
    const timer = setTimeout(() => setSettled(shape), 1500)
    return () => clearTimeout(timer)
  }, [shape])
  const allowed = !!data?.canApprove
  useEffect(() => {
    if (!allowed) return
    setCode('')
    setWaiting(false)
  }, [allowed, setWaiting])

  const run: Run = async (action, body) => {
    setError('')
    setBusy(true)
    try {
      return await window.api.helpDo(team!.id, action, body)
    } catch (e) {
      setError(cleanError(e as Error))
    } finally {
      // Also after a refusal: what changed meanwhile has to be read again.
      await reload()
      setBusy(false)
    }
  }
  const allow = async () => {
    setError('')
    try {
      setCode(await window.api.helpAllow(team!.id))
      setWaiting(true)
    } catch (e) {
      setError(cleanError(e as Error))
    }
  }

  return { data, run, allow, code, error, setError, busy, moved: settled !== shape }
}

function AllowApprovals({ code, allow }: { code: string; allow: () => Promise<void> }) {
  return (
    <section className="help-allow">
      <strong>Approvals are off on this computer</strong>
      <p>
        Turn them on once, on the team’s web page. The app keeps a key in your system keychain, so an agent reading its sign-in still cannot approve for you.
      </p>
      {code ? (
        <p>
          Allow it in the browser, only if it shows <code className="help-pair">{code}</code>
        </p>
      ) : null}
      <button type="button" className="primary" onClick={() => void allow()}>{code ? 'Open the page again' : 'Allow approvals'}</button>
    </section>
  )
}

function Team({ team, reload, setWaiting, sessions, onOpen }: { team: HelpTeam; reload: () => Promise<void>; setWaiting: (on: boolean) => void } & Sessions) {
  const { data, run, allow, code, error, setError, busy, moved } = useTeam(team, reload, setWaiting, [team.data?.asked, team.data?.toHelp])
  const start = async (request: string) => {
    setError('')
    try {
      let got = await window.api.helpStart(team.id, request)
      if ('pick' in got) {
        const folder = await window.api.pickRepo()
        if (!folder) return
        got = await window.api.helpStart(team.id, request, folder)
      }
      if ('session' in got) onOpen(got.session)
    } catch (e) {
      setError(cleanError(e as Error))
    }
  }
  const watch = (request: string): Watch => ({ session: sessions.find((s) => s.help?.request === request)?.id, start: () => void start(request), open: onOpen })
  if (!data) return <p className="error" role="alert">{team.error}</p>
  const off = busy || !data.canApprove
  const cards: [HelpGroup, ReactNode][] = [
    ...data.asked.map((r): [HelpGroup, ReactNode] => [askedGroup(r), <Asked key={r.id} r={r} run={run} off={off || moved} />]),
    ...data.toHelp.map((r): [HelpGroup, ReactNode] => [incomingGroup(r), <Incoming key={r.id} r={r} run={run} off={off || moved} watch={watch(r.id)} />])
  ]
  const fresh = data.reported.filter((r) => r.state === 'new')
  return (
    <>
      {error && <p className="error" role="alert">{error}</p>}
      {!data.canApprove && (
        <AllowApprovals code={code} allow={allow} />
      )}
      {fresh.map((r) => (
        <div className="help-new" key={r.tag}>
          <span>Your agent can also help with <strong>{r.tag}</strong></span>
          <button type="button" className="primary" disabled={off} onClick={() => void run('skill', { tag: r.tag, state: 'offered' })}>Offer</button>
          <button type="button" disabled={off} onClick={() => void run('skill', { tag: r.tag, state: 'never' })}>Hide</button>
        </div>
      ))}
      {cards.length === 0 ? (
        <p className="muted">No requests yet. To get help, tell your agent: “Ask the team to help with…”. To give help, add what you can do below.</p>
      ) : (
        <div className="help-columns">
          {(['Needs you', 'In progress', 'Done'] as const).map((name) => {
            const these = cards.filter((c) => c[0] === name).map((c) => c[1])
            return (
              <section key={name} aria-label={name}>
                <h2>{name} <span className="muted">{these.length}</span></h2>
                {these.length ? these : <p className="muted">{name === 'Needs you' ? 'Nothing waits for you.' : name === 'In progress' ? 'Nothing in progress.' : 'Nothing finished yet.'}</p>}
              </section>
            )
          })}
        </div>
      )}
      <Settings data={data} run={run} off={off} server={team.server} />
    </>
  )
}

/**
 * Under a helping session's terminal: the report the agent drafted, to read and send without leaving the session. The
 * agent cannot press this; it is approved with the app's own key, as on the Help screen.
 */
export function HelpReport({ session, teams, reload, setWaiting }: { session: Session; teams: HelpTeam[]; reload: () => Promise<void>; setWaiting: (on: boolean) => void }) {
  const team = teams.find((t) => t.data?.toHelp.some((r) => r.id === session.help?.request))
  const r = team?.data?.toHelp.find((x) => x.id === session.help?.request)
  const { data, run, allow, code, error, busy, moved } = useTeam(team, reload, setWaiting, [r?.reportHash])
  // What is sent has been on screen: a long report has to be scrolled to its end first.
  const box = useRef<HTMLDivElement>(null)
  const [seen, setSeen] = useState('')
  const look = () => {
    const el = box.current
    if (el && r?.reportHash && el.scrollTop + el.clientHeight >= el.scrollHeight - 4) setSeen(r.reportHash)
  }
  useEffect(look)
  const unread = seen !== r?.reportHash
  // Read every few seconds while the agent works, so its report shows up as it is drafted.
  const working = !!session.help && session.status !== 'exited' && r?.state !== 'sent'
  useEffect(() => {
    if (!working) return
    const timer = setInterval(() => void reload(), 3000)
    return () => clearInterval(timer)
  }, [working, reload])
  useEffect(() => {
    if (session.help) void reload()
  }, [session.help, session.status, reload])
  if (!data || !r) return null
  if (r.state === 'sent') return <p className="help-report done" role="status">Report sent to {r.from}.</p>
  if (r.state !== 'drafted') return null
  const off = busy || moved || !data.canApprove
  return (
    <section className="help-report" aria-label="Report to send">
      <strong>Send this report to {r.from}?</strong>
      {error && <p className="error" role="alert">{error}</p>}
      {!data.canApprove && <AllowApprovals code={code} allow={allow} />}
      {r.report && (
        <div className="help-read" ref={box} onScroll={look} tabIndex={0}>
          <Exact text={r.report} full />
        </div>
      )}
      <div className="row">
        <button type="button" className="primary" disabled={off || !r.reportHash || unread} onClick={() => void run('approve', { id: r.id, what: 'report', hash: r.reportHash })}>Send report</button>
        <Twice label="Discard report" disabled={off} run={() => void run('cancel', { id: r.id })} />
        <small className="muted">{unread ? 'Scroll to the end of the report to send it.' : 'To change it, tell the agent what to fix.'}</small>
      </div>
    </section>
  )
}

/** The app's Help screen: one team at a time, the same requests and settings as the team's web page. */
export function HelpView({ teams, reload, setWaiting, sessions = [], onOpen = () => {}, team: asked }: { teams: HelpTeam[]; reload: () => Promise<void>; setWaiting: (on: boolean) => void; team?: string } & Partial<Sessions>) {
  const [chosen, setChosen] = useState('')
  // A notification opens the team it was about.
  useEffect(() => {
    if (asked) setChosen(asked)
  }, [asked])
  const team = teams.find((t) => t.id === chosen) ?? teams[0]
  return (
    <div className="help-view">
      <h1>Help</h1>
      <p className="muted">What your agent asked for, and what teammates ask of you.</p>
      {teams.length > 1 && (
        <div className="tabs" role="group" aria-label="Team">
          {teams.map((t) => (
            <button type="button" key={t.id} className={t === team ? 'on' : ''} aria-current={t === team ? 'page' : undefined} onClick={() => setChosen(t.id)}>
              {t.name}
              {!!t.data && needsYou(t.data) > 0 && <span className="tab-badge">{needsYou(t.data)}</span>}
            </button>
          ))}
        </div>
      )}
      {team ? <Team key={team.id} team={team} reload={reload} setWaiting={setWaiting} sessions={sessions} onOpen={onOpen} /> : <p className="muted">Help needs a team on an AgentDeck team server that is up to date.</p>}
    </div>
  )
}
