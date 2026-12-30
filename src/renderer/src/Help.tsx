import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { askedGroup, incomingGroup, needsYou, pickable, type HelpAction, type HelpAsked, type HelpData, type HelpGroup, type HelpIncoming, type HelpOffer, type HelpRequest, type HelpTeam } from '../../shared/help'
import { cleanError } from './errors'
import { Icon } from './Icon'
import { ToolPanel } from './ToolPanel'
import type { Session } from '../../shared/types'

/** Every team's help, read again every half minute, and every few seconds while approvals are being switched on. */
export function useHelp() {
  const [teams, setTeams] = useState<HelpTeam[]>([])
  const [loaded, setLoaded] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const [failed, setFailed] = useState(false)
  // Reads overlap (a timer, and after everything you do): an older answer never replaces a newer one.
  const asked = useRef(0)
  const shown = useRef(0)
  const reload = useCallback(() => {
    const mine = ++asked.current
    const show = (then: () => void) => {
      if (mine < shown.current) return
      shown.current = mine
      then()
    }
    return window.api
      .helpTeams()
      .then((found) => show(() => (setTeams(found ?? []), setFailed(false))), () => show(() => setFailed(true)))
      .finally(() => setLoaded(true))
  }, [])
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
  return { teams, loaded, failed, reload, count, setWaiting }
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

/** One request: a line you can scan, opening to the whole text and what you can do about it. */
function Card({ who, says, tone, status, r, needs, over, preview, children }: { who: string; says: string; tone: string; status: string; r: HelpRequest; needs: boolean; over: boolean; preview: string; children: ReactNode }) {
  const [chosen, setChosen] = useState<boolean>()
  // What waits for you starts open, also when it starts waiting while you look.
  const open = chosen ?? needs
  return (
    <article className={`help-card ${open ? 'open' : ''}`}>
      <button type="button" className="help-row" aria-expanded={open} onClick={() => setChosen(!open)}>
        <span className={`help-dot ${tone}`} aria-hidden="true" />
        <span className="row-main">
          <span><strong dir="auto">{who}</strong> <span className="muted">{says}</span></span>
          <span className="muted help-preview" dir="auto">{!open && preview ? preview : [...r.tags, repoName(r.repo), ...(over ? [] : [due(r.expiresAt)])].join(' · ')}</span>
        </span>
        <span className={`help-state ${tone}`}>{status}</span>
        <span className="help-chev" aria-hidden="true">›</span>
      </button>
      {open && <div className="help-body">{children}</div>}
    </article>
  )
}

/** Exactly what was written, never as markup. */
const Exact = ({ text, full }: { text: string; full?: boolean }) => <pre dir="auto" className={full ? 'help-exact full' : 'help-exact'}>{text}</pre>

function Copy({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState('')
  return <button type="button" onClick={() => void navigator.clipboard?.writeText(text).then(() => setCopied(text), () => {})}>{copied && copied === text ? 'Copied' : label}</button>
}

function Tell({ text }: { text: string }) {
  return (
    <div className="help-tell">
      <small className="muted">Tell your agent:</small>
      <code>{text}</code>
      <Copy text={text} />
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
    <Card who="You" says={r.state === 'waiting' ? 'Your agent wants to ask the team' : 'Your request'} tone={tone} status={status} r={r} needs={askedGroup(r) === 'Needs you'} over={askedGroup(r) === 'Done'} preview={r.need}>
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

function Incoming({ r, run, off, locked, watch }: { r: HelpIncoming; run: Run; off: boolean; locked: boolean; watch: Watch }) {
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
    <Card who={r.from} says={says} tone={tone} status={status} r={r} needs={incomingGroup(r) === 'Needs you'} over={incomingGroup(r) === 'Done'} preview={r.need ?? ''}>
      {r.need ? <Exact text={r.need} full={r.state === 'chosen'} /> : <p className="muted">Allow approvals above to read and answer this.</p>}
      {r.state === 'chosen' && !locked && <p className="muted">Approving lets your agent do this, on your account and with your tools. It sends nothing back without asking you again.</p>}
      {r.state === 'drafted' && r.report && (
        <>
          <small className="muted">Your report</small>
          <Exact text={r.report} full />
          <p className="muted">Approving sends this text to {r.from}.</p>
        </>
      )}
      {r.state === 'approved' && !watch.session && <p className="muted">Start it here to watch your agent work: it asks you before it acts, and you can stop it.</p>}
      {r.state === 'approved' && !watch.session && <Tell text={`Do the help I approved for ${r.from}: help_task ${r.id}, in a subagent.`} />}
      {r.state === 'offered' && <p className="muted">Waiting for {r.from} to choose.</p>}
      {!locked && (
        <div className="row">
          {r.state === 'chosen' && (
            <>
              <button type="button" className="primary" disabled={off || !r.hash} onClick={() => void run('approve', { id: r.id, what: 'task', hash: r.hash }).then((done) => done && watch.start())}>Approve and start</button>
              <button type="button" disabled={off || !r.hash} onClick={() => void run('approve', { id: r.id, what: 'task', hash: r.hash })}>Approve only</button>
            </>
          )}
          {watch.session ? (
            <button type="button" className={r.state === 'sent' ? '' : 'primary'} onClick={() => watch.open(watch.session!)}>Watch the session</button>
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
      )}
    </Card>
  )
}

type Page = 'requests' | 'skills' | 'setup'

/** A setting that is on or off, as in Settings. */
function Switch({ label, hint, on, set, disabled }: { label: string; hint?: ReactNode; on: boolean; set: (on: boolean) => void; disabled?: boolean }) {
  return (
    <label className="setting">
      <span className="setting-text">
        <span className="setting-label">{label}</span>
        {hint && <span className="setting-hint">{hint}</span>}
      </span>
      <input type="checkbox" role="switch" className="switch" aria-label={label} checked={on} disabled={disabled} onChange={(e) => set(e.target.checked)} />
    </label>
  )
}

/** What you help with and who may ask: saved as you change it, as on the web page. */
function Settings({ data, run, off, server, page }: { data: HelpData; run: Run; off: boolean; server?: string; page: Page }) {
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
    const was = typed
    setSaved(false)
    const next = { ...s, ...change }
    void run('settings', { ...next, capabilities: [...next.capabilities, ...added] }).then((r) => {
      setSaved(!!r)
      // Not saved: what you typed stays, to try again.
      if (r) setTyped((now) => (now === was ? '' : now))
    })
  }
  const add = () => {
    if (named().length) save({})
  }
  const offered = [...new Set([...s.capabilities, ...data.reported.filter((r) => r.state === 'offered').map((r) => r.tag)])]
  const askers = s.askers ? `${s.askers.length} ${s.askers.length === 1 ? 'person' : 'people'} you chose` : 'Everyone in this team'
  const notifyToken = () => void run('notify').then((r) => setToken((r as { token?: string })?.token ?? ''))
  const typedOnly = s.capabilities.filter((c) => !data.reported.some((r) => r.tag === c))
  return (
    <>
      <div hidden={page !== 'skills'} className="help-page">
        <ToolPanel icon="sparkles" title="Skills" about={offered.length ? `${askers} can ask you about ${offered.join(', ')}.` : 'You are not offering help. Add something here, or switch on what your agent reports.'} actions={<span role="status" className="muted">{saved ? 'Saved' : ''}</span>}>
          <div className="help-list">
            {data.reported.map((r) => (
              <Switch
                key={r.tag}
                label={r.tag}
                hint={r.state === 'offered' ? (r.live ? 'Offered. A session has it now.' : 'Offered when a session has it.') : 'Your agent says it can help with this.'}
                on={r.state === 'offered'}
                disabled={off}
                set={(on) => void run('skill', { tag: r.tag, state: on ? 'offered' : 'never' })}
              />
            ))}
            {typedOnly.map((c) => (
              <div className="setting" key={c}>
                <span className="setting-text">
                  <span className="setting-label">{c}</span>
                  <span className="setting-hint">Added by you.</span>
                </span>
                <button type="button" className="ghost" disabled={off} aria-label={`Remove ${c}`} onClick={() => save({ capabilities: s.capabilities.filter((x) => x !== c) })}>Remove</button>
              </div>
            ))}
            <form className="help-add" onSubmit={(e) => (e.preventDefault(), add())}>
              <input aria-label="What your agent can help with" value={typed} maxLength={40} disabled={off} placeholder="Add something, e.g. figma" onChange={(e) => setTyped(e.target.value)} />
              <button type="submit" disabled={off}>Add</button>
            </form>
          </div>
        </ToolPanel>
        <ToolPanel icon="users" title="Who can ask you" about="And what your agent may do before you approve.">
          <div className="help-list">
            <fieldset disabled={off} aria-label="Who can ask you">
              <label className="help-choice"><input type="radio" name="askers" checked={!choosing} onChange={() => (setPicking(false), save({ askers: null }))} /> Everyone in this team</label>
              <label className="help-choice"><input type="radio" name="askers" checked={choosing} onChange={() => setPicking(true)} /> Only people I choose</label>
              {choosing &&
                data.teammates.map((p) => (
                  <label key={p.id} className="help-choice help-person">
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
            </fieldset>
            <Switch label="Let my agent read a request before I approve it" hint="So it can say how confident it is." on={s.reads} disabled={off} set={(reads) => save({ reads })} />
            <Switch label="Ask me to approve inside my assistant’s app" hint="Anything that can read that app’s sign-in could then answer for you." on={s.prompts} disabled={off} set={(prompts) => save({ prompts })} />
          </div>
        </ToolPanel>
      </div>

      <div hidden={page !== 'setup'} className="help-page">
        <ToolPanel
          icon="bell"
          title="Notifications in Claude Code"
          about={`A small hook on your computer checks the server every 20 seconds and wakes an open session. It needs Node. ${data.notify ? `On until ${new Date(data.notify.until).toLocaleDateString()}.` : 'Off.'}`}
          actions={
            data.notify ? (
              <>
                <Twice label="Get a new token" disabled={off} run={notifyToken} />
                <Twice label="Turn off" disabled={off} run={() => void run('notify/off').then(() => setToken(''))} />
              </>
            ) : (
              <button type="button" disabled={off} onClick={notifyToken}>Get a token</button>
            )
          }
        >
          {token && server ? (
            <div className="help-list">
              <p className="muted">Run this, then paste the token when it asks:</p>
              <code className="help-code">{`curl -fsS ${server}/notify.mjs -o agentdeck-notify.mjs && node agentdeck-notify.mjs install ${server}`}</code>
              <Copy text={`curl -fsS ${server}/notify.mjs -o agentdeck-notify.mjs && node agentdeck-notify.mjs install ${server}`} label="Copy command" />
              <p className="muted">The token, shown once:</p>
              <code className="help-code">{token}</code>
              <Copy text={token} label="Copy token" />
            </div>
          ) : null}
        </ToolPanel>
        <ToolPanel icon="shield" title="Apps that can approve" about="Computers allowed to approve with their own key.">
          <div className="help-list">
            {data.apps.map((a) => (
              <div className="setting" key={a.id}>
                <span className="setting-text">
                  <span className="setting-label">{a.name}</span>
                  <span className="setting-hint">Allowed {new Date(a.createdAt).toLocaleDateString()}</span>
                </span>
                <Twice label="Remove" disabled={off} run={() => void run('app/remove', { id: a.id })} />
              </div>
            ))}
            {data.apps.length === 0 && <p className="muted">None yet.</p>}
          </div>
        </ToolPanel>
      </div>
    </>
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
        Turn them on once, on the team’s web page. Sign in there with your own code: the admin code if you run the server, otherwise a new invite code from your admin, or your passkey. The app keeps a key in your system keychain, so an agent reading its sign-in still cannot approve for you.
      </p>
      {code ? (
        <p>
          This is not a sign-in code. Once signed in, allow it only if the page shows <code className="help-pair">{code}</code>
        </p>
      ) : null}
      <button type="button" className="primary" onClick={() => void allow()}>{code ? 'Open the page again' : 'Allow approvals'}</button>
    </section>
  )
}

function Team({ team, reload, setWaiting, sessions, onOpen, offline }: { team: HelpTeam; offline: boolean; reload: () => Promise<void>; setWaiting: (on: boolean) => void } & Sessions) {
  const { data, run, allow, code, error, setError, busy, moved } = useTeam(team, reload, setWaiting, [team.data?.asked, team.data?.toHelp])
  const [page, setPage] = useState<Page>('requests')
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
  if (!data && offline) return <Unreachable name={team.name} reload={reload} />
  if (!data)
    return (
      <div className="help-page">
        <p className="error" role="alert">{team.error}</p>
        <button type="button" onClick={() => void reload()}>Try again</button>
      </div>
    )
  const off = busy || !data.canApprove
  const cards: [HelpGroup, ReactNode][] = [
    ...data.asked.map((r): [HelpGroup, ReactNode] => [askedGroup(r), <Asked key={r.id} r={r} run={run} off={off || moved} />]),
    ...data.toHelp.map((r): [HelpGroup, ReactNode] => [incomingGroup(r), <Incoming key={r.id} r={r} run={run} off={off || moved} locked={!data.canApprove} watch={watch(r.id)} />])
  ]
  // Nothing was read, so nothing is said about requests or approvals.
  if (offline && !cards.length) return <Unreachable name={team.name} reload={reload} />
  const fresh = data.reported.filter((r) => r.state === 'new')
  const waiting = needsYou(data)
  return (
    <>
      <div className="tabs tools-tabs" role="tablist" aria-label="Help">
        {(
          [
            ['requests', 'helping', 'Requests'],
            ['skills', 'sparkles', 'What you help with'],
            ['setup', 'bell', 'Notifications and apps']
          ] as const
        ).map(([id, icon, name]) => (
          <button type="button" role="tab" key={id} aria-selected={page === id} className={page === id ? 'on' : ''} onClick={() => setPage(id)}>
            <Icon name={icon} size={14} />
            {name}
            {id === 'requests' && waiting > 0 && <span className="tab-badge">{waiting}</span>}
          </button>
        ))}
      </div>
      {offline && <Unreachable name={team.name} reload={reload} old />}
      {error && <p className="error" role="alert">{error}</p>}
      {!data.canApprove && !offline && <AllowApprovals code={code} allow={allow} />}
      <div hidden={page !== 'requests'} className="help-page">
        {fresh.map((r) => (
          <div className="help-new" key={r.tag}>
            <Icon name="sparkles" size={15} />
            <span>Your agent can also help with <strong>{r.tag}</strong></span>
            <button type="button" className="primary" disabled={off} onClick={() => void run('skill', { tag: r.tag, state: 'offered' })}>Offer</button>
            <button type="button" disabled={off} onClick={() => void run('skill', { tag: r.tag, state: 'never' })}>Hide</button>
          </div>
        ))}
        {cards.length === 0 && (
          <div className="panel help-empty">
            <Icon name="helping" size={22} className="accent" />
            <strong>No requests yet</strong>
            <p className="muted">To get help, tell your agent “Ask the team to help with…”. To give help, say what you can do under What you help with.</p>
          </div>
        )}
        {cards.length > 0 && <Tell text="Ask the team to help with…" />}
        {(['Needs you', 'In progress', 'Done'] as const).map((name) => {
          const these = cards.filter((c) => c[0] === name).map((c) => c[1])
          if (!these.length) return null
          return (
            <section key={name} aria-label={name}>
              <h2>{name} <span className="muted">{these.length}</span></h2>
              <div className="panel help-rows">{these}</div>
            </section>
          )
        })}
      </div>
      <Settings data={data} run={run} off={off} server={team.server} page={page} />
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
        <small className="muted">{unread ? 'Scroll to the end of the report to send it.' : session.status === 'exited' ? 'Resume the session to change it.' : 'To change it, tell the agent what to fix.'}</small>
      </div>
    </section>
  )
}

function Unreachable({ name, reload, old }: { name: string; reload: () => Promise<void>; old?: boolean }) {
  return (
    <div className="panel help-empty" role="status">
      <Icon name="alert" size={22} />
      <strong>Cannot reach {name}</strong>
      <p className="muted">{old ? 'What you see here may be out of date.' : 'Requests show here once its team server is back.'}</p>
      <button type="button" onClick={() => void reload()}>Try again</button>
    </div>
  )
}

/** The app's Help screen: one team at a time, the same requests and settings as the team's web page. */
export function HelpView({ teams, reload, setWaiting, sessions = [], onOpen = () => {}, team: asked, asked: turn = 0, loaded = true, failed = false, offline = [] }: { teams: HelpTeam[]; reload: () => Promise<void>; setWaiting: (on: boolean) => void; team?: string; /** Goes up with every request to show `team`. */ asked?: number; loaded?: boolean; failed?: boolean; /** Team servers that cannot be reached now. */ offline?: { id: string; name: string }[] } & Partial<Sessions>) {
  const [chosen, setChosen] = useState('')
  // A notification opens the team it was about.
  useEffect(() => {
    if (asked) setChosen(asked)
  }, [asked, turn])
  const team = teams.find((t) => t.id === chosen) ?? teams[0]
  return (
    <div className="dash tools help-view">
      <div className="dash-head">
        <div>
          <h1>Help</h1>
          <p className="muted">What your agent asked for, and what teammates ask of you.</p>
        </div>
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
      </div>
      {team ? <Team key={team.id} team={team} reload={reload} setWaiting={setWaiting} sessions={sessions} onOpen={onOpen} offline={offline.some((t) => t.id === team.id)} /> : offline.length ? (
        <Unreachable name={offline.map((t) => t.name).join(' or ')} reload={reload} />
      ) : failed ? (
        <div className="help-page">
          <p className="error" role="alert">The requests could not be read.</p>
          <button type="button" onClick={() => void reload()}>Try again</button>
        </div>
      ) : (
        <p className="muted" role="status">{loaded ? 'Help needs a team on an AgentDeck team server that is up to date, with help turned on by its owner.' : 'Loading…'}</p>
      )}
    </div>
  )
}
